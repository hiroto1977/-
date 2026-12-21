/**
 * 給与・賞与まわりの概算 — 通勤手当の非課税限度・賞与の源泉徴収税額・
 * 月次手取り・賞与手取り・人件費の会社負担総額。
 *
 * **重要 — 概算であり税務助言ではありません。** 賞与の源泉徴収は国税庁
 * 「賞与に対する源泉徴収税額の算出率の表」(甲欄) に基づきますが、本実装は
 * **扶養親族等の数 = 0 人** の列のみの概算です。扶養人数で率が変わるため、
 * 正確な税額は税理士・国税庁の表でご確認ください。月次手取り・源泉所得税は
 * 月額表ではなく年税額の月割で近似する概算 (賞与・住民税・端数処理の分だけ
 * 実際の源泉徴収額とは差が出る) であり、会社負担の社会保険料も令和6年度・
 * 協会けんぽ全国平均ベースの労使折半概算です。実額は給与明細・税理士・
 * 国税庁・日本年金機構でご確認ください。
 */

import { nonNeg, yen } from './num';
import {
  resolvePensionStandardMonthly,
  resolveHealthStandardMonthly,
  resolveStandardBonus,
  PENSION_RATE,
  HEALTH_RATE,
  CARE_RATE,
  CHILD_SUPPORT_RATE,
  EMPLOYMENT_INSURANCE_RATE,
  PENSION_BONUS_CAP_PER_PAYMENT,
  HEALTH_BONUS_CAP_ANNUAL,
  DEFAULT_SOCIAL_INSURANCE_RATES,
  calcSocialInsuranceWithBonus,
  type SocialInsuranceBreakdown,
  type SocialInsuranceRates,
} from './taxSocialInsurance';
import {
  calcIncomeTax,
  calcSalaryIncomeDeduction,
  calcBasicDeduction,
} from './taxCalc';

/** 円未満を切り捨てる (源泉徴収税額・保険料は 1 円未満切捨てが原則)。 */
function floorYen(n: number): number {
  return Math.floor(n);
}

/** 公共交通機関の通勤手当の非課税限度 (月額, 円)。 */
export const COMMUTE_PUBLIC_TRANSPORT_CAP = 150_000;

/**
 * 公共交通機関の通勤手当: 非課税分と課税分 (上限超過) に分ける。
 *
 * @param cap 非課税限度 (月額, 円)。省略すると法定値。改正されたときは台帳
 *   (`shared/parameters.ts`) から上書きできる。
 */
export function publicTransportCommute(
  monthly: number,
  cap: number = COMMUTE_PUBLIC_TRANSPORT_CAP,
): { nonTaxable: number; taxable: number } {
  const amt = nonNeg(monthly);
  const nonTaxable = Math.min(amt, nonNeg(cap));
  return { nonTaxable, taxable: amt - nonTaxable };
}

/**
 * マイカー・自転車等通勤者の 1 か月あたり非課税限度額 (片道距離 km で決まる)。
 * 片道 2km 未満は全額課税 (非課税 0)。
 */
export function carCommuteNonTaxableLimit(oneWayKm: number): number {
  if (oneWayKm < 2) return 0;
  if (oneWayKm < 10) return 4_200;
  if (oneWayKm < 15) return 7_100;
  if (oneWayKm < 25) return 12_900;
  if (oneWayKm < 35) return 18_700;
  if (oneWayKm < 45) return 24_400;
  if (oneWayKm < 55) return 28_000;
  return 31_600;
}

/**
 * 賞与の源泉徴収税率 (%) — 甲欄・扶養 0 人の算出率表。
 * `prevMonthSalaryAfterSI` = 前月の社会保険料等控除後の給与等の金額 (円)。
 * 率は復興特別所得税を含む。
 */
const BONUS_RATE_TABLE_DEP0: ReadonlyArray<{ readonly min: number; readonly rate: number }> = [
  { min: 0, rate: 0 },
  { min: 68_000, rate: 2.042 },
  { min: 79_000, rate: 4.084 },
  { min: 252_000, rate: 6.126 },
  { min: 300_000, rate: 8.168 },
  { min: 334_000, rate: 10.21 },
  { min: 363_000, rate: 12.252 },
  { min: 395_000, rate: 14.294 },
  { min: 426_000, rate: 16.336 },
  { min: 520_000, rate: 18.378 },
  { min: 601_000, rate: 20.42 },
  { min: 678_000, rate: 22.462 },
  { min: 708_000, rate: 24.504 },
  { min: 745_000, rate: 26.546 },
  { min: 788_000, rate: 28.588 },
  { min: 846_000, rate: 30.63 },
  { min: 914_000, rate: 32.672 },
  { min: 1_312_000, rate: 35.735 },
  { min: 1_521_000, rate: 38.798 },
  { min: 2_453_000, rate: 41.861 },
  { min: 3_495_000, rate: 45.945 },
];

/** 賞与の源泉徴収税率 (%, 扶養 0 人)。前月給与 (社保控除後) の階層で決まる。 */
export function bonusWithholdingRatePctDep0(prevMonthSalaryAfterSI: number): number {
  const v = nonNeg(prevMonthSalaryAfterSI);
  let rate = 0;
  for (const row of BONUS_RATE_TABLE_DEP0) {
    if (v >= row.min) rate = row.rate;
    else break;
  }
  return rate;
}

/** 賞与の源泉徴収 (扶養 0 人概算)。 */
export interface BonusWithholding {
  /** 課税対象額 = 賞与 − 社会保険料。 */
  readonly taxableBonus: number;
  /** 適用税率 (%)。 */
  readonly ratePct: number;
  /** 源泉徴収税額 (1 円未満切捨て)。 */
  readonly tax: number;
}

/**
 * 賞与の源泉徴収税額を概算する (甲欄・扶養 0 人)。
 * 税額 = (賞与 − 社会保険料) × 率。1 円未満切捨て。
 */
export function bonusWithholdingTax(input: {
  bonus: number;
  socialInsurance: number;
  prevMonthSalaryAfterSI: number;
}): BonusWithholding {
  const bonus = nonNeg(input.bonus);
  const si = nonNeg(input.socialInsurance);
  const taxableBonus = Math.max(0, bonus - si);
  const ratePct = bonusWithholdingRatePctDep0(input.prevMonthSalaryAfterSI);
  const tax = Math.floor((taxableBonus * ratePct) / 100);
  return { taxableBonus, ratePct, tax };
}

// --- 月次の社会保険料 (本人負担, 月額。標準報酬月額の等級表ベース) ----------

/** 月次の社会保険料の内訳 (本人負担, 円/月。1 円未満切捨て)。 */
export interface MonthlySocialInsurance {
  /** 厚生年金保険料 (本人負担, 円/月)。 */
  readonly pension: number;
  /** 健康保険料 (本人負担, 円/月。介護保険を含む)。 */
  readonly health: number;
  /** 雇用保険料 (本人負担, 円/月)。 */
  readonly employment: number;
  /** 子ども・子育て支援金 (本人負担, 円/月。健康保険と併せて徴収 · 令和8年4月分から)。 */
  readonly childSupport: number;
  /** 本人負担の社会保険料 合計 (円/月)。 */
  readonly total: number;
}

/**
 * 月額報酬から月次の社会保険料 (本人負担) を標準報酬月額の等級表で概算する。
 *
 * 厚生年金・健康保険は標準報酬月額に料率を乗じる (報酬比例の線形計算ではなく
 * 等級表)。雇用保険は標準報酬の等級を使わず、その月の報酬 (賃金) に料率を乗じる。
 * 0 / 負の報酬は全保険料 0 を返す (無報酬月)。各保険料は 1 円未満切捨て。
 *
 * @param monthlyRemuneration 月額報酬 (額面, 円/月)
 * @param withCare 40歳以上65歳未満 (介護保険料を健康保険に上乗せ) か
 * @param rates 料率 (省略時 令和8年度・協会けんぽ全国平均)。設定の数値パラメータを `socialInsuranceRates` で渡す
 */
export function calcMonthlySocialInsurance(
  monthlyRemuneration: number,
  withCare = false,
  rates: SocialInsuranceRates = DEFAULT_SOCIAL_INSURANCE_RATES,
): MonthlySocialInsurance {
  // 非有限も同じ扱い (等級表の底打ちから出た保険料と NaN が混ざるのを防ぐ)。
  monthlyRemuneration = nonNeg(monthlyRemuneration);
  // 0 / 負の報酬は等級表の底打ち (最下位等級) を持ち込まず 0 を返す。
  if (monthlyRemuneration <= 0) {
    return { pension: 0, health: 0, employment: 0, childSupport: 0, total: 0 };
  }
  const pensionBase = resolvePensionStandardMonthly(monthlyRemuneration);
  const healthBase = resolveHealthStandardMonthly(monthlyRemuneration);
  // 率は設定 (数値パラメータ) で上書きできる —— 省略時は令和8年度・協会けんぽ全国平均 (2026-12-20)。
  const healthRate = nonNeg(rates.healthRate) + (withCare ? nonNeg(rates.careRate) : 0);
  const pension = floorYen(pensionBase * nonNeg(rates.pensionRate));
  const health = floorYen(healthBase * healthRate);
  // 雇用保険は標準報酬ではなくその月の賃金 (報酬) に料率を乗じる。
  const employment = floorYen(monthlyRemuneration * nonNeg(rates.employmentRate));
  // 子ども・子育て支援金は健康保険の標準報酬月額が算定基礎 (年齢を問わない)。
  const childSupport = floorYen(healthBase * nonNeg(rates.childSupportRate));
  return { pension, health, employment, childSupport, total: pension + health + employment + childSupport };
}

// --- 月次の源泉所得税 (概算: 年税額の月割) -------------------------------

/**
 * 月次の源泉所得税の概算 (年税額の月割)。
 *
 * 国税庁の「給与所得の源泉徴収税額表 (月額表)」は本来、社保控除後の課税対象額と
 * 扶養人数で月額を直接引くが、本実装は **年税額 (社保控除後の年額に対する所得税)
 * を 12 で割る** 近似とする。賞与・年末調整・端数処理の影響で実際の月次源泉とは
 * ずれるため概算。扶養 0 人・基礎控除のみの簡略モデル (`calcNetSalary` と同系統)。
 *
 * @param monthlyGross 額面月給 (円/月)
 * @param monthlySocialInsurance その月の社会保険料 (本人負担, 円/月)
 * @returns 月次源泉所得税の概算 (円/月, 1 円未満切捨て)
 */
export function estimateMonthlyWithholding(
  monthlyGross: number,
  monthlySocialInsurance: number,
): number {
  const gross = nonNeg(monthlyGross);
  // gross===0 では計算経路 (annualGross=0→課税所得0→所得税0→月割0) も 0 を返すため、
  // `<=0`→`<0` (EqualityOperator) とガード削除 (ConditionalExpression) は結果が
  // 同値 (等価変異)。早期 return は無報酬月の高速パスとして残す。
  // Stryker disable next-line ConditionalExpression,EqualityOperator
  if (gross <= 0) return 0;
  const si = nonNeg(monthlySocialInsurance);
  const annualGross = gross * 12;
  const annualSI = si * 12;
  // 給与所得 = 額面年収 − 給与所得控除。
  const salaryDeduction = calcSalaryIncomeDeduction(annualGross);
  const employmentIncome = Math.max(0, annualGross - salaryDeduction);
  const basicDeduction = calcBasicDeduction(employmentIncome);
  // 課税所得 = 給与所得 − 社会保険料 (実額) − 基礎控除。
  const taxableIncome = Math.max(0, employmentIncome - annualSI - basicDeduction);
  const annualIncomeTax = calcIncomeTax(taxableIncome);
  // 年税額の月割。1 円未満切捨て。
  return floorYen(annualIncomeTax / 12);
}

// --- 月次手取り (額面 → 控除 → 手取り) -----------------------------------

/** 月次手取りの内訳 (円/月)。 */
export interface MonthlyNetSalary {
  /** 額面月給。 */
  readonly gross: number;
  /** 社会保険料 (本人負担, 円/月)。 */
  readonly socialInsurance: number;
  /** 社会保険料の内訳 (本人負担)。 */
  readonly socialInsuranceBreakdown: MonthlySocialInsurance;
  /** 源泉所得税 (概算, 円/月)。 */
  readonly incomeTax: number;
  /** 住民税 (任意の月額, 円/月。指定時のみ控除)。 */
  readonly residentTax: number;
  /** 控除合計 (社保 + 源泉 + 住民税)。 */
  readonly totalDeductions: number;
  /** 手取り (= 額面 − 控除合計)。 */
  readonly takeHome: number;
}

/**
 * 任意の住民税月額を控除可能な値に正規化する (負・非有限・未指定は 0)。
 * 正の値のみ 1 円未満を切り捨てて返す。
 */
function sanitizeResidentTax(raw: number | undefined): number {
  // `raw !== undefined` は `isFinite(undefined)===false` に包含されるため
  // `true` 化 (ConditionalExpression) は同値。`> 0`→`>= 0` (EqualityOperator) も
  // 0 で `floorYen(0)===0` のため同値。いずれも等価変異。
  // Stryker disable next-line ConditionalExpression,EqualityOperator
  if (raw === undefined || !isFinite(raw) || raw <= 0) return 0;
  return floorYen(raw);
}

/**
 * 額面月給から月次手取りを概算する (額面 → 控除 → 手取り)。
 *
 * 控除 = 社会保険料 (健保/厚年/雇用, 標準報酬月額の等級表) + 源泉所得税 (年税額
 * の月割概算) + 住民税 (任意, 月額を渡したときのみ控除)。住民税は前年所得ベースで
 * 別徴収のため既定では 0 とし、特別徴収の月額が分かる場合に `residentTaxMonthly`
 * で渡す。0 / 負の額面は全 0 (手取り 0) を返す。各控除は 1 円未満切捨て。
 *
 * @param monthlyGross 額面月給 (円/月)
 * @param opts.withCare 40歳以上65歳未満 (介護保険料を上乗せ) か
 * @param opts.residentTaxMonthly 住民税の月額 (特別徴収, 円/月)。既定 0
 */
export function calcMonthlyNetSalary(
  monthlyGross: number,
  opts: { withCare?: boolean; residentTaxMonthly?: number } = {},
): MonthlyNetSalary {
  const gross = nonNeg(monthlyGross);
  const withCare = opts.withCare ?? false;
  // 住民税は負・非有限を 0 に丸める (任意控除)。
  const residentTax = sanitizeResidentTax(opts.residentTaxMonthly);
  if (gross <= 0) {
    const empty: MonthlySocialInsurance = { pension: 0, health: 0, employment: 0, childSupport: 0, total: 0 };
    return {
      gross: 0,
      socialInsurance: 0,
      socialInsuranceBreakdown: empty,
      incomeTax: 0,
      residentTax: 0,
      totalDeductions: 0,
      takeHome: 0,
    };
  }
  const si = calcMonthlySocialInsurance(gross, withCare);
  const incomeTax = estimateMonthlyWithholding(gross, si.total);
  const totalDeductions = si.total + incomeTax + residentTax;
  const takeHome = gross - totalDeductions;
  return {
    gross,
    socialInsurance: si.total,
    socialInsuranceBreakdown: si,
    incomeTax,
    residentTax,
    totalDeductions,
    takeHome,
  };
}

// --- 賞与の手取り (賞与額面 → 社保・源泉控除 → 手取り) --------------------

/** 賞与の手取りの内訳 (円)。 */
export interface BonusNet {
  /** 賞与額面。 */
  readonly gross: number;
  /** 賞与にかかる社会保険料 (本人負担, 円)。 */
  readonly socialInsurance: number;
  /** 賞与の社会保険料の内訳 (本人負担)。 */
  readonly socialInsuranceBreakdown: MonthlySocialInsurance;
  /** 賞与の源泉所得税 (概算, 円)。 */
  readonly incomeTax: number;
  /** 適用された賞与源泉率 (%)。 */
  readonly withholdingRatePct: number;
  /** 控除合計 (社保 + 源泉)。 */
  readonly totalDeductions: number;
  /** 賞与の手取り (= 額面 − 控除合計)。 */
  readonly takeHome: number;
}

/**
 * 賞与額面から手取りを概算する (賞与 → 社保・源泉控除 → 手取り)。
 *
 * 社会保険料は標準賞与額 (1,000 円未満切捨て, 上限あり) に料率を乗じる:
 * - 厚生年金: 標準賞与額 1 回 150 万円が上限 (`PENSION_BONUS_CAP_PER_PAYMENT`)。
 * - 健康保険: 年度累計 573 万円が上限。本関数は **1 回分** の概算のため、年度
 *   累計の上限は 1 回 573 万円とみなして頭打ちする (複数回の累計管理は行わない)。
 * 雇用保険は賞与額にそのまま料率を乗じる。源泉所得税は `bonusWithholdingTax`
 * (甲欄・扶養 0 人・前月給与の率) に社保控除後の課税対象を渡して算出。
 * 0 / 負の賞与は全 0 を返す。各控除は 1 円未満切捨て。
 *
 * @param bonus 賞与額面 (円)
 * @param prevMonthSalaryAfterSI 前月の社会保険料等控除後の給与等の金額 (円)
 * @param opts.withCare 40歳以上65歳未満 (介護保険料を上乗せ) か
 */
export function calcBonusNet(
  bonus: number,
  prevMonthSalaryAfterSI: number,
  opts: { withCare?: boolean } = {},
): BonusNet {
  // gross===0 (賞与なし) でも下の計算経路がすべて 0 を返す (標準賞与額0・各料率
  // ×0・課税対象0)。源泉率は前月給与で決まり賞与0でも参照できる。早期 return は
  // 計算経路と完全に等価なため設けない (等価変異の発生を避ける)。
  const gross = nonNeg(bonus);
  const withCare = opts.withCare ?? false;
  const standardBonus = resolveStandardBonus(gross);
  const healthRate = HEALTH_RATE + (withCare ? CARE_RATE : 0);
  // 厚生年金: 1 回 150 万円で頭打ち。
  const pensionBase = Math.min(standardBonus, PENSION_BONUS_CAP_PER_PAYMENT);
  // 健康保険: 1 回分なので年度累計上限 573 万円を 1 回上限とみなす。
  const healthBase = Math.min(standardBonus, HEALTH_BONUS_CAP_ANNUAL);
  const pension = floorYen(pensionBase * PENSION_RATE);
  const health = floorYen(healthBase * healthRate);
  const employment = floorYen(gross * EMPLOYMENT_INSURANCE_RATE);
  // 子ども・子育て支援金は健康保険の標準賞与額が算定基礎。
  const childSupport = floorYen(healthBase * CHILD_SUPPORT_RATE);
  const siTotal = pension + health + employment + childSupport;
  const breakdown: MonthlySocialInsurance = { pension, health, employment, childSupport, total: siTotal };
  const withholding = bonusWithholdingTax({
    bonus: gross,
    socialInsurance: siTotal,
    prevMonthSalaryAfterSI,
  });
  const totalDeductions = siTotal + withholding.tax;
  const takeHome = gross - totalDeductions;
  return {
    gross,
    socialInsurance: siTotal,
    socialInsuranceBreakdown: breakdown,
    incomeTax: withholding.tax,
    withholdingRatePct: withholding.ratePct,
    totalDeductions,
    takeHome,
  };
}

// --- 人件費の会社負担総額 (額面 + 会社負担社会保険料 + 労災) --------------
//
// 会社 (事業主) は健康保険・厚生年金を従業員と折半 (会社負担率 = 本人負担率)、
// 雇用保険は事業主の方が高い (令和6年度 一般の事業: 本人 0.6% / 事業主 0.95%)、
// 労災保険は全額事業主負担 (業種別。一般的な事務・サービスで概ね 0.3% 前後)。
// 子ども・子育て拠出金 (全額事業主, 標準報酬月額に 0.36%) も会社負担に含める。
// 子ども・子育て支援金 (令和8年4月分から・労使折半・健康保険の標準報酬月額に 0.23%) の会社負担分と、
// 石綿健康被害救済の一般拠出金 (全額事業主・賃金総額の 1000分の0.02) も含める (2026-12-19)。

/**
 * 雇用保険料率の会社負担 (一般の事業, 令和8年度)。
 *
 * 本人 0.5% に対し事業主 0.85% (失業等給付等 0.5% + 雇用保険二事業 0.35%)。
 * 二事業の分は事業主だけが負担するので、本人と同率にはならない。
 * 令和6年度 0.95% → 令和7年度 0.9% → 令和8年度 0.85% と 2 年連続で下がった。
 * 年度は `SOCIAL_INSURANCE_RATE_FISCAL_YEAR` が持つ。
 */
export const EMPLOYMENT_INSURANCE_RATE_EMPLOYER = 0.0085;
/** 労災保険料率の会社負担 (全額事業主。一般的な事務・サービス業の概算 = 「その他の各種事業」の 1000 分の 3)。 */
export const WORKERS_ACCIDENT_RATE = 0.003;

/** 労災保険率を選べる業種 (1 行)。 */
export interface WorkersAccidentIndustry {
  readonly key: string;
  /** 労災保険率表の「事業の種類」の名前。 */
  readonly label: string;
  /** 労災保険率 (1000 分の)。 */
  readonly perMille: number;
}

/**
 * 労災保険率 (令和6年4月1日改定・令和8年度も同じ率) のうち、よく使う業種。
 *
 * 全 54 業種のうち、厚生労働省・労働局の公表資料で率を確かめられた物だけを載せる
 * (2026-12-19 · 神奈川労働局「労災保険率（令和6年4月1日改定）」ほか。厚生労働省
 * 「令和8年度の労災保険率について（令和7年度から変更ありません）」)。
 * 表に無い業種は、画面で率を自分で入れる。メリット制で増減する事業所もある。
 */
export const WORKERS_ACCIDENT_INDUSTRIES: readonly WorkersAccidentIndustry[] = [
  { key: 'other', label: 'その他の各種事業', perMille: 3 },
  { key: 'retail', label: '卸売業・小売業、飲食店又は宿泊業', perMille: 3 },
  { key: 'finance', label: '金融業、保険業又は不動産業', perMille: 2.5 },
  { key: 'printing', label: '印刷又は製本業', perMille: 3.5 },
  { key: 'transport', label: '交通運輸事業', perMille: 4 },
  { key: 'food', label: '食料品製造業', perMille: 5.5 },
  { key: 'manufacturing', label: 'その他の製造業', perMille: 6 },
  { key: 'building-maintenance', label: 'ビルメンテナンス業', perMille: 6 },
  { key: 'cargo', label: '貨物取扱事業 (港湾を除く)', perMille: 8.5 },
  { key: 'construction', label: '建築事業 (既設建築物設備工事業を除く)', perMille: 9.5 },
];
/** 子ども・子育て拠出金率 (全額事業主, 標準報酬月額・標準賞与額に乗じる)。 */
export const CHILD_CARE_CONTRIBUTION_RATE = 0.0036;
/**
 * 石綿健康被害救済法の一般拠出金率 (全額事業主・全業種一律 1000分の0.02 · 2026-12-19 に足した)。
 *
 * 労災保険の適用事業主が、労働保険の年度更新 (6月1日〜7月10日) で労働保険料と一緒に申告・納付する。
 * 算定の基礎は賃金総額で、労災のメリット制の割増・割引は掛からない。延納 (分割) はできない。
 * 平成26年4月1日に 1000分の0.05 から引き下げられた。出典: 厚生労働省「石綿健康被害救済法に基づく
 * 一般拠出金の徴収制度について」。
 */
export const ASBESTOS_LEVY_RATE = 0.00002;

/**
 * **会社だけが払う率** (2026-12-20 · 利用者の依頼「会社だけが払う率を設定で変えられるように」)。
 *
 * 本人負担の料率 (`SocialInsuranceRates`) と別の器にするのは、こちらは本人の給与明細に出ない率だから。
 * 画面は設定の数値パラメータ「社会保険」(`employerOnlyRates`) から読み、省略時は上の定数 (令和8年度)。
 * 労災保険率は業種で決まるので、ここには置かない (画面で業種を選ぶ・`WORKERS_ACCIDENT_INDUSTRIES`)。
 */
export interface EmployerOnlyRates {
  /** 雇用保険料率の会社負担 (例: 0.0085)。 */
  readonly employmentEmployerRate: number;
  /** 子ども・子育て拠出金率 (例: 0.0036)。 */
  readonly childCareContributionRate: number;
  /** 一般拠出金率 (石綿健康被害救済・例: 0.00002)。 */
  readonly asbestosLevyRate: number;
}

export const DEFAULT_EMPLOYER_ONLY_RATES: EmployerOnlyRates = {
  employmentEmployerRate: EMPLOYMENT_INSURANCE_RATE_EMPLOYER,
  childCareContributionRate: CHILD_CARE_CONTRIBUTION_RATE,
  asbestosLevyRate: ASBESTOS_LEVY_RATE,
};

/** 人件費の会社負担総額の内訳 (月額, 円/月)。 */
export interface EmployerCost {
  /** 額面月給 (会社が支払う給与)。 */
  readonly gross: number;
  /** 会社負担の厚生年金保険料 (折半分, 円/月)。 */
  readonly pension: number;
  /** 会社負担の健康保険料 (折半分, 介護含む, 円/月)。 */
  readonly health: number;
  /** 会社負担の雇用保険料 (事業主分, 円/月)。 */
  readonly employment: number;
  /** 労災保険料 (全額事業主, 円/月)。 */
  readonly workersAccident: number;
  /** 子ども・子育て拠出金 (全額事業主, 円/月)。 */
  readonly childCare: number;
  /** 子ども・子育て支援金の会社負担分 (労使折半, 円/月 · 令和8年4月分から)。 */
  readonly childSupport: number;
  /** 一般拠出金 (石綿健康被害救済・全額事業主, 円/月。実際は年度更新で年 1 回納める)。 */
  readonly asbestosLevy: number;
  /** 会社負担の法定福利費 合計 (= 年金+健保+雇用+労災+拠出金+支援金+一般拠出金)。 */
  readonly employerContributions: number;
  /** 人件費の会社負担総額 (= 額面 + 会社負担の法定福利費)。 */
  readonly totalCost: number;
}

/**
 * 額面月給から人件費の会社負担総額を概算する。
 *
 * 会社負担総額 = 額面 + 会社負担の法定福利費。法定福利費は:
 * - 厚生年金・健康保険: 標準報酬月額に料率を乗じた額の **会社折半分** (本人負担と同率)。
 * - 雇用保険: その月の賃金 (報酬) に事業主率 (0.85%) を乗じる。
 * - 労災保険: その月の賃金に業種の労災率 (全額事業主) を乗じる。
 * - 子ども・子育て拠出金: 厚生年金の標準報酬月額に拠出金率を乗じる (全額事業主)。
 * - 子ども・子育て支援金: 健康保険の標準報酬月額に支援金率を乗じる (会社折半分 = 本人負担と同率)。
 * - 一般拠出金: その月の賃金に 1000分の0.02 を乗じる (全額事業主。年度更新で年 1 回納める額の月割)。
 * 0 / 負の額面は全 0 を返す。各保険料は 1 円未満切捨て。
 *
 * @param monthlyGross 額面月給 (円/月)
 * @param opts.withCare 40歳以上65歳未満 (介護保険料を会社も折半) か
 * @param opts.workersAccidentRate 労災保険率 (例: 0.0095 = 1000 分の 9.5)。業種で決まる
 *   (`WORKERS_ACCIDENT_INDUSTRIES`)。省略時 `WORKERS_ACCIDENT_RATE` (その他の各種事業)。負・非有限は 0。
 * @param opts.rates 折半する料率 (厚生年金・健康保険・介護・子ども・子育て支援金)。省略時 令和8年度・協会けんぽ全国平均。
 * @param opts.employerRates 会社だけが払う率 (雇用保険の会社負担・拠出金・一般拠出金)。省略時 令和8年度。
 */
export function calcEmployerCost(
  monthlyGross: number,
  opts: {
    withCare?: boolean;
    workersAccidentRate?: number;
    rates?: SocialInsuranceRates;
    employerRates?: EmployerOnlyRates;
  } = {},
): EmployerCost {
  const gross = nonNeg(monthlyGross);
  const withCare = opts.withCare ?? false;
  const workersAccidentRate = nonNeg(opts.workersAccidentRate ?? WORKERS_ACCIDENT_RATE);
  const rates = opts.rates ?? DEFAULT_SOCIAL_INSURANCE_RATES;
  const er = opts.employerRates ?? DEFAULT_EMPLOYER_ONLY_RATES;
  if (gross <= 0) {
    return {
      gross: 0,
      pension: 0,
      health: 0,
      employment: 0,
      workersAccident: 0,
      childCare: 0,
      childSupport: 0,
      asbestosLevy: 0,
      employerContributions: 0,
      totalCost: 0,
    };
  }
  const pensionBase = resolvePensionStandardMonthly(gross);
  const healthBase = resolveHealthStandardMonthly(gross);
  const healthRate = nonNeg(rates.healthRate) + (withCare ? nonNeg(rates.careRate) : 0);
  // 会社折半分は本人負担と同率 (台帳の料率は折半後の本人率)。
  const pension = floorYen(pensionBase * nonNeg(rates.pensionRate));
  const health = floorYen(healthBase * healthRate);
  const employment = floorYen(gross * nonNeg(er.employmentEmployerRate));
  const workersAccident = floorYen(gross * workersAccidentRate);
  // 子ども・子育て拠出金は厚生年金の標準報酬月額が算定基礎。
  const childCare = floorYen(pensionBase * nonNeg(er.childCareContributionRate));
  // 子ども・子育て支援金の会社負担分は本人負担と同率 (労使折半)。
  const childSupport = floorYen(healthBase * nonNeg(rates.childSupportRate));
  const asbestosLevy = floorYen(gross * nonNeg(er.asbestosLevyRate));
  const employerContributions = pension + health + employment + workersAccident + childCare + childSupport + asbestosLevy;
  const totalCost = gross + employerContributions;
  return {
    gross,
    pension,
    health,
    employment,
    workersAccident,
    childCare,
    childSupport,
    asbestosLevy,
    employerContributions,
    totalCost,
  };
}

// --- 社会保険料の本人負担と会社負担 (年額) ---------------------------------
//
// 税務ページ ⑮ が読む (2026-12-19 · 利用者の依頼「社会保険料と厚生年金も入れて」)。
// 本人負担は `calcSocialInsuranceWithBonus` と同じ物 (料率は設定の数値パラメータ)。会社負担は:
// - 厚生年金・健康保険 (介護を含む)・子ども・子育て支援金: 労使折半なので本人負担と同じ額
//   (実際は会社が全体の額から本人負担を引いた残りを納めるので、1 円の端数が違うことがある)。
// - 雇用保険: 賃金総額 × 事業主の率 (二事業の分だけ本人より高い)。
// - 労災保険: 賃金総額 × 労災率 (全額事業主。業種で大きく違う —— 既定は事務・サービスの概算)。
// - 子ども・子育て拠出金: 厚生年金の標準報酬月額と標準賞与額 × 0.36% (全額事業主)。
// - 一般拠出金: 賃金総額 × 1000分の0.02 (全額事業主・年度更新で年 1 回)。
// 役員は雇用保険と労災保険に入らない (労働者ではない) ので、`officer` でその 2 つと一般拠出金を 0 にする。

/** 会社負担の社会保険料 (年額, 円)。 */
export interface EmployerSocialInsurance {
  /** 厚生年金保険料 (折半分)。 */
  readonly pension: number;
  /** 健康保険料 (折半分・介護を含む)。 */
  readonly health: number;
  /** 子ども・子育て支援金 (折半分・令和8年4月分から)。 */
  readonly childSupport: number;
  /** 雇用保険料 (事業主分)。役員は 0。 */
  readonly employment: number;
  /** 労災保険料 (全額事業主)。役員は 0。 */
  readonly workersAccident: number;
  /** 子ども・子育て拠出金 (全額事業主)。 */
  readonly childCare: number;
  /** 一般拠出金 (石綿健康被害救済・全額事業主)。役員だけなら 0。 */
  readonly asbestosLevy: number;
  /** 会社負担の合計。 */
  readonly total: number;
}

/** `annualSocialInsuranceSplit` の入力。 */
export interface SocialInsuranceSplitInput {
  /** 月給 (報酬月額, 円/月)。 */
  readonly monthly: number;
  /** 1 回あたりの賞与 (円)。省略時 0。 */
  readonly bonusPerPayment?: number;
  /** 年間の賞与の回数。省略時 0。 */
  readonly bonusPaymentsPerYear?: number;
  /** 40〜64 歳 (介護保険料を健康保険に上乗せ) か。省略時 false。 */
  readonly withCare?: boolean;
  /** 役員 (雇用保険・労災保険に入らない) か。省略時 false。 */
  readonly officer?: boolean;
  /** 本人負担の料率と賞与の上限。省略時 令和8年度・協会けんぽ全国平均。 */
  readonly rates?: SocialInsuranceRates;
  /** 労災保険率 (例: 0.003 = 1000 分の 3)。省略時 `WORKERS_ACCIDENT_RATE`。負・非有限は 0。 */
  readonly workersAccidentRate?: number;
  /** 会社だけが払う率 (雇用保険の会社負担・拠出金・一般拠出金)。省略時 令和8年度。 */
  readonly employerRates?: EmployerOnlyRates;
}

/** 社会保険料の本人負担と会社負担 (年額)。 */
export interface SocialInsuranceSplit {
  readonly employee: SocialInsuranceBreakdown;
  readonly employer: EmployerSocialInsurance;
  /** 本人負担 + 会社負担。 */
  readonly total: number;
}

/**
 * 月給と賞与から、社会保険料の本人負担と会社負担を年額で概算する。
 *
 * **概算であり、正確な保険料額・助言ではありません。** 健康保険の料率は都道府県で、
 * 労災保険の料率は業種で違います。実額は給与明細・日本年金機構・協会けんぽで確認してください。
 */
export function annualSocialInsuranceSplit(input: SocialInsuranceSplitInput): SocialInsuranceSplit {
  const {
    monthly,
    bonusPerPayment = 0,
    bonusPaymentsPerYear = 0,
    withCare = false,
    officer = false,
    rates = DEFAULT_SOCIAL_INSURANCE_RATES,
    workersAccidentRate = WORKERS_ACCIDENT_RATE,
    employerRates = DEFAULT_EMPLOYER_ONLY_RATES,
  } = input;
  const base = calcSocialInsuranceWithBonus(monthly, bonusPerPayment, bonusPaymentsPerYear, withCare, rates);
  const employee: SocialInsuranceBreakdown = officer
    ? { ...base, employment: 0, total: base.total - base.employment }
    : base;
  const m = nonNeg(monthly);
  const bonus = nonNeg(bonusPerPayment);
  const count = Math.max(0, Math.floor(bonusPaymentsPerYear));
  const wages = m * 12 + bonus * count;
  // 拠出金は厚生年金の標準報酬月額と標準賞与額 (1 回 150 万円まで) が算定基礎。
  const pensionMonthlyBase = m > 0 ? resolvePensionStandardMonthly(m) : 0;
  const pensionBonusBase = Math.min(resolveStandardBonus(bonus), rates.pensionBonusCapPerPayment) * count;
  const childCare = yen((pensionMonthlyBase * 12 + pensionBonusBase) * nonNeg(employerRates.childCareContributionRate));
  const employment = officer ? 0 : yen(wages * nonNeg(employerRates.employmentEmployerRate));
  const workersAccident = officer ? 0 : yen(wages * nonNeg(workersAccidentRate));
  const asbestosLevy = officer ? 0 : yen(wages * nonNeg(employerRates.asbestosLevyRate));
  const employerTotal =
    employee.pension + employee.health + employee.childSupport + employment + workersAccident + childCare + asbestosLevy;
  const employer: EmployerSocialInsurance = {
    pension: employee.pension,
    health: employee.health,
    childSupport: employee.childSupport,
    employment,
    workersAccident,
    childCare,
    asbestosLevy,
    total: employerTotal,
  };
  return { employee, employer, total: employee.total + employerTotal };
}
