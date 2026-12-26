/**
 * ゴールコーチ: **「#5 以外を…」「#5 を除いて…」** (2026-12-26)。
 *
 * 直す前は、除いたはずの番号を頼みの相手として読んでいた —— 「#5 を除いて1週間延ばして」は #5 だけを延ばし、
 * 「#5 以外は1週間延ばして」は #5 の期日をいつにするかを聞き、「#5 以外を完了にして」は #5 の様子を答えていた。
 *
 * - 言われた番号は変えない。
 * - ほかのタスクが、今日の予定の残りか、済んでいない物ぜんぶかは決まらないので、**何も変えずに**、番号の付いた言い方を返す。
 * - 返す言い方は、そのまま話して通る物だけ。1 つなら「はい」でも行う。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, dailyPlan, withoutAsked, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const REVIEW = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし']);
const PLAN = talk(REVIEW, ['進めて']);
const OTHERS = '#4 と #6 と #8 と #9 と #10 と #12 と #13 と #14 と #16 と #17 と #18';
/** 変わったタスク (番号と、変わった物)。 */
const changed = (from: CoachState, to: CoachState): readonly string[] =>
  to.nodes.flatMap((n) => {
    const o = from.nodes.find((x) => x.id === n.id);
    return o === undefined || JSON.stringify(o) === JSON.stringify(n) ? [] : [`${n.id}${o.done !== n.done ? '完' : o.due !== n.due ? `=${String(n.due)}` : '変'}`];
  });

describe('ゴールコーチ: 「#5 以外」「#5 を除いて」', () => {
  it('標本: 今日の予定は #4 と #5。済んでいないタスクは 12 件', () => {
    expect(dailyPlan(PLAN, TODAY).items.map((n) => n.id)).toEqual([4, 5]);
    expect(PLAN.nodes.filter((n) => n.kind === 'task' && !n.done).length).toBe(12);
  });

  it('★ 除いた番号は変えない。何も変えずに、ほかのタスクの番号の付いた言い方を返す (直す前は #5 を延ばした・#5 の日を聞いた)', () => {
    const ASK = 'まだ何も変えていません (#5 は変えません)。#5 のほかの、どのタスクのことかを確かめさせてください。';
    for (const [line, want] of [
      ['#5 以外を1週間延ばして', '#4 を1週間延ばして'],
      ['#5 以外は1週間延ばして', '#4 は1週間延ばして'],
      ['#5 以外の期日を1週間延ばして', '#4 の期日を1週間延ばして'],
      ['#5以外全部1週間延ばして', '#4 を1週間延ばして'],
      ['#5 以外を全部1週間延ばして', '#4 を1週間延ばして'],
      ['#5 以外のタスクを1週間延ばして', '#4 を1週間延ばして'],
      ['5番以外を1週間延ばして', '#4 を1週間延ばして'],
      ['#5 を除いて1週間延ばして', '#4 を1週間延ばして'],
      ['#5 を除いて全部1週間延ばして', '#4 を1週間延ばして'],
      ['#5 を除く全部を3日延ばして', '#4 を3日延ばして'],
      ['全部1週間延ばして。#5 は除いて', '#4 を1週間延ばして'],
      ['#5 以外を計画から外す', '#4 を計画から外す'],
    ] as const) {
      const t = say(PLAN, line);
      expect(withoutAsked(t.state), line).toEqual(PLAN);
      expect(t.text, line).toBe(`${ASK}\n・今日の予定の残り (#4): 「${want}」\nこれでよければ「はい」と答えるか、下のボタンを押してください。`);
      expect(t.suggestions, line).toEqual([want, '今日の予定', '全体を見せて']);
      // ボタンの言い方も「はい」も、#4 だけを変える (#5 は変えない)
      for (const next of [want, 'はい']) {
        const done = say(t.state, next).state;
        expect(done.nodes.find((n) => n.id === 5), `${line} → ${next}`).toEqual(PLAN.nodes.find((n) => n.id === 5));
        expect(done.nodes.filter((n) => n.id !== 4), `${line} → ${next}`).toEqual(PLAN.nodes.filter((n) => n.id !== 4));
        expect(JSON.stringify(done.nodes.find((n) => n.id === 4) ?? null), `${line} → ${next}`).not.toBe(JSON.stringify(PLAN.nodes.find((n) => n.id === 4)));
      }
      // 「いいえ」・ほかの話では、変えない
      for (const next of ['いいえ', 'うーん', '今日の予定']) expect(changed(PLAN, coachTurn(t.state, next, TODAY)?.state ?? PLAN), `${line} → ${next}`).toEqual([]);
      // 外す頼みは、「わかりました」では行わない
      if (want.endsWith('計画から外す')) expect(coachTurn(t.state, 'わかりました', TODAY)?.state?.nodes ?? PLAN.nodes, line).toEqual(PLAN.nodes);
    }
  });

  it('★ 今日の予定の残りと、済んでいない物ぜんぶの両方で通るなら、両方を出して選んでもらう', () => {
    for (const [line, a, b] of [
      ['#5 以外を完了にして', '#4 を完了にして', `${OTHERS} を完了にして`],
      ['#5 以外は完了', '#4 は完了', `${OTHERS} は完了`],
      ['#5 以外できた', '#4 できた', `${OTHERS} できた`],
      ['今日の分は #5 以外完了', '#4 完了', `${OTHERS} 完了`],
      ['#5 以外を2月15日にして', '#4 を2月15日にして', `${OTHERS} を2月15日にして`],
      ['#5 以外の優先度を上げて', '#4 の優先度を上げて', `${OTHERS} の優先度を上げて`],
    ] as const) {
      const t = say(PLAN, line);
      expect(withoutAsked(t.state), line).toEqual(PLAN);
      expect(t.text, line).toBe(`まだ何も変えていません (#5 は変えません)。#5 のほかの、どのタスクのことかを確かめさせてください。\n・今日の予定の残り (#4): 「${a}」\n・済んでいないタスクぜんぶ (11 件): 「${b}」\n下のボタンから 1 つ選べます。`);
      expect(t.suggestions, line).toEqual([a, b, '今日の予定', '全体を見せて']);
      // どちらの言い方も、そのまま通る。#5 は変えない
      const [one, all] = [say(t.state, a).state, say(t.state, b).state];
      expect(changed(PLAN, one).map((v) => Number.parseInt(v, 10)), line).toEqual([4]);
      expect(changed(PLAN, all).map((v) => Number.parseInt(v, 10)), line).toEqual([4, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18]);
      // 「1」「2」でも選べる。2 つ在るときの「はい」では、変えない
      expect(say(t.state, '1').state.nodes, line).toEqual(one.nodes);
      expect(say(t.state, '2').state.nodes, line).toEqual(all.nodes);
      expect(changed(PLAN, coachTurn(t.state, 'はい', TODAY)?.state ?? PLAN), line).toEqual([]);
    }
  });

  it('★ 通る言い方が無いのに、ほかの読みが言われた番号を変える・聞くなら、何も変えずに、済んでいないタスクの番号を言う (通らないボタンは出さない)', () => {
    // 今日の予定の残りが無い (#4 も #5 も除いた)。ぜんぶは、最後の段階が目標の期限を超えるので延ばせない。直す前は #4 と #5 を延ばした・#4 の日を聞いた
    for (const line of ['#4 と #5 を除いて1週間延ばして', '#4 と #5 以外は1週間延ばして']) {
      const t = say(PLAN, line);
      expect([t.state, t.text, t.suggestions], line).toEqual([
        PLAN,
        'まだ何も変えていません (#4・#5 も変えていません)。#4・#5 のほかのタスクを、まとめては変えられませんでした。\n変えるタスクを、番号で話してください。済んでいないタスクは #6・#8・#9・#10・#12・#13・#14・#16・#17・#18 です。',
        ['今日の予定', '全体を見せて'],
      ]);
    }
    // ほかの読みが何も変えず、タスクのことも聞かないなら、その読みに任せる (#5 は変えない)
    for (const line of ['#5 以外を消して', '#5 以外は大丈夫', '#4 と #5 以外を1週間延ばして']) expect(changed(PLAN, coachTurn(PLAN, line, TODAY)?.state ?? PLAN), line).toEqual([]);
    // 計画に無い番号
    const lost = say(PLAN, '#99 以外を完了にして');
    expect([lost.state, lost.text]).toEqual([PLAN, '99 番のタスクは、計画にありません。何も変えていません。「全体を見せて」で番号を確かめてください。']);
    // ほかに済んでいないタスクが無い
    const last = talk(PLAN, [`${OTHERS} 完了`]);
    const none = say(last, '#5 以外を完了にして');
    expect([none.state, none.text]).toEqual([last, '#5 のほかに、済んでいないタスクはありません。何も変えていません。']);
  });

  it('★ 計画の確認中は、済んでいない物ぜんぶだけを出す。「はい」では、その頼みを行い、計画は確定しない', () => {
    const t = say(REVIEW, '#5 以外を2月15日にして');
    const want = `${OTHERS} を2月15日にして`;
    expect(withoutAsked(t.state)).toEqual(REVIEW);
    expect(t.text).toBe(`まだ何も変えていません (#5 は変えません)。#5 のほかの、どのタスクのことかを確かめさせてください。\n・済んでいないタスクぜんぶ (11 件): 「${want}」\nこれでよければ「はい」と答えるか、下のボタンを押してください。`);
    expect(t.suggestions).toEqual([want, '進めて', '見直して', 'やり直し']);
    const done = say(t.state, 'はい').state;
    expect([done.phase, changed(REVIEW, done).length, done.nodes.find((n) => n.id === 5)]).toEqual(['review', 11, REVIEW.nodes.find((n) => n.id === 5)]);
    // 通る言い方が無いときも、#5 を変えず、確定もしない (直す前は、確認中でも #5 を延ばした)
    for (const line of ['#5 を除いて1週間延ばして', '#5 以外は1週間延ばして', '#5 以外を1週間延ばして', '#4 以外は問題ないので、進めて']) {
      const none = say(REVIEW, line);
      expect([withoutAsked(none.state), none.suggestions], line).toEqual([REVIEW, ['進めて', '見直して', 'やり直し']]);
      expect(say(none.state, 'はい').state.phase, line).toBe('review');
    }
    expect(say(REVIEW, '#5 を除いて1週間延ばして').text.startsWith('まだ何も変えていません (#5 も変えていません)。')).toBe(true);
  });

  it('★ 「以外」の話ではない物は、今までどおり (足す頼み・目標の言葉・範囲から除く話・問い)', () => {
    // 足すタスクの題・新しい目標の言葉の中の「#5 以外」
    expect(say(PLAN, '追加: #5 以外の費用を調べる').state.nodes.at(-1)?.title).toBe('#5 以外の費用を調べる');
    expect(say(PLAN, '目標を変える: #5 以外の商品を売る').state.answers.goal).toBe('#5 以外の商品を売る');
    // 足す頼みの題の中の「以外」は、足す頼みとして読む (題を聞き返す)
    for (const line of ['#5 以外の費用を調べるを追加して', '#5 以外の費用を調べるも追加で']) expect([say(PLAN, line).state, say(PLAN, line).text.startsWith('足すタスクの名前が読めませんでした。')], line).toEqual([PLAN, true]);
    // ほかの番号も言った話は、その番号の話として読む (「以外」の言い方に混ぜない)
    for (const line of ['#5 以外と #6 を1週間延ばして', '#5 以外を #6 と一緒に1週間延ばして']) {
      const t = say(PLAN, line);
      expect([changed(PLAN, t.state), t.text.includes('のほかの'), t.suggestions.some((v) => v.includes('#4'))], line).toEqual([[], false, false]);
    }
    // 範囲を言ってから除く話は、範囲の残りを行う
    expect(changed(PLAN, say(PLAN, '#4〜#6 を1週間延ばして。#5 は除いて').state)).toEqual(['4=2027-02-15', '6=2027-02-15']);
    // 問い・相談・番号だけの話は、ここでは読まない (#5 も変えない)
    for (const line of ['#5 以外はどうなってる？', '#5 以外を延ばす方法を教えて', '#5 以外', '#5 を除いて', '#4 から #6 まで、#5 以外を1週間延ばして']) expect(changed(PLAN, coachTurn(PLAN, line, TODAY)?.state ?? PLAN), line).toEqual([]);
    for (const line of ['#5 以外はどうなってる？', '#5 以外を延ばす方法を教えて', '#5 を除いて1週間延ばせる？', '#5 以外は完了でいい？']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });
});
