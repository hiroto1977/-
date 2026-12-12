/** @vitest-environment jsdom */
/**
 * 経営サマリーの「今月の見通し」と、畳んだ財務指標分析 (2026-12-12 · 利用者の依頼「UI や UX がスッキリするように」)。
 *
 * 前は 粗利の目標・月の締め・期限のカレンダー の 3 つの枠を縦に並べ、スマホでは経営サマリーの本体が
 * 2.7 枚目まで下がっていた。事業別 財務指標分析は開いたまま約 8 枚あった。
 * 3 つの枠は 1 つの枠の中でボタンで切り替え、分析は見出しのボタンで開く。どれも描いたまま (`hidden`)。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SERVICES } from '../../services';
import { OVERVIEW_VIEWS } from '../../data/screenViews';
import { navigateTo, _resetNavigationIntentForTests } from '../../navigate';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement } from '../../__tests__/jsdomWait';

const OverviewPage = SERVICES.find((s) => s.id === 'overview')!.page;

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
  await act(async () => root!.render(createElement(OverviewPage)));
  await waitForElement(() => container.querySelector('[data-overview-views]'), '今月の見通しの面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null => q('[data-overview-view][aria-pressed="true"]')?.getAttribute('data-overview-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-overview-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-overview-panel') ?? '');

async function click(el: HTMLElement | null, label: string): Promise<void> {
  if (el === null) throw new Error(`${label} が無い`);
  await act(async () => el.click());
}

describe('今月の見通し —— 3 つの枠を 1 つの枠にまとめて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は粗利の目標だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-overview-view]')).map((b) => b.textContent);
    expect(labels).toEqual(OVERVIEW_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('goal');
    expect(shownPanels()).toEqual(['goal']);
    // 3 つとも描いたまま (切り替えても中身を失わない)。
    expect(container.querySelectorAll('[data-overview-panel]')).toHaveLength(3);
  });

  it('ボタンを押すとその面だけが見える', async () => {
    await mount();
    await click(q('[data-overview-view="month-close"]'), '月の締めのボタン');
    expect(pressed()).toBe('month-close');
    expect(shownPanels()).toEqual(['month-close']);
    await click(q('[data-overview-view="deadlines"]'), '期限のカレンダーのボタン');
    expect(shownPanels()).toEqual(['deadlines']);
  });

  it('★ 「今やること」が面を名指して開けば、その面から始まる (1 度だけ)', async () => {
    navigateTo('overview', { view: 'deadlines' });
    await mount();
    expect(pressed()).toBe('deadlines');
    expect(shownPanels()).toEqual(['deadlines']);
    await act(async () => root!.unmount());
    root = null;
    await mount();
    expect(pressed()).toBe('goal');
  });

  it('読めない面の鍵は粗利の目標へ倒す', async () => {
    navigateTo('overview', { view: 'nope' });
    await mount();
    expect(pressed()).toBe('goal');
  });

  it('提出用の書面を開く指示は、面の指示と同じ入口から今までどおり効く', async () => {
    navigateTo('overview', { action: 'bank-sheet' });
    root = createRoot(container);
    await act(async () => root!.render(createElement(OverviewPage)));
    await waitForElement(() => q('.bank-print'), '提出用の書面の印刷ボタン');
    expect(q('[data-overview-views]')).toBeNull();
  });
});

describe('事業別 財務指標分析 —— 畳んで出す', () => {
  it('既定は閉じていて、見出しのボタンで開閉する (閉じても描いたまま)', async () => {
    await mount();
    const body = q('[data-financial-analysis-body]');
    const toggle = q('[data-financial-analysis-toggle]');
    expect(body?.hidden).toBe(true);
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle?.getAttribute('aria-controls')).toBe(body?.id);
    // 閉じていても中身は在る (選んだ事業や入力を失わない)。
    expect(body?.querySelector('[data-financial-unit-select]')).not.toBeNull();
    await click(toggle, '分析の開閉ボタン');
    expect(body?.hidden).toBe(false);
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    await click(toggle, '分析の開閉ボタン');
    expect(body?.hidden).toBe(true);
  });
});
