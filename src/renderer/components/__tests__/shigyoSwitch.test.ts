/** @vitest-environment jsdom */
/**
 * 士業 8 つを 1 つにまとめる (2026-12-13 · 利用者の依頼「士業の画面をまとめて進めて」)。
 *
 * 前は画面の一覧に 8 枚の札が 3 つの区分 (ミドル・バック・経営) に散っていた。今は 1 つの区分に 1 枚の札
 * (`data-portal-group="shigyo"`) で並び、開いた画面の上の切り替え (`data-shigyo-switch`) で 8 士業を行き来する。
 * 8 つの画面 (ServiceId) と記録はそのまま —— 相談・連絡先・書類の記録は士業ごとに残る。
 */
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ShigyoConsole } from '../ShigyoConsole';
import { SNAPSHOT } from '../../data/snapshot';
import { PROFESSIONAL_IDS, PROFESSIONAL_MAP } from '../../data/professionalMap';
import { areaOf } from '../../data/businessArea';
import { onNavigate } from '../../navigate';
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
    root!.render(createElement(ShigyoConsole, { serviceId: 'lawyer' as const, snapshot: SNAPSHOT.lawyer, label: '弁護士' })),
  );
  await waitForElement(() => container.querySelector('[data-shigyo-switch]'), '士業の切り替え');
}

describe('士業の画面の上の切り替え', () => {
  it('8 士業が台帳の並びと名前で出て、開いている士業が選ばれた状態になる', async () => {
    await mount();
    const tabs = Array.from(container.querySelectorAll<HTMLElement>('[data-shigyo-tab]'));
    expect(tabs.map((t) => t.getAttribute('data-shigyo-tab'))).toEqual([...PROFESSIONAL_IDS]);
    expect(tabs.map((t) => t.textContent)).toEqual(PROFESSIONAL_IDS.map((id) => PROFESSIONAL_MAP[id].label));
    expect(container.querySelector('[data-shigyo-tab][aria-pressed="true"]')?.getAttribute('data-shigyo-tab')).toBe('lawyer');
  });

  it('ほかの士業を押すとその画面へ移る指示を出し、開いている士業を押しても出さない', async () => {
    await mount();
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    try {
      await act(async () => container.querySelector<HTMLElement>('[data-shigyo-tab="patent-attorney"]')!.click());
      await act(async () => container.querySelector<HTMLElement>('[data-shigyo-tab="lawyer"]')!.click());
    } finally {
      off();
    }
    expect(seen).toEqual(['patent-attorney']);
  });
});

describe('画面の一覧の置き場所', () => {
  it('8 士業は 1 つの区分にまとまっている (一覧の 1 枚の札に並ぶ前提)', () => {
    const areas = new Set(PROFESSIONAL_IDS.map((id) => areaOf(id).area));
    expect([...areas]).toEqual(['middle']);
  });
});
