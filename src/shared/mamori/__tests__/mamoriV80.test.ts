import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.80 —— 宣言した型に書いた型の別名も、右辺を引いて読む** (2026-12-05 · MG-120 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.65〜0.72 は、型を関数にならない型 (`number` / `string | null` / `"a" | "b"` ほか) と宣言した名前を、呼ぶ形・辺・枝に置く形で断る。
 * ただし「関数にならない型か」は**宣言に書いた綴り**だけで読むので、型の別名で宣言した名前は「分からない」側に倒して受け取り、
 * 生成物を `tsc` が断っていた (実測 · 2026-12-05):
 *
 *   type R = number;
 *   fn t(n: R, g: () => number) {
 *     return n();            // TypeScript は断る。0.79 までの検査器は受け取っていた
 *   }
 *
 * 0.80 は、宣言した型の綴りの中の**このモジュールの `type` の名前**を右辺へ置き換えてから読む (別名の別名・別名を項に持つ和 `R | null` も)。
 * TypeScript は別名を右辺と同じ型として読む。置き換えた綴りが関数にならない型の和なら、直に書いた綴りと同じに扱う
 * (和の型の const は初期値で絞る · 0.70 —— `const c: B = true; (c && g)()` は受け取る)。
 *
 *  - 文字列の字面の中身は残す —— `"a"` は必ず真・`""` は必ず偽。字面の中の `|` と別名の名前は読まない (`"a|R|b"`)
 *  - 関数の型・物の型・別の module から引いた名前・自分へ戻る別名が 1 つでも混ざる型は、今までどおり分からない側
 *  - **いま検めている fn の型引数と同じ名前は置き換えない** —— `fn s<R>(n: R)` の R は型引数で、TypeScript は `(n && g)()` を通す (実測)
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 直下に置く名前 —— Mamori の綴りと、同じ物の TypeScript の綴り (1 行)。直下の const / let は、後ろで宣言する別名を引く。 */
const TOP = `let M: R = 0;
const N: R = 1;
const TB: B = true;
const TN: RN = null;
type R = number;
type RN = number | null;
type B = boolean;
type S = "a";
type E = "";
type Z = 0;
type T1 = true;
type R1 = R;
type R2 = R1;
type RU = R | null;
type ZS = Z | S;
type LZ = | 0 | 1;
type QS = "a|R|b";
type QQ = 'a|R|b';
type U = undefined;
type F = () => number;
type RF = R | F;
type O = { x: number };
fn isF(v: unknown) -> v is F {
  return typeof v === "function";
}
fn isZ(v: unknown) -> v is Z {
  return v === 0;
}
`;
const TS_TOP =
  'let M: R = 0; const N: R = 1; const TB: B = true; const TN: RN = null; type R = number; type RN = number | null; type B = boolean; type S = "a"; type E = ""; type Z = 0; type T1 = true; type R1 = R; type R2 = R1; type RU = R | null; type ZS = Z | S; type LZ = | 0 | 1; type QS = "a|R|b"; ' +
  "type QQ = 'a|R|b'; " +
  'type U = undefined; type F = () => number; type RF = R | F; type O = { x: number }; function isF(v: unknown): v is F { return typeof v === "function"; } function isZ(v: unknown): v is Z { return v === 0; }';
const P =
  'g: () => number, n: R, m: RN, b: B, s: S, e: E, z: Z, t: T1, r2: R2, ru: RU, u: U, zs: ZS, lz: LZ, qs: QS, qq: QQ, f: F, rf: RF, o: O, d: boolean, w: unknown, dn: R | null, dq: "x|y" | Z, ct: (v: unknown) => asserts v';
/** 関数 1 つの本体に文を置いた Mamori の module。 */
const fn = (body: string): string => `${TOP}export fn t0(${P}) -> unknown {\n  ${body}\n}\n`;
/** 同じ形の TypeScript。 */
const tsFn = (body: string, name: string): string => `function ${name}(${P}): unknown { ${body} }`;

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り。 */
function at(source: string, token: string, message: string): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${FILE}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

/** 「呼べない」と TypeScript が言う番号: 呼べない型 (2349)・null かもしれない (2721)・undefined かもしれない (2722)。 */
const TS_UNCALLABLE: readonly number[] = [2349, 2721, 2722];

/** `top` の 1 行の後ろに 1 行 1 関数で置いた TypeScript (厳格モード・本物の lib) のうち、「呼べない」と言われた行 (0 始まり) の集合。 */
function tsUncallableLines(top: string, functions: readonly string[]): Set<number> {
  const file = '/virtual/all.ts';
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const sf = ts.createSourceFile(file, `${top}\n${functions.join('\n')}\n`, ts.ScriptTarget.ES2022, true);
  host.getSourceFile = (f, v) => (f === file ? sf : real(f, v));
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => f === file || realExists(f);
  const program = ts.createProgram([file], options, host);
  // 構文の誤りは 1 つも無い (在れば、行で分けた答えが信用できない)。
  expect(program.getSyntacticDiagnostics(sf).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))).toEqual([]);
  // 1 行目は直下の名前 —— 関数は 2 行目から。
  return new Set(program.getSemanticDiagnostics(sf).filter((d) => TS_UNCALLABLE.includes(d.code)).map((d) => sf.getLineAndCharacterOfPosition(d.start ?? 0).line - 1));
}

/** TypeScript が「呼べない」と言う本体の集合。 */
function tsUncallable(bodies: readonly string[]): Set<string> {
  const lines = tsUncallableLines(TS_TOP, bodies.map((b, i) => tsFn(b, `t${i}`)));
  return new Set(bodies.filter((_, i) => lines.has(i)));
}

const TYPED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`;
const COPIED = (type: string): string => `[M6] q は呼べません —— 型を \`${type}\` と宣言した名前を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const MIXED = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const MIXED_COND = '[M6] 関数にならない値が混ざる条件の式の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)';
const TRUTHY = '[M6] 左辺が必ず真の `||` の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)';
const FALSY = '[M6] 左辺が必ず偽の `&&` の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)';
const BOTH = (op: string): string => `[M6] どちらの辺も関数にならない \`${op}\` の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const NON_NULL = '[M6] 左辺が null / undefined にならない `??` の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)';

/** 0.80 から断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う (0.79 までは受け取り、tsc に預けていた)。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  // 呼ぶ形 —— 断りは、右辺へ置き換えた型の綴りを名乗る
  '数の別名と宣言した引数': ['return n();', 'n()', TYPED('n', 'number')],
  '別名の別名の別名と宣言した引数': ['return r2();', 'r2()', TYPED('r2', 'number')],
  '数の別名と null の和の別名と宣言した引数': ['return ru();', 'ru()', TYPED('ru', 'number | null')],
  '数と null の和の別名と宣言した引数': ['return m();', 'm()', TYPED('m', 'number | null')],
  'boolean の別名と宣言した引数': ['return b();', 'b()', TYPED('b', 'boolean')],
  '文字列の字面の別名と宣言した引数': ['return s();', 's()', TYPED('s', '"a"')],
  '空の文字列の字面の別名と宣言した引数': ['return e();', 'e()', TYPED('e', '""')],
  '0 の別名と宣言した引数': ['return z();', 'z()', TYPED('z', '0')],
  'true の別名と宣言した引数': ['return t();', 't()', TYPED('t', 'true')],
  'undefined の別名と宣言した引数': ['return u();', 'u()', TYPED('u', 'undefined')],
  '別名どうしの和の別名と宣言した引数': ['return zs();', 'zs()', TYPED('zs', '0 | "a"')],
  '先頭に `|` を書いた字面の和の別名と宣言した引数': ['return lz();', 'lz()', TYPED('lz', '0 | 1')],
  '`|` に挟んで別名の名前を含む文字列の字面の別名 (字面の中の名前は置き換えない)': ['return qs();', 'qs()', TYPED('qs', '"a|R|b"')],
  '同じ形の、単引用符で書いた文字列の字面の別名': ['return qq();', 'qq()', TYPED('qq', "'a|R|b'")],
  '数の別名と null の和を、直に書いた引数': ['return dn();', 'dn()', TYPED('dn', 'number | null')],
  '`|` を含む文字列の字面と 0 の別名の和を、直に書いた引数': ['return dq();', 'dq()', TYPED('dq', '"x|y" | 0')],
  '数の別名と宣言した引数を写した const': ['const q = n; return q();', 'q()', COPIED('number')],
  '0 の別名と宣言した引数を写した const': ['const q = z; return q();', 'q()', COPIED('0')],
  '数の別名と宣言した局所の let': ['let l: R = 1; return l();', 'l()', TYPED('l', 'number')],
  '数の別名と宣言した直下の let': ['return M();', 'M()', TYPED('M', 'number')],
  '数の別名と宣言した arrow の引数': ['const h = (x: R) => x(); return h;', 'x()', TYPED('x', 'number')],
  '0 へ絞る述語に渡した、数の別名の引数 (関数にならない型へ絞っても呼べない)': ['if (isZ(n)) { return n(); } return 0;', 'n()', TYPED('n', 'number')],
  // 辺・枝に置く形
  '数の別名の引数を `||` の左辺に置く': ['return (n || g)();', '||', MIXED('||')],
  '別名の別名の別名の引数を `||` の左辺に置く': ['return (r2 || g)();', '||', MIXED('||')],
  'true の別名の引数を `||` の左辺に置く (必ず真)': ['return (t || g)();', '||', TRUTHY],
  '空でない文字列の字面の別名の引数を `||` の左辺に置く (必ず真 —— 字面の中身を読む)': ['return (s || g)();', '||', TRUTHY],
  '`|` を含む文字列の字面の別名の引数を `||` の左辺に置く (必ず真)': ['return (qs || g)();', '||', TRUTHY],
  '単引用符の文字列の字面の別名の引数を `||` の左辺に置く (必ず真)': ['return (qq || g)();', '||', TRUTHY],
  '数と null の和の別名の引数を `??` の左辺に置く': ['return (m ?? g)();', '??', MIXED('??')],
  '数の別名と null の和の別名の引数を `??` の左辺に置く': ['return (ru ?? g)();', '??', MIXED('??')],
  '0 の別名の引数を `&&` の左辺に置く (必ず偽)': ['return (z && g)();', '&&', FALSY],
  '数の別名の引数を `&&` の左辺に置く': ['return (n && g)();', '&&', MIXED('&&')],
  'boolean の別名の引数を `&&` の左辺に置く': ['return (b && g)();', '&&', MIXED('&&')],
  '数の別名の引数を条件の式の枝に置く': ['return (d ? n : g)();', '?', MIXED_COND],
  '字面の和の別名の引数を `||` の左辺に置く': ['return (lz || g)();', '||', MIXED('||')],
  '別名どうしの和の別名の引数を `||` の左辺に置く': ['return (zs || g)();', '||', MIXED('||')],
  '文字列の字面と 0 の別名の和を直に書いた引数を `||` の左辺に置く': ['return (dq || g)();', '||', MIXED('||')],
  '同じ引数を `&&` の左辺に置く': ['return (dq && g)();', '&&', MIXED('&&')],
  '数の別名の引数を、字面と並べて `||` に置く (どちらの辺も関数にならない)': ['return (n || 1)();', '||', BOTH('||')],
  // 和の型の別名と宣言した const は、初期値で絞って読む (0.70)
  'boolean の別名の const に false を置いて `&&` の左辺に置く (必ず偽)': ['const c: B = false; return (c && g)();', '&&', FALSY],
  '数と null の和の別名の const に数を置いて `??` の左辺に置く': ['const c: RN = 1; return (c ?? g)();', '??', NON_NULL],
  'true の別名の const を `||` の左辺に置く (必ず真)': ['const c: T1 = true; return (c || g)();', '||', TRUTHY],
  '別名どうしの和の別名の const に空でない文字列を置く (必ず真)': ['const c: ZS = "a"; return (c || g)();', '||', TRUTHY],
  '字面の和の別名の const に 1 を置く (必ず真)': ['const c: LZ = 1; return (c || g)();', '||', TRUTHY],
  '数の別名の局所の let を `||` の左辺に置く': ['let l: R = 1; return (l || g)();', '||', MIXED('||')],
  // 直下の名前は、fn の本体の中では宣言した型で読む (0.70)
  'boolean の別名の直下の const を、fn の中で `&&` の左辺に置く': ['return (TB && g)();', '&&', MIXED('&&')],
  '数の別名の直下の const を、fn の中で `||` の左辺に置く': ['return (N || g)();', '||', MIXED('||')],
  '数と null の和の別名の直下の const を、fn の中で `??` の左辺に置く': ['return (TN ?? g)();', '??', MIXED('??')],
  '数の別名の arrow の引数を `||` の左辺に置く': ['const h = (x: R) => (x || g)(); return h;', '||', MIXED('||')],
};

/** 受け取る形 —— TypeScript は通す。別名を右辺へ置き換えても、断ってはいけない形。 */
const ACCEPTED: Readonly<Record<string, string>> = {
  '関数の型の別名と宣言した引数を呼ぶ': 'return f();',
  '関数の型の別名と宣言した引数を写した const を呼ぶ': 'const q = f; return q();',
  '0 の別名の引数を `||` の左辺に置く (必ず偽 —— 結果は右辺)': 'return (z || g)();',
  '空の文字列の字面の別名の引数を `||` の左辺に置く (必ず偽 —— 字面の中身を読む)': 'return (e || g)();',
  'undefined の別名の引数を `??` の左辺に置く (結果は右辺)': 'return (u ?? g)();',
  'true の別名の引数を `&&` の左辺に置く (必ず真 —— 結果は右辺)': 'return (t && g)();',
  '`|` を含む文字列の字面の別名の引数を `&&` の左辺に置く (空でない字面は必ず真 —— 中身を空にして読むと断ってしまう)': 'return (qs && g)();',
  '単引用符の文字列の字面の別名の引数を `&&` の左辺に置く (必ず真)': 'return (qq && g)();',
  '空でない文字列の字面の別名の引数を `&&` の左辺に置く (必ず真)': 'return (s && g)();',
  '関数の型の別名の引数を条件の式の枝に置く': 'return (d ? f : g)();',
  '条件に現れた、数の別名の引数を辺に置く (0.73)': 'if (n === 0) { return (n || g)(); } return 0;',
  '関数の型へ絞る述語に渡した、数の別名の引数を呼ぶ (0.74)': 'if (isF(n)) { return n(); } return 0;',
  '0 へ絞る述語に渡した、数の別名の引数を辺に置く': 'if (isZ(n)) { return (n || g)(); } return 0;',
  'boolean の別名の const に true を置いて `&&` の左辺に置く (初期値で絞る)': 'const c: B = true; return (c && g)();',
  '数と null の和の別名の const に null を置いて `??` の左辺に置く (初期値で絞る)': 'const c: RN = null; return (c ?? g)();',
  '数と null の和の別名の局所の let に null を置いて `??` の左辺に置く (let は分からない側)': 'let l: RN = null; return (l ?? g)();',
  '別名どうしの和の別名の const に 0 を置いて `||` の左辺に置く (初期値で絞る)': 'const c: ZS = 0; return (c || g)();',
  '字面の和の別名の const に 0 を置いて `||` の左辺に置く (初期値で絞る)': 'const c: LZ = 0; return (c || g)();',
  '0 の別名の arrow の引数を `||` の左辺に置く (必ず偽)': 'const h = (x: Z) => (x || g)(); return h;',
  '関数の型の別名の引数を `||` の左辺に置く (TypeScript は必ず真と読む)': 'return (f || 1)();',
  '関数の型の別名の引数を `??` の左辺に置く': 'return (f ?? 1)();',
};

/** 関数の型・物の型が混ざる別名と宣言した名前は読まない (受け取る —— 生成物を tsc が断る)。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '数の別名と関数の型の別名の和の別名と宣言した引数を呼ぶ': 'return rf();',
  '物の型の別名と宣言した引数を呼ぶ': 'return o();',
  '数の別名と関数の型の別名の和の別名の引数を `||` の左辺に置く': 'return (rf || g)();',
  '物の型の別名の引数を `||` の左辺に置く': 'return (o || g)();',
  '関数の型の別名の引数を、字面と並べて条件の式の枝に置く (関数の型と宣言した名前の側 · 0.67 は別名を引かない)': 'return (d ? 1 : f)();',
};

/** 差分の母集団 —— 宣言した名前 × 文・式の形 × 呼ぶ形、局所の宣言 (型 × 初期値 × const / let)、arrow の引数。 */
const NAMES: readonly string[] = ['n', 'm', 'b', 's', 'e', 'z', 't', 'r2', 'ru', 'u', 'zs', 'lz', 'qs', 'qq', 'f', 'rf', 'o', 'dn', 'dq', 'M', 'N', 'TB', 'TN'];
const CALLS: readonly string[] = ['X()', '(X || g)()', '(X ?? g)()', '(d ? X : g)()', '(X && g)()', '(g || X)()', '(d ? g : X)()'];
const WRAPS: readonly string[] = [
  'return CALL;', 'if (d) { return CALL; } return 0;', 'const k = () => CALL; return k;', 'if (X === 0) { return CALL; } return 0;', 'if (isF(X)) { return CALL; } return 0;', 'if (isZ(X)) { return CALL; } return 0;',
  'if (X) { return CALL; } return 0;', 'if (!X) { return CALL; } return 0;', 'ct(X === 0); return CALL;', 'return d && CALL;', 'while (d) { return CALL; } return 0;', 'try { return CALL; } catch (err) { return 0; }',
];
const DECLS: readonly (readonly [string, string])[] = [
  ['R', '1'], ['R', '0'], ['RN', 'null'], ['RN', '1'], ['B', 'true'], ['B', 'false'], ['S', '"a"'], ['E', '""'], ['Z', '0'], ['T1', 'true'], ['ZS', '0'], ['ZS', '"a"'], ['LZ', '0'], ['LZ', '1'], ['RU', 'null'], ['RU', '1'], ['R2', '0'], ['QS', '"a|R|b"'],
];
const AFTER: readonly string[] = ['return CALL;', 'if (d) { return CALL; } return 0;', 'const k = () => CALL; return k;', 'const q = c; return q();'];
const ARROW_TYPES: readonly string[] = ['R', 'RN', 'B', 'S', 'E', 'Z', 'T1', 'R2', 'RU', 'ZS', 'LZ', 'QS', 'F', 'RF'];

describe('Mamori 0.80: 宣言した型に書いた型の別名も、右辺を引いて読む (MG-120)', () => {
  it('★ 関数にならない型の別名と宣言した名前を、呼ぶ形・辺・枝に置く形は、場所と全文つきで断る (TypeScript もどれも「呼べない」と言う · 0.79 までは受け取っていた)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
    expect(Object.keys(REFUSED).length).toBeGreaterThanOrEqual(49);
  });

  it('★ 関数の型の別名・必ず右辺になる形・初期値で絞る const・条件に現れた名前は、今までどおり受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, body] of Object.entries(ACCEPTED)) expect(compile(fn(body)), name).toEqual([]);
    expect([...tsUncallable(Object.values(ACCEPTED))]).toEqual([]);
    expect(Object.keys(ACCEPTED).length).toBeGreaterThanOrEqual(21);
  });

  it('★ 関数の型・物の型が混ざる別名と宣言した名前は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 自分へ戻る別名と宣言した名前は、辿り切って「分からない」と答える (止まらない —— TypeScript は別名の側を断る)', () => {
    for (const cycle of ['type A1 = B1;\ntype B1 = A1;\n', 'type A1 = A1;\n', 'type A1 = B1 | null;\ntype B1 = C1;\ntype C1 = A1 | 0;\n']) {
      expect(compile(`${cycle}export fn t0(n: A1) -> unknown {\n  return n();\n}\n`), cycle).toEqual([]);
    }
    // 対照: 同じ形で、別名が関数にならない型へ届くなら断る (辿ること自体は効いている)。
    const reached = 'type A1 = B1 | null;\ntype B1 = C1;\ntype C1 = 0 | "a";\nexport fn t0(n: A1) -> unknown {\n  return n();\n}\n';
    expect(compile(reached)).toEqual([at(reached, 'n()', TYPED('n', '0 | "a" | null'))]);
  });

  it('★ 引くのはこのモジュールの別名だけ —— 別の module から引いた別名は読まない', () => {
    const other = { path: 'src/x/m1.mamori', source: 'export type RX = number;\nexport type R = number;\n' };
    // 別の module から引いた別名 (number) —— 右辺は引かず、分からない側。
    const imported = 'use type { RX } from "./m1";\nexport fn t0(n: RX) -> unknown {\n  return n();\n}\n';
    expect(diagnose([other, { path: FILE, source: imported }])).toEqual([]);
    // 別の module が同じ名前で number の別名を持っていても、このモジュールの別名 (関数の型) の右辺で読む。
    const local = 'type R = () => number;\nexport fn t0(n: R) -> unknown {\n  return n();\n}\n';
    expect(diagnose([other, { path: FILE, source: local }])).toEqual([]);
    // 対照: このモジュールの別名が number なら断る。
    const refused = 'type RX = number;\nexport fn t0(n: RX) -> unknown {\n  return n();\n}\n';
    expect(diagnose([other, { path: FILE, source: refused }])).toEqual([at(refused, 'n()', TYPED('n', 'number'))]);
  });

  it('★ fn の型引数が別名と同じ名前なら、その fn の中では置き換えない —— TypeScript が通す形 (`(n && g)()`) を断らない', () => {
    // 型引数 R が、number の別名 R を隠す。引数・局所の const・arrow の引数のどれも、型引数として読む (分からない側)。
    const generic = (body: string): string => `${TOP}export fn s0<R>(n: R, g: () => number) -> unknown {\n  ${body}\n}\n`;
    const bodies = ['return (n && g)();', 'const c: R = n; return (c && g)();', 'const h = (x: R) => (x && g)(); return h;', 'let l: R = n; return (l && g)();'];
    for (const body of bodies) expect(compile(generic(body)), body).toEqual([]);
    // TypeScript はこの 4 形を通す (制約の無い型引数は、`&&` の左辺では右辺の型だけを残す · 実測)。
    const passes = tsUncallableLines(TS_TOP, bodies.map((body, i) => `function s${i}<R>(n: R, g: () => number): unknown { ${body} }`));
    expect([...passes]).toEqual([]);
    // 対照 1: 型引数が別の名前なら、別名の右辺で読んで断る。
    const other = `${TOP}export fn s0<Q>(n: R, g: () => number) -> unknown {\n  return (n && g)();\n}\n`;
    expect(compile(other)).toEqual([at(other, '&&', MIXED('&&'))]);
    // 対照 2: 隠すのはその fn の中だけ —— 後ろの fn では、また別名の右辺で読む。
    const after = `${TOP}export fn s0<R>(n: R, g: () => number) -> unknown {\n  return (n && g)();\n}\nexport fn s1(n: R, g: () => number) -> unknown {\n  return (n && g)();\n}\n`;
    expect(compile(after)).toEqual([at(after, '&&', MIXED('&&'))]);
    // 対照 2b: fn の外 (後ろに書いたクラスの constructor・直下の const に置いた arrow) でも、また別名の右辺で読む —— 型引数の名前は fn の出口で消す。
    const generic0 = 'type R = number;\nexport fn s0<R>(n: R, g: () => number) -> unknown {\n  return (n && g)();\n}\n';
    const ctorAfter = `${generic0}class E extends Error {\n  constructor(n: R) {\n    super(String(n()));\n  }\n}\nexport fn go(n: number) -> unknown {\n  return new E(n);\n}\n`;
    expect(compile(ctorAfter)).toEqual([at(ctorAfter, 'n()', TYPED('n', 'number'))]);
    const arrowAfter = `${generic0}export const K: (x: number) => unknown = (x: R) => x();\n`;
    expect(compile(arrowAfter)).toEqual([at(arrowAfter, 'x()', TYPED('x', 'number'))]);
    // 対照 3: 型引数と同じ名前の別名を右辺に持つ別名 (`R1 = R`) も、その fn の中では辿らない (分からない側 —— 別名の R は number だが、断らない側へ倒す)。
    expect(compile(`${TOP}export fn s0<R>(n: R1, g: () => number) -> unknown {\n  return n();\n}\n`)).toEqual([]);
  });

  it('★ クラスの constructor の引数に書いた別名も、右辺を引いて読む', () => {
    const ctor = (type: string): string => `type R = number;\ntype F = () => number;\nclass E extends Error {\n  constructor(n: ${type}) {\n    super(String(n()));\n  }\n}\nexport fn go(n: ${type}) -> unknown {\n  return new E(n);\n}\n`;
    const num = ctor('R');
    expect(compile(num)).toEqual([at(num, 'n()', TYPED('n', 'number'))]);
    // 対照: 関数の型の別名は呼べる。
    expect(compile(ctor('F'))).toEqual([]);
  });

  it('★ 直に書いた型の断りは変わらない (別名を含まない綴りは、置き換えても同じ綴り) —— 先頭に書いた `|` だけは落ちる', () => {
    const direct = (type: string): string => `export fn t0(n: ${type}) -> unknown {\n  return n();\n}\n`;
    for (const type of ['number', 'number | null', '"a" | "b"', '- 1 | 0', 'string | null | undefined', '"x|y" | 0', "'a' | 1"]) {
      const src = direct(type);
      expect(compile(src), type).toEqual([at(src, 'n()', TYPED('n', type))]);
    }
    // 引数の型の先頭に書いた `|` は項を作らない —— 断りは `'a' | 'b'` と名乗る (0.79 までは `| 'a' | 'b'`)。別名を項に持つ形も同じ。
    const leading = direct("| 'a' | 'b'");
    expect(compile(leading)).toEqual([at(leading, 'n()', TYPED('n', "'a' | 'b'"))]);
    const leadingAlias = `type R = number;\n${direct('| R | null')}`;
    expect(compile(leadingAlias)).toEqual([at(leadingAlias, 'n()', TYPED('n', 'number | null'))]);
  });

  it('★ 差分: 別名で宣言した名前 × 文・式の形 × 呼ぶ形の母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const named = NAMES.flatMap((x) => WRAPS.flatMap((w) => CALLS.map((call) => w.replaceAll('CALL', call).replaceAll('X', x))));
    const copied = NAMES.map((x) => `const q = ${x}; return q();`);
    const local = DECLS.flatMap(([type, init]) => ['const', 'let'].flatMap((kind) => AFTER.flatMap((after) => CALLS.map((call) => `${kind} c: ${type} = ${init}; ${after.replaceAll('CALL', call).replaceAll('X', 'c')}`))));
    const arrows = ARROW_TYPES.flatMap((type) => CALLS.map((call) => `const k = (x: ${type}) => ${call.replaceAll('X', 'x')}; return k;`));
    const bodies = [...new Set([...named, ...copied, ...local, ...arrows])];
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).some((d) => d.includes('呼べません')));
    const refusedByTs = tsUncallable(bodies);
    expect(bodies.length).toBeGreaterThanOrEqual(2800);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形 (= 必ず右辺になる形・初期値で絞る const・条件に現れた名前) も十分に在る。
    // 実測 (2026-12-05): 母集団 2,845 形 —— TypeScript が断る 1,976 形のうち、検査器も断るのは 108 → 1,333 形 (0.79 → 0.80)。TypeScript が通す 869 形を断る形は、前も後も 0。
    // 残る 643 形は、関数の型・物の型が混ざる別名 (`R | F` / `{ x: number }`)・関数の型の別名の側 (`(d ? g : f)()` は通るが `(g || f)()` の混ざり方は読まない)・
    // 条件に現れた名前を分からない側へ倒す形 (0.73) ・入れ直せる let。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(1300);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(850);
  });
});
