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
 * 「可視化」の連携グラフのまとめ方も同じ (2026-12-30 · `linkedPeriodStore.ts`)。
 * 同じファイルの検査は同じ jsdom の localStorage を共有するので、前の `it` が打った値が次の `it` の初めの値になる。
 * 各 `it` の後でその 5 キーだけを消す。
 * ★ 鍵は**ここでは import しない** (2026-12-18): この setup は全部の検査が読むので、ここで製品のモジュールを
 * import すると、そのモジュールが**全検査の依存**になる —— 変異検査はそのファイルに当てるとき 1,491 本すべてを
 * 走らせ、sandbox の中では動かない検査 45 本で dry run が落ちた。綴りの一致は
 * `src/renderer/data/__tests__/consumptionInputs.test.ts` が実物の定数と突き合わせて見る。
 */
import { afterEach } from 'vitest';

const SETUP_CLEARED_KEYS = ['servicehub.consumptionInputs.v1', 'servicehub.dailyCheckRest.v1', 'servicehub.charts.period.v1', 'servicehub.fundCycle.mode.v1', 'servicehub.fundGoal.mix.v1', 'servicehub.fundGoal.spread.v1'] as const;

afterEach(() => {
  try {
    for (const key of SETUP_CLEARED_KEYS) globalThis.localStorage?.removeItem(key);
  } catch {
    /* 保存領域を持たない環境 */
  }
});
