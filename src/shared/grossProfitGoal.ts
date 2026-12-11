/**
 * 粗利の目標 —— 「起業から半年で粗利 5,000 万円」のような目標を、実績と突き合わせて逆算する (2026-12-09)。
 *
 * 3 つの記録を 1 本につなぐ:
 *   売上集計 (平均受注単価) → 経営指標の実績 (月ごとの売上と売上原価 = 粗利) → 目標 (残りと、月あたりに要る額)
 *
 * 出すのは**差と逆算**だけである —— 残りの粗利・月あたりに要る粗利・その粗利率なら要る売上・その単価なら要る件数。
 * 達成を約束する道具ではない (画面もそう述べる)。
 *
 * ## 決めたこと
 * - **実績が無い月は 0 円と数えない。** 「未入力」として別に数え、月ごとの表にもそう出す
 *   (0 円と刷ると「その月は売れなかった」という事実の主張になる)。
 * - **粗利率は期間内の実績から取る。** 実績が無い・粗利が 0 以下なら算定しない (`null`) —— 率を仮に置かない。
 * - 目標・期間・開始月は数値パラメータの台帳 (`shared/parameters.ts`) が持ち、設定画面で変えられる。
 * - **開業前の見込み (粗利率・単価) は、実績が無い間だけ使う** (2026-12-11)。実績の粗利率・平均受注単価が
 *   在れば必ずそちらを使い、どちらを使ったかを `marginSource` / `unitPriceSource` で返す (画面がそう名乗る)。
 *   見込みは利用者が入れた前提であって事実ではない —— 入れていなければ今までどおり算定しない。
 *   見込みの値は呼び手が正の数へ選別してから渡す (`renderer/data/goalPlan.ts`)。
 */

import { isoMonthOf } from './isoDate';
import { jpyWhole } from './formatters';

/** 既定の目標額 (円)。 */
export const GROSS_PROFIT_GOAL_YEN = 50_000_000;
/** 既定の期間 (か月)。 */
export const GROSS_PROFIT_GOAL_MONTHS = 6;
/** 既定の開始年。 */
export const GROSS_PROFIT_GOAL_START_YEAR = 2027;
/** 既定の開始月 (1〜12)。 */
export const GROSS_PROFIT_GOAL_START_MONTH = 1;

export interface GrossProfitGoalParams {
  readonly goalYen: number;
  readonly months: number;
  readonly startYear: number;
  readonly startMonth: number;
}

export const DEFAULT_GROSS_PROFIT_GOAL_PARAMS: GrossProfitGoalParams = Object.freeze({
  goalYen: GROSS_PROFIT_GOAL_YEN,
  months: GROSS_PROFIT_GOAL_MONTHS,
  startYear: GROSS_PROFIT_GOAL_START_YEAR,
  startMonth: GROSS_PROFIT_GOAL_START_MONTH,
});

/** 開業前の見込み (呼び手が選別した正の数だけ。無ければ `null`)。 */
export interface GoalPlanRatios {
  /** 見込みの粗利率 (0 より大きく 1 以下)。 */
  readonly marginRatio: number | null;
  /** 見込みの単価 (1 件あたりの売上・円・正の数)。 */
  readonly unitPrice: number | null;
  /** 見込みの月の粗利 (円・正の数)。目標に届くかを比べるだけで、累計には足さない。 */
  readonly monthlyGross: number | null;
}

export const NO_GOAL_PLAN: GoalPlanRatios = Object.freeze({ marginRatio: null, unitPrice: null, monthlyGross: null });

/** 逆算に使った率・単価の出どころ。`null` は使える物が無く算定していない。 */
export type GoalFigureSource = 'actual' | 'plan' | null;

/** 目標の期間に入る月 (`YYYY-MM`) を、開始月から順に返す。 */
export function goalPeriods(p: GrossProfitGoalParams): string[] {
  const out: string[] = [];
  for (let i = 0; i < p.months; i += 1) {
    const index = p.startMonth - 1 + i;
    const year = p.startYear + Math.floor(index / 12);
    const month = (index % 12) + 1;
    out.push(`${year}-${String(month).padStart(2, '0')}`);
  }
  return out;
}

/** 実績 1 行 (経営指標の実績のうち、ここで使う 3 欄)。数は呼び手が読める行だけに絞ってから渡す。 */
export interface GoalActualRow {
  readonly period: string;
  readonly revenue: number;
  readonly cogs: number;
}

/** 期間の 1 か月。`grossProfit` が `null` なら実績が未入力。 */
export interface GoalMonth {
  readonly period: string;
  readonly grossProfit: number | null;
  /** その月までの粗利の累計 (未入力の月は足さない)。 */
  readonly cumulative: number;
}

/** 今日が期間のどこに在るか。 */
export type GoalPhase = 'before' | 'running' | 'ended';

export interface GrossProfitGoalProgress {
  readonly goalYen: number;
  readonly firstPeriod: string;
  readonly lastPeriod: string;
  readonly phase: GoalPhase;
  readonly months: readonly GoalMonth[];
  /** 期間内の粗利の累計。 */
  readonly achieved: number;
  /** 目標までの残り (達成済みなら 0)。 */
  readonly remaining: number;
  readonly reached: boolean;
  /** 今月以降で、まだ実績が無い月の数。 */
  readonly monthsLeft: number;
  /** 先月までで、実績が未入力の月。 */
  readonly missingPastPeriods: readonly string[];
  /** 残りを残りの月で割った額。達成済み・残りの月が無いなら `null`。 */
  readonly requiredPerMonth: number | null;
  /** 期間内の粗利率 (0〜1)。売上が無い・粗利が 0 以下なら `null`。 */
  readonly grossMarginRatio: number | null;
  /** 売上高の逆算に使った粗利率 (実績が在れば実績・無ければ見込み)。 */
  readonly marginRatioUsed: number | null;
  readonly marginSource: GoalFigureSource;
  /** 件数の逆算に使った単価 (平均受注単価が正なら実績・無ければ見込み)。 */
  readonly unitPriceUsed: number | null;
  readonly unitPriceSource: GoalFigureSource;
  /** 見込みの月の粗利 (入れていなければ `null`)。 */
  readonly planMonthlyGross: number | null;
  /** その粗利率で、月あたりに要る売上高。 */
  readonly requiredRevenuePerMonth: number | null;
  /** その平均受注単価で、月あたりに要る受注件数 (切り上げ)。 */
  readonly requiredOrdersPerMonth: number | null;
  /** 先月までを均等割りで進めたときの目安 (目標 × 過ぎた月 ÷ 期間)。 */
  readonly expectedByNow: number;
  /** 累計 − 目安。正なら先行、負なら不足。 */
  readonly paceGap: number;
}

/**
 * 目標に対する進み具合と逆算。
 *
 * @param rows 経営指標の実績 (読める行だけ)。期間の外の月は使わない。
 * @param today 今日 (`YYYY-MM-DD`)。暦に無い日付なら `null` を返す。
 * @param aov 売上集計の平均受注単価 (記録が無ければ `null`)。
 * @param plan 開業前の見込み。実績の粗利率・単価が無い間だけ使う。
 */
export function grossProfitGoalProgress(
  rows: readonly GoalActualRow[],
  today: string,
  aov: number | null,
  p: GrossProfitGoalParams = DEFAULT_GROSS_PROFIT_GOAL_PARAMS,
  plan: GoalPlanRatios = NO_GOAL_PLAN,
): GrossProfitGoalProgress | null {
  const current = isoMonthOf(today);
  const periods = goalPeriods(p);
  if (current === null || periods.length === 0) return null;
  const firstPeriod = periods[0]!;
  const lastPeriod = periods[periods.length - 1]!;

  const grossByPeriod = new Map<string, number>();
  const revenueByPeriod = new Map<string, number>();
  for (const r of rows) {
    const gross = grossByPeriod.get(r.period);
    const revenue = revenueByPeriod.get(r.period);
    grossByPeriod.set(r.period, gross === undefined ? r.revenue - r.cogs : gross + r.revenue - r.cogs);
    revenueByPeriod.set(r.period, revenue === undefined ? r.revenue : revenue + r.revenue);
  }

  const months: GoalMonth[] = [];
  const missingPastPeriods: string[] = [];
  let achieved = 0;
  let revenue = 0;
  let monthsLeft = 0;
  let elapsed = 0;
  for (const period of periods) {
    const gross = grossByPeriod.get(period);
    const past = period < current;
    if (past) elapsed += 1;
    if (gross === undefined) {
      if (past) missingPastPeriods.push(period);
      else monthsLeft += 1;
      months.push({ period, grossProfit: null, cumulative: achieved });
      continue;
    }
    achieved += gross;
    revenue += revenueByPeriod.get(period)!;
    months.push({ period, grossProfit: gross, cumulative: achieved });
  }

  const reached = achieved >= p.goalYen;
  const remaining = reached ? 0 : p.goalYen - achieved;
  const requiredPerMonth = reached || monthsLeft === 0 ? null : remaining / monthsLeft;
  const grossMarginRatio = revenue > 0 && achieved > 0 ? achieved / revenue : null;
  const marginRatioUsed = grossMarginRatio ?? plan.marginRatio;
  const marginSource: GoalFigureSource = grossMarginRatio !== null ? 'actual' : plan.marginRatio !== null ? 'plan' : null;
  const requiredRevenuePerMonth =
    requiredPerMonth === null || marginRatioUsed === null ? null : requiredPerMonth / marginRatioUsed;
  // 単価が無い (`null`) は非有限の代表値 NaN に倒し、「正の数でなければ実績を使わない」の 1 つの判定に任せる
  // (null を別に確かめると、同じ答えを出す判定が 2 つ並ぶ)。
  const actualPrice = aov ?? Number.NaN;
  const unitPriceUsed = actualPrice > 0 ? actualPrice : plan.unitPrice;
  const unitPriceSource: GoalFigureSource = actualPrice > 0 ? 'actual' : plan.unitPrice !== null ? 'plan' : null;
  const requiredOrdersPerMonth =
    requiredRevenuePerMonth === null || unitPriceUsed === null ? null : Math.ceil(requiredRevenuePerMonth / unitPriceUsed);
  const expectedByNow = (p.goalYen * elapsed) / periods.length;

  let phase: GoalPhase = 'running';
  if (current < firstPeriod) phase = 'before';
  else if (current > lastPeriod) phase = 'ended';

  return {
    goalYen: p.goalYen,
    firstPeriod,
    lastPeriod,
    phase,
    months,
    achieved,
    remaining,
    reached,
    monthsLeft,
    missingPastPeriods,
    requiredPerMonth,
    grossMarginRatio,
    marginRatioUsed,
    marginSource,
    unitPriceUsed,
    unitPriceSource,
    planMonthlyGross: plan.monthlyGross,
    requiredRevenuePerMonth,
    requiredOrdersPerMonth,
    expectedByNow,
    paceGap: achieved - expectedByNow,
  };
}

/** 画面の 1 行目: いまの状態と、月あたりに要る額 (端数は切り上げ —— 足りない側へ丸めない。枠の数と同じ丸め)。 */
export function goalStatusLine(g: GrossProfitGoalProgress): string {
  if (g.reached) return `目標 ${jpyWhole(g.goalYen)} を達成しました (粗利の累計 ${jpyWhole(g.achieved)})。`;
  if (g.requiredPerMonth === null) {
    return g.phase === 'ended'
      ? `期間は終わりました。目標まで ${jpyWhole(g.remaining)} 届きませんでした。`
      : `期間に残りの月はありません。目標まで ${jpyWhole(g.remaining)} 足りません。`;
  }
  const need = `残り ${jpyWhole(g.remaining)} を、残り ${g.monthsLeft} か月で —— 月あたり ${jpyWhole(Math.ceil(g.requiredPerMonth))} の粗利が要ります。`;
  return g.phase === 'before' ? `開始前です (${g.firstPeriod} 〜 ${g.lastPeriod})。${need}` : need;
}

/** 均等割りの目安との差。開始前 (過ぎた月が無い) は `null` —— 比べる物が無い。 */
export function goalPaceLine(g: GrossProfitGoalProgress): string | null {
  if (g.expectedByNow === 0 || g.reached) return null;
  const head = `先月までの目安 ${jpyWhole(g.expectedByNow)} に対して、`;
  return g.paceGap >= 0 ? `${head}${jpyWhole(g.paceGap)} 先行しています。` : `${head}${jpyWhole(0 - g.paceGap)} 不足しています。`;
}

/** 先月までに未入力の月が在るとき、その月を名指しする。無ければ `null`。 */
export function goalMissingNote(g: GrossProfitGoalProgress): string | null {
  if (g.missingPastPeriods.length === 0) return null;
  return `実績が未入力の月が ${g.missingPastPeriods.length} か月あります (${g.missingPastPeriods.join('・')})。0 円とは数えていません —— 入力すると累計に入ります。`;
}

/** 必要な売上高を算定できない理由。算定できる・要らない (達成済みほか) なら `null`。 */
export function goalRevenueBlankReason(g: GrossProfitGoalProgress): string | null {
  if (g.requiredPerMonth === null || g.requiredRevenuePerMonth !== null) return null;
  return '必要な売上高は、期間内に粗利の実績が入るか、見込みの粗利率を入れると算定します (粗利率で割ります)。';
}

/** 必要な受注件数を算定できない理由。算定できる・売上高の側が先に空なら `null` (理由は 1 つだけ言う)。 */
export function goalOrdersBlankReason(g: GrossProfitGoalProgress): string | null {
  if (g.requiredRevenuePerMonth === null || g.requiredOrdersPerMonth !== null) return null;
  return '必要な受注件数は、売上集計に記録が入るか、見込みの単価を入れると算定します (単価で割ります)。';
}

/** 逆算に使った粗利率の説明 (枠の下の小さな字)。使っていなければ `null`。 */
export function goalMarginNote(g: GrossProfitGoalProgress): string | null {
  if (g.marginRatioUsed === null) return null;
  const pct = `${(Math.round(g.marginRatioUsed * 1000) / 10).toFixed(1)}%`;
  return g.marginSource === 'actual' ? `実績の粗利率 ${pct}` : `見込みの粗利率 ${pct} (実績が入ると実績を使います)`;
}

/** 逆算に使った単価の説明。使っていなければ `null`。 */
export function goalUnitPriceNote(g: GrossProfitGoalProgress): string | null {
  if (g.unitPriceUsed === null) return null;
  return g.unitPriceSource === 'actual'
    ? `平均受注単価 ${jpyWhole(g.unitPriceUsed)}`
    : `見込みの単価 ${jpyWhole(g.unitPriceUsed)} (売上集計に記録が入ると実績を使います)`;
}

/** 見込みの月の粗利と、月あたりに要る粗利 (枠の数と同じ切り上げた額)。 */
export interface GoalPlanGap {
  readonly plan: number;
  readonly need: number;
}

/**
 * 見込みの月の粗利と月あたりに要る額の組。比べる物が無い (見込みを入れていない・月あたりに要る額が出ない) なら `null`。
 * 比べるのは枠の数と同じ切り上げた額 —— 枠と文が違う額を言わないため。「今やること」も同じ組で比べる。
 */
export function goalPlanGap(g: GrossProfitGoalProgress): GoalPlanGap | null {
  if (g.planMonthlyGross === null || g.requiredPerMonth === null) return null;
  return { plan: g.planMonthlyGross, need: Math.ceil(g.requiredPerMonth) };
}

/** 見込みの月の粗利で目標に届くかの 1 文。 */
export function goalPlanReachText(gap: GoalPlanGap): string {
  const head = `見込みの月の粗利 ${jpyWhole(gap.plan)}`;
  return gap.plan >= gap.need
    ? `${head} なら、月あたりに要る ${jpyWhole(gap.need)} に届きます (月 ${jpyWhole(gap.plan - gap.need)} の余裕)。`
    : `${head} では、月あたりに要る ${jpyWhole(gap.need)} に ${jpyWhole(gap.need - gap.plan)} 足りません。`;
}

/** 見込みの月の粗利で目標に届くか。比べる物が無ければ `null`。 */
export function goalPlanReachLine(g: GrossProfitGoalProgress): string | null {
  const gap = goalPlanGap(g);
  return gap === null ? null : goalPlanReachText(gap);
}

/** 画面の末尾の断り。 */
export const GOAL_DISCLAIMER =
  'これは目標と実績の差を示す計算です。達成を約束するものではありません —— 売上・原価の実績が入るほど、逆算は実態に近づきます。';
