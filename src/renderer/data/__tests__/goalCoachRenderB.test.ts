/**
 * ゴールコーチが利用者へ見せる文面 (2026-12-23)。
 *
 * 計画の全体 (木)・今日の予定・自分で疑ってみた点・立場の一覧は、どれも**利用者が読んで次の一手を決める文**である。
 * 部分一致 (`toContain`) では、字下げ・番号・印・改行・「期日なし」のような 1 語が入れ替わっても通ってしまうので、
 * ここでは返ってくる文を**丸ごと**照合する。
 *
 * 状態は手で組み、`sanitizeCoachState` を通ること (= 保存した控えとして実在しうる形であること) を毎回確かめる。
 */
import { describe, expect, it } from 'vitest';
import {
  PERSONAS,
  coachTurn,
  critique,
  dailyPlan,
  detectPersona,
  newCoachState,
  personaOf,
  renderTree,
  sanitizeCoachState,
  type CoachState,
  type CoachTurn,
  type GoalNode,
  type PersonaId,
} from '../goalCoach';

const TODAY = '2026-12-23';

// --- 状態の組み立て ---------------------------------------------------------------

type NodeInput = Pick<GoalNode, 'id' | 'parent' | 'kind' | 'title'> & Partial<GoalNode>;

/** 欄を省いたノード (期日なし・0 分・未完了が既定)。 */
const node = (n: NodeInput): GoalNode => ({ due: null, minutes: 0, done: false, ...n });

/** 数字で測れ、目的が具体的で、期限が先にあり、障害が無い答え (疑う点が出ない聞き取り)。 */
const SOUND_ANSWERS: CoachState['answers'] = {
  goal: '月の売上を 100 万円にする',
  why: '家族が安心して暮らせるようにしたい',
  due: '2027-03-31',
  hours: '120分',
  measure: '月次の売上が 100 万円を超えること',
  blocker: 'なし',
};

function stateOf(phase: CoachState['phase'], persona: PersonaId | null, nodes: readonly GoalNode[], answers: CoachState['answers'] = SOUND_ANSWERS): CoachState {
  const state: CoachState = { v: 1, phase, persona, answers, startedOn: '2026-12-01', nodes, nextId: nodes.reduce((m, n) => Math.max(m, n.id), 0) + 1 };
  // 保存して読み戻しても同じ = 手で組んだ状態が、実在しうる控えの形である。
  expect(sanitizeCoachState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  return state;
}

/** コーチへ話す (応答が無ければ、その場で落とす)。 */
function say(state: CoachState | null, text: string): CoachTurn {
  const t = coachTurn(state, text, TODAY);
  if (t === null) throw new Error(`コーチが応答しませんでした: ${text}`);
  return t;
}

/** 目的 → ゴール → マイルストーン 2 つ → タスク (完了・優先度の上下・毎日と毎週の習慣)。 */
const TREE_NODES: readonly GoalNode[] = [
  node({ id: 1, parent: null, kind: 'purpose', title: '家族が安心して暮らせるようにしたい' }),
  node({ id: 2, parent: 1, kind: 'goal', title: '月の売上を 100 万円にする', due: '2027-03-31' }),
  node({ id: 3, parent: 2, kind: 'milestone', title: '現状の数字をつかむ', due: '2027-01-31' }),
  node({ id: 4, parent: 3, kind: 'task', title: '売上と費用を一覧にする', due: '2027-01-31', minutes: 40, done: true, doneOn: '2026-12-20' }),
  node({ id: 5, parent: 3, kind: 'task', title: '大きい費用を 3 つ書き出す', due: '2027-01-31', minutes: 20, priority: 2 }),
  node({ id: 6, parent: 3, kind: 'task', title: '朝に前日の売上を記録する', due: '2027-01-31', minutes: 10, repeat: 'daily' }),
  node({ id: 7, parent: 2, kind: 'milestone', title: '振り返って次の一手を決める', due: '2027-03-31' }),
  node({ id: 8, parent: 7, kind: 'task', title: '週末に数字を見直す', due: '2027-03-31', minutes: 30, repeat: 'weekly', priority: -1 }),
  node({ id: 9, parent: 7, kind: 'task', title: '次の期の打ち手を決める', due: '2027-03-31', minutes: 30 }),
];

const TREE_TEXT = [
  '🌱 家族が安心して暮らせるようにしたい',
  '  🎯 月の売上を 100 万円にする (〜2027-03-31)',
  '    🏁 現状の数字をつかむ (〜2027-01-31)',
  '      ☑ #4 売上と費用を一覧にする (〜2027-01-31) 40分',
  '      ☐ #5 大きい費用を 3 つ書き出す (〜2027-01-31) 20分 ⬆',
  '      ☐ #6 朝に前日の売上を記録する (〜2027-01-31) 10分 🔁毎日',
  '    🏁 振り返って次の一手を決める (〜2027-03-31)',
  '      ☐ #8 週末に数字を見直す (〜2027-03-31) 30分 🔁毎週 ⬇',
  '      ☐ #9 次の期の打ち手を決める (〜2027-03-31) 30分',
].join('\n');

/** 立場の一覧 (番号つき)。利用者はこの番号で答える。 */
const PERSONA_MENU = [
  '1. 経営者・事業主 — 売上・利益・資金繰り・採用など、事業の数字を動かしたい',
  '2. フリーランス・個人事業 — 案件・収入・税金・時間の使い方を整えたい',
  '3. 士業・専門職 — 顧客対応・書類・期限の管理を整えたい',
  '4. 会社員 — 仕事の成果・スキル・評価・転職準備を進めたい',
  '5. 学生・受験・資格 — 試験・資格・研究・進路の計画を立てたい',
  '6. 投資・資産形成 — 資産の目標・配分・リスクを整えたい',
  '7. 家計・暮らし・家族 — 家計・子育て・介護・住まいの段取りを整えたい',
].join('\n');

/**
 * 立場の表 (一覧の並び順)。**手で書く** —— 製品の `PERSONAS` から導くと、期待値を製品と同じ式で作ることになり
 * (ボタンの並びは製品も `PERSONAS.map((p) => p.label)`)、しかもファイルの読み込み時に評価される。
 * 製品の表と一致することは、下の「一覧の N 行目」の検査が `it` の中で確かめる。
 */
const PERSONA_ROWS: readonly (readonly [PersonaId, string])[] = [
  ['owner', '経営者・事業主'],
  ['freelancer', 'フリーランス・個人事業'],
  ['professional', '士業・専門職'],
  ['employee', '会社員'],
  ['student', '学生・受験・資格'],
  ['investor', '投資・資産形成'],
  ['household', '家計・暮らし・家族'],
];

/** 立場を選ぶボタン (一覧と同じ順)。 */
const PERSONA_LABELS: readonly string[] = ['経営者・事業主', 'フリーランス・個人事業', '士業・専門職', '会社員', '学生・受験・資格', '投資・資産形成', '家計・暮らし・家族'];

const PLAN_FOOT = '終わったら下の「できた」を押してください (見えないときは「今日の予定」と話すと出ます。「#番号 完了」と話しても記録できます)。';
const CRITIQUE_HEAD = '--- 自分で疑ってみた点 ---';

// --- 計画の全体 (木) --------------------------------------------------------------

describe('計画の全体: 木を 1 行 1 ノードで、深さの分だけ字下げして見せる', () => {
  it('★ 目的を根に、子を親のすぐ下へ 2 字ずつ下げて並べる。番号 (#) が付くのはタスクだけ', () => {
    const state = stateOf('active', 'owner', TREE_NODES);
    expect(renderTree(state)).toBe(TREE_TEXT);
    // 行の数 = ノードの数 (どのノードも 1 度だけ出る)
    expect(renderTree(state).split('\n')).toHaveLength(TREE_NODES.length);
  });

  it('「全体を見せて」と話すと、同じ木が返る (計画の確認中は、進め方も言う)', () => {
    const active = stateOf('active', 'owner', TREE_NODES);
    expect(say(active, '全体を見せて')).toEqual({ state: active, text: TREE_TEXT, suggestions: ['今日の予定', '見直して'], relatedServices: personaOf('owner').services });
    const review = stateOf('review', 'owner', TREE_NODES);
    expect(say(review, '全体を見せて')).toEqual({ state: review, text: `${TREE_TEXT}\n\nこの計画で進めてよければ「進めて」と答えてください。`, suggestions: ['進めて', 'やり直し'], relatedServices: personaOf('owner').services });
  });

  it('親を持たないノードだけが根になる (根が 2 つあれば、それぞれを左端から始める)', () => {
    const state = stateOf('active', 'owner', [
      node({ id: 1, parent: null, kind: 'purpose', title: '目的その一' }),
      node({ id: 2, parent: 1, kind: 'task', title: '目的の直下のタスク', due: '2027-01-10', minutes: 15 }),
      node({ id: 3, parent: null, kind: 'goal', title: '親の無いゴール', due: '2027-02-01' }),
      node({ id: 4, parent: 3, kind: 'milestone', title: '手前の段階', due: '2027-01-20' }),
    ]);
    expect(renderTree(state)).toBe(['🌱 目的その一', '  ☐ #2 目的の直下のタスク (〜2027-01-10) 15分', '🎯 親の無いゴール (〜2027-02-01)', '  🏁 手前の段階 (〜2027-01-20)'].join('\n'));
  });

  it('ノード 1 つなら 1 行 (改行も字下げも足さない)', () => {
    expect(renderTree(stateOf('active', 'owner', [node({ id: 1, parent: null, kind: 'purpose', title: '目的だけ' })]))).toBe('🌱 目的だけ');
    // ノードが 1 つも無い控えの木は、ここでは留めない: 製品はそのとき「全体を見せて」に空の文 ('') を返す
    // (理由を言わない空の吹き出し —— 製品の側の穴で、仕様として固定する物ではない。2026-12-23 の監査で実測)。
  });
});

// --- 今日の予定 -------------------------------------------------------------------

/** 優先度が +・0・− のタスク、毎日・毎週の習慣、期日の無いタスクを 1 つの予定に並べる (使える時間 120 分に収まる)。 */
const PLAN_NODES: readonly GoalNode[] = [
  node({ id: 1, parent: null, kind: 'purpose', title: '自信を持って働けるようになる' }),
  node({ id: 2, parent: 1, kind: 'goal', title: '資格の試験に合格する', due: '2027-03-31' }),
  node({ id: 3, parent: 2, kind: 'milestone', title: '勉強の型を決める', due: '2027-01-31' }),
  node({ id: 4, parent: 3, kind: 'task', title: '教材を 1 冊に絞る', due: '2027-01-31', minutes: 25 }),
  node({ id: 5, parent: 3, kind: 'task', title: '過去問を 1 回分解く', due: '2026-12-30', minutes: 30, priority: 1 }),
  node({ id: 6, parent: 3, kind: 'task', title: '朝に単語を 10 個覚える', due: '2027-01-31', minutes: 10, repeat: 'daily' }),
  node({ id: 7, parent: 3, kind: 'task', title: '週末に確認テストを解く', due: '2027-01-31', minutes: 15, repeat: 'weekly', priority: 2 }),
  node({ id: 8, parent: 3, kind: 'task', title: '上司に相談する', minutes: 15 }),
  node({ id: 9, parent: 3, kind: 'task', title: '机を片付ける', due: '2026-12-25', minutes: 10, priority: -1 }),
  node({ id: 10, parent: 3, kind: 'task', title: '試験の申し込みをする', due: '2026-12-10', minutes: 20, done: true, doneOn: '2026-12-09' }),
];

/** PLAN_NODES を 2026-12-23 に見たときの予定 (手で書いた全文)。 */
const PLAN_TEXT = [
  '📅 2026-12-23 の予定 (使える時間 120 分のうち 105 分)',
  '☐ #7 週末に確認テストを解く (15分・🔁毎週) ⬆',
  '☐ #5 過去問を 1 回分解く (30分・〜2026-12-30) ⬆',
  '☐ #6 朝に単語を 10 個覚える (10分・🔁毎日)',
  '☐ #4 教材を 1 冊に絞る (25分・〜2027-01-31)',
  '☐ #8 上司に相談する (15分・〜期日なし)',
  '☐ #9 机を片付ける (10分・〜2026-12-25) ⬇',
  '',
  PLAN_FOOT,
].join('\n');

describe('今日の予定: 1 行 1 タスクで、分と期日 (習慣は周期) を見せる', () => {
  it('★ ふつうのタスクは「〜期日」、習慣は「🔁毎日 / 🔁毎週」、期日の無いタスクは「〜期日なし」。優先度を上げた物は ⬆・下げた物は ⬇', () => {
    const state = stateOf('active', 'employee', PLAN_NODES);
    const t = say(state, '今日の予定');
    expect(t.text).toBe(PLAN_TEXT);
    expect(t.state).toEqual(state);
    expect(t.suggestions).toEqual(['✅ #7 できた', '✅ #5 できた', '💦 #5 できなかった', '✅ #6 できた', '全体を見せて', '見直して']);
    expect(t.relatedServices).toEqual(personaOf('employee').services);
    // 文の並びは dailyPlan と同じ (優先度 +2・+1・0 が 3 件・−1 の順)。期日を過ぎた物は無い。
    const plan = dailyPlan(state, TODAY);
    expect(plan.items.map((n) => [n.id, n.priority ?? 0])).toEqual([[7, 2], [5, 1], [6, 0], [4, 0], [8, 0], [9, -1]]);
    expect(plan.overdue).toEqual([]);
    // 標本: 同じ控えを年明けに見ると、期日 (12/25・12/30) を過ぎた 2 件が「過ぎた」に入る。
    expect(dailyPlan(state, '2027-01-05').overdue.map((n) => n.id)).toEqual([5, 9]);
  });

  it('★ 期日を過ぎた未完了が無ければ、遅れの警告は 1 字も足さない (予定の直後が、空行と結びの文)', () => {
    const state = stateOf('active', 'employee', [
      node({ id: 1, parent: null, kind: 'purpose', title: '自信を持って働けるようになる' }),
      node({ id: 2, parent: 1, kind: 'goal', title: '資格の試験に合格する', due: '2027-03-31' }),
      node({ id: 3, parent: 2, kind: 'milestone', title: '勉強の型を決める', due: '2026-12-23' }),
      node({ id: 4, parent: 3, kind: 'task', title: '教材を 1 冊に絞る', due: '2026-12-23', minutes: 25 }),
    ]);
    // 期日が今日ちょうどの物は「過ぎた」に数えない。標本: 同じ控えを翌日に見ると、同じタスクが「過ぎた」に入る。
    expect(dailyPlan(state, TODAY).overdue).toEqual([]);
    expect(dailyPlan(state, '2026-12-24').overdue.map((n) => n.id)).toEqual([4]);
    expect(say(state, '今日の予定').text).toBe(`📅 2026-12-23 の予定 (使える時間 120 分のうち 25 分)\n☐ #4 教材を 1 冊に絞る (25分・〜2026-12-23)\n\n${PLAN_FOOT}`);
  });

  /** 警告の行の頭 (件数)。後半の案内は `goalCoachTrueReplies.test.ts` が、案内どおりに話して通じることまで見る。 */
  const LATE_HEAD = (count: number): string => `⚠ 期日を過ぎた未完了が ${count} 件あります。`;
  /** 予定の文を「警告の行」と「それ以外の行」に分ける (警告の行は ⚠ で始まる行)。 */
  const splitLate = (text: string): { readonly rest: readonly string[]; readonly late: readonly string[] } => {
    const lines = text.split('\n');
    return { rest: lines.filter((l) => !l.startsWith('⚠')), late: lines.filter((l) => l.startsWith('⚠')) };
  };

  it('★ 期日を過ぎた未完了が在れば、その件数を予定の後ろ (結びの文の前) に言う。習慣と、期日が今日の物は数えない', () => {
    const base: readonly GoalNode[] = [
      node({ id: 1, parent: null, kind: 'purpose', title: '自信を持って働けるようになる' }),
      node({ id: 2, parent: 1, kind: 'goal', title: '資格の試験に合格する', due: '2027-03-31' }),
      node({ id: 3, parent: 2, kind: 'milestone', title: '勉強の型を決める', due: '2026-12-22' }),
      node({ id: 4, parent: 3, kind: 'task', title: '教材を 1 冊に絞る', due: '2026-12-22', minutes: 25 }),
      node({ id: 5, parent: 3, kind: 'task', title: '勉強の時間帯を決める', due: '2026-12-23', minutes: 15 }),
      node({ id: 6, parent: 3, kind: 'task', title: '朝に単語を 10 個覚える', due: '2026-12-01', minutes: 10, repeat: 'daily' }),
    ];
    const one = stateOf('active', 'employee', base);
    expect(dailyPlan(one, TODAY).overdue.map((n) => n.id)).toEqual([4]);
    const oneText = splitLate(say(one, '今日の予定').text);
    // 警告の行を除いた残り: 予定 → 空行 → (警告の行が在った所) → 空行 → 結びの文。
    expect(oneText.rest).toEqual([
      '📅 2026-12-23 の予定 (使える時間 120 分のうち 50 分)',
      '☐ #4 教材を 1 冊に絞る (25分・〜2026-12-22)',
      '☐ #5 勉強の時間帯を決める (15分・〜2026-12-23)',
      '☐ #6 朝に単語を 10 個覚える (10分・🔁毎日)',
      '',
      '',
      PLAN_FOOT,
    ]);
    expect(oneText.late).toHaveLength(1);
    expect(oneText.late[0]?.startsWith(LATE_HEAD(1))).toBe(true);
    // 警告は予定の最後の行のすぐ後 (空行を 1 つ挟む) に在る。
    expect(say(one, '今日の予定').text).toContain(`☐ #6 朝に単語を 10 個覚える (10分・🔁毎日)\n\n${LATE_HEAD(1)}`);
    const two = stateOf('active', 'employee', [...base, node({ id: 7, parent: 3, kind: 'task', title: '過去問を 1 回分解く', due: '2026-12-20', minutes: 30 })]);
    expect(dailyPlan(two, TODAY).overdue.map((n) => n.id)).toEqual([7, 4]);
    const twoText = splitLate(say(two, '今日の予定').text);
    expect(twoText.rest).toEqual([
      '📅 2026-12-23 の予定 (使える時間 120 分のうち 80 分)',
      '☐ #7 過去問を 1 回分解く (30分・〜2026-12-20)',
      '☐ #4 教材を 1 冊に絞る (25分・〜2026-12-22)',
      '☐ #5 勉強の時間帯を決める (15分・〜2026-12-23)',
      '☐ #6 朝に単語を 10 個覚える (10分・🔁毎日)',
      '',
      '',
      PLAN_FOOT,
    ]);
    expect(twoText.late).toHaveLength(1);
    expect(twoText.late[0]?.startsWith(LATE_HEAD(2))).toBe(true);
    // 標本: 1 件の警告の頭は、2 件の警告の行には当たらない (件数を見分けている)。
    expect(twoText.late[0]?.startsWith(LATE_HEAD(1))).toBe(false);
  });

  it('計画を確定したときも、同じ予定をそのまま添える', () => {
    const review = stateOf('review', 'employee', PLAN_NODES);
    const active: CoachState = { ...review, phase: 'active' };
    const t = say(review, '進めて');
    expect(t.state).toEqual(active);
    // 期待値は手で書いた全文 (製品の同じ関数に作らせない)。
    expect(t.text).toBe(`計画を確定しました。毎日、「今日の予定」と話しかけてください。\n\n${PLAN_TEXT}`);
  });
});

// --- 自分で疑ってみた点 -----------------------------------------------------------

/** 使える時間 (120 分 × 平日) に十分収まる、小さな計画。 */
const SMALL_NODES: readonly GoalNode[] = [
  node({ id: 1, parent: null, kind: 'purpose', title: '家族が安心して暮らせるようにしたい' }),
  node({ id: 2, parent: 1, kind: 'goal', title: '月の売上を 100 万円にする', due: '2027-03-31' }),
  node({ id: 3, parent: 2, kind: 'milestone', title: '現状の数字をつかむ', due: '2027-03-31' }),
  node({ id: 4, parent: 3, kind: 'task', title: '売上と費用を一覧にする', due: '2027-03-31', minutes: 40 }),
];

describe('自分で疑ってみた点: 疑いは 1 行 1 つ、強い疑い (⚠) と問いかけ (💭) を印で分ける', () => {
  it('★ 疑う点が 1 つも無いときは、空欄にせず「大きな穴は見当たりません」と言う', () => {
    // 立場が決まっていない控え (立場ごとの「失敗するとしたら」が付かない) で、答えがどれも具体的。
    const review = stateOf('review', null, SMALL_NODES);
    expect(critique(review, TODAY)).toEqual([]);
    // 前提: この控えには期日を過ぎた未完了が無い (在れば、その件数を疑う点として挙げる)。
    expect(dailyPlan(review, TODAY).overdue).toEqual([]);
    expect(say(review, '見直して')).toEqual({ state: { ...review, dueFor: { ids: [], yes: null, later: false, farewell: null } }, text: `${CRITIQUE_HEAD}\n今の情報の範囲では、大きな穴は見当たりません。`, suggestions: ['進めて', 'やり直し'], relatedServices: [] });
    const active = stateOf('active', null, SMALL_NODES);
    expect(say(active, '見直して')).toEqual({ state: active, text: `${CRITIQUE_HEAD}\n今の情報の範囲では、大きな穴は見当たりません。`, suggestions: ['今日の予定', '全体を見せて'], relatedServices: [] });
  });

  it('★ 疑う点が在るときは、その点だけを並べる (「見当たりません」とは言わない)。warn は ⚠、info は 💭', () => {
    // 測り方にも目標にも数字が無い (warn) + 立場ごとの失敗の形 (info)。
    const answers: CoachState['answers'] = { ...SOUND_ANSWERS, goal: '売上を増やす', measure: '売上が増えたかどうか' };
    const nodes = SMALL_NODES.map((n) => (n.kind === 'goal' ? { ...n, title: '売上を増やす' } : n));
    const state = stateOf('active', 'owner', nodes, answers);
    const items = critique(state, TODAY);
    expect(items.map((c) => c.severity)).toEqual(['warn', 'info']);
    expect(items[1]!.message).toBe(`失敗するとしたら: ${personaOf('owner').risk}。この形を避ける仕組み (測定日を予定に入れる・先に時間を確保する) を 1 つ置いてください。`);
    const text = `${CRITIQUE_HEAD}\n⚠ ${items[0]!.message}\n💭 ${items[1]!.message}`;
    const reply = say(state, '見直して');
    expect(reply).toEqual({ state, text, suggestions: ['今日の予定', '全体を見せて'], relatedServices: personaOf('owner').services });
    // 穴が無いときの文は、この答えのどこにも出ない。標本: 疑う点の無い控えでは、同じ語が実際に出る。
    expect(reply.text).not.toContain('見当たりません');
    expect(say(stateOf('active', null, SMALL_NODES), '見直して').text).toContain('見当たりません');
  });

  it('問いかけ (info) だけのときは 💭 だけ / 強い疑い (warn) だけのときは ⚠ だけが並ぶ', () => {
    // info だけ: 答えは具体的で、障害が書いてある (事実か思い込みかを問う) + 立場ごとの失敗の形。
    const infoOnly = stateOf('active', 'owner', SMALL_NODES, { ...SOUND_ANSWERS, blocker: '営業の時間が取れない' });
    const infos = critique(infoOnly, TODAY);
    expect(infos.map((c) => c.severity)).toEqual(['info', 'info']);
    expect(say(infoOnly, '見直して').text).toBe(
      `${CRITIQUE_HEAD}\n💭 「営業の時間が取れない」は事実ですか、それとも思い込みですか？ 先に小さく試して確かめれば、計画全体を変えずに済むかもしれません。\n💭 ${infos[1]!.message}`,
    );
    // warn だけ: 立場が決まっておらず、目的が短い + 数字が無い。
    const warnOnly = stateOf(
      'active',
      null,
      SMALL_NODES.map((n) => (n.kind === 'goal' ? { ...n, title: '売上を増やす' } : n)),
      { ...SOUND_ANSWERS, goal: '売上を増やす', why: '安心', measure: '売上が増えたかどうか' },
    );
    const warns = critique(warnOnly, TODAY);
    expect(warns.map((c) => c.severity)).toEqual(['warn', 'warn']);
    expect(say(warnOnly, '見直して').text).toBe(`${CRITIQUE_HEAD}\n⚠ ${warns[0]!.message}\n⚠ ${warns[1]!.message}`);
  });

  it('聞き取りが終わった直後の計画にも、木と疑う点を同じ形で添える', () => {
    let state: CoachState | null = null;
    let last: CoachTurn | null = null;
    for (const line of ['目標を決めたい', '会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', '1時間', '評価の面談で認められた点が 3 つ以上あること', 'なし']) {
      last = say(state, line);
      state = last.state;
    }
    if (last === null || state === null) throw new Error('聞き取りが終わりませんでした');
    expect(state.phase).toBe('review');
    const items = critique(state, TODAY);
    // 測り方に数 (3 つ以上) が書いてあり、目的も期限も障害も具体的なので、残るのは立場ごとの失敗の形だけ。
    expect(items.map((c) => c.severity)).toEqual(['info']);
    // 木は 目的 1 行 + ゴール 1 行 + 段階 4 行 + タスク 12 行で、字下げは深さ × 2 字 (手で書いた全文 —— 製品の renderTree に期待値を作らせない)。
    // 期限は 2026-12-23 の半年後 (2027-06-23)。段階は 182 日を 4 つに割って、手前ほど早い。
    const tree = [
      '🌱 自信を持って働けるようになる',
      '  🎯 評価を上げる (〜2027-06-23)',
      '    🏁 現状と期待をそろえる (〜2027-02-07)',
      '      ☐ #4 今期の自分の役割と評価の基準を書く (〜2027-02-07) 30分',
      '      ☐ #5 上司に期待値を確認する場を決める (〜2027-02-07) 15分',
      '      ☐ #6 現状の強みと足りない点を 3 つずつ書く (〜2027-02-07) 30分',
      '    🏁 伸ばす点を 1 つ決める (〜2027-03-24)',
      '      ☐ #8 伸ばす点の候補を挙げて 1 つ選ぶ (〜2027-03-24) 25分',
      '      ☐ #9 学ぶ方法と教材を決める (〜2027-03-24) 25分',
      '      ☐ #10 毎週の練習時間を予定に入れる (〜2027-03-24) 15分',
      '    🏁 実務で試す (〜2027-05-09)',
      '      ☐ #12 小さな仕事で 1 回試す (〜2027-05-09) 45分',
      '      ☐ #13 結果を上司か同僚に見てもらう (〜2027-05-09) 30分',
      '      ☐ #14 指摘を次の手順に反映する (〜2027-05-09) 30分',
      '    🏁 成果を示す (〜2027-06-23)',
      '      ☐ #16 before / after を数字か事実でまとめる (〜2027-06-23) 40分',
      '      ☐ #17 評価の場で話す要点を 3 行にする (〜2027-06-23) 20分',
      '      ☐ #18 次の目標を決める (〜2027-06-23) 25分',
    ];
    expect(state.nodes).toHaveLength(18);
    expect(renderTree(state).split('\n')).toEqual(tree);
    expect(last.text).toBe(
      `聞き取りを元に、期限から逆算して計画を作りました。\n\n${tree.join('\n')}\n\n${CRITIQUE_HEAD}\n💭 失敗するとしたら: ${personaOf('employee').risk}。この形を避ける仕組み (測定日を予定に入れる・先に時間を確保する) を 1 つ置いてください。\n\n` +
        'この計画で進めてよければ「進めて」と答えてください。直すなら「やり直し」、疑いを見直すなら「見直して」と答えてください。',
    );
  });
});

// --- 立場の一覧 -------------------------------------------------------------------

describe('立場の一覧: 1 から始まる番号つきで 1 行 1 つ。その番号で答えると、その行の立場になる', () => {
  it('★ コーチを始めると、挨拶・一覧 (1〜7)・答え方を返す。関連する画面はまだ無い', () => {
    expect(say(null, '目標を決めたい')).toEqual({
      state: newCoachState(TODAY),
      text:
        '🎯 ゴールコーチです。あなたの目標を聞き取り、期限から逆算して、今日やることまで落とし込みます。\n' +
        `まず、いちばん近いものを選んでください。\n${PERSONA_MENU}\n\n番号か、あてはまる言葉で答えてください。`,
      suggestions: PERSONA_LABELS,
      relatedServices: [],
    });
  });

  it('★ 一覧の N 行目の番号 N で答えると、N 行目の立場で聞き取りが始まる', () => {
    const lines = PERSONA_MENU.split('\n');
    // 手で書いた表 (立場と名前の並び) は、製品の表と同じ。一覧の各行は「番号. 名前 — 説明」。
    expect(PERSONAS.map((p) => [p.id, p.label])).toEqual(PERSONA_ROWS);
    expect(PERSONA_ROWS.map(([, label]) => label)).toEqual(PERSONA_LABELS);
    expect(lines).toEqual(PERSONAS.map((p, i) => `${i + 1}. ${p.label} — ${p.blurb}`));
    expect(lines).toHaveLength(7);
    PERSONA_ROWS.forEach(([id, label], i) => {
      const n = i + 1;
      expect(lines[i]?.startsWith(`${n}. ${label} — `), id).toBe(true);
      expect(detectPersona(String(n)), id).toBe(id);
      const t = say(newCoachState(TODAY), String(n));
      expect(t.state?.persona, id).toBe(id);
      expect(t.text.split('\n')[0], id).toBe(`「${label}」で進めます。いくつか質問します (やめるときは「コーチを終了」とだけ話してください)。(1/6)`);
    });
  });

  it('読み取れない答えには、番号の範囲と一覧をもう一度見せ、やめ方も言う', () => {
    const state = newCoachState(TODAY);
    expect(say(state, 'うーん')).toEqual({
      state,
      text: `読み取れませんでした。番号 (1〜7) か、あてはまる言葉で答えてください。\n${PERSONA_MENU}\n(やめるなら「コーチを終了」とだけ話してください)`,
      suggestions: [...PERSONA_LABELS, 'コーチを終了'],
      relatedServices: [],
    });
  });
});

// --- 関連する画面 -----------------------------------------------------------------

describe('関連する画面: 立場が決まっている間だけ出す。立場が無くなる場面 (終了・やり直し) では空', () => {
  it('★ 「やり直し」は立場を捨てるので、一覧へ戻り、関連する画面も空になる', () => {
    const active = stateOf('active', 'owner', TREE_NODES);
    // 直前までは、立場 (経営者) の画面を添えていた。
    expect(say(active, '全体を見せて').relatedServices).toEqual(['kpi', 'business', 'funding', 'tax-accountant']);
    expect(say(active, 'やり直し')).toEqual({
      state: newCoachState(TODAY),
      text: `最初からやり直します。間違えたときは、すぐ次に「元に戻す」と話すと戻せます。\n${PERSONA_MENU}\n\n番号か、あてはまる言葉で答えてください。`,
      suggestions: [...PERSONA_LABELS, '元に戻す'],
      relatedServices: [],
      before: active,
    });
  });

  it('★ 「コーチをやめる」は状態ごと捨てるので、関連する画面も空になる', () => {
    const active = stateOf('active', 'owner', TREE_NODES);
    expect(say(active, 'コーチをやめる')).toEqual({
      state: null,
      text: 'コーチを終了し、保存していた目標と計画を消しました。間違えたときは、すぐ次に「元に戻す」と話すと戻せます。また始めるときは「目標を決めたい」と話しかけてください。',
      suggestions: ['元に戻す', '目標を決めたい', '何ができる？'],
      relatedServices: [],
      before: active,
    });
  });
});
