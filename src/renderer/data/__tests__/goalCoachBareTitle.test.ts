/**
 * ゴールコーチ: **名前と言わずに、「」で言った頼み** (「#4 を「請求書を送る」に変えて」) (2026-12-28)。
 *
 * 直す前は、コーチが応えなかった。名前の話か、期日や時間の話かが決まらない。
 *
 * - 何も変えずに、名前を変える言い方を出して聞く (出す言い方は、そのまま話すと効く)。
 * - 「」の中が時間の長さ (「30分」) なら、時間を変える言い方も出す。
 * - 変えられない頼み (計画に無い番号・タスクでない番号・空の名前・同じ名前) には、名前を変える頼みと同じ答えを返す。
 * - 「」の中が日として読める話 (「#4 を「来週の月曜」に変えて」) と、名前と言った頼みは、前からの読みのまま。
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
const OLD = '直近 3 か月の売上と費用を一覧にする';
const OTHER = '期日や時間を変えるなら、「#4 の期日を 3月5日にして」「#4 を 30分にして」のように話してください。';
const asked = (title: string, other = OTHER): string => `まだ何も変えていません。#4 「${OLD}」の名前を「${title}」に変えますか？ 変えるなら「#4 の名前を変える: ${title}」と話してください。\n${other}`;

describe('ゴールコーチ: 名前と言わずに、「」で言った頼み', () => {
  it('★ 「#4 を「請求書を送る」に変えて」は、何も変えずに、名前を変える言い方を出して聞く (直す前は、コーチが応えなかった)', () => {
    const lines = [
      '#4 を「請求書を送る」に変えて',
      '4番を「請求書を送る」に変えて',
      'タスク4を『請求書を送る』に変更してください。',
      '#4 を「請求書を送る」にして',
      '#4 は「請求書を送る」に直して',
      '#4 を「請求書を送る」に書き換えて',
      '#4 を「 請求書を送る 」に変えたい',
      '＃４ を「請求書を送る」へ変更お願いします',
      '  #4 を「請求書を送る」に変えて \n',
    ];
    for (const line of lines) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual([asked('請求書を送る'), ['#4 の名前を変える: 請求書を送る', '今日の予定'], JSON.stringify(PLAN)]);
    }
  });

  it('★ 出した言い方は、そのまま話すと効く', () => {
    const t = say(PLAN, '#4 を「請求書を送る」に変えて');
    expect(say(t.state, String(t.suggestions[0])).state.nodes.find((n) => n.id === 4)?.title).toBe('請求書を送る');
    const span = say(PLAN, '#4 を「30分」に変えて');
    expect(say(span.state, String(span.suggestions[0])).state.nodes.find((n) => n.id === 4)?.title).toBe('30分');
    expect(say(span.state, String(span.suggestions[1])).state.nodes.find((n) => n.id === 4)?.minutes).toBe(30);
  });

  it('「」の中が、そのタスクに付けられる時間の長さなら、時間を変える言い方も出す', () => {
    for (const [line, title, timed] of [['#4 を「30分」に変えて', '30分', '#4 を30分にする'], ['#4 を「１５分間」にして', '１５分間', '#4 を15分間にする'], ['#5 を「0時間30分」に変えて', '0時間30分', '#5 を0時間30分にする']] as const) {
      const t = say(PLAN, line);
      expect([t.suggestions, t.text.endsWith(`\n時間を変えるなら「${timed}」と話してください。`), JSON.stringify(t.state)], line).toEqual([[`${timed.slice(0, 2)} の名前を変える: ${title}`, timed, '今日の予定'], true, JSON.stringify(PLAN)]);
      const id = Number(timed.charAt(1));
      expect(say(t.state, timed).state.nodes.find((n) => n.id === id)?.minutes, line).not.toBe(PLAN.nodes.find((n) => n.id === id)?.minutes);
    }
    expect(say(PLAN, '#4 を「30分」に変えて').text).toBe(asked('30分', '時間を変えるなら「#4 を30分にする」と話してください。'));
    // 話しても時間が変わらない言い方は、出さない (幅の外の長さ・いまと同じ長さ・時間の長さだけでない名前)。#4 は、いま 40分。
    for (const title of ['1時間半', '40分', '30分の散歩', '散歩30分', '0分']) {
      const t = say(PLAN, `#4 を「${title}」に変えて`);
      expect([t.text, t.suggestions], title).toEqual([asked(title), [`#4 の名前を変える: ${title}`, '今日の予定']]);
    }
    // 完了した物にも、出さない。
    const done = say(PLAN, '#4 を完了').state;
    const t = say(done, '#4 を「30分」に変えて');
    expect([t.text, t.suggestions]).toEqual([asked('30分'), ['#4 の名前を変える: 30分', '今日の予定']]);
  });

  it('変えられない頼みには、名前を変える頼みと同じ答えを返す (計画に無い番号・タスクでない番号・空の名前・同じ名前)', () => {
    for (const [line, same] of [
      ['#99 を「あ」に変えて', '#99 の名前を変える: あ'],
      ['#1 を「あ」に変えて', '#1 の名前を変える: あ'],
      ['#4 を「」に変えて', '#4 の名前を変える: '],
      [`#4 を「${OLD}」に変えて`, `#4 の名前を変える: ${OLD}`],
    ] as const) {
      const [a, b] = [say(PLAN, line), say(PLAN, same)];
      expect([a.text, a.suggestions, JSON.stringify(a.state)], line).toEqual([b.text, b.suggestions, JSON.stringify(PLAN)]);
      expect(a.text.endsWith('何も変えていません。'), line).toBe(true);
    }
  });

  it('聞いていた事は、取り下げる (期日を聞いた後に、この頼みを話した)', () => {
    const waiting = say(PLAN, '#4 の期日を変えたい').state;
    expect(waiting.dueFor?.ids).toEqual([4]);
    expect(say(waiting, '#4 を「請求書を送る」に変えて').state.dueFor).toBeUndefined();
  });

  it('ほかの話は、読まない (打ち消し・問い・「」が 2 つ・話の頭でない頼み)', () => {
    for (const line of ['#4 を「請求書を送る」に変えないで', '#4 を「請求書を送る」に変えてもいい？', '#4 を「請求書を送る」と「見積もり」に変えて', 'ついでに #4 を「あ」に変えて', '#4 を「あ」に変えてと言われた', '#4 と #5 を「あ」に変えて', '「あ」に変えて']) {
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    }
    // 計画の確認中は、確認の案内のまま (名前は聞かない)。
    expect(say(REVIEW, '#4 を「請求書を送る」に変えて').text.includes('の名前を')).toBe(false);
  });

  it('前からの読みは、そのまま (「」の中が日として読める話・名前と言った頼み)', () => {
    expect(say(PLAN, '#4 を「来週の月曜」に変えて').state.nodes.find((n) => n.id === 4)?.due).toBe('2026-12-28');
    expect(say(PLAN, '#4 の名前を「請求書を送る」に変えて').state.nodes.find((n) => n.id === 4)?.title).toBe('請求書を送る');
    expect(say(PLAN, '#4 を30分にして').state.nodes.find((n) => n.id === 4)?.minutes).toBe(30);
  });
});
