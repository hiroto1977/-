import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.71 —— 型を書かずに演算の結果を置いた const を、TypeScript が付ける型で読む** (2026-12-03 · MG-111 · 穴ではなく、守りの層を広げる周)。
 *
 * 0.69 は、型を書かずに**字面**を置いた const (`const n = 1;`) を辺・枝に置いた形を読むようにしたが、**演算の結果**を置いた const
 * (`const n = ~0;` / `const n = a - b;` / `const lt = a < b;`) は「分からない」側へ倒していた —— `const n = ~0; return (n || g)();` を受け取り、
 * 生成物を tsc が 2349 で断っていた。
 *
 * TypeScript は演算の結果を**値ではなく型で**読む (2026-12-03 に tsc で測った · 37 の初期値 × 8 つの形):
 * - 単項の `-` / `~` と、`+` を除く算術・ビットの 2 項 → `number` (相手が bigint なら `bigint`・相手が `any` でも数) —— `~0` は -1 だが、型は 0 かもしれない `number`。
 * - 比べ (`===` / `!==` / `<` / `>` / `<=` / `>=`) と `instanceof` / `in` → `boolean` (TypeScript は比べを畳まない)。
 * - `typeof x` → 8 つの文字列の字面の和 (どれも空でない —— 必ず真)。
 * 0.71 はこの型を、型を書かない const (局所・直下・その別名) に付けて辺・枝で読む。**読まない**物: `!` (相手の型で `true` / `false` / `boolean` に分かれる)・
 * `+` (相手が `any` なら `any`)・数の字面に直に付けた `-` (字面の型 —— 0.69)・`let` (0.71 は読まなかった —— 0.72 · MG-112 から同じ型で読む)。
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
const P = 'g: () => number, h: () => number, a: number, b: number, c: boolean, e: unknown, o: Record<string, number>';

/** 断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  '~0 を置いた const が左辺の || (値は -1 だが、型は number —— 0 かもしれない)': ['const n = ~0; return (n || g)();', '|| g', MIXED(OP('||'))],
  '-(-1) を置いた const が左辺の && (型は number)': ['const n = -(-1); return (n && g)();', '&& g', MIXED(OP('&&'))],
  '~0xFFFFFFFF (値は 0) を置いた const が左辺の || (値で読めば右辺だが、型は number)': ['const n = ~0xFFFFFFFF; return (n || g)();', '|| g', MIXED(OP('||'))],
  '引き算の結果を置いた const が左辺の ?? (number は null にならない —— 必ず左辺)': ['const n = a - b; return (n ?? g)();', '?? g', NF('左辺が null / undefined にならない `??` ')],
  '名前に付けた - の結果を置いた const が左辺の ||': ['const n = -a; return (n || g)();', '|| g', MIXED(OP('||'))],
  '比べの結果を置いた const が左辺の || (boolean —— true が残る)': ['const lt = a < b; return (lt || g)();', '|| g', MIXED(OP('||'))],
  '比べの結果を置いた const が左辺の && (boolean —— false が残る)': ['const lt = a < b; return (lt && g)();', '&& g', MIXED(OP('&&'))],
  '比べの結果を置いた const が左辺の ?? (boolean は null にならない)': ['const eq = a === b; return (eq ?? g)();', '?? g', NF('左辺が null / undefined にならない `??` ')],
  'typeof の結果を置いた const が左辺の || (必ず真の文字列 —— 必ず左辺)': ['const ty = typeof a; return (ty || g)();', '|| g', NF('左辺が必ず真の `||` ')],
  'typeof の結果を置いた const が左辺の ??': ['const ty = typeof a; return (ty ?? g)();', '?? g', NF('左辺が null / undefined にならない `??` ')],
  '演算の結果を置いた const の別名が左辺の ||': ['const n = ~a; const m = n; return (m || g)();', '|| g', MIXED(OP('||'))],
  '演算の結果を置いた const を中の arrow の辺に置く': ['const n = a * b; const f = () => (n || g)(); return f;', '|| g', MIXED(OP('||'))],
  '演算の結果を置いた const が条件の式の枝': ['const n = a % b; return (c ? n : g)();', '? n : g', MIXED('条件の式')],
  '演算の結果を置いた const が両辺の || (どちらも関数にならない)': ['const n = ~0; return (n || 1)();', '|| 1', NF('どちらの辺も関数にならない `||` ')],
};

/** 対照 —— 受け取り、TypeScript も呼ぶ形を断らない。 */
const ACCEPTED: Readonly<Record<string, string>> = {
  'typeof の結果を置いた const が左辺の && (必ず真 —— 必ず右辺)': 'const ty = typeof a; return (ty && g)();',
  '綴りに起こせない数に直に付けた - (TypeScript は字面の型 —— 必ず真で、&& は必ず右辺)': 'const n = -100000000000000000000000; return (n && g)();',
  '演算の結果を置いた const が右辺で、左辺が関数の || (必ず左辺)': 'const n = ~0; return (g || n)();',
  '演算の結果を置いた const を条件に置く条件の式 (枝はどちらも関数)': 'const lt = a < b; return (lt ? g : h)();',
};

/** まだ読まない形 (受け取る —— 生成物を tsc が断る)。読むと誤る物: `!` は相手の型で true / false / boolean に分かれ、`+` は相手が any なら any。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '! の結果を置いた const': 'const n = !a; return (n || g)();',
  '+ の結果を置いた const': 'const n = a + b; return (n || g)();',
  '辺の値を返す 2 項 (??) の結果を置いた const': 'const n = a ?? b; return (n || g)();',
};

/** 数 (bigint かもしれない) になる 2 項と、真偽になる 2 項 —— 演算子ごとに 1 つずつ見る。 */
const NUMERIC_BINARY: readonly string[] = ['a - b', 'a * b', 'a / b', 'a % b', 'a | b', 'a & b', 'a ^ b', 'a << b', 'a >> b', 'a >>> b'];
const BOOLEAN_BINARY: readonly string[] = ['a === b', 'a !== b', 'a < b', 'a > b', 'a <= b', 'a >= b', 'e instanceof Error', '"a" in o'];

/** 差分の母集団 —— 演算の結果を置いた const と、その別名を辺・枝に置く (局所)。 */
const DECLS = 'const kt = ~0; const kz = ~0xFFFFFFFF; const kn = -(-1); const kneg = -a; const ksub = a - b; const kmul = a * b; const kor = a | b; const klt = a < b; const keq = a === b; const kin = "a" in o; const kio = e instanceof Error; const kty = typeof a; const kbig = -100000000000000000000000; const knot = !a; const kadd = a + b; const km = kt; const kmt = kty; let lt = ~0;';
const LEAVES: readonly string[] = ['kt', 'kz', 'kn', 'kneg', 'ksub', 'kmul', 'kor', 'klt', 'keq', 'kin', 'kio', 'kty', 'kbig', 'knot', 'kadd', 'km', 'kmt', 'lt', 'g', '1', 'null'];
const SHAPES: readonly string[] = [
  '((X) || g)()', '((X) && g)()', '((X) ?? g)()', '((X) || 1)()', '((X) ?? 1)()', '((X) && 1)()', '(c ? (X) : g)()', '(c ? (X) : 1)()',
  '(g || (X))()', '(g && (X))()', '(((X) ?? 0) && g)()', '(((X) && g) ?? h)()', '(X)()',
];

describe('Mamori 0.71: 型を書かずに演算の結果を置いた const を、TypeScript が付ける型で読む (MG-111)', () => {
  it('★ 演算の結果を置いた const を辺・枝に置いた形を、場所と全文つきで断る (TypeScript もどれも「呼べない」と言う)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body, P);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(REFUSED).map(([name, [body]]) => [name, tsFn(body, P)])));
    for (const name of Object.keys(REFUSED)) expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(true);
  });

  it('★ 対照: 結果が関数に決まる形は受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, body] of Object.entries(ACCEPTED)) expect(compile(fn(body, P)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, body]) => [name, tsFn(body, P)])));
    for (const [name, c] of Object.entries(codes)) expect(c.some((x) => TS_UNCALLABLE.includes(x)), `${name}: ${JSON.stringify(c)}`).toBe(false);
  });

  it('★ 演算子ごと: 数になる 2 項は number、真偽になる 2 項は boolean として読む (|| も && も混ざる)', () => {
    for (const init of [...NUMERIC_BINARY, ...BOOLEAN_BINARY]) {
      const or = fn(`const n = ${init}; return (n || g)();`, P);
      expect(compile(or), init).toEqual([at(or, '|| g', MIXED(OP('||')))]);
      const and = fn(`const n = ${init}; return (n && g)();`, P);
      expect(compile(and), init).toEqual([at(and, '&& g', MIXED(OP('&&')))]);
    }
    const codes = tsCodesByName(Object.fromEntries([...NUMERIC_BINARY, ...BOOLEAN_BINARY].map((init) => [init, tsFn(`const n = ${init}; return (n && g)();`, P)])));
    for (const [init, c] of Object.entries(codes)) expect(c.some((x) => TS_UNCALLABLE.includes(x)), `${init}: ${JSON.stringify(c)}`).toBe(true);
  });

  it('★ まだ読まない形 (! / + / 辺の値を返す 2 項) は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body, P)), name).toEqual([]);
    // 0.71 は演算の結果を入れた let も読まなかった —— 0.72 (MG-112) は let にも同じ型を付けて断る (mamoriV72.test.ts)。
    expect(compile(fn('let n = ~0; return (n || g)();', P))).not.toEqual([]);
    // 対照: 同じ形でも、読む演算子なら断る。
    expect(compile(fn('const n = a - b; return (n || g)();', P))).not.toEqual([]);
  });

  it('★ 直下の const も読む —— fn の中の辺と、後ろの const の初期値 (絞りが無いので、fn の中でも同じ型)', () => {
    const inFn = 'const N = ~0;\nexport fn t(g: () => number) -> unknown {\n  return (N || g)();\n}\n';
    expect(compile(inFn)).toEqual([at(inFn, '|| g', MIXED(OP('||')))]);
    const inInit = 'const N = ~0;\nconst F = (N || 2);\nexport fn t() -> unknown {\n  return F();\n}\n';
    expect(compile(inInit)).toEqual([at(inInit, 'F()', '[M6] F は呼べません —— どちらの辺も関数にならない `||` の結果を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)')]);
    // typeof の結果は必ず真 —— `&&` は必ず右辺 (関数) なので、後ろの const は呼べる。
    const typeofInit = 'const N = 1;\nconst T = typeof N;\nfn h() -> number { return 1; }\nconst F = (T && h);\nexport fn t() -> unknown {\n  return F();\n}\n';
    expect(compile(typeofInit)).toEqual([]);
    // 対照: 同じ直下の形でも、typeof の結果が左辺の `??` は必ず左辺 (文字列) —— 呼べない。
    const typeofLeft = 'const N = 1;\nconst T = typeof N;\nfn h() -> number { return 1; }\nconst F = (T ?? h);\nexport fn t() -> unknown {\n  return F();\n}\n';
    expect(compile(typeofLeft)).toEqual([at(typeofLeft, 'F()', '[M6] F は呼べません —— 左辺が null / undefined にならない `??` の結果を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)')]);
    const ts0 = tsCodesByName({
      inFn: 'const N = ~0;\nexport function t(g: () => number): unknown { return (N || g)(); }',
      inInit: 'const N = ~0;\nconst F = (N || 2);\nexport function t(): unknown { return F(); }',
      typeofInit: 'const N = 1;\nconst T = typeof N;\nfunction h(): number { return 1; }\nconst F = (T && h);\nexport function t(): unknown { return F(); }',
    });
    expect((ts0.inFn ?? []).some((c) => TS_UNCALLABLE.includes(c))).toBe(true);
    expect((ts0.inInit ?? []).some((c) => TS_UNCALLABLE.includes(c))).toBe(true);
    expect((ts0.typeofInit ?? []).some((c) => TS_UNCALLABLE.includes(c))).toBe(false);
  });

  it('★ 差分: 演算の結果を置いた const を辺・枝に置いた母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const forms = LEAVES.flatMap((x) => SHAPES.map((sh) => sh.replaceAll('X', x)));
    const refusedByMamori = forms.filter((f) => compile(fn(`${DECLS} return ${f};`, P)).some((d) => d.includes('呼べません')));
    const codes = tsCodesByName(Object.fromEntries(forms.map((f) => [f, tsFn(`${DECLS} return ${f};`, P)])));
    const tsRefuses = (f: string): boolean => (codes[f] ?? []).some((c) => TS_UNCALLABLE.includes(c));
    expect(refusedByMamori.filter((f) => !tsRefuses(f))).toEqual([]);
    expect(forms.length).toBe(LEAVES.length * SHAPES.length);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形も十分に在る。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(120);
    expect(forms.filter((f) => !tsRefuses(f)).length).toBeGreaterThanOrEqual(30);
  });
});
