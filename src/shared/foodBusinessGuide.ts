/**
 * 食品の製造販売・飲食店の画面の土台 (2026-12-13)。主プロセスの fetcher と画面の両方が読むので shared に置く。
 *
 * ここに在るのは**入力の候補と例文だけ**で、法令の数値や判断は持たない。営業許可が要ること・HACCP に沿った
 * 衛生管理が義務であることは、確証済みの事実 (`complianceKnowledge.ts` の `legal-food-sanitation`) を画面が引く。
 * 利用者の記録 (レシピ・衛生管理・許可) は renderer の record store に在り、ここには持たない。
 */

/** 名前の候補 (入力欄の候補として出すだけ —— どれが要るかは業態と自治体で変わる)。 */
export const FOOD_PERMIT_SUGGESTIONS: readonly string[] = Object.freeze([
  '飲食店営業許可',
  '菓子製造業許可',
  'そうざい製造業許可',
  '営業届出',
  '食品衛生責任者',
]);

// ── 定款の事業目的の例 ────────────────────────────────────────

/** 業態ごとの事業目的の書き方の例 (利用者が持ち込んだ例文。採否と最終の文言は専門家へ確かめる)。 */
export const FOOD_PURPOSE_EXAMPLES: readonly { readonly title: string; readonly lines: readonly string[] }[] = Object.freeze([
  {
    title: '製造販売と飲食店の両方 (持ち帰りも店内飲食もする)',
    lines: [
      '弁当、惣菜、パン、菓子類その他食料品の製造、加工及び販売',
      '飲食店及び喫茶店の経営',
      '食料品及び飲料品の小売業並びに通信販売業',
      '自動販売機による食料品及び飲料品の販売',
    ],
  },
  {
    title: '弁当屋・惣菜店が中心',
    lines: ['弁当、惣菜及び調理食品の製造、加工及び販売', 'デリバリー及びケータリング業務'],
  },
  {
    title: 'ケーキ屋・パン屋が中心',
    lines: ['洋菓子、和菓子、パン類の製造、加工及び販売', 'カフェ及び喫茶店の経営'],
  },
]);

export interface FoodSnapshot {
  readonly permitSuggestions: readonly string[];
  readonly purposeExamples: readonly { readonly title: string; readonly lines: readonly string[] }[];
}

export function buildFoodSnapshot(): FoodSnapshot {
  return { permitSuggestions: FOOD_PERMIT_SUGGESTIONS, purposeExamples: FOOD_PURPOSE_EXAMPLES };
}
