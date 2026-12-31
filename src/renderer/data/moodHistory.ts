/** 気分ログを月ごとに畳む (2026-12-31 · 過去の記録をさかのぼる面が読む)。 */

export interface MonthlyMood {
  /** `YYYY-MM` */
  readonly month: string;
  readonly average: number;
  /** 記録の在る日の数。 */
  readonly count: number;
}

/** 記録の在る月だけを、新しい順に返す (記録の無い月を 0 と言わない)。 */
export function monthlyMoods(moods: readonly { readonly date: string; readonly score: number }[]): readonly MonthlyMood[] {
  const byMonth = new Map<string, number[]>();
  for (const m of moods) {
    const month = m.date.slice(0, 7);
    byMonth.set(month, [...(byMonth.get(month) ?? []), m.score]);
  }
  return [...byMonth]
    .map(([month, scores]) => ({ month, average: scores.reduce((a, b) => a + b, 0) / scores.length, count: scores.length }))
    .sort((a, b) => b.month.localeCompare(a.month));
}
