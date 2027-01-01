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
import { CYCLE_ITEM_LABELS, cycleMonths, fundCycleForm, type CycleMonth, type FundCycle } from './fundCycle';
import { YEARS, fundPlanForm, fundPlanOf, type FundPlan } from './fundPlan';
import { displayField } from '../../shared/apiResponse';
import { nonNeg } from '../../shared/num';
import { addIsoMonths, isCalendarMonth } from '../../shared/isoDate';
import type { LinkedTable } from './linkedCharts';

/** 図に並べる時点の数の上限 (1 つの範囲・月でも四半期でも年でも同じ)。横軸に読める字で並ぶ数。 */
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
  /** 時点のまとめ方。まとめ方を選べない題材 (資金計画 —— 計画の年) は null。 */
  readonly by: LinkedPeriod | null;
  readonly table: LinkedTable;
  /** 読めずに入れなかった記録の数。 */
  readonly dropped: number;
  /** 並べきれずに入れなかった月・項目についての断り (無ければ '')。 */
  readonly note: string;
  /** 描いている範囲の前・後にある時点の数と、いくつ前の範囲か (2026-12-31)。年で決まっている題材 (資金計画) はどれも 0。 */
  readonly older: number;
  readonly newer: number;
  readonly back: number;
  /** 描いている範囲の呼び方 (`2025年4月 〜 2026年3月`)。範囲を動かせない題材は ''。 */
  readonly range: string;
}

const toMan = (yen: number): number => Math.round(yen / 1000) / 10;

/** 時点のまとめ方。四半期と年は、暦の区切り (1〜3 月・1〜12 月)。決算の期は見ない。 */
export const LINKED_PERIODS = ['month', 'quarter', 'year'] as const;
export type LinkedPeriod = (typeof LINKED_PERIODS)[number];
/** まとめ方の呼び方: 選ぶ欄の字・題材の名前の印・文の中の語・数えるときの語。 */
export const LINKED_PERIOD_WORDS: Readonly<Record<LinkedPeriod, { readonly choice: string; readonly tag: string; readonly word: string; readonly count: string }>> = {
  month: { choice: '月ごと', tag: '月次', word: '月', count: 'か月' },
  quarter: { choice: '四半期ごと', tag: '四半期', word: '四半期', count: '四半期' },
  year: { choice: '年ごと', tag: '年次', word: '年', count: '年' },
};

/** 月 (`YYYY-MM`) が入る時点の印: 月はそのまま・四半期は `YYYY-Qn`・年は `YYYY`。 */
export function periodOf(ym: string, by: LinkedPeriod): string {
  if (by === 'month') return ym;
  const y = ym.slice(0, 4);
  return by === 'year' ? y : `${y}-Q${Math.ceil(Number(ym.slice(5, 7)) / 3)}`;
}

/** 次の時点の印。 */
function nextPeriod(key: string, by: LinkedPeriod): string {
  const y = Number(key.slice(0, 4));
  if (by === 'year') return String(y + 1);
  // 月は 12・四半期は 4 で年が替わる。
  const last = by === 'month' ? 12 : 4;
  const n = Number(key.slice(by === 'month' ? 5 : 6));
  const next = n === last ? 1 : n + 1;
  const head = `${n === last ? y + 1 : y}-`;
  return by === 'month' ? head + String(next).padStart(2, '0') : `${head}Q${next}`;
}

/** 図に並べる時点の範囲。 */
export interface PeriodSpan {
  readonly periods: readonly string[];
  /** この範囲より前にある時点の数。 */
  readonly cut: number;
  /** この範囲より後にある時点の数 (いちばん新しい範囲なら 0)。 */
  readonly after: number;
  /** いくつ前の範囲か (0 = いちばん新しい範囲)。頼まれた数だけ範囲が無ければ、いちばん古い範囲で止まる。 */
  readonly back: number;
}

/**
 * 記録のある月から、図に並べる時点を決める: いちばん新しい時点から、間も抜かずに 12 個ずつに区切り、`back` 個前の範囲を返す。
 * 記録の無い時点を抜くと、折れ線の横の間隔が時間と合わなくなる。記録が 1 つも無い範囲だけは飛ばす (描く物が無い)。
 */
export function periodSpan(months: readonly string[], by: LinkedPeriod, back = 0): PeriodSpan {
  // 月として読めない字は入れない (次の時点を数えられず、並べる輪が終わらなくなる)。
  const sorted = [...new Set(months.filter(isCalendarMonth).map((m) => periodOf(m, by)))].sort();
  const all: string[] = [];
  // 記録が 1 つも無ければ、最初も最後も無い (比べても成り立たないので、1 度も回らない)。
  for (let k = sorted[0] as string; k <= (sorted[sorted.length - 1] as string); k = nextPeriod(k, by)) all.push(k);
  const spans = Array.from({ length: Math.ceil(all.length / LINKED_MONTHS_MAX) }, (_, i) => {
    const after = i * LINKED_MONTHS_MAX;
    const end = all.length - after;
    const cut = Math.max(0, end - LINKED_MONTHS_MAX);
    return { periods: all.slice(cut, end), cut, after };
  }).filter((s) => s.periods.some((k) => sorted.includes(k)));
  const at = Math.min(back, spans.length - 1);
  const hit = spans[at];
  return hit === undefined ? { periods: [], cut: 0, after: 0, back: 0 } : { ...hit, back: at };
}

/** 月ごとの並び (`periodSpan` の月の形)。 */
export function monthSpan(months: readonly string[]): { readonly months: readonly string[]; readonly cut: number } {
  const span = periodSpan(months, 'month');
  return { months: span.periods, cut: span.cut };
}

/**
 * 横軸の時点の名前。月と四半期は、最初の時点と年の最初にだけ年を付ける (`26/4月`・`26/4〜6月`)。年は `2026年`。
 */
export function periodLabels(periods: readonly string[], by: LinkedPeriod): readonly string[] {
  return periods.map((key, i) => {
    if (by === 'year') return `${key}年`;
    const n = Number(key.slice(by === 'month' ? 5 : 6));
    const name = by === 'month' ? `${n}月` : `${n * 3 - 2}〜${n * 3}月`;
    return i === 0 || n === 1 ? `${key.slice(2, 4)}/${name}` : name;
  });
}

/** 横軸の月の名前 (`periodLabels` の月の形)。 */
export function monthLabels(months: readonly string[]): readonly string[] {
  return periodLabels(months, 'month');
}

const cutNote = (span: PeriodSpan, by: LinkedPeriod): string => {
  const c = LINKED_PERIOD_WORDS[by].count;
  if (span.cut === 0 && span.after === 0) return '';
  const rest = [span.cut > 0 ? `前に ${span.cut} ${c}` : '', span.after > 0 ? `後に ${span.after} ${c}` : ''].filter((t) => t !== '').join('・');
  return `${LINKED_MONTHS_MAX} ${c}ずつ描いています（この範囲より${rest}あります。「前の期間」「次の期間」で動かせます。記録が 1 つも無い範囲は飛ばします）。`;
};

/** 時点の、年を付けた呼び方 (`2026年4月`・`2026年4〜6月`・`2026年`)。 */
const fullPeriodName = (key: string, by: LinkedPeriod): string => {
  if (by === 'year') return `${key}年`;
  const n = Number(key.slice(by === 'month' ? 5 : 6));
  return `${key.slice(0, 4)}年${by === 'month' ? `${n}月` : `${n * 3 - 2}〜${n * 3}月`}`;
};

/** 題材が「前の期間」「次の期間」を出すための数。 */
const moveOf = (span: PeriodSpan, by: LinkedPeriod): Pick<LinkedSource, 'older' | 'newer' | 'back' | 'range'> => ({
  older: span.cut,
  newer: span.after,
  back: span.back,
  range: `${fullPeriodName(span.periods[0] as string, by)} 〜 ${fullPeriodName(span.periods[span.periods.length - 1] as string, by)}`,
});

/** 実績が一部の月だけの四半期・年についての断り (月ごとのときは要らない)。 */
const partNote = (by: LinkedPeriod): string => (by === 'month' ? '' : `実績が一部の月だけの${LINKED_PERIOD_WORDS[by].word}は、入っている月だけの合計です。`);

/** 売上集計の記録 → 売り先 × 時点 の売上。記録のある売り先だけを並べる。読める記録が無ければ null。 */
export function salesChannelSource(entries: readonly SalesEntry[], by: LinkedPeriod = 'month', back = 0): LinkedSource | null {
  const read = readableSalesRows(entries);
  const at = (e: SalesEntry): string => periodOf(e.date.slice(0, 7), by);
  const span = periodSpan(read.rows.map((e) => e.date.slice(0, 7)), by, back);
  if (span.periods.length === 0) return null;
  const inSpan = read.rows.filter((e) => span.periods.includes(at(e)));
  const channels = SALES_CHANNELS.filter((c) => inSpan.some((e) => e.channel === c));
  const w = LINKED_PERIOD_WORDS[by];
  return {
    id: 'own-sales-channels',
    label: `自分の記録: 売り先ごとの売上 (${w.tag})`,
    description: `「売上集計」に入れた記録を、売り先と${w.word}で合計した表。記録の無い${w.word}は 0。`,
    unit: LINKED_MONEY_UNIT,
    by,
    ...moveOf(span, by),
    table: {
      rows: channels.map((c) => CHANNEL_LABEL[c]),
      cols: periodLabels(span.periods, by),
      // 売上の記録は、あるだけを足す (その時点に記録が無い売り先は 0)。
      values: channels.map((c) => span.periods.map((k) => toMan(inSpan.filter((e) => e.channel === c && at(e) === k).reduce((a, e) => a + e.amount, 0)))),
    },
    dropped: read.dropped,
    note: cutNote(span, by),
  };
}

/** KPI 実績 → 事業 × 時点 の売上高。実績を入れていない時点は「値なし」(0 にしない)。売上の大きい順に 6 事業まで。 */
export function kpiUnitSource(actuals: readonly KpiActual[], by: LinkedPeriod = 'month', back = 0): LinkedSource | null {
  const read = readableKpiRows(actuals);
  const span = periodSpan(read.rows.map((r) => r.period), by, back);
  if (span.periods.length === 0) return null;
  const inSpan = read.rows.filter((r) => span.periods.includes(periodOf(r.period, by)));
  const total = new Map<string, number>();
  for (const r of inSpan) total.set(kpiUnitText(r), (total.get(kpiUnitText(r)) ?? 0) + r.revenue);
  // 売上の大きい順。同じ額なら名前の順 (先に名前で並べておく —— 並べ替えは、同じ額の順を保つ)。
  const units = [...total.keys()].sort().sort((a, b) => (total.get(b) as number) - (total.get(a) as number));
  const kept = units.slice(0, LINKED_UNITS_MAX);
  const more = units.length - kept.length;
  const w = LINKED_PERIOD_WORDS[by];
  return {
    id: 'own-kpi-units',
    label: `自分の記録: 事業ごとの売上高 (${w.tag})`,
    description: `「経営指標・損益分岐点」に入れた実績の売上高を、事業と${w.word}で並べた表。実績を入れていない${w.word}は値なし。${partNote(by)}`,
    unit: LINKED_MONEY_UNIT,
    by,
    ...moveOf(span, by),
    table: {
      rows: kept,
      cols: periodLabels(span.periods, by),
      values: kept.map((u) =>
        span.periods.map((k) => {
          const rows = inSpan.filter((r) => kpiUnitText(r) === u && periodOf(r.period, by) === k);
          return rows.length === 0 ? null : toMan(rows.reduce((a, r) => a + r.revenue, 0));
        }),
      ),
    },
    dropped: read.dropped,
    note: cutNote(span, by) + (more > 0 ? `売上高の大きい ${LINKED_UNITS_MAX} 事業を描いています（ほかの ${more} 事業は入れていません）。` : ''),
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

/** KPI 実績 → 費用の項目 × 時点 (全事業の合計)。実績を入れていない時点は「値なし」。 */
export function kpiCostSource(actuals: readonly KpiActual[], by: LinkedPeriod = 'month', back = 0): LinkedSource | null {
  const read = readableKpiRows(actuals);
  const span = periodSpan(read.rows.map((r) => r.period), by, back);
  if (span.periods.length === 0) return null;
  const w = LINKED_PERIOD_WORDS[by];
  return {
    id: 'own-kpi-costs',
    label: `自分の記録: 費用の内訳 (${w.tag})`,
    description: `「経営指標・損益分岐点」に入れた実績の費用を、項目と${w.word}で合計した表 (全事業の合計)。人件費は販管費の内数なので、販管費からは引いてあります。${partNote(by)}`,
    unit: LINKED_MONEY_UNIT,
    by,
    ...moveOf(span, by),
    table: {
      rows: COST_ROWS.map((c) => c.label),
      cols: periodLabels(span.periods, by),
      values: COST_ROWS.map((c) =>
        span.periods.map((k) => {
          const rows = read.rows.filter((r) => periodOf(r.period, by) === k);
          return rows.length === 0 ? null : toMan(rows.reduce((a, r) => a + c.of(r), 0));
        }),
      ),
    },
    dropped: read.dropped,
    note: cutNote(span, by),
  };
}

/** 名前の無いプロジェクトの呼び方。 */
export const UNNAMED_PROJECT_LABEL = '名前の無いプロジェクト';

type Row = Readonly<Record<string, unknown>>;

/**
 * プロジェクト管理の「使ったお金」→ プロジェクト × 月 の額。使った額の大きい順に 6 件まで。
 * 日付か金額が読めない行・プロジェクトが見つからない行は入れない (数は返す)。記録の無い月は 0。
 */
export function projectCostSource(projects: readonly Row[], costs: readonly Row[], by: LinkedPeriod = 'month', back = 0): LinkedSource | null {
  const names = new Map(projects.map(readProject).map((p) => [p.key, p.name]));
  const read = costs.map(readProjectCost);
  const ok = read.flatMap((c) => (c.date !== '' && c.amount !== null && names.has(c.project) ? [{ project: c.project, month: c.date.slice(0, 7), at: periodOf(c.date.slice(0, 7), by), amount: c.amount }] : []));
  const span = periodSpan(ok.map((c) => c.month), by, back);
  if (span.periods.length === 0) return null;
  const inSpan = ok.filter((c) => span.periods.includes(c.at));
  const w = LINKED_PERIOD_WORDS[by];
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
    label: `自分の記録: プロジェクトごとの使ったお金 (${w.tag})`,
    description: `「プロジェクト管理」に入れた「使ったお金」を、プロジェクトと${w.word}で合計した表。記録の無い${w.word}は 0。`,
    unit: LINKED_MONEY_UNIT,
    by,
    ...moveOf(span, by),
    table: {
      rows: labels,
      cols: periodLabels(span.periods, by),
      values: kept.map((k) => span.periods.map((t) => toMan(inSpan.filter((c) => c.project === k && c.at === t).reduce((a, c) => a + c.amount, 0)))),
    },
    dropped: read.length - ok.length,
    note: cutNote(span, by) + (more > 0 ? `使った額の大きい ${LINKED_UNITS_MAX} 件を描いています（ほかの ${more} 件は入れていません）。` : ''),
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
    by: null,
    older: 0,
    newer: 0,
    back: 0,
    range: '',
    table: { rows: PLAN_ROWS.map((r) => r.label), cols: YEARS.map((y) => `${y}年目`), values },
    dropped: 0,
    note: '',
  };
}

/** 輪の実績のうち、並べる項目 (出ていくお金だけ —— 売上と月末の現金は、足しても割合にしても意味が無い)。 */
const CYCLE_ROWS = ['cost', 'labor', 'other'] as const;

/**
 * 資金計画の「計画と実績の輪」に入れた実績 → 出ていったお金の項目 × 時点 (万円・税込み)。入れていない時点は「値なし」。
 * 輪の月は「何か月目」なので、計画の 1 か月目の年月が決まっていなければ暦の月にできず、null。
 */
export function fundCycleSource(cycle: Row | null, saved: Row | null, by: LinkedPeriod = 'month', back = 0): LinkedSource | null {
  const { start } = fundPlanOf(fundPlanForm(saved as FundPlan | null));
  const entered = cycleMonths(fundCycleForm(cycle as FundCycle | null)).filter((m): m is CycleMonth => m !== null && CYCLE_ROWS.some((k) => m[k] !== null));
  // 年月が決まっていなければ、どの月も読めない字になり、下の範囲に 1 つも残らない。
  const rows = entered.map((m) => ({ m, month: String(addIsoMonths(`${start}-01`, m.t - 1)).slice(0, 7) }));
  const span = periodSpan(rows.map((r) => r.month), by, back);
  if (span.periods.length === 0) return null;
  const w = LINKED_PERIOD_WORDS[by];
  return {
    id: 'own-fund-cycle',
    label: `自分の記録: 資金計画の輪に入れた、出ていったお金 (${w.tag})`,
    description: `「3年の資金計画」の「計画と実績の輪」に入れた実績 (税込み) を、項目と${w.word}で並べた表。売上と月末の現金は入れていません。入れていない${w.word}は値なし。${partNote(by)}`,
    unit: LINKED_MONEY_UNIT,
    by,
    ...moveOf(span, by),
    table: {
      rows: CYCLE_ROWS.map((k) => CYCLE_ITEM_LABELS[k]),
      cols: periodLabels(span.periods, by),
      values: CYCLE_ROWS.map((k) =>
        span.periods.map((p) => {
          const hit = rows.flatMap((r) => (periodOf(r.month, by) === p && r.m[k] !== null ? [r.m[k]] : []));
          return hit.length === 0 ? null : Math.round(hit.reduce((a, v) => a + v, 0) * 10) / 10;
        }),
      ),
    },
    dropped: 0,
    note: cutNote(span, by),
  };
}

export interface OwnRecords {
  readonly sales: readonly SalesEntry[];
  readonly actuals: readonly KpiActual[];
  readonly projects: readonly Row[];
  readonly projectCosts: readonly Row[];
  /** 保存した資金計画 (いちばん新しい 1 件)。無ければ null。 */
  readonly fundPlan: Row | null;
  /** 保存した「計画と実績の輪」の記録 (いちばん新しい 1 件)。無ければ null。 */
  readonly fundCycle: Row | null;
}

/** 自分の記録から作れる表の全部 (作れた物だけ・この順)。 */
export function ownLinkedSources(own: OwnRecords, by: LinkedPeriod = 'month', back = 0): readonly LinkedSource[] {
  return [salesChannelSource(own.sales, by, back), kpiUnitSource(own.actuals, by, back), kpiCostSource(own.actuals, by, back), projectCostSource(own.projects, own.projectCosts, by, back), fundPlanSource(own.fundPlan), fundCycleSource(own.fundCycle, own.fundPlan, by, back)].filter((s): s is LinkedSource => s !== null);
}
