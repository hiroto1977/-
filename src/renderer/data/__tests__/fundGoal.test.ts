/**
 * 3 年後の目標から逆算する純関数の検査 (2026-12-31)。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SCHEDULE_PARAMS } from '../../../shared/taxConsumptionSchedule';
import { FUND_PLAN_EXAMPLE, computeFundPlan, type FundPlan, type FundPlanRates } from '../fundPlan';
import {
  GOAL_ROUTE_KEYS,
  GOAL_ROUTE_LABELS,
  MAX_ADDED_FUNDS,
  MAX_SALES_FACTOR,
  goalHeadline,
  goalMetric,
  goalRouteLines,
  solveGoal,
  type GoalAnswer,
  type GoalRoute,
} from '../fundGoal';

const RATES: FundPlanRates = {
  standard: 0.1, reduced: 0.08, schedule: DEFAULT_SCHEDULE_PARAMS, corporateInterimLine: 200_000, exemptionLine: 10_000_000, simplifiedLine: 50_000_000,
};
const planOf = (over: Partial<FundPlan> = {}): FundPlan => ({ ...FUND_PLAN_EXAMPLE, ...over }) as FundPlan;
const NO_SALES: Partial<FundPlan> = { salesReduced1: 0, salesReduced2: 0, salesReduced3: 0, salesStandard1: 0, salesStandard2: 0, salesStandard3: 0 };
const solved = (over: Partial<FundPlan>): GoalAnswer => solveGoal(planOf(over), RATES) as GoalAnswer;
const route = (a: GoalAnswer, key: string): GoalRoute => a.routes.find((r) => r.key === key) as GoalRoute;
const lines = (over: Partial<FundPlan>, key: string): readonly string[] => {
  const a = solved(over);
  return goalRouteLines(route(a, key), planOf(over), a);
};
const cash3 = (p: FundPlan): number => computeFundPlan(p, RATES).years[2]!.cash;

describe('名前と天井', () => {
  it('道の並びと名前', () => {
    expect(GOAL_ROUTE_KEYS).toEqual(['sales', 'costs', 'funds']);
    expect(GOAL_ROUTE_LABELS).toEqual({ sales: '売上を増やす', costs: '人件費と経費を減らす', funds: '始めるときの資金を足す' });
    expect(MAX_SALES_FACTOR).toBe(20);
    expect(MAX_ADDED_FUNDS).toBe(100_000);
  });
});

describe('goalMetric —— 目標と比べる数', () => {
  const r = computeFundPlan(planOf(), RATES);
  it('現金の目標は 3 年目の終わりの現金・利益の目標は 3 年目の税金を引いた後の利益', () => {
    expect(goalMetric(r, 'cash')).toBe(r.years[2]!.cash);
    expect(goalMetric(r, 'profit')).toBe(r.years[2]!.afterTax);
    expect(r.years[2]!.cash).not.toBe(r.years[2]!.afterTax);
  });
  it('知らない種類は、現金として読む', () => {
    expect(goalMetric(r, 'x')).toBe(r.years[2]!.cash);
  });
});

describe('solveGoal —— 逆算', () => {
  it('目標を決めていなければ null (0・マイナス・読めない数)', () => {
    expect(solveGoal(planOf({ goal: 0 }), RATES)).toBeNull();
    expect(solveGoal(planOf({ goal: -5 }), RATES)).toBeNull();
    expect(solveGoal(planOf({ goal: Number.NaN }), RATES)).toBeNull();
    expect(solveGoal({ ...planOf(), goal: undefined } as unknown as FundPlan, RATES)).toBeNull();
  });

  it('いまの計画で届いていれば、道は出さない (ちょうども届いている)', () => {
    const a = solved({ goal: 500 });
    expect([a.kind, a.goal, a.met, a.routes]).toEqual(['cash', 500, true, []]);
    expect(a.current).toBeCloseTo(553.141414, 5);
    const exact = solved({ goal: cash3(planOf()) });
    expect(exact.met).toBe(true);
    expect(solved({ goal: cash3(planOf()) + 0.001 }).met).toBe(false);
  });

  it('現金の目標は 3 つの道・どの道も届き、届く数は目標以上', () => {
    const a = solved({ goal: 1000 });
    expect(a.met).toBe(false);
    expect(a.routes.map((r) => [r.key, r.reachable])).toEqual([['sales', true], ['costs', true], ['funds', true]]);
    for (const r of a.routes) {
      expect(r.reached).toBeGreaterThanOrEqual(1000);
      expect(r.reached).toBe(cash3(r.plan));
      expect(r.result.years[2]!.cash).toBe(r.reached);
    }
  });

  it('売上の道: 6 つの売上の欄だけを同じ倍率で増やし、切り上げる。いちばん小さい倍率で届く', () => {
    const r = route(solved({ goal: 1000 }), 'sales');
    const p = r.plan;
    expect([p.salesReduced1, p.salesReduced2, p.salesReduced3, p.salesStandard1, p.salesStandard2, p.salesStandard3]).toEqual([697, 1045, 1278, 697, 929, 1162]);
    expect({ ...p, salesReduced1: 600, salesReduced2: 900, salesReduced3: 1100, salesStandard1: 600, salesStandard2: 800, salesStandard3: 1000 }).toEqual(planOf({ goal: 1000 }));
    expect(r.reached).toBeCloseTo(1000.47, 2);
    // 1 万円でも少なければ届かない (いちばん大きい欄を 1 つ戻す)。
    expect(cash3({ ...p, salesReduced3: 1277 })).toBeLessThan(1000);
  });

  it('経費の道: 人件費と経費の欄だけを同じ割合で減らし、切り捨てる', () => {
    const r = route(solved({ goal: 1000 }), 'costs');
    const p = r.plan;
    expect([p.labor1, p.labor2, p.labor3, p.other1, p.other2, p.other3]).toEqual([391, 489, 587, 244, 269, 293]);
    expect({ ...p, labor1: 480, labor2: 600, labor3: 720, other1: 300, other2: 330, other3: 360 }).toEqual(planOf({ goal: 1000 }));
    expect(r.reached).toBeCloseTo(1002.19, 2);
  });

  it('資金の道: 自己資金だけを足す (万円に切り上げ)。1 万円少なければ届かない', () => {
    const r = route(solved({ goal: 1000 }), 'funds');
    expect(r.plan).toEqual(planOf({ goal: 1000, own: 947 }));
    expect(r.reached).toBeCloseTo(1000.141414, 5);
    expect(cash3({ ...r.plan, own: 946 })).toBeLessThan(1000);
  });

  it('利益の目標は、資金の道を出さない (資金を足しても利益は変わらない)', () => {
    const a = solved({ goal: 300, goalKind: 'profit' });
    expect(a.kind).toBe('profit');
    expect(a.current).toBeCloseTo(computeFundPlan(planOf(), RATES).years[2]!.afterTax, 9);
    expect(a.routes.map((r) => r.key)).toEqual(['sales', 'costs']);
    for (const r of a.routes) {
      expect(r.reachable).toBe(true);
      expect(r.reached).toBeGreaterThanOrEqual(300);
      expect(r.reached).toBe(r.result.years[2]!.afterTax);
      expect(r.reached).toBeLessThan(303);
    }
  });

  it('届かない道は、いちばん大きく動かした計画を持つ', () => {
    const a = solved({ goal: 90_000 });
    const sales = route(a, 'sales');
    expect(sales.reachable).toBe(false);
    expect(sales.plan.salesReduced1).toBe(600 * MAX_SALES_FACTOR);
    expect(sales.reached).toBeLessThan(90_000);
    expect(sales.reached).toBe(cash3(sales.plan));
    const costs = route(a, 'costs');
    expect(costs.reachable).toBe(false);
    expect([costs.plan.labor1, costs.plan.other3]).toEqual([0, 0]);
    expect(route(a, 'funds').reachable).toBe(true);
    // 足す資金にも天井が在る。
    const far = route(solved({ goal: 200_000 }), 'funds');
    expect(far.reachable).toBe(false);
    expect(far.plan.own).toBe(500 + MAX_ADDED_FUNDS);
  });

  it('ちょうど天井で届く目標は、届く', () => {
    const top = cash3(planOf({ own: 500 + MAX_ADDED_FUNDS }));
    const r = route(solved({ goal: top }), 'funds');
    expect(r.reachable).toBe(true);
    expect(r.plan.own).toBe(500 + MAX_ADDED_FUNDS);
  });

  it('二分探索の途中の点でちょうど届く目標は、その点を採る (1 万円も余分に足さない)', () => {
    // 足す資金の幅 0〜10 万の、最初の半分の点 (5 万)。
    const half = 500 + MAX_ADDED_FUNDS / 2;
    expect(route(solved({ goal: cash3(planOf({ own: half })) }), 'funds').plan.own).toBe(half);
  });

  it('欄のマイナス・読めない数は 0 として動かす', () => {
    const r = route(solved({ goal: 1000, own: -50 }), 'funds');
    expect(r.plan.own).toBeGreaterThan(0);
    expect(r.reached).toBeGreaterThanOrEqual(1000);
    expect(r.reached).toBeLessThan(1001);
  });
});

describe('goalHeadline / goalRouteLines —— 文で言う', () => {
  it('見出し: 届いている・あといくら (種類ごと)', () => {
    expect(goalHeadline(solved({ goal: 500 }))).toBe('いまの計画では、3年目の終わりの現金は 553 万円です。目標の 500 万円に届いています。');
    expect(goalHeadline(solved({ goal: 1000 }))).toBe('いまの計画では、3年目の終わりの現金は 553 万円です。目標の 1,000 万円まで、あと 447 万円です。');
    expect(goalHeadline(solved({ goal: 300, goalKind: 'profit' }))).toBe('いまの計画では、3年目の利益は 89 万円です。目標の 300 万円まで、あと 211 万円です。');
  });

  it('売上の道', () => {
    expect(lines({ goal: 1000 }, 'sales')).toEqual([
      '売上を 16% 増やします。年ごとに 1,394・1,974・2,440 万円 (月の平均 116・165・203 万円) です。',
      '3年目の終わりの現金は 1,000 万円になります (目標 1,000 万円)。',
    ]);
  });

  it('経費の道・資金の道', () => {
    expect(lines({ goal: 1000 }, 'costs')).toEqual([
      '人件費と経費を、年ごとに 780・930・1,080 万円から 635・758・880 万円へ減らします。',
      '3年目の終わりの現金は 1,002 万円になります (目標 1,000 万円)。',
    ]);
    expect(lines({ goal: 1000 }, 'funds')).toEqual([
      '自己資金を 447 万円足します (借入で足すと、利息と返済のぶん、もう少し要ります)。',
      '3年目の終わりの現金は 1,000 万円になります (目標 1,000 万円)。',
    ]);
  });

  it('利益の目標は、利益で言う', () => {
    expect(lines({ goal: 300, goalKind: 'profit' }, 'sales')[1]).toBe('3年目の利益は 300 万円になります (目標 300 万円)。');
  });

  it('届かない道・売上が 0 の計画・途中で足りなくなる月', () => {
    expect(lines({ goal: 90_000 }, 'costs')).toEqual([
      '人件費と経費を、年ごとに 780・930・1,080 万円から 0・0・0 万円へ減らします。',
      'この道だけでは届きません (いちばん大きく動かしても、3年目の終わりの現金は 2,786 万円)。',
    ]);
    expect(lines({ goal: 1000, ...NO_SALES, start: '2027-04' }, 'sales')).toEqual([
      '売上の欄がどれも 0 なので、倍率では求められません。先に、おおよその売上を入れてください。',
      'この道だけでは届きません (いちばん大きく動かしても、3年目の終わりの現金は △2,501 万円)。',
      '途中の2027年10月に、現金が足りなくなります (いちばん少ない2030年3月で △2,501 万円)。',
    ]);
    expect(lines({ goal: 300, goalKind: 'profit', ...NO_SALES }, 'costs')[1]).toContain('3年目の利益は');
  });

  it('片方の売上だけが 0 でも、倍率で言う', () => {
    const only = { goal: 1000, salesReduced1: 0, salesReduced2: 0, salesReduced3: 0 };
    expect(lines(only, 'sales')[0]).toMatch(/^売上を \d+% 増やします。/);
  });
});
