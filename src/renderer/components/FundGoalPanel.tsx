/**
 * 3 年後の目標から逆算した道を並べる面 (2026-12-31)。
 *
 * 何をどれだけ動かせば届くかは `data/fundGoal.ts` の純関数が求める (ここは並べて、選んだ道を欄へ入れる口を出すだけ)。
 * どの道を選ぶかは利用者が決める。欄へ入れても、保存するまで計画は変わらない。
 */
import type { CSSProperties, ReactElement } from 'react';
import { GOAL_ROUTE_LABELS, MIX_CUTS, goalHeadline, goalRouteLines, sanitizeMixCut, type GoalAnswer, type GoalRoute, type MixCut } from '../data/fundGoal';
import type { FundPlan } from '../data/fundPlan';

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
const CARD: CSSProperties = { border: '1px solid var(--border)', borderRadius: 8, padding: 12, background: 'var(--panel)', minWidth: 0 };
const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 12 };

export function FundGoalPanel({
  answer,
  base,
  onApply,
  onMixCut,
}: {
  answer: GoalAnswer;
  base: FundPlan;
  onApply: (route: GoalRoute) => void;
  /** 混ぜる道で、人件費と経費を減らす割合を決める (null = 売上と同じ割合)。 */
  onMixCut: (cut: MixCut | null) => void;
}): ReactElement {
  return (
    <div data-fund-goal>
      <p role="status" data-goal-headline style={{ fontSize: 13, margin: '0 0 8px' }}>{goalHeadline(answer)}</p>
      {!answer.met && (
        <>
          <p style={NOTE}>
            いまの計画の形 (売上の年ごとの比・原価率・消費税の選び方) を保ったまま、目標に届く数字を、道ごとに逆に求めました。
            道を選んで欄に入れると、下の現金の表と、計画と実績の輪が、その数字に変わります (保存するまで、計画は変わりません)。
          </p>
          <div style={GRID}>
            {answer.routes.map((route) => (
              <div key={route.key} style={CARD} data-goal-route={route.key} data-goal-reachable={route.reachable ? 'yes' : 'no'}>
                <h4 style={{ fontSize: 13, margin: '0 0 6px' }}>{GOAL_ROUTE_LABELS[route.key]}</h4>
                {route.key === 'both' && (
                  <label style={{ display: 'block', fontSize: 12, margin: '0 0 6px' }}>
                    人件費と経費を減らす割合{' '}
                    <select
                      data-goal-mix-cut
                      aria-label="混ぜる道で、人件費と経費を減らす割合"
                      value={answer.mixCut ?? ''}
                      onChange={(e) => onMixCut(sanitizeMixCut(e.target.value))}
                      style={{ border: '1px solid var(--control-border)', maxWidth: '100%' }}
                    >
                      <option value="">売上を増やす割合と同じ</option>
                      {MIX_CUTS.map((c) => (
                        <option key={c} value={c}>{c}% と決める</option>
                      ))}
                    </select>
                  </label>
                )}
                {goalRouteLines(route, base, answer).map((line) => (
                  <p key={line} style={{ fontSize: 13, lineHeight: 1.6, margin: '0 0 4px' }}>{line}</p>
                ))}
                {route.reachable && (
                  <button type="button" data-goal-apply={route.key} aria-label={`「${GOAL_ROUTE_LABELS[route.key]}」の数字を計画の欄に入れる`} onClick={() => onApply(route)}>
                    この数字を計画の欄に入れる
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
