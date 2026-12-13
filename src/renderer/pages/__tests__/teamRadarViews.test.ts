/** @vitest-environment jsdom */
/**
 * チームレーダーの画面の 3 つの面 (2026-12-13 · 利用者の依頼「推奨案で進めて」)。
 *
 * スマホの幅 (Pixel 7) で約 4.6 枚あった。スキル (レーダーチャートとメンバー編集) / 気分 (感情ウェルビーイング) /
 * 個別面談 の 3 つに分け、ボタンで切り替える。名前の変更と保存・書き出しは面の外 (どの面からでも使う)。
 */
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
import { TeamRadarPage, initialTeamRadarView } from '../TeamRadarPage';
import { TEAM_RADAR_VIEWS } from '../../data/screenViews';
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
  await act(async () => root!.render(createElement(TeamRadarPage)));
  await waitForElement(() => container.querySelector('[data-teamradar-views]'), 'チームレーダーの面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-teamradar-view][aria-pressed="true"]')?.getAttribute('data-teamradar-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-teamradar-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-teamradar-panel') ?? '');
const headingsIn = (key: string): string =>
  Array.from(q(`[data-teamradar-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('チームレーダー —— 4 つの区画を 3 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定はスキルだけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-teamradar-view]')).map((b) => b.textContent);
    expect(labels).toEqual(TEAM_RADAR_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('skill');
    expect(shownPanels()).toEqual(['skill']);
  });

  it('面ごとに、そこに属する区画が入っている', async () => {
    await mount();
    expect(headingsIn('skill')).toContain('レーダーチャート プレビュー');
    expect(headingsIn('skill')).toContain('メンバー編集');
    expect(headingsIn('wellbeing')).toContain('感情ウェルビーイング・レーダー');
    expect(headingsIn('care')).toContain('メンバーケア / 評価支援');
    expect(headingsIn('skill')).not.toContain('感情ウェルビーイング');
  });

  it('★ 面の外に在る区画は「名前の変更」と「保存 / エクスポート」だけ (取り残した区画が無い)', async () => {
    await mount();
    const sections = Array.from(container.querySelectorAll('section.data-section'));
    expect(sections.length).toBeGreaterThanOrEqual(6);
    const outside = sections
      .filter((sec) => sec.closest('[data-teamradar-panel]') === null)
      .map((sec) => sec.querySelector('h2, h3')?.textContent ?? '');
    expect(outside).toHaveLength(2);
    expect(outside[0]).toContain('メタ情報 / 名前の変更');
    expect(outside[1]).toContain('保存 / エクスポート');
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of TEAM_RADAR_VIEWS) {
      await act(async () => q(`[data-teamradar-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('teamradar', { view: 'care' });
    await mount();
    expect(shownPanels()).toEqual(['care']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → スキル', () => {
    expect(initialTeamRadarView('wellbeing')).toBe('wellbeing');
    expect(initialTeamRadarView('chocolate')).toBe('skill');
    expect(initialTeamRadarView('toString')).toBe('skill');
    expect(initialTeamRadarView(undefined)).toBe('skill');
  });
});
