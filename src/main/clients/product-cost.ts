import { buildProductCostSnapshot, type ProductCostSnapshot } from '../../shared/productCostGuide';
import type { FetchContext } from './types';

/**
 * 品の原価と仕入れ (2026-12-16) —— 業種に依らない言葉で、品の原価・原価率・粗利と仕入れの記録を出す。
 *
 * 計算は renderer の純関数 (`data/foodBusiness.ts`)、記録は renderer の record store
 * (`food-recipes` / `food-purchases` —— 食品の画面と同じ記録) に在る。本 fetcher が返すのは原価に入れていない物の
 * 断りだけで、利用者の記録は持たない。資格情報も通信も使わないので `LOCAL_SERVICES` に載り、`SERVICE_DATA_ORIGIN` は 'local'。
 */
export type { ProductCostSnapshot };

export async function fetchProductCostSnapshot(_ctx: FetchContext): Promise<ProductCostSnapshot> {
  return buildProductCostSnapshot();
}
