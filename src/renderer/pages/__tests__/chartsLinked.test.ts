/** @vitest-environment jsdom */
/**
 * 可視化の「連携」の面 (2026-12-30 · 利用者の依頼「折れ線・棒・円・レーダーを全て連携させた形で組んで」)。
 *
 * 実物の画面を描いて、時点と項目を実際に選ぶ。4 つの図が同じ選び方に付いていくことを、
 * 図の題・棒の高さ・目立たせる印・文で見る。期待値は、表と純関数 (`linkedViews` / `barChart`) から作る。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ChartsPage } from '../ChartsPage';
import { CHART_DATASETS } from '../../data/chartFixtures';
import { barChart } from '../../data/charts';
import { linkedSummary, linkedViews } from '../../data/linkedCharts';
import { _resetNavigationIntentForTests } from '../../navigate';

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
const all = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(sel));
const text = (sel: string): string => q(sel)?.textContent ?? '';
const click = async (sel: string): Promise<void> => {
  await act(async () => q(sel)!.click());
};
async function choose(label: string, value: string): Promise<void> {
  const el = q(`select[aria-label="${label}"]`) as HTMLSelectElement;
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const FIRST = CHART_DATASETS[0]!;
const TABLE = FIRST.table!;
const LAST = TABLE.cols.length - 1;
const caption = (kind: string): string => text(`[data-linked-chart="${kind}"] figcaption`);
const barHeights = (): number[] => all('[data-linked-chart="bar"] [data-chart-bar]').map((b) => Number(b.getAttribute('height')));
const expectedHeights = (col: number): number[] => barChart(linkedViews(TABLE, { col }).bars, { width: 320, height: 200, gutter: 52 }).bars.map((b) => b.height);
const emphasized = (kind: string): number => all(`[data-linked-chart="${kind}"] [data-chart-emphasis="true"]`).length;

describe('可視化 —— 連携する 4 つの図', () => {
  it('最初の題材は表を持ち、最初に見える面は連携。4 つの図が、いちばん新しい時点を描く', async () => {
    await mount();
    expect(TABLE.rows.length).toBeGreaterThanOrEqual(3);
    expect(all('[data-linked-chart]').map((c) => c.getAttribute('data-linked-chart'))).toEqual(['line', 'bar', 'pie', 'radar']);
    expect(all('[data-linked-chart] svg')).toHaveLength(4);
    const at = TABLE.cols[LAST]!;
    expect((q('select[aria-label="時点"]') as HTMLSelectElement).value).toBe(String(LAST));
    expect(caption('line')).toBe(`${FIRST.label}の推移（縦の線は ${at}）`);
    expect(caption('bar')).toBe(`${at}の項目ごとの値`);
    expect(caption('pie')).toBe(`${at}の割合`);
    expect(caption('radar')).toBe(`${at}と全体の平均`);
    expect(barHeights()).toEqual(expectedHeights(LAST));
    expect(all('[data-linked-chart="line"] [data-chart-mark]')).toHaveLength(1);
    expect(all('[data-linked-summary] p').map((p) => p.textContent)).toEqual(linkedSummary(TABLE, {}, FIRST.unit));
    // 項目を選んでいないうちは、どの図にも目立たせる印が無い。
    expect(['line', 'bar', 'pie', 'radar'].map(emphasized)).toEqual([0, 0, 0, 0]);
    expect(q('[data-linked-row="all"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('★ 時点を選ぶと、棒・円・レーダーの題と棒の高さ・折れ線の縦の線・文が、その時点に変わる', async () => {
    await mount();
    const before = q('[data-linked-chart="line"] [data-chart-mark]')!.getAttribute('x1');
    await choose('時点', '2');
    const at = TABLE.cols[2]!;
    expect(caption('bar')).toBe(`${at}の項目ごとの値`);
    expect(caption('pie')).toBe(`${at}の割合`);
    expect(caption('radar')).toBe(`${at}と全体の平均`);
    expect(caption('line')).toContain(`縦の線は ${at}`);
    expect(barHeights()).toEqual(expectedHeights(2));
    expect(barHeights()).not.toEqual(expectedHeights(LAST));
    expect(q('[data-linked-chart="line"] [data-chart-mark]')!.getAttribute('x1')).not.toBe(before);
    expect(all('[data-linked-summary] p').map((p) => p.textContent)).toEqual(linkedSummary(TABLE, { col: 2 }, FIRST.unit));
    // レーダーの 1 つ目の系列 (選んだ時点) の名前も変わる。
    expect(text('[data-linked-chart="radar"] ul')).toContain(at);
  });

  it('前・次のボタンで 1 つずつ動き、端では押せない', async () => {
    await mount();
    const select = (): string => (q('select[aria-label="時点"]') as HTMLSelectElement).value;
    expect((q('[data-linked-step="next"]') as HTMLButtonElement).disabled).toBe(true);
    await click('[data-linked-step="prev"]');
    expect(select()).toBe(String(LAST - 1));
    expect(caption('bar')).toBe(`${TABLE.cols[LAST - 1]!}の項目ごとの値`);
    expect((q('[data-linked-step="next"]') as HTMLButtonElement).disabled).toBe(false);
    await click('[data-linked-step="next"]');
    expect(select()).toBe(String(LAST));
    await choose('時点', '0');
    expect((q('[data-linked-step="prev"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-linked-step="next"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('★ 項目を選ぶと、4 つの図の同じ項目に印が付き、文に 2 行目が出る。「すべて」で外れる', async () => {
    await mount();
    await click('[data-linked-row="1"]');
    const name = TABLE.rows[1]!;
    expect(q('[data-linked-row="1"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-linked-row="all"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(['line', 'bar', 'pie', 'radar'].map(emphasized)).toEqual([1, 1, 1, 1]);
    expect(q('[data-linked-chart="line"] [data-chart-emphasis="true"]')!.getAttribute('data-chart-series')).toBe(name);
    expect(q('[data-linked-chart="bar"] [data-chart-emphasis="true"]')!.getAttribute('data-chart-bar')).toBe(name);
    expect(q('[data-linked-chart="pie"] [data-chart-emphasis="true"]')!.textContent).toContain(`${name}:`);
    expect(q('[data-linked-chart="radar"] [data-chart-emphasis="true"]')!.textContent).toBe(name);
    expect(all('[data-linked-summary] p').map((p) => p.textContent)).toEqual(linkedSummary(TABLE, { row: 1 }, FIRST.unit));
    expect(all('[data-linked-summary] p')).toHaveLength(2);
    // 時点を変えても、選んだ項目は残る。
    await choose('時点', '0');
    expect(q('[data-linked-chart="bar"] [data-chart-emphasis="true"]')!.getAttribute('data-chart-bar')).toBe(name);
    expect(all('[data-linked-summary] p').map((p) => p.textContent)).toEqual(linkedSummary(TABLE, { col: 0, row: 1 }, FIRST.unit));
    await click('[data-linked-row="all"]');
    expect(['line', 'bar', 'pie', 'radar'].map(emphasized)).toEqual([0, 0, 0, 0]);
    expect(all('[data-linked-summary] p')).toHaveLength(1);
  });

  it('項目の色は、4 つの図と選ぶボタンで同じ (並びの順)', async () => {
    await mount();
    const bars = all('[data-linked-chart="bar"] [data-chart-bar]').map((b) => b.getAttribute('fill'));
    const slices = all('[data-linked-chart="pie"] path').map((p) => p.getAttribute('fill'));
    const lines = all('[data-linked-chart="line"] polyline').map((p) => p.getAttribute('stroke'));
    expect(bars).toHaveLength(TABLE.rows.length);
    expect(slices).toEqual(bars);
    expect(lines).toEqual(bars);
    expect(new Set(bars).size).toBe(bars.length);
  });

  it('題材を替えると、選び方は最初 (いちばん新しい時点・すべて) に戻る', async () => {
    await mount();
    await choose('時点', '1');
    await click('[data-linked-row="2"]');
    const second = CHART_DATASETS[1]!;
    await choose('データセット選択', second.id);
    expect((q('select[aria-label="時点"]') as HTMLSelectElement).value).toBe(String(second.table!.cols.length - 1));
    expect(q('[data-linked-row="all"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(all('[data-linked-row]').map((b) => b.textContent)).toEqual(['すべて', ...second.table!.rows]);
  });

  it('表を持たない題材では、図の代わりに、表を持つ題材の名前を言う', async () => {
    await mount();
    const plain = CHART_DATASETS.find((d) => d.table === undefined)!;
    await choose('データセット選択', plain.id);
    expect(q('[data-linked-charts]')).toBeNull();
    expect(text('[data-linked-none]')).toBe(`この題材には、連携して描く表がありません。上の「題材」で「${FIRST.label}」を選んでください。`);
  });
});
