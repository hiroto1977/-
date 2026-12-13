/** @vitest-environment jsdom */
/**
 * 不動産投資の画面の 4 つの面 (2026-12-13 · 利用者の依頼「機能の統合及びスリム化」)。
 *
 * 前は 10 の欄を縦に並べ、スマホで約 12 枚あった。保有物件 / 投資の試算 / 敷地プランナー / 水循環・省エネ
 * の 4 つに分け、ボタンで切り替える。どの面も描いたまま (`hidden`) —— 切り替えても打ち込んだ値を失わない。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RealEstatePage, initialRealEstateView } from '../RealEstatePage';
import { REAL_ESTATE_VIEWS } from '../../data/screenViews';
import { navigateTo, _resetNavigationIntentForTests } from '../../navigate';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement } from '../../__tests__/jsdomWait';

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

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  _resetNavigationIntentForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(RealEstatePage)));
  await waitForElement(() => container.querySelector('[data-real-estate-views]'), '不動産投資の面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-real-estate-view][aria-pressed="true"]')?.getAttribute('data-real-estate-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-real-estate-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-real-estate-panel') ?? '');
const headingsIn = (key: string): string =>
  Array.from(q(`[data-real-estate-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('不動産投資 —— 10 の欄を 4 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は保有物件だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-real-estate-view]')).map((b) => b.textContent);
    expect(labels).toEqual(REAL_ESTATE_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('portfolio');
    expect(shownPanels()).toEqual(['portfolio']);
  });

  it('面ごとに、そこに属する欄が入っている (欄は 1 つの面にだけ在る)', async () => {
    await mount();
    expect(headingsIn('portfolio')).toContain('ポートフォリオの重要指標');
    expect(headingsIn('portfolio')).toContain('保有物件');
    expect(headingsIn('analysis')).toContain('レバレッジ試算');
    expect(headingsIn('analysis')).toContain('建物の減価償却');
    expect(headingsIn('site')).toContain('敷地プランナー');
    expect(headingsIn('water')).toContain('水循環プランナー');
    expect(headingsIn('portfolio')).not.toContain('敷地プランナー');
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of REAL_ESTATE_VIEWS) {
      await act(async () => q(`[data-real-estate-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('real-estate', { view: 'site' });
    await mount();
    expect(shownPanels()).toEqual(['site']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → 保有物件', () => {
    expect(initialRealEstateView('water')).toBe('water');
    expect(initialRealEstateView('chocolate')).toBe('portfolio');
    expect(initialRealEstateView('toString')).toBe('portfolio');
    expect(initialRealEstateView(undefined)).toBe('portfolio');
  });
});
