import { describe, expect, it } from 'vitest';
import {
  COMMUTE_PUBLIC_TRANSPORT_CAP,
  publicTransportCommute,
  carCommuteNonTaxableLimit,
  bonusWithholdingRatePctDep0,
  bonusWithholdingTax,
  calcMonthlySocialInsurance,
  estimateMonthlyWithholding,
  calcMonthlyNetSalary,
  calcBonusNet,
  calcEmployerCost,
  EMPLOYMENT_INSURANCE_RATE_EMPLOYER,
  WORKERS_ACCIDENT_RATE,
  WORKERS_ACCIDENT_INDUSTRIES,
  CHILD_CARE_CONTRIBUTION_RATE,
  ASBESTOS_LEVY_RATE,
  DEFAULT_EMPLOYER_ONLY_RATES,
  annualSocialInsuranceSplit,
} from '../payroll';
import {
  PENSION_RATE,
  HEALTH_RATE,
  CARE_RATE,
  CHILD_SUPPORT_RATE,
  EMPLOYMENT_INSURANCE_RATE,
  PENSION_BONUS_CAP_PER_PAYMENT,
  resolvePensionStandardMonthly,
  resolveHealthStandardMonthly,
  DEFAULT_SOCIAL_INSURANCE_RATES,
} from '../taxSocialInsurance';

describe('publicTransportCommute', () => {
  it('treats commute within the cap as fully non-taxable', () => {
    expect(publicTransportCommute(120_000)).toEqual({ nonTaxable: 120_000, taxable: 0 });
  });

  it('caps the non-taxable portion at 150,000 and taxes the excess', () => {
    expect(publicTransportCommute(180_000)).toEqual({ nonTaxable: COMMUTE_PUBLIC_TRANSPORT_CAP, taxable: 30_000 });
  });

  it('treats a negative input as zero', () => {
    expect(publicTransportCommute(-1)).toEqual({ nonTaxable: 0, taxable: 0 });
  });
});

describe('carCommuteNonTaxableLimit', () => {
  it('returns 0 below 2km and steps up by distance band', () => {
    expect(carCommuteNonTaxableLimit(1)).toBe(0);
    expect(carCommuteNonTaxableLimit(5)).toBe(4_200);
    expect(carCommuteNonTaxableLimit(12)).toBe(7_100);
    expect(carCommuteNonTaxableLimit(20)).toBe(12_900);
    expect(carCommuteNonTaxableLimit(30)).toBe(18_700);
    expect(carCommuteNonTaxableLimit(40)).toBe(24_400);
    expect(carCommuteNonTaxableLimit(50)).toBe(28_000);
    expect(carCommuteNonTaxableLimit(60)).toBe(31_600);
  });

  it('uses inclusive lower / exclusive upper band boundaries', () => {
    expect(carCommuteNonTaxableLimit(2)).toBe(4_200);
    expect(carCommuteNonTaxableLimit(10)).toBe(7_100);
    // 各境界 km は上側バンド (`<` は排他的)。`<` を `<=` にする mutant を殺す。
    expect(carCommuteNonTaxableLimit(15)).toBe(12_900);
    expect(carCommuteNonTaxableLimit(25)).toBe(18_700);
    expect(carCommuteNonTaxableLimit(35)).toBe(24_400);
    expect(carCommuteNonTaxableLimit(45)).toBe(28_000);
    expect(carCommuteNonTaxableLimit(55)).toBe(31_600);
  });
});

describe('bonusWithholdingRatePctDep0', () => {
  it('returns 0% below the first bracket', () => {
    expect(bonusWithholdingRatePctDep0(50_000)).toBe(0);
  });

  it('looks up the rate by the previous-month salary bracket', () => {
    expect(bonusWithholdingRatePctDep0(70_000)).toBe(2.042); // [68k,79k)
    expect(bonusWithholdingRatePctDep0(300_000)).toBe(8.168); // [300k,334k)
    expect(bonusWithholdingRatePctDep0(5_000_000)).toBe(45.945); // top bracket
  });
});

describe('bonusWithholdingTax', () => {
  it('taxes (bonus − social insurance) at the bracket rate, flooring to yen', () => {
    // prevMonth 300,000 → 8.168%; taxable 500,000 - 70,000 = 430,000 → floor(35,122.4) = 35,122
    const w = bonusWithholdingTax({ bonus: 500_000, socialInsurance: 70_000, prevMonthSalaryAfterSI: 300_000 });
    expect(w.taxableBonus).toBe(430_000);
    expect(w.ratePct).toBe(8.168);
    expect(w.tax).toBe(35_122);
  });

  it('is zero when the previous-month salary falls in the 0% bracket', () => {
    const w = bonusWithholdingTax({ bonus: 200_000, socialInsurance: 30_000, prevMonthSalaryAfterSI: 50_000 });
    expect(w.ratePct).toBe(0);
    expect(w.tax).toBe(0);
  });

  it('never goes negative when social insurance exceeds the bonus', () => {
    const w = bonusWithholdingTax({ bonus: 50_000, socialInsurance: 80_000, prevMonthSalaryAfterSI: 300_000 });
    expect(w.taxableBonus).toBe(0);
    expect(w.tax).toBe(0);
  });
});

describe('calcMonthlySocialInsurance (月次社会保険料, 本人負担)', () => {
  it('applies the grade-table standard remuneration with floor-to-yen', () => {
    // 報酬 300,000 → 厚年・健保とも標準報酬月額 300,000。
    const si = calcMonthlySocialInsurance(300_000);
    expect(si.pension).toBe(Math.floor(300_000 * PENSION_RATE)); // 27,450
    expect(si.health).toBe(Math.floor(300_000 * HEALTH_RATE)); // 15,000
    expect(si.employment).toBe(Math.floor(300_000 * EMPLOYMENT_INSURANCE_RATE)); // 1,800
    // 子ども・子育て支援金 (令和8年4月分から) は健康保険の標準報酬月額 × 0.115% = 345 円。
    expect(si.childSupport).toBe(Math.floor(300_000 * CHILD_SUPPORT_RATE));
    expect(si.childSupport).toBe(345);
    expect(si.total).toBe(si.pension + si.health + si.employment + si.childSupport);
    expect(si.total).toBe(44_295);
  });

  it('★ 料率は引数で上書きでき、5 つの率がそれぞれ効く (設定の数値パラメータ · 2026-12-20)', () => {
    const rates = { ...DEFAULT_SOCIAL_INSURANCE_RATES, pensionRate: 0.1, healthRate: 0.05, careRate: 0.01, employmentRate: 0.007, childSupportRate: 0.002 };
    const si = calcMonthlySocialInsurance(300_000, true, rates);
    expect(si.pension).toBe(30_000);
    expect(si.health).toBe(18_000);
    expect(si.employment).toBe(2_100);
    expect(si.childSupport).toBe(600);
    expect(si.total).toBe(50_700);
    // 介護保険の率は 40〜64 歳のときだけ足す
    expect(calcMonthlySocialInsurance(300_000, false, rates).health).toBe(15_000);
    // 既定の率を明示しても、省略したときと同じ
    expect(calcMonthlySocialInsurance(300_000, true, DEFAULT_SOCIAL_INSURANCE_RATES)).toEqual(calcMonthlySocialInsurance(300_000, true));
    // 壊れた率 (負・非有限) は 0 として扱い、NaN を刷らない
    const broken = calcMonthlySocialInsurance(300_000, false, { ...DEFAULT_SOCIAL_INSURANCE_RATES, pensionRate: -1, employmentRate: Number.NaN });
    expect(broken.pension).toBe(0);
    expect(broken.employment).toBe(0);
  });

  it('adds the long-term care rate to health when withCare is true (40-64)', () => {
    const base = calcMonthlySocialInsurance(300_000, false);
    const withCare = calcMonthlySocialInsurance(300_000, true);
    expect(withCare.health).toBe(Math.floor(300_000 * (HEALTH_RATE + CARE_RATE))); // 17,400
    expect(withCare.health).toBe(17_430);
    // pension / employment は介護で変わらない。
    expect(withCare.pension).toBe(base.pension);
    expect(withCare.employment).toBe(base.employment);
    expect(withCare.total).toBeGreaterThan(base.total);
  });

  it('uses the standard monthly grade (not raw remuneration) for pension/health', () => {
    // 報酬 305,000 は標準報酬月額 300,000 等級 (290,000以上320,000未満) に丸まる。
    const si = calcMonthlySocialInsurance(305_000);
    expect(si.pension).toBe(Math.floor(resolvePensionStandardMonthly(305_000) * PENSION_RATE));
    expect(si.health).toBe(Math.floor(resolveHealthStandardMonthly(305_000) * HEALTH_RATE));
    // 雇用保険は標準報酬ではなく実報酬。
    expect(si.employment).toBe(Math.floor(305_000 * EMPLOYMENT_INSURANCE_RATE));
  });

  it('returns all zeros at and below zero remuneration (no lowest-grade floor)', () => {
    expect(calcMonthlySocialInsurance(0)).toEqual({ pension: 0, health: 0, employment: 0, childSupport: 0, total: 0 });
    expect(calcMonthlySocialInsurance(-100)).toEqual({ pension: 0, health: 0, employment: 0, childSupport: 0, total: 0 });
  });

  it('does NOT zero out a tiny positive remuneration (the <=0 guard is exclusive at >0)', () => {
    // 1 円でも正なら最下位等級が底打ち → pension/health が 0 より大きい。
    // `<= 0` → `< 0` 変異を撃墜 (0 で計算経路に入ると最下位等級が出てしまう)。
    const si = calcMonthlySocialInsurance(1);
    expect(si.pension).toBeGreaterThan(0);
    expect(si.health).toBeGreaterThan(0);
  });
});

describe('estimateMonthlyWithholding (月次源泉所得税, 年税額の月割概算)', () => {
  it('approximates monthly withholding as annual income tax / 12, floored', () => {
    // 額面30万/月, 社保44,250/月 → 年税額72,950 → 月割 floor(6,079.16)=6,079。
    expect(estimateMonthlyWithholding(300_000, 43_950)).toBe(3_709);
  });

  it('returns 0 for zero / negative gross', () => {
    expect(estimateMonthlyWithholding(0, 0)).toBe(0);
    expect(estimateMonthlyWithholding(-300_000, 43_950)).toBe(0);
  });

  it('treats negative social insurance as zero (higher taxable income)', () => {
    const withNegSI = estimateMonthlyWithholding(300_000, -10_000);
    const withZeroSI = estimateMonthlyWithholding(300_000, 0);
    expect(withNegSI).toBe(withZeroSI);
    // 社保控除が大きいほど源泉は小さい (社保 0 < 社保 44,250)。
    expect(withZeroSI).toBeGreaterThan(estimateMonthlyWithholding(300_000, 43_950));
  });

  it('is zero when the taxable income falls to zero (low gross)', () => {
    // 低額面では給与所得控除+基礎控除で課税所得 0 → 源泉 0。
    expect(estimateMonthlyWithholding(80_000, 12_000)).toBe(0);
  });
});

describe('calcMonthlyNetSalary (月次手取り)', () => {
  it('subtracts social insurance + withholding from gross (no resident tax by default)', () => {
    const net = calcMonthlyNetSalary(300_000);
    expect(net.gross).toBe(300_000);
    expect(net.socialInsurance).toBe(44_295);
    expect(net.socialInsuranceBreakdown.total).toBe(44_295);
    // 支援金 345 円/月 で課税対象が減る分 (年 4,140 円 × 5% × 1.021 ÷ 12 ≒ 17 円) だけ源泉が下がる。
    expect(net.incomeTax).toBe(3_692);
    expect(net.residentTax).toBe(0);
    expect(net.totalDeductions).toBe(44_295 + 3_692);
    expect(net.takeHome).toBe(300_000 - 44_295 - 3_692); // 252,013
    expect(net.takeHome).toBe(252_013);
  });

  it('subtracts a provided monthly resident tax', () => {
    const net = calcMonthlyNetSalary(300_000, { residentTaxMonthly: 15_000 });
    expect(net.residentTax).toBe(15_000);
    expect(net.totalDeductions).toBe(44_295 + 3_692 + 15_000);
    expect(net.takeHome).toBe(300_000 - 44_295 - 3_692 - 15_000); // 237,013
  });

  it('ignores non-positive / non-finite resident tax overrides', () => {
    expect(calcMonthlyNetSalary(300_000, { residentTaxMonthly: 0 }).residentTax).toBe(0);
    expect(calcMonthlyNetSalary(300_000, { residentTaxMonthly: -5_000 }).residentTax).toBe(0);
    expect(calcMonthlyNetSalary(300_000, { residentTaxMonthly: Infinity }).residentTax).toBe(0);
    expect(calcMonthlyNetSalary(300_000, { residentTaxMonthly: NaN }).residentTax).toBe(0);
  });

  it('floors a fractional resident tax override to yen', () => {
    const net = calcMonthlyNetSalary(300_000, { residentTaxMonthly: 15_000.9 });
    expect(net.residentTax).toBe(15_000);
  });

  it('raises deductions when withCare adds the care premium', () => {
    const base = calcMonthlyNetSalary(300_000);
    const withCare = calcMonthlyNetSalary(300_000, { withCare: true });
    expect(withCare.socialInsurance).toBeGreaterThan(base.socialInsurance);
    expect(withCare.takeHome).toBeLessThan(base.takeHome);
  });

  it('returns all zeros (take-home 0) at and below zero gross', () => {
    const z = calcMonthlyNetSalary(0);
    expect(z).toEqual({
      gross: 0,
      socialInsurance: 0,
      socialInsuranceBreakdown: { pension: 0, health: 0, employment: 0, childSupport: 0, total: 0 },
      incomeTax: 0,
      residentTax: 0,
      totalDeductions: 0,
      takeHome: 0,
    });
    expect(calcMonthlyNetSalary(-300_000).takeHome).toBe(0);
  });

  it('does not apply resident tax even when provided for a zero-gross month', () => {
    // 額面 0 の早期 return は residentTax を 0 にする (控除する給与がない)。
    const z = calcMonthlyNetSalary(0, { residentTaxMonthly: 15_000 });
    expect(z.residentTax).toBe(0);
    expect(z.takeHome).toBe(0);
  });
});

describe('calcBonusNet (賞与の手取り)', () => {
  it('deducts bonus social insurance (standard bonus) and withholding', () => {
    // 賞与50万, 前月給与30万 → 率8.168%。標準賞与額50万 (1,000円未満なし)。
    const b = calcBonusNet(500_000, 300_000);
    expect(b.gross).toBe(500_000);
    expect(b.socialInsuranceBreakdown.pension).toBe(Math.floor(500_000 * PENSION_RATE)); // 45,750
    expect(b.socialInsuranceBreakdown.health).toBe(Math.floor(500_000 * HEALTH_RATE)); // 25,000
    expect(b.socialInsuranceBreakdown.employment).toBe(Math.floor(500_000 * EMPLOYMENT_INSURANCE_RATE)); // 3,000
    // 子ども・子育て支援金は健康保険の標準賞与額 × 0.115% = 575 円。
    expect(b.socialInsuranceBreakdown.childSupport).toBe(Math.floor(500_000 * CHILD_SUPPORT_RATE));
    expect(b.socialInsuranceBreakdown.childSupport).toBe(575);
    expect(b.socialInsurance).toBe(73_825);
    expect(b.withholdingRatePct).toBe(8.168);
    expect(b.incomeTax).toBe(34_809); // (500,000 − 73,825) × 8.168% = 34,809.97 → 切捨て
    expect(b.totalDeductions).toBe(73_825 + 34_809);
    expect(b.takeHome).toBe(500_000 - 73_825 - 34_809); // 391,366
    expect(b.takeHome).toBe(391_366);
  });

  it('floors the bonus to the standard bonus (1,000-yen floor) for SI', () => {
    // 500,999 → 標準賞与額 500,000。
    const b = calcBonusNet(500_999, 300_000);
    expect(b.socialInsuranceBreakdown.pension).toBe(Math.floor(500_000 * PENSION_RATE));
    expect(b.socialInsuranceBreakdown.health).toBe(Math.floor(500_000 * HEALTH_RATE));
    // 雇用保険は標準賞与額ではなく実額。
    expect(b.socialInsuranceBreakdown.employment).toBe(Math.floor(500_999 * EMPLOYMENT_INSURANCE_RATE));
  });

  it('caps the pension standard bonus at 1.5M per payment', () => {
    const b = calcBonusNet(2_000_000, 300_000);
    expect(b.socialInsuranceBreakdown.pension).toBe(Math.floor(PENSION_BONUS_CAP_PER_PAYMENT * PENSION_RATE));
    // 健保は 573 万まで頭打ちなので 200 万はそのまま標準賞与額。
    expect(b.socialInsuranceBreakdown.health).toBe(Math.floor(2_000_000 * HEALTH_RATE));
  });

  it('adds the care premium to bonus health when withCare is true', () => {
    const base = calcBonusNet(500_000, 300_000);
    const withCare = calcBonusNet(500_000, 300_000, { withCare: true });
    expect(withCare.socialInsuranceBreakdown.health).toBe(Math.floor(500_000 * (HEALTH_RATE + CARE_RATE)));
    expect(withCare.socialInsuranceBreakdown.health).toBeGreaterThan(base.socialInsuranceBreakdown.health);
  });

  it('uses a 0% withholding rate when the previous-month salary is low', () => {
    const b = calcBonusNet(500_000, 50_000);
    expect(b.withholdingRatePct).toBe(0);
    expect(b.incomeTax).toBe(0);
    // 社保のみ控除。
    expect(b.takeHome).toBe(500_000 - b.socialInsurance);
  });

  it('returns zeros at and below zero bonus but still reports the rate', () => {
    const z = calcBonusNet(0, 300_000);
    expect(z.gross).toBe(0);
    expect(z.socialInsurance).toBe(0);
    expect(z.incomeTax).toBe(0);
    expect(z.totalDeductions).toBe(0);
    expect(z.takeHome).toBe(0);
    expect(z.withholdingRatePct).toBe(8.168); // 率は前月給与で決まり賞与0でも参照可能
    expect(calcBonusNet(-100_000, 300_000).takeHome).toBe(0);
  });
});

describe('calcEmployerCost (人件費の会社負担総額)', () => {
  it('adds employer-side legal welfare costs on top of gross', () => {
    const c = calcEmployerCost(300_000);
    expect(c.gross).toBe(300_000);
    // 折半分は本人率と同じ (PENSION_RATE / HEALTH_RATE は折半後)。
    expect(c.pension).toBe(Math.floor(300_000 * PENSION_RATE)); // 27,450
    expect(c.health).toBe(Math.floor(300_000 * HEALTH_RATE)); // 15,000
    expect(c.employment).toBe(Math.floor(300_000 * EMPLOYMENT_INSURANCE_RATE_EMPLOYER)); // 2,550
    expect(c.workersAccident).toBe(Math.floor(300_000 * WORKERS_ACCIDENT_RATE)); // 900
    expect(c.childCare).toBe(Math.floor(300_000 * CHILD_CARE_CONTRIBUTION_RATE)); // 1,080
    // 子ども・子育て支援金の会社負担分 (労使折半 = 本人と同率): 健康保険の標準報酬月額 × 0.115% = 345。
    expect(c.childSupport).toBe(Math.floor(300_000 * CHILD_SUPPORT_RATE)); // 345
    // 一般拠出金 (石綿・全額事業主): 賃金 × 1000分の0.02 = 6。
    expect(c.asbestosLevy).toBe(Math.floor(300_000 * ASBESTOS_LEVY_RATE)); // 6
    expect(c.asbestosLevy).toBe(6);
    expect(c.employerContributions).toBe(27_450 + 15_000 + 2_550 + 900 + 1_080 + 345 + 6); // 47,331
    expect(c.totalCost).toBe(300_000 + 47_331); // 347,331
    expect(c.totalCost).toBe(347_331);
  });

  it('uses the higher employer employment-insurance rate (not the employee rate)', () => {
    // 事業主率 0.85% > 本人率 0.5% を区別 (定数取り違えの変異を撃墜)。
    expect(EMPLOYMENT_INSURANCE_RATE_EMPLOYER).toBeGreaterThan(EMPLOYMENT_INSURANCE_RATE);
    const c = calcEmployerCost(300_000);
    expect(c.employment).toBe(Math.floor(300_000 * EMPLOYMENT_INSURANCE_RATE_EMPLOYER));
    expect(c.employment).not.toBe(Math.floor(300_000 * EMPLOYMENT_INSURANCE_RATE));
  });

  it('★ 支援金は健康保険の標準報酬月額・一般拠出金は実際の賃金が基礎 (2026-12-19)', () => {
    // 報酬 1,500,000: 健保の標準報酬月額 1,500,000 (上限 139 万を超えない等級)・厚年は 65 万で頭打ち。
    const c = calcEmployerCost(1_500_000);
    expect(c.childSupport).toBe(Math.floor(resolveHealthStandardMonthly(1_500_000) * CHILD_SUPPORT_RATE));
    expect(c.childSupport).not.toBe(Math.floor(resolvePensionStandardMonthly(1_500_000) * CHILD_SUPPORT_RATE));
    expect(c.asbestosLevy).toBe(Math.floor(1_500_000 * ASBESTOS_LEVY_RATE)); // 30
    // 一般拠出金は 1000分の0.02 (平成26年4月から)。
    expect(ASBESTOS_LEVY_RATE).toBe(0.02 / 1000);
  });

  it('bases child-care contribution on the pension standard monthly grade', () => {
    // 報酬 305,000 → 厚年標準報酬月額 300,000 が拠出金の算定基礎。
    const c = calcEmployerCost(305_000);
    expect(c.childCare).toBe(Math.floor(resolvePensionStandardMonthly(305_000) * CHILD_CARE_CONTRIBUTION_RATE));
  });

  it('adds the care premium to the employer health share when withCare is true', () => {
    const base = calcEmployerCost(300_000);
    const withCare = calcEmployerCost(300_000, { withCare: true });
    expect(withCare.health).toBe(Math.floor(300_000 * (HEALTH_RATE + CARE_RATE)));
    expect(withCare.health).toBeGreaterThan(base.health);
    expect(withCare.totalCost).toBeGreaterThan(base.totalCost);
  });

  it('労災保険は渡した業種の率で計算し、省略すると その他の各種事業 (1000 分の 3) のまま (2026-12-19)', () => {
    const base = calcEmployerCost(300_000);
    expect(base.workersAccident).toBe(Math.floor(300_000 * WORKERS_ACCIDENT_RATE));
    const build = calcEmployerCost(300_000, { workersAccidentRate: 0.0095 });
    expect(build.workersAccident).toBe(2_850);
    // 労災だけが変わり、ほかの内訳は同じ
    expect(build.pension).toBe(base.pension);
    expect(build.health).toBe(base.health);
    expect(build.employment).toBe(base.employment);
    expect(build.employerContributions).toBe(base.employerContributions - base.workersAccident + 2_850);
    expect(build.totalCost).toBe(build.gross + build.employerContributions);
    // 負・非有限の率は 0 として扱う (負の保険料を出さない)
    expect(calcEmployerCost(300_000, { workersAccidentRate: -0.01 }).workersAccident).toBe(0);
    expect(calcEmployerCost(300_000, { workersAccidentRate: Number.NaN }).workersAccident).toBe(0);
    // 表の業種は、どれもその率で計算する
    for (const i of WORKERS_ACCIDENT_INDUSTRIES) {
      expect(calcEmployerCost(400_000, { workersAccidentRate: i.perMille / 1000 }).workersAccident)
        .toBe(Math.floor(400_000 * i.perMille / 1000));
    }
  });

  it('台帳の料率と会社だけの率を渡すと、その率で計算する。省略すると令和8年度のまま (2026-12-20)', () => {
    const base = calcEmployerCost(300_000);
    expect(calcEmployerCost(300_000, { rates: DEFAULT_SOCIAL_INSURANCE_RATES, employerRates: DEFAULT_EMPLOYER_ONLY_RATES })).toEqual(base);
    const c = calcEmployerCost(300_000, {
      withCare: true,
      rates: { ...DEFAULT_SOCIAL_INSURANCE_RATES, pensionRate: 0.1, healthRate: 0.05, careRate: 0.01, childSupportRate: 0.002 },
      employerRates: { employmentEmployerRate: 0.012, childCareContributionRate: 0.005, asbestosLevyRate: 0.0001 },
    });
    expect(c.pension).toBe(30_000);
    expect(c.health).toBe(18_000);
    expect(c.childSupport).toBe(600);
    expect(c.employment).toBe(3_600);
    expect(c.childCare).toBe(1_500);
    expect(c.asbestosLevy).toBe(30);
    expect(c.employerContributions).toBe(30_000 + 18_000 + 600 + 3_600 + c.workersAccident + 1_500 + 30);
    // 負・非有限の率は 0 (負の保険料を出さない)
    const neg = calcEmployerCost(300_000, {
      rates: { ...DEFAULT_SOCIAL_INSURANCE_RATES, pensionRate: -0.1, healthRate: Number.NaN, childSupportRate: -1 },
      employerRates: { employmentEmployerRate: -0.1, childCareContributionRate: Number.NaN, asbestosLevyRate: -1 },
    });
    expect([neg.pension, neg.health, neg.childSupport, neg.employment, neg.childCare, neg.asbestosLevy]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('annualSocialInsuranceSplit も会社だけの率を受け、本人負担は変えない (2026-12-20)', () => {
    const base = annualSocialInsuranceSplit({ monthly: 300_000, bonusPerPayment: 500_000, bonusPaymentsPerYear: 2 });
    const er = { employmentEmployerRate: 0.012, childCareContributionRate: 0.005, asbestosLevyRate: 0.0001 };
    const s = annualSocialInsuranceSplit({ monthly: 300_000, bonusPerPayment: 500_000, bonusPaymentsPerYear: 2, employerRates: er });
    expect(s.employee).toEqual(base.employee);
    // 賃金総額 = 300,000 × 12 + 500,000 × 2 = 4,600,000
    expect(s.employer.employment).toBe(55_200);
    expect(s.employer.asbestosLevy).toBe(460);
    // 拠出金 = (標準報酬月額 300,000 × 12 + 標準賞与 500,000 × 2) × 0.5%
    expect(s.employer.childCare).toBe(23_000);
    expect(annualSocialInsuranceSplit({ monthly: 300_000, officer: true, employerRates: er }).employer.employment).toBe(0);
  });

  it('returns all zeros at and below zero gross', () => {
    const z = calcEmployerCost(0);
    expect(z).toEqual({
      gross: 0,
      pension: 0,
      health: 0,
      employment: 0,
      workersAccident: 0,
      childCare: 0,
      childSupport: 0,
      asbestosLevy: 0,
      employerContributions: 0,
      totalCost: 0,
    });
    expect(calcEmployerCost(-300_000).totalCost).toBe(0);
  });

  it('total cost always exceeds gross for a positive salary (employer burden)', () => {
    const c = calcEmployerCost(250_000);
    expect(c.totalCost).toBeGreaterThan(c.gross);
    expect(c.totalCost).toBe(c.gross + c.employerContributions);
  });
});

describe('publicTransportCommute — 非課税限度を渡す (台帳の値)', () => {
  it('省略時は法定値と同じ', () => {
    expect(publicTransportCommute(180_000)).toEqual(publicTransportCommute(180_000, COMMUTE_PUBLIC_TRANSPORT_CAP));
  });

  it('渡した限度で分ける', () => {
    expect(publicTransportCommute(180_000, 200_000)).toEqual({ nonTaxable: 180_000, taxable: 0 });
    expect(publicTransportCommute(180_000, 100_000)).toEqual({ nonTaxable: 100_000, taxable: 80_000 });
    expect(publicTransportCommute(100_000, 100_000)).toEqual({ nonTaxable: 100_000, taxable: 0 });
  });

  it('壊れた限度 (負) は 0 として全額課税', () => {
    expect(publicTransportCommute(50_000, -1)).toEqual({ nonTaxable: 0, taxable: 50_000 });
  });
});
