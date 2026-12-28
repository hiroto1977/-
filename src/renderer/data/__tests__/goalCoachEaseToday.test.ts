/**
 * ゴールコーチ: **今日を軽くしたいという話** (「今日のタスクが多すぎる」「今日は疲れた」「今日はやる気が出ない」) (2026-12-28)。
 *
 * 直す前は、今日の予定をそのまま見せるか (「今日のタスクが多すぎる」)、コーチが応えなかった (「今日は疲れた」)。
 *
 * - 何も変えずに、今日だけ軽くする言い方を並べる (時間を短くする・1 つ外す・ぜんぶ休む)。どれにするかは、決めない。
 * - 出す言い方は、話すと今日の予定の時間が減る物だけ。そのまま話すと効く。
 * - できなかった原因を聞いているときの「今日は忙しい」は、原因として読む (前からどおり)。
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
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
/** 今日の予定の時間の合計。 */
const load = (s: CoachState): number => dailyPlan(s, TODAY).items.reduce((a, n) => a + n.minutes, 0);
const eased = (count: number, minutes: number, ways: readonly (readonly [string, string])[]): readonly [string, readonly string[]] => [
  `今日の予定は、いま ${count} 件・${minutes} 分です。今日だけ、軽くできます (期日も計画も変わりません)。\n${ways.map(([name, line]) => `・${name}: 「${line}」`).join('\n')}\nまだ何も変えていません。`,
  [...ways.map(([, line]) => line), '今日の予定'],
];
const ALL: readonly (readonly [string, string])[] = [['時間を短くする', '今日は30分だけ'], ['1 つ外す', '今日は #5 をやらない'], ['ぜんぶ休む', '今日は何もしない']];

describe('ゴールコーチ: 今日を軽くしたいという話', () => {
  it('★ 「今日のタスクが多すぎる」は、何も変えずに、今日だけ軽くする言い方を並べる (直す前は、今日の予定をそのまま見せた)', () => {
    // 今日の予定は、#4 (40分) と #5 (20分)。
    const lines = ['今日のタスクが多すぎる', '今日の予定が多すぎます。', '今日の予定を減らして', '今日のタスクを減らしたい', '本日のやることを軽くしてください', '今日の分が終わらない', '今日はタスクが多い', '今日の作業が多すぎて無理', '今日のタスクを少なくしたい！', '今日の予定はこなせない', '今日のタスク多すぎる', '今日の予定 減らして'];
    for (const line of lines) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual([...eased(2, 60, ALL), JSON.stringify(PLAN)]);
    }
  });

  it('★ 「今日は疲れた」「今日はやる気が出ない」にも、同じに答える (直す前は、コーチが応えなかった)', () => {
    const lines = ['今日は疲れた', '今日やる気が出ない', '今日はやる気が出ない', 'やる気が出ない', '今日は無理', '今日は忙しい', '今日はもうしんどいです。', '本日は調子が悪い', '今日、気が乗らない', '今日はちょっときついな', 'やる気が起きない…'];
    for (const line of lines) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual([...eased(2, 60, ALL), JSON.stringify(PLAN)]);
    }
  });

  it('★ 出した言い方は、そのまま話すと効く (今日の予定の時間が減る。期日は変わらない)', () => {
    const asked = say(PLAN, '今日は疲れた');
    for (const line of asked.suggestions.slice(0, 3)) {
      const next = say(asked.state, line).state;
      expect(load(next), line).toBeLessThan(load(PLAN));
      expect(JSON.stringify(next.nodes), line).toBe(JSON.stringify(PLAN.nodes));
    }
    expect(say(asked.state, '今日は #5 をやらない').state.rest).toEqual({ day: TODAY, ids: [5] });
    expect(say(asked.state, '今日は30分だけ').state.spare).toEqual({ day: TODAY, minutes: 30 });
    expect(load(say(asked.state, '今日は何もしない').state)).toBe(0);
  });

  it('話しても今日の予定の時間が減らない言い方は、出さない', () => {
    // 今日だけ 30 分: 今日の予定は #4 (40分) の 1 件 (時間が足りなくても、1 件は残る)。時間を短くしても、減らない。#4 を外すと、次の #5 (20分) になる。
    const one = say(PLAN, '今日は30分だけ').state;
    const t = say(one, '今日は疲れた');
    expect([t.text, t.suggestions]).toEqual(eased(1, 40, [['1 つ外す', '今日は #4 をやらない'], ['ぜんぶ休む', '今日は何もしない']]));
    expect(load(say(t.state, '今日は #4 をやらない').state)).toBe(20);
    // #5 を今日だけ外した後: 今日の予定は #4 の 1 件。#4 も外すと、次の物が入って減らない —— 休む言い方だけ。
    const skipped = say(PLAN, '今日は #5 をやらない').state;
    expect([say(skipped, '今日は疲れた').text, say(skipped, '今日は疲れた').suggestions]).toEqual(eased(1, 40, [['ぜんぶ休む', '今日は何もしない']]));
    // #6 を 20 分にすると、#5 (20分) を外した所に #6 が入る (合計は 60 分のまま) —— 1 つ外す言い方は、出さない。
    const filled = say(PLAN, '#6 を 20分にする').state;
    expect([say(filled, '今日は疲れた').text, say(filled, '今日は疲れた').suggestions]).toEqual(eased(2, 60, [['時間を短くする', '今日は30分だけ'], ['ぜんぶ休む', '今日は何もしない']]));
    expect(load(say(filled, '今日は #5 をやらない').state)).toBe(60);
    // 今日だけ外した物が在るときは、それも外したままで数える: #5 を外して今日だけ 30 分なら、#4 を外すと次は #6 (30分) —— 40 分より減るので、出す。
    const both = talk(PLAN, ['今日は #5 をやらない', '今日は30分だけ']);
    expect(say(both, '今日は疲れた').suggestions).toEqual(['今日は #4 をやらない', '今日は何もしない', '今日の予定']);
    expect(load(say(both, '今日は #4 をやらない').state)).toBe(30);
    // #6 を 40 分にしておくと、#4 を外しても 40 分のまま —— 出さない (#5 だけを戻して数えると 20 分に見えるが、#5 は外したまま)。
    const same = talk(PLAN, ['#6 を 40分にする', '今日は #5 をやらない', '今日は30分だけ']);
    expect(say(same, '今日は疲れた').suggestions).toEqual(['今日は何もしない', '今日の予定']);
    // きのう外した物は、数えない: きのう #4 を外していても、きょうの予定は #4 と #5。#5 を外すと 40 分に減るので、出す。
    const NEXT = '2026-12-25';
    const stale = say(PLAN, '今日は #4 をやらない').state;
    const tomorrow = coachTurn(stale, '今日は疲れた', NEXT);
    expect(tomorrow?.suggestions).toEqual(['今日は30分だけ', '今日は #5 をやらない', '今日は何もしない', '今日の予定']);
    const after = coachTurn(tomorrow?.state ?? null, '今日は #5 をやらない', NEXT)?.state;
    expect(after === null || after === undefined ? -1 : dailyPlan(after, NEXT).items.reduce((a, n) => a + n.minutes, 0)).toBe(40);
    // 15 分 + 15 分を、今日だけ 30 分で: 30 分では減らないので、15 分で言う。
    const tight = talk(PLAN, ['#4 を 15分にする', '#5 を 15分にする', '今日は30分だけ']);
    const s = say(tight, '今日のタスクが多すぎる');
    expect([s.text, s.suggestions]).toEqual(eased(2, 30, [['時間を短くする', '今日は15分だけ'], ['1 つ外す', '今日は #5 をやらない'], ['ぜんぶ休む', '今日は何もしない']]));
    expect(load(say(s.state, '今日は15分だけ').state)).toBe(15);
  });

  it('今日の予定が空なら、前のまま (軽くする物が無い)', () => {
    const empty = say(PLAN, '今日は何もしない').state;
    expect(coachTurn(empty, '今日は疲れた', TODAY)).toBeNull();
    expect(say(empty, '今日のタスクが多すぎる').text.startsWith(`今日 (${TODAY}) の予定は空です。`)).toBe(true);
  });

  it('できなかった原因を聞いているときの「今日は忙しい」は、原因として読む (前からどおり)', () => {
    const asking = say(PLAN, '#4 ができなかった').state;
    expect(say(asking, '今日は忙しい').text.startsWith('原因は「時間が取れなかった」ですね。')).toBe(true);
    expect(say(asking, '今日のタスクが多すぎる').text.startsWith('原因は「大きすぎた」ですね。')).toBe(true);
  });

  it('ほかの話は、読まない (問い・打ち消し・続きの在る話・話の頭でない話・今日と言わない話・計画の確認中)', () => {
    const lines = ['今日のタスクは多い？', '今日のタスクは多くない', '今日のタスクが多すぎるか見て', '明日と今日のタスクが多すぎる', '今日は疲れたけど頑張る', 'ついでに今日は疲れた', '今日は疲れていない', 'タスクが多すぎる', '忙しい', '無理', '疲れた', '今日は無理かも？', '今日は忙しいので #4 を完了', '今日の予定'];
    for (const line of lines) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null || t.state === null ? false : t.text.includes('今日だけ、軽くできます'), line).toBe(false);
    }
    for (const line of ['今日のタスクが多すぎる', '今日は疲れた']) expect(say(REVIEW, line).text.includes('今日だけ、軽くできます'), line).toBe(false);
    // 前からの読みは、そのまま。
    expect(say(PLAN, '今日は時間がない').text.startsWith('今日は何分使えますか？')).toBe(true);
    expect(load(say(PLAN, '今日は休みたい').state)).toBe(0);
    expect(say(PLAN, '今日のタスクは多い？').text.startsWith(`📅 ${TODAY} の予定`)).toBe(true);
  });
});
