/** @vitest-environment jsdom */
/**
 * **マイクロソフト 365 の「かんたん接続」の畳み方。** (2026-12-14)
 *
 * 枠はスマホ幅で画面の 0.75 画面ぶんあった。グーグルの枠 (2026-12-14) と同じく、
 * 方法 A (サインイン) は畳まず、方法 B (Graph Explorer のトークン) と保存の注意を
 * `<details>` に入れる。**ブラウザ版で何が動くかの 2 文は畳まない** —— 送信が
 * ブラウザ版でも外へ出ることを、押す前に読めなければならないため。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Microsoft365Page } from '../Microsoft365Page';
import { SNAPSHOT } from '../../data/snapshot';
import { waitForElement } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

async function mount(): Promise<void> {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0-web'),
    listConfigured: () => Promise.resolve([]),
    fetchSnapshot: () => Promise.resolve({ ok: true, data: SNAPSHOT.microsoft365 }),
    invoke: () => Promise.resolve({ ok: true, data: {} }),
    openExternal: () => Promise.resolve(),
    oauthSupported: () => Promise.resolve(false),
    setToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
  };
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(Microsoft365Page));
  });
  await waitForElement(() => container.querySelector('[data-ms365-connect-howto]'), '方法 B の畳み');
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  if (root !== null) {
    const r = root;
    root = null;
    await act(async () => {
      r.unmount();
    });
  }
  container.remove();
});

describe('マイクロソフト 365 の「かんたん接続」: 畳み方', () => {
  it('方法 B と保存の注意は畳んだ中にあり、既定で閉じている', async () => {
    await mount();
    const fold = container.querySelector<HTMLDetailsElement>('[data-ms365-connect-howto]')!;
    expect(fold.open).toBe(false);
    const inside = fold.textContent ?? '';
    expect(inside).toContain('Graph Explorer を開く');
    expect(inside).toContain('OS キーチェーン');
  });

  it('★ サインインの欄とボタンは畳まない', async () => {
    await mount();
    const input = container.querySelector('input[aria-label="Entra クライアント ID"]');
    expect(input).not.toBeNull();
    expect(input!.closest('details')).toBeNull();
    const signIn = [...container.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('サインイン'));
    expect(signIn).toBeDefined();
    expect(signIn!.closest('details')).toBeNull();
  });

  it('★ ブラウザ版で何が動くかの 2 文は畳まない', async () => {
    await mount();
    const scope = container.querySelector('[data-ms365-live-scope]');
    expect(scope).not.toBeNull();
    expect(scope!.closest('details')).toBeNull();
    expect(scope!.textContent ?? '').toContain('メール送信と予定作成はブラウザ版でも動きます');
    expect(scope!.textContent ?? '').toContain('はデスクトップ版の機能です');
  });
});
