/**
 * 目標 (目標の年の終わりの現金か、その年の利益) から逆算した道を並べる面 (2026-12-31)。
 *
 * 何をどれだけ動かせば届くかは `data/fundGoal.ts` の純関数が求める (ここは並べて、選んだ道を欄へ入れる口を出すだけ)。
 * どの道を選ぶかは利用者が決める。欄へ入れても、保存するまで計画は変わらない。
 *
 * 混ぜる道の割合は、選択肢から選ぶか、自分で打つ (2026-12-31)。打った字は `mixTypedValue` で値に包んで親へ渡し、
 * 読むのは `solveGoal` (`typedMix`)。割合が決まるまで (空欄・読めない・範囲の外・小数が 3 桁以上)、混ぜる道の数字と、欄に入れる口は出さない
 * (届くかの印 `data-goal-reachable` も、その間は `held` —— 裏で数えた別の道の答えを名乗らない)。
 */
import type { CSSProperties, ReactElement } from 'react';
import {
  GOAL_ROUTE_LABELS,
  GOAL_SPREADS,
  GOAL_WEIGHT_LABELS,
  ownSpreadValue,
  spreadEven,
  spreadStill,
  type GoalWeights,
  GOAL_SPREAD_LABELS,
  MIX_CUTS,
  MIX_TYPED_SPECS,
  MIX_UPS,
  goalFundsNote,
  goalHeadline,
  goalRouteLines,
  goalTaxNote,
  mixHeld,
  mixHeldNote,
  mixTypedValue,
  mixUpValue,
  mixValue,
  type GoalAnswer,
  type GoalRoute,
} from '../data/fundGoal';
import { GuardedNumber } from './GuardedNumber';
import type { FundPlan } from '../data/fundPlan';

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
const CARD: CSSProperties = { border: '1px solid var(--border)', borderRadius: 8, padding: 12, background: 'var(--panel)', minWidth: 0 };
const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 12 };

export function FundGoalPanel({
  answer,
  base,
  onApply,
  onMix,
  onSpread,
  mixNote = null,
  spreadNote = null,
}: {
  answer: GoalAnswer;
  base: FundPlan;
  onApply: (route: GoalRoute) => void;
  /** 混ぜる道の割合の決め方を変える (選択欄の値をそのまま渡す。読むのは `solveGoal`)。 */
  onMix: (value: string) => void;
  /** 年ごとの動かし方を変える (選択欄の値をそのまま渡す。読むのは `solveGoal`)。 */
  onSpread: (value: string) => void;
  /** 割合の決め方を端末から読めなかった・端末に残せなかった理由 (無ければ `null`)。決め方そのものは面に残る。 */
  mixNote?: string | null;
  /** 年ごとの動かし方を端末から読めなかった・端末に残せなかった理由 (無ければ `null`)。 */
  spreadNote?: string | null;
}): ReactElement {
  const taxNote = goalTaxNote(answer);
  const fundsNote = goalFundsNote(answer);
  const typed = answer.mixTyped;
  // 止めるのは、混ぜる道のカードだけ。
  const heldRoute = (route: GoalRoute): boolean => route.key === 'both' && mixHeld(answer);
  return (
    <div data-fund-goal>
      <p role="status" data-goal-headline style={{ fontSize: 13, margin: '0 0 8px' }}>{goalHeadline(answer)}</p>
      {taxNote !== null && <p data-goal-tax-note style={NOTE}>{taxNote}</p>}
      {!answer.met && (
        <>
          <p style={NOTE}>
            いまの計画の形 ({spreadEven(answer) ? '売上の年ごとの比・' : ''}消費税の選び方。原価率も、それを下げる道のほかは変えません) を保ったまま、目標に届く数字を、道ごとに逆に求めました。
            道を選んで欄に入れると、下の現金の表と、計画と実績の輪が、その数字に変わります (保存するまで、計画は変わりません)。
          </p>
          <label style={{ display: 'block', fontSize: 13, margin: '0 0 8px' }}>
            年ごとの動かし方{' '}
            <select
              data-goal-spread
              aria-label="年ごとの動かし方"
              value={answer.spread}
              onChange={(e) => onSpread(e.target.value)}
              style={{ border: '1px solid var(--control-border)', maxWidth: '100%', minHeight: 28 }}
            >
              {GOAL_SPREADS.map((k) => (
                <option key={k} value={k}>{GOAL_SPREAD_LABELS[k]}</option>
              ))}
            </select>
          </label>
          {answer.spread === 'own' && (
            <div data-goal-weights style={{ margin: '0 0 8px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '0 0 4px' }}>
                {answer.weights.map((weight, i) => (
                  <label key={i} style={{ fontSize: 13 }}>
                    {i + 1}年目{' '}
                    <select
                      data-goal-weight={i + 1}
                      aria-label={`${i + 1}年目の動かす強さ`}
                      value={weight}
                      onChange={(e) => onSpread(ownSpreadValue(answer.weights.map((w, at) => (at === i ? Number(e.target.value) : w)) as unknown as GoalWeights))}
                      style={{ border: '1px solid var(--control-border)', minHeight: 28 }}
                    >
                      {GOAL_WEIGHT_LABELS.map((label, w) => (
                        <option key={label} value={w}>{label}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <p style={NOTE}>年どうしの比べ方です。いちばん強い年を基準に、ほかの年はその割合で動かします。何 % 動かせば届くかは、下の道が求めます。</p>
              {spreadStill(answer) && (
                <p role="status" data-goal-still style={NOTE}>どの年も「変えない」なので、売上や、人件費と経費を動かす道は求めていません。1 つ以上の年を、ほかの強さにしてください。</p>
              )}
            </div>
          )}
          {spreadNote !== null && (
            <p role="status" data-goal-spread-note style={NOTE}>
              年ごとの動かし方を、この端末に残せていません。{spreadNote}
            </p>
          )}
          {fundsNote !== null && <p data-goal-funds-note style={NOTE}>{fundsNote}</p>}
          <div style={GRID}>
            {answer.routes.map((route) => (
              <div key={route.key} style={CARD} data-goal-route={route.key} data-goal-reachable={heldRoute(route) ? 'held' : route.reachable ? 'yes' : 'no'}>
                <h4 style={{ fontSize: 13, margin: '0 0 6px' }}>{GOAL_ROUTE_LABELS[route.key]}</h4>
                {route.key === 'both' && (
                  <label style={{ display: 'block', fontSize: 12, margin: '0 0 6px' }}>
                    割合の決め方{' '}
                    <select
                      data-goal-mix
                      aria-label="混ぜる道の割合の決め方"
                      value={mixValue(answer)}
                      onChange={(e) => onMix(e.target.value)}
                      style={{ border: '1px solid var(--control-border)', maxWidth: '100%' }}
                    >
                      <option value="">売上と費用を同じ割合で動かす</option>
                      {MIX_CUTS.map((c) => (
                        <option key={c} value={c}>費用を {c}% 減らすと決める</option>
                      ))}
                      {MIX_UPS.map((u) => (
                        <option key={mixUpValue(u)} value={mixUpValue(u)}>売上を {u}% 増やすと決める</option>
                      ))}
                      <option value={mixTypedValue('cut', '')}>費用を減らす割合を、自分で打つ</option>
                      <option value={mixTypedValue('up', '')}>売上を増やす割合を、自分で打つ</option>
                    </select>
                  </label>
                )}
                {route.key === 'both' && typed !== null && (
                  <div data-goal-mix-typed={typed.side} style={{ margin: '0 0 6px' }}>
                    <GuardedNumber
                      spec={MIX_TYPED_SPECS[typed.side]}
                      value={typed.text}
                      onChange={(v) => onMix(mixTypedValue(typed.side, v))}
                      width={200}
                      placeholder="例: 12"
                    />
                  </div>
                )}
                {route.key === 'both' && mixNote !== null && (
                  <p role="status" data-goal-mix-note style={NOTE}>
                    割合の決め方を、この端末に残せていません。{mixNote}
                  </p>
                )}
                {typed !== null && heldRoute(route) ? (
                  <p role="status" data-goal-mix-held style={NOTE}>{mixHeldNote(typed)}</p>
                ) : (
                  goalRouteLines(route, base, answer).map((line) => (
                    <p key={line} style={{ fontSize: 13, lineHeight: 1.6, margin: '0 0 4px' }}>{line}</p>
                  ))
                )}
                {route.reachable && !heldRoute(route) && (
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
