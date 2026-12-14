/** @vitest-environment jsdom */
/**
 * **③ 全控除込みの精密試算の欄と内訳を畳む** (2026-12-13 · 利用者の依頼「終わったらマージして進めて」)。
 *
 * 税金の画面の「所得税・住民税」の面は、③ だけでスマホの幅で約 2 枚あった (控除の欄 14 + 選ぶ欄 4 + 計算の内訳)。
 * 額面年収と社会保険料と結果は出したまま、ほかの控除の欄を「ほかの控除を入れる」へ、計算の内訳を「計算の内訳を見る」へ畳む。
 * ここが留めるのは 4 つ:
 *   ① どちらの畳みも既定で閉じている
 *   ② 額面年収・社会保険料・結果 (所得税・住民税・手取り) は畳みの外
 *   ③ 畳んだ欄に ⚠️ / ⛔ が在るときは、畳みを開いて出す (押さないと見えない所に問題を隠さない)
 *   ④ 外に出す欄の名簿 (`PRECISE_VISIBLE_LABELS`) は、実際に畳みの外に在る欄と一致する
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TaxPage, PRECISE_VISIBLE_LABELS } from '../TaxPage';
import { _resetNavigationIntentForTests } from '../../navigate';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement, settleUntil } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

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

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  _resetNavigationIntentForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  container.remove();
});

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(TaxPage)));
  await waitForElement(() => container.querySelector('details[data-tax-more-deductions]'), 'ほかの控除の畳み');
}

const more = (): HTMLDetailsElement => container.querySelector<HTMLDetailsElement>('details[data-tax-more-deductions]')!;
const breakdown = (): HTMLDetailsElement => container.querySelector<HTMLDetailsElement>('details[data-tax-precise-breakdown]')!;

/** ③ の節 (見出しが ③ で始まる section)。 */
function preciseSection(): HTMLElement {
  const h = Array.from(container.querySelectorAll('h2, h3')).find((e) => (e.textContent ?? '').startsWith('③ 全控除込み'));
  const sec = h?.closest('section');
  if (!sec) throw new Error('③ の節が見つからない');
  return sec as HTMLElement;
}

/** `<label>` の自分の文字 (子要素の文字を除く)。 */
const ownText = (l: Element): string =>
  Array.from(l.childNodes)
    .filter((n) => n.nodeType === 3)
    .map((n) => (n.textContent ?? '').trim())
    .join('');

function inputLabelled(prefix: string): HTMLInputElement {
  const l = Array.from(preciseSection().querySelectorAll('label')).find((e) => ownText(e).startsWith(prefix) && e.querySelector('input[type="text"]'));
  const i = l?.querySelector<HTMLInputElement>('input[type="text"]');
  if (!i) throw new Error(`field not found: ${prefix}`);
  return i;
}

function setNative(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('③ 全控除込みの精密試算の畳み', () => {
  it('★ どちらの畳みも既定で閉じており、③ の節の中に在る', async () => {
    await mount();
    expect(more().open).toBe(false);
    expect(breakdown().open).toBe(false);
    expect(preciseSection().contains(more())).toBe(true);
    expect(preciseSection().contains(breakdown())).toBe(true);
    expect(breakdown().textContent).toContain('給与所得控除');
  });

  it('★ 額面年収・社会保険料と結果は畳みの外、ほかの控除の欄は畳みの中', async () => {
    await mount();
    expect(inputLabelled('額面年収 (円)').closest('details')).toBeNull();
    expect(inputLabelled('支払社会保険料').closest('details')).toBeNull();
    expect(inputLabelled('医療費').closest('details[data-tax-more-deductions]')).not.toBeNull();
    expect(inputLabelled('住宅ローン年末残高').closest('details[data-tax-more-deductions]')).not.toBeNull();
    const stat = Array.from(preciseSection().querySelectorAll('*')).find((e) => e.textContent === '手取り (年)');
    expect(stat).toBeDefined();
    expect(stat!.closest('details')).toBeNull();
  });

  it('★ 外に出す欄の名簿は、畳みの外に在る ③ の欄と一致する (関門のラベルは「③ 」+ 欄の名前)', async () => {
    await mount();
    const outside = Array.from(preciseSection().querySelectorAll('label'))
      .filter((l) => l.querySelector('input[type="text"]') && l.closest('details') === null)
      .map((l) => `③ ${ownText(l)}`);
    expect(new Set(outside)).toEqual(new Set(PRECISE_VISIBLE_LABELS));
  });

  it('★ 畳んだ欄に問題が在れば畳みを開き、直しても開いたまま (閉じるのは利用者だけ)', async () => {
    await mount();
    const med = inputLabelled('医療費');
    await act(async () => setNative(med, '-5'));
    await settleUntil(() => more().open, '医療費の問題で畳みが開く');
    await act(async () => setNative(med, '100000'));
    // 直した後の描き直しが済むまで待つ (欄の値が state に届いた印)。
    await settleUntil(() => inputLabelled('医療費').value === '100000', '直した値が欄に残る');
    // ★ 2026-12-14 まで、ここで畳みが閉じていた —— 入力の最中に欄が消える。
    expect(more().open).toBe(true);
    // 利用者が閉じれば閉じる。
    await act(async () => {
      more().open = false;
      more().dispatchEvent(new Event('toggle'));
    });
    expect(more().open).toBe(false);
  });

  it('対照: 外の欄 (額面年収) の問題では畳みを開かない', async () => {
    await mount();
    await act(async () => setNative(inputLabelled('額面年収 (円)'), '-5'));
    await settleUntil(() => container.textContent?.includes('③ 額面年収') ?? false, '額面年収の問題の文');
    expect(more().open).toBe(false);
  });
});
