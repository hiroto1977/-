/**
 * 今やること (ホームの先頭 · 2026-12-09)。
 *
 * 別々の画面の状態を集めて `data/nextActions.ts` へ渡し、返った一覧を並べるだけの部品
 * (判定と文はあちらが持つ —— `.tsx` は変異検査の外なので、ここに判定を書かない)。
 * 読むだけで、どの記録も書き換えない。保管層が答えるまでは何も出さない
 * (答える前の空の一覧で「やることは無い」と言わないため)。
 */
import { loadDailyCheckRest } from '../data/dailyCheckRestStore';
import { useMemo, useSyncExternalStore } from 'react';
import { isoMonthOf } from '../../shared/isoDate';
import { buildDbSecurityReport } from '../../shared/dbSecurityPosture';
import { grossProfitGoalProgress } from '../../shared/grossProfitGoal';
import { grossProfitGoalParams, hydroponicsProductionParams } from '../../shared/parameters';
import type { ServiceId } from '../../shared/serviceId';
import { assignmentLoad, WORK_ASSIGNMENTS_COLLECTION, type WorkAssignment } from '../../shared/workAssignment';
import { dailyCheckGap, DAILY_CHECK_ITEMS_COLLECTION, DAILY_CHECK_LOGS_COLLECTION, type CheckItem, type CheckLog } from '../data/dailyChecks';
import { currentDbSecurityInputs } from '../data/dbPosture';
import { deadlineAlert, upcomingDeadlines } from '../data/deadlineCalendar';
import { goalPlanRatios, hydroponicsCapacityFrom } from '../data/goalPlan';
import { loadGoalPlan } from '../data/goalPlanStore';
import { loadDeadlineSettings } from '../data/deadlineStore';
import { HIGHLIGHT_SETTINGS_COLLECTION, type HighlightSettings } from '../data/highlightSettings';
import {
  cropListFromRecords,
  economicsFromSetup,
  HYDROPONIC_CROPS_COLLECTION,
  HYDROPONICS_COLLECTION,
  type HydroponicCropListRecord,
  type HydroponicsSetup,
} from '../data/hydroponicsSetup';
import { KPI_IMPROVEMENT_COLLECTION, type ImprovementRecord } from '../data/kpiImprovementStore';
import { latestRecord } from '../data/latestRecord';
import { DEFAULT_HIGHLIGHT_THRESHOLDS } from '../data/managementHighlights';
import { MEMBERS_COLLECTION, type Member } from '../data/members';
import { mentorRoster } from '../data/mentorRoster';
import {
  NEXT_ACTION_LEVEL_LABEL,
  nextActionKind,
  nextActionKindBadge,
  nextActionsKindNote,
  NEXT_ACTIONS_EMPTY_NOTE,
  NEXT_ACTIONS_SCOPE_NOTE,
  nextActions,
  nextActionsHiddenNote,
  nextActionsSummary,
} from '../data/nextActions';
import { improvementWait, openConsultations, salesRecordGap, weeklyNumbersGap } from '../data/openLoops';
import { useParameters } from '../data/parameterOverrides';
import { SHIGYO_CONSULTATIONS_COLLECTION, type ShigyoConsultationEntry } from '../data/shigyoDirectory';
import { computeTrendAlerts } from '../data/trendAlerts';
import { useCollection } from '../data/useCollection';
import { useMonthClose } from '../data/useMonthClose';
import { WATCH_WEEKLY_COLLECTION, type WatchWeekEntry } from '../data/watchWeekly';
import { navigateTo } from '../navigate';
import { FOOD_PERMITS_COLLECTION, foodPermitAlert, type FoodPermit } from '../data/foodBusiness';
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
  // 水耕栽培の試算は経営サマリーと同じ 2 つ (最新の設定・品目の一覧) から組む。
  const hydroSetup = useCollection<HydroponicsSetup>(HYDROPONICS_COLLECTION);
  const hydroCrops = useCollection<HydroponicCropListRecord>(HYDROPONIC_CROPS_COLLECTION);
  const foodPermits = useCollection<FoodPermit>(FOOD_PERMITS_COLLECTION);
  const checkItems = useCollection<CheckItem>(DAILY_CHECK_ITEMS_COLLECTION);
  const checkLogs = useCollection<CheckLog>(DAILY_CHECK_LOGS_COLLECTION);
  const { values } = useParameters();
  // 自動ロックは解錠の後に始まる —— 始まったら診断を読み直す (セキュリティの画面と同じ)。
  const autoLockActive = useSyncExternalStore(subscribeAutoLockActive, isAutoLockActive, () => false);

  const result = useMemo(() => {
    const rows = kpiRows;
    const setup = latestRecord(hydroSetup.records)?.data ?? null;
    const economics = economicsFromSetup(setup, cropListFromRecords(hydroCrops.records), hydroponicsProductionParams(values));
    return nextActions({
      claimRows,
      securityChecks: buildDbSecurityReport(currentDbSecurityInputs()).actionable,
      // 開業前の見込みは端末の小さな設定 (同期で読める)。目標の枠と同じ物を渡す。
      goal: grossProfitGoalProgress(rows, today, null, grossProfitGoalParams(values), goalPlanRatios(loadGoalPlan().plan)),
      trend: computeTrendAlerts(rows),
      declineWarnStreak: (latestRecord(thresholds.records)?.data ?? DEFAULT_HIGHLIGHT_THRESHOLDS).declineWarnStreak,
      monthClose: close,
      consultations: openConsultations(consultations.records.map((r) => r.data), today),
      improvement: improvementWait(improvement.records, rows, isoMonthOf(today) ?? ''),
      // 期限のカレンダーの設定は端末の小さな設定 (同期で読める)。この部品が描かれるたびに読み直す。
      deadline: deadlineAlert(upcomingDeadlines(loadDeadlineSettings().settings, today)),
      weeklyNumbers: weeklyNumbersGap(weekly.records.map((r) => r.data), today),
      salesGap: salesRecordGap(salesRows, today),
      // チームの画面と同じ集計 (名簿・法定労働時間の設定も同じ物を渡す)。
      assignments: assignmentLoad(assignments.records.map((r) => r.data), mentorRoster(members.records), values['team.weeklyStatutoryHours']),
      hydroponics: hydroponicsCapacityFrom(setup, economics),
      foodPermit: foodPermitAlert(foodPermits.records.map((r) => r.data), today),
      // 定休日は端末の小さな設定 (同期で読める)。その曜日は「今日の点検がまだ」を出さない。
      dailyCheck: dailyCheckGap(checkItems.records.map((r) => r.data), checkLogs.records.map((r) => r.data), today, loadDailyCheckRest().rest.closedWeekdays),
    });
    // autoLockActive は計算に使わない —— 診断を読み直す合図として依存に置く。
  }, [kpiRows, claimRows, salesRows, close, thresholds.records, consultations.records, improvement.records, weekly.records, members.records, assignments.records, hydroSetup.records, hydroCrops.records, foodPermits.records, checkItems.records, checkLogs.records, values, today, autoLockActive]);

  if (loading || thresholds.loading || consultations.loading || improvement.loading || weekly.loading || members.loading || assignments.loading || hydroSetup.loading || hydroCrops.loading || foodPermits.loading || checkItems.loading || checkLogs.loading) return null;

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
