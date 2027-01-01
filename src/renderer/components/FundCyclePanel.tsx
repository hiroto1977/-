/**
 * 計画と実績の輪 (PDCA / OODA) の面 —— 資金計画の月ごとに、実績・差の理由・次にやる事・やった印を入れ、
 * 折れ線・棒・円・レーダーで見る (2026-12-30)。
 *
 * 何を描くか・いまどの段かは `data/fundCycle.ts` の純関数が決める (ここは欄を持って、描くだけ)。
 * 記録は端末の record store に在り、送信しない。AI も使わない。原因と打ち手は利用者が書く。
 */
import { useMemo, useState, type CSSProperties, type ReactElement } from 'react';
import { CycleKpiFill, CyclePurchaseFill, CycleSalesFill } from './CycleRecordFill';
import { BarChartView, LineChartView, PieChartView, RadarChartView } from './Charts';
import { GuardedNumber } from './GuardedNumber';
import { RefusedFieldsNote } from './RefusedFieldsNote';
import { ChangedLatestNote, LatestFormLoading } from './ChangedLatestNote';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useLatestForm } from '../data/useLatestForm';
import { fireReported } from '../data/deviceStoreFailure';
import { refusalLabels, refusedFields, refusingSpecs, type NumSpec } from '../data/inputGuards';
import { clampToCeiling } from '../../shared/inputCeiling';
import { goalProgress, paceApplies, sameNumbers } from '../data/fundGoal';
import { CYCLE_MODE_KEYS, loadCycleMode, saveCycleMode } from '../data/fundCycleModeStore';
import { FUND_PLAN_MONTHS, goalYearOf, manText, planMonthLabel, type FundPlan, type FundPlanRates, type FundPlanResult } from '../data/fundPlan';
import {
  CYCLE_ITEMS,
  CYCLE_ITEM_LABELS,
  CYCLE_MODES,
  CYCLE_RADAR_MAX,
  FUND_CYCLE_COLLECTION,
  MAX_CYCLE_NOTE_CHARS,
  cycleDone,
  cycleFocus,
  cycleGaps,
  cycleMonths,
  cycleProgress,
  cycleRotations,
  cycleSkipped,
  cycleSkippedNote,
  cycleSummary,
  cycleViews,
  fundCycleForm,
  fundCycleOf,
  planMonthIndex,
  type CycleItem,
  type CycleMode,
  type CycleRowForm,
  type FundCycle,
  type FundCycleForm,
} from '../data/fundCycle';

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
const ROW: CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '0 0 8px' };
const LABEL: CSSProperties = { fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: '1 1 220px' };
const FIELD: CSSProperties = {
  padding: '6px 8px',
  border: '1px solid var(--control-border)',
  borderRadius: 6,
  background: 'var(--panel)',
  color: 'var(--text)',
  fontSize: 13,
  minHeight: 24,
  maxWidth: '100%',
};
const CARD: CSSProperties = { border: '1px solid var(--border)', borderRadius: 8, padding: 12, background: 'var(--panel)', minWidth: 0 };
const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 12 };
const CELL: CSSProperties = { padding: '4px 4px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderBottom: '1px solid var(--border)' };
/** レーダーの 2 つの系列の色 (選んだ月・入れた月の平均)。 */
const RADAR_COLORS = ['var(--accent-strong)', 'var(--text-muted)'] as const;

const MAN: Pick<NumSpec, 'kind' | 'allowEmpty' | 'allowZero'> = { kind: 'manYen', allowEmpty: true, allowZero: true };
const SPECS = refusingSpecs<CycleItem>('save', {
  sales: { label: '売上の実績 (万円)', ...MAN },
  cost: { label: '仕入れの実績 (万円)', ...MAN },
  labor: { label: '人件費の実績 (万円)', ...MAN },
  other: { label: '経費の実績 (万円)', ...MAN },
  balance: { label: '月末の現金の実績 (万円)', ...MAN },
});

const MODES = CYCLE_MODE_KEYS;
const STEP_MARK = { done: '✓', now: '▶', todo: '・' } as const;
const STEP_WORD = { done: '済み', now: 'いまここ', todo: 'これから' } as const;

export function FundCyclePanel({
  plan,
  rates,
  result,
  today,
  onApply,
}: {
  plan: FundPlan;
  rates: FundPlanRates;
  result: FundPlanResult;
  today: string;
  /** 見込みから逆算した道の数字を、計画の欄へ入れる (保存はしない)。 */
  onApply: (target: FundPlan) => void;
}): ReactElement {
  const cycle = useLatestForm<FundCycle, FundCycleForm>(FUND_CYCLE_COLLECTION, fundCycleForm);
  const submit = useSubmitGuard();
  // 選んだ呼び方は端末に残す (2026-12-31 · `fundCycleModeStore.ts`) —— 開き直しても、前に選んだ呼び方で見る。
  const [loadedMode] = useState(loadCycleMode);
  const [mode, setMode] = useState<CycleMode>(loadedMode.mode);
  // 読めなかった理由・書けなかった理由 (どちらも無ければ `null`)。選択そのものは面に残る。
  const [modeNote, setModeNote] = useState<string | null>(loadedMode.note);
  const chooseMode = (next: CycleMode): void => {
    setMode(next);
    const written = saveCycleMode(next);
    setModeNote(written.ok ? null : written.message);
  };
  const [picked, setPicked] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  // 欄へ入れた計画 (その数字が欄に在る間だけ、入れたことを言う)。
  const [applied, setApplied] = useState<FundPlan | null>(null);

  const months = useMemo(() => cycleMonths(cycle.form), [cycle.form]);
  // いま回している月は、保存してある記録から決める (打っている途中で、見ている月が次へ動かないように)。
  const stored = cycle.latest?.data ?? null;
  const focus = useMemo(() => cycleFocus(cycleMonths(fundCycleForm(stored)), planMonthIndex(plan.start, today)), [stored, plan.start, today]);
  const t = picked ?? focus;
  const row = cycle.form[t - 1] as CycleRowForm;
  const refused = refusedFields(SPECS, row);
  const labels = refusalLabels(SPECS, refused, CYCLE_ITEMS);
  const monthPlan = result.months[t - 1];
  const gaps = monthPlan ? cycleGaps(monthPlan, months[t - 1] ?? null) : [];
  const views = cycleViews(result, months, t, mode, plan.start);
  const skipped = cycleSkipped(months);
  const skippedNote = cycleSkippedNote(skipped, plan.start);
  // 見ている月を除いた、いちばん古い飛ばした月へ進む。
  const nextSkipped = skipped.find((s) => s !== t);
  const summary = cycleSummary(result, months, t, mode, plan.start);
  // 利益の目標は、資金計画の計算をくり返し呼ぶ (逆算)。打つたびに数え直さないよう、入力が変わったときだけ。
  const track = useMemo(() => goalProgress(plan, rates, result, months), [plan, rates, result, months]);
  const goalYear = goalYearOf(plan);
  const applies = useMemo(() => paceApplies(plan, rates, result, months), [plan, rates, result, months]);
  const progress = cycleProgress(months[t - 1] ?? null, mode);
  const name = planMonthLabel(plan.start, t, true);
  const { steps } = CYCLE_MODES[mode];

  const change = (patch: Partial<CycleRowForm>): void => {
    cycle.update((f) => f.map((r, i) => (i === t - 1 ? { ...r, ...patch } : r)));
    // 打ち始めたら、見ている月を留める (別の画面の保存で、打っている途中の月が動かないように)。
    setPicked(t);
    setSaved(false);
  };
  async function onSave(): Promise<void> {
    const ok = await cycle.save(fundCycleOf(cycle.form));
    setSaved(ok);
    // この月を回し終えたら、留めを外して、次に回す月へ進む。
    if (ok && cycleDone(months[t - 1] ?? null)) setPicked(null);
  }
  const go = (to: number): void => {
    setPicked(to);
    setSaved(false);
  };

  if (!cycle.ready) return <LatestFormLoading collection={FUND_CYCLE_COLLECTION} what="計画と実績の記録" />;

  return (
    <div data-fund-cycle>
      <p style={NOTE}>
        資金計画の 1 か月を 1 つの輪として回します。月が終わったら実績を入れ、計画との差の理由と、次にやる事を書き、やったら印を付けます。
        4 つとも入ると、次の月の輪へ進みます。金額は<strong>万円・税込み</strong>で、記録はこの端末の中だけに残ります。
      </p>
      <div style={ROW}>
        <div role="group" aria-label="輪の呼び方" style={{ display: 'flex', gap: 6 }}>
          {MODES.map((k) => (
            <button key={k} type="button" data-cycle-mode={k} aria-pressed={mode === k} className={mode === k ? 'primary' : 'ghost'} onClick={() => chooseMode(k)}>
              {CYCLE_MODES[k].label}
            </button>
          ))}
        </div>
        <span data-cycle-rotations style={{ fontSize: 12 }}>回し終えた輪: {cycleRotations(months)} 回</span>
      </div>
      {modeNote !== null && (
        <p role="status" data-cycle-mode-note style={NOTE}>
          呼び方の選択を、この端末に残せていません。{modeNote}
        </p>
      )}
      <div style={ROW}>
        <button type="button" data-cycle-step-month="prev" aria-label="前の月へ" disabled={t <= 1 || refused.length > 0} onClick={() => go(t - 1)}>
          ◀ 前
        </button>
        <label style={{ fontSize: 12 }}>
          <span style={{ marginRight: 6 }}>見る月</span>
          <select style={FIELD} aria-label="輪を見る月" value={String(t)} disabled={refused.length > 0} onChange={(e) => go(Number(e.target.value))}>
            {Array.from({ length: FUND_PLAN_MONTHS }, (_, i) => (
              <option key={i} value={String(i + 1)}>
                {planMonthLabel(plan.start, i + 1)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" data-cycle-step-month="next" aria-label="次の月へ" disabled={t >= FUND_PLAN_MONTHS || refused.length > 0} onClick={() => go(t + 1)}>
          次 ▶
        </button>
        {picked !== null && picked !== focus && (
          <button type="button" className="ghost" data-cycle-to-focus onClick={() => go(focus)}>
            いま回している月へ
          </button>
        )}
      </div>

      {skippedNote !== null && (
        <div role="status" data-cycle-skipped style={{ fontSize: 13, margin: '0 0 8px' }}>
          <p style={{ margin: '0 0 4px' }}>{skippedNote}</p>
          {nextSkipped !== undefined && (
            <button type="button" className="ghost" data-cycle-to-skipped disabled={refused.length > 0} onClick={() => go(nextSkipped)}>
              {planMonthLabel(plan.start, nextSkipped, true)}の輪を開く
            </button>
          )}
        </div>
      )}

      <ol data-cycle-steps aria-label={`${name}の輪の段`} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, listStyle: 'none', padding: 0, margin: '0 0 8px' }}>
        {steps.map((s, i) => {
          const state = i < progress ? 'done' : i === progress ? 'now' : 'todo';
          return (
            <li
              key={s}
              data-cycle-step={state}
              aria-current={state === 'now' ? 'step' : undefined}
              aria-label={`${s} (${STEP_WORD[state]})`}
              style={{
                padding: '4px 10px',
                borderRadius: 6,
                fontSize: 13,
                border: `1px solid ${state === 'now' ? 'var(--accent-strong)' : 'var(--border)'}`,
                fontWeight: state === 'now' ? 700 : 400,
                color: state === 'todo' ? 'var(--text-mute)' : 'var(--text)',
              }}
            >
              <span aria-hidden="true">{STEP_MARK[state]} </span>
              {s}
            </li>
          );
        })}
      </ol>
      <div role="status" data-cycle-summary style={{ fontSize: 13, margin: '0 0 12px' }}>
        {summary.map((line) => <p key={line} style={{ margin: '0 0 4px' }}>{line}</p>)}
      </div>

      <h4 style={{ fontSize: 13, margin: '8px 0 4px' }}>{name}の実績</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(130px, 100%), 1fr))', gap: 6, maxWidth: 720 }}>
        {CYCLE_ITEMS.map((k) => (
          <GuardedNumber key={k} spec={SPECS[k]} value={row[k]} style={{ width: '100%' }} onChange={(v) => change({ [k]: v })} />
        ))}
      </div>
      <CycleSalesFill start={plan.start} t={t} name={name} value={row.sales} onFill={(man) => change({ sales: man })} />
      <CyclePurchaseFill start={plan.start} t={t} name={name} value={row.cost} onFill={(man) => change({ cost: man })} />
      <CycleKpiFill start={plan.start} t={t} name={name} labor={row.labor} other={row.other} onFill={(item, man) => change({ [item]: man })} />
      <table data-cycle-gaps style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%', maxWidth: 480, margin: '8px 0' }}>
        <thead>
          <tr>
            <th style={{ ...CELL, textAlign: 'left', fontSize: 11 }}>{name} (万円)</th>
            <th style={{ ...CELL, fontSize: 11 }}>計画</th>
            <th style={{ ...CELL, fontSize: 11 }}>実績</th>
            <th style={{ ...CELL, fontSize: 11 }}>差</th>
          </tr>
        </thead>
        <tbody>
          {gaps.map((g) => (
            <tr key={g.item} data-cycle-gap={g.item}>
              <td style={{ ...CELL, textAlign: 'left' }}>{CYCLE_ITEM_LABELS[g.item]}</td>
              <td style={CELL}>{manText(g.plan)}</td>
              <td style={CELL}>{g.actual === null ? '—' : manText(g.actual)}</td>
              <td style={CELL}>{g.diff === null ? '—' : `${g.diff > 0 ? '+' : ''}${manText(g.diff)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ ...ROW, alignItems: 'flex-end' }}>
        <label style={LABEL}>
          計画との差の理由
          <input style={FIELD} aria-label="計画との差の理由" placeholder="例: 雨の日が多く、来店が減った" value={row.cause} onChange={(e) => change({ cause: clampToCeiling(e.target.value, MAX_CYCLE_NOTE_CHARS) })} />
        </label>
        <label style={LABEL}>
          次にやる事
          <input style={FIELD} aria-label="次にやる事" placeholder="例: 雨の日の持ち帰りの割引を試す" value={row.action} onChange={(e) => change({ action: clampToCeiling(e.target.value, MAX_CYCLE_NOTE_CHARS) })} />
        </label>
      </div>
      <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center', minHeight: 24, margin: '0 0 8px' }}>
        <input type="checkbox" aria-label="決めた事をやった" checked={row.done} onChange={(e) => change({ done: e.target.checked })} />
        決めた事をやった
      </label>
      <div style={ROW}>
        <button
          type="button"
          className="primary"
          data-cycle-save
          disabled={submit.busy || refused.length > 0}
          onClick={() => fireReported(submit.run(onSave))}
        >
          輪の記録をこの端末に保存する
        </button>
        {saved && <span data-cycle-saved role="status" style={{ fontSize: 12, color: 'var(--success)' }}>保存しました。</span>}
      </div>
      <RefusedFieldsNote labels={labels} kind="save" />
      <ChangedLatestNote
        changed={cycle.changed}
        what="計画と実績の記録"
        then="もう一度、保存のボタンを押すと、この欄の内容で上書きします。"
        onLoadSaved={() => {
          cycle.loadSaved();
          setSaved(false);
        }}
      />
      <p style={NOTE}>計画を直すときは、上の「計画を入れる」の欄の数字を変えて保存します (次の輪は、直した計画と比べます)。</p>

      <div style={GRID}>
        <div style={CARD} data-cycle-chart="line">
          <LineChartView series={views.line} unit="万円" title={`月末の現金の計画と実績（縦の線は ${name}）`} options={{ width: 320, height: 200, xLabels: views.lineLabels }} markIndex={views.lineMark} />
        </div>
        <div style={CARD} data-cycle-chart="bar">
          <BarChartView items={views.bars} unit="万円" title={`${name}の実績と計画の差`} options={{ width: 320, height: 200 }} />
          <p style={{ ...NOTE, margin: '4px 0 0' }}>0 より上は計画より多く、下は少ない額です。実績を入れていない項目は、棒を描きません。</p>
        </div>
        <div style={CARD} data-cycle-chart="pie">
          <PieChartView slices={views.pie} title={`輪がいまどの段に在るか（月の数・${CYCLE_MODES[mode].label}）`} options={{ size: 200, innerRadius: 0 }} />
          <p style={{ ...NOTE, margin: '4px 0 0' }}>1 か月目から、見ている月と記録の在る月までを数えています。</p>
        </div>
        <div style={CARD} data-cycle-chart="radar">
          <RadarChartView
            axes={views.radarAxes}
            series={views.radar}
            title={`実績 ÷ 計画（${name}と、入れた月の平均）`}
            options={{ size: 220, min: 0, max: CYCLE_RADAR_MAX }}
            colorFor={(_, i) => RADAR_COLORS[i] ?? RADAR_COLORS[1]}
          />
          <p style={{ ...NOTE, margin: '4px 0 0' }}>
            計画どおりが 100 で、目盛りの上端は {CYCLE_RADAR_MAX} です。実績を入れていない項目と、計画が 0 以下の項目は、中心に置いています。
          </p>
        </div>
      </div>

      {track !== null && (
        <div data-goal-track style={{ marginTop: 12 }}>
          <h4 style={{ fontSize: 13, margin: '8px 0 4px' }}>目標までの進み具合</h4>
          <div role="status">
            {track.lines.map((line) => <p key={line} data-goal-track-line style={{ fontSize: 13, margin: '0 0 4px' }}>{line}</p>)}
          </div>
          {applies.length > 0 && (
            <div data-goal-track-apply style={{ margin: '4px 0 8px' }}>
              <div style={ROW}>
                {applies.map((a) => (
                  <button
                    key={a.key}
                    type="button"
                    data-goal-track-apply-route={a.key}
                    aria-label={`いまの調子から「${a.label}」道の数字を計画の欄に入れる`}
                    onClick={() => {
                      onApply(a.plan);
                      setApplied(a.plan);
                    }}
                  >
                    {a.label}道を欄に入れる
                  </button>
                ))}
              </div>
              <p style={NOTE}>
                押すと、いまの調子に合わせた数字 (売上・原価率・人件費・経費) に、選んだ道の分を足した計画が、上の計画の欄に入ります。保存するまで、計画は変わりません。
              </p>
            </div>
          )}
          {applied !== null && sameNumbers(plan, applied) && (
            <p role="status" data-goal-track-applied style={{ fontSize: 13, margin: '0 0 8px' }}>
              上の計画の欄に入れました。数字を確かめて、計画を保存すると、次の輪からこの計画と比べます。
            </p>
          )}
          {track.series.length > 0 && (
            <div style={{ ...CARD, maxWidth: 720 }} data-goal-track-chart>
              <LineChartView series={track.series} unit="万円" title={`月末の現金の計画・実績（3 年ぶん）と、目標の線（${goalYear}年目の終わりまで）`} options={{ width: 320, height: 200, xLabels: track.labels }} />
              <p style={{ ...NOTE, margin: '4px 0 0' }}>実績は、月末の現金を入れた月だけ点を打ちます。見通しは、いちばん新しい実績と計画の差が、そのまま続くと置いた数です。</p>
            </div>
          )}
          {track.bars.length > 0 && (
            <div style={{ ...CARD, maxWidth: 720 }} data-goal-track-chart>
              <BarChartView items={track.bars} unit="万円" title={`${goalYear}年目の利益（税金を引いた後）の目標・計画・いまの調子`} options={{ width: 320, height: 200 }} />
              <p style={{ ...NOTE, margin: '4px 0 0' }}>「いまの調子」は、{goalYear} 年目の終わりまでに実績を入れた月の 実績 ÷ 計画 が、{goalYear} 年目まで続くと置いて、税金まで数え直した数です。調子 (実績 ÷ 計画) を出せたときに出ます。</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
