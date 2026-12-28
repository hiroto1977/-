/**
 * ゴールコーチ: **「次のタスク」「最後のタスク」と言った話** (「次のタスクを完了」「最後のを外して」「次は何をやる？」) (2026-12-28)。
 *
 * 直す前は、コーチが応えなかった。
 *
 * - タスクに行う事の話 (完了・延ばす・外す …) には、何も変えずに、当たるタスクと、番号を付けた言い方を並べて聞く (「4番目を完了」と同じ)。
 *   「次」は、今日の予定のいちばん上。「最後」は、今日の予定の最後か、全体の最後。
 * - 次にやる物を聞く話 (「次のタスクは？」「次は何をやる？」) には、今日の予定を見せる。
 * - ほかの物の「次」「最後」(「次の会議」「次回」「最後に」「最後まで」) は読まない。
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
const T4 = '#4 「直近 3 か月の売上と費用を一覧にする」';
const T5 = '#5 「一番大きい費用を 3 つ書き出す」';
const T18 = '#18 「次の期の打ち手を決める」';
const NEXT = [`・今日の予定の 1 番目 (次にやる物): ${T4}`];
const LAST = [`・今日の予定の最後: ${T5}`, `・全体で最後のタスク: ${T18}`];
const ask = (said: string, lines: readonly string[], first: string): string => `まだ何も変えていません。「${said}」が、どのタスクのことか決められませんでした。\n${lines.join('\n')}\n番号を付けて、「${first}」のように話してください。`;

describe('ゴールコーチ: 「次のタスク」「最後のタスク」と言った話', () => {
  it('★ 「次のタスクを完了」「最後のタスクを完了」は、何も変えずに、当たるタスクを並べて聞く (直す前は、コーチが応えなかった)', () => {
    const cases: readonly (readonly [string, string, readonly string[], readonly string[]])[] = [
      ['次のタスクを完了', '次のタスク', NEXT, ['#4 を完了']],
      ['次を完了', '次', NEXT, ['#4 を完了']],
      ['つぎのやつを1週間延ばして', 'つぎのやつ', NEXT, ['#4 を1週間延ばして']],
      ['次のを完了', '次', NEXT, ['#4 を完了']],
      ['次のタスクは今日やらない', '次のタスク', NEXT, ['#4 は今日やらない']],
      ['次のタスクの期日を延ばして', '次のタスク', NEXT, ['#4 の期日を延ばして']],
      ['次 できた', '次', NEXT, ['#4 できた']],
      ['最後のタスクを完了', '最後のタスク', LAST, ['#5 を完了', '#18 を完了']],
      ['最後のを外して', '最後', LAST, ['#5 を外して', '#18 を外して']],
      ['一番下のタスクを完了してください。', '一番下のタスク', LAST, ['#5 を完了してください', '#18 を完了してください']],
      ['一番最後のタスクを完了', '一番最後のタスク', LAST, ['#5 を完了', '#18 を完了']],
      ['いちばん下を完了', 'いちばん下', LAST, ['#5 を完了', '#18 を完了']],
      ['末尾のタスクの期日を延ばして', '末尾のタスク', LAST, ['#5 の期日を延ばして', '#18 の期日を延ばして']],
      ['今日の最後のタスクを完了', '今日の最後のタスク', LAST, ['#5 を完了', '#18 を完了']],
      // 「4番目のを完了」の「の」は、呼び方から外す (直す前は、コーチが応えなかった)。
      ['4番目のを完了', '4番目', [`・番号が 4 のタスク: ${T4}`, '・全体で 4 番目のタスク: #8 「打ち手の候補を 5 つ書く」'], ['#4 を完了', '#8 を完了']],
    ];
    for (const [line, said, lines, says] of cases) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual([ask(said, lines, String(says[0])), [...says, '全体を見せて'], JSON.stringify(PLAN)]);
    }
  });

  it('★ 出した言い方は、そのまま話すと効く', () => {
    expect(say(PLAN, String(say(PLAN, '次のタスクを完了').suggestions[0])).state.nodes.find((n) => n.id === 4)?.done).toBe(true);
    expect(say(PLAN, String(say(PLAN, '最後のタスクを完了').suggestions[1])).state.nodes.find((n) => n.id === 18)?.done).toBe(true);
    expect(say(PLAN, String(say(PLAN, '次のタスクは今日やらない').suggestions[0])).state.rest).toEqual({ day: TODAY, ids: [4] });
  });

  it('「次」は、済んだ物を数えない (今日の予定のいちばん上)。今日の予定が空なら、当たるタスクは無いと言う', () => {
    const done4 = say(PLAN, '#4 完了').state;
    const t = say(done4, '次のタスクを完了');
    expect(t.text.includes(`・今日の予定の 1 番目 (次にやる物): ${T5}`)).toBe(true);
    const rested = say(PLAN, '今日は何もしない').state;
    const none = say(rested, '次のタスクを完了');
    expect([none.text, none.suggestions]).toEqual(['「次のタスク」に当たるタスクは、ありません。何も変えていません。「全体を見せて」で番号を確かめてください。', ['全体を見せて']]);
    // 「最後」は、全体の最後が残る。
    expect(say(rested, '最後のタスクを完了').suggestions).toEqual(['#18 を完了', '全体を見せて']);
  });

  it('★ 次にやる物を聞く話には、今日の予定を見せる (直す前は、コーチが応えなかった)', () => {
    for (const line of ['次のタスクは？', '次は何をやる？', '次のタスクを教えて', '次は？', 'つぎは何をすればいい？', '次のやることを見せて', '次はどれ？', '次のタスクは何ですか？']) {
      const t = say(PLAN, line);
      expect([t.text.startsWith('📅 2026-12-24 の予定'), JSON.stringify(t.state.nodes)], line).toEqual([true, JSON.stringify(PLAN.nodes)]);
      expect(say(REVIEW, line).text.startsWith('今日の予定は、計画を確定した後に出せます。'), line).toBe(true);
    }
  });

  it('ほかの物の「次」「最後」は、読まない', () => {
    for (const line of ['次回の打ち合わせを延ばして', '次の会議を延期して', '次の子どもの宿題が終わった', '最後の晩餐を完了', '最後までやった', '次に進んで', '次', '最後', '次第に終わった', '次のタスク', 'ついでに次のタスクを完了', '次の会議は何をやる？', '次は何を食べる？', '会議の次は何をやる？', '次は何をやるか決めた']) {
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    }
    // 番号の付いた話は、前からの読みが読む。
    expect(say(PLAN, '最後に #4 を完了').state.nodes.find((n) => n.id === 4)?.done).toBe(true);
  });

  it('前からの順番の話は、前のまま', () => {
    const t = say(PLAN, '最初のタスクを完了');
    expect([t.text, t.suggestions]).toEqual([ask('最初のタスク', [`・今日の予定の 1 番目: ${T4}`], '#4 を完了'), ['#4 を完了', '全体を見せて']]);
    expect(coachTurn(PLAN, '2番目の子どもの宿題が終わった', TODAY)).toBeNull();
    expect(say(PLAN, '4番目の期日を延ばして').suggestions).toEqual(['#4 の期日を延ばして', '#8 の期日を延ばして', '全体を見せて']);
  });
});
