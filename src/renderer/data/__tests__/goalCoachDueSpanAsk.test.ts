/**
 * ゴールコーチ: **目標の期限を、週や月だけの言葉で、コロンを付けずに言った頼み** (「期限を来月にして」「締め切りを3月の頭に変えて」「期限を7月まで延ばして」) (2026-12-28)。
 *
 * 直す前は、計画の確認中は確認の案内だけを返し、進行中はコーチが応えなかった (「期限を変える: 来月」と、コロンを付けたときだけ、選べる日を出していた)。
 *
 * - 何も変えずに、選べる日を出す (日は決めない)。出す言い方は、そのまま話すと効く。
 * - 「延ばして」と言ったら、いまの期限より早い日は出さない (1 つも無ければ、前のまま)。
 * - 日付で言った頼み (「期限を7月24日にして」)・長さで言った頼み (「期限を1か月延ばして」) は、前からの読みのまま。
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
const TAIL = 'ほかの日なら、「3月5日」のように日付で話してください。';
const plan = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase]);
/** 聞き返しの文と、押せる言い方。 */
const asked = (span: string, verb: string, days: readonly (readonly [string, string])[]): readonly [string, readonly string[]] => {
  const says = days.map(([, day]) => `期限を${verb}: ${day}`);
  return [`まだ何も変えていません。${span}のどの日にしますか？\n${days.map(([name], i) => `・${name}: 「${String(says[i])}」`).join('\n')}\n${TAIL}`, [...says, '今日の予定']];
};
const JAN: readonly (readonly [string, string])[] = [['1月1日', '2027年1月1日'], ['1月15日', '2027年1月15日'], ['1月末日', '2027年1月31日']];
const MAR: readonly (readonly [string, string])[] = [['3月1日', '2027年3月1日'], ['3月15日', '2027年3月15日'], ['3月末日', '2027年3月31日']];
const MAR_HEAD: readonly (readonly [string, string])[] = [['3月1日', '2027年3月1日'], ['3月5日', '2027年3月5日'], ['3月10日', '2027年3月10日']];
const WEEK: readonly (readonly [string, string])[] = [['来週の月曜', '2026年12月28日'], ['来週の水曜', '2026年12月30日'], ['来週の金曜', '2027年1月1日']];
const JUL: readonly (readonly [string, string])[] = [['7月1日', '2027年7月1日'], ['7月15日', '2027年7月15日'], ['7月末日', '2027年7月31日']];
const AUG_HEAD: readonly (readonly [string, string])[] = [['8月1日', '2027年8月1日'], ['8月5日', '2027年8月5日'], ['8月10日', '2027年8月10日']];

describe('ゴールコーチ: 目標の期限を、週や月だけの言葉で、コロンを付けずに言った頼み', () => {
  it('★ 「期限を来月にして」は、何も変えずに、選べる日を出す (確認中も、進行中も。直す前は、確認の案内だけ・応えない)', () => {
    const cases: readonly (readonly [string, string, readonly (readonly [string, string])[]])[] = [
      ['期限を来月にして', '来月', JAN],
      ['期限を来月にしたい', '来月', JAN],
      ['期限は3月にしてください。', '3月', MAR],
      ['締め切りを来週に変えて', '来週', WEEK],
      ['締切を3月の頭に変更して', '3月の頭', MAR_HEAD],
      ['目標の期限を来月に変えたい', '来月', JAN],
      ['計画の期限を3月までにする', '3月', MAR],
      ['期限を来月へ変える', '来月', JAN],
    ];
    for (const base of [PLAN, REVIEW]) {
      for (const [line, span, days] of cases) {
        const t = say(base, line);
        const [text, chips] = asked(span, '変える', days);
        expect([t.text, t.suggestions.slice(0, days.length), plan(t.state)], line).toEqual([text, chips.slice(0, days.length), plan(base)]);
      }
    }
  });

  it('★ 「期限を7月まで延ばして」は、延ばす言い方で出す。いまの期限より早い日は、出さない', () => {
    // いまの期限は 2027-06-24。
    const cases: readonly (readonly [string, string, readonly (readonly [string, string])[]])[] = [
      ['期限を7月まで延ばして', '7月', JUL],
      ['期限を7月に延ばしたい', '7月', JUL],
      ['期限を7月までに伸ばして', '7月', JUL],
      ['締め切りを8月の頭まで延長してください', '8月の頭', AUG_HEAD],
      ['期限を7月へのばして', '7月', JUL],
      ['期限を7月まで延長したい', '7月', JUL],
    ];
    for (const [line, span, days] of cases) {
      const t = say(PLAN, line);
      const [text, chips] = asked(span, '延ばす', days);
      expect([t.text, t.suggestions.slice(0, days.length), plan(t.state)], line).toEqual([text, chips.slice(0, days.length), plan(PLAN)]);
    }
    // 6 月は、末日だけが、いまの期限より後。
    const june = say(PLAN, '期限を6月まで延ばして');
    expect(june.suggestions[0]).toBe('期限を延ばす: 2027年6月30日');
    expect(june.text.includes('6月1日')).toBe(false);
    // どの日も早いなら、前のまま (コーチが応えない)。
    expect(coachTurn(PLAN, '期限を来月まで延ばして', TODAY)).toBeNull();
  });

  it('★ 出した言い方は、そのまま話すと効く', () => {
    expect(say(PLAN, String(say(PLAN, '期限を来月にして').suggestions[1])).state.answers.due).toBe('2027-01-15');
    expect(say(REVIEW, String(say(REVIEW, '期限を3月の頭にして').suggestions[2])).state.answers.due).toBe('2027-03-10');
    expect(say(PLAN, String(say(PLAN, '期限を7月まで延ばして').suggestions[0])).state.answers.due).toBe('2027-07-01');
  });

  it('確認中に聞き返した後の「はい」では、確定しない', () => {
    expect(coachTurn(say(REVIEW, '期限を来月にして').state, 'はい', TODAY)?.state?.phase).toBe('review');
  });

  it('前からの読みは、そのまま (日付・長さで言った頼み・コロンを付けた頼み)', () => {
    expect(say(PLAN, '期限を7月24日にして').text.startsWith('目標の期限は、まだ変えていません (いまは 2027-06-24)。2027-07-24 にするなら')).toBe(true);
    expect(say(PLAN, '期限を3月上旬にして').text.includes('2027-03-10 にするなら')).toBe(true);
    expect(say(PLAN, '期限を1か月延ばして').state.answers.due).toBe('2027-07-24');
    expect(say(PLAN, '期限を延ばして').text.startsWith('どれだけ延ばしますか？')).toBe(true);
    expect(say(PLAN, '期限を変える: 来月').suggestions[0]).toBe('期限を変える: 2027年1月1日');
    expect(say(PLAN, '期限を変えたい').text.startsWith('変える内容をコロンの後ろに書いてください。')).toBe(true);
  });

  it('ほかの話は、読まない (打ち消し・ほかの言葉が付いた日・話の頭でない頼み・タスクの期日)', () => {
    for (const line of ['期限を来月にしないで', '期限を来月の田中さんにして', '期限を来月にしてと言われた', 'ついでに期限を来月にして', '期限を来月にするか迷う', '期限を来月か再来月にして', '彼の期限を来月にして', '期限を必ず来月にして', '期限を遅くとも3月にして', '期限を来月くらいにして']) {
      for (const base of [PLAN, REVIEW]) {
        const t = coachTurn(base, line, TODAY);
        expect(t === null || t.state === null ? [plan(base), false] : [plan(t.state), t.text.includes('のどの日にしますか')], line).toEqual([plan(base), false]);
      }
    }
    // タスクの期日の話は、タスクの話として読む (目標の期限の言い方は出さない)。
    const task = say(PLAN, '#4 の期日を来月にして');
    expect(task.suggestions.some((v) => v.startsWith('期限を'))).toBe(false);
  });
});
