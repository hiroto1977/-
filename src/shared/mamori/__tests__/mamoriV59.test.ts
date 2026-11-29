import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { readOriginalSource } from '../../__tests__/originalSource';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.59 —— 関数にならない演算の結果を呼ばせない** (2026-11-28 · MG-099 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * 0.58 までの検査器は、演算の結果を置いた const を呼ぶ形 (`const f = -1; f()` / `const f = a + b; f()`) と、
 * 演算の結果をその場で呼ぶ形 (`(-1)()` / `(a + b)()`) を受け取り、生成物を `tsc` が断っていた (2349 —— 守りが `tsc` の 1 層。
 * MG-098 が「式の結果を置いた const」として残し、「どこまで数えるかを先に決める」と書いた物)。
 * 0.59 は**結果が関数にならないと決まっている演算子**だけに絞って、検査器 (M6) で断る —— 単項の `!` / `-` / `~` / `typeof` と、
 * 算術・比べ・ビット・`instanceof` / `in` の 2 項。結果は真偽・数・文字列なので、呼ぶ形は実行時に必ず投げる。
 * 辺の値をそのまま返す `??` / `||` / `&&`・待った先の値になる `await`・条件の式は関数を返し得るので、今までどおり受け取る
 * (`(a ?? b)()` は正しい形 —— この検査の対照が数える)。
 * ★ 0.60 (MG-100) は、決め手の辺・枝が関数でないと綴りで分かる形 (`c ? 1 : 2` / `1 || 2` / `a && 1`) だけを足して断る —— mamoriV60.test.ts。
 *
 * 運び方は 0.56〜0.58 と同じ 1 つ (`uncallableInitText` → 束縛の `valueField` → project の表 `valueConsts`) なので、
 * 別名・直下の const・別の Mamori の module から `use` で引いた名前も同じ答えになる。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
const mod = (name: string, source: string): { path: string; source: string } => ({ path: `src/x/${name}.mamori`, source });
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

const PLACED = (name: string, what: string): string => `[M6] ${name} は呼べません —— ${what}を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const DIRECT = (what: string): string => `[M6] ${what}は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const UNDECLARED = (name: string): string => `[M6] 宣言していない名前 ${name} —— 外の値は \`use\` / \`extern\` で宣言します (網・記憶・OS へ届く名前は暗黙に使えません)`;

/** 関数 1 つの本体に文を置いた Mamori の module。`top` は関数より前に置く直下の宣言 (行ごと)。 */
const fn = (body: string, params = '', top = ''): string => `${top}export fn t(${params}) -> unknown {\n  ${body}\n}\n`;
/** 同じ形の TypeScript。 */
const tsFn = (body: string, params = '', top = ''): string => `${top}export function t(${params}): unknown { ${body} }`;

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り —— 断りの場所は、呼んだ名前・単項の演算子の頭・2 項の演算子。 */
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

const NOT_CALLABLE = [2349];
const RESULT = (op: string): string => `\`${op}\` の結果`;

/** 結果が関数にならない単項の演算子: 綴り → 被演算子の型 (引数 `x` の型)。 */
const PRIMITIVE_UNARY: Readonly<Record<string, string>> = { '!': 'boolean', '-': 'number', '~': 'number', typeof: 'unknown' };
/** 結果が関数にならない 2 項の演算子: 綴り → [左辺の式, 右辺の式, 引数]。 */
const PRIMITIVE_BINARY: Readonly<Record<string, readonly [string, string, string]>> = {
  '|': ['a', 'b', 'a: number, b: number'],
  '^': ['a', 'b', 'a: number, b: number'],
  '&': ['a', 'b', 'a: number, b: number'],
  '===': ['a', 'b', 'a: number, b: number'],
  '!==': ['a', 'b', 'a: number, b: number'],
  '<': ['a', 'b', 'a: number, b: number'],
  '>': ['a', 'b', 'a: number, b: number'],
  '<=': ['a', 'b', 'a: number, b: number'],
  '>=': ['a', 'b', 'a: number, b: number'],
  instanceof: ['a', 'Error', 'a: unknown'],
  in: ['"k"', 'a', 'a: Record<string, number>'],
  '<<': ['a', 'b', 'a: number, b: number'],
  '>>': ['a', 'b', 'a: number, b: number'],
  '>>>': ['a', 'b', 'a: number, b: number'],
  '+': ['a', 'b', 'a: number, b: number'],
  '-': ['a', 'b', 'a: number, b: number'],
  '*': ['a', 'b', 'a: number, b: number'],
  '/': ['a', 'b', 'a: number, b: number'],
  '%': ['a', 'b', 'a: number, b: number'],
};
/** 辺の値をそのまま返す 2 項の演算子 —— 関数を返し得るので、演算子だけでは断らない (辺が関数でないと分かる形は 0.60 · mamoriV60.test.ts)。 */
const PASSING_BINARY = ['??', '||', '&&'];
/** 待った先の値になる単項の演算子 —— 関数を返し得るので、断らない。 */
const PASSING_UNARY = ['await'];

/** 断る形 (const を呼ぶ): 本体・引数・直下の宣言・断りの場所を指す綴り・呼んだ名前・演算子。 */
interface RefusedConst {
  readonly body: string;
  readonly params?: string;
  readonly top?: string;
  readonly token: string;
  readonly name: string;
  readonly op: string;
}
const REFUSED_CONST: Readonly<Record<string, RefusedConst>> = {
  '負の数': { body: 'const f = -1; return f();', token: 'f()', name: 'f', op: '-' },
  '足し算': { body: 'const f = 1 + 1; return f();', token: 'f()', name: 'f', op: '+' },
  '文字列をつなぐ': { body: 'const f = "a" + s; return f();', params: 's: string', token: 'f()', name: 'f', op: '+' },
  '型を書いた const': { body: 'const f: number = a * 2; return f();', params: 'a: number', token: 'f()', name: 'f', op: '*' },
  '引数を付けて呼ぶ': { body: 'const f = !c; return f(1, 2);', params: 'c: boolean', token: 'f(1', name: 'f', op: '!' },
  '演算の中に呼び出しが在る': { body: 'const f = 1 + g(); return f();', params: 'g: () => number', token: 'f()', name: 'f', op: '+' },
  '演算の辺が ?? (外側は足し算)': { body: 'const f = (a ?? 1) + 1; return f();', params: 'a: number | null', token: 'f()', name: 'f', op: '+' },
  '組み込みの値の欄を演算の中に置く (0.56 が残した形)': { body: 'const f = Math.PI + 0; return f();', token: 'f()', name: 'f', op: '+' },
  '別名': { body: 'const f = -1; const g = f; return g();', token: 'g()', name: 'g', op: '-' },
  '別名の別名': { body: 'const f = a === b; const g = f; const h = g; return h();', params: 'a: number, b: number', token: 'h()', name: 'h', op: '===' },
  '入れ子のブロックから呼ぶ': { body: 'const f = -1; if (c) { return f(); } return 0;', params: 'c: boolean', token: 'f()', name: 'f', op: '-' },
  'arrow の中から呼ぶ': { body: 'const f = typeof x; const h = () => f(); return h;', params: 'x: unknown', token: 'f()', name: 'f', op: 'typeof' },
  '直下の const (型あり)': { top: 'const F: number = 1 + 1;\n', body: 'return F();', token: 'F()', name: 'F', op: '+' },
  '直下の const (型なし)': { top: 'const F = -1;\n', body: 'return F();', token: 'F()', name: 'F', op: '-' },
  '直下の別名': { top: 'const F = 2 * 3;\nconst G = F;\n', body: 'return G();', token: 'G()', name: 'G', op: '*' },
  '直下の const を局所へ写して呼ぶ': { top: 'const F = 1 << 2;\n', body: 'const g = F; return g();', token: 'g()', name: 'g', op: '<<' },
};

/** 断る形 (演算の結果をその場で呼ぶ): 本体・引数・断りの場所を指す綴り・演算子。 */
const REFUSED_DIRECT: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '負の数': ['return (-1)();', '', '-1)()', '-'],
  '否定': ['return (!c)();', 'c: boolean', '!c)()', '!'],
  'typeof': ['return (typeof x)();', 'x: unknown', 'typeof x)()', 'typeof'],
  '足し算': ['return (a + b)();', 'a: number, b: number', '+ b)()', '+'],
  '足し算 (引数つき)': ['return (a + b)(1);', 'a: number, b: number', '+ b)(1)', '+'],
  '比べ': ['return (a === b)();', 'a: number, b: number', '=== b)()', '==='],
  'つながった足し算 (外側の演算子)': ['return (a + b + 1)();', 'a: number, b: number', '+ 1)()', '+'],
  '演算の辺が呼べる値でも、結果は呼べない': ['return (-g())();', 'g: () => number', '-g())()', '-'],
};

/** 受け取る形 (本体・引数) —— 辺の値を返す演算・待つ演算・条件の式は関数を返し得る。演算の中の呼び出し・読む形も今までどおり。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '?? の結果を置いた const を呼ぶ': ['const f = a ?? b; return f();', 'a: (() => number) | null, b: () => number'],
  '|| の結果を置いた const を呼ぶ': ['const f = a || b; return f();', 'a: (() => number) | null, b: () => number'],
  '&& の結果を置いた const を呼ぶ': ['const f = a && b; return f === null ? 0 : f();', 'a: object, b: (() => number) | null'],
  '条件の式を置いた const を呼ぶ': ['const f = c ? a : b; return f();', 'c: boolean, a: () => number, b: () => number'],
  '?? の結果をその場で呼ぶ': ['return (a ?? b)();', 'a: (() => number) | null, b: () => number'],
  '|| の結果をその場で呼ぶ': ['return (a || b)();', 'a: (() => number) | null, b: () => number'],
  '条件の式をその場で呼ぶ': ['return (c ? a : b)();', 'c: boolean, a: () => number, b: () => number'],
  '呼び出しの結果に単項を付ける': ['return -g();', 'g: () => number'],
  '呼び出しの結果を足す': ['return 1 + g();', 'g: () => number'],
  '演算の結果の const を読む': ['const f = -1; return f;', ''],
  '演算の結果の const を式に置く': ['const f = a + 1; return f * 2;', 'a: number'],
  '演算の結果の const のメソッドを呼ぶ': ['const s = "a" + u; return s.toUpperCase();', 'u: string'],
  '演算の結果のメソッドをその場で呼ぶ': ['return (a + b).toFixed(2);', 'a: number, b: number'],
  'typeof で確かめてから呼ぶ': ['return typeof x === "function" ? 1 : 0;', 'x: unknown'],
  '外の数の const を、内側のブロックの arrow の const で隠して呼ぶ': ['const f = -1; if (f === -1) { const f = () => 2; return f(); } return 0;', ''],
};

/** 測って残した形 (Mamori は今も受け取り、TypeScript が断る): 本体・引数・直下の宣言・TypeScript が付ける番号。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, string, string, readonly number[]]>> = {
  'let に置いた演算の結果を呼ぶ': ['let f = -1; return f();', '', '', NOT_CALLABLE],
  // (0.65 · MG-105 で直した —— 型を数と宣言した名前を呼ぶ形は mamoriV65.test.ts へ) '直下の let を呼ぶ'
  '数どうしの ?? を置いた const を呼ぶ': ['const f = a ?? 1; return f();', 'a: number | null', '', NOT_CALLABLE],
  // 字面どうしの条件の式 (`c ? 1 : 2`) を置いて呼ぶ形は 0.60 (MG-100) が断る —— mamoriV60.test.ts。枝が数の名前の形は今も残る。
  '条件の式 (枝が数の名前) を置いた const を呼ぶ': ['const f = c ? 1 : n; return f();', 'c: boolean, n: number', '', NOT_CALLABLE],
  // (0.65 · MG-105 で直した —— 型を数と宣言した名前を呼ぶ形は mamoriV65.test.ts へ) '数の引数を写した const を呼ぶ'
  // (0.65 · MG-105 で直した —— 型を数と宣言した名前を呼ぶ形は mamoriV65.test.ts へ) '数の引数を呼ぶ'
  '配列の字面の要素を呼ぶ': ['const f = [1][0]; return f();', '', '', NOT_CALLABLE],
  '文字列の字面の length を呼ぶ': ['return "a".length();', '', '', NOT_CALLABLE],
  '演算の結果の値の欄を呼ぶ': ['return ("a" + s).length();', 's: string', '', NOT_CALLABLE],
};

const sourceOf = (file: string): string => readOriginalSource(fileURLToPath(new URL(file, import.meta.url)));

describe('Mamori 0.59: 関数にならない演算の結果を呼ばせない (MG-099)', () => {
  it('★ 演算の結果を置いた const を呼ぶ形を、場所と全文つきで断る (局所・別名・直下)', () => {
    for (const [name, form] of Object.entries(REFUSED_CONST)) {
      const source = fn(form.body, form.params, form.top);
      expect(compile(source), name).toEqual([at(source, form.token, PLACED(form.name, RESULT(form.op)))]);
    }
  });

  it('★ 演算の結果をその場で呼ぶ形を、場所と全文つきで断る', () => {
    for (const [name, [body, params, token, op]] of Object.entries(REFUSED_DIRECT)) {
      const source = fn(body, params);
      expect(compile(source), name).toEqual([at(source, token, DIRECT(RESULT(op)))]);
    }
  });

  it('★ 結果が関数にならない演算子は 1 つ残らず断り、TypeScript も断る (置いた const とその場の両方)', () => {
    const texts: Record<string, string> = {};
    for (const [op, type] of Object.entries(PRIMITIVE_UNARY)) {
      const expr = `${op} x`;
      const placed = fn(`const f = ${expr}; return f();`, `x: ${type}`);
      expect(compile(placed), `置く: ${op}`).toEqual([at(placed, 'f()', PLACED('f', RESULT(op)))]);
      const direct = fn(`return (${expr})();`, `x: ${type}`);
      expect(compile(direct), `その場: ${op}`).toEqual([at(direct, `${op} x)()`, DIRECT(RESULT(op)))]);
      texts[`置く: 単項 ${op}`] = tsFn(`const f = ${expr}; return f();`, `x: ${type}`);
      texts[`その場: 単項 ${op}`] = tsFn(`return (${expr})();`, `x: ${type}`);
    }
    for (const [op, [left, right, params]] of Object.entries(PRIMITIVE_BINARY)) {
      const expr = `${left} ${op} ${right}`;
      const placed = fn(`const f = ${expr}; return f();`, params);
      expect(compile(placed), `置く: ${op}`).toEqual([at(placed, 'f()', PLACED('f', RESULT(op)))]);
      const direct = fn(`return (${expr})();`, params);
      expect(compile(direct), `その場: ${op}`).toEqual([at(direct, `${op} ${right})()`, DIRECT(RESULT(op)))]);
      texts[`置く: 2 項 ${op}`] = tsFn(`const f = ${expr}; return f();`, params);
      texts[`その場: 2 項 ${op}`] = tsFn(`return (${expr})();`, params);
    }
    const codes = tsCodesByName(texts);
    for (const name of Object.keys(texts)) expect(codes[name], name).toEqual(NOT_CALLABLE);
  });

  it('演算子の母集団: 構文が持つ 2 項・単項の演算子は、断る側か通す側のどちらかに 1 つ残らず在る (両方向)', () => {
    // 2 項: 構文解析の表 `BINARY` の綴り。
    const parser = sourceOf('../parser.ts');
    const table = /const BINARY: readonly \(readonly string\[\]\)\[\] = \[([\s\S]*?)\n {2}\];/.exec(parser)?.[1] ?? '';
    const binary = [...table.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
    expect(binary.length).toBeGreaterThanOrEqual(20);
    expect([...binary].sort()).toEqual([...Object.keys(PRIMITIVE_BINARY), ...PASSING_BINARY].sort());
    // 単項: 構文の木の型が名乗る綴り。
    const ast = sourceOf('../ast.ts');
    const union = /kind: 'unary'; readonly op: ([^;]+);/.exec(ast)?.[1] ?? '';
    const unary = [...union.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
    expect([...unary].sort()).toEqual([...Object.keys(PRIMITIVE_UNARY), ...PASSING_UNARY].sort());
  });

  it('断る形は、TypeScript も断る (守りが 2 層になった —— 0.58 までは tsc の 1 層)', () => {
    const texts: Record<string, string> = {};
    for (const [name, form] of Object.entries(REFUSED_CONST)) texts[`const: ${name}`] = tsFn(form.body, form.params, form.top);
    for (const [name, [body, params]] of Object.entries(REFUSED_DIRECT)) texts[`direct: ${name}`] = tsFn(body, params);
    const codes = tsCodesByName(texts);
    for (const name of Object.keys(texts)) expect(codes[name], name).toEqual(NOT_CALLABLE);
  });

  it('★ 別の Mamori の module から `use` で引いた演算の結果の const も呼べない (0.57 と同じ表で運ぶ)', () => {
    const call = 'export fn t() -> unknown {\n  return F();\n}\n';
    const m0 = (head: string, body = call): { path: string; source: string } => mod('m0', head + body);
    const cases: readonly [string, Files, string, string][] = [
      ['負の数', [mod('m1', 'export const F: number = -1;\n'), m0('use { F } from "./m1";\n')], 'F()', PLACED('F', RESULT('-'))],
      ['別名を付けて引く', [mod('m1', 'export const G = 1 + 1;\n'), m0('use { G alias F } from "./m1";\n')], 'F()', PLACED('F', RESULT('+'))],
      [
        '3 つの module をまたぐ別名',
        [mod('m2', 'export const A = 2 * 3;\n'), mod('m1', 'use { A } from "./m2";\nexport const B = A;\n'), m0('use { B alias F } from "./m1";\n')],
        'F()',
        PLACED('F', RESULT('*')),
      ],
      [
        '引いた名前を局所の const へ写して呼ぶ',
        [mod('m1', 'export const F = 1 << 2;\n'), m0('use { F } from "./m1";\n', 'export fn t() -> unknown {\n  const g = F;\n  return g();\n}\n')],
        'g()',
        PLACED('g', RESULT('<<')),
      ],
    ];
    for (const [name, files, token, message] of cases) {
      const last = files[files.length - 1]!;
      expect(diagnose(files), name).toEqual([at(last.source, token, message)]);
    }
  });

  it('断りは呼び出し 1 つにつき 1 回だけ —— 引数と演算の辺の検めも、今までどおり 1 回だけ通る', () => {
    const nested = fn('const f = -1; return f(f());');
    expect(compile(nested)).toEqual([`${FILE}:2:24: ${PLACED('f', RESULT('-'))}`, `${FILE}:2:26: ${PLACED('f', RESULT('-'))}`]);
    const side = fn('return (a + nope)();', 'a: number');
    expect(compile(side)).toEqual([at(side, '+ nope', DIRECT(RESULT('+'))), at(side, 'nope', UNDECLARED('nope'))]);
    const operand = fn('return (-nope)();');
    expect(compile(operand)).toEqual([at(operand, '-nope', DIRECT(RESULT('-'))), at(operand, 'nope', UNDECLARED('nope'))]);
    const args = fn('return (a + 1)(nope);', 'a: number');
    expect(compile(args)).toEqual([at(args, '+ 1', DIRECT(RESULT('+'))), at(args, 'nope', UNDECLARED('nope'))]);
  });

  it('対照: 辺の値を返す演算 (?? / || / &&)・条件の式・演算の中の呼び出し・読む形は、今までどおり受け取る', () => {
    for (const [name, [body, params]] of Object.entries(ACCEPTED)) {
      expect(compile(fn(body, params)), name).toEqual([]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const name of Object.keys(ACCEPTED)) expect(codes[name], name).toEqual([]);
    // 待った先の関数を呼ぶ形 (async の関数の中) も受け取る。
    expect(compile('export async fn t(p: Promise<() => number>) -> Promise<number> {\n  const f = await p;\n  return f();\n}\n')).toEqual([]);
    expect(compile('export async fn t(p: Promise<() => number>) -> Promise<number> {\n  return (await p)();\n}\n')).toEqual([]);
  });

  it('対照 (測って残した形): let・辺の値を返す演算・型で数と分かる名前を呼ぶ形は、Mamori は今も受け取り、TypeScript が断る', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body, params, top]]) => [name, tsFn(body, params, top)])));
    for (const [name, [body, params, top, expected]] of Object.entries(LEFT_TO_TSC)) {
      expect(compile(fn(body, params, top)), name).toEqual([]);
      expect(codes[name], name).toEqual(expected);
    }
  });
});
