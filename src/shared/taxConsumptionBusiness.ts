/**
 * 事業者向け消費税の納付税額概算 — 複数事業の加重みなし仕入率・軽減税率混在・
 * 本則/簡易/2割特例の有利判定・基準期間による免税判定。
 *
 * **重要 — これは概算試算であり、正確な納税額計算・税務助言ではありません。**
 * 日本の消費税制を単純化したシミュレーションです。端数処理 (国税/地方税の按分・
 * 仕入税額の積上げ/割戻し計算)・特例の細部・控除対象外仕入れ・非課税/免税売上の
 * 区分・改正対応は完全には反映しません。
 *
 * - **簡易課税**は基準期間の課税売上高が 5,000 万円以下の事業者が事前届出により選択。
 *   複数事業を営む場合は事業区分ごとの売上税額で加重した「加重平均みなし仕入率」を用いる。
 * - **2割特例**はインボイス登録により免税事業者から課税事業者になった小規模事業者向けの
 *   経過措置 (令和5年10月1日〜令和8年9月30日を含む課税期間)。売上税額の 8 割を控除し
 *   2 割を納付する。適用可否・期間は呼び出し側 / 申告で確認すること。
 * - **3割特例**は 2割特例の後継 (令和 8 年度税制改正)。**個人事業者に限り**令和 9 年分・令和 10 年分の
 *   納付税額を売上税額の 3 割とする。法人に後継措置は無いので、区分が分かるときだけ候補に入れる
 *   (`MethodAvailability.thirtyPercent` は省略時 **false**)。
 * - 基準期間 (前々年/前々事業年度) の課税売上高が 1,000 万円以下なら原則として免税事業者。
 *
 * 申告・納税は税理士 / 国税庁・e-Tax で確定してください。
 */

import { nonNeg, yen } from './num';
import {
  CONSUMPTION_TAX_STANDARD,
  CONSUMPTION_TAX_REDUCED,
} from './taxCalc';
import {
  DEEMED_PURCHASE_RATES,
  THIRTY_PERCENT_RATE,
  TWENTY_PERCENT_RATE,
  type AmountByRate,
  type SimplifiedBusinessType,
  type ConsumptionTaxMethod,
} from './taxConsumption';

export type {
  AmountByRate,
  SimplifiedBusinessType,
  ConsumptionTaxMethod,
} from './taxConsumption';

/** 基準期間で免税事業者となる課税売上高の上限 (1,000万円)。 */
export const EXEMPTION_THRESHOLD = 10_000_000;

/** 簡易課税を選択できる基準期間の課税売上高の上限 (5,000万円)。 */
export const SIMPLIFIED_ELIGIBILITY_THRESHOLD = 50_000_000;

/** 円未満を四捨五入し、非有限はガードして 0 にする。 */
/**
 * 円未満を四捨五入し、非有限値は 0 に落とす。
 *
 * 共通の `yen` は非有限値をそのまま伝播させる。ここだけ 0 に落とすのは、
 * このモジュールが画面の入力欄を直接受け取り、「NaN 円」と表示するくらいなら
 * 0 円と出したほうが読み手を惑わせないため（税額の 0 は「今回は納付なし」と
 * 読める）。方針が違うので別名にし、共通の `yen` を内側で使う。
 */
function yenOr0(n: number): number {
  return Number.isFinite(n) ? yen(n) : 0;
}

/** 税率別の税抜金額から消費税額 (標準10% + 軽減8%) を求める。 */
function taxOf(a: AmountByRate, rates: ConsumptionRates): number {
  return nonNeg(a.standard) * rates.standard + nonNeg(a.reduced) * rates.reduced;
}

// --- 本則課税 (軽減税率混在) ---------------------------------------------

/**
 * 本則課税による納付消費税額を概算する (端数処理込み)。
 *   納付税額 = 売上に係る消費税額 − 仕入に係る消費税額 (仕入税額控除)
 * 仕入が売上を上回る場合は負値 (還付見込み) を返す。
 */
export function calcStandardTax(
  sales: AmountByRate,
  purchases: AmountByRate,
  rates: ConsumptionRates = DEFAULT_CONSUMPTION_RATES,
): number {
  return yenOr0(taxOf(sales, rates) - taxOf(purchases, rates));
}

// --- 本則課税の仕入控除税額 (全額控除 / 個別対応 / 一括比例配分) ---------
//
// 上の `calcStandardTax` は「課税仕入れ等の税額を全額控除できる」場合の式で、
// これが成り立つのは**課税売上割合 95% 以上かつ課税売上高 5億円以下**のとき
// だけである。住宅家賃・利子・保険料・医療・教育のような**非課税売上**がある
// 事業者は全額を控除できず、按分しなければならない。按分せずに全額を引くと
// **控除しすぎ = 納付が過少**に出る。以下はその按分を扱う。

/** 全額控除の要件その 1: 課税売上割合がこの値**以上**なら按分不要 (95%)。 */
export const FULL_CREDIT_RATIO_THRESHOLD = 0.95;

/** 全額控除の要件その 2: 課税売上高がこの値**以下** (5億円)。 */
export const FULL_CREDIT_SALES_THRESHOLD = 500_000_000;

/** 標準 / 軽減の税率 (0..1)。既定は `taxCalc` の定数。 */
export interface ConsumptionRates {
  readonly standard: number;
  readonly reduced: number;
}

export const DEFAULT_CONSUMPTION_RATES: ConsumptionRates = {
  standard: CONSUMPTION_TAX_STANDARD,
  reduced: CONSUMPTION_TAX_REDUCED,
};

/**
 * 事業者の消費税の率と境目。省略すると各定数。台帳 (`shared/parameters.ts`) から上書きできる。
 * 税率は台帳の「消費税率 (標準 / 軽減)」を共有する (同じ法定値を 2 か所で置かせない)。
 */
export interface BusinessConsumptionParams {
  readonly rates: ConsumptionRates;
  readonly twentyPercentRate: number;
  /** 3割特例の納付割合 (個人事業者の令和 9 年分・令和 10 年分)。 */
  readonly thirtyPercentRate: number;
  readonly exemptionThreshold: number;
  readonly simplifiedEligibilityThreshold: number;
  readonly fullCreditRatioThreshold: number;
  readonly fullCreditSalesThreshold: number;
}

export const DEFAULT_BUSINESS_CONSUMPTION_PARAMS: BusinessConsumptionParams = {
  rates: DEFAULT_CONSUMPTION_RATES,
  twentyPercentRate: TWENTY_PERCENT_RATE,
  thirtyPercentRate: THIRTY_PERCENT_RATE,
  exemptionThreshold: EXEMPTION_THRESHOLD,
  simplifiedEligibilityThreshold: SIMPLIFIED_ELIGIBILITY_THRESHOLD,
  fullCreditRatioThreshold: FULL_CREDIT_RATIO_THRESHOLD,
  fullCreditSalesThreshold: FULL_CREDIT_SALES_THRESHOLD,
};

/** 仕入控除税額の計算方式。 */
export type InputCreditMethod =
  | 'full' // 全額控除
  | 'itemized' // 個別対応方式
  | 'proportional'; // 一括比例配分方式

/**
 * 課税仕入れ等の用途区分 (税率別・税抜)。個別対応方式はこの 3 区分を使う。
 * 一括比例配分方式は区分せず合計だけを使うが、同じ入力から両方を出せるよう
 * 常にこの形で受け取る。
 */
export interface PurchaseByUse {
  /** 課税売上にのみ要する課税仕入れ (全額が控除対象)。 */
  readonly taxableOnly: AmountByRate;
  /** 非課税売上にのみ要する課税仕入れ (個別対応方式では 1 円も控除できない)。 */
  readonly exemptOnly: AmountByRate;
  /** 課税・非課税に共通して要する課税仕入れ (課税売上割合を掛けて控除)。 */
  readonly common: AmountByRate;
}

/** 用途区分をまとめて 1 つの税抜金額とみなす (一括比例配分方式で使う)。 */
function totalPurchaseTax(p: PurchaseByUse, rates: ConsumptionRates): number {
  return taxOf(p.taxableOnly, rates) + taxOf(p.exemptOnly, rates) + taxOf(p.common, rates);
}

/**
 * 割合を 0..1 に収める。呼び出し側が実績以外の値を渡しても壊れないように。
 * 分岐で書くと「0 のとき」がどちらの枝でも同じ値になり観測できない等価変異に
 * なるので、min/max で挟む形にしてある。非有限 (NaN / ±Infinity) と負値は
 * `nonNeg` が 0 に倒す —— 非有限を別に見る早期 return は、`Math.min(1, 0)` = 0 と
 * 答えが同じなので置かない (置くと観測できない等価変異として残る —— パス 501)。
 */
function clampRatio(r: number): number {
  return Math.min(1, nonNeg(r));
}

/**
 * 課税売上割合を求める。
 *   課税売上割合 = (課税売上高 + 免税売上高) / (課税売上高 + 免税売上高 + 非課税売上高)
 *
 * すべて税抜。輸出等の免税売上は税額こそ 0 だが**分子にも分母にも入る**ため、
 * 輸出が多い事業者ほど割合は高くなる (控除できる仕入税額が増える)。
 *
 * 分母が 0 (売上がまったく無い) のときは按分のしようがないので **0** を返す。
 * 同モジュールの `weightedDeemedRate` と同じ約束にしてある。売上の立っていない
 * 課税期間の扱いは実務で分かれるので、その期は税理士に確認すること。
 */
export function taxableSalesRatio(taxableAndExportSales: number, exemptSales: number): number {
  const taxable = nonNeg(taxableAndExportSales);
  const total = taxable + nonNeg(exemptSales);
  if (total <= 0) return 0;
  return taxable / total;
}

/**
 * 課税仕入れ等の税額を**全額控除**できるかを判定する。
 *   課税売上割合 95% 以上 **かつ** 課税売上高 5億円以下 → true
 * どちらか一方でも外れると、個別対応方式か一括比例配分方式で按分する。
 */
export function canDeductFully(
  taxableAndExportSales: number,
  exemptSales: number,
  p: BusinessConsumptionParams = DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
): boolean {
  return (
    taxableSalesRatio(taxableAndExportSales, exemptSales) >= p.fullCreditRatioThreshold &&
    nonNeg(taxableAndExportSales) <= p.fullCreditSalesThreshold
  );
}

/**
 * 個別対応方式の控除税額。
 *   控除税額 = 課税売上対応分 + 共通対応分 × 課税売上割合
 * 非課税売上にのみ要する仕入れは 1 円も控除できない。
 */
export function itemizedInputCredit(
  purchases: PurchaseByUse,
  ratio: number,
  rates: ConsumptionRates = DEFAULT_CONSUMPTION_RATES,
): number {
  return taxOf(purchases.taxableOnly, rates) + taxOf(purchases.common, rates) * clampRatio(ratio);
}

/**
 * 一括比例配分方式の控除税額。
 *   控除税額 = 課税仕入れ等の税額の合計 × 課税売上割合
 * 用途区分をしなくてよい代わりに、**選択したら 2 年間は継続適用**しなければ
 * ならない (消費税法 §30⑤)。翌期の見込みも含めて選ぶこと。
 */
export function proportionalInputCredit(
  purchases: PurchaseByUse,
  ratio: number,
  rates: ConsumptionRates = DEFAULT_CONSUMPTION_RATES,
): number {
  return totalPurchaseTax(purchases, rates) * clampRatio(ratio);
}

/** 本則課税の内訳。 */
export interface StandardTaxBreakdown {
  /** 売上に係る消費税額。 */
  readonly salesTax: number;
  /** 課税仕入れ等に係る消費税額の合計 (按分前)。 */
  readonly inputTaxTotal: number;
  /** 課税売上割合 (0..1)。 */
  readonly ratio: number;
  /** 全額控除の要件を満たすか。 */
  readonly fullyDeductible: boolean;
  /** 実際に適用した方式。 */
  readonly method: InputCreditMethod;
  /** 仕入控除税額 (按分後・インボイスの無い仕入れで引けない分を除いた後)。 */
  readonly inputCredit: number;
  /**
   * インボイス (適格請求書) の無い仕入れのために**控除できなかった額**。
   * `uninvoiced` を渡さなければ 0。`inputCredit` からは既に引いてある。
   */
  readonly uninvoicedLostCredit: number;
  /** 納付税額。仕入が売上を上回れば負値 (還付見込み)。 */
  readonly payable: number;
}

/**
 * 課税仕入れのうち、適格請求書 (インボイス) の無い分 —— 免税事業者などからの仕入れ。
 *
 * インボイス制度では原則として仕入税額控除ができないが、経過措置として消費税額相当額の
 * 一定割合を控除できる (段階の表は `shared/invoiceTransition.ts`。終了後は 0)。
 * 割合は**仕入れた日**で決まるので、課税期間が段をまたぐときは呼ぶ側が分けて渡すか、
 * 1 つの割合で概算したことを画面で述べること。
 */
export interface UninvoicedPurchases {
  /** インボイスの無い課税仕入れ (用途区分・税率別・税抜)。`StandardTaxInput.purchases` の**内数**。 */
  readonly purchases: PurchaseByUse;
  /** その消費税額のうち控除できる割合 (0..1)。 */
  readonly creditRate: number;
}

/** `calcStandardTaxDetailed` の入力。 */
export interface StandardTaxInput {
  /** 課税売上 (税率別・税抜)。10% / 8% が乗るもの。 */
  readonly taxableSales: AmountByRate;
  /** 免税売上高 (輸出等・税抜)。税額 0 だが課税売上割合の分子・分母に入る。既定 0。 */
  readonly exportSales?: number;
  /** 非課税売上高 (税抜)。住宅家賃・利子・保険料・医療・教育等。分母だけに入る。既定 0。 */
  readonly exemptSales?: number;
  /** 課税仕入れ等の用途区分 (税率別・税抜)。 */
  readonly purchases: PurchaseByUse;
  /** 全額控除できないときに使う方式。既定は個別対応方式。 */
  readonly method?: Exclude<InputCreditMethod, 'full'>;
  /** 課税仕入れのうちインボイスの無い分。省略すると「全部インボイスが在る」として計算する。 */
  readonly uninvoiced?: UninvoicedPurchases;
}

/**
 * 本則課税の納付税額を、仕入控除税額の按分まで含めて概算する。
 *
 *   納付税額 = 売上に係る消費税額 − 仕入控除税額
 *
 * 全額控除の要件を満たすときは `method` の指定によらず全額控除になる
 * (要件を満たすのに按分するのは不利なだけなので、方式の選択は要件を
 * 満たさないときにだけ意味がある)。
 *
 * **重要 — 概算であり税務助言ではありません。** 課税売上割合に準ずる割合の
 * 承認、たな卸資産・調整対象固定資産の調整、国税/地方税の按分の端数処理は
 * 反映しません。申告は税理士・国税庁で確定してください。
 */
export function calcStandardTaxDetailed(
  input: StandardTaxInput,
  p: BusinessConsumptionParams = DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
): StandardTaxBreakdown {
  const salesTax = taxOf(input.taxableSales, p.rates);
  const inputTaxTotal = totalPurchaseTax(input.purchases, p.rates);
  const taxableAndExport =
    nonNeg(input.taxableSales.standard) +
    nonNeg(input.taxableSales.reduced) +
    nonNeg(input.exportSales ?? 0);
  const exemptSales = nonNeg(input.exemptSales ?? 0);
  const ratio = taxableSalesRatio(taxableAndExport, exemptSales);
  const fullyDeductible = canDeductFully(taxableAndExport, exemptSales, p);

  const method: InputCreditMethod = fullyDeductible ? 'full' : (input.method ?? 'itemized');
  // 方式ごとの控除税額。**同じ式をインボイスの無い分にも当てる** —— 3 方式とも仕入れの額について
  // 線形なので、「全体の控除額 − 無い分の控除額 × 引けない割合」がそのまま答えになる。
  const creditOf = (purchases: PurchaseByUse): number =>
    method === 'full'
      ? totalPurchaseTax(purchases, p.rates)
      : method === 'itemized'
        ? itemizedInputCredit(purchases, ratio, p.rates)
        : proportionalInputCredit(purchases, ratio, p.rates);
  const grossCredit = creditOf(input.purchases);
  // 引けない額は全体の控除額を超えない (無い分は仕入れの内数 —— 呼ぶ側が超える額を渡しても、
  // 控除額が負になって「売上の税より多く納める」答えを出さない)。
  const lostCredit =
    input.uninvoiced === undefined
      ? 0
      : Math.min(grossCredit, creditOf(input.uninvoiced.purchases) * (1 - clampRatio(input.uninvoiced.creditRate)));
  const inputCredit = grossCredit - lostCredit;

  return {
    salesTax: yenOr0(salesTax),
    inputTaxTotal: yenOr0(inputTaxTotal),
    ratio,
    fullyDeductible,
    method,
    inputCredit: yenOr0(inputCredit),
    uninvoicedLostCredit: yenOr0(lostCredit),
    payable: yenOr0(salesTax - inputCredit),
  };
}

/** 個別対応方式と一括比例配分方式の比較結果。 */
export interface InputCreditComparison {
  /** 課税売上割合 (0..1)。 */
  readonly ratio: number;
  /** 全額控除の要件を満たすか (満たすなら方式の選択に意味はない)。 */
  readonly fullyDeductible: boolean;
  /** 個別対応方式の控除税額。 */
  readonly itemized: number;
  /** 一括比例配分方式の控除税額。 */
  readonly proportional: number;
  /** 控除税額が多い方 (= 納付が少ない方)。同額なら個別対応方式。 */
  readonly better: Exclude<InputCreditMethod, 'full'>;
}

/**
 * 全額控除できないときの 2 方式を比べる。**控除税額が多い方**が有利
 * (納付が少ない)。同額のときは**個別対応方式**を返す — 一括比例配分方式には
 * 2 年間の継続適用の縛りがあり、同じ金額なら縛りの無い方を選べるため。
 */
export function compareInputCreditMethods(
  purchases: PurchaseByUse,
  taxableAndExportSales: number,
  exemptSales: number,
  p: BusinessConsumptionParams = DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
  uninvoiced?: UninvoicedPurchases,
): InputCreditComparison {
  const ratio = taxableSalesRatio(taxableAndExportSales, exemptSales);
  // インボイスの無い分は `calcStandardTaxDetailed` と同じ式で引く (方式ごとに同じ按分を当てる・
  // 引けない額は全体の控除額を超えない)。省くと「全部インボイスが在る」として比べる。
  const net = (credit: (x: PurchaseByUse) => number): number => {
    const gross = credit(purchases);
    if (uninvoiced === undefined) return gross;
    return gross - Math.min(gross, credit(uninvoiced.purchases) * (1 - clampRatio(uninvoiced.creditRate)));
  };
  const itemized = yenOr0(net((x) => itemizedInputCredit(x, ratio, p.rates)));
  const proportional = yenOr0(net((x) => proportionalInputCredit(x, ratio, p.rates)));
  return {
    ratio,
    fullyDeductible: canDeductFully(taxableAndExportSales, exemptSales, p),
    itemized,
    proportional,
    better: proportional > itemized ? 'proportional' : 'itemized',
  };
}

// --- 簡易課税 (複数事業の加重みなし仕入率) -------------------------------

/** 事業区分ごとの課税売上 (税率別・税抜)。 */
export interface BusinessSegment {
  readonly type: SimplifiedBusinessType;
  readonly sales: AmountByRate;
}

/**
 * 複数事業の加重平均みなし仕入率を求める。
 *   加重率 = Σ(区分の売上税額 × みなし仕入率) / Σ(区分の売上税額)
 * 売上税額が全区分で 0 (分母 0) の場合は 0 を返す。
 */
export function weightedDeemedRate(
  segments: readonly BusinessSegment[],
  rates: ConsumptionRates = DEFAULT_CONSUMPTION_RATES,
): number {
  let weightedNumerator = 0;
  let totalSalesTax = 0;
  for (const seg of segments) {
    const salesTax = taxOf(seg.sales, rates);
    weightedNumerator += salesTax * DEEMED_PURCHASE_RATES[seg.type];
    totalSalesTax += salesTax;
  }
  if (totalSalesTax <= 0) return 0;
  return weightedNumerator / totalSalesTax;
}

/**
 * 簡易課税による納付消費税額を概算する (複数事業対応・軽減税率混在)。
 *   納付税額 = 売上税額 × (1 − 加重平均みなし仕入率)
 */
export function calcSimplifiedTax(
  segments: readonly BusinessSegment[],
  rates: ConsumptionRates = DEFAULT_CONSUMPTION_RATES,
): number {
  let totalSalesTax = 0;
  for (const seg of segments) {
    totalSalesTax += taxOf(seg.sales, rates);
  }
  const deemed = weightedDeemedRate(segments, rates);
  return yenOr0(totalSalesTax * (1 - deemed));
}

// --- 2割特例 (軽減税率混在) ---------------------------------------------

/**
 * 2割特例による納付消費税額を概算する (軽減税率混在対応)。
 *   納付税額 = 売上に係る消費税額 × 20%
 */
export function calcTwentyPercentTax(
  sales: AmountByRate,
  p: BusinessConsumptionParams = DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
): number {
  return yenOr0(taxOf(sales, p.rates) * p.twentyPercentRate);
}

/**
 * 3割特例による納付消費税額を概算する (個人事業者の令和 9 年分・令和 10 年分)。
 *   納付税額 = 売上に係る消費税額 × 30%
 */
export function calcThirtyPercentTax(
  sales: AmountByRate,
  p: BusinessConsumptionParams = DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
): number {
  return yenOr0(taxOf(sales, p.rates) * p.thirtyPercentRate);
}

// --- 免税 / 簡易課税の適用判定 ------------------------------------------

/**
 * 基準期間の課税売上高から免税事業者か否かを判定する。
 *   課税売上高 1,000万円以下 → 免税事業者 (true)
 * 非有限・負は 0 とみなす (= 免税)。
 */
export function isTaxExempt(baseTaxableSales: number, threshold = EXEMPTION_THRESHOLD): boolean {
  return nonNeg(baseTaxableSales) <= threshold;
}

/**
 * 基準期間の課税売上高から簡易課税を選択できるか判定する。
 *   課税売上高 5,000万円以下 → 選択可 (true)
 */
export function canUseSimplified(baseTaxableSales: number, threshold = SIMPLIFIED_ELIGIBILITY_THRESHOLD): boolean {
  return nonNeg(baseTaxableSales) <= threshold;
}

// --- 3方式の有利判定 ----------------------------------------------------

export interface BusinessTaxComparison {
  /** 本則課税の納付税額。 */
  readonly standard: number;
  /** 簡易課税の納付税額。 */
  readonly simplified: number;
  /** 2割特例の納付税額。 */
  readonly twentyPercent: number;
  /** 3割特例の納付税額 (参考として常に出す。候補に入るかは `MethodAvailability.thirtyPercent`)。 */
  readonly thirtyPercent: number;
  /** 適用した加重平均みなし仕入率 (簡易課税)。 */
  readonly appliedDeemedRate: number;
  /** 納付額が最も少ない方式。 */
  readonly best: ConsumptionTaxMethod;
  /** 最小の納付税額。 */
  readonly bestAmount: number;
}

/**
 * どの方式が**選べるか**。3 方式のうち 2 つは条件付きなので、
 * 「いちばん安い方式」を選ぶ前にここで外す。
 *
 * なぜ要るか (2026-09-06 実測): 画面は簡易課税の欄に
 * 「基準期間 5,000 万円超は選択不可」と**自分で書いておきながら**、
 * その欄に「· 最有利」の札を付け、税負担合計まで
 * 「消費税は最有利方式（簡易課税）で合算」と言っていた ——
 * **選べないと宣言した方式で合計を出していた**。同じ card の中で矛盾する。
 *
 * 省略時は両方 true (従来どおり全方式から選ぶ)。
 */
export interface MethodAvailability {
  /** 簡易課税 (基準期間の課税売上高 5,000 万円以下 + 事前届出)。 */
  readonly simplified?: boolean;
  /** 2 割特例 (インボイス登録で免税から課税になった事業者の経過措置)。 */
  readonly twentyPercent?: boolean;
  /**
   * 3割特例 (個人事業者の令和 9 年分・令和 10 年分)。**省略時は false** —— 他の 2 つと逆で、
   * 対象が区分と年分で決まるので、言い切れるとき (個人事業者かつ対象年分) だけ true にする。
   */
  readonly thirtyPercent?: boolean;
}

/**
 * 本則・簡易・2割特例 (・3割特例) の納付税額を比較し、最も納付が少ない方式を返す。
 * 同値の場合は本則 → 簡易 → 2割特例 → 3割特例 の順 (本則を優先) で確定する
 * (`<` は厳密比較; `<=` ではない)。
 *
 * @param segments 事業区分ごとの課税売上 (税率別・税抜)
 * @param purchases 本則課税で控除する課税仕入 (税率別・税抜) の合計
 * @param available 選べる方式 (条件を満たさない方式は最有利の候補から外す)
 */
export function compareBusinessTaxMethods(
  segments: readonly BusinessSegment[],
  purchases: AmountByRate,
  p: BusinessConsumptionParams = DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
  available: MethodAvailability = {},
): BusinessTaxComparison {
  return compareBusinessTaxMethodsWithStandard(
    segments,
    calcStandardTax(totalSalesOf(segments), purchases, p.rates),
    p,
    available,
  );
}

/** 事業区分ごとの課税売上を税率別に合計する。 */
function totalSalesOf(segments: readonly BusinessSegment[]): AmountByRate {
  return segments.reduce<AmountByRate>(
    (acc, seg) => ({
      standard: acc.standard + nonNeg(seg.sales.standard),
      reduced: acc.reduced + nonNeg(seg.sales.reduced),
    }),
    { standard: 0, reduced: 0 },
  );
}

/**
 * `compareBusinessTaxMethods` と同じ比較を、**本則課税の納付税額を呼ぶ側が渡す**形で行う。
 *
 * 上の関数の本則課税は「課税仕入れの消費税を全額引ける」前提の式 (`calcStandardTax`) で、
 * 非課税売上の按分もインボイスの無い仕入れも見ない。`calcStandardTaxDetailed` で求めた
 * 納付税額 (`payable`) をここへ渡すと、**くわしく計算した本則課税**で最有利を決められる。
 * 簡易課税・2割特例・3割特例の式と、同値のときの順序は上の関数と同じ。
 *
 * @param standard 本則課税の納付税額 (円・還付見込みなら負)
 */
export function compareBusinessTaxMethodsWithStandard(
  segments: readonly BusinessSegment[],
  standard: number,
  p: BusinessConsumptionParams = DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
  available: MethodAvailability = {},
): BusinessTaxComparison {
  const totalSales = totalSalesOf(segments);
  const simplified = calcSimplifiedTax(segments, p.rates);
  const twentyPercent = calcTwentyPercentTax(totalSales, p);
  const thirtyPercent = calcThirtyPercentTax(totalSales, p);
  const appliedDeemedRate = weightedDeemedRate(segments, p.rates);

  // 本則課税はいつでも選べる (届出も期限も無い) ので、比較の土台に置く。
  let best: ConsumptionTaxMethod = 'standard';
  let bestAmount = standard;
  if (available.simplified !== false && simplified < bestAmount) {
    best = 'simplified';
    bestAmount = simplified;
  }
  if (available.twentyPercent !== false && twentyPercent < bestAmount) {
    best = 'twenty-percent';
    bestAmount = twentyPercent;
  }
  // 3割特例は言い切れるとき (個人事業者かつ対象年分 = 呼ぶ側が true にしたとき) だけ候補に入る。
  if (available.thirtyPercent === true && thirtyPercent < bestAmount) {
    best = 'thirty-percent';
    bestAmount = thirtyPercent;
  }
  return { standard, simplified, twentyPercent, thirtyPercent, appliedDeemedRate, best, bestAmount };
}
