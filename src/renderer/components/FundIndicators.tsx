import { useMemo, useState, type CSSProperties, type ReactElement } from 'react';
import type { FundPlan, FundPlanResult } from '../data/fundPlan';
import { fundIndicators } from '../data/fundIndicators';
import { joinIndicatorTables, type IndicatorRow, type IndicatorTable } from '../data/indicatorTable';
import { BALANCE_SHEET_COLLECTION, type BalanceSheet } from '../data/balanceSheet';
import { KPI_ACTUALS_COLLECTION, type KpiActual } from '../data/kpiActuals';
import { indicatorSheets, recordIndicators } from '../data/recordIndicators';
import { useCollection } from '../data/useCollection';
import { IndicatorCharts } from './IndicatorCharts';
import { useParameters } from '../data/parameterOverrides';
import { radarAxisBands } from '../../shared/parameters';

/** 財務指標 15 種類の表 (2027-01-01) —— 資金計画の年ごとと、入れた記録の決算ごと。計算は `data/fundIndicators.ts` / `data/recordIndicators.ts`。 */

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
const HEAD: CSSProperties = { padding: '4px 4px', textAlign: 'right', fontSize: 11, color: 'var(--text-mute)', borderBottom: '1px solid var(--border-strong)', fontWeight: 600 };
const CELL: CSSProperties = { padding: '4px 4px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderBottom: '1px solid var(--border)', verticalAlign: 'top' };
const SMALL: CSSProperties = { fontSize: 11, color: 'var(--text-mute)' };

function valueText(raw: number | null, unit: string): string {
  return raw === null ? '—' : `${raw.toLocaleString('ja-JP')}${unit}`;
}

const direction = (row: IndicatorRow): string => (row.higherIsBetter ? '大きいほど良い' : '小さいほど良い');

/** `columns` は列の見出し (`table` の列と同じ数)。 */
export function IndicatorGrid({ table, columns, notes }: { table: IndicatorTable; columns: readonly string[]; notes: readonly string[] }): ReactElement {
  return (
    <>
      <table style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%', maxWidth: 640 }}>
        <thead>
          <tr>
            <th style={{ ...HEAD, textAlign: 'left' }}>指標</th>
            {table.averages.map((_, k) => <th key={k} style={HEAD}>{columns[k]}</th>)}
          </tr>
        </thead>
        <tbody>
          <tr data-fund-indicator-average>
            <td style={{ ...CELL, textAlign: 'left', fontWeight: 600 }}>点数の平均</td>
            {table.averages.map((a, k) => (
              <td key={k} style={{ ...CELL, fontWeight: 600 }}>
                {a.score === null ? '—' : `${a.score}点`}
                <div style={{ ...SMALL, fontWeight: 400 }}>{a.count} 種類</div>
              </td>
            ))}
          </tr>
          {table.rows.map((row) => (
            <tr key={row.key} data-fund-indicator={row.key}>
              <td style={{ ...CELL, textAlign: 'left', overflowWrap: 'anywhere' }}>
                {row.label}
                <div style={SMALL}>{direction(row)}</div>
              </td>
              {row.cells.map((y, k) => (
                <td key={k} style={CELL}>
                  {valueText(y.raw, row.unit)}
                  {y.score !== null && <div style={SMALL}>{y.score}点</div>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul data-fund-indicator-notes style={{ ...NOTE, margin: '8px 0 0', paddingLeft: 18 }}>
        {notes.map((t) => <li key={t}>{t}</li>)}
      </ul>
    </>
  );
}

const YEAR_NAMES: readonly string[] = ['1年目', '2年目', '3年目'];

export function FundIndicators({ plan, result }: { plan: FundPlan; result: FundPlanResult }): ReactElement {
  const { values } = useParameters();
  const { records: sheetRecords } = useCollection<BalanceSheet>(BALANCE_SHEET_COLLECTION);
  const { records: actualRecords } = useCollection<KpiActual>(KPI_ACTUALS_COLLECTION);
  const [withRecord, setWithRecord] = useState(false);
  const planned = useMemo(() => fundIndicators(plan, result, radarAxisBands(values)), [plan, result, values]);
  // いちばん新しい決算 1 つ (「経営指標・損益分岐点」の表の、いちばん右の列と同じ)。
  const latest = useMemo(() => recordIndicators(indicatorSheets(sheetRecords).sheets, 0, actualRecords.map((r) => r.data), radarAxisBands(values), 1), [sheetRecords, actualRecords, values]);
  const closing = latest.columns[0];
  const joined = withRecord && closing !== undefined;
  const table = useMemo(() => (joined ? joinIndicatorTables(latest, planned) : planned), [joined, latest, planned]);
  const columns = joined ? ['直近の決算', ...YEAR_NAMES] : YEAR_NAMES;
  const notes = joined
    ? [`「直近の決算」は、いちばん新しい基準日 (${closing}) の記録です。計画は、この計画に入れた事業だけの数字です (決算がほかの事業も含むなら、大きさはそのまま比べられません)。`, ...latest.notes, ...planned.notes]
    : planned.notes;
  return (
    <div data-fund-indicators>
      <p style={NOTE}>
        計画どおりに進んだときの年の終わりの数字を、「経営サマリー」の財務分析と同じ式で出しています。小さい字は 100 点満点の点数です。上の「もし」を選ぶと、ここも変わります。
      </p>
      {closing === undefined ? (
        <p data-fund-indicator-no-record style={NOTE}>「経営指標・損益分岐点」に、基準日を付けて貸借対照表を入れると、いちばん新しい決算と並べて比べられます。</p>
      ) : (
        <label style={{ ...NOTE, display: 'flex', gap: 6, alignItems: 'center', minHeight: 24 }}>
          <input type="checkbox" aria-label="いちばん新しい決算と並べる" checked={withRecord} onChange={(e) => setWithRecord(e.target.checked)} />
          いちばん新しい決算 ({closing}) と並べる
        </label>
      )}
      <IndicatorGrid table={table} columns={columns} notes={notes} />
      <IndicatorCharts table={table} columns={columns} />
    </div>
  );
}
