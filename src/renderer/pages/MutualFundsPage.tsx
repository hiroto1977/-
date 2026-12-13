import { useMemo, useState } from 'react';
import { takeNavigationIntent } from '../navigate';
import { MUTUAL_FUNDS_VIEWS, type MutualFundsViewKey } from '../data/screenViews';
import {
  MANUAL_OVERRIDES_COLLECTION,
  applyManualOverrides,
  type ManualOverrideEntry,
} from '../data/manualData';
import { GuardedNumber } from '../components/GuardedNumber';
import { refusalLabels, refusedFields, refusingSpecs, readNumberOr0, type NumSpec } from '../data/inputGuards';
import { SNAPSHOT } from '../data/snapshot';
import { Section, StatusBar } from '../components/StatusBar';
import { Stat, positiveIfKnown } from '../components/Stat';
import { ServiceActionPanel } from '../components/ServiceActionPanel';
import { tableStyle, thStyle, thNum, tdStyle, tdNum } from '../components/tableStyles';
import { useServiceData } from '../hooks/useServiceData';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { changedRecordNote, vanishedRecordNote } from '../data/readCollectionNow';
import { fireReported } from '../data/deviceStoreFailure';
import {
  HOLDINGS_COLLECTION,
  normalizeHolding,
  parseHoldingEntry,
  holdingToForm,
  computeFundPortfolio,
  fundCostPrincipalNote,
  fundDemoMixNote,
  type HoldingEntry,
} from '../data/investments';
import { DASH, jpy, jpyOrDash } from '../../shared/formatters';
import { RefusedFieldsNote } from '../components/RefusedFieldsNote';
import {
  calcCompoundingFutureValue,
  calcTotalReturn,
  calcRealCost,
  ytdReturnRisk,
  calcDcaSimulation,
  MAX_COST_RATE_PCT,
  MAX_HOLDING_YEARS,
  isMeasurableCostRate,
  isMeasurableHoldingYears,
  isImpossibleReturnPct,
  isAboveEntryCeilingPct,
  aboveEntryCeilingNote,
  RETURN_ENTRY_CEILING_PCT,
  RETURN_FLOOR_PCT,
} from '../../shared/mutualFundsMetrics';
import {
  requiredMonthlyContribution,
  yearsToDouble,
  emergencyFund,
  inflationAdjustedValue,
  realRateOfReturn,
  emergencyFundCoverage,
  goalProjection,
  MAX_PLAN_RATE_PCT,
  MAX_PLAN_YEARS,
  isPlannableRate,
  isPlannableYears,
} from '../../shared/savingsPlanning';
import { convertToJpy, fxGainLoss, ttRates, roundTripCost } from '../../shared/fxCurrency';
import { useParameters } from '../data/parameterOverrides';
import { advisorThresholds } from '../../shared/parameters';
import type { MutualFundsAdviceInput } from '../../shared/serviceAdvisor';
import { displayField } from '../../shared/apiResponse';
import { MAX_FUND_CODE_CHARS, MAX_FUND_NAME_CHARS } from '../data/investments';

const simInputStyle: React.CSSProperties = {
  background: 'var(--bg)',
  border: '1px solid var(--control-border)',
  borderRadius: 6,
  color: 'var(--text)',
  padding: '6px 8px',
  fontSize: 13,
  width: 110,
};

const EMPTY_HOLDING_FORM = { code: '', name: '', units: '', navPerUnit: '', valuation: '', acquisitionCost: '', ytdReturnPct: '' };

/**
 * 算定不能 (`null`) は「—」。**金額の綴りは `jpy` / `DASH` の 1 組だけ。**
 *
 * 2026-09-13 (パス 198) まで、これらのタイルは `number` を直接 `jpy` へ渡し、
 * 範囲外の年数から生まれた `Infinity` / `NaN` を **`¥∞` / `¥NaN`** として
 * 刷っていた。いまは計算側が `null` を返し、ここが「—」に落とす。
 * **理由は欄のすぐ下の `GuardedNumber` の ⛔ と、節の脚注が述べる。**
 */
// `jpyOrDash` は `shared/formatters.ts` に 1 つ置いてある (パス 208 で TaxPage と共有した)。

/**
 * **負値が ⛔ になる欄のうち、判定を作っていた 3 つ** (パス 209)。
 *
 * パス 207 で閉じたのは `max`（上限）の家系。`guardNumber` が `fatal` を返す
 * もう一つの道 **`negativeIsFatal`** は誰も読んでいなかった。実測（−9999）:
 *
 * | 欄 | 出ていた物 |
 * | --- | --- |
 * | ★ 目標額 (円) | `現行積立での到達見込み ¥4,183,440 (不足 ¥5,816,560)` → **`¥4,183,440 (達成)`** |
 * | ★ 取得時レート | `為替損益 ¥200,000 → **¥1,500,000**`（150 万円の利益） |
 * | 現在レート | `損益率 15.4% → **-7791.5%**` |
 *
 * **この画面のほかの ⛔ 欄は 0 に倒れる**（毎月の積立額・積立年数・達成年数・
 * 毎月の生活費・現在の積立額・手元資金・外貨額・為替手数料）。`nonNeg` の契約どおりで
 * 「負は無意味なので 0」なので defect ではない —— 実測で確かめた上で触っていない。
 * 上の 3 つは**負値がそのまま流れて判定を作る**ので、段ごとに断る。
 */
const MF_REFUSAL_SPECS = refusingSpecs('judgement', {
  goalTarget: { label: '目標額 (円)', kind: 'money', allowZero: false },
  goalYears: { label: '達成年数', kind: 'years', allowZero: false, max: MAX_PLAN_YEARS },
  currentMonthly: { label: '現在の積立額 (円)', kind: 'money', allowZero: true },
  monthlyExpense: { label: '毎月の生活費 (円)', kind: 'money', allowZero: false },
  cashOnHand: { label: '手元資金 (円)', kind: 'money', allowZero: true },
  dcaMonthly: { label: '毎月の積立額 (円)', kind: 'money', allowZero: false },
  simMonthly: { label: '毎月の積立額 (円)', kind: 'money', allowZero: false },
  simYears: { label: '積立年数', kind: 'years', allowZero: false, max: MAX_PLAN_YEARS },
  fxAmount: { label: '外貨額', kind: 'currencyUnits', allowZero: false, sane: 1e9 },
  fxAcqRate: { label: '取得時レート', kind: 'money', allowZero: false, sane: 10_000 },
  fxCurRate: { label: '現在レート', kind: 'money', allowZero: false, sane: 10_000 },
  fxFee: { label: '為替手数料 (片道・円)', kind: 'money', allowZero: true, sane: 1000 },
} as const satisfies Record<string, NumSpec>);

/**
 * **どの段がどの欄を読むか** (パス 209 で目標額とレートに作り、パス 211 で残り 8 欄へ)。
 *
 * 率の欄 (`想定年率` / `想定インフレ率` / `信託報酬` / `隠れコスト`) はここに載せない ——
 * パス 207 が値の側を `null` にして「—」を出す形で閉じており、脚注が欄を名指しする。
 * ここは **0 に倒れて「測定値のふり」をする欄**だけを持つ。
 *
 * **段は依存で切る。** 目標達成の 6 タイルと予備資金の 3 タイルは同じ節に並ぶが
 * 読む欄が違うので、`手元資金` が ⛔ でも「目標達成に必要な毎月積立額」は出し続ける
 * (⛔ 1 件で節全体を黙らせない・パス 206 の規準)。
 */
const MF_READS = {
  /** 目標達成: 必要積立額・72の法則・到達見込み・追加積立・実質価値・実質利回り。 */
  goal: ['goalTarget', 'goalYears', 'currentMonthly'],
  /** 予備資金: 緊急予備資金・充足率・まかなえる月数。 */
  emergency: ['monthlyExpense', 'cashOnHand'],
  /** ドルコスト平均法: 取得口数・平均取得単価・評価額・評価損益。 */
  dca: ['dcaMonthly'],
  /** 積立シミュレーション: 将来評価額・累計拠出額。 */
  sim: ['simMonthly', 'simYears'],
  /** 為替の損益: 円換算額・為替損益・損益率。 */
  fx: ['fxAmount', 'fxAcqRate', 'fxCurRate'],
  /** TTM/TTS/TTB と往復コスト: 手数料が 0 に倒れると「両替無料」になる。 */
  fxTt: ['fxAmount', 'fxCurRate', 'fxFee'],
} as const satisfies Record<string, readonly (keyof typeof MF_REFUSAL_SPECS)[]>;


/** 移動の指示の `view` から最初に出す面を決める (読めない物は保有銘柄)。 */
export function initialMutualFundsView(view: unknown): MutualFundsViewKey {
  const hit = MUTUAL_FUNDS_VIEWS.find((v) => v.key === view);
  return hit ? hit.key : 'holdings';
}

export function MutualFundsPage() {
  // 11 の区画を 4 つの面に分けて切り替える (2026-12-13 · スマホで約 5.0 枚あった)。どの面も描いたまま (`hidden`)。
  // コンシェルジュが面を名指して開ける。
  const [intent] = useState(() => takeNavigationIntent('mutual-funds'));
  const [mfView, setMfView] = useState(() => initialMutualFundsView(intent?.view));
  const panel = (key: MutualFundsViewKey) => ({ 'data-mutual-funds-panel': key, hidden: mfView !== key });
  const { data, source, status, errorMessage, errorKind, refresh, isConfigured } = useServiceData(
    'mutual-funds',
    SNAPSHOT.mutualFunds,
  );
  const { recentDividends } = data;

  // ユーザー追加の保有銘柄 (record store 永続化・端末内)。
  const { records: userHoldings, add: addHolding, editIfUnchanged: editHoldingIfUnchanged, remove: removeHolding } = useCollection<HoldingEntry>(HOLDINGS_COLLECTION);
  const [fundForm, setFundForm] = useState(EMPTY_HOLDING_FORM);
  const [fundError, setFundError] = useState<string>();
  /**
   * 編集中のユーザー銘柄 (null = 新規追加モード)。`base` は**欄を開いた時の保管層の中身**で、
   * 欄に入れた値と同じ描画から取る —— 保存はそれと今の中身が同じときだけ書く (パス 499)。
   * 欄より新しい中身を基準にすると、古い欄の値で新しい中身を上書きしても「同じ」と判定される。
   */
  const [editingFund, setEditingFund] = useState<{ readonly id: string; readonly base: HoldingEntry } | null>(null);
  const editingFundId = editingFund === null ? null : editingFund.id;
  const submit = useSubmitGuard();

  /** デモ (snapshot) 行 + ユーザー行の結合リスト (追加行は「追加」チップ)。 */
  const holdings = useMemo(
    () => [
      ...data.holdings.map((h) => ({
        ...normalizeHolding(h),
        rowId: h.code,
        user: false as const,
        valuationMode: undefined,
        userTag: undefined,
      })),
      // 欄の無い控え (古い版・手で直した JSON) も読める形に整えてから使う。
      // 補いは `normalizeHolding` の 1 か所だけ —— 画面側に `??` を散らすと、
      // 実際に起きたように 1 つ (valuationMode) だけ補われて残りが漏れる。
      ...userHoldings.map((r) => ({
        ...normalizeHolding(r.data),
        userTag: '追加',
        rowId: r.id,
        user: true as const,
        /** 保管層の中身そのもの —— 「編集」がこの行を欄に入れるとき、比較の基準にする (パス 499)。 */
        stored: r.data,
      })),
    ],
    [data.holdings, userHoldings],
  );

  // ポートフォリオ集計は結合リストから再計算 (追加ゼロなら snapshot と同値)。
  // 取得額が未入力の銘柄は原価・損益・損益率に入れず、数だけ注記に出す (パス 123)。
  const computedPortfolio = useMemo(
    () =>
      computeFundPortfolio(
        holdings.map((h) => ({ valuation: h.valuation, acquisitionCost: h.acquisitionCost, demo: !h.user })),
        data.portfolio.totalCostBasis,
      ),
    [holdings, data.portfolio.totalCostBasis],
  );
  // 手入力の上書きを重ねる。入力欄は App が全画面共通で描くので、ここは
  // 読んで適用するだけ。
  const manualOverrides = useCollection<ManualOverrideEntry>(MANUAL_OVERRIDES_COLLECTION);
  const manualRecords = manualOverrides.records;
  const portfolio = useMemo(
    () =>
      applyManualOverrides('mutual-funds', computedPortfolio, manualRecords.map((r) => r.data))
        .overview,
    [computedPortfolio, manualRecords],
  );
  /**
   * 合計に見本が混ざっていることの断り (自分の分の数字つき · パス 187)。
   * 文面は `data/investments.ts` が 1 か所で持つ (不動産側と同じ理由)。
   */
  const mixNote = useMemo(() => fundDemoMixNote(portfolio, jpy), [portfolio]);

  async function onSaveHolding() {
    try {
      const parsed = parseHoldingEntry(fundForm);
      setFundError(undefined);
      if (editingFund !== null) {
        const result = await editHoldingIfUnchanged(editingFund.id, editingFund.base, parsed);
        if (result.status === 'changed') {
          // 欄を開いた後に別の画面で書き換えられていた —— 書かずに言い、入力を残す。次の比較の
          // 基準を今の行へ移す: もう一度押せば、知ったうえで上書きできる (パス 499)。
          setEditingFund({ id: editingFund.id, base: result.current.data });
          setFundError(changedRecordNote('編集していた銘柄', '入力は残してあります。このまま上書きするなら、もう一度「保存 (自動反映)」を押してください。書き換えられた内容から始め直すなら、一覧の「編集」を押してください。'));
          return;
        }
        setEditingFund(null);
        if (result.status === 'vanished') {
          // 編集の相手が消えていた (別のタブで削除) —— 入力は残し、消された行を黙って作り直さない (パス 498)。
          setFundError(vanishedRecordNote('編集していた銘柄', '入力は残してあります。新しい銘柄として保存するなら「＋ 銘柄を追加」を押してください。'));
          return;
        }
      } else {
        await addHolding(parsed);
      }
      setFundForm(EMPTY_HOLDING_FORM);
    } catch (e) {
      setFundError(e instanceof Error ? e.message : '入力エラー');
    }
  }

  /** ユーザー行の「編集」— フォームへ読み込み (auto の評価額は空欄のまま)。 */
  function onStartEditHolding(rowId: string, h: HoldingEntry, stored: HoldingEntry) {
    setFundForm(holdingToForm(h));
    setEditingFund({ id: rowId, base: stored });
    setFundError(undefined);
  }

  function onCancelEditHolding() {
    setEditingFund(null);
    setFundForm(EMPTY_HOLDING_FORM);
    setFundError(undefined);
  }

  const [simMonthly, setSimMonthly] = useState('30000');
  const [simRate, setSimRate] = useState('5');
  const [simYears, setSimYears] = useState('20');
  const sim = useMemo(
    () => calcCompoundingFutureValue(readNumberOr0(simMonthly), readNumberOr0(simRate), readNumberOr0(simYears)),
    [simMonthly, simRate, simYears],
  );

  // 貯蓄計画: 目標達成積立額・72の法則・緊急予備資金。
  // 予備資金の月数は判断の要る参考値 (会社員 3〜6 / 自営 6〜12 か月) なので、
  // 台帳 `savings.emergencyFundMonths` から読んで引数で渡す (画面に写さない)。
  const { values: params } = useParameters();
  // 改善提案の元になる数字 —— 画面が刷っている物をそのまま渡す (パス 119)。
  // 評価損益率は取得額が分かる銘柄が在るときだけ (無ければ null = 「未算定」として渡す —— 0% とは言わない)。
  const advisorT = useMemo(() => advisorThresholds(params), [params]);
  const adviseInput = useMemo<MutualFundsAdviceInput>(
    () => ({
      holdings: holdings.map((h) => ({ name: h.name, valuation: h.valuation, ytdReturnPct: h.ytdReturnPct, demo: !h.user })),
      totalValuation: portfolio.totalValuation,
      unrealizedGainPct: portfolio.unrealizedGainPct,
      thresholds: advisorT,
    }),
    [holdings, portfolio, advisorT],
  );
  const efMonths = params['savings.emergencyFundMonths'];
  const [goalTarget, setGoalTarget] = useState('10000000');
  const [goalRate, setGoalRate] = useState('3');
  const [goalYears, setGoalYears] = useState('10');
  const [monthlyExpense, setMonthlyExpense] = useState('300000');
  const requiredMonthly = useMemo(
    () => requiredMonthlyContribution(readNumberOr0(goalTarget), readNumberOr0(goalRate), readNumberOr0(goalYears)),
    [goalTarget, goalRate, goalYears],
  );
  const doubleYears = useMemo(() => yearsToDouble(readNumberOr0(goalRate)), [goalRate]);
  const emergency = useMemo(
    () => emergencyFund(readNumberOr0(monthlyExpense), efMonths),
    [monthlyExpense, efMonths],
  );

  // 追加: 現行積立での目標達成見込み・インフレ調整後の実質価値・実質利回り・予備資金充足率。
  const [currentMonthly, setCurrentMonthly] = useState('30000');
  const [inflationRate, setInflationRate] = useState('2');
  const [cashOnHand, setCashOnHand] = useState('900000');
  const projection = useMemo(
    () => goalProjection(readNumberOr0(currentMonthly), readNumberOr0(goalTarget), readNumberOr0(goalRate), readNumberOr0(goalYears)),
    [currentMonthly, goalTarget, goalRate, goalYears],
  );
  const realTarget = useMemo(
    () => inflationAdjustedValue(readNumberOr0(goalTarget), readNumberOr0(inflationRate), readNumberOr0(goalYears)),
    [goalTarget, inflationRate, goalYears],
  );
  const realRate = useMemo(
    () => realRateOfReturn(readNumberOr0(goalRate), readNumberOr0(inflationRate)),
    [goalRate, inflationRate],
  );
  const efCoverage = useMemo(
    () => emergencyFundCoverage(readNumberOr0(cashOnHand), readNumberOr0(monthlyExpense), efMonths),
    [cashOnHand, monthlyExpense, efMonths],
  );

  // トータルリターン (分配金再投資ベース) と保有銘柄リターンのリスク (標準偏差)。
  const [holdYears, setHoldYears] = useState('5');
  const totalDividends = useMemo(
    () => recentDividends.reduce((acc, d) => acc + d.amount, 0),
    [recentDividends],
  );
  const totalReturn = useMemo(
    // 終値は取得額が分かる銘柄の評価額 —— 元本 (取得原価) と同じ集合で見る (パス 123)。
    () => calcTotalReturn(portfolio.totalCostBasis, portfolio.costMeasuredValuation, totalDividends, readNumberOr0(holdYears)),
    [portfolio.totalCostBasis, portfolio.costMeasuredValuation, totalDividends, holdYears],
  );
  // 年初来リターンは**入力された銘柄だけ**で取る —— 未入力 (null) は 0% ではない (パス 122)。
  const risk = useMemo(() => ytdReturnRisk(holdings.map((h) => h.ytdReturnPct)), [holdings]);

  // 実質コスト (信託報酬 + 隠れコスト) と複利での蝕み効果。
  const [costExpense, setCostExpense] = useState('1.0');
  const [costHidden, setCostHidden] = useState('0.2');
  const [costGross, setCostGross] = useState('5');
  const realCost = useMemo(
    () => calcRealCost(portfolio.totalValuation, readNumberOr0(costExpense), readNumberOr0(costHidden), readNumberOr0(costGross), readNumberOr0(holdYears)),
    [portfolio.totalValuation, costExpense, costHidden, costGross, holdYears],
  );
  /*
   * **同じコストを、見本を除いた元本でも出す** (パス 187)。
   *
   * 上の `realCost` は `totalValuation` を元本とするので、同梱の見本 4 銘柄
   * (¥8,240,140) が入っている人には、既定の入力で「5 年で ¥594,505 が
   * 蝕まれる」と出る —— 自分の 10 万だけなら ¥7,128 で、**83 倍**の額を
   * 自分の負担として読む。合計の側は消さず (見本の一覧と釣り合う)、
   * 自分の分を並べて言う。
   */
  const userRealCost = useMemo(
    () =>
      calcRealCost(portfolio.userOnly.totalValuation, readNumberOr0(costExpense), readNumberOr0(costHidden), readNumberOr0(costGross), readNumberOr0(holdYears)),
    [portfolio.userOnly.totalValuation, costExpense, costHidden, costGross, holdYears],
  );
  /** 元本に見本が入っていることの断り (文面は `data/investments.ts`)。 */
  const costPrincipalNote = useMemo(
    () => fundCostPrincipalNote(portfolio, jpy, readNumberOr0(holdYears), userRealCost.annualCostYen, userRealCost.cumulativeCostYen),
    [portfolio, holdYears, userRealCost],
  );
  /**
   * **⛔ (`level: 'fatal'`) の率の欄を名指しするための一覧** (パス 207)。
   *
   * 断りの文面は「どの欄か」を言わないと直せない —— 実質コストは 2 欄・
   * 貯蓄計画は 2 欄が同じ上限を持つので、「率が範囲外です」だけでは
   * どちらを直すのか分からない。ラベルは欄の宣言と同じ文字列を使う
   * (写さない・パス 101 の教訓)。
   */
  const refusedCostRates = useMemo(() => {
    const out: string[] = [];
    if (!isMeasurableCostRate(readNumberOr0(costExpense))) out.push('信託報酬 (%)');
    if (!isMeasurableCostRate(readNumberOr0(costHidden))) out.push('隠れコスト (%)');
    return out;
  }, [costExpense, costHidden]);
  const refusedGoalRates = useMemo(() => {
    const out: string[] = [];
    if (!isPlannableRate(readNumberOr0(goalRate))) out.push('想定年率 (%)');
    if (!isPlannableRate(readNumberOr0(inflationRate))) out.push('想定インフレ率 (%)');
    return out;
  }, [goalRate, inflationRate]);

  // ドルコスト平均法シミュレーション (価格系列はカンマ区切り入力)。
  const [dcaMonthly, setDcaMonthly] = useState('30000');
  const [dcaPrices, setDcaPrices] = useState('10000, 9500, 11000, 10500, 12000');
  const dca = useMemo(() => {
    const prices = dcaPrices.split(',').map((p) => Number(p.trim())).filter((p) => Number.isFinite(p));
    return calcDcaSimulation(readNumberOr0(dcaMonthly), prices);
  }, [dcaMonthly, dcaPrices]);

  // 外貨換算・為替損益。
  const [fxAmount, setFxAmount] = useState('10000');
  const [fxAcqRate, setFxAcqRate] = useState('130');
  const [fxCurRate, setFxCurRate] = useState('150');
  const fxJpy = useMemo(() => convertToJpy(readNumberOr0(fxAmount), readNumberOr0(fxCurRate)), [fxAmount, fxCurRate]);
  const fxPnl = useMemo(
    () => fxGainLoss({ amountForeign: readNumberOr0(fxAmount), acquisitionRate: readNumberOr0(fxAcqRate), currentRate: readNumberOr0(fxCurRate) }),
    [fxAmount, fxAcqRate, fxCurRate],
  );

  // TT スプレッド・往復両替コスト (現在レートを TTM=仲値とみなす)。
  const [fxFee, setFxFee] = useState('0.5');

  /** 負値が ⛔ になり、かつ判定を作っていた欄 (パス 209)。 */
  const mfRefusedBy = useMemo(() => {
    const refused = refusedFields(MF_REFUSAL_SPECS, {
      goalTarget, goalYears, currentMonthly, monthlyExpense, cashOnHand,
      dcaMonthly, simMonthly, simYears, fxAmount, fxAcqRate, fxCurRate, fxFee,
    });
    return {
      goal: refusalLabels(MF_REFUSAL_SPECS, refused, MF_READS.goal),
      emergency: refusalLabels(MF_REFUSAL_SPECS, refused, MF_READS.emergency),
      dca: refusalLabels(MF_REFUSAL_SPECS, refused, MF_READS.dca),
      sim: refusalLabels(MF_REFUSAL_SPECS, refused, MF_READS.sim),
      fx: refusalLabels(MF_REFUSAL_SPECS, refused, MF_READS.fx),
      fxTt: refusalLabels(MF_REFUSAL_SPECS, refused, MF_READS.fxTt),
    };
  }, [
    goalTarget, goalYears, currentMonthly, monthlyExpense, cashOnHand,
    dcaMonthly, simMonthly, simYears, fxAmount, fxAcqRate, fxCurRate, fxFee,
  ]);
  const fxTt = useMemo(
    () => ttRates(readNumberOr0(fxCurRate), readNumberOr0(fxFee)),
    [fxCurRate, fxFee],
  );
  const fxRoundTrip = useMemo(
    () => (fxTt ? roundTripCost(convertToJpy(readNumberOr0(fxAmount), fxTt.ttm), fxTt.tts, fxTt.ttb) : null),
    [fxTt, fxAmount],
  );

  return (
    <div>
      <StatusBar
        serviceId="mutual-funds"
        source={source}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        isConfigured={isConfigured}
        onRefresh={refresh}
        who={<>投資信託 · {holdings.length} 銘柄 / 評価額 {jpy(portfolio.totalValuation)}</>}
      />

      <div role="group" aria-label="投資信託の面" data-mutual-funds-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {MUTUAL_FUNDS_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={mfView === v.key}
            data-mutual-funds-view={v.key}
            className={mfView === v.key ? 'primary' : undefined}
            onClick={() => setMfView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div {...panel('holdings')}>
      <Section title="ポートフォリオ" count={4}>
        <div className="stat-grid" style={{ marginBottom: 16 }}>
          <Stat label="評価額" value={jpy(portfolio.totalValuation)} />
          <Stat label="取得原価" value={jpy(portfolio.totalCostBasis)} />
          <Stat label="評価損益" value={jpy(portfolio.unrealizedGain)} positive={portfolio.unrealizedGain >= 0} />
          <Stat
            label="評価損益率"
            value={portfolio.unrealizedGainPct === null ? '—' : `${portfolio.unrealizedGainPct.toFixed(1)}%`}
            positive={positiveIfKnown(portfolio.unrealizedGainPct)}
          />
        </div>
        {/* **合計の中身**を先に言う (見本が混ざっているか・自分の分はいくらか · パス 187)。 */}
        {mixNote !== null && (
          <div
            data-fund-demo-mix
            role="alert"
            style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: -8, marginBottom: 12, lineHeight: 1.7 }}
          >
            ⚠ {mixNote}
          </div>
        )}
        {/* 取得額が未入力の銘柄は原価・損益・損益率に入れない (パス 123 までは評価額と同額 = 損益 0 として数え、損益率を薄めていた)。 */}
        {portfolio.costUnmeasured.count > 0 && (
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: -8, marginBottom: 12, lineHeight: 1.6 }}>
            ※ 取得額未入力 {portfolio.costUnmeasured.count} 銘柄 (評価額 {jpy(portfolio.costUnmeasured.valuation)}) は取得原価・評価損益・評価損益率・トータルリターンに含めていません (評価額には含めています)。取得額を入力すると含まれます。
          </div>
        )}
      </Section>

      <Section title={editingFundId !== null ? `銘柄を編集中 — ${fundForm.name || '(無題)'}` : '銘柄を追加 (任意・この端末に保存)'}>
        <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, marginBottom: 10 }}>
          {editingFundId !== null
            ? '値を書き換えて「保存」するとポートフォリオへ即時に自動反映されます。'
            : '上のポートフォリオへ即時反映されます。一覧の「編集」でいつでも入力し直せます。'}
          評価額は<strong>空欄なら「口数 ÷ 1万 × 基準価額」で自動計算</strong>、
          <strong>直接入力すればその値 (手動)</strong> — どちらの方式でも使えます。
          データはこの端末のブラウザ内 (IndexedDB) にのみ保存され、どこにも送信されません。
        </div>
        <div className="field-grid" style={{ marginBottom: 8 }}>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            ファンド名
            <input type="text" value={fundForm.name} placeholder="例: ニッセイ外国株式"
              onChange={(e) => setFundForm((f) => ({ ...f, name: e.target.value }))} style={{ ...simInputStyle, width: 200 }} />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            銘柄コード (任意)
            <input type="text" value={fundForm.code} placeholder="9C31118A"
              onChange={(e) => setFundForm((f) => ({ ...f, code: e.target.value }))} style={simInputStyle} />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            口数
            <input type="text" inputMode="numeric" value={fundForm.units} placeholder="500000"
              onChange={(e) => setFundForm((f) => ({ ...f, units: e.target.value }))} style={simInputStyle} />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            基準価額 (1万口)
            <input type="text" inputMode="numeric" value={fundForm.navPerUnit} placeholder="32000"
              onChange={(e) => setFundForm((f) => ({ ...f, navPerUnit: e.target.value }))} style={simInputStyle} />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            評価額 (円)
            <input type="text" inputMode="numeric" value={fundForm.valuation} placeholder="空欄=自動計算"
              onChange={(e) => setFundForm((f) => ({ ...f, valuation: e.target.value }))} style={simInputStyle} />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            取得額 (任意・円)
            <input type="text" inputMode="numeric" value={fundForm.acquisitionCost} placeholder="空欄=未入力 (損益は算定しない)"
              onChange={(e) => setFundForm((f) => ({ ...f, acquisitionCost: e.target.value }))} style={simInputStyle} />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            YTD % (任意)
            <input type="text" inputMode="decimal" value={fundForm.ytdReturnPct} placeholder="空欄=未入力"
              onChange={(e) => setFundForm((f) => ({ ...f, ytdReturnPct: e.target.value }))} style={simInputStyle} />
          </label>
          <button type="button" onClick={() => void submit.run(onSaveHolding)} disabled={submit.busy}>
            {editingFundId !== null ? '保存 (自動反映)' : '＋ 銘柄を追加'}
          </button>
          {editingFundId !== null && (
            <button type="button" onClick={onCancelEditHolding} style={{ color: 'var(--text-mute)' }}>
              キャンセル
            </button>
          )}
        </div>
        {fundError && <div style={{ color: 'var(--danger)', fontSize: 12 }}>{fundError}</div>}
      </Section>

      <Section title="保有銘柄" count={holdings.length}>
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>銘柄コード</th>
              <th style={thStyle}>ファンド名</th>
              <th style={thNum}>口数</th>
              <th style={thNum}>基準価額</th>
              <th style={thNum}>評価額</th>
              <th style={thNum}>YTD</th>
              <th style={thStyle} />
            </tr>
          </thead>
          <tbody>
            {holdings.map((h) => (
              <tr key={h.rowId}>
                <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: 12 }}>{displayField(h.code, MAX_FUND_CODE_CHARS) || '—'}</td>
                <td style={tdStyle}>
                  {displayField(h.name, MAX_FUND_NAME_CHARS)}
                  {h.userTag && (
                    <span style={{ marginLeft: 6, padding: '1px 6px', background: 'rgba(59, 130, 246, 0.15)', color: 'var(--info)', borderRadius: 3, fontSize: 10 }}>
                      {h.userTag}
                    </span>
                  )}
                </td>
                <td style={tdNum}>{h.units > 0 ? h.units.toLocaleString() : '—'}</td>
                <td style={tdNum}>{h.navPerUnit > 0 ? jpy(h.navPerUnit) : '—'}</td>
                <td style={tdNum}>
                  {jpy(h.valuation)}
                  {h.user && (
                    <span
                      title={h.valuationMode === 'manual'
                        ? '手動入力の評価額 (編集で空欄にすると自動計算に戻ります)'
                        : '口数 ÷ 1万 × 基準価額 で自動計算 (口数・基準価額の編集に追従)'}
                      style={{ marginLeft: 4, fontSize: 9, color: 'var(--text-mute)', cursor: 'help' }}
                    >
                      {h.valuationMode === 'manual' ? '手動' : '自動'}
                    </span>
                  )}
                </td>
                {/* 未入力 (null) は「—」で色を付けない。「+0.0%」(緑) と刷ると測った 0% と見分けが付かない (パス 122)。
                    **在り得ない値 (元本超の損失) は ⛔ を付ける** (パス 226) —— 赤だけでは実在の大損と同じ顔で、
                    集約から外したことも分からない。 */}
                <td
                  style={{
                    ...tdNum,
                    color: h.ytdReturnPct === null
                      ? 'var(--text-mute)'
                      : isImpossibleReturnPct(h.ytdReturnPct) || isAboveEntryCeilingPct(h.ytdReturnPct)
                        ? 'var(--warning)'
                        : h.ytdReturnPct >= 0 ? 'var(--success)' : 'var(--danger)',
                  }}
                  data-above-entry-ceiling-row={h.ytdReturnPct !== null && isAboveEntryCeilingPct(h.ytdReturnPct) ? '' : undefined}
                  title={h.ytdReturnPct === null
                    ? '年初来リターンは未入力です (0% ではありません)'
                    : isImpossibleReturnPct(h.ytdReturnPct)
                      ? `年初来リターンとして在り得ない値です (${RETURN_FLOOR_PCT}% より下)。買いのみの投資信託で元本を超えて失うことはありません —— リスク (標準偏差) と銘柄間の比較からは除いています。編集して入力を確認してください。`
                      : isAboveEntryCeilingPct(h.ytdReturnPct)
                        ? `入力時の範囲 (上端 ${RETURN_ENTRY_CEILING_PCT}%) の外の値です。本物なら残してかまいませんが、1 年で 10 倍を超える値は打ち間違いのことが多いので、編集して確かめてください。リスク (標準偏差) には入れています。`
                        : undefined}
                >
                  {/* 上端の外は緑の「+」ではなく ⚠ (パス 493j) —— 緑は「良い値を測った」と読めるが、ここは確かめる値。 */}
                  {h.ytdReturnPct === null
                    ? '—'
                    : `${isImpossibleReturnPct(h.ytdReturnPct) ? '⛔ ' : isAboveEntryCeilingPct(h.ytdReturnPct) ? '⚠ +' : h.ytdReturnPct >= 0 ? '+' : ''}${h.ytdReturnPct.toFixed(1)}%`}
                </td>
                <td style={tdStyle}>
                  {h.user && (
                    <span style={{ display: 'inline-flex', gap: 6 }}>
                      <button type="button" onClick={() => onStartEditHolding(h.rowId, h, h.stored)} style={{ fontSize: 11 }}>
                        編集
                      </button>
                      <button type="button" onClick={() => fireReported(removeHolding(h.rowId))} style={{ fontSize: 11, color: 'var(--danger)' }}>
                        削除
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <ServiceActionPanel serviceId="mutual-funds" serviceLabel="投資信託" adviseInput={adviseInput} />

      <Section title="直近の分配金" count={recentDividends.length}>
        {recentDividends.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>分配金履歴はまだありません</div>
        ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>銘柄コード</th>
                <th style={thStyle}>支払日</th>
                <th style={thNum}>金額</th>
              </tr>
            </thead>
            <tbody>
              {recentDividends.map((d, i) => (
                <tr key={`${d.code}-${i}`}>
                  <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: 12 }}>{d.code}</td>
                  <td style={tdStyle}>{d.paidAt}</td>
                  <td style={tdNum}>{jpy(d.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      </div>

      <div {...panel('analysis')}>
      <Section title="トータルリターン・リスク (分配金再投資ベース・概算)">
        <div className="field-grid" style={{ marginBottom: 12 }}>
          <GuardedNumber spec={{ label: '保有年数', kind: 'years', allowZero: true, max: MAX_HOLDING_YEARS }} value={holdYears} onChange={setHoldYears} width={120} />
        </div>
        <div className="stat-grid">
          <Stat
            label="トータルリターン"
            value={totalReturn.totalReturnPct === null ? '—' : `${totalReturn.totalReturnPct}%`}
            positive={positiveIfKnown(totalReturn.totalReturnPct)}
          />
          <Stat
            label="年率換算 (CAGR)"
            value={totalReturn.cagrPct === null ? '—' : `${totalReturn.cagrPct}%`}
            positive={positiveIfKnown(totalReturn.cagrPct)}
          />
          <Stat label="累計分配金" value={jpy(totalDividends)} />
          <Stat label="リスク (銘柄YTDの標準偏差)" value={risk.stdDevPct === null ? '—' : `${risk.stdDevPct}%`} />
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
          {/* **⛔ の保有年数から年率換算を作らない** (パス 207)。パス 198 は同じ年数を
              読む実質コストの節だけを直しており、ここは `0%` (= 横ばい・赤) を刷っていた。 */}
          {!isMeasurableHoldingYears(readNumberOr0(holdYears)) && (
            <>
              <strong>年率換算 (CAGR) は算定していません</strong> —— 保有年数は {MAX_HOLDING_YEARS} 年以下で
              入力してください（トータルリターンは年数に依らないのでそのまま出しています）。
              <br />
            </>
          )}
          {/* **在り得ない値を除いた数を言う** (パス 226)。除くだけでは、標準偏差が
              4.04% のままである理由 (−250% の行を外した) が画面から分からない。 */}
          {risk.impossible > 0 && (
            <>
              <strong data-impossible-returns={risk.impossible}>
                年初来リターンが {RETURN_FLOOR_PCT}% より下の銘柄が {risk.impossible} 件あります
              </strong>
              —— 買いのみの投資信託で元本を超えて失うことはないので、リスク (標準偏差) と銘柄間の比較から
              除いています。一覧の ⛔ の行を確認してください。
              <br />
            </>
          )}
          {/* **入力時の上端を超える値は、除かずに言う** (パス 493j)。本物かもしれないので捨てないが、
              黙っていると標準偏差 39995.79% の理由が画面から分からない。 */}
          {risk.aboveEntryCeiling > 0 && (
            <>
              <strong data-above-entry-ceiling={risk.aboveEntryCeiling} style={{ color: 'var(--warning)' }}>
                {aboveEntryCeilingNote(risk.aboveEntryCeiling)}
              </strong>
              <br />
            </>
          )}
          ※ 分配金は再投資された前提で元本に対する総合収益として概算。リスクは年初来リターンが入力された {risk.measured} 銘柄の母標準偏差です{risk.unmeasured > 0 ? ` (未入力 ${risk.unmeasured} 銘柄は除外)` : ''}{risk.impossible > 0 ? ` (在り得ない値 ${risk.impossible} 銘柄は除外)` : ''}{risk.measured === 0 ? ' —— 入力された銘柄が無いので算定しません' : ''}。概算であり投資助言ではありません。
        </div>
      </Section>

      <Section title="実質コスト (信託報酬 + 隠れコスト・概算)">
        <div className="field-grid" style={{ marginBottom: 12 }}>
          <GuardedNumber spec={{ label: '信託報酬 (%)', kind: 'percent', allowZero: true, max: 20 }} value={costExpense} onChange={setCostExpense} width={120} />
          <GuardedNumber spec={{ label: '隠れコスト (%)', kind: 'percent', allowZero: true, max: 20 }} value={costHidden} onChange={setCostHidden} width={120} />
          <GuardedNumber spec={{ label: '想定年率 (%)', kind: 'percent', allowZero: true, max: 100 }} value={costGross} onChange={setCostGross} width={120} />
        </div>
        <div className="stat-grid">
          <Stat label="実質コスト率 (年率)" value={realCost.annualCostPct === null ? DASH : `${realCost.annualCostPct}%`} />
          <Stat label="年間コスト概算" value={jpyOrDash(realCost.annualCostYen)} />
          {/* 年数は**計算に使った数**から書く (パス 493l)。打った文字列をそのまま載せると、
              `abc` と打った欄が「0 年 として計算されています」と言う横で「abc年累計の蝕み効果 ¥0」と刷っていた。 */}
          <Stat label={`${readNumberOr0(holdYears)}年累計の蝕み効果`} value={jpyOrDash(realCost.cumulativeCostYen)} />
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
          {/* **「—」の理由をその場で言う。** 欄の ⛔ は「何年以下か」を言うが、
              タイルが空いている理由は別に述べる必要がある (パス 198)。 */}
          {/* コスト率が範囲外なら年率のコストそのものが測れない (パス 207)。
              ⛔ の欄を名指しする —— 2 欄あるので「どちらが」を言わないと直せない。 */}
          {refusedCostRates.length > 0 && (
            <>
              <strong>この節は算定していません</strong> —— {refusedCostRates.join('・')}は {MAX_COST_RATE_PCT}% 以下で
              入力してください（範囲外の率から実質コストとは答えません）。
              <br />
            </>
          )}
          {refusedCostRates.length === 0 && !isPlannableRate(readNumberOr0(costGross)) && (
            <>
              <strong>累計の蝕み効果は算定していません</strong> —— 想定年率は {MAX_PLAN_RATE_PCT}% 以下で入力してください
              （年率のコストは想定リターンに依らないのでそのまま出しています）。
              <br />
            </>
          )}
          {refusedCostRates.length === 0 && !isMeasurableHoldingYears(readNumberOr0(holdYears)) && (
            <>
              <strong>累計の蝕み効果は算定していません</strong> —— 保有年数は {MAX_HOLDING_YEARS} 年以下で入力してください
              （年率のコストは年数に依らないのでそのまま出しています）。
              <br />
            </>
          )}
          ※ 評価額 {jpy(portfolio.totalValuation)} を元本としコストがリターンを複利で蝕む効果を概算。隠れコストは売買委託手数料等の目安です。概算であり投資助言ではありません。
        </div>
        {/* 元本に見本が入っているなら、自分の分の額も言う (でないと 83 倍の負担を自分の物として読む · パス 187)。
            文面は `data/investments.ts` が 1 か所で持つ。 */}
        {costPrincipalNote !== null && (
          <div data-fund-cost-user-only role="alert" style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.6 }}>
            ⚠ {costPrincipalNote}
          </div>
        )}
      </Section>

      </div>

      <div {...panel('plan')}>
      <Section title="ドルコスト平均法シミュレーション (概算)">
        <div className="field-grid" style={{ marginBottom: 12 }}>
          <GuardedNumber spec={MF_REFUSAL_SPECS.dcaMonthly} value={dcaMonthly} onChange={setDcaMonthly} width={120} />
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 'min(240px, 100%)' }}>
            各期の基準価額 (カンマ区切り)
            <input type="text" value={dcaPrices} onChange={(e) => setDcaPrices(e.target.value)} style={{ ...simInputStyle, width: '100%' }} />
          </label>
        </div>
        {mfRefusedBy.dca.length > 0 ? (
          <RefusedFieldsNote labels={mfRefusedBy.dca} />
        ) : (
        <div className="stat-grid">
          <Stat label="取得口数" value={dca.totalUnits.toLocaleString()} />
          <Stat label="平均取得単価" value={dca.averageCost === null ? '—' : jpy(dca.averageCost)} />
          <Stat label="評価額" value={jpy(dca.finalValuation)} />
          <Stat label="評価損益" value={jpy(dca.gain)} positive={dca.gain >= 0} />
        </div>
        )}
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
          ※ 各期に一定額を投じ、価格が下がった期ほど多くの口数を取得する効果を概算。手数料・税は含みません。概算であり投資助言ではありません。
        </div>
      </Section>

      <Section title="積立シミュレーション (複利・概算)">
        <div className="field-grid" style={{ marginBottom: 12 }}>
          <GuardedNumber spec={MF_REFUSAL_SPECS.simMonthly} value={simMonthly} onChange={setSimMonthly} width={120} />
          <GuardedNumber spec={{ label: '想定年率 (%)', kind: 'percent', allowZero: true, max: 100 }} value={simRate} onChange={setSimRate} width={120} />
          <GuardedNumber spec={MF_REFUSAL_SPECS.simYears} value={simYears} onChange={setSimYears} width={120} />
        </div>
        {mfRefusedBy.sim.length > 0 ? (
          <RefusedFieldsNote labels={mfRefusedBy.sim} />
        ) : (
        <div className="stat-grid">
          <Stat label="将来評価額" value={jpyOrDash(sim.futureValue)} positive />
          <Stat label="累計拠出額" value={jpyOrDash(sim.totalContributed)} />
          {/* 拠出額 0 なら増加率は算定不能。**同じ画面の為替の損益率が既に「—」を
              刷っている** (下の「損益率」)。同じ画面で答え方を 2 通りにしない。 */}
          <Stat
            label={sim.gainPct === null ? '運用益 (—)' : `運用益 (${sim.gainPct.toFixed(1)}%)`}
            value={jpyOrDash(sim.totalGain)}
            positive={positiveIfKnown(sim.totalGain === null ? null : sim.totalGain >= 0 ? 1 : -1)}
          />
        </div>
        )}
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
          {!isPlannableYears(readNumberOr0(simYears)) && (
            <>
              <strong>この節は算定していません</strong> —— 積立年数は {MAX_PLAN_YEARS} 年以下で入力してください。
              <br />
            </>
          )}
          {isPlannableYears(readNumberOr0(simYears)) && !isPlannableRate(readNumberOr0(simRate)) && (
            <>
              <strong>この節は算定していません</strong> —— 想定年率は {MAX_PLAN_RATE_PCT}% 以下で入力してください
              （パス 207 まで、範囲外の年率から将来評価額 ¥1.06 × 10<sup>163</sup> を刷っていました）。
              <br />
            </>
          )}
          ※ 毎月末積立・年率一定を仮定した複利の概算です。実際の運用成績は変動し元本割れの可能性があります。投資助言ではありません。
        </div>
      </Section>

      <Section title="貯蓄計画 (目標達成・緊急予備資金・概算)">
        <div className="field-grid" style={{ marginBottom: 12 }}>
          <GuardedNumber spec={MF_REFUSAL_SPECS.goalTarget} value={goalTarget} onChange={setGoalTarget} width={120} />
          <GuardedNumber spec={{ label: '想定年率 (%)', kind: 'percent', allowZero: true, max: 100 }} value={goalRate} onChange={setGoalRate} width={120} />
          <GuardedNumber spec={MF_REFUSAL_SPECS.goalYears} value={goalYears} onChange={setGoalYears} width={120} />
          <GuardedNumber spec={MF_REFUSAL_SPECS.monthlyExpense} value={monthlyExpense} onChange={setMonthlyExpense} width={120} />
          <GuardedNumber spec={MF_REFUSAL_SPECS.currentMonthly} value={currentMonthly} onChange={setCurrentMonthly} width={120} />
          <GuardedNumber spec={{ label: '想定インフレ率 (%)', kind: 'percent', allowZero: true, max: 100 }} value={inflationRate} onChange={setInflationRate} width={120} />
          <GuardedNumber spec={MF_REFUSAL_SPECS.cashOnHand} value={cashOnHand} onChange={setCashOnHand} width={120} />
        </div>
        {mfRefusedBy.goal.length > 0 ? (
          <RefusedFieldsNote labels={mfRefusedBy.goal} />
        ) : (
          <>
        <div className="stat-grid">
          <Stat label="目標達成に必要な毎月積立額" value={jpyOrDash(requiredMonthly)} />
          <Stat label="72の法則 (資産倍増)" value={doubleYears === null ? '—' : `約 ${doubleYears} 年`} />
        </div>
        <div className="stat-grid" style={{ marginTop: 12 }}>
          <Stat
            label="現行積立での到達見込み"
            value={
              projection.projected === null || projection.onTrack === null
                ? DASH
                : `${jpy(projection.projected)}${projection.onTrack ? ' (達成)' : ` (不足 ${jpyOrDash(projection.shortfall)})`}`
            }
          />
          <Stat label="必要な追加積立 (毎月)" value={jpyOrDash(projection.additionalMonthly)} />
          <Stat label="目標額のインフレ調整後 実質価値" value={jpyOrDash(realTarget)} />
          <Stat label="実質利回り (インフレ調整後)" value={realRate === null ? '—' : `${realRate}%`} />
        </div>
          </>
        )}
        {/* **予備資金は目標額とは別の欄を読む** (生活費・手元資金) ので、断りも別にする
            —— `手元資金` が ⛔ でも「目標達成に必要な毎月積立額」は出し続ける (パス 211)。 */}
        {mfRefusedBy.emergency.length > 0 ? (
          <RefusedFieldsNote labels={mfRefusedBy.emergency} />
        ) : (
        <div className="stat-grid" style={{ marginTop: 12 }}>
          <Stat label={`緊急予備資金 (生活費${efMonths}か月)`} value={jpy(emergency)} />
          {/* **目標が定まらなければ「—」。** 隣の「まかなえる月数」は同じ条件で
              既に「—」を出しており、片方だけが 100% と断定していた (パス 90)。 */}
          <Stat
            label="予備資金 充足率"
            value={efCoverage.coveragePct === null ? '—' : `${efCoverage.coveragePct}%`}
          />
          <Stat
            label="現預金でまかなえる月数"
            value={efCoverage.monthsCovered === null ? '—' : `約 ${efCoverage.monthsCovered} か月`}
          />
        </div>
        )}
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
          {!isPlannableYears(readNumberOr0(goalYears)) && (
            <>
              <strong>到達見込み・必要積立額・実質価値は算定していません</strong> —— 達成年数は {MAX_PLAN_YEARS} 年以下で
              入力してください（範囲外の年数から「達成」とは答えません）。
              <br />
            </>
          )}
          {/* 率の側も同じ (パス 207)。**⛔ の年率から「必要な毎月積立額 ¥0」= 積み立てなくてよい、
              ⛔ のインフレ率から「実質利回り -100%」を作っていた。** 欄を名指しする。 */}
          {refusedGoalRates.length > 0 && (
            <>
              <strong>到達見込み・必要積立額・72の法則・実質価値・実質利回りは算定していません</strong> ——{' '}
              {refusedGoalRates.join('・')}は {MAX_PLAN_RATE_PCT}% 以下で入力してください
              （範囲外の率から「達成」や「積立 ¥0」とは答えません）。
              <br />
            </>
          )}
          {/* 予備資金の段を断っている間は言わない —— 断りの文が欄を名指しし、「—」のタイルは出ていない。 */}
          {mfRefusedBy.emergency.length === 0 && efCoverage.coveragePct === null && (
            <>
              毎月の生活費を入力すると予備資金の充足率を算定します（未入力のため「—」）。
              <br />
            </>
          )}
          ※ 毎月末積立・年率一定を仮定した概算です。実質価値は (1+インフレ率)^年数 で割り引いた購買力、実質利回りはフィッシャー式 (1+名目)/(1+インフレ)−1。緊急予備資金は生活費の{efMonths}か月分（会社員3〜6・自営6〜12か月が目安。設定の「数値パラメータ」で変えられます）。投資助言ではありません。
        </div>
      </Section>

      </div>

      <div {...panel('fx')}>
      <Section title="外貨換算・為替損益 (概算)">
        <div className="field-grid" style={{ marginBottom: 12 }}>
          <GuardedNumber spec={MF_REFUSAL_SPECS.fxAmount} value={fxAmount} onChange={setFxAmount} width={120} />
          <GuardedNumber spec={MF_REFUSAL_SPECS.fxAcqRate} value={fxAcqRate} onChange={setFxAcqRate} width={120} />
          <GuardedNumber spec={MF_REFUSAL_SPECS.fxCurRate} value={fxCurRate} onChange={setFxCurRate} width={120} />
        </div>
        {mfRefusedBy.fx.length > 0 ? (
          <RefusedFieldsNote labels={mfRefusedBy.fx} />
        ) : (
          <>
        <div className="stat-grid">
          <Stat label="現在の円換算額" value={jpy(fxJpy)} />
          <Stat label="為替損益" value={jpy(fxPnl.gain)} positive={fxPnl.gain >= 0} />
          <Stat label="損益率" value={fxPnl.gainPct === null ? '—' : `${fxPnl.gainPct}%`} positive={positiveIfKnown(fxPnl.gainPct)} />
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
          ※ 為替変動による円ベースの損益のみの概算で、手数料・スプレッド・税は含みません。投資助言ではありません。
        </div>

        <div className="field-grid" style={{ margin: '16px 0 12px' }}>
          <GuardedNumber spec={MF_REFUSAL_SPECS.fxFee} value={fxFee} onChange={setFxFee} width={120} />
        </div>
        {mfRefusedBy.fxTt.length > 0 ? (
          <RefusedFieldsNote labels={mfRefusedBy.fxTt} />
        ) : (
        <div className="stat-grid">
          <Stat label="TTM (仲値)" value={fxTt ? `${fxTt.ttm}` : '—'} />
          <Stat label="TTS (売・顧客が買う)" value={fxTt ? `${fxTt.tts}` : '—'} />
          <Stat label="TTB (買・顧客が売る)" value={fxTt ? `${fxTt.ttb}` : '—'} />
          <Stat label="往復両替コスト" value={fxRoundTrip ? jpy(fxRoundTrip.costJpy) : '—'} positive={false} />
          <Stat label="往復コスト率" value={fxRoundTrip && fxRoundTrip.costPct !== null ? `${fxRoundTrip.costPct}%` : '—'} positive={false} />
          <Stat label="売り戻し後の円" value={fxRoundTrip ? jpy(fxRoundTrip.endJpy) : '—'} />
        </div>
        )}
          </>
        )}
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
          ※ 現在レートを TTM(仲値) とみなし、TTS=TTM+手数料 / TTB=TTM−手数料 で算出。往復コストは円→外貨→円の即時往復で失うスプレッド損の概算です。投資助言ではありません。
        </div>
      </Section>
      </div>
    </div>
  );
}

