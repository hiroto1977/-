/**
 * ゴールコーチ: **残りの数字を尋ねる話** (「期限まであと何日？」「残りの作業時間は？」「間に合う？」「#4 の期日まであと何日？」) (2026-12-29)。
 *
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。「あと何件？」「進み具合を教えて」には、前から答える。
 *
 * - 計画から数えた数字だけを答える: 未完了の件数と見込みの合計・1 日に使える時間で割った日数・期限までの日数・いちばん近い期日。何も変えない。
 * - **間に合うかどうかは、決めない** (数字だけを言う)。
 * - 番号を 1 つ言った「あと何日」は、そのタスクの期日で答える (直す前は、期日を変えたい話として「いつにしますか？」と聞き返すことがあった)。
 * - 問いの形でない話 (「間に合う」「間に合わない」)・今日の日付の話・番号を言った「間に合う？」は、読まない。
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
/** #4 は 12-25・#5 は 12-30 が期日 (ほかは 2-8 より後)。 */
const NEAR = talk(PLAN, ['#4 の期日を変える: 2026-12-25', '#5 の期日を変える: 2026-12-30']);
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
const WORK = '未完了 12 件の見込みの合計は、350 分 (5 時間 50 分) です';
const PER_DAY = '1 日に使える時間 (60 分) で割ると、6 日分です。';
const END = '期限 (目標の日) の 2027-06-24 まで、あと 182 日です';
const NEAR4 = 'いちばん近い期日は、#4 「直近 3 か月の売上と費用を一覧にする」の 2026-12-25 です (あと 1 日)。';
const DAYS = `${END} (今日は 2026-12-24)。\n・${WORK}。\n・${PER_DAY}\n・${NEAR4}`;
const HOURS = `${WORK} (今日は 2026-12-24)。\n・${PER_DAY}\n・${END}。\n・${NEAR4}`;
const FIT = `間に合うかどうかは、コーチは決めません。数字だけ言います (今日は 2026-12-24)。\n・${WORK}。\n・${PER_DAY}\n・${END}。\n・${NEAR4}`;

describe('ゴールコーチ: 残りの数字を尋ねる話', () => {
  it('標本: 計画は 12 件・350 分・1 日 60 分・期限 2027-06-24。「あと何件？」には、前から答える', () => {
    const open = NEAR.nodes.filter((n) => n.kind === 'task' && !n.done);
    expect([open.length, open.reduce((s, n) => s + n.minutes, 0), NEAR.nodes.find((n) => n.kind === 'goal')?.due]).toEqual([12, 350, '2027-06-24']);
    expect(say(NEAR, 'あと何件？').text.startsWith('📊 今週の振り返り')).toBe(true);
  });

  it('★ 「期限まであと何日？」には、何も変えずに、期限までの日数と、残りの数字を答える', () => {
    const t = say(NEAR, '期限まであと何日？');
    expect(t.text).toBe(DAYS);
    expect([kept(t.state), t.state.dueFor, t.suggestions]).toEqual([kept(NEAR), undefined, ['今日の予定', '全体を見せて']]);
    for (const line of ['あと何日？', 'あと何日ある？', '残り何日ですか', '残り日数は？', '残りの日数を教えて', '目標まであと何日？', '締め切りまで何日ある？', '期限まで何日？', 'ゴールまであと何日くらい？', '期限まであと何日か教えてください', '「期限まであと何日？」']) {
      expect(say(NEAR, line).text, line).toBe(DAYS);
    }
  });

  it('★ 「残り何時間？」「合計で何時間かかる？」には、未完了の見込みの合計を答える (60 分からは、時間も添える)', () => {
    for (const line of ['残り何時間？', 'あと何分かかる？', '全部で何分？', '合計で何時間かかる？', '残りの作業時間は？', '残り時間は？', '残りの作業量を教えて', 'あとどのくらいかかりますか']) {
      expect(say(NEAR, line).text, line).toBe(HOURS);
    }
    // 60 分に満たない合計は、分だけ。割った日数は、切り上げ
    const few = talk(NEAR, [5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
    expect(say(few, '残り何時間？').text.startsWith('未完了 1 件の見込みの合計は、40 分 です (今日は 2026-12-24)。\n・1 日に使える時間 (60 分) で割ると、1 日分です。')).toBe(true);
    const two = talk(NEAR, [6, 8, 9, 10, 12, 13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
    expect(say(two, '残り何時間？').text.startsWith('未完了 2 件の見込みの合計は、60 分 (1 時間) です (今日は 2026-12-24)。\n・1 日に使える時間 (60 分) で割ると、1 日分です。')).toBe(true);
    // 使える時間を変えると、割った日数も変わる
    expect(say(talk(NEAR, ['使える時間を 90分に変える']), '残り何時間？').text).toContain('1 日に使える時間 (90 分) で割ると、4 日分です。');
  });

  it('★ 「間に合う？」には、間に合うかを決めずに、数字だけを答える', () => {
    for (const line of ['間に合う？', '間に合いそう？', '間に合いますか', 'このペースで終わる？', 'このままで間に合うかな', '期限に間に合う？', '期限までに終わりそうですか？', '達成できそう？', '終わる？']) {
      expect(say(NEAR, line).text, line).toBe(FIT);
    }
  });

  it('★ 期限・期日が今日のとき、過ぎたとき、ぜんぶ済んだときも、その通りに言う', () => {
    expect(say(NEAR, '期限まであと何日？', '2027-06-24').text.startsWith('期限 (目標の日) の 2027-06-24 は、今日です (今日は 2027-06-24)。')).toBe(true);
    const over = say(NEAR, '期限まであと何日？', '2027-06-27').text;
    expect(over.startsWith('期限 (目標の日) の 2027-06-24 を、3 日過ぎています (今日は 2027-06-27)。')).toBe(true);
    expect(over).toContain('の 2026-12-25 です (184 日過ぎています)。\n・期日を過ぎた未完了が 12 件あります (「期日を過ぎたタスクは？」で見られます)。');
    expect(say(NEAR, '間に合う？', '2026-12-25').text).toContain('の 2026-12-25 です (今日)。');
    expect(say(NEAR, '間に合う？', '2026-12-25').text).not.toContain('期日を過ぎた未完了');
    expect(say(NEAR, '間に合う？', '2026-12-26').text).toContain('の 2026-12-25 です (1 日過ぎています)。\n・期日を過ぎた未完了が 1 件あります');
    const all = talk(NEAR, [4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
    expect(say(all, '残り何時間？').text).toBe('未完了のタスクは、ありません (今日は 2026-12-24)。\n・期限 (目標の日) の 2027-06-24 まで、あと 182 日です。');
    expect(say(all, 'あと何日？').text).toBe(`${END} (今日は 2026-12-24)。\n・未完了のタスクは、ありません。`);
  });

  it('★ 習慣は、数に入れない (入れていないと断る)。期日の無いタスクは、いちばん近い期日にしない', () => {
    const habit = talk(NEAR, ['#4 毎日やる']);
    const t = say(habit, '残り何時間？').text;
    expect(t.startsWith('未完了 11 件の見込みの合計は、310 分 (5 時間 10 分) です')).toBe(true);
    expect(t).toContain(PER_DAY); // 310 ÷ 60 は 5.2。切り上げて 6 日分
    expect(t).toContain('いちばん近い期日は、#5 「一番大きい費用を 3 つ書き出す」の 2026-12-30 です (あと 6 日)。\n・習慣 1 件は、数に入れていません。');
    const noDue: CoachState = { ...NEAR, nodes: NEAR.nodes.map((n) => (n.id === 4 ? { ...n, due: null } : n)) };
    expect(say(noDue, '残り何時間？').text).toContain(`${WORK} (今日は 2026-12-24)。`);
    expect(say(noDue, '残り何時間？').text).toContain('いちばん近い期日は、#5 ');
  });

  it('★ 番号を 1 つ言った「あと何日」は、そのタスクの期日で答える', () => {
    const t = say(NEAR, '#4 の期日まであと何日？');
    expect(t.text).toBe('#4 「直近 3 か月の売上と費用を一覧にする」の期日 (2026-12-25) まで、あと 1 日です (今日は 2026-12-24)。');
    expect([kept(t.state), t.suggestions]).toEqual([kept(NEAR), ['#4 完了', '今日の予定', '全体を見せて']]);
    expect(say(t.state, '#4 完了').state.nodes.find((n) => n.id === 4)?.done).toBe(true);
    for (const line of ['#4 まであと何日？', '4番の締め切りまであと何日ある？', '#4 直近 3 か月の売上と費用を一覧にする の期日まであと何日？', '#4 のタスクは期日まで何日？', '#4 の期日まで何日？']) expect(say(NEAR, line).text, line).toBe(t.text);
    expect(say(NEAR, '#4 の期日まであと何日？', '2026-12-25').text).toBe('#4 「直近 3 か月の売上と費用を一覧にする」の期日 (2026-12-25) は、今日です (今日は 2026-12-25)。');
    expect(say(NEAR, '#4 の期日まであと何日？', '2026-12-27').text).toBe('#4 「直近 3 か月の売上と費用を一覧にする」の期日 (2026-12-25) を、2 日過ぎています (今日は 2026-12-27)。');
    const done = say(talk(NEAR, ['#4 完了']), '#4 の期日まであと何日？');
    expect([done.text, done.suggestions]).toEqual(['#4 「直近 3 か月の売上と費用を一覧にする」は、完了しています (期日は 2026-12-25)。', ['今日の予定', '全体を見せて']]);
    // 番号が 2 つ・計画に無い番号・タスクでない番号・習慣・番号を言った「間に合う？」「残り何時間？」は、ここでは読まない
    for (const line of ['#4 と #5 の期日まであと何日？', '#99 の期日まであと何日？', '#3 の期日まであと何日？', '#4 の残り何時間？']) expect(coachTurn(NEAR, line, TODAY), line).toBeNull();
    expect(coachTurn(talk(NEAR, ['#4 毎日やる']), '#4 の期日まであと何日？', TODAY)).toBeNull();
    expect(say(NEAR, '#4 は間に合う？').text.startsWith('まだ何も変えていません。\n#4 ')).toBe(true);
  });

  it('★ 計画の確認中も答える (確定しない)。期日を聞いたままのときは、聞いていた事を下ろす', () => {
    const t = say(REVIEW, '期限まであと何日？');
    expect(t.text.startsWith(`${END} (今日は 2026-12-24)。\n・${WORK}。`)).toBe(true);
    expect([t.state.phase, kept(t.state), t.suggestions]).toEqual(['review', kept(REVIEW), ['進めて', '全体を見せて']]);
    expect(say(t.state, 'はい').state.phase).toBe('review');
    const num = say(REVIEW, '#4 の期日まであと何日？');
    expect([num.text.startsWith('#4 「直近 3 か月の売上と費用を一覧にする」の期日 (2027-02-08) まで、あと 46 日です'), num.suggestions]).toEqual([true, ['進めて', '全体を見せて']]);
    expect(say(num.state, 'はい').state.phase).toBe('review');
    // 同じ期日が並ぶときは、番号の若い方
    expect(t.text).toContain('いちばん近い期日は、#4 ');
    const asking = talk(NEAR, ['#6 の期日を変えたい']);
    const answered = say(asking, '間に合う？');
    expect([asking.dueFor === undefined, answered.text, answered.state.dueFor, kept(answered.state)]).toEqual([false, FIT, undefined, kept(NEAR)]);
  });

  it('問いの形でない話・今日の日付の話・ほかの頼みは、読まない。前からの読みは、そのまま', () => {
    for (const line of ['間に合う', '間に合わない', '期限に間に合わないかも', '今日は何日？', '何日？', '今日中に終わる？', '会議に間に合う？', 'あと何日か延ばして', '残り時間を増やして', '田中さんは間に合う？', '終わる', '#4 の期日まで何日延ばせる？', '#4 の期日まであと3日']) {
      expect(coachTurn(NEAR, line, TODAY), line).toBeNull();
    }
    expect(say(NEAR, '期限はいつ？').text.startsWith('いまの期限は、2027-06-24 です。')).toBe(true);
    expect(say(NEAR, '使える時間は？').text.startsWith('いま 1 日に使える時間は、60 分です。')).toBe(true);
    expect(say(NEAR, 'あとどれくらい？').text.startsWith('📊 今週の振り返り')).toBe(true);
    expect(say(NEAR, '全体の作業量を教えて').text.startsWith('🌱 ')).toBe(true);
    expect(say(NEAR, '#4 を期日まで延ばして').text).toContain('の期日 (いまは 2026-12-25) をいつにしますか？');
  });
});
