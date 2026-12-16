import { buildDailyChecksSnapshot, type DailyChecksSnapshot } from '../../shared/dailyChecksGuide';
import type { FetchContext } from './types';

/**
 * 毎日の点検 (2026-12-16) —— 項目を自分で決められる、日ごとの点検の記録。
 *
 * 読み取りは renderer の純関数 (`data/dailyChecks.ts`)、項目と記録は renderer の record store
 * (`daily-check-items` / `daily-check-logs`) に在る。本 fetcher が返すのは項目の例だけで、利用者の記録は持たない。
 * 資格情報も通信も使わないので `LOCAL_SERVICES` に載り、`SERVICE_DATA_ORIGIN` は 'local'。
 */
export type { DailyChecksSnapshot };

export async function fetchDailyChecksSnapshot(_ctx: FetchContext): Promise<DailyChecksSnapshot> {
  return buildDailyChecksSnapshot();
}
