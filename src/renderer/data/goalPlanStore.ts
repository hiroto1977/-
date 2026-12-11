/**
 * 粗利の目標の「開業前の見込み」を端末に残す・読む (localStorage の `servicehub.goalPlan.v1` ただ 1 キー)。
 *
 * 中身は業種 (メモ)・見込みの粗利率・見込みの単価・見込みの月の粗利だけで、名前も記録も入らない。
 * 外へは 1 バイトも送らない。バックアップには入らない (入れ直せば戻る前提の数字なので)。
 * 「すべてのデータを削除」で消える。画面の「見込みを消す」でも消える (空の見込みを書く)。
 *
 * - 書く: `localWrite` の入口を通す (容量超過・書き込み禁止を成否で返す。**投げない**)。
 * - 読む: `sanitizeGoalPlan` を通った物だけ。読めない欄は「入れていない」へ倒れる。
 *   保存領域そのものが読めないときは、その理由を返す (画面が言う)。
 */
import { sanitizeGoalPlan, type GoalPlan } from './goalPlan';
import { readLocalJson, writeLocalJson, type LocalWriteResult } from './localWrite';

export const GOAL_PLAN_KEY = 'servicehub.goalPlan.v1';

export interface LoadedGoalPlan {
  readonly plan: GoalPlan;
  /** 保存領域を読めなかった理由 (読めたときは `null`)。 */
  readonly note: string | null;
}

export function loadGoalPlan(): LoadedGoalPlan {
  // 保存値が無い (null) ときも `sanitizeGoalPlan` が空の見込みを返す。
  const r = readLocalJson(GOAL_PLAN_KEY, sanitizeGoalPlan);
  return { plan: r.value, note: r.readable ? null : r.message };
}

export function saveGoalPlan(plan: GoalPlan): LocalWriteResult {
  return writeLocalJson(GOAL_PLAN_KEY, plan);
}
