/**
 * 3 年の資金計画 (2026-12-30 · 利用者の答え「オススメで」)。
 *
 * 年の額を万円・税込みで入れると、36 か月分の現金・足りなくなる月・消費税と法人の税金・「もし、こうなったら」の比べを
 * その場で出す。計算は `data/fundPlan.ts` の純関数で、計画は端末の record store に在り、送信しない。AI も使わない。
 */
import { useMemo, useState, type CSSProperties, type ReactElement } from 'react';
import { Section } from '../components/StatusBar';
import { GuardedNumber } from '../components/GuardedNumber';
import { RefusedFieldsNote } from '../components/RefusedFieldsNote';
import { ChangedLatestNote, LatestFormLoading } from '../components/ChangedLatestNote';
import { CashBars, FundPlanSheet, Man, MonthTable, YearTable } from '../components/FundPlanReport';
import { FundCyclePanel } from '../components/FundCyclePanel';
import { FundIndicators } from '../components/FundIndicators';
import { FundGoalPanel } from '../components/FundGoalPanel';
import { loadGoalMix, loadGoalSpread, saveGoalMix, saveGoalSpread } from '../data/fundGoalMixStore';
import { FundPlanHistoryPanel, FundPlanUnsaved } from '../components/FundPlanHistoryPanel';
import { solveGoal } from '../data/fundGoal';
import { removeAllEarlierConfirm, removeAllEarlierNote, removeEarlierConfirm, removeEarlierNote, savedPlans, type PlanFieldKey, type SavedPlan } from '../data/fundPlanHistory';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useLatestForm } from '../data/useLatestForm';
import { useParameters } from '../data/parameterOverrides';
import { fireReported } from '../data/deviceStoreFailure';
import { refusalLabels, refusedFields, refusingSpecs, type NumSpec } from '../data/inputGuards';
import {
  FUND_PLAN_CHOICES,
  FUND_PLAN_COLLECTION,
  FUND_PLAN_EXAMPLE,
  FUND_PLAN_NUMBER_KEYS,
  MAX_DELAY_MONTHS,
  MAX_LAG_MONTHS,
  YEAR_ITEMS,
  computeFundPlan,
  fundPlanAdvice,
  fundPlanForm,
  fundPlanOf,
  planMonthLabel,
  type FundPlan,
  type FundPlanChoiceKey,
  type FundPlanForm,
  type FundPlanNumberKey,
  type FundPlanRates,
  type YearItem,
} from '../data/fundPlan';
import { AS_PLANNED, FUND_PLAN_NOTES, FUND_PLAN_SCENARIOS, type FundPlanScenario } from '../../shared/fundPlanGuide';
import { scheduleParams, type ParameterValues } from '../../shared/parameters';
import { localIsoDate } from '../../shared/localDate';

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
const LABEL: CSSProperties = { fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 };
const ROW: CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' };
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
const CELL: CSSProperties = { padding: '4px 4px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderBottom: '1px solid var(--border)' };

const YEAR_LABELS: Readonly<Record<YearItem, string>> = {
  salesReduced: '売上: 食品・持ち帰り・通販の食品 (軽減税率)',
  salesStandard: '売上: それ以外・店内の飲食 (標準税率)',
  labor: '人件費 (会社が払う社会保険料も)',
  other: 'その他の経費 (家賃・光熱費など・利息を除く)',
  interest: '借入の利息',
  repay: '借入の元金の返済',
};
const YEAR_SHORT: Readonly<Record<YearItem, string>> = {
  salesReduced: '軽減の売上', salesStandard: '標準の売上', labor: '人件費', other: '経費', interest: '利息', repay: '返済',
};

const man = (label: string): NumSpec => ({ label, kind: 'manYen', allowEmpty: true, allowZero: true });
const yearSpecs = Object.fromEntries(
  YEAR_ITEMS.flatMap((item) => ([1, 2, 3] as const).map((y) => [`${item}${y}`, man(`${YEAR_SHORT[item]} ${y}年目`)])),
) as Record<`${YearItem}${1 | 2 | 3}`, NumSpec>;

const SPECS = refusingSpecs<FundPlanNumberKey>('save', {
  own: man('自己資金 (万円)'),
  loan: man('借入 (万円)'),
  investUntaxed: man('土地・保証金など、消費税の無い投資 (万円)'),
  investTaxed: man('設備・内装など、消費税の在る投資 (万円)'),
  depreciation: man('1 年の減価償却 (万円・税込み)'),
  costPct: { label: '原価率 (仕入れ ÷ 売上・%)', kind: 'percent', allowEmpty: true, allowZero: true, min: 0, max: 100 },
  corpTaxPct: { label: '法人の税金の割合 (利益に対して・%)', kind: 'percent', allowEmpty: true, allowZero: true, min: 0, max: 100 },
  ...yearSpecs,
});

/** 目標の額 (計画の数の欄とは別に持つ —— 計算には入らず、逆算の相手になる)。どの年の目標かは「目標にする年」で選ぶ。 */
const GOAL_SPECS = refusingSpecs<'goal' | 'goalOther'>('save', {
  goal: { label: '目標の額 (万円)', kind: 'manYen', allowEmpty: true, allowZero: true },
  goalOther: { label: 'もう 1 つの目標の額 (万円)', kind: 'manYen', allowEmpty: true, allowZero: true },
});

/** 選ぶ欄と開業の月の呼び名 (欄と、前の計画との差の表が、同じ名前で言う)。 */
const CHOICE_LABELS: Readonly<Record<FundPlanChoiceKey, string>> = {
  goalYear: '目標にする年',
  goalKind: '目標にする数字',
  costRate: '仕入れる物',
  growth: '売上の月への分け方',
  tax1: '1年目の消費税',
  tax2: '2年目の消費税',
  tax3: '3年目の消費税',
  deemed: '簡易課税の業種',
};
const START_LABEL = '1 か月目 (開業の月)';
const FIELD_LABELS: Readonly<Record<PlanFieldKey, string>> = {
  ...(Object.fromEntries(FUND_PLAN_NUMBER_KEYS.map((k) => [k, SPECS[k].label])) as Record<FundPlanNumberKey, string>),
  ...CHOICE_LABELS,
  start: START_LABEL,
  goal: GOAL_SPECS.goal.label,
  goalOther: GOAL_SPECS.goalOther.label,
};

/** 数値パラメータ → 税の前提。 */
function ratesOf(v: ParameterValues): FundPlanRates {
  return {
    standard: v['tax.consumptionStandardRate'],
    reduced: v['tax.consumptionReducedRate'],
    schedule: scheduleParams(v),
    corporateInterimLine: v['fundPlan.corporateInterimLine'],
    exemptionLine: v['consumptionBusiness.exemptionThreshold'],
    simplifiedLine: v['consumptionBusiness.simplifiedEligibilityThreshold'],
  };
}

function Choice({ name, form, onChange }: { name: FundPlanChoiceKey; form: FundPlanForm; onChange: (key: FundPlanChoiceKey, v: string) => void }): ReactElement {
  const label = CHOICE_LABELS[name];
  return (
    <label style={LABEL}>
      {label}
      <select style={FIELD} aria-label={label} value={form[name]} onChange={(e) => onChange(name, e.target.value)}>
        {Object.entries(FUND_PLAN_CHOICES[name]).map(([k, text]) => <option key={k} value={k}>{text}</option>)}
      </select>
    </label>
  );
}

const range = (from: number, to: number, step: number): number[] => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);

export function FundPlanPage() {
  const plan = useLatestForm<FundPlan, FundPlanForm>(FUND_PLAN_COLLECTION, fundPlanForm);
  const { values } = useParameters();
  const submit = useSubmitGuard();
  const [saved, setSaved] = useState(false);
  // 前の保存を消そうとした後に言う文 (面の状態だけに置く)。
  const [historyNote, setHistoryNote] = useState<string | null>(null);
  const [scenario, setScenario] = useState<FundPlanScenario>(AS_PLANNED);
  const [year, setYear] = useState(0);
  const [sheet, setSheet] = useState(false);

  const form = plan.form;
  const goalRefused = refusedFields(GOAL_SPECS, form);
  const refused = [...refusedFields(SPECS, form), ...goalRefused];
  const labels = [...refusalLabels(GOAL_SPECS, goalRefused, ['goal', 'goalOther']), ...refusalLabels(SPECS, refusedFields(SPECS, form), FUND_PLAN_NUMBER_KEYS)];
  const blank = FUND_PLAN_NUMBER_KEYS.every((k) => form[k].trim() === '');
  const current = useMemo(() => fundPlanOf(form), [form]);
  const rates = useMemo(() => ratesOf(values), [values]);
  const result = useMemo(() => computeFundPlan(current, rates, scenario), [current, rates, scenario]);
  // 輪が比べる相手は、いつも計画どおりの数字 (「もし」を選んでも変わらない)。
  const asPlanned = useMemo(() => computeFundPlan(current, rates), [current, rates]);
  // 混ぜる道の割合の決め方 (選択欄の値。空なら、売上を増やす割合と費用を減らす割合が同じ)。
  // 決め方は端末に残す (2026-12-31 · `fundGoalMixStore.ts`) —— 開き直しても、前に決めた割合で逆算を見る。
  const [loadedMix] = useState(loadGoalMix);
  const [mix, setMix] = useState(loadedMix.mix);
  // 読めなかった理由・書けなかった理由 (どちらも無ければ `null`)。決め方そのものは面に残る。
  const [mixNote, setMixNote] = useState<string | null>(loadedMix.note);
  const chooseMix = (next: string): void => {
    setMix(next);
    const written = saveGoalMix(next);
    setMixNote(written.ok ? null : written.message);
  };
  // 年ごとの動かし方も端末に残す (同じ `fundGoalMixStore.ts`)。
  const [loadedSpread] = useState(loadGoalSpread);
  const [spread, setSpread] = useState<string>(loadedSpread.spread);
  const [spreadNote, setSpreadNote] = useState<string | null>(loadedSpread.note);
  const chooseSpread = (next: string): void => {
    setSpread(next);
    const written = saveGoalSpread(next);
    setSpreadNote(written.ok ? null : written.message);
  };
  const answer = useMemo(() => solveGoal(current, rates, mix, spread), [current, rates, mix, spread]);
  const saves = useMemo(() => savedPlans(plan.records), [plan.records]);
  const compared = useMemo(() => FUND_PLAN_SCENARIOS.map((s) => ({ ...s, result: computeFundPlan(current, rates, s) })), [current, rates]);
  const advice = fundPlanAdvice(current, result, rates);
  const ready = plan.ready && !blank && refused.length === 0;
  const planned = scenario.salesPct === 100 && scenario.lagMonths === 0 && scenario.delayMonths === 0;
  const scenarioText = planned ? '計画どおり' : `売上 ${scenario.salesPct}%・入金 ${scenario.lagMonths} か月遅れ・開業 ${scenario.delayMonths} か月遅れ`;

  // 前の保存を 1 件消す: 保管層の今で「最新ではない」と確かめてから訊き、はいのときだけ消す (`removeEarlier`)。
  // 前の文は、押した時に消す (消せなかったとき・保存し直した後に、前の「消しました」を残さない)。
  const removeSaved = async (s: SavedPlan): Promise<void> => {
    setHistoryNote(null);
    const answered = await plan.removeEarlier(s.id, () => window.confirm(removeEarlierConfirm(s.at)));
    setHistoryNote(removeEarlierNote(answered, s.at));
  };

  // 前の保存を全部消す: 件数は保管層の今で数え、その件数を言って訊く (`removeAllEarlier`)。いま保存されている計画は消さない。
  // `upTo` を渡すと、その時刻までに保存した物だけ (2027-01-01)。
  const removeAllSaved = async (upTo?: number): Promise<void> => {
    setHistoryNote(null);
    const answered = await plan.removeAllEarlier((count) => window.confirm(removeAllEarlierConfirm(count, upTo)), upTo);
    setHistoryNote(removeAllEarlierNote(answered, upTo));
  };

  const change = (key: keyof FundPlanForm, v: string): void => {
    plan.update((f) => ({ ...f, [key]: v }));
    setSaved(false);
  };

  /** 逆算した計画の数字を、計画の欄へ入れる (変わった欄だけ。保存はしない)。 */
  const applyPlan = (target: FundPlan): void => {
    plan.update((f) => ({ ...f, ...Object.fromEntries(FUND_PLAN_NUMBER_KEYS.filter((k) => target[k] !== current[k]).map((k) => [k, String(target[k])])) }));
    setSaved(false);
  };

  return (
    <div data-fund-plan>
      {sheet && ready && (
        <FundPlanSheet plan={current} result={result} planned={asPlanned} advice={advice} scenario={scenarioText} today={localIsoDate()} onClose={() => setSheet(false)} />
      )}
      <div hidden={sheet && ready}>
        <Section title="計画を入れる">
          <p style={NOTE}>
            金額は<strong>万円・税込み</strong>で、年の合計を入れます。空いている欄は 0 として計算します。入れた計画はこの端末の中だけに残り、送信しません。
          </p>
          {!plan.ready ? (
            <LatestFormLoading collection={FUND_PLAN_COLLECTION} what="資金計画の入力" />
          ) : (
            <>
              {blank && (
                <p style={NOTE}>
                  <button type="button" data-fund-example onClick={() => plan.update(() => fundPlanForm(FUND_PLAN_EXAMPLE))}>
                    例の数字を入れてみる
                  </button>{' '}
                  小さな食品の店の例です。後から自分の数字に直せます。
                </p>
              )}
              <h4 style={{ fontSize: 13, margin: '8px 0 4px' }}>目標 (先に決める)</h4>
              <div style={ROW} data-fund-goal-input>
                <Choice name="goalYear" form={form} onChange={change} />
                <Choice name="goalKind" form={form} onChange={change} />
                <GuardedNumber spec={GOAL_SPECS.goal} value={form.goal} width={170} onChange={(v) => change('goal', v)} />
                <GuardedNumber spec={GOAL_SPECS.goalOther} value={form.goalOther} width={190} onChange={(v) => change('goalOther', v)} />
              </div>
              <p style={{ ...NOTE, marginTop: 4 }}>目標にする年 (1〜3 年目) と数字を選んで額を入れると、下の欄の計画から、目標に届く数字を逆に求めます。空欄のままでも計画は作れます。</p>
              <p data-goal-other-hint style={{ ...NOTE, marginTop: 4 }}>
                「もう 1 つの目標の額」は、いまの選び方では<strong>{form.goalKind === 'profit' ? FUND_PLAN_CHOICES.goalKind.cash : FUND_PLAN_CHOICES.goalKind.profit}</strong>の目標です。入れると、2 つの目標の両方に届く数字を求めます (入れなくてもかまいません)。
                {current.goal === 0 && current.goalOther > 0 && ' 先に「目標の額」を入れてください。入れるまで、逆算はしません。'}
              </p>
              <h4 style={{ fontSize: 13, margin: '14px 0 4px' }}>始めるときのお金</h4>
              <div style={ROW}>
                {(['own', 'loan', 'investUntaxed', 'investTaxed', 'depreciation'] as const).map((k) => (
                  <GuardedNumber key={k} spec={SPECS[k]} value={form[k]} width={150} onChange={(v) => change(k, v)} />
                ))}
                <label style={LABEL}>
                  {START_LABEL}
                  <input type="month" style={FIELD} aria-label={START_LABEL} value={form.start} onChange={(e) => change('start', e.target.value)} />
                </label>
              </div>
              <h4 style={{ fontSize: 13, margin: '14px 0 4px' }}>年ごとの額 (万円)</h4>
              {YEAR_ITEMS.map((item) => (
                <div key={item} style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 2 }}>{YEAR_LABELS[item]}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(90px, 100%), 1fr))', gap: 6, maxWidth: 480 }}>
                    {([1, 2, 3] as const).map((y) => (
                      <GuardedNumber key={y} spec={SPECS[`${item}${y}`]} value={form[`${item}${y}`]} style={{ width: '100%' }} onChange={(v) => change(`${item}${y}`, v)} />
                    ))}
                  </div>
                </div>
              ))}
              <h4 style={{ fontSize: 13, margin: '14px 0 4px' }}>割合と消費税</h4>
              <div style={ROW}>
                <GuardedNumber spec={SPECS.costPct} value={form.costPct} width={150} onChange={(v) => change('costPct', v)} />
                <Choice name="costRate" form={form} onChange={change} />
                <Choice name="growth" form={form} onChange={change} />
                <GuardedNumber spec={SPECS.corpTaxPct} value={form.corpTaxPct} width={150} onChange={(v) => change('corpTaxPct', v)} />
              </div>
              <div style={{ ...ROW, marginTop: 8 }}>
                <Choice name="tax1" form={form} onChange={change} />
                <Choice name="tax2" form={form} onChange={change} />
                <Choice name="tax3" form={form} onChange={change} />
                {[form.tax1, form.tax2, form.tax3].includes('simplified') && <Choice name="deemed" form={form} onChange={change} />}
              </div>
              <p style={{ ...NOTE, marginTop: 6 }}>
                新しく始める事業は、1・2 年目が免税になることがあります。インボイスの登録をした場合と、資本金 1,000 万円以上の会社は、1 年目から納めます。
              </p>
              <div style={{ ...ROW, alignItems: 'center', marginTop: 8 }}>
                <button
                  type="button"
                  className="primary"
                  data-fund-save
                  disabled={submit.busy || refused.length > 0 || blank}
                  onClick={() =>
                    fireReported(
                      submit.run(async () => {
                        setHistoryNote(null);
                        setSaved(await plan.save(current));
                      }),
                    )
                  }
                >
                  計画をこの端末に保存する
                </button>
                {saved && <span data-fund-saved role="status" style={{ fontSize: 12, color: 'var(--success)' }}>保存しました。</span>}
              </div>
              <RefusedFieldsNote labels={labels} kind="save" />
              {ready && saves[0] !== undefined && <FundPlanUnsaved saved={saves[0].plan} current={current} rates={rates} labels={FIELD_LABELS} />}
              <ChangedLatestNote
                changed={plan.changed}
                what="資金計画の入力"
                then="もう一度「計画をこの端末に保存する」を押すと、この欄の内容で上書きします。"
                onLoadSaved={() => {
                  plan.loadSaved();
                  setSaved(false);
                }}
              />
            </>
          )}
        </Section>

        {!ready ? (
          <Section title="現金はどうなるか">
            <p data-fund-waiting style={NOTE}>上の欄に数字を入れると、月ごとの現金と、足りなくなる月がここに出ます。</p>
          </Section>
        ) : (
          <>
            {answer !== null && (
              <Section title="目標から逆算する">
                <FundGoalPanel answer={answer} base={current} onApply={(route) => applyPlan(route.plan)} onMix={chooseMix} onSpread={chooseSpread} spreadNote={spreadNote} mixNote={mixNote} />
              </Section>
            )}
            <Section title="現金はどうなるか">
              <p style={NOTE}>「もし」を選ぶと、下の数字が全部変わります (計画の数字は変わりません)。</p>
              <div style={ROW}>
                <label style={LABEL}>
                  売上は計画の
                  <select style={FIELD} aria-label="売上は計画の何パーセントか" value={scenario.salesPct} onChange={(e) => setScenario({ ...scenario, salesPct: Number(e.target.value) })}>
                    {range(120, 50, -10).map((v) => <option key={v} value={v}>{v}%</option>)}
                  </select>
                </label>
                <label style={LABEL}>
                  代金が入るのは
                  <select style={FIELD} aria-label="売上の代金が入る月" value={scenario.lagMonths} onChange={(e) => setScenario({ ...scenario, lagMonths: Number(e.target.value) })}>
                    {range(0, MAX_LAG_MONTHS, 1).map((v) => <option key={v} value={v}>{v === 0 ? '売れた月' : `${v} か月後`}</option>)}
                  </select>
                </label>
                <label style={LABEL}>
                  開業の遅れ
                  <select style={FIELD} aria-label="開業の遅れ" value={scenario.delayMonths} onChange={(e) => setScenario({ ...scenario, delayMonths: Number(e.target.value) })}>
                    {range(0, MAX_DELAY_MONTHS, 1).map((v) => <option key={v} value={v}>{v === 0 ? '遅れない' : `${v} か月`}</option>)}
                  </select>
                </label>
              </div>
              <dl data-fund-summary style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 20px', margin: '12px 0 0' }}>
                {result.years.map((y, k) => (
                  <div key={k}>
                    <dt style={{ fontSize: 11, color: 'var(--text-mute)' }}>{k + 1}年目の終わりの現金</dt>
                    <dd data-fund-year-end={k + 1} style={{ margin: 0, fontSize: 18 }}><Man v={y.cash} strong />万円</dd>
                  </div>
                ))}
                <div>
                  <dt style={{ fontSize: 11, color: 'var(--text-mute)' }}>いちばん少ないとき ({planMonthLabel(current.start, result.lowest.t)})</dt>
                  <dd data-fund-lowest style={{ margin: 0, fontSize: 18 }}><Man v={result.lowest.balance} strong />万円</dd>
                </div>
              </dl>
              <CashBars plan={current} result={result} />
              {result.shortMonths === 0 && result.opening >= 0 && <p data-fund-ok style={{ ...NOTE, marginTop: 8 }}>3 年の間、現金が足りなくなる月はありません。</p>}
              {advice.length > 0 && (
                <ul data-fund-advice style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.7 }}>
                  {advice.map((a) => (
                    <li key={a.key} data-fund-advice-row={a.key} style={{ color: a.bad ? 'var(--danger)' : undefined }}>{a.text}</li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="計画と実績の輪 (PDCA / OODA)">
              <FundCyclePanel plan={current} rates={rates} result={asPlanned} today={localIsoDate()} onApply={applyPlan} />
            </Section>

            <Section title="もし、こうなったら">
              <table data-fund-compare style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%', maxWidth: 640 }}>
                <thead>
                  <tr>
                    <th style={{ ...CELL, textAlign: 'left', fontSize: 11 }}>もし</th>
                    <th style={{ ...CELL, fontSize: 11 }}>いちばん少ないとき</th>
                    <th style={{ ...CELL, fontSize: 11 }}>3年目の終わり</th>
                  </tr>
                </thead>
                <tbody>
                  {compared.map((c) => (
                    <tr key={c.key} data-fund-compare-row={c.key}>
                      <td style={{ ...CELL, textAlign: 'left' }}>{c.label}</td>
                      <td style={CELL}>
                        <Man v={c.result.lowest.balance} strong />
                        <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>{planMonthLabel(current.start, c.result.lowest.t)}</div>
                      </td>
                      <td style={CELL}><Man v={c.result.years[2]!.cash} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>

            <Section title="月ごとの現金">
              <div role="group" aria-label="見る年" style={{ ...ROW, marginBottom: 8 }}>
                {[0, 1, 2].map((k) => (
                  <button key={k} type="button" className={k === year ? 'primary' : 'ghost'} aria-pressed={k === year} onClick={() => setYear(k)}>
                    {k + 1}年目
                  </button>
                ))}
              </div>
              <MonthTable plan={current} months={result.months.slice(year * 12, year * 12 + 12)} />
              <p style={{ ...NOTE, marginTop: 6 }}>単位は万円で、△ は出ていくお金です。「支払い」は仕入れ・人件費・経費、「返済・税金」は元金・利息・税金の合計です (税金が戻る月はプラス)。</p>
            </Section>

            <Section title="年ごとの利益と税金">
              <YearTable years={result.years} />
              <p style={{ ...NOTE, marginTop: 6 }}>利益は消費税を除いて数えています (免税の年は税込み)。</p>
              <button type="button" data-fund-sheet-open onClick={() => setSheet(true)}>
                紙に刷る (36 か月の内訳つき)
              </button>
            </Section>
          </>
        )}

        {ready && (
          <Section title="計画の財務指標 (15 種類)">
            <FundIndicators plan={current} result={result} />
          </Section>
        )}

        {plan.ready && (
          <Section title="前に保存した計画との差">
            <FundPlanHistoryPanel
              saved={saves}
              rates={rates}
              labels={FIELD_LABELS}
              restoredNote="欄に戻しました。「計画をこの端末に保存する」を押すまで、保存されている計画は変わりません。"
              onRestore={(earlier) => {
                plan.update(() => fundPlanForm(earlier));
                setSaved(false);
              }}
              removedNote={historyNote}
              busy={submit.busy}
              onRemove={(s) => fireReported(submit.run(() => removeSaved(s)))}
              onRemoveAll={() => fireReported(submit.run(removeAllSaved))}
              onRemoveUpTo={(at) => fireReported(submit.run(() => removeAllSaved(at)))}
            />
          </Section>
        )}

        <Section title="この計算の前提">
          <ul data-fund-notes style={{ margin: 0, paddingLeft: 18, fontSize: 12, lineHeight: 1.7, color: 'var(--text-mute)' }}>
            {FUND_PLAN_NOTES.map((t) => <li key={t}>{t}</li>)}
          </ul>
        </Section>
      </div>
    </div>
  );
}
