/**
 * 今やること (ホームの先頭 · 2026-12-09)。
 *
 * 別々の画面の状態を集めて `data/nextActions.ts` へ渡し、返った一覧を並べるだけの部品
 * (判定と文はあちらが持つ —— `.tsx` は変異検査の外なので、ここに判定を書かない)。
 * 読むだけで、どの記録も書き換えない。保管層が答えるまでは何も出さない
 * (答える前の空の一覧で「やることは無い」と言わないため)。
 */
import { useMemo, useSyncExternalStore } from 'react';
import { buildDbSecurityReport } from '../../shared/dbSecurityPosture';
import { grossProfitGoalProgress } from '../../shared/grossProfitGoal';
import { grossProfitGoalParams } from '../../shared/parameters';
import type { ServiceId } from '../../shared/serviceId';
import { CLAIM_CASES_COLLECTION, type ClaimCase } from '../data/claimCases';
import { currentDbSecurityInputs } from '../data/dbPosture';
import { HIGHLIGHT_SETTINGS_COLLECTION, type HighlightSettings } from '../data/highlightSettings';
import { KPI_ACTUALS_COLLECTION, readableKpiRows, type KpiActual } from '../data/kpiActuals';
import { latestRecord } from '../data/latestRecord';
import { DEFAULT_HIGHLIGHT_THRESHOLDS } from '../data/managementHighlights';
import {
  NEXT_ACTION_LEVEL_LABEL,
  NEXT_ACTIONS_EMPTY_NOTE,
  NEXT_ACTIONS_SCOPE_NOTE,
  nextActions,
  nextActionsHiddenNote,
} from '../data/nextActions';
import { useParameters } from '../data/parameterOverrides';
import { computeTrendAlerts } from '../data/trendAlerts';
import { useCollection } from '../data/useCollection';
import { navigateTo } from '../navigate';
import { isAutoLockActive, subscribeAutoLockActive } from '../security/autoLock';
import { SERVICES } from '../services';

const nameOf = (id: ServiceId): string => SERVICES.find((s) => s.id === id)?.label ?? id;

export function NextActionsPanel({ today }: { today: string }) {
  const kpi = useCollection<KpiActual>(KPI_ACTUALS_COLLECTION);
  const claims = useCollection<ClaimCase>(CLAIM_CASES_COLLECTION);
  const thresholds = useCollection<HighlightSettings>(HIGHLIGHT_SETTINGS_COLLECTION);
  const { values } = useParameters();
  // 自動ロックは解錠の後に始まる —— 始まったら診断を読み直す (セキュリティの画面と同じ)。
  const autoLockActive = useSyncExternalStore(subscribeAutoLockActive, isAutoLockActive, () => false);

  const result = useMemo(() => {
    const rows = readableKpiRows(kpi.records.map((r) => r.data)).rows;
    return nextActions({
      claimRows: claims.records.map((r) => r.data),
      securityChecks: buildDbSecurityReport(currentDbSecurityInputs()).actionable,
      goal: grossProfitGoalProgress(rows, today, null, grossProfitGoalParams(values)),
      trend: computeTrendAlerts(rows),
      declineWarnStreak: (latestRecord(thresholds.records)?.data ?? DEFAULT_HIGHLIGHT_THRESHOLDS).declineWarnStreak,
    });
    // autoLockActive は計算に使わない —— 診断を読み直す合図として依存に置く。
  }, [kpi.records, claims.records, thresholds.records, values, today, autoLockActive]);

  if (kpi.loading || claims.loading || thresholds.loading) return null;

  const hidden = nextActionsHiddenNote(result);

  return (
    <section className="home-next" aria-label="今やること" data-next-actions={result.actions.length}>
      <h3 className="home-start-title">今やること</h3>
      {result.actions.length === 0 ? (
        <p className="home-start-lead" data-next-empty>
          {NEXT_ACTIONS_EMPTY_NOTE}
        </p>
      ) : (
        <ol className="home-next-list">
          {result.actions.map((a) => (
            <li key={a.id} className="home-next-item" data-next-action={a.id} data-next-level={a.level}>
              <span className={a.level === 'now' ? 'badge warn' : 'badge'}>{NEXT_ACTION_LEVEL_LABEL[a.level]}</span>
              <div className="home-next-body">
                <strong>{a.title}</strong>
                <p>{a.why}</p>
              </div>
              <button
                type="button"
                data-next-open={a.target}
                onClick={() => navigateTo(a.target, a.view === undefined ? undefined : { view: a.view })}
              >
                {nameOf(a.target)}
              </button>
            </li>
          ))}
        </ol>
      )}
      {hidden !== null && (
        <p className="home-start-lead" data-next-hidden>
          {hidden}
        </p>
      )}
      <p className="home-next-scope">{NEXT_ACTIONS_SCOPE_NOTE}</p>
    </section>
  );
}
