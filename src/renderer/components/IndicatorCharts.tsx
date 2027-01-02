import { useMemo, useState, type CSSProperties, type ReactElement } from 'react';
import { LineChartView, RadarChartView } from './Charts';
import { averageNote, compareIndicators, indicatorTrends, trendXLabels, type IndicatorChange } from '../data/indicatorCharts';
import type { IndicatorTable } from '../data/indicatorTable';

/** 財務指標の図 (2027-01-02) —— 2 つの時点を重ねたレーダーと、選んだ指標 1 つの折れ線。計算は `data/indicatorCharts.ts`。 */

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '4px 0 0' };
const CARD: CSSProperties = { border: '1px solid var(--border)', borderRadius: 8, padding: 10, background: 'var(--panel)', minWidth: 0 };
const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 12, margin: '12px 0 0', maxWidth: 760 };
const FIELD: CSSProperties = { padding: '6px 8px', border: '1px solid var(--control-border)', borderRadius: 6, background: 'var(--panel)', color: 'var(--text)', fontSize: 13, minHeight: 24, maxWidth: '100%' };
/** 左の列は地味に、右の列 (新しい方) は目立つ色に。 */
const COLORS = ['var(--text-muted)', 'var(--accent-strong)'] as const;

const changes = (xs: readonly IndicatorChange[]): string => xs.map((x) => `${x.label} (${x.diff > 0 ? '+' : ''}${x.diff}点)`).join('・');

interface Props {
  /** 表と同じ列。レーダーは、そのいちばん左といちばん右を比べる。 */
  readonly table: IndicatorTable;
  readonly columns: readonly string[];
  /** 折れ線に使う列 (表より長くてよい・省略なら表と同じ)。 */
  readonly trend?: IndicatorTable & { readonly columns: readonly string[] };
}

export function IndicatorCharts({ table, columns, trend }: Props): ReactElement | null {
  const [wanted, setWanted] = useState('average');
  const long = trend ?? table;
  const compared = useMemo(() => compareIndicators(table), [table]);
  const trends = useMemo(() => indicatorTrends(long), [long]);
  const note = wanted === 'average' ? averageNote(long) : null;
  const from = columns[0];
  const to = columns[columns.length - 1];
  const shown = trends.find((t) => t.key === wanted) ?? trends[0];
  // 列が 1 つでは、比べる相手も線も無い。
  if (columns.length < 2 || from === undefined || to === undefined || shown === undefined) return null;
  return (
    <div data-indicator-charts style={GRID}>
      <div style={CARD} data-indicator-chart="radar">
        <RadarChartView
          axes={compared.axes}
          series={[{ label: from, values: compared.before }, { label: to, values: compared.after }]}
          title={`${from}と${to}の点数 (外側ほど良い)`}
          options={{ size: 300, pad: 44, min: 0, max: 100 }}
          colorFor={(_, i) => COLORS[i] ?? COLORS[1]}
        />
        <div data-indicator-changes>
          {compared.better.length > 0 && <p style={NOTE}>良くなった: {changes(compared.better)}</p>}
          {compared.worse.length > 0 && <p style={NOTE}>悪くなった: {changes(compared.worse)}</p>}
          {compared.same > 0 && <p style={NOTE}>点数が同じ: {compared.same} 種類</p>}
          {compared.left.length > 0 && <p style={NOTE}>どちらかで点数が出ないので、比べていません: {compared.left.join('・')}</p>}
        </div>
      </div>
      <div style={CARD} data-indicator-chart="line">
        <label style={{ ...NOTE, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '0 0 8px' }}>
          折れ線で見る指標:
          <select style={FIELD} aria-label="折れ線で見る指標" value={shown.key} onChange={(e) => setWanted(e.target.value)}>
            {trends.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
        </label>
        <LineChartView series={[{ label: shown.label, values: shown.values }]} unit={shown.unit} title={`${shown.label}の移り変わり`} options={{ width: 320, height: 180, pad: 16, gutter: 60, xLabels: trendXLabels(trend?.columns ?? columns) }} />
        {note !== null && <p data-indicator-average-note style={NOTE}>{note}</p>}
      </div>
    </div>
  );
}
