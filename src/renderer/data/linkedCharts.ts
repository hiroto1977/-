/**
 * 連携するグラフ —— 1 つの表 (項目 × 時点) と 1 つの選び方から、折れ線・棒・円・レーダーの 4 つの入力を作る。
 *
 * 4 つの図が別々のデータを持つと、同じ月を見ているつもりで別の数を見比べることになる。
 * ここでは表が 1 つ・選び方 (時点と項目) が 1 つで、4 つの図はどれもそこから導く:
 *
 * - 折れ線: 項目ごとの推移 (横軸は時点)
 * - 棒:     選んだ時点の、項目ごとの値
 * - 円:     選んだ時点の、項目ごとの割合 (正の値だけ)
 * - レーダー: 選んだ時点が、項目ごとの「いちばん大きい時点」に比べてどのくらいか (全時点の平均と並べる)
 *
 * 読めない値 (数でない・有限でない) は 0 にしない —— 図からは抜き、文では「値なし」と言う。
 */

import { isFiniteNumber } from '../../shared/num';
import type { BarInput, LineSeries, PieSlice, RadarSeries } from './charts';

/** 項目 (行) × 時点 (列) の表。`values[行][列]`。 */
export interface LinkedTable {
  readonly rows: readonly string[];
  readonly cols: readonly string[];
  readonly values: readonly (readonly unknown[])[];
}

/** 選び方。時点は必ず 1 つ。項目は 1 つか、選ばない (null = すべて)。 */
export interface LinkedSelection {
  readonly col: number;
  readonly row: number | null;
}

export interface LinkedViews {
  readonly selection: LinkedSelection;
  /** 選んだ時点の名前。時点が 1 つも無ければ ''。 */
  readonly colLabel: string;
  readonly line: readonly LineSeries[];
  readonly bars: readonly BarInput[];
  readonly pie: readonly PieSlice[];
  readonly radarAxes: readonly string[];
  readonly radar: readonly RadarSeries[];
}

/** レーダーの目盛りの上端 (項目ごとのいちばん大きい値を 100 とする)。 */
export const RADAR_SCALE_MAX = 100;
/** レーダーで、選んだ時点と並べる系列の名前。 */
export const RADAR_AVERAGE_LABEL = '全体の平均';

/** 表の 1 つの値。読めなければ null。 */
export function cellOf(table: LinkedTable, row: number, col: number): number | null {
  const v = table.values[row]?.[col];
  return isFiniteNumber(v) ? v : null;
}

const isIndex = (i: unknown, length: number): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < length;

/**
 * 選び方を、表の中に収める。時点が読めなければ最後の時点 (いちばん新しい)・項目が読めなければ「すべて」。
 * 時点が 1 つも無い表では col は 0 のまま (どの図も「データなし」になる)。
 */
export function clampSelection(table: LinkedTable, sel: { readonly col?: unknown; readonly row?: unknown }): LinkedSelection {
  return {
    col: isIndex(sel.col, table.cols.length) ? sel.col : Math.max(0, table.cols.length - 1),
    row: isIndex(sel.row, table.rows.length) ? sel.row : null,
  };
}

/** 時点を 1 つ前・次へ動かす。端では動かない。 */
export function stepCol(table: LinkedTable, sel: LinkedSelection, by: 1 | -1): LinkedSelection {
  // 最後より先は、`clampSelection` が最後の時点へ戻す。
  return clampSelection(table, { col: Math.max(sel.col + by, 0), row: sel.row });
}

/** 項目の、読める値。 */
function rowValues(table: LinkedTable, row: number): number[] {
  return table.cols.map((_, c) => cellOf(table, row, c)).filter((v): v is number => v !== null);
}

/** 平均。値が 1 つも無い項目では数にならない (NaN) —— 呼ぶ側は、値がある項目でだけ使う。 */
function mean(values: readonly number[]): number {
  return values.reduce((a, v) => a + v, 0) / values.length;
}

const isPositive = (v: number | null): v is number => (v as number) > 0;

/**
 * 値を、その項目のいちばん大きい値を 100 とした数にする。
 * いちばん大きい値が 0 以下の項目 (比べる物が無い) と、読めない値は 0 —— レーダーは軸を抜けないので、中心に置く。
 */
function ofPeak(value: number | null, peak: number): number {
  if (!isPositive(peak)) return 0;
  // 読めない値 (null) は `Number` で 0 になり、0 以下の値と同じく中心に置く。
  return Math.round((Math.max(Number(value), 0) / peak) * RADAR_SCALE_MAX * 10) / 10;
}

/** 表と選び方から、4 つの図の入力を作る。 */
export function linkedViews(table: LinkedTable, wanted: { readonly col?: unknown; readonly row?: unknown } = {}): LinkedViews {
  const selection = clampSelection(table, wanted);
  const { col } = selection;
  const colLabel = table.cols[col] ?? '';
  // 時点が 1 つも無い表では、どの値も読めない (null)。
  const at = table.rows.map((_, r) => cellOf(table, r, col));
  const peaks = table.rows.map((_, r) => Math.max(0, ...rowValues(table, r)));
  return {
    selection,
    colLabel,
    // 折れ線は、読めない値を NaN で渡す (`lineChart` がその点を落とし、横軸の位置はずれない)。
    line: table.rows.map((label, r) => ({ label, values: table.cols.map((_, c) => cellOf(table, r, c) ?? Number.NaN) })),
    bars: table.rows.map((label, r) => ({ label, value: at[r] ?? null })),
    // 円は、正の値だけが切れになる (`pieChart` が 0 以下を抜く)。
    pie: table.rows.map((label, r) => ({ label, value: at[r] ?? 0 })),
    radarAxes: table.rows,
    radar: table.cols.length === 0
      ? []
      : [
          { label: colLabel, values: table.rows.map((_, r) => ofPeak(at[r] ?? null, peaks[r] ?? 0)) },
          { label: RADAR_AVERAGE_LABEL, values: table.rows.map((_, r) => ofPeak(mean(rowValues(table, r)), peaks[r] ?? 0)) },
        ],
  };
}

const num = (v: number): string => (Math.round(v * 10) / 10).toLocaleString('ja-JP');
const withUnit = (v: number, unit: string): string => (unit === '' || unit === '—' ? num(v) : `${num(v)} ${unit}`);
const signed = (pct: number): string => `${pct > 0 ? '+' : ''}${Math.round(pct * 10) / 10}%`;

/**
 * 4 つの図が今なにを描いているかを、文で言う (図だけに頼らない)。
 * 1 行目は選んだ時点の全体・2 行目は選んだ項目 (選んでいなければ出さない)。
 */
export function linkedSummary(table: LinkedTable, wanted: { readonly col?: unknown; readonly row?: unknown }, unit: string): readonly string[] {
  if (table.cols.length === 0 || table.rows.length === 0) return [];
  const { col, row } = clampSelection(table, wanted);
  const colLabel = table.cols[col] as string;
  const at = table.rows.map((label, r) => ({ label, value: cellOf(table, r, col) }));
  const read = at.filter((x): x is { label: string; value: number } => x.value !== null);
  const missing = at.length - read.length;
  const lines: string[] = [];
  if (read.length === 0) {
    lines.push(`${colLabel}: 読める値がありません。`);
  } else {
    const total = read.reduce((a, x) => a + x.value, 0);
    const top = read.reduce((a, x) => (x.value > a.value ? x : a));
    const positive = read.reduce((a, x) => a + Math.max(x.value, 0), 0);
    // いちばん大きい値が正なら、正の値の合計も正 (割れる)。
    const share = top.value > 0 ? `（割合 ${Math.round((top.value / positive) * 1000) / 10}%）` : '';
    lines.push(`${colLabel}: 合計 ${withUnit(total, unit)}。いちばん大きいのは「${top.label}」の ${withUnit(top.value, unit)}${share}。${missing > 0 ? `値の無い項目が ${missing} つあります。` : ''}`);
  }
  if (row !== null) {
    const label = table.rows[row] as string;
    const value = cellOf(table, row, col);
    const average = mean(rowValues(table, row));
    if (value === null) {
      lines.push(`「${label}」: ${colLabel}の値がありません。`);
    } else {
      // 最初の時点には前が無い (読めない値と同じ扱い)。
      const before = cellOf(table, row, col - 1);
      const change = isPositive(before) ? `・前の時点（${table.cols[col - 1] as string}）より ${signed(((value - before) / before) * 100)}` : '';
      lines.push(`「${label}」: ${colLabel}は ${withUnit(value, unit)}${change}・全体の平均は ${withUnit(average, unit)}。`);
    }
  }
  return lines;
}
