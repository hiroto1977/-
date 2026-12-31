/**
 * 資金計画の「計画と実績の輪」で選んだ呼び方 (PDCA / OODA) を端末に残す・読む
 * (localStorage の `servicehub.fundCycle.mode.v1` ただ 1 キー · 2026-12-31)。
 *
 * 2026-12-31 まで、呼び方は面の状態だけに在り、画面を開き直すたびに PDCA へ戻っていた。
 * OODA で見る人は、開くたびに選び直していた。
 *
 * 中身は `pdca` / `ooda` の 1 語だけで、名前も金額も入らない。外へは 1 バイトも送らない。
 * バックアップには入らない (選び直せば戻る設定なので)。「すべてのデータを削除」で消える。
 *
 * - 書く: `localWrite` の入口を通す (容量超過・書き込み禁止を成否で返す。**投げない**)。
 * - 読む: `sanitizeCycleMode` を通った物だけ。保存領域そのものが読めないときは理由を返す (面が言う)。
 */
import { readLocalString, writeLocalString, type LocalWriteResult } from './localWrite';
import { CYCLE_MODES, type CycleMode } from './fundCycle';

export const CYCLE_MODE_KEY = 'servicehub.fundCycle.mode.v1';

/** 選べる呼び方 (並びは面のボタンの順)。 */
export const CYCLE_MODE_KEYS = Object.keys(CYCLE_MODES) as readonly CycleMode[];

/** 何も選んでいないとき・保存値が読めないときの呼び方。 */
export const DEFAULT_CYCLE_MODE: CycleMode = 'pdca';

/** 保存値を呼び方に戻す。知らない値は PDCA —— 面から選び直せる。 */
export function sanitizeCycleMode(raw: unknown): CycleMode {
  return CYCLE_MODE_KEYS.find((k) => k === raw) ?? DEFAULT_CYCLE_MODE;
}

export interface LoadedCycleMode {
  readonly mode: CycleMode;
  /** 保存領域を読めなかった理由 (読めたときは `null`)。 */
  readonly note: string | null;
}

export function loadCycleMode(): LoadedCycleMode {
  const r = readLocalString(CYCLE_MODE_KEY);
  return { mode: sanitizeCycleMode(r.value), note: r.readable ? null : r.message };
}

export function saveCycleMode(mode: CycleMode): LocalWriteResult {
  return writeLocalString(CYCLE_MODE_KEY, sanitizeCycleMode(mode));
}
