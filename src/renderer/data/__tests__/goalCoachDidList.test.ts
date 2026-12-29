/**
 * ゴールコーチ: **済んだ物と、進みを尋ねる話** (「今日やったことは？」「先週終わったタスクは？」「どのくらい進んだ？」「順調？」「遅れてる？」) (2026-12-29)。
 *
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 *
 * - 済んだ物は、完了を記録した日で選んで、日の順に並べる。返事で、範囲の日付を言う。無ければ、いちばん新しい完了を言う。
 * - 習慣は、最後に済ませた日だけが残っているので、分けて言う。日の記録が無い完了は、件数だけを言う。
 * - 進みを尋ねる話は、前からの振り返り (「進捗は？」) と同じ答え。「遅れてる？」は、期日を過ぎた未完了の一覧と同じ答え。
 * - 何も変えない。報告 (「順調です」「遅れてる」) と、頼み (「今日やったことを記録して」) は、読まない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string, today = TODAY): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[], today = TODAY): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l, today).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
/** 済んだ日を置く (完了の日の並びを、1 つの場面で確かめる)。 */
const done = (days: Readonly<Record<number, string | null>>, from = PLAN): CoachState => ({
  ...from,
  nodes: from.nodes.map((n) => {
    const d = days[n.id];
    return d === undefined ? n : { ...n, done: n.repeat === undefined, ...(d === null ? {} : { doneOn: d }) };
  }),
});
const MANY = done({ 4: '2026-12-24', 5: '2026-12-23', 6: '2026-12-22', 8: '2026-12-21', 9: '2026-12-20', 10: '2026-12-14', 12: '2026-12-13', 13: '2026-12-01', 14: '2026-11-30', 16: '2026-11-01', 17: '2026-10-31' });
const ids = (line: string, s = MANY, today = TODAY): string => (say(s, line, today).text.split('\nほかに')[0]?.match(/☑ #[0-9]+/gu) ?? []).map((v) => v.slice(2)).join(' ');
const TAIL = ['今日の予定', '全体を見せて'];

describe('ゴールコーチ: 済んだ物を尋ねる話', () => {
  it('★ 「今日やったことは？」には、何も変えずに、今日完了した物を並べる', () => {
    const t = say(MANY, '今日やったことは？');
    expect([t.text, kept(t.state), t.state.dueFor, t.suggestions]).toEqual(['完了した日が 2026-12-24 のタスクは 1 件です (今日は 2026-12-24)。\n☑ #4 直近 3 か月の売上と費用を一覧にする (2026-12-24)', kept(MANY), undefined, TAIL]);
    for (const line of ['今日は何をやった？', '今日何した？', '今日は何ができた？', 'きょう終わったタスクは？', '本日完了したタスクを見せて', '今日やった事は？', '今日済ませたタスクは？', '今日片付けたタスクは？', '今日は何をやったっけ', '今日は何をしましたか', '今日中に終わったタスクは？', '今日終わらせたのは？', '「今日やったことは？」']) expect(say(MANY, line).text, line).toBe(t.text);
    // 言ったとおりに完了にした物も、出る
    expect(say(talk(PLAN, ['#5 完了']), '今日やったことは？').text).toContain('☑ #5 一番大きい費用を 3 つ書き出す (2026-12-24)');
  });

  it('★ 時期の範囲: 週は月曜から・今週と今月は今日まで・最近は 7 日。日の順に並べて、範囲の日付を言う', () => {
    for (const [line, want] of [['昨日何をやった？', '#5'], ['きのうやったことは？', '#5'], ['一昨日やったことは？', '#6'], ['おとといやったことは？', '#6'], ['今週終わったタスクは？', '#8 #6 #5 #4'], ['先週終わったタスクは？', '#10 #9'], ['今月やったことを教えて', '#13 #12 #10 #9 #8 #6 #5 #4'], ['先月やったことは？', '#16 #14'], ['最近終わったタスクは？', '#9 #8 #6 #5 #4']] as const) expect(ids(line), line).toBe(want);
    expect(say(MANY, '先週終わったタスクは？').text).toContain('完了した日が 2026-12-14〜2026-12-20 のタスクは 2 件です');
    expect(say(MANY, '最近終わったタスクは？').text).toContain('完了した日が 2026-12-18〜2026-12-24 のタスク');
    expect(say(MANY, '先月やったことは？', '2027-01-05').text).toContain('完了した日が 2026-12-01〜2026-12-31 のタスク');
    // 日曜は、その週の終わり
    expect(ids('今週終わったタスクは？', MANY, '2026-12-20')).toBe('#10 #9');
    // 同じ日は、番号の順
    expect(ids('今日やったことは？', done({ 9: TODAY, 4: TODAY, 12: TODAY }))).toBe('#4 #9 #12');
  });

  it('★ 無ければ、いちばん新しい完了を言う。日の記録が無い完了は、件数を言う', () => {
    expect(say(PLAN, '今日やったことは？').text).toBe('完了した日が 2026-12-24 のタスクは、ありません (今日は 2026-12-24)。');
    expect(say(done({ 4: '2026-12-10', 5: '2026-12-12' }), '今日やったことは？').text).toBe('完了した日が 2026-12-24 のタスクは、ありません (今日は 2026-12-24)。いちばん新しい完了は、#5 「一番大きい費用を 3 つ書き出す」の 2026-12-12 です。');
    expect(say(done({ 4: null, 5: null }), '今日やったことは？').text).toBe('完了した日が 2026-12-24 のタスクは、ありません (今日は 2026-12-24)。\nほかに、完了した日が記録されていない完了が 2 件あります。');
  });

  it('★ 習慣は、分けて言う (完了の件数に入れない)', () => {
    const h = talk(PLAN, ['#5 毎日やる', '#6 毎週やる', '#4 完了', '#5 完了']);
    expect(say(h, '今日やったことは？').text).toBe('完了した日が 2026-12-24 のタスクは 1 件です (今日は 2026-12-24)。\n☑ #4 直近 3 か月の売上と費用を一覧にする (2026-12-24)\n最後に済ませた日が、その間の習慣は 1 件です。\n☑ #5 一番大きい費用を 3 つ書き出す (2026-12-24)');
    expect(say(talk(PLAN, ['#5 毎日やる', '#5 完了']), '昨日何をやった？').text).toBe('完了した日が 2026-12-23 のタスクは、ありません (今日は 2026-12-24)。');
  });

  it('★ 12 件までは、ぜんぶ並べる。超えた分は、件数を言う', () => {
    const base = PLAN.nodes.find((n) => n.id === 4);
    if (base === undefined) throw new Error('#4 が無い');
    const grown = (n: number): CoachState => ({ ...PLAN, nodes: [...PLAN.nodes, ...Array.from({ length: n }, (_, i) => ({ ...base, id: 100 + i, title: `足した物 ${i}`, done: true, doneOn: TODAY }))] });
    const [full, over] = [say(grown(12), '今日やったことは？').text, say(grown(13), '今日やったことは？').text];
    expect([(full.match(/☑ #/gu) ?? []).length, full.includes('…ほか')]).toEqual([12, false]);
    expect([(over.match(/☑ #/gu) ?? []).length, over.endsWith('\n…ほか 1 件')]).toEqual([12, true]);
  });

  it('★ 計画の確認中も答える (確定しない)。期日を聞いたままのときは、聞いていた事を下ろす', () => {
    const t = say(REVIEW, '今日やったことは？');
    expect([t.state.phase, kept(t.state), t.suggestions]).toEqual(['review', kept(REVIEW), ['進めて', '全体を見せて']]);
    expect(say(t.state, 'はい').state.phase).toBe('review');
    const asking = talk(PLAN, ['#6 の期日を変えたい']);
    const answered = say(asking, '今日やったことは？');
    expect([asking.dueFor === undefined, answered.state.dueFor, kept(answered.state)]).toEqual([false, undefined, kept(PLAN)]);
  });

  it('報告・頼み・ほかの物の話は、読まない', () => {
    for (const line of ['今日やったことを記録して', '田中さんが今日やったことは？', '今日売れたものは？', '来週やったことは？', '今日は何を食べた？', '今日やったことは？とメールに書いて', '昨日の売上は？', '今日は何をやったか忘れた']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    expect(say(PLAN, '今日やることは？').text.startsWith('📅 2026-12-24 の予定')).toBe(true);
  });
});

describe('ゴールコーチ: 進みと遅れを尋ねる話', () => {
  it('★ 「どのくらい進んだ？」「今どんな状況？」「順調？」には、「進捗は？」と同じに答える', () => {
    const want = say(MANY, '進捗は？');
    expect(want.text.startsWith('📊 今週の振り返り')).toBe(true);
    for (const line of ['どのくらい進んだ？', 'どれくらい進んでる？', 'どれだけ進んだ？', '今どんな状況？', 'いまはどんな状態？', '今の状況は？', '今の状況を教えて', '計画の状況はどう？', '順調？', '順調ですか', '順調に進んでる？']) {
      const t = say(MANY, line);
      expect([t.text, t.suggestions, kept(t.state)], line).toEqual([want.text, want.suggestions, kept(MANY)]);
    }
  });

  it('★ 「遅れてる？」「遅れはある？」には、「期日を過ぎたタスクは？」と同じに答える', () => {
    const [none, late] = [say(PLAN, '期日を過ぎたタスクは？').text, say(PLAN, '期日を過ぎたタスクは？', '2027-02-10').text];
    expect([none, late.startsWith('期日を過ぎた未完了は 3 件です')]).toEqual(['期日を過ぎた未完了は、ありません。', true]);
    for (const line of ['遅れてる？', '遅れている？', '遅れていますか', '計画は遅れてる？', '今遅れてるの？', '遅れはある？', '遅れはありますか', '遅れは出てる？', '遅れているんですか？']) {
      expect(say(PLAN, line).text, line).toBe(none);
      expect(say(PLAN, line, '2027-02-10').text, line).toBe(late);
    }
  });

  it('報告と、ほかの物の話は、読まない', () => {
    for (const line of ['順調です', '順調', '順調に進んでいます。', '遅れてる', '遅れています', '電車が遅れてる？', '田中さんは遅れてる？', '会社はどんな状況？', '売上はどのくらい進んだ？', '順調な会社は？', '状況を田中さんに教えて']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });
});
