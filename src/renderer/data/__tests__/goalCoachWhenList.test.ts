/**
 * ゴールコーチ: **期日の時期でタスクを尋ねる話** (「今週が期日のタスクは？」「来週までのタスクは？」「期日が近いタスクは？」) (2026-12-29)。
 *
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。「期日を過ぎたタスクは？」「何が残ってる？」には、前から答える。
 *
 * - その範囲に期日が来る未完了のタスクを、期日の早い順に並べる。何も変えない。
 * - **返事で、範囲の日付を言う** (「今週」は月曜〜日曜・「今月」は 1 日〜末日・「2月」は次に来る 2 月・「近い」は今日から 7 日以内 —— 読み方を、利用者が確かめられる)。
 * - 「…まで」は、その日までのぜんぶ (期日を過ぎた物も入れて、その数を言う)。範囲の外に期日を過ぎた未完了が在れば、その数を添える。
 * - 範囲を読めない話 (「会議までのタスクは？」「いつまでのタスクは？」)・問いの形でない話・番号の話は、読まない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24'; // 木曜 (その週は 12-21〜12-27)
const say = (state: CoachState | null, line: string, today = TODAY): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
/** #4 は 12-25・#5 は 12-30・#6 は 1-5 が期日 (ほかは 2-8 より後)。 */
const NEAR = talk(PLAN, ['#4 の期日を変える: 2026-12-25', '#5 の期日を変える: 2026-12-30', '#6 の期日を変える: 2027-01-05']);
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
const L4 = '☐ #4 直近 3 か月の売上と費用を一覧にする (40分・〜2026-12-25)';
const L5 = '☐ #5 一番大きい費用を 3 つ書き出す (20分・〜2026-12-30)';
const L6 = '☐ #6 数字が合わない所を洗い出す (30分・〜2027-01-05)';
/** 返事に並んだタスクの番号。 */
const ids = (text: string): number[] => [...text.matchAll(/^☐ #([0-9]+) /gmu)].map((m) => Number(m[1]));

describe('ゴールコーチ: 期日の時期でタスクを尋ねる話', () => {
  it('標本: 「期日を過ぎたタスクは？」には、前から答える。期日は、#4 が 12-25・#5 が 12-30・#6 が 1-5', () => {
    expect(say(NEAR, '期日を過ぎたタスクは？').text).toBe('期日を過ぎた未完了は、ありません。');
    expect([4, 5, 6, 8].map((id) => NEAR.nodes.find((n) => n.id === id)?.due)).toEqual(['2026-12-25', '2026-12-30', '2027-01-05', '2027-03-25']);
  });

  it('★ 「今週が期日のタスクは？」には、何も変えずに、その週 (月曜〜日曜) に期日が来る未完了を並べ、範囲の日付を言う', () => {
    const t = say(NEAR, '今週が期日のタスクは？');
    expect(t.text).toBe(`期日が 2026-12-21〜2026-12-27 の未完了は 1 件です (今日は 2026-12-24)。\n${L4}`);
    expect([kept(t.state), t.state.dueFor]).toEqual([kept(NEAR), undefined]);
    // 期日を聞いたままのときも、一覧で答えて、聞いていた事は下ろす (「何が残ってる？」と同じ)
    const asking = talk(NEAR, ['#6 の期日を変えたい']);
    const answered = say(asking, '今週が期日のタスクは？');
    expect([asking.dueFor === undefined, answered.text, answered.state.dueFor, kept(answered.state)]).toEqual([false, t.text, undefined, kept(NEAR)]);
    // 飾り (全体を囲む「」・全角の数字) は、外して読む
    expect(say(NEAR, '「今週が期日のタスクは？」').text).toBe(t.text);
    expect(say(NEAR, '１月が期日のタスクは？').text).toBe(say(NEAR, '1月が期日のタスクは？').text);
    expect(t.suggestions).toEqual(['#4 完了', '今日の予定', '全体を見せて']);
    // 並べた言い方は、そのまま話すと効く
    expect(say(t.state, '#4 完了').state.nodes.find((n) => n.id === 4)?.done).toBe(true);
    for (const line of ['今週が期日のタスクは？', '今週期日のタスクを見せて', '今週締め切りのタスクは？', '今週の期日は？', '期日が今週のタスクは？', '締め切りが今週のものを見せて', '今週中のタスクは？', '今週中に終わらせるタスクは？', '今週が期日のタスクはある？', '今週が期日のタスクはありますか', '今週の締め切りを教えて']) {
      expect(say(NEAR, line).text, line).toBe(t.text);
    }
  });

  it('★ 来週・今月・来月・明日・今日・月の名前も、暦の範囲で答える (月の名前は、次に来るその月)', () => {
    expect(say(NEAR, '来週が期日のタスクは？').text).toBe(`期日が 2026-12-28〜2027-01-03 の未完了は 1 件です (今日は 2026-12-24)。\n${L5}`);
    expect(say(NEAR, '今月が期日のタスクを見せて').text).toBe(`期日が 2026-12-01〜2026-12-31 の未完了は 2 件です (今日は 2026-12-24)。\n${L4}\n${L5}`);
    expect(say(NEAR, '来月が期日のタスクは？').text).toBe(`期日が 2027-01-01〜2027-01-31 の未完了は 1 件です (今日は 2026-12-24)。\n${L6}`);
    expect(say(NEAR, '再来週が期日のタスクは？').text).toBe(`期日が 2027-01-04〜2027-01-10 の未完了は 1 件です (今日は 2026-12-24)。\n${L6}`);
    expect(say(NEAR, '明日が期日のタスクは？').text).toBe(`期日が 2026-12-25 の未完了は 1 件です (今日は 2026-12-24)。\n${L4}`);
    for (const d of ['あした', 'あす']) expect(say(NEAR, `${d}が期日のタスクは？`).text, d).toBe(say(NEAR, '明日が期日のタスクは？').text);
    expect(ids(say(NEAR, 'あさってが期日のタスクは？').text)).toEqual([]);
    expect(say(NEAR, '1月が期日のタスクは？').text).toBe(say(NEAR, '来月が期日のタスクは？').text);
    expect(say(NEAR, '12月が期日のタスクは？').text).toBe(say(NEAR, '今月が期日のタスクを見せて').text);
    expect(say(NEAR, '3月が期日のタスクは？').text.startsWith('期日が 2027-03-01〜2027-03-31 の未完了は 3 件です')).toBe(true);
    expect(ids(say(NEAR, '今年が期日のタスクは？').text)).toEqual([4, 5]);
    expect(say(NEAR, '年内が期日のタスクは？').text.startsWith('期日が 2026-01-01〜2026-12-31 の未完了は 2 件です')).toBe(true);
    // 13月は、読まない
    expect(coachTurn(NEAR, '13月が期日のタスクは？', TODAY)).toBeNull();
    expect(coachTurn(NEAR, '0月が期日のタスクは？', TODAY)).toBeNull();
  });

  it('★ 該当が無ければ、無いと答えて、その後でいちばん近い期日を言う (後ろにも無ければ、言わない)', () => {
    expect(say(NEAR, '今日が期日のタスクは？').text).toBe('期日が 2026-12-24 の未完了は、ありません (今日は 2026-12-24)。その後でいちばん近い期日は、#4 「直近 3 か月の売上と費用を一覧にする」の 2026-12-25 です。');
    expect(say(PLAN, '今週が期日のタスクは？').text).toBe('期日が 2026-12-21〜2026-12-27 の未完了は、ありません (今日は 2026-12-24)。その後でいちばん近い期日は、#4 「直近 3 か月の売上と費用を一覧にする」の 2027-02-08 です。');
    expect(say(PLAN, '今週が期日のタスクは？').suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(say(NEAR, '7月が期日のタスクは？').text).toBe('期日が 2027-07-01〜2027-07-31 の未完了は、ありません (今日は 2026-12-24)。');
    // 期日の無いタスクは、数えない (「その後でいちばん近い期日」にも出さない)
    const noDue: CoachState = { ...NEAR, nodes: NEAR.nodes.map((n) => (n.id === 18 ? { ...n, due: null } : n)) };
    expect(say(noDue, '7月が期日のタスクは？').text).toBe('期日が 2027-07-01〜2027-07-31 の未完了は、ありません (今日は 2026-12-24)。');
    expect(ids(say(noDue, '6月が期日のタスクは？').text)).toEqual([16, 17]);
  });

  it('★ 「…まで」は、その日までのぜんぶ。日付 (「3月10日まで」「月末まで」) も読む', () => {
    expect(say(NEAR, '今週までのタスクは？').text).toBe(`期日が 2026-12-27 までの未完了は 1 件です (今日は 2026-12-24)。\n${L4}`);
    expect(say(NEAR, '来週までのタスクは？').text).toBe(`期日が 2027-01-03 までの未完了は 2 件です (今日は 2026-12-24)。\n${L4}\n${L5}`);
    expect(say(NEAR, '月末までに終わらせるタスクは？').text).toBe(`期日が 2026-12-31 までの未完了は 2 件です (今日は 2026-12-24)。\n${L4}\n${L5}`);
    expect(say(NEAR, '3月10日までのタスクは？').text).toBe(`期日が 2027-03-10 までの未完了は 3 件です (今日は 2026-12-24)。\n${L4}\n${L5}\n${L6}`);
    expect(ids(say(NEAR, '期日が来月までのタスクを見せて').text)).toEqual([4, 5, 6]);
    expect(ids(say(NEAR, '明日までにやるタスクは？').text)).toEqual([4]);
    // 日として読めない物までは、読まない
    for (const line of ['会議までのタスクは？', 'いつまでのタスクは？', '完了までのタスクは？', '#5 までのタスクは？']) expect(coachTurn(NEAR, line, TODAY), line).toBeNull();
  });

  it('★ 「期日が近い」は、今日から 7 日以内 (返事で、その範囲を言う)。「3日以内」「1週間以内」も、今日から数える', () => {
    expect(say(NEAR, '期日が近いタスクは？').text).toBe(`期日が今日から 2026-12-31 まで (7 日以内) の未完了は 2 件です (今日は 2026-12-24)。\n${L4}\n${L5}`);
    for (const line of ['締め切りが近いタスクは？', '期限が迫っているタスクを見せて', 'もうすぐ期日のタスクは？', 'もうすぐ締め切りのタスクはある？']) expect(say(NEAR, line).text, line).toBe(say(NEAR, '期日が近いタスクは？').text);
    expect(say(NEAR, '3日以内が期日のタスクは？').text).toBe(`期日が今日から 2026-12-27 までの未完了は 1 件です (今日は 2026-12-24)。\n${L4}`);
    expect(ids(say(NEAR, '1週間以内のタスクは？').text)).toEqual([4, 5]);
    expect(ids(say(NEAR, '2週間以内に期日が来るタスクは？').text)).toEqual([4, 5, 6]);
    expect(ids(say(NEAR, '期日が1か月以内のタスクを見せて').text)).toEqual([4, 5, 6]);
  });

  it('★ 期日を過ぎた物: 範囲の中なら数を言い、範囲の外なら、ほかに在ると添える', () => {
    const day = '2026-12-28'; // 月曜。#4 (12-25) は、期日を過ぎている
    expect(say(NEAR, '今週が期日のタスクは？', day).text).toBe(`期日が 2026-12-28〜2027-01-03 の未完了は 1 件です (今日は 2026-12-28)。\n${L5}\nほかに、期日を過ぎた未完了が 1 件あります (「期日を過ぎたタスクは？」で見られます)。`);
    expect(say(NEAR, '今週までのタスクは？', day).text).toBe(`期日が 2027-01-03 までの未完了は 2 件です (今日は 2026-12-28)。うち 1 件は、期日を過ぎています。\n${L4}\n${L5}`);
    expect(say(NEAR, '今月が期日のタスクは？', day).text).toBe(`期日が 2026-12-01〜2026-12-31 の未完了は 2 件です (今日は 2026-12-28)。うち 1 件は、期日を過ぎています。\n${L4}\n${L5}`);
    expect(say(NEAR, '期日が近いタスクは？', day).text).toBe(`期日が今日から 2027-01-04 まで (7 日以内) の未完了は 1 件です (今日は 2026-12-28)。\n${L5}\nほかに、期日を過ぎた未完了が 1 件あります (「期日を過ぎたタスクは？」で見られます)。`);
    expect(say(NEAR, '1週間以内のタスクは？', day).text).toBe(`期日が今日から 2027-01-04 までの未完了は 1 件です (今日は 2026-12-28)。\n${L5}\nほかに、期日を過ぎた未完了が 1 件あります (「期日を過ぎたタスクは？」で見られます)。`);
    // 今日が期日の物は、過ぎていない
    expect(say(NEAR, '今日が期日のタスクは？', '2026-12-25').text).toBe(`期日が 2026-12-25 の未完了は 1 件です (今日は 2026-12-25)。\n${L4}`);
    expect(say(NEAR, '明日が期日のタスクは？', day).text).toBe('期日が 2026-12-29 の未完了は、ありません (今日は 2026-12-28)。その後でいちばん近い期日は、#5 「一番大きい費用を 3 つ書き出す」の 2026-12-30 です。\nほかに、期日を過ぎた未完了が 1 件あります (「期日を過ぎたタスクは？」で見られます)。');
  });

  it('★ 済んだタスクと習慣は並べない。多いときは 12 件までで、残りの数を言う', () => {
    // 並びは、期日の早い順 (計画の並びではない)
    expect(ids(say(talk(NEAR, ['#8 の期日を変える: 2026-12-26']), '今月が期日のタスクは？').text)).toEqual([4, 8, 5]);
    const done = talk(NEAR, ['#4 完了']);
    expect(ids(say(done, '今月が期日のタスクは？').text)).toEqual([5]);
    const habit = talk(NEAR, ['#5 毎日やる']);
    expect(ids(say(habit, '今月が期日のタスクは？').text)).toEqual([4]);
    expect(say(NEAR, '来年が期日のタスクは？').text.startsWith('期日が 2027-01-01〜2027-12-31 の未完了は 10 件です (今日は 2026-12-24)。\n' + L6)).toBe(true);
    const all = say(talk(PLAN, ['追加: 見積書のひな形を作る']), '来年が期日のタスクは？').text;
    expect(all.startsWith('期日が 2027-01-01〜2027-12-31 の未完了は 13 件です')).toBe(true);
    expect([ids(all).length, all.endsWith('\n…ほか 1 件 (「全体を見せて」で、ぜんぶ見られます)')]).toEqual([12, true]);
  });

  it('★ 計画の確認中も答える (確定しない。完了のボタンは出さない)', () => {
    const t = say(REVIEW, '2月が期日のタスクは？');
    expect(t.text.startsWith('期日が 2027-02-01〜2027-02-28 の未完了は 3 件です (今日は 2026-12-24)。')).toBe(true);
    expect([t.state.phase, kept(t.state), t.suggestions]).toEqual(['review', kept(REVIEW), ['進めて', '全体を見せて']]);
    expect(say(t.state, 'はい').state.phase).toBe('review');
  });

  it('問いの形でない話・番号の話・ほかの頼みは、読まない。前からの読みは、そのまま', () => {
    for (const line of ['今週が期日のタスク', '今週が期日のタスクを完了', '#4 は今週が期日？', '今週やるタスクは？', '今週が期日の請求書は？', '今週までの売上は？', '近いタスクは？', '田中さんの今週が期日のタスクは？', '#4 の3月10日までのタスクは？', '来週までのは？']) expect(coachTurn(NEAR, line, TODAY), line).toBeNull();
    expect(say(NEAR, '今週の予定').text.startsWith('今週の予定は、まだ決まっていません')).toBe(true);
    expect(say(NEAR, '期限はいつ？').text.startsWith('いまの期限は、2027-06-24 です。')).toBe(true);
    expect(say(NEAR, '何が残ってる？').text.startsWith('残りは 12 件です (期日の早い順)。')).toBe(true);
  });
});
