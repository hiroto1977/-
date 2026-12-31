/**
 * 今やること (ホームの先頭 · 2026-12-09)。
 *
 * 別々の画面の状態を購読して `data/nextActionSources.ts` (AI コンシェルジュの「おはよう」と同じ組み立て) へ渡し、返った一覧を並べるだけの部品
 * (判定と文はあちらが持つ —— `.tsx` は変異検査の外なので、ここに判定を書かない)。
 * 読むだけで、どの記録も書き換えない。保管層が答えるまでは何も出さない
 * (答える前の空の一覧で「やることは無い」と言わないため)。
 */
import { useMemo, useSyncExternalStore } from 'react';
import type { ServiceId } from '../../shared/serviceId';
import { WORK_ASSIGNMENTS_COLLECTION, type WorkAssignment } from '../../shared/workAssignment';
import { DAILY_CHECK_ITEMS_COLLECTION, DAILY_CHECK_LOGS_COLLECTION, type CheckItem, type CheckLog } from '../data/dailyChecks';
import { HIGHLIGHT_SETTINGS_COLLECTION, type HighlightSettings } from '../data/highlightSettings';
import {
  HYDROPONIC_CROPS_COLLECTION,
  HYDROPONICS_COLLECTION,
  type HydroponicCropListRecord,
  type HydroponicsSetup,
} from '../data/hydroponicsSetup';
import { KPI_IMPROVEMENT_COLLECTION, type ImprovementRecord } from '../data/kpiImprovementStore';
import { MEMBERS_COLLECTION, type Member } from '../data/members';
import {
  NEXT_ACTION_LEVEL_LABEL,
  nextActionKind,
  nextActionKindBadge,
  nextActionsKindNote,
  NEXT_ACTIONS_EMPTY_NOTE,
  NEXT_ACTIONS_SCOPE_NOTE,
  nextActionsHiddenNote,
  nextActionsSummary,
} from '../data/nextActions';
import { nextActionsFrom } from '../data/nextActionSources';
import { useParameters } from '../data/parameterOverrides';
import { SHIGYO_CONSULTATIONS_COLLECTION, type ShigyoConsultationEntry } from '../data/shigyoDirectory';
import { PROJECT_COSTS_COLLECTION, PROJECT_ISSUES_COLLECTION, PROJECT_TASKS_COLLECTION, PROJECTS_COLLECTION, type Project, type ProjectCost, type ProjectIssue, type ProjectTask } from '../data/projects';
import { useCollection } from '../data/useCollection';
import { useMonthClose } from '../data/useMonthClose';
import { WATCH_WEEKLY_COLLECTION, type WatchWeekEntry } from '../data/watchWeekly';
import { navigateTo } from '../navigate';
import { FOOD_PERMITS_COLLECTION, type FoodPermit } from '../data/foodBusiness';
import { FUND_CYCLE_COLLECTION, type FundCycle } from '../data/fundCycle';
import { FUND_PLAN_COLLECTION, type FundPlan } from '../data/fundPlan';
import { isAutoLockActive, subscribeAutoLockActive } from '../security/autoLock';
import { SERVICES } from '../services';

const nameOf = (id: ServiceId): string => SERVICES.find((s) => s.id === id)?.label ?? id;

export function NextActionsPanel({ today }: { today: string }) {
  // 月の締めが集めた KPI 実績・苦情・売上の記録を、そのまま使う (同じ collection を 2 度購読しない)。
  const { close, loading, kpiRows, claimRows, salesRows } = useMonthClose(today);
  const thresholds = useCollection<HighlightSettings>(HIGHLIGHT_SETTINGS_COLLECTION);
  const consultations = useCollection<ShigyoConsultationEntry>(SHIGYO_CONSULTATIONS_COLLECTION);
  const improvement = useCollection<ImprovementRecord>(KPI_IMPROVEMENT_COLLECTION);
  const weekly = useCollection<WatchWeekEntry>(WATCH_WEEKLY_COLLECTION);
  const members = useCollection<Member>(MEMBERS_COLLECTION);
  const assignments = useCollection<WorkAssignment>(WORK_ASSIGNMENTS_COLLECTION);
  const hydroSetup = useCollection<HydroponicsSetup>(HYDROPONICS_COLLECTION);
  const hydroCrops = useCollection<HydroponicCropListRecord>(HYDROPONIC_CROPS_COLLECTION);
  const foodPermits = useCollection<FoodPermit>(FOOD_PERMITS_COLLECTION);
  const checkItems = useCollection<CheckItem>(DAILY_CHECK_ITEMS_COLLECTION);
  const checkLogs = useCollection<CheckLog>(DAILY_CHECK_LOGS_COLLECTION);
  const projects = useCollection<Project>(PROJECTS_COLLECTION);
  const projectTasks = useCollection<ProjectTask>(PROJECT_TASKS_COLLECTION);
  const projectIssues = useCollection<ProjectIssue>(PROJECT_ISSUES_COLLECTION);
  const projectCosts = useCollection<ProjectCost>(PROJECT_COSTS_COLLECTION);
  const fundPlans = useCollection<FundPlan>(FUND_PLAN_COLLECTION);
  const fundCycles = useCollection<FundCycle>(FUND_CYCLE_COLLECTION);
  const { values } = useParameters();
  // 自動ロックは解錠の後に始まる —— 始まったら診断を読み直す (セキュリティの画面と同じ)。
  const autoLockActive = useSyncExternalStore(subscribeAutoLockActive, isAutoLockActive, () => false);

  const result = useMemo(
    () =>
      nextActionsFrom(
        { close, kpiRows, claimRows, salesRows },
        {
          thresholds: thresholds.records,
          consultations: consultations.records,
          improvement: improvement.records,
          weekly: weekly.records,
          members: members.records,
          assignments: assignments.records,
          hydroSetup: hydroSetup.records,
          hydroCrops: hydroCrops.records,
          foodPermits: foodPermits.records,
          checkItems: checkItems.records,
          checkLogs: checkLogs.records,
          projects: projects.records,
          projectTasks: projectTasks.records,
          projectIssues: projectIssues.records,
          projectCosts: projectCosts.records,
          fundPlans: fundPlans.records,
          fundCycles: fundCycles.records,
        },
        values,
        today,
      ),
    // autoLockActive は計算に使わない —— 診断を読み直す合図として依存に置く。
    [kpiRows, claimRows, salesRows, close, thresholds.records, consultations.records, improvement.records, weekly.records, members.records, assignments.records, hydroSetup.records, hydroCrops.records, foodPermits.records, checkItems.records, checkLogs.records, values, today, autoLockActive, projects.records, projectTasks.records, projectIssues.records, projectCosts.records, fundPlans.records, fundCycles.records],
  );

  if (loading || thresholds.loading || consultations.loading || improvement.loading || weekly.loading || members.loading || assignments.loading || hydroSetup.loading || hydroCrops.loading || foodPermits.loading || checkItems.loading || checkLogs.loading || projects.loading || projectTasks.loading || projectIssues.loading || projectCosts.loading || fundPlans.loading || fundCycles.loading) return null;

  const hidden = nextActionsHiddenNote(result);
  const summary = nextActionsSummary(result);
  const kinds = nextActionsKindNote(result);

  return (
    <section className="home-next" aria-label="今やること" data-next-actions={result.actions.length}>
      <h3 className="home-start-title">今やること</h3>
      {summary !== null && (
        <p className="home-start-lead" data-next-summary>
          {summary}
        </p>
      )}
      {result.actions.length === 0 ? (
        <p className="home-start-lead" data-next-empty>
          {NEXT_ACTIONS_EMPTY_NOTE}
        </p>
      ) : (
        <ol className="home-next-list">
          {result.actions.map((a) => (
            <li key={a.id} className="home-next-item" data-next-action={a.id} data-next-level={a.level}>
              <span className={a.level === 'now' ? 'badge warn' : 'badge'}>{NEXT_ACTION_LEVEL_LABEL[a.level]}</span>
              <span className="badge" data-next-kind={nextActionKind(a.id)}>
                {nextActionKindBadge(a.id)}
              </span>
              <div className="home-next-body">
                <strong>{a.title}</strong>
                <p>{a.why}</p>
              </div>
              <button
                type="button"
                data-next-open={a.target}
                onClick={() => navigateTo(a.target, a.view === undefined ? undefined : { view: a.view })}
              >
                {nameOf(a.target)}
              </button>
            </li>
          ))}
        </ol>
      )}
      {hidden !== null && (
        <p className="home-start-lead" data-next-hidden>
          {hidden}
        </p>
      )}
      {/* 内訳と進め方は一覧の下へ (2026-12-12) —— 上に置くと「今やること」の前に 2 文が並び、用事が押し下がった。 */}
      {kinds !== null && (
        <p className="home-start-lead" data-next-kinds>
          {kinds}
        </p>
      )}
      <p className="home-next-scope">{NEXT_ACTIONS_SCOPE_NOTE}</p>
    </section>
  );
}
