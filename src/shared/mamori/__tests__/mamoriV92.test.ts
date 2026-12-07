import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.92 —— 条件が `!x` (名前に `!` を重ねた形) でも、名前を絞って読む** (2026-12-07 · MG-132 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.89 / 0.90 は条件が名前ただ 1 つの `if (x)` だけで、枝の中と枝を抜けた後の名前を絞った。TypeScript は `if (!x)` でも同じように絞る ——
 * `!` を 1 つ重ねるごとに真と偽が入れ替わる (実測 2026-12-07):
 *
 *   fn t(g: () => number, x: R | F) {
 *     if (!x) { return x(); }   // TypeScript は断る (2349 —— x は number)。0.91 は受け取っていた
 *     return 0;
 *   }
 *
 * 0.92 は条件から `!` を外して名前を取り (`negatedName`)、`!` の数が奇数なら向きを入れ替えて積む。断りの文は条件の綴り (`if (!x)`) を名乗る。
 * `!x` 以外の条件 (`x === 0` ほか) と、どの項も残らない枝・ブロックを抜けた後は今までどおり型で読まない。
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


const BRANCH = (name: string, type: string, cond: string, sense: string, narrowed: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言し、条件 \`if (${cond})\` の${sense}の側で \`${narrowed}\` に絞った名前で、関数ではありません (TypeScript も断ります)`;
const MIXED = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const FALSY_AND = '[M6] 左辺が必ず偽の `&&` の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)';

/** 0.91 までが受け取り、TypeScript が断っていた形 —— [引数, 本体, 断りの場所の綴り, 断り]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '`if (!x)` の真の枝で R | F の引数を呼ぶ (関数の項が落ちて number)': ['x: R | F', 'if (!x) {\n    return x();\n  }\n  return 0;', 'x()', BRANCH('x', 'R | F', '!x', '真', 'number')],
  '`if (!x)` の偽の枝で R | F の引数を || の左辺に (number | F)': ['x: R | F', 'if (!x) {\n    return 0;\n  } else {\n    return (x || g)();\n  }', '||', MIXED('||')],
  '`if (!x)` の真の枝が抜けない (偽の枝が抜けた後) —— 真の枝の向きのまま: x は F | null の偽 (null)': ['x: F | null', 'if (!x) {\n    const u = 1;\n  } else {\n    return 0;\n  }\n  return x();', 'x()', BRANCH('x', 'F | null', '!x', '真', 'null')],
  '`if (!!x)` の真の枝が抜けた後に F | null の引数を呼ぶ (`!!` は名前と同じ向き —— null が残る)': ['x: F | null', 'if (!!x) {\n    return 0;\n  }\n  return x();', 'x()', BRANCH('x', 'F | null', '!!x', '偽', 'null')],
  '`if (!x)` の真の枝で boolean | F を && の左辺に (false だけが残る)': ['x: boolean | F', 'if (!x) {\n    return (x && g)();\n  }\n  return 0;', '&&', FALSY_AND],
  '`if (!a)` の真の枝で number の引数を || の左辺に (0.73 の NOT_READ から移した)': ['x: number', 'if (!x) {\n    return (x || g)();\n  }\n  return 0;', '||', MIXED('||')],
  '`if (!s)` の真の枝で string の let を || の左辺に (0.73 の NOT_READ から移した)': ['p: number', 'let s = "a";\n  if (!s) {\n    return (s || g)();\n  }\n  return 0;', '||', MIXED('||')],
};

/** 受け取る形 —— TypeScript も通す。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '`if (!x)` の真の枝が抜けた後に F | null を呼ぶ (null が落ちて F)': ['x: F | null', 'if (!x) {\n    return 0;\n  }\n  return x();'],
  '`if (!!!x)` の真の枝が抜けた後に F | null を呼ぶ (`!` 3 つは `!x` と同じ向き)': ['x: F | null', 'if (!!!x) {\n    return 0;\n  }\n  return x();'],
  '`if (!x)` の真の枝で "a" | null を || の左辺に (null だけが残り、右辺が選ばれる)': ['x: "a" | null', 'if (!x) {\n    return (x || g)();\n  }\n  return 0;'],
  '`if (!x)` の偽の枝で F | 0 を呼ぶ (0 が落ちて F)': ['x: F | 0', 'if (!x) {\n    return 0;\n  } else {\n    return x();\n  }'],
};

describe('Mamori 0.92: 条件が `!x` でも名前を絞って読む (MG-132)', () => {
  it('★ 0.91 までが受け取り TypeScript が断っていた形を、場所と全文つきで断る', () => {
    const entries = Object.entries(REFUSED);
    const refused = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body, token, message]], i) => {
      expect(refused.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(param, body);
      expect(compile(src), label).toEqual([at(src, token, message)]);
    });
  });

  it('★ 写した const の断りと、2 つの条件で同じ向きに絞った名前の断りは、条件の綴りをそれぞれ名乗る', () => {
    const copied = ['q: R | F', 'let x: R | F = q;\n  if (!x) {\n    const z = x;\n    return z();\n  }\n  return 0;'] as const;
    const both = ['x: R | F', 'if (x) {\n    return 0;\n  }\n  if (!x) {\n    return x();\n  }\n  return 0;'] as const;
    expect(tsUncallable([copied, both]).size).toBe(2);
    const s1 = fn(...copied);
    expect(compile(s1)).toEqual([at(s1, 'z()', '[M6] z は呼べません —— 型を `R | F` と宣言し、初期値と条件 `if (!x)` の真の側で `number` に絞った名前を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)')]);
    const s2 = fn(...both);
    expect(compile(s2)).toEqual([at(s2, 'x()', '[M6] x は呼べません —— 型を `R | F` と宣言し、条件 `if (x)` の偽の側と条件 `if (!x)` の真の側で `number` に絞った名前で、関数ではありません (TypeScript も断ります)')]);
  });

  it('★ TypeScript が通す形は受け取る', () => {
    const entries = Object.entries(ACCEPTED);
    const refused = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body]], i) => {
      expect(refused.has(i), `TypeScript が断る: ${label}`).toBe(false);
      expect(compile(fn(param, body)), label).toEqual([]);
    });
  });

  it('★ `!` 以外の単項 (`-x` / `typeof x`) の条件は名前を絞らない (今までどおり型で読まない)', () => {
    // `if (-x)` の真の枝の x を TypeScript は絞らない (R | F のまま —— `-` は関数に付けると型の誤り)。検査器は名前を絞らず、型でも読まない。
    // 枝の中で呼ぶ形で確かめる —— `-` / `typeof` を `!` と読むと、真の枝の x を偽の側 (null) へ絞って断ってしまう。
    expect(compile(fn('x: F | null', 'if (-x) {\n    return x();\n  }\n  return 1;'))).toEqual([]);
    expect(compile(fn('x: F | null', 'if (typeof x) {\n    return x();\n  }\n  return 1;'))).toEqual([]);
    // 対照: 同じ形を `!x` で書けば断る (枝の中で null に絞る)。
    const src = fn('x: F | null', 'if (!x) {\n    return x();\n  }\n  return 1;');
    expect(compile(src)).toEqual([at(src, 'x()', BRANCH('x', 'F | null', '!x', '真', 'null'))]);
  });

  it('★ 差分: 宣言 15 種 × 置き方 3 種 × 形 18 種で、検査器が断る形はどれも TypeScript も断る', () => {
    const decl = ['F | null', 'R | F', 'F | 0', 'boolean | F', 'string | F', 'F | undefined', 'F | true', 'F | "a"', 'F | false | ""', 'number | null', '"a" | null', 'true | number', 'F | null | number', 'number', 'string'];
    const place = [
      (t: string, body: string): readonly [string, string] => [`p: number, x: ${t}`, body],
      (t: string, body: string): readonly [string, string] => [`p: number, q: ${t}`, `let x: ${t} = q; ${body}`],
      (t: string, body: string): readonly [string, string] => [`p: number, q: ${t}`, `const x: ${t} = q; ${body}`],
    ];
    const forms = [
      'if (!x) { return x(); } return 0;',
      'if (!x) { return (x || g)(); } return 0;',
      'if (!x) { return (x ?? g)(); } return 0;',
      'if (!x) { return (x && g)(); } return 0;',
      'if (!x) { return 0; } else { return x(); }',
      'if (!x) { return 0; } else { return (x || g)(); }',
      'if (!x) { return 0; } return x();',
      'if (!x) { return 0; } return (x || g)();',
      'if (!x) { throw new Error("e"); } return (x && g)();',
      'if (!!x) { return x(); } return 0;',
      'if (!!x) { return 0; } return (x || g)();',
      'if (!!!x) { return 0; } return x();',
      'if (!x) { const z = x; return z(); } return 0;',
      'if (!x) { return 0; } if (x) { return (x || g)(); } return 0;',
      'if (x) { return 0; } if (!x) { return (x || g)(); } return 0;',
      'if (!x) { return 0; } return (d ? x : g)();',
      'if (!x) { const u = 1; } return x();',
      'if (d) { if (!x) { return 0; } } return x();',
    ];
    const cases = decl.flatMap((t) => place.flatMap((pl) => forms.map((f) => pl(t, f))));
    const refused = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    expect([...mamori].filter((i) => !refused.has(i)).map((i) => cases[i])).toEqual([]);
    // 実測 (2026-12-07): TypeScript が断る 627 形。0.91 が断っていたのは 120 形、0.92 は 555 形。残りは「どの項も残らない枝」(`F | true` / `F | "a"` の
    // `if (!x)` の真の枝 —— TypeScript は never と読む)・ブロックを抜けた後 (MG-130 の節のまま)。
    expect({ ts: refused.size, mamori: mamori.size }).toEqual({ ts: 627, mamori: 555 });
  });
});
