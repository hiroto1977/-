/**
 * 資金計画の財務指標 (2027-01-01)。貸借対照表は画面の計算とは別の道 (自己資本 = 自己資金 + 税引き後の利益の合計) で
 * 確かめ、比率は手で計算した小さい計画で確かめる。
 */
import { describe, expect, it } from 'vitest';
import { FUND_PLAN_EXAMPLE, computeFundPlan, type FundPlan, type FundPlanRates } from '../fundPlan';
import { fundIndicators, fundPlanStatements } from '../fundIndicators';
import { AS_PLANNED, FUND_PLAN_SCENARIOS, type FundPlanScenario } from '../../../shared/fundPlanGuide';
import { DEFAULT_SCHEDULE_PARAMS } from '../../../shared/taxConsumptionSchedule';
import { RADAR_AXIS_BANDS } from '../../../shared/financialHealthBands';

const RATES: FundPlanRates = {
  standard: 0.1, reduced: 0.08, schedule: DEFAULT_SCHEDULE_PARAMS, corporateInterimLine: 200_000, exemptionLine: 10_000_000, simplifiedLine: 50_000_000,
};
const planOf = (over: Partial<FundPlan> = {}): FundPlan => ({ ...FUND_PLAN_EXAMPLE, ...over }) as FundPlan;
const run = (over: Partial<FundPlan> = {}, s: FundPlanScenario = AS_PLANNED) => {
  const p = planOf(over);
  const r = computeFundPlan(p, RATES, s);
  return { p, r, statements: fundPlanStatements(p, r), shown: fundIndicators(p, r, RADAR_AXIS_BANDS) };
};
/** 税金の無い、手で計算できる計画: 売上は毎月 100、原価 40%、人件費 240、経費 120、利息 12。 */
const SIMPLE: Partial<FundPlan> = {
  own: 300, loan: 600, investUntaxed: 100, investTaxed: 500, depreciation: 60, costPct: 40, corpTaxPct: 0, growth: 'flat',
  salesReduced1: 1200, salesReduced2: 1200, salesReduced3: 1200, salesStandard1: 0, salesStandard2: 0, salesStandard3: 0,
  labor1: 240, labor2: 240, labor3: 240, other1: 120, other2: 120, other3: 120, interest1: 12, interest2: 12, interest3: 12,
  repay1: 0, repay2: 100, repay3: 200, tax1: 'exempt', tax2: 'exempt', tax3: 'exempt',
};
const raw = (shown: ReturnType<typeof run>['shown'], key: string) => shown.rows.find((r) => r.key === key)!.cells.map((y) => y.raw);

describe('年の終わりの貸借対照表', () => {
  it('自己資本は、自己資金と税引き後の利益の合計と同じ (どの「もし」・どの消費税でも)', () => {
    const overs: Partial<FundPlan>[] = [
      {}, SIMPLE, { tax1: 'exempt' }, { tax1: 'simplified', tax2: 'simplified', tax3: 'simplified' },
      { salesReduced1: 3000, salesReduced2: 4000, salesReduced3: 2000, investTaxed: 2000, investUntaxed: 50 },
    ];
    let seen = 0;
    for (const over of overs) {
      for (const s of FUND_PLAN_SCENARIOS) {
        const { p, r, statements } = run(over, s);
        let own = p.own;
        statements.forEach((f, k) => {
          own += r.years[k]!.afterTax;
          expect(f.equity).toBeCloseTo(own, 6);
          expect(f.totalAssets).toBeCloseTo(f.currentAssets + f.fixedAssets, 6);
          expect(f.interestBearingDebt).toBeLessThanOrEqual(p.loan);
          seen += 1;
        });
      }
    }
    expect(seen).toBe(120);
  });

  it('手で計算した計画の 3 年分と同じ', () => {
    const { statements } = run(SIMPLE);
    // 利益は毎年 1200 − 480 − 240 − 120 − 60 − 12 = 288。現金は 300 → 648 → 896 → 1044。
    expect(statements.map((f) => [f.currentAssets, f.fixedAssets, f.currentLiabilities, f.fixedLiabilities, f.equity].map(Math.round))).toEqual([
      [648, 540, 100, 500, 588],
      [896, 480, 200, 300, 876],
      [1044, 420, 200, 100, 1164],
    ]);
    expect(statements.map((f) => [f.revenue, f.cogs, f.operatingProfit, f.ordinaryProfit, f.netProfit, f.interestBearingDebt].map(Math.round))).toEqual([
      [1200, 480, 300, 288, 288, 600], [1200, 480, 300, 288, 288, 500], [1200, 480, 300, 288, 288, 300],
    ]);
    expect(statements[0]).toMatchObject({ depreciation: 60, laborCost: 240, interestExpense: 12, inventory: 0, accountsPayable: 0, accountsReceivable: 0 });
  });

  it('消費税を除いた売上と仕入れで数え、設備の消費税は設備の額に入れない', () => {
    const { statements, r } = run();
    expect(statements[0]!.revenue).toBeCloseTo(600 / 1.08 + 600 / 1.1, 6);
    expect(statements[0]!.cogs).toBeCloseTo(420 / 1.08, 6);
    expect(statements[0]!.fixedAssets).toBeCloseTo(800 / 1.1 - 100, 6);
    expect(statements[2]!.fixedAssets).toBeCloseTo(800 / 1.1 - 300, 6);
    // 1 年目は消費税が戻るので、戻る分を資産に数える。2 年目は納める分を負債に数える。
    expect(r.years[0]!.vat).toBeLessThan(0);
    expect(statements[0]!.currentAssets).toBeCloseTo(r.years[0]!.cash - r.years[0]!.vat, 6);
    expect(statements[1]!.currentLiabilities).toBeCloseTo(100 + r.years[1]!.vat, 6);
  });

  it('入金が遅れると、まだ入っていない代金を資産に数える', () => {
    const { statements } = run(SIMPLE, { ...AS_PLANNED, lagMonths: 1 });
    expect(statements.map((f) => Math.round(f.accountsReceivable))).toEqual([100, 100, 100]);
  });

  it('足りない現金は、すぐ要るお金として数える', () => {
    const { statements, r } = run({ ...SIMPLE, own: 0, loan: 100, repay2: 0, repay3: 0, salesReduced1: 600 });
    expect(r.years[0]!.cash).toBeCloseTo(-512, 6);
    expect(statements[0]!.currentAssets).toBe(0);
    expect(statements[0]!.currentLiabilities).toBeCloseTo(512, 6);
  });

  it('納め終えた税金の端数は残らない (端数で割ると、比率がとても大きい数になる)', () => {
    // 1・2 年目の利益の税金を納め終え、3 年目は税金も借入も無い計画 (足し引きの後に 7e-15 が残る組)。
    const { statements, shown } = run({ ...SIMPLE, own: 1000, loan: 0, repay2: 0, repay3: 0, corpTaxPct: 30, salesReduced1: 900, salesReduced2: 730, salesReduced3: 0 });
    expect(statements[2]!.currentLiabilities).toBe(0);
    expect(raw(shown, 'currentRatio')[2]).toBeNull();
  });
});

describe('15 種類の指標', () => {
  it('手で計算した比率と同じ', () => {
    const { shown } = run(SIMPLE);
    expect(shown.rows.map((r) => r.label)).toEqual([
      '自己資本比率', '流動比率', '固定長期適合率', '借入金月商倍率', '債務償還年数', '営業利益率', '経常利益率', '当期純利益率', '労働分配率',
      '償却前営業利益率', '売上債権回転率', '棚卸資産回転率', '現金化日数', '総資産利益率', '自己資本利益率',
    ]);
    expect(raw(shown, 'equityRatio')).toEqual([49.5, 63.7, 79.5]);
    expect(raw(shown, 'currentRatio')).toEqual([648, 448, 522]);
    expect(raw(shown, 'operatingMargin')).toEqual([25, 25, 25]);
    expect(raw(shown, 'debtRepaymentYears')).toEqual([1.67, 1.39, 0.83]);
    expect(raw(shown, 'laborShare')).toEqual([40, 40, 40]);
    expect(raw(shown, 'roe')).toEqual([49, 32.9, 24.7]);
    expect(raw(shown, 'receivablesTurnover')).toEqual([null, null, null]);
    expect(raw(shown, 'inventoryTurnover')).toEqual([null, null, null]);
    expect(raw(run(SIMPLE, { ...AS_PLANNED, lagMonths: 1 }).shown, 'receivablesTurnover')).toEqual([12, 12, 12]);
  });

  it('どちら向きが良いかを水準から決め、点数の平均は出せた指標だけで数える', () => {
    const { shown } = run(SIMPLE);
    expect(shown.rows.filter((r) => !r.higherIsBetter).map((r) => r.key)).toEqual(['fixedLongTermFit', 'debtToMonthlySales', 'debtRepaymentYears', 'laborShare', 'ccc']);
    shown.averages.forEach((a, k) => {
      const scores = shown.rows.map((r) => r.cells[k]!.score).filter((v): v is number => v !== null);
      expect(scores).toHaveLength(13);
      expect(a).toEqual({ score: Math.round(scores.reduce((x, y) => x + y, 0) / 13), count: 13 });
    });
  });

  it('向きは水準が逆なら逆になる', () => {
    const { p, r } = run(SIMPLE);
    const flat = { ...RADAR_AXIS_BANDS, roa: { good: 5, bad: 5 } };
    expect(fundIndicators(p, r, flat).rows.find((x) => x.key === 'roa')!.higherIsBetter).toBe(false);
  });

  it('自己資本が残らない年は、符号が裏返る指標を出さず、そう言う', () => {
    const { shown, statements } = run({ ...SIMPLE, own: 100, salesReduced1: 100, salesReduced2: 1100, salesReduced3: 1800 });
    expect(statements.map((f) => f.equity > 0)).toEqual([false, false, true]);
    expect(raw(shown, 'roe').map((v) => v === null)).toEqual([true, true, false]);
    expect(raw(shown, 'fixedLongTermFit').map((v) => v === null)).toEqual([true, true, false]);
    expect(raw(shown, 'equityRatio')[0]).toBeLessThan(0);
    expect(shown.notes).toContain('1年目・2年目は、負債が資産より多いか同じです (自己資本が残りません)。自己資本利益率と固定長期適合率は出しません。');
    // 自己資本がちょうど 0 の年も出さない。
    const zero = run({ ...SIMPLE, own: 0, salesReduced1: 720 });
    expect(zero.statements[0]!.equity).toBe(0);
    expect(raw(zero.shown, 'fixedLongTermFit')[0]).toBeNull();
    expect(zero.shown.notes.join()).toContain('1年目は、負債が資産より多いか同じです');
  });

  it('前提を 3 つ言い、合わない欄が在れば名指しする', () => {
    const plain = run(SIMPLE).shown.notes;
    expect(plain).toEqual([
      '在庫と、仕入れの後払いは計画に無いので、0 として数えています (棚卸資産回転率は出ません)。',
      '3 年目の「1 年以内に返すお金」は、3 年目の返済と同じ額と見ています。',
      '売上の代金が売れた月に入る計画では、売上債権回転率は出ません。',
    ]);
    expect(run({ ...SIMPLE, depreciation: 200 }).shown.notes).toEqual([...plain]);
    expect(run({ ...SIMPLE, depreciation: 201 }).shown.notes).toEqual([...plain, '減価償却の 3 年分が、投資の額より大きくなっています。どちらかの欄を確かめてください。']);
    expect(run({ ...SIMPLE, loan: 300 }).shown.notes).toEqual([...plain]);
    expect(run({ ...SIMPLE, loan: 299 }).shown.notes).toEqual([...plain, '返済の 3 年分が、借入の額より大きくなっています。どちらかの欄を確かめてください。']);
  });

  it('何も出せない計画では、点数の平均も出さない', () => {
    const empty = Object.fromEntries(Object.entries(SIMPLE).map(([k, v]) => [k, typeof v === 'number' ? 0 : v]));
    expect(run(empty).shown.averages).toEqual([0, 0, 0].map(() => ({ score: null, count: 0 })));
  });
});
