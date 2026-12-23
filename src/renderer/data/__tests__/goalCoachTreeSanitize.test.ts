/**
 * ゴールコーチ: 逆算の木の組み立て・今日の予定の並びと境目・保存値の読みの「端」。
 *
 * `goalCoach.test.ts` は会話を通して全体を見る。ここは値そのものを留める ——
 *   - 木: 立場ごとの段階・答えが無い欄の表示・障害のタスクは最初の段階に 1 件だけ
 *   - 予定: 期日 → 番号の順・使える時間ちょうどの境目・「期日を過ぎた」は今日を含まない
 *   - 保存値: 欄ごとに「読める値」と「読めない値」を対で置く (読めない値だけを置くと、
 *     土台の保存値がそもそも読めていなくても通ってしまう)
 *
 * 今日は固定の日付を使う (時計は読まない)。
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_HABITS,
  MAX_NODES,
  MAX_PRIORITY,
  MAX_TASK_MINUTES,
  PERSONAS,
  buildTree,
  dailyPlan,
  newCoachState,
  sanitizeCoachState,
  type CoachState,
  type GoalNode,
  type PersonaId,
  type QuestionKey,
} from '../goalCoach';
import { addIsoDays } from '../../../shared/isoDate';

const TODAY = '2026-12-23';
const YESTERDAY = '2026-12-22';
const TOMORROW = '2026-12-24';

// ---------------------------------------------------------------------------
// 逆算の木
// ---------------------------------------------------------------------------

type Answers = Readonly<Partial<Record<QuestionKey, string>>>;

/** 聞き取りが済んだ状態 (木はまだ無い)。 */
function interviewed(persona: PersonaId | null, answers: Answers): CoachState {
  return { ...newCoachState(TODAY), phase: 'review', persona, answers };
}

const FULL: Answers = {
  goal: '月の売上を 100 万円にする',
  why: '家族を安心させたいから',
  due: '2027-03-23',
  hours: '1時間',
  measure: '月次売上が 100 万円を超えること',
  blocker: 'なし',
};

const titlesOf = (s: CoachState, kind: GoalNode['kind']): string[] => s.nodes.filter((n) => n.kind === kind).map((n) => n.title);
const childrenOf = (s: CoachState, id: number): GoalNode[] => s.nodes.filter((n) => n.parent === id);
const milestonesOf = (s: CoachState): GoalNode[] => s.nodes.filter((n) => n.kind === 'milestone');

describe('ゴールコーチ: 逆算の木は選んだ立場の段階で作る', () => {
  it('どの立場でも、その立場の 4 段階と手順がそのまま並ぶ', () => {
    for (const p of PERSONAS) {
      const s = buildTree(interviewed(p.id, FULL), TODAY);
      expect(titlesOf(s, 'milestone'), p.id).toEqual(p.stages.map((st) => st.title));
      expect(titlesOf(s, 'task'), p.id).toEqual(p.stages.flatMap((st) => st.steps.map((step) => step.title)));
    }
    // 立場が違えば段階も違う (表の先頭の立場に倒れていない)。
    const student = buildTree(interviewed('student', FULL), TODAY);
    expect(titlesOf(student, 'milestone')).toEqual(['範囲と配点をつかむ', '勉強の型を決める', '回して定着させる', '本番に合わせる']);
  });

  it('立場が未選択 (null) の状態でも投げず、木の形 (目的・ゴール・期日つきの 4 段階) は保つ', () => {
    // 会話は立場を選ぶまで聞き取りへ進まないので、ここへ来るのは手で直した保存値だけ
    // (sanitizeCoachState は、phase が先へ進んだ persona: null を通す)。
    // ★ どの立場の段階で埋めるかは、ここでは留めない —— いまの実装は表の先頭 (経営者) の段階を黙って使い、
    //   同じ状態について critique と関連画面は「立場なし」として答える (立場ごとの失敗の形を言わない・画面を勧めない)。
    //   その食い違いは製品側の未決なので、検査で仕様として固定しない。留めるのは立場に依らない事だけ。
    const s = buildTree(interviewed(null, FULL), TODAY);
    expect(s.persona).toBeNull();
    expect(s.nodes.slice(0, 2).map((n) => [n.kind, n.title, n.due])).toEqual([
      ['purpose', '家族を安心させたいから', null],
      ['goal', '月の売上を 100 万円にする', '2027-03-23'],
    ]);
    // 期限まで 90 日 → 段階の期日は 67 / 45 / 22 / 0 日手前 (立場に依らない)。
    expect(milestonesOf(s).map((m) => [m.parent, m.due])).toEqual([
      [2, '2027-01-15'],
      [2, '2027-02-06'],
      [2, '2027-03-01'],
      [2, '2027-03-23'],
    ]);
  });
});

describe('ゴールコーチ: 答えが無い欄は「未記入」と書く (別の文字を入れない)', () => {
  it('目的・ゴールが無ければ未記入と書き、期限が無ければ 90 日後に置く', () => {
    const s = buildTree(interviewed('owner', {}), TODAY);
    expect(addIsoDays(TODAY, 90)).toBe('2027-03-23');
    expect(s.nodes[0]).toEqual({ id: 1, parent: null, kind: 'purpose', title: '(目的が未記入)', due: null, minutes: 0, done: false });
    expect(s.nodes[1]).toEqual({ id: 2, parent: 1, kind: 'goal', title: '(ゴールが未記入)', due: '2027-03-23', minutes: 0, done: false });
  });

  it('答えが在れば、その文がそのまま目的とゴールになる', () => {
    const s = buildTree(interviewed('owner', FULL), TODAY);
    expect(s.nodes[0]).toEqual({ id: 1, parent: null, kind: 'purpose', title: '家族を安心させたいから', due: null, minutes: 0, done: false });
    expect(s.nodes[1]).toEqual({ id: 2, parent: 1, kind: 'goal', title: '月の売上を 100 万円にする', due: '2027-03-23', minutes: 0, done: false });
  });

  it('障害の答えが無ければ、障害のタスクを作らない (段階ごとに手順の 3 件だけ)', () => {
    const owner = PERSONAS[0]!;
    const s = buildTree(interviewed('owner', {}), TODAY);
    expect(s.nodes).toHaveLength(2 + 4 + 12);
    expect(s.nextId).toBe(19);
    expect(titlesOf(s, 'task')).toEqual(owner.stages.flatMap((st) => st.steps.map((step) => step.title)));
    expect(milestonesOf(s).map((m) => childrenOf(s, m.id).length)).toEqual([3, 3, 3, 3]);
  });
});

describe('ゴールコーチ: 障害のタスクは最初の段階の先頭に 1 件だけ', () => {
  const blockerTitle = (b: string): string => `「${b}」への対処を 1 つ決める`;

  it('障害が書かれていれば、最初の段階の先頭に上限いっぱい (MAX_TASK_MINUTES 分) のタスクを 1 件置く (ほかの段階には置かない)', () => {
    const s = buildTree(interviewed('owner', { ...FULL, blocker: '営業の時間が取れない' }), TODAY);
    const stages = milestonesOf(s);
    const first = stages[0]!;
    // 期限まで 90 日 → 最初の段階は 90 × 3/4 = 67 日 (切り捨て) 手前 = 2027-01-15。
    expect(first).toEqual({ id: 3, parent: 2, kind: 'milestone', title: '現状の数字をつかむ', due: '2027-01-15', minutes: 0, done: false });
    expect(s.nodes[3]).toEqual({
      id: 4,
      parent: 3,
      kind: 'task',
      title: '「営業の時間が取れない」への対処を 1 つ決める',
      due: '2027-01-15',
      minutes: MAX_TASK_MINUTES,
      done: false,
    });
    expect(stages.map((m) => childrenOf(s, m.id).length)).toEqual([4, 3, 3, 3]);
    expect(s.nodes.filter((n) => n.title === blockerTitle('営業の時間が取れない'))).toHaveLength(1);
    expect(s.nodes).toHaveLength(2 + 4 + 12 + 1);
    expect(s.nextId).toBe(20);
  });

  it('「なし」の類・空の答えは障害として扱わない', () => {
    // 対になる見本: 障害が書かれていればタスクが増える (数が 18 → 19)。
    expect(buildTree(interviewed('owner', { ...FULL, blocker: '人手が足りない' }), TODAY).nodes).toHaveLength(19);
    for (const none of ['なし', 'ない', '特になし', '無し', 'ありません', '', '   ']) {
      const s = buildTree(interviewed('owner', { ...FULL, blocker: none }), TODAY);
      expect(s.nodes, `「${none}」`).toHaveLength(18);
      expect(milestonesOf(s).map((m) => childrenOf(s, m.id).length), `「${none}」`).toEqual([3, 3, 3, 3]);
    }
  });

  it('「ない」「なし」「無し」「ありません」で始まる別の文は、障害として扱う', () => {
    // ★ 留めるのは「語で始まるだけの、中身の在る障害を捨てない」ことだけ。
    //   「なし。」「特にありません」「特にない」「ナシ」のような *無いという答え* が、いまの実装では
    //   障害として読まれる (「「特にありません」への対処を 1 つ決める」というタスクになる) —— それは製品側の欠けで、
    //   ここでは仕様として固定しない (標本に入れない)。
    for (const b of ['ないものねだりで手が止まる', 'なしくずしに予定が流れる', '無しにできない会議が多い', 'ありませんと言えずに引き受ける']) {
      const s = buildTree(interviewed('owner', { ...FULL, blocker: b }), TODAY);
      expect(s.nodes[3]?.title, b).toBe(blockerTitle(b));
      expect(s.nodes, b).toHaveLength(19);
    }
  });
});

// ---------------------------------------------------------------------------
// 今日の予定
// ---------------------------------------------------------------------------

const task = (id: number, over: Partial<GoalNode> = {}): GoalNode => ({
  id,
  parent: null,
  kind: 'task',
  title: `タスク ${id}`,
  due: TOMORROW,
  minutes: 10,
  done: false,
  ...over,
});

function planning(nodes: readonly GoalNode[], hours = '1時間'): CoachState {
  return { ...newCoachState(TODAY), phase: 'active', persona: 'owner', answers: { hours }, nodes, nextId: 100 };
}

const ids = (nodes: readonly GoalNode[]): number[] => nodes.map((n) => n.id);

describe('ゴールコーチ: 今日の予定の並び (優先度が同じなら 期日 → 番号)', () => {
  it('期日の早い順に並ぶ (番号の順ではない)', () => {
    const s = planning([task(1, { due: '2027-02-01' }), task(2, { due: '2027-01-10' }), task(3, { due: '2027-01-20' })]);
    expect(ids(dailyPlan(s, TODAY).items)).toEqual([2, 3, 1]);
  });

  it('期日の無いタスクは、期日の在るタスクの後ろ', () => {
    const s = planning([task(1, { due: null }), task(2, { due: '2027-06-01' }), task(3, { due: null })]);
    expect(ids(dailyPlan(s, TODAY).items)).toEqual([2, 1, 3]);
  });

  it('同じ期日なら番号の小さい順 (保存の並びが番号の順でなくても)', () => {
    const s = planning([task(5), task(3), task(4)]);
    expect(ids(dailyPlan(s, TODAY).items)).toEqual([3, 4, 5]);
  });

  it('習慣は今日が期日として並び、同じ日なら番号の小さい順', () => {
    // 習慣 (#2) は普通のタスクの後ろに連結してから並べ直す —— 番号の順へ戻ることを見る。
    const s = planning([task(5, { due: TODAY }), task(2, { repeat: 'daily', due: '2027-06-01' }), task(7, { due: TOMORROW })]);
    expect(ids(dailyPlan(s, TODAY).items)).toEqual([2, 5, 7]);
  });

  it('習慣の印が付いていても、タスクでない節は予定に出ない', () => {
    // 段階に習慣の印が付いた保存値は sanitizeCoachState が断る。ここは、それを通らずに来た状態でも出さないこと (2 枚目の守り)。
    const milestone: GoalNode = { id: 1, parent: null, kind: 'milestone', title: '段階', due: TODAY, minutes: 0, done: false, repeat: 'daily' };
    const s = planning([milestone, task(2), task(3, { repeat: 'daily' })]);
    const plan = dailyPlan(s, TODAY);
    // 対になる見本: タスクの習慣 (#3) は出る。
    expect(ids(plan.items)).toEqual([3, 2]);
    expect(plan.minutes).toBe(20);
  });
});

describe('ゴールコーチ: 今日の予定は使える時間ちょうどまで入れる', () => {
  it('合計が使える時間とちょうど同じなら入れる (60 分に 30 + 30)', () => {
    const plan = dailyPlan(planning([task(1, { minutes: 30 }), task(2, { minutes: 30 }), task(3, { minutes: 30 })]), TODAY);
    expect(ids(plan.items)).toEqual([1, 2]);
    expect(plan.minutes).toBe(60);
    expect(plan.budget).toBe(60);
  });

  it('1 分でも超えるなら入れず、そこで止める (60 分に 30 + 31 —— 後ろの 5 分のタスクで埋めない)', () => {
    const plan = dailyPlan(planning([task(1, { minutes: 30 }), task(2, { minutes: 31 }), task(3, { minutes: 5 })]), TODAY);
    expect(ids(plan.items)).toEqual([1]);
    expect(plan.minutes).toBe(30);
  });

  it('1 分足りないなら入れる (60 分に 30 + 29)', () => {
    const plan = dailyPlan(planning([task(1, { minutes: 30 }), task(2, { minutes: 29 }), task(3, { minutes: 2 })]), TODAY);
    expect(ids(plan.items)).toEqual([1, 2]);
    expect(plan.minutes).toBe(59);
  });
});

describe('ゴールコーチ: 「期日を過ぎた」は今日を含まない', () => {
  it('昨日が期日のタスクだけが過ぎている (今日・明日・期日なし・習慣は数えない)', () => {
    const s = planning([
      task(1, { due: YESTERDAY }),
      task(2, { due: TODAY }),
      task(3, { due: TOMORROW }),
      task(4, { due: null }),
      task(5, { due: YESTERDAY, repeat: 'daily' }),
      task(6, { due: '2026-01-05' }),
    ]);
    expect(ids(dailyPlan(s, TODAY).overdue)).toEqual([6, 1]);
    // 1 日進めば、今日が期日だった #2 も過ぎた側に入る。
    expect(ids(dailyPlan(s, TOMORROW).overdue)).toEqual([6, 1, 2]);
  });
});

// ---------------------------------------------------------------------------
// 保存値の読み
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;

const rawNode = (over: Raw = {}): Raw => ({ id: 1, parent: null, kind: 'task', title: '一覧にする', due: '2027-01-10', minutes: 30, done: false, ...over });

const rawState = (over: Raw = {}): Raw => ({
  v: 1,
  phase: 'active',
  persona: 'owner',
  answers: { goal: '売上を伸ばす' },
  startedOn: TODAY,
  nodes: [rawNode()],
  nextId: 10,
  ...over,
});

/**
 * その種類のノードとして筋の通った欄 (タスク以外は所要 0 分・目的は期日なし)。
 * 種類の検査の見本が「目的なのに 30 分・期日つき」でも読める、という別の緩さに寄りかからないようにする。
 */
const shaped = (kind: string): Raw => (kind === 'task' ? { kind } : kind === 'purpose' ? { kind, minutes: 0, due: null } : { kind, minutes: 0 });

/** ノード 1 件だけの保存値を読む (読めなければ null)。 */
const readNode = (over: Raw): GoalNode | null => sanitizeCoachState(rawState({ nodes: [rawNode(over)] }))?.nodes[0] ?? null;

const GOOD_NODE: GoalNode = { id: 1, parent: null, kind: 'task', title: '一覧にする', due: '2027-01-10', minutes: 30, done: false };

describe('ゴールコーチ: 保存値の読み (状態)', () => {
  it('読める保存値は、欄を足しも引きもせずに返す (保留が無ければ splitFor の欄を生やさない)', () => {
    const s = sanitizeCoachState(rawState());
    expect(s).toStrictEqual({
      v: 1,
      phase: 'active',
      persona: 'owner',
      answers: { goal: '売上を伸ばす' },
      startedOn: TODAY,
      nodes: [GOOD_NODE],
      nextId: 10,
    });
    expect(Object.keys(s ?? {})).toEqual(['v', 'phase', 'persona', 'answers', 'startedOn', 'nodes', 'nextId']);
    // 対になる見本: 保留が在れば splitFor の欄が付く。
    const held = sanitizeCoachState(rawState({ splitFor: 1 }));
    expect(held?.splitFor).toBe(1);
    expect(Object.keys(held ?? {})).toEqual(['v', 'phase', 'persona', 'answers', 'startedOn', 'nodes', 'nextId', 'splitFor']);
  });

  it('物でない保存値は、投げずに null', () => {
    expect(sanitizeCoachState(rawState())).not.toBeNull();
    for (const raw of [undefined, null, 'abc', 5, true, [], [rawState()]]) {
      expect(sanitizeCoachState(raw), String(raw)).toBeNull();
    }
  });

  it('版 (v) が 1 でなければ読まない', () => {
    expect(sanitizeCoachState(rawState({ v: 1 }))?.v).toBe(1);
    expect(sanitizeCoachState(rawState({ v: 2 }))).toBeNull();
    expect(sanitizeCoachState(rawState({ v: '1' }))).toBeNull();
    expect(sanitizeCoachState(rawState({ v: undefined }))).toBeNull();
  });

  it('answers が物でなければ読まない (文字列・数を「答えなし」と読み替えない)', () => {
    expect(sanitizeCoachState(rawState({ answers: {} }))?.answers).toEqual({});
    for (const answers of ['goal', 5, true, null, undefined, ['売上']]) {
      expect(sanitizeCoachState(rawState({ answers })), String(answers)).toBeNull();
    }
  });

  it('nextId は 1 以上の整数だけ (文字列・小数・0 は読まない)', () => {
    expect(sanitizeCoachState(rawState({ nodes: [], nextId: 1 }))?.nextId).toBe(1);
    expect(sanitizeCoachState(rawState({ nextId: 99 }))?.nextId).toBe(99);
    for (const nextId of ['99', 99.5, 0, -1, Number.NaN, null, undefined]) {
      expect(sanitizeCoachState(rawState({ nodes: [], nextId })), `nextId=${String(nextId)} (ノードなし)`).toBeNull();
      expect(sanitizeCoachState(rawState({ nextId })), `nextId=${String(nextId)}`).toBeNull();
    }
  });

  it('ノードの番号は nextId より小さい (nextId と同じ番号のノードが在れば読まない)', () => {
    const nodes = [rawNode({ id: 1 }), rawNode({ id: 2 }), rawNode({ id: 3 })];
    expect(sanitizeCoachState(rawState({ nodes, nextId: 4 }))?.nodes.map((n) => n.id)).toEqual([1, 2, 3]);
    expect(sanitizeCoachState(rawState({ nodes, nextId: 3 }))).toBeNull();
    expect(sanitizeCoachState(rawState({ nodes, nextId: 2 }))).toBeNull();
  });

  it(`ノードは ${MAX_NODES} 件まで読み、1 件でも超えれば読まない (切らない)`, () => {
    const many = (count: number): Raw => rawState({ nodes: Array.from({ length: count }, (_, i) => rawNode({ id: i + 1 })), nextId: count + 1 });
    expect(sanitizeCoachState(many(MAX_NODES))?.nodes).toHaveLength(MAX_NODES);
    expect(sanitizeCoachState(many(MAX_NODES + 1))).toBeNull();
  });

  it(`習慣は ${MAX_HABITS} 件まで読み、1 件でも超えれば読まない`, () => {
    const habits = (count: number): Raw => rawState({ nodes: Array.from({ length: count }, (_, i) => rawNode({ id: i + 1, repeat: 'daily' })), nextId: count + 1 });
    expect(sanitizeCoachState(habits(MAX_HABITS))?.nodes.map((n) => n.repeat)).toEqual(Array.from({ length: MAX_HABITS }, () => 'daily'));
    expect(sanitizeCoachState(habits(MAX_HABITS + 1))).toBeNull();
    // 習慣でないタスクは数えない (6 件のうち習慣が 5 件なら読める)。
    const mixed = rawState({ nodes: [...Array.from({ length: MAX_HABITS }, (_, i) => rawNode({ id: i + 1, repeat: 'weekly' })), rawNode({ id: MAX_HABITS + 1 })], nextId: MAX_HABITS + 2 });
    expect(sanitizeCoachState(mixed)?.nodes).toHaveLength(MAX_HABITS + 1);
  });
});

describe('ゴールコーチ: 保存値の読み (ノードの欄ごと)', () => {
  it('読めるノードは、欄を足しも引きもせずに返す', () => {
    expect(readNode({})).toStrictEqual(GOOD_NODE);
    expect(readNode({ priority: 1, repeat: 'weekly', doneOn: YESTERDAY })).toStrictEqual({ ...GOOD_NODE, priority: 1, repeat: 'weekly', doneOn: YESTERDAY });
  });

  it('物でないノードは、投げずに null', () => {
    expect(sanitizeCoachState(rawState({ nodes: [rawNode()] }))).not.toBeNull();
    for (const bad of [null, undefined, 'task', 5, true, []]) {
      expect(sanitizeCoachState(rawState({ nodes: [bad] })), String(bad)).toBeNull();
    }
    // 欄を持たせた配列もノードとして読まない。
    expect(sanitizeCoachState(rawState({ nodes: [Object.assign([], rawNode())] }))).toBeNull();
  });

  it('id は 1 以上の整数だけ', () => {
    expect(readNode({ id: 1 })?.id).toBe(1);
    expect(readNode({ id: 9 })?.id).toBe(9);
    for (const id of ['x', '1', 1.5, 0, -1, Number.NaN, null, undefined]) {
      expect(readNode({ id }), `id=${String(id)}`).toBeNull();
    }
  });

  it('parent は null か整数だけ', () => {
    // 親 (#1 ゴール) と子 (#2 タスク) の 2 件。子の parent だけを差し替える。
    const readChild = (parent: unknown): GoalNode | null =>
      sanitizeCoachState(rawState({ nodes: [rawNode({ id: 1, kind: 'goal', minutes: 0 }), rawNode({ id: 2, parent })] }))?.nodes[1] ?? null;
    expect(readNode({ parent: null })).toStrictEqual(GOOD_NODE);
    expect(readChild(1)).toStrictEqual({ ...GOOD_NODE, id: 2, parent: 1 });
    for (const parent of ['x', '1', 1.5, Number.NaN, undefined, true]) {
      expect(readChild(parent), `parent=${String(parent)}`).toBeNull();
    }
  });

  it('kind は 4 種類の文字列だけ', () => {
    for (const kind of ['purpose', 'goal', 'milestone', 'task']) {
      expect(readNode(shaped(kind))?.kind, kind).toBe(kind);
    }
    for (const kind of ['x', '', 5, null, undefined, ['task']]) {
      expect(readNode({ kind }), `kind=${String(kind)}`).toBeNull();
    }
  });

  it('title は文字列だけ (数・欠けは、投げずに null)', () => {
    expect(readNode({ title: '  一覧に\nする  ' })?.title).toBe('一覧に する');
    for (const title of [5, null, undefined, ['一覧'], { text: '一覧' }]) {
      expect(readNode({ title }), `title=${String(title)}`).toBeNull();
    }
  });

  it(`minutes は 0〜${MAX_TASK_MINUTES} の有限の数だけ`, () => {
    expect(readNode({ minutes: 0 })?.minutes).toBe(0);
    expect(readNode({ minutes: 12.5 })?.minutes).toBe(12.5);
    expect(readNode({ minutes: MAX_TASK_MINUTES })?.minutes).toBe(MAX_TASK_MINUTES);
    for (const minutes of ['30', '', -1, -0.5, MAX_TASK_MINUTES + 1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, null, undefined, true]) {
      expect(readNode({ minutes }), `minutes=${String(minutes)}`).toBeNull();
    }
  });

  it('done は真偽値だけ', () => {
    expect(readNode({ done: true })?.done).toBe(true);
    expect(readNode({ done: false })?.done).toBe(false);
    for (const done of ['true', 'yes', 1, 0, null, undefined]) {
      expect(readNode({ done }), `done=${String(done)}`).toBeNull();
    }
  });

  it(`priority は ±${MAX_PRIORITY} までの整数 (端は読み、1 つ外は読まない)`, () => {
    expect(readNode({ priority: MAX_PRIORITY })?.priority).toBe(MAX_PRIORITY);
    expect(readNode({ priority: -MAX_PRIORITY })?.priority).toBe(-MAX_PRIORITY);
    expect(readNode({ priority: 0 })?.priority).toBe(0);
    for (const priority of [MAX_PRIORITY + 1, -(MAX_PRIORITY + 1), 0.5, '1', null, Number.NaN]) {
      expect(readNode({ priority }), `priority=${String(priority)}`).toBeNull();
    }
  });

  it('完了日・優先度はタスクだけが持てる (段階や目的に付いていれば読まない)', () => {
    expect(readNode({ kind: 'task', doneOn: YESTERDAY })?.doneOn).toBe(YESTERDAY);
    expect(readNode({ kind: 'task', priority: 1 })?.priority).toBe(1);
    for (const kind of ['purpose', 'goal', 'milestone']) {
      // 対になる見本: 同じノードは、完了日・優先度が無ければ読める (下の null は種類のせいではない)。
      expect(readNode(shaped(kind))?.kind, kind).toBe(kind);
      expect(readNode({ ...shaped(kind), doneOn: YESTERDAY }), `${kind} + doneOn`).toBeNull();
      expect(readNode({ ...shaped(kind), priority: 1 }), `${kind} + priority`).toBeNull();
      expect(readNode({ ...shaped(kind), priority: 1, doneOn: YESTERDAY }), `${kind} + 両方`).toBeNull();
    }
  });
});
