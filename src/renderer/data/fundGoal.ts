/**
 * 3 年後の目標から逆算する (2026-12-31 · 利用者の依頼「3年後の目標を先に決めて、それを実現する為の逆算的資金計画を作る仕組みに」)。
 *
 * 目標 (目標の年の終わりの現金か、その年の利益。年は 1〜3 年目から選ぶ —— 既定は 3 年目) を先に決め、いまの計画の形 (売上の年ごとの比・原価率・税の選び方) を保ったまま、
 * 目標に届く計画を 5 つの道で逆に求める:
 *
 * - 売上を増やす (6 つの売上の欄を同じ倍率で)
 * - 人件費と経費を減らす (同じ割合で)
 * - 原価率 (仕入れ ÷ 売上) を下げる (2027-01-01。原価率は 3 年とも同じ 1 つの欄なので、年ごとの動かし方は掛からない)
 * - 売上を増やし、費用も減らす (売上を増やす割合と、人件費と経費を減らす割合を、同じにして。
 *   費用を減らす割合を自分で決めることもできる —— そのときは、その分を減らしたうえで、売上をあと何 % 増やせば届くかを求める。
 *   売上を増やす割合のほうを自分で決めることもできる —— そのときは、その分を増やしたうえで、人件費と経費をあと何 % 減らせば届くかを求める)
 * - 始めるときの資金を足す (現金の目標のときだけ —— 資金を足しても利益は変わらない)
 *
 * 求め方は、資金計画の計算 (`computeFundPlan`) をくり返し呼ぶ二分探索。税金・消費税・入金の月も、いつもの計算と同じに数える。
 * 目標は 2 つ同時にも置ける (2027-01-01 · `goalOther`): 利益と現金の両方に届く、いちばん小さい動かし方を求める。
 * 資金を足す道は、利益の側がもう届いているときだけ出す (足しても利益は変わらない)。
 *
 * どの道を選ぶかはアプリが決めない (届く数字と、途中で現金が足りなくなる月を並べるだけ)。
 */

import { nonNeg } from '../../shared/num';
import { guardNumber, readNumberOrNull, refusingSpecs } from './inputGuards';
import { CYCLE_GOAL_LABEL, CYCLE_PLAN_LABEL, actualAfter, comparablePlan, goalTrack, type CycleMonth, type GoalTrack } from './fundCycle';
import { FUND_PLAN_NUMBER_KEYS, YEARS, computeFundPlan, goalYearOf, manText, planMonthLabel, roundingGap, shortOf, shortText, type FundPlan, type FundPlanNumberKey, type FundPlanRates, type FundPlanResult, type PlanYear } from './fundPlan';

export const GOAL_ROUTE_KEYS = ['sales', 'costs', 'rate', 'both', 'funds'] as const;
export type GoalRouteKey = (typeof GOAL_ROUTE_KEYS)[number];
export const GOAL_ROUTE_LABELS: Readonly<Record<GoalRouteKey, string>> = {
  sales: '売上を増やす',
  costs: '人件費と経費を減らす',
  rate: '原価率 (仕入れの割合) を下げる',
  both: '売上を増やし、費用も減らす',
  funds: '始めるときの資金を足す',
};

/** 売上の倍率の天井 (これでも届かなければ、売上だけでは届かないと言う)。 */
export const MAX_SALES_FACTOR = 20;
/** 足す資金の天井 (万円)。 */
export const MAX_ADDED_FUNDS = 100_000;
/** 二分探索の回数 (幅 10 万を 0.001 より細かくする)。 */
const HALVINGS: readonly number[] = new Array<number>(30).fill(0);

const SALES_KEYS: readonly FundPlanNumberKey[] = YEARS.flatMap((y): FundPlanNumberKey[] => [`salesReduced${y}`, `salesStandard${y}`]);
const COST_KEYS: readonly FundPlanNumberKey[] = YEARS.flatMap((y): FundPlanNumberKey[] => [`labor${y}`, `other${y}`]);

const total = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
/** 決まった欄の合計 (マイナス・読めない数は 0)。 */
const sum = (plan: FundPlan, keys: readonly FundPlanNumberKey[]): number => total(keys.map((k) => nonNeg(plan[k])));

/** 目標と比べる数 (万円)。目標の年の、税金を引いた後の利益か、終わりの現金。 */
export function goalMetric(r: FundPlanResult, kind: string, year: PlanYear): number {
  const y = r.years[year - 1]!;
  return kind === 'profit' ? y.afterTax : y.cash;
}

/** 目標にしていない側の種類。 */
const otherKind = (kind: string): 'cash' | 'profit' => (kind === 'profit' ? 'cash' : 'profit');

/** 決めた目標の額を、利益と現金に分けた物 (万円・決めていない側は 0)。「目標の額」が無ければ、もう 1 つの額は数えない。 */
export function goalsOf(p: Pick<FundPlan, 'goal' | 'goalOther' | 'goalKind'>): { readonly profit: number; readonly cash: number } {
  const main = nonNeg(p.goal);
  const second = nonNeg(main > 0 ? p.goalOther : undefined);
  return p.goalKind === 'profit' ? { profit: main, cash: second } : { profit: second, cash: main };
}
/** 目標に届いているか。決めていない (0) 側は問わない (赤字でも止めない)。 */
const hits = (reached: number, goal: number): boolean => goal === 0 || reached >= goal;

/**
 * 目標の年の終わりの現金に入っている、まだ納めていない税金 (万円)。
 * その年の消費税と法人の税金のうち、年の終わりより後に出る分 (決算の 2 か月後の納付・3 か月後の戻り・年をまたぐ途中の納付)。
 * 次の年の途中の納付は、いちばん早くても 4 か月後なので、年の終わりの後の 3 か月ぶんを足せば、その年の分だけになる。
 * 3 年目は、計画の外へ出る分 (`taxAfter`) がそれに当たる。戻る方が多ければマイナス。
 */
export function unpaidAtYearEnd(r: FundPlanResult, year: PlanYear): number {
  const end = year * 12;
  return year === 3 ? r.taxAfter : 0 - total(r.months.slice(end, end + 3).map((m) => m.vat + m.corp));
}

/** 目標の数字の呼び名 (「3年目の利益」「2年目の終わりの現金」)。 */
export function goalWhat(kind: string, year: PlanYear): string {
  return kind === 'profit' ? `${year}年目の利益` : `${year}年目の終わりの現金`;
}

/** 計画の欄を、決まった欄だけ書き換える (万円の整数に丸める —— 欄に入れる数なので)。 */
function withKeys(p: FundPlan, keys: readonly FundPlanNumberKey[], to: (v: number, key: FundPlanNumberKey) => number): FundPlan {
  return { ...p, ...Object.fromEntries(keys.map((k) => [k, to(nonNeg(p[k]), k)])) };
}

/** 年ごとの動かし方 (2026-12-31)。どの年も同じ割合・だんだん大きく・2 年目から・年ごとに自分で決める (2027-01-01)。 */
export const GOAL_SPREADS = ['even', 'ramp', 'later', 'own'] as const;
export type GoalSpread = (typeof GOAL_SPREADS)[number];
export const GOAL_SPREAD_LABELS: Readonly<Record<GoalSpread, string>> = {
  even: 'どの年も同じ割合で動かす',
  ramp: 'だんだん大きく動かす (1年目は3年目の3分の1・2年目は3分の2)',
  later: '2年目から動かす (1年目は変えない)',
  own: '年ごとに、自分で決める',
};
/** 年ごとの重み (1〜3 年目)。割合は、いちばん大きい年の重みで割って決まる (いちばん大きい年が、割合をそのまま受ける)。 */
export type GoalWeights = readonly [number, number, number];
const SPREAD_WEIGHTS: Readonly<Record<GoalSpread, GoalWeights>> = { even: [3, 3, 3], ramp: [1, 2, 3], later: [0, 3, 3], own: [4, 4, 4] };

/** 自分で決めるときに、年ごとに選べる強さ (重み 0〜4 の順)。 */
export const GOAL_WEIGHT_LABELS = ['変えない', '4分の1', '半分', '4分の3', 'いっぱいに'] as const;

/** 選択欄の値から読んだ、年ごとの動かし方。 */
export interface SpreadChoice {
  readonly spread: GoalSpread;
  readonly weights: GoalWeights;
}

/** 自分で決めた強さの値 (`own:0-2-4` の形)。 */
export const ownSpreadValue = (w: GoalWeights): string => `own:${w.join('-')}`;

/** 選択欄の値を、年ごとの動かし方に戻す。知らない値は「どの年も同じ割合」。 */
export function goalSpreadOf(raw: unknown): SpreadChoice {
  const own = typeof raw === 'string' ? /^own:([0-4])-([0-4])-([0-4])$/.exec(raw) : null;
  if (own !== null) return { spread: 'own', weights: [Number(own[1]), Number(own[2]), Number(own[3])] };
  const spread = GOAL_SPREADS.find((k) => k === raw) ?? 'even';
  return { spread, weights: SPREAD_WEIGHTS[spread] };
}

/** 端末に残す値に揃える (自分で決めた強さは `own:0-2-4`・ほかは 1 語)。 */
export function sanitizeGoalSpread(raw: unknown): string {
  const { spread, weights } = goalSpreadOf(raw);
  return spread === 'own' ? ownSpreadValue(weights) : spread;
}

/** 欄の年の重み (売上・人件費・経費の欄は、名前の終わりの数字が年)。 */
const weightOf = (key: FundPlanNumberKey, w: GoalWeights): number => w[Number(key.slice(-1)) - 1] as number;
/** 売上を x (割合) だけ増やす。届く側へ丸める (切り上げ)。 */
const raiseSales = (p: FundPlan, x: number, w: GoalWeights): FundPlan => withKeys(p, SALES_KEYS, (v, k) => Math.ceil(v * (1 + (x * weightOf(k, w)) / Math.max(...w))));
/** 人件費と経費を x (割合) だけ減らす。届く側へ丸める (切り捨て)。 */
const cutCosts = (p: FundPlan, x: number, w: GoalWeights): FundPlan => withKeys(p, COST_KEYS, (v, k) => Math.floor(v * (1 - (x * weightOf(k, w)) / Math.max(...w))));

interface RoutePlan {
  readonly hi: number;
  make(p: FundPlan, x: number, weights: GoalWeights): FundPlan;
}

const ROUTE_PLANS: Readonly<Record<GoalRouteKey, RoutePlan>> = {
  // x = 倍率 − 1。届く側へ丸める (切り上げ)。
  sales: { hi: MAX_SALES_FACTOR - 1, make: raiseSales },
  // x = 減らす割合 (0〜1)。届く側へ丸める (切り捨て)。
  costs: { hi: 1, make: cutCosts },
  // x = 原価率を下げる割合 (0〜1)。届く側へ丸める (小数 2 桁で切り捨て —— 欄に入れる数なので)。
  rate: { hi: 1, make: (p, x) => ({ ...p, costPct: Math.floor(nonNeg(p.costPct) * (1 - x) * 100) / 100 }) },
  // x = 売上を増やす割合 = 人件費と経費を減らす割合 (0〜1)。どちらも届く側へ丸める。
  both: { hi: 1, make: (p, x, w) => cutCosts(raiseSales(p, x, w), x, w) },
  // x = 足す額 (万円)。
  funds: { hi: MAX_ADDED_FUNDS, make: (p, x) => withKeys(p, ['own'], (v) => v + Math.ceil(x)) },
};

/** 混ぜる道で、人件費と経費を減らす割合を自分で決めるときの選択肢 (%)。 */
export const MIX_CUTS = [5, 10, 15, 20, 30, 40, 50] as const;
export type MixCut = (typeof MIX_CUTS)[number];

/** 選択欄の値を、決めた割合に戻す。知らない値は「売上と同じ割合」(null)。 */
export function sanitizeMixCut(raw: unknown): MixCut | null {
  return MIX_CUTS.find((c) => c === raw || String(c) === raw) ?? null;
}

/**
 * 決めた割合 (%) を、100 分の 1 % の整数にする。割合は小数 2 桁まで (`typedMix` が断る) なので、ここで端数は出ない。
 * 小数のまま掛けると、ちょうどの数が 1 万円ずれる (例: 1,375 万円を 10.4% 減らすと、1,232 のはずが 1,231.99… になって 1,231)。
 */
const hundredths = (pct: number): number => Math.round(pct * 100);
/** 割合の 1 (100%) を、100 分の 1 % と重みで数えた大きさ。 */
const whole = (w: GoalWeights): number => 10_000 * Math.max(...w);

/** 混ぜる道 (費用を減らす割合を決めたとき): x = 売上を増やす割合。費用は決めた割合で減らす (整数で数えて、切り捨て)。 */
const mixWithCut = (cut: number): RoutePlan => ({
  hi: MAX_SALES_FACTOR - 1,
  make: (p, x, w) => withKeys(raiseSales(p, x, w), COST_KEYS, (v, k) => Math.floor((v * (whole(w) - hundredths(cut) * weightOf(k, w))) / whole(w))),
});

/** 混ぜる道で、売上を増やす割合を自分で決めるときの選択肢 (%)。 */
export const MIX_UPS = [5, 10, 20, 30, 50, 100] as const;
export type MixUp = (typeof MIX_UPS)[number];

/** 売上を増やす割合を決めたときの、選択欄の値 (費用を減らす割合の値は数字だけなので、頭に up を付けて分ける)。 */
export const mixUpValue = (up: number): string => `up${up}`;

/** 選択欄の値を、決めた売上の割合に戻す。知らない値は null。 */
export function sanitizeMixUp(raw: unknown): MixUp | null {
  return MIX_UPS.find((u) => raw === mixUpValue(u)) ?? null;
}

/** 混ぜる道 (売上を増やす割合を決めたとき): x = 人件費と経費を減らす割合 (0〜1)。売上は決めた割合で増やす (整数で数えて、切り上げ)。 */
const mixWithUp = (up: number): RoutePlan => ({
  hi: 1,
  make: (p, x, w) => cutCosts(withKeys(p, SALES_KEYS, (v, k) => Math.ceil((v * (whole(w) + hundredths(up) * weightOf(k, w))) / whole(w))), x, w),
});

/** 混ぜる道の割合を自分で打つときの側。cut = 人件費と経費を減らす割合・up = 売上を増やす割合。 */
export const MIX_SIDES = ['cut', 'up'] as const;
export type MixSide = (typeof MIX_SIDES)[number];

/** 自分で打てる割合の上限 (%)。減らす側は 99 (100 は、人件費と経費が 0 になる)・増やす側は、売上の道の天井 (20 倍 = 1,900% 増) と同じ。 */
export const MAX_TYPED_CUT = 99;
export const MAX_TYPED_UP = (MAX_SALES_FACTOR - 1) * 100;

/** 自分で打つ欄の宣言 (1% 以上・小数は 2 桁まで)。読めない・範囲の外・小数が 3 桁以上の間は、混ぜる道の数字を出さない (`mixHeld`)。 */
export const MIX_TYPED_SPECS = refusingSpecs<MixSide>('judgement', {
  cut: { label: '人件費と経費を減らす割合 (%)', kind: 'percent', min: 1, max: MAX_TYPED_CUT },
  // 増やす側は 100% を超えてよいので、桁を尋ねる線を上限に合わせる (既定は 100% で尋ねる)。
  up: { label: '売上を増やす割合 (%)', kind: 'percent', min: 1, max: MAX_TYPED_UP, sane: MAX_TYPED_UP },
});

/** 自分で打つときの値: 側と、打った字をそのまま運ぶ (`cut:12.5` / `up:35`)。字が空の形 (`cut:`) が、選択欄の値。 */
export const mixTypedValue = (side: MixSide, text: string): string => `${side}:${text}`;

/** 自分で打った割合。`pct` は、読めて範囲の中で、小数が 2 桁までのときだけ数 (それ以外は null —— 混ぜる道の数字は出さない)。 */
export interface MixTyped {
  readonly side: MixSide;
  /** 打った字 (欄にそのまま戻す)。 */
  readonly text: string;
  readonly pct: number | null;
  /** 読めて範囲の中だが、小数が 3 桁以上 (丸めて数えず、断る —— 欄の関門は何も言わないので、面がこの理由を言う)。 */
  readonly tooFine: boolean;
}

/** 値が「自分で打つ」の形なら、側・字・読めた割合を返す。そうでなければ null (選択肢から選んだ値・同じ割合)。 */
export function typedMix(raw: unknown): MixTyped | null {
  if (typeof raw !== 'string') return null;
  const side = MIX_SIDES.find((s) => raw.startsWith(mixTypedValue(s, '')));
  if (side === undefined) return null;
  const text = raw.slice(mixTypedValue(side, '').length);
  // 関門が何も言わないときだけ読む (空欄・読めない字・1% 未満・上限の外は、関門が言う)。
  const read = guardNumber(text, MIX_TYPED_SPECS[side]) === null ? readNumberOrNull(text) : null;
  const tooFine = read !== null && hundredths(read) / 100 !== read;
  return { side, text, pct: tooFine ? null : read, tooFine };
}

/** 自分で打つ割合が決まっていない間に、混ぜる道のカードに出す文 (数字を出さない理由)。 */
export function mixHeldNote(typed: MixTyped): string {
  return typed.tooFine ? '小数は 2 桁までで打ってください。直すまで、この道の数字は出しません。' : '割合を決めるまで、この道の数字は出しません。';
}

export interface GoalRoute {
  readonly key: GoalRouteKey;
  /** 届くか。届かない道は、いちばん大きく動かしたときの数字を持つ。 */
  readonly reachable: boolean;
  /** 逆算した計画 (欄に入れられる形)。 */
  readonly plan: FundPlan;
  readonly result: FundPlanResult;
  /** この計画で、目標と比べる数がいくつになるか (万円)。 */
  readonly reached: number;
}

export interface GoalAnswer {
  readonly kind: string;
  /** 目標にする年 (1〜3)。 */
  readonly year: PlanYear;
  readonly goal: number;
  /** いまの計画での数 (万円)。 */
  readonly current: number;
  /** いまの計画の、目標の年の終わりの現金に入っている、まだ納めていない税金 (万円)。 */
  readonly unpaid: number;
  /** いまの計画の、目標にしていない側の数 (現金の目標なら利益・利益の目標なら現金)。 */
  readonly otherNow: number;
  /** 目標にしていない側にも決めた、もう 1 つの目標の額 (万円)。決めていなければ 0。 */
  readonly otherGoal: number;
  /** いまの計画で、もう届いているか (2 つ決めたときは、両方に)。 */
  readonly met: boolean;
  /** 届いていないときの、道ごとの逆算 (届いていれば空)。 */
  readonly routes: readonly GoalRoute[];
  /** 混ぜる道で、人件費と経費を減らす割合を決めたときの割合 (%・選択肢か、自分で打った数)。売上と同じ割合なら null。 */
  readonly mixCut: number | null;
  /** 混ぜる道で、売上を増やす割合を決めたときの割合 (%・選択肢か、自分で打った数)。決めていなければ null。 */
  readonly mixUp: number | null;
  /** 混ぜる道の割合を自分で打っているときの、側と字 (選択肢から選んだとき・同じ割合のときは null)。 */
  readonly mixTyped: MixTyped | null;
  /** 年ごとの動かし方 (資金を足す道には掛からない)。 */
  readonly spread: GoalSpread;
  /** 年ごとの重み。自分で決めた強さがどの年も「変えない」なら、どれも 0 (動かす道は数えない —— `spreadStill`)。 */
  readonly weights: GoalWeights;
}

/** どの年も「変えない」を選んでいるか。動かす物が無いので、売上・人件費・経費の道は出さない。 */
export const spreadStill = (answer: GoalAnswer): boolean => Math.max(...answer.weights) === 0;
/** どの年も同じ割合で動かす形か (自分で決めた強さが、どの年も同じときも)。 */
export const spreadEven = (answer: GoalAnswer): boolean => answer.weights.every((w) => w === answer.weights[0]);

/** 自分で打つ割合が、まだ決まっていないか (空欄・読めない・範囲の外・小数が 3 桁以上)。決まるまで、混ぜる道の数字は出さない。 */
export function mixHeld(answer: GoalAnswer): boolean {
  return answer.mixTyped !== null && answer.mixTyped.pct === null;
}

/** 混ぜる道の選択欄の、いまの値 (同じ割合なら空・自分で打つときは、字の無い形)。 */
export function mixValue(answer: GoalAnswer): string {
  if (answer.mixTyped !== null) return mixTypedValue(answer.mixTyped.side, '');
  if (answer.mixCut !== null) return String(answer.mixCut);
  return answer.mixUp !== null ? mixUpValue(answer.mixUp) : '';
}

/**
 * 目標に届く計画を、道ごとに逆算する。目標を決めていなければ (0 以下) null。
 * 目標に届く、いちばん小さい動かし方を探す (動かす量を増やすほど、目標と比べる数が増える前提)。
 * `mix` は混ぜる道の選択欄の値。費用を減らす割合 (数字) を決めると、人件費と経費をその割合で減らしたうえで、売上を増やす割合を求める。
 * `spread` は年ごとの動かし方の値。決めた割合・求めた割合は、いちばん大きく動かす年の割合になる。
 * 売上を増やす割合 (`up20` の形) を決めると、売上をその割合で増やしたうえで、人件費と経費を減らす割合を求める。
 */
export function solveGoal(p: FundPlan, rates: FundPlanRates, mix: unknown = null, spreadRaw: unknown = null): GoalAnswer | null {
  const goal = nonNeg(p.goal);
  if (goal === 0) return null;
  const kind = p.goalKind;
  const year = goalYearOf(p);
  const { spread, weights } = goalSpreadOf(spreadRaw);
  const goals = goalsOf(p);
  const otherGoal = goals[otherKind(kind)];
  const measure = (plan: FundPlan): { result: FundPlanResult; reached: number } => {
    const result = computeFundPlan(plan, rates);
    return { result, reached: goalMetric(result, kind, year) };
  };
  const arrived = ({ result }: { result: FundPlanResult }): boolean => {
    const y = result.years[year - 1]!;
    return hits(y.afterTax, goals.profit) && hits(y.cash, goals.cash);
  };
  const now = measure(p);
  const current = now.reached;
  const unpaid = unpaidAtYearEnd(now.result, year);
  const otherNow = goalMetric(now.result, otherKind(kind), year);
  const met = arrived(now);
  // 資金を足す道は、足りないのが現金だけのとき (足しても利益は変わらない)。
  const fundable = hits(goalMetric(now.result, 'profit', year), goals.profit);
  // 混ぜる道は、売上と費用の両方が 0 より大きいときだけ (片方が 0 なら、もう片方だけを動かす道と同じになる)。
  const mixable = sum(p, SALES_KEYS) > 0 && sum(p, COST_KEYS) > 0;
  const moves = Math.max(...weights) > 0;
  // 原価率の道は、仕入れが在るとき (原価率と売上が 0 より大きい) だけ。年ごとの強さは掛からない。
  const buys = nonNeg(p.costPct) > 0 && sum(p, SALES_KEYS) > 0;
  const keys = met ? [] : GOAL_ROUTE_KEYS.filter((k) => (k === 'funds' || k === 'rate' || moves) && (k !== 'rate' || buys) && (k !== 'funds' || fundable) && (k !== 'both' || mixable));
  // 自分で打った割合が決まっていない間は、同じ割合の道を数えておく (面は、その数字を出さない —— `mixHeld`)。
  const typed = typedMix(mix);
  const cut = typed === null ? sanitizeMixCut(mix) : typed.side === 'cut' ? typed.pct : null;
  const up = typed === null ? sanitizeMixUp(mix) : typed.side === 'up' ? typed.pct : null;
  const mixed = cut !== null ? mixWithCut(cut) : up !== null ? mixWithUp(up) : ROUTE_PLANS.both;
  const routes = keys.map((key): GoalRoute => {
    const { hi, make } = key === 'both' ? mixed : ROUTE_PLANS[key];
    // 何も動かさない形で届くなら、それが答え (決めた割合で動かすだけで届くとき)。
    const least = make(p, 0, weights);
    const still = measure(least);
    if (arrived(still)) return { key, reachable: true, plan: least, ...still };
    const top = make(p, hi, weights);
    const most = measure(top);
    if (!arrived(most)) return { key, reachable: false, plan: top, ...most };
    let [lo, up] = [0, hi];
    for (const _ of HALVINGS) {
      const mid = (lo + up) / 2;
      if (arrived(measure(make(p, mid, weights)))) up = mid;
      else lo = mid;
    }
    const plan = make(p, up, weights);
    return { key, reachable: true, plan, ...measure(plan) };
  });
  return { kind, year, goal, current, unpaid, otherNow, otherGoal, met, routes, mixCut: cut, mixUp: up, mixTyped: typed, spread, weights };
}

const yearly = (p: FundPlan, keys: (y: 1 | 2 | 3) => readonly FundPlanNumberKey[]): number[] =>
  YEARS.map((y) => total(keys(y).map((k) => nonNeg(p[k]))));
const three = (xs: readonly number[]): string => xs.map((v) => manText(v)).join('・');
/** 割合を % で言う。動かしたのに 0% に丸まるときは「1% 未満」と言う (0% 増やします、とは言わない)。 */
function share(ratio: number): string {
  const r = Math.round(ratio * 100);
  return r === 0 ? '1% 未満' : `${r}%`;
}
/** 増えた割合 (合計が、前の何 % ぶん増えたか)。 */
const pct = (now: number, before: number): string => share(now / before - 1);
/** 減った割合 (合計が、前の何 % ぶん減ったか)。 */
const cutPct = (now: number, before: number): string => share(1 - now / before);

/** 年ごとの仕入れ (売上 × 原価率)。 */
const costs3 = (p: FundPlan): number[] => yearly(p, (y) => [`salesReduced${y}`, `salesStandard${y}`]).map((v) => (v * nonNeg(p.costPct)) / 100);

/** 動いた割合を年ごとに言う (「1年目 10%・2年目 変えない・3年目 30%」)。前が 0 の年は動かしようが無いので「変えない」。 */
const perYear = (now: readonly number[], before: readonly number[]): string =>
  YEARS.map((y, i) => `${y}年目 ${now[i] === before[i] ? '変えない' : share(Math.abs((now[i] as number) / (before[i] as number) - 1))}`).join('・');

/**
 * 目標にしていない側の数字を言う (現金の目標なら、その年の利益・利益の目標なら、その年の終わりの現金 · 2027-01-01)。
 * 目標だけを見て道を選ぶと、もう片方がどう変わるか分からないため。現金には、まだ納めていない税金が入っていれば添える。
 */
function otherSideLine(result: FundPlanResult, answer: GoalAnswer): string {
  const kind = otherKind(answer.kind);
  const [now, before] = [manText(goalMetric(result, kind, answer.year)), manText(answer.otherNow)];
  const unpaid = unpaidAtYearEnd(result, answer.year);
  const tax = kind === 'cash' && Math.round(unpaid) > 0 ? `まだ納めていない税金 ${manText(unpaid)} 万円も入っています。` : '';
  const aim = answer.otherGoal > 0 ? `目標 ${manText(answer.otherGoal)} 万円` : '';
  const said = now === before ? `のまま変わりません${aim === '' ? '' : ` (${aim})`}` : `です (${aim === '' ? '' : `${aim}・`}いまの計画では ${before} 万円)`;
  return `このとき、${goalWhat(kind, answer.year)}は ${now} 万円${said}。${tax}`;
}

/** 道を文で言う。初めに何をどれだけ動かすか (混ぜる道は 2 行)・次に届く数 (届くときは、目標にしていない側の数も)・最後に途中で足りなくなる月 (在れば)。 */
export function goalRouteLines(route: GoalRoute, base: FundPlan, answer: GoalAnswer): readonly string[] {
  const { plan, result } = route;
  const label = (t: number): string => planMonthLabel(base.start, t, true);
  const what = goalWhat(answer.kind, answer.year);
  const lines: string[] = [];
  const even = spreadEven(answer);
  // 決めた割合は、年ごとに違うとき、いちばん大きく動かす年の割合。
  const top = even ? '' : 'いちばん大きい年で ';
  // 売上を増やす割合を決めたのは、混ぜる道だけ。
  const fixedUp = route.key === 'both' ? answer.mixUp : null;
  if (route.key === 'sales' || route.key === 'both') {
    const [before, after] = [yearly(base, (y) => [`salesReduced${y}`, `salesStandard${y}`]), yearly(plan, (y) => [`salesReduced${y}`, `salesStandard${y}`])];
    lines.push(
      total(before) === 0
        ? '売上の欄がどれも 0 なので、倍率では求められません。先に、おおよその売上を入れてください。'
        : total(after) === total(before)
          ? '人件費と経費を決めた割合で減らすだけで届くので、売上は変えません。'
          : fixedUp !== null
            ? `売上を、${top}${fixedUp}% 増やすと決めて、年ごとに ${three(after)} 万円 (月の平均 ${three(after.map((v) => v / 12))} 万円) にします。`
            : `売上を${even ? ` ${pct(total(after), total(before))} ` : `、年ごとの割合 (${perYear(after, before)}) で`}増やします。年ごとに ${three(after)} 万円 (月の平均 ${three(after.map((v) => v / 12))} 万円) です。`,
    );
  }
  if (route.key === 'costs' || route.key === 'both') {
    const [before, after] = [yearly(base, (y) => [`labor${y}`, `other${y}`]), yearly(plan, (y) => [`labor${y}`, `other${y}`])];
    const decided = route.key === 'both' && answer.mixCut !== null ? `${top}${answer.mixCut}% 減らすと決めて、` : '';
    lines.push(
      fixedUp === null
        ? `人件費と経費を、${decided}年ごとに ${three(before)} 万円から ${three(after)} 万円へ減らします。`
        : total(after) === total(before)
          ? '売上を決めた割合で増やすだけで届くので、人件費と経費は変えません。'
          : `人件費と経費を${even ? ` ${cutPct(total(after), total(before))} ` : `、年ごとの割合 (${perYear(after, before)}) で`}減らします。年ごとに ${three(before)} 万円から ${three(after)} 万円へ減らします。`,
    );
  }
  if (route.key === 'rate') {
    lines.push(`原価率 (仕入れ ÷ 売上) を、${base.costPct}% から ${plan.costPct}% へ下げます。売上は変えず、仕入れを年ごとに ${three(costs3(base))} 万円から ${three(costs3(plan))} 万円へ減らす計算です。`);
  }
  if (route.key === 'funds') {
    lines.push(`自己資金を ${manText(nonNeg(plan.own) - nonNeg(base.own))} 万円足します (借入で足すと、利息と返済のぶん、もう少し要ります)。`);
  }
  lines.push(
    route.reachable
      ? `${what}は ${manText(route.reached)} 万円になります (目標 ${manText(answer.goal)} 万円)。`
      : answer.otherGoal > 0
        ? `この道だけでは、2 つの目標の両方には届きません。いちばん大きく動かしても、${what}は ${manText(route.reached)} 万円 (目標 ${manText(answer.goal)} 万円)、${goalWhat(otherKind(answer.kind), answer.year)}は ${manText(goalMetric(result, otherKind(answer.kind), answer.year))} 万円 (目標 ${manText(answer.otherGoal)} 万円) です。`
        : `この道だけでは届きません (いちばん大きく動かしても、${what}は ${manText(route.reached)} 万円)。`,
  );
  if (route.reachable) lines.push(otherSideLine(result, answer));
  if (result.firstShort > 0) {
    // 目標の年の終わりまでの月は「途中」・その後の月は「目標の年より後」と言う。
    const when = result.firstShort > answer.year * 12 ? `目標の${answer.year}年目より後の` : '途中の';
    lines.push(`${when}${label(result.firstShort)}に、現金が足りなくなります (いちばん少ない${label(result.lowest.t)}で ${manText(result.lowest.balance)} 万円)。`);
  }
  return lines;
}

/**
 * 現金の目標のとき、目標の年の終わりの現金に、まだ納めていない税金が入っていれば言う (万円に丸めて 0 になる額 = 5,000 円未満は言わない)。
 * 年の終わりの現金が目標に届いていても、その後すぐ税金が出ていくことを、目標の隣で言う。利益だけの目標では言わない。
 */
export function goalTaxNote(answer: GoalAnswer): string | null {
  const second = answer.kind === 'profit';
  if ((second && answer.otherGoal === 0) || Math.round(answer.unpaid) <= 0) return null;
  const cash = second ? answer.otherNow : answer.current;
  // 見出しの現金・税金・引いた後を、それぞれ万円に丸めて言うので、引き算が 1 万円合わないことがある。そのときは断る (「気をつける所」の同じ文と同じ断り)。
  const rounded = roundingGap(cash, answer.unpaid);
  return `いまの計画の、${answer.year}年目の終わりの現金には、まだ納めていない税金 ${manText(answer.unpaid)} 万円が入っています。引いた後は ${manText(cash - answer.unpaid)} 万円です${rounded}。`;
}

/** 目標といまの計画の差を言う (もう 1 つの目標も決めていれば、その差も続けて)。 */
export function goalHeadline(answer: GoalAnswer): string {
  const said = (kind: string, current: number, goal: number): string =>
    `${goalWhat(kind, answer.year)}は ${manText(current)} 万円です。目標の ${manText(goal)} 万円${current >= goal ? 'に届いています' : `まで、あと ${shortText(goal - current)}です`}。`;
  const main = `いまの計画では、${said(answer.kind, answer.current, answer.goal)}`;
  return answer.otherGoal > 0 ? `${main}${said(otherKind(answer.kind), answer.otherNow, answer.otherGoal)}` : main;
}

/** 目標を 2 つ決めて、利益の側が足りないとき、資金を足す道が無い理由を言う。 */
export function goalFundsNote(answer: GoalAnswer): string | null {
  if (answer.otherGoal === 0 || answer.met || answer.routes.some((r) => r.key === 'funds')) return null;
  return `「${GOAL_ROUTE_LABELS.funds}」道は出していません。資金を足しても利益は変わらないので、利益の目標に届かないためです。`;
}

/** 紙に載せる目標 1 つ。 */
export interface GoalRow {
  readonly key: 'profit' | 'cash';
  /** どの数字の目標か (「3年目の利益 (税金を引いた後)」)。 */
  readonly label: string;
  readonly goal: number;
  /** 渡された計算での数 (万円)。 */
  readonly reached: number;
  /** 届くか・いくら足りないか。 */
  readonly said: string;
}

/**
 * 決めた目標を、渡された計算 (「もし」を選んでいれば、その計算) と比べて並べる (紙のため · 2027-01-01)。
 * 先に選んだ側が先。目標を決めていなければ空。
 */
export function goalRows(p: FundPlan, result: FundPlanResult): readonly GoalRow[] {
  const goals = goalsOf(p);
  const year = goalYearOf(p);
  const keys: readonly GoalRow['key'][] = p.goalKind === 'profit' ? ['profit', 'cash'] : ['cash', 'profit'];
  return keys.flatMap((key) => {
    if (goals[key] === 0) return [];
    const reached = goalMetric(result, key, year);
    const short = shortOf(goals[key], reached);
    return [{ key, label: `${goalWhat(key, year)}${key === 'profit' ? ' (税金を引いた後)' : ''}`, goal: goals[key], reached, said: short > 0 ? `${shortText(short)}足りない` : '届く' }];
  });
}

/** 実績の調子を比べる項目 (月末の現金は、利益に入らないので比べない)。 */
export const PACE_ITEMS = ['sales', 'cost', 'labor', 'other'] as const;
export type PaceItem = (typeof PACE_ITEMS)[number];
export const PACE_ITEM_LABELS: Readonly<Record<PaceItem, string>> = { sales: '売上', cost: '仕入れ', labor: '人件費', other: '経費' };
export const PACE_LABEL = 'いまの調子';

/** 実績 ÷ 計画 (項目ごと)。その項目の実績を入れた月だけで比べる。実績が無い・その月の計画の合計が万円に丸めて 0 (`comparablePlan`) なら null。 */
export type CyclePace = Readonly<Record<PaceItem, number | null>>;

export function cyclePace(result: FundPlanResult, months: readonly (CycleMonth | null)[]): CyclePace {
  const ratio = (k: PaceItem): number | null => {
    const pairs = result.months.flatMap((m) => {
      const actual = months[m.t - 1]?.[k] ?? null;
      return actual === null ? [] : [[actual, m[k]] as const];
    });
    const planned = total(pairs.map(([, p]) => p));
    return comparablePlan(planned) ? total(pairs.map(([a]) => a)) / planned : null;
  };
  return { sales: ratio('sales'), cost: ratio('cost'), labor: ratio('labor'), other: ratio('other') };
}

/**
 * 計画を、実績の調子に合わせて置き直す (実績の無い項目は計画のまま)。
 * 仕入れは売上に対する割合 (原価率) で持っているので、仕入れの調子 ÷ 売上の調子を掛ける。
 */
export function planAtPace(p: FundPlan, pace: CyclePace): FundPlan {
  const [s, c] = [pace.sales ?? 1, pace.cost ?? 1];
  return {
    ...p,
    ...withRaw(p, SALES_KEYS, s),
    ...withRaw(p, YEARS.map((y): FundPlanNumberKey => `labor${y}`), pace.labor ?? 1),
    ...withRaw(p, YEARS.map((y): FundPlanNumberKey => `other${y}`), pace.other ?? 1),
    // 売上の実績が 0 のときは割れないので、原価率は計画のまま (売上が 0 なら、仕入れも 0 と数える)。
    costPct: s > 0 ? (nonNeg(p.costPct) * c) / s : nonNeg(p.costPct),
  };
}

/** 決まった欄だけを、丸めずに倍にした物 (欄に入れる数ではなく、見込みを数えるための計画)。 */
function withRaw(p: FundPlan, keys: readonly FundPlanNumberKey[], by: number): Partial<FundPlan> {
  return Object.fromEntries(keys.map((k) => [k, nonNeg(p[k]) * by]));
}

const pacePct = (ratio: number): string => `${Math.round(ratio * 100)}%`;

interface PaceForecast {
  /** 調子を言う句 (実績の在る項目だけ)。 */
  readonly said: readonly string[];
  /** いまの調子に置き直した計画 (丸めていない)。 */
  readonly paced: FundPlan;
  /** その計画での、目標の年の利益と、届く道。 */
  readonly answer: GoalAnswer;
  /** 目標に足りない額 (万円・丸めない。0 なら届く見込み —— `shortOf`)。 */
  readonly short: number;
}

/** いまの調子が目標の年まで続いたときの見込み。実績がどの項目にも無ければ null。目標 (0 より大きい) は呼ぶ側が確かめる。 */
function atPace(p: FundPlan, rates: FundPlanRates, result: FundPlanResult, months: readonly (CycleMonth | null)[]): PaceForecast | null {
  // 調子は、目標の年の終わりまでの月の実績で比べる (その後の月の実績は、目標の年の利益に関わらない)。
  const pace = cyclePace(result, months.slice(0, goalYearOf(p) * 12));
  const said = PACE_ITEMS.flatMap((k) => (pace[k] === null ? [] : [`${PACE_ITEM_LABELS[k]}は計画の ${pacePct(pace[k])}`]));
  if (said.length === 0) return null;
  const paced = planAtPace(p, pace);
  const answer = solveGoal({ ...paced, goalKind: 'profit', goalOther: 0 }, rates) as GoalAnswer;
  return { said, paced, answer, short: shortOf(nonNeg(p.goal), answer.current) };
}

/**
 * 目標の年を、終わったものとして言うか: 目標の年の最後の月か、その後の月に、実績 (月末の現金も含む) が入っている。
 * 今日の日付では判定しない (実績を入れた月だけで言う)。
 * 現金の目標 (`goalTrack`) とは、読み方が少し違う: あちらは、最後の月の**月末の現金**の実績で「届いた・届かなかった」と言い、
 * その後の月の実績で「過ぎた」と読む。こちらは、最後の月のどの実績でも、終わったと読む (利益は、月末の現金が無くても数えられる)。
 */
function goalYearClosed(p: Pick<FundPlan, 'goalYear'>, months: readonly (CycleMonth | null)[]): boolean {
  return actualAfter(months, goalYearOf(p) * 12 - 1);
}

/**
 * 利益の目標 (目標の年の、税金を引いた後の利益) に、実績がどこまで来ているか。目標を決めていなければ null。
 * 実績を入れた月の調子 (実績 ÷ 計画) が、計画のどの月にも続くと置いて、いつもの資金計画の計算で目標の年の利益を数え直す。
 * 足りなければ、その調子の計画から、もう一度逆算する (あとどれだけ動かせば届くか)。原因と打ち手はアプリが決めない。
 * 調子は、目標の年の終わりまでの月の実績だけで比べる (1 か月目から。目標の年の月だけではない)。
 * 目標の年が終わった後 (`goalYearClosed`) は、「見込み」とは言わず、数え直した数として言い、動かし方は言わない (終わった年は、もう動かせない)。
 * 調子を出せないとき (実績が無い・入れた実績の月の計画がどれも、万円に丸めて 0) は、どちらなのかを言う。
 */
export function profitTrack(p: FundPlan, rates: FundPlanRates, result: FundPlanResult, months: readonly (CycleMonth | null)[]): GoalTrack | null {
  const goal = nonNeg(p.goal);
  if (goal === 0) return null;
  const year = goalYearOf(p);
  const head = [
    { label: CYCLE_GOAL_LABEL, value: goal },
    { label: CYCLE_PLAN_LABEL, value: goalMetric(result, 'profit', year) },
  ];
  const closed = goalYearClosed(p, months);
  const lines = closed ? [`${year}年目は、終わったものとして数えます (${year}年目の最後の月か、その後の月に、実績が入っています)。`] : [];
  const f = atPace(p, rates, result, months);
  if (f === null) {
    // 調子を出せない: 目標の年の終わりまでに実績 (4 つの項目) が無いか、入れた実績の月の計画がどれも、万円に丸めて 0。
    const entered = months.slice(0, year * 12).some((m) => m !== null && PACE_ITEMS.some((k) => m[k] !== null));
    const items = '実績 (売上・仕入れ・人件費・経費)';
    const need = entered
      ? `${year}年目の終わりまでに入れた${items} は、どれも、その月の計画が 0 万円 (万円に丸めた数) の項目なので、調子 (実績 ÷ 計画) を出せません。計画が 1 万円以上の項目の実績を入れると、`
      : closed
        ? `${year}年目の終わりまでの月に、${items} を入れると、`
        : `${items} を入れると、`;
    lines.push(`${need}${closed ? '目標に届いたかを数えます。' : `いまの調子が続いたときの ${year}年目の利益を言います。`}`);
    return { lines, series: [], labels: [], bars: head };
  }
  const { paced, answer, short } = f;
  const said = f.said.join('・');
  lines.push(
    closed
      ? `${year}年目の終わりまでに実績を入れた月の調子 (${said}) を、計画のどの月にも置いて数えると、${year}年目の利益 (税金を引いた後) は ${manText(answer.current)} 万円です (実績そのものの利益ではなく、調子を置いた計算です)。`
      : `実績を入れた月の調子 (${said}) が ${year} 年目まで続くと、${year}年目の利益 (税金を引いた後) は ${manText(answer.current)} 万円の見込みです。`,
  );
  if (closed) lines.push(short === 0 ? `目標の ${manText(goal)} 万円に届いた計算です。` : `目標の ${manText(goal)} 万円に ${shortText(short)}足りない計算です。`);
  else if (short === 0) lines.push(`目標の ${manText(goal)} 万円に届く見込みです。`);
  else {
    lines.push(`目標の ${manText(goal)} 万円に ${shortText(short)}足りません。`);
    // 届く道は、動かす前の額が必ず 0 より大きい (0 の物を動かしても、届かない目標には届かない。混ぜる道は、両方が 0 より大きいときだけ出る)。
    // 動かしたのに 0% に丸まるときは「1% 未満」と言う (逆算の道の文と同じ —— `share`)。
    const moved = (r: GoalRoute, keys: readonly FundPlanNumberKey[]): string => share(Math.abs(sum(r.plan, keys) / sum(paced, keys) - 1));
    const ways = answer.routes.flatMap((r) => {
      if (!r.reachable) return [];
      if (r.key === 'sales') return [`売上をさらに ${moved(r, SALES_KEYS)} 増やす`];
      if (r.key === 'rate') return [`原価率を ${Math.round(paced.costPct * 100) / 100}% から ${r.plan.costPct}% へ下げる`];
      if (r.key === 'costs') return [`人件費と経費をさらに ${moved(r, COST_KEYS)} 減らす`];
      return [`売上を ${moved(r, SALES_KEYS)} 増やして人件費と経費も ${moved(r, COST_KEYS)} 減らす`];
    });
    lines.push(
      ways.length === 0
        ? 'この調子のままでは、売上を増やす道でも、人件費と経費を減らす道でも、原価率を下げる道でも届きません。計画そのものを見直します。'
        : `この調子から目標に届くには、${ways.join('か、')}ことが要ります。次の輪の「次にやる事」に、この差を埋める事を 1 つ書きます。`,
    );
  }
  return { lines, series: [], labels: [], bars: [...head, { label: PACE_LABEL, value: answer.current }] };
}

/** 見込みから逆算した道を、計画の欄へ入れられる形にした物。 */
export interface PaceApply {
  readonly key: GoalRouteKey;
  readonly label: string;
  /** 欄に入れる計画 (金額は万円の整数・原価率は小数 2 桁まで)。 */
  readonly plan: FundPlan;
}

/** いまの調子の計画を、欄に入れられる数へ丸める (金額は万円の整数・原価率は小数 2 桁)。 */
function enterable(p: FundPlan): FundPlan {
  return { ...withKeys(p, [...SALES_KEYS, ...COST_KEYS], (v) => Math.round(v)), costPct: Math.round(nonNeg(p.costPct) * 100) / 100 };
}

/**
 * 利益の目標に、いまの調子では足りないとき、届く道を計画の欄へ入れられる形で返す (届く道だけ)。
 * いまの調子に置き直した計画を欄に入れられる数へ丸めてから、もう一度逆算する (欄に入れた計画が、目標に届くように)。
 * 目標を 2 つ決めているときも、ここで逆算するのは利益の目標だけ (欄に入れた後、現金の目標に届いているかは、目標の隣の文が言う)。
 * 現金だけの目標・目標なし・実績なし・届く見込みのとき・目標の年が終わった後 (`goalYearClosed`) は空。どの道を入れるかは利用者が決める。
 */
export function paceApplies(p: FundPlan, rates: FundPlanRates, result: FundPlanResult, months: readonly (CycleMonth | null)[]): readonly PaceApply[] {
  const { profit } = goalsOf(p);
  if (profit === 0) return [];
  const f = atPace({ ...p, goal: profit }, rates, result, months);
  if (f === null || f.short === 0 || goalYearClosed(p, months)) return [];
  const answer = solveGoal({ ...enterable(f.paced), goalKind: 'profit', goalOther: 0 }, rates) as GoalAnswer;
  return answer.routes.flatMap((r) => (r.reachable ? [{ key: r.key, label: GOAL_ROUTE_LABELS[r.key], plan: r.plan }] : []));
}

/** 計画の数の欄が、どれも同じか (欄へ入れた数字が、いまも欄に在るかを見る)。 */
export function sameNumbers(a: FundPlan, b: FundPlan): boolean {
  return FUND_PLAN_NUMBER_KEYS.every((k) => a[k] === b[k]);
}

/** 目標までの進み具合 (目標の種類で、比べ方を分ける。2 つ決めていれば、先に選んだ側から順に両方)。目標を決めていなければ null。 */
export function goalProgress(p: FundPlan, rates: FundPlanRates, result: FundPlanResult, months: readonly (CycleMonth | null)[]): GoalTrack | null {
  const goals = goalsOf(p);
  const cash = goalTrack({ ...p, goal: goals.cash }, result, months);
  const profit = profitTrack({ ...p, goal: goals.profit }, rates, result, months);
  if (cash === null || profit === null) return cash ?? profit;
  const [first, then] = p.goalKind === 'profit' ? [profit, cash] : [cash, profit];
  return { lines: [...first.lines, ...then.lines], series: cash.series, labels: cash.labels, bars: profit.bars };
}
