/**
 * プロジェクト 1 つの中身 —— タスク・日程の表・担当ごとの残り・お金・困りごと・報告書 (2026-12-30)。
 *
 * 計算と読み取りは `data/projects.ts` の純関数で、ここは入力と描画だけ。記録は端末の record store に在り、送信しない。
 * プロジェクトを開いている間だけ載るので、別のプロジェクトを開くと打ちかけの欄は空から始まる (呼ぶ側が `key` で分ける)。
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Section } from './StatusBar';
import { RowWindowMore } from './RowWindowMore';
import { YearPick } from './YearPick';
import { UndoBar } from './UndoBar';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { useRowWindow } from '../data/useRowWindow';
import { useYearWindow } from '../data/useYearWindow';
import { fireReported } from '../data/deviceStoreFailure';
import { changedRecordNote, readRecordsNow, unreadableForJudgementNote, vanishedRecordNote } from '../data/readCollectionNow';
import { uuid } from '../data/store';
import { printDocument } from '../data/printDocument';
import { displayField } from '../../shared/apiResponse';
import { jpy } from '../../shared/formatters';
import { localIsoDate } from '../../shared/localDate';
import { TASK_REPEATS, type TaskRepeat } from '../../shared/projectGuide';
import {
  ISSUE_STATUS_LABELS,
  MAX_PROJECT_NAME_CHARS,
  MAX_PROJECT_NOTE_CHARS,
  MAX_PROJECT_PERSON_CHARS,
  PROJECT_COSTS_COLLECTION,
  PROJECT_ISSUES_COLLECTION,
  PROJECT_LEVELS,
  PROJECT_LEVEL_LABELS,
  PROJECT_STATUS_LABELS,
  PROJECT_TASKS_COLLECTION,
  TASK_GROUPINGS,
  TASK_GROUPING_LABELS,
  TASK_REPEAT_LABELS,
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  buildTimeline,
  datesFromCurrent,
  doneOnFor,
  dueState,
  finishRound,
  groupTasks,
  monthEndOffered,
  parseProjectCost,
  parseProjectIssue,
  parseProjectTask,
  progressText,
  readProjectCost,
  readProjectIssue,
  readProjectTask,
  repeatText,
  roundText,
  summarizeProject,
  taskNotes,
  taskPercent,
  usualDayAfterDue,
  usualDaysAfterMonthEnd,
  workloads,
  type DueState,
  type Project,
  type ProjectCost,
  type ProjectIssue,
  type ProjectSummary,
  type ProjectTask,
  type TaskGrouping,
  type TaskStatus,
} from '../data/projects';

/** 一覧を絞る年を読む日付 (`useYearWindow` へ渡す)。 */
const dateOfCost = (r: { readonly cost: { readonly date: string } }): unknown => r.cost.date;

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
export const PROJECT_LABEL: CSSProperties = { fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 };
export const PROJECT_FORM: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end', margin: '8px 0' };
export const PROJECT_NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
const ROW: CSSProperties = { padding: '8px 0', borderBottom: '1px solid var(--border)', fontSize: 13 };
const LINE: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', overflowWrap: 'anywhere' };
const SMALL: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', marginTop: 4, overflowWrap: 'anywhere' };

/** 名前・題名の出し方 (読めない行も一覧から消せるように、行は残す)。 */
export const shownName = (v: string): string => displayField(v, MAX_PROJECT_NAME_CHARS) || '(名前が読めません)';
const person = (v: string): string => displayField(v, MAX_PROJECT_PERSON_CHARS);

const DUE_COLOR: Readonly<Record<DueState, string>> = {
  over: 'var(--danger)',
  today: 'var(--warning)',
  soon: 'var(--warning)',
  later: 'var(--text-mute)',
  none: 'var(--text-mute)',
};
const DUE_WORD: Readonly<Record<DueState, string>> = { over: '期限を過ぎています', today: '今日まで', soon: 'もうすぐ', later: '', none: '' };

/** 期限の 1 行 (`終わった物` は色を付けない)。 */
export function DueText({ due, today, done }: { due: string; today: string; done: boolean }) {
  if (due === '') return <span style={{ color: 'var(--text-mute)' }}>期限なし</span>;
  const state = done ? 'later' : dueState(due, today);
  return (
    <span data-due-state={state} style={{ color: DUE_COLOR[state] }}>
      {due} まで{DUE_WORD[state] === '' ? '' : `（${DUE_WORD[state]}）`}
    </span>
  );
}

/** 進み具合の棒と、日程の何 % まで過ぎたか。 */
export function ProgressLine({ summary }: { summary: ProjectSummary }) {
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ height: 8, borderRadius: 4, background: 'var(--border)', overflow: 'hidden' }} aria-hidden="true">
        <div style={{ width: `${summary.percent ?? 0}%`, height: '100%', background: 'var(--accent-strong)' }} />
      </div>
      <div style={SMALL} data-project-progress>
        進み具合: {progressText(summary)}
        {summary.schedulePercent === null ? '' : `・日程は ${summary.schedulePercent}% まで過ぎました`}
      </div>
    </div>
  );
}

const EMPTY_TASK = {
  title: '', assignee: '', start: '', due: '', status: 'todo' as TaskStatus, progress: '', level: 'normal', milestone: false, after: '', hours: '', note: '',
  // 「何日」は、欄の期限・始める日と組で持つ (日付を直せば、保存のときに合わせ直す)。
  repeat: '' as TaskRepeat, repeatDay: null as number | null, repeatStartDay: null as number | null,
};
type TaskForm = typeof EMPTY_TASK;

function taskToForm(t: ProjectTask): TaskForm {
  return {
    title: t.title, assignee: t.assignee, start: t.start, due: t.due, status: t.status, level: t.level, milestone: t.milestone, after: t.after, note: t.note,
    progress: t.progress === null ? '' : String(t.progress),
    hours: t.hours === null ? '' : String(t.hours),
    repeat: t.repeat, repeatDay: t.repeatDay, repeatStartDay: t.repeatStartDay,
  };
}

function Alert({ text, mark }: { text: string | undefined; mark: string }) {
  if (text === undefined) return null;
  return (
    <p role="alert" data-project-error={mark} style={{ color: 'var(--danger)', fontSize: 12, margin: '4px 0 8px' }}>
      {text}
    </p>
  );
}

function reason(e: unknown): string {
  return e instanceof Error ? e.message : '入力エラー';
}

/**
 * くり返すタスクを 1 回終えた知らせ。「元に戻す」は、その保存の前の姿へ戻す (欄で一緒に直した名前や日付も戻る)。
 * 新しく足したタスクには出さない (戻す先が無い —— 要らなければ消す)。
 */
interface RoundNotice {
  readonly line: string;
  readonly undo?: { readonly id: string; readonly after: ProjectTask; readonly before: ProjectTask };
}

/** タスク。`people` は担当の候補 (名簿と、これまでに書いた担当)。 */
function TaskSection({ project, today, people }: { project: Project; today: string; people: readonly string[] }) {
  const col = useCollection<ProjectTask>(PROJECT_TASKS_COLLECTION);
  const rows = useMemo(
    () => [...col.records].sort((a, b) => a.createdAt - b.createdAt).map((r) => ({ id: r.id, base: r.data, task: readProjectTask(r.data) })).filter((r) => r.task.project === project.key),
    [col.records, project.key],
  );
  const tasks = useMemo(() => rows.map((r) => r.task), [rows]);
  const [grouping, setGrouping] = useState<TaskGrouping>('due');
  const groups = useMemo(() => groupTasks(rows, grouping), [rows, grouping]);
  const [form, setForm] = useState<TaskForm>(EMPTY_TASK);
  const [editing, setEditing] = useState<{ readonly id: string; readonly key: string; readonly base: ProjectTask } | null>(null);
  const [error, setError] = useState<string>();
  const [undo, setUndo] = useState<ProjectTask | null>(null);
  const [round, setRound] = useState<RoundNotice | null>(null);
  const submit = useSubmitGuard();
  const formRef = useRef<HTMLDivElement>(null);
  const roundRef = useRef<HTMLDivElement>(null);
  // 終えた行は期限の順で下へ動く。何が起きたかの知らせが見える所まで動かす (見えていれば動かない)。
  useEffect(() => {
    if (round !== null) roundRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [round]);

  async function onSave() {
    setUndo(null);
    setRound(null);
    // 件数の天井と「前のタスク」の輪は、購読の写しではなく保管層の今で決める。
    const now = await readRecordsNow<ProjectTask>(PROJECT_TASKS_COLLECTION);
    if (now === null) {
      setError(unreadableForJudgementNote('タスク', '前のタスクとのつながり'));
      return;
    }
    // 欄に無い値 (終えた回数・前の回を終えた日・進めた先の期限) は、欄を開いた時の写しではなく、いま比べる行から読む ——
    // 欄を開いている間にその行の回を終えていても、古い回数と日で上書きしない。
    const base = editing === null ? null : readProjectTask(editing.base);
    // 今日は、押した時に読む (画面を開いたまま日をまたいでも、次の期限を前の日から数えない)。
    const day = localIsoDate();
    let parsed: ProjectTask;
    try {
      parsed = parseProjectTask(
        {
          ...form,
          key: editing === null ? uuid() : editing.key,
          project: project.key,
          // 完了にした日は、いま完了にしたなら今日。完了していたタスクを直すだけなら、その日を残す。
          doneOn: form.status === 'done' && (base === null || base.status !== 'done' || base.doneOn === '') ? day : (base?.doneOn ?? ''),
          rounds: base?.rounds ?? 0,
          rolledTo: base?.rolledTo ?? '',
        },
        now.map((r) => readProjectTask(r.data)).filter((t) => t.project === project.key),
      );
    } catch (e) {
      setError(reason(e));
      return;
    }
    setError(undefined);
    const next = parsed.status === 'done' ? finishRound(parsed, day) : null;
    const entry = next?.task ?? parsed;
    let back: RoundNotice['undo'];
    if (editing !== null && base !== null) {
      const r = await col.editIfUnchanged(editing.id, editing.base, entry);
      if (r.status === 'changed') {
        setEditing({ ...editing, base: r.current.data });
        // 欄で触っていない日付は、今の行へ合わせる (終えたばかりの回の期限へ、上書きで戻さない)。
        setForm(datesFromCurrent(form, base, readProjectTask(r.current.data)));
        setError(changedRecordNote('直していたタスク', '入力は残してあります。このまま上書きするなら、もう一度「直した内容を保存」を押してください。'));
        return;
      }
      setEditing(null);
      if (r.status === 'vanished') {
        setError(vanishedRecordNote('直していたタスク', '入力は残してあります。新しいタスクとして入れるなら「タスクを足す」を押してください。'));
        return;
      }
      back = { id: editing.id, after: r.record.data, before: base };
    } else {
      await col.add(entry);
    }
    if (next !== null) setRound({ line: `「${shownName(parsed.title)}」${roundText(parsed, next)}`, undo: back });
    setForm({ ...EMPTY_TASK, assignee: form.assignee });
  }

  async function onStatus(id: string, base: ProjectTask, task: ProjectTask, status: TaskStatus) {
    setRound(null);
    // 今日は、選んだ時に読む (画面を開いたまま日をまたいでも、次の期限を前の日から数えない)。
    const day = localIsoDate();
    const next = status === 'done' ? finishRound(task, day) : null;
    if (next === null) {
      const ok = await col.edit(id, { status, doneOn: doneOnFor(task, status, day) });
      setError(ok ? undefined : vanishedRecordNote('状態を変えようとしたタスク', '一覧を確かめてください。'));
      return;
    }
    // 次の期限は、見えていた期限から数えた物。別の画面で直されていたら書かない。
    const r = await col.editIfUnchanged(id, base, next.task);
    if (r.status !== 'saved') {
      setError(r.status === 'vanished' ? vanishedRecordNote('状態を変えようとしたタスク', '一覧を確かめてください。') : changedRecordNote('完了にしようとしたタスク', '一覧の今の期限を確かめて、もう一度選んでください。'));
      return;
    }
    setError(undefined);
    setRound({ line: `「${shownName(task.title)}」${roundText(task, next)}`, undo: { id, after: r.record.data, before: task } });
  }

  async function onUndoRound({ id, after, before }: NonNullable<RoundNotice['undo']>) {
    const r = await col.editIfUnchanged(id, after, before);
    setRound(null);
    if (r.status !== 'saved') setError(r.status === 'vanished' ? vanishedRecordNote('戻そうとしたタスク', '一覧を確かめてください。') : changedRecordNote('戻そうとしたタスク', '一覧の今の内容を確かめてください。'));
  }

  async function onRemove(id: string, base: ProjectTask) {
    setError(undefined);
    setRound(null);
    await col.remove(id);
    setUndo(base);
    if (editing?.id === id) {
      setEditing(null);
      setForm(EMPTY_TASK);
    }
  }

  async function onUndo(base: ProjectTask) {
    await col.add(base);
    setUndo(null);
  }

  return (
    <Section title="タスク" count={rows.length}>
      <div ref={formRef} data-project-task-form>
        <div style={PROJECT_FORM}>
          <label style={{ ...PROJECT_LABEL, flex: '1 1 200px' }}>
            タスクの名前
            <input style={INPUT} aria-label="タスクの名前" placeholder="例: 会場を予約する" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label style={PROJECT_LABEL}>
            担当 (任意)
            <input style={INPUT} aria-label="担当" list="project-people" placeholder="例: Aさん" value={form.assignee} onChange={(e) => setForm({ ...form, assignee: e.target.value })} />
          </label>
          <label style={PROJECT_LABEL}>
            期限 {form.repeat === '' ? '(任意)' : '(くり返すときは要ります)'}
            <input style={INPUT} type="date" aria-label="タスクの期限" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value, repeatDay: usualDayAfterDue(form.repeat, e.target.value, form.repeatDay) })} />
          </label>
        </div>
        <datalist id="project-people">
          {people.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
        <details data-project-task-more open={editing !== null}>
          <summary style={{ fontSize: 12, color: 'var(--text-mute)', minHeight: 24 }}>くわしく決める (くり返し・始める日・優先度・前のタスク・進み具合など)</summary>
          <div style={PROJECT_FORM}>
            <label style={PROJECT_LABEL}>
              くり返し
              <select style={INPUT} aria-label="タスクのくり返し" value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value as TaskRepeat })}>
                {TASK_REPEATS.map((s) => (
                  <option key={s} value={s}>
                    {TASK_REPEAT_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <label style={PROJECT_LABEL}>
              始める日
              <input style={INPUT} type="date" aria-label="タスクを始める日" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value, repeatStartDay: null })} />
            </label>
            <label style={PROJECT_LABEL}>
              状態
              <select style={INPUT} aria-label="タスクの状態" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as TaskStatus })}>
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {TASK_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <label style={PROJECT_LABEL}>
              優先度
              <select style={INPUT} aria-label="タスクの優先度" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}>
                {PROJECT_LEVELS.map((s) => (
                  <option key={s} value={s}>
                    {PROJECT_LEVEL_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <label style={PROJECT_LABEL}>
              前のタスク
              <select style={INPUT} aria-label="前のタスク" value={form.after} onChange={(e) => setForm({ ...form, after: e.target.value })}>
                <option value="">なし</option>
                {tasks
                  .filter((t) => t.key !== '' && t.key !== editing?.key)
                  .map((t) => (
                    <option key={t.key} value={t.key}>
                      {shownName(t.title)}
                    </option>
                  ))}
              </select>
            </label>
            <label style={PROJECT_LABEL}>
              進み具合 (%)
              <input style={{ ...INPUT, width: 80 }} aria-label="タスクの進み具合" inputMode="decimal" placeholder="0〜100" value={form.progress} onChange={(e) => setForm({ ...form, progress: e.target.value })} />
            </label>
            <label style={PROJECT_LABEL}>
              見込みの時間
              <input style={{ ...INPUT, width: 80 }} aria-label="タスクの見込みの時間" inputMode="decimal" placeholder="例: 3" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
            </label>
            <label style={{ ...PROJECT_LABEL, flex: '1 1 200px' }}>
              メモ
              <input style={INPUT} aria-label="タスクのメモ" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 24, fontSize: 13 }}>
              <input type="checkbox" checked={form.milestone} onChange={(e) => setForm({ ...form, milestone: e.target.checked })} />
              節目 (大事な日) にする
            </label>
            {monthEndOffered(form.repeat, form.due) && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 24, fontSize: 13 }}>
                <input type="checkbox" aria-label="毎回、月の終わりを期限にする" checked={form.repeatDay === 31} onChange={(e) => setForm({ ...form, ...usualDaysAfterMonthEnd(form, e.target.checked, editing === null ? null : readProjectTask(editing.base)) })} />
                毎回、月の終わりを期限にする
              </label>
            )}
          </div>
          {form.repeat !== '' && (
            <p data-project-repeat-help style={PROJECT_NOTE}>
              完了にすると、期限が次の回へ進み、状態は「未着手」へ戻ります。くり返しをやめるときは「くり返さない」にして保存します（その回はふつうのタスクとして残り、これまでの回数の記録は消えます）。
              {form.repeat === 'monfri' && '「月〜金」は、土曜日と日曜日だけを飛ばします（祝日もやります）。'}
              {form.repeat === 'workdays' &&
                '土曜日・日曜日・祝日・年末年始（12月29日〜1月3日）を飛ばします。春分の日・秋分の日は国が前の年に決めるので、飛ばしません。その日が期限になったら、期限を手で直してください。'}
            </p>
          )}
        </details>
        <div style={{ ...LINE, margin: '8px 0' }}>
          <button type="button" className="primary" data-project-task-save disabled={submit.busy} onClick={() => fireReported(submit.run(onSave))}>
            {editing === null ? 'タスクを足す' : '直した内容を保存'}
          </button>
          {editing !== null && (
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setForm(EMPTY_TASK);
                setError(undefined);
              }}
            >
              直すのをやめる
            </button>
          )}
        </div>
        <Alert text={error} mark="task" />
      </div>
      {undo !== null && <UndoBar mark="project-tasks" line={shownName(readProjectTask(undo).title)} busy={submit.busy} onUndo={() => fireReported(submit.run(() => onUndo(undo)))} />}
      {round !== null && (
        <div ref={roundRef}>
          <UndoBar mark="project-rounds" lead="" line={round.line} busy={submit.busy} onUndo={round.undo && (() => fireReported(submit.run(() => onUndoRound(round.undo!))))} />
        </div>
      )}
      <div role="group" aria-label="タスクの並べ方" style={{ ...LINE, margin: '8px 0' }}>
        {TASK_GROUPINGS.map((g) => (
          <button key={g} type="button" className={grouping === g ? 'soft' : 'ghost'} aria-pressed={grouping === g} data-project-grouping={g} onClick={() => setGrouping(g)}>
            {TASK_GROUPING_LABELS[g]}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p style={PROJECT_NOTE} data-project-no-tasks>
          まだタスクがありません。上の欄に名前を入れて「タスクを足す」を押してください。
        </p>
      ) : (
        groups.map((g) => (
          <div key={g.key} data-project-group={g.key} style={{ marginTop: 12 }}>
            <strong style={{ fontSize: 12 }}>
              {displayField(g.label, MAX_PROJECT_PERSON_CHARS)}（{g.rows.length} 件）
            </strong>
            {g.rows.map(({ id, base, task: t }) => {
              const notes = taskNotes(t, project, tasks);
              const name = shownName(t.title);
              return (
                <div key={id} data-project-task={name} style={ROW}>
                  <div style={LINE}>
                    <select
                      style={INPUT}
                      aria-label={`「${name}」の状態`}
                      value={t.status}
                      disabled={submit.busy}
                      onChange={(e) => {
                        const next = e.target.value as TaskStatus;
                        fireReported(submit.run(() => onStatus(id, base, t, next)));
                      }}
                    >
                      {TASK_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {TASK_STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                    <strong style={t.status === 'done' ? { textDecoration: 'line-through' } : undefined}>
                      {t.milestone ? '★ ' : ''}
                      {name}
                    </strong>
                    <button
                      type="button"
                      className="ghost"
                      aria-label={`「${name}」を直す`}
                      onClick={() => {
                        setForm(taskToForm(t));
                        setEditing({ id, key: t.key, base });
                        setError(undefined);
                        setUndo(null);
                        setRound(null);
                        formRef.current?.scrollIntoView?.({ block: 'start' });
                      }}
                    >
                      直す
                    </button>
                    <button type="button" className="ghost" aria-label={`「${name}」を消す`} disabled={submit.busy} onClick={() => fireReported(submit.run(() => onRemove(id, base)))}>
                      ×
                    </button>
                  </div>
                  <div style={{ ...LINE, fontSize: 12, marginTop: 4 }}>
                    <DueText due={t.due} today={today} done={t.status === 'done'} />
                    {t.repeat !== '' && <span data-project-repeat>{repeatText(t)}</span>}
                    {t.assignee !== '' && <span>担当: {person(t.assignee)}</span>}
                    {t.level !== 'normal' && <span>優先度: {PROJECT_LEVEL_LABELS[t.level]}</span>}
                    {(t.status === 'doing' || t.status === 'waiting') && <span>{taskPercent(t)}%</span>}
                    {t.hours !== null && <span>見込み {t.hours} 時間</span>}
                    {t.status === 'done' && t.doneOn !== '' && <span>{t.doneOn} に完了</span>}
                  </div>
                  {t.note !== '' && <div style={SMALL}>{displayField(t.note, MAX_PROJECT_NOTE_CHARS)}</div>}
                  {notes.map((n) => (
                    <div key={n} data-project-task-note style={{ ...SMALL, color: 'var(--warning)' }}>
                      ⚠️ {displayField(n, MAX_PROJECT_NOTE_CHARS)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        ))
      )}
    </Section>
  );
}

/** 日程の表 (横に動かさずに、画面の幅に収める)。 */
function TimelineSection({ tasks, today }: { tasks: readonly ProjectTask[]; today: string }) {
  const timeline = useMemo(() => buildTimeline(tasks, today), [tasks, today]);
  const byKey = useMemo(() => new Map(tasks.map((t) => [t.key, t])), [tasks]);
  return (
    <Section title="日程の表">
      {timeline === null ? (
        <p style={PROJECT_NOTE} data-project-no-timeline>
          タスクに始める日か期限を入れると、ここに日程の表が出ます。
        </p>
      ) : (
        <div data-project-timeline>
          <p style={PROJECT_NOTE}>
            {timeline.from} 〜 {timeline.to}
            {timeline.today === null ? '' : '（縦の線が今日です）'}
            {timeline.undated === 0 ? '' : `・日付の無いタスク ${timeline.undated} 件は出していません`}
          </p>
          <div aria-hidden="true" style={{ position: 'relative', height: 16, fontSize: 10, color: 'var(--text-mute)', overflow: 'hidden' }}>
            {timeline.months.map((m) => (
              <span key={m.left} style={{ position: 'absolute', left: `${m.left}%`, whiteSpace: 'nowrap', borderLeft: '1px solid var(--border-strong)', paddingLeft: 2 }}>
                {m.label}
              </span>
            ))}
          </div>
          {timeline.bars.map((b) => {
            const t = byKey.get(b.key);
            if (t === undefined) return null;
            const color = t.status === 'done' ? 'var(--success)' : dueState(t.due, today) === 'over' ? 'var(--danger)' : 'var(--accent-strong)';
            return (
              <div key={b.key} data-project-bar style={{ marginBottom: 6 }}>
                <div style={{ fontSize: 11, overflowWrap: 'anywhere' }}>
                  {t.milestone ? '★ ' : ''}
                  {shownName(t.title)}
                  <span style={{ color: 'var(--text-mute)' }}>
                    {' '}
                    {t.start === '' || t.start === t.due ? t.due || t.start : `${t.start} 〜 ${t.due === '' ? '(期限なし)' : t.due}`}
                    {t.repeat === '' ? '' : `（${TASK_REPEAT_LABELS[t.repeat]}）`}
                  </span>
                </div>
                <div aria-hidden="true" style={{ position: 'relative', height: 10, background: 'var(--border)', borderRadius: 3, overflow: 'hidden' }}>
                  <div style={{ position: 'absolute', left: `${b.left}%`, width: `${b.width}%`, minWidth: 3, height: '100%', background: color, borderRadius: 3 }} />
                  {timeline.today !== null && <div style={{ position: 'absolute', left: `${timeline.today}%`, width: 2, height: '100%', background: 'var(--text)' }} />}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}

function WorkloadSection({ tasks, today }: { tasks: readonly ProjectTask[]; today: string }) {
  const loads = useMemo(() => workloads(tasks, today), [tasks, today]);
  return (
    <Section title="担当ごとの残り">
      {loads.length === 0 ? (
        <p style={PROJECT_NOTE}>終わっていないタスクはありません。</p>
      ) : (
        loads.map((w) => (
          <div key={w.assignee} data-project-workload style={{ ...ROW, ...LINE }}>
            <strong>{person(w.assignee)}</strong>
            <span>残り {w.open} 件</span>
            {w.over > 0 && <span style={{ color: 'var(--danger)' }}>期限を過ぎた {w.over} 件</span>}
            {w.withoutHours < w.open && <span>見込み {w.hours} 時間{w.withoutHours > 0 ? `（時間を入れていない ${w.withoutHours} 件を除く）` : ''}</span>}
          </div>
        ))
      )}
    </Section>
  );
}

function CostSection({ project, summary, today }: { project: Project; summary: ProjectSummary; today: string }) {
  const col = useCollection<ProjectCost>(PROJECT_COSTS_COLLECTION);
  const rows = useMemo(() => col.records.map((r) => ({ id: r.id, base: r.data, cost: readProjectCost(r.data) })).filter((r) => r.cost.project === project.key).sort((a, b) => b.cost.date.localeCompare(a.cost.date)), [col.records, project.key]);
  const win = useYearWindow(rows, dateOfCost);
  const [form, setForm] = useState({ date: today, item: '', amount: '' });
  const [error, setError] = useState<string>();
  const [undo, setUndo] = useState<ProjectCost | null>(null);
  const submit = useSubmitGuard();

  async function onAdd() {
    let parsed: ProjectCost;
    try {
      parsed = parseProjectCost({ ...form, project: project.key });
    } catch (e) {
      setError(reason(e));
      return;
    }
    setError(undefined);
    setUndo(null);
    await col.add(parsed);
    setForm({ date: form.date, item: '', amount: '' });
  }
  async function onRemove(id: string, base: ProjectCost) {
    await col.remove(id);
    setUndo(base);
  }
  async function onUndo(base: ProjectCost) {
    await col.add(base);
    setUndo(null);
  }

  return (
    <Section title="お金 (予算と使った額)" count={rows.length}>
      <p data-project-budget style={{ ...PROJECT_NOTE, color: summary.budgetLeft !== null && summary.budgetLeft < 0 ? 'var(--danger)' : 'var(--text-mute)' }}>
        使った額 {jpy(summary.spent)}
        {project.budget === null || summary.budgetLeft === null
          ? '（予算は入れていません）'
          : ` / 予算 ${jpy(project.budget)}（${summary.budgetLeft < 0 ? `予算を ${jpy(-summary.budgetLeft)} 超えています` : `残り ${jpy(summary.budgetLeft)}`}）`}
        {summary.unreadableCosts === 0 ? '' : `・金額が読めない ${summary.unreadableCosts} 件は合計に入れていません`}
      </p>
      <div style={PROJECT_FORM}>
        <label style={PROJECT_LABEL}>
          使った日
          <input style={INPUT} type="date" aria-label="お金を使った日" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
        </label>
        <label style={{ ...PROJECT_LABEL, flex: '1 1 160px' }}>
          何に使ったか
          <input style={INPUT} aria-label="何に使ったか" placeholder="例: 会場の手付金" value={form.item} onChange={(e) => setForm({ ...form, item: e.target.value })} />
        </label>
        <label style={PROJECT_LABEL}>
          金額 (円)
          <input style={{ ...INPUT, width: 120 }} aria-label="使った金額" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        </label>
        <button type="button" data-project-cost-add disabled={submit.busy} onClick={() => fireReported(submit.run(onAdd))}>
          使った額を足す
        </button>
      </div>
      <Alert text={error} mark="cost" />
      {undo !== null && <UndoBar mark="project-costs" line={shownName(readProjectCost(undo).item)} busy={submit.busy} onUndo={() => fireReported(submit.run(() => onUndo(undo)))} />}
      {rows.length > 0 && <YearPick label="使ったお金" {...win.picker} />}
      {win.visible.map(({ id, base, cost }) => (
        <div key={id} data-project-cost style={{ ...ROW, ...LINE }}>
          <span>{cost.date === '' ? '(日付が読めません)' : cost.date}</span>
          <span>{shownName(cost.item)}</span>
          <strong>{cost.amount === null ? '(金額が読めません)' : jpy(cost.amount)}</strong>
          <button type="button" className="ghost" aria-label={`「${shownName(cost.item)}」の使った額を消す`} disabled={submit.busy} onClick={() => fireReported(submit.run(() => onRemove(id, base)))}>
            ×
          </button>
        </div>
      ))}
      <RowWindowMore hidden={win.hidden} total={win.total} showMore={win.showMore} />
    </Section>
  );
}

const EMPTY_ISSUE = { title: '', level: 'normal', due: '', action: '' };

function IssueSection({ project, today }: { project: Project; today: string }) {
  const col = useCollection<ProjectIssue>(PROJECT_ISSUES_COLLECTION);
  const rows = useMemo(
    () => col.records.map((r) => ({ id: r.id, base: r.data, issue: readProjectIssue(r.data) })).filter((r) => r.issue.project === project.key).sort((a, b) => Number(a.issue.status === 'closed') - Number(b.issue.status === 'closed')),
    [col.records, project.key],
  );
  const win = useRowWindow(rows);
  const [form, setForm] = useState(EMPTY_ISSUE);
  const [error, setError] = useState<string>();
  const [undo, setUndo] = useState<ProjectIssue | null>(null);
  const submit = useSubmitGuard();

  async function onAdd() {
    let parsed: ProjectIssue;
    try {
      parsed = parseProjectIssue({ ...form, status: 'open', project: project.key });
    } catch (e) {
      setError(reason(e));
      return;
    }
    setError(undefined);
    setUndo(null);
    await col.add(parsed);
    setForm(EMPTY_ISSUE);
  }
  async function onToggle(id: string, closed: boolean) {
    const ok = await col.edit(id, { status: closed ? 'open' : 'closed' });
    setError(ok ? undefined : vanishedRecordNote('状態を変えようとした困りごと', '一覧を確かめてください。'));
  }
  async function onRemove(id: string, base: ProjectIssue) {
    await col.remove(id);
    setUndo(base);
  }
  async function onUndo(base: ProjectIssue) {
    await col.add(base);
    setUndo(null);
  }

  return (
    <Section title="困りごと・心配ごと" count={rows.length}>
      <div style={PROJECT_FORM}>
        <label style={{ ...PROJECT_LABEL, flex: '1 1 200px' }}>
          困りごと
          <input style={INPUT} aria-label="困りごと" placeholder="例: 材料の届く日が決まらない" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </label>
        <label style={PROJECT_LABEL}>
          重さ
          <select style={INPUT} aria-label="困りごとの重さ" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}>
            {PROJECT_LEVELS.map((s) => (
              <option key={s} value={s}>
                {PROJECT_LEVEL_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label style={PROJECT_LABEL}>
          いつまでに (任意)
          <input style={INPUT} type="date" aria-label="困りごとをいつまでに" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} />
        </label>
        <label style={{ ...PROJECT_LABEL, flex: '1 1 200px' }}>
          どうするか (任意)
          <input style={INPUT} aria-label="困りごとをどうするか" placeholder="例: 別の店にも聞く" value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })} />
        </label>
        <button type="button" data-project-issue-add disabled={submit.busy} onClick={() => fireReported(submit.run(onAdd))}>
          困りごとを足す
        </button>
      </div>
      <Alert text={error} mark="issue" />
      {undo !== null && <UndoBar mark="project-issues" line={displayField(readProjectIssue(undo).title, MAX_PROJECT_NAME_CHARS)} busy={submit.busy} onUndo={() => fireReported(submit.run(() => onUndo(undo)))} />}
      {win.visible.map(({ id, base, issue }) => {
        const name = displayField(issue.title, MAX_PROJECT_NOTE_CHARS) || '(中身が読めません)';
        const closed = issue.status === 'closed';
        return (
          <div key={id} data-project-issue={issue.status} style={ROW}>
            <div style={LINE}>
              <strong style={{ color: closed ? 'var(--text-mute)' : issue.level === 'high' ? 'var(--danger)' : 'var(--text)' }}>{name}</strong>
              <button type="button" aria-label={closed ? `「${name}」を対応中に戻す` : `「${name}」を解決にする`} disabled={submit.busy} onClick={() => fireReported(submit.run(() => onToggle(id, closed)))}>
                {closed ? '対応中に戻す' : '解決にする'}
              </button>
              <button type="button" className="ghost" aria-label={`困りごと「${name}」を消す`} disabled={submit.busy} onClick={() => fireReported(submit.run(() => onRemove(id, base)))}>
                ×
              </button>
            </div>
            <div style={{ ...LINE, fontSize: 12, marginTop: 4 }}>
              <span>{ISSUE_STATUS_LABELS[issue.status]}</span>
              <span>重さ: {PROJECT_LEVEL_LABELS[issue.level]}</span>
              {issue.due !== '' && <DueText due={issue.due} today={today} done={closed} />}
            </div>
            {issue.action !== '' && <div style={SMALL}>どうするか: {displayField(issue.action, MAX_PROJECT_NOTE_CHARS)}</div>}
          </div>
        );
      })}
      <RowWindowMore hidden={win.hidden} total={win.total} showMore={win.showMore} />
    </Section>
  );
}

/** 紙に刷る報告書。 */
function ReportSheet({ project, summary, tasks, issues, today, onClose }: { project: Project; summary: ProjectSummary; tasks: readonly ProjectTask[]; issues: readonly ProjectIssue[]; today: string; onClose: () => void }) {
  const rows = groupTasks(tasks.map((task) => ({ task })), 'due').flatMap((g) => g.rows);
  const open = issues.filter((i) => i.status === 'open');
  return (
    <div data-project-sheet>
      <div className="bank-toolbar">
        <div className="bank-toolbar-row">
          <button type="button" data-project-sheet-close onClick={onClose}>
            ← プロジェクトへ戻る
          </button>
          <button type="button" className="primary" onClick={() => printDocument()}>
            印刷 / 文書ファイル (PDF) に保存
          </button>
        </div>
      </div>
      <div className="bank-sheet">
        <h1>{shownName(project.name)}の報告書</h1>
        <p className="bank-sheet-sub">{today} 時点</p>
        <table className="bank-meta">
          <tbody>
            <tr>
              <th>目的</th>
              <td>{displayField(project.goal, MAX_PROJECT_NOTE_CHARS) || '―'}</td>
              <th>責任者</th>
              <td>{person(project.owner) || '―'}</td>
            </tr>
            <tr>
              <th>日程</th>
              <td>
                {project.start || '(未定)'} 〜 {project.due || '(未定)'}
              </td>
              <th>状態</th>
              <td>{PROJECT_STATUS_LABELS[project.status]}</td>
            </tr>
            <tr>
              <th>進み具合</th>
              <td>{progressText(summary)}</td>
              <th>お金</th>
              <td>
                使った額 {jpy(summary.spent)} / 予算 {project.budget === null ? '―（入れていません）' : jpy(project.budget)}
                {summary.unreadableCosts === 0 ? '' : `（金額が読めない ${summary.unreadableCosts} 件を除く）`}
              </td>
            </tr>
          </tbody>
        </table>
        <h2>タスク</h2>
        <table className="bank-table">
          <thead>
            <tr>
              <th>タスク</th>
              <th>担当</th>
              <th>期限</th>
              <th>状態</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ task: t }, i) => (
              <tr key={`${t.key}-${i}`} data-project-sheet-task>
                <td>
                  {t.milestone ? '★ ' : ''}
                  {shownName(t.title)}
                  {t.repeat === '' ? '' : `（${repeatText(t)}）`}
                </td>
                <td>{person(t.assignee) || '―'}</td>
                <td>{t.due || '―'}</td>
                <td>
                  {TASK_STATUS_LABELS[t.status]}
                  {t.status !== 'done' && dueState(t.due, today) === 'over' ? '（期限を過ぎています）' : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="bank-caption">タスクはありません。</p>}
        <h2>対応中の困りごと</h2>
        {open.length === 0 ? (
          <p className="bank-caption">対応中の困りごとはありません。</p>
        ) : (
          <table className="bank-table">
            <thead>
              <tr>
                <th>困りごと</th>
                <th>重さ</th>
                <th>どうするか</th>
              </tr>
            </thead>
            <tbody>
              {open.map((i, n) => (
                <tr key={n}>
                  <td>{displayField(i.title, MAX_PROJECT_NOTE_CHARS)}</td>
                  <td>{PROJECT_LEVEL_LABELS[i.level]}</td>
                  <td>{displayField(i.action, MAX_PROJECT_NOTE_CHARS) || '―'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function ProjectDetail({ project, today, people }: { project: Project; today: string; people: readonly string[] }) {
  const tasksCol = useCollection<ProjectTask>(PROJECT_TASKS_COLLECTION);
  const costsCol = useCollection<ProjectCost>(PROJECT_COSTS_COLLECTION);
  const issuesCol = useCollection<ProjectIssue>(PROJECT_ISSUES_COLLECTION);
  const [sheet, setSheet] = useState(false);
  const tasks = useMemo(() => tasksCol.records.map((r) => readProjectTask(r.data)).filter((t) => t.project === project.key), [tasksCol.records, project.key]);
  const costs = useMemo(() => costsCol.records.map((r) => readProjectCost(r.data)).filter((c) => c.project === project.key), [costsCol.records, project.key]);
  const issues = useMemo(() => issuesCol.records.map((r) => readProjectIssue(r.data)).filter((i) => i.project === project.key), [issuesCol.records, project.key]);
  const summary = useMemo(() => summarizeProject(project, tasks, costs, issues, today), [project, tasks, costs, issues, today]);
  return (
    <div data-project-detail>
      {sheet && <ReportSheet project={project} summary={summary} tasks={tasks} issues={issues} today={today} onClose={() => setSheet(false)} />}
      {/* 報告書を開いている間も中身は描いたまま隠す (打ちかけの入力を失わない・印刷にも出ない)。 */}
      <div hidden={sheet}>
        <Section
          title={shownName(project.name)}
          action={
            <button type="button" data-project-sheet-open onClick={() => setSheet(true)}>
              報告書を刷る
            </button>
          }
        >
          {project.goal !== '' && <p style={PROJECT_NOTE}>目的: {displayField(project.goal, MAX_PROJECT_NOTE_CHARS)}</p>}
          <div style={{ ...LINE, fontSize: 13 }}>
            <span>{PROJECT_STATUS_LABELS[project.status]}</span>
            {project.owner !== '' && <span>責任者: {person(project.owner)}</span>}
            <span>
              {project.start || '(始める日は未定)'} 〜 {project.due || '(終える日は未定)'}
            </span>
            {summary.daysLeft !== null && project.status !== 'done' && project.status !== 'cancelled' && (
              <span data-project-days-left style={{ color: summary.daysLeft < 0 ? 'var(--danger)' : 'var(--text-mute)' }}>
                {summary.daysLeft < 0 ? `終える日を ${-summary.daysLeft} 日過ぎています` : `あと ${summary.daysLeft} 日`}
              </span>
            )}
          </div>
          <ProgressLine summary={summary} />
        </Section>
        <TaskSection project={project} today={today} people={people} />
        <TimelineSection tasks={tasks} today={today} />
        <WorkloadSection tasks={tasks} today={today} />
        <CostSection project={project} summary={summary} today={today} />
        <IssueSection project={project} today={today} />
      </div>
    </div>
  );
}
