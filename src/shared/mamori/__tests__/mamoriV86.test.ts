import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.86 —— 混ざる和と宣言した const / let を、名前の初期値の型でも絞って読む** (2026-12-06 · MG-126 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.85 は混ざる和 (`F | null` / `R | F`) と宣言した const / let を初期値の字面と関数でだけ絞り、名前の初期値 (`= m` / `= p`) は「分からない」と読んでいた。
 * TypeScript は宣言した和の項のうち、初期値の型のどれかの項が入る項だけを残す。初期値の型が残した項へ入らなければ宣言を断り、宣言した和で読む (実測 2026-12-06):
 *
 *   fn t(g: () => number, d: boolean, m: number, p: F | null) {
 *     const x: R | F = m;
 *     (x || g)();        // TypeScript は断る (2349 —— x は number に絞られ、g と混ざる)。0.85 は受け取っていた
 *     const y: F | null = p;
 *     y();               // TypeScript は断る (2721 —— y は F | null のまま)
 *   }
 *
 * 0.86 は初期値の名前の型 (関数にならない型 `edgePrimitive`・混ざる和 `edgeMixed`) を項に切り、宣言した和の項と突き合わせる (`narrowedByName`)。
 * 関数の項と関数にならない項の一部だけが残る形 (`const x: F | null | number = p;` · `p: F | null`) は、その和の綴りを持たないので分からない側のまま。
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
const NARROWED = (name: string, type: string, to: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言し、初期値で \`${to}\` に絞った名前で、関数ではありません (TypeScript も断ります)`;
const DECLARED_MIXED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;


/** 0.85 までが受け取り、TypeScript が断っていた形 —— [引数, 本体, 断りの場所の綴り, 断り]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '数の名前で絞った const を || の左辺に (number へ絞るので g と混ざる)': ['p: number', 'const x: R | F = m;\n  return (x || g)();', '||', MIXED('||')],
  '混ざる和の名前を初期値にした const を呼ぶ (2721 —— F | null のまま)': ['p: F | null', 'const x: F | null = p;\n  return x();', 'x()', DECLARED_MIXED('x', 'F | null')],
  'null の名前で絞った const を、関数と条件の枝に並べる': ['p: number, q: null', 'const x: F | null = q;\n  return (d ? x : g)();', '?', MIXED_COND],
  '数の名前で絞った let を呼ぶ (2349)': ['p: number', 'let x: R | F = m;\n  return x();', 'x()', NARROWED('x', 'R | F', 'number')],
  '数か null の名前で絞った let を呼ぶ (null | number へ絞る —— 2 つの項が残る)': ['p: number, q: number | null', 'let x: F | null | number = q;\n  return x();', 'x()', NARROWED('x', 'F | null | number', 'null | number')],
  '入らない名前の初期値 (宣言は断られ、宣言した和で読む)': ['p: number, q: number', 'const x: F | null = q;\n  return (d ? x : 1)();', '?', MIXED_COND],
  '真偽の名前で絞った const を || の左辺に (true が選ばれ得る)': ['p: number, q: boolean', 'const x: boolean | F = q;\n  return (x || g)();', '||', MIXED('||')],
  '0 を置いた const の名前で絞った const を || の左辺に (残すのは宣言した項 number で、0 ではない)': ['p: number', 'const n = 0;\n  const x: R | F = n;\n  return (x || g)();', '||', MIXED('||')],
  '混ざる和の名前を初期値にした const を、数の || の右辺に': ['p: number, q: R | F', 'const x: R | F = q;\n  return (m || x)();', '||', MIXED('||')],
};
/** 受け取る形 —— TypeScript も通す。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  'null の名前で絞った const を ?? の左辺に、関数を右辺に': ['p: number, q: null', 'const x: F | null = q;\n  return (x ?? g)();'],
  '混ざる和の名前を初期値にした const を、条件で絞って呼ぶ': ['p: F | null', 'const x: F | null = p;\n  if (x) {\n    return x();\n  }\n  return 0;'],
  '関数の名前で絞った const を呼ぶ': ['p: number, q: F', 'const x: F | null = q;\n  return x();'],
  '0 の名前で絞った const を || の左辺に': ['p: number, q: 0', 'const x: F | 0 = q;\n  return (x || g)();'],
  '数の名前で絞った let に関数を入れ直してから呼ぶ (代入が絞り込む名前は読まない)': ['p: number', 'let x: R | F = m;\n  x = g;\n  return x();'],
  '条件で null へ絞り込んだ数の名前を初期値にした const (絞った後の型は追わない —— null || g は g)': ['p: number, q: number | null', 'if (q === null) {\n    const x: F | null | number = q;\n    return (x || g)();\n  }\n  return 0;'],
  '条件で絞り込んだ名前を初期値にした const (絞った後の型は追わない)': ['p: F | null', 'if (p !== null) {\n    const x: F | null = p;\n    return x();\n  }\n  return 0;'],
};

describe('Mamori 0.86: 混ざる和と宣言した const / let を、名前の初期値の型でも絞って読む (MG-126)', () => {
  it('★ 0.85 までが受け取り TypeScript が断っていた形を、場所と全文つきで断る', () => {
    const entries = Object.entries(REFUSED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body, token, message]], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(param, body);
      expect(compile(src), label).toEqual([at(src, token, message)]);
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

  it('★ 直下の const を fn の本体から読むときは、名前の初期値で絞らず宣言した和で読む', () => {
    const top = 'const MM: number = 1;\nconst MX: R | F = MM;\n';
    const body = 'return (MX || g)();';
    expect(tsUncallable([['p: number', body]], 'const MM: number = 1; const MX: R | F = MM;').size).toBe(1);
    const src = fn('p: number', body, top);
    expect(compile(src)).toEqual([at(src, '||', MIXED('||'))]);
  });

  it('★ 混ざる和と宣言した let を型を書かずに写した const は受け取る (tsc に任せる —— 残した物)', () => {
    // 関数の項と関数にならない項の一部だけが残る形は 0.87 (MG-127 · mamoriV87.test.ts) が読む。写した let は運ばない。
    expect(compile(fn('p: number', 'let x: R | F = m;\n  const z = x;\n  return z();'))).toEqual([]);
  });

  it('★ 差分: 宣言 8 種 × 初期値の名前の型 16 種 × const / let × 形 6 種で、検査器が断る形はどれも TypeScript も断る', () => {
    const decl = ['F | null', 'R | F', 'number | F', 'F | 0', 'boolean | F', 'string | F', 'F | undefined', 'F | null | number'];
    const srcTypes = ['number', 'null', 'boolean', 'true', 'false', '0', '1', 'string', '"a"', 'number | null', 'F | null', 'R | F', 'F', 'undefined', 'boolean | null', 'R'];
    const forms = ['x()', '(d ? x : 1)()', '(x || g)()', '(x ?? g)()', '(m || x)()', 'const z = x; return z()'];
    const cases = decl.flatMap((t) => srcTypes.flatMap((s) => ['const', 'let'].flatMap((k) => forms.map((f) => [`p: number, q: ${s}`, `${k} x: ${t} = q; ${f.startsWith('const') ? f : `return ${f}`};`] as const))));
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    expect([...mamori].filter((i) => !ts.has(i)).map((i) => cases[i])).toEqual([]);
    // 実測 (2026-12-06): TypeScript が断る 1,312 形。0.85 が断っていたのは 240 形、0.86 は 1,270 形、0.87 (MG-127 —— 一部だけが残る形) は 1,290 形。
    // 残りは写した let (`let x … = q; const z = x;`) —— 断らずに tsc に任せる側。
    expect({ ts: ts.size, mamori: mamori.size }).toEqual({ ts: 1312, mamori: 1290 });
  });
});
