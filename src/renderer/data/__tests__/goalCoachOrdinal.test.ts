/**
 * ゴールコーチ: **順番で言ったタスクの話** (「4番目を完了」「2つ目を1週間延ばして」「最初のタスクができた」) (2026-12-28)。
 *
 * 直す前は、コーチが応えなかった。「4番目」は、番号 #4 のことか、今日の予定の 4 番目か、全体の 4 番目かが決まらない。
 *
 * - 何も変えずに、当たるタスクと、番号を付けた言い方を並べて聞く (出す言い方は、そのまま話すと効く)。
 * - 話の頭が順番の言い方で、タスクに行う事の言葉が在り、ほかの読みがどれも当たらなかったときだけ読む。
 * - ほかの物の順番 (「2番目の子ども」「3番目は誰？」) は読まない。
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
const T8 = '#8 「打ち手の候補を 5 つ書く」';
const ask = (said: string, lines: readonly string[], first: string): string => `まだ何も変えていません。「${said}」が、どのタスクのことか決められませんでした。\n${lines.join('\n')}\n番号を付けて、「${first}」のように話してください。`;

describe('ゴールコーチ: 順番で言ったタスクの話', () => {
  it('★ 「4番目を完了」は、何も変えずに、当たるタスクを並べて聞く (直す前は、コーチが応えなかった)', () => {
    const both = [`・番号が 4 のタスク: ${T4}`, `・全体で 4 番目のタスク: ${T8}`];
    const cases: readonly (readonly [string, string, readonly string[], readonly string[]])[] = [
      ['4番目を完了', '4番目', both, ['#4 を完了', '#8 を完了']],
      ['4番目のタスクを完了', '4番目のタスク', both, ['#4 を完了', '#8 を完了']],
      ['四番目を完了してください。', '4番目', both, ['#4 を完了してください', '#8 を完了してください']],
      ['4つ目のタスクを30分にして', '4つ目のタスク', both, ['#4 を30分にして', '#8 を30分にして']],
      ['4番目ができなかった', '4番目', both, ['#4 ができなかった', '#8 ができなかった']],
      ['4番目の期日を延ばして', '4番目', both, ['#4 の期日を延ばして', '#8 の期日を延ばして']],
      ['上から4番目を完了', '上から4番目', both, ['#4 を完了', '#8 を完了']],
      ['2番目を1週間延ばして', '2番目', [`・今日の予定の 2 番目: ${T5}`], ['#5 を1週間延ばして']],
      ['2つ目を計画から外す', '2つ目', [`・今日の予定の 2 番目: ${T5}`], ['#5 を計画から外す']],
      ['今日の2番目ができた', '今日の2番目', [`・今日の予定の 2 番目: ${T5}`], ['#5 ができた']],
      ['1番目 できた', '1番目', [`・今日の予定の 1 番目: ${T4}`], ['#4 できた']],
      ['最初のタスクを完了', '最初のタスク', [`・今日の予定の 1 番目: ${T4}`], ['#4 を完了']],
      ['一番上のやつは今日やらない', '一番上のやつ', [`・今日の予定の 1 番目: ${T4}`], ['#4 は今日やらない']],
      ['5番目は今日やらない', '5番目', [`・番号が 5 のタスク: ${T5}`, '・全体で 5 番目のタスク: #9 「効果と手間で並べて 1 つ選ぶ」'], ['#5 は今日やらない', '#9 は今日やらない']],
    ];
    for (const [line, said, lines, says] of cases) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual([ask(said, lines, String(says[0])), [...says, '全体を見せて'], JSON.stringify(PLAN)]);
    }
  });

  it('★ 出した言い方は、そのまま話すと効く (コーチが、そのタスクの話として読む)', () => {
    expect(say(PLAN, String(say(PLAN, '4番目を完了').suggestions[1])).state.nodes.find((n) => n.id === 8)?.done).toBe(true);
    expect(say(PLAN, String(say(PLAN, '2番目を1週間延ばして').suggestions[0])).state.nodes.find((n) => n.id === 5)?.due).toBe('2027-02-15');
    expect(say(PLAN, String(say(PLAN, '5番目は今日やらない').suggestions[0])).state.rest).toEqual({ day: TODAY, ids: [5] });
    expect(say(PLAN, String(say(PLAN, '4つ目のタスクを30分にして').suggestions[0])).state.nodes.find((n) => n.id === 4)?.minutes).toBe(30);
  });

  it('今日の予定の並びで数える (済んだ物は数えない・今日だけ外した物も数えない)', () => {
    const done = talk(PLAN, ['#4 完了']);
    expect(say(done, '1番目を完了').text).toBe(ask('1番目', [`・今日の予定の 1 番目: ${T5}`, `・全体で 1 番目のタスク: ${T4}`], '#5 を完了'));
    const off = talk(PLAN, ['今日は #4 をやらない']);
    expect(say(off, '最初のタスクを完了').suggestions).toEqual(['#5 を完了', '#4 を完了', '全体を見せて']);
  });

  it('当たるタスクが無ければ、そう言う', () => {
    for (const line of ['99番目を完了', '0番目を完了', '50つ目を延ばして']) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual([`「${line.slice(0, line.indexOf('目') + 1)}」に当たるタスクは、ありません。何も変えていません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], JSON.stringify(PLAN)]);
    }
  });

  it('期日を聞かれている途中でも読み、聞いた印は外す (続く「はい」で期日を動かさない)', () => {
    const asked = say(PLAN, '#4 を30分延ばして').state;
    expect(asked.dueFor).toBeDefined();
    const t = say(asked, '4番目を完了');
    expect([t.state.dueFor, JSON.stringify(t.state.nodes)]).toEqual([undefined, JSON.stringify(PLAN.nodes)]);
  });

  it('★ 読まない話: ほかの物の順番・タスクに行う事の言葉が無い話・話の頭でない順番には、コーチが応えない', () => {
    for (const line of ['3番目は誰？', '4番目の会議室を予約して', '2番目の子どもの宿題が終わった', '2番目の子どもが熱を出した', '4番目', '4番目のタスク', '4番目のタスクって何？', 'ついでに4番目を完了', '部長が4番目を完了と言った', '4番目の席が空いた', '次のタスクを完了', '4丁目の店が終わった', '4人目を外して'])
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });

  it('前からの読みは、そのまま (番号の付いた話・今日の予定を聞く話・計画の確認中)', () => {
    expect(say(PLAN, '#4 番目を完了').text.includes('どのタスクのことか決められませんでした')).toBe(false);
    expect(say(PLAN, '4番を完了').state.nodes.find((n) => n.id === 4)?.done).toBe(true);
    expect(say(PLAN, '今日の予定の1番目を完了').text).toBe(say(PLAN, '今日の予定').text);
    expect(say(REVIEW, '4番目を完了').text.startsWith('計画の確認中です。')).toBe(true);
  });
});
