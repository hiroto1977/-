/**
 * 経営サマリーの消費税の概算 —— **本則課税をくわしく計算する**欄の読み替え (2026-12-18)。
 *
 * 見る物:
 *   - 画面の欄 (合計と「うち」の額) が、共有の計算の入力へ正しく組まれること
 *   - 「うち」の額が合計を超えたら合計で止め、止めたことを文で述べること
 *   - 「なぜこの引き方になったか」の文が、外れた要件だけを名指しすること
 *   - インボイスの無い仕入で引ける割合の選択肢が、段の表から組まれること
 */
import { describe, expect, it } from 'vitest';
import {
  CREDIT_METHOD_LABEL,
  NO_INVOICE_CREDIT_KEY,
  creditablePurchases,
  rescaleShare,
  defaultInvoiceRateKey,
  invoiceRateOf,
  invoiceRateOptions,
  shareOf,
  standardCardInput,
  standardCardIssues,
  standardCreditNote,
  standardPayableLine,
  type StandardCardFields,
} from '../standardTaxCard';
import { calcStandardTaxDetailed, DEFAULT_BUSINESS_CONSUMPTION_PARAMS } from '../../../shared/taxConsumptionBusiness';
import { INVOICE_TRANSITION_STAGES } from '../../../shared/invoiceTransition';

/** 課税売上 1,000 万円・課税仕入 400 万円。他は空欄 (0)。 */
const BASE: StandardCardFields = {
  sales: 10_000_000,
  reducedSales: 0,
  purchases: 4_000_000,
  reducedPurchases: 0,
  exemptSales: 0,
  exportSales: 0,
  uninvoicedPurchases: 0,
  uninvoicedCreditRate: 0.8,
  method: 'proportional',
  exemptOnlyPurchases: 0,
  commonPurchases: 0,
};
const fields = (over: Partial<StandardCardFields>): StandardCardFields => ({ ...BASE, ...over });
const ZERO = { standard: 0, reduced: 0 };
const yen = (n: number): string => `¥${n}`;

describe('shareOf: 全体に対する部分の割合', () => {
  it('部分 ÷ 全体。全体を超えたら 1 で止める', () => {
    expect(shareOf(1, 4)).toBe(0.25);
    expect(shareOf(4, 4)).toBe(1);
    expect(shareOf(5, 4)).toBe(1);
  });

  it('全体が 0 以下・非数なら 0 (0 ÷ 0 を出さない)', () => {
    expect(shareOf(0, 0)).toBe(0);
    expect(shareOf(5, 0)).toBe(0);
    expect(shareOf(1, -4)).toBe(0);
    expect(shareOf(1, Number.NaN)).toBe(0);
  });

  it('部分が負・非数なら 0', () => {
    expect(shareOf(-1, 4)).toBe(0);
    expect(shareOf(Number.NaN, 4)).toBe(0);
  });
});

describe('standardCardInput: 画面の欄 → 共有の計算の入力', () => {
  it('空欄ばかりなら、売上も仕入も全部が標準 10%・課税売上用', () => {
    expect(standardCardInput(BASE)).toEqual({
      taxableSales: { standard: 10_000_000, reduced: 0 },
      exportSales: 0,
      exemptSales: 0,
      purchases: { taxableOnly: { standard: 4_000_000, reduced: 0 }, exemptOnly: ZERO, common: ZERO },
      method: 'proportional',
      uninvoiced: { purchases: { taxableOnly: ZERO, exemptOnly: ZERO, common: ZERO }, creditRate: 0.8 },
    });
  });

  it('軽減 8% の売上は課税売上高の内数 (超えたら課税売上高で止める・負は 0)', () => {
    expect(standardCardInput(fields({ reducedSales: 3_000_000 })).taxableSales).toEqual({ standard: 7_000_000, reduced: 3_000_000 });
    expect(standardCardInput(fields({ reducedSales: 20_000_000 })).taxableSales).toEqual({ standard: 0, reduced: 10_000_000 });
    expect(standardCardInput(fields({ reducedSales: -5 })).taxableSales).toEqual({ standard: 10_000_000, reduced: 0 });
    expect(standardCardInput(fields({ sales: -1, reducedSales: 5 })).taxableSales).toEqual(ZERO);
  });

  it('軽減 8% の仕入は、仕入の全部の用途に同じ割合で含まれる', () => {
    const p = standardCardInput(fields({ reducedPurchases: 1_000_000, exemptOnlyPurchases: 1_000_000, commonPurchases: 2_000_000 })).purchases;
    expect(p).toEqual({
      taxableOnly: { standard: 750_000, reduced: 250_000 },
      exemptOnly: { standard: 750_000, reduced: 250_000 },
      common: { standard: 1_500_000, reduced: 500_000 },
    });
  });

  it('用途の内訳は課税仕入高の内数 —— 残りが課税売上用。超えた分は数えない', () => {
    const use = (exemptOnlyPurchases: number, commonPurchases: number) => {
      const p = standardCardInput(fields({ exemptOnlyPurchases, commonPurchases })).purchases;
      return [p.taxableOnly.standard, p.exemptOnly.standard, p.common.standard];
    };
    expect(use(1_000_000, 2_000_000)).toEqual([1_000_000, 1_000_000, 2_000_000]);
    expect(use(5_000_000, 2_000_000)).toEqual([0, 4_000_000, 0]);
    expect(use(3_000_000, 2_000_000)).toEqual([0, 3_000_000, 1_000_000]);
    expect(use(-1, -1)).toEqual([4_000_000, 0, 0]);
  });

  it('インボイスの無い仕入は、仕入の全部の用途・税率に同じ割合で含まれる', () => {
    const u = standardCardInput(
      fields({ reducedPurchases: 1_000_000, commonPurchases: 2_000_000, uninvoicedPurchases: 1_000_000, uninvoicedCreditRate: 0.7 }),
    ).uninvoiced;
    // 仕入 400 万のうち 100 万 = 25%。用途 (課税売上用 200 万・共通 200 万) と軽減 25% のそれぞれの 25%。
    expect(u).toEqual({
      purchases: {
        taxableOnly: { standard: 375_000, reduced: 125_000 },
        exemptOnly: ZERO,
        common: { standard: 375_000, reduced: 125_000 },
      },
      creditRate: 0.7,
    });
  });

  it('非課税売上・免税売上・方式はそのまま渡す (負は 0)', () => {
    const i = standardCardInput(fields({ exemptSales: 3_000_000, exportSales: 2_000_000, method: 'itemized' }));
    expect(i.exemptSales).toBe(3_000_000);
    expect(i.exportSales).toBe(2_000_000);
    expect(i.method).toBe('itemized');
    const neg = standardCardInput(fields({ exemptSales: -1, exportSales: -1 }));
    expect(neg.exemptSales).toBe(0);
    expect(neg.exportSales).toBe(0);
  });

  it('★ 通しの額: 軽減 8% とインボイスの無い仕入を入れた本則課税', () => {
    // 売上の税 = 800 万 × 10% + 200 万 × 8% = 960,000
    // 仕入の税 = 300 万 × 10% + 100 万 × 8% = 380,000
    // 無い分 = 仕入の 25% → 95,000。うち引けないのは 20% = 19,000。
    const r = calcStandardTaxDetailed(
      standardCardInput(fields({ reducedSales: 2_000_000, reducedPurchases: 1_000_000, uninvoicedPurchases: 1_000_000 })),
    );
    expect(r.method).toBe('full');
    expect(r.salesTax).toBe(960_000);
    expect(r.inputTaxTotal).toBe(380_000);
    expect(r.uninvoicedLostCredit).toBe(19_000);
    expect(r.inputCredit).toBe(361_000);
    expect(r.payable).toBe(599_000);
  });

  it('★ 割り振りに依らない: 全額控除と一括比例配分方式は、用途の内訳を変えても答えが同じ', () => {
    const payable = (over: Partial<StandardCardFields>) =>
      calcStandardTaxDetailed(standardCardInput(fields({ reducedPurchases: 1_000_000, uninvoicedPurchases: 1_000_000, ...over }))).payable;
    // 全額控除 (非課税売上なし)
    expect(payable({ exemptOnlyPurchases: 1_000_000, commonPurchases: 2_000_000 })).toBe(payable({}));
    // 一括比例配分 (課税売上割合 50%)
    const half = { exemptSales: 10_000_000 } as const;
    expect(payable({ ...half, exemptOnlyPurchases: 1_000_000, commonPurchases: 2_000_000 })).toBe(payable(half));
    // 対照: 個別対応方式は内訳で変わる (同じ答えなら、上の 2 つは何も確かめていない)。
    expect(payable({ ...half, method: 'itemized', exemptOnlyPurchases: 1_000_000, commonPurchases: 2_000_000 })).not.toBe(
      payable({ ...half, method: 'itemized' }),
    );
  });
});

describe('standardCardIssues: 「うち」の額が合計を超えた欄を述べる', () => {
  it('どれも合計以内なら何も言わない (ちょうど同じ額は超えていない)', () => {
    expect(standardCardIssues(BASE)).toEqual([]);
    expect(
      standardCardIssues(
        fields({
          reducedSales: 10_000_000,
          reducedPurchases: 4_000_000,
          uninvoicedPurchases: 4_000_000,
          method: 'itemized',
          exemptOnlyPurchases: 1_000_000,
          commonPurchases: 3_000_000,
        }),
      ),
    ).toEqual([]);
  });

  it('超えた欄を 1 文ずつ、止めたことと一緒に述べる', () => {
    expect(standardCardIssues(fields({ reducedSales: 10_000_001 }))).toEqual([
      '軽減 8% の売上が課税売上高を超えています。課税売上高と同じ額として計算しています。',
    ]);
    expect(standardCardIssues(fields({ reducedPurchases: 4_000_001 }))).toEqual([
      '軽減 8% の仕入が課税仕入高を超えています。課税仕入高と同じ額として計算しています。',
    ]);
    expect(standardCardIssues(fields({ uninvoicedPurchases: 4_000_001 }))).toEqual([
      'インボイスの無い仕入が課税仕入高を超えています。課税仕入高と同じ額として計算しています。',
    ]);
    expect(standardCardIssues(fields({ method: 'itemized', exemptOnlyPurchases: 1_000_001, commonPurchases: 3_000_000 }))).toEqual([
      '非課税売上にだけ使う仕入と共通の仕入の合計が課税仕入高を超えています。超えた分は数えていません。',
    ]);
  });

  it('用途の内訳は個別対応方式のときだけ見る (一括比例配分では欄が出ていない)', () => {
    expect(standardCardIssues(fields({ method: 'proportional', exemptOnlyPurchases: 9_000_000, commonPurchases: 9_000_000 }))).toEqual([]);
  });

  it('負の合計は 0 として比べる・負の「うち」は 0 として比べる', () => {
    expect(standardCardIssues(fields({ sales: -1, purchases: -1 }))).toEqual([]);
    expect(standardCardIssues(fields({ sales: -1, reducedSales: 1 }))).toHaveLength(1);
    expect(
      standardCardIssues(fields({ reducedSales: -1, reducedPurchases: -1, uninvoicedPurchases: -1, method: 'itemized', exemptOnlyPurchases: -9, commonPurchases: 4_000_000 })),
    ).toEqual([]);
    expect(standardCardIssues(fields({ method: 'itemized', exemptOnlyPurchases: 4_000_000, commonPurchases: -9 }))).toEqual([]);
  });

  it('いくつも超えていれば、欄の順に全部述べる', () => {
    const all = standardCardIssues(
      fields({ reducedSales: 99_000_000, reducedPurchases: 99_000_000, uninvoicedPurchases: 99_000_000, method: 'itemized', exemptOnlyPurchases: 99_000_000 }),
    );
    expect(all.map((m) => m.slice(0, 8))).toEqual(['軽減 8% の売', '軽減 8% の仕', 'インボイスの無い', '非課税売上にだけ']);
  });
});

describe('standardCreditNote: なぜこの引き方になったか', () => {
  const note = (over: Partial<StandardCardFields>, p = DEFAULT_BUSINESS_CONSUMPTION_PARAMS): string => {
    const f = fields(over);
    return standardCreditNote(calcStandardTaxDetailed(standardCardInput(f), p), f, yen, p);
  };
  const HEAD_RATIO = '課税売上割合が 50.0% で 95% に届かないため、仕入の消費税は全額を引けません。';

  it('全額を引けるときは、2 つの要件を台帳の値で言う', () => {
    expect(note({})).toBe('課税売上割合が 95% 以上で、課税売上高が ¥500000000 以下のため、仕入の消費税を全額引けます。');
  });

  it('売上が 1 円も無いときは、課税売上割合を出せないことを言う', () => {
    expect(note({ sales: 0 })).toBe(
      '売上が 0 のため、課税売上割合は 0% として計算しています。売上の無い期の扱いは税理士に確認してください。',
    );
    // 非課税売上だけ・免税売上だけなら「売上が 0」ではない。
    expect(note({ sales: 0, exemptSales: 1 })).toContain('課税売上割合が 0.0% で 95% に届かないため、');
    expect(note({ sales: 0, exportSales: 1 })).toContain('全額引けます');
  });

  it('課税売上割合が足りないとき: その要件だけを名指しし、一括比例配分方式の決まりを添える', () => {
    expect(note({ exemptSales: 10_000_000 })).toBe(
      `${HEAD_RATIO}一括比例配分方式で按分しています。一括比例配分方式は、選ぶと 2 年間続けて使う決まりです。`,
    );
  });

  it('課税売上高が上限を超えるとき: その要件だけを名指しする (割合ちょうど 95% は足りている)', () => {
    // 5.7 億 ÷ (5.7 億 + 0.3 億) = 95% ちょうど。
    expect(note({ sales: 570_000_000, exemptSales: 30_000_000 })).toBe(
      '課税売上高が ¥500000000 を超えるため、仕入の消費税は全額を引けません。一括比例配分方式で按分しています。一括比例配分方式は、選ぶと 2 年間続けて使う決まりです。',
    );
    // 免税売上も課税売上高に数える。
    expect(note({ sales: 400_000_000, exportSales: 100_000_001 })).toContain('課税売上高が ¥500000000 を超えるため');
  });

  it('両方外れたら両方を言う。課税売上高がちょうど上限なら、割合だけを言う', () => {
    expect(note({ sales: 600_000_000, exemptSales: 600_000_000 })).toContain(
      '課税売上割合が 50.0% で 95% に届かない・課税売上高が ¥500000000 を超えるため、',
    );
    const atCeiling = note({ sales: 500_000_000, exemptSales: 500_000_000 });
    expect(atCeiling.startsWith(HEAD_RATIO)).toBe(true);
  });

  it('個別対応方式: 内訳が空欄なら、引ける額が多めに出ることを言う', () => {
    expect(note({ exemptSales: 10_000_000, method: 'itemized' })).toBe(
      `${HEAD_RATIO}個別対応方式で按分しています。用途の内訳が空欄のため、仕入をすべて課税売上のための仕入として計算しています（引ける額が多めに出ます）。内訳を入れるか、一括比例配分方式を選んでください。`,
    );
  });

  it('個別対応方式: 内訳がどちらか 1 つでも在れば、余計なことは言わない', () => {
    const plain = `${HEAD_RATIO}個別対応方式で按分しています。`;
    expect(note({ exemptSales: 10_000_000, method: 'itemized', commonPurchases: 1_000_000 })).toBe(plain);
    expect(note({ exemptSales: 10_000_000, method: 'itemized', exemptOnlyPurchases: 1_000_000 })).toBe(plain);
    expect(note({ exemptSales: 10_000_000, method: 'itemized', exemptOnlyPurchases: 1_000_000, commonPurchases: 1_000_000 })).toBe(plain);
    // 負の値は「入れていない」と同じ。
    expect(note({ exemptSales: 10_000_000, method: 'itemized', exemptOnlyPurchases: -1, commonPurchases: -1 })).toContain('用途の内訳が空欄');
  });

  it('境目の数は台帳の値から刷る (上書きすると文も判定も動く)', () => {
    const p = { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, fullCreditRatioThreshold: 0.995, fullCreditSalesThreshold: 100_000_000 };
    expect(note({}, p)).toBe('課税売上割合が 99.5% 以上で、課税売上高が ¥100000000 以下のため、仕入の消費税を全額引けます。');
    // 課税売上割合 99% は既定なら全額控除だが、上書き後は足りない。
    expect(note({ sales: 99_000_000, exemptSales: 1_000_000 }, p)).toContain('課税売上割合が 99.0% で 99.5% に届かないため、');
    expect(note({ sales: 99_000_000, exemptSales: 1_000_000 })).toContain('全額引けます');
  });

  it('方式の呼び名', () => {
    expect(CREDIT_METHOD_LABEL).toEqual({ full: '全額控除', itemized: '個別対応方式', proportional: '一括比例配分方式' });
  });
});

describe('standardPayableLine: 内訳の最後の 1 行', () => {
  it('納める額はそのまま。0 円も「納める額」', () => {
    expect(standardPayableLine(599_000, yen)).toBe('納める額（本則課税）: ¥599000');
    expect(standardPayableLine(0, yen)).toBe('納める額（本則課税）: ¥0');
  });

  it('仕入の税が上回れば「還付の見込み」と言い、額は正の数で出す', () => {
    expect(standardPayableLine(-50_000, yen)).toBe('還付の見込み（本則課税）: ¥50000');
  });

  it('非有限は 0 円として言う (計算の側と同じ約束 ——「￥NaN」と刷らない)', () => {
    expect(standardPayableLine(Number.NaN, yen)).toBe('納める額（本則課税）: ¥0');
    expect(standardPayableLine(Number.NEGATIVE_INFINITY, yen)).toBe('納める額（本則課税）: ¥0');
    expect(standardPayableLine(Number.POSITIVE_INFINITY, yen)).toBe('納める額（本則課税）: ¥0');
  });
});

describe('インボイスの無い仕入で引ける割合の選択肢', () => {
  it('段の表から組み、最後に「引けない」を足す', () => {
    expect(invoiceRateOptions()).toEqual([
      { key: '2023-10-01', rate: 0.8, label: '80%（2026年9月まで）' },
      { key: '2026-10-01', rate: 0.7, label: '70%（2028年9月まで）' },
      { key: '2028-10-01', rate: 0.5, label: '50%（2030年9月まで）' },
      { key: '2030-10-01', rate: 0.3, label: '30%（2031年9月まで）' },
      { key: 'none', rate: 0, label: '0%（経過措置の終了後）' },
    ]);
    expect(NO_INVOICE_CREDIT_KEY).toBe('none');
    // 表の件数 + 1。表を写していない (段が増えれば選択肢も増える)。
    expect(invoiceRateOptions()).toHaveLength(INVOICE_TRANSITION_STAGES.length + 1);
    expect(invoiceRateOptions([{ from: '2040-01-01', to: '2040-12-31', rate: 0.25 }])).toEqual([
      { key: '2040-01-01', rate: 0.25, label: '25%（2040年12月まで）' },
      { key: 'none', rate: 0, label: '0%（経過措置の終了後）' },
    ]);
  });

  it('最初に選んでおくのは今日の段。段の外なら「引けない」', () => {
    expect(defaultInvoiceRateKey(new Date(2026, 11, 18))).toBe('2026-10-01');
    expect(defaultInvoiceRateKey(new Date(2026, 8, 30))).toBe('2023-10-01');
    expect(defaultInvoiceRateKey(new Date(2031, 9, 1))).toBe('none');
    expect(defaultInvoiceRateKey(new Date(2023, 8, 30))).toBe('none');
    expect(defaultInvoiceRateKey(new Date(Number.NaN))).toBe('none');
    expect(defaultInvoiceRateKey(new Date(2040, 5, 1), [{ from: '2040-01-01', to: '2040-12-31', rate: 0.25 }])).toBe('2040-01-01');
  });

  it('選んだ値から割合を引く。知らない値は 0 (多めに引く側へ倒さない)', () => {
    expect(invoiceRateOf('2023-10-01')).toBe(0.8);
    expect(invoiceRateOf('2026-10-01')).toBe(0.7);
    expect(invoiceRateOf('2030-10-01')).toBe(0.3);
    expect(invoiceRateOf('none')).toBe(0);
    expect(invoiceRateOf('知らない値')).toBe(0);
    expect(invoiceRateOf('2040-01-01', [{ from: '2040-01-01', to: '2040-12-31', rate: 0.25 }])).toBe(0.25);
  });
});

describe('税務ページの消費税: ⑩ の「うち」の額を移す・⑩-2 の引ける仕入高', () => {
  it('rescaleShare: ⑩ の課税仕入に対する割合を、⑩-3 の合計へ当てる', () => {
    expect(rescaleShare(300_000, 3_000_000, 2_000_000)).toBeCloseTo(200_000, 6);
    expect(rescaleShare(0, 3_000_000, 2_000_000)).toBe(0);
    // 割合は 1 で止める (「うち」の額は合計を超えない)。
    expect(rescaleShare(9_000_000, 3_000_000, 2_000_000)).toBe(2_000_000);
    // ⑩ の課税仕入が 0 なら割合は出せない —— 0。⑩-3 の合計が負や NaN でも 0。
    expect(rescaleShare(300_000, 0, 2_000_000)).toBe(0);
    expect(rescaleShare(300_000, 3_000_000, -5)).toBe(0);
    expect(rescaleShare(300_000, 3_000_000, Number.NaN)).toBe(0);
  });

  it('creditablePurchases: 無い分のうち引けない割合だけ仕入高を減らす', () => {
    expect(creditablePurchases(3_000_000, 0, 0.7)).toBe(3_000_000);
    expect(creditablePurchases(3_000_000, 1_000_000, 0.7)).toBeCloseTo(2_700_000, 6);
    expect(creditablePurchases(3_000_000, 1_000_000, 1)).toBe(3_000_000);
    expect(creditablePurchases(3_000_000, 1_000_000, 0)).toBe(2_000_000);
    // 無い分は合計で止める。割合は 0..1 に収める。
    expect(creditablePurchases(3_000_000, 9_000_000, 0)).toBe(0);
    expect(creditablePurchases(3_000_000, 1_000_000, 1.5)).toBe(3_000_000);
    expect(creditablePurchases(3_000_000, 1_000_000, -1)).toBe(2_000_000);
    expect(creditablePurchases(-5, 1_000_000, 0)).toBe(0);
  });

  it('★ ⑩-2 の式は、全額控除の calcStandardTaxDetailed と同じ控除額を出す (税率に依らない)', () => {
    const f: StandardCardFields = { ...BASE, purchases: 3_000_000, uninvoicedPurchases: 1_000_000, uninvoicedCreditRate: 0.7 };
    const b = calcStandardTaxDetailed(standardCardInput(f));
    expect(b.method).toBe('full');
    expect(creditablePurchases(f.purchases, f.uninvoicedPurchases, f.uninvoicedCreditRate) * 0.1).toBeCloseTo(b.inputCredit, 6);
  });
});
