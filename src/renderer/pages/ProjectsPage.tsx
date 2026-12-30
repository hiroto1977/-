/**
 * プロジェクト管理 (2026-12-30 · 利用者の依頼「出来る全てプロジェクト管理出来る様にして」)。
 *
 * いくつもの仕事を並べて、進み具合・期限・担当・お金・困りごとを 1 か所で見る画面。上に全体、下に開いているプロジェクトの
 * 中身 (`components/ProjectDetail.tsx`)。計算と読み取りは `data/projects.ts` の純関数で、記録は端末の record store に在り、
 * 送信しない。AI も使わない。
 */
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { Section } from '../components/StatusBar';
import { DueText, PROJECT_FORM, PROJECT_LABEL, PROJECT_NOTE, ProgressLine, ProjectDetail, shownName } from '../components/ProjectDetail';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { fireReported } from '../data/deviceStoreFailure';
import { changedRecordNote, readRecordsNow, unreadableForJudgementNote, vanishedRecordNote } from '../data/readCollectionNow';
import { uuid, type StoredRecord } from '../data/store';
import { MEMBERS_COLLECTION, type Member } from '../data/members';
import { displayField } from '../../shared/apiResponse';
import { localIsoDate } from '../../shared/localDate';
import { PROJECT_TEMPLATES } from '../../shared/projectGuide';
import {
  MAX_PROJECT_PERSON_CHARS,
  PROJECTS_COLLECTION,
  PROJECT_COSTS_COLLECTION,
  PROJECT_ISSUES_COLLECTION,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  PROJECT_TASKS_COLLECTION,
  isLiveProject,
  orphanRows,
  parseProject,
  readProject,
  readProjectCost,
  readProjectIssue,
  readProjectTask,
  summarizeProject,
  tasksFromTemplate,
  upcomingTasks,
  type Project,
  type ProjectCost,
  type ProjectIssue,
  type ProjectStatus,
  type ProjectTask,
} from '../data/projects';

const INPUT: CSSProperties = {
  padding: '6px 8px',
  border: '1px solid var(--control-border)',
  borderRadius: 6,
  background: 'var(--panel)',
  color: 'var(--text)',
  fontSize: 13,
  minHeight: 24,
  maxWidth: '100%',
};

const EMPTY = { name: '', goal: '', owner: '', start: '', due: '', status: 'active' as ProjectStatus, budget: '', template: '' };
type Form = typeof EMPTY;

function toForm(p: Project): Form {
  return { name: p.name, goal: p.goal, owner: p.owner, start: p.start, due: p.due, status: p.status, budget: p.budget === null ? '' : String(p.budget), template: '' };
}

/** 一覧の並び: 動いている物 → 止めている物 → 終えた物。同じ組の中は終える日の近い順 (決めていない物は後ろ)。 */
function rank(p: Project): string {
  return `${isLiveProject(p) ? 0 : p.status === 'paused' ? 1 : 2}${p.due === '' ? '~' : p.due}`;
}

export function ProjectsPage() {
  const today = localIsoDate();
  const projectsCol = useCollection<Project>(PROJECTS_COLLECTION);
  const tasksCol = useCollection<ProjectTask>(PROJECT_TASKS_COLLECTION);
  const costsCol = useCollection<ProjectCost>(PROJECT_COSTS_COLLECTION);
  const issuesCol = useCollection<ProjectIssue>(PROJECT_ISSUES_COLLECTION);
  const membersCol = useCollection<Member>(MEMBERS_COLLECTION);

  const rows = useMemo(
    () => projectsCol.records.map((r) => ({ id: r.id, base: r.data, project: readProject(r.data) })).sort((a, b) => rank(a.project).localeCompare(rank(b.project))),
    [projectsCol.records],
  );
  const projects = useMemo(() => rows.map((r) => r.project), [rows]);
  const tasks = useMemo(() => tasksCol.records.map((r) => readProjectTask(r.data)), [tasksCol.records]);
  const costs = useMemo(() => costsCol.records.map((r) => readProjectCost(r.data)), [costsCol.records]);
  const issues = useMemo(() => issuesCol.records.map((r) => readProjectIssue(r.data)), [issuesCol.records]);
  const summaries = useMemo(
    () =>
      new Map(
        rows.map(({ id, project: p }) => [
          id,
          summarizeProject(p, tasks.filter((t) => t.project === p.key), costs.filter((c) => c.project === p.key), issues.filter((i) => i.project === p.key), today),
        ]),
      ),
    [rows, tasks, costs, issues, today],
  );
  const upcoming = useMemo(() => upcomingTasks(projects, tasks, today), [projects, tasks, today]);
  const people = useMemo(
    () => [...new Set([...membersCol.records.map((r) => displayField(r.data.name, MAX_PROJECT_PERSON_CHARS)), ...tasks.map((t) => displayField(t.assignee, MAX_PROJECT_PERSON_CHARS))])].filter((n) => n !== ''),
    [membersCol.records, tasks],
  );
  const loading = projectsCol.loading || tasksCol.loading || costsCol.loading || issuesCol.loading;
  // 親のプロジェクトが無い記録 (復元や別の画面の削除で残った物)。どの一覧にも出ないので、ここで消せるようにする。
  const orphans = loading ? 0 : orphanRows(projects, tasksCol.records).length + orphanRows(projects, costsCol.records).length + orphanRows(projects, issuesCol.records).length;

  const [form, setForm] = useState<Form>(EMPTY);
  const [editing, setEditing] = useState<{ readonly id: string; readonly key: string; readonly base: Project } | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const submit = useSubmitGuard();
  const formRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const opened = rows.find((r) => r.project.key === openKey)?.project;
  const live = projects.filter(isLiveProject).length;
  const overAll = upcoming.filter((u) => u.state === 'over').length;
  const liveKeys = new Set(projects.filter(isLiveProject).map((p) => p.key));
  const openIssues = issues.filter((i) => i.status === 'open' && liveKeys.has(i.project)).length;

  function openProject(key: string) {
    setOpenKey(key);
    detailRef.current?.scrollIntoView?.({ block: 'start' });
  }

  async function onSave() {
    setNotice(undefined);
    const now = await readRecordsNow<Project>(PROJECTS_COLLECTION);
    if (now === null) {
      setError(unreadableForJudgementNote('プロジェクト', '同じ名前のプロジェクトが在るか'));
      return;
    }
    let parsed: Project;
    try {
      parsed = parseProject({ ...form, key: editing === null ? uuid() : editing.key }, now.filter((r) => r.id !== editing?.id).map((r) => readProject(r.data).name));
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
      return;
    }
    setError(undefined);
    if (editing !== null) {
      const r = await projectsCol.editIfUnchanged(editing.id, editing.base, parsed);
      if (r.status === 'changed') {
        setEditing({ ...editing, base: r.current.data });
        setError(changedRecordNote('直していたプロジェクト', '入力は残してあります。このまま上書きするなら、もう一度「直した内容を保存」を押してください。'));
        return;
      }
      setEditing(null);
      if (r.status === 'vanished') {
        setError(vanishedRecordNote('直していたプロジェクト', '入力は残してあります。新しいプロジェクトとして入れるなら「プロジェクトを作る」を押してください。'));
        return;
      }
      setNotice(`「${parsed.name}」を直しました。`);
    } else {
      await projectsCol.add(parsed);
      const template = PROJECT_TEMPLATES.find((t) => t.key === form.template);
      // くり返すタスクは日付からくり返すので、始める日を決めていなければ今日から数える。
      const fromToday = parsed.start === '' && template?.tasks.some((t) => t.repeat !== undefined) === true;
      if (template !== undefined) await tasksCol.addMany(tasksFromTemplate(template, parsed.key, fromToday ? today : parsed.start, uuid));
      setNotice(`「${parsed.name}」を作りました。${template === undefined ? '下でタスクを足せます。' : `「${template.label}」のタスク ${template.tasks.length} 件を足しました。${fromToday ? '日付は今日から数えています。' : ''}要らない物は消し、日付は直してください。`}`);
      setOpenKey(parsed.key);
    }
    setForm(EMPTY);
  }

  /** プロジェクトと中身を消す。中身を先に消す (途中で止まっても、親の無い記録が残らない)。 */
  async function onRemove(id: string, project: Project) {
    const [t, c, i] = await Promise.all([
      readRecordsNow<ProjectTask>(PROJECT_TASKS_COLLECTION),
      readRecordsNow<ProjectCost>(PROJECT_COSTS_COLLECTION),
      readRecordsNow<ProjectIssue>(PROJECT_ISSUES_COLLECTION),
    ]);
    if (t === null || c === null || i === null) {
      setError(unreadableForJudgementNote('プロジェクトの中身', '何件が一緒に消えるか'));
      return;
    }
    const mine = (r: StoredRecord<Record<string, unknown>>): boolean => r.data.project === project.key;
    const [mt, mc, mi] = [t.filter(mine), c.filter(mine), i.filter(mine)];
    const ok = window.confirm(`「${shownName(project.name)}」を消します。タスク ${mt.length} 件・使った額 ${mc.length} 件・困りごと ${mi.length} 件も一緒に消え、元に戻せません。よろしいですか？`);
    if (!ok) return;
    for (const r of mt) await tasksCol.remove(r.id);
    for (const r of mc) await costsCol.remove(r.id);
    for (const r of mi) await issuesCol.remove(r.id);
    await projectsCol.remove(id);
    setError(undefined);
    setNotice(`「${shownName(project.name)}」を消しました。`);
    if (editing?.id === id) {
      setEditing(null);
      setForm(EMPTY);
    }
  }

  /** 親の無い記録を消す。どれに親が無いかは、購読の写しではなく保管層の今で決める (元に戻せないので)。 */
  async function onRemoveOrphans() {
    const [p, t, c, i] = await Promise.all([
      readRecordsNow<Project>(PROJECTS_COLLECTION),
      readRecordsNow<ProjectTask>(PROJECT_TASKS_COLLECTION),
      readRecordsNow<ProjectCost>(PROJECT_COSTS_COLLECTION),
      readRecordsNow<ProjectIssue>(PROJECT_ISSUES_COLLECTION),
    ]);
    if (p === null || t === null || c === null || i === null) {
      setError(unreadableForJudgementNote('プロジェクトの記録', 'どの記録にプロジェクトが無いか'));
      return;
    }
    const now = p.map((r) => readProject(r.data));
    const [lt, lc, li] = [orphanRows(now, t), orphanRows(now, c), orphanRows(now, i)];
    const count = lt.length + lc.length + li.length;
    if (!window.confirm(`プロジェクトが見つからない記録 ${count} 件を消します。元に戻せません。よろしいですか？`)) return;
    for (const r of lt) await tasksCol.remove(r.id);
    for (const r of lc) await costsCol.remove(r.id);
    for (const r of li) await issuesCol.remove(r.id);
    setError(undefined);
    setNotice(`プロジェクトが見つからない記録 ${count} 件を消しました。`);
  }

  return (
    <div>
      <p style={{ ...PROJECT_NOTE, fontSize: 13 }}>
        いくつもの仕事を並べて、タスク・期限・担当・進み具合・お金・困りごとを 1 か所で見る画面です。記録はこの端末の中にだけ残し、送信しません。担当には本名を書かなくてもかまいません（「Aさん」など）。
      </p>
      <Section title="全体の様子">
        <p data-projects-overview style={{ fontSize: 14, lineHeight: 1.8, margin: '0 0 8px' }}>
          動いているプロジェクト <strong>{live}</strong> 件・期限を過ぎたタスク <strong style={overAll > 0 ? { color: 'var(--danger)' } : undefined}>{overAll}</strong> 件・7 日以内が期限のタスク{' '}
          <strong>{upcoming.length - overAll}</strong> 件・対応中の困りごと <strong>{openIssues}</strong> 件
        </p>
        {upcoming.length > 0 && (
          <div data-projects-upcoming>
            {upcoming.slice(0, 10).map((u, n) => (
              <div key={`${u.task.key}-${n}`} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '4px 0', fontSize: 13, overflowWrap: 'anywhere' }}>
                <DueText due={u.task.due} today={today} done={false} />
                <strong>{shownName(u.task.title)}</strong>
                <button type="button" className="ghost" aria-label={`「${shownName(u.project.name)}」を開く (${shownName(u.task.title)})`} onClick={() => openProject(u.project.key)}>
                  {shownName(u.project.name)} を開く
                </button>
              </div>
            ))}
            {upcoming.length > 10 && <p style={PROJECT_NOTE}>ほか {upcoming.length - 10} 件は、それぞれのプロジェクトを開くと見られます。</p>}
          </div>
        )}
      </Section>
      <Section title="プロジェクトの一覧" count={rows.length}>
        {loading ? (
          <p style={PROJECT_NOTE}>読み込み中…</p>
        ) : (
          rows.length === 0 && (
            <p data-projects-empty style={PROJECT_NOTE}>
              まだプロジェクトがありません。下の「プロジェクトを作る」から始めてください。
            </p>
          )
        )}
        {rows.map(({ id, base, project: p }) => {
          const s = summaries.get(id);
          const name = shownName(p.name);
          return (
            <div key={id} data-project-row={name} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)', fontSize: 13 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', overflowWrap: 'anywhere' }}>
                <strong>{name}</strong>
                <span>{PROJECT_STATUS_LABELS[p.status]}</span>
                <DueText due={p.due} today={today} done={!isLiveProject(p)} />
                <button type="button" className="soft" aria-label={`「${name}」を開く`} aria-pressed={openKey === p.key} onClick={() => openProject(p.key)}>
                  開く
                </button>
                <button
                  type="button"
                  className="ghost"
                  aria-label={`「${name}」を直す`}
                  onClick={() => {
                    setForm(toForm(p));
                    setEditing({ id, key: p.key, base });
                    setError(undefined);
                    setNotice(undefined);
                    formRef.current?.scrollIntoView?.({ block: 'start' });
                  }}
                >
                  直す
                </button>
                <button type="button" className="ghost" aria-label={`「${name}」を消す`} disabled={submit.busy} onClick={() => fireReported(submit.run(() => onRemove(id, p)))}>
                  ×
                </button>
              </div>
              {s !== undefined && (
                <>
                  <ProgressLine summary={s} />
                  <div style={{ fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {isLiveProject(p) && s.over > 0 && <span style={{ color: 'var(--danger)' }}>期限を過ぎたタスク {s.over} 件</span>}
                    {s.budgetLeft !== null && s.budgetLeft < 0 && <span style={{ color: 'var(--danger)' }}>予算を超えています</span>}
                    {s.openIssues > 0 && <span style={{ color: 'var(--warning)' }}>対応中の困りごと {s.openIssues} 件{s.highIssues > 0 ? `（うち重い物 ${s.highIssues} 件）` : ''}</span>}
                  </div>
                </>
              )}
            </div>
          );
        })}
        {orphans > 0 && (
          <p data-projects-orphans style={{ ...PROJECT_NOTE, marginTop: 8 }}>
            プロジェクトが見つからない記録が {orphans} 件あります（どの一覧にも出ません）。{' '}
            <button type="button" disabled={submit.busy} onClick={() => fireReported(submit.run(onRemoveOrphans))}>
              見つからない記録を消す
            </button>
          </p>
        )}
      </Section>
      <Section title={editing === null ? 'プロジェクトを作る' : 'プロジェクトを直す'}>
        <div ref={formRef} data-project-form>
          <div style={PROJECT_FORM}>
            <label style={{ ...PROJECT_LABEL, flex: '1 1 200px' }}>
              プロジェクトの名前
              <input style={INPUT} aria-label="プロジェクトの名前" placeholder="例: 春の新商品" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label style={PROJECT_LABEL}>
              始める日 (任意)
              <input style={INPUT} type="date" aria-label="プロジェクトを始める日" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
            </label>
            <label style={PROJECT_LABEL}>
              終える日 (任意)
              <input style={INPUT} type="date" aria-label="プロジェクトを終える日" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} />
            </label>
            <label style={PROJECT_LABEL}>
              状態
              <select style={INPUT} aria-label="プロジェクトの状態" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ProjectStatus })}>
                {PROJECT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {PROJECT_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <label style={PROJECT_LABEL}>
              責任者 (任意)
              <input style={INPUT} aria-label="責任者" placeholder="例: Aさん" value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} />
            </label>
            <label style={PROJECT_LABEL}>
              予算 (円・任意)
              <input style={{ ...INPUT, width: 120 }} aria-label="プロジェクトの予算" inputMode="decimal" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} />
            </label>
            <label style={{ ...PROJECT_LABEL, flex: '1 1 200px' }}>
              目的 (任意)
              <input style={INPUT} aria-label="プロジェクトの目的" placeholder="例: 新しいお客様に知ってもらう" value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} />
            </label>
            {editing === null && (
              <label style={PROJECT_LABEL}>
                タスクのひな形
                <select style={INPUT} aria-label="タスクのひな形" value={form.template} onChange={(e) => setForm({ ...form, template: e.target.value })}>
                  <option value="">使わない</option>
                  {PROJECT_TEMPLATES.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}（{t.tasks.length} 件）
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {editing === null && <p style={PROJECT_NOTE}>ひな形を選ぶと、タスクの例が入ります。始める日を決めておくと日付も付きます（日数は例です）。くり返すタスクのひな形は、始める日を決めなければ今日から数えます。何が要るかは仕事によって違うので、足した後に直してください。</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="primary" data-project-save disabled={submit.busy} onClick={() => fireReported(submit.run(onSave))}>
              {editing === null ? 'プロジェクトを作る' : '直した内容を保存'}
            </button>
            {editing !== null && (
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  setForm(EMPTY);
                  setError(undefined);
                }}
              >
                直すのをやめる
              </button>
            )}
          </div>
          {error !== undefined && (
            <p role="alert" data-project-error="project" style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>
              {error}
            </p>
          )}
          {notice !== undefined && (
            <p role="status" data-project-notice style={{ color: 'var(--success)', fontSize: 12, marginTop: 8, overflowWrap: 'anywhere' }}>
              {notice}
            </p>
          )}
        </div>
      </Section>
      <div ref={detailRef}>{opened !== undefined && <ProjectDetail key={opened.key} project={opened} today={today} people={people} />}</div>
    </div>
  );
}
