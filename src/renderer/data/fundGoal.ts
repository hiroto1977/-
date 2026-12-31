/**
 * 3 年後の目標から逆算する (2026-12-31 · 利用者の依頼「3年後の目標を先に決めて、それを実現する為の逆算的資金計画を作る仕組みに」)。
 *
 * 目標 (3 年目の終わりの現金か、3 年目の利益) を先に決め、いまの計画の形 (売上の年ごとの比・原価率・税の選び方) を保ったまま、
 * 目標に届く計画を 3 つの道で逆に求める:
 *
 * - 売上を増やす (6 つの売上の欄を同じ倍率で)
 * - 人件費と経費を減らす (同じ割合で)
 * - 始めるときの資金を足す (現金の目標のときだけ —— 資金を足しても利益は変わらない)
 *
 * 求め方は、資金計画の計算 (`computeFundPlan`) をくり返し呼ぶ二分探索。税金・消費税・入金の月も、いつもの計算と同じに数える。
 * どの道を選ぶかはアプリが決めない (届く数字と、途中で現金が足りなくなる月を並べるだけ)。
 */

import { nonNeg } from '../../shared/num';
import { YEARS, computeFundPlan, manText, planMonthLabel, type FundPlan, type FundPlanNumberKey, type FundPlanRates, type FundPlanResult } from './fundPlan';

export const GOAL_ROUTE_KEYS = ['sales', 'costs', 'funds'] as const;
export type GoalRouteKey = (typeof GOAL_ROUTE_KEYS)[number];
export const GOAL_ROUTE_LABELS: Readonly<Record<GoalRouteKey, string>> = {
  sales: '売上を増やす',
  costs: '人件費と経費を減らす',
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

/** 目標と比べる数 (万円)。 */
export function goalMetric(r: FundPlanResult, kind: string): number {
  const y3 = r.years[2]!;
  return kind === 'profit' ? y3.afterTax : y3.cash;
}

/** 計画の欄を、決まった欄だけ書き換える (万円の整数に丸める —— 欄に入れる数なので)。 */
function withKeys(p: FundPlan, keys: readonly FundPlanNumberKey[], to: (v: number) => number): FundPlan {
  return { ...p, ...Object.fromEntries(keys.map((k) => [k, to(nonNeg(p[k]))])) };
}

const ROUTE_PLANS: Readonly<Record<GoalRouteKey, { readonly hi: number; make(p: FundPlan, x: number): FundPlan }>> = {
  // x = 倍率 − 1。届く側へ丸める (切り上げ)。
  sales: { hi: MAX_SALES_FACTOR - 1, make: (p, x) => withKeys(p, SALES_KEYS, (v) => Math.ceil(v * (1 + x))) },
  // x = 減らす割合 (0〜1)。届く側へ丸める (切り捨て)。
  costs: { hi: 1, make: (p, x) => withKeys(p, COST_KEYS, (v) => Math.floor(v * (1 - x))) },
  // x = 足す額 (万円)。
  funds: { hi: MAX_ADDED_FUNDS, make: (p, x) => withKeys(p, ['own'], (v) => v + Math.ceil(x)) },
};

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
  readonly goal: number;
  /** いまの計画での数 (万円)。 */
  readonly current: number;
  /** いまの計画で、もう届いているか。 */
  readonly met: boolean;
  /** 届いていないときの、道ごとの逆算 (届いていれば空)。 */
  readonly routes: readonly GoalRoute[];
}

/**
 * 目標に届く計画を、道ごとに逆算する。目標を決めていなければ (0 以下) null。
 * 目標に届く、いちばん小さい動かし方を探す (動かす量を増やすほど、目標と比べる数が増える前提)。
 */
export function solveGoal(p: FundPlan, rates: FundPlanRates): GoalAnswer | null {
  const goal = nonNeg(p.goal);
  if (goal === 0) return null;
  const kind = p.goalKind;
  const measure = (plan: FundPlan): { result: FundPlanResult; reached: number } => {
    const result = computeFundPlan(plan, rates);
    return { result, reached: goalMetric(result, kind) };
  };
  const current = measure(p).reached;
  const met = current >= goal;
  const keys = met ? [] : GOAL_ROUTE_KEYS.filter((k) => k !== 'funds' || kind !== 'profit');
  const routes = keys.map((key): GoalRoute => {
    const { hi, make } = ROUTE_PLANS[key];
    const top = make(p, hi);
    const most = measure(top);
    if (most.reached < goal) return { key, reachable: false, plan: top, ...most };
    let [lo, up] = [0, hi];
    for (const _ of HALVINGS) {
      const mid = (lo + up) / 2;
      if (measure(make(p, mid)).reached >= goal) up = mid;
      else lo = mid;
    }
    const plan = make(p, up);
    return { key, reachable: true, plan, ...measure(plan) };
  });
  return { kind, goal, current, met, routes };
}

const total = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const yearly = (p: FundPlan, keys: (y: 1 | 2 | 3) => readonly FundPlanNumberKey[]): number[] =>
  YEARS.map((y) => total(keys(y).map((k) => nonNeg(p[k]))));
const three = (xs: readonly number[]): string => xs.map((v) => manText(v)).join('・');
const pct = (now: number, before: number): string => `${Math.round((now / before - 1) * 100)}%`;

/** 道を文で言う。1 行目は何をどれだけ動かすか・2 行目は届く数・3 行目は途中で足りなくなる月 (在れば)。 */
export function goalRouteLines(route: GoalRoute, base: FundPlan, answer: GoalAnswer): readonly string[] {
  const { plan, result } = route;
  const label = (t: number): string => planMonthLabel(base.start, t, true);
  const what = answer.kind === 'profit' ? '3年目の利益' : '3年目の終わりの現金';
  const lines: string[] = [];
  if (route.key === 'sales') {
    const [before, after] = [yearly(base, (y) => [`salesReduced${y}`, `salesStandard${y}`]), yearly(plan, (y) => [`salesReduced${y}`, `salesStandard${y}`])];
    lines.push(
      total(before) === 0
        ? '売上の欄がどれも 0 なので、倍率では求められません。先に、おおよその売上を入れてください。'
        : `売上を ${pct(total(after), total(before))} 増やします。年ごとに ${three(after)} 万円 (月の平均 ${three(after.map((v) => v / 12))} 万円) です。`,
    );
  } else if (route.key === 'costs') {
    const [before, after] = [yearly(base, (y) => [`labor${y}`, `other${y}`]), yearly(plan, (y) => [`labor${y}`, `other${y}`])];
    lines.push(`人件費と経費を、年ごとに ${three(before)} 万円から ${three(after)} 万円へ減らします。`);
  } else {
    lines.push(`自己資金を ${manText(nonNeg(plan.own) - nonNeg(base.own))} 万円足します (借入で足すと、利息と返済のぶん、もう少し要ります)。`);
  }
  lines.push(
    route.reachable
      ? `${what}は ${manText(route.reached)} 万円になります (目標 ${manText(answer.goal)} 万円)。`
      : `この道だけでは届きません (いちばん大きく動かしても、${what}は ${manText(route.reached)} 万円)。`,
  );
  if (result.firstShort > 0) lines.push(`途中の${label(result.firstShort)}に、現金が足りなくなります (いちばん少ない${label(result.lowest.t)}で ${manText(result.lowest.balance)} 万円)。`);
  return lines;
}

/** 目標といまの計画の差を、1 行で言う。 */
export function goalHeadline(answer: GoalAnswer): string {
  const what = answer.kind === 'profit' ? '3年目の利益' : '3年目の終わりの現金';
  const now = `いまの計画では、${what}は ${manText(answer.current)} 万円です。`;
  return answer.met
    ? `${now}目標の ${manText(answer.goal)} 万円に届いています。`
    : `${now}目標の ${manText(answer.goal)} 万円まで、あと ${manText(answer.goal - answer.current)} 万円です。`;
}
