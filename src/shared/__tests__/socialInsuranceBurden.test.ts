import { describe, expect, it } from 'vitest';
import { BURDEN_TITLES, burdenViews } from '../socialInsuranceBurden';
import { annualSocialInsuranceSplit } from '../payroll';
import { nationalHealthInsurance } from '../taxNationalHealthInsurance';
import { nationalPensionPremium } from '../taxNationalPension';

const split = annualSocialInsuranceSplit({ monthly: 300_000 });
const nhi = nationalHealthInsurance({ totalIncome: 4_000_000, members: 1 });
const pension = nationalPensionPremium({});

describe('burdenViews — 社会保険料を誰が払うかで 3 つに分ける', () => {
  it('並びは 会社 → 個人 (会社員) → 個人事業者', () => {
    expect(burdenViews(split, nhi, pension).map((v) => v.key)).toEqual(['company', 'employee', 'selfEmployed']);
    expect(burdenViews(split, nhi, pension).map((v) => v.title)).toEqual([
      BURDEN_TITLES.company, BURDEN_TITLES.employee, BURDEN_TITLES.selfEmployed,
    ]);
  });

  it('会社負担の合計は ⑮ の会社負担と一致し、7 項目を並べる', () => {
    const [company] = burdenViews(split, nhi, pension);
    if (!company?.ok) throw new Error('会社負担が出ない');
    expect(company.total).toBe(split.employer.total);
    expect(company.total).toBe(567_972);
    expect(company.monthly).toBe(47_331); // 567,972 / 12 = 47,331
    expect(company.rows.map((r) => r.amount)).toEqual([329_400, 180_000, 4_140, 30_600, 10_800, 12_960, 72]);
    expect(company.rows.map((r) => r.label)).toEqual([
      '厚生年金保険料 (半分)', '健康保険料 (半分)', '子ども・子育て支援金 (半分)', '雇用保険料 (事業主分)',
      '労災保険料 (全額)', '子ども・子育て拠出金 (全額)', '一般拠出金 (全額)',
    ]);
  });

  it('個人負担 (会社員) の合計は ⑮ の本人負担と一致し、労災と拠出金は含まない', () => {
    const [, employee] = burdenViews(split, nhi, pension);
    if (!employee?.ok) throw new Error('個人負担が出ない');
    expect(employee.total).toBe(split.employee.total);
    expect(employee.total).toBe(531_540);
    const employerOnly = /労災|拠出金/;
    // 針は会社負担の行には当たる (標本) —— 当たらない綴りで「無い」と言わないため。
    const [company] = burdenViews(split, nhi, pension);
    if (!company?.ok) throw new Error('会社負担が出ない');
    expect(company.rows.filter((r) => employerOnly.test(r.label))).toHaveLength(3);
    expect(employee.rows.filter((r) => employerOnly.test(r.label))).toHaveLength(0);
    expect(employee.monthly).toBe(44_295);
    expect(employee.rows.map((r) => r.label)).toEqual([
      '厚生年金保険料 (半分)', '健康保険料 (半分)', '子ども・子育て支援金 (半分)', '雇用保険料 (本人分)',
    ]);
  });

  it('個人事業者負担は国保の 4 区分と国民年金の合計', () => {
    const [, , self] = burdenViews(split, nhi, pension);
    if (!self?.ok) throw new Error('個人事業者負担が出ない');
    expect(self.total).toBe(nhi.total + pension.total);
    expect(self.total).toBe(444_700 + 215_040);
    expect(self.rows.map((r) => r.amount)).toEqual([nhi.medical, nhi.support, nhi.care, nhi.childSupport, pension.basePremium, pension.additionalPremium]);
    expect(self.rows.map((r) => r.label)).toEqual([
      '国民健康保険料 (医療分)', '国民健康保険料 (後期高齢者支援金分)', '国民健康保険料 (介護分)',
      '国民健康保険料 (子ども・子育て支援金分)', '国民年金保険料 (定額)', '付加保険料',
    ]);
    // 付加保険料を含める
    const withAdd = nationalPensionPremium({ withAdditional: true });
    const [, , s2] = burdenViews(split, nhi, withAdd);
    if (!s2?.ok) throw new Error('個人事業者負担が出ない');
    expect(s2.total - self.total).toBe(4_800);
  });

  it('⑮ が読めなければ会社と個人は理由つきで出さない (個人事業者はそのまま)', () => {
    const views = burdenViews(null, nhi, pension);
    expect(views[0]).toEqual({ key: 'company', title: '会社負担', ok: false, reason: '⑮ の入力が読めないため、計算していません。' });
    expect(views[1]).toEqual({ key: 'employee', title: '個人負担 (会社員・役員)', ok: false, reason: '⑮ の入力が読めないため、計算していません。' });
    expect(views[2]?.ok).toBe(true);
  });

  it('⑬ か ⑭ が読めなければ個人事業者は、読めない方を名指しして出さない', () => {
    const reason = (n: typeof nhi | null, p: typeof pension | null) => {
      const v = burdenViews(split, n, p)[2];
      return v && !v.ok ? v.reason : null;
    };
    expect(reason(null, pension)).toBe('⑬ の入力が読めないため、計算していません。');
    expect(reason(nhi, null)).toBe('⑭ の入力が読めないため、計算していません。');
    expect(reason(null, null)).toBe('⑬ と ⑭ の入力が読めないため、計算していません。');
    expect(burdenViews(split, null, pension)[2]).toMatchObject({ key: 'selfEmployed', title: '個人事業者負担', ok: false });
    expect(burdenViews(split, nhi, null)[0]?.ok).toBe(true);
  });

  it('説明の文がそれぞれの立場の性質を言う', () => {
    const views = burdenViews(split, nhi, pension);
    const notes = views.map((v) => (v.ok ? v.note : ''));
    expect(notes[0]).toContain('法定福利費');
    expect(notes[1]).toContain('天引き');
    expect(notes[2]).toContain('全額払う');
  });
});
