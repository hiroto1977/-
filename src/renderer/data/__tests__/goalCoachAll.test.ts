/**
 * ゴールコーチ: **「全部」「残り」で始まる頼み** (「全部1週間延ばして」「残りを全部完了にして」「今日は全部やらない」) (2026-12-26)。
 *
 * 直す前は、コーチが応えなかった (ふつうのチャットへ回るか、「番号を付けて話してください」とだけ答えていた)。
 *
 * - 「全部」が、今日の予定の残りか、済んでいない物ぜんぶか、目標の期限ごとかは決まらないので、**何も変えずに**確かめる。
 * - 出す言い方は、そのまま話して通る物だけ。1 つだけなら「はい」で行い、2 つ以上ならボタンから選ぶ。
 * - 今までの読みが計画を変える話・問い・通る言い方が 1 つも無い話・計画の確認中は、今までどおり。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, dailyPlan, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const REVIEW = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし']);
const PLAN = talk(REVIEW, ['進めて']);
/** 計画・期限・今日だけ外す印 (頼みで変わる物ぜんぶ)。 */
const core = (s: CoachState): string => JSON.stringify([s.phase, s.nodes, s.answers.due, s.rest ?? null]);
const due = (s: CoachState, id: number): string | null | undefined => s.nodes.find((n) => n.id === id)?.due;
const ASK = 'まだ何も変えていません。どのタスクのことかを確かめさせてください。';
const OPEN = '#4 と #5 と #6 と #8 と #9 と #10 と #12 と #13 と #14 と #16 と #17 と #18';

describe('ゴールコーチ: 「全部」「残り」で始まる頼み', () => {
  it('標本: 今日の予定は #4・#5、済んでいないタスクは 12 件、目標の期限は 2027-06-24', () => {
    expect(dailyPlan(PLAN, TODAY).items.map((n) => n.id)).toEqual([4, 5]);
    expect(PLAN.nodes.filter((n) => n.kind === 'task' && !n.done).map((n) => `#${n.id}`).join(' と ')).toBe(OPEN);
    expect(PLAN.answers.due).toBe('2027-06-24');
  });

  it('★ 「全部1週間延ばして」は、何も変えずに、今日の残りか目標の期限ごとかを確かめる (直す前は、コーチが応えなかった)', () => {
    for (const [line, says] of [
      ['全部1週間延ばして', ['#4 と #5 を1週間延ばして', '期限を1週間延ばして']],
      ['残りを全部1週間延ばして', ['#4 と #5 を1週間延ばして', '期限を1週間延ばして']],
      ['タスクを全部1週間延ばしてください', ['#4 と #5 を1週間延ばしてください', '期限を1週間延ばしてください']],
      ['全部の期日を1週間延ばして', ['#4 と #5 を1週間延ばして', '期限を1週間延ばして']],
      ['残りの期限を1か月延ばして', ['#4 と #5 を1か月延ばして', '期限を1か月延ばして']],
      ['すべて1週間後ろにずらして', ['#4 と #5 を1週間後ろにずらして', '期限を1週間後ろにずらして']],
      ['全部のタスクを3日早めて', ['#4 と #5 を3日早めて', '期限を3日早めて']],
    ] as const) {
      const t = say(PLAN, line);
      expect(core(t.state), line).toBe(core(PLAN));
      expect(t.text, line).toBe(
        `${ASK}\n・今日の予定の残り (#4・#5): 「${says[0]}」\n・目標の期限ごと (計画を逆算し直す): 「${says[1]}」\n` +
          '(済んでいないタスク 12 件を、まとめては変えられませんでした。変えるなら、番号で分けて話してください)\n下のボタンから 1 つ選べます。',
      );
      expect(t.suggestions.slice(0, 2), line).toEqual(says);
      // 出した言い方は、どれもそのまま通る
      for (const v of says) expect(core(say(t.state, v).state) === core(PLAN), `${line} → ${v}`).toBe(false);
    }
    const asked = say(PLAN, '全部1週間延ばして').state;
    const tasks = say(asked, '#4 と #5 を1週間延ばして').state;
    expect([due(tasks, 4), due(tasks, 5), due(tasks, 6), tasks.answers.due]).toEqual(['2027-02-15', '2027-02-15', '2027-02-08', '2027-06-24']);
    expect(say(asked, '期限を1週間延ばして').state.answers.due).toBe('2027-07-01');
  });

  it('★ 「全部完了にして」「全部終わった」も、完了にせずに確かめる (ボタンを押すと、その分だけ完了にする)', () => {
    for (const [line, tail] of [
      ['全部完了にして', '完了にして'],
      ['全部終わった', '終わった'],
      ['残り全部終わりました', '終わりました'],
      ['すべてのタスクが完了', 'が完了'],
    ] as const) {
      const t = say(PLAN, line);
      expect(core(t.state), line).toBe(core(PLAN));
      expect(t.text, line).toBe(`${ASK}\n・今日の予定の残り (#4・#5): 「#4 と #5 ${tail}」\n・済んでいないタスクぜんぶ (12 件): 「${OPEN} ${tail}」\n下のボタンから 1 つ選べます。`);
      expect(say(t.state, `#4 と #5 ${tail}`).state.nodes.filter((n) => n.done).map((n) => n.id), line).toEqual([4, 5]);
      expect(say(t.state, `${OPEN} ${tail}`).state.nodes.filter((n) => n.kind === 'task' && !n.done), line).toEqual([]);
    }
  });

  it('★ 通る言い方が 1 つだけなら、「はい」で行う (ほかの話では行わない)', () => {
    for (const line of ['今日は全部やらない', '全部今日はやらない', '今日は残りを全部休む']) {
      const t = say(PLAN, line);
      expect(core(t.state), line).toBe(core(PLAN));
      expect(t.text, line).toBe(`${ASK}\n・今日の予定の残り (#4・#5): 「#4 と #5 を${line.includes('休む') ? '今日は休む' : '今日はやらない'}」\nこれでよければ「はい」と答えるか、下のボタンを押してください。`);
      expect(say(t.state, 'はい').state.rest, line).toEqual({ day: TODAY, ids: [4, 5] });
      expect(core(say(t.state, '今日の予定').state), line).toBe(core(PLAN));
    }
  });

  it('★ 計画の確認中は、今までどおり (どの日を延ばすのかを聞く。その後の「はい」「わかりました」では、変えも確定もしない)', () => {
    const t = say(REVIEW, '全部1週間延ばして');
    expect(core(t.state)).toBe(core(REVIEW));
    expect(t.text).toContain('どの日を延ばすのか決まらないので、まだ何も変えていません。');
    for (const line of ['はい', 'わかりました', 'お願いします']) expect(core(say(t.state, line).state), line).toBe(core(REVIEW));
  });

  it('★ 今日の残りと、済んでいない物ぜんぶが同じなら、1 つにまとめる', () => {
    const last = talk(PLAN, [`#6 と #8 と #9 と #10 と #12 と #13 と #14 と #16 と #17 と #18 完了`]);
    expect(dailyPlan(last, TODAY).items.map((n) => n.id)).toEqual([4, 5]);
    const t = say(last, '全部完了にして');
    expect(t.text).toBe(`${ASK}\n・済んでいないタスクぜんぶ (2 件): 「#4 と #5 完了にして」\nこれでよければ「はい」と答えるか、下のボタンを押してください。`);
    expect(say(t.state, 'はい').state.nodes.filter((n) => n.kind === 'task' && !n.done)).toEqual([]);
  });

  it('★ 問い・通る言い方が無い話・番号の付いた話・今までの読みが計画を変える話は、今までどおり', () => {
    const same = (from: CoachState, line: string): void => {
      const t = coachTurn(from, line, TODAY);
      for (const never of ['どのタスクのことかを確かめさせてください', 'まとめては変えられませんでした', 'のほかに、済んでいないタスク']) expect(t === null ? '' : t.text, line).not.toContain(never);
    };
    for (const line of ['全部延ばせる？', '全部1週間延ばしていい？', '全部で何件？', '全部見せて', '全部消して', '残り時間は30分', '全部で3時間かかる', '全部やり直し', '全部']) same(PLAN, line);
    // 今までの読みが計画を変える話 (原因を聞く・題で名指した習慣)・聞き返す話・番号の付いた話
    for (const line of ['すべてできなかった', '全部やらないことを決める を習慣にする', '全部をあしたから1週間延ばして', '全部を来週の月曜、#5 を来週の金曜にして']) same(PLAN, line);
    expect(say(PLAN, 'すべてできなかった').state.splitFor).toBe(4);
    // 番号の付いた話は、番号の読み (「#5 以外」は `goalCoachExcept.test.ts`)
    expect(coachTurn(PLAN, '#5 を除いて1週間延ばせる？', TODAY)).toBeNull();
    expect(say(PLAN, '#5 以外を全部1週間延ばして').text).toContain('(#5 は変えません)');
    // 済んでいないタスクが無ければ、読まない
    same(talk(PLAN, [`${OPEN} 完了`]), '全部1週間延ばして');
  });
});
