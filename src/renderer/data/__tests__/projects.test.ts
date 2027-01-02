import { describe, expect, it } from 'vitest';
import {
  ISSUE_STATUS_LABELS,
  ISSUE_STATUSES,
  MAX_PROJECT_NAME_CHARS,
  MAX_PROJECT_NOTE_CHARS,
  MAX_PROJECT_PERSON_CHARS,
  MAX_PROJECT_TASKS,
  MAX_PROJECT_YEN,
  MAX_TASK_HOURS,
  NO_ASSIGNEE,
  PROJECT_COSTS_COLLECTION,
  PROJECT_ISSUES_COLLECTION,
  PROJECT_LEVEL_LABELS,
  PROJECT_LEVELS,
  PROJECT_SOON_DAYS,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUSES,
  PROJECT_TASKS_COLLECTION,
  PROJECTS_COLLECTION,
  TASK_GROUPING_LABELS,
  TASK_GROUPINGS,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  afterLoops,
  TASK_REPEAT_LABELS,
  buildTimeline,
  doneOnFor,
  dueState,
  finishRound,
  groupTasks,
  isLiveProject,
  datesFromCurrent,
  monthEndOffered,
  usualDayAfterDue,
  usualDaysAfterMonthEnd,
  orphanRows,
  projectBudgetAlert,
  projectDueAlert,
  projectIssueAlert,
  parseProject,
  parseProjectCost,
  parseProjectIssue,
  parseProjectTask,
  progressText,
  readProject,
  readProjectCost,
  readProjectIssue,
  readProjectTask,
  repeatText,
  roundText,
  sortTasks,
  summarizeProject,
  taskNotes,
  taskPercent,
  tasksFromTemplate,
  upcomingTasks,
  workloads,
  type Project,
  type ProjectTask,
} from '../projects';
import { PROJECT_TEMPLATES, TASK_REPEATS, type TaskRepeat } from '../../../shared/projectGuide';
import { addIsoDays, addIsoMonths, isoDaysBetween } from '../../../shared/isoDate';
import { rereadModule } from '../../../shared/__tests__/rereadModule';
import { COLLECTION_SHAPES } from '../collectionShapes';
import { relationIssue } from '../recordRelations';

const TODAY = '2026-12-30';
const P = (over: Partial<Project> = {}): Project => ({ ...readProject({ key: 'p', name: '春の新商品', status: 'active' }), ...over });
const T = (key: string, over: Partial<ProjectTask> = {}): ProjectTask => ({ ...readProjectTask({ key, project: 'p', title: `仕事${key}`, status: 'todo' }), ...over });
const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (e) {
    if (!(e instanceof Error)) throw new Error('Error でない物を投げた', { cause: e });
    return e.message;
  }
  throw new Error('断らなかった');
};

describe('表と名前', () => {
  it('直下の値 (読み直して測る)', async () => {
    const m = await rereadModule<typeof import('../projects')>(import.meta.url, '../projects');
    expect([m.PROJECTS_COLLECTION, m.PROJECT_TASKS_COLLECTION, m.PROJECT_COSTS_COLLECTION, m.PROJECT_ISSUES_COLLECTION]).toEqual(['projects', 'project-tasks', 'project-costs', 'project-issues']);
    expect(m.PROJECT_STATUSES).toEqual(['planning', 'active', 'paused', 'done', 'cancelled']);
    expect(m.PROJECT_STATUS_LABELS).toEqual({ planning: '準備中', active: '進行中', paused: '止めている', done: '完了', cancelled: '取りやめ' });
    expect(m.TASK_STATUSES).toEqual(['todo', 'doing', 'waiting', 'done']);
    expect(m.TASK_STATUS_LABELS).toEqual({ todo: '未着手', doing: '作業中', waiting: '待ち', done: '完了' });
    expect(m.PROJECT_LEVELS).toEqual(['high', 'normal', 'low']);
    expect(m.PROJECT_LEVEL_LABELS).toEqual({ high: '高', normal: '中', low: '低' });
    expect(m.ISSUE_STATUSES).toEqual(['open', 'closed']);
    expect(m.ISSUE_STATUS_LABELS).toEqual({ open: '対応中', closed: '解決' });
    expect(m.TASK_GROUPINGS).toEqual(['due', 'status', 'assignee']);
    expect(m.TASK_GROUPING_LABELS).toEqual({ due: '期限の順', status: '状態ごと', assignee: '担当ごと' });
    expect(m.NO_ASSIGNEE).toBe('担当なし');
    expect(m.TASK_REPEAT_LABELS).toEqual({ '': 'くり返さない', daily: '毎日', monfri: '月〜金', workdays: '平日（祝日は休み）', weekly: '毎週', biweekly: '2週ごと', monthly: '毎月', quarterly: '3か月ごと', halfyear: '半年ごと', yearly: '毎年' });
    // 間の表 (直下の値) も、読み直した物で 1 通りずつ確かめる。
    const next = (repeat: TaskRepeat): string | undefined => m.finishRound(T('a', { due: TODAY, repeat, repeatDay: 30 }), TODAY)?.task.due;
    expect(TASK_REPEATS.map(next)).toEqual([undefined, '2026-12-31', '2026-12-31', '2027-01-04', '2027-01-06', '2027-01-13', '2027-01-30', '2027-03-30', '2027-06-30', '2027-12-30']);
    expect(m.readProjectTask({ due: TODAY, repeat: 'weekly', rounds: 100_000 }).rounds).toBe(100_000);
    expect(m.readProjectTask({ due: TODAY, repeat: 'weekly', rounds: 100_001 }).rounds).toBe(0);
    expect(m.sortTasks([{ task: T('a', { level: 'low' }) }, { task: T('b', { level: 'high' }) }, { task: T('c') }]).map((r) => r.task.key)).toEqual(['b', 'c', 'a']);
    expect(m.readProject({ name: 5, start: 'x', budget: '5' })).toEqual({ key: '', name: '', goal: '', owner: '', start: '', due: '', status: 'planning', budget: null });
  });

  it('どの状態にも呼び名が在る', () => {
    for (const [keys, labels] of [
      [PROJECT_STATUSES, PROJECT_STATUS_LABELS],
      [TASK_STATUSES, TASK_STATUS_LABELS],
      [PROJECT_LEVELS, PROJECT_LEVEL_LABELS],
      [ISSUE_STATUSES, ISSUE_STATUS_LABELS],
      [TASK_GROUPINGS, TASK_GROUPING_LABELS],
      [TASK_REPEATS, TASK_REPEAT_LABELS],
    ] as const) {
      expect(Object.keys(labels).sort()).toEqual([...keys].sort());
    }
    expect(new Set([PROJECTS_COLLECTION, PROJECT_TASKS_COLLECTION, PROJECT_COSTS_COLLECTION, PROJECT_ISSUES_COLLECTION]).size).toBe(4);
  });
});

describe('プロジェクトを書く', () => {
  const base = { key: 'p', name: ' 春の新商品 ', status: 'active' };

  it('名前だけで作れて、決めていない物は空と null で持つ (0 円と混ぜない)', () => {
    expect(parseProject(base, [])).toEqual({ key: 'p', name: '春の新商品', goal: '', owner: '', start: '', due: '', status: 'active', budget: null });
  });

  it('全部の欄', () => {
    const full = { ...base, goal: '知ってもらう', owner: 'Aさん', start: '2026-12-30', due: '2026-12-30', budget: '300,000' };
    expect(parseProject(full, ['秋の新商品'])).toEqual({ key: 'p', name: '春の新商品', goal: '知ってもらう', owner: 'Aさん', start: '2026-12-30', due: '2026-12-30', status: 'active', budget: 300000 });
  });

  it.each([
    [{ name: '  ' }, 'プロジェクトの名前が未入力です'],
    [{ name: 5 }, 'プロジェクトの名前が未入力です'],
    [{ key: '' }, 'プロジェクトの印が未入力です'],
    [{ name: '😀'.repeat(MAX_PROJECT_NAME_CHARS + 1) }, `プロジェクトの名前は ${MAX_PROJECT_NAME_CHARS} 文字以内で入力してください`],
    [{ goal: 'あ'.repeat(MAX_PROJECT_NOTE_CHARS + 1) }, `目的は ${MAX_PROJECT_NOTE_CHARS} 文字以内で入力してください`],
    [{ owner: 'あ'.repeat(MAX_PROJECT_PERSON_CHARS + 1) }, `責任者は ${MAX_PROJECT_PERSON_CHARS} 文字以内で入力してください`],
    [{ start: '2026-02-31' }, '始める日は YYYY-MM-DD 形式で入力してください'],
    [{ due: null }, '終える日は YYYY-MM-DD 形式で入力してください'],
    [{ status: 'nope' }, '状態を選んでください'],
    [{ budget: '1億' }, '予算を数として読めません（数字だけで入力してください）'],
    [{ budget: '-1' }, '予算は 0 以上 1,000,000,000,000 以下で入力してください'],
    [{ budget: String(MAX_PROJECT_YEN + 1) }, '予算は 0 以上 1,000,000,000,000 以下で入力してください'],
    [{ start: '2026-12-31', due: '2026-12-30' }, '終える日が始める日より前になっています'],
  ])('断る: %o', (over, message) => {
    expect(refusal(() => parseProject({ ...base, ...over }, []))).toBe(message);
  });

  it('天井ちょうどは通る', () => {
    const p = parseProject({ ...base, name: '😀'.repeat(MAX_PROJECT_NAME_CHARS), budget: String(MAX_PROJECT_YEN), start: '2026-12-31' }, []);
    expect(p.budget).toBe(MAX_PROJECT_YEN);
    expect(p.due).toBe('');
  });

  it('同じ名前は断る (前後の空白は同じ名前)', () => {
    expect(refusal(() => parseProject(base, ['春の新商品']))).toBe('「春の新商品」は既にあります（別の名前にしてください）');
  });
});

describe('タスクを書く', () => {
  const base = { key: 't', project: 'p', title: '試しに作る', status: 'todo', level: 'normal' };

  it('名前だけのタスク', () => {
    expect(parseProjectTask(base, [])).toEqual({
      key: 't', project: 'p', title: '試しに作る', assignee: '', start: '', due: '', status: 'todo', progress: null, level: 'normal', milestone: false, after: '', hours: null, doneOn: '', note: '', repeat: '', repeatDay: null, repeatStartDay: null, rounds: 0, rolledTo: '',
    });
  });

  it('全部の欄・完了した日は完了のときだけ持つ', () => {
    const full = { ...base, assignee: 'Aさん', start: '2026-12-30', due: '2027-01-02', status: 'done', progress: '100', level: 'high', milestone: true, after: 'x', hours: String(MAX_TASK_HOURS), doneOn: '2027-01-01', note: 'メモ' };
    const t = parseProjectTask(full, [T('x')]);
    expect(t).toEqual({ key: 't', project: 'p', title: '試しに作る', assignee: 'Aさん', start: '2026-12-30', due: '2027-01-02', status: 'done', progress: 100, level: 'high', milestone: true, after: 'x', hours: MAX_TASK_HOURS, doneOn: '2027-01-01', note: 'メモ', repeat: '', repeatDay: null, repeatStartDay: null, rounds: 0, rolledTo: '' });
    expect(parseProjectTask({ ...full, status: 'doing' }, [T('x')]).doneOn).toBe('');
    expect(parseProjectTask({ ...base, milestone: 'yes' }, []).milestone).toBe(false);
  });

  it.each([
    [{ key: '' }, 'タスクの印が未入力です'],
    [{ project: '' }, 'プロジェクトの印が未入力です'],
    [{ title: '' }, 'タスクの名前が未入力です'],
    [{ assignee: 'あ'.repeat(MAX_PROJECT_PERSON_CHARS + 1) }, `担当は ${MAX_PROJECT_PERSON_CHARS} 文字以内で入力してください`],
    [{ start: 'x' }, '始める日は YYYY-MM-DD 形式で入力してください'],
    [{ due: 'x' }, '期限は YYYY-MM-DD 形式で入力してください'],
    [{ status: 'x' }, '状態を選んでください'],
    [{ level: 'x' }, '優先度を選んでください'],
    [{ progress: '101' }, '進み具合は 0 以上 100 以下で入力してください'],
    [{ hours: 'abc' }, '見込みの時間を数として読めません（数字だけで入力してください）'],
    [{ hours: '10001' }, '見込みの時間は 0 以上 10,000 以下で入力してください'],
    [{ note: 'あ'.repeat(MAX_PROJECT_NOTE_CHARS + 1) }, `メモは ${MAX_PROJECT_NOTE_CHARS} 文字以内で入力してください`],
    [{ after: 'x'.repeat(MAX_PROJECT_NAME_CHARS + 1) }, `前のタスクは ${MAX_PROJECT_NAME_CHARS} 文字以内で入力してください`],
    [{ status: 'done', doneOn: 'x' }, '完了した日は YYYY-MM-DD 形式で入力してください'],
    [{ start: '2026-12-31', due: '2026-12-30' }, '期限が始める日より前になっています'],
    [{ after: 't' }, '前のタスクをたどると、このタスクへ戻ってしまいます（別のタスクを選んでください）'],
    [{ repeat: 'x', due: '2027-01-01' }, 'くり返しを選んでください'],
    [{ repeat: 'weekly' }, 'くり返すタスクには期限を入れてください（次の回の期限を、そこから数えます）'],
  ])('断る: %o', (over, message) => {
    expect(refusal(() => parseProjectTask({ ...base, ...over }, []))).toBe(message);
  });

  it('前のタスクが輪になる組は断り、輪にならない組と、消えた相手は通す', () => {
    const chain = [T('a', { after: 't' }), T('b', { after: 'a' }), T('c')];
    expect(afterLoops('t', 'b', chain)).toBe(true);
    expect(refusal(() => parseProjectTask({ ...base, after: 'b' }, chain))).toContain('このタスクへ戻ってしまいます');
    expect(afterLoops('t', 'c', chain)).toBe(false);
    expect(afterLoops('t', 'gone', chain)).toBe(false);
    // 印の読めない行は、前のタスクとしてたどらない (「なし」がその行を指したことにしない)。
    expect(parseProjectTask(base, [T('', { after: 't' })]).after).toBe('');
    // 保管した記録が既に輪になっていても、止まる。
    expect(afterLoops('t', 'x', [T('x', { after: 'y' }), T('y', { after: 'x' })])).toBe(false);
  });

  it('件数の天井: 200 件目までは足せて、201 件目は断る。在るタスクは天井でも直せる', () => {
    const many = Array.from({ length: MAX_PROJECT_TASKS }, (_, i) => T(String(i)));
    expect(parseProjectTask(base, many.slice(1)).key).toBe('t');
    expect(refusal(() => parseProjectTask(base, many))).toBe('タスクは 1 つのプロジェクトに 200 件までです（終わった物を消すか、プロジェクトを分けてください）');
    expect(parseProjectTask({ ...base, key: '5' }, many).title).toBe('試しに作る');
  });
});

describe('お金と困りごとを書く', () => {
  it('使った額 (0 円は通り、空欄は断る)', () => {
    const base = { project: 'p', date: '2026-12-30', item: '材料', amount: '0' };
    expect(parseProjectCost(base)).toEqual({ project: 'p', date: '2026-12-30', item: '材料', amount: 0 });
    expect(refusal(() => parseProjectCost({ ...base, amount: '' }))).toBe('金額が未入力です（0 円なら 0 と入力してください）');
    expect(refusal(() => parseProjectCost({ ...base, amount: '-1' }))).toBe('金額は 0 以上 1,000,000,000,000 以下で入力してください');
    expect(refusal(() => parseProjectCost({ ...base, date: '' }))).toBe('使った日が未入力です');
    expect(refusal(() => parseProjectCost({ ...base, date: 'x' }))).toBe('使った日は YYYY-MM-DD 形式で入力してください');
    expect(refusal(() => parseProjectCost({ ...base, item: ' ' }))).toBe('何に使ったかが未入力です');
    expect(refusal(() => parseProjectCost({ ...base, project: '' }))).toBe('プロジェクトの印が未入力です');
  });

  it('困りごと', () => {
    const base = { project: 'p', title: '届く日が決まらない', level: 'high', status: 'open' };
    expect(parseProjectIssue(base)).toEqual({ ...base, due: '', action: '' });
    expect(parseProjectIssue({ ...base, due: '2027-01-05', action: '別の店にも聞く' })).toEqual({ ...base, due: '2027-01-05', action: '別の店にも聞く' });
    expect(refusal(() => parseProjectIssue({ ...base, title: '' }))).toBe('困りごとが未入力です');
    expect(refusal(() => parseProjectIssue({ ...base, level: '' }))).toBe('重さを選んでください');
    expect(refusal(() => parseProjectIssue({ ...base, status: '' }))).toBe('状態を選んでください');
    expect(refusal(() => parseProjectIssue({ ...base, due: 'x' }))).toBe('いつまでには YYYY-MM-DD 形式で入力してください');
    expect(refusal(() => parseProjectIssue({ ...base, action: 'あ'.repeat(301) }))).toBe('どうするかは 300 文字以内で入力してください');
    expect(refusal(() => parseProjectIssue({ ...base, project: '' }))).toBe('プロジェクトの印が未入力です');
  });
});

describe('保管した行を読む (読めない欄は「入れていない」・行は落とさない)', () => {
  it('壊れた行', () => {
    expect(readProjectTask({ progress: 101, hours: '3', milestone: 'x', due: '2026-02-31', status: 'x' })).toEqual({
      key: '', project: '', title: '', assignee: '', start: '', due: '', status: 'todo', progress: null, level: 'normal', milestone: false, after: '', hours: null, doneOn: '', note: '', repeat: '', repeatDay: null, repeatStartDay: null, rounds: 0, rolledTo: '',
    });
    expect(readProjectCost({ project: 'p', date: 5, item: '材料', amount: '500' })).toEqual({ project: 'p', date: '', item: '材料', amount: null });
    expect(readProjectCost({ amount: -1 }).amount).toBeNull();
    expect(readProjectCost({ amount: Number.NaN }).amount).toBeNull();
    expect(readProjectCost({ amount: MAX_PROJECT_YEN + 1 }).amount).toBeNull();
    expect(readProjectCost({ amount: MAX_PROJECT_YEN }).amount).toBe(MAX_PROJECT_YEN);
    expect(readProjectCost({ amount: 0 }).amount).toBe(0);
    expect(readProjectIssue({ level: 'x', status: 'x' })).toEqual({ project: '', title: '', level: 'normal', status: 'open', due: '', action: '' });
  });

  it('書いた物はそのまま読める', () => {
    const p = parseProject({ key: 'p', name: '春', goal: 'g', owner: 'o', start: '2026-12-30', due: '2027-01-01', status: 'paused', budget: 1 }, []);
    expect(readProject(p)).toEqual(p);
    const t = parseProjectTask({ key: 't', project: 'p', title: 'a', assignee: 'b', start: '2026-12-30', due: '2027-01-01', status: 'done', progress: 40, level: 'low', milestone: true, after: 'x', hours: 2, doneOn: '2026-12-31', note: 'n' }, []);
    expect(readProjectTask(t)).toEqual(t);
    const i = parseProjectIssue({ project: 'p', title: 'a', level: 'low', status: 'closed', due: '2027-01-01', action: 'b' });
    expect(readProjectIssue(i)).toEqual(i);
    const c = parseProjectCost({ project: 'p', date: '2026-12-30', item: 'a', amount: 5 });
    expect(readProjectCost(c)).toEqual(c);
  });
});

describe('数える', () => {
  it('期限の様子の境目', () => {
    expect(dueState('2026-12-29', TODAY)).toBe('over');
    expect(dueState(TODAY, TODAY)).toBe('today');
    expect(dueState('2026-12-31', TODAY)).toBe('soon');
    expect(PROJECT_SOON_DAYS).toBe(7);
    expect(dueState('2027-01-06', TODAY)).toBe('soon');
    expect(dueState('2027-01-07', TODAY)).toBe('later');
    expect(dueState('', TODAY)).toBe('none');
  });

  it('タスクの進み具合', () => {
    expect(taskPercent(T('a', { status: 'done', progress: 10 }))).toBe(100);
    expect(taskPercent(T('a', { status: 'todo', progress: 10 }))).toBe(0);
    expect(taskPercent(T('a', { status: 'doing', progress: 10 }))).toBe(10);
    expect(taskPercent(T('a', { status: 'waiting' }))).toBe(0);
  });

  it('動いているプロジェクト', () => {
    expect(PROJECT_STATUSES.filter((status) => isLiveProject(P({ status })))).toEqual(['planning', 'active']);
  });

  it('まとめ', () => {
    const tasks = [
      T('a', { status: 'done', due: '2026-12-01' }),
      T('b', { status: 'doing', progress: 50, due: '2026-12-29' }),
      T('c', { due: TODAY }),
      T('d', { due: '2027-01-06' }),
      T('e', { due: '2027-02-01' }),
      T('f'),
    ];
    const costs = [readProjectCost({ amount: 700 }), readProjectCost({ amount: 500 }), readProjectCost({ amount: 'x' })];
    const issue = (over: object) => readProjectIssue({ project: 'p', title: 'x', level: 'normal', status: 'open', ...over });
    const s = summarizeProject(P({ start: '2026-12-21', due: '2027-01-09', budget: 1000 }), tasks, costs, [issue({ level: 'high' }), issue({}), issue({ level: 'high', status: 'closed' })], TODAY);
    expect(s).toEqual({ tasks: 6, done: 1, repeating: 0, percent: 25, schedulePercent: 50, daysLeft: 10, over: 1, soon: 2, spent: 1200, unreadableCosts: 1, budgetLeft: -200, openIssues: 2, highIssues: 1 });
  });

  it('材料が無ければ null (0% と混ぜない)', () => {
    const s = summarizeProject(P(), [], [], [], TODAY);
    expect(s).toEqual({ tasks: 0, done: 0, repeating: 0, percent: null, schedulePercent: null, daysLeft: null, over: 0, soon: 0, spent: 0, unreadableCosts: 0, budgetLeft: null, openIssues: 0, highIssues: 0 });
    expect(summarizeProject(P({ start: TODAY }), [], [], [], TODAY).schedulePercent).toBeNull();
    expect(summarizeProject(P({ due: TODAY }), [], [], [], TODAY).schedulePercent).toBeNull();
  });

  it('日程の過ぎ方は 0〜100% に収まる', () => {
    const at = (start: string, due: string) => summarizeProject(P({ start, due }), [], [], [], TODAY).schedulePercent;
    expect(at('2027-01-01', '2027-01-10')).toBe(0);
    expect(at('2026-12-31', '2027-01-10')).toBe(0);
    expect(at(TODAY, TODAY)).toBe(100);
    expect(at('2026-01-01', '2026-01-31')).toBe(100);
    expect(at(TODAY, '2026-12-31')).toBe(50);
  });
});

describe('日程のつじつま', () => {
  const before = T('a', { title: '試しに作る', due: '2027-01-05' });

  it('前のタスクが終わっていない・始める日が近すぎる・プロジェクトより後', () => {
    const t = T('b', { after: 'a', start: '2027-01-05', due: '2027-02-02' });
    expect(taskNotes(t, P({ due: '2027-02-01' }), [before, t])).toEqual(['先に「試しに作る」を終える', '前のタスクの期限より後に始める日を置いてください', '期限がプロジェクトの終える日より後です']);
  });

  it('言わない場合', () => {
    const p = P({ due: '2027-02-01' });
    expect(taskNotes(T('b', { after: 'a', start: '2027-01-06', due: '2027-02-01' }), p, [before])).toEqual(['先に「試しに作る」を終える']);
    expect(taskNotes(T('b', { after: 'a' }), p, [before])).toEqual(['先に「試しに作る」を終える']);
    expect(taskNotes(T('b', { after: 'a', start: '2027-01-01' }), p, [T('a', { title: 'x' })])).toEqual(['先に「x」を終える']);
    expect(taskNotes(T('b', { after: 'a', start: '2027-01-01' }), p, [{ ...before, status: 'done' }])).toEqual([]);
    expect(taskNotes(T('b', { after: 'gone' }), p, [before])).toEqual([]);
    expect(taskNotes(T('b', { after: 'a', due: '2027-03-01', status: 'done' }), p, [before])).toEqual([]);
    expect(taskNotes(T('b', { due: '2027-03-01' }), P(), [])).toEqual([]);
  });
});

describe('並べ方', () => {
  const rows = [
    { task: T('none', { assignee: 'Bさん' }) },
    { task: T('late', { due: '2027-02-01', assignee: 'Aさん' }) },
    { task: T('near-low', { due: '2027-01-01', level: 'low', status: 'doing' }) },
    { task: T('near-high', { due: '2027-01-01', level: 'high', status: 'done', assignee: 'Aさん' }) },
  ];
  const keys = (g: readonly { readonly rows: readonly { readonly task: ProjectTask }[] }[]) => g.map((x) => x.rows.map((r) => r.task.key));

  it('期限の近い順・同じ日なら優先度の高い順・期限の無い物は最後', () => {
    expect(sortTasks(rows).map((r) => r.task.key)).toEqual(['near-high', 'near-low', 'late', 'none']);
    expect(sortTasks([...rows].reverse()).map((r) => r.task.key)).toEqual(['near-high', 'near-low', 'late', 'none']);
    expect(rows[0]!.task.key).toBe('none');
  });

  it('期限の順: 終わっていない物と終わった物', () => {
    const g = groupTasks(rows, 'due');
    expect(g.map((x) => [x.key, x.label])).toEqual([['open', '終わっていないタスク'], ['done', '終わったタスク']]);
    expect(keys(g)).toEqual([['near-low', 'late', 'none'], ['near-high']]);
  });

  it('状態ごと: 4 つとも出す', () => {
    const g = groupTasks(rows, 'status');
    expect(g.map((x) => [x.key, x.label])).toEqual([['todo', '未着手'], ['doing', '作業中'], ['waiting', '待ち'], ['done', '完了']]);
    expect(keys(g)).toEqual([['late', 'none'], ['near-low'], [], ['near-high']]);
  });

  it('担当ごと: 名前の順・担当なしは最後', () => {
    const g = groupTasks(rows, 'assignee');
    expect(g.map((x) => [x.key, x.label])).toEqual([['a:Aさん', 'Aさん'], ['a:Bさん', 'Bさん'], ['a:', NO_ASSIGNEE]]);
    expect(keys(g)).toEqual([['near-high', 'late'], ['none'], ['near-low']]);
  });

  it('担当ごとの残り: 終わった物は数えない・時間を入れていない件数を言う・多い順', () => {
    const w = workloads(
      [
        T('1', { assignee: 'Aさん', hours: 2 }),
        T('2', { assignee: 'Bさん', hours: 3, due: '2026-12-01' }),
        T('3', { assignee: 'Bさん', due: '2027-01-01' }),
        T('4', { assignee: 'Aさん', status: 'done', hours: 9 }),
      ],
      TODAY,
    );
    expect(w).toEqual([
      { assignee: 'Bさん', open: 2, over: 1, hours: 3, withoutHours: 1 },
      { assignee: 'Aさん', open: 1, over: 0, hours: 2, withoutHours: 0 },
    ]);
  });
});

describe('日程の表', () => {
  it('日付の在るタスクが無ければ null', () => {
    expect(buildTimeline([T('a')], TODAY)).toBeNull();
    expect(buildTimeline([], TODAY)).toBeNull();
  });

  it('位置と長さ (始まる順・同じ日なら先に終わる順)・片方だけの日付は 1 日・月の変わり目', () => {
    const t = buildTimeline(
      [
        T('late', { start: '2027-01-08', due: '2027-01-08' }),
        T('long', { start: '2026-12-30', due: '2027-01-03' }),
        T('short', { due: '2026-12-30' }),
        T('start-only', { start: '2027-01-02' }),
        T('undated'),
      ],
      '2027-01-01',
    );
    expect(t).toEqual({
      from: '2026-12-30',
      to: '2027-01-08',
      bars: [
        { key: 'short', left: 0, width: 10 },
        { key: 'long', left: 0, width: 50 },
        { key: 'start-only', left: 30, width: 10 },
        { key: 'late', left: 90, width: 10 },
      ],
      today: 20,
      months: [{ label: '12月', left: 0 }, { label: '1月', left: 20 }],
      undated: 1,
    });
  });

  it('いちばん後ろの日は、並びの途中のタスクにも在りうる', () => {
    expect(buildTimeline([T('a', { start: '2027-01-01', due: '2027-01-20' }), T('b', { start: '2027-01-02', due: '2027-01-03' })], TODAY)?.to).toBe('2027-01-20');
  });

  it('今日が表の外なら出さない・端は出す', () => {
    const tasks = [T('a', { start: '2027-01-01', due: '2027-01-02' })];
    expect(buildTimeline(tasks, '2026-12-31')?.today).toBeNull();
    expect(buildTimeline(tasks, '2027-01-03')?.today).toBeNull();
    expect(buildTimeline(tasks, '2027-01-01')?.today).toBe(0);
    expect(buildTimeline(tasks, '2027-01-02')?.today).toBe(50);
  });

  const marks = (start: string, due: string) => buildTimeline([T('a', { start, due })], TODAY)!.months;

  it('月の変わり目が最後の日・年の途中', () => {
    expect(marks('2027-07-31', '2027-10-01').map((m) => m.label)).toEqual(['8月', '9月', '10月']);
    expect(marks('2027-08-01', '2027-08-31')).toEqual([{ label: '8月', left: 0 }]);
    expect(marks('2027-09-15', '2027-12-31').map((m) => m.label)).toEqual(['9月', '10月', '11月', '12月']);
  });

  it('最初の月の名前は、次の月の名前に重なるときだけ省く (8% ちょうどは出す)', () => {
    expect(marks('2027-01-30', '2027-02-23')).toEqual([{ label: '1月', left: 0 }, { label: '2月', left: 8 }]);
    expect(marks('2027-01-30', '2027-02-24').map((m) => m.label)).toEqual(['2月']);
  });

  it('1 年を超える表は、間を空けて年も言う。印は 7 つまで', () => {
    expect(marks('2027-01-01', '2027-12-31')).toHaveLength(12);
    expect(marks('2027-01-01', '2028-01-01').map((m) => m.label)).toEqual(['2027/1', '2027/3', '2027/5', '2027/7', '2027/9', '2027/11', '2028/1']);
    expect(marks('2027-06-01', '2028-07-31').map((m) => m.label)).toEqual(['2027/6', '2027/9', '2027/12', '2028/3', '2028/6']);
    const far = marks('2026-12-30', '9999-12-31');
    expect(far.length).toBeLessThanOrEqual(7);
    expect(far.at(-1)).toEqual({ label: '9999/12', left: expect.closeTo(100, 1) as number });
    expect(marks('0999-12-01', '1000-01-31').map((m) => m.left)).toEqual([0, 50]);
  });
});

describe('全プロジェクトを通した一覧', () => {
  it('動いているプロジェクトの、期限を過ぎた・7 日以内だけ。近い順', () => {
    const projects = [P(), P({ key: 'stop', status: 'paused' })];
    const list = upcomingTasks(
      projects,
      [
        T('soon', { due: '2027-01-02' }),
        T('today', { due: TODAY }),
        T('over', { due: '2026-12-01' }),
        T('later', { due: '2027-03-01' }),
        T('none'),
        T('done', { due: '2026-12-01', status: 'done' }),
        T('stopped', { due: '2026-12-01', project: 'stop' }),
        T('lost', { due: '2026-12-01', project: 'gone' }),
      ],
      TODAY,
    );
    expect(list.map((u) => [u.task.key, u.state, u.project.key])).toEqual([['over', 'over', 'p'], ['today', 'today', 'p'], ['soon', 'soon', 'p']]);
  });

  it('ホームへ渡す分: 過ぎた物と今日の物だけを数え、いちばん早い物の名前を言う', () => {
    const tasks = [T('soon', { due: '2027-01-02' }), T('today', { due: TODAY }), T('over', { due: '2026-12-01' }), T('over2', { due: '2026-12-02' })];
    expect(projectDueAlert([P()], tasks, TODAY)).toEqual({ over: 2, today: 1, task: '仕事over', project: '春の新商品' });
    expect(projectDueAlert([P()], [tasks[1]!], TODAY)).toEqual({ over: 0, today: 1, task: '仕事today', project: '春の新商品' });
    expect(projectDueAlert([P()], [tasks[0]!], TODAY)).toBeNull();
    expect(projectDueAlert([P({ status: 'paused' })], tasks, TODAY)).toBeNull();
  });

  it('困りごと: 動いているプロジェクトの、対応中で期限を過ぎた・今日の物だけを数え、いちばん早い物を言う', () => {
    const issue = (title: string, over: object = {}) => readProjectIssue({ project: 'p', title, level: 'normal', status: 'open', ...over });
    const issues = [
      issue('今日', { due: TODAY }),
      issue('遅い', { due: '2026-12-20' }),
      issue('早い', { due: '2026-12-01' }),
      issue('同じ日', { due: '2026-12-01' }),
      issue('もうすぐ', { due: '2027-01-02' }),
      issue('期限なし'),
      issue('解決', { due: '2026-11-01', status: 'closed' }),
      issue('止めた', { due: '2026-11-01', project: 'stop' }),
      issue('親なし', { due: '2026-11-01', project: 'gone' }),
    ];
    const projects = [P(), P({ key: 'stop', name: '止めた計画', status: 'paused' })];
    expect(projectIssueAlert(projects, issues, TODAY)).toEqual({ over: 3, today: 1, issue: '早い', project: '春の新商品' });
    expect(projectIssueAlert(projects, [issues[0]!], TODAY)).toEqual({ over: 0, today: 1, issue: '今日', project: '春の新商品' });
    // 期限の遅い物を先に入れても、いちばん早い物を言う。
    expect(projectIssueAlert(projects, [issues[1]!, issues[2]!], TODAY)?.issue).toBe('早い');
    expect(projectIssueAlert(projects, issues.slice(4), TODAY)).toBeNull();
    expect(projectIssueAlert([P({ status: 'done' })], issues, TODAY)).toBeNull();
    expect(projectIssueAlert([P({ status: 'planning' })], [issues[1]!], TODAY)?.over).toBe(1);
  });

  it('予算: 動いているプロジェクトで、使ったお金が予算を超えた物を数え、いちばん大きく超えた物と額を言う', () => {
    const cost = (project: string, amount: number | null) => ({ project, date: '2026-12-01', item: 'x', amount });
    const projects = [
      P({ key: 'a', name: '少し超えた', budget: 1000 }),
      P({ key: 'b', name: '大きく超えた', budget: 1000 }),
      P({ key: 'c', name: 'ちょうど', budget: 1000 }),
      P({ key: 'd', name: '予算なし', budget: null }),
      P({ key: 'e', name: '止めた', budget: 1, status: 'paused' }),
      P({ key: 'f', name: '使っていない', budget: 0 }),
    ];
    const costs = [cost('a', 600), cost('a', 500), cost('b', 3000), cost('b', null), cost('c', 1000), cost('d', 9_999_999), cost('e', 500), cost('gone', 500)];
    expect(projectBudgetAlert(projects, costs)).toEqual({ projects: 2, project: '大きく超えた', over: 2000 });
    expect(projectBudgetAlert(projects.slice(0, 1), costs)).toEqual({ projects: 1, project: '少し超えた', over: 100 });
    // 予算ちょうど・予算なし・止めた物・使っていない物は数えない。
    expect(projectBudgetAlert(projects.slice(2), costs)).toBeNull();
    expect(projectBudgetAlert(projects, [])).toBeNull();
    // 金額の読めない行は足さない (読める分が予算の中なら、超えていない)。
    expect(projectBudgetAlert([projects[0]!], [cost('a', 900), cost('a', null)])).toBeNull();
    // 同じ額だけ超えていれば、先に入れた物を言う。
    expect(projectBudgetAlert([projects[0]!, projects[1]!], [cost('a', 1500), cost('b', 1500)])?.project).toBe('少し超えた');
  });

  it('親の無い記録だけを拾う', () => {
    const rows = [{ data: { project: 'p' } }, { data: { project: 'gone' } }, { data: {} }];
    expect(orphanRows([P()], rows)).toEqual([rows[1], rows[2]]);
  });
});

describe('ひな形', () => {
  it('始める日から日付を付け、前のタスクをつなぐ', () => {
    let n = 0;
    const made = tasksFromTemplate(
      { key: 'x', label: 'x', tasks: [{ title: 'A', from: 0, days: 2, chained: true }, { title: 'B', from: 2, days: 1, chained: true, milestone: true }, { title: 'C', from: 2, days: 3 }] },
      'p',
      '2026-12-30',
      () => `k${(n += 1)}`,
    );
    expect(made.map((t) => [t.key, t.title, t.start, t.due, t.after, t.milestone, t.project])).toEqual([
      ['k1', 'A', '2026-12-30', '2026-12-31', '', false, 'p'],
      ['k2', 'B', '2027-01-01', '2027-01-01', 'k1', true, 'p'],
      ['k3', 'C', '2027-01-01', '2027-01-03', '', false, 'p'],
    ]);
    expect(made[2]).toEqual({ key: 'k3', project: 'p', title: 'C', assignee: '', start: '2027-01-01', due: '2027-01-03', status: 'todo', progress: null, level: 'normal', milestone: false, after: '', hours: null, doneOn: '', note: '', repeat: '', repeatDay: null, repeatStartDay: null, rounds: 0, rolledTo: '' });
    // 書き手がそのまま受ける形。
    for (const t of made) expect(parseProjectTask(t, made)).toEqual(t);
  });

  it('くり返すひな形: 日付が付けばくり返し、付かなければくり返さない (次の回を数えられない)', () => {
    const template = { key: 'x', label: 'x', tasks: [{ title: 'A', from: 0, days: 2, repeat: 'monthly' }, { title: 'B', from: 0, days: 1, repeat: 'weekly' }, { title: 'C', from: 0, days: 1 }] } as const;
    const shape = (start: string) => tasksFromTemplate(template, 'p', start, () => 'k').map((t) => [t.due, t.repeat, t.repeatDay, t.repeatStartDay, t.rounds, t.rolledTo]);
    expect(shape('2026-12-30')).toEqual([['2026-12-31', 'monthly', 31, 30, 0, ''], ['2026-12-30', 'weekly', null, null, 0, ''], ['2026-12-30', '', null, null, 0, '']]);
    expect(shape('')).toEqual([['', '', null, null, 0, ''], ['', '', null, null, 0, ''], ['', '', null, null, 0, '']]);
  });

  it('始める日が無ければ日付を付けない', () => {
    expect(tasksFromTemplate(PROJECT_TEMPLATES[0]!, 'p', '', () => 'k').every((t) => t.start === '' && t.due === '')).toBe(true);
  });

  it('実物のひな形: 名前は天井の中・節目は 1 つ・つないだタスクは前のタスクの後に始まる・鍵は重ならない', () => {
    expect(new Set(PROJECT_TEMPLATES.map((t) => t.key)).size).toBe(PROJECT_TEMPLATES.length);
    for (const template of PROJECT_TEMPLATES) {
      let n = 0;
      const made = tasksFromTemplate(template, 'p', '2026-12-30', () => `k${(n += 1)}`);
      expect(made.length, template.label).toBeGreaterThanOrEqual(5);
      // 終わりの無い仕事のひな形には、節目の代わりにくり返しが付く。
      const repeats = made.filter((t) => t.repeat !== '').length;
      expect(made.filter((t) => t.milestone), template.label).toHaveLength(repeats === 0 ? 1 : 0);
      expect([0, made.length], template.label).toContain(repeats);
      for (const t of made) {
        expect(parseProjectTask(t, made), t.title).toEqual(t);
        expect(taskNotes(t, P(), made).filter((x) => !x.startsWith('先に')), t.title).toEqual([]);
        expect(isoDaysBetween(t.start, t.due), t.title).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('くり返すタスク', () => {
  // 間は、書いた側の表を読まずにここで持つ (同じ表を読むと、表の誤りが見えない)。
  const MONTHS: Readonly<Record<string, number>> = { monthly: 1, quarterly: 3, halfyear: 6, yearly: 12 };
  const DAYS: Readonly<Record<string, number>> = { daily: 1, weekly: 7, biweekly: 14 };
  const R = (repeat: TaskRepeat, due: string, over: Partial<ProjectTask> = {}): ProjectTask => T('r', { title: '請求書を出す', repeat, due, repeatDay: repeat in MONTHS ? Number(due.slice(8)) : null, ...over });
  const write = { key: 'r', project: 'p', title: '請求書を出す', status: 'todo', level: 'normal', due: '2027-01-31' };

  it.each<[TaskRepeat, string, string, number]>([
    ['daily', TODAY, '2026-12-31', 0],
    ['daily', '2026-12-27', TODAY, 2],
    ['weekly', TODAY, '2027-01-06', 0],
    // ちょうど 1 回遅れ: 今日の回は、まだできるので飛ばさない。
    ['weekly', '2026-12-23', TODAY, 0],
    ['weekly', '2026-12-22', '2027-01-05', 1],
    // 早く終えても、次は今の期限から数える。
    ['weekly', '2027-01-10', '2027-01-17', 0],
    ['biweekly', '2026-12-01', '2027-01-12', 2],
    ['monthly', '2026-12-31', '2027-01-31', 0],
    ['monthly', '2027-01-31', '2027-02-28', 0],
    ['monthly', '2026-10-31', '2026-12-31', 1],
    ['monthly', '2026-10-15', '2027-01-15', 2],
    ['quarterly', '2026-01-31', '2027-01-31', 3],
    ['halfyear', '2026-06-30', TODAY, 0],
    ['yearly', '2024-02-29', '2027-02-28', 2],
  ])('%s %s を今日終えると、次は %s (飛ばす %i 回)', (repeat, due, next, skipped) => {
    const round = finishRound(R(repeat, due), TODAY)!;
    expect([round.task.due, round.skipped]).toEqual([next, skipped]);
  });

  it('1 回ずつ足して今日以後になるまで進めた答えと一致する', () => {
    const step = (t: ProjectTask, k: number): string => {
      const months = MONTHS[t.repeat];
      return months === undefined ? addIsoDays(t.due, k * DAYS[t.repeat]!)! : addIsoMonths(t.due, k * months, t.repeatDay!)!;
    };
    let seen = 0;
    for (const repeat of TASK_REPEATS.filter((r) => r in DAYS || r in MONTHS)) {
      for (let back = -40; back <= 800; back += 7) {
        const t = R(repeat, addIsoDays(TODAY, -back)!);
        let k = 1;
        while (step(t, k) < TODAY) k += 1;
        const round = finishRound(t, TODAY)!;
        expect([round.task.due, round.skipped], `${repeat} ${t.due}`).toEqual([step(t, k), k - 1]);
        seen += 1;
      }
    }
    expect(seen).toBe(7 * 121);
  });

  it.each<[TaskRepeat, string, string, string, number]>([
    // 金曜日の次は月曜日。土日から始めても、次は月曜日。
    ['monfri', '2027-01-08', '2027-01-08', '2027-01-11', 0],
    ['monfri', '2027-01-09', '2027-01-09', '2027-01-11', 0],
    ['monfri', '2027-01-07', '2027-01-07', '2027-01-08', 0],
    // 土曜日に終えたら、過ぎた木・金だけを飛ばした回と数える (土日は数えない)。
    ['monfri', '2027-01-06', '2027-01-09', '2027-01-11', 2],
    // 早く終えても、次は今の期限から数える。
    ['monfri', '2027-01-15', '2027-01-07', '2027-01-18', 0],
    // 2024 年より前の期限でも、曜日はずれない (2023-12-29 は金曜日)。
    ['monfri', '2023-12-28', '2023-12-29', '2023-12-29', 0],
    ['monfri', '2023-12-29', '2023-12-29', '2024-01-01', 0],
    ['monfri', '2023-12-22', '2023-12-22', '2023-12-25', 0],
    // 成人の日 (1 月 11 日の月曜日) は、月〜金なら当たり、平日なら飛ばす。
    ['workdays', '2027-01-08', '2027-01-08', '2027-01-12', 0],
    ['workdays', '2026-12-28', '2026-12-28', '2027-01-04', 0],
    ['workdays', '2026-12-25', '2027-01-04', '2027-01-04', 1],
    // 春分の日 (2026-03-20 の金曜日) は言い切れないので、飛ばさない。
    ['workdays', '2026-03-19', '2026-03-19', '2026-03-20', 0],
  ])('休む日を飛ばす: %s %s を %s に終えると、次は %s (飛ばす %i 回)', (repeat, due, today, next, skipped) => {
    const round = finishRound(R(repeat, due), today)!;
    expect([round.task.due, round.task.rolledTo, round.skipped]).toEqual([next, next, skipped]);
  });

  it('休む日を飛ばすくり返しも、始める日は同じ日数だけ前・西暦 9999 年を越えたら進めない', () => {
    expect(finishRound(R('monfri', '2027-01-08', { start: '2027-01-07', status: 'doing', progress: 50, rounds: 2 }), '2027-01-08')!.task)
      .toMatchObject({ start: '2027-01-10', due: '2027-01-11', status: 'todo', progress: null, rounds: 3, doneOn: '2027-01-08', repeatDay: null });
    expect(finishRound(R('monfri', '9999-12-31'), TODAY)).toBeNull();
    expect(finishRound(R('workdays', ''), TODAY)).toBeNull();
  });

  it('月の終わりは、短い月の後で元の日へ戻る', () => {
    let t = R('monthly', '2027-01-31');
    const dues: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      t = finishRound(t, t.due)!.task;
      dues.push(t.due);
    }
    expect(dues).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
    expect(t.repeatDay).toBe(31);
    // 決めた日が読めない記録は、今の期限の日で数える。
    expect(finishRound(R('monthly', '2027-02-28', { repeatDay: null }), '2027-02-28')!.task.due).toBe('2027-03-28');
  });

  it('同じ行のまま次の回へ: 始める日は同じ日数だけ前・進み具合と状態は初めに戻り、終えた日と回数と進めた先が残る', () => {
    const t = R('weekly', TODAY, { start: '2026-12-28', status: 'doing', progress: 60, assignee: 'Aさん', hours: 2, note: 'メモ', level: 'high', milestone: true, after: 'x', rounds: 4, doneOn: '2026-12-23', rolledTo: TODAY });
    expect(finishRound(t, TODAY)).toEqual({ skipped: 0, task: { ...t, start: '2027-01-04', due: '2027-01-06', status: 'todo', progress: null, rounds: 5, doneOn: TODAY, rolledTo: '2027-01-06' } });
    expect(finishRound(R('weekly', TODAY), TODAY)!.task.start).toBe('');
    expect(finishRound(R('monthly', TODAY), TODAY)!.task.start).toBe('');
  });

  it('月で数えるくり返しは、始める日も同じ月数だけ進む (日数で保つと、短い月の後でずれる)', () => {
    const run = (t: ProjectTask, n: number): string[] => {
      const out: string[] = [];
      let now = t;
      for (let i = 0; i < n; i += 1) {
        now = finishRound(now, now.due)!.task;
        out.push(`${now.start}〜${now.due}`);
      }
      return out;
    };
    // 月の初めから終わりまで。
    expect(run(R('monthly', '2026-12-31', { start: '2026-12-01', repeatStartDay: 1 }), 4)).toEqual(['2027-01-01〜2027-01-31', '2027-02-01〜2027-02-28', '2027-03-01〜2027-03-31', '2027-04-01〜2027-04-30']);
    // 月をまたぐ (25 日から、次の月の 5 日まで)。
    expect(run(R('monthly', '2027-01-05', { start: '2026-12-25', repeatStartDay: 25 }), 3)).toEqual(['2027-01-25〜2027-02-05', '2027-02-25〜2027-03-05', '2027-03-25〜2027-04-05']);
    // 始める日の「いつもの日」も、短い月の後で戻る。決めた日が読めなければ、今の日で数える。
    expect(run(R('monthly', '2027-02-10', { start: '2027-01-31', repeatStartDay: 31 }), 2)).toEqual(['2027-02-28〜2027-03-10', '2027-03-31〜2027-04-10']);
    expect(run(R('monthly', '2027-03-10', { start: '2027-02-28', repeatStartDay: null }), 1)).toEqual(['2027-03-28〜2027-04-10']);
    // 飛ばした回の分も、同じ月数だけ進める。
    expect(finishRound(R('quarterly', '2026-01-31', { start: '2026-01-01' }), TODAY)!.task).toMatchObject({ start: '2027-01-01', due: '2027-01-31' });
    // 期限より後にはしない (期限は 30 日・始める日は月の終わり、と決めた組)。
    expect(run(R('monthly', '2027-04-30', { start: '2027-04-30', repeatDay: 30, repeatStartDay: 31 }), 1)).toEqual(['2027-05-30〜2027-05-30']);
    expect(run(R('monthly', '2027-04-30', { start: '2027-04-30', repeatDay: 31, repeatStartDay: 31 }), 1)).toEqual(['2027-05-31〜2027-05-31']);
  });

  it('完了していたタスクをくり返すようにしたときは、その完了の日を前の回の日として残す', () => {
    const done = R('monthly', '2026-11-30', { status: 'done', doneOn: '2026-11-28' });
    expect(finishRound(done, TODAY)!.task).toMatchObject({ doneOn: '2026-11-28', status: 'todo', rounds: 1, due: TODAY });
    // 完了の日が読めなければ今日。終わっていなかった回 (前の回の日を持っている) を終えたなら、今日。
    expect(finishRound({ ...done, doneOn: '' }, TODAY)!.task.doneOn).toBe(TODAY);
    expect(finishRound({ ...done, status: 'doing' }, TODAY)!.task.doneOn).toBe(TODAY);
  });

  it('くり返さないタスク・次の日付を作れないタスクは進めない', () => {
    expect(finishRound(T('a', { due: TODAY }), TODAY)).toBeNull();
    expect(finishRound(R('weekly', '9999-12-30'), TODAY)).toBeNull();
    expect(finishRound(R('monthly', '9999-12-30'), TODAY)).toBeNull();
    expect(finishRound(R('weekly', ''), TODAY)).toBeNull();
  });

  it('書く: 月で数える物だけ「何日」を持ち、期限を直すと変わる (短い月へ寄せた期限のあいだは残す)', () => {
    const day = (over: object) => parseProjectTask({ ...write, repeat: 'monthly', ...over }, []).repeatDay;
    expect(day({})).toBe(31);
    expect(day({ repeat: 'weekly', repeatDay: 31 })).toBeNull();
    expect(day({ due: '2027-02-28', repeatDay: 31 })).toBe(31);
    expect(day({ due: '2027-02-28' })).toBe(28);
    expect(day({ due: '2027-02-27', repeatDay: 31 })).toBe(27);
    expect(day({ due: '2027-03-05', repeatDay: 31 })).toBe(5);
    expect(parseProjectTask({ ...write, repeatDay: 31 }, []).repeatDay).toBeNull();
    // 毎年は同じ月へ戻るので、残すのはうるう年の 2 月 29 日だけ。
    expect(day({ repeat: 'yearly', due: '2027-02-28', repeatDay: 31 })).toBe(28);
    expect(day({ repeat: 'yearly', due: '2027-02-28', repeatDay: 29 })).toBe(29);
    expect(day({ repeat: 'yearly', due: '2027-04-30', repeatDay: 31 })).toBe(30);
    expect(day({ repeat: 'quarterly', due: '2027-04-30', repeatDay: 31 })).toBe(31);
  });

  it('書く: 始める日の「何日」も同じ決まりで持つ', () => {
    const day = (over: object) => parseProjectTask({ ...write, repeat: 'monthly', ...over }, []).repeatStartDay;
    expect(day({})).toBeNull();
    expect(day({ start: '2027-01-30' })).toBe(30);
    expect(day({ start: '2027-01-30', repeat: 'weekly' })).toBeNull();
    expect(day({ start: '2026-02-28', repeatStartDay: 31 })).toBe(31);
    expect(day({ start: '2026-02-27', repeatStartDay: 31 })).toBe(27);
    expect(parseProjectTask({ ...write, start: '2027-01-30' }, []).repeatStartDay).toBeNull();
  });

  it('書く: 期限の無いくり返しは断る (名前の断りが先)。保管層の形と関係は通す —— 古い版が期限を消した行を、復元が落とさない', () => {
    expect(refusal(() => parseProjectTask({ ...write, due: '', repeat: 'monthly' }, []))).toBe('くり返すタスクには期限を入れてください（次の回の期限を、そこから数えます）');
    expect(refusal(() => parseProjectTask({ ...write, title: '', due: '', repeat: 'monthly' }, []))).toBe('タスクの名前が未入力です');
    expect(parseProjectTask({ ...write, due: '', repeat: '' }, []).repeat).toBe('');
    const row = { ...parseProjectTask({ ...write, repeat: 'monthly' }, []), due: '' };
    expect(COLLECTION_SHAPES[PROJECT_TASKS_COLLECTION]!(row)).toBe(true);
    expect(relationIssue(PROJECT_TASKS_COLLECTION, row)).toBeNull();
    expect(readProjectTask(row)).toMatchObject({ repeat: '', repeatDay: null, repeatStartDay: null, rounds: 0, rolledTo: '' });
  });

  it('保管層の形: くり返しの欄は無くてもよく (前からの行)、在るなら型を見る', () => {
    const shape = COLLECTION_SHAPES[PROJECT_TASKS_COLLECTION]!;
    const full = finishRound(parseProjectTask({ ...write, start: '2027-01-01', repeat: 'monthly' }, []), TODAY)!.task;
    expect(shape(full)).toBe(true);
    const old: Record<string, unknown> = { ...full };
    for (const k of ['repeat', 'repeatDay', 'repeatStartDay', 'rounds', 'rolledTo']) delete old[k];
    expect(shape(old)).toBe(true);
    expect(shape({ ...full, repeatDay: null, repeatStartDay: null })).toBe(true);
    for (const bad of [{ repeat: 'hourly' }, { repeat: 5 }, { repeatDay: '31' }, { repeatStartDay: '1' }, { rounds: '3' }, { rounds: null }, { rolledTo: 5 }]) {
      expect(shape({ ...full, ...bad }), JSON.stringify(bad)).toBe(false);
    }
  });

  it('月の終わりを選べるのは、月で数えるくり返し (毎年を除く) で、期限が 31 日の無い月の終わりの日', () => {
    const offered = (repeat: TaskRepeat, due: string): boolean => monthEndOffered(repeat, due);
    expect(['2027-04-30', '2027-02-28', '2028-02-29'].map((d) => offered('monthly', d))).toEqual([true, true, true]);
    // うるう年の 2 月 28 日・31 日 (もう月の終わり)・月の途中・読めない日付。
    expect(['2028-02-28', '2027-01-31', '2027-04-29', '', 'x'].map((d) => offered('monthly', d))).toEqual([false, false, false, false, false]);
    expect(TASK_REPEATS.map((r) => offered(r, '2027-04-30'))).toEqual([false, false, false, false, false, false, true, true, true, false]);
  });

  it('欄の期限を打ち直すと「いつもの日」を捨てる。月の終わりは、新しい期限でも選べるあいだだけ残る', () => {
    expect(usualDayAfterDue('monthly', '2027-02-28', 30)).toBeNull();
    expect(usualDayAfterDue('monthly', '2027-02-28', 31)).toBe(31);
    expect(usualDayAfterDue('monthly', '2027-02-27', 31)).toBeNull();
    expect(usualDayAfterDue('weekly', '2027-02-28', 31)).toBeNull();
    expect(usualDayAfterDue('monthly', '2027-02-28', null)).toBeNull();
    // 捨てた後は、打った日付の日から数える (30 日のタスクを 2 月 28 日へ直すと、次は 3 月 28 日)。
    const moved = parseProjectTask({ ...write, due: '2027-02-28', repeat: 'monthly', repeatDay: usualDayAfterDue('monthly', '2027-02-28', 30) }, []);
    expect(finishRound(moved, '2027-02-01')!.task.due).toBe('2027-03-28');
    // 対照: 捨てなければ 30 日が残り、次は 3 月 30 日になる。
    const kept = parseProjectTask({ ...write, due: '2027-02-28', repeat: 'monthly', repeatDay: 30 }, []);
    expect(finishRound(kept, '2027-02-01')!.task.due).toBe('2027-03-30');
  });

  it('月の終わりを入れると、月の終わりに置いた始める日も一緒に進む。外すと、開いた時の「何日」へ戻る', () => {
    const form = { repeat: 'monthly' as TaskRepeat, start: '2027-02-28', due: '2027-02-28', repeatDay: 28, repeatStartDay: 28 };
    expect(usualDaysAfterMonthEnd(form, true, null)).toEqual({ repeatDay: 31, repeatStartDay: 31 });
    // 始める日が月の終わりでなければ、始める日の「何日」はそのまま。31 日そのものは、もう月の終わり。
    expect(usualDaysAfterMonthEnd({ ...form, start: '2027-02-20', repeatStartDay: 20 }, true, null)).toEqual({ repeatDay: 31, repeatStartDay: 20 });
    expect(usualDaysAfterMonthEnd({ ...form, start: '', repeatStartDay: null }, true, null)).toEqual({ repeatDay: 31, repeatStartDay: null });
    expect(usualDaysAfterMonthEnd({ ...form, start: '2027-01-31', repeatStartDay: null }, true, null).repeatStartDay).toBe(31);
    // 同じ日に置いた 1 日のタスクは、次の回も 1 日のまま。
    const both = parseProjectTask({ ...write, ...form, ...usualDaysAfterMonthEnd(form, true, null) }, []);
    expect(finishRound(both, '2027-02-01')!.task).toMatchObject({ start: '2027-03-31', due: '2027-03-31' });
    // 外す: 新しいタスクは空へ。
    expect(usualDaysAfterMonthEnd({ ...form, repeatDay: 31, repeatStartDay: 31 }, false, null)).toEqual({ repeatDay: null, repeatStartDay: null });
    // 外す: 「いつもは 30 日」の行は、入れて外しても 30 日のまま。
    const base = parseProjectTask({ ...write, start: '2027-02-28', due: '2027-02-28', repeat: 'monthly', repeatDay: 30, repeatStartDay: 29 }, []);
    const ticked = { ...form, ...usualDaysAfterMonthEnd(form, true, base) };
    expect(usualDaysAfterMonthEnd(ticked, false, base)).toEqual({ repeatDay: 30, repeatStartDay: 29 });
    // 外す: 日付を打ち直していたら、その側は空へ (打った日付の日から数える)。
    expect(usualDaysAfterMonthEnd({ ...ticked, due: '2027-04-30' }, false, base)).toEqual({ repeatDay: null, repeatStartDay: 29 });
    expect(usualDaysAfterMonthEnd({ ...ticked, start: '2027-02-27' }, false, base)).toEqual({ repeatDay: 30, repeatStartDay: null });
    // 外す: 行も月の終わりだったなら、期限は空へ。始める日は、一緒に月の終わりだったなら空へ、別の日ならそのまま。
    const end = { ...base, repeatDay: 31, repeatStartDay: 31 };
    expect(usualDaysAfterMonthEnd(ticked, false, end)).toEqual({ repeatDay: null, repeatStartDay: null });
    expect(usualDaysAfterMonthEnd(ticked, false, { ...end, repeatStartDay: 29 })).toEqual({ repeatDay: null, repeatStartDay: 29 });
  });

  it('上書きの前に、欄で触っていない日付は今の行へ合わせる。打ち直していたら欄のまま', () => {
    const opened = parseProjectTask({ ...write, start: '2027-01-05', due: '2027-01-10', repeat: 'monthly' }, []);
    const current = finishRound(opened, '2027-01-10')!.task;
    const form = { repeat: opened.repeat, start: opened.start, due: opened.due, repeatDay: opened.repeatDay, repeatStartDay: opened.repeatStartDay, note: '月末まで' };
    expect(datesFromCurrent(form, opened, current)).toEqual({ ...form, start: '2027-02-05', due: '2027-02-10', repeatDay: 10, repeatStartDay: 5 });
    const due = { ...form, due: '2027-01-20', repeatDay: null };
    expect(datesFromCurrent(due, opened, current)).toBe(due);
    const start = { ...form, start: '2027-01-06', repeatStartDay: null };
    expect(datesFromCurrent(start, opened, current)).toBe(start);
  });

  it('書く: 「何日」は 1〜31 の整数だけを残す (32 以上を月の終わりとして残さない)', () => {
    const at = (repeatDay: unknown, repeatStartDay: unknown) => parseProjectTask({ ...write, start: '2027-04-30', due: '2027-04-30', repeat: 'monthly', repeatDay, repeatStartDay }, []);
    expect(at(31, 31)).toMatchObject({ repeatDay: 31, repeatStartDay: 31 });
    for (const bad of [32, 40, 0, 30.5, '31']) expect(at(bad, bad), String(bad)).toMatchObject({ repeatDay: 30, repeatStartDay: 30 });
  });

  it('書く: 終えた回数と日は、くり返すあいだだけ残る', () => {
    const past = { ...write, rounds: 3, doneOn: '2026-12-31' };
    expect(parseProjectTask({ ...past, repeat: 'monthly' }, [])).toMatchObject({ rounds: 3, doneOn: '2026-12-31', status: 'todo' });
    expect(parseProjectTask(past, [])).toMatchObject({ repeat: '', rounds: 0, doneOn: '' });
    expect(parseProjectTask({ ...past, repeat: 'monthly', rounds: 0 }, []).doneOn).toBe('');
    expect(parseProjectTask({ ...past, repeat: 'monthly', rounds: '3' }, []).rounds).toBe(0);
    expect([2.5, -1, 100_000, 100_001].map((rounds) => parseProjectTask({ ...past, repeat: 'monthly', rounds }, []).rounds)).toEqual([0, 0, 100_000, 0]);
    // 進めた先の期限も、1 回でも終えたくり返すタスクだけが持つ。
    const rolled = { ...past, rolledTo: '2027-01-31' };
    expect(parseProjectTask({ ...rolled, repeat: 'monthly' }, []).rolledTo).toBe('2027-01-31');
    expect([parseProjectTask(rolled, []).rolledTo, parseProjectTask({ ...rolled, repeat: 'monthly', rounds: 0 }, []).rolledTo, parseProjectTask({ ...rolled, repeat: 'monthly', rolledTo: 'x' }, []).rolledTo]).toEqual(['', '', '']);
  });

  it('読む: 期限の読めない行はくり返さない・知らない綴りと範囲の外は既定', () => {
    const stored = parseProjectTask({ ...write, repeat: 'monthly', rounds: 2, doneOn: '2026-12-31' }, []);
    expect(readProjectTask(stored)).toEqual(stored);
    expect(readProjectTask({ ...stored, due: 'x' })).toMatchObject({ due: '', repeat: '' });
    expect(readProjectTask({ ...stored, repeat: 'hourly', repeatDay: 32, rounds: -1 })).toMatchObject({ repeat: '', repeatDay: null, repeatStartDay: null, rounds: 0, rolledTo: '' });
    expect(readProjectTask({ ...stored, repeatDay: 31 }).repeatDay).toBe(31);
    // 「何日」は書く側と同じ決まりで読む: 期限 (2/28) を寄せた先に持つ日だけを残し、ほか (0・半端・範囲の外・数でない物) は期限の日。
    const short = { ...stored, due: '2027-02-28', start: '2027-02-28' };
    const days = [0, 1, 1.5, 28, 29, 30, 31, 31.5, 32, '5'];
    expect(days.map((repeatDay) => readProjectTask({ ...short, repeatDay }).repeatDay)).toEqual([28, 28, 28, 28, 29, 30, 31, 28, 28, 28]);
    expect(days.map((repeatStartDay) => readProjectTask({ ...short, repeatStartDay }).repeatStartDay)).toEqual([28, 28, 28, 28, 29, 30, 31, 28, 28, 28]);
    // 古い版の画面が期限だけを直した行 (「何日」が期限と合わない) も、期限の日で数える。
    expect(finishRound(readProjectTask({ ...stored, due: '2027-02-20', repeatDay: 31 }), '2027-02-20')!.task.due).toBe('2027-03-20');
    expect(readProjectTask({ ...stored, start: '', repeatStartDay: 31 }).repeatStartDay).toBeNull();
    // 回数と進めた先は、くり返すタスクだけが持つ。
    expect([0, 2.5, 3].map((rounds) => readProjectTask({ ...stored, rounds }).rounds)).toEqual([0, 0, 3]);
    expect(readProjectTask({ ...stored, repeat: '' })).toMatchObject({ rounds: 0, rolledTo: '' });
    const rolled = { ...stored, rolledTo: '2027-01-31' };
    expect([readProjectTask(rolled).rolledTo, readProjectTask({ ...rolled, rounds: 0 }).rolledTo, readProjectTask({ ...rolled, rolledTo: '2027-02-30' }).rolledTo]).toEqual(['2027-01-31', '', '']);
  });

  it('ほかの状態にしても、前の回を終えた日は残る', () => {
    const t = R('weekly', TODAY, { rounds: 1, doneOn: '2026-12-23' });
    expect([doneOnFor(t, 'doing', TODAY), doneOnFor(t, 'done', TODAY), doneOnFor({ ...t, rounds: 0 }, 'doing', TODAY)]).toEqual(['2026-12-23', TODAY, '']);
  });

  it('言い方', () => {
    const t = R('monthly', '2026-10-31');
    expect(roundText(t, finishRound(t, TODAY)!)).toBe('の 2026-10-31 の回を終えました。次は 2026-12-31 です（過ぎた 1 回は飛ばしました）。');
    const w = R('weekly', TODAY);
    expect(roundText(w, finishRound(w, TODAY)!)).toBe('の 2026-12-30 の回を終えました。次は 2027-01-06 です。');
    expect(repeatText(w)).toBe('毎週');
    // 月の終わり (31 日) はいつも言う。ほかの日は、短い月へ寄せていて今の期限の日と違うときだけ言う。
    expect(repeatText(t)).toBe('毎月（月の終わり）');
    expect(repeatText({ ...t, due: '2027-02-28', rounds: 4, doneOn: '2027-01-31' })).toBe('毎月（月の終わり）・これまで 4 回（前の回は 2027-01-31 に完了）');
    expect(repeatText(R('quarterly', '2027-04-30', { repeatDay: 31 }))).toBe('3か月ごと（月の終わり）');
    expect(repeatText(R('monthly', '2027-02-28', { repeatDay: 30 }))).toBe('毎月（いつもは 30 日）');
    expect(repeatText(R('monthly', '2027-03-30'))).toBe('毎月');
    expect(repeatText({ ...R('monthly', '2027-03-30'), repeatDay: null })).toBe('毎月');
    // 毎年は同じ月へ戻る。言うのは、うるう年の 2 月 29 日を寄せているときだけ。
    expect(repeatText(R('yearly', '2027-02-28', { repeatDay: 29 }))).toBe('毎年（うるう年は 29 日）');
    expect(repeatText(R('yearly', '2026-12-31'))).toBe('毎年');
    expect(repeatText({ ...w, rounds: 1 })).toBe('毎週・これまで 1 回');
  });

  it('進み具合には数えず、期限の来た数には数える', () => {
    const tasks = [T('a', { status: 'done' }), T('b'), R('weekly', '2026-12-29'), R('monthly', TODAY)];
    const s = summarizeProject(P(), tasks, [], [], TODAY);
    expect(s).toMatchObject({ tasks: 2, done: 1, repeating: 2, percent: 50, over: 1, soon: 1 });
    expect(progressText(s)).toBe('50%（1 / 2 件が完了・くり返す 2 件は数えていません）');
    expect(progressText({ ...s, repeating: 0 })).toBe('50%（1 / 2 件が完了）');
    expect(progressText(summarizeProject(P(), tasks.slice(2), [], [], TODAY))).toBe('くり返すタスクだけなので、出しません');
    expect(progressText(summarizeProject(P(), [], [], [], TODAY))).toBe('まだタスクがありません');
  });

  it('くり返す前のタスクは、この回の分を終えていれば待たない', () => {
    const p = P();
    const before = R('weekly', '2027-01-04', { title: '集計する', rounds: 1, rolledTo: '2027-01-04' });
    const wait = ['先に「集計する」を終える'];
    const notes = (due: string, b: ProjectTask = before) => taskNotes(T('b', { after: 'r', due }), p, [b]);
    // 前のタスクを進めた先の期限が、このタスクの期限より後 = この回の分は済んでいる。
    expect(notes('2027-01-01')).toEqual([]);
    expect(notes('2027-01-08')).toEqual(wait);
    expect(notes('2027-01-04')).toEqual(wait);
    // 期限の無いタスクは、1 回でも終えていれば待たない。
    expect(notes('')).toEqual([]);
    expect(notes('2027-01-01', { ...before, rounds: 0, rolledTo: '' })).toEqual(wait);
    expect(notes('', { ...before, rounds: 0, rolledTo: '' })).toEqual(wait);
    // 手で期限を後ろへ直しただけの回は、終えていない (進めた先は変わらない)。
    const postponed = { ...before, due: '2027-01-07' };
    expect(notes('2027-01-05', postponed)).toEqual(wait);
    expect(notes('2027-01-03', postponed)).toEqual([]);
    // 手で前へ直したときは、その期限の回が残っている。
    const pulled = { ...before, due: '2026-12-31' };
    expect(notes('2027-01-02', pulled)).toEqual(wait);
    expect(notes('2026-12-31', pulled)).toEqual(wait);
    expect(notes('2026-12-30', pulled)).toEqual([]);
    // 待つときは、日付の食い違いも今までどおり言う。
    expect(taskNotes(T('b', { after: 'r', start: '2027-01-05', due: '2027-01-05' }), p, [postponed])).toEqual([...wait, '前のタスクの期限より後に始める日を置いてください']);
  });
});
