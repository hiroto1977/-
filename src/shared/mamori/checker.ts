/**
 * Mamori の検査器 —— **来歴の規則** (2026-10-30 · パス 560 · threat: T-221)。言語の仕様は `docs/MAMORI.md`。
 *
 * 型の正しさ (null の絞り込み・メンバの在否・戻り値の型) は、変換した TypeScript を `tsc` が検査する。
 * ここが見るのは TypeScript には書けない (書けても型を剥がす 1 行で外れる) 規則だけである:
 *
 * | 規則 | 中身 |
 * | --- | --- |
 * | M1 印は gate で作る | `mint K(…)` は `gate fn` の中にだけ置け、その関数の戻り値の型が `K` を名乗る |
 * | M2 危ない口は sink で呼ぶ | `extern sink` で宣言した値は `sink fn` の中でだけ参照できる |
 * | M3 sink の行き先は印 | `sink fn` の**第 1 引数 (行き先)** の型は宣言した印の型 1 つ (素の `string` を行き先に受ける sink を作れない)。2 つ目からは送る中身で、型は問わない (パス 560 で「全部の引数」から精密にした —— 書き出しの sink は本文を受ける) |
 * | M4 印の型の引数には印つきの値だけ | 印の型を受ける関数 (sink も gate も) へは、印を持つ値しか渡せない —— 文字列の字面・素の引数・外の値は断る |
 * | M5 印つきの変数を素の値で上書きしない | `let u = 関門(x); u = '…';` の形 (印の洗浄) を断る |
 * | M6 外の名前は宣言する | 使ってよい外の名前は `use` / `extern` で宣言した物と、副作用の判断を持たない組み込み (`URL` / `Set` ほか) だけ。`window` / `fetch` / `process` / `require` / `globalThis` は宣言しなければ使えない |
 * | (構文) 役割は 1 つ | 1 つの関数が gate と sink を兼ねられない —— 関数の頭に書ける役割は 1 語だけで、sink が印を作れば M1、gate が危ない口を呼べば M2 が断る (印を作る所と危ない口を呼ぶ所を同じにすると、関門の検査を飛ばして呼べる) |
 *
 * 誤りは全部集めて返す (構文と違い、来歴の誤りは互いに独立なので並べて見せる価値がある)。
 */
import type { Expr, Item, Module, Param, Pos, Stmt, TypeRef } from './ast';

export interface MamoriDiagnostic {
  readonly file: string;
  readonly line: number;
  readonly col: number;
  /** M0 は構文の誤り (字句・構文の段で止まった)。 */
  readonly rule: 'M0' | 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7';
  readonly message: string;
}

/** 宣言しなくても使える組み込み。**副作用の判断を持たない物だけ** —— 網・記憶・OS へ届く物は入れない。 */
export const PURE_GLOBALS: ReadonlySet<string> = new Set([
  'URL', 'Set', 'Map', 'Promise', 'Number', 'String', 'Boolean', 'Math', 'JSON', 'Object', 'Array', 'Error', 'RegExp', 'TypeError', 'RangeError',
]);

/**
 * 組み込みの `Object` で使ってよいメンバ (2026-10-30 · パス 563 · threat: T-224)。
 *
 * `Object` は「副作用の判断を持たない」として宣言なしで使えたが、**メンバの半分はそうではない** ——
 * `Object.setPrototypeOf(Object.getPrototypeOf(''), null)` は文字列の組み込みメソッドをアプリ全体で消し、
 * `Object.defineProperty(…)` / `Object.assign(…)` は既にある値を書き換える。どれも 0.1 で書けた。
 * 読むだけ・凍らせるだけのメンバに絞り、`Object` を値として持ち出す形 (`const o = Object;`) も断る
 * (持ち出すと、この表を名前の別名で迂回できる)。
 */
/**
 * `extern pure global` にできない host の名前 (0.11 · T-249)。
 *
 * `extern pure global window;` と宣言すると `window` は副作用の判断を持たない値として**どこでも**使え、`window.open(生の文字列)` /
 * DOM へ文字列を書く口や `return window;` が通った (危ない口を `extern sink` で宣言して sink 関数に閉じ込める M2 を、宣言の
 * 綴りを `pure` にするだけで外せた)。ここに挙げた名前は網・記憶・移動・DOM・コードの口を**メンバとして持つ**ので、`pure` では宣言できない:
 * 口として使うなら `extern sink global`、値を読むだけなら型の戻しだけを持つ小さな関数を `extern pure { … } from "./host"` で読む。
 */
export const SINK_BEARING_GLOBALS: ReadonlySet<string> = new Set([
  'window', 'document', 'globalThis', 'self', 'top', 'parent', 'frames', 'navigator', 'location', 'history',
  'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'process', 'require', 'fetch', 'XMLHttpRequest', 'WebSocket',
  'EventSource', 'Worker', 'SharedWorker', 'ServiceWorker', 'BroadcastChannel', 'Function', 'Reflect', 'Proxy', 'WebAssembly',
]);

/**
 * `extern pure global` で宣言してよい名前の**許可表** (0.12.1 · T-252)。
 *
 * 0.11 の `SINK_BEARING_GLOBALS` は**禁止表**だったので、表に無い口 (`open` / `setTimeout` / `postMessage` / `alert` / `Image` /
 * `Notification` / `Blob` / `structuredClone` / `Buffer` / `console` ほか) は `pure` と宣言すれば sink を経ずに使えた。
 * 禁止表は host の名前を全部知らないと穴が残るので、**副作用の判断を持たない値と関数だけ**を許可表で挙げる。
 * 口として使う名前は `extern sink global`、値を読むだけなら型の戻しだけの小さな host 関数を `extern pure { … } from "./host"` で読む。
 */
export const PURE_GLOBAL_ALLOWED: ReadonlySet<string> = new Set([
  'Date', 'isNaN', 'isFinite', 'parseInt', 'parseFloat', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI',
]);

/**
 * 機能を持つ外の module (`pure` で読めない物)。非相対の `use` は自動で `pure` になり、OS の窓を開ける口を M2〜M4 を経ずに呼べた (T-252)。コードの実行・OS の窓・プロセス・網を持つ module は
 * `extern sink { … } from "…"` で宣言し、sink 関数の中に閉じ込める。ファイル・パスの module は M7 の台帳が見る (別の門)。
 */
export const CAPABILITY_MODULES: ReadonlySet<string> = new Set(
  ['electron', 'child' + '_process', 'vm', 'worker_threads', 'cluster', 'net', 'tls', 'dgram', 'http', 'http2', 'https', 'dns', 'module', 'repl', 'inspector', 'v8', 'process'].flatMap((m) => [m, `node:${m}`]),
);

/** 片方の値をそのまま返す論理演算子 (`a ?? b` `a || b` `a && b`)。inert の値を運ぶ (0.17 · T-257)。 */
const LOGICAL_OPS: ReadonlySet<string> = new Set(['??', '||', '&&']);
/** 引数を受けても結果が数・文字列・真偽の値だけになる組み込みの関数 (inert の値を引数に渡してよい —— 結果は呼べる値にならない)。 */
/**
 * 呼ぶと**受け手の配列そのものを書き換える**メソッド (0.18 · T-258)。受け手が「この関数の中で作った入れ物」でなければ、
 * モジュール直下の許可リストや他のモジュールから渡された配列を、別の関数から書き換えられる。
 */
const MUTATING_METHODS: ReadonlySet<string> = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);

/**
 * **値として持ち出せない**メソッドの名前 (0.34 · T-265)。呼ぶ形 (`a.push(v)` / `m.set(k, v)`) でしか書けない。
 *
 * 受け手を書き換えるメソッドを値として取り出すと、**受け手 (this) を呼ぶ側が選べる**: 組み込みの呼び戻しの第 2 引数 (thisArg) へ
 * 渡す形 `["evil"].forEach(tmp.add, 読むだけの集まり)` は、`.call` を断っても残る。`tsc` はメソッドの this を検めないので、
 * 「書き換える相手は自分で作った配列だけ」(T-258) と「読むだけの表は Readonly の型で名乗る」(T-264) の両方を迂回した。
 * 配列を書き換える 9 つに、Map / Set / URLSearchParams の書き換え (`set` / `add` / `delete` / `clear` / `append`) を足した表。
 */
const CALL_ONLY_METHODS: ReadonlySet<string> = new Set([...MUTATING_METHODS, 'set', 'add', 'delete', 'clear', 'append']);

/**
 * 書けないメンバの名前 (0.34 · T-265 / T-266)。呼ぶ形でも値としても書けない。
 *
 * - `call` / `apply` / `bind` —— **受け手 (this) を呼ぶ側が選ぶ**口。`tmp.push.call(共有の配列, x)` は「書き換える相手は自分で作った配列だけ」(T-258) を、
 *   `tmp.set.call(読むだけの表, k, v)` は「読むだけの表は Readonly の型で名乗れば tsc が断る」(T-264) を素通りした (`tsc` はメソッドの this を検めない)。
 * - `compile` —— 正規表現を**その場で別の式へ作り替える**古いメソッド。`SAFE.compile(".*")` 1 行で、その正規表現を読むすべての関門の答えが変わる
 *   (引数で受けた・`use` で引いた正規表現でも同じ)。
 *
 * 構文の表 (`FORBIDDEN_MEMBERS` · parser) ではなくここ (M6) に置くのは、共有の状態を書き換える道の規則だから (T-258 / T-264 と同じ段)。
 */
const BORROWING_MEMBERS: ReadonlyMap<string, string> = new Map([
  ['call', '受け手 (this) を呼ぶ側が選べるので、`tmp.push.call(共有の配列, x)` / `tmp.set.call(読むだけの表, k, v)` で、書き換えの検め (T-258 / T-264) を迂回できます'],
  ['apply', '`.call` と同じく、受け手 (this) を呼ぶ側が選べる口です'],
  ['bind', '受け手 (this) を縛った関数を作れるので、`.call` と同じ迂回になります'],
  ['compile', '正規表現をその場で別の式へ作り替える古いメソッドで、共有の正規表現を読む関門の判定を書き換えられます'],
]);

/**
 * 正規表現を引数に取る文字列のメソッド (0.34 · T-266)。**共有の g の正規表現を渡せるのはここだけ** —— どれも正規表現の
 * 状態 (`lastIndex`) を読まない (`replace` / `match` は先頭で 0 に戻し、`split` / `matchAll` は写しを作り、`search` は戻す)。
 */
const REGEX_ARG_METHODS: ReadonlySet<string> = new Set(['replace', 'replaceAll', 'match', 'matchAll', 'split', 'search']);

/**
 * モジュール直下の const に置けない、書き換えるメソッドを持つ組み込み (0.34 · T-267)。`new Date(0)` / `new URL(…)` を直下の const に置くと、
 * どの関数からも `.setTime(…)` / `.searchParams.set(…)` で書き換えられ、それを読む別の関数 (期限・行き先の判定) の答えが変わる。
 * Map / Set (T-264) と違って読むだけの型が無いので、型を書いても断る —— 使う関数の中で作る。
 */
const SHARED_MUTABLE_OBJECTS: ReadonlySet<string | null> = new Set(['Date', 'URL']);

/**
 * 受け手の入れ物・日付を書き換えるメソッドか (0.34 · T-267)。**型を書いていないモジュール直下の const** はこれの受け手にできない ——
 * T-264 は初期値の式の中の `new Map(…)` しか見ないので、関数が返した入れ物 (`const T = make();`・`const T = (() => new Map())();`) は
 * 型なしのまま書き換えられた (0.33 が「残した物 ①」とした形)。書き換える状態は型で名乗らせる (`const T: Map<…> = new Map();`)。
 * 0.37 (T-274) から、この module の関数が返した物を置いた直下の const は名前そのものが読めない —— この規則が見るのは、host (`extern pure`) の関数が返した物と、直下で作った入れ物である。
 */
function isSharedWriteMethod(prop: string): boolean {
  return ['set', 'add', 'delete', 'clear', 'append'].includes(prop) || /^set[A-Z]/.test(prop);
}

/** 正規表現の字面の flag (`/a/gi` → `gi`)。 */
function regexFlags(raw: string): string {
  return raw.slice(raw.lastIndexOf('/') + 1);
}

/**
 * 初期値の式そのものが正規表現なら、その flag。正規表現でなければ undefined、flag が字面で分からなければ null
 * (`new RegExp(p, flags)` の第 2 引数が文字列の字面でない)。第 2 引数が無い `new RegExp(…)` は flag を持たない
 * (第 1 引数に正規表現の字面を置いた形は、その字面を別に検める)。
 */
function regexInitFlags(init: Expr): string | null | undefined {
  if (init.kind === 'regex') return regexFlags(init.raw);
  if (init.kind !== 'new' || identName(init.callee) !== 'RegExp') return undefined;
  const flags = init.args[1];
  if (flags === undefined) return '';
  // 逃がしを含む字面 (`"\\u0067"` = g) は綴りから flag を読めないので、分からない側へ倒す。
  return flags.kind === 'string' && !flags.raw.includes('\\') ? flags.raw : null;
}

/** 初期値が **g の付いた正規表現そのもの**か (名前で追う共有の正規表現 · 0.34 · T-266)。y の付く物・flag の分からない物は直下に置けない (別に断る)。 */
function isGlobalRegexInit(init: Expr): boolean {
  const flags = regexInitFlags(init);
  return typeof flags === 'string' && flags.includes('g') && !flags.includes('y');
}

/**
 * 書き換えるメソッドを持つ組み込みの入れ物 (0.33 · T-264)。モジュール直下の const を**型を書かずに**これで始めると、
 * `tsc` は書き換えられる型 (`Map<…>` / `Set<…>`) を推論する —— どの関数からも `.set` / `.add` / `.delete` / `.clear` が通り、
 * その表を読む別の関数 (関門・上限) の判定が変わる。配列の側は 0.18 (T-258) が受け手で断るが、Map / Set は
 * 「正当に書き換える状態」(進行中の処理の表) も在るので、受け手ではなく**宣言**で分ける: 型を書かせる。
 * 読むだけの表は `ReadonlyMap<…>` / `ReadonlySet<…>`、書き換える状態は `Map<…>` / `Set<…>` と名乗る。
 * ★ 0.34 まで「読むだけの表の書き換えは `tsc` が断る」としていたが、その型は絞り込み (`instanceof Map`・型述語) と
 * any への洗い (`Object.values`・`catch` の理由) で外れた (T-268)。0.35 からは Mamori 自身が、読むだけの表の名前を
 * 読む位置にしか書かせない (下の `TABLE_READ_MEMBERS` と `isReadonlyTableConst`)。
 * `WeakMap` / `WeakSet` は載せない —— 宣言なしで使える組み込みではなく、pure でも宣言できないので、Mamori では作れない (M6)。
 */
const SHARED_COLLECTIONS: ReadonlySet<string | null> = new Set(['Map', 'Set']);
/**
 * 読むだけの表の名前を書ける、メンバの位置 (0.35 · T-268)。どれも表を書き換えず、表そのものを別の場所へ渡さない。
 * `forEach` は載せない —— 呼び戻しの第 3 引数が表そのものなので、そこから持ち出せる。回すなら `for (const e of 表)`。
 */
const TABLE_READ_MEMBERS: ReadonlySet<string> = new Set(['get', 'has', 'size', 'keys', 'values', 'entries']);

/**
 * 型の綴りが読むだけの表 (`ReadonlyMap` / `ReadonlySet`) を名指しするか (0.35 · T-268)。
 * 読むだけの型を守るのは生成物の `tsc` だけで、`tsc` の型は絞り込み (`x instanceof Map`・型述語) と any (`Object.values` の結果・
 * `Array.isArray` の後・Promise の `catch` の引数) で外れる。そう名乗った名前は、Mamori の側で**読む位置にしか書けない**ことにする。
 */
function namesReadonlyTable(t: TypeRef | null): boolean {
  return t !== null && (t.names.includes('ReadonlyMap') || t.names.includes('ReadonlySet'));
}

/**
 * モジュール直下の const が読むだけの表か (0.35 · T-268)。型が `ReadonlyMap` / `ReadonlySet` を名指しするか、
 * 初期値そのものが `new Map(…)` / `new Set(…)` で、型の頭が `Map<` / `Set<` (書き換える状態) でないとき ——
 * 型の別名 (`type Table = ReadonlyMap<…>`) や合併で名乗った表も、読むだけの側へ倒す (失敗は閉じる向き)。
 */
function isReadonlyTableConst(type: TypeRef | null, init: Expr): boolean {
  if (namesReadonlyTable(type)) return true;
  return type !== null && init.kind === 'new' && SHARED_COLLECTIONS.has(identName(init.callee)) && !/^(?:Map|Set)</.test(type.text);
}
const SCALAR_GLOBAL_FNS: ReadonlySet<string> = new Set(['Number', 'String', 'Boolean']);
/** 結果が数・文字列・真偽の値だけになる組み込みのメンバの呼び出し (`Math.max(xs[i], 0)` `Object.hasOwn(o, xs[k])`)。 */
const SCALAR_BUILTIN_OBJECTS: ReadonlySet<string> = new Set(['Math', 'Number']);
const SCALAR_BUILTIN_MEMBER_CALLS: ReadonlySet<string> = new Set(['Object.hasOwn', 'Array.isArray', 'JSON.stringify']);
export const OBJECT_MEMBERS: ReadonlySet<string> = new Set(['hasOwn', 'keys', 'values', 'entries', 'fromEntries', 'freeze', 'isFrozen']);

/**
 * 組み込みのうち、**共有の状態を持つ**ので使えるメンバを絞る物 (2026-10-31 · パス 571 · threat: T-232 · 0.4)。
 *
 * `PURE_GLOBALS` は「副作用の判断を持たない」と名乗るが、**名前ではなくメンバ**が判断を持つ物が 3 組あった:
 *
 * - `RegExp` の旧式の静的な欄 (`RegExp.$1` ほか `$2`〜`$9`・`lastMatch`・`lastParen`・`leftContext`・`rightContext`・`input`・`$_`):
 *   **同じ realm のどのモジュールでも、最後に走った正規表現の一致と入力を返す**。資格情報の入口や伏字が走らせた
 *   正規表現の一致 (= 秘密そのもの) を、`use` も `extern` も無い Mamori のモジュールが読めた。M6 は
 *   「宣言していない外の値へ届かない」と言うのに、これは**名前を経由しない読み**だった。
 * - `Error` / `TypeError` / `RangeError` の `captureStackTrace` / `stackTraceLimit` / `prepareStackTrace`:
 *   渡された物へ欄を書く・全モジュールの例外の積み方を変える。
 * - `URL.createObjectURL` / `revokeObjectURL`: 他のモジュールが作った blob の URL を失効させる (全 realm で共有)。
 *
 * この 3 組は**構築する形** (`new RegExp(…)` / `new Error(…)` / `new URL(…)`) 以外では使えず、メンバは絞る。
 * 値として持ち出す形 (`const r = RegExp;`) も断る (持ち出すと、この表を別名で迂回できる)。
 */
export const BUILTIN_MEMBERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Object', OBJECT_MEMBERS],
  ['RegExp', new Set<string>()],
  ['Error', new Set<string>()],
  ['TypeError', new Set<string>()],
  ['RangeError', new Set<string>()],
  ['URL', new Set(['canParse', 'parse'])],
]);

/** `new X(…)` / `X(…)` の形でだけ名前で使える組み込み (`Object` は構築する形も無い)。 */
/** ビット演算 (0.10 · MG-009)。結果は常に数 (または BigInt) で、文字列も印も運ばない —— 添字の鍵に使ってよい「数と分かる式」に入る。 */
const BITWISE_OPS: ReadonlySet<string> = new Set(['|', '^', '&', '<<', '>>', '>>>']);
const CONSTRUCTIBLE: ReadonlySet<string | null> = new Set(['RegExp', 'Error', 'TypeError', 'RangeError', 'URL']);

/**
 * 組み込みのうち、**呼ぶ形・構築する形のどちらかが実行時に必ず投げる**物 (0.51 · MG-091)。
 *
 * - 名前空間 (`Math` / `JSON`): 構築子でも関数でもない —— `new Math()` も `Math()` も `TypeError` を投げる。使えるのはメンバだけ。
 * - 構築するだけの物 (`Promise` / `Map` / `Set` / `URL`): `new` を付けずに呼ぶと `TypeError` を投げる。
 *
 * 0.50 までの検査器はどれも受け取り、生成物を `tsc` が断っていた (2351 / 2349 / 2348 —— 守りが `tsc` の 1 層)。
 * 表に無い組み込み (`Number` / `String` / `Boolean` / `Array` / `RegExp` / `Error` ほか) は、呼ぶ形も構築する形も動く。
 * 鍵は `identName` の結果 (名前でなければ null) で引く —— 表は null を持たないので当たらない。
 */
const NAMESPACE_BUILTINS: ReadonlySet<string | null> = new Set(['Math', 'JSON']);
const NEW_ONLY_BUILTINS: ReadonlySet<string | null> = new Set(['Promise', 'Map', 'Set', 'URL']);

/**
 * 組み込みの**値の欄** (関数でないメンバ) —— 呼ぶ形 (`Math.PI()` / `Number.EPSILON()` / `Array.length()`) は実行時に必ず投げる (0.54 · MG-094)。
 *
 * 0.53 までの検査器は、組み込みのメンバを直に呼ぶ形をどの欄でも受け取り、生成物を `tsc` が断っていた (2349 —— 守りが `tsc` の 1 層)。
 * 載せるのは、メンバを絞っていない組み込み (`BUILTIN_MEMBERS` に無い物) の、`.` で書ける値の欄だけ:
 * `Math` / `Number` の定数と、関数である組み込みの `length` / `name`。`JSON` に値の欄は無い。読む形 (`Math.PI` / `Math.PI.toFixed(2)`) は今までどおり。
 * 表と実物 (検査を回す実行環境の組み込み) の一致は `mamoriV54.test.ts` が両方向に数える。
 * 鍵は `identName` の結果 (名前でなければ null)、欄は呼ぶ側のメンバの名前 (メンバでなければ null) で引く —— 表は null を持たないので当たらない。
 */
const FUNCTION_VALUE_FIELDS: readonly string[] = ['length', 'name'];
export const BUILTIN_VALUE_FIELDS: ReadonlyMap<string | null, ReadonlySet<string | null>> = new Map<string | null, ReadonlySet<string | null>>([
  ['Math', new Set(['E', 'LN10', 'LN2', 'LOG10E', 'LOG2E', 'PI', 'SQRT1_2', 'SQRT2'])],
  ['Number', new Set(['EPSILON', 'MAX_SAFE_INTEGER', 'MAX_VALUE', 'MIN_SAFE_INTEGER', 'MIN_VALUE', 'NaN', 'NEGATIVE_INFINITY', 'POSITIVE_INFINITY', ...FUNCTION_VALUE_FIELDS])],
  ...['Set', 'Map', 'Promise', 'String', 'Boolean', 'Array'].map((n): [string, ReadonlySet<string | null>] => [n, new Set(FUNCTION_VALUE_FIELDS)]),
]);
/** 宣言しなくても使える組み込みの名前 (`identName` の結果をそのまま引ける型で持つ —— 中身は `PURE_GLOBALS`)。 */
const ANY_BUILTIN: ReadonlySet<string | null> = PURE_GLOBALS;
/**
 * 関数の値の欄の名前 (`length` / `name`) —— 呼ぶ側のメンバの名前 (メンバでなければ null) でそのまま引ける型で持つ (0.55 · MG-095)。
 *
 * 組み込みから `.` だけで 2 段以上辿った先 (`Math.max.length` / `Math.max.name.length` / `Number.MAX_VALUE.toFixed.name`) は、
 * 関数・数・文字列のどれかで、その `length` / `name` は数・文字列 (か、無い) —— 呼ぶ形は実行時に必ず投げる。
 * 0.54 が見たのは組み込みの名前の直下の欄だけで、2 段目からは受け取り、生成物を `tsc` が断っていた (2349 / 2339)。
 * 実物 (検査を回す実行環境の組み込み) に、呼べる `length` / `name` が辿った先に無いことは `mamoriV55.test.ts` が数える。
 */
const FUNCTION_VALUE_FIELD_NAMES: ReadonlySet<string | null> = new Set(FUNCTION_VALUE_FIELDS);
/** `.` だけで辿る連なり (`a.b.c`) の頭の式。頭が名前でない連なり (呼び出し・添字・字面から始まる) は、その式をそのまま返す。 */
function memberChainHead(e: Expr): Expr {
  let cur = e;
  while (cur.kind === 'member') cur = cur.object;
  return cur;
}

/** 組み込みの値の欄を読む式の中身: 辿った先か (0.55)・頭の組み込みの名前・読んだ欄。 */
interface ValueFieldRead {
  readonly deep: boolean;
  readonly root: string | null;
  readonly field: string;
}

/**
 * 式が、隠れていない組み込みの**値の欄**を読む形か —— 呼ぶ形 (0.54 / 0.55)・const へ写す形 (0.56)・module をまたいで運ぶ表 (0.57) が、同じ 1 つの判定を読む。
 * 直下の欄 (`Math.PI` / `Array.length`) は表 `BUILTIN_VALUE_FIELDS`、`.` で 2 段以上辿った先は `length` / `name` だけ (`Math.max.length`)。
 * `hidden` は「連なりの頭を、この module の名前が隠しているか」—— 隠した同じ綴りは組み込みではないので、数えない。
 */
function builtinValueFieldOf(e: Expr, hidden: (head: Expr) => boolean): ValueFieldRead | undefined {
  if (e.kind !== 'member') return undefined;
  const head = memberChainHead(e);
  if (hidden(head)) return undefined;
  const root = identName(head);
  if (BUILTIN_VALUE_FIELDS.get(identName(e.object))?.has(e.prop) === true) return { deep: false, root, field: e.prop };
  return e.object.kind === 'member' && ANY_BUILTIN.has(root) && FUNCTION_VALUE_FIELD_NAMES.has(e.prop) ? { deep: true, root, field: e.prop } : undefined;
}

/** 写した元の綴り (断りの文に置く): 直下の欄は `Math.PI`、辿った先は `Math から辿った先の .length`。 */
function valueFieldText(read: ValueFieldRead): string {
  return read.deep ? `${read.root} から辿った先の .${read.field}` : `${read.root}.${read.field}`;
}

/** 字面の種類の呼び名 (0.58 · MG-098) —— 式の種類でそのまま引く。どれも関数ではないので、呼ぶ形は実行時に必ず投げる。 */
const LITERAL_KIND_TEXT: ReadonlyMap<string, string> = new Map([
  ['number', '数の字面'],
  ['string', '文字列の字面'],
  ['regex', '正規表現の字面'],
  ['array', '配列の字面'],
  ['object', '物の字面'],
]);
/** 式が字面なら、その呼び名 (`数の字面` / `null の字面` / `配列の字面`)。字面でなければ undefined (0.58 · MG-098)。 */
function literalText(e: Expr): string | undefined {
  return e.kind === 'literal' ? `${e.value} の字面` : LITERAL_KIND_TEXT.get(e.kind);
}

/**
 * 結果が関数にならない演算子 (0.59 · MG-099) —— 単項の `!` / `-` / `~` / `typeof` と、算術・比べ・ビット・`instanceof` / `in` の 2 項。
 * どれも結果は真偽・数 (bigint)・文字列で、呼ぶ形は実行時に必ず投げる。**載せない**のは、辺の値をそのまま返す `??` / `||` / `&&` と、
 * 待った先の値になる `await` —— どちらも関数を返し得る (`(a ?? b)()` は正しい形)。条件の式 (`c ? a : b`) は演算子の節ではないので、ここへ来ない。
 * (辺・枝が関数でないと分かる `??` / `||` / `&&` / 条件の式は、`callFacts` が別に答える · 0.60 · MG-100)
 * 表に無い綴り (これから足す演算子) は「分からない」側へ倒れ、今までどおり通す (断るのは、関数にならないと分かっている物だけ)。
 */
const PRIMITIVE_RESULT_OPS: ReadonlySet<string | undefined> = new Set([
  '!', '-', '~', 'typeof',
  '|', '^', '&',
  '===', '!==',
  '<', '>', '<=', '>=', 'instanceof', 'in',
  '<<', '>>', '>>>',
  '+', '*', '/', '%',
]);
/** 式が、関数にならない演算の結果なら、その呼び名 (`\`-\` の結果`)。そうでなければ undefined (0.59 · MG-099)。 */
function operatorResultText(e: Expr): string | undefined {
  // Stryker disable next-line ConditionalExpression: 型の絞り込みのためだけに在る —— 演算子の節でない式は op を持たず、下の PRIMITIVE_RESULT_OPS.has(undefined) が false を返す (等価)。単項・2 項のどちらも数えることは mamoriV59.test.ts が演算子ごとに見る
  const op = e.kind === 'unary' || e.kind === 'binary' ? e.op : undefined;
  return PRIMITIVE_RESULT_OPS.has(op) ? `\`${op}\` の結果` : undefined;
}
/**
 * 関数にならない型の 1 項 (0.65 · MG-105) —— 型の語 (`number` / `string` / `boolean` / `bigint` / `symbol` / `null` / `undefined` / `void`)・
 * `true` / `false`・数の字面の型 (`1` / `-1` / `0x10` / `1.5` —— 型の綴りは字句を空白で繋ぐので、`-1` は `- 1` と運ばれる)・文字列の字面の型 (`"a"` / `'a'`)。
 * 型の語は名前にできない (0.38 · T-275) ので、この綴りは必ずその型を指す。
 */
const PRIMITIVE_TYPE_ATOM = String.raw`(?:number|string|boolean|bigint|symbol|null|undefined|void|true|false|(?:-\s*)?(?:0[xXoObB][0-9a-fA-F_]+|[0-9][0-9_]*(?:\.[0-9_]+)?)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')`;
const PRIMITIVE_TYPE = new RegExp(String.raw`^\s*\|?\s*${PRIMITIVE_TYPE_ATOM}(?:\s*\|\s*${PRIMITIVE_TYPE_ATOM})*\s*$`);
/**
 * 宣言した型が、どの項も関数にならない型の和なら、その綴り (0.65 · MG-105) —— `number` / `string | null` / `"a" | "b"` / `boolean | undefined`。
 * この型と宣言した名前を呼ぶ形は、型の上で必ず誤り (TypeScript は 2349 / 2721 / 2722 で断る)。型を書いていない名前・
 * 項のどれかが名前・関数の型・括弧・配列・物の型なら undefined (分からない —— 今までどおり通す)。
 */
function primitiveTypeText(type: TypeRef | null): string | undefined {
  // 型の綴りは字句を繋いで作るので、前後に空白を持たない (`.trim()` は要らない —— 変異検査が教えた等価な形)。
  return type !== null && PRIMITIVE_TYPE.test(type.text) ? type.text : undefined;
}
/**
 * 引数の宣言した型の、関数にならない型の綴り (0.83 · MG-123)。省ける引数 (`n?: true`) は渡さないと `undefined` になるので、TypeScript と同じく
 * `true | undefined` と読む —— `(n && g)()` は省いたときに undefined を呼ぶ (TypeScript は 2722 で断る)。項に `undefined` か `void` が既に在れば足さない (void は undefined を含む · 0.84)。
 */
function paramPrimitiveText(type: TypeRef | null, optional: boolean): string | undefined {
  const text = primitiveTypeText(type);
  // `void` は undefined を含むので足さない (0.84 · MG-124 —— `n?: void` の断りが `void | undefined` と名乗らない)。
  if (text === undefined || !optional || text.match(PRIMITIVE_TYPE_ATOMS)!.some((atom) => atom === 'undefined' || atom === 'void')) return text;
  return `${text} | undefined`;
}
/**
 * 宣言した型の束縛の欄 (0.70 · MG-110) —— 関数にならない型の綴り (`declaredPrimitive`) と、和の型なら初期値で絞ることの印と絞った型 (const だけ)。
 * 型を書いていない・関数にならない型でない名前は何も持たない。
 */
function declaredPrimitiveOf(type: TypeRef | null, init: Expr | null, mutable: boolean): Pick<Binding, 'declaredPrimitive' | 'narrowsByInit' | 'narrowedPrimitive'> {
  const declaredPrimitive = primitiveTypeText(type);
  if (declaredPrimitive === undefined || !isUnionTypeText(declaredPrimitive)) return { declaredPrimitive };
  // const は必ず初期値を持つ (構文解析器が断る) ので、`mutable` でなければ init は null にならない。
  return { declaredPrimitive, narrowsByInit: true, narrowedPrimitive: mutable ? undefined : narrowedByInit(declaredPrimitive, init!) };
}
/**
 * 型を書かずに字面を置いた const に、TypeScript が付ける型の綴り (0.69 · MG-109) —— `const n = 1;` は `1`・`const s = "a";` は `"a"`・
 * `const t = true;` は `true`・`const z = null;` は `null`・`const n = -1;` は `-1` (数の字面に直に付けた `-` だけ —— `~0` / `-(-1)` は
 * TypeScript が `number` へ広げるので、ここでは分からない側へ倒す)。const は入れ直せず、絞り込んでもこの型は変わらない
 * (`if (n)` の中でも `1`) ので、型の絞り込みを追わずに読める。字面でない初期値・綴りに起こせない数 (`100000000000000000000000` は `1e+23`) は undefined。
 */
function literalTypeText(init: Expr): string | undefined {
  switch (init.kind) {
    case 'literal':
      return init.value;
    case 'string':
      return init.raw;
    case 'number':
    case 'unary': {
      if (init.kind === 'unary' && (init.op !== '-' || init.operand.kind !== 'number')) return undefined;
      const text = String(staticNumber(init));
      return PRIMITIVE_TYPE.test(text) ? text : undefined;
    }
  }
  return undefined;
}
/**
 * `typeof x` の結果に TypeScript が付ける型 (0.71 · MG-111) —— 8 つの文字列の字面の和。どの項も空でない文字列なので、必ず真で null にならない。
 */
const TYPEOF_RESULT_TYPE = '"string" | "number" | "bigint" | "boolean" | "symbol" | "undefined" | "object" | "function"';
/** 結果が数 (相手が bigint なら bigint) になる演算子 (0.71) —— 単項の `-` / `~` と、`+` を除く算術・ビットの 2 項。相手が `any` でも結果は数。 */
const NUMERIC_RESULT_OPS: ReadonlySet<string> = new Set(['-', '~', '|', '^', '&', '<<', '>>', '>>>', '*', '/', '%']);
/** 結果が真偽になる演算子 (0.71) —— 比べと `instanceof` / `in`。TypeScript は比べを畳まない (`1 < 2` も `boolean`)。 */
const BOOLEAN_RESULT_OPS: ReadonlySet<string> = new Set(['===', '!==', '<', '>', '<=', '>=', 'instanceof', 'in']);
/**
 * 型を書かずに演算の結果を置いた const に、TypeScript が付ける型の綴り (0.71 · MG-111) —— `const n = ~0;` / `const n = a - b;` は `number` (bigint かもしれない)、
 * `const b = a < c;` は `boolean`、`const t = typeof a;` は文字列の字面の和。TypeScript は演算の結果を**値ではなく型で**読む (`~0` は -1 だが型は `number` ——
 * 0 かもしれない) ので、辺・枝に置いた名前もこの型で読む。**答えない**演算子: `!` (相手の型で `true` / `false` / `boolean` に分かれる —— `![]` は `false`)・
 * `+` (相手が `any` なら `any`・文字列なら `string`)・辺の値を返す `??` / `||` / `&&`・`await`。数の字面に直に付けた `-` は字面の型
 * (`literalTypeText` —— 綴りに起こせない `-100000000000000000000000` も TypeScript は字面の型で読むので、ここでは答えない)。
 */
function operatorResultType(init: Expr): string | undefined {
  // Stryker disable next-line ConditionalExpression: 型の絞り込みのためだけに在る —— 演算子の節でない式は op を持たず、下の比べと 2 つの表の has(undefined) はどれも false を返す (等価)。単項・2 項のどちらも数えることは mamoriV71.test.ts が演算子ごとに見る
  if (init.kind !== 'unary' && init.kind !== 'binary') return undefined;
  if (init.op === 'typeof') return TYPEOF_RESULT_TYPE;
  if (BOOLEAN_RESULT_OPS.has(init.op)) return 'boolean';
  if (init.kind === 'unary' && init.op === '-' && init.operand.kind === 'number') return undefined;
  return NUMERIC_RESULT_OPS.has(init.op) ? 'number | bigint' : undefined;
}
/** 型を書いていない const の、名前でない初期値から TypeScript が付ける関数にならない型の綴り —— 字面 (0.69) か、演算の結果 (0.71)。 */
function untypedInitType(init: Expr): string | undefined {
  return literalTypeText(init) ?? operatorResultType(init);
}
/**
 * 型を書かずに初期値を置いた局所の let に、TypeScript が付ける関数にならない型の綴り (0.72 · MG-112) —— let は字面の型を広げる:
 * `let n = 1;` / `let n = -1;` は `number`・`let s = "a";` は `string`。演算の結果は const と同じ (`let n = ~0;` / `let n = a - b;` は数・
 * `let t = typeof a;` は文字列の字面の和 —— typeof の型は広がらない)。どれも和ではないか、どの項も同じ真偽なので、入れ直し・絞り込みで
 * 読み方が変わらない (`n = 0` の後も `number`)。**答えない**初期値: `true` / `false` と比べの結果 (`boolean` は入れた値で絞られる ——
 * `let t = false; (t || g)()` を TypeScript は通す)・`null` / `undefined` (型は入れた値で育つ)・名前 (写した元の型を広げる規則が要る)・`!` / `+`。
 */
function untypedLetType(init: Expr): string | undefined {
  if (init.kind === 'string') return 'string';
  if (init.kind === 'number' || (init.kind === 'unary' && init.op === '-' && init.operand.kind === 'number')) return 'number';
  const result = operatorResultType(init);
  return result === 'boolean' ? undefined : result;
}
/**
 * 宣言した型が和か (0.70 · MG-110) —— 項が 2 つ以上か、`boolean` (= `true | false`) を含む。TypeScript は、和の型と宣言した変数を
 * 初期値で絞る (`const b: boolean = true;` の後の b は `true`・`const T: number | null = null;` の後の T は `null`)。
 */
function isUnionTypeText(type: string): boolean {
  const atoms = type.match(PRIMITIVE_TYPE_ATOMS)!;
  return atoms.length > 1 || atoms[0] === 'boolean';
}
/**
 * 和の型と宣言した const を初期値で絞った型の綴り (0.70 · MG-110) —— 宣言した型の項のうち、初期値の字面の型が入る項だけを残す
 * (`number | null` に `0` を入れれば `number`・`null` を入れれば `null`・`boolean` に `true` を入れれば `true`)。
 * 初期値が字面でない・どの項にも入らない (TypeScript は宣言を断る) なら undefined (分からない —— 断らずに tsc に任せる)。
 */
function narrowedByInit(type: string, init: Expr): string | undefined {
  const lit = literalTypeText(init);
  if (lit === undefined) return undefined;
  const kept = type.match(PRIMITIVE_TYPE_ATOMS)!.flatMap((a) => (a === 'boolean' ? ['true', 'false'] : [a])).filter((a) => literalFits(lit, a));
  // Stryker disable next-line StringLiteral: 区切りの綴りは、この綴りを読む primitiveNameFacts が項を 1 つずつ正規表現で拾うので答えを変えない (数の項どうしが繋がる `1 | 2` → `12` は、1 つの字面の型が 2 つの数の項に入ることが無いので起こらない —— 等価)
  return kept.length === 0 ? undefined : kept.join(' | ');
}
/** 字面の型の綴り (`literalTypeText` の返り値) が、型の 1 項に入るか (0.70) —— 同じ綴り・`undefined` は `void` へ・文字列は `string` へ・数は `number` と同じ値の数の項へ。 */
function literalFits(lit: string, atom: string): boolean {
  if (lit === atom || (lit === 'undefined' && atom === 'void')) return true;
  const quote = lit.charAt(0);
  if (quote === '"' || quote === "'") return atom === 'string';
  const v = Number(lit);
  // 字面の型の残りは数 (`literalTypeText` は数を String(…) で綴る) と true / false / null / undefined —— 後の 4 つは Number が NaN か数を返しても、上の同じ綴りの比べが先に答える。
  return !Number.isNaN(v) && (atom === 'number' || Number(atom.replaceAll(' ', '').replaceAll('_', '')) === v);
}
/**
 * 名前の型を引く表 (0.66 · MG-106 / 0.73 · MG-113)。`callFacts` は束縛の表を持たないので、呼ぶ側がこれを渡す。
 * - `typeOf`: 名前の型の綴り (`primitiveTypeText` が返した物) を引く。関数にならない型・関数の型と宣言されていなければ undefined (「分からない」側 —— 0.65 までと同じ)。
 * - `narrowedBy`: 条件 `test` を通った先 (条件の式の枝) で、TypeScript が型を絞り込み得る名前 (0.73) —— 条件に現れる名前と、
 *   そこに現れる const の初期値に現れる名前 (TypeScript は条件に置いた const を、初期値の条件として読む)。
 */
interface NameTypes {
  readonly typeOf: (name: string) => NameType | undefined;
  readonly narrowedBy: (test: Expr) => ReadonlySet<string>;
}
/**
 * 絞り込まれ得る名前の型 (0.73 · MG-113) —— 関数にならない型は「分からない」側へ倒し、関数の型はそのまま返す。
 * 関数の型は絞っても関数のまま (か、どこへも届かない `never` —— 呼ぶ形は TypeScript が断る) なので、隠す理由が無い。
 * 関数にならない型は、絞ると真偽・null かどうかが変わる (`number` が `0` に・`boolean` が `true` に・`number | null` が `null` に)。
 */
function narrowedType(type: NameType | undefined): NameType | undefined {
  return type === 'callable' ? type : undefined;
}
/**
 * 条件 `test` を通った先で読む表 (0.73 · MG-113) —— 絞り込まれ得る名前を「分からない」側へ倒す (`narrowedType`)。
 * TypeScript は条件の式の枝の中で名前の型を絞る (`a === 0 ? (a || g) : g` の枝の `a` は `0` —— `0 || g` は g) ので、宣言した型のまま読むと、
 * TypeScript が通す形まで断る (0.67 から在った誤り)。絞った後の型は追わない —— 隠すだけなら、断る形が減るだけで済む (減った分は tsc が断る)。
 */
function afterTest(types: NameTypes, test: Expr): NameTypes {
  const hidden = types.narrowedBy(test);
  return { typeOf: (name) => (hidden.has(name) ? narrowedType(types.typeOf(name)) : types.typeOf(name)), narrowedBy: types.narrowedBy };
}
/** 絞り込み得る名前が無い (0.73 · MG-113)。 */
const NO_NAMES: ReadonlySet<string> = new Set<string>();
/**
 * 構文木の中に現れる名前 (`ident`) を `out` へ足す (0.73 · MG-113) —— 条件が絞り込み得る名前の母集団。式の種類を並べずに、節の欄を全部辿る:
 * 種類を並べると、式の種類を足した日にその中の名前が黙って落ちる (落ちると、TypeScript が通す形を断る側へ倒れる)。
 * 足し過ぎる側 (arrow の本体の中の名前も拾う) は、断る形が減るだけで済む。
 */
function exprNames(node: unknown, out: Set<string>): void {
  if (typeof node !== 'object' || node === null) return;
  // `kind` が ident の節は名前の式だけで、名前は必ず文字列。
  const n = node as { readonly kind?: unknown; readonly name: string };
  if (n.kind === 'ident') out.add(n.name);
  for (const v of Object.values(node)) exprNames(v, out);
}
/**
 * 構文木の中の、**呼ぶ相手でない所**に現れる名前を `out` へ足す (0.76 · MG-116)。名前を直に呼ぶ形 (`h2(a)`) の `h2` は数えない —— 呼ぶだけでは、
 * その名前の型は絞られない。渡す・比べる・写す・構築する形 (`isP(h2)` / `h2 === g` / `const q = h2;` / `new h2()`) は数える
 * (渡した先が型の述語なら、その名前は別の関数の型へ絞られ得る —— `if (isP(hs)) { if (hs(a)) { a(); } }` を TypeScript は通す · 実測)。
 */
function valueNames(node: unknown, out: Set<string>): void {
  if (typeof node !== 'object' || node === null) return;
  const e = node as Expr;
  if (e.kind === 'ident') out.add(e.name);
  const called = e.kind === 'call' && e.callee.kind === 'ident' ? e.callee : null;
  for (const v of Object.values(node)) if (v !== called) valueNames(v, out);
}
/** 名前から `.` だけで辿る連なりの綴り (`Math.max.length`)。頭が名前でない連なり (呼び出し・添字・字面から始まる) は null。`?.` と `.` は同じ綴りに畳む。 */
function memberChainText(e: Expr): string | null {
  if (e.kind === 'ident') return e.name;
  if (e.kind !== 'member') return null;
  const object = memberChainText(e.object);
  return object === null ? null : `${object}.${e.prop}`;
}
/**
 * 呼び出しに渡した式 `node` (引数・呼ぶ相手) の中の名前を `names` へ、名前から `.` だけで辿る連なりの綴りを `chains` へ足す (0.74 · MG-114 / 0.75 · MG-115)。
 * 型の述語 (`(v: unknown) => v is () => number`) と asserts の関数は、渡した名前・連なりを**関数の型へも**絞れる
 * (`if (isF(a)) { a(); }` の a は `number & (() => number)`、`if (isF(Math.PI)) { Math.PI(); }` も TypeScript は通す · 実測)。
 * 絞られるのは渡した連なりそのものだけ (`isF(Math.E)` は `Math.PI` を絞らない) なので、連なりは綴りで持つ。足すのはいちばん長い所だけ
 * (`Math.max.length` の手前の `Math.max` は足さない)。名前だけの式の綴り (`a`) も `chains` に入るが、引く側 (`mayBeChainNarrowed`) が答えを変えるのは
 * 値の欄を読む連なりだけ —— 名前の絞り込みは `names` の側が持つ。
 * **数えるのは、渡した式そのものが名前か連なりのときだけ** (0.76 · MG-116) —— 演算・配列・条件の式・呼び出しの結果を渡しても、TypeScript は中の名前を絞らない
 * (`isF(a + 0)` / `isF(c ? a : a)` / `isF([a])` の後の `a()` は TypeScript も断る · 実測)。入れ子の呼び出しに渡した式は、その呼び出しの決まり (`callNarrowed`) で数える
 * (`isF(h2(a))` の a は h2 に渡した値で、isF は絞らない · 実測)。
 */
function passedRefs(e: Expr, names: Set<string>, chains: Set<string | null>): void {
  const text = memberChainText(e);
  if (text === null) return;
  chains.add(text);
  // 連なりの中の名前は頭の 1 つだけ (`Math.PI` の `Math`)。
  exprNames(e, names);
}
/**
 * 名前の型について綴りで分かること —— 関数にならない型と宣言した名前はその綴り (0.66)・関数の型と分かる名前は callable (0.67 · MG-107 ——
 * このモジュールの fn・関数の型 (`( … ) => …`) を書いた引数と変数・矢印を置いた型の無い const)。
 * 型を書かずに字面を置いた const (0.69 · MG-109 —— `const n = 1;`) は、TypeScript が付ける字面の型 (`1`) を primitive に持つ。
 */
type NameType = { readonly primitive: string } | 'callable' | { readonly mixed: MixedType };
/**
 * 関数の型と関数にならない型が混ざる和と宣言した名前の読み (0.82 · MG-122) —— `rf: R | F` / `fn0: F | null` / 省ける引数 `opt?: F` (`F | undefined`)。
 * `text` は断りの文に置く宣言の綴り (省ける引数は `| undefined` を足す)、`facts` は辺・枝に置いたときの読み (関数の項と、関数にならない項の和)、
 * `atoms` は関数にならない項だけの和の綴り (0.85 · MG-125 —— 初期値で絞る const / let の `narrowedByInit` が読む)。
 */
interface MixedType {
  readonly text: string;
  readonly facts: CallFacts;
  readonly atoms: string;
}
/**
 * 関数の項と、関数にならない項 `atoms` の和の読み (0.82 · MG-122 の `declaredMixedOf` から出した —— 0.87 · MG-127 で、名前の初期値で一部の項だけが残った和にも使う)。
 * 関数の項は必ず真で null にならない —— 和の真偽が決まるのは、関数にならない項もどれも必ず真のとき (`F | "a"` / `F | true`)。
 */
function mixedOf(text: string, atoms: readonly string[]): MixedType {
  const atomsText = atoms.join(' | ');
  const primitive = primitiveNameFacts(atomsText);
  const facts: CallFacts = { nonFunction: undefined, solid: false, nullish: false, truthy: primitive.truthy === true ? true : undefined, parts: unionParts(CALLABLE_FACTS.parts, primitive.parts) };
  return { text, facts, atoms: atomsText };
}
/**
 * 関数の型を直に書いた綴り (`( … ) => 戻り`) を、引数の並びと戻りの綴りに分ける (0.67 · MG-107 / 0.76 · MG-116) —— 先頭の `(` に対応する `)` の直後が `=>`
 * (`( ) => number` / `( a : string ) => void`)。括った和 (`( ( ) => void ) | number`)・型の別名・総称の型は「分からない」(undefined)。
 * 引数の型の文字列の字面の中の括弧は数えない (字面は中身を空にして返す —— 戻りの `v is "a"` は `v is ''` になるが、どちらも文字列の字面の型)。
 */
function fnTypeSplit(type: TypeRef | null): { readonly params: string; readonly returns: string } | undefined {
  return type === null ? undefined : fnTypeTextSplit(type.text);
}
/** `fnTypeSplit` の綴りの側 (0.82 · MG-122) —— 和の項 1 つ (`( ) => number`) を読むのにも使う。 */
function fnTypeTextSplit(text: string): { readonly params: string; readonly returns: string } | undefined {
  // 引数の型の文字列の字面は中身を空にしてから括弧を数える (`(a: ")") => number` の `)` は対応に数えない)。
  const bare = text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "''");
  if (!bare.startsWith('(')) return undefined;
  let depth = 0;
  for (const [i, ch] of [...bare].entries()) {
    if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) {
      const rest = bare.slice(i + 1).trimStart();
      return rest.startsWith('=>') ? { params: bare.slice(1, i), returns: rest.slice(2).trimStart() } : undefined;
    }
  }
  // 到達しない —— 構文解析器は括弧の対応が取れた型の綴りしか作らないので、`(` で始まる綴りは必ずどこかで深さ 0 に戻る。
  return undefined;
}
/**
 * 関数の型の引数の並びの綴り (`v: unknown, m: Map<string, number>`) から、引数の名前を順に (0.76 · MG-116)。`this` の注釈は引数ではないので除く。
 * 括弧 (`( … )` / `[ … ]` / `{ … }` / `< … >`) の外の字だけを残してから `,` で切る —— `=>` の `>` は括弧を閉じない。
 */
function fnTypeParamNames(params: string): readonly (string | undefined)[] {
  let depth = 0;
  let outside = '';
  for (const [i, ch] of params.split('').entries()) {
    if ('([{<'.includes(ch)) depth++;
    else if (')]}'.includes(ch) || (ch === '>' && params[i - 1] !== '=')) depth--;
    else if (depth === 0) outside += ch;
  }
  return outside.split(',').map((param) => /[\w$]+/.exec(param)?.[0]).filter((name) => name !== 'this');
}
/** 関数の型の綴りのうち、呼んだときの絞り込みを読むのに要る所 (0.76 · MG-116) —— 引数の名前の並び (`this` の注釈は除く) と、戻りの綴り。 */
interface FnSpelling {
  readonly params: readonly (string | undefined)[];
  readonly returns: string;
}
/** 関数の型を直に書いた綴りの `FnSpelling`。関数の型を直に書いた綴りでなければ undefined (分からない)。 */
function fnSpellingOf(type: TypeRef | null): FnSpelling | undefined {
  const split = fnTypeSplit(type);
  return split === undefined ? undefined : { params: fnTypeParamNames(split.params), returns: split.returns };
}
/**
 * 呼んだときに効く型の述語・asserts (0.76 · MG-116 / 0.77 · MG-117) —— 関数の型の戻りの綴りから読む: 名指す相手 (`name`) と、絞る先の型の綴り
 * (`type` —— `asserts v` は絞る先を書かないので null)。効かない形は null:
 *  - 述語でない戻り (`number` / 型の別名 / 述語の関数を返す関数 `(v: number) => (v: unknown) => v is T` —— 綴りの途中の `v is …` は、この関数の述語ではない)
 *  - 文として呼んだ (`asStatement`) 型の述語 (文として呼んで絞るのは asserts だけ —— `isF(a); a();` も `isZ(a); (a || g)();` も TypeScript は断る · 実測)
 */
function calledPredicate(fn: FnSpelling, asStatement: boolean): { readonly name: string; readonly type: string | null } | null {
  // 1 つ目は `v is T` / `asserts v is T` (型の綴りは 1 行なので、`(.+)` は綴りの終わりまで取る)、2 つ目は絞る先を書かない `asserts v`。
  // どちらでもない 1 語 (`number` / 型の別名) は、述語ではなくただの戻りの型 —— 同じ名前の引数が在っても、何も絞らない。
  const m = /^(asserts )?([A-Za-z_$][\w$]*) is (.+)/.exec(fn.returns) ?? /^(asserts )([A-Za-z_$][\w$]*)/.exec(fn.returns);
  if (m === null || (asStatement && m[1] === undefined)) return null;
  return { name: m[2]!, type: m[3] ?? null };
}
/**
 * 呼んだときに、引数を**関数の型へ**絞り得る所 (0.76 · MG-116) —— 効く述語・asserts (`calledPredicate`) が名指した引数の位置。
 * 絞る先が関数にならない型 (`v is 0`) と、絞る先を書かない `asserts v` (真偽で絞るだけ —— 関数にならない型と同じに読む) は null
 * (どの引数も関数の型へは絞らない · 実測 —— 渡した名前を呼ぶ形は TypeScript も断る)。
 * 名指す相手が引数に無い (`this is T` —— 名前を直に呼ぶ形では何も絞らない · 実測) なら -1 (どの引数にも当たらない)。
 */
function narrowedParam(fn: FnSpelling, asStatement: boolean): number | null {
  const predicate = calledPredicate(fn, asStatement);
  return predicate === null || PRIMITIVE_TYPE.test(predicate.type ?? 'void') ? null : fn.params.indexOf(predicate.name);
}
/**
 * 呼んだときに、引数の型を (関数にならない型へも) 絞り得る所 (0.77 · MG-117) —— 効く述語・asserts (`calledPredicate`) が名指した引数の位置 (`at`)。
 *  - 型の述語 (`v is T`)・asserts (`asserts v is T`) → そこに渡した**名前そのもの**が T へ絞られる (`v is 0` は 0 へ)
 *  - `asserts v` → そこに渡した式を**条件として**読む (`asCondition` —— `chkT(a === 0);` の後の a は 0 · 実測)
 * 効く述語が無い呼び出し (述語でない戻り・文として呼んだ型の述語) は null —— どの引数も絞らない
 * (`if (h2(a) === 0) { (a || g)(); }` は TypeScript も断る · 実測)。名指す相手が引数に無い (`this is T`) なら `at` は -1。
 */
function narrowingOf(fn: FnSpelling, asStatement: boolean): { readonly at: number; readonly asCondition: boolean } | null {
  const predicate = calledPredicate(fn, asStatement);
  return predicate === null ? null : { at: fn.params.indexOf(predicate.name), asCondition: predicate.type === null };
}
const PRIMITIVE_TYPE_ATOMS = new RegExp(PRIMITIVE_TYPE_ATOM, 'g');
/** 型の綴りを、文字列の字面の外の `|` で切った項 (0.80 · MG-120) —— 字面の中の `|` は項の一部。 */
const UNION_ATOMS = /(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^|"'])+/g;
/** 型の綴りの字句 (0.82 · MG-122) —— 文字列の字面・`=>`・括弧・`|`・それ以外の並び。字面の中の括弧と `|` は字面の一部。 */
const TYPE_TOKENS = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|=>|[()[\]{}<>|]|[^"'()[\]{}<>|=]+|=/g;
/**
 * 型の綴りを、括弧の外の `|` で切った項 (0.82 · MG-122)。`( … )` / `[ … ]` / `{ … }` / `< … >` の中と、文字列の字面の中の `|` は切らない。
 * 括弧の外の `=>` の後ろは関数の型の戻りなので切らない —— `( ) => number | null` は「number | null を返す関数」1 項 (TypeScript の文法でも、
 * 関数の型を和の項にするには括弧で括る)。0.80 の `UNION_ATOMS` は字面の外の `|` で全部切る (関数にならない型を読むにはそれで足りる ——
 * 切った項に関数の型の切れ端が残れば、和は関数にならない型にならない) が、関数の項を数えるには足りない。
 */
function topLevelUnionTerms(text: string): string[] {
  const terms: string[] = [];
  let depth = 0;
  let current = '';
  let returns = false;
  // 型の綴りは空でない (字句を 1 つ以上繋いだ物) ので、字句は必ず 1 つ以上在る。
  for (const token of text.match(TYPE_TOKENS)!) {
    if ('([{<'.includes(token)) depth++;
    else if (')]}>'.includes(token)) depth--;
    else if (token === '=>' && depth === 0) returns = true;
    if (token === '|' && depth === 0 && !returns) {
      terms.push(current.trim());
      current = '';
    } else {
      current += token;
    }
  }
  terms.push(current.trim());
  // 和の先頭に書いた `|` は項を作らない (`| 'a' | 'b'`)。
  return terms.filter((t) => t !== '');
}
/**
 * 項の全体を括った括弧の中身 (`(() => number)` → `() => number`)。全体を括っていなければ undefined (0.82 · MG-122) —— 先頭の字句の深さが最初に 0 へ戻る所が、
 * 最後の字句のときだけ (`(a) => (b)` / `(a) & (b)` は手前で戻る・先頭が `(` でない項は先頭の字句で戻る)。
 * 型の綴りは括弧のすぐ内側に空白を持たない (構文解析器が `(` の後と `)` の前を詰めて写す) ので、中身を整えずに返す。
 */
function wholeParens(term: string): string | undefined {
  const tokens = term.match(TYPE_TOKENS)!;
  // 開きと閉じを別々に数える (1 つの深さを ±1 で動かす形は、符号を入れ替えても答えが同じ等価変異を持つ)。
  let opens = 0;
  let closes = 0;
  const close = tokens.findIndex((token) => {
    if (token === '(') opens += 1;
    if (token === ')') closes += 1;
    return opens === closes;
  });
  return close > 0 && close === tokens.length - 1 ? term.slice(1, -1) : undefined;
}
/** 関数にならない型の 1 項だけの綴りか (0.82 · MG-122)。 */
const PRIMITIVE_ATOM_ONLY = new RegExp(String.raw`^${PRIMITIVE_TYPE_ATOM}$`);
/** 項の真偽 (0.66) —— 必ず真の項 (`true` / 0 でない数の字面 / 空でない文字列の字面 / `symbol`)・必ず偽の項 (`false` / `null` / `undefined` / `void` / 0 / 空の文字列)・決まらない項 (`number` / `string` / `boolean` / `bigint`)。 */
function primitiveAtomTruthiness(atom: string): boolean | undefined {
  if (atom === 'true' || atom === 'symbol') return true;
  if (atom === 'false' || atom === 'null' || atom === 'undefined' || atom === 'void') return false;
  const quote = atom.charAt(0);
  if (quote === '"' || quote === "'") return atom.length > 2;
  // 残りは数の字面の型と、真偽が決まらない型の語 (`number` / `string` / `boolean` / `bigint`) —— 型の語は Number() が NaN を返すので undefined へ倒れる。
  const v = Number(atom.replaceAll(' ', '').replaceAll('_', ''));
  return Number.isNaN(v) ? undefined : v !== 0;
}
/**
 * 関数にならない型と宣言した名前について、綴りで分かること (0.66 · MG-106) —— 関数ではない・項に null / undefined / void が無ければ solid・
 * どの項も null / undefined / void なら必ず null・どの項も同じ真偽なら、その真偽。
 */
function primitiveNameFacts(type: string): CallFacts {
  // 型の綴りは PRIMITIVE_TYPE を通った物なので、項は必ず 1 つ以上在る。
  const atoms = type.match(PRIMITIVE_TYPE_ATOMS)!;
  const nullishAtom = (a: string): boolean => a === 'null' || a === 'undefined' || a === 'void';
  const truths = atoms.map(primitiveAtomTruthiness);
  const first = truths[0];
  const solid = !atoms.some(nullishAtom);
  const nullish = atoms.every(nullishAtom);
  const truthy = truths.every((t) => t === first) ? first : undefined;
  // 偽で null でない項 (0.68) —— null / undefined / void でなく、必ず真ではない項 (`number` の 0・`string` の ""・`false`・`0n`)。
  const falsyNonNull = atoms.some((a, i) => !nullishAtom(a) && truths[i] !== true);
  return { nonFunction: `型を \`${type}\` と宣言した名前`, solid, nullish, truthy, parts: knownParts(truthy, !solid, falsyNonNull) };
}
/**
 * 字面の真偽が綴りだけで決まるなら、その真偽 (0.61 · MG-101) —— 偽は `false` / `null` / `undefined` / 0 (`0` / `0.0` / `0x0`) / 空の文字列、
 * 真はそれ以外の字面 (0 でない数・空でない文字列・`true`・配列・物・正規表現)。字面でない式 (名前・呼び出し・演算の結果) は「分からない」(undefined)。
 */
function literalTruthiness(e: Expr): boolean | undefined {
  switch (e.kind) {
    case 'literal':
      return e.value === 'true';
    case 'number':
      // `_` を挟んだ綴り (`1_000`) は Number() が NaN を返すが、0 の綴りは `_` を持てない (`0_0` は字句が断る) ので、NaN は「0 でない」で正しい。
      return Number(e.raw) !== 0;
    case 'string':
      // raw は引用符ごとの綴り —— 空の文字列は引用符 2 字だけ。
      return e.raw.length > 2;
    case 'array':
    case 'object':
    case 'regex':
      return true;
  }
  return undefined;
}
/**
 * 数の字面と、それに付けた `-` / `~` の値が綴りだけで決まるなら、その値 (0.62 · MG-102) —— `-1` / `~0` / `-(-1)` / `~0xFFFFFFFF`。
 * 桁区切りの `_` は外してから読む (`~4_294_967_295` は 0 —— 外さないと NaN になり、`~NaN` は -1 で真偽が逆になる)。
 * 数の字面でない相手 (`-a` / `-"a"` / `~[1]`) は「分からない」(undefined)。
 */
function staticNumber(e: Expr): number | undefined {
  if (e.kind === 'number') return Number(e.raw.replaceAll('_', ''));
  if (e.kind !== 'unary') return undefined;
  const v = staticNumber(e.operand);
  if (v === undefined) return undefined;
  if (e.op === '-') return -v;
  return e.op === '~' ? ~v : undefined;
}
/** 式を呼ぶ形・`??` の左辺・`||` / `&&` の左辺・条件に置く形のために、綴りだけで分かること (0.63 · MG-103 / 0.64 · MG-104)。 */
interface CallFacts {
  /** 関数でないと分かるなら、その呼び名 (断りの文に置く)。分からなければ undefined。 */
  readonly nonFunction: string | undefined;
  /** null / undefined にも関数にもならないと分かるか —— `??` の左辺に置くと、結果は必ずこの式になる。 */
  readonly solid: boolean;
  /** 必ず null / undefined になると分かるか (0.64) —— `??` の左辺に置くと、結果は必ず右辺になる。 */
  readonly nullish: boolean;
  /** 真偽が綴りだけで決まるなら、その真偽 (0.62 は字面と単項だけ · 0.64 は辺・枝の値を返す形も)。分からなければ undefined。 */
  readonly truthy: boolean | undefined;
  /** 結果の型に入り得る項について分かること (0.67 · MG-107 —— `CallParts`)。 */
  readonly parts: CallParts;
}
/**
 * 式の結果の型 (TypeScript が付ける和) に入る項について、綴りで分かること (0.67 · MG-107)。TypeScript は条件の式の型を**両方の枝の和**とし
 * (条件の型で枝を絞らない)、`a || b` は左辺から必ず偽の項を除いた物と (左辺が偽になり得れば) 右辺の和、`a && b` は左辺の偽の部分と
 * (左辺が真になり得れば) 右辺の和、`a ?? b` は左辺から null / undefined を除いた物と (左辺が null になり得れば) 右辺の和とする
 * —— 和に呼べない項が 1 つでも入れば、呼ぶ形を 2349 で断る (実測)。
 *
 * - `ncTruthy` / `ncFalsy`: 関数にならない項 (字面・演算の結果・関数にならない型と宣言した名前) が入ると**確かに**分かり、
 *   その項が真になり得る / 偽になり得る。確かな時だけ立てる (立て過ぎると TypeScript が通す形まで断る)。
 *   null でない関数にならない項は、真になり得る (`ncTruthy`) か、偽で null でない (`ncFalsyNonNull`) かのどちらかに必ず入るので、
 *   「null でない」を別に持たない (0.67 は `ncNonNull` を持っていたが、0.68 で `ncFalsyNonNull` を足して要らなくなった —— 同じ事実を 2 か所で持たない)。
 * - `canTruthy` / `canFalsy` / `canNullish`: 型の分かる項のどれかが真 / 偽 / null になり得ると**確かに**分かる —— 他方の辺が和に入るかを決める。
 * - `ncFalsyNonNull`: 偽で null でない項 (`0` / `""` / `false` / `0n`) が入ると**確かに**分かる (0.68 · MG-108) —— 偽の値は関数にならないので、
 *   入れば関数にならない項でもある (断る判定はこれも見る)。`&&` は左辺の偽の部分を残し (`0` は null でないので `??` を越える)、`??` は左辺の
 *   null でない部分を残す (`0` は偽なので `&&` で残る)。`ncFalsy` はこの項を運ばない —— 運ぶのはこの 1 つだけにする (`ncFalsy` が運ぶのは
 *   `null` / `undefined` の偽の項 —— `(c ? null : g)()`)。
 * - `unknown`: 型の分からない項 (型を書いていない名前・呼び出し・メンバ) が入り得る。その項が `any` なら和は `any` になり TypeScript は通す
 *   (実測: `(n || u)()` は u が any なら通る) ので、立っていれば断らない。迷えば立てる側へ倒す。
 */
interface CallParts {
  readonly ncTruthy: boolean;
  readonly ncFalsy: boolean;
  readonly ncFalsyNonNull: boolean;
  readonly canTruthy: boolean;
  readonly canFalsy: boolean;
  readonly canNullish: boolean;
  readonly unknown: boolean;
}
/** 型の分からない項 1 つ (0.67)。 */
const UNKNOWN_PARTS: CallParts = { ncTruthy: false, ncFalsy: false, ncFalsyNonNull: false, canTruthy: false, canFalsy: false, canNullish: false, unknown: true };
/** 関数の型と分かる項 1 つ (0.67) —— 関数は必ず真で null でない。 */
const CALLABLE_FACTS: CallFacts = {
  nonFunction: undefined,
  solid: false,
  nullish: false,
  truthy: undefined,
  parts: { ncTruthy: false, ncFalsy: false, ncFalsyNonNull: false, canTruthy: true, canFalsy: false, canNullish: false, unknown: false },
};
/** 関数にならない項 (0.67) —— 真偽 (決まらなければ undefined)・どれかが null になり得るか・偽で null でない項が在るか (0.68) から。 */
function knownParts(truthy: boolean | undefined, someNullish: boolean, falsyNonNull: boolean): CallParts {
  const canTruthy = truthy !== false;
  const canFalsy = truthy !== true;
  return { ncTruthy: canTruthy, ncFalsy: canFalsy, ncFalsyNonNull: falsyNonNull, canTruthy, canFalsy, canNullish: someNullish, unknown: false };
}
/** 2 つの和 (条件の式の両枝 · 0.67)。 */
function unionParts(a: CallParts, b: CallParts): CallParts {
  return {
    ncTruthy: a.ncTruthy || b.ncTruthy,
    ncFalsy: a.ncFalsy || b.ncFalsy,
    ncFalsyNonNull: a.ncFalsyNonNull || b.ncFalsyNonNull,
    canTruthy: a.canTruthy || b.canTruthy,
    canFalsy: a.canFalsy || b.canFalsy,
    canNullish: a.canNullish || b.canNullish,
    unknown: a.unknown || b.unknown,
  };
}
/**
 * 辺の値を返す 2 項 (`||` / `&&` / `??`) の結果の項 (0.67)。`left` の残る項と、`gate` (左辺が偽 / 真 / null になり得ると確か) のとき右辺の項の和。
 * 残る項について確かでない性質 (`||` の左辺の決まらない項が偽になり得る ほか) は立てない —— 足りない側へ倒しても断る形が減るだけ。
 */
function logicalParts(op: '||' | '&&' | '??', l: CallParts, r: CallParts): CallParts {
  const gate = op === '||' ? l.canFalsy : op === '&&' ? l.canTruthy : l.canNullish;
  const right = (v: boolean): boolean => gate && v;
  const unknown = l.unknown || right(r.unknown);
  if (op === '&&') {
    // 残るのは左辺の偽の部分 (`0` / `""` / `false` / `null` …) —— 関数にならず、偽になる。`0` / `""` / `false` は null でない (0.68)。
    return {
      ncTruthy: right(r.ncTruthy),
      ncFalsy: l.ncFalsy || right(r.ncFalsy),
      ncFalsyNonNull: l.ncFalsyNonNull || right(r.ncFalsyNonNull),
      canTruthy: right(r.canTruthy),
      canFalsy: l.canFalsy || right(r.canFalsy),
      canNullish: l.canNullish || right(r.canNullish),
      unknown,
    };
  }
  // `||` は左辺の真になり得る項が残り、`??` は左辺の null でない項 (真になり得る項と、偽で null でない項) が残る —— 偽で null でない項
  // (`0` / `""` / `false`) は偽になる (0.68 · `((a ?? 1) && g)()` の `0`・`((a ?? 1) || u)()` で右辺の u が和に入る)。
  const keepFalsyNonNull = op === '??' && l.ncFalsyNonNull;
  return {
    ncTruthy: l.ncTruthy || right(r.ncTruthy),
    ncFalsy: right(r.ncFalsy),
    ncFalsyNonNull: keepFalsyNonNull || right(r.ncFalsyNonNull),
    canTruthy: l.canTruthy || right(r.canTruthy),
    canFalsy: keepFalsyNonNull || right(r.canFalsy),
    canNullish: right(r.canNullish),
    unknown,
  };
}
/**
 * 辺・枝を持たない式の読み (0.81 · MG-121) —— 真偽 (決まらなければ undefined) と、**型の上の真偽が分からない `!`** か (`vague`)。
 * `!x` の相手の型が分からない (型を書いていない名前・物の型と宣言した名前・条件が絞り得る名前・呼び出し) とき、TypeScript が `!x` を
 * `true` / `false` / `boolean` のどれと型付けするかは綴りから決まらない (物の型の `o` なら `!o` は `false` で、`(!o || g)()` を通す · 実測)。
 * その `!x` は関数にならない値だが、結果の和の項としては「型の分からない項」に数える (断らない側) —— 0.67〜0.80 は真にも偽にもなり得る項と数え、
 * TypeScript が通す形 (`(!o || g)()` / `(!!o && g)()`) を断っていた。
 */
interface LeafRead {
  readonly truthy: boolean | undefined;
  readonly vague: boolean;
}
/**
 * 辺・枝を持たない式の真偽 (0.61 · MG-101 / 0.62 · MG-102) —— 字面 (`literalTruthiness`) に加えて、単項の演算で値が決まる形:
 * - `typeof x`: 必ず真 (結果は必ず空でない文字列 —— 相手が何でも)
 * - `!x`: 相手の真偽が決まるなら、その逆 (`!0` は真・`!"a"` は偽・`!typeof a` は偽・`!!1` は真・0.64 から `!(1 || 2)` は偽)
 *   0.81 から、相手の結果の和に偽になり得る項も型の分からない項も無い形 (関数の型と宣言した名前・矢印・それだけが返る辺や枝 —— `!g` / `!(c ? g : h)` /
 *   `!(g || 1)` / `!(c ? 1 : g)`) も偽 (関数は必ず真)
 * - `-n` / `~n`: 数の字面に付けた形は、値が 0 かどうか (`-1` は真・`-0` は偽・`~0` は真・`~0xFFFFFFFF` は偽)
 * 相手が名前・呼び出し・2 項の演算 (`!a` / `-a` / `a + 1`) は型と値が要るので「分からない」(undefined) —— 今までどおり通す側へ倒す。
 */
function leafTruthiness(e: Expr, types: NameTypes): LeafRead {
  if (e.kind !== 'unary') return { truthy: literalTruthiness(e), vague: false };
  if (e.op === 'typeof') return { truthy: true, vague: false };
  if (e.op === '!') {
    const operand = callFacts(e.operand, types);
    // 相手の結果の和に、型の分からない項も偽になり得る項も無い (関数と、必ず真の関数にならない項だけ) なら、相手は必ず真 (0.81 · MG-121) ——
    // TypeScript は `!g` (g は関数の型) を `false` と型付けし、`(!g || h)()` を通す (実測)。0.67〜0.80 は「真偽の分からない boolean」と読んで断っていた。
    const inner = operand.truthy ?? (!operand.parts.unknown && !operand.parts.canFalsy ? true : undefined);
    return { truthy: inner === undefined ? undefined : !inner, vague: inner === undefined && operand.parts.unknown };
  }
  const v = staticNumber(e);
  return { truthy: v === undefined ? undefined : v !== 0, vague: false };
}
/**
 * 式が関数でないと綴りだけで分かるか (`nonFunction`)・null / undefined にも関数にもならないと分かるか (`solid`)・
 * 必ず null / undefined になるか (`nullish`)・真偽が決まるか (`truthy`) を、**1 回の下りで**答える
 * (0.60 · MG-100 / 0.61 · MG-101 / 0.63 · MG-103 / 0.64 · MG-104)。子の式は 1 度ずつしか見ない —— 0.62 までは選ばれる枝を 2 度読み、入れ子の深さに対して 2 の冪で遅くなっていた (実測: 条件の式の入れ子 20 段で 97 ms・2 段ごとに 4 倍)。
 *
 * `nonFunction` (辺・枝の値をそのまま返す形):
 * - `a ?? b` / `a || b`: **どちらの辺も**関数でないと分かるとき (結果は必ずどちらかの辺)。
 * - `a && b`: **右辺**が関数でないと分かるとき —— 左辺が返るのは偽の値のときだけで、偽の値は関数ではない。
 * - `c ? a : b`: **どちらの枝も**関数でないと分かるとき。
 * - 必ず片方の辺・枝になる形 (0.61): 左辺が必ず真で関数でない `||` (`1 || g`)・左辺が必ず偽の `&&` (`0 && g`)・
 *   左辺が null / undefined にも関数にもならない `??` (`1 ?? g` / `(a + 1) ?? g`) は、結果が必ず左辺 (関数でない)。
 *   条件の真偽が決まる条件の式 (`true ? 1 : g`) は、選ばれる枝が関数でないと分かるとき。
 *   0.64 から、左辺・条件の真偽は辺・枝の値を返す形でも決める (`(1 || 2) || g` / `(0 || 0) && g` / `(1 || 2) ? 1 : g`)。
 *   ★ 必ず真の左辺でも、関数かもしれない形 (`(g || 1)` —— g なら g が返る) は `||` の結果を関数でないとは言わない。
 * - 字面 (0.58) と、関数にならない演算の結果 (0.59) は、辺・枝を持たない式としてそのまま答える。
 *
 * `solid` (0.63 —— 0.61 は字面と演算の結果だけを数え、辺・枝の値を返す形は「分からない」側へ倒していた):
 * - 字面は `null` / `undefined` 以外。関数にならない演算の結果 (数・真偽・文字列) は必ず solid。
 * - `c ? a : b`: 条件の真偽が決まるなら**選ばれる枝**が solid、決まらないなら**どちらの枝も** solid のとき (`c ? null : 1` は null になり得る)。
 * - `a || b`: 左辺が必ず真で関数でない (結果は左辺で、真の値は null でない)、または左辺が関数でなく右辺が solid のとき (返る左辺は真の値・そうでなければ右辺)。
 * - `a && b`: 左辺が solid で、(左辺が必ず偽、または右辺が solid) のとき —— 左辺が返るのは偽の値のときで、`null && g` は null を返す。
 * - `a ?? b`: 左辺が solid、または左辺が関数でなく右辺が solid のとき (`null ?? 1` / `(c ? null : 1) ?? 2`)。
 *
 * `truthy` (0.64): `c ? a : b` は条件が決まれば選ばれる枝、決まらなければ両枝が同じとき。`a || b` は左辺が真なら真・偽なら右辺・分からなければ右辺が真のとき真。
 * `a && b` は左辺が偽なら偽・真なら右辺・分からなければ右辺が偽のとき偽。`a ?? b` は左辺が solid なら左辺・必ず null なら右辺・
 * 分からなければ左辺が真のとき真 (真の値は null でない)・両辺が偽のとき偽。
 * `nullish` (0.64): `null` / `undefined` の字面と、それを必ず返す形 (`c ? null : undefined` / `0 || null` / `null && g` / `null ?? undefined`)。
 *
 * 決め手の辺・枝が名前・呼び出し・メンバなら型が要るので「分からない」側へ倒し、今までどおり通す (`(a ?? b)()` / `(0 || g)()` / `((g || 1) ?? g)()` は正しい形)。
 */
function callFacts(e: Expr, types: NameTypes): CallFacts {
  switch (e.kind) {
    case 'ident': {
      // 関数にならない型と宣言した名前 (0.66 · MG-106) —— 呼ぶ側が渡した型の表で引く。
      const type = types.typeOf(e.name);
      if (type === undefined) break;
      // 関数の型と分かる名前 (0.67 · MG-107) —— 結果の和に呼べない項を足さない。
      if (type === 'callable') return CALLABLE_FACTS;
      // 関数の型と関数にならない型が混ざる和と宣言した名前 (0.82 · MG-122) —— 宣言の時に読んだ物をそのまま返す。
      return 'mixed' in type ? type.mixed.facts : primitiveNameFacts(type.primitive);
    }
    case 'arrow':
      return CALLABLE_FACTS;
    case 'cond': {
      const test = callFacts(e.test, types);
      // 枝の中の名前は、条件が絞り込み得るなら型で読まない (0.73 · MG-113 —— `a === 0 ? (a || g) : g` の枝の `a` は `0`)。
      const inBranch = afterTest(types, e.test);
      const then = callFacts(e.then, inBranch);
      const otherwise = callFacts(e.otherwise, inBranch);
      const both = then.nonFunction !== undefined && otherwise.nonFunction !== undefined ? 'どちらの枝も関数にならない条件の式の結果' : undefined;
      // TypeScript は条件の型で枝を絞らない —— 結果の型は条件に依らず両枝の和 (0.67 · 実測: `(true ? g : 1)()` も 2349)。
      const parts = unionParts(then.parts, otherwise.parts);
      if (test.truthy === undefined) {
        return {
          nonFunction: both,
          solid: then.solid && otherwise.solid,
          nullish: then.nullish && otherwise.nullish,
          truthy: then.truthy === otherwise.truthy ? then.truthy : undefined,
          parts,
        };
      }
      const chosen = test.truthy ? then : otherwise;
      const picked = chosen.nonFunction !== undefined ? `条件が必ず${test.truthy ? '真' : '偽'}で、選ばれる枝が関数にならない条件の式の結果` : undefined;
      return { nonFunction: both ?? picked, solid: chosen.solid, nullish: chosen.nullish, truthy: chosen.truthy, parts };
    }
    case 'binary': {
      // 辺の値をそのまま返す演算子だけがここで答える —— 他の 2 項 (`+` / `===` ほか) は、下の「関数にならない演算の結果」へ。
      if (e.op !== '&&' && e.op !== '||' && e.op !== '??') break;
      const left = callFacts(e.left, types);
      const right = callFacts(e.right, types);
      const parts = logicalParts(e.op, left.parts, right.parts);
      if (e.op === '&&') {
        const leftFalsy = left.truthy === false ? '左辺が必ず偽の `&&` の結果' : undefined;
        return {
          nonFunction: right.nonFunction !== undefined ? '右辺が関数にならない `&&` の結果' : leftFalsy,
          solid: left.solid && (left.truthy === false || right.solid),
          nullish: left.nullish || (left.truthy === true && right.nullish),
          truthy: left.truthy === undefined ? (right.truthy === false ? false : undefined) : left.truthy && right.truthy,
          parts,
        };
      }
      const both = left.nonFunction !== undefined && right.nonFunction !== undefined ? `どちらの辺も関数にならない \`${e.op}\` の結果` : undefined;
      const viaRight = left.nonFunction !== undefined && right.solid;
      if (e.op === '||') {
        const leftWins = left.truthy === true && left.nonFunction !== undefined;
        return {
          nonFunction: both ?? (leftWins ? '左辺が必ず真の `||` の結果' : undefined),
          solid: leftWins || viaRight,
          nullish: left.truthy === false && right.nullish,
          truthy: left.truthy === true ? true : left.truthy === false ? right.truthy : right.truthy === true ? true : undefined,
          parts,
        };
      }
      const truthy = left.solid ? left.truthy : left.nullish ? right.truthy : left.truthy === true ? true : left.truthy === false && right.truthy === false ? false : undefined;
      return {
        nonFunction: both ?? (left.solid ? '左辺が null / undefined にならない `??` の結果' : undefined),
        solid: left.solid || viaRight,
        nullish: left.nullish && right.nullish,
        truthy,
        parts,
      };
    }
  }
  const nonFunction = literalText(e) ?? operatorResultText(e);
  // Stryker disable next-line ConditionalExpression: 型の絞り込みのためだけに在る —— value を持つ式は字面だけで、字面でない式の value は undefined なので、下の比べはどちらも false を返す (等価)。null / undefined の字面を数えることは mamoriV64.test.ts の「必ず null か」の見本が見る
  const nullish = e.kind === 'literal' && (e.value === 'null' || e.value === 'undefined');
  const { truthy, vague } = leafTruthiness(e, types);
  return { nonFunction, solid: nonFunction !== undefined && !nullish, nullish, truthy, parts: nonFunction === undefined || vague ? UNKNOWN_PARTS : knownParts(truthy, nullish, truthy !== true && !nullish) };
}
/**
 * 呼ぶ形の結果の型に、関数にならない項が**混ざる**と分かるなら、その呼び名 (0.67 · MG-107) —— `(c ? 1 : g)()` / `(n || g)()` (`n: number`) /
 * `(n ?? g)()` (`n: number | null`) / `(n && g)()` (`n: bigint`)。結果の全体が関数でない形 (`nonFunction`) は先に答えるので、ここへ来るのは
 * 辺・枝の値を返す形だけ (呼ぶ側が先に分ける)。型の分からない項が入り得れば (`any` かもしれない) 答えない。
 */
function mixedUncallableText(e: Expr, facts: CallFacts): string | undefined {
  const p = facts.parts;
  if (p.unknown || !(p.ncTruthy || p.ncFalsy || p.ncFalsyNonNull)) return undefined;
  return e.kind === 'binary' ? `関数にならない値が混ざる \`${e.op}\` の結果` : '関数にならない値が混ざる条件の式の結果';
}
/**
 * 式が、関数でないと綴りだけで分かる形なら、その呼び名 —— 字面 (0.58)・辺や枝がどれも関数にならない `??` / `||` / `&&` / 条件の式 (0.60)・
 * 必ず片方の辺・枝になり、それが関数にならない同じ形 (0.61 / 0.63)・関数にならない演算の結果 (0.59)。
 */
function nonFunctionText(e: Expr, types: NameTypes): string | undefined {
  return callFacts(e, types).nonFunction;
}

/**
 * 初期値が「呼べる値にならない」と分かる形なら、断りの文に置く言い方を返す —— 局所の const (0.56)・直下の const と module をまたぐ表 (0.57) が同じ 1 つを読む。
 * 字面 (`1` / `"a"` / `null` / `[1]` / `{ a: 1 }` · 0.58 · MG-098)・関数にならない演算の結果 (`-1` / `a + b` / `!x` · 0.59 · MG-099)・
 * 辺や枝がどれも関数にならない `??` / `||` / `&&` / 条件の式 (`c ? 1 : 2` / `a && 1` · 0.60 · MG-100)・
 * 必ず片方の辺・枝になり、それが関数にならない同じ形 (`1 || g` / `0 && g` / `true ? 1 : g` · 0.61 · MG-101) は「…を置いた」、
 * 隠れていない組み込みの値の欄 (`Math.PI` · 0.56) は「…を写した」。
 */
function uncallableInitText(init: Expr, hidden: (head: Expr) => boolean, types: NameTypes): string | undefined {
  const placed = nonFunctionText(init, types);
  // 名前そのものを置いた形 (`const F = N;` —— N は型つきの直下の let) は、局所の別名 (`copiedValueField`) と同じく「写した」と言う。
  if (placed !== undefined) return `${placed}${init.kind === 'ident' ? 'を写した' : 'を置いた'}`;
  const read = builtinValueFieldOf(init, hidden);
  return read === undefined ? undefined : `組み込みの値の欄 (${valueFieldText(read)}) を写した`;
}

/**
 * 呼べる値にならない直下の const を集める (0.57 · MG-097) —— module の道 → const の名前 → 断りの文に置く言い方 (`uncallableInitText`)。
 * 初期値が組み込みの値の欄を直に読む const (`const F = Math.PI;`)・字面・関数にならない演算の結果を置いた const (`const F = 1;` · 0.58 · MG-098 / `const F = -1;` · 0.59 · MG-099) と、その別名 (`const G = F;` —— F は**前に書いた**同じ module の const か、`use` で引いた名前)。
 * 別名は module をまたぐので、増えなくなるまで辿る。直下の `let` は入れ直せるので載せない。
 */
function collectValueConsts(modules: readonly { readonly file: string; readonly module: Module }[]): Map<string, Map<string, string | undefined>> {
  const found = new Map(modules.map(({ file }): [string, Map<string, string | undefined>] => [file, new Map()]));
  let grew = true;
  while (grew) {
    grew = false;
    for (const { file, module } of modules) {
      const names = found.get(file)!;
      const declared = declaredNames(module);
      // この module で読める名前 → 運ぶ綴り。`use` で引いた名前は先に全部、const は書いた順に足す (後ろの const は読み込みの時点でまだ無い)。
      const seen = new Map<string | null, string | undefined>();
      // この module の直下で、型を関数にならない型と宣言した let / const (0.66 · MG-106) —— 辺・枝に置いた名前を「関数ではない」と読むために渡す。
      // 書いた順に足す (後ろの宣言は読み込みの時点でまだ無い —— 宣言より前で使う形は 0.46 の断りだけが答える)。
      const primitiveNames = new Map<string | null, string | undefined>();
      for (const it of module.items) {
        if (it.kind !== 'use') continue;
        const target = found.get(resolveUse(it.from, file));
        for (const n of it.names) seen.set(n.alias ?? n.name, target?.get(n.name));
      }
      for (const it of module.items) {
        if (it.kind !== 'const' && it.kind !== 'let') continue;
        const typed = primitiveTypeText(it.type);
        // 型が関数にならない型でない名前も載せる (値は undefined —— 引いても「分からない」と同じ)。
        // この表は「関数にならないと決まる」初期値を見つけるためだけに読む (`uncallableInitText`)。関数にならない型の和は、絞っても関数にならない項の和の
        // ままなので、宣言した型で読んでも決まる答えは誤らない (let はこのまま)。和の型の const は、TypeScript が初期値で絞った型で読む (0.70 · MG-110 ——
        // 絞ると決まる答えが増える: `const T: number | null = 1;` の `(T ?? h)` は左辺が必ず値)。字面でない初期値は宣言した型のまま。
        const union = typed !== undefined && isUnionTypeText(typed);
        if (it.kind === 'let') {
          primitiveNames.set(it.name, typed);
          continue;
        }
        // 別名 (`const G = F;`) は、写した元の値の言い方が先に答える —— 型の言い方を重ねない (0.65 と同じ順序)。
        const text = seen.get(identName(it.init)) ?? uncallableInitText(it.init, (head) => declared.has(identName(head)), {
          typeOf: (n) => {
            const typedName = primitiveNames.get(n);
            return typedName === undefined ? undefined : { primitive: typedName };
          },
          // この表が読むのは「関数にならないと**決まる**」初期値だけ (0.73 · MG-113)。条件の式の枝で名前が絞られても、関数にならない型の値は
          // 関数にならないままなので、枝の中の名前を隠さない (隠すと `const F = N === 0 ? N : 1;` の `F()` を断れなくなる)。局所の表は隠す ——
          // 局所では、文の条件が名前を `never` まで絞った中に `true ? a : g` を置ける (TypeScript は g と読む)。直下の初期値は式 1 つで、その形を作れない。
          narrowedBy: () => NO_NAMES,
        }) ?? (typed === undefined ? undefined : `型を \`${typed}\` と宣言した`);
        // 型を書かずに字面・演算の結果 (0.71 · MG-111) を置いた const と、その別名 (0.69 · MG-109) —— 後ろの const の初期値で辺・枝に置いた名前を読むために。
        primitiveNames.set(it.name, union ? narrowedByInit(typed, it.init) ?? typed : typed ?? (it.type === null ? untypedInitType(it.init) ?? primitiveNames.get(identName(it.init)) : undefined));
        seen.set(it.name, text);
        if (text !== names.get(it.name)) {
          names.set(it.name, text);
          grew = true;
        }
      }
    }
  }
  return found;
}

/**
 * 組み込みのうち、**呼ぶ・構築する・メンバを直に使う**形でだけ名前で使える物 (2026-11-01 · MG-006 · threat: T-243)。
 *
 * `Object.freeze(Array)` / `Object.freeze(Promise)` / `Object.freeze(Math)` は 0.6 まで通り、**アプリ全体の組み込みの構築子を凍らせた**
 * (凍った `Promise` へ後から `Promise.x = …` を足すライブラリ・差し替えが、strict mode で投げる)。`Object.freeze` は自前の表を凍らせる
 * ために許してあるが、組み込みの名前を**値として**渡せば、凍らせる相手を選べてしまう。値として持ち出す形 (`const a = Array;` /
 * `f(Math)` / `c ? Array : JSON`) を断る —— `Object` / `RegExp` / `URL` などを 0.4 までに断ったのと同じ理由。
 * `Object` は別の表 (`OBJECT_MEMBERS`) で扱うので、ここには入れない。
 */
const PLAIN_BUILTINS: ReadonlySet<string | null> = new Set([...PURE_GLOBALS].filter((n) => n !== 'Object' && !BUILTIN_MEMBERS.has(n)));

/** 共有の正規表現としての扱い (`ProjectTable.sharedRegex`)。 */
export type SharedRegexKind = 'g' | 'opaque';

/** 共有の const としての扱い (`ProjectTable.sharedConsts`)。 */
export type SharedConstKind = 'readonly-table' | 'untyped' | 'load-result';

/** 関数の外形 (他のモジュールから引くため)。 */
export interface FnSignature {
  readonly module: string;
  readonly name: string;
  readonly role: 'gate' | 'sink' | 'plain';
  /** 引数 i が受ける印 (無ければ null)。 */
  readonly paramVetted: readonly (string | null)[];
  /** 戻り値が名乗る印 (無ければ null)。 */
  readonly returnVetted: string | null;
  /**
   * 外形 (引数・戻り値の型) が印に関わるか (0.36 · T-271)。印の名前を書いた型 (`readonly 印[]` のように印そのものでない型も)・`typeof` を書いた型が
   * 1 つでも在れば立つ。立っている関数は `typeof 関数` で名指しできない (`Parameters<typeof f>` / `ReturnType<typeof f>` が印の型を名乗る)。
   */
  readonly markRelated: boolean;
}

export interface ProjectTable {
  /**
   * 印の名前 → ラベル。`collectTable` が返す表ではプロジェクト全体の印、`checkModule` の中では**その module で印として読める名前だけ**
   * (`marksIn` · 0.36 · T-270)。
   */
  readonly vetted: ReadonlyMap<string, string>;
  /** 印の名前 → 宣言した module の道 (0.36 · T-270)。印の名前はプロジェクトで 1 つ。 */
  readonly vettedHome: ReadonlyMap<string, string>;
  /**
   * module ごとの、印に関わるかもしれない直下の const の名前 (0.36 · T-271)。型が印の名前か `typeof` を書いた const と、
   * 型を書いていない const (初期値が文字列・数・真偽の字面そのものでない物 —— `const K = 関門("…");` の型は推論で印を含む)。
   * `use` で引いた先で `typeof 名前` と名指しできない。
   */
  readonly markConsts: ReadonlyMap<string, ReadonlySet<string>>;
  /** 関数の外形。鍵は `道 + 名前` (名前だけで引くと、別のモジュールの同名の関数が外形を上書きする —— 0.4 · T-241)。 */
  readonly fns: ReadonlyMap<string, FnSignature>;
  /** モジュールの道 → export した名前の集まり (関数に限らず、定数・型・印も)。`use` で引ける名前はここに在る物だけ。 */
  readonly exports: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * モジュールの道 → 直下の const の名前 → 共有の正規表現としての扱い (0.34 · T-266)。別名 (`const A = B;`) と、`use` で引いた先の名前も辿る。
   * - `g`: 初期値が g の付いた正規表現そのもの。文字列のメソッドの引数にしか渡せない (`.test` / `.exec` は `lastIndex` を進め、同じ入力への答えが呼ぶたびに変わる)。
   * - `opaque`: 初期値が呼び出しの結果 (`const RE = make();`)。g の正規表現かどうかを検められないので、`.test` / `.exec` の受け手にできない。
   */
  readonly sharedRegex: ReadonlyMap<string, ReadonlyMap<string, SharedRegexKind>>;
  /**
   * モジュールの道 → 直下の const の名前 → 共有の値としての扱い (0.35 · T-268 / T-269)。`use` で引いた先でも同じ扱いにするために持つ。
   * - `readonly-table`: 読むだけの表 (`isReadonlyTableConst`)。名前は読む位置にしか書けない。
   * - `untyped`: 型を書いていない const。入れ物を書き換えるメソッドの受け手にできない (0.34 · T-267 —— 0.34 は同じ module の中しか見ていなかった)。
   * - `load-result`: 初期値が、その場で走らせた関数の結果を含む const (0.37 · T-274 · `holdsLoadResult`)。名前は Mamori の中で読めない。
   */
  readonly sharedConsts: ReadonlyMap<string, ReadonlyMap<string, SharedConstKind>>;
  /**
   * モジュールの道 → その module が**型としてだけ**宣言した名前 (`type` / `interface` / `vetted`) の集まり (0.53 · MG-093)。
   * 同じ名前の値も export していれば載せない (TypeScript は型と値の同名を許す)。
   * `use { T }` と `type` を付けずに引いても、引いた名前は型でしかない —— 値の位置に書けない。
   */
  readonly typeNames: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * モジュールの道 → 直下の const の名前 → 写した元の組み込みの値の欄の綴り (0.57 · MG-097 · `collectValueConsts`)。
   * その名前を呼ぶ形は実行時に必ず投げる。`use` で引いた先でも同じ扱いにするために持つ (0.56 は同じ module の中しか見ていなかった)。
   */
  readonly valueConsts: ReadonlyMap<string, ReadonlyMap<string, string | undefined>>;
}

/**
 * 型だけの名前の出どころ (`Binding.typeOnly`): `imported` = `use type { … }` / `use { type … }` で引いた・`declared` = 引いた先の Mamori の module が型としてだけ宣言している。
 * (綴りを `imported` にしているのは、依存の門 `lint:deps` が「import の語 + 引用符」の並びを import 文として数えるため。)
 */
type TypeOnlyKind = 'imported' | 'declared';

/** 型だけの名前が値を持たない理由 (出どころごと)。表で引く —— 出どころの綴りを 2 つの枝で比べると、片方の綴りを替えても答えが変わらない。 */
const TYPE_ONLY_WHY: Readonly<Record<TypeOnlyKind, (name: string) => string>> = {
  imported: (name) => `\`use type { … }\` / \`use { type … }\` で型だけ引いた名前です (生成物の import は実行時に消えます。値として使うなら \`type\` を外して \`use { ${name} }\` で引きます)`,
  declared: () => '引いた先の Mamori の module が型 (type・interface・印) としてだけ宣言した名前です (型は実行時に在りません)',
};

/** 型だけの名前を値の位置に書いたときの断り (0.53 · MG-093)。 */
function typeOnlyAsValue(name: string, kind: TypeOnlyKind): string {
  return `${name} は値の位置に書けません —— ${TYPE_ONLY_WHY[kind](name)}。呼ぶ・構築する・メンバを読む・渡す・返す・\`instanceof\` の右辺に置く形は、どれも TypeScript が断ります`;
}

/** 同じブロックで同じ名前を 2 度宣言したときの断り (0.44 · MG-084)。 */
function redeclaredInBlock(name: string): string {
  return `局所の名前 ${name} を同じブロックで 2 度宣言しています —— 引数・catch の束縛・const / let・分割代入の束縛は、同じブロックの中で名前を重ねられません (TypeScript も断ります)`;
}

/** 同じ switch の別の case で同じ名前を宣言したときの断り (0.44 · MG-084)。 */
function redeclaredInSwitch(name: string): string {
  return `局所の名前 ${name} を同じ switch の別の case でも宣言しています —— 生成物では case の本体は 1 つのブロックを共有するので、名前を重ねられません (TypeScript も断ります)`;
}

/**
 * 同じブロックの宣言より前で名前を使ったときの断り (0.45 · MG-085)。外側に同じ名前が在っても、生成物ではこのブロックの宣言を指す
 * (JavaScript の決まり —— ブロックの const / let はブロックの先頭から見え、宣言の文に届くまでは読むと投げる)。
 */
function usedBeforeDeclared(name: string): string {
  return `局所の名前 ${name} を、同じブロックの宣言より前で使っています —— 生成物ではこのブロックの ${name} を指すので、外側の同じ名前は読めず、宣言の文より前に走ると実行時に投げます (使うのは宣言の文の後にします)`;
}

/** 同じ switch の case の本体が宣言する名前を、case の値・別の case から使ったときの断り (0.45 · MG-085)。 */
function usedAcrossCases(name: string): string {
  return `局所の名前 ${name} は、同じ switch の case の本体が宣言しています —— 生成物では case の値と全部の case の本体が 1 つのブロックを共有するので、ここで使うと外側の同じ名前ではなくその宣言を指し、宣言の文を通っていなければ実行時に投げます (名前を変えるか、switch の外で宣言します)`;
}

/**
 * モジュール直下の const / let / クラスを、宣言より前で直に使ったときの断り (0.46 · MG-086)。直下の宣言は書いた順に作られ、
 * 宣言の文に届く前に読むと、モジュールを読み込んだ時点で投げる。関数・arrow の中から使う形は、呼ばれるのが後なので断らない。
 */
/** arrow の引数を、その引数の既定値・左の引数の既定値の中で使った所の断り (0.48 · MG-088)。 */
function usedBeforeParam(name: string): string {
  return `arrow の引数 ${name} を、その引数が作られる前 (自分か、左の引数の既定値の中) で使っています —— 引数は左から順に作られ、既定値が読めるのは左の引数だけです (読むと、呼んだ時に投げます)`;
}

function usedBeforeLoaded(name: string): string {
  return `モジュール直下の名前 ${name} を、宣言より前で使っています —— 直下の const / let / クラスは書いた順に作られ、宣言の文に届く前に読むと読み込みの時点で投げます (使う宣言を先に置くか、関数・arrow の中から使います)`;
}

/** `道 + 名前` の鍵 (`fns` を引く)。 */
function fnKey(file: string, name: string): string {
  return `${file}\u0000${name}`;
}

/**
 * `use … from "./a"` の行き先を、使うファイルの道から解いた `.mamori` の道にする。
 * 相対でない (外の module) は `外:` を前に付けた名前を返す —— 道の鍵のどれにも当たらないので、引くと「無い」になる
 * (null を返して呼ぶ側が分岐すると、その分岐を外しても同じ答えになる等価変異が残る)。
 */
// 型の綴りで特別な意味を持つ語 (型引数に置けない)。型引数の**名前**に置けないことは、0.40 から構文の段 (予約語は束縛・宣言の名前にできない) が持つ。
const TYPE_SPELLING_WORDS: ReadonlySet<string> = new Set(['typeof', 'import']);

/** TypeScript が別の拡張子へ読み替える末尾 (`./g.js` は `./g.ts` に解かれる)。Mamori の module を指す道には書かない。 */
const RESOLVED_EXTENSION = /\.(?:[cm]?[jt]sx?|mamori)$/;

/**
 * 相対の道の綴りが**正規**か (0.32 · T-262)。正規 = `./` 1 つか `../` の並びで始まり、あとは空でも `.` でも `..` でもない区切りが `/` 1 つずつで並び、
 * 末尾に拡張子 (`.js` / `.ts` ほか) を持たない。0.31 までは綴りを見ずに道を組んでおり、TypeScript が同じ module に解く別の綴り
 * (`./g.js`・`.//g`) を Mamori は別の (Mamori でない) module と見た —— その module の関数の外形 (印を受ける引数) を引けず、
 * `use { need } from "./g.js"; need(JSON.parse(raw));` で関門を通っていない値が印を受ける関数へ届いた。
 * 相対でない道 (外の package・`node:`) はここでは見ない (能力の台帳 M7 が持つ)。正規なら null、そうでなければ理由。
 */
export function specifierProblem(from: string): string | null {
  if (!from.startsWith('.')) return null;
  const head = /^(?:\.\/|(?:\.\.\/)+)/.exec(from);
  if (head === null) return '`./` か `../` で始めます';
  const segs = from.slice(head[0].length).split('/');
  if (segs.some((seg) => seg === '')) return '空の区切り (`//`・末尾の `/`) は書けません';
  if (segs.some((seg) => seg === '.' || seg === '..')) return '途中の `.` / `..` は書けません (`../` は先頭にだけ並べます)';
  if (RESOLVED_EXTENSION.test(from)) return '拡張子 (`.js` / `.ts` ほか) は書けません';
  return null;
}

export function resolveUse(from: string, fromFile: string): string {
  if (!from.startsWith('./') && !from.startsWith('../')) return `外:${from}`;
  const parts = fromFile.split('/').slice(0, -1);
  for (const seg of from.split('/')) {
    if (seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return `${parts.join('/')}.mamori`;
}

/** 型の綴りが名乗る印 (`VettedShellPath | null` → `VettedShellPath`)。2 つ以上なら最初の物。 */
function vettedOf(t: TypeRef | null, vetted: ReadonlyMap<string, string>): string | null {
  if (t === null) return null;
  return t.names.find((n) => vetted.has(n)) ?? null;
}

/**
 * 値が運ぶ印 (引数・変数の型が名乗る印) —— **型が印そのもの (`VettedUrl`) か、印 + null / undefined (`VettedUrl | null`) のときだけ** (0.4 · T-234)。
 * `VettedUrl | string` や `readonly VettedUrl[]` は印を含む綴りだが、値は素の文字列かもしれない・配列かもしれない。
 * 0.3 は綴りに印の名前が在れば印を運ぶと見て、`u: VettedUrl | string` の `u` を印を持つ値として危ない口へ通した
 * (変換後の `tsc` は型で断るので出荷はされないが、Mamori の検めが 1 層欠けていた)。
 */
function carriedMark(t: TypeRef | null, vetted: ReadonlyMap<string, string>): string | null {
  const mark = vettedOf(t, vetted);
  if (mark === null) return null;
  // 印が見つかったなら型は在る (`null` の型に印は見つからない)。
  return t!.text.split('|').every((part) => ['null', 'undefined', mark].includes(part.trim())) ? mark : null;
}

/**
 * この module で**印として読める名前** (0.36 · T-270)。印の名前が印を指すのは、この module が `vetted` で宣言したときと、
 * 印を宣言した Mamori の module から**別名を付けずに** `use` で引いたときだけ。
 *
 * 0.35 までは「プロジェクトのどこかで宣言した印と同じ綴り」なら印と見ていた。ところが綴りが指す先は module ごとに違う ——
 * `type VUrl = string;` (この module の別名)・`use type { VUrl } from "./types";` (印を宣言していない module の同名の型)・
 * `use type { Plain alias VUrl } from …` (別名) と書けば、Mamori には「印 1 つを受ける sink 関数」に見える `open(u: VUrl)` が、
 * `tsc` には素の `string` を受ける関数になった (M3 を名前だけで満たせた)。
 */
export function marksIn(file: string, module: Module, vetted: ReadonlyMap<string, string>, vettedHome: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
  const here = new Map<string, string>();
  for (const it of module.items) {
    if (it.kind === 'vetted') here.set(it.name, it.label);
    if (it.kind !== 'use') continue;
    const target = resolveUse(it.from, file);
    for (const n of it.names) {
      // 印を宣言した module から、別名を付けずに引いた名前だけ (どちらかが欠ければ label は無い)。
      const label = n.alias === null && vettedHome.get(n.name) === target ? vetted.get(n.name) : undefined;
      if (label !== undefined) here.set(n.name, label);
    }
  }
  return here;
}

export function collectTable(modules: readonly { readonly file: string; readonly module: Module }[]): { table: ProjectTable; diagnostics: MamoriDiagnostic[] } {
  const vetted = new Map<string, string>();
  const vettedHome = new Map<string, string>();
  const fns = new Map<string, FnSignature>();
  const exports = new Map<string, Set<string>>();
  const exportedFnNames = new Set<string>();
  const typeNames = new Map<string, Set<string>>();
  const diagnostics: MamoriDiagnostic[] = [];
  for (const { file, module } of modules) {
    for (const it of module.items) {
      if (it.kind !== 'vetted') continue;
      // 印の名前はプロジェクトで 1 つ (0.36 · T-270) —— 来歴は印の名前で比べるので、同じ名前の印が 2 つ在ると、片方の関門が作った値を
      // もう片方の印を受ける口へ渡す形が Mamori を通る (`tsc` は別の型として断るが、Mamori の検めが 1 層欠ける)。
      if (vettedHome.has(it.name)) {
        diagnostics.push({ file, line: it.pos.line, col: it.pos.col, rule: 'M1', message: `印 ${it.name} を 2 度宣言しています (${vettedHome.get(it.name)} にも在る) —— 印の名前はプロジェクトで 1 つです (来歴は印の名前で比べるので、同じ名前の印は取り違えられます)` });
        continue;
      }
      vetted.set(it.name, it.label);
      vettedHome.set(it.name, file);
    }
  }
  for (const { file, module } of modules) {
    const names = new Set<string>();
    // 関数の外形が名乗る印も、その module で印として読める名前だけ (0.36 · T-270)。
    const marksHere = marksIn(file, module, vetted, vettedHome);
    exports.set(file, names);
    typeNames.set(file, typeOnlyNames(module));
    for (const it of module.items) {
      // export の旗を持つのは名前のある宣言 (fn・const・type・interface・vetted) だけ —— use / extern は旗を持たず、`undefined` は export でない。
      // クラス (0.27) は載せない —— 他の Mamori の module から `use` で引けない (TypeScript の呼び手のための `export class`)。
      if (it.kind !== 'class' && (it as { readonly exported?: boolean }).exported === true) names.add((it as { readonly name: string }).name);
      if (it.kind !== 'fn') continue;
      const sig: FnSignature = {
        module: file,
        name: it.name,
        role: it.role,
        paramVetted: it.params.map((p) => carriedMark(p.type, marksHere)),
        returnVetted: vettedOf(it.returns, marksHere),
        markRelated: [...it.params.map((p) => p.type), it.returns].some((t) => t !== null && spellsMark(t, vetted)),
      };
      if (it.exported && exportedFnNames.has(it.name)) {
        diagnostics.push({ file, line: it.pos.line, col: it.pos.col, rule: 'M6', message: `関数 ${it.name} が 2 つのモジュールで export されています (名前で引くので 1 つにする)` });
      }
      if (it.exported) exportedFnNames.add(it.name);
      fns.set(fnKey(file, it.name), sig);
    }
  }
  return { table: { vetted, vettedHome, markConsts: collectMarkConsts(modules, vetted), fns, exports, sharedRegex: collectSharedRegex(modules), sharedConsts: collectSharedConsts(modules, fns), typeNames, valueConsts: collectValueConsts(modules) }, diagnostics };
}

/**
 * module が型としてだけ export した名前 (`ProjectTable.typeNames` の注記)。同じ名前の値も export していれば除く。
 * export していない同名の値 (`export type T = …; const T = …;`) は外から見えないので、引いた先では型でしかない。
 * 値の側は「export の旗を持つ、型でない宣言」(fn・const・class) —— 種類を並べずに旗で数える (`let` と use / extern は旗を持たない)。
 */
function typeOnlyNames(module: Module): Set<string> {
  const types = new Set<string>();
  const values = new Set<string>();
  for (const it of module.items) {
    if (it.kind === 'type' || it.kind === 'interface' || it.kind === 'vetted') types.add(it.name);
    else if ((it as { readonly exported?: boolean }).exported === true) values.add((it as { readonly name: string }).name);
  }
  return new Set([...types].filter((n) => !values.has(n)));
}

/** 型の綴りが印の名前 (プロジェクトのどの印でも) か `typeof` を書いているか (0.36 · T-271)。`typeof` の相手は辿らず、広く取る。 */
function spellsMark(t: TypeRef, vetted: ReadonlyMap<string, string>): boolean {
  return vettedOf(t, vetted) !== null || t.names.includes('typeof');
}

/** 初期値が文字列・数・真偽 (と null / undefined) の字面そのものか —— 印を運べない値。 */
function isPlainLiteral(e: Expr): boolean {
  return e.kind === 'string' || e.kind === 'number' || e.kind === 'literal';
}

/** 直下の const が印に関わるかもしれないか (`ProjectTable.markConsts` の注記)。 */
function isMarkConst(type: TypeRef | null, init: Expr, vetted: ReadonlyMap<string, string>): boolean {
  return type === null ? !isPlainLiteral(init) : spellsMark(type, vetted);
}

function collectMarkConsts(modules: readonly { readonly file: string; readonly module: Module }[], vetted: ReadonlyMap<string, string>): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const { file, module } of modules) {
    const names = new Set<string>();
    out.set(file, names);
    for (const it of module.items) {
      if (it.kind === 'const' && isMarkConst(it.type, it.init, vetted)) names.add(it.name);
    }
  }
  return out;
}

/** 直下の初期値を「字面と組み込みだけ」で組んだかを見るための、module の名前の表 (0.37 · T-274)。 */
interface LoadEnv {
  /** 字面・先に宣言したデータの const・組み込みと `extern pure` の呼び出しだけで組んだ const の名前 (閉包を 1 つも含まない)。 */
  readonly data: ReadonlySet<string>;
  /** `extern pure` で宣言した名前 —— 副作用も状態も持たないと host が名乗った関数。 */
  readonly hostPure: ReadonlySet<string>;
  /** この module が直下で宣言した名前 (組み込みと同じ綴りを隠す物を、組み込みと読まないため)。 */
  readonly declared: ReadonlySet<string | null>;
  /** 印を返す関門 (この module の gate 関数と、`use` で引いた gate 関数) の名前 —— 返すのは印の付いた文字列か null / undefined だけ (0.32 · T-263)。 */
  readonly gates: ReadonlySet<string>;
}

/** 名前が、この module で隠していない組み込みか (`Object` / `Math` / `Map` ほか)。 */
function isBuiltinName(name: string, env: LoadEnv): boolean {
  return PURE_GLOBALS.has(name) && !env.declared.has(name);
}

/**
 * 式が**データだけ**か (0.37 · T-274): 字面・データの const・それらの欄と演算・「データだけの呼び出し」で組んだ式。
 * arrow と、データの const でない名前 (関数・`use` で引いた名前・arrow を持つ const) を 1 つでも含めば偽 —— 閉包を含まないと言える式だけを真にする。
 */
function isLoadData(e: Expr, env: LoadEnv): boolean {
  switch (e.kind) {
    case 'ident':
      return env.data.has(e.name);
    case 'array':
      return e.items.every((x) => isLoadData(x, env));
    case 'object':
      return e.props.every((p) => isLoadData(p.value, env));
    case 'member':
    case 'field':
      return isLoadData(e.object, env);
    case 'index':
      return isLoadData(e.object, env) && isLoadData(e.key, env);
    case 'unary':
    case 'spread':
      return isLoadData(e.operand, env);
    case 'binary':
      return isLoadData(e.left, env) && isLoadData(e.right, env);
    case 'cond':
      return isLoadData(e.test, env) && isLoadData(e.then, env) && isLoadData(e.otherwise, env);
    case 'call':
    case 'new':
      return isDataCall(e, env);
    case 'arrow':
    case 'arrow-block':
      return false;
    default:
      // 文字列・数・正規表現・true / false / null / undefined (`mint` は直下に書けない —— M1 が別に断る)。
      return true;
  }
}

/** メソッドの受け手がデータか: 隠していない組み込みの名前空間 (`Object.entries` / `Math.max`)・`extern pure` の名前・その欄、またはデータの式 (`[…].join`)。 */
function isDataReceiver(x: Expr, env: LoadEnv): boolean {
  if (x.kind === 'ident') return isBuiltinName(x.name, env) || env.hostPure.has(x.name) || env.data.has(x.name);
  if (x.kind === 'member') return isDataReceiver(x.object, env);
  return isLoadData(x, env);
}

/**
 * **データだけの呼び出し**か (0.37 · T-274): 呼ぶ相手が組み込み (`new Map(…)` / `Number(…)` / `Object.entries(…)`)・`extern pure` の関数・
 * データを受け手にするメソッドで、**引数もデータだけ** (arrow と関数の名前を渡さない —— 組み込みが呼び戻して、その結果を返せる)。
 */
function isDataCall(e: Expr & { readonly kind: 'call' | 'new' }, env: LoadEnv): boolean {
  const c = e.callee;
  const callee = c.kind === 'ident' ? isBuiltinName(c.name, env) || env.hostPure.has(c.name) || env.gates.has(c.name) : c.kind === 'member' && isDataReceiver(c.object, env);
  return callee && e.args.every((a) => isLoadData(a, env));
}

/** 引数を呼び戻さない組み込みの構築子 —— 結果は、引数を入れただけの入れ物か、文字列から作った値。 */
const NON_INVOKING_CTORS: ReadonlySet<string> = new Set(['Map', 'Set', 'RegExp', 'Error', 'TypeError', 'RangeError']);
/** 引数を呼び戻さない組み込みの関数 —— 結果は数・文字列・真偽。 */
const NON_INVOKING_FNS: ReadonlySet<string> = new Set(['Number', 'String', 'Boolean']);
/**
 * メンバのどれも引数を呼び戻さない組み込みの名前空間。`Object` で書けるメンバ (`OBJECT_MEMBERS`) は、引数そのもの (`freeze`)・引数の欄を並べ直した入れ物・真偽を返す。
 * `Math` / `Number` / `String` のメンバは数・文字列・真偽しか返さない。`JSON` (`parse` の reviver)・`Array` (`from` の写す関数)・`Promise` (thenable) は呼び戻すので入れない。
 */
const NON_INVOKING_NAMESPACES: ReadonlySet<string> = new Set(['Object', 'Math', 'Number', 'String']);

/**
 * **引数を呼び戻さない組み込みの呼び出し**か (0.37 · T-274): `new Map(…)` / `new Set(…)` / `new RegExp(…)` / `Object.freeze(…)` / `Object.entries(…)` / `Math.max(…)` / `String(…)` ほか。
 * 引数に置いた arrow・関数の名前は**置かれるだけで走らない**ので、結果が閉じ込めた状態を持つかは、引数の中の呼び出しだけで決まる
 * (`new Map([["a", (x) => x]])` は置いただけの arrow の表・`new Map([["a", make()]])` は関数の結果を持つ)。
 * 印を返す関門の呼び出しも同じ扱い —— 返すのは印の付いた文字列か null / undefined だけで、閉包を返せない (`export const START = 関門("…");`)。
 */
function isNonInvokingCall(e: Expr & { readonly kind: 'call' | 'new' }, env: LoadEnv): boolean {
  const c = e.callee;
  if (c.kind === 'ident') return env.gates.has(c.name) || (isBuiltinName(c.name, env) && (e.kind === 'new' ? NON_INVOKING_CTORS : NON_INVOKING_FNS).has(c.name));
  if (c.kind !== 'member') return false;
  const ns = identName(c.object);
  // Stryker disable next-line ConditionalExpression: 等価 —— ns が null なら次の行の has(null) が偽で同じく返る (型の絞り込みのためだけに在る)
  if (ns === null) return false;
  return NON_INVOKING_NAMESPACES.has(ns) && isBuiltinName(ns, env);
}

/**
 * 直下の初期値が、**その場で走らせた関数の結果**を含むか (0.37 · T-274)。置いただけの arrow の本体は走らないので見ない。
 *
 * 関数が返した物は、関数の中の配列・let・Map を閉じ込めた閉包かもしれない: `fn make() { const xs = ["https://ok/"]; return (x) => { xs.push(x); return xs; }; }` を
 * `const ADD = make();` と置くと、const と名乗る名前の後ろに**呼び出しをまたぐ状態**ができ、関門が読む許可リストを別の関数が書き換えられる
 * (T-258 / T-264 / T-267 が直下の入れ物について断った形の、閉じ込めた先での現れ)。Mamori は型を解かないので、返した物が状態を持つかは見分けられない ——
 * 引数を呼び戻さない組み込み (`isNonInvokingCall`) は引数の中だけを見て、ほかの呼び出しはデータだけ (`isDataCall`) でなければ「関数の結果」とする。
 * そういう初期値の const は、名前を Mamori の中で読めなくする。状態を持つ物は let に置く (状態と名乗る)。
 */
function holdsLoadResult(e: Expr, env: LoadEnv): boolean {
  switch (e.kind) {
    case 'call':
    case 'new':
      return isNonInvokingCall(e, env) ? e.args.some((a) => holdsLoadResult(a, env)) : !isDataCall(e, env);
    case 'array':
      return e.items.some((x) => holdsLoadResult(x, env));
    case 'object':
      return e.props.some((p) => holdsLoadResult(p.value, env));
    case 'member':
    case 'field':
      return holdsLoadResult(e.object, env);
    case 'index':
      return holdsLoadResult(e.object, env) || holdsLoadResult(e.key, env);
    case 'unary':
    case 'spread':
      return holdsLoadResult(e.operand, env);
    case 'binary':
      return holdsLoadResult(e.left, env) || holdsLoadResult(e.right, env);
    case 'cond':
      return holdsLoadResult(e.test, env) || holdsLoadResult(e.then, env) || holdsLoadResult(e.otherwise, env);
  }
  // 名前・字面は呼び出しを含まない。arrow は置いただけ (本体は呼ばれるまで走らない)。
  return false;
}

/** module が直下で宣言した名前 (use・extern・fn・const・let・class)。 */
function declaredNames(module: Module): Set<string | null> {
  const names = new Set<string | null>();
  for (const it of module.items) {
    if (it.kind === 'use') {
      // default の名前が無い use は null を入れる (どの名前とも一致しない)。
      names.add(it.defaultName);
      for (const n of it.names) names.add(n.alias ?? n.name);
    } else if (it.kind === 'extern') {
      for (const n of it.names) names.add(n);
    } else if (it.kind === 'fn' || it.kind === 'const' || it.kind === 'let' || it.kind === 'class') {
      names.add(it.name);
    }
  }
  return names;
}

/**
 * 直下の const の、共有の値としての扱いを集める (0.35 · T-268 / T-269 · 0.37 · T-274)。型つきで読むだけの表でも、関数の結果でもない const は載せない。
 * 関数の結果を含む const (`load-result`) は、型を書いても・読むだけの表と名乗っても同じ扱い (関数が返した入れ物は、返した側が書き換える口を残せる)。
 */
function collectSharedConsts(modules: readonly { readonly file: string; readonly module: Module }[], fns: ReadonlyMap<string, FnSignature>): Map<string, Map<string, SharedConstKind>> {
  const isMarkGate = (target: string, name: string): boolean => {
    const sig = fns.get(fnKey(target, name));
    return sig !== undefined && sig.role === 'gate' && sig.returnVetted !== null;
  };
  const shared = new Map<string, Map<string, SharedConstKind>>();
  for (const { file, module } of modules) {
    const names = new Map<string, SharedConstKind>();
    shared.set(file, names);
    const data = new Set<string>();
    const hostPure = new Set<string>();
    const gates = new Set<string>();
    for (const it of module.items) {
      switch (it.kind) {
        case 'extern':
          if (it.authority === 'pure') for (const n of it.names) hostPure.add(n);
          break;
        case 'fn':
          if (isMarkGate(file, it.name)) gates.add(it.name);
          break;
        case 'use': {
          const target = resolveUse(it.from, file);
          for (const n of it.names) if (isMarkGate(target, n.name)) gates.add(n.alias ?? n.name);
          break;
        }
      }
    }
    const env: LoadEnv = { data, hostPure, declared: declaredNames(module), gates };
    // 宣言の順に見る —— 初期値がその場で読めるのは、先に宣言した const だけ (後ろの const は読み込みの時点でまだ無い)。
    for (const it of module.items) {
      if (it.kind !== 'const') continue;
      if (holdsLoadResult(it.init, env)) {
        names.set(it.name, 'load-result');
        continue;
      }
      if (isLoadData(it.init, env)) data.add(it.name);
      if (it.type === null) names.set(it.name, 'untyped');
      else if (isReadonlyTableConst(it.type, it.init)) names.set(it.name, 'readonly-table');
    }
  }
  return shared;
}

/**
 * g の付いた共有の正規表現の名前を集める (0.34 · T-266)。直下の const の初期値が正規表現そのもの (`/…/g`・`new RegExp(…, "g…")`) なら載せ、
 * 別名 (`const A = B;` —— B は同じ module の名前か、`use` で引いた名前) は増えなくなるまで辿る。
 */
function collectSharedRegex(modules: readonly { readonly file: string; readonly module: Module }[]): Map<string, Map<string, SharedRegexKind>> {
  const shared = new Map<string, Map<string, SharedRegexKind>>();
  for (const { file, module } of modules) {
    const names = new Map<string, SharedRegexKind>();
    shared.set(file, names);
    for (const it of module.items) {
      if (it.kind !== 'const') continue;
      if (isGlobalRegexInit(it.init)) names.set(it.name, 'g');
      else if (it.init.kind === 'call') names.set(it.name, 'opaque');
    }
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const { file, module } of modules) {
      const names = shared.get(file)!;
      // 引く鍵は「名前、または名前でない (null)」—— 名前でない初期値はどちらの表にも無いので、門を置かずにそのまま引く (置くと等価な条件になる)。
      const known: ReadonlyMap<string | null, SharedRegexKind> = names;
      const used = new Map<string | null, { readonly target: string; readonly name: string }>();
      for (const it of module.items) {
        if (it.kind !== 'use') continue;
        for (const n of it.names) used.set(n.alias ?? n.name, { target: resolveUse(it.from, file), name: n.name });
      }
      for (const it of module.items) {
        if (it.kind !== 'const' || names.has(it.name)) continue;
        const source = identName(it.init);
        const from = used.get(source);
        const kind = known.get(source) ?? (from === undefined ? undefined : shared.get(from.target)?.get(from.name));
        if (kind !== undefined) {
          names.set(it.name, kind);
          grew = true;
        }
      }
    }
  }
  return shared;
}

interface Binding {
  readonly vetted: string | null;
  /** `class` はこのモジュールで宣言した例外のクラス (0.27)。`new N(…)` と `x instanceof N` の相手にだけ使える。 */
  readonly authority: 'sink' | 'pure' | 'local' | 'class';
  /**
   * この project の Mamori の module から `use` で引いた名前か (0.50 · MG-090)。クラスは `use` で引けない (export の表に載せない) ので、
   * 引けるのは関数・直下の const・型だけ —— どれも構築できない。`new 名前(…)` の相手にできない。
   */
  readonly fromMamori?: boolean;
  /**
   * 代入できるか。`let` だけが `true` を持ち、ほか (`const`・引数・回す変数・このモジュールの関数) は持たない
   * (2026-10-30 · パス 563)。0.1 は代入の相手が「このモジュールの名前か」しか見ておらず、`const` や引数への代入を
   * 変換後の `tsc` に任せていた —— Mamori の規則として断る (無い = 代入できない、で失敗は閉じる)。
   */
  readonly mutable?: boolean;
  /** モジュール直下の `let` か (0.28 · MG-058)。関数の呼び出しをまたいで値を運ぶので、計算した鍵の値 (inert) を入れられない・印の型にできない。 */
  readonly moduleLet?: boolean;
  /** 数と分かっている名前か (型の宣言が `number`・初期値が数の式)。添字の鍵に使える (0.8)。型の宣言は実行時には守られないので、生成物は鍵を数に寄せる。 */
  readonly numeric?: boolean;
  /**
   * この関数の中で `const o = { … }` / `const a = [ … ]` と作った物か (0.17 / 0.18)。欄への代入 (`o.k = v`)・添字への代入 (`a[0] = v`)・配列を書き換えるメソッド (`a.push(v)`) の相手にできるのはこれだけ ——
   * 引数・import した物・組み込み・`let` (別の物を入れ直せる) は、他のモジュールと共有しているかもしれず、書き換えると
   * 他のモジュールの関門の判定まで変わる。
   */
  readonly owned?: boolean;
  /** `let` を宣言した場所のループの深さ (0.19 · T-259)。いまのループの深さより浅ければ、その名前はループの外で宣言された物で、周をまたいで値を運ぶ。 */
  readonly depth?: number;
  /**
   * 計算した鍵の添字から来た値か (0.12 · T-255)。呼び出し・`new`・メンバ・次の添字の相手にできない。
   * `const f = x[k]; f(…)` の洗浄を塞ぐ。一度付いた印は、別の値を入れても残す (失敗は閉じる)。
   */
  readonly inert?: boolean;
  /** 共有の正規表現としての扱い (0.34 · T-266)。`g` は文字列のメソッド (`.replace` ほか) の引数にしか渡せず、`opaque` (呼び出しの結果) は `.test` / `.exec` の受け手にできない。 */
  readonly sharedRegex?: SharedRegexKind;
  /** 型を書いていないモジュール直下の const か (0.34 · T-267)。入れ物を書き換えるメソッド (`.set` / `.add` ほか) の受け手にできない。 */
  readonly untypedShared?: boolean;
  /** 初期値が、その場で走らせた関数の結果を含むモジュール直下の const か (0.37 · T-274)。名前は Mamori の中で読めない (`use` で引いた先でも同じ)。 */
  readonly loadResult?: boolean;
  /** 読むだけの表か (0.35 · T-268)。型が `ReadonlyMap` / `ReadonlySet` を名指しする名前と、読むだけの直下の表。読む位置 (`TABLE_READ_MEMBERS`・`for … of`・展開・`new Map(表)`) にしか書けない。 */
  readonly readonlyTable?: boolean;
  /**
   * 型だけの名前か (0.53 · MG-093)。`use type { X }` / `use { type X }` で引いた名前と、引いた先の Mamori の module が型としてだけ宣言した名前。
   * 値の位置 (名前の式・呼ぶ側・`instanceof` の右辺) に書けない —— 0.52 までは受け取り、生成物を `tsc` が断っていた (1361 / 2693)。
   */
  readonly typeOnly?: TypeOnlyKind;
  /**
   * 呼べる値にならない初期値を置いた束縛か —— 組み込みの値の欄 (0.56 · MG-096)・字面 (0.58 · MG-098)・関数にならない演算の結果 (0.59 · MG-099)。
   * 中身は、断りの文に置く言い方 (`組み込みの値の欄 (Math.PI) を写した` / `数の字面を置いた` / `\`-\` の結果を置いた`)。
   * `const` のこの名前を呼ぶ形 (`const f = Math.PI; f()` / `const f = 1; f()`) は実行時に必ず投げる。`let` は入れ直せるので、読むときに数えない (`constValueField`)。
   */
  readonly valueField?: string;
  /**
   * 型を、関数にならない型の和と宣言した名前か (0.65 · MG-105) —— 中身は宣言した型の綴り (`number` / `string | null`)。引数・局所の const / let・直下の let が持つ。
   * この名前を呼ぶ形 (`fn t(n: number)` の中の `n()`) は型の上で必ず誤り。`let` も数える —— 入れ直しても、入れられるのは宣言した型の値だけ。
   * 直下の const は `valueField` (module をまたぐ表) が同じことを運ぶので持たない。
   */
  readonly declaredPrimitive?: string;
  /**
   * 型を書かずに字面を置いた const に TypeScript が付ける型の綴り (0.69 · MG-109 · `literalTypeText`) と、それ (か、型を関数にならない型と宣言した名前) を
   * 写した const の型。辺・枝に置いた名前を「関数ではない」と読むためだけに使う —— 名前を直に呼ぶ形は `valueField` が先に答える。
   * 型を書かない局所の let も持つ (0.72 · MG-112 · `untypedLetType`) —— let は `valueField` を使えない (入れ直せる) ので、直に呼ぶ形もこの欄で断る。
   */
  readonly inferredPrimitive?: string;
  /**
   * 型を和 (`boolean` / `number | null` ほか) と宣言した const / let か (0.70 · MG-110) —— TypeScript はこの名前を初期値で絞るので、辺・枝に置いた名前を
   * 宣言した型では読まない。絞った型は `narrowedPrimitive` (const だけ —— let は入れ直しで変わるので持たない)。
   * 直下の名前は、このモジュールの fn の本体の中では絞られない (fn は巻き上げられ、どこから呼ばれるか分からない) ので、そこでは宣言した型で読む。
   */
  readonly narrowsByInit?: boolean;
  /** 和の型と宣言した const を初期値で絞った型の綴り (0.70 · MG-110 · `narrowedByInit`)。分からなければ undefined。 */
  readonly narrowedPrimitive?: string;
  /** 関数の型と分かる名前か (0.67 · MG-107) —— このモジュールの fn・関数の型を書いた引数 (省ける引数は除く) と変数・矢印を置いた型の無い const / let (型は矢印から推論される)。 */
  readonly declaredCallable?: boolean;
  /**
   * 関数の型と関数にならない型が混ざる和と宣言した引数・const / let の読み (0.82 · MG-122 · `declaredMixedOf`) —— `rf: R | F` / `fn0: F | null` / `opt?: F`。
   * const / let は 0.85 (MG-125) から持つ —— TypeScript は初期値で和を絞る (`const x: F | null = g;` の x は F) ので、`narrowsByInit` と合わせて読む (`edgeMixed`)。
   */
  readonly declaredMixed?: MixedType;
  /**
   * 混ざる和と宣言した引数を、型を書かずに写した const の、写した元の名前 (0.84 · MG-124 · `copiedFunctionRead`) —— 直に呼ぶ形の断りが、
   * 宣言した名前ではなく写した const であることを名乗るため (`const q = fn0; q()` の q は型を宣言していない)。
   */
  readonly mixedCopiedFrom?: string;
  /**
   * 混ざる和と宣言した const / let を、初期値で関数の型へ絞った印 (0.85 · MG-125 · `mixedConstOf`) —— `const x: F | null = g;` の x は TypeScript が F と読む
   * (`(d ? x : 1)()` を断り、`x()` を通す · 実測)。直下の const を fn の本体から読むときは宣言した和で読む (`narrowsByInit` と同じ規則)。
   */
  readonly narrowedCallable?: boolean;
  /**
   * 混ざる和と宣言した const / let を、名前の初期値で絞った混ざる和 (0.86 · MG-126 / 0.87 · MG-127 · `narrowedByName`) —— 初期値の名前の型が
   * 宣言した和の関数の項と関数にならない項のどれにも入る (`const x: F | null = p;` · `p: F | null`) か、初期値の型が宣言した和へ入らない
   * (TypeScript は宣言を断り、宣言した和で読む) なら宣言した和そのもの。関数の項と関数にならない項の一部だけが残る (`const x: F | null | number = p;` · `p: F | null`)
   * なら、残った項の和 (綴り `text` は宣言した型のまま —— 断りの文は「宣言した名前」と名乗る)。辺・枝と直に呼ぶ形は、この和で読む。
   */
  readonly narrowedMixed?: MixedType;
  /**
   * 関数の型の、引数の名前の並びと戻りの綴り (0.76 · MG-116) —— 関数の型を直に書いた引数・変数と、このモジュールの fn が持つ。
   * 呼んだときに引数を関数の型へ絞り得る所 (`narrowedParam` —— 型の述語・asserts が名指す引数の位置か、どの引数も絞らないか) を、ここから読む。
   * 型の別名で書いた名前・型を書かない arrow (TypeScript が述語を推論する)・Mamori の外の関数は持たない (分からない —— 渡した名前と連なりをどれも読まない側のまま)。
   */
  readonly fnSpelling?: FnSpelling;
  /**
   * const の初期値に現れる名前 (その名前が const なら、その初期値の分も · 0.73 · MG-113)。TypeScript は条件に置いた const を初期値の条件として読む
   * (`const ok = a === 0; if (ok) { … }` の中の `a` は `0`) ので、条件にこの const が現れたら、ここの名前も絞り込まれ得る。
   */
  readonly aliasOf?: ReadonlySet<string>;
  /** `aliasOf` のうち、初期値の**呼び出しの中**に現れる名前 (0.74 · MG-114 —— `const ok = isF(a); if (ok) { a(); }` の a は関数の型へ絞られ得る)。 */
  readonly aliasOfCall?: ReadonlySet<string>;
}

/**
 * 素の名前の式ならその名前、ほかは null (`kind` の比べを 1 か所に置く —— 名前を持つ式は ident だけ)。
 * `default:` の枝を書かないのは、その枝を消す変異体が等価になる (switch を抜けて同じ null に届く) ため。
 */
/**
 * 条件から `!` を外した名前と `!` の数 (`!x` / `!!x` · 0.92 · MG-132)。`!` を外した先が名前でなければ name は null。
 */
function negatedName(e: Expr): { readonly name: string | null; readonly bangs: number } {
  let bangs = 0;
  let cur = e;
  // Stryker disable next-line ConditionalExpression: `!` を持つ式は単項だけ (2 項の op に `!` は無い) —— kind の判定は型の絞り込みのために要る (等価)
  while (cur.kind === 'unary' && cur.op === '!') {
    bangs += 1;
    cur = cur.operand;
  }
  return { name: identName(cur), bangs };
}

function identName(e: Expr): string | null {
  switch (e.kind) {
    case 'ident':
      return e.name;
  }
  return null;
}

export function checkModule(file: string, module: Module, project: ProjectTable): MamoriDiagnostic[] {
  const out: MamoriDiagnostic[] = [];
  // この module の中では、印の表は「この module で印として読める名前」だけ (0.36 · T-270)。プロジェクト全体の印の名前は `project.vetted`。
  const table: ProjectTable = { ...project, vetted: marksIn(file, module, project.vetted, project.vettedHome) };
  /**
   * いま検めているループ(`for` / `while`)の入れ子の深さ。`let` はこの深さを覚え、ループの外で宣言した名前へ、本体の末尾で
   * inert な値を入れる形を断つ。本体は先頭から 1 度しか検めないので、次の周の先頭の使い方は、その値を受ける前の姿で検め終わっている (0.19 · T-259)。
   */
  let loopDepth = 0;
  /**
   * いま検めている項目 (fn・クラス・直下の初期値) の中で、**ここまでの文**が型を絞り込み得る名前 (0.73 · MG-113)。
   * TypeScript は `if (a === 0) { … }` の中と、枝が抜ける `if (a !== 0) { return 0; }` の後で `a` を `0` と読む (`(a || g)()` は g を呼ぶ正しい形)。
   * 検査器は絞った後の型を追わない —— 条件 (`if` / `while` / `switch` と `case`) に現れた名前・文として呼んだ関数の引数に現れた名前
   * (`(v: number) => asserts v is 0` を呼ぶと絞られる)・和の型の名前への代入は、その後 (項目の終わりまで) 型で読まない。
   * 手前の文には効かない: ループの先頭は「入る前」と「回った後」の和で読まれるので、後ろの条件は手前の名前を絞らない (実測)。
   */
  let narrowable = new Set<string>();
  /** 条件の式の枝と、`&&` / `||` / `??` の右辺を検めている間だけ絞り込まれ得る名前 (0.73 · MG-113) —— 式を抜ければ流れは合流し、絞り込みは解ける。 */
  const narrowedInExpr: ReadonlySet<string>[] = [];
  /**
   * `narrowable` / `narrowedInExpr` のうち、**呼び出しに渡した**名前 (0.74 · MG-114 · `callNarrowed`)。型の述語・asserts の関数は、関数にならない型の名前を
   * 関数の型へも絞れる (`number & (() => number)`) ので、この名前は直に呼ぶ形 (`a()`) も、写した const を呼ぶ形 (`const m = a; m()`) も断らない
   * (0.65 から断っていた —— TypeScript は通す)。呼び出しの外の条件 (`a === 0` / `!a` / `typeof a`) だけに現れた名前は、今までどおり断る。
   */
  let callNarrowable = new Set<string>();
  const callNarrowedInExpr: ReadonlySet<string>[] = [];
  /**
   * 呼び出しに渡した、名前から `.` だけで辿る**連なり**の綴り (0.75 · MG-115 · `callNarrowed`) —— ここまでの文の分と、いま中に居る式の分。
   * 型の述語・asserts の関数は連なりも関数の型へ絞るので、その連なりは組み込みの値の欄 (`Math.PI` · 0.54 / 0.55) でも呼ぶ形・写した const を呼ぶ形を断らない。
   * 名前の側と違い、条件を置いた const (`const ok = isF(Math.PI);`) からは辿らず、値として置く arrow の本体へは持ち込まない
   * (TypeScript がどちらも絞らない · 実測 —— その場で呼ぶ arrow の本体は絞ったまま読む)。鍵は `memberChainText` の結果 (連なりでなければ null) でそのまま引ける型で持つ。
   */
  let chainNarrowable = new Set<string | null>();
  const chainNarrowedInExpr: ReadonlySet<string | null>[] = [];
  /**
   * いま中に居る `if (x) { … }` の、真の枝で読む名前の束縛 (0.89 · MG-129) —— 条件が名前ただ 1 つなら、TypeScript はその枝の中で
   * 名前を真になる項へ絞る (`x: R | F` は `number | F`・`boolean` は `true`・`null` / `undefined` / `false` / `0` / `""` は落ちる · 実測)。
   * 名前ではなく束縛で持つ (入れ子のブロックで同じ綴りを宣言し直した名前は、この絞り込みを受けない)。枝を抜けると、その名前は `narrowable` へ入る。
   * 既に絞り込まれ得る名前も積むが、読む側がどれも先に `mayBeNarrowed` を見るので、その名前は型で読まれない (今までどおり)。
   * 0.90 (MG-130) から偽の枝も積む (`sense: false` —— 関数の項は真なので落ち、偽になり得る項 (`number` / `string` / `null` / `false` / `0` / `""`) が残り、`boolean` は `false`)。
   * 片方の枝だけが抜ける (return / throw で終わる) `if` は、残りのブロックへ他方の枝の絞り込みを積む (`if (x) { return 0; } (x || g)();` の x は偽の側)。
   * 残りのブロックへ積んだ物は、そのブロックの終わりで降ろし、名前を `narrowable` へ入れる (ブロックを抜けた後は今までどおり型で読まない)。
   * 0.92 (MG-132) から条件が `!x` / `!!x` (名前に `!` を重ねた形) でも積む —— `!` を 1 つ重ねるごとに向きが入れ替わる。`cond` は断りの文が名乗る条件の綴り
   * (`!x`)、`side` はいま中に居るのが条件の真・偽のどちらの側か (`sense` は名前そのものの向き = `side` を `!` の数だけ入れ替えた物)。
   */
  const branchSenses: { readonly b: Binding | undefined; readonly name: string; readonly sense: boolean; readonly cond: string; readonly side: boolean }[] = [];
  /**
   * いま検めている項目の中で、**呼ぶ相手でない所**に現れる名前 (0.76 · MG-116 · `valueNames`)。呼ぶ相手の名前の、宣言した型の綴り (`fnSpelling`) を信じるのは、
   * ここに無い名前だけ —— 渡す・比べる・写す形が 1 つでも在る名前は、型の述語で別の関数の型へ絞られ得る (`if (isP(hs)) { if (hs(a)) { a(); } }` を TypeScript は通す · 実測)。
   * 項目を検める前 (直下の宣言を表へ入れる段) は null —— どの名前も信じない (今までどおり、渡した名前をどれも読まない側)。
   */
  let valueUsed: ReadonlySet<string> | null = null;
  /**
   * このモジュールの型の別名 (`type 名前 = 右辺;`) —— 名前 → 右辺の綴り (0.78 · MG-118)。型の別名は総称にできず (型引数を持たない)、型は巻き上げられるので、書いた順に依らない。
   */
  const typeAliases = new Map(module.items.filter((it): it is Extract<Item, { readonly kind: 'type' }> => it.kind === 'type').map((it) => [it.name, it.type] as const));
  /** いま検めている fn の型引数の名前 (0.80 · MG-120) —— 宣言した型の別名を引くとき、同じ名前の別名を隠す。fn の外では空。 */
  let typeParamNames: ReadonlySet<string> = new Set<string>();
  /**
   * 宣言した型の綴りから読む `FnSpelling` (0.78 · MG-118) —— 関数の型を直に書いた綴り (`fnSpellingOf`) か、**このモジュールの型の別名**で、右辺を辿った先が
   * 関数の型を直に書いた綴りのもの (`np: NP0` · `type NP0 = (v: unknown) => boolean;` —— 別名の別名も辿る)。TypeScript は別名を右辺と同じ型として読む
   * (`if (np(a)) { a(); }` を断り、`type PF = (v: unknown) => v is () => number;` の `if (pf(a)) { a(); }` を通す · 実測)。
   * 辿れない綴り (別の module から引いた名前・括った和・物の型・自分へ戻る別名) は undefined (分からない —— 今までどおり、渡した名前をどれも読まない側)。
   * fn の型引数が別名と同じ名前でも右辺を引く —— 型引数は制約を書けないので、その型の値を呼ぶ形は TypeScript がどれも断り (何も絞らない · 実測)、右辺を
   * 述語でないと読んで断っても、述語と読んで受け取っても、TypeScript が通す形を断ることにはならない。
   */
  function declaredFnSpelling(type: TypeRef | null, seen: ReadonlySet<string> = new Set<string>()): FnSpelling | undefined {
    const direct = fnSpellingOf(type);
    if (direct !== undefined) return withResolvedTarget(direct);
    if (type === null || seen.has(type.text)) return undefined;
    return declaredFnSpelling(typeAliases.get(type.text) ?? null, new Set([...seen, type.text]));
  }
  /**
   * 型の綴りの `|` で切った項のうち、**このモジュールの型の別名**の名前を右辺へ置き換えた綴り (0.79 · MG-119)。別名の別名も、右辺の和の項も辿る:
   * `Z` (`type Z = 0;`) → `0`・`Z1` (`type Z1 = Z;`) → `0`・`Z | null` → `0 | null`・`ZU | "a"` (`type ZU = 0 | 1;`) → `0 | 1 | "a"`。
   * 別名でない項 (関数の型・物の型の切れ端・別の module から引いた名前) と、自分へ戻る別名は、そのまま残す —— 残った項が 1 つでも在る綴りは
   * 関数にならない型の和 (`PRIMITIVE_TYPE`) にならないので、読む側 (`narrowedParam` / `primitiveTypeText`) は今までどおり「分からない」と答える
   * (`v is F | null` は、数の名前を関数へ絞り得る · 実測)。
   * `|` で切るのは文字列の字面の外だけ (`"a|S|b"` の字面の中の名前を置き換えない)。字面の中身はそのまま残す (0.80 · MG-120 —— 宣言した型の側は、
   * 文字列の字面の型が空かどうかで真偽が決まる: `"a"` は必ず真・`""` は必ず偽)。
   * 和の先頭に書いた `|` は項を作らない (`| 'a' | 'b'` → `'a' | 'b'` —— 型の別名の右辺では構文解析の段で落ち、引数の型では綴りに残る)。
   */
  function expandAliases(text: string, seen: ReadonlySet<string> = new Set<string>(), hidden: ReadonlySet<string> = new Set<string>()): string {
    // 型の綴りは空でない (字句を 1 つ以上繋いだ物) ので、項は必ず 1 つ以上在る。
    return text.match(UNION_ATOMS)!.map((atom) => {
      const name = atom.trim();
      // `hidden` (型引数の名前) が隠すのは、この綴りに直に書いた名前だけ —— 別名の右辺を辿る先へは渡さない (0.81 · MG-121)。
      const rhs = seen.has(name) || hidden.has(name) ? undefined : typeAliases.get(name);
      return rhs === undefined ? name : expandAliases(rhs.text, new Set([...seen, name]));
    }).join(' | ');
  }
  /**
   * 宣言した型の綴りの中の、このモジュールの型の別名を右辺へ置き換えた型 (0.80 · MG-120) —— `n: R` · `type R = number;` → `number`。
   * TypeScript は別名を右辺と同じ型として読む (`n()` を断り、`(n || g)()` を断る · 実測)。置き換えた綴りは `primitiveTypeText` / `declaredPrimitiveOf` が
   * 今までどおり読む (どの項も関数にならない型なら、その和と宣言した名前)。
   * **いま検めている fn の型引数と同じ名前は置き換えない** —— `fn s<R>(n: R)` の R は別名ではなく型引数で、TypeScript は `(n && g)()` を通す (実測)。
   * 型引数が隠すのは**宣言した型に直に書いた名前だけ** (0.81 · MG-121) —— `fn s<R>(n: R1)` (`type R1 = R;` · `type R = number;`) の R1 の右辺の R は
   * 別名の R で (別名の右辺はモジュールの直下で読む)、TypeScript は `n()` を断る (実測)。
   */
  function declaredType(type: TypeRef | null): TypeRef | null {
    return type === null ? null : { ...type, text: expandAliases(type.text, new Set<string>(), typeParamNames) };
  }
  /**
   * 宣言した型が関数の型か (0.81 · MG-121) —— 関数の型を直に書いた綴りか、**このモジュールの型の別名**で、右辺を辿った先が関数の型を直に書いた綴りのもの
   * (`f: F` · `type F = () => number;` —— 別名の別名も辿る。辿り方は `declaredFnSpelling` と同じ 1 つ)。TypeScript は別名を右辺と同じ型として読む
   * (`(d ? f : 1)()` を断り、`(f || 1)()` を通す · 実測)。和 (`F | null` / `R | F`)・物の型・別の module から引いた名前・自分へ戻る別名は、関数の型と読まない
   * (分からない側 —— 今までどおり)。
   * **いま検めている fn の型引数と同じ名前は、別名として引かない** —— `fn s<F>(f: F)` の F は型引数で、関数とは限らない (`(f || 1)()` を TypeScript は断る · 実測)。
   * 関数と数えた名前は「必ず真」とも読む (`!f` は必ず偽) ので、関数でないかもしれない名前を関数と数えない。隠すのは宣言した型に直に書いた名前だけ ——
   * `fn s<F>(f: F1)` (`type F1 = F;`) の F1 の右辺の F は別名の F で、TypeScript は関数の型として読む (実測)。
   */
  function declaredFunctionType(type: TypeRef | null): boolean {
    return type !== null && !typeParamNames.has(type.text) && declaredFnSpelling(type) !== undefined;
  }
  /**
   * 型の綴りの和の項を、関数の項 (`'fn'`) と関数にならない型の 1 項 (`number` / `null` / `"a"`) に分ける (0.82 · MG-122)。このモジュールの型の別名は右辺を辿り
   * (別名の別名・右辺の和も)、項の全体を括った括弧は剥がす (`( ( ) => number ) | null`)。どれかの項がそのどちらにも分けられない (物の型・配列・総称・
   * 交差・別の module から引いた名前・自分へ戻る別名・`hidden` (型引数の名前) を直に書いた項) なら undefined (分からない —— 今までどおり)。
   * `hidden` が隠すのは綴りに直に書いた名前だけ (別名の右辺はモジュールの直下で読む · 0.81 と同じ)。
   */
  function typeTermsOf(text: string, seen: ReadonlySet<string>, hidden: ReadonlySet<string>): readonly string[] | undefined {
    const out: string[] = [];
    for (const term of topLevelUnionTerms(text)) {
      const inner = wholeParens(term);
      const rhs = seen.has(term) || hidden.has(term) ? undefined : typeAliases.get(term);
      const terms =
        inner !== undefined ? typeTermsOf(inner, seen, hidden)
        : fnTypeTextSplit(term) !== undefined ? ['fn']
        : PRIMITIVE_ATOM_ONLY.test(term) ? [term]
        : rhs === undefined ? undefined
        : typeTermsOf(rhs.text, new Set([...seen, term]), new Set<string>());
      if (terms === undefined) return undefined;
      out.push(...terms);
    }
    return out;
  }
  /**
   * 引数の宣言した型が、関数の型と関数にならない型が混ざる和か (0.82 · MG-122) —— 和の項に関数の項と関数にならない項が両方在る (`R | F` / `F | null` /
   * `number | (( ) => number)`) か、省ける引数の型が関数の型 (`opt?: F` —— TypeScript は `F | undefined` と読む)。TypeScript は和の項ごとに読む
   * (`(rf || g)()` (`rf: number | F`) を断り、`(fz || g)()` (`fz: F | 0`) を通す · 実測) ので、関数の項と関数にならない項の和として辺・枝に置く。
   * どの項も関数の型 (`declaredCallable` が数える)・どの項も関数にならない型 (`declaredPrimitive` が数える)・分けられない項が在る和は undefined。
   */
  function declaredMixedOf(type: TypeRef | null, optional: boolean): MixedType | undefined {
    const terms = type === null ? undefined : typeTermsOf(type.text, new Set<string>(), typeParamNames);
    if (terms === undefined || !terms.includes('fn')) return undefined;
    const atoms = [...terms.filter((t) => t !== 'fn'), ...(optional ? ['undefined'] : [])];
    if (atoms.length === 0) return undefined;
    return mixedOf(optional ? `${type!.text} | undefined` : type!.text, atoms);
  }
  /**
   * 型の述語・asserts の**絞る先**に書いた別名を、右辺へ置き換えた `FnSpelling` (0.79 · MG-119) —— `(v: number) => v is Z` · `type Z = 0;` → `v is 0`。
   * TypeScript は別名を右辺と同じ型として読む (`if (pza(a)) { a(); }` を断る · 実測)。置き換えた綴りは `narrowedParam` が今までどおり読む
   * (関数にならない型の和へ絞る述語は、渡した名前を呼ぶ形を断る)。絞る先を書かない `asserts v`・述語でない戻りは、そのまま返す。
   * fn の型引数が別名と同じ名前でも置き換える —— 型引数は制約を書けないので、その型へ絞った名前を呼ぶ形は TypeScript がどれも断る (実測)。
   */
  function withResolvedTarget(fn: FnSpelling): FnSpelling {
    const target = calledPredicate(fn, false)?.type ?? null;
    return target === null ? fn : { params: fn.params, returns: fn.returns.slice(0, fn.returns.length - target.length) + expandAliases(target) };
  }
  /**
   * 型引数 `f<T>(…)` (0.21)。**型引数に印の型を置く形は断る** —— `fromJson<VettedUrl>(raw)` のように、型を引数に取る関数
   * (`<T>(s: string) => T`) へ印の型を渡すと、tsc は戻り値を印を名乗る値として扱い、`mint` を通らずに印が出来る (M4 と同じ穴)。
   * `typeof u` / `import("…")` も同じ: 印を持つ値の**型**を名指しできてしまう。
   */
  /**
   * 省ける引数 `x?: T` (0.22)。**印の型を名乗る引数は省けない** —— 省いた呼び出しは値が `undefined` になり、印を受ける口 (sink 関数の行き先・
   * gate を通った値を要る関数) に「印の無い値」を渡せてしまう (T-238 は、印を受ける引数を渡さない呼び出しを断るための検めで、省ける引数はその反対側に口を開ける)。
   * `x?: VettedUrl | null` のように印を含む綴りも同じ。省ける引数は `number` を名乗っても静的に数とは言えない (undefined かもしれない) ので `numeric` から外す。
   */
  const checkOptionalParams = (ps: readonly Param[]): void => {
    for (const p of ps) {
      if (!p.optional) continue;
      const mark = vettedOf(p.type, project.vetted);
      if (mark !== null) report('M4', p.pos, `省ける引数 ${p.name}?: は印 ${mark} を名乗れません —— 省いた呼び出しは値が undefined になり、印を受ける口へ印の無い値を渡せてしまう (印の型の引数は省けません)`);
    }
    // 既定値つきの引数も省ける (0.32 · T-263)。0.22 は `x?: 印` だけを断り、`x: 印 = 式` を見ていなかった —— Mamori の呼び手は引数を渡さないと断られるが、
    // TypeScript の呼び手は省け、そのとき入るのは既定値の式 (`JSON.parse(…)` の any でも `tsc` は通す) で、関門を通っていない値が印の型で口へ届く。
    for (const p of ps) {
      const mark = vettedOf(p.type, project.vetted);
      if (p.init !== null && mark !== null) report('M4', p.pos, `引数 ${p.name} は印 ${mark} を名乗るので既定値を持てません —— 既定値は呼び手が引数を省いたときに入る値で、TypeScript の呼び手が省くと関門を通っていない値が印の型で入ります`);
    }
  };
  const checkTypeArgs = (targs: readonly TypeRef[]): void => {
    for (const ta of targs) {
      const mark = ta.names.find((n) => project.vetted.has(n));
      if (mark !== undefined) report('M4', ta.pos, `型引数に印 ${mark} は置けません —— 型を引数に取る関数が、関門 (mint) を通らずに印を名乗る値を返せてしまう`);
      const escape = ta.names.find((n) => TYPE_SPELLING_WORDS.has(n));
      if (escape !== undefined) report('M4', ta.pos, `型引数に \`${escape}\` は置けません —— 印を持つ値の型・別の module の型を名指しして、印を名乗る値を作れてしまう`);
    }
  };
  /**
   * 初期値の末尾の `satisfies 型` (0.31 · MG-065)。**印の型は名乗れない** —— `satisfies` は型を検めるだけで値を変えず、束縛の印は
   * 初期値の式 (gate の戻り・mint) からしか来ない。それでも印を綴れる場所を増やすと「印を名乗れるのは gate の戻り値・印を運ぶ束縛の型・
   * sink の引数だけ」(M1 / M4) の表が 1 行増え、型の検査 (tsc) に守りを預ける所が 1 つ増える。
   */
  const checkSatisfies = (t: TypeRef | null): void => {
    if (t === null) return;
    const mark = t.names.find((n) => project.vetted.has(n));
    if (mark !== undefined) report('M4', t.pos, `\`satisfies\` の型に印 ${mark} は置けません —— 印は型で名乗るのではなく、gate を通った値が運びます (束縛の印は初期値の式からだけ決まります)`);
  };
  const report = (rule: MamoriDiagnostic['rule'], pos: { line: number; col: number }, message: string): void => {
    out.push({ file, line: pos.line, col: pos.col, rule, message });
  };

  const moduleScope = new Map<string, Binding>();
  /** fn とクラスの構築子の本体のブロック (0.70 · MG-110) —— この中から直下の名前を読むときは、TypeScript は初期値で絞らない (宣言した型で読む)。 */
  const fnBodyScopes = new WeakSet<Map<string, Binding>>();
  const localFns = new Map<string, FnSignature>();
  /** `use` で引いた他の Mamori の関数の外形 (使う側の名前 = 別名 → 外形)。道で解くので、別名にも同名の別の関数にも惑わされない。 */
  const importedFns = new Map<string, FnSignature | undefined>();
  /** 印に関わる値の名前 —— `typeof 名前` で名指しできない (0.36 · T-271)。下の use の loop と、関数の外形を集めた後の loop が入れる。 */
  const markValues = new Set<string>();
  /**
   * Mamori の外の module から `use` で引いた関数の名前 (0.32 · T-261)。**印を名乗る引数を持つ arrow を渡してよいのは、この名前を直に呼ぶ
   * 呼び出しの引数 (か、その引数のオブジェクトの字面の欄) だけ** —— 外の module は TypeScript で、呼び戻しに渡す値の型は `tsc` が外の module の
   * 側で検める (export した関数の印の引数を TypeScript の呼び手が渡すのと同じ信頼)。Mamori の中の呼び手 (即時の呼び出し・別名・`.then` / `.map` ほかの
   * 組み込みのメソッド・Mamori の関数) は引数の来歴を検められないので、そこへ渡す arrow は印を名乗れない。
   */
  const hostFns = new Set<string>();
  /** 上の位置に直に書いた arrow (その場で 1 度だけ外の関数へ渡る)。 */
  const hostCallbacks = new WeakSet<Expr>();
  /** 呼ぶ側に立つメンバの式 (`a.push(…)` の `a.push`)。書き換えるメソッドの名前は、ここに在る式でしか書けない (0.34 · T-265)。 */
  const calledMembers = new WeakSet<Expr>();
  /** 共有の g の正規表現の名前を置いてよい場所の式 —— 文字列のメソッドの引数と、直下の const の別名の初期値 (0.34 · T-266)。 */
  const regexUses = new WeakSet<Expr>();
  /**
   * 呼ぶ側の頭に直に書いた式 → その呼び出しを検めた所の「まだ作られていない直下の名前」(0.47 · MG-087)。引くのは arrow の枝だけ。
   * その場で呼ぶ arrow (`(() => b)()`) の本体は、呼び出しの式を評価した時に走る —— モジュール直下の初期値の中なら、読み込みの時点で走る。
   */
  const runsInPlace = new WeakMap<Expr, ReadonlyMap<string, string> | undefined>();
  /** 読むだけの表の名前を置いてよい場所の式 —— 読むメンバの受け手・`for … of` の回す相手・展開・`new Map(…)` / `new Set(…)` の引数 (0.35 · T-268)。 */
  const tableReads = new WeakSet<Expr>();
  /**
   * ブロックの束縛の置き場 → そのブロックが**これから宣言する**名前と、先に使ったときの断り (0.45 · MG-085)。
   * 置き場 (`own`) は宣言の文を通った名前だけを持つので、「ここに在るが置き場にまだ無い名前」が、宣言より前の名前になる。
   */
  const declaresLater = new WeakMap<Map<string, Binding>, ReadonlyMap<string, string>>();
  /** 名前を 1 つ宣言する。同じ名前を 2 度 (use・定数・関数・extern のあいだで) 宣言すると、あとの物が前の物の外形を隠す (0.4 · T-241)。 */
  const declare = (name: string, b: Binding, pos: { line: number; col: number }): void => {
    if (moduleScope.has(name)) report('M6', pos, `名前 ${name} を 2 度宣言しています (use・extern・定数・関数のあいだで名前は重ねられない)`);
    moduleScope.set(name, b);
  };
  /**
   * 局所の束縛 (引数・const / let・catch・for・arrow の引数) を置く。**モジュール直下の名前 (use・extern・fn・定数) と同じ名前は断る** (T-251)。
   * 呼び出しの外形 (印を返す gate か・印を受ける関数か) は名前だけで引くので、局所の名前が同名の gate を隠すと、
   * 偽の関数の戻り値に gate の印が付いた (`const externalUrlOrNull = (x: string) => JSON.parse(x)` で sink に生の文字列が届いた)。
   */
  const bindLocal = (scope: Map<string, Binding>, name: string, b: Binding, pos: { line: number; col: number }): void => {
    if (moduleScope.has(name)) report('M6', pos, `局所の名前 ${name} は、モジュール直下の同名の宣言 (use・extern・fn・定数) を隠します —— 呼び出しの外形 (印) は名前で引くので、別の名前にしてください`);
    // 同じブロックの中で同じ名前を 2 度宣言させない (0.44 · MG-084)。関数・arrow の引数と catch の束縛は、本体の直下と同じブロックに居る
    // (JavaScript の決まり —— `function f(a) { const a = 1; }` は構文の誤り)。入れ子のブロックと for の本体は別のブロックなので重ねられる。
    if (scope.has(name)) report('M6', pos, redeclaredInBlock(name));
    scope.set(name, b);
  };
  /**
   * `from "…"` の道の検め (use・extern・再輸出に共通 · 0.32 · T-262)。綴りが正規でない道と、`X/index.mamori` を `./X` と名指す道を断る ——
   * どちらも TypeScript は Mamori の module に解くのに、Mamori は別の module と見て外形の検めが外れる。
   */
  const checkSpecifier = (from: string, pos: { line: number; col: number }): void => {
    const problem = specifierProblem(from);
    if (problem !== null) {
      report('M6', pos, `道 "${from}" は正規の綴りではありません —— ${problem} (TypeScript は同じ module に解くのに Mamori は別の module と見て、印を受ける引数の検めが外れます)`);
      return;
    }
    const asIndex = resolveUse(from + '/index', file);
    if (table.exports.has(asIndex)) report('M6', pos, `道 "${from}" は ${asIndex} を指します —— \`index\` まで綴ります (TypeScript は \`${from}/index\` に解くのに、Mamori は別の module と見ます)`);
  };
  /**
   * 印の名前を、印でない物に付ける宣言を断る (0.36 · T-270)。型の綴りの `VUrl` がこの module で指すのは、その宣言 (型の別名・interface・
   * クラス・外の module から引いた同名の物) であって印ではない。印の表 (`marksIn`) がその名前を印と見ないので口は作れないが、
   * 断りの文を「印の型 1 つで受けます (在ったのは VUrl)」にしないために、宣言の場所で理由を言う。
   */
  const refuseMarkName = (name: string | null, pos: { line: number; col: number }, what: string): void => {
    // Stryker disable next-line ConditionalExpression: 等価 —— name が null なら次の行の has(null) が偽で同じく返る (型の絞り込みのためだけに在る)
    if (name === null) return;
    if (!project.vetted.has(name)) return;
    report('M4', pos, `${what} ${name} は印の名前です —— この module では \`${name}\` が印ではなくその宣言を指すので、\`u: ${name}\` と書いた口が印を持たない値を受けます (印は、宣言した Mamori の module から別名を付けずに \`use type { ${name} } from "…"\` で引きます)`);
  };
  for (const it of module.items) {
    if (it.kind === 'type' || it.kind === 'interface' || it.kind === 'class') refuseMarkName(it.name, it.pos, it.kind === 'class' ? 'クラス' : '型');
    if (it.kind === 'use') {
      checkSpecifier(it.from, it.pos);
      refuseMarkName(it.defaultName, it.pos, '`use default` で引いた名前');
      const target = resolveUse(it.from, file);
      if (CAPABILITY_MODULES.has(it.from)) report('M6', it.pos, `\`use … from "${it.from}"\` は宣言できません —— ${it.from} はコード・OS・プロセス・網の口を持つので \`extern sink\` で宣言し、sink 関数の中に閉じ込めます`);
      const exported = table.exports.get(target);
      for (const n of it.names) {
        const local = n.alias ?? n.name;
        // 印そのものを引く形 (宣言した module から・別名なし) だけが、印の名前を名乗れる。
        const isMark = project.vettedHome.get(n.name) === target;
        if (!isMark || n.alias !== null) refuseMarkName(local, it.pos, '`use` で引いた名前');
        // 印に別名を付けて引く形 (0.36 · T-271) —— 別名は印の表に無い名前なので、`-> 別名` と書いた plain 関数が「戻り値の型に印を名乗れるのは gate だけ」(M1) を素通りした。
        if (isMark && n.alias !== null) {
          report('M4', it.pos, `印 ${n.name} は別名 (${n.alias}) で引けません —— 別名は印の名前ではないので、\`-> ${n.alias}\` と書いた関数が、関門を通らずに印の型を名乗る値を返せます (印は宣言した名前のまま引きます)`);
        }
        // 引く名前が export されていない —— 変換後の tsc も止めるが、Mamori の検めが 1 層欠けていた (0.4 · T-241)。
        if (exported !== undefined && !exported.has(n.name)) report('M6', it.pos, `${target} は ${n.name} を export していません (use で引けるのは export した名前だけ)`);
        // 引けなければ undefined (外の module・Mamori でない相対の module・export していない名前は M6 が別に断る)。
        // 型だけの import (`type X`) で引いた名前が関数なら断る (0.24)。型として消える名前を Mamori が関数として検め続けると、
        // 検めと生成物 (tsc) の見る物が食い違う —— 関門 (gate) や印を受ける関数を型の顔で引けてしまう。
        if (n.typeOnly && table.fns.get(fnKey(target, n.name)) !== undefined) report('M6', it.pos, `\`type ${n.name}\` は関数です —— 型だけの import で関数は引けません (関数は \`use { ${n.name} }\` で引きます)`);
        importedFns.set(local, table.fns.get(fnKey(target, n.name)));
        // 引いた値が印に関わるか (0.36 · T-271) —— `typeof 名前` で名指しできない。型だけの import でも `typeof` は書けるので、旗は見ない。
        if (table.fns.get(fnKey(target, n.name))?.markRelated === true || table.markConsts.get(target)?.has(n.name) === true) markValues.add(local);
        // Mamori の外の module (この project の .mamori ではない) から値として引いた名前 —— 呼び戻しを渡してよい相手 (0.32 · T-261)。
        if (exported === undefined && !it.typeOnly && !n.typeOnly) hostFns.add(local);
      }
      // ★ 'pure' は「sink でも、このモジュールの名前でもない」の意味だけを持ち、比べられるのは 'sink' と 'local' だけ
      // なので、その綴りを別の文字列に替えても答えは変わらない (等価)。既定の名前が無い (null) ときに null を鍵として
      // 置いても、名前は文字列で引くので誰にも当たらない (等価)。どちらも mamoriCheckerCoverage.test.ts の
      // 「use で引いた名前へは代入できない」「use default で引いた名前も同じ」が答えのほうを留める。
      // Stryker disable next-line ConditionalExpression,StringLiteral: 上の注記のとおり等価 (null の鍵は引かれない・'pure' は 'sink' / 'local' でないことだけを意味する)
      if (it.defaultName !== null) declare(it.defaultName, { vetted: null, authority: 'pure' }, it.pos);
      for (const n of it.names) {
        // 引いた先の直下の const の扱い (0.35 · T-268 / T-269): 読むだけの表・型を書いていない const は、module をまたいでも同じ物。
        // 2 つの判定は declare の行と分けて書く —— 下の pragma (等価な 'pure' の綴り) が、この 2 つの綴りの変異体まで隠さないように。
        const shared = table.sharedConsts.get(target)?.get(n.name);
        const untypedShared = shared === 'untyped';
        const readonlyTable = shared === 'readonly-table';
        const loadResult = shared === 'load-result';
        // 型だけの名前 (0.53 · MG-093): `type` を付けて引いた名前と、引いた先の Mamori の module が型としてだけ宣言した名前。値の位置に書けない。
        const typeOnly: TypeOnlyKind | undefined = it.typeOnly || n.typeOnly ? 'imported' : table.typeNames.get(target)?.has(n.name) === true ? 'declared' : undefined;
        // 引いた先の、組み込みの値の欄を写した const (0.57 · MG-097) —— module をまたいでも同じ値で、呼べない。
        const valueField = table.valueConsts.get(target)?.get(n.name);
        // Stryker disable next-line StringLiteral: 上の注記のとおり等価 ('pure' は 'sink' / 'local' でないことだけを意味する)
        declare(n.alias ?? n.name, { vetted: null, authority: 'pure', fromMamori: exported !== undefined, sharedRegex: table.sharedRegex.get(target)?.get(n.name), untypedShared, readonlyTable, loadResult, typeOnly, valueField }, it.pos);
      }
    } else if (it.kind === 'extern') {
      if (it.from !== null) checkSpecifier(it.from, it.pos);
      // Stryker disable next-line ConditionalExpression,StringLiteral: `from` が null (global) の口は道を持たない —— 空の道は「外:」の鍵に解かれ、どの module の外形にも当たらない (等価)
      const externTarget = it.from === null ? '' : resolveUse(it.from, file);
      for (const n of it.names) {
        // extern の名前は、生成物では値と型の両方を引く import になる —— 印の名前を引くと、型の綴りが外の module の同名の型を指す (0.36 · T-270)。
        refuseMarkName(n, it.pos, '`extern` で引いた名前');
        // Mamori の module の**印を受ける関数**を extern で引く形 (0.32 · T-262)。extern の名前は外形を持たないので、呼び出しの引数の印の検め (M4) が外れた ——
        // `extern pure { need } from "./g"; need(JSON.parse(raw));`。印を受けない関数を口として宣言する形 (`extern sink { writeExportFile } from "./exportPaths"`) は今も書ける。
        if (table.fns.get(fnKey(externTarget, n))?.paramVetted.some((v) => v !== null) === true) {
          report('M4', it.pos, `${n} は印を受ける Mamori の関数です —— \`extern\` で引くと外形 (印を受ける引数) の検めが外れます (\`use { ${n} } from "${it.from}"\` で引きます)`);
        }
        // Mamori の外の module の関数 —— 呼び戻しを渡してよい相手 (T-261)。
        if (it.authority === 'pure' && it.from !== null && !table.exports.has(externTarget)) hostFns.add(n);
        if (it.authority === 'pure' && it.from === null && SINK_BEARING_GLOBALS.has(n)) {
          report('M6', it.pos, `\`extern pure global ${n}\` は宣言できません —— ${n} は網・記憶・移動・DOM・コードの口をメンバとして持つので、\`pure\` と宣言すると sink を経ずに \`${n}.…(生の値)\` が通ります (危ない口は \`extern sink global ${n}\`、値を読むだけなら型の戻しだけの小さな関数を \`extern pure { … } from "./host"\` で読む)`);
        }
        else if (it.authority === 'pure' && it.from === null && !PURE_GLOBAL_ALLOWED.has(n)) {
          report('M6', it.pos, `\`extern pure global ${n}\` は宣言できません —— pure で宣言できる host は ${[...PURE_GLOBAL_ALLOWED].join(' / ')} だけです (副作用の判断を持たない値と関数のみ)。口として使うなら \`extern sink global\` で宣言し sink 関数の中に閉じ込めます`);
        }
        // Stryker disable next-line ConditionalExpression: `it.from !== null` は型の絞り込みのため。null は CAPABILITY_MODULES に無いので外しても答えは同じ (等価)
        if (it.authority === 'pure' && it.from !== null && CAPABILITY_MODULES.has(it.from)) {
          report('M6', it.pos, `\`extern pure { … } from "${it.from}"\` は宣言できません —— ${it.from} はコード・OS・プロセス・網の口を持つので \`extern sink\` で宣言し、sink 関数の中に閉じ込めます`);
        }
        declare(n, { vetted: null, authority: it.authority }, it.pos);
      }
    } else if (it.kind === 'const') {
      declare(it.name, { vetted: null, authority: 'local', aliasOf: conditionNames(it.init, [moduleScope]), aliasOfCall: callNarrowed(it.init, [moduleScope]).names, numeric: it.type?.text === 'number' || isNumericKey(it.init, []), inert: carriesInert(it.init, [moduleScope]), sharedRegex: table.sharedRegex.get(file)!.get(it.name), untypedShared: it.type === null, readonlyTable: isReadonlyTableConst(it.type, it.init), valueField: table.valueConsts.get(file)!.get(it.name), inferredPrimitive: it.type === null ? inferredConstType(it.init, [moduleScope]) : undefined, ...primitiveConstOf(declaredType(it.type), it.init, [moduleScope]), declaredCallable: declaredFunctionType(it.type) || (it.type === null && it.init.kind === 'arrow'), fnSpelling: declaredFnSpelling(it.type), loadResult: table.sharedConsts.get(file)!.get(it.name) === 'load-result', ...(it.type === null ? copiedFunctionRead(it.init, [moduleScope]) : mixedConstOf(it.type, it.init, [moduleScope])) }, it.pos);
    } else if (it.kind === 'let') {
      declare(it.name, { vetted: null, authority: 'local', mutable: true, moduleLet: true, numeric: it.type.text === 'number', depth: 0, readonlyTable: isReadonlyTableConst(it.type, it.init), ...declaredPrimitiveOf(declaredType(it.type), it.init, true), declaredCallable: declaredFunctionType(it.type), fnSpelling: declaredFnSpelling(it.type), ...mixedConstOf(it.type, it.init, [moduleScope]) }, it.pos);
    } else if (it.kind === 'class') {
      declare(it.name, { vetted: null, authority: 'class' }, it.pos);
    } else if (it.kind === 'fn') {
      declare(it.name, { vetted: null, authority: 'local', declaredCallable: true, fnSpelling: withResolvedTarget({ params: it.params.map((p) => p.name), returns: it.returns.text }) }, it.pos);
      localFns.set(it.name, table.fns.get(fnKey(file, it.name))!);
    }
  }

  /**
   * 再輸出 `export { … } from "./m";` / `export { … };` (0.25 · MG-051)。再輸出は TypeScript の呼び手のための物で、Mamori の `use` では引けない。
   * **口を持つ名前は再輸出できない** —— `extern sink { shell } from "electron"` で宣言した危ない口を `export { shell }` で出すと、
   * 生成物の呼び手 (TypeScript) へ素の口が漏れる (sink 関数の中に閉じ込めるという M2 の約束が、module の外で解ける)。
   * `extern pure` の host の口も同じ (判断を持たない名乗りでも、呼び手が増える = 能力の台帳に載らない道)。
   * 名前の出どころは Mamori で書いた module の export だけ (TypeScript の module の名前は、印を受ける口かどうかをここから見られない)。
   */
  const externNames = new Set<string>();
  const usedLocals = new Map<string, { readonly target: string; readonly name: string }>();
  // `use default X from …` の X (外の module の既定の値)。再輸出は断る (口が素で漏れる)。名前の在否だけを持つ。
  // 既定の import が無いときの null も入れる (名前は文字列なので null に当たらない —— 分岐を持たない形)。
  const defaultLocals = new Set<string | null>();
  // 再輸出の項には `name` が無い (undefined が入る) —— 名前は文字列なので undefined に当たらない。分岐を持たない形。
  const declaredNames = new Set<string | undefined>();
  for (const it of module.items) {
    if (it.kind === 'extern') for (const n of it.names) externNames.add(n);
    else if (it.kind === 'use') {
      defaultLocals.add(it.defaultName);
      for (const n of it.names) usedLocals.set(n.alias ?? n.name, { target: resolveUse(it.from, file), name: n.name });
    } else declaredNames.add((it as { readonly name?: string }).name);
  }
  const reexported = new Set<string>();
  const noteDuplicate = (pos: Pos, name: string): void => {
    if (reexported.has(name)) report('M6', pos, `${name} を 2 度再輸出しています`);
    reexported.add(name);
  };
  for (const it of module.items) {
    if (it.kind !== 'reexport') continue;
    if (it.from === null) {
      // `export { x };` —— use で引いた名前の再輸出だけ。口 (extern) は出せず、自分で宣言した名前は宣言に `export` を付ける。
      for (const n of it.names) {
        noteDuplicate(it.pos, n.name);
        if (externNames.has(n.name)) {
          report('M6', it.pos, `${n.name} は extern の口です —— 口を \`export { … }\` で出すと、TypeScript の呼び手へ素の口が漏れます (sink 関数の中に閉じ込めたまま使います)`);
        } else if (declaredNames.has(n.name)) {
          report('M6', it.pos, `${n.name} はこの module で宣言した名前です —— 宣言に \`export\` を付けます (\`export { … }\` は use で引いた名前の再輸出だけ)`);
        } else if (defaultLocals.has(n.name)) {
          report('M6', it.pos, `${n.name} は外の module の既定の import です —— \`export { … }\` で出すと、外の module の口 (fs・path ほか) が TypeScript の呼び手へ素で漏れます (中で使うだけにします)`);
        } else if (!usedLocals.has(n.name)) {
          report('M6', it.pos, `${n.name} は宣言されていません (\`export { … }\` は use で引いた名前の再輸出)`);
        } else {
          const used = usedLocals.get(n.name)!;
          if (n.typeOnly && table.fns.get(fnKey(used.target, used.name)) !== undefined) report('M6', it.pos, `\`type ${n.name}\` は関数です —— 型だけの再輸出で関数は出せません`);
        }
      }
      continue;
    }
    if (!it.from.startsWith('./') && !it.from.startsWith('../')) {
      report('M6', it.pos, `\`export { … } from <外の module>\` (${it.from}) は書けません —— 再輸出できるのは相対の Mamori module の名前だけです (外の module の口を、検めずに TypeScript の側へ通してしまう)`);
      continue;
    }
    checkSpecifier(it.from, it.pos);
    const target = resolveUse(it.from, file);
    if (target === file) report('M6', it.pos, '自分自身からの再輸出は書けません (宣言に `export` を付けます)');
    const exported = table.exports.get(target);
    if (exported === undefined) {
      report('M6', it.pos, `${target} は Mamori で書いた module ではありません —— 再輸出できるのは Mamori の module が export した名前だけです (TypeScript の module の名前は、印を受ける口かどうか Mamori から見えません)`);
      continue;
    }
    for (const n of it.names) {
      noteDuplicate(it.pos, n.name);
      if (!exported.has(n.name)) report('M6', it.pos, `${target} は ${n.name} を export していません (再輸出できるのは export した名前だけ)`);
      if (n.typeOnly && table.fns.get(fnKey(target, n.name)) !== undefined) report('M6', it.pos, `\`type ${n.name}\` は関数です —— 型だけの再輸出で関数は出せません (関数は \`export { ${n.name} }\` で再輸出します)`);
    }
  }

  /** 名前 → 関数の外形 (このモジュールの物か、use で引いた他の Mamori の物)。 */
  const signatureOf = (name: string): FnSignature | undefined => localFns.get(name) ?? importedFns.get(name);

  /**
   * 型の綴りが**印を指す**か (0.36 · T-271)。印の名前そのもの (プロジェクトのどの印でも —— 断る側は広く取る) か、`typeof` で印に関わる値
   * (`markValues` と、その場の引数 `extra`) を名指しする形。指していれば、その名前を返す。
   *
   * 「戻り値の型に印を名乗れるのは gate 関数だけ」(M1 · T-248) は印の名前の綴りしか見ていなかったので、`typeof`・型の別名・interface の欄・
   * 直下の const の型で、同じ型を別の綴りで名乗れた (どれも `return JSON.parse(x);` の any を `tsc` が通す)。
   */
  const markSpelling = (t: TypeRef, extra?: ReadonlySet<string>): string | null => {
    const direct = vettedOf(t, project.vetted);
    if (direct !== null) return direct;
    if (!t.names.includes('typeof')) return null;
    return t.names.find((n) => markValues.has(n) || extra?.has(n) === true) ?? null;
  };
  /**
   * 印に関わる値の名前を、この module の宣言から増えなくなるまで集める (0.36 · T-271)。`typeof 名前` でその型を名指しすると、印の名前を 1 字も書かずに
   * 印の型を名乗れる (`ReturnType<typeof 関門>` は `印 | null`・`Parameters<typeof 印を受ける関数>` は `[印]`・`typeof 印の型の const` は印そのもの)。
   *
   * - `use` で引いた値 (上の use の loop が入れた): 外形が印に関わる関数 (`FnSignature.markRelated`) と、印に関わるかもしれない const (`ProjectTable.markConsts`)。
   * - 型が印を指す宣言: 関数 (引数・戻り値)・クラス (constructor の引数)・直下の const / let。`typeof 別の印に関わる値` も印を指すので、増えなくなるまで回す。
   * - 型を書いていない const (初期値が字面そのものでない物) —— module が印の名前か、上のどれかを 1 つでも持つときだけ
   *   (`const K = 関門("…");` / `const W = 引いた値;` の型は推論で印を含む。印に関わる物が 1 つも無い module の `typeof api` は今までどおり書ける)。
   */
  const declared: { readonly name: string; readonly types: readonly (TypeRef | null)[]; readonly untypedInit: Expr | null }[] = [];
  for (const it of module.items) {
    if (it.kind === 'fn') declared.push({ name: it.name, types: [...it.params.map((p) => p.type), it.returns], untypedInit: null });
    else if (it.kind === 'class') declared.push({ name: it.name, types: it.params.map((p) => p.type), untypedInit: null });
    else if (it.kind === 'const') declared.push({ name: it.name, types: [it.type], untypedInit: it.type === null ? it.init : null });
    else if (it.kind === 'let') declared.push({ name: it.name, types: [it.type], untypedInit: null });
  }
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of declared) {
      if (markValues.has(d.name)) continue;
      const opaque = d.untypedInit !== null && !isPlainLiteral(d.untypedInit) && (table.vetted.size > 0 || markValues.size > 0);
      if (!opaque && !d.types.some((t) => t !== null && markSpelling(t) !== null)) continue;
      markValues.add(d.name);
      grew = true;
    }
  }
  /** 印を指す型の綴りを、印を名乗れない場所 (`where`) で断る。印の名前なら M1 の文、`typeof` の名指しなら理由を言う。 */
  const refuseMarkSpelling = (t: TypeRef, where: string): void => {
    const named = markSpelling(t);
    if (named === null) return;
    const how = project.vetted.has(named)
      ? `印 ${named} を名乗れるのは gate 関数の戻り値・印を運ぶ引数と局所の束縛だけです`
      : `\`typeof ${named}\` は印に関わる値 (印を受ける・返す関数・印の型の値・型を書いていない直下の const) の型を名指しします`;
    report('M1', t.pos, `${where}に印の型は書けません —— ${how} (印に別の綴りを付けると、関門を通らずに印の型を名乗る値を作れます)`);
  };

  /**
   * `interface N extends B { … }` (0.30 · MG-061)。基底に置けるのは**先に宣言した interface か use で引いた名前**だけ。
   * - 印の型は断る (M4): 印は `mint` でだけ作る。印の型を継いだ型の値は、印を持たないのに印の型として受け取られる (`tsc` は原始型との交差を継げないと
   *   止めるが、Mamori の層でも先に断る)。
   * - 型の別名・定数・関数・口・クラス・まだ宣言していない interface・自分自身・宣言していない名前 (`Record` / `Error` / `Array` ほかの組み込み) は断る (M6):
   *   別名は印の型や和の型を隠せ、組み込みの型は原型の名前を欄として持ち込む。use で引いた名前が関数なら断る (型として消える名前ではない)。
   */
  const interfacesSoFar = new Set<string>();
  const checkInterfaceBase = (it: Extract<Item, { kind: 'interface' }>): void => {
    interfacesSoFar.add(it.name);
    const base = it.base;
    if (base === null) return;
    if (base.name === it.name) {
      report('M6', base.pos, `interface ${it.name} は自分自身を継げません`);
    } else if (project.vetted.has(base.name)) {
      report('M4', base.pos, `interface ${it.name} は印の型 ${base.name} を継げません —— 印は \`mint\` でだけ作ります (印の型を継いだ型の値は、印を持たないのに印の型として受け取られます)`);
    } else if (!interfacesSoFar.has(base.name) && !usedLocals.has(base.name)) {
      const why = externNames.has(base.name) || defaultLocals.has(base.name)
        ? '外の口です (interface だけが継げます)'
        : declaredNames.has(base.name)
          ? '先に宣言した interface ではありません (型の別名・定数・関数・まだ宣言していない物は継げません)'
          : '宣言されていません (継げるのは先に宣言した interface か、use で引いた名前だけです。組み込みの型 Record / Error / Array ほかは継げません)';
      report('M6', base.pos, `interface ${it.name} の基底 ${base.name} は${why}`);
    } else if (usedLocals.has(base.name) && signatureOf(base.name) !== undefined) {
      report('M6', base.pos, `interface ${it.name} の基底 ${base.name} は関数です —— interface だけが継げます`);
    }
  };

  /** モジュール直下の const / let / クラスの名前を、書いた順に (0.46 · MG-086 —— 直下の宣言はこの順に作られる)。 */
  const loadOrder = module.items.filter((it): it is Extract<Item, { readonly kind: 'const' | 'let' | 'class' }> => it.kind === 'const' || it.kind === 'let' || it.kind === 'class').map((it) => it.name);
  /** その宣言と、その後ろの直下の宣言の名前 → 宣言より前で使ったときの断り (自分の初期値で自分を読む形も含む)。 */
  const notYetLoaded = (name: string): ReadonlyMap<string, string> => new Map(loadOrder.slice(loadOrder.indexOf(name)).map((n) => [n, usedBeforeLoaded(n)]));

  for (const it of module.items) {
    // 絞り込みは項目をまたがない (0.73 · MG-113) —— fn は巻き上げられ、直下の初期値は 1 つの式。
    narrowable = new Set<string>();
    callNarrowable = new Set<string>();
    chainNarrowable = new Set<string | null>();
    const usedAsValue = new Set<string>();
    valueNames(it, usedAsValue);
    valueUsed = usedAsValue;
    // 定数の初期値は役割を持たない。role は 'sink' / 'gate' との比べにしか使われないので、'plain' の綴りや
    // 器そのものを替えても答えは変わらない (等価) —— 答えは「定数の初期値からも参照できない」(M2) と
    // 「定数の初期値の奥 (配列の中)」が留める。
    if (it.kind === 'const') {
      // Stryker disable next-line StringLiteral,ObjectLiteral: 上の注記のとおり等価 (role は 'sink' / 'gate' でないことだけを意味する)
      const constCtx: Ctx = { role: 'plain', returnVetted: null, destVetted: null };
      // 型を書いていない const の初期値の中の `new Map(…)` / `new Set(…)` は断る (0.33 · T-264)。`satisfies` は宣言の型ではない
      // (束縛の型は推論のまま = 書き換えられる) ので数えない。
      // 共有の初期値 (0.34 · T-266 / T-267): 正規表現の flag と、書き換えるメソッドを持つ組み込みを見る。別名 (`const A = B;`) は共有の正規表現を運んでよい。
      regexUses.add(it.init);
      // 型が印を指す直下の const (0.36 · T-271): 印そのもの (`印` / `印 | null`) なら初期値が印を運ぶこと、そうでなければ断る
      // (`export const US: readonly 印[] = JSON.parse(…);` は、関門を通っていない値を印の型で TypeScript の呼び手へ渡した)。
      if (it.type !== null) {
        const exact = carriedMark(it.type, table.vetted);
        if (exact === null) refuseMarkSpelling(it.type, `モジュール直下の const ${it.name} の型`);
        // 直下の束縛は印を運ばない (どれも `vetted: null`) ので、名前の来歴は引かない —— 印を運ぶ初期値は関門の呼び出しだけ。
        else if (provenance(it.init, []) !== exact) report('M4', it.pos, `${it.name} は印 ${exact} の型ですが、入れる値は印を持ちません`);
      }
      const shared = { name: it.name, direct: it.init, mutable: false };
      // 初期値が、この宣言・後ろの宣言の名前を直に使う形 (0.46 · MG-086) —— 読み込みの時点ではまだ作られていない。
      const later = notYetLoaded(it.name);
      checkExpr(it.init, [moduleScope], it.type === null ? { ...constCtx, sharedUntyped: it.name, sharedInit: shared, notYetLoaded: later } : { ...constCtx, sharedInit: shared, notYetLoaded: later });
      checkSatisfies(it.satisfies);
    }
    if (it.kind === 'let') {
      checkModuleLet(it);
      continue;
    }
    if (it.kind === 'class') {
      checkClass(it);
      continue;
    }
    if (it.kind === 'interface') {
      checkInterfaceBase(it);
      // 印を欄に持つ型へ名前を付ける形 (0.36 · T-271) —— `-> Box` と書いた plain 関数が M1 を素通りする。
      for (const m of it.members) refuseMarkSpelling(m.type, `interface ${it.name} の欄 ${m.name} の型`);
      continue;
    }
    if (it.kind === 'type') {
      refuseMarkSpelling(it.type, `型の別名 ${it.name} の中`);
      continue;
    }
    if (it.kind !== 'fn') continue;
    const sig = localFns.get(it.name)!;
    // 型引数 (0.23) —— 印の名前を型引数に使うと、`u: VettedUrl` が型引数の方を指して、印を持たない値が印を名乗る引数に見える。
    // gate / sink は印を作る・危ない口を呼ぶ関数なので、型を引数に取らせない (型を替えて呼べる口は増やさない)。
    for (const tp of it.typeParams) {
      if (project.vetted.has(tp.name)) report('M4', tp.pos, `型引数 ${tp.name} は印の名前です —— 型引数の名前で印を名乗れてしまい、印を持たない値を印を受ける口へ渡せます`);
    }
    if (it.role !== 'plain' && it.typeParams.length > 0) {
      report('M4', it.typeParams[0]!.pos, `${it.role} 関数 ${it.name} は型引数を持てません —— 印を作る・危ない口を呼ぶ関数を、呼ぶ側の型で変えられる形にしない`);
    }
    // 戻り値の型に印を名乗れるのは gate 関数だけ (0.11 · T-248)。0.10 まで、plain / sink 関数が `-> VettedUrl` と宣言でき、
    // 型述語 (`-> s is VettedUrl` / `asserts s is …` / `this is …`) は **`tsc` も検めない型の主張**なので、戻り値に `true` を
    // 返すだけで、関門 (`mint`) を通らずに生成物の呼び出し側へ印の型を渡せた (印を作れるのは gate の `mint` だけ、の穴)。
    // 0.36 (T-271): 印の名前はプロジェクト全体で見る (この module が引いていない印の綴りでも断る)。`typeof` で印に関わる値 (関門・印を受ける関数・
    // 印の型の引数) を名指しする形も同じ —— `-> ReturnType<typeof 関門>` は印の名前を書かずに `印 | null` を名乗る。
    if (it.role !== 'gate') {
      const named = markSpelling(it.returns, new Set(it.params.filter((p) => p.type !== null && markSpelling(p.type) !== null).map((p) => p.name)));
      if (named !== null) {
        const how = project.vetted.has(named)
          ? `戻り値の型に印 ${named} を名乗れるのは gate 関数だけです (型述語 \`x is ${named}\` も同じ —— \`tsc\` は述語を検めないので、関門を通らずに印の型を偽造できます)`
          : `戻り値の型に \`typeof ${named}\` は書けません —— ${named} は印に関わる値 (印を受ける・返す関数・印の型の値・型を書いていない直下の const) で、その型を名指しすると、関門を通らずに印の型を名乗る値を返せます (戻り値の型に印を名乗れるのは gate 関数だけ)`;
        report('M1', it.returns.pos, `${it.name}: ${how}`);
      }
    }
    if (it.role === 'sink') {
      const dest = it.params[0];
      if (dest === undefined) {
        report('M3', it.pos, `sink 関数 ${it.name} に行き先の引数がありません (第 1 引数を印の型で受けます)`);
      } else {
        if (dest.type === null) {
          report('M3', dest.pos, `sink 関数 ${it.name} の行き先 ${dest.name} (第 1 引数) は印の型 1 つで受けます (在ったのは 型なし) —— 素の値を行き先に受ける危ない口は作れません`);
        } else if (!table.vetted.has(dest.type.text)) {
          report('M3', dest.pos, `sink 関数 ${it.name} の行き先 ${dest.name} (第 1 引数) は印の型 1 つで受けます (在ったのは \`${dest.type.text}\`) —— 素の値を行き先に受ける危ない口は作れません`);
        }
      }
    }
    // sink 関数の行き先の印 (第 1 引数) —— 危ない口へ渡してよい第 1 引数はこの印を持つ値だけ (0.3 · T-225)。
    // 読むのは sink 関数の中 (checkCallee の role === 'sink' の枝) だけなので、役で分けずに置く。
    const ctx: Ctx = { role: it.role, returnVetted: sig.returnVetted, destVetted: sig.paramVetted[0] ?? null };
    // 宣言した型の別名を引く間、この fn の型引数と同じ名前の別名を隠す (0.80 · MG-120)。
    typeParamNames = new Set(it.typeParams.map((tp) => tp.name));
    const scope = new Map<string, Binding>();
    fnBodyScopes.add(scope);
    checkOptionalParams(it.params);
    for (const p of it.params) {
      bindLocal(scope, p.name, { vetted: carriedMark(p.type, table.vetted), authority: 'local', numeric: !p.optional && p.type?.text === 'number', readonlyTable: namesReadonlyTable(p.type), declaredPrimitive: paramPrimitiveText(declaredType(p.type), p.optional), declaredCallable: !p.optional && declaredFunctionType(p.type), declaredMixed: declaredMixedOf(p.type, p.optional), fnSpelling: declaredFnSpelling(p.type) }, p.pos);
      if (p.init !== null) checkExpr(p.init, [moduleScope], ctx);
    }
    // 本体の直下は引数と同じブロック (0.44 · MG-084) —— 引数と同じ名前の const / let を本体の直下に置けない。
    checkBlock(it.body, [moduleScope], ctx, scope);
    typeParamNames = new Set<string>();
  }

  /**
   * モジュール直下の `let 名前: 型 = 初期値;` (0.28 · MG-058)。
   * 関数の呼び出しをまたいで値を運ぶので、局所の `let` より厳しく絞る:
   * - 印の型にできない —— 印は mint でだけ作る (宣言の初期値は mint を書けないので、印の型の let は M4 の洗浄か、読んだ側が印を名乗る穴になる)。
   * - 初期値は、計算した鍵の添字の結果 (inert) を運べない —— 関数 A が入れた inert を関数 B が読む道は、本体を先頭から 1 度しか検めない検査が追えない (T-259 のモジュール版)。
   * - export できない (parser が断る) ので、書き換えられるのはこのモジュールの関数の中だけ。
   */
  function checkModuleLet(it: Extract<Item, { readonly kind: 'let' }>): void {
    // 0.36 (T-271): 印そのものの型だけでなく、印を含む型 (`印[]`)・`typeof` で印に関わる値を名指しする型も断る。
    const mark = carriedMark(it.type, table.vetted);
    if (mark === null) refuseMarkSpelling(it.type, `モジュール直下の let ${it.name} の型`);
    if (mark !== null) {
      report('M4', it.pos, `モジュール直下の let ${it.name} は印 ${mark} の型にできません —— 印は mint でだけ作る値で、関数の呼び出しをまたいで運ぶと、印を作った関数の外で印を名乗る値が読めてしまう`);
    }
    refuseInert(it.init, [moduleScope], 'モジュール直下の let の初期値');
    // Stryker disable next-line StringLiteral,ObjectLiteral: 定数の初期値 (448 行) と同じ理由で等価 —— role は 'sink' / 'gate' との比べにしか使われず、returnVetted / destVetted は gate・sink の枝の中でしか読まれない
    const letCtx: Ctx = { role: 'plain', returnVetted: null, destVetted: null, sharedInit: { name: it.name, direct: it.init, mutable: true } };
    // 初期値が、この宣言・後ろの宣言の名前を直に使う形 (0.46 · MG-086)。
    checkExpr(it.init, [moduleScope], { ...letCtx, notYetLoaded: notYetLoaded(it.name) });
  }

  /**
   * 例外のクラス `class N extends Error { constructor(…) { super(…); } }` (0.27 · MG-056)。
   * 構文は parser が (基底は `Error` だけ・欄もメソッドも `this` も無い) 絞ってある。検査器が見るのは次の 2 つ:
   * - 基底の `Error` が、このモジュールの名前で隠れていないこと —— `use { X alias Error }` や定数 `Error` があると、生成物の
   *   `extends Error` はそちらを指して、Mamori が検めていない基底を継ぐ。
   * - 引数の既定値と `super(…)` の引数は式なので、**plain の役**で検める (宣言していない名前・危ない口・印の作成は他の関数と同じく断る)。
   */
  function checkClass(it: Extract<Item, { readonly kind: 'class' }>): void {
    if (moduleScope.has('Error')) {
      report('M6', it.pos, `クラス ${it.name} の基底の \`Error\` が、このモジュールの名前 (use・extern・定数・関数) で隠れています —— 生成物の \`extends Error\` はそちらを指します`);
    }
    // Stryker disable next-line StringLiteral,ObjectLiteral: 役は 'gate' / 'sink' と比べるだけで、'plain' の綴りや他の欄は gate / sink の枝の中でしか読まれない (等価)
    const classCtx: Ctx = { role: 'plain', returnVetted: null, destVetted: null };
    const scope = new Map<string, Binding>();
    fnBodyScopes.add(scope);
    checkOptionalParams(it.params);
    for (const p of it.params) {
      bindLocal(scope, p.name, { vetted: carriedMark(p.type, table.vetted), authority: 'local', numeric: !p.optional && p.type?.text === 'number', readonlyTable: namesReadonlyTable(p.type), declaredPrimitive: paramPrimitiveText(declaredType(p.type), p.optional), declaredCallable: !p.optional && declaredFunctionType(p.type), declaredMixed: declaredMixedOf(p.type, p.optional), fnSpelling: declaredFnSpelling(p.type) }, p.pos);
      if (p.init !== null) checkExpr(p.init, [moduleScope], classCtx);
    }
    for (const a of it.superArgs) {
      refuseInert(a, [moduleScope, scope], '`super` の引数');
      checkExpr(a, [moduleScope, scope], classCtx);
    }
  }

  interface Ctx {
    readonly role: 'gate' | 'sink' | 'plain';
    readonly returnVetted: string | null;
    /** sink 関数の行き先 (第 1 引数) の印。sink 関数の外と、行き先の型が印でない (M3 を出した) ときは null。 */
    readonly destVetted: string | null;
    /**
     * 型を書いていないモジュール直下の const の初期値を検めている間だけ、その const の名前 (0.33 · T-264)。
     * arrow の本体は新しい Ctx で検めるので、`() => new Map()` (呼ぶたびに新しい入れ物) には届かない。
     */
    readonly sharedUntyped?: string;
    /**
     * モジュール直下の const / let の初期値を検めている間だけ、その名前と初期値の式そのもの (0.34 · T-266 / T-267)。
     * 呼び出しをまたいで生き続ける値なので、状態を持つ正規表現 (g / y) と、書き換えるメソッドを持つ組み込み (Date / URL) を見る。
     * arrow の本体は新しい Ctx で検める (呼ぶたびに新しい値を作る) ので、ここへは届かない。
     */
    readonly sharedInit?: { readonly name: string; readonly direct: Expr; readonly mutable: boolean };
    /**
     * モジュール直下の const / let の初期値を検めている間だけ: この宣言と、その後ろで宣言する直下の const / let / クラスの名前 → 断りの文 (0.46 · MG-086)。
     * arrow の本体は新しい Ctx で検める (呼ばれるのは読み込みの後) ので、ここへは届かない。
     */
    readonly notYetLoaded?: ReadonlyMap<string, string>;
  }

  /**
   * モジュール直下の初期値の中の正規表現 (0.34 · T-266)。g / y の付いた正規表現は `lastIndex` という状態を持ち、`.test` / `.exec` のたびに進む ——
   * 直下に置くと呼び出しをまたいで残り、**同じ入力への答えが呼ぶたびに変わる** (`/x/g.test("x")` は true・false・true…)。関門なら 2 度目に素通りする。
   * - y は断る (置き換えのメソッドも y の `lastIndex` を読む)。
   * - g は、直下の const の初期値そのもの (`const RE = /…/g;`) のときだけ置ける —— 名前で追い、文字列のメソッドの引数にしか渡せない。
   *   表の欄・配列の項・let の中では名前で追えないので断る。
   * - flag が字面で分からない `new RegExp(p, flags)` は断る。
   */
  function checkSharedRegex(e: Expr, flags: string | null, shared: NonNullable<Ctx['sharedInit']>): void {
    if (flags === null) {
      report('M6', e.pos, `モジュール直下の ${shared.name} の正規表現は、flag を文字列の字面で書きます —— 実行時に決まる flag は g / y (状態を持つ正規表現) かどうかを検められません`);
    } else if (flags.includes('y')) {
      report('M6', e.pos, `モジュール直下の ${shared.name} に y の付いた正規表現は置けません —— \`lastIndex\` という状態を持ち、呼び出しをまたいで残るので、同じ入力への答えが呼ぶたびに変わります (使う関数の中で作ります)`);
    } else if (flags.includes('g') && (shared.mutable || e !== shared.direct)) {
      report('M6', e.pos, `モジュール直下の ${shared.name} の中に g の付いた正規表現は置けません —— \`lastIndex\` という状態を持ち、\`.test\` / \`.exec\` のたびに進むので、同じ入力への答えが呼ぶたびに変わります。g の正規表現は \`const 名前 = /…/g;\` と直下の const の初期値そのものに書くか (文字列のメソッドの引数にだけ渡せます)、使う関数の中で作ります`);
    }
  }

  /**
   * 関数の結果を置いた直下の const の名前を読む形を断る (0.37 · T-274)。値として読む形 (`checkExpr` の名前の枝) と、直に呼ぶ形 (`checkCallee`) の両方から呼ぶ。
   * 読めないのは Mamori の中だけ —— `export` して TypeScript の側で読む・起動の副作用のために置く形 (`export const booted = boot();`) は今までどおり書ける。
   */
  function refuseLoadResult(name: string, pos: Pos): void {
    report('M6', pos, `${name} は、関数の呼び出しの結果を置いたモジュール直下の const なので、Mamori の中では読めません —— 関数が返した物は、閉じ込めた配列・let・Map を呼び出しをまたいで持てるので、const と名乗る名前の後ろで関門の判定が変わります。状態を持つ物は型つきの \`let\` に置き (状態と名乗る)、決まった値は字面と組み込み (\`new Map(…)\` / \`Object.entries(…)\` ほか) だけで組みます`);
  }

  /**
   * 型だけの名前を値の位置に書く形を断る (0.53 · MG-093)。断ったら true。値として読む形 (`checkExpr` の名前の枝 —— メンバの受け手・`new` の相手・引数・戻り値は
   * どれもここを通る)・名前を直に呼ぶ形 (`checkCallee`)・`instanceof` の右辺 (`checkInstanceofRight`) の 3 か所から呼ぶ (後の 2 つは名前の枝を通らない)。
   */
  function refuseTypeOnly(name: string, pos: Pos, b: Binding | undefined): boolean {
    if (b?.typeOnly === undefined) return false;
    report('M6', pos, typeOnlyAsValue(name, b.typeOnly));
    return true;
  }

  /** 名前の式ならその束縛、そうでなければ undefined (`f()()` / `a.b.c(…)` の頭は名前ではない)。 */
  function bindingOf(e: Expr, scopes: readonly Map<string, Binding>[]): Binding | undefined {
    switch (e.kind) {
      case 'ident':
        return lookup(scopes, e.name);
    }
    return undefined;
  }

  function lookup(scopes: readonly Map<string, Binding>[], name: string): Binding | undefined {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const b = scopes[i]!.get(name);
      if (b !== undefined) return b;
    }
    return undefined;
  }

  /**
   * `builtinValueFieldOf` を、いまの束縛と絞り込みで引く —— 連なりの頭の名前に束縛が在れば、隠した同じ綴り。
   * 型の述語・asserts の関数に渡した連なりは、関数の型へ絞られ得るので値の欄として読まない (0.75 · MG-115)。
   */
  function builtinValueField(e: Expr, scopes: readonly Map<string, Binding>[]): ValueFieldRead | undefined {
    return mayBeChainNarrowed(e) ? undefined : builtinValueFieldOf(e, (head) => bindingOf(head, scopes) !== undefined);
  }

  /** 呼べる束縛でないと分かっている const か —— 組み込みの値の欄を写した const (局所・直下・`use` で引いた名前) の、写した元の綴り (0.56 / 0.57)。`let` は入れ直せるので数えない。 */
  /** 束縛の表から、関数にならない型と宣言した名前の型の綴りを引く関数 (0.66 · MG-106) —— `callFacts` へ渡す。 */
  function primitiveTypeIn(scopes: readonly Map<string, Binding>[]): NameTypes {
    return {
      typeOf: (name) => {
        const b = lookup(scopes, name);
        // ここまでの条件・代入が絞り込み得る名前は、関数にならない型を宣言した型では読まない (0.73 · MG-113)。
        const primitive = mayBeNarrowed(name) ? undefined : edgePrimitive(name, b, scopes);
        if (primitive !== undefined) return { primitive };
        // 混ざる和と宣言した引数 (0.82 · MG-122) —— 条件・代入が絞り込み得るなら読まない (絞ると関数の項だけになり得る —— `if (fn0) { (fn0 || 1)(); }`)。
        const mixed = edgeMixed(name, b, scopes);
        if (typeof mixed === 'object') return { mixed };
        return b?.declaredCallable === true || mixed === 'callable' ? 'callable' : undefined;
      },
      narrowedBy: (test) => conditionNames(test, scopes),
    };
  }

  /**
   * 関数の型と関数にならない型が混ざる和と宣言した const / let の欄 (0.85 · MG-125) —— `const x: F | null = …;` / `let x: R | F = …;`。
   * TypeScript は和と宣言した変数を初期値で絞る (`const x: F | null = null;` の x は null・`= g;` なら F・`const x: R | F = 1;` は number —— 宣言した項のうち初期値が入る項だけ · 実測)
   * ので、0.70 の `narrowsByInit` と同じ規則で読む: 初期値の字面なら関数にならない項へ (`narrowedByInit`)・関数の初期値 (矢印・関数の名前) なら関数の型へ
   * (`edgePrimitive` の字面の項と、関数の型の初期値は同時に立たない —— 直に呼ぶ形の断りはこれを前提に `edgeMixed` を見ない)。
   * let も同じに絞る —— 入れ直した後の型は、その代入が絞り込み得る名前として読まない (`mayBeNarrowed`) ので届かず、矢印の中から読む形 (TypeScript は宣言した和で読み得る)
   * は宣言した和が絞った型を必ず含む (絞った型で断る形は宣言した和でも断る —— 360 形の差分で確かめた)。初期値の無い let は宣言した和で読む。
   * 直下の名前を fn の本体から読むときは宣言した和で読む (fn は巻き上げられ、どこから呼ばれるか分からない —— `MG()` (`const MG: F | null = h;`) を TypeScript は断る)。
   */
  function mixedConstOf(type: TypeRef | null, init: Expr | null, scopes: readonly Map<string, Binding>[]): Pick<Binding, 'declaredMixed' | 'narrowsByInit' | 'narrowedPrimitive' | 'narrowedCallable' | 'narrowedMixed'> {
    const declaredMixed = declaredMixedOf(type, false);
    if (declaredMixed === undefined) return {};
    // 初期値の無い let は、引数と同じく宣言した和で読む (TypeScript も、代入する前の名前を宣言した型で読む —— 代入した後は、その代入が絞り込む名前として読まない)。
    if (init === null) return { declaredMixed };
    const byName = narrowedByName(declaredMixed, init, scopes);
    if (byName !== undefined) return { declaredMixed, narrowsByInit: true, ...byName };
    // 関数の初期値は、矢印か、関数と読める名前 (写した const が運ぶ読みと同じ 1 つ —— 関数の型の名前・このモジュールの fn・関数で絞った混ざる和の const)。
    const fnInit = init.kind === 'arrow' || copiedFunctionRead(init, scopes).declaredCallable === true;
    return { declaredMixed, narrowsByInit: true, narrowedPrimitive: narrowedByInit(declaredMixed.atoms, init), narrowedCallable: fnInit };
  }
  /**
   * 辺・枝に置いた名前・直に呼ぶ名前・写す名前を読む、混ざる和の読み (0.85 · MG-125) —— 引数は宣言した和のまま。初期値で絞る const / let は、直下の名前を
   * fn の本体から読むときだけ宣言した和で、ほかは絞った後の型: 関数の初期値で絞った const は関数の型 (`'callable'`)・字面で絞った const は
   * `edgePrimitive` が関数にならない項を答える・名前の初期値は分からない (undefined)。条件・代入が絞り込み得る名前は読まない。
   */
  function edgeMixed(name: string, b: Binding | undefined, scopes: readonly Map<string, Binding>[]): MixedType | 'callable' | undefined {
    if (b?.declaredMixed === undefined || mayBeNarrowed(name)) return undefined;
    const read = mixedRead(name, b, scopes);
    const sense = branchSense(b);
    // `if (x) { … } else { … }` の偽の側 (0.90 · MG-130) —— 関数の項は真なので落ち、関数にならない項だけが残る (`edgePrimitive` が答える)。
    // 両方の向きに絞った名前 (起こり得ない枝 —— TypeScript は never と読む) も読まない。
    if (sense === false || sense === null) return undefined;
    // `if (x) { … }` の真の枝 (0.89 · MG-129) —— 関数の項は真なので残り、関数にならない項は真になり得る項だけが残る。どれも残らなければ関数の型。
    if (typeof read !== 'object' || sense === undefined) return read;
    const kept = truthyAtoms(read.atoms);
    return kept.length === 0 ? 'callable' : mixedOf(read.text, kept);
  }

  /** 混ざる和と宣言した名前の、枝の絞り込みを掛ける前の読み (0.90 · MG-130 —— `edgeMixed` から出した。偽の側の `edgePrimitive` も読む)。 */
  function mixedRead(name: string, b: Binding, scopes: readonly Map<string, Binding>[]): MixedType | 'callable' | undefined {
    const fromFnBody = moduleScope.get(name) === b && scopes.some((s) => fnBodyScopes.has(s));
    return b.narrowsByInit !== true || fromFnBody ? b.declaredMixed : b.narrowedMixed ?? (b.narrowedCallable === true ? 'callable' : undefined);
  }

  /**
   * いま中に居る枝が、束縛 b を真・偽のどちらへ絞るか (0.90 · MG-130)。積んだ物がどれも同じ向きならその向き・積んだ物が無いか、両方の向きが在れば (起こり得ない枝 —— TypeScript は never と読む)
   * 分からない (undefined)。
   */
  function branchSense(b: Binding | undefined): boolean | undefined | null {
    const senses = new Set(branchSenses.filter((e) => e.b === b).map((e) => e.sense));
    if (senses.size === 0) return undefined;
    return senses.size === 1 ? [...senses][0]! : null;
  }

  /**
   * 断りの文が名乗る、名前を絞った物 (0.90 · MG-130) —— 初期値 (`narrowsByInit`) と、いま中に居る枝の条件 (`if (x)` の真・偽の側)。
   * 「初期値で」とだけ言うと、枝で絞った名前について偽になる。
   */
  function narrowedBy(b: Binding): string {
    // 条件の綴りごとに 1 つ名乗る (`if (x)` と `if (!x)` の両方で同じ向きへ絞った名前は、両方を言う)。両方の向きに絞った名前 (起こり得ない枝) は型で読まないので、
    // ここへは来ない —— 積んだ物はどれも同じ向きである。
    const conds = [...new Map(branchSenses.filter((e) => e.b === b).map((e) => [`${e.cond}:${e.side}`, `条件 \`if (${e.cond})\` の${e.side ? '真' : '偽'}の側`])).values()];
    const parts = [...(b.narrowsByInit === true ? ['初期値'] : []), ...conds];
    return parts.join('と');
  }

  /**
   * 混ざる和と宣言した const / let を、名前の初期値の型で絞る (0.86 · MG-126) —— TypeScript は宣言した和の項のうち、初期値の型のどれかの項が入る項だけを残し
   * (`const x: R | F = m;` · `m: number` の x は number · `const x: F | null = p;` · `p: F | null` は F | null のまま)、初期値の型が残した項へ入らなければ
   * 宣言した和で読む (宣言は断られる · 実測)。初期値の名前は、関数にならない型 (`edgePrimitive`) か混ざる和 (`edgeMixed`) と読める名前だけ。
   * 関数と読める名前は `copiedFunctionRead` が答える (undefined を返して今までの道へ)。関数の項と関数にならない項の一部だけが残る形
   * (`const x: F | null | number = p;` · `p: F | null`) は、残った項の和として読む (0.87 · MG-127 —— TypeScript は x を `F | null` と読み、`x()` を 2721 で断る · 実測)。
   */
  function narrowedByName<T extends Pick<MixedType, 'text' | 'atoms'>>(declared: T, init: Expr, scopes: readonly Map<string, Binding>[]): { readonly narrowedPrimitive?: string; readonly narrowedMixed?: T | MixedType } | undefined {
    // Stryker disable next-line ConditionalExpression: 名前でない初期値は init.name が undefined になり、下の lookup・edgeMixed・edgePrimitive がどれも undefined を返して undefined になる (等価)。`kind` の判定は型の絞り込みのために要る
    if (init.kind !== 'ident' || mayBeNarrowed(init.name) || mayBeCallNarrowed(init.name)) return undefined;
    const b = lookup(scopes, init.name);
    const mixed = edgeMixed(init.name, b, scopes);
    // 関数と読める名前 (mixed が 'callable') は関数にならない型を持たないので、edgePrimitive が undefined を返し、関数の初期値の道 (`copiedFunctionRead`) へ戻る。
    const srcText = typeof mixed === 'object' ? mixed.atoms : edgePrimitive(init.name, b, scopes);
    if (srcText === undefined) return undefined;
    const atomsOf = (text: string): string[] => text.match(PRIMITIVE_TYPE_ATOMS)!.flatMap((a) => (a === 'boolean' ? ['true', 'false'] : [a]));
    // 項が入るかは 0.70 の字面と同じ 1 つ (`literalFits`) —— 同じ綴りは入る。関数の項の印 'fn' は同じ綴りの 'fn' にだけ入る (数・文字列の項の規則に当たらない)。
    const src = [...atomsOf(srcText), ...(typeof mixed === 'object' ? ['fn'] : [])];
    const dstPrims = atomsOf(declared.atoms);
    const dst = [...dstPrims, 'fn'];
    // 初期値の型が宣言した和へ入らない —— TypeScript は宣言を断り、宣言した和で読む。
    if (!src.every((s) => dst.some((d) => literalFits(s, d)))) return { narrowedMixed: declared };
    const keptPrims = dstPrims.filter((d) => src.some((s) => literalFits(s, d)));
    if (!src.includes('fn')) return { narrowedPrimitive: keptPrims.join(' | ') };
    // 初期値が混ざる和なら、関数にならない項を必ず 1 つは持ち、それが入る項が残る (入らなければ上で宣言した和へ倒れている) —— 関数の項だけが残る形は来ない。
    // 残った項の和 (0.87 · MG-127) —— 全部の項が残れば、宣言した和と同じ読み (`boolean` は `true | false` と綴るが、読みは同じ)。
    return { narrowedMixed: mixedOf(declared.text, keptPrims) };
  }
  /**
   * 関数にならない型の和と宣言した const / let の欄 (0.91 · MG-131) —— 0.70 の字面の初期値 (`declaredPrimitiveOf`) に加え、名前の初期値でも絞る
   * (`const x: number | null = q;` (`q: number`) の x は `number` · 実測)。名前の初期値の読みは混ざる和 (0.86 · `narrowedByName`) と同じ 1 つで、
   * 初期値の型に宣言した和へ入らない項 (関数かもしれない名前を含む) が在れば、TypeScript は宣言を断り宣言した和で読む。名前が絞り込まれ得る・型が分からないなら分からない側。
   * 局所の let も同じに絞る (混ざる和の let と同じ規則 —— 入れ直した後は、その代入が絞り込み得る名前として読まない (`mayBeNarrowed`))。初期値の無い let と、
   * 直下の let (どの fn からも入れ直せる —— 0.70 の判断のまま) は分からない側。
   */
  function primitiveConstOf(type: TypeRef | null, init: Expr | null, scopes: readonly Map<string, Binding>[]): Pick<Binding, 'declaredPrimitive' | 'narrowsByInit' | 'narrowedPrimitive'> {
    // 初期値の無い let は 0.70 のまま (絞った型を持たない —— 分からない側)。
    if (init === null) return declaredPrimitiveOf(type, init, true);
    // 字面の初期値は const と同じに絞る (let も —— 0.70 は let を絞らなかった)。
    const base = declaredPrimitiveOf(type, init, false);
    if (base.narrowsByInit !== true) return base;
    const declared = base.declaredPrimitive!;
    const byName = narrowedByName({ text: declared, atoms: declared }, init, scopes);
    if (byName === undefined) return base;
    // 関数かもしれない初期値・宣言した和へ入らない項を持つ初期値は narrowedMixed の側へ出る —— この和は関数の項を持たないので、どちらも宣言した和で読む。
    return { ...base, narrowedPrimitive: byName.narrowedPrimitive ?? declared };
  }

  /**
   * 型を書かずに名前を写した const が運ぶ、写した元の関数の読み (0.84 · MG-124) —— `const q = f;` の q は TypeScript が f の型を付ける
   * (f が関数の型なら q も関数の型・f が混ざる和と宣言した引数なら q も同じ和)。`(d ? q : 1)()` / `(m || q)()` を f と同じに断るため。
   * 写した時点で条件・代入・型の述語が元の名前を絞り込み得るなら運ばない (`if (fn0) { const q = fn0; … }` の q は F —— 宣言した和で読むと誤って断る)。
   */
  function copiedFunctionRead(init: Expr, scopes: readonly Map<string, Binding>[]): Pick<Binding, 'declaredCallable' | 'declaredMixed' | 'mixedCopiedFrom'> {
    // Stryker disable next-line ConditionalExpression: 名前でない初期値は init.name が undefined になり、下の lookup が何も返さず {} になる (等価)。`kind` の判定は型の絞り込みのために要る
    if (init.kind !== 'ident' || mayBeNarrowed(init.name) || mayBeCallNarrowed(init.name)) return {};
    const b = lookup(scopes, init.name);
    const mixed = edgeMixed(init.name, b, scopes);
    if (typeof mixed === 'object') return { declaredMixed: mixed, mixedCopiedFrom: b!.mixedCopiedFrom ?? init.name };
    return b?.declaredCallable === true || mixed === 'callable' ? { declaredCallable: true } : {};
  }

  /** いまの位置で、TypeScript が型を絞り込んでいるかもしれない名前か (0.73 · MG-113) —— ここまでの文 (`narrowable`) か、いま中に居る式 (`narrowedInExpr`) の条件に現れた。 */
  function mayBeNarrowed(name: string): boolean {
    return narrowable.has(name) || narrowedInExpr.some((names) => names.has(name));
  }

  /** 型の綴りの項のうち、真になり得る項 (0.89 · MG-129) —— 必ず偽の項 (`null` / `undefined` / `void` / `false` / `0` / `""`) を落とし、`boolean` は `true` へ (false は必ず偽)。 */
  function truthyAtoms(text: string): string[] {
    return senseAtoms(text, true);
  }

  /**
   * 型の綴りの項のうち、真偽が `sense` になり得る項 (0.90 · MG-130 —— 0.89 の `truthyAtoms` を両方の向きにした)。逆の向きに決まる項を落とし、
   * `boolean` は `sense` の字面へ (`true` / `false`)。真偽が決まらない項 (`number` / `string` / `bigint`) は両方の向きで残る (TypeScript も 0 / "" へは絞らない)。
   */
  function senseAtoms(text: string, sense: boolean): string[] {
    return text.match(PRIMITIVE_TYPE_ATOMS)!.map((a) => (a === 'boolean' ? String(sense) : a)).filter((a) => primitiveAtomTruthiness(a) !== !sense);
  }

  /**
   * 条件 `test` が絞り込み得る名前 (0.73 · MG-113) —— 条件に現れる名前と、その名前が const なら初期値に現れる名前 (`aliasOf` は宣言の時にその先まで辿ってある)。
   * 呼ぶ相手の型の綴りが分かる呼び出し (`calleeSpelling`) は、その呼び出しが絞り得る所だけを数える (0.77 · MG-117 · `narrowingOf`) —— 型の述語・asserts が
   * 名指す引数に渡した名前そのものと、`asserts v` に渡した式の中の条件。述語でない関数に渡した式は数えない
   * (`if (h2(a) === 0) { (a || g)(); }` の a は number のまま —— TypeScript も断る · 実測)。分からない呼び出しは、呼ぶ相手と引数のどれも数える (0.73 のまま)。
   * `statement` は、文として呼んだ呼び出しそのもの (条件なら null) —— 名前を直に呼ぶ形の、その名前は絞られない (`g();` の後の g は関数のまま)。
   */
  function conditionNames(test: Expr, scopes: readonly Map<string, Binding>[], statement: Expr | null = null): Set<string> {
    const names = new Set<string>();
    const visit = (node: unknown): void => {
      if (typeof node !== 'object' || node === null) return;
      const e = node as Expr;
      if (e.kind === 'ident') names.add(e.name);
      if (e.kind === 'call') {
        const spelling = calleeSpelling(e.callee, scopes);
        if (spelling !== undefined) {
          const narrowing = narrowingOf(spelling, e === statement);
          // 名指す相手が引数に無い (`at` が -1)・その位置に何も渡していない呼び出しは、何も絞らない。
          const passed = narrowing === null ? undefined : e.args[narrowing.at];
          if (narrowing?.asCondition === true) visit(passed);
          else if (passed?.kind === 'ident') names.add(passed.name);
          return;
        }
        if (e === statement && e.callee.kind === 'ident') {
          e.args.forEach(visit);
          return;
        }
      }
      for (const v of Object.values(node)) visit(v);
    };
    visit(test);
    for (const name of [...names]) lookup(scopes, name)?.aliasOf?.forEach((viaConst) => names.add(viaConst));
    return names;
  }

  /** いまの位置で、型の述語・asserts の関数が**関数の型へ**絞り込んでいるかもしれない名前か (0.74 · MG-114) —— ここまでの文か、いま中に居る式の条件の、呼び出しの中に現れた。 */
  function mayBeCallNarrowed(name: string): boolean {
    return callNarrowable.has(name) || callNarrowedInExpr.some((names) => names.has(name));
  }

  /** いまの位置で、型の述語・asserts の関数が関数の型へ絞り込んでいるかもしれない連なりか (0.75 · MG-115) —— ここまでの文か、いま中に居る式の条件の、呼び出しの中に同じ綴りで現れた。 */
  function mayBeChainNarrowed(e: Expr): boolean {
    const text = memberChainText(e);
    return chainNarrowable.has(text) || chainNarrowedInExpr.some((chains) => chains.has(text));
  }

  /** 値として置く arrow の本体と引数の既定値を検める間は、連なりの絞り込みを持ち込まない (0.75 · MG-115) —— TypeScript は、後で呼ばれる関数の中では連なりの絞り込みを捨てる (実測)。 */
  function withoutChainNarrowing(run: () => void): void {
    const outer = chainNarrowable;
    const outerInExpr = chainNarrowedInExpr.splice(0);
    chainNarrowable = new Set<string | null>();
    run();
    chainNarrowable = outer;
    chainNarrowedInExpr.push(...outerInExpr);
  }

  /**
   * 呼ぶ相手 `callee` の、宣言した関数の型の綴り (0.76 · MG-116 · `Binding.fnSpelling`)。名前を直に呼ぶ形で、その名前がこの項目の中で
   * 呼ぶ相手としてしか現れないときだけ読む。メンバを呼ぶ形・型の綴りから分からない名前は undefined (分からない)。
   */
  function calleeSpelling(callee: Expr, scopes: readonly Map<string, Binding>[]): FnSpelling | undefined {
    // Stryker disable next-line ConditionalExpression: 型の絞り込みのためだけに在る —— 名前でない呼ぶ相手は、下の表引き (`lookup`) が何も返さないので、この行が無くても答えは同じ (分からない)。
    if (callee.kind !== 'ident') return undefined;
    if (valueUsed === null || valueUsed.has(callee.name)) return undefined;
    return lookup(scopes, callee.name)?.fnSpelling;
  }

  /**
   * 式 `test` の中の呼び出しが、**関数の型へ**絞り得る名前と連なり (0.74 · MG-114 / 0.75 · MG-115 / 0.76 · MG-116)。
   * 呼ぶ相手の型の綴りが分かる呼び出しは、型の述語・asserts が名指す引数に渡した式だけを数える (述語でない関数・`v is 0` は何も数えない ——
   * `if (h2(a) === 0) { a(); }` は TypeScript も断る · 実測)。分からない呼び出しは、呼ぶ相手と引数のどれも数える (0.74 のまま)。
   * 名前の側は、条件に現れる const の初期値の呼び出しの分 (`aliasOfCall`) も足す —— 連なりは const からは辿らない (TypeScript が絞らない · 実測)。
   * `statement` は、文として呼んだ呼び出しそのもの (条件なら null) —— その呼び出しが絞るのは asserts のときだけ (引数の中の呼び出しは、条件と同じに読む)。
   */
  function callNarrowed(test: Expr, scopes: readonly Map<string, Binding>[], statement: Expr | null = null): { readonly names: Set<string>; readonly chains: Set<string | null> } {
    const names = new Set<string>();
    const chains = new Set<string | null>();
    const visit = (node: unknown): void => {
      if (typeof node !== 'object' || node === null) return;
      const e = node as Expr;
      if (e.kind === 'call') {
        const spelling = calleeSpelling(e.callee, scopes);
        const at = spelling === undefined ? undefined : narrowedParam(spelling, e === statement);
        // 呼ぶ相手の側 (`o.isFn()` の o) は、型の綴りが分かる呼び出しでも数える —— 分かるのは関数の型を書いた名前だけで、その名前を呼ぶ形はもともと断らない。
        passedRefs(e.callee, names, chains);
        e.args.forEach((arg, i) => {
          if (at === undefined || at === i) passedRefs(arg, names, chains);
        });
      }
      for (const v of Object.values(node)) visit(v);
    };
    visit(test);
    const inTest = new Set<string>();
    exprNames(test, inTest);
    for (const name of inTest) lookup(scopes, name)?.aliasOfCall?.forEach((viaConst) => names.add(viaConst));
    return { names, chains };
  }

  /** 条件 `test` を通った後の文では、そこに現れた名前を型で読まない (0.73 · MG-113)。呼び出しが関数の型へ絞り得る名前・連なりは、直に呼ぶ形も断らない (0.74 / 0.75 · `callNarrowed`)。 */
  function narrowAfter(test: Expr, scopes: readonly Map<string, Binding>[]): void {
    for (const name of conditionNames(test, scopes)) narrowable.add(name);
    const called = callNarrowed(test, scopes);
    for (const name of called.names) callNarrowable.add(name);
    for (const chain of called.chains) chainNarrowable.add(chain);
  }

  /**
   * 文として呼んだ関数 `call` へ渡した式 (引数・メンバを呼ぶ形の受け手) の名前は、その後の文で型で読まない (0.73 · MG-113 —— `(v: number) => asserts v is 0` を
   * 呼んだ後の引数は `0`。メンバを呼ぶ形は受け手も: `asserts this is T`)。名前を直に呼ぶ形の、その名前は絞られない (`g();` の後の g は関数のまま)。
   * asserts の関数は関数の型へも絞れるので、関数の型へ絞り得る名前・連なり (`callNarrowed`) は直に呼ぶ形も断らない (0.74 / 0.75)。
   */
  function narrowAfterCall(call: Extract<Expr, { readonly kind: 'call' }>, scopes: readonly Map<string, Binding>[]): void {
    for (const name of conditionNames(call, scopes, call)) narrowable.add(name);
    const called = callNarrowed(call, scopes, call);
    for (const name of called.names) callNarrowable.add(name);
    for (const chain of called.chains) chainNarrowable.add(chain);
  }

  /** 条件 `test` に現れた名前を型で読まない間に `run` を走らせる (0.73 · MG-113) —— 条件の式の枝・`&&` / `||` / `??` の右辺。 */
  function whileNarrowed(test: Expr, scopes: readonly Map<string, Binding>[], run: () => void): void {
    const called = callNarrowed(test, scopes);
    narrowedInExpr.push(conditionNames(test, scopes));
    callNarrowedInExpr.push(called.names);
    chainNarrowedInExpr.push(called.chains);
    run();
    narrowedInExpr.pop();
    callNarrowedInExpr.pop();
    chainNarrowedInExpr.pop();
  }

  /**
   * 辺・枝に置いた名前を読む型の綴り (0.70 · MG-110) —— 和の型と宣言した名前は、TypeScript が初期値で絞る所では絞った型 (let は分からない)、
   * 直下の名前を fn の本体の中から読むときは宣言した型。ほかは宣言した型か、型を書かない const に付く型 (0.69)。
   */
  function edgePrimitive(name: string, b: Binding | undefined, scopes: readonly Map<string, Binding>[]): string | undefined {
    const fromFnBody = moduleScope.get(name) === b && scopes.some((s) => fnBodyScopes.has(s));
    const declared = b?.narrowsByInit === true && !fromFnBody ? b.narrowedPrimitive : b?.declaredPrimitive ?? b?.inferredPrimitive;
    const sense = branchSense(b);
    if (sense === undefined) return declared;
    if (sense === null) return undefined;
    // 偽の側 (0.90 · MG-130) の混ざる和 —— 関数の項は落ち、関数にならない項の和が残る (関数で絞った名前は never —— 分からない側へ倒す)。
    // 初期値の字面で関数にならない項へ絞った名前 (`declared` が在る) は、mixedRead が undefined を返す (narrowedMixed も関数の印も立たない) ので、declared のまま。
    const mixed = sense === false && b?.declaredMixed !== undefined ? mixedRead(name, b, scopes) : undefined;
    const read = typeof mixed === 'object' ? mixed.atoms : declared;
    // `if (x) { … }` の真の枝 (0.89 · MG-129)・偽の側 (0.90) —— その向きになり得る項だけが残る。どれも残らなければ (起こり得ない枝) 分からない側へ倒す。
    if (read === undefined) return undefined;
    const kept = senseAtoms(read, sense);
    return kept.length === 0 ? undefined : kept.join(' | ');
  }

  /**
   * 型を書いていない const の初期値から、TypeScript が付ける関数にならない型の綴り (0.69 · MG-109) —— 字面 (`literalTypeText`)・演算の結果 (0.71 · `operatorResultType`) か、
   * 型を関数にならない型と宣言した名前・字面を置いた const を写した形 (`const m = n;` —— TypeScript は n の型をそのまま付ける)。
   */
  function inferredConstType(init: Expr, scopes: readonly Map<string, Binding>[]): string | undefined {
    if (init.kind !== 'ident') return untypedInitType(init);
    // 絞り込まれ得る名前を写した const は、絞った後の型を持つ (0.73 · MG-113 —— `if (a === 0) { const m = a; … }` の m は `0`) ので、宣言した型を付けない。
    if (mayBeNarrowed(init.name)) return undefined;
    return edgePrimitive(init.name, lookup(scopes, init.name), scopes);
  }

  /** 型を書かない局所の let の、初期値から決まる型の綴り (0.72 · MG-112 · `untypedLetType`)。初期値の無い let (null) は分からない。 */
  function letInitType(init: Expr | null): string | undefined {
    return init === null ? undefined : untypedLetType(init);
  }

  /** 型を書かずに関数にならない値を置いた let か (0.72 · MG-112) —— 中身は TypeScript が付ける型の綴り。const の同じ欄は `valueField` が先に答えるので数えない。 */
  function letPrimitive(b: Binding | undefined): string | undefined {
    // Stryker disable next-line ConditionalExpression: const の同じ欄 (`inferredPrimitive`) は、直に呼ぶ形でも写す形でも `valueField` が必ず先に答える (字面・演算の結果・別名のどれも値の言い方を持つ) ので、条件を真に倒しても答えが変わらない (等価)。let だけを数えることは `=== true` の向きの変異が見る
    return b?.mutable === true ? b.inferredPrimitive : undefined;
  }

  /**
   * 混ざる和と宣言した let を、初期値で関数にならない項へ絞った名前を写した const の言い方 (0.88 · MG-128) —— `let x: R | F = m; const z = x;` の z は
   * TypeScript が写す時点の x の型 (`number`) を付け、`z()` を 2349 で断る (実測)。const の同じ形は `valueField` が先に答える (字面・宣言した型を写した名前)。
   * 写す時点で条件・代入が元の名前を絞り込み得るなら運ばない (`if (x) { const z = x; z(); }` の z は F —— TypeScript は通す)。直下の let を fn の本体から写すときは
   * 宣言した和で読むので `edgePrimitive` が答えず、運ばない。
   */
  function narrowedMixedCopy(name: string, b: Binding | undefined, scopes: readonly Map<string, Binding>[]): string | undefined {
    if (b?.declaredMixed === undefined || mayBeNarrowed(name)) return undefined;
    const narrowed = edgePrimitive(name, b, scopes);
    return narrowed === undefined ? undefined : `型を \`${b.declaredMixed.text}\` と宣言し、${narrowedBy(b)}で \`${narrowed}\` に絞った名前を写した`;
  }

  function constValueField(b: Binding | undefined): string | undefined {
    return b?.mutable === true ? undefined : b?.valueField;
  }

  /**
   * 初期値が運ぶ「呼べる値にならない」言い方 (0.56 · MG-096)。組み込みの値の欄を直に読む形 (`Math.PI` / `Math.max.length`)・
   * 字面 (`1` / `"a"` / `[1]` · 0.58 · MG-098)・関数にならない演算の結果 (`-1` / `a + b` · 0.59 · MG-099) と、それを置いた const の別名 (`const g = f;`)。初期値の無い `let` (null) は何も運ばない。
   */
  function copiedValueField(init: Expr | null, scopes: readonly Map<string, Binding>[]): string | undefined {
    if (init?.kind === 'ident') {
      // 型の述語・asserts の関数に渡した名前を写した const は、関数の型へ絞られた型を持ち得る (0.74 · MG-114 —— `if (isF(a)) { const m = a; m(); }` を TypeScript は通す)。
      const b = mayBeCallNarrowed(init.name) ? undefined : lookup(scopes, init.name);
      // 型を関数にならない型と宣言した名前 (`let` も —— 入れられるのは宣言した型の値だけ) を写した const (0.65 · MG-105)。
      const declared = constValueField(b) ?? (b?.declaredPrimitive === undefined ? undefined : `型を \`${b.declaredPrimitive}\` と宣言した名前を写した`);
      // 型を書かずに関数にならない値を置いた let を写した const (0.72 · MG-112) —— let を入れ直しても、型は初期値で決まったまま。
      const viaLet = letPrimitive(b);
      return declared ?? narrowedMixedCopy(init.name, b, scopes) ?? (viaLet === undefined ? undefined : `\`${viaLet}\` の値を置いた let を写した`);
    }
    if (init === null) return undefined;
    // 型の述語・asserts の関数に渡した連なりを写した const は、関数の型へ絞られた型を持ち得る (0.75 · MG-115 —— `if (isF(Math.PI)) { const f = Math.PI; f(); }` を TypeScript は通す)。
    return uncallableInitText(init, (head) => bindingOf(head, scopes) !== undefined || mayBeChainNarrowed(init), primitiveTypeIn(scopes));
  }

  /**
   * 名前を、いちばん内側でその名前を持つ (か、これから宣言する) ブロックで引く。そのブロックがまだ宣言の文に届いていなければ断りの文、
   * 届いているか、どのブロックも宣言しないなら undefined (0.45 · MG-085)。
   * 0.44 までは、宣言の文に届く前の名前は「無い物」として外側へ引きに行っていた —— 外側に同じ名前が在ると検査器はそちらを読み、
   * 生成物 (JavaScript) は内側の宣言を指す (`tsc` は 2448 で断る)。検査器と生成物が、同じ綴りで別の束縛を見ていた。
   */
  function earlyUse(scopes: readonly Map<string, Binding>[], name: string): string | undefined {
    const scope = [...scopes].reverse().find((s) => s.has(name) || declaresLater.get(s)?.has(name) === true);
    return scope === undefined || scope.has(name) ? undefined : declaresLater.get(scope)!.get(name);
  }

  /** 名前を同じブロックの宣言より前で使っていれば、断って true (0.45 · MG-085)。 */
  function refuseEarlyName(name: string, pos: { line: number; col: number }, scopes: readonly Map<string, Binding>[], ctx: Ctx): boolean {
    // ブロックの宣言 (0.45) が先に答える。モジュール直下の初期値の中 (局所の名前は無い) では、まだ作られていない直下の名前を見る (0.46 · MG-086)。
    // その場で呼ぶ arrow の中 (0.47 · MG-087) では局所の名前が在る —— 直下の名前を指す (局所の束縛が覆っていない) ときだけ、直下の断りで答える。
    const refusal = earlyUse(scopes, name) ?? (lookup(scopes, name) === moduleScope.get(name) ? ctx.notYetLoaded?.get(name) : undefined);
    if (refusal === undefined) return false;
    report('M6', pos, refusal);
    return true;
  }

  /** 式が名前そのもので、その名前を同じブロックの宣言より前で使っていれば、断って true (名前でない式は false)。 */
  function refuseEarlyUse(e: Expr, scopes: readonly Map<string, Binding>[], ctx: Ctx): boolean {
    switch (e.kind) {
      case 'ident':
        return refuseEarlyName(e.name, e.pos, scopes, ctx);
    }
    return false;
  }

  /** 式が運ぶ印 (無ければ null)。 */
  /** 分割代入の元の式の「名前空間として指している根」(名前だけ)。呼び出し・`new`・字面の結果は値なので根にならない。 */
  function destructureRoots(e: Expr): readonly (Expr & { readonly kind: 'ident' })[] {
    switch (e.kind) {
      case 'ident':
        return [e];
      case 'member':
      case 'field':
      case 'index':
        return destructureRoots(e.object);
      case 'unary':
        // Stryker disable next-line ArrayDeclaration: 偽の要素 (文字列) は `.name` を持たないので lookup が何にも当たらない (等価)
        return e.op === 'await' ? destructureRoots(e.operand) : [];
      case 'cond':
        return [...destructureRoots(e.then), ...destructureRoots(e.otherwise)];
      default:
        // Stryker disable next-line ArrayDeclaration: 同上 (等価)
        return [];
    }
  }

  function provenance(e: Expr, scopes: readonly Map<string, Binding>[]): string | null {
    // 式の種類ごとに 1 つの枝 (if を並べると、種類の判定を true にする変異体が他の種類で等価になり測れない)。
    switch (e.kind) {
      case 'mint':
        return e.vetted;
      case 'cond': {
        // 両方の枝が同じ印を持つときだけ印を運ぶ (片方でも素の値なら、その枝を通った値は関門を通っていない)。
        const a = provenance(e.then, scopes);
        return a === provenance(e.otherwise, scopes) ? a : null;
      }
      case 'ident':
        return lookup(scopes, e.name)?.vetted ?? null;
      case 'unary':
        // await だけが印を運ぶ (typeof / ! / - は別の値を作る)
        return e.op === 'await' ? provenance(e.operand, scopes) : null;
      case 'call':
        // 名前で呼んだ関数の外形だけが印を名乗れる。メンバの呼び出し (u.trim()) の呼ぶ側は名前を持たず、
        // その場合に名前を引いても undefined の鍵で何も当たらない (判定を true にする変異体は等価)。
        // Stryker disable next-line ConditionalExpression: 上の注記のとおり等価 (メンバの呼ぶ側を名前で引いても外形は無い)
        return e.callee.kind === 'ident' ? (signatureOf(e.callee.name)?.returnVetted ?? null) : null;
      default:
        return null;
    }
  }

  /** 式が印 `mark` を持つ値か、null / undefined の字面か (条件演算子は両方の枝がそうであること)。gate 関数の戻り値の検め (T-263)。 */
  function carriesOrEmpty(e: Expr, scopes: readonly Map<string, Binding>[], mark: string): boolean {
    if (e.kind === 'literal') return e.value === 'null' || e.value === 'undefined';
    // `mint 別の印(…)` / `mint 無い印(…)` は mint の枝が断る (同じ誤りを 2 度言わない)。
    if (e.kind === 'mint') return true;
    if (e.kind === 'cond') return carriesOrEmpty(e.then, scopes, mark) && carriesOrEmpty(e.otherwise, scopes, mark);
    return provenance(e, scopes) === mark;
  }

  /** ブロックの直下で宣言する名前 (const / let と分割代入の束縛) を、書いた順に並べる。入れ子のブロックの中は数えない。 */
  function blockDeclarations(stmts: readonly Stmt[]): { readonly name: string; readonly pos: { line: number; col: number } }[] {
    return stmts.flatMap((s) => (s.kind === 'let' ? [{ name: s.name, pos: s.pos }] : s.kind === 'destructure' ? s.fields.map((f) => ({ name: f.local, pos: s.pos })) : []));
  }

  /**
   * ブロックを検める。`own` はそのブロックの束縛の置き場で、関数・arrow の引数と catch の束縛を先に置いた Map を渡すと、
   * 本体の直下がそれと同じブロックになる (0.44 · MG-084 —— 引数・束ねた例外と同じ名前を本体の直下で宣言できない)。
   */
  function checkBlock(
    stmts: readonly Stmt[],
    scopes: Map<string, Binding>[],
    ctx: Ctx,
    own: Map<string, Binding> = new Map<string, Binding>(),
    later: ReadonlyMap<string, string> = new Map(blockDeclarations(stmts).map((d) => [d.name, usedBeforeDeclared(d.name)])),
  ): void {
    // このブロックが宣言する名前は、宣言の文に届くまで使えない (0.45 · MG-085)。switch の case は、ほかの case の宣言も合わせて渡す。
    declaresLater.set(own, later);
    const chain = [...scopes, own];
    const sensesAtEntry = branchSenses.length;
    for (const s of stmts) checkStmt(s, chain, own, ctx);
    // 片方の枝だけが抜ける `if` が残りのブロックへ積んだ絞り込み (0.90 · MG-130) は、ブロックの終わりで降ろす —— ブロックを抜けた後は今までどおり型で読まない。
    for (const e of branchSenses.splice(sensesAtEntry)) narrowable.add(e.name);
  }

  /** ブロックが必ず抜けるか (0.90 · MG-130) —— 末尾が return / throw か、両方の枝が抜ける if。break / continue と、ほかの文は数えない (抜けないと読めば、後は型で読まない —— 安全な側)。 */
  function blockExits(stmts: readonly Stmt[]): boolean {
    const last = stmts.filter((s) => s.kind !== 'comment').at(-1);
    if (last === undefined) return false;
    if (last.kind === 'return' || last.kind === 'throw') return true;
    return last.kind === 'if' && last.otherwise !== null && blockExits(last.then) && blockExits(last.otherwise);
  }

  function checkLoopBody(body: readonly Stmt[], bodyScopes: Map<string, Binding>[], ctx: Ctx): void {
    loopDepth++;
    checkBlock(body, bodyScopes, ctx);
    loopDepth--;
  }

  /**
   * 局所の別名 (`const m = T;`) が運ぶ共有の印 (0.34 · T-266 / T-267)。型を書いていない直下の const と、呼び出しの結果を置いた直下の const は、
   * 局所の名前に受けても同じ物なので、書き換えるメソッド・`.test` / `.exec` の受け手にできない。
   */
  function sharedAlias(init: Expr | null, scopes: readonly Map<string, Binding>[]): { readonly untypedShared?: boolean; readonly sharedRegex?: SharedRegexKind } {
    const b = init === null ? undefined : bindingOf(init, scopes);
    return { untypedShared: b?.untypedShared, sharedRegex: b?.sharedRegex };
  }

  function checkStmt(s: Stmt, scopes: Map<string, Binding>[], own: Map<string, Binding>, ctx: Ctx): void {
    switch (s.kind) {
      case 'let': {
        if (s.init !== null) checkExpr(s.init, scopes, ctx);
        checkSatisfies(s.satisfies);
        const declared = carriedMark(s.type, table.vetted);
        const carried = s.init === null ? null : provenance(s.init, scopes);
        if (declared !== null && s.init !== null && carried !== declared) {
          report('M4', s.pos, `${s.name} は印 ${declared} の型ですが、入れる値は印を持ちません`);
        }
        // Stryker disable next-line OptionalChaining: const (= !mutable) は必ず初期値を持つので、init が null になるのは let だけで、そのとき !mutable が先に偽になり `?.` は評価されない (等価)
        const owned = !s.mutable && (s.init?.kind === 'object' || s.init?.kind === 'array');
        bindLocal(own, s.name, { vetted: declared ?? carried, authority: 'local', mutable: s.mutable, numeric: s.type?.text === 'number' || (s.type === null && s.init !== null && isNumericKey(s.init, scopes)), owned, inert: s.init !== null && carriesInert(s.init, scopes), depth: loopDepth, readonlyTable: namesReadonlyTable(s.type), valueField: copiedValueField(s.init, scopes), // const (= !mutable) は必ず初期値を持つ (構文解析器が断る) ので `s.init!` は null にならない。
        ...primitiveConstOf(declaredType(s.type), s.init, scopes), aliasOf: s.mutable ? undefined : conditionNames(s.init!, scopes), aliasOfCall: s.mutable ? undefined : callNarrowed(s.init!, scopes).names, inferredPrimitive: s.type !== null ? undefined : s.mutable ? letInitType(s.init) : inferredConstType(s.init!, scopes), declaredCallable: declaredFunctionType(s.type) || (s.type === null && s.init?.kind === 'arrow'), fnSpelling: declaredFnSpelling(s.type), ...sharedAlias(s.init, scopes), ...(s.type === null ? (s.mutable ? {} : copiedFunctionRead(s.init!, scopes)) : mixedConstOf(s.type, s.init, scopes)) }, s.pos);
        return;
      }
      case 'destructure': {
        checkExpr(s.init, scopes, ctx);
        if (carriesInert(s.init, scopes)) {
          report('M6', s.init.pos, '計算した鍵の添字の結果は分割代入の相手にできません —— 欄を読むのは、メンバや次の添字を読むのと同じです');
        }
        if (provenance(s.init, scopes) !== null) {
          report('M4', s.pos, '印を持つ値は分割代入できません (印は値そのものに付く —— 取り出した欄は印を運びません)');
        }
        // 元の式が組み込み・外の名前のメンバを**直に**指す形 (`const { assign } = Object` など) は、表 (BUILTIN_MEMBERS・危ない口の呼び方) を迂回するので断る。
        // 呼び出し・`new` の結果は値であって名前空間ではないので通す (`const { a } = JSON.parse(x)`)。
        for (const root of destructureRoots(s.init)) {
          const b = lookup(scopes, root.name);
          // 解決できない名前のうち組み込み (BUILTIN_MEMBERS の鍵はすべて PURE_GLOBALS の中) も同じ —— 宣言していない名前は checkExpr が別に断る。
          if ((b === undefined && PURE_GLOBALS.has(root.name)) || (b !== undefined && b.authority !== 'local')) {
            report('M6', root.pos, `外の名前 ${root.name} のメンバは分割代入で取り出せません (組み込み・危ない口の表を迂回します —— \`${root.name}.メンバ\` と書いて呼びます)`);
          }
        }
        // 書き換えるメソッドを分割代入で取り出す形 (`const { push } = tmp;`) も、値として持ち出す形 (0.34 · T-265)。
        for (const f of s.fields) {
          if (BORROWING_MEMBERS.has(f.key)) report('M6', s.pos, `\`${f.key}\` は分割代入で取り出せません —— \`.${f.key}\` は Mamori に在りません (${BORROWING_MEMBERS.get(f.key)!})`);
          if (CALL_ONLY_METHODS.has(f.key)) report('M6', s.pos, `\`${f.key}\` は分割代入で取り出せません —— 受け手を書き換えるメソッドは呼ぶ形 (\`x.${f.key}(…)\`) でしか書けません (取り出すと、受け手を呼ぶ側が選べます)`);
        }
        for (const f of s.fields) bindLocal(own, f.local, { vetted: null, authority: 'local', inert: false }, s.pos);
        return;
      }
      case 'assign': {
        checkExpr(s.value, scopes, ctx);
        // 同じブロックがこの後で宣言する名前への代入 (0.45 · MG-085) —— 外側の同じ名前の束縛で「代入できるか」を答えない。
        if (refuseEarlyName(s.target, s.pos, scopes, ctx)) return;
        const target = lookup(scopes, s.target);
        if (target === undefined) {
          report('M6', s.pos, `宣言していない名前 ${s.target} へ代入しています`);
          return;
        }
        // 和の型の名前は、代入した値で絞られる (0.73 · MG-113 —— `T = true; (T && g)()` の T は `true`) ので、この後は型で読まない。
        // 和でない型 (`number` ほか) は、入れ直しても宣言した型のまま (0.72 で実測)。型を書かない let (0.72) の和は `typeof` の結果だけで、
        // どの項も必ず真の文字列なので、絞っても読み方が変わらない —— 数えない。
        // 混ざる和と宣言した let も、代入した値で絞られる (0.85 · MG-125 —— `let x: F | null = null; x = g; x()` を TypeScript は通す) ので、この後は初期値で絞った型でも宣言した和でも読まない。
        if ((target.declaredPrimitive !== undefined && isUnionTypeText(target.declaredPrimitive)) || target.declaredMixed !== undefined) narrowable.add(s.target);
        if (target.authority !== 'local') report('M6', s.pos, `外の名前 ${s.target} へは代入できません`);
        else if (target.mutable !== true) report('M6', s.pos, `${s.target} は let ではないので代入できません (const・引数・回す変数・関数の名前は書き換えない)`);
        else if (target.moduleLet === true) {
          // モジュールの let は関数の呼び出しをまたぐので、inert の値を入れた先を別の関数が読む道を、入れる段で断つ (T-259 のモジュール版)。
          if (carriesInert(s.value, scopes)) {
            report('M6', s.pos, `モジュール直下の ${s.target} へ、計算した鍵の添字の結果を代入できません —— 別の関数が読むときには、その値が計算した鍵から来たことを検めに行けません`);
          }
        } else {
          // 宣言した場所がいまのループより浅い = ループの外の名前 (let は必ず depth を持つ)。
          if (target.inert !== true && target.depth! < loopDepth && carriesInert(s.value, scopes)) {
            report('M6', s.pos, `ループの外で宣言した ${s.target} へ、計算した鍵の添字の結果を代入できません —— 本体は先頭から 1 度しか検めないので、次の周の先頭の使い方 (呼び出し・メンバ・戻り値) が、この値を受けても検めた後になります (ループの中で宣言した名前に入れます)`);
          }
          rebind(scopes, s.target, target.inert === true || carriesInert(s.value, scopes));
        }
        if (target.vetted !== null && provenance(s.value, scopes) !== target.vetted) {
          report('M5', s.pos, `印 ${target.vetted} を持つ ${s.target} を、印の無い値で上書きしています (印の洗浄)`);
        }
        return;
      }
      case 'index-assign': {
        if (carriesInert(s.object, scopes)) {
          report('M6', s.object.pos, '計算した鍵の添字の結果へは代入できません —— 代入の相手は、この場で書いた配列の添字だけです');
        }
        refuseSharedReceiver(s.object, scopes, '添字への代入');
        checkExpr(s.object, scopes, ctx);
        checkExpr(s.key, scopes, ctx);
        refuseInert(s.value, scopes, '配列の添字への代入');
        checkExpr(s.value, scopes, ctx);
        if (s.key.kind !== 'string' && !isNumericKey(s.key, scopes)) {
          report('M6', s.key.pos, '添字への代入の鍵は、数リテラル・数と分かる式・識別子にならない文字列だけです —— 計算した文字列の鍵 (`out[k] = v`) は `out["__proto__"]` で原型を差し替えられる');
        }
        return;
      }
      case 'member-assign': {
        const early = earlyUse(scopes, s.object);
        const target = lookup(scopes, s.object);
        if (early !== undefined) {
          // 同じブロックがこの後で宣言する名前の欄への代入 (0.45 · MG-085)。
          report('M6', s.pos, early);
        } else if (target === undefined) {
          report('M6', s.pos, `宣言していない名前 ${s.object} の欄へ代入しています`);
        } else if (target.owned !== true) {
          report('M6', s.pos, `${s.object} の欄へは代入できません —— 書けるのは、この関数の中で \`const ${s.object} = { … }\` と作った物の欄だけです (引数・外の名前・let・組み込みを書き換えると、他のモジュールの判定まで変わる)`);
        }
        // owned な物は印を持たない (`const u: 印の型 = { … }` は入れる値が印を持たないので M4 が先に断る) —— 印の物の欄を別に検める枝は要らない。
        refuseInert(s.value, scopes, '欄への代入');
        checkExpr(s.value, scopes, ctx);
        return;
      }
      case 'return':
        if (s.value !== null) {
          refuseInert(s.value, scopes, '戻り値');
          checkExpr(s.value, scopes, ctx);
          // gate 関数の戻り値は、その印を持つ値か null / undefined だけ (0.32 · T-263)。0.31 までは戻り値の式を検めておらず、
          // `return JSON.parse(s);` (any は `tsc` が印の型へ通す) で、mint を通らない値が印を名乗って関門から出た。
          if (ctx.role === 'gate' && ctx.returnVetted !== null && !carriesOrEmpty(s.value, scopes, ctx.returnVetted)) {
            report('M1', s.value.pos, `gate 関数の戻り値は \`mint ${ctx.returnVetted}(…)\`・印 ${ctx.returnVetted} を持つ値・null / undefined だけです —— それ以外の値 (\`JSON.parse\` の結果ほか) を返すと、mint を通らずに印の型の値が関門から出ます`);
          }
        }
        return;
      case 'if': {
        checkExpr(s.test, scopes, ctx);
        // 条件に現れた名前は、枝の中でも、枝が抜けた後でも絞り込まれ得る (0.73 · MG-113 · `narrowAfter` と同じ —— 条件を置いた const の初期値の名前と、
        // 呼び出しに渡した名前も)。ただし条件が名前ただ 1 つなら (0.89 · MG-129)、その名前は真の枝の中で真になる項へ絞って読む (`branchSenses`)。
        // 偽の枝では偽になる項へ絞って読み (0.90 · MG-130)、片方の枝だけが抜けるなら、残りのブロックでは他方の枝の向きで読む。両方とも抜けない・抜ける if の後は型で読まない。
        const names = conditionNames(s.test, scopes);
        const negated = negatedName(s.test);
        const tested = negated.name;
        for (const name of names) if (name !== tested) narrowable.add(name);
        const called = callNarrowed(s.test, scopes);
        for (const name of called.names) callNarrowable.add(name);
        for (const chain of called.chains) chainNarrowable.add(chain);
        // Stryker disable next-line ConditionalExpression,BlockStatement: 名前でない条件 (tested が null) を下へ落としても、lookup が何にも当たらず b が undefined の物を積むだけで、束縛の無い名前は読む側がどれも undefined を返す (等価)。判定は型の絞り込みのために要る
        if (tested === null) {
          checkBlock(s.then, scopes, ctx);
          if (s.otherwise !== null) checkBlock(s.otherwise, scopes, ctx);
          return;
        }
        const b = lookup(scopes, tested);
        // `!` を奇数個重ねた条件 (0.92 · MG-132) は、真の枝で名前が偽になる側へ絞る。
        const flip = negated.bangs % 2 === 1;
        const cond = `${'!'.repeat(negated.bangs)}${tested}`;
        branchSenses.push({ b, name: tested, sense: !flip, cond, side: true });
        checkBlock(s.then, scopes, ctx);
        branchSenses.pop();
        if (s.otherwise !== null) {
          branchSenses.push({ b, name: tested, sense: flip, cond, side: false });
          checkBlock(s.otherwise, scopes, ctx);
          branchSenses.pop();
        }
        const thenExits = blockExits(s.then);
        const otherwiseExits = s.otherwise !== null && blockExits(s.otherwise);
        // 両方とも抜けない if の後は、TypeScript が両方の枝の型の和 (= 枝の前の型) で読むので、今までどおり宣言した型で読む。両方とも抜ける if の後は届かない
        // (TypeScript は never と読む) ので読まない。
        if (thenExits !== otherwiseExits) branchSenses.push({ b, name: tested, sense: !thenExits !== flip, cond, side: !thenExits });
        else if (thenExits) narrowable.add(tested);
        return;
      }
      case 'try': {
        checkBlock(s.body, scopes, ctx);
        if (s.handler !== null) {
          // 束ねた例外 (`catch (e)` · 0.12) は印を運ばない局所の値 (生成物では `unknown`)。handler の中だけで見える。
          // handler の直下は束ねた例外と同じブロック (0.44 · MG-084) —— `catch (e) { const e = 1; }` は書けない。
          const caught = new Map<string, Binding>();
          // Stryker disable next-line ConditionalExpression: param が null のときの true 枝は null 鍵の束縛を足すだけで、名前の引きには当たらない (等価)
          if (s.param !== null) bindLocal(caught, s.param, { vetted: null, authority: 'local' }, s.pos);
          checkBlock(s.handler, scopes, ctx, caught);
        }
        // `finally` (0.20): try / catch のどこで抜けても走る。inert は一度立てたら下ろさない (rebind は粘る) ので、
        // try の途中で例外が飛んで代入に届かなかった姿も、届いた姿も、どちらも `finally` の使い方の検めに入る。
        if (s.finalizer !== null) checkBlock(s.finalizer, scopes, ctx);
        return;
      }
      case 'expr':
        checkExpr(s.expr, scopes, ctx);
        // 文として呼んだ関数は、渡した名前を絞り込み得る (0.73 · MG-113 · `narrowAfterCall`)。
        // 呼び出しでない式の文 (`a === 0 || fail();`) は、後ろの文を絞らない (実測)。
        if (s.expr.kind === 'call') narrowAfterCall(s.expr, scopes);
        return;
      case 'throw':
        checkExpr(s.value, scopes, ctx);
        return;
      case 'for': {
        refuseInert(s.iterable, scopes, 'for の回す相手');
        tableReads.add(s.iterable);
        checkExpr(s.iterable, scopes, ctx);
        // 回す変数は印を運ばない (印の配列から取り出しても素の値 —— 失敗は閉じる向き)。
        const loopVar = new Map<string, Binding>();
        bindLocal(loopVar, s.name, { vetted: null, authority: 'local' }, s.pos);
        checkLoopBody(s.body, [...scopes, loopVar], ctx);
        return;
      }
      case 'while':
        checkExpr(s.test, scopes, ctx);
        narrowAfter(s.test, scopes);
        checkLoopBody(s.body, scopes, ctx);
        return;
      case 'switch': {
        checkExpr(s.test, scopes, ctx);
        narrowAfter(s.test, scopes);
        // 生成物では case の値と全部の case の本体が 1 つのブロックを共有する。どれかの case の本体が宣言する名前は、case の値からも
        // 別の case からも、外側の同じ名前ではなくその宣言を指す (0.45 · MG-085)。自分の case の宣言は、宣言の文の後なら使える。
        const across = new Map(s.cases.flatMap((c) => blockDeclarations(c.body)).map((d) => [d.name, usedAcrossCases(d.name)]));
        const tests = new Map<string, Binding>();
        declaresLater.set(tests, across);
        for (const c of s.cases) {
          for (const t of c.tests) {
            if (t === null) continue;
            checkExpr(t, [...scopes, tests], ctx);
            // `switch (true) { case a === 0: … }` は case の値が条件になる (0.73 · MG-113)。
            narrowAfter(t, scopes);
          }
          const own = blockDeclarations(c.body).map((d) => [d.name, usedBeforeDeclared(d.name)] as const);
          checkBlock(c.body, scopes, ctx, new Map<string, Binding>(), new Map([...across, ...own]));
        }
        // 生成物では case の本体は 1 つのブロックを共有する (`switch (x) { case 1: … case 2: … }`) ので、別の case で同じ名前を宣言できない
        // (0.44 · MG-084)。同じ case の中の重なりは bindLocal が断るので、ここで数えるのは「前の case が宣言した名前」だけ。
        const earlier = new Set<string>();
        for (const c of s.cases) {
          const here = blockDeclarations(c.body);
          for (const d of here) if (earlier.has(d.name)) report('M6', d.pos, redeclaredInSwitch(d.name));
          for (const d of here) earlier.add(d.name);
        }
        return;
      }
      // 'comment' / 'jump' は何も検めない (注記の文は名前ではない) —— 枝を書かずに switch を抜ける。
    }
  }

  /**
   * 鍵が字面 (数リテラル・文字列リテラル) か。計算した鍵の結果は inert で、字面の結果はそうではない (0.12 · T-255)。
   */
  function literalKey(key: Expr): boolean {
    return key.kind === 'number' || key.kind === 'string';
  }

  /**
   * 計算した鍵の添字から来た値か (0.12 · T-255)。束縛に写した印も、条件の片方と `await` も、そのまま運ぶ。
   * 字面の鍵 (`xs[0]`・`o["content-type"]`) は運ばない —— 禁じた名前は字面の時点で別の表が断っている。
   */
  function carriesInert(e: Expr, scopes: readonly Map<string, Binding>[]): boolean {
    if (e.kind === 'index') return !literalKey(e.key);
    if (e.kind === 'ident') return lookup(scopes, e.name)?.inert === true;
    if (e.kind === 'cond') return carriesInert(e.then, scopes) || carriesInert(e.otherwise, scopes);
    // 論理演算子は片方の値をそのまま返す (`xs[n] ?? d` は xs[n] かもしれない) —— 条件の片方と同じ運び方 (0.17 · T-257)。
    if (e.kind === 'binary') return LOGICAL_OPS.has(e.op) && (carriesInert(e.left, scopes) || carriesInert(e.right, scopes));
    // Stryker disable next-line ConditionalExpression: 単項でない式は op を持たず await に当たらない。種類の判定を外しても、続く比較は false のまま (等価)
    if (e.kind === 'unary') {
      return e.op === 'await' && carriesInert(e.operand, scopes);
    }
    return false;
  }

  /**
   * 計算した鍵の添字の結果を、入れ物・戻り値・引数へ入れる形を断る (0.17 · T-257)。0.12 は呼び出し・`new`・メンバ・次の添字・代入の相手を
   * 断ったが、`{ g: xs[k] }` `[xs[k]]` `return xs[k]` `id(xs[k])` `() => xs[k]` で値を入れ物・戻り値・引数に包んで運ぶと、
   * 取り出した側では inert の印が消え、`o.g(…)` と呼べた (実測: 5 形すべて通った)。inert の値が居てよいのは、局所の束縛と、
   * 比較・算術・条件の中だけにする。
   */
  function refuseInert(e: Expr, scopes: readonly Map<string, Binding>[], where: string): void {
    if (carriesInert(e, scopes)) {
      report('M6', e.pos, `計算した鍵の添字の結果は${where}に入れられません —— 入れ物・戻り値・引数に包むと取り出した側で印が消え、\`x[k]\` の結果を呼べてしまう (局所の束縛・比較・算術・条件の中でだけ使えます)`);
    }
  }

  /** 結果が数・文字列・真偽の値だけの組み込みの呼び出しか (名前をこのモジュールで隠していないとき)。inert の値を引数に渡してよい。 */
  function scalarResultCall(callee: Expr, scopes: readonly Map<string, Binding>[]): boolean {
    // Stryker disable next-line ConditionalExpression: 型の絞り込みのためだけに在る —— ident / member 以外の呼び出しは identName が null を返し、次の門が同じ false を返す (等価)
    if (callee.kind !== 'ident' && callee.kind !== 'member') return false;
    const root = identName(callee.kind === 'member' ? callee.object : callee);
    // Stryker disable next-line ConditionalExpression,LogicalOperator,BooleanLiteral: 呼ぶ側の根が名前でない呼び出し (`a.b.c(…)` `f().m(…)`) は、この門を外しても次の行の引きが undefined で false のまま下の分岐も false を返す (等価)
    if (root === null) return false;
    if (lookup(scopes, root) !== undefined) return false;
    return callee.kind === 'ident' ? SCALAR_GLOBAL_FNS.has(root) : SCALAR_BUILTIN_OBJECTS.has(root) || SCALAR_BUILTIN_MEMBER_CALLS.has(`${root}.${callee.prop}`);
  }

  /** いちばん内側の束縛を書き換える (内側の `let f` が外側の `f` を隠している)。 */
  function rebind(scopes: Map<string, Binding>[], name: string, inert: boolean): void {
    for (const m of [...scopes].reverse()) {
      const b = m.get(name);
      if (b !== undefined) {
        m.set(name, { ...b, inert });
        return;
      }
    }
  }

  /**
   * 添字の鍵に使ってよい「静的に数と分かる式」か (0.8 · MG-007)。数リテラル・数と宣言した名前・`-` `*` `/` `%` (どちらの側も数に寄る)・
   * `+` (両側が数のとき) ・`.length`・`Math.m(…)`・`Number(…)`・両方の枝が数の条件演算子。文字列の鍵で引く表は `Map` を使う。
   * ここで通した式も、生成物では `+(…)` で数に寄せる (型の宣言は実行時には守られない)。
   */
  function isNumericKey(e: Expr, scopes: readonly Map<string, Binding>[]): boolean {
    // switch を使わず if を並べる: `case` のラベルを消す変異体は隣の本体へ落ちて同じ答えになる (等価) ので測れない。
    if (e.kind === 'number') return true;
    if (e.kind === 'ident') return lookup(scopes, e.name)?.numeric === true;
    if (e.kind === 'unary') return e.op === '-' || e.op === '~';
    if (e.kind === 'binary') {
      return e.op === '-' || e.op === '*' || e.op === '/' || e.op === '%' || BITWISE_OPS.has(e.op) || (e.op === '+' && isNumericKey(e.left, scopes) && isNumericKey(e.right, scopes));
    }
    if (e.kind === 'member') return e.prop === 'length';
    if (e.kind === 'call') {
      return e.callee.kind === 'member' ? identName(e.callee.object) === 'Math' && lookup(scopes, 'Math') === undefined : identName(e.callee) === 'Number' && lookup(scopes, 'Number') === undefined;
    }
    if (e.kind === 'cond') return isNumericKey(e.then, scopes) && isNumericKey(e.otherwise, scopes);
    return false;
  }

  /** この名前は、このモジュールの名前に隠されていない組み込みで、構築する形 (`new X(…)` / `X(…)`) で使ってよい物か。 */
  function isConstructibleBuiltin(callee: Expr, scopes: readonly Map<string, Binding>[]): boolean {
    const n = identName(callee);
    return (CONSTRUCTIBLE.has(n) || PLAIN_BUILTINS.has(n)) && bindingOf(callee, scopes) === undefined;
  }

  /**
   * 呼ぶ側の式を検める。名前を直に呼ぶ形 (`f(…)`) と、危ない口のメンバを呼ぶ形 (`shell.m(…)`) だけは値の検めを通さない
   * —— 印を受ける関数と危ない口は「呼ぶこと」しか許さないので、ここで呼ぶ形を見分ける (0.3 · パス 564 · T-225)。
   */
  /**
   * 書き換える相手が「この関数の中で作った入れ物」か (0.18 · T-258)。添字への代入 (`a[0] = v`) と、配列を書き換えるメソッド
   * (`a.push(v)`) の受け手に掛ける。引数・モジュール直下の const (許可リスト)・import した物・`let` を書き換えると、
   * ほかの関数 (と、その配列を読む関門) の判定が変わる。宣言していない名前は checkExpr が別に断る。
   */
  function refuseSharedReceiver(target: Expr, scopes: readonly Map<string, Binding>[], what: string): void {
    const b = bindingOf(target, scopes);
    if (target.kind === 'ident' && b === undefined) return;
    if (b?.owned === true) return;
    report('M6', target.pos, `${what}の相手にできるのは、この関数の中で \`const a = [ … ]\` と作った配列だけです —— 引数・モジュール直下の const・import した物を書き換えると、その配列を読む別の関数 (許可リストの関門) の判定が変わります`);
  }

  function checkCallee(callee: Expr, args: readonly Expr[], scopes: readonly Map<string, Binding>[], ctx: Ctx): void {
    // 呼ぶ側の頭の名前を、同じブロックの宣言より前で使う形 (0.45 · MG-085)。この後の検めは外側の同じ名前の束縛で答えるので、先に断って抜ける。
    if (refuseEarlyUse(callee.kind === 'member' ? callee.object : callee, scopes, ctx)) return;
    if (carriesInert(callee, scopes)) {
      report('M6', callee.pos, '計算した鍵の添字の結果は呼び出せません —— `const f = x[k]; f(…)` で、鍵が選んだ関数を関門の外から呼べてしまう');
      checkExpr(callee, scopes, ctx);
      return;
    }
    // 危ない口の名前そのもの (`shell` / `writeFile`) —— 断りの場所もその名前を指す。
    const head = callee.kind === 'member' ? callee.object : callee;
    const name = identName(head);
    const b = bindingOf(head, scopes);
    if (b?.authority === 'sink') {
      if (ctx.role !== 'sink') {
        report('M2', head.pos, `危ない口 ${name} (extern sink) は sink 関数の中でだけ使えます`);
      } else if (ctx.destVetted !== null && (args[0] === undefined || provenance(args[0], scopes) !== ctx.destVetted)) {
        report('M2', head.pos, `危ない口 ${name} へ渡す第 1 引数は、行き先 (印 ${ctx.destVetted} を持つ値) だけです —— 行き先以外の値を流すと、sink 関数の印の型が意味を失う`);
      }
      return;
    }
    // Stryker disable next-line ConditionalExpression: 型の絞り込みのためだけに在る —— member でない呼び出しは prop を持たず、次の行の MUTATING_METHODS.has(undefined) が false を返す (等価)
    const viaMember = callee.kind === 'member' ? callee : null;
    if (viaMember !== null && MUTATING_METHODS.has(viaMember.prop)) refuseSharedReceiver(viaMember.object, scopes, `\`.${viaMember.prop}(…)\``);
    // 文字列のメソッドの引数は、共有の g の正規表現を置いてよい場所 (0.34 · T-266)。式そのものを登録する (引くのは名前の枝だけ)。
    // 引数を検めるのはこの関数から戻った後なので、ここで登録すれば間に合う。
    if (viaMember !== null && REGEX_ARG_METHODS.has(viaMember.prop)) for (const a of args) regexUses.add(a);
    // 型を書いていない直下の const を、入れ物・日付を書き換えるメソッドの受け手にする形 (0.34 · T-267)。
    // 受け手は名前そのものでも、その欄・添字の先 (`BASE.searchParams.set(…)`) でも同じ。局所の別名 (`const m = T;`) も辿る。
    if (viaMember !== null && isSharedWriteMethod(viaMember.prop)) {
      const root = destructureRoots(viaMember.object).find((r) => lookup(scopes, r.name)?.untypedShared === true);
      if (root !== undefined) {
        report('M6', viaMember.pos, `型を書いていないモジュール直下の const ${root.name} は \`.${viaMember.prop}(…)\` の受け手にできません —— どの関数からも書き換えられ、それを読む別の関数 (関門・上限) の判定が変わります。書き換える状態は \`const 名前: Map<…> = …\` のように型で名乗り、読むだけの表は \`ReadonlyMap<…>\` / \`ReadonlySet<…>\` と書きます`);
      }
    }
    // 状態を持つかもしれない共有の正規表現を `.test` / `.exec` の受け手にする形 (0.34 · T-266): 呼び出しの結果を置いた直下の const と、入れ直せる直下の let。
    if (viaMember !== null && (viaMember.prop === 'test' || viaMember.prop === 'exec')) {
      const rb = bindingOf(viaMember.object, scopes);
      if (rb?.sharedRegex === 'opaque' || rb?.moduleLet === true) {
        report('M6', viaMember.pos, `${identName(viaMember.object)} は \`.${viaMember.prop}(…)\` の受け手にできません —— ${rb.moduleLet === true ? 'モジュール直下の let は入れ直せる' : '呼び出しの結果を置いたモジュール直下の const は中身が見えない'}ので、g / y の付いた正規表現 (\`lastIndex\` を持ち、同じ入力への答えが呼ぶたびに変わる) かどうかを検められません。判定に使う正規表現は \`const 名前 = /…/;\` と字面で書くか、使う関数の中で作ります`);
      }
    }
    if (b?.authority === 'class') {
      report('M6', head.pos, `クラス ${name} は \`new ${name}(…)\` と \`x instanceof ${name}\` の相手にだけ使えます —— 呼ぶ (\`${name}(…)\`)・メンバを呼ぶ (\`${name}.m(…)\`) 形は書けません (クラスを呼ぶと実行時に投げ、メンバは継いだ \`Error\` の静的なメンバへ届く)`);
      return;
    }
    if (callee.kind === 'ident') {
      // 型だけの名前を直に呼ぶ形 (`Host()`) —— 名前の枝を通らないので、ここで断る (0.53 · MG-093)。
      if (refuseTypeOnly(callee.name, callee.pos, b)) return;
      // 関数の結果を置いた直下の const を直に呼ぶ形 (`ADD(x)`) —— 名前の枝を通らないので、ここで断る (0.37 · T-274)。
      if (b?.loadResult === true) refuseLoadResult(callee.name, callee.pos);
      // 組み込みの値の欄を写した const (`const f = Math.PI; f()` · 0.56 · MG-096)・字面を置いた const (`const f = 1; f()` · 0.58 · MG-098)・関数にならない演算の結果を置いた const (`const f = -1; f()` · 0.59 · MG-099) を呼ぶ形 —— 実行時に必ず投げる。
      // 型の述語・asserts の関数に渡した名前は、関数の型へ絞られ得る (0.74 · MG-114 —— `if (isF(a)) { a(); }` の a は `number & (() => number)` で、TypeScript は通す)
      // ので、宣言からは「関数でない」と言えない —— 下の 3 つの断りは、宣言を知らない名前として読む。
      const known = mayBeCallNarrowed(callee.name) ? undefined : b;
      const copied = constValueField(known);
      const knownMixed = edgeMixed(callee.name, known, scopes);
      if (copied !== undefined) {
        report('M6', callee.pos, `${callee.name} は呼べません —— ${copied} const で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`);
      } else if (known?.declaredPrimitive !== undefined) {
        // 型を関数にならない型と宣言した名前を呼ぶ形 (`fn t(n: number)` の中の `n()` · 0.65 · MG-105) —— 型の上で必ず誤り。
        report('M6', callee.pos, `${callee.name} は呼べません —— 型を \`${known.declaredPrimitive}\` と宣言した名前で、関数ではありません (TypeScript も断ります)`);
      } else if (known?.declaredMixed !== undefined && !mayBeNarrowed(callee.name) && edgePrimitive(callee.name, known, scopes) !== undefined) {
        // 混ざる和と宣言した let を、初期値の字面で関数にならない項へ絞った名前を直に呼ぶ形 (`let x: F | null = null; x()` · 0.85 · MG-125) —— TypeScript は 2721 / 2349 で断る。
        // const の同じ形は、字面を置いた const として先に断る (0.58 · `valueField`)。
        report('M6', callee.pos, `${callee.name} は呼べません —— 型を \`${known.declaredMixed.text}\` と宣言し、${narrowedBy(known)}で \`${edgePrimitive(callee.name, known, scopes)!}\` に絞った名前で、関数ではありません (TypeScript も断ります)`);
      } else if (typeof knownMixed === 'object') {
        // 関数の型と関数にならない型が混ざる和と宣言した引数を直に呼ぶ形 (`rf()` (`rf: number | F`) / `fn0()` (`fn0: F | null`) / `opt()` (`opt?: F`) · 0.82 · MG-122)
        // —— 型の上で必ず誤り (TypeScript は 2349 / 2721 / 2722 で断る)。条件・代入が絞り込み得る名前は読まない (`if (fn0) { fn0(); }` を TypeScript は通す)。
        const what = known!.mixedCopiedFrom === undefined ? `型を \`${knownMixed.text}\` と宣言した名前` : `型が \`${knownMixed.text}\` の ${known!.mixedCopiedFrom} を写した const `;
        report('M6', callee.pos, `${callee.name} は呼べません —— ${what}で、関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`);
      } else if (letPrimitive(known) !== undefined) {
        // 型を書かずに関数にならない値を置いた let を呼ぶ形 (`let n = 1; n()` · 0.72 · MG-112) —— 入れ直せるのは同じ型の値だけなので、型の上で必ず誤り。
        report('M6', callee.pos, `${callee.name} は呼べません —— \`${letPrimitive(known)}\` の値を置いた let で、関数ではありません (TypeScript も断ります)`);
      }
      // 呼べない組み込みを呼ぶ形 (0.51 · MG-091) —— 名前空間 (`Math()`) と、構築するだけの物 (`Map()`)。どちらも実行時に必ず投げる。
      // この module の名前で隠した同じ綴り (b が在る) は組み込みではないので、数えない。
      if (b === undefined && NAMESPACE_BUILTINS.has(callee.name)) {
        report('M6', callee.pos, `組み込みの ${callee.name} は呼べません —— 名前空間なので \`${callee.name}.m(…)\` とメンバを直に使う形だけです (呼ぶと実行時に投げ、TypeScript も断ります)`);
        return;
      }
      if (b === undefined && NEW_ONLY_BUILTINS.has(callee.name)) {
        report('M6', callee.pos, `組み込みの ${callee.name} は \`new\` を付けずに呼べません —— \`new ${callee.name}(…)\` と構築します (付けずに呼ぶと実行時に投げ、TypeScript も断ります)`);
        return;
      }
      // 名前を直に呼ぶ形: 宣言していない名前の検め (M6) だけを通す (印を受ける関数を呼ぶのは正しい使い方)。
      if (b === undefined && !isConstructibleBuiltin(callee, scopes)) checkExpr(callee, scopes, ctx);
      return;
    }
    // 字面をその場で呼ぶ形 (`1()` / `"a"()` / `[1]()` · 0.58 · MG-098)・関数にならない演算の結果をその場で呼ぶ形 (`(-1)()` / `(a + b)()` · 0.59 · MG-099)・
    // 辺や枝がどれも関数にならない `??` / `||` / `&&` / 条件の式をその場で呼ぶ形 (`(c ? 1 : 2)()` / `(a && 1)()` · 0.60 · MG-100)・
    // 必ず片方の辺・枝になり、それが関数にならない同じ形をその場で呼ぶ形 (`(1 || g)()` / `(0 && g)()` / `(true ? 1 : g)()` · 0.61 · MG-101)
    // —— 実行時に必ず投げる。断った後も下の検め (配列・物の中身・演算の辺) はそのまま通す。
    const facts = callFacts(callee, primitiveTypeIn(scopes));
    const mixed = mixedUncallableText(callee, facts);
    if (facts.nonFunction !== undefined) {
      report('M6', callee.pos, `${facts.nonFunction}は呼べません —— 関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`);
    } else if (mixed !== undefined) {
      // 結果の型に関数にならない項が混ざる形 (0.67 · MG-107) —— 型の上で必ず誤り (TypeScript は 2349 で断る)。
      report('M6', callee.pos, `${mixed}は呼べません —— 結果の型に関数にならない値が混ざります (それが選ばれると実行時に投げ、TypeScript も断ります)`);
    }
    // 組み込みの値の欄を呼ぶ形 —— 実行時に必ず投げる。直下の欄 (`Math.PI()` / `Array.length()` · 0.54 · MG-094) と、
    // `.` で 2 段以上辿った先の length / name (`Math.max.length()` · 0.55 · MG-095)。判定は `builtinValueField` の 1 つ。
    // 断った後も下の検め (組み込みのメンバは何も足さない) をそのまま通す。
    const called = builtinValueField(callee, scopes);
    if (called?.deep === false) {
      report('M6', callee.pos, `組み込みの ${called.root}.${called.field} は呼べません —— 値の欄で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)。読む形 (\`${called.root}.${called.field}\`) は書けます`);
    }
    if (called?.deep === true) {
      report('M6', callee.pos, `組み込みの ${called.root} から辿った先の \`.${called.field}\` は呼べません —— 関数の length / name は値の欄で、関数ではありません (呼ぶと実行時に投げ、TypeScript も断ります)`);
    }
    calledMembers.add(callee);
    checkExpr(callee, scopes, ctx);
  }

  /**
   * `x instanceof Y` の右辺 (0.16 · MG-028)。**名前そのものだけ**で、その名前はこのモジュールの名前で隠れていない組み込みか、
   * `use` / `extern pure` で宣言した名前に限る。`instanceof` は右辺の `Symbol.hasInstance` を辿るので、右辺を実行時に計算できる形
   * (メンバ・呼び出し・条件・添字・局所の名前) は、宣言していない値へ届く道になる。名前を値として読む形ではないので、組み込みの
   * 持ち出しの断りは掛けない (比べるだけで、値は式の外へ出ない)。
   */
  function checkInstanceofRight(r: Expr, scopes: readonly Map<string, Binding>[], ctx: Ctx): void {
    if (r.kind !== 'ident') {
      report('M6', r.pos, 'instanceof の右辺は名前だけです —— 組み込みか `use` / `extern pure` で宣言した名前を直に書きます (メンバ・呼び出し・条件・添字は、実行時に計算した値の `Symbol.hasInstance` を辿れてしまう)');
      return;
    }
    if (refuseEarlyName(r.name, r.pos, scopes, ctx)) return;
    const b = lookup(scopes, r.name);
    if (b === undefined) {
      if (!PURE_GLOBALS.has(r.name)) report('M6', r.pos, `宣言していない名前 ${r.name} —— 外の値は \`use\` / \`extern\` で宣言します (網・記憶・OS へ届く名前は暗黙に使えません)`);
    } else if (refuseTypeOnly(r.name, r.pos, b)) {
      // 型だけの名前 (0.53 · MG-093) —— 断りは上の呼び出しが出した。
    } else if (b.authority === 'sink') {
      report('M2', r.pos, `危ない口 ${r.name} (extern sink) は instanceof の右辺に置けません —— 危ない口は呼ぶ形でしか使えません`);
    } else if (b.authority === 'local') {
      report('M6', r.pos, `instanceof の右辺は組み込みか宣言した外の名前・このモジュールのクラスだけです —— ${r.name} はこのモジュールの局所の名前で、実行時に計算した値かもしれません (組み込みの名前を局所の名前で隠した形も同じ)`);
    }
  }

  /** arrow (`(…) => 式` / `(…) => { … }`) の引数と本体を検める。 */
  function checkArrow(e: Extract<Expr, { readonly kind: 'arrow' | 'arrow-block' }>, scopes: readonly Map<string, Binding>[]): void {
    const inner = new Map<string, Binding>();
    // arrow の本体は、外側が gate / sink 関数でも **plain の役**で検める (0.9 · T-245)。0.8 まで本体は外側の役を引き継いでおり、
    // sink 関数が危ない口を包んだ閉包を値として返せ、gate の中の arrow で mint も通った。
    // Stryker disable next-line ObjectLiteral,StringLiteral: 役を比べるのは 'gate' / 'sink' だけで 'plain' と比べる所は無く、plain の他の 2 欄は gate / sink の枝の中でしか読まれない (等価)
    const plain: Ctx = { role: 'plain', returnVetted: null, destVetted: null };
    // その場で呼ぶ arrow (`(() => b)()`) の本体と引数の既定値は、呼んだ所で走る —— モジュール直下の初期値の中で呼ぶなら、
    // まだ作られていない直下の名前を本体でも断る (0.47 · MG-087)。値として置くだけの arrow は登録が無く、今までどおり何も持たない。
    const body: Ctx = { ...plain, notYetLoaded: runsInPlace.get(e) };
    // 引数への代入は arrow の本体 (式) では書けない。ブロックの本体では書けるが、'local' / mutable でない束縛へは代入を断る。
    // Stryker disable next-line StringLiteral: 引数の権限は代入の判定にしか効かず、引数は let ではないので mutable の門が先に断る (等価)
    checkOptionalParams(e.params as readonly Param[]);
    // 引数が印を名乗れるのは、外の module の関数へ直に渡す呼び戻しだけ (0.32 · T-261)。0.31 まではどの arrow の引数も型の綴りだけで印を運び、
    // arrow を呼ぶ側の引数は検めていなかった (名前つきの fn は呼び出しごとに来歴を検め、値として持ち出せない) —— `((v: V) => need(v))(JSON.parse(raw))` や
    // `Promise.resolve(JSON.parse(raw)).then((v: V) => need(v))` で、関門を通っていない値 (`tsc` は any を印の型へ通す) が印を受ける関数へ届いた。
    const toHost = hostCallbacks.has(e);
    // 引数は左から順に作られる (0.48 · MG-088): 既定値を検める間、自分と右の引数は「これから宣言する名前」として持ち、既定値を検めた後で束ねる。
    // 0.47 までは全部の引数を先に束ねていたので、既定値が自分・右の引数を読む形 (`(a = b, b = 1) => …`) が通り、生成物を `tsc` が断っていた (2372 / 2373)。
    declaresLater.set(inner, new Map((e.params as readonly Param[]).map((p) => [p.name, usedBeforeParam(p.name)])));
    for (const p of e.params as readonly Param[]) {
      const mark = carriedMark(p.type, table.vetted);
      if (mark !== null && !toHost) report('M4', p.pos, `arrow の引数 ${p.name} は印 ${mark} を名乗れません —— arrow は値なので、呼ぶ側 (即時の呼び出し・別名・\`.then\` / \`.map\` の呼び戻し) の引数は検められず、関門を通っていない値を印を受ける関数へ運べます (印を受けるのは名前つきの fn か、Mamori の外の module から use で引いた関数へ直に渡す呼び戻しだけ)`);
      // 既定値 (`(q = fetch("x")) => q`) も式 —— 0.7 まで検めていなかったので、plain 関数の中で宣言していない名前・
      // 危ない口・印の無い値での印つきの口の呼び出しを、arrow の引数の既定値に隠せた (T-244)。
      if (p.init !== null) checkExpr(p.init, [...scopes, inner], body);
      bindLocal(inner, p.name, { vetted: toHost ? mark : null, authority: 'local', numeric: !p.optional && p.type?.text === 'number', readonlyTable: namesReadonlyTable(p.type), declaredPrimitive: paramPrimitiveText(declaredType(p.type), p.optional), declaredCallable: !p.optional && declaredFunctionType(p.type), declaredMixed: declaredMixedOf(p.type, p.optional), fnSpelling: declaredFnSpelling(p.type) }, p.pos);
    }
    if (e.kind === 'arrow') {
      refuseInert(e.body, [...scopes, inner], 'arrow の戻り値');
      checkExpr(e.body, [...scopes, inner], body);
    }
    // ブロックの本体の直下は引数と同じブロック (0.44 · MG-084)。
    else checkBlock(e.body, [...scopes], body, inner);
  }

  function checkExpr(e: Expr, scopes: readonly Map<string, Binding>[], ctx: Ctx): void {
    switch (e.kind) {
      case 'ident': {
        // 同じブロックがこの後で宣言する名前 (0.45 · MG-085) —— 外側の同じ名前 (束縛・組み込み) で答えない。
        if (refuseEarlyName(e.name, e.pos, scopes, ctx)) return;
        const b = lookup(scopes, e.name);
        if (b === undefined) {
          if (e.name === 'Object') {
            report('M6', e.pos, '組み込みの Object は値として持ち出せません —— `Object.hasOwn(…)` のように許したメンバを直に呼びます (持ち出すと、使ってよいメンバの表を別名で迂回できる)');
          } else if (BUILTIN_MEMBERS.has(e.name)) {
            report('M6', e.pos, `組み込みの ${e.name} は値として持ち出せません —— \`new ${e.name}(…)\` と構築する形か、許したメンバを直に呼ぶ形だけです (持ち出すと、使ってよいメンバの表を別名で迂回できる)`);
          } else if (!PURE_GLOBALS.has(e.name)) {
            report('M6', e.pos, `宣言していない名前 ${e.name} —— 外の値は \`use\` / \`extern\` で宣言します (網・記憶・OS へ届く名前は暗黙に使えません)`);
          } else {
            report('M6', e.pos, `組み込みの ${e.name} は値として持ち出せません —— \`${e.name}.m(…)\` と直にメンバを使う形か、呼ぶ・構築する形だけです (\`Object.freeze(${e.name})\` で、アプリ全体の組み込みを凍らせる相手を選べてしまう)`);
          }
          return;
        }
        // 型だけの名前を値として読む形 (0.53 · MG-093) —— メンバの受け手 (`Host.x`)・`new` の相手・引数・戻り値・入れ物の項はどれもここを通る。
        if (refuseTypeOnly(e.name, e.pos, b)) return;
        if (b.authority === 'class') {
          report('M6', e.pos, `クラス ${e.name} は \`new ${e.name}(…)\` と \`x instanceof ${e.name}\` の相手にだけ使えます —— 値として持ち出す・メンバを使う・呼ぶ形は書けません (\`${e.name}.captureStackTrace\` のように、継いだ \`Error\` の静的なメンバへ届く)`);
          return;
        }
        if (b.authority === 'sink') {
          report('M2', e.pos, ctx.role !== 'sink'
            ? `危ない口 ${e.name} (extern sink) は sink 関数の中でだけ使えます`
            : `危ない口 ${e.name} は sink 関数の中でも呼ぶ形 (${e.name}(…) / ${e.name}.m(…)) でしか使えません —— 値として持ち出す・返すと、関門の外から素の値で呼べてしまう`);
          return;
        }
        if (b.loadResult === true) {
          refuseLoadResult(e.name, e.pos);
          return;
        }
        if (b.sharedRegex === 'g' && !regexUses.has(e)) {
          report('M6', e.pos, `共有の正規表現 ${e.name} (g) は、文字列のメソッド (${[...REGEX_ARG_METHODS].map((m) => '.' + m).join(' / ')}) の引数にだけ渡せます —— \`${e.name}.test(…)\` / \`.exec(…)\` は \`lastIndex\` を進め、同じ入力への答えが呼ぶたびに変わります (関門なら 2 度目に素通りする)。判定に使うなら g を外すか、使う関数の中で作ります`);
        }
        if (b.readonlyTable === true && !tableReads.has(e)) {
          report('M6', e.pos, `読むだけの表 ${e.name} は、読む位置にだけ書けます —— \`${e.name}.get(…)\` / \`.has(…)\` / \`.size\` / \`.keys()\` / \`.values()\` / \`.entries()\`・\`for (const x of ${e.name})\`・展開 \`[...${e.name}]\`・\`new Map(${e.name})\` / \`new Set(${e.name})\` (写し)。引数に渡す・別名を作る・返す・入れ物に入れる・\`instanceof\` や型述語で絞り込むと、生成物の \`tsc\` の読むだけの型が外れ (絞り込み・any)、どの関数からも \`.set\` / \`.add\` / \`.delete\` / \`.clear\` が通ります`);
        }
        if (b === moduleScope.get(e.name) && signatureOf(e.name)?.paramVetted.some((v) => v !== null) === true) {
          report('M4', e.pos, `${e.name} は印を受ける関数なので、直に呼ぶことしかできません —— 値として持ち出すと (.call / .apply / .bind・別名・オブジェクトや配列・条件演算子)、引数の印の検めを迂回できる`);
        }
        return;
      }
      // 'string' / 'number' / 'regex' / 'literal' は名前を持たないので何も検めない —— 枝を書かずに switch を抜ける
      // (空の枝を書くと、その枝の label を消す変異体が等価になり、測っても何も分からない)。
      case 'array':
        e.items.forEach((x) => {
          refuseInert(x, scopes, '配列');
          checkExpr(x, scopes, ctx);
        });
        return;
      case 'regex':
        if (ctx.sharedInit !== undefined) checkSharedRegex(e, regexFlags(e.raw), ctx.sharedInit);
        return;
      case 'member':
        // 受け手の名前を同じブロックの宣言より前で使う形 (0.45 · MG-085) —— 組み込みの名前 (`Math.PI`) は下で名前の枝を通らないので、ここで見る。
        if (refuseEarlyUse(e.object, scopes, ctx)) return;
        // 受け手を選ぶ口 (`.call` / `.apply` / `.bind`) と、正規表現を作り替える `.compile` は書けない (0.34 · T-265 / T-266)。
        if (BORROWING_MEMBERS.has(e.prop)) report('M6', e.pos, `\`.${e.prop}\` は Mamori に在りません —— ${BORROWING_MEMBERS.get(e.prop)!}`);
        // 読むメンバの受け手は、読むだけの表の名前を置いてよい場所 (0.35 · T-268)。
        if (TABLE_READ_MEMBERS.has(e.prop)) tableReads.add(e.object);
        // 書き換えるメソッドは呼ぶ形でだけ (0.34 · T-265)。値として取り出すと、呼び戻しの thisArg で受け手を選べる。
        if (CALL_ONLY_METHODS.has(e.prop) && !calledMembers.has(e)) {
          report('M6', e.pos, `\`.${e.prop}\` は呼ぶ形 (\`x.${e.prop}(…)\`) でしか書けません —— 受け手を書き換えるメソッドを値として取り出すと、\`[v].forEach(tmp.${e.prop}, 共有の入れ物)\` のように受け手 (this) を呼ぶ側が選べ、書き換えの検め (T-258 / T-264) を迂回できます`);
        }
        if (carriesInert(e.object, scopes)) {
          report('M6', e.pos, '計算した鍵の添字の結果はメンバの相手にできません —— `x[k].constructor` が禁じた名前の表を迂回する');
          checkExpr(e.object, scopes, ctx);
          return;
        }
        // 組み込みの Object (このモジュールの名前で隠れていない物) は、許したメンバだけ。
        if (identName(e.object) === 'Object' && lookup(scopes, 'Object') === undefined) {
          if (!OBJECT_MEMBERS.has(e.prop)) {
            report('M6', e.pos, `Object.${e.prop} は使えません —— 組み込みの Object で使えるのは ${[...OBJECT_MEMBERS].join(' / ')} だけです (原型や既にある値を書き換えるメンバは、他のモジュールの関門の判定まで変える)`);
          }
          return;
        }
        // 共有の状態を持つ組み込み (RegExp の旧式の静的な欄・Error の captureStackTrace ・URL の blob) は、許したメンバだけ (0.4 · T-232)。
        for (const [builtin, allowed] of BUILTIN_MEMBERS) {
          if (identName(e.object) === builtin && lookup(scopes, builtin) === undefined) {
            if (!allowed.has(e.prop)) {
              report('M6', e.pos, `${builtin}.${e.prop} は使えません —— 組み込みの ${builtin} は${allowed.size === 0 ? ' `new ' + builtin + '(…)` と構築する形' : ` ${[...allowed].join(' / ')} と構築する形`}だけです (同じ realm のどのモジュールの正規表現・例外・blob にも届く共有の状態は、宣言していない外の値と同じ)`);
            }
            return;
          }
        }
        // 組み込み (Math / JSON / Array ほか) のメンバを直に使う形は、名前そのものを値として持ち出すわけではない (MG-006)。
        if (isConstructibleBuiltin(e.object, scopes)) return;
        checkExpr(e.object, scopes, ctx);
        return;
      case 'index':
        if (carriesInert(e.object, scopes)) {
          report('M6', e.pos, '計算した鍵の添字の結果は次の添字の相手にできません —— `x[k][i]` で選んだ値を表の鍵にできない');
        }
        checkExpr(e.object, scopes, ctx);
        checkExpr(e.key, scopes, ctx);
        if (e.key.kind !== 'string' && !isNumericKey(e.key, scopes)) {
          report('M6', e.key.pos, '添字の鍵は、数リテラル・数と分かる式・識別子にならない文字列だけです —— 鍵を実行時に文字列で組める添字は `x["constructor"]` で T-224 の表を迂回する道になります (文字列で引く表は `Map` の `get` を使う)');
        }
        return;
      case 'field':
        checkExpr(e.object, scopes, ctx);
        return;
      case 'spread':
        refuseInert(e.operand, scopes, '展開');
        tableReads.add(e.operand);
        checkExpr(e.operand, scopes, ctx);
        return;
      case 'object':
        for (const p of e.props) {
          refuseInert(p.value, scopes, 'オブジェクト');
          checkExpr(p.value, scopes, ctx);
        }
        return;
      case 'cond':
        checkExpr(e.test, scopes, ctx);
        // 枝の中では、条件に現れた名前が絞り込まれ得る (0.73 · MG-113 —— `a === 0 ? (a || g)() : 0`)。
        whileNarrowed(e.test, scopes, () => {
          checkExpr(e.then, scopes, ctx);
          checkExpr(e.otherwise, scopes, ctx);
        });
        return;
      case 'unary':
        checkExpr(e.operand, scopes, ctx);
        return;
      case 'binary':
        checkExpr(e.left, scopes, ctx);
        if (e.op === 'instanceof') checkInstanceofRight(e.right, scopes, ctx);
        else if (e.op === '&&' || e.op === '||' || e.op === '??') {
          // 右辺は、左辺の真偽・null かどうかが決まった先でだけ走る —— 左辺に現れた名前が絞り込まれ得る (0.73 · MG-113 —— `a === 0 && (a || g)()`)。
          whileNarrowed(e.left, scopes, () => checkExpr(e.right, scopes, ctx));
        } else {
          // `'k' in x` (0.29 · MG-060): 計算した鍵の結果 (inert) を右辺にして、選んだ物の鍵の在否を探らせない。右辺の値そのものは式の外へ出ない (結果は真偽)。
          if (e.op === 'in') refuseInert(e.right, scopes, '`in` の右辺');
          checkExpr(e.right, scopes, ctx);
        }
        return;
      case 'new':
        checkTypeArgs(e.typeArgs);
        // 構築子の名前を同じブロックの宣言より前で使う形 (0.45 · MG-085) —— 組み込みの名前 (`new Map()`) は名前の枝を通らないので、ここで見る。
        if (refuseEarlyUse(e.callee, scopes, ctx)) {
          e.args.forEach((x) => checkExpr(x, scopes, ctx));
          return;
        }
        // 構築子の名前 (識別子でなければ null —— 表は null を持たないので当たらない。「識別子か」を別の条件に書くと、
        // その条件を常に真にしても答えが変わらない等価変異が残る)。
        if (ctx.sharedUntyped !== undefined && SHARED_COLLECTIONS.has(identName(e.callee))) {
          report(
            'M6',
            e.pos,
            `モジュール直下の const ${ctx.sharedUntyped} は型を書かずに \`new ${identName(e.callee)}(…)\` を持てません —— 推論される型は書き換えられるので、どの関数からも \`.set\` / \`.add\` / \`.delete\` / \`.clear\` が通り、この表を読む別の関数 (関門・上限) の判定が変わります。読むだけの表は \`const ${ctx.sharedUntyped}: Readonly${identName(e.callee)}<…> = …\` と書き (書き換えは tsc が断ります)、書き換える状態は \`${identName(e.callee)}<…>\` と型で名乗ってください`,
          );
        }
        // 組み込みの `new Map(表)` / `new Set(表)` は写しを作る —— 読むだけの表の名前を引数に置いてよい (0.35 · T-268)。
        // 同名の外の名前 (`extern pure { Map } from "./host"`) は組み込みではないので数えない。
        if (SHARED_COLLECTIONS.has(identName(e.callee)) && bindingOf(e.callee, scopes) === undefined) for (const a of e.args) tableReads.add(a);
        if (ctx.sharedInit !== undefined) {
          const built = identName(e.callee);
          // 型つきの直下の const / let の初期値の**中**の `new Map(…)` / `new Set(…)` (0.35 · T-268)。欄・配列の項・引数に包んだ表は
          // 名前で追えない (`CFG.limits` の読むだけの型は `tsc` だけが守り、絞り込みと any で外れる)。表は初期値そのものに置く。
          // 型を書いていない const は 0.33 の規則 (上) が先に断るので、ここでは重ねない。
          if (ctx.sharedUntyped === undefined && SHARED_COLLECTIONS.has(built) && e !== ctx.sharedInit.direct) {
            report('M6', e.pos, `モジュール直下の ${ctx.sharedInit.name} の初期値の中に \`new ${built}(…)\` は置けません —— 欄・配列の項・引数に包んだ表は名前で追えず、読むだけの型 (\`tsc\`) は絞り込みと any で外れます。表は \`const 名前: 型 = new ${built}(…);\` と初期値そのものに置きます (表の中の値を並びにしたいなら \`readonly T[]\`)`);
          }
          if (!ctx.sharedInit.mutable && SHARED_MUTABLE_OBJECTS.has(built)) {
            report('M6', e.pos, `モジュール直下の const ${ctx.sharedInit.name} に \`new ${built}(…)\` は置けません —— ${built} は書き換えるメソッド (${built === 'Date' ? '`.setTime(…)` ほか' : '`.searchParams.set(…)` ほか'}) を持ち、どの関数からも書き換えられるので、それを読む別の関数の判定が変わります (読むだけの型が無いので、使う関数の中で作ります)`);
          }
          const flags = regexInitFlags(e);
          if (flags !== undefined) checkSharedRegex(e, flags, ctx.sharedInit);
        }
        if (carriesInert(e.callee, scopes)) {
          report('M6', e.pos, '計算した鍵の添字の結果は new の相手にできません —— `new x[k]()` で選んだ構築子を呼べてしまう');
          // new の呼ぶ側は名前だけなので、inert と分かったあとに呼ぶ側を検め直しても診断は増えない。引数は別。
          e.args.forEach((x) => checkExpr(x, scopes, ctx));
          return;
        }
        e.args.forEach((x) => refuseInert(x, scopes, '`new` の引数'));
        // 構築できない名前を `new` の相手にする形 (0.50 · MG-090) —— このモジュールの局所の名前 (引数・const / let・回す変数・束ねた例外・
        // 直下の fn / const / let) と、Mamori の module から `use` で引いた名前 (関数・値・型)。0.49 までは受け取り、生成物を tsc が断っていた
        // (2351 / 7009 —— 守りが tsc の 1 層)。`instanceof` の右辺 (0.16) と同じ線引きで、構築できるのは隠れていない組み込み・
        // このモジュールのクラス・Mamori の外から宣言した名前 (`extern` / 外の module からの `use`) だけ。
        // 計算した鍵の結果 (0.12) は上の断りが先に答え、関数の結果を置いた直下の const (0.37) は名前の枝の断りに任せる (理由がより具体的)。
        {
          const cb = bindingOf(e.callee, scopes);
          const why = cb?.loadResult === true ? null : cb?.authority === 'local' ? 'このモジュールの局所の名前 (値・関数) で、構築できません (組み込みの名前を局所の名前で隠した形も同じ)' : cb?.fromMamori === true ? '別の Mamori の module から `use` で引いた名前 (関数・値・型) で、構築できません (クラスは `use` で引けません)' : null;
          if (why !== null) {
            report('M6', e.callee.pos, `new の相手は組み込みか宣言した外の名前・このモジュールのクラスだけです —— ${identName(e.callee)} は${why}`);
            e.args.forEach((x) => checkExpr(x, scopes, ctx));
            return;
          }
        }
        // 構築できない組み込み (名前空間) を `new` の相手にする形 (0.51 · MG-091) —— `new Math()` / `new JSON()` は実行時に必ず投げる。
        // この module の名前で隠した同じ綴りは、上の 0.50 の断り (局所の名前) か、宣言した外の名前として扱う。
        if (NAMESPACE_BUILTINS.has(identName(e.callee)) && bindingOf(e.callee, scopes) === undefined) {
          report('M6', e.callee.pos, `組み込みの ${identName(e.callee)} は構築できません —— 名前空間なので \`${identName(e.callee)}.m(…)\` とメンバを直に使う形だけです (構築すると実行時に投げ、TypeScript も断ります)`);
          e.args.forEach((x) => checkExpr(x, scopes, ctx));
          return;
        }
        // メンバの連なりを `new` の相手にする形 (0.52 · MG-092) —— `new o.C()` / `new Math.max()`。0.51 までは構築子の名前そのものしか見ておらず、
        // 連なりの先は受け取って生成物を tsc が断っていた (2351 / 7009 / 18046 —— 守りが tsc の 1 層)。先頭の名前で線を引く (0.50 と同じ):
        // 局所の名前・Mamori の module から引いた名前のメンバは構築できず、組み込み 15 個のメンバのうち Mamori で使える物に構築子は 1 つも無い (検査が実物で数える)。
        // 宣言した外の名前のメンバ (`new ns.Thing()`) は今までどおり。関数の結果を置いた直下の const (0.37) は名前の枝の断りに任せる。
        if (e.callee.kind === 'member') {
          let head: Expr = e.callee;
          while (head.kind === 'member') head = head.object;
          const hb = bindingOf(head, scopes);
          const name = identName(head);
          const why =
            hb === undefined
              ? ANY_BUILTIN.has(name)
                ? `組み込みの ${name} のメンバは構築できません —— Mamori で使える組み込みのメンバに構築子は在りません (TypeScript も断ります)`
                : null
              : hb.loadResult === true
                ? null
                : hb.authority === 'local'
                  ? `new の相手は組み込みか宣言した外の名前・このモジュールのクラスだけです —— ${name} はこのモジュールの局所の名前 (値・関数) で、そのメンバは構築できません (宣言した外のクラスは \`new 名前(…)\` と直に構築します)`
                  : hb.fromMamori === true
                    ? `new の相手は組み込みか宣言した外の名前・このモジュールのクラスだけです —— ${name} は別の Mamori の module から \`use\` で引いた名前 (関数・値・型) で、そのメンバは構築できません (クラスは \`use\` で引けません)`
                    : null;
          if (why !== null) {
            report('M6', head.pos, why);
            e.args.forEach((x) => checkExpr(x, scopes, ctx));
            return;
          }
        }
        // 構築する形で名前を使うのは許す (`new RegExp(…)`)。値として持ち出す形は 'ident' の枝が断る。
        if (!isConstructibleBuiltin(e.callee, scopes) && bindingOf(e.callee, scopes)?.authority !== 'class') checkExpr(e.callee, scopes, ctx);
        e.args.forEach((x) => checkExpr(x, scopes, ctx));
        return;
      case 'arrow':
      case 'arrow-block': {
        // その場で呼ぶ arrow (`(() => Math.PI())()`) の本体は、呼んだ所の流れで読まれる —— 連なりの絞り込みはそのまま。
        // 値として置く arrow は後で呼ばれるので、本体と引数の既定値へ連なりの絞り込みを持ち込まない (0.75 · MG-115)。
        if (runsInPlace.has(e)) checkArrow(e, scopes);
        else withoutChainNarrowing(() => checkArrow(e, scopes));
        return;
      }
      case 'mint': {
        if (!table.vetted.has(e.vetted)) {
          report('M1', e.pos, `mint ${e.vetted}: そんな印は宣言されていません`);
        } else if (ctx.role !== 'gate') {
          report('M1', e.pos, `印 ${e.vetted} を作れるのは gate 関数の中だけです (関門を通らずに印を付けると、印の意味が無くなる)`);
        } else if (ctx.returnVetted !== e.vetted) {
          report('M1', e.pos, `この gate 関数の戻り値は印 ${e.vetted} を名乗っていません (作った印を外へ出せない)`);
        }
        checkExpr(e.value, scopes, ctx);
        return;
      }
      case 'call': {
        checkTypeArgs(e.typeArgs);
        // 式そのものを登録する (arrow かは問わない —— 引くのは arrow の枝だけなので、ほかの式を入れても答えは変わらない)
        runsInPlace.set(e.callee, ctx.notYetLoaded);
        checkCallee(e.callee, e.args, scopes, ctx);
        if (!scalarResultCall(e.callee, scopes)) e.args.forEach((x) => refuseInert(x, scopes, '呼び出しの引数'));
        // 外の module の関数を名前で直に呼ぶ形なら、引数に直に書いた arrow (と、引数のオブジェクトの字面の欄に直に書いた arrow) は呼び戻し (0.32 · T-261)。
        // Stryker disable next-line ConditionalExpression: 型の絞り込みのためだけに在る —— 名前でない呼ぶ側 (メンバ・呼び出しの結果) は `name` を持たず、下の `hostFns.has(undefined)` が必ず偽で同じ答えになる
        if (e.callee.kind === 'ident') {
          const callee = e.callee.name;
          // 局所の束縛が同じ名前を覆っていれば、呼んでいるのは外の関数ではない (覆うこと自体は M6 が別に断る)
          if (hostFns.has(callee) && lookup(scopes, callee) === moduleScope.get(callee)) {
            // 式そのものを登録する (arrow かは問わない —— 引くのは arrow の枝だけなので、ほかの式を入れても答えは変わらない)
            for (const a of e.args) {
              hostCallbacks.add(a);
              if (a.kind === 'object') for (const p of a.props) hostCallbacks.add(p.value);
            }
          }
        }
        e.args.forEach((x) => checkExpr(x, scopes, ctx));
        // メンバの呼び出しは外形を持たない。この門を外しても、名前の無い呼ぶ側を引いて undefined が返り、
        // 下の門で同じく抜ける (等価)。
        // Stryker disable next-line ConditionalExpression: 上の注記のとおり等価 (名前の無い呼ぶ側は外形を引けない)
        if (e.callee.kind !== 'ident') return;
        const sig = signatureOf(e.callee.name);
        if (sig === undefined) return;
        sig.paramVetted.forEach((want, i) => {
          if (want === null) return;
          const arg = e.args[i];
          // 印を受ける引数を**渡さない**呼び出しも断る (0.4 · T-238: `openUrl()` は M4 を素通りしていた —— 変換後の tsc は止めるが検めが 1 層欠けていた)。
          if (arg === undefined) {
            report('M4', e.pos, `${sig.name} の引数 ${i + 1} は印 ${want} を持つ値が要ります (渡していません)`);
            return;
          }
          const got = provenance(arg, scopes);
          if (got !== want) {
            report('M4', arg.pos, `${sig.name} の引数 ${i + 1} は印 ${want} を持つ値だけを受けます (渡したのは${got === null ? '印の無い値' : `印 ${got}`})`);
          }
        });
        return;
      }
    }
  }

  return out;
}
