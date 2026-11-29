import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.60 —— 辺・枝がどれも関数にならない `??` / `||` / `&&` / 条件の式の結果を呼ばせない** (2026-11-28 · MG-100 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * 0.59 は、辺の値をそのまま返す `??` / `||` / `&&` と条件の式を「関数を返し得る」として丸ごと通していた ——
 * だから `const f = c ? 1 : 2; f()` / `(1 || 2)()` / `(a && 1)()` は検査器を通り、生成物を `tsc` が断っていた (2349 —— 守りが `tsc` の 1 層。
 * MG-099 が「両方の辺が関数でないと綴りだけで分かるときだけ断る、という絞り方は足せる」と残した物)。
 * 0.60 は**決め手の辺・枝が、関数でないと綴りだけで分かる**ときだけ、検査器 (M6) で断る:
 *
 * - `a ?? b` / `a || b` —— どちらの辺も (結果は必ずどちらかの辺)
 * - `a && b` —— 右辺 (左辺が返るのは偽の値のときだけで、偽の値は関数ではない)
 * - `c ? a : b` —— どちらの枝も
 *
 * 「関数でないと綴りだけで分かる」は 0.58 / 0.59 と同じ 1 つ (`nonFunctionText` —— 字面・関数にならない演算の結果・この周の形) で、
 * 辺の中の同じ形も数える (`c ? 1 : (d ? 2 : 3)`)。決め手の辺が名前・呼び出し・メンバなら型が要るので、今までどおり受け取る
 * (`(a ?? b)()` は正しい形 —— この検査の対照が数える)。
 *
 * 運び方は 0.56〜0.59 と同じ 1 つ (`uncallableInitText` → 束縛の `valueField` → project の表 `valueConsts`) なので、
 * 別名・直下の const・別の Mamori の module から `use` で引いた名前も同じ答えになる。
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

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り —— 断りの場所は、呼んだ名前・単項の演算子の頭・2 項の演算子。 */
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

const NOT_CALLABLE: readonly number[] = [2349];
/** `??` の左辺が null / undefined にならないと TypeScript が言う番号 (右辺に届かない)。 */
const NEVER_NULLISH = 2869;
/** `??` の左辺が必ず null / undefined だと TypeScript が言う番号。 */
const ALWAYS_NULLISH = 2871;
/** 呼ぶ相手が null かもしれないと TypeScript が言う番号。 */
const MAYBE_NULL = 2721;
/** 関数を条件に置くと必ず真だと TypeScript が言う番号。 */
const ALWAYS_DEFINED = 2774;

const COND = 'どちらの枝も関数にならない条件の式の結果';
const BOTH = (op: string): string => `どちらの辺も関数にならない \`${op}\` の結果`;
const AND = '右辺が関数にならない `&&` の結果';

/** 断る形 (const を呼ぶ): 本体・引数・直下の宣言・断りの場所を指す綴り・呼んだ名前・断りに置く言い方・TypeScript が付ける番号。 */
interface RefusedConst {
  readonly body: string;
  readonly params?: string;
  readonly top?: string;
  readonly token: string;
  readonly name: string;
  readonly what: string;
  readonly ts?: readonly number[];
}
const REFUSED_CONST: Readonly<Record<string, RefusedConst>> = {
  '条件の式 (数どうし)': { body: 'const f = c ? 1 : 2; return f();', params: 'c: boolean', token: 'f()', name: 'f', what: COND },
  '条件の式 (文字列と配列)': { body: 'const f = c ? "a" : [1]; return f();', params: 'c: boolean', token: 'f()', name: 'f', what: COND },
  '条件の式 (演算の結果どうし)': { body: 'const f = c ? -a : a + 1; return f();', params: 'c: boolean, a: number', token: 'f()', name: 'f', what: COND },
  '条件の式の枝が条件の式': { body: 'const f = c ? 1 : (d ? 2 : 3); return f();', params: 'c: boolean, d: boolean', token: 'f()', name: 'f', what: COND },
  '条件の式の枝が ||': { body: 'const f = c ? (a === 1 || 0) : 2; return f();', params: 'c: boolean, a: number', token: 'f()', name: 'f', what: COND },
  '条件の式 (引数を付けて呼ぶ)': { body: 'const f = c ? 1 : 2; return f(1, 2);', params: 'c: boolean', token: 'f(1', name: 'f', what: COND },
  '|| (字面どうし)': { body: 'const f = 1 || 2; return f();', token: 'f()', name: 'f', what: BOTH('||') },
  '|| (比べと数)': { body: 'const f = (a === b) || 0; return f();', params: 'a: number, b: number', token: 'f()', name: 'f', what: BOTH('||') },
  '|| の辺が条件の式': { body: 'const f = (c ? 0 : 1) || 2; return f();', params: 'c: boolean', token: 'f()', name: 'f', what: BOTH('||') },
  '?? (字面どうし)': { body: 'const f = 1 ?? 2; return f();', token: 'f()', name: 'f', what: BOTH('??'), ts: [NEVER_NULLISH, 2349] },
  '?? (null と数)': { body: 'const f = null ?? 1; return f();', token: 'f()', name: 'f', what: BOTH('??'), ts: [ALWAYS_NULLISH, 2349] },
  '?? (演算の結果と数)': { body: 'const f = (a + 1) ?? 0; return f();', params: 'a: number', token: 'f()', name: 'f', what: BOTH('??'), ts: [NEVER_NULLISH, 2349] },
  '&& (真偽と数)': { body: 'const f = a && 1; return f();', params: 'a: boolean', token: 'f()', name: 'f', what: AND },
  '&& (左辺が関数でも、右辺が数)': { body: 'const f = g && 1; return f();', params: 'g: (() => number) | null', token: 'f()', name: 'f', what: AND, ts: [2349, MAYBE_NULL] },
  '&& の右辺が条件の式': { body: 'const f = a && (c ? 1 : 2); return f();', params: 'a: boolean, c: boolean', token: 'f()', name: 'f', what: AND },
  '型を書いた const': { body: 'const f: number = c ? 1 : 2; return f();', params: 'c: boolean', token: 'f()', name: 'f', what: COND },
  '別名': { body: 'const f = c ? 1 : 2; const g = f; return g();', params: 'c: boolean', token: 'g()', name: 'g', what: COND },
  '別名の別名': { body: 'const f = a && 1; const g = f; const h = g; return h();', params: 'a: boolean', token: 'h()', name: 'h', what: AND },
  '入れ子のブロックから呼ぶ': { body: 'const f = 1 || 2; if (c) { return f(); } return 0;', params: 'c: boolean', token: 'f()', name: 'f', what: BOTH('||') },
  'arrow の中から呼ぶ': { body: 'const f = c ? 1 : 2; const h = () => f(); return h;', params: 'c: boolean', token: 'f()', name: 'f', what: COND },
  '直下の const (型あり)': { top: 'const F: number = true ? 1 : 2;\n', body: 'return F();', token: 'F()', name: 'F', what: COND },
  '直下の const (型なし)': { top: 'const F = 1 || 2;\n', body: 'return F();', token: 'F()', name: 'F', what: BOTH('||') },
  '直下の別名': { top: 'const F = true && 1;\nconst G = F;\n', body: 'return G();', token: 'G()', name: 'G', what: AND },
  '直下の const を局所へ写して呼ぶ': { top: 'const F = true ? "a" : "b";\n', body: 'const g = F; return g();', token: 'g()', name: 'g', what: COND },
};

/** 断る形 (その場で呼ぶ): 本体・引数・断りの場所を指す綴り (条件の式は `?`、2 項は演算子)・断りに置く言い方・TypeScript が付ける番号。 */
const REFUSED_DIRECT: Readonly<Record<string, readonly [string, string, string, string, readonly number[]]>> = {
  '条件の式': ['return (c ? 1 : 2)();', 'c: boolean', '? 1 : 2)()', COND, NOT_CALLABLE],
  '条件の式 (引数つき)': ['return (c ? "a" : [1])(1);', 'c: boolean', '? "a"', COND, NOT_CALLABLE],
  '条件の式の枝が条件の式 (外側の ?)': ['return (c ? 1 : (d ? 2 : 3))();', 'c: boolean, d: boolean', '? 1 :', COND, NOT_CALLABLE],
  '||': ['return (1 || 2)();', '', '|| 2)()', BOTH('||'), NOT_CALLABLE],
  '|| (演算の結果どうし)': ['return ((a + 1) || (b + 1))();', 'a: number, b: number', '|| (b', BOTH('||'), NOT_CALLABLE],
  'つながった || (外側の演算子)': ['return (1 || 2 || 3)();', '', '|| 3)()', BOTH('||'), NOT_CALLABLE],
  '??': ['return (1 ?? 2)();', '', '?? 2)()', BOTH('??'), [NEVER_NULLISH, 2349]],
  '&&': ['return (a && 1)();', 'a: boolean', '&& 1)()', AND, NOT_CALLABLE],
  '&& (左辺が関数)': ['return (g && 1)();', 'g: () => number', '&& 1)()', AND, [2349, ALWAYS_DEFINED]],
  '&& の右辺が ||': ['return (a && (1 || 2))();', 'a: boolean', '&& (1', AND, NOT_CALLABLE],
};

/** 受け取る形 (本体・引数) —— 決め手の辺・枝が名前なら、関数を返し得る。読む形・メソッドを呼ぶ形も今までどおり。どれも TypeScript が通す。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '条件の式: 関数どうし': ['const f = c ? a : b; return f();', 'c: boolean, a: () => number, b: () => number'],
  '条件の式: 真の枝だけ数': ['const f = c ? 1 : g; return f === 1 ? 0 : f();', 'c: boolean, g: () => number'],
  '条件の式: 偽の枝だけ数': ['const f = c ? g : 1; return f === 1 ? 0 : f();', 'c: boolean, g: () => number'],
  '条件の式: その場で呼ぶ (関数どうし)': ['return (c ? a : b)();', 'c: boolean, a: () => number, b: () => number'],
  '||: 関数どうし': ['const f = a || b; return f();', 'a: (() => number) | null, b: () => number'],
  '||: 右辺だけ数': ['const f = g || 1; return f === 1 ? 0 : f();', 'g: (() => number) | null'],
  '||: 左辺だけ演算の結果': ['const f = (a + 1) || g; return typeof f === "number" ? 0 : f();', 'a: number, g: () => number'],
  '||: その場で呼ぶ (関数どうし)': ['return (a || b)();', 'a: (() => number) | null, b: () => number'],
  '??: 関数どうし': ['const f = a ?? b; return f();', 'a: (() => number) | null, b: () => number'],
  '??: 右辺だけ数': ['const f = g ?? 1; return f === 1 ? 0 : f();', 'g: (() => number) | null'],
  '??: その場で呼ぶ (関数どうし)': ['return (a ?? b)();', 'a: (() => number) | null, b: () => number'],
  '&&: 右辺が関数 (左辺は数)': ['const f = 1 && g; return f();', 'g: () => number'],
  '&&: 右辺が関数 (左辺は名前)': ['const f = a && b; return f === null ? 0 : f();', 'a: object, b: (() => number) | null'],
  '&&: その場で呼ぶ (右辺が関数)': ['return (1 && g)();', 'g: () => number'],
  '条件の式の結果を読む': ['const f = c ? 1 : 2; return f + 1;', 'c: boolean'],
  '条件の式の結果のメソッドをその場で呼ぶ': ['return (c ? 1 : 2).toFixed(2);', 'c: boolean'],
  '|| の結果の const のメソッドを呼ぶ': ['const s = u || "a"; return s.toUpperCase();', 'u: string'],
  '&& の結果を条件に置く': ['const f = a && 1; return f === 1 ? 1 : 0;', 'a: boolean'],
  '外の const を、内側のブロックの arrow の const で隠して呼ぶ': ['const f = c ? 1 : 2; if (c) { const f = () => 2; return f(); } return f;', 'c: boolean'],
};

/** 測って残した形 (Mamori は今も受け取り、TypeScript が断る): 本体・引数・直下の宣言・TypeScript が付ける番号。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, string, string, readonly number[]]>> = {
  'let に置いた条件の式を呼ぶ': ['let f = c ? 1 : 2; return f();', 'c: boolean', '', NOT_CALLABLE],
  '直下の let を呼ぶ': ['return F();', '', 'let F: number = 1 || 2;\n', NOT_CALLABLE],
  '?? の左辺が数の名前': ['const f = a ?? 1; return f();', 'a: number | null', '', NOT_CALLABLE],
  '?? の右辺が数の名前': ['const f = null ?? n; return f();', 'n: number', '', [ALWAYS_NULLISH, 2349]],
  '|| の左辺が数の名前': ['const f = n || 1; return f();', 'n: number', '', NOT_CALLABLE],
  '&& の右辺が数の名前': ['const f = a && n; return f();', 'a: boolean, n: number', '', NOT_CALLABLE],
  '条件の式の枝が数の名前': ['const f = c ? 1 : n; return f();', 'c: boolean, n: number', '', NOT_CALLABLE],
  '条件の式の枝が配列の要素': ['const f = c ? 1 : [2][0]; return f();', 'c: boolean', '', NOT_CALLABLE],
  '条件の式の結果の値の欄を呼ぶ': ['return (c ? "a" : "b").length();', 'c: boolean', '', NOT_CALLABLE],
};

describe('Mamori 0.60: 辺・枝がどれも関数にならない ?? / || / && / 条件の式の結果を呼ばせない (MG-100)', () => {
  it('★ 結果を置いた const を呼ぶ形を、場所と全文つきで断る (局所・別名・直下)', () => {
    for (const [name, form] of Object.entries(REFUSED_CONST)) {
      const source = fn(form.body, form.params, form.top);
      expect(compile(source), name).toEqual([at(source, form.token, PLACED(form.name, form.what))]);
    }
  });

  it('★ 結果をその場で呼ぶ形を、場所と全文つきで断る', () => {
    for (const [name, [body, params, token, what]] of Object.entries(REFUSED_DIRECT)) {
      const source = fn(body, params);
      expect(compile(source), name).toEqual([at(source, token, DIRECT(what))]);
    }
  });

  it('断る形は、TypeScript も断る (守りが 2 層になった —— 0.59 までは tsc の 1 層)', () => {
    const texts: Record<string, string> = {};
    const expected: Record<string, readonly number[]> = {};
    for (const [name, form] of Object.entries(REFUSED_CONST)) {
      texts[`const: ${name}`] = tsFn(form.body, form.params, form.top);
      expected[`const: ${name}`] = form.ts ?? NOT_CALLABLE;
    }
    for (const [name, [body, params, , , codes]] of Object.entries(REFUSED_DIRECT)) {
      texts[`direct: ${name}`] = tsFn(body, params);
      expected[`direct: ${name}`] = codes;
    }
    const codes = tsCodesByName(texts);
    for (const name of Object.keys(texts)) {
      // 番号の並び (場所の順) は綴りで変わるので、集まりとして比べる。どの形にも「呼べない」(2349) が在る。
      expect([...(codes[name] ?? [])].sort(), name).toEqual([...(expected[name] ?? [])].sort());
      expect(codes[name], name).toContain(2349);
    }
  });

  it('★ 決め手の辺: ?? / || は両辺・&& は右辺・条件の式は両枝 —— 決め手が名前なら受け取り、決め手でない辺は何でもよい', () => {
    // 関数でないと分かるが、真偽も null かどうかも綴りでは決まらない形 (片方の枝が null の条件の式) を辺に置く ——
    // 字面 (`1`) を置くと、必ず片方の辺になる形の断り (0.61 · MG-101 —— `1 ?? g` / `1 || g` · mamoriV61.test.ts) が先に答え、
    // null にならない条件の式 (`c ? 0 : 1`) を `??` の左辺に置くと、0.63 · MG-103 の断り (mamoriV63.test.ts) が先に答える。
    const NON = '(c ? null : 1)';
    const NAME = 'g';
    const params = 'g: unknown, c: boolean';
    const refused = (expr: string): boolean => compile(fn(`return (${expr})();`, params)).length > 0;
    // [式, 断るか]
    const matrix: readonly [string, boolean][] = [
      [`${NON} ?? ${NON}`, true],
      [`${NAME} ?? ${NON}`, false],
      [`${NON} ?? ${NAME}`, false],
      [`${NAME} ?? ${NAME}`, false],
      [`${NON} || ${NON}`, true],
      [`${NAME} || ${NON}`, false],
      [`${NON} || ${NAME}`, false],
      [`${NAME} || ${NAME}`, false],
      [`${NON} && ${NON}`, true],
      [`${NAME} && ${NON}`, true],
      [`${NON} && ${NAME}`, false],
      [`${NAME} && ${NAME}`, false],
      [`c ? ${NON} : ${NON}`, true],
      [`c ? ${NAME} : ${NON}`, false],
      [`c ? ${NON} : ${NAME}`, false],
      [`c ? ${NAME} : ${NAME}`, false],
    ];
    for (const [expr, want] of matrix) expect(refused(expr), expr).toBe(want);
  });

  it('関数にならない演算の結果 (0.59) の言い方は変わらない —— 辺が字面どうしの足し算は「`+` の結果」のまま', () => {
    const source = fn('return (1 + 2)();');
    expect(compile(source)).toEqual([at(source, '+ 2', DIRECT('`+` の結果'))]);
    const placed = fn('const f = 1 === 2; return f();');
    expect(compile(placed)).toEqual([at(placed, 'f()', PLACED('f', '`===` の結果'))]);
  });

  it('★ 別の Mamori の module から `use` で引いた const も呼べない (0.57 と同じ表で運ぶ)', () => {
    const call = 'export fn t() -> unknown {\n  return F();\n}\n';
    const m0 = (head: string, body = call): { path: string; source: string } => mod('m0', head + body);
    const cases: readonly [string, Files, string, string][] = [
      ['条件の式', [mod('m1', 'export const F: number = true ? 1 : 2;\n'), m0('use { F } from "./m1";\n')], 'F()', PLACED('F', COND)],
      ['別名を付けて引く', [mod('m1', 'export const G = 1 || 2;\n'), m0('use { G alias F } from "./m1";\n')], 'F()', PLACED('F', BOTH('||'))],
      [
        '3 つの module をまたぐ別名',
        [mod('m2', 'export const A = true && 1;\n'), mod('m1', 'use { A } from "./m2";\nexport const B = A;\n'), m0('use { B alias F } from "./m1";\n')],
        'F()',
        PLACED('F', AND),
      ],
      [
        '引いた名前を局所の const へ写して呼ぶ',
        [mod('m1', 'export const F = 1 ?? 2;\n'), m0('use { F } from "./m1";\n', 'export fn t() -> unknown {\n  const g = F;\n  return g();\n}\n')],
        'g()',
        PLACED('g', BOTH('??')),
      ],
    ];
    for (const [name, files, token, message] of cases) {
      const last = files[files.length - 1]!;
      expect(diagnose(files), name).toEqual([at(last.source, token, message)]);
    }
  });

  it('断りは呼び出し 1 つにつき 1 回だけ —— 条件・辺・引数の検めも、今までどおり 1 回だけ通る', () => {
    const nested = fn('const f = c ? 1 : 2; return f(f());', 'c: boolean');
    expect(compile(nested)).toEqual([`${FILE}:2:31: ${PLACED('f', COND)}`, `${FILE}:2:33: ${PLACED('f', COND)}`]);
    const test = fn('return (nope ? 1 : 2)();');
    expect(compile(test)).toEqual([at(test, '? 1', DIRECT(COND)), at(test, 'nope', UNDECLARED('nope'))]);
    const left = fn('return (nope && 1)();');
    expect(compile(left)).toEqual([at(left, '&& 1', DIRECT(AND)), at(left, 'nope', UNDECLARED('nope'))]);
    const args = fn('return (1 || 2)(nope);');
    expect(compile(args)).toEqual([at(args, '|| 2', DIRECT(BOTH('||'))), at(args, 'nope', UNDECLARED('nope'))]);
  });

  it('対照: 決め手の辺・枝が名前の形・読む形・メソッドを呼ぶ形は、今までどおり受け取り、TypeScript も通す', () => {
    for (const [name, [body, params]] of Object.entries(ACCEPTED)) {
      expect(compile(fn(body, params)), name).toEqual([]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const name of Object.keys(ACCEPTED)) expect(codes[name], name).toEqual([]);
  });

  it('対照 (測って残した形): let・決め手の辺が数の名前・添字の要素・値の欄を呼ぶ形は、Mamori は今も受け取り、TypeScript が断る', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body, params, top]]) => [name, tsFn(body, params, top)])));
    for (const [name, [body, params, top, expected]] of Object.entries(LEFT_TO_TSC)) {
      expect(compile(fn(body, params, top)), name).toEqual([]);
      expect(codes[name], name).toEqual(expected);
    }
  });
});
