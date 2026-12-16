/**
 * 自分の事業の道具箱の選択を端末に残す・読む (localStorage の `servicehub.businessKit.v1` ただ 1 キー)。
 *
 * 中身は「選んだ事業の型・条件」と「足した・外した道具の鍵」だけで、名前も金額も入らない。
 * 外へは 1 バイトも送らない。バックアップには入らない (選び直せば元に戻る設定なので)。
 * 「すべてのデータを削除」で消える。
 *
 * - 書く: `localWrite` の入口を通す (容量超過・書き込み禁止を成否で返す。**投げない**)。
 * - 読む: `sanitizeKitSettings` を通った物だけ。読めない欄は「選んでいない」へ倒れる。
 *   保存領域そのものが読めないときは、その理由を返す (画面が言う)。
 */
import { sanitizeKitSettings, type KitSettings } from './businessKit';
import { readLocalJson, writeLocalJson, type LocalWriteResult } from './localWrite';

export const BUSINESS_KIT_KEY = 'servicehub.businessKit.v1';

export interface LoadedKitSettings {
  readonly settings: KitSettings;
  /** 保存領域を読めなかった理由 (読めたときは `null`)。 */
  readonly note: string | null;
}

export function loadKitSettings(): LoadedKitSettings {
  // 保存値が無い (null) ときも `sanitizeKitSettings` が「選んでいない」を返す。
  const r = readLocalJson(BUSINESS_KIT_KEY, sanitizeKitSettings);
  return { settings: r.value, note: r.readable ? null : r.message };
}

export function saveKitSettings(settings: KitSettings): LocalWriteResult {
  return writeLocalJson(BUSINESS_KIT_KEY, settings);
}
