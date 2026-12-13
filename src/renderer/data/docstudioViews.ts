/**
 * 書類スタジオの面 (2026-12-13 · 利用者の依頼「マージして進めて」)。スマホの幅で約 8.1 枚あった。
 * 左の列 (選ぶ・入力・確認と手順) だけを 3 つの面に分け、**書面 (紙) は面の外でいつも見える** ——
 * 入力しながら紙を見る使い方と、印刷 (左の列は印刷では元から隠す) を変えないため。
 *
 * ★ `screenViews.ts` と別のモジュールに置く —— 書類スタジオは社外向けのポータル (パートナー) にも載り、
 * `screenViews.ts` は社内の画面の検索語 (設定の「すべてのデータを削除」ほか) を持つ。同じファイルに置くと、
 * それがポータルの単一 HTML へ入る (`portalBundleClosure.test.ts` が捕まえた)。台帳への登録は `screenViews.ts` がする。
 */
export type DocstudioViewKey = 'pick' | 'input' | 'check';

export const DOCSTUDIO_VIEWS: readonly { readonly key: DocstudioViewKey; readonly label: string; readonly keywords: readonly string[] }[] =
  Object.freeze([
    { key: 'pick', label: '書類を選ぶ', keywords: ['書式', '検索', '法的な位置づけ', '会社形態', '最近使った書類'] },
    { key: 'input', label: '入力', keywords: ['取り込み', '入力欄', '株主', '入出金'] },
    { key: 'check', label: '交付前の確認・手順', keywords: ['交付前チェック', '検算', '手順', '事業仕分け'] },
  ]);
