import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.58 —— 字面を置いた const と、字面そのものを呼ばせない** (2026-11-28 · MG-098 · 穴ではなく、守りの層を 1 つ足す周)。
 *
 * 0.57 までの検査器は、字面 (数・文字列・正規表現・true / false / null / undefined・配列・物) を置いた const を呼ぶ形
 * (`const f = 1; f()`) と、字面をその場で呼ぶ形 (`1()` / `"a"()` / `[1]()`) を受け取り、生成物を `tsc` が断っていた
 * (2349 / 2721 / 2722 —— 守りが `tsc` の 1 層。MG-096 / MG-097 が「数と分かっている名前を呼ぶ形」として残し、
 * 「字面だけに絞るかどうかを先に決める」と書いた物)。0.58 は**字面だけ**に絞って、検査器 (M6) で断る ——
 * 字面は関数ではないので、呼ぶ形は実行時に必ず投げる。型で数と分かる名前 (`n: number` の `n()`)・式の結果 (`-1` / `1 + 1` —— 0.59 · MG-099 で断るようになった)・
 * `let` は今も `tsc` に任せる (この検査の最後の対照が数える)。
 *
 * 運び方は 0.56 / 0.57 と同じ 1 つ (`uncallableInitText` → 束縛の `valueField` → project の表 `valueConsts`) なので、
 * 別名・直下の const・別の Mamori の module から `use` で引いた名前も同じ答えになる。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
const mod = (name: string, source: string): { path: string; source: string } => ({ path: `src/x/${name}.mamori`, source });
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

const PLACED = (name: string, what: string): string => `[M6] ${name} は呼べません —— ${what}を置いた const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const DIRECT = (what: string): string => `[M6] ${what}は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`;
const UNDECLARED = (name: string): string => `[M6] 宣言していない名前 ${name} —— 外の値は \`use\` / \`extern\` で宣言します (網・記憶・OS へ届く名前は暗黙に使えません)`;

/** 関数 1 つの本体に文を置いた Mamori の module。`top` は関数より前に置く直下の宣言 (行ごと)。 */
const fn = (body: string, params = '', top = ''): string => `${top}export fn t(${params}) -> unknown {\n  ${body}\n}\n`;
/** 同じ形の TypeScript。 */
const tsFn = (body: string, params = '', top = ''): string => `${top}export function t(${params}): unknown { ${body} }`;

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り —— 断りの場所は、呼んだ名前・字面の頭。 */
function at(source: string, token: string, message: string, file = FILE): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${file}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

/** TypeScript (厳格モード・**本物の lib** = ES2022 + DOM) が、綴りごとに付ける診断の番号。1 回の program に全部の綴りを入れて測る。 */
function tsCodesByName(texts: Readonly<Record<string, string>>): Record<string, number[]> {
  const names = Object.keys(texts);
  const fileOf = (i: number): string => `/virtual/f${i}.ts`;
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  const virtual = new Map(names.map((n, i) => [fileOf(i), ts.createSourceFile(fileOf(i), texts[n] ?? '', ts.ScriptTarget.ES2022, true)]));
  host.getSourceFile = (f, v) => virtual.get(f) ?? real(f, v);
  const realExists = host.fileExists.bind(host);
  host.fileExists = (f) => virtual.has(f) || realExists(f);
  const program = ts.createProgram([...virtual.keys()], options, host);
  const out: Record<string, number[]> = {};
  names.forEach((n, i) => {
    const sf = virtual.get(fileOf(i))!;
    out[n] = [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)].map((d) => d.code);
  });
  return out;
}

/** 断る形 (const を呼ぶ): 本体・直下の宣言・断りの場所を指す綴り・呼んだ名前・字面の呼び名・TypeScript が付ける番号。 */
interface RefusedConst {
  readonly body: string;
  readonly top?: string;
  readonly token: string;
  readonly name: string;
  readonly what: string;
  readonly ts: readonly number[];
}

const NOT_CALLABLE = [2349];
const REFUSED_CONST: Readonly<Record<string, RefusedConst>> = {
  '数の字面': { body: 'const f = 1; return f();', token: 'f()', name: 'f', what: '数の字面', ts: NOT_CALLABLE },
  '小数の字面': { body: 'const f = 1.5; return f();', token: 'f()', name: 'f', what: '数の字面', ts: NOT_CALLABLE },
  '文字列の字面': { body: 'const f = "a"; return f();', token: 'f()', name: 'f', what: '文字列の字面', ts: NOT_CALLABLE },
  '正規表現の字面': { body: 'const f = /a/; return f();', token: 'f()', name: 'f', what: '正規表現の字面', ts: NOT_CALLABLE },
  'true': { body: 'const f = true; return f();', token: 'f()', name: 'f', what: 'true の字面', ts: NOT_CALLABLE },
  'false': { body: 'const f = false; return f();', token: 'f()', name: 'f', what: 'false の字面', ts: NOT_CALLABLE },
  'null': { body: 'const f = null; return f();', token: 'f()', name: 'f', what: 'null の字面', ts: [2721] },
  'undefined': { body: 'const f = undefined; return f();', token: 'f()', name: 'f', what: 'undefined の字面', ts: [2722] },
  '配列の字面': { body: 'const f = [1]; return f();', token: 'f()', name: 'f', what: '配列の字面', ts: NOT_CALLABLE },
  '空の配列': { body: 'const f: number[] = []; return f();', token: 'f()', name: 'f', what: '配列の字面', ts: NOT_CALLABLE },
  '物の字面': { body: 'const f = { a: 1 }; return f();', token: 'f()', name: 'f', what: '物の字面', ts: NOT_CALLABLE },
  '空の物': { body: 'const f = {}; return f();', token: 'f()', name: 'f', what: '物の字面', ts: NOT_CALLABLE },
  '型を書いた const': { body: 'const f: number = 1; return f();', token: 'f()', name: 'f', what: '数の字面', ts: NOT_CALLABLE },
  '引数を付けて呼ぶ': { body: 'const f = 1; return f(2, 3);', token: 'f(2', name: 'f', what: '数の字面', ts: NOT_CALLABLE },
  '別名': { body: 'const f = 1; const g = f; return g();', token: 'g()', name: 'g', what: '数の字面', ts: NOT_CALLABLE },
  '別名の別名': { body: 'const f = "a"; const g = f; const h = g; return h();', token: 'h()', name: 'h', what: '文字列の字面', ts: NOT_CALLABLE },
  '入れ子のブロックから呼ぶ': { body: 'const f = 1; if (f === 1) { return f(); } return 0;', token: 'f()', name: 'f', what: '数の字面', ts: NOT_CALLABLE },
  'arrow の中から呼ぶ': { body: 'const f = [1]; const h = () => f(); return h;', token: 'f()', name: 'f', what: '配列の字面', ts: NOT_CALLABLE },
  '直下の const (型あり)': { top: 'const F: number = 1;\n', body: 'return F();', token: 'F()', name: 'F', what: '数の字面', ts: NOT_CALLABLE },
  '直下の const (型なし)': { top: 'const F = "a";\n', body: 'return F();', token: 'F()', name: 'F', what: '文字列の字面', ts: NOT_CALLABLE },
  '直下の物の const': { top: 'const F = { a: 1 };\n', body: 'return F();', token: 'F()', name: 'F', what: '物の字面', ts: NOT_CALLABLE },
  '直下の別名': { top: 'const F = 1;\nconst G = F;\n', body: 'return G();', token: 'G()', name: 'G', what: '数の字面', ts: NOT_CALLABLE },
  '直下の const を局所へ写して呼ぶ': { top: 'const F = [1];\n', body: 'const g = F; return g();', token: 'g()', name: 'g', what: '配列の字面', ts: NOT_CALLABLE },
};

/** 断る形 (字面をその場で呼ぶ): 本体・断りの場所を指す綴り (字面の頭)・字面の呼び名・TypeScript が付ける番号。 */
const REFUSED_DIRECT: Readonly<Record<string, readonly [string, string, string, readonly number[]]>> = {
  '数': ['return 1();', '1()', '数の字面', NOT_CALLABLE],
  '数 (引数つき)': ['return 1(2);', '1(2)', '数の字面', NOT_CALLABLE],
  '括った数': ['return (1)();', '1)()', '数の字面', NOT_CALLABLE],
  '文字列': ['return "a"();', '"a"()', '文字列の字面', NOT_CALLABLE],
  '正規表現': ['return /a/();', '/a/()', '正規表現の字面', NOT_CALLABLE],
  'true': ['return true();', 'true()', 'true の字面', NOT_CALLABLE],
  'false': ['return false();', 'false()', 'false の字面', NOT_CALLABLE],
  'null': ['return null();', 'null()', 'null の字面', [2721]],
  'undefined': ['return undefined();', 'undefined()', 'undefined の字面', [2722]],
  '配列': ['return [1]();', '[1]()', '配列の字面', NOT_CALLABLE],
  '物': ['return ({ a: 1 })();', '{ a: 1 })()', '物の字面', NOT_CALLABLE],
};

/** 受け取る形 (本体・引数・直下の宣言) —— 字面のメンバを呼ぶ形・読む形・内側のブロックで隠した同じ綴り (直下の名前は局所で隠せない)。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string, string]>> = {
  'arrow を置いた const を呼ぶ': ['const f = () => 1; return f();', '', ''],
  '数の const を読む': ['const f = 1; return f;', '', ''],
  '数の const を式に置く': ['const f = 1; return f + 1;', '', ''],
  '文字列の const のメソッドを呼ぶ': ['const s = "a"; return s.toUpperCase();', '', ''],
  '配列の const のメソッドを呼ぶ': ['const xs = [1]; return xs.map((x: number) => x);', '', ''],
  '物の const のメンバを呼ぶ': ['const o = { a: () => 1 }; return o.a();', '', ''],
  '直下の物の const のメンバを呼ぶ': ['return T.a();', '', 'const T = { a: () => 1 };\n'],
  '文字列の字面のメソッドを呼ぶ': ['return "a".toUpperCase();', '', ''],
  '配列の字面のメソッドを呼ぶ': ['return [1].map((x: number) => x);', '', ''],
  '正規表現の字面のメソッドを呼ぶ': ['return /a/.test("a");', '', ''],
  '外の数の const を、内側のブロックの arrow の const で隠して呼ぶ': ['const f = 1; if (f === 1) { const f = () => 2; return f(); } return 0;', '', ''],
};

/** 測って残した形 (Mamori は今も受け取り、TypeScript が断る): 本体・引数・直下の宣言・TypeScript が付ける番号。 */
const LEFT_TO_TSC: Readonly<Record<string, readonly [string, string, string, readonly number[]]>> = {
  'let に置いた数を呼ぶ': ['let f = 1; return f();', '', '', NOT_CALLABLE],
  'let を写した const を呼ぶ': ['let f = 1; const g = f; return g();', '', '', NOT_CALLABLE],
  // (0.65 · MG-105 で直した —— 型を数と宣言した名前を呼ぶ形は mamoriV65.test.ts へ) '直下の let を呼ぶ'
  // 演算の結果 (`const f = -1; f()` / `const f = 1 + 1; f()`) は 0.59 (MG-099) で検査器が断るようになった —— `mamoriV59.test.ts` が数える。
  // 字面どうしの条件の式 (`c ? 1 : 2`) を置いて呼ぶ形は 0.60 (MG-100) が断る —— mamoriV60.test.ts。枝が数の名前の形は今も残る。
  '条件の式 (枝が数の名前) を置いた const を呼ぶ': ['const f = c ? 1 : n; return f();', 'c: boolean, n: number', '', NOT_CALLABLE],
  // (0.65 · MG-105 で直した —— 型を数と宣言した名前を呼ぶ形は mamoriV65.test.ts へ) '数の引数を呼ぶ'
  // (0.65 · MG-105 で直した —— 型を数と宣言した名前を呼ぶ形は mamoriV65.test.ts へ) '数の引数を写した const を呼ぶ'
  '配列の字面の要素を呼ぶ': ['const f = [1][0]; return f();', '', '', NOT_CALLABLE],
  '文字列の字面の length を呼ぶ': ['return "a".length();', '', '', NOT_CALLABLE],
};

describe('Mamori 0.58: 字面を置いた const と、字面そのものを呼ばせない (MG-098)', () => {
  it('★ 字面を置いた const を呼ぶ形を、場所と全文つきで断る (局所・別名・直下)', () => {
    for (const [name, form] of Object.entries(REFUSED_CONST)) {
      const source = fn(form.body, '', form.top);
      expect(compile(source), name).toEqual([at(source, form.token, PLACED(form.name, form.what))]);
    }
  });

  it('★ 字面をその場で呼ぶ形を、場所と全文つきで断る', () => {
    for (const [name, [body, token, what]] of Object.entries(REFUSED_DIRECT)) {
      const source = fn(body);
      expect(compile(source), name).toEqual([at(source, token, DIRECT(what))]);
    }
  });

  it('断る形は、TypeScript も断る (守りが 2 層になった —— 0.57 までは tsc の 1 層)', () => {
    const texts: Record<string, string> = {};
    for (const [name, form] of Object.entries(REFUSED_CONST)) texts[`const: ${name}`] = tsFn(form.body, '', form.top);
    for (const [name, [body]] of Object.entries(REFUSED_DIRECT)) texts[`direct: ${name}`] = tsFn(body);
    const codes = tsCodesByName(texts);
    for (const [name, form] of Object.entries(REFUSED_CONST)) expect(codes[`const: ${name}`], name).toEqual(form.ts);
    for (const [name, [, , , expected]] of Object.entries(REFUSED_DIRECT)) expect(codes[`direct: ${name}`], name).toEqual(expected);
  });

  it('★ 別の Mamori の module から `use` で引いた字面の const も呼べない (0.57 と同じ表で運ぶ)', () => {
    const call = 'export fn t() -> unknown {\n  return F();\n}\n';
    const m0 = (head: string, body = call): { path: string; source: string } => mod('m0', head + body);
    const cases: readonly [string, Files, string, string][] = [
      ['数', [mod('m1', 'export const F: number = 1;\n'), m0('use { F } from "./m1";\n')], 'F()', PLACED('F', '数の字面')],
      ['物', [mod('m1', 'export const F = { a: 1 };\n'), m0('use { F } from "./m1";\n')], 'F()', PLACED('F', '物の字面')],
      ['別名を付けて引く', [mod('m1', 'export const G = "a";\n'), m0('use { G alias F } from "./m1";\n')], 'F()', PLACED('F', '文字列の字面')],
      [
        '3 つの module をまたぐ別名',
        [mod('m2', 'export const A = [1];\n'), mod('m1', 'use { A } from "./m2";\nexport const B = A;\n'), m0('use { B alias F } from "./m1";\n')],
        'F()',
        PLACED('F', '配列の字面'),
      ],
      [
        '引いた名前を局所の const へ写して呼ぶ',
        [mod('m1', 'export const F = null;\n'), m0('use { F } from "./m1";\n', 'export fn t() -> unknown {\n  const g = F;\n  return g();\n}\n')],
        'g()',
        PLACED('g', 'null の字面'),
      ],
    ];
    for (const [name, files, token, message] of cases) {
      const last = files[files.length - 1]!;
      expect(diagnose(files), name).toEqual([at(last.source, token, message)]);
    }
    // 引いた物の const のメンバを呼ぶ形は、今までどおり受け取る。
    expect(diagnose([mod('m1', 'export const T = { a: () => 1 };\n'), mod('m0', 'use { T } from "./m1";\nexport fn t() -> unknown {\n  return T.a();\n}\n')])).toEqual([]);
  });

  it('断りは呼び出し 1 つにつき 1 回だけ —— 引数と字面の中身の検めも、今までどおり 1 回だけ通る', () => {
    const nested = fn('const f = 1; return f(f());');
    expect(compile(nested)).toEqual([
      `${FILE}:2:23: ${PLACED('f', '数の字面')}`,
      `${FILE}:2:25: ${PLACED('f', '数の字面')}`,
    ]);
    const arr = fn('return [nope]();');
    expect(compile(arr)).toEqual([at(arr, '[nope]', DIRECT('配列の字面')), at(arr, 'nope', UNDECLARED('nope'))]);
    const obj = fn('return ({ a: nope })();');
    expect(compile(obj)).toEqual([at(obj, '{ a: nope', DIRECT('物の字面')), at(obj, 'nope', UNDECLARED('nope'))]);
    const args = fn('return 1(nope);');
    expect(compile(args)).toEqual([at(args, '1(nope', DIRECT('数の字面')), at(args, 'nope', UNDECLARED('nope'))]);
  });

  it('対照: 字面のメンバを呼ぶ形・読む形・呼べる値で隠した同じ綴りは、今までどおり受け取る', () => {
    for (const [name, [body, params, top]] of Object.entries(ACCEPTED)) {
      expect(compile(fn(body, params, top)), name).toEqual([]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params, top]]) => [name, tsFn(body, params, top)])));
    for (const name of Object.keys(ACCEPTED)) expect(codes[name], name).toEqual([]);
  });

  it('対照 (測って残した形): let・式の結果・型で数と分かる名前を呼ぶ形は、Mamori は今も受け取り、TypeScript が断る', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(LEFT_TO_TSC).map(([name, [body, params, top]]) => [name, tsFn(body, params, top)])));
    for (const [name, [body, params, top, expected]] of Object.entries(LEFT_TO_TSC)) {
      expect(compile(fn(body, params, top)), name).toEqual([]);
      expect(codes[name], name).toEqual(expected);
    }
  });
});
