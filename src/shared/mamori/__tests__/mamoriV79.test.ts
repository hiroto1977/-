import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.79 —— 型の述語・asserts の絞る先に書いた型の別名も、右辺を引いて読む** (2026-12-04 · MG-119 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.76 は、関数にならない型へ絞る述語 (`v is 0`) に渡した名前を呼ぶ形 (`a()`) を断った。ただし「関数にならない型か」は**絞る先の綴り**だけで読むので、
 * 絞る先を型の別名で書いた述語は「関数へ絞るかもしれない」側に倒して受け取り、生成物を `tsc` が断っていた (実測 · 2026-12-04):
 *
 *   type Z = 0;
 *   type PZA = (v: number) => v is Z;
 *   fn t(a: number, pza: PZA) {
 *     if (pza(a)) { return a(); }      // a は 0 —— TypeScript は断る。0.78 までの検査器は受け取っていた
 *   }
 *
 * 0.79 は、絞る先の綴りの中の**このモジュールの `type` の名前**を右辺へ置き換え、置き換えた結果が関数にならない型の和になるなら、その和へ絞る述語として読む
 * (別名の別名・別名を項に持つ和 `Z | null` / `ZU | S` も)。TypeScript は別名を右辺と同じ型として読む。
 *
 *  - 関数の型・物の型・別の module から引いた名前・自分へ戻る別名が 1 つでも混ざる絞る先は、今までどおり分からない側 (`v is F | null` は数の名前を関数へ絞り得る · 実測)
 *  - 辺・枝に置く形 (`(a || g)()`) は、今までどおり名指した引数に渡した名前そのものを数える (絞る先の型は見ない)
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 直下に置く名前 —— Mamori の綴りと、同じ物の TypeScript の綴り (1 行)。`Z2` は、後ろで宣言する別名 (`Z1`) を引く。 */
const TOP = `let M: number = 0;
const N: number = 1;
type Z = 0;
type ZU = 0 | 1;
type S = "a";
type Z2 = Z1;
type Z1 = Z;
type ZN = Z | null;
type ZZ = ZU | S;
type BAR = "a|b";
type BQ = "x|y" | Z;
type LZ = | 0 | 1;
type SS = "xy";
type QS = "a|SS|b";
type SQ = 'xy';
type QQ = 'a|SQ|b';
type F = () => number;
type FU = (() => number) | null;
type O = { x: number };
type ZF = Z | F;
type PZA = (v: number) => v is Z;
type PZ2 = (v: number) => v is Z2;
type PZN = (v: number | null) => v is ZN;
type PZZ = (v: unknown) => v is ZZ;
type PF = (v: unknown) => v is F;
type PFU = (v: unknown) => v is FU;
type PO = (v: unknown) => v is O;
type PZF = (v: unknown) => v is ZF;
type CZA = (v: number) => asserts v is Z;
type CFA = (v: unknown) => asserts v is F;
type PZA1 = PZA;
type P2 = (x: number, y: number) => y is Z;
fn isZ(v: number) -> v is Z {
  return v === 0;
}
fn isF(v: unknown) -> v is F {
  return typeof v === "function";
}
fn chkZ(v: number) -> asserts v is Z {
  if (v !== 0) { throw new Error("x"); }
}
`;
const TS_TOP =
  'let M: number = 0; const N: number = 1; type Z = 0; type ZU = 0 | 1; type S = "a"; type Z2 = Z1; type Z1 = Z; type ZN = Z | null; type ZZ = ZU | S; type BAR = "a|b"; type BQ = "x|y" | Z; type LZ = | 0 | 1; type SS = "xy"; type QS = "a|SS|b"; ' +
  "type SQ = 'xy'; type QQ = 'a|SQ|b'; " +
  'type F = () => number; ' +
  'type FU = (() => number) | null; type O = { x: number }; type ZF = Z | F; type PZA = (v: number) => v is Z; type PZ2 = (v: number) => v is Z2; type PZN = (v: number | null) => v is ZN; ' +
  'type PZZ = (v: unknown) => v is ZZ; type PF = (v: unknown) => v is F; type PFU = (v: unknown) => v is FU; type PO = (v: unknown) => v is O; type PZF = (v: unknown) => v is ZF; ' +
  'type CZA = (v: number) => asserts v is Z; type CFA = (v: unknown) => asserts v is F; type PZA1 = PZA; type P2 = (x: number, y: number) => y is Z; ' +
  'function isZ(v: number): v is Z { return v === 0; } function isF(v: unknown): v is F { return typeof v === "function"; } function chkZ(v: number): asserts v is Z { if (v !== 0) { throw new Error("x"); } }';
const P =
  'g: () => number, a: number, b: number, d: boolean, z: number | null, pza: PZA, pz2: PZ2, pzn: PZN, pzz: PZZ, pf: PF, pfu: PFU, po: PO, pzf: PZF, cza: CZA, cfa: CFA, pza1: PZA1, p2: P2, ' +
  'dz: (v: number) => v is Z, dzl: (v: number) => v is Z | 1, dbar: (v: unknown) => v is BAR | Z, dq: (v: unknown) => v is "x|y" | Z, dbq: (v: unknown) => v is BQ, dlz: (v: number) => v is LZ, dzlz: (v: number) => v is Z | LZ, dqs: (v: unknown) => v is QS, dqq: (v: unknown) => v is QQ, df: (v: unknown) => v is F, dfn: (v: unknown) => v is F | null, ct: (v: unknown) => asserts v';
/** 関数 1 つの本体に文を置いた Mamori の module。 */
const fn = (body: string): string => `${TOP}export fn t(${P}) -> unknown {\n  ${body}\n}\n`;
/** 同じ形の TypeScript。 */
const tsFn = (body: string, name = 't'): string => `function ${name}(${P}): unknown { ${body} }`;

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り。 */
function at(source: string, token: string, message: string): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${FILE}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

/** 「呼べない」と TypeScript が言う番号: 呼べない型 (2349)・null かもしれない (2721)・undefined かもしれない (2722)。 */
const TS_UNCALLABLE: readonly number[] = [2349, 2721, 2722];

/** TypeScript (厳格モード・本物の lib = ES2022 + DOM) の、構文の誤りと意味の誤り。 */
function tsDiagnostics(text: string): { readonly sf: ts.SourceFile; readonly syntactic: readonly string[]; readonly semantic: readonly ts.Diagnostic[] } {
  const file = '/virtual/all.ts';
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
  host.getSourceFile = (f, v) => (f === file ? sf : real(f, v));
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => f === file || realExists(f);
  const program = ts.createProgram([file], options, host);
  return { sf, syntactic: program.getSyntacticDiagnostics(sf).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')), semantic: program.getSemanticDiagnostics(sf) };
}

/** `top` の 1 行の後ろに 1 行 1 関数で置いた TypeScript のうち、「呼べない」と言われた行 (0 始まり) の集合。 */
function tsUncallableLines(top: string, functions: readonly string[]): Set<number> {
  const { sf, syntactic, semantic } = tsDiagnostics(`${top}\n${functions.join('\n')}\n`);
  // 構文の誤りは 1 つも無い (在れば、行で分けた答えが信用できない)。
  expect(syntactic).toEqual([]);
  // 1 行目は直下の名前 —— 関数は 2 行目から。
  return new Set(semantic.filter((d) => TS_UNCALLABLE.includes(d.code)).map((d) => sf.getLineAndCharacterOfPosition(d.start ?? 0).line - 1));
}

/** TypeScript が「呼べない」と言う本体の集合。 */
function tsUncallable(bodies: readonly string[]): Set<string> {
  const lines = tsUncallableLines(TS_TOP, bodies.map((b, i) => tsFn(b, `t${i}`)));
  return new Set(bodies.filter((_, i) => lines.has(i)));
}

const TYPED_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`;
const A = TYPED_CALL('a', 'number');
const PI = '[M6] 組み込みの Math.PI は呼べません —— 値の欄で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)。読む形 (`Math.PI`) は書けます';

const Z_CALL = TYPED_CALL('z', 'number | null');
const COPIED = '[M6] q は呼べません —— 型を `number` と宣言した名前を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)';

/** 受け取る形 —— TypeScript は通す。絞る先の別名を右辺へ置き換えても、断ってはいけない形。 */
const NARROWED: Readonly<Record<string, string>> = {
  // 関数の型の別名へ絞る述語・asserts —— 右辺は関数の型なので、置き換えない (渡した名前は関数へ絞られ得る)
  '関数の型の別名へ絞る述語の別名': 'if (pf(a)) { return a(); } return 0;',
  '関数の型と null の和の別名へ絞る述語の別名 (数の名前は関数へ絞られる)': 'if (pfu(a)) { return a(); } return 0;',
  '関数の型の別名と null の和へ絞る、直に書いた述語': 'if (dfn(a)) { return a(); } return 0;',
  '関数の型の別名へ絞る asserts の別名を文として呼ぶ': 'cfa(a); return a();',
  '関数の型の別名へ絞る、直に書いた述語': 'if (df(a)) { return a(); } return 0;',
  '関数の型の別名へ絞る、このモジュールの fn': 'if (isF(a)) { return a(); } return 0;',
  '関数の型の別名へ絞る述語に連なりを渡す': 'if (pf(Math.PI)) { return Math.PI(); } return 0;',
  '関数の型の別名へ絞る述語に渡した名前を写した const': 'if (pf(a)) { const q = a; return q(); } return 0;',
  // 辺・枝に置く形 —— 名指した引数に渡した名前そのものを数える (絞る先の型は見ない)
  '0 の別名へ絞る述語の別名 (辺・枝)': 'if (pza(a)) { return (a || g)(); } return 0;',
  '0 の別名へ絞る、直に書いた述語 (辺・枝)': 'if (dz(a)) { return (a || g)(); } return 0;',
  '0 の別名へ絞る asserts の別名を文として呼ぶ (辺・枝)': 'cza(a); return (a || g)();',
  '0 の別名へ絞る、このモジュールの fn (辺・枝)': 'if (isZ(a)) { return (a || g)(); } return 0;',
  '0 の別名へ絞る、このモジュールの asserts の fn (辺・枝)': 'chkZ(a); return (a || g)();',
  '0 の別名と null の和へ絞る述語の別名 (辺・枝)': 'if (pzn(z)) { return (z || g)(); } return 0;',
  '0 の別名へ絞る述語の別名が名指す引数 (2 つ目 · 辺・枝)': 'if (p2(b, a)) { return (a || g)(); } return 0;',
};

/** 0.79 から断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う (0.78 までは受け取り、tsc に預けていた)。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  '0 の別名へ絞る述語の別名': ['if (pza(a)) { return a(); } return 0;', 'a()', A],
  '0 の別名へ絞る述語の、別名の別名': ['if (pza1(a)) { return a(); } return 0;', 'a()', A],
  '0 の別名の別名の別名へ絞る述語 (後ろで宣言した別名を引く)': ['if (pz2(a)) { return a(); } return 0;', 'a()', A],
  '0 の別名と null の和の別名へ絞る述語': ['if (pzn(z)) { return z(); } return 0;', 'z()', Z_CALL],
  '字面の和の別名と、文字列の字面の別名の和の別名へ絞る述語': ['if (pzz(a)) { return a(); } return 0;', 'a()', A],
  '0 の別名へ絞る asserts の別名を文として呼んだ後': ['cza(a); return a();', 'a()', A],
  '0 の別名へ絞る、直に書いた述語': ['if (dz(a)) { return a(); } return 0;', 'a()', A],
  '0 の別名と字面の和へ絞る、直に書いた述語': ['if (dzl(a)) { return a(); } return 0;', 'a()', A],
  '`|` を含む文字列の字面の別名と、0 の別名の和へ絞る述語': ['if (dbar(a)) { return a(); } return 0;', 'a()', A],
  '`|` を含む文字列の字面と 0 の別名の和を、直に書いた述語': ['if (dq(a)) { return a(); } return 0;', 'a()', A],
  '右辺に `|` を含む文字列の字面を持つ別名へ絞る述語': ['if (dbq(a)) { return a(); } return 0;', 'a()', A],
  '先頭に `|` を書いた字面の和の別名へ絞る述語': ['if (dlz(a)) { return a(); } return 0;', 'a()', A],
  '0 の別名と、先頭に `|` を書いた別名の和へ絞る述語': ['if (dzlz(a)) { return a(); } return 0;', 'a()', A],
  '`|` に挟んで別名の名前を含む文字列の字面の別名へ絞る述語 (字面の中の名前は置き換えない)': ['if (dqs(a)) { return a(); } return 0;', 'a()', A],
  '同じ形の、単引用符で書いた文字列の字面の別名へ絞る述語': ['if (dqq(a)) { return a(); } return 0;', 'a()', A],
  '0 の別名へ絞る、このモジュールの fn': ['if (isZ(a)) { return a(); } return 0;', 'a()', A],
  '0 の別名へ絞る、このモジュールの asserts の fn': ['chkZ(a); return a();', 'a()', A],
  '0 の別名へ絞る述語の別名に渡した連なり': ['if (pza(Math.PI)) { return Math.PI(); } return 0;', '.PI()', PI],
  '0 の別名へ絞る述語の別名に渡した名前を写した const': ['if (pza(a)) { const q = a; return q(); } return 0;', 'q()', COPIED],
  '0 の別名へ絞る述語の別名を書いた局所の const': ['const q: PZA = pza; if (q(a)) { return a(); } return 0;', 'a()', A],
  '0 の別名へ絞る述語の別名を書いた arrow の引数': ['const f = (hh: PZA) => { if (hh(a)) { return a(); } return 0; }; return f;', 'a()', A],
  '0 の別名へ絞る述語の別名が名指す引数 (2 つ目)': ['if (p2(b, a)) { return a(); } return 0;', 'a()', A],
  '`asserts v` に、0 の別名へ絞る述語の別名の呼び出しを渡す': ['ct(pza(a)); return a();', 'a()', A],
};

/** 絞る先に関数の型・物の型が混ざるので読まない形 (受け取る —— 生成物を tsc が断る)。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '物の型の別名へ絞る述語': 'if (po(a)) { return a(); } return 0;',
  '0 の別名と関数の型の別名の和の別名へ絞る述語': 'if (pzf(a)) { return a(); } return 0;',
};

/** 差分の母集団 —— [絞る名前, その条件] × 文・式の形 × 呼ぶ形。 */
const TESTS: readonly (readonly [string, string])[] = [
  ['a', 'pza(a)'], ['a', 'pza1(a)'], ['a', 'pz2(a)'], ['a', 'pzz(a)'], ['a', 'pf(a)'], ['a', 'pfu(a)'], ['a', 'po(a)'], ['a', 'pzf(a)'], ['a', 'p2(a, b)'], ['a', 'p2(b, a)'],
  ['a', 'dz(a)'], ['a', 'dzl(a)'], ['a', 'dbar(a)'], ['a', 'dq(a)'], ['a', 'dbq(a)'], ['a', 'df(a)'], ['a', 'dfn(a)'], ['a', 'isZ(a)'], ['a', 'isF(a)'], ['a', 'pza(a) && d'], ['a', 'd && pza(a)'],
  ['a', 'pza(a + 0)'], ['a', 'pza(b)'], ['z', 'pzn(z)'], ['z', 'pf(z)'], ['z', 'pfu(z)'], ['z', 'z === null'], ['M', 'pza(M)'], ['M', 'pf(M)'], ['N', 'pza(N)'], ['N', 'pf(N)'],
];
const CALLS: readonly string[] = ['X()', '(X || g)()', '(X ?? g)()', '(d ? X : g)()', '(X && g)()'];
const WRAPS: readonly string[] = [
  'if (TEST) { return CALL; } return 0;', 'return TEST ? CALL : 0;', 'return TEST && CALL;', 'while (TEST) { return CALL; } return 0;', 'const ok = TEST; if (ok) { return CALL; } return 0;',
  'switch (true) { case TEST: return CALL; default: return 0; }', 'if (TEST) { const f = () => CALL; return f(); } return 0;', 'if (TEST) { g(); return CALL; } return 0;',
  'if (TEST) { if (d) { return CALL; } } return 0;', 'ct(TEST); return CALL;', 'const ok = TEST; ct(ok); return CALL;', 'if (d && TEST) { return CALL; } return 0;',
  'if (!(TEST)) { return 0; } return CALL;', 'if (TEST) { const q = X; return q(); } return 0;',
];
/** 文として呼ぶ形 —— 呼ぶ文 × 渡す名前 × その後ろの形 × 呼ぶ形。 */
const STATEMENTS: readonly string[] = ['cza(X)', 'cfa(X)', 'chkZ(X)', 'pza(X)', 'pf(X)', 'isZ(X)', 'isF(X)', 'dz(X)', 'ct(pza(X))', 'ct(pf(X))', 'ct(isZ(X))', 'ct(dzl(X))'];
const PASSED: readonly string[] = ['a', 'M', 'N'];
const AFTER: readonly string[] = ['S; return CALL;', 'S; if (d) { return CALL; } return 0;', 'try { S; } catch (e) { return 0; } return CALL;', 'S; return (() => CALL)();'];

describe('Mamori 0.79: 型の述語・asserts の絞る先に書いた型の別名も、右辺を引いて読む (MG-119)', () => {
  it('★ 関数の型の別名へ絞る述語と、辺・枝に置く形は、今までどおり受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, body] of Object.entries(NARROWED)) expect(compile(fn(body)), name).toEqual([]);
    const refused = tsUncallable(Object.values(NARROWED));
    expect([...refused]).toEqual([]);
    expect(Object.keys(NARROWED).length).toBeGreaterThanOrEqual(15);
  });

  it('★ 関数にならない型の別名へ絞る述語・asserts に渡した名前を呼ぶ形は、場所と全文つきで断る (TypeScript もどれも「呼べない」と言う · 0.78 までは受け取っていた)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
    expect(Object.keys(REFUSED).length).toBeGreaterThanOrEqual(23);
  });

  it('★ 絞る先に関数の型・物の型の別名が混ざる述語は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 自分へ戻る別名を絞る先に書いた述語は、辿り切って「分からない」と答える (止まらない —— TypeScript は別名の側を断る)', () => {
    const body = 'if (f(a)) { return a(); } return 0;';
    for (const cycle of ['type A1 = B1;\ntype B1 = A1;\n', 'type A1 = A1;\n', 'type A1 = B1 | null;\ntype B1 = C1;\ntype C1 = A1 | 0;\n']) {
      expect(compile(`${cycle}export fn t(f: (v: unknown) => v is A1, a: number) -> unknown {\n  ${body}\n}\n`), cycle).toEqual([]);
    }
    // 対照: 同じ形で、別名が関数にならない型へ届くなら断る (辿ること自体は効いている)。
    const reached = `type A1 = B1 | null;\ntype B1 = C1;\ntype C1 = 0 | "a";\nexport fn t(f: (v: unknown) => v is A1, a: number) -> unknown {\n  ${body}\n}\n`;
    expect(compile(reached)).toEqual([at(reached, 'a()', A)]);
  });

  it('★ 引くのはこのモジュールの別名だけ —— 別の module から引いた別名・同じ名前を持つ別の module の別名は読まない', () => {
    const other = { path: 'src/x/m1.mamori', source: 'export type ZX = 0;\nexport type Z = 0;\n' };
    const body = 'if (f(a)) { return a(); }\n  return 0;';
    // 別の module から引いた別名 (0) —— 右辺は引かず、関数へ絞るかもしれない側。
    const imported = `use type { ZX } from "./m1";\nexport fn t(f: (v: unknown) => v is ZX, a: number) -> unknown {\n  ${body}\n}\n`;
    expect(diagnose([other, { path: FILE, source: imported }])).toEqual([]);
    // 別の module が同じ名前で 0 の別名を持っていても、このモジュールの別名 (関数の型) の右辺で読む。
    const local = `type Z = () => number;\nexport fn t(f: (v: unknown) => v is Z, a: number) -> unknown {\n  ${body}\n}\n`;
    expect(diagnose([other, { path: FILE, source: local }])).toEqual([]);
    // 対照: このモジュールの別名が 0 なら断る。
    const refused = `type ZX = 0;\nexport fn t(f: (v: unknown) => v is ZX, a: number) -> unknown {\n  ${body}\n}\n`;
    expect(diagnose([other, { path: FILE, source: refused }])).toEqual([at(refused, 'a()', A)]);
  });

  it('★ 引くのは `type` の項目だけ —— 絞る先に書いた直下の const の名前は、その宣言の型で読まない (TypeScript は型の位置の値の名前を断る)', () => {
    const body = 'if (f(a)) { return a(); }\n  return 0;';
    const src = `const H: number = 0;\nexport fn t(f: (v: unknown) => v is H, a: number) -> unknown {\n  ${body}\n}\n`;
    expect(compile(src)).toEqual([]);
    // 対照: 同じ名前を `type` で書けば、右辺を引いて断る。
    const alias = `type H = 0;\nexport fn t(f: (v: unknown) => v is H, a: number) -> unknown {\n  ${body}\n}\n`;
    expect(compile(alias)).toEqual([at(alias, 'a()', A)]);
  });

  it('★ fn の型引数が別名と同じ名前でも、TypeScript が通す形を断らない —— 型引数へ絞った名前を呼ぶ形は、TypeScript がどれも断る', () => {
    const body = 'if (f(a)) { return a(); } return 0;';
    // 型引数 Z が、0 の別名 Z を隠す。検査器は別名の右辺で読んで断る —— TypeScript も断る (制約の無い型引数へ絞っても呼べない)。
    const shadowsZero = `${TOP}export fn t<Z>(f: (v: unknown) => v is Z, a: number) -> unknown {\n  ${body}\n}\n`;
    expect(compile(shadowsZero)).toEqual([at(shadowsZero, 'a()', A)]);
    // 型引数 F が、関数の型の別名 F を隠す。検査器は受け取る (分からない側と同じ) —— TypeScript は断る。
    expect(compile(`${TOP}export fn t<F>(f: (v: unknown) => v is F, a: number) -> unknown {\n  ${body}\n}\n`)).toEqual([]);
    const lines = tsUncallableLines(TS_TOP, [`function s0<Z>(f: (v: unknown) => v is Z, a: number): unknown { ${body} }`, `function s1<F>(f: (v: unknown) => v is F, a: number): unknown { ${body} }`]);
    expect([...lines].sort()).toEqual([0, 1]);
  });

  it('★ クラスの constructor の引数に書いた述語の絞る先も、右辺を引いて読む', () => {
    const ctor = (target: string): string =>
      `type Z = 0;\ntype F = () => number;\nclass E extends Error {\n  constructor(h: (v: unknown) => v is ${target}, a: number) {\n    super(h(a) ? String(a()) : 'x');\n  }\n}\nexport fn go(h: (v: unknown) => v is ${target}) -> unknown {\n  return new E(h, 1);\n}\n`;
    const zero = ctor('Z');
    expect(compile(zero)).toEqual([at(zero, 'a()', A)]);
    // 対照: 関数の型の別名へ絞る述語は、名指した引数を数える。
    expect(compile(ctor('F'))).toEqual([]);
  });

  it('★ 差分: 絞る先を別名で書いた述語 × 渡し方 × 文・式の形 × 呼ぶ形の母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const inConditions = TESTS.flatMap(([x, test]) => WRAPS.flatMap((w) => CALLS.map((call) => w.replaceAll('CALL', call).replaceAll('TEST', test).replaceAll('X', x))));
    const asStatements = STATEMENTS.flatMap((s) => PASSED.flatMap((x) => AFTER.flatMap((after) => CALLS.map((call) => after.replaceAll('CALL', call).replaceAll('S', s).replaceAll('X', x)))));
    const bodies = [...new Set([...inConditions, ...asStatements])];
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).some((d) => d.includes('呼べません')));
    const refusedByTs = tsUncallable(bodies);
    expect(bodies.length).toBeGreaterThanOrEqual(2700);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形 (= 関数の型の別名へ絞る述語・辺・枝に置く形で正しくなる形) も十分に在る。
    // 実測 (2026-12-04): 母集団 2,721 形 —— TypeScript が断る 1,803 形のうち、検査器も断るのは 512 → 790 形 (0.78 → 0.79)。TypeScript が通す 918 形を断る形は、前も後も 0。
    // 残る 1,013 形は、絞る先に関数の型・物の型の別名が混ざる述語・条件の向きと流れの合流を追わない形・絞った後の型を追わない形 (`(a ?? g)()` —— a は 0)。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(750);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(850);
  });
});
