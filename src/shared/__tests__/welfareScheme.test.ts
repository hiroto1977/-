import { describe, it, expect } from 'vitest';
import {
  monthlyCompensation,
  solveGrossForTakeHome,
  designWelfareScheme,
  DEFAULT_WELFARE_RATES,
  solveGrossForTakeHomeChecked,
  MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN,
  MEAL_SUBSIDY_SELF_PAY_RATIO,
  NIGHT_MEAL_CASH_TAX_FREE_LIMIT_YEN,
  mealSubsidyVerdict,
  type WelfareSchemeInput,
} from '../welfareScheme';

describe('monthlyCompensation', () => {
  it('0 / 負の額面は全 0', () => {
    expect(monthlyCompensation(0)).toEqual({
      gross: 0,
      employeeSocialInsurance: 0,
      incomeTax: 0,
      residentTax: 0,
      takeHome: 0,
      employerSocialInsurance: 0,
    });
    expect(monthlyCompensation(-100).takeHome).toBe(0);
  });

  it('手取りは額面より小さい (控除がある)', () => {
    const c = monthlyCompensation(400_000);
    expect(c.takeHome).toBeLessThan(c.gross);
    expect(c.takeHome).toBeGreaterThan(0);
    expect(c.employeeSocialInsurance).toBeGreaterThan(0);
    expect(c.incomeTax).toBeGreaterThan(0);
    expect(c.residentTax).toBeGreaterThan(0);
  });

  it('takeHome = gross − 社保 − 所得税 − 住民税', () => {
    const c = monthlyCompensation(500_000);
    expect(c.takeHome).toBe(c.gross - c.employeeSocialInsurance - c.incomeTax - c.residentTax);
  });

  it('介護保険 (40歳以上) は社保が増え手取りが減る', () => {
    const without = monthlyCompensation(400_000, false);
    const withCare = monthlyCompensation(400_000, true);
    expect(withCare.employeeSocialInsurance).toBeGreaterThan(without.employeeSocialInsurance);
    expect(withCare.takeHome).toBeLessThan(without.takeHome);
  });

  it('額面が高いほど手取りも高い (単調増加)', () => {
    expect(monthlyCompensation(600_000).takeHome).toBeGreaterThan(
      monthlyCompensation(300_000).takeHome,
    );
  });

  it('会社負担社保 > 0 (額面 > 0 のとき)', () => {
    expect(monthlyCompensation(400_000).employerSocialInsurance).toBeGreaterThan(0);
  });
});

describe('solveGrossForTakeHome', () => {
  it('0 以下の目標は 0', () => {
    expect(solveGrossForTakeHome(0)).toBe(0);
    expect(solveGrossForTakeHome(-1)).toBe(0);
  });

  it('逆算した額面の手取りが目標にほぼ一致する', () => {
    const gross = solveGrossForTakeHome(300_000);
    expect(monthlyCompensation(gross).takeHome).toBeCloseTo(300_000, -1); // ±10円
  });

  it('目標が大きいほど必要額面も大きい', () => {
    expect(solveGrossForTakeHome(400_000)).toBeGreaterThan(solveGrossForTakeHome(250_000));
  });
});

describe('designWelfareScheme', () => {
  // **年分を固定する。** 既定は現在の年なので、渡さないと暦が変わった日に
  // 厳密値の検査が理由もなく落ちる (基礎控除の段階が年分で変わるため)。
  const input = {
    taxYear: 2026,
    targetFreeCash: 265_000,
    rentTotal: 80_000,
    rentCompanyShare: 70_000,
    mealTotal: 15_000,
    mealCompanyShare: 7_500,
    childcare: 50_000,
    ecPoints: 30_000,
  };

  it('両シナリオの手元残りが目標にほぼ一致する', () => {
    const r = designWelfareScheme(input);
    expect(r.normal.freeCash).toBeCloseTo(265_000, -2);
    expect(r.scheme.freeCash).toBeCloseTo(265_000, -2);
  });

  it('スキームは額面・社保・税が通常より低い', () => {
    const r = designWelfareScheme(input);
    expect(r.scheme.gross).toBeLessThan(r.normal.gross);
    expect(r.scheme.employeeSocialInsurance).toBeLessThan(r.normal.employeeSocialInsurance);
    expect(r.scheme.tax).toBeLessThan(r.normal.tax);
  });

  it('スキームは現物価値の分だけ従業員の実質手元残りが増える', () => {
    const r = designWelfareScheme(input);
    expect(r.scheme.inKindValue).toBe(70_000 + 7_500 + 50_000 + 30_000);
    expect(r.scheme.employeeRealValue).toBeGreaterThan(r.normal.employeeRealValue);
    expect(r.diff.employeeRealValue).toBeGreaterThan(0);
  });

  it('スキームは会社の総コストが低い', () => {
    const r = designWelfareScheme(input);
    expect(r.scheme.companyTotalCost).toBeLessThan(r.normal.companyTotalCost);
    expect(r.diff.companyTotalCost).toBeLessThan(0);
  });

  it('天引きは社宅・食事の自己負担分', () => {
    const r = designWelfareScheme(input);
    expect(r.scheme.payrollDeduction).toBe(10_000 + 7_500); // rentSelf 1万 + mealSelf 7.5千
    expect(r.normal.payrollDeduction).toBe(0);
  });

  it('差額の符号が正しい (額面・社保・税は減、実質価値は増、会社コストは減)', () => {
    const r = designWelfareScheme(input);
    expect(r.diff.gross).toBeLessThan(0);
    expect(r.diff.employeeSocialInsurance).toBeLessThan(0);
    expect(r.diff.tax).toBeLessThan(0);
    expect(r.diff.employeeRealValue).toBeGreaterThan(0);
    expect(r.diff.companyTotalCost).toBeLessThan(0);
  });

  // --- 厳密値テスト (算術変異の撃墜: 各計算式を実値で固定) ---
  it('monthlyCompensation の厳密値 (扶養なし基礎控除のみ)', () => {
    expect(monthlyCompensation(400_000, false, undefined, 2026)).toEqual({
      gross: 400_000,
      employeeSocialInsurance: 60_486,
      incomeTax: 6_951,
      residentTax: 19_116,
      takeHome: 313_447,
      // 会社負担は人件費の会社負担総額と同じ計算 —— 拠出金 1,476・支援金 471・一般拠出金 8 を含む (2026-12-19)。
      employerSocialInsurance: 64_570,
    });
    expect(monthlyCompensation(500_000, true, undefined, 2026)).toEqual({
      gross: 500_000,
      employeeSocialInsurance: 77_875,
      incomeTax: 11_996,
      residentTax: 25_375,
      takeHome: 384_754,
      employerSocialInsurance: 82_935,
    });
  });

  it('designWelfareScheme の厳密値 (各内訳を実値で固定)', () => {
    const r = designWelfareScheme(input);
    expect(r.normal).toEqual({
      gross: 580_718,
      employeeSocialInsurance: 87_066,
      tax: 53_652,
      payrollDeduction: 0,
      netPaid: 440_000,
      freeCash: 265_000,
      inKindValue: 0,
      employeeRealValue: 265_000,
      companyTotalCost: 673_694,
      // 要件を満たす食事補助なので課税現物は 0 (パス 228 で足した欄)。
      taxableInKind: 0,
      // 目標手元残りに届いた筋書き (パス 103 で足した欄)。
      reachedTarget: true,
    });
    expect(r.scheme).toEqual({
      gross: 357_706,
      employeeSocialInsurance: 53_142,
      tax: 22_064,
      payrollDeduction: 17_500,
      netPaid: 265_000,
      freeCash: 265_000,
      inKindValue: 157_500,
      employeeRealValue: 422_500,
      companyTotalCost: 571_976,
      // 要件を満たす食事補助なので課税現物は 0 (パス 228 で足した欄)。
      taxableInKind: 0,
      // 目標手元残りに届いた筋書き (パス 103 で足した欄)。
      reachedTarget: true,
    });
    expect(r.diff).toEqual({
      gross: -223_012,
      employeeSocialInsurance: -33_924,
      tax: -31_588,
      employeeRealValue: 157_500,
      companyTotalCost: -101_718,
    });
  });

  it('withCare 既定は false (省略時 = false、true とは異なる)', () => {
    const omitted = designWelfareScheme(input);
    const explicitFalse = designWelfareScheme({ ...input, withCare: false });
    const explicitTrue = designWelfareScheme({ ...input, withCare: true });
    expect(omitted.scheme.gross).toBe(explicitFalse.scheme.gross);
    expect(explicitTrue.scheme.employeeSocialInsurance).not.toBe(
      explicitFalse.scheme.employeeSocialInsurance,
    );
  });

  it('会社負担が全くない設定では両シナリオがほぼ等価', () => {
    const noBenefit = {
      targetFreeCash: 250_000,
      rentTotal: 0,
      rentCompanyShare: 0,
      mealTotal: 0,
      mealCompanyShare: 0,
      childcare: 0,
      ecPoints: 0,
    };
    const r = designWelfareScheme(noBenefit);
    expect(r.scheme.inKindValue).toBe(0);
    expect(r.diff.gross).toBeCloseTo(0, -2);
  });

  it('扶養控除・青色申告特別控除・配偶者控除を指定しない場合 deductions は全 0', () => {
    const r = designWelfareScheme(input);
    expect(r.deductions).toEqual({
      dependent: { incomeTax: 0, residentTax: 0 },
      blue: 0,
      // 配偶者を指定していないので 0。**「所得 0 の配偶者が居る」とは違う。**
      spouse: { incomeTax: 0, residentTax: 0 },
      total: { incomeTax: 0, residentTax: 0 },
    });
  });
});

/*
 * 配偶者控除・配偶者特別控除。
 *
 * 免責文には長らく「配偶者控除・生命保険料控除等は未反映」と書いてあった。
 * 配偶者控除は額の大きい控除 (最大 38 万円・老人なら 48 万円) で、
 * 入れないと試算が実態から離れる。
 */
describe('配偶者控除・配偶者特別控除', () => {
  const baseInput: WelfareSchemeInput = {
    targetFreeCash: 265_000,
    rentTotal: 80_000,
    rentCompanyShare: 70_000,
    mealTotal: 15_000,
    mealCompanyShare: 7_500,
    childcare: 50_000,
    ecPoints: 30_000,
  };
  const withSpouse = (over: Partial<WelfareSchemeInput> = {}): WelfareSchemeInput => ({
    ...baseInput,
    taxYear: 2026,
    ...over,
  });

  it('配偶者なし (未指定) と「所得 0 の配偶者あり」を取り違えない', () => {
    const none = designWelfareScheme(withSpouse());
    const zero = designWelfareScheme(withSpouse({ spouseIncome: 0 }));
    expect(none.deductions.spouse).toEqual({ incomeTax: 0, residentTax: 0 });
    expect(zero.deductions.spouse).toEqual({ incomeTax: 380_000, residentTax: 330_000 });
  });

  it('老人控除対象配偶者は満額が増える', () => {
    const r = designWelfareScheme(withSpouse({ spouseIncome: 0, spouseElderly: true }));
    expect(r.deductions.spouse).toEqual({ incomeTax: 480_000, residentTax: 380_000 });
  });

  it('total に合算される', () => {
    const r = designWelfareScheme(withSpouse({ spouseIncome: 0 }));
    expect(r.deductions.total).toEqual({ incomeTax: 380_000, residentTax: 330_000 });
  });

  it('扶養控除・青色申告特別控除と足し合わさる', () => {
    const r = designWelfareScheme(
      withSpouse({ spouseIncome: 0, dependents: ['general'], blueDeduction: 650_000 }),
    );
    expect(r.deductions.total).toEqual({
      incomeTax: 380_000 + 380_000 + 650_000,
      residentTax: 330_000 + 330_000 + 650_000,
    });
  });

  it('控除が増えれば必要な額面は下がる (両シナリオとも)', () => {
    const none = designWelfareScheme(withSpouse());
    const zero = designWelfareScheme(withSpouse({ spouseIncome: 0 }));
    expect(zero.normal.gross).toBeLessThan(none.normal.gross);
    expect(zero.scheme.gross).toBeLessThan(none.scheme.gross);
    // 手元残りは両方とも目標どおりに保たれる。
    expect(zero.normal.freeCash).toBe(baseInput.targetFreeCash);
    expect(zero.scheme.freeCash).toBe(baseInput.targetFreeCash);
  });

  it('年分で境目が動く — 合計所得 60 万円の配偶者', () => {
    // 令和8年分 (62 万円以下) は配偶者控除の満額、令和6年分 (48 万円以下) は
    // 配偶者特別控除の表に落ちる。老人区分の差でそれが見える。
    const r8 = designWelfareScheme(
      withSpouse({ spouseIncome: 600_000, spouseElderly: true, taxYear: 2026 }),
    );
    const r6 = designWelfareScheme(
      withSpouse({ spouseIncome: 600_000, spouseElderly: true, taxYear: 2024 }),
    );
    expect(r8.deductions.spouse.incomeTax).toBe(480_000);
    expect(r6.deductions.spouse.incomeTax).toBe(380_000);
  });

  it('配偶者の所得が 133 万円を超えると控除なし', () => {
    expect(
      designWelfareScheme(withSpouse({ spouseIncome: 1_330_001 })).deductions.spouse,
    ).toEqual({ incomeTax: 0, residentTax: 0 });
  });

  /*
   * 本人の合計所得による段階 (900 / 950 / 1,000 万円)。
   *
   * ここは**本人の合計所得を求める式が効く唯一の場所**である。
   * 額面から年収、年収から給与所得控除を引いて合計所得 — この計算を
   * 取り違えても、段階 1 (満額) の範囲にいるかぎり結果は変わらない。
   * 段階が動く高所得帯で固定する。
   */
  it.each([
    ['満額 (本人の合計所得 900 万円以下)', 600_000, 380_000],
    ['2/3 (900 万円超 950 万円以下)', 670_000, 253_333],
    ['1/3 (950 万円超 1,000 万円以下)', 690_000, 126_667],
    ['対象外 (1,000 万円超)', 750_000, 0],
  ])('%s', (_label, targetFreeCash, expected) => {
    const r = designWelfareScheme({
      targetFreeCash,
      rentTotal: 0,
      rentCompanyShare: 0,
      mealTotal: 0,
      mealCompanyShare: 0,
      childcare: 0,
      ecPoints: 0,
      spouseIncome: 0,
      taxYear: 2026,
    });
    expect(r.deductions.spouse.incomeTax).toBe(expected);
  });

  /*
   * 段階の判定に使う額面は「手元残り + 生活費」から逆算する。生活費は
   * 家賃・育児・食事・EC の**4 つすべての和**である。1 つでも足し忘れる
   * (あるいは引いてしまう) と必要額面が小さく出て、段階が実際より有利に
   * 判定される。4 つを 1 つずつ単独で置いて、どれも効いていることを見る。
   */
  it.each([
    ['家賃', 'rentTotal'],
    ['育児', 'childcare'],
    ['食事', 'mealTotal'],
    ['EC ポイント', 'ecPoints'],
  ] as const)('%s だけでも段階を動かす', (_label, key) => {
    const zero: WelfareSchemeInput = {
      targetFreeCash: 600_000,
      rentTotal: 0,
      rentCompanyShare: 0,
      mealTotal: 0,
      mealCompanyShare: 0,
      childcare: 0,
      ecPoints: 0,
      spouseIncome: 0,
      taxYear: 2026,
    };
    // 生活費 0 なら満額。
    expect(designWelfareScheme(zero).deductions.spouse.incomeTax).toBe(380_000);
    // その 1 項目だけを 10 万円にすると段階が 1/3 まで落ちる。
    expect(
      designWelfareScheme({ ...zero, [key]: 100_000 }).deductions.spouse.incomeTax,
    ).toBe(126_667);
  });

  it('段階の判定には現物支給ぶんの生活費も含めた額面を使う', () => {
    // 通常シナリオは家賃・食事・育児・EC を本人が払う前提なので、
    // 同じ手元残りでも生活費が大きいほど必要な額面が上がり、段階が下がる。
    const lean = designWelfareScheme({
      targetFreeCash: 600_000,
      rentTotal: 0,
      rentCompanyShare: 0,
      mealTotal: 0,
      mealCompanyShare: 0,
      childcare: 0,
      ecPoints: 0,
      spouseIncome: 0,
      taxYear: 2026,
    });
    const heavy = designWelfareScheme({
      targetFreeCash: 600_000,
      rentTotal: 300_000,
      rentCompanyShare: 0,
      mealTotal: 0,
      mealCompanyShare: 0,
      childcare: 0,
      ecPoints: 0,
      spouseIncome: 0,
      taxYear: 2026,
    });
    expect(lean.deductions.spouse.incomeTax).toBe(380_000);
    expect(heavy.deductions.spouse.incomeTax).toBeLessThan(380_000);
  });

  it('負の配偶者所得は 0 として扱う (満額)', () => {
    expect(
      designWelfareScheme(withSpouse({ spouseIncome: -100 })).deductions.spouse.incomeTax,
    ).toBe(380_000);
  });
});

// --- 扶養控除・青色申告特別控除 (追加所得控除) ---------------------------
describe('追加所得控除 (扶養控除・青色申告特別控除)', () => {
  const extra = { incomeTax: 1_660_000, residentTax: 1_430_000 };

  it('monthlyCompensation に追加控除を渡すと所得税・住民税が下がる (手取りは増える)', () => {
    const base = monthlyCompensation(500_000);
    const withExtra = monthlyCompensation(500_000, false, extra, 2026);
    expect(withExtra.incomeTax).toBeLessThan(base.incomeTax);
    expect(withExtra.residentTax).toBeLessThan(base.residentTax);
    expect(withExtra.takeHome).toBeGreaterThan(base.takeHome);
    // 社保・会社負担社保は控除と無関係で不変。
    expect(withExtra.employeeSocialInsurance).toBe(base.employeeSocialInsurance);
  });

  it('monthlyCompensation の厳密値 (追加控除あり)', () => {
    expect(monthlyCompensation(500_000, false, extra, 2026)).toEqual({
      gross: 500_000,
      employeeSocialInsurance: 73_825,
      incomeTax: 3_292,
      residentTax: 13_866,
      takeHome: 409_017,
      employerSocialInsurance: 78_885,
    });
  });

  const withDeductions = {
    taxYear: 2026,
    targetFreeCash: 265_000,
    rentTotal: 80_000,
    rentCompanyShare: 70_000,
    mealTotal: 15_000,
    mealCompanyShare: 7_500,
    childcare: 50_000,
    ecPoints: 30_000,
    dependents: ['general', 'specific'] as const, // 一般 38万/33万 + 特定 63万/45万
    blueDeduction: 650_000,
  };

  it('扶養控除は所得税・住民税で異なる額が合算される', () => {
    const r = designWelfareScheme(withDeductions);
    expect(r.deductions.dependent).toEqual({ incomeTax: 1_010_000, residentTax: 780_000 });
    expect(r.deductions.blue).toBe(650_000);
    // total = 扶養 + 青色 (所得税・住民税それぞれ)。
    expect(r.deductions.total).toEqual({ incomeTax: 1_660_000, residentTax: 1_430_000 });
  });

  it('designWelfareScheme の厳密値 (扶養控除 + 青色申告特別控除)', () => {
    const r = designWelfareScheme(withDeductions);
    expect(r.normal).toEqual({
      gross: 539_563,
      employeeSocialInsurance: 78_301,
      tax: 21_262,
      payrollDeduction: 0,
      netPaid: 440_000,
      freeCash: 265_000,
      inKindValue: 0,
      employeeRealValue: 265_000,
      companyTotalCost: 623_289,
      // 要件を満たす食事補助なので課税現物は 0 (パス 228 で足した欄)。
      taxableInKind: 0,
      // 目標手元残りに届いた筋書き (パス 103 で足した欄)。
      reachedTarget: true,
    });
    expect(r.scheme).toEqual({
      gross: 335_770,
      employeeSocialInsurance: 50_179,
      tax: 3_091,
      payrollDeduction: 17_500,
      netPaid: 265_000,
      freeCash: 265_000,
      inKindValue: 157_500,
      employeeRealValue: 422_500,
      companyTotalCost: 546_862,
      // 要件を満たす食事補助なので課税現物は 0 (パス 228 で足した欄)。
      taxableInKind: 0,
      // 目標手元残りに届いた筋書き (パス 103 で足した欄)。
      reachedTarget: true,
    });
    expect(r.diff).toEqual({
      gross: -203_793,
      employeeSocialInsurance: -28_122,
      tax: -18_171,
      employeeRealValue: 157_500,
      companyTotalCost: -76_427,
    });
  });

  it('控除を入れると控除なしより額面・税が下がる (同じ手元残り)', () => {
    const without = designWelfareScheme({ ...withDeductions, dependents: [], blueDeduction: 0 });
    const withD = designWelfareScheme(withDeductions);
    expect(withD.normal.gross).toBeLessThan(without.normal.gross);
    expect(withD.scheme.gross).toBeLessThan(without.scheme.gross);
    expect(withD.normal.tax).toBeLessThan(without.normal.tax);
    expect(withD.scheme.tax).toBeLessThan(without.scheme.tax);
    // 手元残りは不変。
    expect(withD.normal.freeCash).toBeCloseTo(265_000, -2);
    expect(withD.scheme.freeCash).toBeCloseTo(265_000, -2);
  });

  it('負の青色申告特別控除は 0 に丸める (控除なしと等価)', () => {
    const negative = designWelfareScheme({ ...withDeductions, blueDeduction: -100_000 });
    const zero = designWelfareScheme({ ...withDeductions, blueDeduction: 0 });
    expect(negative.deductions.blue).toBe(0);
    expect(negative.scheme.gross).toBe(zero.scheme.gross);
  });
});

/*
 * 法令の数字を固定する。
 *
 * この 3 つは**法令が動いたときに直さなければならない**値で、直し忘れると
 * 画面と規程ひな形が古い上限を掲げ続ける。実際 2026-04-01 施行の改正
 * (3,500 → 7,500) に 4 か月以上気付かず、しかも画面の会社負担の既定値は
 * 7,500 円で**自分が掲げる 3,500 円の上限を超えていた**。
 *
 * 出典を数字のとなりに置いたうえで、値そのものも検査で押さえる。
 */
describe('食事補助の非課税要件 — 法令の数字', () => {
  it('会社負担の上限は月 7,500 円 (2026-04-01 施行の改正後)', () => {
    // 国税庁「食事の現物支給に係る所得税の非課税限度額の引上げについて」
    // 令和8年3月31日付 法令解釈通達 / 所得税基本通達 36-38の2
    expect(MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN).toBe(7_500);
    // 改正前の値に戻っていない。
    expect(MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN).not.toBe(3_500);
  });

  it('本人負担の割合は半額以上 (この要件は改正されていない)', () => {
    expect(MEAL_SUBSIDY_SELF_PAY_RATIO).toBe(0.5);
  });

  it('深夜勤務者の夜食代の金銭支給は月 650 円 (改正前は 300 円)', () => {
    expect(NIGHT_MEAL_CASH_TAX_FREE_LIMIT_YEN).toBe(650);
  });

  it('画面の既定値 (総額 15,000 / 会社負担 7,500) は両方の要件を満たす', () => {
    // WelfareSchemeCard の初期値。境界ちょうどなので、上限が下がると落ちる。
    const mealTotal = 15_000;
    const companyShare = 7_500;
    expect(companyShare).toBeLessThanOrEqual(MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN);
    expect(mealTotal - companyShare).toBeGreaterThanOrEqual(
      mealTotal * MEAL_SUBSIDY_SELF_PAY_RATIO,
    );
  });
});

/*
 * 年分が試算全体に効いているか。
 *
 * `taxYear` は配偶者控除だけでなく**基礎控除・給与所得控除**にも効く。
 * ここが現在の年に固定されていると、過去の年分を指定しても今年の税額が
 * 返ってきてしまう (指定が黙って無視される、いちばん気付きにくい壊れ方)。
 */
describe('designWelfareScheme — 年分が税額に効く', () => {
  const at = (taxYear: number) =>
    designWelfareScheme({
      taxYear,
      targetFreeCash: 265_000,
      rentTotal: 80_000,
      rentCompanyShare: 70_000,
      mealTotal: 15_000,
      mealCompanyShare: 7_500,
      childcare: 50_000,
      ecPoints: 30_000,
    });

  it('令和6年分は基礎控除が小さいぶん必要な額面が大きい', () => {
    // 令和6年分の基礎控除 48 万円 → 令和8年分 104 万円。控除が増えれば
    // 同じ手元残りに要る額面は下がる。
    expect(at(2024).normal.gross).toBeGreaterThan(at(2026).normal.gross);
    expect(at(2024).scheme.gross).toBeGreaterThan(at(2026).scheme.gross);
    expect(at(2024).normal.tax).toBeGreaterThan(at(2026).normal.tax);
  });

  it('令和7年分は令和6年分と令和8年分の間', () => {
    expect(at(2025).normal.gross).toBeLessThan(at(2024).normal.gross);
    expect(at(2025).normal.gross).toBeGreaterThan(at(2026).normal.gross);
  });

  it('令和8年分と令和9年分は同じ (時限加算は 2 年分)', () => {
    expect(at(2027).normal.gross).toBe(at(2026).normal.gross);
  });

  it('令和10年分は加算が縮むので額面が上がる', () => {
    expect(at(2028).normal.gross).toBeGreaterThan(at(2026).normal.gross);
  });

  it('手元残りはどの年分でも目標どおり', () => {
    for (const y of [2024, 2025, 2026, 2028]) {
      expect(at(y).normal.freeCash).toBe(265_000);
      expect(at(y).scheme.freeCash).toBe(265_000);
    }
  });
});

describe('mealSubsidyVerdict (食事補助の非課税要件・パス 219)', () => {
  // 既定の画面値: 食事 20,000 / 会社負担 7,000 → 本人 13,000 (65%) かつ 7,000 <= 7,500。
  it('★ 対照: 両方の要件を満たす組は taxFree で reasons が空', () => {
    const v = mealSubsidyVerdict(20_000, 7_000);
    expect(v.taxFree).toBe(true);
    expect(v.reasons).toEqual([]);
  });

  it('★ 会社負担が限度額を超えると落ちる (要件 2)', () => {
    // 本人負担は 50% 以上のまま、会社負担だけを限度額 +1 にする。
    const total = MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN * 4; // 本人負担は 75%
    const v = mealSubsidyVerdict(total, MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN + 1);
    expect(v.taxFree).toBe(false);
    expect(v.reasons).toHaveLength(1);
    expect(v.reasons[0]).toContain('会社負担が月');
    // 境界そのものは通る (「以下」)。
    expect(mealSubsidyVerdict(total, MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN).taxFree).toBe(true);
  });

  it('★ 本人負担が割合を下回ると落ちる (要件 1)', () => {
    // 会社負担は限度額の内側に収めたまま、価額を下げて本人負担の割合を崩す。
    const company = MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN;
    const v = mealSubsidyVerdict(company * 1.5, company); // 本人 33%
    expect(v.taxFree).toBe(false);
    expect(v.reasons).toHaveLength(1);
    expect(v.reasons[0]).toContain('本人負担が食事の価額の');
    // 境界 (ちょうど 50%) は通る。
    expect(mealSubsidyVerdict(company * 2, company).taxFree).toBe(true);
  });

  it('★ 両方外れたら理由が 2 つ並ぶ (片方だけでは足りない要件なので独立に見る)', () => {
    const v = mealSubsidyVerdict(10_000, 9_000); // 本人 10% かつ 9,000 > 7,500
    expect(v.taxFree).toBe(false);
    expect(v.reasons).toHaveLength(2);
  });

  it('食事補助を使っていない組 (両方 0) は要件の問いが立たないので taxFree', () => {
    expect(mealSubsidyVerdict(0, 0)).toEqual({ taxFree: true, reasons: [] });
  });

  it('価額より会社負担が大きい組は本人負担が負になるので落ちる', () => {
    const v = mealSubsidyVerdict(0, 5_000);
    expect(v.taxFree).toBe(false);
    expect(v.reasons.join('')).toContain('本人負担');
  });

  it('非有限・負の入力は 0 に倒れる (nonNeg を通す)', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(mealSubsidyVerdict(bad, 0).taxFree).toBe(true);
    }
    // 会社負担が NaN なら 0 に倒れるので、価額 0 との組は通る。
    expect(mealSubsidyVerdict(0, Number.NaN).taxFree).toBe(true);
  });

  it('限度額と割合は引数で差し替えられる (改正が来たら台帳から渡す)', () => {
    // 旧制度の 3,500 円で見れば、今の 7,000 円は落ちる。
    expect(mealSubsidyVerdict(20_000, 7_000, 3_500).taxFree).toBe(false);
    // 割合を 0 にすれば本人負担の要件は消える。
    expect(mealSubsidyVerdict(10_000, 7_000, 7_500, 0).taxFree).toBe(true);
  });

  it('★ designWelfareScheme の結果に判定が載る (計算が読んでいる証拠)', () => {
    const base: WelfareSchemeInput = {
      targetFreeCash: 200_000, rentTotal: 100_000, rentCompanyShare: 60_000,
      mealTotal: 20_000, mealCompanyShare: 7_000, childcare: 0, ecPoints: 10_000,
    };
    expect(designWelfareScheme(base).mealSubsidy.taxFree).toBe(true);
    // **実測で ¥10,000,269,999 の「実質手元残り」を作った組。** 判定が false になる。
    const huge = designWelfareScheme({ ...base, mealCompanyShare: 9_999_999_999 });
    expect(huge.mealSubsidy.taxFree).toBe(false);
    expect(huge.mealSubsidy.reasons).toHaveLength(2);
    // **パス 228 で積み残しを閉じた。** ここは元々
    //   「数字そのものは今も出る (税額の再計算は積み残し)」
    //   `expect(huge.scheme.employeeRealValue).toBeGreaterThan(10_000_000_000)`
    // と書いてあった —— **要求ではなく、その時点の振る舞いの記述**である
    // (コメントが「積み残し」と明言していた)。要件を外れた会社負担は給与課税に
    // 入るので、非課税の現物価値には入らず、実質手元残りは 100 億にならない。
    expect(huge.scheme.taxableInKind).toBe(9_999_999_999);
    expect(huge.scheme.inKindValue).toBe(base.rentCompanyShare + base.ecPoints);
    expect(huge.scheme.employeeRealValue).toBeLessThan(10_000_000_000);
    // 逆算は探索上限に張り付く (このモデルでは表せない高さ) —— パス 103 の
    // `reachedTarget` が false になり、画面はその枠で断る。
    expect(huge.scheme.reachedTarget).toBe(false);
    // 要件を満たす側は課税現物 0 で、非課税の現物に食事が入る (対照)。
    const ok = designWelfareScheme(base);
    expect(ok.scheme.taxableInKind).toBe(0);
    expect(ok.scheme.inKindValue).toBe(base.rentCompanyShare + base.mealCompanyShare + base.ecPoints);
  });

  it('MEAL_SUBSIDY_SELF_PAY_RATIO に消費者が在る (パス 219 まで 0 件だった)', () => {
    // 既定引数として読まれていることを、上書きとの差で示す。
    expect(MEAL_SUBSIDY_SELF_PAY_RATIO).toBe(0.5);
    const total = 10_000;
    const company = 6_000; // 本人 40% —— 既定の 50% では落ちる
    expect(mealSubsidyVerdict(total, company, 10_000).taxFree).toBe(false);
    expect(mealSubsidyVerdict(total, company, 10_000, 0.3).taxFree).toBe(true);
  });
});

describe('料率を設定で上書きする (2026-12-20)', () => {
  const RAISED = {
    social: { ...DEFAULT_WELFARE_RATES.social, pensionRate: 0.1 },
    employer: { ...DEFAULT_WELFARE_RATES.employer, employmentEmployerRate: 0.012 },
  };

  it('★ 既定の率を明示しても省略したときと同じ', () => {
    expect(monthlyCompensation(300_000, false, undefined, 2026, DEFAULT_WELFARE_RATES)).toEqual(monthlyCompensation(300_000, false, undefined, 2026));
  });

  it('★ 本人負担と会社負担の両方が、渡した率で変わる', () => {
    const base = monthlyCompensation(300_000, false, undefined, 2026);
    const raised = monthlyCompensation(300_000, false, undefined, 2026, RAISED);
    expect(raised.employeeSocialInsurance).toBeGreaterThan(base.employeeSocialInsurance);
    expect(raised.employerSocialInsurance).toBeGreaterThan(base.employerSocialInsurance);
    expect(raised.takeHome).toBeLessThan(base.takeHome);
  });

  it('★ 逆算も試算も同じ率を使う (同じ手取りに要る額面が上がる)', () => {
    const base = solveGrossForTakeHomeChecked(250_000, false, undefined, 2026);
    const raised = solveGrossForTakeHomeChecked(250_000, false, undefined, 2026, RAISED);
    expect(raised.gross).toBeGreaterThan(base.gross);
    expect(raised.reached).toBe(true);
    expect(solveGrossForTakeHome(250_000, false, undefined, 2026, RAISED)).toBe(raised.gross);
    const input: WelfareSchemeInput = {
      targetFreeCash: 265000, rentTotal: 80000, rentCompanyShare: 70000, mealTotal: 15000, mealCompanyShare: 7500,
      childcare: 50000, ecPoints: 30000, spouseIncome: 0, taxYear: 2026,
    };
    const a = designWelfareScheme(input);
    const b = designWelfareScheme({ ...input, rates: RAISED });
    expect(b.normal.gross).toBeGreaterThan(a.normal.gross);
    expect(b.scheme.gross).toBeGreaterThan(a.scheme.gross);
  });
});
