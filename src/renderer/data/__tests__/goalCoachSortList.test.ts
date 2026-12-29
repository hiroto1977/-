/**
 * ゴールコーチ: **タスクを選び出す話** (「一番近い期日は？」「すぐ終わるタスクは？」「時間がかかるタスクは？」「優先度が高いタスクは？」) (2026-12-29)。
 *
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。「期日が近いタスクは？」(7 日以内)・「何が残ってる？」には、前から答える。
 *
 * - 計画に在る数字 (期日・見込みの分・優先度の印) の順に、5 件まで並べる。何も変えない。
 * - **どれが大事かは、決めない** (優先度を上げてある物を言う)。上げる言い方は例なので、押すと行うボタンにはしない。
 * - 問いの形でない話・番号の話・ほかの物の話は、読まない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn } from '../goalCoach';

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
/** #9 は 12-25・#5 は 12-30 が期日 (ほかは 2-8 より後)。 */
const NEAR = talk(PLAN, ['#9 の期日を変える: 2026-12-25', '#5 の期日を変える: 2026-12-30']);
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
/** 返事に並んだタスクの番号。 */
const ids = (text: string): number[] => [...text.matchAll(/^☐ #([0-9]+) /gmu)].map((m) => Number(m[1]));
const MORE = '\n…ほか 7 件 (「全体を見せて」で、ぜんぶ見られます)';
const RAISE = '優先度を上げてある未完了は、ありません (今日は 2026-12-24)。上げるなら、「#9 の優先度を上げて」のように話してください (番号は例です)。';

describe('ゴールコーチ: タスクを選び出す話', () => {
  it('標本: 見込みは 15〜45 分。「期日が近いタスクは？」には、前から 7 日以内の物を答える', () => {
    const m = NEAR.nodes.filter((n) => n.kind === 'task').map((n) => [n.id, n.minutes]);
    expect(m).toEqual([[4, 40], [5, 20], [6, 30], [8, 30], [9, 30], [10, 15], [12, 45], [13, 20], [14, 20], [16, 30], [17, 40], [18, 30]]);
    expect(say(NEAR, '期日が近いタスクは？').text.startsWith('期日が今日から 2026-12-31 まで (7 日以内) の未完了は 2 件です')).toBe(true);
  });

  it('★ 「一番近い期日は？」には、何も変えずに、期日の早い順に 5 件まで並べる', () => {
    const t = say(NEAR, '一番近い期日は？');
    expect(t.text.startsWith('未完了は 12 件です (期日の早い順・今日は 2026-12-24)。\n☐ #9 効果と手間で並べて 1 つ選ぶ (30分・〜2026-12-25)\n☐ #5 ')).toBe(true);
    expect([ids(t.text), t.text.endsWith(MORE)]).toEqual([[9, 5, 4, 6, 8], true]);
    expect([kept(t.state), t.state.dueFor, t.suggestions]).toEqual([kept(NEAR), undefined, ['#9 完了', '今日の予定', '全体を見せて']]);
    expect(say(t.state, '#9 完了').state.nodes.find((n) => n.id === 9)?.done).toBe(true);
    for (const line of ['いちばん近い締め切りはいつ？', '一番期日が近いタスクは？', '締め切りが近いのはどれ？', '期日が一番近いのはどれですか', '直近の締め切りは？', '直近の期日のタスクを教えて', '期日が近い順に見せて', '期日順に並べて', '期日の早い順で見せてください', '「一番近い期日は？」']) {
      expect(say(NEAR, line).text, line).toBe(t.text);
    }
  });

  it('★ 「すぐ終わるタスクは？」は、見込みの短い順。同じ分なら、期日の早い順', () => {
    const t = say(NEAR, 'すぐ終わるタスクは？');
    expect(t.text.startsWith('未完了は 12 件です (見込みの短い順・今日は 2026-12-24)。\n☐ #10 やらないことを決める (15分・')).toBe(true);
    expect([ids(t.text), t.suggestions[0], kept(t.state)]).toEqual([[10, 5, 13, 14, 9], '#10 完了', kept(NEAR)]);
    for (const line of ['一番短いタスクは？', '時間が短いタスクを見せて', '早く終わるのはどれ？', 'すぐできるタスクはある？', '短い順に見せて', '時間がかからないタスクは？', '短時間でできるものは？']) expect(say(NEAR, line).text, line).toBe(t.text);
  });

  it('★ 「時間がかかるタスクは？」は、見込みの長い順。同じ分なら、期日の早い順', () => {
    const t = say(NEAR, '時間がかかるタスクは？');
    expect(t.text.startsWith('未完了は 12 件です (見込みの長い順・今日は 2026-12-24)。\n☐ #12 施策の最初の一手を実行する (45分・')).toBe(true);
    expect(ids(t.text)).toEqual([12, 4, 17, 9, 6]);
    for (const line of ['一番時間がかかるのはどれ？', '一番長いタスクは何？', '時間が一番かかるタスクを教えて', '長くかかるタスクは？', '長い順に並べて']) expect(say(NEAR, line).text, line).toBe(t.text);
  });

  it('★ 「20分以内で終わるタスクは？」は、見込みがその分に収まる物だけ', () => {
    expect(say(NEAR, '20分以内で終わるタスクは？').text.startsWith('見込みが 20 分までの未完了は 4 件です (期日の早い順・今日は 2026-12-24)。\n☐ #5 ')).toBe(true);
    for (const line of ['20分以内で終わるタスクは？', '20分でできる作業は？', '20分以内に終わるものを見せて', '２０分で終わるのはどれ？']) expect(ids(say(NEAR, line).text), line).toEqual([5, 10, 13, 14]);
    expect(ids(say(NEAR, '15分で終わるタスクは？').text)).toEqual([10]);
    expect(say(NEAR, '1時間以内に終わるタスクは？').text.startsWith('見込みが 60 分までの未完了は 12 件です')).toBe(true);
    const none = say(NEAR, '5分で終わるタスクは？');
    expect([none.text, none.suggestions]).toEqual(['見込みが 5 分までの未完了は、ありません (今日は 2026-12-24)。', ['今日の予定', '全体を見せて']]);
  });

  it('★ 「優先度が高いタスクは？」は、優先度を上げてある物だけ。無ければ、上げる言い方を文で言う (ボタンにはしない)', () => {
    const none = say(NEAR, '優先度が高いタスクは？');
    expect([none.text, none.suggestions, kept(none.state)]).toEqual([RAISE, ['今日の予定', '全体を見せて'], kept(NEAR)]);
    const up = talk(NEAR, ['#8 の優先度を上げて', '#6 の優先度を上げて', '#6 の優先度を上げて', '#4 の優先度を上げて', '#5 の優先度を下げて']);
    const t = say(up, '優先度が高いタスクは？');
    expect(t.text.startsWith('優先度を上げてある未完了は 3 件です (優先度の高い順・今日は 2026-12-24)。\n☐ #6 ')).toBe(true);
    expect([ids(t.text), t.suggestions[0]]).toEqual([[6, 4, 8], '#6 完了']);
    for (const line of ['優先度の高いものを見せて', '優先度が一番高いのはどれ？', '優先するタスクは？', '優先のタスクは？', '優先度順に見せて', '優先度の高い順に並べて']) expect(say(up, line).text, line).toBe(t.text);
  });

  it('★ 「一番大事なタスクは？」には、どれが大事かを決めないと断ってから、優先度を上げてある物を言う', () => {
    for (const line of ['一番大事なタスクは？', '重要なタスクは？', '大切なのはどれ？', '優先すべきタスクは？']) expect(say(NEAR, line).text, line).toBe(`どれが大事かは、コーチは決めません。${RAISE}`);
    expect(say(talk(NEAR, ['#8 の優先度を上げて']), '大事なタスクは？').text.startsWith('どれが大事かは、コーチは決めません。優先度を上げてある未完了は 1 件です (優先度の高い順・今日は 2026-12-24)。\n☐ #8 ')).toBe(true);
  });

  it('★ 済んだタスクと習慣は並べない。期日の無い物は、期日の順の最後', () => {
    const s = talk(NEAR, ['#9 完了', '#5 毎日やる']);
    expect(ids(say(s, '一番近い期日は？').text)).toEqual([4, 6, 8, 10, 12]);
    const five = talk(NEAR, [4, 5, 6, 8, 9, 10, 12].map((id) => `#${id} 完了`));
    const t = say(five, '一番近い期日は？').text;
    expect([ids(t), t.includes('…ほか')]).toEqual([[13, 14, 16, 17, 18], false]);
    const noDue: CoachState = { ...five, nodes: five.nodes.map((n) => (n.id === 13 ? { ...n, due: null } : n)) };
    expect(ids(say(noDue, '一番近い期日は？').text)).toEqual([14, 16, 17, 18, 13]);
    const all = talk(five, [13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
    expect(say(all, 'すぐ終わるタスクは？').text).toBe('未完了は、ありません (今日は 2026-12-24)。');
    expect(say(all, '優先度が高いタスクは？').text).toBe('優先度を上げてある未完了は、ありません (今日は 2026-12-24)。');
  });

  it('★ 計画の確認中も答える (確定しない・確認中に効かない言い方は言わない)。期日を聞いたままのときは、聞いていた事を下ろす', () => {
    const t = say(REVIEW, 'すぐ終わるタスクは？');
    expect([ids(t.text)[0], t.state.phase, kept(t.state), t.suggestions]).toEqual([10, 'review', kept(REVIEW), ['進めて', '全体を見せて']]);
    expect(say(t.state, 'はい').state.phase).toBe('review');
    expect(say(REVIEW, '優先度が高いタスクは？').text).toBe('優先度を上げてある未完了は、ありません (今日は 2026-12-24)。');
    const asking = talk(NEAR, ['#6 の期日を変えたい']);
    const answered = say(asking, 'すぐ終わるタスクは？');
    expect([asking.dueFor === undefined, answered.state.dueFor, kept(answered.state)]).toEqual([false, undefined, kept(NEAR)]);
  });

  it('問いの形でない話・ほかの物の話・ほかの頼みは、読まない。前からの読みは、そのまま', () => {
    for (const line of ['すぐ終わるタスク', '時間がかかる', '大事なタスク', '一番近い駅は？', '一番近い会議は？', '一番大事な人は？', '重要なメールは？', '30分で終わる会議は？', '田中さんのすぐ終わるタスクは？', '優先度の高いメールを見せて', '期日が近い順にメールを並べて', '1000分で終わるタスクは？', '締め切りが近いのはどれか忘れた']) {
      expect(coachTurn(NEAR, line, TODAY), line).toBeNull();
    }
    expect(say(NEAR, '何が残ってる？').text.startsWith('残りは 12 件です (期日の早い順)。')).toBe(true);
    expect(say(NEAR, '今週の予定').text.startsWith('今週の予定は、まだ決まっていません')).toBe(true);
  });
});
