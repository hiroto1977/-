/** @vitest-environment jsdom */
/**
 * 可視化の画面の 3 つの面 (2026-12-14 · 利用者の依頼「終わったらマージして進めて」)。
 *
 * スマホの幅 (Pixel 7) で約 2.0 枚あった (折れ線・円・レーダーの 3 つの図が縦に並んでいた)。
 * 図を面に分けてボタンで切り替える。題材の選び方と自己検査は面の外 (どの図にも効く)。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ChartsPage, initialChartsView } from '../ChartsPage';
import { CHARTS_VIEWS } from '../../data/screenViews';
import { navigateTo, _resetNavigationIntentForTests } from '../../navigate';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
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
  await act(async () => root!.render(createElement(ChartsPage)));
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const shown = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-charts-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-charts-panel') ?? '');

describe('可視化 —— 図を面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は連携だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-charts-view]')).map((b) => b.textContent);
    expect(labels).toEqual(CHARTS_VIEWS.map((v) => v.label));
    expect(shown()).toEqual(['linked']);
    expect(q('[data-charts-view="linked"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('面ごとに、その図の区画が入っている (どれも描いたまま)', async () => {
    await mount();
    expect(q('[data-charts-panel="linked"]')!.textContent).toContain('連携する 4 つの図');
    expect(q('[data-charts-panel="line"]')!.textContent).toContain('折れ線グラフ');
    expect(q('[data-charts-panel="pie"]')!.textContent).toContain('円グラフ');
    expect(q('[data-charts-panel="radar"]')!.textContent).toContain('レーダーチャート');
  });

  it('★ 題材の選び方と自己検査は面の外にある (どの図を選んでも見える)', async () => {
    await mount();
    const selfCheck = Array.from(container.querySelectorAll('h2, h3')).find((h) => (h.textContent ?? '').includes('自己検査'));
    expect(selfCheck).toBeDefined();
    expect(selfCheck!.closest('[data-charts-panel]')).toBeNull();
    const views = q('[data-charts-views]')!;
    expect(views.closest('[data-charts-panel]')).toBeNull();
  });

  it('ボタンを押すとその面だけが見え、押したボタンが選ばれた状態になる', async () => {
    await mount();
    await act(async () => q('[data-charts-view="pie"]')!.click());
    expect(shown()).toEqual(['pie']);
    expect(q('[data-charts-view="pie"]')!.getAttribute('aria-pressed')).toBe('true');
    await act(async () => q('[data-charts-view="radar"]')!.click());
    expect(shown()).toEqual(['radar']);
  });

  it('面を名指して開くと、その面が出る', async () => {
    navigateTo('charts', { view: 'radar' });
    await mount();
    expect(shown()).toEqual(['radar']);
  });

  it('最初の面の決め方: 面の鍵 → その面 / 読めない物 → 最初の面 (連携)', () => {
    expect(initialChartsView('pie')).toBe('pie');
    expect(initialChartsView('line')).toBe('line');
    expect(initialChartsView('nope')).toBe('linked');
    expect(initialChartsView(undefined)).toBe('linked');
  });
});
