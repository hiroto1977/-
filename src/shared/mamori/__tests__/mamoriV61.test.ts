import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.61 —— 必ず片方の辺・枝になり、それが関数にならない `??` / `||` / `&&` / 条件の式の結果を呼ばせない** (2026-11-29 · MG-101 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * 0.60 が見るのは「どちらの辺・枝も関数でない」(`&&` は右辺) だけだった —— だから、**左辺・条件が字面で、結果が必ず片方に決まる**形は、
 * もう片方が名前なら検査器を通り、生成物を `tsc` が断っていた (2349 ほか —— 守りが `tsc` の 1 層。MG-100 が
 * 「必ず片方の辺になる形を、その辺だけで決めてはいない」と残した物):
 *
 * - `1 || g` / `[1] || g` —— 左辺が必ず真の字面なら、結果は必ず左辺 (関数でない)
 * - `0 && g` / `null && g` —— 左辺が必ず偽の字面なら、結果は必ず左辺
 * - `1 ?? g` / `(a + 1) ?? g` —— 左辺が null / undefined にならない (字面・関数にならない演算の結果) なら、結果は必ず左辺
 * - `true ? 1 : g` / `0 ? g : "a"` —— 条件が字面なら、選ばれる枝が関数でないと分かるとき
 *
 * 字面の真偽は綴りだけで決める (`literalTruthiness`): 偽は `false` / `null` / `undefined` / 0 / 空の文字列、真はそれ以外の字面。
 * 字面でない左辺・条件 (名前・`-a`) は「分からない」側へ倒し、今までどおり受け取る (`-1` / `typeof a` は 0.62 · MG-102 が決める)。
 * 結果が関数の側に決まる形 (`0 || g` / `1 && g` / `null ?? g` / `true ? g : 1`) も、今までどおり受け取る。
 *
 * 0.60 の言い方 (どちらの辺も・右辺が・どちらの枝も) は変えない —— 0.61 の言い方は、0.60 が答えない形にだけ出る。
 * 運び方は 0.56〜0.60 と同じ 1 つ (`nonFunctionText` → `uncallableInitText` → 束縛の `valueField` → project の表) なので、
 * const に置いた形・別名・直下の const・別の Mamori の module から `use` で引いた名前・辺の中の同じ形も同じ答えになる。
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
/** 結果の型に関数にならない値が混ざる形の断り (0.67 · MG-107 —— 条件の式は両枝の和なので、選ばれる枝が関数でも断る)。 */
const MIXED = (what: string): string => `[M6] ${what}は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const MIXED_COND = '関数にならない値が混ざる条件の式の結果';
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
/** `??` の左辺が null / undefined にならないと TypeScript が言う番号 (右辺に届かない)。 */
const NEVER_NULLISH = 2869;
/** `??` の左辺が必ず null / undefined だと TypeScript が言う番号。 */
const ALWAYS_NULLISH = 2871;
/** この種類の式は必ず真 / 必ず偽だと TypeScript が言う番号。 */
const ALWAYS_TRUTHY = 2872;
const ALWAYS_FALSY = 2873;

const G = 'g: () => number';
const OR = '左辺が必ず真の `||` の結果';
const AND_LEFT = '左辺が必ず偽の `&&` の結果';
const NULLISH = '左辺が null / undefined にならない `??` の結果';
const COND_TRUE = '条件が必ず真で、選ばれる枝が関数にならない条件の式の結果';
const COND_FALSE = '条件が必ず偽で、選ばれる枝が関数にならない条件の式の結果';
// 0.60 の言い方 (変えない)
const COND_BOTH = 'どちらの枝も関数にならない条件の式の結果';
const BOTH = (op: string): string => `どちらの辺も関数にならない \`${op}\` の結果`;
const AND_RIGHT = '右辺が関数にならない `&&` の結果';

/** 断る形 (その場で呼ぶ): 本体・引数・断りの場所を指す綴り (条件の式は `?`、2 項は演算子)・断りに置く言い方・TypeScript が付ける番号。 */
const REFUSED_DIRECT: Readonly<Record<string, readonly [string, string, string, string, readonly number[]]>> = {
  '||: 左辺が 0 でない数': ['return (1 || g)();', G, '|| g', OR, [2349]],
  '||: 左辺が空でない文字列': ['return ("a" || g)();', G, '|| g', OR, [2349, ALWAYS_TRUTHY]],
  '||: 左辺が配列の字面': ['return ([1] || g)();', G, '|| g', OR, [2349, ALWAYS_TRUTHY]],
  '||: 左辺が物の字面': ['return ({ a: 1 } || g)();', G, '|| g', OR, [2349, ALWAYS_TRUTHY]],
  '||: 左辺が true': ['return (true || g)();', G, '|| g', OR, [2349]],
  '||: 左辺が正規表現の字面': ['return (/a/ || g)();', G, '|| g', OR, [2349, ALWAYS_TRUTHY]],
  '||: 引数を付けて呼ぶ': ['return (1 || g)(2);', G, '|| g', OR, [2349]],
  '&&: 左辺が 0': ['return (0 && g)();', G, '&& g', AND_LEFT, [2349]],
  '&&: 左辺が空の文字列': ['return ("" && g)();', G, '&& g', AND_LEFT, [2349, ALWAYS_FALSY]],
  '&&: 左辺が false': ['return (false && g)();', G, '&& g', AND_LEFT, [2349]],
  '&&: 左辺が null': ['return (null && g)();', G, '&& g', AND_LEFT, [2721, ALWAYS_FALSY]],
  '&&: 左辺が undefined': ['return (undefined && g)();', G, '&& g', AND_LEFT, [2722, ALWAYS_FALSY]],
  '??: 左辺が数': ['return (1 ?? g)();', G, '?? g', NULLISH, [2349, NEVER_NULLISH]],
  '??: 左辺が空の文字列': ['return ("" ?? g)();', G, '?? g', NULLISH, [2349, NEVER_NULLISH]],
  '??: 左辺が false': ['return (false ?? g)();', G, '?? g', NULLISH, [2349, NEVER_NULLISH]],
  '??: 左辺が true': ['return (true ?? g)();', G, '?? g', NULLISH, [2349, NEVER_NULLISH]],
  '??: 左辺が配列の字面': ['return ([1] ?? g)();', G, '?? g', NULLISH, [2349, NEVER_NULLISH]],
  '??: 左辺が 2 項の演算の結果': ['return ((a + 1) ?? g)();', `${G}, a: number`, '?? g', NULLISH, [2349, NEVER_NULLISH]],
  '??: 左辺が ! の結果': ['return (!a ?? g)();', `${G}, a: boolean`, '?? g', NULLISH, [2349, NEVER_NULLISH]],
  '??: 左辺が typeof の結果': ['return (typeof a ?? g)();', `${G}, a: number`, '?? g', NULLISH, [2349, NEVER_NULLISH]],
  '条件の式: 条件が true で、真の枝が数': ['return (true ? 1 : g)();', G, '? 1 : g', COND_TRUE, [2349]],
  '条件の式: 条件が false で、偽の枝が数': ['return (false ? g : 1)();', G, '? g : 1', COND_FALSE, [2349]],
  '条件の式: 条件が 0 でない数': ['return (1 ? "a" : g)();', G, '? "a"', COND_TRUE, [2349]],
  '条件の式: 条件が 0': ['return (0 ? g : "a")();', G, '? g', COND_FALSE, [2349]],
  '条件の式: 条件が配列の字面': ['return ([1] ? 2 : g)();', G, '? 2', COND_TRUE, [2349, ALWAYS_TRUTHY]],
  '条件の式: 条件が null': ['return (null ? g : 2)();', G, '? g', COND_FALSE, [2349, ALWAYS_FALSY]],
  '条件の式: 選ばれる枝が、必ず左辺になる ||': ['return (true ? (1 || g) : g)();', G, '? (1', COND_TRUE, [2349]],
  // 辺の中の同じ形 —— 0.60 の規則 (どちらの辺も・右辺が・どちらの枝も) が、0.61 の形を「関数にならない辺」として数える。
  '条件の式の枝が、必ず左辺になる || (0.60 の言い方)': ['return (c ? 1 : (2 || g))();', `${G}, c: boolean`, '? 1 :', COND_BOTH, [2349, ALWAYS_TRUTHY]],
  '&& の右辺が、必ず左辺になる && (0.60 の言い方)': ['return (a && (0 && g))();', `${G}, a: boolean`, '&& (0', AND_RIGHT, [2349]],
  '|| の両辺が、必ず左辺になる形 (0.60 の言い方)': ['return ((1 ?? g) || (0 && g))();', G, '|| (0', BOTH('||'), [2349, NEVER_NULLISH]],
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
  '||': { body: 'const f = 1 || g; return f();', params: G, token: 'f()', name: 'f', what: OR },
  '&&': { body: 'const f = 0 && g; return f();', params: G, token: 'f()', name: 'f', what: AND_LEFT },
  '??': { body: 'const f = 1 ?? g; return f();', params: G, token: 'f()', name: 'f', what: NULLISH },
  '条件の式 (真)': { body: 'const f = true ? 1 : g; return f();', params: G, token: 'f()', name: 'f', what: COND_TRUE },
  '条件の式 (偽)': { body: 'const f = false ? g : 1; return f();', params: G, token: 'f()', name: 'f', what: COND_FALSE },
  '型を書いた const': { body: 'const f: string | (() => number) = "a" || g; return f();', params: G, token: 'f()', name: 'f', what: OR },
  '別名': { body: 'const f = [1] || g; const h = f; return h();', params: G, token: 'h()', name: 'h', what: OR },
  '別名の別名': { body: 'const f = "" && g; const h = f; const k = h; return k();', params: G, token: 'k()', name: 'k', what: AND_LEFT },
  '入れ子のブロックから呼ぶ': { body: 'const f = 1 ?? g; if (c) { return f(); } return 0;', params: `${G}, c: boolean`, token: 'f()', name: 'f', what: NULLISH },
  'arrow の中から呼ぶ': { body: 'const f = true ? 1 : g; const h = () => f(); return h;', params: G, token: 'f()', name: 'f', what: COND_TRUE },
  '直下の const': { top: 'const F = 1 || (() => 2);\n', body: 'return F();', token: 'F()', name: 'F', what: OR },
  '直下の const (型あり)': { top: 'const F: number | (() => number) = 0 && (() => 2);\n', body: 'return F();', token: 'F()', name: 'F', what: AND_LEFT },
  '直下の別名': { top: 'const F = true ? "a" : (() => 2);\nconst H = F;\n', body: 'return H();', token: 'H()', name: 'H', what: COND_TRUE },
  '直下の const を局所へ写して呼ぶ': { top: 'const F = 1 ?? (() => 2);\n', body: 'const h = F; return h();', token: 'h()', name: 'h', what: NULLISH },
};

/** 字面と、綴りだけで決まる真偽。 */
const TRUTHY: readonly string[] = ['1', '10', '100', '0.5', '0.05', '1.0', '0x10', '0x01', '0X1', '1_000', '"a"', '" "', "'0'", '"false"', 'true', '[1]', '[]', '{ a: 1 }', '/a/'];
const FALSY: readonly string[] = ['0', '0.0', '0.00', '0x0', '0x00', '0X0', '""', "''", 'false', 'null', 'undefined'];

/** 受け取る形 (本体・引数) —— 結果が関数の側に決まる。どれも TypeScript が通す。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '||: 左辺が 0 (結果は右辺)': ['return (0 || g)();', G],
  '||: 左辺が false': ['return (false || g)();', G],
  '||: 左辺が 16 進の 0': ['return (0x0 || g)();', G],
  '||: 左辺が小数の 0': ['return (0.0 || g)();', G],
  '&&: 左辺が 0 でない数 (結果は右辺)': ['return (1 && g)();', G],
  '&&: 左辺が true': ['return (true && g)();', G],
  '||: 0 を置いた const を呼ぶ': ['const f = 0 || g; return f();', G],
  '&&: 1 を置いた const を呼ぶ': ['const f = 1 && g; return f();', G],
  '必ず左辺になる || の結果を読む': ['const f = 1 || g; return f === 1 ? 0 : 1;', G],
  '必ず左辺になる || の結果のメソッドを呼ぶ': ['return (1 || 2).toFixed(2);', ''],
  '外の const を、内側のブロックの arrow の const で隠して呼ぶ': ['const f = 1 || g; if (c) { const f = () => 2; return f(); } return f;', `${G}, c: boolean`],
};

/** 受け取る形 (結果は関数の側に決まり、実行時に投げない) —— TypeScript は「必ず真 / 必ず偽 / 必ず null」だけを言い、「呼べない」とは言わない。 */
const CALLABLE_SIDE: Readonly<Record<string, readonly [string, string, readonly number[]]>> = {
  '||: 左辺が空の文字列 (結果は右辺)': ['return ("" || g)();', G, [ALWAYS_FALSY]],
  '||: 左辺が null': ['return (null || g)();', G, [ALWAYS_FALSY]],
  '&&: 左辺が空でない文字列 (結果は右辺)': ['return ("a" && g)();', G, [ALWAYS_TRUTHY]],
  '&&: 左辺が配列の字面': ['return ([1] && g)();', G, [ALWAYS_TRUTHY]],
  '&&: 左辺が 10 (1 と違い、TypeScript は「必ず真」と言う)': ['return (10 && g)();', G, [ALWAYS_TRUTHY]],
  '??: 左辺が null (結果は右辺)': ['return (null ?? g)();', G, [ALWAYS_NULLISH]],
  '??: 左辺が undefined': ['return (undefined ?? g)();', G, [ALWAYS_NULLISH]],
};

/** 測って残した形 (Mamori は今も受け取り、TypeScript が断る): 本体・引数・直下の宣言・TypeScript が付ける番号。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, string, string, readonly number[]]>> = {
  // 選ばれる枝は関数 (実行時には投げない) —— TypeScript は条件の式の型を両枝の合わせで見るので断る。
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '条件が true で、真の枝が関数'
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '条件が false で、偽の枝が関数'
  // 左辺・条件が、名前に付けた演算の結果・名前 —— 真偽は綴りだけでは決めない
  // (字面に付けた `!` / `-` / `~` と `typeof` は 0.62 · MG-102 が決める —— mamoriV62.test.ts)。
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '|| の左辺が、名前に付けた - の結果'
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '|| の左辺が、名前に付けた ! の結果'
  // (0.66 · MG-106 で直した —— 型を関数にならない型と宣言した名前を、辺・枝に置いた形) '|| の左辺が数の名前'
  // 左辺が辺・枝の値を返す形で、null になり得る (必ず左辺になる `||` を左辺に置いた形は 0.63 · MG-103 が決める —— mamoriV63.test.ts)。
  // (0.67 · MG-107 で直した —— 結果の型に関数にならない値が混ざる形) '?? の左辺が、null になり得る条件の式'
  'let に置いた形を呼ぶ': ['let f = 1 || g; return f();', G, '', [2349]],
  // (0.65 · MG-105 で直した —— 型を数と宣言した名前を呼ぶ形は mamoriV65.test.ts へ) '直下の let を呼ぶ'
};

describe('Mamori 0.61: 必ず片方の辺・枝になり、それが関数にならない ?? / || / && / 条件の式の結果を呼ばせない (MG-101)', () => {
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

  it('★ 字面の真偽は綴りだけで決まる —— 真の字面は || と条件の式の真の枝、偽の字面は && と偽の枝を決める', () => {
    const refused = (expr: string): string[] => compile(fn(`return (${expr})();`, G));
    const where = (expr: string, token: string, what: string, message = DIRECT): string[] => {
      const source = fn(`return (${expr})();`, G);
      return [at(source, token, message(what))];
    };
    for (const lit of TRUTHY) {
      expect(refused(`${lit} || g`), `${lit} || g`).toEqual(where(`${lit} || g`, '|| g', OR));
      expect(refused(`${lit} && g`), `${lit} && g`).toEqual([]);
      expect(refused(`${lit} ? 1 : g`), `${lit} ? 1 : g`).toEqual(where(`${lit} ? 1 : g`, '? 1 : g', COND_TRUE));
      // 選ばれる枝は関数だが、TypeScript は両枝の和で見る —— 0.67 · MG-107 から断る。
      expect(refused(`${lit} ? g : 1`), `${lit} ? g : 1`).toEqual(where(`${lit} ? g : 1`, '? g : 1', MIXED_COND, MIXED));
    }
    for (const lit of FALSY) {
      expect(refused(`${lit} || g`), `${lit} || g`).toEqual([]);
      expect(refused(`${lit} && g`), `${lit} && g`).toEqual(where(`${lit} && g`, '&& g', AND_LEFT));
      expect(refused(`${lit} ? 1 : g`), `${lit} ? 1 : g`).toEqual(where(`${lit} ? 1 : g`, '? 1 : g', MIXED_COND, MIXED));
      expect(refused(`${lit} ? g : 1`), `${lit} ? g : 1`).toEqual(where(`${lit} ? g : 1`, '? g : 1', COND_FALSE));
    }
  });

  it('★ ?? の左辺: null / undefined でない字面と、関数にならない演算の結果は断る —— null / undefined は右辺で決まる', () => {
    const params = `${G}, a: number`;
    const refused = (expr: string): string[] => compile(fn(`return (${expr})();`, params));
    const neverNullish = [...TRUTHY, ...FALSY.filter((l) => l !== 'null' && l !== 'undefined'), '(a + 1)', '-a', '!a', '~a', 'typeof a', '(a === 1)', '(a < 1)'];
    for (const left of neverNullish) {
      const source = fn(`return (${left} ?? g)();`, params);
      expect(refused(`${left} ?? g`), `${left} ?? g`).toEqual([at(source, '?? g', DIRECT(NULLISH))]);
    }
    for (const left of ['null', 'undefined']) {
      expect(refused(`${left} ?? g`), `${left} ?? g`).toEqual([]);
      // 右辺も関数でなければ、0.60 の言い方で断る。
      const source = fn(`return (${left} ?? 1)();`, params);
      expect(refused(`${left} ?? 1`), `${left} ?? 1`).toEqual([at(source, '?? 1', DIRECT(BOTH('??')))]);
    }
  });

  it('0.60 の言い方は変わらない —— どちらの辺・枝も関数でなければ、左辺・条件が字面でも「どちらの…」「右辺が…」のまま', () => {
    const cases: readonly [string, string, string][] = [
      ['1 || 2', '|| 2', BOTH('||')],
      ['1 ?? 2', '?? 2', BOTH('??')],
      ['0 && 1', '&& 1', AND_RIGHT],
      ['1 && 2', '&& 2', AND_RIGHT],
      ['true ? 1 : 2', '? 1 : 2', COND_BOTH],
      ['false ? 1 : 2', '? 1 : 2', COND_BOTH],
    ];
    for (const [expr, token, what] of cases) {
      const source = fn(`return (${expr})();`);
      expect(compile(source), expr).toEqual([at(source, token, DIRECT(what))]);
    }
  });

  it('★ 別の Mamori の module から `use` で引いた const も呼べない (0.57 と同じ表で運ぶ)', () => {
    const call = 'export fn t() -> unknown {\n  return F();\n}\n';
    const m0 = (head: string, body = call): { path: string; source: string } => mod('m0', head + body);
    const cases: readonly [string, Files, string, string][] = [
      ['||', [mod('m1', 'export const F = 1 || (() => 2);\n'), m0('use { F } from "./m1";\n')], 'F()', PLACED('F', OR)],
      ['別名を付けて引く', [mod('m1', 'export const K = 0 && (() => 2);\n'), m0('use { K alias F } from "./m1";\n')], 'F()', PLACED('F', AND_LEFT)],
      [
        '3 つの module をまたぐ別名',
        [mod('m2', 'export const A = 1 ?? (() => 2);\n'), mod('m1', 'use { A } from "./m2";\nexport const B = A;\n'), m0('use { B alias F } from "./m1";\n')],
        'F()',
        PLACED('F', NULLISH),
      ],
      [
        '引いた名前を局所の const へ写して呼ぶ',
        [mod('m1', 'export const F = true ? 1 : (() => 2);\n'), m0('use { F } from "./m1";\n', 'export fn t() -> unknown {\n  const h = F;\n  return h();\n}\n')],
        'h()',
        PLACED('h', COND_TRUE),
      ],
    ];
    for (const [name, files, token, message] of cases) {
      const last = files[files.length - 1]!;
      expect(diagnose(files), name).toEqual([at(last.source, token, message)]);
    }
  });

  it('断りは呼び出し 1 つにつき 1 回だけ —— 決め手でない辺・枝と引数の検めも、今までどおり 1 回だけ通る', () => {
    const nested = fn('const f = 1 || g; return f(f());', G);
    expect(compile(nested)).toEqual([`${FILE}:2:28: ${PLACED('f', OR)}`, `${FILE}:2:30: ${PLACED('f', OR)}`]);
    const right = fn('return (1 || nope)();');
    expect(compile(right)).toEqual([at(right, '|| nope', DIRECT(OR)), at(right, 'nope', UNDECLARED('nope'))]);
    const branch = fn('return (true ? 1 : nope)();');
    expect(compile(branch)).toEqual([at(branch, '? 1', DIRECT(COND_TRUE)), at(branch, 'nope', UNDECLARED('nope'))]);
    const args = fn('return (0 && g)(nope);', G);
    expect(compile(args)).toEqual([at(args, '&& g', DIRECT(AND_LEFT)), at(args, 'nope', UNDECLARED('nope'))]);
  });

  it('対照: 結果が関数の側に決まる形・読む形・メソッドを呼ぶ形は、今までどおり受け取り、TypeScript も通す', () => {
    for (const [name, [body, params]] of Object.entries(ACCEPTED)) {
      expect(compile(fn(body, params)), name).toEqual([]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const name of Object.keys(ACCEPTED)) expect(codes[name], name).toEqual([]);
  });

  it('対照: 結果が関数の側に決まる形は受け取る —— TypeScript が言うのは「必ず真 / 必ず偽 / 必ず null」だけで、「呼べない」とは言わない', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(CALLABLE_SIDE).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const [name, [body, params, expected]] of Object.entries(CALLABLE_SIDE)) {
      expect(compile(fn(body, params)), name).toEqual([]);
      expect(codes[name], name).toEqual(expected);
      expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), name).toBe(false);
    }
  });

  it('対照 (測って残した形): 選ばれる枝が関数・左辺が字面でない・let は、Mamori は今も受け取り、TypeScript が断る', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body, params, top]]) => [name, tsFn(body, params, top)])));
    for (const [name, [body, params, top, expected]] of Object.entries(LEFT_TO_TSC)) {
      expect(compile(fn(body, params, top)), name).toEqual([]);
      expect(codes[name], name).toEqual(expected);
    }
  });
});
