/**
 * 税務試算の純粋関数。
 *
 * **重要 — これは概算試算であり、正確な税額計算・税務助言ではありません。**
 * 日本の税制を単純化したシミュレーションで、各種控除・特例・地域差・年度改正を
 * 完全には反映しません。実際の申告・納税は税理士へ相談し、国税庁 / e-Tax /
 * 会計ソフトの公式ツールで確定してください (TaxPage がリンクを提供)。
 *
 * UI から切り離して単体テスト可能にするため、計算はすべてここに集約する。
 */

import { yen, nonNeg } from './num';
import {
  SME_ANNUAL_CAP,
  SME_EMPLOYEE_CAP,
  SME_MEASURE_END,
  SME_UNIT_LIMIT,
  SME_UNIT_LIMIT_BEFORE_STEP,
  SME_UNIT_LIMIT_STEP_DATE,
} from './depreciation';

/** 円未満を四捨五入。 */

/**
 * 課税される所得金額の 1,000 円未満を切り捨てる (国税庁の所得税額計算の前処理)。
 * 速算表は「1,000 円未満切捨て後の課税所得」に税率を適用する前提のため、
 * `calcBaseIncomeTax` でこの端数処理を行う。負値・端数なしはそのまま 0 / 据置。
 * 例: 1,999,999 → 1,999,000 / 2,000,000 → 2,000,000。
 */
export function floorTaxableThousand(taxableIncome: number): number {
  // 負値・非有限は `nonNeg` が 0 に倒す。0 は `Math.floor(0 / 1_000) * 1_000` = 0 で
  // 答えが同じなので、「0 以下なら 0」という早期 return は置かない
  // (置くと `<= 0` → `< 0` が観測できない等価変異として残る —— パス 501 で形ごと消した)。
  return Math.floor(nonNeg(taxableIncome) / 1_000) * 1_000;
}

// --- 所得税 (速算表ベース、2024 年度) -----------------------------------

/** 所得税の速算表ブラケット (課税所得の上限・税率・控除額)。 */
interface TaxBracket {
  readonly upTo: number; // この金額以下に適用 (Infinity = 上限なし)
  readonly rate: number; // 税率 (0..1)
  readonly deduction: number; // 速算控除額 (円)
}

const INCOME_TAX_BRACKETS: readonly TaxBracket[] = [
  { upTo: 1_950_000, rate: 0.05, deduction: 0 },
  { upTo: 3_300_000, rate: 0.1, deduction: 97_500 },
  { upTo: 6_950_000, rate: 0.2, deduction: 427_500 },
  { upTo: 9_000_000, rate: 0.23, deduction: 636_000 },
  { upTo: 18_000_000, rate: 0.33, deduction: 1_536_000 },
  { upTo: 40_000_000, rate: 0.4, deduction: 2_796_000 },
  { upTo: Infinity, rate: 0.45, deduction: 4_796_000 },
];

/** 復興特別所得税の付加率 (基準所得税額 × 2.1%)。 */
export const RECONSTRUCTION_SURTAX_RATE = 0.021;

/**
 * 課税所得から所得税額 (復興特別所得税込み) を概算する。
 * 負の課税所得は 0 とみなす。
 */
export function calcIncomeTax(taxableIncome: number, surtaxRate = RECONSTRUCTION_SURTAX_RATE): number {
  return yen(calcBaseIncomeTax(taxableIncome) * (1 + surtaxRate));
}

/**
 * 課税所得から「基準所得税額」(復興特別所得税を乗じる前の算出税額) を計算する。
 *
 * 税額控除 (住宅ローン控除・配当控除等) は復興特別所得税の計算より **前** に
 * この基準所得税額から差し引く (確定申告書 B の (41)〜(44) の流れ)。その後に
 * 残額へ 2.1% を乗じるのが正しい順序。`calcFinalIncomeTax` を参照。
 *
 * 課税される所得金額は速算表の適用前に **1,000 円未満を切り捨てる**
 * (`floorTaxableThousand`)。国税庁の所得税額の計算手順に準拠。
 */
export function calcBaseIncomeTax(taxableIncome: number): number {
  // **非有限は速算表の `find` を全部すり抜け、`bracket!` が投げる。**
  // 下の「Infinity 上限ブラケットが必ず最後に在るので bracket は常に定義される」は
  // **有限な入力についてだけ成り立つ** —— `NaN <= Infinity` は false なので
  // `find` は undefined を返し、`!` が型検査器の異議を消していた (パス 203 で実測:
  // `calcBaseIncomeTax(NaN)` は TypeError で落ちていた。画面なら枠が文面になる)。
  // 入口の `nonNeg` (下の `floorTaxableThousand` が持つ) が非有限と負値を 0 に倒す。
  //
  // 0 の早期 return は置かない —— 0 は速算表の第 1 段でも `max(0, 0 × 5% − 0)` = 0 で
  // 答えが同じなので、置くと `<= 0` → `< 0` が観測できない等価変異として残る
  // (パス 501 で形ごと消した)。
  // 課税される所得金額の 1,000 円未満を切り捨ててから速算表を適用する。
  const floored = floorTaxableThousand(taxableIncome);
  // 境界を `<` にしても税額は変わらない。速算表の控除額の列が
  // 「境界で前後の式が一致する」ように作られているためで、実装の緩さでは
  // ない (`__tests__/taxCalc.test.ts` の連続性の検査を参照)。定数を打ち
  // 間違えると表が不連続になり、そちらの検査が落ちる。
  // Stryker disable next-line EqualityOperator: 速算表が境界で連続 (実測・連続性を別途検査)
  const bracket = INCOME_TAX_BRACKETS.find((b) => floored <= b.upTo);
  // Infinity 上限ブラケットが必ず最後に存在するため bracket は常に定義される。
  return Math.max(0, floored * bracket!.rate - bracket!.deduction);
}

/**
 * 基準所得税額から所得税の税額控除を差し引き、復興特別所得税を乗じた
 * 最終所得税額を計算する。
 * 最終 = max(0, 基準所得税額 - 税額控除) × 1.021。
 */
export function calcFinalIncomeTax(baseIncomeTax: number, incomeTaxCredits: number): number {
  const afterCredits = Math.max(0, baseIncomeTax - incomeTaxCredits);
  return yen(afterCredits * (1 + RECONSTRUCTION_SURTAX_RATE));
}

// --- 住民税 (概算: 所得割 10% + 均等割) -----------------------------------

/** 住民税の所得割率 (市町村 6% + 都道府県 4% の標準)。 */
export const RESIDENT_TAX_RATE = 0.1;
/** 住民税の均等割 (標準額の概算、円/年)。
 *  基礎分 4,000 円 + 上乗せ 1,000 円 (2014-2023は復興特別、2024〜は森林環境税)。
 *  どちらの年度でも総額 5,000 円で変わらない (`residentPerCapitaBreakdown` 参照)。 */
export const RESIDENT_TAX_PER_CAPITA = 5_000;

/** 住民税均等割の基礎分 (道府県民税1,000 + 市町村民税3,000、円/年)。 */
export const RESIDENT_PER_CAPITA_BASE = 4_000;
/** 森林環境税 (国税。2024年度〜、均等割と併せて徴収、円/年)。 */
export const FOREST_ENVIRONMENT_TAX = 1_000;

export interface ResidentPerCapitaBreakdown {
  /** 均等割の基礎分 (4,000 円)。 */
  readonly base: number;
  /** 復興特別の均等割上乗せ (2014-2023 のみ 1,000 円、以外 0)。 */
  readonly reconstruction: number;
  /** 森林環境税 (2024年度〜 1,000 円、以前 0)。 */
  readonly forestTax: number;
  /** 納税者が負担する総額 (= base + reconstruction + forestTax)。 */
  readonly total: number;
}

/**
 * 課税年度を 1 か所で解決する。**非有限な年分は現在の年へ倒す。**
 *
 * 年分で切り替わる法定の表 (給与所得控除の下限 65 万・基礎控除の段・均等割の
 * 内訳・配偶者控除の所得上限) はどれも `taxYear >= N` の比較で枝を選ぶ。
 * `NaN` はどの比較でも false になるので、**関数ごとに別々の版が選ばれる** ——
 * 実測 (2026 年に測定):
 *
 * | 入口 | `taxYear = NaN` のとき選ばれた版 |
 * | --- | --- |
 * | `residentPerCapitaBreakdown` | **総額 4,000 円** (2013 年度以前。復興特別も森林環境税も無い) |
 * | `spouseIncomeLimitYen` | 480,000 円 (令和 6 年分以前) |
 * | `calcSalaryIncomeDeduction` | 550,000 円 (改正前) |
 * | `calcBasicDeduction` | **令和 8 年分 (最新)** —— 上の 3 つと逆向き |
 *
 * つまり 1 回の試算の中で**新旧の表が混ざる**。倒す先を年分の既定 (現在の年) に
 * 揃えることで、少なくとも「1 つの申告は 1 つの年分で計算される」を保つ。
 */
export function resolveTaxYear(taxYear: number): number {
  return Number.isFinite(taxYear) ? taxYear : new Date().getFullYear();
}

/**
 * 住民税均等割 (+森林環境税) の内訳を年度別に分解する。
 *
 * 2014-2023年度: 基礎4,000 + 復興特別1,000 = 5,000円。
 * 2024年度以降: 基礎4,000 + 森林環境税1,000 = 5,000円。
 * 復興特別の上乗せが終了し、入れ替わりに森林環境税が始まったため、**総額は
 * いずれも5,000円で変わらない** (国税庁/総務省)。単純な加算は二重計上になる。
 *
 * @param taxYear 課税年度 (例: 2024)
 */
export function residentPerCapitaBreakdown(rawTaxYear: number): ResidentPerCapitaBreakdown {
  const taxYear = resolveTaxYear(rawTaxYear);
  const forestTax = taxYear >= 2024 ? FOREST_ENVIRONMENT_TAX : 0;
  // 復興特別の均等割上乗せは 2014-2023 年度に限る。
  const reconstruction = taxYear >= 2014 && taxYear <= 2023 ? 1_000 : 0;
  return {
    base: RESIDENT_PER_CAPITA_BASE,
    reconstruction,
    forestTax,
    total: RESIDENT_PER_CAPITA_BASE + reconstruction + forestTax,
  };
}

/**
 * 住民税の自治体オーバーライド引数。
 *
 * 日本の住民税は標準税率（所得割 10%・均等割 5,000 円）を原則とするが、
 * 自治体の条例により所得割率・均等割額が標準と異なる場合がある。
 * 本インターフェイスで任意の上書きを渡せる。**未指定フィールドは標準定数を使う**。
 *
 * **注意: 自治体差は概算です。正確な税率・均等割額は各自治体（市区町村・都道府県）
 * の最新情報で確認してください。** 負値・非有限値 (NaN / Infinity) は標準値で
 * 代替するため、不正入力は無視されます（税務助言ではありません）。
 */
export interface MunicipalityOverride {
  /**
   * 所得割率の合算 (都道府県分 + 市町村分)。
   * 例: 標準は 0.1 (=道府県4%+市町村6%)。負値・非有限は標準 `RESIDENT_TAX_RATE` にフォールバック。
   */
  readonly incomeRate?: number;
  /**
   * 均等割額 (円/年)。森林環境税を含む総額で渡すこと。
   * 例: 標準は 5,000 円。負値・非有限は標準 `RESIDENT_TAX_PER_CAPITA` にフォールバック。
   */
  readonly perCapita?: number;
}

/**
 * 自治体オーバーライドから有効な所得割率を解決する。
 * 負値・非有限値は標準値を返す (入力ガード)。
 */
function resolveIncomeRate(override?: MunicipalityOverride): number {
  const v = override?.incomeRate;
  // `v === undefined` は `!isFinite(undefined)` で等価 (isFinite(undefined)=false)。
  // ConditionalExpression: `v===undefined` → false は `!isFinite(v)` で等価にカバーされる。
  // EqualityOperator: `v < 0` の境界、0 で false → 0 を通過 (0%自治体=所得割なし)。
  // Stryker disable next-line ConditionalExpression: `v===undefined` は `!isFinite(v)` と等価
  if (v === undefined || !isFinite(v) || v < 0) return RESIDENT_TAX_RATE;
  return v;
}

/**
 * 自治体オーバーライドから有効な均等割額を解決する。
 * 負値・非有限値は標準値を返す (入力ガード)。
 */
function resolvePerCapita(override?: MunicipalityOverride): number {
  const v = override?.perCapita;
  // `v === undefined` は `!isFinite(undefined)` で等価 (isFinite(undefined)=false)。
  // ConditionalExpression: `v===undefined` → false は `!isFinite(v)` で等価にカバーされる。
  // EqualityOperator: `v < 0` の境界、0 で false → 0 を通過 (期待通り、0円均等割も有効)。
  // Stryker disable next-line ConditionalExpression: `v===undefined` は `!isFinite(v)` と等価
  if (v === undefined || !isFinite(v) || v < 0) return RESIDENT_TAX_PER_CAPITA;
  return v;
}

/** 課税所得から住民税額を概算する (所得割 + 均等割)。
 *  ※ 調整控除は含まない (calcResidentAdjustmentCredit を別途適用)。
 *  ※ 住民税の課税所得も所得割の算出前に 1,000 円未満を切り捨てる (地方税法)。
 *  ※ 自治体の所得割率・均等割が標準と異なる場合は `override` を渡す。
 *     未指定時は標準定数 (RESIDENT_TAX_RATE / RESIDENT_TAX_PER_CAPITA) を使うため
 *     **既存の呼び出しは一切影響を受けない**。 */
export function calcResidentTax(taxableIncome: number, override?: MunicipalityOverride): number {
  const rate = resolveIncomeRate(override);
  const perCapita = resolvePerCapita(override);
  // `<= 0` → `< 0` は等価: 課税所得 0 のとき所得割 `yen(0 × rate)` = 0 なので
  // どちらの分岐でも結果は perCapita。テストで区別不能なため抑制。
  // Stryker disable next-line ConditionalExpression,EqualityOperator: 0 では所得割 0 で結果が同じ
  if (taxableIncome <= 0) return perCapita;
  return yen(floorTaxableThousand(taxableIncome) * rate) + perCapita;
}

/**
 * 住民税の調整控除を計算する (所得割から差し引く税額控除)。
 *
 * 所得税と住民税の人的控除額の差 (基礎控除 5万・配偶者控除 5万・一般扶養 5万 等)
 * によって生じる負担増を調整するための控除。地方税法に基づく:
 * - 合計課税所得 ≤ 200万: min(人的控除差の合計, 合計課税所得) × 5%
 * - 合計課税所得 > 200万: { 人的控除差の合計 − (合計課税所得 − 200万) } × 5% (最低 2,500 円)
 *
 * ※ 合計課税所得が 2,500 万円超の場合は調整控除なし (令和3年分以降)。
 *
 * @param residentTaxableIncome 住民税の課税総所得金額
 * @param humanDeductionDiff 人的控除額の差の合計 (所得税ベース − 住民税ベース)
 */
export function calcResidentAdjustmentCredit(
  residentTaxableIncome: number,
  humanDeductionDiff: number,
): number {
  // **入口で消毒してから比較する。** 下の関門は比較だけで「測れるか」を
  // 決めているが、`NaN <= 0` も `NaN > 0` も false なので、非有限が来ると
  // **どちらの枝も通らず NaN が結果に乗る** (パス 202 で実測:
  // `calcResidentAdjustmentCredit(NaN, 50_000)` が NaN を返していた)。
  // 規準は `depreciation.ts` の `proratedDepreciation` —— あちらは
  // `!Number.isFinite(...)` を明示的に見て 0 を返す。ここは `nonNeg` で
  // 0 に倒し、**既に書かれている `<= 0` の枝をそのまま正しく鳴らす**
  // (パス 201 と同じ方針 —— 関門を足すのではなく、関門に値を届ける)。
  const income = nonNeg(residentTaxableIncome);
  const diff = nonNeg(humanDeductionDiff);
  // 負の入力で「税額を増やす控除」を返さないための入口 (検査あり)。
  // **`diff <= 0` は要る** —— 人的控除差が 0 でも合計課税所得が 200 万を超えると、
  // 下の式は `max(2,500, 負の額 × 5%)` = 2,500 円を返す (差が無いのに最低額が付く)。
  // 検査は `(3_000_000, 0)` で留めている。以前はこの行に「0 のとき下の式でも 0 になる」
  // という pragma が付き、**この本物の `<` の変異体まで測定から外していた**。
  //
  // `income <= 0` は置かない —— 所得 0 なら下の第 1 枝が `min(diff, 0) × 5%` = 0 で
  // 答えが同じなので、置くと観測できない等価変異として残る (パス 501)。
  if (diff <= 0) return 0;
  if (income > 25_000_000) return 0;
  if (income <= 2_000_000) {
    return yen(Math.min(diff, income) * 0.05);
  }
  const adjusted = diff - (income - 2_000_000);
  return yen(Math.max(2_500, adjusted * 0.05));
}

/**
 * 住民税の非課税限度額判定 (標準的な「1級地」基準)。
 *
 * - 均等割の非課税: 合計所得 ≤ 35万 ×(本人+扶養人数) + 31万 (扶養がある場合)
 *   ※ 単身 (扶養なし) は 45万 (35万+10万) 以下で均等割非課税。
 * - 所得割の非課税: 合計所得 ≤ 35万 ×(本人+扶養人数) + 42万 (扶養がある場合)
 *   ※ 単身は 45万 以下で所得割非課税。
 *
 * @param totalIncome 合計所得金額
 * @param dependentCount 扶養親族の数 (16歳未満含む。配偶者控除対象も1人とする)
 * @returns 均等割・所得割それぞれの非課税フラグ
 */
export function residentTaxExemption(
  totalIncome: number,
  dependentCount: number,
): { readonly perCapitaExempt: boolean; readonly incomeLevyExempt: boolean } {
  const persons = 1 + nonNeg(dependentCount);
  const hasDependents = dependentCount > 0;
  // 均等割の非課税限度額。
  const perCapitaLimit = hasDependents ? 350_000 * persons + 310_000 : 450_000;
  // 所得割の非課税限度額。
  const incomeLevyLimit = hasDependents ? 350_000 * persons + 420_000 : 450_000;
  return {
    perCapitaExempt: totalIncome <= perCapitaLimit,
    incomeLevyExempt: totalIncome <= incomeLevyLimit,
  };
}

// --- 消費税 --------------------------------------------------------------

/** 標準税率 / 軽減税率。 */
export const CONSUMPTION_TAX_STANDARD = 0.1;
export const CONSUMPTION_TAX_REDUCED = 0.08;

/** 税抜金額と税率 (0.1 / 0.08) から消費税額を計算する。 */
export function calcConsumptionTax(netAmount: number, rate: number = CONSUMPTION_TAX_STANDARD): number {
  // 負値・非有限は `nonNeg` が 0 に倒し、税抜 0 の税額は `yen(0 × rate)` = 0。
  // 「0 以下なら 0」という早期 return は答えが同じなので置かない
  // (置くと `<= 0` → `< 0` が観測できない等価変異として残る —— パス 501)。
  return yen(nonNeg(netAmount) * nonNeg(rate));
}

// --- 給与所得控除 (正式テーブル, 令和2年分以降) -------------------------
//
// 国税庁 No.1410「給与所得控除」の速算表。給与等の収入金額 (額面) に対する
// 控除額。下限 55 万・上限 195 万。
// https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1410.htm

/**
 * 給与等の収入金額 (額面年収) から給与所得控除額を正式テーブルで計算する。
 * 令和2年分以降。
 */
/**
 * 給与所得控除が「最低保障 65 万円」に変わった最初の年分 (令和7年分)。
 *
 * 改正前は 162.5 万円以下が一律 55 万円で、その上に 0.4x−10 万の段があった。
 * 改正後は **190 万円以下が一律 65 万円**。190 万円は偶然の値ではなく、
 * すぐ上の段 (0.3x+8 万) がちょうど 65 万円になる点である
 * (190 万 × 0.3 + 8 万 = 65 万)。したがって表は境界で連続したままで、
 * 下 2 段が 65 万円に吸収された形になる。
 */
export const SALARY_DEDUCTION_MIN_65_FROM_YEAR = 2025;

// 各段の境界を `<` にしても控除額は変わらない。国税庁の表が境界で連続に
// なるよう作られているためで、実装の緩さではない (連続性は検査で固定して
// いる)。定数を打ち間違えると不連続になり、そちらが落ちる。
// Stryker disable EqualityOperator
export function calcSalaryIncomeDeduction(
  rawGrossAnnual: number,
  rawTaxYear = new Date().getFullYear(),
): number {
  const grossAnnual = nonNeg(rawGrossAnnual);
  const taxYear = resolveTaxYear(rawTaxYear);
  if (grossAnnual <= 0) return 0;
  if (taxYear >= SALARY_DEDUCTION_MIN_65_FROM_YEAR) {
    if (grossAnnual <= 1_900_000) return 650_000;
  } else {
    if (grossAnnual <= 1_625_000) return 550_000;
    if (grossAnnual <= 1_800_000) return yen(grossAnnual * 0.4 - 100_000);
  }
  if (grossAnnual <= 3_600_000) return yen(grossAnnual * 0.3 + 80_000);
  if (grossAnnual <= 6_600_000) return yen(grossAnnual * 0.2 + 440_000);
  if (grossAnnual <= 8_500_000) return yen(grossAnnual * 0.1 + 1_100_000);
  return 1_950_000; // 上限
}
// Stryker restore EqualityOperator

// --- 基礎控除 (合計所得金額により逓減 + 年分による段階) ------------------
//
// 国税庁 No.1199「基礎控除」。**2 年続けて改正され、しかも時限の上乗せが
// 入っている**ので、年分を見ないと正しい額が出せない。
//
// | 年分 | 上乗せの構造 |
// |---|---|
// | 令和6年分以前 | 一律 48 万円 (2,400 万円以下) |
// | 令和7年分 | 95 / 88 / 68 / 63 / 58 万円 の 5 段 |
// | 令和8・9年分 | 本則 62 万円 + 時限加算 (489 万円以下 104 / 655 万円以下 67) |
// | 令和10年分以後 | 本則 62 万円 + 132 万円以下に 37 万円加算 (99 万円) |
//
// 合計所得 2,350 万円を超える部分の逓減 (48 / 32 / 16 / 0) は改正されて
// いない。令和6年分以前と同じ表がそのまま続く。
//
// 住民税の基礎控除は**据え置き** (43 万円)。「地域社会の会費」という性格
// から引き上げないと整理されており、所得税だけが動いている。ここを一緒に
// 動かすと住民税が過少になる。
//
// 出典:
// - 国税庁 No.1199 基礎控除
//   https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1199.htm
// - 国税庁 令和7年度税制改正による所得税の基礎控除の見直し等について
//   https://www.nta.go.jp/users/gensen/2025kiso/index.htm
// - 国税庁 令和8年度税制改正による所得税の基礎控除の引上げ等について
//   https://www.nta.go.jp/users/gensen/2026kiso/index.htm

/**
 * 所得税の基礎控除の**本則**額 (合計所得 2,350 万円以下・令和8年分以後)。
 *
 * `calcBasicDeduction` は時限の上乗せを含めた実額を返すので、表示や説明に
 * 使うとき以外はそちらを呼ぶこと。
 */
export const BASIC_DEDUCTION = 620_000;
/** 住民税の基礎控除上限 (合計所得 2,400 万以下)。**改正されていない。** */
export const RESIDENT_BASIC_DEDUCTION = 430_000;

/**
 * 合計所得金額と年分から所得税の基礎控除額を計算する。
 *
 * `taxYear` の既定は現在の年。年分をまたぐ試算では明示して渡すこと。
 */
export function calcBasicDeduction(
  totalIncome: number,
  rawTaxYear = new Date().getFullYear(),
): number {
  const income = nonNeg(totalIncome);
  const taxYear = resolveTaxYear(rawTaxYear);
  // 2,350 万円超の逓減は全年分で共通 (改正されていない)。
  if (income > 23_500_000) {
    if (income <= 24_000_000) return 480_000;
    if (income <= 24_500_000) return 320_000;
    if (income <= 25_000_000) return 160_000;
    return 0;
  }
  if (taxYear <= 2024) return 480_000; // 令和6年分以前
  if (taxYear === 2025) {
    // 令和7年分
    if (income <= 1_320_000) return 950_000;
    if (income <= 3_360_000) return 880_000;
    if (income <= 4_890_000) return 680_000;
    if (income <= 6_550_000) return 630_000;
    return 580_000;
  }
  if (taxYear <= 2027) {
    // 令和8・9年分 — 本則 62 万円に時限の加算 (42 万 / 5 万)。
    if (income <= 4_890_000) return 1_040_000;
    if (income <= 6_550_000) return 670_000;
    return 620_000;
  }
  // 令和10年分以後 — 加算の対象が合計所得 132 万円以下だけになる (+37 万)。
  if (income <= 1_320_000) return 990_000;
  return 620_000;
}

/** 合計所得金額から住民税の基礎控除額を計算する (逓減あり)。 */
export function calcResidentBasicDeduction(totalIncome: number): number {
  if (totalIncome <= 24_000_000) return 430_000;
  if (totalIncome <= 24_500_000) return 290_000;
  if (totalIncome <= 25_000_000) return 150_000;
  return 0;
}

// --- 給与手取り (概算) ----------------------------------------------------

/** 社会保険料の概算率 (健康保険 + 厚生年金 + 雇用保険 + 子ども・子育て支援金の本人負担合計の目安。令和8年度は合計 約14.8%)。
 *  ※ 社会保険料は本来、標準報酬月額の等級表で決まるが、ここでは額面比例の
 *  概算とする (この一点のみ概算で、控除・税額は正式テーブル)。 */
export const SOCIAL_INSURANCE_RATE = 0.15;

/**
 * 手取り試算の前提。省略すると上の定数。台帳 (`shared/parameters.ts`) から上書きできる。
 * `resident` を省略すると住民税は標準 (所得割 10% + 均等割 5,000 円)。
 */
export interface NetSalaryParams {
  /** 社会保険料の概算率 (額面比例)。 */
  readonly socialInsuranceRate: number;
  /** 復興特別所得税の付加率。 */
  readonly surtaxRate: number;
  /** 住民税の所得割率・均等割 (自治体の値)。 */
  readonly resident?: MunicipalityOverride;
}

export const DEFAULT_NET_SALARY_PARAMS: NetSalaryParams = {
  socialInsuranceRate: SOCIAL_INSURANCE_RATE,
  surtaxRate: RECONSTRUCTION_SURTAX_RATE,
};

/** 全控除込みの試算の前提 (社会保険料は実額で受けるので率は無い)。 */
export interface SalaryTaxParams {
  readonly surtaxRate: number;
  readonly resident?: MunicipalityOverride;
}

export const DEFAULT_SALARY_TAX_PARAMS: SalaryTaxParams = { surtaxRate: RECONSTRUCTION_SURTAX_RATE };

export interface NetSalary {
  readonly gross: number;
  readonly socialInsurance: number;
  /** 給与所得控除後の給与所得 (= 合計所得金額の近似)。 */
  readonly employmentIncome: number;
  /** 課税所得 (所得税ベース)。 */
  readonly taxableIncome: number;
  readonly incomeTax: number;
  readonly residentTax: number;
  readonly takeHome: number;
}

/**
 * 額面年収から手取りを試算する。
 *
 * 社会保険料のみ額面比例の概算 (約15%)。給与所得控除・基礎控除・所得税速算表・
 * 住民税は正式テーブルに基づく。所得控除は基礎控除のみを考慮 (配偶者・扶養・
 * 生命保険料控除等は含まない簡略モデル) のため、扶養がある場合は実際の税額より
 * 高めに出る点に注意。
 */
export function calcNetSalary(
  rawGrossAnnual: number,
  rawTaxYear = new Date().getFullYear(),
  p: NetSalaryParams = DEFAULT_NET_SALARY_PARAMS,
): NetSalary {
  const grossAnnual = nonNeg(rawGrossAnnual);
  const taxYear = resolveTaxYear(rawTaxYear);
  // `<= 0` → `< 0` は等価寄り (0 の挙動差は下流テストで pin 済み)。境界の
  // 等価ミュータントを抑制。
  if (grossAnnual <= 0) {
    return {
      gross: 0,
      socialInsurance: 0,
      employmentIncome: 0,
      taxableIncome: 0,
      incomeTax: 0,
      residentTax: resolvePerCapita(p.resident),
      takeHome: 0,
    };
  }
  const socialInsurance = yen(grossAnnual * p.socialInsuranceRate);
  // **年分を渡す。** 渡さないと給与所得控除だけが「現在の年」の表で計算され、
  // 基礎控除は引数の年分で計算される —— 1 回の手取り試算の中で表が 2 つの
  // 年分に割れていた (実測: `calcNetSalary(1,500,000, 2023)` は 2026 年分の
  // 給与所得控除 650,000 円と令和 6 年分以前の基礎控除 480,000 円を混ぜていた)。
  const salaryDeduction = calcSalaryIncomeDeduction(grossAnnual, taxYear);
  // 給与所得 (= 合計所得金額の近似)。社会保険料控除は所得控除なので、課税所得は
  // 給与所得から社保・基礎控除を引いて求める。
  const employmentIncome = Math.max(0, grossAnnual - salaryDeduction);
  const basicDeduction = calcBasicDeduction(employmentIncome, taxYear);
  const residentBasicDeduction = calcResidentBasicDeduction(employmentIncome);
  const taxableIncome = Math.max(0, employmentIncome - socialInsurance - basicDeduction);
  const residentTaxableIncome = Math.max(0, employmentIncome - socialInsurance - residentBasicDeduction);
  const incomeTax = calcIncomeTax(taxableIncome, p.surtaxRate);
  const residentTax = calcResidentTax(residentTaxableIncome, p.resident);
  const takeHome = grossAnnual - socialInsurance - incomeTax - residentTax;
  return { gross: grossAnnual, socialInsurance, employmentIncome, taxableIncome, incomeTax, residentTax, takeHome };
}

// --- 全控除込みの給与税額試算 --------------------------------------------

/** ふるさと納税の住民税「税額控除」(基本分 + 特例分) を概算する。
 *  基本分 = (寄附額-2,000)×10%、特例分 = (寄附額-2,000)×(90%-所得税限界税率×1.021)。
 *  特例分は住民税所得割の20%が上限。 */
export function calcFurusatoResidentCredit(
  donation: number,
  residentIncomeTaxPortion: number, // 住民税所得割額
  marginalIncomeTaxRate: number, // 所得税の限界税率 (0..0.45)
): number {
  // 自己負担 2,000 円。ちょうど 2,000 円のときは下の式でも
  // `(2,000-2,000) × …` = 0 になるので、不等号は観測できない。
  // Stryker disable next-line EqualityOperator: 2,000 ちょうどで結果が同じ (実測)
  if (donation <= 2_000) return 0;
  const base = (donation - 2_000) * 0.1;
  const special = (donation - 2_000) * (0.9 - marginalIncomeTaxRate * (1 + RECONSTRUCTION_SURTAX_RATE));
  const specialCap = residentIncomeTaxPortion * 0.2;
  return yen(base + Math.min(Math.max(0, special), Math.max(0, specialCap)));
}

/** 所得税の限界税率 (速算表の該当ブラケットの率) を返す。 */
export function marginalIncomeTaxRate(taxableIncome: number): number {
  // 非有限は `find` を全部すり抜けて `bracket!` が投げる (`calcBaseIncomeTax` と同じ)。
  const income = nonNeg(taxableIncome);
  if (income <= 0) return 0;
  const bracket = INCOME_TAX_BRACKETS.find((b) => income <= b.upTo);
  return bracket!.rate;
}

export interface FullSalaryResult {
  readonly gross: number;
  readonly salaryDeduction: number;
  readonly employmentIncome: number;
  /** 所得控除合計 (所得税)。 */
  readonly totalDeductionIncomeTax: number;
  /** 所得控除合計 (住民税)。 */
  readonly totalDeductionResidentTax: number;
  readonly taxableIncomeForIncomeTax: number;
  readonly taxableIncomeForResidentTax: number;
  /** 基準所得税額 (復興特別所得税を乗じる前。税額控除はここから引く)。 */
  readonly baseIncomeTax: number;
  /** 復興特別所得税込みの所得税額 (税額控除適用前)。 */
  readonly incomeTax: number;
  /** 住民税の所得割額 (均等割・税額控除前)。住宅ローン控除の上限算定等に使う。 */
  readonly residentIncomeLevy: number;
  /** 住民税の調整控除 (所得割から差し引く)。 */
  readonly adjustmentCredit: number;
  /** ふるさと納税の住民税税額控除 (適用後に住民税から差し引く)。 */
  readonly furusatoResidentCredit: number;
  readonly residentTax: number;
  readonly takeHome: number;
}

/**
 * 額面年収と所得控除内訳から、全控除込みの所得税・住民税・手取りを試算する。
 *
 * 給与所得控除は正式テーブル。所得控除は呼び出し側で `calcAllDeductions` から
 * 渡す (社会保険料は実額)。ふるさと納税は所得控除 (所得税) と税額控除 (住民税)
 * の両建てで反映。社会保険料を概算で使う `calcNetSalary` とは別系統。
 */
export function calcSalaryWithDeductions(
  rawGrossAnnual: number,
  rawDeductionIncomeTax: number,
  rawDeductionResidentTax: number,
  rawDonation = 0,
  rawHumanDeductionDiff = 0,
  rawDependentCount = 0,
  rawTaxYear = new Date().getFullYear(),
  p: SalaryTaxParams = DEFAULT_SALARY_TAX_PARAMS,
): FullSalaryResult {
  // 6 つの数値の位置すべてを入口で消毒する。実測ではどの位置に非有限を入れても
  // 内訳のどれかが NaN で返っていた (`totalDeductionIncomeTax` / `furusatoResidentCredit` ほか)。
  const grossAnnual = nonNeg(rawGrossAnnual);
  const deductionIncomeTax = nonNeg(rawDeductionIncomeTax);
  const deductionResidentTax = nonNeg(rawDeductionResidentTax);
  const donation = nonNeg(rawDonation);
  const humanDeductionDiff = nonNeg(rawHumanDeductionDiff);
  const dependentCount = nonNeg(rawDependentCount);
  const taxYear = resolveTaxYear(rawTaxYear);
  const perCapitaLevy = resolvePerCapita(p.resident);
  if (grossAnnual <= 0) {
    return {
      gross: 0, salaryDeduction: 0, employmentIncome: 0,
      totalDeductionIncomeTax: deductionIncomeTax, totalDeductionResidentTax: deductionResidentTax,
      taxableIncomeForIncomeTax: 0, taxableIncomeForResidentTax: 0,
      baseIncomeTax: 0, incomeTax: 0, residentIncomeLevy: 0,
      adjustmentCredit: 0, furusatoResidentCredit: 0, residentTax: perCapitaLevy, takeHome: 0,
    };
  }
  const salaryDeduction = calcSalaryIncomeDeduction(grossAnnual, taxYear);
  const employmentIncome = Math.max(0, grossAnnual - salaryDeduction);
  const taxableIncomeForIncomeTax = Math.max(0, employmentIncome - deductionIncomeTax);
  const taxableIncomeForResidentTax = Math.max(0, employmentIncome - deductionResidentTax);
  const baseIncomeTax = calcBaseIncomeTax(taxableIncomeForIncomeTax);
  const incomeTax = yen(baseIncomeTax * (1 + p.surtaxRate));
  // 住民税の非課税限度額を判定 (合計所得 = 給与所得 employmentIncome で近似)。
  const exemption = residentTaxExemption(employmentIncome, dependentCount);
  const residentIncomeTaxPortion = exemption.incomeLevyExempt
    ? 0
    : yen(floorTaxableThousand(taxableIncomeForResidentTax) * resolveIncomeRate(p.resident));
  // 住民税の調整控除を所得割から差し引く。
  const adjustmentCredit = calcResidentAdjustmentCredit(taxableIncomeForResidentTax, humanDeductionDiff);
  const perCapita = exemption.perCapitaExempt ? 0 : perCapitaLevy;
  const residentBeforeCredit = Math.max(0, residentIncomeTaxPortion - adjustmentCredit) + perCapita;
  const furusatoResidentCredit = calcFurusatoResidentCredit(
    donation,
    Math.max(0, residentIncomeTaxPortion - adjustmentCredit),
    marginalIncomeTaxRate(taxableIncomeForIncomeTax),
  );
  // 非課税の場合は均等割の下限を適用しない (0 まで下がる)。
  const residentFloor = exemption.perCapitaExempt ? 0 : perCapitaLevy;
  const residentTax = Math.max(residentFloor, residentBeforeCredit - furusatoResidentCredit);
  const takeHome = grossAnnual - incomeTax - residentTax;
  return {
    gross: grossAnnual,
    salaryDeduction,
    employmentIncome,
    totalDeductionIncomeTax: deductionIncomeTax,
    totalDeductionResidentTax: deductionResidentTax,
    taxableIncomeForIncomeTax,
    taxableIncomeForResidentTax,
    baseIncomeTax,
    incomeTax,
    residentIncomeLevy: residentIncomeTaxPortion,
    adjustmentCredit,
    furusatoResidentCredit,
    residentTax,
    takeHome,
  };
}

// --- 節税ヒント (一般的な制度の案内のみ。助言ではない) ---------------------

export interface TaxTip {
  readonly id: string;
  readonly title: string;
  readonly note: string;
}

/**
 * 課税所得の規模に応じた一般的な節税制度の「案内」を返す。
 * 個別の助言ではなく、調べるきっかけとしての一覧。
 *
 * tip の文言 (title / note) は UX コンテンツであり契約ではない (StringLiteral /
 * ObjectLiteral mutation は user-observable な差を生まない)。一方で tip の **id**
 * と所得しきい値 (>= 9,000,000 / >= 3,300,000) の分岐はテストで pin されている。
 * SESSION_HANDOFF 罠 2 の方針に従い、本体を block-level で Stryker 抑制する。
 */
// `id` と、どの所得帯で出すかの閾値は測る (画面がそれで分岐する)。
// `title` / `note` は案内文なので測らない — 言い回しを変えても間違いに
// ならないものを固定すると、文章を直すたびに検査が落ちる。
// 帯はこの関数だけ (13 行)。
// Stryker disable StringLiteral
export function suggestTaxTips(taxableIncome: number): readonly TaxTip[] {
  const tips: TaxTip[] = [
    { id: 'ideco', title: 'iDeCo (個人型確定拠出年金)', note: '掛金が全額所得控除。老後資金と節税を両立。' },
    { id: 'furusato', title: 'ふるさと納税', note: '実質 2,000 円で寄附控除。控除上限は所得により変動。' },
    { id: 'nisa', title: 'NISA', note: '運用益が非課税 (所得控除ではないが税負担を抑制)。' },
  ];
  if (taxableIncome >= 9_000_000) {
    tips.push({ id: 'corp', title: '法人化の検討', note: '高所得帯では法人実効税率の方が有利な場合がある。税理士に試算を依頼。' });
  }
  if (taxableIncome >= 3_300_000) {
    tips.push({ id: 'small-biz', title: '小規模企業共済', note: '掛金が全額所得控除。個人事業主・小規模法人役員向け。' });
  }
  return tips;
}
// Stryker restore StringLiteral

// --- 節税制度カタログ (一般情報の案内のみ) -------------------------------

/** 制度が想定する事業形態。 */
export type TaxEntity = 'corporation' | 'sole-proprietor' | 'both';

export interface TaxScheme {
  readonly id: string;
  readonly name: string;
  readonly entity: TaxEntity;
  readonly summary: string;
  /**
   * 親族間取引・マイクロ法人併用など、適用判断や税務リスクが大きく
   * **税理士への個別相談が特に必須** の高度スキームか。
   */
  readonly needsAdvisor: boolean;
  /**
   * 適用期限 (`YYYY-MM-DD`・この日までの取得等が対象)。**期限つきの措置だけが持つ。**
   * 値はコードの定数から読む —— 同じ定数を `lint:rate-freshness` の台帳が見て、期限の 180 日前から
   * 鳴らす。2026-09-09 までカタログは期限を持たず、期限つきの 2 制度 (少額減価償却資産の特例・
   * 中小企業投資促進税制) を日付なしで案内していた (パス 140)。
   */
  readonly until?: string;
}

/**
 * 中小企業投資促進税制 (措法 42 の 6) の適用期限 —— 令和 7 年度税制改正で 2 年延長 (令和 9 年 3 月 31 日)、
 * 令和 8 年度改正では変更なし。出所: 中小企業庁の制度案内・税理士法人の令和 7 年度改正解説 (一次情報の
 * 国税庁 No.5433 はこの環境から届かず未照合)。`lint:rate-freshness` の台帳が 180 日前から鳴らす。
 */
export const INVESTMENT_PROMOTION_MEASURE_END = '2027-03-31';

/** 円を「万円」の数字にする (カタログの文言用)。 */
const man = (v: number): string => String(v / 10_000);

/**
 * 一般的に知られた節税制度の「案内」カタログ。
 *
 * **これは一般情報であり、個別の節税助言・スキーム提案ではありません。**
 * 適用可否・効果・要件は事業形態 / 所得 / 年度の税制改正により異なります。
 * 実行は必ず税理士に相談し、国税庁 / 中小機構等の公式情報で確認してください。
 * とくに `needsAdvisor: true` の制度 (親族間取引・マイクロ法人併用など) は
 * 租税回避と判断されると追徴課税のリスクがあるため、自己判断で実行しないこと。
 */
export function taxSchemeCatalog(): readonly TaxScheme[] {
  return [
    // --- 法人 ---
    { id: 'corp-bankruptcy-kyosai', name: '経営セーフティ共済 (倒産防止共済)', entity: 'corporation', summary: '掛金 (月最大20万・年240万) を全額損金算入。40か月以上で解約時 100% 返戻。', needsAdvisor: false },
    { id: 'corp-officer-salary', name: '役員報酬の最適化', entity: 'corporation', summary: '定期同額給与等のルール内で個人/法人の税負担バランスを調整。', needsAdvisor: false },
    { id: 'corp-company-housing', name: '役員社宅制度', entity: 'corporation', summary: '会社契約の住居を役員へ社宅貸与。一定計算の家賃差額を法人経費化。', needsAdvisor: true },
    { id: 'corp-investment-tax', name: '中小企業投資促進税制', entity: 'corporation', summary: '一定の設備投資で 30% 特別償却 または 7% 税額控除を選択。', needsAdvisor: false, until: INVESTMENT_PROMOTION_MEASURE_END },
    /*
     * **法人の少額減価償却資産の特例** (措法 67 の 5 · 2026-09-27 · パス 493)。2026-09-27 まで、カタログは
     * この特例を個人 (措法 28 の 2・`sp-small-depreciation`) にしか載せていなかった —— 同じ上限・同じ期限を
     * 持つ法人の特例 (中小企業者等の青色申告法人) は、法人を選んだ利用者に 1 度も出なかった。判定を持つ
     * `depreciation.ts` の docblock と確証済みの知識 (`tax-small-amount-depreciation`・国税庁 No.5408
     * 法人税) が述べているのは、むしろ**こちら**である。数字は同じ定数から読む (2 度書かない)。
     */
    {
      id: 'corp-small-depreciation',
      name: '少額減価償却資産の特例',
      entity: 'corporation',
      summary:
        `取得価額 ${man(SME_UNIT_LIMIT)}万円未満 (${SME_UNIT_LIMIT_STEP_DATE} 以後の取得。それ以前は ${man(SME_UNIT_LIMIT_BEFORE_STEP)}万円未満) の資産を` +
        `取得した事業年度に全額損金算入 (青色申告の中小企業者等・従業員 ${SME_EMPLOYEE_CAP} 人以下・年 ${man(SME_ANNUAL_CAP)}万円まで)。`,
      needsAdvisor: false,
      until: SME_MEASURE_END,
    },
    { id: 'corp-bonus', name: '決算賞与', entity: 'corporation', summary: '決算日までに支給通知し1か月以内に支払えば当期損金に計上可。', needsAdvisor: false },
    // --- 個人事業主 ---
    { id: 'sp-blue', name: '青色申告 (65万円特別控除)', entity: 'sole-proprietor', summary: '複式簿記+e-Tax 等で最大65万円の所得控除。基本かつ最大の節税。', needsAdvisor: false },
    { id: 'sp-family-salary', name: '青色事業専従者給与', entity: 'sole-proprietor', summary: '事前届出で生計同一親族への給与を全額経費化 (所得分散)。', needsAdvisor: true },
    {
      id: 'sp-small-depreciation',
      name: '少額減価償却資産の特例',
      entity: 'sole-proprietor',
      summary:
        `取得価額 ${man(SME_UNIT_LIMIT)}万円未満 (${SME_UNIT_LIMIT_STEP_DATE} 以後の取得。それ以前は ${man(SME_UNIT_LIMIT_BEFORE_STEP)}万円未満) の資産を` +
        `取得年に一括経費化 (青色限定・従業員 ${SME_EMPLOYEE_CAP} 人以下・年 ${man(SME_ANNUAL_CAP)}万円まで)。`,
      needsAdvisor: false,
      until: SME_MEASURE_END,
    },
    { id: 'sp-loss-carryover', name: '純損失の繰越し・繰戻し', entity: 'sole-proprietor', summary: '青色なら赤字を翌3年繰越、または前年へ繰戻し還付。', needsAdvisor: false },
    // --- 両方 ---
    { id: 'both-small-biz-kyosai', name: '小規模企業共済', entity: 'both', summary: '掛金 (月最大7万) が全額所得控除。退職金/廃業資金の準備。', needsAdvisor: false },
    { id: 'both-ideco', name: 'iDeCo (個人型確定拠出年金)', entity: 'both', summary: '掛金全額が所得控除。老後資金と節税を両立。', needsAdvisor: false },
    { id: 'both-furusato', name: 'ふるさと納税', entity: 'both', summary: '上限内の寄附で実質2,000円負担。控除上限は所得で変動。', needsAdvisor: false },
    { id: 'both-incorporation', name: '法人化 (法人成り)', entity: 'sole-proprietor', summary: '利益が大きい場合に法人税率・所得分散・消費税免税期間で有利になり得る。要試算。', needsAdvisor: true },
    { id: 'both-micro-corp', name: 'マイクロ法人の併用', entity: 'both', summary: '個人事業と小規模法人を併用し社会保険料を抑える高度スキーム。実体と税務判断が必須。', needsAdvisor: true },
  ];
}

/** カタログから指定の事業形態向け制度を抽出する ('both' は常に含む)。 */
export function schemesForEntity(entity: 'corporation' | 'sole-proprietor'): readonly TaxScheme[] {
  return taxSchemeCatalog().filter((s) => s.entity === entity || s.entity === 'both');
}

// --- 税務コンプライアンス・チェックリスト ---------------------------------
//
// 「否認されない」ことを保証するものではない。税務署 (国税) は事実関係を
// 総合判断するため、誰も否認回避を保証できない。ここで提供するのは、
// 否認リスクを下げるために **一般に必要とされると言われる確認項目** の
// 教育的チェックリストにすぎない。判断と実行は必ず税理士へ。

/** チェックリストが対象とするスキーム種別。 */
export type ComplianceTopic =
  | 'micro-corp' // マイクロ法人併用
  | 'family-transaction' // 親族間の不動産売買・賃貸
  | 'incorporation'; // 法人化 (法人成り)

export interface ComplianceItem {
  readonly id: string;
  /** 確認項目 (やるべきこと)。 */
  readonly requirement: string;
  /** なぜ必要か (否認されやすい論点)。 */
  readonly why: string;
  /** 参考になる公式情報 (国税庁等) の URL。任意。 */
  readonly officialUrl?: string;
}

export interface ComplianceChecklist {
  readonly topic: ComplianceTopic;
  readonly title: string;
  /** スキーム全体の性質に関する注意 (最上部に出す)。 */
  readonly caution: string;
  readonly items: readonly ComplianceItem[];
}

/**
 * スキーム種別ごとの「否認リスクを下げるために一般に必要とされる確認項目」。
 *
 * **重要: これは否認されないことの保証ではありません。** 税務上の最終判断は
 * 個別の事実関係に依存し、税理士の関与なしに安全と断定できるものではありません。
 * 各項目は広く知られた一般論であり、実行は必ず税理士にご相談ください。
 */
export function complianceChecklist(topic: ComplianceTopic): ComplianceChecklist {
  switch (topic) {
    case 'micro-corp':
      return {
        topic,
        title: 'マイクロ法人併用の確認項目',
        caution:
          '個人事業と小規模法人の併用は、社会保険料の最適化を狙う高度スキーム。実体のないペーパーカンパニーによる利益調整とみなされると租税回避として否認され、追徴課税の恐れがある。',
        items: [
          { id: 'mc-substance', requirement: '法人の事業実体を作る (HP・銀行口座・契約書・請求書)', why: '実体のないペーパーカンパニーは否認の典型', officialUrl: 'https://www.nta.go.jp/' },
          { id: 'mc-separate', requirement: '個人事業と法人で業務・顧客を明確に分ける (例: 個人=BtoC / 法人=BtoB)', why: '同一業務の付け替えは利益移転とみなされやすい' },
          { id: 'mc-purpose', requirement: '社会保険・事業上の合理的な目的を説明できるようにする', why: '節税のみが目的だと租税回避と判断されやすい' },
          { id: 'mc-officer-pay', requirement: '役員報酬は定期同額給与等のルールで適正に設定・記録する', why: '不適切な役員報酬は損金不算入になる', officialUrl: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/hojin/5209.htm' },
          { id: 'mc-social-insurance', requirement: '社会保険の適用要件 (年金事務所の手続) を正しく履行する', why: '適用判断の誤りは遡及修正・追徴のもと', officialUrl: 'https://www.nenkin.go.jp/' },
        ],
      };
    case 'family-transaction':
      return {
        topic,
        title: '親族間の不動産売買・賃貸の確認項目',
        caution:
          '親族間・同族会社間の取引は、適正な時価から乖離すると「みなし贈与」「受贈益課税」として重い税が課される。第三者間と同条件の契約・価格・記録が必須。',
        items: [
          { id: 'ft-fair-price', requirement: '適正な時価で取引する (不動産は鑑定・路線価・固定資産税評価額で根拠を残す)', why: '低額譲渡は差額がみなし贈与・受贈益課税の対象', officialUrl: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/sozoku/4423.htm' },
          { id: 'ft-contract', requirement: '第三者間と同じ賃貸借契約書・売買契約書・金銭消費貸借契約書を交わす', why: '契約書がないと「実質贈与」と疑われる' },
          { id: 'ft-bank-transfer', requirement: '支払いは必ず銀行振込で、摘要に「○月分売買代金」等を明記し履歴を残す', why: '手渡しは証拠が残らず否認されやすい' },
          { id: 'ft-substance', requirement: '取得した不動産の事業利用の実体を残す (看板・郵便物・写真・利用記録)', why: '名義変更だけで実体がないと事業性が否認される' },
          { id: 'ft-mukosho', requirement: '法人が個人の土地に建てる場合「土地の無償返還に関する届出書」を連名提出', why: '権利金の認定課税を合法的に回避するための届出', officialUrl: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/hojin/5730.htm' },
          { id: 'ft-3000', requirement: '居住用財産の3,000万円特別控除は「自己が支配する法人」への売却では使えない点を確認', why: '同族法人への売却は特例の対象外', officialUrl: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/joto/3302.htm' },
        ],
      };
    case 'incorporation':
      return {
        topic,
        title: '法人化 (法人成り) の確認項目',
        caution:
          '法人化は利益規模次第で有利だが、設立・維持コストや社会保険の負担増もある。必ず事前にシミュレーションし、形式だけの法人化にならないようにする。',
        items: [
          { id: 'in-simulation', requirement: '法人税 vs 所得税の試算を行い、法人化メリットの分岐点を確認する', why: '利益が小さいと法人維持コストで逆に不利になる' },
          { id: 'in-asset-transfer', requirement: '個人資産を法人へ移す場合は適正な時価で売買・記録する', why: '低廉譲渡は課税対象になる' },
          { id: 'in-consumption-tax', requirement: '消費税の免税期間の要件 (資本金・特定期間の課税売上等) を確認', why: '要件を満たさないと免税にならない', officialUrl: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shohi/6531.htm' },
          { id: 'in-officer-pay', requirement: '役員報酬は期首から3か月以内に決め、定期同額にする', why: '途中変更分は損金不算入になる', officialUrl: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/hojin/5209.htm' },
          { id: 'in-blue', requirement: '法人でも青色申告の承認申請を期限内に出す', why: '欠損金繰越等の優遇は青色が前提' },
        ],
      };
    // Stryker disable next-line ConditionalExpression,BlockStatement: 型で到達不能を保証している網羅性チェック
    default: {
      // 網羅性チェック (到達不能)。
      const _exhaustive: never = topic;
      return _exhaustive;
    }
  }
}

/** すべてのチェックリストのトピック一覧 (UI のタブ用)。 */
export const COMPLIANCE_TOPICS: readonly ComplianceTopic[] = [
  'micro-corp',
  'family-transaction',
  'incorporation',
];
