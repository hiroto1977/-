/**
 * ゴールコーチ: **タスクを足す言い方** (「見積書を送るタスクを追加して」「追加で見積書を送る」「明日までに見積書を送るを追加」「追加: 見積書を送る 15分」) (2026-12-29)。
 *
 * 直す前は、「追加で…」の「で」や「というタスク」やかぎかっこが名前に入り、「明日までに」「15分」は名前に残るだけで、期日にも時間にもなっていなかった。
 *
 * - 名前から、区切り・「というタスク」・囲むかぎかっこを除く。
 * - 頭か後ろに書いた期日と時間は、読めて、付けられる値のときだけ、期日と時間にする。付けられない値は名前に残して、そう言う。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const STAGE = '2027-02-08';
const ASK = '足すタスクの名前が読めませんでした。';
/** 足したタスク 1 つだけの [名前, 時間, 期日]。ほかのタスクは変わっていないこと。 */
const added = (line: string): readonly [string, number, string | null] => {
  const { state } = say(PLAN, line);
  expect(state.nodes.slice(0, -1), line).toEqual(PLAN.nodes);
  const node = state.nodes[state.nodes.length - 1];
  return [String(node?.title), Number(node?.minutes), node?.due ?? null];
};
const all = (lines: readonly string[], ...want: readonly [string, number, string]): void => {
  for (const line of lines) expect(added(line), line).toEqual(want);
};
const asks = (lines: readonly string[]): void => {
  for (const line of lines) expect([say(PLAN, line).text.startsWith(ASK), say(PLAN, line).state.nodes], line).toEqual([true, PLAN.nodes]);
};

describe('ゴールコーチ: タスクを足す言い方', () => {
  it('★ 「追加で見積書を送る」「追加、見積書を送る」の区切りは、名前に入れない', () => {
    all(['追加: 見積書を送る', '追加で見積書を送る', '追加で、見積書を送る', '追加、見積書を送る', '追加して: 見積書を送る', 'タスクを追加して：見積書を送る', '新しく見積書を送るを追加', '見積書を送るを追加'], '見積書を送る', 30, STAGE);
    all(['追加でんわする'], 'でんわする', 30, STAGE);
  });

  it('★ 「見積書を送るというタスクを追加して」は、「見積書を送る」を足す。かぎかっこも除く', () => {
    all(['見積書を送るというタスクを追加して', '見積書を送るっていうタスクを追加', '見積書を送るのタスクを追加', '見積書を送るタスクを追加して', '見積書を送るタスクを作ってください', '見積書を送るタスクを入れてほしい', '見積書を送るをタスクに入れて', '見積書を送るをタスクに追加して', '「見積書を送る」を追加して', 'タスク「見積書を送る」を追加', '「見積書を送る」というタスクを作って', '「見積書を送る」タスクを作って'], '見積書を送る', 30, STAGE);
    all(['見積書作成のタスクを追加', '見積書作成タスクを作って'], '見積書作成', 30, STAGE);
    all(['今日やるというタスクを追加'], '今日やる', 30, STAGE);
    all(['追加: 「A」と「B」を比べる'], '「A」と「B」を比べる', 30, STAGE);
    all(['追加: 「A」と「B」'], '「A」と「B」', 30, STAGE);
    all(['追加: 請求書のタスク'], '請求書のタスク', 30, STAGE);
  });

  it('★ 名前ではない言葉のときは、足さずに名前を聞く', () => {
    asks(['今日やるタスクを追加', '先にやるタスクを追加', 'タスクを作って', '次にするタスクを追加して', '今日のタスクを追加', '今週提出分のタスクを追加', '未完了分のタスクを追加', 'コーチ終了タスクを追加', '田中さんのタスクを追加', '新しいタスクを作って', '新しいタスク', 'やることが増えた', '新しいタスクができました。', '新しくタスクを追加して']);
  });

  it('★ 書いた時間は、そのタスクの時間にする (5〜45 分)', () => {
    all(['追加: 見積書を送る 15分', '追加: 見積書を送る (15分)', '追加: 見積書を送る（15分）', '追加: 見積書を送る、15分', '追加: 15分で見積書を送る', '15分で見積書を送るを追加', '15分間で見積書を送るを追加'], '見積書を送る', 15, STAGE);
    all(['追加: 見積書を送る 5分'], '見積書を送る', 5, STAGE);
    all(['追加: 見積書を送る 45分'], '見積書を送る', 45, STAGE);
    expect(say(PLAN, '追加: 見積書を送る 15分').text).toBe(`#19 「見積書を送る」を追加しました (15分・〜${STAGE})。`);
    for (const name of ['毎日10分読書', '3分間スピーチの練習', '15分', '5分休む']) all([`追加: ${name}`], name, 30, STAGE);
  });

  it('★ 書いた期日は、そのタスクの期日にする (「〜まで」の日は、その時期の終わり)', () => {
    all(['追加: 明日までに見積書を送る', '明日までに見積書を送るを追加', '追加: あしたまでに、見積書を送る', '追加: 見積書を送る 明日まで', '追加: 見積書を送る (明日まで)', '追加: 見積書を送る、明日までに', '追加: 「見積書を送る」 明日まで'], '見積書を送る', 30, '2026-12-25');
    all(['3月10日までに見積書を送るを追加'], '見積書を送る', 30, '2027-03-10');
    all(['追加: 来週までに見積書を送る'], '見積書を送る', 30, '2027-01-03');
    all(['追加: 明日までに15分で見積書を送る', '追加: 見積書を送る 15分 明日まで', '追加: 見積書を送る、明日まで、15分', '追加: 15分で見積書を送る 明日まで'], '見積書を送る', 15, '2026-12-25');
    all(['追加: 5日までに返済 (明日まで)'], '5日までに返済', 30, '2026-12-25');
    const next = say(PLAN, '追加: 明日までに見積書を送る').state;
    expect([next.nodes.find((n) => n.id === 19)?.ownDue, say(PLAN, '追加: 見積書を送る').state.nodes.find((n) => n.id === 19)?.ownDue]).toEqual([true, undefined]);
    expect(say(next, '元に戻して').state.nodes).toEqual(PLAN.nodes);
  });

  it('★ 付けられない期日と時間は、名前に残して、そう言う', () => {
    const note = '\n名前の中の期日か時間は、付けられない値なので名前に残しました (時間は 5〜45分、期日は今日から目標の期限まで)。';
    for (const name of ['120分で見積書を送る', '1時間で見積書を送る', '見積書を送る 4分', '見積書を送る 46分', '見積書を送る 15時間', '2030年1月1日までに見積書を送る']) {
      expect(say(PLAN, `追加: ${name}`).text, name).toBe(`#19 「${name}」を追加しました (30分・〜${STAGE})。${note}`);
    }
    expect(say(PLAN, '追加: 明日までに見積書を送る、来週まで').text).toBe(`#19 「見積書を送る、来週まで」を追加しました (30分・〜2026-12-25)。${note}`);
    expect(say(PLAN, '追加: 15分で見積書を送る 20分').text).toBe(`#19 「見積書を送る 20分」を追加しました (15分・〜${STAGE})。${note}`);
    // 日として読めない言葉は、ただの名前
    for (const name of ['引っ越しまでに荷造り', '会議までに資料を直す', '5日までに返済', 'あと5日までに返済', '明日まで']) expect(say(PLAN, `追加: ${name}`).text, name).toBe(`#19 「${name}」を追加しました (30分・〜${STAGE})。`);
  });

  it('計画の確認中と、足す頼みではない話は、前からの読みのまま', () => {
    for (const line of ['追加: 明日までに見積書を送る', '見積書を送るタスクを作って', '新しいタスク']) expect(say(REVIEW, line).state.nodes, line).toEqual(REVIEW.nodes);
    for (const line of ['見積書を送るを足して', '資料を作って', '見積書を送るタスクの追加方法は？', '見積書を送るタスクを追加しないで', '仕事のタスクが増えたら教えて']) {
      expect(coachTurn(PLAN, line, TODAY)?.state?.nodes ?? PLAN.nodes, line).toEqual(PLAN.nodes);
    }
  });
});
