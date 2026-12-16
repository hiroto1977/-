/** @vitest-environment jsdom */
/**
 * ホームの「自分の事業の道具箱」(2026-12-16) —— 実物の部品を描いて、選んで、押す。
 *
 * 型を選ぶ → 道具が増える → 端末に残る → 描き直すと戻る、道具を押す → その画面の面・書類まで開く、
 * 一覧に無い事業は道具を 1 つずつ足す、を通しで見る。保存先は実物の localStorage (jsdom)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BusinessKitPanel } from '../BusinessKitPanel';
import { KIT_TOOLS } from '../../data/businessKit';
import { BUSINESS_KIT_KEY, loadKitSettings } from '../../data/businessKitStore';
import { onNavigate, takeNavigationIntent, _resetNavigationIntentForTests } from '../../navigate';

let container: HTMLDivElement;
let root: Root | null = null;
let visited: string[] = [];
let stop: (() => void) | null = null;

beforeEach(() => {
  localStorage.clear();
  _resetNavigationIntentForTests();
  visited = [];
  stop = onNavigate((id) => visited.push(id));
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  vi.restoreAllMocks();
  stop?.();
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(BusinessKitPanel));
  });
}

async function remount(): Promise<void> {
  await act(async () => root?.unmount());
  await mount();
}

function q<T extends HTMLElement = HTMLElement>(sel: string): T {
  const el = container.querySelector<T>(sel);
  if (el === null) throw new Error(`${sel} が無い`);
  return el;
}

async function click(sel: string): Promise<void> {
  const el = q(sel);
  await act(async () => {
    el.click();
  });
}

const tools = (): string[] => [...container.querySelectorAll('[data-kit-tool]')].map((e) => e.getAttribute('data-kit-tool') ?? '');
const commonKeys = KIT_TOOLS.filter((t) => t.for === 'all').map((t) => t.key);

describe('自分の事業の道具箱', () => {
  it('★ 何も選んでいなくても共通の道具が入っており、一覧は閉じている (ホームを長くしない)', async () => {
    await mount();
    expect(tools()).toEqual(commonKeys);
    expect(q('[data-home-kit]').getAttribute('data-home-kit')).toBe(String(commonKeys.length));
    expect(q<HTMLDetailsElement>('[data-kit-list]').open).toBe(false);
    expect(q('[data-kit-list] > summary').textContent).toBe(`使う道具を見る（${commonKeys.length} 個）`);
    expect([...container.querySelectorAll('[data-kit-type]')].every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
  });

  it('★ 型を選ぶと道具が増えて一覧が開き、端末に残る。描き直すと戻る', async () => {
    await mount();
    await click('[data-kit-type="food"]');
    expect(q('[data-kit-type="food"]').getAttribute('aria-pressed')).toBe('true');
    expect(tools()).toContain('food-hygiene');
    expect(q<HTMLDetailsElement>('[data-kit-list]').open).toBe(true);
    expect(q('[data-kit-stage="make"] .home-jump-title').textContent).toBe('仕入れる・作る');
    await click('[data-kit-type="employer"]');
    expect(tools()).toContain('roudou');
    expect(JSON.parse(localStorage.getItem(BUSINESS_KIT_KEY) ?? 'null')).toEqual({ types: ['food', 'employer'], added: [], removed: [] });
    const before = tools();
    await remount();
    expect(tools()).toEqual(before);
    expect(q<HTMLDetailsElement>('[data-kit-list]').open).toBe(true);
    // もう 1 度押すと外れる。
    await click('[data-kit-type="food"]');
    expect(tools()).not.toContain('food-hygiene');
    expect(loadKitSettings().settings.types).toEqual(['employer']);
  });

  it('★ 道具を押すと、その画面の面・書類まで 1 度で開く', async () => {
    await mount();
    await click('[data-kit-type="food"]');
    await click('[data-kit-tool="food-hygiene"]');
    expect(visited).toEqual(['food']);
    expect(takeNavigationIntent('food')).toEqual({ view: 'hygiene' });
    await click('[data-kit-tool="invoice"]');
    expect(visited).toEqual(['food', 'docstudio']);
    expect(takeNavigationIntent('docstudio')).toEqual({ doc: 'invoice' });
    // 面も書類も無い道具は、古い指示を持ち越さずに画面だけ開く。
    await click('[data-kit-tool="kpi"]');
    await click('[data-kit-tool="sales"]');
    expect(visited.at(-1)).toBe('sales');
    expect(takeNavigationIntent('sales')).toBeNull();
    expect(takeNavigationIntent('kpi')).toBeNull();
  });

  it('★ 一覧に無い事業: 道具を 1 つずつ足す・外すと道具箱が変わり、端末に残る', async () => {
    await mount();
    expect(q('[data-kit-edit] > summary').textContent).toBe(`道具を足す・外す（全 ${KIT_TOOLS.length} 個）`);
    const hygiene = q<HTMLInputElement>('[data-kit-check="food-hygiene"]');
    const sales = q<HTMLInputElement>('[data-kit-check="sales"]');
    expect(hygiene.checked).toBe(false);
    expect(sales.checked).toBe(true);
    await click('[data-kit-check="food-hygiene"]');
    await click('[data-kit-check="sales"]');
    expect(tools()).toContain('food-hygiene');
    expect(tools()).not.toContain('sales');
    expect(loadKitSettings().settings).toEqual({ types: [], added: ['food-hygiene'], removed: ['sales'] });
    await remount();
    expect(q<HTMLInputElement>('[data-kit-check="food-hygiene"]').checked).toBe(true);
    expect(q<HTMLInputElement>('[data-kit-check="sales"]').checked).toBe(false);
  });

  it('★ 端末に残せなくても選んだ内容は画面に残り、残せなかったと言う', async () => {
    await mount();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    await click('[data-kit-type="farm"]');
    expect(tools()).toContain('farm-hydro');
    expect(q('[data-kit-save-error]').textContent).toContain('選択をこの端末に残せませんでした');
  });

  it('壊れた保存値は「選んでいない」として描く (知らない鍵を道具にしない)', async () => {
    localStorage.setItem(BUSINESS_KIT_KEY, JSON.stringify({ types: ['nope', 7], added: ['x'], removed: 'y' }));
    await mount();
    expect(tools()).toEqual(commonKeys);
    expect(container.querySelector('[data-kit-unreadable]')).toBeNull();
  });
});
