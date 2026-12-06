import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.69 —— 型を書かずに字面を置いた const を、辺・枝に置いても読む** (2026-12-02 · MG-109 · 穴ではなく、守りの層を広げる周)。
 *
 * 0.66 は型を関数にならない型と宣言した名前を `||` / `??` / `&&` / 条件の式の辺・枝に置いた形を断ったが、型を書いていない const は
 * 型の表に載らず「分からない」側へ倒れていた。そのため `const n = 1; (n || 1)()`・`const n = 1; (n || g)()`・`const s = ""; (s ?? g)()` を
 * 受け取り、生成物を tsc が 2349 で断っていた (MG-106 の節の残り)。名前を直に呼ぶ形 (`const n = 1; n()`) は 0.58 から断っている。
 *
 * 0.69 は、型を書かずに字面を置いた const に TypeScript が付ける型 (`1` / `""` / `true` / `null` / `-1`) を型の表へ足す。その別名
 * (`const m = n;`) と、型を関数にならない型と宣言した名前の別名も同じ型を持つ。const は入れ直せず、絞り込んでもこの型は変わらない
 * (`if (n)` の中でも `1`) ので、型の絞り込みを追わない検査器のままでも、TypeScript が通す形を断らない。
 * `~0` / `-(-1)` は TypeScript が `number` へ広げるので、0.69 は読まなかった (0.71 · MG-111 から `number` として読んで断る —— mamoriV71.test.ts)。`let` は 0.69 では読まなかった (0.72 · MG-112 から、広げた型 `number` / `string` で読んで断る —— mamoriV72.test.ts)。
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
const MIXED = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const G = 'g: () => number, h: () => number';

/** 0.69 で断る形 —— [本体, 引数, 断りの場所の綴り (最後の出現), 断り]。TypeScript はどれも「呼べない」と言う。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '数の字面を置いた const と数の ||': ['const n = 1; return (n || 1)();', '', '|| 1', NF('どちらの辺も関数にならない `||` ')],
  '数の字面を置いた const と数の ??': ['const n = 1; return (n ?? 1)();', '', '?? 1', NF('どちらの辺も関数にならない `??` ')],
  '0 でない数の字面を置いた const が左辺の || (必ず左辺)': ['const n = 1; return (n || g)();', G, '|| g', NF('左辺が必ず真の `||` ')],
  '空の文字列を置いた const が左辺の ?? (null にならない)': ['const s = ""; return (s ?? g)();', G, '?? g', NF('左辺が null / undefined にならない `??` ')],
  '負の数の字面を置いた const が左辺の ||': ['const n = -1; return (n || g)();', G, '|| g', NF('左辺が必ず真の `||` ')],
  'true を置いた const が左辺の ||': ['const tr = true; return (tr || g)();', G, '|| g', NF('左辺が必ず真の `||` ')],
  'false を置いた const が左辺の && (必ず左辺)': ['const f = false; return (f && g)();', G, '&& g', NF('左辺が必ず偽の `&&` ')],
  '0 を置いた const が右辺の && (右辺が関数でない)': ['const z = 0; return (g && z)();', G, '&& z', NF('右辺が関数にならない `&&` ')],
  '字面を置いた const を両枝に持つ条件の式': ['const n = 1; const s = "a"; return (c ? n : s)();', `${G}, c: boolean`, '?', NF('どちらの枝も関数にならない条件の式')],
  '字面を置いた const と関数を枝に持つ条件の式 (混ざる)': ['const n = 1; return (c ? n : g)();', `${G}, c: boolean`, '?', MIXED_COND()],
  '字面を置いた const の別名が左辺の ||': ['const n = 1; const m = n; return (m || 2)();', '', '|| 2', NF('どちらの辺も関数にならない `||` ')],
  '型を数と宣言した名前の別名 (型を書かない const) が左辺の ||': ['const m = a; return (m || g)();', `${G}, a: number`, '|| g', MIXED('||')],
  '0 を置いた const が左辺の ?? (0 は null でないので ?? を越え、&& で残る)': ['const z = 0; return ((z ?? 1) && g)();', G, '&& g', NF('左辺が必ず偽の `&&` ')],
};
function MIXED_COND(): string {
  return '[M6] 関数にならない値が混ざる条件の式の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)';
}

/** 対照 —— TypeScript も呼ぶ形を断らない。[本体, 引数]。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '0 を置いた const が左辺の || (必ず右辺 = 関数)': ['const n = 0; return (n || g)();', G],
  '1 を置いた const が左辺の && (必ず右辺 = 関数)': ['const n = 1; return (n && g)();', G],
  'null を置いた const が左辺の ?? (必ず右辺)': ['const z = null; return (z ?? g)();', G],
  'undefined を置いた const が左辺の ??': ['const z = undefined; return (z ?? g)();', G],
  '空の文字列を置いた const が左辺の || (必ず右辺)': ['const s = ""; return (s || g)();', G],
  '関数を写した const が左辺の ||': ['const f = g; return (f || h)();', G],
  // (0.72 · MG-112 で直した —— 型を書かずに数を置いた let は、TypeScript が広げた型 `number` で読んで断る · mamoriV72.test.ts) 'let に字面を入れた名前が左辺の ||'
};

/** 差分の母集団 —— 型を書かずに字面を置いた const と、その別名を辺・枝に置く。 */
const DECLS = 'const k1 = 1; const k0 = 0; const kneg = -1; const ks = ""; const ka = "a"; const kt = true; const kf = false; const kz = null; const ku = undefined; const km = k1; const kd = n; const kx = 0x10;';
const LEAVES: readonly string[] = ['k1', 'k0', 'kneg', 'ks', 'ka', 'kt', 'kf', 'kz', 'ku', 'km', 'kd', 'kx', 'g', 'n', '1', '0', 'null'];
const SHAPES: readonly string[] = [
  '((X) || g)()', '((X) && g)()', '((X) ?? g)()', '((X) || 1)()', '((X) ?? 1)()', '((X) && 1)()', '(c ? (X) : g)()', '(c ? (X) : 1)()',
  '(g || (X))()', '(g && (X))()', '(((X) ?? 0) && g)()', '(((X) && g) ?? h)()',
];
const DIFF_PARAMS = 'g: () => number, h: () => number, c: boolean, n: number | null';

describe('Mamori 0.69: 型を書かずに字面を置いた const を、辺・枝に置いても読む (MG-109)', () => {
  it('★ 字面を置いた const を辺・枝に置いた形を、場所と全文つきで断る', () => {
    for (const [name, [body, params, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body, params);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
  });

  it('断る形はどれも、TypeScript も「呼べない」と言う', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(REFUSED).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const name of Object.keys(REFUSED)) expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(true);
  });

  it('★ 対照: 結果が関数に決まる形・null を置いた const は受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, [body, params]] of Object.entries(ACCEPTED)) expect(compile(fn(body, params)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const name of Object.keys(ACCEPTED)) expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(false);
    // 0.69 は let を読まなかった (入れ直せる) —— TypeScript は let の字面を `number` へ広げ、入れ直しても型を変えない。0.72 (MG-112) はその型で読んで断る。
    expect(compile(fn('let n = 1; n = 1; return (n || g)();', G))).not.toEqual([]);
  });

  it('★ 綴りに起こせない数は、検査器が読まない (~0 / -(-1) は 0.71 · MG-111 から number として読んで断る)', () => {
    // 綴りに起こせない数 (`100000000000000000000000` は `1e+23`) は読まない (分からない側 —— 型の分からない項として通す)。
    expect(compile(fn('const n = 100000000000000000000000; return (n || g)();', G))).toEqual([]);
    // 0.69 は `~0` / `-(-1)` も読まなかった —— TypeScript は number へ広げ、0.71 はその型で読む (0 かもしれないので、`||` の結果に関数にならない値が混ざる)。
    expect(compile(fn('const n = ~0; return (n || g)();', G))).not.toEqual([]);
    expect(compile(fn('const n = -(-1); return (n || g)();', G))).not.toEqual([]);
  });

  it('★ 直下の const も読む —— 関数の中の辺と、後ろの const の初期値', () => {
    const inFn = 'const N = 1;\nexport fn t() -> unknown {\n  return (N || 2)();\n}\n';
    expect(compile(inFn)).toEqual([at(inFn, '|| 2', NF('どちらの辺も関数にならない `||` '))]);
    const inInit = 'const N = 1;\nconst M = N;\nconst F = (M || 2);\nexport fn t() -> unknown {\n  return F();\n}\n';
    expect(compile(inInit)).toEqual([at(inInit, 'F()', '[M6] F は呼べません —— どちらの辺も関数にならない `||` の結果を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)')]);
    // 直下の別名 (`const M = N;`) を関数の中の辺に置く形も読む。
    const alias = 'const N = 1;\nconst M = N;\nexport fn t() -> unknown {\n  return (M || 2)();\n}\n';
    expect(compile(alias)).toEqual([at(alias, '|| 2', NF('どちらの辺も関数にならない `||` '))]);
    const zero = 'const N = 0;\nexport fn t(g: () => number) -> unknown {\n  return (N || g)();\n}\n';
    expect(compile(zero)).toEqual([]);
  });

  it('★ 型を書いた const は、宣言した型で読む —— 字面の型を推さない (局所・直下・直下の初期値)', () => {
    // 宣言した型が unknown なら、字面を置いても「分からない」側のまま (今までどおり tsc に任せる)。
    expect(compile(fn('const n: unknown = 1; return (n || 2)();'))).toEqual([]);
    // 関数を含む和 (混ざる和) は、0.85 (MG-125) から初期値で絞って読む —— n は宣言した項の number に絞られる (TypeScript も 2349 で断る)。
    const mixed = fn('const n: number | (() => number) = 1; return (n || 2)();');
    expect(compile(mixed)).toEqual([at(mixed, '|| 2', NF('どちらの辺も関数にならない `||` '))]);
    expect(compile('const N: unknown = 1;\nexport fn t() -> unknown {\n  return (N || 2)();\n}\n')).toEqual([]);
    expect(compile('const N: unknown = 1;\nconst F = (N || 2);\nexport fn t() -> unknown {\n  return F();\n}\n')).toEqual([]);
    // 対照: 型を書かなければ同じ形を断る (unknown の 3 つが通るのは、型を書いたから)。
    expect(compile(fn('const n = 1; return (n || 2)();'))).not.toEqual([]);
  });

  it('★ 差分: 字面を置いた const とその別名を辺・枝に置いた母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const forms = LEAVES.flatMap((x) => SHAPES.map((sh) => sh.replaceAll('X', x)));
    const refusedByMamori = forms.filter((f) => compile(fn(`${DECLS} return ${f};`, DIFF_PARAMS)).some((d) => d.includes('呼べません')));
    const codes = tsCodesByName(Object.fromEntries(refusedByMamori.map((f) => [f, tsFn(`${DECLS} return ${f};`, DIFF_PARAMS)])));
    const falseRefusals = refusedByMamori.filter((f) => !(codes[f] ?? []).some((c) => TS_UNCALLABLE.includes(c)));
    expect(falseRefusals).toEqual([]);
    // 字面を置いた const を辺・枝に置いた形のうち、断る形が十分に在る (0.68 では 0 —— どれも型の分からない項として通っていた)。
    const constForms = refusedByMamori.filter((f) => /\bk[a-z0-9]+\b/.test(f));
    expect(forms.length).toBe(LEAVES.length * SHAPES.length);
    expect(constForms.length).toBeGreaterThanOrEqual(60);
    expect(forms.length - refusedByMamori.length).toBeGreaterThanOrEqual(40);
  });
});
