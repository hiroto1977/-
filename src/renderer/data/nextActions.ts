/**
 * 今やること (ホームの先頭の一覧 · 2026-12-09)。
 *
 * 別々の画面が持っている状態 —— 苦情の記録・セキュリティ診断・粗利の目標と見込み・水耕栽培の試算・月の締め・士業への相談・
 * KPI 改善サイクル・KPI 実績の連続下落・期限のカレンダー・週ごとの数字・業務の割当・売上の記録の止まり —— を
 * 1 つの順位づけへ束ねる。純関数で、AI も網も使わない (同じ入力には同じ答え・端末の外へ何も出さない)。
 *
 * 順位は規則の並びそのもの (`RULES` の上が先)。件数は `MAX_NEXT_ACTIONS` で切り、切った数は
 * `hidden` で返す (黙って落とさない)。文は既に在る物を借りる —— 粗利の目標の 3 文は
 * `shared/grossProfitGoal.ts`、設定の欄の鍵は `securityFixTargets.ts`。
 *
 * この一覧が見るのは端末の中の記録だけで、見ていない用事までは分からない
 * (`NEXT_ACTIONS_SCOPE_NOTE` が画面でそう述べる)。
 */
import type { SecurityCheck } from '../../shared/dbSecurityPosture';
import { goalMissingNote, goalPaceLine, goalPlanGap, goalPlanReachText, goalStatusLine, type GrossProfitGoalProgress } from '../../shared/grossProfitGoal';
import type { ServiceId } from '../../shared/serviceId';
import { assignmentImbalanceNote, overStatutoryNote, type AssignmentLoad } from '../../shared/workAssignment';
import { effectiveClaimLevel } from './claimCases';
import type { DailyCheckGap } from './dailyChecks';
import type { CycleStall } from './fundCycle';
import { MAX_PROJECT_NAME_CHARS, type ProjectBudgetAlert, type ProjectDueAlert, type ProjectIssueAlert } from './projects';
import { displayField } from '../../shared/apiResponse';
import { permitDaysText, type FoodPermitAlert } from './foodBusiness';
import { deadlineDaysText, type DeadlineAlert, type DeadlineLevel } from './deadlineCalendar';
import { hydroponicsCapacityGap, hydroponicsCapacityText, type HydroponicsCapacity } from './goalPlan';
import { monthClosePendingLabels, type MonthClose } from './monthClose';
import {
  SALES_GAP_QUIET_AFTER_DAYS,
  WEEKLY_NUMBERS_QUIET_AFTER_WEEKS,
  type ImprovementWait,
  type OpenConsultations,
  type SalesRecordGap,
  type WeeklyNumbersGap,
} from './openLoops';
import { securityFixTarget, type SettingsPanelKey } from './securityFixTargets';
import type { FoodViewKey, OverviewViewKey, SecurityViewKey, KpiViewKey } from './screenViews';
import type { TrendAlerts } from './trendAlerts';

/** 急ぎ (今日のうちに) か、早めに (今週のうちに) か。 */
export type NextActionLevel = 'now' | 'soon';

export const NEXT_ACTION_LEVEL_LABEL: Readonly<Record<NextActionLevel, string>> = Object.freeze({
  now: '急ぎ',
  soon: '早めに',
});

/**
 * 用事の種類 (2026-12-10)。
 * - 定量: 数字を見て、どうするかを決める用事 (目標への遅れ・売上の下落・割当の時間 ほか)。
 * - 判断: 数字ではなく、相手や責任者と話して決める用事 (苦情)。
 * - 定型: 開いた画面の手順どおりに済ませる用事 (記録を入れる・印を付ける・設定する ほか)。
 */
export type NextActionKind = 'measure' | 'judge' | 'routine';

export const NEXT_ACTION_KIND_LABEL: Readonly<Record<NextActionKind, string>> = Object.freeze({
  measure: '定量',
  judge: '判断',
  routine: '定型',
});

/**
 * 定量の用事で見る数字の名前を、規則の名前 (`NextAction.id`) から引く。定量でなければ null。
 * 定量に数えるのは「数字を見ないと次の手が決まらない」用事だけ —— だから見る数字を必ず名乗る
 * (名乗れない用事は定量ではない)。
 */
export function nextActionMeasure(id: string): string | null {
  switch (id) {
    case 'goal-behind':
      return '粗利のペース';
    case 'goal-plan-short':
      return '見込みの月の粗利';
    case 'goal-capacity-short':
      return '試算の出荷株数';
    case 'improvement-stopped':
      return 'KPI 実績の利益率';
    case 'assignments-over':
    case 'assignments-skew':
      return '週あたりの割当時間';
    case 'trend-revenue':
      return '売上の推移';
    case 'projects-over-budget':
      return '予算と使ったお金の差';
    default:
      return null;
  }
}

/**
 * 用事の種類を、規則の名前から決める。見る数字が在れば定量・苦情は判断・それ以外は定型。
 * 規則を足したら `nextActions.test.ts` の一覧 (全部の id × 種類) に足す —— 一覧に無い id は検査が落とす。
 */
export function nextActionKind(id: string): NextActionKind {
  if (nextActionMeasure(id) !== null) return 'measure';
  return id === 'claims-harassment' || id === 'claims-open' ? 'judge' : 'routine';
}

/** 札の字 —— 定量は見る数字も添える (「定量 · 売上の推移」)。 */
export function nextActionKindBadge(id: string): string {
  const measure = nextActionMeasure(id);
  const label = NEXT_ACTION_KIND_LABEL[nextActionKind(id)];
  return measure === null ? label : `${label} · ${measure}`;
}

export interface NextAction {
  /** 規則の名前 (同じ規則は 1 度に 1 件だけ出す)。 */
  readonly id: string;
  readonly level: NextActionLevel;
  /** 何が起きているか。 */
  readonly title: string;
  /** なぜやるのか・やると何が変わるか。 */
  readonly why: string;
  /** 開く画面。 */
  readonly target: ServiceId;
  /**
   * 開いた画面の中の面・欄。設定画面なら欄 (`SettingsPanelKey`)、経営サマリーなら今月の見通しの面
   * (`OVERVIEW_VIEWS` の鍵 —— `data/screenViews.ts`)。読めない鍵は画面が無視する。
   */
  readonly view?: SettingsPanelKey | OverviewViewKey | FoodViewKey | SecurityViewKey | KpiViewKey;
}

export interface NextActionInputs {
  /** 苦情の記録 (保管層の行のまま)。 */
  readonly claimRows: readonly Readonly<Record<string, unknown>>[];
  /** セキュリティ診断の「利用者が今できる」未達の項目。 */
  readonly securityChecks: readonly SecurityCheck[];
  /** 粗利の目標の進み具合 (算定できなければ null)。 */
  readonly goal: GrossProfitGoalProgress | null;
  /** KPI 実績の連続下落。 */
  readonly trend: TrendAlerts;
  /** 連続下落を知らせ始める期数 (経営サマリーのしきい値と同じ値を渡す)。 */
  readonly declineWarnStreak: number;
  /** 先月の締めの進み具合 (`monthClose.ts`。算定できなければ null)。 */
  readonly monthClose: MonthClose | null;
  /** 完了になっていない士業への相談 (`openLoops.ts`)。 */
  readonly consultations: OpenConsultations;
  /** KPI 改善サイクルの途中 (`openLoops.ts`。途中でなければ null)。 */
  readonly improvement: ImprovementWait;
  /** 期限のカレンダーの、知らせる段階に入った期限 (無ければ `null`)。 */
  readonly deadline: DeadlineAlert | null;
  /** 見張りアシスタントの週ごとの数字の書き忘れ (`openLoops.ts`。無ければ `null`)。 */
  readonly weeklyNumbers: WeeklyNumbersGap | null;
  /** 業務の割当の集計 (`shared/workAssignment.ts` の `assignmentLoad`。チームの画面と同じ 1 つ)。 */
  readonly assignments: AssignmentLoad;
  /** 売上の記録の止まり (`openLoops.ts`。無ければ `null`)。 */
  readonly salesGap: SalesRecordGap | null;
  /** 水耕栽培の試算の出荷能力 (`goalPlan.ts` の `hydroponicsCapacityFrom`。試算が無ければ `null`)。 */
  readonly hydroponics: HydroponicsCapacity | null;
  /** 食品の営業許可・届出の期限 (`foodBusiness.ts` の `foodPermitAlert`。知らせる物が無ければ `null`)。 */
  readonly foodPermit: FoodPermitAlert | null;
  /** 毎日の点検の、今日ぶんの記録がまだの様子 (`dailyChecks.ts` の `dailyCheckGap`。知らせる物が無ければ `null`)。 */
  readonly dailyCheck: DailyCheckGap | null;
  /** プロジェクトの、期限を過ぎた・今日が期限のタスク (`projects.ts` の `projectDueAlert`。無ければ `null`)。 */
  readonly projectDue: ProjectDueAlert | null;
  /** プロジェクトの、対応の期限を過ぎた・今日が期限の困りごと (`projectIssueAlert`。無ければ `null`)。 */
  readonly projectIssues: ProjectIssueAlert | null;
  /** 使ったお金が予算を超えたプロジェクト (`projectBudgetAlert`。無ければ `null`)。 */
  readonly projectBudget: ProjectBudgetAlert | null;
  /** 資金計画の、終わった月の輪の止まり (`fundCycle.ts` の `cycleStall`。止まっていなければ `null`)。 */
  readonly fundCycle: CycleStall | null;
}

export interface NextActions {
  readonly actions: readonly NextAction[];
  /** 上限で切って出さなかった件数。 */
  readonly hidden: number;
  /** 段階ごとの件数 (上限で切った分も数える)。 */
  readonly counts: Readonly<Record<NextActionLevel, number>>;
}

/** 1 度に出す件数。多すぎる一覧は読まれない。 */
export const MAX_NEXT_ACTIONS = 5;

export const NEXT_ACTIONS_EMPTY_NOTE = '今すぐやることは見つかりませんでした。';

export const NEXT_ACTIONS_SCOPE_NOTE =
  'この一覧は、端末の中の記録 (苦情の記録・セキュリティ診断・粗利の目標と見込み・水耕栽培の試算・月の締め・士業への相談・KPI 実績と改善サイクル・期限のカレンダー・見張りアシスタントの週ごとの数字・業務の割当・売上の記録・食品の営業許可と届出の期限・毎日の点検の記録・プロジェクトのタスクの期限) だけを見て並べています。ここに出ない用事までは分かりません。';

const isOpen = (r: Readonly<Record<string, unknown>>): boolean => r.status !== 'closed';

function claimHarassment(i: NextActionInputs): NextAction | null {
  const n = i.claimRows.filter((r) => isOpen(r) && effectiveClaimLevel(r) === 'harassment').length;
  if (n === 0) return null;
  return {
    id: 'claims-harassment',
    level: 'now',
    title: `カスハラの疑いがある苦情が ${n} 件、終了になっていません`,
    why: '担当者 1 人に抱えさせず、責任者へ引き継ぐか・対応を打ち切るかを決めます。',
    target: 'claims',
  };
}

function securityCritical(i: NextActionInputs): NextAction | null {
  const c = i.securityChecks.find((x) => x.severity === 'critical');
  if (c === undefined) return null;
  const view = securityFixTarget(c.id);
  const base = {
    id: 'security-critical',
    level: 'now',
    title: `守りの最重要の項目が未達です: ${c.label}`,
    why: '端末を失くしたり覗かれたりしたときに、売上や顧客の記録を読まれないようにします。',
  } as const;
  // 設定で直せない項目はセキュリティの画面の「この端末の守り」(記録の保管庫の診断) の面で開く。
  return view === null ? { ...base, target: 'security', view: 'device' } : { ...base, target: 'settings', view };
}

function deadlineAction(i: NextActionInputs, level: DeadlineLevel): NextAction | null {
  const a = i.deadline;
  if (a === null || a.deadline.level !== level) return null;
  const d = a.deadline;
  const others = a.others === 0 ? '' : `ほかに ${a.others} 件の期限が近づいています。`;
  return {
    id: `deadline-${level}`,
    level,
    title: `${d.daysLeft < 0 ? '期限を過ぎています' : '期限が近づいています'}: ${d.title} — ${d.date} (${deadlineDaysText(d.daysLeft)})`,
    why: `${d.note ?? ''}${others}済ませたら、経営サマリーの「期限のカレンダー」で済んだ印を付けると、ここから消えます。`,
    target: 'overview',
    view: 'deadlines',
  };
}

/** 期限まで日が無い (急ぎ)。守りの最重要のすぐ後に置く。 */
function deadlineUrgent(i: NextActionInputs): NextAction | null {
  return deadlineAction(i, 'now');
}

/** 期限が近い (早めに)。月の締めの後に置く。 */
function deadlineSoon(i: NextActionInputs): NextAction | null {
  return deadlineAction(i, 'soon');
}

function goalMissing(i: NextActionInputs): NextAction | null {
  const why = i.goal === null ? null : goalMissingNote(i.goal);
  if (why === null) return null;
  return { id: 'goal-missing', level: 'now', title: '粗利の目標の期間に、実績が未入力の月があります', why, target: 'kpi' };
}

function goalBehind(i: NextActionInputs): NextAction | null {
  const g = i.goal;
  if (g === null || g.phase !== 'running' || !(g.paceGap < 0)) return null;
  const pace = goalPaceLine(g);
  if (pace === null) return null;
  return { id: 'goal-behind', level: 'soon', title: '粗利が目標のペースに届いていません', why: pace + goalStatusLine(g), target: 'overview', view: 'goal' };
}

/**
 * 開業前の見込み (粗利の目標の枠で入れる月の粗利) では、月あたりに要る粗利に届かない (2026-12-11)。
 * 比べる組と文は目標の枠と同じ 1 つ (`goalPlanGap` / `goalPlanReachText`) —— 届くときはその文が「届きます」になるので出さない。
 * 期間が終わった後は月あたりに要る額が無いので出ない。
 */
function goalPlanShort(i: NextActionInputs): NextAction | null {
  const gap = i.goal === null ? null : goalPlanGap(i.goal);
  if (gap === null || gap.plan >= gap.need) return null;
  return {
    id: 'goal-plan-short',
    level: 'soon',
    title: '見込みの月の粗利では、粗利の目標に届きません',
    why: `${goalPlanReachText(gap)}見込みは経営サマリーの「粗利の目標」の枠で直せます。`,
    target: 'overview',
    view: 'goal',
  };
}

/**
 * 水耕栽培の試算の出荷株数では、粗利の目標に要る株数に届かない (2026-12-12)。
 * 比べる組と文は経営サマリーの「粗利の目標」の枠と同じ 1 つ (`hydroponicsCapacityGap` / `hydroponicsCapacityText`)。
 * 件数を株として読めるとき (見込みの単価が試算の販売単価と同じとき) だけ出る —— 実績の単価で割った件数は注文の数である。
 */
function goalCapacityShort(i: NextActionInputs): NextAction | null {
  const g = i.goal;
  if (g === null) return null;
  const gap = hydroponicsCapacityGap(g, i.hydroponics);
  if (gap === null || gap.cap >= gap.need) return null;
  return {
    id: 'goal-capacity-short',
    level: 'soon',
    title: '水耕栽培の試算の出荷では、粗利の目標に要る株数に届きません',
    why: `${hydroponicsCapacityText(gap)}試算は経営サマリーの「水耕栽培の試算」の枠で直せます。`,
    target: 'overview',
    view: 'goal',
  };
}

function claimsOpen(i: NextActionInputs): NextAction | null {
  const n = i.claimRows.filter((r) => isOpen(r) && effectiveClaimLevel(r) !== 'harassment').length;
  if (n === 0) return null;
  return {
    id: 'claims-open',
    level: 'soon',
    title: `終了になっていない苦情が ${n} 件あります`,
    why: '返金や解約で粗利を失わないよう、早く片付けます。',
    target: 'claims',
  };
}

function backup(i: NextActionInputs): NextAction | null {
  const c = i.securityChecks.find((x) => securityFixTarget(x.id) === 'encrypted-copy');
  if (c === undefined) return null;
  return {
    id: 'backup',
    level: 'soon',
    title: `記録の控えが足りていません: ${c.label}`,
    why: '端末が壊れても、売上や苦情の記録を戻せるようにします。',
    target: 'settings',
    view: 'encrypted-copy',
  };
}

function monthCloseLeft(i: NextActionInputs): NextAction | null {
  const c = i.monthClose;
  // 売上の記録も KPI 実績も無い月は、まだ締める物が無い (起業前に毎日「残っています」と言わない)。
  if (c === null || !c.started || c.done === c.steps.length) return null;
  return {
    id: 'month-close',
    level: 'soon',
    title: `${c.month} の締めが、あと ${c.steps.length - c.done} 項目残っています`,
    why: `残り: ${monthClosePendingLabels(c)}`,
    target: 'overview',
    view: 'month-close',
  };
}

function consultationsOpen(i: NextActionInputs): NextAction | null {
  const c = i.consultations;
  if (c.count === 0 || c.target === null) return null;
  const oldest = c.oldest === null ? '' : `いちばん古いのは ${c.oldest.date} の「${c.oldest.topic}」です。`;
  return {
    id: 'consultations-open',
    level: 'soon',
    title: `士業への相談が ${c.count} 件、完了になっていません`,
    why: oldest + '済んだ相談を「完了」に変えると、ここから消えます。',
    target: c.target,
  };
}

function improvementLoop(i: NextActionInputs): NextAction | null {
  const w = i.improvement;
  if (w === null) return null;
  if (w.kind === 'stopped') {
    return { id: 'improvement-stopped', level: 'soon', title: 'KPI の改善サイクルが止まっています', why: w.reason, target: 'kpi', view: 'improve' };
  }
  return {
    id: 'improvement-await',
    level: 'soon',
    title: `選んだ打ち手の結果を見るには、${w.period} の KPI 実績が要ります`,
    why: '実績を入れると、打ち手が見込みどおり効いたかを判定します。',
    target: 'kpi',
  };
}

/** 業務の割当 —— 法定労働時間を超える人が居ればそれを、居なければ偏りを知らせる (文はチームの画面と同じ物)。 */
function assignmentsLoad(i: NextActionInputs): NextAction | null {
  const over = overStatutoryNote(i.assignments);
  const skew = assignmentImbalanceNote(i.assignments);
  if (over !== null) {
    return {
      id: 'assignments-over',
      level: 'soon',
      title: '業務の割当どおりに働くと、週の法定労働時間を超える人がいます',
      why: over + (skew ?? ''),
      target: 'team',
    };
  }
  if (skew === null) return null;
  return { id: 'assignments-skew', level: 'soon', title: '業務の割当の時間が、1 人に偏っています', why: skew, target: 'team' };
}

function trendDecline(i: NextActionInputs): NextAction | null {
  const r = i.trend.revenue;
  // 保存値のしきい値が数として読めないとき (比べが偽) は知らせない —— 経営サマリーの判定と同じ側へ倒す。
  if (r.streak < 1 || !(r.streak >= i.declineWarnStreak)) return null;
  const drop = r.dropFromPeakPct === null ? '' : `下がり始める前から ${r.dropFromPeakPct}% 減っています。`;
  return {
    id: 'trend-revenue',
    level: 'soon',
    title: `売上が ${r.streak} 期つづけて前の期を下回っています`,
    why: `${drop}どの月から・何が減ったかを確かめます。`,
    target: 'kpi',
  };
}

function salesGap(i: NextActionInputs): NextAction | null {
  const g = i.salesGap;
  if (g === null) return null;
  return {
    id: 'sales-gap',
    level: 'soon',
    title: `売上の記録が ${g.days} 日、止まっています`,
    why: `最後の売上の記録は ${g.lastDate} です。入れ忘れが在れば、まとめて入れると月の締めと粗利の目標に届きます。売上が無かっただけなら、そのままで構いません (${SALES_GAP_QUIET_AFTER_DAYS} 日を過ぎると、この知らせは出なくなります)。`,
    target: 'sales',
  };
}

function weeklyNumbers(i: NextActionInputs): NextAction | null {
  const g = i.weeklyNumbers;
  if (g === null) return null;
  const more = g.missed === 1 ? '' : `記録が ${g.missed} 週ぶん抜けています。`;
  return {
    id: 'weekly-numbers',
    level: 'soon',
    title: `先週 (${g.week} の週) の数字が、まだ記録されていません`,
    why: `最後の記録は ${g.lastRecorded} の週です。${more}エックス・広告・アナリティクスの数字を写すと、前の週と比べた週次レポートが出ます。${WEEKLY_NUMBERS_QUIET_AFTER_WEEKS} 週より長くあくと、この知らせは出なくなります。`,
    target: 'watch',
  };
}

function goalBefore(i: NextActionInputs): NextAction | null {
  const g = i.goal;
  if (g === null || g.phase !== 'before') return null;
  return {
    id: 'goal-before',
    level: 'soon',
    title: `粗利の目標は ${g.firstPeriod} に始まります`,
    why:
      g.unitPriceSource === 'plan'
        ? '始まる前に売上の記録を 1 件入れてみると、見込みではなく実績の受注単価で、月あたりに要る件数を逆算し直します。'
        : '始まる前に売上の記録を 1 件入れてみると、受注単価が出て、月あたりに要る件数まで逆算できます。',
    target: 'sales',
  };
}

function foodPermitAction(i: NextActionInputs, level: 'now' | 'soon'): NextAction | null {
  const a = i.foodPermit;
  if (a === null || a.level !== level) return null;
  const others = a.others === 0 ? '' : `ほかに ${a.others} 件の期限が近づいています。`;
  return {
    id: `food-permit-${level}`,
    level,
    title: `営業許可・届出の${permitDaysText(a.daysLeft)}: ${a.name}`,
    why: `期限が切れたまま営業すると、許可の無い営業になりえます。更新の手続きを保健所で確かめます。${others}`,
    target: 'food',
    view: 'permits',
  };
}

const foodPermitNow = (i: NextActionInputs): NextAction | null => foodPermitAction(i, 'now');
const foodPermitSoon = (i: NextActionInputs): NextAction | null => foodPermitAction(i, 'soon');

/** 今日の点検がまだ (項目を決めていて、最近まで記録を続けていた人にだけ知らせる)。 */
function dailyCheckToday(i: NextActionInputs): NextAction | null {
  const g = i.dailyCheck;
  if (g === null) return null;
  const last = g.days === 1 ? `昨日 (${g.lastDate})` : ` ${g.days} 日前 (${g.lastDate})`;
  return {
    id: 'daily-check',
    level: 'soon',
    title: `今日の点検がまだです (${g.items} 項目)`,
    why: `最後の記録は${last} です。確かめた項目に印を付けて記録すると、毎月の振り返りと記録用紙に残ります。`,
    target: 'daily-checks',
  };
}

/** プロジェクトのタスクの期限 (過ぎた・今日)。続けないプロジェクトの止め方も言う —— 言わないと、いつまでも出続ける。 */
function projectsDue(i: NextActionInputs): NextAction | null {
  const p = i.projectDue;
  if (p === null) return null;
  const parts = [p.over === 0 ? '' : `期限を過ぎたタスク ${p.over} 件`, p.today === 0 ? '' : `今日が期限のタスク ${p.today} 件`].filter((x) => x !== '');
  const name = projectName;
  return {
    id: 'projects-due',
    level: 'now',
    title: `プロジェクトに、${parts.join('・')}があります`,
    why: `いちばん早い物は「${name(p.task)}」（${name(p.project)}）です。終わっていれば状態を「完了」に、延ばすなら期限を直します。続けないプロジェクトは、状態を「止めている」にするとここに出ません。`,
    target: 'projects',
  };
}

function projectName(v: string): string {
  return displayField(v, MAX_PROJECT_NAME_CHARS) || '(名前が読めません)';
}

/** プロジェクトの困りごとの、対応の期限 (過ぎた・今日)。 */
function projectIssuesDue(i: NextActionInputs): NextAction | null {
  const p = i.projectIssues;
  if (p === null) return null;
  const parts = [p.over === 0 ? '' : `対応の期限を過ぎた困りごと ${p.over} 件`, p.today === 0 ? '' : `今日が対応の期限の困りごと ${p.today} 件`].filter((x) => x !== '');
  return {
    id: 'projects-issues-due',
    level: 'now',
    title: `プロジェクトに、${parts.join('・')}があります`,
    why: `いちばん早い物は「${projectName(p.issue)}」（${projectName(p.project)}）です。解決していれば状態を「解決」に、まだなら「いつまでに」を直します。`,
    target: 'projects',
  };
}

/** 使ったお金が予算を超えたプロジェクト。 */
function projectsOverBudget(i: NextActionInputs): NextAction | null {
  const p = i.projectBudget;
  if (p === null) return null;
  const others = p.projects === 1 ? '' : `ほかに ${p.projects - 1} 件あります。`;
  return {
    id: 'projects-over-budget',
    level: 'soon',
    title: `使ったお金が予算を超えたプロジェクトが ${p.projects} 件あります`,
    why: `いちばん大きく超えているのは「${projectName(p.project)}」で、${Math.round(p.over).toLocaleString('ja-JP')} 円の超過です。${others}残りの使い道を見直すか、予算を直します。`,
    target: 'projects',
  };
}

/** 資金計画の輪 (計画と実績) の止まり。やめ方も言う —— 言わないと、いつまでも出続ける。 */
function fundCycleStalled(i: NextActionInputs): NextAction | null {
  const c = i.fundCycle;
  if (c === null) return null;
  return {
    id: 'fund-cycle-stalled',
    level: 'soon',
    title: `資金計画の ${c.label} の輪が止まっています`,
    why: `次は「${c.next}」です。回し終えると、次の月の輪へ進みます。輪を回さないなら、資金計画の「1 か月目 (開業の月)」を空にすると、ここに出ません。`,
    target: 'fund-plan',
  };
}

/** 規則 (上が先)。順位はこの並びで決まる。 */
const RULES: readonly ((i: NextActionInputs) => NextAction | null)[] = [
  claimHarassment,
  securityCritical,
  deadlineUrgent,
  foodPermitNow,
  projectsDue,
  projectIssuesDue,
  goalMissing,
  goalBehind,
  goalPlanShort,
  goalCapacityShort,
  claimsOpen,
  projectsOverBudget,
  backup,
  monthCloseLeft,
  fundCycleStalled,
  deadlineSoon,
  foodPermitSoon,
  dailyCheckToday,
  consultationsOpen,
  improvementLoop,
  assignmentsLoad,
  trendDecline,
  salesGap,
  weeklyNumbers,
  goalBefore,
];

/** 規則の数 (検査が「全部の規則を通した」を確かめるのに使う)。 */
export const NEXT_ACTION_RULE_COUNT = RULES.length;

export function nextActions(input: NextActionInputs): NextActions {
  const all = RULES.map((rule) => rule(input)).filter((a) => a !== null);
  const now = all.filter((a) => a.level === 'now').length;
  return {
    actions: all.slice(0, MAX_NEXT_ACTIONS),
    hidden: Math.max(all.length, MAX_NEXT_ACTIONS) - MAX_NEXT_ACTIONS,
    counts: { now, soon: all.length - now },
  };
}

/**
 * 一覧の先頭に置くまとめの 1 文 —— 段階ごとの件数 (上限で切った分も数える)。
 * 1 件も無ければ null (そのときは `NEXT_ACTIONS_EMPTY_NOTE` が出る)。
 * 最初の 1 件の名前は言わない (2026-12-12) —— すぐ下の一覧の先頭がその 1 件で、同じ文を 2 度読ませていた。
 */
export function nextActionsSummary(n: NextActions): string | null {
  if (n.actions.length === 0) return null;
  const { now, soon } = n.counts;
  const later = `早めに片付けたい用事が ${soon} 件あります。`;
  if (now === 0) return `急ぎの用事は無く、${later}`;
  return soon === 0 ? `急ぎの用事が ${now} 件あります。` : `急ぎの用事が ${now} 件、${later}`;
}

function kindAdvice(kind: NextActionKind): string {
  if (kind === 'routine') return '定型は手順どおりに続けて片付けます。';
  return kind === 'measure' ? '定量は数字を見てから決めます。' : '判断は相手や責任者と話してから決めます。';
}

/**
 * 一覧に出ている用事の内訳を述べる 1 文 (1 件も無ければ null)。
 * 数えるのは画面に出ている分だけ (上限で切った分は「ほかに N 件」が別に述べる)。
 * 0 件の種類は名乗らず、進め方の文も在る種類の分だけ出す。
 */
export function nextActionsKindNote(n: NextActions): string | null {
  if (n.actions.length === 0) return null;
  const order: readonly NextActionKind[] = ['routine', 'measure', 'judge'];
  const present = order.map((kind) => ({ kind, count: n.actions.filter((a) => nextActionKind(a.id) === kind).length })).filter(
    (k) => k.count > 0,
  );
  const parts = present.map((k) => `${NEXT_ACTION_KIND_LABEL[k.kind]} ${k.count} 件`).join('・');
  return `この一覧の内訳: ${parts}。${present.map((k) => kindAdvice(k.kind)).join('')}`;
}

/** 切った件数を述べる文 (0 件なら null)。 */
export function nextActionsHiddenNote(n: NextActions): string | null {
  return n.hidden === 0 ? null : `ほかに ${n.hidden} 件あります (上の用事が片付くと、ここに出ます)。`;
}
