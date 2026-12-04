import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.73 —— 条件が絞り込み得る名前を、宣言した型で読まない** (2026-12-03 · MG-113 · 穴ではなく、厳しすぎた側を直す周)。
 *
 * 0.66 から、検査器は関数にならない型の名前 (`a: number` / `c: boolean` / `z: number | null` ほか) を辺・枝に置いた形を、宣言した型で読んで断る
 * (`(a || g)()` —— 結果に数が混ざる)。ところが TypeScript は、条件を通った先で名前の型を**絞る**:
 *
 *   if (a === 0) { return (a || g)(); }     // a は 0 —— `0 || g` は g。TypeScript は通す
 *   if (c) { return 0; } return (c || g)(); // c は false —— `false || g` は g
 *   return a === 0 ? (a || g)() : 0;        // 条件の式の枝でも同じ
 *
 * 0.72 までの検査器は絞り込みを知らず、この形を**断っていた** (0.67 から。MG-108 の節が「在り得る」と書いて残した誤り)。実測 (2026-12-03 · 90 形):
 * TypeScript が通す 51 形を断っていた。0.72 で型を書かない let も読むようになり、当たる名前が増えていた。
 *
 * 0.73 は、絞った後の型を追わずに、**絞り込まれ得る名前を「分からない」側へ倒す**: 条件 (`if` / `while` / `switch` と `case`・条件の式・`&&` / `||` / `??` の左辺) に
 * 現れた名前、文として呼んだ関数の引数 (`asserts v is 0` の関数を呼ぶと絞られる)、和の型の名前への代入の後では、その名前を宣言した型で読まない。
 * 関数の型の名前は隠さない (絞っても関数のまま)。直に呼ぶ形 (`a()`) は今までどおり断る (どう絞っても数は関数にならない)。
 * ★ 0.74 (MG-114) で訂正: 最後の 1 文は偽だった —— 型の述語・asserts の関数は、数の名前を関数との交差へ絞れる (`if (isF(a)) { a(); }` を TypeScript は通す)。
 * 呼び出しに渡した名前は、直に呼ぶ形も断らない (`mamoriV74.test.ts`)。呼び出しの外の条件 (`a === 0` ほか) だけに現れた名前は、今も断る。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 直下に置く名前 (Mamori と TypeScript で同じ綴り)。 */
const TOP = 'let T: boolean = false;\nlet M: number = 0;\nconst N: number = 1;\nconst OK = N === 0;\nconst OK2 = OK;\n';
const P = 'g: () => number, h: () => number, a: number, b: number, c: boolean, d: boolean, z: number | null, k: 0 | 1, chk: (v: number) => asserts v is 0, isZ: (v: number) => v is 0, fail: () => never';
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

/**
 * TypeScript (厳格モード・本物の lib = ES2022 + DOM) が「呼べない」と言う本体の集合。全部の本体を 1 つのファイルに 1 行 1 関数で置いて、診断の行で分ける
 * (母集団が千を超えるので、本体ごとにファイルを作らない)。
 */
function tsUncallable(bodies: readonly string[]): Set<string> {
  const file = '/virtual/all.ts';
  const text = `${TOP.replaceAll('\n', ' ')}\n${bodies.map((b, i) => tsFn(b, `t${i}`)).join('\n')}\n`;
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
  host.getSourceFile = (f, v) => (f === file ? sf : real(f, v));
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => f === file || realExists(f);
  const program = ts.createProgram([file], options, host);
  // 構文の誤りは 1 つも無い (在れば、行で分けた答えが信用できない)。
  expect(program.getSyntacticDiagnostics(sf).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))).toEqual([]);
  const out = new Set<string>();
  for (const d of program.getSemanticDiagnostics(sf)) {
    if (!TS_UNCALLABLE.includes(d.code)) continue;
    // 1 行目は直下の名前 —— 本体は 2 行目から。
    const body = bodies[sf.getLineAndCharacterOfPosition(d.start ?? 0).line - 1];
    if (body !== undefined) out.add(body);
  }
  return out;
}

const NF = (what: string): string => `[M6] ${what}の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const MIXED = (what: string): string => `[M6] 関数にならない値が混ざる${what}の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const OP = (op: string): string => ` \`${op}\` `;
const TYPED_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`;
const COPY_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;

/** 受け取る形 —— TypeScript は絞った型で読んで通す。0.72 まではどれも断っていた (実測)。 */
const NARROWED: Readonly<Record<string, string>> = {
  // 文の条件
  'if の枝の中 (number を === で 0 に絞る)': 'if (a === 0) { return (a || g)(); } return 0;',
  'if の枝の中 (boolean を真偽で true に絞る)': 'if (c) { return (c && g)(); } return 0;',
  'if の枝の中 (! で false に絞る)': 'if (!c) { return (c || g)(); } return 0;',
  'if の枝の中 (number | null を null に絞る)': 'if (z === null) { return (z ?? g)(); } return 0;',
  'if の枝の中 (0 | 1 を真偽で 1 に絞る)': 'if (k) { return (k && g)(); } return 0;',
  'if の枝の中 (0 | 1 を === で 0 に絞る)': 'if (k === 0) { return (k || g)(); } return 0;',
  'if の枝の中 (=== true)': 'if (c === true) { return (c && g)(); } return 0;',
  '抜ける if の後 (number)': 'if (a !== 0) { return 0; } return (a || g)();',
  '抜ける if の後 (boolean)': 'if (c) { return 0; } return (c || g)();',
  '抜ける if の後 (number | null)': 'if (z !== null) { return 0; } return (z ?? g)();',
  '投げる if の後': 'if (a !== 0) { throw new Error("x"); } return (a || g)();',
  '決して戻らない関数を呼ぶ if の後': 'if (a !== 0) { fail(); } return (a || g)();',
  'try の中で抜ける if の後 (finally を越える)': 'try { if (a !== 0) { return 0; } } finally { g(); } return (a || g)();',
  '条件が && の if (片方の辺に現れる名前)': 'if (a === 0 && d) { return (a || g)(); } return 0;',
  '型の述語を呼ぶ条件': 'if (isZ(a)) { return (a || g)(); } return 0;',
  '型の述語を && で繋いだ条件': 'if (isZ(a) && d) { return (a || g)(); } return 0;',
  'while の条件': 'while (a === 0) { return (a || g)(); } return 0;',
  'while の中の continue の後': 'while (d) { if (a !== 0) { continue; } return (a || g)(); } return 0;',
  'for の中の if': 'for (const x of [1]) { if (a === 0) { return (a || g)(); } } return 0;',
  'switch の相手': 'switch (a) { case 0: return (a || g)(); } return 0;',
  'switch の相手 (0 | 1)': 'switch (k) { case 0: return (k || g)(); default: return 0; }',
  'switch (true) の case の値': 'switch (true) { case a === 0: return (a || g)(); default: return 0; }',
  '条件の中の arrow の本体に置く': 'if (a === 0) { const f = () => (a || g)(); return f(); } return 0;',
  '条件の中の呼び戻しの本体に置く': 'if (a === 0) { return [1].map((v) => (a || g)()); } return 0;',
  '絞った先で、外側の辺に置く': 'if (a === 0) { return ((a || g) ?? h)(); } return 0;',
  // 式の条件
  '条件の式の枝 (呼ぶ形が枝の中)': 'return a === 0 ? (a || g)() : 0;',
  '条件の式の枝 (呼ぶ相手が条件の式)': 'return (a === 0 ? (a || g) : g)();',
  '条件の式の枝 (boolean)': 'return (c ? (c && g) : g)();',
  '条件の式の枝 (=== true)': 'return (c === true ? (c && g) : g)();',
  '条件の式の枝 (0 | 1)': 'return (k === 0 ? (k || g) : g)();',
  '条件の式の枝 (number | null)': 'return z === null ? (z ?? g)() : 0;',
  '条件の式の枝で、必ず真の条件の式に置く (never まで絞られ、和から消える)': "return (typeof a === 'function' ? (true ? a : g) : g)();",
  '&& の右辺': 'return a === 0 && (a || g)();',
  '|| の右辺': 'return a !== 0 || (a || g)();',
  '&& の右辺 (boolean)': 'return c && (c && g)();',
  '|| の右辺 (boolean)': 'return !c || (c && g)();',
  '?? の右辺 (number | null —— 右辺は null のときだけ走る)': 'return z ?? (z ?? g)();',
  '入れ物の中の条件の式の枝': 'const zz = [a === 0 ? (a || g)() : 0]; return zz;',
  'その場で呼ぶ arrow の中の条件の式の枝': 'return ((v: number) => (a === 0 ? (a || g)() : v))(1);',
  // 型を書かない名前 (0.69 / 0.71 / 0.72 が付けた型)
  '型を書かない let (0.72) を === で絞る': 'let n = 1; if (n === 0) { return (n || g)(); } return 0;',
  '演算の結果を置いた const (0.71) を === で絞る': 'const n = a - b; if (n === 0) { return (n || g)(); } return 0;',
  '比べの結果を置いた const (0.71) を ! で絞る': 'const lt = a < b; if (!lt) { return (lt || g)(); } return 0;',
  // 条件に置いた const は、初期値の条件として読まれる
  '条件を置いた const を if に置く': 'const ok = a === 0; if (ok) { return (a || g)(); } return 0;',
  '名前を写した const を if に置く': 'const m = c; if (m) { return (c && g)(); } return 0;',
  '写した const をさらに写す (2 段)': 'const ok = c; const ok2 = ok; if (ok2) { return (c && g)(); } return 0;',
  '条件を置いた const を条件の式に置く': 'const ok = a === 0; return (ok ? (a || g) : g)();',
  '直下の const に置いた条件': 'if (OK) { return (N || g)(); } return 0;',
  '直下の const を写した直下の const に置いた条件 (写した先も辿る)': 'if (OK2) { return (N || g)(); } return 0;',
  '直下の const を直に絞る': 'if (N === 0) { return (N || g)(); } return 0;',
  // 絞られた名前を写した const は、絞った型を持つ
  '絞られた boolean を写した const': 'if (c) { const w = c; return (w && g)(); } return 0;',
  '絞られた number を写した const': 'if (a === 0) { const m = a; return (m || g)(); } return 0;',
  '絞られた number | null を写した const': 'if (z === null) { const w = z; return (w ?? g)(); } return 0;',
  // 文として呼ぶ関数・代入
  'asserts の関数を文として呼んだ後': 'chk(a); return (a || g)();',
  'try の中で asserts の関数を呼んだ後': 'try { chk(a); } catch (e) { return 0; } return (a || g)();',
  '和の型の直下の let へ代入した後': 'T = true; return (T && g)();',
};

/** 今までどおり断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  '条件が無い': ['return (a || g)();', '|| g', MIXED(OP('||'))],
  '条件に別の名前だけが現れる if の中': ['if (d) { return (a || g)(); } return 0;', '|| g', MIXED(OP('||'))],
  '別の名前を比べる if の中': ['if (b === 0) { return (a || g)(); } return 0;', '|| g', MIXED(OP('||'))],
  '条件に別の名前だけが現れる条件の式の枝': ['return (d ? (a || g) : g)();', '? (a', MIXED('条件の式')],
  '条件より手前 (for の中 —— 後ろの条件は手前を絞らない)': ['for (const x of [1]) { (a || g)(); if (a !== 0) { return 0; } } return 0;', '|| g', MIXED(OP('||'))],
  '条件より手前 (while の中)': ['while (d) { (a || g)(); if (a !== 0) { break; } } return 0;', '|| g', MIXED(OP('||'))],
  '条件より手前に置いた arrow の本体': ['const f = () => (a || g)(); if (a === 0) { return f(); } return 0;', '|| g', MIXED(OP('||'))],
  '回す相手は条件ではない': ['for (const x of [a]) { if (x === 0) { return (a || g)(); } } return 0;', '|| g', MIXED(OP('||'))],
  '条件の式を抜けた後 (流れが合流して、絞り込みは解ける)': ['const zz = a === 0 ? 1 : 2; return (a || g)();', '|| g', MIXED(OP('||'))],
  '&& を抜けた後': ['const zz = a === 0 && d; return (a || g)();', '|| g', MIXED(OP('||'))],
  '|| の右辺で決して戻らない関数を呼ぶ式の文の後 (文は絞らない)': ['a === 0 || fail(); return (a || g)();', '|| g', MIXED(OP('||'))],
  '同じ形を const に置いた後': ['const zz = a === 0 || fail(); return (a || g)();', '|| g', MIXED(OP('||'))],
  '条件の式の枝で決して戻らない関数を呼ぶ const の後': ['const zz = a === 0 ? 1 : fail(); return (a || g)();', '|| g', MIXED(OP('||'))],
  '&& の式の文の後': ['g(); a === 0 && g(); return (a || g)();', '|| g', MIXED(OP('||'))],
  '関数を文として呼んだ後 (呼んだ名前は関数のまま)': ['g(); return (a || g)();', '|| g', MIXED(OP('||'))],
  '関数を文として呼んだ後 (条件の式の枝)': ['h(); return (d ? 1 : h)();', '? 1 : h', MIXED('条件の式')],
  '引数の無い関数を文として呼んだ後': ['fail(); return (a || g)();', '|| g', MIXED(OP('||'))],
  '和でない型の let へ入れ直した後 (型は変わらない · 0.72)': ['let n = 1; n = 0; if (d) { return 0; } return (n || g)();', '|| g', MIXED(OP('||'))],
  '和でない型の直下の let へ代入した後': ['M = 1; return (M || g)();', '|| g', MIXED(OP('||'))],
  'let に置いた条件は辿らない (TypeScript が辿るのは const だけ)': ['let ok = a === 0; if (ok) { return (a || g)(); } return 0;', '|| g', MIXED(OP('||'))],
  '条件の中の arrow の引数の名前は、外の同じ名前を絞らない': ['if ([1].some((v) => true)) { return 0; } const v = 1; return (v || g)();', '|| g', NF('左辺が必ず真の `||` ')],
  '条件に現れた関数の名前は隠さない (関数は絞っても関数)': ['return ((1 || g) ? g : 1)();', '? g : 1', MIXED('条件の式')],
  'if の条件に現れた関数の名前は隠さない': ['if (g() === 0) { return (a || g)(); } return 0;', '|| g', MIXED(OP('||'))],
  // 直に呼ぶ形は、どう絞っても関数にならない
  '絞った先で直に呼ぶ': ['if (a === 0) { return a(); } return 0;', 'a()', TYPED_CALL('a', 'number')],
  'never まで絞った先で直に呼ぶ': ["if (typeof a === 'function') { return a(); } return 0;", 'a()', TYPED_CALL('a', 'number')],
  '絞られた名前を写した const を直に呼ぶ': ['if (a === 0) { const m = a; return m(); } return 0;', 'm()', COPY_CALL('m', 'number')],
};

/** 絞り込みを追わないので読まなくなった形 (受け取る —— 生成物を tsc が断る)。条件に現れた名前を、絞った後の型で読めば断れる。 */
const NOT_READ: Readonly<Record<string, string>> = {
  // 呼ぶ相手の型の綴りを読むようになって断る形 (0.76 · MG-116 —— 述語でない関数・関数にならない型へ絞る述語と asserts に渡した形) は、mamoriV76.test.ts へ移した。
  '抜けない if の後 (流れが合流して、型は元へ戻る)': 'if (a === 0) { g(); } return (a || g)();',
  '絞っても number のまま (名前どうしの比べ)': 'return (a === b ? (a || g) : g)();',
  '絞っても number のまま (真偽 —— number は真偽で絞られない)': 'if (!a) { return (a || g)(); } return 0;',
  '絞っても string のまま': 'let s = "a"; if (!s) { return (s || g)(); } return 0;',
  '絞った先で、別の条件の式の枝に置く (0 が混ざる)': 'if (a === 0) { return (d ? a : g)(); } return 0;',
  '条件の式の枝に名前そのものを置く (0 が混ざる)': 'return (a === 0 ? a : g)();',
  '写した const を比べる条件 (TypeScript は写した元を絞らない)': 'const m = a; if (m === 0) { return (a || g)(); } return 0;',
  '代入した後に作った arrow の本体 (TypeScript は中で絞り込みを解く)': 'T = true; const f = () => (T && g)(); return f();',
  '抜けない if の中の代入の後': 'if (d) { T = true; } return (T && g)();',
  '抜けない if の中で asserts の関数を呼んだ後': 'if (d) { chk(a); } return (a || g)();',
  // 型の述語を文として呼んだ後 (`isZ(a); return (a || g)();`) は、0.77 · MG-117 から断る —— mamoriV77.test.ts へ移した。
  'メンバを文として呼んだ後 (受け手を絞るのは `asserts this is T` のメソッドだけ)': 'a.toFixed(); return (a || g)();',
  '条件の中の arrow の本体に現れた名前 (条件にはならない)': 'if ([1].some((v) => v === a)) { return (a || g)(); } return 0;',
  '絞った先で、両辺とも関数にならない || を置いた const を呼ぶ': 'if (a === 0) { const f = a || 1; return f(); } return 0;',
  // 0.74 (MG-114) から: 呼び出しに渡した名前は直に呼ぶ形も読まない (asserts の関数は関数の型へも絞れる —— 呼ぶ相手の型は見ない)。0.73 は断っていた。
};

/** 差分の母集団 —— [絞る名前, その条件] × 文・式の形 × 呼ぶ形。 */
const TESTS: readonly (readonly [string, string])[] = [
  ['a', 'a === 0'], ['a', 'a !== 0'], ['a', '!a'], ['a', 'a'], ['a', 'typeof a === "function"'], ['a', 'isZ(a)'],
  ['c', 'c'], ['c', '!c'], ['c', 'c === true'], ['c', 'c !== d'],
  ['z', 'z === null'], ['z', 'z !== null'], ['z', 'z'], ['z', 'z == null'],
  ['k', 'k'], ['k', '!k'], ['k', 'k === 0'], ['k', 'k === 1'],
  ['ln', 'ln === 0'], ['ln', 'ln'], ['cmp', 'cmp'], ['cmp', '!cmp'], ['T', 'T'], ['T', '!T'], ['N', 'N === 0'],
];
const DECLS = 'let ln = 1; const cmp = a < b;';
const WRAPS: readonly string[] = [
  'if (TEST) { return CALL; } return 0;', 'if (TEST) { return 0; } return CALL;', 'return TEST ? CALL : 0;', 'return TEST ? 0 : CALL;', 'return TEST && CALL;', 'return TEST || CALL;',
  'while (TEST) { return CALL; } return 0;', 'const ok = TEST; if (ok) { return CALL; } return 0;', 'const ok = TEST; return ok ? 0 : CALL;', 'switch (true) { case TEST: return CALL; default: return 0; }',
  'if (d) { return CALL; } return 0;', 'return CALL;', 'if (TEST) { g(); } return CALL;', 'const zz = TEST ? 1 : 2; return CALL;',
];
const CALLS: readonly string[] = ['(X || g)()', '(X && g)()', '(X ?? g)()', '(d ? X : g)()', '(X || 1)()', 'X()', '(TEST ? (X || g) : g)()', '(TEST ? g : (X && g))()'];

describe('Mamori 0.73: 条件が絞り込み得る名前を、宣言した型で読まない (MG-113)', () => {
  it('★ 条件を通った先で絞られる名前を辺・枝に置いた形を受け取る (TypeScript も呼ぶ形を断らない · 0.72 までは断っていた)', () => {
    for (const [name, body] of Object.entries(NARROWED)) expect(compile(fn(body)), name).toEqual([]);
    const refused = tsUncallable(Object.values(NARROWED));
    expect([...refused]).toEqual([]);
    expect(Object.keys(NARROWED).length).toBeGreaterThanOrEqual(50);
  });

  it('★ 対照: 絞り込みが届かない所と、直に呼ぶ形は、今までどおり場所と全文つきで断る (TypeScript もどれも「呼べない」と言う)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 絞り込みは項目をまたがない —— 前の関数の条件は、次の関数の同じ名前を隠さない', () => {
    const src = `export fn first(a: number) -> number {\n  if (a === 0) { return 1; }\n  return 0;\n}\nexport fn t(a: number, g: () => number) -> unknown {\n  return (a || g)();\n}\n`;
    expect(compile(src)).toEqual([at(src, '|| g', MIXED(OP('||')))]);
    // 直下の初期値の条件も、後ろの関数へ届かない。
    const viaConst = `const N: number = 1;\nconst F = N === 0 ? 1 : 2;\nexport fn t(g: () => number) -> unknown {\n  return (N || g)();\n}\n`;
    expect(compile(viaConst)).toEqual([at(viaConst, '|| g', MIXED(OP('||')))]);
  });

  it('★ 文として直に呼んだ名前そのものは隠さない —— 呼んだ形を断り、後ろの辺の形も今までどおり断る (TypeScript は呼ばれた名前を絞らない)', () => {
    const src = fn('a(); return (a || g)();');
    expect(compile(src)).toEqual([
      at(src, 'a();', '[M6] a は呼べません —— 型を `number` と宣言した名前で、関数ではありません (TypeScript も断ります)'),
      at(src, '|| g', MIXED(OP('||'))),
    ]);
  });

  it('★ 直下の const の初期値は、条件の式の枝の名前を隠さない (関数にならないと決まる形は、絞っても決まったまま)', () => {
    // 直下の表が読むのは「関数にならないと決まる」初期値だけ —— `N === 0 ? N : 1` は、N が 0 でも 1 でも関数にならない。
    const src = `const N: number = 1;\nconst F = N === 0 ? N : 1;\nexport fn t() -> unknown {\n  return F();\n}\n`;
    expect(compile(src)).toEqual([at(src, 'F()', '[M6] F は呼べません —— どちらの枝も関数にならない条件の式の結果を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)')]);
    // 局所の同じ形は隠す (文の条件が名前を never まで絞れるので) —— 断らずに tsc に任せる。
    expect(compile(fn('const f = a === 0 ? a : 1; return f();'))).toEqual([]);
    expect(tsUncallable(['const f = a === 0 ? a : 1; return f();']).size).toBe(1);
  });

  it('★ 絞り込みを追わないので読まなくなった形は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 差分: 条件 × 文・式の形 × 呼ぶ形の母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    // 条件を持たない形 (`return CALL;` ほか) は、同じ名前の別の条件で同じ本体になる —— 重なりを除く。
    const bodies = [...new Set(TESTS.flatMap(([x, test]) => WRAPS.flatMap((w) => CALLS.map((call) => `${DECLS} ${w.replaceAll('CALL', call).replaceAll('TEST', test).replaceAll('X', x)}`))))];
    expect(bodies.length).toBeGreaterThanOrEqual(2000);
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).some((d) => d.includes('呼べません')));
    const refusedByTs = tsUncallable(bodies);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形 (= 絞り込みで正しくなる形) も十分に在る。
    // 実測 (2026-12-03): 母集団 2,596 形 —— TypeScript が通す 526 形のうち、0.72 は 494 形を断っていた (0.73 は 0)。TypeScript が断る 2,070 形のうち
    // 検査器も断るのは 2,002 → 504 形 (条件に現れた名前を型で読まなくなった分は、生成物を tsc が断る)。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(400);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(450);
  });
});
