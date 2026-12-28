/**
 * ゴールコーチ: **始めのほうと言う日の言葉** (「来週の頭」「3月の頭」「来月頭」「3月初旬」「週明け」) (2026-12-28)。
 *
 * 直す前は、「日付として読めませんでした」とだけ答えるか、コーチが応えなかった。
 *
 * - 日は決めない。何も変えずに、選べる日 (週は月・火・水曜、月は 1 日・5 日・10 日) を、押せる形で出す。
 * - 出す言い方は、そのまま話すと効く。
 * - 「早めて」「前倒しして」でも、同じに出す (週や月だけで言った形も)。
 * - 日の言葉ではない話 (「来月の頭金」「来週の頭にやります」) は読まない。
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
const AT_DUE = talk(null, SEED.slice(0, 4));
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const T4 = '#4 「直近 3 か月の売上と費用を一覧にする」';
const TAIL = 'ほかの日なら、「3月5日」のように日付で話してください。';
const WEEK: readonly (readonly [string, string])[] = [['来週の月曜', '2026年12月28日'], ['来週の火曜', '2026年12月29日'], ['来週の水曜', '2026年12月30日']];
const JAN: readonly (readonly [string, string])[] = [['1月1日', '2027年1月1日'], ['1月5日', '2027年1月5日'], ['1月10日', '2027年1月10日']];
const MAR: readonly (readonly [string, string])[] = [['3月1日', '2027年3月1日'], ['3月5日', '2027年3月5日'], ['3月10日', '2027年3月10日']];
/** 聞き返しの文と、押せる言い方。`line` の中の `span` を、日付に替えた言い方を並べる。 */
const asked = (line: string, span: string, days: readonly (readonly [string, string])[], task: string): readonly [string, readonly string[]] => {
  const says = days.map(([, day]) => line.replace(span, day));
  return [`まだ何も変えていません。${task}${span}のどの日にしますか？\n${days.map(([name], i) => `・${name}: 「${String(says[i])}」`).join('\n')}\n${TAIL}`, [...says, '今日の予定']];
};
const plan = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase]);

describe('ゴールコーチ: 始めのほうと言う日の言葉', () => {
  it('★ タスクの期日: 「来週の頭」「3月の頭」「週明け」は、変えずに、選べる日を出す (直す前は、読めないとだけ答えた)', () => {
    const cases: readonly (readonly [string, string, readonly (readonly [string, string])[]])[] = [
      ['#4 を来週の頭にして', '来週の頭', WEEK],
      ['#4 を来週頭にして', '来週頭', WEEK],
      ['#4 の期日を変える: 週明け', '週明け', WEEK],
      ['#4 を3月の頭に延ばして', '3月の頭', MAR],
      ['#4 を3月頭に延ばして', '3月頭', MAR],
      ['#4 を3月初旬に延ばして', '3月初旬', MAR],
      ['#4 を3月初頭に延ばして', '3月初頭', MAR],
      ['#4 を3月の初めに延ばして', '3月の初め', MAR],
      ['#4 を3月の始めに延ばして', '3月の始め', MAR],
      ['#4 を3月のはじめまで延ばして', '3月のはじめ', MAR],
      ['#4 の期日を変える: 来月頭', '来月頭', JAN],
      ['#4 を来月あたまにずらして', '来月あたま', JAN],
      ['#4 の期日を変える: 来月の 頭', '来月の 頭', JAN],
    ];
    for (const [line, span, days] of cases) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, plan(t.state)], line).toEqual([...asked(line, span, days, `${T4}を、`), plan(PLAN)]);
    }
  });

  it('★ コーチが応えなかった言い方 (「#4 を週明けにして」「#4 を来月のあたまにして」) にも、同じに出す', () => {
    const cases: readonly (readonly [string, string, readonly (readonly [string, string])[]])[] = [
      ['#4 を週明けにして', '週明け', WEEK],
      ['#4 の期日を週明けに変えて', '週明け', WEEK],
      ['#4 を来月のあたまにして', '来月のあたま', JAN],
      ['#4 を来月のはじめにして', '来月のはじめ', JAN],
    ];
    for (const [line, span, days] of cases) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, plan(t.state)], line).toEqual([...asked(line, span, days, `${T4}を、`), plan(PLAN)]);
    }
  });

  it('★ 出した言い方は、そのまま話すと効く', () => {
    const due = (line: string, pick: number): string | null | undefined => say(PLAN, String(say(PLAN, line).suggestions[pick])).state.nodes.find((n) => n.id === 4)?.due;
    expect([due('#4 を来週の頭にして', 0), due('#4 を来週の頭にして', 1), due('#4 を来週の頭にして', 2)]).toEqual(['2026-12-28', '2026-12-29', '2026-12-30']);
    expect([due('#4 を3月の頭に延ばして', 0), due('#4 を3月の頭に延ばして', 1), due('#4 を3月の頭に延ばして', 2)]).toEqual(['2027-03-01', '2027-03-05', '2027-03-10']);
    expect([due('#4 を週明けにして', 1), due('#4 を来月のあたまにして', 2), due('#4 を来週の頭に早めて', 0)]).toEqual(['2026-12-29', '2027-01-10', '2026-12-28']);
    expect(say(PLAN, String(say(PLAN, '期限を変える: 来月の頭').suggestions[1])).state.answers.due).toBe('2027-01-05');
  });

  it('★ 「早めて」「前倒しして」でも出す (週や月だけで言った形も。直す前は、読めないとだけ答えた)', () => {
    const cases: readonly (readonly [string, string, readonly (readonly [string, string])[]])[] = [
      ['#4 を来週の頭に早めて', '来週の頭', WEEK],
      ['#4 を週明けに前倒しして', '週明け', WEEK],
      ['#4 を来月の頭に早めて', '来月の頭', JAN],
      ['#4 を来月に早めて', '来月', [['1月1日', '2027年1月1日'], ['1月15日', '2027年1月15日'], ['1月末日', '2027年1月31日']]],
      ['#4 を来週に早めて', '来週', [['来週の月曜', '2026年12月28日'], ['来週の水曜', '2026年12月30日'], ['来週の金曜', '2027年1月1日']]],
    ];
    for (const [line, span, days] of cases) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, plan(t.state)], line).toEqual([...asked(line, span, days, `${T4}を、`), plan(PLAN)]);
    }
  });

  it('向きに合わない日は出さない (延ばすのに前の日・早めるのに後の日)。1 つも無ければ、元の答えのまま', () => {
    // #4 の期日は 2027-02-08。再来月 (2 月) の始めのほうで、延ばせるのは 10 日だけ。
    const one = say(PLAN, '#4 を再来月のはじめに延ばして');
    expect([one.text, one.suggestions]).toEqual(asked('#4 を再来月のはじめに延ばして', '再来月のはじめ', [['2月10日', '2027年2月10日']], `${T4}を、`));
    const none = say(PLAN, '#4 を週明けに延ばして');
    expect(none.text).toBe(`${T4}の期日 (いまは 2027-02-08) をいつにしますか？ 「#4 の期日を延ばす: 3日間」のように教えてください。`);
    const late = say(PLAN, '#4 を3月の頭に早めて');
    expect(late.text).toBe('#4 の期日 (いまは 2027-02-08) は、変えていません。「3月の頭」が、いまより前の日として読めませんでした。「#4 の期日を変える: 」に続けて、日付を話してください。');
    expect([plan(one.state), plan(none.state), plan(late.state)]).toEqual([plan(PLAN), plan(PLAN), plan(PLAN)]);
  });

  it('★ 目標の期限: 確認中も、進行中も、同じに出す', () => {
    for (const base of [REVIEW, PLAN]) {
      const t = say(base, '期限を変える: 来月の頭');
      expect([t.text, t.suggestions, plan(t.state)]).toEqual([...asked('期限を変える: 来月の頭', '来月の頭', JAN, ''), plan(base)]);
      const w = say(base, '期限を変える: 週明け');
      expect([w.text, w.suggestions]).toEqual(asked('期限を変える: 週明け', '週明け', WEEK, ''));
    }
  });

  it('★ 聞き取りの期限の質問でも、同じに出す (選ぶと、次の質問へ進む)', () => {
    const cases: readonly (readonly [string, string, readonly (readonly [string, string])[]])[] = [
      ['来週の頭', '来週の頭', WEEK],
      ['週明け', '週明け', WEEK],
      ['3月の頭', '3月の頭', MAR],
      ['3月初旬まで', '3月初旬', MAR],
      ['来月頭までに', '来月頭', JAN],
    ];
    for (const [line, span, days] of cases) {
      const t = say(AT_DUE, line);
      expect([t.text, t.suggestions, t.state.answers.due], line).toEqual([...asked(line, span, days, ''), undefined]);
    }
    expect(say(AT_DUE, String(say(AT_DUE, '3月の頭').suggestions[1])).state.answers.due).toBe('2027-03-05');
  });

  it('頭と言わない形は、前のまま (週は月・水・金曜、月は 1 日・15 日・末日)', () => {
    const m = say(PLAN, '#4 を3月に延ばして');
    expect([m.text, m.suggestions]).toEqual(asked('#4 を3月に延ばして', '3月', [['3月1日', '2027年3月1日'], ['3月15日', '2027年3月15日'], ['3月末日', '2027年3月31日']], `${T4}を、`));
    const w = say(PLAN, '期限を変える: 来週');
    expect([w.text, w.suggestions]).toEqual(asked('期限を変える: 来週', '来週', [['来週の月曜', '2026年12月28日'], ['来週の水曜', '2026年12月30日'], ['来週の金曜', '2027年1月1日']], ''));
  });

  it('日の言葉ではない話は、読まない (コーチが応えないまま・計画も変えない)', () => {
    for (const line of ['#4 は来月の頭金の話', '来週の頭にやります', '週明けにやります', '3月の頭痛がひどい', '来月の頭は忙しい', '#4 を週明けの月曜にして', '週明けにして']) {
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    }
    // 聞き取りでは、日として読めないと答える (選ぶ日は出さない)。
    const loan = say(AT_DUE, '3月の頭金を払う');
    expect([loan.text.startsWith('期限を日付として読めませんでした。'), loan.text.includes('のどの日にしますか'), loan.state.answers.due]).toEqual([true, false, undefined]);
    // 無い月には、選ぶ日を出さない。
    const bad = say(PLAN, '#4 を13月の頭に延ばして');
    expect([bad.text.includes('日付として読めませんでした'), bad.text.includes('のどの日にしますか'), plan(bad.state)]).toEqual([true, false, plan(PLAN)]);
  });

  it('計画の確認中の、タスクの期日の話は、前のまま (確定してから)', () => {
    const t = say(REVIEW, '#4 を週明けにして');
    expect([t.text.startsWith('計画の確認中です。'), plan(t.state)]).toEqual([true, plan(REVIEW)]);
  });

  it('★ どの言い方でも、計画は変わらない', () => {
    const heads = ['の頭', '頭', 'の初め', 'のはじめ', 'のあたま', '初旬', '初頭'];
    const frames = ['#4 を{}にして', '#4 を{}に延ばして', '#4 を{}に早めて', '#4 を{}まで延ばして', '#4 の期日を変える: {}', '期限を変える: {}', '#4 を{}にずらして', '{}にして', '{}', '#4 を{}にお願い', '#4 は{}でお願いします', '#4 を{}までに変えて', '#4 を30分にして、{}'];
    for (const base of [PLAN, REVIEW]) {
      for (const frame of frames) {
        for (const span of [...['来週', '再来週', '来月', '再来月', '3月', '12月'].flatMap((b) => heads.map((h) => `${b}${h}`)), '週明け']) {
          const line = frame.replace('{}', span);
          const t = coachTurn(base, line, TODAY);
          if (t !== null && t.state !== null) expect(plan(t.state), line).toBe(plan(base));
        }
      }
    }
  });
});
