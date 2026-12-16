/**
 * 食品の製造販売・飲食店の記録 (2026-12-13 · 利用者の依頼「これらの事業をアプリに入れ、その事業に必要と
 * 思われる機能を作って」—— 弁当・惣菜・パン・菓子の製造販売と、飲食店・喫茶店の経営)。
 *
 * 利用者が自分で記録し、端末の record store に置く (送信しない)。3 つの collection:
 * - `food-recipes` —— 品ごとのレシピ原価 (材料の仕入れ値と使う量から、1 個あたりの原価と原価率)
 * - `food-hygiene-logs` —— 衛生管理の記録 (日ごとの冷蔵庫・冷凍庫の温度と、手洗い・体調の確認)
 * - `food-permits` —— 営業許可・届出・資格と、その期限
 *
 * 守る物:
 * - **法令の数値をここで決めない。** 冷蔵庫・冷凍庫の温度の目安は、利用者が自分の店の衛生管理の手引書から
 *   入れる (アプリは確かめていない数値を「基準」と名乗らない)。営業許可が要ること・HACCP に沿った衛生管理が
 *   義務であることは、確証済みの事実 (`complianceKnowledge.ts` の `legal-food-sanitation`) だけを引く。
 * - **割れない値は 0 にしない** (法則 `blank-states-its-reason`) —— 売値が 0 なら原価率は null。
 * - **読めない行は計算から外して件数を言い、一覧からは落とさない** (× で消せる逃げ口を閉じない)。
 *
 * ここは純関数だけを持つ (保存は `data/store.ts`、画面は `useCollection` で読む)。
 */

import { displayField, finiteNumberOf } from '../../shared/apiResponse';
import { moreThanChars } from '../../shared/inputCeiling';
import { readEntryNumber } from '../../shared/readNumeric';
import { isCalendarDate, isCalendarMonth, isoDaysBetween } from '../../shared/isoDate';

export { FOOD_PERMIT_SUGGESTIONS, FOOD_PURPOSE_EXAMPLES } from '../../shared/foodBusinessGuide';

export const FOOD_RECIPES_COLLECTION = 'food-recipes';
export const FOOD_HYGIENE_COLLECTION = 'food-hygiene-logs';
export const FOOD_PERMITS_COLLECTION = 'food-permits';
export const FOOD_PURCHASES_COLLECTION = 'food-purchases';

/** 品名・材料名・許可の名前の上限。入口と表示の天井が同じこの数を読む。 */
export const MAX_FOOD_NAME_CHARS = 60;
/** メモの上限。 */
export const MAX_FOOD_NOTE_CHARS = 200;
/** 1 つのレシピの材料の数の上限 (打ち間違いで行が膨らむのを止める幅)。 */
export const MAX_RECIPE_INGREDIENTS = 40;
/**
 * 金額の上限 (円)。**桁の打ち間違いを止めるための幅**で、制度上の上限ではない ——
 * 1 品の売値・材料 1 つの仕入れ値が 1 億円を超えることは無い。
 */
export const MAX_FOOD_YEN = 100_000_000;
/** 量の上限 (仕入れ量・使う量・できる数)。同じく打ち間違いを止める幅。 */
export const MAX_FOOD_AMOUNT = 1_000_000;
/** 温度として受ける幅 (℃)。冷蔵庫・冷凍庫の温度計が示しうる範囲で、目安の値ではない。 */
export const FOOD_TEMP_MIN_C = -60;
export const FOOD_TEMP_MAX_C = 60;
/** 許可の期限が近いと言い始める日数。 */
export const PERMIT_SOON_DAYS = 60;

// ── 共通の読み手 ───────────────────────────────────────────────

function readName(v: unknown, what: string): string {
  const name = typeof v === 'string' ? v.trim() : '';
  if (name === '') throw new Error(`${what}が未入力です`);
  if (moreThanChars(name, MAX_FOOD_NAME_CHARS)) throw new Error(`${what}は ${MAX_FOOD_NAME_CHARS} 文字以内で入力してください`);
  return name;
}

function readNote(v: unknown): string | undefined {
  const note = typeof v === 'string' ? v.trim() : '';
  if (note === '') return undefined;
  if (moreThanChars(note, MAX_FOOD_NOTE_CHARS)) throw new Error(`メモは ${MAX_FOOD_NOTE_CHARS} 文字以内で入力してください`);
  return note;
}

/** 0 より大きい数を読む (空欄を 0 として入れない)。 */
function readPositive(v: unknown, label: string, max: number): number {
  const read = readEntryNumber(v);
  if (read.kind === 'blank') throw new Error(`${label}が未入力です`);
  if (read.kind !== 'number') throw new Error(`${label}を数として読めません（数字だけで入力してください）`);
  if (!(read.value > 0 && read.value <= max)) throw new Error(`${label}は 0 より大きく ${max.toLocaleString('ja-JP')} 以下で入力してください`);
  return read.value;
}

/** 0 以上の数を読む。 */
function readNonNegative(v: unknown, label: string, max: number): number {
  const read = readEntryNumber(v);
  if (read.kind === 'blank') throw new Error(`${label}が未入力です（0 なら 0 と入力してください）`);
  if (read.kind !== 'number') throw new Error(`${label}を数として読めません（数字だけで入力してください）`);
  if (!(read.value >= 0 && read.value <= max)) throw new Error(`${label}は 0 以上 ${max.toLocaleString('ja-JP')} 以下で入力してください`);
  return read.value;
}

/** 温度を読む (任意)。空欄は「測っていない」(undefined) —— 0℃ と混ぜない。 */
function readTemp(v: unknown, label: string): number | undefined {
  const read = readEntryNumber(v);
  if (read.kind === 'blank') return undefined;
  if (read.kind !== 'number') throw new Error(`${label}を数として読めません（数字だけで入力してください。マイナスは - を付けます）`);
  if (!(read.value >= FOOD_TEMP_MIN_C && read.value <= FOOD_TEMP_MAX_C)) {
    throw new Error(`${label}は ${FOOD_TEMP_MIN_C}℃ から ${FOOD_TEMP_MAX_C}℃ の間で入力してください`);
  }
  return read.value;
}

/** 保管した数を読む。数でなければ null。 */
function storedNumber(v: unknown): number | null {
  return finiteNumberOf(v);
}

// ── レシピ原価 ─────────────────────────────────────────────────

/** 材料 1 つ。仕入れた量と値段、その品を 1 回作るのに使う量 (単位はそろえる)。 */
export interface RecipeIngredient extends Record<string, unknown> {
  readonly name: string;
  /** 仕入れ値 (円)。 */
  readonly cost: number;
  /** その値段で仕入れた量 (g・ml・個など)。 */
  readonly purchased: number;
  /** 1 回作るのに使う量 (仕入れた量と同じ単位)。 */
  readonly used: number;
}

/** 品 1 つのレシピ。 */
export interface FoodRecipe extends Record<string, unknown> {
  readonly name: string;
  /** 1 個 (1 食) の売値 (円)。 */
  readonly price: number;
  /** 1 回作ると何個 (何食) できるか。 */
  readonly yields: number;
  readonly ingredients: readonly RecipeIngredient[];
  /**
   * 使っているアレルギーの原材料 (2026-12-15)。品目名は `ALLERGENS_REQUIRED` / `ALLERGENS_RECOMMENDED` のどれか。
   * **欄が無い記録 (この欄を足す前の記録) は「記録していない」で、空の配列は「1 つも使っていない」** —— 2 つを混ぜない。
   */
  readonly allergens?: readonly string[];
}

/** 画面の入力をレシピにする。直せる文を添えて断る。材料の何行目かを名指す。 */
export function parseFoodRecipe(input: {
  name?: unknown;
  price?: unknown;
  yields?: unknown;
  ingredients?: readonly { name?: unknown; cost?: unknown; purchased?: unknown; used?: unknown }[];
  /** 使っているアレルギーの原材料。渡さなければ欄を作らない (記録していない)。 */
  allergens?: readonly string[];
}): FoodRecipe {
  const name = readName(input.name, '品名');
  const price = readNonNegative(input.price, '売値', MAX_FOOD_YEN);
  const yields = readPositive(input.yields, 'できる数', MAX_FOOD_AMOUNT);
  const rows = (input.ingredients ?? []).filter(
    (r) => !(String(r.name ?? '').trim() === '' && String(r.cost ?? '').trim() === '' && String(r.purchased ?? '').trim() === '' && String(r.used ?? '').trim() === ''),
  );
  if (rows.length === 0) throw new Error('材料を 1 つ以上入力してください');
  if (rows.length > MAX_RECIPE_INGREDIENTS) throw new Error(`材料は ${MAX_RECIPE_INGREDIENTS} 行までです`);
  const ingredients = rows.map((r, i) => {
    const at = `材料 ${i + 1} 行目の`;
    return {
      name: readName(r.name, `${at}名前`),
      cost: readNonNegative(r.cost, `${at}仕入れ値`, MAX_FOOD_YEN),
      purchased: readPositive(r.purchased, `${at}仕入れた量`, MAX_FOOD_AMOUNT),
      used: readNonNegative(r.used, `${at}使う量`, MAX_FOOD_AMOUNT),
    };
  });
  if (input.allergens === undefined) return { name, price, yields, ingredients };
  const check = classifyAllergens(input.allergens);
  if (check.unknown.length > 0) throw new Error(`アレルギーの原材料の一覧に無い名前です: ${check.unknown.map((x) => displayField(x, MAX_FOOD_NAME_CHARS)).join('・')}`);
  return { name, price, yields, ingredients, allergens: [...check.required, ...check.recommended] };
}

export interface RecipeCost {
  /** 1 回作る材料費 (円)。 */
  readonly batchCost: number;
  /** 1 個 (1 食) あたりの原価 (円)。 */
  readonly unitCost: number;
  /** 原価率 (0〜)。売値が 0 なら null。 */
  readonly costRatio: number | null;
  /** 1 個あたりの粗利 (円・売値 − 原価)。 */
  readonly unitProfit: number;
  /** 原価の大きい順の材料 (名前と 1 回ぶんの金額)。 */
  readonly byIngredient: readonly { readonly name: string; readonly amount: number }[];
}

/**
 * レシピ 1 つの原価を計算する。材料 1 つの金額は 仕入れ値 × 使う量 ÷ 仕入れた量。
 * 保管した行が読めなければ null (画面は「読めません」と言い、一覧からは落とさない)。
 */
export function recipeCost(row: Readonly<Record<string, unknown>>): RecipeCost | null {
  const price = storedNumber(row.price);
  const yields = storedNumber(row.yields);
  if (price === null || price < 0 || yields === null || !(yields > 0) || !Array.isArray(row.ingredients)) return null;
  const items: { name: string; amount: number }[] = [];
  for (const ing of row.ingredients as unknown[]) {
    if (ing === null || typeof ing !== 'object') return null;
    const r = ing as Record<string, unknown>;
    const cost = storedNumber(r.cost);
    const purchased = storedNumber(r.purchased);
    const used = storedNumber(r.used);
    if (typeof r.name !== 'string' || cost === null || cost < 0 || purchased === null || !(purchased > 0) || used === null || used < 0) return null;
    items.push({ name: r.name, amount: (cost * used) / purchased });
  }
  const batchCost = items.reduce((s, x) => s + x.amount, 0);
  const unitCost = batchCost / yields;
  return {
    batchCost,
    unitCost,
    costRatio: price > 0 ? unitCost / price : null,
    unitProfit: price - unitCost,
    byIngredient: [...items].sort((a, b) => b.amount - a.amount),
  };
}

// ── 衛生管理の記録 ─────────────────────────────────────────────

/** 1 日の衛生管理の記録。 */
export interface HygieneLog extends Record<string, unknown> {
  /** 記録した日 (`YYYY-MM-DD`)。 */
  readonly date: string;
  /** 冷蔵庫の温度 (℃・測っていなければ無い)。 */
  readonly fridgeC?: number;
  /** 冷凍庫の温度 (℃・測っていなければ無い)。 */
  readonly freezerC?: number;
  /** 冷蔵庫の目安の上限 (℃・自分の店の手引書の値。入れていなければ無い)。 */
  readonly fridgeMaxC?: number;
  /** 冷凍庫の目安の上限 (℃・同じ)。 */
  readonly freezerMaxC?: number;
  /** 手洗い・消毒を確かめたか。 */
  readonly handwash: boolean;
  /** 従事者の体調 (下痢・発熱・手の傷ほか) を確かめたか。 */
  readonly healthCheck: boolean;
  /** 原材料の受入を確かめたか (2026-12 に足した欄 —— それより前の記録には無い)。 */
  readonly receiving?: boolean;
  /** 交差汚染・二次汚染を防いだか (同じ)。 */
  readonly crossContamination?: boolean;
  /** 器具の洗浄・消毒をしたか (同じ)。 */
  readonly utensils?: boolean;
  /** トイレの洗浄・消毒をしたか (同じ)。 */
  readonly toilet?: boolean;
  readonly note?: string;
}

/**
 * 日ごとに確かめる項目 (温度のほか)。
 *
 * 並びと名前は、厚生労働省が公開している「HACCPの考え方を取り入れた衛生管理のための手引書
 * (小規模な一般飲食店事業者向け・令和6年1月改訂・日本食品衛生協会)」の一般的衛生管理の項目に合わせた
 * (冷蔵・冷凍庫の温度は数で別に持つ)。手洗いと体調は最初から在った欄なので必ず選ぶ。残りの 4 つは
 * 2026-12 に足した欄で、それより前の記録には無い —— 無い欄を「確かめなかった」とは数えない
 * (確かめたかどうかが分からないだけ)。
 */
export const HYGIENE_CHECKS = [
  { key: 'handwash', label: '手洗い・消毒', box: '手洗い・消毒を確かめた', required: true },
  { key: 'healthCheck', label: '従事者の体調', box: '従事者の体調 (下痢・発熱・手の傷) と作業着を確かめた', required: true },
  { key: 'receiving', label: '原材料の受入', box: '原材料の受入 (見た目・におい・包装・表示) を確かめた', required: false },
  { key: 'crossContamination', label: '交差汚染・二次汚染の防止', box: '生の食材と、そのまま食べる物を分けて扱った', required: false },
  { key: 'utensils', label: '器具の洗浄・消毒', box: '包丁・まな板などの器具を洗って消毒した', required: false },
  { key: 'toilet', label: 'トイレの洗浄・消毒', box: 'トイレを洗って消毒した', required: false },
] as const;

export type HygieneCheckKey = (typeof HYGIENE_CHECKS)[number]['key'];

/** 記録の項目の拠り所 (画面の「手引書を開く」が開く)。 */
export const HYGIENE_HANDBOOK = {
  label: '厚生労働省: HACCPの考え方を取り入れた衛生管理のための手引書 (小規模な一般飲食店事業者向け)',
  url: 'https://www.mhlw.go.jp/content/11130500/001190337.pdf',
} as const;

/** 画面の入力を 1 日の記録にする。 */
export function parseHygieneLog(input: {
  date?: unknown;
  fridgeC?: unknown;
  freezerC?: unknown;
  fridgeMaxC?: unknown;
  freezerMaxC?: unknown;
  handwash?: unknown;
  healthCheck?: unknown;
  receiving?: unknown;
  crossContamination?: unknown;
  utensils?: unknown;
  toilet?: unknown;
  note?: unknown;
}): HygieneLog {
  if (!isCalendarDate(input.date)) throw new Error('記録した日は YYYY-MM-DD 形式で入力してください');
  if (typeof input.handwash !== 'boolean' || typeof input.healthCheck !== 'boolean') throw new Error('手洗いと体調の確認を選んでください');
  const out: Record<string, unknown> = { date: input.date, handwash: input.handwash, healthCheck: input.healthCheck };
  for (const c of HYGIENE_CHECKS) {
    if (c.required) continue;
    const v = input[c.key];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') throw new Error(`「${c.label}」を確かめたかを選んでください`);
    out[c.key] = v;
  }
  const fields: readonly [keyof HygieneLog & string, unknown, string][] = [
    ['fridgeC', input.fridgeC, '冷蔵庫の温度'],
    ['freezerC', input.freezerC, '冷凍庫の温度'],
    ['fridgeMaxC', input.fridgeMaxC, '冷蔵庫の目安'],
    ['freezerMaxC', input.freezerMaxC, '冷凍庫の目安'],
  ];
  for (const [key, raw, label] of fields) {
    const t = readTemp(raw, label);
    if (t !== undefined) out[key] = t;
  }
  const note = readNote(input.note);
  if (note !== undefined) out.note = note;
  return out as HygieneLog;
}

export interface HygieneFindings {
  /** 冷蔵庫が目安を超えた。 */
  readonly fridgeOver: boolean;
  /** 冷凍庫が目安を超えた。 */
  readonly freezerOver: boolean;
  /** 確かめていない項目 (`HYGIENE_CHECKS` の並び)。後から足した欄が記録に無いときは数えない。 */
  readonly missedChecks: readonly string[];
}

/** 1 日の記録で、目を向けるべき所。目安が入っていなければ温度は判定しない (目安を作らない)。 */
export function hygieneFindings(row: Readonly<Record<string, unknown>>): HygieneFindings {
  const over = (value: unknown, max: unknown): boolean => {
    const v = storedNumber(value);
    const m = storedNumber(max);
    return v !== null && m !== null && v > m;
  };
  const missedChecks: string[] = [];
  for (const c of HYGIENE_CHECKS) {
    const v = row[c.key];
    if (c.required ? v !== true : v === false) missedChecks.push(c.label);
  }
  return { fridgeOver: over(row.fridgeC, row.fridgeMaxC), freezerOver: over(row.freezerC, row.freezerMaxC), missedChecks };
}

/** 直近に入れた目安 (新しい記録を書くときの初期値)。記録の日付の新しい順に探す。 */
export function lastHygieneTargets(rows: readonly Readonly<Record<string, unknown>>[]): { fridgeMaxC?: number; freezerMaxC?: number } {
  const dated = rows.filter((r) => isCalendarDate(r.date)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const out: { fridgeMaxC?: number; freezerMaxC?: number } = {};
  for (const r of dated) {
    const f = storedNumber(r.fridgeMaxC);
    const z = storedNumber(r.freezerMaxC);
    if (out.fridgeMaxC === undefined && f !== null) out.fridgeMaxC = f;
    if (out.freezerMaxC === undefined && z !== null) out.freezerMaxC = z;
  }
  return out;
}

/** その日の記録が在るか。 */
export function hasHygieneLogOn(day: string, rows: readonly Readonly<Record<string, unknown>>[]): boolean {
  return rows.some((r) => r.date === day);
}

/** 1 か月の振り返り。 */
export interface HygieneMonth {
  /** `YYYY-MM`。 */
  readonly month: string;
  /** 記録した日の数 (同じ日の記録が 2 件あっても 1 日)。 */
  readonly days: number;
  /** 冷蔵庫か冷凍庫が目安を超えた日の数。 */
  readonly tempOverDays: number;
  /** 項目ごとに、確かめなかった日の数 (0 の項目は載せない・`HYGIENE_CHECKS` の並び)。 */
  readonly missed: readonly { readonly label: string; readonly days: number }[];
}

/**
 * 記録を月ごとに畳む (新しい月から)。日付が読めない記録は月に入れず、数だけ返す ——
 * 黙って落とすと、振り返りの数が記録より少ないことに気付けない。
 */
export function hygieneMonthReview(rows: readonly Readonly<Record<string, unknown>>[]): { months: readonly HygieneMonth[]; unreadable: number } {
  const byMonth = new Map<string, { days: Set<string>; over: Set<string>; missed: Map<string, Set<string>> }>();
  let unreadable = 0;
  for (const r of rows) {
    if (!isCalendarDate(r.date)) {
      unreadable += 1;
      continue;
    }
    const day = r.date;
    const month = day.slice(0, 7);
    const m = byMonth.get(month) ?? { days: new Set<string>(), over: new Set<string>(), missed: new Map<string, Set<string>>() };
    byMonth.set(month, m);
    m.days.add(day);
    const f = hygieneFindings(r);
    if (f.fridgeOver || f.freezerOver) m.over.add(day);
    for (const label of f.missedChecks) {
      const set = m.missed.get(label) ?? new Set<string>();
      m.missed.set(label, set);
      set.add(day);
    }
  }
  const months = [...byMonth.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, m]) => ({
      month,
      days: m.days.size,
      tempOverDays: m.over.size,
      missed: HYGIENE_CHECKS.flatMap((c) => {
        const set = m.missed.get(c.label);
        return set === undefined ? [] : [{ label: c.label, days: set.size }];
      }),
    }));
  return { months, unreadable };
}

/** 記録用紙の 1 行 (その日の記録 1 件。記録の無い日は手で書くための空の行)。 */
export interface HygieneSheetRow {
  /** `YYYY-MM-DD`。 */
  readonly date: string;
  /** 冷蔵庫・冷凍庫の欄に刷る字 (`12 ※` = 目安を超えた・空 = 測っていない / 記録の無い日)。 */
  readonly fridge: string;
  readonly freezer: string;
  /** 項目ごとの印 (`HYGIENE_CHECKS` の並び): ○ = 確かめた・× = 確かめなかった・空 = 記録に欄が無い / 記録の無い日。 */
  readonly marks: readonly string[];
  readonly note: string;
  /** その日の記録が在るか (無ければ手で書く行)。 */
  readonly recorded: boolean;
}

/** 印刷する記録用紙の月 (読めない月は `null` —— 値を作らない)。 */
export function hygieneSheet(month: unknown, rows: readonly Readonly<Record<string, unknown>>[]): readonly HygieneSheetRow[] | null {
  if (!isCalendarMonth(month)) return null;
  const temp = (v: unknown, over: boolean): string => {
    const n = storedNumber(v);
    return n === null ? '' : `${n}${over ? ' ※' : ''}`;
  };
  const out: HygieneSheetRow[] = [];
  for (let day = 1; day <= 31; day += 1) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    if (!isCalendarDate(date)) break;
    const mine = rows.filter((r) => r.date === date);
    if (mine.length === 0) {
      out.push({ date, fridge: '', freezer: '', marks: HYGIENE_CHECKS.map(() => ''), note: '', recorded: false });
      continue;
    }
    for (const r of mine) {
      const f = hygieneFindings(r);
      out.push({
        date,
        fridge: temp(r.fridgeC, f.fridgeOver),
        freezer: temp(r.freezerC, f.freezerOver),
        marks: HYGIENE_CHECKS.map((c) => (r[c.key] === true ? '○' : r[c.key] === false ? '×' : '')),
        note: typeof r.note === 'string' ? r.note : '',
        recorded: true,
      });
    }
  }
  return out;
}

// ── 許可・届出の期限 ───────────────────────────────────────────

/** 許可・届出・資格 1 つ。 */
export interface FoodPermit extends Record<string, unknown> {
  readonly name: string;
  /** 有効期限 (`YYYY-MM-DD`・期限の無い物は無い)。 */
  readonly expiresOn?: string;
  readonly note?: string;
}

export function parseFoodPermit(input: { name?: unknown; expiresOn?: unknown; note?: unknown }): FoodPermit {
  const name = readName(input.name, '許可・届出の名前');
  const out: Record<string, unknown> = { name };
  const exp = typeof input.expiresOn === 'string' ? input.expiresOn.trim() : '';
  if (exp !== '') {
    if (!isCalendarDate(exp)) throw new Error('有効期限は YYYY-MM-DD 形式で入力してください (期限が無ければ空欄)');
    out.expiresOn = exp;
  }
  const note = readNote(input.note);
  if (note !== undefined) out.note = note;
  return out as FoodPermit;
}

export type PermitState = 'expired' | 'soon' | 'ok' | 'no-expiry' | 'unreadable';

/** 期限の状態と、残りの日数 (期限の無い・読めない物は null)。 */
export function permitState(row: Readonly<Record<string, unknown>>, today: string): { readonly state: PermitState; readonly daysLeft: number | null } {
  if (row.expiresOn === undefined) return { state: 'no-expiry', daysLeft: null };
  const days = isoDaysBetween(today, row.expiresOn);
  if (days === null || !isCalendarDate(row.expiresOn)) return { state: 'unreadable', daysLeft: null };
  if (days < 0) return { state: 'expired', daysLeft: days };
  return { state: days <= PERMIT_SOON_DAYS ? 'soon' : 'ok', daysLeft: days };
}

/**
 * 残りの日数を 1 文にする (許可・届出の一覧と、ホームの「今やること」が読む 1 つ)。
 *
 * **期限の日は「あと 0 日」ではなく「今日まで」と言う** (2026-12-14)。期限の日 (`expiresOn`) は
 * まだ有効な最後の日なので、その日に「あと 0 日です」と出すと、もう切れたのか今日まで使えるのかが
 * 読めない。期限のカレンダー (`deadlineDaysText` の「今日が期限です」) と同じ向きにそろえる。
 * それまでは画面と「今やること」が 0 の境目を別々に書いており、どちらも「あと 0 日」と出していた
 * (変異検査が `< 0` と `<= 0` を見分けられなかったのは、その境目を誰も確かめていなかったため)。
 */
export function permitDaysText(daysLeft: number): string {
  // 日数が読めなければ「あと NaN 日」と刷らずにそう言う (`deadlineDaysText` と同じ床)。
  if (!Number.isInteger(daysLeft)) return '期限までの日数が読めません';
  if (daysLeft < 0) return `期限を ${-daysLeft} 日過ぎています`;
  return daysLeft === 0 ? '期限は今日までです' : `期限まで あと ${daysLeft} 日です`;
}

/** ホームの「今やること」へ出す、許可・届出の期限の知らせ (いちばん急ぐ 1 件と、ほかの件数)。 */
export interface FoodPermitAlert {
  /** 期限を過ぎていれば now、{@link PERMIT_SOON_DAYS} 日以内なら soon。 */
  readonly level: 'now' | 'soon';
  readonly name: string;
  /** 残りの日数 (過ぎていれば負)。 */
  readonly daysLeft: number;
  /** 同じく知らせる段に入っている、ほかの許可の件数。 */
  readonly others: number;
}

/** 知らせる段に入った許可を選ぶ。期限の無い・読めない行は数えない。無ければ null。 */
export function foodPermitAlert(rows: readonly Readonly<Record<string, unknown>>[], today: string): FoodPermitAlert | null {
  const hits: { name: string; daysLeft: number }[] = [];
  for (const r of rows) {
    const st = permitState(r, today);
    if ((st.state === 'expired' || st.state === 'soon') && st.daysLeft !== null) {
      hits.push({ name: typeof r.name === 'string' ? r.name : '(名前が読めません)', daysLeft: st.daysLeft });
    }
  }
  if (hits.length === 0) return null;
  const first = hits.reduce((a, b) => (b.daysLeft < a.daysLeft ? b : a));
  return { level: first.daysLeft < 0 ? 'now' : 'soon', name: first.name, daysLeft: first.daysLeft, others: hits.length - 1 };
}

// ── 食品表示 (アレルギー表示) ───────────────────────────────────

/**
 * アレルギー表示の品目 (2026-12-15 · 利用者の依頼「進めて」)。**どの品目が義務か推奨かは、確証済みの事実
 * (`complianceKnowledge.ts` の `legal-food-allergen-labeling`) の文と同じ** —— 検査が品目ごとに突き合わせるので、
 * 制度が変わって事実を直したのにここだけ古い、という形にならない。
 */
export const ALLERGENS_REQUIRED: readonly string[] = Object.freeze([
  'えび', 'かに', 'くるみ', '小麦', 'そば', '卵', '乳', '落花生（ピーナッツ）', 'カシューナッツ',
]);
export const ALLERGENS_RECOMMENDED: readonly string[] = Object.freeze([
  'アーモンド', 'あわび', 'いか', 'いくら', 'オレンジ', 'キウイフルーツ', '牛肉', 'ごま', 'さけ', 'さば',
  '大豆', '鶏肉', 'バナナ', 'ピスタチオ', '豚肉', 'マカダミアナッツ', 'もも', 'やまいも', 'りんご', 'ゼラチン',
]);

export interface AllergenCheck {
  /** 選んだ物のうち、表示が義務の物 (表の並び順)。 */
  readonly required: readonly string[];
  /** 選んだ物のうち、表示が推奨の物 (表の並び順)。 */
  readonly recommended: readonly string[];
  /** 表の外の名前 (読めない選択。黙って捨てずに返す)。 */
  readonly unknown: readonly string[];
}

/** 使っている原材料 (品目名) を、表示が義務の物・推奨の物に分ける。並びは表の順で、重ねて選んでも 1 回。 */
export function classifyAllergens(chosen: readonly string[]): AllergenCheck {
  const set = new Set(chosen);
  return {
    required: ALLERGENS_REQUIRED.filter((a) => set.has(a)),
    recommended: ALLERGENS_RECOMMENDED.filter((a) => set.has(a)),
    unknown: [...set].filter((a) => !ALLERGENS_REQUIRED.includes(a) && !ALLERGENS_RECOMMENDED.includes(a)),
  };
}

/**
 * 保管したレシピの「使っているアレルギーの原材料」を読む。欄が無ければ null (記録していない)。
 * 配列なら一覧に在る名前だけを表の順に返す (読めない要素は落とす —— 一覧に無い名前を表示の判断に使わない)。
 */
export function storedAllergens(row: Readonly<Record<string, unknown>>): AllergenCheck | null {
  if (!Object.hasOwn(row, 'allergens')) return null;
  const v = row.allergens;
  if (!Array.isArray(v)) return null;
  const names = v.filter((x): x is string => typeof x === 'string');
  const c = classifyAllergens(names);
  return { required: c.required, recommended: c.recommended, unknown: c.unknown };
}

// ── 食材の仕入れ記録 ───────────────────────────────────────────

/**
 * 食材の仕入れ 1 回 (2026-12-15 · 利用者の依頼「推奨案で進めて」)。仕入れた日・食材・量・金額・仕入れ先。
 * レシピ原価の材料の「仕入れ値」「仕入れた量」へ写せる (同じ数字を 2 回書かない)。量の単位は利用者が決める
 * (レシピの「使う量」と同じ単位で入れる —— アプリは単位を換算しない)。
 */
export interface FoodPurchase extends Record<string, unknown> {
  /** 仕入れた日 (`YYYY-MM-DD`)。 */
  readonly date: string;
  /** 食材の名前 (レシピの材料の名前と同じ綴りなら写せる)。 */
  readonly item: string;
  /** 仕入れた量。 */
  readonly qty: number;
  /** 量の単位 (g・ml・個など・任意)。 */
  readonly unit?: string;
  /** 払った金額 (円)。 */
  readonly cost: number;
  readonly supplier?: string;
  readonly note?: string;
}

export function parseFoodPurchase(input: {
  date?: unknown;
  item?: unknown;
  qty?: unknown;
  unit?: unknown;
  cost?: unknown;
  supplier?: unknown;
  note?: unknown;
}, itemLabel = '食材の名前'): FoodPurchase {
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  if (!isCalendarDate(date)) throw new Error('仕入れた日は YYYY-MM-DD 形式で入力してください');
  const item = readName(input.item, itemLabel);
  const qty = readPositive(input.qty, '仕入れた量', MAX_FOOD_AMOUNT);
  const cost = readNonNegative(input.cost, '金額', MAX_FOOD_YEN);
  const out: Record<string, unknown> = { date, item, qty, cost };
  const unit = typeof input.unit === 'string' ? input.unit.trim() : '';
  if (unit !== '') {
    if (moreThanChars(unit, MAX_FOOD_UNIT_CHARS)) throw new Error(`単位は ${MAX_FOOD_UNIT_CHARS} 文字以内で入力してください`);
    out.unit = unit;
  }
  const supplier = typeof input.supplier === 'string' ? input.supplier.trim() : '';
  if (supplier !== '') out.supplier = readName(supplier, '仕入れ先');
  const note = readNote(input.note);
  if (note !== undefined) out.note = note;
  return out as FoodPurchase;
}

/** 単位の欄の天井 (g・kg・ml・個・袋 などの短い語)。 */
export const MAX_FOOD_UNIT_CHARS = 10;

/**
 * 食材の名前で、いちばん新しい仕入れを探す (日付の新しい順・同じ日なら後に並ぶ記録)。名前は前後の空白だけ落として
 * 書いたとおりに比べる (「鶏もも」と「鶏肉」を同じ食材と見なす判断はしない)。読めない行は飛ばす。無ければ null。
 */
export function latestPurchaseOf(
  item: string,
  rows: readonly Readonly<Record<string, unknown>>[],
): { readonly cost: number; readonly qty: number; readonly date: string; readonly unit?: string } | null {
  const want = item.trim();
  if (want === '') return null;
  let best: { cost: number; qty: number; date: string; unit?: string } | null = null;
  for (const r of rows) {
    if (typeof r.item !== 'string' || r.item.trim() !== want) continue;
    if (!isCalendarDate(r.date)) continue;
    const cost = storedNumber(r.cost);
    const qty = storedNumber(r.qty);
    if (cost === null || qty === null || cost < 0 || qty <= 0) continue;
    if (best === null || String(r.date) >= best.date) {
      best = { cost, qty, date: String(r.date), ...(typeof r.unit === 'string' ? { unit: r.unit } : {}) };
    }
  }
  return best;
}

/** 月ごとの仕入れの合計 (`YYYY-MM` の新しい順)。読めない行は数えず、その件数を返す。 */
export function purchaseMonthTotals(rows: readonly Readonly<Record<string, unknown>>[]): {
  readonly months: readonly { readonly month: string; readonly total: number; readonly count: number }[];
  readonly unreadable: number;
} {
  const map = new Map<string, { total: number; count: number }>();
  let unreadable = 0;
  for (const r of rows) {
    const cost = storedNumber(r.cost);
    if (!isCalendarDate(r.date) || cost === null || cost < 0) {
      unreadable += 1;
      continue;
    }
    const month = String(r.date).slice(0, 7);
    const cur = map.get(month) ?? { total: 0, count: 0 };
    map.set(month, { total: cur.total + cost, count: cur.count + 1 });
  }
  const months = [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, v]) => ({ month, ...v }));
  return { months, unreadable };
}
