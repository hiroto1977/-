/**
 * ゴールコーチ: **計画のタスクを変えた後の「元に戻して」** (2026-12-27)。
 *
 * 直す前は、「追加: ○○」「#5 優先度を上げて」「#5 毎日やる」・割った後のすぐ次に「元に戻して」と言っても、コーチが応えなかった。
 *
 * - ひとつ前の状態に戻し、何を戻したかを言う (足した物は消え、変えた物は変える前に戻る)。番号は使い回さない。
 * - 効くのは、計画が変わらないうちだけ (予定を見るだけの話の後は、まだ効く)。ほかの係が答えた後 (`besideTalk`)・
 *   保存して読み直した後・戻した後の 2 度目には、効かない。
 * - 印は、状態の値には入れない。
 * - 期日を動かす・今日の予定から外す・計画から外す・完了にする手は、それぞれの戻し方のまま。
 *   期限・目標を変えて計画を作り直した手は、2026-12-28 から、作り直す前に戻す (`goalCoachRebuildBack.test.ts`)。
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
const ids = (s: CoachState): readonly number[] => s.nodes.filter((n) => n.kind === 'task').map((n) => n.id);
/** 「元に戻して」に、コーチが応えるか。 */
// 2026-12-28 から、戻す物が無いときの「元に戻して」には、コーチが「戻せる変更が、いまはありません」と答える (何も戻さない)。直す前は、コーチが応えなかった。
/** 「元に戻して」で、何かを戻すか (戻す物が無いと答えるだけなら false)。 */
const answers = (s: CoachState): boolean => {
  const t = coachTurn(s, '元に戻して', TODAY);
  if (t !== null && t.text.startsWith('戻せる変更が、いまはありません')) expect(JSON.stringify(t.state?.nodes)).toBe(JSON.stringify(s.nodes));
  return t !== null && !t.text.startsWith('戻せる変更が、いまはありません');
};
const T5 = '#5 「一番大きい費用を 3 つ書き出す」';
const ADDED = say(PLAN, '追加: お礼の連絡をする').state;

describe('ゴールコーチ: 計画のタスクを変えた後の「元に戻して」', () => {
  it('★ 足したすぐ次の「元に戻して」「取り消して」は、足した物を消す (直す前は、コーチが応えなかった)。番号は使い回さない', () => {
    expect([ids(ADDED).includes(19), ADDED.nextId]).toEqual([true, 20]);
    for (const line of ['元に戻して', '戻して', 'やっぱり戻して', '取り消して', '間違えた、元に戻して', 'さっきのを取り消して', '元に戻して！', '元に戻してもらえますか']) {
      const t = say(ADDED, line);
      expect([nodes(t.state) === nodes(PLAN), t.state.nextId], line).toEqual([true, 20]);
      expect(t.text.split('\n')[0], line).toBe('↩ ひとつ前の状態に戻しました (#19 「お礼の連絡をする」を計画から消しました)。');
      expect(t.text, line).toContain('📅 2026-12-24 の予定');
    }
    // 消した番号は、次に足す物に使わない
    expect(ids(talk(ADDED, ['元に戻して', '追加: 別の仕事'])).slice(-1)).toEqual([20]);
  });

  it('★ 優先度・習慣・習慣をやめる・完了の取り消し・計画に戻す手も、変える前に戻す', () => {
    for (const [first, base] of [
      ['#5 優先度を上げて', PLAN],
      ['#5 毎日やる', PLAN],
      ['#5 習慣をやめる', talk(PLAN, ['#5 毎日やる'])],
      ['#5 取り消し', talk(PLAN, ['#5 完了'])],
    ] as const) {
      const changed = say(base, first).state;
      expect(nodes(changed) === nodes(base), first).toBe(false);
      const t = say(changed, '元に戻して');
      expect([nodes(t.state) === nodes(base), t.text.split('\n')[0]], first).toEqual([true, `↩ ひとつ前の状態に戻しました (${T5}を変える前に戻しました)。`]);
    }
    // 計画から外した物を戻した手を、戻す (また外れる)
    const dropped = talk(PLAN, ['#4 を計画から外す']);
    const t = say(say(dropped, '#4 を計画に戻す').state, '元に戻して');
    expect([nodes(t.state) === nodes(dropped), t.text.split('\n')[0]]).toEqual([true, '↩ ひとつ前の状態に戻しました (#4 「直近 3 か月の売上と費用を一覧にする」を計画から消しました)。']);
  });

  it('★ 割ったすぐ次の「元に戻して」は、割る前に戻す (部品を消し、元のタスクを戻す。原因の問いは残さない)', () => {
    const split = talk(PLAN, ['#5 できなかった', '1']);
    expect(ids(split).filter((id) => id > 18)).toEqual([19, 20]);
    const t = say(split, '元に戻して');
    expect([nodes(t.state) === nodes(PLAN), t.state.splitFor, t.state.dueFor, t.state.nextId]).toEqual([true, undefined, undefined, 21]);
    expect(t.text.split('\n')[0]).toBe(`↩ ひとつ前の状態に戻しました (#19 「一番大きい費用を 3 つ書き出す（2/3）」・#20 「一番大きい費用を 3 つ書き出す（3/3）」を計画から消し、${T5}を変える前に戻しました)。`);
    // 戻した後は、ふつうの話ができる (原因の答えを待っていない)
    expect(say(t.state, '今日の予定').text.startsWith('📅 2026-12-24 の予定')).toBe(true);
  });

  it('★ 戻すのは、いちばん新しい 1 手だけ。戻した後の「元に戻して」には、応えない (行ったり来たりしない)', () => {
    const two = talk(ADDED, ['追加: 別の仕事']);
    const t = say(two, '元に戻して');
    expect([nodes(t.state) === nodes(ADDED), answers(t.state)]).toEqual([true, false]);
    // 完了を「元に戻して」で取り消した後も、応えない
    expect(answers(talk(PLAN, ['#4 完了', '元に戻して']))).toBe(false);
  });

  it('★ 効くのは、計画が変わらないうちだけ (予定を見た後は効く。ほかの係の答え・読み直しの後・問いは、今までどおり)', () => {
    const shown = say(ADDED, '今日の予定').state;
    expect([shown === ADDED, nodes(say(shown, '元に戻して').state) === nodes(PLAN)]).toEqual([true, true]);
    expect(answers(sanitizeCoachState(JSON.parse(JSON.stringify(ADDED))) as CoachState)).toBe(false);
    const fresh = say(PLAN, '追加: お礼の連絡をする').state;
    expect(answers(fresh)).toBe(true);
    expect([ids(besideTalk(fresh)).includes(19), answers(fresh)]).toEqual([true, false]);
    expect(coachTurn(ADDED, '元に戻せる？', TODAY)).toBeNull();
    // 何も変えていない話の後 (計画を変えていないので、戻す物が無い)
    expect(answers(PLAN)).toBe(false);
    expect(answers(say(PLAN, '#99 優先度を上げて').state)).toBe(false);
  });

  it('★ 印は、状態の値には入れない (足した後の状態は、今までどおりの形で、保存値として読み戻せる)', () => {
    expect(Object.keys(ADDED).sort()).toEqual(Object.keys(PLAN).sort());
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(ADDED)))).toEqual(ADDED);
  });

  it('★ 期日の話 (「期日を元に戻して」「延期を取り消して」) は、計画を戻す頼みにしない', () => {
    for (const line of ['期日を元に戻して', '延期を取り消して', '元の日付に戻して', '変更を取り消して']) {
      const t = coachTurn(ADDED, line, TODAY);
      expect(ids(t === null || t.state === null ? ADDED : t.state).includes(19), line).toBe(true);
    }
  });

  it('★ 期日を動かす・今日の予定から外す・計画から外す・完了にする手は、それぞれの戻し方のまま', () => {
    // 期日を動かした後は、期日を戻す
    expect(say(talk(ADDED, ['#4 を1週間延ばして']), '元に戻して').text).toContain('の期日を 2027-02-15 から 2027-02-08 に変えました。');
    // 今日の予定から外した後は、今日の予定に戻す
    const rested = say(talk(ADDED, ['#4 は今日は休む']), '元に戻して');
    expect([rested.state.rest, ids(rested.state).includes(19)]).toEqual([undefined, true]);
    // 計画から外した後は、計画に戻す
    const back = say(talk(ADDED, ['#4 を計画から外す']), '元に戻して');
    expect([back.text.startsWith('#4 「直近 3 か月の売上と費用を一覧にする」を計画に戻しました。'), ids(back.state).includes(19)]).toEqual([true, true]);
    // 完了にした後は、完了を取り消す
    expect(say(talk(ADDED, ['#4 完了']), '元に戻して').text).toContain('↩ #4 「直近 3 か月の売上と費用を一覧にする」の完了を取り消しました。');
    // 期限を変えて計画を作り直した後は、作り直す前に戻す (足したタスクは、消さない)
    const rebuilt = say(talk(ADDED, ['期限を変える: 2028-06-30']), '元に戻して');
    expect([rebuilt.state.answers.due, ids(rebuilt.state).includes(19), answers(rebuilt.state)]).toEqual([ADDED.answers.due, true, false]);
    // 計画の確認中に期日を変えた手 (印が付かない形) も、コーチは戻さない
    const inReview = say(REVIEW, '目標を変える: 売上を月100万円にする。#4 を1週間延ばして').state;
    expect([inReview.phase, nodes(inReview) === nodes(REVIEW), inReview.dueMoved]).toEqual(['review', false, undefined]);
    const after = coachTurn(inReview, '元に戻して', TODAY);
    expect(after === null || !after.text.includes('ひとつ前の状態に戻しました')).toBe(true);
    expect(todays(ADDED)).toEqual([4, 5]);
  });
});
