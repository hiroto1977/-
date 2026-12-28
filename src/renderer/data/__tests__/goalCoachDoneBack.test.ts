/**
 * ゴールコーチ: **完了にした後の「元に戻して」** (2026-12-27)。
 *
 * 直す前は、「#4 完了」のすぐ次に「元に戻して」「取り消して」と言っても、コーチが応えなかった
 * (番号を付けて「#4 取り消し」と言い直す必要が在った)。
 *
 * - いま完了にしたタスクの完了を取り消す (「#4 取り消し」と話したのと同じ)。まとめて完了にした物は、まとめて取り消す。
 * - 効くのは、計画が変わらないうちだけ (予定を見るだけの話の後は、まだ効く)。ほかの頼みで計画が変わった後は、その頼みを戻す。
 *   ほかの係が答えた後 (`besideTalk`)・保存して読み直した後には、効かない。
 * - 印は、状態の値には入れない (完了の返事の状態は、今までどおりの形)。
 * - 期日の話 (「期日を元に戻して」) は読まない。同じ話で期日を動かした・聞いたときは、そちらの係が読む。
 */
import { describe, expect, it } from 'vitest';
import { besideTalk, coachTurn, dailyPlan, sanitizeCoachState, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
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
const done = (s: CoachState): readonly number[] => s.nodes.filter((n) => n.kind === 'task' && n.done).map((n) => n.id);
const DONE = say(PLAN, '#4 完了').state;
/** 「元に戻して」に、コーチが応えるか。 */
// 2026-12-28 から、戻す物が無いときの「元に戻して」には、コーチが「戻せる変更が、いまはありません」と答える (何も戻さない)。直す前は、コーチが応えなかった。
/** 「元に戻して」で、何かを戻すか (戻す物が無いと答えるだけなら false)。 */
const answers = (s: CoachState): boolean => {
  const t = coachTurn(s, '元に戻して', TODAY);
  if (t !== null && t.text.startsWith('戻せる変更が、いまはありません')) expect(JSON.stringify(t.state?.nodes)).toBe(JSON.stringify(s.nodes));
  return t !== null && !t.text.startsWith('戻せる変更が、いまはありません');
};

describe('ゴールコーチ: 完了にした後の「元に戻して」', () => {
  it('★ 完了にしたすぐ次の「元に戻して」「取り消して」は、いまの完了を取り消す (直す前は、コーチが応えなかった)', () => {
    expect([done(DONE), todays(DONE)]).toEqual([[4], [5, 6]]);
    for (const line of ['元に戻して', '戻して', 'やっぱり戻して', '取り消して', '取り消し', '間違えた、元に戻して', 'さっきのを取り消して', '元に戻して！', '元に戻してもらえますか']) {
      const t = say(DONE, line);
      expect([done(t.state), todays(t.state), nodes(t.state) === nodes(PLAN)], line).toEqual([[], [4, 5], true]);
      expect(t.text, line).toContain('↩ #4 「直近 3 か月の売上と費用を一覧にする」の完了を取り消しました。');
    }
    // ボタン (「できた」) で完了にした後も同じ
    expect(done(say(say(PLAN, '✅ #4 できた').state, '元に戻して').state)).toEqual([]);
  });

  it('★ 印は、状態の値には入れない (完了の返事の状態は、今までどおりの形で、保存値として読み戻せる)', () => {
    expect(Object.keys(DONE).sort()).toEqual(Object.keys(PLAN).sort());
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(DONE)))).toEqual(DONE);
  });

  it('★ まとめて完了にした物は、まとめて取り消す。先に完了にしていた物は、完了のまま', () => {
    const t = say(say(PLAN, '#4 と #5 完了').state, '元に戻して');
    expect([done(t.state), nodes(t.state) === nodes(PLAN)]).toEqual([[], true]);
    expect(t.text).toContain('↩ #5 「一番大きい費用を 3 つ書き出す」の完了を取り消しました。');
    expect(done(say(say(DONE, '#5 完了').state, '元に戻して').state)).toEqual([4]);
  });

  it('★ 習慣の今日の分も、すぐ次の「元に戻して」で取り消す (取り消した後の「元に戻して」には、応えない)', () => {
    const habit = talk(PLAN, ['#4 毎日やる']);
    const did = say(habit, '#4 完了').state;
    expect(todays(did).includes(4)).toBe(false);
    const t = say(did, '元に戻して');
    expect([todays(t.state).includes(4), t.state.nodes.find((n) => n.id === 4)?.doneOn]).toEqual([true, undefined]);
    expect(answers(t.state)).toBe(false);
    // ふつうのタスクも同じ (2 度目には、応えない)
    expect(answers(say(DONE, '元に戻して').state)).toBe(false);
  });

  it('★ 効くのは、計画が変わらないうちだけ (予定を見た後は効く。ほかの頼み・ほかの係の答え・読み直しの後は、今までどおり)', () => {
    // 予定を見るだけの話・何も変えない返事の後は、まだ効く
    const shown = say(DONE, '今日の予定').state;
    expect([shown === DONE, done(say(shown, '元に戻して').state)]).toEqual([true, []]);
    const missed = say(DONE, '#99 取り消し');
    expect([missed.text, done(say(missed.state, '元に戻して').state)]).toEqual(['#99 というタスクは見当たりません。「全体を見せて」で番号を確かめてください。', []]);
    // ほかの頼みで計画が変わった後は、その頼みを戻す (完了は、そのまま —— `goalCoachEditBack.test.ts`)
    for (const line of ['追加: お礼の連絡をする', '#5 優先度を上げて']) {
      const t = say(say(DONE, line).state, '元に戻して');
      expect([done(t.state), nodes(t.state) === nodes(DONE)], line).toEqual([[4], true]);
    }
    // 保存して読み直した後
    expect(answers(sanitizeCoachState(JSON.parse(JSON.stringify(DONE))) as CoachState)).toBe(false);
    // ほかの係が答えた後 (画面は `besideTalk` を通す)
    const fresh = say(PLAN, '#4 完了').state;
    expect(answers(fresh)).toBe(true);
    expect([done(besideTalk(fresh)), answers(fresh)]).toEqual([[4], false]);
    // 問い・完了にしていないとき・完了にしない話の後
    expect(coachTurn(DONE, '元に戻せる？', TODAY)).toBeNull();
    expect(answers(PLAN)).toBe(false);
  });

  it('★ 期日の話 (「期日を元に戻して」「延期を取り消して」) は、完了を取り消す頼みにしない', () => {
    for (const line of ['期日を元に戻して', '延期を取り消して', '元の日付に戻して', '変更を取り消して']) {
      const t = coachTurn(DONE, line, TODAY);
      expect(done(t === null || t.state === null ? DONE : t.state), line).toEqual([4]);
    }
  });

  it('★ 期日を動かした・聞いた・今日の予定から外した後は、そちらの係が読む (完了は、そのまま)', () => {
    // 同じ話で完了と期日の変更をしたら、「元に戻して」は期日を戻す (今までどおり)
    const moved = say(PLAN, '#4 完了、#5 を1週間延ばして').state;
    expect(moved.dueMoved?.map((m) => m.id)).toEqual([5]);
    const due = say(moved, '元に戻して');
    expect([done(due.state), due.text.includes('の期日を 2027-02-15 から 2027-02-08 に変えました。')]).toEqual([[4], true]);
    // 同じ話で期日を聞いたら、問いへの答えを待つ (完了は、取り消さない)
    const asked = say(PLAN, '#4 完了。#5 の期日を変えたい').state;
    expect(asked.dueFor?.ids).toEqual([5]);
    expect(answers(asked)).toBe(false);
    // 完了の後に今日の予定から外したら、今日の予定に戻す
    const back = say(say(DONE, '#5 は今日は休む').state, '元に戻して');
    expect([done(back.state), back.state.rest]).toEqual([[4], undefined]);
  });
});
