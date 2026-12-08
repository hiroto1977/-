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

import { isCalendarDate } from '../../shared/isoDate';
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
  };
}

/** 保管した 1 件を画面に出す形で読む (読めない欄は「読めません」と述べる)。 */
export interface ClaimCaseView {
  readonly receivedAt: string;
  readonly channel: string;
  readonly level: string;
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
    level: isClaimLevel(row.level) ? CLAIM_LEVEL_LABEL[row.level] : UNREADABLE,
    harassment: row.level === 'harassment',
    problems: labelsOf(row.problems, CLAIM_PROBLEMS, CLAIM_PROBLEM_LABEL),
    demands: labelsOf(row.demands, CLAIM_DEMANDS, CLAIM_DEMAND_LABEL),
    summary: displayField(row.summary, 2000) || UNREADABLE,
    status: isClaimStatus(row.status) ? row.status : null,
  };
}

/** 一覧の見出しに出す数 (カスハラの疑い・対応中)。 */
export function claimCaseCounts(rows: readonly Readonly<Record<string, unknown>>[]): { harassment: number; open: number } {
  return {
    harassment: rows.filter((r) => r.level === 'harassment').length,
    open: rows.filter((r) => r.status !== 'closed').length,
  };
}
