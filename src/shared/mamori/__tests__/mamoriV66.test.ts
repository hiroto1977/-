import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.66 —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形も呼ばせない** (2026-11-30 · MG-106 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * 0.65 は、型を関数にならない型と宣言した名前を**直に**呼ぶ形 (`n()`) を断った。ところが辺・枝の値を返す形の判定 (`callFacts`) は
 * 束縛の表を持たない純な関数なので、その名前を辺・枝に置いた形 (`(n || 1)()` / `(n ?? 1)()` / `(c ? 1 : n)()`) は「分からない」側へ倒れ、
 * 生成物を `tsc` が断っていた (2349 —— MG-105 が残した物)。0.66 は呼ぶ側が**型の表を引く関数**を渡し、`callFacts` が名前を次のように読む:
 *
 * - 関数ではない —— 辺・枝が全部そうなら結果も関数ではない (0.60 と同じ規則)。
 * - 項に `null` / `undefined` / `void` が無ければ、null にも関数にもならない (`??` の左辺に置くと結果は必ず左辺 · 0.63 と同じ規則)。
 * - どの項も `null` / `undefined` / `void` なら必ず null (`??` の結果は右辺 · 0.64)。
 * - どの項も同じ真偽なら、その真偽 (`true` / `1` / `"a"` / `symbol` は真・`false` / `0` / `""` / `null` は偽・`number` / `string` / `boolean` / `bigint` は決まらない · 0.61 と同じ規則)。
 *
 * 局所の const の初期値・直下の const の初期値 (同じ module の直下で**前に**書いた型つきの let / const) にも同じ表を渡す。型の綴りの読み方は 0.65 と同じ 1 つ
 * (`primitiveTypeText` —— 括弧・配列・型の別名は「分からない」側へ倒す)。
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

/** Mamori の本体と同じ形の TypeScript (直下の宣言は TypeScript の綴りへ —— `extern pure { X } from "./h"` は `declare const X: string`)。 */
function tsOf(body: string, params: string, top: string): string {
  const tsTop = top.replace('extern pure { HOST } from "./h";\n', 'declare const HOST: string;\n');
  return tsFn(body.replaceAll('\n', ' '), params, tsTop);
}

/** 呼ぶ形の断り (辺・枝の値を返す形を直に呼ぶ)。 */
const DIRECT = (what: string): string => `[M6] ${what}は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const BOTH = (op: string): string => `どちらの辺も関数にならない \`${op}\` の結果`;
const BRANCHES = 'どちらの枝も関数にならない条件の式の結果';

/** 辺・枝に型つきの名前を置いて直に呼ぶ形 —— [本体, 引数, 直下の宣言, 断りの場所の綴り (最後の出現), 断りに置く言い方, TypeScript の番号]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string, string, readonly number[]]>> = {
  '|| の左辺が数の引数': ['return (n || 1)();', 'n: number', '', '||', BOTH('||'), [2349]],
  '?? の左辺が数か null の引数': ['return (n ?? 1)();', 'n: number | null', '', '??', BOTH('??'), [2349]],
  '条件の式の枝が数の引数': ['return (c ? 1 : n)();', 'c: boolean, n: number', '', '?', BRANCHES, [2349]],
  '両辺が型つきの名前': ['return (n || m)();', 'n: number, m: string', '', '||', BOTH('||'), [2349]],
  '?? の左辺が null にならない型 (右辺は関数)': ['return (n ?? g)();', 'n: number, g: () => number', '', '??', '左辺が null / undefined にならない `??` の結果', [2349]],
  '|| の左辺が必ず真の型 (true)': ['return (n || g)();', 'n: true, g: () => number', '', '||', '左辺が必ず真の `||` の結果', [2349]],
  '|| の左辺が必ず真の型 (0 でない数の字面)': ['return (n || g)();', 'n: 1 | - 2 | 1_000, g: () => number', '', '||', '左辺が必ず真の `||` の結果', [2349]],
  '|| の左辺が必ず真の型 (空でない文字列の字面・symbol)': ['return (n || g)();', 'n: "a" | symbol, g: () => number', '', '||', '左辺が必ず真の `||` の結果', [2349]],
  '&& の左辺が必ず偽の型 (false)': ['return (n && g)();', 'n: false, g: () => number', '', '&&', '左辺が必ず偽の `&&` の結果', [2349]],
  '&& の左辺が必ず偽の型 (0 と空の文字列と null)': ['return (n && g)();', "n: 0 | 0x0 | '' | null, g: () => number", '', '&&', '左辺が必ず偽の `&&` の結果', [2349, 2721]],
  '&& の左辺が undefined の型': ['return (n && g)();', 'n: undefined, g: () => number', '', '&&', '左辺が必ず偽の `&&` の結果', [2722]],
  // void も必ず偽 (値は undefined)。TypeScript は真偽を検めること自体も断る (1345)。
  '&& の左辺が void の型': ['return (n && g)();', 'n: void, g: () => number', '', '&&', '左辺が必ず偽の `&&` の結果', [1345, 2349]],
  '&& の左辺が、必ず真の型に ! を付けた形': ['return (!n && g)();', 'n: true, g: () => number', '', '&&', '左辺が必ず偽の `&&` の結果', [2349]],
  '&& の右辺が数の引数': ['return (g && n)();', 'g: () => number, n: number', '', '&&', '右辺が関数にならない `&&` の結果', [2349, 2774]],
  '条件が必ず真の型': ['return (n ? 1 : g)();', 'n: true, g: () => number', '', '?', '条件が必ず真で、選ばれる枝が関数にならない条件の式の結果', [2349]],
  '条件が必ず偽の型 (空の文字列)': ['return (n ? g : 1)();', 'n: "", g: () => number', '', '?', '条件が必ず偽で、選ばれる枝が関数にならない条件の式の結果', [2349]],
  '局所の let': ['let n: number = 1;\n  return (n || 1)();', '', '', '||', BOTH('||'), [2349]],
  '直下の let': ['return (N || 1)();', '', 'let N: number = 1;\n', '||', BOTH('||'), [2349]],
  'arrow の引数': ['return ((x: string) => (x || 1)())("a");', '', '', '||', BOTH('||'), [2349]],
  '入れ子': ['return ((n || 1) || 2)();', 'n: number', '', '||', BOTH('||'), [2349]],
  // 必ず null の型の `??` は右辺の真偽を持つ —— `n ?? 1` は必ず真で関数ではないので、外の `||` の結果は必ず左辺。
  '|| の左辺が、必ず null の型を左辺に持つ ??': ['return ((n ?? 1) || g)();', 'n: null, g: () => number', '', '||', '左辺が必ず真の `||` の結果', [2349]],
};

/** 型つきの名前を辺・枝に置いた式を初期値にした const を呼ぶ形 —— [本体, 引数, 直下の宣言, 呼ぶ名前, 断りに置く言い方, TypeScript の番号]。 */
const REFUSED_PLACED: Readonly<Record<string, readonly [string, string, string, string, string, readonly number[]]>> = {
  '局所の const': ['const f = n || 1;\n  return f();', 'n: number', '', 'f', `${BOTH('||')}を置いた`, [2349]],
  '局所の const (条件の式)': ['const f = c ? 1 : n;\n  return f();', 'c: boolean, n: number', '', 'f', `${BRANCHES}を置いた`, [2349]],
  '直下の const (前に書いた直下の let)': ['return F();', '', 'let N: number = 1;\nconst F = N || 1;\n', 'F', `${BOTH('||')}を置いた`, [2349]],
  '直下の const (直下の let を写した)': ['return F();', '', 'let N: number = 1;\nconst F = N;\n', 'F', '型を `number` と宣言した名前を写した', [2349]],
  '直下の const (前に書いた型つきの const)': ['return F();', '', 'extern pure { HOST } from "./h";\nconst N: string = HOST;\nconst F = N ?? 1;\n', 'F', `${BOTH('??')}を置いた`, [2349]],
};

/** 対照 —— 結果が関数の側に決まる・関数を含む型・隠した同じ綴り。[本体, 引数, 直下の宣言]。TypeScript も受け取る。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string, string]>> = {
  '?? の左辺が null の型 (結果は右辺)': ['return (n ?? g)();', 'n: null, g: () => number', ''],
  '?? の左辺が undefined の型 (結果は右辺)': ['return (n ?? g)();', 'n: undefined, g: () => number', ''],
  '?? の左辺が void の型 (結果は右辺)': ['return (n ?? g)();', 'n: void, g: () => number', ''],
  '|| の左辺が undefined の型 (結果は右辺)': ['return (n || g)();', 'n: undefined, g: () => number', ''],
  '&& の左辺が true の型 (結果は右辺)': ['return (n && g)();', 'n: true, g: () => number', ''],
  '両辺が関数の型': ['return (f || g)();', 'f: () => number, g: () => number', ''],
  '条件が決まらず両枝が関数': ['return (n ? f : g)();', 'n: number, f: () => number, g: () => number', ''],
  '内側の arrow の引数が外の同じ綴りを隠す': ['return ((n: () => number) => (n || n)())(() => 1);', 'n: number', ''],
};

/** 測って残した形 —— Mamori は今も受け取り、TypeScript が断る。[本体, 引数, 直下の宣言, TypeScript の番号]。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, string, string, readonly number[]]>> = {
  // 真偽が決まらない型の左辺と、関数の右辺 —— 結果は数か関数で、検査器は型の合わせを持たない。
  '|| の左辺が数の型 (右辺は関数)': ['return (n || g)();', 'n: number, g: () => number', '', [2349]],
  '?? の左辺が数か null の型 (右辺は関数)': ['return (n ?? g)();', 'n: number | null, g: () => number', '', [2349]],
  // 項の 1 つが null の型は、必ず null ではない —— `n ?? 1` は 0 になり得るので、外の `||` の真偽は決まらない。
  '|| の左辺が、数か null の型を左辺に持つ ??': ['return ((n ?? 1) || g)();', 'n: number | null, g: () => number', '', [2349]],
  '?? の左辺が数か undefined の型 (右辺は関数)': ['return (n ?? g)();', 'n: number | undefined, g: () => number', '', [2349]],
  '?? の左辺が数か void の型 (右辺は関数)': ['return (n ?? g)();', 'n: number | void, g: () => number', '', [2349]],
  '|| の左辺が真偽の分かれる字面の型の和 (右辺は関数)': ['return (n || g)();', 'n: 1 | 0, g: () => number', '', [2349]],
  '&& の左辺が bigint の型 (右辺は関数)': ['return (n && g)();', 'n: bigint, g: () => number', '', [2349]],
  // 条件が必ず偽の型で、選ばれる枝が関数 —— 実行時は g が返るが、TypeScript は条件の型で枝を絞らず、両枝の合わせで断る (0.61 の字面の条件と同じ)。
  '条件が必ず偽の型 (選ばれる枝が関数)': ['return (n ? 1 : g)();', 'n: false, g: () => number', '', [2349]],
  // 型の綴りが関数にならない型だけでない —— 括弧・型の別名 (0.65 と同じ)。
  '括った型の名前を辺に': ['return (n || 1)();', 'n: (number)', '', [2349]],
  '型の別名の名前を辺に': ['return (n || 1)();', 'n: N', 'type N = number;\n', [2349]],
  // 型を書いていない const —— 値の言い方 (0.58) は運ぶが、辺に置いた形は値を辿らない。
  '型を書いていない const を辺に': ['const n = 1;\n  return (n || 1)();', '', '', [2349]],
};

describe('Mamori 0.66: 型を関数にならない型と宣言した名前を、辺・枝に置いた形も呼ばせない (MG-106)', () => {
  it('★ 辺・枝に型つきの名前を置いて直に呼ぶ形を、場所と全文つきで断る', () => {
    for (const [name, [body, params, top, token, what]] of Object.entries(REFUSED)) {
      const src = fn(body, params, top);
      expect(compile(src), name).toEqual([at(src, token, DIRECT(what))]);
    }
    expect(Object.keys(REFUSED).length).toBeGreaterThanOrEqual(17);
  });

  it('★ その式を初期値にした const を呼ぶ形も、場所と全文つきで断る (局所の const・直下の const)', () => {
    for (const [name, [body, params, top, callee, what]] of Object.entries(REFUSED_PLACED)) {
      const src = fn(body, params, top);
      expect(compile(src), name).toEqual([at(src, `${callee}(`, PLACED(callee, what))]);
    }
  });

  it('断る形はどれも、TypeScript も「呼べない」と言う (守りが 2 層になった)', () => {
    const all = { ...REFUSED, ...REFUSED_PLACED };
    const codes = tsCodesByName(Object.fromEntries(Object.entries(all).map(([name, [body, params, top]]) => [name, tsOf(body, params, top)])));
    for (const [name, [, , , , , expected]] of Object.entries(all)) {
      expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
      expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), name).toBe(true);
    }
  });

  it('★ 別の Mamori の module から use で引いた const も同じ (直下の const は module をまたぐ表が運ぶ)', () => {
    const files: Files = [
      mod('m1', 'let N: number = 1;\nexport const F = N || 1;\n'),
      mod('m0', 'use { F } from "./m1";\nexport fn t() -> unknown {\n  return F();\n}\n'),
    ];
    expect(diagnose(files)).toEqual([`src/x/m0.mamori:3:10: ${PLACED('F', `${BOTH('||')}を置いた`)}`]);
  });

  it('★ 型つきの直下の const の別名は、写した元の値の言い方で 1 度だけ断る (型の言い方を重ねない)', () => {
    const src = fn('return G();', '', 'const F: number = Math.PI;\nconst G = F;\n');
    expect(compile(src)).toEqual([at(src, 'G(', PLACED('G', '組み込みの値の欄 (Math.PI) を写した'))]);
  });

  it('★ 後ろに書いた直下の宣言は運ばない —— 宣言より前で使う形 (0.46) の断り 1 つだけ', () => {
    const d = diagnose([mod('m0', 'const F = N || 1;\nlet N: number = 1;\nexport fn t() -> unknown {\n  return F();\n}\n')]);
    expect(d).toHaveLength(1);
    expect(d[0]).toContain('src/x/m0.mamori:1:11: [M6] モジュール直下の名前 N を、宣言より前で使っています');
  });

  it('★ 対照: 結果が関数の側に決まる・関数を含む型・内側で隠した同じ綴りは、今までどおり受け取る (TypeScript も受け取る)', () => {
    for (const [name, [body, params, top]] of Object.entries(ACCEPTED)) expect(compile(fn(body, params, top)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params, top]]) => [name, tsOf(body, params, top)])));
    for (const name of Object.keys(ACCEPTED)) expect(codes[name], name).toEqual([]);
  });

  it('対照 (測って残した形): 真偽が決まらない左辺と関数の右辺・括った型・型の別名・型を書いていない const は、Mamori は今も受け取り、TypeScript が断る', () => {
    for (const [name, [body, params, top]] of Object.entries(LEFT_TO_TSC)) expect(compile(fn(body, params, top)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body, params, top]]) => [name, tsOf(body, params, top)])));
    for (const [name, [, , , expected]] of Object.entries(LEFT_TO_TSC)) expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
  });
});
