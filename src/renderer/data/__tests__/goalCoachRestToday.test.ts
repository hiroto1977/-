/**
 * ゴールコーチ: **今日の予定からだけ外す** (「今日は #4 をやらない」「#4 を今日の予定から外して」) (2026-12-26)。
 *
 * 直す前は、「今日は #4 をやらない」に「計画から外しますか？」と聞き (「はい」で計画から消える)、
 * 「#4 を今日の予定から外して」には、#4 が並んだままの予定を返していた。
 *
 * - 外すのは今日の予定だけ。期日も計画も変えない。印は、その日の間だけ効く (明日は、また並ぶ)。
 * - 「#4 を今日の予定に戻す」で戻せる。外してある物は、今日の予定に書く。
 * - 今日の予定に無い・完了している・タスクでない・計画に無い番号は、変えずにわけを言う。
 * - 話の全部がこの頼みのときだけ読む。問い (「やらない？」「外せる？」) は読まない (「外してもらえますか？」は頼み)。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, dailyPlan, sanitizeCoachState, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const TOMORROW = '2026-12-25';
const say = (state: CoachState | null, line: string, day = TODAY): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, day);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const REVIEW = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし']);
const PLAN = talk(REVIEW, ['進めて']);
const todays = (s: CoachState, day = TODAY): readonly number[] => dailyPlan(s, day).items.map((n) => n.id);
const nodes = (s: CoachState): string => JSON.stringify(s.nodes);

describe('ゴールコーチ: 今日の予定からだけ外す', () => {
  it('標本: 今日の予定は #4・#5 (次に並ぶのは #6)', () => {
    expect(todays(PLAN)).toEqual([4, 5]);
    expect(todays(say(PLAN, '#4 完了').state)).toEqual([5, 6]);
  });

  it('★ 「今日は #4 をやらない」は、今日の予定からだけ外す (期日も計画も変えない。直す前は、計画から外すかを聞いていた)', () => {
    for (const line of [
      '今日は #4 をやらない',
      '#4 は今日はやらない',
      '#4 は今日やりません',
      '#4 は今日は休む',
      '#4 は今日はパス',
      '4番は今日はやめておきます',
      '#4 を今日は見送る',
      '#4 は今日やらなくていい',
      '#4 を今日の予定から外して',
      '#4 を今日の予定から外す',
      '今日の予定から #4 を外してください',
      '#4 を今日の分から外して',
      '#4 を今日の予定から外してもらえますか？',
    ]) {
      const t = say(PLAN, line);
      expect([todays(t.state), nodes(t.state) === nodes(PLAN), t.state.rest], line).toEqual([[5, 6], true, { day: TODAY, ids: [4] }]);
      expect(t.text, line).toContain('#4 「直近 3 か月の売上と費用を一覧にする」を、今日 (2026-12-24) の予定から外しました。期日も計画も変えていません。');
      expect(t.text, line).not.toContain('計画から外しますか');
      // 返事の予定に #4 は並ばず、外してある物として書く
      expect(t.text, line).not.toContain('☐ #4');
      expect(t.text, line).toContain('(今日だけ外してある物: #4。戻すなら「#4 を今日の予定に戻す」)');
      expect(t.suggestions[0], line).toBe('#4 を今日の予定に戻す');
    }
  });

  it('★ 印は、その日の間だけ効く (明日は、また並ぶ)。「今日の予定」にも、外してある物を書く', () => {
    const off = say(PLAN, '#4 は今日は休む').state;
    expect([todays(off), todays(off, TOMORROW)]).toEqual([[5, 6], [4, 5]]);
    expect(say(off, '今日の予定').text).toContain('(今日だけ外してある物: #4。戻すなら「#4 を今日の予定に戻す」)');
    const next = say(off, '今日の予定', TOMORROW);
    expect(next.text).toContain('☐ #4');
    expect(next.text).not.toContain('今日だけ外してある物');
    // 済ませた物は、外してある物として書かない
    expect(say(off, '#4 完了').text).not.toContain('今日だけ外してある物');
    // 次の日に外すと、前の日の印は残さない
    expect(say(off, '#5 は今日は休む', TOMORROW).state.rest).toEqual({ day: TOMORROW, ids: [5] });
  });

  it('★ 「#4 を今日の予定に戻す」で戻せる (出したボタンは、そのまま通る)。外してある物の「今日やる」も戻す', () => {
    const off = say(PLAN, '#4 と #5 は今日は休みます');
    expect([todays(off.state), off.state.rest, off.suggestions[0]]).toEqual([[6, 8], { day: TODAY, ids: [4, 5] }, '#4 と #5 を今日の予定に戻す']);
    const one = say(off.state, '#4 を今日の予定に戻して');
    expect([todays(one.state), one.state.rest]).toEqual([[4], { day: TODAY, ids: [5] }]);
    expect(one.text).toContain('#4 「直近 3 か月の売上と費用を一覧にする」を、今日の予定に戻しました。');
    const all = say(off.state, String(off.suggestions[0]));
    expect([todays(all.state), all.state.rest, nodes(all.state) === nodes(PLAN)]).toEqual([[4, 5], undefined, true]);
    for (const line of ['#4 は今日やる', '#4 はやっぱり今日やります']) expect(todays(say(off.state, line).state), line).toEqual([4]);
    // 外していない物の「今日やる」は、今までどおり期日の話。「戻す」は、変えずにそう言う
    const plain = say(PLAN, '#4 は今日やる');
    expect([plain.state.rest, plain.text.includes('期日は、まだ変えていません')]).toEqual([undefined, true]);
    const none = say(PLAN, '#4 を今日の予定に戻す');
    expect([none.state.rest, none.text]).toEqual([undefined, '#4 は、今日の予定から外していません。#4 は、いまも今日の予定に入っています。何も変えていません。']);
    // 時間に収まらなくなった物は、「候補に戻しました」と言う
    const busy = talk(PLAN, ['#4 は今日は休む', '#6 の優先度を上げて', '#8 の優先度を上げて']);
    const late = say(busy, '#4 を今日の予定に戻す');
    expect(todays(late.state)).not.toContain(4);
    expect(late.text).toContain('今日の予定の候補に戻しました (使える時間に収まらない分は、今日の予定には並びません)。');
  });

  it('★ 今日の予定に無い・完了している・タスクでない・計画に無い・もう外してある番号は、変えずにわけを言う', () => {
    const off = say(PLAN, '#4 は今日は休む').state;
    const done = say(PLAN, '#4 完了').state;
    for (const [from, line, why] of [
      [PLAN, '#8 は今日は休む', '#8 は、今日の予定に入っていません (今日の予定: #4・#5)。何も変えていません。'],
      [PLAN, '#4 と #8 は今日は休む', '#8 は、今日の予定に入っていません (今日の予定: #4・#5)。何も変えていません。'],
      [done, '#4 は今日はやらない', '#4 は、すでに完了しています。何も変えていません。'],
      [PLAN, '#7 は今日は休む', '#7 は、タスクではないので、今日の予定には並びません。何も変えていません。'],
      [PLAN, '#99 は今日やらない', '99 番のタスクは、計画にありません。何も変えていません。「全体を見せて」で番号を確かめてください。'],
      [off, '#4 を今日の予定から外して', '#4 は、もう今日の予定から外してあります。何も変えていません。'],
    ] as const) {
      const t = say(from, line);
      expect([t.text, t.state.rest, nodes(t.state) === nodes(from)], line).toEqual([why, from.rest, true]);
    }
  });

  it('★ 計画の確認中は、変えずにそう言う (その後の「はい」では、確定しない)', () => {
    const t = say(REVIEW, '今日は #4 をやらない');
    expect([t.state.phase, t.state.rest, t.text]).toEqual(['review', undefined, '今日の予定は、計画を確定した後に使えます。何も変えていません。']);
    expect(say(t.state, 'はい').state.phase).toBe('review');
  });

  it('★ 期日が今日・過ぎている物は、そう言ってから外す。習慣も今日だけ外せる。全部外したら、空だと言う', () => {
    const due = say(say(PLAN, '#4 を今日にして').state, '#4 は今日は休む');
    expect(due.text).toContain('⚠ #4 の期日 (2026-12-24) は、今日です。');
    const late = say(say(PLAN, '#4 を今日にして').state, '#4 は今日は休む', TOMORROW);
    expect(late.text).toContain('⚠ #4 の期日 (2026-12-24) は、もう過ぎています。');
    expect(dailyPlan(late.state, TOMORROW).overdue.map((n) => n.id)).toContain(4);
    const habit = say(PLAN, '#4 毎日やる').state;
    const rested = say(habit, '#4 は今日は休む').state;
    expect([todays(habit).includes(4), todays(rested).includes(4), todays(rested, TOMORROW).includes(4)]).toEqual([true, false, true]);
    let s = PLAN;
    for (let i = 0; i < 20 && todays(s).length > 0; i += 1) s = say(s, `#${String(todays(s)[0])} は今日は休む`).state;
    expect(todays(s)).toEqual([]);
    const empty = say(s, '今日の予定');
    expect(empty.text).toContain('今日 (2026-12-24) の予定は空です。(今日だけ外してある物: #4・#5・');
    expect(empty.text).not.toContain('未完了のタスクはありません');
    expect(todays(say(s, '#4 を今日の予定に戻す').state)).toEqual([4]);
  });

  it('★ 印は、保存して読み直しても・ほかの頼みの後も残る。読めない印は、計画を捨てずに印だけ落とす', () => {
    const off = say(PLAN, '#4 は今日は休む').state;
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(off)))?.rest).toEqual({ day: TODAY, ids: [4] });
    // 原因を聞いて割った後 (保留を外して組み直す) も残る
    const split = talk(off, ['#5 できなかった', '1']);
    expect([split.rest, todays(split).includes(4)]).toEqual([{ day: TODAY, ids: [4] }, false]);
    for (const rest of [{ day: 'きょう', ids: [4] }, { day: TODAY, ids: ['4', 999, 7] }, { day: TODAY }, 'x', null]) {
      const back = sanitizeCoachState({ ...JSON.parse(JSON.stringify(PLAN)), rest });
      expect([back === null, back?.rest], JSON.stringify(rest)).toEqual([false, undefined]);
    }
    // 番号は、計画に在るタスクだけを残す
    expect(sanitizeCoachState({ ...JSON.parse(JSON.stringify(PLAN)), rest: { day: TODAY, ids: [4, 4, 999, 7, 5] } })?.rest).toEqual({ day: TODAY, ids: [4, 5] });
  });

  it('★ 話の全部がこの頼みでなければ、読まない (問い・済んだ話・ほかの頼み)', () => {
    for (const line of ['#4 は今日はやらない？', '#4 は今日はやらなくていい？', '#4 を今日の予定から外せる？']) expect(coachTurn(PLAN, line, TODAY)?.state?.rest, line).toBeUndefined();
    for (const line of ['#4 はやらない', '#4 は今日はやらなかった', '#4 を計画から外す', '#4 は今日は無理', '今日は #4 をやらないで #5 をやる', '今日の予定']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null ? undefined : t.state?.rest, line).toBeUndefined();
    }
    // 計画から外す頼みは、今までどおり
    expect(say(PLAN, '#4 はやらない').text).toContain('計画から外しますか');
  });
});
