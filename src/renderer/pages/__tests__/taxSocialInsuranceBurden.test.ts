/** @vitest-environment jsdom */
/**
 * **税務ページの ⑰ 社会保険料を誰が払うか** (2026-12-19 · 利用者の依頼「会社負担分、個人負担分、
 * 個人事業者負担分を個別に整理して動く様にして」)。
 *
 * 見る物 (実物の画面を描いて押す):
 *   - 3 つの合計が並び、ボタンで内訳を切り替えられる
 *   - 合計は ⑬ ⑭ ⑮ の結果と同じ (別に計算していない)
 *   - 上の欄を変えると ⑰ も動く
 *   - 入力が読めなければその立場は理由を言う
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TaxPage } from '../TaxPage';
import { _resetRecordStoreForTests } from '../../data/store';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { jpy } from '../../../shared/formatters';
import { waitForText } from '../../__tests__/jsdomWait';
import { annualSocialInsuranceSplit } from '../../../shared/payroll';

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0-web'),
    listConfigured: () => Promise.resolve([]),
    fetchSnapshot: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    invoke: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    openExternal: () => Promise.resolve(),
    oauthSupported: () => Promise.resolve(false),
    setToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
  };
});

let container: HTMLDivElement;
let root: Root | null = null;

const text = (): string => container.textContent ?? '';
const section = (): string => container.querySelector('[data-tax-burden-totals]')?.parentElement?.textContent ?? '';

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(TaxPage));
  });
  const tab = container.querySelector<HTMLButtonElement>('[data-tax-view="other-income"]');
  if (!tab) throw new Error('「退職金・譲渡・年金ほか」の面のボタンが無い');
  await act(async () => {
    tab.click();
  });
  await waitForText(text, '⑰ 社会保険料を誰が払うか');
}

function byLabel(label: string): HTMLInputElement {
  const found = Array.from(container.querySelectorAll('label')).find((l) => (l.textContent ?? '').trim() === label);
  const input = found?.querySelector('input');
  if (!input) throw new Error(`欄が見つからない: ${label}`);
  return input;
}

async function type(label: string, value: string): Promise<void> {
  const el = byLabel(label);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** ⑮ の中の `<Stat label=…>` の値。 */
function stat(label: string): string {
  const scope = container.querySelector('[data-tax-burden-totals]');
  if (!scope) throw new Error('⑰ の合計が無い');
  const hits = Array.from(scope.querySelectorAll('div')).filter(
    (d) => d.children.length === 2 && d.children[0]!.textContent === label,
  );
  if (hits.length !== 1) throw new Error(`札「${label}」が ${hits.length} 個`);
  return hits[0]!.children[1]!.textContent ?? '';
}

beforeEach(async () => {
  _resetRecordStoreForTests();
  _resetCollectionSubscribersForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('business-hub-data');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container.remove();
});

async function press(key: string): Promise<void> {
  const b = container.querySelector<HTMLButtonElement>(`[data-tax-burden-tab="${key}"]`);
  if (!b) throw new Error(`切り替えのボタンが無い: ${key}`);
  await act(async () => {
    b.click();
  });
}

function rows(): string[] {
  return Array.from(container.querySelectorAll('[data-tax-burden-row]')).map((r) => r.getAttribute('data-tax-burden-row') ?? '');
}

describe('税務ページ ⑰ 社会保険料を誰が払うか', () => {
  it('3 つの合計が並び、⑬ ⑭ ⑮ の結果と同じ', async () => {
    await mount();
    expect(stat('会社負担 (年額)')).toBe(jpy(567_972));
    expect(stat('個人負担 (会社員・役員) (年額)')).toBe(jpy(531_540));
    // 国保 444,700 + 国民年金 215,040
    expect(stat('個人事業者負担 (年額)')).toBe(jpy(659_740));
  });

  it('既定は会社負担の内訳で、ボタンで切り替わる', async () => {
    await mount();
    expect(container.querySelector('[data-tax-burden-tab="company"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(rows()).toContain('労災保険料 (全額)');
    await press('employee');
    expect(container.querySelector('[data-tax-burden-tab="employee"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-tax-burden-tab="company"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(rows()).toEqual(['厚生年金保険料 (半分)', '健康保険料 (半分)', '子ども・子育て支援金 (半分)', '雇用保険料 (本人分)', '合計']);
    expect(section()).toContain('天引き');
    await press('selfEmployed');
    expect(rows()).toContain('国民年金保険料 (定額)');
    expect(rows()).toContain('国民健康保険料 (医療分)');
    expect(section()).toContain(`合計 (月あたり ${jpy(54_978)})`); // 659,740 / 12 = 54,978.3…
  });

  it('上の ⑮ の月給を変えると ⑰ も動く', async () => {
    await mount();
    await type('月給 (報酬月額・円)', '500000');
    const want = annualSocialInsuranceSplit({ monthly: 500_000 });
    await waitForText(section, jpy(want.employer.total));
    expect(stat('会社負担 (年額)')).toBe(jpy(want.employer.total));
    expect(stat('個人負担 (会社員・役員) (年額)')).toBe(jpy(want.employee.total));
  });

  it('⑮ が読めなければ会社負担は理由を言う (個人事業者はそのまま)', async () => {
    await mount();
    await type('賞与の回数 (年・回)', '13');
    await waitForText(text, '⑮ の入力が読めないため、計算していません。');
    expect(stat('会社負担 (年額)')).toBe('計算していません');
    expect(container.querySelector('[data-tax-burden-refused="company"]')).not.toBeNull();
    expect(stat('個人事業者負担 (年額)')).toBe(jpy(659_740));
  });
});
