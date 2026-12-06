import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.83 —— 省ける引数の関数にならない型にも、undefined を足して読む** (2026-12-06 · MG-123 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.82 までの検査器は、省ける引数 (`n?: true`) の型を宣言した綴りのまま `true` と読み、`(n && g)()` を「左辺が必ず真なので g が選ばれる」と受け取っていた。
 * 省いたときの n は undefined なので、実行時は undefined を呼んで投げる (TypeScript は `true | undefined` と読んで 2722 で断る · 実測 2026-12-06):
 *
 *   fn t(g: () => number, n?: true) {
 *     return (n && g)();    // TypeScript は断る (2722)。0.82 までの検査器は受け取っていた
 *   }
 *
 * 0.83 は、引数 (fn・クラスの constructor・arrow) の宣言した型が関数にならない型の和で、引数が省けるなら、`| undefined` を足して読む
 * (`paramPrimitiveText` —— 項に undefined が既に在れば足さない)。直に呼ぶ形の断りが名乗る型の綴りも `true | undefined` になる。
 * 先に tsc で 120 形を測った: 0.82 は TypeScript が断る 110 形のうち 7 形を受け取っていた (`(n && g)()` 4 形・`((n ?? 1) || g)()` 3 形)。0.83 は 110 形とも断り、
 * TypeScript が通す 10 形 (`((n && g) ?? g)()` ほか) は前も後も受け取る。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function compile(source: string): string[] {
  const r = compileProject([{ path: FILE, source }] as Files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}

const TOP = 'type F = () => number;\ntype B = true;\ntype BU = true | undefined;\n';
const TS_TOP = 'type F = () => number; type B = true; type BU = true | undefined;';
/** 引数 n の型を `type` と宣言し、本体を `body` にした Mamori の module。 */
const fn = (type: string, body: string): string => `${TOP}export fn t0(g: () => number, d: boolean, n?: ${type}) -> unknown {\n  ${body}\n}\n`;
const tsFn = (type: string, body: string, name: string): string => `function ${name}(g: () => number, d: boolean, n?: ${type}): unknown { ${body} }`;

function at(source: string, token: string, message: string): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${FILE}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

/** 「呼べない」と TypeScript が言う番号 (2349 / 2721 / 2722 / 2723)。 */
const TS_UNCALLABLE: readonly number[] = [2349, 2721, 2722, 2723];
/** [型, 本体] の組のうち、TypeScript (厳格モード・本物の lib) が「呼べない」と言う組の添字。 */
function tsUncallable(cases: readonly (readonly [string, string])[]): Set<number> {
  const file = '/virtual/all.ts';
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const sf = ts.createSourceFile(file, `${TS_TOP}\n${cases.map(([t, b], i) => tsFn(t, b, `t${i}`)).join('\n')}\n`, ts.ScriptTarget.ES2022, true);
  host.getSourceFile = (f, v) => (f === file ? sf : real(f, v));
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => f === file || realExists(f);
  const program = ts.createProgram([file], options, host);
  expect(program.getSyntacticDiagnostics(sf).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))).toEqual([]);
  return new Set(program.getSemanticDiagnostics(sf).filter((d) => TS_UNCALLABLE.includes(d.code)).map((d) => sf.getLineAndCharacterOfPosition(d.start ?? 0).line - 1));
}

const MIXED = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const DECLARED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`;

/** 0.82 までが受け取り、TypeScript が断っていた形 —— [型, 本体, 断りの場所の綴り, 断り]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '省ける true を && の左辺に (省くと undefined が残る · 2722)': ['true', 'return (n && g)();', '&&', MIXED('&&')],
  '省ける 1 を && の左辺に': ['1', 'return (n && g)();', '&&', MIXED('&&')],
  '省ける空でない文字列の字面を && の左辺に': ['"a"', 'return (n && g)();', '&&', MIXED('&&')],
  '省ける必ず真の和を && の左辺に': ['true | 1', 'return (n && g)();', '&&', MIXED('&&')],
  '省ける false の ?? で 1 を連れてくる形を || の左辺に (省くと 1 が残る · 2349)': ['false', 'return ((n ?? 1) || g)();', '||', MIXED('||')],
  '省ける 0 の ?? で 1 を連れてくる形を || の左辺に': ['0', 'return ((n ?? 1) || g)();', '||', MIXED('||')],
  '省ける空の文字列の ?? で 1 を連れてくる形を || の左辺に': ['""', 'return ((n ?? 1) || g)();', '||', MIXED('||')],
  '別名の true を && の左辺に': ['B', 'return (n && g)();', '&&', MIXED('&&')],
  '省ける true を ?? の左辺に (true は null でないので残る)': ['true', 'return (n ?? g)();', '??', MIXED('??')],
};
/** 直に呼ぶ形 —— 断りが名乗る型の綴りは undefined を足した物 (0.82 までは宣言した綴りのまま)。 */
const CALLED: Readonly<Record<string, readonly [string, string]>> = {
  '省ける true を呼ぶ': ['true', 'true | undefined'],
  '省ける number を呼ぶ': ['number', 'number | undefined'],
  // 項に undefined が既に在れば足さない (`number | undefined | undefined` と名乗らない)。
  '項に undefined を書いた省ける引数を呼ぶ': ['number | undefined', 'number | undefined'],
  '省ける undefined を呼ぶ': ['undefined', 'undefined'],
  '省ける null と true の和を呼ぶ (2723)': ['null | true', 'null | true | undefined'],
  // 別名は右辺で読む (0.80)。
  '別名の true を呼ぶ': ['B', 'true | undefined'],
  '別名の true | undefined を呼ぶ': ['BU', 'true | undefined'],
};
/** 受け取る形 —— TypeScript も通す。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '省ける true の && を ?? で受ける (省くと undefined が g へ落ちる)': ['true', 'return ((n && g) ?? g)();'],
  '省ける false を || の左辺に (false も undefined も落ちる)': ['false', 'return (n || g)();'],
  '省ける 0 を || の左辺に': ['0', 'return (n || g)();'],
  '省ける null を ?? の左辺に': ['null', 'return (n ?? g)();'],
  '省ける undefined を ?? の左辺に': ['undefined', 'return (n ?? g)();'],
  '省ける void を ?? の左辺に': ['void', 'return (n ?? g)();'],
  '条件で絞った省ける true': ['true', 'if (n) {\n    return (n && g)();\n  }\n  return 0;'],
  'undefined を除いた後の省ける true': ['true', 'if (n === undefined) {\n    return 0;\n  }\n  return (n && g)();'],
};

describe('Mamori 0.83: 省ける引数の関数にならない型にも、undefined を足して読む (MG-123)', () => {
  it('★ 0.82 までが受け取り TypeScript が断っていた形を、場所と全文つきで断る', () => {
    const entries = Object.entries(REFUSED);
    const ts = tsUncallable(entries.map(([, [t, b]]) => [t, b] as const));
    entries.forEach(([label, [type, body, token, message]], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(type, body);
      expect(compile(src), label).toEqual([at(src, token, message)]);
    });
  });

  it('★ 直に呼ぶ形は、undefined を足した型の綴りを名乗って断る', () => {
    const entries = Object.entries(CALLED);
    const ts = tsUncallable(entries.map(([, [t]]) => [t, 'return n();'] as const));
    entries.forEach(([label, [type, named]], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(type, 'return n();');
      expect(compile(src), label).toEqual([at(src, 'n()', DECLARED('n', named))]);
    });
  });

  it('★ TypeScript が通す形は受け取る', () => {
    const entries = Object.entries(ACCEPTED);
    const ts = tsUncallable(entries.map(([, [t, b]]) => [t, b] as const));
    entries.forEach(([label, [type, body]], i) => {
      expect(ts.has(i), `TypeScript が断る: ${label}`).toBe(false);
      expect(compile(fn(type, body)), label).toEqual([]);
    });
  });

  it('★ 省けない引数は undefined を足さない (0.82 と同じ —— `(n && g)()` の n: true は g を選ぶ)', () => {
    const src = `${TOP}export fn t0(g: () => number, n: true) -> unknown {\n  return (n && g)();\n}\n`;
    expect(compile(src)).toEqual([]);
    const called = `${TOP}export fn t0(n: true) -> unknown {\n  return n();\n}\n`;
    expect(compile(called)).toEqual([at(called, 'n()', DECLARED('n', 'true'))]);
  });

  it('★ arrow とクラスの constructor の省ける引数も、undefined を足して読む', () => {
    const arrow = `export fn t0(g: () => number) -> unknown {\n  const k = (n?: true) => (n && g)();\n  return k;\n}\n`;
    expect(compile(arrow)).toEqual([at(arrow, '&&', MIXED('&&'))]);
    const ctor = `class E extends Error {\n  constructor(g: () => number, n?: true) {\n    super(String((n && g)()));\n  }\n}\nexport fn go(g: () => number) -> unknown {\n  return new E(g);\n}\n`;
    expect(compile(ctor)).toEqual([at(ctor, '&&', MIXED('&&'))]);
  });

  it('★ 差分: 省ける引数の型 12 種 × 形 10 種で、検査器が断る形と TypeScript が断る形が一致する', () => {
    const types = ['true', 'false', '1', '0', '"a"', '""', 'number', 'string', 'boolean', 'null', 'number | null', 'true | 1'];
    const forms = ['n()', '(n || g)()', '(n && g)()', '(n ?? g)()', '(d ? n : g)()', '(n || 1)()', '(g && n)()', '(1 && n)()', '((n && g) ?? g)()', '((n ?? 1) || g)()'];
    const cases = types.flatMap((t) => forms.map((f) => [t, `return ${f};`] as const));
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([t, b], i) => (compile(fn(t, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    // 実測 (2026-12-06): TypeScript が断る 110 形・通す 10 形。0.82 は断る 110 形のうち 103 形しか断っていなかった。
    expect(ts.size).toBe(110);
    expect([...mamori].sort((a, b) => a - b)).toEqual([...ts].sort((a, b) => a - b));
  });
});
