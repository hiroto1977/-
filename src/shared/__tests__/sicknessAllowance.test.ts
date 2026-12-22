import { describe, expect, it } from 'vitest';
import { SICKNESS_SHORT_TENURE_CAP, SICKNESS_WAITING_DAYS, healthFundTopUp, sicknessAllowance, sicknessPeriodDays, SICKNESS_PERIOD_MONTHS } from '../sicknessAllowance';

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
    expect(r).toEqual({ baseMonthly: 300_000, standardDaily: 10_000, daily: 6_667, payablePerDay: 6_667, paidDays: 27, overLimitDays: 0, total: 180_009 });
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

  it('★ 通算 1 年 6 か月の上限: 残りの日数で止め、止めた日数を返す (2026-12-21)', () => {
    // 30 日休む = 27 日分。残り 9 日なら 9 日だけ・18 日は上限で支給しない
    const r = sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 30, remainingDays: 9 });
    expect(r.paidDays).toBe(9);
    expect(r.overLimitDays).toBe(18);
    expect(r.total).toBe(6_667 * 9);
    // 残りが足りれば今までどおり
    const full = sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 30, remainingDays: 27 });
    expect(full.paidDays).toBe(27);
    expect(full.overLimitDays).toBe(0);
    // 渡さなければ上限を掛けない
    expect(sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 30 }).overLimitDays).toBe(0);
    // 残り 0 日は正しい入力 (もう受けられない) なので断らず、0 日ぶんとして返す
    expect(sicknessAllowance({ averageStandardMonthly: 300_000, absentDays: 30, remainingDays: 0 })).toMatchObject({ paidDays: 0, total: 0 });
    expect(() => sicknessAllowance({ averageStandardMonthly: 1, absentDays: 4, remainingDays: -1 })).toThrow(/remainingDays/);
    expect(() => sicknessAllowance({ averageStandardMonthly: 1, absentDays: 4, remainingDays: 1.5 })).toThrow(/remainingDays/);
  });
});

describe('sicknessPeriodDays (通算 1 年 6 か月の上限の日数)', () => {
  it('★ 厚生労働省 Q&A の例: 支給開始日 2022-03-04 → 2023-09-03 まで = 549 日', () => {
    expect(sicknessPeriodDays('2022-03-04')).toBe(549);
    expect(sicknessPeriodDays('2020-07-02')).toBe(549);
    expect(SICKNESS_PERIOD_MONTHS).toBe(18);
  });

  it('18 か月後に同じ日が無ければ、その月の末日まで (8 月 31 日開始 → 2 月末)', () => {
    // 2024-08-31 → 2026-02-28 まで = 365 + 182
    expect(sicknessPeriodDays('2024-08-31')).toBe(547);
    // 12 月をまたぐ: 2025-01-01 → 2026-06-30 まで = 365 + 181
    expect(sicknessPeriodDays('2025-01-01')).toBe(546);
    // 年末: 2024-12-31 → 2026-06-30 まで
    expect(sicknessPeriodDays('2024-12-31')).toBe(547);
  });

  it('18 か月後が 12 月になる開始日と、開始日が 18 か月後の月の末日と同じ日のとき (2026-12-22)', () => {
    // 2025-06-10 → 2026-12-09 まで
    expect(sicknessPeriodDays('2025-06-10')).toBe(548);
    // 2025-03-30 → 9 月は 30 日まで。同じ日が在るので、その前日の 2026-09-29 まで
    expect(sicknessPeriodDays('2025-03-30')).toBe(549);
  });

  it('読めない日付は null', () => {
    expect(sicknessPeriodDays('2025-02-30')).toBeNull();
    expect(sicknessPeriodDays('2025-02')).toBeNull();
    expect(sicknessPeriodDays('x')).toBeNull();
    expect(sicknessPeriodDays(20250101)).toBeNull();
  });
});

describe('healthFundTopUp —— 健康保険組合の上乗せ (2026-12-22)', () => {
  const base = { standardDaily: 10_000, daily: 6_667, dailyPay: 0, paidDays: 27, totalPercent: 85 };

  it('★ 合わせて 85% なら、1 日 8,500 − 6,667 = 1,833 円を日数ぶん', () => {
    expect(healthFundTopUp(base)).toEqual({ perDay: 1_833, total: 1_833 * 27 });
    expect(healthFundTopUp({ ...base, totalPercent: 100 })).toEqual({ perDay: 3_333, total: 3_333 * 27 });
    // 1 円未満は四捨五入: 11,330 × 85% = 9,630.5 → 9,631
    expect(healthFundTopUp({ ...base, standardDaily: 11_330, daily: 7_553, paidDays: 1 }).perDay).toBe(9_631 - 7_553);
  });

  it('合わせた率が法定より低ければ上乗せは 0 (法定の額は減らない)', () => {
    expect(healthFundTopUp({ ...base, totalPercent: 50 })).toEqual({ perDay: 0, total: 0 });
  });

  it('給与が出た日は「合わせた額 − 給与」。給与が合わせた額を超えれば 0', () => {
    expect(healthFundTopUp({ ...base, dailyPay: 2_000 }).perDay).toBe(1_833);
    // 給与 8,000: 法定は 0・合わせた額 8,500 − 8,000 = 500
    expect(healthFundTopUp({ ...base, dailyPay: 8_000 }).perDay).toBe(500);
    expect(healthFundTopUp({ ...base, dailyPay: 9_000 })).toEqual({ perDay: 0, total: 0 });
  });

  it('読めない値・範囲の外の率は断る', () => {
    for (const key of ['standardDaily', 'daily', 'dailyPay', 'paidDays', 'totalPercent'] as const) {
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
        expect(() => healthFundTopUp({ ...base, [key]: bad })).toThrow(new Error(`healthFundTopUp: ${key} must be a finite number >= 0, got ${bad}`));
      }
    }
    for (const bad of [0, 100.1]) expect(() => healthFundTopUp({ ...base, totalPercent: bad })).toThrow(new Error(`healthFundTopUp: totalPercent must be in (0, 100], got ${bad}`));
    expect(healthFundTopUp({ standardDaily: 0, daily: 0, dailyPay: 0, paidDays: 0, totalPercent: 85 })).toEqual({ perDay: 0, total: 0 });
  });
});
