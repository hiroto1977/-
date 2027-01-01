/**
 * 3 年の資金計画から、年ごとの財務指標を出す (2027-01-01 · 利用者の依頼「過去の10数種類の指標も可能なら組み込んで」)。
 *
 * 指標の式は経営サマリーの財務分析と同じ物 (`financialRatios.ts`) を使い、ここでは式に渡す決算書の数字だけを計画から組む。
 * 年の終わりの貸借対照表は、計画の現金・まだ入っていない代金・設備・借入・まだ納めていない税金から作る
 * (資産の合計 = 負債 + 自己資本 になることは、検査が別に組んだ自己資本で確かめる)。
 *
 * 在庫と仕入れの後払いは計画に無い (売れた月に払う) ので 0 で、在庫の回転率は出ない。
 */
import type { FundPlan, FundPlanResult } from './fundPlan';
import { FUND_PLAN_YEARS, GAP_DUST, YEARS } from './fundPlan';
import { computeFinancialRatios, radarAxes, type FinancialInputs, type RadarAxis } from './financialRatios';
import type { RadarBands } from '../../shared/financialHealthBands';
import { nonNeg } from '../../shared/num';

/** 納め終えた税金に残る計算の端数を 0 にする (端数で割ると、比率がとても大きい数になる)。 */
const settled = (v: number): number => (Math.abs(v) < GAP_DUST ? 0 : v);

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/** 年ごとの決算書の数字 (万円)。 */
export function fundPlanStatements(p: FundPlan, r: FundPlanResult): readonly FinancialInputs[] {
  const repay = YEARS.map((y) => nonNeg(p[`repay${y}`]));
  return r.years.map((y, k) => {
    const past = r.years.slice(0, k + 1);
    const months = r.months.slice(0, (k + 1) * 12);
    // まだ入っていない代金。
    const receivable = sum(months.map((m) => m.sales - m.receipts));
    // まだ納めていない税金 (マイナスは、まだ戻っていない税金)。流れは納めるとマイナス。
    const owed = [
      sum(past.map((v) => v.vat)) + sum(months.map((m) => m.vat)),
      sum(past.map((v) => v.corp)) + sum(months.map((m) => m.corp)),
    ].map(settled);
    const taxPayable = sum(owed.map(nonNeg));
    const taxRefund = sum(owed.map((v) => nonNeg(-v)));
    const fixedAssets = nonNeg(p.investUntaxed) + nonNeg(p.investTaxed) - sum(past.map((v) => v.assetVat + v.depreciation));
    const debt = nonNeg(p.loan) - sum(past.map((v) => v.repay));
    // 1 年以内に返す元金。3 年目の次の年の返済は計画に無いので、3 年目と同じ額と見る。
    const soon = Math.min(nonNeg(debt), repay[Math.min(k + 1, FUND_PLAN_YEARS - 1)]!);
    // 足りない現金は、すぐ要るお金 (流動負債) として数える。
    const currentAssets = nonNeg(y.cash) + receivable + taxRefund;
    const currentLiabilities = nonNeg(-y.cash) + taxPayable + soon;
    const totalAssets = currentAssets + fixedAssets;
    const fixedLiabilities = debt - soon;
    return {
      revenue: y.sales - y.vatOut,
      cogs: y.cost - y.costVat,
      operatingProfit: y.operating,
      ordinaryProfit: y.beforeTax,
      netProfit: y.afterTax,
      depreciation: y.depreciation,
      laborCost: y.labor,
      interestExpense: y.interest,
      totalAssets,
      equity: totalAssets - currentLiabilities - fixedLiabilities,
      currentAssets,
      currentLiabilities,
      fixedAssets,
      fixedLiabilities,
      accountsReceivable: receivable,
      inventory: 0,
      accountsPayable: 0,
      interestBearingDebt: debt,
    };
  });
}

/** 指標 1 つの 3 年分。並びと呼び名は財務分析と同じ。 */
export interface FundIndicatorRow {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  /** 大きいほど良いか (小さいほど良い指標もある)。 */
  readonly higherIsBetter: boolean;
  readonly years: readonly Pick<RadarAxis, 'raw' | 'score'>[];
}

export interface FundIndicators {
  readonly rows: readonly FundIndicatorRow[];
  /** 年ごとの点数の平均 (出せた指標だけ・1 つも無ければ null) と、数えた指標の数。 */
  readonly averages: readonly { readonly score: number | null; readonly count: number }[];
  readonly notes: readonly string[];
}

/** 自己資本がマイナスの年は、割る相手がマイナスになって符号が裏返る (赤字が良い数字に見える) ので出さない。 */
const NEEDS_EQUITY: readonly string[] = ['roe', 'fixedLongTermFit'];

export function fundIndicators(p: FundPlan, r: FundPlanResult, bands: RadarBands): FundIndicators {
  const statements = fundPlanStatements(p, r);
  const axes = statements.map((f) =>
    radarAxes(computeFinancialRatios(f), bands).map((a) => (f.equity <= 0 && NEEDS_EQUITY.includes(a.key) ? { ...a, raw: null, score: null } : a)),
  );
  const rows = axes[0]!.map((a, i) => {
    const band = bands[a.key as keyof RadarBands];
    return { key: a.key, label: a.label, unit: a.unit, higherIsBetter: band.good > band.bad, years: axes.map((year) => year[i]!) };
  });
  const averages = axes.map((year) => {
    const scores = year.flatMap((a) => (a.score === null ? [] : [a.score]));
    return { score: scores.length === 0 ? null : Math.round(sum(scores) / scores.length), count: scores.length };
  });
  const last = statements[FUND_PLAN_YEARS - 1]!;
  const notes = [
    '在庫と、仕入れの後払いは計画に無いので、0 として数えています (棚卸資産回転率は出ません)。',
    '3 年目の「1 年以内に返すお金」は、3 年目の返済と同じ額と見ています。',
    '売上の代金が売れた月に入る計画では、売上債権回転率は出ません。',
  ];
  const short = statements.flatMap((f, k) => (f.equity <= 0 ? [`${k + 1}年目`] : []));
  if (short.length > 0) notes.push(`${short.join('・')}は、負債が資産より多いか同じです (自己資本が残りません)。自己資本利益率と固定長期適合率は出しません。`);
  if (last.fixedAssets < 0) notes.push('減価償却の 3 年分が、投資の額より大きくなっています。どちらかの欄を確かめてください。');
  if (last.interestBearingDebt < 0) notes.push('返済の 3 年分が、借入の額より大きくなっています。どちらかの欄を確かめてください。');
  return { rows, averages, notes };
}
