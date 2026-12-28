/**
 * ゴールコーチ: **タスクの中身を尋ねる話** (「#4 は何？」「#4 の期日は？」「#4 は何分？」「#4 を見せて」) (2026-12-28)。
 *
 * 直す前は、進行中はコーチが応えず (計画を知らない係へ回っていた)、計画の確認中は確認の案内だけを返した。
 *
 * - 名前・状態・期日・時間・段階 (進行中は、今日の予定に入っているか) と、変える言い方を答える。何も変えない。
 * - 出す言い方は、そのまま話すと効く物だけ (済んだタスクには出さない。計画の確認中は、そこで通じる物だけ)。
 * - 「#4 は何をすればいい？」「#4 のやり方を教えて」「#4 と #5 は？」「田中さんの #4 は？」は、読まない。
 * - 「#4 はいつまで？」「#4 は終わった？」「#4 の優先度は？」と、計画の確認中の「#4 の期日は？」は、前からの読みのまま。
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
const plan = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null]);
const CARD = ['#4 「直近 3 か月の売上と費用を一覧にする」', '・状態: 未完了', '・期日: 2027-02-08', '・時間: 40 分', '・段階: 「現状の数字をつかむ」'];
const SAYS = ['#4 完了', '#4 の期日を延ばす: 3日間', '#4 を 15分にする'];
const HOW = (says: readonly string[]): string => `変えるときは、${says.map((v) => `「${v}」`).join('')}のように話してください。`;

describe('ゴールコーチ: タスクの中身を尋ねる話', () => {
  it('★ 「#4 は何？」「#4 の期日は？」「#4 は何分？」には、タスクの中身と、変える言い方を答える (何も変えない。直す前は、コーチが応えなかった)', () => {
    const lines = [
      '#4 は何？',
      '#4 って何？',
      '#4 は？',
      '#4 を見せて',
      '#4 を教えてください。',
      '#4 を確認したい',
      '#4 の期日は？',
      '#4の期日を教えて',
      '#4 の期限は？',
      '#4 は何分？',
      '#4 の時間は？',
      '#4 の時間は何分ですか',
      '#4 の名前は何だっけ',
      '#4 の詳細を教えて',
      '#4 の状態は？',
      '#4 の情報を見せて',
      '4番は？',
      'タスク4 は何？',
      '「#4 は何？」',
    ];
    const text = [...CARD, '・今日の予定: 入っています', HOW(SAYS)].join('\n');
    for (const line of lines) {
      const t = say(PLAN, line);
      expect(t.text, line).toBe(text);
      expect(t.suggestions, line).toEqual([...SAYS, '今日の予定']);
      expect(t.state, line).toEqual(PLAN);
    }
  });

  it('★ 出した言い方は、そのまま話すと効く (計画が変わる)', () => {
    for (const line of say(PLAN, '#4 は？').suggestions.slice(0, 3)) expect(plan(say(PLAN, line).state), line).not.toBe(plan(PLAN));
    // 済んだタスクには、変える言い方を出さない。
    const done = talk(PLAN, ['#4 完了']);
    const t = say(done, '#4 は？');
    expect(t.text).toBe(['#4 「直近 3 か月の売上と費用を一覧にする」', '・状態: 完了', ...CARD.slice(2)].join('\n'));
    expect(t.suggestions).toEqual(['今日の予定']);
    expect(plan(t.state)).toBe(plan(done));
  });

  it('★ 習慣・優先度・過ぎた期日・今日の予定に入っていないタスクは、そのとおりに言う', () => {
    const s = talk(PLAN, ['#5 毎日やる', '#6 の優先度を上げて', '#4 を15分にする']);
    const habit = say(s, '#5 は？');
    expect(habit.text).toBe(['#5 「一番大きい費用を 3 つ書き出す」', '・状態: 毎日の習慣 (今日の分は未完了)', '・時間: 20 分', '・段階: 「現状の数字をつかむ」', '・今日の予定: 入っています', HOW(['#5 完了', '#5 を 15分にする'])].join('\n'));
    // 習慣の今日の分を済ませた後は、完了と言い、変える言い方を出さない。
    expect(say(say(s, '#5 完了').state, '#5 は？').text).toBe(['#5 「一番大きい費用を 3 つ書き出す」', '・状態: 毎日の習慣 (今日の分は完了)', '・時間: 20 分', '・段階: 「現状の数字をつかむ」'].join('\n'));
    expect(say(talk(PLAN, ['#5 毎週やる']), '#5 は？').text).toContain('・状態: 毎週の習慣 (今週の分は未完了)');
    expect(say(s, '#6 は？').text).toContain('・時間: 30 分\n・優先度: 1\n・段階: ');
    expect(say(talk(PLAN, ['#6 の優先度を下げて']), '#6 は？').text).toContain('・優先度: -1\n');
    // 15 分のタスクには、30 分にする言い方を出す (同じ時間にする言い方は、出さない)。
    const short = say(s, '#4 は何分？');
    expect(short.text).toContain('・時間: 15 分');
    expect(short.suggestions).toEqual(['#4 完了', '#4 の期日を延ばす: 3日間', '#4 を 30分にする', '今日の予定']);
    // 期日を過ぎた日に尋ねたら、過ぎていると言う。
    expect(say(PLAN, '#4 は？', '2027-03-01').text).toContain('・期日: 2027-02-08 (過ぎています)');
    expect(say(PLAN, '#4 は？', '2027-02-08').text).toContain('・期日: 2027-02-08\n');
    // 先の段階のタスクは、今日の予定に入っていない。目標の期限と同じ期日は延ばせないので、その言い方は出さない。
    const far = say(PLAN, '#18 は？');
    expect(far.text).toBe(['#18 「次の期の打ち手を決める」', '・状態: 未完了', '・期日: 2027-06-24', '・時間: 30 分', '・段階: 「振り返って次の一手を決める」', '・今日の予定: 入っていません', HOW(['#18 完了', '#18 を 15分にする'])].join('\n'));
  });

  it('★ 計画の確認中は、そこで通じる言い方だけを出し、その後の「はい」では確定しない', () => {
    const t = say(REVIEW, '#4 は何？');
    expect(t.text).toBe([...CARD, HOW(['#4 の期日を延ばす: 3日間'])].join('\n'));
    expect(t.suggestions).toEqual(['#4 の期日を延ばす: 3日間', '進めて']);
    expect(plan(t.state)).toBe(plan(REVIEW));
    expect(say(t.state, 'はい').state.phase).toBe('review');
    expect(say(t.state, '進めて').state.phase).toBe('active');
    expect(plan(say(REVIEW, '#4 の期日を延ばす: 3日間').state)).not.toBe(plan(REVIEW));
  });

  it('★ 無い番号・タスクでない番号には、見当たらないと言う (何も変えない)', () => {
    for (const line of ['#99 は何？', '#2 は？', '#0 を見せて']) {
      const t = say(PLAN, line);
      expect(t.text, line).toBe(`#${line.slice(1, line.indexOf(' '))} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`);
      expect(t.suggestions).toEqual(['全体を見せて']);
      expect(t.state).toEqual(PLAN);
    }
  });

  it('やり方を尋ねる話・2 つの番号・ほかの人の話・続きの在る話は、読まない (コーチが応えない)', () => {
    for (const line of ['#4 は何をすればいい？', '#4 のやり方を教えて', '#4 と #5 は？', '田中さんの #4 は？', 'ついでに #4 は？', '#4 は', '#4 の担当は？', '#4 は何がいい？', '#4 を教えてあげたい', '#4 を見せて回る', '#4 は何分かかりそう？']) {
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    }
  });

  it('前からの読みは、そのまま (「#4 はいつまで？」は期日の聞き返し・「#4 は終わった？」は様子と言い方)', () => {
    for (const line of ['#4 はいつまで？', '#4 の期日はいつ？']) expect(say(PLAN, line).text.startsWith('#4 「直近 3 か月の売上と費用を一覧にする」の期日 (いまは 2027-02-08) をいつにしますか？'), line).toBe(true);
    expect(say(PLAN, '#4 は終わった？').text).toContain('は、いま未完了です。');
    expect(say(PLAN, '#4 の優先度は？').text).toContain('は、いま未完了・優先度 0です。');
    // 計画の確認中の「#4 の期日は？」は、前から期日の聞き返し。
    expect(say(REVIEW, '#4 の期日は？').text.startsWith('#4 「直近 3 か月の売上と費用を一覧にする」の期日 (いまは 2027-02-08) をいつにしますか？')).toBe(true);
    for (const line of ['#4 の時間は？', '#4 って何？', '#4 を見せて']) expect(say(REVIEW, line).text.startsWith('#4 「直近 3 か月の売上と費用を一覧にする」\n・状態: 未完了'), line).toBe(true);
    // 聞き取りの途中は、質問への答えの読み (タスクは、まだ無い)。
    const asking = talk(null, SEED.slice(0, 3));
    expect(say(asking, '#4 は？').text.startsWith('#4 ')).toBe(false);
  });
});
