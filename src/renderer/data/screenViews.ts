/**
 * 画面の中の「面」(上のボタンで切り替える表示) の台帳 (2026-12-08)。
 *
 * コンシェルジュが「カカオはどこ？」に答えるには、サイドバーの画面の名前だけでは足りない ——
 * カカオ・クラフトチョコは「水耕栽培・養蜂・養殖」の画面の中の 4 つ目の面で、サイドバーには出ない。
 * 面の名前と、利用者がその面を探すときに使いそうな語をここに 1 か所で持ち、画面 (ボタンの文字) と
 * コンシェルジュ (`appKnowledge.ts`) の両方がこれを読む —— 書き写すと片方だけが古びる。
 */

import type { ServiceId } from '../../shared/serviceId';

/** 画面の中の面 1 つ。 */
export interface ScreenView {
  /** 面の鍵 (画面の state と移動の指示 `NavigationIntent.view` が使う)。 */
  readonly key: string;
  /** ボタンに出る名前。 */
  readonly label: string;
  /** 利用者がこの面を探すときに使いそうな語 (名前に無い物)。 */
  readonly keywords: readonly string[];
}

/** 水耕栽培・養蜂・養殖の画面の 4 つの面 (カカオ・クラフトチョコは 2026-12-08)。 */
export const FARM_VIEWS: readonly ScreenView[] = Object.freeze([
  { key: 'hydroponics', label: '水耕栽培', keywords: ['水耕', '養液', '電気伝導度', 'レタス', '葉物', '野菜'] },
  { key: 'beekeeping', label: '養蜂', keywords: ['はちみつ', '蜂蜜', 'ミツバチ', '蜜蜂', '巣箱'] },
  { key: 'aquaculture', label: '養殖 (海水魚・淡水魚)', keywords: ['養殖', '海水魚', '淡水魚', '魚', 'えび', '水槽'] },
  {
    key: 'chocolate',
    label: 'カカオ・クラフトチョコ',
    keywords: ['カカオ', 'チョコ', 'ボンボン', 'バニラ', 'ハリナシバチ', '海塩', 'エディブルフラワー', '食べられる花', 'いちご', '苺'],
  },
]);

/** 面を持つ画面の台帳。面を足した画面はここへ載せる。 */
export const SCREEN_VIEWS: Readonly<Partial<Record<ServiceId, readonly ScreenView[]>>> = Object.freeze({
  hydroponics: FARM_VIEWS,
});

/**
 * 画面の中に在る物の名前 (面のように切り替えはしない —— 節・欄の名前)。利用者が画面の名前ではなく
 * 中身の名前で探すとき (「バックアップはどこ？」) に使う。**どの語も、その画面のファイルに実際に在る**
 * ことを `screenViews.test.ts` が見る (無い物を在ると案内しない)。
 */
export const SCREEN_KEYWORDS: Readonly<Partial<Record<ServiceId, readonly string[]>>> = Object.freeze({
  tax: ['手取り', '所得税', '住民税', '消費税', 'ふるさと納税', '社会保険料', 'iDeCo', 'インボイス', '年末調整'],
  claims: ['クレーム', 'カスハラ', 'カスタマーハラスメント', '苦情', '暴言', '一次回答', '引き継ぎ'],
  settings: ['バックアップ', '復元', '復旧', '保管庫', 'パスワード', '配色', 'ダーク', '数値パラメータ', 'すべてのデータを削除', 'プロキシ', '招待コード'],
});
