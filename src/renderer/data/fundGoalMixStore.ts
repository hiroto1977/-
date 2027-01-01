/**
 * 資金計画の逆算の「混ぜる道」で決めた割合の決め方を端末に残す・読む
 * (localStorage の `servicehub.fundGoal.mix.v1` ただ 1 キー · 2026-12-31)。
 *
 * 2026-12-31 まで、決め方は面の状態だけに在り、画面を開き直すたびに「売上と費用を同じ割合で動かす」へ戻っていた。
 * 割合を決めて逆算を見る人は、開くたびに選び直し (打ち直し) ていた。
 *
 * 中身は、選択欄の値 1 つだけ (`10` / `up20` / `cut:12.5` の形)。名前も金額も入らない。外へは 1 バイトも送らない。
 * バックアップには入らない (選び直せば戻る設定なので)。「すべてのデータを削除」で消える。
 *
 * - 書く: `localWrite` の入口を通す (容量超過・書き込み禁止を成否で返す。**投げない**)。
 * - 読む: `sanitizeGoalMix` を通った物だけ。保存領域そのものが読めないときは理由を返す (面が言う)。
 * - 自分で打った割合は、決まった数 (読めて範囲の中・小数 2 桁まで) だけを、数の綴りで残す。
 *   打ちかけ (空欄・読めない字・範囲の外) は、側だけを残す (開き直すと、打つ欄が空で出る)。
 *
 * 年ごとの動かし方 (「だんだん大きく」ほか) も、同じ口で残す (`servicehub.fundGoal.spread.v1` · 値は `even` / `ramp` / `later` の 1 語か、自分で決めた強さの `own:0-2-4` の形だけ · 2026-12-31)。
 */
import { readLocalString, writeLocalString, type LocalWriteResult } from './localWrite';
import { mixTypedValue, mixUpValue, sanitizeGoalSpread, sanitizeMixCut, sanitizeMixUp, typedMix } from './fundGoal';

export const GOAL_MIX_KEY = 'servicehub.fundGoal.mix.v1';

/** 何も決めていないとき・保存値が読めないときの決め方 (売上と費用を同じ割合で動かす)。 */
export const DEFAULT_GOAL_MIX = '';

/** 保存値を、選択欄の値に戻す。知らない値は「同じ割合」—— 面から選び直せる。 */
export function sanitizeGoalMix(raw: unknown): string {
  const typed = typedMix(raw);
  if (typed !== null) return mixTypedValue(typed.side, typed.pct === null ? '' : String(typed.pct));
  const cut = sanitizeMixCut(raw);
  if (cut !== null) return String(cut);
  const up = sanitizeMixUp(raw);
  return up === null ? DEFAULT_GOAL_MIX : mixUpValue(up);
}

export interface LoadedGoalMix {
  readonly mix: string;
  /** 保存領域を読めなかった理由 (読めたときは `null`)。 */
  readonly note: string | null;
}

export function loadGoalMix(): LoadedGoalMix {
  const r = readLocalString(GOAL_MIX_KEY);
  return { mix: sanitizeGoalMix(r.value), note: r.readable ? null : r.message };
}

export function saveGoalMix(mix: string): LocalWriteResult {
  return writeLocalString(GOAL_MIX_KEY, sanitizeGoalMix(mix));
}

export const GOAL_SPREAD_KEY = 'servicehub.fundGoal.spread.v1';

export interface LoadedGoalSpread {
  readonly spread: string;
  /** 保存領域を読めなかった理由 (読めたときは `null`)。 */
  readonly note: string | null;
}

export function loadGoalSpread(): LoadedGoalSpread {
  const r = readLocalString(GOAL_SPREAD_KEY);
  return { spread: sanitizeGoalSpread(r.value), note: r.readable ? null : r.message };
}

export function saveGoalSpread(spread: string): LocalWriteResult {
  return writeLocalString(GOAL_SPREAD_KEY, sanitizeGoalSpread(spread));
}
