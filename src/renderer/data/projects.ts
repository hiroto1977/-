/**
 * プロジェクト管理 —— 複数のプロジェクトのタスク・期限・担当・進み具合・日程・予算・困りごと (2026-12-30 ·
 * 利用者の依頼「出来る全てプロジェクト管理出来る様にして」)。
 *
 * 目標のコーチは 1 つの目標を 1 人で進める物で、いくつもの仕事を並べて見る所が無かった。ここは 4 つの collection を持つ:
 * - `projects` —— プロジェクト (名前・目的・責任者・日程・状態・予算)
 * - `project-tasks` —— タスク (担当・日程・状態・進み具合・前のタスク・節目)
 * - `project-costs` —— 使ったお金
 * - `project-issues` —— 困りごと・心配ごと
 *
 * つなぐのは記録の id ではなく**自分で持つ `key`** —— 消した行を元に戻すと id は新しくなるので、id でつなぐと
 * 戻したタスクが「前のタスク」やプロジェクトから外れる。
 *
 * 数は記録から数えるだけで、「遅れ気味」のような見立ての線は引かない (日程の何 % まで過ぎたかと進み具合を並べて見せる)。
 * ここは純関数だけで、読み書きと描画は `pages/ProjectsPage.tsx` と `components/ProjectDetail.tsx`。網へも AI へも出さない。
 */
import { moreThanChars } from '../../shared/inputCeiling';
import { addIsoDays, isCalendarDate, isoDaysBetween } from '../../shared/isoDate';
import type { ProjectTemplate } from '../../shared/projectGuide';
import { readEntryNumber } from '../../shared/readNumeric';
import { relationIssue } from './recordRelations';

export const PROJECTS_COLLECTION = 'projects';
export const PROJECT_TASKS_COLLECTION = 'project-tasks';
export const PROJECT_COSTS_COLLECTION = 'project-costs';
export const PROJECT_ISSUES_COLLECTION = 'project-issues';

/** 名前・題名・担当の長さ (文字)。 */
export const MAX_PROJECT_NAME_CHARS = 60;
export const MAX_PROJECT_PERSON_CHARS = 30;
/** 目的・メモの長さ (文字)。 */
export const MAX_PROJECT_NOTE_CHARS = 300;
/** 1 つのプロジェクトのタスクの数。日程の表と「前のタスク」の選ぶ欄が使える大きさに収まる天井。 */
export const MAX_PROJECT_TASKS = 200;
/** 金額の天井 (円)。 */
export const MAX_PROJECT_YEN = 1_000_000_000_000;
/** 見込みの時間の天井 (時間)。 */
export const MAX_TASK_HOURS = 10_000;
/** 「もうすぐ」に数える日数 (今日を含めずに 7 日先まで)。 */
export const PROJECT_SOON_DAYS = 7;

type Row = Readonly<Record<string, unknown>>;

export const PROJECT_STATUSES = ['planning', 'active', 'paused', 'done', 'cancelled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABELS: Readonly<Record<ProjectStatus, string>> = {
  planning: '準備中',
  active: '進行中',
  paused: '止めている',
  done: '完了',
  cancelled: '取りやめ',
};

export const TASK_STATUSES = ['todo', 'doing', 'waiting', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  todo: '未着手',
  doing: '作業中',
  waiting: '待ち',
  done: '完了',
};

export const PROJECT_LEVELS = ['high', 'normal', 'low'] as const;
export type ProjectLevel = (typeof PROJECT_LEVELS)[number];
export const PROJECT_LEVEL_LABELS: Readonly<Record<ProjectLevel, string>> = { high: '高', normal: '中', low: '低' };

export const ISSUE_STATUSES = ['open', 'closed'] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];
export const ISSUE_STATUS_LABELS: Readonly<Record<IssueStatus, string>> = { open: '対応中', closed: '解決' };

/** 日付の欄は `YYYY-MM-DD` か、決めていない `''`。数の欄は数か、入れていない `null` (0 と混ぜない)。 */
export interface Project extends Record<string, unknown> {
  readonly key: string;
  readonly name: string;
  readonly goal: string;
  readonly owner: string;
  readonly start: string;
  readonly due: string;
  readonly status: ProjectStatus;
  readonly budget: number | null;
}

export interface ProjectTask extends Record<string, unknown> {
  readonly key: string;
  readonly project: string;
  readonly title: string;
  readonly assignee: string;
  readonly start: string;
  readonly due: string;
  readonly status: TaskStatus;
  /** 進み具合 (0〜100)。入れていなければ null。 */
  readonly progress: number | null;
  readonly level: ProjectLevel;
  readonly milestone: boolean;
  /** 前のタスクの `key` (無ければ '')。 */
  readonly after: string;
  readonly hours: number | null;
  /** 完了にした日。 */
  readonly doneOn: string;
  readonly note: string;
}

export interface ProjectCost extends Record<string, unknown> {
  readonly project: string;
  readonly date: string;
  readonly item: string;
  readonly amount: number;
}

export interface ProjectIssue extends Record<string, unknown> {
  readonly project: string;
  readonly title: string;
  readonly level: ProjectLevel;
  readonly status: IssueStatus;
  readonly due: string;
  readonly action: string;
}

// ── 書く側 (画面の入力 → 記録) ────────────────────────────

function textField(v: unknown, label: string, max: number): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (moreThanChars(s, max)) throw new Error(`${label}は ${max} 文字以内で入力してください`);
  return s;
}

function requiredText(v: unknown, label: string, max: number): string {
  const s = textField(v, label, max);
  if (s === '') throw new Error(`${label}が未入力です`);
  return s;
}

/** 日付 (任意)。空は「決めていない」。 */
function dateField(v: unknown, label: string): string {
  if (v === '' || v === undefined) return '';
  if (!isCalendarDate(v)) throw new Error(`${label}は YYYY-MM-DD 形式で入力してください`);
  return v;
}

/** 数 (任意)。空は「入れていない」(null)。 */
function numberField(v: unknown, label: string, max: number): number | null {
  const read = readEntryNumber(v);
  if (read.kind === 'blank') return null;
  if (read.kind !== 'number') throw new Error(`${label}を数として読めません（数字だけで入力してください）`);
  if (!(read.value >= 0 && read.value <= max)) throw new Error(`${label}は 0 以上 ${max.toLocaleString('ja-JP')} 以下で入力してください`);
  return read.value;
}

function choice<T extends string>(v: unknown, all: readonly T[], label: string): T {
  const hit = all.find((x) => x === v);
  if (hit === undefined) throw new Error(`${label}を選んでください`);
  return hit;
}

function related<T extends Record<string, unknown>>(collection: string, entry: T): T {
  const issue = relationIssue(collection, entry);
  if (issue !== null) throw new Error(issue);
  return entry;
}

/** `others` は他のプロジェクトの名前 (保管層から読み直した物)。同じ名前が 2 つあると、一覧で見分けられない。 */
export function parseProject(input: Row, others: readonly string[]): Project {
  const name = requiredText(input.name, 'プロジェクトの名前', MAX_PROJECT_NAME_CHARS);
  if (others.includes(name)) throw new Error(`「${name}」は既にあります（別の名前にしてください）`);
  return related(PROJECTS_COLLECTION, {
    key: requiredText(input.key, 'プロジェクトの印', MAX_PROJECT_NAME_CHARS),
    name,
    goal: textField(input.goal, '目的', MAX_PROJECT_NOTE_CHARS),
    owner: textField(input.owner, '責任者', MAX_PROJECT_PERSON_CHARS),
    start: dateField(input.start, '始める日'),
    due: dateField(input.due, '終える日'),
    status: choice(input.status, PROJECT_STATUSES, '状態'),
    budget: numberField(input.budget, '予算', MAX_PROJECT_YEN),
  });
}

/**
 * `siblings` は同じプロジェクトのタスク (保管層から読み直した物・自分を含んでよい)。
 * 前のタスクをたどって自分へ戻る組は断る (どちらも始められなくなる)。
 */
export function parseProjectTask(input: Row, siblings: readonly ProjectTask[]): ProjectTask {
  const key = requiredText(input.key, 'タスクの印', MAX_PROJECT_NAME_CHARS);
  if (!siblings.some((t) => t.key === key) && siblings.length >= MAX_PROJECT_TASKS) {
    throw new Error(`タスクは 1 つのプロジェクトに ${MAX_PROJECT_TASKS} 件までです（終わった物を消すか、プロジェクトを分けてください）`);
  }
  const after = textField(input.after, '前のタスク', MAX_PROJECT_NAME_CHARS);
  if (afterLoops(key, after, siblings)) {
    throw new Error('前のタスクをたどると、このタスクへ戻ってしまいます（別のタスクを選んでください）');
  }
  const status = choice(input.status, TASK_STATUSES, '状態');
  return related(PROJECT_TASKS_COLLECTION, {
    key,
    project: requiredText(input.project, 'プロジェクトの印', MAX_PROJECT_NAME_CHARS),
    title: requiredText(input.title, 'タスクの名前', MAX_PROJECT_NAME_CHARS),
    assignee: textField(input.assignee, '担当', MAX_PROJECT_PERSON_CHARS),
    start: dateField(input.start, '始める日'),
    due: dateField(input.due, '期限'),
    status,
    progress: numberField(input.progress, '進み具合', 100),
    level: choice(input.level, PROJECT_LEVELS, '優先度'),
    milestone: input.milestone === true,
    after,
    hours: numberField(input.hours, '見込みの時間', MAX_TASK_HOURS),
    doneOn: status === 'done' ? dateField(input.doneOn, '完了した日') : '',
    note: textField(input.note, 'メモ', MAX_PROJECT_NOTE_CHARS),
  });
}

export function parseProjectCost(input: Row): ProjectCost {
  const amount = numberField(input.amount, '金額', MAX_PROJECT_YEN);
  if (amount === null) throw new Error('金額が未入力です（0 円なら 0 と入力してください）');
  const date = dateField(input.date, '使った日');
  if (date === '') throw new Error('使った日が未入力です');
  return {
    project: requiredText(input.project, 'プロジェクトの印', MAX_PROJECT_NAME_CHARS),
    date,
    item: requiredText(input.item, '何に使ったか', MAX_PROJECT_NAME_CHARS),
    amount,
  };
}

export function parseProjectIssue(input: Row): ProjectIssue {
  return {
    project: requiredText(input.project, 'プロジェクトの印', MAX_PROJECT_NAME_CHARS),
    title: requiredText(input.title, '困りごと', MAX_PROJECT_NOTE_CHARS),
    level: choice(input.level, PROJECT_LEVELS, '重さ'),
    status: choice(input.status, ISSUE_STATUSES, '状態'),
    due: dateField(input.due, 'いつまでに'),
    action: textField(input.action, 'どうするか', MAX_PROJECT_NOTE_CHARS),
  };
}

/** `key` のタスクの前に `after` を置くと、前のタスクをたどって `key` へ戻るか。 */
export function afterLoops(key: string, after: string, tasks: readonly ProjectTask[]): boolean {
  const seen = new Set<string | undefined>();
  let at: string | undefined = after;
  // 印の読めない行 (key が空) は、前のタスクとしてたどらない。
  while (!seen.has(at)) {
    if (at === key) return true;
    seen.add(at);
    at = tasks.find((t) => t.key !== '' && t.key === at)?.after;
  }
  return false;
}

/** ひな形のタスクを、始める日からの日付を付けて並べる。始める日を決めていなければ日付は付けない。 */
export function tasksFromTemplate(template: ProjectTemplate, project: string, start: string, newKey: () => string): readonly ProjectTask[] {
  const out: ProjectTask[] = [];
  for (const t of template.tasks) {
    out.push({
      key: newKey(),
      project,
      title: t.title,
      assignee: '',
      start: addIsoDays(start, t.from) ?? '',
      due: addIsoDays(start, t.from + t.days - 1) ?? '',
      status: 'todo',
      progress: null,
      level: 'normal',
      milestone: t.milestone === true,
      after: t.chained === true ? (out.at(-1)?.key ?? '') : '',
      hours: null,
      doneOn: '',
      note: '',
    });
  }
  return out;
}

// ── 読む側 (保管した行 → 画面の値) ─────────────────────────
// 読めない欄は「入れていない」と同じ形へ倒す (行ごと落とすと、一覧から消せなくなる)。

const asText = (v: unknown): string => (typeof v === 'string' ? v : '');
const asDate = (v: unknown): string => (isCalendarDate(v) ? v : '');
const asAmount = (v: unknown, max: number): number | null => (typeof v === 'number' && v >= 0 && v <= max ? v : null);
const asChoice = <T extends string>(v: unknown, all: readonly T[], fallback: T): T => all.find((x) => x === v) ?? fallback;

export function readProject(row: Row): Project {
  return {
    key: asText(row.key),
    name: asText(row.name),
    goal: asText(row.goal),
    owner: asText(row.owner),
    start: asDate(row.start),
    due: asDate(row.due),
    status: asChoice(row.status, PROJECT_STATUSES, 'planning'),
    budget: asAmount(row.budget, MAX_PROJECT_YEN),
  };
}

export function readProjectTask(row: Row): ProjectTask {
  return {
    key: asText(row.key),
    project: asText(row.project),
    title: asText(row.title),
    assignee: asText(row.assignee),
    start: asDate(row.start),
    due: asDate(row.due),
    status: asChoice(row.status, TASK_STATUSES, 'todo'),
    progress: asAmount(row.progress, 100),
    level: asChoice(row.level, PROJECT_LEVELS, 'normal'),
    milestone: row.milestone === true,
    after: asText(row.after),
    hours: asAmount(row.hours, MAX_TASK_HOURS),
    doneOn: asDate(row.doneOn),
    note: asText(row.note),
  };
}

/** 使ったお金の 1 行 (金額が読めなければ null —— 0 円と混ぜない)。 */
export interface ProjectCostView {
  readonly project: string;
  readonly date: string;
  readonly item: string;
  readonly amount: number | null;
}

export function readProjectCost(row: Row): ProjectCostView {
  return { project: asText(row.project), date: asDate(row.date), item: asText(row.item), amount: asAmount(row.amount, MAX_PROJECT_YEN) };
}

export function readProjectIssue(row: Row): ProjectIssue {
  return {
    project: asText(row.project),
    title: asText(row.title),
    level: asChoice(row.level, PROJECT_LEVELS, 'normal'),
    status: asChoice(row.status, ISSUE_STATUSES, 'open'),
    due: asDate(row.due),
    action: asText(row.action),
  };
}

// ── 数える ────────────────────────────────────

/** 動いているプロジェクトか (止めている・終えた物のタスクは「期限を過ぎた」に数えない)。 */
export function isLiveProject(p: Project): boolean {
  return p.status === 'planning' || p.status === 'active';
}

/** 1 つのタスクの進み具合。完了は 100・未着手は 0・作業中と待ちは入れた数 (入れていなければ 0)。 */
export function taskPercent(t: ProjectTask): number {
  if (t.status === 'done') return 100;
  return t.status === 'todo' ? 0 : (t.progress ?? 0);
}

export type DueState = 'over' | 'today' | 'soon' | 'later' | 'none';

/** 期限の様子。`due` が無ければ none。 */
export function dueState(due: string, today: string): DueState {
  const days = isoDaysBetween(today, due);
  if (days === null) return 'none';
  if (days < 0) return 'over';
  if (days === 0) return 'today';
  return days <= PROJECT_SOON_DAYS ? 'soon' : 'later';
}

export interface ProjectSummary {
  readonly tasks: number;
  readonly done: number;
  /** タスクの進み具合の平均 (%・四捨五入)。タスクが無ければ null。 */
  readonly percent: number | null;
  /** 日程の何 % まで過ぎたか (始める日と終える日が在るときだけ)。 */
  readonly schedulePercent: number | null;
  /** 終える日までの日数 (過ぎていれば負)。 */
  readonly daysLeft: number | null;
  readonly over: number;
  readonly soon: number;
  readonly spent: number;
  /** 金額が読めず、合計に入れていない行の数。 */
  readonly unreadableCosts: number;
  /** 予算の残り (使いすぎなら負)。予算を入れていなければ null。 */
  readonly budgetLeft: number | null;
  readonly openIssues: number;
  readonly highIssues: number;
}

export function summarizeProject(
  p: Project,
  tasks: readonly ProjectTask[],
  costs: readonly ProjectCostView[],
  issues: readonly ProjectIssue[],
  today: string,
): ProjectSummary {
  const undone = tasks.filter((t) => t.status !== 'done').map((t) => dueState(t.due, today));
  const amounts = costs.flatMap((c) => (c.amount === null ? [] : c.amount));
  const spent = amounts.reduce((sum, a) => sum + a, 0);
  const span = isoDaysBetween(p.start, p.due);
  const open = issues.filter((i) => i.status === 'open');
  return {
    tasks: tasks.length,
    done: tasks.length - undone.length,
    percent: tasks.length === 0 ? null : Math.round(tasks.reduce((sum, t) => sum + taskPercent(t), 0) / tasks.length),
    // 始める日も終える日も 1 日として数える (同じ日なら、その日に 100%)。
    schedulePercent: span === null ? null : Math.round((Math.min(Math.max((isoDaysBetween(p.start, today) as number) + 1, 0), span + 1) / (span + 1)) * 100),
    daysLeft: isoDaysBetween(today, p.due),
    over: undone.filter((s) => s === 'over').length,
    soon: undone.filter((s) => s === 'today' || s === 'soon').length,
    spent,
    unreadableCosts: costs.length - amounts.length,
    budgetLeft: p.budget === null ? null : p.budget - spent,
    openIssues: open.length,
    highIssues: open.filter((i) => i.level === 'high').length,
  };
}

/** タスクについて、日程のつじつまで気を付けること (決まりではなく、記録どうしの食い違いを述べるだけ)。 */
export function taskNotes(t: ProjectTask, p: Project, tasks: readonly ProjectTask[]): readonly string[] {
  if (t.status === 'done') return [];
  const out: string[] = [];
  const before = tasks.find((x) => x.key === t.after);
  if (before !== undefined && before.status !== 'done') {
    out.push(`先に「${before.title}」を終える`);
    if (t.start !== '' && t.start <= before.due) out.push('前のタスクの期限より後に始める日を置いてください');
  }
  if (p.due !== '' && t.due > p.due) out.push('期限がプロジェクトの終える日より後です');
  return out;
}

const LEVEL_ORDER: Readonly<Record<ProjectLevel, number>> = { high: 0, normal: 1, low: 2 };

/** 期限の近い順 (期限の無い物は後ろ)・同じ日なら優先度の高い順。並びが同じ物は渡した順。 */
export function sortTasks<T extends { readonly task: ProjectTask }>(rows: readonly T[]): readonly T[] {
  const due = (t: ProjectTask): string => (t.due === '' ? '~' : t.due);
  return [...rows].sort(
    (a, b) => (due(a.task) < due(b.task) ? -1 : due(a.task) > due(b.task) ? 1 : LEVEL_ORDER[a.task.level] - LEVEL_ORDER[b.task.level]),
  );
}

export const TASK_GROUPINGS = ['due', 'status', 'assignee'] as const;
export type TaskGrouping = (typeof TASK_GROUPINGS)[number];
export const TASK_GROUPING_LABELS: Readonly<Record<TaskGrouping, string>> = { due: '期限の順', status: '状態ごと', assignee: '担当ごと' };
/** 担当を決めていないタスクのまとまりの名前。 */
export const NO_ASSIGNEE = '担当なし';

export interface TaskGroup<T> {
  readonly key: string;
  readonly label: string;
  readonly rows: readonly T[];
}

/**
 * タスクをまとまりに分ける。
 * - 期限の順: 終わっていない物を近い順に 1 つ + 終わった物を 1 つ。
 * - 状態ごと: 4 つの状態 (無い状態も 0 件で出す —— 板として見るため)。
 * - 担当ごと: 名前の順・担当なしは最後。
 */
export function groupTasks<T extends { readonly task: ProjectTask }>(rows: readonly T[], by: TaskGrouping): readonly TaskGroup<T>[] {
  const sorted = sortTasks(rows);
  if (by === 'status') return TASK_STATUSES.map((s) => ({ key: s, label: TASK_STATUS_LABELS[s], rows: sorted.filter((r) => r.task.status === s) }));
  if (by === 'assignee') {
    const names = [...new Set(sorted.map((r) => r.task.assignee))].sort((a, b) => Number(a === '') - Number(b === '') || a.localeCompare(b, 'ja'));
    return names.map((n) => ({ key: `a:${n}`, label: n === '' ? NO_ASSIGNEE : n, rows: sorted.filter((r) => r.task.assignee === n) }));
  }
  return [
    { key: 'open', label: '終わっていないタスク', rows: sorted.filter((r) => r.task.status !== 'done') },
    { key: 'done', label: '終わったタスク', rows: sorted.filter((r) => r.task.status === 'done') },
  ];
}

export interface Workload {
  readonly assignee: string;
  readonly open: number;
  readonly over: number;
  /** 終わっていないタスクの見込みの時間の合計。 */
  readonly hours: number;
  /** 見込みの時間を入れていないタスクの数 (合計に入っていない)。 */
  readonly withoutHours: number;
}

/** 担当ごとの残り (終わっていないタスクだけ)。多い順。 */
export function workloads(tasks: readonly ProjectTask[], today: string): readonly Workload[] {
  return groupTasks(tasks.filter((t) => t.status !== 'done').map((task) => ({ task })), 'assignee')
    .map((g) => ({
      assignee: g.label,
      open: g.rows.length,
      over: g.rows.filter((r) => dueState(r.task.due, today) === 'over').length,
      hours: g.rows.reduce((sum, r) => sum + (r.task.hours ?? 0), 0),
      withoutHours: g.rows.filter((r) => r.task.hours === null).length,
    }))
    .sort((a, b) => b.open - a.open);
}

/** 日程の表の 1 本。位置と長さは、表全体の幅に対する %。 */
export interface TimelineBar {
  readonly key: string;
  readonly left: number;
  readonly width: number;
}

export interface Timeline {
  readonly from: string;
  readonly to: string;
  readonly bars: readonly TimelineBar[];
  /** 今日の位置 (表の外なら null)。 */
  readonly today: number | null;
  /** 月の変わり目。1 年に収まる表は毎月「1月」・長い表は間を空けて「2027/1」(数を 7 つまでに抑える)。 */
  readonly months: readonly { readonly label: string; readonly left: number }[];
  /** 日付が 1 つも無く、表に出していないタスクの数。 */
  readonly undated: number;
}

/**
 * 日程の表。始める日か期限の片方しか無いタスクは、その 1 日の印にする。
 * 日付の在るタスクが 1 つも無ければ null。
 */
export function buildTimeline(tasks: readonly ProjectTask[], today: string): Timeline | null {
  const dated = sortByStart(tasks.flatMap((t) => {
    const from = t.start === '' ? t.due : t.start;
    return from === '' ? [] : { key: t.key, from, to: t.due === '' ? from : t.due };
  }));
  const first = dated[0];
  if (first === undefined) return null;
  const from = first.from;
  const to = dated.map((d) => d.to).sort().at(-1) as string;
  const at = (day: string): number => isoDaysBetween(from, day) as number;
  const total = at(to) + 1;
  const pct = (days: number): number => (days / total) * 100;
  return {
    from,
    to,
    bars: dated.map((d) => ({ key: d.key, left: pct(at(d.from)), width: pct(at(d.to) - at(d.from) + 1) })),
    today: today < from || today > to ? null : pct(at(today)),
    months: monthMarks(from, to, (day) => pct(at(day))),
    undated: tasks.length - dated.length,
  };
}

function sortByStart<T extends { readonly from: string; readonly to: string }>(rows: T[]): T[] {
  return rows.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

/** 月の通し番号 (西暦 0 年 1 月が 0)。 */
function monthIndex(day: string): number {
  return Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
}

/** 印どうしがこれより近い (%) と、字が重なる。 */
const MARK_GAP_PCT = 8;

/** 何年にもわたる日程でも、印は 7 つまで —— 毎月並べると、字が重なって読めず、桁を打ち間違えた年 (9999 年) で画面が止まる。 */
function monthMarks(from: string, to: string, place: (day: string) => number): readonly { readonly label: string; readonly left: number }[] {
  const first = monthIndex(from);
  const count = monthIndex(to) - first;
  const long = count >= 12;
  const step = long ? Math.ceil(count / 6) : 1;
  const label = (i: number): string => (long ? `${Math.floor(i / 12)}/${(i % 12) + 1}` : `${(i % 12) + 1}月`);
  const marks = [{ label: label(first), left: 0 }];
  for (let i = first + step; i <= first + count; i += step) {
    const day = `${String(10_000 + Math.floor(i / 12)).slice(1)}-${String(101 + (i % 12)).slice(1)}-01`;
    marks.push({ label: label(i), left: place(day) });
  }
  // 月の終わりから始まる表では、最初の月の名前が次の月の名前に重なる。
  return marks.filter((_, i) => i > 0 || (marks[1]?.left ?? MARK_GAP_PCT) >= MARK_GAP_PCT);
}

/** 全プロジェクトを通した「期限を過ぎた・もうすぐ」のタスク 1 つ。 */
export interface UpcomingTask {
  readonly task: ProjectTask;
  readonly project: Project;
  readonly state: 'over' | 'today' | 'soon';
}

/** 動いているプロジェクトの、期限を過ぎた・7 日以内のタスク (近い順)。 */
export function upcomingTasks(projects: readonly Project[], tasks: readonly ProjectTask[], today: string): readonly UpcomingTask[] {
  const live = new Map(projects.filter(isLiveProject).map((p) => [p.key, p]));
  const out: UpcomingTask[] = [];
  for (const task of tasks) {
    const project = live.get(task.project);
    if (project === undefined || task.status === 'done') continue;
    const state = dueState(task.due, today);
    if (state === 'over' || state === 'today' || state === 'soon') out.push({ task, project, state });
  }
  return sortTasks(out);
}

/** ホームの「今やること」へ渡す、期限の来たタスクの様子。 */
export interface ProjectDueAlert {
  /** 期限を過ぎたタスクの数。 */
  readonly over: number;
  /** 今日が期限のタスクの数。 */
  readonly today: number;
  /** いちばん期限の早いタスクと、そのプロジェクトの名前。 */
  readonly task: string;
  readonly project: string;
}

/**
 * 動いているプロジェクトに、期限を過ぎた・今日が期限のタスクが在るか。無ければ null。
 * 「もうすぐ」の物は言わない (プロジェクトの画面が並べている —— ホームで毎日言うと、急ぐ物が埋もれる)。
 */
export function projectDueAlert(projects: readonly Project[], tasks: readonly ProjectTask[], today: string): ProjectDueAlert | null {
  const due = upcomingTasks(projects, tasks, today).filter((u) => u.state !== 'soon');
  const first = due[0];
  if (first === undefined) return null;
  const over = due.filter((u) => u.state === 'over').length;
  return { over, today: due.length - over, task: first.task.title, project: first.project.name };
}

/** 親のプロジェクトが無い記録 (どのプロジェクトの一覧にも出ない行)。 */
export function orphanRows<T extends { readonly data: Row }>(projects: readonly Project[], rows: readonly T[]): readonly T[] {
  const keys = new Set<unknown>(projects.map((p) => p.key));
  return rows.filter((r) => !keys.has(r.data.project));
}
