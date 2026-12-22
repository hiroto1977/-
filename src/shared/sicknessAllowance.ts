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
 * 支給期間は支給開始日から通算して 1 年 6 か月 (2022-01-01 から通算化・2026-12-21 に厚生労働省の Q&A で確かめた):
 * 支給開始日から暦に従って 1 年 6 か月を数えた日数 (例: 支給開始日 2022-03-04 → 2023-09-03 まで = 549 日) が、
 * 同じ病気・けがで受けられる日数の上限になる。途中で出勤して支給されなかった日は数えない (後ろへ繰り越す)。
 * `sicknessPeriodDays` がその日数を出し、`remainingDays` (上限 − すでに受けた日数) を渡すと支給する日数をそこで止める。
 */

import { parseIsoDate, utcMsFromParts } from './isoDate';

/** 支給期間の長さ (月) —— 支給開始日から通算して 1 年 6 か月。 */
export const SICKNESS_PERIOD_MONTHS = 18;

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
  /**
   * 1 年 6 か月の上限のうち、まだ受けられる日数 (0 以上の整数)。省略時は上限を掛けない
   * (支給開始日が分からないと上限の日数が決まらないため)。
   */
  readonly remainingDays?: number;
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
  /** 支給する日数 (休んだ日数 − 待期 3 日。`remainingDays` を渡したらそこで止める)。 */
  readonly paidDays: number;
  /** 1 年 6 か月の上限で支給しない日数 (`remainingDays` を渡さなければ 0)。 */
  readonly overLimitDays: number;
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

/** `healthFundTopUp` の入力。 */
export interface HealthFundTopUpInput {
  /** 標準報酬日額 (`healthBenefitDaily` の `standardDaily`)。 */
  readonly standardDaily: number;
  /** 法定の 1 日あたりの額 (給与を引く前)。 */
  readonly daily: number;
  /** 休んだ日に出た給与 (1 日あたり・円)。 */
  readonly dailyPay: number;
  /** 支給する日数。 */
  readonly paidDays: number;
  /** 健康保険組合の「法定と合わせて標準報酬日額の何 %」(0 より大きく 100 以下)。 */
  readonly totalPercent: number;
}

/**
 * 健康保険組合の上乗せ (付加給付・付加金) を概算する (2026-12-22 · 傷病手当金と出産手当金で同じ計算)。
 *
 * 上乗せの有無・率・期間は組合の規約で決まり、全国で共通の値は無い —— だから率の既定は持たず、利用者が自分の組合の
 * 「合わせて標準報酬日額の何 %」を入れたときだけ計算する。合わせた額 (1 円未満四捨五入) が法定の額より低ければ上乗せは 0。
 * 給与が出た日は「合わせた額 − 給与」とする (給与の引き方と端数も組合ごとに違いうるので、画面でそう断る)。
 */
export function healthFundTopUp(input: HealthFundTopUpInput): { readonly perDay: number; readonly total: number } {
  const { standardDaily, daily, dailyPay, paidDays, totalPercent } = input;
  for (const [k, v] of Object.entries(input)) {
    if (!Number.isFinite(v) || v < 0) throw new Error(`healthFundTopUp: ${k} must be a finite number >= 0, got ${v}`);
  }
  if (totalPercent === 0 || totalPercent > 100) {
    throw new Error(`healthFundTopUp: totalPercent must be in (0, 100], got ${totalPercent}`);
  }
  const combined = Math.max(Math.round((standardDaily * totalPercent) / 100), daily);
  const perDay = Math.max(combined - dailyPay, 0) - Math.max(daily - dailyPay, 0);
  return { perDay, total: perDay * paidDays };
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
    remainingDays,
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
  if (remainingDays !== undefined && (!Number.isInteger(remainingDays) || remainingDays < 0)) {
    throw new Error(`sicknessAllowance: remainingDays must be an integer >= 0, got ${remainingDays}`);
  }
  const eligibleDays = Math.max(absentDays - SICKNESS_WAITING_DAYS, 0);
  const paidDays = remainingDays === undefined ? eligibleDays : Math.min(eligibleDays, remainingDays);
  return {
    baseMonthly,
    standardDaily,
    daily,
    payablePerDay,
    paidDays,
    overLimitDays: eligibleDays - paidDays,
    total: payablePerDay * paidDays,
  };
}

/**
 * 支給開始日 (`YYYY-MM-DD`) から通算 1 年 6 か月の上限の日数を出す。読めない日付は `null`。
 *
 * 暦に従って数える: 18 か月後の同じ日の前日まで (民法143条2項)。その月に同じ日が無ければ
 * (例: 8 月 31 日開始 → 2 月) その月の末日まで。例: 2022-03-04 → 2023-09-03 まで = 549 日
 * (厚生労働省 Q&A の例と一致)。
 */
export function sicknessPeriodDays(startIso: unknown): number | null {
  const start = parseIsoDate(startIso);
  if (start === null || start.day === null) return null;
  const monthIndex = start.month - 1 + SICKNESS_PERIOD_MONTHS;
  const year = start.year + Math.floor(monthIndex / 12);
  const month = (monthIndex % 12) + 1;
  // その月の末日 = 翌月 1 日の 1 日前 (`utcMsFromParts` に 0 日や 13 月を渡さない —— isoDate.ts の注記)。
  // 12 月は同じ年の 1 月 1 日から引くが、日は 31 で同じ。12 月に無い日は無いので `lastMs` そのものは使わない。
  const lastMs = utcMsFromParts(year, (month % 12) + 1, 1) - 86_400_000;
  const lastDay = new Date(lastMs).getUTCDate();
  const endMs = start.day <= lastDay ? utcMsFromParts(year, month, start.day) - 86_400_000 : lastMs;
  return Math.round((endMs - utcMsFromParts(start.year, start.month, start.day)) / 86_400_000) + 1;
}
