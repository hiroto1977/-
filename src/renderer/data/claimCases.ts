/**
 * クレーム一次対応の記録 (2026-12-08) —— 整理した 1 件を端末の record store
 * (collection `claim-cases`) に残す。カスハラの疑いの件を「いつ・どの窓口で・何があったか」として
 * 後から責任者が見返せるようにするための記録である。
 *
 * 守る物:
 * - **原文は残さない。** 残すのは強い言葉を伏せた文面 (`masked`) と、整理した事実と、兆しの数だけ。
 *   従業員が記録を見返すたびに強い言葉を読み直さずに済む。証拠として原文が要るときは、
 *   届いたメール・録音そのものを保管する (画面がそう述べる)。
 * - 状態 (対応中 / 引き継ぎ済み / 終了) は人が付ける。アシスタントは付けない。
 * - 読めない行も一覧から落とさない (× で消せる逃げ口を閉じない)。
 *
 * ここは純関数だけを持つ (保存は `data/store.ts`、画面は `useCollection(CLAIM_CASES_COLLECTION)`)。
 */

import { isCalendarDate, isoDaysBetween } from '../../shared/isoDate';
import { displayField } from '../../shared/apiResponse';
import {
  CLAIM_CHANNEL_LABEL,
  CLAIM_LEVEL_LABEL,
  CLAIM_DEMAND_LABEL,
  CLAIM_PROBLEM_LABEL,
  CLAIM_DEMANDS,
  CLAIM_PROBLEMS,
  isClaimChannel,
  isClaimLevel,
  type ClaimChannel,
  type ClaimDemand,
  type ClaimLevel,
  type ClaimProblem,
  type ClaimTriage,
} from '../../shared/claimShield';

export const CLAIM_CASES_COLLECTION = 'claim-cases';

export const CLAIM_STATUSES = ['open', 'escalated', 'closed'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const CLAIM_STATUS_LABEL: Readonly<Record<ClaimStatus, string>> = {
  open: '対応中',
  escalated: '責任者へ引き継ぎ済み',
  closed: '終了',
};

export function isClaimStatus(v: unknown): v is ClaimStatus {
  return (CLAIM_STATUSES as readonly unknown[]).includes(v);
}

/** 記録 1 件。 */
export interface ClaimCase extends Record<string, unknown> {
  /** 受け付けた日 (`YYYY-MM-DD`)。 */
  readonly receivedAt: string;
  readonly channel: ClaimChannel;
  readonly level: ClaimLevel;
  readonly problems: readonly ClaimProblem[];
  readonly demands: readonly ClaimDemand[];
  readonly escalate: boolean;
  /** 強い言葉を伏せた文面。 */
  readonly summary: string;
  /** 伏せた暴言・脅しの数 (原文を残さない代わりの事実)。 */
  readonly harshWords: number;
  readonly status: ClaimStatus;
  /** 読み取った注文番号などの番号 (前の記録とつなぐため —— 討論会の合意)。 */
  readonly refs?: readonly string[];
  /** 人が直した判定 (機械の判定 `level` は残す —— 討論会の合意)。 */
  readonly reviewedLevel?: ClaimLevel;
  /** 終了にした日 (`YYYY-MM-DD`)。古い記録をまとめて消すときに数える。 */
  readonly closedAt?: string;
}

/** 整理した結果を記録にする。直せる文を添えて断る。 */
export function claimCaseFromTriage(t: ClaimTriage, receivedAt: unknown): ClaimCase {
  if (!isCalendarDate(receivedAt)) throw new Error('受け付けた日は YYYY-MM-DD 形式で入力してください');
  return {
    receivedAt,
    channel: t.channel,
    level: t.level,
    problems: [...t.problems],
    demands: [...t.demands],
    escalate: t.escalate,
    summary: t.masked,
    harshWords: t.signals.abusive + t.signals.threat,
    status: t.escalate ? 'escalated' : 'open',
    refs: [...t.refs],
  };
}

/** 記録の判定 —— 人が直していればそれ、無ければ機械の判定。読めなければ null。 */
export function effectiveClaimLevel(row: Readonly<Record<string, unknown>>): ClaimLevel | null {
  if (isClaimLevel(row.reviewedLevel)) return row.reviewedLevel;
  return isClaimLevel(row.level) ? row.level : null;
}

/** 状態を変えるときの差分。終了にした日を残し、終了から戻したら消す。 */
export function claimStatusPatch(next: ClaimStatus, today: string): Partial<ClaimCase> {
  return next === 'closed' ? { status: next, closedAt: today } : { status: next, closedAt: undefined };
}

/** 保管した番号 (文字列だけ)。 */
const refsOf = (row: Readonly<Record<string, unknown>>): string[] =>
  Array.isArray(row.refs) ? row.refs.filter((x): x is string => typeof x === 'string' && x !== '') : [];

/**
 * 同じ番号を持つ前の記録 (討論会の合意 —— お客さまに同じ説明を何度もさせない)。受け付けた日の古い順。
 * 番号が 1 つも読めなければ空 (番号の無い記録どうしを「同じ」とは言わない)。
 */
export function priorClaimCases(
  refs: readonly string[],
  rows: readonly { readonly id: string; readonly data: Readonly<Record<string, unknown>> }[],
): { readonly id: string; readonly receivedAt: string; readonly refs: readonly string[] }[] {
  const wanted = new Set(refs);
  return rows
    .map((r) => ({ id: r.id, receivedAt: isCalendarDate(r.data.receivedAt) ? r.data.receivedAt : UNREADABLE, refs: refsOf(r.data).filter((x) => wanted.has(x)) }))
    .filter((r) => r.refs.length > 0)
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
}

/** その日に受け付けた、カスハラの疑いの記録の数 (人が直した判定で数える)。 */
export function harassmentOn(day: string, rows: readonly Readonly<Record<string, unknown>>[]): number {
  return rows.filter((r) => r.receivedAt === day && effectiveClaimLevel(r) === 'harassment').length;
}

/** 古い記録をまとめて消すときに選べる日数 (終了にした日から)。 */
export const CLAIM_RETENTION_DAYS = [90, 180, 365] as const;
export type ClaimRetentionDays = (typeof CLAIM_RETENTION_DAYS)[number];

/**
 * 終了にした日から `days` 日以上たった記録の id (討論会の合意 —— 記録を持ち続けない)。
 * 終了でない記録・終了にした日の無い記録 (この欄が無かった頃に終えた物) は選ばない —— 消すのは確かに古い物だけ。
 */
export function staleClosedClaimCaseIds(
  rows: readonly { readonly id: string; readonly data: Readonly<Record<string, unknown>> }[],
  today: string,
  days: number,
): string[] {
  return rows
    .filter((r) => {
      if (r.data.status !== 'closed') return false;
      const age = isoDaysBetween(r.data.closedAt, today);
      return age !== null && age >= days;
    })
    .map((r) => r.id);
}

/** 保管した 1 件を画面に出す形で読む (読めない欄は「読めません」と述べる)。 */
export interface ClaimCaseView {
  readonly receivedAt: string;
  readonly channel: string;
  readonly level: string;
  /** 人が直した判定か (機械の判定は `machineLevel`)。 */
  readonly reviewed: boolean;
  readonly machineLevel: string;
  readonly harassment: boolean;
  readonly problems: string;
  readonly demands: string;
  readonly summary: string;
  readonly status: ClaimStatus | null;
}

const UNREADABLE = '(読めません)';

const labelsOf = <K extends string>(v: unknown, keys: readonly K[], labels: Readonly<Record<K, string>>): string => {
  if (!Array.isArray(v)) return UNREADABLE;
  const known = v.filter((x): x is K => (keys as readonly unknown[]).includes(x));
  return known.length === 0 ? '—' : known.map((k) => labels[k]).join('・');
};

export function viewClaimCase(row: Readonly<Record<string, unknown>>): ClaimCaseView {
  return {
    receivedAt: isCalendarDate(row.receivedAt) ? row.receivedAt : UNREADABLE,
    channel: isClaimChannel(row.channel) ? CLAIM_CHANNEL_LABEL[row.channel] : UNREADABLE,
    level: ((l) => (l === null ? UNREADABLE : CLAIM_LEVEL_LABEL[l]))(effectiveClaimLevel(row)),
    reviewed: isClaimLevel(row.reviewedLevel),
    machineLevel: isClaimLevel(row.level) ? CLAIM_LEVEL_LABEL[row.level] : UNREADABLE,
    harassment: effectiveClaimLevel(row) === 'harassment',
    problems: labelsOf(row.problems, CLAIM_PROBLEMS, CLAIM_PROBLEM_LABEL),
    demands: labelsOf(row.demands, CLAIM_DEMANDS, CLAIM_DEMAND_LABEL),
    summary: displayField(row.summary, 2000) || UNREADABLE,
    status: isClaimStatus(row.status) ? row.status : null,
  };
}

/** 一覧の見出しに出す数 (カスハラの疑い・対応中)。 */
export function claimCaseCounts(rows: readonly Readonly<Record<string, unknown>>[]): { harassment: number; open: number } {
  return {
    harassment: rows.filter((r) => effectiveClaimLevel(r) === 'harassment').length,
    open: rows.filter((r) => r.status !== 'closed').length,
  };
}
