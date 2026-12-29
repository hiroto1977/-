/**
 * ゴールコーチ: **何をやるかを尋ねる話** (「今日は何をする？」「何から始めればいい？」「何をすればいいか分からない」) (2026-12-29)。
 *
 * 直す前は、「今日の予定」「次は何をやる？」には答えるのに、これらの言い方にはコーチが応えなかった (計画を知らない係へ回っていた)。
 *
 * - 答えは「今日の予定」と同じ。何も変えない。計画の確認中は、確定した後に出せると言う (確定しない)。
 * - 今日でない日を言った物 (「今週は何をやればいい？」「明日は何したらいい？」) は、前からの、その日の答えと同じ。
 * - ほかの物の話 (「今日は何を食べる？」「売上のために何をすればいい？」)・今日と言わない「何をする？」・番号の話は、読まない。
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
const seen = (s: CoachState, line: string): readonly unknown[] => {
  const t = say(s, line);
  return [t.text, t.suggestions, t.state];
};
const ASKS = [
  '今日は何をする？', '今日何する？', '今日は何をやればいい？', '今日は何しよう？', '今日はまず何をする？', 'きょうは何をやる？', '本日は何をしますか', '今日は何をするの？',
  '何から始めればいい？', '何をすればいい？', '何したらいい？', '何をやったらいいですか', 'なにをすればよい？', '何から始めたらいいでしょうか', '何をすべき？', '何をするべきかな',
  'まず何をすればいい？', '最初に何をやればいい？', '今は何をすればいい？', 'いま、何をすればいい？', 'これから何をすればいいの', 'この後は何をすればいい？', '次に何をすればいい？', '次は何をすべき？',
  '何をすればいいか分からない', '何をやればいいかわからないです', '何をすればいいか教えてください', '何から始めればいいんだっけ', '「何をすればいい？」',
];

describe('ゴールコーチ: 何をやるかを尋ねる話', () => {
  it('★ 今日の予定を、「今日の予定」と同じに答える。何も変えない', () => {
    const want = seen(PLAN, '今日の予定');
    expect(String(want[0]).startsWith('📅 2026-12-24 の予定')).toBe(true);
    for (const line of ASKS) expect(seen(PLAN, line), line).toEqual(want);
    expect(say(PLAN, '今日は何をする？').state.nodes).toEqual(PLAN.nodes);
  });

  it('★ 計画の確認中は、確定した後に出せると言う (確定しない)', () => {
    for (const line of ['今日は何をする？', '何から始めればいい？', '何をすればいいか分からない']) {
      const t = say(REVIEW, line);
      expect([t.text.startsWith('今日の予定は、計画を確定した後に出せます。'), t.state.phase, t.state.nodes], line).toEqual([true, 'review', REVIEW.nodes]);
    }
    // 前から: 「進めて」と一緒なら、確定して、今日の予定も出す
    expect(say(REVIEW, '進めて。何から始めればいい？').state.phase).toBe('active');
  });

  it('★ 今日でない日を言った物は、その日の答えと同じ', () => {
    const [week, tomorrow] = [seen(PLAN, '今週の予定'), seen(PLAN, '明日の予定')];
    expect([String(week[0]).startsWith('今週の予定は、まだ決まっていません'), String(tomorrow[0]).startsWith('📅 明日 (2026-12-25)')]).toEqual([true, true]);
    for (const line of ['今週は何をやればいい？', '今週は何したらいい？', '今週は何をやったらいい？', '今週は何をすべき？', '今週は何をするべき？', '今週は何を すればよい？']) expect(seen(PLAN, line), line).toEqual(week);
    for (const line of ['明日は何をやればいい？', '明日は何したらいいですか']) expect(seen(PLAN, line), line).toEqual(tomorrow);
  });

  it('原因を聞いたままの「何から始めればいいか分からない」は、前からの読みのまま (原因の答え)', () => {
    const asked = talk(PLAN, ['#4 ができなかった']);
    const t = say(asked, '何から始めればいいか分からない');
    expect([t.text.startsWith('📅'), JSON.stringify(t.state) === JSON.stringify(asked)]).toEqual([false, false]);
  });

  it('ほかの物の話・今日と言わない「何をする？」・番号の話は、読まない', () => {
    for (const line of ['何をする？', '何する？', '今日は何を食べる？', '今日は何の日？', '売上のために何をすればいい？', '田中さんは何をすればいい？', '#4 は何をすればいい？', '何をすればいいか考えて', '何をすればいい人？', '今日は何をするか決めた', '会議で何をすればいい？', '何をすればいいか田中さんに聞く', '今は何をする？', '今日売る物は何をする？']) {
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    }
  });
});
