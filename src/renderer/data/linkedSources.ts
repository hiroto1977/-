/**
 * 連携するグラフの表を、自分の記録から作る (2026-12-30 · 利用者の依頼「後で様々な事業とも連携出来る様にして」)。
 *
 * 売上集計 (売り先 × 月) と KPI 実績 (事業 × 月・費用 × 月) の記録を、`LinkedTable` (項目 × 時点) へ畳む。
 * 読める行を選ぶのは、売上集計・KPI の画面と同じ漏斗 (`readableSalesRows` / `readableKpiRows`) ——
 * ここで選び直すと、同じ記録について画面ごとに合計が変わる。落とした件数は一緒に返す (図の下で言う)。
 */

import { CHANNEL_LABEL, SALES_CHANNELS, readableSalesRows, type SalesEntry } from './sales';
import { kpiUnitText, readableKpiRows, type KpiActual } from './kpiActuals';
import { MAX_PROJECT_NAME_CHARS, readProject, readProjectCost } from './projects';
import { YEARS, fundPlanForm, fundPlanOf, type FundPlan } from './fundPlan';
import { displayField } from '../../shared/apiResponse';
import { nonNeg } from '../../shared/num';
import { isCalendarMonth } from '../../shared/isoDate';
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
  // 月として読めない字は入れない (次の月を数えられず、並べる輪が終わらなくなる)。
  const sorted = [...new Set(months)].filter(isCalendarMonth).sort();
  const all: string[] = [];
  // 記録が 1 つも無ければ、最初も最後も無い (比べても成り立たないので、1 度も回らない)。
  for (let m = sorted[0] as string; m <= (sorted[sorted.length - 1] as string); m = nextMonth(m)) all.push(m);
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
  // 売上の大きい順。同じ額なら名前の順 (先に名前で並べておく —— 並べ替えは、同じ額の順を保つ)。
  const units = [...total.keys()].sort().sort((a, b) => (total.get(b) as number) - (total.get(a) as number));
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
    note: cutNote(span.cut) + (more > 0 ? `売上高の大きい ${LINKED_UNITS_MAX} 事業を描いています（ほかの ${more} 事業は入れていません）。` : ''),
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

/** 名前の無いプロジェクトの呼び方。 */
export const UNNAMED_PROJECT_LABEL = '名前の無いプロジェクト';

type Row = Readonly<Record<string, unknown>>;

/**
 * プロジェクト管理の「使ったお金」→ プロジェクト × 月 の額。使った額の大きい順に 6 件まで。
 * 日付か金額が読めない行・プロジェクトが見つからない行は入れない (数は返す)。記録の無い月は 0。
 */
export function projectCostSource(projects: readonly Row[], costs: readonly Row[]): LinkedSource | null {
  const names = new Map(projects.map(readProject).map((p) => [p.key, p.name]));
  const read = costs.map(readProjectCost);
  const ok = read.flatMap((c) => (c.date !== '' && c.amount !== null && names.has(c.project) ? [{ project: c.project, month: c.date.slice(0, 7), amount: c.amount }] : []));
  const span = monthSpan(ok.map((c) => c.month));
  if (span.months.length === 0) return null;
  const inSpan = ok.filter((c) => span.months.includes(c.month));
  const total = new Map<string, number>();
  for (const c of inSpan) total.set(c.project, (total.get(c.project) ?? 0) + c.amount);
  // 使った額の大きい順。同じ額なら印の順 (先に印で並べておく)。
  const keys = [...total.keys()].sort().sort((a, b) => (total.get(b) as number) - (total.get(a) as number));
  const kept = keys.slice(0, LINKED_UNITS_MAX);
  const more = keys.length - kept.length;
  // 同じ名前のプロジェクトは、2 つ目から番号を付けて見分ける。
  const seen = new Map<string, number>();
  const labels = kept.map((k) => {
    const name = displayField(names.get(k), MAX_PROJECT_NAME_CHARS) || UNNAMED_PROJECT_LABEL;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  });
  return {
    id: 'own-project-costs',
    label: '自分の記録: プロジェクトごとの使ったお金 (月次)',
    description: '「プロジェクト管理」に入れた「使ったお金」を、プロジェクトと月で合計した表。記録の無い月は 0。',
    unit: LINKED_MONEY_UNIT,
    table: {
      rows: labels,
      cols: monthLabels(span.months),
      values: kept.map((k) => span.months.map((m) => toMan(inSpan.filter((c) => c.project === k && c.month === m).reduce((a, c) => a + c.amount, 0)))),
    },
    dropped: read.length - ok.length,
    note: cutNote(span.cut) + (more > 0 ? `使った額の大きい ${LINKED_UNITS_MAX} 件を描いています（ほかの ${more} 件は入れていません）。` : ''),
  };
}

/**
 * 資金計画の年ごとの、お金の出ていく先 (計画に入れた額そのまま・万円・税込み)。仕入れだけは、売上 × 原価率で数える。
 * 売上は並べない —— 入るお金と出るお金を同じ表に置くと、合計と円グラフが意味の無い数になる。
 */
const PLAN_ROWS: readonly { readonly label: string; readonly of: (p: FundPlan, y: (typeof YEARS)[number]) => number }[] = [
  { label: '仕入れ', of: (p, y) => ((nonNeg(p[`salesReduced${y}`]) + nonNeg(p[`salesStandard${y}`])) * nonNeg(p.costPct)) / 100 },
  { label: '人件費', of: (p, y) => nonNeg(p[`labor${y}`]) },
  { label: 'そのほかの経費', of: (p, y) => nonNeg(p[`other${y}`]) },
  { label: '借入の返済と利息', of: (p, y) => nonNeg(p[`repay${y}`]) + nonNeg(p[`interest${y}`]) },
];

/**
 * 保存した 3 年の資金計画 → お金の出ていく先 × 年 (計画に入れた額・税込み)。税金と月ごとの現金は、資金計画の画面が数える
 * (ここで数え直さない)。保存が無い・どの額も 0 なら null。
 */
export function fundPlanSource(saved: Row | null): LinkedSource | null {
  // 壊れた保存値は、資金計画の画面と同じ読み方で 0 へ寄せる (保存が無ければ、どの額も 0 —— 下で null になる)。
  const plan = fundPlanOf(fundPlanForm(saved as FundPlan | null));
  const values = PLAN_ROWS.map((r) => YEARS.map((y) => Math.round(r.of(plan, y) * 10) / 10));
  if (values.every((row) => row.every((v) => v === 0))) return null;
  return {
    id: 'own-fund-plan',
    label: '自分の計画: 3年の資金計画のお金の出ていく先 (年ごと)',
    description: '「3年の資金計画」に保存した計画の、年ごとのお金の出ていく先 (計画に入れた額・税込み)。仕入れは売上 × 原価率。税金と設備の投資は入れていません。',
    unit: LINKED_MONEY_UNIT,
    table: { rows: PLAN_ROWS.map((r) => r.label), cols: YEARS.map((y) => `${y}年目`), values },
    dropped: 0,
    note: '',
  };
}

export interface OwnRecords {
  readonly sales: readonly SalesEntry[];
  readonly actuals: readonly KpiActual[];
  readonly projects: readonly Row[];
  readonly projectCosts: readonly Row[];
  /** 保存した資金計画 (いちばん新しい 1 件)。無ければ null。 */
  readonly fundPlan: Row | null;
}

/** 自分の記録から作れる表の全部 (作れた物だけ・この順)。 */
export function ownLinkedSources(own: OwnRecords): readonly LinkedSource[] {
  return [salesChannelSource(own.sales), kpiUnitSource(own.actuals), kpiCostSource(own.actuals), projectCostSource(own.projects, own.projectCosts), fundPlanSource(own.fundPlan)].filter((s): s is LinkedSource => s !== null);
}
