/** @vitest-environment jsdom */
/**
 * コネクターの画面の 4 つの面 (2026-12-13 · 利用者の依頼「マージして進めて」)。
 *
 * 全画面をスマホの幅 (Pixel 7) で測り直すと、資金調達レーダーの次に長いのはこの画面で約 8.1 枚あった。
 * 無料コネクター (ドライラン・一覧・実行結果) / 要認証コネクター / プラグイン / AI エージェント連携 (MCP) の 4 つに分け、
 * ボタンで切り替える。概要 (3 つの数) は面の外 (上)。どの面も描いたまま (`hidden`)。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ConnectorsPage, initialConnectorsView, FREE_CONNECTORS_SHOWN } from '../ConnectorsPage';
import { FREE_CONNECTORS } from '../../../shared/connectors/freeConnectors';
import { CONNECTORS_VIEWS } from '../../data/screenViews';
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
  await act(async () => root!.render(createElement(ConnectorsPage)));
  await waitForElement(() => container.querySelector('[data-connectors-views]'), 'コネクターの面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-connectors-view][aria-pressed="true"]')?.getAttribute('data-connectors-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-connectors-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-connectors-panel') ?? '');
const headingsIn = (key: string): string =>
  Array.from(q(`[data-connectors-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('コネクター —— 6 つの区画を 4 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は無料コネクターだけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-connectors-view]')).map((b) => b.textContent);
    expect(labels).toEqual(CONNECTORS_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('free');
    expect(shownPanels()).toEqual(['free']);
  });

  it('面ごとに、そこに属する区画が入っている', async () => {
    await mount();
    expect(headingsIn('free')).toContain('ドライラン');
    expect(headingsIn('free')).toContain('無料コネクター一覧');
    expect(headingsIn('free')).toContain('実行結果');
    expect(headingsIn('auth')).toContain('要認証コネクター');
    expect(headingsIn('plugins')).toContain('即使えるプラグイン');
    expect(headingsIn('mcp')).toContain('外部ツールの接続口');
    expect(headingsIn('free')).not.toContain('要認証コネクター');
  });

  it('★ 面の外に在る区画は「概要」だけ (取り残した区画が無い)', async () => {
    await mount();
    const outside = Array.from(container.querySelectorAll('h2, h3'))
      .filter((h) => h.closest('[data-connectors-panel]') === null)
      .map((h) => (h.textContent ?? '').replace(/\s*\d+$/, ''))
      .filter((t) => t !== '');
    expect(outside).toEqual(['概要']);
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of CONNECTORS_VIEWS) {
      await act(async () => q(`[data-connectors-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('connectors', { view: 'mcp' });
    await mount();
    expect(shownPanels()).toEqual(['mcp']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → 無料コネクター', () => {
    expect(initialConnectorsView('plugins')).toBe('plugins');
    expect(initialConnectorsView('chocolate')).toBe('free');
    expect(initialConnectorsView('toString')).toBe('free');
    expect(initialConnectorsView(undefined)).toBe('free');
  });
  it('★ 無料コネクターの一覧は先頭だけを並べ、残りは「ほかのコネクターを見る」に畳む (どの行も描いたまま)', async () => {
    await mount();
    expect(FREE_CONNECTORS.length).toBeGreaterThan(FREE_CONNECTORS_SHOWN);
    const more = q('details[data-connectors-more]') as HTMLDetailsElement | null;
    expect(more).not.toBeNull();
    expect(more!.open).toBe(false);
    expect(more!.querySelector('summary')?.textContent).toContain(`${FREE_CONNECTORS.length - FREE_CONNECTORS_SHOWN} 件`);
    expect(more!.closest('[data-connectors-panel="free"]')).not.toBeNull();
    // 並べた行と畳んだ行を合わせると全件で、どの ▶ 実行 も 1 つずつ在る。
    const outside = Array.from(container.querySelectorAll('[data-connectors-panel="free"] button[aria-label$=" を実行"]')).filter(
      (b) => b.closest('details[data-connectors-more]') === null,
    );
    const inside = more!.querySelectorAll('button[aria-label$=" を実行"]');
    expect(outside.length).toBe(FREE_CONNECTORS_SHOWN);
    expect(inside.length).toBe(FREE_CONNECTORS.length - FREE_CONNECTORS_SHOWN);
    const labels = [...outside, ...Array.from(inside)].map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(FREE_CONNECTORS.map((c) => `${c.id} を実行`));
  });
});
