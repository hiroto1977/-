/** @vitest-environment jsdom */
/**
 * 書類スタジオの面 (2026-12-13 · 利用者の依頼「マージして進めて」)。
 *
 * スマホの幅で約 8.1 枚あった。左の列 (書類を選ぶ / 入力 / 交付前の確認・手順) を 3 つの面に分け、
 * 書面 (紙) は面の外でいつも見える —— 入力しながら紙を見る使い方と印刷を変えない。どの面も描いたまま (`hidden`)。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DocstudioPage, initialDocstudioView } from '../DocstudioPage';
import { DOCSTUDIO_VIEWS } from '../../data/screenViews';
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
  localStorage.clear();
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
  await act(async () => root!.render(createElement(DocstudioPage)));
  await waitForElement(() => container.querySelector('[data-docstudio-views]'), '書類スタジオの面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null =>
  q('[data-docstudio-view][aria-pressed="true"]')?.getAttribute('data-docstudio-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-docstudio-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-docstudio-panel') ?? '');
const inPanel = (key: string, sel: string): boolean =>
  q(`[data-docstudio-panel="${key}"]`)?.querySelector(sel) != null;

describe('書類スタジオ —— 左の列を 3 つの面に分け、書面 (紙) はいつも見える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は「書類を選ぶ」だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-docstudio-view]')).map((b) => b.textContent);
    expect(labels).toEqual(DOCSTUDIO_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('pick');
    expect(shownPanels()).toEqual(['pick']);
  });

  it('面ごとに、そこに属する欄が入っている (欄は 1 つの面にだけ在る)', async () => {
    await mount();
    expect(inPanel('pick', '[data-doc-search]')).toBe(true);
    expect(inPanel('pick', '[data-legal-panel]')).toBe(true);
    expect(inPanel('input', '[data-blank-guide]')).toBe(true);
    expect(inPanel('input', 'input:not([type="search"])')).toBe(true);
    expect(inPanel('check', '[data-check-panel]')).toBe(true);
    expect(inPanel('check', '[data-triage-panel]')).toBe(true);
    expect(inPanel('input', '[data-doc-search]')).toBe(false);
    expect(inPanel('pick', '[data-check-panel]')).toBe(false);
  });

  it('★ 左の列の中身はどれもどれかの面の中に在る (取り残した欄が無い)', async () => {
    await mount();
    const side = q('[data-docstudio-views]')!.parentElement!;
    const children = Array.from(side.children);
    // 面のボタンの後ろは、面だけ。
    expect(children[0]?.hasAttribute('data-docstudio-views')).toBe(true);
    const rest = children.slice(1);
    expect(rest.map((c) => c.getAttribute('data-docstudio-panel'))).toEqual(DOCSTUDIO_VIEWS.map((v) => v.key));
    // 区画 (Section) と交付前チェック・事業仕分け・法的な位置づけは、どれも面の中。
    const blocks = Array.from(side.querySelectorAll('.data-section, [data-check-panel], [data-triage-panel], [data-legal-panel]'));
    expect(blocks.length).toBeGreaterThan(3);
    expect(blocks.filter((b) => b.closest('[data-docstudio-panel]') === null)).toEqual([]);
  });

  it('★ 書面 (紙) は面の外に在り、どの面を開いても隠れない', async () => {
    await mount();
    for (const v of DOCSTUDIO_VIEWS) {
      await act(async () => q(`[data-docstudio-view="${v.key}"]`)!.click());
      const paper = q('.ds-paper');
      expect(paper).not.toBeNull();
      expect(paper!.closest('[hidden]')).toBeNull();
    }
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    for (const v of DOCSTUDIO_VIEWS) {
      await act(async () => q(`[data-docstudio-view="${v.key}"]`)!.click());
      expect(pressed()).toBe(v.key);
      expect(shownPanels()).toEqual([v.key]);
    }
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('docstudio', { view: 'check' });
    await mount();
    expect(shownPanels()).toEqual(['check']);
  });

  it('書類を名指して開くと入力の面が出て、その書類の欄が見える', async () => {
    navigateTo('docstudio', { doc: 'kabunushi-meibo' });
    await mount();
    expect(shownPanels()).toEqual(['input']);
    const sh = await waitForElement(() => q('[data-shareholder-inputs]'), '株主の欄');
    expect(sh.closest('[hidden]')).toBeNull();
  });

  it('最初の面の決め方: 面の鍵 → その面 / 書類・取り込み → 入力 / それ以外 → 書類を選ぶ', () => {
    expect(initialDocstudioView({ view: 'check' })).toBe('check');
    expect(initialDocstudioView({ view: 'check', doc: 'kessan' })).toBe('check');
    expect(initialDocstudioView({ doc: 'kessan' })).toBe('input');
    expect(initialDocstudioView({ action: 'import-overview' })).toBe('input');
    expect(initialDocstudioView({ query: '残業' } as never)).toBe('pick');
    expect(initialDocstudioView({ view: 'toString' })).toBe('pick');
    expect(initialDocstudioView(null)).toBe('pick');
  });
});

/**
 * 2026-12-15 (利用者の依頼「終わったらマージして進めて」): 「書類を選ぶ」の面の書式の一覧 (59 件) がスマホで約 2.3 画面あった。
 * 何も絞っていないときは分類ごとに畳み、選んでいる書式の分類だけを開く。絞ると当たった物を全部出す。
 */
describe('書類スタジオ —— 書式の一覧は、絞っていないとき分類ごとに畳む', () => {
  const groups = (): HTMLDetailsElement[] => Array.from(container.querySelectorAll<HTMLDetailsElement>('[data-doc-group]'));
  const typeSearch = async (text: string): Promise<void> => {
    const input = q('[data-doc-search]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('★ 開いているのは選んでいる書式の分類だけで、どの書式もどれかの畳みの中に在る', async () => {
    await mount();
    const all = groups();
    expect(all.length).toBeGreaterThanOrEqual(5);
    const open = all.filter((d) => d.open).map((d) => d.getAttribute('data-doc-group'));
    const selected = q('[data-doc-id].primary');
    expect(selected).not.toBeNull();
    const selectedGroup = selected!.closest('[data-doc-group]')?.getAttribute('data-doc-group');
    expect(open).toEqual([selectedGroup]);
    // 59 の書式は 1 つも取り残さない (畳みの外に並ぶ書式ボタンが無い)。
    const buttons = Array.from(container.querySelectorAll('[data-doc-id]'));
    expect(buttons.length).toBeGreaterThanOrEqual(50);
    expect(buttons.filter((b) => b.closest('[data-doc-group]') === null)).toEqual([]);
  });

  it('別の分類の書式を選ぶと、その分類が開く', async () => {
    await mount();
    const closed = groups().find((d) => !d.open)!;
    const target = closed.querySelector<HTMLElement>('[data-doc-id]')!;
    await act(async () => target.click());
    expect(closed.open).toBe(true);
  });

  it('★ 検索・分類・法的な位置づけで絞ると畳まず、当たった物を全部出す', async () => {
    await mount();
    await typeSearch('残業');
    expect(groups()).toEqual([]);
    expect(container.querySelectorAll('[data-doc-id]').length).toBeGreaterThan(0);
    await typeSearch('');
    expect(groups().length).toBeGreaterThan(0);
    await act(async () => q('[data-legal-filter="mandatory"]')!.click());
    expect(groups()).toEqual([]);
    await act(async () => q('[data-legal-filter="all"]')!.click());
    const cat = Array.from(container.querySelectorAll<HTMLElement>('[data-cat]')).find((b) => b.getAttribute('data-cat') !== 'すべて')!;
    await act(async () => cat.click());
    expect(groups()).toEqual([]);
  });
});
