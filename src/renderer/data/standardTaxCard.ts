/**
 * 経営サマリーの「消費税の概算」で、**本則課税をくわしく計算する**ための組み立て (2026-12-18)。
 *
 * ## なぜ在るか
 *
 * このカードの本則課税は 2026-12-18 まで「課税売上高 × 10% − 課税仕入高 × 10%」だけで、
 * 簡易課税には事業区分の欄が在るのに、本則課税には入れる欄が 1 つも無かった。
 * 軽減税率 8%・非課税売上 (課税売上割合)・免税売上・インボイスの無い仕入れは
 * どれも本則課税の納付額を動かすのに、カードは「未考慮」と注記するだけだった。
 *
 * ## 何をするか
 *
 * 画面の欄 (どれも合計と「うち」の額) を、共有の計算 `calcStandardTaxDetailed` の入力へ組む。
 * 計算そのものは共有の側に 1 つだけ在り、ここは**欄の読み替え**だけを持つ
 * (`.tsx` は変異検査の母集団の外なので、判断は画面から出してここに置く)。
 *
 * ## 概算の前提 (画面も同じことを述べる)
 *
 * 画面が受け取るのは「課税仕入高の合計」と「うち軽減 8% の分」「うちインボイスの無い分」
 * 「うち非課税売上にだけ使う分 / 共通の分」で、**それぞれの重なりは訊かない** (訊くと欄が 12 に増える)。
 * 重なりは**同じ割合で含まれる**ものとして割り振る —— たとえば仕入の 2 割が軽減 8% なら、
 * 共通の仕入の 2 割も、インボイスの無い仕入の 2 割も軽減 8% として数える。
 * この前提が答えを動かすのは「按分が要る」かつ「軽減かインボイス無しが在る」ときの個別対応方式だけで、
 * 全額控除と一括比例配分方式では合計しか効かないので答えは変わらない
 * (`standardTaxCard.test.ts` の「割り振りに依らない」が留める)。
 */
import { finiteOr0, nonNeg } from '../../shared/num';
import type { AmountByRate } from '../../shared/taxConsumption';
import {
  DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
  type BusinessConsumptionParams,
  type InputCreditMethod,
  type PurchaseByUse,
  type StandardTaxBreakdown,
  type StandardTaxInput,
} from '../../shared/taxConsumptionBusiness';
import {
  INVOICE_TRANSITION_STAGES,
  invoiceTransitionPercent,
  invoiceTransitionStageMonth,
  invoiceTransitionStageOn,
  type InvoiceTransitionStage,
} from '../../shared/invoiceTransition';

/** 全額を引けないときに選べる方式。 */
export type CardCreditMethod = Exclude<InputCreditMethod, 'full'>;

/** 画面の欄 (すべて税抜・年・円)。読めない欄・空欄は呼ぶ側が 0 にして渡す。 */
export interface StandardCardFields {
  /** 課税売上高 (10% と 8% が乗る売上の合計。免税売上は含めない)。 */
  readonly sales: number;
  /** うち軽減税率 8% の売上。 */
  readonly reducedSales: number;
  /** 課税仕入高 (合計)。 */
  readonly purchases: number;
  /** うち軽減税率 8% の仕入。 */
  readonly reducedPurchases: number;
  /** 非課税売上高 (住宅家賃・利子など)。 */
  readonly exemptSales: number;
  /** 免税売上高 (輸出など)。 */
  readonly exportSales: number;
  /** 課税仕入高のうち、インボイスの無い分。 */
  readonly uninvoicedPurchases: number;
  /** インボイスの無い仕入の消費税のうち、引ける割合 (0..1)。 */
  readonly uninvoicedCreditRate: number;
  /** 全額を引けないときの方式。 */
  readonly method: CardCreditMethod;
  /** 課税仕入高のうち、非課税売上にだけ使う分 (個別対応方式)。 */
  readonly exemptOnlyPurchases: number;
  /** 課税仕入高のうち、課税売上と非課税売上の両方に使う分 (個別対応方式)。 */
  readonly commonPurchases: number;
}

/**
 * 全体に対する部分の割合 (0..1)。全体が 0 以下なら 0。
 *
 * 部分が全体を超えていたら 1 で止める (「うち」の額は合計を超えない)。
 */
export function shareOf(part: number, whole: number): number {
  const w = nonNeg(whole);
  if (w <= 0) return 0;
  return Math.min(1, nonNeg(part) / w);
}

/** 額を、軽減 8% の割合で税率別に分ける。 */
function byRate(amount: number, reducedShare: number): AmountByRate {
  return { standard: amount * (1 - reducedShare), reduced: amount * reducedShare };
}

/**
 * 画面の欄を、共有の計算 (`calcStandardTaxDetailed`) の入力へ組む。
 *
 * 「うち」の額が合計を超えていたら合計で止める (超えていることは `standardCardIssues` が述べる)。
 */
export function standardCardInput(f: StandardCardFields): StandardTaxInput {
  const sales = nonNeg(f.sales);
  const reducedSales = Math.min(sales, nonNeg(f.reducedSales));

  const total = nonNeg(f.purchases);
  const exemptOnly = Math.min(total, nonNeg(f.exemptOnlyPurchases));
  const common = Math.min(total - exemptOnly, nonNeg(f.commonPurchases));
  const taxableOnly = total - exemptOnly - common;
  const reducedShare = shareOf(f.reducedPurchases, total);
  const uninvoicedShare = shareOf(f.uninvoicedPurchases, total);
  /** 用途の 3 区分を、同じ割合 `k` だけ取り出して税率別に分ける。 */
  const byUse = (k: number): PurchaseByUse => ({
    taxableOnly: byRate(taxableOnly * k, reducedShare),
    exemptOnly: byRate(exemptOnly * k, reducedShare),
    common: byRate(common * k, reducedShare),
  });

  return {
    taxableSales: { standard: sales - reducedSales, reduced: reducedSales },
    exportSales: nonNeg(f.exportSales),
    exemptSales: nonNeg(f.exemptSales),
    purchases: byUse(1),
    method: f.method,
    uninvoiced: { purchases: byUse(uninvoicedShare), creditRate: f.uninvoicedCreditRate },
  };
}

/**
 * 「うち」の額が合計を超えている欄を、1 文ずつ述べる (無ければ空)。
 *
 * 計算は合計で止めて続けるので、**止めたことをここで言う** (黙って別の数にしない)。
 * 用途の内訳は個別対応方式を選んだときだけ画面に出るので、そのときだけ見る。
 */
export function standardCardIssues(f: StandardCardFields): readonly string[] {
  const out: string[] = [];
  const sales = nonNeg(f.sales);
  const total = nonNeg(f.purchases);
  if (nonNeg(f.reducedSales) > sales) {
    out.push('軽減 8% の売上が課税売上高を超えています。課税売上高と同じ額として計算しています。');
  }
  if (nonNeg(f.reducedPurchases) > total) {
    out.push('軽減 8% の仕入が課税仕入高を超えています。課税仕入高と同じ額として計算しています。');
  }
  if (nonNeg(f.uninvoicedPurchases) > total) {
    out.push('インボイスの無い仕入が課税仕入高を超えています。課税仕入高と同じ額として計算しています。');
  }
  if (f.method === 'itemized' && nonNeg(f.exemptOnlyPurchases) + nonNeg(f.commonPurchases) > total) {
    out.push('非課税売上にだけ使う仕入と共通の仕入の合計が課税仕入高を超えています。超えた分は数えていません。');
  }
  return out;
}

/** 仕入の消費税の引き方の呼び名。 */
export const CREDIT_METHOD_LABEL: Readonly<Record<InputCreditMethod, string>> = {
  full: '全額控除',
  itemized: '個別対応方式',
  proportional: '一括比例配分方式',
};

/** 割合 (0..1) を百分率の数にする (95 / 99.5)。丸めの揺れを 1 か所に閉じる。 */
function percentOf(ratio: number): number {
  return Number((ratio * 100).toPrecision(12));
}

/**
 * 「なぜこの引き方になったか」を 1〜2 文で述べる。
 *
 * - 売上が 1 円も無いときは、課税売上割合を出せないことを先に言う。
 * - 全額を引けるときは、その 2 つの要件を言う。
 * - 引けないときは、**外れた要件だけ**を名指しして、使った方式を言う。
 *
 * 境目の数 (95%・5 億円) は台帳の値 `p` から刷る (上書きすると文も動く)。
 */
export function standardCreditNote(
  b: StandardTaxBreakdown,
  f: StandardCardFields,
  yen: (n: number) => string,
  p: BusinessConsumptionParams = DEFAULT_BUSINESS_CONSUMPTION_PARAMS,
): string {
  const taxableAndExport = nonNeg(f.sales) + nonNeg(f.exportSales);
  if (taxableAndExport + nonNeg(f.exemptSales) <= 0) {
    return '売上が 0 のため、課税売上割合は 0% として計算しています。売上の無い期の扱いは税理士に確認してください。';
  }
  const ratioFloor = `${percentOf(p.fullCreditRatioThreshold)}%`;
  const salesCeiling = yen(p.fullCreditSalesThreshold);
  if (b.method === 'full') {
    return `課税売上割合が ${ratioFloor} 以上で、課税売上高が ${salesCeiling} 以下のため、仕入の消費税を全額引けます。`;
  }
  const reasons: string[] = [];
  if (b.ratio < p.fullCreditRatioThreshold) {
    reasons.push(`課税売上割合が ${(b.ratio * 100).toFixed(1)}% で ${ratioFloor} に届かない`);
  }
  if (taxableAndExport > p.fullCreditSalesThreshold) {
    reasons.push(`課税売上高が ${salesCeiling} を超える`);
  }
  const head = `${reasons.join('・')}ため、仕入の消費税は全額を引けません。${CREDIT_METHOD_LABEL[b.method]}で按分しています。`;
  if (b.method === 'proportional') {
    return `${head}一括比例配分方式は、選ぶと 2 年間続けて使う決まりです。`;
  }
  if (nonNeg(f.exemptOnlyPurchases) + nonNeg(f.commonPurchases) <= 0) {
    return `${head}用途の内訳が空欄のため、仕入をすべて課税売上のための仕入として計算しています（引ける額が多めに出ます）。内訳を入れるか、一括比例配分方式を選んでください。`;
  }
  return head;
}

/**
 * 内訳の最後の 1 行 —— 本則課税で納める額。仕入の税が売上の税を上回れば「還付の見込み」と言い、
 * 額は正の数で出す (「納める額: −50,000 円」とは言わない)。
 */
export function standardPayableLine(payable: number, yen: (n: number) => string): string {
  // 非有限は 0 —— 計算の側 (`calcStandardTaxDetailed` の円への丸め) と同じ約束。「納める額: ￥NaN」と刷らない。
  const p = finiteOr0(payable);
  return p < 0 ? `還付の見込み（本則課税）: ${yen(-p)}` : `納める額（本則課税）: ${yen(p)}`;
}

// --- インボイスの無い仕入で引ける割合 (経過措置の段) -------------------------

/** 割合の選択肢の 1 つ。 */
export interface InvoiceRateOption {
  /** `<option>` の値。段の初日か、`NO_INVOICE_CREDIT_KEY`。 */
  readonly key: string;
  /** 引ける割合 (0..1)。 */
  readonly rate: number;
  /** 画面に出す名前。「70%（2028年9月まで）」—— スマホの選択欄に収まる長さにする。 */
  readonly label: string;
}

/** 経過措置の外 (終了後など) —— 1 円も引けない。 */
export const NO_INVOICE_CREDIT_KEY = 'none';

/**
 * 割合の選択肢。**段の表 (`shared/invoiceTransition.ts`) から組む** —— 割合も期間も写さない。
 * 最後に「引けない」(経過措置の終了後) を足す。
 */
export function invoiceRateOptions(
  stages: readonly InvoiceTransitionStage[] = INVOICE_TRANSITION_STAGES,
): readonly InvoiceRateOption[] {
  return [
    ...stages.map((s) => ({
      key: s.from,
      rate: s.rate,
      label: `${invoiceTransitionPercent(s.rate)}%（${invoiceTransitionStageMonth(s)}まで）`,
    })),
    { key: NO_INVOICE_CREDIT_KEY, rate: 0, label: '0%（経過措置の終了後）' },
  ];
}

/** 最初に選んでおく割合 —— 今日が属する段。段の外・時計が読めないときは「引けない」。 */
export function defaultInvoiceRateKey(
  today: Date = new Date(),
  stages: readonly InvoiceTransitionStage[] = INVOICE_TRANSITION_STAGES,
): string {
  return invoiceTransitionStageOn(today, stages)?.from ?? NO_INVOICE_CREDIT_KEY;
}

/** 選んだ値から割合を引く。知らない値は「引けない」(0) —— 多めに引く側へ倒さない。 */
export function invoiceRateOf(
  key: string,
  stages: readonly InvoiceTransitionStage[] = INVOICE_TRANSITION_STAGES,
): number {
  return invoiceRateOptions(stages).find((o) => o.key === key)?.rate ?? 0;
}

// --- 税務ページの消費税 (⑩ / ⑩-2 / ⑩-3) -------------------------------------
//
// 税務ページは ⑩ で課税仕入高の合計と「うち軽減 8%」「うちインボイスの無い分」を訊き、
// ⑩-3 は用途の 3 区分を別の欄で訊く (2 つの合計は別の欄なので一致しないことがある)。
// ⑩-3 へは「うち」の額を**同じ割合で**移す —— このカードと同じ前提 (重なりは同じ割合で含まれる)。

/**
 * `part / whole` の割合を `target` へ当てる (⑩ の「うち」の額を ⑩-3 の合計へ移す)。
 * 割合は `shareOf` と同じく 0..1 で止める。
 */
export function rescaleShare(part: number, whole: number, target: number): number {
  return shareOf(part, whole) * nonNeg(target);
}

/**
 * ⑩-2 (納付/還付の金額と時期) が使う「引ける課税仕入高」。
 *
 * ⑩-2 は税率を 0%〜50% で動かすので、仕入の税を「仕入高 × 税率」で出す。全額控除のもとでは
 * 控除額が仕入高について線形なので、インボイスの無い分のうち引けない割合だけ仕入高を減らせば、
 * どの税率でも `calcStandardTaxDetailed` と同じ答えになる。無い分は合計で止める。
 */
export function creditablePurchases(purchases: number, uninvoiced: number, creditRate: number): number {
  const total = nonNeg(purchases);
  const rate = Math.min(1, nonNeg(creditRate));
  return total - Math.min(total, nonNeg(uninvoiced)) * (1 - rate);
}
