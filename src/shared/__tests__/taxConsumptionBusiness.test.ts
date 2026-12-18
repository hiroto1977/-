import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
  DEFAULT_CONSUMPTION_RATES,
  calcStandardTax,
  calcStandardTaxDetailed,
  compareInputCreditMethods,
  taxableSalesRatio,
  canDeductFully,
  itemizedInputCredit,
  proportionalInputCredit,
  FULL_CREDIT_RATIO_THRESHOLD,
  FULL_CREDIT_SALES_THRESHOLD,
  type PurchaseByUse,
  calcSimplifiedTax,
  calcThirtyPercentTax,
  calcTwentyPercentTax,
  weightedDeemedRate,
  isTaxExempt,
  canUseSimplified,
  compareBusinessTaxMethods,
  compareBusinessTaxMethodsWithStandard,
  EXEMPTION_THRESHOLD,
  SIMPLIFIED_ELIGIBILITY_THRESHOLD,
  type BusinessSegment,
} from '../taxConsumptionBusiness';
import { rereadModule } from './rereadModule';

describe('constants', () => {
  it('exposes the statutory thresholds', () => {
    expect(EXEMPTION_THRESHOLD).toBe(10_000_000);
    expect(SIMPLIFIED_ELIGIBILITY_THRESHOLD).toBe(50_000_000);
  });
});

describe('calcStandardTax (本則課税・軽減税率混在)', () => {
  it('computes sales tax minus purchase tax across both rates', () => {
    // 売上: 標準1,000万×10% + 軽減500万×8% = 100万 + 40万 = 140万
    // 仕入: 標準800万×10% + 軽減300万×8% = 80万 + 24万 = 104万
    // 納付 = 140万 − 104万 = 36万
    const r = calcStandardTax(
      { standard: 10_000_000, reduced: 5_000_000 },
      { standard: 8_000_000, reduced: 3_000_000 },
    );
    expect(r).toBe(360_000);
  });

  it('returns a negative amount (refund) when purchases exceed sales', () => {
    const r = calcStandardTax({ standard: 1_000_000, reduced: 0 }, { standard: 2_000_000, reduced: 0 });
    expect(r).toBe(-100_000);
  });

  it('ignores the reduced rate when it is zero (8% factor must be exercised)', () => {
    // standard only: 100万×10% = 10万。reduced 分が誤って加算されると壊れる。
    const r = calcStandardTax({ standard: 1_000_000, reduced: 1_000_000 }, { standard: 0, reduced: 0 });
    // 100,000 (standard 10%) + 80,000 (reduced 8%) = 180,000
    expect(r).toBe(180_000);
  });

  it('guards negative / non-finite inputs to 0', () => {
    expect(calcStandardTax({ standard: -100, reduced: -100 }, { standard: 0, reduced: 0 })).toBe(0);
    expect(calcStandardTax({ standard: Infinity, reduced: 0 }, { standard: 0, reduced: 0 })).toBe(0);
    expect(calcStandardTax({ standard: NaN, reduced: 0 }, { standard: 0, reduced: 0 })).toBe(0);
  });
});

describe('weightedDeemedRate (加重平均みなし仕入率)', () => {
  it('returns the single segment rate when only one business', () => {
    expect(weightedDeemedRate([{ type: 'wholesale', sales: { standard: 1_000_000, reduced: 0 } }])).toBe(0.9);
  });

  it('weights by sales tax across two businesses', () => {
    // 卸売(90%) 売上税額 10万 + サービス(50%) 売上税額 10万
    // 加重率 = (10万×0.9 + 10万×0.5) / 20万 = (9万+5万)/20万 = 0.7
    const segs: BusinessSegment[] = [
      { type: 'wholesale', sales: { standard: 1_000_000, reduced: 0 } },
      { type: 'service', sales: { standard: 1_000_000, reduced: 0 } },
    ];
    expect(weightedDeemedRate(segs)).toBeCloseTo(0.7, 10);
  });

  it('weights by tax amount, not raw sales (different rates shift the weight)', () => {
    // 卸売(90%) は軽減税率 標準1,000万→売上税額100万
    // 小売(80%) は標準1,000万→売上税額100万 → 等加重 → 0.85
    const segs: BusinessSegment[] = [
      { type: 'wholesale', sales: { standard: 1_000_000, reduced: 0 } },
      { type: 'retail', sales: { standard: 1_000_000, reduced: 0 } },
    ];
    expect(weightedDeemedRate(segs)).toBeCloseTo(0.85, 10);
  });

  it('returns 0 when total sales tax is zero (分母0ガード)', () => {
    expect(weightedDeemedRate([])).toBe(0);
    expect(weightedDeemedRate([{ type: 'wholesale', sales: { standard: 0, reduced: 0 } }])).toBe(0);
    expect(weightedDeemedRate([{ type: 'wholesale', sales: { standard: -100, reduced: 0 } }])).toBe(0);
  });
});

describe('calcSimplifiedTax (簡易課税・複数事業)', () => {
  it('applies the deemed rate for a single wholesale business', () => {
    // 売上1,000万×10% = 100万売上税額、第1種卸売90% → 納付 100万×10% = 10万
    expect(calcSimplifiedTax([{ type: 'wholesale', sales: { standard: 10_000_000, reduced: 0 } }])).toBe(100_000);
  });

  it('applies the deemed rate for real-estate (第6種 40%)', () => {
    // 100万売上税額 × (1−0.4) = 60万
    expect(calcSimplifiedTax([{ type: 'real-estate', sales: { standard: 10_000_000, reduced: 0 } }])).toBe(600_000);
  });

  it('uses the weighted rate across two businesses', () => {
    // 卸売 売上税額10万 + サービス 売上税額10万、加重率0.7
    // 納付 = 20万 × (1−0.7) = 6万
    const segs: BusinessSegment[] = [
      { type: 'wholesale', sales: { standard: 1_000_000, reduced: 0 } },
      { type: 'service', sales: { standard: 1_000_000, reduced: 0 } },
    ];
    expect(calcSimplifiedTax(segs)).toBe(60_000);
  });

  it('returns 0 for empty / zero sales', () => {
    expect(calcSimplifiedTax([])).toBe(0);
    expect(calcSimplifiedTax([{ type: 'service', sales: { standard: 0, reduced: 0 } }])).toBe(0);
  });
});

describe('calcTwentyPercentTax (2割特例)', () => {
  it('charges 20% of the sales tax', () => {
    // 1,000万×10% = 100万売上税額 → 20% = 20万
    expect(calcTwentyPercentTax({ standard: 10_000_000, reduced: 0 })).toBe(200_000);
  });

  it('handles mixed standard / reduced sales', () => {
    // 標準1,000万×10% + 軽減1,000万×8% = 100万 + 80万 = 180万 → 20% = 36万
    expect(calcTwentyPercentTax({ standard: 10_000_000, reduced: 10_000_000 })).toBe(360_000);
  });

  it('returns 0 for non-positive sales', () => {
    expect(calcTwentyPercentTax({ standard: 0, reduced: 0 })).toBe(0);
    expect(calcTwentyPercentTax({ standard: -50, reduced: -50 })).toBe(0);
  });
});

describe('isTaxExempt (免税判定)', () => {
  it('is exempt at or below 10M (境界)', () => {
    expect(isTaxExempt(10_000_000)).toBe(true);
    expect(isTaxExempt(9_999_999)).toBe(true);
    expect(isTaxExempt(0)).toBe(true);
  });

  it('is NOT exempt above 10M (境界 + 1)', () => {
    expect(isTaxExempt(10_000_001)).toBe(false);
  });

  it('treats negative / non-finite as 0 (exempt)', () => {
    expect(isTaxExempt(-1)).toBe(true);
    expect(isTaxExempt(NaN)).toBe(true);
    expect(isTaxExempt(Infinity)).toBe(true);
  });
});

describe('canUseSimplified (簡易課税の選択可否)', () => {
  it('is eligible at or below 50M (境界)', () => {
    expect(canUseSimplified(50_000_000)).toBe(true);
    expect(canUseSimplified(49_999_999)).toBe(true);
  });

  it('is NOT eligible above 50M (境界 + 1)', () => {
    expect(canUseSimplified(50_000_001)).toBe(false);
  });

  it('treats non-finite as 0 (eligible)', () => {
    expect(canUseSimplified(Infinity)).toBe(true);
  });
});

describe('compareBusinessTaxMethods (有利判定)', () => {
  it('picks 2割特例 for a service business with few purchases', () => {
    // service 第5種 (50%): simplified = 100万×50% = 50万
    // 2割特例 = 100万×20% = 20万 ← cheapest
    // 本則 (仕入わずか): 100万 − 10万 = 90万
    const c = compareBusinessTaxMethods(
      [{ type: 'service', sales: { standard: 10_000_000, reduced: 0 } }],
      { standard: 1_000_000, reduced: 0 },
    );
    expect(c.standard).toBe(900_000);
    expect(c.simplified).toBe(500_000);
    expect(c.twentyPercent).toBe(200_000);
    expect(c.best).toBe('twenty-percent');
    expect(c.bestAmount).toBe(200_000);
    expect(c.appliedDeemedRate).toBe(0.5);
  });

  it('picks 本則 when purchases are large', () => {
    const c = compareBusinessTaxMethods(
      [{ type: 'wholesale', sales: { standard: 10_000_000, reduced: 0 } }],
      { standard: 9_500_000, reduced: 0 },
    );
    // standard = 100万 − 95万 = 5万 ← cheapest
    expect(c.standard).toBe(50_000);
    expect(c.best).toBe('standard');
    expect(c.bestAmount).toBe(50_000);
  });

  it('picks 簡易 when it is the strict minimum (wholesale, no purchases)', () => {
    // wholesale 第1種 (90%): simplified = 100万×10% = 10万 ← cheapest
    const c = compareBusinessTaxMethods(
      [{ type: 'wholesale', sales: { standard: 10_000_000, reduced: 0 } }],
      { standard: 0, reduced: 0 },
    );
    expect(c.simplified).toBe(100_000);
    expect(c.twentyPercent).toBe(200_000);
    expect(c.standard).toBe(1_000_000);
    expect(c.best).toBe('simplified');
    expect(c.bestAmount).toBe(100_000);
  });

  it('keeps 本則 on a standard==simplified tie (< は厳密、<= ではない)', () => {
    // 本則 = 100万 − 90万 = 10万、simplified(wholesale 90%) = 10万 → 同値。
    const c = compareBusinessTaxMethods(
      [{ type: 'wholesale', sales: { standard: 10_000_000, reduced: 0 } }],
      { standard: 9_000_000, reduced: 0 },
    );
    expect(c.standard).toBe(100_000);
    expect(c.simplified).toBe(100_000);
    expect(c.best).toBe('standard');
  });

  it('keeps 本則 on a standard==twentyPercent tie (< は厳密、<= ではない)', () => {
    // 本則 = 100万 − 80万 = 20万、2割特例 = 20万 → 同値。simplified(other 60%)=40万。
    const c = compareBusinessTaxMethods(
      [{ type: 'other', sales: { standard: 10_000_000, reduced: 0 } }],
      { standard: 8_000_000, reduced: 0 },
    );
    expect(c.standard).toBe(200_000);
    expect(c.twentyPercent).toBe(200_000);
    expect(c.simplified).toBe(400_000);
    expect(c.best).toBe('standard');
  });

  it('keeps 簡易 over 2割特例 when simplified is already the minimum (二段目の代入を奪わない)', () => {
    // simplified が standard より小さく best='simplified' になった後、
    // twentyPercent (20万) > bestAmount (10万) なので best/ bestAmount を奪わない。
    // 二段目の `twentyPercent < bestAmount` 比較・代入ブロックを kill する。
    const c = compareBusinessTaxMethods(
      [{ type: 'wholesale', sales: { standard: 10_000_000, reduced: 0 } }],
      { standard: 0, reduced: 0 },
    );
    expect(c.simplified).toBe(100_000);
    expect(c.twentyPercent).toBe(200_000);
    expect(c.best).toBe('simplified');
    expect(c.bestAmount).toBe(100_000);
  });

  it('sums the reduced-rate sales across segments (+ ではなく − の mutant を kill)', () => {
    // 2 区分とも軽減税率売上のみ。reduced を加算 (+) でなく減算 (−) すると
    // 合計が 0 → 本則/2割特例が 0 になり best が変わる。
    // 各区分 軽減1,000万×8% = 80万。合計売上税額 = 160万。
    // 本則(仕入0)=160万、2割特例=32万、simplified: 加重率 (80万×0.5+80万×0.6)/160万=0.55 → 160万×0.45=72万
    const c = compareBusinessTaxMethods(
      [
        { type: 'service', sales: { standard: 0, reduced: 10_000_000 } },
        { type: 'other', sales: { standard: 0, reduced: 10_000_000 } },
      ],
      { standard: 0, reduced: 0 },
    );
    expect(c.standard).toBe(1_600_000);
    expect(c.twentyPercent).toBe(320_000);
    expect(c.simplified).toBe(720_000);
    expect(c.best).toBe('twenty-percent');
  });

  it('aggregates multi-segment sales for 本則 and 2割特例', () => {
    // 卸売 標準1,000万 + 小売 標準1,000万 = 標準2,000万 → 売上税額200万
    // 本則 (仕入0) = 200万、2割特例 = 40万
    // simplified: 加重率 (100万×0.9 + 100万×0.8)/200万 = 0.85 → 200万×0.15 = 30万
    const c = compareBusinessTaxMethods(
      [
        { type: 'wholesale', sales: { standard: 10_000_000, reduced: 0 } },
        { type: 'retail', sales: { standard: 10_000_000, reduced: 0 } },
      ],
      { standard: 0, reduced: 0 },
    );
    expect(c.standard).toBe(2_000_000);
    expect(c.twentyPercent).toBe(400_000);
    expect(c.simplified).toBe(300_000);
    expect(c.appliedDeemedRate).toBeCloseTo(0.85, 10);
    expect(c.best).toBe('simplified');
  });
});

// --- 本則課税の仕入控除税額 (全額控除 / 個別対応 / 一括比例配分) ---------
//
// `calcStandardTax` は「全額控除できる」前提の式で、成り立つのは課税売上割合
// 95% 以上かつ課税売上高 5億円以下のときだけ。非課税売上 (住宅家賃・利子等) が
// あると按分が要る。按分せずに全額を引くと**納付が過少に出る**。

describe('課税売上割合', () => {
  it('免税売上 (輸出) は分子にも分母にも入る', () => {
    // 課税 800万 + 免税 200万 = 1,000万、非課税 0 → 100%
    expect(taxableSalesRatio(10_000_000, 0)).toBe(1);
    // 課税等 800万 / (800万 + 非課税 200万) = 80%
    expect(taxableSalesRatio(8_000_000, 2_000_000)).toBeCloseTo(0.8, 10);
  });

  it('売上が無ければ按分できないので 0 (weightedDeemedRate と同じ約束)', () => {
    expect(taxableSalesRatio(0, 0)).toBe(0);
  });

  it('非有限・負は 0 とみなす', () => {
    expect(taxableSalesRatio(Number.NaN, 1_000_000)).toBe(0);
    expect(taxableSalesRatio(-5_000_000, 5_000_000)).toBe(0);
    expect(taxableSalesRatio(5_000_000, Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe('全額控除の要件', () => {
  it('割合ちょうど 95% は全額控除できる (境界は「以上」)', () => {
    // 課税等 9,500万 / 1億 = ちょうど 95%
    expect(taxableSalesRatio(95_000_000, 5_000_000)).toBe(FULL_CREDIT_RATIO_THRESHOLD);
    expect(canDeductFully(95_000_000, 5_000_000)).toBe(true);
    // 1 円でも非課税が増えると 95% を割る
    expect(canDeductFully(95_000_000, 5_000_001)).toBe(false);
  });

  it('課税売上高ちょうど 5億円は全額控除できる (境界は「以下」)', () => {
    expect(canDeductFully(FULL_CREDIT_SALES_THRESHOLD, 0)).toBe(true);
    expect(canDeductFully(FULL_CREDIT_SALES_THRESHOLD + 1, 0)).toBe(false);
  });

  it('割合が 100% でも 5億円超なら按分が要る', () => {
    // 非課税ゼロ = 割合 100% でも、規模の要件で外れる
    expect(taxableSalesRatio(600_000_000, 0)).toBe(1);
    expect(canDeductFully(600_000_000, 0)).toBe(false);
  });
});

describe('個別対応方式と一括比例配分方式', () => {
  /** 課税売上対応 500万 / 非課税売上対応 300万 / 共通 200万 (すべて標準税率)。 */
  const purchases: PurchaseByUse = {
    taxableOnly: { standard: 5_000_000, reduced: 0 },
    exemptOnly: { standard: 3_000_000, reduced: 0 },
    common: { standard: 2_000_000, reduced: 0 },
  };

  it('個別対応方式: 課税売上対応分 + 共通対応分 × 課税売上割合', () => {
    // 50万 + 20万 × 0.8 = 66万
    expect(itemizedInputCredit(purchases, 0.8)).toBe(660_000);
  });

  it('一括比例配分方式: 仕入税額の合計 × 課税売上割合', () => {
    // (50万 + 30万 + 20万) × 0.8 = 80万
    expect(proportionalInputCredit(purchases, 0.8)).toBe(800_000);
  });

  it('非課税売上対応の仕入れは個別対応方式では 1 円も引けない', () => {
    const onlyExempt: PurchaseByUse = {
      taxableOnly: { standard: 0, reduced: 0 },
      exemptOnly: { standard: 3_000_000, reduced: 0 },
      common: { standard: 0, reduced: 0 },
    };
    expect(itemizedInputCredit(onlyExempt, 0.8)).toBe(0);
    // 一括比例配分方式では按分されて残る — ここが 2 方式の差
    expect(proportionalInputCredit(onlyExempt, 0.8)).toBe(240_000);
  });

  it('割合は 0..1 に収める (実績以外の値を渡されても壊さない)', () => {
    expect(itemizedInputCredit(purchases, -0.5)).toBe(500_000); // 共通分は 0 倍
    expect(itemizedInputCredit(purchases, 1.5)).toBe(700_000); // 共通分は 1 倍まで
    expect(proportionalInputCredit(purchases, 1.5)).toBe(1_000_000);
    expect(proportionalInputCredit(purchases, Number.NaN)).toBe(0);
  });

  it('控除が多い方を有利とし、同額なら継続適用の縛りが無い個別対応方式', () => {
    // 上の例では一括比例配分 80万 > 個別対応 66万
    const c = compareInputCreditMethods(purchases, 8_000_000, 2_000_000);
    expect(c.ratio).toBeCloseTo(0.8, 10);
    expect(c.fullyDeductible).toBe(false);
    expect(c).toMatchObject({ itemized: 660_000, proportional: 800_000, better: 'proportional' });

    // 共通対応分だけなら 2 方式は必ず同額 → 縛りの無い個別対応方式
    const commonOnly: PurchaseByUse = {
      taxableOnly: { standard: 0, reduced: 0 },
      exemptOnly: { standard: 0, reduced: 0 },
      common: { standard: 2_000_000, reduced: 0 },
    };
    const tie = compareInputCreditMethods(commonOnly, 8_000_000, 2_000_000);
    expect(tie.itemized).toBe(tie.proportional);
    expect(tie.better).toBe('itemized');
  });
});

describe('calcStandardTaxDetailed', () => {
  const purchases: PurchaseByUse = {
    taxableOnly: { standard: 5_000_000, reduced: 0 },
    exemptOnly: { standard: 3_000_000, reduced: 0 },
    common: { standard: 2_000_000, reduced: 0 },
  };

  it('全額控除できるときは method の指定によらず全額引く', () => {
    // 非課税ゼロ → 割合 100%・5億円以下 → 全額控除
    const r = calcStandardTaxDetailed({
      taxableSales: { standard: 10_000_000, reduced: 0 },
      purchases,
      method: 'proportional', // 指定しても無視される
    });
    expect(r.method).toBe('full');
    expect(r.fullyDeductible).toBe(true);
    expect(r.inputCredit).toBe(1_000_000); // 仕入 1,000万 × 10%
    expect(r.payable).toBe(0); // 売上税額 100万 − 控除 100万
  });

  it('非課税売上があると按分され、納付が増える', () => {
    // 課税 800万 (税額 80万)・非課税 200万 → 割合 80%
    const base = {
      taxableSales: { standard: 8_000_000, reduced: 0 },
      exemptSales: 2_000_000,
      purchases,
    } as const;

    const itemized = calcStandardTaxDetailed({ ...base, method: 'itemized' });
    expect(itemized.ratio).toBeCloseTo(0.8, 10);
    expect(itemized.fullyDeductible).toBe(false);
    expect(itemized.method).toBe('itemized');
    expect(itemized.inputCredit).toBe(660_000);
    expect(itemized.payable).toBe(140_000); // 80万 − 66万

    const proportional = calcStandardTaxDetailed({ ...base, method: 'proportional' });
    expect(proportional.inputCredit).toBe(800_000);
    expect(proportional.payable).toBe(0); // 80万 − 80万

    // 按分しないと控除 100万 → 納付 −20万 (還付) と出てしまう。
    // 実際には 14万 か 0 円の納付。按分の有無で符号まで変わる。
    expect(calcStandardTax({ standard: 8_000_000, reduced: 0 }, { standard: 10_000_000, reduced: 0 }))
      .toBe(-200_000);
  });

  it('方式の既定は個別対応方式', () => {
    const r = calcStandardTaxDetailed({
      taxableSales: { standard: 8_000_000, reduced: 0 },
      exemptSales: 2_000_000,
      purchases,
    });
    expect(r.method).toBe('itemized');
  });

  it('輸出売上は割合を押し上げ、全額控除に届かせることがある', () => {
    // 課税 100万・免税 (輸出) 850万・非課税 50万 → (100+850)/1000 = 95%
    const r = calcStandardTaxDetailed({
      taxableSales: { standard: 1_000_000, reduced: 0 },
      exportSales: 8_500_000,
      exemptSales: 500_000,
      purchases,
    });
    expect(r.ratio).toBe(0.95);
    expect(r.method).toBe('full');
    // 輸出そのものには消費税が乗らないので売上税額は課税 100万分だけ
    expect(r.salesTax).toBe(100_000);
    expect(r.inputCredit).toBe(1_000_000);
    expect(r.payable).toBe(-900_000); // 還付見込み
  });

  it('軽減税率が混ざっても税率別に積む', () => {
    const r = calcStandardTaxDetailed({
      taxableSales: { standard: 5_000_000, reduced: 5_000_000 },
      purchases: {
        taxableOnly: { standard: 1_000_000, reduced: 1_000_000 },
        exemptOnly: { standard: 0, reduced: 0 },
        common: { standard: 0, reduced: 0 },
      },
    });
    expect(r.salesTax).toBe(900_000); // 500万×10% + 500万×8%
    expect(r.inputTaxTotal).toBe(180_000); // 100万×10% + 100万×8%
    expect(r.payable).toBe(720_000);
  });

  it('割合の分母は標準税率と軽減税率の売上を足したもの', () => {
    // 標準 600万 + 軽減 200万 = 課税 800万、非課税 200万 → 割合 80%。
    // 2 つを引き算していると 400万/600万 = 66.7% になり、控除額がずれる。
    const r = calcStandardTaxDetailed({
      taxableSales: { standard: 6_000_000, reduced: 2_000_000 },
      exemptSales: 2_000_000,
      purchases,
      method: 'proportional',
    });
    expect(r.ratio).toBeCloseTo(0.8, 10);
    expect(r.salesTax).toBe(760_000); // 600万×10% + 200万×8%
    expect(r.inputCredit).toBe(800_000); // 仕入税額 100万 × 0.8
    expect(r.payable).toBe(-40_000); // 還付見込み
  });

  it('売上が無ければ割合 0 — 仕入があっても控除は 0 になる', () => {
    const r = calcStandardTaxDetailed({
      taxableSales: { standard: 0, reduced: 0 },
      purchases,
      method: 'proportional',
    });
    expect(r.ratio).toBe(0);
    expect(r.fullyDeductible).toBe(false);
    expect(r.inputCredit).toBe(0);
    expect(r.payable).toBe(0);
  });
});

describe('台帳から渡す率と境目 (BusinessConsumptionParams)', () => {
  const sales = { standard: 8_000_000, reduced: 2_000_000 };
  const purchases = { standard: 3_000_000, reduced: 0 };
  const segments = [{ type: 'service', sales }] as const;

  it('既定の引数は定数そのもので、省略時と同じ結果', () => {
    expect(DEFAULT_CONSUMPTION_RATES).toEqual({ standard: 0.1, reduced: 0.08 });
    expect(DEFAULT_BUSINESS_CONSUMPTION_PARAMS).toEqual({
      rates: DEFAULT_CONSUMPTION_RATES,
      twentyPercentRate: 0.2,
      thirtyPercentRate: 0.3,
      exemptionThreshold: EXEMPTION_THRESHOLD,
      simplifiedEligibilityThreshold: SIMPLIFIED_ELIGIBILITY_THRESHOLD,
      fullCreditRatioThreshold: FULL_CREDIT_RATIO_THRESHOLD,
      fullCreditSalesThreshold: FULL_CREDIT_SALES_THRESHOLD,
    });
    expect(compareBusinessTaxMethods(segments, purchases)).toEqual(compareBusinessTaxMethods(segments, purchases, DEFAULT_BUSINESS_CONSUMPTION_PARAMS));
    expect(calcStandardTax(sales, purchases)).toBe(calcStandardTax(sales, purchases, DEFAULT_CONSUMPTION_RATES));
  });

  it('税率は本則・簡易・2 割特例のすべてに効く (標準 12% / 軽減 5%)', () => {
    const p = { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, rates: { standard: 0.12, reduced: 0.05 } };
    const salesTax = 8_000_000 * 0.12 + 2_000_000 * 0.05; // 1,060,000
    expect(calcStandardTax(sales, purchases, p.rates)).toBe(salesTax - 3_000_000 * 0.12);
    expect(calcTwentyPercentTax(sales, p)).toBe(Math.round(salesTax * 0.2));
    const cmp = compareBusinessTaxMethods(segments, purchases, p);
    expect(cmp.standard).toBe(salesTax - 360_000);
    expect(cmp.twentyPercent).toBe(Math.round(salesTax * 0.2));
    expect(cmp.simplified).toBe(Math.round(salesTax * (1 - weightedDeemedRate(segments))));
    expect(cmp.simplified).not.toBe(compareBusinessTaxMethods(segments, purchases).simplified);
  });

  it('2 割特例の割合と、免税・簡易課税の境目', () => {
    const p = { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, twentyPercentRate: 0.3, exemptionThreshold: 20_000_000, simplifiedEligibilityThreshold: 60_000_000 };
    expect(calcTwentyPercentTax(sales, p)).toBe(Math.round((800_000 + 160_000) * 0.3));
    expect(isTaxExempt(15_000_000)).toBe(false);
    expect(isTaxExempt(15_000_000, p.exemptionThreshold)).toBe(true);
    expect(canUseSimplified(55_000_000)).toBe(false);
    expect(canUseSimplified(55_000_000, p.simplifiedEligibilityThreshold)).toBe(true);
  });

  it('全額控除の要件 (課税売上割合・課税売上高) と仕入税額控除の方式比較', () => {
    const p = { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, fullCreditRatioThreshold: 0.9, fullCreditSalesThreshold: 600_000_000 };
    expect(canDeductFully(92_000_000, 8_000_000)).toBe(false); // 割合 92% < 95%
    expect(canDeductFully(92_000_000, 8_000_000, p)).toBe(true);
    expect(canDeductFully(550_000_000, 0)).toBe(false); // 5 億超
    expect(canDeductFully(550_000_000, 0, p)).toBe(true);
    const pu = { taxableOnly: { standard: 1_000_000, reduced: 0 }, exemptOnly: { standard: 500_000, reduced: 0 }, common: { standard: 2_000_000, reduced: 0 } };
    const cmp = compareInputCreditMethods(pu, 92_000_000, 8_000_000, { ...p, rates: { standard: 0.12, reduced: 0.05 } });
    expect(cmp.fullyDeductible).toBe(true);
    expect(cmp.itemized).toBe(Math.round(1_000_000 * 0.12 + 2_000_000 * 0.12 * 0.92));
    // 課税売上 1,000 万 / 非課税 80 万 → 割合 92.6%: 既定の 95% では按分、90% なら全額控除。
    const detailedInput = { taxableSales: sales, exemptSales: 800_000, purchases: pu, method: 'itemized' } as const;
    const detailed = calcStandardTaxDetailed(detailedInput, { ...p, rates: { standard: 0.12, reduced: 0.05 } });
    expect(detailed.salesTax).toBe(1_060_000);
    expect(detailed.fullyDeductible).toBe(true);
    expect(calcStandardTaxDetailed(detailedInput).fullyDeductible).toBe(false);
  });
});

// --- 選べない方式で「最有利」を決めない ------------------------------------
//
// 3 方式のうち 2 つは条件付き (簡易課税は基準期間 5,000 万円以下 + 事前届出、
// 2 割特例はインボイス登録で免税から課税になった事業者の経過措置)。
// 2026-09-06 の実測では、画面が簡易課税の欄に「選択不可」と自分で書きながら
// その欄に「· 最有利」を付け、税負担合計まで「最有利方式（簡易課税）で合算」と
// 言っていた —— **選べないと宣言した方式で合計を出していた**。
describe('compareBusinessTaxMethods — 方式の選択可否', () => {
  /** 第5種 (サービス業・みなし仕入率 50%)、仕入が少ないので簡易 < 本則。 */
  const segments = [{ type: 'service' as const, sales: { standard: 60_000_000, reduced: 0 } }];
  const purchases = { standard: 6_000_000, reduced: 0 };

  it('対照: 何も外さなければ従来どおり 3 方式から選ぶ', () => {
    const c = compareBusinessTaxMethods(segments, purchases);
    // 2 割特例 (売上税額 × 20%) がいちばん安い。
    expect(c.best).toBe('twenty-percent');
    expect(c.bestAmount).toBe(c.twentyPercent);
  });

  it('★ 2 割特例を外すと、残りから選ぶ (簡易 < 本則)', () => {
    const c = compareBusinessTaxMethods(segments, purchases, undefined, { twentyPercent: false });
    expect(c.best).toBe('simplified');
    expect(c.bestAmount).toBe(c.simplified);
  });

  it('★ 両方外すと本則課税になる (いつでも選べるのは本則だけ)', () => {
    const c = compareBusinessTaxMethods(segments, purchases, undefined, {
      simplified: false,
      twentyPercent: false,
    });
    expect(c.best).toBe('standard');
    expect(c.bestAmount).toBe(c.standard);
  });

  it('★ 外しても 3 方式の金額そのものは出す (画面は 3 つ並べて見せる)', () => {
    const all = compareBusinessTaxMethods(segments, purchases);
    const limited = compareBusinessTaxMethods(segments, purchases, undefined, {
      simplified: false,
      twentyPercent: false,
    });
    expect(limited.standard).toBe(all.standard);
    expect(limited.simplified).toBe(all.simplified);
    expect(limited.twentyPercent).toBe(all.twentyPercent);
    expect(limited.appliedDeemedRate).toBe(all.appliedDeemedRate);
  });

  it('簡易課税だけ外した場合は本則と 2 割特例から選ぶ', () => {
    const c = compareBusinessTaxMethods(segments, purchases, undefined, { simplified: false });
    expect(c.best).toBe('twenty-percent');
  });

  it('true を明示しても既定と同じ (省略と同義)', () => {
    const explicit = compareBusinessTaxMethods(segments, purchases, undefined, {
      simplified: true,
      twentyPercent: true,
    });
    expect(explicit.best).toBe(compareBusinessTaxMethods(segments, purchases).best);
  });

  it('選べる方式が本則より高いときは本則のまま (安い方だけを採る)', () => {
    // 仕入が多く本則が最安。簡易・2 割特例を許しても本則が勝つ。
    const c = compareBusinessTaxMethods(segments, { standard: 55_000_000, reduced: 0 });
    expect(c.best).toBe('standard');
  });
});

/*
 * **3割特例** (2026-09-10 · パス 141) —— 2割特例の後継。個人事業者に限り令和 9 年分・令和 10 年分の
 * 納付税額を売上税額の 3 割とする (法人に後継措置は無い)。
 */
describe('calcThirtyPercentTax (3割特例 — 個人事業者の令和 9 年分・令和 10 年分)', () => {
  it('★ 売上税額の 30% (標準 1,000 万 → 100 万の 30% = 30 万)', () => {
    expect(calcThirtyPercentTax({ standard: 10_000_000, reduced: 0 })).toBe(300_000);
  });

  it('軽減税率の売上も売上税額に入る (1,000 万 + 軽減 1,000 万 → (100 万 + 80 万) × 30%)', () => {
    expect(calcThirtyPercentTax({ standard: 10_000_000, reduced: 10_000_000 })).toBe(540_000);
  });

  it('仕入は影響せず、0 や負の売上は 0', () => {
    expect(calcThirtyPercentTax({ standard: 0, reduced: 0 })).toBe(0);
    expect(calcThirtyPercentTax({ standard: -50, reduced: -50 })).toBe(0);
  });

  it('割合は台帳から渡せる (既定は THIRTY_PERCENT_RATE = 0.3・2割特例の割合とは別の欄)', () => {
    const sales = { standard: 8_000_000, reduced: 2_000_000 };
    expect(calcThirtyPercentTax(sales, DEFAULT_BUSINESS_CONSUMPTION_PARAMS)).toBe(calcThirtyPercentTax(sales));
    expect(calcThirtyPercentTax(sales)).toBe(Math.round((800_000 + 160_000) * 0.3));
    expect(calcThirtyPercentTax(sales, { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, thirtyPercentRate: 0.4 })).toBe(Math.round((800_000 + 160_000) * 0.4));
    expect(calcThirtyPercentTax(sales, { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, twentyPercentRate: 0.5 })).toBe(calcThirtyPercentTax(sales));
  });
});

describe('compareBusinessTaxMethods — 3割特例は言い切れるときだけ候補に入る', () => {
  const segments = [{ type: 'service', sales: { standard: 8_000_000, reduced: 0 } }] as const;
  const purchases = { standard: 3_000_000, reduced: 0 };
  // 本則 50 万 / 簡易 40 万 (第 5 種 50%) / 2割特例 16 万 / 3割特例 24 万。

  it('前提: 3割特例の額は常に出る (売上税額 × 30%) —— 候補に入るかとは別', () => {
    const c = compareBusinessTaxMethods(segments, purchases);
    expect(c.thirtyPercent).toBe(240_000);
    expect(c.thirtyPercent).toBe(calcThirtyPercentTax({ standard: 8_000_000, reduced: 0 }));
    expect([c.standard, c.simplified, c.twentyPercent]).toEqual([500_000, 400_000, 160_000]);
  });

  it('★ 省略時 (区分が分からない) は候補に入らない —— 2割特例を外しても簡易課税が残る (3割特例のほうが安いのに)', () => {
    const c = compareBusinessTaxMethods(segments, purchases, undefined, { twentyPercent: false });
    expect(c.thirtyPercent).toBeLessThan(c.simplified);
    expect(c.best).toBe('simplified');
    expect(c.bestAmount).toBe(400_000);
    // false を明示しても同じ。
    expect(compareBusinessTaxMethods(segments, purchases, undefined, { twentyPercent: false, thirtyPercent: false }).best).toBe('simplified');
  });

  it('★ 個人事業者の対象年分 (thirtyPercent: true) なら候補に入り、2割特例が終わった後は最安になる', () => {
    const c = compareBusinessTaxMethods(segments, purchases, undefined, { twentyPercent: false, thirtyPercent: true });
    expect(c.best).toBe('thirty-percent');
    expect(c.bestAmount).toBe(c.thirtyPercent);
    expect(c.bestAmount).toBe(240_000);
  });

  it('2割特例がまだ使えるなら 2割特例のほうが安い (両方 true)', () => {
    const c = compareBusinessTaxMethods(segments, purchases, undefined, { twentyPercent: true, thirtyPercent: true });
    expect(c.best).toBe('twenty-percent');
    expect(c.bestAmount).toBe(160_000);
  });

  it('同額なら 2割特例が先 (本則 → 簡易 → 2割 → 3割の順で確定)', () => {
    const p = { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, twentyPercentRate: 0.3 };
    const c = compareBusinessTaxMethods(segments, purchases, p, { twentyPercent: true, thirtyPercent: true });
    expect(c.twentyPercent).toBe(c.thirtyPercent);
    expect(c.best).toBe('twenty-percent');
  });

  it('候補に入っても本則より高ければ本則のまま (安い方だけを採る)', () => {
    const c = compareBusinessTaxMethods(segments, { standard: 7_500_000, reduced: 0 }, undefined, { twentyPercent: false, thirtyPercent: true });
    expect(c.standard).toBe(50_000);
    expect(c.best).toBe('standard');
    expect(c.bestAmount).toBe(50_000);
  });

  it('割合を台帳から渡すと 3割特例の額だけが動く', () => {
    const c = compareBusinessTaxMethods(segments, purchases, { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, thirtyPercentRate: 0.4 });
    expect(c.thirtyPercent).toBe(320_000);
    expect(c.twentyPercent).toBe(160_000);
  });

  it('外しても 4 方式の金額そのものは出す (画面は 4 つ並べて見せる)', () => {
    const all = compareBusinessTaxMethods(segments, purchases, undefined, { thirtyPercent: true });
    const limited = compareBusinessTaxMethods(segments, purchases, undefined, { simplified: false, twentyPercent: false, thirtyPercent: false });
    expect(limited.thirtyPercent).toBe(all.thirtyPercent);
    expect(limited.best).toBe('standard');
  });
});

/*
 * module レベルの const は import 時に評価済みなので、変異体の切替の前に読まれた値が残る
 * (covered-static —— `stryker.config.json` の `_commentIgnoreStatic`)。**読み直して測る。**
 */
describe('既定の束 (読み直して測る)', () => {
  it('★ 税率の束と事業者の消費税の台帳は、法定の定数から組む', async () => {
    const fresh = await rereadModule<typeof import('../taxConsumptionBusiness')>(import.meta.url, '../taxConsumptionBusiness');
    expect(fresh.DEFAULT_CONSUMPTION_RATES).toEqual({ standard: 0.1, reduced: 0.08 });
    expect(fresh.DEFAULT_BUSINESS_CONSUMPTION_PARAMS).toEqual({
      rates: { standard: 0.1, reduced: 0.08 },
      twentyPercentRate: 0.2,
      thirtyPercentRate: 0.3,
      exemptionThreshold: 10_000_000,
      simplifiedEligibilityThreshold: 50_000_000,
      fullCreditRatioThreshold: 0.95,
      fullCreditSalesThreshold: 500_000_000,
    });
    // 読み直した束で組んでも、省略時と同じ額になる (束が空だと NaN になって落ちる)。
    expect(fresh.calcThirtyPercentTax({ standard: 10_000_000, reduced: 0 }, fresh.DEFAULT_BUSINESS_CONSUMPTION_PARAMS)).toBe(300_000);
    expect(fresh.calcStandardTax({ standard: 10_000_000, reduced: 0 }, { standard: 0, reduced: 0 }, fresh.DEFAULT_CONSUMPTION_RATES)).toBe(1_000_000);
  });
});

// --- インボイスの無い仕入れ (2026-12-18) -----------------------------------
//
// 経営サマリーの消費税の概算が本則課税をくわしく計算できるように足した入力。
// 3 方式とも「全体の控除額 − 無い分の控除額 × 引けない割合」になる。
describe('calcStandardTaxDetailed: インボイスの無い仕入れ', () => {
  const ZERO = { standard: 0, reduced: 0 };
  const byUse = (taxableOnly: number, exemptOnly = 0, common = 0): PurchaseByUse => ({
    taxableOnly: { standard: taxableOnly, reduced: 0 },
    exemptOnly: { standard: exemptOnly, reduced: 0 },
    common: { standard: common, reduced: 0 },
  });
  /** 全額控除できる場面: 課税売上 1,000 万円 (標準)・仕入 400 万円。 */
  const full = (uninvoiced?: { purchases: PurchaseByUse; creditRate: number }) =>
    calcStandardTaxDetailed({
      taxableSales: { standard: 10_000_000, reduced: 0 },
      purchases: byUse(4_000_000),
      ...(uninvoiced === undefined ? {} : { uninvoiced }),
    });

  it('渡さなければ今までどおり (引けない額は 0)', () => {
    const r = full();
    expect(r.method).toBe('full');
    expect(r.inputCredit).toBe(400_000);
    expect(r.uninvoicedLostCredit).toBe(0);
    expect(r.payable).toBe(600_000);
  });

  it('全額控除: 無い分の税額 × (1 − 引ける割合) だけ控除が減り、納付が増える', () => {
    const r = full({ purchases: byUse(1_000_000), creditRate: 0.8 });
    expect(r.uninvoicedLostCredit).toBe(20_000);
    expect(r.inputCredit).toBe(380_000);
    expect(r.payable).toBe(620_000);
    // 按分前の仕入税額は変わらない (引けない分は控除の側で引く)。
    expect(r.inputTaxTotal).toBe(400_000);
  });

  it('引ける割合は 0..1 に収める (0 = 全部引けない / 1 = 全部引ける / 範囲外・非数は端へ)', () => {
    const lost = (creditRate: number) => full({ purchases: byUse(1_000_000), creditRate }).uninvoicedLostCredit;
    expect(lost(0)).toBe(100_000);
    expect(lost(1)).toBe(0);
    expect(lost(0.5)).toBe(50_000);
    expect(lost(1.5)).toBe(0);
    expect(lost(-1)).toBe(100_000);
    expect(lost(Number.NaN)).toBe(100_000);
  });

  it('軽減 8% の無い分は 8% の税額で数える', () => {
    const r = full({ purchases: { taxableOnly: { standard: 0, reduced: 1_000_000 }, exemptOnly: ZERO, common: ZERO }, creditRate: 0 });
    expect(r.uninvoicedLostCredit).toBe(80_000);
  });

  it('無い分が仕入れを超えていても、控除額は負にならない (納付は売上の税まで)', () => {
    const r = calcStandardTaxDetailed({
      taxableSales: { standard: 10_000_000, reduced: 0 },
      purchases: byUse(1_000_000),
      uninvoiced: { purchases: byUse(5_000_000), creditRate: 0 },
    });
    expect(r.uninvoicedLostCredit).toBe(100_000);
    expect(r.inputCredit).toBe(0);
    expect(r.payable).toBe(1_000_000);
  });

  // 按分が要る場面: 課税売上 600 万円・非課税売上 400 万円 → 課税売上割合 60%。
  // 仕入 400 万円 (課税売上用 200 万・非課税売上用 100 万・共通 100 万)。
  const split = (method: 'itemized' | 'proportional', uninvoiced: PurchaseByUse) =>
    calcStandardTaxDetailed({
      taxableSales: { standard: 6_000_000, reduced: 0 },
      exemptSales: 4_000_000,
      purchases: byUse(2_000_000, 1_000_000, 1_000_000),
      method,
      uninvoiced: { purchases: uninvoiced, creditRate: 0.7 },
    });

  it('一括比例配分方式: 無い分も課税売上割合で按分してから、引けない割合を掛ける', () => {
    const r = split('proportional', byUse(1_000_000));
    // 全体 400,000 × 60% = 240,000。無い分 100,000 × 60% × 30% = 18,000。
    expect(r.method).toBe('proportional');
    expect(r.uninvoicedLostCredit).toBe(18_000);
    expect(r.inputCredit).toBe(222_000);
    expect(r.payable).toBe(378_000);
    // 用途に依らない (合計だけが効く)。
    expect(split('proportional', byUse(0, 1_000_000)).uninvoicedLostCredit).toBe(18_000);
    expect(split('proportional', byUse(0, 0, 1_000_000)).uninvoicedLostCredit).toBe(18_000);
  });

  it('個別対応方式: 無い分がどの用途かで、引けない額が変わる', () => {
    // 全体 = 200,000 + 100,000 × 60% = 260,000。
    const taxableOnly = split('itemized', byUse(1_000_000));
    expect(taxableOnly.method).toBe('itemized');
    expect(taxableOnly.uninvoicedLostCredit).toBe(30_000); // 100,000 × 30%
    expect(taxableOnly.inputCredit).toBe(230_000);
    // 非課税売上にだけ使う仕入は元から 1 円も引けないので、インボイスが無くても何も減らない。
    const exemptOnly = split('itemized', byUse(0, 1_000_000));
    expect(exemptOnly.uninvoicedLostCredit).toBe(0);
    expect(exemptOnly.inputCredit).toBe(260_000);
    // 共通の仕入は課税売上割合を掛けてから。
    const common = split('itemized', byUse(0, 0, 1_000_000));
    expect(common.uninvoicedLostCredit).toBe(18_000); // 100,000 × 60% × 30%
    expect(common.inputCredit).toBe(242_000);
  });
});

describe('compareInputCreditMethods: インボイスの無い仕入も数えて比べる (2026-12-18 · 税務ページ ⑩-3)', () => {
  const byUse = (taxableOnly: number, exemptOnly = 0, common = 0): PurchaseByUse => ({
    taxableOnly: { standard: taxableOnly, reduced: 0 },
    exemptOnly: { standard: exemptOnly, reduced: 0 },
    common: { standard: common, reduced: 0 },
  });
  const purchases = byUse(2_000_000, 1_000_000, 1_000_000);
  // 課税売上 600 万・非課税売上 400 万 → 60%。
  const cmp = (uninvoiced?: { purchases: PurchaseByUse; creditRate: number }) =>
    compareInputCreditMethods(purchases, 6_000_000, 4_000_000, DEFAULT_BUSINESS_CONSUMPTION_PARAMS, uninvoiced);

  it('省けば今までどおり (全部インボイスが在る)', () => {
    expect(cmp()).toEqual(compareInputCreditMethods(purchases, 6_000_000, 4_000_000));
    expect(cmp()).toMatchObject({ itemized: 260_000, proportional: 240_000, better: 'itemized' });
  });

  it('2 方式とも calcStandardTaxDetailed と同じ控除額になる (同じ式で引く)', () => {
    for (const u of [byUse(1_000_000), byUse(0, 1_000_000), byUse(0, 0, 1_000_000), byUse(300_000, 200_000, 500_000)]) {
      const uninvoiced = { purchases: u, creditRate: 0.7 };
      const c = cmp(uninvoiced);
      const base = { taxableSales: { standard: 6_000_000, reduced: 0 }, exemptSales: 4_000_000, purchases, uninvoiced };
      expect(c.itemized).toBe(calcStandardTaxDetailed({ ...base, method: 'itemized' }).inputCredit);
      expect(c.proportional).toBe(calcStandardTaxDetailed({ ...base, method: 'proportional' }).inputCredit);
    }
  });

  it('無い分が有利な方式を入れ替えうる (課税売上用の仕入が無いと個別対応が不利になる)', () => {
    // 無い分 = 課税売上用 200 万すべて・引ける割合 0 → 個別対応 260,000 − 200,000 = 60,000 / 一括 240,000 − 120,000 = 120,000。
    const c = cmp({ purchases: byUse(2_000_000), creditRate: 0 });
    expect(c).toMatchObject({ itemized: 60_000, proportional: 120_000, better: 'proportional' });
  });

  it('引けない額は全体の控除額を超えない (控除額が負にならない)', () => {
    const c = cmp({ purchases: byUse(9_000_000, 9_000_000, 9_000_000), creditRate: 0 });
    expect(c.itemized).toBe(0);
    expect(c.proportional).toBe(0);
  });

  it('引ける割合は 0..1 に収める', () => {
    expect(cmp({ purchases: byUse(1_000_000), creditRate: 1.5 })).toEqual(cmp());
    expect(cmp({ purchases: byUse(1_000_000), creditRate: -1 })).toEqual(cmp({ purchases: byUse(1_000_000), creditRate: 0 }));
  });
});

describe('compareBusinessTaxMethodsWithStandard: 本則課税の額を呼ぶ側が渡す', () => {
  const segments: BusinessSegment[] = [{ type: 'service', sales: { standard: 20_000_000, reduced: 0 } }];

  it('全額控除の式で求めた額を渡せば、compareBusinessTaxMethods と同じ答え', () => {
    const purchases = { standard: 12_000_000, reduced: 0 };
    const standard = calcStandardTax({ standard: 20_000_000, reduced: 0 }, purchases);
    expect(compareBusinessTaxMethodsWithStandard(segments, standard)).toEqual(compareBusinessTaxMethods(segments, purchases));
    const avail = { simplified: false, twentyPercent: false, thirtyPercent: true };
    expect(compareBusinessTaxMethodsWithStandard(segments, standard, DEFAULT_BUSINESS_CONSUMPTION_PARAMS, avail)).toEqual(
      compareBusinessTaxMethods(segments, purchases, DEFAULT_BUSINESS_CONSUMPTION_PARAMS, avail),
    );
  });

  it('渡した額がそのまま本則課税の額になり、最有利はその額で決まる', () => {
    // 簡易 (サービス業 50%) = 1,000,000 / 2割特例 = 400,000。
    const cheap = compareBusinessTaxMethodsWithStandard(segments, 100_000);
    expect(cheap.standard).toBe(100_000);
    expect(cheap.best).toBe('standard');
    expect(cheap.bestAmount).toBe(100_000);
    const dear = compareBusinessTaxMethodsWithStandard(segments, 1_900_000, DEFAULT_BUSINESS_CONSUMPTION_PARAMS, { twentyPercent: false });
    expect(dear.standard).toBe(1_900_000);
    expect(dear.simplified).toBe(1_000_000);
    expect(dear.twentyPercent).toBe(400_000);
    expect(dear.best).toBe('simplified');
    expect(dear.bestAmount).toBe(1_000_000);
  });

  it('還付見込み (負の額) も渡せる', () => {
    const r = compareBusinessTaxMethodsWithStandard(segments, -50_000);
    expect(r.best).toBe('standard');
    expect(r.bestAmount).toBe(-50_000);
  });
});
