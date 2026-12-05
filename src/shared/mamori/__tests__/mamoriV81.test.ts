import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.81 —— 関数の型の別名と宣言した名前も、関数の項として数える** (2026-12-05 · MG-121 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.67 は、結果の型に関数にならない値が混ざる形 (`(c ? 1 : g)()` / `(n || g)()` (`n: number`)) を断る。「関数の項」と数えるのは、このモジュールの fn・
 * 関数の型を**直に書いた**引数と変数・矢印を置いた型の無い局所の const だけで、型の別名で宣言した名前と、モジュール直下の const は
 * 「型の分からない項」(`any` かもしれない) として受け取り、生成物を `tsc` が断っていた (実測 · 2026-12-05):
 *
 *   type F = () => number;
 *   fn t(f: F, d: boolean) {
 *     return (d ? 1 : f)();   // TypeScript は断る。0.80 までの検査器は受け取っていた
 *   }
 *
 * 0.81 は 4 つを揃える:
 *  - 宣言した型が**このモジュールの型の別名**で、右辺を辿った先が関数の型を直に書いた綴りなら、関数の項として数える (別名の別名も · `declaredFnSpelling` と同じ辿り方)
 *  - **モジュール直下の const** も、関数の型 (直に書いた綴り・別名) と宣言したか、型を書かずに矢印を置いたなら、関数の項として数える
 *  - 宣言した型の別名を右辺へ置き換えるとき (0.80)、fn の型引数が隠すのは**宣言した型に直に書いた名前だけ** —— 別名の右辺を辿る先では隠さない
 *    (`fn s<R>(n: R1)` · `type R1 = R;` · `type R = number;` の `n()` を断る)
 *  - **関数に付けた `!` は必ず偽** —— TypeScript は `!g` (g は関数の型) を `false` と型付けし、`(!g || h)()` を通す (実測)。0.67〜0.80 は「真偽の分からない
 *    boolean」と読み、関数にならない値が混ざると**断っていた** (TypeScript が通す形を断る読み違い —— 0.67 の差分の母集団に `!` を関数に付けた形が無かった)
 *
 * 和 (`F | null` / `R | F`)・物の型・省ける引数・別の module から引いた別名・fn の型引数と同じ名前は、今までどおり分からない側。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 直下に置く名前 —— Mamori の綴りと、同じ物の TypeScript の綴り (1 行)。直下の const / let は、後ろで宣言する別名を引く。 */
const TOP = `let LF: F = () => 1;
const CF: F = () => 1;
const CG: () => number = () => 1;
const CH = () => 1;
const CN: number = 1;
const CU: unknown = () => 1;
const CO = Object.freeze({ a: 1 });
type F = () => number;
type F1 = F;
type F2 = F1;
type FA = (x: number) => number;
type PF = (v: unknown) => v is () => number;
type FQ = (a: ")" | "(") => number;
type R = number;
type RF = R | F;
type FN = F | null;
type O = { x: number };
`;
const TS_TOP =
  'let LF: F = () => 1; const CF: F = () => 1; const CG: () => number = () => 1; const CH = () => 1; const CN: number = 1; const CU: unknown = () => 1; const CO = Object.freeze({ a: 1 }); type F = () => number; type F1 = F; type F2 = F1; type FA = (x: number) => number; ' +
  'type PF = (v: unknown) => v is () => number; type FQ = (a: ")" | "(") => number; type R = number; type RF = R | F; type FN = F | null; type O = { x: number };';
const P = 'g: () => number, h: () => number, f: F, f1: F1, f2: F2, fa: FA, pf: PF, fq: FQ, rf: RF, fn0: FN, o: O, d: boolean, n: number, m: number | null, z: 0, b: bigint, w: unknown, opt?: F';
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

/** 断りの文面。 */
const MIXED = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const MIXED_COND = '[M6] 関数にならない値が混ざる条件の式の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)';
const FALSY = '[M6] 左辺が必ず偽の `&&` の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)';
const TYPED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`;

/** 関数の型の別名と宣言した名前・直下の const が、関数にならない項と一緒に結果の和に入る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript はどれも「呼べない」と言う。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  '条件の枝が、関数の型の別名の引数と数': ['return (d ? 1 : f)();', '?', MIXED_COND],
  '条件の枝が、関数の型の別名の引数と数 (逆の枝)': ['return (d ? f : 1)();', '?', MIXED_COND],
  '条件が必ず真でも、選ばれない枝が数': ['return (true ? f : 1)();', '?', MIXED_COND],
  '条件が必ず偽でも、選ばれない枝が数': ['return (false ? 1 : f)();', '?', MIXED_COND],
  '片方の枝が配列の字面': ['return (d ? [1] : f)();', '?', MIXED_COND],
  '別名の別名': ['return (d ? f1 : 1)();', '?', MIXED_COND],
  '別名の別名の別名': ['return (d ? f2 : 1)();', '?', MIXED_COND],
  '引数を取る関数の型の別名': ['return (d ? fa : 1)(1);', '?', MIXED_COND],
  '型の述語の関数の型の別名': ['return (d ? pf : 1)(1);', '?', MIXED_COND],
  '引数の型の文字列の字面に括弧が在る関数の型の別名': ['return (d ? fq : 1)(")");', '?', MIXED_COND],
  '|| の左辺が数の型で、右辺が別名の関数': ['return (n || f)();', '||', MIXED('||')],
  '?? の左辺が数か null の型で、右辺が別名の関数': ['return (m ?? f)();', '??', MIXED('??')],
  '&& の左辺が bigint の型で、右辺が別名の関数': ['return (b && f)();', '&&', MIXED('&&')],
  '&& の左辺が数の型で、右辺が別名の関数': ['return (n && f)();', '&&', MIXED('&&')],
  '|| の左辺が、名前に付けた !': ['return (!n || f)();', '||', MIXED('||')],
  '|| の左辺が、片方の枝が数の条件の式': ['return ((d ? 1 : f) || h)();', '|| h', MIXED('||')],
  '&& の右辺が、片方の枝が数の条件の式 (左辺の別名の関数は必ず真)': ['return (f && (d ? 1 : h))();', '&&', MIXED('&&')],
  '|| の右辺が数 (左辺が 0 か別名の関数で、偽になり得る)': ['return ((d ? 0 : f) || 1)();', '|| 1', MIXED('||')],
  '&& の左辺が、必ず偽の項と別名の関数の || (関数が真なので右辺が和に入る)': ['return ((z || f) && (d ? 1 : h))();', '&&', MIXED('&&')],
  '|| の左辺が数の名前と別名の関数の && (0 が偽で残り、右辺が和に入る)': ['return ((n && f) || (d ? 1 : h))();', '|| (d', MIXED('||')],
  '関数の型の別名と宣言した直下の let': ['return (d ? LF : 1)();', '?', MIXED_COND],
  '関数の型の別名と宣言した直下の const': ['return (d ? CF : 1)();', '?', MIXED_COND],
  '関数の型を直に書いた直下の const': ['return (d ? CG : 1)();', '?', MIXED_COND],
  '型を書かずに矢印を置いた直下の const': ['return (d ? CH : 1)();', '?', MIXED_COND],
  '|| の左辺が数の型で、右辺が直下の const': ['return (n || CF)();', '||', MIXED('||')],
  '&& の右辺が、片方の枝が数の条件の式 (左辺の直下の const は必ず真)': ['return (CG && (d ? 1 : h))();', '&&', MIXED('&&')],
  '関数の型の別名と宣言した局所の const': ['const c: F = () => 1; return (d ? c : 1)();', '?', MIXED_COND],
  '関数の型の別名と宣言した局所の let': ['let l: F = () => 1; return (d ? l : 1)();', '?', MIXED_COND],
  '別名の別名と宣言した局所の const': ['const c: F2 = () => 1; return (n || c)();', '||', MIXED('||')],
  'arrow の引数で、関数の型の別名と宣言した名前': ['const k = (x: F) => (d ? x : 1)(); return k;', '?', MIXED_COND],
  '条件に現れた別名の関数 (関数の項は、絞っても関数にならない項を消さない)': ['if (f === g) { return (d ? f : 1)(); } return 0;', '?', MIXED_COND],
  // 関数に付けた ! は必ず偽 (0.81) —— && の左辺に置けば、結果は必ず左辺 (false)。
  '&& の左辺が、別名の関数に付けた ! (必ず偽)': ['return (!f && h)();', '&&', FALSY],
  '&& の左辺が、直に書いた関数の型の引数に付けた ! (必ず偽)': ['return (!g && h)();', '&&', FALSY],
  '&& の左辺が、矢印に付けた ! (必ず偽)': ['return (!(() => 1) && h)();', '&&', FALSY],
  '型の分からない名前と数の || に付けた ! (値は必ず偽 —— 真偽の決まった ! は、関数にならない項として数える) を枝に': ['return (d ? !(w || 1) : g)();', '?', MIXED_COND],
  '数と宣言した名前に付けた ! (真にも偽にもなる boolean) を枝に': ['return (d ? !n : g)();', '?', MIXED_COND],
  'typeof の結果 (必ず真の文字列 —— 相手の型が分からなくても、関数にならない項として数える) を枝に': ['return (d ? typeof w : g)();', '?', MIXED_COND],
  '|| の左辺が、関数に 2 度付けた ! (必ず真の true が残る)': ['return (!!g || 1)();', '||', "[M6] どちらの辺も関数にならない `||` の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)"],
};

/** 対照 —— 結果の和に関数にならない項が入らない形。TypeScript も呼ぶ形を断らない。 */
const ACCEPTED: Readonly<Record<string, string>> = {
  '別名の関数を直に呼ぶ': 'return f();',
  '引数を取る別名の関数を直に呼ぶ': 'return fa(1);',
  '条件の両枝が関数 (別名と直に書いた型)': 'return (d ? f : g)();',
  '条件の両枝が別名の関数': 'return (d ? f : f1)();',
  '|| の左辺が別名の関数 (必ず真 —— 右辺は和に入らない)': 'return (f || 1)();',
  '?? の左辺が別名の関数 (null にならない —— 右辺は和に入らない)': 'return (f ?? 1)();',
  '|| の左辺が 0 の型 (必ず偽で、除かれる)': 'return (z || f)();',
  '|| の左辺がどちらの枝も関数の条件の式 (偽にならない)': 'return ((d ? f : h) || (d ? 1 : g))();',
  '?? の左辺が、別名の関数どうしの && (null にならない)': 'return ((f && h) ?? (d ? 1 : g))();',
  '|| の左辺が直下の const (必ず真)': 'return (CF || 1)();',
  '|| の左辺が、型を書かずに矢印を置いた直下の const (必ず真)': 'return (CH || 1)();',
  '|| の左辺が直下の let (必ず真)': 'return (LF || 1)();',
  '|| の左辺が、別名の別名と宣言した局所の const (必ず真)': 'const c: F1 = () => 1; return (c || 1)();',
  'arrow の引数で、|| の左辺が別名の関数': 'const k = (x: F) => (x || 1)(); return k;',
  '条件の両枝が直下の const と別名の関数': 'return (d ? CG : f)();',
  // 関数に付けた ! は必ず偽 (0.81) —— || の左辺に置けば、結果は必ず右辺。0.67〜0.80 は、この 8 形を「関数にならない値が混ざる」と断っていた (直に書いた関数の型でも)。
  '|| の左辺が、直に書いた関数の型の引数に付けた !': 'return (!g || h)();',
  '|| の左辺が、別名の関数に付けた !': 'return (!f || h)();',
  '|| の左辺が、直下の const に付けた !': 'return (!CG || h)();',
  '|| の左辺が、矢印に付けた !': 'return (!(() => 1) || h)();',
  '&& の左辺が、関数に 2 度付けた ! (必ず真)': 'return (!!g && h)();',
  '|| の左辺が、両枝が関数の条件の式に付けた !': 'return (!(d ? g : h) || f)();',
  '|| の左辺が、左辺が関数の || に付けた !': 'return (!(g || 1) || h)();',
  '|| の左辺が、関数に付けた ! と null を枝に持つ条件の式 (どちらの枝も偽)': 'return ((d ? !g : null) || h)();',
  '|| の左辺が、関数と必ず真の数を枝に持つ条件の式に付けた !': 'return (!(d ? 1 : g) || h)();',
  // 型の分からない相手に付けた ! (0.81) —— TypeScript が true / false / boolean のどれと型付けするかは綴りから決まらないので、型の分からない項に数える。
  '|| の左辺が、物の型の名前に付けた ! (TypeScript は false と型付けする)': 'return (!o || g)();',
  '&& の左辺が、物の型の名前に 2 度付けた ! (TypeScript は true と型付けする)': 'return (!!o && g)();',
  '|| の左辺が、条件で真に絞られた boolean に付けた !': 'if (d) { return (!d || g)(); } return 0;',
  '&& の左辺が、条件で 0 に絞られた数に付けた ! (TypeScript は true と型付けする)': 'if (n === 0) { return (!n && g)(); } return 0;',
};

/** 測って残した形 —— 検査器は分からない側へ倒して受け取り、TypeScript は「呼べない」と言う。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '関数の型の別名と数の別名の和 (R | F)': 'return (d ? rf : 1)();',
  '関数の型の別名と null の和 (F | null) を枝に': 'return (d ? fn0 : 1)();',
  '関数の型の別名と null の和を || の左辺に': 'return (fn0 || 1)();',
  '関数の型の別名と null の和を ?? の左辺に': 'return (fn0 ?? 1)();',
  '省ける引数 (undefined を含む) を枝に': 'return (d ? opt : 1)();',
  '省ける引数を || の左辺に': 'return (opt || 1)();',
  '物の型の別名を枝に': 'return (d ? o : 1)();',
  'arrow の省ける引数': 'const k = (x?: F) => (d ? x : 1)(); return k;',
  '別名の関数を写した const を枝に': 'const q = f; return (d ? q : 1)();',
  '型を書かずに、矢印でない物を置いた直下の const (関数の項として数えない)': 'return (d ? CO : 1)();',
  // 相手が数の名前を辺に持つ形は、TypeScript が `number | 関数` と型付けして `!` を boolean と読む —— 検査器は「偽になり得る項が無い」と読んで受け取る。
  '|| の左辺が、数の名前と関数の || に付けた !': 'return (!(n || g) || h)();',
};

/** 差分の母集団 —— 名前 × 文・式の形 × 呼ぶ形、局所の宣言 (型 × const / let)、arrow の引数。unknown と書いた名前は入れない (TypeScript は「unknown 型」と別の番号で断る)。 */
const NAMES: readonly string[] = ['f', 'f1', 'f2', 'fa', 'pf', 'fq', 'rf', 'fn0', 'o', 'opt', 'g', 'n', 'm', 'z', 'LF', 'CF', 'CG', 'CH', 'CN'];
const CALLS: readonly string[] = [
  'X()', '(d ? X : 1)()', '(d ? 1 : X)()', '(d ? X : g)()', '(X || 1)()', '(X || g)()', '(n || X)()', '(z || X)()', '(X ?? 1)()', '(m ?? X)()', '(X && g)()', '(X && 1)()', '(n && X)()', '(b && X)()',
  '(X && (d ? 1 : h))()', '((d ? 0 : X) || 1)()', '((d ? X : h) || (d ? 1 : g))()', '(!X || g)()', '(X ? 1 : g)()',
  '(!X && g)()', '(!!X && g)()', '(!!X || 1)()', '((d ? !X : null) || g)()', '(!(d ? X : h) || g)()', '(!(X || 1) || g)()', '(!(n || X) || g)()', '(!(n || X) && g)()', '(!(X && h) || g)()', '(!(X ?? 1) || g)()',
];
const WRAPS: readonly string[] = ['return CALL;', 'if (d) { return CALL; } return 0;', 'const k = () => CALL; return k;', 'if (X === g) { return CALL; } return 0;', 'if (X) { return CALL; } return 0;', 'return d && CALL;', 'if (X === 0) { return CALL; } return 0;'];
const LOCAL_TYPES: readonly string[] = ['F', 'F1', 'F2', 'FA', 'PF', '() => number', 'RF', 'FN'];
const ARROW_TYPES: readonly string[] = ['F', 'F1', 'FA', 'RF', 'FN', 'O', 'R'];

describe('Mamori 0.81: 関数の型の別名と宣言した名前も、関数の項として数える (MG-121)', () => {
  it('★ 関数の型の別名と宣言した名前・直下の const が、関数にならない項と一緒に結果の和に入る形は、場所と全文つきで断る (TypeScript もどれも「呼べない」と言う · 0.80 までは受け取っていた)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
    expect(Object.keys(REFUSED).length).toBeGreaterThanOrEqual(38);
  });

  it('★ 結果の和に関数にならない項が入らない形は、受け取る (別名の関数は必ず真・null にならない・関数に付けた ! は必ず偽 —— TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, body] of Object.entries(ACCEPTED)) expect(compile(fn(body)), name).toEqual([]);
    expect([...tsUncallable(Object.values(ACCEPTED))]).toEqual([]);
    expect(Object.keys(ACCEPTED).length).toBeGreaterThanOrEqual(28);
  });

  it('★ 和・省ける引数・物の型・写した const・unknown と書いた const は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
    // 型を unknown と書いた直下の const は、矢印を置いても関数の項として数えない (TypeScript は「unknown 型」と別の番号で断る)。
    expect(compile(fn('return (d ? CU : 1)();'))).toEqual([]);
    // 対照: 型を書かなければ、同じ矢印を関数の項として数える。
    const untyped = fn('return (d ? CH : 1)();');
    expect(compile(untyped)).toEqual([at(untyped, '?', MIXED_COND)]);
  });

  it('★ 自分へ戻る別名は、辿り切って「分からない」と答える (止まらない)。別名が関数の型へ届くなら数える', () => {
    for (const cycle of ['type A1 = B1;\ntype B1 = A1;\n', 'type A1 = A1;\n']) {
      expect(compile(`${cycle}export fn t0(f: A1, d: boolean) -> unknown {\n  return (d ? f : 1)();\n}\n`), cycle).toEqual([]);
    }
    // 対照: 同じ長さの連なりが関数の型へ届くなら断る (辿ること自体は効いている)。
    const reached = 'type A1 = B1;\ntype B1 = () => number;\nexport fn t0(f: A1, d: boolean) -> unknown {\n  return (d ? f : 1)();\n}\n';
    expect(compile(reached)).toEqual([at(reached, '?', MIXED_COND)]);
  });

  it('★ 引くのはこのモジュールの別名だけ —— 別の module から引いた別名は、関数の項として数えない', () => {
    const other = { path: 'src/x/m1.mamori', source: 'export type FX = () => number;\nexport type F = () => number;\n' };
    const imported = 'use type { FX } from "./m1";\nexport fn t0(f: FX, d: boolean) -> unknown {\n  return (d ? f : 1)();\n}\n';
    expect(diagnose([other, { path: FILE, source: imported }])).toEqual([]);
    // 別の module が同じ名前で関数の型の別名を持っていても、このモジュールの別名 (数) の右辺で読む —— 関数の項ではなく、数と宣言した名前。
    const local = 'type F = number;\nexport fn t0(f: F, g: () => number) -> unknown {\n  return (f || g)();\n}\n';
    expect(diagnose([other, { path: FILE, source: local }])).toEqual([at(local, '||', MIXED('||'))]);
    // 対照: このモジュールの別名が関数の型なら数える。
    const refused = 'type FX = () => number;\nexport fn t0(f: FX, d: boolean) -> unknown {\n  return (d ? f : 1)();\n}\n';
    expect(diagnose([other, { path: FILE, source: refused }])).toEqual([at(refused, '?', MIXED_COND)]);
  });

  it('★ クラスの constructor の引数に書いた関数の型の別名も、関数の項として数える', () => {
    const ctor = (body: string): string => `type F = () => number;\nclass E extends Error {\n  constructor(f: F, c: boolean) {\n    super(${body}.toString());\n  }\n}\nexport fn go(f: F) -> unknown {\n  return new E(f, true);\n}\n`;
    const mixed = ctor('(c ? f : 1)()');
    expect(compile(mixed)).toEqual([at(mixed, '?', MIXED_COND)]);
    // 対照: 左辺が別名の関数の || は、右辺が和に入らない。
    expect(compile(ctor('(f || 1)()'))).toEqual([]);
  });

  it('★ 省ける引数は、関数の型の別名でも関数の項として数えない (undefined を含む) —— fn・arrow・constructor のどれも', () => {
    expect(compile(`type F = () => number;\nexport fn t0(d: boolean, f?: F) -> unknown {\n  return (d ? f : 1)();\n}\n`)).toEqual([]);
    expect(compile(`type F = () => number;\nexport fn t0(d: boolean) -> unknown {\n  const k = (f?: F) => (d ? f : 1)();\n  return k;\n}\n`)).toEqual([]);
    expect(compile(`type F = () => number;\nclass E extends Error {\n  constructor(c: boolean, f?: F) {\n    super(String((c ? f : 1)()));\n  }\n}\nexport fn go(c: boolean) -> unknown {\n  return new E(c);\n}\n`)).toEqual([]);
    // 対照: 省けない引数なら数える。
    const required = `type F = () => number;\nexport fn t0(d: boolean, f: F) -> unknown {\n  return (d ? f : 1)();\n}\n`;
    expect(compile(required)).toEqual([at(required, '?', MIXED_COND)]);
  });

  it('★ fn の型引数が別名と同じ名前なら、その fn の中では関数の項として数えない (型引数は関数とは限らない) —— 断る形は TypeScript も「呼べない」と言う (差分)', () => {
    const calls = CALLS.map((call) => call.replaceAll('X', 'f'));
    const params = 'g: () => number, h: () => number, d: boolean, n: number, m: number | null, z: 0, b: bigint';
    const generic = (tp: string, type: string, call: string): string => `${TOP}export fn s0<${tp}>(f: ${type}, ${params}) -> unknown {\n  return ${call};\n}\n`;
    const tsRefused = (tp: string, type: string): Set<string> => {
      const lines = tsUncallableLines(TS_TOP, calls.map((call, i) => `function s${i}<${tp}>(f: ${type}, ${params}): unknown { return ${call}; }`));
      return new Set(calls.filter((_, i) => lines.has(i)));
    };
    const refusedBy = (tp: string, type: string): string[] => calls.filter((call) => compile(generic(tp, type, call)).some((x) => x.includes('呼べません')));
    // 型引数 F が、関数の型の別名 F を隠す —— 関数の項として数えない (分からない側)。
    const hidden = refusedBy('F', 'F');
    expect(hidden.filter((call) => !tsRefused('F', 'F').has(call))).toEqual([]);
    expect(hidden).not.toContain('(d ? f : 1)()');
    expect(hidden).not.toContain('(!f && g)()');
    // 対照 1: 型引数が別の名前なら、別名の右辺で読んで関数の項として数える。
    const shown = refusedBy('Q', 'F');
    expect(shown.filter((call) => !tsRefused('Q', 'F').has(call))).toEqual([]);
    expect(shown).toContain('(d ? f : 1)()');
    expect(shown).toContain('(!f && g)()');
    // 対照 2: 型引数と同じ名前の別名を右辺に持つ別名 (`F1 = F`) は、関数の項として数える —— 隠すのは宣言した型に直に書いた名前だけ。
    const through = refusedBy('F', 'F1');
    expect(through.filter((call) => !tsRefused('F', 'F1').has(call))).toEqual([]);
    expect(through).toEqual(shown);
    // 対照 3: 隠すのはその fn の中だけ —— 後ろの fn では、また別名の右辺で読む。
    const after = `type F = () => number;\nexport fn s0<F>(f: F, d: boolean) -> unknown {\n  return (d ? f : 1)();\n}\nexport fn s1(f: F, d: boolean) -> unknown {\n  return (d ? 1 : f)();\n}\n`;
    expect(compile(after)).toEqual([at(after, '?', MIXED_COND)]);
    // 走査が空虚でない: TypeScript が通す形 (`(f && g)()` —— 制約の無い型引数は `&&` の左辺では右辺の型だけを残す) が、型引数の側に在る。
    expect(calls.filter((call) => !tsRefused('F', 'F').has(call))).toContain('(f && g)()');
    expect(shown.length).toBeGreaterThanOrEqual(10);
  });

  it('★ 型引数が隠すのは、宣言した型に直に書いた名前だけ —— 別名の右辺を辿る先では隠さない (0.80 は辿る先でも隠して受け取っていた)', () => {
    const top = 'type R = number;\ntype R1 = R;\ntype RN = R | null;\n';
    // R1 の右辺の R は別名の R (number) —— 型引数 R が在る fn の中でも、TypeScript は n() を断る (実測)。
    const called = `${top}export fn s0<R>(n: R1, g: () => number) -> unknown {\n  return n();\n}\n`;
    expect(compile(called)).toEqual([at(called, 'n()', TYPED('n', 'number'))]);
    const mixed = `${top}export fn s0<R>(n: R1, g: () => number) -> unknown {\n  return (n || g)();\n}\n`;
    expect(compile(mixed)).toEqual([at(mixed, '||', MIXED('||'))]);
    const union = `${top}export fn s0<R>(n: RN, g: () => number) -> unknown {\n  return (n ?? g)();\n}\n`;
    expect(compile(union)).toEqual([at(union, '??', MIXED('??'))]);
    const lines = tsUncallableLines('type R = number; type R1 = R; type RN = R | null;', [
      'function s0<R>(n: R1, g: () => number): unknown { return n(); }',
      'function s1<R>(n: R1, g: () => number): unknown { return (n || g)(); }',
      'function s2<R>(n: RN, g: () => number): unknown { return (n ?? g)(); }',
      'function s3<R>(n: R, g: () => number): unknown { return (n && g)(); }',
      'function s4<R>(n: R | null, g: () => number): unknown { return (n && g)(); }',
    ]);
    // TypeScript が通すのは s3 だけ (s4 は、和の null が `&&` の左辺の偽の部分として残る)。
    expect([...lines].sort()).toEqual([0, 1, 2, 4]);
    // 対照: 宣言した型に直に書いた型引数の名前は、今までどおり置き換えない (TypeScript は `(n && g)()` を通す)。和の項に書いた形も置き換えない (分からない側)。
    expect(compile(`${top}export fn s0<R>(n: R, g: () => number) -> unknown {\n  return (n && g)();\n}\n`)).toEqual([]);
    expect(compile(`${top}export fn s0<R>(n: R | null, g: () => number) -> unknown {\n  return (n && g)();\n}\n`)).toEqual([]);
  });

  it('★ 直に書いた関数の型の読み方は変わらない (0.67 の形) —— 引数・局所の let・直下の let・arrow の引数', () => {
    const cases: readonly string[] = [
      'export fn t0(g: () => number, c: boolean) -> unknown {\n  return (c ? 1 : g)();\n}\n',
      'export fn t0(c: boolean) -> unknown {\n  let f: () => number = () => 1;\n  return (c ? f : 1)();\n}\n',
      'let G: (x: string) => number = (x: string) => x.length;\nexport fn t0(c: boolean) -> unknown {\n  return (c ? G : 1)();\n}\n',
      'export fn t0(c: boolean) -> unknown {\n  return ((f: () => number) => (c ? f : 1)())(() => 2);\n}\n',
    ];
    for (const src of cases) expect(compile(src), src).toEqual([at(src, '?', MIXED_COND)]);
  });

  it('★ 差分: 名前 × 文・式の形 × 呼ぶ形の母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const named = NAMES.flatMap((x) => WRAPS.flatMap((w) => CALLS.map((call) => w.replaceAll('CALL', call).replaceAll('X', x))));
    const local = LOCAL_TYPES.flatMap((type) => ['const', 'let'].flatMap((kind) => CALLS.map((call) => `${kind} c: ${type} = g; return ${call.replaceAll('X', 'c')};`)));
    const arrows = ARROW_TYPES.flatMap((type) => CALLS.map((call) => `const k = (x: ${type}) => ${call.replaceAll('X', 'x')}; return k;`));
    const bodies = [...new Set([...named, ...local, ...arrows])];
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).some((x) => x.includes('呼べません')));
    const refusedByTs = tsUncallable(bodies);
    expect(bodies.length).toBeGreaterThanOrEqual(4400);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形も十分に在る。
    // 実測 (2026-12-05): 母集団 4,512 形 —— TypeScript が通す 1,483 形のうち、検査器が誤って断っていたのは 599 → 0 形 (0.80 → 0.81 · どれも `!` を使う形)。
    // TypeScript が断る 3,029 形のうち、検査器も断るのは 1,613 → 1,809 形 (新しく断る 664 形・断らなくなった 468 形 —— 後者は、型の分からない相手に付けた `!` を
    // 「真にも偽にもなる boolean」と決めつけて断っていた形で、生成物を tsc が断る)。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(1750);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(1400);
  });
});
