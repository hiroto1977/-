/**
 * ゴールコーチ: **番号を言わずに今日を休む** (「今日は何もしない」「今日は休む」) (2026-12-27)。
 *
 * 直す前は、コーチが応えなかった (ふつうのチャットへ回っていた)。
 *
 * - 今日の予定の候補 (済んでいないタスクと、今日の分が残る習慣) を全部、今日だけ外す。期日も計画も変えない。
 *   予定に並んだ分だけを外すと、次の候補が繰り上がって「何もしない」にならない。
 * - 「全部を今日の予定に戻す」「今日の予定を元に戻して」「やっぱり今日やる」で、今日だけ外した物が全部戻る。
 * - はっきりしない言い方 (「今日はやめておく」「今日はパス」「今日は無理」) は、会話を終える話・断りの返事にも取れるので、読まない。
 * - 話の全部がこの頼みのときだけ読む。問い・ほかの日・「今日は」の無い話は読まない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, dailyPlan, sanitizeCoachState, withoutAsked, type CoachState, type CoachTurn } from '../goalCoach';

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
/** 済んでいないタスクの番号 (標本の計画に、習慣は無い)。 */
const open = (s: CoachState): readonly number[] => s.nodes.filter((n) => n.kind === 'task' && !n.done).map((n) => n.id);
const BACK = '全部を今日の予定に戻す';
const DONE = '今日 (2026-12-24) の予定を空にしました (#4・#5・#6・#8・#9・#10・#12・#13 ほか 4 件を、今日だけ外しました)。期日も計画も変えていません。明日からは、また予定の候補に戻ります。\n間違えたときは「全部を今日の予定に戻す」と話すと、今日だけ外した物がすべて戻ります。';

// 2026-12-28 から、戻す物が無いときの「元に戻して」には、コーチが「戻せる変更が、いまはありません」と答える (何も戻さない)。直す前は、コーチが応えなかった。
/** 「元に戻して」に、戻す物が無いと答えるだけか (計画も期限も変えない)。 */
const backNone = (s: CoachState, day: string = TODAY): boolean => {
  const t = coachTurn(s, '元に戻して', day);
  return t !== null && t.state !== null && t.text.startsWith('戻せる変更が、いまはありません') && JSON.stringify([t.state.nodes, t.state.answers, t.state.rest ?? null]) === JSON.stringify([s.nodes, s.answers, s.rest ?? null]);
};

describe('ゴールコーチ: 番号を言わずに今日を休む', () => {
  it('標本: 済んでいないタスクは 12 件・今日の予定は #4・#5', () => {
    expect([open(PLAN).length, todays(PLAN)]).toEqual([12, [4, 5]]);
  });

  it('★ 「今日は何もしない」「今日は休む」は、今日の予定の候補を全部、今日だけ外す (直す前は、コーチが応えなかった)', () => {
    for (const line of [
      '今日は何もしない',
      '今日は何もやらない',
      '今日はなにもしません',
      '今日は何もできない',
      '今日は休む',
      '今日は休みます',
      '今日はもう休む',
      '本日はお休み',
      '今日はお休みです',
      '今日は休みにします',
      '今日は休みたいです',
    ]) {
      const t = say(PLAN, line);
      // 予定に並んでいた #4・#5 だけでなく、次に繰り上がる候補も外す (予定は空になる)
      expect([todays(t.state), nodes(t.state) === nodes(PLAN), t.state.rest], line).toEqual([[], true, { day: TODAY, ids: open(PLAN) }]);
      expect(t.text, line).toBe(DONE);
      expect(t.suggestions, line).toEqual([BACK, '全体を見せて']);
      // 明日は、また並ぶ
      expect(todays(t.state, TOMORROW), line).toEqual([4, 5]);
    }
  });

  it('★ 出したボタン「全部を今日の予定に戻す」は、そのまま通る (今日だけ外した物が全部戻る)', () => {
    const off = say(PLAN, '今日は休む').state;
    expect(say(off, '今日の予定').text).toBe('今日 (2026-12-24) の予定は空です。(今日だけ外してある物: #4・#5・#6・#8・#9・#10・#12・#13 ほか 4 件。戻すなら「#4 を今日の予定に戻す」)');
    for (const line of [BACK, '全部今日の予定に戻して', '外した物を今日の予定に戻して', '今日の予定を元に戻して', 'やっぱり今日やる', 'やはり今日はやります']) {
      const t = say(off, line);
      expect([todays(t.state), t.state.rest, nodes(t.state) === nodes(PLAN)], line).toEqual([[4, 5], undefined, true]);
      expect(t.text, line).toContain('#4・#5・#6・#8・#9・#10・#12・#13 ほか 4 件を、今日の予定の候補に戻しました (使える時間に収まらない分は、今日の予定には並びません)。');
      expect(t.text, line).toContain('☐ #4');
    }
    // 先に 1 つだけ外していた物も、まとめて戻る
    const both = talk(PLAN, ['#4 は今日は休む', '今日は休む']);
    expect(both.rest).toEqual({ day: TODAY, ids: open(PLAN) });
    expect(say(both, BACK).state.rest).toBeUndefined();
    // 1 つだけ戻した後も、残りをまとめて戻せる
    const one = say(off, '#4 を今日の予定に戻す');
    expect([todays(one.state), one.state.rest?.ids.length]).toEqual([[4], 11]);
    expect(todays(say(one.state, BACK).state)).toEqual([4, 5]);
  });

  it('★ 外してある物が無ければ、戻す頼みとしては読まない (今までどおり、今日の予定を見せる)', () => {
    for (const line of [BACK, '今日の予定を元に戻して', 'やっぱり今日やる']) {
      const t = say(PLAN, line);
      expect([t.state.rest, t.text.startsWith('📅 2026-12-24 の予定')], line).toEqual([undefined, true]);
      expect(t.text, line).not.toContain('戻しました');
    }
  });

  it('★ もう空なら・外す物が無ければ、変えずにそう言う。先に外していた物は、外した数に入れない', () => {
    const off = say(PLAN, '今日は休む').state;
    const again = say(off, '今日は何もしない');
    expect([again.text, JSON.stringify(again.state.rest)]).toEqual(['今日の予定は、もう空です (今日だけ外してある物: #4・#5・#6・#8・#9・#10・#12・#13 ほか 4 件)。何も変えていません。', JSON.stringify(off.rest)]);
    const one = say(talk(PLAN, ['#4 は今日は休む']), '今日は休む');
    expect(one.text).toContain('(#5・#6・#8・#9・#10・#12・#13・#14 ほか 3 件を、今日だけ外しました)');
    // 済んでいないタスクが無い計画
    const done = open(PLAN).reduce((s, id) => say(s, `#${String(id)} 完了`).state, PLAN);
    expect(open(done)).toEqual([]);
    const none = say(done, '今日は休む');
    expect([none.text, none.state.rest]).toEqual(['今日の予定に、外す物がありません。何も変えていません。', undefined]);
    // 1 件だけなら、題名で言う。少なければ、番号を全部言う
    const last = open(PLAN).slice(1).reduce((s, id) => say(s, `#${String(id)} 完了`).state, PLAN);
    expect(say(last, '今日は休む').text).toContain('(#4 「直近 3 か月の売上と費用を一覧にする」を、今日だけ外しました)');
    const two = open(PLAN).slice(2).reduce((s, id) => say(s, `#${String(id)} 完了`).state, PLAN);
    expect(say(two, '今日は休む').text).toContain('(#4・#5を、今日だけ外しました)');
  });

  it('★ 期日が今日・過ぎている物は、そう言ってから外す。今日の分が残る習慣も外す', () => {
    const due = say(talk(PLAN, ['#4 を今日にして']), '今日は休む');
    expect(due.text).toContain('\n⚠ #4 の期日は、今日か、もう過ぎています。\n間違えたときは');
    expect(say(talk(PLAN, ['#4 を今日にして']), '今日は休む', TOMORROW).text).toContain('⚠ #4 の期日は、今日か、もう過ぎています。');
    expect(say(PLAN, '今日は休む').text).not.toContain('⚠');
    const habit = talk(PLAN, ['#4 毎日やる']);
    const rested = say(habit, '今日は休む').state;
    expect([todays(habit).includes(4), todays(rested), rested.rest?.ids.includes(4), todays(rested, TOMORROW).includes(4)]).toEqual([true, [], true, true]);
    // 今日の分が済んだ習慣は、外す物に入れない
    const did = talk(habit, ['#4 完了']);
    expect(say(did, '今日は休む').state.rest?.ids.includes(4)).toBe(false);
  });

  it('★ 計画の確認中は、変えずにそう言う (その後の「はい」では、確定しない)', () => {
    const t = say(REVIEW, '今日は休む');
    expect([t.state.phase, t.state.rest, t.text]).toEqual(['review', undefined, '今日の予定は、計画を確定した後に使えます。何も変えていません。']);
    expect(say(t.state, 'はい').state.phase).toBe('review');
  });

  it('★ はっきりしない言い方 (「今日はやめておく」「今日はパス」「今日は無理」) は、読まない。聞かれた後の「今日はやめておく」は、今までどおり断りの返事', () => {
    for (const line of ['今日はやめておく', '今日はもうやめとく', '今日はパス', '今日は見送ります', '今日は無理です']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null ? undefined : t.state?.rest, line).toBeUndefined();
    }
    const asked = say(PLAN, '全部1週間延ばして').state;
    expect(asked.dueFor).toBeDefined();
    const no = say(asked, '今日はやめておく');
    expect([no.text, no.state.rest]).toEqual(['そのままにします。何も変えていません。', undefined]);
    // 原因を聞いている最中は、割るのをやめる返事
    const cause = say(PLAN, '#5 できなかった').state;
    const stop = say(cause, '今日はやめておく');
    expect([stop.text, stop.state.rest]).toEqual(['割るのをやめました。タスクはそのままです。', undefined]);
    // はっきりした言い方は、聞かれた後でも、今日を休む頼み
    expect(todays(say(asked, '今日は休む').state)).toEqual([]);
    expect(todays(say(cause, '今日は何もしない').state)).toEqual([]);
  });

  it('★ 話の全部がこの頼みでなければ、読まない (問い・ほかの日・「今日は」の無い話・番号の付いた話)', () => {
    for (const line of ['今日は休む？', '今日は休んでもいい？', '今日は何もしなくていい？', '休む', '何もしない', '明日は休む', '今週は休む', '今日は休んだ', '今日は何もしなかった', '今日は休むので、#4 を明日にして', '今日は休まない', '今日はやめない']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null ? undefined : t.state?.rest, line).toBeUndefined();
    }
    // 番号の付いた頼みは、今までどおり、その番号だけを外す
    expect(say(PLAN, '今日は #4 を休む').state.rest).toEqual({ day: TODAY, ids: [4] });
    // 「今日は全部やらない」は、今までどおり、どのタスクかを確かめる
    const all = say(PLAN, '今日は全部やらない');
    expect([all.state.rest, all.text.startsWith('まだ何も変えていません。')]).toEqual([undefined, true]);
  });
});

/**
 * 外したすぐ次の「元に戻して」(2026-12-27)。いま外した物だけを、今日の予定に戻す。
 * 直す前は、コーチが応えなかった (「#4 を今日の予定に戻す」と言い直す必要が在った)。
 */
describe('ゴールコーチ: 今日の予定から外したすぐ次の「元に戻して」', () => {
  const OFF = say(PLAN, '#4 は今日は休む').state;

  it('★ 外したすぐ次の「元に戻して」「取り消して」は、いま外した物を今日の予定に戻す (直す前は、コーチが応えなかった)', () => {
    expect([OFF.restJust, todays(OFF)]).toEqual([[4], [5, 6]]);
    for (const line of ['元に戻して', '戻して', 'やっぱり戻して', '取り消して', '間違えた、元に戻して', 'さっきのを取り消して', '元の予定に戻してください', '元に戻して！', '元に戻してもらえますか']) {
      const t = say(OFF, line);
      expect([todays(t.state), t.state.rest, t.state.restJust, nodes(t.state) === nodes(PLAN)], line).toEqual([[4, 5], undefined, undefined, true]);
      expect(t.text, line).toContain('#4 「直近 3 か月の売上と費用を一覧にする」を、今日の予定に戻しました。');
    }
    // 番号を言わずに休んだ後も同じ
    const all = say(PLAN, '今日は休む').state;
    expect(all.restJust).toEqual(open(PLAN));
    const back = say(all, '元に戻して');
    expect([todays(back.state), back.state.rest]).toEqual([[4, 5], undefined]);
  });

  it('★ 戻すのは、いま外した物だけ (先に外していた物は、外したまま)', () => {
    const both = say(OFF, '今日は休む').state;
    expect(both.restJust).toEqual(open(PLAN).filter((id) => id !== 4));
    const t = say(both, '元に戻して');
    expect([t.state.rest, todays(t.state)]).toEqual([{ day: TODAY, ids: [4] }, [5, 6]]);
    expect(t.text).toContain('#5・#6・#8・#9・#10・#12・#13・#14 ほか 3 件を、今日の予定の候補に戻しました');
  });

  it('★ 効くのは、すぐ次の 1 手だけ (ほかの話の後・読み直した後・次の日・2 度目は、今までどおり)', () => {
    // コーチが応えた後
    expect(backNone(say(OFF, '今日の予定').state)).toBe(true);
    // コーチが応えなかった話の後 (画面は、印を外した状態にする)
    expect(withoutAsked(OFF).restJust).toBeUndefined();
    expect(withoutAsked(OFF).rest).toEqual({ day: TODAY, ids: [4] });
    expect(backNone(withoutAsked(OFF))).toBe(true);
    // 保存して読み直した後 (印は、保存値からは読まない)
    const reloaded = sanitizeCoachState(JSON.parse(JSON.stringify(OFF))) as CoachState;
    expect([reloaded.rest, reloaded.restJust]).toEqual([{ day: TODAY, ids: [4] }, undefined]);
    expect(backNone(reloaded)).toBe(true);
    // 次の日 (外した印は、もう効いていない)
    expect(backNone(OFF, TOMORROW)).toBe(true);
    expect(coachTurn(OFF, '元に戻して', TOMORROW)?.text).not.toContain('今日だけ外した物を戻すなら');
    expect(coachTurn(say(OFF, '今日の予定').state, '元に戻して', TODAY)?.text).toContain('今日だけ外した物を戻すなら');
    // 2 度目
    expect(backNone(say(OFF, '元に戻して').state)).toBe(true);
    // 問いは、頼みではない
    expect(coachTurn(OFF, '元に戻せる？', TODAY)).toBeNull();
    // 戻した後・外していないときの「元に戻して」
    expect(backNone(PLAN)).toBe(true);
    expect(say(OFF, '#4 を今日の予定に戻す').state.restJust).toBeUndefined();
  });

  it('★ 期日の話 (「期日を元に戻して」「延期を取り消して」) は、今日の予定を戻す頼みにしない', () => {
    for (const line of ['期日を元に戻して', '延期を取り消して', '元の日付に戻して', '変更を取り消して']) {
      const t = coachTurn(OFF, line, TODAY);
      expect(t === null ? OFF.rest : t.state?.rest, line).toEqual({ day: TODAY, ids: [4] });
    }
  });

  it('★ いちばん新しい変更を戻す (外した後に期日を動かしたら、期日を戻す。期日を動かした後に外したら、今日の予定に戻す)', () => {
    const moved = say(OFF, '#4 を1週間延ばして').state;
    expect(moved.restJust).toBeUndefined();
    const due = say(moved, '元に戻して');
    expect([due.text.includes('の期日を 2027-02-15 から 2027-02-08 に変えました。'), due.state.rest]).toEqual([true, { day: TODAY, ids: [4] }]);
    const rested = talk(PLAN, ['#4 を1週間延ばして', '#5 は今日は休む']);
    const t = say(rested, '元に戻して');
    expect([t.state.rest, todays(t.state), t.state.nodes.find((n) => n.id === 4)?.due]).toEqual([undefined, [5, 6], '2027-02-15']);
  });
});
