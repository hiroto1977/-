/**
 * ゴールコーチ: **今日やりたいタスクを言う話** (「今日は #6 をやりたい」「#8 から始める」「#8 を今日の予定に入れて」) (2026-12-28)。
 *
 * 直す前は、「#8 を今日の予定に入れて」には「今日の予定から外していません」とだけ返し、「今日は #6 をやりたい」にはコーチが応えなかった。
 *
 * - 何も変えずに、今日の予定に入っているか・入っていないわけ・入れる言い方 (「#8 の優先度を上げて」) を答える。
 * - 出す言い方は、そのまま話すと、そのタスクが今日の予定に入る物だけ。
 * - 今日だけ外してある物には、戻す言い方を答える。済んだ物・無い番号には、そう言う。
 * - 「#8 をやりたくない」「#8 をやる意味ある？」は読まない。「#8 をやった」(完了の報告)・「#4 を今日やる」「#8 を今日やりたい」(期日の話) は、前からの読みのまま。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, dailyPlan, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string, today = TODAY): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const todays = (s: CoachState): readonly number[] => dailyPlan(s, TODAY).items.map((n) => n.id);
const OUT = (ids: string): string => `${ids} は、使える時間に収まらないので、今日の予定に並んでいません (優先度の高い順・期日の早い順に並びます)。`;
const HOW = (says: readonly string[]): string => `今日やるなら、${says.map((v) => `「${v}」`).join('')}と話してください (優先度を上げた物は、済むまで先に並びます)。`;
const KEPT = '何も変えていません。';
const PICK = ['今日は #8 をやりたい', '#8 をやりたい', '#8 から始める', '#8 から始めたいです', '先に #8 をやります', 'まず #8 をやる', '#8 を先に', '#8 を先にして', '#8 に着手したい', '8番をやりたい', '今日は8番から進めたい', '#8 に取りかかりたい。', '#8 を先にやりたい', '#8 をいまやりたい', '#8 は最初に始めたい'];

describe('ゴールコーチ: 今日やりたいタスクを言う話', () => {
  it('★ 今日の予定に入っていない物には、そのわけと、入れる言い方を答える (何も変えない。直す前は、コーチが応えなかった)', () => {
    expect(todays(PLAN)).toEqual([4, 5]);
    for (const line of PICK) {
      const t = say(PLAN, line);
      expect(t.text, line).toBe(`${OUT('#8')}${HOW(['#8 の優先度を上げて'])}`);
      expect(t.suggestions, line).toEqual(['#8 の優先度を上げて', '今日の予定', '全体を見せて']);
      expect(t.state, line).toEqual(PLAN);
    }
  });

  it('★ 出した言い方は、そのまま話すと、そのタスクが今日の予定に入る', () => {
    const t = say(PLAN, '今日は #8 をやりたい');
    expect(todays(say(t.state, String(t.suggestions[0])).state)).toContain(8);
    // 上げても今日の予定に入らないとき (先に並ぶ物で、使える時間が埋まっている) は、言い方を出さない。
    const full = talk(PLAN, ['#4 の優先度を上げて', '#4 の優先度を上げて', '#5 の優先度を上げて', '#5 の優先度を上げて']);
    expect(todays(say(full, '#8 の優先度を上げて').state)).not.toContain(8);
    const none = say(full, '#8 をやりたい');
    expect(none.text).toBe(`${OUT('#8')}`);
    expect(none.suggestions).toEqual(['今日の予定', '全体を見せて']);
  });

  it('★ 今日の予定に入っている物・済んだ物・今日だけ外してある物・無い番号には、そのとおりに言う', () => {
    expect(say(PLAN, '#4 をやりたい').text).toBe(`#4 は、いまも今日の予定に入っています。`);
    expect(say(PLAN, '#4 と #8 をやりたい').text).toBe(`#4 は、いまも今日の予定に入っています。${OUT('#8')}${HOW(['#8 の優先度を上げて'])}`);
    expect(say(PLAN, '#8 と #9 から始めたい').text).toBe(`${OUT('#8・#9')}${HOW(['#8 の優先度を上げて', '#9 の優先度を上げて'])}`);
    const done = talk(PLAN, ['#8 完了']);
    expect(say(done, '#8 をやりたい').text).toBe(`#8 は、すでに済んでいます。`);
    // 習慣の今日の分を済ませた後も、済んでいると言う。
    const habit = talk(PLAN, ['#5 毎日やる', '#5 完了']);
    expect(say(habit, '#5 をやりたい').text).toBe(`#5 は、すでに済んでいます。`);
    const off = talk(PLAN, ['今日は #4 をやらない']);
    const rested = say(off, '#4 をやりたい');
    expect(rested.text).toBe(`#4 は、今日の予定から外してあります。今日やるなら、「#4 を今日の予定に戻す」と話してください。`);
    expect(rested.suggestions).toEqual(['#4 を今日の予定に戻す', '今日の予定', '全体を見せて']);
    expect(rested.state.rest).toEqual(off.rest);
    expect(todays(say(rested.state, '#4 を今日の予定に戻す').state)).toContain(4);
    for (const line of ['#99 をやりたい', '#2 から始める']) {
      const t = say(PLAN, line);
      expect(t.text, line).toBe(`#${line.slice(1, line.indexOf(' '))} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`);
      expect(t.state, line).toEqual(PLAN);
    }
  });

  it('★ 「#8 を今日の予定に入れて」(外していない物) にも、いまの様子と、入れる言い方を答える (直す前は、「外していません」だけだった)', () => {
    const t = say(PLAN, '#8 を今日の予定に入れて');
    expect(t.text).toBe(`#8 は、今日の予定から外していません。${OUT('#8')}${HOW(['#8 の優先度を上げて'])}${KEPT}`);
    expect(t.suggestions).toEqual(['#8 の優先度を上げて', '今日の予定', '全体を見せて']);
    expect(t.state).toEqual(PLAN);
    expect(say(PLAN, '#4 を今日の予定に入れて').text).toBe(`#4 は、今日の予定から外していません。#4 は、いまも今日の予定に入っています。${KEPT}`);
    expect(say(PLAN, '#4 と #8 を今日の予定に戻す').text).toBe(`#4・#8 は、今日の予定から外していません。#4 は、いまも今日の予定に入っています。${OUT('#8')}${HOW(['#8 の優先度を上げて'])}${KEPT}`);
    expect(say(talk(PLAN, ['#8 完了']), '#8 を今日の予定に入れて').text).toBe(`#8 は、今日の予定から外していません。#8 は、すでに済んでいます。${KEPT}`);
  });

  it('計画の確認中は、今日の予定がまだ無いと言う (その後の「はい」では、確定しない)', () => {
    const t = say(REVIEW, '#8 をやりたい');
    expect(t.text).toBe(`今日の予定は、計画を確定した後に使えます。`);
    expect(t.state.nodes).toEqual(REVIEW.nodes);
    expect(say(t.state, 'はい').state.phase).toBe('review');
    expect(say(t.state, '進めて').state.phase).toBe('active');
  });

  it('ほかの頼みの後ろに続いたときは、前の返事の後ろに答える (変えた後に「何も変えていません」と言わない)', () => {
    const asked = say(PLAN, '#4 の期日を変えたい').state;
    const t = say(asked, '1週間延ばして。#5 をやりたい');
    expect(t.text.startsWith('📆 #4 ')).toBe(true);
    expect(t.text.endsWith('\n\n#5 は、いまも今日の予定に入っています。')).toBe(true);
    expect(t.text).not.toContain(KEPT);
    expect(`#5 は、いまも今日の予定に入っています。${KEPT}`).toContain(KEPT);
  });

  it('やりたくない話・問い・ほかの人の話・続きの在る話は、読まない (コーチが応えない)', () => {
    for (const line of ['#8 をやる意味ある？', '#8 をやるべき？', '田中さんが #8 をやりたい', '#8 をやりたいけど時間がない', '#8 を先に見てほしい', '#8 をやるのは誰？', 'ついでに #8 をやりたい', '#8 を']) {
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    }
    // やりたくない話には、今日の予定に入れる案内ではなく、進まない原因を聞く (`goalCoachStuck.test.ts`)。
    expect(say(PLAN, '#8 をやりたくない').text).toContain('がうまく進んでいないのですね');
  });

  it('前からの読みは、そのまま (「#8 をやった」は完了・「#4 を今日やる」は期日の話・「#8 の優先度を上げて」は優先度)', () => {
    expect(say(PLAN, '#8 をやった').text.startsWith('☑ #8 ')).toBe(true);
    for (const line of ['#4 を今日やる', '#8 を今日やりたい']) expect(say(PLAN, line).text, line).toContain('期日は、まだ変えていません');
    expect(say(PLAN, '#8 の優先度を上げて').text.startsWith('#8 「打ち手の候補を 5 つ書く」の優先度を上げました (+1)。')).toBe(true);
    expect(say(PLAN, '今日は #4 をやらない').state.rest).toEqual({ day: TODAY, ids: [4] });
  });
});
