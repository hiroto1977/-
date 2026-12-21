/** @vitest-environment jsdom */
/**
 * **税務ページの ⑭ 国民年金保険料** (2026-12-19 · 利用者の依頼「終わったらマージして進めて」)。
 *
 * `taxNationalPension.ts` は 2026-12-19 まで画面から呼ばれておらず、月額も令和7年度のままだった。
 * 令和8年度 (17,920 円) へ直し、⑬ 国民健康保険料の隣に置いた。
 *
 * 見る物 (実物の画面を描いて打つ):
 *   - 既定 (免除なし・12 か月) は 17,920 × 12 = 215,040 円
 *   - 一部免除の 1 か月の額は日本年金機構の公表額 (令和8年度 半額免除 8,960 円)
 *   - 付加保険料の印で 400 円 × 月数が足される
 *   - 月数が 1〜12 の整数でなければ計算せずに理由を言う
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
const section = (): string => container.querySelector('[data-tax-np]')?.textContent ?? '';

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
  await waitForText(text, '⑭ 国民年金保険料の試算');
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

/** ⑭ の中の `<Stat label=…>` の値。 */
function stat(label: string): string {
  const scope = container.querySelector('[data-tax-np]');
  if (!scope) throw new Error('⑭ の結果が無い');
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

async function chooseExemption(value: string): Promise<void> {
  const label = Array.from(container.querySelectorAll('label')).find((l) => (l.textContent ?? '').startsWith('免除の区分'));
  const el = label?.querySelector('select');
  if (!el) throw new Error('免除の区分の欄が無い');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('税務ページ ⑭ 国民年金保険料', () => {
  it('既定 (免除なし・12 か月) は 17,920 × 12 = 215,040 円', async () => {
    await mount();
    expect(stat('定額保険料')).toBe(jpy(215_040));
    expect(stat('付加保険料')).toBe(jpy(0));
    expect(stat('国民年金保険料 (合計)')).toBe(jpy(215_040));
    expect(section()).toContain(`1 か月 ${jpy(17_920)} × 12 か月`);
  });

  it('半額免除の 1 か月は 8,960 円 (令和8年度の公表額)', async () => {
    await mount();
    await chooseExemption('half');
    await waitForText(section, jpy(107_520));
    expect(section()).toContain(`1 か月 ${jpy(8_960)}`);
  });

  it('付加保険料の印で 400 円 × 月数が足される', async () => {
    await mount();
    await type('納める月数 (か月)', '6');
    const box = Array.from(container.querySelectorAll('label'))
      .find((l) => (l.textContent ?? '').includes('付加保険料も納める'))
      ?.querySelector('input');
    if (!box) throw new Error('付加保険料の印が無い');
    await act(async () => {
      box.click();
    });
    // 17,920 × 6 = 107,520 + 400 × 6 = 2,400
    await waitForText(section, jpy(109_920));
    expect(stat('付加保険料')).toBe(jpy(2_400));
  });

  it('★ 免除なしなら前納 (まとめ払い) の表が 6 行出る・免除があれば出さない (2026-12-21)', async () => {
    await mount();
    const rows = () => Array.from(container.querySelectorAll('[data-tax-np-prepay-row]')).map((r) => r.textContent ?? '');
    expect(rows()).toHaveLength(6);
    expect(rows()[2]).toContain('1 年');
    expect(rows()[2]).toContain(jpy(211_220));
    expect(rows()[2]).toContain(jpy(3_820));
    expect(rows()[5]).toContain(jpy(417_150));
    expect(container.querySelector('[data-tax-np-prepay]')?.textContent).toContain(`毎月 ${jpy(60)} 安くなります`);
    await chooseExemption('half');
    await waitForText(() => container.querySelector('[data-tax-np]')?.textContent ?? '', jpy(8_960 * 12));
    expect(container.querySelector('[data-tax-np-prepay]')).toBeNull();
  });

  it('月数が 13 なら計算せずに理由を言う', async () => {
    await mount();
    await type('納める月数 (か月)', '13');
    await waitForText(text, '納める月数は 1 から 12 の整数で入力してください。');
    expect(container.querySelector('[data-tax-np-refused]')?.textContent).toContain('保険料は計算していません');
    expect(container.querySelector('[data-tax-np]')).toBeNull();
  });
});
