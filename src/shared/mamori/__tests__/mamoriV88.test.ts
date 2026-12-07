import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.88 —— 混ざる和と宣言した let を、型を書かずに写した const も、let の絞った型を運ぶ** (2026-12-07 · MG-128 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.85〜0.87 は混ざる和と宣言した const / let を初期値で絞って読むが、型を書かずに let を写した const には、その絞った型を運んでいなかった
 * (const を写すときは `valueField` が運ぶ —— let は入れ直せるので、その欄を持たない)。TypeScript は写す時点の let の型を付ける (実測 2026-12-07):
 *
 *   fn t(g: () => number, d: boolean, m: number) {
 *     let x: R | F = m;
 *     const z = x;       // z は number
 *     z();               // TypeScript は断る (2349)。0.87 は受け取っていた
 *   }
 *
 * 0.88 は写す時点で、条件・代入が元の名前を絞り込み得なければ、let の絞った型を写した const の言い方として運ぶ (`narrowedMixedCopy`)。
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

const COPIED = (name: string, type: string, narrowed: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言し、初期値で \`${narrowed}\` に絞った名前を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const COPIED_MIXED = (name: string, type: string, from: string): string => `[M6] ${name} は呼べません —— 型が \`${type}\` の ${from} を写した const で、関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;

/** 0.87 までが受け取り、TypeScript が断っていた形 —— [引数, 本体, 断りの場所の綴り, 断り]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  'R | F を数の名前で絞った let を写した const を呼ぶ (2349)': ['p: number', 'let x: R | F = m;\n  const z = x;\n  return z();', 'z()', COPIED('z', 'R | F', 'number')],
  'F | null を null の名前で絞った let を写した const を呼ぶ (2721)': ['p: null', 'let x: F | null = p;\n  const z = x;\n  return z();', 'z()', COPIED('z', 'F | null', 'null')],
  'boolean | F を true の名前で絞った let を写した const を呼ぶ': ['p: true', 'let x: boolean | F = p;\n  const z = x;\n  return z();', 'z()', COPIED('z', 'boolean | F', 'true')],
  '字面で絞った let を写した const を呼ぶ': ['p: number', 'let x: R | F = 1;\n  const z = x;\n  return z();', 'z()', COPIED('z', 'R | F', 'number')],
  '写した const をもう一度写して呼ぶ': ['p: number', 'let x: R | F = m;\n  const z = x;\n  const w = z;\n  return w();', 'w()', COPIED('w', 'R | F', 'number')],
};
/** 受け取る形 —— TypeScript も通す (写す時点で元の名前が絞り込まれ得る・関数が選ばれると決まる)。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '条件で絞ってから写す': ['p: F | null', 'let x: F | null = p;\n  if (x) {\n    const z = x;\n    return z();\n  }\n  return 0;'],
  '関数を入れ直してから写す': ['p: number', 'let x: R | F = m;\n  x = g;\n  const z = x;\n  return z();'],
  'null へ絞った let を写し、関数と ?? で繋ぐ': ['p: null', 'let x: F | null = p;\n  const z = x;\n  return (z ?? g)();'],
  '関数の名前で絞った let を写す': ['p: F', 'let x: F | null = p;\n  const z = x;\n  return z();'],
};

describe('Mamori 0.88: 混ざる和と宣言した let を、型を書かずに写した const も、let の絞った型を運ぶ (MG-128)', () => {
  it('★ 0.87 までが受け取り TypeScript が断っていた形を、場所と全文つきで断る', () => {
    const entries = Object.entries(REFUSED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body, token, message]], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(param, body);
      expect(compile(src), label).toEqual([at(src, token, message)]);
    });
  });

  it('★ TypeScript が通す形は受け取る (写す時点で元の名前が絞り込まれ得る・関数が選ばれると決まる)', () => {
    const entries = Object.entries(ACCEPTED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body]], i) => {
      expect(ts.has(i), `TypeScript が断る: ${label}`).toBe(false);
      expect(compile(fn(param, body)), label).toEqual([]);
    });
  });

  it('★ 直下の let を fn の本体から写すときは、絞らず宣言した和で読む (写した const は混ざる和)', () => {
    const top = 'let MX: R | F = 1;\n';
    const body = 'const z = MX;\n  return z();';
    expect(tsUncallable([['p: number', body]], 'let MX: R | F = 1;').size).toBe(1);
    const src = fn('p: number', body, top);
    expect(compile(src)).toEqual([at(src, 'z()', COPIED_MIXED('z', 'R | F', 'MX'))]);
  });

  it('★ 差分: 宣言 8 種 × 初期値の名前の型 16 種 × 形 6 種で、検査器が断る形はどれも TypeScript も断る', () => {
    const decl = ['F | null', 'R | F', 'number | F', 'F | 0', 'boolean | F', 'string | F', 'F | undefined', 'F | null | number'];
    const srcTypes = ['number', 'null', 'boolean', 'true', 'false', '0', '1', 'string', '"a"', 'number | null', 'F | null', 'R | F', 'F', 'undefined', 'boolean | null', 'R'];
    const forms = [
      'const z = x; return z();',
      'const z = x; const w = z; return w();',
      'if (x) { const z = x; return z(); } return 0;',
      'x = g; const z = x; return z();',
      'const k = () => { const z = x; return z(); }; x = g; return k();',
      'const z = x; return (d ? z : g)();',
    ];
    const cases = decl.flatMap((t) => srcTypes.flatMap((s) => forms.map((f) => [`p: number, q: ${s}`, `let x: ${t} = q; ${f}`] as const)));
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    expect([...mamori].filter((i) => !ts.has(i)).map((i) => cases[i])).toEqual([]);
    // 実測 (2026-12-07): TypeScript が断る 565 形。0.87 が断っていたのは 414 形、0.88 は 480 形。残りは条件で絞ってから写す形 (`if (x) { const z = x; z(); }` ——
    // 条件に現れた名前は読まない側へ倒す) と、関数で絞った let を矢印の中で写し、後で入れ直す形 (矢印は宣言した和で読む) —— 断らずに tsc に任せる側。
    expect({ ts: ts.size, mamori: mamori.size }).toEqual({ ts: 565, mamori: 480 });
  });
});
