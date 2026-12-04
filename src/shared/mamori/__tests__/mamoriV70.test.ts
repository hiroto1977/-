import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.70 —— 和の型と宣言した const / let を、TypeScript と同じく初期値で絞って読む** (2026-12-03 · MG-110 · 穴ではなく、厳しすぎた所を直す周)。
 *
 * 0.66〜0.69 は、型を関数にならない型と宣言した名前を辺・枝に置いた形を、**宣言した型**で読んで断っていた。ところが TypeScript は、和の型
 * (`boolean` = `true | false`・`number | null` ほか) と宣言した変数を**初期値で絞る** —— `const b: boolean = true;` の後の b は `true`、
 * `const T: number | null = null;` の後の T は `null` である。そのため `const b: boolean = true; return (b && g)();` (TypeScript は g と読んで通す) を
 * 「関数にならない値が混ざる」と断っていた (厳しすぎる側 —— 守りの穴ではないが、正しいプログラムを書けなかった)。
 *
 * 0.70 は TypeScript の絞り方に合わせる (2026-12-03 に tsc で測った):
 * - 局所の const は、初期値で絞った型で読む (中の arrow からも —— TypeScript は const の絞りを閉包へ運ぶ)。
 * - 局所の let は、入れ直しで型が変わるので読まない (分からない側 —— 断らずに tsc に任せる)。
 * - 直下の名前は、直下の初期値と直下の arrow の中では絞った型 (let は分からない)、**このモジュールの fn の本体の中では宣言した型**で読む
 *   (TypeScript は巻き上げられる関数の中では外の名前を絞らない —— 2349 で断る)。
 * - 引数は絞らない (宣言した型のまま —— TypeScript も絞らない)。名前を直に呼ぶ形 (`b()`) は、どの項も関数にならないので今までどおり断る。
 * あわせて、型を書いた直下の const を fn の中の辺・枝に置いた形 (`const T: number = 2;` の `(T || 1)()`) も宣言した型で読む (0.69 まで分からない側だった)。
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



/** 0.69 まで断っていて、0.70 で受け取る形 —— [本体, 引数]。TypeScript はどれも通す (初期値で絞るので)。 */
const NOW_ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  'true を入れた boolean の const が左辺の && (絞ると true —— 必ず右辺)': ['const b: boolean = true; return (b && g)();', G],
  'false を入れた boolean の const が左辺の || (絞ると false —— 必ず右辺)': ['const b: boolean = false; return (b || g)();', G],
  'null を入れた number | null の const が左辺の ?? (絞ると null)': ['const T: number | null = null; return (T ?? g)();', G],
  'undefined を入れた string | undefined の const が左辺の ??': ['const T: string | undefined = undefined; return (T ?? g)();', G],
  '絞った const の別名が左辺の ?? (別名も絞った型を持つ)': ['const T: number | null = null; const m = T; return (m ?? g)();', G],
  '絞った const を中の arrow の辺に置く (const の絞りは閉包へ運ばれる)': ['const b: boolean = true; const f = () => (b && g)(); return f;', G],
  'boolean の let が左辺の && (入れ直しで変わる —— 分からない側)': ['let b: boolean = true; return (b && g)();', G],
  'number | null の let が左辺の ?? (分からない側)': ['let T: number | null = null; return (T ?? g)();', G],
  'true を入れた boolean の let に false を入れ直して左辺の || (入れ直した後は false —— 初期値で絞ると誤る)': ['let b: boolean = true; b = false; return (b || g)();', G],
};

/** 0.70 でも断る形 —— [本体, 引数, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う。 */
const STILL_REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '0 を入れた number | null の const が左辺の || (絞ると number —— 字面の 0 ではない)': ['const T: number | null = 0; return (T || g)();', G, '|| g', MIXED('||')],
  '"a" を入れた string | null の const が左辺の || (絞ると string)': ['const T: string | null = "a"; return (T || g)();', G, '|| g', MIXED('||')],
  'boolean の引数が左辺の && (引数は絞らない)': ['return (p && g)();', `${G}, p: boolean`, '&& g', MIXED('&&')],
  '絞った boolean の const を直に呼ぶ (どの項も関数にならない)': ['const b: boolean = true; return b();', G, 'b()', '[M6] b は呼べません —— true の字面を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)'],
  'true を入れた boolean の const が左辺の || (絞ると true —— 必ず左辺)': ['const b: boolean = true; return (b || g)();', G, '|| g', NF('左辺が必ず真の `||` ')],
  "'a' (単引用符) を入れた string | null の const が左辺の || (絞ると string)": ["const T: string | null = 'a'; return (T || g)();", G, '|| g', MIXED('||')],
  'false を入れた boolean の const が左辺の && (絞ると false —— 必ず左辺)': ['const b: boolean = false; return (b && g)();', G, '&& g', NF('左辺が必ず偽の `&&` ')],
  'undefined を入れた void | number の const が右辺の && (絞ると void)': ['const T: void | number = undefined; return (g && T)();', G, '&& T', NF('右辺が関数にならない `&&` ')],
  '-1 を入れた -1 | null の const が左辺の ?? (型の綴りの数は `- 1` —— 空白を外して比べる)': ['const T: -1 | null = -1; return (T ?? g)();', G, '?? g', NF('左辺が null / undefined にならない `??` ')],
  '1000 を入れた 1_000 | null の const が左辺の ?? (桁区切りを外して比べる)': ['const T: 1_000 | null = 1000; return (T ?? g)();', G, '?? g', NF('左辺が null / undefined にならない `??` ')],
  '1 を入れた void | number の const が左辺の ?? (絞ると number —— void の項は undefined だけが入る)': ['const T: void | number = 1; return (T ?? g)();', G, '?? g', NF('左辺が null / undefined にならない `??` ')],
  '1 を入れた number | null の const が左辺の ?? (絞ると number —— null の項は残さない)': ['const T: number | null = 1; return (T ?? g)();', G, '?? g', NF('左辺が null / undefined にならない `??` ')],
  'null を入れた number | null の const が右辺の && (右辺が関数でない)': ['const T: number | null = null; return (g && T)();', G, '&& T', NF('右辺が関数にならない `&&` ')],
};

/** 直下の名前 —— [Mamori の module, TypeScript の module, 断りの場所の綴り (無ければ受け取る), 断り]。 */
const MODULE_CASES: Readonly<Record<string, readonly [string, string, string | null, string]>> = {
  '直下の boolean の const を fn の中の辺に置く (fn の中では絞らない —— 宣言した型)': [
    'const T: boolean = true;\nexport fn t(g: () => number) -> unknown {\n  return (T && g)();\n}\n',
    'const T: boolean = true;\nexport function t(g: () => number): unknown { return (T && g)(); }', '&& g', MIXED('&&')],
  '直下の boolean の let を fn の中の辺に置く (宣言した型)': [
    'let T: boolean = true;\nexport fn t(g: () => number) -> unknown {\n  return (T && g)();\n}\n',
    'let T: boolean = true;\nexport function t(g: () => number): unknown { return (T && g)(); }', '&& g', MIXED('&&')],
  '直下の number | null の const を fn の中の arrow の辺に置く (fn の中なので宣言した型)': [
    'const T: number | null = null;\nexport fn t(g: () => number) -> unknown {\n  const f = () => (T ?? g)();\n  return f;\n}\n',
    'const T: number | null = null;\nexport function t(g: () => number): unknown { const f = () => (T ?? g)(); return f; }', '?? g', MIXED('??')],
  '直下の boolean の const をクラスの構築子の super の引数の辺に置く (構築子の中では絞らない —— 宣言した型)': [
    'const T: boolean = true;\nexport class E extends Error {\n  constructor(g: () => string) {\n    super((T && g)());\n  }\n}\n',
    'const T: boolean = true;\nexport class E extends Error { constructor(g: () => string) { super((T && g)()); } }', '&& g', MIXED('&&')],
  '直下の number | null の const を直下の arrow の辺に置く (直下では 1 で絞って number —— 断る)': [
    'const V: number | null = 1;\nfn h() -> number { return 1; }\nexport const b = () => (V ?? h)();\n',
    'const V: number | null = 1;\nfunction h(): number { return 1; }\nexport const b = () => (V ?? h)();', '?? h', NF('左辺が null / undefined にならない `??` ')],
  '直下の boolean の let を直下の arrow で入れ直してから辺に置く (初期値で絞ると誤る —— 受け取る)': [
    'let U: boolean = true;\nfn h() -> number { return 1; }\nexport const a = () => {\n  U = false;\n  return (U || h)();\n};\n',
    'let U: boolean = true;\nfunction h(): number { return 1; }\nexport const a = () => { U = false; return (U || h)(); };', null, ''],
  '型を数と書いた直下の const を fn の中の辺に置く (0.69 まで分からない側)': [
    'const T: number = 2;\nexport fn t() -> unknown {\n  return (T || 1)();\n}\n',
    'const T: number = 2;\nexport function t(): unknown { return (T || 1)(); }', '|| 1', NF('どちらの辺も関数にならない `||` ')],
  '直下の boolean の const を直下の arrow の辺に置く (直下では絞る —— 受け取る)': [
    'const T: boolean = true;\nfn h() -> number { return 1; }\nexport const a = () => (T && h)();\n',
    'const T: boolean = true;\nfunction h(): number { return 1; }\nexport const a = () => (T && h)();', null, ''],
  '直下の boolean の let を直下の arrow の辺に置く (直下の let は分からない側 —— 受け取る)': [
    'let T: boolean = true;\nfn h() -> number { return 1; }\nexport const a = () => (T && h)();\n',
    'let T: boolean = true;\nfunction h(): number { return 1; }\nexport const a = () => (T && h)();', null, ''],
  '直下の boolean の let を直下の初期値で呼ぶ形の辺に置く (受け取る)': [
    'let T: boolean = true;\nfn h() -> number { return 1; }\nconst F = (T && h);\nexport fn t() -> unknown {\n  return F();\n}\n',
    'let T: boolean = true;\nfunction h(): number { return 1; }\nconst F = (T && h);\nexport function t(): unknown { return F(); }', null, ''],
  '直下の number | null の let の別名を fn の中の辺に置く (直下で絞った型の別名 —— 受け取る)': [
    'let L: number | null = null;\nconst M = L;\nexport fn t(g: () => number) -> unknown {\n  return (M ?? g)();\n}\n',
    'let L: number | null = null;\nconst M = L;\nexport function t(g: () => number): unknown { return (M ?? g)(); }', null, ''],
  '直下の number | null の const を直下の初期値の辺に置く (絞ると null —— 受け取る)': [
    'const T: number | null = null;\nfn h() -> number { return 1; }\nconst F = (T ?? h);\nexport fn t() -> unknown {\n  return F();\n}\n',
    'const T: number | null = null;\nfunction h(): number { return 1; }\nconst F = (T ?? h);\nexport function t(): unknown { return F(); }', null, ''],
  '直下の number | null の const を直下の初期値の辺に置く (絞ると number —— 断る)': [
    'const T: number | null = 1;\nfn h() -> number { return 1; }\nconst F = (T ?? h);\nexport fn t() -> unknown {\n  return F();\n}\n',
    'const T: number | null = 1;\nfunction h(): number { return 1; }\nconst F = (T ?? h);\nexport function t(): unknown { return F(); }', 'F()', '[M6] F は呼べません —— 左辺が null / undefined にならない `??` の結果を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)'],
  '字面でない初期値の和の型の const を直下の初期値の辺に置く (宣言した型のまま —— どちらの辺も関数にならない)': [
    'const A: number | null = 1;\nconst T: number | null = A;\nconst F = (T || 1);\nexport fn t() -> unknown {\n  return F();\n}\n',
    'const A: number | null = 1;\nconst T: number | null = A;\nconst F = (T || 1);\nexport function t(): unknown { return F(); }', 'F()', '[M6] F は呼べません —— どちらの辺も関数にならない `||` の結果を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)'],
  '直下の number | null の let を直下の初期値の辺に置く (宣言した型 —— どちらの辺も関数にならない)': [
    'let T: number | null = 1;\nconst F = (T || 1);\nexport fn t() -> unknown {\n  return F();\n}\n',
    'let T: number | null = 1;\nconst F = (T || 1);\nexport function t(): unknown { return F(); }', 'F()', '[M6] F は呼べません —— どちらの辺も関数にならない `||` の結果を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)'],
};

/** 差分の母集団 —— 和の型と宣言した const / let と、その別名を辺・枝に置く (局所)。 */
const DECLS = 'const b1: boolean = true; const b0: boolean = false; const un: number | null = null; const u0: number | null = 0; const us: string | null = "a"; const uu: string | undefined = undefined; const uf: false | 1 = 1; const ux: number | null = g(); let lb: boolean = true; let ln: number | null = null; const al = un; const nb: number = 1;';
const LEAVES: readonly string[] = ['b1', 'b0', 'un', 'u0', 'us', 'uu', 'uf', 'ux', 'lb', 'ln', 'al', 'nb', 'p', 'g', '1', 'null'];
const SHAPES: readonly string[] = [
  '((X) || g)()', '((X) && g)()', '((X) ?? g)()', '((X) || 1)()', '((X) ?? 1)()', '((X) && 1)()', '(c ? (X) : g)()', '(c ? (X) : 1)()',
  '(g || (X))()', '(g && (X))()', '(((X) ?? 0) && g)()', '(((X) && g) ?? h)()', '(X)()',
];
const DIFF_PARAMS = 'g: () => number, h: () => number, c: boolean, p: boolean';

describe('Mamori 0.70: 和の型と宣言した const / let を、TypeScript と同じく初期値で絞って読む (MG-110)', () => {
  it('★ 0.69 まで断っていた形を受け取り、TypeScript もどれも通す', () => {
    for (const [name, [body, params]] of Object.entries(NOW_ACCEPTED)) expect(compile(fn(body, params)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(NOW_ACCEPTED).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const [name, c] of Object.entries(codes)) expect(c.some((x) => TS_UNCALLABLE.includes(x)), `${name}: ${JSON.stringify(c)}`).toBe(false);
  });

  it('★ 絞っても関数にならない形・引数・直に呼ぶ形は、場所と全文つきで今までどおり断る', () => {
    for (const [name, [body, params, token, message]] of Object.entries(STILL_REFUSED)) {
      const src = fn(body, params);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(STILL_REFUSED).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const name of Object.keys(STILL_REFUSED)) expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(true);
  });

  it('★ 直下の名前: 直下と直下の arrow では絞り、fn の本体の中では宣言した型で読む (TypeScript と同じ)', () => {
    const tsCodes = tsCodesByName(Object.fromEntries(Object.entries(MODULE_CASES).map(([name, [, tsSrc]]) => [name, tsSrc])));
    for (const [name, [src, , token, message]] of Object.entries(MODULE_CASES)) {
      expect(compile(src), name).toEqual(token === null ? [] : [at(src, token, message)]);
      expect((tsCodes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(tsCodes[name])}`).toBe(token !== null);
    }
  });

  it('★ 直下の let は初期値で絞らない —— 入れ直せるので分からない側 (断らずに tsc に任せる)', () => {
    const top = (decl: string): string => `${decl} T: boolean = false;\nfn h() -> number { return 1; }\nexport const a = () => (T && h)();\n`;
    // 初期値 (false) で絞って読むと `false && h` で断ることになるが、let は絞らない (TypeScript は arrow の中で宣言した型 boolean に戻して断る —— 生成物を tsc が断る)。
    expect(compile(top('let'))).toEqual([]);
    // 対照: const は直下で初期値に絞って読む —— 同じ形を断る。
    expect(compile(top('const'))).not.toEqual([]);
  });

  it('★ 初期値が字面でない和の型の const は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    expect(compile(fn('const T: number | null = g(); return (T ?? g)();', G))).toEqual([]);
    // 宣言した型のどの項にも入らない初期値 (TypeScript は宣言を断る) も、分からない側。
    expect(compile(fn('const T: number | null = "a"; return (T ?? g)();', G))).toEqual([]);
    // 対照: 字面を入れれば絞った型で読む。
    expect(compile(fn('const T: number | null = 1; return (T ?? g)();', G))).not.toEqual([]);
  });

  it('★ 数の項は値で、undefined は void の項へ、文字列は string の項へ入る', () => {
    // 宣言した字面の項と同じ値の数 (`0x10` は 16) は、その項へ絞る —— 絞ると 16 (真) で、`||` は必ず左辺。
    const src = fn('const T: 16 | null = 0x10; return (T || g)();', G);
    expect(compile(src)).toEqual([at(src, '|| g', NF('左辺が必ず真の `||` '))]);
    // undefined を void | number へ入れると void (必ず null) —— `??` は必ず右辺。
    expect(compile(fn('const T: void | number = undefined; return (T ?? g)();', G))).toEqual([]);
    // 文字列は string の項へ —— 空でない字面を入れても string に絞るので、`||` は決まらない (混ざる)。
    const str = fn('const T: string | null = "a"; return (T || g)();', G);
    expect(compile(str)).toEqual([at(str, '|| g', MIXED('||'))]);
  });

  it('★ 差分: 和の型の const / let を辺・枝に置いた母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const forms = LEAVES.flatMap((x) => SHAPES.map((sh) => sh.replaceAll('X', x)));
    const refusedByMamori = forms.filter((f) => compile(fn(`${DECLS} return ${f};`, DIFF_PARAMS)).some((d) => d.includes('呼べません')));
    const codes = tsCodesByName(Object.fromEntries(forms.map((f) => [f, tsFn(`${DECLS} return ${f};`, DIFF_PARAMS)])));
    const tsRefuses = (f: string): boolean => (codes[f] ?? []).some((c) => TS_UNCALLABLE.includes(c));
    expect(refusedByMamori.filter((f) => !tsRefuses(f))).toEqual([]);
    expect(forms.length).toBe(LEAVES.length * SHAPES.length);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形も十分に在る。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(60);
    expect(forms.filter((f) => !tsRefuses(f)).length).toBeGreaterThanOrEqual(40);
  });
});
