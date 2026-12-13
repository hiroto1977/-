import { buildFoodSnapshot, type FoodSnapshot } from '../../shared/foodBusinessGuide';
import type { FetchContext } from './types';

/**
 * 食品の製造販売・飲食店 (2026-12-13) —— レシピ原価・衛生管理の記録・許可と届出の期限・定款の事業目的の例。
 *
 * 計算は renderer の純関数 (`data/foodBusiness.ts`)、記録は renderer の record store
 * (`food-recipes` / `food-hygiene-logs` / `food-permits`) に在る。本 fetcher が返すのは
 * 許可の名前の候補と事業目的の例文だけで、利用者の記録は持たない。
 * 資格情報も通信も使わないので `LOCAL_SERVICES` に載り、`SERVICE_DATA_ORIGIN` は 'local'。
 */
export type { FoodSnapshot };

export async function fetchFoodSnapshot(_ctx: FetchContext): Promise<FoodSnapshot> {
  return buildFoodSnapshot();
}
