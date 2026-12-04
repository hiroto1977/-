import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.76 —— 呼ぶ相手の型の綴りを読んで、述語でない関数に渡した名前・連なりを呼ぶ形を断る** (2026-12-04 · MG-116 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.74 / 0.75 は、条件・文として呼んだ関数の**呼び出しの中**に現れた名前・連なりを、直に呼ぶ形 (`a()` / `Math.PI()`) でも「関数でない」と読まなくした
 * (型の述語は関数の型へ絞れる)。ただし呼ぶ相手の型は見ていなかった —— 述語でない関数に渡した形も受け取り、生成物を `tsc` が断っていた (実測 · 2026-12-04):
 *
 *   fn t(a: number, h2: (v: number) => number) {
 *     if (h2(a) === 0) { return a(); }      // a は number のまま —— TypeScript は断る。0.75 までの検査器は受け取っていた
 *   }
 *
 * 0.76 は、呼ぶ相手が**関数の型を直に書いた名前** (引数・変数) か**このモジュールの fn** なら、戻りの綴りを読む:
 *
 *  - 型の述語 (`v is T`)・asserts (`asserts v is T`) で、T が関数にならない型でない → 名指した引数に渡した式だけを数える
 *  - 述語でない戻り・`asserts v`・T が関数にならない型 (`v is 0`) → 何も数えない (渡した名前・連なりを呼ぶ形は、今までどおり断る)
 *  - 文として呼んだ型の述語 (`isF(a);`) → 何も数えない (文として呼んで絞るのは asserts だけ · 実測)
 *
 * 型の綴りを信じるのは、その名前が**この項目の中で呼ぶ相手としてしか現れない**ときだけ —— 渡す・比べる・写す形が 1 つでも在る名前は、
 * 型の述語で別の関数の型へ絞られ得る (`if (isP(hs)) { if (hs(a)) { a(); } }` を TypeScript は通す · 実測)。型の別名・型を書かない arrow
 * (TypeScript が述語を推論する)・メンバを呼ぶ形・Mamori の外の関数は、今までどおり分からない側 (渡した名前・連なりをどれも読まない)。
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
type F0 = () => number;
type PF = (v: unknown) => v is () => number;
type NP0 = (v: unknown) => boolean;
fn isFn(v: unknown) -> v is () => number {
  return typeof v === "function";
}
fn notP(v: unknown) -> boolean {
  return v === 1;
}
fn isZero(v: unknown) -> v is 0 {
  return v === 0;
}
fn chkFn(v: unknown) -> asserts v is () => number {
  if (typeof v !== "function") { throw new Error("x"); }
}
const infer1 = (v: unknown) => typeof v === "function";
`;
const TS_TOP =
  'let M: number = 0; const N: number = 1; type F0 = () => number; type PF = (v: unknown) => v is () => number; type NP0 = (v: unknown) => boolean; ' +
  'function isFn(v: unknown): v is () => number { return typeof v === "function"; } function notP(v: unknown): boolean { return v === 1; } ' +
  'function isZero(v: unknown): v is 0 { return v === 0; } function chkFn(v: unknown): asserts v is () => number { if (typeof v !== "function") { throw new Error("x"); } } ' +
  'const infer1 = (v: unknown) => typeof v === "function";';
const P =
  'g: () => number, h2: (v: number) => number, hs: (v: string) => number, a: number, b: number, d: boolean, mm: Map<string, Array<[number, string]>>, ' +
  'chk: (v: number) => asserts v is 0, chkT: (v: unknown) => asserts v, isZ: (v: number) => v is 0, isNeg: (v: unknown) => v is -1, isNS: (v: unknown) => v is number | string, isS: (v: unknown) => v is "a" | "b", ' +
  'isF: (v: unknown) => v is () => number, chkF: (v: unknown) => asserts v is () => number, is2: (x: unknown, y: unknown) => y is () => number, isO: (v?: unknown) => v is () => number, ' +
  'isA: (v: unknown) => v is F0, pf: PF, np: NP0, isP: (f: unknown) => f is (v: unknown) => v is () => number, chkP: (f: unknown) => asserts f is (v: unknown) => v is () => number, ' +
  'o: { isF: (v: unknown) => v is () => number; h: (v: number) => number }, isM: (m: Map<string, Array<[number, string]>>, v: unknown) => v is () => number, ' +
  'isT: (this: unknown, v: unknown) => v is () => number, isQ: (k: ")" | "(", v: unknown) => v is () => number, ' +
  'gm: Map<() => number, string>, isG: (m: Map<() => number, string>, v: unknown) => v is () => number, hq: (k: ")" | "(", v: number) => number, ' +
  'isLong: (value: unknown) => value is () => number, cb: (x: number, y: number) => number, isCb: (f: (x: number, y: number) => number, v: unknown) => v is () => number, ' +
  'hp: (v: number) => (v: unknown) => v is () => number, hT: (this: unknown, v: unknown) => this is () => number, ' +
  'tu: [number, string], isTu: (t: [number, string], v: unknown) => v is () => number, ob: { a: number, b: string }, isOb: (q: { a: number, b: string }, v: unknown) => v is () => number';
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

const TYPED_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`;
const COPY_CALL = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const LITERAL_CALL = (name: string, what: string): string => `[M6] ${name} は呼べません —— ${what}を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const PI = '[M6] 組み込みの Math.PI は呼べません —— 値の欄で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)。読む形 (`Math.PI`) は書けます';
const A = TYPED_CALL('a', 'number');

/** 受け取る形 —— TypeScript は、述語が絞った型 (関数との交差) で読んで通す。呼ぶ相手の型の綴りを読んでも、断ってはいけない形。 */
const NARROWED_TO_FUNCTION: Readonly<Record<string, string>> = {
  // 型の綴りを読んで、名指した引数だけを数える
  '述語が名指す引数 (1 つ目)': 'if (isF(a)) { return a(); } return 0;',
  '述語が名指す引数 (2 つ目)': 'if (is2(a, b)) { return b(); } return 0;',
  '省ける引数を名指す述語': 'if (isO(a)) { return a(); } return 0;',
  '型の別名へ絞る述語 (関数にならない型とは言えない)': 'if (isA(a)) { return a(); } return 0;',
  '`this` の注釈の後ろの引数 (`this` は引数に数えない)': 'if (isT(a)) { return a(); } return 0;',
  '引数の型に入れ子の括弧と `,` を持つ述語': 'if (isM(mm, a)) { return a(); } return 0;',
  '引数の型の文字列の字面に括弧を持つ述語': 'if (isQ(")", a)) { return a(); } return 0;',
  '引数の型の `<…>` の中に `=>` と `,` を持つ述語': 'if (isG(gm, a)) { return a(); } return 0;',
  '引数の型に、引数を 2 つ取る関数の型を持つ述語 (`( … )` の中の `,` と、括弧を閉じない `=>`)': 'if (isCb(cb, a)) { return a(); } return 0;',
  '引数の型に組の型を持つ述語 (`[ … ]` の中の `,`)': 'if (isTu(tu, a)) { return a(); } return 0;',
  '引数の型に物の型を持つ述語 (`{ … }` の中の `,`)': 'if (isOb(ob, a)) { return a(); } return 0;',
  '2 字以上の名前の引数を名指す述語': 'if (isLong(a)) { return a(); } return 0;',
  '述語の関数を返す関数の、返した述語に渡す (呼ぶ相手が名前でない)': 'if (hp(a)(b)) { return b(); } return 0;',
  'asserts の関数': 'chkF(a); return a();',
  'このモジュールの fn (型の述語)': 'if (isFn(a)) { return a(); } return 0;',
  'このモジュールの fn (asserts)': 'chkFn(a); return a();',
  '述語が名指す引数に渡した連なり': 'if (is2(a, Math.PI)) { return Math.PI(); } return 0;',
  '直下の let を述語に渡す': 'if (isF(M)) { return M(); } return 0;',
  '直下の const を fn の述語に渡す': 'if (isFn(N)) { return N(); } return 0;',
  // 述語でない関数と並べても、述語に渡した名前は数える
  '述語でない関数を文として呼んだ後で、述語に渡す': 'h2(a); if (isF(a)) { return a(); } return 0;',
  '述語でない関数の条件の中で、述語に渡す': 'if (h2(a)) { if (isF(a)) { return a(); } } return 0;',
  '述語の先で、述語でない関数に渡す': 'if (isF(a)) { h2(a); return a(); } return 0;',
  '&& の片方が述語': 'if (h2(a) && isF(b)) { return b(); } return 0;',
  '&& の片方が述語 (2 つ目の引数)': 'if (is2(b, a) && h2(b)) { return a(); } return 0;',
  // `asserts v` は v を真偽で絞る —— 渡した条件の中の述語は、その先を絞る
  '`asserts v` に述語の呼び出しを渡す': 'chkT(isF(a)); return a();',
  '`asserts v` に、述語を置いた const を渡す': 'const ok = isF(a); chkT(ok); return a();',
  // 型の綴りから分からない呼ぶ相手は、今までどおり渡した名前をどれも数える
  '型の別名で書いた述語': 'if (pf(a)) { return a(); } return 0;',
  '型を書かない arrow (TypeScript が述語を推論する)': 'if (infer1(a)) { return a(); } return 0;',
  'メンバを呼ぶ形': 'if (o.isF(a)) { return a(); } return 0;',
  '型を書かない const へ写した述語': 'const q = isF; if (q(a)) { return a(); } return 0;',
  // 値として渡した呼ぶ相手は、述語で別の関数の型へ絞られ得る —— 宣言した型の綴りを信じない
  '述語で絞った呼ぶ相手 (入れ子の if)': 'if (isP(hs)) { if (hs(a)) { return a(); } } return 0;',
  '述語で絞った呼ぶ相手 (&&)': 'if (isP(hs) && hs(a)) { return a(); } return 0;',
  '述語で絞った呼ぶ相手 (条件の式)': 'return isP(hs) && hs(a) ? a() : 0;',
  'asserts で絞った呼ぶ相手': 'chkP(hs); if (hs(a)) { return a(); } return 0;',
  '条件を置いた const で絞った呼ぶ相手': 'const ok = isP(hs); if (ok && hs(a)) { return a(); } return 0;',
};

/** 0.76 から断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う (0.75 までは受け取り、tsc に預けていた)。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  // 述語でない関数
  '述語でない関数 (比べ)': ['if (h2(a) === 0) { return a(); } return 0;', 'a()', A],
  '述語でない関数 (そのまま条件)': ['if (h2(a)) { return a(); } return 0;', 'a()', A],
  '述語でない関数を文として呼んだ後': ['h2(a); return a();', 'a()', A],
  '述語でない関数 (条件の式の枝)': ['return h2(a) ? a() : 0;', 'a()', A],
  '述語でない関数 (&& の右辺)': ['return h2(a) === 0 && a();', 'a()', A],
  '述語でない関数 (while の条件)': ['while (h2(a)) { return a(); } return 0;', 'a()', A],
  '述語でない関数 (条件を置いた const)': ['const ok = h2(a) === 0; if (ok) { return a(); } return 0;', 'a()', A],
  '述語でない関数 (写した const)': ['if (h2(a)) { const m = a; return m(); } return 0;', 'm()', COPY_CALL('m', 'number')],
  'このモジュールの fn (述語でない)': ['if (notP(a)) { return a(); } return 0;', 'a()', A],
  '直下の let を、述語でない関数に渡す': ['if (h2(M)) { return M(); } return 0;', 'M()', TYPED_CALL('M', 'number')],
  '直下の const を、述語でない fn に渡す': ['if (notP(N)) { return N(); } return 0;', 'N()', LITERAL_CALL('N', '数の字面')],
  '引数の型の文字列の字面に括弧を持つ、述語でない関数': ['if (hq(")", a)) { return a(); } return 0;', 'a()', A],
  // 関数にならない型へ絞る述語・asserts
  '0 へ絞る述語': ['if (isZ(a)) { return a(); } return 0;', 'a()', A],
  '0 へ絞る述語 (条件の式の枝)': ['return isZ(a) ? a() : 0;', 'a()', A],
  '0 へ絞る述語 (写した const)': ['if (isZ(a)) { const m = a; return m(); } return 0;', 'm()', COPY_CALL('m', 'number')],
  '負の数の字面の型へ絞る述語': ['if (isNeg(a)) { return a(); } return 0;', 'a()', A],
  '関数にならない型の和へ絞る述語': ['if (isNS(a)) { return a(); } return 0;', 'a()', A],
  '文字列の字面の型へ絞る述語': ['if (isS(a)) { return a(); } return 0;', 'a()', A],
  '0 へ絞る asserts の関数': ['chk(a); return a();', 'a()', A],
  '`asserts v` (is の無い形 —— 真偽で絞るだけ)': ['chkT(a); return a();', 'a()', A],
  '`asserts v` に、述語でない呼び出しを渡す': ['chkT(h2(a) === 0); return a();', 'a()', A],
  'このモジュールの fn (0 へ絞る述語)': ['if (isZero(a)) { return a(); } return 0;', 'a()', A],
  // 型の述語を文として呼ぶ —— 文として呼んで絞るのは asserts だけ
  '型の述語を文として呼んだ後': ['isF(a); return a();', 'a()', A],
  '型の述語を文として呼んだ後 (このモジュールの fn)': ['isFn(a); return a();', 'a()', A],
  '型の述語を文として呼んだ後 (写した const)': ['isF(a); const m = a; return m();', 'm()', COPY_CALL('m', 'number')],
  '型の述語を文として呼んだ後 (連なり)': ['isF(Math.PI); return Math.PI();', '.PI()', PI],
  // 述語が名指さない所
  '述語が名指さない引数': ['if (is2(a, b)) { return a(); } return 0;', 'a()', A],
  '述語の引数に、述語でない関数の呼び出しを渡す': ['if (isF(h2(a))) { return a(); } return 0;', 'a()', A],
  '&& の、述語でない側に渡した名前 (左)': ['if (h2(a) && isF(b)) { return a(); } return 0;', 'a()', A],
  '&& の、述語でない側に渡した名前 (右)': ['if (isF(a) && h2(b)) { return b(); } return 0;', 'b()', TYPED_CALL('b', 'number')],
  '述語の関数を返す関数 (戻りの綴りの途中の `v is …` は、この関数の述語ではない)': ['if (hp(a)) { return a(); } return 0;', 'a()', A],
  '`this` を名指す述語を、名前のまま呼ぶ (どの引数も絞らない)': ['if (hT(a)) { return a(); } return 0;', 'a()', A],
  // 渡した式そのものが名前・連なりでない —— TypeScript は中の名前を絞らない
  '述語に演算の結果を渡す': ['if (isF(a + 0)) { return a(); } return 0;', 'a()', A],
  '述語に単項の演算の結果を渡す': ['if (isF(-a)) { return a(); } return 0;', 'a()', A],
  '述語に条件の式を渡す': ['if (isF(d ? a : a)) { return a(); } return 0;', 'a()', A],
  '述語に配列の字面を渡す': ['if (isF([a])) { return a(); } return 0;', 'a()', A],
  'メンバを呼ぶ形に演算の結果を渡す': ['if (o.isF(a + 0)) { return a(); } return 0;', 'a()', A],
  '型の別名で書いた述語に演算の結果を渡す': ['if (pf(a + 0)) { return a(); } return 0;', 'a()', A],
  // 関数の型を直に書いた変数・arrow の引数
  '関数の型を書いた局所の const': ['const p: (v: unknown) => boolean = notP; if (p(a)) { return a(); } return 0;', 'a()', A],
  '関数の型を書いた局所の let': ['let p: (v: unknown) => boolean = notP; if (p(a)) { return a(); } return 0;', 'a()', A],
  '関数の型を書いた arrow の引数': ['const f = (hh: (v: number) => number) => { if (hh(a)) { return a(); } return 0; }; return f;', 'a()', A],
  // 連なり (0.75 の残り)
  '述語でない関数に渡した連なり': ['if (h2(Math.PI) === 0) { return Math.PI(); } return 0;', '.PI()', PI],
  '0 へ絞る述語に渡した連なり': ['if (isZ(Math.PI)) { return Math.PI(); } return 0;', '.PI()', PI],
  '0 へ絞る asserts に渡した連なり': ['chk(Math.PI); return Math.PI();', '.PI()', PI],
  '述語が名指さない引数に渡した連なり': ['if (is2(Math.PI, a)) { return Math.PI(); } return 0;', '.PI()', PI],
  '引数の式の奥 (入れ子の呼び出しの中) に現れた連なり': ['if (isF(h2(Math.PI).toFixed)) { return Math.PI(); } return 0;', '.PI()', PI],
};

/** 呼ぶ相手の型が綴りから決まらないので読まない形 (受け取る —— 生成物を tsc が断る)。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '値として渡した呼ぶ相手 (TypeScript は、先に合う元の型で呼ぶ)': 'if (isP(h2)) { if (h2(a)) { return a(); } } return 0;',
  'この項目のどこかで値として使った呼ぶ相手': 'const q = h2; if (h2(a)) { return a(); } return q;',
  '直に呼ぶ形でない呼ぶ相手の式の中に置いた名前': 'const r = (d ? h2 : g)(1); if (h2(a)) { return a(); } return r;',
  '型を書かない const へ写した、述語でない関数': 'const q = h2; if (q(a)) { return a(); } return 0;',
  'メンバを呼ぶ形 (述語でない)': 'if (o.h(a)) { return a(); } return 0;',
  '型の別名で書いた、述語でない関数': 'if (np(a)) { return a(); } return 0;',
  '述語を置いた const を、述語でない関数に渡す': 'const ok = isF(a); if (notP(ok)) { return a(); } return 0;',
  '文として呼んだ関数の、引数の式の中の述語 (条件と同じに読む)': 'h2(isF(a) ? 1 : 0); return a();',
  // 辺・枝に置いた名前を型で読むか (0.73) の側は、呼ぶ相手の型を見ないまま
  '述語でない関数の条件の先で、辺に置く': 'if (h2(a) === 0) { return (a || g)(); } return 0;',
  '述語でない関数を文として呼んだ後で、辺に置く': 'h2(a); return (a || g)();',
};

/** 差分の母集団 —— [呼ぶ名前・連なり, その条件] × 文・式の形。 */
const TESTS: readonly (readonly [string, string])[] = [
  ['a', 'isF(a)'], ['a', 'isZ(a)'], ['a', 'h2(a) === 0'], ['a', 'h2(a)'], ['a', 'is2(a, b)'], ['a', 'is2(b, a)'], ['a', 'isFn(a)'], ['a', 'notP(a)'], ['a', 'isZero(a)'],
  ['a', 'infer1(a)'], ['a', 'o.isF(a)'], ['a', 'o.h(a)'], ['a', 'isF(h2(a))'], ['a', 'h2(a) && isF(b)'], ['a', 'isF(a) && h2(b)'], ['a', 'isP(hs) && hs(a)'], ['a', 'isP(h2) && h2(a)'],
  ['a', 'pf(a)'], ['a', 'np(a)'], ['a', 'isA(a)'], ['a', 'isO(a)'], ['a', 'isS(a)'], ['a', 'isNS(a)'], ['a', 'isT(a)'], ['a', 'isM(mm, a)'], ['a', 'isQ(")", a)'],
  ['Math.PI', 'isF(Math.PI)'], ['Math.PI', 'h2(Math.PI) === 0'], ['Math.PI', 'isZ(Math.PI)'], ['Math.PI', 'is2(Math.PI, a)'], ['Math.PI', 'is2(a, Math.PI)'], ['Math.PI', 'isFn(Math.PI)'], ['Math.PI', 'notP(Math.PI)'],
  ['M', 'isF(M)'], ['M', 'h2(M)'], ['M', 'notP(M)'], ['N', 'isFn(N)'], ['N', 'notP(N)'], ['N', 'isZ(N)'],
];
const WRAPS: readonly string[] = [
  'if (TEST) { return X(); } return 0;', 'return TEST ? X() : 0;', 'return TEST && X();', 'while (TEST) { return X(); } return 0;', 'const ok = TEST; if (ok) { return X(); } return 0;',
  'switch (true) { case TEST: return X(); default: return 0; }', 'if (TEST) { const m = X; return m(); } return 0;', 'if (TEST) { const f = () => X(); return f(); } return 0;',
  'if (TEST) { g(); return X(); } return 0;', 'if (TEST) { return (() => X())(); } return 0;', 'if (TEST) { if (d) { return X(); } } return 0;', 'chkT(TEST); return X();',
  'const ok = TEST; chkT(ok); return X();', 'if (d && TEST) { return X(); } return 0;',
];
/** 文として呼ぶ形 —— 呼ぶ文 × 渡す名前・連なり × その後ろの形。 */
const STATEMENTS: readonly string[] = ['chkF(X)', 'chk(X)', 'chkT(X)', 'chkFn(X)', 'h2(X)', 'notP(X)', 'isF(X)'];
const PASSED: readonly string[] = ['a', 'Math.PI', 'M', 'N'];
const AFTER: readonly string[] = ['S; return X();', 'S; if (d) { return X(); } return 0;', 'try { S; } catch (e) { return 0; } return X();', 'S; const m = X; return m();', 'S; return (() => X())();'];

describe('Mamori 0.76: 呼ぶ相手の型の綴りを読んで、述語でない関数に渡した名前・連なりを呼ぶ形を断る (MG-116)', () => {
  it('★ 述語が名指す引数に渡した名前・連なりと、型の綴りから分からない呼ぶ相手に渡した名前は、今までどおり受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, body] of Object.entries(NARROWED_TO_FUNCTION)) expect(compile(fn(body)), name).toEqual([]);
    const refused = tsUncallable(Object.values(NARROWED_TO_FUNCTION));
    expect([...refused]).toEqual([]);
    expect(Object.keys(NARROWED_TO_FUNCTION).length).toBeGreaterThanOrEqual(30);
  });

  it('★ 述語でない関数・関数にならない型へ絞る述語と asserts・述語が名指さない引数に渡した形は、場所と全文つきで断る (TypeScript もどれも「呼べない」と言う · 0.75 までは受け取っていた)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
    expect(Object.keys(REFUSED).length).toBeGreaterThanOrEqual(38);
  });

  it('★ 型の綴りを信じるのは項目ごと —— 値として使った項目では読まず、呼ぶだけの項目では読む', () => {
    // first は notP を値として写している (TypeScript の上では絞られ得る) ので読まない。t は呼ぶだけなので、述語でないと読んで断る。
    const src = `${TOP}export fn first(a: number) -> unknown {\n  const q = notP;\n  if (notP(a)) { return a(); }\n  return q;\n}\nexport fn t(a: number) -> unknown {\n  if (notP(a)) { return a(); }\n  return 0;\n}\n`;
    expect(compile(src)).toEqual([at(src, 'a()', A)]);
    // 対照: 順を入れ替えても、断るのは呼ぶだけの項目の側 (前の項目の「値として使った」は持ち越さない)。
    const swapped = `${TOP}export fn t(a: number) -> unknown {\n  if (notP(a)) { return a(); }\n  return 0;\n}\nexport fn first(b: number) -> unknown {\n  const q = notP;\n  if (notP(b)) { return b(); }\n  return q;\n}\n`;
    expect(compile(swapped)).toEqual([at(swapped, 'a()', A)]);
  });

  it('★ 内側で宣言し直した名前は、内側の型で読む —— arrow の引数で隠した名前は、その引数の型の綴りで読む', () => {
    // 外の h2 は述語でない関数。arrow の引数の h2 は型の述語 —— 内側の呼び出しは、内側の型で読んで受け取る (TypeScript も通す)。
    const inner = 'const f = (h2: (v: unknown) => v is () => number) => { if (h2(a)) { return a(); } return 0; }; return f;';
    expect(compile(fn(inner))).toEqual([]);
    expect([...tsUncallable([inner])]).toEqual([]);
    // 対照: 外の isF は型の述語。arrow の引数の isF は述語でない関数 —— 内側の型で読んで断る。
    const outer = 'const f = (isF: (v: number) => number) => { if (isF(a)) { return a(); } return 0; }; return f;';
    const src = fn(outer);
    expect(compile(src)).toEqual([at(src, 'a()', A)]);
    expect(tsUncallable([outer]).has(outer)).toBe(true);
  });

  it('★ 関数の型を直に書いた名前は、どこで宣言しても読む (直下の const / let・クラスの constructor の引数)', () => {
    const top = (decl: string): string => `${decl}\nexport fn t(a: number) -> unknown {\n  if (H(a)) { return a(); }\n  return 0;\n}\n`;
    const viaConst = top('const H: (v: number) => number = (v: number) => v;');
    expect(compile(viaConst)).toEqual([at(viaConst, 'a()', A)]);
    const viaLet = top('let H: (v: number) => number = (v: number) => v;');
    expect(compile(viaLet)).toEqual([at(viaLet, 'a()', A)]);
    // 対照: 型の述語と書いた直下の const は、名指した引数を数える。
    expect(compile(top('const H: (v: unknown) => v is () => number = (v: unknown) => typeof v === "function";'))).toEqual([]);
    // クラスの constructor の引数 (super の引数の、条件の式の枝)。
    const ctor = (type: string): string => `class E extends Error {\n  constructor(h: ${type}, a: number) {\n    super(h(a) ? String(a()) : 'x');\n  }\n}\nexport fn go(h: ${type}) -> unknown {\n  return new E(h, 1);\n}\n`;
    const plain = ctor('(v: number) => number');
    expect(compile(plain)).toEqual([at(plain, 'a()', A)]);
    expect(compile(ctor('(v: unknown) => v is () => number'))).toEqual([]);
  });

  it('★ 直下の宣言を表へ入れる段では、どの呼ぶ相手の型も信じない (今までどおり、渡した名前を読まない側)', () => {
    // 直下の初期値で fn を呼ぶ形は 0.37 が断る。その断りの他に、置いた条件から辿る名前 (N) の扱いが変わっていない —— N() を重ねて断らない。
    const src = 'fn notP(v: unknown) -> boolean {\n  return v === 1;\n}\nconst N: number = 1;\nconst OK: boolean = notP(N);\nexport fn t() -> unknown {\n  if (OK) { return N(); }\n  return 0;\n}\n';
    const diagnostics = compile(src);
    expect(diagnostics.length).toBe(1);
    expect(diagnostics[0]).toContain('OK は、関数の呼び出しの結果を置いたモジュール直下の const');
  });

  it('★ 呼ぶ相手の型が綴りから決まらない形は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 差分: 呼ぶ相手の型 × 渡し方 × 文・式の形の母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const inConditions = TESTS.flatMap(([x, test]) => WRAPS.map((w) => w.replaceAll('TEST', test).replaceAll('X', x)));
    const asStatements = STATEMENTS.flatMap((s) => PASSED.flatMap((x) => AFTER.map((after) => after.replaceAll('S', s).replaceAll('X', x))));
    const bodies = [...new Set([...inConditions, ...asStatements])];
    expect(bodies.length).toBeGreaterThanOrEqual(680);
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).some((d) => d.includes('呼べません')));
    const refusedByTs = tsUncallable(bodies);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形 (= 述語の絞り込みで正しくなる形) も十分に在る。
    // 実測 (2026-12-04): 母集団 686 形 —— TypeScript が断る 406 形のうち、検査器も断るのは 21 → 361 形 (0.75 → 0.76)。TypeScript が通す 280 形を断る形は、前も後も 0。
    // 残る 45 形は、呼ぶ相手の型が綴りから決まらない形 (メンバ・型の別名・値として使った名前) と、入れ直せる直下の let を const に置いた条件・arrow の本体で読む形。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(350);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(270);
  });
});
