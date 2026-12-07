import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.90 —— `if (x)` の偽の枝と、枝を抜けた後も、名前を絞って読む** (2026-12-07 · MG-130 · 穴ではなく、tsc の 1 層に預けていた形を構文の段でも断る周)。
 *
 * 0.89 は条件が名前ただ 1 つの `if` の真の枝だけで、その名前を真になる項へ絞って読んだ。TypeScript は偽の枝でも、偽になる項へ絞る ——
 * 関数の項は真なので落ち、`number` / `string` / `null` / `undefined` / `false` / `0` / `""` が残り、`boolean` は `false` になる。
 * 片方の枝だけが抜ける (return / throw で終わる) `if` の後は、他方の枝の向きで絞る (実測 2026-12-07):
 *
 *   fn t(g: () => number, x: R | F) {
 *     if (x) { return 0; }
 *     return (x || g)();   // TypeScript は断る (2349 —— x は number)。0.89 は受け取っていた
 *   }
 *
 * 0.90 は偽の枝 (`branchSenses` の sense: false) と、片方の枝だけが抜ける if の後 (残りのブロックへ積み、ブロックの終わりで降ろす) も読む。
 * 両方の向きに絞った名前 (起こり得ない枝 —— TypeScript は never と読む) と、ブロックを抜けた後は今までどおり型で読まない。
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
const BRANCH = (name: string, type: string, sense: string, narrowed: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言し、条件 \`if (${name})\` の${sense}の側で \`${narrowed}\` に絞った名前で、関数ではありません (TypeScript も断ります)`;
const DECLARED_MIXED = (name: string, type: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言した名前で、関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const FALSY_AND = '[M6] 左辺が必ず偽の `&&` の結果は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)';

/** 0.89 までが受け取り、TypeScript が断っていた形 —— [引数, 本体, 断りの場所の綴り, 断り]。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '偽の枝で R | F の引数を呼ぶ (関数の項が落ちて number)': ['x: R | F', 'if (x) {\n    return 0;\n  } else {\n    return x();\n  }', 'x()', BRANCH('x', 'R | F', '偽', 'number')],
  '真の枝が抜けた後に R | F の引数を || の左辺に': ['x: R | F', 'if (x) {\n    return 0;\n  }\n  return (x || g)();', '||', MIXED('||')],
  '真の枝が抜けた後に F | null の引数を呼ぶ (null だけが残る)': ['x: F | null', 'if (x) {\n    return 0;\n  }\n  return x();', 'x()', BRANCH('x', 'F | null', '偽', 'null')],
  '真の枝が throw で抜けた後に boolean | F を && の左辺に (false だけが残る)': ['x: boolean | F', 'if (x) {\n    throw new Error("e");\n  }\n  return (x && g)();', '&&', FALSY_AND],
  '偽の枝が抜けた後は真の向きで読む (string | F は string | F のまま —— string が残る)': ['x: string | F', 'if (x) {\n    const u = 1;\n  } else {\n    return 0;\n  }\n  return (x || g)();', '||', MIXED('||')],
  '両方とも抜けない if の後は宣言した和で読む (TypeScript は両方の枝の和 —— F | null)': ['x: F | null', 'if (x) {\n    const u = 1;\n  }\n  return x();', 'x()', DECLARED_MIXED('x', 'F | null')],
  '空の真の枝は抜けない (後は宣言した和で読む)': ['x: F | null', 'if (x) {\n  }\n  return x();', 'x()', DECLARED_MIXED('x', 'F | null')],
};
const COPIED = (name: string, type: string, narrowed: string): string => `[M6] ${name} は呼べません —— 型を \`${type}\` と宣言し、初期値と条件 \`if (x)\` の偽の側で \`${narrowed}\` に絞った名前を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const REFUSED_COPY: readonly [string, string, string, string] = ['q: R | F', 'let x: R | F = q;\n  if (x) {\n    return 0;\n  } else {\n    const z = x;\n    return z();\n  }', 'z()', COPIED('z', 'R | F', 'number')];

/** 受け取る形 —— TypeScript も通す (偽の側で落ちる項が、宣言した型で読めば断ってしまう項・読まない側へ倒す形)。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  '偽の枝で "a" | null を || の左辺に (null だけが残り、右辺が選ばれる)': ['x: "a" | null', 'if (x) {\n    return 0;\n  } else {\n    return (x || g)();\n  }'],
  '真の枝が抜けた後に "a" | 0 を || の左辺に (0 だけが残り、右辺が選ばれる —— 宣言した型で読めば "a" が残って断ってしまう)': ['x: "a" | 0', 'if (x) {\n    return 0;\n  }\n  return (x || g)();'],
  '枝の後で入れ直した let は読まない': ['q: R | F', 'let x: R | F = q;\n  if (x) {\n    return 0;\n  }\n  x = g;\n  return x();'],
  '真の枝で F | 0 | false を && の左辺に (0.89 のまま)': ['x: F | 0 | false', 'if (x) {\n    return (x && g)();\n  }\n  return 0;'],
};

describe('Mamori 0.90: `if (x)` の偽の枝と、枝を抜けた後も、名前を絞って読む (MG-130)', () => {
  it('★ 0.89 までが受け取り TypeScript が断っていた形を、場所と全文つきで断る', () => {
    const entries = Object.entries(REFUSED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body, token, message]], i) => {
      expect(ts.has(i), `TypeScript が断らない: ${label}`).toBe(true);
      const src = fn(param, body);
      expect(compile(src), label).toEqual([at(src, token, message)]);
    });
  });

  it('★ 偽の枝で絞った名前を写した const の断りは、初期値と条件の両方を名乗る (「初期値で」とだけ言わない)', () => {
    const [param, body, token, message] = REFUSED_COPY;
    expect(tsUncallable([[param, body]]).size).toBe(1);
    const src = fn(param, body);
    expect(compile(src)).toEqual([at(src, token, message)]);
  });

  it('★ 末尾の注記は数えずに、枝が抜けるかを決める (return の後の注記があっても抜ける)', () => {
    // tsFn は改行を詰めるので、行の注記を持つ形は TypeScript には注記の無い同じ形で訊く。
    expect(tsUncallable([['x: F | null', 'if (x) { return 0; } return x();']]).size).toBe(1);
    const src = fn('x: F | null', 'if (x) {\n    return 0;\n    // ここで抜ける\n  }\n  return x();');
    expect(compile(src)).toEqual([at(src, 'x()', BRANCH('x', 'F | null', '偽', 'null'))]);
  });

  it('★ 束縛の無い名前を条件に置いても、枝の中の読みは落ちない (宣言していない名前として断るだけ)', () => {
    const src = fn('p: number', 'if (zz) {\n    return 0;\n  } else {\n    return (zz || g)();\n  }');
    const undeclared = '[M6] 宣言していない名前 zz —— 外の値は `use` / `extern` で宣言します (網・記憶・OS へ届く名前は暗黙に使えません)';
    expect(compile(src)).toEqual([at(src, 'zz)', undeclared), at(src, 'zz ||', undeclared)]);
  });

  it('★ 枝を抜けた後の絞り込みはブロックの終わりで降ろす (外のブロックでは宣言した和で読む)', () => {
    // 入れ子のブロックの中で真の枝が抜けても、外では d の偽の道が x を宣言した和のまま運ぶ (TypeScript は F | null と読んで断る)。
    // 降ろした名前は型で読まない (今までどおり tsc に任せる) —— 内側の偽の向き (null) を外へ持ち出すと、断りの文が「偽の側で null に絞った」と偽を名乗る。
    const leaked = 'if (d) {\n    if (x) {\n      return 0;\n    }\n  }\n  return x();';
    expect(tsUncallable([['x: F | null', leaked]]).size).toBe(1);
    expect(compile(fn('x: F | null', leaked))).toEqual([]);
    const inner = 'if (d) {\n    if (x) {\n      return 0;\n    }\n    return x();\n  }\n  return 1;';
    expect(tsUncallable([['x: F | null', inner]]).size).toBe(1);
    const src = fn('x: F | null', inner);
    expect(compile(src)).toEqual([at(src, 'x()', BRANCH('x', 'F | null', '偽', 'null'))]);
  });

  it('★ TypeScript が通す形は受け取る', () => {
    const entries = Object.entries(ACCEPTED);
    const ts = tsUncallable(entries.map(([, [p, b]]) => [p, b] as const));
    entries.forEach(([label, [param, body]], i) => {
      expect(ts.has(i), `TypeScript が断る: ${label}`).toBe(false);
      expect(compile(fn(param, body)), label).toEqual([]);
    });
  });

  it('★ 差分: 宣言 13 種 × 置き方 3 種 × 形 20 種で、検査器が断る形はどれも TypeScript も断る', () => {
    const decl = ['F | null', 'R | F', 'F | 0', 'boolean | F', 'string | F', 'F | undefined', 'F | true', 'F | "a"', 'F | false | ""', 'number | null', '"a" | null', 'true | number', 'F | null | number'];
    const place = [
      (t: string, body: string): readonly [string, string] => [`p: number, x: ${t}`, body],
      (t: string, body: string): readonly [string, string] => [`p: number, q: ${t}`, `let x: ${t} = q; ${body}`],
      (t: string, body: string): readonly [string, string] => [`p: number, q: ${t}`, `const x: ${t} = q; ${body}`],
    ];
    const forms = [
      'if (x) { return 0; } else { return x(); }',
      'if (x) { return 0; } else { return (x || g)(); }',
      'if (x) { return 0; } else { return (x ?? g)(); }',
      'if (x) { return 0; } else { return (x && g)(); }',
      'if (x) { return 0; } return (x || g)();',
      'if (x) { return 0; } return x();',
      'if (x) { throw new Error("e"); } return (x || g)();',
      'if (x) { const u = 1; } else { return 0; } return (x || g)();',
      'if (x) { return 0; } else { const z = x; return z(); }',
      'if (x) { return 0; } if (x) { return 1; } return (x || g)();',
      'if (x) { return 0; } if (x) { return (x || g)(); } return 0;',
      'if (x) { return 0; } else { const k = () => (x || g)(); return k(); }',
      'if (d) { if (x) { return 0; } } return (x || g)();',
      'if (x) { return 0; } else { if (d) { return x(); } return 1; }',
      'if (x) { return 0; } return (d ? x : g)();',
      'if (x) { if (d) { return 0; } else { return 1; } } return (m || x)();',
      'if (x) { const u = 1; } return (x || g)();',
      'if (x) { const u = 1; } else { const v = 2; } return x();',
      'if (x) { if (d) { return 0; } } return (d ? x : g)();',
      'if (x) { return 0; } else { return 1; } return (d ? x : g)();',
    ];
    const cases = decl.flatMap((t) => place.flatMap((pl) => forms.map((f) => pl(t, f))));
    const ts = tsUncallable(cases);
    const mamori = new Set(cases.map(([p, b], i) => (compile(fn(p, b)).length > 0 ? i : -1)).filter((i) => i >= 0));
    expect([...mamori].filter((i) => !ts.has(i)).map((i) => cases[i])).toEqual([]);
    // 実測 (2026-12-07): TypeScript が断る 639 形。0.89 が断っていたのは 45 形、0.90 は 402 形。残りは「どの項も残らない枝」(TypeScript は never と読んで断る —— 読まない側へ倒す)・
    // 両方の向きに絞った名前・ブロックを抜けた後・矢印の中・関数にならない型の和を名前の初期値で宣言した const / let (MG-130 の節に残した)。
    // 0.91 (MG-131) は関数にならない型の和も名前の初期値で絞るので 462 形。
    expect({ ts: ts.size, mamori: mamori.size }).toEqual({ ts: 639, mamori: 462 });
  });
});
