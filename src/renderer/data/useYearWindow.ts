import { useMemo, useState } from 'react';
import { rowsOfYear } from '../../shared/recordYears';
import type { RowWindow } from './rowWindow';
import { useRowWindow } from './useRowWindow';

/** 年を選ぶ欄 (`components/YearPick.tsx`) へそのまま渡す物。 */
export interface YearPicker {
  readonly dates: readonly unknown[];
  readonly year: number | null;
  readonly onPick: (year: number | null) => void;
}

/**
 * 年を選べる一覧の窓 (2026-12-31 · 利用者の依頼「全ての記録を現在～過去10年分迄遡れる様にして」)。
 * 年を選ぶとその年の行だけを、選んでいなければ全部を、新しい順に 200 件ずつ出す (`useRowWindow`)。
 * 絞るのは一覧だけ —— 合計・集計・書き出しは、呼ぶ側が全部の行で数える。
 *
 * `dateOf` は描画のたびに作り直さない (モジュール直下の関数を渡す)。
 */
export function useYearWindow<T>(rows: readonly T[], dateOf: (row: T) => unknown): RowWindow<T> & { showMore: () => void; picker: YearPicker } {
  const [year, setYear] = useState<number | null>(null);
  const dates = useMemo(() => rows.map(dateOf), [rows, dateOf]);
  const picked = useMemo(() => rowsOfYear(rows, dateOf, year), [rows, dateOf, year]);
  const win = useRowWindow(picked);
  return { ...win, picker: { dates, year, onPick: setYear } };
}
