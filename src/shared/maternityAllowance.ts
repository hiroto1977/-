/**
 * 出産手当金 (健康保険) の概算 (純粋関数のみ、IO なし · 2026-12-21 · 利用者の答え「進めて」——
 * 「次は出産手当金の試算を足しますか？」への)。
 *
 * **重要 — これは概算であり、支給の決定ではありません。** 支給の可否と額は加入している
 * 健康保険 (協会けんぽ・健康保険組合) が決めます。国民健康保険には原則としてありません。
 *
 * 協会けんぽの計算 (2026-12-21 に協会けんぽ「出産手当金」の頁で確かめた):
 * 1. 1 日あたりの額は傷病手当金と同じ —— 支給開始日以前の継続した 12 か月の標準報酬月額の平均 ÷ 30
 *    (10 円未満四捨五入) × 2/3 (1 円未満四捨五入)。加入 12 か月未満なら、その平均と全被保険者の
 *    標準報酬月額の平均額 (令和7年4月1日以降の支給開始は 32 万円) の低い方 (`healthBenefitDaily`)。
 * 2. 期間は出産日 (出産が予定日より後なら出産予定日) 以前 42 日 (多胎妊娠は 98 日) から、
 *    出産の翌日以後 56 日目まで。出産が予定日より遅れたときは、遅れた日数も支給する。
 * 3. 休んだ日に給与が出ていれば、支給額との差だけを支給する (給与のほうが多ければ支給しない)。
 *
 * 本モジュールは既定で「その期間はずっと休み、給与は 1 日あたり同じ額」として数える。日付が分かれば
 * `maternityPrenatalPlan` が出産予定日・出産日・休み始めた日から、遅れた日数と産前に実際に休んだ日数を数え
 * (2026-12-21)、`prenatalOffDays` で渡すとその日数で支給する。途中で出勤した日は数えない (利用者が引く)。
 */
import { addIsoDays, isoDaysBetween } from './isoDate';
import { SICKNESS_SHORT_TENURE_CAP, healthBenefitDaily } from './sicknessAllowance';

/** 出産日以前の期間 (単胎)。 */
export const MATERNITY_PRENATAL_DAYS = 42;
/** 出産日以前の期間 (多胎妊娠)。 */
export const MATERNITY_PRENATAL_DAYS_MULTIPLE = 98;
/** 出産の翌日以後の期間。 */
export const MATERNITY_POSTNATAL_DAYS = 56;

/** `maternityAllowance` の入力。 */
export interface MaternityAllowanceInput {
  /** 直近 12 か月の標準報酬月額の平均 (円)。負・非有限は throw。 */
  readonly averageStandardMonthly: number;
  /** 加入 12 か月未満か。省略時 false。 */
  readonly shortTenure?: boolean;
  /** 加入 12 か月未満の上限 (円)。省略時 `SICKNESS_SHORT_TENURE_CAP` (傷病手当金と同じ全被保険者の平均)。 */
  readonly shortTenureCap?: number;
  /** 多胎妊娠か (産前が 98 日になる)。省略時 false。 */
  readonly multiple?: boolean;
  /** 出産が予定日より遅れた日数 (0 以上の整数)。省略時 0。 */
  readonly lateDays?: number;
  /** 休んだ日に出た給与 (1 日あたり・円)。省略時 0。 */
  readonly dailyPay?: number;
  /**
   * 産前に実際に休んだ日数 (0 以上、産前の期間の日数以下の整数)。省略時は産前の期間をずっと休んだものとする。
   * 日付から数えるなら `maternityPrenatalPlan` の `offDays`。
   */
  readonly prenatalOffDays?: number;
}

/** 出産手当金の内訳。 */
export interface MaternityAllowanceResult {
  /** 計算に使った標準報酬月額の平均 (加入 12 か月未満なら上限と比べた後)。 */
  readonly baseMonthly: number;
  /** 標準報酬日額。 */
  readonly standardDaily: number;
  /** 1 日あたりの支給額 (給与を引く前)。 */
  readonly daily: number;
  /** 給与との差を引いた後の 1 日あたりの支給額。 */
  readonly payablePerDay: number;
  /** 出産日以前の日数 (42 か 98 と、遅れた日数)。 */
  readonly prenatalDays: number;
  /** 出産の翌日以後の日数 (56)。 */
  readonly postnatalDays: number;
  /** 支給する日数の合計。 */
  readonly paidDays: number;
  /** 支給額の合計。 */
  readonly total: number;
}

function assertNonNeg(name: string, v: number): void {
  if (!Number.isFinite(v) || v < 0) {
    throw new Error(`maternityAllowance: ${name} must be a finite number >= 0, got ${v}`);
  }
}

/**
 * 出産手当金を概算する。**概算であり、支給の決定ではありません。**
 */
export function maternityAllowance(input: MaternityAllowanceInput): MaternityAllowanceResult {
  const {
    averageStandardMonthly,
    shortTenure = false,
    shortTenureCap = SICKNESS_SHORT_TENURE_CAP,
    multiple = false,
    lateDays = 0,
    dailyPay = 0,
  } = input;
  assertNonNeg('averageStandardMonthly', averageStandardMonthly);
  assertNonNeg('shortTenureCap', shortTenureCap);
  assertNonNeg('dailyPay', dailyPay);
  if (!Number.isInteger(lateDays) || lateDays < 0) {
    throw new Error(`maternityAllowance: lateDays must be an integer >= 0, got ${lateDays}`);
  }
  const baseMonthly = shortTenure ? Math.min(averageStandardMonthly, shortTenureCap) : averageStandardMonthly;
  const { standardDaily, daily } = healthBenefitDaily(baseMonthly);
  const payablePerDay = Math.max(daily - dailyPay, 0);
  const prenatalWindow = (multiple ? MATERNITY_PRENATAL_DAYS_MULTIPLE : MATERNITY_PRENATAL_DAYS) + lateDays;
  const { prenatalOffDays } = input;
  if (
    prenatalOffDays !== undefined &&
    (!Number.isInteger(prenatalOffDays) || prenatalOffDays < 0 || prenatalOffDays > prenatalWindow)
  ) {
    throw new Error(
      `maternityAllowance: prenatalOffDays must be an integer in [0, ${prenatalWindow}], got ${prenatalOffDays}`,
    );
  }
  const prenatalDays = prenatalOffDays ?? prenatalWindow;
  const postnatalDays = MATERNITY_POSTNATAL_DAYS;
  const paidDays = prenatalDays + postnatalDays;
  return { baseMonthly, standardDaily, daily, payablePerDay, prenatalDays, postnatalDays, paidDays, total: payablePerDay * paidDays };
}

/** `maternityPrenatalPlan` の答え。 */
export interface MaternityPrenatalPlan {
  /** 出産が予定日より遅れた日数 (早く生まれたら 0)。 */
  readonly lateDays: number;
  /** 産前の期間の初日 (`YYYY-MM-DD`)。 */
  readonly windowStart: string;
  /** 産前の期間の終わり = 出産日 (まだなら予定日)。 */
  readonly windowEnd: string;
  /** 産前の期間の日数 (42 か 98 と、遅れた日数)。 */
  readonly windowDays: number;
  /** そのうち実際に休んだ日数 (休み始めた日から数える・期間より前に休み始めたら期間の日数)。 */
  readonly offDays: number;
}

/**
 * 出産予定日・出産日・休み始めた日から、産前の期間と実際に休んだ日数を数える。読めない日付は `null`。
 *
 * 産前の期間 = 出産日 (予定日より後に生まれたら予定日) 以前 42 日 (多胎 98 日) + 予定日から遅れた日数。
 * つまり初日は「予定日と出産日の早いほう」の 41 日前 (多胎 97 日前)、終わりは出産日。
 * 出産日が無ければ予定日に生まれるものとして数える。
 */
export function maternityPrenatalPlan(input: {
  readonly dueDate: string;
  readonly birthDate?: string;
  readonly leaveStart?: string;
  readonly multiple?: boolean;
}): MaternityPrenatalPlan | null {
  const { dueDate, multiple = false } = input;
  const birthDate = input.birthDate ?? dueDate;
  const diff = isoDaysBetween(dueDate, birthDate);
  if (diff === null) return null;
  const lateDays = Math.max(diff, 0);
  const days = multiple ? MATERNITY_PRENATAL_DAYS_MULTIPLE : MATERNITY_PRENATAL_DAYS;
  const windowDays = days + lateDays;
  // 初日 = 出産日の (期間の日数 − 1) 日前。遅れたときは予定日の 41 日前と同じ日になる (分岐を持たない)。
  const windowStart = addIsoDays(birthDate, -(windowDays - 1));
  // Stryker disable next-line ConditionalExpression: diff が読めた (= 2 つの日付が暦にある) なら windowStart は必ず作れる。型を絞るためだけの門。
  if (windowStart === null) return null;
  let offDays = windowDays;
  if (input.leaveStart !== undefined) {
    const fromStart = isoDaysBetween(windowStart, input.leaveStart);
    if (fromStart === null) return null;
    offDays = Math.min(windowDays, Math.max(windowDays - Math.max(fromStart, 0), 0));
  }
  return { lateDays, windowStart, windowEnd: birthDate, windowDays, offDays };
}

