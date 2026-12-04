import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.72 —— 型を書かずに関数にならない値を置いた let を、TypeScript が付ける型で読む** (2026-12-03 · MG-112 · 穴ではなく、守りの層を広げる周)。
 *
 * 0.69 / 0.71 は、型を書かない **const** に TypeScript が付ける型 (字面の型・演算の結果の型) を辺・枝で読むようにしたが、**let** は
 * 「入れ直せる」として分からない側へ倒していた —— `let n = 1; return (n || g)();` も `let n = 1; return n();` も受け取り、生成物を tsc が 2349 で断っていた。
 *
 * TypeScript は、型を書かない let の型を**初期値で決め、入れ直しでは変えない** (2026-12-03 に tsc で測った · 41 形):
 * - 数・文字列の字面 (`let n = 1;` / `let n = -1;` / `let s = "a";`) → 広げて `number` / `string`。`n = 0` の後も、`if (n)` の中でも `number`。
 * - 数になる演算の結果 (`let n = ~0;` / `let n = a - b;`) → `number` (相手が bigint なら `bigint`)。
 * - `typeof x` → 8 つの文字列の字面の和 (typeof の型は広がらない —— どの項も必ず真なので、入れ直しても真偽は変わらない)。
 * 0.72 はこの型を局所の let に付けて、辺・枝と、直に呼ぶ形 (`n()`)・写した const を呼ぶ形で読む。
 *
 * **読まない**物 (どれも入れた値で型が変わる): `true` / `false` と比べの結果 (`boolean` は入れた値で絞られる —— `let t = false; (t || g)()` を
 * TypeScript は通す)・`null` / `undefined` (型が育つ)・名前を写した let・`!` / `+` の結果。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 関数 1 つの本体に文を置いた Mamori の module。 */
const fn = (body: string, params = ''): string => `export fn t(${params}) -> unknown {\n  ${body}\n}\n`;
/** 同じ形の TypeScript。 */
const tsFn = (body: string, params = ''): string => `export function t(${params}): unknown { ${body} }`;

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り。 */
function at(source: string, token: string, message: string): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${FILE}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

/** TypeScript (厳格モード・本物の lib = ES2022 + DOM) が、綴りごとに付ける診断の番号。1 回の program に全部の綴りを入れて測る。 */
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

const NF = (what: string): string => `[M6] ${what}の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const MIXED = (what: string): string => `[M6] 関数にならない値が混ざる${what}の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const OP = (op: string): string => ` \`${op}\` `;
/** 型を書かない let を直に呼ぶ形の断り。 */
const LET_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— \`${type}\` の値を置いた let で、関数ではありません (TypeScript も断ります)`;
/** その let を写した const を呼ぶ形の断り。 */
const LET_COPY_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— \`${type}\` の値を置いた let を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const TYPEOF = '"string" | "number" | "bigint" | "boolean" | "symbol" | "undefined" | "object" | "function"';
const P = 'g: () => number, h: () => number, a: number, b: number, c: boolean';

/** 断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  '数の字面を置いた let が左辺の || (型は number —— 0 かもしれない)': ['let n = 1; return (n || g)();', '|| g', MIXED(OP('||'))],
  '0 を置いた let が左辺の || (const なら必ず右辺だが、let の型は number)': ['let n = 0; return (n || g)();', '|| g', MIXED(OP('||'))],
  '数の字面を置いた let が左辺の && (0 が残る)': ['let n = 1; return (n && g)();', '&& g', MIXED(OP('&&'))],
  '数の字面を置いた let が左辺の ?? (number は null にならない —— 必ず左辺)': ['let n = 1; return (n ?? g)();', '?? g', NF('左辺が null / undefined にならない `??` ')],
  '負の数の字面を置いた let が条件の式の枝': ['let n = -1; return (c ? n : g)();', '? n : g', MIXED('条件の式')],
  '綴りに起こせない数を置いた let (const は分からない側だが、let の型は number)': ['let n = 100000000000000000000000; return (n || g)();', '|| g', MIXED(OP('||'))],
  '空の文字列を置いた let が左辺の || (型は string —— 空でないかもしれない)': ['let s = ""; return (s || g)();', '|| g', MIXED(OP('||'))],
  '文字列を置いた let が左辺の && (空の文字列が残る)': ['let s = "a"; return (s && g)();', '&& g', MIXED(OP('&&'))],
  '演算の結果を置いた let が左辺の || (0.71 は const だけ)': ['let n = ~0; return (n || g)();', '|| g', MIXED(OP('||'))],
  '引き算の結果を置いた let が左辺の &&': ['let n = a - b; return (n && g)();', '&& g', MIXED(OP('&&'))],
  'typeof の結果を置いた let が左辺の || (必ず真の文字列 —— 必ず左辺)': ['let ty = typeof a; return (ty || g)();', '|| g', NF('左辺が必ず真の `||` ')],
  '入れ直した後も型は変わらない': ['let n = 1; n = 0; return (n || g)();', '|| g', MIXED(OP('||'))],
  '中の arrow の辺に置く': ['let n = 1; const f = () => (n || g)(); return f;', '|| g', MIXED(OP('||'))],
  'その let を写した const が左辺の ||': ['let n = 1; const m = n; return (m || g)();', '|| g', MIXED(OP('||'))],
  '両辺とも関数にならない ||': ['let n = 1; return (n || 1)();', '|| 1', NF('どちらの辺も関数にならない `||` ')],
  '数を置いた let を直に呼ぶ': ['let n = 1; return n();', 'n()', LET_CALL('n', 'number')],
  '文字列を置いた let を直に呼ぶ': ['let s = "a"; return s();', 's()', LET_CALL('s', 'string')],
  '演算の結果を置いた let を直に呼ぶ': ['let n = a - b; return n();', 'n()', LET_CALL('n', 'number | bigint')],
  'typeof の結果を置いた let を直に呼ぶ': ['let ty = typeof a; return ty();', 'ty()', LET_CALL('ty', TYPEOF)],
  '名前に付けた - の結果を置いた let を直に呼ぶ (字面に付けた - と違い、bigint かもしれない)': ['let n = -a; return n();', 'n()', LET_CALL('n', 'number | bigint')],
  '数の字面に付けた ~ の結果を置いた let を直に呼ぶ (字面の型ではなく、演算の結果の型)': ['let n = ~0; return n();', 'n()', LET_CALL('n', 'number | bigint')],
  '入れ直した後に直に呼ぶ': ['let n = 1; n = 2; return n();', 'n()', LET_CALL('n', 'number')],
  'その let を写した const を呼ぶ': ['let n = 1; const m = n; return m();', 'm()', LET_COPY_CALL('m', 'number')],
};

/** 対照 —— 受け取り、TypeScript も呼ぶ形を断らない。 */
const ACCEPTED: Readonly<Record<string, string>> = {
  'typeof の結果を置いた let が左辺の && (必ず真 —— 必ず右辺)': 'let ty = typeof a; return (ty && g)();',
  '数を置いた let が右辺で、左辺が関数の || (必ず左辺)': 'let n = 1; return (g || n)();',
  '数を置いた let を条件に置く条件の式 (枝はどちらも関数)': 'let n = 1; return (n ? g : h)();',
  'false を置いた let が左辺の || (boolean は入れた値で絞られる —— 必ず右辺)': 'let tf = false; return (tf || g)();',
  'true を置いた let が左辺の && (絞られて true —— 必ず右辺)': 'let tt = true; return (tt && g)();',
  'null を置いた let が左辺の ?? (必ず右辺)': 'let z = null; return (z ?? g)();',
  '比べの結果を置いた let へ false を入れ直した後の || (絞られて false)': 'let lt = a < b; lt = false; return (lt || g)();',
  '関数を置いた let を呼ぶ': 'let f = g; return f();',
  '数の字面に付けた ! の結果を置いた let (boolean —— false へ絞られて、|| は必ず右辺)': 'let nf = !1; return (nf || g)();',
  '数の字面に付けた typeof の結果を置いた let が左辺の && (数ではなく、必ず真の文字列)': 'let ty = typeof 0; return (ty && g)();',
};

/** まだ読まない形 (受け取る —— 生成物を tsc が断る)。どれも、入れた値で型が変わるか、写した元の型を広げる規則が要る。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '比べの結果を置いた let (boolean —— 入れ直しで絞られる)': 'let lt = a < b; return (lt || g)();',
  'true を置いた let が左辺の ||': 'let tt = true; return (tt || g)();',
  '! の結果を置いた let': 'let n = !a; return (n || g)();',
  '+ の結果を置いた let': 'let n = a + b; return (n || g)();',
  '名前を写した let': 'let m = a; return (m || g)();',
  '名前を写した let を直に呼ぶ': 'let m = a; return m();',
  '初期値の無い let へ後から数を入れる (型は入れた値で育つ)': 'let n; n = 1; return (n || g)();',
};

/** 差分の母集団 —— 型を書かない let と、その別名を辺・枝に置く (局所)。 */
const DECLS = 'let ln = 1; let lz = 0; let lneg = -1; let lbig = 100000000000000000000000; let ls = ""; let lsa = "a"; let lop = ~0; let lsub = a - b; let lty = typeof a; let lt = true; let lf = false; let lnull = null; let lcmp = a < b; let lnot = !a; let ladd = a + b; let lalias = a; let lfn = g; const cm = ln; const cs = lsa; const cty = lty;';
const LEAVES: readonly string[] = ['ln', 'lz', 'lneg', 'lbig', 'ls', 'lsa', 'lop', 'lsub', 'lty', 'lt', 'lf', 'lnull', 'lcmp', 'lnot', 'ladd', 'lalias', 'lfn', 'cm', 'cs', 'cty', 'g', '1'];
const SHAPES: readonly string[] = [
  '((X) || g)()', '((X) && g)()', '((X) ?? g)()', '((X) || 1)()', '((X) ?? 1)()', '((X) && 1)()', '(c ? (X) : g)()', '(c ? (X) : 1)()',
  '(g || (X))()', '(g && (X))()', '(((X) ?? 0) && g)()', '(((X) && g) ?? h)()', '(X)()',
];

describe('Mamori 0.72: 型を書かずに関数にならない値を置いた let を、TypeScript が付ける型で読む (MG-112)', () => {
  it('★ その let を辺・枝に置いた形と、直に呼ぶ形を、場所と全文つきで断る (TypeScript もどれも「呼べない」と言う)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body, P);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(REFUSED).map(([name, [body]]) => [name, tsFn(body, P)])));
    for (const name of Object.keys(REFUSED)) expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(true);
  });

  it('★ 対照: 結果が関数に決まる形と、入れた値で絞られる let は受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, body] of Object.entries(ACCEPTED)) expect(compile(fn(body, P)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, body]) => [name, tsFn(body, P)])));
    for (const [name, c] of Object.entries(codes)) expect(c.some((x) => TS_UNCALLABLE.includes(x)), `${name}: ${JSON.stringify(c)}`).toBe(false);
  });

  it('★ まだ読まない形 (boolean / ! / + / 名前を写した let) は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body, P)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const codes = tsCodesByName(Object.fromEntries(Object.entries(NOT_READ).map(([name, body]) => [name, tsFn(body, P)])));
    for (const [name, c] of Object.entries(codes)) expect(c.some((x) => TS_UNCALLABLE.includes(x)), `${name}: ${JSON.stringify(c)}`).toBe(true);
    // 対照: 同じ形でも、読む初期値なら断る。
    expect(compile(fn('let n = a - b; return (n || g)();', P))).not.toEqual([]);
  });

  it('★ 型を書いた let・初期値の無い let は、今までどおり宣言した型で読む (この周の読み方に入らない)', () => {
    // 型を書いた let は 0.65 / 0.66 の断り (宣言した型) のまま。
    const typed = fn('let n: number = 1; return n();', P);
    expect(compile(typed)).toEqual([at(typed, 'n()', '[M6] n は呼べません —— 型を `number` と宣言した名前で、関数ではありません (TypeScript も断ります)')]);
    // 関数の型を書いた let へ後から入れる形は呼べる。
    expect(compile(fn('let f: () => number = g; f = h; return f();', P))).toEqual([]);
  });

  it('★ 差分: 型を書かない let を辺・枝に置いた母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const forms = LEAVES.flatMap((x) => SHAPES.map((sh) => sh.replaceAll('X', x)));
    const refusedByMamori = forms.filter((f) => compile(fn(`${DECLS} return ${f};`, P)).some((d) => d.includes('呼べません')));
    const codes = tsCodesByName(Object.fromEntries(forms.map((f) => [f, tsFn(`${DECLS} return ${f};`, P)])));
    const tsRefuses = (f: string): boolean => (codes[f] ?? []).some((c) => TS_UNCALLABLE.includes(c));
    expect(refusedByMamori.filter((f) => !tsRefuses(f))).toEqual([]);
    expect(forms.length).toBe(LEAVES.length * SHAPES.length);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形も十分に在る。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(100);
    expect(forms.filter((f) => !tsRefuses(f)).length).toBeGreaterThanOrEqual(30);
  });
});
