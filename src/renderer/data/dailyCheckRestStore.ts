/**
 * 毎日の点検の定休日を端末に残す・読む (localStorage の `servicehub.dailyCheckRest.v1` ただ 1 キー · 2026-12-18)。
 *
 * ホームの「今やること」は、点検の項目を決めていて今日の記録がまだなら「今日の点検がまだです」を出す。
 * アプリは営業日を知らないので、2026-12-18 まで**定休日にも**出ていた。ここで休みの曜日を決めておくと、その曜日は出さない。
 *
 * 中身は曜日の番号 (0 = 日曜 … 6 = 土曜) の一覧だけで、名前も記録も入らない。外へは 1 バイトも送らない。
 * バックアップには入らない (選び直せば戻る設定なので)。「すべてのデータを削除」で消える。
 *
 * - 書く: `localWrite` の入口を通す (容量超過・書き込み禁止を成否で返す。**投げない**)。
 * - 読む: `sanitizeDailyCheckRest` を通った物だけ。保存領域そのものが読めないときは理由を返す (画面が言う)。
 */
import { readLocalJson, writeLocalJson, type LocalWriteResult } from './localWrite';

export const DAILY_CHECK_REST_KEY = 'servicehub.dailyCheckRest.v1';

export interface DailyCheckRest {
  /** 休みの曜日 (0 = 日曜 … 6 = 土曜)。小さい順・重なりなし。 */
  readonly closedWeekdays: readonly number[];
}

/** 保存値を、0〜6 の整数だけ・小さい順・重なりなしにする。何も無ければ休みなし。 */
export function sanitizeDailyCheckRest(raw: unknown): DailyCheckRest {
  const list = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>).closedWeekdays : undefined;
  if (!Array.isArray(list)) return { closedWeekdays: [] };
  const days = new Set<number>();
  for (const v of list) {
    if (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 6) days.add(v as number);
  }
  return { closedWeekdays: [...days].sort((a, b) => a - b) };
}

export interface LoadedDailyCheckRest {
  readonly rest: DailyCheckRest;
  /** 保存領域を読めなかった理由 (読めたときは `null`)。 */
  readonly note: string | null;
}

export function loadDailyCheckRest(): LoadedDailyCheckRest {
  const r = readLocalJson(DAILY_CHECK_REST_KEY, sanitizeDailyCheckRest);
  return { rest: r.value, note: r.readable ? null : r.message };
}

export function saveDailyCheckRest(rest: DailyCheckRest): LocalWriteResult {
  return writeLocalJson(DAILY_CHECK_REST_KEY, sanitizeDailyCheckRest(rest));
}

/** 曜日を休みにする / 休みから外す (押した曜日の向きを入れ替える)。 */
export function toggleClosedWeekday(rest: DailyCheckRest, weekday: number): DailyCheckRest {
  const has = rest.closedWeekdays.includes(weekday);
  return sanitizeDailyCheckRest({
    closedWeekdays: has ? rest.closedWeekdays.filter((d) => d !== weekday) : [...rest.closedWeekdays, weekday],
  });
}
