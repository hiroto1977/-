import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.62 —— 単項の演算で真偽が決まる左辺・条件も、必ず片方の辺・枝として決める** (2026-11-29 · MG-102 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * 0.61 が真偽を綴りで決めるのは**字面**だけだった (`1 || g` / `0 && g` / `true ? 1 : g`)。字面に単項の演算を付けただけの形は
 * 「分からない」側へ倒れ、検査器を通り、生成物を `tsc` が断っていた (2349 —— 守りが `tsc` の 1 層。MG-101 が
 * 「左辺・条件が字面でない形は、真偽を決めない」と残した物):
 *
 * - `typeof x` —— 必ず真 (結果は必ず空でない文字列)。`(typeof a || g)()` / `(typeof a ? 1 : g)()`
 * - `!x` —— 相手の真偽が決まるなら、その逆。`(!0 || g)()` / `(!1 && g)()` / `(!typeof a && g)()` / `(!!1 || g)()`
 * - `-n` / `~n` —— 数の字面に付けた形は、値が 0 かどうか。`(-1 || g)()` / `(-0 && g)()` / `(~0 || g)()` / `(~0xFFFFFFFF && g)()`
 *
 * 相手が名前・呼び出し・文字列 (`!a` / `-a` / `-"a"`) は型と値が要るので、今までどおり「分からない」側へ倒して受け取る。
 * 断りの言い方は 0.61 と同じ (左辺が必ず真の `||`・左辺が必ず偽の `&&`・条件が必ず真 / 偽) —— 真偽を決める関数 (`staticTruthiness`) だけが広がった。
 * 運び方も 0.56〜0.61 と同じ 1 つなので、const に置いた形・別名・直下の const・別の Mamori の module から `use` で引いた名前も同じ答えになる。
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
/** この種類の式は必ず真 / 必ず偽だと TypeScript が言う番号。 */
const ALWAYS_TRUTHY = 2872;
const ALWAYS_FALSY = 2873;

const G = 'g: () => number';
const GA = `${G}, a: number`;
const OR = '左辺が必ず真の `||` の結果';
const AND_LEFT = '左辺が必ず偽の `&&` の結果';
const COND_TRUE = '条件が必ず真で、選ばれる枝が関数にならない条件の式の結果';
const COND_FALSE = '条件が必ず偽で、選ばれる枝が関数にならない条件の式の結果';
// 0.60 の言い方 (変えない)
const COND_BOTH = 'どちらの枝も関数にならない条件の式の結果';
const BOTH = (op: string): string => `どちらの辺も関数にならない \`${op}\` の結果`;
const AND_RIGHT = '右辺が関数にならない `&&` の結果';

/** 断る形 (その場で呼ぶ): 本体・引数・断りの場所を指す綴り (条件の式は `?`、2 項は演算子)・断りに置く言い方・TypeScript が付ける番号。 */
const REFUSED_DIRECT: Readonly<Record<string, readonly [string, string, string, string, readonly number[]]>> = {
  '||: 左辺が -1': ['return (-1 || g)();', G, '|| g', OR, [2349]],
  '||: 左辺が typeof': ['return (typeof a || g)();', GA, '|| g', OR, [2349]],
  '||: 左辺が !0': ['return (!0 || g)();', G, '|| g', OR, [2349]],
  '||: 左辺が ~0 (-1)': ['return (~0 || g)();', G, '|| g', OR, [2349]],
  '||: 左辺が ~1 (-2)': ['return (~1 || g)();', G, '|| g', OR, [2349]],
  '||: 左辺が !!1': ['return (!!1 || g)();', G, '|| g', OR, [2349]],
  '||: 左辺が !"" (空の文字列の逆)': ['return (!"" || g)();', G, '|| g', OR, [2349, ALWAYS_FALSY]],
  '||: 左辺が !null': ['return (!null || g)();', G, '|| g', OR, [2349, ALWAYS_FALSY]],
  '||: 左辺が -(-1)': ['return (-(-1) || g)();', G, '|| g', OR, [2349]],
  '||: 引数を付けて呼ぶ': ['return (-1 || g)(2);', G, '|| g', OR, [2349]],
  '&&: 左辺が !1': ['return (!1 && g)();', G, '&& g', AND_LEFT, [2349]],
  '&&: 左辺が -0': ['return (-0 && g)();', G, '&& g', AND_LEFT, [2349]],
  '&&: 左辺が !typeof': ['return (!typeof a && g)();', GA, '&& g', AND_LEFT, [2349]],
  '&&: 左辺が ~0xFFFFFFFF (0)': ['return (~0xFFFFFFFF && g)();', G, '&& g', AND_LEFT, [2349]],
  '&&: 左辺が ~4_294_967_295 (桁区切りを外して読む)': ['return (~4_294_967_295 && g)();', G, '&& g', AND_LEFT, [2349]],
  '&&: 左辺が !{} (物の字面の逆)': ['return (!{} && g)();', G, '&& g', AND_LEFT, [2349, ALWAYS_TRUTHY]],
  '条件の式: 条件が !0': ['return (!0 ? 1 : g)();', G, '? 1 : g', COND_TRUE, [2349]],
  '条件の式: 条件が !1': ['return (!1 ? g : 1)();', G, '? g : 1', COND_FALSE, [2349]],
  '条件の式: 条件が typeof': ['return (typeof a ? 1 : g)();', GA, '? 1 : g', COND_TRUE, [2349]],
  '条件の式: 条件が -1': ['return (-1 ? 1 : g)();', G, '? 1 : g', COND_TRUE, [2349]],
  '条件の式: 条件が -0': ['return (-0 ? g : 1)();', G, '? g : 1', COND_FALSE, [2349]],
  '条件の式: 条件が !typeof': ['return (!typeof a ? g : 1)();', GA, '? g : 1', COND_FALSE, [2349]],
  '条件の式: 条件が !undefined': ['return (!undefined ? 1 : g)();', G, '? 1 : g', COND_TRUE, [2349, ALWAYS_FALSY]],
  // 辺の中の同じ形 —— 0.60 の規則が、0.62 の形を「関数にならない辺」として数える。
  '条件の式の枝が、必ず左辺になる || (0.60 の言い方)': ['return (c ? 1 : (-1 || g))();', `${G}, c: boolean`, '? 1 :', COND_BOTH, [2349]],
  '&& の右辺が、必ず左辺になる && (0.60 の言い方)': ['return (b && (!1 && g))();', `${G}, b: boolean`, '&& (!1', AND_RIGHT, [2349]],
};

/** 断る形 (const を呼ぶ): 本体・引数・直下の宣言・断りの場所を指す綴り・呼んだ名前・断りに置く言い方。 */
interface RefusedConst {
  readonly body: string;
  readonly params?: string;
  readonly top?: string;
  readonly token: string;
  readonly name: string;
  readonly what: string;
}
const REFUSED_CONST: Readonly<Record<string, RefusedConst>> = {
  '||': { body: 'const f = -1 || g; return f();', params: G, token: 'f()', name: 'f', what: OR },
  '&&': { body: 'const f = !1 && g; return f();', params: G, token: 'f()', name: 'f', what: AND_LEFT },
  '条件の式 (真)': { body: 'const f = typeof a ? 1 : g; return f();', params: GA, token: 'f()', name: 'f', what: COND_TRUE },
  '条件の式 (偽)': { body: 'const f = -0 ? g : 1; return f();', params: G, token: 'f()', name: 'f', what: COND_FALSE },
  '別名': { body: 'const f = !0 || g; const h = f; return h();', params: G, token: 'h()', name: 'h', what: OR },
  'arrow の中から呼ぶ': { body: 'const f = ~0 ? 1 : g; const h = () => f(); return h;', params: G, token: 'f()', name: 'f', what: COND_TRUE },
  '直下の const': { top: 'const F = -1 || (() => 2);\n', body: 'return F();', token: 'F()', name: 'F', what: OR },
  '直下の別名': { top: 'const F = !1 && (() => 2);\nconst H = F;\n', body: 'return H();', token: 'H()', name: 'H', what: AND_LEFT },
};

/** 0.61 の字面と、綴りだけで決まる真偽 (`!` はこの逆になる)。 */
const LIT_TRUTHY: readonly string[] = ['1', '0.5', '0x10', '1_000', '"a"', '" "', 'true', '[1]', '[]', '{ a: 1 }', '/a/'];
const LIT_FALSY: readonly string[] = ['0', '0.0', '0x0', '""', 'false', 'null', 'undefined'];
/** 単項の演算だけで真偽が決まる形 (`a` は数の引数)。 */
const UNARY_TRUTHY: readonly string[] = [
  'typeof a', 'typeof 0', 'typeof ""', 'typeof null', 'typeof typeof a', 'typeof !a', 'typeof -a',
  '-1', '-0.5', '-0x10', '-1_000', '-(-1)', '~0', '~1', '~0.5', '~1_000', '~0x10', '~-2', '-~0', '~~1',
  '!0', '!""', '!false', '!null', '!undefined', '!-0', '!~-1', '!!1', '!!"a"', '!!typeof a', '!!!0', '!!-1',
];
const UNARY_FALSY: readonly string[] = [
  '-0', '-0.0', '-0x0', '-(-0)', '~-1', '~0xFFFFFFFF', '~4294967295', '~4_294_967_295', '~~0', '-~-1',
  '!1', '!"a"', '!true', '![1]', '![]', '!{ a: 1 }', '!/a/', '!-1', '!~0', '!typeof a', '!!0', '!!""', '!!null', '!!!1', '!!-0', '!!!typeof a',
];
/** 真偽を決めない形 (今までどおり受け取る): 相手が名前・呼び出し・文字列・配列・真偽に付けた `-` / `~`。 */
const UNKNOWN: readonly string[] = ['!a', '-a', '~a', '!!a', '-"a"', '-""', '~"a"', '-[1]', '~[]', '-true', '~false', '-null', '-!0', '~!1', '-typeof a', '~typeof a', '!-a', '!~a', '-(-a)', '!-"a"', '!-!0'];

/** 受け取る形 (本体・引数) —— 結果が関数の側に決まる。どれも TypeScript が通す。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '||: 左辺が -0 (結果は右辺)': ['return (-0 || g)();', G],
  '||: 左辺が !1': ['return (!1 || g)();', G],
  '||: 左辺が !typeof': ['return (!typeof a || g)();', GA],
  '&&: 左辺が !0 (結果は右辺)': ['return (!0 && g)();', G],
  '&&: 左辺が -1': ['return (-1 && g)();', G],
  '&&: 左辺が typeof': ['return (typeof a && g)();', GA],
  '||: -0 を置いた const を呼ぶ': ['const f = -0 || g; return f();', G],
  '必ず左辺になる || の結果を読む': ['const f = -1 || g; return f === -1 ? 0 : 1;', G],
};

/** 受け取る形 (結果は関数の側に決まり、実行時に投げない) —— TypeScript は「必ず真」だけを言い、「呼べない」とは言わない。 */
const CALLABLE_SIDE: Readonly<Record<string, readonly [string, string, readonly number[]]>> = {
  '||: 左辺が ![] (必ず偽 —— 結果は右辺)': ['return (![] || g)();', G, [ALWAYS_TRUTHY]],
};

/** 測って残した形 (Mamori は今も受け取り、TypeScript が断る): 本体・引数・TypeScript が付ける番号。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, string, readonly number[]]>> = {
  // 相手が名前 —— 型と値が要る。
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '|| の左辺が、名前に付けた !'
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '|| の左辺が、名前に付けた -'
  // 相手が数の字面でない `-` —— 文字列・配列を数へ直す規則は写していない。
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '|| の左辺が、文字列に付けた -'
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '|| の左辺が、配列に付けた -'
  // 選ばれる枝は関数 (実行時には投げない) —— TypeScript は条件の式の型を両枝の合わせで見るので断る。
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '条件が !0 で、真の枝が関数'
  // 左辺が、名前を辺に持つ形 —— null にも関数にもならないかは型が要る (必ず左辺になる `||` を左辺に置いた形は 0.63 · MG-103 が決める —— mamoriV63.test.ts)。
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '?? の左辺が、名前を左辺に持つ ||'
};

describe('Mamori 0.62: 単項の演算で真偽が決まる左辺・条件も、必ず片方の辺・枝として決める (MG-102)', () => {
  it('★ その場で呼ぶ形を、場所と全文つきで断る', () => {
    for (const [name, [body, params, token, what]] of Object.entries(REFUSED_DIRECT)) {
      const source = fn(body, params);
      expect(compile(source), name).toEqual([at(source, token, DIRECT(what))]);
    }
  });

  it('★ 結果を置いた const を呼ぶ形を、場所と全文つきで断る (局所・別名・直下)', () => {
    for (const [name, form] of Object.entries(REFUSED_CONST)) {
      const source = fn(form.body, form.params, form.top);
      expect(compile(source), name).toEqual([at(source, form.token, PLACED(form.name, form.what))]);
    }
  });

  it('断る形はどれも、TypeScript も「呼べない」と言う (守りが 2 層になった)', () => {
    const texts: Record<string, string> = {};
    for (const [name, [body, params]] of Object.entries(REFUSED_DIRECT)) texts[`direct: ${name}`] = tsFn(body, params);
    for (const [name, form] of Object.entries(REFUSED_CONST)) texts[`const: ${name}`] = tsFn(form.body, form.params, form.top);
    const codes = tsCodesByName(texts);
    for (const [name, [, , , , expected]] of Object.entries(REFUSED_DIRECT)) {
      // 番号の並び (場所の順) は綴りで変わるので、集まりとして比べる。
      expect([...(codes[`direct: ${name}`] ?? [])].sort(), name).toEqual([...expected].sort());
    }
    for (const name of Object.keys(texts)) {
      expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(true);
    }
  });

  /** 真偽が決まる式 1 つを、4 つの形 (`||` / `&&` / 条件の式の真の枝 / 偽の枝) に置いて、断りを全文で比べる。 */
  function expectTruthiness(expr: string, truthy: boolean): void {
    const run = (shape: string, token: string, what: string | undefined, message = DIRECT): void => {
      const source = fn(`return (${shape})();`, GA);
      expect(compile(source), shape).toEqual(what === undefined ? [] : [at(source, token, message(what))]);
    };
    run(`${expr} || g`, '|| g', truthy ? OR : undefined);
    run(`${expr} && g`, '&& g', truthy ? undefined : AND_LEFT);
    // 選ばれない枝が関数でない条件の式も、TypeScript は両枝の和で見る —— 0.67 · MG-107 から断る。
    if (truthy) run(`${expr} ? 1 : g`, '? 1 : g', COND_TRUE);
    else run(`${expr} ? 1 : g`, '? 1 : g', MIXED_COND, MIXED);
    if (truthy) run(`${expr} ? g : 1`, '? g : 1', MIXED_COND, MIXED);
    else run(`${expr} ? g : 1`, '? g : 1', COND_FALSE);
  }

  it('★ 単項の演算の真偽は綴りだけで決まる —— typeof は必ず真、-n / ~n は値が 0 かどうか、! はその逆', () => {
    for (const expr of UNARY_TRUTHY) expectTruthiness(expr, true);
    for (const expr of UNARY_FALSY) expectTruthiness(expr, false);
  });

  it('★ ! は 0.61 の字面の真偽を逆にし、!! は元へ戻す', () => {
    for (const lit of LIT_TRUTHY) {
      expectTruthiness(`!${lit}`, false);
      expectTruthiness(`!!${lit}`, true);
    }
    for (const lit of LIT_FALSY) {
      expectTruthiness(`!${lit}`, true);
      expectTruthiness(`!!${lit}`, false);
    }
  });

  it('相手が名前・文字列・配列・真偽の - / ~ と、名前の ! は真偽を決めない —— 0.67 · MG-107 からは、結果の型に関数にならない値が混ざるので 4 つの形とも断る', () => {
    for (const expr of UNKNOWN) {
      for (const [shape, token, what] of [
        [`${expr} || g`, '|| g', MIXED_OP('||')],
        [`${expr} && g`, '&& g', MIXED_OP('&&')],
        [`${expr} ? 1 : g`, '? 1 : g', MIXED_COND],
        [`${expr} ? g : 1`, '? g : 1', MIXED_COND],
      ] as const) {
        const source = fn(`return (${shape})();`, GA);
        expect(compile(source), shape).toEqual([at(source, token, MIXED(what))]);
      }
    }
  });

  it('0.60 の言い方は変わらない —— どちらの辺・枝も関数でなければ、左辺・条件が単項の演算でも「どちらの…」「右辺が…」のまま', () => {
    const cases: readonly [string, string, string][] = [
      ['-1 || 2', '|| 2', BOTH('||')],
      ['!0 || 2', '|| 2', BOTH('||')],
      ['!1 && 1', '&& 1', AND_RIGHT],
      ['-1 && 2', '&& 2', AND_RIGHT],
      ['typeof a ? 1 : 2', '? 1 : 2', COND_BOTH],
      ['!0 ? 1 : 2', '? 1 : 2', COND_BOTH],
    ];
    for (const [expr, token, what] of cases) {
      const source = fn(`return (${expr})();`, GA);
      expect(compile(source), expr).toEqual([at(source, token, DIRECT(what))]);
    }
  });

  it('★ 別の Mamori の module から `use` で引いた const も呼べない (0.57 と同じ表で運ぶ)', () => {
    const call = 'export fn t() -> unknown {\n  return F();\n}\n';
    const m0 = (head: string): { path: string; source: string } => mod('m0', head + call);
    const cases: readonly [string, Files, string, string][] = [
      ['||', [mod('m1', 'export const F = -1 || (() => 2);\n'), m0('use { F } from "./m1";\n')], 'F()', PLACED('F', OR)],
      ['別名を付けて引く', [mod('m1', 'export const K = !1 && (() => 2);\n'), m0('use { K alias F } from "./m1";\n')], 'F()', PLACED('F', AND_LEFT)],
      ['条件の式', [mod('m1', 'export const F = !0 ? 1 : (() => 2);\n'), m0('use { F } from "./m1";\n')], 'F()', PLACED('F', COND_TRUE)],
    ];
    for (const [name, files, token, message] of cases) {
      const last = files[files.length - 1]!;
      expect(diagnose(files), name).toEqual([at(last.source, token, message)]);
    }
  });

  it('断りは呼び出し 1 つにつき 1 回だけ —— 決め手でない辺・枝の検めも、今までどおり 1 回だけ通る', () => {
    const right = fn('return (-1 || nope)();');
    expect(compile(right)).toEqual([at(right, '|| nope', DIRECT(OR)), at(right, 'nope', UNDECLARED('nope'))]);
    const operand = fn('return (typeof nope || g)();', G);
    expect(compile(operand)).toEqual([at(operand, '|| g', DIRECT(OR)), at(operand, 'nope', UNDECLARED('nope'))]);
    const branch = fn('return (!0 ? 1 : nope)();');
    expect(compile(branch)).toEqual([at(branch, '? 1', DIRECT(COND_TRUE)), at(branch, 'nope', UNDECLARED('nope'))]);
  });

  it('対照: 結果が関数の側に決まる形・読む形は、今までどおり受け取り、TypeScript も通す', () => {
    for (const [name, [body, params]] of Object.entries(ACCEPTED)) {
      expect(compile(fn(body, params)), name).toEqual([]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const name of Object.keys(ACCEPTED)) expect(codes[name], name).toEqual([]);
  });

  it('対照: 結果が関数の側に決まる形は受け取る —— TypeScript が言うのは「必ず真」だけで、「呼べない」とは言わない', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(CALLABLE_SIDE).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const [name, [body, params, expected]] of Object.entries(CALLABLE_SIDE)) {
      expect(compile(fn(body, params)), name).toEqual([]);
      expect(codes[name], name).toEqual(expected);
      expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), name).toBe(false);
    }
  });

  it('測って残した形: Mamori は今も受け取り、TypeScript が断る (守りは tsc の 1 層のまま)', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const [name, [body, params, expected]] of Object.entries(LEFT_TO_TSC)) {
      expect(compile(fn(body, params)), name).toEqual([]);
      expect([...(codes[name] ?? [])].sort(), name).toEqual([...expected].sort());
    }
  });
});
