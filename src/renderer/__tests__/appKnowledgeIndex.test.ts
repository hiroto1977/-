/** @vitest-environment jsdom */
/**
 * アプリの中身の索引の実物 (`appKnowledgeIndex.ts`) —— 全画面から組んだ索引で、利用者が実際に尋ねる形が
 * 正しい画面と面へ届くこと、画面の中の物の名前がその画面に本当に在ること、案内した面で画面が開くこと。
 *
 * 2026-12-08: 利用者は「カカオ・クラフトチョコ」がどこに在るか分からなかった (サイドバーに出ない
 * 4 つ目の面)。その問いが、この索引からそのまま答えられることを背骨に置く。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { APP_KNOWLEDGE } from '../appKnowledgeIndex';
import { SERVICES } from '../services';
import { findInApp } from '../data/appKnowledge';
import { FARM_VIEWS, SCREEN_KEYWORDS, SCREEN_VIEWS } from '../data/screenViews';
import { SCREEN_SECTIONS } from '../data/screenSections.generated';
import { navigateTo, _resetNavigationIntentForTests } from '../navigate';
import { replyTo } from '../data/chatbot';
import { buildOrgIndex, type RawOrg, type RawTeam } from '../data/chatOrg';
import { CAPABILITIES } from '../data/voiceCapabilities';
import { org as registryOrg, teams as registryTeams } from '../../../orchestration/registry.json';
import { _resetCollectionSubscribersForTests } from '../data/useCollection';
import { resetRecordStore } from './recordStoreHarness';
import { waitForElement } from './jsdomWait';
import { readOriginalSource } from '../../shared/__tests__/originalSource';
import { stripComments } from '../../shared/__tests__/stripNonCode';
import type { ServiceId } from '../../shared/serviceId';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const top = (q: string): string => {
  const hit = findInApp(q, APP_KNOWLEDGE, 3, [])[0];
  return hit === undefined ? '(なし)' : `${hit.entry.id}${hit.view ? '/' + hit.view.key : ''}`;
};

describe('実物の索引で、尋ねる形が正しい画面へ届く', () => {
  it('全画面が 1 行ずつ載る (画面を足せば索引にも載る)', () => {
    expect(APP_KNOWLEDGE.map((e) => e.id)).toEqual(SERVICES.map((s) => s.id));
  });

  it.each([
    ['カカオはどこ？', 'hydroponics/chocolate'],
    ['チョコの画面', 'hydroponics/chocolate'],
    ['いちご', 'hydroponics/chocolate'],
    ['はちみつ', 'hydroponics/beekeeping'],
    ['手取りの計算はどこ', 'tax/income'],
    ['消費税の計算', 'tax/consumption'],
    ['インボイスはどこ', 'tax/consumption'],
    ['還付はどこ', 'tax/consumption-refund'],
    // 2026-12-15: 「消費税」と「還付」の両方を名前に持つ面を選ぶ (前は同点で消費税の面へ届いていた)。
    ['消費税の還付はどこ', 'tax/consumption-refund'],
    ['関税はどこ', 'tax/trade'],
    ['固定資産税はどこ', 'tax/assets'],
    ['福利厚生はどこ', 'tax/welfare'],
    ['節税はどこ', 'tax/saving'],
    ['バックアップはどこ', 'settings/data'],
    ['パスワードはどこ', 'settings/vault'],
    ['請求書を作りたい', 'docstudio'],
    ['給与明細', 'docstudio'],
    ['見積書', 'docstudio'],
    ['売上はどこ？', 'sales'],
    ['数値パラメータはどこ', 'settings/parameters'],
    ['接続状況ハブ', 'settings'],
  ])('「%s」→ %s', (q, want) => {
    expect(top(q)).toBe(want);
  });

  it('節の名前で見つけたときは、その節の名前も言う', () => {
    const hit = findInApp('接続状況ハブはどこ', APP_KNOWLEDGE, 3, [])[0]!;
    expect(hit.item).toBe('接続状況ハブ');
  });

  it('全画面の節の名前が索引に入っている (表は全画面から自動で集めた物)', () => {
    const withSections = APP_KNOWLEDGE.filter((e) => e.sections.length > 0);
    expect(withSections.length).toBe(Object.keys(SCREEN_SECTIONS).length);
    expect(withSections.length).toBeGreaterThanOrEqual(60);
  });

  it('対照: どの画面にも関わらない問いは何も返さない', () => {
    expect(top('こんにちは')).toBe('(なし)');
    expect(top('天気は？')).toBe('(なし)');
  });

  it('コンシェルジュが実物の索引で「カカオはどこ？」に行き方で答える', () => {
    const ctx = {
      services: SERVICES.map((s) => ({ id: s.id, label: s.label, description: s.description })),
      org: buildOrgIndex(registryOrg as RawOrg, registryTeams as readonly RawTeam[]),
      capabilities: CAPABILITIES,
      knowledge: APP_KNOWLEDGE,
    };
    const r = replyTo('カカオはどこ？', ctx);
    expect(r.navigateTo).toBe('hydroponics');
    expect(r.navigateView).toBe('chocolate');
    expect(r.text).toContain('行き方: メニューの「🛠 開発・製造・現場」 → 「水耕栽培・養蜂・養殖」 → 画面の上のボタン「カカオ・クラフトチョコ」');
  });
});

describe('画面の中の物の名前は、その画面に本当に在る', () => {
  const pageSource = (id: ServiceId): string => {
    const def = SERVICES.find((s) => s.id === id);
    if (def === undefined) throw new Error(`${id} が画面の一覧に無い`);
    const page = stripComments(readOriginalSource(resolve(__dirname, `../pages/${def.page.name}.tsx`)));
    // 8 士業の画面は共有の部品 (`ShigyoConsole`) を描くだけなので、その部品も画面の中身として読む (2026-12-13)。
    return page.includes("from '../components/ShigyoConsole'")
      ? page + stripComments(readOriginalSource(resolve(__dirname, '../components/ShigyoConsole.tsx')))
      : page;
  };

  it.each(Object.entries(SCREEN_KEYWORDS))('%s', (id, words) => {
    const src = pageSource(id as ServiceId);
    const missing = (words ?? []).filter((w) => !src.includes(w));
    expect(missing).toEqual([]);
  });

  it('針は注記の中の言及を数えない (標本)', () => {
    expect(stripComments('/* バックアップ */ const a = 1;')).not.toContain('バックアップ');
    expect(stripComments("const a = 'バックアップ';")).toContain('バックアップ');
  });

  /** 面を持つ画面と、その画面が読む面の定数の名前。 */
  const VIEWS_CONST: Readonly<Record<string, string>> = { hydroponics: 'FARM_VIEWS', overview: 'OVERVIEW_VIEWS', tax: 'TAX_VIEWS', food: 'FOOD_VIEWS', 'product-cost': 'PRODUCT_COST_VIEWS', settings: 'SETTINGS_VIEWS', 'real-estate': 'REAL_ESTATE_VIEWS', funding: 'FUNDING_VIEWS', connectors: 'CONNECTORS_VIEWS', docstudio: 'DOCSTUDIO_VIEWS', business: 'BUSINESS_VIEWS', security: 'SECURITY_VIEWS', kpi: 'KPI_VIEWS', 'mutual-funds': 'MUTUAL_FUNDS_VIEWS', stocks: 'STOCKS_VIEWS', vrio: 'VRIO_VIEWS', docker: 'DOCKER_VIEWS', watch: 'WATCH_VIEWS', charts: 'CHARTS_VIEWS', teamradar: 'TEAM_RADAR_VIEWS', 'tax-accountant': 'SHIGYO_VIEWS', 'cpa': 'SHIGYO_VIEWS', 'labor-consultant': 'SHIGYO_VIEWS', 'lawyer': 'SHIGYO_VIEWS', 'judicial-scrivener': 'SHIGYO_VIEWS', 'admin-scrivener': 'SHIGYO_VIEWS', 'sme-consultant': 'SHIGYO_VIEWS', 'patent-attorney': 'SHIGYO_VIEWS' };

  it('面の台帳の画面は、面の名前を自分で書かずに台帳から描く', () => {
    for (const id of Object.keys(SCREEN_VIEWS)) {
      const src = pageSource(id as ServiceId);
      for (const v of SCREEN_VIEWS[id as ServiceId] ?? []) expect(src).not.toContain(`'${v.label}'`);
      expect(src).toContain(VIEWS_CONST[id]);
    }
    // 台帳と、画面が読む定数の名前の対応は両方向 (面を持つ画面を足したら、ここにも足す)。
    expect(Object.keys(VIEWS_CONST).sort()).toEqual(Object.keys(SCREEN_VIEWS).sort());
  });
});

describe('案内した面で画面が開く (`NavigationIntent.view`)', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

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

  beforeEach(async () => {
    await resetRecordStore();
    _resetCollectionSubscribersForTests();
    _resetNavigationIntentForTests();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    container.remove();
  });

  async function mount(): Promise<void> {
    const def = SERVICES.find((s) => s.id === 'hydroponics')!;
    root = createRoot(container);
    await act(async () => root!.render(createElement(def.page)));
    await waitForElement(() => container.querySelector('[data-farm-views]'), '面を切り替えるボタン');
  }

  const pressed = (): string | null =>
    container.querySelector('[data-farm-view][aria-pressed="true"]')?.getAttribute('data-farm-view') ?? null;

  it('面のボタンは台帳の名前と並びで出る', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-farm-view]')).map((b) => b.textContent);
    expect(labels).toEqual(FARM_VIEWS.map((v) => v.label));
  });

  it('指示が無ければ水耕栽培から', async () => {
    await mount();
    expect(pressed()).toBe('hydroponics');
  });

  it('カカオの面を指して開けば、カカオの面から始まる (1 度だけ)', async () => {
    navigateTo('hydroponics', { view: 'chocolate' });
    await mount();
    expect(pressed()).toBe('chocolate');
    await act(async () => root!.unmount());
    root = null;
    await mount();
    expect(pressed()).toBe('hydroponics');
  });

  it('読めない面の鍵は水耕栽培へ倒す', async () => {
    navigateTo('hydroponics', { view: 'nope' });
    await mount();
    expect(pressed()).toBe('hydroponics');
  });

  it('別の画面宛ての指示では面を変えない', async () => {
    navigateTo('tax', { view: 'chocolate' });
    await mount();
    expect(pressed()).toBe('hydroponics');
  });
});
