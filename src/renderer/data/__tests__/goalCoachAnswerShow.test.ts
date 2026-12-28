/**
 * ゴールコーチ: **聞き取りの答えを尋ねる話** (「目標は何？」「期限はいつ？」「理由を教えて」「答えを見せて」) (2026-12-28)。
 *
 * 直す前は、進行中はコーチが応えず、計画の確認中は確認の案内だけを返した (直したいと言ったときだけ、いまの答えを言っていた)。
 *
 * - いまの答えと、直す言い方を答える (何も変えない)。尋ねただけなので、「まだ何も変えていません」は付けない。
 * - 「目的」は、理由のこと。「1日の時間」は、使える時間のこと。
 * - 「目標は高い？」「期限はいつがいい？」「時間は？」「田中さんの目標は？」は、読まない。だれの答えかを言わない「答えを教えて」も、読まない。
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
const plan = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null]);
const NOT_CHANGED = 'まだ何も変えていません。';

describe('ゴールコーチ: 聞き取りの答えを尋ねる話', () => {
  it('★ 「目標は何？」「期限はいつ？」には、いまの答えと、直す言い方を答える (何も変えない。直す前は、コーチが応えなかった)', () => {
    const cases: readonly (readonly [readonly string[], string, string])[] = [
      [['目標は何？', '目標は？', '私の目標は何ですか', '目標を教えてください。', 'いまの目標を見せて', 'ゴールは何だっけ', '目標って何？', '目標の答えを確認したい'], '目標を間違えた', 'いまの目標は、「売上を月100万円にする」です。直すなら、「目標を変える: 」に続けて、新しい目標を話してください。'],
      [['理由は？', '理由を教えて', '目的は何？', '目的を教えて', '目的は何でしたっけ'], '理由を間違えた', 'いまの理由は、「家族との時間を増やす」です。直すなら、「理由を変える: 」に続けて、新しい理由を話してください。'],
      [['期限はいつ？', '期限はいつまでですか', '締め切りはいつ？', '期限を教えて', '現在の期限は？', '期限はいつだっけ？'], '期限を間違えた', 'いまの期限は、2027-06-24 です。直すなら、「期限を変える: 3か月後」のように話してください。'],
      [['使える時間は？', '使える時間は何分？', '1日の時間は何分ですか', '毎日の作業時間を教えて', '1日に使える時間はどれくらい？'], '使える時間を間違えた', 'いま 1 日に使える時間は、60 分です。直すなら、「使える時間を 90分に変える」のように話してください。'],
      [['指標は何？', '測り方を教えて', '指標は？', '測り方は何だった？'], '指標を間違えた', 'いまの指標は、「月次の売上」です。直すなら、「指標を変える: 」に続けて、新しい指標を話してください。'],
    ];
    for (const base of [PLAN, REVIEW]) {
      for (const [lines, fixing, text] of cases) {
        // 直したいと言ったときの返事から、「まだ何も変えていません。」を外した文 (押せる言い方は、同じ)。
        const same = say(base, fixing);
        expect(same.text).toBe(`${NOT_CHANGED}${text}`);
        for (const line of lines) {
          const t = say(base, line);
          expect([t.text, t.suggestions, plan(t.state)], line).toEqual([text, same.suggestions, plan(base)]);
        }
      }
    }
  });

  it('障害の答えを尋ねたら、いまの答えと、ここでは直せない事を答える', () => {
    for (const line of ['障害は何？', '障害を教えて', '障害は？']) {
      const t = say(PLAN, line);
      expect([t.text, plan(t.state)], line).toEqual(['いまの障害の答えは、「なし」です。計画を作った後は直せません (最初から答え直すなら「やり直し」とだけ話してください)。', plan(PLAN)]);
    }
    // 直したいと言ったときの文は、前のまま。
    expect(say(PLAN, '障害を間違えた').text.startsWith(`${NOT_CHANGED}障害の答え (いまは「なし」) は、計画を作った後は直せません`)).toBe(true);
  });

  it('★ 「聞き取りの答えを見せて」には、聞き取りの答えをぜんぶ並べる (何も変えない)', () => {
    const same = say(PLAN, '答えを直したい');
    expect(same.text.startsWith(`${NOT_CHANGED}聞き取りの答えは、次のとおりです。直す物を話してください。\n・目標: 「売上を月100万円にする」 → `)).toBe(true);
    const list = same.text.slice(same.text.indexOf('\n'));
    for (const line of ['聞き取りの答えを見せて', '聞き取りの答えを教えて', '最初の答えを確認したい', '私の回答を見せてください。', '聞き取りの内容を教えて', '自分の答えは？', 'わたしの答えは何だっけ']) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, plan(t.state)], line).toEqual([`聞き取りの答えは、次のとおりです (→ の後ろは、直すときの言い方)。${list}`, same.suggestions, plan(PLAN)]);
    }
    expect(list.split('\n').filter((v) => v.startsWith('・')).map((v) => v.slice(1, v.indexOf(':')))).toEqual(['目標', '理由', '期限', '1 日に使える時間', '指標', '障害']);
  });

  it('答えを変えた後は、変えた後の答えを言う', () => {
    expect(say(say(PLAN, '理由を変える: 自由な時間を作る').state, '理由は？').text.startsWith('いまの理由は、「自由な時間を作る」です。')).toBe(true);
    expect(say(say(PLAN, '使える時間を 90分に変える').state, '使える時間は？').text.startsWith('いま 1 日に使える時間は、90 分です。直すなら、「使える時間を 60分に変える」')).toBe(true);
  });

  it('確認中に尋ねた後の「はい」では、確定しない', () => {
    expect(coachTurn(say(REVIEW, '目標は何？').state, 'はい', TODAY)?.state?.phase).toBe('review');
  });

  it('ほかの話は、読まない (別の問い・ほかの人の答え・何の時間かを言わない問い・言い切らない話・続きの在る話)', () => {
    for (const line of ['目標は高い？', '目標は何がいい？', '期限はいつがいい？', '目標を教えてくれる人', '時間は？', '田中さんの目標は？', '目標', '期限は', '目標は', '今月の目標は？', '目標は何？と聞かれた', 'ついでに目標は何？', '目標は何にすればいい？', '答え', '答えは合ってる？', '問題の答えを教えて', '答えを教えて', '答えを見せて', '答えは？', '回答を見せて', 'ついでに聞き取りの答えを見せて', '期限は守れる？', '目標を教えてあげたい']) {
      for (const base of [PLAN, REVIEW]) {
        const t = coachTurn(base, line, TODAY);
        expect(t === null || t.state === null ? [plan(base), false] : [plan(t.state), /^いま(?:の| 1 日)|^聞き取りの答えは/u.test(t.text)], line).toEqual([plan(base), false]);
      }
    }
    // 前からの読みは、そのまま。
    expect(say(PLAN, '今日の予定を教えて').text.startsWith(`📅 ${TODAY} の予定`)).toBe(true);
    expect(say(PLAN, '目標を間違えた').text.startsWith(`${NOT_CHANGED}いまの目標は、`)).toBe(true);
  });

  it('聞き取りの途中は、答えとして受け取らない (質問の説明は goalCoachStepAsk.test.ts)', () => {
    const asking = talk(null, SEED.slice(0, 3));
    expect(say(asking, '理由は？').state.answers.why).toBeUndefined();
  });
});
