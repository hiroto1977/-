/**
 * 棒グラフと、連携のための印を実際に刷る (2026-12-30)。
 *
 * 座標 (`barChart`) が正しくても、SVG に載せ間違えれば図は壊れる。期待値は `barChart` を呼んで作る。
 */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BarChartView, LINE_X_LABEL_ROW, LineChartView, PieChartView, RadarChartView } from '../Charts';
import { LinkedCharts } from '../LinkedCharts';
import { seriesColor } from '../../data/chartFixtures';
import { barChart } from '../../data/charts';
import { readableInk } from '../../../shared/readableInk';

const tags = (html: string, name: string): string[] => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'g'))].map((m) => m[0]);
const attr = (tag: string, name: string): string | null => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

const ITEMS = [{ label: '店頭', value: 40 }, { label: '通販', value: null }, { label: '卸売', value: -10 }];

describe('BarChartView', () => {
  it('棒は座標どおりに載り、色は項目の並びの順 (値の無い項目を飛ばしても、色はずれない)', () => {
    const html = renderToStaticMarkup(createElement(BarChartView, { items: ITEMS, unit: '万円', title: '9月の項目ごとの値' }));
    const geo = barChart(ITEMS, { gutter: 52 });
    const rects = tags(html, 'rect');
    expect(rects).toHaveLength(2);
    expect(rects.map((r) => ['x', 'y', 'width', 'height'].map((k) => Number(attr(r, k))))).toEqual(geo.bars.map((b) => [b.x, b.y, b.width, b.height]));
    expect(rects.map((r) => attr(r, 'fill'))).toEqual([seriesColor(0), seriesColor(2)]);
    expect(rects.map((r) => attr(r, 'data-chart-bar'))).toEqual(['店頭', '卸売']);
    expect(html).toContain('<figcaption style="font-size:12px;margin-bottom:4px">9月の項目ごとの値</figcaption>');
    expect(html).toContain('aria-label="9月の項目ごとの値（2 本）"');
    expect(html).toContain('<title>店頭: 40</title>');
    // 0 の線は、棒の根元の高さ。
    expect(html).toContain(`y1="${geo.zeroY}" x2="320" y2="${geo.zeroY}"`);
    // 目盛りには単位が付く。横軸には項目の名前が、値の無い項目も含めて並ぶ。
    expect(html).toContain(`>${geo.yTicks[0]!.label} 万円</text>`);
    for (const s of geo.slots) expect(html).toContain(`x="${s.center}" y="199"`);
    expect(html).toContain('値なし: 通販');
  });

  it('題と単位が無いとき・単位が「—」のときは、付けない。値の無い項目が無ければ「値なし」も出さない', () => {
    const html = renderToStaticMarkup(createElement(BarChartView, { items: [{ label: 'a', value: 5 }], unit: '—' }));
    expect(html).not.toContain('<figcaption');
    expect(html).toContain('aria-label="棒グラフ（1 本）"');
    expect(html).toContain('>5</text>');
    expect(html).not.toContain('値なし');
    expect(renderToStaticMarkup(createElement(BarChartView, { items: [{ label: 'a', value: 5 }] }))).toContain('>5</text>');
  });

  it('描ける値が 1 つも無ければ、空の図ではなく理由を出す', () => {
    const html = renderToStaticMarkup(createElement(BarChartView, { items: [{ label: 'a', value: null }] }));
    expect(html).toContain('データがありません（描ける値がありません）');
    expect(html).not.toContain('<svg');
  });

  it('選んだ棒だけに縁取りと印が付き、横軸の名前が太くなる', () => {
    const html = renderToStaticMarkup(createElement(BarChartView, { items: ITEMS, emphasis: 2 }));
    const rects = tags(html, 'rect');
    expect(rects.map((r) => attr(r, 'data-chart-emphasis'))).toEqual([null, 'true']);
    expect(rects.map((r) => [attr(r, 'stroke'), attr(r, 'stroke-width')])).toEqual([['none', '0'], ['var(--text)', '2.5']]);
    const labels = tags(html, 'text').filter((t) => attr(t, 'text-anchor') === 'middle');
    expect(labels.map((t) => [attr(t, 'font-weight'), attr(t, 'fill')])).toEqual([[null, 'var(--text-muted)'], [null, 'var(--text-muted)'], ['700', 'var(--text)']]);
    // 対照: 選ばなければ、どの棒にも付かない。
    const plain = renderToStaticMarkup(createElement(BarChartView, { items: ITEMS }));
    expect(plain).not.toContain('data-chart-emphasis');
    expect(plain).not.toContain('font-weight');
  });
});

describe('連携のための印 (折れ線・円・レーダー)', () => {
  const series = [{ label: 'a', values: [1, 2, 3] }, { label: 'b', values: [3, 2, 1] }];

  it('折れ線: 縦の線は選んだ時点の位置。選んだ系列は太く、ほかは細く。選ばなければ同じ太さで、線も印も無い', () => {
    const html = renderToStaticMarkup(createElement(LineChartView, { series, options: { xLabels: ['x', 'y', 'z'] }, markIndex: 1, emphasis: 1 }));
    const mark = tags(html, 'line').find((l) => l.includes('data-chart-mark'))!;
    const tick = tags(html, 'text').find((t) => attr(t, 'text-anchor') === 'middle' && attr(t, 'x') === attr(mark, 'x1'));
    expect(tick).toBeDefined();
    expect([attr(mark, 'x1'), attr(mark, 'x2'), attr(mark, 'y1'), attr(mark, 'y2'), attr(mark, 'stroke')]).toEqual([attr(mark, 'x1'), attr(mark, 'x1'), '0', '200', 'var(--text)']);
    expect(tags(html, 'polyline').map((p) => attr(p, 'stroke-width'))).toEqual(['1.2', '3.2']);
    expect(tags(html, 'g').filter((g) => g.includes('data-chart-series')).map((g) => [attr(g, 'data-chart-series'), attr(g, 'data-chart-emphasis')])).toEqual([['a', null], ['b', 'true']]);
    expect(tags(html, 'circle').map((c) => attr(c, 'r'))).toEqual(['2.2', '2.2', '2.2', '3.2', '3.2', '3.2']);
    const plain = renderToStaticMarkup(createElement(LineChartView, { series, options: { xLabels: ['x', 'y', 'z'] } }));
    expect(tags(plain, 'polyline').map((p) => attr(p, 'stroke-width'))).toEqual(['1.8', '1.8']);
    expect(plain).not.toContain('data-chart-mark');
    expect(plain).not.toContain('data-chart-emphasis');
    // 横軸に無い時点を指しても、線は引かない。
    expect(renderToStaticMarkup(createElement(LineChartView, { series, options: { xLabels: ['x', 'y', 'z'] }, markIndex: 9 }))).not.toContain('data-chart-mark');
  });

  it('円: 色は渡した決め方で決まり (切れ・割合の字・凡例)、選んだ切れだけ縁取りが変わる', () => {
    const slices = [{ label: 'a', value: 0 }, { label: 'b', value: 3 }, { label: 'c', value: 1 }];
    const colorFor = (l: string): string => seriesColor(['a', 'b', 'c'].indexOf(l));
    const html = renderToStaticMarkup(createElement(PieChartView, { slices, colorFor, emphasisLabel: 'c' }));
    const paths = tags(html, 'path');
    // a は 0 なので切れにならない。残る b・c は、並びの 2 番目・3 番目の色のまま。
    expect(paths.map((p) => attr(p, 'fill'))).toEqual([seriesColor(1), seriesColor(2)]);
    expect(paths.map((p) => [attr(p, 'stroke'), attr(p, 'stroke-width'), attr(p, 'data-chart-emphasis')])).toEqual([['var(--bg, #0f1117)', '1', null], ['var(--text)', '2.5', 'true']]);
    expect(html).toContain(`background:${seriesColor(1)}`);
    expect(html).toContain(`background:${seriesColor(2)}`);
    expect(html).not.toContain(`background:${seriesColor(0)}`);
    // 割合の字の色も、その切れの色から選ぶ (黒い切れには白い字・白い切れには黒い字)。
    const mono = renderToStaticMarkup(createElement(PieChartView, { slices, colorFor: (l: string) => (l === 'b' ? '#000000' : '#ffffff') }));
    const inks = tags(mono, 'text').map((t) => attr(t, 'fill'));
    expect(inks).toEqual([readableInk('#000000'), readableInk('#ffffff')]);
    expect(inks[0]).not.toBe(inks[1]);
    // 対照: 決め方を渡さなければ、残った切れの並びの順 (1 番目・2 番目の色)。
    const plain = renderToStaticMarkup(createElement(PieChartView, { slices }));
    expect(tags(plain, 'path').map((p) => [attr(p, 'fill'), attr(p, 'stroke-width')])).toEqual([[seriesColor(0), '1'], [seriesColor(1), '1']]);
  });

  it('レーダー: 色は渡した決め方で決まり、選んだ軸の名前だけ濃く・太くなる', () => {
    const props = { axes: ['x', 'y', 'z'], series: [{ label: 's', values: [1, 2, 3] }, { label: 't', values: [3, 2, 1] }] };
    const html = renderToStaticMarkup(createElement(RadarChartView, { ...props, colorFor: (_: string, i: number) => ['red', 'blue'][i]!, emphasisAxis: 2 }));
    const shapes = tags(html, 'polygon').filter((p) => attr(p, 'fill') !== 'none');
    expect(shapes.map((p) => [attr(p, 'fill'), attr(p, 'stroke')])).toEqual([['red', 'red'], ['blue', 'blue']]);
    expect(html).toContain('background:red');
    expect(html).toContain('background:blue');
    expect(tags(html, 'text').map((t) => [attr(t, 'font-weight'), attr(t, 'fill'), attr(t, 'data-chart-emphasis')])).toEqual([
      [null, 'var(--text-mute, #888)', null],
      [null, 'var(--text-mute, #888)', null],
      ['700', 'var(--text)', 'true'],
    ]);
    const plain = renderToStaticMarkup(createElement(RadarChartView, props));
    expect(tags(plain, 'polygon').filter((p) => attr(p, 'fill') !== 'none').map((p) => attr(p, 'fill'))).toEqual([seriesColor(0), seriesColor(1)]);
    expect(plain).not.toContain('font-weight');
  });
});

describe('LinkedCharts —— 表の端', () => {
  it('時点が 1 つも無い表: 選ぶ欄と前・次は押せず、図の代わりに理由が出る (投げない)', () => {
    const html = renderToStaticMarkup(createElement(LinkedCharts, { table: { rows: ['a', 'b', 'c'], cols: [], values: [[], [], []] }, unit: '件', label: '空の表' }));
    expect(tags(html, 'select').map((s) => s.includes('disabled'))).toEqual([true]);
    expect(tags(html, 'button').filter((b) => b.includes('data-linked-step')).map((b) => b.includes('disabled'))).toEqual([true, true]);
    expect(html).toContain('この表には、描ける項目か時点がありません。');
    expect(html).not.toContain('<svg');
  });

  it('円の色は項目の並びの順 (0 の項目が切れにならなくても、残りの色はずれない)', () => {
    const html = renderToStaticMarkup(createElement(LinkedCharts, { table: { rows: ['a', 'b', 'c'], cols: ['x'], values: [[0], [2], [3]] }, unit: '件', label: '表' }));
    const pie = html.slice(html.indexOf('data-linked-chart="pie"'), html.indexOf('data-linked-chart="radar"'));
    expect(tags(pie, 'path').map((p) => attr(p, 'fill'))).toEqual([seriesColor(1), seriesColor(2)]);
  });

  it('レーダーの 2 つの系列は、項目の色を使わない (項目の色と取り違えない)', () => {
    const html = renderToStaticMarkup(createElement(LinkedCharts, { table: { rows: ['a', 'b', 'c'], cols: ['x'], values: [[1], [2], [3]] }, unit: '件', label: '表' }));
    const radar = html.slice(html.indexOf('data-linked-chart="radar"'));
    expect(tags(radar, 'polygon').filter((p) => attr(p, 'fill') !== 'none').map((p) => attr(p, 'fill'))).toEqual(['var(--accent-strong)', 'var(--text-muted)']);
    expect(radar).toContain('いちばん大きい時点を 100 とした大きさです');
  });
});

describe('折れ線 —— 横軸の名前の行', () => {
  const series = [{ label: 'a', values: [1, 2, 3] }];

  it('★ 横軸の名前は、図の下に足した行に書く (縦軸のいちばん下の目盛りの字と同じ行にしない)', () => {
    const html = renderToStaticMarkup(createElement(LineChartView, { series, options: { width: 320, height: 200, xLabels: ['x', 'y', 'z'] }, markIndex: 2 }));
    const svg = tags(html, 'svg')[0]!;
    expect(LINE_X_LABEL_ROW).toBe(12);
    expect([attr(svg, 'viewBox'), attr(svg, 'height')]).toEqual(['0 0 320 212', '212']);
    const labels = tags(html, 'text').filter((t) => t.includes('data-chart-x-label'));
    expect(labels.map((t) => attr(t, 'y'))).toEqual(['210', '210', '210']);
    // 縦軸の目盛りの字は、どれも図の高さ (200) の中に在る —— 名前の行 (210) とは重ならない。
    const ticks = tags(html, 'text').filter((t) => attr(t, 'text-anchor') === 'end');
    expect(ticks.length).toBeGreaterThan(1);
    for (const t of ticks) expect(Number(attr(t, 'y'))).toBeLessThanOrEqual(200);
    // 選んだ時点の縦の線は、図の下端まで (名前の行へは入らない)。
    const mark = tags(html, 'line').find((l) => l.includes('data-chart-mark'))!;
    expect([attr(mark, 'y1'), attr(mark, 'y2')]).toEqual(['0', '200']);
  });

  it('横軸の名前が無い図には、行を足さない (高さは今までどおり)', () => {
    const html = renderToStaticMarkup(createElement(LineChartView, { series, options: { width: 320, height: 200 } }));
    const svg = tags(html, 'svg')[0]!;
    expect([attr(svg, 'viewBox'), attr(svg, 'height')]).toEqual(['0 0 320 200', '200']);
    expect(html).not.toContain('data-chart-x-label');
  });
});
