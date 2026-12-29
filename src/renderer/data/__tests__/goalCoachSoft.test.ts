/**
 * ゴールコーチ: **後で・急ぎ・要るか・どちらが先かという話** (「#4 は後で」「#4 来週でいい」「#4 は急ぎ」「#4 って必要？」「#4 と #5 どっちが先？」「#5 の後に #4」) (2026-12-29)。
 *
 * 直す前は、コーチが応えないか (計画を知らない係へ回っていた)、「#4 来週でいい」「#5 の後に #4」に「新しい期日を日付として読めませんでした」と、読み違えた断りを返していた。
 *
 * - 何も変えずに、その事の言い方を答える (そのまま話すと効く物だけ)。大事かどうか・要るかどうかは、コーチは決めない。
 * - 週や月へ回す話には、選べる日を出す (「#4 は来週に」と同じ)。
 * - どちらが先かには、いまの並びで答える。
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
const DONE = talk(PLAN, ['#4 完了']);
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
const same = (lines: readonly string[], text: string, state = PLAN): void => {
  for (const line of lines) expect([say(state, line).text, kept(say(state, line).state)], line).toEqual([text, kept(state)]);
};
const ways = (text: string): readonly string[] => [...text.matchAll(/^・.*: 「(.+)」$/gmu)].map((m) => String(m[1]));
const T4 = '#4 「直近 3 か月の売上と費用を一覧にする」';
const T5 = '#5 「一番大きい費用を 3 つ書き出す」';
const HEAD = `まだ何も変えていません。${T4}は、こう話すと、できます。\n`;

describe('ゴールコーチ: 後で・急ぎ・要るかという話', () => {
  it('★ 「#4 は後で」「#4 はまた今度」には、後ろに並べる・今日だけ外す・延ばす言い方を並べる', () => {
    const text = `${HEAD}・後ろに並べる: 「#4 優先度を下げて」\n・今日だけ外す: 「今日は #4 をやらない」\n・期日を延ばす: 「#4 の期日を延ばす: 1週間」`;
    same(['#4 は後で', '#4 後でやる', '#4 はあとでやります', '4番のタスクは後でやりたい', '#4 はまた今度', '#4 は今度でいい', '#4 は今度やる', '#4 はそのうち', '#4 はいつでもいい', '#4 は急がない', '#4 は急ぎじゃない', '#4 は急ぎません', '#4 は大事じゃない', '#4 は重要ではないです', '「#4 は後で」'], text);
    for (const line of ways(text)) expect(kept(say(PLAN, line).state), line).not.toBe(kept(PLAN));
    // 日を聞いている途中でも、日の話として断らない
    expect(say(talk(PLAN, ['#4 の期日を変えたい']), '#4 は後で').text).toBe(text);
    // 下がりきった物には、下げる言い方を出さない
    expect(say(talk(PLAN, ['#4 優先度を下げて', '#4 優先度を下げて', '#4 優先度を下げて']), '#4 は後で').text).not.toContain('優先度を下げて');
  });

  it('★ 「#4 は急ぎ」「#4 が一番大事」には、先に並べる・早める言い方を並べる', () => {
    const text = `${HEAD}・先に並べる: 「#4 優先度を上げて」\n・期日を早める: 「#4 を1週間早めて」`;
    same(['#4 は急ぎ', '#4 は急ぎです', '#4 を急ぎたい', '#4 は急いでる', '#4 が一番大事', '#4 はとても重要', '#4 は大切なタスク', '#4 は大事なの'], text);
    for (const line of ways(text)) expect(kept(say(PLAN, line).state), line).not.toBe(kept(PLAN));
  });

  it('★ 「#4 って必要？」「#4 はもういい」には、決めずに、終わった・やらない・今日だけ外す言い方を並べる', () => {
    const text = `まだ何も変えていません。${T4}が要るかどうかは、コーチは決められません (段階「現状の数字をつかむ」のタスクです)。\n・終わったなら: 「#4 完了」\n・やらないなら: 「#4 を計画から外す」\n・今日だけ外すなら: 「今日は #4 をやらない」`;
    same(['#4 って必要？', '#4 は必要ですか？', '#4 は本当に必要？', '#4 って要る？', '#4 はいる？', '#4 はもういい', '#4 はもう十分です'], text);
    for (const line of ways(text)) expect(kept(say(PLAN, line).state), line).not.toBe(kept(PLAN));
    // 前からの読み: 要らないと言い切れば、外すかを確かめる
    expect(say(PLAN, '#4 は必要ない').text).toContain('計画から外しますか？');
  });

  it('★ 済んだ物・無い番号には、訳を言う', () => {
    for (const line of ['#4 は後で', '#4 は急ぎ', '#4 って必要？']) {
      same([line], `まだ何も変えていません。${T4}は、もう済んでいます。`, DONE);
      expect(say(PLAN, line.replace('#4', '#99')).text.startsWith('#99 というタスクは見当たりません。'), line).toBe(true);
    }
  });

  it('★ 「#4 来週でいい」には、「#4 は来週に」と同じに、選べる日を出す', () => {
    for (const [w, lines] of [['来週', ['#4 来週でいい', '#4 は来週でもいい？', '#4 は来週やる', '#4 は来週にする', '#4 を来週へ回したい', '#4 は来週に延ばす', '#4 は来週にしようかな', '4番は来週でも大丈夫？']], ['来月', ['#4 は来月やる', '#4 来月でもいいですか']], ['再来週', ['#4 は再来週でいい']]] as const) {
      const t = say(PLAN, `#4 は${w}に`);
      expect(t.text).toContain('どの日にしますか？');
      same(lines, t.text);
      expect(say(PLAN, String(lines[0])).suggestions).toEqual(t.suggestions);
    }
    same(['#4 は明日でもいい？', '#4 はあしたでもいい？'], say(PLAN, '#4 は明日やる').text);
    expect(say(PLAN, '#4 は明日やる').text).toContain('期日は、まだ変えていません');
  });

  it('★ 「#4 と #5 どっちが先？」には、いまの並びで答える。「#5 の後に #4」は、「#5 を #4 の前に」と同じ', () => {
    const text = (a: string, b: string, x: number, y: number): string => `いまの並びでは、${a}が先です (優先度の高い順・同じなら期日の早い順)。何も変えていません。\n${b}を先にするなら「#${x} より #${y} を先に」と話すと、言い方を出します。`;
    same(['#4 と #5 はどっちが先？', '#4 と #5 どっちを先にやる？', '#5 と #4 はどちらを優先すべき？', '#4、#5 のどっちからやればいい？', '#4 と #5 どっちが大事？'], text(T4, T5, 4, 5));
    expect(say(PLAN, say(PLAN, '#4 と #5 はどっちが先？').suggestions[0] as string).text).toContain('「#5 優先度を上げて」');
    same(['#4 と #5 はどっちが先？'], text(T5, T4, 5, 4), talk(PLAN, ['#5 優先度を上げて']));
    expect(say(DONE, '#4 と #5 はどっちが先？').text).toContain('もう済んでいるので');
    same(['#5 の後に #4', '#5 の次に #4 をやる', '#5 が終わったら #4', '#5 終わったら #4 をやりたい'], say(PLAN, '#5 を #4 の前に').text);
    expect(say(PLAN, '#4 の後に #5').text).toContain('いまも');
  });

  it('★ 「どれを先にやるべき？」には、今日の予定を見せる。「#4 これからやる」は、いまの様子を答える', () => {
    same(['どれを先にやるべき？', 'どれからやればいい？', 'まずどれをやったらいい？', '何を先にやればいい？'], say(PLAN, '何から始めればいい？').text);
    same(['#4 これからやる', '#4 はいまからやる'], say(PLAN, '#4 やってる').text);
  });

  it('計画の確認中・ほかの物の話・ほかの頼みが続く話は、前からの読みのまま', () => {
    for (const line of ['#4 は後で', '#4 って必要？', '#4 は急ぎ']) expect([say(REVIEW, line).text.includes('こう話すと'), kept(say(REVIEW, line).state)], line).toEqual([false, kept(REVIEW)]);
    expect(say(PLAN, '#4 は後回しでいい').text).toContain('優先度を下げました');
    expect(say(PLAN, '#4 は明日でいい').state.nodes.find((n) => n.id === 4)?.due).toBe('2026-12-25');
    for (const line of ['#4 は必要', '#4 は後で田中さんに送る', '#4 が必要な理由は？', '#4 は急ぎの仕事の後で', '#4 と #5 と #6 どれが先？', '#4 は田中さんに頼む', '#4 は誰がやる？', '会議は後で', '#4 はもういいねと言われた', 'どれが安い？', '資料は来週でいい']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null || (t.state !== null && kept(t.state) === kept(PLAN) && !/こう話すと、できます。|要るかどうかは|いまの並びでは|どの日にしますか/u.test(t.text)), line).toBe(true);
    }
  });
});
