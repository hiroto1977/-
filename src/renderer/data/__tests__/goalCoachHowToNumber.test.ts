/**
 * ゴールコーチ: **番号を付けた使い方の問い** (「#4 の時間を変えるには？」「#4 の期日の変え方を教えて」「#4 を消す方法を教えて」) (2026-12-28)。
 *
 * 直す前は、番号を言った使い方の問いに、コーチが応えなかった (計画を知らない係へ回っていた)。番号を言わない問い (「時間を変えるには？」) には、前から答える。
 *
 * - 番号を 1 つ言った問いには、何も変えずに、**その番号の言い方だけ**を答える (「使える時間を2時間に変えて」のような、その番号の話でない言い方は並べない)。
 * - 並べる言い方は、いまの計画でそのまま話すと効く物だけ。日付・時間・名前は例なので、例だと断る。例の言い方を、押すと行うボタンにはしない。
 * - 「今日だけ外すには？」には、計画から外す言い方を並べない。「#4 の期日を消す方法は？」(タスクそのものを外す話ではない) は、読まない。
 * - 番号が 2 つ以上・計画に無い番号・タスクでない番号・ほかの物の名前が在る話は、読まない。前からの読み (「#4 を完了にするには？」「#4 を計画から外すには？」) は、そのまま。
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
const DONE4 = talk(PLAN, ['#4 完了']);
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
const HEAD4 = '#4 「直近 3 か月の売上と費用を一覧にする」は、こう話すと、できます';
const SAMPLE = ' (日付・時間・名前は例です。変えたい値に替えて話してください)';
/** 返事に並んだ言い方 (「・呼び名: 「言い方」」の、言い方)。 */
const saysIn = (text: string): string[] => [...text.matchAll(/^・[^\n]*?: 「([^」\n]+)」$/gmu)].map((m) => String(m[1]));
/** 「`line`」と話すと、計画・今日の予定・聞いたままの事のどれかが変わるか。 */
const works = (state: CoachState, line: string): boolean => {
  const next = coachTurn(state, line, TODAY)?.state ?? null;
  return next !== null && (kept(next) !== kept(state) || JSON.stringify(next.dueFor ?? null) !== JSON.stringify(state.dueFor ?? null));
};

describe('ゴールコーチ: 番号を付けた使い方の問い', () => {
  it('標本: 番号を言わない問いには、前から答える (例の番号と、番号の話でない言い方も並ぶ)', () => {
    const t = say(PLAN, '時間を変えるには？');
    expect(t.text).toBe('こう話すと、できます (例の番号は、いまの計画の物です。番号は「全体を見せて」で分かります)。\n・タスクの時間を変える: 「#4 を 15分にする」\n・1 日に使える時間を変える: 「使える時間を2時間に変えて」\n・今日だけ短くする: 「今日は30分だけ」');
    expect(kept(t.state)).toBe(kept(PLAN));
  });

  it('★ 「#5 の時間を変えるには？」には、何も変えずに、その番号の言い方だけを答える', () => {
    const t = say(PLAN, '#5 の時間を変えるには？');
    expect(t.text).toBe(`#5 「一番大きい費用を 3 つ書き出す」は、こう話すと、できます${SAMPLE}。まだ何も変えていません。\n・タスクの時間を変える: 「#5 を 15分にする」`);
    expect([kept(t.state), t.state.dueFor]).toEqual([kept(PLAN), undefined]);
    // 例の言い方を、押すと行うボタンにしない (例の値で変えてしまう)
    expect(t.suggestions).toEqual(['全体を見せて', '今日の予定']);
    // いまの時間が 15 分のタスクには、15 分にする言い方を勧めない (変わらない言い方になる)
    expect(saysIn(say(PLAN, '#10 の時間を変えるには？').text)).toEqual(['#10 を 30分にする']);
  });

  it('★ 期日・名前・完了・外す話も、その番号の言い方で答える。並べた言い方は、どれもそのまま話すと効く', () => {
    const due = say(PLAN, '#8 の期日を変えるには？');
    expect(due.text).toBe(`#8 「打ち手の候補を 5 つ書く」は、こう話すと、できます${SAMPLE}。まだ何も変えていません。\n・いまの期日から延ばす: 「#8 を1週間延ばして」\n・日を決める: 「#8 の期日を変える: 2026-12-31」`);
    expect(say(PLAN, '#4 を消す方法を教えて').text).toBe(`${HEAD4}。まだ何も変えていません。\n・計画から外す: 「#4 を計画から外す」\n・今日だけ外す: 「今日は #4 をやらない」`);
    expect(saysIn(say(PLAN, '#4 の名前の変え方を教えて').text)).toEqual(['#4 の名前を変える: 見積書を送る']);
    // 「#4 のタスク」「#4 の件」と呼んでも、同じ
    for (const line of ['#4 のタスクを消す方法は？', '#4 の件を消すには？']) expect(saysIn(say(PLAN, line).text), line).toEqual(['#4 を計画から外す', '今日は #4 をやらない']);
    expect(saysIn(say(PLAN, '#4 を完了にする方法は？').text)).toEqual(['#4 完了', '#4 できなかった']);
    expect(saysIn(say(PLAN, '#4 の期日と時間を変えるには？').text)).toEqual(['#4 を1週間延ばして', '#4 の期日を変える: 2026-12-31', '#4 を 15分にする']);
    const lines = ['#4 の時間を変えるには？', '#4 の期日を変えるには？', '#4 の期日を延ばすには？', '#4 の期日の変え方を教えて', '#4 の名前を変えるには？', '#4 の名前を変える方法は？', '#4 を消す方法を教えて', '#4 を削除する方法は？', '#4 を今日だけ外すには？', '#4 の時間はどうすれば変えられる？', '#4 って時間どうやって変えるの', '#4の時間の変え方', '#12 の期日を早めるには？', '#18 の締め切りをずらす方法は？', '#4 が終わったらどうすればいい？'];
    for (const line of lines) {
      const t = say(PLAN, line);
      const id = Number(/#([0-9]+)/u.exec(line)?.[1]);
      const says = saysIn(t.text);
      expect(kept(t.state), line).toBe(kept(PLAN));
      expect(t.text.startsWith(`#${id} 「`), line).toBe(true);
      expect(t.text.includes('まだ何も変えていません。'), line).toBe(true);
      expect(says.length, line).toBeGreaterThan(0);
      for (const v of says) expect([v.includes(`#${id}`), works(PLAN, v)], `${line} → ${v}`).toEqual([true, true]);
      expect(t.suggestions.some((v) => says.includes(v)), line).toBe(false);
    }
  });

  it('★ 番号の言い方 (「4番」) と、題を添えた問いも、同じ答え', () => {
    const base = say(PLAN, '#4 の時間を変えるには？').text;
    expect(base).toBe(`${HEAD4}${SAMPLE}。まだ何も変えていません。\n・タスクの時間を変える: 「#4 を 15分にする」`);
    for (const line of ['4番の時間を変えるには？', '#4 直近 3 か月の売上と費用を一覧にする の時間を変えるには？', '#4 のタスクの時間を変えるには？', '#4「直近 3 か月の売上と費用を一覧にする」の時間を変えるには？']) expect(say(PLAN, line).text, line).toBe(base);
  });

  it('★ 「今日だけ外すには？」には、計画から外す言い方を並べない。例の値が無い答えには、例だと断らない', () => {
    const t = say(PLAN, '#4 を今日だけ外すには？');
    expect(t.text).toBe(`${HEAD4}。まだ何も変えていません。\n・今日だけ外す: 「今日は #4 をやらない」`);
    expect(saysIn(say(PLAN, '#4 を今日は休むにはどうすればいい？').text)).toEqual(['今日は #4 をやらない']);
  });

  it('★ タスクそのものを外す話でない「消す」(「#4 の期日を消す方法は？」) と、ほかの物の話は、読まない', () => {
    for (const line of ['#4 の期日を消す方法は？', '#4 のメモを消すには？', '#4 の請求書を消すには？', '#4 を Slack に送るには？', '#4 を早く片付けるコツは？', '#4 の担当を変えるには？', '#4 を分けるには？']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });

  it('★ 番号が 2 つ・計画に無い番号・タスクでない番号は、読まない', () => {
    for (const line of ['#4 と #5 の時間を変えるには？', '#4 と #5 の期日を変える方法は？', '#99 の時間を変えるには？', '#3 の期日を変えるには？', '#2 の期日を変えるには？']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    // 計画の確認中の、タスクでない番号 (段階 #3・目的 #1) に、「確定した後にできます」と答えない (確定しても、段階の時間や名前は変えられない)
    for (const line of ['#3 の時間を変えるには？', '#3 を消す方法は？', '#1 の名前を変えるには？']) expect(say(REVIEW, line).text.startsWith('計画の確認中です。'), line).toBe(true);
  });

  it('★ 効く言い方が無いとき (済んだタスクの時間・期日) は、今までどおりコーチが応えない。済んだタスクを外す言い方は答える', () => {
    for (const line of ['#4 の時間を変えるには？', '#4 の期日を変えるには？']) expect(coachTurn(DONE4, line, TODAY), line).toBeNull();
    expect(saysIn(say(DONE4, '#4 を消す方法を教えて').text)).toEqual(['#4 を計画から外す']);
    expect(saysIn(say(DONE4, '#5 の時間を変えるには？').text)).toEqual(['#5 を 15分にする']);
  });

  it('★ 計画の確認中: 使える言い方だけを答える。使えない事は、確定した後だと答え、その後の「はい」で確定しない', () => {
    const t = say(REVIEW, '#4 を消す方法を教えて');
    expect(t.text).toBe(`${HEAD4}。まだ何も変えていません。\n・計画から外す: 「#4 を計画から外す」`);
    expect([t.state.phase, kept(t.state)]).toEqual(['review', kept(REVIEW)]);
    for (const line of ['#4 の時間を変えるには？', '#4 の名前を変えるには？', '#4 を今日だけ外すには？']) {
      const later = say(REVIEW, line);
      expect([later.text, later.state.phase], line).toEqual(['その事は、計画を確定した後にできます (「進めて」で確定します)。', 'review']);
      expect(say(later.state, 'はい').state.phase, line).toBe('review');
    }
  });

  it('前からの読みは、そのまま (「#4 を完了にするには？」「#4 を計画から外すには？」「#4 の時間を変えたい」)', () => {
    expect(say(PLAN, '#4 を完了にするには？').text).toBe('まだ何も変えていません。\n#4 「直近 3 か月の売上と費用を一覧にする」は、いま未完了です。終わったら「#4 完了」、進まないときは「#4 できなかった」と話してください。');
    expect(say(PLAN, '#4 を計画から外すには？').text.startsWith('まだ何も変えていません。#4 「直近 3 か月の売上と費用を一覧にする」を計画から外しますか？')).toBe(true);
    expect(say(PLAN, '#4 の時間を変えたい').text.startsWith('#4 「直近 3 か月の売上と費用を一覧にする」は、いま 40分 です。何分にしますか？')).toBe(true);
    expect(say(REVIEW, '#4 の期日を変えるには？').text.startsWith('#4 「直近 3 か月の売上と費用を一覧にする」の期日 (いまは 2027-02-08) をいつにしますか？')).toBe(true);
  });
});
