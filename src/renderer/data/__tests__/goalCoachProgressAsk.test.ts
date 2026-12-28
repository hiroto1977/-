/**
 * ゴールコーチ: **進み具合を聞く話** (「進み具合を教えて」「進捗は？」「あと何件？」) (2026-12-28)。
 *
 * 直す前は、コーチが応えなかった (ふつうのチャットへ回っていた)。数字を出す係は「今週の振り返り」として前から在ったが、その言い方を知らないと届かなかった。
 *
 * - 「今週の振り返り」と同じ数字 (完了の件数と率・直近 7 日の完了・期日を過ぎた未完了・期間の経過) を答える。何も変えない。
 * - 話のぜんぶがこの問いのときだけ読む。「進捗を報告するメールを書いて」「プロジェクトの進捗を教えて」は、ほかの係へ。
 * - 進行中の計画だけ。聞き取りの途中・確認中の読みは、変えない。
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
const REVIEW = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし']);
const PLAN = talk(REVIEW, ['進めて']);

describe('ゴールコーチ: 進み具合を聞く話', () => {
  it('★ 「進み具合を教えて」「進捗は？」「あと何件？」に、振り返りの数字で答える (直す前は、コーチが応えなかった)', () => {
    const weekly = say(PLAN, '今週の振り返り');
    expect(weekly.text.startsWith('📊 今週の振り返り (2026-12-24 時点・数字だけで言います)\n・完了 0 / 12 件 (0%)')).toBe(true);
    for (const line of [
      '進み具合を教えて',
      '進み具合はどうですか',
      '今の進み具合は',
      '進み具合',
      '進捗',
      '進捗は？',
      '進捗を教えてください',
      '進捗状況を見せて',
      '全体の進捗はどうなってる？',
      '達成率を見せて',
      '完了率は？',
      'あと何件？',
      'あと何件残ってる？',
      '残りは何件ですか',
      '残りいくつ',
      'どこまで進んだ？',
      'どこまでできた',
    ]) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state.nodes) === JSON.stringify(PLAN.nodes)], line).toEqual([weekly.text, weekly.suggestions, true]);
    }
  });

  it('数字は、いまの計画から出す (完了にした後は、その分が入る)', () => {
    const done = talk(PLAN, ['#4 完了']);
    expect(say(done, 'あと何件？').text).toContain('・完了 1 / 12 件 (8%)');
  });

  it('★ 読まない話: 話の一部に「進捗」「あと何件」が在るだけなら、コーチは応えない', () => {
    for (const line of ['進捗を報告するメールを書いて', 'プロジェクトの進捗を教えて', '部下の進捗はどう？', '進捗を上げるにはどうすればいい？', 'あと何件メールを送ればいい？', '進み具合が悪いので相談したい', '進捗会議の資料を作って'])
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });

  it('進行中の計画だけ: 確認中・聞き取りの途中は、前からの読みのまま', () => {
    expect(say(REVIEW, '進み具合を教えて').text).toBe('計画の確認中です。「進めて」で確定、「見直して」で疑う点の再確認、「やり直し」で最初からになります。');
    const asking = talk(null, ['目標を決めたい', '1', '売上を月100万円にする']);
    expect(say(asking, '進捗').state.answers).toEqual({ goal: '売上を月100万円にする', why: '進捗' });
  });
});
