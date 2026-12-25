/**
 * ゴールコーチ: **日の言い方** (「来週の月曜」「今週末」「3月上旬」「年度末」) を日付に替えて読む (2026-12-25)。
 *
 * 週は月曜に始まる。1 日に決まらない「週末」「週中」「上旬」「中旬」「下旬」「年度末」「2週間後の月曜」は、計画を変えずに、終わりの日でよいかを聞く。
 * 過ぎた日と、今日と同じ曜日は決まらないので、変えずに聞く。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, parseDue, type CoachState } from '../goalCoach';

const talk = (from: CoachState | null, lines: readonly string[], today: string): CoachState => lines.reduce<CoachState | null>((s, line) => coachTurn(s, line, today)?.state ?? s, from) as CoachState;
/** 目標の期限が 1 年後の計画 (2026-12-24 は木曜)。 */
const PLAN = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '1年後', '1時間', '月次の売上', 'なし', '進めて'], '2026-12-24');
/** その文で変わった期日。 */
function dues(line: string, today: string): string {
  const t = coachTurn(PLAN, line, today);
  if (t === null) return '応えない';
  return (t.state?.nodes ?? []).filter((n) => n.due !== PLAN.nodes.find((o) => o.id === n.id)?.due).map((n) => `${n.id}=${String(n.due)}`).join('・') || '変えない';
}

const ROWS: readonly (readonly [today: string, line: string, want: string])[] = [
  // 木曜
  ['2026-12-24', '#4 を来週の月曜にして', '4=2026-12-28'],
  ['2026-12-24', '#4 は今週の金曜日にして', '4=2026-12-25'],
  ['2026-12-24', '#4 を金曜にして', '4=2026-12-25'],
  ['2026-12-24', '#4 を次の月曜にして', '4=2026-12-28'],
  ['2026-12-24', '#4 を再来週の水曜にして', '4=2027-01-06'],
  ['2026-12-24', '#4 の期日を変える: 来週の金曜', '4=2027-01-01'],
  ['2026-12-24', '売上の一覧を来週の月曜にして', '4=2026-12-28'],
  ['2026-12-24', '#4 を来週の月曜、#5 を来週の金曜にして', '4=2026-12-28・5=2027-01-01'],
  // 日曜 (週の終わり)
  ['2026-12-27', '#4 を来週の月曜にして', '4=2026-12-28'],
  ['2026-12-27', '#4 を月曜にして', '4=2026-12-28'],
  // 月曜
  ['2026-12-28', '#4 を来週の月曜にして', '4=2027-01-04'],
  ['2026-12-28', '#4 を日曜にして', '4=2027-01-03'],
  // 決まらない日は変えない: 過ぎた日・今日と同じ曜日・週や月だけ
  ['2026-12-24', '#4 を今週の月曜にして', '変えない'],
  ['2026-12-24', '#4 を木曜にして', '変えない'],
  ['2026-12-24', '#4 を来週にして', '変えない'],
  ['2026-12-24', '#4 を来月にして', '変えない'],
  // これからの話は、確かめる
  ['2026-12-24', '#4 は来週の月曜にやります', '変えない'],
  // 期日の話ではない
  ['2026-12-24', '#4 は来週の月曜に会議がある', '応えない'],
];

describe('ゴールコーチ: 日の言い方', () => {
  it('標本: #4 の期日と目標の期限', () => {
    expect([PLAN.answers.due, PLAN.phase]).toEqual(['2027-12-24', 'active']);
  });

  it.each(ROWS)('%s に「%s」→ %s', (today, line, want) => {
    expect(dues(line, today)).toBe(want);
  });

  it.each([
    ['#4 を今週末にして', '#4 を2026年12月27日にして', '2026-12-27'],
    ['#4 を来週中にして', '#4 を2027年1月3日にして', '2027-01-03'],
    ['#4 を1月上旬にして', '#4 を2027年1月10日にして', '2027-01-10'],
    ['#4 を来月中旬にして', '#4 を2027年1月20日にして', '2027-01-20'],
    ['#4 を2月下旬にして', '#4 を2027年2月28日にして', '2027-02-28'],
    ['#4 を2週間後の月曜にして', '#4 を2027年1月4日にして', '2027-01-04'],
    ['#4 を年度末にして', '#4 を2027年3月31日にして', '2027-03-31'],
    ['売上の一覧を3月上旬にして', '売上の一覧を2027年3月10日にして', '2027-03-10'],
  ])('★ 1 日に決まらない「%s」は変えずに、「%s」でよいかを聞く', (line, say, want) => {
    const t = coachTurn(PLAN, line, '2026-12-24');
    expect(t?.state).toEqual(PLAN);
    expect(t?.text).toContain(`これでよければ「${say}」`);
    expect(t?.suggestions[0]).toBe(say);
    expect(dues(say, '2026-12-24')).toBe(`4=${want}`);
  });

  it.each([
    ['#4 を来週にして', ['2026-12-28', '2026-12-30', '2027-01-01']],
    ['#4 は来週までに', ['2026-12-28', '2026-12-30', '2027-01-01']],
    ['#4 を再来週にして', ['2027-01-04', '2027-01-06', '2027-01-08']],
    ['#4 の期日を変える: 来月', ['2027-01-01', '2027-01-15', '2027-01-31']],
    ['売上の一覧を2月にして', ['2027-02-01', '2027-02-15', '2027-02-28']],
    // 過ぎた日は出さない
    ['#4 を12月にして', ['2026-12-31']],
    // 延ばす頼みなら、今の期日 (2027-03-26) より後だけ
    ['#4 を3月まで延ばして', ['2027-03-31']],
  ])('★ 「%s」は変えずに、選べる日を押せる形で出す', (line, days) => {
    const t = coachTurn(PLAN, line, '2026-12-24');
    expect(t?.text).toMatch(/^まだ何も変えていません。#4 「[^」]+」を、.+のどの日にしますか？\n・/u);
    expect(t?.state?.nodes).toEqual(PLAN.nodes);
    expect(t?.suggestions.at(-1)).toBe('今日の予定');
    const says = t?.suggestions.slice(0, -1) ?? [];
    for (const say of says) expect(t?.text).toContain(`「${say}」`);
    expect(says.map((say) => coachTurn(t?.state ?? null, say, '2026-12-24')?.state?.nodes.find((n) => n.id === 4)?.due)).toEqual(days);
  });

  it('続けて答えた「来月」にも、目標の期限にも、選べる日を出す。使える日が無い・これからの話なら出さない', () => {
    const today = '2026-12-24';
    const asked = coachTurn(talk(PLAN, ['#4 を延ばしたい'], today), '来月', today);
    expect(asked?.suggestions).toEqual(['2027年1月1日', '2027年1月15日', '2027年1月31日', '今日の予定']);
    expect(coachTurn(asked?.state ?? null, '2027年1月15日', today)?.state?.nodes.find((n) => n.id === 4)?.due).toBe('2027-01-15');
    const goal = coachTurn(PLAN, '期限を変える: 3月', today);
    expect(goal?.suggestions).toEqual(['期限を変える: 2027年3月1日', '期限を変える: 2027年3月15日', '期限を変える: 2027年3月31日', '今日の予定']);
    expect(coachTurn(PLAN, String(goal?.suggestions[1]), today)?.state?.answers.due).toBe('2027-03-15');
    for (const line of ['#4 を来週まで延ばして', '#4 は来週やります', '#4 を13月にして']) expect(coachTurn(PLAN, line, today)?.text, line).toContain('日付として読めませんでした');
    for (const line of ['#4 は来月の売上を見てから', '来週、会議があります', '#4 は3月の売上を使う']) expect(coachTurn(PLAN, line, today), line).toBeNull();
  });

  it('読んだ日付を、返事で言う', () => {
    expect(coachTurn(PLAN, '#4 を今週の月曜にして', '2026-12-24')?.text).toContain('2026-12-21');
    expect(coachTurn(PLAN, '#4 を来週の月曜にして', '2026-12-24')?.text).toContain('2026-12-28 に変えました');
  });

  it('目標の期限の答えと、期限の変更も同じに読む', () => {
    const today = '2026-12-24';
    for (const [text, want] of [['再来週の金曜', '2027-01-08'], ['来週の月曜まで', '2026-12-28'], ['年度末', null], ['3月上旬', null], ['今週末', null]] as const) expect(parseDue(text, today), text).toBe(want);
    const asked = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '再来週の金曜'], today);
    expect(asked.answers.due).toBe('2027-01-08');
    expect(coachTurn(PLAN, '期限を変える: 3月上旬', today)).toMatchObject({ state: PLAN, suggestions: ['期限を変える: 2027年3月10日', '今日の予定'] });
    // 前は「2週間後の月曜」を、曜日を落として 2 週間後 (木曜) にしていた
    expect(coachTurn(PLAN, '期限を変える: 2週間後の月曜', today)).toMatchObject({ state: PLAN, suggestions: ['期限を変える: 2027年1月4日', '今日の予定'] });
    expect(coachTurn(PLAN, '期限を変える: 2027年1月4日', today)?.state?.answers.due).toBe('2027-01-04');
  });

  it('足すタスクの題と、くり返しの曜日は替えない', () => {
    const added = talk(PLAN, ['追加: 来週の月曜に電話する'], '2026-12-24');
    expect(added.nodes[added.nodes.length - 1]?.title).toBe('来週の月曜に電話する');
    expect(talk(PLAN, ['追加: 棚卸しは来週の月曜'], '2026-12-24').nodes.at(-1)?.title).toBe('棚卸しは来週の月曜');
    expect(dues('#4 を毎週月曜にやる', '2026-12-24')).toBe('変えない');
  });
});
