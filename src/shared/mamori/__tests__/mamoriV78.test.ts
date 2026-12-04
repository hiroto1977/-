import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.78 —— このモジュールの型の別名で書いた関数の型も、右辺を引いて読む** (2026-12-04 · MG-118 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.76 / 0.77 は、呼ぶ相手の型の綴りを読んで、述語でない関数に渡しただけの名前を呼ぶ形 (`a()`) と辺・枝に置く形 (`(a || g)()`) を断った。
 * ただし読むのは**関数の型を直に書いた綴り**だけで、型の別名で書いた名前は「分からない」側に倒して受け取り、生成物を `tsc` が断っていた (実測 · 2026-12-04):
 *
 *   type NP0 = (v: unknown) => boolean;
 *   fn t(a: number, g: () => number, np: NP0) {
 *     if (np(a)) { return a(); }          // a は number のまま —— TypeScript は断る。0.77 までの検査器は受け取っていた
 *     if (np(a)) { return (a || g)(); }   // 同じ
 *   }
 *
 * 0.78 は、宣言した型の綴りが**このモジュールの `type` の名前**なら、右辺を引いて読む (別名の別名も辿る・書いた順に依らない)。TypeScript は別名を右辺と同じ型として読む:
 *
 *  - 述語でない右辺 (`(v: unknown) => boolean`) → 何も絞らない (渡した名前は、宣言した型で読んで断る)
 *  - 型の述語・asserts の右辺 → 直に書いたときと同じ (名指した引数に渡した名前そのものを数える · 関数にならない型へ絞る述語は、直に呼ぶ形を断る)
 *
 * 辿れない綴り (別の module から引いた名前・括った和・物の型の欄・自分へ戻る別名) は、今までどおり分からない側 (渡した名前をどれも読まない)。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 直下に置く名前 —— Mamori の綴りと、同じ物の TypeScript の綴り (1 行)。`PF2` は、後ろで宣言する別名 (`PF1`) を引く。 */
const TOP = `let M: number = 0;
const N: number = 1;
type PZ = (v: number) => v is 0;
type NP0 = (v: unknown) => boolean;
type CZ = (v: number) => asserts v is 0;
type CT = (v: unknown) => asserts v;
type PF = (v: unknown) => v is () => number;
type CF = (v: unknown) => asserts v is () => number;
type NP1 = NP0;
type PZ1 = PZ;
type PF2 = PF1;
type PF1 = PF;
type U = ((v: number) => number) | null;
type Par = ((v: unknown) => boolean);
type Obj = { h: NP0 };
type P2 = (x: number, y: number) => y is 0;
type Z = 0;
type PZA = (v: number) => v is Z;
const NPC: NP0 = (v: unknown) => v === 1;
let NPL: NP0 = (v: unknown) => v === 1;
`;
const TS_TOP =
  'let M: number = 0; const N: number = 1; type PZ = (v: number) => v is 0; type NP0 = (v: unknown) => boolean; type CZ = (v: number) => asserts v is 0; type CT = (v: unknown) => asserts v; ' +
  'type PF = (v: unknown) => v is () => number; type CF = (v: unknown) => asserts v is () => number; type NP1 = NP0; type PZ1 = PZ; type PF2 = PF1; type PF1 = PF; ' +
  'type U = ((v: number) => number) | null; type Par = ((v: unknown) => boolean); type Obj = { h: NP0 }; type P2 = (x: number, y: number) => y is 0; type Z = 0; type PZA = (v: number) => v is Z; ' +
  'const NPC: NP0 = (v: unknown) => v === 1; let NPL: NP0 = (v: unknown) => v === 1;';
const P =
  'g: () => number, h2: (v: number) => number, a: number, b: number, d: boolean, z: number | null, pz: PZ, np: NP0, cz: CZ, ct: CT, pf: PF, cf: CF, np1: NP1, pz1: PZ1, pf2: PF2, ' +
  'u: U, par: Par, ob: Obj, p2: P2, pza: PZA, isZ: (v: number) => v is 0';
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
const MIXED = (what: string): string => `[M6] 関数にならない値が混ざる${what}の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const OR = MIXED(' `||` ');
const NULLISH = MIXED(' `??` ');

/** 受け取る形 —— TypeScript は、別名の右辺の述語・asserts が絞った型で読んで通す。右辺を引いても、断ってはいけない形。 */
const NARROWED: Readonly<Record<string, string>> = {
  // 直に呼ぶ形 —— 関数の型へ絞る述語・asserts
  '関数の型へ絞る述語の別名': 'if (pf(a)) { return a(); } return 0;',
  '関数の型へ絞る述語の、別名の別名の別名 (後ろで宣言した別名を引く)': 'if (pf2(a)) { return a(); } return 0;',
  '関数の型へ絞る asserts の別名を文として呼ぶ': 'cf(a); return a();',
  '関数の型へ絞る述語の別名に連なりを渡す': 'if (pf(Math.PI)) { return Math.PI(); } return 0;',
  // 辺・枝に置く形 —— 名指した引数に渡した名前そのもの
  '0 へ絞る述語の別名': 'if (pz(a)) { return (a || g)(); } return 0;',
  '0 へ絞る述語の、別名の別名': 'if (pz1(a)) { return (a || g)(); } return 0;',
  '0 へ絞る asserts の別名を文として呼ぶ': 'cz(a); return (a || g)();',
  '`asserts v` の別名に比べを渡す': 'ct(a === 0); return (a || g)();',
  '`asserts v` の別名に、述語の別名の呼び出しを渡す': 'ct(pz(a)); return (a || g)();',
  '述語の別名が名指す引数 (2 つ目)': 'if (p2(b, a)) { return (a || g)(); } return 0;',
  '型の別名へ絞る述語の別名 (辺・枝に置く形は、名指した名前を数える)': 'if (pza(a)) { return (a || g)(); } return 0;',
  '関数の型へ絞る述語の別名 (辺・枝)': 'if (pf(a)) { return (a || g)(); } return 0;',
  '述語の別名を書いた局所の const': 'const q: PZ = pz; if (q(a)) { return (a || g)(); } return 0;',
  '述語の別名を書いた arrow の引数': 'const f = (hh: PZ) => { if (hh(a)) { return (a || g)(); } return 0; }; return f;',
  '述語でない別名を文として呼んだ後で、述語の別名に渡す': 'np(a); if (pz(a)) { return (a || g)(); } return 0;',
  '述語でない別名の呼び出しと、比べの &&': 'if (np(a) && a === 0) { return (a || g)(); } return 0;',
};

/** 0.78 から断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う (0.77 までは受け取り、tsc に預けていた)。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  // 直に呼ぶ形 (0.76 の側)
  '述語でない別名 (直に呼ぶ)': ['if (np(a)) { return a(); } return 0;', 'a()', A],
  '述語でない別名の別名 (直に呼ぶ)': ['if (np1(a)) { return a(); } return 0;', 'a()', A],
  '0 へ絞る述語の別名 (関数にならない型へ絞っても呼べない)': ['if (pz(a)) { return a(); } return 0;', 'a()', A],
  '0 へ絞る述語の、別名の別名 (直に呼ぶ)': ['if (pz1(a)) { return a(); } return 0;', 'a()', A],
  '0 へ絞る asserts の別名を文として呼んだ後 (直に呼ぶ)': ['cz(a); return a();', 'a()', A],
  '`asserts v` の別名を文として呼んだ後 (直に呼ぶ)': ['ct(a); return a();', 'a()', A],
  '関数の型へ絞る述語の別名を、文として呼んだ後 (文として呼んで絞るのは asserts だけ)': ['pf(a); return a();', 'a()', A],
  '述語の別名が名指さない引数 (直に呼ぶ)': ['if (p2(a, b)) { return a(); } return 0;', 'a()', A],
  '述語でない別名を書いた直下の const (直に呼ぶ)': ['if (NPC(a)) { return a(); } return 0;', 'a()', A],
  '述語でない別名を書いた直下の let (直に呼ぶ)': ['if (NPL(a)) { return a(); } return 0;', 'a()', A],
  '述語でない別名に渡した連なり': ['if (np(Math.PI)) { return Math.PI(); } return 0;', '.PI()', PI],
  // 辺・枝に置く形 (0.77 の側)
  '述語でない別名': ['if (np(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない別名の別名': ['if (np1(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない別名を文として呼んだ後': ['np(a); return (a || g)();', '|| g', OR],
  '0 へ絞る述語の別名を、文として呼んだ後': ['pz(a); return (a || g)();', '|| g', OR],
  '`asserts v` の別名に、述語でない別名の呼び出しを渡す': ['ct(np(a)); return (a || g)();', '|| g', OR],
  '述語の別名が名指さない引数': ['if (p2(a, b)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない別名を書いた直下の const': ['if (NPC(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない別名を書いた直下の let': ['if (NPL(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない別名 (null かもしれない名前)': ['if (np(z)) { return (z ?? g)(); } return 0;', '?? g', NULLISH],
  '述語でない別名を書いた局所の const': ['const q: NP0 = np; if (q(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない別名を書いた arrow の引数': ['const f = (hh: NP0) => { if (hh(a)) { return (a || g)(); } return 0; }; return f;', '|| g', OR],
  '述語の別名の引数に、述語でない別名の呼び出しを渡す': ['if (pz(h2(a))) { return (a || g)(); } return 0;', '|| g', OR],
};

/** 別名の右辺が関数の型を直に書いた綴りでない・値として使った呼ぶ相手なので読まない形 (受け取る —— 生成物を tsc が断る)。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '括った関数の型の別名': 'if (par(a)) { return (a || g)(); } return 0;',
  '関数の型と null の和の別名': 'if (u !== null && u(a)) { return (a || g)(); } return 0;',
  '物の型の別名の欄 (メンバを呼ぶ形)': 'if (ob.h(a)) { return (a || g)(); } return 0;',
  // 「関数にならない型の別名へ絞る述語」(`if (pza(a)) { return a(); }`) は 0.79 (MG-119) から断る —— 絞る先の別名も右辺を引く (mamoriV79.test.ts)。
  'この項目のどこかで値として使った、別名で書いた呼ぶ相手': 'const q = np; if (np(a)) { return (a || g)(); } return q;',
};

/** 差分の母集団 —— [絞る名前, その条件] × 文・式の形 × 呼ぶ形。 */
const TESTS: readonly (readonly [string, string])[] = [
  ['a', 'np(a)'], ['a', 'np1(a)'], ['a', 'pz(a)'], ['a', 'pz1(a)'], ['a', 'pf(a)'], ['a', 'pf2(a)'], ['a', 'p2(a, b)'], ['a', 'p2(b, a)'], ['a', 'par(a)'], ['a', 'pza(a)'],
  ['a', 'NPC(a)'], ['a', 'NPL(a)'], ['a', 'ob.h(a)'], ['a', 'np(a) && pz(b)'], ['a', 'pz(a) && np(b)'], ['a', 'pz(h2(a))'], ['a', 'np(a) && a === 0'], ['a', 'np(a + 0)'], ['a', 'pf(a + 0)'],
  ['a', 'u !== null && u(a)'], ['z', 'np(z)'], ['z', 'pf(z)'], ['z', 'z === null'], ['M', 'np(M)'], ['M', 'pz(M)'], ['M', 'pf(M)'], ['N', 'np(N)'], ['N', 'pf(N)'],
];
const CALLS: readonly string[] = ['(X || g)()', '(X ?? g)()', '(d ? X : g)()', '(X && g)()', 'X()'];
const WRAPS: readonly string[] = [
  'if (TEST) { return CALL; } return 0;', 'return TEST ? CALL : 0;', 'return TEST && CALL;', 'while (TEST) { return CALL; } return 0;', 'const ok = TEST; if (ok) { return CALL; } return 0;',
  'switch (true) { case TEST: return CALL; default: return 0; }', 'if (TEST) { const f = () => CALL; return f(); } return 0;', 'if (TEST) { g(); return CALL; } return 0;',
  'if (TEST) { if (d) { return CALL; } } return 0;', 'ct(TEST); return CALL;', 'const ok = TEST; ct(ok); return CALL;', 'if (d && TEST) { return CALL; } return 0;',
  'if (!(TEST)) { return 0; } return CALL;',
];
/** 文として呼ぶ形 —— 呼ぶ文 × 渡す名前 × その後ろの形 × 呼ぶ形。 */
const STATEMENTS: readonly string[] = ['cz(X)', 'ct(X)', 'cf(X)', 'np(X)', 'np1(X)', 'pz(X)', 'pf(X)', 'NPC(X)', 'par(X)', 'ob.h(X)', 'ct(X === 0)', 'ct(np(X))', 'ct(pf(X))'];
const PASSED: readonly string[] = ['a', 'z', 'M', 'N'];
const AFTER: readonly string[] = ['S; return CALL;', 'S; if (d) { return CALL; } return 0;', 'try { S; } catch (e) { return 0; } return CALL;', 'S; return (() => CALL)();'];

describe('Mamori 0.78: このモジュールの型の別名で書いた関数の型も、右辺を引いて読む (MG-118)', () => {
  it('★ 別名の右辺の述語・asserts が名指す引数に渡した名前は、今までどおり受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, body] of Object.entries(NARROWED)) expect(compile(fn(body)), name).toEqual([]);
    const refused = tsUncallable(Object.values(NARROWED));
    expect([...refused]).toEqual([]);
    expect(Object.keys(NARROWED).length).toBeGreaterThanOrEqual(16);
  });

  it('★ 述語でない別名・文として呼んだ述語の別名・述語の別名が名指さない引数に渡しただけの名前は、場所と全文つきで断る (TypeScript もどれも「呼べない」と言う · 0.77 までは受け取っていた)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
    expect(Object.keys(REFUSED).length).toBeGreaterThanOrEqual(23);
  });

  it('★ 右辺が関数の型を直に書いた綴りでない別名・値として使った呼ぶ相手は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 自分へ戻る別名は辿り切って「分からない」と答える (止まらない —— TypeScript は別名の側を断る)', () => {
    const body = 'if (f(a)) { return (a || g)(); } return 0;';
    for (const cycle of ['type A1 = B1;\ntype B1 = A1;\n', 'type A1 = A1;\n', 'type A1 = B1;\ntype B1 = C1;\ntype C1 = A1;\n']) {
      expect(compile(`${cycle}export fn t(f: A1, a: number, g: () => number) -> unknown {\n  ${body}\n}\n`), cycle).toEqual([]);
    }
    // 対照: 同じ形で、別名が述語でない関数の型へ届くなら断る (辿ること自体は効いている)。
    const reached = `type A1 = B1;\ntype B1 = C1;\ntype C1 = (v: unknown) => boolean;\nexport fn t(f: A1, a: number, g: () => number) -> unknown {\n  ${body}\n}\n`;
    expect(compile(reached)).toEqual([at(reached, '|| g', OR)]);
  });

  it('★ 引くのはこのモジュールの別名だけ —— 別の module から引いた別名・同じ名前を持つ別の module の別名は読まない', () => {
    const other = { path: 'src/x/m1.mamori', source: 'export type NPX = (v: unknown) => boolean;\nexport type NP0 = (v: unknown) => boolean;\n' };
    // 別の module から引いた別名 (述語でない) —— 右辺は引かず、渡した名前を読まない側。
    const imported = `use type { NPX } from "./m1";\nexport fn t(f: NPX, a: number, g: () => number) -> unknown {\n  if (f(a)) { return (a || g)(); }\n  return 0;\n}\n`;
    expect(diagnose([other, { path: FILE, source: imported }])).toEqual([]);
    // 別の module が同じ名前で述語でない別名を持っていても、このモジュールの別名 (述語) の右辺で読む。
    const local = `type NP0 = (v: number) => v is 0;\nexport fn t(f: NP0, a: number, g: () => number) -> unknown {\n  if (f(a)) { return (a || g)(); }\n  return 0;\n}\n`;
    expect(diagnose([other, { path: FILE, source: local }])).toEqual([]);
    // 対照: このモジュールの別名が述語でなければ断る。
    const refused = `type NPX = (v: unknown) => boolean;\nexport fn t(f: NPX, a: number, g: () => number) -> unknown {\n  if (f(a)) { return (a || g)(); }\n  return 0;\n}\n`;
    expect(diagnose([other, { path: FILE, source: refused }])).toEqual([at(refused, '|| g', OR)]);
  });

  it('★ 引くのは `type` の項目だけ —— 型の位置に書いた直下の const / let の名前は、その宣言の型で読まない (TypeScript は型の位置の値の名前を断る)', () => {
    for (const keyword of ['const', 'let']) {
      const src = `${keyword} H: (v: unknown) => boolean = (v: unknown) => v === 1;\nexport fn t(f: H, a: number, g: () => number) -> unknown {\n  if (f(a)) { return (a || g)(); }\n  return 0;\n}\n`;
      expect(compile(src), keyword).toEqual([]);
    }
    // 対照: 同じ右辺を `type` で書けば、右辺を引いて断る。
    const alias = 'type H = (v: unknown) => boolean;\nexport fn t(f: H, a: number, g: () => number) -> unknown {\n  if (f(a)) { return (a || g)(); }\n  return 0;\n}\n';
    expect(compile(alias)).toEqual([at(alias, '|| g', OR)]);
  });

  it('★ fn の型引数が別名と同じ名前でも、TypeScript が通す形を断らない —— 型引数の型の値を呼ぶ形は、TypeScript がどれも断る', () => {
    const body = 'if (f(a)) { return (a || g)(); } return 0;';
    // 型引数 NP0 が、述語でない別名 NP0 を隠す。検査器は別名の右辺で読んで断る —— TypeScript も (f(a) も (a || g)() も) 断る。
    const shadowsPlain = `${TOP}export fn t<NP0>(f: NP0, a: number, g: () => number) -> unknown {\n  ${body}\n}\n`;
    expect(compile(shadowsPlain)).toEqual([at(shadowsPlain, '|| g', OR)]);
    // 型引数 PZ が、述語の別名 PZ を隠す。検査器は受け取る (分からない側と同じ) —— TypeScript は断る。
    expect(compile(`${TOP}export fn t<PZ>(f: PZ, a: number, g: () => number) -> unknown {\n  ${body}\n}\n`)).toEqual([]);
    const lines = tsUncallableLines(TS_TOP, [`function s0<NP0>(f: NP0, a: number, g: () => number): unknown { ${body} }`, `function s1<PZ>(f: PZ, a: number, g: () => number): unknown { ${body} }`]);
    expect([...lines].sort()).toEqual([0, 1]);
  });

  it('★ クラスの constructor の引数に書いた別名も、右辺を引いて読む', () => {
    const ctor = (type: string): string =>
      `type NP0 = (v: unknown) => boolean;\ntype PF = (v: unknown) => v is () => number;\nclass E extends Error {\n  constructor(h: ${type}, a: number) {\n    super(h(a) ? String(a()) : 'x');\n  }\n}\nexport fn go(h: ${type}) -> unknown {\n  return new E(h, 1);\n}\n`;
    const plain = ctor('NP0');
    expect(compile(plain)).toEqual([at(plain, 'a()', A)]);
    // 対照: 関数の型へ絞る述語の別名は、名指した引数を数える。
    expect(compile(ctor('PF'))).toEqual([]);
  });

  it('★ 型を引くのは呼ぶ相手の宣言だけ —— 別名で書いた引数を持つ関数に渡した名前は、その関数の型で読む', () => {
    // hh は「別名 NP0 の値を受ける、述語でない関数」。np を渡しても、a は絞られない。
    const body = 'const hh: (f: NP0, v: number) => boolean = (f: NP0, v: number) => f(v); if (hh(np, a)) { return (a || g)(); } return 0;';
    const src = fn(body);
    expect(compile(src)).toEqual([at(src, '|| g', OR)]);
    expect(tsUncallable([body]).has(body)).toBe(true);
  });

  it('★ 差分: 別名で書いた呼ぶ相手 × 渡し方 × 文・式の形 × 呼ぶ形の母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const inConditions = TESTS.flatMap(([x, test]) => WRAPS.flatMap((w) => CALLS.map((call) => w.replaceAll('CALL', call).replaceAll('TEST', test).replaceAll('X', x))));
    const asStatements = STATEMENTS.flatMap((s) => PASSED.flatMap((x) => AFTER.flatMap((after) => CALLS.map((call) => after.replaceAll('CALL', call).replaceAll('S', s).replaceAll('X', x)))));
    const bodies = [...new Set([...inConditions, ...asStatements])];
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).some((d) => d.includes('呼べません')));
    const refusedByTs = tsUncallable(bodies);
    expect(bodies.length).toBeGreaterThanOrEqual(2700);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形 (= 別名の右辺の述語・asserts の絞り込みで正しくなる形) も十分に在る。
    // 実測 (2026-12-04): 母集団 2,820 形 —— TypeScript が断る 2,224 形のうち、検査器も断るのは 120 → 1,379 形 (0.77 → 0.78)。TypeScript が通す 596 形を断る形は、前も後も 0。
    // 残る 845 形は、右辺が関数の型を直に書いた綴りでない別名 (括った型・和)・物の型の欄・絞る先の別名・条件の向きと流れの合流を追わない形・絞った後の型を追わない形。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(1300);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(550);
  });
});
