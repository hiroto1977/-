/**
 * 消費税の欄を端末に残す・読む (localStorage の `servicehub.consumptionInputs.v1` ただ 1 キー · 2026-12-18)。
 *
 * ## なぜ在るか
 *
 * 経営サマリーの「消費税の概算」と税務ページの消費税 (⑩ / ⑩-3) は、売上・仕入・軽減 8%・
 * インボイスの無い仕入など 10 前後の欄を持つ。2026-12-18 まで画面を開き直すと全部が初めの値へ戻り、
 * 利用者は同じ数字を毎回打ち直していた。
 *
 * ## 何を残すか
 *
 * 画面ごとに 1 つの節 (`summary` = 経営サマリーのカードの消費税 / `taxPage` = 税務ページ)。2 つの画面は
 * 欄の意味が違う (カードの空欄は「事業の売上をそのまま使う」・税務ページは見本の値が入っている) ので、
 * 値は共有しない。
 * 同じカードの法人税の欄 (資本金・従業員数・繰越欠損金) も 3 つ目の節 `corporate` として残す (2026-12-19)。
 * 消費税の欄とは「入力を消す」を分ける —— どちらか一方だけを消したいことがあるので。
 *
 * - 金額の欄は**打った文字列のまま**残す (読めない値も、画面が欄の下で理由を言えるように)。
 *   1 欄 `MAX_SAVED_FIELD_CHARS` 字まで —— 超える値・文字列でない値は残さない (その欄は初めの値に戻る)。
 * - 選ぶ欄は**選べる値のどれか**だけを受ける (知らない値は初めの値に戻る)。
 * - 中身は売上・仕入の額と選択だけで、名前も記録も入らない。外へは 1 バイトも送らない。
 *   バックアップには入らない (入れ直せば戻る数字なので)。「すべてのデータを削除」で消える。
 *   各画面の「入力を消す」でも、その画面の節だけが消える。
 *
 * - 書く: `localWrite` の入口を通す (容量超過・書き込み禁止を成否で返す。**投げない**)。
 * - 読む: `sanitizeConsumptionInputs` を通った物だけ。保存領域そのものが読めないときは理由を返す (画面が言う)。
 */
import { moreThanChars } from '../../shared/inputCeiling';
import { invoiceRateOptions } from './standardTaxCard';
import { readLocalJson, writeLocalJson, type LocalWriteResult } from './localWrite';

export const CONSUMPTION_INPUTS_KEY = 'servicehub.consumptionInputs.v1';

/** 金額の欄 1 つに残す長さの上限 (文字)。どの金額も桁区切りと単位語を含めてこれに収まる。 */
export const MAX_SAVED_FIELD_CHARS = 32;

/** 簡易課税の事業区分 (`SimplifiedBusinessType` と同じ 6 つ)。 */
const BIZ_TYPES = ['wholesale', 'retail', 'manufacturing', 'other', 'service', 'real-estate'] as const;

/** 欄の種類: 金額 (打った文字列) か、選べる値の一覧。 */
type FieldSpec = 'amount' | readonly string[];

/** インボイスの無い仕入で引ける割合の選択肢 (段の表から組む —— 写さない)。 */
function rateKeys(): readonly string[] {
  return invoiceRateOptions().map((o) => o.key);
}

/** 経営サマリーのカードの欄。鍵の名前は画面の状態の名前に揃える。 */
export const SUMMARY_FIELDS = {
  sales: 'amount',
  purchases: 'amount',
  reducedSales: 'amount',
  reducedPurchases: 'amount',
  exemptSales: 'amount',
  exportSales: 'amount',
  uninvoiced: 'amount',
  exemptOnly: 'amount',
  common: 'amount',
  bizType: BIZ_TYPES,
  kind: ['unknown', 'sole-proprietor', 'corporation'],
  uninvoicedRate: 'rate',
  creditMethod: ['proportional', 'itemized'],
} as const;

/** 経営サマリーのカードの法人税の欄 (2026-12-19)。空欄は「既定に倒す」(画面の読み取りが持つ)。 */
export const CORPORATE_FIELDS = {
  capital: 'amount',
  employees: 'amount',
  carryforwardLoss: 'amount',
} as const;

/** 税務ページ (⑩ / ⑩-3) の欄。 */
export const TAX_PAGE_FIELDS = {
  sales: 'amount',
  reducedSales: 'amount',
  purchases: 'amount',
  reducedPurchases: 'amount',
  uninvoiced: 'amount',
  exemptSales: 'amount',
  exportSales: 'amount',
  taxableOnly: 'amount',
  exemptOnly: 'amount',
  common: 'amount',
  bizType: BIZ_TYPES,
  uninvoicedRate: 'rate',
} as const;

export type ConsumptionSection = 'summary' | 'taxPage' | 'corporate';
export type SummaryInputs = Partial<Record<keyof typeof SUMMARY_FIELDS, string>>;
export type TaxPageInputs = Partial<Record<keyof typeof TAX_PAGE_FIELDS, string>>;
export type CorporateInputs = Partial<Record<keyof typeof CORPORATE_FIELDS, string>>;

export interface ConsumptionInputs {
  readonly summary: SummaryInputs;
  readonly taxPage: TaxPageInputs;
  readonly corporate: CorporateInputs;
}

const SECTION_FIELDS: Readonly<Record<ConsumptionSection, Readonly<Record<string, FieldSpec | 'rate'>>>> = {
  summary: SUMMARY_FIELDS,
  taxPage: TAX_PAGE_FIELDS,
  corporate: CORPORATE_FIELDS,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 1 つの欄を受けるか。金額は長さだけを見る (中身の読みは画面の欄の関門が持つ)。 */
function acceptField(spec: FieldSpec | 'rate', v: unknown): v is string {
  if (typeof v !== 'string') return false;
  if (spec === 'amount') return !moreThanChars(v, MAX_SAVED_FIELD_CHARS);
  const allowed = spec === 'rate' ? rateKeys() : spec;
  return allowed.includes(v);
}

function sanitizeSection(section: ConsumptionSection, raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isPlainObject(raw)) return out;
  for (const [key, spec] of Object.entries(SECTION_FIELDS[section])) {
    if (!Object.hasOwn(raw, key)) continue;
    const v = raw[key];
    if (acceptField(spec, v)) out[key] = v;
  }
  return out;
}

/** 保存値を、知っている欄だけ・受けられる値だけにする。何も無ければ空の節が 3 つ。 */
export function sanitizeConsumptionInputs(raw: unknown): ConsumptionInputs {
  const obj = isPlainObject(raw) ? raw : {};
  return {
    summary: sanitizeSection('summary', obj.summary),
    taxPage: sanitizeSection('taxPage', obj.taxPage),
    corporate: sanitizeSection('corporate', obj.corporate),
  };
}

export interface LoadedConsumptionInputs {
  readonly inputs: ConsumptionInputs;
  /** 保存領域を読めなかった理由 (読めたときは `null`)。 */
  readonly note: string | null;
}

export function loadConsumptionInputs(): LoadedConsumptionInputs {
  const r = readLocalJson(CONSUMPTION_INPUTS_KEY, sanitizeConsumptionInputs);
  return { inputs: r.value, note: r.readable ? null : r.message };
}

/**
 * 1 つの節だけを書き換える (他の節は今の保存値のまま残す)。
 * `values` が空なら、その節を消す (「入力を消す」)。
 */
export function saveConsumptionSection(section: ConsumptionSection, values: Readonly<Record<string, string>>): LocalWriteResult {
  const current = loadConsumptionInputs().inputs;
  const next: ConsumptionInputs = { ...current, [section]: sanitizeSection(section, values) };
  return writeLocalJson(CONSUMPTION_INPUTS_KEY, next);
}
