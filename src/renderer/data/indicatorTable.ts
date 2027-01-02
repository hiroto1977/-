/**
 * 決算書の数字の並び (年ごと・決算ごと) から、財務指標 15 種類の表を組む (2027-01-01)。
 *
 * 資金計画の 3 年分 (`fundIndicators.ts`) と、入れた記録の決算ごと (`recordIndicators.ts`) が同じここを通る。
 * 式と採点は財務分析と同じ `financialRatios.ts`。
 */
import { computeFinancialRatios, radarAxes, type FinancialInputs, type RadarAxis } from './financialRatios';
import type { RadarBands } from '../../shared/financialHealthBands';

/** 指標 1 つの、列の数だけの値。並びと呼び名は財務分析と同じ。 */
export interface IndicatorRow {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  /** 大きいほど良いか (小さいほど良い指標もある)。 */
  readonly higherIsBetter: boolean;
  readonly cells: readonly Pick<RadarAxis, 'raw' | 'score'>[];
}

export interface IndicatorTable {
  readonly rows: readonly IndicatorRow[];
  /** 列ごとの点数の平均 (出せた指標だけ・1 つも無ければ null) と、数えた指標の数。 */
  readonly averages: readonly { readonly score: number | null; readonly count: number }[];
}

/** 自己資本がマイナスの列は、割る相手がマイナスになって符号が裏返る (赤字が良い数字に見える) ので出さない。 */
const NEEDS_EQUITY: readonly string[] = ['roe', 'fixedLongTermFit'];

/** 自己資本が残らない列か (負債が資産より多いか同じ)。 */
export const noEquity = (f: FinancialInputs): boolean => f.equity <= 0;

/** 決算書の数字に在る NaN は「分からない」の印 —— それを使う指標は出さない。 */
export function indicatorTable(statements: readonly FinancialInputs[], bands: RadarBands): IndicatorTable {
  const columns = statements.map((f) =>
    radarAxes(computeFinancialRatios(f), bands).map((a) =>
      !Number.isFinite(a.raw) || (noEquity(f) && NEEDS_EQUITY.includes(a.key)) ? { ...a, raw: null, score: null } : a,
    ),
  );
  const rows = (columns[0] ?? []).map((a, i) => {
    const band = bands[a.key as keyof RadarBands];
    return { key: a.key, label: a.label, unit: a.unit, higherIsBetter: band.good > band.bad, cells: columns.map((c) => c[i]!) };
  });
  const averages = columns.map((c) => {
    const scores = c.flatMap((a) => (a.score === null ? [] : [a.score]));
    return { score: scores.length === 0 ? null : Math.round(scores.reduce((x, y) => x + y, 0) / scores.length), count: scores.length };
  });
  return { rows, averages };
}

/** 2 つの表を、左から順に 1 つへつなぐ (行の並びはどちらも財務分析と同じ 15 種類)。 */
export function joinIndicatorTables(left: IndicatorTable, right: IndicatorTable): IndicatorTable {
  return {
    rows: right.rows.map((r, i) => ({ ...r, cells: [...left.rows[i]!.cells, ...r.cells] })),
    averages: [...left.averages, ...right.averages],
  };
}

/** 自己資本が残らない列を名指しする断り (無ければ何も無い)。 */
export function noEquityNotes(statements: readonly FinancialInputs[], names: readonly string[]): readonly string[] {
  const short = names.filter((_, k) => noEquity(statements[k]!));
  return short.length === 0 ? [] : [`${short.join('・')}は、負債が資産より多いか同じです (自己資本が残りません)。自己資本利益率と固定長期適合率は出しません。`];
}
