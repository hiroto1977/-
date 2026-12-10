/**
 * 期限のカレンダーの設定を端末に残す・読む (localStorage の `servicehub.deadlines.v1` ただ 1 キー)。
 *
 * 中身は「法人か個人事業か・決算月・源泉所得税の納め方・済んだと押した期限」だけで、
 * 名前も金額も入らない。外へは 1 バイトも送らない。バックアップには入らない
 * (選び直せば元に戻る設定なので)。「すべてのデータを削除」で消える。
 *
 * - 書く: `localWrite` の入口を通す (容量超過・書き込み禁止を成否で返す。**投げない**)。
 * - 読む: `sanitizeDeadlineSettings` を通った物だけ。読めない欄は「選んでいない」へ倒れる。
 *   保存領域そのものが読めないときは、その理由を返す (画面が言う)。
 */
import { EMPTY_DEADLINE_SETTINGS, sanitizeDeadlineSettings, type DeadlineSettings } from './deadlineCalendar';
import { readLocalJson, writeLocalJson, type LocalWriteResult } from './localWrite';

export const DEADLINE_SETTINGS_KEY = 'servicehub.deadlines.v1';

export interface LoadedDeadlineSettings {
  readonly settings: DeadlineSettings;
  /** 保存領域を読めなかった理由 (読めたときは `null`)。 */
  readonly note: string | null;
}

export function loadDeadlineSettings(): LoadedDeadlineSettings {
  const r = readLocalJson<DeadlineSettings>(DEADLINE_SETTINGS_KEY, (raw) => (raw === null ? EMPTY_DEADLINE_SETTINGS : sanitizeDeadlineSettings(raw)));
  return { settings: r.value, note: r.readable ? null : r.message };
}

export function saveDeadlineSettings(settings: DeadlineSettings): LocalWriteResult {
  return writeLocalJson(DEADLINE_SETTINGS_KEY, settings);
}
