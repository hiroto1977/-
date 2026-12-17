/**
 * テンプレートの画面の「使い道」と「使い方」(2026-12-17 · 利用者の声「使い道が分からない」)。
 *
 * 画面は「パラメータ」「エクスポート」「ベクター画像」と道具の言葉だけを並べ、作った画像を**どこで使うのか**を
 * 1 文も述べていなかった。形ごとの使い道と 3 手の使い方をここに置き、画面が読む。
 *
 * 履歴書ヘッダーは「履歴書」の画面とつながっていなかった (見本の名前が出るだけ) ので、保存した履歴書から
 * 氏名・ふりがな・連絡先を入れる口 (`resumeHeaderFields`) も置く。
 */
import { resumePaper, type ResumeForm } from './resume';

/** 使い方 (3 手)。 */
export const TEMPLATE_STEPS: readonly string[] = [
  '下の一覧から、作りたい形を選ぶ',
  '文字と色を入れる (見本がすぐ変わります)',
  '保存のボタンを押す (画像のファイルができます)',
];

/** 保存した後のこと。 */
export const TEMPLATE_AFTER_SAVE =
  '保存した画像は「ライブラリ」の画面から開けます。キャンバ (Canva) や、文書・スライドを作るアプリに貼って使います。' +
  '拡大してもぼやけない形式 (SVG) の画像です。';

/** 形ごとの使い道 (鍵はテンプレートの id)。 */
export const TEMPLATE_USES: Readonly<Record<string, string>> = {
  'presentation-cover': '発表や提案の資料の、1 枚目 (表紙) に使う画像です。',
  'business-card': '名刺の形の画像です。印刷を頼むときの下書きに使えます。',
  'social-square': 'SNS の正方形の投稿に使う画像です。',
  'social-story': 'SNS の縦長の投稿 (ストーリー) に使う画像です。',
  'flyer-a4': 'A4 の紙に刷る、チラシの画像です。',
  certificate: '修了証や表彰状として刷る画像です。',
  'invoice-header': '請求書や見積書の、いちばん上に置く帯の画像です。',
  'resume-header':
    '履歴書や職務経歴書の、いちばん上に置く帯の画像です (氏名と連絡先を大きく見せる飾り)。' +
    '様式どおりの履歴書の紙は「履歴書」の画面で作ります。',
};

/** その形の使い道。台帳に無い形は null (画面は何も足さない)。 */
export function templateUse(id: string): string | null {
  return Object.hasOwn(TEMPLATE_USES, id) ? (TEMPLATE_USES[id] ?? null) : null;
}

/** 履歴書から入れる先の形。 */
export const RESUME_HEADER_TEMPLATE_ID = 'resume-header';

/** 履歴書から入れられる 3 欄 (書いてある欄だけを持つ)。 */
export interface ResumeHeaderFields {
  readonly title?: string;
  readonly subtitle?: string;
  readonly body?: string;
}

/** 連絡先をつなぐ字。 */
const CONTACT_JOINER = ' · ';

/**
 * 履歴書の内容を、履歴書ヘッダーの 3 欄にする: タイトル ← 氏名・副題 ← ふりがな・本文 ← 現住所と電話 (書いてあればメールアドレス)。
 * 外した欄は入れない (紙と同じ読み方)。空の欄は返さない —— 呼び手は、返った欄だけを上書きする。
 */
export function resumeHeaderFields(form: ResumeForm): ResumeHeaderFields {
  const paper = resumePaper(form);
  const contact = [paper.address?.text, ...(paper.tel?.lines ?? [])].filter(
    (x): x is string => x !== undefined && x !== '',
  );
  return {
    ...(paper.name ? { title: paper.name } : {}),
    ...(paper.kana ? { subtitle: paper.kana } : {}),
    ...(contact.length > 0 ? { body: contact.join(CONTACT_JOINER) } : {}),
  };
}

/** 入れた欄の呼び名 (画面の知らせに使う)。 */
const FIELD_NAMES: readonly (readonly [keyof ResumeHeaderFields, string])[] = [
  ['title', '氏名'],
  ['subtitle', 'ふりがな'],
  ['body', '連絡先'],
];

/** 入れた結果の知らせ。1 欄も入らなければ、その理由を言う。 */
export function resumeHeaderFilledNote(name: string, fields: ResumeHeaderFields): string {
  const filled = FIELD_NAMES.filter(([key]) => fields[key] !== undefined).map(([, label]) => label);
  if (filled.length === 0) {
    return `「${name}」には、氏名・ふりがな・現住所・電話・メールアドレスのどれも書かれていないので、何も入れていません。`;
  }
  return `「${name}」の${filled.join('・')}を入れました。下の欄で直せます。`;
}
