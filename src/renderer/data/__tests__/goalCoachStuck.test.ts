/**
 * ゴールコーチ: **進まない・途中だという話** (「#4 が進まない」「#4 で詰まってる」「#4 は難しい」「#4 やってる」「進まない」) (2026-12-29)。
 *
 * 直す前は、「#4 できなかった」と言えば原因を聞いて割れるのに、いま困っていると言う話にはコーチが応えなかった (計画を知らない係へ回っていた)。
 *
 * - 進まない物は、「できなかった」と同じ原因を聞く。答えるまで、計画は変えない (「大きすぎる」と言っていても、割るのは答えてから)。割らない道 (日を延ばす・計画から外す) も添える。
 * - 途中の物は、いまの様子 (未完了) と、終わったときの言い方を答える。完了にはしない。
 * - 番号が無ければ、変えずに番号を聞く。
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
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null]);
const minutes = (id: number, m: number): CoachState => ({ ...PLAN, nodes: PLAN.nodes.map((n) => (n.id === id ? { ...n, minutes: m } : n)) });
const T4 = '#4 「直近 3 か月の売上と費用を一覧にする」';
const ASK = `${T4}(40分) がうまく進んでいないのですね。\n原因はどれに近いですか？ 番号か言葉で教えてください。(やめるときは「キャンセル」)\n1. 大きすぎた\n2. 時間が取れなかった\n3. 何から始めるか分からなかった\n割らないなら、日を延ばす「#4 の期日を延ばす: 1週間」・計画から外す「#4 を計画から外す」とも話せます。`;
const CHIPS = ['大きすぎた', '時間が取れなかった', '何から始めるか分からなかった', 'キャンセル'];

describe('ゴールコーチ: 進まないと言う話', () => {
  it('★ 「#4 が進まない」には、原因を聞く (計画は変えない)。言い方が違っても同じ', () => {
    const t = say(PLAN, '#4 が進まない');
    expect([t.text, t.suggestions, kept(t.state), t.state.splitFor]).toEqual([ASK, CHIPS, kept(PLAN), 4]);
    for (const line of [
      '#4 が進みません', '#4 がなかなか進まない', '#4 が全然進んでない', '#4 は進められない', '4番のタスクが進まないです', '#4 に手が付かない', '#4 に手がつきません', '#4 に手を付けられない', '#4 の手が止まってる', '#4 の手が止まった', '#4 で詰まってる', '#4 でつまってます', '#4 で詰まった', '#4 で行き詰まった', '#4 で行き詰まっています',
      '#4 で困ってる', '#4 で困った', '#4 は難しい', '#4 が難しすぎる', '#4 はむずかしいです', '#4 が難しくて進まない', '#4 が大変', '#4 は大変そう', '#4 が重い', '#4 がきつい', '#4 がしんどい', '#4 が大きすぎる', '#4 は時間がかかりそう', '#4 は時間がかかりすぎる', '#4 が分からない', '#4 がよくわからないんだけど', '#4 のやり方が分からない', '#4 は何から始めればいいか分からない', '#4 はどうすればいいか分からない',
      '#4 をやる気が出ない', '#4 やりたくない', '#4 がめんどくさい', '#4 は面倒…', '「#4 が進まない」', '#4 が進まない (泣)',
    ]) expect(say(PLAN, line).text, line).toBe(ASK);
  });

  it('★ 答えると割れる。「キャンセル」なら割らない。添えた 2 つの言い方も、そのまま話すと効く', () => {
    const t = say(PLAN, '#4 が進まない').state;
    expect(say(t, '大きすぎた').text.startsWith(`原因は「大きすぎた」ですね。${T4}(40分) を 3 つに割りました`)).toBe(true);
    expect(say(t, '3').text).toContain('最初の一歩');
    const no = say(t, 'キャンセル');
    expect([no.text, kept(no.state), no.state.splitFor]).toEqual(['割るのをやめました。タスクはそのままです。', kept(PLAN), undefined]);
    expect(say(t, '#4 の期日を延ばす: 1週間').state.nodes.find((n) => n.id === 4)?.due).toBe('2027-02-15');
    expect(say(t, '#4 を計画から外す').state.nodes.some((n) => n.id === 4)).toBe(false);
    // 「できなかった」には、前からの問いのまま (割らない道は足さない)
    const old = say(PLAN, '#4 できなかった').text;
    expect([old.startsWith(`${T4}(40分) がうまく進まなかったのですね。`), old.includes('割らないなら')]).toEqual([true, false]);
  });

  it('★ 割れない物 (無い番号・済んだ物・習慣・短い物) には、変えずに訳を言う', () => {
    for (const [s, line, want] of [
      [PLAN, '#99 が進まない', '#99 というタスクは見当たりません。'],
      [talk(PLAN, ['#4 完了']), '#4 が進まない', '#4 はすでに完了しています。'],
      [talk(PLAN, ['#5 毎日やる']), '#5 が進まない', '#5 は習慣なので割りません。続かないなら、「#5 習慣をやめる」'],
      [minutes(4, 9), '#4 が進まない', `${T4}は 9 分で、これ以上は割れません`],
    ] as const) {
      const t = say(s, line);
      expect([t.text.startsWith(want), kept(t.state), t.state.splitFor], line).toEqual([true, kept(s), undefined]);
    }
  });

  it('★ 番号が無ければ、変えずに番号を聞く (並べた言い方は、そのまま話すと原因を聞く)', () => {
    const t = say(PLAN, '進まない');
    expect([t.text, kept(t.state), t.suggestions]).toEqual([
      'まだ何も変えていません。どのタスクが進んでいませんか？ 番号を付けて話すと、原因を聞いて、小さく割ります。\n・「#4 が進まない」: 直近 3 か月の売上と費用を一覧にする (40分)\n・「#5 が進まない」: 一番大きい費用を 3 つ書き出す (20分)\n・「#6 が進まない」: 数字が合わない所を洗い出す (30分)',
      kept(PLAN),
      ['#4 が進まない', '#5 が進まない', '#6 が進まない', '全体を見せて'],
    ]);
    for (const line of ['全然進まない', 'タスクが進まない', '作業が進みません', '計画がなかなか進まないです', '何も進まない', '手が付かない', '何も手につかない', '手が止まってる', '詰まってる', '行き詰まった']) expect(say(PLAN, line).text, line).toBe(t.text);
    expect(say(t.state, '#5 が進まない').state.splitFor).toBe(5);
    // 習慣は割れないので、挙げない
    expect(say(talk(PLAN, ['#5 毎日やる']), '進まない').suggestions).toEqual(['#4 が進まない', '#6 が進まない', '#8 が進まない', '全体を見せて']);
    const all = talk(PLAN, [4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
    expect(say(all, '進まない').text).toContain('小さく割れる未完了のタスクはありません');
  });
});

describe('ゴールコーチ: 始めた・途中と言う話', () => {
  it('★ 「#4 やってる」「#4 を始めた」には、いまの様子と、終わったときの言い方を答える (完了にしない)', () => {
    const t = say(PLAN, '#4 やってる');
    expect([t.text, t.suggestions, kept(t.state), t.state.splitFor]).toEqual([`まだ何も変えていません。\n${T4}は、いま未完了です。終わったら「#4 完了」、進まないときは「#4 できなかった」と話してください。`, ['#4 完了', '#4 できなかった', '今日の予定'], kept(PLAN), undefined]);
    for (const line of ['#4 をやっています', '#4 いまやってるところ', '#4 をやり始めた', '#4 を始めた', '#4 はじめました', '#4 に取り掛かった', '#4 に取りかかっています', '#4 に着手した', '#4 着手済み', '#4 を開始しました', '#4 作業中', '#4 は進行中', '#4 は途中', '#4 途中です', '#4 途中まで進んだ', '#4 は進んでる', '#4 は順調に進んでます', '#4 を進めてる', '#4 が少し進んだ', '#4 もう少し', '#4 はあと少しです', '#4 もうすぐ']) expect([say(PLAN, line).text, kept(say(PLAN, line).state)], line).toEqual([t.text, kept(PLAN)]);
    expect(say(talk(PLAN, ['#5 毎日やる']), '#5 やってる').text).toContain('いま未完了・毎日の習慣です。');
    expect(say(talk(PLAN, ['#4 完了']), '#4 やってる').text).toContain('いま完了です。まだ終わっていないなら「#4 取り消し」');
    expect(say(PLAN, '#99 やってる').text.startsWith('#99 というタスクは見当たりません。')).toBe(true);
  });

  it('★ 「着手済み」「開始済み」は、完了ではない (直す前は、完了にしていた)', () => {
    for (const line of ['#4 着手済み', '#4 は着手済みです', '#4 は開始済み', '#4 着手完了']) expect([say(PLAN, line).text.includes('いま未完了です'), kept(say(PLAN, line).state)], line).toEqual([true, kept(PLAN)]);
    const both = say(PLAN, '#4 は着手済み、#5 は完了').state.nodes;
    expect([both.find((n) => n.id === 4)?.done, both.find((n) => n.id === 5)?.done]).toEqual([false, true]);
    expect(say(PLAN, '#4 済み').state.nodes.find((n) => n.id === 4)?.done).toBe(true);
  });

  it('計画の確認中は、前からの確認の案内のまま。否定・ほかの物の話・ほかの頼みが続く話は、読まない', () => {
    for (const line of ['#4 が進まない', '#4 やってる', '進まない']) expect([say(REVIEW, line).text.includes('進めて'), kept(say(REVIEW, line).state)], line).toEqual([true, kept(REVIEW)]);
    for (const line of ['#4 は難しくない', '#4 が進まないので田中さんに頼む', '#4 と #5 が進まない', '#4 が分からないから教えて', '#4 で困ったら言って', '#4 やってる？', '資料が進まない', '話が進まない', '難しい', '分からない', '途中です', 'やってる', '会議が進んでる', '#4 の資料が重い', '電車が止まってる']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });
});
