/**
 * 財務指標 15 種類の表 (`indicatorTable.ts`) を、図にする前の形へ直す (2027-01-02 · 利用者の答え「オススメで」)。
 *
 * - レーダー: 2 つの列の点数を重ねる。どちらかで点数の出ない指標は軸ごと外す (0 点として描くと、いちばん悪い形に見える)。
 * - 変わった所: 同じ 2 つの列の点数の差。点数は、小さいほど良い指標でも大きいほど良い向きにそろえてある。
 * - 折れ線: 選んだ指標 1 つの、元の単位のままの値。
 */
import type { IndicatorTable } from './indicatorTable';

/** 図の軸に書く短い呼び名 (15 本の軸に元の呼び名を書くと、スマホの幅で切れる)。 */
const SHORT: Readonly<Record<string, string>> = {
  equityRatio: '自己資本',
  currentRatio: '流動比率',
  fixedLongTermFit: '固定長期',
  debtToMonthlySales: '借入月商',
  debtRepaymentYears: '償還年数',
  operatingMargin: '営業利益',
  ordinaryMargin: '経常利益',
  netMargin: '純利益',
  laborShare: '労働分配',
  ebitdaMargin: '償却前',
  receivablesTurnover: '売上債権',
  inventoryTurnover: '棚卸資産',
  ccc: '現金化',
  roa: '総資産益',
  roe: '資本益',
};

export interface IndicatorChange {
  readonly key: string;
  readonly label: string;
  /** 点数の差 (右の列 − 左の列)。 */
  readonly diff: number;
}

export interface IndicatorCompare {
  /** 軸の短い呼び名と、左・右の列の点数 (同じ並び)。 */
  readonly axes: readonly string[];
  readonly before: readonly number[];
  readonly after: readonly number[];
  /** 良くなった物 (差の大きい順)・悪くなった物 (同じ)・変わらない物の数。 */
  readonly better: readonly IndicatorChange[];
  readonly worse: readonly IndicatorChange[];
  readonly same: number;
  /** どちらかで点数が出ず、比べていない指標の呼び名。 */
  readonly left: readonly string[];
}

/** 表のいちばん左の列と、いちばん右の列を比べる。 */
export function compareIndicators(table: IndicatorTable): IndicatorCompare {
  const pairs = table.rows.map((r) => ({ r, a: r.cells[0]!.score, b: r.cells[r.cells.length - 1]!.score }));
  const both = pairs.flatMap(({ r, a, b }) => (a === null || b === null ? [] : [{ key: r.key, label: r.label, a, b, diff: b - a }]));
  // 差の大きい順 (良くなった物は上から、悪くなった物は下から)。
  const sorted = both.map(({ key, label, diff }): IndicatorChange => ({ key, label, diff })).sort((x, y) => y.diff - x.diff);
  const better = sorted.filter((x) => x.diff > 0);
  const worse = sorted.filter((x) => x.diff < 0).reverse();
  return {
    axes: both.map((x) => SHORT[x.key]!),
    before: both.map((x) => x.a),
    after: both.map((x) => x.b),
    better,
    worse,
    same: both.length - better.length - worse.length,
    left: pairs.filter(({ a, b }) => a === null || b === null).map(({ r }) => r.label),
  };
}

/** 折れ線で選べる物 1 つ。値の無い列は NaN (線がそこで空く)。 */
export interface IndicatorTrend {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly values: readonly number[];
}

/** 折れ線で選べる物: 点数の平均と、値が 1 つでも出た指標。 */
export function indicatorTrends(table: IndicatorTable): readonly IndicatorTrend[] {
  const orGap = (v: number | null): number => v ?? Number.NaN;
  return [
    { key: 'average', label: '点数の平均', unit: '点', values: table.averages.map((a) => orGap(a.score)) },
    ...table.rows.map((r) => ({ key: r.key, label: r.label, unit: r.unit, values: r.cells.map((c) => orGap(c.raw)) })),
  ].filter((t) => t.values.some(Number.isFinite));
}

/** 平均に入れた指標の数が列ごとに違うときの断り (数が違うと、中身が同じでも平均が上下する)。同じなら null。 */
export function averageNote(table: IndicatorTable): string | null {
  const counts = table.averages.map((a) => a.count);
  const [low, high] = [Math.min(...counts), Math.max(...counts)];
  return low === high ? null : `平均に入れた指標の数が、時点によって違います (${low}〜${high} 種類)。平均の上がり下がりには、その違いも入っています。`;
}

/** 横軸に名前を全部書ける列の数。 */
const MAX_X_LABELS = 5;

/** 横軸の名前。列が多いときは両端だけ書く (字が重なる)。 */
export function trendXLabels(columns: readonly string[]): readonly string[] {
  return columns.map((c, i) => (columns.length <= MAX_X_LABELS || i === 0 || i === columns.length - 1 ? c : ''));
}
