import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compileProject, formatDiagnostic } from '../compile';

/*
 * **Mamori 0.68 —— `??` / `&&` を越える「偽で null でない項」を数える** (2026-12-01 · MG-108 · 穴ではなく、守りの層を広げる周)。
 *
 * 0.67 は呼ぶ形の結果の型 (TypeScript が付ける和) に関数にならない項が確かに混ざる形を断ったが、`&&` の左辺の偽の部分と `??` の左辺の
 * null でない部分について「偽で null でない項」(`0` / `""` / `false` / `0n`) を持たなかった。そのため
 * - `((n && g) ?? h)()` (`n: number`) —— `n && g` は 0 を残し、0 は null でないので `??` を越える —— を受け取り、
 * - `((a ?? 1) && g)()` (`a: number`) —— `a ?? 1` は a を返し、その 0 は偽なので `&&` で残る —— を受け取っていた (どちらも tsc は 2349)。
 * さらに `??` の結果が偽になり得ることを数えなかったので、`((a ?? 1) || u)()` (u は any) で右辺の u を和に入れず、
 * **TypeScript が通す形を断っていた** (0.67 の誤り —— 差分の検査の母集団が `??` の左辺と型の分からない右辺の組を持っていなかった)。
 *
 * 0.68 は `CallParts` に `ncFalsyNonNull` を足す。偽の値は関数にならないので、入れば関数にならない項でもある:
 * - `&&` は左辺の偽で null でない項を残す (null でない項として `??` を越える)。
 * - `??` は左辺の偽で null でない項を残す (偽の項として `&&` で残り、`||` の右辺を和に入れる)。
 * - `||` は左辺の偽の項を除く。条件の式は両枝の和。
 * 字面 (`0` / `""` / `false`)・演算の結果 (数・真偽)・関数にならない型と宣言した名前 (`number` / `string` / `boolean` / `bigint` / `false` / 0 の字面の型) が持つ。
 * `true | null` は持たない (偽の項は null だけ —— `((t && g) ?? h)()` は呼べる)。
 */

type Files = readonly { readonly path: string; readonly source: string }[];
const FILE = 'src/x/m0.mamori';
function diagnose(files: Files): string[] {
  const r = compileProject(files);
  return r.ok ? [] : r.diagnostics.map(formatDiagnostic);
}
const compile = (source: string): string[] => diagnose([{ path: FILE, source }]);

/** 関数 1 つの本体に文を置いた Mamori の module。 */
const fn = (body: string, params = ''): string => `export fn t(${params}) -> unknown {\n  ${body}\n}\n`;
/** 同じ形の TypeScript。 */
const tsFn = (body: string, params = ''): string => `export function t(${params}): unknown { ${body} }`;

/** `token` が**最後に**現れる場所 (行:桁) を付けた断り。 */
function at(source: string, token: string, message: string): string {
  const i = source.lastIndexOf(token);
  expect(i, `${token} が ${JSON.stringify(source)} に無い`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, i).split('\n');
  return `${FILE}:${before.length}:${(before[before.length - 1] ?? '').length + 1}: ${message}`;
}

/** TypeScript (厳格モード・本物の lib = ES2022 + DOM) が、綴りごとに付ける診断の番号。1 回の program に全部の綴りを入れて測る。 */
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

/** 「呼べない」と TypeScript が言う番号: 呼べない型 (2349)・null かもしれない (2721)・undefined かもしれない (2722)。 */
const TS_UNCALLABLE: readonly number[] = [2349, 2721, 2722];


const MIXED = (op: string): string => `[M6] 関数にならない値が混ざる \`${op}\` の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`;
const MIXED_COND = '[M6] 関数にならない値が混ざる条件の式の結果は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)';
const G = 'g: () => number, h: () => number';
const U = 'const u = JSON.parse("1");\n  ';

/** 0.68 で断る形 —— [本体, 引数, 断りの場所の綴り (最後の出現), 演算子]。TypeScript はどれも 2349。 */
const REFUSED: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '?? の左辺が、数の名前と関数の && (0 が残る)': ['return ((n && g) ?? h)();', `${G}, n: number`, '?? h', '??'],
  '?? の左辺が、文字列の名前と関数の && ("" が残る)': ['return ((s && g) ?? h)();', `${G}, s: string`, '?? h', '??'],
  '?? の左辺が、真偽の名前と関数の && (false が残る)': ['return ((b && g) ?? h)();', `${G}, b: boolean`, '?? h', '??'],
  '?? の左辺が、bigint の名前と関数の && (0n が残る)': ['return ((z && g) ?? h)();', `${G}, z: bigint`, '?? h', '??'],
  '?? の左辺が、0 | null の名前と関数の && (0 が残る)': ['return ((m && g) ?? h)();', `${G}, m: 0 | null`, '?? h', '??'],
  '?? の左辺が、演算の結果と関数の && (0 が残る)': ['return (((a + 1) && g) ?? h)();', `${G}, a: number`, '?? h', '??'],
  '&& の左辺が、数の名前を左辺に持つ ?? (0 が残る)': ['return ((a ?? 1) && g)();', `${G}, a: number`, '&& g', '&&'],
  '&& の左辺が、数か null の名前を左辺に持つ ?? (0 が残る)': ['return ((nn ?? 1) && g)();', `${G}, nn: number | null`, '&& g', '&&'],
  '&& の左辺が、"" の字面を右辺に持つ ?? (左辺が数か null)': ['return ((nn ?? "") && g)();', `${G}, nn: number | null`, '&& g', '&&'],
  '&& の左辺が、偽の項を残す && を左辺に持つ ??': ['return (((n && g) ?? h) && g)();', `${G}, n: number`, '&& g', '&&'],
  '?? の左辺が、他方の枝に偽の項を残す && を持つ条件の式': ['return ((c ? g : (n && g)) ?? h)();', `${G}, c: boolean, n: number`, '?? h', '??'],
  '?? の左辺が、一方の枝に偽の項を残す && を持つ条件の式': ['return ((c ? (n && g) : g) ?? h)();', `${G}, c: boolean, n: number`, '?? h', '??'],
  '|| の右辺が数で、左辺が 0 か null の名前を左辺に持つ ?? (0 が残り偽になり得るので右辺が和に入る)': ['return ((m ?? g) || 1)();', `${G}, m: 0 | null`, '|| 1', '||'],
};

/**
 * 偽の項が null / undefined だけの形 —— 偽で null でない項の印 (`ncFalsyNonNull`) は立たず、偽になり得る項の印 (`ncFalsy`) だけが運ぶ。
 * 0.67 から断っている形だが、0.68 で印を足したので、`ncFalsy` が要ることをここで留める。[本体, 引数, 断りの場所, 断り]。TypeScript は 2721 / 2722。
 */
const REFUSED_NULLISH: Readonly<Record<string, readonly [string, string, string, string]>> = {
  '条件の一方の枝が null で、他方が関数': ['return (c ? null : g)();', `${G}, c: boolean`, '?', MIXED_COND],
  '条件の他方の枝が undefined で、一方が関数': ['return (c ? g : undefined)();', `${G}, c: boolean`, '?', MIXED_COND],
  '&& の左辺が、null か関数の条件の式 (null が残る)': ['return ((c ? null : g) && h)();', `${G}, c: boolean`, '&& h', MIXED('&&')],
};

/** 対照 —— TypeScript も呼ぶ形を断らない。[本体, 引数]。 */
const ACCEPTED: Readonly<Record<string, readonly [string, string]>> = {
  // true | null の偽の項は null だけ —— && で残っても ?? が除く。
  '?? の左辺が、true | null の名前と関数の &&': ['return ((tn && g) ?? h)();', `${G}, tn: true | null`],
  '&& の左辺が、true | null の名前を左辺に持つ ?? (偽の項が無い)': ['return ((tn ?? 1) && g)();', `${G}, tn: true | null`],
  '?? の左辺が、null の名前と関数の && (null は ?? が除く)': ['return ((x && g) ?? h)();', `${G}, x: null`],
  // "" は ?? を越えるが || が除く。
  '|| の左辺が、"" か null の条件の式を左辺に持つ ??': ['return (((c ? "" : null) ?? g) || h)();', `${G}, c: boolean`],
  // 0.67 の誤り —— ?? の結果は偽になり得るので、|| の右辺の u (any) が和に入り、和は any になる。
  '|| の右辺が型の分からない名前で、左辺が数を左辺に持つ ?? (0.67 は断っていた)': [`${U}return ((a ?? 1) || u)();`, `${G}, a: number`],
  '|| の右辺が型の分からない名前で、左辺が 0 か null の名前を左辺に持つ ??': [`${U}return ((m ?? 0) || u)();`, `${G}, m: 0 | null`],
  '&& の右辺が型の分からない名前で、左辺が数を左辺に持つ ??': [`${U}return ((a ?? 1) && u)();`, `${G}, a: number`],
  '?? の右辺が型の分からない名前で、左辺が && (null になり得る)': [`${U}return ((m && g) ?? u)();`, `${G}, m: 0 | null`],
  // || は左辺の偽の項 (0 も) を除く —— 偽で null でない項は || を越えない。
  '|| の左辺が、数の名前と関数の && (0 は || が除く)': ['return ((n && g) || h)();', `${G}, n: number`],
  // 必ず真の項だけの && は偽の項を残さない。
  '?? の左辺が、関数と関数の &&': ['return ((g && h) ?? 1)();', G],
};

/** 差分の母集団 —— `??` / `&&` / `||` を 2 段に入れ子にし、型の分からない名前 (u) を辺に置く形を厚くする。 */
const LEAVES: readonly string[] = [
  'g', 'h', 'u', 'a', 'n', 'm', 's', 'b', 'z', 'tn', 'x', '0', '1', '""', '"a"', 'null', 'false', 'a + 1',
  'a ?? 1', 'n ?? 0', 'm ?? 0', 'n && g', 'm && g', 's && g', 'tn && g', 'a ?? u', 'u ?? 0', 'c ? 0 : g', 'c ? null : g', 'g && 0',
];
const SHAPES: readonly string[] = [
  '((X) || u)()', '((X) && u)()', '((X) ?? u)()', '((X) || g)()', '((X) && g)()', '((X) ?? g)()',
  '(((X) ?? h) && g)()', '(((X) && g) ?? h)()', '(((X) ?? 0) || u)()', '(((X) && 0) ?? u)()', '(((X) ?? h) || u)()',
];
const DIFF_PARAMS = 'g: () => number, h: () => number, a: number, c: boolean, n: number | null, m: 0 | null, s: string, b: boolean, z: bigint, tn: true | null, x: null';

describe('Mamori 0.68: ?? / && を越える偽で null でない項を数える (MG-108)', () => {
  it('★ 偽で null でない項が ?? / && を越えて和に混ざる形を、場所と全文つきで断る', () => {
    for (const [name, [body, params, token, op]] of Object.entries(REFUSED)) {
      const src = fn(body, params);
      expect(compile(src), name).toEqual([at(src, token, MIXED(op))]);
    }
  });

  it('断る形はどれも、TypeScript も 2349 で「呼べない」と言う', () => {
    const codes = tsCodesByName(Object.fromEntries(Object.entries(REFUSED).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const name of Object.keys(REFUSED)) expect(codes[name], name).toContain(2349);
  });

  it('★ 偽の項が null / undefined だけの形は、偽になり得る項として断る (TypeScript は 2721 / 2722)', () => {
    for (const [name, [body, params, token, message]] of Object.entries(REFUSED_NULLISH)) {
      const src = fn(body, params);
      expect(compile(src), name).toEqual([at(src, token, message)]);
    }
    const codes = tsCodesByName(Object.fromEntries(Object.entries(REFUSED_NULLISH).map(([name, [body, params]]) => [name, tsFn(body, params)])));
    for (const name of Object.keys(REFUSED_NULLISH)) expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(true);
  });

  it('★ 対照: 偽の項が null だけの形・|| が除く形・型の分からない項が入り得る形は受け取る (TypeScript も呼ぶ形を断らない)', () => {
    for (const [name, [body, params]] of Object.entries(ACCEPTED)) expect(compile(fn(body, params)), name).toEqual([]);
    const codes = tsCodesByName(Object.fromEntries(Object.entries(ACCEPTED).map(([name, [body, params]]) => [name, tsFn(body.replaceAll('\n', ' '), params)])));
    for (const name of Object.keys(ACCEPTED)) expect((codes[name] ?? []).some((c) => TS_UNCALLABLE.includes(c)), `${name}: ${JSON.stringify(codes[name])}`).toBe(false);
  });

  it('★ 差分: ?? / && を入れ子にし型の分からない名前を辺に置いた母集団で、Mamori が断る形は TypeScript もすべて「呼べない」と言う', () => {
    const forms = LEAVES.flatMap((x) => SHAPES.map((sh) => sh.replaceAll('X', x)));
    const refusedByMamori = forms.filter((f) => compile(fn(`${U}return ${f};`, DIFF_PARAMS)).some((d) => d.includes('呼べません')));
    const codes = tsCodesByName(Object.fromEntries(refusedByMamori.map((f) => [f, tsFn(`const u = JSON.parse("1"); return ${f};`, DIFF_PARAMS)])));
    const falseRefusals = refusedByMamori.filter((f) => !(codes[f] ?? []).some((c) => TS_UNCALLABLE.includes(c)));
    expect(falseRefusals).toEqual([]);
    // 走査が空虚でない床: 母集団 (30 × 11 = 330 形) のうち、断る形と受け取る形の両方が十分に在る。
    expect(forms.length).toBe(LEAVES.length * SHAPES.length);
    expect(refusedByMamori.length).toBeGreaterThanOrEqual(80);
    expect(forms.length - refusedByMamori.length).toBeGreaterThanOrEqual(80);
  });
});
