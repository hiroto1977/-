/**
 * ゴールコーチ: **「コーチの使い方」の案内** (2026-12-29)。種類ごとに 1 行に分け、尋ねる言い方 (「すぐ終わるタスクは？」ほか) も載せる。
 *
 * 直す前は、16 個の言い方が 1 行に続いていて、尋ねる言い方は 1 つも載っていなかった。会話アシスタント全体の案内 (「何ができる？」) には、コーチの事が無かった。
 *
 * - 挙げた言い方は、いまの計画でそのまま話すと、コーチが答える物だけ (○○ と #番号 は、置き換える所)。尋ねる言い方は、何も変えない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn } from '../goalCoach';
import { replyTo } from '../chatbot';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const PLAN = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし', '進めて'].reduce<CoachState | null>((s, l) => say(s, l).state, null) as CoachState;
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase]);
const phrases = (line: string): string[] => [...line.matchAll(/「([^」]+)」/gu)].map((m) => String(m[1]));

describe('ゴールコーチ: 「コーチの使い方」の案内', () => {
  it('★ 種類ごとに 1 行ずつ。見る・尋ねる・記録する (変える)・目標を直す', () => {
    const t = say(PLAN, 'コーチの使い方');
    expect(t.text.split('\n').map((l) => l.slice(0, 9))).toEqual(['使える言い方: か', '📅 見る: 「今', '❓ 尋ねる: 「何', '✅ 記録する・変え', '🎯 目標を直す: ', 'ほかの変え方は、「'].map((l) => l.slice(0, 9)));
    expect([kept(t.state), t.suggestions]).toEqual([kept(PLAN), ['今日の予定', '全体を見せて', '見直して']]);
  });

  it('★ 「見る」「尋ねる」の言い方は、そのまま話すと、計画を変えずに答える (決まった聞き返しではない)', () => {
    const lines = say(PLAN, 'コーチの使い方').text.split('\n');
    const [look, ask] = [phrases(lines[1] ?? ''), phrases(lines[2] ?? '')];
    expect(look).toEqual(['今日の予定', '明日の予定', '全体を見せて', '今週の振り返り']);
    expect(ask).toEqual(['何が残ってる？', '今週が期日のタスクは？', 'すぐ終わるタスクは？', '期限まであと何日？', '今の段階は？', '習慣は？']);
    const answers = [...look, ...ask].map((p) => say(PLAN, p));
    for (const a of answers) expect([kept(a.state), /見当たりません|教えてください。|分かりませんでした/u.test(a.text)], a.text).toEqual([kept(PLAN), false]);
    // どれも、別の答え
    expect(new Set(answers.map((a) => a.text)).size).toBe(10);
  });

  it('★ 「記録する・変える」の言い方と「期日を変えるには？」も、そのまま話すと効く', () => {
    const lines = say(PLAN, 'コーチの使い方').text.split('\n');
    const change = phrases(lines[3] ?? '');
    expect(change).toEqual(['#4 完了', '#4 優先度を上げて', '#4 習慣にする', '#4 できなかった', '#4 を分けて', '#4 の期日を延ばす: 1週間', '追加: ○○']);
    for (const p of change.filter((x) => x !== '#4 できなかった')) expect(kept(say(PLAN, p).state), p).not.toBe(kept(PLAN));
    expect(say(PLAN, '期日を変えるには？').text).toContain('こう話すと、できます');
    expect(phrases(lines[5] ?? '')).toEqual(['期日を変えるには？', '#番号 取り消し', '全体を見せて']);
  });

  it('★ 会話アシスタント全体の案内 (「何ができる？」) にも、コーチの始め方が載っている。言い方は、そのまま話すと始まる', () => {
    const line = replyTo('何ができる？', { services: [], org: { executives: [], teams: [] } } as never).text.split('\n').find((l) => l.startsWith('・目標のコーチ'));
    expect(phrases(line ?? '')).toEqual(['目標を決めたい', 'コーチの使い方']);
    expect(say(null, '目標を決めたい').text.startsWith('🎯 ゴールコーチです。')).toBe(true);
  });
});
