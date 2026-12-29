/**
 * ゴールコーチ: **段階 (マイルストーン) と習慣を尋ねる話** (「マイルストーンは？」「次のマイルストーンはいつ？」「習慣は？」) (2026-12-29)。
 *
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。「習慣を見せて」には、習慣にする頼みとして番号を聞き返していた。
 *
 * - 段階は、計画に在る物をぜんぶ、期日と済んだタスクの数を添えて並べる。「次の」「今の」は、未完了のタスクが残る、いちばん早い段階だけ。
 * - 習慣は、今回の分が済んだかを添えて並べる。無ければ、作る言い方を文で言う (番号は例なので、押すと行うボタンにはしない)。
 * - 何も変えない。問いの形でない話・ほかの物の話・変える頼みは、読まない。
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
const STAGES = [
  '段階は 4 つです (今日は 2026-12-24)。',
  '🏁 現状の数字をつかむ (〜2027-02-08・タスク 3 件のうち 0 件が完了)',
  '🏁 効く施策を 1 つに絞る (〜2027-03-25・タスク 3 件のうち 0 件が完了)',
  '🏁 実行して測る (〜2027-05-10・タスク 3 件のうち 0 件が完了)',
  '🏁 振り返って次の一手を決める (〜2027-06-24・タスク 3 件のうち 0 件が完了)',
].join('\n');
const NOW = 'いまの段階は、「現状の数字をつかむ」です。期日は 2027-02-08 (あと 46 日)、タスク 3 件のうち 0 件が完了しています (今日は 2026-12-24)。';
const H4 = '☐ #4 直近 3 か月の売上と費用を一覧にする (40分・🔁毎日)';
const TAIL = ['今日の予定', '全体を見せて'];

describe('ゴールコーチ: 段階と習慣を尋ねる話', () => {
  it('★ 「マイルストーンは？」には、何も変えずに、段階をぜんぶ並べる', () => {
    const t = say(PLAN, 'マイルストーンは？');
    expect([t.text, kept(t.state), t.state.dueFor, t.suggestions]).toEqual([STAGES, kept(PLAN), undefined, TAIL]);
    for (const line of ['段階を見せて', '計画の段階は？', 'フェーズを教えて', 'マイルストーンはいくつ？', 'マイルストーンはいつ？', '中間目標は何？', '段階の一覧を見せて', 'マイルストーンの期日は？', 'マイルストーンはある？', '「マイルストーンは？」']) {
      expect(say(PLAN, line).text, line).toBe(STAGES);
    }
    // 済んだタスクは数え、習慣は数えない
    const some = say(talk(PLAN, ['#4 完了', '#5 毎日やる']), 'マイルストーンは？').text;
    expect(some).toContain('🏁 現状の数字をつかむ (〜2027-02-08・タスク 2 件のうち 1 件が完了)');
  });

  it('★ 「次のマイルストーンはいつ？」「今どの段階？」には、未完了のタスクが残る、いちばん早い段階だけを言う', () => {
    const t = say(PLAN, '次のマイルストーンはいつ？');
    expect([t.text, kept(t.state), t.suggestions]).toEqual([NOW, kept(PLAN), TAIL]);
    for (const line of ['今の段階は？', 'いまの段階は何？', '現在のフェーズを教えて', '直近のマイルストーンは？', '今どの段階？', 'いまはどの段階ですか', '次の段階はどれ？']) expect(say(PLAN, line).text, line).toBe(NOW);
    const second = talk(PLAN, ['#4 完了', '#5 完了', '#6 毎日やる', '#8 完了']);
    expect(say(second, '今の段階は？').text).toBe('いまの段階は、「効く施策を 1 つに絞る」です。期日は 2027-03-25 (あと 91 日)、タスク 3 件のうち 1 件が完了しています (今日は 2026-12-24)。');
    expect(say(PLAN, '今の段階は？', '2027-02-10').text).toContain('期日は 2027-02-08 (2 日過ぎています)、');
    const all = talk(PLAN, [4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
    expect(say(all, '次のマイルストーンは？').text).toBe('未完了のタスクが残る段階は、ありません (今日は 2026-12-24)。');
    const noDue: CoachState = { ...PLAN, nodes: PLAN.nodes.map((n) => (n.kind === 'milestone' ? { ...n, due: null } : n)) };
    expect(say(noDue, '今の段階は？').text).toContain('期日は 決まっていません、タスク 3 件のうち');
    expect(say(noDue, 'マイルストーンは？').text).toContain('🏁 現状の数字をつかむ (〜期日なし・');
  });

  it('★ 「習慣は？」には、習慣を並べて、今回の分が済んだかを言う', () => {
    const h = talk(PLAN, ['#4 毎日やる', '#5 毎週やる']);
    const t = say(h, '習慣は？');
    expect([t.text, kept(t.state), t.suggestions]).toEqual([`習慣は 2 件です (今日は 2026-12-24)。\n${H4}\n☐ #5 一番大きい費用を 3 つ書き出す (20分・🔁毎週)`, kept(h), TAIL]);
    for (const line of ['習慣を見せて', '習慣のタスクは？', '毎日やるタスクは？', '毎日やるタスクを見せて', '毎週のタスクは？', '繰り返しのタスクを見せて', '習慣はある？', '習慣の一覧を教えて', '「習慣を見せて」']) expect(say(h, line).text, line).toBe(t.text);
    const done = talk(h, ['#4 完了', '#5 完了']);
    expect(say(done, '習慣は？').text).toContain(`${H4} — 今回の分は済み\n☐ #5 `);
    expect(say(done, '習慣は？', '2026-12-25').text).toContain(`${H4}\n☐ #5 一番大きい費用を 3 つ書き出す (20分・🔁毎週) — 今回の分は済み`);
  });

  it('★ 習慣が無ければ、作る言い方を文で言う (ボタンにはしない。効かないときは言わない)', () => {
    const t = say(PLAN, '習慣は？');
    expect([t.text, t.suggestions]).toEqual(['習慣は、ありません。作るなら、「#4 毎日やる」のように話してください (番号は例です)。', TAIL]);
    expect(say(PLAN, '#4 毎日やる').state.nodes.find((n) => n.id === 4)?.repeat).toBe('daily');
    const all = talk(PLAN, [4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
    expect(say(all, '習慣は？').text).toBe('習慣は、ありません。');
  });

  it('★ 計画の確認中も答える (確定しない)。期日を聞いたままのときは、聞いていた事を下ろす', () => {
    const t = say(REVIEW, 'マイルストーンは？');
    expect([t.text, t.state.phase, kept(t.state), t.suggestions]).toEqual([STAGES, 'review', kept(REVIEW), ['進めて', '全体を見せて']]);
    expect(say(t.state, 'はい').state.phase).toBe('review');
    expect(say(REVIEW, '習慣は？').text).toBe('習慣は、ありません。');
    const asking = talk(PLAN, ['#6 の期日を変えたい']);
    for (const line of ['今の段階は？', '習慣は？']) {
      const answered = say(asking, line);
      expect([asking.dueFor === undefined, answered.state.dueFor, kept(answered.state)], line).toEqual([false, undefined, kept(PLAN)]);
    }
  });

  it('問いの形でない話・ほかの物の話・変える頼みは、読まない', () => {
    expect(say(PLAN, '習慣にして').text.startsWith('番号を付けて教えてください。例: 「#4 習慣にする」')).toBe(true);
    for (const line of ['マイルストーン', '習慣', '習慣を変えたい', '習慣にしたい', '毎日やる', '次のマイルストーンを延ばして', '段階を増やして', '田中さんの習慣は？', '毎日の売上は？', '会議のマイルストーンは？', 'どの段階で終わる？', '今どの段階か忘れた']) {
      const [t, before] = [coachTurn(PLAN, line, TODAY), kept(PLAN)];
      expect([t === null || !/^(?:段階は|いまの段階は|習慣は)/u.test(t.text), t?.state == null || kept(t.state) === before], line).toEqual([true, true]);
    }
  });
});
