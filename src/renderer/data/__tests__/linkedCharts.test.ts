/**
 * 連携するグラフ (2026-12-30 · 利用者の依頼「折れ線・棒・円・レーダーを全て連携させた形で組んで」)。
 *
 * 1 つの表 (項目 × 時点) と 1 つの選び方から、4 つの図の入力を作る。4 つが同じ数を描いていることを、
 * 表の値と突き合わせて留める。棒の座標 (`barChart`) もここで見る。
 */
import { describe, expect, it } from 'vitest';
import { barChart, pieChart } from '../charts';
import { CHART_DATASETS } from '../chartFixtures';
import { RADAR_AVERAGE_LABEL, RADAR_SCALE_MAX, cellOf, clampSelection, linkedSummary, linkedViews, stepCol, type LinkedTable } from '../linkedCharts';

const T: LinkedTable = {
  rows: ['店頭', '通販', '卸売'],
  cols: ['1月', '2月', '3月'],
  values: [
    [100, 200, 400],
    [50, 50, 50],
    [0, 30, 10],
  ],
};

describe('表の値と選び方', () => {
  it('読めない値は null (0 にしない)', () => {
    const t: LinkedTable = { rows: ['a'], cols: ['x', 'y', 'z', 'w'], values: [[1, Number.NaN, '3', Number.POSITIVE_INFINITY]] };
    expect([0, 1, 2, 3, 4].map((c) => cellOf(t, 0, c))).toEqual([1, null, null, null, null]);
    expect(cellOf(t, 5, 0)).toBeNull();
    expect(cellOf({ rows: ['a'], cols: ['x'], values: [[0]] }, 0, 0)).toBe(0);
  });

  it('選び方は表の中に収める: 時点が読めなければ最後・項目が読めなければ「すべて」', () => {
    expect(clampSelection(T, {})).toEqual({ col: 2, row: null });
    expect(clampSelection(T, { col: 0, row: 0 })).toEqual({ col: 0, row: 0 });
    expect(clampSelection(T, { col: 2, row: 2 })).toEqual({ col: 2, row: 2 });
    for (const bad of [-1, 3, 1.5, '1', null, Number.NaN]) {
      expect(clampSelection(T, { col: bad, row: bad }), String(bad)).toEqual({ col: 2, row: null });
    }
    expect(clampSelection({ rows: [], cols: [], values: [] }, { col: 0, row: 0 })).toEqual({ col: 0, row: null });
  });

  it('前・次は端で止まり、項目の選び方は残す', () => {
    expect(stepCol(T, { col: 1, row: 1 }, 1)).toEqual({ col: 2, row: 1 });
    expect(stepCol(T, { col: 2, row: 1 }, 1)).toEqual({ col: 2, row: 1 });
    expect(stepCol(T, { col: 1, row: null }, -1)).toEqual({ col: 0, row: null });
    expect(stepCol(T, { col: 0, row: null }, -1)).toEqual({ col: 0, row: null });
  });
});

describe('4 つの図の入力', () => {
  it('折れ線は項目ごとの推移・棒と円は選んだ時点・レーダーは項目ごとの最大を 100 とした大きさ', () => {
    const v = linkedViews(T, { col: 1 });
    expect(v.selection).toEqual({ col: 1, row: null });
    expect(v.colLabel).toBe('2月');
    expect(v.line).toEqual([
      { label: '店頭', values: [100, 200, 400] },
      { label: '通販', values: [50, 50, 50] },
      { label: '卸売', values: [0, 30, 10] },
    ]);
    expect(v.bars).toEqual([{ label: '店頭', value: 200 }, { label: '通販', value: 50 }, { label: '卸売', value: 30 }]);
    expect(v.pie).toEqual([{ label: '店頭', value: 200 }, { label: '通販', value: 50 }, { label: '卸売', value: 30 }]);
    expect(v.radarAxes).toEqual(['店頭', '通販', '卸売']);
    expect(v.radar).toEqual([
      { label: '2月', values: [50, 100, 100] },
      { label: RADAR_AVERAGE_LABEL, values: [58.3, 100, 44.4] },
    ]);
    expect(RADAR_SCALE_MAX).toBe(100);
  });

  it('選ぶ時点を変えると、棒・円・レーダーが変わり、折れ線は変わらない', () => {
    const a = linkedViews(T, { col: 0 });
    const b = linkedViews(T, { col: 2 });
    expect(a.line).toEqual(b.line);
    expect(a.bars.map((x) => x.value)).toEqual([100, 50, 0]);
    expect(b.bars.map((x) => x.value)).toEqual([400, 50, 10]);
    expect(a.radar[0]).toEqual({ label: '1月', values: [25, 100, 0] });
    expect(b.radar[0]).toEqual({ label: '3月', values: [100, 100, 33.3] });
    // 平均は時点に依らない。
    expect(a.radar[1]).toEqual(b.radar[1]);
  });

  it('★ 棒・円・折れ線の同じ時点は、同じ数 (実物の表・全部の時点)', () => {
    const tables = CHART_DATASETS.filter((d) => d.table !== undefined).map((d) => d.table!);
    expect(tables.length).toBeGreaterThanOrEqual(2);
    let seen = 0;
    for (const t of tables) {
      expect(t.rows.length).toBeGreaterThanOrEqual(3);
      t.cols.forEach((_, col) => {
        const v = linkedViews(t, { col });
        t.rows.forEach((_, r) => {
          const cell = cellOf(t, r, col);
          expect(v.bars[r]!.value).toBe(cell);
          expect(v.pie[r]!.value).toBe(cell);
          expect(v.line[r]!.values[col]).toBe(cell);
          expect(v.radar[0]!.values[r]).toBeGreaterThanOrEqual(0);
          expect(v.radar[0]!.values[r]).toBeLessThanOrEqual(RADAR_SCALE_MAX);
          seen += 1;
        });
      });
    }
    expect(seen).toBeGreaterThanOrEqual(100);
  });

  it('表を持つ題材は、1 つずつの面 (折れ線・円・レーダー) も同じ表のいちばん新しい時点を描く', () => {
    for (const d of CHART_DATASETS.filter((x) => x.table !== undefined)) {
      const v = linkedViews(d.table!);
      expect(v.selection.col).toBe(d.table!.cols.length - 1);
      expect(d.line).toEqual(v.line);
      expect(d.pie).toEqual(v.pie);
      expect(d.radar).toEqual(v.radar);
      expect(d.xLabels).toBe(d.table!.cols);
    }
  });

  it('読めない値: 折れ線は NaN (点を落とす)・棒は null (描かない)・円は 0 (切れにしない)・レーダーは中心', () => {
    const t: LinkedTable = { rows: ['a', 'b', 'c'], cols: ['x', 'y'], values: [[10, 'x'], [5, 20], [-4, -8]] };
    const v = linkedViews(t, { col: 1 });
    expect(v.line[0]!.values).toEqual([10, Number.NaN]);
    expect(v.bars).toEqual([{ label: 'a', value: null }, { label: 'b', value: 20 }, { label: 'c', value: -8 }]);
    expect(v.pie.map((s) => s.value)).toEqual([0, 20, -8]);
    expect(pieChart(v.pie).slices.map((s) => s.label)).toEqual(['b']);
    // a: 値なし → 0・c: いちばん大きい値が 0 以下 (比べる物が無い) → 0。平均も同じ扱い。
    expect(v.radar[0]!.values).toEqual([0, 100, 0]);
    expect(v.radar[1]!.values).toEqual([100, 62.5, 0]);
  });

  it('時点が 1 つも無い表: どの図も空の入力 (投げない)', () => {
    const v = linkedViews({ rows: ['a', 'b', 'c'], cols: [], values: [[], [], []] });
    expect(v.colLabel).toBe('');
    expect(v.bars.map((b) => b.value)).toEqual([null, null, null]);
    expect(v.pie.map((s) => s.value)).toEqual([0, 0, 0]);
    expect(v.radar).toEqual([]);
    expect(v.line.map((s) => s.values)).toEqual([[], [], []]);
  });
});

describe('文で言う', () => {
  it('1 行目は選んだ時点の全体・2 行目は選んだ項目 (選んでいなければ 1 行)', () => {
    expect(linkedSummary(T, { col: 1 }, '万円')).toEqual(['2月: 合計 280 万円。いちばん大きいのは「店頭」の 200 万円（割合 71.4%）。']);
    expect(linkedSummary(T, { col: 2, row: 0 }, '万円')).toEqual([
      '3月: 合計 460 万円。いちばん大きいのは「店頭」の 400 万円（割合 87%）。',
      '「店頭」: 3月は 400 万円・前の時点（2月）より +100%・全体の平均は 233.3 万円。',
    ]);
  });

  it('最初の時点と、前の値が 0 以下・読めない項目は、増減を言わない。減ったときは − が付く', () => {
    expect(linkedSummary(T, { col: 0, row: 0 }, '万円')[1]).toBe('「店頭」: 1月は 100 万円・全体の平均は 233.3 万円。');
    expect(linkedSummary(T, { col: 1, row: 2 }, '万円')[1]).toBe('「卸売」: 2月は 30 万円・全体の平均は 13.3 万円。');
    expect(linkedSummary(T, { col: 2, row: 2 }, '万円')[1]).toBe('「卸売」: 3月は 10 万円・前の時点（2月）より -66.7%・全体の平均は 13.3 万円。');
    expect(linkedSummary(T, { col: 2, row: 1 }, '万円')[1]).toBe('「通販」: 3月は 50 万円・前の時点（2月）より 0%・全体の平均は 50 万円。');
  });

  it('単位が無い (空・—) ときは数だけ。桁区切りを入れる', () => {
    const t: LinkedTable = { rows: ['a', 'b'], cols: ['x'], values: [[1234.56], [10]] };
    expect(linkedSummary(t, {}, '—')).toEqual(['x: 合計 1,244.6。いちばん大きいのは「a」の 1,234.6（割合 99.2%）。']);
    expect(linkedSummary(t, {}, '')[0]).toContain('合計 1,244.6。');
    expect(linkedSummary(t, {}, '件')[0]).toContain('合計 1,244.6 件。');
  });

  it('値の無い項目は数を言い、0 として足さない。全部読めなければそう言う', () => {
    const t: LinkedTable = { rows: ['a', 'b', 'c'], cols: ['x', 'y'], values: [[10, null], [5, 'x'], [1, Number.NaN]] };
    expect(linkedSummary(t, { col: 0 }, '件')).toEqual(['x: 合計 16 件。いちばん大きいのは「a」の 10 件（割合 62.5%）。']);
    expect(linkedSummary(t, { col: 1 }, '件')).toEqual(['y: 読める値がありません。']);
    expect(linkedSummary(t, { col: 1, row: 1 }, '件')).toEqual(['y: 読める値がありません。', '「b」: yの値がありません。']);
    const part: LinkedTable = { rows: ['a', 'b'], cols: ['x'], values: [[10], [null]] };
    expect(linkedSummary(part, {}, '件')).toEqual(['x: 合計 10 件。いちばん大きいのは「a」の 10 件（割合 100%）。値の無い項目が 1 つあります。']);
  });

  it('いちばん大きい項目は、先頭とは限らない。同じ値なら先の項目。全部 0 なら割合を言わない', () => {
    const t: LinkedTable = { rows: ['a', 'b', 'c'], cols: ['x', 'y'], values: [[10, 0], [30, 0], [30, 0]] };
    expect(linkedSummary(t, { col: 0 }, '件')).toEqual(['x: 合計 70 件。いちばん大きいのは「b」の 30 件（割合 42.9%）。']);
    expect(linkedSummary(t, { col: 1 }, '件')).toEqual(['y: 合計 0 件。いちばん大きいのは「a」の 0 件。']);
  });

  it('全部が 0 以下なら割合を言わない。項目か時点が無い表は何も言わない', () => {
    const t: LinkedTable = { rows: ['a', 'b'], cols: ['x'], values: [[-5], [-10]] };
    expect(linkedSummary(t, {}, '件')).toEqual(['x: 合計 -15 件。いちばん大きいのは「a」の -5 件。']);
    expect(linkedSummary({ rows: [], cols: ['x'], values: [] }, {}, '件')).toEqual([]);
    expect(linkedSummary({ rows: ['a'], cols: [], values: [[]] }, {}, '件')).toEqual([]);
  });
});

describe('棒の座標', () => {
  const opts = { width: 300, height: 200, pad: 10, gutter: 40, footer: 20 };

  it('棒は 0 の線から伸び、高さは値に比例する。縦軸は 0 から', () => {
    const g = barChart([{ label: 'a', value: 100 }, { label: 'b', value: 50 }, { label: 'c', value: 25 }], opts);
    expect(g.min).toBe(0);
    expect(g.max).toBe(100);
    expect(g.zeroY).toBe(170);
    expect(g.bars.map((b) => b.height)).toEqual([160, 80, 40]);
    expect(g.bars.map((b) => b.y + b.height)).toEqual([170, 170, 170]);
    // 置き場は左の溝の右から等分 (幅 240 ÷ 3)。棒は置き場の 6 割で、まん中に置く。
    expect(g.slots.map((s) => s.center)).toEqual([90, 170, 250]);
    expect(g.slots.map((s) => s.drawn)).toEqual([true, true, true]);
    expect(g.bars.map((b) => [b.x, b.width])).toEqual([[66, 48], [146, 48], [226, 48]]);
    expect(g.yTicks.map((t) => [t.label, t.pos])).toEqual([['0', 170], ['33.3', 116.7], ['66.7', 63.3], ['100', 10]]);
  });

  it('最小の値が 0 より大きくても、縦軸を切り詰めない (差を大きく見せない)', () => {
    const g = barChart([{ label: 'a', value: 100 }, { label: 'b', value: 90 }], opts);
    expect(g.min).toBe(0);
    expect(g.bars.map((b) => b.height)).toEqual([160, 144]);
  });

  it('負の値は 0 の線から下へ伸びる', () => {
    const g = barChart([{ label: 'a', value: 50 }, { label: 'b', value: -50 }], opts);
    expect([g.min, g.max, g.zeroY]).toEqual([-50, 50, 90]);
    expect(g.bars.map((b) => [b.y, b.height])).toEqual([[10, 80], [90, 80]]);
    expect(g.yTicks.map((t) => [t.label, t.pos])).toEqual([['-50', 170], ['-16.7', 116.7], ['16.7', 63.3], ['50', 10]]);
    const down = barChart([{ label: 'a', value: -20 }, { label: 'b', value: -40 }], opts);
    expect([down.min, down.max, down.zeroY]).toEqual([-40, 0, 10]);
    expect(down.bars.map((b) => [b.y, b.height])).toEqual([[10, 80], [10, 160]]);
  });

  it('読めない値の項目は、置き場だけ残して棒を描かない。残りの棒の位置はずれない', () => {
    const g = barChart([{ label: 'a', value: null }, { label: 'b', value: 10 }, { label: 'c', value: Number.NaN }, { label: 'd', value: Number.POSITIVE_INFINITY }], opts);
    expect(g.bars.map((b) => [b.label, b.index, b.x])).toEqual([['b', 1, 122]]);
    expect(g.slots.map((s) => s.drawn)).toEqual([false, true, false, false]);
  });

  it('読める値が 1 つも無ければ、棒も目盛りも空。全部 0 なら高さ 0 の棒 (0 除算しない)', () => {
    const none = barChart([{ label: 'a', value: null }], opts);
    expect(none.bars).toEqual([]);
    expect(none.yTicks).toEqual([]);
    expect(none.zeroY).toBe(170);
    expect(barChart([], opts).slots).toEqual([]);
    const zero = barChart([{ label: 'a', value: 0 }], opts);
    expect([zero.min, zero.max]).toEqual([0, 1]);
    expect(zero.bars.map((b) => [b.y, b.height])).toEqual([[170, 0]]);
  });

  it('既定の大きさと、余白の頭打ち (描く場所が無くならない)', () => {
    const g = barChart([{ label: 'a', value: 10 }]);
    // 幅 320・高さ 200・余白 8・下 14・左の溝 0。
    expect(g.zeroY).toBe(178);
    expect(g.slots[0]!.center).toBe(160);
    expect(g.bars[0]).toMatchObject({ x: 68.8, width: 182.4, y: 8, height: 170 });
    expect(g.yTicks).toHaveLength(4);
    const tight = barChart([{ label: 'a', value: 10 }], { width: 100, height: 100, pad: 90, gutter: 90, footer: 90, yTickCount: 1 });
    // 余白は 25%・下は 30%・左の溝は 40% まで (描く場所が残り、軸は反転しない)。目盛りは 2 本から。
    expect(tight.zeroY).toBe(45);
    expect(tight.bars[0]).toMatchObject({ y: 25, height: 20, x: 67, width: 6 });
    expect(tight.yTicks).toHaveLength(2);
    // 余白の上限は、幅と高さの小さいほうで決まる。
    expect(barChart([{ label: 'a', value: 10 }], { width: 1000, height: 100, pad: 90, footer: 0 }).bars[0]).toMatchObject({ y: 25, height: 50 });
    expect(barChart([{ label: 'a', value: 10 }], { width: 100, height: 1000, pad: 90, footer: 0 }).bars[0]).toMatchObject({ y: 25, height: 950, x: 35, width: 30 });
  });
});
