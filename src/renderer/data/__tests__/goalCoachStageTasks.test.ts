/**
 * ゴールコーチ: **段階の中のタスクと、優先度の低い物を尋ねる話** (「今の段階のタスクは？」「2番目の段階で何をやる？」「優先度が低いタスクは？」) (2026-12-29)。
 *
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。「優先度を下げたタスクは？」には、優先度を変える頼みとして番号を聞き返していた。
 *
 * - 段階の中のタスクは、済んだ物・習慣も、計画の順に並べる。未完了・完了・習慣の数を言う。
 * - 「次の段階」は、いまの段階の次。「次のマイルストーン」は、これから着く、いまの段階の目印のこと。
 * - 優先度の低い物は、優先度を下げてある物だけを言う。後回しにできるかは、決めない。
 * - 何も変えない。段階の数にない番号には、無いと答える。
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
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
const TAIL = ['今日の予定', '全体を見せて'];
const T4 = '#4 直近 3 か月の売上と費用を一覧にする (40分・〜2027-02-08)';
const FIRST = `1 番目の段階「現状の数字をつかむ」(〜2027-02-08) は、いまの段階です。未完了 3 件・完了 0 件 (今日は 2026-12-24)。\n☐ ${T4}\n☐ #5 一番大きい費用を 3 つ書き出す (20分・〜2027-02-08)\n☐ #6 数字が合わない所を洗い出す (30分・〜2027-02-08)`;
const SECOND = '2 番目の段階「効く施策を 1 つに絞る」(〜2027-03-25) です。未完了 3 件・完了 0 件 (今日は 2026-12-24)。\n☐ #8 打ち手の候補を 5 つ書く (30分・〜2027-03-25)\n☐ #9 ';
const IDS = [4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18];

describe('ゴールコーチ: 段階の中のタスクを尋ねる話', () => {
  it('★ 「今の段階のタスクは？」「最初の段階で何をやる？」には、何も変えずに、その段階のタスクを並べる', () => {
    const t = say(PLAN, '今の段階のタスクは？');
    expect([t.text, kept(t.state), t.state.dueFor, t.suggestions]).toEqual([FIRST, kept(PLAN), undefined, TAIL]);
    for (const line of ['最初の段階のタスクは？', 'いまの段階のタスクを見せて', '現在のフェーズのタスクは？', '1番目の段階のタスクは？', '第1段階のタスクを教えて', '一つ目の段階のタスクは？', '次のマイルストーンのタスクは？', '今の段階で何が残ってる？', '今の段階で何をやるの？', '最初の段階には何がある？', '今の段階で残っているタスクは？', '今の段階でやることは？', '「今の段階のタスクは？」']) {
      expect(say(PLAN, line).text, line).toBe(FIRST);
    }
  });

  it('★ 順番で言った段階・「次の段階」・「最後の段階」のタスクを並べる。無い段階には、無いと答える', () => {
    for (const line of ['次の段階のタスクは？', 'つぎのフェーズのタスクは？', '次の計画の段階のタスクは？', '2番目の段階のタスクは？', '二番目の段階のタスクは？', '第2段階で何をやる？', '第二の段階のタスクは？']) expect(say(PLAN, line).text.startsWith(SECOND), line).toBe(true);
    expect(say(PLAN, '3つ目の段階のタスクは？').text.startsWith('3 番目の段階「実行して測る」(〜2027-05-10) です。')).toBe(true);
    expect(say(PLAN, '最後の段階のタスクは？').text.startsWith('4 番目の段階「振り返って次の一手を決める」(〜2027-06-24) です。')).toBe(true);
    for (const line of ['5番目の段階のタスクは？', '九番目の段階のタスクは？']) expect(say(PLAN, line).text, line).toBe('その段階は、ありません (段階は 4 つ・今日は 2026-12-24)。');
    const noDue: CoachState = { ...PLAN, nodes: PLAN.nodes.map((n) => (n.kind === 'milestone' ? { ...n, due: null } : n)) };
    expect(say(noDue, '今の段階のタスクは？').text).toContain('「現状の数字をつかむ」(〜期日なし) は、');
  });

  it('★ 済んだ物には ☑ を付け、習慣も並べて数を言う。いまの段階は、未完了のタスクが残る、いちばん早い段階', () => {
    const some = say(talk(PLAN, ['#4 完了', '#5 毎日やる']), '今の段階のタスクは？').text;
    expect(some).toBe(`1 番目の段階「現状の数字をつかむ」(〜2027-02-08) は、いまの段階です。未完了 1 件・完了 1 件・習慣 1 件 (今日は 2026-12-24)。\n☑ ${T4}\n☐ #5 一番大きい費用を 3 つ書き出す (20分・🔁毎日)\n☐ #6 数字が合わない所を洗い出す (30分・〜2027-02-08)`);
    // 習慣だけが残る段階は、いまの段階に数えない
    const second = talk(PLAN, ['#4 完了', '#6 完了', '#5 毎日やる']);
    expect(say(second, '今の段階のタスクは？').text.startsWith('2 番目の段階「効く施策を 1 つに絞る」(〜2027-03-25) は、いまの段階です。未完了 3 件')).toBe(true);
    expect(say(second, '次の段階のタスクは？').text.startsWith('3 番目の段階「実行して測る」')).toBe(true);
    const last = talk(PLAN, IDS.slice(0, 9).map((id) => `#${id} 完了`));
    expect(say(last, '次の段階のタスクは？').text).toBe('いまの段階「振り返って次の一手を決める」が、最後の段階です (段階は 4 つ・今日は 2026-12-24)。');
    const all = talk(PLAN, IDS.map((id) => `#${id} 完了`));
    for (const line of ['今の段階のタスクは？', '次の段階のタスクは？']) expect(say(all, line).text, line).toBe('未完了のタスクが残る段階は、ありません (段階は 4 つ・今日は 2026-12-24)。');
    expect(say(all, '最初の段階のタスクは？').text.startsWith('1 番目の段階「現状の数字をつかむ」(〜2027-02-08) です。未完了 0 件・完了 3 件 ')).toBe(true);
  });

  it('★ 12 件までは、ぜんぶ並べる。超えた分は、件数を言う', () => {
    const base = PLAN.nodes.find((n) => n.id === 4);
    if (base === undefined) throw new Error('#4 が無い');
    const grown = (n: number): CoachState => ({ ...PLAN, nodes: [...PLAN.nodes, ...Array.from({ length: n }, (_, i) => ({ ...base, id: 100 + i, title: `足した物 ${i}` }))] });
    const [full, over] = [say(grown(9), '今の段階のタスクは？').text, say(grown(10), '今の段階のタスクは？').text];
    expect([(full.match(/☐ #/gu) ?? []).length, full.includes('…ほか')]).toEqual([12, false]);
    expect([(over.match(/☐ #/gu) ?? []).length, over.endsWith('\n…ほか 1 件 (「全体を見せて」で、ぜんぶ見られます)')]).toEqual([12, true]);
  });

  it('★ 「次の段階は？」は、いまの段階の次を言う。「次のマイルストーンは？」は、前からの読みのまま', () => {
    expect(say(PLAN, '次の段階はどれ？').text).toBe('いまの段階の次は、「効く施策を 1 つに絞る」です。期日は 2027-03-25 (あと 91 日)、タスク 3 件のうち 0 件が完了しています (今日は 2026-12-24)。');
    expect(say(PLAN, '次のマイルストーンは？').text.startsWith('いまの段階は、「現状の数字をつかむ」です。')).toBe(true);
    expect(say(talk(PLAN, IDS.slice(0, 9).map((id) => `#${id} 完了`)), '次の段階は？').text).toBe('いまの段階「振り返って次の一手を決める」が、最後の段階です (今日は 2026-12-24)。');
    expect(say(talk(PLAN, IDS.map((id) => `#${id} 完了`)), '次の段階は？').text).toBe('未完了のタスクが残る段階は、ありません (今日は 2026-12-24)。');
  });

  it('★ 計画の確認中も答える (確定しない)。期日を聞いたままのときは、聞いていた事を下ろす', () => {
    const t = say(REVIEW, '今の段階のタスクは？');
    expect([t.text, t.state.phase, kept(t.state), t.suggestions]).toEqual([FIRST, 'review', kept(REVIEW), ['進めて', '全体を見せて']]);
    expect(say(t.state, 'はい').state.phase).toBe('review');
    const asking = talk(PLAN, ['#6 の期日を変えたい']);
    const answered = say(asking, '今の段階のタスクは？');
    expect([asking.dueFor === undefined, answered.state.dueFor, kept(answered.state)]).toEqual([false, undefined, kept(PLAN)]);
  });

  it('問いの形でない話・変える頼み・ほかの物の話は、読まない', () => {
    for (const line of ['今の段階のタスク', '4段階のタスクは？', '田中さんの今の段階のタスクは？', '今の段階の売上は？', '最初の段階のタスクを増やして', '今の段階のタスクは？と聞かれた', '今の段階で何が残ってるか忘れた', '最初のタスクは何番目の段階？']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });
});

describe('ゴールコーチ: 優先度の低い物・上げた物・下げた物を尋ねる話', () => {
  const low = talk(PLAN, ['#6 の優先度を下げて', '#9 の優先度を下げて', '#9 の優先度を下げて', '#5 の優先度を上げて']);
  const LOW = ['優先度を下げてある未完了は 2 件です (優先度の低い順・今日は 2026-12-24)。\n☐ #9 ', '\n☐ #6 '] as const;

  it('★ 優先度を下げてある物を、低い順に並べる。後回しにできるかは、決めない', () => {
    const t = say(low, '優先度が低いタスクは？');
    expect([t.text.startsWith(LOW[0]), t.text.includes(LOW[1]), t.text.includes('#5 '), kept(t.state), t.suggestions]).toEqual([true, true, false, kept(low), ['#9 完了', ...TAIL]]);
    for (const line of ['優先度の低いタスクを見せて', '一番優先度が低いタスクは？', '優先度が低いのはどれ？', '優先度が低い順に見せて', '優先度を下げたタスクは？', '優先度を下げてあるタスクは？', '優先度を下げているタスクを見せて', '「優先度を下げたタスクは？」']) expect(say(low, line).text, line).toBe(t.text);
    for (const line of ['後回しにできるタスクは？', '後回しでいいタスクは？', 'あとまわしにしてもいいタスクはある？', '急がないタスクは？', '急ぎではないタスクは？', '急ぎじゃないタスクは？']) expect(say(low, line).text, line).toBe(`どれを後回しにできるかは、コーチは決めません。${t.text}`);
    // 同じ優先度の中は、期日の早い順
    expect(say(talk(PLAN, ['#8 の優先度を下げて', '#4 の優先度を下げて']), '優先度が低いタスクは？').text).toMatch(/☐ #4 [^\n]*\n☐ #8 /u);
  });

  it('★ 無ければ、下げる言い方を文で言う (ボタンにはしない)。「優先度を上げたタスクは？」は、上げてある物', () => {
    const t = say(PLAN, '優先度を下げたタスクは？');
    expect([t.text, t.suggestions]).toEqual(['優先度を下げてある未完了は、ありません (今日は 2026-12-24)。下げるなら、「#4 の優先度を下げて」のように話してください (番号は例です)。', TAIL]);
    expect(say(PLAN, '#4 の優先度を下げて').state.nodes.find((n) => n.id === 4)?.priority).toBe(-1);
    for (const line of ['優先度を上げたタスクは？', '優先度を上げてあるタスクは？']) expect(say(low, line).text.startsWith('優先度を上げてある未完了は 1 件です (優先度の高い順・今日は 2026-12-24)。\n☐ #5 '), line).toBe(true);
    expect(say(PLAN, '優先度を上げたタスクは？').text).toContain('上げるなら、「#4 の優先度を上げて」のように');
    expect(say(PLAN, 'すぐ終わるタスクは？').text).not.toContain('下げるなら');
  });

  it('頼みは、前からの読みのまま (番号を聞き返す)', () => {
    expect(say(PLAN, '優先度を下げて').text.startsWith('番号を付けて教えてください。例: 「#4 優先度を下げて」')).toBe(true);
    expect(say(PLAN, '優先度を上げて').text.startsWith('番号を付けて教えてください。例: 「#4 優先度を上げて」')).toBe(true);
    for (const line of ['後回しにして', '急がない', '後回しにできる会議は？', '田中さんの優先度が低いタスクは？']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });
});
