/** @vitest-environment jsdom */
/**
 * セキュリティの画面の 3 つの面 (2026-12-13 · 利用者の依頼「終わったらマージして進めて」)。
 *
 * スマホの幅 (Pixel 7) で約 5.2 枚あった。調べる (メール漏洩・リンク先・受信の検疫・パスワードの強さ) /
 * この端末の守り (ノートン・起動の守り・記録の保管庫の診断) / 演習 (レッドチーム×ブルーチーム) の 3 つに分け、
 * ボタンで切り替える。どの面も描いたまま (`hidden`)。
 */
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
import { SecurityPage, initialSecurityView } from '../SecurityPage';
import { SECURITY_VIEWS } from '../../data/screenViews';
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
  await act(async () => root!.render(createElement(SecurityPage)));
  await waitForElement(() => container.querySelector('[data-security-views]'), 'セキュリティの面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-security-view][aria-pressed="true"]')?.getAttribute('data-security-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-security-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-security-panel') ?? '');
const headingsIn = (key: string): string =>
  Array.from(q(`[data-security-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('セキュリティ —— 8 つの区画を 3 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は調べるだけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-security-view]')).map((b) => b.textContent);
    expect(labels).toEqual(SECURITY_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('check');
    expect(shownPanels()).toEqual(['check']);
  });

  it('面ごとに、そこに属する区画が入っている', async () => {
    await mount();
    expect(headingsIn('check')).toContain('メール漏洩チェック');
    expect(headingsIn('check')).toContain('リンク先 (URL) の検査');
    expect(headingsIn('check')).toContain('受信の検疫');
    expect(headingsIn('check')).toContain('パスワード強度チェッカー');
    expect(headingsIn('device')).toContain('ノートン');
    expect(headingsIn('device')).toContain('起動の守りの点検');
    expect(headingsIn('device')).toContain('データベース・セキュリティ診断');
    expect(headingsIn('drill')).toContain('レッドチーム×ブルーチーム演習場');
    expect(headingsIn('check')).not.toContain('データベース・セキュリティ診断');
  });

  it('★ 区画の見出しはどれもどれかの面の中に在る (取り残した区画が無い)', async () => {
    await mount();
    const sections = Array.from(container.querySelectorAll('section.data-section'));
    expect(sections.length).toBeGreaterThanOrEqual(8);
    const outside = sections
      .filter((sec) => sec.closest('[data-security-panel]') === null)
      .map((sec) => sec.querySelector('h2, h3')?.textContent ?? '');
    expect(outside).toEqual([]);
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of SECURITY_VIEWS) {
      await act(async () => q(`[data-security-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('面を名指して開くと、その面が出る (「今やること」の最重要の項目は「この端末の守り」へ)', async () => {
    navigateTo('security', { view: 'device' });
    await mount();
    expect(shownPanels()).toEqual(['device']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → 調べる', () => {
    expect(initialSecurityView('drill')).toBe('drill');
    expect(initialSecurityView('chocolate')).toBe('check');
    expect(initialSecurityView('toString')).toBe('check');
    expect(initialSecurityView(undefined)).toBe('check');
  });
});
