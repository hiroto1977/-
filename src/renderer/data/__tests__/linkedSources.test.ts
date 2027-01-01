/**
 * 連携するグラフの表を、自分の記録から作る (2026-12-30 · 利用者の依頼「後で様々な事業とも連携出来る様にして」)。
 *
 * 売上集計・KPI 実績の記録を、項目 × 月の表へ畳む。合計が、売上集計・KPI の画面と同じ漏斗から出ることと、
 * 記録の無い月の扱い (売上 = 0・実績 = 値なし) を留める。
 */
import { describe, expect, it } from 'vitest';
import { LINKED_MONTHS_MAX, LINKED_PERIODS, LINKED_PERIOD_WORDS, LINKED_UNITS_MAX, UNNAMED_PROJECT_LABEL, fundCycleSource, periodLabels, periodOf, periodSpan, fundPlanSource, kpiCostSource, kpiUnitSource, monthLabels, monthSpan, ownLinkedSources, projectCostSource, salesChannelSource, type OwnRecords } from '../linkedSources';
import { FUND_PLAN_EXAMPLE } from '../fundPlan';
import { readableSalesRows, type SalesEntry } from '../sales';
import { readableKpiRows, type KpiActual } from '../kpiActuals';

const sale = (date: string, channel: SalesEntry['channel'], amount: number): SalesEntry => ({ date, channel, amount, orders: 1 });
const actual = (period: string, unit: string, revenue: number, more: Partial<KpiActual> = {}): KpiActual => ({ period, unit, revenue, cogs: 0, advertising: 0, sga: 0, depreciation: 0, ...more });

const none: OwnRecords = { sales: [], actuals: [], projects: [], projectCosts: [], fundPlan: null, fundCycle: null };

describe('月の並び', () => {
  it('いちばん古い月から新しい月まで、間の月も抜かずに並べる (年をまたぐ)', () => {
    expect(monthSpan(['2026-11', '2027-02', '2026-11'])).toEqual({ months: ['2026-11', '2026-12', '2027-01', '2027-02'], cut: 0 });
    expect(monthSpan(['2027-03'])).toEqual({ months: ['2027-03'], cut: 0 });
    expect(monthSpan([])).toEqual({ months: [], cut: 0 });
  });

  it('月として読めない字は入れない (輪が終わらなくなる字を渡しても、すぐ返る)', () => {
    expect(monthSpan(['abc', '2027-03', '2027-13', 'zzzz-zz'])).toEqual({ months: ['2027-03'], cut: 0 });
    expect(monthSpan(['c', 'u'])).toEqual({ months: [], cut: 0 });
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
    expect(s.note).toBe('12 か月ずつ描いています（この範囲より前に 3 か月あります。「前の期間」「次の期間」で動かせます。記録が 1 つも無い範囲は飛ばします）。');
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
    expect(s.note).toBe('12 か月ずつ描いています（この範囲より前に 3 か月あります。「前の期間」「次の期間」で動かせます。記録が 1 つも無い範囲は飛ばします）。売上高の大きい 6 事業を描いています（ほかの 1 事業は入れていません）。');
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
    expect(s.note).toBe('12 か月ずつ描いています（この範囲より前に 3 か月あります。「前の期間」「次の期間」で動かせます。記録が 1 つも無い範囲は飛ばします）。');
    expect(kpiCostSource([])).toBeNull();
  });
});

describe('作れた表だけを並べる', () => {
  it('記録が無ければ空。売上だけ・実績だけなら、その分だけ', () => {
    expect(ownLinkedSources(none)).toEqual([]);
    expect(ownLinkedSources({ ...none, sales: [sale('2027-01-10', 'base', 1)] }).map((s) => s.id)).toEqual(['own-sales-channels']);
    expect(ownLinkedSources({ ...none, actuals: [actual('2027-01', 'a', 1)] }).map((s) => s.id)).toEqual(['own-kpi-units', 'own-kpi-costs']);
    expect(ownLinkedSources({ ...none, sales: [sale('2027-01-10', 'base', 1)], actuals: [actual('2027-01', 'a', 1)] }).map((s) => s.id)).toEqual(['own-sales-channels', 'own-kpi-units', 'own-kpi-costs']);
  });
});

describe('プロジェクトの使ったお金 → プロジェクト × 月', () => {
  const project = (key: string, name: string) => ({ key, name });
  const cost = (project: string, date: string, amount: unknown) => ({ project, date, item: 'x', amount });
  const projects = [project('p1', '新店の開業'), project('p2', 'サイトの作り直し')];

  it('プロジェクトと月で合計し、万円にする。使った額の大きい順。記録の無い月は 0', () => {
    const s = projectCostSource(projects, [cost('p1', '2027-01-10', 120_000), cost('p1', '2027-01-20', 30_000), cost('p2', '2027-03-02', 1_234_567), cost('p1', '2027-03-05', 50_000)])!;
    expect(s.id).toBe('own-project-costs');
    expect(s.label).toBe('自分の記録: プロジェクトごとの使ったお金 (月次)');
    expect(s.description).toBe('「プロジェクト管理」に入れた「使ったお金」を、プロジェクトと月で合計した表。記録の無い月は 0。');
    expect(s.unit).toBe('万円');
    expect(s.table).toEqual({ rows: ['サイトの作り直し', '新店の開業'], cols: ['27/1月', '2月', '3月'], values: [[0, 0, 123.5], [15, 0, 5]] });
    expect([s.dropped, s.note]).toEqual([0, '']);
  });

  it('日付・金額が読めない行と、プロジェクトが見つからない行は入れず、数を返す', () => {
    const s = projectCostSource(projects, [cost('p1', '2027-01-10', 10_000), cost('p1', '2027-02-31', 10_000), cost('p1', '2027-01-11', '10000'), cost('p1', '2027-01-12', -1), cost('zz', '2027-01-13', 10_000)])!;
    expect(s.table.values).toEqual([[1]]);
    expect(s.dropped).toBe(4);
    // 読める行が 1 つも無ければ、表を作らない。
    expect(projectCostSource(projects, [cost('zz', '2027-01-13', 10_000)])).toBeNull();
    expect(projectCostSource(projects, [])).toBeNull();
  });

  it('同じ額なら印の順。7 件目からは入れず、断りで言う。12 か月より前も断りで言う', () => {
    const many = Array.from({ length: LINKED_UNITS_MAX + 2 }, (_, i) => project(`k${i}`, `計画${i}`));
    const s = projectCostSource(many, [...[...many].reverse().map((p) => cost(p.key, '2027-03-01', 10_000)), cost('k7', '2027-03-02', 10_000), cost('k0', '2026-01-01', 10_000)])!;
    expect(s.table.rows).toEqual(['計画7', '計画0', '計画1', '計画2', '計画3', '計画4']);
    expect(s.table.cols).toHaveLength(LINKED_MONTHS_MAX);
    // 並べる月より前の記録は、順位にも額にも入れない (k0 は 1 万円のまま)。
    expect(s.table.values[1]![LINKED_MONTHS_MAX - 1]).toBe(1);
    expect(s.note).toBe('12 か月ずつ描いています（この範囲より前に 3 か月あります。「前の期間」「次の期間」で動かせます。記録が 1 つも無い範囲は飛ばします）。使った額の大きい 6 件を描いています（ほかの 2 件は入れていません）。');
  });

  it('名前の無いプロジェクトは呼び方を付け、同じ名前は 2 つ目から番号で見分ける', () => {
    const s = projectCostSource([project('a', ''), project('b', '改装'), project('c', '改装'), project('d', '改装')], [cost('a', '2027-01-01', 40_000), cost('b', '2027-01-01', 30_000), cost('c', '2027-01-01', 20_000), cost('d', '2027-01-01', 10_000)])!;
    expect(s.table.rows).toEqual([UNNAMED_PROJECT_LABEL, '改装', '改装 (2)', '改装 (3)']);
    expect(UNNAMED_PROJECT_LABEL).toBe('名前の無いプロジェクト');
  });
});

describe('資金計画の輪 → 出ていったお金の項目 × 時点', () => {
  const plan = { ...FUND_PLAN_EXAMPLE, start: '2026-11' };
  const CYCLE = { months: [{ t: 1, sales: 90, cost: 30.04, labor: 40, other: null, balance: 500 }, { t: 2, sales: 80 }, { t: 3, cost: 20, labor: null, other: 0 }] };

  it('★ 何か月目かを暦の月にして、仕入れ・人件費・経費を並べる。入れていない所は値なし (0 は 0)。売上だけの月は数えない', () => {
    const s = fundCycleSource(CYCLE, plan)!;
    expect([s.id, s.unit, s.by, s.dropped, s.note]).toEqual(['own-fund-cycle', '万円', 'month', 0, '']);
    expect(s.label).toBe('自分の記録: 資金計画の輪に入れた、出ていったお金 (月次)');
    expect(s.description).toBe('「3年の資金計画」の「計画と実績の輪」に入れた実績 (税込み) を、項目と月で並べた表。売上と月末の現金は入れていません。入れていない月は値なし。');
    expect(s.table).toEqual({ rows: ['仕入れ', '人件費', '経費'], cols: ['26/11月', '12月', '27/1月'], values: [[30, null, 20], [40, null, null], [null, null, 0]] });
    expect(s.range).toBe('2026年11月 〜 2027年1月');
  });

  it('年と四半期にまとめると足し、一部の月だけのことを言う', () => {
    const s = fundCycleSource({ months: [...CYCLE.months.slice(0, 1), { t: 2, cost: 5.5 }, ...CYCLE.months.slice(2)] }, plan, 'year')!;
    expect(s.table).toEqual({ rows: ['仕入れ', '人件費', '経費'], cols: ['2026年', '2027年'], values: [[35.5, 20], [40, null], [null, 0]] });
    expect(s.description).toContain('実績が一部の月だけの年は、入っている月だけの合計です。');
  });

  it('12 か月より多ければ、前の範囲へ戻って描ける', () => {
    const long = { months: Array.from({ length: 14 }, (_, i) => ({ t: i + 1, other: i + 1 })) };
    expect(fundCycleSource(long, plan)!.table.values[2]).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(fundCycleSource(long, plan)!.note).toContain('前に 2 か月');
    expect(fundCycleSource(long, plan, 'month', 1)!.table.values[2]).toEqual([1, 2]);
  });

  it('計画の 1 か月目の年月が無い・記録が無い・出ていったお金が 1 つも無いなら作らない', () => {
    expect(fundCycleSource(CYCLE, { ...plan, start: '' })).toBeNull();
    expect(fundCycleSource(CYCLE, null)).toBeNull();
    expect(fundCycleSource(null, plan)).toBeNull();
    expect(fundCycleSource({ months: [{ t: 1, sales: 90, balance: 10 }] }, plan)).toBeNull();
  });
});

describe('3 年の資金計画 → お金の出ていく先 × 年', () => {
  it('計画に入れた額をそのまま並べる (売上は並べない)。仕入れは売上 × 原価率。借入は返済と利息の合計', () => {
    const s = fundPlanSource({ ...FUND_PLAN_EXAMPLE, salesReduced1: 600, salesStandard1: 33, costPct: 35, labor1: 240, other1: 120, repay1: 5, interest1: 7 })!;
    expect(s.id).toBe('own-fund-plan');
    // 年で決まっている題材は、期間を動かせない。
    expect([s.older, s.newer, s.back, s.range]).toEqual([0, 0, 0, '']);
    expect(s.label).toBe('自分の計画: 3年の資金計画のお金の出ていく先 (年ごと)');
    expect(s.description).toBe('「3年の資金計画」に保存した計画の、年ごとのお金の出ていく先 (計画に入れた額・税込み)。仕入れは売上 × 原価率。税金と設備の投資は入れていません。');
    expect(s.unit).toBe('万円');
    expect(s.table.rows).toEqual(['仕入れ', '人件費', 'そのほかの経費', '借入の返済と利息']);
    expect(s.table.cols).toEqual(['1年目', '2年目', '3年目']);
    expect(s.table.values.map((row) => row[0])).toEqual([221.6, 240, 120, 12]);
    expect([s.dropped, s.note]).toEqual([0, '']);
  });

  it('2 年目・3 年目は、その年の欄から取る', () => {
    const s = fundPlanSource({ ...FUND_PLAN_EXAMPLE, salesReduced2: 900, salesStandard2: 0, salesReduced3: 1100, salesStandard3: 50, labor2: 300, labor3: 360, other2: 1, other3: 2, repay2: 100, repay3: 90, interest2: 14, interest3: 12 })!;
    expect(s.table.values[0]!.slice(1)).toEqual([315, 402.5]);
    expect(s.table.values[1]!.slice(1)).toEqual([300, 360]);
    expect(s.table.values[2]!.slice(1)).toEqual([1, 2]);
    expect(s.table.values[3]!.slice(1)).toEqual([114, 102]);
  });

  it('保存が無い・どの額も 0 なら作らない。壊れた欄とマイナスは 0 として読む', () => {
    expect(fundPlanSource(null)).toBeNull();
    expect(fundPlanSource({})).toBeNull();
    expect(fundPlanSource({ labor1: 'abc', other1: -5, salesReduced1: Number.NaN })).toBeNull();
    const s = fundPlanSource({ labor2: 10, other1: -5, salesReduced1: 'x' })!;
    expect(s.table.values).toEqual([[0, 0, 0], [0, 10, 0], [0, 0, 0], [0, 0, 0]]);
  });

  it('全部の表: 資金計画の輪は、計画の年月が決まっていれば最後に並ぶ', () => {
    const fundCycle = { months: [{ t: 1, cost: 3 }] };
    expect(ownLinkedSources({ ...none, fundPlan: { ...FUND_PLAN_EXAMPLE, start: '2027-04' }, fundCycle }, 'year').map((x) => [x.id, x.by])).toEqual([['own-fund-plan', null], ['own-fund-cycle', 'year']]);
    expect(ownLinkedSources({ ...none, fundPlan: { ...FUND_PLAN_EXAMPLE, start: '' }, fundCycle }).map((x) => x.id)).toEqual(['own-fund-plan']);
  });

  it('全部の表: 作れた物だけを、売上 → 事業 → 費用 → プロジェクト → 資金計画 の順に', () => {
    const all = ownLinkedSources({ sales: [sale('2027-01-10', 'base', 1)], actuals: [actual('2027-01', 'a', 1)], projects: [{ key: 'p', name: 'n' }], projectCosts: [{ project: 'p', date: '2027-01-01', amount: 1 }], fundPlan: FUND_PLAN_EXAMPLE, fundCycle: null });
    expect(all.map((x) => x.id)).toEqual(['own-sales-channels', 'own-kpi-units', 'own-kpi-costs', 'own-project-costs', 'own-fund-plan']);
    expect(ownLinkedSources({ ...none, fundPlan: FUND_PLAN_EXAMPLE }).map((x) => x.id)).toEqual(['own-fund-plan']);
  });
});

describe('時点のまとめ方 (月・四半期・年)', () => {
  it('まとめ方は 3 つ。呼び方は決まった字', () => {
    expect(LINKED_PERIODS).toEqual(['month', 'quarter', 'year']);
    expect(LINKED_PERIOD_WORDS).toEqual({
      month: { choice: '月ごと', tag: '月次', word: '月', count: 'か月' },
      quarter: { choice: '四半期ごと', tag: '四半期', word: '四半期', count: '四半期' },
      year: { choice: '年ごと', tag: '年次', word: '年', count: '年' },
    });
  });

  it('月が入る時点の印: 四半期は暦の 3 か月ごと・年は暦の年', () => {
    expect(['2027-01', '2027-03', '2027-04', '2027-09', '2027-10', '2027-12'].map((m) => periodOf(m, 'quarter'))).toEqual(['2027-Q1', '2027-Q1', '2027-Q2', '2027-Q3', '2027-Q4', '2027-Q4']);
    expect(periodOf('2027-12', 'year')).toBe('2027');
    expect(periodOf('2027-12', 'month')).toBe('2027-12');
  });

  it('四半期の並び: 間も抜かず、年をまたぐ。同じ四半期の月は 1 つにまとまる', () => {
    expect(periodSpan(['2026-08', '2026-09', '2027-05'], 'quarter')).toEqual({ periods: ['2026-Q3', '2026-Q4', '2027-Q1', '2027-Q2'], cut: 0, after: 0, back: 0 });
    expect(periodSpan(['2027-02', 'abc', '2027-13'], 'quarter')).toEqual({ periods: ['2027-Q1'], cut: 0, after: 0, back: 0 });
    expect(periodSpan([], 'quarter')).toEqual({ periods: [], cut: 0, after: 0, back: 0 });
  });

  it('年の並び: 間の年も抜かない。新しいほうから 12 個まで (月でも四半期でも年でも同じ数)', () => {
    expect(periodSpan(['2024-12', '2027-01'], 'year')).toEqual({ periods: ['2024', '2025', '2026', '2027'], cut: 0, after: 0, back: 0 });
    const y = periodSpan(['2010-01', '2027-01'], 'year');
    expect([y.periods.length, y.periods[0], y.periods[11], y.cut]).toEqual([LINKED_MONTHS_MAX, '2016', '2027', 6]);
    const q = periodSpan(['2023-01', '2027-03'], 'quarter');
    expect([q.periods.length, q.periods[0], q.periods[11], q.cut]).toEqual([LINKED_MONTHS_MAX, '2024-Q2', '2027-Q1', 5]);
  });

  it('前の範囲へ 12 個ずつ戻り、記録が 1 つも無い範囲は飛ばし、いちばん古い範囲で止まる', () => {
    const months = ['2017-02', '2024-06', '2026-12'];
    const at = (back: number) => {
      const s = periodSpan(months, 'month', back);
      return [s.periods[0], s.periods[s.periods.length - 1], s.cut, s.after, s.back];
    };
    expect(at(0)).toEqual(['2026-01', '2026-12', 107, 0, 0]);
    expect(at(1)).toEqual(['2024-01', '2024-12', 83, 24, 1]);
    // いちばん古い範囲は、最初の記録の月から (12 個に足りないことがある)。
    expect(at(2)).toEqual(['2017-02', '2017-12', 0, 108, 2]);
    expect(at(99)).toEqual(at(2));
    // 範囲の最後の時点だけに記録があっても、飛ばさない。
    expect(periodSpan(['2025-12', '2026-12'], 'month', 1)).toEqual({ periods: ['2025-12'], cut: 0, after: 12, back: 1 });
  });

  it('10 年前の記録まで、どの題材も戻って描ける (範囲の名前と断りも変わる)', () => {
    const sales: SalesEntry[] = ['2016-12-10', '2026-12-10'].map((date, i) => ({ date, channel: i === 0 ? 'amazon' : 'shopify', amount: (i + 1) * 100_000, orders: 1 }));
    const kpi: KpiActual[] = ['2016-12', '2026-12'].map((period, i) => ({ period, unit: `店${i}`, revenue: 100_000, cogs: 50_000, advertising: 0, sga: 0, depreciation: 0 }));
    const own = { sales, actuals: kpi, projects: [{ key: 'p', name: '計画A' }], projectCosts: ['2016-12-01', '2026-12-01'].map((date) => ({ project: 'p', date, amount: 10_000 })), fundPlan: null, fundCycle: null };
    const old = ownLinkedSources(own, 'month', 1);
    expect(old.map((s) => [s.id, s.older, s.newer, s.back, s.range, s.table.cols])).toEqual(
      ['own-sales-channels', 'own-kpi-units', 'own-kpi-costs', 'own-project-costs'].map((id) => [id, 0, 120, 1, '2016年12月 〜 2016年12月', ['16/12月']]),
    );
    expect(old[0]!.table).toMatchObject({ rows: ['Amazon'], values: [[10]] });
    expect(old[1]!.table).toMatchObject({ rows: ['店0'], values: [[10]] });
    expect(old[0]!.note).toBe('12 か月ずつ描いています（この範囲より後に 120 か月あります。「前の期間」「次の期間」で動かせます。記録が 1 つも無い範囲は飛ばします）。');
    expect(ownLinkedSources(own, 'month')[0]).toMatchObject({ older: 109, newer: 0, back: 0, range: '2026年1月 〜 2026年12月' });
    expect(ownLinkedSources(own, 'quarter')[0]!.range).toBe('2024年1〜3月 〜 2026年10〜12月');
    expect(ownLinkedSources(own, 'year')[0]).toMatchObject({ older: 0, newer: 0, range: '2016年 〜 2026年' });
    // 両側に続きがあるときは、両方を言う。
    const mid = salesChannelSource([...sales, { date: '2021-06-01', channel: 'shopify', amount: 1000, orders: 1 }], 'month', 1)!;
    expect(mid.note).toContain('この範囲より前に 49 か月・後に 60 か月あります');
  });

  it('時点の名前: 四半期は「M〜M月」で、最初と 1〜3 月に年を付ける。年は「YYYY年」', () => {
    expect(periodLabels(['2026-Q3', '2026-Q4', '2027-Q1', '2027-Q2'], 'quarter')).toEqual(['26/7〜9月', '10〜12月', '27/1〜3月', '4〜6月']);
    expect(periodLabels(['2026', '2027'], 'year')).toEqual(['2026年', '2027年']);
    expect(periodLabels(['2026-11', '2027-01'], 'month')).toEqual(['26/11月', '27/1月']);
  });

  it('売上: 四半期・年で合計する。題材の印は同じ・名前と説明はまとめ方を言う', () => {
    const entries = [sale('2026-11-10', 'shopify', 100_000), sale('2026-12-25', 'shopify', 50_000), sale('2027-01-02', 'amazon', 300_000), sale('2027-05-05', 'shopify', 20_000)];
    const q = salesChannelSource(entries, 'quarter')!;
    expect([q.id, q.by, q.label]).toEqual(['own-sales-channels', 'quarter', '自分の記録: 売り先ごとの売上 (四半期)']);
    expect(q.description).toBe('「売上集計」に入れた記録を、売り先と四半期で合計した表。記録の無い四半期は 0。');
    expect(q.table).toEqual({ rows: ['Amazon', 'Shopify'], cols: ['26/10〜12月', '27/1〜3月', '4〜6月'], values: [[0, 30, 0], [15, 0, 2]] });
    const y = salesChannelSource(entries, 'year')!;
    expect([y.by, y.label]).toEqual(['year', '自分の記録: 売り先ごとの売上 (年次)']);
    expect(y.table).toEqual({ rows: ['Amazon', 'Shopify'], cols: ['2026年', '2027年'], values: [[0, 30], [15, 2]] });
    expect(salesChannelSource(entries)!.by).toBe('month');
  });

  it('実績: 実績のある月だけを足す。1 つも無い四半期は値なし。一部の月だけの合計だと説明で言う', () => {
    const rows = [actual('2026-10', '店舗', 100_000, { cogs: 40_000 }), actual('2026-12', '店舗', 200_000, { cogs: 60_000 }), actual('2027-04', '通販', 500_000, { cogs: 10_000 })];
    const u = kpiUnitSource(rows, 'quarter')!;
    expect([u.by, u.label]).toEqual(['quarter', '自分の記録: 事業ごとの売上高 (四半期)']);
    expect(u.table).toEqual({ rows: ['通販', '店舗'], cols: ['26/10〜12月', '27/1〜3月', '4〜6月'], values: [[null, null, 50], [30, null, null]] });
    expect(u.description).toBe('「経営指標・損益分岐点」に入れた実績の売上高を、事業と四半期で並べた表。実績を入れていない四半期は値なし。実績が一部の月だけの四半期は、入っている月だけの合計です。');
    const c = kpiCostSource(rows, 'year')!;
    expect([c.by, c.label]).toEqual(['year', '自分の記録: 費用の内訳 (年次)']);
    expect(c.table.cols).toEqual(['2026年', '2027年']);
    expect(c.table.values[0]).toEqual([10, 1]);
    expect(c.description).toBe('「経営指標・損益分岐点」に入れた実績の費用を、項目と年で合計した表 (全事業の合計)。人件費は販管費の内数なので、販管費からは引いてあります。実績が一部の月だけの年は、入っている月だけの合計です。');
    // 月ごとのときは、一部の月の断りは付けない。
    expect(kpiUnitSource(rows)!.description).toBe('「経営指標・損益分岐点」に入れた実績の売上高を、事業と月で並べた表。実績を入れていない月は値なし。');
    expect([kpiUnitSource(rows)!.by, kpiCostSource(rows)!.by]).toEqual(['month', 'month']);
  });

  it('プロジェクト: 四半期で合計し、順位も並べる時点の中だけで決める。入れなかった時点は、まとめ方の語で言う', () => {
    const projects = [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }];
    const costs = [{ project: 'a', date: '2027-01-10', amount: 10_000 }, { project: 'a', date: '2027-03-10', amount: 20_000 }, { project: 'b', date: '2027-04-01', amount: 50_000 }, { project: 'a', date: '2023-01-01', amount: 9_000_000 }];
    const q = projectCostSource(projects, costs, 'quarter')!;
    expect([q.id, q.by, q.label]).toEqual(['own-project-costs', 'quarter', '自分の記録: プロジェクトごとの使ったお金 (四半期)']);
    expect(q.description).toBe('「プロジェクト管理」に入れた「使ったお金」を、プロジェクトと四半期で合計した表。記録の無い四半期は 0。');
    expect(q.table.rows).toEqual(['B', 'A']);
    expect(q.table.cols.slice(-2)).toEqual(['27/1〜3月', '4〜6月']);
    expect(q.table.values.map((r) => r.slice(-2))).toEqual([[0, 5], [3, 0]]);
    expect(q.note).toBe('12 四半期ずつ描いています（この範囲より前に 6 四半期あります。「前の期間」「次の期間」で動かせます。記録が 1 つも無い範囲は飛ばします）。');
    expect(projectCostSource(projects, costs, 'year')!.table).toEqual({ rows: ['A', 'B'], cols: ['2023年', '2024年', '2025年', '2026年', '2027年'], values: [[900, 0, 0, 0, 3], [0, 0, 0, 0, 5]] });
    expect(projectCostSource(projects, costs)!.by).toBe('month');
  });

  it('全部の表: まとめ方は月の記録の題材に渡る。資金計画は計画の年のまま (まとめ方なし)', () => {
    const own: OwnRecords = { sales: [sale('2027-01-10', 'base', 1)], actuals: [actual('2027-01', 'a', 1)], projects: [{ key: 'p', name: 'n' }], projectCosts: [{ project: 'p', date: '2027-01-01', amount: 1 }], fundPlan: FUND_PLAN_EXAMPLE, fundCycle: null };
    expect(ownLinkedSources(own, 'year').map((x) => x.by)).toEqual(['year', 'year', 'year', 'year', null]);
    expect(ownLinkedSources(own, 'quarter').map((x) => x.table.cols[0])).toEqual(['27/1〜3月', '27/1〜3月', '27/1〜3月', '27/1〜3月', '1年目']);
    expect(ownLinkedSources(own).map((x) => x.by)).toEqual(['month', 'month', 'month', 'month', null]);
  });
});
