import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.64 —— 辺・枝の値を返す形の真偽も、綴りで決める** (2026-11-29 · MG-104 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * 0.61 / 0.62 が真偽を決めたのは、字面と単項の演算 (`typeof` / `!` / 数の字面に付けた `-` / `~`) だけだった。
 * 左辺・条件が辺・枝の値を返す形 (`||` / `&&` / `??` / 条件の式) は「真偽が分からない」側へ倒れ、検査器を通り、生成物を `tsc` が断っていた
 * (2349 —— 守りが `tsc` の 1 層。MG-103 が「辺・枝の値を返す形の真偽は、決めない」と残した物):
 *
 * - `c ? a : b` —— 条件が決まれば選ばれる枝の真偽、決まらなければ両枝が同じとき。`((c ? 1 : 2) || g)()` / `((c ? 0 : "") && g)()`
 * - `a || b` —— 左辺が真なら真・偽なら右辺・分からなければ右辺が真のとき真。`((1 || 2) || g)()` / `((g || 1) ? 1 : g)()`
 * - `a && b` —— 左辺が偽なら偽・真なら右辺・分からなければ右辺が偽のとき偽。`((0 || 0) && g)()` / `((a && 0) && g)()`
 * - `a ?? b` —— 左辺が null にも関数にもならなければ左辺・必ず null なら右辺 (`(null ?? "a") || g`)・分からなければ左辺が真のとき真。
 * - `!x` —— 相手が辺・枝の値を返す形でも、真偽が決まればその逆 (`!(1 || 2)` は偽)。
 *
 * ★ 必ず真の左辺でも、関数かもしれない形 (`(g || 1)` —— g なら g そのものが返る) は、`||` の結果を「関数でない」とは言わない
 * (`((g || 1) || h)()` は正しい形)。真偽は値の種類を決めないので、呼べるかは今までどおり「関数でないと分かるか」で決める。
 * 断りの言い方は 0.61 と同じ (左辺が必ず真の `||` の結果 ほか)。判定は 0.63 の 1 回の下り (`callFacts`) に真偽と「必ず null か」を足した。
 * 運び方も 0.56〜0.63 と同じ 1 つなので、const に置いた形・別名・直下の const・別の Mamori の module から `use` で引いた名前も同じ答えになる。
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
/** 結果の型に関数にならない値が混ざる形の断り (0.67 · MG-107)。 */
const MIXED = (what: string): string => `[M6] ${what}は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const MIXED_COND = '関数にならない値が混ざる条件の式の結果';
const MIXED_OP = (op: string): string => `関数にならない値が混ざる \`${op}\` の結果`;
const UNDECLARED = (name: string): string => `[M6] 宣言していない名前 ${name} —— 外の値は \`use\` / \`extern\` で宣言します (網・記憶・OS へ届く名前は暗黙に使えません)`;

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
const G = 'g: () => number';
const P = `${G}, h: () => number, a: number, c: boolean`;
// 0.60〜0.63 の言い方 (変えない)
const OR = '左辺が必ず真の `||` の結果';
const AND_LEFT = '左辺が必ず偽の `&&` の結果';
const COND_TRUE = '条件が必ず真で、選ばれる枝が関数にならない条件の式の結果';
const COND_FALSE = '条件が必ず偽で、選ばれる枝が関数にならない条件の式の結果';
const NN = '左辺が null / undefined にならない `??` の結果';

/** 真偽が綴りで決まる、辺・枝の値を返す形 (「真」は関数にならない真の値 —— `||` の左辺に置くと結果は必ずこの式)。 */
const TRUTHY: readonly string[] = [
  '1 || 2', '0 || 1', '"" || "a"', '1 || g', '-1 || g', 'g || 1', 'a || 1', 'c ? 1 : 2', 'c ? "a" : [1]', 'true ? 1 : g', 'false ? g : 1',
  '(1 || 2) ? 1 : 0', '1 && 2', '(1 || 2) && "a"', '1 ?? g', 'null ?? "a"', 'undefined ?? 1', '(1 || 2) ?? 0', '!(0 || 0)', '!!(1 || 2)',
];
/** 真偽が綴りで偽と決まる、辺・枝の値を返す形。 */
const FALSY: readonly string[] = [
  '0 || 0', '0 || ""', 'null || 0', '0 && g', 'g && 0', 'a && 0', '1 && 0', 'c ? 0 : ""', 'c ? null : false', 'true ? 0 : g', 'false ? g : 0',
  '0 ?? g', 'null ?? 0', '(0 || 0) ?? 1', '!(1 || 2)', '!(c ? 1 : 2)', '(1 || 2) && 0',
];
/** 真偽が綴りでは決まらない形 (名前の辺・枝が決め手・両枝が違う)。 */
const UNKNOWN: readonly string[] = ['g || 0', 'a || 0', 'g && 1', 'a && 1', 'c ? 1 : 0', 'c ? 1 : g', 'g ?? 1', 'a ?? 1', 'a ?? 0', '0 || a', '1 && a', '!(a || 0)'];

/** 真の値で、関数にもならないと分かる形 —— `((式) || g)()` は断る。真でも関数かもしれない形 (`g || 1` / `a || 1`) は TRUTHY に在っても外す。 */
const NON_FUNCTION_TRUTHY = TRUTHY.filter((x) => !['g || 1', 'a || 1'].includes(x));

/** 断る形 —— [本体, 場所の綴り, 言い方, TypeScript の番号]。 */
const REFUSED_DIRECT: Readonly<Record<string, readonly [string, string, string, readonly number[]]>> = {
  '||: 左辺が必ず真の ||': ['return ((1 || 2) || g)();', '|| g)()', OR, [2349]],
  '&&: 左辺が必ず偽の ||': ['return ((0 || 0) && g)();', '&& g)()', AND_LEFT, [2349]],
  '条件が必ず真の ||': ['return ((1 || 2) ? 1 : g)();', '? 1 : g', COND_TRUE, [2349]],
  '||: 左辺が必ず真の条件の式': ['return ((true ? 1 : g) || g)();', '|| g)()', OR, [2349]],
  '||: 左辺が必ず "a" になる ??': ['return ((null ?? "a") || g)();', '|| g)()', OR, [2349, 2871]],
  '||: 左辺が両枝とも真の条件の式': ['return ((c ? 1 : 2) || g)();', '|| g)()', OR, [2349]],
  '&&: 左辺が両枝とも偽の条件の式': ['return ((c ? 0 : "") && g)();', '&& g)()', AND_LEFT, [2349]],
  '&&: 左辺が右辺の 0 で必ず偽の &&': ['return ((a && 0) && g)();', '&& g)()', AND_LEFT, [2349]],
  '条件が関数かもしれないが必ず真の ||': ['return ((g || 1) ? 1 : g)();', '? 1 : g', COND_TRUE, [2349, 2774]],
  '条件が必ず偽の !(…)': ['return (!(1 || 2) ? g : 1)();', '? g : 1', COND_FALSE, [2349]],
};

/** 対照 —— 結果が関数の側に決まる・関数かもしれない形。[本体, TypeScript の番号 (2349 が無ければ、どちらの層も呼ばせる)]。 */
const ACCEPTED: Readonly<Record<string, readonly [string, readonly number[]]>> = {
  '||: 左辺が真でも関数かもしれない (g || 1)': ['return ((g || 1) || h)();', []],
  '||: 左辺が必ず偽の !(…) —— 結果は右辺の関数': ['return (!(1 || 2) || g)();', []],
  '&&: 左辺が必ず真の || —— 結果は右辺の関数': ['return ((1 || g) && g)();', [2774]],
  '||: 左辺が必ず偽の && —— 結果は右辺の関数': ['return ((0 && g) || g)();', []],
  '??: 左辺が必ず null —— 結果は右辺の関数': ['return ((null ?? null) ?? g)();', [2871]],
  '??: 左辺が 0 || null (必ず null)': ['return ((0 || null) ?? g)();', []],
  '??: 左辺が null && g (必ず null)': ['return ((null && g) ?? g)();', [2873]],
  '||: 左辺が名前を左辺に持つ ??': ['return ((g ?? 1) || g)();', []],
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '条件が必ず真で、選ばれる枝が関数'
};

/** 測って残した形 —— Mamori は今も受け取り、TypeScript が断る (守りは tsc の 1 層のまま)。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, readonly number[]]>> = {
  // 辺が名前 —— null にも関数にもならないかは型が要る。
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '?? の左辺が、数の名前を左辺に持つ ||'
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '?? の左辺が、数の名前'
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '|| の左辺が、数の名前を左辺に持つ || (必ず真だが数かもしれない)'
  // 条件の式の片方の枝が関数 —— 真偽は決まらない (関数は真だが、検査器は値の種類から真偽を読まない)。実行時は 1 か g が返る。
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '|| の左辺が、片方の枝が関数の条件の式'
  // 2 項の演算の左辺 —— 畳み込みはしない。
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '|| の左辺が、字面どうしの + '
};

describe('Mamori 0.64: 辺・枝の値を返す形の真偽も、綴りで決める (MG-104)', () => {
  it('★ 左辺・条件の真偽が辺・枝の値を返す形で決まる呼び出しを、場所と全文つきで断る', () => {
    for (const [name, [body, token, what]] of Object.entries(REFUSED_DIRECT)) {
      const src = fn(body, P);
      expect(compile(src), name).toEqual([at(src, token, DIRECT(what))]);
    }
  });

  it('断る形はどれも、TypeScript も「呼べない」と言う (守りが 2 層になった)', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(REFUSED_DIRECT).map(([name, [body]]) => [name, tsFn(body, P)])));
    for (const [name, [, , , expected]] of Object.entries(REFUSED_DIRECT)) {
      expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
      expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), name).toBe(true);
    }
  });

  it('★ 真偽の表 —— 真の形は || の左辺で結果を決め、偽の形は && の左辺で結果を決め、決まらない形はどちらも受け取る', () => {
    for (const x of NON_FUNCTION_TRUTHY) {
      const src = fn(`return ((${x}) || g)();`, P);
      expect(compile(src), x).toEqual([at(src, '|| g)()', DIRECT(OR))]);
    }
    for (const x of FALSY) {
      const src = fn(`return ((${x}) && g)();`, P);
      expect(compile(src), x).toEqual([at(src, '&& g)()', DIRECT(AND_LEFT))]);
      // 偽の値は || の左辺では右辺の関数を返すので、呼べる。
      expect(compile(fn(`return ((${x}) || g)();`, P)), `${x} || g`).toEqual([]);
    }
    // 真偽が決まらない形は「左辺が必ず真 / 偽」では断らない。0.67 · MG-107 からは、結果の型に関数にならない値が混ざる形だけを別の言い方で断る
    // (`a || 0` は数・`g && 1` は 1 を返し得る —— 結果の型に数が混ざる)。名前の辺が関数で残る形 (`g || 0` / `g ?? 1`) は今までどおり受け取る。
    const mixedOr = UNKNOWN.filter((x) => !['g || 0', 'g ?? 1'].includes(x));
    // `a ?? 1` は a (数) を返し、その 0 は偽で null でない —— && で残る (0.68 · MG-108)。
    const mixedAnd = ['a || 0', 'a && 1', 'c ? 1 : 0', '0 || a', '1 && a', '!(a || 0)', 'a ?? 1', 'a ?? 0'];
    for (const x of UNKNOWN) {
      for (const [op, mixed] of [['||', mixedOr], ['&&', mixedAnd]] as const) {
        const src = fn(`return ((${x}) ${op} g)();`, P);
        expect(compile(src), `${x} ${op} g`).toEqual(mixed.includes(x) ? [at(src, `${op} g)()`, MIXED(MIXED_OP(op)))] : []);
      }
    }
  });

  it('★ 条件の真偽も同じ表で決まる —— 真なら then、偽なら otherwise の枝で答え、決まらなければ両枝を見る', () => {
    for (const x of TRUTHY) {
      const src = fn(`return ((${x}) ? 1 : g)();`, P);
      expect(compile(src), x).toEqual([at(src, '? 1 : g', DIRECT(COND_TRUE))]);
      // 選ばれる枝は関数だが、TypeScript は両枝の和で見る —— 0.67 · MG-107 から断る。
      const other = fn(`return ((${x}) ? g : 1)();`, P);
      expect(compile(other), `${x} ? g : 1`).toEqual([at(other, '? g : 1', MIXED(MIXED_COND))]);
    }
    for (const x of FALSY) {
      const src = fn(`return ((${x}) ? g : 1)();`, P);
      expect(compile(src), x).toEqual([at(src, '? g : 1', DIRECT(COND_FALSE))]);
      const other = fn(`return ((${x}) ? 1 : g)();`, P);
      expect(compile(other), `${x} ? 1 : g`).toEqual([at(other, '? 1 : g', MIXED(MIXED_COND))]);
    }
    for (const x of UNKNOWN) {
      const src = fn(`return ((${x}) ? 1 : g)();`, P);
      expect(compile(src), x).toEqual([at(src, '? 1 : g', MIXED(MIXED_COND))]);
    }
  });

  it('★ 対照: 結果が関数の側に決まる形・真でも関数かもしれない形は、今までどおり受け取る', () => {
    for (const [name, [body]] of Object.entries(ACCEPTED)) expect(compile(fn(body, P)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body]]) => [name, tsFn(body, P)])));
    for (const [name, [, expected]] of Object.entries(ACCEPTED)) expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
  });

  it('★ 必ず null になる左辺の ?? は、右辺の真偽で答える —— `(null ?? "a")` は真・`(null ?? 0)` は偽', () => {
    const t = fn('return ((null ?? "a") || g)();', P);
    expect(compile(t)).toEqual([at(t, '|| g)()', DIRECT(OR))]);
    const f = fn('return ((null ?? 0) && g)();', P);
    expect(compile(f)).toEqual([at(f, '&& g)()', DIRECT(AND_LEFT))]);
    // ?? の左辺に置くと、必ず null の形は右辺へ譲る —— 右辺が null にも関数にもならなければ外側も決まる。
    const n = fn('return (((c ? null : undefined) ?? 1) ?? g)();', P);
    expect(compile(n)).toEqual([at(n, '?? g)()', DIRECT(NN))]);
    // 対照: 片方の枝だけが null の左辺は、真偽が決まらない —— 「左辺が必ず真」では断らず、結果の型に数が混ざる形として断る (0.67 · MG-107)。
    const mixed = fn('return (((c ? null : 1) ?? 0) || g)();', P);
    expect(compile(mixed)).toEqual([at(mixed, '|| g)()', MIXED(MIXED_OP('||')))]);
  });

  it('★ ?? の真偽は、左辺が null にならないとき・必ず null のとき・分からないときで分けて答える (対照 J / K / N〜Q が教えた見本)', () => {
    const refused: readonly [string, string, string][] = [
      // 左辺が真なら、真の値は null でないので結果は左辺 (真) —— 左辺が関数かもしれなくても真偽は決まる。
      ['?? の左辺が必ず真 (g || 1)', 'return (((g || 1) ?? 0) ? 1 : g)();', '? 1 : g'],
      // 両辺が偽なら、どちらが返っても偽。
      ['?? の両辺が偽 (g && 0 / 0)', 'return (((g && 0) ?? 0) && g)();', '&& g)()'],
      // 必ず null を返す形を左辺に置くと、結果は右辺 —— `0 || null` (左辺が偽なら右辺)・`null && g` (左辺が null ならそれ)。
      ['?? の左辺が 0 || null', 'return (((0 || null) ?? "a") || g)();', '|| g)()'],
      ['?? の左辺が null && g', 'return (((null && g) ?? "a") || g)();', '|| g)()'],
    ];
    const what = (token: string): string => (token.startsWith('?') ? COND_TRUE : token.startsWith('&&') ? AND_LEFT : OR);
    for (const [name, body, token] of refused) {
      const src = fn(body, P);
      expect(compile(src), name).toEqual([at(src, token, DIRECT(what(token)))]);
    }
    // 片方の枝だけが null の条件の式は「必ず null」ではない —— "a" が返れば真なので、外側の真偽は決まらない
    // (「左辺が必ず偽」では断らず、結果の型に 0 が混ざる形として断る —— 0.67 · MG-107)。
    const halfNull = fn('return (((c ? null : "a") ?? 0) && g)();', P);
    expect(compile(halfNull)).toEqual([at(halfNull, '&& g)()', MIXED(MIXED_OP('&&')))]);
    // `null ?? a` は a が返る —— 必ず null ではないので「必ず偽」では断らない。a の 0 は偽で null でないので外の ?? を越え、
    // && で残る —— 0.68 · MG-108 からは結果の型に 0 が混ざる形として断る (TypeScript も 2349)。
    const notNull = fn('return (((null ?? a) ?? 0) && g)();', P);
    expect(compile(notNull)).toEqual([at(notNull, '&& g)()', MIXED(MIXED_OP('&&')))]);
  });

  it('★ 「必ず null か」は辺・枝ごとに決まる —— 必ず null の左辺を持つ ?? は右辺へ譲り、そうでない左辺は譲らない (変異検査が教えた見本)', () => {
    const refused: readonly [string, string, string][] = [
      // 条件の式: どちらの枝も null なら必ず null。
      ['両枝とも null の条件の式', 'return (((c ? null : undefined) ?? "a") || g)();', '|| g)()'],
      // &&: 左辺が必ず真なら右辺が返る —— 右辺が null なら必ず null。
      ['左辺が必ず真の && null', 'return (((1 && null) ?? "a") || g)();', '|| g)()'],
      // ??: 両辺とも null なら必ず null。
      ['両辺とも null の ??', 'return (((null ?? undefined) ?? "a") || g)();', '|| g)()'],
    ];
    for (const [name, body, token] of refused) {
      const src = fn(body, P);
      expect(compile(src), name).toEqual([at(src, token, DIRECT(OR))]);
    }
    const accepted: Readonly<Record<string, string>> = {
      // && の左辺が名前なら、左辺が返るかもしれない —— 必ず null とは言えない。
      '&& の左辺が名前 (g && "a")': 'return (((g && "a") ?? 0) && h)();',
      // && の左辺が必ず真でも、右辺が null でなければ必ず null ではない。
      '&& の右辺が関数 (1 && g)': 'return (((1 && g) ?? 0) && h)();',
    };
    for (const [name, body] of Object.entries(accepted)) expect(compile(fn(body, P)), name).toEqual([]);
    // 必ず null とは言えない形 —— 「必ず真 / 偽」では断らず、結果の型に関数にならない値が混ざる形として断る (0.67 · MG-107)。
    const mixed: readonly [string, string, string, string][] = [
      // && の左辺が名前なら、左辺が返るかもしれない —— 必ず null とは言えないので、外の || は "a" (か g) を返し得る。
      ['&& の左辺が名前で右辺が null (g && null)', 'return (((g && null) ?? "a") || h)();', '|| h)()', MIXED_OP('||')],
      // || の左辺が偽と決まらなければ、右辺が null でも必ず null ではない —— 条件は決まらず、枝の 1 が混ざる。
      ['|| の左辺が名前で右辺が null (g || null)', 'return (((g || null) ?? "a") ? 1 : h)();', '? 1 : h', MIXED_COND],
      // ?? の左辺が偽でも、右辺が真なら真偽は決まらない (左辺が 0 なら 0・null なら右辺) —— 「必ず偽」では断らない。
      // 0 は偽で null でないので ?? を越えて && で残る (0.68 · MG-108 —— TypeScript も 2349)。
      ['?? の左辺が偽で右辺が真 (g && 0 / "a")', 'return (((g && 0) ?? "a") && h)();', '&& h)()', MIXED_OP('&&')],
    ];
    for (const [name, body, token, what] of mixed) {
      const src = fn(body, P);
      expect(compile(src), name).toEqual([at(src, token, MIXED(what))]);
    }
  });

  it('★ 結果を置いた const を呼ぶ形も、場所と全文つきで断る (局所・別名・直下)', () => {
    const local = fn('const f = (1 || 2) || g;\n  return f();', P);
    expect(compile(local)).toEqual([at(local, 'f()', PLACED('f', OR))]);
    const alias = fn('const f = (0 || 0) && g;\n  const k = f;\n  return k();', P);
    expect(compile(alias)).toEqual([at(alias, 'k()', PLACED('k', AND_LEFT))]);
    const top = fn('return F();', '', 'const F = (true ? 1 : (() => 2)) || (() => 3);\n');
    expect(compile(top)).toEqual([at(top, 'F()', PLACED('F', OR))]);
  });

  it('★ 別の Mamori の module から `use` で引いた const も呼べない (0.57 と同じ表で運ぶ)', () => {
    const call = 'export fn t() -> unknown {\n  return F();\n}\n';
    const files: Files = [mod('m1', 'export const F = (null ?? "a") || (() => 2);\n'), mod('m0', 'use { F } from "./m1";\n' + call)];
    expect(diagnose(files)).toEqual([at(files[1]!.source, 'F()', PLACED('F', OR))]);
    // 対照: 左辺が必ず偽の形を置いた const は、引いても呼べる (結果は右辺の関数)。
    expect(diagnose([mod('m1', 'export const F = !(1 || 2) || (() => 2);\n'), mod('m0', 'use { F } from "./m1";\n' + call)])).toEqual([]);
  });

  it('断りは呼び出し 1 つにつき 1 回だけ —— 辺・枝の中の検めも、今までどおり 1 回だけ通る', () => {
    const src = fn('return ((1 || nope) || g)();', P);
    expect(compile(src)).toEqual([at(src, '|| g)()', DIRECT(OR)), at(src, 'nope', UNDECLARED('nope'))]);
  });

  it('★ 深い入れ子でも 1 回の下りで答える —— 真偽の決まる || を 32 段・! を 150 個重ねた形 (入れ子の上限は 200 段)', () => {
    let deep = '1';
    for (let i = 0; i < 32; i++) deep = `(${deep} || (c ? 2 : 3))`;
    const or = fn(`return (${deep} || g)();`, P);
    expect(compile(or)).toEqual([at(or, '|| g)()', DIRECT(OR))]);
    const nots = fn(`return (${'!'.repeat(150)}(1 || 2) || g)();`, P);
    expect(compile(nots)).toEqual([at(nots, '|| g)()', DIRECT(OR))]);
  });

  it('測って残した形: Mamori は今も受け取り、TypeScript が断る (守りは tsc の 1 層のまま)', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body]]) => [name, tsFn(body, P)])));
    for (const [name, [body, expected]] of Object.entries(LEFT_TO_TSC)) {
      expect(compile(fn(body, P)), name).toEqual([]);
      expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
    }
  });
});
