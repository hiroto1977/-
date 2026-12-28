/**
 * ゴールコーチ: **今日でない日の予定を聞く話** (「明日の予定」「来週の予定を教えて」) (2026-12-28)。
 *
 * 直す前は、「明日の予定を教えて」「来週の予定を教えて」に、今日の予定を見せていた (「予定を教え」の字が在るだけで)。
 * 「明日の予定」「明日は何をやる？」には、コーチが応えなかった。
 *
 * - 明日は、今日の予定が済んだ場合の見込みを、そう断って見せる。何も変えない。
 * - もっと先の日 (明後日・今週・来週・曜日) は、まだ決まっていないと言う。
 * - 話のぜんぶがこの問いのときだけ読む。「明日の予定を空けたい」は、ほかの係へ。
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
const REVIEW = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし']);
const PLAN = talk(REVIEW, ['進めて']);
const same = (a: CoachState, b: CoachState): boolean => JSON.stringify([a.nodes, a.answers, a.rest]) === JSON.stringify([b.nodes, b.answers, b.rest]);
const TOMORROW =
  '📅 明日 (2026-12-25) の予定の見込み (今日の予定 #4・#5 が済んだ場合。残れば、その分が先に並びます)\n☐ #6 数字が合わない所を洗い出す (30分・〜2027-02-08)\n☐ #8 打ち手の候補を 5 つ書く (30分・〜2027-03-25)\n\n明日になったら「今日の予定」と話してください (その日の済み具合で決まります)。';

describe('ゴールコーチ: 今日でない日の予定を聞く話', () => {
  it('★ 「明日の予定」は、今日の予定が済んだ場合の見込みを見せる (直す前は、応えないか、今日の予定を見せていた)', () => {
    for (const line of ['明日の予定', '明日の予定を教えて', '明日の予定は？', '明日の予定を見せてください', 'あしたの予定', '明日のタスク', '明日やること', '明日は何をやる？', '明日は何をすればいい？']) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, same(t.state, PLAN)], line).toEqual([TOMORROW, ['今日の予定', '全体を見せて'], true]);
    }
  });

  it('今日の予定は、前からの形のまま (日付は今日・ボタンは「できた」)', () => {
    const t = say(PLAN, '今日の予定');
    expect([t.text.startsWith('📅 2026-12-24 の予定 (使える時間 60 分のうち 60 分)\n☐ #4 直近 3 か月の売上と費用を一覧にする (40分・〜2027-02-08)\n☐ #5 '), t.suggestions[0]]).toEqual([true, '✅ #4 できた']);
    expect(say(PLAN, '予定を教えて').text).toBe(t.text);
  });

  it('今日の予定が空なら、前置きを付けずに、明日並ぶ物を見せる (今日だけ外した物は、明日は戻る)', () => {
    const off = talk(PLAN, ['今日は何もしない']);
    expect(say(off, '明日の予定').text.startsWith('📅 明日 (2026-12-25) の予定の見込み\n☐ #4 直近 3 か月の売上と費用を一覧にする (40分・〜2027-02-08)\n☐ #5 ')).toBe(true);
  });

  it('習慣は、今日の分を済ませても、明日も並ぶ。済ませるタスクが無くなれば、そう言う', () => {
    const habit = talk(PLAN, ['#4 毎日やる']);
    expect(say(habit, '明日の予定').text).toContain('\n☐ #4 直近 3 か月の売上と費用を一覧にする (40分・🔁毎日)');
    // 毎週の習慣は、今日の分を済ませたら、明日は並ばない
    const weekly = talk(PLAN, ['#4 毎週やる']);
    expect([say(weekly, '今日の予定').text.includes('☐ #4 '), say(weekly, '明日の予定').text.includes('☐ #4 ')]).toEqual([true, false]);
    const one = talk(PLAN, ['#5 完了', '#6 完了', '#8 完了', '#9 完了', '#10 完了', '#12 完了', '#13 完了', '#14 完了', '#16 完了', '#17 完了', '#18 完了']);
    expect(say(one, '明日の予定').text).toBe('📅 明日 (2026-12-25) の予定の見込み (今日の予定 #4 が済んだ場合。残れば、その分が先に並びます)\n明日やる物は、ありません。\n\n明日になったら「今日の予定」と話してください (その日の済み具合で決まります)。');
  });

  it('★ もっと先の日は、まだ決まっていないと言う (直す前は、「来週の予定を教えて」に今日の予定を見せていた)', () => {
    for (const [line, day] of [
      ['来週の予定を教えて', '来週'],
      ['今週の予定', '今週'],
      ['明後日の予定', '明後日'],
      ['金曜日の予定を教えて', '金曜日'],
      ['週末は何をやる？', '週末'],
    ] as const) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, same(t.state, PLAN)], line).toEqual([`${day}の予定は、まだ決まっていません (予定は、その日に、期日の早い順で決めます)。\n明日の見込みは「明日の予定」、全体の期日は「全体を見せて」で見られます。`, ['今日の予定', '全体を見せて'], true]);
    }
  });

  it('★ 読まない話: 予定を変える頼み・ほかの話は、コーチが応えない', () => {
    for (const line of ['明日の予定を空けたい', '明日の予定を入れて', '明日の会議の予定を立てて', '来週の出張の予定を立てて', '明日は何を食べる？', '明日の天気', '明日の予定を立てるのを手伝って', '部長の明日の予定', '取引先との来週の予定'])
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });

  it('進行中の計画だけ: 確認中は、前からの答えのまま', () => {
    expect(say(REVIEW, '明日の予定').text.startsWith('今日の予定は、計画を確定した後に')).toBe(false);
    expect(same(say(REVIEW, '明日の予定').state, REVIEW)).toBe(true);
  });
});
