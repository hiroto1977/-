/**
 * ゴールコーチ: **「あす」「来年」「今年中に」と言った先の日の「完了」** (2026-12-28)。
 *
 * 直す前は、「明日 #5 完了」「あした #5 完了」は何も変えずに聞き返すのに、**「あす #5 完了」「来年 #5 完了」「今年中に #5 完了」は、その場で完了にしていた**
 * (先の日を言う言葉の並びに「あす」「来年」「今年」が抜けていた)。
 *
 * - 「あす」は、「明日」「あした」と同じに読む (どの言い回しでも、同じ答え)。
 * - 「来年 #5 完了」「今年中に #5 完了」「来年中に #5 完了」は、済んだ報告として読まない (何も変えずに聞き返す)。
 * - 「まあすぐ終わるので」「じゃあすぐに」の中の字の並びは、「あす」として読まない。済んだと言い切った後の「あすは #6」も、今までどおり。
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
const ASKING = talk(PLAN, ['#4 の期日を変えたい']);
const done = (s: CoachState, id: number): boolean => s.nodes.find((n) => n.id === id)?.done === true;
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null]);
const UNCLEAR = 'まだ何も変えていません。\n#5 「一番大きい費用を 3 つ書き出す」は、いま未完了です。終わったら「#5 完了」、進まないときは「#5 できなかった」と話してください。';
/** 日の言葉をそろえた返事 (言葉だけが違う返事を、同じと数える)。 */
const shape = (state: CoachState, line: string): string => {
  const t = coachTurn(state, line, TODAY);
  return t === null ? 'AI' : JSON.stringify([t.state === null ? null : kept(t.state), t.state?.dueFor ?? null, t.text.replace(/明日|あした|あす/gu, 'D'), t.suggestions.map((v) => v.replace(/明日|あした|あす/gu, 'D'))]);
};

describe('ゴールコーチ: 「あす」「来年」「今年中に」と言った先の日の「完了」', () => {
  it('標本: 「明日 #5 完了」は、何も変えずに聞き返す。「今日 #5 完了」「昨日 #5 完了」は、完了にする', () => {
    const t = say(PLAN, '明日 #5 完了');
    expect([t.text, kept(t.state)]).toEqual([UNCLEAR, kept(PLAN)]);
    expect([done(say(PLAN, '今日 #5 完了').state, 5), done(say(PLAN, '昨日 #5 完了').state, 5), done(PLAN, 5)]).toEqual([true, true, false]);
  });

  it('★ 「あす #5 完了」は、完了にしない (「明日 #5 完了」と同じ返事)', () => {
    for (const line of ['あす #5 完了', 'あす#5完了', 'あすには #5 完了', 'あすまでに #5 完了', 'あす #5 を完了', 'あす #5 完了にして', 'あす #5 完了でお願いします', 'あす #5 完了にします']) {
      const t = say(PLAN, line);
      expect(done(t.state, 5), line).toBe(false);
      expect(kept(t.state), line).toBe(kept(PLAN));
      expect(t.text, line).toBe(UNCLEAR);
    }
  });

  it('★ 「#5 はあす完了」は、完了にせず、期日を聞く (「#5 は明日完了」と同じ)。計画の確認中も同じ', () => {
    for (const base of [PLAN, REVIEW]) {
      const t = say(base, '#5 はあす完了');
      expect([done(t.state, 5), t.state.dueFor !== undefined, t.text.startsWith('#5 「一番大きい費用を 3 つ書き出す」の期日 (いまは 2027-02-08) をいつにしますか？')]).toEqual([false, true, true]);
      expect(shape(base, '#5 はあす完了')).toBe(shape(base, '#5 は明日完了'));
    }
  });

  it('★ どの言い回しでも、「あす」は「明日」「あした」と同じ答え (進行中・確認中・期日を聞いたまま)', () => {
    const FRAMES = [
      '{D} #5 完了', '{D}#5完了', '{D}には #5 完了', '{D}までに #5 完了', '#5 は{D}完了', '#5 は{D}完了します', '{D} #5 をやる', '{D} #5 完了しました', '{D}やるので #5 完了', '#5 完了 {D}',
      '#5 を{D}に延ばして', '#5 の期日は{D}', '{D}の予定', '{D}は #5 と #6 をやる', '#5 は{D}', '{D}に #5 を終わらせる', '#5 {D}終わります', '{D}は休み', '#5 を{D}までに', '{D}、#5 完了',
      '#5 完了。{D}は #6', '#5 は{D}やります', '#4 の期日を{D}に変えて', '{D}から #5 を始める。#4 完了', '#4 完了、#5 は{D}完了',
    ];
    for (const base of [PLAN, REVIEW, ASKING]) {
      for (const frame of FRAMES) {
        const [tomorrow, ashita, asu] = ['明日', 'あした', 'あす'].map((d) => shape(base, frame.replace('{D}', d)));
        expect(asu, `${base.phase}: ${frame}`).toBe(tomorrow);
        expect(ashita, `${base.phase}: ${frame}`).toBe(tomorrow);
      }
    }
  });

  it('★ 「来年 #5 完了」「今年中に #5 完了」「来年中に #5 完了」は、完了にしない', () => {
    for (const line of ['来年 #5 完了', '来年には #5 完了', '今年中に #5 完了', '来年中に #5 完了', '今年のうちに #5 完了', '来年 #5 完了にして', '来年 #5 完了でお願いします']) {
      const t = say(PLAN, line);
      expect([done(t.state, 5), kept(t.state) === kept(PLAN), t.text], line).toEqual([false, true, UNCLEAR]);
    }
  });

  it('字の並びの中の「あす」・済んだと言い切った話・わけの中の年は、今までどおり完了にする', () => {
    for (const line of ['まあすぐ終わるので #5 完了', 'じゃあすぐに #5 完了', '#5 完了。あすは #6', '#5 完了しました。あすは休み', '来年の準備ができたので #5 完了', '今年中に終わらせたかったので #5 完了', '今年中に #5 完了した']) {
      expect(done(say(PLAN, line).state, 5), line).toBe(true);
    }
    // 「まあすぐ」の中の字の並びで、期日を聞かない (進行中は、いまの様子を答える。確認中は、決まった案内)
    expect(say(PLAN, '#5 はまあすぐ終わります').text).toBe(UNCLEAR);
    expect(say(REVIEW, '#5 はまあすぐ終わります').text.startsWith('計画の確認中です。')).toBe(true);
  });
});
