import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.82 —— 関数の型と関数にならない型が混ざる和と宣言した引数も、項ごとに読む** (2026-12-06 · MG-122 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.81 までの検査器が辺・枝に置いた名前を読むのは、どの項も関数にならない型 (`declaredPrimitive` · 0.65〜0.80) か、関数の型 (`declaredCallable` · 0.67 / 0.81) と
 * 宣言した名前だけで、**関数の型と関数にならない型が混ざる和** (`rf: R | F` / `fn0: F | null`) と**省ける引数** (`opt?: F` —— TypeScript は `F | undefined` と読む) は
 * 「型の分からない項」(`any` かもしれない) として受け取り、生成物を `tsc` が断っていた (実測 · 2026-12-06):
 *
 *   type F = () => number;
 *   fn t(fn0: F | null, d: boolean) {
 *     return (fn0 || 1)();    // TypeScript は断る (2349)。0.81 までの検査器は受け取っていた
 *   }
 *
 * 0.82 は、引数 (fn・クラスの constructor・arrow) の宣言した型を**括弧の外の `|`** で項に切り (`=>` の後ろは関数の型の戻りなので切らない)、
 * 項ごとに「関数の型 (直に書いた綴り・このモジュールの別名の右辺)」か「関数にならない型の 1 項」かに分ける。両方が在る和 (と、省ける引数の関数の型) は、
 * 関数の項と関数にならない項の和として辺・枝に置き、直に呼ぶ形も断る。TypeScript は和を項ごとに読む (先に 140 形を測った —— `(fz || g)()` (`fz: F | 0`) は
 * 0 が `||` で落ちるので通し、`(rf || g)()` (`rf: number | F`) は断る)。
 *
 * const / let は読まない (TypeScript は宣言した和を初期値で絞る —— `const x: F | null = g;` の x は F)。物の型・配列・総称・交差・別の module から引いた名前・
 * fn の型引数と同じ名前を項に持つ和も、今までどおり分からない側。条件・代入が絞り込み得る名前は読まない (`if (fn0) { fn0(); }` を TypeScript は通す)。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 直下に置く型 —— Mamori の綴りと、同じ物の TypeScript の綴り (1 行)。 */
const TOP = `type F = () => number;
type F1 = F;
type R = number;
type RF = R | F;
type FN = F | null;
type F1N = F1 | null;
type O = { x: number };
type OF = O | F;
type FR = () => number | string;
type FRN = FR | null;
type PS = (() => number) | string;
`;
const TS_TOP =
  'type F = () => number; type F1 = F; type R = number; type RF = R | F; type FN = F | null; type F1N = F1 | null; type O = { x: number }; type OF = O | F; ' +
  'type FR = () => number | string; type FRN = FR | null; type PS = (() => number) | string;';
const P =
  'g: () => number, h: () => number, d: boolean, n: number, m: number | null, z: 0, rf: RF, fn0: FN, nf: number | (() => number), fz: F | 0, ft: F | true, fa: F | "a", ' +
  'fe: F | "", fu: F | undefined, fs: F | string, fb: F | boolean, f1n: F1N, ps: PS, fr: FR, frn: FRN, ob: OF, pu: ((x: number | string) => number) | null, lp: | F | null, fo: F | 0 | 1, opt?: F, pr?: (x: number) => (number | string)';
/** 関数 1 つの本体に文を置いた Mamori の module。 */
const fn = (body: string): string => `${TOP}export fn t0(${P}) -> unknown {\n  ${body}\n}\n`;
/** 同じ形の TypeScript。 */
const tsFn = (body: string, name: string): string => `function ${name}(${P}): unknown { ${body.replace(/\n\s*/g, ' ')} }`;

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り。 */
function at(source: string, token: string, message: string): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${FILE}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

/** 「呼べない」と TypeScript が言う番号: 呼べない型 (2349)・null かもしれない (2721)・undefined かもしれない (2722)・null か undefined かもしれない (2723)。 */
const TS_UNCALLABLE: readonly number[] = [2349, 2721, 2722, 2723];

/** `top` の 1 行の後ろに 1 行 1 関数で置いた TypeScript (厳格モード・本物の lib) のうち、「呼べない」と言われた行 (0 始まり) の集合。 */
function tsUncallableLines(top: string, functions: readonly string[]): Set<number> {
  const file = '/virtual/all.ts';
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const sf = ts.createSourceFile(file, `${top}\n${functions.join('\n')}\n`, ts.ScriptTarget.ES2022, true);
  host.getSourceFile = (f, v) => (f === file ? sf : real(f, v));
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => f === file || realExists(f);
  const program = ts.createProgram([file], options, host);
  // 構文の誤りは 1 つも無い (在れば、行で分けた答えが信用できない)。
  expect(program.getSyntacticDiagnostics(sf).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))).toEqual([]);
  // 1 行目は直下の型 —— 関数は 2 行目から。
  return new Set(program.getSemanticDiagnostics(sf).filter((d) => TS_UNCALLABLE.includes(d.code)).map((d) => sf.getLineAndCharacterOfPosition(d.start ?? 0).line - 1));
}
/** TypeScript が「呼べない」と言う本体の集合。 */
function tsUncallable(bodies: readonly string[]): Set<string> {
  const lines = tsUncallableLines(TS_TOP, bodies.map((b, i) => tsFn(b, `t${i}`)));
  return new Set(bodies.filter((_, i) => lines.has(i)));
}

/** 断りの文面。 */
const MIXED = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const MIXED_COND = '[M6] 関数にならない値が混ざる条件の式の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)';
const CALLED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;

/** 混ざる和と宣言した引数を、呼ぶ形・辺・枝に置く形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript はどれも「呼べない」と言う。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  '数の別名と関数の型の別名の和の別名と宣言した引数を呼ぶ': ['return rf();', 'rf()', CALLED('rf', 'RF')],
  '関数の型の別名と null の和の別名を呼ぶ (2721)': ['return fn0();', 'fn0()', CALLED('fn0', 'FN')],
  '省ける引数を呼ぶ (2722)': ['return opt();', 'opt()', CALLED('opt', 'F | undefined')],
  '括った関数の型と数の和を呼ぶ': ['return nf();', 'nf()', CALLED('nf', 'number | (() => number)')],
  '関数の型の別名と 0 の和を呼ぶ': ['return fz();', 'fz()', CALLED('fz', 'F | 0')],
  '関数の型の別名と undefined の和を呼ぶ': ['return fu();', 'fu()', CALLED('fu', 'F | undefined')],
  '別名の別名と null の和の別名を呼ぶ': ['return f1n();', 'f1n()', CALLED('f1n', 'F1N')],
  '括った関数の型と string の和の別名を呼ぶ': ['return ps();', 'ps()', CALLED('ps', 'PS')],
  '和を || の左辺に (数の真の部分が残る)': ['return (rf || g)();', '||', MIXED('||')],
  '和を && の左辺に (数の偽の部分が残る)': ['return (rf && g)();', '&&', MIXED('&&')],
  '和を ?? の左辺に (数は null でないので残る)': ['return (rf ?? g)();', '??', MIXED('??')],
  '和を条件の式の枝に': ['return (d ? rf : g)();', '?', MIXED_COND],
  'null の和を || の左辺に、字面と': ['return (fn0 || 1)();', '||', MIXED('||')],
  'null の和を ?? の左辺に、字面と': ['return (fn0 ?? 1)();', '??', MIXED('??')],
  'null の和を && の左辺に (null が残る)': ['return (fn0 && g)();', '&&', MIXED('&&')],
  'null の和を条件の式の枝に': ['return (d ? fn0 : g)();', '?', MIXED_COND],
  'null の和を、必ず真の左辺の && の右辺に': ['return (g && fn0)();', '&&', MIXED('&&')],
  'null の和を、必ず偽の左辺の || の右辺に': ['return (0 || fn0)();', '||', MIXED('||')],
  'null の和と undefined の和を && で (2723)': ['return (fn0 && fu)();', '&&', MIXED('&&')],
  '省ける引数を || の左辺に、字面と': ['return (opt || 1)();', '||', MIXED('||')],
  '省ける引数を条件の式の枝に': ['return (d ? opt : g)();', '?', MIXED_COND],
  '省ける引数を && の左辺に (undefined が残る)': ['return (opt && g)();', '&&', MIXED('&&')],
  '0 の和を && の左辺に (0 が残る)': ['return (fz && g)();', '&&', MIXED('&&')],
  '0 の和を ?? の左辺に (0 は null でない)': ['return (fz ?? g)();', '??', MIXED('??')],
  'true の和を || の左辺に (true が残る)': ['return (ft || g)();', '||', MIXED('||')],
  '空でない文字列の和を ?? の左辺に': ['return (fa ?? g)();', '??', MIXED('??')],
  '空の文字列の和を && の左辺に': ['return (fe && g)();', '&&', MIXED('&&')],
  'string の和を || の左辺に': ['return (fs || g)();', '||', MIXED('||')],
  'boolean の和を || の左辺に': ['return (fb || g)();', '||', MIXED('||')],
  '和に付けた ! を || の左辺に (boolean)': ['return (!rf || g)();', '||', MIXED('||')],
  'null の和に付けた ! を && の左辺に': ['return (!fn0 && g)();', '&&', MIXED('&&')],
  '別名の別名の null の和を || の左辺に、字面と': ['return (f1n || 1)();', '||', MIXED('||')],
  '括った関数の型と string の和を条件の式の枝に': ['return (d ? ps : g)();', '?', MIXED_COND],
  '戻りが和の関数の型の別名と null の和を || の左辺に、字面と': ['return (frn || 1)();', '||', MIXED('||')],
  '戻りが和の関数の型の別名 (関数の項) を、字面と並べて条件の式の枝に': ['return (d ? fr : 1)();', '?', MIXED_COND],
  '省ける引数で、戻りを括った関数の型を || の左辺に (括弧の全体を剥がさない)': ['return (pr || 1)(1);', '||', MIXED('||')],
  // 関数の項は必ず真 —— `&&` の右辺が和に入る (null の項だけなら右辺は入らないが、関数の項が真なので 1 が入り、`??` を越えて残る)。
  '&& で関数の項が右辺を連れてくる和を ?? の左辺に': ['return ((fn0 && 1) ?? g)();', '??', MIXED('??')],
  // どの項も必ず真の和 (F | true) を条件に置くと、選ばれるのは then の枝だけ (関数にならない枝が必ず選ばれる)。
  // 引数の型の括弧の中の | は切らない (`(x: number | string) => number` は関数の型 1 項)。
  '引数に和を持つ関数の型を括った和を || の左辺に': ['return (pu || 1)(1);', '||', MIXED('||')],
  // 和の先頭に書いた | は項を作らない。
  '先頭に | を書いた和を || の左辺に': ['return (lp || 1)();', '||', MIXED('||')],
  // 関数にならない項は 1 つずつ読む (0 と 1 を 1 つの数と読まない —— 0 は偽で && に残る)。
  '0 と 1 の和を && の左辺に (0 が残る)': ['return (fo && g)();', '&&', MIXED('&&')],
  // 混ざる和は null にならないと読む —— 必ず真の和の ?? は左辺が答え、その条件は必ず真。
  'どの項も必ず真の和の ?? を条件に': ['return ((ft ?? 0) ? 1 : g)();', '?', '[M6] 条件が必ず真で、選ばれる枝が関数にならない条件の式の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)'],
  'どの項も必ず真の和を条件に': ['return (ft ? 1 : g)();', '?', '[M6] 条件が必ず真で、選ばれる枝が関数にならない条件の式の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)'],
};
/** 受け取る形 —— TypeScript もどれも通す (関数にならない項が辺・枝の決まりで落ちる・関数の項だけが残る)。 */
const ACCEPTED: Readonly<Record<string, string>> = {
  'null の和を || の左辺に (null は || で落ちる)': 'return (fn0 || g)();',
  'null の和を ?? の左辺に (null は ?? で落ちる)': 'return (fn0 ?? g)();',
  '省ける引数を || の左辺に': 'return (opt || g)();',
  '省ける引数を ?? の左辺に': 'return (opt ?? g)();',
  'undefined の和を ?? の左辺に': 'return (fu ?? g)();',
  '0 の和を || の左辺に (0 は || で落ちる)': 'return (fz || g)();',
  '空の文字列の和を || の左辺に': 'return (fe || g)();',
  'true の和を && の左辺に (偽の項が無い)': 'return (ft && g)();',
  '空でない文字列の和を && の左辺に': 'return (fa && g)();',
  'true の和に付けた ! は必ず偽': 'return (!ft || g)();',
  '空でない文字列の和に付けた ! は必ず偽': 'return (!fa || g)();',
  '関数を左辺に置いた || の右辺の和 (右辺は和に入らない)': 'return (g || rf)();',
  '関数を左辺に置いた ?? の右辺の和': 'return (g ?? fn0)();',
  '別名の別名の null の和を ?? の左辺に': 'return (f1n ?? g)();',
  '戻りが和の関数の型の別名と null の和を ?? の左辺に (戻りの | で切らない)': 'return (frn ?? g)();',
  '戻りが和の関数の型の別名を || の左辺に、字面と (関数の項だけ)': 'return (fr || 1)();',
  '条件に現れた名前は読まない (TypeScript は絞る)': 'if (fn0) {\n    return fn0();\n  }\n  return 0;',
  '条件に現れた名前を || の左辺に': 'if (fn0) {\n    return (fn0 || 1)();\n  }\n  return 0;',
  '条件の式の枝の中で絞った名前': 'return fn0 !== null ? fn0() : 0;',
  'typeof で絞った名前': "if (typeof rf === 'function') {\n    return rf();\n  }\n  return 0;",
};
/** 読まない形 —— Mamori は受け取り、生成物を `tsc` が断る (残した形)。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '物の型の別名と関数の型の別名の和 (物の型の項は分けない)': 'return (d ? ob : 1)();',
  '物の型の別名と関数の型の別名の和を呼ぶ': 'return ob();',
};

describe('Mamori 0.82: 関数の型と関数にならない型が混ざる和と宣言した引数も、項ごとに読む (MG-122)', () => {
  it('★ 混ざる和と宣言した引数・省ける引数を、呼ぶ形・辺・枝に置く形を、場所と全文つきで断る', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    expect(Object.keys(REFUSED).length).toBeGreaterThanOrEqual(35);
  });

  it('断る形はどれも、TypeScript も「呼べない」と言う (守りが 2 層になった)', () => {
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 対照: 関数にならない項が辺・枝の決まりで落ちる形・条件が絞る名前は受け取る (TypeScript も通す)', () => {
    for (const [name, body] of Object.entries(ACCEPTED)) expect(compile(fn(body)), name).toEqual([]);
    expect([...tsUncallable(Object.values(ACCEPTED))]).toEqual([]);
    expect(Object.keys(ACCEPTED).length).toBeGreaterThanOrEqual(20);
  });

  it('物の型を項に持つ和は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
  });

  it('★ arrow とクラスの constructor の引数も、混ざる和と省ける引数を読む', () => {
    const arrow = `type F = () => number;\nexport fn t0(d: boolean) -> unknown {\n  const k = (x: F | null) => (d ? x : 1)();\n  return k;\n}\n`;
    expect(compile(arrow)).toEqual([at(arrow, '?', MIXED_COND)]);
    const arrowOpt = `type F = () => number;\nexport fn t0(d: boolean) -> unknown {\n  const k = (x?: F) => (x || 1)();\n  return k;\n}\n`;
    expect(compile(arrowOpt)).toEqual([at(arrowOpt, '||', MIXED('||'))]);
    const ctor = (params: string, body: string): string => `type F = () => number;\nclass E extends Error {\n  constructor(${params}) {\n    super(String(${body}));\n  }\n}\nexport fn go(c: boolean) -> unknown {\n  return new E(c);\n}\n`;
    const optional = ctor('c: boolean, f?: F', '(c ? f : 1)()');
    expect(compile(optional)).toEqual([at(optional, '?', MIXED_COND)]);
    const called = ctor('c: boolean, f?: F', 'f()');
    expect(compile(called)).toEqual([at(called, 'f()', CALLED('f', 'F | undefined'))]);
    // 対照: 省けない関数の引数の || は、右辺が和に入らない。
    expect(compile(ctor('c: boolean, f: F', '(f || 1)()'))).toEqual([]);
    // 対照: 省ける引数の ?? は、undefined が落ちて関数だけが残る。
    expect(compile(ctor('c: boolean, f?: F', '(f ?? (() => 1))()'))).toEqual([]);
  });

  it('★ const / let は混ざる和として読まない —— TypeScript は宣言した和を初期値で絞る (const x: F | null = g; の x は F)', () => {
    const local = `type F = () => number;\nexport fn t0(g: () => number) -> unknown {\n  const x: F | null = g;\n  return (x || 1)();\n}\n`;
    expect(compile(local)).toEqual([]);
    expect(tsUncallableLines('type F = () => number;', ['function t0(g: () => number): unknown { const x: F | null = g; return (x || 1)(); }'])).toEqual(new Set());
  });

  it('★ fn の型引数と同じ名前を直に書いた項は分けない —— 型引数は関数とは限らない', () => {
    const hidden = `type F = () => number;\nexport fn s0<F>(f: F | null, d: boolean) -> unknown {\n  return (d ? f : 1)();\n}\n`;
    expect(compile(hidden)).toEqual([]);
    // 対照: 型引数が別の名前なら、別名の右辺で読んで分ける。
    const shown = `type F = () => number;\nexport fn s0<Q>(f: F | null, d: boolean) -> unknown {\n  return (d ? f : 1)();\n}\n`;
    expect(compile(shown)).toEqual([at(shown, '?', MIXED_COND)]);
  });

  it('★ 関数の型の戻りの | は和の項にしない —— () => number | string は関数の型 1 項 (戻りが和)', () => {
    // 0.80 の `UNION_ATOMS` は字面の外の | で全部切る —— それで項に分けると「関数の型と string の和」になり、TypeScript が通す形 (fr || 1) を断ってしまう。
    expect(compile(fn('return (fr || 1)();'))).toEqual([]);
    expect(compile(fn('return (frn ?? g)();'))).toEqual([]);
    // 直に書いた関数の型の戻りの和も同じ。
    const direct = 'export fn t0(p: () => number | string, q: (() => number | string) | null, g: () => number) -> unknown {\n  return (q ?? p)();\n}\n';
    expect(compile(direct)).toEqual([]);
  });

  it('★ 混ざる和の断りは、モジュールをまたいで引いた関数の引数でも同じ (その module の中で読む)', () => {
    const other = { path: 'src/x/m1.mamori', source: 'export type F = () => number;\n' };
    const src = `use type { F } from "./m1";\nexport fn t0(f: F | null) -> unknown {\n  return (f || 1)();\n}\n`;
    // 別の module から引いた別名は分けない (右辺を読む表がこの module に無い) —— 分からない側。
    expect(diagnose([other, { path: FILE, source: src }])).toEqual([]);
  });

  it('★ 差分: 混ざる和の名前 × 辺・枝の形 × 条件の有無の母集団 —— Mamori が断る形は、tsc もすべて「呼べない」と言う', () => {
    const names = ['g', 'n', 'm', 'z', 'rf', 'fn0', 'nf', 'fz', 'ft', 'fa', 'fe', 'fu', 'fs', 'fb', 'f1n', 'ps', 'fr', 'frn', 'ob', 'opt'];
    const mix = ['rf', 'fn0', 'nf', 'fz', 'ft', 'fa', 'fe', 'fu', 'fs', 'fb', 'f1n', 'ps', 'fr', 'frn', 'ob', 'opt'];
    const exprs = new Set<string>();
    for (const x of mix) {
      for (const e of [`(!${x} || g)`, `(!${x} && g)`, `(${x} ?? 1)`, `(d ? !${x} : g)`, `(0 || ${x})`, `(1 && ${x})`, `(null ?? ${x})`, `(${x} || 1)`]) exprs.add(e);
      for (const y of names) {
        for (const op of ['||', '&&', '??']) exprs.add(`(${x} ${op} ${y})`).add(`(${y} ${op} ${x})`);
        exprs.add(`(d ? ${x} : ${y})`);
      }
    }
    const bodies = [
      ...mix.map((x) => `return ${x}();`),
      ...[...exprs].flatMap((e) => [`return ${e}();`, `if (${/[a-z0-9]+/.exec(e)![0]}) {\n    return ${e}();\n  }\n  return 0;`]),
    ];
    const refusedByTs = tsUncallable(bodies);
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).length > 0);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない (実測 · 2026-12-06): 母集団 3,216 形 —— TypeScript が断る 2,681 形のうち、検査器も断るのは 159 → 1,778 形 (0.81 → 0.82)。
    // TypeScript が通す 535 形を断る形は、前も後も 0。残りは物の型の和 (ob)・条件が絞る名前 (if の中)。
    expect(bodies.length).toBeGreaterThanOrEqual(3100);
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(1700);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(500);
  });
});
