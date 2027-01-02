import { useMemo, useState, type CSSProperties, type ReactElement } from 'react';
import { BALANCE_SHEET_COLLECTION, type BalanceSheet } from '../data/balanceSheet';
import { KPI_ACTUALS_COLLECTION, type KpiActual } from '../data/kpiActuals';
import { useCollection } from '../data/useCollection';
import { useParameters } from '../data/parameterOverrides';
import { SHOWN_SHEETS, TREND_SHEETS, indicatorSheets, recordIndicators } from '../data/recordIndicators';
import { radarAxisBands } from '../../shared/parameters';
import { IndicatorGrid } from './FundIndicators';
import { IndicatorCharts } from './IndicatorCharts';

/** 入れた記録の決算ごとの財務指標 (2027-01-01)。計算は `data/recordIndicators.ts` で、ここは見せるだけ。 */

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
const FIELD: CSSProperties = { padding: '6px 8px', border: '1px solid var(--control-border)', borderRadius: 6, background: 'var(--panel)', color: 'var(--text)', fontSize: 13, minHeight: 24, maxWidth: '100%' };

export function RecordIndicators(): ReactElement {
  const { records: sheetRecords } = useCollection<BalanceSheet>(BALANCE_SHEET_COLLECTION);
  const { records: actualRecords } = useCollection<KpiActual>(KPI_ACTUALS_COLLECTION);
  const { values } = useParameters();
  const [picked, setPicked] = useState('');
  const { sheets, skipped } = useMemo(() => indicatorSheets(sheetRecords), [sheetRecords]);
  const actuals = useMemo(() => actualRecords.map((r) => r.data), [actualRecords]);
  // 選んだ決算が消えていれば、いちばん新しい物へ戻る。
  const latest = Math.max(0, sheets.findIndex((s) => s.month === picked));
  const shown = useMemo(() => recordIndicators(sheets, latest, actuals, radarAxisBands(values)), [sheets, latest, actuals, values]);
  const trend = useMemo(() => recordIndicators(sheets, latest, actuals, radarAxisBands(values), TREND_SHEETS), [sheets, latest, actuals, values]);
  const skippedNote = skipped > 0 && <p data-record-indicators-skipped style={NOTE}>基準日が無いか、読めない欄が在る貸借対照表 {skipped} 件は、入れていません。</p>;
  if (sheets.length === 0) {
    return (
      <div data-record-indicators>
        <p data-record-indicators-waiting style={NOTE}>上の「財政状態入力」に、基準日を付けて貸借対照表を入れると、決算ごとの財務指標がここに並びます。</p>
        {skippedNote}
      </div>
    );
  }
  return (
    <div data-record-indicators>
      <p style={NOTE}>入れた貸借対照表と、その月までの 12 か月の実績から出しています。式は「経営サマリー」の財務分析と同じで、小さい字は 100 点満点の点数です。</p>
      {sheets.length > SHOWN_SHEETS && (
        <label style={{ ...NOTE, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          ここから過去へ {SHOWN_SHEETS} つ並べる:
          <select style={FIELD} aria-label="財務指標を見る決算" value={sheets[latest]!.month} onChange={(e) => setPicked(e.target.value)}>
            {sheets.map((s) => <option key={s.month} value={s.month}>{s.asOf}</option>)}
          </select>
        </label>
      )}
      <IndicatorGrid table={shown} columns={shown.columns} notes={shown.notes} />
      <IndicatorCharts table={shown} columns={shown.columns} trend={trend} />
      {skippedNote}
    </div>
  );
}
