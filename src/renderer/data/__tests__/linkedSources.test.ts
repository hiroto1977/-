/**
 * 連携するグラフの表を、自分の記録から作る (2026-12-30 · 利用者の依頼「後で様々な事業とも連携出来る様にして」)。
 *
 * 売上集計・KPI 実績の記録を、項目 × 月の表へ畳む。合計が、売上集計・KPI の画面と同じ漏斗から出ることと、
 * 記録の無い月の扱い (売上 = 0・実績 = 値なし) を留める。
 */
import { describe, expect, it } from 'vitest';
import { LINKED_MONTHS_MAX, LINKED_UNITS_MAX, kpiCostSource, kpiUnitSource, monthLabels, monthSpan, ownLinkedSources, salesChannelSource } from '../linkedSources';
import { readableSalesRows, type SalesEntry } from '../sales';
import { readableKpiRows, type KpiActual } from '../kpiActuals';

const sale = (date: string, channel: SalesEntry['channel'], amount: number): SalesEntry => ({ date, channel, amount, orders: 1 });
const actual = (period: string, unit: string, revenue: number, more: Partial<KpiActual> = {}): KpiActual => ({ period, unit, revenue, cogs: 0, advertising: 0, sga: 0, depreciation: 0, ...more });

describe('月の並び', () => {
  it('いちばん古い月から新しい月まで、間の月も抜かずに並べる (年をまたぐ)', () => {
    expect(monthSpan(['2026-11', '2027-02', '2026-11'])).toEqual({ months: ['2026-11', '2026-12', '2027-01', '2027-02'], cut: 0 });
    expect(monthSpan(['2027-03'])).toEqual({ months: ['2027-03'], cut: 0 });
    expect(monthSpan([])).toEqual({ months: [], cut: 0 });
  });

  it('新しいほうから 12 か月まで。入れなかった月の数を返す', () => {
    const s = monthSpan(['2025-01', '2026-03']);
    expect(LINKED_MONTHS_MAX).toBe(12);
    expect(s.months).toHaveLength(12);
    expect([s.months[0], s.months[11], s.cut]).toEqual(['2025-04', '2026-03', 3]);
    expect(monthSpan(['2025-04', '2026-03'])).toMatchObject({ cut: 0 });
  });

  it('名前は「M月」。最初の月と 1 月には年を付ける', () => {
    expect(monthLabels(['2026-11', '2026-12', '2027-01', '2027-02'])).toEqual(['26/11月', '12月', '27/1月', '2月']);
    expect(monthLabels([])).toEqual([]);
  });
});

describe('売上集計 → 売り先 × 月', () => {
  const entries = [sale('2027-01-10', 'shopify', 120_000), sale('2027-01-25', 'shopify', 30_000), sale('2027-03-02', 'amazon', 1_234_567), sale('2027-03-05', 'shopify', 50_000)];

  it('売り先と月で合計し、万円にする。記録の無い月は 0。記録のある売り先だけを、決まった並びで', () => {
    const s = salesChannelSource(entries)!;
    expect(s.table).toEqual({
      rows: ['Amazon', 'Shopify'],
      cols: ['27/1月', '2月', '3月'],
      values: [[0, 0, 123.5], [15, 0, 5]],
    });
    expect([s.unit, s.dropped, s.note, s.id]).toEqual(['万円', 0, '', 'own-sales-channels']);
    expect(s.label).toBe('自分の記録: 売り先ごとの売上 (月次)');
    expect(s.description).toBe('「売上集計」に入れた記録を、売り先と月で合計した表。記録の無い月は 0。');
  });

  it('★ 表の合計は、売上集計の画面と同じ漏斗の合計 (読めない行は入れず、数を返す)', () => {
    const mixed = [...entries, sale('2027-02-31', 'base', 9_990_000), { ...sale('2027-02-10', 'base', 0), amount: '100' as unknown as number }];
    const s = salesChannelSource(mixed)!;
    const read = readableSalesRows(mixed);
    expect(read.dropped).toBe(2);
    expect(s.dropped).toBe(2);
    expect(s.table.rows).toEqual(['Amazon', 'Shopify']);
    const sum = (s.table.values as number[][]).flat().reduce((a, v) => a + v, 0);
    expect(sum).toBeCloseTo(read.rows.reduce((a, e) => a + e.amount, 0) / 10_000, 1);
  });

  it('12 か月より前の記録は入れず、そう言う。読める記録が無ければ null', () => {
    const s = salesChannelSource([sale('2025-01-10', 'base', 10_000), sale('2026-03-10', 'amazon', 20_000)])!;
    expect(s.table.cols).toHaveLength(12);
    // 12 か月より前にしか記録の無い売り先は、並べない。
    expect(s.table.rows).toEqual(['Amazon']);
    expect(s.note).toBe('いちばん新しい 12 か月を描いています（それより前の 3 か月は入れていません）。');
    expect(salesChannelSource([])).toBeNull();
    expect(salesChannelSource([sale('bad', 'base', 1)])).toBeNull();
  });
});

describe('KPI 実績 → 事業 × 月の売上高', () => {
  it('事業と月で並べる。実績の無い月は値なし (0 にしない)。売上高の大きい順・同じ額なら名前の順', () => {
    const s = kpiUnitSource([actual('2027-01', '店舗', 500_000), actual('2027-03', '店舗', 700_000), actual('2027-03', '通販', 2_000_000), actual('2027-03', ' 卸 ', 1_200_000), actual('2027-01', '卸', 0)])!;
    expect(s.table).toEqual({
      rows: ['通販', '卸', '店舗'],
      cols: ['27/1月', '2月', '3月'],
      values: [[null, null, 200], [0, null, 120], [50, null, 70]],
    });
    expect([s.unit, s.dropped, s.note]).toEqual(['万円', 0, '']);
    expect(s.label).toBe('自分の記録: 事業ごとの売上高 (月次)');
    expect(s.description).toBe('「経営指標・損益分岐点」に入れた実績の売上高を、事業と月で並べた表。実績を入れていない月は値なし。');
    const tie = kpiUnitSource([actual('2027-01', 'c', 100), actual('2027-01', 'b', 100), actual('2027-01', 'a', 100), actual('2027-01', 'd', 900)])!;
    expect(tie.table.rows).toEqual(['d', 'a', 'b', 'c']);
  });

  it('同じ事業・同じ月の実績が 2 件あれば足す (KPI の画面の合算と同じ)', () => {
    const s = kpiUnitSource([actual('2027-01', '店舗', 100_000), actual('2027-01', '店舗', 50_000)])!;
    expect(s.table.values).toEqual([[15]]);
  });

  it('6 事業まで。入れなかった事業の数を言う。読めない行は入れず、数を返す', () => {
    const many = Array.from({ length: 8 }, (_, i) => actual('2027-01', `事業${i}`, (i + 1) * 10_000));
    const s = kpiUnitSource([...many, actual('bad', 'x', 1)])!;
    expect(LINKED_UNITS_MAX).toBe(6);
    expect(s.table.rows).toEqual(['事業7', '事業6', '事業5', '事業4', '事業3', '事業2']);
    expect(s.note).toBe('売上高の大きい 6 事業を描いています（ほかの 2 事業は入れていません）。');
    expect(s.dropped).toBe(readableKpiRows([...many, actual('bad', 'x', 1)]).dropped);
    expect(s.dropped).toBe(1);
    expect(kpiUnitSource([actual('bad', 'x', 1)])).toBeNull();
    expect(kpiUnitSource([])).toBeNull();
  });

  it('12 か月より前にしか実績の無い事業は並べず、順位にも数えない', () => {
    const s = kpiUnitSource([actual('2025-01', '昔の事業', 99_000_000), actual('2026-03', '店舗', 10_000), actual('2025-02', '店舗', 50_000_000), actual('2026-03', '通販', 20_000)])!;
    // 店舗は 12 か月より前の売上高が大きいが、描く 12 か月では通販のほうが大きい。
    expect(s.table.rows).toEqual(['通販', '店舗']);
  });

  it('月と事業の両方を入れきれないときは、断りを 2 つとも言う', () => {
    const many = Array.from({ length: 7 }, (_, i) => actual('2027-03', `事業${i}`, 10_000));
    const s = kpiUnitSource([...many, actual('2026-01', '事業0', 10_000)])!;
    expect(s.note).toBe('いちばん新しい 12 か月を描いています（それより前の 3 か月は入れていません）。売上高の大きい 6 事業を描いています（ほかの 1 事業は入れていません）。');
  });
});

describe('KPI 実績 → 費用 × 月', () => {
  it('全事業を足す。人件費は販管費から引いて並べる。実績の無い月は値なし', () => {
    const s = kpiCostSource([
      actual('2027-01', '店舗', 0, { cogs: 300_000, advertising: 50_000, sga: 400_000, laborCost: 250_000, depreciation: 20_000 }),
      actual('2027-01', '通販', 0, { cogs: 100_000, advertising: 30_000, sga: 60_000, depreciation: 0 }),
      actual('2027-03', '店舗', 0, { cogs: 10_000 }),
    ])!;
    expect(s.table).toEqual({
      rows: ['売上原価', '広告宣伝費', '人件費', '販管費ほか', '減価償却費'],
      cols: ['27/1月', '2月', '3月'],
      values: [[40, null, 1], [8, null, 0], [25, null, 0], [21, null, 0], [2, null, 0]],
    });
    expect([s.unit, s.dropped, s.note, s.id]).toEqual(['万円', 0, '', 'own-kpi-costs']);
    expect(s.label).toBe('自分の記録: 費用の内訳 (月次)');
    expect(s.description).toBe('「経営指標・損益分岐点」に入れた実績の費用を、項目と月で合計した表 (全事業の合計)。人件費は販管費の内数なので、販管費からは引いてあります。');
  });

  it('12 か月より前は入れず、そう言う。読める実績が無ければ null', () => {
    const s = kpiCostSource([actual('2025-01', 'a', 0, { cogs: 990_000 }), actual('2026-03', 'a', 0, { cogs: 10_000 })])!;
    expect(s.table.cols).toHaveLength(12);
    expect(s.table.values[0]![11]).toBe(1);
    expect((s.table.values[0] as (number | null)[]).filter((v) => v !== null)).toEqual([1]);
    expect(s.note).toBe('いちばん新しい 12 か月を描いています（それより前の 3 か月は入れていません）。');
    expect(kpiCostSource([])).toBeNull();
  });
});

describe('作れた表だけを並べる', () => {
  it('記録が無ければ空。売上だけ・実績だけなら、その分だけ', () => {
    expect(ownLinkedSources([], [])).toEqual([]);
    expect(ownLinkedSources([sale('2027-01-10', 'base', 1)], []).map((s) => s.id)).toEqual(['own-sales-channels']);
    expect(ownLinkedSources([], [actual('2027-01', 'a', 1)]).map((s) => s.id)).toEqual(['own-kpi-units', 'own-kpi-costs']);
    expect(ownLinkedSources([sale('2027-01-10', 'base', 1)], [actual('2027-01', 'a', 1)]).map((s) => s.id)).toEqual(['own-sales-channels', 'own-kpi-units', 'own-kpi-costs']);
  });
});
