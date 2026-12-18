/**
 * jsdom の検査は、村リビルドの P1 までに書かれた「旧画面 (サイドバー + 各画面)」を前提にしている。
 * 既定の殻は旧画面へ戻した (2026-11-07) ので、`?ui=legacy` は付けても付けなくても同じ旧画面になる
 * (明示しておくと、既定をまた替えたときに旧画面前提の検査が黙って村になるのを防ぐ。
 * 村の殻の検査は、自分で `history.replaceState` して `?ui=village` にする)。node 環境では何もしない。
 */
if (typeof window !== 'undefined' && typeof window.history !== 'undefined') {
  try {
    window.history.replaceState(null, '', '/?ui=legacy');
  } catch {
    /* location を持たない環境 */
  }
}

/*
 * 経営サマリーの消費税の概算と税務ページ ⑩ は、欄の入力をこの端末に残す (2026-12-18 · `consumptionInputs.ts`)。
 * 毎日の点検の定休日も同じ (`dailyCheckRestStore.ts`)。
 * 同じファイルの検査は同じ jsdom の localStorage を共有するので、前の `it` が打った値が次の `it` の初めの値になる。
 * 各 `it` の後でその 2 キーだけを消す (鍵は書き写さず、実物の定数を読む)。保存そのものの検査は 1 つの `it` の中で
 * 描き直して確かめる。
 */
import { afterEach } from 'vitest';
import { CONSUMPTION_INPUTS_KEY } from '../renderer/data/consumptionInputs';
import { DAILY_CHECK_REST_KEY } from '../renderer/data/dailyCheckRestStore';

afterEach(() => {
  try {
    globalThis.localStorage?.removeItem(CONSUMPTION_INPUTS_KEY);
    globalThis.localStorage?.removeItem(DAILY_CHECK_REST_KEY);
  } catch {
    /* 保存領域を持たない環境 */
  }
});
