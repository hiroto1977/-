/**
 * 入れた記録 (貸借対照表と月ごとの実績) から、決算ごとの財務指標 15 種類を出す (2027-01-01)。
 *
 * 1 つの列は 1 つの基準日。売上や費用は、基準日の月までの 12 か月の実績を足す —— 12 か月そろっていなければ、
 * 足りない分を 0 と見ず、売上や費用を使う指標を出さない (回転率や償還年数が、本当より悪い数字に見えるため)。
 * 分からない数は NaN で渡し、それを使う指標だけが「—」になる (`indicatorTable.ts`)。
 */
import { balanceSheetAsOfKey, compareBalanceSheetRecords, normalizeBalanceSheet, type BalanceSheet, type BalanceSheetRecordLike } from './balanceSheet';
import type { FinancialInputs } from './financialRatios';
import { indicatorTable, noEquityNotes, type IndicatorTable } from './indicatorTable';
import { computeKpiMetrics, isValidPeriod, readableKpiRows, summarizeFundamentals, type KpiActual } from './kpiActuals';
import type { RadarBands } from '../../shared/financialHealthBands';

const UNKNOWN = Number.NaN;
/** 1 度に並べる決算の数 (スマホの幅に収まる数)。 */
export const SHOWN_SHEETS = 3;
/** 折れ線で見る決算の数 (年 1 回の決算で 10 年分)。 */
export const TREND_SHEETS = 10;
/** 選べる決算の数の天井 (復元で大量の行が入っても、選ぶ欄が固まらない)。 */
export const MAX_SHEETS = 60;

export interface IndicatorSheet {
  /** 基準日 (入れたとおり)。 */
  readonly asOf: string;
  /** 基準日の月 (YYYY-MM)。 */
  readonly month: string;
  readonly sheet: BalanceSheet;
}

export interface IndicatorSheets {
  /** 基準日の新しい順。同じ月の控えは 1 つ (基準日の新しい方・同じなら後に入れた方)。 */
  readonly sheets: readonly IndicatorSheet[];
  /** 基準日が無いか、0 円と見るしかない欄が在って、使わなかった控えの数。 */
  readonly skipped: number;
}

export function indicatorSheets(records: readonly (BalanceSheetRecordLike & { readonly data: BalanceSheet })[]): IndicatorSheets {
  const byMonth = new Map<string, IndicatorSheet>();
  let skipped = 0;
  for (const r of [...records].sort(compareBalanceSheetRecords)) {
    const asOf = balanceSheetAsOfKey(r.data.asOf);
    const month = asOf.slice(0, 7);
    const sheet = normalizeBalanceSheet(r.data);
    if (!isValidPeriod(month) || sheet.unreadableFields!.zeroed.length > 0) skipped += 1;
    else if (!byMonth.has(month)) byMonth.set(month, { asOf: asOf.slice(0, 10), month, sheet });
  }
  return { sheets: [...byMonth.values()].slice(0, MAX_SHEETS), skipped };
}

const monthIndex = (period: string): number => Number(period.slice(0, 4)) * 12 + Number(period.slice(5));

/** 基準日の月までの 12 か月の実績と、そのうち実績の在る月の数。 */
function yearTo(month: string, actuals: readonly KpiActual[]): { readonly rows: readonly KpiActual[]; readonly months: number } {
  const end = monthIndex(month);
  const rows = actuals.filter((a) => monthIndex(a.period) <= end && monthIndex(a.period) > end - 12);
  return { rows, months: new Set(rows.map((a) => a.period)).size };
}

function statementOf({ month, sheet: b }: IndicatorSheet, actuals: readonly KpiActual[]): { readonly input: FinancialInputs; readonly months: number; readonly noLabor: boolean } {
  const { rows, months } = yearTo(month, actuals);
  const full = months === 12;
  const f = summarizeFundamentals(rows);
  const known = (v: number): number => (full ? v : UNKNOWN);
  const noLabor = full && rows.some((a) => a.laborCost === undefined);
  const totalAssets = b.currentAssets + b.fixedAssets;
  return {
    months,
    noLabor,
    input: {
      revenue: known(f.revenue),
      cogs: known(f.cogs),
      operatingProfit: known(computeKpiMetrics(f).operatingProfit),
      // 支払利息などを入れる欄が無いので、経常利益は分からない。
      ordinaryProfit: UNKNOWN,
      netProfit: b.netIncome,
      depreciation: known(f.depreciation),
      laborCost: known(rows.reduce((sum, a) => sum + (a.laborCost ?? UNKNOWN), 0)),
      totalAssets,
      equity: totalAssets - b.currentLiabilities - b.fixedLiabilities,
      currentAssets: b.currentAssets,
      currentLiabilities: b.currentLiabilities,
      fixedAssets: b.fixedAssets,
      fixedLiabilities: b.fixedLiabilities,
      accountsReceivable: b.accountsReceivable ?? UNKNOWN,
      inventory: b.inventory ?? UNKNOWN,
      accountsPayable: b.accountsPayable ?? UNKNOWN,
      interestBearingDebt: b.interestBearingDebt ?? UNKNOWN,
    },
  };
}

/** 貸借対照表の任意の欄と、空だと出ない指標。 */
const OPTIONAL: readonly (readonly [keyof BalanceSheet, string])[] = [
  ['accountsReceivable', '売上債権'],
  ['inventory', '棚卸資産'],
  ['accountsPayable', '仕入債務'],
  ['interestBearingDebt', '有利子負債'],
];

export interface RecordIndicators extends IndicatorTable {
  /** 列の見出し (基準日・古い順)。 */
  readonly columns: readonly string[];
  readonly notes: readonly string[];
}

/** `latest` は、いちばん新しい列にする決算の番号 (`sheets` の並び・0 がいちばん新しい)。そこから過去へ `count` 個並べる。 */
export function recordIndicators(sheets: readonly IndicatorSheet[], latest: number, actuals: readonly KpiActual[], bands: RadarBands, count = SHOWN_SHEETS): RecordIndicators {
  const shown = sheets.slice(latest, latest + count).reverse();
  const rows = readableKpiRows(actuals).rows;
  const made = shown.map((s) => statementOf(s, rows));
  const inputs = made.map((m) => m.input);
  const columns = shown.map((s) => s.asOf);
  const notes = [
    '経常利益率は、支払利息などを入れる欄が無いので出ません。当期純利益は、貸借対照表に入れた額です。',
    ...made.flatMap((m, k) => (m.months === 12 ? [] : [`${columns[k]}は、その月までの 12 か月のうち実績が ${m.months} か月分なので、売上や費用を使う指標は出しません。`])),
    ...made.flatMap((m, k) => (m.noLabor ? [`${columns[k]}は、人件費を入れていない実績が在るので、労働分配率は出しません。`] : [])),
    ...shown.flatMap(({ sheet }, k) => {
      const blank = OPTIONAL.filter(([key]) => sheet[key] === undefined).map(([, label]) => label);
      return blank.length === 0 ? [] : [`${columns[k]}は、貸借対照表の${blank.join('・')}が空なので、それを使う指標は出しません。`];
    }),
    ...noEquityNotes(inputs, columns),
  ];
  return { ...indicatorTable(inputs, bands), columns, notes };
}
