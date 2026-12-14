/**
 * **リナックスの「開発環境の連携」の畳み方。** (2026-12-14)
 *
 * 枠はスマホ幅で 0.65 画面ぶんあった。上の 4 つの数字と準備状況の札は畳まず、
 * プロジェクトの表・ツールの版の表・読み取り元の注記を `<details>` に入れる。
 */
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
import { LinuxPage } from '../LinuxPage';
import { SNAPSHOT } from '../../data/snapshot';
import { waitForElement } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

async function mount(): Promise<void> {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0-web'),
    listConfigured: () => Promise.resolve([]),
    fetchSnapshot: () => Promise.resolve({ ok: true, data: SNAPSHOT.linux }),
    invoke: () => Promise.resolve({ ok: true, data: {} }),
    openExternal: () => Promise.resolve(),
    oauthSupported: () => Promise.resolve(false),
    setToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
  };
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(LinuxPage));
  });
  await waitForElement(() => container.querySelector('[data-linux-devenv-detail]'), '開発環境の詳細の畳み');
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

describe('リナックスの「開発環境の連携」: 畳み方', () => {
  it('プロジェクトとツールの版の表は畳んだ中にあり、既定で閉じている', async () => {
    await mount();
    const fold = container.querySelector<HTMLDetailsElement>('[data-linux-devenv-detail]')!;
    expect(fold.open).toBe(false);
    expect(fold.querySelectorAll('table').length).toBeGreaterThanOrEqual(1);
    const rows = fold.querySelectorAll('tbody tr').length;
    expect(rows).toBeGreaterThan(0);
    const n = SNAPSHOT.linux.devEnv.toolchain.length;
    expect(fold.querySelector('summary')!.textContent).toContain(`（${n} 件）`);
    expect(fold.textContent ?? '').toContain('安全のためサブプロセス');
  });

  it('★ 準備状況の札と 4 つの数字は畳まない', async () => {
    await mount();
    const text = container.textContent ?? '';
    expect(text).toContain('準備状況');
    const chips = [...container.querySelectorAll('span[title]')].filter((e) => /^(✅|⚠)/.test(e.textContent ?? ''));
    expect(chips.length).toBe(SNAPSHOT.linux.devEnv.readiness.length);
    for (const c of chips) expect(c.closest('details')).toBeNull();
  });
});
