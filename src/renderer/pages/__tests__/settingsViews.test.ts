/** @vitest-environment jsdom */
/**
 * 設定の画面の 5 つの面 (2026-12-13 · 利用者の依頼「機能の統合及びスリム化」)。
 *
 * 前は 17 の欄を縦に並べていた。見た目・接続状況 / データの守り / 数値パラメータ /
 * 接続の鍵・ネットワーク / 保管庫 の 5 つに分け、ボタンで切り替える。どの面も描いたまま (`hidden`) ——
 * 切り替えても打ち込んだ値を失わない。別の画面が欄を名指して開いたら、その欄の面を出す。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SettingsPage, initialSettingsView } from '../SettingsPage';
import { SETTINGS_VIEWS } from '../../data/screenViews';
import { SETTINGS_PANEL_SELECTOR } from '../../data/securityFixTargets';
import { navigateTo, _resetNavigationIntentForTests } from '../../navigate';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement } from '../../__tests__/jsdomWait';

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0'),
    listConfigured: () => Promise.resolve([]),
    fetchSnapshot: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    invoke: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    openExternal: () => Promise.resolve(),
    oauthSupported: () => Promise.resolve(false),
    setToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
    storageProtection: () => Promise.resolve({ available: false, plaintextCount: 0 }),
    eraseAll: () => Promise.resolve({ ok: true, erased: [], failed: [] }),
  };
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
      configurable: true,
    });
  }
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: () => undefined, configurable: true, writable: true });
});

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  _resetNavigationIntentForTests();
  localStorage.clear();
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
  await act(async () => root!.render(createElement(SettingsPage)));
  await waitForElement(() => container.querySelector('[data-settings-views]'), '設定の面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-settings-view][aria-pressed="true"]')?.getAttribute('data-settings-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-settings-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-settings-panel') ?? '');
/** その面の中にある節の見出し。 */
const headingsIn = (key: string): string =>
  Array.from(q(`[data-settings-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('設定 —— 17 の欄を 5 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は見た目・接続状況だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-settings-view]')).map((b) => b.textContent);
    expect(labels).toEqual(SETTINGS_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('look');
    expect(shownPanels()).toEqual(['look']);
  });

  it('面ごとに、そこに属する欄が入っている', async () => {
    await mount();
    expect(headingsIn('look')).toContain('接続状況ハブ');
    expect(q('[data-settings-panel="data"] [data-record-encryption]')).not.toBeNull();
    expect(q('[data-settings-panel="data"] [data-encrypted-copy]')).not.toBeNull();
    expect(headingsIn('parameters')).toContain('数値パラメータ');
    expect(headingsIn('keys')).toContain('接続の鍵');
    expect(headingsIn('vault')).toContain('保管庫 (Vault) の管理');
    // 欄は 1 つの面にだけ在る (2 か所に描くと片方だけが古びる)。
    expect(headingsIn('look')).not.toContain('数値パラメータ');
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of SETTINGS_VIEWS) {
      await act(async () => q(`[data-settings-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('隠した面は描いたまま —— 見えている面だけが表示の指定を持つ (隠す印を上書きしない)', async () => {
    await mount();
    for (const p of Array.from(container.querySelectorAll<HTMLElement>('[data-settings-panel]'))) {
      if (p.hidden) expect(p.style.display).toBe('');
      else expect(p.style.display).toBe('flex');
    }
  });

  it('欄を名指して開くと、その欄の面が出て欄まで送る', async () => {
    navigateTo('settings', { view: 'encrypted-copy' });
    await mount();
    expect(shownPanels()).toEqual(['data']);
    const el = q(SETTINGS_PANEL_SELECTOR['encrypted-copy']);
    expect(el?.getAttribute('data-settings-focus')).toBe('true');
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('settings', { view: 'vault' });
    await mount();
    expect(shownPanels()).toEqual(['vault']);
  });

  it('最初の面の決め方: 欄の鍵 → その欄の面 / 面の鍵 → その面 / 読めない物 → 見た目', () => {
    expect(initialSettingsView('record-encryption')).toBe('data');
    expect(initialSettingsView('encrypted-copy')).toBe('data');
    expect(initialSettingsView('parameters')).toBe('parameters');
    expect(initialSettingsView('chocolate')).toBe('look');
    expect(initialSettingsView('toString')).toBe('look');
    expect(initialSettingsView(undefined)).toBe('look');
    expect(initialSettingsView(42)).toBe('look');
  });
});
