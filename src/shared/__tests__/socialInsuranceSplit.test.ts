/**
 * 社会保険料の本人負担と会社負担 (年額) —— 税務ページ ⑮ が読む `annualSocialInsuranceSplit`。
 * 値は手で計算した (令和8年度・協会けんぽ全国平均の既定の料率)。
 */
import { describe, expect, it } from 'vitest';
import { annualSocialInsuranceSplit } from '../payroll';
import { DEFAULT_SOCIAL_INSURANCE_RATES, calcSocialInsuranceWithBonus } from '../taxSocialInsurance';

describe('annualSocialInsuranceSplit', () => {
  it('月給 30 万・賞与なし・40 歳未満', () => {
    // 標準報酬月額 30 万 (厚生年金・健康保険とも)。賃金総額 360 万。
    //   厚生年金 300,000 × 9.15% × 12 = 329,400 / 健康保険 300,000 × 5% × 12 = 180,000
    //   支援金 300,000 × 0.115% × 12 = 4,140 / 雇用 3,600,000 × 0.5% = 18,000
    //   会社: 雇用 0.85% = 30,600 / 労災 0.3% = 10,800 / 拠出金 300,000 × 12 × 0.36% = 12,960 / 一般拠出金 0.002% = 72
    const r = annualSocialInsuranceSplit({ monthly: 300_000 });
    expect(r.employee).toEqual({ pension: 329_400, health: 180_000, employment: 18_000, childSupport: 4_140, total: 531_540 });
    expect(r.employer).toEqual({
      pension: 329_400, health: 180_000, childSupport: 4_140, employment: 30_600,
      workersAccident: 10_800, childCare: 12_960, asbestosLevy: 72, total: 567_972,
    });
    expect(r.total).toBe(1_099_512);
  });

  it('月給 50 万・賞与 100 万 × 2 回', () => {
    // 厚生年金 500,000 × 9.15% × 12 = 549,000 + 1,000,000 × 9.15% × 2 = 183,000 → 732,000
    // 健康保険 300,000 + 2,000,000 × 5% = 100,000 → 400,000
    // 支援金 6,900 + 2,300 = 9,200 / 雇用 8,000,000 × 0.5% = 40,000
    // 会社: 雇用 68,000 / 労災 24,000 / 拠出金 (6,000,000 + 2,000,000) × 0.36% = 28,800 / 一般拠出金 160
    const r = annualSocialInsuranceSplit({ monthly: 500_000, bonusPerPayment: 1_000_000, bonusPaymentsPerYear: 2 });
    expect(r.employee).toEqual({ pension: 732_000, health: 400_000, employment: 40_000, childSupport: 9_200, total: 1_181_200 });
    expect(r.employer).toEqual({
      pension: 732_000, health: 400_000, childSupport: 9_200, employment: 68_000,
      workersAccident: 24_000, childCare: 28_800, asbestosLevy: 160, total: 1_262_160,
    });
    expect(r.total).toBe(2_443_360);
  });

  it('賞与の拠出金は厚生年金の標準賞与額 (1 回 150 万円まで) で計る', () => {
    // 賞与 200 万 × 1 回 → 厚生年金の標準賞与額は 150 万。拠出金 (300,000 × 12 + 1,500,000) × 0.36% = 18,360
    const r = annualSocialInsuranceSplit({ monthly: 300_000, bonusPerPayment: 2_000_000, bonusPaymentsPerYear: 1 });
    expect(r.employer.childCare).toBe(18_360);
    // 雇用・労災・一般拠出金は上限なしの賃金総額 5,600,000
    expect(r.employer.employment).toBe(47_600);
    expect(r.employer.workersAccident).toBe(16_800);
    expect(r.employer.asbestosLevy).toBe(112);
    // 標準賞与額は 1,000 円未満を切り捨てる: 賞与 1,000,999 → 1,000,000
    const f = annualSocialInsuranceSplit({ monthly: 300_000, bonusPerPayment: 1_000_999, bonusPaymentsPerYear: 1 });
    expect(f.employer.childCare).toBe(Math.round((3_600_000 + 1_000_000) * 0.0036));
  });

  it('本人負担は calcSocialInsuranceWithBonus と同じ物 (料率を渡すとそれで計る)', () => {
    const rates = { ...DEFAULT_SOCIAL_INSURANCE_RATES, pensionRate: 0.1, healthRate: 0.06 };
    const r = annualSocialInsuranceSplit({ monthly: 400_000, bonusPerPayment: 300_000, bonusPaymentsPerYear: 2, withCare: true, rates });
    expect(r.employee).toEqual(calcSocialInsuranceWithBonus(400_000, 300_000, 2, true, rates));
    expect(r.employer.pension).toBe(r.employee.pension);
    expect(r.employer.health).toBe(r.employee.health);
    expect(r.employer.childSupport).toBe(r.employee.childSupport);
    // 賞与の上限を渡すと拠出金もそれで計る: 1 回 10 万円まで
    const c = annualSocialInsuranceSplit({
      monthly: 300_000, bonusPerPayment: 300_000, bonusPaymentsPerYear: 2,
      rates: { ...DEFAULT_SOCIAL_INSURANCE_RATES, pensionBonusCapPerPayment: 100_000 },
    });
    expect(c.employer.childCare).toBe(Math.round((3_600_000 + 200_000) * 0.0036));
  });

  it('40〜64 歳は健康保険に介護保険を上乗せし、会社も同じ額を負担する', () => {
    // 300,000 × (5% + 0.81%) × 12 = 209,160
    const r = annualSocialInsuranceSplit({ monthly: 300_000, withCare: true });
    expect(r.employee.health).toBe(209_160);
    expect(r.employer.health).toBe(209_160);
  });

  it('役員は雇用保険・労災保険・一般拠出金が 0 (厚生年金・健康保険・拠出金はそのまま)', () => {
    const r = annualSocialInsuranceSplit({ monthly: 300_000, officer: true });
    expect(r.employee).toEqual({ pension: 329_400, health: 180_000, employment: 0, childSupport: 4_140, total: 513_540 });
    expect(r.employer).toEqual({
      pension: 329_400, health: 180_000, childSupport: 4_140, employment: 0,
      workersAccident: 0, childCare: 12_960, asbestosLevy: 0, total: 526_500,
    });
    expect(r.total).toBe(1_040_040);
  });

  it('月給 0・賞与なしならすべて 0', () => {
    const r = annualSocialInsuranceSplit({ monthly: 0 });
    expect(r.total).toBe(0);
    expect(r.employer.total).toBe(0);
  });

  it('賞与だけ (月給 0) なら月額の等級で底打ちしない', () => {
    // 厚生年金 1,000,000 × 9.15% = 91,500 / 拠出金 1,000,000 × 0.36% = 3,600
    const r = annualSocialInsuranceSplit({ monthly: 0, bonusPerPayment: 1_000_000, bonusPaymentsPerYear: 1 });
    expect(r.employee.pension).toBe(91_500);
    expect(r.employer.childCare).toBe(3_600);
  });

  it('負・小数の賞与回数は 0 回へ・切り捨てで数える', () => {
    const neg = annualSocialInsuranceSplit({ monthly: 300_000, bonusPerPayment: 1_000_000, bonusPaymentsPerYear: -1 });
    expect(neg.employer.childCare).toBe(12_960);
    const frac = annualSocialInsuranceSplit({ monthly: 300_000, bonusPerPayment: 1_000_000, bonusPaymentsPerYear: 1.9 });
    expect(frac.employer.childCare).toBe(Math.round((3_600_000 + 1_000_000) * 0.0036));
    expect(frac.employer.employment).toBe(Math.round(4_600_000 * 0.0085));
  });
});

describe('労災保険率の業種', () => {
  it('業種の表は 1000 分の率を持ち、key は重ならない', async () => {
    const { WORKERS_ACCIDENT_INDUSTRIES, WORKERS_ACCIDENT_RATE } = await import('../payroll');
    expect(new Set(WORKERS_ACCIDENT_INDUSTRIES.map((i) => i.key)).size).toBe(WORKERS_ACCIDENT_INDUSTRIES.length);
    const byKey = Object.fromEntries(WORKERS_ACCIDENT_INDUSTRIES.map((i) => [i.key, i.perMille]));
    expect(byKey).toEqual({
      other: 3, retail: 3, finance: 2.5, printing: 3.5, transport: 4, food: 5.5,
      manufacturing: 6, 'building-maintenance': 6, cargo: 8.5, construction: 9.5,
    });
    // 既定の率は「その他の各種事業」と同じ
    expect(WORKERS_ACCIDENT_RATE * 1000).toBe(byKey.other);
  });

  it('労災保険率を渡すとそれで計る (建築事業 1000 分の 9.5)', () => {
    const r = annualSocialInsuranceSplit({ monthly: 300_000, workersAccidentRate: 0.0095 });
    expect(r.employer.workersAccident).toBe(34_200); // 3,600,000 × 0.95%
    // 負・非有限は 0 として扱う
    expect(annualSocialInsuranceSplit({ monthly: 300_000, workersAccidentRate: -1 }).employer.workersAccident).toBe(0);
    expect(annualSocialInsuranceSplit({ monthly: 300_000, workersAccidentRate: Number.NaN }).employer.workersAccident).toBe(0);
    // 役員は率に依らず 0
    expect(annualSocialInsuranceSplit({ monthly: 300_000, workersAccidentRate: 0.0095, officer: true }).employer.workersAccident).toBe(0);
  });
});
