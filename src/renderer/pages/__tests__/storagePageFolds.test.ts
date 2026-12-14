// @vitest-environment jsdom
/**
 * ストレージ最適化の画面の畳み (2026-12-14) —— 長い 2 つの表 (クリーンアップの手順・大きなフォルダ) は畳んで出し、
 * 見出しの件数は畳みの中の行の数と同じ。合計の見込みと改善提案は畳みの外。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { StoragePage } from '../StoragePage';
import { SNAPSHOT } from '../../data/snapshot';
import { waitForElement } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0-web'),
    listConfigured: () => Promise.resolve([]),
    fetchSnapshot: () => Promise.resolve({ ok: false, code: 'not_implemented', message: 'x' }),
    invoke: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    openExternal: () => Promise.resolve(),
    oauthSupported: () => Promise.resolve(false),
    setToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
  };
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
  await act(async () => root!.render(createElement(StoragePage)));
  await waitForElement(() => container.querySelector('details[data-storage-folders]'), 'フォルダの畳み');
}

describe('ストレージの畳み', () => {
  it('クリーンアップの表は畳み、見出しの件数は行の数と同じ。読み取り専用の断りは外', async () => {
    await mount();
    const d = container.querySelector<HTMLDetailsElement>('details[data-storage-cleanup]')!;
    expect(d.open).toBe(false);
    const n = d.querySelectorAll('tbody tr').length;
    expect(n).toBe(SNAPSHOT.storage.cleanupTasks.length);
    expect(n).toBeGreaterThan(1);
    expect(d.querySelector('summary')?.textContent).toBe(`項目と手順を見る（${n} 件）`);
    const note = Array.from(container.querySelectorAll('div')).find((e) => (e.textContent ?? '').startsWith('※ 本サービスは読み取り専用です'));
    expect(note).toBeDefined();
    expect(note!.closest('details')).toBeNull();
  });

  it('大きなフォルダの表も畳み、見出しの件数は行の数と同じ。改善提案は外', async () => {
    await mount();
    const d = container.querySelector<HTMLDetailsElement>('details[data-storage-folders]')!;
    expect(d.open).toBe(false);
    const n = d.querySelectorAll('tbody tr').length;
    expect(n).toBe(SNAPSHOT.storage.largeFolders.length);
    expect(d.querySelector('summary')?.textContent).toBe(`フォルダを見る（${n} 件）`);
    const rec = container.querySelector('ul li');
    expect(rec).not.toBeNull();
    expect(rec!.closest('details')).toBeNull();
  });
});
