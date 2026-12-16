/** @vitest-environment jsdom */
/**
 * 品の原価と仕入れの画面 (2026-12-16)。食品の画面の「レシピ原価」「食材の仕入れ」と同じ面・同じ記録を、
 * 業種に依らない言葉で出す。実物の画面を描き、実際に打って押して、保管層へ入って一覧に出ることを見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement, type FunctionComponent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ProductCostPage } from '../ProductCostPage';
import { FoodPage } from '../FoodPage';
import { PRODUCT_COST_VIEWS } from '../../data/screenViews';
import { navigateTo, _resetNavigationIntentForTests } from '../../navigate';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { FOOD_PURCHASES_COLLECTION, FOOD_RECIPES_COLLECTION } from '../../data/foodBusiness';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil, waitForElement, waitForText } from '../../__tests__/jsdomWait';
import { localIsoDate } from '../../../shared/localDate';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  _resetNavigationIntentForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

async function unmount(): Promise<void> {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
}

afterEach(async () => {
  await unmount();
  container.remove();
});

async function mount(page: FunctionComponent = ProductCostPage, ready = '[data-cost-views]'): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(page)));
  await waitForElement(() => container.querySelector(ready), '画面の面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const text = (): string => container.textContent ?? '';
const pressed = (): string | null => q('[data-cost-view][aria-pressed="true"]')?.getAttribute('data-cost-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-cost-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-cost-panel') ?? '');

async function click(el: HTMLElement | null, label: string): Promise<void> {
  if (el === null) throw new Error(`${label} が無い`);
  await act(async () => el.click());
}

/** React の制御された欄へ打つ (値の tracker を通すため prototype の setter → input)。 */
function typeInto(label: string, value: string): void {
  const el = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (el === null) throw new Error(`欄「${label}」が無い`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function addProduct(name: string): Promise<void> {
  await act(async () => {
    typeInto('品名', name);
    typeInto('売値', '1000');
    typeInto('1 回でできる数', '1');
    typeInto('材料 1 の名前', '革');
    typeInto('材料 1 の仕入れ値', '3000');
    typeInto('材料 1 の仕入れた量', '10');
    typeInto('材料 1 の使う量', '1');
  });
  await click(q('[data-food-add-recipe]'), '品を記録するボタン');
  await waitForElement(() => q('[data-food-recipe-cost]'), '品の原価');
}

describe('品の原価と仕入れ —— 2 つの面', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は品の原価だけが見える', async () => {
    await mount();
    expect(Array.from(container.querySelectorAll('[data-cost-view]')).map((b) => b.textContent)).toEqual(PRODUCT_COST_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('cost');
    expect(shownPanels()).toEqual(['cost']);
    await click(q('[data-cost-view="purchases"]'), '仕入れの面のボタン');
    expect(pressed()).toBe('purchases');
    expect(shownPanels()).toEqual(['purchases']);
  });

  it('面を名指して開ける・知らない面は既定へ', async () => {
    navigateTo('product-cost', { view: 'purchases' });
    await mount();
    expect(pressed()).toBe('purchases');
    await unmount();
    navigateTo('product-cost', { view: 'nope' });
    await mount();
    expect(pressed()).toBe('cost');
  });

  it('★ 節の題名と欄は業種に依らない言葉で、食品に固有の物 (レシピ・食材・アレルギー) を出さない', async () => {
    await mount();
    const t = text();
    for (const title of ['品の原価 (1 個あたりの原価・原価率)', '品の原価を記録する', '仕入れの記録 (材料・部品・商品)', '仕入れを足す']) expect(t).toContain(title);
    expect(q('[data-food-recipe-allergens]')).toBeNull();
    expect(container.querySelector('input[aria-label="仕入れた品"]')).not.toBeNull();
    expect(container.querySelector('input[aria-label="仕入れた食材"]')).toBeNull();
    // 画面の案内文 (先頭の 1 文) だけが食品の画面を名指す。面の中には食品の言葉が無い。
    for (const panel of container.querySelectorAll('[data-cost-panel]')) {
      const body = panel.textContent ?? '';
      for (const word of ['レシピ', '食材', 'アレルギー', '何食']) expect(body, word).not.toContain(word);
    }
  });

  it('対照: 食品の画面は今までどおり食品の言葉で、アレルギーの欄を出す', async () => {
    await mount(FoodPage, '[data-food-views]');
    expect(text()).toContain('レシピ原価 (1 個あたりの原価・原価率)');
    expect(text()).toContain('何個 (何食)');
    expect(q('[data-food-recipe-allergens]')).not.toBeNull();
    expect(container.querySelector('input[aria-label="仕入れた食材"]')).not.toBeNull();
    expect(container.querySelector('input[aria-label="仕入れた品"]')).toBeNull();
  });
});

describe('品の原価', () => {
  it('★ 品を記録すると原価・原価率・粗利が出て、記録にアレルギーの欄を持たない', async () => {
    await mount();
    await addProduct('革の小銭入れ');
    expect(q('[data-food-recipe-cost]')!.textContent).toContain('原価率 30.0%');
    expect(q('[data-food-recipe-cost]')!.textContent).toContain('粗利 ¥700');
    expect(q('[data-food-recipe-allergen-line]')).toBeNull();
    const stored = await getRecordStore().list(FOOD_RECIPES_COLLECTION);
    expect(stored.map((r) => r.data)).toEqual([
      { name: '革の小銭入れ', price: 1000, yields: 1, ingredients: [{ name: '革', cost: 3000, purchased: 10, used: 1 }] },
    ]);
    expect(Object.hasOwn(stored[0]!.data, 'allergens')).toBe(false);
  });

  it('対照: 食品の画面で記録した品は、アレルギーの欄を持つ (印なしでも「記録した」と残る)', async () => {
    await mount(FoodPage, '[data-food-views]');
    await addProduct('鮭弁当');
    const stored = await getRecordStore().list(FOOD_RECIPES_COLLECTION);
    expect(stored[0]!.data.allergens).toEqual([]);
    expect(q('[data-food-recipe-allergen-line]')!.textContent).toBe('アレルギーの原材料: 印なし');
  });

  it('★ ここで入れた品は食品の画面にも出る (同じ記録)。アレルギーは「記録していない」ので何も言わない', async () => {
    await mount();
    await addProduct('革の小銭入れ');
    await unmount();
    _resetCollectionSubscribersForTests();
    await mount(FoodPage, '[data-food-views]');
    const row = await waitForElement(() => q('[data-food-recipe-row]'), '食品の画面の品の行');
    expect(row.textContent).toContain('革の小銭入れ');
    expect(row.textContent).toContain('原価率 30.0%');
    expect(q('[data-food-recipe-allergen-line]')).toBeNull();
  });

  it('材料が 1 つも無ければ断り、保管しない', async () => {
    await mount();
    await act(async () => {
      typeInto('品名', '小銭入れ');
      typeInto('売値', '1000');
    });
    await click(q('[data-food-add-recipe]'), '品を記録するボタン');
    await waitForText(text, '材料を 1 つ以上入力してください');
    expect(await getRecordStore().list(FOOD_RECIPES_COLLECTION)).toEqual([]);
  });
});

describe('仕入れの記録', () => {
  async function openPurchases(): Promise<void> {
    navigateTo('product-cost', { view: 'purchases' });
    await mount();
  }

  it('★ 仕入れを記録すると一覧と月の合計に出る', async () => {
    await openPurchases();
    const today = localIsoDate();
    await act(async () => {
      typeInto('仕入れた品', '革');
      typeInto('仕入れた量', '10');
      typeInto('量の単位', '枚');
      typeInto('仕入れの金額', '3,000');
      typeInto('仕入れ先', '革問屋');
    });
    await click(q('[data-food-add-purchase]'), '仕入れを記録するボタン');
    const row = await waitForElement(() => q('[data-food-purchase-row]'), '仕入れの行');
    expect(row.textContent).toContain('革');
    expect(row.textContent).toContain('10枚');
    expect(row.textContent).toContain('¥3,000');
    expect(q('[data-food-purchase-saved]')!.textContent).toBe('「革」の仕入れを記録しました。');
    expect(q(`[data-food-purchase-month="${today.slice(0, 7)}"]`)!.textContent).toContain('¥3,000 (1 件)');
    const stored = await getRecordStore().list(FOOD_PURCHASES_COLLECTION);
    expect(stored.map((r) => r.data)).toEqual([{ date: today, item: '革', qty: 10, cost: 3000, unit: '枚', supplier: '革問屋' }]);
  });

  it('★ 名前が空なら「品の名前」と言って断る (食材と言わない)', async () => {
    await openPurchases();
    await act(async () => {
      typeInto('仕入れた量', '10');
      typeInto('仕入れの金額', '3000');
    });
    await click(q('[data-food-add-purchase]'), '仕入れを記録するボタン');
    const err = await waitForElement(() => q('[data-food-purchase-error]'), '仕入れの断り');
    expect(err.textContent).toBe('品の名前が未入力です');
    expect(await getRecordStore().list(FOOD_PURCHASES_COLLECTION)).toEqual([]);
  });

  it('仕入れの記録は、品の原価の材料へ写せる', async () => {
    await getRecordStore().insert(FOOD_PURCHASES_COLLECTION, { date: '2026-12-10', item: '革', qty: 10, cost: 3000, unit: '枚' });
    await mount();
    await settleUntil(() => q('[data-food-copy-purchase="0"]') !== null, '仕入れから写すボタン');
    await act(async () => typeInto('材料 1 の名前', '革'));
    await click(q('[data-food-copy-purchase="0"]'), '仕入れから写すボタン');
    await waitForElement(() => q('[data-food-copy-note="0"]'), '写した結果の一言');
    expect(q('[data-food-copy-note="0"]')!.textContent).toBe('2026-12-10 の仕入れを写しました (単位: 枚)。');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="材料 1 の仕入れ値"]')!.value).toBe('3000');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="材料 1 の仕入れた量"]')!.value).toBe('10');
  });
});
