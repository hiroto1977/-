/**
 * ゴールコーチ: **「目的」と呼んで、理由の答えを直す話** (「目的を変える: …」「目的を変えたい」「目的を間違えた」) (2026-12-28)。
 *
 * 直す前は、コーチが応えなかった (聞き取りの途中は、「目的を間違えた」が、そのまま答えになっていた)。
 * 「目的」は、理由の質問 (計画のいちばん上に出る「何のため」) のこと。「理由」と言ったときと、同じに読む。
 *
 * - 頭の字が同じ「目標」の話は、前からどおり目標の話として読む。
 * - 「目的地を変えたい」「目的を変えないで」「目的は何がいい？」は、読まない (「目的は何？」には、いまの理由を答える —— `goalCoachAnswerShow.test.ts`)。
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
/** 返事と、変わった後の計画。 */
const got = (t: CoachTurn & { readonly state: CoachState }): readonly [string, readonly string[], string] => [t.text, t.suggestions, JSON.stringify(t.state)];

describe('ゴールコーチ: 「目的」と呼んで、理由の答えを直す話', () => {
  it('★ 「目的を変える: …」は、理由を変える (「理由を変える: …」と同じ。直す前は、コーチが応えなかった)', () => {
    for (const base of [PLAN, REVIEW]) {
      const t = say(base, '目的を変える: 家族と過ごす');
      expect(t.state.answers.why).toBe('家族と過ごす');
      expect(t.text.startsWith('🌱 理由を「家族と過ごす」に変えました (前は「家族との時間を増やす」)。')).toBe(true);
      for (const [line, same] of [['目的を変える: 家族と過ごす', '理由を変える: 家族と過ごす'], ['目的を直してください： 自由な時間', '理由を直してください： 自由な時間'], ['目的を書き換えて:のんびり暮らす', '理由を書き換えて:のんびり暮らす']] as const) {
        expect(got(say(base, line)), line).toEqual(got(say(base, same)));
      }
      // すぐ次の「元に戻して」で戻る。
      expect(say(t.state, '元に戻して').state.answers.why).toBe('家族との時間を増やす');
    }
  });

  it('★ 「目的を変えたい」「目的を間違えた」には、いまの理由と、直す言い方を答える (何も変えない)', () => {
    for (const base of [PLAN, REVIEW]) {
      for (const [line, same] of [['目的を変えたい', '理由を変えたい'], ['目的を間違えた', '理由を間違えた'], ['目的の質問に戻って', '理由の質問に戻って'], ['目的の答えを直したい。', '理由の答えを直したい。']] as const) {
        const t = say(base, line);
        expect(got(t), line).toEqual(got(say(base, same)));
        expect([t.text.startsWith('まだ何も変えていません。いまの理由は、「家族との時間を増やす」です。'), t.state.answers.why], line).toEqual([true, '家族との時間を増やす']);
      }
    }
  });

  it('★ 聞き取りの途中の「目的を間違えた」は、理由の質問へ戻る (直す前は、そのまま答えになっていた)', () => {
    const asking = talk(null, SEED.slice(0, 5));
    expect(Object.keys(asking.answers)).toEqual(['goal', 'why', 'due']);
    const t = say(asking, '目的を間違えた');
    expect([Object.keys(t.state.answers), t.text.startsWith('「目的」の質問に戻りました (前の答え「家族との時間を増やす」は消しました。')]).toEqual([['goal', 'due'], true]);
    expect(JSON.stringify(t.state)).toBe(JSON.stringify(say(asking, '理由を間違えた').state));
    // まだ聞いていないときは、何も変えない。
    const early = talk(null, SEED.slice(0, 2));
    const e = say(early, '目的の質問に戻って');
    expect([e.text.startsWith('「目的」は、この後で聞く質問です。何も変えていません。'), JSON.stringify(e.state.answers)]).toEqual([true, '{}']);
  });

  it('頭の字が同じ「目標」の話は、目標の話のまま', () => {
    const asking = talk(null, SEED.slice(0, 5));
    expect(Object.keys(say(asking, '目標を間違えた').state.answers)).toEqual(['why', 'due']);
    expect(say(PLAN, '目標を間違えた').text.includes('いまの目標は、「売上を月100万円にする」です。')).toBe(true);
    expect(say(PLAN, 'ゴールを間違えた').text.includes('いまの目標は、')).toBe(true);
  });

  it('ほかの話は、読まない (ほかの言葉・打ち消し・問い)', () => {
    for (const line of ['目的地を変えたい', '目的を変えないで', '目的は何がいい？', '目的地を教えて', '旅の目的を変えたい', '目的を変えるか迷う', '目的地を変える: 京都', '旅の目的を変える: 観光']) {
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    }
  });
});
