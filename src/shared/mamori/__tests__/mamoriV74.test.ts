import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.74 —— 型の述語・asserts の関数に渡した名前は、直に呼ぶ形も断らない** (2026-12-04 · MG-114 · 穴ではなく、厳しすぎた側を直す周)。
 *
 * 0.65 から、検査器は関数にならない型と宣言した名前を直に呼ぶ形 (`a()` · `a: number`) を「型の上で必ず誤り」として断る。0.73 も
 * 「どう絞っても数は関数にならない」と書いて、条件を通った先でもこの形を断り続けた。**その 1 文は偽だった** (実測 · 2026-12-04):
 *
 *   fn t(a: number, isF: (v: unknown) => v is () => number) {
 *     if (isF(a)) { return a(); }      // a は `number & (() => number)` —— TypeScript は通す
 *   }
 *
 * 型の述語 (`v is T`) と asserts の関数 (`asserts v is T`) は、渡した名前を T との交差へ絞る。T が関数の型なら、交差は呼べる。
 * 比べ・真偽・`typeof` は関数にならない型を関数へ絞らない (`typeof a === "function"` の先の a は `never` —— 呼ぶ形は TypeScript も断る)。
 *
 * 0.74 は、条件・文として呼んだ関数の**呼び出しの中**に現れた名前を、直に呼ぶ形 (`a()`) と写した const を呼ぶ形 (`const m = a; m()`) でも
 * 「関数でない」と読まない。呼ぶ相手の型 (述語か・何へ絞るか) は見ない —— 述語でない関数に渡した名前も読まなくなる (減った分は tsc が断る)。
 * 呼び出しの外の条件 (`a === 0` / `!a` / `typeof a`) だけに現れた名前は、今までどおり断る。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 直下に置く名前 (Mamori と TypeScript で同じ綴り)。 */
const TOP = 'let M: number = 0;\nconst N: number = 1;\n';
const P =
  'g: () => number, h2: (v: number) => number, a: number, b: number, c: boolean, d: boolean, z: number | null, k1: 1, chk: (v: number) => asserts v is 0, isZ: (v: number) => v is 0, isF: (v: unknown) => v is () => number, chkF: (v: unknown) => asserts v is () => number';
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

/**
 * TypeScript が「呼べない」と言う本体の集合。全部の本体を 1 つのファイルに 1 行 1 関数で置いて、診断の行で分ける
 * (母集団が千を超えるので、本体ごとにファイルを作らない)。
 */
function tsUncallable(bodies: readonly string[]): Set<string> {
  const { sf, syntactic, semantic } = tsDiagnostics(`${TOP.replaceAll('\n', ' ')}\n${bodies.map((b, i) => tsFn(b, `t${i}`)).join('\n')}\n`);
  // 構文の誤りは 1 つも無い (在れば、行で分けた答えが信用できない)。
  expect(syntactic).toEqual([]);
  const out = new Set<string>();
  for (const d of semantic) {
    if (!TS_UNCALLABLE.includes(d.code)) continue;
    // 1 行目は直下の名前 —— 本体は 2 行目から。
    const body = bodies[sf.getLineAndCharacterOfPosition(d.start ?? 0).line - 1];
    if (body !== undefined) out.add(body);
  }
  return out;
}

const TYPED_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`;
const COPY_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const LITERAL_CALL = (name: string, what: string): string => `[M6] ${name} は呼べません —— ${what}を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const LET_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— \`${type}\` の値を置いた let で、関数ではありません (TypeScript も断ります)`;

/** 受け取る形 —— TypeScript は、述語が絞った型 (関数との交差) で読んで通す。0.73 まではどれも断っていた (実測)。 */
const NARROWED_TO_FUNCTION: Readonly<Record<string, string>> = {
  // 文の条件
  'if の枝の中 (number)': 'if (isF(a)) { return a(); } return 0;',
  'if の枝の中 (number | null)': 'if (isF(z)) { return z(); } return 0;',
  'if の枝の中 (boolean)': 'if (isF(c)) { return c(); } return 0;',
  'if の枝の中 (字面の型 1)': 'if (isF(k1)) { return k1(); } return 0;',
  '抜ける if の後': 'if (!isF(a)) { return 0; } return a();',
  '条件が && の if': 'if (isF(a) && d) { return a(); } return 0;',
  'while の条件': 'while (isF(a)) { return a(); } return 0;',
  'switch (true) の case の値': 'switch (true) { case isF(a): return a(); default: return 0; }',
  '枝の中の arrow の本体': 'if (isF(a)) { const f = () => a(); return f(); } return 0;',
  // 式の条件
  '条件の式の枝': 'return isF(a) ? a() : 0;',
  '条件の式の偽の枝 (! で向きを返す)': 'return !isF(a) ? 0 : a();',
  '&& の右辺': 'return isF(a) && a();',
  '|| の右辺': 'return !isF(a) || a();',
  // 条件を置いた const
  '条件を置いた const を if に置く': 'const ok = isF(a); if (ok) { return a(); } return 0;',
  '条件を置いた const を写した const (2 段)': 'const ok = isF(a); const ok2 = ok; return ok2 ? a() : 0;',
  // asserts の関数を文として呼ぶ
  'asserts の関数を文として呼んだ後': 'chkF(a); return a();',
  'try の中で asserts の関数を呼んだ後': 'try { chkF(a); } catch (e) { return 0; } return a();',
  // 絞られた名前を写した const
  '絞られた名前を写した const': 'if (isF(a)) { const m = a; return m(); } return 0;',
  'asserts の後に写した const': 'chkF(a); const m = a; return m();',
  // 型を書かない名前・直下の名前
  '型を書かない let (0.72)': 'let n = 1; if (isF(n)) { return n(); } return 0;',
  '字面を置いた const (0.58)': 'const f = 1; if (isF(f)) { return f(); } return 0;',
  '演算の結果を置いた const (0.59)': 'const f = a - b; if (isF(f)) { return f(); } return 0;',
  '比べの結果を置いた const (0.71)': 'const lt = a < b; if (isF(lt)) { return lt(); } return 0;',
  '直下の const': 'if (isF(N)) { return N(); } return 0;',
  '直下の let': 'if (isF(M)) { return M(); } return 0;',
};

/** 今までどおり断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  '条件が無い': ['return a();', 'a()', TYPED_CALL('a', 'number')],
  '呼び出しの外の条件 (比べ)': ['if (a === 0) { return a(); } return 0;', 'a()', TYPED_CALL('a', 'number')],
  '呼び出しの外の条件 (typeof —— never まで絞られる)': ["if (typeof a === 'function') { return a(); } return 0;", 'a()', TYPED_CALL('a', 'number')],
  '呼び出しの外の条件 (真偽)': ['if (!c) { return c(); } return 0;', 'c()', TYPED_CALL('c', 'boolean')],
  '別の名前を渡した述語': ['if (isF(b)) { return a(); } return 0;', 'a()', TYPED_CALL('a', 'number')],
  '別の名前を渡した asserts の関数': ['chkF(b); return a();', 'a()', TYPED_CALL('a', 'number')],
  '引数の無い関数を文として呼んだ後': ['g(); return a();', 'a()', TYPED_CALL('a', 'number')],
  '条件より手前': ['a(); if (isF(a)) { return 0; } return 0;', 'a()', TYPED_CALL('a', 'number')],
  '条件より手前で写した const (写した先は絞られない)': ['const m = a; if (isF(a)) { return m(); } return 0;', 'm()', COPY_CALL('m', 'number')],
  '条件の式を抜けた後 (流れが合流して、絞り込みは解ける)': ['const zz = isF(a) ? 1 : 2; return a();', 'a();', TYPED_CALL('a', 'number')],
  '&& を抜けた後': ['const zz = isF(a) && d; return a();', 'a();', TYPED_CALL('a', 'number')],
  'let に置いた条件は辿らない (TypeScript が辿るのは const だけ)': ['let ok = isF(a); if (ok) { return a(); } return 0;', 'a();', TYPED_CALL('a', 'number')],
  '呼び出しの外で絞った名前を写した const': ['if (a === 0) { const m = a; return m(); } return 0;', 'm()', COPY_CALL('m', 'number')],
  '字面を置いた const を、呼び出しの外の条件で絞る': ['const f = 1; if (f === 1) { return f(); } return 0;', 'f()', LITERAL_CALL('f', '数の字面')],
  '型を書かない let を、呼び出しの外の条件で絞る': ['let n = 1; if (n === 0) { return n(); } return 0;', 'n()', LET_CALL('n', 'number')],
};

/** 呼ぶ相手の型を見ないので読まなくなった形 (受け取る —— 生成物を tsc が断る)。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '述語の偽の側': 'if (!isF(a)) { return a(); } return 0;',
  '抜ける if の後 (偽の側)': 'if (isF(a)) { return 0; } return a();',
  '抜けない if の後 (流れが合流して、型は元へ戻る)': 'if (isF(a)) { g(); } return a();',
  '関数にならない型へ絞る述語': 'if (isZ(a)) { return a(); } return 0;',
  '関数にならない型へ絞る asserts の関数': 'chk(a); return a();',
  '述語でない関数に渡した名前': 'if (h2(a) === 0) { return a(); } return 0;',
  '入れ直せる直下の let を、const に置いた条件で絞る (TypeScript は辿らない)': 'const ok = isF(M); if (ok) { return M(); } return 0;',
  'メンバを文として呼んだ受け手': 'a.toFixed(); return a();',
};

/** 差分の母集団 —— [絞る名前, その条件] × 文・式の形 × 呼ぶ形。 */
const TESTS: readonly (readonly [string, string])[] = [
  ['a', 'isF(a)'], ['a', '!isF(a)'], ['a', 'isZ(a)'], ['a', 'isF(a) && d'], ['a', 'a === 0'], ['a', 'h2(a) === 0'],
  ['k1', 'isF(k1)'], ['z', 'isF(z)'], ['c', 'isF(c)'], ['ln', 'isF(ln)'], ['N', 'isF(N)'], ['lit', 'isF(lit)'], ['cmp', 'isF(cmp)'], ['M', 'isF(M)'],
];
const DECLS = 'let ln = 1; const cmp = a < b; const lit = 1;';
const WRAPS: readonly string[] = [
  'if (TEST) { return CALL; } return 0;', 'if (TEST) { return 0; } return CALL;', 'return TEST ? CALL : 0;', 'return TEST ? 0 : CALL;', 'return TEST && CALL;', 'return TEST || CALL;',
  'while (TEST) { return CALL; } return 0;', 'const ok = TEST; if (ok) { return CALL; } return 0;', 'const ok = TEST; const ok2 = ok; return ok2 ? CALL : 0;', 'switch (true) { case TEST: return CALL; default: return 0; }',
  'if (TEST) { const m = X; return m(); } return 0;', 'if (TEST) { const f = () => CALL; return f(); } return 0;', 'chkF(X); return CALL;', 'chk(a); return CALL;', 'try { chkF(X); } catch (e) { return 0; } return CALL;',
  'if (d) { return CALL; } return 0;', 'return CALL;', 'if (TEST) { g(); } return CALL;', 'const zz = TEST ? 1 : 2; return CALL;', 'const m = X; if (TEST) { return m(); } return CALL;', 'X(); if (TEST) { return 0; } return 0;',
];
const CALLS: readonly string[] = ['X()', '(X || g)()', '(X || 1)()', '(X && 1)()', '(d ? X : 1)()', '(X ?? g)()'];

describe('Mamori 0.74: 型の述語・asserts の関数に渡した名前は、直に呼ぶ形も断らない (MG-114)', () => {
  it('★ 述語が関数の型へ絞った名前を直に呼ぶ形・写した const を呼ぶ形を受け取る (TypeScript も呼ぶ形を断らない · 0.73 までは断っていた)', () => {
    for (const [name, body] of Object.entries(NARROWED_TO_FUNCTION)) expect(compile(fn(body)), name).toEqual([]);
    const refused = tsUncallable(Object.values(NARROWED_TO_FUNCTION));
    expect([...refused]).toEqual([]);
    expect(Object.keys(NARROWED_TO_FUNCTION).length).toBeGreaterThanOrEqual(25);
  });

  it('★ 対照: 呼び出しに渡していない名前・絞り込みが届かない所は、今までどおり場所と全文つきで断る (TypeScript もどれも「呼べない」と言う)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 呼び出しに渡した名前は項目をまたがない —— 前の関数の述語は、次の関数の同じ名前を隠さない', () => {
    const src = `export fn first(a: number, isF: (v: unknown) => v is () => number) -> unknown {\n  if (isF(a)) { return 1; }\n  return 0;\n}\nexport fn t(a: number) -> unknown {\n  return a();\n}\n`;
    expect(compile(src)).toEqual([at(src, 'a()', TYPED_CALL('a', 'number'))]);
    // 文として呼んだ asserts の関数も同じ。
    const viaStatement = `export fn first(a: number, chkF: (v: unknown) => asserts v is () => number) -> unknown {\n  chkF(a);\n  return 0;\n}\nexport fn t(a: number) -> unknown {\n  return a();\n}\n`;
    expect(compile(viaStatement)).toEqual([at(viaStatement, 'a()', TYPED_CALL('a', 'number'))]);
  });

  it('★ 式の条件は、式を抜ければ解ける —— 枝の中だけで読まない (条件の式・&& の右辺)', () => {
    // 同じ式の文の中で、枝の中の a() は通し、枝を抜けた後ろの a() は断る。
    const src = fn('const zz = isF(a) ? a() : 0; return a();');
    expect(compile(src)).toEqual([at(src, 'a();', TYPED_CALL('a', 'number'))]);
    const viaAnd = fn('const zz = isF(a) && a(); return a();');
    expect(compile(viaAnd)).toEqual([at(viaAnd, 'a();', TYPED_CALL('a', 'number'))]);
  });

  it('★ 直下の const に置いた条件も辿る —— 初期値の呼び出しに渡した直下の名前は、fn の中で直に呼ぶ形を断らない', () => {
    // 直下の const の初期値に置ける呼び出しは組み込みだけ (0.37) —— `Number.isFinite` は述語ではないので tsc は断るが、検査器は呼ぶ相手の型を見ない。
    const src = `const N: number = 1;\nconst FIN = Number.isFinite(N);\nexport fn t() -> unknown {\n  if (FIN) { return N(); }\n  return 0;\n}\n`;
    expect(compile(src)).toEqual([]);
    // 直下の const を写した直下の const も、写した先まで辿る (2 段)。
    const twice = `const N: number = 1;\nconst FIN = Number.isFinite(N);\nconst FIN2 = FIN;\nexport fn t() -> unknown {\n  if (FIN2) { return N(); }\n  return 0;\n}\n`;
    expect(compile(twice)).toEqual([]);
    // 対照: 呼び出しの外の条件を置いた直下の const は、今までどおり断る。
    const plain = `const N: number = 1;\nconst ZERO = N === 0;\nexport fn t() -> unknown {\n  if (ZERO) { return N(); }\n  return 0;\n}\n`;
    expect(compile(plain)).toEqual([at(plain, 'N()', LITERAL_CALL('N', '数の字面'))]);
  });

  it('★ 呼ぶ相手の型を見ないので読まなくなった形は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 差分: 述語・asserts × 文・式の形 × 呼ぶ形の母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const bodies = [...new Set(TESTS.flatMap(([x, test]) => WRAPS.flatMap((w) => CALLS.map((call) => `${DECLS} ${w.replaceAll('CALL', call).replaceAll('TEST', test).replaceAll('X', x)}`))))];
    expect(bodies.length).toBeGreaterThanOrEqual(1400);
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).some((d) => d.includes('呼べません')));
    const refusedByTs = tsUncallable(bodies);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形 (= 述語の絞り込みで正しくなる形) も十分に在る。
    // 実測 (2026-12-04): 母集団 1,474 形 —— TypeScript が通す 341 形のうち、0.73 は 108 形を断っていた (0.74 は 0)。TypeScript が断る 1,133 形のうち
    // 検査器も断るのは 618 → 538 形 (呼び出しに渡した名前を直に呼ぶ形を読まなくなった分は、生成物を tsc が断る)。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(500);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(300);
  });
});
