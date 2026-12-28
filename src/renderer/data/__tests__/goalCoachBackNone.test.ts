/**
 * ゴールコーチ: **戻す物が無いときの「元に戻して」「取り消して」** (2026-12-28)。
 *
 * 直す前は、進行中に戻せる変更が無いと、コーチが応えなかった (計画を知らない係へ回っていた)。
 *
 * - 何も変えずに、戻せる変更が無いことと、直す言い方の聞き方を答える。済んだ物が在れば完了を取り消す言い方を、今日だけ外した物が在れば戻す言い方を添える。
 * - 添える言い方は、そのまま話すと効く物だけ。
 * - 戻せる物が在るとき (完了・変更・期日を動かしたすぐ後) は、前からの読みが戻す。戻せる印に合わない頼み (完了のすぐ後の「期日を元に戻して」) には、偽を言わない (コーチが応えない)。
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
const NONE = '戻せる変更が、いまはありません (「元に戻して」が効くのは、変えたすぐ後だけです)。';
const ASK = '期日・時間・名前を直す言い方は、「期日を変えるには？」のように聞くと答えます。';
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);

describe('ゴールコーチ: 戻す物が無いときの「元に戻して」', () => {
  it('戻せる変更が無いと言う。何も変えない', () => {
    for (const line of ['元に戻して', '元に戻す', '取り消して', '取り消し', 'やっぱり戻して', '間違えた。戻して', 'さっきの変更を取り消して', '期日を元に戻して', '元に戻してください', '元に戻して。', '「元に戻して」', '元に戻して！']) {
      const t = say(PLAN, line);
      expect(t.text, line).toBe(`${NONE}${ASK}`);
      expect(kept(t.state), line).toBe(kept(PLAN));
      expect(t.suggestions, line).toEqual(['今日の予定', '全体を見せて']);
    }
    expect(say(PLAN, '期日を変えるには？').text.startsWith('こう話すと、できます')).toBe(true);
  });

  it('済んだ物が在れば、完了を取り消す言い方を添える (話すと、取り消せる)', () => {
    const state = talk(PLAN, ['#4 完了', '#5 を 15分にする', '元に戻して']);
    const t = say(state, '元に戻して');
    expect(t.text).toBe(`${NONE}完了を取り消すなら「#4 取り消し」と話してください。${ASK}`);
    expect(kept(t.state)).toBe(kept(state));
    expect(say(t.state, '#4 取り消し').state.nodes.find((n) => n.id === 4)?.done).toBe(false);
  });

  it('済んだ印が付いていても、話して取り消せない物 (タスクでない行) は、案内しない', () => {
    const odd: CoachState = { ...PLAN, nodes: PLAN.nodes.map((n) => (n.id === 1 ? { ...n, done: true } : n)) };
    expect(say(odd, '元に戻して').text).toBe(`${NONE}${ASK}`);
  });

  it('済んだ物と、今日だけ外した物の両方が在れば、両方を添える (完了が先)', () => {
    const state = talk(PLAN, ['#4 完了', '今日は #5 をやらない', '今日の予定']);
    expect(say(state, '元に戻して').text).toBe(`${NONE}完了を取り消すなら「#4 取り消し」と話してください。今日だけ外した物を戻すなら「#5 を今日の予定に戻す」と話してください。${ASK}`);
  });

  it('今日だけ外した物が在れば、戻す言い方を添える (話すと、戻る)', () => {
    const state = talk(PLAN, ['今日は #4 をやらない', '今日の予定']);
    const t = say(state, '元に戻して');
    expect(t.text).toBe(`${NONE}今日だけ外した物を戻すなら「#4 を今日の予定に戻す」と話してください。${ASK}`);
    expect(say(t.state, '#4 を今日の予定に戻す').state.rest?.ids ?? []).toEqual([]);
    expect(state.rest?.ids).toEqual([4]);
  });

  it('戻せる物が在るときは、前からの読みが戻す', () => {
    const done = say(PLAN, '#4 完了').state;
    expect(say(done, '元に戻して').text.startsWith('↩ #4 ')).toBe(true);
    const edited = say(PLAN, '#4 を 15分にする').state;
    expect(say(edited, '元に戻して').text.startsWith('↩ ひとつ前の状態に戻しました')).toBe(true);
    const moved = say(PLAN, '#4 を1週間延ばして').state;
    expect(say(moved, '元に戻して').state.nodes.find((n) => n.id === 4)?.due).toBe('2027-02-08');
    const rested = say(PLAN, '今日は #4 をやらない').state;
    expect(say(rested, '元に戻して').state.rest?.ids ?? []).toEqual([]);
  });

  it('戻せる印に合わない頼みには、「戻せる変更が無い」と言わない (コーチが応えない)', () => {
    expect(coachTurn(say(PLAN, '#4 完了').state, '期日を元に戻して', TODAY)).toBeNull();
    expect(coachTurn(say(PLAN, '#4 を 15分にする').state, '期日を元に戻して', TODAY)).toBeNull();
    // 今日だけ外したすぐ後は、「元に戻して」で戻せる。「戻せる変更が無い」は偽になる
    expect(coachTurn(say(PLAN, '今日は #4 をやらない').state, '期日を元に戻して', TODAY)).toBeNull();
    // 次の日は、外した印がもう効いていない (戻せる変更は無い)
    expect(coachTurn(say(PLAN, '今日は #4 をやらない').state, '期日を元に戻して', '2026-12-25')?.text).toBe(`${NONE}${ASK}`);
  });

  it('戻す頼みでない話は、読まない。前からの読み・計画の確認中は、そのまま', () => {
    for (const line of ['元に戻せる？', '元に戻したくない', '元通りにして', '戻して欲しい資料がある', '元に戻してから考える']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    expect(say(PLAN, '完了を取り消して').text).toBe('取り消せる完了はありません (完了にしたタスクがまだありません)。');
    expect(say(PLAN, '#4 を元に戻して').text.startsWith('#4 ')).toBe(true);
    expect(say(REVIEW, '元に戻して').text.startsWith('計画の確認中です。')).toBe(true);
  });
});
