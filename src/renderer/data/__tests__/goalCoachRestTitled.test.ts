/**
 * ゴールコーチ: **題の言葉で言う「今日はやらない」** (「費用の書き出しは今日はやらない」) (2026-12-28)。
 *
 * 直す前は、番号を言わないこの形に「計画から外しますか？」と聞いていた (番号で言う「今日は #5 をやらない」は、2026-12-26 に直した)。
 *
 * - 題から 1 つに決まるタスクは、番号で言ったのと同じに読む (今日の予定からだけ外す・戻す。期日も計画も変えない)。
 * - 2 つ以上のタスクを指す言葉は、何も変えずに、そのまま打てる番号の付いた言い方を並べて聞く。
 * - 題の言葉が 1 つだけ・問い・ほかの日・番号の付いた話は、ここでは読まない。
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
/** 題の似たタスクを 2 つ足した計画 (#19・#20)。 */
const TWO = talk(PLAN, ['追加: 店の売上の集計', '追加: 店の売上の集計を送る']);
const todays = (s: CoachState): readonly number[] => dailyPlan(s, TODAY).items.map((n) => n.id);
const nodes = (s: CoachState): string => JSON.stringify(s.nodes);
/** 変えない返事か (計画も、今日だけ外した物も、そのまま)。応えないときも、変えていない。 */
const same = (from: CoachState, line: string): boolean => {
  const t = coachTurn(from, line, TODAY);
  return t === null || (t.state !== null && nodes(t.state) === nodes(from) && JSON.stringify(t.state.rest) === JSON.stringify(from.rest));
};

describe('ゴールコーチ: 題の言葉で言う「今日はやらない」', () => {
  it('標本: 今日の予定は #4・#5、足したタスクは #19・#20', () => {
    expect(todays(PLAN)).toEqual([4, 5]);
    expect(PLAN.nodes.filter((n) => n.id === 4 || n.id === 5).map((n) => n.title)).toEqual(['直近 3 か月の売上と費用を一覧にする', '一番大きい費用を 3 つ書き出す']);
    expect(TWO.nodes.filter((n) => n.id >= 19).map((n) => `${n.id} ${n.title}`)).toEqual(['19 店の売上の集計', '20 店の売上の集計を送る']);
  });

  it('★ 題から 1 つに決まるタスクは、番号で言ったのと同じに、今日の予定からだけ外す (直す前は「計画から外しますか？」と聞いていた)', () => {
    const numbered = say(PLAN, '今日は #5 をやらない');
    expect(numbered.state.rest).toEqual({ day: TODAY, ids: [5] });
    for (const line of [
      '費用の書き出しは今日はやらない',
      '費用の書き出しは今日はやらない。',
      '費用の書き出しは今日やらない',
      '今日は費用の書き出しをやらない',
      '今日は費用の書き出しはやりません',
      '費用の書き出しのやつは今日はパス',
      '費用の書き出しのタスクは今日は休む',
      '費用の書き出しの件は今日は見送る',
      '費用の書き出しを今日の予定から外して',
      '費用の書き出しを今日の予定から外してください',
      '今日の予定から費用の書き出しを外して',
    ]) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions], line).toEqual([numbered.text, numbered.suggestions]);
      expect([t.state.rest, nodes(t.state) === nodes(PLAN), todays(t.state).includes(5)], line).toEqual([{ day: TODAY, ids: [5] }, true, false]);
    }
    expect(numbered.text.startsWith('#5 「一番大きい費用を 3 つ書き出す」を、今日 (2026-12-24) の予定から外しました。期日も計画も変えていません。')).toBe(true);
  });

  it('外したすぐ後の「元に戻して」で、今日の予定に戻る', () => {
    const off = say(PLAN, '費用の書き出しは今日はやらない');
    const back = say(off.state, '元に戻して');
    expect([todays(back.state), back.state.rest, nodes(back.state) === nodes(PLAN)]).toEqual([[4, 5], undefined, true]);
  });

  it('「A と B」は、それぞれが 1 つに決まれば、両方を外す', () => {
    const t = say(PLAN, '売上の一覧と費用の書き出しは今日はやらない');
    expect([t.state.rest, nodes(t.state) === nodes(PLAN)]).toEqual([{ day: TODAY, ids: [4, 5] }, true]);
    expect(t.text).toBe(say(PLAN, '今日は #4 と #5 をやらない').text);
  });

  it('戻す頼みも、題の言葉で言える (「費用の書き出しを今日の予定に戻す」「費用の書き出しはやっぱり今日やる」)', () => {
    const off = say(PLAN, '今日は #4 と #5 をやらない').state;
    for (const [line, numbered] of [
      ['費用の書き出しを今日の予定に戻す', '#5 を今日の予定に戻す'],
      ['費用の書き出しを今日の予定に入れて', '#5 を今日の予定に戻す'],
      ['費用の書き出しはやっぱり今日やる', '#5 は今日やる'],
      ['費用の書き出しは今日やります', '#5 は今日やる'],
    ] as const) {
      const t = say(off, line);
      expect([t.state.rest, t.text], line).toEqual([{ day: TODAY, ids: [4] }, say(off, numbered).text]);
      expect(todays(t.state), line).toContain(5);
    }
    // 外していない物を戻す頼みは、変えずに、そう答える
    expect(say(PLAN, '費用の書き出しを今日の予定に戻す').text).toBe('#5 は、今日の予定から外していません。#5 は、いまも今日の予定に入っています。何も変えていません。');
    // 外していない物の「今日やる」は、前からの読みのまま (期日を今日にする話として、変えずに聞く)
    const today = say(PLAN, '費用の書き出しはやっぱり今日やる');
    expect([today.text.startsWith('#5 「一番大きい費用を 3 つ書き出す」の期日は、まだ変えていません (いまは 2027-02-08)。'), same(PLAN, '費用の書き出しはやっぱり今日やる')]).toEqual([true, true]);
  });

  it('今日の予定に無いタスクは、変えずに、そう答える (番号で言ったときと同じ)', () => {
    const t = say(PLAN, '数字が合わない所は今日はやらない');
    expect([t.text, same(PLAN, '数字が合わない所は今日はやらない')]).toEqual(['#6 は、今日の予定に入っていません (今日の予定: #4・#5)。何も変えていません。', true]);
  });

  it('★ 2 つのタスクを指す言葉は、何も変えずに、そのまま打てる番号の付いた言い方を並べて聞く', () => {
    const off = say(TWO, '今日は何もしない').state;
    const t = say(off, '売上の集計を今日の予定に戻す');
    expect(t.text).toBe('まだ何も変えていません。\n「店の売上の集計」のことなら「#19 を今日の予定に戻す」、「店の売上の集計を送る」のことなら「#20 を今日の予定に戻す」と話してください。');
    expect(t.suggestions).toEqual(['#19 を今日の予定に戻す', '#20 を今日の予定に戻す', '今日の予定', '全体を見せて']);
    expect([nodes(t.state) === nodes(off), t.state.rest]).toEqual([true, off.rest]);
    // 並べた言い方は、打てば、そのタスクだけが戻る
    const one = say(t.state, '#19 を今日の予定に戻す');
    expect(todays(one.state)).toEqual([19]);
    // 片方だけが当てはまるときは、当てはまる方だけを並べる (#19 は戻したので、外せるのは #19・戻せるのは #20)
    expect(say(one.state, '売上の集計は今日はやらない').suggestions).toEqual(['今日は #19 をやらない', '今日の予定', '全体を見せて']);
    expect(say(one.state, '売上の集計を今日の予定に戻す').suggestions).toEqual(['#20 を今日の予定に戻す', '今日の予定', '全体を見せて']);
    // 題をそのまま言えば、そのタスク
    expect(say(off, '店の売上の集計を送るのを今日の予定に戻す').state.rest?.ids.includes(20)).toBe(false);
  });

  it('どれを指しても変わらないなら、まとめて番号で言ったのと同じに答える', () => {
    expect(say(TWO, '売上の集計は今日はやらない').text).toBe('#19・#20 は、今日の予定に入っていません (今日の予定: #4・#5)。何も変えていません。');
    expect(say(TWO, '売上の集計を今日の予定に戻す').text).toBe('#19・#20 は、今日の予定から外していません。#19・#20 は、使える時間に収まらないので、今日の予定に並んでいません (優先度の高い順・期日の早い順に並びます)。今日やるなら、「#19 の優先度を上げて」「#20 の優先度を上げて」と話してください (優先度を上げた物は、済むまで先に並びます)。何も変えていません。');
    expect([same(TWO, '売上の集計は今日はやらない'), same(TWO, '売上の集計を今日の予定に戻す')]).toEqual([true, true]);
  });

  it('4 つ以上を指す言葉は、先の 3 つだけを並べる', () => {
    const four = talk(TWO, ['追加: 店の売上の集計を直す', '追加: 店の売上の集計を見せる', '今日は何もしない']);
    expect(say(four, '売上の集計を今日の予定に戻す').suggestions).toEqual(['#19 を今日の予定に戻す', '#20 を今日の予定に戻す', '#21 を今日の予定に戻す', '今日の予定', '全体を見せて']);
  });

  it('聞き返しの後に聞き直したら、先の聞き返しは消える (次の「はい」で、計画から外れない)', () => {
    const asked = say(say(TWO, '今日は何もしない').state, '店の売上の集計を計画から外す');
    expect(asked.text.startsWith('まだ何も変えていません。#19 「店の売上の集計」を計画から外しますか？')).toBe(true);
    expect(say(asked.state, 'はい').state.nodes.some((n) => n.id === 19)).toBe(false);
    const again = say(asked.state, '売上の集計を今日の予定に戻す');
    const yes = coachTurn(again.state, 'はい', TODAY);
    expect((yes?.state ?? again.state).nodes.some((n) => n.id === 19)).toBe(true);
  });

  it('読まない話: 題の言葉が 1 つだけ・問い・ほかの日・番号の付いた話・計画から外す話は、今日の予定を変えない', () => {
    for (const line of [
      '費用は今日はやらない',
      '書き出しは今日はやらない',
      '今日は仕事をやらない',
      '今日はもうやらない',
      '費用の書き出しは今日はやらない？',
      '費用の書き出しは今日はやらないの',
      '費用の書き出しは明日はやらない',
      '費用の書き出しはやらない',
      '費用の書き出しを計画から外す',
      '#4 の費用の書き出しは今日はやらない',
      '4番の費用の書き出しは今日はやらない',
      '費用の書き出しは今日はやらないけど売上の一覧はやる',
    ])
      expect(same(PLAN, line), line).toBe(true);
    // 題に無い言葉が混ざる話は、コーチが応えない
    expect(coachTurn(PLAN, '費用は今日はやらない', TODAY)).toBeNull();
  });

  it('見直しの途中 (計画を確定する前) は、変えずに、そう答える', () => {
    const t = say(REVIEW, '費用の書き出しは今日はやらない');
    expect([t.text, nodes(t.state) === nodes(REVIEW), t.state.rest]).toEqual(['今日の予定は、計画を確定した後に使えます。何も変えていません。', true, undefined]);
  });

  it('前からの読みは、そのまま: 「今日は何もしない」は全部を外し、「今日は全部やらない」は確かめる', () => {
    expect(todays(say(PLAN, '今日は何もしない').state)).toEqual([]);
    expect(say(PLAN, '今日は全部やらない').text.startsWith('まだ何も変えていません。どのタスクのことかを確かめさせてください。')).toBe(true);
  });
});
