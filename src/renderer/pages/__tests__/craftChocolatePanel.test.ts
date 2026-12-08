/** @vitest-environment jsdom */
/**
 * 水耕栽培の画面の「カカオ・クラフトチョコ」の面 (2026-12-08) —— **実物の record store** (fake-indexeddb) を通して、
 * 押したら保存され・試算が保存した入力から出ること・前提の点検が出ることを見る。
 * 計算そのものは `shared/__tests__/craftChocolate.test.ts` が持つ。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SERVICES } from '../../services';
import { getRecordStore } from '../../data/store';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement, waitForText } from '../../__tests__/jsdomWait';
import {
  CHOCO_INVESTMENTS_COLLECTION,
  CHOCO_PLAN_COLLECTION,
  CHOCO_SIDES_COLLECTION,
  type ChocoSideListRecord,
  type CraftChocolatePlanRecord,
} from '../../data/farmSetup';
import { CRAFT_CHOCOLATE_PLAN_DEFAULTS, CRAFT_CHOCOLATE_PERMITS, SIDE_PRODUCT_SPEC } from '../../../shared/craftChocolate';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

/** React の onChange を発火させる (native setter を通さないと React が拾わない)。 */
function changeValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  const proto = el instanceof HTMLSelectElement ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

let container: HTMLDivElement;
let root: Root | null = null;

const screenText = (): string => container.textContent ?? '';
const one = (selector: string): Element | null => container.querySelector(selector);
const textOf = (selector: string): string => one(selector)?.textContent ?? '';

async function click(el: Element): Promise<void> {
  await act(async () => {
    (el as HTMLElement).click();
  });
}

async function type(el: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    changeValue(el, value);
  });
}

function button(text: string): HTMLButtonElement {
  const b = Array.from(container.querySelectorAll('button')).find((el) => el.textContent === text);
  if (!b) throw new Error(`button "${text}" not found`);
  return b;
}

function input(label: string): HTMLInputElement {
  const el = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!el) throw new Error(`input "${label}" not found`);
  return el;
}

/** ラベルの文から、`GuardedNumber` の入力欄を引く。 */
function guarded(label: string): HTMLInputElement {
  const host = Array.from(container.querySelectorAll('label')).find((l) => (l.textContent ?? '').startsWith(label));
  const el = host?.querySelector('input');
  if (!el) throw new Error(`guarded input "${label}" not found`);
  return el;
}

/** 画面を描く。開いた面は水耕栽培。 */
async function mountPage(): Promise<void> {
  const def = SERVICES.find((s) => s.id === 'hydroponics');
  if (!def) throw new Error('hydroponics service missing');
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(def.page));
  });
  await waitForElement(() => one('[data-farm-views]'), '面を切り替えるボタン');
}

async function unmountPage(): Promise<void> {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
}

/** カカオの面を開き、一覧と試算の欄が保管層から届くまで待つ。 */
async function openChocolate(): Promise<void> {
  await click(one('[data-farm-view="chocolate"]')!);
  await waitForElement(() => one('[data-choco-sides]'), '生鮮・副産物の一覧');
  await waitForElement(() => one('[data-choco-investments]'), '初期投資の一覧');
  await waitForText(screenText, '保存して試算する');
}

async function stored<T extends Record<string, unknown>>(collection: string): Promise<readonly T[]> {
  return (await getRecordStore().list<T>(collection)).map((r) => r.data);
}

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await unmountPage();
  document.body.removeChild(container);
});

describe('カカオ・クラフトチョコの面', () => {
  it('押すとこの面だけを出し、置き値の断りと窓口の案内を出す。試算は保存するまで出さない', async () => {
    await mountPage();
    await openChocolate();
    expect(one('[data-farm-page]')!.getAttribute('data-farm-page')).toBe('chocolate');
    expect(one('[data-beekeeping-panel]')).toBeNull();
    expect(textOf('[data-choco-notice]')).toContain('置き値');
    expect(textOf('[data-choco-notice]')).toContain('公的な統計が見つかっていません');
    expect(container.querySelectorAll('[data-choco-permit]')).toHaveLength(CRAFT_CHOCOLATE_PERMITS.length);
    expect(textOf('[data-choco-permit="stingless-bee"]')).toContain('確かめられていません');
    expect(textOf('[data-choco-sides]')).toContain('いちご');
    expect(one('[data-choco-estimate]')).toBeNull();
    expect(one('[data-choco-no-estimate]')).not.toBeNull();
    expect(one('[data-choco-no-workday]')).not.toBeNull();
    expect(one('[data-choco-schedule]')).toBeNull();
    // 何も押していなければ、保管層に 1 件も書かない
    expect(await stored(CHOCO_PLAN_COLLECTION)).toEqual([]);
    expect(await stored(CHOCO_SIDES_COLLECTION)).toEqual([]);
    expect(await stored(CHOCO_INVESTMENTS_COLLECTION)).toEqual([]);
  });

  it('欄はすべての入力を 1 度ずつ持つ', async () => {
    await mountPage();
    await openChocolate();
    const inputs = container.querySelectorAll('[data-choco-group] input');
    expect(inputs).toHaveLength(Object.keys(CRAFT_CHOCOLATE_PLAN_DEFAULTS).length);
  });

  it('置き値のまま保存すると、豆の不足を言い、赤字と回収できないことをそのまま出す', async () => {
    await mountPage();
    await openChocolate();
    await click(button('保存して試算する'));
    await waitForElement(() => one('[data-choco-estimate]'), '試算');
    expect(await stored<CraftChocolatePlanRecord>(CHOCO_PLAN_COLLECTION)).toEqual([{ ...CRAFT_CHOCOLATE_PLAN_DEFAULTS }]);
    expect(textOf('[data-choco-warnings]')).toContain('自家の豆が足りません');
    expect(textOf('[data-choco-payback]')).toContain('回収できない計算です');
    expect(one('[data-choco-econ="steady"]')).not.toBeNull();
    expect(one('[data-choco-econ="pre"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-choco-sensitivity-row]')).toHaveLength(4);
    expect(textOf('[data-choco-reservable]')).toContain('1,066 粒');
    expect(container.querySelectorAll('[data-choco-workday] li')).toHaveLength(4);
    // 稼働の最適化: 置き値の週 2 日 × 4 時間では作業 37 h が収まらず、週 3 日 × 3 時間を勧める
    expect(textOf('[data-choco-schedule]')).toContain('週 3 日 × 3 時間 (月 39 h)');
    expect(one('[data-choco-no-workday]')).toBeNull();
    expect(container.querySelectorAll('[data-choco-step]')).toHaveLength(3);
    expect(textOf('[data-choco-saved]')).toContain('保存しました');
  });

  it('依頼の数 (1 粒 2,000 円・全部売れる・電気代 2 万円・豆を買わない) を入れると、作れる粒数の不足と全部売れる前提を断る', async () => {
    await mountPage();
    await openChocolate();
    await type(guarded('収穫が始まるまで'), '0');
    await type(guarded('足りない豆を買う単価'), '0');
    await type(guarded('1 粒の単価 (円)'), '2000');
    await type(guarded('作った粒のうち売れる割合 (%)'), '100');
    await type(guarded('電気代 (円/月)'), '20000');
    await click(button('保存して試算する'));
    await waitForElement(() => one('[data-choco-estimate]'), '試算');
    expect(textOf('[data-choco-warnings]')).toContain('仕込みを月 0.86 回に減らして計算しています');
    expect(textOf('[data-choco-warnings]')).toContain('全部売れる前提');
    expect(textOf('[data-choco-reservable]')).toContain('228 粒');
    expect(one('[data-choco-econ="pre"]')).toBeNull();
  });

  it('⛔ の欄が在れば保存しない (理由を出す)', async () => {
    await mountPage();
    await openChocolate();
    await type(guarded('1 粒の重さ (g)'), '0');
    await click(button('保存して試算する'));
    await waitForText(() => textOf('[data-refused-fields]'), '1 粒の重さ (g)');
    expect(await stored(CHOCO_PLAN_COLLECTION)).toEqual([]);
    expect(one('[data-choco-estimate]')).toBeNull();
  });

  it('生鮮・副産物を足すと保存され、開き直しても残る', async () => {
    await mountPage();
    await openChocolate();
    const before = container.querySelectorAll('[data-choco-sides] li').length;
    await type(input('生鮮・副産物の名前'), 'バニラ');
    for (const f of SIDE_PRODUCT_SPEC.numericFields) await type(input(SIDE_PRODUCT_SPEC.labels[f]), '10');
    await click(button('この生鮮・副産物を足す'));
    await waitForElement(() => (container.querySelectorAll('[data-choco-sides] li').length > before ? one('[data-choco-sides]') : null), '足した行');
    const saved = await stored<ChocoSideListRecord>(CHOCO_SIDES_COLLECTION);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.sides.map((s) => s.label)).toContain('バニラ');
    await unmountPage();
    _resetCollectionSubscribersForTests();
    await mountPage();
    await openChocolate();
    expect(textOf('[data-choco-sides]')).toContain('バニラ');
  });
});
