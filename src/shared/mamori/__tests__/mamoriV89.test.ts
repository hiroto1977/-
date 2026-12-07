import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.89 —— `if (x)` の真の枝では、名前を真になる項へ絞って読む** (2026-12-07 · MG-129 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.73 から、条件に現れた名前は枝の中でも型で読まない (TypeScript が絞るので、宣言した型で読むと誤って断る)。条件が名前ただ 1 つなら、
 * TypeScript は真の枝の中で名前を真になる項へ絞る —— 関数の項と、真になり得る関数にならない項 (`number` / `string` / `true` / 0 でない数の字面) が残る (実測 2026-12-07):
 *
 *   fn t(g: () => number, m: number, x: R | F) {
 *     if (x) {
 *       (x || g)();      // TypeScript は断る (2349 —— x は number | F)。0.88 は受け取っていた
 *       x();             // 同じく断る
 *     }
 *   }
 *
 * 0.89 は真の枝の中だけ、その名前を真になる項へ絞って読む (`truthyBranches` · `truthyAtoms`)。偽の枝と、枝を抜けた後は今までどおり型で読まない。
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
const DECLARED_MIXED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;

/** 0.88 までが受け取り、TypeScript が断っていた形 —— [引数, 本体, 断りの場所の綴り, 断り]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '真の枝で R | F の引数を呼ぶ (2349)': ['x: R | F', 'if (x) {\n    return x();\n  }\n  return 0;', 'x()', DECLARED_MIXED('x', 'R | F')],
  '真の枝で R | F の引数を || の左辺に': ['x: R | F', 'if (x) {\n    return (x || g)();\n  }\n  return 0;', '||', MIXED('||')],
  '真の枝で string | F | null の引数を ?? の左辺に (null は落ちるが string が残る)': ['x: string | F | null', 'if (x) {\n    return (x ?? g)();\n  }\n  return 0;', '??', MIXED('??')],
  '真の枝で混ざる和と宣言した let を呼ぶ': ['p: R | F', 'let x: R | F = p;\n  if (x) {\n    return x();\n  }\n  return 0;', 'x()', DECLARED_MIXED('x', 'R | F')],
};
// 0.90 (MG-130) から、断りは絞った物を全部名乗る (初期値と、いま中に居る枝の条件 —— 「初期値で」とだけ言うと、枝で絞った名前について偽になる)。
const COPIED = (name: string, type: string, narrowed: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言し、初期値と条件 \`if (x)\` の真の側で \`${narrowed}\` に絞った名前を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const REFUSED_COPY: readonly [string, string, string, string] = ['p: number | string', 'let x: number | string | F = p;\n  if (x) {\n    const z = x;\n    return z();\n  }\n  return 0;', 'z()', COPIED('z', 'number | string | F', 'number | string')];

/** 受け取る形 —— TypeScript も通す (真の枝で落ちる項が、宣言した型で読めば断ってしまう項)。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '真の枝で F | null の引数を呼ぶ (null は落ちる)': ['x: F | null', 'if (x) {\n    return x();\n  }\n  return 0;'],
  '真の枝で F | 0 | false の引数を呼ぶ': ['x: F | 0 | false', 'if (x) {\n    return x();\n  }\n  return 0;'],
  '真の枝で F | undefined の引数を || の左辺に': ['x: F | undefined', 'if (x) {\n    return (x || 1)();\n  }\n  return 0;'],
  '真の枝で F | 0 | false を && の左辺に (関数だけが残り、必ず真なので右辺が選ばれる)': ['x: F | 0 | false', 'if (x) {\n    return (x && g)();\n  }\n  return 0;'],
  '枝を抜けた後は型で読まない (F | 0 | "a" は枝の後で 0 だけが残る —— 宣言した型で読めば "a" が残って断ってしまう)': ['x: F | 0 | "a"', 'if (x) {\n    return 0;\n  }\n  return (x || g)();'],
};

describe('Mamori 0.89: `if (x)` の真の枝では、名前を真になる項へ絞って読む (MG-129)', () => {
  it('★ 0.88 までが受け取り TypeScript が断っていた形を、場所と全文つきで断る', () => {
    const entries = Object.entries(REFUSED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body, token, message]], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(param, body);
      expect(compile(src), label).toEqual([at(src, token, message)]);
    });
  });

  it('★ 真の枝で、関数にならない項が 2 つ以上残る名前を写した const の断りは、残った項をそのまま名乗る', () => {
    const [param, body, token, message] = REFUSED_COPY;
    expect(tsUncallable([[param, body]]).size).toBe(1);
    const src = fn(param, body);
    expect(compile(src)).toEqual([at(src, token, message)]);
  });

  it('★ 真の枝を抜けたら、絞り込みは残らない (別の fn では宣言した和で読む)', () => {
    const top = 'let MX: F | null = null;\nfn peek(d: boolean) -> unknown {\n  if (MX) {\n    return 0;\n  }\n  return 1;\n}\n';
    const body = 'return (MX && g)();';
    expect(tsUncallable([['p: number', body]], 'let MX: F | null = null; function peek(d: boolean): unknown { if (MX) { return 0; } return 1; }').size).toBe(1);
    const src = fn('p: number', body, top);
    expect(compile(src)).toEqual([at(src, '&&', MIXED('&&'))]);
  });

  it('★ TypeScript が通す形は受け取る (真の枝で落ちる項が、宣言した型で読めば断ってしまう項)', () => {
    const entries = Object.entries(ACCEPTED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body]], i) => {
      expect(ts.has(i), `TypeScript が断る: ${label}`).toBe(false);
      expect(compile(fn(param, body)), label).toEqual([]);
    });
  });

  it('★ 差分: 宣言 10 種 × 置き方 3 種 × 形 12 種で、検査器が断る形はどれも TypeScript も断る', () => {
    const decl = ['F | null', 'R | F', 'number | F', 'F | 0', 'boolean | F', 'string | F', 'F | undefined', 'F | null | number', 'F | false | ""', 'number | null'];
    const place = [
      (t: string, body: string): readonly [string, string] => [`p: number, x: ${t}`, body],
      (t: string, body: string): readonly [string, string] => [`p: number, q: ${t}`, `let x: ${t} = q; ${body}`],
      (t: string, body: string): readonly [string, string] => [`p: number, q: ${t}`, `const x: ${t} = q; ${body}`],
    ];
    const forms = [
      'if (x) { return x(); } return 0;',
      'if (x) { return (x || g)(); } return 0;',
      'if (x) { return (x ?? g)(); } return 0;',
      'if (x) { return (x && g)(); } return 0;',
      'if (x) { return (d ? x : g)(); } return 0;',
      'if (x) { return (m || x)(); } return 0;',
      'if (x) { const z = x; return z(); } return 0;',
      'if (x) { const k = () => x(); return k(); } return 0;',
      'if (x) { return 0; } else { return x(); }',
      'if (x) { return 0; } return (x || g)();',
      'if (x) { if (d) { return x(); } return 0; } return 0;',
      'if (x) { const w = () => 1; return (x || w)(); } return 0;',
    ];
    const cases = decl.flatMap((t) => place.flatMap((pl) => forms.map((f) => pl(t, f))));
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    expect([...mamori].filter((i) => !ts.has(i)).map((i) => cases[i])).toEqual([]);
    // 実測 (2026-12-07): TypeScript が断る 234 形。0.88 が断っていたのは 15 形、0.89 は 180 形。残りは偽の枝 (`else { x(); }`) と、枝を抜けた後
    // (`if (x) { return 0; } (x || g)();` —— TypeScript は偽になる項へ絞る) —— 偽になる項の絞り込みはまだ追わない (断らずに tsc に任せる側)。
    // 0.90 (MG-130) は偽の枝と枝を抜けた後も読むので 220 形。残る 14 形は、関数にならない型の和 (`number | null`) を名前の初期値で宣言した const / let —— 枝ではなく初期値の読みの側 (MG-130 の節に残した)。
    // 0.91 (MG-131) は関数にならない型の和も名前の初期値で絞るので 234 形 —— TypeScript が断る形をすべて断る。
    expect({ ts: ts.size, mamori: mamori.size }).toEqual({ ts: 234, mamori: 234 });
  });
});
