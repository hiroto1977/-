/** 入れた記録の決算ごとの財務指標 (2027-01-01)。期待値は手で計算した数。 */
import { describe, expect, it } from 'vitest';
import type { BalanceSheet } from '../balanceSheet';
import type { KpiActual } from '../kpiActuals';
import { MAX_SHEETS, indicatorSheets, recordIndicators } from '../recordIndicators';
import { RADAR_AXIS_BANDS } from '../../../shared/financialHealthBands';

const SHEET: BalanceSheet = {
  asOf: '2026-03-31', currentAssets: 600, cash: 300, inventory: 40, accountsReceivable: 120, fixedAssets: 400,
  currentLiabilities: 200, accountsPayable: 60, fixedLiabilities: 300, interestBearingDebt: 360, ordinaryProfit: 156, netIncome: 90,
};
let n = 0;
const rec = (over: Record<string, unknown> = {}, createdAt = (n += 1)) => ({ id: `s${createdAt}`, createdAt, data: { ...SHEET, ...over } as BalanceSheet });
/** 2025-04 から 2026-03 までの 12 か月。1 か月: 売上 100・原価 40・広告 5・販管費 35 (うち人件費 20)・減価償却 5 → 営業利益 15。 */
const month = (period: string, over: Partial<KpiActual> = {}): KpiActual => ({ period, unit: '店', revenue: 100, cogs: 40, advertising: 5, sga: 35, depreciation: 5, laborCost: 20, ...over });
const FY = ['2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03'];
const YEAR = FY.map((p) => month(p));
const run = (records: ReturnType<typeof rec>[], actuals: readonly KpiActual[], latest = 0) => recordIndicators(indicatorSheets(records).sheets, latest, actuals, RADAR_AXIS_BANDS);
const raw = (t: ReturnType<typeof run>, key: string) => t.rows.find((r) => r.key === key)!.cells.map((c) => c.raw);
const FIRST_NOTE = '経常利益と当期純利益は、貸借対照表と一緒に入れた額です。';

describe('使う控えを選ぶ', () => {
  it('基準日の新しい順に並べ、同じ月は新しい方 1 つ、使えない控えは数える', () => {
    const { sheets, skipped } = indicatorSheets([
      rec({ asOf: '2025-03-31' }), rec({ asOf: '2026-03-15' }), rec({ asOf: '2026-03-31', netIncome: 1 }), rec({ asOf: '2026-03-31', netIncome: 2 }),
      rec({ asOf: '2024-03' }), rec({ asOf: '' }), rec({ asOf: '2023-03-31', fixedAssets: '400' }),
    ]);
    expect(sheets.map((s) => [s.asOf, s.month, s.sheet.netIncome])).toEqual([['2026-03-31', '2026-03', 2], ['2025-03-31', '2025-03', 90], ['2024-03', '2024-03', 90]]);
    expect(skipped).toBe(2);
  });

  it('基準日は 10 文字までで見出しにし、並べる数に天井が在る', () => {
    expect(indicatorSheets([rec({ asOf: `2026-03${'x'.repeat(5000)}` })]).sheets[0]!.asOf).toBe('2026-03xxx');
    const many = Array.from({ length: 70 }, (_, i) => rec({ asOf: `${2030 - Math.floor(i / 12)}-${String(12 - (i % 12)).padStart(2, '0')}` }));
    expect(indicatorSheets(many).sheets).toHaveLength(MAX_SHEETS);
    expect(indicatorSheets(many).sheets[0]!.month).toBe('2030-12');
  });
});

describe('決算ごとの 15 種類', () => {
  it('手で計算した数と同じ (自己資本 500・年の売上 1200・営業利益 180)', () => {
    const t = run([rec()], YEAR);
    expect(Object.fromEntries(t.rows.map((r) => [r.key, r.cells[0]!.raw]))).toEqual({
      equityRatio: 50, currentRatio: 300, fixedLongTermFit: 50, debtToMonthlySales: 3.6, debtRepaymentYears: 1.5,
      operatingMargin: 15, ordinaryMargin: 13, netMargin: 7.5, laborShare: 50, ebitdaMargin: 20,
      receivablesTurnover: 10, inventoryTurnover: 12, ccc: 21.3, roa: 9, roe: 18,
    });
    expect(t.averages[0]!.count).toBe(15);
    expect(t.columns).toEqual(['2026-03-31']);
    expect(t.notes).toEqual([FIRST_NOTE]);
  });

  it('足すのは、その月までの 12 か月だけ', () => {
    const t = run([rec()], [...YEAR, month('2025-03', { revenue: 9999 }), month('2026-04', { revenue: 9999 })]);
    expect(raw(t, 'operatingMargin')).toEqual([15]);
    // 事業が 2 つでも、月の数は 12 のまま足す。
    expect(raw(run([rec()], [...YEAR, ...FY.map((p) => month(p, { unit: '通販' }))]), 'receivablesTurnover')).toEqual([20]);
  });

  it('12 か月そろわない決算は、売上や費用を使う指標を出さず、そう言う (貸借対照表だけの指標は出す)', () => {
    const t = run([rec()], [...YEAR.slice(1), month('2026-03', { unit: '通販' })]);
    expect(t.rows.filter((r) => r.cells[0]!.raw !== null).map((r) => r.key)).toEqual(['equityRatio', 'currentRatio', 'fixedLongTermFit', 'roa', 'roe']);
    expect(t.rows.every((r) => (r.cells[0]!.raw === null) === (r.cells[0]!.score === null))).toBe(true);
    expect(t.averages[0]!.count).toBe(5);
    expect(t.notes).toEqual([FIRST_NOTE, '2026-03-31は、その月までの 12 か月のうち実績が 11 か月分なので、売上や費用を使う指標は出しません。']);
    // 読めない実績は数えない。
    expect(run([rec()], [...YEAR.slice(1), month('2025-04', { revenue: '100' as unknown as number })]).notes[1]).toContain('11 か月分');
  });

  it('人件費を入れていない実績が在れば、労働分配率だけ出さない', () => {
    const t = run([rec()], [...YEAR.slice(1), month('2025-04', { laborCost: undefined })]);
    expect(raw(t, 'laborShare')).toEqual([null]);
    expect(raw(t, 'operatingMargin')).toEqual([15]);
    expect(t.notes).toEqual([FIRST_NOTE, '2026-03-31は、人件費を入れていない実績が在るので、労働分配率は出しません。']);
    // 12 か月そろわないときは、そちらの理由だけを言う。
    expect(run([rec()], [month('2025-04', { laborCost: undefined })]).notes).toHaveLength(2);
  });

  it('貸借対照表の空の欄を名指しする', () => {
    const t = run([rec({ inventory: undefined, accountsReceivable: undefined, accountsPayable: undefined, interestBearingDebt: undefined, ordinaryProfit: undefined })], YEAR);
    expect(t.rows.filter((r) => r.cells[0]!.raw === null).map((r) => r.key)).toEqual(['debtToMonthlySales', 'debtRepaymentYears', 'ordinaryMargin', 'receivablesTurnover', 'inventoryTurnover', 'ccc']);
    expect(t.notes[1]).toBe('2026-03-31は、貸借対照表の欄の売上債権・棚卸資産・仕入債務・有利子負債・経常利益が空なので、それを使う指標は出しません。');
  });

  it('3 つを古い順に並べ、選んだ決算から過去へ並べ直す', () => {
    const years = [2026, 2025, 2024, 2023].map((y) => rec({ asOf: `${y}-03-31`, currentAssets: y }));
    expect(run(years, YEAR).columns).toEqual(['2024-03-31', '2025-03-31', '2026-03-31']);
    expect(raw(run(years, YEAR), 'currentRatio')).toEqual([1012, 1012.5, 1013]);
    expect(raw(run(years, YEAR), 'operatingMargin')).toEqual([null, null, 15]);
    expect(recordIndicators(indicatorSheets(years).sheets, 0, YEAR, RADAR_AXIS_BANDS, 10).columns).toEqual(['2023-03-31', '2024-03-31', '2025-03-31', '2026-03-31']);
    expect(run(years, YEAR, 2).columns).toEqual(['2023-03-31', '2024-03-31']);
    expect(run([], YEAR)).toMatchObject({ rows: [], averages: [], columns: [] });
  });

  it('自己資本が残らない決算は、符号が裏返る指標を出さない', () => {
    const t = run([rec({ fixedLiabilities: 900, netIncome: -50 })], YEAR);
    expect(raw(t, 'roe')).toEqual([null]);
    expect(raw(t, 'fixedLongTermFit')).toEqual([null]);
    expect(t.notes[1]).toContain('2026-03-31は、負債が資産より多いか同じです');
  });
});
