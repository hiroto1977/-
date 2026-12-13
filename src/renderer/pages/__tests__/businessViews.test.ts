/** @vitest-environment jsdom */
/**
 * 事業ダッシュボードの画面の 3 つの面 (2026-12-13 · 利用者の依頼「終わったらマージして進めて」)。
 *
 * スマホの幅 (Pixel 7) で約 5.3 枚あった (事業別カード 10 枚だけで約 2.2 枚)。事業の一覧 (全社合算・詳細ビュー・
 * 事業別カード) / 自動販売機・無人販売 / AI 助言・書き出し (書き出し・AI 経営アドバイザー・横断の重要指標) の 3 つに分け、
 * ボタンで切り替える。左の絞り込みの列は面の外。事業別カードは先頭の 4 枚だけを並べ、残りは畳む。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BusinessPage, initialBusinessView, BUSINESS_CARDS_SHOWN } from '../BusinessPage';
import { BUSINESS_VIEWS } from '../../data/screenViews';
import { SNAPSHOT } from '../../data/snapshot';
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
  await act(async () => root!.render(createElement(BusinessPage)));
  await waitForElement(() => container.querySelector('[data-business-views]'), '事業ダッシュボードの面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-business-view][aria-pressed="true"]')?.getAttribute('data-business-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-business-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-business-panel') ?? '');
const headingsIn = (key: string): string =>
  Array.from(q(`[data-business-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('事業ダッシュボード —— 6 つの区画を 3 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は事業の一覧だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-business-view]')).map((b) => b.textContent);
    expect(labels).toEqual(BUSINESS_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('units');
    expect(shownPanels()).toEqual(['units']);
  });

  it('面ごとに、そこに属する区画が入っている', async () => {
    await mount();
    expect(headingsIn('units')).toContain('全社合算');
    expect(headingsIn('units')).toContain('事業別カード');
    expect(headingsIn('vending')).toContain('自動販売機・無人販売店舗');
    expect(headingsIn('advisor')).toContain('ダッシュボードエクスポート');
    expect(headingsIn('advisor')).toContain('AI 経営アドバイザー');
    expect(headingsIn('advisor')).toContain('横断の重要指標');
    expect(headingsIn('units')).not.toContain('AI 経営アドバイザー');
  });

  it('★ 区画の見出しはどれもどれかの面の中に在る (取り残した区画が無い)', async () => {
    await mount();
    const outside = Array.from(container.querySelectorAll('[data-biz-main] h2, [data-biz-main] h3'))
      .filter((h) => h.closest('[data-business-panel]') === null)
      .map((h) => h.textContent ?? '');
    expect(outside).toEqual([]);
    // 走査が空でないこと (見出しを数え損ねて通らないように)。
    expect(container.querySelectorAll('[data-biz-main] [data-business-panel] h2, [data-biz-main] [data-business-panel] h3').length).toBeGreaterThanOrEqual(6);
  });

  it('★ 事業別カードは先頭の 4 枚だけを並べ、残りは「ほかの事業を見る」に畳む (どれも描いたまま)', async () => {
    await mount();
    const units = SNAPSHOT.business.units.length;
    expect(units).toBeGreaterThan(BUSINESS_CARDS_SHOWN);
    const more = q('details[data-business-more-units]') as HTMLDetailsElement | null;
    expect(more).not.toBeNull();
    expect(more!.open).toBe(false);
    expect(more!.querySelector('summary')?.textContent).toContain(`${units - BUSINESS_CARDS_SHOWN} 件`);
    expect(more!.closest('[data-business-panel="units"]')).not.toBeNull();
    // 畳みの外 (並べた分) と中 (畳んだ分) の枚数。
    const grid = more!.previousElementSibling as HTMLElement;
    expect(grid.children.length).toBe(BUSINESS_CARDS_SHOWN);
    expect(more!.querySelector('div')!.children.length).toBe(units - BUSINESS_CARDS_SHOWN);
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of BUSINESS_VIEWS) {
      await act(async () => q(`[data-business-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('★ 他の面で左の列から事業を選ぶと、事業の一覧の面へ移る', async () => {
    await mount();
    await act(async () => q('[data-business-view="advisor"]')!.click());
    expect(shownPanels()).toEqual(['advisor']);
    const side = q('[data-biz-sideboard]')!;
    const pick = Array.from(side.querySelectorAll('button')).find((b) => b.textContent?.includes(SNAPSHOT.business.units[0]!.label));
    expect(pick).toBeDefined();
    await act(async () => pick!.click());
    expect(shownPanels()).toEqual(['units']);
    expect(headingsIn('units')).toContain('詳細ビュー');
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('business', { view: 'vending' });
    await mount();
    expect(shownPanels()).toEqual(['vending']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → 事業の一覧', () => {
    expect(initialBusinessView('advisor')).toBe('advisor');
    expect(initialBusinessView('chocolate')).toBe('units');
    expect(initialBusinessView('toString')).toBe('units');
    expect(initialBusinessView(undefined)).toBe('units');
  });
});
