/**
 * ゴールコーチ: 目標・期限を変えたときの**作り直し** (逆算のやり直し) が守ること。
 *
 * 作り直しは木をまるごと組み直すので、いちばん失いやすいのは利用者の進み具合である。
 * ここでは、作り直した後の**状態そのもの** (欄の有無まで) と、利用者へ返す**文とボタンの全文**を留める:
 *
 * - 完了・完了日・優先度・習慣・自分で足したタスクは引き継ぐ。持っていない欄は足さない。
 * - 割ったタスクは、部品が**すべて**完了のときだけ完了として元の 1 つへ戻し、完了日はいちばん新しい日にする。
 *   部品が 1 つでも残っていれば、元のタスクを完了にしない。
 * - 引き継いだ件数は、数えたとおりに言う。
 * - 上限 (`MAX_NODES`) ちょうどまでは作り直し、1 つでも超えるなら切らずに断る (状態は変えない)。
 * - 期限は今日なら受け、昨日なら断る。今日の日付が読めないときは変えない。
 * - # の無い番号は、3 桁までの数の並びを読む (先頭の 1 桁で切らない)。
 *
 * ここで**留めていない**もの (実測して、仕様として固定しないと決めた振る舞い —— どれも製品側の話):
 * - 今日から 7 日未満の期限へ変えたときの返事。木のゴールは今日 + 7 日に置かれるのに、返事は打った日付を名乗り、
 *   「7 日に延ばした」という断りも出ない (断りは開始日から数えるので、始めて日が経った計画では出ない)。
 * - 今日の日付が読めないときの断りの文面 (「約 10 年より先です」と、実際と違う理由を言う)。
 * - 上限を超えたときの文の「完了した物を整理する」(会話にタスクを消す・整理する命令が無い)。
 * - 4 桁以上の数の並び (先頭の 3 桁だけを番号として読む)。
 *
 * 日付は固定 (実時計を読まない)。状態は会話 (`coachTurn`) で作り、会話では作れない形
 * (完了日を持たない古い保存値・件数の境目) だけを、保存値として読める形で手で組む。
 */
import { describe, expect, it } from 'vitest';
import { MAX_NODES, buildTree, coachTurn, critique, personaOf, renderTree, sanitizeCoachState, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';

/** 聞き取りを始めた日。 */
const START = '2026-12-01';
/** 作り直す日。 */
const TODAY = '2026-12-23';

const say = (s: CoachState | null, line: string, today: string = TODAY): CoachTurn => {
  const t = coachTurn(s, line, today);
  if (t === null) throw new Error(`コーチが応答しませんでした: ${line}`);
  return t;
};

const stateOf = (t: CoachTurn): CoachState => {
  if (t.state === null) throw new Error('状態がありません');
  return t.state;
};

/** 発話を順に渡して状態を進める (どれも `day` の発話として)。 */
const after = (s: CoachState, day: string, lines: readonly string[]): CoachState => lines.reduce<CoachState>((acc, l) => stateOf(say(acc, l, day)), s);

const INTERVIEW: readonly string[] = ['目標を決めたい', '1', '月の売上を 100 万円にする', '家族を安心させたいから', '2027-03-31', '1時間', '月次売上が 100 万円を超えること', '営業の時間が取れない'];

/** 聞き取りが終わり、計画の確認を待っている状態 (経営者・障害あり = 19 ノード)。 */
const reviewState = (): CoachState => {
  let s: CoachState | null = null;
  for (const l of INTERVIEW) s = say(s, l, START).state;
  if (s === null) throw new Error('聞き取りが終わりませんでした');
  return s;
};

/** 計画を確定した状態。番号は 1 目的・2 ゴール・3/8/12/16 マイルストーン・4 障害への対処・ほかは段階ごとのタスク。 */
const activeState = (): CoachState => stateOf(say(reviewState(), '進めて', START));

/** 経営者の立場の表 (検査の中で引く —— 読み込みの時点で製品の関数を評価しない)。 */
const owner = (): ReturnType<typeof personaOf> => personaOf('owner');

const nodeOf = (s: CoachState, id: number): GoalNode => {
  const n = s.nodes.find((x) => x.id === id);
  if (n === undefined) throw new Error(`#${id} がありません`);
  return n;
};

/** 答えを差し替えて、何も引き継がずに逆算した木 (作り直しの土台。ここへ引き継ぐ物を重ねたのが期待値)。 */
const freshTree = (s: CoachState, answers: CoachState['answers']): CoachState =>
  buildTree({ v: 1, phase: s.phase, persona: s.persona, answers, startedOn: s.startedOn, nodes: [], nextId: 1 }, TODAY);

/** 土台の木のノードを、番号ごとに書き換える。 */
const patched = (fresh: CoachState, patch: Readonly<Record<number, Partial<GoalNode>>>): GoalNode[] => fresh.nodes.map((n) => ({ ...n, ...(patch[n.id] ?? {}) }));

/** 「自分で疑ってみた点」の中身 (疑いが 1 つ以上在る計画で使う)。 */
const doubts = (s: CoachState): string => {
  const items = critique(s, TODAY);
  if (items.length === 0) throw new Error('疑いが 0 件の計画は、この組み立てでは表せません');
  return items.map((c) => `${c.severity === 'warn' ? '⚠' : '💭'} ${c.message}`).join('\n');
};

/** 作り直しの返事の全文。 */
const reply = (head: string, done: number, extra: number, s: CoachState, tail = ''): string =>
  `${head}\n完了済みの ${done} 件はそのまま、自分で足した・割ったタスク ${extra} 件も引き継ぎました。\n\n${renderTree(s)}\n\n--- 自分で疑ってみた点 ---\n${doubts(s)}${tail}`;

const DUE_HEAD = '📆 期限を 2027-06-30 に変えて、逆算し直しました。';
const NEW_DUE_ANSWERS = (s: CoachState): CoachState['answers'] => ({ ...s.answers, due: '2027-06-30' });

/** 自分で足したタスクを `count` 件、最初のマイルストーンの下に置く (題は重ならない)。 */
const crowd = (s: CoachState, count: number): CoachState => {
  const first = nodeOf(s, 3);
  const extra: GoalNode[] = Array.from({ length: count }, (_, i) => ({ id: s.nextId + i, parent: first.id, kind: 'task', title: `自分で足した ${i}`, due: first.due, minutes: 10, done: false }));
  return { ...s, nodes: [...s.nodes, ...extra], nextId: s.nextId + count };
};

/** 手で組んだ状態が、保存値として読める形であること (読めない形を相手に検査しない)。 */
const readable = (s: CoachState): void => {
  expect(sanitizeCoachState(JSON.parse(JSON.stringify(s)))).toEqual(s);
};

describe('ゴールコーチの作り直し: 進み具合を引き継ぐ', () => {
  it('完了・完了日・優先度・習慣・自分で足したタスクを引き継ぎ、割ったタスクは元の 1 つへ戻す (状態・文・ボタンの全文)', () => {
    let s = activeState();
    expect(s.nodes).toHaveLength(19);
    expect(s.nextId).toBe(20);
    s = after(s, '2026-12-20', ['#5 優先度を上げて', '#6 習慣にする', '追加: 見積書のひな形を作る', '#9 できなかった 大きすぎた']);
    // 割った結果: #9 → #9・#21・#22 (どれも 10 分)。
    expect(s.nodes.filter((n) => n.title.startsWith(`${owner().stages[1].steps[0]!.title}（`)).map((n) => n.id)).toEqual([9, 21, 22]);
    // #9 の部品は 3 つとも完了 (並びの最後の部品がいちばん古く、最初の部品がいちばん新しい)。
    s = after(s, '2026-12-20', ['#22 完了']);
    s = after(s, '2026-12-21', ['#4 完了', '#21 完了']);
    s = after(s, '2026-12-22', ['#6 完了', '#9 完了']);
    expect(nodeOf(s, 9).doneOn).toBe('2026-12-22');
    expect(nodeOf(s, 21).doneOn).toBe('2026-12-21');
    expect(nodeOf(s, 22).doneOn).toBe('2026-12-20');
    expect(s.nodes).toHaveLength(22);
    expect(s.nextId).toBe(23);

    const t = say(s, '期限を変える: 2027-06-30');

    const answers = NEW_DUE_ANSWERS(s);
    const fresh = freshTree(s, answers);
    expect(fresh.nodes).toHaveLength(19);
    const first = nodeOf(fresh, 3);
    expect(first.kind).toBe('milestone');
    const expected: CoachState = {
      v: 1,
      phase: 'active',
      persona: 'owner',
      answers,
      startedOn: START,
      nodes: [
        ...patched(fresh, {
          4: { done: true, doneOn: '2026-12-21' }, // 完了と完了日
          5: { priority: 1 }, // 優先度
          6: { repeat: 'daily', doneOn: '2026-12-22' }, // 習慣と、その最後の完了日 (習慣は完了にならない)
          9: { done: true, doneOn: '2026-12-22' }, // 部品がすべて完了 → 元も完了。完了日は部品のいちばん新しい日
        }),
        // 自分で足したタスクは、最初のマイルストーンの下へ、その期日で付け直す。
        { id: 20, parent: first.id, kind: 'task', title: '見積書のひな形を作る', due: first.due, minutes: 30, done: false },
      ],
      // 番号は使い回さない (2026-12-23): 引き継いだタスクは元の番号のまま、次の番号も作り直す前の続き。
      // 直す前は 21 へ詰め直していて、割った後に足したタスクの番号が別のタスクを指すことが在った。
      nextId: 23,
    };
    // 欄の有無まで一致する (持っていない優先度・習慣・完了日を、空の欄として足さない)。
    expect(t.state).toStrictEqual(expected);
    const next = stateOf(t);
    expect(Object.hasOwn(nodeOf(next, 5), 'priority')).toBe(true);
    expect(Object.hasOwn(nodeOf(next, 7), 'priority')).toBe(false);
    expect(Object.hasOwn(nodeOf(next, 6), 'repeat')).toBe(true);
    expect(Object.hasOwn(nodeOf(next, 7), 'repeat')).toBe(false);
    expect(Object.hasOwn(nodeOf(next, 4), 'doneOn')).toBe(true);
    expect(Object.hasOwn(nodeOf(next, 7), 'doneOn')).toBe(false);
    expect(nodeOf(next, 20).parent).toBe(3);
    expect(nodeOf(next, 20).due).toBe('2027-02-09');
    readable(next);

    // 引き継いだ件数は数えたとおり: 完了は #4 と (部品がそろった) #9 の 2 件、足した物は 1 件。確定後なので「進めて」の案内は付けない。
    expect(t.text).toBe(reply(DUE_HEAD, 2, 1, expected));
    expect(t.text.split('\n').slice(0, 2)).toEqual([DUE_HEAD, '完了済みの 2 件はそのまま、自分で足した・割ったタスク 1 件も引き継ぎました。']);
    // 木の行は、組み立てた期待値 (上の全文) とは別に字面でも留める (完了の印・優先度・習慣・足したタスク)。
    const lines = t.text.split('\n');
    expect(lines).toContain('  🎯 月の売上を 100 万円にする (〜2027-06-30)');
    expect(lines).toContain('      ☑ #4 「営業の時間が取れない」への対処を 1 つ決める (〜2027-02-09) 45分');
    expect(lines).toContain('      ☐ #5 直近 3 か月の売上と費用を一覧にする (〜2027-02-09) 40分 ⬆');
    expect(lines).toContain('      ☐ #6 一番大きい費用を 3 つ書き出す (〜2027-02-09) 20分 🔁毎日');
    expect(lines).toContain('      ☐ #20 見積書のひな形を作る (〜2027-02-09) 30分');
    expect(lines).toContain('      ☑ #9 打ち手の候補を 5 つ書く (〜2027-03-28) 30分');
    // 割った部品 (#21・#22) の行は残らない (上の行が在るので、この走査は木の行に当たっている)。
    expect(lines.filter((l) => l.includes('打ち手の候補を 5 つ書く'))).toHaveLength(1);
    expect(t.suggestions).toEqual(['今日の予定', '全体を見せて', '見直して']);
    expect(t.relatedServices).toEqual(owner().services);
  });

  it('割ったタスクの部品が 1 つでも残っていれば、元のタスクを完了にしない (すべて完了になって初めて完了にする)', () => {
    const orig = owner().stages[2].steps[0]!.title;
    const doneAsWhole = (x: CoachState): number[] => x.nodes.filter((n) => n.title === orig && n.done).map((n) => n.id);
    // #13 (45 分) を 3 つに割り (#13・#20・#21)、最初の部品だけを完了にする。
    const partly = after(activeState(), '2026-12-20', ['#13 できなかった 大きすぎた', '#13 完了']);
    expect(partly.nodes.filter((n) => n.title.startsWith(`${orig}（`)).map((n) => [n.id, n.done])).toEqual([[13, true], [20, false], [21, false]]);
    expect(doneAsWhole(stateOf(say(partly, '期限を変える: 2027-06-30')))).toEqual([]);
    // 対照: 残りの部品も完了にすれば、元のタスクが完了として戻る。
    const all = after(partly, '2026-12-21', ['#20 完了', '#21 完了']);
    expect(doneAsWhole(stateOf(say(all, '期限を変える: 2027-06-30')))).toEqual([13]);
  });

  it('計画の確認中 (review) に目標を変えると、確認の続きとして「進めて」の案内とボタンを出す', () => {
    const s = reviewState();
    expect(s.phase).toBe('review');
    const t = say(s, '目標を変える: 月の売上を 150 万円にする');
    const answers: CoachState['answers'] = { ...s.answers, goal: '月の売上を 150 万円にする' };
    const fresh = freshTree(s, answers);
    const expected: CoachState = { v: 1, phase: 'review', persona: 'owner', answers, startedOn: START, nodes: [...fresh.nodes], nextId: 20 };
    expect(t.state).toStrictEqual(expected);
    expect(nodeOf(stateOf(t), 2).title).toBe('月の売上を 150 万円にする');
    expect(t.text).toBe(reply('🎯 目標を「月の売上を 150 万円にする」に変えて、期限から逆算し直しました。', 0, 0, expected, '\n\nこの計画で進めてよければ「進めて」と答えてください。'));
    expect(t.suggestions).toEqual(['進めて', '見直して', 'やり直し']);
    expect(t.relatedServices).toEqual(owner().services);

    // 同じ変更でも、確定後 (active) なら案内は付けず、ふだんのボタンを出す。
    const a = activeState();
    const u = say(a, '目標を変える: 月の売上を 150 万円にする');
    const active: CoachState = { ...expected, phase: 'active' };
    expect(u.state).toStrictEqual(active);
    expect(u.text).toBe(reply('🎯 目標を「月の売上を 150 万円にする」に変えて、期限から逆算し直しました。', 0, 0, active));
    expect(u.suggestions).toEqual(['今日の予定', '全体を見せて', '見直して']);
  });

  it('マイルストーンと同じ題のタスクを自分で足していても、マイルストーンと取り違えずに足した物として引き継ぐ', () => {
    const milestoneTitle = owner().stages[0].title;
    const s = after(activeState(), '2026-12-20', [`追加: ${milestoneTitle}`]);
    expect(nodeOf(s, 20).title).toBe(milestoneTitle);
    const t = say(s, '期限を変える: 2027-06-30');
    const answers = NEW_DUE_ANSWERS(s);
    const fresh = freshTree(s, answers);
    const first = nodeOf(fresh, 3);
    expect(first.title).toBe(milestoneTitle);
    const expected: CoachState = {
      ...fresh,
      nodes: [...fresh.nodes, { id: 20, parent: 3, kind: 'task', title: milestoneTitle, due: first.due, minutes: 30, done: false }],
      nextId: 21,
    };
    expect(t.state).toStrictEqual(expected);
    expect(t.text).toBe(reply(DUE_HEAD, 0, 1, expected));
  });

  it('古い保存値に無かったタスクは、未完了のタスクとして戻る (無かった物を完了にしない・完了の件数にも数えない)', () => {
    const base = activeState();
    const s: CoachState = { ...base, nodes: base.nodes.filter((n) => n.id !== 7) };
    expect(s.nodes).toHaveLength(18);
    readable(s);
    const t = say(s, '期限を変える: 2027-06-30');
    const fresh = freshTree(s, NEW_DUE_ANSWERS(s));
    expect(t.state).toStrictEqual(fresh);
    expect(nodeOf(stateOf(t), 7)).toStrictEqual({ id: 7, parent: 3, kind: 'task', title: owner().stages[0].steps[2]!.title, due: nodeOf(fresh, 3).due, minutes: 30, done: false });
    expect(t.text).toBe(reply(DUE_HEAD, 0, 0, fresh));

    // 対照: 同じタスクを持っていて完了にしていれば、完了として戻り、1 件と数える。
    const done = after(base, '2026-12-20', ['#7 完了']);
    const u = say(done, '期限を変える: 2027-06-30');
    expect(nodeOf(stateOf(u), 7).done).toBe(true);
    expect(u.text.split('\n')[1]).toBe('完了済みの 1 件はそのまま、自分で足した・割ったタスク 0 件も引き継ぎました。');
  });
});

describe('ゴールコーチの作り直し: 割ったタスクの完了日', () => {
  /** #9 を 3 つに割り (#9・#20・#21)、3 つの部品の完了と完了日を手で置く (完了日の無い完了は古い版の保存値に在る)。 */
  const splitDone = (dates: readonly [string | null, string | null, string | null]): CoachState => {
    const s = after(activeState(), '2026-12-19', ['#9 できなかった 大きすぎた']);
    const ids = [9, 20, 21];
    const nodes = s.nodes.map((n) => {
      const i = ids.indexOf(n.id);
      if (i < 0) return n;
      const d = dates[i] ?? null;
      return d === null ? { ...n, done: true } : { ...n, done: true, doneOn: d };
    });
    const out: CoachState = { ...s, nodes };
    expect(out.nodes.filter((n) => n.done).map((n) => n.id)).toEqual(ids);
    readable(out);
    return out;
  };

  it('完了日の無い部品が混ざっていても、記録の在るいちばん新しい日を元のタスクの完了日にする', () => {
    const s = splitDone(['2026-12-20', null, '2026-12-21']);
    const t = say(s, '期限を変える: 2027-06-30');
    const fresh = freshTree(s, NEW_DUE_ANSWERS(s));
    const expected: CoachState = { ...fresh, nodes: patched(fresh, { 9: { done: true, doneOn: '2026-12-21' } }), nextId: s.nextId };
    expect(t.state).toStrictEqual(expected);
    expect(t.text).toBe(reply(DUE_HEAD, 1, 0, expected));

    // 並びの最後でない部品がいちばん新しくても、その日を選ぶ (並び順ではなく日付で選ぶ)。
    const mid = splitDone(['2026-12-20', '2026-12-22', '2026-12-21']);
    expect(nodeOf(stateOf(say(mid, '期限を変える: 2027-06-30')), 9).doneOn).toBe('2026-12-22');
  });

  it('どの部品にも完了日が無ければ、元のタスクは完了にするが、完了日の欄は作らない', () => {
    const s = splitDone([null, null, null]);
    const t = say(s, '期限を変える: 2027-06-30');
    const fresh = freshTree(s, NEW_DUE_ANSWERS(s));
    const merged = nodeOf(stateOf(t), 9);
    expect(merged).toStrictEqual({ ...nodeOf(fresh, 9), done: true });
    expect(Object.hasOwn(merged, 'doneOn')).toBe(false);
    expect(t.text.split('\n')[1]).toBe('完了済みの 1 件はそのまま、自分で足した・割ったタスク 0 件も引き継ぎました。');

    // 対照: 1 つでも完了日が在れば、欄ごと持つ。
    const dated = nodeOf(stateOf(say(splitDone([null, '2026-12-20', null]), '期限を変える: 2027-06-30')), 9);
    expect(Object.hasOwn(dated, 'doneOn')).toBe(true);
    expect(dated.doneOn).toBe('2026-12-20');
  });
});

describe('ゴールコーチの作り直し: 上限 (MAX_NODES)', () => {
  it('作り直した木がちょうど上限なら作り直す (1 つ手前も同じ)', () => {
    for (const total of [MAX_NODES - 1, MAX_NODES]) {
      const s = crowd(activeState(), total - 19);
      expect(s.nodes, String(total)).toHaveLength(total);
      readable(s);
      const t = say(s, '期限を変える: 2027-06-30');
      const next = stateOf(t);
      expect(next.answers.due, String(total)).toBe('2027-06-30');
      expect(next.nodes, String(total)).toHaveLength(total);
      expect(next.nextId, String(total)).toBe(total + 1);
      expect(t.text.split('\n').slice(0, 2), String(total)).toEqual([DUE_HEAD, `完了済みの 0 件はそのまま、自分で足した・割ったタスク ${total - 19} 件も引き継ぎました。`]);
      expect(t.suggestions, String(total)).toEqual(['今日の予定', '全体を見せて', '見直して']);
      readable(next);
    }
  });

  it('作り直した木が上限を 1 つでも超えるなら、切らずに断り、状態を変えない (上限と「やり直し」を名指しする・ボタンの全文)', () => {
    // 生成されたタスクが 1 つ欠けた 18 ノードに、自分で足した 182 件 = 200 ノード。作り直すと 19 + 182 = 201 で上限を超える。
    const base = activeState();
    const s = crowd({ ...base, nodes: base.nodes.filter((n) => n.id !== 7) }, MAX_NODES - 18);
    expect(s.nodes).toHaveLength(MAX_NODES);
    readable(s);
    const t = say(s, '期限を変える: 2027-06-30');
    expect(t.state).toBe(s);
    expect(stateOf(t).answers.due).toBe('2027-03-31');
    // 断りは、理由 (上限) と、実際に使える逃げ口 (「やり直し」—— 下のボタンにも在る) を名指しする。
    // 文の「完了した物を整理する」は留めない: 会話にタスクを消す・整理する命令が無い (製品側の文面の話)。
    expect(t.text.startsWith(`計画を作り直すと大きくなりすぎます (上限 ${MAX_NODES})。`)).toBe(true);
    expect(t.text).toContain('「やり直し」で作り直してください。');
    expect(t.suggestions).toEqual(['全体を見せて', 'やり直し']);
    expect(t.relatedServices).toEqual(owner().services);

    // 対照: 足した物が 1 件少なければ (19 + 181 = 200)、同じ発話で作り直す。
    const fits = crowd({ ...base, nodes: base.nodes.filter((n) => n.id !== 7) }, MAX_NODES - 19);
    expect(stateOf(say(fits, '期限を変える: 2027-06-30')).answers.due).toBe('2027-06-30');
  });
});

describe('ゴールコーチの作り直し: 受け取る期限の境目', () => {
  it('昨日は断り (状態を変えない)、今日と明日は受ける', () => {
    const s = activeState();
    const past = say(s, '期限を変える: 2026-12-22');
    expect(past.state).toBe(s);
    expect(past.text).toBe('2026-12-22 はすでに過ぎています。これから先の日付で教えてください。');
    expect(past.suggestions).toEqual([]);

    // 受けたこと (答えが変わること) だけを見る。7 日未満の期限では、木のゴールが今日 + 7 日に置かれるのに
    // 返事は打った日付を名乗り、延ばした断りも出ない —— その返事の文面は仕様として留めない (製品側の話)。
    for (const due of ['2026-12-23', '2026-12-24']) {
      const t = say(s, `期限を変える: ${due}`);
      expect(t.state, due).not.toBe(s);
      expect(stateOf(t).answers.due, due).toBe(due);
    }
    // 7 日以上先の期限なら、返事の日付と木のゴールの期日が一致する。
    const far = say(s, '期限を変える: 2026-12-30');
    expect(far.text.split('\n')[0]).toBe('📆 期限を 2026-12-30 に変えて、逆算し直しました。');
    expect(stateOf(far).nodes.find((n) => n.kind === 'goal')?.due).toBe('2026-12-30');
  });

  it('今日の日付が読めないときは、期限を変えない (読める日付なら同じ発話で変わる)', () => {
    const s = activeState();
    const t = say(s, '期限を変える: 2027-06-30', '2026-13-01'); // 13 月は暦に無い
    expect(t.state).toBe(s);
    expect(stateOf(t).answers.due).toBe('2027-03-31');
    expect(t.suggestions).toEqual([]);
    // 断りの文面は留めない (この場合の文は「約 10 年より先です」と、実際と違う理由を言う —— 製品側の話)。
    // 対照: 今日が読めれば、同じ発話で期限が変わる。
    expect(stateOf(say(s, '期限を変える: 2027-06-30')).answers.due).toBe('2027-06-30');
  });
});

describe('ゴールコーチ: # の無い番号は、3 桁までの数の並びを読む', () => {
  it('「13 完了」は #13 を完了にする (先頭の 1 桁だけを読んで #1 と取り違えない)', () => {
    const s = activeState();
    const t = say(s, '13 完了');
    const next = stateOf(t);
    expect(nodeOf(next, 13)).toStrictEqual({ ...nodeOf(s, 13), done: true, doneOn: TODAY });
    expect(next.nodes.filter((n) => n.done).map((n) => n.id)).toEqual([13]);
    expect(t.text.split('\n')[0]).toBe(`☑ #13 「${owner().stages[2].steps[0]!.title}」を完了にしました。残り 12 件。`);

    // 取り消しも同じ読み方で、同じタスクへ戻る。
    const back = say(next, '13 の完了を取り消して');
    expect(back.state).toStrictEqual(s);
    expect(back.text.split('\n')[0]).toBe(`↩ #13 「${owner().stages[2].steps[0]!.title}」の完了を取り消しました。`);
  });

  it('3 桁の番号も読む', () => {
    const s = crowd(activeState(), 110);
    expect(nodeOf(s, 120).title).toBe('自分で足した 100');
    const t = say(s, '120 完了');
    expect(stateOf(t).nodes.filter((n) => n.done).map((n) => n.id)).toEqual([120]);
    expect(t.text.split('\n')[0]).toBe('☑ #120 「自分で足した 100」を完了にしました。残り 122 件。');
  });
});
