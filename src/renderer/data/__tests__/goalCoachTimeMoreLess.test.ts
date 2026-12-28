/**
 * ゴールコーチ: **時間を増やす・減らすと言った頼み** (「時間を増やして」「#4 の時間を短くしたい」) (2026-12-28)。
 *
 * 直す前は、コーチが応えなかった (「使える時間を増やして」「#4 の時間を変えたい」と言ったときだけ、何分にするかを聞いていた)。
 *
 * - 何の時間かを言わない頼み (「時間を増やして」) は、毎日の使える時間の話として、いまの時間と、言い方を答える (何も変えない)。
 * - タスクの時間の頼み (「#4 の時間を増やして」「#4 の時間を短くしたい」) は、いまの時間と、言い方を答える (何も変えない)。
 * - どれだけ増やすかは、決めない。出した言い方は、そのまま話すと効く。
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
/** 計画の中身 (計画の確認中は、聞き返した後に「はい」で確定しない印が付くので、印は比べない)。 */
const plan = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null]);
const got = (t: CoachTurn & { readonly state: CoachState }): readonly [string, readonly string[], string] => [t.text, t.suggestions, JSON.stringify(t.state)];

describe('ゴールコーチ: 時間を増やす・減らすと言った頼み', () => {
  it('★ 「時間を増やして」は、毎日の使える時間の話として、何分にするかを聞く (何も変えない。直す前は、コーチが応えなかった)', () => {
    const lines = ['時間を増やして', '時間を減らしたい', 'もっと時間を増やしてください。', '時間を少し減らして', '時間は増やします', 'もう少し時間を増やしたい', '時間をもっと減らす'];
    // 進行中は、タスクの時間の言い方も添える (何の時間かを言っていないので)。計画の確認中は、添えない (タスクの時間は、確定した後に変えられる)。
    const hint = 'タスクの時間を変えるなら、「#4 を 15分にする」のように、番号を付けて話してください。';
    for (const [base, add] of [[PLAN, hint], [REVIEW, '']] as const) {
      const same = say(base, '使える時間を変えたい');
      expect(same.text.startsWith('1 日に使える時間は、いま 60 分です。何分にしますか？ 「使える時間を 30分に変える」のように話してください (15 分〜12 時間)。何も変えていません。')).toBe(true);
      for (const line of lines) {
        const t = say(base, line);
        expect([t.text, t.suggestions, plan(t.state)], line).toEqual([same.text.replace('何も変えていません。', `${add}何も変えていません。`), same.suggestions, plan(base)]);
      }
    }
  });

  it('添えるタスクの時間の言い方は、済んでいないタスクの、いまと違う時間。そのまま話すと効く', () => {
    expect(say(PLAN, '#4 を 15分にする').state.nodes.find((n) => n.id === 4)?.minutes).toBe(15);
    // #4 がもう 15 分なら、30 分で言う。
    const short = say(PLAN, '#4 を 15分にする').state;
    expect(say(short, '時間を増やして').text.includes('「#4 を 30分にする」のように、番号を付けて')).toBe(true);
    // #4 が済んでいれば、次のタスク (#5 は、いま 20 分) で言う。
    const done = say(PLAN, '#4 を完了').state;
    const t = say(done, '時間を増やして');
    expect(t.text.includes('「#5 を 15分にする」のように、番号を付けて')).toBe(true);
    expect(say(t.state, '#5 を 15分にする').state.nodes.find((n) => n.id === 5)?.minutes).toBe(15);
    // 何の時間かを言った頼みには、添えない。
    expect(say(PLAN, '使える時間を増やして').text.includes('タスクの時間を変えるなら')).toBe(false);
  });

  it('★ 「#4 の時間を増やして」「#4 の時間を短くしたい」は、いまの時間と、言い方を答える (何も変えない)', () => {
    const lines = ['#4 の時間を増やして', '#4 の時間を減らして', '#4 の時間を短くしたい', '#4 の時間を長くする', '4番の所要時間をもう少し長くしてください。', 'タスク4の作業時間は少し減らします', '#4 の時間をもっと短くして'];
    const same = got(say(PLAN, '#4 の時間を変えたい'));
    for (const line of lines) {
      const t = say(PLAN, line);
      expect(got(t), line).toEqual(same);
      expect([t.text.startsWith('#4 「直近 3 か月の売上と費用を一覧にする」は、いま 40分 です。何分にしますか？'), JSON.stringify(t.state)], line).toEqual([true, JSON.stringify(PLAN)]);
    }
    // 計画に無い番号・タスクでない番号・計画の確認中は、時間を変える頼みと同じ答え。
    for (const [base, line, head] of [[PLAN, '#99 の時間を増やして', '99 番のタスクは、計画にありません。'], [PLAN, '#1 の時間を短くして', '#1 は、タスクではありません'], [REVIEW, '#4 の時間を増やして', 'タスクの名前と時間は、計画を確定した後に変えられます。']] as const) {
      const t = say(base, line);
      expect([t.text.startsWith(head), t.text.endsWith('何も変えていません。'), plan(t.state)], line).toEqual([true, true, plan(base)]);
    }
  });

  it('確認中に聞き返した後の「はい」では、確定しない', () => {
    expect(coachTurn(say(REVIEW, '時間を増やして').state, 'はい', TODAY)?.state?.phase).toBe('review');
  });

  it('★ 出した言い方は、そのまま話すと効く', () => {
    const daily = say(PLAN, '時間を増やして');
    expect(daily.suggestions.slice(0, 2)).toEqual(['使える時間を 30分に変える', '使える時間を 120分に変える']);
    expect(say(daily.state, String(daily.suggestions[1])).state.answers.hours).toBe('120分');
    const task = say(PLAN, '#4 の時間を短くしたい');
    expect(task.suggestions.slice(0, 2)).toEqual(['#4 を 15分にする', '#4 を 30分にする']);
    expect(say(task.state, String(task.suggestions[0])).state.nodes.find((n) => n.id === 4)?.minutes).toBe(15);
  });

  it('ほかの話は、読まない (打ち消し・問い・ほかの物の時間・話の頭でない頼み)', () => {
    for (const line of ['時間を増やさないで', '時間を増やしてもいい？', '勉強の時間を増やして', 'タスクの時間を増やして', '時間がほしい', '時間を増やしてと言われた', '時間を増やすか迷う', '時間を増やして減らして', '#4 を長くして', '#4 の時間を増やさないで', '#4 の時間を長くしてもいい？', '#4 の時間を長くしてと言われた', 'ついでに #4 の時間を増やして', '#4 と #5 の時間を増やして']) {
      for (const base of [PLAN, REVIEW]) {
        const t = coachTurn(base, line, TODAY);
        expect(t === null || t.state === null ? [plan(base), false] : [plan(t.state), t.text.includes('何分にしますか')], line).toEqual([plan(base), false]);
      }
    }
  });

  it('前からの読みは、そのまま (時間を言った頼み・「時間を変えたい」)', () => {
    expect(say(PLAN, '使える時間を2時間に増やしたい').state.answers.hours).toBe('120分');
    expect(say(PLAN, '#5 の時間を10分長くして').state.nodes.find((n) => n.id === 5)?.minutes).toBe(30);
    expect(say(PLAN, '#4 を10分短くして').state.nodes.find((n) => n.id === 4)?.minutes).toBe(30);
    expect(say(PLAN, '時間を変えたい').text.startsWith('まだ何も変えていません。いま 1 日に使える時間は、60 分です。')).toBe(true);
    expect(say(PLAN, '時間を増やして、#4 を完了').state.nodes.find((n) => n.id === 4)?.done).toBe(true);
  });
});
