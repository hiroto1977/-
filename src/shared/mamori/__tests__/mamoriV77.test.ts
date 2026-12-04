import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.77 —— 述語でない関数に渡しただけの名前を、辺・枝に置いた形でも宣言した型で読む** (2026-12-04 · MG-117 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.73 は、条件・文として呼んだ関数の引数に現れた名前を、その先で宣言した型で読まなくした (TypeScript が型を絞って通す形を断らないため)。
 * ただし呼ぶ相手の型は見ていなかった —— 述語でない関数に渡しただけの名前も「絞られ得る」と読んで受け取り、生成物を `tsc` が断っていた (実測 · 2026-12-04):
 *
 *   fn t(a: number, g: () => number, h2: (v: number) => number) {
 *     if (h2(a) === 0) { return (a || g)(); }   // a は number のまま —— TypeScript は断る。0.76 までの検査器は受け取っていた
 *   }
 *
 * 0.76 は、直に呼ぶ形 (`a()`) の側で呼ぶ相手の型の綴りを読んだ。0.77 は、辺・枝に置いた形 (`(a || g)()` / `(z ?? g)()` / `(d ? a : g)()`) の側でも同じ綴りを読む。
 * 呼ぶ相手が**関数の型を直に書いた名前**か**このモジュールの fn** で、この項目の中で呼ぶ相手としてしか現れないとき:
 *
 *  - 型の述語 (`v is T`)・asserts (`asserts v is T`) → 名指した引数に渡した**名前そのもの**だけを数える (T が関数にならない型でも —— `v is 0` は 0 へ絞る)
 *  - `asserts v` → 名指した引数に渡した式を、条件として読む (`chkT(a === 0);` の後の a は 0)
 *  - 述語でない戻り・文として呼んだ型の述語 (`isZ(a);`) → 何も数えない (渡した名前は、今までどおり宣言した型で読んで断る)
 *
 * 型の別名・型を書かない arrow・メンバを呼ぶ形・値として使った名前は、今までどおり分からない側 (渡した名前をどれも読まない)。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 直下に置く名前 —— Mamori の綴りと、同じ物の TypeScript の綴り (1 行)。 */
const TOP = `let M: number = 0;
const N: number = 1;
type PZ = (v: number) => v is 0;
type NP0 = (v: unknown) => boolean;
type R = number;
type CZ = (v: number) => asserts v is 0;
fn notP(v: unknown) -> boolean {
  return v === 1;
}
fn isZero(v: unknown) -> v is 0 {
  return v === 0;
}
fn chkZero(v: unknown) -> asserts v is 0 {
  if (v !== 0) { throw new Error("x"); }
}
`;
const TS_TOP =
  'let M: number = 0; const N: number = 1; type PZ = (v: number) => v is 0; type NP0 = (v: unknown) => boolean; type R = number; type CZ = (v: number) => asserts v is 0; ' +
  'function notP(v: unknown): boolean { return v === 1; } function isZero(v: unknown): v is 0 { return v === 0; } ' +
  'function chkZero(v: unknown): asserts v is 0 { if (v !== 0) { throw new Error("x"); } }';
const P =
  'g: () => number, h2: (v: number) => number, h3: (v: unknown) => number, hs: (v: string) => number, a: number, b: number, d: boolean, z: number | null, ' +
  'chk: (v: number) => asserts v is 0, chkT: (v: unknown) => asserts v, chkN: (v: unknown) => asserts v is null, isZ: (v: number) => v is 0, is2z: (x: number, y: number) => y is 0, ' +
  'isNul: (v: unknown) => v is null, isF: (v: unknown) => v is () => number, chkF: (v: unknown) => asserts v is () => number, pz: PZ, np: NP0, ' +
  'isPz: (f: unknown) => f is (v: number) => v is 0, o: { isZ: (v: number) => v is 0; h: (v: number) => number }, ' +
  'hp: (v: number) => (v: number) => v is 0, hT: (this: unknown, v: unknown) => this is 0, isQ: (k: ")" | "(", v: number) => v is 0, hq: (k: ")" | "(", v: number) => number, ' +
  'chk2: (x: unknown, y: unknown) => asserts y, isLong: (value: number) => value is 0, hr: (R: number) => R, cz: CZ, chkLong: (value: unknown) => asserts value, ha: (w: boolean) => (w: unknown) => asserts w';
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

/** TypeScript が「呼べない」と言う本体の集合。全部の本体を 1 つのファイルに 1 行 1 関数で置いて、診断の行で分ける。 */
function tsUncallable(bodies: readonly string[]): Set<string> {
  const { sf, syntactic, semantic } = tsDiagnostics(`${TS_TOP}\n${bodies.map((b, i) => tsFn(b, `t${i}`)).join('\n')}\n`);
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

const MIXED = (what: string): string => `[M6] 関数にならない値が混ざる${what}の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const OR = MIXED(' `||` ');
const NULLISH = MIXED(' `??` ');
const COND = MIXED('条件の式');

/** 受け取る形 —— TypeScript は、述語・asserts が絞った型で読んで通す。呼ぶ相手の型の綴りを読んでも、断ってはいけない形。 */
const NARROWED: Readonly<Record<string, string>> = {
  // 型の綴りを読んで、名指した引数に渡した名前そのものを数える
  '0 へ絞る述語': 'if (isZ(a)) { return (a || g)(); } return 0;',
  '0 へ絞る述語 (条件の式の枝)': 'return isZ(a) ? (a || g)() : 0;',
  '0 へ絞る述語 (&& の右辺)': 'return isZ(a) && (a || g)();',
  '0 へ絞る述語 (条件を置いた const)': 'const ok = isZ(a); if (ok) { return (a || g)(); } return 0;',
  '0 へ絞る述語の偽の側で抜ける': 'if (!isZ(a)) { return 0; } return (a || g)();',
  '述語が名指す引数 (2 つ目)': 'if (is2z(b, a)) { return (a || g)(); } return 0;',
  '2 字以上の名前の引数を名指す述語': 'if (isLong(a)) { return (a || g)(); } return 0;',
  '引数の型の文字列の字面に括弧を持つ述語': 'if (isQ(")", a)) { return (a || g)(); } return 0;',
  'null へ絞る述語': 'if (isNul(z)) { return (z ?? g)(); } return 0;',
  '関数の型へ絞る述語': 'if (isF(a)) { return (a || g)(); } return 0;',
  '0 へ絞る asserts の関数': 'chk(a); return (a || g)();',
  'null へ絞る asserts の関数': 'chkN(z); return (z ?? g)();',
  '関数の型へ絞る asserts の関数': 'chkF(a); return (a || g)();',
  'このモジュールの fn (0 へ絞る述語)': 'if (isZero(a)) { return (a || g)(); } return 0;',
  'このモジュールの fn (0 へ絞る asserts)': 'chkZero(a); return (a || g)();',
  '直下の let を述語に渡す': 'if (isZ(M)) { return (M || g)(); } return 0;',
  '直下の const を fn の述語に渡す': 'if (isZero(N)) { return (N || g)(); } return 0;',
  // `asserts v` は、渡した式を条件として読む
  '`asserts v` に比べを渡す': 'chkT(a === 0); return (a || g)();',
  '`asserts v` に述語の呼び出しを渡す': 'chkT(isZ(a)); return (a || g)();',
  '`asserts v` に、述語でない呼び出しと比べの && を渡す': 'chkT(h2(a) === 0 && a === 0); return (a || g)();',
  '`asserts v` に、比べを置いた const を渡す': 'const ok = a === 0; chkT(ok); return (a || g)();',
  '`asserts v` が名指す引数 (2 つ目) に比べを渡す': 'chk2(b, a === 0); return (a || g)();',
  '2 字以上の名前の引数を名指す `asserts v`': 'chkLong(a === 0); return (a || g)();',
  // 述語でない関数と並べても、呼び出しの外の条件と述語に渡した名前は数える
  '述語でない関数の呼び出しと、比べの &&': 'if (h2(a) === 0 && a === 0) { return (a || g)(); } return 0;',
  '述語でない関数の条件の中で、述語に渡す': 'if (h2(a) === 0) { if (isZ(a)) { return (a || g)(); } } return 0;',
  '述語でない関数を文として呼んだ後で、述語に渡す': 'h2(a); if (isZ(a)) { return (a || g)(); } return 0;',
  '述語でない関数を文として呼んだ後で、比べる': 'h2(a); if (a === 0) { return (a || g)(); } return 0;',
  '述語の関数を返す関数の、返した述語に渡す (呼ぶ相手が名前でない)': 'if (hp(a)(b)) { return (b || g)(); } return 0;',
  // 型の綴りから分からない呼ぶ相手は、今までどおり渡した名前をどれも数える
  '型の別名で書いた述語': 'if (pz(a)) { return (a || g)(); } return 0;',
  'メンバを呼ぶ形': 'if (o.isZ(a)) { return (a || g)(); } return 0;',
  '型を書かない const へ写した述語': 'const q = isZ; if (q(a)) { return (a || g)(); } return 0;',
  '型の別名で書いた asserts を文として呼ぶ (渡した名前は、今までどおり数える)': 'cz(a); return (a || g)();',
  // 値として渡した呼ぶ相手は、述語で別の関数の型へ絞られ得る —— 宣言した型の綴りを信じない
  '述語で絞った呼ぶ相手 (入れ子の if)': 'if (isPz(hs)) { if (hs(a)) { return (a || g)(); } } return 0;',
  '述語で絞った呼ぶ相手 (&&)': 'if (isPz(hs) && hs(a)) { return (a || g)(); } return 0;',
};

/** 0.77 から断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う (0.76 までは受け取り、tsc に預けていた)。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  // 述語でない関数
  '述語でない関数 (比べ)': ['if (h2(a) === 0) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない関数 (そのまま条件)': ['if (h2(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない関数 (条件の先で抜けた後)': ['if (h2(a) === 0) { return 0; } return (a || g)();', '|| g', OR],
  '述語でない関数を文として呼んだ後': ['h2(a); return (a || g)();', '|| g', OR],
  '述語でない関数を try の中で文として呼んだ後': ['try { h2(a); } catch (e) { return 0; } return (a || g)();', '|| g', OR],
  '述語でない関数 (条件の式の枝)': ['return h2(a) ? (a || g)() : 0;', '|| g', OR],
  '述語でない関数 (&& の右辺)': ['return h2(a) === 0 && (a || g)();', '|| g', OR],
  '述語でない関数 (while の条件)': ['while (h2(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない関数 (switch の相手)': ['switch (h2(a)) { case 0: return (a || g)(); default: return 0; }', '|| g', OR],
  '述語でない関数 (条件を置いた const)': ['const ok = h2(a) === 0; if (ok) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない関数 (結果を置いた const を比べる)': ['const m = h2(a); if (m === 0) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない関数 (条件の式の枝に置く)': ['if (h2(a) === 0) { return (d ? a : g)(); } return 0;', '? a', COND],
  '述語でない関数 (null かもしれない名前)': ['if (h3(z)) { return (z ?? g)(); } return 0;', '?? g', NULLISH],
  '述語でない関数を文として呼んだ後 (null かもしれない名前)': ['h3(z); return (z ?? g)();', '?? g', NULLISH],
  'このモジュールの fn (述語でない)': ['if (notP(a)) { return (a || g)(); } return 0;', '|| g', OR],
  'このモジュールの fn (述語でない) を文として呼んだ後': ['notP(a); return (a || g)();', '|| g', OR],
  '直下の let を、述語でない関数に渡す': ['if (h2(M)) { return (M || g)(); } return 0;', '|| g', OR],
  '引数の型の文字列の字面に括弧を持つ、述語でない関数': ['if (hq(")", a)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない関数の引数の中の条件の式 (引数の中の条件は、外の条件にならない)': ['if (h2(a === 0 ? 1 : 2)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない関数の入れ子': ['if (h2(h2(a))) { return (a || g)(); } return 0;', '|| g', OR],
  '述語でない関数の引数の中の、述語の呼び出し': ['if (h2(isZ(a) ? 1 : 0)) { return (a || g)(); } return 0;', '|| g', OR],
  // 型の述語を文として呼ぶ —— 文として呼んで絞るのは asserts だけ
  '型の述語を文として呼んだ後': ['isZ(a); return (a || g)();', '|| g', OR],
  '型の述語を文として呼んだ後 (このモジュールの fn)': ['isZero(a); return (a || g)();', '|| g', OR],
  // 述語が名指さない所
  '述語が名指さない引数': ['if (is2z(a, b)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語の引数に、述語でない関数の呼び出しを渡す': ['if (isZ(h2(a))) { return (a || g)(); } return 0;', '|| g', OR],
  '&& の、述語でない側に渡した名前': ['if (h2(a) && isZ(b)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語の関数を返す関数 (戻りの綴りの途中の `v is …` は、この関数の述語ではない)': ['if (hp(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '`this` を名指す述語を、名前のまま呼ぶ (どの引数も絞らない)': ['if (hT(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '戻りの型と同じ名前の引数を持つ、述語でない関数 (1 語の戻りは述語ではない)': ['if (hr(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '`asserts v` の関数を返す関数 (戻りの綴りの途中の `asserts w` は、この関数の asserts ではない)': ['ha(a === 0); return (a || g)();', '|| g', OR],
  '`asserts v` が名指さない引数に比べを渡す': ['chk2(a === 0, b); return (a || g)();', '|| g', OR],
  '`asserts v` に、述語でない呼び出しを渡す': ['chkT(h2(a)); return (a || g)();', '|| g', OR],
  // 渡した式そのものが名前でない —— TypeScript は中の名前を絞らない
  '述語に演算の結果を渡す': ['if (isZ(a + 0)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語に単項の演算の結果を渡す': ['if (isZ(-a)) { return (a || g)(); } return 0;', '|| g', OR],
  '述語に条件の式を渡す': ['if (isZ(d ? a : a)) { return (a || g)(); } return 0;', '|| g', OR],
  '0 へ絞る asserts に演算の結果を渡す': ['chk(a + 0); return (a || g)();', '|| g', OR],
  // 関数の型を直に書いた変数・arrow の引数
  '関数の型を書いた局所の const': ['const p: (v: unknown) => boolean = notP; if (p(a)) { return (a || g)(); } return 0;', '|| g', OR],
  '関数の型を書いた arrow の引数': ['const f = (hh: (v: number) => number) => { if (hh(a)) { return (a || g)(); } return 0; }; return f;', '|| g', OR],
};

/** 呼ぶ相手の型が綴りから決まらない・条件の向きを追わないので読まない形 (受け取る —— 生成物を tsc が断る)。 */
const NOT_READ: Readonly<Record<string, string>> = {
  'メンバを呼ぶ形 (述語でない)': 'if (o.h(a)) { return (a || g)(); } return 0;',
  'メンバを文として呼んだ後 (述語でない)': 'o.h(a); return (a || g)();',
  // 「型の別名で書いた、述語でない関数」(`if (np(a)) { return (a || g)(); }`) は 0.78 (MG-118) から断る —— このモジュールの型の別名は右辺を引く (mamoriV78.test.ts)。
  'この項目のどこかで値として使った呼ぶ相手': 'const q = h2; if (h2(a)) { return (a || g)(); } return q;',
  '型を書かない const へ写した、述語でない関数': 'const q = h2; if (q(a)) { return (a || g)(); } return 0;',
  '呼び出しの結果と名前そのものを比べる (名前は呼び出しの外にも現れる)': 'if (h2(a) === a) { return (a || g)(); } return 0;',
  '述語の真の側で抜けた後 (条件の向きは追わない)': 'if (isZ(a)) { return 0; } return (a || g)();',
  '述語でない関数と述語の || (条件の向きは追わない)': 'if (h2(a) === 0 || isZ(a)) { return (a || g)(); } return 0;',
};

/** 差分の母集団 —— [絞る名前, その条件] × 文・式の形 × 呼ぶ形。 */
const TESTS: readonly (readonly [string, string])[] = [
  ['a', 'isZ(a)'], ['a', 'h2(a) === 0'], ['a', 'h2(a)'], ['a', 'is2z(a, b)'], ['a', 'is2z(b, a)'], ['a', 'isZero(a)'], ['a', 'notP(a)'], ['a', 'o.isZ(a)'], ['a', 'o.h(a)'],
  ['a', 'isZ(h2(a))'], ['a', 'h2(a) && isZ(b)'], ['a', 'isZ(a) && h2(b)'], ['a', 'pz(a)'], ['a', 'np(a)'], ['a', 'isF(a)'], ['a', 'isZ(a + 0)'], ['a', 'h2(a) === 0 && a === 0'],
  ['a', 'h2(a === 0 ? 1 : 2)'], ['a', 'hp(a)'], ['a', 'hT(a)'], ['a', 'isPz(hs) && hs(a)'], ['a', 'isPz(h2) && h2(a)'], ['a', 'isQ(")", a)'], ['a', 'hq(")", a)'], ['a', 'h2(a) === a'],
  ['z', 'isNul(z)'], ['z', 'h3(z)'], ['z', 'h3(z) === 0'], ['z', 'z === null'], ['z', 'isF(z)'],
  ['M', 'isZ(M)'], ['M', 'h2(M)'], ['N', 'isZero(N)'], ['N', 'notP(N)'],
];
const CALLS: readonly string[] = ['(X || g)()', '(X ?? g)()', '(d ? X : g)()', '(X && g)()'];
const WRAPS: readonly string[] = [
  'if (TEST) { return CALL; } return 0;', 'return TEST ? CALL : 0;', 'return TEST && CALL;', 'while (TEST) { return CALL; } return 0;', 'const ok = TEST; if (ok) { return CALL; } return 0;',
  'switch (true) { case TEST: return CALL; default: return 0; }', 'if (TEST) { const f = () => CALL; return f(); } return 0;', 'if (TEST) { g(); return CALL; } return 0;',
  'if (TEST) { if (d) { return CALL; } } return 0;', 'chkT(TEST); return CALL;', 'const ok = TEST; chkT(ok); return CALL;', 'if (d && TEST) { return CALL; } return 0;',
  'if (!(TEST)) { return 0; } return CALL;',
];
/** 文として呼ぶ形 —— 呼ぶ文 × 渡す名前 × その後ろの形 × 呼ぶ形。 */
const STATEMENTS: readonly string[] = ['chk(X)', 'chkT(X)', 'chkN(X)', 'chkF(X)', 'chkZero(X)', 'h3(X)', 'notP(X)', 'isNul(X)', 'isZero(X)', 'o.h(X)', 'chkT(X === 0)', 'chkT(h3(X))'];
const PASSED: readonly string[] = ['a', 'z', 'M', 'N'];
const AFTER: readonly string[] = ['S; return CALL;', 'S; if (d) { return CALL; } return 0;', 'try { S; } catch (e) { return 0; } return CALL;', 'S; return (() => CALL)();'];

describe('Mamori 0.77: 述語でない関数に渡しただけの名前を、辺・枝に置いた形でも宣言した型で読む (MG-117)', () => {
  it('★ 述語・asserts が名指す引数に渡した名前と、型の綴りから分からない呼ぶ相手に渡した名前は、今までどおり受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, body] of Object.entries(NARROWED)) expect(compile(fn(body)), name).toEqual([]);
    const refused = tsUncallable(Object.values(NARROWED));
    expect([...refused]).toEqual([]);
    expect(Object.keys(NARROWED).length).toBeGreaterThanOrEqual(32);
  });

  it('★ 述語でない関数・文として呼んだ型の述語・述語が名指さない引数に渡しただけの名前は、辺・枝に置くと場所と全文つきで断る (TypeScript もどれも「呼べない」と言う · 0.76 までは受け取っていた)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
    expect(Object.keys(REFUSED).length).toBeGreaterThanOrEqual(36);
  });

  it('★ 型の綴りを信じるのは項目ごと —— 値として使った項目では読まず、呼ぶだけの項目では読む', () => {
    // first は notP を値として写している (TypeScript の上では絞られ得る) ので読まない。t は呼ぶだけなので、述語でないと読んで断る。
    const src = `${TOP}export fn first(a: number, g: () => number) -> unknown {\n  const q = notP;\n  if (notP(a)) { return (a || g)(); }\n  return q;\n}\nexport fn t(a: number, g: () => number) -> unknown {\n  if (notP(a)) { return (a || g)(); }\n  return 0;\n}\n`;
    expect(compile(src)).toEqual([at(src, '|| g', OR)]);
  });

  it('★ 内側で宣言し直した名前は、内側の型で読む —— arrow の引数で隠した名前は、その引数の型の綴りで読む', () => {
    // 外の h2 は述語でない関数。arrow の引数の h2 は 0 へ絞る述語 —— 内側の呼び出しは、内側の型で読んで受け取る (TypeScript も通す)。
    const inner = 'const f = (h2: (v: number) => v is 0) => { if (h2(a)) { return (a || g)(); } return 0; }; return f;';
    expect(compile(fn(inner))).toEqual([]);
    expect([...tsUncallable([inner])]).toEqual([]);
    // 対照: 外の isZ は述語。arrow の引数の isZ は述語でない関数 —— 内側の型で読んで断る。
    const outer = 'const f = (isZ: (v: number) => number) => { if (isZ(a)) { return (a || g)(); } return 0; }; return f;';
    const src = fn(outer);
    expect(compile(src)).toEqual([at(src, '|| g', OR)]);
    expect(tsUncallable([outer]).has(outer)).toBe(true);
  });

  it('★ 文として呼んだ、型の分からない名前そのものは絞られない —— 呼ぶ相手の名前は数えず、渡した名前だけを数える', () => {
    // a() は 0.65 の断り。その後ろの (a || g)() も断る —— 文として呼んだ名前 (a) は「絞られ得る」に入れない。
    const src = fn('a(); return (a || g)();');
    expect(compile(src)).toEqual([at(src, 'a();', '[M6] a は呼べません —— 型を `number` と宣言した名前で、関数ではありません (TypeScript も断ります)'), at(src, '|| g', OR)]);
    // 対照: 型の分からない呼ぶ相手 (メンバ) に渡した名前は、今までどおり数える。
    expect(compile(fn('o.h(a); return (a || g)();'))).toEqual([]);
    // 対照: 条件の中で呼んだ、型の分からない名前は、今までどおり数える (0.73 のまま —— 断るのは a(b) だけ)。
    const inCondition = fn('if (a(b)) { return (a || g)(); } return 0;');
    expect(compile(inCondition)).toEqual([at(inCondition, 'a(b)', '[M6] a は呼べません —— 型を `number` と宣言した名前で、関数ではありません (TypeScript も断ります)')]);
  });

  it('★ 直下の宣言を表へ入れる段では、どの呼ぶ相手の型も信じない (今までどおり、渡した名前を読まない側)', () => {
    // 直下の初期値で fn を呼ぶ形は 0.37 が断る。その断りの他に、置いた条件から辿る名前 (N) の扱いが変わっていない —— (N || g)() を重ねて断らない。
    const src = 'fn notP(v: unknown) -> boolean {\n  return v === 1;\n}\nconst N: number = 1;\nconst OK: boolean = notP(N);\nexport fn t(g: () => number) -> unknown {\n  if (OK) { return (N || g)(); }\n  return 0;\n}\n';
    const diagnostics = compile(src);
    expect(diagnostics.length).toBe(1);
    expect(diagnostics[0]).toContain('OK は、関数の呼び出しの結果を置いたモジュール直下の const');
  });

  it('★ 呼ぶ相手の型が綴りから決まらない形・条件の向きを追わない形は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 差分: 呼ぶ相手の型 × 渡し方 × 文・式の形 × 呼ぶ形の母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const inConditions = TESTS.flatMap(([x, test]) => WRAPS.flatMap((w) => CALLS.map((call) => w.replaceAll('CALL', call).replaceAll('TEST', test).replaceAll('X', x))));
    const asStatements = STATEMENTS.flatMap((s) => PASSED.flatMap((x) => AFTER.flatMap((after) => CALLS.map((call) => after.replaceAll('CALL', call).replaceAll('S', s).replaceAll('X', x)))));
    const bodies = [...new Set([...inConditions, ...asStatements])];
    expect(bodies.length).toBeGreaterThanOrEqual(2400);
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).some((d) => d.includes('呼べません')));
    const refusedByTs = tsUncallable(bodies);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形 (= 述語の絞り込みで正しくなる形) も十分に在る。
    // 実測 (2026-12-04): 母集団 2,532 形 —— TypeScript が断る 2,104 形のうち、検査器も断るのは 0 → 1,096 形 (0.76 → 0.77)。TypeScript が通す 428 形を断る形は、前も後も 0。
    // 残る 1,008 形は、呼ぶ相手の型が綴りから決まらない形 (メンバ・型の別名・値として使った名前)・条件の向きと流れの合流を追わない形・絞った後の型を追わない形 (`0 ?? g` ほか)。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(1050);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(400);
  });
});
