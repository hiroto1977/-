/** @vitest-environment jsdom */
/**
 * 株式の画面の 3 つの面 (2026-12-14 · 利用者の依頼「終わったらマージして進めて」)。
 *
 * スマホの幅 (Pixel 7) で約 3 枚あった (口座・銘柄・AI アドバイザー・戦略比較・書き出し・搭載ストラテジーが縦に並んでいた)。
 * 口座 / 銘柄 / 分析の 3 つに分け、ボタンで切り替える。どの面も描いたまま (`hidden`)。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { StocksPage, initialStocksView } from '../StocksPage';
import { STOCKS_VIEWS } from '../../data/screenViews';
import { navigateTo, _resetNavigationIntentForTests } from '../../navigate';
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

beforeEach(() => {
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
  await act(async () => root!.render(createElement(StocksPage)));
  await waitForElement(() => container.querySelector('[data-stocks-views]'), '株式の面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null => q('[data-stocks-view][aria-pressed="true"]')?.getAttribute('data-stocks-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-stocks-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-stocks-panel') ?? '');
const headingsIn = (key: string): string =>
  Array.from(q(`[data-stocks-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('株式 —— 区画を 3 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は口座だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-stocks-view]')).map((b) => b.textContent);
    expect(labels).toEqual(STOCKS_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('account');
    expect(shownPanels()).toEqual(['account']);
  });

  it('面ごとに、そこに属する区画が入っている', async () => {
    await mount();
    expect(headingsIn('account')).toContain('ペーパー口座');
    expect(headingsIn('watch')).toContain('銘柄登録 / 解除');
    expect(headingsIn('watch')).toContain('ウォッチリスト');
    expect(headingsIn('analysis')).toContain('AI アドバイザー');
    expect(headingsIn('analysis')).toContain('戦略比較');
    expect(headingsIn('analysis')).toContain('ダッシュボード書き出し');
    expect(headingsIn('analysis')).toContain('搭載ストラテジー');
    expect(headingsIn('account')).not.toContain('ウォッチリスト');
  });

  it('★ 区画の見出しはどれもどれかの面の中に在る (取り残した区画が無い)。シミュレーションの帯は面の外', async () => {
    await mount();
    const outside = Array.from(container.querySelectorAll('section h2, section h3'))
      .filter((h) => h.closest('[data-stocks-panel]') === null)
      .map((h) => h.textContent ?? '');
    expect(outside).toEqual([]);
    expect(container.querySelectorAll('[data-stocks-panel] section').length).toBeGreaterThanOrEqual(7);
    expect(q('[data-simulation-scope]')?.closest('[data-stocks-panel]') ?? null).toBeNull();
  });

  it('ボタンを押すとその面だけが見え、隠した面には表示の指定を当てない (`hidden` が効く)', async () => {
    await mount();
    for (const v of STOCKS_VIEWS) {
      await act(async () => q(`[data-stocks-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
      for (const p of Array.from(container.querySelectorAll<HTMLElement>('[data-stocks-panel]'))) {
        if (p.hidden) expect(p.style.display).toBe('');
        else expect(p.style.display).toBe('flex');
      }
    }
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('stocks', { view: 'analysis' });
    await mount();
    expect(shownPanels()).toEqual(['analysis']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → 口座', () => {
    expect(initialStocksView('watch')).toBe('watch');
    expect(initialStocksView('chocolate')).toBe('account');
    expect(initialStocksView('toString')).toBe('account');
    expect(initialStocksView(undefined)).toBe('account');
  });
});
