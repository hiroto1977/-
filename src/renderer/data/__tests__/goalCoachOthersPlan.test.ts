/**
 * ゴールコーチ: **ほかの人・ほかの用事・ほかの日の予定を聞く話** (「田中さんの予定を教えて」「明日の会議の予定を教えて」「再来週の予定を教えて」) (2026-12-28)。
 *
 * 直す前は、「予定を教え」の字が在れば、どれにも今日の予定を見せていた (聞かれた事と違う答え)。
 *
 * - ほかの人・ほかの用事の予定は、コーチが応えない (コーチが持つのは、この計画の予定だけ)。
 * - もっと先の日 (「再来週」「来年」「月末」) の予定は、決まっていないと答える (「来週」「来月」と同じ)。
 * - 自分の今日の予定を聞く話 (「予定を教えて」「今日の予定を教えて」「私の予定を教えて」) は、前のまま。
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
const TODAY_HEAD = '📅 2026-12-24 の予定';
const WAIT = '今日の予定は、計画を確定した後に出せます。';

describe('ゴールコーチ: ほかの人・ほかの用事・ほかの日の予定を聞く話', () => {
  it('★ ほかの人・ほかの用事の予定には、今日の予定を見せない (直す前は、見せていた)', () => {
    const lines = ['田中さんの予定を教えて', '明日の会議の予定を教えて', '来月の出張の予定を教えてください', '今日の会議の予定を教えて', '納品の予定を教えて', '社長の予定を教えてもらえますか？', '子どもの学校の予定を教えて'];
    for (const line of lines) {
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
      // 確認中も、今日の予定の話としては答えない (計画は、そのまま)。
      const r = say(REVIEW, line);
      expect([r.text.includes(WAIT), r.state.phase, JSON.stringify(r.state.nodes)], line).toEqual([false, 'review', JSON.stringify(REVIEW.nodes)]);
    }
  });

  it('★ もっと先の日の予定は、決まっていないと答える (直す前は、今日の予定を見せていた)', () => {
    for (const day of ['再来週', '再来月', '来年', '今年', '月末', '年末', 'しあさって']) {
      for (const line of [`${day}の予定を教えて`, `${day}の予定は？`]) {
        const t = say(PLAN, line);
        expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual([`${day}の予定は、まだ決まっていません (予定は、その日に、期日の早い順で決めます)。\n明日の見込みは「明日の予定」、全体の期日は「全体を見せて」で見られます。`, ['今日の予定', '全体を見せて'], JSON.stringify(PLAN)]);
      }
    }
  });

  it('自分の今日の予定を聞く話は、前のまま', () => {
    for (const line of ['予定を教えて', '今日の予定を教えて', '本日の予定を教えて', 'この先の予定を教えて', 'タスクの予定を教えて', 'コーチの予定を教えて', 'わたしの予定を教えて', '私の予定を教えて', '自分の予定を教えてください', '今後の予定を教えて', 'これからの予定を教えて', '計画の予定を教えて', 'わたしの今日の予定を教えて', '田中さんの予定を教えて。今日の予定も', '今日のタスクは？', '今日やることを見せて', 'きょうの予定']) {
      expect(say(PLAN, line).text.startsWith(TODAY_HEAD), line).toBe(true);
    }
    // 「全体の予定」は、全体の木を見せる (前からの読み)。
    expect(say(PLAN, '全体の予定を教えて').text.startsWith('🌱 ')).toBe(true);
    for (const line of ['予定を教えて', '今日の予定を教えて', '私の予定を教えて']) {
      expect(say(REVIEW, line).text.startsWith(WAIT), line).toBe(true);
    }
  });

  it('明日・来週の予定の答えは、前のまま', () => {
    expect(say(PLAN, '明日の予定を教えて').text.startsWith('📅 明日 (2026-12-25) の予定の見込み')).toBe(true);
    expect(say(PLAN, '来週の予定を教えて').text.startsWith('来週の予定は、まだ決まっていません')).toBe(true);
  });
});
