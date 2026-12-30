import { buildFundPlanSnapshot, type FundPlanSnapshot } from '../../shared/fundPlanGuide';
import type { FetchContext } from './types';

/**
 * 3 年の資金計画 (2026-12-30) —— 36 か月分の現金と、消費税・法人の税金・「もし」の比べ。
 *
 * 計算は renderer の純関数 (`data/fundPlan.ts`)、計画は renderer の record store (`fund-plan`) に在る。
 * 本 fetcher が返すのは「もし」の並びと前提の文だけで、利用者の計画は持たない。
 * 資格情報も通信も使わないので `LOCAL_SERVICES` に載り、`SERVICE_DATA_ORIGIN` は 'local'。
 */
export type { FundPlanSnapshot };

export async function fetchFundPlanSnapshot(_ctx: FetchContext): Promise<FundPlanSnapshot> {
  return buildFundPlanSnapshot();
}
