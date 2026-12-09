import { buildClaimSnapshot, type ClaimSnapshot } from '../../shared/claimShield';
import type { FetchContext } from './types';

/**
 * クレーム一次対応 (2026-12-08) —— 届いたクレームの文から、強い言葉を伏せて事実を取り出し、
 * カスハラの疑いを判定し、一次回答の下書きと引き継ぎの文を作る。
 *
 * 判定と下書きは `src/shared/claimShield.ts` の純関数で、貼り付けた文は画面の中にだけ在る
 * (送信しない)。記録は renderer の record store (`claim-cases`) に在る。
 *
 * 本 fetcher が返すのは窓口と判定の段の一覧だけで、人の文は持たない。
 * 資格情報も通信も使わないので `LOCAL_SERVICES` に載り、`SERVICE_DATA_ORIGIN` は 'local'。
 */
export type { ClaimSnapshot };

export async function fetchClaimsSnapshot(_ctx: FetchContext): Promise<ClaimSnapshot> {
  return buildClaimSnapshot();
}
