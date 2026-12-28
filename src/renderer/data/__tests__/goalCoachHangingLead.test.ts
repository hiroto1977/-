/**
 * ゴールコーチ: **番号の前の日の言葉が、文を切らずに別の番号の話へ続く形** (「できたら今日中に#5やりたい」「明日 #5 完了」) (2026-12-28)。
 *
 * 直す前は、期日を聞いたままのとき (「#4 の期日を変えたい」「#4 ができなかった」「#4 を明日にしてもいい？」の後・動かした直後)、
 * 番号の前の日の言葉を、聞いていたタスク (#4) への答えとして読み、**#4 の期日をその日に変えていた** (話は #5 のこと)。
 *
 * - 日の言葉が、切れ目無しに別の番号の話へ続くときは、後ろの番号の話に掛かる —— 何も聞いていないときと同じ返事をする。#4 の期日は変えない。
 * - 「…までに、」「…まで、」は、読点が在っても後ろに掛かる (締め切りの言い方)。
 * - 読点で切った形 (「明日、#5 は完了」)・文を切った形・述べ終えた形 (「明日にして #5 は完了」)・返事の言葉 (「それで #5 も…」「そのままで #5 完了」) は、今までどおり答えとして読む。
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
const ASKED = talk(PLAN, ['#4 の期日を変えたい']);
const due = (s: CoachState, id: number): string | null => s.nodes.find((n) => n.id === id)?.due ?? null;
const done = (s: CoachState, id: number): boolean => s.nodes.find((n) => n.id === id)?.done === true;
const WAS = '2027-02-08';
/** 何も聞いていないときと同じ返事で、#4 の期日はそのまま。 */
const likePlain = (asked: CoachState, plain: CoachState, line: string): void => {
  const [a, p] = [coachTurn(asked, line, TODAY), coachTurn(plain, line, TODAY)];
  expect(a?.text ?? null, line).toBe(p?.text ?? null);
  expect(due(a?.state ?? asked, 4), line).toBe(due(asked, 4));
  expect(a?.text ?? '', line).not.toContain('📆 #4');
};
/** 日の言葉の終わり方 (1 つずつ)。どれも、直す前は #4 への答えとして読んでいた。 */
const LEADS = ['12/25', '明日', '来週', '来月', '来年', '3日後', '1週間', '月末', '来月の頭', '今日中', '3日以内', '来週の月曜', '来月上旬', '明日の朝', '明日の昼', '明日の夜', '明日頃', '明日に', '明日で', '明日から', '来週の', '明日ごろ', '3日くらい', '3日ぐらい', 'あした', 'あす', 'あさって', '明日まで', '明日までに', 'できたら今日中に'];

describe('ゴールコーチ: 日の言葉が、切れ目無しに別の番号の話へ続く形', () => {
  it('期日を聞いたままでも、聞いていたタスクの期日を変えない (何も聞いていないときと同じ返事)', () => {
    expect(due(ASKED, 4)).toBe(WAS);
    expect('📆 #4 「直近 3 か月の売上と費用を一覧にする」の期日を 2027-02-08 から 2026-12-25 に変えました。').toContain('📆 #4');
    for (const lead of LEADS) for (const gap of [' ', '']) for (const rest of ['#5 完了', '#5 を終わらせたい']) likePlain(ASKED, PLAN, `${lead}${gap}${rest}`);
    likePlain(ASKED, PLAN, 'できたら今日中に#5やりたいです');
  });

  it('「…までに、」「…まで、」は、読点が在っても後ろの番号の話に掛かる', () => {
    for (const line of ['明日までに、#5 完了', '月末まで、#5 を終わらせたい', '明日までに、 #5 と #6 を終わらせる']) likePlain(ASKED, PLAN, line);
  });

  it('原因を聞いたまま・「はい」を待ったまま・動かした直後・計画の確認中も、同じ', () => {
    const cause = talk(PLAN, ['#4 ができなかった']);
    for (const line of ['明日に #5 完了', 'できたら今日中に#5やりたいです', '明日までに、#5 完了']) likePlain(cause, PLAN, line);
    const yes = talk(PLAN, ['#4 を明日にしてもいい？']);
    for (const line of ['明日 #5 完了', '今日中に #5 を終わらせたい']) likePlain(yes, PLAN, line);
    const moved = talk(PLAN, ['#4 を1週間延ばして']);
    expect(due(moved, 4)).toBe('2027-02-15');
    const more = say(moved, 'もう1週間 #5 完了');
    expect([due(more.state, 4), done(more.state, 5)]).toEqual(['2027-02-15', true]);
    const review = talk(REVIEW, ['#4 の期日を変えたい']);
    for (const line of ['明日に #5 完了', '明日までに、#5 完了']) likePlain(review, REVIEW, line);
  });

  it('読点で切った形・文を切った形・述べ終えた形は、今までどおり答えとして読む (聞いていたタスクの期日を変えて、続きも行う)', () => {
    for (const line of ['明日、#5 は完了', '明日に、#5 は完了', '明日。#5 は完了', '明日にして #5 は完了', '明日です、#5は完了', '明日にして、#5 は完了']) {
      const t = say(ASKED, line);
      expect([due(t.state, 4), done(t.state, 5)], line).toEqual(['2026-12-25', true]);
      expect(t.text.startsWith('📆 #4 '), line).toBe(true);
    }
  });

  it('返事の言葉 (「それで」「その日で」「はい」「そのままで」) は、今までどおり返事として読む', () => {
    const yes = talk(PLAN, ['#4 を明日にしてもいい？']);
    for (const line of ['それで #5 も1週間延ばして', 'その日で #5 も1週間延ばして', 'はい #5 も1週間延ばして', 'はい。#5 も1週間延ばして']) {
      const t = say(yes, line);
      expect([due(t.state, 4), due(t.state, 5)], line).toEqual(['2026-12-25', '2027-02-15']);
    }
    const no = say(yes, 'そのままで #5 完了');
    expect([due(no.state, 4), done(no.state, 5)]).toEqual([WAS, true]);
    expect(no.text).toContain('#4 の期日は変えていません。');
  });

  it('聞いていたタスクの番号を言う話は、前からの読みのまま', () => {
    const t = say(ASKED, '明日までに #4 を終わらせたい');
    expect(due(t.state, 4)).toBe(WAS);
    expect(say(ASKED, '#4 を明日にして').text.startsWith('📆 #4 ')).toBe(true);
    expect(due(say(ASKED, '明日にして').state, 4)).toBe('2026-12-25');
  });
});
