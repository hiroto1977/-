/**
 * 国民年金保険料 (第1号被保険者) の概算算定 (純粋関数のみ、IO なし)。
 *
 * **重要 — これは概算であり税務/社会保険助言ではありません。** 保険料額は年度ごと
 * に改定され、免除の可否・前納割引・追納は日本年金機構/市区町村に確認してください。
 *
 * 自営業者・学生・無職など、厚生年金に加入しない第1号被保険者が対象。厚生年金
 * (被用者保険) の概算は別モジュール `taxSocialInsurance.ts` を参照 (別物)。また
 * 年金「受取」側の所得課税は `taxPublicPension.ts` であり、本モジュールが扱う
 * 「保険料の支払」とは別ドメイン。
 *
 * 構成:
 * - 定額保険料: 全被保険者が納める月額の基本保険料。免除区分に応じて納付割合が下がる。
 * - 付加保険料: 任意加入の上乗せ (付加年金)。免除の影響を受けず、加入時のみ月額で課される。
 *
 * 前納 (まとめ払い) の割引は、日本年金機構が公表する令和8年度の額を `NATIONAL_PENSION_PREPAY_R8` に
 * 表として持つ (計算で導かない —— 割引の額は機構が月ごとの複利で決めて公表するため)。
 *
 * **本モジュールでは扱わない**: 追納時の加算額・当期
 * 納付額を超える将来分。学生納付特例・納付猶予は当期納付額 0 として扱う (将来追納
 * は可能だが本モジュールは当期納付額のみ算定)。
 */

// --- 制度上の固定値 (令和8年度) ----------------------------------------------
//
// リテラル自体を書き換える変異は「別年度の制度値を表す別モジュール」であり、本
// モジュールが表現する令和8年度の制度とは等価でない (テストは月額・付加額を実値
// で pin しており、定数を経由した算定結果も実値テストで撃墜される)。

/**
 * 定額保険料の月額 (円)。令和8年度 (2026年度) は 17,920 円/月 (令和7年度は 17,510 円)。
 * 2026-12-19 に日本年金機構の FAQ・納付書の案内で確かめた。
 *
 * 年度ごとに改定されるため定数化している。正確な額・改定は日本年金機構に確認すること。
 */
export const NATIONAL_PENSION_MONTHLY = 17_920;

/**
 * 付加保険料の月額 (円)。付加年金は月額 400 円/月の任意加入。
 *
 * 付加保険料は定額で、定額保険料の免除区分の影響を受けない。
 */
export const ADDITIONAL_PENSION_MONTHLY = 400;

/** 前納 (まとめ払い) の 1 行。 */
export interface NationalPensionPrepayRow {
  /** まとめて納める期間 (表に出す名前)。 */
  readonly period: '6 か月' | '1 年' | '2 年';
  /** 納め方。 */
  readonly method: '現金・クレジットカード' | '口座振替';
  /** 毎月納めた場合の合計 (円)。 */
  readonly monthlyTotal: number;
  /** 前納額 (円)。 */
  readonly prepaid: number;
  /** 割引額 (円) = 毎月納めた場合の合計 − 前納額。 */
  readonly discount: number;
}

/**
 * 令和8年度の前納の額 (日本年金機構「国民年金保険料の前納」・2026-12-21 に確かめた)。
 * 6 か月は令和8年10月分〜令和9年3月分、1 年は令和8年4月分〜令和9年3月分、
 * 2 年は令和8年4月分〜令和10年3月分 (令和9年度の月額 18,290 円で数えた合計と比べる)。
 * 口座振替の「当月末振替 (早割)」は毎月 60 円の割引 (`NATIONAL_PENSION_EARLY_DEBIT_DISCOUNT`)。
 */
export const NATIONAL_PENSION_PREPAY_R8: readonly NationalPensionPrepayRow[] = [
  { period: '6 か月', method: '現金・クレジットカード', monthlyTotal: 107_520, prepaid: 106_650, discount: 870 },
  { period: '6 か月', method: '口座振替', monthlyTotal: 107_520, prepaid: 106_300, discount: 1_220 },
  { period: '1 年', method: '現金・クレジットカード', monthlyTotal: 215_040, prepaid: 211_220, discount: 3_820 },
  { period: '1 年', method: '口座振替', monthlyTotal: 215_040, prepaid: 210_530, discount: 4_510 },
  { period: '2 年', method: '現金・クレジットカード', monthlyTotal: 434_520, prepaid: 418_510, discount: 16_010 },
  { period: '2 年', method: '口座振替', monthlyTotal: 434_520, prepaid: 417_150, discount: 17_370 },
];

/** 2 年前納の比べる額に使う、令和9年度の月額 (円・日本年金機構の公表額)。 */
export const NATIONAL_PENSION_MONTHLY_R9 = 18_290;

/** 口座振替の当月末振替 (早割) で 1 か月あたり安くなる額 (円・令和8年度)。 */
export const NATIONAL_PENSION_EARLY_DEBIT_DISCOUNT = 60;


/**
 * 国民年金保険料の免除区分 (ホワイトリスト)。各区分の **納付割合** は次のとおり:
 *
 * - `none`: 免除なし → 納付 **1** (全額納付)。
 * - `quarter`: 4分の1免除 → 1/4 が免除され、納付 **3/4** (0.75)。
 * - `half`: 半額免除 → 半分が免除され、納付 **1/2** (0.5)。
 * - `threeQuarter`: 4分の3免除 → 3/4 が免除され、納付 **1/4** (0.25)。
 * - `full`: 全額免除 → 納付 **0**。
 * - `studentOrDeferral`: 学生納付特例・納付猶予 → 当期納付 **0** (将来追納可能)。
 *
 * 名称 (免除割合) と納付割合は逆数関係で紛らわしいため、納付割合を明記している。
 */
export type ExemptionLevel =
  | 'none'
  | 'quarter'
  | 'half'
  | 'threeQuarter'
  | 'full'
  | 'studentOrDeferral';

// リテラルの書き換えは「別の納付割合を表す別制度」であり等価でない。全区分の
// 納付割合は paymentRatio の実値テストで個別に pin して撃墜する。
const PAYMENT_RATIO: Readonly<Record<ExemptionLevel, number>> = {
  none: 1,
  quarter: 0.75,
  half: 0.5,
  threeQuarter: 0.25,
  full: 0,
  studentOrDeferral: 0,
};

/**
 * 免除区分から **納付割合** を返す純粋写像。
 *
 * 納付割合: none=1 / quarter=0.75 / half=0.5 / threeQuarter=0.25 / full=0 /
 * studentOrDeferral=0。免除割合ではなく「納付する割合」を返す点に注意。
 *
 * **概算であり税務/社会保険助言ではありません。** 免除の可否・割合は日本年金機構/
 * 市区町村に確認してください。
 *
 * @param exemption 免除区分。ホワイトリスト外は throw。
 */
export function paymentRatio(exemption: ExemptionLevel): number {
  if (!Object.prototype.hasOwnProperty.call(PAYMENT_RATIO, exemption)) {
    throw new Error(`paymentRatio: unknown exemption level: ${exemption}`);
  }
  return PAYMENT_RATIO[exemption];
}

/** `nationalPensionPremium` の入力。 */
export interface NationalPensionPremiumInput {
  /**
   * 納付月数。既定 12 (1 年分)。1..12 の整数を想定するが、複数年分など任意の
   * 正整数も受け付ける。0 以下・非整数・非有限は throw。
   */
  readonly months?: number;
  /** 免除区分。既定 `'none'` (全額納付)。ホワイトリスト外は throw。 */
  readonly exemption?: ExemptionLevel;
  /** 付加保険料 (任意加入) に加入するか。既定 false。 */
  readonly withAdditional?: boolean;
  /** 定額保険料の月額 (円)。既定 `NATIONAL_PENSION_MONTHLY`。設定の数値パラメータから上書きできる。 */
  readonly monthly?: number;
  /** 付加保険料の月額 (円)。既定 `ADDITIONAL_PENSION_MONTHLY`。 */
  readonly additionalMonthly?: number;
}

/** 国民年金保険料の概算内訳 (円)。 */
export interface NationalPensionPremiumBreakdown {
  /** 定額保険料の月額 (円)。既定は `NATIONAL_PENSION_MONTHLY`。 */
  readonly baseMonthly: number;
  /** 適用した納付割合 (免除区分に対応)。 */
  readonly paymentRatio: number;
  /** 納付月数。 */
  readonly months: number;
  /** 定額保険料の合計 (円)。(月額 × 納付割合 を 10 円単位に四捨五入) × 月数。 */
  readonly basePremium: number;
  /** 付加保険料の合計 (円)。加入時 付加の月額 × 月数、未加入時 0。 */
  readonly additionalPremium: number;
  /** 基本 + 付加の合計 (円)。 */
  readonly total: number;
}

/**
 * 国民年金保険料 (第1号被保険者) の当期納付額を概算する。
 *
 * 算定:
 * - 定額保険料 = (月額 × 納付割合 を **10 円単位**に丸めた額) × 月数。一部免除の 1 か月の額は
 *   10 円未満の端数を 5 円未満切捨て・5 円以上切上げで丸める (国民年金法87条・日本年金機構の公表額:
 *   令和7年度 4分の1免除 13,130 円・半額免除 8,760 円・4分の3免除 4,380 円 —— 1 円単位なら
 *   13,133 / 8,755 / 4,378 になる。2026-12-18 まで 1 円単位で丸めていた)。
 * - 付加保険料 = 加入時のみ 400 円 × 月数。付加保険料は免除区分の影響を受けない
 *   (定額保険料が免除されても付加は満額)。
 *
 * **重要 — これは概算であり税務/社会保険助言ではありません。** 保険料額は年度ごと
 * に改定され、免除の可否・前納割引・追納は日本年金機構/市区町村に確認してください。
 * 前納割引・追納加算は本モジュールでは扱いません。
 *
 * @param input months (既定 12)・exemption (既定 'none')・withAdditional (既定 false)。
 */
export function nationalPensionPremium(
  input: NationalPensionPremiumInput = {},
): NationalPensionPremiumBreakdown {
  const {
    months = 12,
    exemption = 'none',
    withAdditional = false,
    monthly = NATIONAL_PENSION_MONTHLY,
    additionalMonthly = ADDITIONAL_PENSION_MONTHLY,
  } = input;
  if (!Number.isInteger(months) || months <= 0) {
    throw new Error(`nationalPensionPremium: months must be a positive integer, got ${months}`);
  }
  if (!Number.isFinite(monthly) || monthly < 0) {
    throw new Error(`nationalPensionPremium: monthly must be a finite number >= 0, got ${monthly}`);
  }
  if (!Number.isFinite(additionalMonthly) || additionalMonthly < 0) {
    throw new Error(`nationalPensionPremium: additionalMonthly must be a finite number >= 0, got ${additionalMonthly}`);
  }
  const ratio = paymentRatio(exemption);
  const basePremium = Math.round((monthly * ratio) / 10) * 10 * months;
  const additionalPremium = withAdditional ? additionalMonthly * months : 0;
  return {
    baseMonthly: monthly,
    paymentRatio: ratio,
    months,
    basePremium,
    additionalPremium,
    total: basePremium + additionalPremium,
  };
}
