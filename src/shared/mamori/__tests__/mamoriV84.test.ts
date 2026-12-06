import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.84 —— 型を書かずに名前を写した const も、写した元の関数の読みを運ぶ** (2026-12-06 · MG-124 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.83 までの検査器は、`const q = f;` の q を「型の分からない名前」と読み、f が関数の型でも混ざる和でも、q を置いた形を受け取っていた。
 * TypeScript は q に f の型を付けるので、f と同じ形を断る (実測 2026-12-06):
 *
 *   fn t(d: boolean, f: () => number, fn0: F | null) {
 *     const q = f;
 *     (d ? q : 1)();   // TypeScript は断る (2349)。0.83 までの検査器は受け取っていた
 *     const r = fn0;
 *     r();             // TypeScript は断る (2721)。0.83 までの検査器は受け取っていた
 *   }
 *
 * 0.84 は、型を書かずに名前を写した const (局所とモジュール直下) に、写した元の「関数の型」(`declaredCallable`) と
 * 「関数と関数にならない値が混ざる和」(`declaredMixed` —— 引数だけが持つ) を運ぶ (`copiedFunctionRead`)。写した時点で元の名前を条件・代入・型の述語が
 * 絞り込み得るなら運ばない。let は入れ直せるので運ばない。混ざる和を写した const を直に呼ぶ断りは、宣言した名前ではなく「写した const」と名乗る。
 * 先に tsc で 144 形を測った: TypeScript が断る 91 形のうち、0.83 が断っていたのは 44 形。0.84 は 91 形とも断り、TypeScript が通す 53 形は前も後も受け取る。
 * あわせて、省ける引数の型に `void` が在るときは `| undefined` を足さない (void は undefined を含む —— `n?: void` の断りが `void | undefined` と名乗らない)。
 */

const FILE = 'src/x/m0.mamori';
function compile(source: string): string[] {
  const r = compileProject([{ path: FILE, source }]);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}

const TOP = 'type F = () => number;\ntype R = number;\nfn h() -> number { return 1; }\nconst CH = () => 1;\nconst CF: F = () => 1;\n';
const TS_TOP = 'type F = () => number; type R = number; function h(): number { return 1; } const CH = () => 1; const CF: F = () => 1;';
/** 引数 n を `param` と宣言し、本体を `body` にした Mamori の module (g は関数・d は真偽・m は数)。 */
const fn = (param: string, body: string): string => `${TOP}export fn t0(g: () => number, d: boolean, m: number, ${param}) -> unknown {\n  ${body}\n}\n`;
// 1 つの関数を 1 行に置く (行の番号で組を引くので、本体の改行は空白へ)。
const tsFn = (param: string, body: string, name: string): string => `function ${name}(g: () => number, d: boolean, m: number, ${param}): unknown { ${body.replace(/\n\s*/g, ' ')} }`;

function at(source: string, token: string, message: string): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${FILE}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

const TS_UNCALLABLE: readonly number[] = [2349, 2721, 2722, 2723];
/** [引数, 本体] の組のうち、TypeScript (厳格モード・本物の lib) が「呼べない」と言う組の添字。 */
function tsUncallable(cases: readonly (readonly [string, string])[]): Set<number> {
  const file = '/virtual/all.ts';
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const sf = ts.createSourceFile(file, `${TS_TOP}\n${cases.map(([p, b], i) => tsFn(p, b, `t${i}`)).join('\n')}\n`, ts.ScriptTarget.ES2022, true);
  host.getSourceFile = (f, v) => (f === file ? sf : real(f, v));
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => f === file || realExists(f);
  const program = ts.createProgram([file], options, host);
  expect(program.getSyntacticDiagnostics(sf).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))).toEqual([]);
  return new Set(program.getSemanticDiagnostics(sf).filter((d) => TS_UNCALLABLE.includes(d.code)).map((d) => sf.getLineAndCharacterOfPosition(d.start ?? 0).line - 1));
}

const MIXED = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const MIXED_COND = '[M6] 関数にならない値が混ざる条件の式の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)';
const COPIED = (name: string, type: string, from: string): string => `[M6] ${name} は呼べません —— 型が \`${type}\` の ${from} を写した const で、関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const DECLARED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`;

/** 0.83 までが受け取り、TypeScript が断っていた形 —— [引数, 本体, 断りの場所の綴り, 断り]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '関数の型の引数を写した const を、数と条件の枝に並べる (2349)': ['n: F', 'const q = n;\n  return (d ? q : 1)();', '?', MIXED_COND],
  '関数の型を直に書いた引数を写した const (逆の枝)': ['n: () => number', 'const q = n;\n  return (d ? 1 : q)();', '?', MIXED_COND],
  '関数の型の引数を写した const を、数の || の右辺に': ['n: F', 'const q = n;\n  return (m || q)();', '||', MIXED('||')],
  'このモジュールの fn を写した const': ['n: F', 'const q = h;\n  return (d ? q : 1)();', '?', MIXED_COND],
  '矢印を置いた直下の const を写した const': ['n: F', 'const q = CH;\n  return (m || q)();', '||', MIXED('||')],
  '関数の型と宣言した直下の const を写した const': ['n: F', 'const q = CF;\n  return (d ? 1 : q)();', '?', MIXED_COND],
  '写した const をさらに写した const': ['n: F', 'const p = n;\n  const q = p;\n  return (d ? q : 1)();', '?', MIXED_COND],
  '混ざる和の引数を写した const を || の左辺に (null が 1 へ落ちる · 2349)': ['n: F | null', 'const q = n;\n  return (q || 1)();', '||', MIXED('||')],
  '混ざる和の引数を写した const を && の左辺に (関数が g を選ぶ前に null が残る · 2721)': ['n: F | null', 'const q = n;\n  return (q && g)();', '&&', MIXED('&&')],
  '数と関数の和の引数を写した const を ?? の左辺に (2349)': ['n: number | F', 'const q = n;\n  return (q ?? g)();', '??', MIXED('??')],
  '省ける関数の引数を写した const を条件の枝に (2722)': ['n?: F', 'const q = n;\n  return (d ? q : g)();', '?', MIXED_COND],
};
/** 混ざる和を写した const を直に呼ぶ形 —— 断りは「写した const」と名乗る。[引数, 本体, 呼ぶ名前, 型の綴り, 写した元]。 */
const CALLED: Readonly<Record<string, readonly [string, string, string, string, string]>> = {
  'null が混ざる和を写した const を呼ぶ (2721)': ['n: F | null', 'const q = n;\n  return q();', 'q', 'F | null', 'n'],
  '数が混ざる和を写した const を呼ぶ (2349)': ['n: number | F', 'const q = n;\n  return q();', 'q', 'number | F', 'n'],
  '省ける関数を写した const を呼ぶ (2722)': ['n?: F', 'const q = n;\n  return q();', 'q', 'F | undefined', 'n'],
  // 写した const をさらに写しても、名乗る元は最初の引数。
  '写した const をさらに写して呼ぶ': ['n: F | null', 'const p = n;\n  const q = p;\n  return q();', 'q', 'F | null', 'n'],
};
/** 受け取る形 —— TypeScript も通す。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '関数の型の引数を写した const を呼ぶ': ['n: F', 'const q = n;\n  return q();'],
  '関数の型の引数を写した const を、関数と条件の枝に並べる': ['n: F', 'const q = n;\n  return (d ? q : g)();'],
  '関数の型を写した const を || の左辺に (必ず真なので q が選ばれる)': ['n: F', 'const q = n;\n  return (q || 1)();'],
  '混ざる和を写した const を || の左辺に、関数を右辺に': ['n: F | null', 'const q = n;\n  return (q || g)();'],
  '混ざる和を写した const を ?? の左辺に、関数を右辺に': ['n: F | null', 'const q = n;\n  return (q ?? g)();'],
  '条件で絞った後に写した const (q は F)': ['n: F | null', 'if (n) {\n    const q = n;\n    return q();\n  }\n  return 0;'],
  '写した const を条件で絞る': ['n: F | null', 'const q = n;\n  if (q) {\n    return q();\n  }\n  return 0;'],
  '型を書いた const は宣言した型で読む (0.70 と同じ)': ['n: F | null', 'if (n === null) {\n    return 0;\n  }\n  const q: F = n;\n  return q();'],
};

describe('Mamori 0.84: 型を書かずに名前を写した const も、写した元の関数の読みを運ぶ (MG-124)', () => {
  it('★ 0.83 までが受け取り TypeScript が断っていた形を、場所と全文つきで断る', () => {
    const entries = Object.entries(REFUSED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body, token, message]], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(param, body);
      expect(compile(src), label).toEqual([at(src, token, message)]);
    });
  });

  it('★ 混ざる和を写した const を直に呼ぶ形は、写した const であることを名乗って断る', () => {
    const entries = Object.entries(CALLED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body, name, type, from]], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(param, body);
      expect(compile(src), label).toEqual([at(src, `${name}()`, COPIED(name, type, from))]);
    });
  });

  it('★ TypeScript が通す形は受け取る', () => {
    const entries = Object.entries(ACCEPTED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body]], i) => {
      expect(ts.has(i), `TypeScript が断る: ${label}`).toBe(false);
      expect(compile(fn(param, body)), label).toEqual([]);
    });
  });

  it('★ let は入れ直せるので運ばない (受け取る側 —— 残した物)', () => {
    expect(compile(fn('n: F', 'let q = n;\n  return (d ? q : 1)();'))).toEqual([]);
  });

  it('★ unknown と書いた const・unknown の名前を写した const は運ばない (tsc に任せる —— TypeScript は「unknown 型」と別の番号で断る · MG-121 の節と同じ)', () => {
    // 型を書いた const は宣言した型で読む —— 写した元が混ざる和でも、関数の型でも。
    expect(compile(fn('n: F | null', 'const q: unknown = n;\n  return q();'))).toEqual([]);
    expect(compile(`${TOP}const Q: unknown = CF;\nexport fn t0(d: boolean) -> unknown {\n  return (d ? Q : 1)();\n}\n`)).toEqual([]);
    // 写した元が関数でも混ざる和でもなければ、何も運ばない。
    expect(compile(fn('n: unknown', 'const q = n;\n  return (d ? q : 1)();'))).toEqual([]);
  });

  it('★ 直下の const も写した元の関数の読みを運ぶ', () => {
    const src = `${TOP}const Q = CF;\nexport fn t0(d: boolean) -> unknown {\n  return (d ? Q : 1)();\n}\n`;
    expect(compile(src)).toEqual([at(src, '?', MIXED_COND)]);
  });

  it('★ 省ける void の引数を呼ぶ断りは `void | undefined` と名乗らない (void は undefined を含む)', () => {
    const src = fn('n?: void', 'return n();');
    expect(compile(src)).toEqual([at(src, 'n()', DECLARED('n', 'void'))]);
    const withNull = fn('n?: void | null', 'return n();');
    expect(compile(withNull)).toEqual([at(withNull, 'n()', DECLARED('n', 'void | null'))]);
    // void が無ければ今までどおり足す (0.83)。
    const plain = fn('n?: null', 'return n();');
    expect(compile(plain)).toEqual([at(plain, 'n()', DECLARED('n', 'null | undefined'))]);
  });

  it('★ 差分: 写した元 12 種 × 形 12 種で、検査器が断る形と TypeScript が断る形が一致する', () => {
    const sources: readonly (readonly [string, string])[] = [
      ['n: F', 'const q = n;'], ['n: () => number', 'const q = n;'], ['n: F | null', 'const q = n;'], ['n: number | F', 'const q = n;'], ['n: number', 'const q = n;'], ['n: true', 'const q = n;'],
      ['n?: F', 'const q = n;'], ['n: R', 'const q = n;'], ['n: F', 'const q = h;'], ['n: F', 'const q = CH;'], ['n: F', 'const p = n; const q = p;'], ['n: F', 'const q = CF;'],
    ];
    const forms = ['q()', '(d ? q : 1)()', '(d ? 1 : q)()', '(q || 1)()', '(0 || q)()', '(q ?? 1)()', '(q && 1)()', '(m || q)()', '(d ? q : g)()', '(q || g)()', '(q && g)()', '(q ?? g)()'];
    const cases = sources.flatMap(([p, init]) => forms.map((f) => [p, `${init} return ${f};`] as const));
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    // 実測 (2026-12-06): TypeScript が断る 91 形・通す 53 形。0.83 は断る 91 形のうち 44 形しか断っていなかった。
    expect(ts.size).toBe(91);
    expect([...mamori].sort((a, b) => a - b)).toEqual([...ts].sort((a, b) => a - b));
  });
});
