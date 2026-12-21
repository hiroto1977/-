/**
 * 傷病手当金 (健康保険) の概算 (純粋関数のみ、IO なし · 2026-12-19 · 利用者の依頼「傷病手当てもたして」)。
 *
 * **重要 — これは概算であり、支給の決定ではありません。** 支給の可否と額は加入している
 * 健康保険 (協会けんぽ・健康保険組合) が決めます。国民健康保険には原則としてありません。
 *
 * 協会けんぽの計算 (2026-12-19 に協会けんぽ「傷病手当金」の頁で確かめた):
 * 1. 支給開始日以前の継続した 12 か月の各月の標準報酬月額を平均する
 *    (加入 12 か月未満なら、その平均と「全被保険者の標準報酬月額の平均額」の低い方。
 *    支給開始日が令和7年4月1日以降は 32 万円)。
 * 2. その額の 30 分の 1 を、10 円未満を四捨五入する (標準報酬日額)。
 * 3. その 3 分の 2 を、1 円未満を四捨五入する (1 日あたりの支給額)。
 * 4. 連続して 3 日休んだ後 (待期)、4 日目から支給する。休んだ日に給与が出ていれば、
 *    支給額との差だけを支給する (給与のほうが多ければ支給しない)。
 * 支給期間は支給開始日から通算して 1 年 6 か月 (本モジュールでは日数の上限を掛けない)。
 */

/** 待期期間 (連続して休んだ最初の日数・この間は支給しない)。 */
export const SICKNESS_WAITING_DAYS = 3;

/**
 * 加入 12 か月未満の人に使う上限 = 全被保険者の標準報酬月額の平均額 (協会けんぽ)。
 * 支給開始日が令和7年4月1日以降は 32 万円。毎年度見直されうるので、設定の数値パラメータで変えられる。
 */
export const SICKNESS_SHORT_TENURE_CAP = 320_000;

/** `sicknessAllowance` の入力。 */
export interface SicknessAllowanceInput {
  /** 直近 12 か月の標準報酬月額の平均 (円)。負・非有限は throw。 */
  readonly averageStandardMonthly: number;
  /** 加入 12 か月未満か (上限 `shortTenureCap` と比べて低い方を使う)。省略時 false。 */
  readonly shortTenure?: boolean;
  /** 加入 12 か月未満の上限 (円)。省略時 `SICKNESS_SHORT_TENURE_CAP`。 */
  readonly shortTenureCap?: number;
  /** 連続して休んだ日数 (0 以上の整数)。待期 3 日を含む。 */
  readonly absentDays: number;
  /** 休んだ日に出た給与 (1 日あたり・円)。省略時 0。 */
  readonly dailyPay?: number;
}

/** 傷病手当金の内訳。 */
export interface SicknessAllowanceResult {
  /** 計算に使った標準報酬月額の平均 (加入 12 か月未満なら上限と比べた後)。 */
  readonly baseMonthly: number;
  /** 標準報酬日額 (30 分の 1・10 円未満四捨五入)。 */
  readonly standardDaily: number;
  /** 1 日あたりの支給額 (3 分の 2・1 円未満四捨五入)。 */
  readonly daily: number;
  /** 給与との差を引いた後の 1 日あたりの支給額。 */
  readonly payablePerDay: number;
  /** 支給する日数 (休んだ日数 − 待期 3 日)。 */
  readonly paidDays: number;
  /** 支給額の合計。 */
  readonly total: number;
}

/**
 * 標準報酬月額 (の平均) から、健康保険の手当の 1 日あたりの額を出す —— 傷病手当金と出産手当金で同じ計算
 * (協会けんぽ: 30 分の 1 を 10 円未満四捨五入 = 標準報酬日額・その 3 分の 2 を 1 円未満四捨五入)。
 */
export function healthBenefitDaily(baseMonthly: number): { readonly standardDaily: number; readonly daily: number } {
  const standardDaily = Math.round(baseMonthly / 30 / 10) * 10;
  return { standardDaily, daily: Math.round((standardDaily * 2) / 3) };
}

function assertNonNeg(name: string, v: number): void {
  if (!Number.isFinite(v) || v < 0) {
    throw new Error(`sicknessAllowance: ${name} must be a finite number >= 0, got ${v}`);
  }
}

/**
 * 傷病手当金を概算する。**概算であり、支給の決定ではありません。**
 */
export function sicknessAllowance(input: SicknessAllowanceInput): SicknessAllowanceResult {
  const {
    averageStandardMonthly,
    shortTenure = false,
    shortTenureCap = SICKNESS_SHORT_TENURE_CAP,
    absentDays,
    dailyPay = 0,
  } = input;
  assertNonNeg('averageStandardMonthly', averageStandardMonthly);
  assertNonNeg('shortTenureCap', shortTenureCap);
  assertNonNeg('dailyPay', dailyPay);
  if (!Number.isInteger(absentDays) || absentDays < 0) {
    throw new Error(`sicknessAllowance: absentDays must be an integer >= 0, got ${absentDays}`);
  }
  const baseMonthly = shortTenure ? Math.min(averageStandardMonthly, shortTenureCap) : averageStandardMonthly;
  const { standardDaily, daily } = healthBenefitDaily(baseMonthly);
  const payablePerDay = Math.max(daily - dailyPay, 0);
  const paidDays = Math.max(absentDays - SICKNESS_WAITING_DAYS, 0);
  return { baseMonthly, standardDaily, daily, payablePerDay, paidDays, total: payablePerDay * paidDays };
}
