/**
 * 粗利の目標 (経営サマリーの先頭に置く枠 · 2026-12-09)。
 *
 * 計算と文は `shared/grossProfitGoal.ts` が持つ (この部品は並べるだけ —— `.tsx` は変異検査の外なので、
 * 判定をここに書かない)。目標・期間・開始月は数値パラメータの台帳から来る。
 *
 * 下の「次にやること」は、目標に効く画面への入口である。名前は `SERVICES` から引く (書き写さない)。
 */
import { useMemo } from 'react';
import {
  GOAL_DISCLAIMER,
  goalMissingNote,
  goalOrdersBlankReason,
  goalPaceLine,
  goalRevenueBlankReason,
  goalStatusLine,
  grossProfitGoalProgress,
  type GoalActualRow,
  type GrossProfitGoalParams,
} from '../../shared/grossProfitGoal';
import { jpyOrDash, jpyWhole, pctOrDash } from '../../shared/formatters';
import type { ServiceId } from '../../shared/serviceId';
import { navigateTo } from '../navigate';
import { SERVICES } from '../services';

const nameOf = (id: ServiceId): string => SERVICES.find((s) => s.id === id)?.label ?? id;

/** 目標に効く画面と、そこで何をするか。 */
const LEVERS: readonly { readonly id: ServiceId; readonly why: string }[] = [
  { id: 'sales', why: '売れた分を記録する —— 平均受注単価と件数がここから出ます' },
  { id: 'kpi', why: '月ごとの売上と売上原価を入れる —— 粗利の累計がここから出ます' },
  { id: 'funding', why: '仕入れ・広告の元手を確かめる' },
  { id: 'claims', why: '返金・解約で粗利を失わないよう、苦情を早く片付ける' },
  { id: 'settings', why: '目標額・期間・開始月を変える (数値パラメータ)' },
];

const BOX = {
  border: '1px solid var(--border)',
  borderRadius: 8,
  padding: 12,
  background: 'var(--panel)',
} as const;

const CELL = { padding: '4px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right' } as const;

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div style={{ ...BOX, minWidth: 150, flex: '1 1 150px' }}>
      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)' }}>{value}</div>
      {sub !== undefined && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{sub}</div>}
    </div>
  );
}

export function GrossProfitGoalPanel({
  rows,
  aov,
  params,
  today,
}: {
  rows: readonly GoalActualRow[];
  aov: number | null;
  params: GrossProfitGoalParams;
  today: string;
}) {
  const g = useMemo(() => grossProfitGoalProgress(rows, today, aov, params), [rows, today, aov, params]);
  if (g === null) return null;

  const pace = goalPaceLine(g);
  const missing = goalMissingNote(g);
  const revenueBlank = goalRevenueBlankReason(g);
  const ordersBlank = goalOrdersBlankReason(g);

  return (
    <div data-goal-panel={g.phase} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
        {g.firstPeriod} 〜 {g.lastPeriod} の粗利 (売上 − 売上原価) で、{jpyWhole(g.goalYen)} を目指します。
      </div>
      <div data-goal-status style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
        {goalStatusLine(g)}
      </div>
      {pace !== null && (
        <div data-goal-pace style={{ fontSize: 13, color: 'var(--text)' }}>
          {pace}
        </div>
      )}
      {missing !== null && (
        <div data-goal-missing role="alert" style={{ fontSize: 12, color: 'var(--text)' }}>
          ⚠ {missing}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Figure label="粗利の累計" value={jpyWhole(g.achieved)} sub={`目標の ${pctOrDash((g.achieved / g.goalYen) * 100, 1)}`} />
        <Figure label="残り" value={jpyWhole(g.remaining)} sub={`残り ${g.monthsLeft} か月`} />
        <Figure label="月あたりに要る粗利" value={jpyOrDash(g.requiredPerMonth === null ? null : Math.ceil(g.requiredPerMonth))} />
        <Figure
          label="月あたりに要る売上高"
          value={jpyOrDash(g.requiredRevenuePerMonth === null ? null : Math.ceil(g.requiredRevenuePerMonth))}
          sub={g.grossMarginRatio === null ? undefined : `実績の粗利率 ${pctOrDash(g.grossMarginRatio * 100, 1)}`}
        />
        <Figure
          label="月あたりに要る受注件数"
          value={g.requiredOrdersPerMonth === null ? '—' : `${g.requiredOrdersPerMonth.toLocaleString('ja-JP')} 件`}
          sub={aov === null ? undefined : `平均受注単価 ${jpyWhole(aov)}`}
        />
      </div>
      {revenueBlank !== null && (
        <div data-goal-blank="revenue" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {revenueBlank}
        </div>
      )}
      {ordersBlank !== null && (
        <div data-goal-blank="orders" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {ordersBlank}
        </div>
      )}

      <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%', maxWidth: 480 }}>
        <thead>
          <tr>
            <th style={{ ...CELL, textAlign: 'left' }}>月</th>
            <th style={CELL}>粗利</th>
            <th style={CELL}>累計</th>
          </tr>
        </thead>
        <tbody>
          {g.months.map((m) => (
            <tr key={m.period} data-goal-month={m.period}>
              <td style={{ ...CELL, textAlign: 'left' }}>{m.period}</td>
              <td style={CELL}>{m.grossProfit === null ? '未入力' : jpyWhole(m.grossProfit)}</td>
              <td style={CELL}>{jpyWhole(m.cumulative)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div>
        <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: 'var(--text)' }}>次にやること</div>
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, lineHeight: 2 }}>
          {LEVERS.map((l) => (
            <li key={l.id}>
              <button type="button" data-goal-lever={l.id} onClick={() => navigateTo(l.id)} style={{ fontSize: 12 }}>
                {nameOf(l.id)}
              </button>{' '}
              <span style={{ color: 'var(--text-muted)' }}>{l.why}</span>
            </li>
          ))}
        </ul>
      </div>

      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{GOAL_DISCLAIMER}</div>
    </div>
  );
}
