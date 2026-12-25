import { createRequire } from 'node:module';
import path from 'node:path';
import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';
import { readOriginalSource } from './originalSource';
import { stripComments } from './stripNonCode';

/*
 * **束ねた後に、同じ見た目の指定を 1 つへまとめる** (`scripts/lib/hoist-styles.cjs` · 2026-12-25)。
 * 軽量版は 4.2 MB の上限まで 8 KB だった。値がすべて決まっている `style` だけをまとめ、描くたびに変わる物・
 * 文字列の中の似た字・`style` でない物には触れないことを見る。
 */
const ROOT = path.resolve(__dirname, '../../..');
const { hoistStyles } = createRequire(import.meta.url)(path.join(ROOT, 'scripts/lib/hoist-styles.cjs')) as {
  hoistStyles: (code: string, parse: (code: string) => unknown) => { code: string; styles: number; uses: number };
};
const hoist = (code: string) => hoistStyles(code, (c) => parseAst(c));
/** まとめたコードを走らせて、`out` に入れた物を返す。 */
const run = (code: string): unknown => new Function(`${code};return out;`)();
const LONG = '{fontSize:11,color:`var(--text-mute)`,display:`flex`,flexDirection:`column`}';

describe('同じ style を 1 つへまとめる', () => {
  it('★ 値がすべて決まっている style を 1 つの定数へ向け、走らせた結果は変わらない', () => {
    const code = `const f=(t,p)=>[t,p];const out=[f("a",{style:${LONG},id:1}),f("b",{style:${LONG}}),f("c",{"style":${LONG}}),f("d",{style:{zIndex:-1,flex:!0,color:"red"}})]`;
    const done = hoist(code);
    expect([done.styles, done.uses]).toEqual([1, 3]);
    expect(done.code.startsWith(`const $style=[${LONG}];`)).toBe(true);
    expect(done.code.split('$style[0]')).toHaveLength(4);
    expect(done.code.length).toBeLessThan(code.length);
    expect(run(done.code)).toEqual(run(code));
    // 同じ物を指す (React は同じ物なら比べない)
    const out = run(done.code) as readonly (readonly [string, { readonly style: object }])[];
    expect(out[0]?.[1].style).toBe(out[1]?.[1].style);
  });

  it('★ 描くたびに変わりうる物には触れない: 変数・計算・展開・差し込みのある字・計算した鍵・関数', () => {
    for (const inner of ['{fontSize:11,color:c,display:`flex`,alignItems:`center`}', '{fontSize:11+n,display:`flex`,alignItems:`center`}', '{...base,fontSize:11,display:`flex`,alignItems:`center`}', '{fontSize:11,width:`${n}px`,display:`flex`,alignItems:`center`}', '{[k]:11,display:`flex`,alignItems:`center`,color:`red`}', '{display:`flex`,alignItems:`center`,color(){return 1}}', '{display:`flex`,alignItems:`center`,color:on?`red`:`blue`}']) {
      const code = `const c="red",n=1,k="a",on=true,base={};const out=[{style:${inner}},{style:${inner}}]`;
      expect(hoist(code), inner).toEqual({ code, styles: 0, uses: 0 });
    }
    // 標本: 同じ形で、値が決まっていればまとめる
    const fixed = '{fontSize:11,width:`3px`,display:`flex`,alignItems:`center`}';
    expect(hoist(`const out=[{style:${fixed}},{style:${fixed}}]`).uses).toBe(2);
  });

  it('★ 文字列の中の似た字・style でない鍵・省略した書き方には触れない', () => {
    for (const code of [
      `const out=["style:${LONG.replace(/`/g, "'")}","style:${LONG.replace(/`/g, "'")}"]`,
      `const out=[{sx:${LONG}},{sx:${LONG}}]`,
      `const style=${LONG};const out=[{style},{style}]`,
      `const style="sx";const out=[{[style]:${LONG}},{[style]:${LONG}}]`,
    ]) expect(hoist(code), code).toEqual({ code, styles: 0, uses: 0 });
  });

  it('短くならない物はまとめない (1 回だけの物・小さい物)', () => {
    const code = `const out=[{style:${LONG}},{style:{gap:8}},{style:{gap:8}},{style:{}},{style:{}}]`;
    expect(hoist(code)).toEqual({ code, styles: 0, uses: 0 });
  });

  it('取り込みと頭の指示の後ろへ置く。名前がぶつかれば、黙って壊さずに落ちる', () => {
    const body = `const out=[{style:${LONG}},{style:${LONG}}]`;
    const head = '"use strict";import{a}from"./a.js";';
    expect(hoist(head + body).code.startsWith(`${head};const $style=[${LONG}];const out=`)).toBe(true);
    expect(() => hoist(`const $style=1;${body}`)).toThrow(new Error('hoist-styles: 束の中に $style という名前が既に在ります'));
  });

  it('組み立ての設定が、束ねるときだけこれを通す', () => {
    const config = stripComments(readOriginalSource(path.join(ROOT, 'vite.config.ts')));
    expect(config).toContain("('./scripts/lib/hoist-styles.cjs')");
    expect(config).toMatch(/plugins: \[[^\]]*\bhoistFixedStyles\(\),/u);
    expect(/name: 'hoist-fixed-styles',\s*apply: 'build',\s*enforce: 'post',/u.test(config)).toBe(true);
  });
});
