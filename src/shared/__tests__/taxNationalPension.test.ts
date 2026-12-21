import { describe, it, expect } from 'vitest';
import {
  NATIONAL_PENSION_MONTHLY,
  ADDITIONAL_PENSION_MONTHLY,
  NATIONAL_PENSION_EARLY_DEBIT_DISCOUNT,
  NATIONAL_PENSION_MONTHLY_R9,
  NATIONAL_PENSION_PREPAY_R8,
  paymentRatio,
  nationalPensionPremium,
  type ExemptionLevel,
} from '../taxNationalPension';

describe('国民年金保険料 — 定数', () => {
  it('定額保険料の月額は 17,920 円 (令和8年度)', () => {
    expect(NATIONAL_PENSION_MONTHLY).toBe(17_920);
  });

  it('付加保険料の月額は 400 円', () => {
    expect(ADDITIONAL_PENSION_MONTHLY).toBe(400);
  });
});

describe('paymentRatio — 免除区分→納付割合', () => {
  it('none (免除なし) は納付 1', () => {
    expect(paymentRatio('none')).toBe(1);
  });

  it('quarter (4分の1免除) は納付 0.75', () => {
    expect(paymentRatio('quarter')).toBe(0.75);
  });

  it('half (半額免除) は納付 0.5', () => {
    expect(paymentRatio('half')).toBe(0.5);
  });

  it('threeQuarter (4分の3免除) は納付 0.25', () => {
    expect(paymentRatio('threeQuarter')).toBe(0.25);
  });

  it('full (全額免除) は納付 0', () => {
    expect(paymentRatio('full')).toBe(0);
  });

  it('studentOrDeferral (学生納付特例・納付猶予) は納付 0', () => {
    expect(paymentRatio('studentOrDeferral')).toBe(0);
  });

  it('ホワイトリスト外の区分は throw する', () => {
    expect(() => paymentRatio('unknown' as ExemptionLevel)).toThrow(/unknown exemption level/);
  });

  it('プロトタイプ汚染値 (toString) も throw する', () => {
    expect(() => paymentRatio('toString' as ExemptionLevel)).toThrow(/unknown exemption level/);
  });
});

describe('nationalPensionPremium — 既定値', () => {
  it('引数なしで 12 か月・免除なし・付加なしの満額を返す', () => {
    expect(nationalPensionPremium()).toEqual({
      baseMonthly: 17_920,
      paymentRatio: 1,
      months: 12,
      basePremium: 215_040,
      additionalPremium: 0,
      total: 215_040,
    });
  });

  it('空オブジェクトでも引数なしと同じ結果を返す', () => {
    expect(nationalPensionPremium({})).toEqual(nationalPensionPremium());
  });
});

describe('nationalPensionPremium — months', () => {
  it('months=1 は月額 1 か月分', () => {
    const r = nationalPensionPremium({ months: 1 });
    expect(r.months).toBe(1);
    expect(r.basePremium).toBe(17_920);
    expect(r.total).toBe(17_920);
  });

  it('months=12 は月額 12 か月分', () => {
    expect(nationalPensionPremium({ months: 12 }).basePremium).toBe(215_040);
  });

  it('months=24 (任意の正整数、複数年分) を受け付ける', () => {
    const r = nationalPensionPremium({ months: 24 });
    expect(r.months).toBe(24);
    expect(r.basePremium).toBe(430_080);
  });
});

describe('nationalPensionPremium — 免除区分ごとの基本保険料 (12 か月)', () => {
  // 令和8年度の公表額 (日本年金機構): 4分の1免除 13,440 円・半額免除 8,960 円・4分の3免除 4,480 円
  it('none は満額 215,040 円', () => {
    expect(nationalPensionPremium({ exemption: 'none' }).basePremium).toBe(215_040);
  });

  it('quarter (納付3/4) は 13,440 × 12 = 161,280 円', () => {
    const r = nationalPensionPremium({ exemption: 'quarter' });
    expect(r.paymentRatio).toBe(0.75);
    expect(r.basePremium).toBe(161_280);
  });

  it('half (納付1/2) は 8,960 × 12 = 107,520 円', () => {
    const r = nationalPensionPremium({ exemption: 'half' });
    expect(r.paymentRatio).toBe(0.5);
    expect(r.basePremium).toBe(107_520);
  });

  it('threeQuarter (納付1/4) は 4,480 × 12 = 53,760 円', () => {
    const r = nationalPensionPremium({ exemption: 'threeQuarter' });
    expect(r.paymentRatio).toBe(0.25);
    expect(r.basePremium).toBe(53_760);
  });

  it('full (全額免除) は基本保険料 0', () => {
    const r = nationalPensionPremium({ exemption: 'full' });
    expect(r.paymentRatio).toBe(0);
    expect(r.basePremium).toBe(0);
  });

  it('studentOrDeferral は基本保険料 0', () => {
    const r = nationalPensionPremium({ exemption: 'studentOrDeferral' });
    expect(r.paymentRatio).toBe(0);
    expect(r.basePremium).toBe(0);
  });
});

describe('nationalPensionPremium — 1 か月の額を 10 円単位に丸めてから月数を乗じる', () => {
  // 令和7年度 (月額 17,510 円) の公表額で確かめる: 1 円単位なら 13,133 / 8,755 / 4,378 になる。
  const R7 = 17_510;

  it('quarter 1 か月は 13,132.5 → 13,130 円 (日本年金機構の令和7年度の公表額)', () => {
    expect(nationalPensionPremium({ exemption: 'quarter', months: 1, monthly: R7 }).basePremium).toBe(13_130);
  });

  it('half 1 か月は 8,755 → 8,760 円 (5 円は切り上げ)', () => {
    expect(nationalPensionPremium({ exemption: 'half', months: 1, monthly: R7 }).basePremium).toBe(8_760);
  });

  it('threeQuarter 1 か月は 4,377.5 → 4,380 円', () => {
    expect(nationalPensionPremium({ exemption: 'threeQuarter', months: 1, monthly: R7 }).basePremium).toBe(4_380);
  });

  it('quarter 2 か月は 13,130 × 2 = 26,260 円 (合計後に丸めるのではない)', () => {
    expect(nationalPensionPremium({ exemption: 'quarter', months: 2, monthly: R7 }).basePremium).toBe(26_260);
  });

  it('月額と付加の月額を渡すとそれで計算する', () => {
    const r = nationalPensionPremium({ months: 2, monthly: 10_000, withAdditional: true, additionalMonthly: 500 });
    expect(r).toEqual({ baseMonthly: 10_000, paymentRatio: 1, months: 2, basePremium: 20_000, additionalPremium: 1_000, total: 21_000 });
  });

  it('月額 0・付加の月額 0 は受け付ける (境目)', () => {
    expect(nationalPensionPremium({ monthly: 0 }).total).toBe(0);
    expect(nationalPensionPremium({ withAdditional: true, additionalMonthly: 0 }).additionalPremium).toBe(0);
  });

  it('月額・付加の月額が負・非有限だと throw', () => {
    expect(() => nationalPensionPremium({ monthly: -1 })).toThrow(/monthly must be a finite number >= 0/);
    expect(() => nationalPensionPremium({ monthly: Number.NaN })).toThrow(/monthly/);
    expect(() => nationalPensionPremium({ additionalMonthly: -1 })).toThrow(/additionalMonthly must be a finite number >= 0/);
    expect(() => nationalPensionPremium({ additionalMonthly: Number.POSITIVE_INFINITY })).toThrow(/additionalMonthly/);
  });
});

describe('nationalPensionPremium — 付加保険料 ON/OFF', () => {
  it('withAdditional=false は付加 0', () => {
    expect(nationalPensionPremium({ withAdditional: false }).additionalPremium).toBe(0);
  });

  it('withAdditional 既定 (省略) は付加 0', () => {
    expect(nationalPensionPremium({}).additionalPremium).toBe(0);
  });

  it('withAdditional=true・12 か月は 400 × 12 = 4,800 円', () => {
    const r = nationalPensionPremium({ withAdditional: true });
    expect(r.additionalPremium).toBe(4_800);
    expect(r.total).toBe(219_840);
  });

  it('withAdditional=true・1 か月は 400 円', () => {
    expect(nationalPensionPremium({ withAdditional: true, months: 1 }).additionalPremium).toBe(400);
  });
});

describe('nationalPensionPremium — 付加は免除の影響を受けない (独立性)', () => {
  it('full (基本0) でも付加加入なら付加は満額 4,800 円', () => {
    const r = nationalPensionPremium({ exemption: 'full', withAdditional: true });
    expect(r.basePremium).toBe(0);
    expect(r.additionalPremium).toBe(4_800);
    expect(r.total).toBe(4_800);
  });

  it('half でも付加は満額で total = 107520 + 4800 = 112,320 円', () => {
    const r = nationalPensionPremium({ exemption: 'half', withAdditional: true });
    expect(r.basePremium).toBe(107_520);
    expect(r.additionalPremium).toBe(4_800);
    expect(r.total).toBe(112_320);
  });

  it('studentOrDeferral (基本0) でも付加加入なら付加は満額 4,800 円', () => {
    const r = nationalPensionPremium({ exemption: 'studentOrDeferral', withAdditional: true });
    expect(r.basePremium).toBe(0);
    expect(r.additionalPremium).toBe(4_800);
    expect(r.total).toBe(4_800);
  });
});

describe('nationalPensionPremium — total は基本 + 付加', () => {
  it('none・付加なしは total = basePremium', () => {
    const r = nationalPensionPremium({ exemption: 'none' });
    expect(r.total).toBe(215_040);
  });

  it('none・付加ありは total = 215040 + 4800 = 219,840 円', () => {
    expect(nationalPensionPremium({ exemption: 'none', withAdditional: true }).total).toBe(219_840);
  });
});

describe('nationalPensionPremium — months の入力検証', () => {
  it('months=0 は throw する', () => {
    expect(() => nationalPensionPremium({ months: 0 })).toThrow(/positive integer/);
  });

  it('months が負は throw する', () => {
    expect(() => nationalPensionPremium({ months: -1 })).toThrow(/positive integer/);
  });

  it('months が非整数は throw する', () => {
    expect(() => nationalPensionPremium({ months: 1.5 })).toThrow(/positive integer/);
  });

  it('months が NaN は throw する', () => {
    expect(() => nationalPensionPremium({ months: Number.NaN })).toThrow(/positive integer/);
  });

  it('months が Infinity は throw する', () => {
    expect(() => nationalPensionPremium({ months: Number.POSITIVE_INFINITY })).toThrow(
      /positive integer/,
    );
  });
});

describe('nationalPensionPremium — exemption の入力検証', () => {
  it('ホワイトリスト外の exemption は throw する', () => {
    expect(() => nationalPensionPremium({ exemption: 'bogus' as ExemptionLevel })).toThrow(
      /unknown exemption level/,
    );
  });
});

describe('前納 (まとめ払い) の表 —— 令和8年度の日本年金機構の公表額 (2026-12-21)', () => {
  it('★ どの行も「毎月納めた場合の合計 − 前納額 = 割引額」が成り立つ', () => {
    for (const r of NATIONAL_PENSION_PREPAY_R8) {
      expect(r.monthlyTotal - r.prepaid, `${r.period} ${r.method}`).toBe(r.discount);
    }
  });

  it('毎月納めた場合の合計は月額から導ける (6 か月・1 年・2 年)', () => {
    const totals = new Map(NATIONAL_PENSION_PREPAY_R8.map((r) => [r.period, r.monthlyTotal]));
    expect(totals.get('6 か月')).toBe(NATIONAL_PENSION_MONTHLY * 6);
    expect(totals.get('1 年')).toBe(NATIONAL_PENSION_MONTHLY * 12);
    expect(totals.get('2 年')).toBe(NATIONAL_PENSION_MONTHLY * 12 + NATIONAL_PENSION_MONTHLY_R9 * 12);
  });

  it('公表額そのもの (現金 1 年 211,220 円 / 口座振替 2 年 417,150 円 ほか) と、口座振替のほうが割引が大きいこと', () => {
    expect(NATIONAL_PENSION_PREPAY_R8.map((r) => [r.period, r.method, r.prepaid, r.discount])).toEqual([
      ['6 か月', '現金・クレジットカード', 106_650, 870],
      ['6 か月', '口座振替', 106_300, 1_220],
      ['1 年', '現金・クレジットカード', 211_220, 3_820],
      ['1 年', '口座振替', 210_530, 4_510],
      ['2 年', '現金・クレジットカード', 418_510, 16_010],
      ['2 年', '口座振替', 417_150, 17_370],
    ]);
    expect(NATIONAL_PENSION_EARLY_DEBIT_DISCOUNT).toBe(60);
    expect(NATIONAL_PENSION_MONTHLY_R9).toBe(18_290);
  });
});

