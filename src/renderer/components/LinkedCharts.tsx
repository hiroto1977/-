/**
 * 連携するグラフの面 —— 1 つの表と 1 つの選び方 (時点・項目) から、折れ線・棒・円・レーダーを同時に描く。
 *
 * 何を描くかは `data/linkedCharts.ts` の純関数が決める (ここは選び方を持って、描くだけ)。
 * 選ぶ口は図の外の操作子 (選ぶ欄とボタン) —— 図の中の線や切れを押す形にすると、キーボードで選べない。
 */

import { useState, type CSSProperties, type ReactElement } from 'react';
import { BarChartView, LineChartView, PieChartView, RadarChartView } from './Charts';
import { seriesColor } from '../data/chartFixtures';
import { RADAR_SCALE_MAX, clampSelection, linkedSummary, linkedViews, stepCol, type LinkedTable } from '../data/linkedCharts';

const CARD: CSSProperties = { border: '1px solid var(--border)', borderRadius: 8, padding: 12, background: 'var(--panel)', minWidth: 0 };
const ROW: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '0 0 8px' };
const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 12 };
const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-muted)', margin: '4px 0 0' };
/** レーダーの 2 つの系列の色 (項目の色と取り違えないよう、項目の色を使わない)。 */
const RADAR_COLORS = ['var(--accent-strong)', 'var(--text-muted)'] as const;

export interface LinkedChartsProps {
  readonly table: LinkedTable;
  readonly unit: string;
  /** 表の名前 (図の題に入れる)。 */
  readonly label: string;
}

export function LinkedCharts({ table, unit, label }: LinkedChartsProps): ReactElement {
  const [wanted, setWanted] = useState<{ col?: number; row?: number | null }>({});
  const sel = clampSelection(table, wanted);
  const views = linkedViews(table, sel);
  const summary = linkedSummary(table, sel, unit);
  const rowLabel = sel.row === null ? null : (table.rows[sel.row] ?? null);
  const last = table.cols.length - 1;

  return (
    <div data-linked-charts>
      <div style={ROW}>
        <button type="button" data-linked-step="prev" aria-label="前の時点へ" disabled={sel.col <= 0} onClick={() => setWanted(stepCol(table, sel, -1))}>
          ◀ 前
        </button>
        <label style={{ fontSize: 12 }}>
          <span style={{ marginRight: 6 }}>時点</span>
          <select aria-label="時点" value={String(sel.col)} disabled={table.cols.length === 0} onChange={(e) => setWanted({ col: Number(e.target.value), row: sel.row })}>
            {table.cols.map((c, i) => (
              <option key={`${i}-${c}`} value={String(i)}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <button type="button" data-linked-step="next" aria-label="次の時点へ" disabled={sel.col >= last} onClick={() => setWanted(stepCol(table, sel, 1))}>
          次 ▶
        </button>
      </div>
      <div role="group" aria-label="項目" data-linked-rows style={ROW}>
        <button type="button" aria-pressed={sel.row === null} className={sel.row === null ? 'primary' : undefined} data-linked-row="all" onClick={() => setWanted({ col: sel.col, row: null })}>
          すべて
        </button>
        {table.rows.map((r, i) => (
          <button
            key={`${i}-${r}`}
            type="button"
            aria-pressed={sel.row === i}
            className={sel.row === i ? 'primary' : undefined}
            data-linked-row={String(i)}
            onClick={() => setWanted({ col: sel.col, row: i })}
          >
            <span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, marginRight: 6, background: seriesColor(i), border: '1px solid var(--panel)' }} />
            {r}
          </button>
        ))}
      </div>
      <div role="status" data-linked-summary style={{ fontSize: 13, margin: '0 0 12px' }}>
        {summary.length === 0 ? <p style={{ margin: 0 }}>この表には、描ける項目か時点がありません。</p> : summary.map((line) => <p key={line} style={{ margin: '0 0 4px' }}>{line}</p>)}
      </div>

      {/* 項目か時点が無い表は、図を出さない (空の枠や網だけの図を並べない —— 上の文が理由を言う)。 */}
      {summary.length > 0 && (
      <div style={GRID}>
        <div style={CARD} data-linked-chart="line">
          <LineChartView
            series={views.line}
            unit={unit}
            title={`${label}の推移（縦の線は ${views.colLabel}）`}
            options={{ width: 320, height: 200, xLabels: table.cols }}
            markIndex={sel.col}
            emphasis={sel.row}
          />
        </div>
        <div style={CARD} data-linked-chart="bar">
          <BarChartView items={views.bars} unit={unit} title={`${views.colLabel}の項目ごとの値`} options={{ width: 320, height: 200 }} emphasis={sel.row} />
        </div>
        <div style={CARD} data-linked-chart="pie">
          <PieChartView slices={views.pie} title={`${views.colLabel}の割合`} options={{ size: 200, innerRadius: 0 }} colorFor={(l) => seriesColor(table.rows.indexOf(l))} emphasisLabel={rowLabel} />
          <p style={NOTE}>0 以下の項目は、割合に入れていません。</p>
        </div>
        <div style={CARD} data-linked-chart="radar">
          <RadarChartView
            axes={views.radarAxes}
            series={views.radar}
            title={`${views.colLabel}と全体の平均`}
            options={{ size: 220, min: 0, max: RADAR_SCALE_MAX }}
            colorFor={(_, i) => RADAR_COLORS[i] ?? RADAR_COLORS[1]}
            emphasisAxis={sel.row}
          />
          <p style={NOTE}>項目ごとに、いちばん大きい時点を {RADAR_SCALE_MAX} とした大きさです（項目どうしの大きさは比べられません）。</p>
        </div>
      </div>
      )}
    </div>
  );
}
