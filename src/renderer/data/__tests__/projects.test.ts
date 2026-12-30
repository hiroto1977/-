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
  buildTimeline,
  dueState,
  groupTasks,
  isLiveProject,
  orphanRows,
  projectDueAlert,
  parseProject,
  parseProjectCost,
  parseProjectIssue,
  parseProjectTask,
  readProject,
  readProjectCost,
  readProjectIssue,
  readProjectTask,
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
import { PROJECT_TEMPLATES } from '../../../shared/projectGuide';
import { isoDaysBetween } from '../../../shared/isoDate';
import { rereadModule } from '../../../shared/__tests__/rereadModule';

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
      key: 't', project: 'p', title: '試しに作る', assignee: '', start: '', due: '', status: 'todo', progress: null, level: 'normal', milestone: false, after: '', hours: null, doneOn: '', note: '',
    });
  });

  it('全部の欄・完了した日は完了のときだけ持つ', () => {
    const full = { ...base, assignee: 'Aさん', start: '2026-12-30', due: '2027-01-02', status: 'done', progress: '100', level: 'high', milestone: true, after: 'x', hours: String(MAX_TASK_HOURS), doneOn: '2027-01-01', note: 'メモ' };
    const t = parseProjectTask(full, [T('x')]);
    expect(t).toEqual({ key: 't', project: 'p', title: '試しに作る', assignee: 'Aさん', start: '2026-12-30', due: '2027-01-02', status: 'done', progress: 100, level: 'high', milestone: true, after: 'x', hours: MAX_TASK_HOURS, doneOn: '2027-01-01', note: 'メモ' });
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
      key: '', project: '', title: '', assignee: '', start: '', due: '', status: 'todo', progress: null, level: 'normal', milestone: false, after: '', hours: null, doneOn: '', note: '',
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
    expect(s).toEqual({ tasks: 6, done: 1, percent: 25, schedulePercent: 50, daysLeft: 10, over: 1, soon: 2, spent: 1200, unreadableCosts: 1, budgetLeft: -200, openIssues: 2, highIssues: 1 });
  });

  it('材料が無ければ null (0% と混ぜない)', () => {
    const s = summarizeProject(P(), [], [], [], TODAY);
    expect(s).toEqual({ tasks: 0, done: 0, percent: null, schedulePercent: null, daysLeft: null, over: 0, soon: 0, spent: 0, unreadableCosts: 0, budgetLeft: null, openIssues: 0, highIssues: 0 });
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
    expect(made[2]).toEqual({ key: 'k3', project: 'p', title: 'C', assignee: '', start: '2027-01-01', due: '2027-01-03', status: 'todo', progress: null, level: 'normal', milestone: false, after: '', hours: null, doneOn: '', note: '' });
    // 書き手がそのまま受ける形。
    for (const t of made) expect(parseProjectTask(t, made)).toEqual(t);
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
      expect(made.filter((t) => t.milestone), template.label).toHaveLength(1);
      for (const t of made) {
        expect(parseProjectTask(t, made), t.title).toEqual(t);
        expect(taskNotes(t, P(), made).filter((x) => !x.startsWith('先に')), t.title).toEqual([]);
        expect(isoDaysBetween(t.start, t.due), t.title).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
