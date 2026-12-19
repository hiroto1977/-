import { describe, expect, it } from 'vitest';
import { SICKNESS_SHORT_TENURE_CAP, SICKNESS_WAITING_DAYS, sicknessAllowance } from '../sicknessAllowance';

describe('sicknessAllowance — 傷病手当金 (協会けんぽの計算)', () => {
  it('協会けんぽの例: 平均 17 万円 → 標準報酬日額 5,670 円 → 1 日 3,780 円', () => {
    const r = sicknessAllowance({ averageStandardMonthly: 170_000, absentDays: 3 });
    expect(r.standardDaily).toBe(5_670);
    expect(r.daily).toBe(3_780);
    expect(r.paidDays).toBe(0); // 待期 3 日だけ
    expect(r.total).toBe(0);
  });

  it('平均 30 万円・30 日休む → 1 日 6,667 円 × 27 日 = 180,009 円', () => {
    const r = sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 30 });
    expect(r).toEqual({ baseMonthly: 300_000, standardDaily: 10_000, daily: 6_667, payablePerDay: 6_667, paidDays: 27, total: 180_009 });
  });

  it('待期は 3 日 (4 日目から支給)', () => {
    expect(SICKNESS_WAITING_DAYS).toBe(3);
    expect(sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 4 }).paidDays).toBe(1);
    expect(sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 0 }).paidDays).toBe(0);
  });

  it('加入 12 か月未満は 32 万円と比べて低い方', () => {
    expect(SICKNESS_SHORT_TENURE_CAP).toBe(320_000);
    // 50 万 → 32 万: 10,666.6… → 10,670 → 7,113.3… → 7,113
    const r = sicknessAllowance({ averageStandardMonthly: 500_000, shortTenure: true, absentDays: 10 });
    expect(r.baseMonthly).toBe(320_000);
    expect(r.standardDaily).toBe(10_670);
    expect(r.daily).toBe(7_113);
    expect(r.total).toBe(7_113 * 7);
    // 上限より低ければそのまま
    expect(sicknessAllowance({ averageStandardMonthly: 200_000, shortTenure: true, absentDays: 4 }).baseMonthly).toBe(200_000);
    // 12 か月以上なら上限を掛けない
    expect(sicknessAllowance({ averageStandardMonthly: 500_000, absentDays: 4 }).baseMonthly).toBe(500_000);
    // 上限を渡すとそれで比べる
    expect(sicknessAllowance({ averageStandardMonthly: 500_000, shortTenure: true, shortTenureCap: 300_000, absentDays: 4 }).daily).toBe(6_667);
  });

  it('10 円未満を四捨五入してから 3 分の 2 (切り上がる側と切り下がる側)', () => {
    // 260,000 / 30 = 8,666.6… → 8,670 → 5,780
    expect(sicknessAllowance({ averageStandardMonthly: 260_000, absentDays: 4 }).daily).toBe(5_780);
    // 280,000 / 30 = 9,333.3… → 9,330 → 6,220
    expect(sicknessAllowance({ averageStandardMonthly: 280_000, absentDays: 4 }).daily).toBe(6_220);
    // 9,335 円ちょうど (280,050) → 9,340 → 6,226.6… → 6,227
    expect(sicknessAllowance({ averageStandardMonthly: 280_050, absentDays: 4 }).daily).toBe(6_227);
  });

  it('休んだ日の給与は差だけを支給し、給与のほうが多ければ 0', () => {
    const r = sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 13, dailyPay: 2_000 });
    expect(r.payablePerDay).toBe(4_667);
    expect(r.total).toBe(46_670);
    expect(sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 13, dailyPay: 6_667 }).total).toBe(0);
    expect(sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 13, dailyPay: 9_000 }).payablePerDay).toBe(0);
  });

  it('入力が読めなければ throw', () => {
    expect(() => sicknessAllowance({ averageStandardMonthly: -1, absentDays: 4 })).toThrow(/averageStandardMonthly/);
    expect(() => sicknessAllowance({ averageStandardMonthly: Number.NaN, absentDays: 4 })).toThrow(/averageStandardMonthly/);
    expect(() => sicknessAllowance({ averageStandardMonthly: 1, shortTenureCap: -1, absentDays: 4 })).toThrow(/shortTenureCap/);
    expect(() => sicknessAllowance({ averageStandardMonthly: 1, dailyPay: -1, absentDays: 4 })).toThrow(/dailyPay/);
    expect(() => sicknessAllowance({ averageStandardMonthly: 1, dailyPay: Number.POSITIVE_INFINITY, absentDays: 4 })).toThrow(/dailyPay/);
    expect(() => sicknessAllowance({ averageStandardMonthly: 1, absentDays: -1 })).toThrow(/absentDays/);
    expect(() => sicknessAllowance({ averageStandardMonthly: 1, absentDays: 1.5 })).toThrow(/absentDays/);
  });
});
