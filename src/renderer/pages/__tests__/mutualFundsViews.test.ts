/** @vitest-environment jsdom */
/**
 * 投資信託の画面の 4 つの面 (2026-12-13 · 利用者の依頼「推奨案で進めて」)。
 *
 * スマホの幅 (Pixel 7) で約 5.0 枚あった。保有銘柄 (ポートフォリオ・銘柄の追加・一覧・改善提案・分配金) /
 * リターン・コスト / 積立・貯蓄計画 / 外貨・為替 の 4 つに分け、ボタンで切り替える。どの面も描いたまま (`hidden`)。
 */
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
import { MutualFundsPage, initialMutualFundsView } from '../MutualFundsPage';
import { MUTUAL_FUNDS_VIEWS } from '../../data/screenViews';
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
  await act(async () => root!.render(createElement(MutualFundsPage)));
  await waitForElement(() => container.querySelector('[data-mutual-funds-views]'), '投資信託の面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-mutual-funds-view][aria-pressed="true"]')?.getAttribute('data-mutual-funds-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-mutual-funds-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-mutual-funds-panel') ?? '');
const headingsIn = (key: string): string =>
  Array.from(q(`[data-mutual-funds-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('投資信託 —— 11 の区画を 4 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は保有銘柄だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-mutual-funds-view]')).map((b) => b.textContent);
    expect(labels).toEqual(MUTUAL_FUNDS_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('holdings');
    expect(shownPanels()).toEqual(['holdings']);
  });

  it('面ごとに、そこに属する区画が入っている', async () => {
    await mount();
    expect(headingsIn('holdings')).toContain('ポートフォリオ');
    expect(headingsIn('holdings')).toContain('銘柄を追加');
    expect(headingsIn('holdings')).toContain('保有銘柄');
    expect(headingsIn('holdings')).toContain('直近の分配金');
    expect(headingsIn('analysis')).toContain('トータルリターン・リスク');
    expect(headingsIn('analysis')).toContain('実質コスト');
    expect(headingsIn('plan')).toContain('ドルコスト平均法シミュレーション');
    expect(headingsIn('plan')).toContain('積立シミュレーション');
    expect(headingsIn('plan')).toContain('貯蓄計画');
    expect(headingsIn('fx')).toContain('外貨換算・為替損益');
    expect(headingsIn('holdings')).not.toContain('貯蓄計画');
  });

  it('★ 区画はどれもどれかの面の中に在る (取り残した区画が無い)', async () => {
    await mount();
    const sections = Array.from(container.querySelectorAll('section.data-section'));
    expect(sections.length).toBeGreaterThanOrEqual(11);
    const outside = sections
      .filter((sec) => sec.closest('[data-mutual-funds-panel]') === null)
      .map((sec) => sec.querySelector('h2, h3')?.textContent ?? '');
    expect(outside).toEqual([]);
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of MUTUAL_FUNDS_VIEWS) {
      await act(async () => q(`[data-mutual-funds-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('mutual-funds', { view: 'fx' });
    await mount();
    expect(shownPanels()).toEqual(['fx']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → 保有銘柄', () => {
    expect(initialMutualFundsView('plan')).toBe('plan');
    expect(initialMutualFundsView('chocolate')).toBe('holdings');
    expect(initialMutualFundsView('toString')).toBe('holdings');
    expect(initialMutualFundsView(undefined)).toBe('holdings');
  });
});
