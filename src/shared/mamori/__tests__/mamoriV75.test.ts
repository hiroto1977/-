import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.75 —— 型の述語・asserts の関数に渡した連なりは、組み込みの値の欄でも呼ぶ形を断らない** (2026-12-04 · MG-115 · 穴ではなく、厳しすぎた側を直す周)。
 *
 * 0.54 / 0.55 から、検査器は組み込みの値の欄を呼ぶ形 (`Math.PI()` / `Math.max.length()`) を、0.56 からはそれを写した const を呼ぶ形を断る。
 * 0.74 は、型の述語・asserts の関数に渡した**名前**を直に呼ぶ形を断らなくした。**連なり (`Math.PI`) は残っていた** (実測 · 2026-12-04):
 *
 *   fn t(isF: (v: unknown) => v is () => number) {
 *     if (isF(Math.PI)) { return Math.PI(); }   // Math.PI は `number & (() => number)` —— TypeScript は通す
 *   }
 *
 * TypeScript は、名前から `.` だけで辿る連なりも絞る。絞るのは渡した連なりそのものだけで (`isF(Math.E)` は `Math.PI` を絞らない)、
 * 条件を置いた const (`const ok = isF(Math.PI);`) からは辿らず、値として置く arrow の本体では絞り込みを捨てる (その場で呼ぶ arrow の本体は絞ったまま)。
 *
 * 0.75 は、条件・文として呼んだ関数の**呼び出しの中**に現れた連なりを綴りで持ち、同じ綴りの連なりを値の欄として読まない。
 * 呼ぶ相手の型は、名前の側 (0.74) と同じく見ない —— 述語でない関数に渡した連なりも読まなくなる (減った分は tsc が断る)。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 直下に置く名前 (Mamori と TypeScript で同じ綴り)。 */
const TOP = 'let M: number = 0;\nconst N: number = 1;\n';
const P =
  'g: () => number, h2: (v: number) => number, a: number, b: number, c: boolean, d: boolean, z: number | null, k1: 1, chk: (v: number) => asserts v is 0, isZ: (v: number) => v is 0, isF: (v: unknown) => v is () => number, chkF: (v: unknown) => asserts v is () => number';
/** 関数 1 つの本体に文を置いた Mamori の module。 */
const fn = (body: string): string => `${TOP}export fn t(${P}) -> unknown {\n  ${body}\n}\n`;
/** 同じ形の TypeScript。 */
const tsFn = (body: string, name = 't'): string => `function ${name}(${P}): unknown { ${body} }`;

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り。 */
function at(source: string, token: string, message: string): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${FILE}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

/** 「呼べない」と TypeScript が言う番号: 呼べない型 (2349)・null かもしれない (2721)・undefined かもしれない (2722)。 */
const TS_UNCALLABLE: readonly number[] = [2349, 2721, 2722];

/** TypeScript (厳格モード・本物の lib = ES2022 + DOM) の、構文の誤りと意味の誤り。 */
function tsDiagnostics(text: string): { readonly sf: ts.SourceFile; readonly syntactic: readonly string[]; readonly semantic: readonly ts.Diagnostic[] } {
  const file = '/virtual/all.ts';
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
  host.getSourceFile = (f, v) => (f === file ? sf : real(f, v));
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => f === file || realExists(f);
  const program = ts.createProgram([file], options, host);
  return { sf, syntactic: program.getSyntacticDiagnostics(sf).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')), semantic: program.getSemanticDiagnostics(sf) };
}

/**
 * TypeScript が「呼べない」と言う本体の集合。全部の本体を 1 つのファイルに 1 行 1 関数で置いて、診断の行で分ける
 * (母集団が千を超えるので、本体ごとにファイルを作らない)。
 */
function tsUncallable(bodies: readonly string[]): Set<string> {
  const { sf, syntactic, semantic } = tsDiagnostics(`${TOP.replaceAll('\n', ' ')}\n${bodies.map((b, i) => tsFn(b, `t${i}`)).join('\n')}\n`);
  // 構文の誤りは 1 つも無い (在れば、行で分けた答えが信用できない)。
  expect(syntactic).toEqual([]);
  const out = new Set<string>();
  for (const d of semantic) {
    if (!TS_UNCALLABLE.includes(d.code)) continue;
    // 1 行目は直下の名前 —— 本体は 2 行目から。
    const body = bodies[sf.getLineAndCharacterOfPosition(d.start ?? 0).line - 1];
    if (body !== undefined) out.add(body);
  }
  return out;
}

const FIELD_CALL = (root: string, field: string): string =>
  `[M6] 組み込みの ${root}.${field} は呼べません —— 値の欄で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)。読む形 (\`${root}.${field}\`) は書けます`;
const DEEP_CALL = (root: string, field: string): string =>
  `[M6] 組み込みの ${root} から辿った先の \`.${field}\` は呼べません —— 関数の length / name は値の欄で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const COPY_CALL = (name: string, origin: string): string => `[M6] ${name} は呼べません —— 組み込みの値の欄 (${origin}) を写した const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const PI = FIELD_CALL('Math', 'PI');

/** 受け取る形 —— TypeScript は、述語が絞った型 (関数との交差) で読んで通す。0.74 まではどれも断っていた (実測)。 */
const NARROWED_TO_FUNCTION: Readonly<Record<string, string>> = {
  // 文の条件
  'if の枝の中': 'if (isF(Math.PI)) { return Math.PI(); } return 0;',
  'if の枝の中 (Number の定数)': 'if (isF(Number.EPSILON)) { return Number.EPSILON(); } return 0;',
  'if の枝の中 (関数である組み込みの length)': 'if (isF(Array.length)) { return Array.length(); } return 0;',
  'if の枝の中 (辿った先の length · 0.55)': 'if (isF(Math.max.length)) { return Math.max.length(); } return 0;',
  'if の枝の中 (辿った先の name · 3 段)': 'if (isF(Number.MAX_VALUE.toFixed.name)) { return Number.MAX_VALUE.toFixed.name(); } return 0;',
  '抜ける if の後': 'if (!isF(Math.PI)) { return 0; } return Math.PI();',
  '条件が && の if': 'if (isF(Math.PI) && d) { return Math.PI(); } return 0;',
  '枝の中で別の関数を呼んだ後': 'if (isF(Math.PI)) { g(); return Math.PI(); } return 0;',
  '枝の中の if の中': 'if (isF(Math.PI)) { if (d) { return Math.PI(); } } return 0;',
  'while の条件': 'while (isF(Math.PI)) { return Math.PI(); } return 0;',
  'switch (true) の case の値': 'switch (true) { case isF(Math.PI): return Math.PI(); default: return 0; }',
  '文字列の鍵で書いた同じ連なり': 'if (isF(Math["PI"])) { return Math.PI(); } return 0;',
  // 式の条件
  '条件の式の枝': 'return isF(Math.PI) ? Math.PI() : 0;',
  '条件の式の枝の中の条件の式': 'return isF(Math.PI) ? (d ? Math.PI() : 0) : 0;',
  '&& の右辺': 'return isF(Math.PI) && Math.PI();',
  '|| の右辺': 'return !isF(Math.PI) || Math.PI();',
  // asserts の関数を文として呼ぶ
  'asserts の関数を文として呼んだ後': 'chkF(Math.PI); return Math.PI();',
  'asserts の後の if の中': 'chkF(Math.PI); if (d) { return Math.PI(); } return 0;',
  'try の中で asserts の関数を呼んだ後': 'try { chkF(Math.PI); } catch (e) { return 0; } return Math.PI();',
  // 絞られた連なりを写した const (0.56)
  '絞られた連なりを写した const': 'if (isF(Math.PI)) { const f = Math.PI; return f(); } return 0;',
  '絞られた連なりを写した const の別名': 'if (isF(Math.PI)) { const f = Math.PI; const f2 = f; return f2(); } return 0;',
  'asserts の後に写した const': 'chkF(Math.PI); const f = Math.PI; return f();',
  // その場で呼ぶ arrow —— 本体と引数の既定値は、呼んだ所の流れで読まれる
  'その場で呼ぶ arrow の本体 (文の条件)': 'if (isF(Math.PI)) { return (() => Math.PI())(); } return 0;',
  'その場で呼ぶ arrow の本体 (asserts の後)': 'chkF(Math.PI); return (() => Math.PI())();',
  'その場で呼ぶ arrow の本体 (条件の式の枝)': 'return isF(Math.PI) ? (() => Math.PI())() : 0;',
  'その場で呼ぶ arrow の引数の既定値': 'if (isF(Math.PI)) { return ((q: unknown = Math.PI()) => q)(); } return 0;',
  // 値として置く arrow を抜ければ、絞り込みは元のまま
  '値として置く arrow の後 (文の条件)': 'if (isF(Math.PI)) { const f = () => 0; return [f(), Math.PI()]; } return 0;',
  '値として置く arrow の後 (条件の式の枝)': 'return isF(Math.PI) ? [[1].map((v) => v), Math.PI()] : 0;',
};

/** 今までどおり断る形 —— [本体, 断りの場所の綴り (最後の出現), 断り]。TypeScript もどれも「呼べない」と言う。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string]>> = {
  '条件が無い': ['return Math.PI();', '.PI()', PI],
  '呼び出しの外の条件 (比べ)': ['if (Math.PI === 0) { return Math.PI(); } return 0;', '.PI()', PI],
  '別の連なりを渡した述語': ['if (isF(Math.E)) { return Math.PI(); } return 0;', '.PI()', PI],
  '手前の連なりを渡した述語 (辿った先は絞られない)': ['if (isF(Math.max)) { return Math.max.length(); } return 0;', '.length()', DEEP_CALL('Math', 'length')],
  '先の連なりを渡した述語 (手前は絞られない)': ['if (isF(Number.MAX_VALUE.toFixed)) { return Number.MAX_VALUE(); } return 0;', '.MAX_VALUE()', FIELD_CALL('Number', 'MAX_VALUE')],
  '隣の欄を渡した述語': ['if (isF(Math.max.name)) { return Math.max.length(); } return 0;', '.length()', DEEP_CALL('Math', 'length')],
  '名前を渡した述語 (連なりは絞られない)': ['if (isF(a)) { return Math.PI(); } return 0;', '.PI()', PI],
  '別の連なりを渡した asserts の関数': ['chkF(Math.E); return Math.PI();', '.PI()', PI],
  '引数の無い関数を文として呼んだ後': ['g(); return Math.PI();', '.PI()', PI],
  '条件より手前': ['Math.PI(); if (isF(Math.PI)) { return 0; } return 0;', '.PI();', PI],
  '条件より手前で写した const (写した先は絞られない)': ['const f = Math.PI; if (isF(Math.PI)) { return f(); } return 0;', 'f()', COPY_CALL('f', 'Math.PI')],
  '条件の式を抜けた後 (流れが合流して、絞り込みは解ける)': ['const zz = isF(Math.PI) ? 1 : 2; return Math.PI();', '.PI();', PI],
  '&& を抜けた後': ['const zz = isF(Math.PI) && d; return Math.PI();', '.PI();', PI],
  // 連なりは、条件を置いた const からは辿らない (TypeScript は入れ直せる `Math` の先を、置いた条件では絞らない · 実測) —— 名前の側 (0.74) との違い。
  '条件を置いた const を if に置く': ['const ok = isF(Math.PI); if (ok) { return Math.PI(); } return 0;', '.PI()', PI],
  // 値として置く arrow の本体・引数の既定値では、連なりの絞り込みを捨てる (実測) —— これも名前の側との違い。
  '値として置く arrow の本体 (文の条件)': ['if (isF(Math.PI)) { const f = () => Math.PI(); return f(); } return 0;', '.PI()', PI],
  '値として置く arrow の本体 (asserts の後)': ['chkF(Math.PI); const f = () => Math.PI(); return f();', '.PI()', PI],
  '値として置く arrow の本体 (条件の式の枝)': ['return isF(Math.PI) ? [1].map((v) => Math.PI()) : 0;', '.PI()', PI],
  '値として置く arrow の引数の既定値': ['if (isF(Math.PI)) { const f = (q: unknown = Math.PI()) => q; return f(); } return 0;', '.PI()', PI],
  '値として置く arrow の本体で写した const': ['if (isF(Math.PI)) { const f = () => { const m = Math.PI; return m(); }; return f(); } return 0;', 'm()', COPY_CALL('m', 'Math.PI')],
};

/** 呼ぶ相手の型・流れの合流を見ないので読まなくなった形 (受け取る —— 生成物を tsc が断る)。 */
const NOT_READ: Readonly<Record<string, string>> = {
  '述語でない関数に渡した連なり': 'if (h2(Math.PI) === 0) { return Math.PI(); } return 0;',
  '述語の偽の側': 'if (!isF(Math.PI)) { return Math.PI(); } return 0;',
  '抜ける if の後 (偽の側)': 'if (isF(Math.PI)) { return 0; } return Math.PI();',
  '抜けない if の後 (流れが合流して、型は元へ戻る)': 'if (isF(Math.PI)) { g(); } return Math.PI();',
  '条件が || の if': 'if (isF(Math.PI) || d) { return Math.PI(); } return 0;',
  // 呼び出しの中に現れた連なりは、述語が名指さない所 (引数の式の奥) のものも綴りで持つ。
  '引数の式の奥に現れた連なり': 'if (isF(h2(Math.PI).toFixed)) { return Math.PI(); } return 0;',
};

/** 差分の母集団 —— 組み込みの値の欄 × 文・式・arrow の形。 */
const REFS = ['Math.PI', 'Number.EPSILON', 'Array.length', 'Math.max.length', 'Math.max.name', 'Number.MAX_VALUE.toFixed.name'];
const SHAPES: readonly ((r: string) => string)[] = [
  (r) => `return ${r}();`,
  (r) => `if (isF(${r})) { return ${r}(); } return 0;`,
  (r) => `chkF(${r}); return ${r}();`,
  (r) => `return isF(${r}) ? ${r}() : 0;`,
  (r) => `return isF(${r}) && ${r}();`,
  (r) => `return !isF(${r}) || ${r}();`,
  (r) => `const ok = isF(${r}); if (ok) { return ${r}(); } return 0;`,
  (r) => `if (isF(${r})) { const f = ${r}; return f(); } return 0;`,
  (r) => `chkF(${r}); const f = ${r}; return f();`,
  (r) => `if (isF(${r})) { return (${r} || g)(); } return 0;`,
  (r) => `if (isF(${r})) { return (${r} || 1)(); } return 0;`,
  (r) => `if (isF(${r})) { return (d ? ${r} : g)(); } return 0;`,
  (r) => `if (isF(${r})) { return (${r} ?? g)(); } return 0;`,
  (r) => `while (isF(${r})) { return ${r}(); } return 0;`,
  (r) => `if (!isF(${r})) { return 0; } return ${r}();`,
  (r) => `if (isF(${r})) { const f = () => ${r}(); return f(); } return 0;`,
  (r) => `switch (true) { case isF(${r}): return ${r}(); default: return 0; }`,
  (r) => `if (${r} === 0) { return ${r}(); } return 0;`,
  (r) => `if (isF(Math.E)) { return ${r}(); } return 0;`,
  (r) => `if (isF(Math)) { return ${r}(); } return 0;`,
  (r) => `if (isF(Math.max)) { return ${r}(); } return 0;`,
  (r) => `g(); return ${r}();`,
  (r) => `${r}(); if (isF(${r})) { return 0; } return 0;`,
  (r) => `const f = ${r}; if (isF(${r})) { return f(); } return 0;`,
  (r) => `const zz = isF(${r}) ? 1 : 2; return ${r}();`,
  (r) => `if (isF(a)) { return ${r}(); } return 0;`,
  (r) => `return (${r} || g)();`,
  (r) => `return (d ? ${r} : g)();`,
  (r) => `const f = ${r}; if (isF(f)) { return f(); } return 0;`,
  (r) => `if (h2(${r}) === 0) { return ${r}(); } return 0;`,
  (r) => `if (isF(${r})) { return (() => ${r}())(); } return 0;`,
  (r) => `if (isF(${r})) { g(); return ${r}(); } return 0;`,
  (r) => `if (isF(${r}) && d) { return ${r}(); } return 0;`,
  (r) => `if (isF(${r}) || d) { return ${r}(); } return 0;`,
  (r) => `chkF(${r}); if (d) { return ${r}(); } return 0;`,
  (r) => `try { chkF(${r}); } catch (e) { return 0; } return ${r}();`,
  (r) => `if (isF(${r})) { return [1].map((v) => ${r}()); } return 0;`,
  (r) => `return isF(${r}) ? (d ? ${r}() : 0) : 0;`,
  (r) => `if (isF(${r})) { const f = ${r}; const f2 = f; return f2(); } return 0;`,
  (r) => `if (isF(${r})) { const f = (q: unknown = ${r}()) => q; return f(); } return 0;`,
  (r) => `if (isF(${r})) { if (d) { return ${r}(); } } return 0;`,
  (r) => `if (d) { if (isF(${r})) { return 0; } return ${r}(); } return 0;`,
  (r) => `if (isF(${r})) { return 0; } return ${r}();`,
  (r) => `chkF(${r}); const f = () => ${r}(); return f();`,
  (r) => `chkF(${r}); return (() => ${r}())();`,
  (r) => `return isF(${r}) ? (() => ${r}())() : 0;`,
  (r) => `return isF(${r}) ? [1].map((v) => ${r}()) : 0;`,
  (r) => `if (isF(${r})) { const f = () => 0; return [f(), ${r}()]; } return 0;`,
  (r) => `return isF(${r}) ? [[1].map((v) => v), ${r}()] : 0;`,
  (r) => `if (isF(${r})) { return ((q: unknown = ${r}()) => q)(); } return 0;`,
];

describe('Mamori 0.75: 型の述語・asserts の関数に渡した連なりは、組み込みの値の欄でも呼ぶ形を断らない (MG-115)', () => {
  it('★ 述語が関数の型へ絞った連なりを呼ぶ形・写した const を呼ぶ形を受け取る (TypeScript も呼ぶ形を断らない · 0.74 までは断っていた)', () => {
    for (const [name, body] of Object.entries(NARROWED_TO_FUNCTION)) expect(compile(fn(body)), name).toEqual([]);
    const refused = tsUncallable(Object.values(NARROWED_TO_FUNCTION));
    expect([...refused]).toEqual([]);
    expect(Object.keys(NARROWED_TO_FUNCTION).length).toBeGreaterThanOrEqual(28);
  });

  it('★ 対照: 渡していない連なり・絞り込みが届かない所は、今までどおり場所と全文つきで断る (TypeScript もどれも「呼べない」と言う)', () => {
    for (const [name, [body, token, message]] of Object.entries(REFUSED)) {
      const src = fn(body);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const refused = tsUncallable(Object.values(REFUSED).map(([body]) => body));
    for (const [name, [body]] of Object.entries(REFUSED)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 呼び出しに渡した連なりは項目をまたがない —— 前の関数の述語は、次の関数の同じ連なりを隠さない', () => {
    const src = `export fn first(isF: (v: unknown) => v is () => number) -> unknown {\n  if (isF(Math.PI)) { return 1; }\n  return 0;\n}\nexport fn t() -> unknown {\n  return Math.PI();\n}\n`;
    expect(compile(src)).toEqual([at(src, '.PI()', PI)]);
    // 文として呼んだ asserts の関数も同じ。
    const viaStatement = `export fn first(chkF: (v: unknown) => asserts v is () => number) -> unknown {\n  chkF(Math.PI);\n  return 0;\n}\nexport fn t() -> unknown {\n  return Math.PI();\n}\n`;
    expect(compile(viaStatement)).toEqual([at(viaStatement, '.PI()', PI)]);
  });

  it('★ 式の条件は、式を抜ければ解ける —— 枝の中だけで読まない (条件の式・&& の右辺)', () => {
    // 同じ式の文の中で、枝の中の Math.PI() は通し、枝を抜けた後ろの Math.PI() は断る。
    const src = fn('const zz = isF(Math.PI) ? Math.PI() : 0; return Math.PI();');
    expect(compile(src)).toEqual([at(src, '.PI();', PI)]);
    const viaAnd = fn('const zz = isF(Math.PI) && Math.PI(); return Math.PI();');
    expect(compile(viaAnd)).toEqual([at(viaAnd, '.PI();', PI)]);
  });

  it('★ 値として置く arrow の本体で絞った連なりは、arrow の外へ持ち出さない', () => {
    // arrow の本体の中の述語は、本体の中の同じ連なりだけを隠す —— 外の Math.PI() は今までどおり断る。
    const src = fn('const f = () => { if (isF(Math.PI)) { return Math.PI(); } return 0; }; return [f(), Math.PI()];');
    expect(compile(src)).toEqual([at(src, '.PI()]', PI)]);
  });

  it('★ 直下の初期値でも同じ —— 条件の式の枝の中だけで読まない', () => {
    // 直下の初期値に置ける呼び出しは組み込みだけ (0.37) —— `Number.isFinite` は述語ではないので tsc は断るが、検査器は呼ぶ相手の型を見ない。
    expect(compile('export const X: unknown = Number.isFinite(Math.PI) ? Math.PI() : 0;\n')).toEqual([]);
    // 対照: 呼び出しの外の条件は、今までどおり断る。
    const plain = 'export const X: unknown = Math.PI === 0 ? Math.PI() : 0;\n';
    expect(compile(plain)).toEqual([at(plain, '.PI()', PI)]);
    // 対照: 初期値を抜ければ解ける —— 次の直下の初期値の同じ連なりは断る。
    const next = 'export const X: unknown = Number.isFinite(Math.PI) ? 1 : 0;\nexport const Y: unknown = Math.PI();\n';
    expect(compile(next)).toEqual([at(next, '.PI()', PI)]);
  });

  it('★ 呼ぶ相手の型・流れの合流を見ないので読まなくなった形は、分からない側へ倒す (断らずに tsc に任せる)', () => {
    for (const [name, body] of Object.entries(NOT_READ)) expect(compile(fn(body)), name).toEqual([]);
    // tsc はどれも断る —— 残した物であって、通してよい形ではない。
    const refused = tsUncallable(Object.values(NOT_READ));
    for (const [name, body] of Object.entries(NOT_READ)) expect(refused.has(body), name).toBe(true);
  });

  it('★ 差分: 組み込みの値の欄 × 文・式・arrow の形の母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const bodies = [...new Set(REFS.flatMap((r) => SHAPES.map((shape) => shape(r))))];
    expect(bodies.length).toBeGreaterThanOrEqual(290);
    const refusedByMamori = bodies.filter((b) => compile(fn(b)).some((d) => d.includes('呼べません')));
    const refusedByTs = tsUncallable(bodies);
    expect(refusedByMamori.filter((b) => !refusedByTs.has(b))).toEqual([]);
    // 走査が空虚でない: Mamori が断る形も、TypeScript が通す形 (= 述語の絞り込みで正しくなる形) も十分に在る。
    // 実測 (2026-12-04): 母集団 300 形 —— TypeScript が通す 162 形のうち、0.74 は 138 形を断っていた (0.75 は 0)。TypeScript が断る 138 形のうち
    // 検査器も断るのは 120 → 96 形 (呼び出しに渡した連なりを読まなくなった分は、生成物を tsc が断る)。
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(90);
    expect(bodies.filter((b) => !refusedByTs.has(b)).length).toBeGreaterThanOrEqual(150);
  });
});
