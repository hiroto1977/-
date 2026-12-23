/**
 * パーソナルエージェントの今日の用事 (2026-12-20 · 段 2)。拾う言い回しと、返事に並ぶ物を見る。
 * 期限は実物の `upcomingDeadlines` で数える (ここで法の期限を書き写さない)。
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_BRIEFING_LABEL,
  COACH_PLAN_PHRASE,
  MAX_BRIEFING_COACH_TASKS,
  MAX_BRIEFING_DEADLINES,
  briefingActions,
  briefingCoachChips,
  briefingCoachLines,
  briefingDeadlineLine,
  briefingScreens,
  briefingText,
  dueDeadlines,
  isBriefingCommand,
} from '../agentBriefing';
import { coachTurn, dailyPlan, newCoachState, type CoachState, type DailyPlan, type GoalNode } from '../goalCoach';
import type { NextAction, NextActions } from '../nextActions';
import { EMPTY_DEADLINE_SETTINGS, sanitizeDeadlineSettings, upcomingDeadlines, type Deadline } from '../deadlineCalendar';

const SOLE_MONTHLY = sanitizeDeadlineSettings({ ...EMPTY_DEADLINE_SETTINGS, entity: 'sole-proprietor', withholding: 'monthly' });
const TODAY = '2027-01-07';

const action = (patch: Partial<NextAction>): NextAction => ({ id: 'sales-gap', level: 'soon', title: '売上の記録が止まっています', why: '理由', target: 'sales', ...patch });
const actionsOf = (list: readonly NextAction[], hidden = 0): NextActions => ({ actions: list, hidden, counts: { now: 0, soon: list.length } });
const labelOf = (id: string): string => `画面:${id}`;
const NO_ACTIONS = { nextActions: actionsOf([]), coachPlan: null, labelOf };
const HOME = '理由と進め方は、「ホーム」の画面の「今やること」に並びます。';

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
    expect(briefingText({ ...base, memoryDates, ...NO_ACTIONS }).split('\n').slice(1, 4)).toEqual([
      '近いうちに来る期限はありません。',
      '覚えていることの近い日付:',
      '・「締めは 8 日」—— 2027-01-08 (あと 1 日)',
    ]);
    expect(briefingText({ ...base, memoryDates: [], ...NO_ACTIONS })).not.toContain('覚えていることの近い日付');
  });

  it('★ 近い期限を題・日付・残りの日数で並べ、覚えている件数と「今やること」を言う', () => {
    const t = briefingText({ deadlines, calendarChosen: true, calendarNote: null, memoryCount: 2, memoryDates: [], ...NO_ACTIONS });
    expect(t.startsWith('今日の用事です。\n近い期限:\n')).toBe(true);
    for (const d of dueDeadlines(deadlines)) expect(t).toContain(briefingDeadlineLine(d));
    expect(briefingDeadlineLine(dueDeadlines(deadlines)[0]!)).toBe('・源泉所得税の納付 (12 月に差し引いた分) —— 2027-01-10 (あと 3 日)');
    expect(t).toContain('覚えていることが 2 件あります (「何を覚えてる？」で見られます)。');
    expect(t.endsWith(HOME)).toBe(true);
  });

  it('知らせる期限が無ければそう言う。覚えていることが 0 件なら件数の文を出さない', () => {
    const t = briefingText({ deadlines: [], calendarChosen: true, calendarNote: null, memoryCount: 0, memoryDates: [], ...NO_ACTIONS });
    expect(t).toBe(['今日の用事です。', '近いうちに来る期限はありません。', 'ほかに、今すぐやることは見つかりませんでした。', HOME].join('\n'));
  });

  it('★ 期限のカレンダーをまだ使っていなければ、選ぶ場所を言う (期限が無いとは言わない)', () => {
    const t = briefingText({ deadlines: [], calendarChosen: false, calendarNote: null, memoryCount: 0, memoryDates: [], ...NO_ACTIONS });
    expect(t).toContain('期限はまだ数えていません —— 「経営サマリー」の画面の「期限のカレンダー」で法人か個人事業かを選ぶと、ここでも知らせます。');
    expect(t).not.toContain('近いうちに来る期限はありません');
  });

  it('★ 設定を読めなかったら理由を言い、期限が無いとは言わない。記憶を読めなかったらそう言う', () => {
    const t = briefingText({ deadlines: [], calendarChosen: true, calendarNote: '保存領域を読めません', memoryCount: null, memoryDates: [], ...NO_ACTIONS });
    expect(t).toContain('⚠ 期限の設定を読めませんでした (保存領域を読めません)。');
    expect(t).not.toContain('近いうちに来る期限はありません');
    expect(t).toContain('覚えていることは読めませんでした。');
  });

  it(`期限は ${MAX_BRIEFING_DEADLINES} 件まで並べ、残りは件数と全部が並ぶ場所を言う`, () => {
    const base = dueDeadlines(deadlines)[0]!;
    const many: Deadline[] = Array.from({ length: MAX_BRIEFING_DEADLINES + 2 }, (_, i) => ({ ...base, title: `期限 ${i + 1}`, daysLeft: i }));
    const t = briefingText({ deadlines: many, calendarChosen: true, calendarNote: null, memoryCount: 0, memoryDates: [], ...NO_ACTIONS });
    expect(t).toContain(`・期限 ${MAX_BRIEFING_DEADLINES} ——`);
    expect(t).not.toContain(`・期限 ${MAX_BRIEFING_DEADLINES + 1} ——`);
    expect(t).toContain('ほか 2 件 —— 「経営サマリー」の画面の「期限のカレンダー」に全部並びます。');
    const exact = briefingText({ deadlines: many.slice(0, MAX_BRIEFING_DEADLINES), calendarChosen: true, calendarNote: null, memoryCount: 0, memoryDates: [], ...NO_ACTIONS });
    const REST = /ほか \d+ 件/u;
    expect(REST.test(t)).toBe(true); // 針が的に当たる標本
    expect(REST.test(exact)).toBe(false);
  });

  const quiet = { deadlines: [], calendarChosen: true, calendarNote: null, memoryCount: 0, memoryDates: [], coachPlan: null, labelOf };

  it('★ 「今やること」を段階・題・画面の名前で並べ、期限の用事は 2 度言わず、切った件数も言う', () => {
    const list = actionsOf([action({ id: 'deadline-now', title: '期限の用事' }), action({ id: 'claims-open', level: 'now', title: '苦情が 1 件', target: 'home' }), action({})], 2);
    expect(briefingText({ ...quiet, nextActions: list }).split('\n')).toEqual([
      '今日の用事です。',
      '近いうちに来る期限はありません。',
      '今やること (下のボタンで画面を開けます):',
      '・[急ぎ] 苦情が 1 件 → 画面:home',
      '・[早めに] 売上の記録が止まっています → 画面:sales',
      'ほかに 2 件あります (上の用事が片付くと出ます)。',
      HOME,
    ]);
    expect(briefingActions(list).map((a) => a.id)).toEqual(['claims-open', 'sales-gap']);
  });

  it('★ 記録を読めなかったら「やることは無い」と言わず、確かめる場所を言う', () => {
    const t = briefingText({ ...quiet, nextActions: null });
    expect(t.endsWith('⚠ 「今やること」は、記録を読めなかったので並べられませんでした。「ホーム」の画面で確かめてください。')).toBe(true);
    expect(t).not.toContain('見つかりませんでした');
  });

  it('画面を開くボタンは、同じ画面なら先の用事の面で 1 つだけ', () => {
    const list = actionsOf([action({ id: 'goal-behind', target: 'overview', view: 'goal' }), action({ id: 'month-close', target: 'overview' }), action({}), action({ id: 'deadline-soon', target: 'home' })]);
    expect(briefingScreens(list, labelOf)).toEqual([
      { memory: '売上の記録が止まっています', id: 'overview', label: '画面:overview', inner: null, viewKey: 'goal' },
      { memory: '売上の記録が止まっています', id: 'sales', label: '画面:sales', inner: null, viewKey: null },
    ]);
  });

  it('札は端末の中だけと名乗る', () => {
    expect(AGENT_BRIEFING_LABEL).toBe('パーソナルエージェント · 今日の用事 (この端末の中だけ)');
  });
});

describe('ゴールコーチの今日のタスクを並べる (2026-12-23)', () => {
  const task = (id: number, patch: Partial<GoalNode> = {}): GoalNode => ({ id, parent: 1, kind: 'task', title: `タスク ${id}`, due: '2027-01-10', minutes: 20, done: false, ...patch });
  const planOf = (items: readonly GoalNode[], overdue: readonly GoalNode[] = []): DailyPlan => ({ items, overdue, minutes: items.reduce((a, t) => a + t.minutes, 0), budget: 60 });
  const HOW = `「${COACH_PLAN_PHRASE}」と話すと、終わった印を付けるボタンが出ます。`;
  const quiet = { deadlines: [], calendarChosen: true, calendarNote: null, memoryCount: 0, memoryDates: [], nextActions: actionsOf([]), labelOf };

  it('★ 計画が動いていなければ 1 行も足さず、ボタンも足さない', () => {
    expect(briefingCoachLines(null)).toEqual([]);
    expect(briefingCoachChips(null)).toEqual([]);
    expect(briefingText({ ...quiet, coachPlan: null })).not.toContain('ゴールコーチ');
  });

  it('★ 番号・題・分を並べ、件数と合計の分を言い、記録の言い方を案内する。ボタンは「今日の予定」', () => {
    const plan = planOf([task(4, { title: '見積もりを 1 件送る', minutes: 30 }), task(7, { repeat: 'daily', minutes: 10 })]);
    expect(briefingCoachLines(plan)).toEqual(['ゴールコーチの今日のタスク (2 件・40 分):', '・#4 見積もりを 1 件送る (30分)', '・#7 タスク 7 (10分)', HOW]);
    expect(briefingCoachChips(plan)).toEqual(['今日の予定']);
  });

  it('期限・覚えていることの後、「今やること」の前に並ぶ', () => {
    const plan = planOf([task(4)]);
    expect(briefingText({ ...quiet, memoryCount: 2, coachPlan: plan }).split('\n')).toEqual([
      '今日の用事です。',
      '近いうちに来る期限はありません。',
      '覚えていることが 2 件あります (「何を覚えてる？」で見られます)。',
      'ゴールコーチの今日のタスク (1 件・20 分):',
      '・#4 タスク 4 (20分)',
      HOW,
      'ほかに、今すぐやることは見つかりませんでした。',
      HOME,
    ]);
  });

  it('★ 残っていなければそう言い、ボタンは足さない (済んだ物を並べない)', () => {
    expect(briefingCoachLines(planOf([]))).toEqual(['ゴールコーチの今日のタスクは、残っていません。']);
    expect(briefingCoachChips(planOf([]))).toEqual([]);
  });

  it(`${MAX_BRIEFING_COACH_TASKS} 件まで並べ、残りは件数を言う。期日を過ぎた件数も言う`, () => {
    const many = Array.from({ length: MAX_BRIEFING_COACH_TASKS + 2 }, (_, i) => task(i + 2, { minutes: 5 }));
    const lines = briefingCoachLines(planOf(many, [many[0]!, many[1]!, many[2]!]));
    expect(lines[0]).toBe(`ゴールコーチの今日のタスク (${MAX_BRIEFING_COACH_TASKS + 2} 件・${(MAX_BRIEFING_COACH_TASKS + 2) * 5} 分):`);
    expect(lines.slice(1, MAX_BRIEFING_COACH_TASKS + 1)).toEqual(many.slice(0, MAX_BRIEFING_COACH_TASKS).map((t) => `・#${t.id} ${t.title} (5分)`));
    expect(lines.slice(MAX_BRIEFING_COACH_TASKS + 1)).toEqual(['ほか 2 件あります。', '⚠ 期日を過ぎたタスクが 3 件あります。', HOW]);
    // ちょうど天井の数・期日を過ぎた物が無いときは、どちらの行も出さない
    const exact = briefingCoachLines(planOf(many.slice(0, MAX_BRIEFING_COACH_TASKS)));
    expect(exact).toEqual([`ゴールコーチの今日のタスク (${MAX_BRIEFING_COACH_TASKS} 件・${MAX_BRIEFING_COACH_TASKS * 5} 分):`, ...many.slice(0, MAX_BRIEFING_COACH_TASKS).map((t) => `・#${t.id} ${t.title} (5分)`), HOW]);
  });

  it('★ 実物のコーチの「今日の予定」と同じタスクが、同じ順で並ぶ (番号順ではなく、コーチの並べた順)。案内した言い方はコーチが受ける', () => {
    let state: CoachState = newCoachState(TODAY);
    for (const say of ['会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', '1時間', '1 週間に学んだ時間', 'なし', '進めて']) state = coachTurn(state, say, TODAY)!.state!;
    expect(state.phase).toBe('active');
    // 後ろのタスクの優先度を上げて、番号順でない並びにする
    const later = dailyPlan(state, TODAY).items[1]!;
    state = coachTurn(state, `#${later.id} 優先度を上げて`, TODAY)!.state!;
    const plan = dailyPlan(state, TODAY);
    const order = plan.items.map((t) => t.id);
    expect(order.length).toBeGreaterThan(1);
    expect(order).not.toEqual([...order].sort((a, b) => a - b)); // 針が的に当たる標本
    const shown = coachTurn(state, COACH_PLAN_PHRASE, TODAY)!;
    const idsIn = (lines: readonly string[], re: RegExp): number[] => lines.flatMap((l) => { const m = re.exec(l); return m === null ? [] : [Number(m[1])]; });
    expect(idsIn(briefingCoachLines(plan), /^・#(\d+) /u)).toEqual(order);
    expect(idsIn(shown.text.split('\n'), /^☐ #(\d+) /u)).toEqual(order);
    for (const t of plan.items) expect(briefingCoachLines(plan)).toContain(`・#${t.id} ${t.title} (${t.minutes}分)`);
    expect(shown.suggestions).toContain(`✅ #${order[0]!} できた`);
    // コーチの言い方は、今日の用事の言い回しとしては拾わない (持ち主を取り違えない)
    expect(isBriefingCommand(COACH_PLAN_PHRASE)).toBe(false);
  });
});
