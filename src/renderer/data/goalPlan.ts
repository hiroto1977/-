/**
 * 粗利の目標の「開業前の見込み」(2026-12-11 · 利用者の依頼「まだ起業していないので、後で入力できるようにして」)。
 *
 * 開業前は実績が無いので、目標の逆算 (月あたりに要る売上高・件数) が空のままになる。
 * そこで利用者が**後から**次の 4 つを入れられるようにする —— どれも任意で、空欄は「入れていない」:
 *   - 業種 (表示のためのメモ・計算には使わない)
 *   - 見込みの粗利率 (%)
 *   - 見込みの単価 (1 件あたりの売上・円)
 *   - 見込みの月の粗利 (円) —— 目標に届くかを比べるため
 *
 * 期間 (開始の年・月・か月数) と目標額は、数値パラメータの台帳 (`shared/parameters.ts`) が持つ (設定画面で変える)。
 *
 * ## 決めたこと
 * - **見込みは実績が無い間だけ使う** (`shared/grossProfitGoal.ts`)。実績が入れば必ず実績を使い、画面がどちらかを名乗る。
 * - **業種ごとの「よくある粗利率」は持たない** —— 確かめた出典の無い数字を前提として置かない。
 * - 水耕栽培の試算 (経営サマリー) から取り込むときは、試算の費用 (種苗・養液・資材・電気・人件費・減価償却・地代・その他) を
 *   **すべて売上原価とみなす** —— 植物工場ではほぼすべてが製造の費用だからで、そう断る (`HYDROPONICS_IMPORT_NOTE`)。
 *   販管費が別に在れば、本当の粗利率はこれより高い。
 * - 保存値は読むたびに選別する。読めない欄は「入れていない」へ倒す (行ごとは捨てない)。
 */
import { moreThanChars } from '../../shared/inputCeiling';
import { isFiniteNumber } from '../../shared/num';
import type { GoalPlanRatios } from '../../shared/grossProfitGoal';
import { guardNumber, readNumberOrNull, type NumSpec } from './inputGuards';

export interface GoalPlan {
  readonly industry: string | null;
  /** 見込みの粗利率 (%・0 より大きく 100 以下)。 */
  readonly marginPct: number | null;
  /** 見込みの単価 (円・正の数)。 */
  readonly unitPrice: number | null;
  /** 見込みの月の粗利 (円・正の数)。 */
  readonly monthlyGross: number | null;
}

export const EMPTY_GOAL_PLAN: GoalPlan = Object.freeze({ industry: null, marginPct: null, unitPrice: null, monthlyGross: null });

/** 業種の欄の上限 (文字)。 */
export const MAX_GOAL_INDUSTRY_CHARS = 40;

/** 円の欄の上限 (目標額の上限と同じ 10 兆円)。 */
export const MAX_GOAL_PLAN_YEN = 1e13;

export const GOAL_MARGIN_SPEC: NumSpec = {
  label: '見込みの粗利率 (%)',
  kind: 'percent',
  allowEmpty: true,
  allowZero: false,
  absent: 'null',
  refusedBy: 'save',
  min: 0,
  max: 100,
};

export const GOAL_UNIT_PRICE_SPEC: NumSpec = {
  label: '見込みの単価 (円・1 件あたりの売上)',
  kind: 'money',
  allowEmpty: true,
  allowZero: false,
  absent: 'null',
  refusedBy: 'save',
  max: MAX_GOAL_PLAN_YEN,
};

export const GOAL_MONTHLY_GROSS_SPEC: NumSpec = {
  label: '見込みの月の粗利 (円)',
  kind: 'money',
  allowEmpty: true,
  allowZero: false,
  absent: 'null',
  refusedBy: 'save',
  max: MAX_GOAL_PLAN_YEN,
};

/** 画面の欄の説明。 */
export const GOAL_PLAN_NOTE =
  'まだ実績が無い間は、ここに入れた見込みで「月あたりに要る売上高・件数」を逆算します。実績が入ると、実績を使います。'
  + 'どの欄も任意で、後から入れられます。業種はメモで、計算には使いません。';

/** 期間と目標額の置き場の説明。 */
export const GOAL_PERIOD_NOTE = '期間 (開始の年・月と、何か月か) と目標額は、設定の数値パラメータで変えられます。';

/** 水耕栽培の試算から取り込むときの断り。 */
export const HYDROPONICS_IMPORT_NOTE =
  '水耕栽培の試算から取り込むと、単価は 1 株の販売単価、粗利率と月の粗利は試算の営業利益率と営業利益になります'
  + ' (試算の費用をすべて売上原価とみなすため —— 販管費が別に在れば、本当の粗利率はこれより高くなります)。';

/** 取り込む業種の名前。 */
export const HYDROPONICS_INDUSTRY = '水耕栽培 (植物工場)';

function positive(v: unknown, max: number): number | null {
  return isFiniteNumber(v) && v > 0 && v <= max ? v : null;
}

function industryOf(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' || moreThanChars(t, MAX_GOAL_INDUSTRY_CHARS) ? null : t;
}

/** 保存値を選別する。読めない欄は `null` (入れていない)。 */
export function sanitizeGoalPlan(raw: unknown): GoalPlan {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return EMPTY_GOAL_PLAN;
  const r = raw as Record<string, unknown>;
  return {
    industry: industryOf(r.industry),
    marginPct: positive(r.marginPct, 100),
    unitPrice: positive(r.unitPrice, MAX_GOAL_PLAN_YEN),
    monthlyGross: positive(r.monthlyGross, MAX_GOAL_PLAN_YEN),
  };
}

/** 入れた見込みが 1 つも無いか。 */
export function isEmptyGoalPlan(p: GoalPlan): boolean {
  return p.industry === null && p.marginPct === null && p.unitPrice === null && p.monthlyGross === null;
}

/** 計算へ渡す形 (粗利率は 0〜1 へ)。 */
export function goalPlanRatios(p: GoalPlan): GoalPlanRatios {
  return {
    marginRatio: p.marginPct === null ? null : p.marginPct / 100,
    unitPrice: p.unitPrice,
    monthlyGross: p.monthlyGross,
  };
}

/** 入力欄の文字列 (画面の状態)。 */
export interface GoalPlanForm {
  readonly industry: string;
  readonly marginPct: string;
  readonly unitPrice: string;
  readonly monthlyGross: string;
}

export function goalPlanForm(p: GoalPlan): GoalPlanForm {
  // 関数の中に置く —— モジュール直下の値は変異検査が読み込みより後に当てられず、測れない。
  const text = (n: number | null): string => (n === null ? '' : String(n));
  return { industry: p.industry ?? '', marginPct: text(p.marginPct), unitPrice: text(p.unitPrice), monthlyGross: text(p.monthlyGross) };
}

/** 業種の欄の断り (長すぎる)。問題が無ければ `null`。 */
export function industryRefusal(raw: string): string | null {
  return moreThanChars(raw.trim(), MAX_GOAL_INDUSTRY_CHARS)
    ? `業種は ${MAX_GOAL_INDUSTRY_CHARS} 文字までです。保存できません。`
    : null;
}

/**
 * 入力欄から見込みを組む。⛔ の欄が 1 つでも在れば、その理由を返して保存しない
 * (判定は出し直せるが、保存した値は残り、以後の逆算がそれを読むため)。
 */
export function goalPlanFromForm(f: GoalPlanForm): { readonly plan: GoalPlan } | { readonly refusals: readonly string[] } {
  const refusals: string[] = [];
  const industryIssue = industryRefusal(f.industry);
  if (industryIssue !== null) refusals.push(industryIssue);
  for (const [raw, spec] of [
    [f.marginPct, GOAL_MARGIN_SPEC],
    [f.unitPrice, GOAL_UNIT_PRICE_SPEC],
    [f.monthlyGross, GOAL_MONTHLY_GROSS_SPEC],
  ] as const) {
    const issue = guardNumber(raw, spec);
    if (issue?.level === 'fatal') refusals.push(`${spec.label}: ${issue.message}`);
  }
  if (refusals.length > 0) return { refusals };
  const industry = f.industry.trim();
  return {
    plan: {
      industry: industry === '' ? null : industry,
      marginPct: readNumberOrNull(f.marginPct),
      unitPrice: readNumberOrNull(f.unitPrice),
      monthlyGross: readNumberOrNull(f.monthlyGross),
    },
  };
}

/** 水耕栽培の試算のうち、取り込みに使う欄。 */
export interface HydroponicsPlanSource {
  readonly unitPriceYen: number;
  readonly operatingProfit: number;
  readonly operatingMarginPct: number | null;
}

/**
 * 水耕栽培の試算から見込みを組む (入力欄へ入れるだけで、保存は利用者が押す)。
 * 営業利益が 0 以下・率が読めない試算からは粗利率と月の粗利を取り込まない (その欄は空のまま)。
 */
export function goalPlanFromHydroponics(h: HydroponicsPlanSource): GoalPlan {
  // 小数 1 桁に丸めてから判定する —— 丸めると 0 になる率 (0.04% ほか) を「0 %」として欄に入れると、
  // 保存の関門が「0 % では計算できません」と断る値を利用者に渡すことになる。
  // 営業利益は売上を超えない (費用は 0 以上) ので、率は 100 を超えない —— 上の天井を写さない。
  const margin = Math.round((h.operatingMarginPct ?? Number.NaN) * 10) / 10;
  return {
    industry: HYDROPONICS_INDUSTRY,
    marginPct: margin > 0 ? margin : null,
    unitPrice: positive(h.unitPriceYen, MAX_GOAL_PLAN_YEN),
    monthlyGross: positive(h.operatingProfit, MAX_GOAL_PLAN_YEN),
  };
}
