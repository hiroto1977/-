import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.63 —— `??` の左辺が辺・枝の値を返す形でも、null にも関数にもならないと綴りで分かれば、結果は必ず左辺として決める** (2026-11-29 · MG-103 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * 0.61 が「左辺が null / undefined にならない `??`」として数えたのは、字面と関数にならない演算の結果だけだった (`1 ?? g` / `(a + 1) ?? g`)。
 * 左辺が辺・枝の値を返す形 (`??` / `||` / `&&` / 条件の式) は「null になり得るか分からない」側へ倒れ、検査器を通り、生成物を `tsc` が断っていた
 * (2349 —— 守りが `tsc` の 1 層。MG-101 / MG-102 が「`??` の左辺が辺・枝の値を返す形は、null になり得るかを決めない」と残した物):
 *
 * - `c ? a : b` —— 条件の真偽が決まるなら選ばれる枝、決まらないならどちらの枝も、null にも関数にもならないとき。`((c ? 1 : 2) ?? g)()` / `((true ? 1 : g) ?? g)()`
 * - `a || b` —— 左辺が必ず真、または左辺が関数でなく右辺が null にも関数にもならないとき。`((-1 || g) ?? g)()` / `((0 || 1) ?? g)()`
 * - `a && b` —— 左辺が null にも関数にもならず、(左辺が必ず偽、または右辺もそう) のとき。`((0 && g) ?? g)()` / `((1 && 2) ?? g)()`
 * - `a ?? b` —— 左辺が null にも関数にもならない、または左辺が関数でなく右辺がそうのとき。`((1 ?? g) ?? g)()` / `((null ?? 1) ?? g)()`
 *
 * null になり得る形 (`c ? null : 1` / `null && g` / `1 && null`) と、辺が名前の形 (`a || 1` / `g ?? 1`) は、今までどおり「分からない」側へ倒して受け取る。
 * 断りの言い方は 0.61 と同じ (左辺が null / undefined にならない `??` の結果)。判定は 1 回の下りで答える 1 つの関数 (`callFacts`) になり、
 * 入れ子の深さに対して 2 の冪で遅くなっていた読み方 (選ばれる枝を 2 度読む) も無くなった。
 * 運び方も 0.56〜0.62 と同じ 1 つなので、const に置いた形・別名・直下の const・別の Mamori の module から `use` で引いた名前も同じ答えになる。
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
const P = `${G}, a: number, c: boolean`;
const NN = '左辺が null / undefined にならない `??` の結果';
// 0.60 / 0.61 の言い方 (変えない)
const BOTH = (op: string): string => `どちらの辺も関数にならない \`${op}\` の結果`;
const COND_TRUE = '条件が必ず真で、選ばれる枝が関数にならない条件の式の結果';

/** この種類の式は必ず null / undefined にならない (2869)・必ず null / undefined (2871)・必ず偽 (2873) だと TypeScript が言う番号。 */
const NEVER_NULLISH = 2869;
const ALWAYS_NULLISH = 2871;
const ALWAYS_FALSY = 2873;

/**
 * null にも関数にもならないと綴りだけで分かる式 —— `(式) ?? g` の結果は必ずこの式で、呼ぶと実行時に投げる。
 * [式, `((式) ?? g)()` に TypeScript が付ける番号]。`a` は数・`c` は真偽・`g` は関数の引数。
 */
const SOLID: readonly (readonly [string, readonly number[]])[] = [
  // 辺・枝を持たない式 (0.61 から断る —— 言い方は同じ)
  ['1', [2349, NEVER_NULLISH]],
  ['"a"', [2349, NEVER_NULLISH]],
  ['true', [2349, NEVER_NULLISH]],
  ['false', [2349, NEVER_NULLISH]],
  ['[1]', [2349, NEVER_NULLISH]],
  ['a + 1', [2349, NEVER_NULLISH]],
  ['!a', [2349, NEVER_NULLISH]],
  ['typeof a', [2349, NEVER_NULLISH]],
  // 条件の式: 真偽が決まらないなら両枝・決まるなら選ばれる枝
  ['c ? 1 : 2', [2349, NEVER_NULLISH]],
  ['c ? "a" : a + 1', [2349, NEVER_NULLISH]],
  ['true ? 1 : g', [2349]],
  ['false ? g : 1', [2349]],
  ['!0 ? 1 : null', [2349]],
  ['!1 ? null : 1', [2349]],
  ['c ? (c ? 1 : 2) : 3', [2349, NEVER_NULLISH]],
  ['c ? 1 || g : 0 && g', [2349]],
  // ||: 左辺が必ず真、または左辺が関数でなく右辺が solid
  ['1 || g', [2349]],
  ['-1 || g', [2349]],
  ['typeof a || g', [2349]],
  ['0 || 1', [2349]],
  ['"" || 0', [2349, ALWAYS_FALSY]],
  ['(a + 1) || 2', [2349]],
  ['(c ? null : 1) || 2', [2349]],
  ['null || 1', [2349, ALWAYS_FALSY]],
  ['(0 || 0) || 1', [2349]],
  // &&: 左辺が solid で、(左辺が必ず偽、または右辺が solid)
  ['0 && g', [2349]],
  ['!1 && g', [2349]],
  ['"" && g', [2349, ALWAYS_FALSY]],
  ['false && g', [2349]],
  ['-0 && g', [2349]],
  ['1 && 2', [2349]],
  ['(a + 1) && 2', [2349]],
  ['true && 1', [2349]],
  // ??: 左辺が solid、または左辺が関数でなく右辺が solid
  ['1 ?? g', [2349, NEVER_NULLISH]],
  ['(a + 1) ?? g', [2349, NEVER_NULLISH]],
  ['null ?? 1', [2349, ALWAYS_NULLISH]],
  ['undefined ?? 0', [2349, ALWAYS_NULLISH]],
  ['(c ? null : 1) ?? 2', [2349]],
  ['(1 || g) ?? g', [2349]],
  ['(null && g) ?? 1', [2349, ALWAYS_FALSY]],
];

/**
 * null か関数になり得る (または、綴りだけでは分からない) 式 —— `(式) ?? g` は今までどおり受け取る。
 * [式, `((式) ?? g)()` に TypeScript が付ける番号]。番号に 2349 が無い形は、結果が関数の側に決まる (実行時に投げない)。
 */
const NOT_SOLID: readonly (readonly [string, readonly number[]])[] = [
  // 名前・null・呼び出し
  ['g', []],
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) ['a', [2349]]
  ['null', [ALWAYS_NULLISH]],
  ['undefined', [ALWAYS_NULLISH]],
  ['g()', [2349]],
  // 条件の式: どちらかの枝 (真偽が決まるなら選ばれる枝) が null か名前
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['c ? null : 1', [2349]]
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['c ? 1 : undefined', [2349]]
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['c ? 1 : g', [2349]]
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['c ? g : 1', [2349]]
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['true ? null : 1', [2349]]
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['false ? 1 : null', [2349]]
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['true ? g : 1', [2349]]
  // ||: 左辺が名前、または右辺が null か名前
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) ['a || 1', [2349]]
  ['g || 1', []],
  ['0 || null', []],
  ['0 || g', []],
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['(a + 1) || null', [2349]]
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['(c ? null : 1) || g', [2349]]
  ['null || undefined', [ALWAYS_FALSY]],
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['(a + 1) || g', [2349]]
  // &&: 左辺が null になり得る、または (左辺が必ず偽でなく) 右辺が null か名前
  ['null && g', [ALWAYS_FALSY]],
  ['undefined && g', [ALWAYS_FALSY]],
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) ['a && 1', [2349]]
  ['1 && null', []],
  ['1 && g', []],
  // (0.68 · MG-108 で直した —— ?? が越える偽で null でない項 (0) を数える形) ['(a + 1) && null', [2349]],
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['(c ? null : 1) && 2', [2349]]
  // (0.68 · MG-108 で直した —— ?? が越える偽で null でない項 (0) を数える形) ['(a + 1) && g', [2349]],
  // ??: 左辺が名前、または右辺が null か名前
  ['g ?? 1', []],
  ['null ?? g', [ALWAYS_NULLISH]],
  ['null ?? null', [ALWAYS_NULLISH]],
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['(c ? null : 1) ?? g', [2349]]
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) ['(c ? null : 1) ?? null', [2349]]
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) ['a ?? 1', [2349]]
];

/** `(式) ?? g` をその場で呼ぶ本体。 */
/** 結果の型に関数にならない値が混ざる形の断り (0.67 · 0.68 から V63 の形にも届く)。 */
const MIXED_OP_MSG = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const leftOf = (expr: string): string => `return ((${expr}) ?? g)();`;

/** 断る形 (const を呼ぶ): 本体・直下の宣言・断りの場所を指す綴り・呼んだ名前。断りに置く言い方はどれも NN。 */
interface RefusedConst {
  readonly body: string;
  readonly top?: string;
  readonly token: string;
  readonly name: string;
}
const REFUSED_CONST: Readonly<Record<string, RefusedConst>> = {
  '左辺が、必ず左辺になる ||': { body: 'const f = (-1 || g) ?? g; return f();', token: 'f()', name: 'f' },
  '左辺が、両枝とも数の条件の式': { body: 'const f = (c ? 1 : 2) ?? g; return f();', token: 'f()', name: 'f' },
  '別名': { body: 'const f = (0 && g) ?? g; const h = f; return h();', token: 'h()', name: 'h' },
  'arrow の中から呼ぶ': { body: 'const f = (null ?? 1) ?? g; const h = () => f(); return h;', token: 'f()', name: 'f' },
  '直下の const': { top: 'const F = (1 || 2) ?? (() => 2);\n', body: 'return F();', token: 'F()', name: 'F' },
  '直下の別名': { top: 'const F = (true ? 1 : null) ?? (() => 2);\nconst H = F;\n', body: 'return H();', token: 'H()', name: 'H' },
};

/** 測って残した形 (Mamori は今も受け取り、TypeScript が断る): 本体・TypeScript が付ける番号。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, readonly number[]]>> = {
  // (辺・枝の値を返す形の**真偽**は 0.64 · MG-104 から決める —— `((1 || 2) || g)()` ほか 4 形は mamoriV64.test.ts へ移した)
  // 辺が名前 —— null にも関数にもならないかは型が要る。
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '?? の左辺が、数の名前を左辺に持つ ||'
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '?? の左辺が、数の名前を左辺に持つ &&'
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '?? の左辺が、数の名前'
};

describe('Mamori 0.63: ?? の左辺が辺・枝の値を返す形でも、null にも関数にもならないなら結果は必ず左辺として決める (MG-103)', () => {
  it('★ null にも関数にもならない式を左辺に置いた ?? の結果を、場所と全文つきで断る (字面・演算の結果・条件の式・|| / && / ??)', () => {
    for (const [expr] of SOLID) {
      const source = fn(leftOf(expr), P);
      expect(compile(source), expr).toEqual([at(source, '?? g)()', DIRECT(NN))]);
    }
  });

  it('断る形はどれも、TypeScript も「呼べない」と言う (守りが 2 層になった)', () => {
    const codes = tsCodesByName(Object.fromEntries(SOLID.map(([expr]) => [expr, tsFn(leftOf(expr), P)])));
    for (const [expr, expected] of SOLID) {
      // 番号の並び (場所の順) は綴りで変わるので、集まりとして比べる。
      expect([...(codes[expr] ?? [])].sort(), expr).toEqual([...expected].sort());
      expect((codes[expr] ?? []).some((c) => TS_UNCALLABLE.includes(c)), expr).toBe(true);
    }
  });

  it('★ 対照: null か関数になり得る式・辺が名前の式を左辺に置いた ?? は、今までどおり受け取る', () => {
    for (const [expr] of NOT_SOLID) {
      expect(compile(fn(leftOf(expr), P)), expr).toEqual([]);
    }
  });

  it('対照の形に TypeScript が付ける番号 —— 2349 が無い形は、結果が関数の側に決まる (どちらの層も呼ばせる)', () => {
    const codes = tsCodesByName(Object.fromEntries(NOT_SOLID.map(([expr]) => [expr, tsFn(leftOf(expr), P)])));
    for (const [expr, expected] of NOT_SOLID) {
      expect([...(codes[expr] ?? [])].sort(), expr).toEqual([...expected].sort());
    }
    // 走査が空虚でない床: 関数の側に決まる形と、TypeScript だけが断る形の両方が在る。
    expect(NOT_SOLID.filter(([, c]) => !c.includes(2349)).length).toBeGreaterThanOrEqual(8);
    // 0.67 · MG-107 から、結果の型に関数にならない値が混ざる形 (`c ? 1 : g` ほか 13 形) は Mamori も断るので、TypeScript だけが断る形は 15 → 3 に減った。
    // 0.68 · MG-108 から、?? が越える偽で null でない項 (`(a + 1) && g` の 0) も数えるので、3 → 1 に減った。
    expect(NOT_SOLID.filter(([, c]) => c.includes(2349)).length).toBeGreaterThanOrEqual(1);
  });

  it('★ 結果を置いた const を呼ぶ形を、場所と全文つきで断る (局所・別名・arrow の中・直下)', () => {
    for (const [name, form] of Object.entries(REFUSED_CONST)) {
      const source = fn(form.body, P, form.top);
      expect(compile(source), name).toEqual([at(source, form.token, PLACED(form.name, NN))]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(REFUSED_CONST).map(([name, form]) => [name, tsFn(form.body, P, form.top)])));
    for (const name of Object.keys(REFUSED_CONST)) {
      expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(true);
    }
  });

  it('★ 入れ子の左辺も、内側から順に決まる —— 断りは外側の ?? に 1 回だけ', () => {
    const nested = fn('return (((1 || g) ?? g) ?? g)();', P);
    expect(compile(nested)).toEqual([at(nested, '?? g)()', DIRECT(NN))]);
    const mixed = fn('return ((c ? (0 && g) ?? g : (null ?? "a") ?? g) ?? g)();', P);
    expect(compile(mixed)).toEqual([at(mixed, '?? g)()', DIRECT(NN))]);
    // 内側のどこか 1 つが null になり得れば、外側は決まらない —— 「必ず関数でない」では断らない。ただし `(0 && g) ?? g` は 0 を残す
    // (0 は偽で null でない) ので、0.68 · MG-108 からは結果の型に 0 が混ざる形として断る (TypeScript も 2349)。
    const halfNull = fn('return ((c ? (0 && g) ?? g : (null ?? null) ?? g) ?? g)();', P);
    expect(compile(halfNull)).toEqual([at(halfNull, '?? g)()', MIXED_OP_MSG('??'))]);
    // 0.64 (MG-104) から辺・枝の値を返す形の**真偽**も決める —— `(null ?? "a") || g` は必ず "a" (左辺が必ず真) なので、外側も決まる。
    const truthy = fn('return ((c ? (0 && g) ?? g : (null ?? "a") || g) ?? g)();', P);
    expect(compile(truthy)).toEqual([at(truthy, '?? g)()', DIRECT(NN))]);
  });

  it('0.60 の言い方は変わらない —— 右辺も関数でなければ「どちらの辺も…」のまま、左辺の中の形はその形の言い方のまま', () => {
    const cases: readonly [string, string, string][] = [
      ['(1 || g) ?? 2', '?? 2', BOTH('??')],
      ['(c ? 1 : 2) ?? 3', '?? 3', BOTH('??')],
      ['(0 && g) ?? "a"', '?? "a"', BOTH('??')],
      // `??` でない外側は、今までどおり自分の規則で答える (左辺の真偽は決めない —— 右辺も関数でないので「どちらの辺も」)。
      ['(c ? 1 : 2) || 3', '|| 3', BOTH('||')],
      ['true ? 1 : g', '? 1 : g', COND_TRUE],
    ];
    for (const [expr, token, what] of cases) {
      const source = fn(`return (${expr})();`, P);
      expect(compile(source), expr).toEqual([at(source, token, DIRECT(what))]);
    }
  });

  it('★ 別の Mamori の module から `use` で引いた const も呼べない (0.57 と同じ表で運ぶ)', () => {
    const call = 'export fn t() -> unknown {\n  return F();\n}\n';
    const m0 = (head: string): { path: string; source: string } => mod('m0', head + call);
    const cases: readonly [string, Files, string, string][] = [
      ['||', [mod('m1', 'export const F = (-1 || 2) ?? (() => 2);\n'), m0('use { F } from "./m1";\n')], 'F()', PLACED('F', NN)],
      ['別名を付けて引く', [mod('m1', 'export const K = (false ? null : 1) ?? (() => 2);\n'), m0('use { K alias F } from "./m1";\n')], 'F()', PLACED('F', NN)],
    ];
    for (const [name, files, token, message] of cases) {
      const last = files[files.length - 1]!;
      expect(diagnose(files), name).toEqual([at(last.source, token, message)]);
    }
    // 対照: 左辺が null になり得る形を置いた const は、引いても呼べる。
    expect(diagnose([mod('m1', 'export const F = (true ? null : 1) ?? (() => 2);\n'), m0('use { F } from "./m1";\n')])).toEqual([]);
  });

  it('断りは呼び出し 1 つにつき 1 回だけ —— 辺・枝の中の検めも、今までどおり 1 回だけ通る', () => {
    const left = fn('return ((1 || nope) ?? g)();', P);
    expect(compile(left)).toEqual([at(left, '?? g)()', DIRECT(NN)), at(left, 'nope', UNDECLARED('nope'))]);
    const right = fn('return ((c ? 1 : 2) ?? nope)();', P);
    expect(compile(right)).toEqual([at(right, '?? nope', DIRECT(NN)), at(right, 'nope', UNDECLARED('nope'))]);
  });

  it('★ 深い入れ子でも 1 回の下りで答える —— 条件の式 32 段・?? を 400 個つないだ形 (0.62 までは選ばれる枝を 2 度読み、20 段で 97 ms・2 段ごとに 4 倍だった)', () => {
    // 32 段: 枝を 2 度読む形へ戻すと 2 の 32 乗回の下りになり、この検査の時間切れで落ちる (28 段では速すぎて見分けられなかった —— 対照 S)。
    let deep = '1';
    for (let i = 0; i < 32; i++) deep = `(true ? ${deep} : g)`;
    const cond = compile(fn(`return ${deep}();`, P));
    expect(cond).toHaveLength(1);
    expect(cond[0]).toContain(DIRECT(COND_TRUE));
    const chain = fn(`return (${Array.from({ length: 400 }, () => '(1 || g)').join(' ?? ')} ?? g)();`, P);
    expect(compile(chain)).toEqual([at(chain, '?? g)()', DIRECT(NN))]);
    // 対照: 同じ長さで、関数になり得る辺だけをつないだ形は受け取る。
    expect(compile(fn(`return (${Array.from({ length: 400 }, () => 'g').join(' ?? ')})();`, P))).toEqual([]);
  });

  it('対照: 結果を読む形・メソッドを呼ぶ形は、今までどおり受け取り、TypeScript も通す', () => {
    const accepted: Readonly<Record<string, string>> = {
      '結果を読む': 'const f = (c ? 1 : 2) ?? 3; return f + 1;',
      '結果のメソッドをその場で呼ぶ': 'return ((c ? 1 : 2) ?? 3).toFixed(2);',
      '関数になり得る左辺 (g || 1) をそのまま呼ぶ': 'const f = (g || 1) ?? g; return f();',
    };
    for (const [name, body] of Object.entries(accepted)) expect(compile(fn(body, P)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(accepted).map(([name, body]) => [name, tsFn(body, P)])));
    // 「必ず null / undefined にならない」(2869) は呼べないの意味ではない —— 呼べないと言う番号が 1 つも無いことを見る。
    for (const name of Object.keys(accepted)) expect((codes[name] ?? []).filter((c) => c !== NEVER_NULLISH), name).toEqual([]);
  });

  it('測って残した形: Mamori は今も受け取り、TypeScript が断る (守りは tsc の 1 層のまま)', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body]]) => [name, tsFn(body, P)])));
    for (const [name, [body, expected]] of Object.entries(LEFT_TO_TSC)) {
      expect(compile(fn(body, P)), name).toEqual([]);
      expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
    }
  });
});
