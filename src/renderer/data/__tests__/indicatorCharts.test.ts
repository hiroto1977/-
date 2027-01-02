/** 財務指標の図の前の形 (2027-01-02)。 */
import { describe, expect, it } from 'vitest';
import { averageNote, compareIndicators, indicatorTrends, trendXLabels } from '../indicatorCharts';
import { indicatorTable, type IndicatorTable } from '../indicatorTable';
import type { FinancialInputs } from '../financialRatios';
import { RADAR_AXIS_BANDS } from '../../../shared/financialHealthBands';

const row = (key: string, label: string, cells: readonly (readonly [number | null, number | null])[], unit = '%') => ({ key, label, unit, higherIsBetter: true, cells: cells.map(([raw, score]) => ({ raw, score })) });
const TABLE: IndicatorTable = {
  averages: [{ score: 40, count: 4 }, { score: null, count: 0 }, { score: 55, count: 5 }],
  rows: [
    row('equityRatio', '自己資本比率', [[10, 20], [0, 0], [30, 50]]),
    row('currentRatio', '流動比率', [[200, 90], [0, 0], [100, 30]]),
    row('roa', '総資産利益率', [[1, 10], [2, 20], [9, 90]]),
    row('ccc', '現金化日数', [[30, 60], [30, 60], [30, 60]], '日'),
    row('roe', '自己資本利益率', [[null, null], [1, 1], [5, 40]]),
    row('laborShare', '労働分配率', [[50, 75], [50, 75], [null, null]]),
    row('ordinaryMargin', '経常利益率', [[null, null], [null, null], [null, null]]),
    row('netMargin', '当期純利益率', [[3, 30], [3, 30], [2, 29]]),
  ],
};

describe('2 つの時点を比べる', () => {
  it('両方で点数の出た指標だけを軸にし、いちばん左といちばん右の点数を並べる', () => {
    const c = compareIndicators(TABLE);
    expect(c.axes).toEqual(['自己資本', '流動比率', '総資産益', '現金化', '純利益']);
    expect(c.before).toEqual([20, 90, 10, 60, 30]);
    expect(c.after).toEqual([50, 30, 90, 60, 29]);
    expect(c.left).toEqual(['自己資本利益率', '労働分配率', '経常利益率']);
  });

  it('良くなった物・悪くなった物を、差の大きい順に言う', () => {
    const c = compareIndicators(TABLE);
    expect(c.better).toEqual([{ key: 'roa', label: '総資産利益率', diff: 80 }, { key: 'equityRatio', label: '自己資本比率', diff: 30 }]);
    expect(c.worse).toEqual([{ key: 'currentRatio', label: '流動比率', diff: -60 }, { key: 'netMargin', label: '当期純利益率', diff: -1 }]);
    expect(c.same).toBe(1);
  });

  it('15 種類のどれにも、重ならない短い呼び名が在る', () => {
    const f: FinancialInputs = {
      revenue: 1200, cogs: 480, operatingProfit: 180, ordinaryProfit: 170, netProfit: 90, depreciation: 60, laborCost: 240, totalAssets: 1000, equity: 500, currentAssets: 600,
      currentLiabilities: 200, fixedAssets: 400, fixedLiabilities: 300, accountsReceivable: 120, inventory: 40, accountsPayable: 60, interestBearingDebt: 360,
    };
    expect(compareIndicators(indicatorTable([f, f], RADAR_AXIS_BANDS)).axes).toEqual([
      '自己資本', '流動比率', '固定長期', '借入月商', '償還年数', '営業利益', '経常利益', '純利益', '労働分配', '償却前', '売上債権', '棚卸資産', '現金化', '総資産益', '資本益',
    ]);
  });
});

describe('折れ線', () => {
  it('点数の平均を先頭に、値の出た指標だけを選べる。値の無い列は空ける', () => {
    const t = indicatorTrends(TABLE);
    expect(t.map((x) => x.key)).toEqual(['average', 'equityRatio', 'currentRatio', 'roa', 'ccc', 'roe', 'laborShare', 'netMargin']);
    expect(t[0]).toEqual({ key: 'average', label: '点数の平均', unit: '点', values: [40, Number.NaN, 55] });
    expect(t.find((x) => x.key === 'ccc')).toEqual({ key: 'ccc', label: '現金化日数', unit: '日', values: [30, 30, 30] });
    expect(t.find((x) => x.key === 'roe')!.values).toEqual([Number.NaN, 1, 5]);
  });

  it('平均に入れた指標の数が違えば、そう言う', () => {
    expect(averageNote(TABLE)).toBe('平均に入れた指標の数が、時点によって違います (0〜5 種類)。平均の上がり下がりには、その違いも入っています。');
    expect(averageNote({ ...TABLE, averages: [{ score: 1, count: 5 }, { score: 9, count: 5 }] })).toBeNull();
  });

  it('横軸の名前は 5 つまで全部、それより多ければ両端だけ', () => {
    expect(trendXLabels(['a', 'b', 'c', 'd', 'e'])).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(trendXLabels(['a', 'b', 'c', 'd', 'e', 'f'])).toEqual(['a', '', '', '', '', 'f']);
  });
});
