/**
 * 役所が休みの日の名前 (2026-12-10) —— 期限のカレンダーが「この日は祝日です」と言うための暦の計算。
 *
 * AI も網も使わない純関数。表は持たず、国民の祝日に関する法律 (祝日法) の決まりから数える。
 *
 * ## 出す物
 * - 国民の祝日 (祝日法 2 条) のうち、月日か「第 n 月曜日」で決まる 13 日
 *   (元日は、下の年末年始の休みとして答える)
 * - 振替休日 (祝日法 3 条 2 項 —— 祝日が日曜日に当たるとき、その後の最も近い祝日でない日)
 * - 年末年始の休み (12 月 29 日〜1 月 3 日 —— 行政機関の休日に関する法律 1 条 1 項 3 号)
 *
 * ## 出さない物 (`null` を返す —— 「祝日ではない」とは言っていない)
 * - **春分の日・秋分の日**。日付は前の年の 2 月に官報 (暦要項) で決まるので、計算で言い切らない。
 *   その 2 日と、そこから生まれる振替休日・国民の休日 (祝日法 3 条 3 項) が来うる日
 *   (3 月 20〜22 日・9 月 21〜24 日) は、`isEquinoxWindow` が名指しする。
 *   期限のカレンダーが出す日付はこの 7 日に当たらない (`japaneseHolidays.test.ts` が全設定で確かめる)。
 * - 2021 年以前。2020 年と 2021 年は特別措置法で祝日が動いた年で、今の決まりは 2022 年から続いている。
 * - 土曜日・日曜日 (曜日は期限のカレンダーの側が見る)。
 */
import { utcMsFromParts } from '../../shared/isoDate';

/** 今の祝日の決まりがそのまま当てはまる最初の年。 */
export const HOLIDAY_RULES_SINCE = 2022;

function dayOfWeek(y: number, m: number, d: number): number {
  return new Date(utcMsFromParts(y, m, d)).getUTCDay();
}

/** その月の第 n 月曜日の日。 */
function nthMonday(y: number, m: number, n: number): number {
  const firstMonday = 1 + ((8 - dayOfWeek(y, m, 1)) % 7);
  return firstMonday + 7 * (n - 1);
}

/**
 * 月日か「第 n 月曜日」で決まる国民の祝日の名前 (春分の日・秋分の日は入らない)。
 * 元日 (1 月 1 日) もここには入れない —— 年末年始の休みの中なので、`closedDayLabel` が先に答える
 * (ここに書いても、どの入力からも届かない行になる)。
 */
function nationalHolidayName(y: number, m: number, d: number): string | null {
  switch (m) {
    case 1:
      return d === nthMonday(y, 1, 2) ? '成人の日' : null;
    case 2:
      if (d === 11) return '建国記念の日';
      return d === 23 ? '天皇誕生日' : null;
    case 4:
      return d === 29 ? '昭和の日' : null;
    case 5:
      if (d === 3) return '憲法記念日';
      if (d === 4) return 'みどりの日';
      return d === 5 ? 'こどもの日' : null;
    case 7:
      return d === nthMonday(y, 7, 3) ? '海の日' : null;
    case 8:
      return d === 11 ? '山の日' : null;
    case 9:
      return d === nthMonday(y, 9, 3) ? '敬老の日' : null;
    case 10:
      return d === nthMonday(y, 10, 2) ? 'スポーツの日' : null;
    case 11:
      if (d === 3) return '文化の日';
      return d === 23 ? '勤労感謝の日' : null;
    default:
      return null;
  }
}

/**
 * 振替休日か —— 前の日から祝日が途切れずに続いていて、その並びに日曜日が在るとき。
 * 呼び手は、この日そのものが祝日でないことを先に確かめる。
 */
function isSubstituteHoliday(y: number, m: number, d: number): boolean {
  let ms = utcMsFromParts(y, m, d);
  for (;;) {
    ms -= 86_400_000;
    const p = new Date(ms);
    if (nationalHolidayName(p.getUTCFullYear(), p.getUTCMonth() + 1, p.getUTCDate()) === null) return false;
    if (p.getUTCDay() === 0) return true;
  }
}

/**
 * 春分の日・秋分の日と、そこから生まれる振替休日・国民の休日が来うる日か。
 * この日について `closedDayLabel` が言えるのは、月日で決まる祝日 (9 月 21 日の敬老の日) だけ ——
 * `null` は「祝日ではない」を意味しない。期限を足すときは、その日付がここに当たらないことを確かめる。
 */
export function isEquinoxWindow(m: number, d: number): boolean {
  if (m === 3) return d >= 20 && d <= 22;
  return m === 9 && d >= 21 && d <= 24;
}

/**
 * 役所が休みの日なら、その名前 (文の中へそのまま入る形)。分からない・休みでないなら `null`。
 * 土曜日・日曜日は見ない。
 */
export function closedDayLabel(y: number, m: number, d: number): string | null {
  if (!Number.isInteger(y) || y < HOLIDAY_RULES_SINCE) return null;
  if ((m === 12 && d >= 29) || (m === 1 && d <= 3)) return '年末年始 (12 月 29 日〜1 月 3 日) の休み';
  const name = nationalHolidayName(y, m, d);
  if (name !== null) return `祝日「${name}」`;
  return isSubstituteHoliday(y, m, d) ? '振替休日' : null;
}
