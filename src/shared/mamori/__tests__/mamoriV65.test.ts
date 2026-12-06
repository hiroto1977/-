import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.65 —— 型を、関数にならない型と宣言した名前を呼ばせない** (2026-11-29 · MG-105 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * 0.56〜0.64 が断ったのは、**値**の綴り (字面・関数にならない演算の結果・組み込みの値の欄・それを置いた const) から関数でないと分かる形だった。
 * 型を書いた名前は見ていなかった —— `fn t(n: number)` の中の `n()` は検査器を通り、生成物を `tsc` が断っていた
 * (2349 / 2721 / 2722 —— 守りが `tsc` の 1 層。MG-099 が「型で数と分かる名前を呼ぶ形は検査器が通す」と残した物):
 *
 * - 引数 (名前つきの fn・arrow・ブロックの arrow)・局所の `const` / `let`・直下の `let` で、型を**関数にならない型の和**と宣言した名前を呼ぶ形。
 *   関数にならない型 = 型の語 (`number` / `string` / `boolean` / `bigint` / `symbol` / `void`)・`null` / `undefined` / `true` / `false`・
 *   数と文字列の字面の型。型の語は名前にできない (0.38) ので、この綴りは必ずその型を指す。
 * - `let` も数える —— 入れ直しても、入れられるのは宣言した型の値だけ (`let f: number | (() => number)` のように関数を含む和は数えない)。
 * - その名前を写した const (`const f = n; f()`)・型を書いた直下の const と、それを別の Mamori の module から `use` で引いた名前も同じ
 *   (運び方は 0.56〜0.64 と同じ 1 つ —— `valueField` の表)。
 *
 * 断るのは型の綴りが**関数にならない型だけ**のときで、名前の型 (`Fn` / `type N = number` の `N`)・括弧・配列・関数を含む和は
 * 「分からない」側へ倒し、今までどおり通す (0.79 までは型の別名を辿らなかった —— 0.80 · MG-120 から、このモジュールの `type` の右辺を引く · mamoriV80.test.ts)。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
const mod = (name: string, source: string): { path: string; source: string } => ({ path: `src/x/${name}.mamori`, source });
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

const PLACED = (name: string, what: string): string => `[M6] ${name} は呼べません —— ${what} const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
/** 型を関数にならない型と宣言した名前を呼ぶ形の断り (0.65)。 */
const DECLARED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`;

/** 関数 1 つの本体に文を置いた Mamori の module。`top` は関数より前に置く直下の宣言 (行ごと)。 */
const fn = (body: string, params = '', top = ''): string => `${top}export fn t(${params}) -> unknown {\n  ${body}\n}\n`;
/** 同じ形の TypeScript。 */
const tsFn = (body: string, params = '', top = ''): string => `${top}export function t(${params}): unknown { ${body} }`;

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り —— 断りの場所は、呼んだ名前・条件の式の `?`・2 項の演算子。 */
function at(source: string, token: string, message: string, file = FILE): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${file}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

/** TypeScript (厳格モード・**本物の lib** = ES2022 + DOM) が、綴りごとに付ける診断の番号。1 回の program に全部の綴りを入れて測る。 */
function tsCodesByName(texts: Readonly<Record<string, string>>): Record<string, number[]> {
  const names = Object.keys(texts);
  const fileOf = (i: number): string => `/virtual/f${i}.ts`;
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const virtual = new Map(names.map((n, i) => [fileOf(i), ts.createSourceFile(fileOf(i), texts[n] ?? '', ts.ScriptTarget.ES2022, true)]));
  host.getSourceFile = (f, v) => virtual.get(f) ?? real(f, v);
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => virtual.has(f) || realExists(f);
  const program = ts.createProgram([...virtual.keys()], options, host);
  const out: Record<string, number[]> = {};
  names.forEach((n, i) => {
    const sf = virtual.get(fileOf(i))!;
    out[n] = [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)].map((d) => d.code);
  });
  return out;
}

/** 「呼べない」と TypeScript が言う番号: 呼べない型 (2349)・null かもしれない (2721)・undefined かもしれない (2722)。 */
const TS_UNCALLABLE: readonly number[] = [2349, 2721, 2722];

/** 名前を直に呼ぶ形 —— [本体, 引数, 直下の宣言, 呼ぶ名前, 宣言した型の綴り (断りに置く物), TypeScript の番号]。 */
const REFUSED_NAME: Readonly<Record<string, readonly [string, string, string, string, string, readonly number[]]>> = {
  '数の引数': ['return n();', 'n: number', '', 'n', 'number', [2349]],
  // 省ける引数の型は `undefined` を足して名乗る (0.83 · MG-123 —— TypeScript と同じく `string | undefined` と読む。0.82 までは `string` と名乗っていた)。
  '省いてよい文字列の引数': ['return n();', 'n?: string', '', 'n', 'string | undefined', [2349, 2722]],
  '文字列か null の引数': ['return n();', 'n: string | null', '', 'n', 'string | null', [2349, 2721]],
  '文字列の字面の型の和': ['return n();', 'n: "a" | "b"', '', 'n', '"a" | "b"', [2349]],
  // 断りが名乗る型の綴りは、先頭の `|` を落とした物 (0.80 · MG-120 —— 型の綴りを項に切ってから読む。0.79 までは `| 'a' | 'b'` と名乗っていた)。
  '先頭に | を置いた和': ['return n();', "n: | 'a' | 'b'", '', 'n', "'a' | 'b'", [2349]],
  '数の字面の型の和 (負の数・16 進・小数)': ['return n();', 'n: -1 | 0x10 | 1.5', '', 'n', '- 1 | 0x10 | 1.5', [2349]],
  'bigint の引数': ['return n();', 'n: bigint', '', 'n', 'bigint', [2349]],
  'symbol の引数': ['return n();', 'n: symbol', '', 'n', 'symbol', [2349]],
  'void の引数': ['return n();', 'n: void', '', 'n', 'void', [2349]],
  'true / false の和': ['return n();', 'n: true | false', '', 'n', 'true | false', [2349]],
  'undefined の引数': ['return n();', 'n: undefined', '', 'n', 'undefined', [2722]],
  '真偽か undefined の引数': ['return n();', 'n: boolean | undefined', '', 'n', 'boolean | undefined', [2349, 2722]],
  '引数を渡して呼ぶ': ['return n(1, 2);', 'n: number', '', 'n', 'number', [2349]],
  '局所の let': ['let n: number = 1;\n  return n();', '', '', 'n', 'number', [2349]],
  '直下の let': ['return N();', '', 'let N: string = "a";\n', 'N', 'string', [2349]],
  'arrow の引数': ['return ((x: string) => x())("a");', '', '', 'x', 'string', [2349]],
  '例外の型の構築子の引数 (super へ渡す式)': ['return new E(1);', '', 'class E extends Error {\n  constructor(m: number) {\n    super(m());\n  }\n}\n', 'm', 'number', [2349]],
  'ブロックの arrow の引数': ['return ((x: string) => {\n    return x();\n  })("a");', '', '', 'x', 'string', [2349]],
};

/** 写した const・直下の const・別の module から引いた const を呼ぶ形 —— [本体, 引数, 直下の宣言, 呼ぶ名前, 断りに置く言い方, TypeScript の番号]。 */
const REFUSED_PLACED: Readonly<Record<string, readonly [string, string, string, string, string, readonly number[]]>> = {
  '数の引数を写した const': ['const f = n;\n  return f();', 'n: number', '', 'f', '型を `number` と宣言した名前を写した', [2349]],
  '別名の別名': ['const f = n;\n  const g = f;\n  return g();', 'n: string | null', '', 'g', '型を `string | null` と宣言した名前を写した', [2349, 2721]],
  'let を写した const': ['let n: boolean = true;\n  const f = n;\n  return f();', '', '', 'f', '型を `boolean` と宣言した名前を写した', [2349]],
  '型を書いた直下の const (値は外の名前)': ['return N();', '', 'extern pure { HOST } from "./h";\nconst N: string = HOST;\n', 'N', '型を `string` と宣言した', [2349]],
};

/** 対照 —— 型が関数を含む・名前の型・型を書かない・隠した同じ綴り・呼ばずに使う形。[本体, 引数, 直下の宣言]。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string, string]>> = {
  '関数の型の引数': ['return g();', 'g: () => number', ''],
  '関数を含む和の引数': ['return typeof n === "number" ? n : n();', 'n: number | (() => number)', ''],
  '関数を含む和の let を入れ直して呼ぶ': ['let f: number | (() => number) = 1;\n  f = () => 1;\n  return f();', '', ''],
  '内側の arrow の引数が外の同じ綴りを隠す': ['return ((n: () => number) => n())(() => 1);', 'n: number', ''],
  '数の引数のメソッドを呼ぶ': ['return n.toFixed(1);', 'n: number', ''],
  '数の引数を読む': ['return n + 1;', 'n: number', ''],
};

/** 測って残した形 —— Mamori は今も受け取り、TypeScript が断る (守りは tsc の 1 層のまま)。[本体, 引数, 直下の宣言, TypeScript の番号]。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, string, string, readonly number[]]>> = {
  // 型の綴りが関数にならない型だけでない —— 括弧・配列。
  '括った型の引数': ['return n();', 'n: (number)', '', [2349]],
  '配列の型の引数': ['return n();', 'n: number[]', '', [2349]],
  // (0.80 · MG-120 で直した —— このモジュールの型の別名は右辺を引く · mamoriV80.test.ts) '型の別名の引数'
  // 辺・枝が型を数と宣言した名前 —— 呼ぶ形の判定 (`callFacts`) は束縛を見ない。
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '|| の左辺が数の引数'
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '?? の左辺が数か null の引数'
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '条件の式の枝が数の引数'
};

/** Mamori の本体と同じ形の TypeScript (直下の宣言は TypeScript の綴りへ —— `extern pure { X } from "./h"` は `declare const X: string`)。 */
function tsOf(body: string, params: string, top: string): string {
  const tsTop = top.replace('extern pure { HOST } from "./h";\n', 'declare const HOST: string;\n');
  return tsFn(body.replaceAll('\n', ' '), params, tsTop);
}

describe('Mamori 0.65: 型を、関数にならない型と宣言した名前を呼ばせない (MG-105)', () => {
  it('★ 型を関数にならない型と宣言した名前を直に呼ぶ形を、場所と全文つきで断る', () => {
    for (const [name, [body, params, top, callee, type]] of Object.entries(REFUSED_NAME)) {
      const src = fn(body, params, top);
      expect(compile(src), name).toEqual([at(src, `${callee}(`, DECLARED(callee, type))]);
    }
    expect(Object.keys(REFUSED_NAME).length).toBeGreaterThanOrEqual(18);
  });

  it('★ その名前を写した const・型を書いた直下の const を呼ぶ形も、場所と全文つきで断る', () => {
    for (const [name, [body, params, top, callee, what]] of Object.entries(REFUSED_PLACED)) {
      const src = fn(body, params, top);
      expect(compile(src), name).toEqual([at(src, `${callee}(`, PLACED(callee, what))]);
    }
  });

  it('断る形はどれも、TypeScript も「呼べない」と言う (守りが 2 層になった)', () => {
    const all = { ...REFUSED_NAME, ...REFUSED_PLACED };
    const codes = tsCodesByName(Object.fromEntries(Object.entries(all).map(([name, [body, params, top]]) => [name, tsOf(body, params, top)])));
    for (const [name, [, , , , , expected]] of Object.entries(all)) {
      expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
      expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), name).toBe(true);
    }
  });

  it('★ 別の Mamori の module から use で引いた、型を書いた const を呼ぶ形も断る (直下の const は module をまたぐ表が運ぶ)', () => {
    const files: Files = [
      mod('m1', 'extern pure { HOST } from "./h";\nexport const N: string | null = HOST;\n'),
      mod('m0', 'use { N } from "./m1";\nexport fn t() -> unknown {\n  return N();\n}\n'),
    ];
    expect(diagnose(files)).toEqual(['src/x/m0.mamori:3:10: ' + PLACED('N', '型を `string | null` と宣言した')]);
    // 写した別名も同じ表で運ぶ。
    const alias: Files = [files[0]!, mod('m0', 'use { N } from "./m1";\nconst M = N;\nexport fn t() -> unknown {\n  return M();\n}\n')];
    expect(diagnose(alias)).toEqual(['src/x/m0.mamori:4:10: ' + PLACED('M', '型を `string | null` と宣言した')]);
  });

  it('★ 字面や組み込みの値の欄を置いた、型つきの const は、値の言い方で 1 度だけ断る (型の断りを重ねない)', () => {
    const local = fn('const n: number = 1;\n  return n();');
    expect(compile(local)).toEqual([at(local, 'n(', PLACED('n', '数の字面を置いた'))]);
    const top = fn('return N();', '', 'const N: number = Math.PI;\n');
    expect(compile(top)).toEqual([at(top, 'N(', PLACED('N', '組み込みの値の欄 (Math.PI) を写した'))]);
  });

  it('★ 対照: 型が関数を含む・内側で隠した同じ綴り・呼ばずに使う形は、今までどおり受け取る (TypeScript も受け取る)', () => {
    for (const [name, [body, params, top]] of Object.entries(ACCEPTED)) expect(compile(fn(body, params, top)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params, top]]) => [name, tsOf(body, params, top)])));
    for (const name of Object.keys(ACCEPTED)) expect(codes[name], name).toEqual([]);
  });

  it('対照 (測って残した形): 括った型・配列・辺や枝が型つきの名前の形は、Mamori は今も受け取り、TypeScript が断る', () => {
    for (const [name, [body, params, top]] of Object.entries(LEFT_TO_TSC)) expect(compile(fn(body, params, top)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body, params, top]]) => [name, tsOf(body, params, top)])));
    for (const [name, [, , , expected]] of Object.entries(LEFT_TO_TSC)) expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
  });
});
