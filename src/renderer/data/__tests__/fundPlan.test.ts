/**
 * 3 年の資金計画の計算 (2026-12-30)。
 *
 * 期待値の表は、画面の計算とは別に組んだ計算 (月を 1 つずつ進める Python) が出した数。式を写した期待値は、
 * 式が誤っていても一致するので使わない。
 */
import { describe, expect, it } from 'vitest';
import {
  FUND_PLAN_CHOICES,
  FUND_PLAN_EXAMPLE,
  FUND_PLAN_NUMBER_KEYS,
  computeFundPlan,
  fundPlanAdvice,
  fundPlanForm,
  fundPlanOf,
  goalYearOf,
  manText,
  roundingGap,
  planMonthLabel,
  GAP_DUST,
  shortOf,
  shortText,
  type FundPlan,
  type FundPlanRates,
} from '../fundPlan';
import { AS_PLANNED, CORPORATE_INTERIM_LINE, FUND_PLAN_NOTES, FUND_PLAN_SCENARIOS, buildFundPlanSnapshot, type FundPlanScenario } from '../../../shared/fundPlanGuide';
import { DEFAULT_SCHEDULE_PARAMS } from '../../../shared/taxConsumptionSchedule';
import { rereadModule } from '../../../shared/__tests__/rereadModule';

const RATES: FundPlanRates = {
  standard: 0.1, reduced: 0.08, schedule: DEFAULT_SCHEDULE_PARAMS, corporateInterimLine: 200_000, exemptionLine: 10_000_000, simplifiedLine: 50_000_000,
};
const planOf = (over: Partial<FundPlan> = {}): FundPlan => ({ ...FUND_PLAN_EXAMPLE, ...over }) as FundPlan;
const run = (over: Partial<FundPlan> = {}, s: FundPlanScenario = AS_PLANNED, rates = RATES) => computeFundPlan(planOf(over), rates, s);

/** `cash` は 1・8・12・14・15・20・24・26・32・36 か月目の月末。`years` は 消費税・営業利益・引いた赤字・法人の税金・税引き後。 */
const ORACLE: readonly {
  name: string; over: Partial<FundPlan>; scenario: FundPlanScenario; cash: number[]; lowest: number[]; short: number; after: number; years: number[][];
}[] = [
  {
    name: 'plan', over: {}, scenario: AS_PLANNED,
    cash: [386.253472, 353.222222, 384.0, 371.597222, 400.902462, 420.676768, 477.121212, 422.745791, 466.252525, 553.141414],
    lowest: [7, 351.170139], short: 0, after: 52.558923,
    years: [[-32.121212, -140.606061, 0, 0, -156.606061], [65.319865, 9.680135, 0, 0, -4.319865], [85.218855, 99.781145, 88.781145, 0.0, 88.781145]],
  },
  {
    name: 'mixed', over: {}, scenario: { salesPct: 80, lagMonths: 1, delayMonths: 3 },
    cash: [333.666667, 21.902778, -39.319444, -100.430556, -66.94697, -179.099747, -236.32197, -319.367424, -412.381313, -448.492424],
    lowest: [36, -448.492424], short: 27, after: 57.465488,
    years: [[-61.330808, -447.771465, 0, 0, -463.771465], [40.767677, -251.767677, 0, 0, -265.767677], [57.465488, -192.590488, 0, 0, -203.590488]],
  },
  {
    name: 'delay12', over: {}, scenario: { salesPct: 100, lagMonths: 3, delayMonths: 12 },
    cash: [333.666667, -130.666667, -396.0, -627.847222, -645.59375, -813.319444, -906.875, -1002.489899, -1121.531566, -1155.753788],
    lowest: [36, -1155.753788], short: 30, after: 62.592593,
    years: [[-100.0, -852.727273, 0, 0, -868.727273], [37.878788, -287.878788, 0, 0, -301.878788], [62.592593, -137.592593, 0, 0, -148.592593]],
  },
  {
    name: 'exemptFirst', over: { tax1: 'exempt', tax2: 'exempt', costRate: 'standard' }, scenario: AS_PLANNED,
    cash: [386.253472, 353.222222, 384.0, 371.597222, 368.78125, 388.555556, 445.0, 455.944444, 532.111111, 619.0],
    lowest: [7, 351.170139], short: 0, after: 76.883838,
    years: [[0, -110.0, 0, 0, -126.0], [0, 65.0, 51.0, 0.0, 51.0], [72.845118, 102.154882, 75.0, 4.038721, 87.116162]],
  },
  {
    name: 'simplified', over: { tax2: 'simplified', tax3: 'simplified', deemed: '80' }, scenario: AS_PLANNED,
    cash: [386.253472, 353.222222, 384.0, 371.597222, 400.902462, 420.676768, 477.121212, 460.186869, 536.353535, 623.242424],
    lowest: [7, 351.170139], short: 0, after: 38.487374,
    years: [[-32.121212, -140.606061, 0, 0, -156.606061], [27.878788, 47.121212, 33.121212, 0.0, 33.121212], [34.478114, 150.521886, 123.484848, 4.009259, 135.512626]],
  },
  {
    name: 'big', over: { own: 9000, growth: 'flat', salesReduced1: 20000, salesReduced2: 60000, salesReduced3: 90000, salesStandard1: 30000, salesStandard2: 40000, salesStandard3: 100000, labor1: 9000, labor2: 20000, labor3: 30000, other1: 5000, other2: 9000, other3: 12000 }, scenario: AS_PLANNED,
    cash: [10440.333333, 21222.666667, 27384.0, 26998.292929, 29988.792929, 41757.939394, 53123.643098, 57994.10101, 92451.588384, 118413.746633],
    lowest: [0, 8900], short: 0, after: 20248.284512,
    years: [[2385.185185, 15942.087542, 0, 3981.521886, 11944.565657], [4670.03367, 31229.96633, 0, 7803.991582, 23411.974747], [9740.740741, 71659.259259, 0, 17912.064815, 53736.194444]],
  },
  {
    name: 'fall', over: { tax2: 'simplified', tax3: 'exempt', salesReduced1: 1200, salesReduced2: 100, salesReduced3: 0, salesStandard1: 300, salesStandard2: 600, salesStandard3: 50 }, scenario: AS_PLANNED,
    cash: [434.777778, 577.111111, 579.0, 469.890152, 442.241477, 195.901515, 5.477273, -207.462963, -783.758418, -1177.803872],
    lowest: [36, -1177.803872], short: 12, after: 0.0,
    years: [[-22.727273, 45.0, 0, 7.25, 21.75], [24.781145, -599.781145, 0, 0, -613.781145], [0, -1147.5, 0, 0, -1158.5]],
  },
];
const AT = [1, 8, 12, 14, 15, 20, 24, 26, 32, 36];

describe('別に組んだ計算と一致する', () => {
  for (const o of ORACLE) {
    it(`${o.name}: 月末の現金・いちばん少ない月・税金`, () => {
      const r = run(o.over, o.scenario);
      AT.forEach((t, i) => expect(r.months[t - 1]!.balance, `${t} か月目`).toBeCloseTo(o.cash[i]!, 4));
      expect(r.lowest.t).toBe(o.lowest[0]);
      expect(r.lowest.balance).toBeCloseTo(o.lowest[1]!, 4);
      expect(r.shortMonths).toBe(o.short);
      expect(r.taxAfter).toBeCloseTo(o.after, 4);
      r.years.forEach((y, k) => {
        [y.vat, y.operating, y.lossUsed, y.corp, y.afterTax].forEach((v, i) => expect(v, `${k + 1} 年目 ${i}`).toBeCloseTo(o.years[k]![i]!, 4));
      });
    });
  }

  it('年の表と月の表は同じ数から出る', () => {
    for (const o of ORACLE) {
      const r = run(o.over, o.scenario);
      r.years.forEach((y, k) => {
        const rows = r.months.slice(k * 12, k * 12 + 12);
        const total = (f: (m: (typeof rows)[number]) => number) => rows.reduce((a, m) => a + f(m), 0);
        expect(total((m) => m.sales)).toBeCloseTo(y.sales, 6);
        expect(total((m) => m.cost)).toBeCloseTo(y.cost, 6);
        expect(total((m) => m.labor)).toBeCloseTo(y.labor, 6);
        expect(total((m) => m.other)).toBeCloseTo(y.other, 6);
        expect(total((m) => m.interest)).toBeCloseTo(y.interest, 6);
        expect(total((m) => m.repay)).toBeCloseTo(y.repay, 6);
        expect(y.cash).toBe(rows[11]!.balance);
        expect(y.beforeTax).toBeCloseTo(y.operating - y.interest, 9);
      });
      let cash = r.opening;
      for (const m of r.months) {
        cash += m.change;
        expect(m.change).toBeCloseTo(m.receipts - m.cost - m.labor - m.other - m.interest - m.repay + m.vat + m.corp, 9);
        expect(m.balance).toBeCloseTo(cash, 9);
      }
    }
  });
});

describe('売上を月へ分ける', () => {
  it('増える形は、毎月同じ額ずつ増え、年の合計は入れた額のまま', () => {
    const r = run({ salesReduced1: 1200, salesReduced2: 2640, salesReduced3: 2640, salesStandard1: 0, salesStandard2: 0, salesStandard3: 0 });
    const s = r.months.map((m) => m.sales);
    expect(s[0]).toBeCloseTo(45, 9); // 100 − 5.5 × 10
    expect(s[11]).toBeCloseTo(155, 9);
    expect(s[12]).toBeCloseTo(165, 9);
    expect(s[24]).toBeCloseTo(220, 9); // 3 年目は 2 年目と同じ額なので増えない
    expect(s[35]).toBeCloseTo(220, 9);
    expect(r.years.map((y) => Math.round(y.sales))).toEqual([1200, 2640, 2640]);
  });

  it('増え方・減り方が急でも、どの月もマイナスにならない', () => {
    for (const [a, b, c] of [[12, 12000, 12], [12000, 12, 12000], [0, 1200, 0]] as const) {
      const r = run({ salesReduced1: a, salesReduced2: b, salesReduced3: c, salesStandard1: 0, salesStandard2: 0, salesStandard3: 0 });
      for (const m of r.months) expect(m.sales).toBeGreaterThanOrEqual(-1e-9);
      expect(r.years.map((y) => Math.round(y.sales))).toEqual([a, b, c]);
    }
  });

  it('同じ額の形は、12 で割った額', () => {
    const r = run({ growth: 'flat', salesReduced1: 1200, salesStandard1: 0 });
    expect(r.months.slice(0, 12).every((m) => m.sales === 100)).toBe(true);
  });

  it('開業が遅れた月は売上が 0 で、人件費と経費は 1 か月目から出る', () => {
    const r = run({}, { salesPct: 100, lagMonths: 0, delayMonths: 2 });
    expect(r.months.slice(0, 3).map((m) => m.sales > 0)).toEqual([false, false, true]);
    expect(r.months[2]!.sales).toBe(run().months[0]!.sales);
    expect(r.months[0]!.labor).toBe(40);
  });

  it('入金が遅れると、代金だけが後の月へずれる (仕入れは売れた月)', () => {
    const r = run({}, { salesPct: 100, lagMonths: 2, delayMonths: 0 });
    expect(r.months.slice(0, 2).map((m) => m.receipts)).toEqual([0, 0]);
    expect(r.months[2]!.receipts).toBe(r.months[0]!.sales);
    expect(r.months[0]!.cost).toBeCloseTo(r.months[0]!.sales * 0.35, 9);
  });
});

describe('税金の納付の月', () => {
  const vat = (r: ReturnType<typeof run>) => r.months.filter((m) => Math.abs(m.vat) > 1e-9).map((m) => [m.t, Math.sign(m.vat)]);
  const corp = (r: ReturnType<typeof run>) => r.months.filter((m) => Math.abs(m.corp) > 1e-9).map((m) => [m.t, Math.sign(m.corp)]);

  it('戻る消費税は 15 か月目・納める消費税は 26 か月目・途中の納付は 32 か月目', () => {
    expect(vat(run())).toEqual([[15, 1], [26, -1], [32, -1]]);
  });

  it('途中の納付の回数は、前の年の国の分で決まる (境目は設定の値)', () => {
    const flat = { growth: 'flat', costPct: 0, investTaxed: 0, other1: 0, other2: 0, other3: 0, salesReduced1: 0, salesReduced2: 0, salesReduced3: 0, salesStandard2: 0, salesStandard3: 0 };
    // 1 年目の消費税 = 売上 ÷ 11。国の分 (78%) が 48 / 400 / 4,800 万円を超えるかで 0 / 1 / 3 / 11 回。
    const months = (vatOfYear1: number) => vat(run({ ...flat, salesStandard1: vatOfYear1 * 11 })).filter(([, sign]) => sign === -1).map(([t]) => t);
    expect(months(61)).toEqual([14]);
    expect(months(62)).toEqual([14, 20]);
    expect(months(513)).toEqual([14, 17, 20, 23]);
    expect(months(6200)).toEqual([14, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    // 売上が無くなった 2 年目は、途中で納めた分が 27 か月目に戻る。
    expect(vat(run({ ...flat, salesStandard1: 62 * 11 })).at(-1)).toEqual([27, 1]);
    const strict = { ...RATES, schedule: { ...DEFAULT_SCHEDULE_PARAMS, interimTier1: 1_000_000 } };
    expect(vat(run({ ...flat, salesStandard1: 62 * 11 }, AS_PLANNED, strict)).map(([t]) => t)).toEqual([14]);
  });

  it('途中の納付の合計は、回数によらず前の年の額の割合どおり', () => {
    const flat = { growth: 'flat', costPct: 0, investTaxed: 0, other1: 0, other2: 0, other3: 0, salesReduced1: 0, salesReduced2: 0, salesReduced3: 0, salesStandard3: 0 };
    const r = run({ ...flat, salesStandard1: 513 * 11, salesStandard2: 513 * 11 });
    expect(r.months[16]!.vat).toBeCloseTo(-513 / 4, 6);
    expect(r.months[25]!.vat).toBeCloseTo(-513 / 4, 6);
  });

  it('法人の税金は決算の 2 か月後。途中の納付は、前の年の額が境目を超えたときだけ', () => {
    const base = { growth: 'flat', corpTaxPct: 10, tax1: 'exempt', tax2: 'exempt', tax3: 'exempt', costPct: 0, depreciation: 0, interest1: 0, interest2: 0, interest3: 0, labor1: 0, labor2: 0, labor3: 0, other1: 0, other2: 0, other3: 0, salesReduced1: 0, salesReduced2: 0, salesReduced3: 0, salesStandard2: 0, salesStandard3: 0 };
    expect(corp(run({ ...base, salesStandard1: 200 }))).toEqual([[14, -1]]);
    expect(corp(run({ ...base, salesStandard1: 201 }))).toEqual([[14, -1], [20, -1], [27, 1]]);
    expect(run({ ...base, salesStandard1: 201 }).months[19]!.corp).toBeCloseTo(-10.05, 9);
    expect(corp(run({ ...base, salesStandard1: 201 }, AS_PLANNED, { ...RATES, corporateInterimLine: 300_000 }))).toEqual([[14, -1]]);
  });

  it('境目ちょうどは途中の納付なし・3 年目の後の分は、37 か月目から先を数える', () => {
    const base = { growth: 'flat', corpTaxPct: 10, tax1: 'exempt', tax2: 'exempt', tax3: 'exempt', costPct: 0, depreciation: 0, interest1: 0, interest2: 0, interest3: 0, labor1: 0, labor2: 0, labor3: 0, other1: 0, other2: 0, other3: 0, salesReduced1: 0, salesReduced2: 0, salesReduced3: 0, salesStandard2: 0, salesStandard3: 0 };
    expect(run({ ...base, salesStandard1: 120 }).years[0]!.corp).toBe(12);
    expect(corp(run({ ...base, salesStandard1: 120 }, AS_PLANNED, { ...RATES, corporateInterimLine: 120_000 }))).toEqual([[14, -1]]);
    const flat = { growth: 'flat', costPct: 0, corpTaxPct: 0, investTaxed: 0, other1: 0, other2: 0, other3: 0, salesReduced1: 0, salesReduced2: 0, salesReduced3: 0 };
    const y = 6200 * 11;
    expect(run({ ...flat, salesStandard1: y, salesStandard2: y, salesStandard3: y }).taxAfter).toBeCloseTo((6200 / 12) * 2, 6);
  });

  it('お金が 1 つも動かなければ、いちばん少ないのは開業のとき・足りない月は無い', () => {
    const r = computeFundPlan(fundPlanOf(fundPlanForm(null)), RATES);
    expect([r.lowest, r.shortMonths, r.firstShort]).toEqual([{ t: 0, balance: 0 }, 0, 0]);
    expect(run({ investUntaxed: 50 }).opening).toBe(350);
  });

  it('赤字は次の年から引き、引き切れない分はその次の年へ送る', () => {
    const r = run({ labor1: 1000, labor2: 400, labor3: 600 });
    expect(r.years[0]!.corp).toBe(0);
    expect(r.years[1]!.lossUsed).toBeCloseTo(r.years[1]!.beforeTax, 9);
    expect(r.years[2]!.lossUsed).toBeCloseTo(Math.min(r.years[2]!.beforeTax, -r.years[0]!.beforeTax - r.years[1]!.beforeTax), 9);
    const two = run({ labor1: 900, labor2: 900, labor3: 300 });
    expect(two.years[2]!.lossUsed).toBeCloseTo(Math.min(two.years[2]!.beforeTax, -two.years[0]!.beforeTax - two.years[1]!.beforeTax), 9);
  });

  it('消費税率は設定の値で動く', () => {
    const r = run({}, AS_PLANNED, { ...RATES, standard: 0.12, reduced: 0.05 });
    expect(r.years[0]!.vatOut).toBeCloseTo(600 - 600 / 1.05 + 600 - 600 / 1.12, 9);
    expect(r.years[0]!.vatIn).toBeCloseTo(420 - 420 / 1.05 + 1100 - 1100 / 1.12, 9);
    expect(run({ costRate: 'standard' }).years[1]!.vatIn).toBeCloseTo((1700 * 0.35 + 330) / 11, 9);
  });
});

describe('入力欄と保存', () => {
  it('何も無ければ空欄から開く (例の数字を利用者の計画に見せない)', () => {
    const f = fundPlanForm(null);
    for (const k of FUND_PLAN_NUMBER_KEYS) expect(f[k]).toBe('');
    expect([f.growth, f.costRate, f.deemed, f.tax1, f.tax2, f.tax3, f.start]).toEqual(['up', 'reduced', '60', 'standard', 'standard', 'standard', '']);
    // 目標 (年・種類・額) の 3 つを足した。年の既定は 3 年目。
    expect([f.goalYear, f.goalKind, f.goal]).toEqual(['3', 'cash', '']);
    // もう 1 つの目標の額 (2027-01-01)。
    expect(f.goalOther).toBe('');
    expect(Object.keys(f)).toHaveLength(25 + 7 + 3 + 1);
  });

  it('3 年後の目標: 額は 0 より大きいときだけ欄に出し、読めない額・マイナスは 0 として保存する', () => {
    expect(fundPlanForm(planOf({ goal: 800, goalKind: 'profit' }))).toMatchObject({ goal: '800', goalKind: 'profit' });
    expect(fundPlanForm(planOf({ goal: 0.5 })).goal).toBe('0.5');
    for (const goal of [0, -3, Number.NaN, undefined, '800', null]) expect(fundPlanForm({ ...planOf(), goal } as unknown as FundPlan).goal).toBe('');
    // 前の版の記録 (目標の欄が無い) も開ける。
    const { goal: _goal, goalKind: _kind, goalYear: _year, ...old } = planOf();
    expect(fundPlanForm(old as unknown as FundPlan)).toMatchObject({ goal: '', goalKind: 'cash', goalYear: '3' });
    const of = (goal: string, goalKind = 'cash') => fundPlanOf({ ...fundPlanForm(null), goal, goalKind });
    expect([of('1,200').goal, of('').goal, of('abc').goal, of('-5').goal]).toEqual([1200, 0, 0, 0]);
    expect([of('1', 'profit').goalKind, of('1', 'x').goalKind]).toEqual(['profit', 'cash']);
  });

  it('もう 1 つの目標の額: 目標の額と同じ規則で、欄に出し、保存する (前の版の記録は空欄)', () => {
    expect(fundPlanForm(planOf({ goal: 800, goalOther: 300 }))).toMatchObject({ goal: '800', goalOther: '300' });
    for (const goalOther of [0, -3, Number.NaN, undefined, '800', null]) expect(fundPlanForm({ ...planOf(), goalOther } as unknown as FundPlan).goalOther).toBe('');
    const of = (goalOther: string) => fundPlanOf({ ...fundPlanForm(null), goalOther });
    expect([of('1,200').goalOther, of('').goalOther, of('abc').goalOther, of('-5').goalOther]).toEqual([1200, 0, 0, 0]);
    expect(of('1,200').goal).toBe(0);
  });

  it('目標にする年: 1〜3 年目から選ぶ (既定は 3 年目)。知らない値・前の版の記録は 3 年目', () => {
    expect(Object.entries(FUND_PLAN_CHOICES.goalYear)).toEqual([['1', '1年目'], ['2', '2年目'], ['3', '3年目']]);
    for (const y of ['1', '2', '3']) {
      expect(fundPlanForm(planOf({ goalYear: y })).goalYear).toBe(y);
      expect(fundPlanOf({ ...fundPlanForm(null), goalYear: y }).goalYear).toBe(y);
    }
    for (const bad of ['', '0', '4', 'x', '__proto__', 1, null, undefined]) expect(fundPlanForm({ ...planOf(), goalYear: bad } as unknown as FundPlan).goalYear).toBe('3');
    expect(fundPlanOf({ ...fundPlanForm(null), goalYear: '9' }).goalYear).toBe('3');
    expect([goalYearOf({ goalYear: '1' }), goalYearOf({ goalYear: '2' }), goalYearOf({ goalYear: '3' })]).toEqual([1, 2, 3]);
    for (const bad of ['', '0', '4', '1 ', '01', 'x', 2, undefined]) expect(goalYearOf({ goalYear: bad } as unknown as Pick<FundPlan, 'goalYear'>)).toBe(3);
  });

  it('保存 → 欄 → 保存で変わらない', () => {
    const p = planOf({ start: '2027-04', growth: 'flat', costRate: 'standard', deemed: '40', tax1: 'exempt', tax2: 'simplified', tax3: 'standard', own: 12.5 });
    expect(fundPlanOf(fundPlanForm(p))).toEqual(p);
  });

  it('空欄は 0・全角とカンマは読む・読めない年月と知らない選択は既定へ', () => {
    const p = fundPlanOf({ ...fundPlanForm(null), own: '１,２００', loan: '', start: '2027-13', growth: 'x', tax1: '__proto__' });
    expect([p.own, p.loan, p.start, p.growth, p.tax1]).toEqual([1200, 0, '', 'up', 'standard']);
  });

  it('壊れた保存値でも欄は開き、計算は数を返す', () => {
    const bad = { own: '500', loan: null, tax1: 3, deemed: 60, start: 20270401, labor1: Number.NaN } as unknown as FundPlan;
    const f = fundPlanForm(bad);
    expect([f.own, f.loan, f.labor1, f.tax1, f.deemed, f.start]).toEqual(['', '', '', 'standard', '60', '']);
    const r = computeFundPlan(bad, RATES);
    expect(r.months.every((m) => Number.isFinite(m.balance))).toBe(true);
    expect(run({ own: -100, loan: 0, investTaxed: 0 }).opening).toBe(0);
  });

  it('例は、選ぶ欄の値が並びに在り、鍵がそろっている', () => {
    expect(fundPlanOf(fundPlanForm(FUND_PLAN_EXAMPLE))).toEqual(FUND_PLAN_EXAMPLE);
    expect(run().shortMonths).toBe(0);
  });
});

describe('呼び方', () => {
  it('万円の額 (四捨五入・△・0 に符号を付けない)', () => {
    expect([1234.5, -1234.4, -0.4, 0, 12345678].map(manText)).toEqual(['1,235', '△1,234', '0', '0', '12,345,678']);
  });

  it('月の呼び方 (年月を決めていれば年をまたいで数える)', () => {
    expect([planMonthLabel('', 0), planMonthLabel('', 5), planMonthLabel('2027-04', 1), planMonthLabel('2027-04', 9), planMonthLabel('2027-04', 10), planMonthLabel('2027-04', 36), planMonthLabel('2027-01', 12), planMonthLabel('2027-04', 10, true), planMonthLabel('', 10, true)]).toEqual([
      '開業のとき', '5か月目', '2027/4', '2027/12', '2028/1', '2030/3', '2027/12', '2028年1月', '10か月目',
    ]);
  });
});

describe('気をつける所', () => {
  const advice = (over: Partial<FundPlan> = {}, s: FundPlanScenario = AS_PLANNED) => fundPlanAdvice(planOf(over), run(over, s), RATES);
  const text = (over: Partial<FundPlan>, key: string, s?: FundPlanScenario) => advice(over, s).find((a) => a.key === key)?.text;

  it('例: 戻る消費税と、まだ納めていない税金を言う', () => {
    expect(advice()).toEqual([
      // 3 年目の終わりの現金は 553 万円 (553.3)・税金は 53 万円 (52.56)・引いた後は 501 万円 (500.74): 丸めで引き算が合わないので断る。
      { key: 'taxAfter', bad: false, text: '3 年目の終わりの現金には、まだ納めていない税金 53万円が入っています。引いた後は 501万円です (それぞれの数を万円に丸めているので、引き算とは 1 万円ずれます)。' },
      { key: 'refund', bad: false, text: '1 年目の消費税は 約 32万円戻る計算です。消費税を納める事業者になる届出 (インボイスの登録など) をしていないと戻りません。' },
    ]);
  });

  it('足りない月: 最初の月・回数・要る額を言い、赤で出す', () => {
    const s = { salesPct: 80, lagMonths: 1, delayMonths: 3 };
    const row = advice({ start: '2027-04' }, s)[0]!;
    expect([row.key, row.bad]).toEqual(['short', true]);
    expect(row.text).toBe('2028年1月に現金が足りなくなります (足りない月は 27 回)。いちばん少ない2030年3月まで持たせるには、あと 449万円要ります。');
    expect(run({}, s).firstShort).toBe(10);
    expect(text({}, 'thin', s)).toBeUndefined();
  });

  it('投資が資金より多い', () => {
    expect(text({ investTaxed: 1300 }, 'opening')).toBe('投資が資金より 100万円多く、開業のときに足りません。');
    expect(text({ investTaxed: 1200 }, 'opening')).toBeUndefined();
    const bad = (over: Partial<FundPlan>, key: string) => advice(over).find((a) => a.key === key)?.bad;
    expect([bad({ investTaxed: 1300 }, 'opening'), bad({ own: 300 }, 'thin'), bad({ tax1: 'exempt' }, 'noRefund'), bad({ repay1: 9999 }, 'repay'), bad({ repay2: 0, repay3: 0 }, 'noRepay')]).toEqual([true, false, false, true, false]);
  });

  it('余裕が人件費と経費の 3 か月分より少ない', () => {
    expect(text({ own: 300 }, 'thin')).toBe('いちばん少ない7か月目の現金は、1 年目の人件費と経費の約 2.3 か月分です。思わぬ支払いや入金の遅れで足りなくなることがあります。');
    // 月 (480 + 300 + 16) ÷ 12 = 66.33 → 3 か月分は 199。
    const at = (own: number) => run({ own }).lowest.balance;
    expect(at(347.9)).toBeGreaterThan(199);
    expect(text({ own: 347.9 }, 'thin')).toBeUndefined();
    expect(at(347.8)).toBeLessThan(199);
    expect(text({ own: 347.8 }, 'thin')).toBeDefined();
    // 開業のときがちょうど 0 円で、後は増える計画でも言う。
    expect(text({ own: 100, growth: 'flat', salesReduced1: 9000 }, 'thin')).toContain('いちばん少ない開業のときの現金は、1 年目の人件費と経費の約 0.0 か月分です。');
    expect(text({ labor1: 0, other1: 0, interest1: 0, own: 0, loan: 0, investTaxed: 0, investUntaxed: 0 }, 'thin')).toBeUndefined();
  });

  it('3 年目の免税・簡易課税は、1 年目の売上 (税抜き・免税の年は税込み) で断る', () => {
    const y1 = (reduced: number, tax1: string, tax3: string) => ({ salesReduced1: reduced, salesStandard1: 0, tax1, tax3 });
    expect(text(y1(1081, 'standard', 'exempt'), 'exempt3')).toBe('1 年目の売上が 1,000万円を超えるので、3 年目は免税になりません。3 年目を「本則課税」か「簡易課税」にしてください。');
    expect(text(y1(1080, 'standard', 'exempt'), 'exempt3')).toBeUndefined();
    expect(text(y1(1001, 'exempt', 'exempt'), 'exempt3')).toBeDefined();
    expect(text(y1(1081, 'standard', 'standard'), 'exempt3')).toBeUndefined();
    expect(text(y1(5401, 'standard', 'simplified'), 'simplified3')).toBe('1 年目の売上が 5,000万円を超えるので、3 年目は簡易課税を使えません。3 年目を「本則課税」にしてください。');
    expect(text(y1(5400, 'standard', 'simplified'), 'simplified3')).toBeUndefined();
    expect(text(y1(5401, 'standard', 'standard'), 'simplified3')).toBeUndefined();
    expect(advice(y1(5401, 'standard', 'simplified')).find((a) => a.key === 'simplified3')!.bad).toBe(true);
    expect(advice(y1(1081, 'standard', 'exempt')).find((a) => a.key === 'exempt3')!.bad).toBe(true);
  });

  it('1 年目が免税・簡易課税なら、設備の消費税が戻らないと言う', () => {
    expect(text({ tax1: 'exempt' }, 'noRefund')).toBe('1 年目が免税だと、設備で払った消費税 約 73万円は戻りません。');
    expect(text({ tax1: 'simplified' }, 'noRefund')).toBe('1 年目が簡易課税だと、設備で払った消費税 約 73万円は戻りません。');
    expect(text({}, 'noRefund')).toBeUndefined();
    expect(text({ tax1: 'exempt' }, 'refund')).toBeUndefined();
    expect(text({ tax1: 'exempt', investTaxed: 11 }, 'noRefund')).toBeDefined();
    expect(text({ tax1: 'exempt', investTaxed: 10 }, 'noRefund')).toBeUndefined();
  });

  it('返済: 借りた額より多い・入っていない', () => {
    expect(text({ repay1: 100, repay2: 300, repay3: 301 }, 'repay')).toBe('3 年で返す額 701万円が、借りる額 700万円より多くなっています。');
    expect(text({ repay1: 100, repay2: 300, repay3: 300 }, 'repay')).toBeUndefined();
    expect(text({ repay2: 0, repay3: 0 }, 'noRepay')).toBe('借入の返済が入っていません。返し始める年に、元金の返済を入れてください。');
    expect(text({ loan: 0, repay2: 0, repay3: 0 }, 'noRepay')).toBeUndefined();
    expect(text({}, 'noRepay')).toBeUndefined();
  });

  it('まだ納めていない税金の文: 丸めた数の引き算が合うときは、断らない', () => {
    // 同じ計画で、税金だけをちょうど 53 万円に置く: 553 − 53 = 500 (500.3) で合う。
    const r = run({});
    expect(Math.round(r.years[2]!.cash)).toBe(553);
    expect(fundPlanAdvice(planOf(), { ...r, taxAfter: 53 }, RATES).find((a) => a.key === 'taxAfter')?.text).toBe(
      '3 年目の終わりの現金には、まだ納めていない税金 53万円が入っています。引いた後は 500万円です。',
    );
  });

  it('roundingGap: 丸めた 2 つの数の引き算が、丸めた差と合わないときだけ断る', () => {
    const NOTE = ' (それぞれの数を万円に丸めているので、引き算とは 1 万円ずれます)';
    expect(roundingGap(553.3, 52.56)).toBe(NOTE); // 553 − 53 = 500 ≠ 501
    expect(roundingGap(477.1, 65.32)).toBe(''); // 477 − 65 = 412 = 412
    expect(roundingGap(10.4, 0.4)).toBe(''); // 10 − 0 = 10
    expect(roundingGap(10.6, 0.4)).toBe(NOTE); // 11 − 0 = 11 ≠ 10 (10.2)
    expect(roundingGap(-10.4, 5.4)).toBe(NOTE); // △10 − 5 = △15 ≠ △16 (△15.8)
    expect(roundingGap(100, 30)).toBe('');
  });

  it('★ まだ納めていない税金が、万円に丸めて 0 (5,000 円未満) なら言わない (「0万円が入っています」とは言わない)', () => {
    const r = run({});
    const said = (taxAfter: number): string | undefined => fundPlanAdvice(planOf(), { ...r, taxAfter }, RATES).find((a) => a.key === 'taxAfter')?.text;
    expect([said(0), said(0.4), said(0.49)]).toEqual([undefined, undefined, undefined]);
    expect(said(0.5)).toContain('まだ納めていない税金 1万円が入っています。');
  });

  it('shortOf: 目標に足りない額は、丸めずに比べる。計算の端数 (0.01 円以下) は、足りないと数えない', () => {
    expect(GAP_DUST).toBe(1e-6);
    expect([shortOf(300, 211), shortOf(300, 300), shortOf(300, 400)]).toEqual([89, 0, 0]);
    // 万円に丸めて 0 の差も、足りない (丸めてから比べると、目標 1,534.5 に 1,534.06 で「届いた」と言う)。
    expect(shortOf(1534.5, 1534.06)).toBeCloseTo(0.44, 10);
    // 端数の境目: ちょうど 0.01 円は数えない・それより大きければ数える。
    expect([shortOf(GAP_DUST, 0), shortOf(1e-9, 0), shortOf(2e-6, 0)]).toEqual([0, 0, 2e-6]);
  });

  it('shortText: 足りない額を言う。万円に丸めて 0 の額は「1 万円未満」', () => {
    expect([shortText(0.44), shortText(0.49), shortText(0.5), shortText(89), shortText(1234.4)]).toEqual(['1 万円未満', '1 万円未満', '1 万円', '89 万円', '1,234 万円']);
  });

  it('納める税金が無ければ taxAfter は言わない', () => {
    expect(text({ tax2: 'exempt', tax3: 'exempt', corpTaxPct: 0 }, 'taxAfter')).toBeUndefined();
  });
});

describe('モジュールの直下の値', () => {
  it('並び・前提・選ぶ欄', async () => {
    const g = await rereadModule<typeof import('../../../shared/fundPlanGuide')>(import.meta.url, '../../../shared/fundPlanGuide');
    expect(g.AS_PLANNED).toEqual({ salesPct: 100, lagMonths: 0, delayMonths: 0 });
    expect(g.CORPORATE_INTERIM_LINE).toBe(200_000);
    expect(g.FUND_PLAN_SCENARIOS.map((s) => [s.key, s.salesPct, s.lagMonths, s.delayMonths])).toEqual([
      ['plan', 100, 0, 0], ['sales90', 90, 0, 0], ['sales80', 80, 0, 0], ['sales70', 70, 0, 0],
      ['lag1', 100, 1, 0], ['delay3', 100, 0, 3], ['delay6', 100, 0, 6], ['mixed', 80, 1, 3],
    ]);
    expect(new Set(FUND_PLAN_SCENARIOS.map((s) => s.label)).size).toBe(8);
    expect(buildFundPlanSnapshot()).toEqual({ scenarios: FUND_PLAN_SCENARIOS, notes: FUND_PLAN_NOTES });
    expect(CORPORATE_INTERIM_LINE).toBe(200_000);
    const m = await rereadModule<typeof import('../fundPlan')>(import.meta.url, '../fundPlan');
    expect(m.FUND_PLAN_COLLECTION).toBe('fund-plan');
    expect([m.FUND_PLAN_YEARS, m.FUND_PLAN_MONTHS, m.MAX_DELAY_MONTHS, m.MAX_LAG_MONTHS]).toEqual([3, 36, 12, 3]);
    expect(m.FUND_PLAN_NUMBER_KEYS).toEqual([
      'own', 'loan', 'investUntaxed', 'investTaxed', 'depreciation', 'costPct', 'corpTaxPct',
      'salesReduced1', 'salesReduced2', 'salesReduced3', 'salesStandard1', 'salesStandard2', 'salesStandard3',
      'labor1', 'labor2', 'labor3', 'other1', 'other2', 'other3', 'interest1', 'interest2', 'interest3', 'repay1', 'repay2', 'repay3',
    ]);
    expect(m.FUND_PLAN_CHOICES).toEqual({
      growth: { up: '毎月すこしずつ増える', flat: '毎月おなじ' },
      costRate: { reduced: '食品 (軽減税率)', standard: '食品以外 (標準税率)' },
      deemed: { 40: '不動産 40%', 50: 'サービス 50%', 60: 'その他・飲食 60%', 70: '製造 70%', 80: '小売 80%', 90: '卸売 90%' },
      tax1: FUND_PLAN_CHOICES.tax3,
      tax2: FUND_PLAN_CHOICES.tax3,
      tax3: { standard: '本則課税', simplified: '簡易課税', exempt: '免税 (納めない)' },
      goalKind: { cash: 'その年の終わりの現金', profit: 'その年の利益 (税金を引いた後)' },
      goalYear: { 1: '1年目', 2: '2年目', 3: '3年目' },
    });
    expect([m.FUND_PLAN_EXAMPLE.goalKind, m.FUND_PLAN_EXAMPLE.goalYear, m.FUND_PLAN_EXAMPLE.goal, m.FUND_PLAN_EXAMPLE.goalOther]).toEqual(['cash', '3', 0, 0]);
    expect(m.goalYearOf({ goalYear: '2' })).toBe(2);
    expect(m.fundPlanForm(null)).toEqual(fundPlanForm(null));
    expect(m.fundPlanOf(m.fundPlanForm(m.FUND_PLAN_EXAMPLE))).toEqual(FUND_PLAN_EXAMPLE);
    expect(m.computeFundPlan(m.FUND_PLAN_EXAMPLE, RATES)).toEqual(run());
    const e = m.FUND_PLAN_EXAMPLE;
    expect([e.growth, e.costRate, e.deemed, e.tax1, e.tax2, e.tax3, e.start]).toEqual(['up', 'reduced', '60', 'standard', 'standard', 'standard', '']);
    const huge = { growth: 'flat', salesStandard1: 6200 * 11 * 2 };
    expect(m.computeFundPlan(planOf(huge), RATES).months.filter((x) => x.vat !== 0).map((x) => x.t)).toEqual([14, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 27, 32]);
    const big = ORACLE.find((o) => o.name === 'big')!;
    expect(m.computeFundPlan(planOf(big.over), RATES).months[31]!.balance).toBeCloseTo(big.cash[8]!, 4);
  });
});
