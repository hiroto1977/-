/**
 * 記録を年で選んでさかのぼる (2026-12-31 · 利用者の依頼「全ての記録を現在～過去10年分迄遡れる様にして」)。
 *
 * 一覧の画面は新しい順に 200 件ずつ出すので、古い記録へは「さらに表示」を何度も押すしかなかった。
 * 年を選ぶ欄 (`components/YearPick.tsx`) がここを読む。今年と、その前の 10 年は、記録が無くても選べる
 * (「その年の記録は 0 件」と分かる)。それより古い年・先の年は、記録が在るときだけ選べる。
 */
import { isoMonthOf } from './isoDate';

/** さかのぼれる年の数 (今年を入れない)。 */
export const RECORD_YEARS_BACK = 10;

/** 1 日 1 件の記録を 10 年分残すのに要る件数 (うるう年は 10 年に多くて 3 回)。 */
export const TEN_YEARS_OF_DAYS = RECORD_YEARS_BACK * 365 + 3;

/** 日付・期 (`YYYY-…`) の年。読めなければ null。 */
export function yearOf(date: unknown): number | null {
  const month = isoMonthOf(date);
  return month === null ? null : Number(month.slice(0, 4));
}

export interface YearChoice {
  readonly year: number;
  /** その年の記録の数。 */
  readonly count: number;
}

/** 選べる年 (新しい順)。`today` は利用者の時計の今日 (`YYYY-MM-DD`)。 */
export function yearChoices(dates: readonly unknown[], today: string): readonly YearChoice[] {
  const counts = new Map<number, number>();
  const now = yearOf(today);
  if (now !== null) for (let y = now - RECORD_YEARS_BACK; y <= now; y += 1) counts.set(y, 0);
  for (const d of dates) {
    const y = yearOf(d);
    if (y !== null) counts.set(y, (counts.get(y) ?? 0) + 1);
  }
  return [...counts].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year);
}

/** 選んだ年の記録だけにする。年を選んでいなければ (null) 全部 —— 日付が読めない記録も、全部の中には残る。 */
export function rowsOfYear<T>(rows: readonly T[], dateOf: (row: T) => unknown, year: number | null): readonly T[] {
  return year === null ? rows : rows.filter((r) => yearOf(dateOf(r)) === year);
}
