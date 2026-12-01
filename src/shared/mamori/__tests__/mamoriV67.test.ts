import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.67 —— 結果の型に関数にならない値が混ざる形を呼ばせない** (2026-12-01 · MG-107 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * TypeScript は、条件の式の型を**両方の枝の和**とし (条件の型で枝を絞らない —— `(true ? g : 1)()` も断る)、`a || b` は左辺から必ず偽の項を
 * 除いた物と右辺の和、`a && b` は左辺の偽の部分と右辺の和、`a ?? b` は左辺から null / undefined を除いた物と右辺の和とする。和に呼べない項が
 * 1 つでも入れば、呼ぶ形を 2349 で断る (実測)。0.66 までの検査器は「結果が**必ず**関数でない」形だけを断り、片方の辺・枝が関数の形
 * (`(c ? 1 : g)()` / `(n || g)()` (`n: number`) / `(n ?? g)()` (`n: number | null`) / `(n && g)()` (`n: bigint`)) は受け取って、
 * 生成物を `tsc` が断っていた (MG-104 / MG-106 が残した物)。
 *
 * 0.67 は `callFacts` の 1 回の下りで、結果の和に入る項を数える (`CallParts`):
 * - 関数にならない項 (字面・演算の結果・関数にならない型と宣言した名前) が**確かに**入り、型の分からない項 (型を書いていない名前・呼び出し・
 *   メンバ —— `any` かもしれない) が入り得なければ断る。`any` が混ざれば和は `any` になり TypeScript は通す (`(n || u)()` は通る)。
 * - 関数の型と分かる名前 (このモジュールの fn・関数の型を書いた引数 (省ける引数は除く) と変数・矢印を置いた型の無い const) と矢印は、
 *   関数の項として数える (真で null でない —— 他方の辺が和に入るかを決める)。
 * 立てる側は確かな時だけ —— 立て過ぎると TypeScript が通す形まで断る。下の差分の検査が、TypeScript が通す形を 1 つも断らないことを見る。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);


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


/** 呼ぶ形の断り (0.67)。 */
const MIXED = (what: string): string => `[M6] ${what}は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const COND = '関数にならない値が混ざる条件の式の結果';
const OP = (op: string): string => `関数にならない値が混ざる \`${op}\` の結果`;
const G = 'g: () => number, h: () => number';

/** 結果の和に関数にならない項が混ざる形 —— [本体, 引数, 直下の宣言, 断りの場所の綴り (最後の出現), 断りに置く言い方]。TypeScript はどれも 2349 で断る。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string, string]>> = {
  '条件が決まらず、片方の枝が数': ['return (c ? 1 : g)();', `${G}, c: boolean`, '', '?', COND],
  '条件が決まらず、片方の枝が関数にならない演算の結果': ['return (c ? g : a + 1)();', `${G}, c: boolean, a: number`, '', '?', COND],
  '条件が必ず真でも、選ばれない枝が数 (TypeScript は枝を絞らない)': ['return (true ? g : 1)();', G, '', '?', COND],
  '条件が必ず偽でも、選ばれない枝が数': ['return (false ? 1 : g)();', G, '', '?', COND],
  '条件が必ず偽の型でも、選ばれない枝が数': ['return (n ? 1 : g)();', `${G}, n: false`, '', '?', COND],
  '片方の枝が配列の字面': ['return (c ? [1] : g)();', `${G}, c: boolean`, '', '?', COND],
  '片方の枝が矢印で、他方が数': ['return (c ? (() => 1) : 1)();', 'c: boolean', '', '?', COND],
  '|| の左辺が数の型 (真になり得る)': ['return (n || g)();', `${G}, n: number`, '', '||', OP('||')],
  '|| の左辺が 1 | 0 の型': ['return (n || g)();', `${G}, n: 1 | 0`, '', '||', OP('||')],
  '|| の左辺が、名前に付けた !': ['return (!a || g)();', `${G}, a: number`, '', '||', OP('||')],
  '|| の左辺が、真偽の決まらない条件の式 (枝の 1 が残る)': ['return ((c ? 1 : g) || h)();', `${G}, c: boolean`, '', '|| h', OP('||')],
  '?? の左辺が数か null の型': ['return (n ?? g)();', `${G}, n: number | null`, '', '??', OP('??')],
  '?? の左辺が 0 か null の型 (0 が残る)': ['return (n ?? g)();', `${G}, m: number, n: 0 | null`, '', '??', OP('??')],
  '?? の左辺が、片方の枝が null の条件の式': ['return ((c ? null : 1) ?? g)();', `${G}, c: boolean`, '', '?? g', OP('??')],
  '&& の左辺が bigint の型 (0n が残る)': ['return (n && g)();', `${G}, n: bigint`, '', '&&', OP('&&')],
  '&& の左辺が string の型 ("" が残る)': ['return (n && g)();', `${G}, n: string`, '', '&&', OP('&&')],
  '&& の左辺が、名前に付けた !': ['return (!a && g)();', `${G}, a: number`, '', '&&', OP('&&')],
  '&& の右辺が、片方の枝が数の条件の式 (左辺の関数は必ず真)': ['return (g && (c ? 1 : h))();', `${G}, c: boolean`, '', '&&', OP('&&')],
  '|| の右辺が数 (左辺が 0 か関数で、偽になり得る)': ['return ((c ? 0 : g) || 1)();', `${G}, c: boolean`, '', '|| 1', OP('||')],
  'このモジュールの fn と数の枝': ['return (c ? helper : 1)();', 'c: boolean', 'fn helper() -> number {\n  return 1;\n}\n', '?', COND],
  '関数の型を書いた局所の let と数の枝': ['let f: () => number = () => 1;\n  return (c ? f : 1)();', 'c: boolean', '', '?', COND],
  '矢印を置いた局所の const と数の枝': ['const f = () => 1;\n  return (c ? f : 1)();', 'c: boolean', '', '?', COND],
  '関数の型を書いた直下の let と数の枝': ['return (c ? F : 1)();', 'c: boolean', 'let F: (x: string) => number = (x: string) => x.length;\n', '?', COND],
  '引数の型の文字列の字面に括弧が在る関数の型': ['return (c ? f : 1)();', 'c: boolean, f: (a: ")" | "(") => number', '', '?', COND],
  '引数の型の文字列の字面に逃がした引用符と括弧が在る関数の型': ['return (c ? f : 1)();', `c: boolean, f: (a: "\\")" | ')') => number`, '', '?', COND],
  '矢印を置いた型の無い局所の let と数の枝 (型は矢印から推論される)': ['let f = () => 1;\n  return (c ? f : 1)();', 'c: boolean', '', '?', COND],
  'arrow の引数で関数の型を書いた名前と数の枝': ['return ((f: () => number) => (c ? f : 1)())(() => 2);', 'c: boolean', '', '?', COND],
  '?? の左辺が、0 か null の型の名前を枝に持つ条件の式 (0 が残る)': ['return ((c ? m : g) ?? h)();', `${G}, c: boolean, m: 0 | null`, '', '?? h', OP('??')],
  'class の構築子の引数で関数の型を書いた名前と数の枝': ['return 1;', '', 'class E extends Error {\n  constructor(f: () => number, c: boolean) {\n    super((c ? f : 1)().toString());\n  }\n}\n', '?', COND],
  '|| の左辺が必ず偽の項どうしの || で、右辺に数が混ざる (右辺は和に入る)': ['return ((z || m) || (c ? 1 : g))();', `${G}, c: boolean, z: 0, m: 0 | null`, '', '|| (c', OP('||')],
  '引数の型の 2 字以上の文字列の字面に括弧が在る関数の型 (どちらの引用符も)': ['return (c ? f : 1)();', `c: boolean, f: (a: "x)" | 'y)') => number`, '', '?', COND],
  '|| の左辺が数の名前と関数の && (0 が偽で残り、右辺が和に入る)': ['return ((n && g) || (c ? 1 : h))();', `${G}, c: boolean, n: number`, '', '|| (c', OP('||')],
  '&& の左辺が、必ず偽の項と関数の || (関数が真なので右辺が和に入る)': ['return ((z || g) && (c ? 1 : h))();', `${G}, c: boolean, z: 0`, '', '&& (c', OP('&&')],
};

/** 対照 —— 結果の和に関数にならない項が入らない・入るか確かでない・`any` が混ざり得る形。[本体, 引数, 直下の宣言]。TypeScript も呼ぶ形を断らない。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string, string]>> = {
  '条件の両枝が関数': ['return (c ? g : h)();', `${G}, c: boolean`, ''],
  '|| の左辺が 0 の型 (必ず偽で、除かれる)': ['return (n || g)();', `${G}, n: 0`, ''],
  '|| の左辺が null の型': ['return (n || g)();', `${G}, n: null`, ''],
  '|| の左辺が -0 の型': ['return (n || g)();', `${G}, n: - 0`, ''],
  '|| の左辺が "" の型': ['return (n || g)();', `${G}, n: ""`, ''],
  '|| の左辺が 0 か関数の条件の式 (0 は除かれる)': ['return ((c ? 0 : g) || h)();', `${G}, c: boolean`, ''],
  '|| の左辺が関数 (右辺は和に入らない)': ['return (g || 1)();', G, ''],
  '?? の左辺が null の型': ['return (n ?? g)();', `${G}, n: null`, ''],
  '?? の左辺が null か関数の条件の式': ['return ((c ? null : g) ?? h)();', `${G}, c: boolean`, ''],
  '&& の左辺が true の型 (偽の部分が無い)': ['return (n && g)();', `${G}, n: true`, ''],
  '&& の左辺が 1 | 2 の型': ['return (n && g)();', `${G}, n: 1 | 2`, ''],
  '&& の左辺が symbol の型': ['return (n && g)();', `${G}, n: symbol`, ''],
  '&& の左辺が "a" の型': ['return (n && g)();', `${G}, n: "a"`, ''],
  '&& の左辺が、0 でない数の字面': ['return (1 && g)();', G, ''],
  // && の左辺が真になり得ないなら、右辺は和に入らない —— 結果は null で、外の ?? は h を返す。
  '?? の左辺が、真になり得ない && (右辺の 1 は和に入らない)': ['return ((n && (c ? 1 : g)) ?? h)();', `${G}, c: boolean, n: null`, ''],
  // 型の分からない項 (any かもしれない) —— 和は any になり得る。
  '|| の右辺が型を書いていない const (JSON.parse の結果 = any)': ['const u = JSON.parse("1");\n  return (n || u)();', `${G}, n: number`, ''],
  '条件の枝が型を書いていない const (any)': ['const u = JSON.parse("1");\n  return (c ? u : 1)();', 'c: boolean', ''],
  '|| の左辺が型を書いていない const (any)': ['const u = JSON.parse("1");\n  return (u || 1)();', '', ''],
  // 和の中の「なり得る」性質は、両枝のどちらかがそうなら立つ —— どちらもそうでなければ他方の辺は和に入らない。
  '&& の左辺がどちらの枝も null の条件の式 (右辺は和に入らない)': ['return (((c ? null : undefined) && (c ? 1 : g)) ?? h)();', `${G}, c: boolean`, ''],
  '|| の左辺がどちらの枝も関数の条件の式 (偽にならない)': ['return ((c ? g : h) || (c ? 1 : g))();', `${G}, c: boolean`, ''],
  '?? の左辺がどちらの枝も関数の条件の式 (null にならない)': ['return ((c ? g : h) ?? (c ? 1 : g))();', `${G}, c: boolean`, ''],
  '|| の左辺が、必ず偽の項と関数の || (偽にならない)': ['return ((z || g) || (c ? 1 : h))();', `${G}, c: boolean, z: 0`, ''],
  '&& の左辺が、関数と関数の && (null にならない)': ['return ((g && h) ?? (c ? 1 : g))();', `${G}, c: boolean`, ''],
  // 型を書いた const は、型が関数でなければ関数の項として数えない (矢印を置いても)。
  '型を unknown と書いた const の矢印と数の枝': ['const f: unknown = () => 1;\n  return (c ? f : 1)();', 'c: boolean', ''],
  // && の左辺が偽になり得ない (関数どうし) —— || の右辺は和に入らない。
  '|| の左辺が、関数と関数の && (偽にならない)': ['return ((g && h) || (c ? 1 : g))();', `${G}, c: boolean`, ''],
  // || の左辺が真になり得ない (必ず偽の項どうし) —— その && の右辺 (1) は和に入らず、外の || は g を返す。
  '|| の左辺が、真になり得ない || を左辺に持つ && (右辺の 1 は和に入らない)': ['return (((z || y) && 1) || g)();', `${G}, z: 0, y: ""`, ''],
  // 型の分からない名前の ?? は必ず null とは言えない —— 外の ?? の真偽は決まらず、&& は左辺が必ず偽とは言えない。
  '&& の左辺が、型の分からない名前の ?? を左辺に持つ ?? (必ず偽とは言えない)': ['const u = JSON.parse("1");\n  return (((u ?? null) ?? 0) && g)();', G, ''],
};

/** 測って残した形 —— Mamori は今も受け取り、TypeScript が断る。[本体, 引数, 直下の宣言, TypeScript の番号]。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, string, string, readonly number[]]>> = {
  // ?? は左辺の「null でなく偽になり得る」項 (0) を数えない —— 立てる側は確かな時だけ。
  '?? の左辺が && の結果 (0 が残る)': ['return ((n && g) ?? h)();', `${G}, n: number`, '', [2349]],
  '&& の左辺が、数の名前を左辺に持つ ??': ['return ((a ?? 1) && g)();', `${G}, a: number`, '', [2349]],
  // TypeScript は `-(-1)` を number と型付けし (0 が偽の部分になる)、検査器は値で真と読む。
  '&& の左辺が、数の字面に 2 度付けた -': ['return ((-(-1)) && g)();', G, '', [2349]],
  // 省ける引数は undefined を含む —— 関数の項として数えない (|| の右辺が和に入るかを確かめられない)。
  '|| の左辺が省ける関数の引数': ['return (o || 1)();', 'o?: () => number', '', [2349]],
  // 型の別名の関数は辿らない。
  '条件の枝が関数の型の別名の名前': ['return (c ? f : 1)();', 'c: boolean, f: F', 'type F = () => number;\n', [2349]],
  // 型の綴りが ( で始まらない (総称の型引数の中の関数の型) —— 関数の型とは読まない。
  '条件の枝が関数の型を型引数に持つ名前': ['return (c ? f : 1)();', 'c: boolean, f: Array<() => number>', '', [2349]],
  // 型も初期値も無い let は型の分からない項 (TypeScript は代入から型を絞るが、検査器は流れを追わない)。
  '型も初期値も無い let を枝に': ['let f;\n  f = g;\n  return (c ? f : 1)();', `${G}, c: boolean`, '', [2349]],
  // 省ける arrow の引数も関数の項として数えない。
  'arrow の省ける引数で関数の型を書いた名前': ['return ((f?: () => number) => (c ? f : 1)())();', 'c: boolean', '', [2349, 2722]],
  // 結果の和に混ざる形を初期値にした const は運ばない (この周は直に呼ぶ形だけ)。
  '片方の枝が数の条件の式を置いた const': ['const f = c ? 1 : g;\n  return f();', `${G}, c: boolean`, '', [2349]],
  // 括った関数の型の和 —— 外の括弧の後ろは `=>` ではないので関数の型とは読まない (内の `)` の後ろの `=>` で決めない)。
  '条件の枝が、括った関数の型と string の和の名前': ['return (c ? f : 1)();', 'c: boolean, f: (() => number) | string', '', [2349]],
  // 省ける class の構築子の引数も関数の項として数えない。
  'class の構築子の省ける引数で関数の型を書いた名前': ['return 1;', '', 'class E extends Error {\n  constructor(c: boolean, f?: () => number) {\n    super((c ? f : 1)().toString());\n  }\n}\n', [2349, 2722]],
};

/** 差分の母集団 —— 字面・演算の結果・型つきの名前・関数・型の分からない名前を、7 つの形に置く。 */
const LEAVES: readonly string[] = [
  'g', 'h', 'a', 'c', 'n', 'm', 'k', 'z', 'o', 'u', '1', '0', '""', '"a"', 'null', 'undefined', 'true', 'false', '[1]', '{ a: 1 }',
  '() => 1', 'a + 1', '!a', '-a', '~a', 'typeof a', '-1', '!0', '!1', '-(-1)', 'c ? 1 : g', 'c ? 0 : g', 'c ? null : g', 'c ? null : 1',
  'c ? g : h', 'g || 1', 'g && 1', 'g ?? 1', 'a || 0', 'a ?? 1', '0 || a', 'n ?? 1', 'm ?? g', 'k && g', 'z || g', 'u || 1', 'c ? u : g',
];
const SHAPES: readonly string[] = ['(X)()', '((X) || g)()', '((X) && g)()', '((X) ?? g)()', '((X) ? g : 1)()', '(c ? (X) : g)()', '(g || (X))()', '(g && (X))()', '(g ?? (X))()', '((X) || h || g)()', '(((X) && g) ?? h)()'];
const DIFF_PARAMS = 'g: () => number, h: () => number, a: number, c: boolean, n: number | null, m: 0 | null, k: string, z: bigint, o: (() => number) | undefined';

describe('Mamori 0.67: 結果の型に関数にならない値が混ざる形を呼ばせない (MG-107)', () => {
  it('★ 結果の和に関数にならない項が混ざる形を、場所と全文つきで断る', () => {
    for (const [name, [body, params, top, token, what]] of Object.entries(REFUSED)) {
      const src = fn(body, params, top);
      expect(compile(src), name).toEqual([at(src, token, MIXED(what))]);
    }
    expect(Object.keys(REFUSED).length).toBeGreaterThanOrEqual(24);
  });

  it('断る形はどれも、TypeScript も 2349 で「呼べない」と言う (守りが 2 層になった)', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(REFUSED).map(([name, [body, params, top]]) => [name, tsFn(body.replaceAll('\n', ' '), params, top.replace('fn helper() -> number {\n  return 1;\n}\n', 'function helper(): number { return 1; }\n'))])));
    for (const name of Object.keys(REFUSED)) expect(codes[name], name).toContain(2349);
  });

  it('★ 対照: 和に関数にならない項が入らない・入るか確かでない・any が混ざり得る形は受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, [body, params, top]] of Object.entries(ACCEPTED)) expect(compile(fn(body, params, top)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params, top]]) => [name, tsFn(body.replaceAll('\n', ' '), params, top)])));
    for (const name of Object.keys(ACCEPTED)) expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(false);
  });

  it('対照 (測って残した形): ?? が数えない偽の項・値で読む真偽・省ける引数・型の別名・const に置いた形は、Mamori は今も受け取り、TypeScript が断る', () => {
    for (const [name, [body, params, top]] of Object.entries(LEFT_TO_TSC)) expect(compile(fn(body, params, top)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body, params, top]]) => [name, tsFn(body.replaceAll('\n', ' '), params, top)])));
    for (const [name, [, , , expected]] of Object.entries(LEFT_TO_TSC)) expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
  });

  it('★ 差分: TypeScript が通す形を 1 つも断らない —— 字面・演算・型つきの名前・関数・any を 11 の形に置いた母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const forms = LEAVES.flatMap((x) => SHAPES.map((s) => s.replaceAll('X', x)));
    const refusedByMamori = forms.filter((f) => compile(fn(`const u = JSON.parse("1");\n  return ${f};`, DIFF_PARAMS)).some((d) => d.includes('呼べません')));
    const codes = tsCodesByName(Object.fromEntries(refusedByMamori.map((f) => [f, tsFn(`const u = JSON.parse("1"); return ${f};`, DIFF_PARAMS)])));
    const falseRefusals = refusedByMamori.filter((f) => !(codes[f] ?? []).some((c) => TS_UNCALLABLE.includes(c)));
    expect(falseRefusals).toEqual([]);
    // 走査が空虚でない床: 0.67 の言い方で断る形と、今までの言い方で断る形の両方が在る。
    const mixed = refusedByMamori.filter((f) => compile(fn(`const u = JSON.parse("1");\n  return ${f};`, DIFF_PARAMS)).some((d) => d.includes('混ざります')));
    expect(mixed.length).toBeGreaterThanOrEqual(140);
    expect(refusedByMamori.length - mixed.length).toBeGreaterThanOrEqual(40);
  });

  it('★ 断りは呼び出し 1 つにつき 1 回だけ —— 枝の中の宣言していない名前の検めも、今までどおり 1 回だけ通る', () => {
    const src = fn('return (c ? 1 : nope)();', 'c: boolean');
    const d = compile(src);
    // 型の分からない名前 (宣言していない名前も) は any かもしれないので、混ざる形としては断らない。
    expect(d).toHaveLength(1);
    expect(d[0]).toContain('宣言していない名前 nope');
  });
});
