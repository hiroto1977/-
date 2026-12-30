/** @vitest-environment jsdom */
/**
 * プロジェクト管理の画面 (2026-12-30)。実物の画面を描き、実際に打って押して、保管層と画面の両方を見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ProjectsPage } from '../ProjectsPage';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import {
  PROJECT_COSTS_COLLECTION,
  PROJECT_ISSUES_COLLECTION,
  PROJECT_TASKS_COLLECTION,
  PROJECTS_COLLECTION,
  parseProject,
  parseProjectTask,
  type Project,
  type ProjectTask,
} from '../../data/projects';
import { PROJECT_TEMPLATES } from '../../../shared/projectGuide';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil, settleUntilAsync, waitForElement } from '../../__tests__/jsdomWait';
import { localIsoDate } from '../../../shared/localDate';
import { addIsoDays } from '../../../shared/isoDate';

let container: HTMLDivElement;
let root: Root | null = null;
const TODAY = localIsoDate();
const day = (n: number): string => addIsoDays(TODAY, n)!;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  container.remove();
});

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const all = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(sel));
const text = (sel: string): string => q(sel)?.textContent ?? '';

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(ProjectsPage)));
  await settleUntil(() => q('[data-projects-empty]') !== null || q('[data-project-row]') !== null, '一覧の読み込み');
}

async function click(sel: string): Promise<void> {
  const el = q(sel);
  if (el === null) throw new Error(`${sel} が無い`);
  await act(async () => el.click());
}

async function set(label: string, value: string): Promise<void> {
  const el = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`);
  if (el === null) throw new Error(`欄「${label}」が無い`);
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

const stored = async <T extends Record<string, unknown>>(c: string): Promise<readonly T[]> => (await getRecordStore().list<T>(c)).map((r) => r.data);
async function seedProject(over: Record<string, unknown> = {}): Promise<Project> {
  const p = parseProject({ key: 'p1', name: '春の新商品', status: 'active', ...over }, []);
  await getRecordStore().insert(PROJECTS_COLLECTION, p);
  return p;
}
async function seedTask(over: Record<string, unknown>): Promise<string> {
  const t = parseProjectTask({ key: 't1', project: 'p1', title: '試しに作る', status: 'todo', level: 'normal', ...over }, []);
  return (await getRecordStore().insert(PROJECT_TASKS_COLLECTION, t)).id;
}
async function open(name: string): Promise<void> {
  await waitForElement(() => q(`[data-project-row="${name}"]`), `${name} の行`);
  await click(`[aria-label="「${name}」を開く"]`);
  await waitForElement(() => q('[data-project-detail]'), 'プロジェクトの中身');
}

describe('プロジェクト管理 —— 作る', () => {
  it('ひな形から作ると、日付の付いたタスクが入り、作った物が開く', async () => {
    await mount();
    const template = PROJECT_TEMPLATES[0]!;
    await set('プロジェクトの名前', '教室を開く');
    await set('プロジェクトを始める日', day(1));
    await set('プロジェクトの予算', '300,000');
    await set('タスクのひな形', template.key);
    await click('[data-project-save]');
    await settleUntil(() => all('[data-project-task]').length === template.tasks.length, 'ひな形のタスク');
    expect(text('[data-project-notice]')).toBe(`「教室を開く」を作りました。「${template.label}」のタスク ${template.tasks.length} 件を足しました。要らない物は消し、日付は直してください。`);
    expect((await stored<Project>(PROJECTS_COLLECTION))[0]).toMatchObject({ name: '教室を開く', start: day(1), budget: 300000, status: 'active' });
    expect((await stored<ProjectTask>(PROJECT_TASKS_COLLECTION)).every((t) => t.start >= day(1))).toBe(true);
    expect(text('[data-project-budget]')).toContain('残り ¥300,000');
    expect(all('[data-project-bar]')).toHaveLength(template.tasks.length);
    expect(container.querySelector<HTMLInputElement>('[aria-label="プロジェクトの名前"]')!.value).toBe('');
  });

  it('同じ名前は断り、入力を残す。読めない予算も断る', async () => {
    await seedProject();
    await mount();
    await waitForElement(() => q('[data-project-row]'), '行');
    await set('プロジェクトの名前', '春の新商品');
    await click('[data-project-save]');
    await settleUntil(() => text('[data-project-error="project"]') !== '', '断り');
    expect(text('[data-project-error="project"]')).toBe('「春の新商品」は既にあります（別の名前にしてください）');
    await set('プロジェクトの名前', '秋の新商品');
    await set('プロジェクトの予算', '1億');
    await click('[data-project-save]');
    await settleUntil(() => text('[data-project-error="project"]').startsWith('予算'), '断り');
    expect(await stored(PROJECTS_COLLECTION)).toHaveLength(1);
    expect(container.querySelector<HTMLInputElement>('[aria-label="プロジェクトの名前"]')!.value).toBe('秋の新商品');
  });

  it('直す: 自分の名前のままでも保存できて、同じ行が書き換わる', async () => {
    await seedProject();
    await mount();
    await waitForElement(() => q('[data-project-row]'), '行');
    await click('[aria-label="「春の新商品」を直す"]');
    await set('プロジェクトの状態', 'paused');
    await click('[data-project-save]');
    await settleUntil(() => text('[data-project-notice]') === '「春の新商品」を直しました。', '知らせ');
    const rows = await stored<Project>(PROJECTS_COLLECTION);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'p1', status: 'paused' });
  });

  it('直している間に別の画面で書き換えられたら保存せず、もう一度押すと上書きする', async () => {
    await seedProject();
    await mount();
    await waitForElement(() => q('[data-project-row]'), '行');
    await click('[aria-label="「春の新商品」を直す"]');
    const row = (await getRecordStore().list<Project>(PROJECTS_COLLECTION))[0]!;
    await act(async () => void (await getRecordStore().update<Project>(row.id, { goal: '別の画面の目的' })));
    await set('責任者', 'Aさん');
    await click('[data-project-save]');
    await settleUntil(() => text('[data-project-error="project"]').includes('別の画面で書き換えられています'), '断り');
    expect((await stored<Project>(PROJECTS_COLLECTION))[0]).toMatchObject({ goal: '別の画面の目的', owner: '' });
    await click('[data-project-save]');
    await settleUntil(() => text('[data-project-notice]') !== '', '保存');
    expect((await stored<Project>(PROJECTS_COLLECTION))[0]).toMatchObject({ goal: '', owner: 'Aさん' });
  });
});

describe('プロジェクト管理 —— 全体の様子', () => {
  it('期限を過ぎた・もうすぐのタスクを全プロジェクトから並べ、止めている物は数えない', async () => {
    await seedProject();
    await getRecordStore().insert(PROJECTS_COLLECTION, parseProject({ key: 'p2', name: '止めた仕事', status: 'paused' }, []));
    await seedTask({ key: 'a', title: '過ぎた物', due: day(-3) });
    await seedTask({ key: 'b', title: 'もうすぐの物', due: day(3) });
    await seedTask({ key: 'c', title: '先の物', due: day(30) });
    await seedTask({ key: 'd', title: '止めた物', due: day(-3), project: 'p2' });
    await getRecordStore().insert(PROJECT_ISSUES_COLLECTION, { project: 'p1', title: '動いている方', level: 'low', status: 'open', due: '', action: '' });
    await getRecordStore().insert(PROJECT_ISSUES_COLLECTION, { project: 'p2', title: '止めた方', level: 'low', status: 'open', due: '', action: '' });
    await mount();
    await settleUntil(() => text('[data-projects-upcoming]').includes('過ぎた物'), '一覧');
    expect(text('[data-projects-overview]')).toContain('動いているプロジェクト 1 件・期限を過ぎたタスク 1 件・7 日以内が期限のタスク 1 件・対応中の困りごと 1 件');
    expect(text('[data-projects-upcoming]')).toContain('もうすぐの物');
    expect(text('[data-projects-upcoming]')).not.toContain('先の物');
    expect(text('[data-projects-upcoming]')).not.toContain('止めた物');
    await click('[data-projects-upcoming] button');
    await settleUntil(() => all('[data-project-task]').length > 0, '中身');
    // 開いた中身は、そのプロジェクトの物だけ (止めた仕事の記録が混ざらない)。
    expect(all('[data-project-task]').map((t) => t.getAttribute('data-project-task'))).toEqual(['過ぎた物', 'もうすぐの物', '先の物']);
    await waitForElement(() => q('[data-project-issue]'), '困りごと');
    expect(all('[data-project-issue] strong').map((t) => t.textContent)).toEqual(['動いている方']);
  });
});

describe('プロジェクト管理 —— タスク', () => {
  it('足す → 状態を変える → 進み具合が動く → 消す → 元に戻す (前のタスクのつながりも戻る)', async () => {
    await seedProject();
    await mount();
    await open('春の新商品');
    expect(text('[data-project-detail] [data-project-progress]')).toBe('進み具合: まだタスクがありません');
    await set('タスクの名前', '試しに作る');
    await set('担当', 'Aさん');
    await set('タスクの期限', day(-1));
    await click('[data-project-task-save]');
    await settleUntil(() => all('[data-project-task]').length === 1, '1 件目');
    expect(text('[data-project-task="試しに作る"]')).toContain('期限を過ぎています');
    // 続けて同じ人のタスクを足せるよう、担当だけ残す。
    expect(container.querySelector<HTMLInputElement>('[aria-label="担当"]')!.value).toBe('Aさん');
    const key = (await stored<ProjectTask>(PROJECT_TASKS_COLLECTION))[0]!.key;
    await set('タスクの名前', '売り出す');
    await set('前のタスク', key);
    await click('[data-project-task-save]');
    await settleUntil(() => all('[data-project-task]').length === 2, '2 件目');
    expect(text('[data-project-task="売り出す"] [data-project-task-note]')).toContain('先に「試しに作る」を終える');

    await click('[aria-label="「試しに作る」を消す"]');
    await waitForElement(() => q('[data-undo-bar="project-tasks"]'), '元に戻す');
    expect(q('[data-project-task-note]')).toBeNull();
    await click('[data-undo-bar="project-tasks"] button');
    await settleUntil(() => q('[data-project-task-note]') !== null, 'つながりが戻る');

    await set('「試しに作る」の状態', 'done');
    await settleUntil(() => text('[data-project-detail] [data-project-progress]').includes('進み具合 50%'), '進み具合');
    expect(q('[data-project-task-note]')).toBeNull();
    expect((await stored<ProjectTask>(PROJECT_TASKS_COLLECTION)).find((t) => t.key === key)).toMatchObject({ status: 'done', doneOn: TODAY });
    expect(text('[data-project-task="試しに作る"]')).not.toContain('期限を過ぎています');
    await set('「試しに作る」の状態', 'todo');
    await settleUntilAsync(async () => (await stored<ProjectTask>(PROJECT_TASKS_COLLECTION)).find((t) => t.key === key)?.doneOn === '', '完了した日を消す');
  });

  it('直す: 欄へ入り、同じ行が書き換わる。前のタスクの輪は断る', async () => {
    await seedProject();
    await seedTask({ key: 'a', title: '作る', hours: 3, note: 'メモ' });
    await seedTask({ key: 'b', title: '売る', after: 'a' });
    await mount();
    await open('春の新商品');
    await settleUntil(() => all('[data-project-task]').length === 2, 'タスク');
    await click('[aria-label="「作る」を直す"]');
    expect(container.querySelector<HTMLInputElement>('[aria-label="タスクの見込みの時間"]')!.value).toBe('3');
    await set('前のタスク', 'b');
    await click('[data-project-task-save]');
    await settleUntil(() => text('[data-project-error="task"]') !== '', '断り');
    expect(text('[data-project-error="task"]')).toBe('前のタスクをたどると、このタスクへ戻ってしまいます（別のタスクを選んでください）');
    await set('前のタスク', '');
    await set('タスクの名前', '作り直す');
    await click('[data-project-task-save]');
    await waitForElement(() => q('[data-project-task="作り直す"]'), '直した行');
    const rows = await stored<ProjectTask>(PROJECT_TASKS_COLLECTION);
    expect(rows).toHaveLength(2);
    expect(rows.find((t) => t.key === 'a')).toMatchObject({ title: '作り直す', hours: 3, note: 'メモ' });
  });

  it('並べ方: 状態ごと・担当ごと', async () => {
    await seedProject();
    await seedTask({ key: 'a', title: '作る', assignee: 'Aさん', hours: 2 });
    await seedTask({ key: 'b', title: '売る', status: 'waiting' });
    await mount();
    await open('春の新商品');
    await settleUntil(() => all('[data-project-task]').length === 2, 'タスク');
    expect(all('[data-project-group]').map((g) => g.getAttribute('data-project-group'))).toEqual(['open', 'done']);
    await click('[data-project-grouping="status"]');
    expect(all('[data-project-group]').map((g) => g.querySelector('strong')!.textContent)).toEqual(['未着手（1 件）', '作業中（0 件）', '待ち（1 件）', '完了（0 件）']);
    await click('[data-project-grouping="assignee"]');
    expect(all('[data-project-group]').map((g) => g.querySelector('strong')!.textContent)).toEqual(['Aさん（1 件）', '担当なし（1 件）']);
    expect(all('[data-project-workload]').map((w) => w.textContent)).toEqual(['Aさん残り 1 件見込み 2 時間', '担当なし残り 1 件']);
  });

  it('状態を変える相手が消えていたら、そう断る', async () => {
    await seedProject();
    const id = await seedTask({});
    await mount();
    await open('春の新商品');
    await waitForElement(() => q('[data-project-task]'), 'タスク');
    _resetCollectionSubscribersForTests();
    await getRecordStore().remove(id);
    await set('「試しに作る」の状態', 'done');
    await settleUntil(() => text('[data-project-error="task"]').includes('既に一覧にありません'), '断り');
  });
});

describe('プロジェクト管理 —— お金・困りごと・報告書', () => {
  it('使った額を足すと残りが減り、超えたらそう言う', async () => {
    await seedProject({ budget: 1000 });
    await mount();
    await open('春の新商品');
    await set('何に使ったか', '材料');
    await click('[data-project-cost-add]');
    await settleUntil(() => text('[data-project-error="cost"]') !== '', '断り');
    expect(text('[data-project-error="cost"]')).toBe('金額が未入力です（0 円なら 0 と入力してください）');
    await set('使った金額', '1,500');
    await click('[data-project-cost-add]');
    await settleUntil(() => text('[data-project-budget]').includes('予算を ¥500 超えています'), '超過');
    expect(text('[data-project-row]')).toContain('予算を超えています');
    await click('[aria-label="「材料」の使った額を消す"]');
    await settleUntil(() => text('[data-project-budget]').includes('残り ¥1,000'), '消した');
    await click('[data-undo-bar="project-costs"] button');
    await settleUntil(() => all('[data-project-cost]').length === 1, '戻した');
  });

  it('困りごと: 足す → 解決にする → 対応中に戻す → 消す → 元に戻す', async () => {
    await seedProject();
    await mount();
    await open('春の新商品');
    await set('困りごと', '届く日が決まらない');
    await set('困りごとの重さ', 'high');
    await click('[data-project-issue-add]');
    await waitForElement(() => q('[data-project-issue="open"]'), '困りごと');
    expect(text('[data-project-row]')).toContain('対応中の困りごと 1 件（うち重い物 1 件）');
    await click('[aria-label="「届く日が決まらない」を解決にする"]');
    await waitForElement(() => q('[data-project-issue="closed"]'), '解決');
    await click('[aria-label="「届く日が決まらない」を対応中に戻す"]');
    await waitForElement(() => q('[data-project-issue="open"]'), '対応中');
    await click('[aria-label="困りごと「届く日が決まらない」を消す"]');
    await waitForElement(() => q('[data-undo-bar="project-issues"]'), '元に戻す');
    expect(q('[data-project-issue]')).toBeNull();
    await click('[data-undo-bar="project-issues"] button');
    await waitForElement(() => q('[data-project-issue]'), '戻した');
  });

  it('報告書: 開いている間は画面を隠し、閉じると打ちかけが残っている', async () => {
    await seedProject({ goal: '知ってもらう', budget: 1000 });
    await seedTask({ due: day(-1), milestone: true });
    await getRecordStore().insert(PROJECT_ISSUES_COLLECTION, { project: 'p1', title: '届く日が決まらない', level: 'high', status: 'open', due: '', action: '別の店' });
    await getRecordStore().insert(PROJECT_ISSUES_COLLECTION, { project: 'p1', title: '済んだこと', level: 'low', status: 'closed', due: '', action: '' });
    await mount();
    await open('春の新商品');
    await waitForElement(() => q('[data-project-issue]'), '困りごと');
    await set('タスクの名前', '打ちかけ');
    await click('[data-project-sheet-open]');
    const sheet = q('.bank-sheet')!.textContent!;
    expect(sheet).toContain('春の新商品の報告書');
    expect(sheet).toContain('知ってもらう');
    expect(sheet).toContain('★ 試しに作る');
    expect(sheet).toContain('未着手（期限を過ぎています）');
    expect(sheet).toContain('届く日が決まらない');
    expect(sheet).not.toContain('済んだこと');
    expect(q('[data-project-task-form]')!.closest('[hidden]')).not.toBeNull();
    await click('[data-project-sheet-close]');
    expect(q('.bank-sheet')).toBeNull();
    expect(container.querySelector<HTMLInputElement>('[aria-label="タスクの名前"]')!.value).toBe('打ちかけ');
  });
});

describe('プロジェクト管理 —— 消す', () => {
  it('件数を言って確かめ、やめれば残り、進めれば中身ごと消える (ほかのプロジェクトは残る)', async () => {
    await seedProject();
    await getRecordStore().insert(PROJECTS_COLLECTION, parseProject({ key: 'p2', name: '別の仕事', status: 'active' }, []));
    await seedTask({});
    await seedTask({ key: 'other', title: '別のタスク', project: 'p2' });
    await getRecordStore().insert(PROJECT_COSTS_COLLECTION, { project: 'p1', date: TODAY, item: '材料', amount: 1 });
    await getRecordStore().insert(PROJECT_ISSUES_COLLECTION, { project: 'p1', title: 'x', level: 'low', status: 'open', due: '', action: '' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    await mount();
    await open('春の新商品');
    await click('[aria-label="「春の新商品」を消す"]');
    await settleUntil(() => confirm.mock.calls.length === 1, '確認');
    expect(confirm.mock.calls[0]![0]).toBe('「春の新商品」を消します。タスク 1 件・使った額 1 件・困りごと 1 件も一緒に消え、元に戻せません。よろしいですか？');
    expect(await stored(PROJECTS_COLLECTION)).toHaveLength(2);
    await settleUntil(() => !(q('[aria-label="「春の新商品」を消す"]') as HTMLButtonElement).disabled, 'もう一度押せる');
    await click('[aria-label="「春の新商品」を消す"]');
    await settleUntil(() => text('[data-project-notice]') === '「春の新商品」を消しました。', '消した');
    expect((await stored<Project>(PROJECTS_COLLECTION)).map((p) => p.key)).toEqual(['p2']);
    expect((await stored<ProjectTask>(PROJECT_TASKS_COLLECTION)).map((t) => t.key)).toEqual(['other']);
    expect(await stored(PROJECT_COSTS_COLLECTION)).toEqual([]);
    expect(await stored(PROJECT_ISSUES_COLLECTION)).toEqual([]);
    expect(q('[data-project-detail]')).toBeNull();
    expect(q('[data-projects-orphans]')).toBeNull();
  });

  it('プロジェクトの無い記録は件数を言い、消せる (在るプロジェクトの記録は消さない)', async () => {
    await seedProject();
    await seedTask({});
    await seedTask({ key: 'lost', title: '迷子', project: 'gone' });
    await getRecordStore().insert(PROJECT_COSTS_COLLECTION, { project: 'gone', date: TODAY, item: '材料', amount: 1 });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await mount();
    await waitForElement(() => q('[data-projects-orphans]'), '迷子の案内');
    expect(text('[data-projects-orphans]')).toContain('2 件あります');
    await click('[data-projects-orphans] button');
    await settleUntil(() => text('[data-project-notice]') === 'プロジェクトが見つからない記録 2 件を消しました。', '消した');
    expect((await stored<ProjectTask>(PROJECT_TASKS_COLLECTION)).map((t) => t.key)).toEqual(['t1']);
    expect(await stored(PROJECT_COSTS_COLLECTION)).toEqual([]);
  });

  it('壊れた行が在っても画面は開き、その行を消せる', async () => {
    await getRecordStore().insert(PROJECTS_COLLECTION, { name: 5, due: {}, status: [] });
    await getRecordStore().insert(PROJECT_TASKS_COLLECTION, { title: { a: 1 }, project: 7, progress: 'x' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await mount();
    await waitForElement(() => q('[data-project-row="(名前が読めません)"]'), '壊れた行');
    await click('[aria-label="「(名前が読めません)」を消す"]');
    await settleUntil(() => q('[data-project-row]') === null, '消した');
    expect(await stored(PROJECTS_COLLECTION)).toEqual([]);
  });
});
