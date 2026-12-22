/**
 * パーソナルエージェントの今日の用事 (2026-12-20 · 段 2)。拾う言い回しと、返事に並ぶ物を見る。
 * 期限は実物の `upcomingDeadlines` で数える (ここで法の期限を書き写さない)。
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_BRIEFING_LABEL,
  MAX_BRIEFING_DEADLINES,
  briefingDeadlineLine,
  briefingText,
  dueDeadlines,
  isBriefingCommand,
} from '../agentBriefing';
import { EMPTY_DEADLINE_SETTINGS, sanitizeDeadlineSettings, upcomingDeadlines, type Deadline } from '../deadlineCalendar';

const SOLE_MONTHLY = sanitizeDeadlineSettings({ ...EMPTY_DEADLINE_SETTINGS, entity: 'sole-proprietor', withholding: 'monthly' });
const TODAY = '2027-01-07';

describe('isBriefingCommand —— 拾う言い回し', () => {
  it.each(['おはよう', 'おはようございます', 'おはよー！', ' おはよう。 ', '今日の用事', '今日の用事は？', '今日の用事を教えて', '今日の用事を教えてください', '今日の用事ある?', '今日の用事は何？'])(
    '「%s」は拾う',
    (t) => {
      expect(isBriefingCommand(t)).toBe(true);
    },
  );

  // ★ ほかの持ち主の言い回しは拾わない (ゴールコーチ・期限のカレンダーを開く・自由質問)。
  it.each(['今日の予定', '今日のタスク', '今日やること', '期限を開いて', 'おはようと Slack に送って', 'おはよう、売上を記録して', '昨日の用事', '今日の用事の件で相談'])(
    '「%s」は拾わない',
    (t) => {
      expect(isBriefingCommand(t)).toBe(false);
    },
  );
});

describe('dueDeadlines —— 知らせる段階の済んでいない期限だけ', () => {
  it('知らせる段階に入らない期限と、済んだ期限は外す (近い順のまま)', () => {
    const all = upcomingDeadlines(SOLE_MONTHLY, TODAY);
    const due = dueDeadlines(all);
    expect(due.length).toBeGreaterThan(0);
    expect(due.every((d) => d.level !== null && !d.done)).toBe(true);
    expect(all.some((d) => d.level === null)).toBe(true);
    expect(due.map((d) => d.daysLeft)).toEqual([...due.map((d) => d.daysLeft)].sort((a, b) => a - b));
    const first = due[0]!;
    const doneSettings = sanitizeDeadlineSettings({ ...SOLE_MONTHLY, done: { [first.id]: first.date } });
    expect(dueDeadlines(upcomingDeadlines(doneSettings, TODAY)).map((d) => d.id)).not.toContain(first.id);
  });
});

describe('briefingText —— 返事', () => {
  const deadlines = upcomingDeadlines(SOLE_MONTHLY, TODAY);

  it('覚えていることの近い日付を、期限の後・件数の前に並べる (無ければ見出しも出さない)', () => {
    const memoryDates = [{ memory: '締めは 8 日', date: '2027-01-08', daysLeft: 1 }];
    const base = { deadlines: [], calendarChosen: true, calendarNote: null, memoryCount: 1 };
    expect(briefingText({ ...base, memoryDates }).split('\n').slice(1, 4)).toEqual([
      '近いうちに来る期限はありません。',
      '覚えていることの近い日付:',
      '・「締めは 8 日」—— 2027-01-08 (あと 1 日)',
    ]);
    expect(briefingText({ ...base, memoryDates: [] })).not.toContain('覚えていることの近い日付');
  });

  it('★ 近い期限を題・日付・残りの日数で並べ、覚えている件数と「今やること」を言う', () => {
    const t = briefingText({ deadlines, calendarChosen: true, calendarNote: null, memoryCount: 2, memoryDates: [] });
    expect(t.startsWith('今日の用事です。\n近い期限:\n')).toBe(true);
    for (const d of dueDeadlines(deadlines)) expect(t).toContain(briefingDeadlineLine(d));
    expect(briefingDeadlineLine(dueDeadlines(deadlines)[0]!)).toBe('・源泉所得税の納付 (12 月に差し引いた分) —— 2027-01-10 (あと 3 日)');
    expect(t).toContain('覚えていることが 2 件あります (「何を覚えてる？」で見られます)。');
    expect(t.endsWith('売上の記録や点検などのほかの用事は、「ホーム」の画面の「今やること」に並びます。')).toBe(true);
  });

  it('知らせる期限が無ければそう言う。覚えていることが 0 件なら件数の文を出さない', () => {
    const t = briefingText({ deadlines: [], calendarChosen: true, calendarNote: null, memoryCount: 0, memoryDates: [] });
    expect(t).toBe(['今日の用事です。', '近いうちに来る期限はありません。', '売上の記録や点検などのほかの用事は、「ホーム」の画面の「今やること」に並びます。'].join('\n'));
  });

  it('★ 期限のカレンダーをまだ使っていなければ、選ぶ場所を言う (期限が無いとは言わない)', () => {
    const t = briefingText({ deadlines: [], calendarChosen: false, calendarNote: null, memoryCount: 0, memoryDates: [] });
    expect(t).toContain('期限はまだ数えていません —— 「経営サマリー」の画面の「期限のカレンダー」で法人か個人事業かを選ぶと、ここでも知らせます。');
    expect(t).not.toContain('近いうちに来る期限はありません');
  });

  it('★ 設定を読めなかったら理由を言い、期限が無いとは言わない。記憶を読めなかったらそう言う', () => {
    const t = briefingText({ deadlines: [], calendarChosen: true, calendarNote: '保存領域を読めません', memoryCount: null, memoryDates: [] });
    expect(t).toContain('⚠ 期限の設定を読めませんでした (保存領域を読めません)。');
    expect(t).not.toContain('近いうちに来る期限はありません');
    expect(t).toContain('覚えていることは読めませんでした。');
  });

  it(`期限は ${MAX_BRIEFING_DEADLINES} 件まで並べ、残りは件数と全部が並ぶ場所を言う`, () => {
    const base = dueDeadlines(deadlines)[0]!;
    const many: Deadline[] = Array.from({ length: MAX_BRIEFING_DEADLINES + 2 }, (_, i) => ({ ...base, title: `期限 ${i + 1}`, daysLeft: i }));
    const t = briefingText({ deadlines: many, calendarChosen: true, calendarNote: null, memoryCount: 0, memoryDates: [] });
    expect(t).toContain(`・期限 ${MAX_BRIEFING_DEADLINES} ——`);
    expect(t).not.toContain(`・期限 ${MAX_BRIEFING_DEADLINES + 1} ——`);
    expect(t).toContain('ほか 2 件 —— 「経営サマリー」の画面の「期限のカレンダー」に全部並びます。');
    const exact = briefingText({ deadlines: many.slice(0, MAX_BRIEFING_DEADLINES), calendarChosen: true, calendarNote: null, memoryCount: 0, memoryDates: [] });
    const REST = /ほか \d+ 件/u;
    expect(REST.test(t)).toBe(true); // 針が的に当たる標本
    expect(REST.test(exact)).toBe(false);
  });

  it('札は端末の中だけと名乗る', () => {
    expect(AGENT_BRIEFING_LABEL).toBe('パーソナルエージェント · 今日の用事 (この端末の中だけ)');
  });
});
