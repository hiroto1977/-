import { useEffect, useMemo, useRef, useState } from 'react';
import { takeNavigationIntent } from '../navigate';
import { TAX_VIEWS, type TaxViewKey } from '../data/screenViews';
import { SNAPSHOT } from '../data/snapshot';
import { Section, StatusBar } from '../components/StatusBar';
import { Stat } from '../components/Stat';
import { invoiceTransitionCurrentLabel, invoiceTransitionScheduleLabel } from '../../shared/invoiceTransition';
import { tableStyle, thStyle, tdStyle } from '../components/tableStyles';
import { useServiceData } from '../hooks/useServiceData';
import { RealtimeTicker, type RealtimeRow } from '../components/RealtimeTicker';
import { DASH, jpy, jpyOrDash } from '../../shared/formatters';
import { localIsoDate } from '../../shared/localDate';
import { GuardSummary, GuardedNumber, type GuardLocation } from '../components/GuardedNumber';
import {
  MAX_RATE,
  buildSchedule,
  type ScheduleInput,
  type TaxMethod,
  MIN_FISCAL_YEAR,
  MAX_FISCAL_YEAR,
  isRepresentableFiscalPeriod,
} from '../../shared/taxConsumptionSchedule';
import {
  VAT_REFERENCE,
  VAT_REFERENCE_AS_OF,
  calcExport,
  calcJapanImport,
  lookupVat,
  type CustomsBasis,
} from '../../shared/tradeTax';
import { dependentCountSpec, guardAllTagged, readNumber, refusalLabels, refusedFields, refusingSpecs, type NumSpec } from '../data/inputGuards';
import { RefusedFieldsNote } from '../components/RefusedFieldsNote';
import { useParameters } from '../data/parameterOverrides';
import {
  acquisitionParams,
  businessConsumptionParams,
  capitalGainsParams,
  deductionParams,
  displayValue,
  dividendParams,
  fixedAssetRates,
  fixedAssetThresholds,
  furusatoParams,
  importParams,
  pensionDeductionParams,
  registrationRates,
  stampDutyParams,
  mortgageCreditParams,
  netSalaryParams,
  nhiCaps,
  nhiRates,
  nhiReductionThresholds,
  residentTaxOverride,
  salaryTaxParams,
  scheduleParams,
  socialInsuranceRates,
  employerOnlyRates,
} from '../../shared/parameters';
import { WelfareSchemeCard } from '../components/WelfareSchemeCard';
import {
  RESIDENT_TAX_PER_CAPITA,
  calcConsumptionTax,
  calcIncomeTax,
  calcNetSalary,
  calcResidentTax,
  calcSalaryIncomeDeduction,
  calcSalaryWithDeductions,
  marginalIncomeTaxRate,
  schemesForEntity,
  suggestTaxTips,
  complianceChecklist,
  COMPLIANCE_TOPICS,
  type ComplianceTopic,
} from '../../shared/taxCalc';
import {
  calcAllDeductions,
  IDECO_ANNUAL_CAPS,
  IDECO_ANNUAL_CAP_MAX,
  type DependentKind,
  dependentsFromCounts,
  type DeductionInput,
  type IdecoOccupation,
} from '../../shared/taxDeductions';
import {
  calcAllTaxCredits,
  applyTaxCreditsWithSurtax,
  resolveMortgageParams,
  mortgagePeriodStatus,
  calcMortgageCredit,
  mortgageCreditParamsFor,
  mortgageUnusedNote,
  noMortgageCreditCause,
  noMortgageCreditNote,
  HOUSING_PERFORMANCE_LABELS,
  calcDividendLevyCredit,
  type HousingPerformance,
  type DividendKind,
} from '../../shared/taxCredits';
import { calcRetirementTax } from '../../shared/taxRetirement';
import { calcCasualIncome } from '../../shared/taxCasual';
import { calcCapitalGainsTax, resolveAcquisitionCost, type CapitalAssetKind } from '../../shared/taxCapitalGains';
import { calcPublicPensionIncome } from '../../shared/taxPublicPension';
import {
  assessmentBase,
  nationalHealthInsurance,
  type NhiComponentRate,
  type NhiHouseholdRelief,
  type NhiTransferPhase,
} from '../../shared/taxNationalHealthInsurance';
import {
  NATIONAL_PENSION_EARLY_DEBIT_DISCOUNT,
  NATIONAL_PENSION_MONTHLY,
  NATIONAL_PENSION_MONTHLY_R9,
  NATIONAL_PENSION_PREPAY_R8,
  nationalPensionPremium,
  type ExemptionLevel,
} from '../../shared/taxNationalPension';
import {
  DEEMED_PURCHASE_RATES,
  TWENTY_PERCENT_MEASURE_END,
  thirtyPercentMeasureStatus,
  thirtyPercentMeasureYearsLabel,
  twentyPercentMeasureStatus,
  type SimplifiedBusinessType,
  type ConsumptionTaxMethod,
} from '../../shared/taxConsumption';
import { formatDate } from '../../shared/bankFormat';
import {
  canUseSimplified,
  compareBusinessTaxMethodsWithStandard,
  isTaxExempt,
  calcStandardTaxDetailed,
  compareInputCreditMethods,
} from '../../shared/taxConsumptionBusiness';
import {
  creditablePurchases,
  defaultInvoiceRateKey,
  invoiceRateOf,
  invoiceRateOptions,
  rescaleShare,
  standardCardInput,
  standardCardIssues,
  type StandardCardFields,
} from '../data/standardTaxCard';
import { loadConsumptionInputs, saveConsumptionSection, type TaxPageInputs } from '../data/consumptionInputs';
import {
  calcSocialInsurance,
  calcSocialInsuranceWithBonus,
  HEALTH_MONTHLY_CAP,
  resolveHealthStandardMonthly,
  maxEmployeeSocialInsurance,
  PENSION_MONTHLY_CAP,
} from '../../shared/taxSocialInsurance';
import { annualSocialInsuranceSplit, WORKERS_ACCIDENT_INDUSTRIES } from '../../shared/payroll';
import { SICKNESS_WAITING_DAYS, healthFundTopUp, sicknessAllowance, sicknessPeriodDays } from '../../shared/sicknessAllowance';
import { MATERNITY_NO_WORK_DAYS, MATERNITY_POSTNATAL_DAYS, MATERNITY_PRENATAL_DAYS, MATERNITY_PRENATAL_DAYS_MULTIPLE, maternityAllowance, maternityPostnatalOffDays, maternityPrenatalPlan, type MaternityPrenatalPlan } from '../../shared/maternityAllowance';
import { burdenViews, type BurdenKey } from '../../shared/socialInsuranceBurden';
import { calcFurusatoBreakdown, furusatoOneStopEligibility } from '../../shared/taxFurusato';
import { compareDividendMethods, withholdingTotalRate, type DividendMethod } from '../../shared/taxDividend';
import {
  calcFixedAssetTaxTotal,
  fixedAssetTax,
  cityPlanningTax,
} from '../../shared/taxFixedAsset';
import {
  realEstateAcquisitionTax,
  type PropertyType,
} from '../../shared/taxRealEstateAcquisition';
import {
  realEstateRegistrationTax,
  type RegistrationType,
} from '../../shared/taxRegistrationLicense';
import { stampDutyAmount, type DocumentType } from '../../shared/taxStampDuty';
import { estimateRealEstatePurchaseTaxCost } from '../../shared/taxRealEstateTransactionCost';
import { wrapColumns } from '../components/wrapColumns';
import { useOpenOnAttention } from '../components/useOpenOnAttention';

/**
 * 丸める前に「算定不能」を保つ (パス 208)。
 *
 * `Math.round(null)` は **0** —— `null` を数として扱う JS の暗黙変換で、
 * 「算定していない」が「0 円」に化ける。仕向国側は端数処理を仮定していないので
 * 表示のためだけに丸めており、その丸めが判定を作ってはいけない。
 */
const roundOrNull = (n: number | null): number | null => (n === null ? null : Math.round(n));

/** 公式ツール (試算・申告・納付)。申告・納付はここで手動実行する。 */
const OFFICIAL_TOOLS: { label: string; url: string; note: string }[] = [
  { label: '国税庁 確定申告書等作成コーナー', url: 'https://www.keisan.nta.go.jp/', note: '申告書をブラウザで作成' },
  { label: 'e-Tax (国税電子申告・納税)', url: 'https://www.e-tax.nta.go.jp/', note: 'マイナンバーカードで電子申告・納付' },
  { label: '国税庁 年末調整の計算', url: 'https://www.nta.go.jp/taxes/tetsuzuki/shinsei/annai/gensen/annai/nencho_keisan/index.htm', note: '年末調整の公式手順' },
  { label: '弥生 確定申告お役立ち試算', url: 'https://www.yayoi-kk.co.jp/shinkoku/oyakudachi/simulation/', note: '会計ソフト連携の試算' },
];

/** 健康保険組合の上乗せの欄の読み (空なら上乗せなし = `null`・読めなければ `undefined`)。 */
function readTopUpPercent(raw: string): number | null | undefined {
  if (raw.trim() === '') return null;
  const v = readNumber(raw);
  return v !== null && v > 0 && v <= 100 ? v : undefined;
}

const TOP_UP_ERROR = '健康保険組合の上乗せは、合わせて標準報酬日額の何 % かを 0 より大きく 100 以下で入力してください。' as const;

const TOP_UP_NOTE =
  '上乗せの有無・率・期間は組合ごとに違います。給与の引き方や端数も違うことがあるので、正確な額は自分の組合に確かめてください。';

/** ⑬ の「平等割の軽減」の札。 */
const NHI_RELIEF_LABEL: Readonly<Record<NhiHouseholdRelief, string>> = { none: 'なし', half: '半額', quarter: '4分の1引き' };

const inputStyle: React.CSSProperties = {
  padding: '6px 10px',
  background: 'var(--bg-elev)',
  border: '1px solid var(--control-border)',
  borderRadius: 10,
  color: 'var(--text)',
  fontSize: 13,
  width: 160,
};

/**
 * **貿易の「金額」の欄** (パス 212 で JSX のリテラルから引き上げた)。
 *
 * パス 208 が閉じたのは**率**で、金額はまだ `nonNeg` の契約どおり 0 に倒れていた。
 * ⛔ は出ているのに**何を計算したかを言わない** —— 実測 (−9999 を入れた時):
 *
 * | 欄 | 出ていた物 |
 * | --- | --- |
 * | 商品代金 (輸入) | `課税価格 ¥535,000 → **¥35,000**`・そこから関税・消費税・地方消費税・税の合計・通関原価まで全部 |
 * | 国際運賃 (輸入) | `課税価格 → ¥505,000` |
 * | 保険料 (輸入) | `課税価格 → ¥530,000` |
 * | 商品代金 (輸出) | `仕向国の課税価格 ¥1,090,000 → **¥90,000**`・仕向国の関税・付加価値税・税の合計・買手の負担 |
 * | 国際運賃 / 保険料 (輸出) | 同じ連鎖 |
 *
 * **税額は減る側なので申告者に不利には働かないが、税関に出す数字が変わる。**
 * 課税価格は CIF (商品代金＋運賃＋保険料) の和なので、**1 つでも ⛔ なら
 * 課税価格そのものが測れない** —— パス 208 が「課税価格は率に依らないので
 * 出し続ける」と決めたのは**率**の話で、金額では逆になる。
 */
/**
 * 文字列入力を数にする。**読み取りはアプリで 1 つ** (`shared/readNumeric.ts`) で、
 * この画面の関門 (`guardAll` → `GuardSummary`) と**同じ関数**で判定する。
 *
 * **モジュール直下に置くのが胝** (2026-09-21 · パス 375)。以前は関数の中に
 * 宣言しており、それより上の useMemo (①課税所得 / ②額面年収 / 目標手取り) は
 * TDZ でこれを呼べず、`parseAmountInput` という**別の読み手**を使っていた ——
 * 同じ画面が 2 つの答えを持ち、関門の文面が実物と食い違う形だった。
 * 宣言を上へ出すと TDZ そのものが無くなる (この関数は何も閉じ込めていない)。
 */
const num = (s: string): number => {
  const v = readNumber(s);
  return v !== null && v > 0 ? v : 0;
};

/**
 * **課税期間の 2 欄** (消費税の申告期限・中間納付の日程)。⛔ の間は期限の判定を出さない
 * (`refusingSpecs('judgement')` · パス 493l) —— 期限を断るのは `isRepresentableFiscalPeriod` で、
 * 範囲はその定数 (`MIN_FISCAL_YEAR` / `MAX_FISCAL_YEAR`) をそのまま読む (写すと、範囲を
 * 変えた日に欄の文だけが古い範囲で「判定は出していません」と言う)。
 */
const CS_PERIOD_SPECS = refusingSpecs('judgement', {
  endMonth: { label: '決算月 (1-12)', kind: 'calendarMonth', min: 1, max: 12 },
  endYear: { label: '課税期間の終了年 (西暦)', kind: 'calendarYear', min: MIN_FISCAL_YEAR, max: MAX_FISCAL_YEAR },
} as const satisfies Record<string, NumSpec>);

const TRADE_SPECS = refusingSpecs('judgement', {
  imGoods: { label: '商品代金 (輸入・円)', kind: 'money', allowZero: false },
  imFreight: { label: '国際運賃 (輸入・円)', kind: 'money', allowZero: true },
  imInsurance: { label: '保険料 (輸入・円)', kind: 'money', allowZero: true },
  imExcise: { label: '個別消費税 (酒税・たばこ税等・円)', kind: 'money', allowZero: true },
  exGoods: { label: '商品代金 (輸出・円)', kind: 'money', allowZero: false },
  exFreight: { label: '国際運賃 (輸出・円)', kind: 'money', allowZero: true },
  exInsurance: { label: '保険料 (輸出・円)', kind: 'money', allowZero: true },
} as const satisfies Record<string, NumSpec>);

/**
 * **どの段がどの欄を読むか。**
 *
 * 輸入は課税価格から下が 1 本の鎖なので節ごと。個別消費税は消費税の課税標準に
 * 入るので同じ段に含める (既定 0 なので ⛔ にしても動かないが、**依存は依存**)。
 *
 * 輸出は「日本の輸出関税 ¥0 / 消費税（輸出免税）¥0」だけ別 —— これは入力に依らない
 * **事実の記述**なので、金額が ⛔ でも消さない (消すと「日本も輸出関税を課すかも
 * しれない」と読める)。
 */
const TRADE_READS = {
  importChain: ['imGoods', 'imFreight', 'imInsurance', 'imExcise'],
  exportDest: ['exGoods', 'exFreight', 'exInsurance'],
} as const satisfies Record<string, readonly (keyof typeof TRADE_SPECS)[]>;

/** ③ 全控除込みの精密試算で、畳まずに出す欄の関門のラベル (額面と社会保険料)。ほかの ③ の欄は畳みの中。 */
export const PRECISE_VISIBLE_LABELS: ReadonlySet<string> = new Set(['③ 額面年収 (円)', '③ 支払社会保険料 (実額・年・円)']);

export function TaxPage() {
  const { source, status, errorMessage, errorKind, refresh, isConfigured } = useServiceData('tax', SNAPSHOT.tax);

  // 19 の試算と案内を 5 つの面に分けて切り替える (スマホで約 23 枚あった)。どの面も描いたまま (`hidden`) ——
  // 切り替えても打ち込んだ値を失わない。コンシェルジュ・「今やること」が面を名指して開ける。
  const [intent] = useState(() => takeNavigationIntent('tax'));
  const [taxView, setTaxView] = useState<string>(() =>
    TAX_VIEWS.some((v) => v.key === intent?.view) ? intent!.view! : 'income',
  );
  const [incomeStr, setIncomeStr] = useState('5000000');
  const [grossStr, setGrossStr] = useState('6000000');
  const [netStr, setNetStr] = useState('10000');
  const [reduced, setReduced] = useState(false);
  const [entity, setEntity] = useState<'corporation' | 'sole-proprietor'>('sole-proprietor');
  const [topic, setTopic] = useState<ComplianceTopic>('micro-corp');

  const schemes = useMemo(() => schemesForEntity(entity), [entity]);
  // 期限つきの制度の「今日」。期限を過ぎた行は赤く言う (コードの日付が更新されていない印)。
  const today = localIsoDate();
  const checklist = useMemo(() => complianceChecklist(topic), [topic]);

  const TOPIC_LABEL: Record<ComplianceTopic, string> = {
    'micro-corp': 'マイクロ法人併用',
    'family-transaction': '親族間の不動産取引',
    incorporation: '法人化 (法人成り)',
  };

  const taxableIncome = useMemo(() => num(incomeStr), [incomeStr]);

  const netAmount = useMemo(() => num(netStr), [netStr]);

  const grossAnnual = useMemo(() => num(grossStr), [grossStr]);

  // 台帳の数値パラメータ (設定画面で上書きできる)。計算の関数へ引数で渡し、
  // 表示の % も同じ値から出す (文言だけ古い率のまま、を作らない)。
  const { values: params } = useParameters();
  const scheduleP = useMemo(() => scheduleParams(params), [params]);
  const dividendP = useMemo(() => dividendParams(params), [params]);
  const surtaxRate = params['incomeTax.reconstructionSurtaxRate'];
  const surtaxPct = displayValue('incomeTax.reconstructionSurtaxRate', surtaxRate);
  const residentPct = displayValue('residentTax.incomeRate', params['residentTax.incomeRate']);
  const residentPerCapita = params['residentTax.perCapita'];
  const siEstimatePct = displayValue('incomeTax.socialInsuranceEstimateRate', params['incomeTax.socialInsuranceEstimateRate']);
  const residentOverride = useMemo(() => residentTaxOverride(params), [params]);
  const netParams = useMemo(() => netSalaryParams(params), [params]);
  const salaryParams = useMemo(() => salaryTaxParams(params), [params]);
  const siRates = useMemo(() => socialInsuranceRates(params), [params]);
  // 会社だけが払う率 (雇用保険の会社負担・拠出金・一般拠出金 · 2026-12-20)。⑮ ⑰ の会社負担に効く。
  const siEmployerRates = useMemo(() => employerOnlyRates(params), [params]);
  const dedParams = useMemo(() => deductionParams(params), [params]);
  // 名前に注意: 下の memo 内の `mortgageParams` は居住年 × 性能区分で決まる率と残高上限 (台帳ではない)。
  const mortgageCreditP = useMemo(() => mortgageCreditParams(params), [params]);
  const levyRate = params['credit.residentLevyWithholdingRate'];
  const faRates = useMemo(() => fixedAssetRates(params), [params]);
  const faThresholds = useMemo(() => fixedAssetThresholds(params), [params]);
  const acqParams = useMemo(() => acquisitionParams(params), [params]);
  const regRates = useMemo(() => registrationRates(params), [params]);
  const stampParams = useMemo(() => stampDutyParams(params), [params]);
  const cgParams = useMemo(() => capitalGainsParams(params), [params]);
  const cgEstimateRate = params['capitalGains.estimatedAcquisitionCostRate'];
  const cgEstimatePct = displayValue('capitalGains.estimatedAcquisitionCostRate', cgEstimateRate);
  const bizParams = useMemo(() => businessConsumptionParams(params), [params]);
  const pensionP = useMemo(() => pensionDeductionParams(params), [params]);
  const casualCap = params['casual.specialDeduction'];
  const furusatoP = useMemo(() => furusatoParams(params), [params]);
  const furusatoMax = params['furusato.oneStopMaxMunicipalities'];
  const importP = useMemo(() => importParams(params), [params]);
  const incomeTax = useMemo(() => calcIncomeTax(taxableIncome, surtaxRate), [taxableIncome, surtaxRate]);
  const residentTax = useMemo(() => calcResidentTax(taxableIncome, residentOverride), [taxableIncome, residentOverride]);
  const netSalary = useMemo(() => calcNetSalary(grossAnnual, undefined, netParams), [grossAnnual, netParams]);
  const [careInsurance, setCareInsurance] = useState(false);
  const [bonusPerStr, setBonusPerStr] = useState('0');
  const [bonusCountStr, setBonusCountStr] = useState('2');
  /**
   * 賞与の回数は**1 つの整数で**、計算と注記の両方がこれを読む (パス 493p)。
   *
   * 直す前は年収から引く賞与総額を小数のまま (2.5 回) 掛け、社会保険料の側
   * (`calcSocialInsuranceWithBonus`) だけが 2 回に切り捨てていた —— 同じ入力が同じ計算の中で
   * 2 つの回数を持っていた。注記 (「賞与を入力した場合は…」) も小数の回数で出すかを決めていたので、
   * 0.5 回では**賞与を分けずに計算しながら**「分けて計算します」と述べていた。
   */
  const bonusPer = num(bonusPerStr);
  const bonusCount = Math.trunc(num(bonusCountStr));
  const bonusApplied = bonusPer > 0 && bonusCount > 0;
  const socialInsurancePrecise = useMemo(() => {
    if (bonusApplied) {
      // 賞与あり: 年収から賞与総額を引いた残りを月額報酬とみなす。
      const annualBonus = bonusPer * bonusCount;
      const monthly = Math.max(0, (grossAnnual - annualBonus) / 12);
      return calcSocialInsuranceWithBonus(monthly, bonusPer, bonusCount, careInsurance, siRates);
    }
    return calcSocialInsurance(grossAnnual, careInsurance, siRates);
  }, [grossAnnual, careInsurance, bonusApplied, bonusPer, bonusCount, siRates]);
  // 消費税率も台帳の値。表示の % も同じ値から出す。
  const standardRate = params['tax.consumptionStandardRate'];
  const reducedRate = params['tax.consumptionReducedRate'];
  const consumptionRatePct = reduced
    ? displayValue('tax.consumptionReducedRate', reducedRate)
    : displayValue('tax.consumptionStandardRate', standardRate);
  const consumptionTax = useMemo(
    () => calcConsumptionTax(netAmount, reduced ? reducedRate : standardRate),
    [netAmount, reduced, reducedRate, standardRate],
  );
  const tips = useMemo(() => suggestTaxTips(taxableIncome), [taxableIncome]);

  /*
   * 秒単位の帯に出す行。**年額を渡すだけ** —— 按分も刻みも
   * `RealtimeTicker` / `shared/realtimeProjection.ts` が持つ。
   * ここで按分を書くと、経営サマリー側と 2 つになってずれる。
   *
   * 消費税は「預かった額」であって費用ではないので、色を分けて並べる。
   */
  const realtimeRows: RealtimeRow[] = useMemo(
    () => [
      { label: '所得税 (課税所得ベース)', annual: incomeTax, color: '#f7768e' },
      { label: '住民税 (課税所得ベース)', annual: residentTax, color: '#e0af68' },
      { label: '手取り (額面年収ベース)', annual: netSalary.takeHome, color: '#9ece6a' },
      {
        label: '消費税 (預かり)',
        annual: consumptionTax * 12,
        color: '#7aa2f7',
        hint: '入力した税抜額が毎月発生する前提',
      },
    ],
    [incomeTax, residentTax, netSalary.takeHome, consumptionTax],
  );

  // --- ③ 全控除込みの精密試算 ---
  const [dGrossStr, setDGrossStr] = useState('6000000');
  const [dSocialStr, setDSocialStr] = useState('900000');
  const [dIdecoStr, setDIdecoStr] = useState('0');
  const [idecoOccupation, setIdecoOccupation] = useState<IdecoOccupation | ''>('');
  const [dSmallBizStr, setDSmallBizStr] = useState('0');
  const [dLifeStr, setDLifeStr] = useState('0');
  const [dLifeOldStr, setDLifeOldStr] = useState('0');
  const [dQuakeStr, setDQuakeStr] = useState('0');
  const [dMedicalStr, setDMedicalStr] = useState('0');
  const [dSelfMedStr, setDSelfMedStr] = useState('0');
  const [dDonationStr, setDDonationStr] = useState('0');
  const [hasSpouse, setHasSpouse] = useState(false);
  const [spouseIncomeStr, setSpouseIncomeStr] = useState('0');
  const [generalDeps, setGeneralDeps] = useState('0');
  const [specificDeps, setSpecificDeps] = useState('0');
  const [singleParent, setSingleParent] = useState(false);
  const [mortgageBalanceStr, setMortgageBalanceStr] = useState('0');
  const [mortgageYear, setMortgageYear] = useState(2024);
  const [mortgagePerf, setMortgagePerf] = useState<HousingPerformance>('standard');
  const [dividendStr, setDividendStr] = useState('0');
  const [dividendKind, setDividendKind] = useState<DividendKind>('stock');

  const precise = useMemo(() => {
    const dGross = num(dGrossStr);
    const employmentIncome = Math.max(0, dGross - calcSalaryIncomeDeduction(dGross));
    // 人数分の並びは共有の 1 つで作る (天井 20・福利厚生カードと同じ答え —— パス 493k)。
    const dependents: DependentKind[] = dependentsFromCounts({ general: num(generalDeps), specific: num(specificDeps) });
    const donation = num(dDonationStr);
    const input: DeductionInput = {
      totalIncome: employmentIncome,
      socialInsurancePaid: num(dSocialStr),
      idecoContribution: num(dIdecoStr),
      idecoOccupation: idecoOccupation || undefined,
      smallBizMutualAid: num(dSmallBizStr),
      spouseIncome: hasSpouse ? num(spouseIncomeStr) : undefined,
      dependents,
      lifeInsurance: {
        general: num(dLifeStr),
        medical: 0,
        pension: 0,
        generalOld: num(dLifeOldStr),
      },
      earthquakeInsurance: num(dQuakeStr),
      medical: { paid: num(dMedicalStr), reimbursed: 0 },
      selfMedicationPaid: num(dSelfMedStr),
      donation,
      singleParent,
    };
    const ded = calcAllDeductions(input, dedParams);
    // 住民税の非課税限度額判定に使う扶養人数 (配偶者 + 扶養親族)。
    const dependentCount = (hasSpouse ? 1 : 0) + dependents.length;
    // ① 所得控除込みの税額 (ふるさと納税の住民税控除・住民税の調整控除・非課税限度額も内部適用済み)。
    const result = calcSalaryWithDeductions(
      dGross, ded.total.incomeTax, ded.total.residentTax, donation, ded.humanDeductionDiff, dependentCount,
      undefined, salaryParams,
    );

    // ② 税額控除 (住宅ローン・配当) を、復興特別所得税の前の「基準所得税額」に
    //    対して適用する (正しい順序)。住宅ローン控除の所得税枠も基準税額ベース。
    const mortgageBalance = num(mortgageBalanceStr);
    const dividendIncome = num(dividendStr);
    const mortgageParams = resolveMortgageParams(mortgageYear, mortgagePerf);
    // 控除期間 (新築13年/中古10年) の判定。現在年は試算基準年とする。
    const mortgagePeriod = mortgagePeriodStatus(mortgageYear, new Date().getFullYear(), mortgagePerf);
    /*
     * **住民税側の上限は居住年と取得で決まる** (パス 493) —— 2020 / 2021 年の居住で
     * 特定取得なら 7%・最大 136,500 円。台帳の値 (標準) に年の表を重ねた引数を、
     * 計算・原因・文のすべてへ同じ 1 つとして渡す (別々に渡すと食い違う)。
     */
    const mortgageYearP = mortgageCreditParamsFor(mortgageYear, mortgagePerf, mortgageCreditP);
    /*
     * **入力は 1 度だけ組む** (2026-09-22 · パス 401) —— 同じ器を
     * `calcAllTaxCredits` と `noMortgageCreditCause` の両方へ渡す。
     * 2 度組むと「計算が使った入力」と「原因を選んだ入力」が割れる。
     */
    const mortgageInput = mortgageBalance > 0
      ? {
          yearEndBalance: mortgageBalance,
          rate: mortgageParams.rate,
          balanceCap: mortgageParams.balanceCap,
          incomeTaxBeforeCredit: result.baseIncomeTax,
          // 住民税からの控除上限は**所得税の**課税総所得金額等で決まる (パス 493 ——
          // 住民税の課税所得を渡していたので、上限が効く所得帯で控除を多く見せていた)。
          taxableIncomeForIncomeTax: result.taxableIncomeForIncomeTax,
          // 合計所得金額の近似 (給与所得)。2,000万超で住宅ローン控除は不適用。
          totalIncome: result.employmentIncome,
          outsidePeriod: !mortgagePeriod.withinPeriod,
        }
      : null;
    const mortgageResult = mortgageInput === null
      ? null
      : calcMortgageCredit(mortgageInput, mortgageYearP);
    /*
     * **¥0 の理由** —— 5 通りあり、意味も直す手も違う (経緯は `taxCredits.ts` の
     * `noMortgageCreditCause`)。判定は共有の 1 つで、画面は刷るだけ。
     */
    const mortgageCause = noMortgageCreditCause(mortgageInput, mortgageResult, mortgageYearP);
    const mortgageNote = mortgageCause === null
      ? null
      // `?? 0` は**この枝が読まない引数**の埋め (`mortgageResult` が null なのは
      // 残高未入力のときだけで、その原因の文は算定額を 1 字も使わない)。
      // 算定できない値を 0 に倒しているのではない (法則 `no-zero-fold`)。
      : noMortgageCreditNote(mortgageCause, mortgageResult?.creditable ?? 0, mortgageYearP);
    /** 一部しか引けなかった分 (0 円の理由は上の文が言うので、ここは 0 でないときだけ)。 */
    const mortgageUnused = mortgageResult === null ? null : mortgageUnusedNote(mortgageResult, mortgageYearP);
    const credits = calcAllTaxCredits({
      mortgage: mortgageInput ?? undefined,
      dividend: dividendIncome > 0
        ? { dividendIncome, taxableTotalIncome: result.taxableIncomeForIncomeTax, kind: dividendKind }
        : undefined,
    }, mortgageYearP);
    const afterCredits = applyTaxCreditsWithSurtax(
      result.baseIncomeTax,
      result.residentTax,
      credits,
      surtaxRate,
    );
    const finalTakeHome = dGross - afterCredits.incomeTax - afterCredits.residentTax;

    return { ded, result, credits, afterCredits, finalTakeHome, mortgageNote, mortgageUnused, mortgageParams };
  }, [dGrossStr, dSocialStr, dIdecoStr, idecoOccupation, dSmallBizStr, dLifeStr, dLifeOldStr, dQuakeStr, dMedicalStr, dSelfMedStr, dDonationStr, hasSpouse, spouseIncomeStr, generalDeps, specificDeps, singleParent, mortgageBalanceStr, mortgageYear, mortgagePerf, dividendStr, dividendKind, salaryParams, surtaxRate, dedParams, mortgageCreditP]);

  // --- ④ 退職所得の試算 ---
  const [severanceStr, setSeveranceStr] = useState('20000000');
  const [yearsStr, setYearsStr] = useState('30');
  const [shortTerm, setShortTerm] = useState(false);
  const [retDisability, setRetDisability] = useState(false);

  const retirement = useMemo(() => {
    return calcRetirementTax(num(severanceStr), num(yearsStr), {
      shortTerm,
      disability: retDisability,
    });
  }, [severanceStr, yearsStr, shortTerm, retDisability]);

  // --- ⑤ 一時所得の試算 (総合課税) ---
  const [casualGrossStr, setCasualGrossStr] = useState('3000000');
  const [casualExpStr, setCasualExpStr] = useState('2000000');

  const casual = useMemo(() => {
    return calcCasualIncome(num(casualGrossStr), num(casualExpStr), casualCap);
  }, [casualGrossStr, casualExpStr, casualCap]);

  // --- ⑥ 譲渡所得の試算 (申告分離課税) ---
  const [cgProceedsStr, setCgProceedsStr] = useState('50000000');
  const [cgCostStr, setCgCostStr] = useState('30000000');
  const [cgFeeStr, setCgFeeStr] = useState('2000000');
  const [cgKind, setCgKind] = useState<CapitalAssetKind>('real-estate-long');
  const [cgUseEstimate, setCgUseEstimate] = useState(false);

  const capitalGains = useMemo(() => {
    // 概算取得費5%特例: 取得費不明 or 概算の方が大きい場合は概算取得費を使う。
    const cost = resolveAcquisitionCost(num(cgProceedsStr), num(cgCostStr), cgUseEstimate, cgEstimateRate);
    return calcCapitalGainsTax(num(cgProceedsStr), cost, num(cgFeeStr), cgKind, cgParams);
  }, [cgProceedsStr, cgCostStr, cgFeeStr, cgKind, cgUseEstimate, cgEstimateRate, cgParams]);

  // --- ⑦ ふるさと納税ワンストップ特例の内訳 ---
  const [fsDonationStr, setFsDonationStr] = useState('52000');
  const [fsMunicipalitiesStr, setFsMunicipalitiesStr] = useState('3');
  const [fsFilesReturn, setFsFilesReturn] = useState(false);

  const furusato = useMemo(() => {
    // セクション③の精密試算から住民税所得割額・限界税率を引いて使う。
    const levy = precise.result.residentIncomeLevy;
    const marginal = marginalIncomeTaxRate(precise.result.taxableIncomeForIncomeTax);
    const eligibility = furusatoOneStopEligibility(num(fsMunicipalitiesStr), fsFilesReturn, furusatoMax);
    // ワンストップが使える かつ 申告しない場合のみ one-stop 計算。
    const useOneStop = eligibility.eligible;
    return {
      eligibility,
      filing: calcFurusatoBreakdown(num(fsDonationStr), levy, marginal, false, furusatoP),
      oneStop: calcFurusatoBreakdown(num(fsDonationStr), levy, marginal, true, furusatoP),
      useOneStop,
      levy,
      marginal,
    };
  }, [fsDonationStr, fsMunicipalitiesStr, fsFilesReturn, precise.result.residentIncomeLevy, precise.result.taxableIncomeForIncomeTax, furusatoMax, furusatoP]);

  // --- ⑧ 上場株式配当の課税方式 有利判定 ---
  const [divIncomeStr, setDivIncomeStr] = useState('1000000');
  const dividendComparison = useMemo(() => {
    // 配当以外の課税所得はセクション③の精密試算 (配当を含まない) を使う。
    return compareDividendMethods(num(divIncomeStr), precise.result.taxableIncomeForIncomeTax, 'stock', dividendP);
  }, [divIncomeStr, precise.result.taxableIncomeForIncomeTax, dividendP]);

  const dividendMethodLabel: Record<DividendMethod, string> = {
    withholding: '申告不要 (源泉徴収)',
    separate: '申告分離課税',
    aggregate: '総合課税',
  };
  // 配当を申告した場合に所得割から差し引ける配当割控除 (住民税5%)。
  const dividendLevyCredit = useMemo(() => calcDividendLevyCredit(num(divIncomeStr), levyRate), [divIncomeStr, levyRate]);

  // --- ⑨ 公的年金等の雑所得 ---
  const [pensionIncomeStr, setPensionIncomeStr] = useState('3000000');
  const [pensionOver65, setPensionOver65] = useState(true);
  const pension = useMemo(
    () => calcPublicPensionIncome(num(pensionIncomeStr), pensionOver65, pensionP),
    [pensionIncomeStr, pensionOver65, pensionP],
  );

  // --- ⑬ 国民健康保険料 (自営業・フリーランス・無職など) ---
  // 料率と限度額は台帳 (設定の数値パラメータ「国民健康保険」) から読む。既定は令和8年度 特別区の基準。
  const [nhiIncomeStr, setNhiIncomeStr] = useState('4000000');
  const [nhiMembersStr, setNhiMembersStr] = useState('1');
  const [nhiKidsStr, setNhiKidsStr] = useState('0');
  const [nhiPreschoolStr, setNhiPreschoolStr] = useState('0');
  // 2026-12-21: 軽減判定で 65 歳以上の人の年金所得から 1 人あたり最大 15 万円を引く (2 人まで入れられる)。
  const [nhiPension1Str, setNhiPension1Str] = useState('');
  const [nhiPension2Str, setNhiPension2Str] = useState('');
  const [nhiEarnersStr, setNhiEarnersStr] = useState('0');
  const [nhiAge40, setNhiAge40] = useState(false);
  // 2026-12-22: 国保から後期高齢者医療へ移った家族 (軽減判定の人数と、平等割の軽減 = 特定世帯に使う)。
  const [nhiFormerStr, setNhiFormerStr] = useState('0');
  const [nhiPhase, setNhiPhase] = useState<NhiTransferPhase>('first5');
  const nhi = useMemo(() => {
    const members = readNumber(nhiMembersStr);
    if (members === null || !Number.isInteger(members) || members < 1) {
      return { error: '加入者数は 1 以上の整数で入力してください。' } as const;
    }
    const kids = readNumber(nhiKidsStr) ?? 0;
    if (!Number.isInteger(kids) || kids < 0 || kids > members) {
      return { error: 'うち 18 歳未満の人数は、0 から加入者数までの整数で入力してください。' } as const;
    }
    const preschool = readNumber(nhiPreschoolStr) ?? 0;
    if (!Number.isInteger(preschool) || preschool < 0 || preschool > kids) {
      return { error: 'うち小学校に入る前の人数は、0 から 18 歳未満の人数までの整数で入力してください。' } as const;
    }
    const earners = readNumber(nhiEarnersStr) ?? 0;
    if (!Number.isInteger(earners) || earners < 0) {
      return { error: '給与・年金をもらう人の数は 0 以上の整数で入力してください。' } as const;
    }
    const former = readNumber(nhiFormerStr) ?? 0;
    if (!Number.isInteger(former) || former < 0) {
      return { error: '後期高齢者医療へ移った家族の人数は 0 以上の整数で入力してください。' } as const;
    }
    const basicDeduction = params['nhi.basicDeduction'];
    const totalIncome = num(nhiIncomeStr);
    const over65PensionIncomes = [nhiPension1Str, nhiPension2Str]
      .filter((v) => v.trim() !== '')
      .map((v) => num(v));
    if (over65PensionIncomes.reduce((a, b) => a + b, 0) > totalIncome) {
      return { error: '65 歳以上の人の年金所得の合計が、総所得金額等を超えています (年金所得は総所得金額等の一部です)。' } as const;
    }
    return {
      base: assessmentBase(totalIncome, basicDeduction),
      result: nationalHealthInsurance({
        totalIncome,
        members,
        childrenUnder18: kids,
        preschoolChildren: preschool,
        age40to64: nhiAge40,
        rates: nhiRates(params),
        caps: nhiCaps(params),
        basicDeduction,
        earners,
        formerMembers: former,
        transferPhase: nhiPhase,
        reductionThresholds: nhiReductionThresholds(params),
        over65PensionIncomes,
        pensionSpecialDeduction: params['nhi.pensionSpecialDeduction'],
      }),
    } as const;
  }, [nhiIncomeStr, nhiMembersStr, nhiKidsStr, nhiPreschoolStr, nhiEarnersStr, nhiAge40, nhiFormerStr, nhiPhase, nhiPension1Str, nhiPension2Str, params]);
  // 移った時期を聞くのは、平等割の軽減が決まる世帯 (国保に残るのが 1 人で、移った家族がいる) だけ。
  const nhiAsksPhase = readNumber(nhiMembersStr) === 1 && num(nhiFormerStr) > 0;
  const nhiHasHousehold = Object.values(nhiRates(params)).some((r: NhiComponentRate) => r.perHousehold !== undefined);

  // --- ⑭ 国民年金保険料 (第1号被保険者) ---
  // 月額と付加の月額は台帳 (設定の数値パラメータ「国民年金」) から読む。既定は令和8年度。
  const [npExemption, setNpExemption] = useState<ExemptionLevel>('none');
  const [npMonthsStr, setNpMonthsStr] = useState('12');
  const [npAdditional, setNpAdditional] = useState(false);
  const np = useMemo(() => {
    const months = readNumber(npMonthsStr);
    if (months === null || !Number.isInteger(months) || months < 1 || months > 12) {
      return { error: '納める月数は 1 から 12 の整数で入力してください。' } as const;
    }
    return {
      result: nationalPensionPremium({
        months,
        exemption: npExemption,
        withAdditional: npAdditional,
        monthly: params['nationalPension.monthly'],
        additionalMonthly: params['nationalPension.additionalMonthly'],
      }),
    } as const;
  }, [npMonthsStr, npExemption, npAdditional, params]);

  // --- ⑮ 社会保険料・厚生年金 (会社員・役員) ---
  // 本人負担の料率と賞与の上限は台帳 (設定の数値パラメータ「社会保険」) から読む (② と同じ siRates)。
  const [siMonthlyStr, setSiMonthlyStr] = useState('300000');
  const [siBonusStr, setSiBonusStr] = useState('0');
  const [siBonusCountStr, setSiBonusCountStr] = useState('0');
  const [siCare, setSiCare] = useState(false);
  const [siOfficer, setSiOfficer] = useState(false);
  // 労災保険率の業種 (2026-12-19)。表に無い業種は 'custom' で率 (1000 分の) を自分で入れる。
  const [siIndustry, setSiIndustry] = useState('other');
  const [siWaCustomStr, setSiWaCustomStr] = useState('3');
  const siSplit = useMemo(() => {
    const count = readNumber(siBonusCountStr) ?? 0;
    if (!Number.isInteger(count) || count < 0 || count > 12) {
      return { error: '賞与の回数は 0 から 12 の整数で入力してください。' } as const;
    }
    const picked = WORKERS_ACCIDENT_INDUSTRIES.find((i) => i.key === siIndustry);
    const perMille = picked ? picked.perMille : readNumber(siWaCustomStr);
    if (perMille === null || perMille < 0 || perMille > 100) {
      return { error: '労災保険率は 0 以上 100 以下 (1000 分の) で入力してください。' } as const;
    }
    return {
      result: annualSocialInsuranceSplit({
        monthly: num(siMonthlyStr),
        bonusPerPayment: num(siBonusStr),
        bonusPaymentsPerYear: count,
        withCare: siCare,
        officer: siOfficer,
        rates: siRates,
        employerRates: siEmployerRates,
        workersAccidentRate: perMille / 1000,
      }),
      perMille,
    } as const;
  }, [siMonthlyStr, siBonusStr, siBonusCountStr, siCare, siOfficer, siIndustry, siWaCustomStr, siRates, siEmployerRates]);

  // --- ⑰ 社会保険料を誰が払うか (会社負担 / 個人負担 / 個人事業者負担 · 2026-12-19) ---
  // 計算はしない: ⑬ ⑭ ⑮ の結果を受け取って並べるだけ (`socialInsuranceBurden.ts`)。
  const [burdenKey, setBurdenKey] = useState<BurdenKey>('company');
  const burdens = useMemo(
    () =>
      burdenViews(
        'error' in siSplit ? null : siSplit.result,
        'error' in nhi ? null : nhi.result,
        'error' in np ? null : np.result,
      ),
    [siSplit, nhi, np],
  );

  // --- ⑯ 傷病手当金 (健康保険・2026-12-19) ---
  const [sickMonthlyStr, setSickMonthlyStr] = useState('300000');
  const [sickDaysStr, setSickDaysStr] = useState('30');
  const [sickPayStr, setSickPayStr] = useState('0');
  const [sickShort, setSickShort] = useState(false);
  // 2026-12-21: 通算 1 年 6 か月の上限。支給開始日が無ければ上限の日数が決まらないので掛けない (画面がそう言う)。
  const [sickStart, setSickStart] = useState('');
  const [sickUsedStr, setSickUsedStr] = useState('0');
  // 2026-12-22: 健康保険組合の上乗せ (率は組合ごと。空なら計算しない)。
  const [sickTopUpStr, setSickTopUpStr] = useState('');
  const sick = useMemo(() => {
    const days = readNumber(sickDaysStr) ?? 0;
    if (!Number.isInteger(days) || days < 0 || days > 548) {
      return { error: '休んだ日数は 0 から 548 の整数で入力してください。' } as const;
    }
    const used = readNumber(sickUsedStr) ?? 0;
    if (!Number.isInteger(used) || used < 0) {
      return { error: 'すでに受けた日数は 0 以上の整数で入力してください。' } as const;
    }
    let limit: { readonly periodDays: number; readonly remaining: number } | null = null;
    if (sickStart.trim() !== '') {
      const periodDays = sicknessPeriodDays(sickStart.trim());
      if (periodDays === null) return { error: '支給開始日は YYYY-MM-DD の暦にある日付で入力してください。' } as const;
      if (used > periodDays) {
        return { error: `すでに受けた日数が 1 年 6 か月の上限 ${periodDays} 日を超えています。` } as const;
      }
      limit = { periodDays, remaining: periodDays - used };
    }
    const percent = readTopUpPercent(sickTopUpStr);
    if (percent === undefined) return { error: TOP_UP_ERROR } as const;
    const monthly = num(sickMonthlyStr);
    const dailyPay = num(sickPayStr);
    const result = sicknessAllowance({
      averageStandardMonthly: monthly > 0 ? resolveHealthStandardMonthly(monthly) : 0,
      shortTenure: sickShort,
      shortTenureCap: params['sickness.shortTenureCap'],
      absentDays: days,
      dailyPay,
      remainingDays: limit?.remaining,
    });
    const topUp = percent === null ? null : healthFundTopUp({ standardDaily: result.standardDaily, daily: result.daily, dailyPay, paidDays: result.paidDays, totalPercent: percent });
    return { limit, result, topUp } as const;
  }, [sickMonthlyStr, sickDaysStr, sickPayStr, sickShort, sickStart, sickUsedStr, sickTopUpStr, params]);

  // --- ⑯-2 出産手当金 (健康保険・2026-12-21) ---
  const [matMonthlyStr, setMatMonthlyStr] = useState('300000');
  const [matLateStr, setMatLateStr] = useState('0');
  const [matPayStr, setMatPayStr] = useState('0');
  const [matMultiple, setMatMultiple] = useState(false);
  const [matShort, setMatShort] = useState(false);
  // 2026-12-21: 日付から数える (任意)。予定日があれば、遅れた日数と産前に実際に休んだ日数を日付から出す。
  const [matDue, setMatDue] = useState('');
  const [matBirth, setMatBirth] = useState('');
  const [matLeave, setMatLeave] = useState('');
  // 2026-12-22: 産後に早く復帰した日と、途中で出勤した日数 (どちらも任意)。
  const [matReturn, setMatReturn] = useState('');
  const [matWorkedStr, setMatWorkedStr] = useState('0');
  const [matTopUpStr, setMatTopUpStr] = useState('');
  const mat = useMemo(() => {
    let late = readNumber(matLateStr) ?? 0;
    if (!Number.isInteger(late) || late < 0 || late > 60) {
      return { error: '予定日より遅れた日数は 0 から 60 の整数で入力してください。' } as const;
    }
    const due = matDue.trim();
    const birth = matBirth.trim();
    const leave = matLeave.trim();
    const back = matReturn.trim();
    let plan: MaternityPrenatalPlan | null = null;
    let postnatalOffDays = MATERNITY_POSTNATAL_DAYS;
    if (due === '' && (birth !== '' || leave !== '' || back !== '')) {
      return { error: '出産日・休み始めた日・復帰した日から数えるには、出産予定日も入れてください。' } as const;
    }
    if (due !== '') {
      plan = maternityPrenatalPlan({
        dueDate: due,
        ...(birth !== '' ? { birthDate: birth } : {}),
        ...(leave !== '' ? { leaveStart: leave } : {}),
        multiple: matMultiple,
      });
      if (plan === null) return { error: '日付は YYYY-MM-DD の暦にある日付で入力してください。' } as const;
      late = plan.lateDays;
      if (back !== '') {
        const off = maternityPostnatalOffDays(plan.windowEnd, back);
        if (off === null) return { error: '産後に復帰した日は、出産日 (まだなら予定日) より後の暦にある日付で入力してください。' } as const;
        postnatalOffDays = off;
      }
    }
    const offDays = (plan?.offDays ?? (matMultiple ? MATERNITY_PRENATAL_DAYS_MULTIPLE : MATERNITY_PRENATAL_DAYS) + late) + postnatalOffDays;
    const workedDays = readNumber(matWorkedStr) ?? 0;
    if (!Number.isInteger(workedDays) || workedDays < 0 || workedDays > offDays) {
      return { error: `途中で出勤した日数は 0 から ${offDays} (休んだ期間の日数) の整数で入力してください。` } as const;
    }
    const percent = readTopUpPercent(matTopUpStr);
    if (percent === undefined) return { error: TOP_UP_ERROR } as const;
    const monthly = num(matMonthlyStr);
    const dailyPay = num(matPayStr);
    const result = maternityAllowance({
      averageStandardMonthly: monthly > 0 ? resolveHealthStandardMonthly(monthly) : 0,
      shortTenure: matShort,
      shortTenureCap: params['sickness.shortTenureCap'],
      multiple: matMultiple,
      lateDays: late,
      dailyPay,
      ...(plan !== null ? { prenatalOffDays: plan.offDays } : {}),
      postnatalOffDays,
      workedDays,
    });
    const topUp = percent === null ? null : healthFundTopUp({ standardDaily: result.standardDaily, daily: result.daily, dailyPay, paidDays: result.paidDays, totalPercent: percent });
    return { plan, result, topUp } as const;
  }, [matMonthlyStr, matLateStr, matPayStr, matMultiple, matShort, matDue, matBirth, matLeave, matReturn, matWorkedStr, matTopUpStr, params]);

  // --- ⑩ 消費税の納付方式の比較 (本則/簡易/2割特例) ---
  // 2026-12-18: 欄はこの端末に残す (`consumptionInputs.ts`)。初めの値は見本の値で、保存値があればそれを使う。
  const ctDefaults = useMemo<Required<TaxPageInputs>>(
    () => ({
      sales: '8000000', reducedSales: '0', purchases: '3000000', reducedPurchases: '0', uninvoiced: '0',
      exemptSales: '2000000', exportSales: '0', taxableOnly: '2000000', exemptOnly: '600000', common: '400000',
      bizType: 'service', uninvoicedRate: defaultInvoiceRateKey(),
    }),
    [],
  );
  const [ctLoaded] = useState(() => loadConsumptionInputs());
  const ctInit: Required<TaxPageInputs> = { ...ctDefaults, ...ctLoaded.inputs.taxPage };
  const [ctSalesStr, setCtSalesStr] = useState(ctInit.sales);
  const [ctReducedSalesStr, setCtReducedSalesStr] = useState(ctInit.reducedSales);
  const [ctPurchaseStr, setCtPurchaseStr] = useState(ctInit.purchases);
  // 2026-12-18: 本則課税をくわしく —— 課税仕入のうち軽減 8% の分と、インボイスの無い分 (経営サマリーのカードと同じ欄)。
  const [ctReducedPurchaseStr, setCtReducedPurchaseStr] = useState(ctInit.reducedPurchases);
  const [ctUninvoicedStr, setCtUninvoicedStr] = useState(ctInit.uninvoiced);
  const [ctUninvoicedRateKey, setCtUninvoicedRateKey] = useState(ctInit.uninvoicedRate);
  const [ctBizType, setCtBizType] = useState<SimplifiedBusinessType>(ctInit.bizType as SimplifiedBusinessType);
  // ⑩-3 本則課税の仕入控除税額: 非課税売上・免税売上と、課税仕入れの用途区分。
  const [ctExemptSalesStr, setCtExemptSalesStr] = useState(ctInit.exemptSales);
  const [ctExportSalesStr, setCtExportSalesStr] = useState(ctInit.exportSales);
  const [icTaxableOnlyStr, setIcTaxableOnlyStr] = useState(ctInit.taxableOnly);
  const [icExemptOnlyStr, setIcExemptOnlyStr] = useState(ctInit.exemptOnly);
  const [icCommonStr, setIcCommonStr] = useState(ctInit.common);
  const ctCurrent: Required<TaxPageInputs> = {
    sales: ctSalesStr, reducedSales: ctReducedSalesStr, purchases: ctPurchaseStr, reducedPurchases: ctReducedPurchaseStr,
    uninvoiced: ctUninvoicedStr, exemptSales: ctExemptSalesStr, exportSales: ctExportSalesStr,
    taxableOnly: icTaxableOnlyStr, exemptOnly: icExemptOnlyStr, common: icCommonStr,
    bizType: ctBizType, uninvoicedRate: ctUninvoicedRateKey,
  };
  const ctCurrentJson = JSON.stringify(ctCurrent);
  /** 最後に書いた (または読んだ) 中身。同じなら書かない —— 開いただけで保存領域へ書かない。 */
  const ctLastJson = useRef(JSON.stringify(ctInit));
  const [ctSaveNote, setCtSaveNote] = useState<string | null>(ctLoaded.note);
  useEffect(() => {
    if (ctCurrentJson === ctLastJson.current) return;
    ctLastJson.current = ctCurrentJson;
    const r = saveConsumptionSection('taxPage', JSON.parse(ctCurrentJson) as Record<string, string>);
    setCtSaveNote(r.ok ? null : r.message);
  }, [ctCurrentJson]);
  /** 「入力を消す」: 保存した節を消し、欄を見本の値へ戻す。 */
  function clearCtInputs(): void {
    const r = saveConsumptionSection('taxPage', {});
    setCtSaveNote(r.ok ? null : r.message);
    ctLastJson.current = JSON.stringify(ctDefaults);
    setCtSalesStr(ctDefaults.sales);
    setCtReducedSalesStr(ctDefaults.reducedSales);
    setCtPurchaseStr(ctDefaults.purchases);
    setCtReducedPurchaseStr(ctDefaults.reducedPurchases);
    setCtUninvoicedStr(ctDefaults.uninvoiced);
    setCtUninvoicedRateKey(ctDefaults.uninvoicedRate);
    setCtBizType(ctDefaults.bizType as SimplifiedBusinessType);
    setCtExemptSalesStr(ctDefaults.exemptSales);
    setCtExportSalesStr(ctDefaults.exportSales);
    setIcTaxableOnlyStr(ctDefaults.taxableOnly);
    setIcExemptOnlyStr(ctDefaults.exemptOnly);
    setIcCommonStr(ctDefaults.common);
  }
  const ctExempt = useMemo(
    () => isTaxExempt(num(ctSalesStr) + num(ctReducedSalesStr), bizParams.exemptionThreshold),
    [ctSalesStr, ctReducedSalesStr, bizParams],
  );
  /**
   * ⑩ で**選べる**方式。3 方式のうち 2 つは条件つきなので、「最も納付が少ない方式」を
   * 決める前に外す —— 2026-09-06 の実測では、この節は 3 方式の最小値をそのまま
   * 「✅ 最も納付が少ない方式」と出しており、**すぐ上の説明文が「簡易課税は基準期間の
   * 課税売上5,000万円以下」と書いているのに、6,000 万円でも簡易課税を勧めていた**。
   *
   * - 簡易課税: 基準期間の課税売上高 (ここでは入力した課税売上高で代理)
   * - 2 割特例: 免税の水準を超える売上なら元から免税ではないので対象外。加えて
   *   **期限つきの経過措置**なので、`twentyPercentMeasureStatus()` が言い切れる
   *   `ended` のときも外す (課税期間を入力に持たないため、言い切れない帯は残す)
   */
  const ctSimplifiedOk = useMemo(
    () => canUseSimplified(num(ctSalesStr) + num(ctReducedSalesStr), bizParams.simplifiedEligibilityThreshold),
    [ctSalesStr, ctReducedSalesStr, bizParams],
  );
  // 事業形態 (このページの節税制度カタログと同じ切替) で、2割特例の期限の帯と 3割特例の対象が決まる。
  const ctMeasure = twentyPercentMeasureStatus(new Date(), TWENTY_PERCENT_MEASURE_END, entity);
  const ctTwentyPercentOk = ctExempt && ctMeasure !== 'ended';
  const ctThirty = thirtyPercentMeasureStatus(new Date(), entity);
  const ctThirtyPercentOk = ctExempt && ctThirty === 'active';
  const thirtyYears = thirtyPercentMeasureYearsLabel();
  /** 外した方式とその理由。**判定と同じ値から作る**ので、片方だけ直ることがない。 */
  const ctUnavailable: string[] = [];
  if (!ctSimplifiedOk) ctUnavailable.push(`簡易課税（基準期間の課税売上${jpy(bizParams.simplifiedEligibilityThreshold)}超）`);
  if (!ctExempt) ctUnavailable.push(`2割特例（課税売上${jpy(bizParams.exemptionThreshold)}超は元から免税ではない）`);
  else if (ctMeasure === 'ended') ctUnavailable.push(`2割特例（適用期限 ${formatDate(TWENTY_PERCENT_MEASURE_END, { era: 'wareki' })} 経過）`);
  if (!ctExempt) ctUnavailable.push(`3割特例（課税売上${jpy(bizParams.exemptionThreshold)}超は元から免税ではない）`);
  else if (ctThirty === 'not-applicable') ctUnavailable.push('3割特例（法人は対象外）');
  else if (ctThirty === 'upcoming') ctUnavailable.push(`3割特例（${thirtyYears}から）`);
  else if (ctThirty === 'ended') ctUnavailable.push(`3割特例（${thirtyYears}で終了）`);

  const ctUninvoicedRate = invoiceRateOf(ctUninvoicedRateKey);
  /**
   * ⑩ の本則課税の欄。⑩ は**全額を引ける**前提の比較なので、非課税売上・免税売上・用途の内訳は入れない
   * (按分は ⑩-3)。軽減 8% の仕入とインボイスの無い仕入は全額控除でも納付を動かすので、ここで数える。
   */
  const ctTenFields = useMemo<StandardCardFields>(
    () => ({
      sales: num(ctSalesStr) + num(ctReducedSalesStr),
      reducedSales: num(ctReducedSalesStr),
      purchases: num(ctPurchaseStr),
      reducedPurchases: num(ctReducedPurchaseStr),
      exemptSales: 0,
      exportSales: 0,
      uninvoicedPurchases: num(ctUninvoicedStr),
      uninvoicedCreditRate: ctUninvoicedRate,
      method: 'proportional',
      exemptOnlyPurchases: 0,
      commonPurchases: 0,
    }),
    [ctSalesStr, ctReducedSalesStr, ctPurchaseStr, ctReducedPurchaseStr, ctUninvoicedStr, ctUninvoicedRate],
  );
  const ctTenStandard = useMemo(() => calcStandardTaxDetailed(standardCardInput(ctTenFields), bizParams), [ctTenFields, bizParams]);
  const ctTenIssues = standardCardIssues(ctTenFields);
  const consumptionMethods = useMemo(
    () =>
      compareBusinessTaxMethodsWithStandard(
        [{ type: ctBizType, sales: { standard: num(ctSalesStr), reduced: num(ctReducedSalesStr) } }],
        ctTenStandard.payable,
        bizParams,
        { simplified: ctSimplifiedOk, twentyPercent: ctTwentyPercentOk, thirtyPercent: ctThirtyPercentOk },
      ),
    [ctSalesStr, ctReducedSalesStr, ctTenStandard, ctBizType, bizParams, ctSimplifiedOk, ctTwentyPercentOk, ctThirtyPercentOk],
  );
  // ⑩-2 納付/還付スケジュール — 税率 0%〜50% を範囲に、金額と時期を出す。
  const [csRateStr, setCsRateStr] = useState('10');
  const [csFiler, setCsFiler] = useState<'individual' | 'corporate'>('individual');
  const [csEndMonth, setCsEndMonth] = useState('12');
  const [csEndYear, setCsEndYear] = useState('2026');
  const [csExtended, setCsExtended] = useState(false);
  const [csMethod, setCsMethod] = useState<TaxMethod>('standard');
  const [csPriorStr, setCsPriorStr] = useState('0');
  const [csETax, setCsETax] = useState(true);

  const csInput = useMemo<ScheduleInput>(
    () => ({
      filer: csFiler,
      // **黙って丸めない・黙って既定に倒さない** (2026-09-13 · パス 199)。
      // 以前は月を `Math.min(12, Math.max(1, …))` で丸め (99 → 12)、年は
      // `|| 2026` で 0 を既定に倒しつつ **`26` や `1` はそのまま通していた** ——
      // その結果 `1926-05-31` のような**もっともらしい誤った申告期限**が出ていた。
      // いまは打った値をそのまま渡し、`isRepresentableFiscalPeriod` が範囲外を
      // 断り、下の注記が理由を述べる。
      // ★ **小数も丸めない** (パス 493l)。それまで `Math.round` を通しており、1999.6 年・12.4 月が
      // 2000 年・12 月として期限を作っていた —— 欄の関門は同じ値を「2000 年 以上で入力してください。
      // 直すまで、この欄を使う判定は出していません」と断るので、欄の文と画面が食い違った。
      // 丸めなければ小数は `Number.isInteger` で断られ、関門が断る値と期限を出さない値が一致する。
      fiscalEndMonth: csFiler === 'individual' ? 12 : num(csEndMonth),
      fiscalEndYear: num(csEndYear),
      extendedDeadline: csFiler === 'corporate' && csExtended,
      method: csMethod,
      taxableSales: num(ctSalesStr) + num(ctReducedSalesStr),
      // インボイスの無い仕入のうち引けない分は数えない (⑩ の割合。全額控除の前提で、どの税率でも同じ答えになる)。
      taxablePurchases: creditablePurchases(num(ctPurchaseStr), num(ctUninvoicedStr), ctUninvoicedRate),
      deemedPurchaseRate: DEEMED_PURCHASE_RATES[ctBizType],
      priorNationalTax: num(csPriorStr),
      eTax: csETax,
    }),
    [csFiler, csEndMonth, csEndYear, csExtended, csMethod, ctSalesStr, ctReducedSalesStr, ctPurchaseStr, ctUninvoicedStr, ctUninvoicedRate, ctBizType, csPriorStr, csETax],
  );
  const csRate = useMemo(() => Math.min(MAX_RATE, Math.max(0, num(csRateStr) / 100)), [csRateStr]);
  const schedule = useMemo(() => buildSchedule(csInput, csRate, scheduleP), [csInput, csRate, scheduleP]);

  // ⑫ 貿易にかかる税 — 輸入（関税＋輸入消費税）／輸出（輸出税＋仕向国の関税・付加価値税）
  const [imGoodsStr, setImGoodsStr] = useState('500000');
  const [imFreightStr, setImFreightStr] = useState('30000');
  const [imInsuranceStr, setImInsuranceStr] = useState('5000');
  const [imDutyStr, setImDutyStr] = useState('4.5');
  const [imExciseStr, setImExciseStr] = useState('0');
  const [imReduced, setImReduced] = useState(false);
  const [imPersonal, setImPersonal] = useState(false);
  const [imExcluded, setImExcluded] = useState(false);

  const importTax = useMemo(
    () =>
      calcJapanImport({
        goodsValue: num(imGoodsStr),
        freight: num(imFreightStr),
        insurance: num(imInsuranceStr),
        dutyRate: num(imDutyStr) / 100,
        otherExcise: num(imExciseStr),
        reducedRate: imReduced,
        personalUse: imPersonal,
        exemptionExcluded: imExcluded,
      }, importP),
    [imGoodsStr, imFreightStr, imInsuranceStr, imDutyStr, imExciseStr, imReduced, imPersonal, imExcluded, importP],
  );

  const [exGoodsStr, setExGoodsStr] = useState('1000000');
  const [exFreightStr, setExFreightStr] = useState('80000');
  const [exInsuranceStr, setExInsuranceStr] = useState('10000');
  const [exExportDutyStr, setExExportDutyStr] = useState('0');
  const [exBasis, setExBasis] = useState<CustomsBasis>('CIF');
  const [exDestDutyStr, setExDestDutyStr] = useState('5');
  const [exCountry, setExCountry] = useState('FR');
  const [exVatStr, setExVatStr] = useState('20');
  const [exVatIncludesDuty, setExVatIncludesDuty] = useState(true);
  const [exBearer, setExBearer] = useState<'seller' | 'buyer'>('buyer');

  /** **貿易の段ごとの ⛔ の欄** (パス 212)。率はパス 208 が値の側で閉じている。 */
  const tradeRefusedBy = useMemo(() => {
    const refused = refusedFields(TRADE_SPECS, {
      imGoods: imGoodsStr, imFreight: imFreightStr, imInsurance: imInsuranceStr, imExcise: imExciseStr,
      exGoods: exGoodsStr, exFreight: exFreightStr, exInsurance: exInsuranceStr,
    });
    return {
      importChain: refusalLabels(TRADE_SPECS, refused, TRADE_READS.importChain),
      exportDest: refusalLabels(TRADE_SPECS, refused, TRADE_READS.exportDest),
    };
  }, [
    imGoodsStr, imFreightStr, imInsuranceStr, imExciseStr,
    exGoodsStr, exFreightStr, exInsuranceStr,
  ]);

  const exportTax = useMemo(
    () =>
      calcExport({
        goodsValue: num(exGoodsStr),
        freight: num(exFreightStr),
        insurance: num(exInsuranceStr),
        exportDutyRate: num(exExportDutyStr) / 100,
        destBasis: exBasis,
        destDutyRate: num(exDestDutyStr) / 100,
        destVatRate: num(exVatStr) / 100,
        vatIncludesDuty: exVatIncludesDuty,
        bearer: exBearer,
      }),
    [exGoodsStr, exFreightStr, exInsuranceStr, exExportDutyStr, exBasis, exDestDutyStr, exVatStr, exVatIncludesDuty, exBearer],
  );

  /** 参考税率を選ぶと税率欄と課税価格の基準を埋める（値は入力欄で上書きできる）。 */
  function applyVatReference(code: string) {
    setExCountry(code);
    const ref = lookupVat(code);
    if (!ref) return;
    if (ref.standard !== null) setExVatStr(String(Number((ref.standard * 100).toFixed(2))));
    if (code === 'US') { setExVatStr('0'); setExBasis('FOB'); }
    else setExBasis('CIF');
  }

  // ⑩-3 本則課税の仕入控除税額。売上は ⑩ の入力を使い、非課税・免税売上と
  // 用途区分をここで足す。⑩ の「うち軽減 8%」「うちインボイスの無い仕入」は、⑩ の課税仕入に対する割合で
  // 3 区分の合計へ移す (2026-12-18 · 経営サマリーのカードと同じ前提 —— 重なりは同じ割合で含まれる)。
  const inputCredit = useMemo(() => {
    const useTotal = num(icTaxableOnlyStr) + num(icExemptOnlyStr) + num(icCommonStr);
    const tenPurchases = num(ctPurchaseStr);
    const fields: StandardCardFields = {
      sales: num(ctSalesStr) + num(ctReducedSalesStr),
      reducedSales: num(ctReducedSalesStr),
      purchases: useTotal,
      reducedPurchases: rescaleShare(num(ctReducedPurchaseStr), tenPurchases, useTotal),
      exemptSales: num(ctExemptSalesStr),
      exportSales: num(ctExportSalesStr),
      uninvoicedPurchases: rescaleShare(num(ctUninvoicedStr), tenPurchases, useTotal),
      uninvoicedCreditRate: ctUninvoicedRate,
      method: 'itemized',
      exemptOnlyPurchases: num(icExemptOnlyStr),
      commonPurchases: num(icCommonStr),
    };
    const input = standardCardInput(fields);
    const taxableAndExport = fields.sales + fields.exportSales;
    return {
      compare: compareInputCreditMethods(input.purchases, taxableAndExport, fields.exemptSales, bizParams, input.uninvoiced),
      itemized: calcStandardTaxDetailed(input, bizParams),
      proportional: calcStandardTaxDetailed({ ...input, method: 'proportional' }, bizParams),
      taxableAndExport,
    };
  }, [
    ctSalesStr, ctReducedSalesStr, ctPurchaseStr, ctReducedPurchaseStr, ctUninvoicedStr, ctUninvoicedRate,
    ctExportSalesStr, ctExemptSalesStr, icTaxableOnlyStr, icExemptOnlyStr, icCommonStr, bizParams,
  ]);
  const ctMethodLabel: Record<ConsumptionTaxMethod, string> = {
    standard: '本則課税',
    simplified: '簡易課税',
    'twenty-percent': '2割特例',
    'thirty-percent': '3割特例',
  };

  // --- ⑪ 不動産・資産にかかる税 (概算) ---
  // すべて純粋関数のライブ呼び出し。入力は文字列で保持し、num() で正の数値化。
  // 不正/空入力でも throw しないよう、num() は 0 を返し、各純粋関数は 0 入力で
  // 安全に動く (固定資産税0・取得税は免税点未満で exempt) ため try/catch は不要。

  // (a) 固定資産税・都市計画税
  const [faAssessedStr, setFaAssessedStr] = useState('30000000');
  const [faAreaStr, setFaAreaStr] = useState('200');
  const [faDwellingsStr, setFaDwellingsStr] = useState('1');
  const [faResidential, setFaResidential] = useState(true);
  const fixedAsset = useMemo(() => {
    const assessedValue = num(faAssessedStr);
    const areaSqm = num(faAreaStr);
    // 戸数は 1 以上の整数 (residentialLandTaxableBase の要件)。0/不正は 1 に。
    const dwellings = Math.max(1, Math.floor(num(faDwellingsStr)) || 1);
    if (faResidential) {
      // 住宅用地特例あり: 課税標準を 1/6・1/3 等に按分して合算する。
      return calcFixedAssetTaxTotal({
        assessedValue,
        areaSqm,
        dwellings,
        fixedRate: faRates.fixedRate,
        cityPlanningRate: faRates.cityPlanningRate,
        thresholds: faThresholds,
      });
    }
    // 特例なし: 評価額をそのまま課税標準として課税。
    const fixed = fixedAssetTax({ taxableBase: assessedValue, rate: faRates.fixedRate });
    const city = cityPlanningTax({ taxableBase: assessedValue, rate: faRates.cityPlanningRate });
    return { fixedAssetTax: fixed, cityPlanningTax: city, total: fixed + city, exempt: false };
  }, [faAssessedStr, faAreaStr, faDwellingsStr, faResidential, faRates, faThresholds]);

  // (b) 不動産取得税
  const [acqAssessedStr, setAcqAssessedStr] = useState('20000000');
  const [acqPropertyType, setAcqPropertyType] = useState<PropertyType>('residentialBuilding');
  const [acqUrbanLand, setAcqUrbanLand] = useState(true);
  const [acqNewBuilding, setAcqNewBuilding] = useState(true);
  const [acqReduction, setAcqReduction] = useState(true);
  const acquisition = useMemo(
    () =>
      realEstateAcquisitionTax({
        assessedValue: num(acqAssessedStr),
        propertyType: acqPropertyType,
        applyReduction: acqReduction,
        isUrbanLand: acqUrbanLand,
        isNewBuilding: acqNewBuilding,
      }, acqParams),
    [acqAssessedStr, acqPropertyType, acqUrbanLand, acqNewBuilding, acqReduction, acqParams],
  );

  // (c) 登録免許税
  const [regTaxableStr, setRegTaxableStr] = useState('20000000');
  const [regType, setRegType] = useState<RegistrationType>('transferSale');
  const registration = useMemo(
    () => realEstateRegistrationTax({ taxableValue: num(regTaxableStr), registrationType: regType }, regRates),
    [regTaxableStr, regType, regRates],
  );

  // (d) 印紙税
  const [stampDocType, setStampDocType] = useState<DocumentType>('realEstateTransfer');
  const [stampAmountStr, setStampAmountStr] = useState('30000000');
  const stamp = useMemo(() => {
    // 第7号 (継続的取引基本契約) は記載金額によらず一律のため金額は無視される。
    const amount = num(stampAmountStr);
    return stampDutyAmount({
      documentType: stampDocType,
      contractAmount: amount > 0 ? amount : undefined,
    }, stampParams);
  }, [stampDocType, stampAmountStr, stampParams]);

  // (e) 不動産取得コスト総額 (取得税 + 登録免許税 + 印紙税)
  const [costAssessedStr, setCostAssessedStr] = useState('20000000');
  const [costContractStr, setCostContractStr] = useState('30000000');
  const [costPropertyType, setCostPropertyType] = useState<PropertyType>('residentialBuilding');
  const [costRegType, setCostRegType] = useState<RegistrationType>('transferSale');
  const purchaseCost = useMemo(() => {
    const contract = num(costContractStr);
    return estimateRealEstatePurchaseTaxCost({
      assessedValue: num(costAssessedStr),
      contractAmount: contract > 0 ? contract : undefined,
      propertyType: costPropertyType,
      registrationType: costRegType,
    });
  }, [costAssessedStr, costContractStr, costPropertyType, costRegType]);

  const PROPERTY_TYPE_LABEL: Record<PropertyType, string> = {
    land: '土地',
    residentialBuilding: '住宅家屋',
    nonResidentialBuilding: '非住宅家屋 (店舗・事務所)',
  };
  const REGISTRATION_TYPE_LABEL: Record<RegistrationType, string> = {
    transferSale: '所有権移転 (売買 2.0%)',
    preservation: '所有権保存 (新築 0.4%)',
    transferInheritance: '所有権移転 (相続 0.4%)',
    transferGift: '所有権移転 (贈与 2.0%)',
    mortgage: '抵当権設定 (債権額 0.4%)',
  };
  const DOCUMENT_TYPE_LABEL: Record<DocumentType, string> = {
    realEstateTransfer: '第1号 不動産譲渡契約書',
    construction: '第2号 請負契約書 (建設工事等)',
    receipt: '第17号 売上代金の受取書 (領収書)',
    continuousBasicContract: '第7号 継続的取引の基本契約書 (一律4,000円)',
  };

  const openTool = (url: string) => {
    void window.serviceHub.openExternal(url);
  };


  // 入力の読み取り不能・範囲外をまとめて検査する。読めなかった欄は 0 として
  // 計算されるため、その事実を数字の手前で必ず見せる。
  // 札 (どの面の欄か) を付けて検査する (2026-12-13)。上の「入力の確認」は面の外に在るので、見えていない面の欄を
  // 名指すときは「その面を開く」を添える。札は判定に入らない —— 検査は `guardAll` と同じ。
  // 札が欄の実際の置き場と一致することは `taxGuardViews.test.ts` が原文で突き合わせる。
  const taggedIssues = useMemo(() => guardAllTagged<TaxViewKey>([
      ['income', incomeStr, { label: '① 課税所得 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', grossStr, { label: '② 額面年収 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', netStr, { label: '消費税の計算 税抜金額 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', bonusPerStr, { label: '② 賞与 (1回・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', bonusCountStr, { label: '② 賞与 年間回数 (回)', kind: 'times', allowEmpty: true, allowZero: true, max: 12 }],
      ['income', dGrossStr, { label: '③ 額面年収 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      // **社会保険料控除には法定上限が無い** (実際に支払った額をそのまま引く)。
      // 実測: `支払社会保険料 = 9,999,999,999` で控除合計が `¥10,000,669,999` になり、
      // 画面は何も言わなかった —— `money` の既定の `sane` は 10 兆円で、
      // 個人の家計の欄には緩すぎた (パス 218)。
      //
      // 法定の天井が無いので ⛔ (`max`) は作れない。使えるのは⚠️ (`sane`) で、
      // **2 つの本物の上界のうち緩い方**を採る (どちらの読み方でも説明が付かない
      // ときだけ警告する): 申告した給与収入と、被用者としての法定最大額。
      // 給与を超える支払いは、事業所得から国民年金を払う人には起こりうるので
      // 断らない —— 「桁を間違えていないか」と訊くだけ。
      ['income', dSocialStr, {
        label: '③ 支払社会保険料 (実額・年・円)', kind: 'money', allowEmpty: true, allowZero: true,
        sane: Math.max(num(dGrossStr), maxEmployeeSocialInsurance(siRates)),
      }],
      // **法定の拠出上限を関門にする** (パス 217)。それまで天井が無く、巨大な拠出が
      // そのまま控除になって `所得税 ¥147,535 → ¥0` が出ていた。区分を選べば
      // その区分の上限、未選択なら**どの区分でも超えられない最大値**で見る。
      ['income', dIdecoStr, {
        label: '③ iDeCo 拠出 (年・円)', kind: 'money', allowEmpty: true, allowZero: true,
        max: idecoOccupation === '' ? IDECO_ANNUAL_CAP_MAX : IDECO_ANNUAL_CAPS[idecoOccupation],
      }],
      ['income', dSmallBizStr, {
        label: '③ 小規模企業共済 (年・円)', kind: 'money', allowEmpty: true, allowZero: true,
        max: dedParams.smallBizMutualAnnualCap,
      }],
      ['income', dLifeStr, { label: '③ 一般生命保険料・新制度 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', dLifeOldStr, { label: '③ 一般生命保険料・旧制度 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', dQuakeStr, { label: '③ 地震保険料 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', dMedicalStr, { label: '③ 医療費 (年・円・自己負担)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', dSelfMedStr, { label: '③ セルフメディケーション (年・円・スイッチOTC)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', dDonationStr, { label: '③ ふるさと納税 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', spouseIncomeStr, { label: '③ 配偶者の合計所得 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', generalDeps, dependentCountSpec('③ 一般扶養親族の人数')],
      ['income', specificDeps, dependentCountSpec('③ 特定扶養親族 (19〜22歳) の人数')],
      ['income', mortgageBalanceStr, { label: '③ 住宅ローン年末残高 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['income', dividendStr, { label: '③ 配当所得・総合課税 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', severanceStr, { label: '④ 退職金 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', yearsStr, { label: '④ 勤続年数 (年・1年未満切上)', kind: 'years', allowEmpty: true, allowZero: true, max: 60 }],
      ['other-income', casualGrossStr, { label: '⑤ 総収入金額 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', casualExpStr, { label: '⑤ 収入を得るための支出 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', cgProceedsStr, { label: '⑥ 譲渡収入 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', cgCostStr, { label: '⑥ 取得費 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', cgFeeStr, { label: '⑥ 譲渡費用 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', fsDonationStr, { label: '⑦ 寄附額 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', fsMunicipalitiesStr, { label: '⑦ 寄附先の自治体数 (団体)', kind: 'municipalities', allowEmpty: true, allowZero: true, max: 100 }],
      ['other-income', divIncomeStr, { label: '⑧ 上場株式の配当所得 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', pensionIncomeStr, { label: '⑨ 公的年金等の収入 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', nhiIncomeStr, { label: '⑬ 総所得金額等 (年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', nhiMembersStr, { label: '⑬ 国保の加入者数 (人)', kind: 'people', min: 1, max: 20 }],
      ['other-income', nhiKidsStr, { label: '⑬ うち 18 歳未満 (人)', kind: 'people', allowEmpty: true, allowZero: true, max: 20 }],
      ['other-income', nhiPreschoolStr, { label: '⑬ うち小学校に入る前 (人)', kind: 'people', allowEmpty: true, allowZero: true, max: 20 }],
      ['other-income', nhiPension1Str, { label: '⑬ 65 歳以上の人の年金所得 (1 人目・円・任意)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', nhiPension2Str, { label: '⑬ 65 歳以上の人の年金所得 (2 人目・円・任意)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', nhiFormerStr, { label: '⑬ 後期高齢者医療へ移った家族 (人)', kind: 'people', allowEmpty: true, allowZero: true, max: 20 }],
      ['other-income', nhiEarnersStr, { label: '⑬ 給与・年金をもらう人の数 (人)', kind: 'people', allowEmpty: true, allowZero: true, max: 20 }],
      ['other-income', siMonthlyStr, { label: '⑮ 月給 (報酬月額・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', siBonusStr, { label: '⑮ 賞与 (1 回・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', siBonusCountStr, { label: '⑮ 賞与の回数 (年・回)', kind: 'times', allowEmpty: true, allowZero: true, max: 12 }],
      ['other-income', sickMonthlyStr, { label: '⑯ 休む前の月給 (報酬月額・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', sickDaysStr, { label: '⑯ 連続して休んだ日数 (日)', kind: 'days', allowEmpty: true, allowZero: true, max: 548 }],
      ['other-income', sickPayStr, { label: '⑯ 休んだ日に出た給与 (1 日・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', sickUsedStr, { label: '⑯ 同じ病気・けがですでに受けた日数 (日)', kind: 'days', allowEmpty: true, allowZero: true, max: 549 }],
      ['other-income', sickTopUpStr, { label: '⑯ 健康保険組合の上乗せ: 合わせて標準報酬日額の何 % (任意)', kind: 'percent', allowEmpty: true, max: 100 }],
      ['other-income', matMonthlyStr, { label: '⑯-2 休む前の月給 (報酬月額・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', matLateStr, { label: '⑯-2 予定日より遅れた日数 (日)', kind: 'days', allowEmpty: true, allowZero: true, max: 60 }],
      ['other-income', matWorkedStr, { label: '⑯-2 途中で出勤した日数 (日)', kind: 'days', allowEmpty: true, allowZero: true, max: 214 }],
      ['other-income', matPayStr, { label: '⑯-2 休んだ日に出た給与 (1 日・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['other-income', matTopUpStr, { label: '⑯-2 健康保険組合の上乗せ: 合わせて標準報酬日額の何 % (任意)', kind: 'percent', allowEmpty: true, max: 100 }],
      ['other-income', npMonthsStr, { label: '⑭ 納める月数 (か月)', kind: 'months', min: 1, max: 12 }],
      ['consumption', ctSalesStr, { label: '⑩ 課税売上 標準10% (税抜・年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', ctReducedSalesStr, { label: '⑩ 課税売上 軽減8% (税抜・年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', ctPurchaseStr, { label: '⑩ 課税仕入 (税抜・円・本則用)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', ctReducedPurchaseStr, { label: '⑩ うち 軽減8% の仕入 (税抜・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', ctUninvoicedStr, { label: '⑩ うち インボイスの無い仕入 (税抜・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', ctExemptSalesStr, { label: '⑩-3 非課税売上 (税抜・年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', ctExportSalesStr, { label: '⑩-3 免税売上・輸出等 (税抜・年・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', icTaxableOnlyStr, { label: '⑩-3 課税売上にのみ要する仕入 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', icExemptOnlyStr, { label: '⑩-3 非課税売上にのみ要する仕入 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['consumption', icCommonStr, { label: '⑩-3 共通して要する仕入 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['assets', faAssessedStr, { label: '⑪(a) 土地の固定資産税評価額 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['assets', faAreaStr, { label: '⑪(a) 土地面積 (㎡)', kind: 'area', allowEmpty: true, allowZero: true }],
      ['assets', faDwellingsStr, { label: '⑪(a) 住宅の戸数 (戸)', kind: 'dwellings', allowEmpty: true, allowZero: true, max: 1000 }],
      ['assets', acqAssessedStr, { label: '⑪(b) 固定資産税評価額 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['assets', regTaxableStr, { label: '⑪(c) 課税標準 (評価額/債権額・円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['assets', stampAmountStr, { label: '⑪(d) 記載金額 (円・0で記載なし扱い)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['assets', costAssessedStr, { label: '⑪(e) 固定資産税評価額 (円)', kind: 'money', allowEmpty: true, allowZero: true }],
      ['assets', costContractStr, { label: '⑪(e) 契約金額 (印紙税・円)', kind: 'money', allowEmpty: true, allowZero: true }],
  ]), [
    incomeStr,
    grossStr,
    netStr,
    bonusPerStr,
    bonusCountStr,
    dGrossStr,
    dSocialStr,
    dIdecoStr,
    // iDeCo の上限は加入区分で変わる (パス 217)。区分を deps に入れないと、
    // 区分を切り替えても関門が古い上限のまま残る。
    idecoOccupation,
    dSmallBizStr,
    dLifeStr,
    dLifeOldStr,
    dQuakeStr,
    dMedicalStr,
    dSelfMedStr,
    dDonationStr,
    spouseIncomeStr,
    generalDeps,
    specificDeps,
    mortgageBalanceStr,
    dividendStr,
    severanceStr,
    yearsStr,
    casualGrossStr,
    casualExpStr,
    cgProceedsStr,
    cgCostStr,
    cgFeeStr,
    fsDonationStr,
    fsMunicipalitiesStr,
    divIncomeStr,
    pensionIncomeStr,
    nhiIncomeStr,
    nhiMembersStr,
    nhiKidsStr,
    nhiPreschoolStr,
    nhiPension1Str,
    nhiPension2Str,
    nhiEarnersStr,
    nhiFormerStr,
    npMonthsStr,
    siMonthlyStr,
    siBonusStr,
    siBonusCountStr,
    sickMonthlyStr,
    sickDaysStr,
    sickPayStr,
    sickUsedStr,
    sickTopUpStr,
    matMonthlyStr,
    matLateStr,
    matPayStr,
    matWorkedStr,
    matTopUpStr,
    ctSalesStr,
    ctReducedSalesStr,
    ctPurchaseStr,
    ctReducedPurchaseStr,
    ctUninvoicedStr,
    ctExemptSalesStr,
    ctExportSalesStr,
    icTaxableOnlyStr,
    icExemptOnlyStr,
    icCommonStr,
    faAssessedStr,
    faAreaStr,
    faDwellingsStr,
    acqAssessedStr,
    regTaxableStr,
    stampAmountStr,
    costAssessedStr,
    costContractStr,
    // 小規模企業共済の上限は台帳 (`parameters.ts`) から来るので、上書きされたら
    // 関門も動く必要がある。社会保険料の⚠️の基準 (料率と標準賞与額の上限) も同じ。
    dedParams,
    siRates,
  ]);
  const inputIssues = useMemo(() => taggedIssues.map((t) => t.issue), [taggedIssues]);
  /** ③ の畳んだ欄 (額面と社会保険料のほか) に ⚠️ / ⛔ が在るか —— 在れば畳みを開いて出す。 */
  const moreDeductionsHaveIssue = useMemo(
    () => inputIssues.some((i) => i.label.startsWith('③ ') && !PRECISE_VISIBLE_LABELS.has(i.label)),
    [inputIssues],
  );
  // 断りが出たら開く。閉じるのは利用者だけ (直した途端に畳むと、入力の最中に欄が消える)。
  const moreDeductionsFold = useOpenOnAttention(moreDeductionsHaveIssue);
  const issueLocations = useMemo(
    (): readonly (GuardLocation | null)[] =>
      taggedIssues.map((t) => {
        const view = TAX_VIEWS.find((v) => v.key === t.tag);
        return view === undefined || view.key === taxView ? null : { label: view.label, onGo: () => setTaxView(view.key) };
      }),
    [taggedIssues, taxView],
  );
  return (
    <div>
      <StatusBar
        serviceId="tax"
        source={source}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        isConfigured={isConfigured}
        onRefresh={refresh}
        who={<>税務試算 · 概算シミュレーション</>}
      />

      <div
        role="note"
        style={{
          margin: '0 0 12px',
          padding: 10,
          background: 'rgba(251, 191, 36, 0.08)',
          border: '1px solid var(--warning)',
          borderRadius: 6,
          fontSize: 11,
          color: 'var(--warning)',
          lineHeight: 1.6,
        }}
      >
        ⚠️ 本機能は<strong>概算シミュレーション</strong>であり、正確な税額計算・税務助言ではありません。
        各種控除・特例・地域差・年度改正は完全には反映されません。実際の申告・納税は税理士にご相談のうえ、
        「節税・申告」の面の公式ツール (国税庁 / e-Tax / 会計ソフト) で確定してください。
        <strong>本アプリが自動で納付・申告を行うことはありません。</strong>
      </div>

      <GuardSummary issues={inputIssues} locate={issueLocations} title="入力の確認 (試算の前提)" />

      {/*
        * **畳んで出す** (2026-12-14)。この帯はどの面でも先頭に出るので、スマホでは開くたびに
        * 0.7 画面分を押し下げていた。年額の按分を眺める物で、入力も判定も持たないので、
        * 見出しだけを残して中身は開いたときに見せる (中身はいつも描かれていて刻み続ける)。
        */}
      <Section title="いま この瞬間 (秒単位)">
        <details data-tax-realtime>
          <summary style={{ fontSize: 13, cursor: 'pointer' }}>
            年内の発生見込みを秒単位で見る（{realtimeRows.length} 項目）
          </summary>
          <RealtimeTicker
            rows={realtimeRows}
            note="下の各試算の年額を、年内の経過で按分した「ここまでの発生見込み」です。実際の課税・納付の時点とは一致しません (所得税・住民税は申告/特別徴収の時期に、消費税は課税期間ごとに確定します)。"
          />
        </details>
      </Section>

      <div role="group" aria-label="税金・社会保険の面" data-tax-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {TAX_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={taxView === v.key}
            data-tax-view={v.key}
            className={taxView === v.key ? 'primary' : undefined}
            onClick={() => setTaxView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div data-tax-panel="income" hidden={taxView !== 'income'}>
        <Section title="① 課税所得から所得税・住民税を試算" count={2}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
            <label style={{ fontSize: 12, color: 'var(--text-mute)' }}>課税所得 (年・円)</label>
            <input
              type="text"
              inputMode="decimal"
              value={incomeStr}
              onChange={(e) => setIncomeStr(e.target.value)}
              placeholder="例: 5,000,000"
              style={inputStyle}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
            <Stat label={`所得税 (速算表 + 復興税${surtaxPct}%)`} value={jpy(incomeTax)} />
            <Stat label={`住民税 (所得割${residentPct}% + 均等割)`} value={jpy(residentTax)} />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            ※ 所得税は国税庁の速算表 (7段階・累進)、住民税は所得割{residentPct}%+均等割で計算。ここでの「課税所得」は
            各種所得控除をすべて差し引いた後の金額を入力してください。
            {residentPerCapita === RESIDENT_TAX_PER_CAPITA
              ? '均等割5,000円の内訳は、2024年度以降は基礎4,000円+森林環境税1,000円 (それ以前は基礎4,000円+復興特別1,000円) で、総額は変わりません。'
              : `均等割は設定 › 数値パラメータ の値 ${jpy(residentPerCapita)} で計算しています。`}
          </div>
        </Section>

        <Section title="② 額面年収から手取りを試算" count={3}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
            <label style={{ fontSize: 12, color: 'var(--text-mute)' }}>額面年収 (円)</label>
            <input
              type="text"
              inputMode="decimal"
              value={grossStr}
              onChange={(e) => setGrossStr(e.target.value)}
              placeholder="例: 6,000,000"
              style={inputStyle}
            />
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={careInsurance} onChange={(e) => setCareInsurance(e.target.checked)} />
              40〜64歳 (介護保険料を上乗せ)
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              賞与 (1回・円)
              <input type="text" inputMode="decimal" value={bonusPerStr} onChange={(e) => setBonusPerStr(e.target.value)} style={{ ...inputStyle, width: 120 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              賞与 年間回数 (回)
              <input type="text" inputMode="decimal" value={bonusCountStr} onChange={(e) => setBonusCountStr(e.target.value)} style={{ ...inputStyle, width: 90 }} />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(3, 170), gap: 12 }}>
            <Stat label="所得税" value={jpy(netSalary.incomeTax)} />
            <Stat label="住民税" value={jpy(netSalary.residentTax)} />
            <Stat label="手取り (年)" value={jpy(netSalary.takeHome)} positive />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            ※ 給与所得控除・基礎控除・所得税速算表・住民税は<strong>正式テーブル</strong>で計算。手取りの社会保険料は額面比例の概算 (約{siEstimatePct}%)。
            配偶者・扶養・生命保険料等の控除は含まないため、扶養がある場合は実際より高めに出ます。<br />
            内訳: 給与所得 {jpy(netSalary.employmentIncome)} / 社保 {jpy(netSalary.socialInsurance)} /
            課税所得 {jpy(netSalary.taxableIncome)} / 所得税 {jpy(netSalary.incomeTax)} / 住民税 {jpy(netSalary.residentTax)}。
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
            <strong>社会保険料の精密概算 (標準報酬月額の上限を反映)</strong>：
            合計 {jpy(socialInsurancePrecise.total)}（厚生年金 {jpy(socialInsurancePrecise.pension)} /
            健康保険{careInsurance ? '+介護' : ''} {jpy(socialInsurancePrecise.health)} /
            雇用保険 {jpy(socialInsurancePrecise.employment)} / 子ども・子育て支援金 {jpy(socialInsurancePrecise.childSupport)}）。
            厚生年金は標準報酬月額65万円、健康保険は139万円で頭打ちになるため、高年収では上の額面比例({siEstimatePct}%)より低くなります (料率は設定 › 数値パラメータ の値。既定は令和8年度・協会けんぽ全国平均ベース)。
            {bonusApplied && (
              <> 賞与を入力した場合は、標準賞与額の上限 (厚生年金 1回{jpy(siRates.pensionBonusCapPerPayment)} / 健康保険 年{jpy(siRates.healthBonusCapAnnual)}) を反映し、年収から賞与総額を引いた残りを月額報酬として計算します。</>
            )}
          </div>
        </Section>

        <Section title="③ 全控除込みの精密試算" count={3}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            主要な所得控除 (基礎・社会保険料・小規模企業共済/iDeCo・配偶者・扶養・生命保険料・地震保険料・医療費・寄附金/ふるさと納税・ひとり親) を反映した精密試算です。
            給与所得控除・各控除・税率は<strong>正式テーブル</strong>。確定申告は必ず公式ツール / 税理士でご確認ください。
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(220px, 100%), 1fr))', gap: 10, marginBottom: 12 }}>
            {([
              ['額面年収 (円)', dGrossStr, setDGrossStr],
              ['支払社会保険料 (実額・年・円)', dSocialStr, setDSocialStr],
            ] as const).map(([label, val, setter]) => (
              <label key={label} style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                {label}
                <input
                  type="text"
                  inputMode="decimal"
                  value={val}
                  onChange={(e) => setter(e.target.value)}
                  style={{ ...inputStyle, width: '100%' }}
                />
              </label>
            ))}
          </div>
          {/* 額面と社会保険料のほかの控除は畳む (2026-12-13 · スマホで ③ だけで約 2 枚あった)。
              畳んだ欄に ⚠️ / ⛔ が在るときは開いて出す —— 畳みの中の問題は押さないと見えないので。 */}
          <details data-tax-more-deductions open={moreDeductionsFold.open} onToggle={moreDeductionsFold.onToggle} style={{ marginBottom: 12 }}>
            <summary>ほかの控除を入れる（iDeCo・保険料・医療費・ふるさと納税・扶養・住宅ローン・配当）</summary>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(220px, 100%), 1fr))', gap: 10, margin: '10px 0 12px' }}>
            {([
              ['iDeCo 拠出 (年・円)', dIdecoStr, setDIdecoStr],
              [`小規模企業共済 (年・円・上限${jpy(dedParams.smallBizMutualAnnualCap)})`, dSmallBizStr, setDSmallBizStr],
              ['一般生命保険料・新制度 (年・円)', dLifeStr, setDLifeStr],
              ['一般生命保険料・旧制度 (年・円)', dLifeOldStr, setDLifeOldStr],
              ['地震保険料 (年・円)', dQuakeStr, setDQuakeStr],
              ['医療費 (年・円・自己負担)', dMedicalStr, setDMedicalStr],
              ['セルフメディケーション (年・円・スイッチOTC)', dSelfMedStr, setDSelfMedStr],
              ['ふるさと納税 (年・円)', dDonationStr, setDDonationStr],
              ['一般扶養親族の人数', generalDeps, setGeneralDeps],
              ['特定扶養親族 (19〜22歳) の人数', specificDeps, setSpecificDeps],
              ['住宅ローン年末残高 (円)', mortgageBalanceStr, setMortgageBalanceStr],
              ['配当所得・総合課税 (年・円)', dividendStr, setDividendStr],
            ] as const).map(([label, val, setter]) => (
              <label key={label} style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                {label}
                <input
                  type="text"
                  inputMode="decimal"
                  value={val}
                  onChange={(e) => setter(e.target.value)}
                  style={{ ...inputStyle, width: '100%' }}
                />
              </label>
            ))}
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              iDeCo 職業区分 (拠出上限)
              <select value={idecoOccupation} onChange={(e) => setIdecoOccupation(e.target.value as IdecoOccupation | '')} style={{ ...inputStyle, width: '100%' }}>
                {/* **「上限なし」は誤りだった** (パス 217)。区分が未選択でも、どの区分でも
                    超えられない最大値 (自営業 = 第1号被保険者) で倒して試算する。 */}
                <option value="">未指定 (上限 {jpy(IDECO_ANNUAL_CAP_MAX)} で試算)</option>
                <option value="self-employed">自営業 (月6.8万)</option>
                <option value="employee-no-pension">会社員・企業年金なし (月2.3万)</option>
                <option value="employee-with-dc">会社員・企業型DC (月2.0万)</option>
                <option value="civil-servant">公務員 (月1.2万)</option>
                <option value="dependent-spouse">第3号被保険者 (月2.3万)</option>
              </select>
            </label>
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={hasSpouse} onChange={(e) => setHasSpouse(e.target.checked)} />
              配偶者あり
            </label>
            {hasSpouse && (
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', alignItems: 'center', gap: 4 }}>
                配偶者の合計所得 (円)
                <input
                  type="text"
                  inputMode="decimal"
                  value={spouseIncomeStr}
                  onChange={(e) => setSpouseIncomeStr(e.target.value)}
                  style={{ ...inputStyle, width: 120 }}
                />
              </label>
            )}
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={singleParent} onChange={(e) => setSingleParent(e.target.checked)} />
              ひとり親
            </label>
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              住宅ローン: 居住開始年
              <select value={mortgageYear} onChange={(e) => setMortgageYear(Number(e.target.value))} style={{ ...inputStyle, width: 120 }}>
                {[2020, 2021, 2022, 2023, 2024, 2025].map((y) => (
                  <option key={y} value={y}>{y}年（{y <= 2021 ? '控除率1.0%' : '0.7%'}）</option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              住宅性能区分
              {/* **札は表から導く** (パス 401) —— 2026-09-22 まで 5 つの上限を
                  手で書いており、`non-standard` は**どの年でも「〜3,000万」**と
                  名乗っていた。実物は 2024 年以降の居住で **0** (省エネ基準
                  非適合の新築は対象外) なので、2 つの選べる年について札が偽だった。 */}
              <select value={mortgagePerf} onChange={(e) => setMortgagePerf(e.target.value as HousingPerformance)} style={{ ...inputStyle, width: 240 }}>
                {HOUSING_PERFORMANCE_LABELS.map(([value, label]) => {
                  const cap = resolveMortgageParams(mortgageYear, value).balanceCap;
                  return (
                    <option key={value} value={value}>
                      {label} ({cap === 0 ? '対象外' : `${cap / 10_000}万`})
                    </option>
                  );
                })}
              </select>
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              配当の種類
              <select value={dividendKind} onChange={(e) => setDividendKind(e.target.value as DividendKind)} style={{ ...inputStyle, width: 200 }}>
                <option value="stock">国内株式 (10%/5%)</option>
                <option value="mutual-fund">証券投資信託 (5%/2.5%)</option>
                <option value="foreign-mutual-fund">外貨建等投信 (2.5%/1.25%)</option>
              </select>
            </label>
          </div>
          </details>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(3, 170), gap: 12 }}>
            <Stat label="所得税 (税額控除後)" value={jpy(precise.afterCredits.incomeTax)} />
            <Stat label="住民税 (税額控除後)" value={jpy(precise.afterCredits.residentTax)} />
            <Stat label="手取り (年)" value={jpy(precise.finalTakeHome)} positive />
          </div>
          <details data-tax-precise-breakdown style={{ marginTop: 8 }}>
            <summary>計算の内訳を見る</summary>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.7 }}>
            給与所得控除 {jpy(precise.result.salaryDeduction)} / 給与所得 {jpy(precise.result.employmentIncome)}<br />
            所得控除合計: 所得税ベース {jpy(precise.ded.total.incomeTax)} / 住民税ベース {jpy(precise.ded.total.residentTax)}<br />
            （内訳: 基礎 {jpy(precise.ded.basic.incomeTax)} / 社保 {jpy(precise.ded.socialInsurance.incomeTax)} /
            共済+iDeCo {jpy(precise.ded.smallBizMutualAid.incomeTax)} / 配偶者 {jpy(precise.ded.spouse.incomeTax)} /
            扶養 {jpy(precise.ded.dependents.incomeTax)} / 生命保険 {jpy(precise.ded.lifeInsurance.incomeTax)} /
            地震保険 {jpy(precise.ded.earthquakeInsurance.incomeTax)} / 医療費・セルフメディケーション {jpy(precise.ded.medical.incomeTax)} (有利な方を自動採用) /
            寄附金 {jpy(precise.ded.donation.incomeTax)} / ひとり親 {jpy(precise.ded.singleParentOrWidow.incomeTax)}）<br />
            所得控除適用後の税額: 所得税 {jpy(precise.result.incomeTax)} / 住民税 {jpy(precise.result.residentTax)}
            (住民税の調整控除 {jpy(precise.result.adjustmentCredit)} / ふるさと納税の住民税控除 {jpy(precise.result.furusatoResidentCredit)} 適用済)<br />
            <strong>税額控除</strong>: 住宅ローン (所得税 {jpy(precise.credits.mortgageIncomeTax)} / 住民税 {jpy(precise.credits.mortgageResidentTax)}) /
            配当控除 (所得税 {jpy(precise.credits.dividendIncomeTax)} / 住民税 {jpy(precise.credits.dividendResidentTax)})。
          </div>
          </details>
          {/* **¥0 は「適用されない」という主張である** (パス 401) —— 5 通りの原因は
              意味も直す手も違うので、数字のすぐ後ろで名指しする。判定は
              `taxCredits.ts` の `noMortgageCreditCause` ただ 1 つ。 */}
          {precise.mortgageNote !== null && (
            <div
              data-no-mortgage-credit
              style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.6 }}
            >
              住宅ローン控除が 0 円の理由: {precise.mortgageNote}
            </div>
          )}
          {/* **一部しか引けなかった分も言う** (パス 493) —— 2 つの額だけを刷ると、
              算定額が全部効いたと読める。0 円の理由は上の文が言う (同じ事実を 2 度言わない)。 */}
          {precise.mortgageUnused !== null && (
            <div
              data-mortgage-credit-unused
              style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.6 }}
            >
              {precise.mortgageUnused}
            </div>
          )}
          <div style={{ fontSize: 11, color: 'var(--warning)', marginTop: 8, lineHeight: 1.6 }}>
            ⚠️ 社会保険料は「実額」を入力してください (額面比例の概算ではありません)。配当は総合課税を選択した配当を想定 (申告分離・上場株式の特例は別計算)。
            住宅ローン控除は居住年・住宅性能区分で控除率/上限が変わります (上のセレクタで選択)。
            扶養親族はそれぞれ<strong>合計所得 48 万円以下</strong>が要件です (要件を満たす人数のみ入力してください)。
            税額控除は復興特別所得税より前の基準所得税額から差し引き、住民税の調整控除も反映しています。
            (人的控除差は基礎・配偶者・扶養・障害者・寡婦/ひとり親・勤労学生の所得税/住民税差から算定。社会保険の非課税限度額は未反映。)
          </div>
        </Section>

      </div>

      {/* ④〜⑨ は 2026-12-13 に別の面へ分けた (所得税・住民税の面がスマホで約 7.8 枚あった)。 */}
      <div data-tax-panel="other-income" hidden={taxView !== 'other-income'}>
        <Section title="④ 退職所得の試算 (分離課税)" count={3}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            退職金は給与所得と分離して課税されます。退職所得控除を引いた残額の <strong>1/2</strong> に対し、
            所得税 (速算表+復興税) と住民税 (10%) がかかります (正式ルール)。
            ※ 同一年に複数の退職金がある場合や前年以前の退職との通算は未対応です。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              退職金 (円)
              <input type="text" inputMode="decimal" value={severanceStr} onChange={(e) => setSeveranceStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              勤続年数 (年・1年未満切上)
              <input type="text" inputMode="decimal" value={yearsStr} onChange={(e) => setYearsStr(e.target.value)} style={{ ...inputStyle, width: 120 }} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={shortTerm} onChange={(e) => setShortTerm(e.target.checked)} />
              短期退職手当等 (勤続5年以下)
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={retDisability} onChange={(e) => setRetDisability(e.target.checked)} />
              障害退職 (控除+100万)
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(3, 170), gap: 12 }}>
            <Stat label="所得税 (退職所得)" value={jpy(retirement.incomeTax)} />
            <Stat label="住民税 (退職所得)" value={jpy(retirement.residentTax)} />
            <Stat label="手取り" value={jpy(retirement.takeHome)} positive />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            退職所得控除 {jpy(retirement.deduction)} / 課税退職所得金額 {jpy(retirement.taxableIncome)}。
            {shortTerm && <> 短期退職手当等は控除後300万円を超える部分の1/2課税が適用されません。</>}
          </div>
        </Section>

        <Section title="⑤ 一時所得の試算 (総合課税)" count={2}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            生命保険の満期返戻金・解約返戻金 (一時金)、懸賞・福引の賞金、競馬の払戻金、法人からの贈与などが一時所得です。
            <strong>(収入 − 経費 − 特別控除{jpy(casualCap)}) × 1/2</strong> が総合課税の課税所得に算入されます (国税庁 No.1490)。
            ※ 算入額は他の所得と合算して課税されます。本欄は算入額のみを計算します。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              総収入金額 (円)
              <input type="text" inputMode="decimal" value={casualGrossStr} onChange={(e) => setCasualGrossStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              収入を得るための支出 (円)
              <input type="text" inputMode="decimal" value={casualExpStr} onChange={(e) => setCasualExpStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
            <Stat label="一時所得の金額 (1/2前)" value={jpy(casual.casualIncome)} />
            <Stat label="課税所得への算入額 (×1/2)" value={jpy(casual.taxableAmount)} positive />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            特別控除 {jpy(casual.specialDeduction)} (最高{jpy(casualCap)})。算入額を ① の課税所得に足して総合課税で試算してください。
          </div>
        </Section>

        <Section title="⑥ 譲渡所得の試算 (申告分離課税)" count={3}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            土地・建物・株式などの売却益は、給与等と分離して課税されます。
            <strong>譲渡益 = 収入 − 取得費 − 譲渡費用</strong>。所有期間 (5年) で短期/長期の税率が変わり、
            居住用財産は{jpy(cgParams.residentialSpecialDeduction)}の特別控除と軽減税率があります (国税庁 No.3202/3305/1463)。
            取得費が不明な場合は「取得費不明 (概算取得費{cgEstimatePct}%)」にチェックすると、譲渡収入の{cgEstimatePct}%を取得費として計算します (国税庁 No.3258)。
            ※ 買換特例・損益通算・繰越控除は未対応です。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              譲渡収入 (円)
              <input type="text" inputMode="decimal" value={cgProceedsStr} onChange={(e) => setCgProceedsStr(e.target.value)} style={{ ...inputStyle, width: 150 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              取得費 (円)
              <input type="text" inputMode="decimal" value={cgCostStr} onChange={(e) => setCgCostStr(e.target.value)} style={{ ...inputStyle, width: 150 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              譲渡費用 (円)
              <input type="text" inputMode="decimal" value={cgFeeStr} onChange={(e) => setCgFeeStr(e.target.value)} style={{ ...inputStyle, width: 130 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              資産区分
              <select value={cgKind} onChange={(e) => setCgKind(e.target.value as CapitalAssetKind)} style={{ ...inputStyle, width: 220 }}>
                <option value="real-estate-long">土地建物・長期 (5年超 15%+5%)</option>
                <option value="real-estate-short">土地建物・短期 (5年以下 30%+9%)</option>
                <option value="residential">居住用財産 ({jpy(cgParams.residentialSpecialDeduction)}控除+軽減税率)</option>
                <option value="listed-stock">上場株式等 (20.315%)</option>
              </select>
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={cgUseEstimate} onChange={(e) => setCgUseEstimate(e.target.checked)} />
              取得費不明 (概算取得費{cgEstimatePct}%)
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(3, 170), gap: 12 }}>
            <Stat label="所得税 (譲渡所得)" value={jpy(capitalGains.incomeTax)} />
            <Stat label="住民税 (譲渡所得)" value={jpy(capitalGains.residentTax)} />
            <Stat label="税額合計" value={jpy(capitalGains.totalTax)} />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            譲渡益 {jpy(capitalGains.gain)}
            {capitalGains.specialDeduction > 0 && <> / 特別控除 {jpy(capitalGains.specialDeduction)}</>}
            {' '}/ 課税譲渡所得 {jpy(capitalGains.taxableGain)} / 売却代金からの手取り {jpy(capitalGains.takeHome)}。
          </div>
        </Section>

        <Section title="⑦ ふるさと納税 ワンストップ特例の内訳" count={2}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            ふるさと納税は自己負担{jpy(furusatoP.selfPay)}を除いた寄附額が所得税・住民税から控除されます。
            <strong>ワンストップ特例</strong> (給与所得者・確定申告不要・寄附先{furusatoMax}自治体以内) では所得税からの控除を行わず、
            その相当額を住民税に上乗せします。<strong>控除の総額は確定申告と変わりません</strong> (国税庁 No.1155)。
            ※ 住民税所得割額・限界税率はセクション③の精密試算の値を使用します。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              寄附額 (年・円)
              <input type="text" inputMode="decimal" value={fsDonationStr} onChange={(e) => setFsDonationStr(e.target.value)} style={{ ...inputStyle, width: 150 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              寄附先の自治体数 (団体)
              <input type="text" inputMode="decimal" value={fsMunicipalitiesStr} onChange={(e) => setFsMunicipalitiesStr(e.target.value)} style={{ ...inputStyle, width: 120 }} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={fsFilesReturn} onChange={(e) => setFsFilesReturn(e.target.checked)} />
              確定申告を行う
            </label>
          </div>
          <div
            style={{
              border: '1px solid var(--border)',
              borderLeft: `3px solid ${furusato.eligibility.eligible ? 'var(--success)' : 'var(--text-mute)'}`,
              borderRadius: 6,
              padding: '8px 12px',
              marginBottom: 12,
              fontSize: 12,
              color: 'var(--text)',
            }}
          >
            {furusato.eligibility.eligible ? '✅' : 'ℹ️'} {furusato.eligibility.reason}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
            <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>確定申告</div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.7 }}>
                所得税控除 {jpy(furusato.filing.incomeTaxDeduction)}<br />
                住民税控除 {jpy(furusato.filing.totalResidentCredit)} (基本 {jpy(furusato.filing.residentBasic)} / 特例 {jpy(furusato.filing.residentSpecial)})<br />
                <strong>控除総額 {jpy(furusato.filing.totalBenefit)}</strong>
              </div>
            </div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>ワンストップ特例</div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.7 }}>
                所得税控除 {jpy(furusato.oneStop.incomeTaxDeduction)} (住民税へ振替)<br />
                住民税控除 {jpy(furusato.oneStop.totalResidentCredit)} (基本+特例+申告特例 {jpy(furusato.oneStop.residentOneStopAddon)})<br />
                <strong>控除総額 {jpy(furusato.oneStop.totalBenefit)}</strong>
              </div>
            </div>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            {furusato.filing.cappedBySpecialLimit && (
              <>⚠️ 特例分が住民税所得割額の20%上限で頭打ちです。超過分は自己負担になります。<br /></>
            )}
            どちらの方式でも控除総額はほぼ同じです (端数処理の差のみ)。ワンストップは申告不要が利点、確定申告は他の控除と併せて行えます。
          </div>
        </Section>

        <Section title="⑧ 上場株式の配当 課税方式の有利判定" count={3}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            上場株式等の配当は、<strong>申告不要 (源泉徴収{Number((withholdingTotalRate(dividendP) * 100).toPrecision(12))}%)・申告分離課税・総合課税</strong>から選べます (国税庁 No.1330)。
            総合課税は累進税率ですが<strong>配当控除</strong>が使え、課税所得が低いほど有利になりやすいです。
            ※ 配当以外の課税所得はセクション③の精密試算の値を使用。社会保険料への影響・損益通算は反映しません。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              上場株式の配当所得 (年・円)
              <input type="text" inputMode="decimal" value={divIncomeStr} onChange={(e) => setDivIncomeStr(e.target.value)} style={{ ...inputStyle, width: 180 }} />
            </label>
          </div>
          <div
            style={{
              border: '1px solid var(--border)',
              borderLeft: '3px solid var(--success)',
              borderRadius: 6,
              padding: '8px 12px',
              marginBottom: 12,
              fontSize: 13,
              color: 'var(--text)',
            }}
          >
            ✅ 最有利: <strong>{dividendMethodLabel[dividendComparison.best]}</strong>
            （税負担 {jpy(dividendComparison[dividendComparison.best].totalTax)}）
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(3, 170), gap: 12 }}>
            {([dividendComparison.withholding, dividendComparison.separate, dividendComparison.aggregate]).map((m) => (
              <div
                key={m.method}
                style={{
                  border: m.method === dividendComparison.best ? '2px solid var(--success)' : '1px solid var(--border)',
                  borderRadius: 8,
                  padding: 12,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>{m.label}</div>
                <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.7 }}>
                  所得税 {jpy(m.incomeTax)}<br />
                  住民税 {jpy(m.residentTax)}<br />
                  <strong>税負担 {jpy(m.totalTax)}</strong>
                </div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            ※ 申告分離は申告不要と同じ税率ですが、上場株式等の譲渡損との損益通算・繰越控除ができる点が異なります。
            令和6年度以降、所得税と住民税で異なる課税方式は選べません。
            {dividendLevyCredit > 0 && (
              <> なお総合課税・申告分離で申告すると、源泉徴収済みの<strong>配当割控除 約{jpy(dividendLevyCredit)}</strong> (配当×{displayValue('credit.residentLevyWithholdingRate', levyRate)}%) を住民税の所得割から差し引けます。</>
            )}
          </div>
        </Section>

        <Section title="⑨ 公的年金等の雑所得 (年金受給者)" count={2}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            国民年金・厚生年金・企業年金・iDeCo の年金受取などは「公的年金等」として、
            <strong>公的年金等控除</strong>を差し引いた額が雑所得になります (国税庁 No.1600)。
            控除額は65歳以上で手厚くなります (最低{jpy(pensionP.minOver65)}、65歳未満は最低{jpy(pensionP.minUnder65)})。
            ※ 算入額は他の所得と合算して総合課税します。本欄は雑所得のみを計算します。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              公的年金等の収入 (年・円)
              <input type="text" inputMode="decimal" value={pensionIncomeStr} onChange={(e) => setPensionIncomeStr(e.target.value)} style={{ ...inputStyle, width: 180 }} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={pensionOver65} onChange={(e) => setPensionOver65(e.target.checked)} />
              65歳以上 (12/31時点)
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
            <Stat label="公的年金等控除" value={jpy(pension.deduction)} />
            <Stat label="雑所得 (課税対象)" value={jpy(pension.taxableIncome)} positive />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            雑所得 {jpy(pension.taxableIncome)} を ① の課税所得に足して総合課税で試算してください。
            ※ 公的年金等以外の合計所得1,000万円超での控除引下げ等は未反映です。
          </div>
        </Section>
        <Section title="⑬ 国民健康保険料の試算 (自営業・フリーランスなど)" count={5}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            会社の健康保険に入らない人 (自営業・フリーランス・退職した人など) の国民健康保険料 (年額) の目安です。
            <strong>医療分・後期高齢者支援金分・子ども・子育て支援金分</strong> (令和8年度から) と、40〜64 歳の人は<strong>介護分</strong>を足します。
            それぞれ「(総所得金額等 − 基礎控除) × 所得割率 + 均等割 × 人数 + 平等割 (1 世帯)」で、上限 (賦課限度額) で頭打ちします。
            平等割は採る市区町村だけにあります (既定の特別区の基準は 0。設定の「数値パラメータ」の「国民健康保険」で入れられます)。
            18 歳以下 (高校生まで) の人は子ども・子育て支援金分の均等割が 0 円です。
            小学校に入る前の子は、医療分と後期高齢者支援金分の均等割が半分になります (所得が少ない世帯は、軽くなった後の額をさらに半分)。
            軽くなるかの判定では、65 歳以上の人の公的年金の所得から 1 人あたり {jpy(params['nhi.pensionSpecialDeduction'])} まで引きます (保険料の計算そのものには引きません)。
            所得が少ない世帯は、均等割と平等割が 7 割・5 割・2 割軽くなります (所得割は軽くなりません)。
            家族が国保から後期高齢者医療 (75 歳から) へ移り、国保に残るのが 1 人だけの世帯は、平等割が最初の 5 年は半額、次の 3 年は 4 分の 1 引きになります (介護分を除く)。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              総所得金額等 (年・円)
              <input type="text" inputMode="decimal" value={nhiIncomeStr} onChange={(e) => setNhiIncomeStr(e.target.value)} style={{ ...inputStyle, width: 180 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              国保の加入者数 (人)
              <input type="text" inputMode="numeric" value={nhiMembersStr} onChange={(e) => setNhiMembersStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              うち 18 歳未満 (人)
              <input type="text" inputMode="numeric" value={nhiKidsStr} onChange={(e) => setNhiKidsStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              うち小学校に入る前 (人)
              <input type="text" inputMode="numeric" value={nhiPreschoolStr} onChange={(e) => setNhiPreschoolStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              65 歳以上の人の年金所得 (1 人目・円・任意)
              <input type="text" inputMode="decimal" value={nhiPension1Str} onChange={(e) => setNhiPension1Str(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              65 歳以上の人の年金所得 (2 人目・円・任意)
              <input type="text" inputMode="decimal" value={nhiPension2Str} onChange={(e) => setNhiPension2Str(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              給与・年金をもらう人の数 (人)
              <input type="text" inputMode="numeric" value={nhiEarnersStr} onChange={(e) => setNhiEarnersStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              後期高齢者医療へ移った家族 (人)
              <input type="text" inputMode="numeric" value={nhiFormerStr} onChange={(e) => setNhiFormerStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            {nhiAsksPhase && (
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                移ってからの期間
                <select data-tax-nhi-phase value={nhiPhase} onChange={(e) => setNhiPhase(e.target.value as NhiTransferPhase)} style={{ ...inputStyle, width: 180 }}>
                  <option value="first5">5 年目まで</option>
                  <option value="next3">6 年目から 8 年目</option>
                  <option value="over8">9 年目から</option>
                </select>
              </label>
            )}
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={nhiAge40} onChange={(e) => setNhiAge40(e.target.checked)} />
              40〜64 歳の人がいる (介護分)
            </label>
          </div>
          {'error' in nhi ? (
            <div data-tax-nhi-refused role="alert" style={{ fontSize: 12, color: 'var(--danger)' }}>
              {nhi.error} 保険料は計算していません。
            </div>
          ) : (
            <div data-tax-nhi>
              <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
                <Stat label="医療分" value={jpy(nhi.result.medical)} />
                <Stat label="後期高齢者支援金分" value={jpy(nhi.result.support)} />
                <Stat label="介護分 (40〜64 歳)" value={jpy(nhi.result.care)} />
                <Stat label="子ども・子育て支援金分" value={jpy(nhi.result.childSupport)} />
                <Stat label="低所得の世帯の軽減" value={nhi.result.reduction === 0 ? 'なし' : `${nhi.result.reduction}割`} />
                <Stat label="平等割の軽減" value={NHI_RELIEF_LABEL[nhi.result.householdRelief]} />
                <Stat label="国民健康保険料 (年額)" value={jpy(nhi.result.total)} positive />
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
                賦課基準額 {jpy(nhi.base)} (総所得金額等 − 基礎控除 {jpy(params['nhi.basicDeduction'])})。
                料率は<strong>令和8年度 特別区 (東京 23 区) の基準</strong>で、市区町村ごとに違います。
                設定の「数値パラメータ」の「国民健康保険」で自分の市区町村の料率に変えられます。
                軽減は 7 割 = 総所得金額等が {jpy(params['nhi.reductionBase'])} 以下、5 割 = {jpy(params['nhi.reductionBase'])} + {jpy(params['nhi.reductionFivePerMemberLimit'])} × 人数 以下、2 割 = {jpy(params['nhi.reductionBase'])} + {jpy(params['nhi.reductionTwoPerMemberLimit'])} × 人数 以下で判定します
                (給与・年金をもらう人が 2 人以上なら、2 人目から 1 人 {jpy(params['nhi.reductionEarnerAdd'])} を足す)。所得を申告していないと軽減されません。
                {nhi.result.householdRelief !== 'none' && !nhiHasHousehold && (
                  <span data-tax-nhi-no-household>
                    今の料率には平等割が無いので、平等割の軽減で額は変わりません。平等割のある市区町村なら、設定の「数値パラメータ」で額を入れてください。
                  </span>
                )}
                世帯主が変わると、平等割の軽減が途中で終わることがあります。
                ※ 会社都合などで辞めた人の軽減・産前産後の免除・会社の保険の扶養だった人の減免は入っていません。正確な額は市区町村に確認してください。
              </div>
            </div>
          )}
        </Section>

        <Section title="⑭ 国民年金保険料の試算 (自営業・フリーランスなど)" count={3}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            20〜59 歳で会社の厚生年金に入らない人 (第1号被保険者) が納める国民年金保険料です。
            月額 {jpy(params['nationalPension.monthly'])} (既定は令和8年度の額。設定の「数値パラメータ」の「国民年金」で変えられます) で、所得に関係なく同じ額です。
            所得が少ないときは免除・納付猶予を申請でき、一部免除の 1 か月の額は 10 円単位に丸めます。
            付加保険料 (月額 {jpy(params['nationalPension.additionalMonthly'])}) を足すと、将来の年金が増えます。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              免除の区分
              <select value={npExemption} onChange={(e) => setNpExemption(e.target.value as ExemptionLevel)} style={{ ...inputStyle, width: 220 }}>
                <option value="none">免除なし (全額を納める)</option>
                <option value="quarter">4分の1免除 (4分の3を納める)</option>
                <option value="half">半額免除 (半分を納める)</option>
                <option value="threeQuarter">4分の3免除 (4分の1を納める)</option>
                <option value="full">全額免除</option>
                <option value="studentOrDeferral">学生納付特例・納付猶予</option>
              </select>
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              納める月数 (か月)
              <input type="text" inputMode="numeric" value={npMonthsStr} onChange={(e) => setNpMonthsStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={npAdditional} onChange={(e) => setNpAdditional(e.target.checked)} />
              付加保険料も納める
            </label>
          </div>
          {'error' in np ? (
            <div data-tax-np-refused role="alert" style={{ fontSize: 12, color: 'var(--danger)' }}>
              {np.error} 保険料は計算していません。
            </div>
          ) : (
            <div data-tax-np>
              <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
                <Stat label="定額保険料" value={jpy(np.result.basePremium)} />
                <Stat label="付加保険料" value={jpy(np.result.additionalPremium)} />
                <Stat label="国民年金保険料 (合計)" value={jpy(np.result.total)} positive />
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
                1 か月 {jpy(np.result.basePremium / np.result.months)} × {np.result.months} か月。
                全額免除・学生納付特例・納付猶予の期間は、後から 10 年以内なら追納できます (追納すると年金額に反映)。
                国民年金基金に入っている人は付加保険料を納められません。※ 上の額は毎月納めた場合です (まとめ払いの割引は下の表)。正確な額は日本年金機構に確認してください。
              </div>
              {npExemption === 'none' && (
                <div data-tax-np-prepay style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 12, color: 'var(--text)', fontWeight: 600, marginBottom: 4 }}>
                    まとめて納めると安くなります (前納・令和8年度・日本年金機構の公表額)
                  </div>
                  {params['nationalPension.monthly'] !== NATIONAL_PENSION_MONTHLY && (
                    <div style={{ fontSize: 11, color: 'var(--warning)', marginBottom: 4 }}>
                      月額を設定で {jpy(params['nationalPension.monthly'])} に変えています。この表は令和8年度の月額 {jpy(NATIONAL_PENSION_MONTHLY)} での公表額です。
                    </div>
                  )}
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ fontSize: 12, borderCollapse: 'collapse' }}>
                      <thead>
                        <tr>
                          <th style={{ textAlign: 'left', padding: '2px 8px' }}>期間</th>
                          <th style={{ textAlign: 'left', padding: '2px 8px' }}>納め方</th>
                          <th style={{ textAlign: 'right', padding: '2px 8px' }}>前納額</th>
                          <th style={{ textAlign: 'right', padding: '2px 8px' }}>割引額</th>
                        </tr>
                      </thead>
                      <tbody>
                        {NATIONAL_PENSION_PREPAY_R8.map((r) => (
                          <tr key={`${r.period}-${r.method}`} data-tax-np-prepay-row>
                            <td style={{ padding: '2px 8px' }}>{r.period}</td>
                            <td style={{ padding: '2px 8px' }}>{r.method}</td>
                            <td style={{ padding: '2px 8px', textAlign: 'right' }}>{jpy(r.prepaid)}</td>
                            <td style={{ padding: '2px 8px', textAlign: 'right' }}>{jpy(r.discount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.6 }}>
                    口座振替で当月末に引き落とす「早割」は毎月 {jpy(NATIONAL_PENSION_EARLY_DEBIT_DISCOUNT)} 安くなります。
                    2 年前納は令和9年度の月額 ({jpy(NATIONAL_PENSION_MONTHLY_R9)}) で数えた合計と比べた割引です。申し込みの期限は日本年金機構の案内を確かめてください。
                  </div>
                </div>
              )}
            </div>
          )}
        </Section>

        <Section title="⑮ 社会保険料・厚生年金の試算 (会社員・役員)" count={5}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            会社に勤める人・会社の役員の社会保険料 (年額) を、<strong>本人負担</strong>と<strong>会社負担</strong>に分けて出します。
            厚生年金・健康保険 (40〜64 歳は介護保険を上乗せ)・子ども・子育て支援金は、月給を等級表に当てた「標準報酬月額」と、賞与の「標準賞与額」に料率を掛け、本人と会社が半分ずつ負担します。
            雇用保険は本人と会社で率が違い、労災保険・子ども・子育て拠出金・一般拠出金は会社だけが負担します。
            役員は雇用保険と労災保険に入りません。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              月給 (報酬月額・円)
              <input type="text" inputMode="decimal" value={siMonthlyStr} onChange={(e) => setSiMonthlyStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              賞与 (1 回・円)
              <input type="text" inputMode="decimal" value={siBonusStr} onChange={(e) => setSiBonusStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              賞与の回数 (年・回)
              <input type="text" inputMode="numeric" value={siBonusCountStr} onChange={(e) => setSiBonusCountStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={siCare} onChange={(e) => setSiCare(e.target.checked)} />
              40〜64 歳 (介護保険)
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={siOfficer} onChange={(e) => setSiOfficer(e.target.checked)} />
              役員 (雇用保険・労災保険なし)
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              労災保険の業種
              <select value={siIndustry} onChange={(e) => setSiIndustry(e.target.value)} style={{ ...inputStyle, width: 260 }}>
                {WORKERS_ACCIDENT_INDUSTRIES.map((i) => (
                  <option key={i.key} value={i.key}>
                    {i.label} (1000 分の {i.perMille})
                  </option>
                ))}
                <option value="custom">その他 (率を入れる)</option>
              </select>
            </label>
            {siIndustry === 'custom' && (
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                労災保険率 (1000 分の)
                <input type="text" inputMode="decimal" value={siWaCustomStr} onChange={(e) => setSiWaCustomStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
              </label>
            )}
          </div>
          {'error' in siSplit ? (
            <div data-tax-si-refused role="alert" style={{ fontSize: 12, color: 'var(--danger)' }}>
              {siSplit.error} 保険料は計算していません。
            </div>
          ) : (
            <div data-tax-si>
              <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
                <Stat label="厚生年金保険料 (本人+会社)" value={jpy(siSplit.result.employee.pension + siSplit.result.employer.pension)} />
                <Stat label="本人負担 (年額)" value={jpy(siSplit.result.employee.total)} />
                <Stat label="会社負担 (年額)" value={jpy(siSplit.result.employer.total)} />
                <Stat label="社会保険料の合計 (年額)" value={jpy(siSplit.result.total)} positive />
              </div>
              <table data-tax-si-table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, marginTop: 12 }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left', padding: '4px 6px', borderBottom: '1px solid var(--border)' }}>項目</th>
                    <th style={{ textAlign: 'right', padding: '4px 6px', borderBottom: '1px solid var(--border)' }}>本人負担</th>
                    <th style={{ textAlign: 'right', padding: '4px 6px', borderBottom: '1px solid var(--border)' }}>会社負担</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['厚生年金', siSplit.result.employee.pension, siSplit.result.employer.pension],
                      [siCare ? '健康保険 (介護を含む)' : '健康保険', siSplit.result.employee.health, siSplit.result.employer.health],
                      ['子ども・子育て支援金', siSplit.result.employee.childSupport, siSplit.result.employer.childSupport],
                      ['雇用保険', siSplit.result.employee.employment, siSplit.result.employer.employment],
                      ['労災保険', 0, siSplit.result.employer.workersAccident],
                      ['子ども・子育て拠出金', 0, siSplit.result.employer.childCare],
                      ['一般拠出金 (石綿)', 0, siSplit.result.employer.asbestosLevy],
                      ['合計', siSplit.result.employee.total, siSplit.result.employer.total],
                    ] as const
                  ).map(([label, mine, company]) => (
                    <tr key={label} data-tax-si-row={label}>
                      <td style={{ padding: '4px 6px', borderBottom: '1px solid var(--border)' }}>{label}</td>
                      <td style={{ padding: '4px 6px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>{jpy(mine)}</td>
                      <td style={{ padding: '4px 6px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>{jpy(company)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
                本人負担の料率は 厚生年金 {displayValue('socialInsurance.pensionRate', siRates.pensionRate)}%・健康保険 {displayValue('socialInsurance.healthRate', siRates.healthRate)}%
                (介護 +{displayValue('socialInsurance.careRate', siRates.careRate)}%)・子ども・子育て支援金 {displayValue('socialInsurance.childSupportRate', siRates.childSupportRate)}%・雇用保険 {displayValue('socialInsurance.employmentRate', siRates.employmentRate)}%
                (設定の「数値パラメータ」の「社会保険」で変えられます。既定は令和8年度・協会けんぽ全国平均)。
                会社だけの率は 雇用保険 {displayValue('socialInsurance.employerEmploymentRate', siEmployerRates.employmentEmployerRate)}%・労災保険 1000 分の {siSplit.perMille} (選んだ業種の率。令和6年4月改定・令和8年度も同じ率。メリット制で増減する事業所もあります)・
                子ども・子育て拠出金 {displayValue('socialInsurance.childCareContributionRate', siEmployerRates.childCareContributionRate)}%・一般拠出金 {displayValue('socialInsurance.asbestosLevyRate', siEmployerRates.asbestosLevyRate)}% (どれも設定 › 数値パラメータ「社会保険」で変えられます)。
                厚生年金は標準報酬月額 {jpy(PENSION_MONTHLY_CAP)}・賞与 1 回 {jpy(siRates.pensionBonusCapPerPayment)}、健康保険は標準報酬月額 {jpy(HEALTH_MONTHLY_CAP)}・賞与 年 {jpy(siRates.healthBonusCapAnnual)} で頭打ちします。
                ※ 健康保険の料率は都道府県で違います。正確な額は給与明細・日本年金機構・協会けんぽに確認してください。
              </div>
            </div>
          )}
        </Section>

        <Section title="⑯ 傷病手当金の試算 (会社員・役員の健康保険)" count={4}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            業務の外の病気やけがで働けず給与が出ないとき、健康保険から出るお金です (国民健康保険には原則としてありません)。
            1 日あたり = 直近 12 か月の標準報酬月額の平均 ÷ 30 (10 円未満四捨五入) × 2/3 (1 円未満四捨五入)。
            連続して {SICKNESS_WAITING_DAYS} 日休んだ後、4 日目から出ます。休んだ日に給与が出ていれば、その差だけが出ます。
            支給開始日から通算して 1 年 6 か月まで受けられます。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              休む前の月給 (報酬月額・円)
              <input type="text" inputMode="decimal" value={sickMonthlyStr} onChange={(e) => setSickMonthlyStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              連続して休んだ日数 (日)
              <input type="text" inputMode="numeric" value={sickDaysStr} onChange={(e) => setSickDaysStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              休んだ日に出た給与 (1 日・円)
              <input type="text" inputMode="decimal" value={sickPayStr} onChange={(e) => setSickPayStr(e.target.value)} style={{ ...inputStyle, width: 140 }} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={sickShort} onChange={(e) => setSickShort(e.target.checked)} />
              加入して 12 か月未満
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              支給開始日 (休んで 4 日目・任意)
              <input type="date" value={sickStart} onChange={(e) => setSickStart(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              同じ病気・けがですでに受けた日数 (日)
              <input type="text" inputMode="numeric" value={sickUsedStr} onChange={(e) => setSickUsedStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              健康保険組合の上乗せ: 合わせて標準報酬日額の何 % (任意)
              <input type="text" inputMode="decimal" value={sickTopUpStr} onChange={(e) => setSickTopUpStr(e.target.value)} style={{ ...inputStyle, width: 120 }} />
            </label>
          </div>
          {'error' in sick ? (
            <div data-tax-sick-refused role="alert" style={{ fontSize: 12, color: 'var(--danger)' }}>
              {sick.error} 傷病手当金は計算していません。
            </div>
          ) : (
            <div data-tax-sick>
              <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
                <Stat label="標準報酬日額" value={jpy(sick.result.standardDaily)} />
                <Stat label="1 日あたりの支給額" value={jpy(sick.result.payablePerDay)} />
                <Stat label="支給する日数" value={`${sick.result.paidDays} 日`} />
                <Stat label="傷病手当金 (合計)" value={jpy(sick.result.total)} positive />
              </div>
              {sick.topUp !== null && (
                <div data-tax-sick-topup style={{ marginTop: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
                    <Stat label="組合の上乗せ (1 日)" value={jpy(sick.topUp.perDay)} />
                    <Stat label="組合の上乗せ (合計)" value={jpy(sick.topUp.total)} />
                    <Stat label="上乗せ込みの合計" value={jpy(sick.result.total + sick.topUp.total)} positive />
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
                    {sick.topUp.perDay === 0 && '入れた率では、傷病手当金の額を上回る分がありません (法定の額は標準報酬日額の約 66.7% です)。'}
                    {TOP_UP_NOTE}
                  </div>
                </div>
              )}
              <div data-tax-sick-limit style={{ fontSize: 12, color: 'var(--text)', marginTop: 8, lineHeight: 1.6 }}>
                {sick.limit === null
                  ? '支給開始日を入れると、通算 1 年 6 か月の上限 (日数) で止めて計算します。'
                  : `通算 1 年 6 か月の上限は ${sick.limit.periodDays} 日です (支給開始日から暦で数えた日数)。残りは ${sick.limit.remaining} 日です。`}
                {sick.result.overLimitDays > 0 && ` 上限を超える ${sick.result.overLimitDays} 日分は支給されません。`}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
                月給を健康保険の等級表に当てた標準報酬月額 {jpy(sick.result.baseMonthly)} で計算しています (直近 12 か月同じ月給だった場合)。
                加入して 12 か月未満なら、全被保険者の平均 {jpy(params['sickness.shortTenureCap'])} (協会けんぽ・支給開始日が令和7年4月1日以降) と比べて低いほうを使います
                (設定の「数値パラメータ」の「傷病手当金」で変えられます)。
                ※ 健康保険組合に独自の上乗せがあれば、上の「健康保険組合の上乗せ」に率を入れると足して計算します (1 年 6 か月より後に続く延長の上乗せは入っていません)。
                支給の可否と額は加入している健康保険が決めます。
              </div>
            </div>
          )}
        </Section>

        <Section title="⑯-2 出産手当金の試算 (会社員・役員の健康保険)" count={4}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            出産のために会社を休み給与が出ないとき、健康保険から出るお金です (国民健康保険には原則としてありません)。
            1 日あたりの額は傷病手当金と同じ計算です (直近 12 か月の標準報酬月額の平均 ÷ 30 × 2/3)。
            出産日 (予定日より後に生まれたら予定日) 以前 {MATERNITY_PRENATAL_DAYS} 日 (多胎妊娠は {MATERNITY_PRENATAL_DAYS_MULTIPLE} 日) から、
            出産の翌日以後 {MATERNITY_POSTNATAL_DAYS} 日目までが対象です。予定日より遅れた日数も出ます。休んだ日に給与が出ていれば、その差だけが出ます。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              休む前の月給 (報酬月額・円)
              <input type="text" inputMode="decimal" value={matMonthlyStr} onChange={(e) => setMatMonthlyStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              予定日より遅れた日数 (日)
              <input type="text" inputMode="numeric" value={matLateStr} onChange={(e) => setMatLateStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              休んだ日に出た給与 (1 日・円)
              <input type="text" inputMode="decimal" value={matPayStr} onChange={(e) => setMatPayStr(e.target.value)} style={{ ...inputStyle, width: 140 }} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={matMultiple} onChange={(e) => setMatMultiple(e.target.checked)} />
              多胎妊娠 (双子など)
            </label>
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={matShort} onChange={(e) => setMatShort(e.target.checked)} />
              加入して 12 か月未満
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              出産予定日 (任意)
              <input type="date" value={matDue} onChange={(e) => setMatDue(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              出産日 (任意)
              <input type="date" value={matBirth} onChange={(e) => setMatBirth(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              産前に休み始めた日 (任意)
              <input type="date" value={matLeave} onChange={(e) => setMatLeave(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              産後に復帰した日 (任意)
              <input type="date" value={matReturn} onChange={(e) => setMatReturn(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              途中で出勤した日数 (日)
              <input type="text" inputMode="numeric" value={matWorkedStr} onChange={(e) => setMatWorkedStr(e.target.value)} style={{ ...inputStyle, width: 100 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              健康保険組合の上乗せ: 合わせて標準報酬日額の何 % (任意)
              <input type="text" inputMode="decimal" value={matTopUpStr} onChange={(e) => setMatTopUpStr(e.target.value)} style={{ ...inputStyle, width: 120 }} />
            </label>
          </div>
          {'error' in mat ? (
            <div data-tax-maternity-refused role="alert" style={{ fontSize: 12, color: 'var(--danger)' }}>
              {mat.error} 出産手当金は計算していません。
            </div>
          ) : (
            <div data-tax-maternity>
              <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
                <Stat label="標準報酬日額" value={jpy(mat.result.standardDaily)} />
                <Stat label="1 日あたりの支給額" value={jpy(mat.result.payablePerDay)} />
                <Stat label="支給する日数" value={`${mat.result.paidDays} 日 (産前 ${mat.result.prenatalDays} 日・産後 ${mat.result.postnatalDays} 日${mat.result.workedDays > 0 ? `・出勤した ${mat.result.workedDays} 日を引く` : ''})`} />
                <Stat label="出産手当金 (合計)" value={jpy(mat.result.total)} positive />
              </div>
              {mat.topUp !== null && (
                <div data-tax-maternity-topup style={{ marginTop: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
                    <Stat label="組合の上乗せ (1 日)" value={jpy(mat.topUp.perDay)} />
                    <Stat label="組合の上乗せ (合計)" value={jpy(mat.topUp.total)} />
                    <Stat label="上乗せ込みの合計" value={jpy(mat.result.total + mat.topUp.total)} positive />
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
                    {mat.topUp.perDay === 0 && '入れた率では、出産手当金の額を上回る分がありません (法定の額は標準報酬日額の約 66.7% です)。'}
                    {TOP_UP_NOTE}
                  </div>
                </div>
              )}
              <div data-tax-maternity-dates style={{ fontSize: 12, color: 'var(--text)', marginTop: 8, lineHeight: 1.6 }}>
                {mat.plan === null
                  ? '出産予定日を入れると、日付から遅れた日数と産前に休んだ日数を数えます。'
                  : `日付から数えました: 産前の期間は ${mat.plan.windowStart} から ${mat.plan.windowEnd} まで (${mat.plan.windowDays} 日・予定日より遅れた ${mat.plan.lateDays} 日を含む)。そのうち休んだのは ${mat.plan.offDays} 日です。`}
              </div>
              {mat.result.postnatalDays < MATERNITY_POSTNATAL_DAYS && (
                <div data-tax-maternity-return style={{ fontSize: 12, color: 'var(--text)', marginTop: 8, lineHeight: 1.6 }}>
                  産後は復帰の前日までの {mat.result.postnatalDays} 日で計算しました。
                  {mat.result.postnatalDays < MATERNITY_NO_WORK_DAYS
                    ? `会社に雇われている人は、産後 ${MATERNITY_NO_WORK_DAYS / 7} 週間は本人が望んでも働けません (労働基準法65条)。復帰した日を確かめてください。`
                    : `会社に雇われている人が産後 ${MATERNITY_POSTNATAL_DAYS / 7} 週間より前に働くには、本人の希望と、支障がないという医師の判断が要ります (労働基準法65条)。`}
                </div>
              )}
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
                月給を健康保険の等級表に当てた標準報酬月額 {jpy(mat.result.baseMonthly)} で計算しています (直近 12 か月同じ月給だった場合)。
                実際に休んだ日だけが対象です。早く復帰した日や途中で出勤した日は上の欄に入れてください (空ならずっと休んだものとして数えます)。
                加入して 12 か月未満なら、全被保険者の平均 {jpy(params['sickness.shortTenureCap'])} と比べて低いほうを使います
                (設定の「数値パラメータ」の「傷病手当金」で変えられます)。
                ※ 概算です。支給の可否と額は加入している健康保険 (協会けんぽ・健康保険組合) が決めます。
              </div>
            </div>
          )}
        </Section>

        <Section title="⑰ 社会保険料を誰が払うか (会社負担 / 個人負担 / 個人事業者負担)" count={3}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            上の ⑬ ⑭ ⑮ の入力で計算した社会保険料を、払う人ごとに分けて並べます。ボタンで切り替えてください。
            会社員・役員は、会社と本人が半分ずつ払う物が多く、個人事業者は国民健康保険と国民年金を自分で全額払います。
          </div>
          <div role="group" aria-label="払う人" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {burdens.map((b) => (
              <button
                key={b.key}
                type="button"
                data-tax-burden-tab={b.key}
                aria-pressed={burdenKey === b.key}
                onClick={() => setBurdenKey(b.key)}
                className={burdenKey === b.key ? 'primary' : 'soft'}
                style={{ minHeight: 32 }}
              >
                {b.title}
              </button>
            ))}
          </div>
          <div data-tax-burden-totals style={{ display: 'grid', gridTemplateColumns: wrapColumns(3, 160), gap: 12, marginBottom: 12 }}>
            {burdens.map((b) => (
              <Stat key={b.key} label={`${b.title} (年額)`} value={b.ok ? jpy(b.total) : '計算していません'} positive={burdenKey === b.key} />
            ))}
          </div>
          {burdens
            .filter((b) => b.key === burdenKey)
            .map((b) =>
              b.ok ? (
                <div key={b.key} data-tax-burden={b.key}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'left', padding: '4px 6px', borderBottom: '1px solid var(--border)' }}>{b.title} の内訳</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px', borderBottom: '1px solid var(--border)' }}>年額</th>
                      </tr>
                    </thead>
                    <tbody>
                      {b.rows.map((r) => (
                        <tr key={r.label} data-tax-burden-row={r.label}>
                          <td style={{ padding: '4px 6px', borderBottom: '1px solid var(--border)' }}>{r.label}</td>
                          <td style={{ padding: '4px 6px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>{jpy(r.amount)}</td>
                        </tr>
                      ))}
                      <tr data-tax-burden-row="合計">
                        <td style={{ padding: '4px 6px', fontWeight: 700 }}>合計 (月あたり {jpy(b.monthly)})</td>
                        <td style={{ padding: '4px 6px', textAlign: 'right', fontWeight: 700 }}>{jpy(b.total)}</td>
                      </tr>
                    </tbody>
                  </table>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>{b.note}</div>
                </div>
              ) : (
                <div key={b.key} data-tax-burden-refused={b.key} role="alert" style={{ fontSize: 12, color: 'var(--danger)' }}>
                  {b.reason}
                </div>
              ),
            )}
        </Section>
      </div>

      <div data-tax-panel="consumption" hidden={taxView !== 'consumption'}>
        <Section title="消費税の計算" count={1}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
            <label style={{ fontSize: 12, color: 'var(--text-mute)' }}>税抜金額 (円)</label>
            <input
              type="text"
              inputMode="decimal"
              value={netStr}
              onChange={(e) => setNetStr(e.target.value)}
              placeholder="例: 10,000"
              style={inputStyle}
            />
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={reduced} onChange={(e) => setReduced(e.target.checked)} />
              軽減税率 ({displayValue('tax.consumptionReducedRate', reducedRate)}%)
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
            <Stat label={`消費税 (${consumptionRatePct}%)`} value={jpy(consumptionTax)} />
            <Stat label="税込合計" value={jpy(netAmount + consumptionTax)} />
          </div>
        </Section>

        <Section title="⑩ 消費税の納付方式の比較 (本則 / 簡易 / 2割特例 / 3割特例)" count={4}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            消費税の課税事業者は<strong>本則課税・簡易課税・2割特例</strong>から納付方式を選べます。
            簡易課税は基準期間の課税売上{jpy(bizParams.simplifiedEligibilityThreshold)}以下、2割特例はインボイス登録した免税事業者向けの経過措置
            ({formatDate(TWENTY_PERCENT_MEASURE_END, { era: 'wareki' })}を含む課税期間まで) です。
            その後、個人事業者は<strong>3割特例</strong>（{thirtyYears}・納付税額 = 売上税額 × {Math.round(bizParams.thirtyPercentRate * 100)}%・令和8年度税制改正）を選べます。法人に後継の措置はありません。
            事業形態は下の切替（節税制度カタログと共通）: 現在 <strong>{entity === 'corporation' ? '法人' : '個人事業主'}</strong>。
            ※ 概算試算であり、適用要件・端数処理の細部は反映しません。確定申告は税理士・国税庁でご確認ください。
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            {(['sole-proprietor', 'corporation'] as const).map((e) => (
              <button
                key={`ct-kind-${e}`}
                type="button"
                onClick={() => setEntity(e)}
                aria-pressed={entity === e}
                style={{
                  padding: '4px 12px',
                  borderRadius: 999,
                  border: '1px solid var(--border)',
                  background: entity === e ? 'var(--accent)' : 'var(--bg-elev)',
                  color: entity === e ? 'var(--on-accent)' : 'var(--text)',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {e === 'corporation' ? '法人' : '個人事業主'}
              </button>
            ))}
          </div>
          <div data-tax-ct-saved style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
            <span>⑩ と ⑩-3 の入力はこの端末に残ります（外へは送りません）。</span>
            <button type="button" data-tax-ct-clear onClick={clearCtInputs}>
              入力を消す
            </button>
          </div>
          {ctSaveNote !== null && (
            <div data-tax-ct-save-note role="alert" style={{ fontSize: 11, color: 'var(--danger)', marginBottom: 8 }}>
              ⚠️ {ctSaveNote}
            </div>
          )}
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              課税売上 標準10% (税抜・年・円)
              <input type="text" inputMode="decimal" value={ctSalesStr} onChange={(e) => setCtSalesStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              課税売上 軽減8% (税抜・年・円)
              <input type="text" inputMode="decimal" value={ctReducedSalesStr} onChange={(e) => setCtReducedSalesStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              課税仕入 (税抜・円・本則用)
              <input type="text" inputMode="decimal" value={ctPurchaseStr} onChange={(e) => setCtPurchaseStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              うち 軽減8% の仕入 (税抜・円)
              <input id="tax-ct-reduced-purchases" type="text" inputMode="decimal" value={ctReducedPurchaseStr} onChange={(e) => setCtReducedPurchaseStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              うち インボイスの無い仕入 (税抜・円)
              <input id="tax-ct-uninvoiced" type="text" inputMode="decimal" value={ctUninvoicedStr} onChange={(e) => setCtUninvoicedStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              インボイスの無い仕入で引ける割合
              <select id="tax-ct-uninvoiced-rate" value={ctUninvoicedRateKey} onChange={(e) => setCtUninvoicedRateKey(e.target.value)} style={{ ...inputStyle, width: 200 }}>
                {invoiceRateOptions().map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              事業区分 (簡易課税)
              <select value={ctBizType} onChange={(e) => setCtBizType(e.target.value as SimplifiedBusinessType)} style={{ ...inputStyle, width: 200 }}>
                <option value="wholesale">第1種 卸売業 (90%)</option>
                <option value="retail">第2種 小売業 (80%)</option>
                <option value="manufacturing">第3種 製造業・建設業 (70%)</option>
                <option value="other">第4種 その他・飲食店 (60%)</option>
                <option value="service">第5種 サービス業 (50%)</option>
                <option value="real-estate">第6種 不動産業 (40%)</option>
              </select>
            </label>
          </div>
          {ctTenIssues.length > 0 && (
            <div data-tax-ct-issues role="alert" style={{ fontSize: 12, color: 'var(--danger)', marginBottom: 12, lineHeight: 1.6 }}>
              {ctTenIssues.map((t) => (
                <div key={t}>⚠️ {t}</div>
              ))}
            </div>
          )}
          <div data-tax-ct-standard-breakdown style={{ fontSize: 12, color: 'var(--text)', marginBottom: 12, lineHeight: 1.7 }}>
            本則課税: 売上の消費税 {jpy(ctTenStandard.salesTax)} − 引ける仕入の消費税 {jpy(ctTenStandard.inputCredit)}
            {ctTenStandard.uninvoicedLostCredit > 0 && (
              <div data-tax-ct-uninvoiced-lost style={{ fontSize: 11, color: 'var(--text-mute)' }}>
                ※ インボイスの無い仕入のため引けない消費税 {jpy(ctTenStandard.uninvoicedLostCredit)}（引ける割合 {Math.round(ctUninvoicedRate * 100)}%）を除いています。
              </div>
            )}
          </div>
          <div
            style={{
              border: '1px solid var(--border)',
              borderLeft: '3px solid var(--success)',
              borderRadius: 6,
              padding: '8px 12px',
              marginBottom: 12,
              fontSize: 13,
              color: 'var(--text)',
            }}
          >
            ✅ 最も納付が少ない方式: <strong>{ctMethodLabel[consumptionMethods.best]}</strong>
            （納付 {jpy(consumptionMethods.bestAmount)}）
            {ctUnavailable.length > 0 && (
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>
                ※ 選べない方式は比較から外しています: {ctUnavailable.join(' / ')}
              </div>
            )}
            {ctExempt && (
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>
                ※ 課税売上が{jpy(bizParams.exemptionThreshold)}以下です。基準期間で同水準なら原則<strong>免税事業者</strong>（インボイス登録時を除く）。
              </div>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(4, 150), gap: 12 }}>
            <Stat label="本則課税" value={jpy(consumptionMethods.standard)} positive={consumptionMethods.best === 'standard'} />
            <Stat label="簡易課税" value={jpy(consumptionMethods.simplified)} positive={consumptionMethods.best === 'simplified'} />
            <Stat label="2割特例" value={jpy(consumptionMethods.twentyPercent)} positive={consumptionMethods.best === 'twenty-percent'} />
            <Stat label="3割特例" value={jpy(consumptionMethods.thirtyPercent)} positive={consumptionMethods.best === 'thirty-percent'} />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 12, lineHeight: 1.6 }}>
            ※ ここの<strong>本則課税</strong>は課税仕入れの消費税を<strong>全額引ける</strong>前提の額です（軽減8%の仕入とインボイスの無い仕入は数えています）。
            住宅家賃・利子・保険料などの<strong>非課税売上</strong>があると全額は引けず、実際の納付はこれより多くなります。
            按分した額は <strong>⑩-3</strong> で確認してください。
          </div>
        </Section>

        <Section title="⑩-3 本則課税の仕入控除税額 (全額控除 / 個別対応 / 一括比例配分)" count={3}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            上の ⑩ の「本則課税」は<strong>課税仕入れの消費税を全額引ける</strong>前提の概算です。全額引けるのは
            <strong>課税売上割合 {Math.round(bizParams.fullCreditRatioThreshold * 100)}% 以上</strong>かつ
            <strong>課税売上高 {jpy(bizParams.fullCreditSalesThreshold)} 以下</strong>のときだけで、住宅家賃・利子・保険料・医療・教育のような
            <strong>非課税売上</strong>があると按分が必要です。按分せずに全額を引くと<strong>納付が過少に出ます</strong>。
            ここでは実際の 2 方式（個別対応方式・一括比例配分方式）で計算します。売上 (標準/軽減) は ⑩ の入力を使います。
            ※ 概算試算です。課税売上割合に準ずる割合の承認・調整対象固定資産の調整等は反映しません。
            <br />
            ※ <strong>免税事業者等（インボイス登録の無い相手）からの課税仕入れ</strong>は、経過措置で
            <strong>{invoiceTransitionCurrentLabel()}</strong>しか控除できません（{invoiceTransitionScheduleLabel()}と段階縮小・同一先からの仕入れは年1億円まで）。
            ここでは <strong>⑩ の「うち インボイスの無い仕入」と引ける割合</strong>を使い、⑩ の課税仕入に対する割合で下の 3 区分へ同じように割り振ります（軽減8%の仕入も同じ）。
            課税期間が経過措置の段をまたぐときは、1 つの割合で概算しています。
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              非課税売上 (税抜・年・円)
              <input type="text" inputMode="decimal" value={ctExemptSalesStr} onChange={(e) => setCtExemptSalesStr(e.target.value)} style={{ ...inputStyle, width: 150 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              免税売上・輸出等 (税抜・年・円)
              <input type="text" inputMode="decimal" value={ctExportSalesStr} onChange={(e) => setCtExportSalesStr(e.target.value)} style={{ ...inputStyle, width: 150 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              課税売上にのみ要する仕入 (円)
              <input type="text" inputMode="decimal" value={icTaxableOnlyStr} onChange={(e) => setIcTaxableOnlyStr(e.target.value)} style={{ ...inputStyle, width: 150 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              非課税売上にのみ要する仕入 (円)
              <input type="text" inputMode="decimal" value={icExemptOnlyStr} onChange={(e) => setIcExemptOnlyStr(e.target.value)} style={{ ...inputStyle, width: 150 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              共通して要する仕入 (円)
              <input type="text" inputMode="decimal" value={icCommonStr} onChange={(e) => setIcCommonStr(e.target.value)} style={{ ...inputStyle, width: 150 }} />
            </label>
          </div>
          <div
            style={{
              border: '1px solid var(--border)',
              borderLeft: `3px solid ${inputCredit.compare.fullyDeductible ? 'var(--success)' : '#e8a33d'}`,
              borderRadius: 6,
              padding: '8px 12px',
              marginBottom: 12,
              fontSize: 13,
              color: 'var(--text)',
            }}
          >
            課税売上割合 <strong>{(inputCredit.compare.ratio * 100).toFixed(2)}%</strong>
            （課税＋免税 {jpy(inputCredit.taxableAndExport)} ÷ 総売上 {jpy(inputCredit.taxableAndExport + num(ctExemptSalesStr))}）
            {inputCredit.compare.fullyDeductible ? (
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>
                ✅ 全額控除の要件を満たします。按分は不要で、⑩ の本則課税の額がそのまま使えます。
              </div>
            ) : (
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>
                ⚠️ 全額控除の要件を満たしません（割合 {Math.round(bizParams.fullCreditRatioThreshold * 100)}% 未満、または課税売上高 {jpy(bizParams.fullCreditSalesThreshold)} 超）。
                下の 2 方式のいずれかで按分します。控除が多い方が有利です:{' '}
                <strong>{inputCredit.compare.better === 'itemized' ? '個別対応方式' : '一括比例配分方式'}</strong>
              </div>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
            <Stat
              label="個別対応方式 — 控除税額"
              value={jpy(inputCredit.compare.itemized)}
              positive={!inputCredit.compare.fullyDeductible && inputCredit.compare.better === 'itemized'}
            />
            <Stat
              label="一括比例配分方式 — 控除税額"
              value={jpy(inputCredit.compare.proportional)}
              positive={!inputCredit.compare.fullyDeductible && inputCredit.compare.better === 'proportional'}
            />
            <Stat label="個別対応方式 — 納付税額" value={jpy(inputCredit.itemized.payable)} />
            <Stat label="一括比例配分方式 — 納付税額" value={jpy(inputCredit.proportional.payable)} />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 12, lineHeight: 1.6 }}>
            <strong>個別対応方式</strong>: 控除税額 ＝ 課税売上対応分 ＋ 共通対応分 × 課税売上割合。仕入れを 3 区分に分ける手間がかかります。<br />
            <strong>一括比例配分方式</strong>: 控除税額 ＝ 課税仕入れ等の税額 × 課税売上割合。区分は不要ですが、
            <strong>選択したら 2 年間は継続適用</strong>が必要です（消費税法 §30⑤）。翌期の見込みも含めて選んでください。<br />
            売上に係る消費税額 {jpy(inputCredit.itemized.salesTax)} ／ 課税仕入れ等の税額（按分前）{jpy(inputCredit.itemized.inputTaxTotal)}。
            納付税額が負のときは還付見込みです。
          </div>
        </Section>

      </div>

      {/* ⑩-2 は 2026-12-15 に消費税の面から分けた (面がスマホで約 3.7 画面分あり、その 4 割 (約 1.5 画面) がこの欄だった)。
          入力は消費税の面の ⑩ と共有する (どの面も描いたままなので、切り替えても値は残る)。 */}
      <div data-tax-panel="consumption-refund" hidden={taxView !== 'consumption-refund'}>
        <Section title="⑩-2 納付/還付の金額と時期 (税率 0%〜50%)" count={4}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
            消費税率を <strong>0%〜50%</strong> の範囲で動かし、年税額（国税＋地方消費税）、中間申告の回数と各回の納付額・期限、
            確定申告のときに実際に動く金額（納付か還付か）と、その期限・還付の入金目安を出します。
            金額は <strong>国税は100円未満切捨て</strong>（国税通則法119条1項）、<strong>地方消費税は「切捨て後の国税額」× 22/78</strong> で計算します。
            売上・仕入・事業区分は「消費税」の面の ⑩ の入力を使います（インボイスの無い仕入は、⑩ の割合で引けない分を除いた額で数えます）。
          </div>

          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              事業者の区分
              <select value={csFiler} onChange={(e) => setCsFiler(e.target.value as 'individual' | 'corporate')} style={{ ...inputStyle, width: 150 }}>
                <option value="individual">個人事業者</option>
                <option value="corporate">法人</option>
              </select>
            </label>
            {csFiler === 'corporate' && (
              <GuardedNumber spec={CS_PERIOD_SPECS.endMonth} value={csEndMonth} onChange={setCsEndMonth} width={110} />
            )}
            {/* **⛔ の間は期限の判定を出さない** (`CS_PERIOD_SPECS` —— パス 493l)。読めない値・空欄は
                `num()` で 0 になり、範囲外と小数は丸めずに渡すので、どれも `isRepresentableFiscalPeriod` が
                期限を断る。欄の文は「0 年 として計算されています」ではなくその断りを述べる
                (下の `data-cs-period-unrepresentable`)。 */}
            <GuardedNumber spec={CS_PERIOD_SPECS.endYear} value={csEndYear} onChange={setCsEndYear} width={150} />
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              納付方式
              <select value={csMethod} onChange={(e) => setCsMethod(e.target.value as typeof csMethod)} style={{ ...inputStyle, width: 170 }}>
                <option value="standard">本則課税</option>
                <option value="simplified">簡易課税</option>
                <option value="twenty-percent">2割特例</option>
                <option value="thirty-percent">3割特例</option>
              </select>
            </label>
            <GuardedNumber
              spec={{ label: '前課税期間の確定消費税額（国税分・円）', kind: 'money', allowZero: true }}
              value={csPriorStr}
              onChange={setCsPriorStr}
              width={200}
            />
            {csFiler === 'corporate' && (
              <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4, paddingBottom: 6 }}>
                <input type="checkbox" checked={csExtended} onChange={(e) => setCsExtended(e.target.checked)} />
                申告期限延長の特例あり
              </label>
            )}
            <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4, paddingBottom: 6 }}>
              <input type="checkbox" checked={csETax} onChange={(e) => setCsETax(e.target.checked)} />
              e-Tax で申告する
            </label>
          </div>

          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
            <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 260px', minWidth: 220 }}>
              消費税率 {(csRate * 100).toFixed(1)}%
              <input
                type="range"
                min={0}
                max={MAX_RATE * 100}
                step={0.1}
                value={Math.min(MAX_RATE * 100, Math.max(0, num(csRateStr)))}
                onChange={(e) => setCsRateStr(e.target.value)}
                aria-label="消費税率"
                data-cs-rate-slider
                style={{ width: '100%', boxSizing: 'border-box', marginInline: 0 }}
              />
            </label>
            <GuardedNumber spec={{ label: '税率 (%) 直接入力', kind: 'percent', allowZero: true, max: MAX_RATE * 100 }} value={csRateStr} onChange={setCsRateStr} width={130} />
          </div>

          {/* **期限を出せないなら、その理由をその場で言う** (パス 199)。欄の ⛔ は
              「2000〜2100 で入力してください」と言うが、期限の欄が空いている理由は
              別に述べる必要がある。 */}
          {!isRepresentableFiscalPeriod(csInput) && (
            <div
              data-cs-period-unrepresentable
              // 欄の文 (「直すまで、この欄を使う判定は出していません」) が指す断りはこれ (パス 493l) ——
              // 断りの部品 (`RefusedFieldsNote`) と同じ印を持たせ、検査が同じ規則で見つけられるようにする。
              data-refused-fields
              style={{ border: '1px solid var(--danger)', borderRadius: 8, padding: '8px 12px', marginBottom: 12, fontSize: 12, color: 'var(--danger)', lineHeight: 1.6 }}
            >
              <strong>申告期限・中間納付の日程は算定していません</strong> —— 課税期間の終了年は{' '}
              {MIN_FISCAL_YEAR}〜{MAX_FISCAL_YEAR} の西暦 4 桁、決算月は 1〜12 で入力してください
              （<strong>2 桁で入力すると 100 年ずれた期限が出る</strong>ため、丸めずに断っています）。
            </div>
          )}
          <div
            data-cs-verdict
            data-kind={schedule.settlement.kind}
            style={{
              border: '1px solid var(--border)',
              borderLeft: `3px solid ${schedule.settlement.kind === 'refund' ? '#3ec98a' : 'var(--warning)'}`,
              borderRadius: 6,
              padding: '10px 12px',
              marginBottom: 12,
              fontSize: 13,
              color: 'var(--text)',
              lineHeight: 1.8,
            }}
          >
            税率 <strong>{(csRate * 100).toFixed(1)}%</strong> のとき — 年税額{' '}
            <strong>{schedule.annual.isRefund ? `還付 ${jpy(-schedule.annual.total)}` : jpy(schedule.annual.total)}</strong>
            （国税 {jpy(Math.abs(schedule.annual.national))} ／ 地方 {jpy(Math.abs(schedule.annual.local))}）
            {schedule.annual.isRefund && <span style={{ color: 'var(--success)' }}>（仕入れが売上を上回る＝控除不足還付）</span>}
            <div>
              中間納付 {schedule.interim.count === 0 ? 'なし' : `${schedule.interim.count} 回 合計 ${jpy(schedule.interim.total)}`}
            </div>
            <div style={{ fontWeight: 700 }}>
              {schedule.settlement.kind === 'payment' && <>確定申告で <strong>{jpy(schedule.settlement.amount)} を納付</strong>（期限 {schedule.settlement.due ?? DASH}）</>}
              {schedule.settlement.kind === 'refund' && (
                <span style={{ color: 'var(--success)' }}>
                  確定申告で <strong>{jpy(Math.abs(schedule.settlement.amount))} が還付</strong>（申告期限 {schedule.settlement.due ?? DASH}）
                </span>
              )}
              {schedule.settlement.kind === 'none' && <>確定申告での納付・還付は発生しません（期限 {schedule.settlement.due ?? DASH}）</>}
            </div>
            {schedule.settlement.refundWindow && (
              <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
                入金の目安: {schedule.settlement.refundWindow.from} 〜 {schedule.settlement.refundWindow.to}
                 （{schedule.settlement.refundWindow.note}）
              </div>
            )}
            {schedule.breakEven !== null && (
              <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
                分岐税率 <strong>{(schedule.breakEven * 100).toFixed(2)}%</strong> — これを下回ると、中間納付のしすぎで確定申告は還付に変わります。
              </div>
            )}
          </div>

          {schedule.interim.count > 0 && (
            <>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', margin: '12px 0 6px' }}>
                中間申告 — {schedule.interim.band}
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th style={thStyle}>回</th>
                      <th style={thStyle}>対象期間の末日</th>
                      <th style={thStyle}>申告・納付の期限</th>
                      <th style={thStyle}>消費税(国税)</th>
                      <th style={thStyle}>地方消費税</th>
                      <th style={thStyle}>合計</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedule.interim.payments.map((p) => (
                      <tr key={p.no} data-interim-row={p.no}>
                        <td style={tdStyle}>第{p.no}回</td>
                        <td style={tdStyle}>{p.periodEnd}</td>
                        <td style={tdStyle}>{p.due}</td>
                        <td style={tdStyle}>{jpy(p.national)}</td>
                        <td style={tdStyle}>{jpy(p.local)}</td>
                        <td style={tdStyle}>{jpy(p.total)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td style={tdStyle} colSpan={5}>中間納付 合計</td>
                      <td style={tdStyle}>{jpy(schedule.interim.total)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', margin: '14px 0 6px' }}>税率別の一覧 (0%〜50%)</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>税率</th>
                  <th style={thStyle}>年税額 (国税+地方)</th>
                  <th style={thStyle}>中間納付</th>
                  <th style={thStyle}>確定申告で動く額</th>
                  <th style={thStyle}>納付 / 還付</th>
                </tr>
              </thead>
              <tbody>
                {schedule.sweep.map((row) => (
                  <tr
                    key={row.rate}
                    data-sweep-rate={(row.rate * 100).toFixed(1)}
                    style={Math.abs(row.rate - csRate) < 0.0005 ? { background: 'var(--bg-elev)' } : undefined}
                  >
                    <td style={tdStyle}>{(row.rate * 100).toFixed(row.rate * 100 % 1 === 0 ? 0 : 1)}%</td>
                    <td style={{ ...tdStyle, color: row.annual.isRefund ? '#3ec98a' : undefined }}>
                      {row.annual.isRefund ? `還付 ${jpy(-row.annual.total)}` : jpy(row.annual.total)}
                    </td>
                    <td style={tdStyle}>{jpy(schedule.interim.total)}</td>
                    <td style={tdStyle}>{jpy(Math.abs(row.settlement.amount))}</td>
                    <td style={{ ...tdStyle, color: row.settlement.kind === 'refund' ? '#3ec98a' : undefined }}>
                      {row.settlement.kind === 'refund' ? '還付' : row.settlement.kind === 'payment' ? '納付' : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.7 }}>
            ※ 国税と地方消費税の区分は現行法の <strong>78 : 22</strong>（標準10% = 国税7.8% + 地方2.2%）を仮定しています。
            税率が変われば法律上の区分も変わり得るため、10% 以外の税率は「その比率が維持された場合」の試算です。<br />
            ※ 中間申告の回数は<strong>前課税期間の確定消費税額（国税分・地方消費税を含まない）</strong>で決まります
            — 48万円以下は不要、48万円超400万円以下は年1回、400万円超4,800万円以下は年3回、4,800万円超は年11回。
            各回の納付額は前期の国税額 × 6/12・3/12・1/12 です。当期の税率を動かしても中間納付額は変わりません
            （前期の実績で決まるため）。<br />
            ※ 期限は土日と 12/29〜1/3 を休日として翌開庁日へ送っています。<strong>国民の祝日は考慮していません</strong>。<br />
            ※ 還付の入金時期は目安です（e-Tax で2〜3週間程度、書面で1か月〜1か月半程度）。<strong>保証された日付ではありません</strong>。
            期限より早く申告すればその分早まります。<br />
            ※ 本欄は概算です。課税標準額の1,000円未満切捨て、課税売上割合による仕入税額控除の調整（個別対応方式・一括比例配分方式）、
            貸倒れ、棚卸資産の調整、免税事業者からの仕入れの経過措置、特定課税仕入れなどは反映していません。
            申告・納付は税理士・国税庁 / e-Tax で確定してください。
          </div>
        </Section>
      </div>

      <div data-tax-panel="assets" hidden={taxView !== 'assets'}>
        <Section title="⑪ 不動産・資産にかかる税 (概算)" count={5}>
          <div
            role="note"
            style={{
              margin: '0 0 12px',
              padding: 10,
              background: 'rgba(251, 191, 36, 0.08)',
              border: '1px solid var(--warning)',
              borderRadius: 6,
              fontSize: 11,
              color: 'var(--warning)',
              lineHeight: 1.6,
            }}
          >
            ⚠️ 以下はいずれも<strong>概算であり税務助言ではありません。</strong>
            各税の特例・軽減措置 (新築住宅の課税標準控除・住宅用家屋の登録免許税軽減・契約書の印紙税軽減など)・
            自治体差・年度改正は反映しません。実際の課税標準・税額は<strong>都道府県税事務所 / 法務局 / 司法書士 / 税理士</strong>に
            ご確認ください。
          </div>

          {/* (a) 固定資産税・都市計画税 */}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
              (a) 固定資産税・都市計画税
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
              毎年1月1日時点の所有者に課されます。固定資産税は標準税率1.4%、都市計画税は制限税率0.3%。
              住宅用地特例 (小規模住宅用地は固定資産税1/6・都市計画税1/3) を反映します。
              ※ 新築住宅の減額措置・負担調整措置・自治体ごとの税率差は未反映の概算です (市区町村に確認してください)。
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                土地の固定資産税評価額 (円)
                <input type="text" inputMode="decimal" value={faAssessedStr} onChange={(e) => setFaAssessedStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                土地面積 (㎡)
                <input type="text" inputMode="decimal" value={faAreaStr} onChange={(e) => setFaAreaStr(e.target.value)} style={{ ...inputStyle, width: 120 }} />
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                住宅の戸数 (戸)
                <input type="text" inputMode="decimal" value={faDwellingsStr} onChange={(e) => setFaDwellingsStr(e.target.value)} style={{ ...inputStyle, width: 90 }} />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={faResidential} onChange={(e) => setFaResidential(e.target.checked)} />
                住宅用地特例を適用
              </label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(3, 170), gap: 12 }}>
              <Stat label={`固定資産税 (${displayValue('fixedAsset.standardRate', faRates.fixedRate)}%)`} value={jpy(fixedAsset.fixedAssetTax)} />
              <Stat label={`都市計画税 (${displayValue('fixedAsset.cityPlanningRate', faRates.cityPlanningRate)}%)`} value={jpy(fixedAsset.cityPlanningTax)} />
              <Stat label="合計 (年)" value={jpy(fixedAsset.total)} />
            </div>
            {fixedAsset.exempt && (
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
                ※ 特例適用後の課税標準が免税点 (土地{jpy(faThresholds.land)}) 未満のため非課税です。
              </div>
            )}
          </div>

          {/* (b) 不動産取得税 */}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
              (b) 不動産取得税
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
              不動産を取得したときに一度だけ課されます。本則{displayValue('acquisition.standardRate', acqParams.standardRate)}%、土地・住宅は軽減{displayValue('acquisition.reducedRate', acqParams.reducedRate)}%。宅地は課税標準1/2特例があります。
              ※ <strong>住宅の課税標準の特別控除 (新築1,200万円控除等) は未対応</strong>のため、実際より高めに出る概算です (都道府県税事務所に確認してください)。
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                固定資産税評価額 (円)
                <input type="text" inputMode="decimal" value={acqAssessedStr} onChange={(e) => setAcqAssessedStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                物件種別
                <select value={acqPropertyType} onChange={(e) => setAcqPropertyType(e.target.value as PropertyType)} style={{ ...inputStyle, width: 220 }}>
                  <option value="land">{PROPERTY_TYPE_LABEL.land}</option>
                  <option value="residentialBuilding">{PROPERTY_TYPE_LABEL.residentialBuilding}</option>
                  <option value="nonResidentialBuilding">{PROPERTY_TYPE_LABEL.nonResidentialBuilding}</option>
                </select>
              </label>
              <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={acqReduction} onChange={(e) => setAcqReduction(e.target.checked)} />
                軽減税率 ({displayValue('acquisition.reducedRate', acqParams.reducedRate)}%)
              </label>
              <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={acqUrbanLand} onChange={(e) => setAcqUrbanLand(e.target.checked)} />
                宅地評価 (土地1/2特例)
              </label>
              <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={acqNewBuilding} onChange={(e) => setAcqNewBuilding(e.target.checked)} />
                新築家屋
              </label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(3, 170), gap: 12 }}>
              <Stat label="適用税率" value={`${(acquisition.rate * 100).toFixed(1)}%`} />
              <Stat label="課税標準" value={jpy(acquisition.taxableBase)} />
              <Stat label="不動産取得税" value={jpy(acquisition.tax)} />
            </div>
            {acquisition.exempt && (
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
                ※ 課税標準が免税点未満のため非課税です。
              </div>
            )}
          </div>

          {/* (c) 登録免許税 */}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
              (c) 登録免許税
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
              登記をするときに課されます。課税標準は所有権の登記が固定資産税評価額、抵当権設定は債権額。
              ※ <strong>本則税率のみ対応</strong>で、住宅用家屋の軽減税率・土地売買の軽減 (1.5%) は未対応の概算です (法務局/司法書士に確認してください)。
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                課税標準 (評価額/債権額・円)
                <input type="text" inputMode="decimal" value={regTaxableStr} onChange={(e) => setRegTaxableStr(e.target.value)} style={{ ...inputStyle, width: 180 }} />
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                登記種別
                <select value={regType} onChange={(e) => setRegType(e.target.value as RegistrationType)} style={{ ...inputStyle, width: 240 }}>
                  <option value="transferSale">{REGISTRATION_TYPE_LABEL.transferSale}</option>
                  <option value="preservation">{REGISTRATION_TYPE_LABEL.preservation}</option>
                  <option value="transferInheritance">{REGISTRATION_TYPE_LABEL.transferInheritance}</option>
                  <option value="transferGift">{REGISTRATION_TYPE_LABEL.transferGift}</option>
                  <option value="mortgage">{REGISTRATION_TYPE_LABEL.mortgage}</option>
                </select>
              </label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(2, 200), gap: 12 }}>
              <Stat label="適用税率 (本則)" value={`${(registration.rate * 100).toFixed(1)}%`} />
              <Stat label="登録免許税" value={jpy(registration.tax)} />
            </div>
          </div>

          {/* (d) 印紙税 */}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
              (d) 印紙税
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
              契約書・領収書などの課税文書に課されます。記載金額の階段表で税額が決まります。
              ※ <strong>本則税額のみ対応</strong>で、不動産譲渡契約書・建設工事請負契約書の軽減措置は未対応の概算です (税務署/税理士に確認してください)。
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                文書種別
                <select value={stampDocType} onChange={(e) => setStampDocType(e.target.value as DocumentType)} style={{ ...inputStyle, width: 260 }}>
                  <option value="realEstateTransfer">{DOCUMENT_TYPE_LABEL.realEstateTransfer}</option>
                  <option value="construction">{DOCUMENT_TYPE_LABEL.construction}</option>
                  <option value="receipt">{DOCUMENT_TYPE_LABEL.receipt}</option>
                  <option value="continuousBasicContract">{DOCUMENT_TYPE_LABEL.continuousBasicContract}</option>
                </select>
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                記載金額 (円・0で記載なし扱い)
                <input type="text" inputMode="decimal" value={stampAmountStr} onChange={(e) => setStampAmountStr(e.target.value)} style={{ ...inputStyle, width: 180 }} />
              </label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 12 }}>
              <Stat label="印紙税額" value={jpy(stamp)} />
            </div>
          </div>

          {/* (e) 不動産取得コスト総額 */}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
              (e) 不動産取得コスト総額 (取得税 + 登録免許税 + 印紙税)
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
              不動産購入時にかかる主要3税を合算した概算です。
              ※ 各税の特例・軽減措置は未反映、固定資産税の日割清算・仲介手数料・消費税等は含みません (税理士/司法書士に確認してください)。
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                固定資産税評価額 (円)
                <input type="text" inputMode="decimal" value={costAssessedStr} onChange={(e) => setCostAssessedStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                契約金額 (印紙税・円)
                <input type="text" inputMode="decimal" value={costContractStr} onChange={(e) => setCostContractStr(e.target.value)} style={{ ...inputStyle, width: 160 }} />
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                物件種別
                <select value={costPropertyType} onChange={(e) => setCostPropertyType(e.target.value as PropertyType)} style={{ ...inputStyle, width: 220 }}>
                  <option value="land">{PROPERTY_TYPE_LABEL.land}</option>
                  <option value="residentialBuilding">{PROPERTY_TYPE_LABEL.residentialBuilding}</option>
                  <option value="nonResidentialBuilding">{PROPERTY_TYPE_LABEL.nonResidentialBuilding}</option>
                </select>
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                登記種別
                <select value={costRegType} onChange={(e) => setCostRegType(e.target.value as RegistrationType)} style={{ ...inputStyle, width: 240 }}>
                  <option value="transferSale">{REGISTRATION_TYPE_LABEL.transferSale}</option>
                  <option value="preservation">{REGISTRATION_TYPE_LABEL.preservation}</option>
                  <option value="transferInheritance">{REGISTRATION_TYPE_LABEL.transferInheritance}</option>
                  <option value="transferGift">{REGISTRATION_TYPE_LABEL.transferGift}</option>
                  <option value="mortgage">{REGISTRATION_TYPE_LABEL.mortgage}</option>
                </select>
              </label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: wrapColumns(4, 150), gap: 12 }}>
              <Stat label="不動産取得税" value={jpy(purchaseCost.acquisitionTax)} />
              <Stat label="登録免許税" value={jpy(purchaseCost.registrationTax)} />
              <Stat label="印紙税" value={jpy(purchaseCost.stampDuty)} />
              <Stat label="取得コスト合計" value={jpy(purchaseCost.total)} positive />
            </div>
          </div>
        </Section>
      </div>

      <div data-tax-panel="trade" hidden={taxView !== 'trade'}>
        <Section title="⑫ 貿易にかかる税 (輸入の関税・消費税 / 輸出と仕向国の付加価値税)" count={2}>
          <div
            role="note"
            style={{
              margin: '0 0 12px', padding: 10, background: 'rgba(251, 191, 36, 0.08)',
              border: '1px solid var(--warning)', borderRadius: 6, fontSize: 11, color: 'var(--warning)', lineHeight: 1.6,
            }}
          >
            ⚠️ <strong>概算であり通関実務の助言ではありません。</strong>実際の税額は品目の HS コード・原産地・適用する協定
            (WTO / 特恵 / EPA)・加算要素 (買手が負担する容器包装費・ロイヤルティ等) で変わります。
            関税率は<strong>実行関税率表</strong>で品目ごとに確認し、申告は<strong>税関・通関業者</strong>にご確認ください。
          </div>

          {/* (a) 輸入 */}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginBottom: 18 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>(a) 日本へ輸入する</div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
              課税価格 (CIF＝商品代金＋国際運賃＋保険料) の<strong>1,000円未満を切捨て</strong>→ 関税率を掛けて
              <strong>100円未満を切捨て</strong>→ 課税価格＋関税＋個別消費税の<strong>1,000円未満を切捨て</strong>て消費税の課税標準とし、
              国税 {displayValue('trade.nationalStandardRate', importP.nationalStandard)}% (軽減 {displayValue('trade.nationalReducedRate', importP.nationalReduced)}%) を掛けて<strong>100円未満を切捨て</strong>、地方消費税はその <strong>22/78</strong>。
              関税が消費税の課税標準に入るため、関税が高いほど消費税も増えます。
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
              <GuardedNumber spec={TRADE_SPECS.imGoods} value={imGoodsStr} onChange={setImGoodsStr} width={150} />
              <GuardedNumber spec={TRADE_SPECS.imFreight} value={imFreightStr} onChange={setImFreightStr} width={130} />
              <GuardedNumber spec={TRADE_SPECS.imInsurance} value={imInsuranceStr} onChange={setImInsuranceStr} width={130} />
              <GuardedNumber spec={{ label: '関税率 (%)', kind: 'percent', allowZero: true, max: 100 }} value={imDutyStr} onChange={setImDutyStr} width={110} />
              <GuardedNumber spec={TRADE_SPECS.imExcise} value={imExciseStr} onChange={setImExciseStr} width={190} />
              <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4, paddingBottom: 6 }}>
                <input type="checkbox" checked={imReduced} onChange={(e) => setImReduced(e.target.checked)} />
                軽減税率の対象 (飲食料品等)
              </label>
              <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4, paddingBottom: 6 }}>
                <input type="checkbox" checked={imPersonal} onChange={(e) => setImPersonal(e.target.checked)} />
                個人的使用 (課税価格を小売価格の{displayValue('trade.personalUseFactor', importP.personalUseFactor)}%で計算)
              </label>
              <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4, paddingBottom: 6 }}>
                <input type="checkbox" checked={imExcluded} onChange={(e) => setImExcluded(e.target.checked)} />
                革製バッグ・ニット製衣類等 (少額免税の対象外)
              </label>
            </div>

            {/* **金額が ⛔ なら課税価格そのものが測れない** (CIF の和なので・パス 212)。
                率が ⛔ のときに課税価格を出し続けるのはパス 208 の判断で、そちらは
                `importTax` の欄ごとの `null` が担う —— ここは節ごと断る。 */}
            {tradeRefusedBy.importChain.length > 0 ? (
              <RefusedFieldsNote labels={tradeRefusedBy.importChain} />
            ) : (
            <>
            <div className="stat-grid" data-import-stats data-exempted={String(importTax.exempted)}>
              {/* **課税価格は関税率に依らないので出し続ける** (パス 208)。
                  率が ⛔ のときに消えるのは関税から下だけ —— 理由は
                  `importTax.notes` が欄の名前で述べる。 */}
              <Stat label="課税価格 (1,000円未満切捨て)" value={jpy(importTax.customsValue)} />
              <Stat label="関税 (100円未満切捨て)" value={jpyOrDash(importTax.duty)} />
              <Stat label="消費税の課税標準" value={jpyOrDash(importTax.consumptionBase)} />
              <Stat label="消費税 (国税)" value={jpyOrDash(importTax.nationalTax)} />
              <Stat label="地方消費税" value={jpyOrDash(importTax.localTax)} />
              <Stat label="税の合計" value={jpyOrDash(importTax.totalTax)} />
              <Stat label="通関までの原価" value={jpyOrDash(importTax.landedCost)} positive />
            </div>
            {importTax.notes.map((n, i) => (
              <div key={i} style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.6 }}>・{n}</div>
            ))}
            </>
            )}
          </div>

          {/* (b) 輸出 */}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>(b) 日本から輸出する</div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.6 }}>
              <strong>日本は輸出に関税を課していません。</strong>輸出取引は消費税も免除されます (消費税法7条)。
              負担が生じるのは<strong>仕向国の輸入関税と付加価値税</strong>で、DDP なら売手、DAP・FOB なら買手が負担します。
              課税価格の基準は国で違い、多くの国は CIF ですが<strong>米国は FOB</strong> (運賃・保険料を含まない) です。
              日本以外から輸出する場合に備え、輸出税の税率も入力できます。
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
              <GuardedNumber spec={TRADE_SPECS.exGoods} value={exGoodsStr} onChange={setExGoodsStr} width={150} />
              <GuardedNumber spec={TRADE_SPECS.exFreight} value={exFreightStr} onChange={setExFreightStr} width={130} />
              <GuardedNumber spec={TRADE_SPECS.exInsurance} value={exInsuranceStr} onChange={setExInsuranceStr} width={130} />
              <GuardedNumber spec={{ label: '輸出税率 (%・日本は0)', kind: 'percent', allowZero: true, max: 100 }} value={exExportDutyStr} onChange={setExExportDutyStr} width={150} />
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                仕向国 (参考税率を差し込む)
                <select value={exCountry} onChange={(e) => applyVatReference(e.target.value)} style={{ ...inputStyle, width: 200 }}>
                  {VAT_REFERENCE.map((v) => (
                    <option key={v.code} value={v.code}>
                      {v.name}
                      {v.standard === null ? '（付加価値税なし）' : `（${Number((v.standard * 100).toFixed(2))}%）`}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                課税価格の基準
                <select value={exBasis} onChange={(e) => setExBasis(e.target.value as CustomsBasis)} style={{ ...inputStyle, width: 220 }}>
                  <option value="CIF">CIF（運賃・保険料を含む・EU ほか）</option>
                  <option value="FOB">FOB（含まない・米国）</option>
                </select>
              </label>
              <GuardedNumber spec={{ label: '仕向国の関税率 (%)', kind: 'percent', allowZero: true, max: 100 }} value={exDestDutyStr} onChange={setExDestDutyStr} width={140} />
              <GuardedNumber spec={{ label: '仕向国の付加価値税 (%)', kind: 'percent', allowZero: true, max: 100 }} value={exVatStr} onChange={setExVatStr} width={160} />
              <label style={{ fontSize: 12, color: 'var(--text)', display: 'flex', minHeight: 24, alignItems: 'center', gap: 4, paddingBottom: 6 }}>
                <input type="checkbox" checked={exVatIncludesDuty} onChange={(e) => setExVatIncludesDuty(e.target.checked)} />
                付加価値税の課税標準に関税を含める
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                誰が仕向国の税を負担するか
                <select value={exBearer} onChange={(e) => setExBearer(e.target.value as 'seller' | 'buyer')} style={{ ...inputStyle, width: 200 }}>
                  <option value="buyer">買手（DAP・FOB ほか）</option>
                  <option value="seller">売手（DDP）</option>
                </select>
              </label>
            </div>

            {/* **入力に依らない事実は断らない** (パス 212) —— 日本が輸出に関税を課さない
                ことと輸出免税は、金額が ⛔ でも真である。消すと「日本も課すかもしれない」
                と読めてしまう。 */}
            <div className="stat-grid" data-export-japan>
              <Stat label="日本の輸出関税" value={jpy(0)} />
              <Stat label="日本の消費税（輸出免税）" value={jpy(0)} />
            </div>
            {tradeRefusedBy.exportDest.length > 0 ? (
              <RefusedFieldsNote labels={tradeRefusedBy.exportDest} />
            ) : (
            <>
            <div className="stat-grid" data-export-stats>
              {/* 3 つの率のうち断られた物に応じて、そこから下だけが「—」になる
                  (パス 208)。**仕向国の課税価格は率に依らないので出し続ける。**
                  `Math.round` は `null` を 0 にしてしまうので、丸める前に分ける。 */}
              <Stat label="輸出税（日本以外の場合）" value={jpyOrDash(roundOrNull(exportTax.exportDuty))} />
              <Stat label="仕向国の課税価格" value={jpy(Math.round(exportTax.destCustomsValue))} />
              <Stat label="仕向国の関税" value={jpyOrDash(roundOrNull(exportTax.destDuty))} />
              <Stat label="仕向国の付加価値税" value={jpyOrDash(roundOrNull(exportTax.destVat))} />
              <Stat label="仕向国の税 合計" value={jpyOrDash(roundOrNull(exportTax.destTotalTax))} />
              {/* **算定不能を「負担なし」(緑) にしない** —— `positive` は
                  「0 円で済む」という判定なので、算定していないときは付けない。 */}
              <Stat label="売手の負担" value={jpyOrDash(roundOrNull(exportTax.sellerBurden))} positive={exportTax.sellerBurden === 0} />
              <Stat label="買手の負担" value={jpyOrDash(roundOrNull(exportTax.buyerBurden))} />
            </div>
            {exportTax.notes.map((n, i) => (
              <div key={i} style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.6 }}>・{n}</div>
            ))}
            </>
            )}
            {lookupVat(exCountry)?.note && (
              <div style={{ fontSize: 11, color: 'var(--warning)', marginTop: 8, lineHeight: 1.6 }}>・{lookupVat(exCountry)!.note}</div>
            )}
          </div>

          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 12, lineHeight: 1.7 }}>
            ※ 付加価値税の参考税率は<strong>{VAT_REFERENCE_AS_OF}時点</strong>で確認できたものだけを載せています。網羅表ではなく、
            <strong>改正で変わります</strong>。計算には必ず入力欄の値を使うので、最新の税率に書き換えてください。<br />
            ※ 課税価格が{jpy(importP.smallValueLimit)}以下の輸入は関税・消費税が免除されます（革製バッグ・ニット製衣類等を除く。酒税・たばこ税等の個別消費税は免除されません）。
            この免税と、個人的使用の課税価格60%の特例は、<strong>2028年4月1日から廃止・縮小される予定</strong>です。<br />
            ※ 仕向国側には端数処理を仮定していません（規則が国ごとに違うため）。日本側のみ法定の切捨てを行っています。
          </div>
        </Section>
      </div>

      <div data-tax-panel="saving" hidden={taxView !== 'saving'}>
        <Section title="節税制度の案内 (一般情報)" count={tips.length}>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.9 }}>
            {tips.map((t) => (
              <li key={t.id}>
                <strong>{t.title}</strong> — <span style={{ color: 'var(--text-mute)' }}>{t.note}</span>
              </li>
            ))}
          </ul>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
            ※ 一般的な制度の案内であり、適用可否・効果は個人の状況により異なります。具体的な節税は税理士にご相談ください。
          </div>
        </Section>

        <Section title="節税制度カタログ (事業形態別・一般情報)" count={schemes.length}>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            {(['sole-proprietor', 'corporation'] as const).map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => setEntity(e)}
                style={{
                  padding: '6px 14px',
                  borderRadius: 999,
                  border: '1px solid var(--border)',
                  background: entity === e ? 'var(--accent)' : 'var(--bg-elev)',
                  color: entity === e ? 'var(--on-accent)' : 'var(--text)',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {e === 'corporation' ? '法人' : '個人事業主'}
              </button>
            ))}
          </div>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>制度</th>
                <th style={thStyle}>概要</th>
                <th style={thStyle}>専門家相談</th>
              </tr>
            </thead>
            <tbody>
              {schemes.map((s) => (
                <tr key={s.id}>
                  <td style={tdStyle}>{s.name}</td>
                  <td style={{ ...tdStyle, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.5 }}>
                    {s.summary}
                    {s.until !== undefined && (
                      <div style={{ marginTop: 4, color: s.until < today ? 'var(--danger)' : 'var(--text-mute)' }}>
                        {s.until < today
                          ? `適用期限 ${s.until} を過ぎています — 延長の有無を国税庁で確認してください (このアプリの期限は未更新)`
                          : `適用期限 ${s.until} (この日までの取得等が対象。期限つきの措置は延長・見直しがあるため、実行前に最新の改正を確認)`}
                      </div>
                    )}
                  </td>
                  <td style={tdStyle}>
                    {s.needsAdvisor ? (
                      <span style={{ color: 'var(--warning)', fontWeight: 600 }}>⚠️ 必須</span>
                    ) : (
                      <span style={{ color: 'var(--text-mute)' }}>推奨</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            ※ いずれも<strong>一般的な制度の案内</strong>であり、個別の節税提案ではありません。
            「⚠️ 必須」の制度 (親族間取引・マイクロ法人併用・役員社宅など) は適用判断・税務リスクが大きく、
            租税回避と判断されると追徴課税の恐れがあります。<strong>実行前に必ず税理士へご相談ください。</strong>
          </div>
        </Section>


        <Section title="税務コンプライアンス・チェックリスト" count={checklist.items.length}>
          <div
            role="note"
            style={{
              margin: '0 0 12px',
              padding: 10,
              background: 'rgba(239, 68, 68, 0.08)',
              border: '1px solid var(--danger)',
              borderRadius: 6,
              fontSize: 11,
              color: 'var(--text)',
              lineHeight: 1.6,
            }}
          >
            🚫 これは<strong>「否認されないことの保証」ではありません。</strong>
            国税は事実関係を総合判断するため、否認回避を保証できる仕組みは存在しません。
            以下は否認リスクを下げるために<strong>一般に必要とされると言われる確認項目</strong>の
            教育的チェックリストです。判断と実行は<strong>必ず税理士へ</strong>。
          </div>

          <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            {COMPLIANCE_TOPICS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTopic(t)}
                style={{
                  padding: '6px 14px',
                  borderRadius: 999,
                  border: '1px solid var(--border)',
                  background: topic === t ? 'var(--accent)' : 'var(--bg-elev)',
                  color: topic === t ? 'var(--on-accent)' : 'var(--text)',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {TOPIC_LABEL[t]}
              </button>
            ))}
          </div>

          <div
            style={{
              padding: 10,
              background: 'rgba(251, 191, 36, 0.08)',
              border: '1px solid var(--warning)',
              borderRadius: 6,
              fontSize: 11,
              color: 'var(--warning)',
              lineHeight: 1.6,
              marginBottom: 12,
            }}
          >
            ⚠️ {checklist.caution}
          </div>

          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>確認項目 (一般論)</th>
                <th style={thStyle}>なぜ必要か (否認されやすい論点)</th>
                <th style={thStyle}>公式情報</th>
              </tr>
            </thead>
            <tbody>
              {checklist.items.map((it) => (
                <tr key={it.id}>
                  <td style={tdStyle}>{it.requirement}</td>
                  <td style={{ ...tdStyle, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.5 }}>{it.why}</td>
                  <td style={tdStyle}>
                    {it.officialUrl ? (
                      <button
                        type="button"
                        onClick={() => openTool(it.officialUrl!)}
                        style={{
                          padding: '2px 8px',
                          background: 'var(--bg-elev)',
                          border: '1px solid var(--border)',
                          borderRadius: 999,
                          color: 'var(--text)',
                          cursor: 'pointer',
                          fontSize: 11,
                        }}
                      >
                        🔗 開く
                      </button>
                    ) : (
                      <span style={{ color: 'var(--text-mute)', fontSize: 11 }}>—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.6 }}>
            ※ チェックを満たしても否認されないとは限りません。事実関係・契約・価格の妥当性は
            個別判断であり、<strong>税理士の関与なしに安全と断定できるものではありません。</strong>
          </div>
        </Section>

        <Section title="公式ツールで申告・納付する" count={OFFICIAL_TOOLS.length}>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 8 }}>
            申告・納税は下記の公式サイトで行ってください (本アプリは外部ブラウザで開くだけです)。
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {OFFICIAL_TOOLS.map((t) => (
              <button
                key={t.url}
                type="button"
                onClick={() => openTool(t.url)}
                style={{
                  textAlign: 'left',
                  padding: '8px 12px',
                  background: 'var(--bg-elev)',
                  border: '1px solid var(--border)',
                  borderRadius: 14,
                  color: 'var(--text)',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                🔗 {t.label}
                <span style={{ display: 'block', fontSize: 11, color: 'var(--text-mute)', marginTop: 2 }}>{t.note}</span>
              </button>
            ))}
          </div>
        </Section>
      </div>

      <div data-tax-panel="welfare" hidden={taxView !== 'welfare'}>
        <WelfareSchemeCard />
      </div>
    </div>
  );
}
