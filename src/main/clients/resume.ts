import { buildResumeSnapshot, type ResumeSnapshot } from '../../shared/resumeGuide';
import type { FetchContext } from './types';

/**
 * 履歴書 (2026-12-17) —— 自分の履歴書を書いて、紙に刷る。
 *
 * 読み取りは renderer の純関数 (`data/resume.ts`)、履歴書は renderer の record store (`resumes`) に在る。
 * 本 fetcher が返すのは様式についての断り書きと写真の大きさだけで、利用者の履歴書は持たない。
 * 資格情報も通信も使わないので `LOCAL_SERVICES` に載り、`SERVICE_DATA_ORIGIN` は 'local'。
 */
export type { ResumeSnapshot };

export async function fetchResumeSnapshot(_ctx: FetchContext): Promise<ResumeSnapshot> {
  return buildResumeSnapshot();
}
