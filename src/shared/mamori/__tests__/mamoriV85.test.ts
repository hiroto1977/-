import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.85 —— 関数と関数にならない値が混ざる和と宣言した const / let も、初期値で絞って読む** (2026-12-06 · MG-125 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.84 までの検査器は、混ざる和 (`F | null` / `R | F`) を引数でだけ読み、const / let に宣言した混ざる和は「型の分からない名前」と読んでいた。
 * TypeScript は和と宣言した変数を初期値で絞り、直下の名前を fn の本体から読むときは宣言した和で読む (実測 2026-12-06):
 *
 *   const MG: F | null = h;
 *   fn t(d: boolean, g: () => number) {
 *     const x: F | null = null;
 *     x();               // TypeScript は断る (2721 —— x は null に絞られる)。0.84 までの検査器は受け取っていた
 *     const y: F | null = g;
 *     (d ? y : 1)();     // TypeScript は断る (2349 —— y は F に絞られ、1 が混ざる)
 *     MG();              // TypeScript は断る (2721 —— fn の本体からは宣言した F | null で読む)
 *   }
 *
 * 0.85 は 0.70 の `narrowsByInit` と同じ規則で読む (`mixedConstOf`): 初期値の字面で関数にならない項へ・関数の初期値 (矢印・関数と読める名前) で関数の型へ絞る。
 * let も同じに絞る (入れ直した名前はその後を読まない)。直下の const / let を fn の本体から読むときは宣言した和で読む。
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
const LITERAL = (name: string, lit: string): string => `[M6] ${name} は呼べません —— ${lit} の字面を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const DECLARED_MIXED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;

/** 0.84 までが受け取り、TypeScript が断っていた形 —— [引数, 本体, 断りの場所の綴り, 断り]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '0 で絞った const を || の左辺に (number へ絞るので g と混ざる)': ['p: number', 'const x: R | F = 0;\n  return (x || g)();', '||', MIXED('||')],
  '関数で絞った const を、数と条件の枝に並べる (2349)': ['p: number', 'const x: F | null = g;\n  return (d ? x : 1)();', '?', MIXED_COND],
  '矢印で絞った const を、数の || の右辺に': ['p: number', 'const x: F | null = () => 1;\n  return (m || x)();', '||', MIXED('||')],
  '関数で絞った const を写した const を条件の枝に': ['p: number', 'const x: F | null = h;\n  const q = x;\n  return (d ? q : 1)();', '?', MIXED_COND],
  '関数で絞った const を初期値にした const を条件の枝に (x も F に絞られる)': ['p: number', 'const y: F | null = g;\n  const x: F | null = y;\n  return (d ? x : 1)();', '?', MIXED_COND],
  'null で絞った let を呼ぶ (2721 —— TypeScript は let も宣言の時点で絞る)': ['p: number', 'let x: F | null = null;\n  return x();', 'x()', NARROWED('x', 'F | null', 'null')],
  '数で絞った let を呼ぶ (2349)': ['p: number', 'let x: R | F = 1;\n  return x();', 'x()', NARROWED('x', 'R | F', 'number')],
  '関数で絞った let を、数と条件の枝に並べる': ['p: number', 'let x: F | null = g;\n  return (d ? x : 1)();', '?', MIXED_COND],
};
/** 受け取る形 —— TypeScript も通す。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '関数で絞った const を呼ぶ': ['p: number', 'const x: F | null = g;\n  return x();'],
  'null で絞った const を || の左辺に、関数を右辺に (null || g は g)': ['p: number', 'const x: F | null = null;\n  return (x || g)();'],
  'null で絞った const を ?? の左辺に、関数を右辺に': ['p: number', 'const x: F | null = null;\n  return (x ?? g)();'],
  '関数で絞った const を || の左辺に (必ず真なので x が選ばれる)': ['p: number', 'const x: F | null = h;\n  return (x || 1)();'],
  '関数で絞った let を呼ぶ': ['p: number', 'let x: F | null = g;\n  return x();'],
  'null で絞った let に関数を入れ直してから呼ぶ (代入が絞り込む名前は読まない)': ['p: number', 'let x: F | null = null;\n  x = g;\n  return x();'],
  '関数で絞った const を矢印の中から呼ぶ (const の絞り込みは矢印の中でも保たれる)': ['p: number', 'const x: F | null = g;\n  const k = () => x();\n  return k();'],
  '関数で絞った const を条件で絞って呼ぶ': ['p: number', 'const x: F | null = g;\n  if (x) {\n    return x();\n  }\n  return 0;'],
  'null で絞った const を条件の枝に、関数と並べる (null は選ばれない —— d ? null : g ではない)': ['p: number', 'const x: F | null = null;\n  return (x ?? (d ? g : h))();'],
};

describe('Mamori 0.85: 混ざる和と宣言した const / let も、初期値で絞って読む (MG-125)', () => {
  it('★ 0.84 までが受け取り TypeScript が断っていた形を、場所と全文つきで断る', () => {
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

  it('★ 直下の const / let を fn の本体から読むときは宣言した和で読む', () => {
    const top = 'const MG: F | null = h;\nlet ML: F | null = h;\n';
    const tsTop = 'const MG: F | null = h; let ML: F | null = h;';
    const rows: readonly (readonly [string, string, string])[] = [
      ['return MG();', 'MG()', DECLARED_MIXED('MG', 'F | null')],
      ['return ML();', 'ML()', DECLARED_MIXED('ML', 'F | null')],
      ['return (MG || 1)();', '||', MIXED('||')],
      ['const k = () => MG();\n  return k();', 'MG()', DECLARED_MIXED('MG', 'F | null')],
    ];
    const ts = tsUncallable(rows.map(([b]) => ['p: number', b] as const), tsTop);
    rows.forEach(([body, token, message], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${body}`).toBe(true);
      const src = fn('p: number', body, top);
      expect(compile(src), body).toEqual([at(src, token, message)]);
    });
    // TypeScript も通す形: ?? の左辺に置き関数を右辺に置く・条件で絞ってから呼ぶ (宣言した和では読まない)。
    const accepted = ['return (MG ?? g)();', 'if (MG) {\n    return MG();\n  }\n  return 0;', 'if (ML !== null) {\n    return (d ? ML : g)();\n  }\n  return 0;'];
    expect(tsUncallable(accepted.map((b) => ['p: number', b] as const), tsTop).size).toBe(0);
    for (const body of accepted) expect(compile(fn('p: number', body, top)), body).toEqual([]);
  });

  it('★ 直下の矢印の本体からは、直下の const を初期値で絞った型で読む', () => {
    // `const MD = () => MG();` を TypeScript は通す (MG は F に絞られる)・`const MB = () => MN();` は断る (MN は null に絞られる)。
    const ok = `${TOP}const MG: F | null = h;\nconst MD = () => MG();\n`;
    expect(compile(ok)).toEqual([]);
    const narrowedFn = `${TOP}const MG: F | null = h;\nconst MA = (d: boolean) => (d ? MG : 1)();\n`;
    expect(compile(narrowedFn)).toEqual([at(narrowedFn, '?', MIXED_COND)]);
    // 直下の let も直下の矢印の本体からは初期値で絞って読む (TypeScript は宣言した和で読むが、宣言した和で断る形は絞った型でも断る)。
    const narrowedLet = `${TOP}let ML: F | null = h;\nconst MA = (d: boolean) => (d ? ML : 1)();\n`;
    expect(compile(narrowedLet)).toEqual([at(narrowedLet, '?', MIXED_COND)]);
    // 字面で絞った const を直に呼ぶ形は、0.58 から字面を置いた const として断っている (宣言した型に依らない)。
    const ng = `${TOP}const MN: F | null = null;\nconst MB = () => MN();\n`;
    expect(compile(ng)).toEqual([at(ng, 'MN()', LITERAL('MN', 'null'))]);
  });

  it('★ 混ざる和と宣言した let を型を書かずに写した const は受け取る (tsc に任せる —— 残した物)', () => {
    // 名前の初期値は 0.86 (MG-126) が、一部だけが残る形は 0.87 (MG-127 · mamoriV87.test.ts) が読む。写した let の読みは運ばない (入れ直せるので)。
    expect(compile(fn('p: number', 'let x: R | F = m;\n  const z = x;\n  return z();'))).toEqual([]);
  });

  it('★ 初期値の無い let は宣言した和で読む (代入した後は読まない)', () => {
    const rows: readonly (readonly [string, string, string])[] = [
      ['let x: F | null;\n  return (d ? x : g)();', '?', MIXED_COND],
      ['let x: R | F;\n  return x();', 'x()', DECLARED_MIXED('x', 'R | F')],
    ];
    const ts = tsUncallable(rows.map(([b]) => ['p: number', b] as const));
    rows.forEach(([body, token, message], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${body}`).toBe(true);
      const src = fn('p: number', body);
      expect(compile(src), body).toEqual([at(src, token, message)]);
    });
    expect(compile(fn('p: number', 'let x: F | null;\n  x = g;\n  return x();'))).toEqual([]);
  });

  it('★ 差分: 型 5 種 × 初期値 6 種 × const / let × 形 6 種で、検査器が断る形はどれも TypeScript も断る', () => {
    const types = ['F | null', 'R | F', 'number | F', 'F | 0', 'boolean | F'];
    const inits = ['null', 'g', '1', 'true', '() => 1', 'p'];
    const forms = ['x()', '(d ? x : 1)()', '(x || g)()', '(x ?? g)()', '(m || x)()', 'const q = x; return q()'];
    const cases = types.flatMap((t) => inits.flatMap((init) => ['const', 'let'].flatMap((k) => forms.map((f) => [`p: ${t}`, `${k} x: ${t} = ${init}; ${f.startsWith('const') ? f : `return ${f}`};`] as const))));
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    const falseRefusals = [...mamori].filter((i) => !ts.has(i)).map((i) => cases[i]);
    expect(falseRefusals).toEqual([]);
    // 実測 (2026-12-06): TypeScript が断る 256 形。0.84 が断っていたのは 30 形 (字面を置いた const を直に呼ぶ形ほか)、0.85 は 102 形、
    // 0.86 (MG-126) は名前の初期値 (`= p`) も絞るので 156 形。残りは写した let ほか —— 断らずに tsc に任せる側。
    expect({ ts: ts.size, mamori: mamori.size }).toEqual({ ts: 256, mamori: 156 });
  });

  it('★ 差分: 入れ直す let (型 5 種 × 初期値 6 種 × 入れ直し 6 種) でも、検査器が断る形はどれも TypeScript も断る', () => {
    const types = ['F | null', 'R | F', 'number | F', 'F | 0', 'boolean | F'];
    const inits = ['null', 'g', '1', 'true', '() => 1', 'p'];
    const forms = [
      'x = g;\n  return x();', 'x = null;\n  return (x ?? g)();', 'if (d) {\n    x = g;\n  }\n  return x();',
      'const k = () => (x || g)();\n  x = g;\n  return k();', 'x = h;\n  return (d ? x : g)();', 'const q = x;\n  x = g;\n  return q();',
    ];
    const cases = types.flatMap((t) => inits.flatMap((init) => forms.map((f) => [`p: ${t}`, `let x: ${t} = ${init};\n  ${f}`] as const)));
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    expect([...mamori].filter((i) => !ts.has(i)).map((i) => cases[i])).toEqual([]);
    // 実測 (2026-12-06): TypeScript が断る 82 形 (入れ直す前の型を矢印から読む形・入れ直さなかった枝ほか)。0.85 が断るのは 3 形・0.86 (名前の初期値も絞る) は 11 形 —— 入れ直した名前は読まない側へ倒すので、断る形は少ない。
    expect({ ts: ts.size, mamori: mamori.size }).toEqual({ ts: 82, mamori: 11 });
  });
});
