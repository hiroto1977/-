/** @vitest-environment jsdom */
/**
 * 士業の画面の 2 つの面 (2026-12-13 · 利用者の依頼「推奨案で進めて」)。
 *
 * 8 士業が共有する画面 (`ShigyoConsole`) がスマホの幅で 5〜6.3 枚あった。やり取り (連携先・月次サマリ・相談・書類) と
 * 担当と書類 (担当領域・書類スタジオで作る書類・他の士業) の 2 つに分ける。既定はやり取り。どの面も描いたまま (`hidden`)。
 * 士業を切り替えても、開いていた面のまま。
 */
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ShigyoConsole, initialShigyoView } from '../ShigyoConsole';
import { SHIGYO_VIEWS } from '../../data/screenViews';
import { SNAPSHOT } from '../../data/snapshot';
import { navigateTo, takeNavigationIntent, _resetNavigationIntentForTests } from '../../navigate';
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
  await act(async () =>
    root!.render(createElement(ShigyoConsole, { serviceId: 'admin-scrivener' as const, snapshot: SNAPSHOT.adminScrivener, label: '行政書士' })),
  );
  await waitForElement(() => container.querySelector('[data-shigyo-views]'), '士業の面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-shigyo-view][aria-pressed="true"]')?.getAttribute('data-shigyo-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-shigyo-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-shigyo-panel') ?? '');
const headingsIn = (key: string): string =>
  Array.from(q(`[data-shigyo-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('士業の画面 —— やり取りと担当・書類の 2 つの面', () => {
  it('面のボタンは台帳の名前と並びで出て、既定はやり取りだけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-shigyo-view]')).map((b) => b.textContent);
    expect(labels).toEqual(SHIGYO_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('records');
    expect(shownPanels()).toEqual(['records']);
  });

  it('面ごとに、そこに属する区画が入っている', async () => {
    await mount();
    for (const h of ['連携先一覧', '月次サマリ', '直近の相談', 'やり取り中の書類']) expect(headingsIn('records')).toContain(h);
    for (const h of ['担当領域', '書類スタジオで作る書類', '他の士業に相談']) expect(headingsIn('scope')).toContain(h);
    expect(headingsIn('records')).not.toContain('担当領域');
  });

  it('★ 区画 (Section) はどれもどれかの面の中に在る (取り残した区画が無い)', async () => {
    await mount();
    const sections = Array.from(container.querySelectorAll('.data-section'));
    expect(sections.length).toBeGreaterThanOrEqual(7);
    expect(sections.filter((s) => s.closest('[data-shigyo-panel]') === null)).toEqual([]);
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of SHIGYO_VIEWS) {
      await act(async () => q(`[data-shigyo-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('admin-scrivener', { view: 'scope' });
    await mount();
    expect(shownPanels()).toEqual(['scope']);
  });

  it('★ 士業を切り替えると、開いていた面を引き継ぐ', async () => {
    await mount();
    await act(async () => q('[data-shigyo-view="scope"]')!.click());
    await act(async () => q('[data-shigyo-tab="lawyer"]')!.click());
    expect(takeNavigationIntent('lawyer')).toEqual({ view: 'scope' });
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → やり取り', () => {
    expect(initialShigyoView('scope')).toBe('scope');
    expect(initialShigyoView('chocolate')).toBe('records');
    expect(initialShigyoView('toString')).toBe('records');
    expect(initialShigyoView(undefined)).toBe('records');
  });
});
