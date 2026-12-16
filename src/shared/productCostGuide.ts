/**
 * 品の原価と仕入れの画面の土台 (2026-12-16)。主プロセスの fetcher と画面の両方が読むので shared に置く。
 *
 * ここに在るのは**原価に入れていない物の断りだけ**で、業種の典型的な原価率のような目安は持たない (アプリは目安を決めない)。
 * 利用者の記録 (品・仕入れ) は renderer の record store に在り、ここには持たない。
 */

/** 原価の計算に入れていない物 (画面の断りと同じ)。 */
export const PRODUCT_COST_EXCLUDED: readonly string[] = Object.freeze(['光熱費', '包材', '人件費']);

export interface ProductCostSnapshot {
  readonly excluded: readonly string[];
}

export function buildProductCostSnapshot(): ProductCostSnapshot {
  return { excluded: PRODUCT_COST_EXCLUDED };
}
