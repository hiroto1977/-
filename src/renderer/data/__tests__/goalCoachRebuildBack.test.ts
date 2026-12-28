/**
 * ゴールコーチ: **目標・期限を変えて計画を作り直した後の「元に戻して」** (2026-12-28)。
 *
 * 直す前は、「期限を1週間延ばして」「期限を変える: 日付」「目標を変える: ○○」のすぐ次に「元に戻して」と言っても、コーチが応えなかった
 * (確認中は、「計画の確認中です」とだけ答えていた)。
 *
 * - 作り直す前の状態 (目標・期限・計画) に戻し、何を戻したかを言う。自分で動かした期日・完了は、作り直す前のまま残る。
 * - 「期限を元に戻して」「延長を取り消して」も読む (変えたのが期限のとき)。「目標を元に戻して」は、変えたのが目標のとき。
 * - 戻すのは、いちばん新しい 1 手だけ。戻した後の「元に戻して」には応えない。
 * - 聞き取りの途中の答え・タスクの期日の話 (「期日を元に戻して」) は、読まない。
 */
import { describe, expect, it } from 'vitest';
import { besideTalk, coachTurn, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const REVIEW = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし']);
const PLAN = talk(REVIEW, ['進めて']);
const due = (s: CoachState, id: number): string | null | undefined => s.nodes.find((n) => n.id === id)?.due;
/** 目標・期限・計画が同じか。 */
const samePlan = (a: CoachState, b: CoachState): boolean => JSON.stringify([a.phase, a.answers, a.nodes]) === JSON.stringify([b.phase, b.answers, b.nodes]);
const BACK_DUE = '↩ 期限を 2027-06-24 に戻し、計画も作り直す前に戻しました。\n\n🌱 家族との時間を増やす\n  🎯 売上を月100万円にする (〜2027-06-24)\n';

// 2026-12-28 から、戻す物が無いときの「元に戻して」には、コーチが「戻せる変更が、いまはありません」と答える (何も戻さない)。直す前は、コーチが応えなかった。
/** 「元に戻して」に、戻す物が無いと答えるだけか (計画も期限も変えない)。 */
const backNone = (s: CoachState): boolean => {
  const t = coachTurn(s, '元に戻して', TODAY);
  return t !== null && t.state !== null && t.text.startsWith('戻せる変更が、いまはありません') && JSON.stringify([t.state.nodes, t.state.answers, t.state.rest ?? null]) === JSON.stringify([s.nodes, s.answers, s.rest ?? null]);
};

describe('ゴールコーチ: 計画を作り直した後の「元に戻して」', () => {
  it('標本: 期限は 2027-06-24・#4 の期日は 2027-02-08。期限を延ばすと、計画の日付が変わる', () => {
    const later = say(PLAN, '期限を1週間延ばして');
    expect([PLAN.answers.due, due(PLAN, 4), later.state.answers.due, due(later.state, 4)]).toEqual(['2027-06-24', '2027-02-08', '2027-07-01', '2027-02-10']);
    expect(later.text.startsWith('📆 期限を 2027-06-24 から 1週間延ばして 2027-07-01 にし、逆算し直しました。')).toBe(true);
  });

  it('★ 期限を変えたすぐ後の「元に戻して」は、作り直す前の期限と計画に戻す (直す前は、コーチが応えなかった)', () => {
    for (const change of ['期限を1週間延ばして', '期限を変える: 2027-08-31', '期限を延ばす: 1か月']) {
      const changed = say(PLAN, change).state;
      expect(samePlan(changed, PLAN), change).toBe(false);
      for (const line of ['元に戻して', '元に戻して。', '取り消して', 'やっぱり戻して', '期限を元に戻して', '期限は元に戻してください', '延長を取り消して', '変更を取り消して']) {
        const t = say(changed, line);
        expect([samePlan(t.state, PLAN), t.text.startsWith(BACK_DUE), t.suggestions], `${change} → ${line}`).toEqual([true, true, ['今日の予定', '全体を見せて']]);
      }
    }
  });

  it('目標を変えたすぐ後の「元に戻して」「目標を元に戻して」は、前の目標と計画に戻す', () => {
    const changed = say(PLAN, '目標を変える: 売上を月200万円にする').state;
    expect(changed.answers.goal).toBe('売上を月200万円にする');
    for (const line of ['元に戻して', '目標を元に戻して', '取り消して']) {
      const t = say(changed, line);
      expect([samePlan(t.state, PLAN), t.text.startsWith('↩ 目標を「売上を月100万円にする」に戻し、計画も作り直す前に戻しました。\n\n🌱')], line).toEqual([true, true]);
    }
    // 変えていない方の名前で言う話・目標を変えた後の「延長を取り消して」は、読まない
    for (const line of ['延長を取り消して', '延期を取り消して']) {
      const t = coachTurn(changed, line, TODAY);
      expect(t === null || t.state === null || samePlan(t.state, changed), line).toBe(true);
    }
    expect(coachTurn(changed, '期限を元に戻して', TODAY)).toBeNull();
    expect(coachTurn(say(PLAN, '期限を1週間延ばして').state, '目標を元に戻して', TODAY)?.state?.answers.due ?? '2027-07-01').toBe('2027-07-01');
  });

  it('戻すのは、いちばん新しい 1 手だけ (戻した後の「元に戻して」には応えない)', () => {
    const twice = talk(PLAN, ['期限を変える: 2027-08-31', '期限を変える: 2027-09-30']);
    const back = say(twice, '元に戻して');
    expect([back.state.answers.due, back.text.startsWith('↩ 期限を 2027-08-31 に戻し')]).toEqual(['2027-08-31', true]);
    expect(backNone(back.state)).toBe(true);
  });

  it('自分で動かした期日と完了は、作り直す前のまま残る (戻した後の「元に戻して」で、前の期日の話に戻らない)', () => {
    const moved = talk(PLAN, ['#4 を1週間延ばして', '#5 完了']);
    const back = say(say(moved, '期限を1週間延ばして').state, '元に戻して');
    expect([back.state.answers.due, due(back.state, 4), back.state.nodes.find((n) => n.id === 5)?.done, back.state.dueMoved]).toEqual(['2027-06-24', '2027-02-15', true, undefined]);
    expect(backNone(back.state)).toBe(true);
  });

  it('同じ話でタスクの期日も動かした・聞いたときは、その話の前に戻す', () => {
    // 期限とタスクの期日を一緒に変えた話
    const both = say(PLAN, '期限を1週間延ばして。#4 を2週間延ばして').state;
    expect([both.answers.due, due(both, 4)]).toEqual(['2027-07-01', '2027-02-22']);
    expect(samePlan(say(both, '元に戻して').state, PLAN)).toBe(true);
    // 期限を変えて、タスクの期日を聞かれている途中
    const asking = say(PLAN, '期限を1週間延ばして。#4 の期日を変えたい').state;
    expect([asking.answers.due, asking.dueFor?.ids]).toEqual(['2027-07-01', [4]]);
    const back = say(asking, '元に戻して');
    expect([samePlan(back.state, PLAN), back.state.dueFor, back.text.startsWith(BACK_DUE)]).toEqual([true, undefined, true]);
  });

  it('確認中 (計画を確定する前) でも戻せる。確認の聞き方とボタンは、確認中のまま', () => {
    const changed = say(REVIEW, '期限を変える: 2027-08-31').state;
    expect([changed.phase, changed.answers.due]).toEqual(['review', '2027-08-31']);
    const t = say(changed, '元に戻して');
    expect([samePlan(t.state, REVIEW), t.text.startsWith(BACK_DUE), t.text.endsWith('この計画で進めてよければ「進めて」と答えてください。'), t.suggestions]).toEqual([true, true, true, ['進めて', '見直して', 'やり直し']]);
    // 進めれば、戻した計画で始まる
    expect(samePlan(say(t.state, '進めて').state, PLAN)).toBe(true);
  });

  it('聞き取りの答え・計画ができた手には、印を付けない (前からの答えのまま)', () => {
    // 計画ができたすぐ後 (聞き取りの最後の答えの次)
    const held = say(REVIEW, '元に戻して');
    expect([held.text, samePlan(held.state, REVIEW)]).toEqual(['計画の確認中です。「進めて」で確定、「見直して」で疑う点の再確認、「やり直し」で最初からになります。', true]);
    // 聞き取りの途中 (答えを 1 つ進めた後) は、この印ではなく、聞き取りの「ひとつ前の質問に戻る」が読む (`goalCoachStepBack.test.ts`)
    const first = talk(null, ['目標を決めたい', '1', '売上を月100万円にする']);
    const asked = say(first, '元に戻して');
    expect([first.phase, asked.state.phase, Object.keys(first.answers), Object.keys(asked.state.answers), asked.text.startsWith('ひとつ前の質問に戻りました')]).toEqual(['interview', 'interview', ['goal'], [], true]);
    // 確定した手 (「進めて」) も、戻さない。期限を変えて、同じ話で確定した手も
    expect(backNone(PLAN)).toBe(true);
    const started = say(REVIEW, '期限を1か月延ばして。進めて').state;
    expect([started.phase, started.answers.due]).toEqual(['active', '2027-07-24']);
    expect(backNone(started)).toBe(true);
  });

  it('読まない話: タスクの期日の話・問い・ほかの話の後', () => {
    const changed = say(PLAN, '期限を1週間延ばして').state;
    for (const line of ['期日を元に戻して', '日付を元に戻して', '元に戻せる？', '元に戻したらどうなる', '#4 を元に戻して']) {
      const t = coachTurn(changed, line, TODAY);
      expect(t === null || t.state === null || samePlan(t.state, changed), line).toBe(true);
    }
    // 「今日の予定」を見ただけなら、まだ戻せる
    expect(samePlan(say(say(changed, '今日の予定').state, '元に戻して').state, PLAN)).toBe(true);
    // ほかの係が答えた後 (ふつうのチャットなど) は、効かない
    expect(backNone(besideTalk(changed))).toBe(true);
  });

  it('前からの戻し方は、そのまま: タスクの期日を動かした後の「元に戻して」は、その期日を戻す', () => {
    const t = say(say(PLAN, '#4 を1週間延ばして').state, '元に戻して');
    expect([due(t.state, 4), t.text.startsWith('📆 #4 「直近 3 か月の売上と費用を一覧にする」の期日を 2027-02-15 から 2027-02-08 に変えました。')]).toEqual(['2027-02-08', true]);
  });
});
