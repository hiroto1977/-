/**
 * 連携するグラフの表を、自分の記録から作る (2026-12-30 · 利用者の依頼「後で様々な事業とも連携出来る様にして」)。
 *
 * 売上集計 (売り先 × 月) と KPI 実績 (事業 × 月・費用 × 月) の記録を、`LinkedTable` (項目 × 時点) へ畳む。
 * 読める行を選ぶのは、売上集計・KPI の画面と同じ漏斗 (`readableSalesRows` / `readableKpiRows`) ——
 * ここで選び直すと、同じ記録について画面ごとに合計が変わる。落とした件数は一緒に返す (図の下で言う)。
 */

import { CHANNEL_LABEL, SALES_CHANNELS, readableSalesRows, type SalesEntry } from './sales';
import { kpiUnitText, readableKpiRows, type KpiActual } from './kpiActuals';
import type { LinkedTable } from './linkedCharts';

/** 図に並べる月の数の上限 (いちばん新しい月から数える)。横軸に読める字で並ぶ数。 */
export const LINKED_MONTHS_MAX = 12;
/** 図に並べる事業の数の上限 (売上の大きい順)。色が 6 つなので、それより多いと見分けられない。 */
export const LINKED_UNITS_MAX = 6;
/** 金額の単位。円のままだと目盛りの字が溝に収まらない。 */
export const LINKED_MONEY_UNIT = '万円';

export interface LinkedSource {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly unit: string;
  readonly table: LinkedTable;
  /** 読めずに入れなかった記録の数。 */
  readonly dropped: number;
  /** 並べきれずに入れなかった月・項目についての断り (無ければ '')。 */
  readonly note: string;
}

const toMan = (yen: number): number => Math.round(yen / 1000) / 10;

/** `YYYY-MM` の次の月。 */
function nextMonth(ym: string): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/**
 * 記録のある月から、図に並べる月を決める: いちばん新しい月まで、間の月も抜かずに、新しいほうから 12 か月。
 * 記録の無い月を抜くと、折れ線の横の間隔が時間と合わなくなる。
 */
export function monthSpan(months: readonly string[]): { readonly months: readonly string[]; readonly cut: number } {
  const sorted = [...new Set(months)].sort();
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined || last === undefined) return { months: [], cut: 0 };
  const all: string[] = [];
  for (let m = first; m <= last; m = nextMonth(m)) all.push(m);
  const kept = all.slice(-LINKED_MONTHS_MAX);
  return { months: kept, cut: all.length - kept.length };
}

/** 横軸の月の名前。最初の月と 1 月には年を付ける (`26/4月`)。 */
export function monthLabels(months: readonly string[]): readonly string[] {
  return months.map((ym, i) => {
    const m = Number(ym.slice(5, 7));
    return i === 0 || m === 1 ? `${ym.slice(2, 4)}/${m}月` : `${m}月`;
  });
}

const cutNote = (cut: number): string => (cut > 0 ? `いちばん新しい ${LINKED_MONTHS_MAX} か月を描いています（それより前の ${cut} か月は入れていません）。` : '');

/** 売上集計の記録 → 売り先 × 月 の売上。記録のある売り先だけを並べる。読める記録が無ければ null。 */
export function salesChannelSource(entries: readonly SalesEntry[]): LinkedSource | null {
  const read = readableSalesRows(entries);
  const span = monthSpan(read.rows.map((e) => e.date.slice(0, 7)));
  if (span.months.length === 0) return null;
  const inSpan = read.rows.filter((e) => span.months.includes(e.date.slice(0, 7)));
  const channels = SALES_CHANNELS.filter((c) => inSpan.some((e) => e.channel === c));
  return {
    id: 'own-sales-channels',
    label: '自分の記録: 売り先ごとの売上 (月次)',
    description: '「売上集計」に入れた記録を、売り先と月で合計した表。記録の無い月は 0。',
    unit: LINKED_MONEY_UNIT,
    table: {
      rows: channels.map((c) => CHANNEL_LABEL[c]),
      cols: monthLabels(span.months),
      // 売上の記録は、あるだけを足す (その月に記録が無い売り先は 0)。
      values: channels.map((c) => span.months.map((m) => toMan(inSpan.filter((e) => e.channel === c && e.date.slice(0, 7) === m).reduce((a, e) => a + e.amount, 0)))),
    },
    dropped: read.dropped,
    note: cutNote(span.cut),
  };
}

/** KPI 実績 → 事業 × 月 の売上高。実績を入れていない月は「値なし」(0 にしない)。売上の大きい順に 6 事業まで。 */
export function kpiUnitSource(actuals: readonly KpiActual[]): LinkedSource | null {
  const read = readableKpiRows(actuals);
  const span = monthSpan(read.rows.map((r) => r.period));
  if (span.months.length === 0) return null;
  const inSpan = read.rows.filter((r) => span.months.includes(r.period));
  const total = new Map<string, number>();
  for (const r of inSpan) total.set(kpiUnitText(r), (total.get(kpiUnitText(r)) ?? 0) + r.revenue);
  // 売上の大きい順。同じ額なら名前の順 (並びが記録の順で変わらないように)。
  const units = [...total.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([u]) => u);
  const kept = units.slice(0, LINKED_UNITS_MAX);
  const more = units.length - kept.length;
  return {
    id: 'own-kpi-units',
    label: '自分の記録: 事業ごとの売上高 (月次)',
    description: '「経営指標・損益分岐点」に入れた実績の売上高を、事業と月で並べた表。実績を入れていない月は値なし。',
    unit: LINKED_MONEY_UNIT,
    table: {
      rows: kept,
      cols: monthLabels(span.months),
      values: kept.map((u) =>
        span.months.map((m) => {
          const rows = inSpan.filter((r) => kpiUnitText(r) === u && r.period === m);
          return rows.length === 0 ? null : toMan(rows.reduce((a, r) => a + r.revenue, 0));
        }),
      ),
    },
    dropped: read.dropped,
    note: [cutNote(span.cut), more > 0 ? `売上高の大きい ${LINKED_UNITS_MAX} 事業を描いています（ほかの ${more} 事業は入れていません）。` : ''].filter((s) => s !== '').join(''),
  };
}

/** 費用の項目 (KPI 実績の欄)。人件費は販管費の内数なので、販管費からは引いて並べる。 */
const COST_ROWS: readonly { readonly label: string; readonly of: (r: KpiActual) => number }[] = [
  { label: '売上原価', of: (r) => r.cogs },
  { label: '広告宣伝費', of: (r) => r.advertising },
  { label: '人件費', of: (r) => r.laborCost ?? 0 },
  { label: '販管費ほか', of: (r) => r.sga - (r.laborCost ?? 0) },
  { label: '減価償却費', of: (r) => r.depreciation },
];

/** KPI 実績 → 費用の項目 × 月 (全事業の合計)。実績を入れていない月は「値なし」。 */
export function kpiCostSource(actuals: readonly KpiActual[]): LinkedSource | null {
  const read = readableKpiRows(actuals);
  const span = monthSpan(read.rows.map((r) => r.period));
  if (span.months.length === 0) return null;
  return {
    id: 'own-kpi-costs',
    label: '自分の記録: 費用の内訳 (月次)',
    description: '「経営指標・損益分岐点」に入れた実績の費用を、項目と月で合計した表 (全事業の合計)。人件費は販管費の内数なので、販管費からは引いてあります。',
    unit: LINKED_MONEY_UNIT,
    table: {
      rows: COST_ROWS.map((c) => c.label),
      cols: monthLabels(span.months),
      values: COST_ROWS.map((c) =>
        span.months.map((m) => {
          const rows = read.rows.filter((r) => r.period === m);
          return rows.length === 0 ? null : toMan(rows.reduce((a, r) => a + c.of(r), 0));
        }),
      ),
    },
    dropped: read.dropped,
    note: cutNote(span.cut),
  };
}

/** 自分の記録から作れる表の全部 (作れた物だけ・この順)。 */
export function ownLinkedSources(sales: readonly SalesEntry[], actuals: readonly KpiActual[]): readonly LinkedSource[] {
  return [salesChannelSource(sales), kpiUnitSource(actuals), kpiCostSource(actuals)].filter((s): s is LinkedSource => s !== null);
}
