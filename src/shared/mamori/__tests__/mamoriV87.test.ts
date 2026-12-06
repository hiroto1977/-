import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.87 —— 名前の初期値で、関数の項と関数にならない項の一部だけが残る和も読む** (2026-12-06 · MG-127 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.86 は混ざる和と宣言した const / let を名前の初期値の型で絞ったが、関数の項と関数にならない項の一部だけが残る形は、その和の綴りを持たないので「分からない」と読んでいた。
 * TypeScript は残った項の和で読む (実測 2026-12-06):
 *
 *   fn t(g: () => number, d: boolean, m: number, p: F | null) {
 *     const x: F | null | number = p;
 *     x();               // TypeScript は断る (2721 —— x は F | null に絞られる)。0.86 は受け取っていた
 *     (x ?? g)();        // TypeScript は通す (null は ?? で落ち、F が残る —— 宣言した和なら number が残って断る)
 *   }
 *
 * 0.87 は残った項から混ざる和を組み直す (`mixedOf` —— `declaredMixedOf` と同じ 1 つ)。綴り `text` は宣言した型のまま (断りの文は「宣言した名前」と名乗る)。
 */

const FILE = 'src/x/m0.mamori';
function compile(source: string): string[] {
  const r = compileProject([{ path: FILE, source }]);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}

const TOP = 'type F = () => number;\ntype R = number;\nfn h() -> number { return 1; }\n';
const TS_TOP = 'type F = () => number; type R = number; function h(): number { return 1; }';
/** 引数 p を `param` と宣言し、本体を `body` にした Mamori の module (g は関数・d は真偽・m は数)。 */
const fn = (param: string, body: string, top = ''): string => `${TOP}${top}export fn t0(g: () => number, d: boolean, m: number, ${param}) -> unknown {\n  ${body}\n}\n`;
const tsFn = (param: string, body: string, name: string): string => `function ${name}(g: () => number, d: boolean, m: number, ${param}): unknown { ${body.replace(/\n\s*/g, ' ')} }`;

function at(source: string, token: string, message: string): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${FILE}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

const TS_UNCALLABLE: readonly number[] = [2349, 2721, 2722, 2723];
/** [引数, 本体] の組のうち、TypeScript (厳格モード・本物の lib) が「呼べない」と言う組の添字。`top` は直下に置く宣言 (1 行)。 */
function tsUncallable(cases: readonly (readonly [string, string])[], top = ''): Set<number> {
  const file = '/virtual/all.ts';
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const sf = ts.createSourceFile(file, `${TS_TOP} ${top}\n${cases.map(([p, b], i) => tsFn(p, b, `t${i}`)).join('\n')}\n`, ts.ScriptTarget.ES2022, true);
  host.getSourceFile = (f, v) => (f === file ? sf : real(f, v));
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => f === file || realExists(f);
  const program = ts.createProgram([file], options, host);
  expect(program.getSyntacticDiagnostics(sf).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))).toEqual([]);
  return new Set(program.getSemanticDiagnostics(sf).filter((d) => TS_UNCALLABLE.includes(d.code)).map((d) => sf.getLineAndCharacterOfPosition(d.start ?? 0).line - 1));
}

const MIXED = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const MIXED_COND = '[M6] 関数にならない値が混ざる条件の式の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)';
const DECLARED_MIXED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;



/** 0.86 までが受け取り、TypeScript が断っていた形 —— [引数, 本体, 断りの場所の綴り, 断り]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  'F | null へ絞った const を呼ぶ (2721)': ['p: F | null', 'const x: F | null | number = p;\n  return x();', 'x()', DECLARED_MIXED('x', 'F | null | number')],
  'F | null へ絞った let を呼ぶ (2721)': ['p: F | null', 'let x: F | null | number = p;\n  return x();', 'x()', DECLARED_MIXED('x', 'F | null | number')],
  'F | null へ絞った const を、数と条件の枝に並べる': ['p: F | null', 'const x: F | null | number = p;\n  return (d ? x : 1)();', '?', MIXED_COND],
  'F | null へ絞った const を || の左辺に、数を右辺に': ['p: F | null', 'const x: F | null | number = p;\n  return (x || 1)();', '||', MIXED('||')],
  'R | F へ絞った const を || の左辺に (string は落ち、number が残る)': ['p: R | F', 'const x: F | string | number = p;\n  return (x || g)();', '||', MIXED('||')],
  'F | 0 へ絞った const を、数の || の右辺に (0 は number も残す)': ['p: F | 0', 'const x: F | 0 | number | string = p;\n  return (m || x)();', '||', MIXED('||')],
};
/** 受け取る形 —— TypeScript も通す (残った項で読むので、宣言した和なら断ってしまう形を含む)。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  'F | null へ絞った const を ?? の左辺に、関数を右辺に (宣言した和なら number が残る)': ['p: F | null', 'const x: F | null | number = p;\n  return (x ?? g)();'],
  'F | null へ絞った let を ?? の左辺に、関数を右辺に': ['p: F | null', 'let x: F | null | number = p;\n  return (x ?? g)();'],
  'F | 0 へ絞った const を || の左辺に (宣言した和なら string が残る)': ['p: F | 0', 'const x: F | 0 | string = p;\n  return (x || g)();'],
  'F | null へ絞った const を、条件で絞って呼ぶ': ['p: F | null', 'const x: F | null | number = p;\n  if (x) {\n    return x();\n  }\n  return 0;'],
  'F | undefined へ絞った const を ?? の左辺に': ['p: F | undefined', 'const x: F | undefined | string = p;\n  return (x ?? g)();'],
};

describe('Mamori 0.87: 名前の初期値で、関数の項と関数にならない項の一部だけが残る和も読む (MG-127)', () => {
  it('★ 0.86 までが受け取り TypeScript が断っていた形を、場所と全文つきで断る', () => {
    const entries = Object.entries(REFUSED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body, token, message]], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(param, body);
      expect(compile(src), label).toEqual([at(src, token, message)]);
    });
  });

  it('★ TypeScript が通す形は受け取る (残った項で読む —— 宣言した和で読めば断ってしまう形)', () => {
    const entries = Object.entries(ACCEPTED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body]], i) => {
      expect(ts.has(i), `TypeScript が断る: ${label}`).toBe(false);
      expect(compile(fn(param, body)), label).toEqual([]);
    });
  });

  it('★ 直下の const を fn の本体から読むときは、名前の初期値で絞らず宣言した和で読む', () => {
    const top = 'const MP: F | null = h;\nconst MX: F | null | number = MP;\n';
    const body = 'return (MX ?? g)();';
    expect(tsUncallable([['p: number', body]], 'const MP: F | null = h; const MX: F | null | number = MP;').size).toBe(1);
    const src = fn('p: number', body, top);
    expect(compile(src)).toEqual([at(src, '??', MIXED('??'))]);
  });

  it('★ 差分: 宣言 6 種 × 初期値の混ざる和 10 種 × const / let × 形 6 種で、検査器が断る形はどれも TypeScript も断る', () => {
    const decl = ['F | null | number', 'F | 0 | number | string', 'F | null | undefined | string', 'F | boolean | null', 'F | string | number', 'F | true | 0 | null'];
    const srcTypes = ['F | null', 'F | 0', 'F | number', 'F | string', 'F | undefined', 'F | true', 'F | boolean', 'F | null | undefined', 'R | F', 'F | "a"'];
    const forms = ['x()', '(d ? x : 1)()', '(x || g)()', '(x ?? g)()', '(m || x)()', '(x && g)()'];
    const cases = decl.flatMap((t) => srcTypes.flatMap((s) => ['const', 'let'].flatMap((k) => forms.map((f) => [`p: number, q: ${s}`, `${k} x: ${t} = q; return ${f};`] as const))));
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    expect([...mamori].filter((i) => !ts.has(i)).map((i) => cases[i])).toEqual([]);
    // 実測 (2026-12-06): TypeScript が断る 690 形。0.86 が断っていたのは 420 形、0.87 は 690 形 (全部)。
    expect({ ts: ts.size, mamori: mamori.size }).toEqual({ ts: 690, mamori: 690 });
  });
});
