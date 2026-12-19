/** @vitest-environment jsdom */
/**
 * 消費税の欄を端末に残す (2026-12-18 · `consumptionInputs.ts`)。
 *
 * 見る物:
 *   - 保存値は知っている欄・受けられる値だけを受ける (長すぎる金額・選べない値・文字列でない値は落とす)
 *   - 1 つの画面の節を書いても、もう 1 つの画面の節は残る
 *   - 空の値で書くと、その節が消える (「入力を消す」)
 *   - 保存領域そのものが読めないときは、理由を返す (「値が無い」と混ぜない)
 */
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONSUMPTION_INPUTS_KEY,
  CORPORATE_FIELDS,
  MAX_SAVED_FIELD_CHARS,
  SUMMARY_FIELDS,
  TAX_PAGE_FIELDS,
  loadConsumptionInputs,
  sanitizeConsumptionInputs,
  saveConsumptionSection,
} from '../consumptionInputs';
import { NO_INVOICE_CREDIT_KEY, invoiceRateOptions } from '../standardTaxCard';
import { DAILY_CHECK_REST_KEY } from '../dailyCheckRestStore';
import { readOriginalSource } from '../../../shared/__tests__/originalSource';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(CONSUMPTION_INPUTS_KEY);
});

describe('sanitizeConsumptionInputs', () => {
  it('何も無い・形の違う値は、空の節 3 つ', () => {
    for (const raw of [null, undefined, 42, 'x', [], [1]]) {
      expect(sanitizeConsumptionInputs(raw)).toEqual({ summary: {}, taxPage: {}, corporate: {} });
    }
    expect(sanitizeConsumptionInputs({ summary: [], taxPage: 'x' })).toEqual({ summary: {}, taxPage: {}, corporate: {} });
  });

  it('金額は文字列のまま受ける (読めない値も —— 画面が欄の下で理由を言う)。長さだけを見る', () => {
    const ok = 'x'.repeat(MAX_SAVED_FIELD_CHARS);
    const r = sanitizeConsumptionInputs({ taxPage: { sales: '1,000万', purchases: ok, reducedSales: '' } });
    expect(r.taxPage).toEqual({ sales: '1,000万', purchases: ok, reducedSales: '' });
    // 上限 +1 字は落とす。数・null も落とす。
    const bad = sanitizeConsumptionInputs({ taxPage: { sales: `${ok}x`, purchases: 3_000_000, uninvoiced: null } });
    expect(bad.taxPage).toEqual({});
  });

  it('選ぶ欄は選べる値のどれかだけ', () => {
    const r = sanitizeConsumptionInputs({
      summary: { bizType: 'retail', kind: 'corporation', creditMethod: 'itemized', uninvoicedRate: NO_INVOICE_CREDIT_KEY },
      taxPage: { bizType: 'real-estate', uninvoicedRate: invoiceRateOptions()[0]!.key },
    });
    expect(r.summary).toEqual({ bizType: 'retail', kind: 'corporation', creditMethod: 'itemized', uninvoicedRate: NO_INVOICE_CREDIT_KEY });
    expect(r.taxPage).toEqual({ bizType: 'real-estate', uninvoicedRate: invoiceRateOptions()[0]!.key });
    const bad = sanitizeConsumptionInputs({
      summary: { bizType: 'mining', kind: 'person', creditMethod: 'full', uninvoicedRate: '2099-01-01' },
      taxPage: { bizType: 'Service', uninvoicedRate: 0.7 },
    });
    expect(bad).toEqual({ summary: {}, taxPage: {}, corporate: {} });
  });

  it('知らない欄と、もう 1 つの画面にしか無い欄は落とす', () => {
    // `kind` と `creditMethod` はカードにだけ・`taxableOnly` は税務ページにだけ在る。
    const r = sanitizeConsumptionInputs({
      summary: { taxableOnly: '1', __proto__: { sales: '9' }, extra: '1' },
      taxPage: { kind: 'corporation', creditMethod: 'itemized', sales: '5' },
    });
    expect(r).toEqual({ summary: {}, taxPage: { sales: '5' }, corporate: {} });
  });

  it('欄の一覧: 2 つの画面の欄はそれぞれ金額と選ぶ欄', () => {
    expect(Object.keys(SUMMARY_FIELDS)).toEqual([
      'sales', 'purchases', 'reducedSales', 'reducedPurchases', 'exemptSales', 'exportSales', 'uninvoiced',
      'exemptOnly', 'common', 'bizType', 'kind', 'uninvoicedRate', 'creditMethod',
    ]);
    expect(Object.keys(TAX_PAGE_FIELDS)).toEqual([
      'sales', 'reducedSales', 'purchases', 'reducedPurchases', 'uninvoiced', 'exemptSales', 'exportSales',
      'taxableOnly', 'exemptOnly', 'common', 'bizType', 'uninvoicedRate',
    ]);
  });
});

describe('法人税の欄 (corporate · 2026-12-19)', () => {
  it('3 つの金額の欄だけ・文字列のまま・長さだけを見る。他の節の欄は落とす', () => {
    expect(Object.keys(CORPORATE_FIELDS)).toEqual(['capital', 'employees', 'carryforwardLoss']);
    const r = sanitizeConsumptionInputs({
      corporate: { capital: '1,000万', employees: '12', carryforwardLoss: '', sales: '5', kind: 'corporation' },
    });
    expect(r.corporate).toEqual({ capital: '1,000万', employees: '12', carryforwardLoss: '' });
    const bad = sanitizeConsumptionInputs({ corporate: { capital: 'x'.repeat(MAX_SAVED_FIELD_CHARS + 1), employees: 12 } });
    expect(bad.corporate).toEqual({});
  });

  it('法人税の節を消しても、消費税の節は残る (逆も)', () => {
    saveConsumptionSection('summary', { sales: '7000000' });
    saveConsumptionSection('corporate', { capital: '10000000' });
    saveConsumptionSection('corporate', {});
    expect(loadConsumptionInputs().inputs).toEqual({ summary: { sales: '7000000' }, taxPage: {}, corporate: {} });
    saveConsumptionSection('corporate', { employees: '3' });
    saveConsumptionSection('summary', {});
    expect(loadConsumptionInputs().inputs).toEqual({ summary: {}, taxPage: {}, corporate: { employees: '3' } });
  });
});

describe('loadConsumptionInputs / saveConsumptionSection', () => {
  it('書いた節を読める。もう 1 つの画面の節は残る', () => {
    expect(saveConsumptionSection('taxPage', { sales: '5000000' })).toEqual({ ok: true });
    expect(saveConsumptionSection('summary', { sales: '7000000', kind: 'sole-proprietor' })).toEqual({ ok: true });
    expect(loadConsumptionInputs()).toEqual({
      inputs: { summary: { sales: '7000000', kind: 'sole-proprietor' }, taxPage: { sales: '5000000' }, corporate: {} },
      note: null,
    });
    expect(JSON.parse(localStorage.getItem(CONSUMPTION_INPUTS_KEY)!)).toEqual({
      summary: { sales: '7000000', kind: 'sole-proprietor' },
      taxPage: { sales: '5000000' },
      corporate: {},
    });
  });

  it('書くときも受けられない値は落とす', () => {
    saveConsumptionSection('taxPage', { sales: 'x'.repeat(MAX_SAVED_FIELD_CHARS + 1), bizType: 'nope', purchases: '1' });
    expect(loadConsumptionInputs().inputs.taxPage).toEqual({ purchases: '1' });
  });

  it('空の値で書くと、その節だけが消える (「入力を消す」)', () => {
    saveConsumptionSection('taxPage', { sales: '5000000' });
    saveConsumptionSection('summary', { sales: '7000000' });
    saveConsumptionSection('taxPage', {});
    expect(loadConsumptionInputs().inputs).toEqual({ summary: { sales: '7000000' }, taxPage: {}, corporate: {} });
  });

  it('保存値が JSON でなければ、空として読む (読めてはいるので理由は無い)', () => {
    localStorage.setItem(CONSUMPTION_INPUTS_KEY, '{not json');
    expect(loadConsumptionInputs()).toEqual({ inputs: { summary: {}, taxPage: {}, corporate: {} }, note: null });
  });

  it('保存領域そのものが読めなければ、理由を返す', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const r = loadConsumptionInputs();
    expect(r.inputs).toEqual({ summary: {}, taxPage: {}, corporate: {} });
    expect(r.note).not.toBeNull();
  });

  it('書けなければ成否で返す (投げない)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const r = saveConsumptionSection('taxPage', { sales: '1' });
    expect(r.ok).toBe(false);
  });
});

describe('検査の共通の後片付け', () => {
  it('★ 全検査の setup は 2 つの鍵を消す —— 綴りは実物の定数と一致し、製品のモジュールを import しない', () => {
    const src = readOriginalSource(path.resolve(__dirname, '../../../__tests__/legacyShellSetup.ts'));
    expect(src).toContain(`'${CONSUMPTION_INPUTS_KEY}'`);
    expect(src).toContain(`'${DAILY_CHECK_REST_KEY}'`);
    // import すると全検査の依存になり、変異検査がそのファイルに当てるとき全件を走らせる (2026-12-18)。
    const imports = src.split('\n').filter((l) => /^import\b/.test(l));
    expect(imports).toEqual(["import { afterEach } from 'vitest';"]);
  });
});
