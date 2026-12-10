/**
 * やりかけの用事 (ホームの「今やること」が読む · 2026-12-10)。
 *
 * 別々の画面に在る「途中のまま」を数える —— 士業への相談 (完了になっていない)・
 * KPI 改善サイクル (結果待ち・止まった)・見張りアシスタントの週ごとの数字 (先週ぶんの書き忘れ)・
 * 売上の記録 (しばらく止まっている)。
 * 純関数で、AI も網も使わない。読むだけで、どの記録も書き換えない。
 *
 * 判定は既に在る物を借りる: 改善サイクルの次の一手は `kpiImprovementLoop.nextStep` (KPI の画面と同じ 1 つ)。
 */
import { displayField } from '../../shared/apiResponse';
import { addIsoDays, isCalendarDate, isoDaysBetween } from '../../shared/isoDate';
import { type KpiActual } from './kpiActuals';
import { monthSnapshots, nextStep } from './kpiImprovementLoop';
import { improvementState, type ImprovementRecord } from './kpiImprovementStore';
import { PROFESSIONAL_IDS, type ProfessionalId } from './professionalMap';
import { MAX_CONSULTATION_TOPIC_CHARS } from './shigyoDirectory';
import type { StoredRecord } from './store';
import { weekStartOf } from './watchWeekly';

/** 相談が済んだ状態 (`CONSULTATION_STATUSES` の最後)。 */
const DONE_STATUS = '完了';

export interface OpenConsultations {
  /** 完了になっていない相談の件数 (相談日がまだ来ていない予約は数えない)。 */
  readonly count: number;
  /** 開く画面 —— いちばん古い相談の士業 (日付が読める物が無ければ、最初の 1 件の士業)。0 件なら null。 */
  readonly target: ProfessionalId | null;
  /** いちばん古い相談 (日付が読める物のうち)。無ければ null。 */
  readonly oldest: { readonly date: string; readonly topic: string } | null;
}

function professionalOf(v: unknown): ProfessionalId | null {
  return PROFESSIONAL_IDS.find((id) => id === v) ?? null;
}

/**
 * 完了になっていない相談。
 * - 士業の画面のどれにも出ない行 (serviceId が士業でない) は数えない —— 開いて直せる画面が無い。
 * - 相談日が今日より先の行は数えない (まだ来ていない予約)。日付が読めない行は数える (落とすと、途中の相談が消える)。
 */
export function openConsultations(rows: readonly Readonly<Record<string, unknown>>[], today: string): OpenConsultations {
  let count = 0;
  let target: ProfessionalId | null = null;
  let oldest: { date: string; topic: string; target: ProfessionalId } | null = null;
  for (const r of rows) {
    const service = professionalOf(r.serviceId);
    if (service === null || r.status === DONE_STATUS) continue;
    const date = isCalendarDate(r.date) ? r.date : null;
    if ((date ?? '') > today) continue;
    count += 1;
    if (target === null) target = service;
    if (date !== null && (oldest === null || date < oldest.date)) {
      oldest = { date, topic: displayField(r.topic, MAX_CONSULTATION_TOPIC_CHARS), target: service };
    }
  }
  if (oldest === null) return { count, target, oldest: null };
  return { count, target: oldest.target, oldest: { date: oldest.date, topic: oldest.topic } };
}

/** KPI 改善サイクルの「途中」。途中でなければ null。 */
export type ImprovementWait =
  | { readonly kind: 'stopped'; readonly reason: string }
  | { readonly kind: 'await'; readonly period: string }
  | null;

/**
 * 改善サイクルが人の手を待っているか。
 * - 止まった (見込み外れが続いた・候補が尽きた) → `stopped`
 * - 結果待ちで、その月がもう過ぎた (実績を入れれば判定できる) → `await`
 *   今月・先の月の結果待ちは知らせない (実績がまだ出ない)。
 * 目標が未設定なら null (始めていない)。
 */
export function improvementWait(
  records: readonly StoredRecord<ImprovementRecord>[],
  actuals: readonly KpiActual[],
  thisMonth: string,
): ImprovementWait {
  const state = improvementState(records);
  if (state.targetMarginPct === null) return null;
  const step = nextStep(state.targetMarginPct, monthSnapshots(actuals).snapshots, state.cycles);
  if (step.kind === 'stop-for-human') return { kind: 'stopped', reason: step.reason };
  // 「過ぎた」は「今月以降ではない」で問う —— `<` で書くと、種類の判定を外しても他の種類は月を持たず偽になり、
  // 種類の判定が有っても無くても同じ答えになる (検査で見分けられない形)。
  if (step.kind === 'await-actuals' && !(step.period >= thisMonth)) return { kind: 'await', period: step.period };
  return null;
}

/**
 * 何週ぶん抜けたら知らせをやめるか。これより長くあいた記録は「使うのをやめた」と見る ——
 * 1 度試しただけの人に、いつまでも「書き忘れ」と言い続けない。
 */
export const WEEKLY_NUMBERS_QUIET_AFTER_WEEKS = 4;

/** 見張りアシスタントの週ごとの数字の書き忘れ。 */
export interface WeeklyNumbersGap {
  /** まだ記録していない、いちばん新しい終わった週 (先週の月曜日)。 */
  readonly week: string;
  /** 最後に記録した週 (月曜日)。 */
  readonly lastRecorded: string;
  /** 記録が抜けている週の数 (1 以上)。 */
  readonly missed: number;
}

/**
 * 週ごとの数字が、先週ぶんまで記録されているか。抜けていれば、その様子を返す。
 * - 記録が 1 件も無い (始めていない) → null。週の日付が読めない行は数えない (読める行だけで決める)。
 * - 今週はまだ終わっていないので数えない —— 先週ぶん (か今週ぶん) が在れば null。
 * - `WEEKLY_NUMBERS_QUIET_AFTER_WEEKS` 週より長く抜けていれば null (使うのをやめたと見る)。
 */
export function weeklyNumbersGap(rows: readonly Readonly<Record<string, unknown>>[], today: string): WeeklyNumbersGap | null {
  const thisWeek = weekStartOf(today);
  const last = rows
    .flatMap((r) => weekStartOf(r.week) ?? [])
    .sort()
    .pop();
  const days = isoDaysBetween(last, thisWeek);
  // Stryker disable next-line ConditionalExpression: 等価 —— 読めないとき (null) は下の計算が -1 になり、同じく知らせない (型の絞り込みのためだけに在る)
  if (days === null) return null;
  // どちらも月曜日なので 7 で割り切れる。今週ぶんは数えない。
  const missed = days / 7 - 1;
  if (!(missed >= 1) || missed > WEEKLY_NUMBERS_QUIET_AFTER_WEEKS) return null;
  // `days` が出たので、`last` も `thisWeek` も暦に在る日である。
  return { week: addIsoDays(thisWeek, -7) as string, lastRecorded: last as string, missed };
}

/** 売上の記録が何日止まったら知らせるか (最後の記録の日から数える)。 */
export const SALES_GAP_NOTICE_DAYS = 14;
/**
 * 何日止まったら知らせをやめるか。これより長く止まった記録は「売上の記録を使うのをやめた」と見る ——
 * いつまでも「入れ忘れ」と言い続けない。
 */
export const SALES_GAP_QUIET_AFTER_DAYS = 45;

/** 売上の記録の止まり。 */
export interface SalesRecordGap {
  /** 最後の売上の記録の日付。 */
  readonly lastDate: string;
  /** その日から今日までの日数。 */
  readonly days: number;
}

/**
 * 売上の記録が止まっているか。止まっていれば、最後の記録の日と日数を返す。
 * - 記録が 1 件も無い (始めていない) → null。日付が読めない行は数えない (読める行だけで決める)。
 * - 最後の記録から `SALES_GAP_NOTICE_DAYS` 日たつまでは null。
 * - `SALES_GAP_QUIET_AFTER_DAYS` 日を過ぎたら null (使うのをやめたと見る)。
 * - 今日より先の日付の記録が在れば null (日数が負になる)。
 */
export function salesRecordGap(rows: readonly Readonly<Record<string, unknown>>[], today: string): SalesRecordGap | null {
  const last = rows
    .flatMap((r) => (isCalendarDate(r.date) ? r.date : []))
    .sort()
    .pop();
  const days = isoDaysBetween(last, today);
  // Stryker disable next-line ConditionalExpression: 等価 —— 読めないとき (null) は下の比べが 0 として真になり、同じく知らせない (型の絞り込みのためだけに在る)
  if (days === null) return null;
  if (days < SALES_GAP_NOTICE_DAYS || days > SALES_GAP_QUIET_AFTER_DAYS) return null;
  // `days` が出たので、`last` は暦に在る日である。
  return { lastDate: last as string, days };
}
