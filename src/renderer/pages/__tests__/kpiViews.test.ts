/** @vitest-environment jsdom */
/**
 * KPI / 損益分岐点の画面の 3 つの面 (2026-12-13 · 利用者の依頼「終わったらマージして進めて」)。
 *
 * スマホの幅 (Pixel 7) で約 3.5 枚あった (入力の 3 区画・月次改善の輪・模擬データの指標とグラフが縦に並んでいた)。
 * 入力 (実績・予算・貸借対照表) / 改善の輪 / 分析 (模擬データ) の 3 つに分け、ボタンで切り替える。どの面も描いたまま。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { KpiPage, initialKpiView } from '../KpiPage';
import { KPI_VIEWS } from '../../data/screenViews';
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
  await act(async () => root!.render(createElement(KpiPage)));
  await waitForElement(() => container.querySelector('[data-kpi-views]'), 'KPI の面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null => q('[data-kpi-view][aria-pressed="true"]')?.getAttribute('data-kpi-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-kpi-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-kpi-panel') ?? '');
const headingsIn = (key: string): string =>
  Array.from(q(`[data-kpi-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('KPI —— 区画を 3 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は入力だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-kpi-view]')).map((b) => b.textContent);
    expect(labels).toEqual(KPI_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('input');
    expect(shownPanels()).toEqual(['input']);
  });

  it('面ごとに、そこに属する区画が入っている', async () => {
    await mount();
    expect(headingsIn('input')).toContain('実績入力');
    expect(headingsIn('input')).toContain('予算入力');
    expect(headingsIn('input')).toContain('財政状態入力');
    expect(headingsIn('improve')).toContain('月次改善の輪');
    expect(headingsIn('analysis')).toContain('損益分岐点グラフ');
    expect(headingsIn('analysis')).toContain('事業別比較');
    expect(headingsIn('input')).not.toContain('月次改善の輪');
    // 模擬データの事業選びは分析の面の中 (入力の面に「模擬データ」の選択を出さない)。
    expect(q('select[aria-label="表示する事業 (模擬データ)"]')?.closest('[data-kpi-panel="analysis"]')).not.toBeNull();
  });

  it('★ 区画の見出しはどれもどれかの面の中に在る (取り残した区画が無い)', async () => {
    await mount();
    const outside = Array.from(container.querySelectorAll('section h2, section h3'))
      .filter((h) => h.closest('[data-kpi-panel]') === null)
      .map((h) => h.textContent ?? '');
    expect(outside).toEqual([]);
    expect(container.querySelectorAll('[data-kpi-panel] section').length).toBeGreaterThanOrEqual(8);
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of KPI_VIEWS) {
      await act(async () => q(`[data-kpi-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('面を名指して開くと、その面が出る (「今やること」の改善サイクルの止まり)', async () => {
    navigateTo('kpi', { view: 'improve' });
    await mount();
    expect(shownPanels()).toEqual(['improve']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → 入力', () => {
    expect(initialKpiView('analysis')).toBe('analysis');
    expect(initialKpiView('chocolate')).toBe('input');
    expect(initialKpiView('toString')).toBe('input');
    expect(initialKpiView(undefined)).toBe('input');
  });
});

describe('KPI —— 貸借対照表の説明の畳み方 (2026-12-14)', () => {
  it('★ 「空欄は未入力・0 円なら 0 と入力」の 1 文は畳まずに出る', async () => {
    await mount();
    const form = await waitForElement(() => q('[data-kpi-form="bs"]'), '貸借対照表の入力欄');
    const lead = form.previousElementSibling?.previousElementSibling as HTMLElement | null;
    expect(lead?.tagName).toBe('P');
    expect(lead!.closest('details')).toBeNull();
    expect(lead!.textContent ?? '').toContain('空欄は 0 円ではなく「未入力」として扱います');
    expect(lead!.textContent ?? '').toContain('0 と入力してください');
  });

  it('詳しい説明 (内数・有利子負債) は畳んだ中にあり、既定で閉じている', async () => {
    await mount();
    const fold = await waitForElement(() => container.querySelector<HTMLDetailsElement>('[data-kpi-bs-howto]'), '貸借対照表の説明の畳み');
    expect(fold.open).toBe(false);
    expect(fold.textContent ?? '').toContain('当座比率・現金化日数・運転資本は算定しません');
    expect(fold.textContent ?? '').toContain('借入が無いなら 0 と入力してください');
    expect(fold.nextElementSibling?.getAttribute('data-kpi-form')).toBe('bs');
  });
});
