/**
 * ゴールコーチ: **割る頼みと、計画を変えたい話** (「#4 を分けて」「#4 を2つに分けて」「もっと細かくして」「タスクを増やしたい」「計画を変えたい」) (2026-12-29)。
 *
 * 直す前は、割るには「#4 できなかった」と言って原因を答える道しか無く、頼みにはコーチが応えなかった。「…したい」と言うだけの話も、同じ (計画を知らない係へ回っていた)。
 *
 * - 番号を言った頼みは、その場で割る (合計の時間は変えない・「元に戻して」で戻せる)。数を言えば、その数に割る。割れない数・割れない物には、変えずに訳を言う。
 * - 番号が無ければ、変えずに番号を聞く。「小さくして」は、割るのか時間を短くするのかが決まらないので、聞き返す。
 * - 「計画を変えたい」「タスクを増やしたい」には、何も変えずに、その事の言い方を答える (「…するには？」と同じ)。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';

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
const node = (s: CoachState, id: number): GoalNode | undefined => s.nodes.find((n) => n.id === id);
/** 割った後の、題に「直近 3 か月」を含む物の分。 */
const parts = (s: CoachState): readonly number[] => s.nodes.filter((n) => n.title.startsWith('直近 3 か月の売上と費用を一覧にする（')).map((n) => n.minutes);
const T4 = '#4 「直近 3 か月の売上と費用を一覧にする」(40分)';
const minutes = (id: number, m: number): CoachState => ({ ...PLAN, nodes: PLAN.nodes.map((n) => (n.id === id ? { ...n, minutes: m } : n)) });

describe('ゴールコーチ: 割る頼み', () => {
  it('★ 「#4 を分けて」は、その場で割る (合計は変えない・原因は言わない)。「元に戻して」で戻せる', () => {
    const t = say(PLAN, '#4 を分けて');
    expect(t.text).toBe(`${T4} を 3 つに割りました (合計 40分は変わりません)。\n☐ #4 直近 3 か月の売上と費用を一覧にする（1/3） (14分)\n☐ #19 直近 3 か月の売上と費用を一覧にする（2/3） (13分)\n☐ #20 直近 3 か月の売上と費用を一覧にする（3/3） (13分)\n\n1 つが小さくなったので、今日は最初の 1 つだけやってみてください。`);
    expect([parts(t.state), node(t.state, 19)?.due, t.suggestions]).toEqual([[14, 13, 13], '2027-02-08', ['今日の予定', '全体を見せて']]);
    expect(say(t.state, '元に戻して').state.nodes).toEqual(PLAN.nodes);
    for (const line of ['#4 を割って', '#4 を分割して', '#4 を細かくして', '#4 をもっと細かくして', '#4 をもう少し細かくして', '#4 をもっと小さく分けて', '4番のタスクを細かくしたいです', '#4 を小さく分けて', '#4 を小分けにして', '#4 を分けてください', '#4 分けて', '#4 を分けたい', '#4 を分けて欲しい', '「#4 を分けて」']) expect(say(PLAN, line).text, line).toBe(t.text);
    // 「できなかった」から割る道は、前からの言い方のまま (原因を言う)
    expect(say(talk(PLAN, ['#4 できなかった']), '大きすぎた').text.startsWith(`原因は「大きすぎた」ですね。${T4} を 3 つに割りました`)).toBe(true);
  });

  it('★ 数を言えば、その数に割る。割れない数には、変えずに、割れる数を言う', () => {
    for (const line of ['#4 を2つに分けて', '#4 を二つに分けて', '#4 を2個に分割して', '#4 を2分割して', '#4 を二等分して', '#4 を2つに小さく分けて']) {
      const t = say(PLAN, line);
      expect([t.text.startsWith(`${T4} を 2 つに割りました`), parts(t.state)], line).toEqual([true, [20, 20]]);
    }
    expect(parts(say(PLAN, '#4 を3つに分けて').state)).toEqual([14, 13, 13]);
    for (const line of ['#4 を4つに分けて', '#4 を1つに分けて', '#4 を十個に分けて', '#4 を12個に分けて']) {
      const t = say(PLAN, line);
      expect([t.text, kept(t.state), t.suggestions], line).toEqual([`まだ何も変えていません。${T4} は、2 つから 3 つまでに割れます (1 つは 5 分以上・3 つまで)。`, kept(PLAN), ['#4 を3つに分けて', '全体を見せて']]);
    }
    const ten = say(minutes(4, 14), '#4 を3つに分けて');
    expect([ten.text, ten.suggestions]).toEqual(['まだ何も変えていません。#4 「直近 3 か月の売上と費用を一覧にする」(14分) は、2 つだけに割れます (1 つは 5 分以上・3 つまで)。', ['#4 を2つに分けて', '全体を見せて']]);
  });

  it('★ 割れない物 (無い番号・済んだ物・習慣・短い物) には、変えずに、訳を言う', () => {
    const [d, h] = [talk(PLAN, ['#4 完了']), talk(PLAN, ['#5 毎日やる'])];
    for (const [s, line, want] of [
      [PLAN, '#99 を分けて', '#99 というタスクは見当たりません。'],
      [PLAN, '#3 を分けて', '#3 というタスクは見当たりません。'],
      [d, '#4 を分けて', '#4 はすでに完了しています。'],
      [h, '#5 を分けて', '#5 は習慣なので割りません。'],
      [h, '#5 を2つに分けて', '#5 は習慣なので割りません。'],
      [minutes(4, 9), '#4 を分けて', '#4 「直近 3 か月の売上と費用を一覧にする」は 9 分で、これ以上は割れません (最小 5 分)。'],
    ] as const) {
      const t = say(s, line);
      expect([t.text.startsWith(want), kept(t.state)], line).toEqual([true, kept(s)]);
    }
  });

  it('★ 番号が無ければ、変えずに番号を聞く (ボタンはそのまま話すと割れる)', () => {
    const t = say(PLAN, 'もっと細かくして');
    expect([t.text, kept(t.state), t.suggestions]).toEqual([
      'まだ何も変えていません。どのタスクを割りますか？ 番号を付けて話してください。\n・「#4 を分けて」: 直近 3 か月の売上と費用を一覧にする (40分)\n・「#5 を分けて」: 一番大きい費用を 3 つ書き出す (20分)\n・「#6 を分けて」: 数字が合わない所を洗い出す (30分)',
      kept(PLAN),
      ['#4 を分けて', '#5 を分けて', '#6 を分けて', '全体を見せて'],
    ]);
    for (const line of ['タスクを分けて', 'タスクを分けたい', 'タスクを細かくして', 'タスクをもっと細かくしたい', 'タスクを小さく分けて', 'もう少し細かくして', '小さく分けて']) expect(say(PLAN, line).text, line).toBe(t.text);
    for (const line of t.suggestions.slice(0, 3)) expect(say(t.state, line).state.nodes.length, line).toBeGreaterThan(PLAN.nodes.length);
    // 今日の予定の物から。習慣・短い物は、挙げない
    const some = say(talk(minutes(4, 9), ['#5 毎日やる', '#12 の優先度を上げて']), 'もっと細かくして').suggestions;
    expect(some).toEqual(['#12 を分けて', '#6 を分けて', '#8 を分けて', '全体を見せて']);
    expect(say(talk(PLAN, ['#5 毎日やる']), 'もっと細かくして').suggestions).toEqual(['#4 を分けて', '#6 を分けて', '#8 を分けて', '全体を見せて']);
    const all = talk(PLAN, [4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
    expect([say(all, 'もっと細かくして').text, say(all, 'もっと細かくして').suggestions]).toEqual(['小さく割れる未完了のタスクはありません (割れるのは 10 分以上の物で、完了した物と習慣は割りません)。', ['全体を見せて']]);
  });

  it('★ 「小さくして」は、割るのか時間を短くするのかを聞き返す', () => {
    const t = say(PLAN, '#4 を小さくして');
    expect([t.text, kept(t.state), t.suggestions]).toEqual([`まだ何も変えていません。${T4} を、どう小さくしますか？\n・割る: 「#4 を分けて」\n・時間を短くする: 「#4 を 15分にする」`, kept(PLAN), ['#4 を分けて', '全体を見せて']]);
    expect(node(say(PLAN, '#4 を 15分にする').state, 4)?.minutes).toBe(15);
    expect(say(PLAN, '#4 をもっと小さくしたい').text).toBe(t.text);
    expect(say(minutes(4, 15), '#4 を小さくして').text).not.toContain('時間を短くする');
    expect(say(minutes(4, 16), '#4 を小さくして').text).toContain('時間を短くする');
    expect(say(talk(PLAN, ['#4 完了']), '#4 を小さくして').text).toBe('#4 はすでに完了しています。');
  });

  it('計画の確認中は、割らない。否定・ほかの物の話は、読まない', () => {
    const t = say(REVIEW, '#4 を分けて');
    expect([t.state.phase, kept(t.state)]).toEqual(['review', kept(REVIEW)]);
    for (const line of ['#4 を分けない', '#4 を分けないで', '#4 を割り引いて', '#4 を田中さんと分けて', '#4 と #5 を分けて', '#4 を分けて送って', '資料を分けて', 'もっと小さくして', '仕事をもっと細かくして', '#4 を分けた？', '#4 を分けるのはやめて']) {
      const u = coachTurn(PLAN, line, TODAY);
      expect(u === null || (u.state !== null && kept(u.state) === kept(PLAN) && !u.text.includes('どのタスクを割りますか')), line).toBe(true);
    }
  });
});

describe('ゴールコーチ: 「…したい」と言う話', () => {
  it('★ 「計画を変えたい」「計画を変えて」には、何も変えずに、変え方を並べる', () => {
    const t = say(PLAN, '計画を変えたい');
    expect([t.text, kept(t.state)]).toEqual([
      'こう話すと、できます (例の番号は、いまの計画の物です。番号は「全体を見せて」で分かります)。\n・タスクを足す: 「追加: 見積書を送る」\n・タスクを計画から外す: 「#4 を計画から外す」\n・期日を延ばす: 「#4 の期日を延ばす: 1週間」\n・目標・理由・期限を変える (続けて、変える物を聞きます): 「目標を変えたい」\n・最初から作り直す (いままでの答えと計画を消します): 「やり直し」',
      kept(PLAN),
    ]);
    for (const line of ['計画を変えるには？', '計画を変更したい', '計画を直したいんだけど', '計画を修正したいです', '計画を変えて', '計画を変更してください', '計画を直してほしい', '計画を修正して']) expect(say(PLAN, line).text, line).toBe(t.text);
    // 計画の確認中は、前からの確認の案内のまま (「…するには？」と尋ねれば、言い方を答える)
    for (const line of ['計画を変えたい', 'タスクを減らしたい']) expect([say(REVIEW, line).text.includes('進めて'), kept(say(REVIEW, line).state)], line).toEqual([true, kept(REVIEW)]);
    expect(say(REVIEW, '計画を変えるには？').text).toContain('・タスクを計画から外す: 「#4 を計画から外す」');
  });

  it('★ 「タスクを増やしたい」「タスクを減らしたい」「休みたい」には、「…するには？」と同じに答える', () => {
    for (const [line, how] of [['タスクを増やしたい', 'タスクを増やすには？'], ['タスクを足したいです', 'タスクを足すには？'], ['タスクを減らしたい', 'タスクを減らすには？'], ['タスクを減らしたいなあ', 'タスクを減らすには？'], ['休みたい', '休むには？']] as const) {
      const [a, b] = [say(PLAN, line), say(PLAN, how)];
      expect([a.text, a.suggestions, kept(a.state)], line).toEqual([b.text, b.suggestions, kept(PLAN)]);
      expect(a.text.startsWith('こう話すと、できます'), line).toBe(true);
    }
  });

  it('ほかの物の話・行う事の言葉が無い話は、読まない', () => {
    for (const line of ['旅行したい', '家で休みたい', '請求書を直したい', '田中さんの計画を変えたい', '計画を変えたくない', '会社の計画を変えて', '計画を変えて送って', '計画ごと取り消したいんだけど', 'ついでに計画を変えたい', 'ラーメンを食べたい']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });

  it('★ 使い方の案内に、割る言い方が載る', () => {
    expect(say(PLAN, 'コーチの使い方').text).toContain('「#4 できなかった」「#4 を分けて」');
  });
});
