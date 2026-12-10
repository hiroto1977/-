/**
 * やりかけの用事 (ホームの「今やること」が読む · 2026-12-10)。
 *
 * 別々の画面に在る「途中のまま」を数える —— 士業への相談 (完了になっていない) と、
 * KPI 改善サイクル (結果待ち・止まった)。純関数で、AI も網も使わない。読むだけで、どの記録も書き換えない。
 *
 * 判定は既に在る物を借りる: 改善サイクルの次の一手は `kpiImprovementLoop.nextStep` (KPI の画面と同じ 1 つ)。
 */
import { displayField } from '../../shared/apiResponse';
import { isCalendarDate } from '../../shared/isoDate';
import { type KpiActual } from './kpiActuals';
import { monthSnapshots, nextStep } from './kpiImprovementLoop';
import { improvementState, type ImprovementRecord } from './kpiImprovementStore';
import { PROFESSIONAL_IDS, type ProfessionalId } from './professionalMap';
import { MAX_CONSULTATION_TOPIC_CHARS } from './shigyoDirectory';
import type { StoredRecord } from './store';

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
