import { interimCount, type ScheduleParams } from '../../shared/taxConsumptionSchedule';
import { AS_PLANNED, type FundPlanScenario } from '../../shared/fundPlanGuide';
import { isCalendarMonth } from '../../shared/isoDate';
import { isFiniteNumber, nonNeg } from '../../shared/num';
import { readNumberOr0 } from './inputGuards';

/**
 * 3 年の資金計画 (2026-12-30 · 利用者の答え「オススメで」) —— **月ごとの現金**と、いつ足りなくなるか。
 *
 * 金額は**万円・税込み**で入れる (利用者が事業計画を書く単位)。消費税は預かって後で納めるお金なので、
 * 現金の表は税込みの額で動かし、納める月に出ていく。利益は消費税を除いて数える (免税の年は税込みのまま)。
 *
 * ここは純関数だけ。書類スタジオの資金繰り表 (`cashPlan.ts`) は月ごとの額を 1 つずつ入れる 12 か月の表で、
 * こちらは年の額から 36 か月を組む。
 */

export const FUND_PLAN_COLLECTION = 'fund-plan';

export const FUND_PLAN_YEARS = 3;
export const FUND_PLAN_MONTHS = 36;
/** 開業の遅れの天井 (か月)。 */
export const MAX_DELAY_MONTHS = 12;
/** 入金の遅れの天井 (か月)。 */
export const MAX_LAG_MONTHS = 3;

/** 1 つだけの数の欄。 */
export const SINGLE_KEYS = ['own', 'loan', 'investUntaxed', 'investTaxed', 'depreciation', 'costPct', 'corpTaxPct'] as const;
/** 年ごとに 3 つ在る数の欄。鍵は `salesReduced1`〜`salesReduced3` のように年を付ける。 */
export const YEAR_ITEMS = ['salesReduced', 'salesStandard', 'labor', 'other', 'interest', 'repay'] as const;
export const YEARS = [1, 2, 3] as const;

type SingleKey = (typeof SINGLE_KEYS)[number];
export type YearItem = (typeof YEAR_ITEMS)[number];
export type PlanYear = (typeof YEARS)[number];
export type FundPlanNumberKey = SingleKey | `${YearItem}${PlanYear}`;

export const FUND_PLAN_NUMBER_KEYS: readonly FundPlanNumberKey[] = [
  ...SINGLE_KEYS,
  ...YEAR_ITEMS.flatMap((item) => YEARS.map((y): FundPlanNumberKey => `${item}${y}`)),
];

/** 選ぶ欄。既定は `FIRST_CHOICE`。 */
export const FUND_PLAN_CHOICES = {
  /** 売上の分け方。 */
  growth: { up: '毎月すこしずつ増える', flat: '毎月おなじ' },
  /** 仕入れの消費税率。 */
  costRate: { reduced: '食品 (軽減税率)', standard: '食品以外 (標準税率)' },
  /** 簡易課税のみなし仕入率。 */
  deemed: { 60: 'その他・飲食 60%', 90: '卸売 90%', 80: '小売 80%', 70: '製造 70%', 50: 'サービス 50%', 40: '不動産 40%' },
  tax1: { standard: '本則課税', simplified: '簡易課税', exempt: '免税 (納めない)' },
  tax2: { standard: '本則課税', simplified: '簡易課税', exempt: '免税 (納めない)' },
  tax3: { standard: '本則課税', simplified: '簡易課税', exempt: '免税 (納めない)' },
  /** 目標の種類 (逆算の相手 —— `fundGoal.ts`)。どの年の数字かは `goalYear` で選ぶ。 */
  goalKind: { cash: 'その年の終わりの現金', profit: 'その年の利益 (税金を引いた後)' },
  /** 目標にする年 (既定は 3 年目)。 */
  goalYear: { 1: '1年目', 2: '2年目', 3: '3年目' },
} as const;
export type FundPlanChoiceKey = keyof typeof FUND_PLAN_CHOICES;

/** 保存する計画。数は万円か %。 */
export interface FundPlan extends Record<string, unknown>, Readonly<Record<FundPlanNumberKey, number>> {
  readonly growth: string;
  readonly costRate: string;
  readonly deemed: string;
  readonly tax1: string;
  readonly tax2: string;
  readonly tax3: string;
  /** 1 か月目の年月 (YYYY-MM)。決めていなければ ''。 */
  readonly start: string;
  readonly goalKind: string;
  /** 目標にする年 ('1'〜'3')。前の版の記録には無い (3 年目として読む —— `goalYearOf`)。 */
  readonly goalYear: string;
  /** 目標の額 (万円)。決めていなければ 0。 */
  readonly goal: number;
  /** もう 1 つの目標の額 (万円)。`goalKind` で選ばなかった側の数字に掛かる。決めていなければ 0・前の版の記録には無い。 */
  readonly goalOther: number;
}

export type FundPlanForm = Readonly<Record<FundPlanNumberKey | FundPlanChoiceKey | 'start' | 'goal' | 'goalOther', string>>;

const FIRST_CHOICE: Readonly<Record<FundPlanChoiceKey, string>> = {
  growth: 'up', costRate: 'reduced', deemed: '60', tax1: 'standard', tax2: 'standard', tax3: 'standard', goalKind: 'cash', goalYear: '3',
};
const CHOICE_KEYS = Object.keys(FIRST_CHOICE) as FundPlanChoiceKey[];

/** 選ぶ欄の値を、並びに在る物へ寄せる (壊れた保存値は既定へ)。 */
function choiceOf(key: FundPlanChoiceKey, v: unknown): string {
  return Object.keys(FUND_PLAN_CHOICES[key]).find((o) => o === v) ?? FIRST_CHOICE[key];
}

/** 目標にする年 (1〜3)。知らない値・前の版の記録は 3 年目。 */
export function goalYearOf(plan: Pick<FundPlan, 'goalYear'>): PlanYear {
  return YEARS.find((y) => String(y) === plan.goalYear) ?? 3;
}

/** 目標の額の保存値 → 欄の字 (0 より大きい数だけ出す)。 */
const goalField = (v: unknown): string => (nonNeg(v as number | undefined) > 0 ? String(v) : '');

/** 保存値 → 入力欄。無ければ空欄から開く (置き値の数字を利用者の計画に見せない)。 */
export function fundPlanForm(saved: FundPlan | null): FundPlanForm {
  const row: Readonly<Record<string, unknown>> = saved ?? {};
  const out: Record<string, string> = {
    start: isCalendarMonth(row.start) ? row.start : '',
    // 目標の無い計画 (前の版の記録・0) は、空欄から開く。
    goal: goalField(row.goal),
    goalOther: goalField(row.goalOther),
  };
  for (const k of FUND_PLAN_NUMBER_KEYS) out[k] = isFiniteNumber(row[k]) ? String(row[k]) : '';
  for (const k of CHOICE_KEYS) out[k] = choiceOf(k, row[k]);
  return out as FundPlanForm;
}

/** 入力欄 → 保存する計画。空欄は 0 (⛔ の欄は、画面が保存の前に断る)。 */
export function fundPlanOf(form: FundPlanForm): FundPlan {
  const out: Record<string, unknown> = {
    start: isCalendarMonth(form.start) ? form.start : '',
    goal: nonNeg(readNumberOr0(form.goal)),
    goalOther: nonNeg(readNumberOr0(form.goalOther)),
  };
  for (const k of FUND_PLAN_NUMBER_KEYS) out[k] = readNumberOr0(form[k]);
  for (const k of CHOICE_KEYS) out[k] = choiceOf(k, form[k]);
  return out as unknown as FundPlan;
}

/** 使い方を見るための例 (実在の事業の数字ではない)。 */
export const FUND_PLAN_EXAMPLE: FundPlan = {
  own: 500, loan: 700, investUntaxed: 0, investTaxed: 800, depreciation: 110, costPct: 35, corpTaxPct: 25,
  salesReduced1: 600, salesReduced2: 900, salesReduced3: 1100,
  salesStandard1: 600, salesStandard2: 800, salesStandard3: 1000,
  labor1: 480, labor2: 600, labor3: 720,
  other1: 300, other2: 330, other3: 360,
  interest1: 16, interest2: 14, interest3: 11,
  repay1: 0, repay2: 100, repay3: 100,
  growth: 'up', costRate: 'reduced', deemed: '60', tax1: 'standard', tax2: 'standard', tax3: 'standard', start: '', goalKind: 'cash', goalYear: '3', goal: 0, goalOther: 0,
};

/** 税の前提 (設定の数値パラメータから組む)。 */
export interface FundPlanRates {
  /** 消費税の標準税率・軽減税率 (0.1 / 0.08)。 */
  readonly standard: number;
  readonly reduced: number;
  /** 消費税の途中の納付を決める前提。 */
  readonly schedule: ScheduleParams;
  /** 法人税の中間申告が要らない年額の上限 (円)。 */
  readonly corporateInterimLine: number;
  /** 免税・簡易課税の売上の上限 (円)。 */
  readonly exemptionLine: number;
  readonly simplifiedLine: number;
}

export interface FundPlanMonth {
  /** 何か月目か (1〜36)。 */
  readonly t: number;
  readonly sales: number;
  /** その月に入ってくる売上の代金。 */
  readonly receipts: number;
  readonly cost: number;
  readonly labor: number;
  readonly other: number;
  readonly interest: number;
  readonly repay: number;
  /** 消費税 (納めるとマイナス・戻るとプラス)。 */
  readonly vat: number;
  /** 法人の税金 (同じ)。 */
  readonly corp: number;
  readonly change: number;
  readonly balance: number;
}

export interface FundPlanYear {
  readonly sales: number;
  readonly cost: number;
  readonly labor: number;
  readonly other: number;
  /** 売上で預かった消費税・払った消費税 (免税の年は 0)。 */
  readonly vatOut: number;
  readonly vatIn: number;
  /** 払った消費税のうち、仕入れの分と設備の分 (免税の年は 0・設備は 1 年目だけ)。 */
  readonly costVat: number;
  readonly assetVat: number;
  /** その年の分の消費税 (マイナスは戻る)。 */
  readonly vat: number;
  readonly depreciation: number;
  readonly operating: number;
  readonly interest: number;
  /** 税金を引く前の利益。 */
  readonly beforeTax: number;
  /** 前の年までの赤字から引いた額。 */
  readonly lossUsed: number;
  readonly corp: number;
  readonly afterTax: number;
  readonly repay: number;
  readonly cash: number;
}

export interface FundPlanResult {
  /** 開業のときの現金 (資金 − 投資)。 */
  readonly opening: number;
  readonly months: readonly FundPlanMonth[];
  readonly years: readonly FundPlanYear[];
  /** いちばん少ない月末 (0 は開業のとき)。 */
  readonly lowest: { readonly t: number; readonly balance: number };
  /** 現金が足りない月の数と、最初の月 (無ければ 0)。 */
  readonly shortMonths: number;
  readonly firstShort: number;
  /** 3 年目の後に納める税金 (戻る分はマイナス)。 */
  readonly taxAfter: number;
}

/** 1 万円 (円)。 */
const MAN = 10_000;

/** 税込みの額に入っている消費税。 */
const taxIn = (gross: number, rate: number): number => (gross * rate) / (1 + rate);

/** 途中の納付の月 (その年の何か月目か)。回数は前の年の税額で決まる。 */
const INTERIM_MONTHS: Readonly<Record<1 | 3 | 11, readonly number[]>> = {
  1: [8],
  3: [5, 8, 11],
  11: [4, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
};

/** 決算の後、納める月と戻る月 (次の年の何か月目か)。 */
const PAY_AFTER = 2;
const REFUND_AFTER = 3;

/**
 * 年の売上を月へ分ける。増える形では、年の合計を変えずに毎月同じ額ずつ増やす。増え方は前の年との差から決め、
 * どの月もマイナスにならない幅に収める。
 */
function monthlySales(year: readonly number[], growth: string, t: number): number {
  if (t < 1) return 0;
  const k = Math.floor((t - 1) / 12);
  const total = year[k]!;
  const step = k === 0 ? year[1]! - total : total - year[k - 1]!;
  const limit = total / 66;
  const slope = growth === 'flat' ? 0 : Math.max(-limit, Math.min(limit, step / 144));
  return total / 12 + (((t - 1) % 12) - 5.5) * slope;
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/** 納める税金を月へ置く (途中の納付 → 決算の後)。戻る分はプラス。 */
function placeTax(flow: number[], year: number, amount: number, prior: number, count: 0 | 1 | 3 | 11): void {
  const start = year * 12;
  const each = prior / (count + 1);
  if (count !== 0) for (const m of INTERIM_MONTHS[count]) flow[start + m]! -= each;
  const rest = amount - each * count;
  flow[start + 12 + PAY_AFTER]! -= nonNeg(rest);
  flow[start + 12 + REFUND_AFTER]! += nonNeg(-rest);
}

export function computeFundPlan(p: FundPlan, rates: FundPlanRates, s: FundPlanScenario = AS_PLANNED): FundPlanResult {
  const n = (k: FundPlanNumberKey): number => nonNeg(p[k]);
  const of3 = (item: YearItem): number[] => YEARS.map((y) => n(`${item}${y}`));
  const ratio = s.salesPct / 100;
  const series = (item: YearItem): number[] => {
    const year = of3(item);
    return Array.from({ length: FUND_PLAN_MONTHS }, (_, i) => monthlySales(year, p.growth, i + 1 - s.delayMonths) * ratio);
  };
  const reduced = series('salesReduced');
  const standard = series('salesStandard');
  const sales = reduced.map((v, i) => v + standard[i]!);
  const [labor, other, interest, repay] = [of3('labor'), of3('other'), of3('interest'), of3('repay')];
  const costRatio = n('costPct') / 100;
  const costRate = p.costRate === 'standard' ? rates.standard : rates.reduced;
  const methods = [p.tax1, p.tax2, p.tax3];
  const deemed = Number(p.deemed) / 100;
  // 設備を免税の年に買えば、減価償却は税込みの額で数える。
  const depreciation = n('depreciation') - (methods[0] === 'exempt' ? 0 : taxIn(n('depreciation'), rates.standard));

  // 税金の流れは 3 年目の後 (途中の納付と決算の後) まで置く。
  const vatFlow = Array<number>(FUND_PLAN_MONTHS + 13).fill(0);
  const corpFlow = Array<number>(FUND_PLAN_MONTHS + 13).fill(0);
  const years: FundPlanYear[] = [];
  let loss = 0;
  let priorVat = 0;
  let priorCorp = 0;
  for (let k = 0; k < FUND_PLAN_YEARS; k++) {
    const inYear = (xs: readonly number[]): number => sum(xs.slice(k * 12, k * 12 + 12));
    const gross = inYear(sales);
    const cost = gross * costRatio;
    const exempt = methods[k] === 'exempt';
    const vatOut = exempt ? 0 : taxIn(inYear(reduced), rates.reduced) + taxIn(inYear(standard), rates.standard);
    const costVat = exempt ? 0 : taxIn(cost, costRate);
    const otherVat = exempt ? 0 : taxIn(other[k]!, rates.standard);
    const assetVat = exempt || k > 0 ? 0 : taxIn(n('investTaxed'), rates.standard);
    const vatIn = costVat + otherVat + assetVat;
    const vat = methods[k] === 'simplified' ? vatOut * (1 - deemed) : vatOut - vatIn;
    // 簡易課税では、預かった額と払った額の差が納める額と違う。その違いは利益に入る。
    const vatGain = vatOut - vatIn - vat;
    const operating = gross - vatOut - (cost - costVat) - labor[k]! - (other[k]! - otherVat) - depreciation + vatGain;
    const beforeTax = operating - interest[k]!;
    const lossUsed = Math.min(loss, nonNeg(beforeTax));
    loss += nonNeg(-beforeTax) - lossUsed;
    const corp = ((nonNeg(beforeTax) - lossUsed) * n('corpTaxPct')) / 100;
    placeTax(vatFlow, k, vat, priorVat, interimCount(priorVat * MAN * rates.schedule.nationalShare, rates.schedule));
    placeTax(corpFlow, k, corp, priorCorp, priorCorp * MAN > rates.corporateInterimLine ? 1 : 0);
    priorVat = nonNeg(vat);
    priorCorp = corp;
    years.push({
      sales: gross, cost, labor: labor[k]!, other: other[k]!, vatOut, vatIn, costVat, assetVat, vat, depreciation, operating,
      interest: interest[k]!, beforeTax, lossUsed, corp, afterTax: beforeTax - corp, repay: repay[k]!, cash: 0,
    });
  }

  const opening = n('own') + n('loan') - n('investUntaxed') - n('investTaxed');
  const months: FundPlanMonth[] = [];
  let balance = opening;
  let lowest = { t: 0, balance: opening };
  for (let t = 1; t <= FUND_PLAN_MONTHS; t++) {
    const k = Math.floor((t - 1) / 12);
    const row = {
      t,
      sales: sales[t - 1]!,
      receipts: sales[t - 1 - s.lagMonths] ?? 0,
      cost: sales[t - 1]! * costRatio,
      labor: labor[k]! / 12,
      other: other[k]! / 12,
      interest: interest[k]! / 12,
      repay: repay[k]! / 12,
      vat: vatFlow[t]!,
      corp: corpFlow[t]!,
    };
    const change = row.receipts - row.cost - row.labor - row.other - row.interest - row.repay + row.vat + row.corp;
    balance += change;
    if (balance < lowest.balance) lowest = { t, balance };
    months.push({ ...row, change, balance });
  }
  const short = months.filter((m) => m.balance < 0);
  const later = (flow: readonly number[]): number => -sum(flow.slice(FUND_PLAN_MONTHS + 1));
  return {
    opening,
    months,
    years: years.map((y, k) => ({ ...y, cash: months[k * 12 + 11]!.balance })),
    lowest,
    shortMonths: short.length,
    firstShort: short[0]?.t ?? 0,
    taxAfter: later(vatFlow) + later(corpFlow),
  };
}

/** 万円の額を書く。マイナスは △ (決算書の書き方)。 */
export function manText(v: number): string {
  const r = Math.round(v);
  return `${r < 0 ? '△' : ''}${Math.abs(r).toLocaleString('ja-JP')}`;
}

/** 計算の端数として、足りないと数えない幅 (万円)。0.01 円。 */
export const GAP_DUST = 1e-6;

/**
 * 目標に足りない額 (万円)。届いていれば 0。丸めずに比べる —— 万円に丸めてから比べると、目標 1,534.5 に 1,534.06 で「届いた」と言う。
 * 計算の端数 (0.01 円以下) だけは、足りないと数えない (同じ額を、足して引いた後の誤差で「足りない」と言わない)。
 */
export function shortOf(goal: number, reached: number): number {
  const gap = goal - reached;
  return gap > GAP_DUST ? gap : 0;
}

/** 足りない額を言う。万円に丸めて 0 になる額 (5,000 円未満) は「1 万円未満」と言う (「0 万円足りません」とは言わない)。 */
export function shortText(short: number): string {
  return Math.round(short) === 0 ? '1 万円未満' : `${manText(short)} 万円`;
}

/**
 * 「a から b を引いた後は…」と、3 つの数をそれぞれ万円に丸めて言うときの断り。
 * 丸めた a − 丸めた b が、丸めた (a − b) と合わないときだけ返す (合えば空)。同じ面に a が出ているので、引き算が合わないと読める。
 */
export function roundingGap(a: number, b: number): string {
  return Math.round(a) - Math.round(b) === Math.round(a - b) ? '' : ' (それぞれの数を万円に丸めているので、引き算とは 1 万円ずれます)';
}

/** 何か月目かの呼び方。1 か月目の年月を決めていれば、年月で言う (表は 2027/4・文の中は 2027年4月)。 */
export function planMonthLabel(start: string, t: number, inText = false): string {
  if (t === 0) return '開業のとき';
  if (!isCalendarMonth(start)) return `${t}か月目`;
  const at = Number(start.slice(0, 4)) * 12 + Number(start.slice(5, 7)) - 1 + t - 1;
  const [year, month] = [Math.floor(at / 12), (at % 12) + 1];
  return inText ? `${year}年${month}月` : `${year}/${month}`;
}

/** 気をつける所 (上が先)。`bad` は現金が足りない・前提が成り立たない物。 */
export interface FundPlanAdvice {
  readonly key: string;
  readonly bad: boolean;
  readonly text: string;
}

export function fundPlanAdvice(p: FundPlan, r: FundPlanResult, rates: FundPlanRates): readonly FundPlanAdvice[] {
  const out: FundPlanAdvice[] = [];
  const add = (key: string, bad: boolean, text: string): void => void out.push({ key, bad, text });
  const label = (t: number): string => planMonthLabel(p.start, t, true);
  const need = manText(Math.ceil(-r.lowest.balance));
  if (r.opening < 0) add('opening', true, `投資が資金より ${manText(-r.opening)}万円多く、開業のときに足りません。`);
  if (r.firstShort > 0) {
    add('short', true, `${label(r.firstShort)}に現金が足りなくなります (足りない月は ${r.shortMonths} 回)。いちばん少ない${label(r.lowest.t)}まで持たせるには、あと ${need}万円要ります。`);
  }
  const [y1, , y3] = r.years as [FundPlanYear, FundPlanYear, FundPlanYear];
  if (r.lowest.balance >= 0) {
    const monthly = (y1.labor + y1.other + y1.interest) / 12;
    if (r.lowest.balance < monthly * 3) {
      add('thin', false, `いちばん少ない${label(r.lowest.t)}の現金は、1 年目の人件費と経費の約 ${(r.lowest.balance / monthly).toFixed(1)} か月分です。思わぬ支払いや入金の遅れで足りなくなることがあります。`);
    }
  }
  // 万円に丸めて 0 になる額 (5,000 円未満) は言わない (「0万円が入っています」とは言わない —— 目標の隣の文と同じ線)。
  if (Math.round(r.taxAfter) > 0) add('taxAfter', false, `3 年目の終わりの現金には、まだ納めていない税金 ${manText(r.taxAfter)}万円が入っています。引いた後は ${manText(y3.cash - r.taxAfter)}万円です${roundingGap(y3.cash, r.taxAfter)}。`);
  // 3 年目の免税・簡易課税は、2 年前 (1 年目) の売上で決まる。
  const base = (y1.sales - y1.vatOut) * MAN;
  if (p.tax3 === 'exempt' && base > rates.exemptionLine) {
    add('exempt3', true, `1 年目の売上が ${manText(rates.exemptionLine / MAN)}万円を超えるので、3 年目は免税になりません。3 年目を「本則課税」か「簡易課税」にしてください。`);
  }
  if (p.tax3 === 'simplified' && base > rates.simplifiedLine) {
    add('simplified3', true, `1 年目の売上が ${manText(rates.simplifiedLine / MAN)}万円を超えるので、3 年目は簡易課税を使えません。3 年目を「本則課税」にしてください。`);
  }
  const equipmentVat = taxIn(nonNeg(p.investTaxed), rates.standard);
  if (p.tax1 !== 'standard' && equipmentVat >= 1) {
    add('noRefund', false, `1 年目が${p.tax1 === 'exempt' ? '免税' : '簡易課税'}だと、設備で払った消費税 約 ${manText(equipmentVat)}万円は戻りません。`);
  }
  if (y1.vat < 0) add('refund', false, `1 年目の消費税は 約 ${manText(-y1.vat)}万円戻る計算です。消費税を納める事業者になる届出 (インボイスの登録など) をしていないと戻りません。`);
  const repaid = nonNeg(p.repay1) + nonNeg(p.repay2) + nonNeg(p.repay3);
  if (repaid > nonNeg(p.loan)) add('repay', true, `3 年で返す額 ${manText(repaid)}万円が、借りる額 ${manText(nonNeg(p.loan))}万円より多くなっています。`);
  if (nonNeg(p.loan) > 0 && repaid === 0) add('noRepay', false, '借入の返済が入っていません。返し始める年に、元金の返済を入れてください。');
  return out;
}
