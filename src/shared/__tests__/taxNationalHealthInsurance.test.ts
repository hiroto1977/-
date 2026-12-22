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
  nhiJudgmentIncome,
  NHI_PENSION_SPECIAL_DEDUCTION,
  nationalHealthInsurance,
  nhiReductionRatio,
  DEFAULT_NHI_REDUCTION,
  NHI_REDUCTION_BASE,
  NHI_REDUCTION_EARNER_ADD,
  NHI_REDUCTION_FIVE_PER_MEMBER,
  NHI_REDUCTION_TWO_PER_MEMBER,
  type NationalHealthInsuranceInput,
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
      reduction: 0, householdRelief: 'none',
    });
  });

  it('40 歳未満 (age40to64 省略) は介護分 0', () => {
    const r = nationalHealthInsurance({ totalIncome: 4_300_000, members: 1 });
    expect(r).toEqual({ medical: 338_200, support: 125_900, care: 0, childSupport: 12_300, total: 476_400, reduction: 0, householdRelief: 'none' });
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
    const r = nationalHealthInsurance({ totalIncome: 2_000_000, members: 3, lowIncomeReduction: false });
    expect(r).toEqual({ medical: 260_700, support: 96_700, care: 0, childSupport: 9_800, total: 367_200, reduction: 0, householdRelief: 'none' });
  });

  it('18 歳未満の加入者は子ども・子育て支援金分の均等割だけが 0 になる', () => {
    // 3 人のうち 2 人が 18 歳未満: 子ども分 = 4,239 + 1,873 × 1 = 6,112 → 6,100
    const r = nationalHealthInsurance({ totalIncome: 2_000_000, members: 3, childrenUnder18: 2, lowIncomeReduction: false });
    expect(r).toEqual({ medical: 260_700, support: 96_700, care: 0, childSupport: 6_100, total: 363_500, reduction: 0, householdRelief: 'none' });
  });

  it('加入者が全員 18 歳未満なら子ども・子育て支援金分は所得割だけ', () => {
    // 4,239 → 4,200
    const r = nationalHealthInsurance({ totalIncome: 2_000_000, members: 2, childrenUnder18: 2, lowIncomeReduction: false });
    expect(r.childSupport).toBe(4_200);
  });

  it('総所得が基礎控除以下なら賦課基準額 0 で均等割のみ', () => {
    // 子ども分 1,873 → 1,800
    const r = nationalHealthInsurance({ totalIncome: 300_000, members: 1, lowIncomeReduction: false });
    expect(r).toEqual({ medical: 47_600, support: 17_600, care: 0, childSupport: 1_800, total: 67_000, reduction: 0, householdRelief: 'none' });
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
    expect(r).toEqual({ medical: 57_000, support: 28_500, care: 11_400, childSupport: 5_700, total: 102_600, reduction: 2, householdRelief: 'none' });
  });

  it('既定の限度額は 4 つの定数そのもの', () => {
    expect(DEFAULT_NHI_CAPS).toEqual({ medical: MEDICAL_CAP, support: SUPPORT_CAP, care: CARE_CAP, childSupport: CHILD_SUPPORT_CAP });
  });

  it('限度額と基礎控除を渡すと、それで頭打ち・控除する (区分ごとに取り違えない)', () => {
    const caps = { medical: 1_000, support: 2_000, care: 3_000, childSupport: 4_000 };
    const r = nationalHealthInsurance({ totalIncome: 50_000_000, members: 1, age40to64: true, caps });
    expect(r).toEqual({ medical: 1_000, support: 2_000, care: 3_000, childSupport: 4_000, total: 10_000, reduction: 0, householdRelief: 'none' });
    // 基礎控除 0: 子ども分 1,000,000 × 0.27% = 2,700 + 1,873 = 4,573 → 4,500
    const d = nationalHealthInsurance({ totalIncome: 1_000_000, members: 1, basicDeduction: 0, lowIncomeReduction: false });
    expect(d.childSupport).toBe(4_500);
  });

  it('★ 未就学児は医療分と支援金分の均等割が半分 (2026-12-21)', () => {
    // 3 人のうち 2 人が 18 歳未満・そのうち 1 人が未就学児 (軽減なし)
    //   医療分   117,907 + 47,600 × 2.5 = 236,907 → 236,900
    //   支援金分  43,960 + 17,600 × 2.5 =  87,960 →  87,900
    //   子ども分は今までどおり 6,100 (18 歳未満はもともと 0)
    const r = nationalHealthInsurance({
      totalIncome: 2_000_000,
      members: 3,
      childrenUnder18: 2,
      preschoolChildren: 1,
      lowIncomeReduction: false,
    });
    expect(r).toEqual({ medical: 236_900, support: 87_900, care: 0, childSupport: 6_100, total: 330_900, reduction: 0, householdRelief: 'none' });
  });

  it('★ 7 割軽減の世帯は、軽減後の均等割をさらに半分 (未就学児は 8.5 割の減額・横浜市の説明と一致)', () => {
    // 総所得 30 万・2 人 (1 人が未就学児): 7 割軽減 → 均等割 47,600 × 0.3 = 14,280
    //   医療分 = 14,280 × 1 + 14,280 × 0.5 = 21,420 → 21,400 (未就学児の分は 47,600 × 0.15 = 7,140 = 8.5 割の減額)
    const r = nationalHealthInsurance({ totalIncome: 300_000, members: 2, childrenUnder18: 1, preschoolChildren: 1 });
    expect(r.reduction).toBe(7);
    expect(r.medical).toBe(21_400);
    // 支援金分 17,600 × 0.3 = 5,280 → 5,280 × 1.5 = 7,920 → 7,900
    expect(r.support).toBe(7_900);
  });

  it('preschoolChildren は 0 から childrenUnder18 までの整数', () => {
    expect(() =>
      nationalHealthInsurance({ totalIncome: 1_000_000, members: 2, childrenUnder18: 1, preschoolChildren: 2 }),
    ).toThrow(/preschoolChildren must be an integer in \[0, childrenUnder18\]/);
    expect(() =>
      nationalHealthInsurance({ totalIncome: 1_000_000, members: 2, childrenUnder18: 1, preschoolChildren: -1 }),
    ).toThrow(/preschoolChildren/);
    expect(() =>
      nationalHealthInsurance({ totalIncome: 1_000_000, members: 2, childrenUnder18: 1, preschoolChildren: 0.5 }),
    ).toThrow(/preschoolChildren/);
    expect(() =>
      nationalHealthInsurance({ totalIncome: 1_000_000, members: 2, childrenUnder18: 1, preschoolChildren: 1 }),
    ).not.toThrow();
  });

  it('componentPremium の halfMembers は 0 から members までの整数', () => {
    const rate = { incomeRate: 0, perCapita: 1_000 };
    expect(componentPremium({ base: 0, members: 2, halfMembers: 1, rate, cap: 1e9 })).toBe(1_500);
    expect(componentPremium({ base: 0, members: 2, halfMembers: 2, rate, cap: 1e9 })).toBe(1_000);
    expect(() => componentPremium({ base: 0, members: 2, halfMembers: 3, rate, cap: 1e9 })).toThrow(/halfMembers/);
    expect(() => componentPremium({ base: 0, members: 2, halfMembers: -1, rate, cap: 1e9 })).toThrow(/halfMembers/);
    expect(() => componentPremium({ base: 0, members: 2, halfMembers: 0.5, rate, cap: 1e9 })).toThrow(/halfMembers/);
  });

  it('★ 軽減判定では 65 歳以上の人の年金所得から 1 人あたり最大 15 万円を引く (2026-12-21)', () => {
    expect(NHI_PENSION_SPECIAL_DEDUCTION).toBe(150_000);
    // 総所得 55 万・1 人: そのままなら 5 割 (43 万 < 55 万 ≦ 74 万)
    expect(nationalHealthInsurance({ totalIncome: 550_000, members: 1 }).reduction).toBe(5);
    // 全部が 65 歳以上の年金所得なら判定所得 40 万 → 7 割
    expect(nationalHealthInsurance({ totalIncome: 550_000, members: 1, over65PensionIncomes: [550_000] }).reduction).toBe(7);
    // 引くのは判定だけ —— 所得割の元 (賦課基準額) は変わらない
    const a = nationalHealthInsurance({ totalIncome: 550_000, members: 1, lowIncomeReduction: false });
    const b = nationalHealthInsurance({ totalIncome: 550_000, members: 1, lowIncomeReduction: false, over65PensionIncomes: [550_000] });
    expect(b).toEqual(a);
  });

  it('nhiJudgmentIncome: 1 人ずつ min(年金所得, 上限) を引く', () => {
    expect(nhiJudgmentIncome(1_000_000, [])).toBe(1_000_000);
    expect(nhiJudgmentIncome(1_000_000, [100_000, 300_000])).toBe(1_000_000 - 100_000 - 150_000);
    expect(nhiJudgmentIncome(1_000_000, [300_000], 200_000)).toBe(800_000);
    expect(nhiJudgmentIncome(300_000, [300_000])).toBe(150_000);
    expect(() => nhiJudgmentIncome(100_000, [200_000])).toThrow(/must not exceed totalIncome/);
    expect(() => nhiJudgmentIncome(100_000, [-1])).toThrow(/over65PensionIncomes/);
    expect(() => nhiJudgmentIncome(100_000, [Number.NaN])).toThrow(/over65PensionIncomes/);
    expect(() => nhiJudgmentIncome(-1, [])).toThrow(/totalIncome must be a finite number >= 0/);
    expect(() => nhiJudgmentIncome(Number.NaN, [])).toThrow(/totalIncome must be a finite number >= 0/);
    expect(() => nhiJudgmentIncome(100_000, [], -1)).toThrow(/specialDeduction/);
    // 境界の 0 はどれも通る (0 は読める値)
    expect(nhiJudgmentIncome(0, [])).toBe(0);
    expect(nhiJudgmentIncome(100_000, [0])).toBe(100_000);
    expect(nhiJudgmentIncome(100_000, [50_000], 0)).toBe(100_000);
  });

  it('★ 平等割の軽減 (特定世帯): 5 年は半額・次の 3 年は 4 分の 1 引き・介護分は対象外・7 割軽減は減らした後の額に掛かる (2026-12-22)', () => {
    const ph = 30_000;
    const zero = { incomeRate: 0, perCapita: 0, perHousehold: ph };
    const rates = { medical: zero, support: zero, care: zero, childSupport: zero };
    const run = (o: Partial<NationalHealthInsuranceInput>) =>
      nationalHealthInsurance({ totalIncome: 9_000_000, members: 1, age40to64: true, formerMembers: 1, rates, ...o });
    // 移った家族がいる 1 人の世帯 (既定は最初の 5 年)
    expect(run({})).toEqual({ medical: 15_000, support: 15_000, care: 30_000, childSupport: 15_000, total: 75_000, reduction: 0, householdRelief: 'half' });
    expect(run({ transferPhase: 'next3' })).toMatchObject({ medical: 22_500, support: 22_500, care: 30_000, childSupport: 22_500, householdRelief: 'quarter' });
    expect(run({ transferPhase: 'over8' })).toMatchObject({ medical: 30_000, childSupport: 30_000, householdRelief: 'none' });
    // 移った家族がいない・国保に 2 人残る世帯は対象外
    expect(run({ formerMembers: 0 })).toMatchObject({ medical: 30_000, householdRelief: 'none' });
    expect(run({ members: 2 })).toMatchObject({ medical: 30_000, householdRelief: 'none' });
    // 7 割軽減と重なる: 30,000 → 半額 15,000 → 3 割の 4,500 (介護分は 30,000 の 3 割 = 9,000)
    expect(run({ totalIncome: 0 })).toMatchObject({ medical: 4_500, support: 4_500, care: 9_000, childSupport: 4_500, reduction: 7 });
    // 鞍手町の公表額と同じ形: 23,100 円の 4 分の 3 = 17,325 円 (100 円未満は区分の合計で切り捨て)
    const town = { ...zero, perHousehold: 23_100 };
    expect(run({ transferPhase: 'next3', rates: { ...rates, medical: town } }).medical).toBe(17_300);
    // 移った人は 5 割・2 割の判定の人数にも数える (1 + 1 = 2 人)
    expect(run({ totalIncome: 430_000 + 310_000 * 2 }).reduction).toBe(5);
    expect(run({ totalIncome: 430_000 + 310_000 * 2, formerMembers: 0 }).reduction).toBe(0);
  });

  it('★ 平等割は 1 世帯に 1 回・軽減の割合で減り、未就学児の半分には掛からない (2026-12-21)', () => {
    const withHousehold = {
      ...DEFAULT_NHI_RATES,
      medical: { ...DEFAULT_NHI_RATES.medical, perHousehold: 30_000 },
    };
    const none = nationalHealthInsurance({ totalIncome: 2_000_000, members: 3, lowIncomeReduction: false });
    const with3 = nationalHealthInsurance({ totalIncome: 2_000_000, members: 3, lowIncomeReduction: false, rates: withHousehold });
    // 加入者が 3 人でも平等割は 30,000 円の 1 回だけ
    expect(with3.medical - none.medical).toBe(30_000);
    // 7 割軽減の世帯では平等割も 3 割に (30,000 × 0.3 = 9,000)
    const low = nationalHealthInsurance({ totalIncome: 300_000, members: 1, rates: withHousehold });
    const lowNone = nationalHealthInsurance({ totalIncome: 300_000, members: 1 });
    expect(low.reduction).toBe(7);
    expect(low.medical - lowNone.medical).toBe(9_000);
    // 未就学児の半分は均等割だけ —— 平等割の差は変わらない
    const pre = nationalHealthInsurance({ totalIncome: 2_000_000, members: 3, childrenUnder18: 1, preschoolChildren: 1, lowIncomeReduction: false });
    const preWith = nationalHealthInsurance({
      totalIncome: 2_000_000, members: 3, childrenUnder18: 1, preschoolChildren: 1, lowIncomeReduction: false, rates: withHousehold,
    });
    expect(preWith.medical - pre.medical).toBe(30_000);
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
    expect(() => nationalHealthInsurance({ totalIncome: 1_000_000, members: 2, childrenUnder18: -1 })).toThrow(
      /childrenUnder18 must be an integer in \[0, members\]/,
    );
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

describe('nhiReductionRatio — 低所得世帯の軽減 (令和8年度の基準)', () => {
  it('令和8年度の基準額 (43 万 / 10 万 / 31 万 / 57 万)', () => {
    expect(NHI_REDUCTION_BASE).toBe(430_000);
    expect(NHI_REDUCTION_EARNER_ADD).toBe(100_000);
    expect(NHI_REDUCTION_FIVE_PER_MEMBER).toBe(310_000);
    expect(NHI_REDUCTION_TWO_PER_MEMBER).toBe(570_000);
    expect(DEFAULT_NHI_REDUCTION).toEqual({ base: 430_000, earnerAdd: 100_000, fivePerMember: 310_000, twoPerMember: 570_000 });
  });

  it('1 人世帯: 43 万以下は 7 割・74 万以下は 5 割・100 万以下は 2 割・超えると 0', () => {
    const r = (judgmentIncome: number) => nhiReductionRatio({ judgmentIncome, members: 1 });
    expect(r(0)).toBe(7);
    expect(r(430_000)).toBe(7);
    expect(r(430_001)).toBe(5);
    expect(r(740_000)).toBe(5);
    expect(r(740_001)).toBe(2);
    expect(r(1_000_000)).toBe(2);
    expect(r(1_000_001)).toBe(0);
  });

  it('3 人世帯: 5 割は 136 万・2 割は 214 万まで (1 人あたりの額が人数倍)', () => {
    const r = (judgmentIncome: number) => nhiReductionRatio({ judgmentIncome, members: 3 });
    expect(r(1_360_000)).toBe(5);
    expect(r(1_360_001)).toBe(2);
    expect(r(2_140_000)).toBe(2);
    expect(r(2_140_001)).toBe(0);
  });

  it('給与所得者等は 2 人目から 1 人ごとに 10 万円を足す (0 人と 1 人は同じ)', () => {
    const r = (earners: number) => nhiReductionRatio({ judgmentIncome: 630_000, members: 1, earners });
    expect(r(0)).toBe(5);
    expect(r(1)).toBe(5);
    expect(r(2)).toBe(5); // 7 割の基準 53 万を超える
    expect(r(3)).toBe(7); // 7 割の基準 63 万ちょうど
    // 2 割の基準にも足す: 1 人・2 人の給与所得者 → 110 万
    expect(nhiReductionRatio({ judgmentIncome: 1_100_000, members: 1, earners: 2 })).toBe(2);
    expect(nhiReductionRatio({ judgmentIncome: 1_100_001, members: 1, earners: 2 })).toBe(0);
    // 5 割の基準にも足す: 74 + 10 = 84 万
    expect(nhiReductionRatio({ judgmentIncome: 840_000, members: 1, earners: 2 })).toBe(5);
    expect(nhiReductionRatio({ judgmentIncome: 840_001, members: 1, earners: 2 })).toBe(2);
  });

  it('後期高齢者医療へ移った同じ世帯の人も 5 割・2 割の人数に数える (7 割には数えない)', () => {
    expect(nhiReductionRatio({ judgmentIncome: 1_040_000, members: 1 })).toBe(0);
    expect(nhiReductionRatio({ judgmentIncome: 1_040_000, members: 1, formerMembers: 1 })).toBe(5);
    expect(nhiReductionRatio({ judgmentIncome: 1_570_000, members: 1, formerMembers: 1 })).toBe(2);
    expect(nhiReductionRatio({ judgmentIncome: 1_570_001, members: 1, formerMembers: 1 })).toBe(0);
    expect(nhiReductionRatio({ judgmentIncome: 430_001, members: 1, formerMembers: 5 })).toBe(5);
  });

  it('基準を渡すとそれで判定する (区分ごとに取り違えない)', () => {
    const thresholds = { base: 100, earnerAdd: 1_000, fivePerMember: 10_000, twoPerMember: 100_000 };
    const r = (judgmentIncome: number, earners = 0) => nhiReductionRatio({ judgmentIncome, members: 1, earners, thresholds });
    expect(r(100)).toBe(7);
    expect(r(101)).toBe(5);
    expect(r(10_100)).toBe(5);
    expect(r(10_101)).toBe(2);
    expect(r(100_100)).toBe(2);
    expect(r(100_101)).toBe(0);
    expect(r(1_100, 2)).toBe(7);
    expect(r(1_101, 2)).toBe(5);
  });

  it('基準が逆に置かれても 7 → 5 → 2 の順に当てる (軽い側へ倒れない)', () => {
    const thresholds = { ...DEFAULT_NHI_REDUCTION, fivePerMember: 600_000, twoPerMember: 100_000 };
    expect(nhiReductionRatio({ judgmentIncome: 1_000_000, members: 1, thresholds })).toBe(5);
  });

  it('入力が読めなければ throw', () => {
    expect(() => nhiReductionRatio({ judgmentIncome: -1, members: 1 })).toThrow(/judgmentIncome/);
    expect(() => nhiReductionRatio({ judgmentIncome: Number.NaN, members: 1 })).toThrow(/judgmentIncome/);
    expect(() => nhiReductionRatio({ judgmentIncome: 0, members: 0 })).toThrow(/members/);
    expect(() => nhiReductionRatio({ judgmentIncome: 0, members: 1.5 })).toThrow(/members/);
    expect(() => nhiReductionRatio({ judgmentIncome: 0, members: 1, formerMembers: -1 })).toThrow(/formerMembers/);
    expect(() => nhiReductionRatio({ judgmentIncome: 0, members: 1, formerMembers: 0.5 })).toThrow(/formerMembers/);
    expect(() => nhiReductionRatio({ judgmentIncome: 0, members: 1, earners: -1 })).toThrow(/earners/);
    expect(() => nhiReductionRatio({ judgmentIncome: 0, members: 1, earners: 1.5 })).toThrow(/earners/);
    for (const k of ['base', 'earnerAdd', 'fivePerMember', 'twoPerMember'] as const) {
      expect(() =>
        nhiReductionRatio({ judgmentIncome: 0, members: 1, thresholds: { ...DEFAULT_NHI_REDUCTION, [k]: -1 } }),
      ).toThrow(new RegExp(`thresholds\\.${k}`));
      expect(() =>
        nhiReductionRatio({ judgmentIncome: 0, members: 1, thresholds: { ...DEFAULT_NHI_REDUCTION, [k]: Number.POSITIVE_INFINITY } }),
      ).toThrow(new RegExp(`thresholds\\.${k}`));
    }
  });
});

describe('nationalHealthInsurance — 低所得世帯の軽減を均等割と平等割に当てる', () => {
  it('7 割軽減: 均等割が 3 割だけになる (40 万円・1 人)', () => {
    // 賦課基準額 0。医療 47,600×3/10 = 14,280 → 14,200 / 支援 5,280 → 5,200 / 子ども 561.9 → 500
    const r = nationalHealthInsurance({ totalIncome: 400_000, members: 1 });
    expect(r).toEqual({ medical: 14_200, support: 5_200, care: 0, childSupport: 500, total: 19_900, reduction: 7, householdRelief: 'none' });
  });

  it('5 割軽減 (74 万円・1 人・介護分あり): 所得割はそのまま、均等割だけ半分', () => {
    // 賦課基準額 310,000
    //   医療 23,281 + 23,800 = 47,081 → 47,000
    //   支援  8,680 +  8,800 = 17,480 → 17,400
    //   介護  7,533 +  8,900 = 16,433 → 16,400
    //   子ども  837 +    936.5 = 1,773.5 → 1,700
    const r = nationalHealthInsurance({ totalIncome: 740_000, members: 1, age40to64: true });
    expect(r).toEqual({ medical: 47_000, support: 17_400, care: 16_400, childSupport: 1_700, total: 82_500, reduction: 5, householdRelief: 'none' });
  });

  it('2 割軽減 (100 万円・1 人)', () => {
    // 賦課基準額 570,000
    //   医療 42,807 + 38,080 = 80,887 → 80,800
    //   支援 15,960 + 14,080 = 30,040 → 30,000
    //   子ども 1,539 + 1,498.4 = 3,037.4 → 3,000
    const r = nationalHealthInsurance({ totalIncome: 1_000_000, members: 1 });
    expect(r).toEqual({ medical: 80_800, support: 30_000, care: 0, childSupport: 3_000, total: 113_800, reduction: 2, householdRelief: 'none' });
  });

  it('基準を 1 円超えると軽減なし (100 万 1 円・1 人)', () => {
    const r = nationalHealthInsurance({ totalIncome: 1_000_001, members: 1 });
    expect(r.reduction).toBe(0);
    // 賦課基準額 570,001: 医療 42,807.07 + 47,600 = 90,407 → 90,400
    expect(r.medical).toBe(90_400);
  });

  it('lowIncomeReduction=false なら当てない (それでも判定の入力は検める)', () => {
    const r = nationalHealthInsurance({ totalIncome: 400_000, members: 1, lowIncomeReduction: false });
    expect(r).toEqual({ medical: 47_600, support: 17_600, care: 0, childSupport: 1_800, total: 67_000, reduction: 0, householdRelief: 'none' });
    expect(() => nationalHealthInsurance({ totalIncome: 400_000, members: 1, lowIncomeReduction: false, earners: -1 })).toThrow(/earners/);
  });

  it('給与所得者等の数・後期高齢者へ移った人数を判定へ渡す', () => {
    expect(nationalHealthInsurance({ totalIncome: 630_000, members: 1 }).reduction).toBe(5);
    expect(nationalHealthInsurance({ totalIncome: 630_000, members: 1, earners: 3 }).reduction).toBe(7);
    expect(nationalHealthInsurance({ totalIncome: 1_040_000, members: 1 }).reduction).toBe(0);
    expect(nationalHealthInsurance({ totalIncome: 1_040_000, members: 1, formerMembers: 1 }).reduction).toBe(5);
  });

  it('判定の基準を渡すとそれで判定する', () => {
    const reductionThresholds = { ...DEFAULT_NHI_REDUCTION, twoPerMember: 0, fivePerMember: 0 };
    expect(nationalHealthInsurance({ totalIncome: 1_000_000, members: 1, reductionThresholds }).reduction).toBe(0);
    expect(nationalHealthInsurance({ totalIncome: 430_000, members: 1, reductionThresholds }).reduction).toBe(7);
  });

  it('平等割も同じ割合で減らす', () => {
    const rate = { incomeRate: 0, perCapita: 0, perHousehold: 10_000 };
    const rates = { medical: rate, support: rate, care: rate, childSupport: rate };
    const at = (totalIncome: number) => nationalHealthInsurance({ totalIncome, members: 1, age40to64: true, rates });
    expect(at(400_000).medical).toBe(3_000); // 7 割
    expect(at(740_000).support).toBe(5_000); // 5 割
    expect(at(1_000_000).care).toBe(8_000); // 2 割
    expect(at(1_000_001).childSupport).toBe(10_000); // なし
  });

  it('18 歳未満の子ども・子育て支援金分は軽減の前から 0 のまま', () => {
    // 2 人 (1 人が 18 歳未満)・30 万円 → 7 割。子ども分 = 1,873 × 3/10 × 1 = 561.9 → 500
    const r = nationalHealthInsurance({ totalIncome: 300_000, members: 2, childrenUnder18: 1 });
    expect(r.reduction).toBe(7);
    expect(r.childSupport).toBe(500);
  });
});
