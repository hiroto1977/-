/**
 * 部品を組む 3 つの口 (`jsx` / `jsxs` / `Fragment`) を、名前つきの束縛として出し直す (2026-12-16)。
 *
 * `react/jsx-runtime` は CommonJS の配布物なので、束ねた後の呼び出しは名前空間のメンバを引く形
 * (名前空間の物からメンバを引いて、その場で呼ぶ) になる。この形は 1 か所あたり 8〜9 バイト余計で、
 * 軽量版の束には 8,257 か所在った (実測 · 2026-12-16)。ここで 1 度だけ引いて束縛に置くと、画面のコードからの呼び出しは
 * 束縛を直に呼ぶ形になる (呼ぶ関数は同じ物で、`this` はどちらの形でも渡らない)。
 *
 * このファイルを読むのは束ねるとき (`vite.config.ts` の `directJsxRuntime`) だけで、検査 (vitest) と開発サーバは
 * 本物の `react/jsx-runtime` をそのまま読む。
 */
import * as runtime from 'react/jsx-runtime';

export const jsx = runtime.jsx;
export const jsxs = runtime.jsxs;
export const Fragment = runtime.Fragment;
