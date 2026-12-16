/**
 * 部品を組む呼び出しを束縛を直に呼ぶ形にする仕組み (2026-12-16)。
 *
 * 軽量版が上限 4,000,000 B まで残り約 59 KB になったので束の中身を測ると、部品を組む呼び出し 8,257 か所が
 * 名前空間のメンバを引く形で、1 か所あたり 8〜9 バイト余計だった。束ねるときだけ `react/jsx-runtime` を
 * `src/renderer/jsxRuntimeDirect.ts` へ向けると、軽量版が約 70 KB 小さくなる (3,889,166 → 3,818,582 B · 束の JS)。
 *
 * 向け直しが外れても画面は同じに動く —— 大きさが戻ったことに誰も気付かない。だから 3 つを留める:
 * ① 出し直すファイルは本物と同じ物を、同じ名前で、漏れなく出す ② 束を畳み込む所の門が、戻った形を数えて落とす
 * ③ 向け直しがビルドの設定に在り、畳み込みが門を通る。
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import * as real from 'react/jsx-runtime';
import * as direct from '../../renderer/jsxRuntimeDirect';
import { readOriginalSource } from './originalSource';
import { stripComments } from './stripNonCode';

const req = createRequire(import.meta.url);
const { indirectJsxCalls, assertDirectJsx, MAX_INDIRECT_JSX_CALLS } = req('../../../scripts/inline-html.cjs') as {
  indirectJsxCalls: (js: string) => number;
  assertDirectJsx: (js: string) => void;
  MAX_INDIRECT_JSX_CALLS: number;
};

describe('出し直すファイルは本物と同じ物を出す', () => {
  it('★ 名前は本物と両方向に一致する (本物に口が増えたら、ここも増やす)', () => {
    const names = (m: object) => Object.keys(m).filter((k) => k !== 'default').sort();
    expect(names(direct)).toEqual(names(real));
    expect(names(direct)).toEqual(['Fragment', 'jsx', 'jsxs']);
  });

  it('★ どの口も本物と同じ物 (包まない)', () => {
    expect(direct.jsx).toBe(real.jsx);
    expect(direct.jsxs).toBe(real.jsxs);
    expect(direct.Fragment).toBe(real.Fragment);
  });
});

describe('束を畳み込む所の門', () => {
  const INDIRECT = '(0,Y.jsx)(a,{});(0,Y.jsxs)(b,{children:[]});(0,$a.jsx)(c,{});';
  const DIRECT = 'e(a,{});t(b,{children:[]});(0,K.useState)(1);x.jsx(a,{});';

  it('名前空間のメンバを引く形だけを数える (束縛を直に呼ぶ形・別の関数は数えない)', () => {
    expect(indirectJsxCalls(INDIRECT)).toBe(3);
    expect(indirectJsxCalls(DIRECT)).toBe(0);
    expect(indirectJsxCalls('')).toBe(0);
  });

  it('★ 天井ちょうどは通し、+1 は理由と直す所を言って落とす', () => {
    const one = '(0,Y.jsx)(a,{});';
    expect(() => assertDirectJsx(one.repeat(MAX_INDIRECT_JSX_CALLS))).not.toThrow();
    expect(() => assertDirectJsx(one.repeat(MAX_INDIRECT_JSX_CALLS + 1))).toThrow(
      new RegExp(`${MAX_INDIRECT_JSX_CALLS + 1} か所残っています[\\s\\S]*directJsxRuntime`),
    );
    expect(() => assertDirectJsx(DIRECT)).not.toThrow();
  });

  it('天井は、向け直しが外れたときの数 (数千) より十分小さい', () => {
    expect(MAX_INDIRECT_JSX_CALLS).toBeGreaterThan(0);
    expect(MAX_INDIRECT_JSX_CALLS).toBeLessThan(1000);
  });
});

describe('配線', () => {
  const config = stripComments(readOriginalSource('vite.config.ts'));
  const inline = stripComments(readOriginalSource('scripts/inline-html.cjs'));

  it('★ ビルドの設定が向け直しを持ち、束ねるときだけ・綴りがちょうど react/jsx-runtime の取り込みだけを向ける', () => {
    expect(config).toMatch(/plugins:\s*\[[\s\S]*?directJsxRuntime\(\)/);
    const body = config.slice(config.indexOf('function directJsxRuntime'), config.indexOf('function devCspOrigins'));
    expect(body).toContain("apply: 'build'");
    expect(body).toContain("source !== 'react/jsx-runtime'");
    expect(body).toContain("'src/renderer/jsxRuntimeDirect.ts'");
    // 出し直すファイル自身からの取り込みは本物へ通す (向け直すと自分を読み続ける)。
    expect(body).toMatch(/=== direct\) return null/);
  });

  it('★ 畳み込みは、読んだ JS を門に通してから畳む', () => {
    const main = inline.slice(inline.indexOf('function main()'));
    expect(main).toMatch(/if \(rel\.endsWith\('\.js'\)\) assertDirectJsx\(text\)/);
  });

  it('対照: 針は注記の中の言及では満たされない', () => {
    expect(stripComments("// plugins: [ directJsxRuntime() ]\nconst x = 1;")).not.toMatch(/directJsxRuntime\(\)/);
  });
});
