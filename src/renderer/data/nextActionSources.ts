/**
 * 「今やること」(`nextActions.ts`) へ渡す物を、保管層の記録と端末の小さな設定から集める (2026-12-22)。
 *
 * ホームの部品 (`NextActionsPanel`) と AI コンシェルジュの「おはよう」が**同じ 1 つの組み立て**を通る ——
 * 2 か所で別々に集めると、片方だけが 1 つの記録を見落とし、同じ朝に違う用事を言う。
 * 読むだけで、どの記録も書き換えない。網へも AI へも出さない。
 */
import { isoMonthOf } from '../../shared/isoDate';
import { buildDbSecurityReport } from '../../shared/dbSecurityPosture';
import { grossProfitGoalProgress } from '../../shared/grossProfitGoal';
import { grossProfitGoalParams, hydroponicsProductionParams, resolveParameters, type ParameterValues } from '../../shared/parameters';
import { assignmentLoad, WORK_ASSIGNMENTS_COLLECTION, type WorkAssignment } from '../../shared/workAssignment';
import { BALANCE_SHEET_COLLECTION, type BalanceSheet } from './balanceSheet';
import { CLAIM_CASES_COLLECTION, type ClaimCase } from './claimCases';
import { dailyCheckGap, DAILY_CHECK_ITEMS_COLLECTION, DAILY_CHECK_LOGS_COLLECTION, type CheckItem, type CheckLog } from './dailyChecks';
import { loadDailyCheckRest } from './dailyCheckRestStore';
import { currentDbSecurityInputs } from './dbPosture';
import { deadlineAlert, upcomingDeadlines } from './deadlineCalendar';
import { loadDeadlineSettings } from './deadlineStore';
import { FOOD_PERMITS_COLLECTION, foodPermitAlert, type FoodPermit } from './foodBusiness';
import { goalPlanRatios, hydroponicsCapacityFrom } from './goalPlan';
import { loadGoalPlan } from './goalPlanStore';
import { HIGHLIGHT_SETTINGS_COLLECTION, type HighlightSettings } from './highlightSettings';
import {
  cropListFromRecords,
  economicsFromSetup,
  HYDROPONIC_CROPS_COLLECTION,
  HYDROPONICS_COLLECTION,
  type HydroponicCropListRecord,
  type HydroponicsSetup,
} from './hydroponicsSetup';
import { KPI_ACTUALS_COLLECTION, type KpiActual } from './kpiActuals';
import { KPI_IMPROVEMENT_COLLECTION, type ImprovementRecord } from './kpiImprovementStore';
import { latestRecord } from './latestRecord';
import { DEFAULT_HIGHLIGHT_THRESHOLDS } from './managementHighlights';
import { MEMBERS_COLLECTION, type Member } from './members';
import { mentorRoster } from './mentorRoster';
import { nextActions, type NextActions } from './nextActions';
import { improvementWait, openConsultations, salesRecordGap, weeklyNumbersGap } from './openLoops';
import {
  projectBudgetAlert,
  projectDueAlert,
  projectIssueAlert,
  PROJECT_COSTS_COLLECTION,
  PROJECT_ISSUES_COLLECTION,
  PROJECT_TASKS_COLLECTION,
  PROJECTS_COLLECTION,
  readProject,
  readProjectCost,
  readProjectIssue,
  readProjectTask,
  type Project,
  type ProjectCost,
  type ProjectIssue,
  type ProjectTask,
} from './projects';
import { overridesFromRecords, PARAMETER_OVERRIDES_COLLECTION, type ParameterOverrideRecord } from './parameterOverrides';
import { readRecordsNow } from './readCollectionNow';
import { SALES_COLLECTION, type SalesEntry } from './sales';
import { cycleMonths, cycleStall, FUND_CYCLE_COLLECTION, fundCycleForm, type FundCycle } from './fundCycle';
import { FUND_PLAN_COLLECTION, fundPlanForm, type FundPlan } from './fundPlan';
import { SHIGYO_CONSULTATIONS_COLLECTION, type ShigyoConsultationEntry } from './shigyoDirectory';
import type { StoredRecord } from './store';
import { computeTrendAlerts } from './trendAlerts';
import { monthCloseFrom, type UseMonthClose } from './useMonthClose';
import { WATCH_WEEKLY_COLLECTION, type WatchWeekEntry } from './watchWeekly';

/** 月の締めが集める 4 つのほかに読む記録 (保管層の行のまま)。 */
export interface NextActionRecords {
  readonly thresholds: readonly StoredRecord<HighlightSettings>[];
  readonly consultations: readonly StoredRecord<ShigyoConsultationEntry>[];
  readonly improvement: readonly StoredRecord<ImprovementRecord>[];
  readonly weekly: readonly StoredRecord<WatchWeekEntry>[];
  readonly members: readonly StoredRecord<Member>[];
  readonly assignments: readonly StoredRecord<WorkAssignment>[];
  readonly hydroSetup: readonly StoredRecord<HydroponicsSetup>[];
  readonly hydroCrops: readonly StoredRecord<HydroponicCropListRecord>[];
  readonly foodPermits: readonly StoredRecord<FoodPermit>[];
  readonly checkItems: readonly StoredRecord<CheckItem>[];
  readonly checkLogs: readonly StoredRecord<CheckLog>[];
  readonly projects: readonly StoredRecord<Project>[];
  readonly projectTasks: readonly StoredRecord<ProjectTask>[];
  readonly projectIssues: readonly StoredRecord<ProjectIssue>[];
  readonly projectCosts: readonly StoredRecord<ProjectCost>[];
  readonly fundPlans: readonly StoredRecord<FundPlan>[];
  readonly fundCycles: readonly StoredRecord<FundCycle>[];
}

/** 集めた記録から「今やること」を組む。 */
export function nextActionsFrom(
  closing: Omit<UseMonthClose, 'loading'>,
  records: NextActionRecords,
  values: ParameterValues,
  today: string,
): NextActions {
  const rows = closing.kpiRows;
  // 水耕栽培の試算は経営サマリーと同じ 2 つ (最新の設定・品目の一覧) から組む。
  const setup = latestRecord(records.hydroSetup)?.data ?? null;
  const economics = economicsFromSetup(setup, cropListFromRecords(records.hydroCrops), hydroponicsProductionParams(values));
  const projects = records.projects.map((r) => readProject(r.data));
  return nextActions({
    claimRows: closing.claimRows,
    securityChecks: buildDbSecurityReport(currentDbSecurityInputs()).actionable,
    // 開業前の見込みは端末の小さな設定 (同期で読める)。目標の枠と同じ物を渡す。
    goal: grossProfitGoalProgress(rows, today, null, grossProfitGoalParams(values), goalPlanRatios(loadGoalPlan().plan)),
    trend: computeTrendAlerts(rows),
    declineWarnStreak: (latestRecord(records.thresholds)?.data ?? DEFAULT_HIGHLIGHT_THRESHOLDS).declineWarnStreak,
    monthClose: closing.close,
    consultations: openConsultations(records.consultations.map((r) => r.data), today),
    improvement: improvementWait(records.improvement, rows, isoMonthOf(today) ?? ''),
    // 期限のカレンダーの設定は端末の小さな設定 (同期で読める)。呼ばれるたびに読み直す。
    deadline: deadlineAlert(upcomingDeadlines(loadDeadlineSettings().settings, today)),
    weeklyNumbers: weeklyNumbersGap(records.weekly.map((r) => r.data), today),
    salesGap: salesRecordGap(closing.salesRows, today),
    // チームの画面と同じ集計 (名簿・法定労働時間の設定も同じ物を渡す)。
    assignments: assignmentLoad(records.assignments.map((r) => r.data), mentorRoster(records.members), values['team.weeklyStatutoryHours']),
    hydroponics: hydroponicsCapacityFrom(setup, economics),
    foodPermit: foodPermitAlert(records.foodPermits.map((r) => r.data), today),
    // 定休日は端末の小さな設定 (同期で読める)。その曜日は「今日の点検がまだ」を出さない。
    dailyCheck: dailyCheckGap(records.checkItems.map((r) => r.data), records.checkLogs.map((r) => r.data), today, loadDailyCheckRest().rest.closedWeekdays),
    projectDue: projectDueAlert(projects, records.projectTasks.map((r) => readProjectTask(r.data)), today),
    projectIssues: projectIssueAlert(projects, records.projectIssues.map((r) => readProjectIssue(r.data)), today),
    projectBudget: projectBudgetAlert(projects, records.projectCosts.map((r) => readProjectCost(r.data))),
    // 資金計画の画面と同じ 2 つ (最新の計画・最新の輪の記録) から組む。
    fundCycle: cycleStall(
      fundPlanForm(latestRecord(records.fundPlans)?.data ?? null).start,
      cycleMonths(fundCycleForm(latestRecord(records.fundCycles)?.data ?? null)),
      today,
    ),
  });
}

/**
 * 保管層から今の「今やること」を読む (AI コンシェルジュ用)。**1 つでも読めなければ `null`** ——
 * 読めなかった記録を「0 件」として組むと、在る用事を「見つかりませんでした」と言ってしまう。
 */
export async function readNextActionsNow(today: string): Promise<NextActions | null> {
  const [sales, kpi, balanceSheets, claims, thresholds, consultations, improvement, weekly, members, assignments, hydroSetup, hydroCrops, foodPermits, checkItems, checkLogs, projects, projectTasks, projectIssues, projectCosts, fundPlans, fundCycles, parameters] =
    await Promise.all([
      readRecordsNow<SalesEntry>(SALES_COLLECTION),
      readRecordsNow<KpiActual>(KPI_ACTUALS_COLLECTION),
      readRecordsNow<BalanceSheet>(BALANCE_SHEET_COLLECTION),
      readRecordsNow<ClaimCase>(CLAIM_CASES_COLLECTION),
      readRecordsNow<HighlightSettings>(HIGHLIGHT_SETTINGS_COLLECTION),
      readRecordsNow<ShigyoConsultationEntry>(SHIGYO_CONSULTATIONS_COLLECTION),
      readRecordsNow<ImprovementRecord>(KPI_IMPROVEMENT_COLLECTION),
      readRecordsNow<WatchWeekEntry>(WATCH_WEEKLY_COLLECTION),
      readRecordsNow<Member>(MEMBERS_COLLECTION),
      readRecordsNow<WorkAssignment>(WORK_ASSIGNMENTS_COLLECTION),
      readRecordsNow<HydroponicsSetup>(HYDROPONICS_COLLECTION),
      readRecordsNow<HydroponicCropListRecord>(HYDROPONIC_CROPS_COLLECTION),
      readRecordsNow<FoodPermit>(FOOD_PERMITS_COLLECTION),
      readRecordsNow<CheckItem>(DAILY_CHECK_ITEMS_COLLECTION),
      readRecordsNow<CheckLog>(DAILY_CHECK_LOGS_COLLECTION),
      readRecordsNow<Project>(PROJECTS_COLLECTION),
      readRecordsNow<ProjectTask>(PROJECT_TASKS_COLLECTION),
      readRecordsNow<ProjectIssue>(PROJECT_ISSUES_COLLECTION),
      readRecordsNow<ProjectCost>(PROJECT_COSTS_COLLECTION),
      readRecordsNow<FundPlan>(FUND_PLAN_COLLECTION),
      readRecordsNow<FundCycle>(FUND_CYCLE_COLLECTION),
      readRecordsNow<ParameterOverrideRecord>(PARAMETER_OVERRIDES_COLLECTION),
    ]);
  if (
    sales === null || kpi === null || balanceSheets === null || claims === null || thresholds === null || consultations === null ||
    improvement === null || weekly === null || members === null || assignments === null || hydroSetup === null || hydroCrops === null ||
    foodPermits === null || checkItems === null || checkLogs === null || projects === null || projectTasks === null || projectIssues === null || projectCosts === null || fundPlans === null || fundCycles === null || parameters === null
  ) {
    return null;
  }
  return nextActionsFrom(
    monthCloseFrom({ sales, kpi, balanceSheets, claims }, today),
    { thresholds, consultations, improvement, weekly, members, assignments, hydroSetup, hydroCrops, foodPermits, checkItems, checkLogs, projects, projectTasks, projectIssues, projectCosts, fundPlans, fundCycles },
    resolveParameters(overridesFromRecords(parameters)),
    today,
  );
}
