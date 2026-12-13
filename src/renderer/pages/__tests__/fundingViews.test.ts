/** @vitest-environment jsdom */
/**
 * 資金調達レーダーの画面の 4 つの面 (2026-12-13 · 利用者の依頼「オススメで」)。
 *
 * 全画面をスマホの幅 (Pixel 7) で測り直すと、いちばん長いのはこの画面で約 8.7 枚あった (サマリー・制度の判定・
 * 申請書類の下書き・グラフ 7 つ・案件一覧を縦に並べていた)。サマリー / 使える制度 / 申請書類の下書き / グラフ・見通し
 * の 4 つに分け、ボタンで切り替える。どの面も描いたまま (`hidden`) —— 切り替えても打ち込んだ値を失わない。
 * 案件一覧はサマリーの面の末尾に置く (同じ面の印を 2 つの区画が持つ —— 間にグラフの面が挟まるため)。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FundingPage, initialFundingView } from '../FundingPage';
import { FUNDING_VIEWS } from '../../data/screenViews';
import { navigateTo, _resetNavigationIntentForTests } from '../../navigate';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement, waitForText } from '../../__tests__/jsdomWait';
import { SNAPSHOT } from '../../data/snapshot';
import {
  aggregateByKind,
  barData,
  cashRunway,
  debtServiceMetrics,
  expectedScenario,
  fundingCostMetrics,
  fundingDiversification,
  fundingQualityScore,
  fundingTermStructure,
  monthlyFlow,
  radarScores,
  scenarioRunways,
  summarize,
  type FundingItem,
} from '../../../shared/funding';

/** 案件の入った payload (`fundingDscrWindow.test.ts` と同じ組み方 —— 共有の純粋関数から組む)。 */
const ITEMS: FundingItem[] = [
  {
    id: 'f-bank', kind: 'loan', name: '民間金融機関 運転資金融資', amount: 10_000_000,
    status: 'received', month: '2026-02', repayable: true,
    repayment: { annualRate: 0.022, months: 60, startMonth: '2026-03' },
  },
];
function payload(): typeof SNAPSHOT.funding {
  const byKind = aggregateByKind(ITEMS);
  const monthly = monthlyFlow(ITEMS, {});
  const summary = summarize(ITEMS);
  return {
    ...SNAPSHOT.funding,
    items: ITEMS,
    byKind,
    radar: radarScores(byKind),
    monthly,
    bars: barData(byKind),
    summary,
    runway: cashRunway(monthly, 5_000_000),
    scenario: expectedScenario(ITEMS),
    scenarioRunways: scenarioRunways(ITEMS, { openingBalance: 5_000_000 }),
    qualityScore: fundingQualityScore(summary),
    diversification: fundingDiversification(byKind),
    termStructure: fundingTermStructure(ITEMS),
    debtService: debtServiceMetrics(monthly),
    costMetrics: fundingCostMetrics(ITEMS, summary),
  } as typeof SNAPSHOT.funding;
}
let withItems = true;

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0-web'),
    listConfigured: () => Promise.resolve(withItems ? ['funding'] : []),
    fetchSnapshot: () =>
      Promise.resolve(withItems ? { ok: true, data: payload() } : { ok: false, code: 'x', message: 'x' }),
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
  withItems = true;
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
  await act(async () => root!.render(createElement(FundingPage)));
  await waitForElement(() => container.querySelector('[data-funding-views]'), '資金調達レーダーの面のボタン');
  if (withItems) await waitForText(() => container.textContent ?? '', '民間金融機関 運転資金融資');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-funding-view][aria-pressed="true"]')?.getAttribute('data-funding-view') ?? null;
/** 見えている面の鍵 (同じ面の区画が 2 つ在っても 1 つに数える)。 */
const shownPanels = (): string[] => [
  ...new Set(
    Array.from(container.querySelectorAll<HTMLElement>('[data-funding-panel]'))
      .filter((p) => !p.hidden)
      .map((p) => p.getAttribute('data-funding-panel') ?? ''),
  ),
];
const headingsIn = (key: string): string =>
  Array.from(container.querySelectorAll<HTMLElement>(`[data-funding-panel="${key}"]`))
    .flatMap((p) => Array.from(p.querySelectorAll('h2, h3')))
    .map((h) => h.textContent ?? '')
    .join(' / ');

describe('資金調達レーダー —— 10 の区画を 4 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定はサマリーだけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-funding-view]')).map((b) => b.textContent);
    expect(labels).toEqual(FUNDING_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('summary');
    expect(shownPanels()).toEqual(['summary']);
  });

  it('面ごとに、そこに属する区画が入っている (区画は 1 つの面にだけ在る)', async () => {
    await mount();
    expect(headingsIn('summary')).toContain('サマリー');
    expect(headingsIn('summary')).toContain('案件一覧');
    expect(headingsIn('eligibility')).toContain('使える制度の判定');
    expect(headingsIn('draft')).toContain('申請書類の下書きを作る');
    expect(headingsIn('charts')).toContain('レーダーチャート');
    expect(headingsIn('charts')).toContain('累計キャッシュ残高');
    expect(headingsIn('summary')).not.toContain('レーダーチャート');
    expect(headingsIn('charts')).not.toContain('案件一覧');
  });

  it('★ 区画の見出しはどれも、どれかの面の中に在る (面の外に取り残した区画が無い)', async () => {
    await mount();
    const outside = Array.from(container.querySelectorAll('h2, h3'))
      .filter((h) => h.closest('[data-funding-panel]') === null)
      .map((h) => h.textContent ?? '')
      .filter((t) => t !== '');
    expect(outside).toEqual([]);
  });

  it('案件がまだ無いとき: 「更新」の案内はグラフ・見通しの面に入る (面の外に取り残さない)', async () => {
    withItems = false;
    await mount();
    expect(headingsIn('charts')).toContain('データ');
    expect(headingsIn('summary')).not.toContain('案件一覧');
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of FUNDING_VIEWS) {
      await act(async () => q(`[data-funding-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('funding', { view: 'draft' });
    await mount();
    expect(shownPanels()).toEqual(['draft']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → サマリー', () => {
    expect(initialFundingView('charts')).toBe('charts');
    expect(initialFundingView('chocolate')).toBe('summary');
    expect(initialFundingView('toString')).toBe('summary');
    expect(initialFundingView(undefined)).toBe('summary');
  });
});
