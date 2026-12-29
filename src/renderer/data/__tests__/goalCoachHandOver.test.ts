/**
 * ゴールコーチ: **途中まで済んだ・人に頼む・目標を達成したという話** (「#4 は半分できた」「#4 は田中さんに頼む」「目標を達成した」「目標達成できそう？」「次のおすすめは？」) (2026-12-29)。
 *
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 *
 * - 途中までの進み具合と、だれがやるかは、記録していないと言い、代わりにできる言い方を並べる。何も変えない。
 * - 「目標を達成した」だけでは、残りのタスクを完了にも、計画を消しもしない。計画が消える言い方は、文だけで出す。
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
const same = (lines: readonly string[], text: string, state = PLAN): void => {
  for (const line of lines) expect([say(state, line).text, kept(say(state, line).state)], line).toEqual([text, kept(state)]);
};
const ways = (text: string): readonly string[] => [...text.matchAll(/^・.*?: 「(.+)」$/gmu)].map((m) => String(m[1]));
const T4 = '直近 3 か月の売上と費用を一覧にする';
const half = (m: number): string => `まだ何も変えていません。#4 「${T4}」の途中までの進み具合は、記録していません。\n・残りの時間だけにする: 「#4 を${m}分にして」\n・小さく割る: 「#4 を分けて」\n・終わったなら: 「#4 完了」`;

describe('ゴールコーチ: 途中まで済んだ・人に頼む・目標を達成したという話', () => {
  it('★ 「#4 は半分できた」には、残りの時間だけにする・割る・終わったの言い方を並べる', () => {
    same(['#4 は半分できた', '#4 半分終わった', '#4 が半分進んだ', '#4 は半分', '#4 はだいたい半分', '4番は半分くらい終わりました', '#4 は50%', '#4 は5割やった', '#4 を半分まで進めた', '#4 も半分できました'], half(20));
    same(['#4 は80%終わった', '#4 は8割できた'], half(10));
    same(['#4 は99%'], half(5));
    for (const line of ways(half(20))) expect(kept(say(PLAN, line).state), line).not.toBe(kept(PLAN));
    // いまの時間と同じになる言い方は、出さない
    expect(ways(say(talk(PLAN, ['#4 を5分にして']), '#4 は半分できた').text)[0]).not.toBe('#4 を5分にして');
    expect(say(talk(PLAN, ['#4 完了']), '#4 は半分できた').text).toContain('もう済んでいます');
    expect(say(PLAN, '#99 は半分できた').text).toContain('#99 というタスクは見当たりません');
  });

  it('★ 「#4 は田中さんに頼む」には、返事を待つ名前にする・延ばす・外すの言い方を並べる', () => {
    const text = `まだ何も変えていません。#4 「${T4}」をだれがやるかは、記録していません。\n・返事を待つ名前にする: 「#4 の名前を変える: 返事を待つ: ${T4}」\n・期日を延ばす: 「#4 の期日を延ばす: 1週間」\n・自分ではやらないなら: 「#4 を計画から外す」`;
    same(['#4 は田中さんに頼む', '#4 を田中さんに任せた', '#4 外注にお願いしたい', '#4 を部下に依頼した', '4番も佐藤さんに振った', '#4 は税理士に頼みました'], text);
    for (const line of ways(text)) expect(kept(say(PLAN, line).state), line).not.toBe(kept(PLAN));
    expect(say(PLAN, String(ways(text)[0])).state.nodes.find((n) => n.id === 4)?.title).toBe(`返事を待つ: ${T4}`);
  });

  it('★ 「目標を達成した」には、何も変えずに、残りの数と次の言い方を返す', () => {
    const t = say(PLAN, '目標を達成した');
    same(['目標を達成した', '目標達成！', '目標達成しました', '目標はついに達成できたよ', 'ゴールをクリアした', '目標を無事に達成できました！'], t.text);
    expect(t.text).toBe('目標の達成、おめでとうございます。まだ何も変えていません。計画には、未完了のタスクが 12 件残っています。\n・それも済んだなら: 「残りを全部完了にして」\n・済んだ物を見る: 「終わったタスクは？」\n・次の目標を作る: 「やり直し」 (いまの計画は消えます)');
    // 計画が消える言い方は、ボタンにしない
    expect(t.suggestions).toEqual(['残りを全部完了にして', '終わったタスクは？']);
    const all = talk(PLAN, PLAN.nodes.filter((n) => n.kind === 'task').map((n) => `#${n.id} 完了`));
    expect([say(all, '目標を達成した').text.includes('計画のタスクは、ぜんぶ済んでいます。'), say(all, '目標を達成した').suggestions]).toEqual([true, ['終わったタスクは？']]);
    expect(say(PLAN, '残りを全部完了にして').text).toContain('済んでいないタスクぜんぶ (12 件)');
  });

  it('★ 「目標達成できそう？」は「間に合う？」、「次のおすすめは？」は「次は何をやる？」と同じ', () => {
    same(['目標達成できそう？', '目標は達成できますか？', '目標を達成できる？', 'ゴールは達成しそう？'], say(PLAN, '間に合う？').text);
    same(['次のおすすめは？', '次のおすすめのタスクは？', '次のオススメを教えて'], say(PLAN, '次は何をやる？').text);
  });

  it('ほかの頼みが続く話・ほかの意味の話・確認中は、読まない', () => {
    for (const line of ['#4 は半分できた', '#4 は田中さんに頼む', '目標を達成した']) expect([/おめでとう|記録していません/u.test(say(REVIEW, line).text), kept(say(REVIEW, line).state)], line).toEqual([false, kept(REVIEW)]);
    for (const line of ['#4 は10%引きにする', '#4 は半分できたら教えて', '#4 を期限までに頼む', '#4 を先に頼む', '#4 が進まないので田中さんに頼む', '#4 は途中', '#4 は途中まで進んだ', '#4 は田中さんに頼むのを忘れた', '目標を達成したら教えて', '目標を達成したい', '目標を達成していない', '半分終わった', 'おすすめの本は？']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null || (t.state !== null && kept(t.state) === kept(PLAN) && !/おめでとう|記録していません|いま 1 日に使える/u.test(t.text)), line).toBe(true);
    }
  });
});
