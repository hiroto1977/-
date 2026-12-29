/**
 * ゴールコーチ: **組み直したい・順番を変えたい・新しい目標を立てたいという話** (「リスケしたい」「間に合わない」「順番を変えたい」「#4 より #5 を先に」「目標をもう1つ追加したい」) (2026-12-29)。
 *
 * 直す前は、どれにもコーチが応えず (計画を知らない係へ回っていた)、「目標を追加して」では「目標」という名前のタスクが足されていた。
 *
 * - どれも、何も変えずに、その事の言い方を答える。並べた言い方は、そのまま話すと効く。間に合うかどうかは、コーチは決めない。
 * - 2 つのタスクの順は、優先度と期日で決まる。話した順になる言い方だけを出す (いまもその順なら、そう言う)。
 * - 持てる目標は 1 つだけ。最初から作る「やり直し」は、文で言うだけで、ボタンにしない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, dailyPlan, type CoachState, type CoachTurn } from '../goalCoach';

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
const HEAD = 'こう話すと、できます (例の番号は、いまの計画の物です。番号は「全体を見せて」で分かります)。\n';
const REPLAN = '・タスクの期日を延ばす: 「#4 の期日を延ばす: 1週間」\n・目標の期限を延ばして、計画を作り直す: 「期限を1か月延ばして」\n・1 日に使える時間を増やす: 「使える時間を 120分に変える」\n・タスクを計画から外す: 「#4 を計画から外す」';
/** 並べた言い方 (「・…: 「…」」)。 */
const ways = (text: string): readonly string[] => [...text.matchAll(/^・.*: 「(.+)」$/gmu)].map((m) => String(m[1]));
const same = (lines: readonly string[], text: string, state = PLAN): void => {
  for (const line of lines) expect([say(state, line).text, kept(say(state, line).state)], line).toEqual([text, kept(state)]);
};

describe('ゴールコーチ: 組み直したい・早めたい・順番を変えたいという話', () => {
  it('★ 「リスケしたい」には、何も変えずに、延ばす・時間を増やす・外す言い方を並べる', () => {
    same(['リスケしたい', 'リスケして', '予定をリスケしたいです', '予定を立て直して', '立て直したい', '計画を立て直したいんだけど', 'スケジュールを組み直したい', '日程を組み替えたい', '遅れを取り戻したい'], `${HEAD}${REPLAN}`);
    for (const line of ways(REPLAN)) expect(kept(say(PLAN, line).state), line).not.toBe(kept(PLAN));
    // 使える時間は、いまより 1 時間多く
    expect(say(talk(PLAN, ['使える時間を2時間に変えて']), 'リスケしたい').text).toContain('「使える時間を 180分に変える」');
    expect(say(talk(PLAN, ['使える時間を12時間に変えて']), 'リスケしたい').text).not.toContain('使える時間');
  });

  it('★ 「間に合わない」には、残りの時間の見方も添える (間に合うかどうかは、決めない)', () => {
    const text = `${HEAD}・残りの時間と使える時間を見る: 「間に合う？」\n${REPLAN}\n・今日だけ短くする: 「今日は30分だけ」`;
    same(['間に合わない', '間に合いません', '間に合いそうにない', '期限に間に合わない', '目標の期限までに間に合わないかも', 'このままだと間に合わない', '時間が足りない', '時間がない', '遅れてる', '遅れています'], text);
    expect(kept(say(PLAN, '今日は30分だけ').state)).not.toBe(kept(PLAN));
    expect(say(PLAN, '間に合う？').text).toContain('60 分');
  });

  it('★ 「もっと早く終わらせたい」には、早める言い方を並べる', () => {
    const t = `${HEAD}・タスクの期日を早める: 「#4 を1週間早めて」\n・目標の期限を早めて、計画を作り直す: 「期限を1か月早めて」\n・1 日に使える時間を増やす: 「使える時間を 120分に変える」\n・タスクを計画から外す: 「#4 を計画から外す」`;
    same(['もっと早く終わらせたい', '早く終わらせたい', '予定を前倒ししたい', '前倒しして', '目標を早く達成したい', '計画を早く進めたい'], t);
    for (const line of ways(t)) expect(kept(say(PLAN, line).state), line).not.toBe(kept(PLAN));
  });

  it('★ 「順番を変えたい」には、優先度の言い方を並べる', () => {
    const t = `${HEAD}・先に並べる: 「#4 優先度を上げて」\n・後ろに並べる: 「#4 優先度を下げて」`;
    same(['タスクの順番を変えたい', '順番を変えて', '順番を入れ替えたい', '並び順を変えたい', '並び替えて', '並べ替えたい'], t);
    // 上がりきった物は、例に挙げない
    expect(say(talk(PLAN, ['#4 優先度を上げて', '#4 優先度を上げて', '#4 優先度を上げて']), '順番を変えたい').text).toContain('先に並べる: 「#5 優先度を上げて」');
  });
});

describe('ゴールコーチ: 番号を 1 つ言った、組み直す話', () => {
  it('★ 「#5 をリスケしたい」「#5 の順番を変えたい」には、その番号の言い方だけを答える', () => {
    const N = '#5 「一番大きい費用を 3 つ書き出す」は、こう話すと、できます';
    same(['#5 をリスケしたい', '#5 リスケして', '5番のタスクをリスケしたいです'], `${N} (日付・時間・名前は例です。変えたい値に替えて話してください)。まだ何も変えていません。\n・タスクの期日を延ばす: 「#5 の期日を延ばす: 1週間」\n・タスクを計画から外す: 「#5 を計画から外す」`);
    same(['#5 の順番を変えたい', '#5 の並び順を変えて'], `${N}。まだ何も変えていません。\n・先に並べる: 「#5 優先度を上げて」\n・後ろに並べる: 「#5 優先度を下げて」`);
    expect(coachTurn(PLAN, '#99 をリスケしたい', TODAY)).toBeNull();
  });
});

describe('ゴールコーチ: 2 つのタスクの順', () => {
  const order = (s: CoachState): readonly number[] => dailyPlan(s, TODAY).items.map((n) => n.id);
  const T = ['#4 「直近 3 か月の売上と費用を一覧にする」', '#5 「一番大きい費用を 3 つ書き出す」'] as const;
  it('★ 「#4 より #5 を先に」には、そうなる言い方を出す (並べ替えない)', () => {
    const text = `まだ何も変えていません。並びは、優先度の高い順・同じなら期日の早い順です。\n${T[1]}を ${T[0]}より先に並べるなら、「#5 優先度を上げて」か「#4 優先度を下げて」と話してください。`;
    same(['#4 より #5 を先に', '#4 より #5 を先にして', '#4 より先に #5 をやりたい', '#4 よりも #5 を優先', '#4 の前に #5 をやりたい', '#5 を #4 の前に', '#5 を #4 より先にやりたい', '#5 を #4 の前にして', '4番より5番を先にしてください', '#4 と #5 を入れ替えて', '#5 と #4 を入れ替えたい', '#4 と #5 の順番を逆にして', '#4 と #5 の順番を入れ替えて'], text);
    expect(say(PLAN, '#4 より #5 を先に').suggestions).toEqual(['#5 優先度を上げて', '#4 優先度を下げて', '今日の予定']);
    expect(order(PLAN)[0]).toBe(4);
    for (const line of ['#5 優先度を上げて', '#4 優先度を下げて']) { const o = order(say(PLAN, line).state); expect([o.includes(5), o.indexOf(4) === -1 || o.indexOf(5) < o.indexOf(4)], line).toEqual([true, true]); }
  });

  it('★ いまもその順なら、そう言う。1 回では入れ替わらない差には、何回か話すと言う', () => {
    same(['#5 より #4 を先に', '#4 を #5 の前に'], `${T[0]}は、いまも ${T[1]}より先に並びます (優先度の高い順・同じなら期日の早い順)。何も変えていません。`);
    const up = (n: number): CoachState => talk(PLAN, Array.from({ length: n }, () => '#4 優先度を上げて'));
    const one = say(up(1), '#4 より #5 を先に');
    expect(one.text).toContain('優先度の差が大きいので、「#4 優先度を下げて」と何回か話してください。');
    expect(one.suggestions).toEqual(['#4 優先度を下げて', '今日の予定']);
    // 期日が先の #8 は、上がった #4 を 1 回下げても先にならない
    expect(say(talk(PLAN, ['#8 優先度を上げて']), '#8 より #4 を先に').text).toContain('「#4 優先度を上げて」か「#8 優先度を下げて」と話して');
    // もう上がらない・下がらない物の言い方は、出さない
    const low = talk(PLAN, ['#4 優先度を下げて', '#4 優先度を下げて', '#4 優先度を下げて', '#5 優先度を下げて', '#5 優先度を下げて', '#5 優先度を下げて']);
    expect(say(low, '#4 より #5 を先に').suggestions).toEqual(['#5 優先度を上げて', '今日の予定']);
    const high = talk(up(3), ['#5 優先度を上げて', '#5 優先度を上げて', '#5 優先度を上げて']);
    expect(say(high, '#4 より #5 を先に').suggestions).toEqual(['#4 優先度を下げて', '今日の予定']);
  });

  it('同じ優先度なら、期日の早い順で答える', () => {
    const late = talk(PLAN, ['#4 の期日を延ばす: 1週間']);
    expect(say(late, '#4 より #5 を先に').text).toContain('いまも');
    expect(say(late, '#5 より #4 を先に').text).toContain('「#4 優先度を上げて」か「#5 優先度を下げて」');
  });

  it('無い番号・済んだ物には、訳を言う', () => {
    expect(coachTurn(PLAN, '#4 より #4 を先に', TODAY)).toBeNull();
    expect(say(PLAN, '#4 より #99 を先に').text.startsWith('#99 というタスクは見当たりません。')).toBe(true);
    expect(say(PLAN, '#99 より #4 を先に').text.startsWith('#99 というタスクは見当たりません。')).toBe(true);
    for (const line of ['#4 より #5 を先に', '#5 と #4 を入れ替えて']) expect(say(talk(PLAN, ['#4 完了']), line).text, line).toBe(`まだ何も変えていません。${T[0]}は、もう済んでいるので、今日の予定には並びません。`);
    expect(say(talk(PLAN, ['#5 毎日やる', '#5 完了']), '#4 より #5 を先に').text).toContain('#5 「一番大きい費用を 3 つ書き出す」は、もう済んでいる');
  });
});

describe('ゴールコーチ: 新しい目標の話', () => {
  const TEXT = 'まだ何も変えていません。コーチが持てる目標は、1 つだけです (いまの目標は「売上を月100万円にする」)。\n・いまの目標を書き換える (続けて、変える物を聞きます): 「目標を変えたい」\n・新しい目標で、最初から作る (いままでの答えと計画を消します): 「やり直し」\n・いまの計画に、する事を足す: 「追加: 見積書を送る」';
  it('★ 持てる目標は 1 つだけだと答え、タスクを足さない (「やり直し」は、ボタンにしない)', () => {
    same(['目標をもう1つ追加したい', '目標をもう一つ増やしたい', '目標を追加', '目標を追加して', '目標を追加したいです', '目標を増やしたい', '目標を2つ持てる？', '目標は複数持てますか？', '目標を2つにしたい', '新しい目標', '「新しい目標」', '新しい目標を立てたい', '新しい目標を追加して', '別の目標を作りたいんだけど', '次の目標を立てたい', 'もう1つ目標を持ちたい', '2つ目の目標を決めたい', 'ゴールを増やしたい'], TEXT);
    const t = say(PLAN, '目標をもう1つ追加したい');
    expect(t.suggestions).toEqual(['目標を変えたい', '全体を見せて']);
    expect(say(t.state, '目標を変えたい').text).not.toContain('見当たりません');
    expect(say(PLAN, '追加: 見積書を送る').state.nodes.length).toBe(PLAN.nodes.length + 1);
  });

  it('計画の確認中・題を付けた追加・ほかの物の話・ほかの頼みが続く話は、前からの読みのまま', () => {
    for (const line of ['新しい目標を立てたい', 'リスケしたい', '#4 より #5 を先に', '順番を変えたい']) expect([say(REVIEW, line).text.includes('進めて'), kept(say(REVIEW, line).state)], line).toEqual([true, kept(REVIEW)]);
    expect(say(PLAN, '目標を追加: 英語を話せる').state.nodes.some((n) => n.title === '英語を話せる')).toBe(true);
    expect(say(PLAN, '目標は何？').text).toContain('売上を月100万円にする');
    for (const line of ['田中さんの予定をリスケしたい', '会議に間に合わない', '電車に間に合わない', '資料の順番を変えたい', '#4 より #5 を', '#4 より #5 が好き', 'リスケしたくない', '順番を変えないで', '新しい目標は会社の方針', '早く帰りたい', '並び替えて送って', '早く進めて', '田中さんの新しい目標を立てたい', '#4 と #5 と #6 を入れ替えて', '宿題を早く終わらせたい']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null || (t.state !== null && kept(t.state) === kept(PLAN) && !/こう話すと|持てる目標|並びは、/u.test(t.text)), line).toBe(true);
    }
  });
});
