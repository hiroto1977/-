/**
 * ゴールコーチ: 計画が動き出した後の「追加: ○○」(タスクを 1 つ足す) の約束。
 *
 * 足す先・期日・押せる答えと、返す文のうち**起きた事を述べる 1 文目**を、値ごと留める:
 * - 足す先は「未完了のタスクが残っている最初のマイルストーン」。無ければゴール、ゴールも無ければ先頭の項目。
 * - 足したタスクは 30 分・未完了で、期日は足した先の期日をそのまま受け継ぐ (期日が無ければ「期日なし」と言う)。
 * - 上限 (`MAX_NODES`) に達していれば足さずに断り、計画が空なら「やり直し」へ案内する。
 *
 * 状態は 2 通りで用意する —— 聞き取りから実際に作った計画と、形を選んで手で組んだ計画。
 * 手で組んだ計画は、保存値として読める形であること (`sanitizeCoachState` が同じ物を返す) を先に確かめる。
 *
 * ★ 留めていない文が 2 つ在る (2026-12-23 の実測 —— どちらも今の製品では果たせない案内なので、仕様として固定しない):
 * - 足した文の 2 文目「時間が違えば作り直しの時に直します。」—— 作り直し (「期限を変える: …」「目標を変える: …」) は
 *   自分で足したタスクを 30 分のまま引き継ぎ、所要時間を変える言い方はコーチに 1 つも無い。
 * - 上限の断りの 2 文目「完了した物を整理するか、やり直しで作り直してください。」—— 完了した物を減らす言い方が
 *   コーチに無い (「完了した物を整理して」はコーチが応答しない)。押せる答えも、同じ上限の別の断り
 *   (作り直しの側は「全体を見せて」「やり直し」) と揃っていないので、「全体を見せて」が在ることだけを見る。
 */
import { describe, expect, it } from 'vitest';
import { MAX_NODES, PERSONAS, coachTurn, sanitizeCoachState, type CoachState, type CoachTurn, type GoalNode, type NodeKind } from '../goalCoach';

const TODAY = '2026-12-23';
const PERSONA = PERSONAS[0]!;

/** 足した後に押せる答え (これだけ)。 */
const AFTER_ADD = ['今日の予定'];

function say(state: CoachState | null, line: string): CoachTurn {
  const t = coachTurn(state, line, TODAY);
  if (t === null) throw new Error(`コーチが応答しませんでした: ${line}`);
  return t;
}

function stateOf(t: CoachTurn): CoachState {
  if (t.state === null) throw new Error('状態がありません');
  return t.state;
}

/** 聞き取りを終えて「進めて」まで答えた計画 (経営者・期限 2027-03-31)。 */
function interviewed(): CoachState {
  let state: CoachState | null = null;
  for (const line of ['目標を決めたい', '1', '月の売上を 100 万円にする', '家族を安心させたいから', '2027-03-31', '1時間', '月次売上が 100 万円を超えること', '営業の時間が取れない', '進めて']) {
    state = say(state, line).state;
  }
  if (state === null || state.phase !== 'active') throw new Error('計画が動き出していません');
  return state;
}

function nodeOf(state: CoachState, id: number): GoalNode {
  const n = state.nodes.find((x) => x.id === id);
  if (n === undefined) throw new Error(`#${id} がありません`);
  return n;
}

const mk = (id: number, parent: number | null, kind: NodeKind, due: string | null, done = false): GoalNode => ({
  id,
  parent,
  kind,
  title: `${kind}-${id}`,
  due,
  minutes: kind === 'task' ? 20 : 0,
  done,
});

/** 手で組んだ、動き出した計画。保存値として読める形であることを確かめてから返す。 */
function plan(nodes: readonly GoalNode[]): CoachState {
  const state: CoachState = {
    v: 1,
    phase: 'active',
    persona: PERSONA.id,
    answers: {},
    startedOn: TODAY,
    nodes,
    nextId: nodes.reduce((m, n) => Math.max(m, n.id), 0) + 1,
  };
  expect(sanitizeCoachState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  return state;
}

/** 返す文の 1 文目 (最初の「。」まで)。この検査の題はどれも「。」を含まない。 */
function firstSentence(t: CoachTurn): string {
  return t.text.slice(0, t.text.indexOf('。') + 1);
}

/** 文を除いた 1 手 (状態・押せる答え・関連する画面)。 */
function withoutText(t: CoachTurn): Omit<CoachTurn, 'text'> {
  return { state: t.state, suggestions: t.suggestions, relatedServices: t.relatedServices };
}

/**
 * 「追加: 題」の結果を確かめる (足した先 `parentId`・期日は足した先の物)。
 * 状態・押せる答え・関連する画面は丸ごと、文は 1 文目 (番号・題・30 分・期日) を字面で見る。
 */
function expectAdded(t: CoachTurn, before: CoachState, title: string, parentId: number): void {
  const parent = nodeOf(before, parentId);
  const node: GoalNode = { id: before.nextId, parent: parentId, kind: 'task', title, due: parent.due, minutes: 30, done: false };
  expect(withoutText(t), title).toEqual({
    state: { ...before, nodes: [...before.nodes, node], nextId: before.nextId + 1 },
    suggestions: AFTER_ADD,
    relatedServices: PERSONA.services,
  });
  expect(firstSentence(t), title).toBe(`#${node.id} 「${title}」を追加しました (30分・〜${parent.due === null ? '期日なし' : parent.due})。`);
}

const G = '2027-03-31';
const D1 = '2027-01-15';
const D2 = '2027-02-20';

describe('追加: 聞き取りから作った計画へ足す', () => {
  it('★ 未完了のタスクが残る最初のマイルストーンへ、30 分・その期日で足し、足した事を述べる文と押せる答えを返す', () => {
    const s = interviewed();
    const first = s.nodes.find((n) => n.kind === 'milestone');
    if (first === undefined || first.due === null) throw new Error('最初のマイルストーンに期日がありません');
    // 前提: 最初のマイルストーンは、木の先頭 (目的) でもゴールでもない別の項目で、未完了のタスクを持つ。
    expect(s.nodes[0]!.kind).toBe('purpose');
    expect(s.nodes.some((n) => n.parent === first.id && n.kind === 'task' && !n.done)).toBe(true);

    const t = say(s, '追加: 見積書のひな形を作る');
    expectAdded(t, s, '見積書のひな形を作る', first.id);
    // 1 文目は字面でも留める (期日はマイルストーンの物がそのまま入る)。
    expect(firstSentence(t)).toBe(`#${s.nextId} 「見積書のひな形を作る」を追加しました (30分・〜${first.due})。`);
    expect(t.suggestions).toEqual(['今日の予定']);
  });

  it('★ すべて完了した後はゴールへ足し、取り消しで未完了が戻ればまたマイルストーンへ足す', () => {
    let s = interviewed();
    const goal = s.nodes.find((n) => n.kind === 'goal');
    if (goal === undefined) throw new Error('ゴールがありません');
    const tasks = s.nodes.filter((n) => n.kind === 'task');
    for (const n of tasks) s = stateOf(say(s, `#${n.id} 完了`));
    expect(s.nodes.filter((n) => n.kind === 'task').every((n) => n.done)).toBe(true);

    // 未完了のタスクを持つマイルストーンが無い → ゴール (木の先頭 = 目的ではない)。期日はゴールの期日。
    expect(goal.id).not.toBe(s.nodes[0]!.id);
    expect(goal.due).toBe(G);
    const onGoal = say(s, '追加: お礼の連絡をする');
    expectAdded(onGoal, s, 'お礼の連絡をする', goal.id);
    expect(firstSentence(onGoal)).toBe(`#${s.nextId} 「お礼の連絡をする」を追加しました (30分・〜${G})。`);

    // ゴールの直下に未完了のタスクが在っても、足す先に選ぶのはマイルストーンだけ。
    const reopened = tasks[tasks.length - 1]!;
    const milestoneId = reopened.parent;
    // 前提: 戻すタスクの親はマイルストーン (ゴールの直下ではない —— そうでなければ下の主張は何も見分けない)。
    if (milestoneId === null || nodeOf(s, milestoneId).kind !== 'milestone') throw new Error('最後のタスクの親がマイルストーンではありません');
    const back = stateOf(say(stateOf(onGoal), `#${reopened.id} 完了を取り消して`));
    expect(nodeOf(back, reopened.id).done).toBe(false);
    expect(back.nodes.some((n) => n.parent === goal.id && n.kind === 'task' && !n.done)).toBe(true);
    expectAdded(say(back, '追加: 請求書を送る'), back, '請求書を送る', milestoneId);
  });
});

describe('追加: 足す先の選び方 (手で組んだ計画)', () => {
  it('★ 完了済みのタスクしか無いマイルストーンは飛ばし、未完了が残る次のマイルストーンへ足す', () => {
    const nodes = (firstDone: boolean): GoalNode[] => [
      mk(1, null, 'purpose', null),
      mk(2, 1, 'goal', G),
      mk(3, 2, 'milestone', D1),
      mk(4, 3, 'task', D1, firstDone),
      mk(5, 2, 'milestone', D2),
      mk(6, 5, 'task', D2),
    ];
    const skipped = plan(nodes(true));
    const t = say(skipped, '追加: 次の一手を書く');
    expectAdded(t, skipped, '次の一手を書く', 5);
    expect(firstSentence(t)).toBe(`#7 「次の一手を書く」を追加しました (30分・〜${D2})。`);

    // 対照: 最初のマイルストーンに未完了が残っていれば、そちらへ足す。
    const open = plan(nodes(false));
    const u = say(open, '追加: 次の一手を書く');
    expectAdded(u, open, '次の一手を書く', 3);
    expect(firstSentence(u)).toBe(`#7 「次の一手を書く」を追加しました (30分・〜${D1})。`);
  });

  it('★ 未完了の「子」がタスクでないマイルストーンは、未完了のタスクが残るとは数えない', () => {
    // #3 の下は「未完了の小さなマイルストーン (#4)」と「完了済みのタスク (#5)」だけ。未完了のタスクは #6 の下に在る。
    const s = plan([
      mk(1, null, 'purpose', null),
      mk(2, 1, 'goal', G),
      mk(3, 2, 'milestone', D1),
      mk(4, 3, 'milestone', D1),
      mk(5, 3, 'task', D1, true),
      mk(6, 2, 'milestone', D2),
      mk(7, 6, 'task', D2),
    ]);
    expectAdded(say(s, '追加: 確認の電話をする'), s, '確認の電話をする', 6);
  });

  it('★ ゴールの直下に未完了のタスクが在っても、未完了が残るマイルストーンを選ぶ', () => {
    // 並びはゴール (#2) が先。ゴールの直下 (#5) にもマイルストーンの下 (#4) にも未完了のタスクが在る。
    const s = plan([mk(1, null, 'purpose', null), mk(2, 1, 'goal', G), mk(3, 2, 'milestone', D1), mk(4, 3, 'task', D1), mk(5, 2, 'task', G)]);
    expectAdded(say(s, '追加: 資料を印刷する'), s, '資料を印刷する', 3);
  });

  it('★ 未完了のタスクを持つマイルストーンが無ければゴールへ足す (木の先頭へではない)', () => {
    const s = plan([mk(1, null, 'purpose', null), mk(2, 1, 'goal', G), mk(3, 2, 'milestone', D1), mk(4, 3, 'task', D1, true)]);
    const t = say(s, '追加: 振り返りを書く');
    expectAdded(t, s, '振り返りを書く', 2);
    expect(firstSentence(t)).toBe(`#5 「振り返りを書く」を追加しました (30分・〜${G})。`);
  });

  it('★ ゴールも無ければ先頭の項目へ足し、期日が無いことを「期日なし」と言う', () => {
    const s = plan([mk(1, null, 'purpose', null)]);
    const t = say(s, '追加: まず 1 つ書く');
    expectAdded(t, s, 'まず 1 つ書く', 1);
    expect(firstSentence(t)).toBe('#2 「まず 1 つ書く」を追加しました (30分・〜期日なし)。');
    expect(stateOf(t).nodes[1]).toEqual({ id: 2, parent: 1, kind: 'task', title: 'まず 1 つ書く', due: null, minutes: 30, done: false });
  });

  it('1 文字・「0」・英字の題も、打ったとおりの題で足す (コロンは半角・全角・無しのどれでも)', () => {
    // ここで見るのはこの 4 つの題だけ。題が「やり直し」「目標を消…」「目標を変え…」を含むと、足す前に
    // 別の依頼として読まれる (やり直し・終了は計画ごと消える —— 2026-12-23 の実測)。それは仕様として留めない。
    const s = plan([mk(1, null, 'purpose', null), mk(2, 1, 'goal', G), mk(3, 2, 'milestone', D1), mk(4, 3, 'task', D1)]);
    for (const title of ['x', '0', 'Stryker was here!', '見積書のひな形を作る']) {
      expectAdded(say(s, `追加: ${title}`), s, title, 3);
      expectAdded(say(s, `追加：${title}`), s, title, 3);
      expectAdded(say(s, `追加 ${title}`), s, title, 3);
    }
  });
});

describe('追加: 足せないときは、計画を変えずに理由と次の一手を言う', () => {
  const filled = (count: number): CoachState =>
    plan([mk(1, null, 'purpose', null), mk(2, 1, 'goal', G), mk(3, 2, 'milestone', D1), ...Array.from({ length: count - 3 }, (_, i) => mk(i + 4, 3, 'task', D1))]);

  it('★ 上限ちょうどなら足さずに断り、上限の数を言って「全体を見せて」を出す。上限の 1 つ手前なら足す', () => {
    expect(MAX_NODES).toBe(200);
    const full = filled(MAX_NODES);
    expect(full.nodes).toHaveLength(MAX_NODES);
    const refused = say(full, '追加: もう一つ');
    expect(refused.state).toEqual(full);
    expect(firstSentence(refused)).toBe('計画が大きくなりすぎています (上限 200)。');
    expect(refused.suggestions).toContain('全体を見せて');
    expect(refused.relatedServices).toEqual(PERSONA.services);

    // 対照: 1 つ手前 (199 件) なら足せて、ちょうど上限になる。
    const room = filled(MAX_NODES - 1);
    const t = say(room, '追加: もう一つ');
    expectAdded(t, room, 'もう一つ', 3);
    expect(stateOf(t).nodes).toHaveLength(MAX_NODES);
  });

  it('★ 計画が空なら足さず、「やり直し」へ案内する', () => {
    const empty = plan([]);
    const t = say(empty, '追加: 最初の一歩');
    expect(t.state).toEqual(empty);
    expect(t.text).toBe('計画が空です。「やり直し」で作り直してください。');
    expect(t.suggestions).toEqual(['やり直し']);
    // 関連する画面は見ない (この答えだけ、動き出した計画のほかの答えと違って空で返る —— 揃っていない物を固定しない)。

    // 対照: 項目が 1 つでも在れば、同じ発話で足せる。
    const one = plan([mk(1, null, 'purpose', null)]);
    expectAdded(say(one, '追加: 最初の一歩'), one, '最初の一歩', 1);
  });
});
