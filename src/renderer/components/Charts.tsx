/**
 * チャート 3 種の SVG 描画。座標計算は `data/charts.ts` の純関数に委ね、
 * ここは**描くだけ**にする (計算をここに持ち込むとテストできなくなる)。
 *
 * 依存ライブラリは入れない。ブラウザ版は CSP が厳しく外部ホストへ一切
 * 取りに行けない単一 HTML なので、SVG を自前で組むのが最も確実。
 */

import type { ReactElement } from 'react';
import {
  barChart,
  lineChart,
  pieChart,
  radarChart,
  type BarChartOptions,
  type BarInput,
  type LineChartOptions,
  type LineSeries,
  type PieChartOptions,
  type PieSlice,
  type RadarChartOptions,
  type RadarSeries,
} from '../data/charts';
import { seriesColor } from '../data/chartFixtures';
import { readableInk } from '../../shared/readableInk';

/** データが無いときの共通表示。「空の図」を出さずに理由を書く。 */
function EmptyChart({ reason }: { reason: string }): ReactElement {
  return (
    <div
      role="status"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 120,
        padding: 16,
        border: '1px dashed var(--border, #444)',
        borderRadius: 8,
        color: 'var(--text-mute, #888)',
        fontSize: 12,
        textAlign: 'center',
      }}
    >
      {reason}
    </div>
  );
}

/** 色の決め方。既定は並びの順 (`seriesColor`)。連携する図は、項目の色を図どうしで揃えるために渡す。 */
export type ColorFor = (label: string, index: number) => string;
const byIndex: ColorFor = (_, i) => seriesColor(i);
/** 選んだ物の縁取り (塗りは変えない —— 薄めると、上に載る字の対比が変わる)。 */
const EMPHASIS_STROKE = 'var(--text)';
const PIE_GAP_STROKE = 'var(--bg, #0f1117)';
const AXIS_INK = 'var(--text-mute, #888)';

function Legend({ labels, colorFor = byIndex }: { labels: readonly string[]; colorFor?: ColorFor }): ReactElement {
  return (
    <ul
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 12,
        listStyle: 'none',
        margin: '8px 0 0',
        padding: 0,
        fontSize: 11,
      }}
    >
      {labels.map((label, i) => (
        <li key={label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span
            aria-hidden="true"
            style={{
              width: 10,
              height: 10,
              borderRadius: 2,
              background: colorFor(label, i),
              display: 'inline-block',
            }}
          />
          {label}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */

export interface LineChartViewProps {
  readonly series: readonly LineSeries[];
  readonly options?: LineChartOptions;
  readonly title?: string;
  readonly unit?: string;
  /** 縦の線を引く時点 (横軸の位置)。 */
  readonly markIndex?: number;
  /** 太く描く系列 (並びの位置)。null・省略なら、どれも同じ太さ。 */
  readonly emphasis?: number | null;
}

/** 折れ線の図の下に足す、横軸の名前の行の高さ。 */
export const LINE_X_LABEL_ROW = 12;

export function LineChartView({
  series,
  options,
  title,
  unit,
  markIndex,
  emphasis = null,
}: LineChartViewProps): ReactElement {
  const width = options?.width ?? 480;
  const height = options?.height ?? 200;
  // 目盛りラベルの幅ぶん左に溝を空ける（指定が無ければ既定値を入れる）。
  const gutter = options?.gutter ?? 52;
  const geo = lineChart(series, { ...options, gutter });
  if (geo.series.length === 0) return <EmptyChart reason="データがありません（描ける値がありません）" />;
  const mark = geo.xTicks.find((t) => t.value === markIndex);
  // 横軸の名前は、図の下に 1 行ぶん足して書く。図の中の最下段に書くと、縦軸のいちばん下の目盛りの字と
  // 同じ行になって重なる (2026-12-30 · 369px の実物で「29.9 万円」と「98/4〜6月」が重なっていた)。
  const labelRow = geo.xTicks.length > 0 ? LINE_X_LABEL_ROW : 0;

  return (
    <figure style={{ margin: 0 }}>
      {title !== undefined && (
        <figcaption style={{ fontSize: 12, marginBottom: 4 }}>{title}</figcaption>
      )}
      <svg
        viewBox={`0 0 ${width} ${height + labelRow}`}
        width="100%"
        height={height + labelRow}
        data-line-chart
        role="img"
        aria-label={`${title ?? '折れ線グラフ'}（${geo.series.length} 系列）`}
        style={{ overflow: 'visible' }}
      >
        {geo.yTicks.map((t) => (
          <g key={`y${t.value}`}>
            <line
              x1={gutter}
              y1={t.pos}
              x2={width}
              y2={t.pos}
              stroke="var(--border, #333)"
              strokeWidth={0.5}
            />
            <text x={gutter - 4} y={t.pos + 3} fontSize={9} textAnchor="end" fill="var(--text-mute, #888)">
              {t.label}
              {unit !== undefined && unit !== '—' ? ` ${unit}` : ''}
            </text>
          </g>
        ))}
        {geo.zeroY !== null && (
          <line
            x1={gutter}
            y1={geo.zeroY}
            x2={width}
            y2={geo.zeroY}
            stroke="var(--text-mute, #888)"
            strokeWidth={1}
            strokeDasharray="4 3"
          />
        )}
        {mark !== undefined && (
          <line data-chart-mark x1={mark.pos} y1={0} x2={mark.pos} y2={height} stroke={EMPHASIS_STROKE} strokeWidth={1} strokeDasharray="2 2" />
        )}
        {geo.series.map((s, i) => (
          <g key={s.label} data-chart-series={s.label} data-chart-emphasis={emphasis === i ? 'true' : undefined}>
            <polyline
              points={s.polyline}
              fill="none"
              stroke={seriesColor(i)}
              strokeWidth={emphasis === null ? 1.8 : emphasis === i ? 3.2 : 1.2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {/* 点が 1 つだけだと polyline は何も描かないので、必ず丸も打つ */}
            {s.points.map((p) => (
              <circle key={`${s.label}-${p.x}-${p.y}`} cx={p.x} cy={p.y} r={emphasis === i ? 3.2 : 2.2} fill={seriesColor(i)} />
            ))}
          </g>
        ))}
        {geo.xTicks.map((t) => (
          <text
            key={`x${t.value}`}
            data-chart-x-label
            x={t.pos}
            y={height + labelRow - 2}
            fontSize={9}
            textAnchor="middle"
            fill="var(--text-mute, #888)"
          >
            {t.label}
          </text>
        ))}
      </svg>
      <Legend labels={geo.series.map((s) => s.label)} />
    </figure>
  );
}

/* ------------------------------------------------------------------ */

export interface PieChartViewProps {
  readonly slices: readonly PieSlice[];
  readonly options?: PieChartOptions;
  readonly title?: string;
  readonly colorFor?: ColorFor;
  /** 縁取りで目立たせる切れ (名前)。 */
  readonly emphasisLabel?: string | null;
}

export function PieChartView({ slices, options, title, colorFor = byIndex, emphasisLabel = null }: PieChartViewProps): ReactElement {
  const size = options?.size ?? 200;
  const geo = pieChart(slices, options);
  if (geo.slices.length === 0) {
    return <EmptyChart reason="データがありません（正の値が 1 つもない）" />;
  }

  return (
    <figure style={{ margin: 0 }}>
      {title !== undefined && (
        <figcaption style={{ fontSize: 12, marginBottom: 4 }}>{title}</figcaption>
      )}
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        role="img"
        aria-label={`${title ?? '円グラフ'}（${geo.slices.length} 区分）`}
      >
        {geo.slices.map((s, i) => (
          <path
            key={s.label}
            d={s.path}
            fill={colorFor(s.label, i)}
            stroke={s.label === emphasisLabel ? EMPHASIS_STROKE : PIE_GAP_STROKE}
            strokeWidth={s.label === emphasisLabel ? 2.5 : 1}
            data-chart-emphasis={s.label === emphasisLabel ? 'true' : undefined}
          >
            <title>{`${s.label}: ${s.value}（${Math.round(s.ratio * 1000) / 10}%）`}</title>
          </path>
        ))}
        {/* 割合の字は**その切れの色**から白か黒を選ぶ (`readableInk` —— どちらかは必ず 4.5:1 以上)。
            固定の白は、パレット 6 色の上で 2.0〜3.9:1 だった (パス 503・実機で描画済みの色を測った)。 */}
        {geo.slices.map((s, i) =>
          s.ratio >= 0.06 ? (
            <text
              key={`l-${s.label}`}
              x={s.labelAt.x}
              y={s.labelAt.y}
              fontSize={9}
              textAnchor="middle"
              dominantBaseline="middle"
              fill={readableInk(colorFor(s.label, i)) ?? 'var(--text)'}
            >
              {Math.round(s.ratio * 100)}%
            </text>
          ) : null,
        )}
      </svg>
      <Legend labels={geo.slices.map((s) => s.label)} colorFor={colorFor} />
    </figure>
  );
}

/* ------------------------------------------------------------------ */

export interface RadarChartViewProps {
  readonly axes: readonly string[];
  readonly series: readonly RadarSeries[];
  readonly options?: RadarChartOptions;
  readonly title?: string;
  readonly colorFor?: ColorFor;
  /** 名前を濃く・太く書く軸 (並びの位置)。 */
  readonly emphasisAxis?: number | null;
}

export function RadarChartView({
  axes,
  series,
  options,
  title,
  colorFor = byIndex,
  emphasisAxis = null,
}: RadarChartViewProps): ReactElement {
  const size = options?.size ?? 220;
  const geo = radarChart(axes, series, options);
  if (geo.axes.length === 0) {
    return <EmptyChart reason="レーダーには 3 本以上の軸が必要です" />;
  }

  return (
    <figure style={{ margin: 0 }}>
      {title !== undefined && (
        <figcaption style={{ fontSize: 12, marginBottom: 4 }}>{title}</figcaption>
      )}
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        role="img"
        aria-label={`${title ?? 'レーダーチャート'}（${geo.axes.length} 軸）`}
      >
        {geo.rings.map((ring) => (
          <polygon
            key={ring}
            points={ring}
            fill="none"
            stroke="var(--border, #333)"
            strokeWidth={0.5}
          />
        ))}
        {geo.axes.map((a) => (
          <line
            key={`sp-${a.label}`}
            x1={geo.cx}
            y1={geo.cy}
            x2={a.at.x}
            y2={a.at.y}
            stroke="var(--border, #333)"
            strokeWidth={0.5}
          />
        ))}
        {geo.series.map((s, i) => (
          <polygon
            key={s.label}
            points={s.polygon}
            fill={colorFor(s.label, i)}
            fillOpacity={0.18}
            stroke={colorFor(s.label, i)}
            strokeWidth={1.6}
          />
        ))}
        {geo.axes.map((a, i) => (
          <text
            key={`t-${a.label}`}
            data-chart-emphasis={emphasisAxis === i ? 'true' : undefined}
            fontWeight={emphasisAxis === i ? 700 : undefined}
            x={a.labelAt.x}
            y={a.labelAt.y}
            fontSize={9}
            textAnchor="middle"
            dominantBaseline="middle"
            fill={emphasisAxis === i ? 'var(--text)' : AXIS_INK}
          >
            {a.label}
          </text>
        ))}
      </svg>
      <Legend labels={geo.series.map((s) => s.label)} colorFor={colorFor} />
    </figure>
  );
}

/* ------------------------------------------------------------------ */

export interface BarChartViewProps {
  readonly items: readonly BarInput[];
  readonly options?: BarChartOptions;
  readonly title?: string;
  readonly unit?: string;
  /** 縁取りで目立たせる棒 (項目の並びの位置)。 */
  readonly emphasis?: number | null;
}

export function BarChartView({ items, options, title, unit, emphasis = null }: BarChartViewProps): ReactElement {
  const width = options?.width ?? 320;
  const height = options?.height ?? 200;
  const gutter = options?.gutter ?? 52;
  const geo = barChart(items, { ...options, gutter });
  if (geo.bars.length === 0) return <EmptyChart reason="データがありません（描ける値がありません）" />;
  const missing = geo.slots.filter((s) => !s.drawn).map((s) => s.label);

  return (
    <figure style={{ margin: 0 }}>
      {title !== undefined && <figcaption style={{ fontSize: 12, marginBottom: 4 }}>{title}</figcaption>}
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} role="img" aria-label={`${title ?? '棒グラフ'}（${geo.bars.length} 本）`} style={{ overflow: 'visible' }}>
        {geo.yTicks.map((t) => (
          <g key={`y${t.value}`}>
            <line x1={gutter} y1={t.pos} x2={width} y2={t.pos} stroke="var(--border)" strokeWidth={0.5} />
            <text x={gutter - 4} y={t.pos + 3} fontSize={9} textAnchor="end" fill="var(--text-muted)">
              {t.label}
              {unit !== undefined && unit !== '—' ? ` ${unit}` : ''}
            </text>
          </g>
        ))}
        {geo.bars.map((b) => (
          <rect
            key={`b-${b.index}`}
            data-chart-bar={b.label}
            data-chart-emphasis={emphasis === b.index ? 'true' : undefined}
            x={b.x}
            y={b.y}
            width={b.width}
            height={b.height}
            fill={seriesColor(b.index)}
            stroke={emphasis === b.index ? EMPHASIS_STROKE : 'none'}
            strokeWidth={emphasis === b.index ? 2.5 : 0}
          >
            <title>{`${b.label}: ${b.value}`}</title>
          </rect>
        ))}
        <line x1={gutter} y1={geo.zeroY} x2={width} y2={geo.zeroY} stroke="var(--text-muted)" strokeWidth={1} />
        {geo.slots.map((s) => (
          <text
            key={`x-${s.index}`}
            x={s.center}
            y={height - 1}
            fontSize={9}
            textAnchor="middle"
            fontWeight={emphasis === s.index ? 700 : undefined}
            fill={emphasis === s.index ? 'var(--text)' : 'var(--text-muted)'}
          >
            {s.label}
          </text>
        ))}
      </svg>
      {missing.length > 0 && <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '4px 0 0' }}>値なし: {missing.join('・')}</p>}
    </figure>
  );
}
