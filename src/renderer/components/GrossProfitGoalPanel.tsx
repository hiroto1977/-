/**
 * 粗利の目標 (経営サマリーの先頭に置く枠 · 2026-12-09)。
 *
 * 計算と文は `shared/grossProfitGoal.ts` が持つ (この部品は並べるだけ —— `.tsx` は変異検査の外なので、
 * 判定をここに書かない)。目標・期間・開始月は数値パラメータの台帳から来る。
 *
 * 下の「次にやること」は、目標に効く画面への入口である。名前は `SERVICES` から引く (書き写さない)。
 *
 * 「開業前の見込み」(2026-12-11) は、実績が無い間の逆算に使う前提 (業種・粗利率・単価・月の粗利)。
 * 判定と文は `data/goalPlan.ts`、保存は `data/goalPlanStore.ts` が持つ。
 */
import { useOpenOnAttention } from './useOpenOnAttention';
import { useMemo, useState } from 'react';
import {
  GOAL_DISCLAIMER,
  goalMissingNote,
  goalOrdersBlankReason,
  goalMarginNote,
  goalPaceLine,
  goalPlanReachLine,
  goalRevenueBlankReason,
  goalStatusLine,
  goalUnitPriceNote,
  grossProfitGoalProgress,
  type GoalActualRow,
  type GrossProfitGoalParams,
} from '../../shared/grossProfitGoal';
import { jpyOrDash, jpyWhole, pctOrDash } from '../../shared/formatters';
import {
  EMPTY_GOAL_PLAN,
  GOAL_MARGIN_SPEC,
  GOAL_MONTHLY_GROSS_SPEC,
  GOAL_PERIOD_NOTE,
  GOAL_PLAN_NOTE,
  GOAL_UNIT_PRICE_SPEC,
  HYDROPONICS_BASIS_LABEL,
  HYDROPONICS_COST_BASES,
  HYDROPONICS_IMPORT_NOTE,
  goalPlanForm,
  goalPlanFromForm,
  goalPlanFromHydroponics,
  goalCountUnit,
  goalPlanRatios,
  hydroponicsCapacityLine,
  hydroponicsMonthlyGross,
  industryRefusal,
  isEmptyGoalPlan,
  type GoalPlanForm,
  type HydroponicsCostBasis,
  type HydroponicsPlanSource,
} from '../data/goalPlan';
import { loadGoalPlan, saveGoalPlan } from '../data/goalPlanStore';
import { GuardedNumber } from './GuardedNumber';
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
  hydroponics = null,
}: {
  rows: readonly GoalActualRow[];
  aov: number | null;
  params: GrossProfitGoalParams;
  today: string;
  /** 経営サマリーの水耕栽培の試算 (保存した設定が在るときだけ)。 */
  hydroponics?: HydroponicsPlanSource | null;
}) {
  const [loaded] = useState(loadGoalPlan);
  const [plan, setPlan] = useState(loaded.plan);
  const [form, setForm] = useState<GoalPlanForm>(() => goalPlanForm(loaded.plan));
  const [planMessage, setPlanMessage] = useState<string | null>(null);
  const ratios = useMemo(() => goalPlanRatios(plan), [plan]);
  const g = useMemo(() => grossProfitGoalProgress(rows, today, aov, params, ratios), [rows, today, aov, params, ratios]);
  const built = goalPlanFromForm(form);
  const refusals = 'refusals' in built ? built.refusals : [];
  // 見込みの欄に断り・読めない保存値・保存の知らせが在るときは、畳まずに開いて出す (畳むと押した結果が見えない)。
  // フックなので、下の早い return より前で呼ぶ。
  const planNeedsAttention = loaded.note !== null || refusals.length > 0 || planMessage !== null;
  const planFold = useOpenOnAttention(planNeedsAttention);
  if (g === null) return null;

  const industryIssue = industryRefusal(form.industry);
  const setField = (key: keyof GoalPlanForm) => (v: string) => {
    setForm((f) => ({ ...f, [key]: v }));
    setPlanMessage(null);
  };
  function savePlan(): void {
    if (!('plan' in built)) return;
    const r = saveGoalPlan(built.plan);
    if (r.ok) {
      setPlan(built.plan);
      setPlanMessage('見込みを保存しました。');
    } else {
      setPlanMessage(`保存できませんでした: ${r.message}`);
    }
  }
  function clearPlan(): void {
    const r = saveGoalPlan(EMPTY_GOAL_PLAN);
    if (r.ok) {
      setPlan(EMPTY_GOAL_PLAN);
      setForm(goalPlanForm(EMPTY_GOAL_PLAN));
      setPlanMessage('見込みを消しました。');
    } else {
      setPlanMessage(`消せませんでした: ${r.message}`);
    }
  }
  function importHydroponics(basis: HydroponicsCostBasis): void {
    if (hydroponics === null) return;
    setForm(goalPlanForm(goalPlanFromHydroponics(hydroponics, basis)));
    setPlanMessage(`水耕栽培の試算の数字を欄に入れました (${HYDROPONICS_BASIS_LABEL[basis]})。保存を押すと使います。`);
  }
  const reach = goalPlanReachLine(g);
  const capacity = hydroponicsCapacityLine(g, hydroponics);
  const countUnit = goalCountUnit(g, hydroponics);
  const marginNote = goalMarginNote(g);
  const unitPriceNote = goalUnitPriceNote(g);

  const pace = goalPaceLine(g);
  const missing = goalMissingNote(g);
  const revenueBlank = goalRevenueBlankReason(g);
  const ordersBlank = goalOrdersBlankReason(g);

  return (
    <div data-goal-panel={g.phase} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
        {g.firstPeriod} 〜 {g.lastPeriod} の粗利 (売上 − 売上原価) で、{jpyWhole(g.goalYen)} を目指します。
        {plan.industry !== null && <span data-goal-industry> (業種: {plan.industry})</span>}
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
          sub={marginNote ?? undefined}
        />
        <Figure
          label={countUnit === '株' ? '月あたりに要る出荷株数' : '月あたりに要る受注件数'}
          value={g.requiredOrdersPerMonth === null ? '—' : `${g.requiredOrdersPerMonth.toLocaleString('ja-JP')} ${countUnit}`}
          sub={unitPriceNote ?? undefined}
        />
      </div>
      {reach !== null && (
        <div data-goal-plan-reach style={{ fontSize: 13, color: 'var(--text)' }}>
          {reach}
        </div>
      )}
      {capacity !== null && (
        <div data-goal-capacity style={{ fontSize: 13, color: 'var(--text)' }}>
          {capacity}
        </div>
      )}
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

      <details data-goal-months>
        <summary style={{ fontSize: 12, cursor: 'pointer' }}>月ごとの粗利を見る（{g.months.length} か月）</summary>
      <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%', maxWidth: 480, marginTop: 6 }}>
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
      </details>

      <details data-goal-plan-fold open={planFold.open} onToggle={planFold.onToggle}>
        <summary style={{ fontSize: 12, fontWeight: 600, cursor: 'pointer', color: 'var(--text)' }}>
          開業前の見込みを{isEmptyGoalPlan(plan) ? '入れる（まだ入れていません）' : '見る・直す'}
        </summary>
      <div data-goal-plan style={{ ...BOX, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>
          開業前の見込み (後から入れられます){isEmptyGoalPlan(plan) ? ' —— まだ入れていません' : ''}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{GOAL_PLAN_NOTE}</div>
        {loaded.note !== null && (
          <div data-goal-plan-unreadable role="alert" style={{ fontSize: 12, color: 'var(--text)' }}>
            ⚠ {loaded.note}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            業種 (メモ)
            <input
              type="text"
              aria-label="業種 (メモ)"
              data-goal-plan-industry
              value={form.industry}
              placeholder="例: 水耕栽培"
              onChange={(e) => setField('industry')(e.target.value)}
              style={{
                background: 'var(--bg-elev)',
                border: `1px solid ${industryIssue === null ? 'var(--control-border)' : 'var(--danger)'}`,
                borderRadius: 10,
                color: 'var(--text)',
                padding: '6px 8px',
                fontSize: 13,
                width: 160,
              }}
            />
          </label>
          <GuardedNumber spec={GOAL_MARGIN_SPEC} value={form.marginPct} onChange={setField('marginPct')} placeholder="例: 40" />
          <GuardedNumber spec={GOAL_UNIT_PRICE_SPEC} value={form.unitPrice} onChange={setField('unitPrice')} placeholder="例: 5000" />
          <GuardedNumber spec={GOAL_MONTHLY_GROSS_SPEC} value={form.monthlyGross} onChange={setField('monthlyGross')} placeholder="例: 8000000" />
        </div>
        {refusals.length > 0 && (
          <ul data-goal-plan-refusals data-refused-fields role="alert" style={{ margin: 0, paddingLeft: 18, fontSize: 11, color: 'var(--text)' }}>
            {refusals.map((r) => (
              <li key={r}>⛔ {r}</li>
            ))}
          </ul>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="soft" data-goal-plan-save disabled={refusals.length > 0} onClick={savePlan}>
            見込みを保存
          </button>
          <button type="button" data-goal-plan-clear disabled={isEmptyGoalPlan(plan)} onClick={clearPlan}>
            見込みを消す
          </button>
        </div>
        {hydroponics !== null && (
          <div data-goal-plan-hydroponics-choices style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {HYDROPONICS_COST_BASES.map((basis) => (
              <button key={basis} type="button" data-goal-plan-hydroponics={basis} onClick={() => importHydroponics(basis)}>
                水耕栽培の試算から入れる: {HYDROPONICS_BASIS_LABEL[basis]} (月の粗利 {jpyWhole(hydroponicsMonthlyGross(hydroponics, basis))})
              </button>
            ))}
          </div>
        )}
        {planMessage !== null && (
          <div data-goal-plan-message role="status" style={{ fontSize: 12, color: 'var(--text)' }}>
            {planMessage}
          </div>
        )}
        {hydroponics !== null && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{HYDROPONICS_IMPORT_NOTE}</div>}
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{GOAL_PERIOD_NOTE}</div>
      </div>
      </details>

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
