/**
 * 毎日の点検の画面の土台 (2026-12-16)。主プロセスの fetcher と画面の両方が読むので shared に置く。
 *
 * ここに在るのは**項目の例だけ**で、どの事業に何の点検が要るかは決めない。業界や法令で決まった点検が在る事業は、
 * その決まりの項目を利用者が自分で入れる。利用者の項目と記録は renderer の record store に在り、ここには持たない。
 */

/** 項目の例 (押すと項目に足せる)。場面ごとに少しずつ —— 一覧を決め打ちにしない。 */
export const DAILY_CHECK_EXAMPLES: readonly { readonly title: string; readonly items: readonly string[] }[] = Object.freeze([
  { title: '開ける前', items: ['釣り銭を確かめた', '入口と店内を掃除した', '機器の電源を入れて動きを確かめた'] },
  { title: '閉めた後', items: ['火の元を確かめた', '戸締まりをした', '売上と釣り銭を数えた'] },
  { title: '作業の前後', items: ['道具・機械に異常が無いか確かめた', '通路に物が無いか確かめた', '道具を数えて片付けた'] },
]);

export interface DailyChecksSnapshot {
  readonly examples: readonly { readonly title: string; readonly items: readonly string[] }[];
}

export function buildDailyChecksSnapshot(): DailyChecksSnapshot {
  return { examples: DAILY_CHECK_EXAMPLES };
}
