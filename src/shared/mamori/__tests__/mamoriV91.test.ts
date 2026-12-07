import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.91 —— 関数にならない型の和と宣言した const / let も、名前の初期値で絞って読む** (2026-12-07 · MG-131 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.70 は和の型 (`number | null` ほか) の const を字面の初期値でだけ絞り、名前の初期値と局所の let は分からない側へ倒していた。TypeScript は宣言した和を
 * 初期値の型で絞る —— 名前の初期値なら、その名前の型のうち宣言した和へ入る項だけが残る (実測 2026-12-07):
 *
 *   fn t(g: () => number, q: number) {
 *     const x: number | null = q;
 *     return (x || g)();   // TypeScript は断る (2349 —— x は number)。0.90 は受け取っていた
 *   }
 *
 * 0.91 は混ざる和の名前の初期値 (0.86 · `narrowedByName`) と同じ 1 つの読みを使い、関数の項を持たない和にも当てる (`primitiveConstOf`)。
 * 局所の let も字面・名前の初期値で絞る (入れ直した後は、その代入が絞り込み得る名前として読まない)。初期値の無い let と直下の let は 0.70 のまま。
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
const NOT_NULLISH = (op: string): string => `[M6] 左辺が null / undefined にならない \`${op}\` の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;

/** TypeScript が断り、0.90 は受け取っていて、0.91 が断る形。[引数, 本体, 印, 文]。 */
const REFUSED: Record<string, readonly [string, string, string, string]> = {
  '名前の初期値で絞った const を || に置く': ['q: number', 'const x: number | null = q;\n  return (x || g)();', '||', MIXED('||')],
  '名前の初期値で絞った let を ?? に置く': ['q: number', 'let x: number | null = q;\n  return (x ?? g)();', '??', NOT_NULLISH('??')],
  '字面の初期値で絞った局所の let を || に置く': ['p: number', 'let x: number | null = 1;\n  return (x || g)();', '||', MIXED('||')],
  '名前の初期値で絞り、枝を抜けた後に ?? へ置く': ['q: boolean', 'const x: boolean | null = q;\n  if (x) {\n    return 0;\n  }\n  return (x ?? g)();', '??', NOT_NULLISH('??')],
  '名前の初期値で絞り、真の枝で || に置く': ['q: number | null', 'const x: number | null = q;\n  if (x) {\n    return (x || g)();\n  }\n  return 0;', '||', MIXED('||')],
  '名前の初期値で絞った const を写して || に置く': ['q: number', 'const x: number | null = q;\n  const z = x;\n  return (z || g)();', '||', MIXED('||')],
  '初期値の型が宣言した和へ入らない —— 宣言した和で読む': ['q: string', 'const x: number | null = q;\n  return (x || g)();', '||', MIXED('||')],
};

/** TypeScript が通す形 (検査器も受け取る)。 */
const ACCEPTED: Record<string, readonly [string, string]> = {
  '名前の初期値が null —— ?? は関数の側へ決まる': ['q: null', 'const x: number | null = q;\n  return (x ?? g)();'],
  '入れ直した let —— 代入した値で読む (分からない側)': ['p: number', 'let x: number | null = 1;\n  x = null;\n  return (x ?? g)();'],
  '初期値の無い let —— 0.70 のまま分からない側 (落ちない)': ['p: number', 'let x: number | null;\n  x = null;\n  return (x ?? g)();'],
};

describe('Mamori 0.91: 関数にならない型の和と宣言した const / let も、名前の初期値で絞って読む (MG-131)', () => {
  it('★ TypeScript が断る形を断る (名前・字面の初期値で絞った和)', () => {
    const entries = Object.entries(REFUSED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body, token, message]], i) => {
      expect(ts.has(i), `TypeScript が通す: ${label}`).toBe(true);
      const src = fn(param, body);
      expect(compile(src), label).toEqual([at(src, token, message)]);
    });
  });

  it('★ TypeScript が通す形は受け取る (null へ絞った名前・入れ直した let・初期値の無い let)', () => {
    const entries = Object.entries(ACCEPTED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body]], i) => {
      expect(ts.has(i), `TypeScript が断る: ${label}`).toBe(false);
      expect(compile(fn(param, body)), label).toEqual([]);
    });
  });

  it('★ 直下の const も、直下の名前の初期値で絞る (直下の名前を引く表から読む)', () => {
    const src = 'type F = () => number;\nconst Q: number = 1;\nconst X: number | null = Q;\nfn h() -> number { return 1; }\nexport const a = () => (X || h)();\n';
    const tsSrc = 'const Q: number = 1; const X: number | null = Q; function h(): number { return 1; } export const a = () => (X || h)();';
    const file = '/virtual/top.ts';
    const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts'], types: [] };
    const host = ts.createCompilerHost(options);
    const real = host.getSourceFile.bind(host);
    const sf = ts.createSourceFile(file, tsSrc, ts.ScriptTarget.ES2022, true);
    host.getSourceFile = (f, v) => (f === file ? sf : real(f, v));
    const realExists = host.fileExists.bind(host);
    host.fileExists = (f) => f === file || realExists(f);
    const codes = ts.createProgram([file], options, host).getSemanticDiagnostics(sf).map((d) => d.code);
    expect(codes.some((c) => TS_UNCALLABLE.includes(c)), JSON.stringify(codes)).toBe(true);
    expect(compile(src)).toEqual([at(src, '||', MIXED('||'))]);
  });

  it('★ 直下の let は初期値で絞らない (0.70 の判断のまま —— どの fn からも入れ直せる)', () => {
    const src = 'type F = () => number;\nlet T: number | null = 1;\nfn h() -> number { return 1; }\nexport const a = () => (T ?? h)();\n';
    expect(compile(src)).toEqual([]);
  });

  it('★ 差分: 宣言 9 種 × 置き方 2 種 × 形 11 種 + 局所の let の字面 4 種で、検査器が断る形はどれも TypeScript も断る', () => {
    const decl: readonly (readonly [string, string])[] = [
      ['number | null', 'number | null'], ['number | null', 'number'], ['number | null', 'null'], ['number | null', '0'],
      ['string | undefined', 'string'], ['boolean | null', 'true'], ['boolean | null', 'boolean'], ['0 | 1 | null', '1'], ['"a" | 0', '"a"'],
    ];
    const forms = [
      'return (x || g)();', 'return (x ?? g)();', 'return (x && g)();', 'return (d ? x : g)();',
      'if (x) { return (x || g)(); } return 0;', 'if (x) { return 0; } return (x || g)();', 'if (x) { return 0; } else { return (x ?? g)(); }',
      'const z = x; return (z || g)();', 'const k = () => (x || g)(); return k();', 'if (d) { return 0; } return (x ?? g)();', 'return x();',
    ];
    const cases = [
      ...decl.flatMap(([t, s]) => ['const', 'let'].flatMap((kw) => forms.map((f) => [`p: number, q: ${s}`, `${kw} x: ${t} = q; ${f}`] as const))),
      ...([['number | null', '1'], ['number | null', 'null'], ['boolean | null', 'true'], ['"a" | 0', '0']] as const).flatMap(([t, l]) => forms.map((f) => ['p: number', `let x: ${t} = ${l}; ${f}`] as const)),
    ];
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    expect([...mamori].filter((i) => !ts.has(i)).map((i) => cases[i])).toEqual([]);
    // 実測 (2026-12-07): TypeScript が断る 208 形。0.90 が断っていたのは 22 形、0.91 は 190 形。残る 18 形はどの項も残らない枝
    // (`q: null` の真の枝・`q: true` の偽の側 —— TypeScript は never と読む · MG-130 の節のまま) —— 分からない側へ倒している。
    expect({ ts: ts.size, mamori: mamori.size }).toEqual({ ts: 208, mamori: 190 });
  });
});
