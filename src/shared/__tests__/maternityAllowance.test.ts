/**
 * 出産手当金の概算 (2026-12-21)。数字は協会けんぽ「出産手当金」の頁の計算例と決まりから取る
 * (平均 17 万円 → 標準報酬日額 5,670 円 → 1 日あたり 3,780 円・産前 42 日 (多胎 98 日)・産後 56 日)。
 */
import { describe, expect, it } from 'vitest';
import {
  MATERNITY_POSTNATAL_DAYS,
  MATERNITY_PRENATAL_DAYS,
  MATERNITY_PRENATAL_DAYS_MULTIPLE,
  MATERNITY_NO_WORK_DAYS,
  maternityAllowance,
  maternityPostnatalOffDays,
  maternityPrenatalPlan,
} from '../maternityAllowance';
import { SICKNESS_SHORT_TENURE_CAP, healthBenefitDaily } from '../sicknessAllowance';

describe('maternityAllowance', () => {
  it('★ 協会けんぽの計算例: 平均 17 万円 → 日額 5,670 円 → 1 日 3,780 円・産前 42 日 + 産後 56 日', () => {
    const r = maternityAllowance({ averageStandardMonthly: 170_000 });
    expect(r.standardDaily).toBe(5_670);
    expect(r.daily).toBe(3_780);
    expect(r.payablePerDay).toBe(3_780);
    expect(r.prenatalDays).toBe(42);
    expect(r.postnatalDays).toBe(56);
    expect(r.paidDays).toBe(98);
    expect(r.total).toBe(3_780 * 98);
    expect(r.baseMonthly).toBe(170_000);
  });

  it('期間の定数は決まりどおり (産前 42 日・多胎 98 日・産後 56 日)', () => {
    expect([MATERNITY_PRENATAL_DAYS, MATERNITY_PRENATAL_DAYS_MULTIPLE, MATERNITY_POSTNATAL_DAYS]).toEqual([42, 98, 56]);
  });

  it('★ 多胎妊娠は産前が 98 日・予定日より遅れた日数は産前に足す', () => {
    expect(maternityAllowance({ averageStandardMonthly: 170_000, multiple: true }).prenatalDays).toBe(98);
    const late = maternityAllowance({ averageStandardMonthly: 170_000, lateDays: 5 });
    expect(late.prenatalDays).toBe(47);
    expect(late.paidDays).toBe(103);
    expect(maternityAllowance({ averageStandardMonthly: 170_000, multiple: true, lateDays: 2 }).paidDays).toBe(156);
  });

  it('★ 加入 12 か月未満は全被保険者の平均と比べて低い方 (既定は傷病手当金と同じ 32 万円)', () => {
    expect(maternityAllowance({ averageStandardMonthly: 500_000, shortTenure: true }).baseMonthly).toBe(SICKNESS_SHORT_TENURE_CAP);
    expect(maternityAllowance({ averageStandardMonthly: 500_000, shortTenure: true, shortTenureCap: 300_000 }).baseMonthly).toBe(300_000);
    expect(maternityAllowance({ averageStandardMonthly: 200_000, shortTenure: true }).baseMonthly).toBe(200_000);
    expect(maternityAllowance({ averageStandardMonthly: 500_000 }).baseMonthly).toBe(500_000);
  });

  it('★ 休んだ日の給与は差だけ減らし、給与のほうが多ければ 0', () => {
    expect(maternityAllowance({ averageStandardMonthly: 170_000, dailyPay: 1_000 }).payablePerDay).toBe(2_780);
    const over = maternityAllowance({ averageStandardMonthly: 170_000, dailyPay: 5_000 });
    expect(over.payablePerDay).toBe(0);
    expect(over.total).toBe(0);
  });

  it('壊れた入力は投げる (負・非有限・整数でない遅れた日数)', () => {
    expect(() => maternityAllowance({ averageStandardMonthly: -1 })).toThrow(new Error('maternityAllowance: averageStandardMonthly must be a finite number >= 0, got -1'));
    expect(() => maternityAllowance({ averageStandardMonthly: 1, shortTenureCap: Number.NaN })).toThrow(new Error('maternityAllowance: shortTenureCap must be a finite number >= 0, got NaN'));
    expect(() => maternityAllowance({ averageStandardMonthly: 1, dailyPay: -1 })).toThrow(new Error('maternityAllowance: dailyPay must be a finite number >= 0, got -1'));
    expect(() => maternityAllowance({ averageStandardMonthly: 1, lateDays: 1.5 })).toThrow(new Error('maternityAllowance: lateDays must be an integer >= 0, got 1.5'));
    expect(() => maternityAllowance({ averageStandardMonthly: 1, lateDays: -1 })).toThrow(new Error('maternityAllowance: lateDays must be an integer >= 0, got -1'));
    expect(maternityAllowance({ averageStandardMonthly: 0, lateDays: 0 }).total).toBe(0);
  });

  it('1 日あたりの額は傷病手当金と同じ 1 つの計算', () => {
    expect(healthBenefitDaily(170_000)).toEqual({ standardDaily: 5_670, daily: 3_780 });
    expect(healthBenefitDaily(300_000)).toEqual({ standardDaily: 10_000, daily: 6_667 });
  });
});

describe('日付から数える (maternityPrenatalPlan · 2026-12-21)', () => {
  it('★ 予定日だけ: 予定日以前 42 日 (初日は 41 日前)', () => {
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30' })).toEqual({
      lateDays: 0, windowStart: '2026-05-20', windowEnd: '2026-06-30', windowDays: 42, offDays: 42,
    });
  });

  it('★ 予定日より 5 日遅れ: 初日は予定日から数え、遅れた 5 日を足す', () => {
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', birthDate: '2026-07-05' })).toEqual({
      lateDays: 5, windowStart: '2026-05-20', windowEnd: '2026-07-05', windowDays: 47, offDays: 47,
    });
  });

  it('予定日より早く生まれたら、出産日以前 42 日 (遅れは 0)', () => {
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', birthDate: '2026-06-20' })).toEqual({
      lateDays: 0, windowStart: '2026-05-10', windowEnd: '2026-06-20', windowDays: 42, offDays: 42,
    });
  });

  it('★ 休み始めた日から数える (期間の途中なら残りだけ・期間より前ならぜんぶ・後なら 0)', () => {
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', leaveStart: '2026-06-10' })?.offDays).toBe(21);
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', leaveStart: '2026-05-20' })?.offDays).toBe(42);
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', leaveStart: '2026-05-01' })?.offDays).toBe(42);
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', leaveStart: '2026-06-30' })?.offDays).toBe(1);
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', leaveStart: '2026-07-10' })?.offDays).toBe(0);
  });

  it('多胎は 98 日', () => {
    const p = maternityPrenatalPlan({ dueDate: '2026-06-30', leaveStart: '2026-04-01', multiple: true });
    expect(p?.windowStart).toBe('2026-03-25');
    expect(p?.windowDays).toBe(98);
    expect(p?.offDays).toBe(91);
  });

  it('読めない日付は null', () => {
    expect(maternityPrenatalPlan({ dueDate: '2026-02-30' })).toBeNull();
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', birthDate: 'x' })).toBeNull();
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', leaveStart: '2026-13-01' })).toBeNull();
    // 予定日が読めないのに出産日は読める・休み始めた日が月だけ —— どちらも数えない
    expect(maternityPrenatalPlan({ dueDate: '2026-02-30', birthDate: '2026-07-05' })).toBeNull();
    expect(maternityPrenatalPlan({ dueDate: '2026-06-30', leaveStart: '2026-06' })).toBeNull();
  });

  it('★ prenatalOffDays を渡すと、産前はその日数だけ支給する (0 から期間の日数まで)', () => {
    const r = maternityAllowance({ averageStandardMonthly: 300_000, prenatalOffDays: 21 });
    expect(r.prenatalDays).toBe(21);
    expect(r.paidDays).toBe(21 + 56);
    expect(r.total).toBe(6_667 * 77);
    expect(maternityAllowance({ averageStandardMonthly: 300_000, lateDays: 5, prenatalOffDays: 47 }).prenatalDays).toBe(47);
    expect(() => maternityAllowance({ averageStandardMonthly: 1, prenatalOffDays: 43 })).toThrow(/prenatalOffDays must be an integer in \[0, 42\]/);
    expect(() => maternityAllowance({ averageStandardMonthly: 1, prenatalOffDays: -1 })).toThrow(/prenatalOffDays/);
    // 境界の 0 (産前は 1 日も休まなかった) は通る
    expect(maternityAllowance({ averageStandardMonthly: 300_000, prenatalOffDays: 0 }).paidDays).toBe(56);
    expect(() => maternityAllowance({ averageStandardMonthly: 1, prenatalOffDays: 1.5 })).toThrow(/prenatalOffDays/);
  });
});


describe('早い復帰と途中の出勤 (2026-12-22)', () => {
  it('★ 産後に休んだ日数は、出産の翌日から復帰の前日まで (最大 56 日)', () => {
    // 7/5 出産 → 8/17 復帰: 7/6〜8/16 の 42 日 (6 週間)
    expect(maternityPostnatalOffDays('2026-07-05', '2026-08-17')).toBe(MATERNITY_NO_WORK_DAYS);
    expect(maternityPostnatalOffDays('2026-07-05', '2026-08-31')).toBe(56);
    expect(maternityPostnatalOffDays('2026-07-05', '2026-08-30')).toBe(55);
    expect(maternityPostnatalOffDays('2026-07-05', '2027-01-01')).toBe(56);
    expect(maternityPostnatalOffDays('2026-07-05', '2026-07-06')).toBe(0);
  });

  it('出産日以前の復帰と読めない日付は null', () => {
    expect(maternityPostnatalOffDays('2026-07-05', '2026-07-05')).toBeNull();
    expect(maternityPostnatalOffDays('2026-07-05', '2026-07-01')).toBeNull();
    expect(maternityPostnatalOffDays('2026-07-05', '2026-02-30')).toBeNull();
    expect(maternityPostnatalOffDays('x', '2026-07-05')).toBeNull();
  });

  it('★ 産後に休んだ日数と、途中で出勤した日数だけ支給する日数が減る', () => {
    const r = maternityAllowance({ averageStandardMonthly: 300_000, postnatalOffDays: 42, workedDays: 3 });
    expect(r).toMatchObject({ prenatalDays: 42, postnatalDays: 42, workedDays: 3, paidDays: 81, total: 6_667 * 81 });
    expect(maternityAllowance({ averageStandardMonthly: 300_000 }).workedDays).toBe(0);
    // 全部の日に出勤した・産後は 1 日も休まなかった —— 境目は通る
    expect(maternityAllowance({ averageStandardMonthly: 300_000, workedDays: 98 }).total).toBe(0);
    expect(maternityAllowance({ averageStandardMonthly: 300_000, postnatalOffDays: 0 }).paidDays).toBe(42);
  });

  it('範囲の外と整数でない日数は投げる', () => {
    expect(() => maternityAllowance({ averageStandardMonthly: 1, postnatalOffDays: 57 })).toThrow(new Error('maternityAllowance: postnatalOffDays must be an integer in [0, 56], got 57'));
    expect(() => maternityAllowance({ averageStandardMonthly: 1, postnatalOffDays: -1 })).toThrow(/postnatalOffDays/);
    expect(() => maternityAllowance({ averageStandardMonthly: 1, workedDays: 99 })).toThrow(new Error('maternityAllowance: workedDays must be an integer in [0, 98], got 99'));
    expect(() => maternityAllowance({ averageStandardMonthly: 1, prenatalOffDays: 10, postnatalOffDays: 42, workedDays: 53 })).toThrow(/\[0, 52\]/);
    expect(() => maternityAllowance({ averageStandardMonthly: 1, workedDays: 1.5 })).toThrow(/workedDays/);
  });
});
