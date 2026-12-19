import { describe, it, expect } from 'vitest';
import {
  MEDICAL_CAP,
  SUPPORT_CAP,
  CARE_CAP,
  CHILD_SUPPORT_CAP,
  NHI_BASIC_DEDUCTION,
  DEFAULT_NHI_RATES,
  DEFAULT_NHI_CAPS,
  assessmentBase,
  componentPremium,
  nationalHealthInsurance,
  type NhiComponentRate,
} from '../taxNationalHealthInsurance';

describe('国民健康保険料 — 定数', () => {
  it('医療分の賦課限度額は 67 万円 (令和8年度)', () => {
    expect(MEDICAL_CAP).toBe(670_000);
  });

  it('後期高齢者支援金分の賦課限度額は 26 万円 (令和8年度)', () => {
    expect(SUPPORT_CAP).toBe(260_000);
  });

  it('子ども・子育て支援金分の賦課限度額は 3 万円 (令和8年度から)', () => {
    expect(CHILD_SUPPORT_CAP).toBe(30_000);
  });

  it('介護分の賦課限度額は 17 万円', () => {
    expect(CARE_CAP).toBe(170_000);
  });

  it('基礎控除は 43 万円', () => {
    expect(NHI_BASIC_DEDUCTION).toBe(430_000);
  });

  it('既定料率は令和8年度 特別区の基準保険料率 (4 区分・平等割なし)', () => {
    expect(DEFAULT_NHI_RATES).toEqual({
      medical: { incomeRate: 0.0751, perCapita: 47_600 },
      support: { incomeRate: 0.028, perCapita: 17_600 },
      care: { incomeRate: 0.0243, perCapita: 17_800 },
      // 均等割 1,800 円 + 18 歳以上の均等割 73 円
      childSupport: { incomeRate: 0.0027, perCapita: 1_873 },
    });
  });
});

describe('assessmentBase — 賦課基準額 = max(総所得 − 43万, 0)', () => {
  it('総所得が基礎控除を上回ると差額を返す', () => {
    expect(assessmentBase(4_300_000)).toBe(3_870_000);
  });

  it('総所得が基礎控除ちょうどなら 0', () => {
    expect(assessmentBase(430_000)).toBe(0);
  });

  it('総所得が基礎控除を 1 円上回ると 1', () => {
    expect(assessmentBase(430_001)).toBe(1);
  });

  it('総所得が基礎控除未満なら 0 (負にならない)', () => {
    expect(assessmentBase(300_000)).toBe(0);
  });

  it('総所得 0 なら 0', () => {
    expect(assessmentBase(0)).toBe(0);
  });

  it('負の総所得は throw', () => {
    expect(() => assessmentBase(-1)).toThrow(/totalIncome must be a finite number >= 0/);
  });

  it('NaN の総所得は throw', () => {
    expect(() => assessmentBase(Number.NaN)).toThrow(/finite/);
  });

  it('基礎控除を渡すとその額を引く', () => {
    expect(assessmentBase(1_000_000, 100_000)).toBe(900_000);
    expect(assessmentBase(1_000_000, 0)).toBe(1_000_000);
  });

  it('基礎控除が負・非有限だと throw', () => {
    expect(() => assessmentBase(1_000_000, -1)).toThrow(/basicDeduction must be a finite number >= 0/);
    expect(() => assessmentBase(1_000_000, Number.NaN)).toThrow(/basicDeduction/);
  });

  it('Infinity の総所得は throw', () => {
    expect(() => assessmentBase(Number.POSITIVE_INFINITY)).toThrow(/finite/);
  });
});

describe('componentPremium — 1 区分の保険料', () => {
  const flatRate: NhiComponentRate = { incomeRate: 0.1, perCapita: 0, perHousehold: 0 };

  it('所得割 + 均等割 + 平等割を合算する', () => {
    // 賦課基準額 1,000,000 × 0.0726 = 72,600 + 均等割 45,000 + 平等割 25,000 = 142,600
    const rate: NhiComponentRate = { incomeRate: 0.0726, perCapita: 45_000, perHousehold: 25_000 };
    expect(componentPremium({ base: 1_000_000, members: 1, rate, cap: MEDICAL_CAP })).toBe(142_600);
  });

  it('均等割は加入者数に比例する', () => {
    // base 0, perCapita 1,000 × members 3 = 3,000 (平等割なし)
    const rate: NhiComponentRate = { incomeRate: 0, perCapita: 1_000 };
    expect(componentPremium({ base: 0, members: 3, rate, cap: MEDICAL_CAP })).toBe(3_000);
  });

  it('平等割は世帯あたり 1 回のみ加算される (加入者数に依らない)', () => {
    // base 0, perCapita 100 × 2 = 200, perHousehold 50 -> 250 -> 100円未満切捨 200
    const rate: NhiComponentRate = { incomeRate: 0, perCapita: 100, perHousehold: 50 };
    expect(componentPremium({ base: 0, members: 2, rate, cap: MEDICAL_CAP })).toBe(200);
  });

  it('平等割 (perHousehold) 省略時は 0 として扱う', () => {
    // base 0, perCapita 5,000 × 1 = 5,000 (perHousehold なし)
    const rate: NhiComponentRate = { incomeRate: 0, perCapita: 5_000 };
    expect(componentPremium({ base: 0, members: 1, rate, cap: MEDICAL_CAP })).toBe(5_000);
  });

  it('100 円未満を切り捨てる', () => {
    // base 12,345 × 1 = 12,345 -> 12,300
    const rate: NhiComponentRate = { incomeRate: 1, perCapita: 0 };
    expect(componentPremium({ base: 12_345, members: 1, rate, cap: 99_999_999 })).toBe(12_300);
  });

  it('賦課限度額の直下では頭打ちしない', () => {
    // base 6,499,000 × 0.1 = 649,900 < 650,000
    expect(componentPremium({ base: 6_499_000, members: 1, rate: flatRate, cap: 650_000 })).toBe(649_900);
  });

  it('賦課限度額ちょうどでは限度額を返す', () => {
    // base 6,500,000 × 0.1 = 650,000 == cap
    expect(componentPremium({ base: 6_500_000, members: 1, rate: flatRate, cap: 650_000 })).toBe(650_000);
  });

  it('賦課限度額を超えると限度額で頭打ちする', () => {
    // base 7,000,000 × 0.1 = 700,000 > cap -> 650,000
    expect(componentPremium({ base: 7_000_000, members: 1, rate: flatRate, cap: 650_000 })).toBe(650_000);
  });

  it('賦課限度額 0 では常に 0 を返す (cap=0 は throw でなく頭打ち)', () => {
    const rate: NhiComponentRate = { incomeRate: 0.1, perCapita: 5_000, perHousehold: 100 };
    expect(componentPremium({ base: 1_000_000, members: 1, rate, cap: 0 })).toBe(0);
  });

  it('賦課基準額 0 で均等割・平等割のみ', () => {
    const rate: NhiComponentRate = { incomeRate: 0.5, perCapita: 7_000, perHousehold: 3_000 };
    // base 0 -> 所得割 0, 均等割 7,000, 平等割 3,000 = 10,000
    expect(componentPremium({ base: 0, members: 1, rate, cap: MEDICAL_CAP })).toBe(10_000);
  });

  it('base が負だと throw', () => {
    expect(() => componentPremium({ base: -1, members: 1, rate: flatRate, cap: 650_000 })).toThrow(/base must be a finite number >= 0/);
  });

  it('base が非有限だと throw', () => {
    expect(() => componentPremium({ base: Number.NaN, members: 1, rate: flatRate, cap: 650_000 })).toThrow(/base/);
  });

  it('members 0 は均等割 0 (所得割だけ)', () => {
    const rate: NhiComponentRate = { incomeRate: 0.1, perCapita: 5_000 };
    expect(componentPremium({ base: 10_000, members: 0, rate, cap: 650_000 })).toBe(1_000);
  });

  it('members が負だと throw', () => {
    expect(() => componentPremium({ base: 0, members: -1, rate: flatRate, cap: 650_000 })).toThrow(/members must be an integer >= 0/);
  });

  it('members が非整数だと throw', () => {
    expect(() => componentPremium({ base: 0, members: 1.5, rate: flatRate, cap: 650_000 })).toThrow(/members must be an integer >= 0/);
  });

  it('incomeRate が負だと throw', () => {
    expect(() => componentPremium({ base: 0, members: 1, rate: { incomeRate: -0.1, perCapita: 0 }, cap: 650_000 })).toThrow(/incomeRate must be a finite number >= 0/);
  });

  it('incomeRate が非有限だと throw', () => {
    expect(() => componentPremium({ base: 0, members: 1, rate: { incomeRate: Number.NaN, perCapita: 0 }, cap: 650_000 })).toThrow(/incomeRate/);
  });

  it('perCapita が負だと throw', () => {
    expect(() => componentPremium({ base: 0, members: 1, rate: { incomeRate: 0, perCapita: -1 }, cap: 650_000 })).toThrow(/perCapita must be a finite number >= 0/);
  });

  it('perCapita が非有限だと throw', () => {
    expect(() => componentPremium({ base: 0, members: 1, rate: { incomeRate: 0, perCapita: Number.POSITIVE_INFINITY }, cap: 650_000 })).toThrow(/perCapita/);
  });

  it('perHousehold が負だと throw', () => {
    expect(() => componentPremium({ base: 0, members: 1, rate: { incomeRate: 0, perCapita: 0, perHousehold: -1 }, cap: 650_000 })).toThrow(/perHousehold must be a finite number >= 0/);
  });

  it('perHousehold が非有限だと throw', () => {
    expect(() => componentPremium({ base: 0, members: 1, rate: { incomeRate: 0, perCapita: 0, perHousehold: Number.NaN }, cap: 650_000 })).toThrow(/perHousehold/);
  });

  it('cap が負だと throw', () => {
    expect(() => componentPremium({ base: 0, members: 1, rate: flatRate, cap: -1 })).toThrow(/cap must be a finite number >= 0/);
  });

  it('cap が非有限だと throw', () => {
    expect(() => componentPremium({ base: 0, members: 1, rate: flatRate, cap: Number.NaN })).toThrow(/cap/);
  });
});

describe('nationalHealthInsurance — 4 区分合算 (令和8年度 特別区の基準)', () => {
  // 賦課基準額 = 4,300,000 − 430,000 = 3,870,000
  //   医療分   3,870,000 × 7.51% = 290,637 + 47,600 = 338,237 → 338,200
  //   支援金分 3,870,000 × 2.80% = 108,360 + 17,600 = 125,960 → 125,900
  //   介護分   3,870,000 × 2.43% =  94,041 + 17,800 = 111,841 → 111,800
  //   子ども分 3,870,000 × 0.27% =  10,449 +  1,873 =  12,322 →  12,300
  it('40〜64 歳 (介護分あり) の内訳と合計', () => {
    const r = nationalHealthInsurance({ totalIncome: 4_300_000, members: 1, age40to64: true });
    expect(r).toEqual({
      medical: 338_200,
      support: 125_900,
      care: 111_800,
      childSupport: 12_300,
      total: 588_200,
    });
  });

  it('40 歳未満 (age40to64 省略) は介護分 0', () => {
    const r = nationalHealthInsurance({ totalIncome: 4_300_000, members: 1 });
    expect(r).toEqual({ medical: 338_200, support: 125_900, care: 0, childSupport: 12_300, total: 476_400 });
  });

  it('age40to64=false を明示しても介護分 0', () => {
    const r = nationalHealthInsurance({ totalIncome: 4_300_000, members: 1, age40to64: false });
    expect(r.care).toBe(0);
    expect(r.total).toBe(476_400);
  });

  // 賦課基準額 = 2,000,000 − 430,000 = 1,570,000
  //   医療分   117,907 + 47,600 × 3 = 260,707 → 260,700
  //   支援金分  43,960 + 17,600 × 3 =  96,760 →  96,700
  //   子ども分   4,239 +  1,873 × 3 =   9,858 →   9,800
  it('複数加入者では均等割が人数倍になる', () => {
    const r = nationalHealthInsurance({ totalIncome: 2_000_000, members: 3 });
    expect(r).toEqual({ medical: 260_700, support: 96_700, care: 0, childSupport: 9_800, total: 367_200 });
  });

  it('18 歳未満の加入者は子ども・子育て支援金分の均等割だけが 0 になる', () => {
    // 3 人のうち 2 人が 18 歳未満: 子ども分 = 4,239 + 1,873 × 1 = 6,112 → 6,100
    const r = nationalHealthInsurance({ totalIncome: 2_000_000, members: 3, childrenUnder18: 2 });
    expect(r).toEqual({ medical: 260_700, support: 96_700, care: 0, childSupport: 6_100, total: 363_500 });
  });

  it('加入者が全員 18 歳未満なら子ども・子育て支援金分は所得割だけ', () => {
    // 4,239 → 4,200
    const r = nationalHealthInsurance({ totalIncome: 2_000_000, members: 2, childrenUnder18: 2 });
    expect(r.childSupport).toBe(4_200);
  });

  it('総所得が基礎控除以下なら賦課基準額 0 で均等割のみ', () => {
    // 子ども分 1,873 → 1,800
    const r = nationalHealthInsurance({ totalIncome: 300_000, members: 1 });
    expect(r).toEqual({ medical: 47_600, support: 17_600, care: 0, childSupport: 1_800, total: 67_000 });
  });

  it('高所得では各区分が賦課限度額で頭打ちする (合計 113 万円)', () => {
    const r = nationalHealthInsurance({ totalIncome: 50_000_000, members: 1, age40to64: true });
    expect(r.medical).toBe(MEDICAL_CAP);
    expect(r.support).toBe(SUPPORT_CAP);
    expect(r.care).toBe(CARE_CAP);
    expect(r.childSupport).toBe(CHILD_SUPPORT_CAP);
    expect(r.total).toBe(1_130_000);
  });

  it('独自の料率テーブルを渡せる', () => {
    const rates = {
      medical: { incomeRate: 0.1, perCapita: 0, perHousehold: 0 },
      support: { incomeRate: 0.05, perCapita: 0, perHousehold: 0 },
      care: { incomeRate: 0.02, perCapita: 0, perHousehold: 0 },
      childSupport: { incomeRate: 0.01, perCapita: 0, perHousehold: 0 },
    };
    // base = 1,000,000 - 430,000 = 570,000
    // medical 57,000 / support 28,500 / care 11,400 / childSupport 5,700
    const r = nationalHealthInsurance({ totalIncome: 1_000_000, members: 1, age40to64: true, rates });
    expect(r).toEqual({ medical: 57_000, support: 28_500, care: 11_400, childSupport: 5_700, total: 102_600 });
  });

  it('既定の限度額は 4 つの定数そのもの', () => {
    expect(DEFAULT_NHI_CAPS).toEqual({ medical: MEDICAL_CAP, support: SUPPORT_CAP, care: CARE_CAP, childSupport: CHILD_SUPPORT_CAP });
  });

  it('限度額と基礎控除を渡すと、それで頭打ち・控除する (区分ごとに取り違えない)', () => {
    const caps = { medical: 1_000, support: 2_000, care: 3_000, childSupport: 4_000 };
    const r = nationalHealthInsurance({ totalIncome: 50_000_000, members: 1, age40to64: true, caps });
    expect(r).toEqual({ medical: 1_000, support: 2_000, care: 3_000, childSupport: 4_000, total: 10_000 });
    // 基礎控除 0: 子ども分 1,000,000 × 0.27% = 2,700 + 1,873 = 4,573 → 4,500
    const d = nationalHealthInsurance({ totalIncome: 1_000_000, members: 1, basicDeduction: 0 });
    expect(d.childSupport).toBe(4_500);
  });

  it('childrenUnder18 が加入者数を超えると throw', () => {
    expect(() => nationalHealthInsurance({ totalIncome: 1_000_000, members: 2, childrenUnder18: 3 })).toThrow(
      /childrenUnder18 must be an integer in \[0, members\]/,
    );
  });

  it('childrenUnder18 が加入者数ちょうどなら通る', () => {
    expect(() => nationalHealthInsurance({ totalIncome: 1_000_000, members: 2, childrenUnder18: 2 })).not.toThrow();
  });

  it('childrenUnder18 が負・非整数だと throw', () => {
    expect(() => nationalHealthInsurance({ totalIncome: 1_000_000, members: 2, childrenUnder18: -1 })).toThrow(/childrenUnder18/);
    expect(() => nationalHealthInsurance({ totalIncome: 1_000_000, members: 2, childrenUnder18: 0.5 })).toThrow(/childrenUnder18/);
  });

  it('負の総所得は throw', () => {
    expect(() => nationalHealthInsurance({ totalIncome: -1, members: 1 })).toThrow(/totalIncome must be a finite number >= 0/);
  });

  it('非有限の総所得は throw', () => {
    expect(() => nationalHealthInsurance({ totalIncome: Number.NaN, members: 1 })).toThrow(/finite/);
  });

  it('members が 1 未満は throw', () => {
    expect(() => nationalHealthInsurance({ totalIncome: 1_000_000, members: 0 })).toThrow(/members must be an integer >= 1/);
  });

  it('members が非整数は throw', () => {
    expect(() => nationalHealthInsurance({ totalIncome: 1_000_000, members: 2.5 })).toThrow(/members must be an integer >= 1/);
  });
});
