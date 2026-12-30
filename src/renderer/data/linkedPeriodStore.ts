/**
 * 「可視化」の連携グラフで選んだ時点のまとめ方 (月・四半期・年) を端末に残す・読む
 * (localStorage の `servicehub.charts.period.v1` ただ 1 キー · 2026-12-30)。
 *
 * 2026-12-30 まで、まとめ方は画面の状態だけに在り、画面を開き直すたびに「月ごと」へ戻っていた。
 * 四半期や年で見る人は、開くたびに選び直していた。
 *
 * 中身は `month` / `quarter` / `year` の 1 語だけで、名前も金額も入らない。外へは 1 バイトも送らない。
 * バックアップには入らない (選び直せば戻る設定なので)。「すべてのデータを削除」で消える。
 *
 * - 書く: `localWrite` の入口を通す (容量超過・書き込み禁止を成否で返す。**投げない**)。
 * - 読む: `sanitizeLinkedPeriod` を通った物だけ。保存領域そのものが読めないときは理由を返す (画面が言う)。
 */
import { readLocalString, writeLocalString, type LocalWriteResult } from './localWrite';
import { LINKED_PERIODS, type LinkedPeriod } from './linkedSources';

export const LINKED_PERIOD_KEY = 'servicehub.charts.period.v1';

/** 何も選んでいないとき・保存値が読めないときのまとめ方。 */
export const DEFAULT_LINKED_PERIOD: LinkedPeriod = 'month';

/** 保存値・選択欄の値をまとめ方に戻す。知らない値は月ごと —— 画面から選び直せる。 */
export function sanitizeLinkedPeriod(raw: unknown): LinkedPeriod {
  return LINKED_PERIODS.find((p) => p === raw) ?? DEFAULT_LINKED_PERIOD;
}

export interface LoadedLinkedPeriod {
  readonly period: LinkedPeriod;
  /** 保存領域を読めなかった理由 (読めたときは `null`)。 */
  readonly note: string | null;
}

export function loadLinkedPeriod(): LoadedLinkedPeriod {
  const r = readLocalString(LINKED_PERIOD_KEY);
  return { period: sanitizeLinkedPeriod(r.value), note: r.readable ? null : r.message };
}

export function saveLinkedPeriod(period: LinkedPeriod): LocalWriteResult {
  return writeLocalString(LINKED_PERIOD_KEY, sanitizeLinkedPeriod(period));
}
