/** @vitest-environment jsdom */
/**
 * **水耕栽培の見るための表を畳む** (2026-12-13 · 利用者の依頼「終わったらマージして進めて」)。
 *
 * スマホの幅で約 3.9 枚あった画面のうち、「運転の設定」の今の値 (14 項目) と「測定項目の台帳」
 * (8 項目) は**見るための表**で、毎日の操作 (測定の記録・ロット) より下に縦に並んでいた。
 * どちらも「…を見る（N 項目）」の中へ畳む。ここが留めるのは 3 つ:
 *   ① 畳みは既定で閉じている
 *   ② 見出しが名乗る件数と、畳みの中の行の数が一致する (行は消していない)
 *   ③ 「設定を変更」は畳みの**外**に在る (押す口を畳みに隠さない)
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SERVICES } from '../../services';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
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
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container.remove();
});

async function mount(): Promise<void> {
  const def = SERVICES.find((s) => s.id === 'hydroponics');
  if (!def) throw new Error('hydroponics service missing');
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(def.page));
  });
}

function namedCount(d: HTMLDetailsElement): number {
  const m = /を見る（(\d+) 項目）/.exec(d.querySelector('summary')?.textContent ?? '');
  if (m === null) throw new Error(`畳みの見出しが件数を名乗らない: ${d.querySelector('summary')?.textContent}`);
  return Number(m[1]);
}

describe('水耕栽培の見るための表', () => {
  it('★ 今の設定の表は「今の設定を見る」に畳み、行は描いたまま', async () => {
    await mount();
    const d = await waitForElement(
      () => container.querySelector<HTMLDetailsElement>('details[data-hydroponics-settings-table]'),
      '今の設定の畳み',
    );
    expect(d.open).toBe(false);
    const rows = d.querySelectorAll('[data-hydroponics-setting]').length;
    expect(rows).toBe(namedCount(d));
    expect(rows).toBeGreaterThan(10);
  });

  it('★ 「設定を変更」は畳みの外に在る', async () => {
    await mount();
    const b = await waitForElement(
      () => container.querySelector<HTMLButtonElement>('[data-hydroponics-edit-control]'),
      '設定を変更',
    );
    expect(b.closest('details')).toBeNull();
  });

  it('★ 測定項目の台帳は「台帳を見る」に畳み、行は描いたまま', async () => {
    await mount();
    const d = await waitForElement(
      () => container.querySelector<HTMLDetailsElement>('details[data-hydroponics-ledger-table]'),
      '台帳の畳み',
    );
    expect(d.open).toBe(false);
    const rows = d.querySelectorAll('[data-hydroponics-ledger]').length;
    expect(rows).toBe(namedCount(d));
    expect(rows).toBeGreaterThan(0);
    // 畳みの外に台帳の行は残っていない (2 か所に描いていない)。
    expect(container.querySelectorAll('[data-hydroponics-ledger]').length).toBe(rows);
  });
});
