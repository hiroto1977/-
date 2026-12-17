/**
 * 履歴書の画面の土台 (2026-12-17)。主プロセスの fetcher と画面の両方が読むので shared に置く。
 *
 * ここに在るのは**様式についての断り書きと、写真をはる位置の大きさだけ**で、利用者の履歴書は持たない
 * (履歴書は renderer の record store に在る)。初めに並ぶ欄は厚生労働省の履歴書様式例 (2021 年 4 月) に合わせている
 * (利用者は欄を外せて、足せる)。
 */

/** 写真をはる位置の大きさ (mm)。様式例の「縦 36〜40mm・横 24〜30mm」。 */
export const RESUME_PHOTO_MM = Object.freeze({ heightMin: 36, heightMax: 40, widthMin: 24, widthMax: 30 });

/** 写真をはる位置に刷る字 (枠が狭いので 1 行ずつ)。 */
export const RESUME_PHOTO_LINES: readonly string[] = Object.freeze([
  `縦 ${RESUME_PHOTO_MM.heightMin}〜${RESUME_PHOTO_MM.heightMax}mm`,
  `横 ${RESUME_PHOTO_MM.widthMin}〜${RESUME_PHOTO_MM.widthMax}mm`,
]);

/** 紙の下に刷る、性別の欄の断り書き。 */
export const RESUME_GENDER_NOTE = '※ 性別の欄の記載は任意です。書かないままにすることもできます。';

/** 画面に出す断り書き。 */
export const RESUME_FORM_NOTES: readonly string[] = Object.freeze([
  '欄は、厚生労働省の履歴書様式例 (2021 年 4 月) に合わせています。様式例は参考で、応募先が別の様式を決めているときは、そちらを使ってください。',
  'どの欄も外せます (「入れる欄を選ぶ」の印を外す)。初めに並んでいない欄は、名前を付けて足せます (「＋ 欄を足す」)。',
  '性別は任意の欄です。書かないままにも、欄ごと外すこともできます。',
  '通勤時間・扶養家族の数・配偶者・配偶者の扶養義務の欄は、様式例に無いので初めは置いていません。',
  'メールアドレスは様式例に無い欄です。書いたときだけ、電話の下に刷ります。',
  '写真は紙に刷りません。刷った紙の「写真をはる位置」に、自分ではってください。',
]);

export interface ResumeSnapshot {
  readonly notes: readonly string[];
  readonly photo: typeof RESUME_PHOTO_MM;
}

export function buildResumeSnapshot(): ResumeSnapshot {
  return { notes: RESUME_FORM_NOTES, photo: RESUME_PHOTO_MM };
}
