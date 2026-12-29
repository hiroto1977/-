/**
 * ゴールコーチ: **期間を言って尋ねる話** (「今日中に終わる？」「来週までに終わる？」「今週やるタスクは？」) (2026-12-29)。
 *
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 *
 * - 「終わる？」には、終わるかを決めずに、その日までに期日が来る未完了の件数と見込みの合計・その日までに使える時間の合計を言う。
 * - 「今週やるタスクは？」には、いつやるかはまだ決めていないと言ってから、その期間の終わりまでに期日が来る未完了を並べる。
 * - 何も変えない。問いの印が無い話・日を読めない話 (「会議までに終わる？」)・過ぎた日の話は、読まない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string, today = TODAY): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[], today = TODAY): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l, today).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const NEAR = talk(PLAN, ['#4 の期日を12月25日にして', '#5 の期日を12月30日にして', '#6 の期日を1月5日にして']);
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
const TAIL = ['今日の予定', '全体を見せて'];
const HEAD = '終わるかどうかは、コーチは決めません。数字だけ言います (今日は 2026-12-24)。';
const WHEN = 'いつやるかは、まだ決めていません (予定は、その日に、期日の早い順で決めます。今日は 2026-12-24)。';
const TITLE4 = '直近 3 か月の売上と費用を一覧にする';
const WEEK = `${HEAD}\n・期日が 2026-12-27 までの未完了は 1 件、見込みの合計は 40 分 です。\n・今日から 2026-12-27 までの 4 日で使える時間の合計は 240 分 (4 時間) です。`;
const NEXT_WEEK = `${HEAD}\n・期日が 2027-01-03 までの未完了は 2 件、見込みの合計は 60 分 (1 時間) です。\n・今日から 2027-01-03 までの 11 日で使える時間の合計は 660 分 (11 時間) です。`;
const LIST = `${WHEN}期日が 2026-12-27 までの未完了は 1 件です。\n☐ #4 ${TITLE4} (40分・〜2026-12-25)`;

describe('ゴールコーチ: 期間を言って尋ねる話', () => {
  it('★ 「今週中に終わる？」には、終わるかを決めずに、期日の来る未完了と使える時間を言う', () => {
    const t = say(NEAR, '今週中に終わる？');
    expect([t.text, kept(t.state), t.state.dueFor, t.suggestions]).toEqual([WEEK, kept(NEAR), undefined, TAIL]);
    for (const line of ['今週中に全部終わりそう？', '今週で終わりますか', '今週は間に合うかな', '今週終わるの？', '今週中には片付きそう？', '今週までに終わる？', '今週までで終わる？', '12月27日までに間に合う？', '「今週中に終わる？」']) expect(say(NEAR, line).text, line).toBe(WEEK);
    for (const line of ['来週までに終わる？', '来週中に全部終わる？', '来週までには終わりそうですか', '1月3日までに終わる？']) expect(say(NEAR, line).text, line).toBe(NEXT_WEEK);
    for (const [word, day] of [['3月10日', '2027-03-10'], ['明日', '2026-12-25'], ['あさって', '2026-12-26'], ['今月', '2026-12-31'], ['来月', '2027-01-31'], ['年内', '2026-12-31'], ['年末', '2026-12-31'], ['金曜日', '2026-12-25'], ['来週の金曜日', '2027-01-01'], ['1週間後', '2026-12-31'], ['一週間後', '2026-12-31'], ['半年後', '2027-06-24'], ['今度の金曜日', '2026-12-25']] as const) expect(say(NEAR, `${word}までに終わる？`).text, word).toContain(`・期日が ${day} までの未完了は `);
    expect(say(NEAR, '月末までに終わる？').text).toContain('・期日が 2026-12-31 までの未完了は 2 件、');
  });

  it('★ 「今日中に終わる？」には、今日使える時間と今日の予定も言う (今日だけの時間を、合計にも使う)', () => {
    const none = `・期日が 2026-12-24 までの未完了は、ありません。その後でいちばん近い期日は、#4 「${TITLE4}」の 2026-12-25 です。`;
    const t = say(NEAR, '今日中に終わる？');
    expect([t.text, kept(t.state), t.suggestions]).toEqual([`${HEAD}\n${none}\n・今日使える時間は 60 分 (1 時間) です。\n・今日の予定は 2 件、60 分 (1 時間) です。`, kept(NEAR), TAIL]);
    const spare = talk(NEAR, ['今日は30分しかない']);
    expect(say(spare, '今日中に終わる？').text).toContain('・今日使える時間は 30 分 です。\n・今日の予定は 1 件、40 分 です。');
    expect(say(spare, '今週中に終わる？').text).toContain('4 日で使える時間の合計は 210 分 (3 時間 30 分) です。');
  });

  it('★ 期日を過ぎた物は数に入れて、そう言う。習慣は数に入れない。未完了が無ければ、無いと言う', () => {
    expect(say(NEAR, '今日中に終わる？', '2026-12-28').text).toContain('・期日が 2026-12-28 までの未完了は 1 件、見込みの合計は 40 分 です。うち 1 件は、期日を過ぎています。');
    // 期日が今日の物は、過ぎた物に数えない
    expect(say(NEAR, '今日中に終わる？', '2026-12-25').text).toContain('未完了は 1 件、見込みの合計は 40 分 です。\n・今日使える');
    const habit = say(talk(NEAR, ['#4 毎日やる']), '来週までに終わる？').text;
    expect(habit).toContain('・期日が 2027-01-03 までの未完了は 1 件、見込みの合計は 20 分 です。');
    expect(habit.endsWith('\n・習慣 1 件は、未完了の数に入れていません。')).toBe(true);
    const all = talk(NEAR, [4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
    expect(say(all, '今週中に終わる？').text).toContain('\n・期日が 2026-12-27 までの未完了は、ありません。\n・今日から');
    const noDue: CoachState = { ...NEAR, nodes: NEAR.nodes.map((n) => (n.id === 4 ? { ...n, due: null } : n)) };
    expect(say(noDue, '今週中に終わる？').text).toContain('未完了は、ありません。その後でいちばん近い期日は、#5 ');
  });

  it('★ 「今週やるタスクは？」には、いつやるかは決めていないと言ってから、期日の来る未完了を期日の順に並べる', () => {
    const t = say(NEAR, '今週やるタスクは？');
    expect([t.text, kept(t.state), t.suggestions]).toEqual([LIST, kept(NEAR), TAIL]);
    for (const line of ['今週やるべきタスクは？', '今週中にやるべきタスクを見せて', '今週やる予定のタスクは？', '今週するべきタスクを教えて', '今週やらないといけないタスクは？', '今週の間にやるタスクは？', '「今週やるタスクは？」']) expect(say(NEAR, line).text, line).toBe(LIST);
    const swapped = talk(NEAR, ['#5 の期日を12月25日にして', '#4 の期日を12月30日にして']);
    const two = say(swapped, '来週やるタスクは？').text;
    expect(two).toContain('までの未完了は 2 件です。\n☐ #5 ');
    expect(two.indexOf('#5 ')).toBeLessThan(two.indexOf('#4 '));
    expect(say(PLAN, '今週やるタスクは？').text).toBe(`${WHEN}期日が 2026-12-27 までの未完了は、ありません。その後でいちばん近い期日は、#4 「${TITLE4}」の 2027-02-08 です。`);
    expect(say(NEAR, '今週やるタスクは？', '2026-12-26').text).toContain('の未完了は 1 件です。うち 1 件は、期日を過ぎています。\n☐ #4 ');
    // 12 件までは、ぜんぶ並べる。超えた分は、件数を言う
    const year = say(NEAR, '来年やるタスクは？').text;
    expect([(year.match(/☐ #/gu) ?? []).length, year.includes('…ほか')]).toEqual([12, false]);
    const more = say(talk(NEAR, ['追加: 見積書のひな形を作る']), '来年やるタスクは？').text;
    expect([(more.match(/☐ #/gu) ?? []).length, more.endsWith('\n…ほか 1 件 (「全体を見せて」で、ぜんぶ見られます)')]).toEqual([12, true]);
  });

  it('★ 計画の確認中も答える (確定しない。今日の予定は言わない)。期日を聞いたままのときは、聞いていた事を下ろす', () => {
    const t = say(REVIEW, '今日中に終わる？');
    expect([t.state.phase, kept(t.state), t.suggestions, t.text.includes('今日の予定は')]).toEqual(['review', kept(REVIEW), ['進めて', '全体を見せて'], false]);
    expect(t.text.endsWith('\n・今日使える時間は 60 分 (1 時間) です。')).toBe(true);
    expect(say(t.state, 'はい').state.phase).toBe('review');
    expect(say(REVIEW, '来週やるタスクは？').suggestions).toEqual(['進めて', '全体を見せて']);
    const asking = talk(NEAR, ['#6 の期日を変えたい']);
    const listed = say(asking, '今週やるタスクは？');
    expect([asking.dueFor === undefined, listed.text, listed.state.dueFor, kept(listed.state)]).toEqual([false, LIST, undefined, kept(NEAR)]);
    // 期日を聞いたままの「今週中に終わる？」は、その期日の答えかもしれないので、前からの読みのまま (変えずに確かめる)
    expect(kept(say(asking, '今週中に終わる？').state)).toBe(kept(NEAR));
  });

  it('問いの印が無い話・日を読めない話・過ぎた日の話・ほかの頼みは、読まない。前からの読みは、そのまま', () => {
    for (const line of ['今日中に終わる', '今週中に終わらせて', '会議までに終わる？', '田中さんの3月10日までに終わる？', '今井さんの3月10日までに終わる？', '田中さんの3月10日までのタスクは？', '昨日までに終わる？', '3月10日まで終わる？', '2026-12-01までに終わる？', '田中さんは今週中に終わる？', '今週やるタスク', '今週やるタスクを増やして', '今週中に終わる？と聞かれた', '田中さんが今週やるタスクは？', '今週やる請求書は？']) expect(coachTurn(NEAR, line, TODAY), line).toBeNull();
    expect(say(NEAR, '金曜日までのタスクは？').text.startsWith('期日が 2026-12-25 までの未完了は 1 件です')).toBe(true);
    expect(say(NEAR, '間に合う？').text.startsWith('間に合うかどうかは、コーチは決めません。')).toBe(true);
    expect(say(NEAR, '期限までに終わる？').text.startsWith('間に合うかどうかは、コーチは決めません。')).toBe(true);
    expect(say(NEAR, '今日やるタスクは？').text.startsWith('📅 2026-12-24 の予定')).toBe(true);
    expect(say(NEAR, '明日やることは？').text.startsWith('📅 明日 (2026-12-25) の予定の見込み')).toBe(true);
    expect(say(NEAR, '今週の予定').text.startsWith('今週の予定は、まだ決まっていません')).toBe(true);
    expect(say(NEAR, '今週が期日のタスクは？').text.startsWith('期日が 2026-12-21〜2026-12-27 の未完了は 1 件です')).toBe(true);
  });
});
