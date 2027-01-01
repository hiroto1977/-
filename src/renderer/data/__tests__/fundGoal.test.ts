/**
 * 3 年後の目標から逆算する純関数の検査 (2026-12-31)。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SCHEDULE_PARAMS } from '../../../shared/taxConsumptionSchedule';
import { FUND_PLAN_EXAMPLE, FUND_PLAN_NUMBER_KEYS, computeFundPlan, type FundPlan, type FundPlanRates, type FundPlanResult } from '../fundPlan';
import type { CycleMonth } from '../fundCycle';
import {
  GOAL_ROUTE_KEYS,
  GOAL_ROUTE_LABELS,
  GOAL_SPREADS,
  GOAL_SPREAD_LABELS,
  GOAL_WEIGHT_LABELS,
  goalSpreadOf,
  ownSpreadValue,
  spreadEven,
  spreadStill,
  sanitizeGoalSpread,
  MAX_ADDED_FUNDS,
  MAX_SALES_FACTOR,
  PACE_ITEMS,
  PACE_ITEM_LABELS,
  PACE_LABEL,
  cyclePace,
  goalProgress,
  paceApplies,
  planAtPace,
  profitTrack,
  sameNumbers,
  goalFundsNote,
  goalHeadline,
  goalMetric,
  goalRouteLines,
  goalRows,
  goalTaxNote,
  goalWhat,
  goalsOf,
  unpaidAtYearEnd,
  MAX_TYPED_CUT,
  MAX_TYPED_UP,
  MIX_CUTS,
  MIX_SIDES,
  MIX_TYPED_SPECS,
  MIX_UPS,
  mixHeld,
  mixHeldNote,
  mixTypedValue,
  mixUpValue,
  mixValue,
  typedMix,
  sanitizeMixCut,
  sanitizeMixUp,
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
    expect(GOAL_ROUTE_KEYS).toEqual(['sales', 'costs', 'rate', 'both', 'funds']);
    expect(GOAL_ROUTE_LABELS).toEqual({ sales: '売上を増やす', costs: '人件費と経費を減らす', rate: '原価率 (仕入れの割合) を下げる', both: '売上を増やし、費用も減らす', funds: '始めるときの資金を足す' });
    expect(MAX_SALES_FACTOR).toBe(20);
    expect(MAX_ADDED_FUNDS).toBe(100_000);
  });
});

describe('goalMetric —— 目標と比べる数', () => {
  const r = computeFundPlan(planOf(), RATES);
  it('現金の目標は、目標の年の終わりの現金・利益の目標は、その年の税金を引いた後の利益', () => {
    expect(goalMetric(r, 'cash', 3)).toBe(r.years[2]!.cash);
    expect(goalMetric(r, 'profit', 3)).toBe(r.years[2]!.afterTax);
    expect(r.years[2]!.cash).not.toBe(r.years[2]!.afterTax);
    expect([goalMetric(r, 'cash', 1), goalMetric(r, 'cash', 2)]).toEqual([r.years[0]!.cash, r.years[1]!.cash]);
    expect([goalMetric(r, 'profit', 1), goalMetric(r, 'profit', 2)]).toEqual([r.years[0]!.afterTax, r.years[1]!.afterTax]);
    expect(new Set([r.years[0]!.cash, r.years[1]!.cash, r.years[2]!.cash, r.years[0]!.afterTax, r.years[1]!.afterTax, r.years[2]!.afterTax]).size).toBe(6);
  });
  it('知らない種類は、現金として読む', () => {
    expect(goalMetric(r, 'x', 3)).toBe(r.years[2]!.cash);
  });
  it('goalWhat: 目標の数字の呼び名', () => {
    expect([goalWhat('cash', 3), goalWhat('profit', 3), goalWhat('cash', 1), goalWhat('profit', 2), goalWhat('x', 2)]).toEqual([
      '3年目の終わりの現金', '3年目の利益', '1年目の終わりの現金', '2年目の利益', '2年目の終わりの現金',
    ]);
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

  it('現金の目標は 5 つの道・どの道も届き、届く数は目標以上', () => {
    const a = solved({ goal: 1000 });
    expect(a.met).toBe(false);
    expect(a.routes.map((r) => [r.key, r.reachable])).toEqual([['sales', true], ['costs', true], ['rate', true], ['both', true], ['funds', true]]);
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

  it('混ぜる道: 売上を増やす割合と、人件費と経費を減らす割合を同じにして、両方を動かす (売上は切り上げ・費用は切り捨て)', () => {
    const r = route(solved({ goal: 1000 }), 'both');
    const p = r.plan;
    expect([p.salesReduced1, p.salesReduced2, p.salesReduced3, p.salesStandard1, p.salesStandard2, p.salesStandard3]).toEqual([652, 977, 1194, 652, 869, 1086]);
    expect([p.labor1, p.labor2, p.labor3, p.other1, p.other2, p.other3]).toEqual([439, 548, 658, 274, 301, 329]);
    // 売上と費用の欄のほかは、そのまま。
    expect({
      ...p,
      salesReduced1: 600, salesReduced2: 900, salesReduced3: 1100, salesStandard1: 600, salesStandard2: 800, salesStandard3: 1000,
      labor1: 480, labor2: 600, labor3: 720, other1: 300, other2: 330, other3: 360,
    }).toEqual(planOf({ goal: 1000 }));
    expect(r.reached).toBeCloseTo(1000.22, 2);
    // 売上だけ・費用だけの道より、それぞれの動かす量は小さい。
    expect(p.salesReduced1).toBeLessThan(route(solved({ goal: 1000 }), 'sales').plan.salesReduced1);
    expect(p.labor1).toBeGreaterThan(route(solved({ goal: 1000 }), 'costs').plan.labor1);
    // 届かないときは、売上を 2 倍・費用を 0 にした計画を持つ。
    const far = route(solved({ goal: 90_000 }), 'both');
    expect([far.reachable, far.plan.salesReduced1, far.plan.salesStandard3, far.plan.labor1, far.plan.other3]).toEqual([false, 1200, 2000, 0, 0]);
    expect(far.reached).toBeCloseTo(5268.44, 2);
    // 費用だけでは届かず、売上と混ぜれば届く目標も在る (利益 1,200 万円)。
    expect(solved({ goal: 1200, goalKind: 'profit' }).routes.map((x) => [x.key, x.reachable])).toEqual([['sales', true], ['costs', false], ['rate', false], ['both', true]]);
  });

  it('混ぜる道の、費用を減らす割合の選択肢。知らない値は「売上と同じ割合」(null)', () => {
    expect(MIX_CUTS).toEqual([5, 10, 15, 20, 30, 40, 50]);
    for (const c of MIX_CUTS) expect([sanitizeMixCut(c), sanitizeMixCut(String(c))]).toEqual([c, c]);
    for (const raw of [null, undefined, '', 0, 7, '7', 100, '5 ', '05', 0.05, {}, ['5'], [5], true]) expect(sanitizeMixCut(raw)).toBeNull();
  });

  it('★ 混ぜる道: 費用を減らす割合を決めると、その分を減らしたうえで、売上を増やす割合を求める', () => {
    const cutOf = (over: Partial<FundPlan>, cut: unknown): GoalAnswer => solveGoal(planOf(over), RATES, cut) as GoalAnswer;
    const nums = (r: GoalRoute): number[][] => [
      [r.plan.salesReduced1, r.plan.salesReduced2, r.plan.salesReduced3, r.plan.salesStandard1, r.plan.salesStandard2, r.plan.salesStandard3],
      [r.plan.labor1, r.plan.labor2, r.plan.labor3, r.plan.other1, r.plan.other2, r.plan.other3],
    ];
    // 決めない (null・知らない値) なら、売上と同じ割合 (今までと同じ答え)。
    const same = nums(route(solved({ goal: 1000 }), 'both'));
    expect(same).toEqual([[652, 977, 1194, 652, 869, 1086], [439, 548, 658, 274, 301, 329]]);
    for (const raw of [null, 7, '', 0]) {
      const a = cutOf({ goal: 1000 }, raw);
      expect([a.mixCut, nums(route(a, 'both'))]).toEqual([null, same]);
    }
    expect(solved({ goal: 1000 }).mixCut).toBeNull();
    // 5% 減らすと決める: 費用は 5% 減 (切り捨て)・売上は 12% 増で届く (同じ割合の 9% より多い)。
    const five = cutOf({ goal: 1000 }, 5);
    expect(five.mixCut).toBe(5);
    expect(nums(route(five, 'both'))).toEqual([[671, 1006, 1229, 671, 894, 1118], [456, 570, 684, 285, 313, 342]]);
    expect([route(five, 'both').reachable, route(five, 'both').reached]).toEqual([true, expect.closeTo(1000.5, 1)]);
    // 10% 減らすと決める (文字でも同じ): 売上は 7% 増で届く。
    expect(nums(route(cutOf({ goal: 1000 }, 10), 'both'))).toEqual([[645, 967, 1181, 645, 859, 1074], [432, 540, 648, 270, 297, 324]]);
    expect(nums(route(cutOf({ goal: 1000 }, '10'), 'both'))).toEqual(nums(route(cutOf({ goal: 1000 }, 10), 'both')));
    // 混ぜる道のほかの道は、決めた割合で変わらない。
    for (const key of ['sales', 'costs', 'funds']) expect(route(five, key)).toEqual(route(solved({ goal: 1000 }), key));
    // 売上と費用の欄のほかは、そのまま。
    expect({
      ...route(five, 'both').plan,
      salesReduced1: 600, salesReduced2: 900, salesReduced3: 1100, salesStandard1: 600, salesStandard2: 800, salesStandard3: 1000,
      labor1: 480, labor2: 600, labor3: 720, other1: 300, other2: 330, other3: 360,
    }).toEqual(planOf({ goal: 1000 }));
  });

  it('混ぜる道: 決めた割合で減らすだけで届くなら、売上は変えない。届かないときは、売上を 20 倍にした計画を持つ', () => {
    const cutOf = (over: Partial<FundPlan>, cut: unknown): GoalRoute => route(solveGoal(planOf(over), RATES, cut) as GoalAnswer, 'both');
    const alone = cutOf({ goal: 1000 }, 20);
    expect([alone.reachable, alone.plan.salesReduced1, alone.plan.salesStandard3, alone.plan.labor1, alone.plan.other3]).toEqual([true, 600, 1000, 384, 288]);
    expect(alone.reached).toBeCloseTo(1033.08, 2);
    expect(alone.result).toEqual(computeFundPlan(alone.plan, RATES));
    // ちょうど目標と同じでも、売上は変えない (30% 減らした計画の現金を、そのまま目標に置く)。
    const exact = cash3(planOf({ labor1: 336, labor2: 420, labor3: 504, other1: 210, other2: 231, other3: 252 }));
    expect(exact).toBeCloseTo(1251.53, 2);
    const edge = cutOf({ goal: exact }, 30);
    expect([edge.reachable, edge.plan.salesReduced1, edge.plan.labor1, edge.reached]).toEqual([true, 600, 336, exact]);
    // 目標がそれより少しでも大きければ、売上を増やす。
    expect(cutOf({ goal: exact + 1 }, 30).plan.salesReduced1).toBeGreaterThan(600);
    // 50% まで選べる (整数で数えるので、割合の端数で 1 万円ずれない)。
    const half = cutOf({ goal: 700, goalKind: 'profit' }, 50);
    expect([half.plan.labor1, half.plan.labor2, half.plan.other2, half.plan.salesReduced1]).toEqual([240, 300, 165, 755]);
    // 届かないとき。
    const far = cutOf({ goal: 90_000 }, 20);
    expect([far.reachable, far.plan.salesReduced1, far.plan.salesStandard3, far.plan.labor1]).toEqual([false, 12_000, 20_000, 384]);
    expect(far.reached).toBeCloseTo(47_728.86, 2);
    // 売上の欄に端数が在るとき: 売上は切り上げて欄に入れる。
    expect(cutOf({ goal: 1000, salesReduced1: 600.4 }, 20).plan.salesReduced1).toBe(601);
  });

  it('混ぜる道の、売上を増やす割合の選択肢。選択欄の値は up を頭に付ける。知らない値は null', () => {
    expect(MIX_UPS).toEqual([5, 10, 20, 30, 50, 100]);
    expect(MIX_UPS.map(mixUpValue)).toEqual(['up5', 'up10', 'up20', 'up30', 'up50', 'up100']);
    for (const u of MIX_UPS) expect(sanitizeMixUp(`up${u}`)).toBe(u);
    // 数字だけの値は、費用を減らす割合のほう (売上の割合としては読まない)。
    for (const raw of [null, undefined, '', 5, '5', 10, 'up', 'up7', 'UP10', ' up10', 'up10 ', 'up05', 'up1000', ['up10'], {}, true]) expect(sanitizeMixUp(raw)).toBeNull();
    // 費用の割合の読み手は、up の付いた値を読まない (2 つの決め方は、同時に立たない)。
    for (const u of MIX_UPS) expect(sanitizeMixCut(mixUpValue(u))).toBeNull();
  });

  it('自分で打つ割合: 側・上限・欄の宣言・値の形', () => {
    expect(MIX_SIDES).toEqual(['cut', 'up']);
    expect([MAX_TYPED_CUT, MAX_TYPED_UP]).toEqual([99, 1900]);
    expect(MIX_TYPED_SPECS).toEqual({
      cut: { label: '人件費と経費を減らす割合 (%)', kind: 'percent', min: 1, max: 99, refusedBy: 'judgement' },
      up: { label: '売上を増やす割合 (%)', kind: 'percent', min: 1, max: 1900, sane: 1900, refusedBy: 'judgement' },
    });
    expect([mixTypedValue('cut', ''), mixTypedValue('up', ''), mixTypedValue('cut', '12.5'), mixTypedValue('up', 'abc')]).toEqual(['cut:', 'up:', 'cut:12.5', 'up:abc']);
  });

  it('★ typedMix: 自分で打つ形の値だけを読む。割合は、読めて範囲の中のときだけ数 (空欄・読めない字・1% 未満・上限の外は null)', () => {
    // 自分で打つ形でない値 (選択肢の値・同じ割合・字でない値) は null。
    for (const raw of [null, undefined, '', 5, '5', 'up5', 'cut', 'up', 'CUT:5', ' cut:5', ['cut:5'], {}, true]) expect(typedMix(raw)).toBeNull();
    const of = (raw: string): unknown[] => {
      const t = typedMix(raw);
      return [t?.side, t?.text, t?.pct];
    };
    // 減らす側: 1〜99 (小数・全角・% 付き・前後の空白も読む)。
    expect(of('cut:')).toEqual(['cut', '', null]);
    expect(of('cut:5')).toEqual(['cut', '5', 5]);
    expect(of('cut:12.5')).toEqual(['cut', '12.5', 12.5]);
    expect(of('cut:１２')).toEqual(['cut', '１２', 12]);
    expect(of('cut:5%')).toEqual(['cut', '5%', 5]);
    expect(of('cut: 5 ')).toEqual(['cut', ' 5 ', 5]);
    expect([of('cut:1')[2], of('cut:99')[2]]).toEqual([1, 99]);
    for (const bad of ['0', '0.5', '99.5', '100', '-5', 'abc', '1e1', '12,5', 'cut:5']) expect(of(`cut:${bad}`)).toEqual(['cut', bad, null]);
    // 増やす側: 1〜1,900 (100 を超えてよい)。
    expect(of('up:')).toEqual(['up', '', null]);
    expect(of('up:7.5')).toEqual(['up', '7.5', 7.5]);
    expect([of('up:1')[2], of('up:150')[2], of('up:1900')[2]]).toEqual([1, 150, 1900]);
    for (const bad of ['0', '0.5', '1901', '-5', 'abc', 'cut:5']) expect(of(`up:${bad}`)).toEqual(['up', bad, null]);
  });

  it('★ typedMix: 小数は 2 桁まで。3 桁以上は、丸めて数えずに断る (tooFine) —— 面が、その理由を言う', () => {
    const fine = (raw: string): unknown[] => [typedMix(raw)?.pct, typedMix(raw)?.tooFine];
    // 2 桁までは読む (10.4 のように、2 進で割り切れない数も)。
    for (const [raw, pct] of [['cut:10.4', 10.4], ['cut:12.5', 12.5], ['cut:33.33', 33.33], ['cut:98.99', 98.99], ['cut:5', 5], ['up:1.4', 1.4], ['up:1899.99', 1899.99]] as const) {
      expect([raw, ...fine(raw)]).toEqual([raw, pct, false]);
    }
    // 3 桁以上は断る。
    for (const raw of ['cut:33.333', 'cut:12.345', 'cut:1.001', 'up:7.125', 'up:33.333333333333333333']) expect([raw, ...fine(raw)]).toEqual([raw, null, true]);
    // 空欄・読めない字・範囲の外は、関門が言う (小数の桁の話ではない)。
    for (const raw of ['cut:', 'cut:abc', 'cut:0.07e', 'cut:0.001', 'cut:99.001', 'up:', 'up:1900.001']) expect([raw, ...fine(raw)]).toEqual([raw, null, false]);
    // 出さない理由の文は、どちらで止めているかで変わる。
    const note = (raw: string): string => mixHeldNote(typedMix(raw) as NonNullable<ReturnType<typeof typedMix>>);
    expect([note('cut:'), note('up:abc'), note('cut:100')]).toEqual(Array(3).fill('割合を決めるまで、この道の数字は出しません。'));
    expect([note('cut:33.333'), note('up:7.125')]).toEqual(Array(2).fill('小数は 2 桁までで打ってください。直すまで、この道の数字は出しません。'));
    // 3 桁以上の間は、止める (同じ割合の道を数えておくだけ)。
    const a = solveGoal(planOf({ goal: 1000 }), RATES, 'cut:33.333') as GoalAnswer;
    expect([a.mixCut, a.mixUp, mixHeld(a), a.mixTyped]).toEqual([null, null, true, { side: 'cut', text: '33.333', pct: null, tooFine: true }]);
    expect(route(a, 'both')).toEqual(route(solved({ goal: 1000 }), 'both'));
  });

  it('★ 小数の割合でも、欄に入れる数は 1 万円ずれない (整数で数える)', () => {
    const both = (over: Partial<FundPlan>, mix: string): FundPlan => route(solveGoal(planOf(over), RATES, mix) as GoalAnswer, 'both').plan;
    // 1,375 万円を 10.4% 減らすと、ちょうど 1,232 万円 (小数のまま掛けると 1,231.99… になって、切り捨てで 1,231)。
    expect((1375 * (100 - 10.4)) / 100).toBeLessThan(1232);
    expect(both({ goal: 1000, labor1: 1375, other2: 1375 }, 'cut:10.4')).toMatchObject({ labor1: 1232, other2: 1232 });
    // 20,500 万円を 1.4% 増やすと、ちょうど 20,787 万円 (小数のまま掛けると 20,787.00…01 になって、切り上げで 20,788)。
    expect((20_500 * (100 + 1.4)) / 100).toBeGreaterThan(20_787);
    expect(both({ goal: 90_000, salesReduced1: 20_500, salesStandard3: 20_500 }, 'up:1.4')).toMatchObject({ salesReduced1: 20_787, salesStandard3: 20_787 });
    // 割り切れないときは、届く側へ丸める (費用は切り捨て・売上は切り上げ)。
    expect(both({ goal: 1000, labor1: 1001 }, 'cut:10.4').labor1).toBe(896);
    expect(both({ goal: 90_000, salesReduced1: 1001 }, 'up:1.4').salesReduced1).toBe(1016);
  });

  it('★ 混ぜる道: 自分で打った割合で数える (選択肢に無い割合・小数・100% を超える売上)', () => {
    const of = (over: Partial<FundPlan>, mix: unknown): GoalAnswer => solveGoal(planOf(over), RATES, mix) as GoalAnswer;
    const nums = (r: GoalRoute): number[][] => [
      [r.plan.salesReduced1, r.plan.salesReduced2, r.plan.salesReduced3, r.plan.salesStandard1, r.plan.salesStandard2, r.plan.salesStandard3],
      [r.plan.labor1, r.plan.labor2, r.plan.labor3, r.plan.other1, r.plan.other2, r.plan.other3],
    ];
    // 選択肢と同じ数を打てば、選択肢と同じ答え (決め方だけが「自分で打つ」)。
    const five = of({ goal: 1000 }, 'cut:5');
    expect([five.mixCut, five.mixUp, five.mixTyped]).toEqual([5, null, { side: 'cut', text: '5', pct: 5, tooFine: false }]);
    expect(route(five, 'both')).toEqual(route(of({ goal: 1000 }, 5), 'both'));
    const upFive = of({ goal: 1000 }, 'up:5');
    expect([upFive.mixCut, upFive.mixUp, upFive.mixTyped]).toEqual([null, 5, { side: 'up', text: '5', pct: 5, tooFine: false }]);
    expect(route(upFive, 'both')).toEqual(route(of({ goal: 1000 }, 'up5'), 'both'));
    // 選択肢から選んだとき・同じ割合のときは、打った字を持たない。
    expect([of({ goal: 1000 }, 5).mixTyped, of({ goal: 1000 }, 'up5').mixTyped, of({ goal: 1000 }, '').mixTyped, solved({ goal: 1000 }).mixTyped]).toEqual([null, null, null, null]);
    // 選択肢に無い割合: 費用を 7% 減らす → 売上は 10% 増で届く。小数 12.5% → 売上は 5% 増。
    const seven = of({ goal: 1000 }, 'cut:7');
    expect(nums(route(seven, 'both'))).toEqual([[660, 989, 1209, 660, 880, 1099], [446, 558, 669, 279, 306, 334]]);
    const frac = of({ goal: 1000 }, 'cut:12.5');
    expect(frac.mixCut).toBe(12.5);
    expect(nums(route(frac, 'both'))).toEqual([[631, 946, 1157, 631, 841, 1052], [420, 525, 630, 262, 288, 315]]);
    expect(route(frac, 'both').result).toEqual(computeFundPlan(route(frac, 'both').plan, RATES));
    expect(goalRouteLines(route(frac, 'both'), planOf({ goal: 1000 }), frac)).toEqual([
      '売上を 5% 増やします。年ごとに 1,262・1,787・2,209 万円 (月の平均 105・149・184 万円) です。',
      '人件費と経費を、12.5% 減らすと決めて、年ごとに 780・930・1,080 万円から 682・813・945 万円へ減らします。',
      '3年目の終わりの現金は 1,000 万円になります (目標 1,000 万円)。',
      'このとき、3年目の利益は 213 万円です (いまの計画では 89 万円)。',
    ]);
    // 売上を 7.5% 増やす → 費用は 10% 減で届く。
    const upFrac = of({ goal: 1000 }, 'up:7.5');
    expect(nums(route(upFrac, 'both'))).toEqual([[645, 968, 1183, 645, 860, 1075], [433, 541, 649, 270, 297, 324]]);
    expect(goalRouteLines(route(upFrac, 'both'), planOf({ goal: 1000 }), upFrac).slice(0, 2)).toEqual([
      '売上を、7.5% 増やすと決めて、年ごとに 1,290・1,828・2,258 万円 (月の平均 108・152・188 万円) にします。',
      '人件費と経費を 10% 減らします。年ごとに 780・930・1,080 万円から 703・838・973 万円へ減らします。',
    ]);
    // 売上を 150% 増やす (選択肢は 100% まで): 増やすだけで届く。
    const big = of({ goal: 3000 }, 'up:150');
    expect([big.mixUp, nums(route(big, 'both'))]).toEqual([150, [[1500, 2250, 2750, 1500, 2000, 2500], [480, 600, 720, 300, 330, 360]]]);
    // 端: 費用を 99% 減らす・売上を 1,900% 増やす (売上の道の天井と同じ 20 倍)。
    expect(nums(route(of({ goal: 700, goalKind: 'profit' }, 'cut:99'), 'both'))).toEqual([[600, 900, 1100, 600, 800, 1000], [4, 6, 7, 3, 3, 3]]);
    const top = route(of({ goal: 90_000 }, 'up:1900'), 'both');
    expect([top.reachable, nums(top)]).toEqual([false, [[12_000, 18_000, 22_000, 12_000, 16_000, 20_000], [0, 0, 0, 0, 0, 0]]]);
    // 混ぜる道のほかの道は、打った割合で変わらない。
    for (const key of ['sales', 'costs', 'funds']) expect(route(frac, key)).toEqual(route(solved({ goal: 1000 }), key));
  });

  it('★ 自分で打つ割合が決まるまで (空欄・読めない・範囲の外) は、割合を持たない (mixHeld)。選択欄の値は、字の無い形', () => {
    const of = (mix: unknown): GoalAnswer => solveGoal(planOf({ goal: 1000 }), RATES, mix) as GoalAnswer;
    for (const raw of ['cut:', 'cut:abc', 'cut:0', 'cut:100', 'up:', 'up:1901']) {
      const a = of(raw);
      expect([raw, a.mixCut, a.mixUp, a.mixTyped?.pct, mixHeld(a)]).toEqual([raw, null, null, null, true]);
      // 数えておくのは、同じ割合の道 (面は、その数字を出さない)。
      expect(route(a, 'both')).toEqual(route(solved({ goal: 1000 }), 'both'));
    }
    // 割合が決まっていれば・選択肢から選んだとき・同じ割合のときは、止めない。
    for (const raw of ['cut:5', 'up:150', 5, 'up5', '', null]) expect([raw, mixHeld(of(raw))]).toEqual([raw, false]);
    // 選択欄の値: 打った字に依らず、側だけを言う。
    expect(['cut:', 'cut:12.5', 'cut:abc', 'up:', 'up:150', 'up:x'].map((raw) => mixValue(of(raw)))).toEqual(['cut:', 'cut:', 'cut:', 'up:', 'up:', 'up:']);
  });

  it('mixValue: 選択欄のいまの値 (同じ割合は空・費用の割合は数字・売上の割合は up 付き)', () => {
    const of = (mix: unknown): string => mixValue(solveGoal(planOf({ goal: 1000 }), RATES, mix) as GoalAnswer);
    expect([of(null), of(''), of('up7'), of(20), of('20'), of('up20'), of('up100')]).toEqual(['', '', '', '20', '20', 'up20', 'up100']);
  });

  it('★ 混ぜる道: 売上を増やす割合を決めると、その分を増やしたうえで、人件費と経費を減らす割合を求める', () => {
    const upOf = (over: Partial<FundPlan>, mix: unknown): GoalAnswer => solveGoal(planOf(over), RATES, mix) as GoalAnswer;
    const nums = (r: GoalRoute): number[][] => [
      [r.plan.salesReduced1, r.plan.salesReduced2, r.plan.salesReduced3, r.plan.salesStandard1, r.plan.salesStandard2, r.plan.salesStandard3],
      [r.plan.labor1, r.plan.labor2, r.plan.labor3, r.plan.other1, r.plan.other2, r.plan.other3],
    ];
    // 知らない値は、同じ割合 (今までと同じ答え)。
    const same = nums(route(solved({ goal: 1000 }), 'both'));
    for (const raw of ['up7', 'up', 'UP10', ' up10']) {
      const a = upOf({ goal: 1000 }, raw);
      expect([a.mixCut, a.mixUp, nums(route(a, 'both'))]).toEqual([null, null, same]);
    }
    expect(solved({ goal: 1000 }).mixUp).toBeNull();
    expect(upOf({ goal: 1000 }, 20).mixUp).toBeNull();
    // 5% 増やすと決める: 売上は 5% 増 (切り上げ)・費用は 13% 減で届く (同じ割合の 9% より多い)。
    const five = upOf({ goal: 1000 }, 'up5');
    expect([five.mixCut, five.mixUp]).toEqual([null, 5]);
    expect(nums(route(five, 'both'))).toEqual([[630, 945, 1155, 630, 840, 1050], [419, 524, 628, 262, 288, 314]]);
    expect([route(five, 'both').reachable, route(five, 'both').reached]).toEqual([true, expect.closeTo(1000.33, 2)]);
    expect(route(five, 'both').result).toEqual(computeFundPlan(route(five, 'both').plan, RATES));
    // 10% 増やすと決める: 費用は 7% 減で届く。
    expect(nums(route(upOf({ goal: 1000 }, 'up10'), 'both'))).toEqual([[660, 990, 1210, 660, 880, 1100], [446, 558, 669, 279, 307, 334]]);
    // 混ぜる道のほかの道は、決めた割合で変わらない。
    for (const key of ['sales', 'costs', 'funds']) expect(route(five, key)).toEqual(route(solved({ goal: 1000 }), key));
    // 売上と費用の欄のほかは、そのまま。
    expect({
      ...route(five, 'both').plan,
      salesReduced1: 600, salesReduced2: 900, salesReduced3: 1100, salesStandard1: 600, salesStandard2: 800, salesStandard3: 1000,
      labor1: 480, labor2: 600, labor3: 720, other1: 300, other2: 330, other3: 360,
    }).toEqual(planOf({ goal: 1000 }));
  });

  it('混ぜる道: 決めた割合で売上を増やすだけで届くなら、費用は変えない。届かないときは、費用を 0 にした計画を持つ', () => {
    const upOf = (over: Partial<FundPlan>, mix: unknown): GoalRoute => route(solveGoal(planOf(over), RATES, mix) as GoalAnswer, 'both');
    const alone = upOf({ goal: 1000 }, 'up20');
    expect([alone.reachable, alone.plan.salesReduced1, alone.plan.salesStandard3, alone.plan.labor1, alone.plan.other3]).toEqual([true, 720, 1200, 480, 360]);
    expect(alone.reached).toBeCloseTo(1092.18, 2);
    // ちょうど目標と同じでも、費用は変えない (20% 増やした計画の現金を、そのまま目標に置く)。
    const exact = cash3(planOf({ salesReduced1: 720, salesReduced2: 1080, salesReduced3: 1320, salesStandard1: 720, salesStandard2: 960, salesStandard3: 1200 }));
    expect(exact).toBeCloseTo(1092.18, 2);
    const edge = upOf({ goal: exact }, 'up20');
    expect([edge.reachable, edge.plan.salesReduced1, edge.plan.labor1, edge.reached]).toEqual([true, 720, 480, exact]);
    // 目標がそれより少しでも大きければ、費用を減らす。
    expect(upOf({ goal: exact + 1 }, 'up20').plan.labor1).toBe(479);
    // 100% まで選べる (整数で数えるので、割合の端数で 1 万円ずれない)。
    const twice = upOf({ goal: 1000 }, 'up100');
    expect([twice.plan.salesReduced1, twice.plan.salesReduced2, twice.plan.salesStandard3, twice.plan.labor1]).toEqual([1200, 1800, 2000, 480]);
    expect(upOf({ goal: 1200, goalKind: 'profit' }, 'up50').plan).toMatchObject({ salesReduced1: 900, salesStandard2: 1200, labor1: 73, labor2: 91, other1: 45, other3: 54 });
    // 届かないとき (費用を 0 にしても届かない)。
    const far = upOf({ goal: 90_000 }, 'up20');
    expect([far.reachable, far.plan.salesReduced1, far.plan.salesStandard3, far.plan.labor1, far.plan.other3]).toEqual([false, 720, 1200, 0, 0]);
    expect(far.reached).toBeCloseTo(3282.45, 2);
    // 欄に端数が在るとき: 売上は切り上げ・費用は切り捨てて欄に入れる。
    const frac = upOf({ goal: 1000, salesReduced1: 600.4, labor1: 480.6 }, 'up10');
    expect([frac.plan.salesReduced1, frac.plan.labor1]).toEqual([661, 447]);
  });

  it('混ぜる道は、売上と費用の両方が 0 より大きいときだけ出す (片方が 0 なら、もう片方だけの道と同じ)', () => {
    const NO_COSTS: Partial<FundPlan> = { labor1: 0, labor2: 0, labor3: 0, other1: 0, other2: 0, other3: 0 };
    const keys = (over: Partial<FundPlan>): string[] => {
      const a = solved(over);
      expect(a.met).toBe(false);
      return a.routes.map((r) => r.key);
    };
    expect(keys({ goal: 1000, ...NO_SALES })).toEqual(['sales', 'costs', 'funds']);
    expect(keys({ goal: 5000, ...NO_COSTS })).toEqual(['sales', 'costs', 'rate', 'funds']);
    // 人件費だけが 0 (経費は在る) なら、出す。売上の片方だけが 0 でも、出す。
    expect(keys({ goal: 5000, labor1: 0, labor2: 0, labor3: 0 })).toEqual(['sales', 'costs', 'rate', 'both', 'funds']);
    expect(keys({ goal: 1000, salesReduced1: 0, salesReduced2: 0, salesReduced3: 0 })).toEqual(['sales', 'costs', 'rate', 'both', 'funds']);
    // マイナスの欄は 0 として数える (売上がマイナスだけなら、出さない)。
    expect(keys({ goal: 1000, ...NO_SALES, salesReduced1: -500 })).toEqual(['sales', 'costs', 'funds']);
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
    expect(a.routes.map((r) => r.key)).toEqual(['sales', 'costs', 'rate', 'both']);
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
    // 足りない額が、万円に丸めて 0 のときは「1 万円未満」と言う (「あと 0 万円」とは言わない)。
    const now = solved({ goal: 1000 }).current;
    expect(goalHeadline(solved({ goal: now + 0.4 }))).toBe('いまの計画では、3年目の終わりの現金は 553 万円です。目標の 554 万円まで、あと 1 万円未満です。');
    expect(goalHeadline(solved({ goal: now + 0.6 }))).toBe('いまの計画では、3年目の終わりの現金は 553 万円です。目標の 554 万円まで、あと 1 万円です。');
    expect(goalHeadline(solved({ goal: 300, goalKind: 'profit' }))).toBe('いまの計画では、3年目の利益は 89 万円です。目標の 300 万円まで、あと 211 万円です。');
  });

  it('売上の道', () => {
    expect(lines({ goal: 1000 }, 'sales')).toEqual([
      '売上を 16% 増やします。年ごとに 1,394・1,974・2,440 万円 (月の平均 116・165・203 万円) です。',
      '3年目の終わりの現金は 1,000 万円になります (目標 1,000 万円)。',
      'このとき、3年目の利益は 218 万円です (いまの計画では 89 万円)。',
    ]);
  });

  it('経費の道・資金の道', () => {
    expect(lines({ goal: 1000 }, 'costs')).toEqual([
      '人件費と経費を、年ごとに 780・930・1,080 万円から 635・758・880 万円へ減らします。',
      '3年目の終わりの現金は 1,002 万円になります (目標 1,000 万円)。',
      'このとき、3年目の利益は 212 万円です (いまの計画では 89 万円)。',
    ]);
    expect(lines({ goal: 1000 }, 'funds')).toEqual([
      '自己資金を 447 万円足します (借入で足すと、利息と返済のぶん、もう少し要ります)。',
      '3年目の終わりの現金は 1,000 万円になります (目標 1,000 万円)。',
      'このとき、3年目の利益は 89 万円のまま変わりません。',
    ]);
  });

  it('混ぜる道は、売上の文と費用の文を続けて言う', () => {
    expect(lines({ goal: 1000 }, 'both')).toEqual([
      '売上を 9% 増やします。年ごとに 1,304・1,846・2,280 万円 (月の平均 109・154・190 万円) です。',
      '人件費と経費を、年ごとに 780・930・1,080 万円から 713・849・987 万円へ減らします。',
      '3年目の終わりの現金は 1,000 万円になります (目標 1,000 万円)。',
      'このとき、3年目の利益は 214 万円です (いまの計画では 89 万円)。',
    ]);
    const cutLines = (over: Partial<FundPlan>, cut: number): readonly string[] => {
      const a = solveGoal(planOf(over), RATES, cut) as GoalAnswer;
      return goalRouteLines(route(a, 'both'), planOf(over), a);
    };
    // 費用を減らす割合を決めたときは、その割合を言う。減らすだけで届くなら、売上は変えないと言う。
    expect(cutLines({ goal: 1000 }, 5)).toEqual([
      '売上を 12% 増やします。年ごとに 1,342・1,900・2,347 万円 (月の平均 112・158・196 万円) です。',
      '人件費と経費を、5% 減らすと決めて、年ごとに 780・930・1,080 万円から 741・883・1,026 万円へ減らします。',
      '3年目の終わりの現金は 1,001 万円になります (目標 1,000 万円)。',
      'このとき、3年目の利益は 216 万円です (いまの計画では 89 万円)。',
    ]);
    expect(cutLines({ goal: 1000 }, 20)).toEqual([
      '人件費と経費を決めた割合で減らすだけで届くので、売上は変えません。',
      '人件費と経費を、20% 減らすと決めて、年ごとに 780・930・1,080 万円から 624・744・864 万円へ減らします。',
      '3年目の終わりの現金は 1,033 万円になります (目標 1,000 万円)。',
      'このとき、3年目の利益は 224 万円です (いまの計画では 89 万円)。',
    ]);
    // 売上を増やす割合を決めたときは、その割合を言い、費用を減らす割合を言う。増やすだけで届くなら、費用は変えないと言う。
    const mixLines = (over: Partial<FundPlan>, mix: string, key = 'both'): readonly string[] => {
      const a = solveGoal(planOf(over), RATES, mix) as GoalAnswer;
      return goalRouteLines(route(a, key), planOf(over), a);
    };
    expect(mixLines({ goal: 1000 }, 'up5')).toEqual([
      '売上を、5% 増やすと決めて、年ごとに 1,260・1,785・2,205 万円 (月の平均 105・149・184 万円) にします。',
      '人件費と経費を 13% 減らします。年ごとに 780・930・1,080 万円から 681・812・942 万円へ減らします。',
      '3年目の終わりの現金は 1,000 万円になります (目標 1,000 万円)。',
      'このとき、3年目の利益は 214 万円です (いまの計画では 89 万円)。',
    ]);
    expect(mixLines({ goal: 1000 }, 'up20')).toEqual([
      '売上を、20% 増やすと決めて、年ごとに 1,440・2,040・2,520 万円 (月の平均 120・170・210 万円) にします。',
      '売上を決めた割合で増やすだけで届くので、人件費と経費は変えません。',
      '3年目の終わりの現金は 1,092 万円になります (目標 1,000 万円)。',
      'このとき、3年目の利益は 254 万円です (いまの計画では 89 万円)。',
    ]);
    expect(mixLines({ goal: 90_000 }, 'up20')).toEqual([
      '売上を、20% 増やすと決めて、年ごとに 1,440・2,040・2,520 万円 (月の平均 120・170・210 万円) にします。',
      '人件費と経費を 100% 減らします。年ごとに 780・930・1,080 万円から 0・0・0 万円へ減らします。',
      'この道だけでは届きません (いちばん大きく動かしても、3年目の終わりの現金は 3,282 万円)。',
    ]);
    // 売上の割合を決めても、売上だけの道・費用だけの道の文は変わらない。
    expect(mixLines({ goal: 1000 }, 'up5', 'sales')).toEqual(lines({ goal: 1000 }, 'sales'));
    expect(mixLines({ goal: 1000 }, 'up5', 'costs')).toEqual(lines({ goal: 1000 }, 'costs'));
    // 動かしたのに 0% に丸まるときは、「1% 未満」と言う (0% とは言わない)。
    const exact = cash3(planOf({ salesReduced1: 720, salesReduced2: 1080, salesReduced3: 1320, salesStandard1: 720, salesStandard2: 960, salesStandard3: 1200 }));
    expect(mixLines({ goal: exact + 1 }, 'up20')[1]).toBe('人件費と経費を 1% 未満 減らします。年ごとに 780・930・1,080 万円から 778・928・1,078 万円へ減らします。');
    expect(lines({ goal: cash3(planOf()) + 1 }, 'sales')[0]).toBe('売上を 1% 未満 増やします。年ごとに 1,202・1,702・2,102 万円 (月の平均 100・142・175 万円) です。');
    // 割合を決めても、費用だけの道の文は変わらない。
    const withCut = solveGoal(planOf({ goal: 1000 }), RATES, 20) as GoalAnswer;
    expect(goalRouteLines(route(withCut, 'costs'), planOf({ goal: 1000 }), withCut)).toEqual(lines({ goal: 1000 }, 'costs'));
    expect(lines({ goal: 90_000 }, 'both')).toEqual([
      '売上を 100% 増やします。年ごとに 2,400・3,400・4,200 万円 (月の平均 200・283・350 万円) です。',
      '人件費と経費を、年ごとに 780・930・1,080 万円から 0・0・0 万円へ減らします。',
      'この道だけでは届きません (いちばん大きく動かしても、3年目の終わりの現金は 5,268 万円)。',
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

describe('目標にする年 (1〜3 年目)', () => {
  const R0 = computeFundPlan(planOf(), RATES);

  it('★ solveGoal: 目標の年の数字と比べる (現金は年の終わりの現金・利益はその年の利益)', () => {
    for (const [goalYear, year] of [['1', 1], ['2', 2], ['3', 3]] as const) {
      const cash = solved({ goal: 5000, goalYear });
      expect([cash.year, cash.current]).toEqual([year, R0.years[year - 1]!.cash]);
      const profit = solved({ goal: 5000, goalKind: 'profit', goalYear });
      expect([profit.year, profit.current]).toEqual([year, R0.years[year - 1]!.afterTax]);
    }
    // 1 年目の現金 700 万円: どの道も、1 年目の終わりの現金が目標に届く計画を返す (3 年目の現金ではない)。
    const a = solved({ goal: 700, goalYear: '1' });
    expect(a.routes.map((r) => [r.key, r.reachable, r.plan.salesReduced1, r.plan.labor1, r.plan.own])).toEqual([
      ['sales', true, 844, 480, 500], ['costs', true, 600, 286, 500], ['rate', true, 600, 480, 500], ['both', true, 722, 383, 500], ['funds', true, 600, 480, 817],
    ]);
    for (const r of a.routes) {
      expect(r.reached).toBe(computeFundPlan(r.plan, RATES).years[0]!.cash);
      expect(r.reached).toBeGreaterThanOrEqual(700);
      expect(r.reached).toBeLessThan(702);
    }
    // 年を変えると、同じ額でも答えが変わる (2 年目は 477 万円からなので、動かす量が少ない)。
    expect(solved({ goal: 700, goalYear: '2' }).routes.map((r) => [r.key, r.plan.salesReduced1, r.plan.labor1, r.plan.own])).toEqual([
      ['sales', 674, 480, 500], ['costs', 600, 416, 500], ['rate', 600, 480, 500], ['both', 639, 449, 500], ['funds', 600, 480, 723],
    ]);
    // 届いているかどうかも、その年で決まる (1 年目の終わりは 384 万円・3 年目の終わりは 553 万円)。
    expect([solved({ goal: 500, goalYear: '1' }).met, solved({ goal: 500, goalYear: '3' }).met, solved({ goal: 380, goalYear: '1' }).met]).toEqual([false, true, true]);
  });

  it('知らない年・前の版の記録 (年が無い) は、3 年目として逆算する', () => {
    // 比べるのは、年・いまの数・道ごとの届く数 (計画の写しに残る年の字は、渡した物のまま)。
    const gist = (a: GoalAnswer): unknown => [a.year, a.current, a.met, a.routes.map((r) => [r.key, r.reachable, r.reached, r.plan.salesReduced1, r.plan.labor1, r.plan.own])];
    const base = solved({ goal: 1000 });
    expect(base.year).toBe(3);
    for (const goalYear of ['', '0', '4', 'x']) expect(gist(solved({ goal: 1000, goalYear }))).toEqual(gist(base));
    const { goalYear: _year, ...old } = planOf({ goal: 1000 });
    expect(gist(solveGoal(old as unknown as FundPlan, RATES) as GoalAnswer)).toEqual(gist(base));
    // 年を選ぶと、答えが変わる (上の「同じ」が、どの年でも同じになっているのではない)。
    expect(gist(solved({ goal: 1000, goalYear: '1' }))).not.toEqual(gist(base));
  });

  it('見出しと道の文は、目標の年で言う', () => {
    expect(goalHeadline(solved({ goal: 700, goalYear: '1' }))).toBe('いまの計画では、1年目の終わりの現金は 384 万円です。目標の 700 万円まで、あと 316 万円です。');
    expect(goalHeadline(solved({ goal: 100, goalYear: '1' }))).toBe('いまの計画では、1年目の終わりの現金は 384 万円です。目標の 100 万円に届いています。');
    expect(goalHeadline(solved({ goal: 200, goalKind: 'profit', goalYear: '2' }))).toBe('いまの計画では、2年目の利益は △4 万円です。目標の 200 万円まで、あと 204 万円です。');
    expect(lines({ goal: 700, goalYear: '1' }, 'funds')).toEqual([
      '自己資金を 317 万円足します (借入で足すと、利息と返済のぶん、もう少し要ります)。',
      '1年目の終わりの現金は 701 万円になります (目標 700 万円)。',
      'このとき、1年目の利益は △157 万円のまま変わりません。',
    ]);
    expect(lines({ goal: 200, goalKind: 'profit', goalYear: '2' }, 'costs')).toEqual([
      '人件費と経費を、年ごとに 780・930・1,080 万円から 544・649・754 万円へ減らします。',
      '2年目の利益は 201 万円になります (目標 200 万円)。',
      'このとき、2年目の終わりの現金は 968 万円です (いまの計画では 477 万円)。まだ納めていない税金 141 万円も入っています。',
    ]);
    expect(lines({ goal: 90_000, goalYear: '2' }, 'sales')[1]).toMatch(/^この道だけでは届きません \(いちばん大きく動かしても、2年目の終わりの現金は [\d,]+ 万円\)。$/);
  });

  it('★ 利益の目標までの進み具合 (いまの調子) も、目標の年の利益で言う', () => {
    const m1 = R0.months[0]!;
    const ms: (CycleMonth | null)[] = new Array<CycleMonth | null>(36).fill(null);
    ms[0] = { t: 1, sales: m1.sales, cost: m1.cost, labor: m1.labor, other: m1.other, balance: null, cause: '', action: '', done: false };
    const none: (CycleMonth | null)[] = new Array<CycleMonth | null>(36).fill(null);
    const P1 = planOf({ goalKind: 'profit', goal: 300, goalYear: '1' });
    expect(profitTrack(P1, RATES, R0, none)).toEqual({
      lines: ['実績 (売上・仕入れ・人件費・経費) を入れると、いまの調子が続いたときの 1年目の利益を言います。'],
      series: [],
      labels: [],
      bars: [{ label: '目標', value: 300 }, { label: '計画', value: R0.years[0]!.afterTax }],
    });
    const t1 = profitTrack(P1, RATES, R0, ms)!;
    expect(t1.lines).toEqual([
      '実績を入れた月の調子 (売上は計画の 100%・仕入れは計画の 100%・人件費は計画の 100%・経費は計画の 100%) が 1 年目まで続くと、1年目の利益 (税金を引いた後) は △157 万円の見込みです。',
      '目標の 300 万円に 457 万円足りません。',
      'この調子から目標に届くには、売上をさらに 78% 増やすか、人件費と経費をさらに 74% 減らすか、売上を 38% 増やして人件費と経費も 38% 減らすことが要ります。次の輪の「次にやる事」に、この差を埋める事を 1 つ書きます。',
    ]);
    expect(t1.bars.map((b) => [b.label, Math.round(b.value ?? Number.NaN)])).toEqual([['目標', 300], ['計画', -157], ['いまの調子', -157]]);
    const t2 = profitTrack(planOf({ goalKind: 'profit', goal: 300, goalYear: '2' }), RATES, R0, ms)!;
    expect(t2.lines[0]).toContain('が 2 年目まで続くと、2年目の利益 (税金を引いた後) は △4 万円の見込みです。');
    expect(t2.lines[1]).toBe('目標の 300 万円に 304 万円足りません。');
    expect(t2.bars[1]).toEqual({ label: '計画', value: R0.years[1]!.afterTax });
    // 欄に入れる道も、目標の年で逆算する (1 年目の目標のほうが、動かす量が多い)。
    expect(paceApplies(P1, RATES, R0, ms).map((x) => [x.key, x.plan.salesReduced1, x.plan.labor1])).toEqual([['sales', 1069, 480], ['costs', 600, 125], ['both', 828, 297]]);
    expect(paceApplies(planOf({ goalKind: 'profit', goal: 300, goalYear: '2' }), RATES, R0, ms).map((x) => [x.key, x.plan.salesReduced1, x.plan.labor1])).toEqual([['sales', 841, 480], ['costs', 600, 264], ['rate', 600, 480], ['both', 727, 378]]);
    // 現金の目標の進み具合も、目標の年を運ぶ。
    const bal: (CycleMonth | null)[] = new Array<CycleMonth | null>(36).fill(null);
    bal[0] = { t: 1, sales: null, cost: null, labor: null, other: null, balance: m1.balance, cause: '', action: '', done: false };
    expect(goalProgress(planOf({ goalKind: 'cash', goal: 300, goalYear: '1' }), RATES, R0, bal)!.lines[1]).toBe('計画との差がそのまま続くと、1年目の終わりは 384 万円で、目標に届きます。');
  });
});

describe('目標の年の終わりの現金に入っている、まだ納めていない税金', () => {
  // 税金だけが動く計画: 1 年目の売上 1,100 (税込み・標準税率)・ほかは 0・法人の税金 30%。
  // 1 年目の消費税 100・法人の税金 300 は、14 か月目に出る。2 年目の途中の納付 (20 か月目に 50 + 150) は、27 か月目に戻る。
  const TAX_ONLY: Partial<FundPlan> = {
    own: 0, loan: 0, investUntaxed: 0, investTaxed: 0, depreciation: 0, costPct: 0, corpTaxPct: 30,
    salesReduced1: 0, salesReduced2: 0, salesReduced3: 0, salesStandard1: 1100, salesStandard2: 0, salesStandard3: 0,
    labor1: 0, labor2: 0, labor3: 0, other1: 0, other2: 0, other3: 0, interest1: 0, interest2: 0, interest3: 0, repay1: 0, repay2: 0, repay3: 0, growth: 'flat',
  };

  it('unpaidAtYearEnd: その年の終わりの後の 3 か月に出る税金 (戻る方が多ければマイナス)。3 年目は、計画の外へ出る分', () => {
    const r = computeFundPlan(planOf(TAX_ONLY), RATES);
    expect(r.months.flatMap((m) => (m.vat !== 0 || m.corp !== 0 ? [[m.t, Math.round(m.vat), Math.round(m.corp)]] : []))).toEqual([[14, -100, -300], [20, -50, -150], [27, 50, 150]]);
    expect([unpaidAtYearEnd(r, 1), unpaidAtYearEnd(r, 2)].map((v) => Math.round(v))).toEqual([400, -200]);
    expect(Math.abs(unpaidAtYearEnd(r, 3))).toBe(0);
    expect(unpaidAtYearEnd(r, 3)).toBe(r.taxAfter);
    // 例の計画: 1 年目は戻る方が多い (15 か月目に 32 万円戻る)・2 年目は 26 か月目に 65 万円納める (32 か月目の、3 年目の途中の納付は数えない)。
    const ex = computeFundPlan(planOf(), RATES);
    expect(unpaidAtYearEnd(ex, 1)).toBeCloseTo(-32.12, 2);
    expect(unpaidAtYearEnd(ex, 2)).toBeCloseTo(65.32, 2);
    expect(unpaidAtYearEnd(ex, 3)).toBeCloseTo(52.56, 2);
    expect(unpaidAtYearEnd(ex, 3)).toBe(ex.taxAfter);
    // 税金の無い計画は 0 (−0 ではない)。
    expect(unpaidAtYearEnd(computeFundPlan(planOf({ ...TAX_ONLY, salesStandard1: 0 }), RATES), 1)).toBe(0);
  });

  it('★ goalTaxNote: 現金の目標に届いていても、年の終わりの現金に入っている未納の税金を言う', () => {
    const a = solved({ ...TAX_ONLY, goal: 1000, goalYear: '1' });
    expect(goalHeadline(a)).toBe('いまの計画では、1年目の終わりの現金は 1,100 万円です。目標の 1,000 万円に届いています。');
    expect(a.unpaid).toBeCloseTo(400, 6);
    expect(goalTaxNote(a)).toBe('いまの計画の、1年目の終わりの現金には、まだ納めていない税金 400 万円が入っています。引いた後は 700 万円です。');
    // 届いていないときも言う。年ごとに、その年の分を言う。
    expect(goalTaxNote(solved({ goal: 700, goalYear: '2' }))).toBe('いまの計画の、2年目の終わりの現金には、まだ納めていない税金 65 万円が入っています。引いた後は 412 万円です。');
    // 3 年目は、見出しの 553 万円 − 53 万円 が 501 万円と合わない (553.3 − 52.6 = 500.7)。丸めのずれを断る。2 年目 (477 − 65 = 412) は合うので断らない。
    expect(goalHeadline(solved({ goal: 700 }))).toContain('3年目の終わりの現金は 553 万円です。');
    expect(goalTaxNote(solved({ goal: 700 }))).toBe(
      'いまの計画の、3年目の終わりの現金には、まだ納めていない税金 53 万円が入っています。引いた後は 501 万円です (それぞれの数を万円に丸めているので、引き算とは 1 万円ずれます)。',
    );
    expect(goalHeadline(solved({ goal: 700, goalYear: '2' }))).toContain('2年目の終わりの現金は 477 万円です。');
  });

  it('unpaidAtYearEnd の窓の両端: 年の終わりの 1 か月後 (11 回納付の 11 回目) は入れ、4 か月後 (次の年の途中の納付の 1 回目) は入れない', () => {
    // 1 年目の売上 11 億円 (税込み) だけの計画: 1 年目の消費税 1 億円は 14 か月目。2 年目は 11 回納付で、16〜25 か月目に出て、27 か月目に戻る。
    const r = computeFundPlan(planOf({ ...TAX_ONLY, corpTaxPct: 0, salesStandard1: 110000 }), RATES);
    const flows = r.months.flatMap((m) => (m.vat !== 0 ? [[m.t, Math.round(m.vat)]] : []));
    expect(flows[0]).toEqual([14, -10000]);
    expect(flows[1]).toEqual([16, -1667]);
    expect(flows.slice(-2)).toEqual([[25, -833], [27, 9167]]);
    // 1 年目の終わり: 14 か月目だけ (16 か月目の、2 年目の途中の納付は数えない)。
    expect(Math.round(unpaidAtYearEnd(r, 1))).toBe(10000);
    // 2 年目の終わり: 25 か月目の納付 (833) と、27 か月目の戻り (9,167) の両方を数える。
    expect(Math.round(unpaidAtYearEnd(r, 2))).toBe(-8333);
  });

  it('goalTaxNote: 戻る方が多い年・万円に丸めて 0 になる額 (5,000 円未満)・利益の目標では言わない', () => {
    expect(solved({ goal: 700, goalYear: '1' }).unpaid).toBeLessThan(0);
    expect(goalTaxNote(solved({ goal: 700, goalYear: '1' }))).toBeNull();
    expect(goalTaxNote(solved({ ...TAX_ONLY, goal: 1000, goalYear: '2' }))).toBeNull();
    expect(goalTaxNote(solved({ goal: 200, goalKind: 'profit', goalYear: '2' }))).toBeNull();
    const base = solved({ goal: 700, goalYear: '2' });
    expect([goalTaxNote({ ...base, unpaid: 0 }), goalTaxNote({ ...base, unpaid: 0.49 })]).toEqual([null, null]);
    expect(goalTaxNote({ ...base, unpaid: 0.5 })).toContain('まだ納めていない税金 1 万円が入っています。');
    // 知らない種類は、現金として読む (逆算と同じ)。
    expect(goalTaxNote({ ...base, kind: 'x' })).toBe(goalTaxNote(base));
  });
});

describe('道の文: 現金が足りなくなる月が、目標の年の終わりより後か', () => {
  // 資金 100・2 年目の人件費 1,200 (月 100) だけの計画: 14 か月目に現金が足りなくなる。
  const LATE: Partial<FundPlan> = {
    own: 100, loan: 0, investUntaxed: 0, investTaxed: 0, depreciation: 0, costPct: 0, corpTaxPct: 0,
    salesReduced1: 0, salesReduced2: 0, salesReduced3: 0, salesStandard1: 0, salesStandard2: 0, salesStandard3: 0,
    labor1: 0, labor2: 1200, labor3: 0, other1: 0, other2: 0, other3: 0, interest1: 0, interest2: 0, interest3: 0, repay1: 0, repay2: 0, repay3: 0, growth: 'flat',
  };

  it('目標の年の終わりまでの月は「途中」・その後の月は「目標の N 年目より後」と言う', () => {
    // 1 年目の目標 (12 か月目まで): 足りなくなるのは 15 か月目 = 目標の年より後。
    expect(lines({ ...LATE, goal: 200, goalYear: '1' }, 'funds')).toEqual([
      '自己資金を 100 万円足します (借入で足すと、利息と返済のぶん、もう少し要ります)。',
      '1年目の終わりの現金は 200 万円になります (目標 200 万円)。',
      'このとき、1年目の利益は 0 万円のまま変わりません。',
      '目標の1年目より後の15か月目に、現金が足りなくなります (いちばん少ない24か月目で △1,000 万円)。',
    ]);
    // 2 年目の目標 (24 か月目まで): 14 か月目は途中。
    expect(lines({ ...LATE, goal: 50, goalYear: '2' }, 'sales')[2]).toBe('途中の14か月目に、現金が足りなくなります (いちばん少ない24か月目で △1,100 万円)。');
    // ちょうど目標の年の終わりの月は、途中 (12 か月目に足りなくなる計画・1 年目の目標)。
    const AT12: Partial<FundPlan> = { ...LATE, own: 110, labor1: 120, labor2: 0 };
    const r = computeFundPlan(planOf(AT12), RATES);
    expect([r.months[10]!.balance, r.months[11]!.balance, r.firstShort]).toEqual([0, -10, 12]);
    expect(lines({ ...AT12, goal: 50, goalYear: '1' }, 'sales')[2]).toMatch(/^途中の12か月目に、現金が足りなくなります/);
    expect(lines({ ...AT12, goal: 50, goalYear: '3' }, 'sales')[2]).toMatch(/^途中の12か月目に、現金が足りなくなります/);
  });
});

describe('利益の目標: 目標の年が終わった後', () => {
  const R0 = computeFundPlan(planOf(), RATES);
  const P1 = planOf({ goalKind: 'profit', goal: 300, goalYear: '1' });
  const P2 = planOf({ goalKind: 'profit', goal: 300, goalYear: '2' });
  const P3 = planOf({ goalKind: 'profit', goal: 300 });
  const month = (t: number, over: Partial<CycleMonth>): CycleMonth => ({ t, sales: null, cost: null, labor: null, other: null, balance: null, cause: '', action: '', done: false, ...over });
  const months = (...ms: readonly CycleMonth[]): (CycleMonth | null)[] => {
    const out: (CycleMonth | null)[] = new Array<CycleMonth | null>(36).fill(null);
    for (const m of ms) out[m.t - 1] = m;
    return out;
  };
  const [m1, m13] = [R0.months[0]!, R0.months[12]!];
  const closedLine = (y: number): string => `${y}年目は、終わったものとして数えます (${y}年目の最後の月か、その後の月に、実績が入っています)。`;
  const paceLine = (y: number, pace: string, profit: string): string =>
    `${y}年目の終わりまでに実績を入れた月の調子 (売上は計画の ${pace}) を、計画のどの月にも置いて数えると、${y}年目の利益 (税金を引いた後) は ${profit} 万円です (実績そのものの利益ではなく、調子を置いた計算です)。`;

  it('★ 調子は、目標の年の終わりまでの月の実績だけで比べる (その後の月の実績は混ぜない)', () => {
    // 1 か月目は計画どおり・13 か月目は計画の半分: 1 年目の目標では、13 か月目を数えないので 100%。
    const ms = months(month(1, { sales: m1.sales }), month(13, { sales: m13.sales / 2 }));
    expect(profitTrack(P1, RATES, R0, ms)!.lines[1]).toContain('(売上は計画の 100%)');
    // 3 年目の目標では、13 か月目も数える (100% ではない)。
    expect(profitTrack(P3, RATES, R0, ms)!.lines[0]).not.toContain('(売上は計画の 100%)');
    expect(profitTrack(P3, RATES, R0, ms)!.lines[0]).toMatch(/\(売上は計画の \d+%\) が 3 年目まで続くと/);
    // 11 か月目の実績は、1 年目の調子に入る (まだ終わっていない)。
    const half11 = months(month(11, { sales: R0.months[10]!.sales / 2 }));
    expect(profitTrack(P1, RATES, R0, half11)!.lines[0]).toContain('(売上は計画の 50%) が 1 年目まで続くと');
    // ★ 目標の年の最後の月 (12 か月目) の実績も、調子に入る (その月で、年は終わったと読む)。
    const half12 = months(month(12, { sales: R0.months[11]!.sales / 2 }));
    expect(profitTrack(P1, RATES, R0, half12)!.lines.slice(0, 2)).toEqual([closedLine(1), paceLine(1, '50%', '△707')]);
  });

  it('★ 終わった後 (目標の年の最後の月か、その後の月に実績が在る) は、見込みとは言わず、数え直した数として言い、動かし方は言わない', () => {
    const ms = months(month(1, { sales: m1.sales }), month(13, { sales: m13.sales / 2 }));
    const t = profitTrack(P1, RATES, R0, ms)!;
    expect(t.lines).toEqual([closedLine(1), paceLine(1, '100%', '△157'), '目標の 300 万円に 457 万円足りない計算です。']);
    expect(t.bars.map((b) => b.label)).toEqual(['目標', '計画', 'いまの調子']);
    // 月末の現金だけを入れた後の月でも、終わったと読む。
    expect(profitTrack(P1, RATES, R0, months(month(1, { sales: m1.sales }), month(13, { balance: 5 })))!.lines).toEqual(t.lines);
    // ★ 目標の年の最後の月 (12 か月目) に実績が在れば、終わったと読む (現金の目標が、その月の実績で「届いた・届かなかった」と言うのと同じ)。
    expect(profitTrack(P1, RATES, R0, months(month(1, { sales: m1.sales }), month(12, { sales: R0.months[11]!.sales })))!.lines).toEqual(t.lines);
    expect(profitTrack(P1, RATES, R0, months(month(1, { sales: m1.sales }), month(12, { balance: 5 })))!.lines).toEqual(t.lines);
    // 届いた計算のとき。
    const high = months(month(1, { sales: m1.sales * 3 }), month(13, { sales: 1 }));
    const reached = profitTrack(P1, RATES, R0, high)!;
    expect(reached.lines).toEqual([closedLine(1), paceLine(1, '300%', '1,534'), '目標の 300 万円に届いた計算です。']);
    // ちょうど届く目標は、届いた計算。1 万円多い目標は、1 万円足りない計算。
    const exact = reached.bars[2]!.value as number;
    expect(exact).toBeCloseTo(1534.06, 2);
    expect(profitTrack({ ...P1, goal: exact }, RATES, R0, high)!.lines[2]).toBe('目標の 1,534 万円に届いた計算です。');
    expect(profitTrack({ ...P1, goal: 1535 }, RATES, R0, high)!.lines[2]).toBe('目標の 1,535 万円に 1 万円足りない計算です。');
    // 欄に入れる道は出さない (終わった年は、もう動かせない)。終わる前は出す。
    expect(paceApplies(P1, RATES, R0, ms)).toEqual([]);
    expect(paceApplies(P1, RATES, R0, months(month(1, { sales: m1.sales }), month(12, { balance: 5 })))).toEqual([]);
    expect(paceApplies(P1, RATES, R0, months(month(1, { sales: m1.sales }))).map((x) => x.key)).toEqual(['sales', 'costs', 'both']);
    // 11 か月目までの実績だけなら、終わっていない (見込みと言い、動かし方も言う)。
    const before = months(month(1, { sales: m1.sales }), month(11, { sales: R0.months[10]!.sales }));
    const within = profitTrack(P1, RATES, R0, before)!;
    expect(within.lines[0]).toBe('実績を入れた月の調子 (売上は計画の 100%) が 1 年目まで続くと、1年目の利益 (税金を引いた後) は △157 万円の見込みです。');
    expect(within.lines).toHaveLength(3);
    expect(paceApplies(P1, RATES, R0, before).map((x) => x.key)).toEqual(['sales', 'costs', 'both']);
  });

  it('★ 2 年目の目標: 調子は 1 か月目から 2 年目の終わりまでの実績で、文もそう言う (「その年の実績」とは言わない)', () => {
    // 実績は 1 か月目の売上 (計画の半分) だけ。2 年目の月には 1 つも無い。
    const half = month(1, { sales: m1.sales / 2 });
    const t = profitTrack(P2, RATES, R0, months(half, month(25, { balance: 5 })))!;
    expect(t.lines).toEqual([closedLine(2), paceLine(2, '50%', '△785'), '目標の 300 万円に 1,085 万円足りない計算です。']);
    expect(t.lines.join('')).not.toContain('その年の実績');
    expect(t.bars[1]!.value).toBe(R0.years[1]!.afterTax);
    // 24 か月目 (2 年目の最後の月) の実績でも、終わったと読む。23 か月目では、まだ。
    expect(profitTrack(P2, RATES, R0, months(half, month(24, { balance: 5 })))!.lines).toEqual(t.lines);
    expect(profitTrack(P2, RATES, R0, months(half, month(23, { balance: 5 })))!.lines[0]).toBe(
      '実績を入れた月の調子 (売上は計画の 50%) が 2 年目まで続くと、2年目の利益 (税金を引いた後) は △785 万円の見込みです。',
    );
  });

  it('★ 3 年目の目標も、36 か月目に実績が在れば、終わったと読む (次の輪は無いので、動かし方は言わない)', () => {
    const all = months(month(1, { sales: m1.sales }), month(36, { sales: R0.months[35]!.sales }));
    expect(profitTrack(P3, RATES, R0, all)!.lines).toEqual([closedLine(3), paceLine(3, '100%', '89'), '目標の 300 万円に 211 万円足りない計算です。']);
    expect(paceApplies(P3, RATES, R0, all)).toEqual([]);
    // 35 か月目までなら、まだ。
    const before = months(month(1, { sales: m1.sales }), month(35, { sales: R0.months[34]!.sales }));
    expect(profitTrack(P3, RATES, R0, before)!.lines).toHaveLength(3);
    expect(paceApplies(P3, RATES, R0, before).map((x) => x.key)).toEqual(['sales', 'costs', 'rate', 'both']);
  });

  it('調子を出せないとき: 実績が無いのか、入れた実績の月の計画が 0 なのかを言う', () => {
    const HEAD = [{ label: '目標', value: 300 }, { label: '計画', value: R0.years[0]!.afterTax }];
    // 終わった後で、目標の年の終わりまでに実績 (4 つの項目) が 1 つも無い。
    expect(profitTrack(P1, RATES, R0, months(month(13, { sales: 50 })))).toEqual({
      lines: [closedLine(1), '1年目の終わりまでの月に、実績 (売上・仕入れ・人件費・経費) を入れると、目標に届いたかを数えます。'],
      series: [],
      labels: [],
      bars: HEAD,
    });
    expect(profitTrack(P3, RATES, R0, months(month(36, { balance: 5 })))!.lines).toEqual([
      closedLine(3),
      '3年目の終わりまでの月に、実績 (売上・仕入れ・人件費・経費) を入れると、目標に届いたかを数えます。',
    ]);
    // 終わる前で、実績が 1 つも無い (月末の現金だけ)。
    expect(profitTrack(P3, RATES, R0, months(month(35, { balance: 5 })))!.lines).toEqual([
      '実績 (売上・仕入れ・人件費・経費) を入れると、いまの調子が続いたときの 3年目の利益を言います。',
    ]);
    // ★ 実績は入っているが、その月の計画が 0 の項目だけ (1 年目の人件費の計画が 0): 「入っていません」とは言わない。
    const Z = planOf({ goalKind: 'profit', goal: 300, goalYear: '1', labor1: 0 });
    const RZ = computeFundPlan(Z, RATES);
    const zero = '1年目の終わりまでに入れた実績 (売上・仕入れ・人件費・経費) は、どれも、その月の計画が 0 万円 (万円に丸めた数) の項目なので、調子 (実績 ÷ 計画) を出せません。計画が 1 万円以上の項目の実績を入れると、';
    expect(profitTrack(Z, RATES, RZ, months(month(3, { labor: 20 })))!.lines).toEqual([`${zero}いまの調子が続いたときの 1年目の利益を言います。`]);
    expect(profitTrack(Z, RATES, RZ, months(month(3, { labor: 20 }), month(13, { balance: 5 })))!.lines).toEqual([closedLine(1), `${zero}目標に届いたかを数えます。`]);
    // 目標の年より後の月にだけ入れた実績は、「入れた実績」に数えない (12 か月目は数える)。
    expect(profitTrack(Z, RATES, RZ, months(month(13, { labor: 20 })))!.lines[1]).toBe('1年目の終わりまでの月に、実績 (売上・仕入れ・人件費・経費) を入れると、目標に届いたかを数えます。');
    expect(profitTrack(Z, RATES, RZ, months(month(12, { labor: 20 })))!.lines[1]).toBe(`${zero}目標に届いたかを数えます。`);
    // 月末の現金だけの月・原因だけの月は、「入れた実績」に数えない。
    expect(profitTrack(Z, RATES, RZ, months(month(3, { balance: 20, cause: 'x' })))!.lines).toEqual(['実績 (売上・仕入れ・人件費・経費) を入れると、いまの調子が続いたときの 1年目の利益を言います。']);
  });
});

describe('実績の調子から、利益の目標までの進み具合を言う', () => {
  // 例の計画: 3 年目の利益 (税金を引いた後) は 88.78 万円。1 か月目は 売上 80.90・仕入れ 28.32・人件費 40・経費 25。
  const P = planOf({ goalKind: 'profit', goal: 300 });
  const R = computeFundPlan(P, RATES);
  const [m1, m2] = [R.months[0]!, R.months[1]!];
  const month = (t: number, over: Partial<CycleMonth>): CycleMonth => ({ t, sales: null, cost: null, labor: null, other: null, balance: null, cause: '', action: '', done: false, ...over });
  const months = (...ms: readonly CycleMonth[]): (CycleMonth | null)[] => {
    const out: (CycleMonth | null)[] = new Array<CycleMonth | null>(36).fill(null);
    for (const m of ms) out[m.t - 1] = m;
    return out;
  };
  const AS_PLANNED = months(month(1, { sales: m1.sales, cost: m1.cost, labor: m1.labor, other: m1.other }));
  const HEAD = [{ label: '目標', value: 300 }, { label: '計画', value: R.years[2]!.afterTax }];

  it('名前', () => {
    expect(PACE_ITEMS).toEqual(['sales', 'cost', 'labor', 'other']);
    expect(PACE_ITEM_LABELS).toEqual({ sales: '売上', cost: '仕入れ', labor: '人件費', other: '経費' });
    expect(PACE_LABEL).toBe('いまの調子');
    expect(R.years[2]!.afterTax).toBeCloseTo(88.781, 2);
  });

  it('cyclePace: 項目ごとに、実績を入れた月だけで 実績 ÷ 計画 を出す', () => {
    expect(cyclePace(R, months())).toEqual({ sales: null, cost: null, labor: null, other: null });
    expect(cyclePace(R, AS_PLANNED)).toEqual({ sales: 1, cost: 1, labor: 1, other: 1 });
    // 売上は 2 か月ぶん (合わせて計画の 80%)・仕入れは 1 か月ぶんだけ。月末の現金は比べない。
    const pace = cyclePace(R, months(month(1, { sales: m1.sales * 0.5, cost: m1.cost * 2, balance: 1 }), month(2, { sales: (m1.sales + m2.sales) * 0.8 - m1.sales * 0.5 })));
    expect(pace.sales).toBeCloseTo(0.8, 10);
    expect(pace.cost).toBeCloseTo(2, 10);
    expect([pace.labor, pace.other]).toEqual([null, null]);
    // 実績が 0 でも比は出る (0)。短い並び・範囲の外の月は数えない。
    expect(cyclePace(R, [month(1, { sales: 0 })]).sales).toBe(0);
    expect(cyclePace(R, months(month(1, { labor: 120 }))).labor).toBe(3);
  });

  it('★ cyclePace: 計画が、万円に丸めて 0 の月の実績だけでは、比を出さない (ごく小さい計画で、桁外れの調子にしない)', () => {
    // 売上 1 年目 360・2 年目 1,200・だんだん増える: 1 か月目の売上の計画は、計算の端数でごく小さい正の数になる (0 ではない)。
    const T = planOf({ salesReduced1: 360, salesReduced2: 1200, salesStandard1: 0, salesStandard2: 0, salesStandard3: 0, goalKind: 'profit', goal: 300, goalYear: '1' });
    const RT = computeFundPlan(T, RATES);
    expect(RT.months[0]!.sales).toBeGreaterThan(0);
    expect(RT.months[0]!.sales).toBeLessThan(1e-9);
    expect(cyclePace(RT, months(month(1, { sales: 80, cost: 30 })))).toEqual({ sales: null, cost: null, labor: null, other: null });
    expect(profitTrack(T, RATES, RT, months(month(1, { sales: 80 })))!.lines).toEqual([
      '1年目の終わりまでに入れた実績 (売上・仕入れ・人件費・経費) は、どれも、その月の計画が 0 万円 (万円に丸めた数) の項目なので、調子 (実績 ÷ 計画) を出せません。計画が 1 万円以上の項目の実績を入れると、いまの調子が続いたときの 1年目の利益を言います。',
    ]);
    // 境目: 入れた月の計画の合計が 0.5 万円 (丸めて 1) から、比を出す。
    const fake = (sales: number): FundPlanResult => ({ ...R, months: R.months.map((m) => ({ ...m, sales })) });
    expect(cyclePace(fake(0.49), months(month(1, { sales: 1 }))).sales).toBeNull();
    expect(cyclePace(fake(0.5), months(month(1, { sales: 1 }))).sales).toBe(2);
    // 合計で比べる (月ごとではない): 0.3 + 0.3 = 0.6 は、丸めて 1。
    expect(cyclePace(fake(0.3), months(month(1, { sales: 3 }), month(2, { sales: 3 }))).sales).toBe(10);
  });

  it('cyclePace: 計画が 0 以下の項目は、比を出さない', () => {
    const none = computeFundPlan(planOf(NO_SALES), RATES);
    expect(cyclePace(none, months(month(1, { sales: 50, labor: 40 })))).toEqual({ sales: null, cost: null, labor: 1, other: null });
  });

  it('planAtPace: 売上・人件費・経費は倍にし、原価率は 仕入れの調子 ÷ 売上の調子 を掛ける。実績の無い項目は計画のまま', () => {
    const at = planAtPace(P, { sales: 0.5, cost: 0.6, labor: 2, other: null });
    expect([at.salesReduced1, at.salesStandard3, at.labor1, at.labor3, at.other1, at.other3]).toEqual([P.salesReduced1 * 0.5, P.salesStandard3 * 0.5, P.labor1 * 2, P.labor3 * 2, P.other1, P.other3]);
    expect(at.costPct).toBeCloseTo((P.costPct * 0.6) / 0.5, 10);
    expect([at.own, at.goal, at.goalKind, at.start]).toEqual([P.own, 300, 'profit', P.start]);
    expect(planAtPace(P, { sales: null, cost: null, labor: null, other: null })).toEqual(P);
    expect(planAtPace(P, { sales: null, cost: 1.5, labor: null, other: 0 })).toMatchObject({ costPct: P.costPct * 1.5, other2: 0, salesReduced2: P.salesReduced2 });
    // 売上の実績が 0 なら、原価率は計画のまま。
    expect(planAtPace(P, { sales: 0, cost: 3, labor: null, other: null })).toMatchObject({ costPct: P.costPct, salesReduced1: 0 });
  });

  it('目標を決めていなければ null', () => {
    expect(profitTrack(planOf({ goalKind: 'profit', goal: 0 }), RATES, R, AS_PLANNED)).toBeNull();
    expect(profitTrack(planOf({ goalKind: 'profit', goal: -3 }), RATES, R, AS_PLANNED)).toBeNull();
  });

  it('実績が無ければ入れるよう言い、棒は目標と計画だけ', () => {
    expect(profitTrack(P, RATES, R, months(month(1, { balance: 100, cause: '理由' })))).toEqual({
      lines: ['実績 (売上・仕入れ・人件費・経費) を入れると、いまの調子が続いたときの 3年目の利益を言います。'],
      series: [],
      labels: [],
      bars: HEAD,
    });
  });

  it('計画どおりの実績: 計画と同じ見込みを言い、足りない分と、あとどれだけ動かすかを言う', () => {
    const t = profitTrack(P, RATES, R, AS_PLANNED)!;
    expect(t.lines).toEqual([
      '実績を入れた月の調子 (売上は計画の 100%・仕入れは計画の 100%・人件費は計画の 100%・経費は計画の 100%) が 3 年目まで続くと、3年目の利益 (税金を引いた後) は 89 万円の見込みです。',
      '目標の 300 万円に 211 万円足りません。',
      'この調子から目標に届くには、売上をさらに 25% 増やすか、人件費と経費をさらに 30% 減らすか、原価率を 35% から 18.99% へ下げるか、売上を 14% 増やして人件費と経費も 14% 減らすことが要ります。次の輪の「次にやる事」に、この差を埋める事を 1 つ書きます。',
    ]);
    expect([t.series, t.labels]).toEqual([[], []]);
    expect(t.bars.map((b) => b.label)).toEqual(['目標', '計画', 'いまの調子']);
    expect(t.bars[2]!.value).toBeCloseTo(88.781, 2);
  });

  it('売上が計画の 8 割: 見込みが下がり、要る動きが大きくなる (入れた項目だけを言う)', () => {
    const t = profitTrack(P, RATES, R, months(month(1, { sales: m1.sales * 0.8, cost: m1.cost * 0.8 }), month(2, { sales: m2.sales * 0.8 })))!;
    expect(t.lines).toEqual([
      '実績を入れた月の調子 (売上は計画の 80%・仕入れは計画の 80%) が 3 年目まで続くと、3年目の利益 (税金を引いた後) は △161 万円の見込みです。',
      '目標の 300 万円に 461 万円足りません。',
      'この調子から目標に届くには、売上をさらに 56% 増やすか、人件費と経費をさらに 54% 減らすか、売上を 27% 増やして人件費と経費も 28% 減らすことが要ります。次の輪の「次にやる事」に、この差を埋める事を 1 つ書きます。',
    ]);
    expect(t.bars[2]!.value).toBeCloseTo(-160.63, 2);
  });

  it('売上が計画の 1.5 倍: 目標に届く見込みと言い、動かし方は言わない', () => {
    const t = profitTrack(P, RATES, R, months(month(1, { sales: m1.sales * 1.5 })))!;
    expect(t.lines).toEqual([
      '実績を入れた月の調子 (売上は計画の 150%) が 3 年目まで続くと、3年目の利益 (税金を引いた後) は 789 万円の見込みです。',
      '目標の 300 万円に届く見込みです。',
    ]);
    // 見込み (789.4… 万円) より下の目標は「届く」。万円に丸めて 0 の差だけ足りない目標 (789.6) は「1 万円未満足りません」と言う (「届く見込み」とは言わない)。
    expect(profitTrack(planOf({ goalKind: 'profit', goal: 789.4 }), RATES, R, months(month(1, { sales: m1.sales * 1.5 })))!.lines[1]).toBe('目標の 789 万円に届く見込みです。');
    expect(profitTrack(planOf({ goalKind: 'profit', goal: 789.6 }), RATES, R, months(month(1, { sales: m1.sales * 1.5 })))!.lines[1]).toBe('目標の 790 万円に 1 万円未満足りません。');
    expect(profitTrack(planOf({ goalKind: 'profit', goal: 790 }), RATES, R, months(month(1, { sales: m1.sales * 1.5 })))!.lines[1]).toBe('目標の 790 万円に 1 万円足りません。');
  });

  it('どの道でも届かないときは、計画の見直しを言う (届く道だけを並べる)', () => {
    expect(profitTrack(P, RATES, R, months(month(1, { sales: 0, cost: 5 })))!.lines).toEqual([
      '実績を入れた月の調子 (売上は計画の 0%・仕入れは計画の 18%) が 3 年目まで続くと、3年目の利益 (税金を引いた後) は △1,158 万円の見込みです。',
      '目標の 300 万円に 1,458 万円足りません。',
      'この調子のままでは、売上を増やす道でも、人件費と経費を減らす道でも、原価率を下げる道でも届きません。計画そのものを見直します。',
    ]);
    expect(profitTrack(planOf({ goalKind: 'profit', goal: 100_000 }), RATES, R, months(month(1, { sales: m1.sales })))!.lines[2]).toBe(
      'この調子のままでは、売上を増やす道でも、人件費と経費を減らす道でも、原価率を下げる道でも届きません。計画そのものを見直します。',
    );
    // 人件費が 3 倍: 売上でも費用でも、混ぜても届く (届く道を全部並べる)。
    expect(profitTrack(P, RATES, R, months(month(1, { labor: m1.labor * 3 })))!.lines[2]).toBe(
      'この調子から目標に届くには、売上をさらに 140% 増やすか、人件費と経費をさらに 70% 減らすか、売上を 47% 増やして人件費と経費も 47% 減らすことが要ります。次の輪の「次にやる事」に、この差を埋める事を 1 つ書きます。',
    );
    // 目標 2,000 万円: 売上の道だけが届く。目標 1,200 万円: 費用だけでは届かず、売上か、混ぜる道で届く。
    const way = (goal: number): string => profitTrack(planOf({ goalKind: 'profit', goal }), RATES, R, months(month(1, { sales: m1.sales })))!.lines[2]!;
    expect(way(2000)).toBe('この調子から目標に届くには、売上をさらに 207% 増やすことが要ります。次の輪の「次にやる事」に、この差を埋める事を 1 つ書きます。');
    expect(way(1200)).toBe('この調子から目標に届くには、売上をさらに 121% 増やすか、売上を 66% 増やして人件費と経費も 66% 減らすことが要ります。次の輪の「次にやる事」に、この差を埋める事を 1 つ書きます。');
  });

  /** 計画の数の欄のうち、元の計画から変わった欄だけ。 */
  const moved = (plan: FundPlan, base: FundPlan = P): Record<string, number> => Object.fromEntries(FUND_PLAN_NUMBER_KEYS.filter((k) => plan[k] !== base[k]).map((k) => [k, plan[k]]));
  const profit3 = (plan: FundPlan): number => computeFundPlan(plan, RATES).years[2]!.afterTax;

  it('paceApplies: 計画どおりの実績なら、いまの計画から逆算した道と同じ数字を、欄に入れられる形で返す', () => {
    const applies = paceApplies(P, RATES, R, AS_PLANNED);
    expect(applies.map((a) => [a.key, a.label])).toEqual([['sales', '売上を増やす'], ['costs', '人件費と経費を減らす'], ['rate', '原価率 (仕入れの割合) を下げる'], ['both', '売上を増やし、費用も減らす']]);
    expect(applies.map((a) => a.plan)).toEqual(solved({ goalKind: 'profit', goal: 300 }).routes.map((r) => r.plan));
    expect(applies.map((a) => moved(a.plan))).toEqual([
      { salesReduced1: 750, salesReduced2: 1125, salesReduced3: 1375, salesStandard1: 750, salesStandard2: 1000, salesStandard3: 1250 },
      { labor1: 337, labor2: 422, labor3: 506, other1: 211, other2: 232, other3: 253 },
      { costPct: 18.99 },
      { salesReduced1: 682, salesReduced2: 1022, salesReduced3: 1249, salesStandard1: 682, salesStandard2: 909, salesStandard3: 1136, labor1: 415, labor2: 518, labor3: 622, other1: 259, other2: 285, other3: 311 },
    ]);
    for (const a of applies) expect(profit3(a.plan)).toBeGreaterThanOrEqual(300);
  });

  it('paceApplies: いまの調子に置き直した数字を、万円の整数 (原価率は小数 2 桁) に丸めてから逆算する', () => {
    // 売上 8 割・仕入れ 9 割・人件費 1.1 倍・経費 0.95 倍。原価率は 35 × 0.9 ÷ 0.8 = 39.375 → 39.38。経費の 2 年目は 330 × 0.95 = 313.5 → 314。
    const applies = paceApplies(P, RATES, R, months(month(1, { sales: m1.sales * 0.8, cost: m1.cost * 0.9, labor: m1.labor * 1.1, other: m1.other * 0.95 })));
    expect(applies.map((a) => moved(a.plan))).toEqual([
      {
        costPct: 39.38,
        salesReduced1: 833, salesReduced2: 1250, salesReduced3: 1528, salesStandard1: 833, salesStandard2: 1111, salesStandard3: 1389,
        labor1: 528, labor2: 660, labor3: 792, other1: 285, other2: 314, other3: 342,
      },
      {
        costPct: 39.38,
        salesReduced1: 480, salesReduced2: 720, salesReduced3: 880, salesStandard1: 480, salesStandard2: 640, salesStandard3: 800,
        labor1: 200, labor2: 250, labor3: 301, other1: 108, other2: 119, other3: 129,
      },
      {
        costPct: 39.38,
        salesReduced1: 642, salesReduced2: 963, salesReduced3: 1176, salesStandard1: 642, salesStandard2: 856, salesStandard3: 1070,
        labor1: 350, labor2: 438, labor3: 525, other1: 189, other2: 208, other3: 227,
      },
    ]);
    // 欄に入れた計画は、目標に届く。
    for (const a of applies) expect(profit3(a.plan)).toBeGreaterThanOrEqual(300);
    // 目標の種類と額・始める月は、そのまま。
    expect(applies.map((a) => [a.plan.goalKind, a.plan.goal, a.plan.start])).toEqual(new Array(3).fill(['profit', 300, P.start]));
  });

  it('paceApplies: 届く道だけを返す', () => {
    const only = (goal: number): string[] => paceApplies(planOf({ goalKind: 'profit', goal }), RATES, R, months(month(1, { sales: m1.sales }))).map((a) => a.key);
    expect(only(2000)).toEqual(['sales']);
    expect(only(1200)).toEqual(['sales', 'both']);
    expect(only(100_000)).toEqual([]);
  });

  it('paceApplies: 現金の目標・目標なし・実績なし・届く見込みのときは空', () => {
    expect(paceApplies(planOf({ goalKind: 'cash', goal: 300 }), RATES, R, AS_PLANNED)).toEqual([]);
    expect(paceApplies(planOf({ goalKind: 'profit', goal: 0 }), RATES, R, AS_PLANNED)).toEqual([]);
    expect(paceApplies(P, RATES, R, months())).toEqual([]);
    const fast = months(month(1, { sales: m1.sales * 1.5 }));
    expect(paceApplies(P, RATES, R, fast)).toEqual([]);
    // 万円に丸めて 0 の差 (見込み 789.4…・目標 789.6) でも、足りないので出す (丸めずに比べる)。見込みより下の目標では出さない。
    expect(paceApplies(planOf({ goalKind: 'profit', goal: 789.6 }), RATES, R, fast).map((a) => a.key)).toEqual(['sales', 'costs', 'rate', 'both']);
    expect(paceApplies(planOf({ goalKind: 'profit', goal: 790 }), RATES, R, fast).map((a) => a.key)).toEqual(['sales', 'costs', 'rate', 'both']);
    expect(paceApplies(planOf({ goalKind: 'profit', goal: 789.4 }), RATES, R, fast)).toEqual([]);
    // ★ 見込みがちょうど目標のときは、出さない —— 欄に入れられる数へ丸めた計画 (売上が端数ぶん減る) では目標に足りなくても、
    //    「届く見込み」と言った横に、入れる口を並べない。
    const slow = months(month(1, { sales: m1.sales * 1.0004 }));
    const seen = profitTrack(planOf({ goalKind: 'profit', goal: 1 }), RATES, R, slow)!.bars[2]!.value as number;
    const exact = planOf({ goalKind: 'profit', goal: seen });
    expect(profitTrack(exact, RATES, R, slow)!.lines[1]).toMatch(/^目標の [0-9,]+ 万円に届く見込みです。$/);
    // 丸めた計画は、目標に足りない (この判定を外すと、ここで道が出る)。
    const rounded = planOf({ goalKind: 'profit', goal: seen, salesReduced1: 600, salesReduced2: 900, salesReduced3: 1100, salesStandard1: 600, salesStandard2: 800, salesStandard3: 1000 });
    expect(computeFundPlan(rounded, RATES).years[2]!.afterTax).toBeLessThan(seen);
    expect(paceApplies(exact, RATES, R, slow)).toEqual([]);
    // 計画どおりの実績 (見込み 88.78…) で目標 89: 「1 万円未満足りません」と言い、道も出す (言う文と、入れる口が食い違わない)。
    expect(profitTrack(planOf({ goalKind: 'profit', goal: 89 }), RATES, R, AS_PLANNED)!.lines.slice(1)).toEqual([
      '目標の 89 万円に 1 万円未満足りません。',
      // 動かす割合が 0% に丸まるときは「1% 未満」と言う (「0% 増やす」とは言わない)。
      'この調子から目標に届くには、売上をさらに 1% 未満 増やすか、人件費と経費をさらに 1% 未満 減らすか、原価率を 35% から 34.98% へ下げるか、売上を 1% 未満 増やして人件費と経費も 1% 未満 減らすことが要ります。次の輪の「次にやる事」に、この差を埋める事を 1 つ書きます。',
    ]);
    expect(paceApplies(planOf({ goalKind: 'profit', goal: 89 }), RATES, R, AS_PLANNED).map((a) => a.key)).toEqual(['sales', 'costs', 'rate', 'both']);
  });

  it('sameNumbers: 計画の数の欄がどれも同じときだけ true (目標・始める月・選びは見ない)', () => {
    expect(sameNumbers(P, { ...P })).toBe(true);
    expect(sameNumbers(P, { ...P, goal: 999, goalKind: 'cash', start: '2030-01', growth: 'flat' } as FundPlan)).toBe(true);
    for (const k of FUND_PLAN_NUMBER_KEYS) expect(sameNumbers(P, { ...P, [k]: P[k] + 1 }), k).toBe(false);
  });

  it('goalProgress: 目標の種類で、比べ方を分ける', () => {
    expect(goalProgress(P, RATES, R, AS_PLANNED)).toEqual(profitTrack(P, RATES, R, AS_PLANNED));
    const cash = goalProgress(planOf({ goalKind: 'cash', goal: 300 }), RATES, R, months(month(1, { balance: m1.balance })))!;
    expect(cash.bars).toEqual([]);
    expect(cash.series.map((s) => s.label)).toEqual(['計画', '実績', '目標']);
    expect(cash.lines[1]).toContain('計画との差がそのまま続くと、3年目の終わりは');
    expect(goalProgress(planOf({ goalKind: 'cash', goal: 0 }), RATES, R, AS_PLANNED)).toBeNull();
  });
});

describe('道の文: 目標にしていない側の数 (2027-01-01)', () => {
  const man = (v: number): string => `${Math.round(Math.abs(v)).toLocaleString('ja-JP')}`;
  const otherOf = (ls: readonly string[]): string | undefined => ls.find((l) => l.startsWith('このとき、'));

  it('★ 利益の目標なら、その年の終わりの現金を言う。入っている納める前の税金も言う', () => {
    const base = planOf({ goal: 200, goalKind: 'profit', goalYear: '2' });
    const a = solveGoal(base, RATES) as GoalAnswer;
    const now = computeFundPlan(base, RATES);
    expect(a.otherNow).toBe(now.years[1]!.cash);
    for (const k of ['sales', 'costs', 'both'] as const) {
      const r = computeFundPlan(route(a, k).plan, RATES);
      const tax = unpaidAtYearEnd(r, 2);
      expect(tax).toBeGreaterThan(1);
      expect(otherOf(goalRouteLines(route(a, k), base, a)), k).toBe(
        `このとき、2年目の終わりの現金は ${man(r.years[1]!.cash)} 万円です (いまの計画では ${man(now.years[1]!.cash)} 万円)。まだ納めていない税金 ${man(tax)} 万円も入っています。`,
      );
    }
  });

  it('★ 現金の目標なら、その年の利益を言い、税金は添えない。資金を足す道では、利益は変わらないと言う', () => {
    const base = planOf({ goal: 1000 });
    const a = solveGoal(base, RATES) as GoalAnswer;
    expect(a.otherNow).toBe(computeFundPlan(base, RATES).years[2]!.afterTax);
    const r = route(a, 'sales').result;
    expect(unpaidAtYearEnd(r, 3)).toBeGreaterThan(1);
    expect(otherOf(goalRouteLines(route(a, 'sales'), base, a))).toBe(`このとき、3年目の利益は ${man(r.years[2]!.afterTax)} 万円です (いまの計画では ${man(a.otherNow)} 万円)。`);
    expect(otherOf(goalRouteLines(route(a, 'funds'), base, a))).toBe(`このとき、3年目の利益は ${man(a.otherNow)} 万円のまま変わりません。`);
  });

  it('届かない道では言わない。納める税金が無ければ、税金は添えない', () => {
    const far = planOf({ goal: 90_000 });
    const a = solveGoal(far, RATES) as GoalAnswer;
    expect(route(a, 'costs').reachable).toBe(false);
    expect(otherOf(goalRouteLines(route(a, 'costs'), far, a))).toBeUndefined();
    const p1 = planOf({ goal: 200, goalKind: 'profit', goalYear: '2' });
    const b = solveGoal(p1, RATES) as GoalAnswer;
    const none = { ...route(b, 'sales'), result: { ...route(b, 'sales').result, months: route(b, 'sales').result.months.map((x) => ({ ...x, vat: 0, corp: 0 })) } };
    expect(otherOf(goalRouteLines(none, p1, b))).toMatch(/万円\)。$/);
  });
});

describe('年ごとの動かし方 (2026-12-31)', () => {
  const p = planOf({ goal: 1000, salesReduced1: 600, salesReduced2: 900, salesReduced3: 1200, salesStandard1: 0, salesStandard2: 0, salesStandard3: 0 });
  const at = (spread: unknown, mix: unknown = null, over: Partial<FundPlan> = {}): { a: GoalAnswer; base: FundPlan } => {
    const base = { ...p, ...over } as FundPlan;
    return { a: solveGoal(base, RATES, mix, spread) as GoalAnswer, base };
  };
  const salesOf = (q: FundPlan): number[] => [q.salesReduced1, q.salesReduced2, q.salesReduced3];
  const costsOf = (q: FundPlan): number[] => [q.labor1, q.labor2, q.labor3];

  it('選択肢と読み方 (知らない値は、どの年も同じ割合)', () => {
    expect(GOAL_SPREADS).toEqual(['even', 'ramp', 'later', 'own']);
    expect(GOAL_SPREAD_LABELS).toEqual({
      even: 'どの年も同じ割合で動かす',
      ramp: 'だんだん大きく動かす (1年目は3年目の3分の1・2年目は3分の2)',
      later: '2年目から動かす (1年目は変えない)',
      own: '年ごとに、自分で決める',
    });
    expect(GOAL_WEIGHT_LABELS).toEqual(['変えない', '4分の1', '半分', '4分の3', 'いっぱいに']);
    expect([sanitizeGoalSpread('ramp'), sanitizeGoalSpread('later'), sanitizeGoalSpread('even'), sanitizeGoalSpread('x'), sanitizeGoalSpread(null)]).toEqual(['ramp', 'later', 'even', 'even', 'even']);
    expect(at('ramp').a.spread).toBe('ramp');
    expect(solveGoal(p, RATES)).toEqual(at('even').a);
  });

  it('★ だんだん大きく: 増やす割合が 1:2:3 になり、目標に届く、いちばん小さい動かし方', () => {
    const { a, base } = at('ramp');
    const r = route(a, 'sales');
    const [x1, x2, x3] = salesOf(r.plan).map((v, i) => v / salesOf(base)[i]! - 1) as [number, number, number];
    expect(x1 / x3).toBeCloseTo(1 / 3, 1);
    expect(x2 / x3).toBeCloseTo(2 / 3, 1);
    expect(r.reached).toBeGreaterThanOrEqual(1000);
    expect(goalMetric(computeFundPlan({ ...r.plan, salesReduced3: r.plan.salesReduced3 - 3 }, RATES), 'cash', 3)).toBeLessThan(1000);
    expect(costsOf(r.plan)).toEqual(costsOf(base));
    const said = [x1, x2, x3].map((x, i) => `${i + 1}年目 ${Math.round(x * 100)}%`).join('・');
    expect(x3).toBeGreaterThan(0.1);
    expect(goalRouteLines(r, base, a)[0]).toContain(`売上を、年ごとの割合 (${said}) で増やします。年ごとに `);
  });

  it('★ 2年目から: 1年目の数字は変えない (売上・費用・混ぜる道)。資金を足す道は、動かし方に依らない', () => {
    const { a, base } = at('later');
    expect(salesOf(route(a, 'sales').plan)[0]).toBe(600);
    expect(salesOf(route(a, 'sales').plan)[1]).toBeGreaterThan(900);
    const costs = route(a, 'costs').plan;
    expect([costs.labor1, costs.other1]).toEqual([base.labor1, base.other1]);
    expect(costs.labor2).toBeLessThan(base.labor2);
    const both = route(a, 'both').plan;
    expect([both.salesReduced1, both.labor1]).toEqual([600, base.labor1]);
    expect(route(a, 'funds').plan).toEqual(route(at('even').a, 'funds').plan);
    expect(goalRouteLines(route(a, 'sales'), base, a)[0]).toContain('(1年目 変えない・2年目 ');
  });

  it('混ぜる道で決めた割合は、いちばん大きく動かす年の割合になる (整数で数える)', () => {
    const cut = at('ramp', '30');
    const c = route(cut.a, 'both').plan;
    expect(costsOf(c)).toEqual(costsOf(cut.base).map((v, i) => Math.floor((v * (100 - 10 * (i + 1))) / 100)));
    expect(goalRouteLines(route(cut.a, 'both'), cut.base, cut.a)[1]).toMatch(/^人件費と経費を、いちばん大きい年で 30% 減らすと決めて、年ごとに /);
    const up = at('ramp', 'up30', { goal: 2500 });
    expect(salesOf(route(up.a, 'both').plan)).toEqual([660, 1080, 1560]);
    const l = goalRouteLines(route(up.a, 'both'), up.base, up.a);
    expect(l[0]).toMatch(/^売上を、いちばん大きい年で 30% 増やすと決めて、年ごとに /);
    const all = (q: FundPlan): number[] => [q.labor1 + q.other1, q.labor2 + q.other2, q.labor3 + q.other3];
    const cutSaid = all(route(up.a, 'both').plan).map((v, i) => `${i + 1}年目 ${Math.round((1 - v / all(up.base)[i]!) * 100)}%`).join('・');
    expect(l[1]).toContain(`人件費と経費を、年ごとの割合 (${cutSaid}) で減らします。`);
    expect(goalRouteLines(route(at('even', '30').a, 'both'), p, at('even', '30').a)[1]).toMatch(/^人件費と経費を、30% 減らすと決めて/);
  });

  it('1年目の利益が目標なら、2年目から動かす道は届かないと言う', () => {
    const over: Partial<FundPlan> = { goalKind: 'profit', goalYear: '1', goal: 300 };
    expect(route(at('even', null, over).a, 'sales').reachable).toBe(true);
    const { a, base } = at('later', null, over);
    const r = route(a, 'sales');
    expect(r.reachable).toBe(false);
    expect(goalRouteLines(r, base, a).join('')).toContain('この道だけでは届きません');
  });

  it('自分で決めた強さの読み方 (形の違う値は、どの年も同じ割合)', () => {
    expect(ownSpreadValue([0, 2, 4])).toBe('own:0-2-4');
    expect(goalSpreadOf('own:0-2-4')).toEqual({ spread: 'own', weights: [0, 2, 4] });
    expect(goalSpreadOf('own')).toEqual({ spread: 'own', weights: [4, 4, 4] });
    expect(goalSpreadOf('ramp')).toEqual({ spread: 'ramp', weights: [1, 2, 3] });
    for (const bad of ['own:', 'own:5-0-0', 'own:0-2', 'own:0-2-4-1', 'xown:0-2-4', 'own:0-2-44', ['own:0-2-4'], 4]) {
      expect(goalSpreadOf(bad), String(bad)).toEqual({ spread: 'even', weights: [3, 3, 3] });
    }
    expect([sanitizeGoalSpread('own:1-0-3'), sanitizeGoalSpread('own'), sanitizeGoalSpread('own:9-9-9')]).toEqual(['own:1-0-3', 'own:4-4-4', 'even']);
  });

  it('★ 自分で決めた強さ: 半分の年は、いちばん強い年の半分だけ動く。変えない年は動かない', () => {
    const { a, base } = at('own:0-2-4');
    const sales = salesOf(route(a, 'sales').plan);
    const [x2, x3] = [sales[1]! / 900 - 1, sales[2]! / 1200 - 1];
    expect(sales[0]).toBe(600);
    expect(x3).toBeGreaterThan(0.1);
    expect(x2 / x3).toBeCloseTo(0.5, 1);
    expect(route(a, 'sales').reached).toBeGreaterThanOrEqual(1000);
    expect(goalRouteLines(route(a, 'sales'), base, a)[0]).toContain('(1年目 変えない・2年目 ');
    // 決めた割合は、いちばん強い年の割合 (30% → 0%・15%・30%)。
    const cut = at('own:0-2-4', '30');
    expect(costsOf(route(cut.a, 'both').plan)).toEqual(costsOf(cut.base).map((v, i) => Math.floor((v * (100 - 15 * i)) / 100)));
  });

  it('★ 強さは年どうしの比べ方なので、どの年も同じなら「同じ割合」と同じ数字・同じ文になる', () => {
    const even = at('even', '30');
    for (const same of ['own:4-4-4', 'own:1-1-1']) {
      const own = at(same, '30');
      expect(own.a.routes, same).toEqual(even.a.routes);
      expect(spreadEven(own.a)).toBe(true);
      for (const k of ['sales', 'costs', 'both'] as const) expect(goalRouteLines(route(own.a, k), p, own.a)).toEqual(goalRouteLines(route(even.a, k), p, even.a));
    }
    expect([spreadEven(at('ramp').a), spreadEven(at('own:4-4-0').a), spreadEven(at('own:0-4-4').a)]).toEqual([false, false, false]);
  });

  it('どの年も「変えない」なら、売上と費用の道は出さず、原価率を下げる道と、資金を足す道だけを残す', () => {
    const { a } = at('own:0-0-0');
    expect(spreadStill(a)).toBe(true);
    expect(a.routes.map((x) => x.key)).toEqual(['rate', 'funds']);
    expect(route(a, 'rate').plan).toEqual(route(at('even').a, 'rate').plan);
    expect(route(a, 'funds').plan).toEqual(route(at('even').a, 'funds').plan);
    expect(at('own:0-0-0', null, { goalKind: 'profit' }).a.routes.map((x) => x.key)).toEqual(['rate']);
    expect(spreadStill(at('own:1-0-0').a)).toBe(false);
  });
});

describe('利益と現金の目標を、同時に決める', () => {
  const both = (over: Partial<FundPlan>): GoalAnswer => solved({ goalKind: 'profit', ...over });
  const at3 = (p: FundPlan): { cash: number; profit: number } => {
    const y = computeFundPlan(p, RATES).years[2]!;
    return { cash: y.cash, profit: y.afterTax };
  };
  const keys = (a: GoalAnswer): string[] => a.routes.map((r) => r.key);

  it('決めた額を利益と現金に分ける。「目標の額」が無ければ、もう 1 つの額は数えない', () => {
    expect(goalsOf({ goalKind: 'profit', goal: 3, goalOther: 5 })).toEqual({ profit: 3, cash: 5 });
    expect(goalsOf({ goalKind: 'cash', goal: 3, goalOther: 5 })).toEqual({ profit: 5, cash: 3 });
    expect(goalsOf({ goalKind: 'cash', goal: 0, goalOther: 5 })).toEqual({ profit: 0, cash: 0 });
    expect(goalsOf({ goalKind: 'cash', goal: 3 } as unknown as FundPlan)).toEqual({ profit: 0, cash: 3 });
    expect(solveGoal(planOf({ goal: 0, goalOther: 500 }), RATES)).toBeNull();
  });

  it('★ どの道も、両方の目標に届く。1 万円ぶん小さく動かすと、どちらかが届かない', () => {
    // 現金のほうが遠い・利益のほうが遠い の両方で見る。
    for (const o of [{ goalKind: 'profit', goal: 300, goalOther: 1500 }, { goalKind: 'cash', goal: 1500, goalOther: 300 }, { goalKind: 'profit', goal: 300, goalOther: 560 }, { goalKind: 'cash', goal: 560, goalOther: 300 }]) {
      const a = solved(o);
      const { profit, cash } = goalsOf(planOf(o));
      expect(keys(a)).toEqual(['sales', 'costs', 'rate', 'both']);
      for (const r of a.routes) {
        const now = at3(r.plan);
        expect([r.reachable, now.profit >= profit, now.cash >= cash]).toEqual([true, true, true]);
      }
      const s = route(a, 'sales').plan;
      const less = at3({ ...s, salesReduced1: s.salesReduced1 - 3, salesReduced2: s.salesReduced2 - 3, salesReduced3: s.salesReduced3 - 3 });
      expect(less.profit < profit || less.cash < cash).toBe(true);
    }
  });

  it('先にどちらを選んでも、同じ計画になる', () => {
    const plans = (a: GoalAnswer): FundPlanResult[] => a.routes.map((r) => r.result);
    expect(plans(solved({ goalKind: 'profit', goal: 300, goalOther: 1500 }))).toEqual(plans(solved({ goalKind: 'cash', goal: 1500, goalOther: 300 })));
  });

  it('遠いほうの目標だけを決めたときと、動かし方が同じ (近いほうは、ついでに届く)', () => {
    const num = (a: GoalAnswer): number[] => a.routes.filter((r) => r.key !== 'funds').map((r) => r.plan.salesReduced1 + r.plan.labor1);
    expect(num(both({ goal: 300, goalOther: 1500 }))).toEqual(num(solved({ goalKind: 'cash', goal: 1500 })));
    expect(num(both({ goal: 300, goalOther: 560 }))).toEqual(num(solved({ goalKind: 'profit', goal: 300 })));
  });

  it('★ 片方だけ届いていても「届いている」とは言わない。両方に届けば言い、道は出さない', () => {
    const half = solved({ goalKind: 'cash', goal: 500, goalOther: 100 });
    expect([half.met, half.otherGoal]).toEqual([false, 100]);
    expect(goalHeadline(half)).toBe('いまの計画では、3年目の終わりの現金は 553 万円です。目標の 500 万円に届いています。3年目の利益は 89 万円です。目標の 100 万円まで、あと 11 万円です。');
    // ちょうど目標の額 (丸めていない数で同じ) は、届いている。
    const now = at3(planOf());
    const exact = both({ goal: now.profit, goalOther: now.cash });
    expect(exact.met).toBe(true);
    expect(goalHeadline(exact)).toBe('いまの計画では、3年目の利益は 89 万円です。目標の 89 万円に届いています。3年目の終わりの現金は 553 万円です。目標の 553 万円に届いています。');
    const whole = both({ goal: 50, goalOther: 500 });
    expect([whole.met, whole.routes]).toEqual([true, []]);
    expect(goalHeadline(whole)).toBe('いまの計画では、3年目の利益は 89 万円です。目標の 50 万円に届いています。3年目の終わりの現金は 553 万円です。目標の 500 万円に届いています。');
  });

  it('★ 目標の 1 つだけを決めたときは、もう片方が赤字でも、届いた物は届いたと言う', () => {
    // 2 年目の利益は △4 万円。現金だけの目標なら、それは問わない。
    const a = solved({ goalKind: 'cash', goal: 400, goalYear: '2' });
    expect([a.otherNow < 0, a.met, a.otherGoal]).toEqual([true, true, 0]);
    expect(keys(solved({ goalKind: 'cash', goal: 600, goalYear: '2' }))).toEqual(['sales', 'costs', 'rate', 'both', 'funds']);
  });

  it('★ 資金を足す道は、利益の側が届いているときだけ出し、出さないときは理由を言う', () => {
    const short = both({ goal: 100, goalOther: 900 });
    expect(keys(short)).toEqual(['sales', 'costs', 'rate', 'both']);
    expect(goalFundsNote(short)).toBe('「始めるときの資金を足す」道は出していません。資金を足しても利益は変わらないので、利益の目標に届かないためです。');
    for (const o of [{ goalKind: 'profit', goal: 50, goalOther: 900 }, { goalKind: 'cash', goal: 900, goalOther: 50 }]) {
      const a = solved(o);
      expect(keys(a)).toEqual(['sales', 'costs', 'rate', 'both', 'funds']);
      expect(route(a, 'funds').plan.own).toBe(847);
      expect(goalFundsNote(a)).toBeNull();
    }
    // 目標が 1 つのとき・両方に届いているときは、何も言わない。
    expect(goalFundsNote(both({ goal: 300 }))).toBeNull();
    expect(goalFundsNote(both({ goal: 50, goalOther: 500 }))).toBeNull();
  });

  it('道の文は、もう 1 つの目標の額も言う', () => {
    expect(lines({ goalKind: 'profit', goal: 300, goalOther: 1500 }, 'sales').slice(1)).toEqual([
      '3年目の利益は 408 万円になります (目標 300 万円)。',
      'このとき、3年目の終わりの現金は 1,501 万円です (目標 1,500 万円・いまの計画では 553 万円)。まだ納めていない税金 169 万円も入っています。',
    ]);
    expect(lines({ goalKind: 'cash', goal: 900, goalOther: 50 }, 'funds')[2]).toBe('このとき、3年目の利益は 89 万円のまま変わりません (目標 50 万円)。');
  });

  it('両方には届かない道は、2 つの数と 2 つの目標を言う', () => {
    expect(route(solved({ goalKind: 'cash', goal: 500, goalOther: 99999 }), 'costs').reachable).toBe(false);
    expect(lines({ goalKind: 'cash', goal: 500, goalOther: 99999 }, 'costs')[1]).toBe(
      'この道だけでは、2 つの目標の両方には届きません。いちばん大きく動かしても、3年目の終わりの現金は 2,786 万円 (目標 500 万円)、3年目の利益は 852 万円 (目標 99,999 万円) です。',
    );
  });

  it('利益を先に選んでいても、現金の目標が在れば、まだ納めていない税金を言う', () => {
    expect(goalTaxNote(both({ goal: 300 }))).toBeNull();
    const said = goalTaxNote(both({ goal: 300, goalOther: 900 }));
    expect(said).toContain('まだ納めていない税金 53 万円が入っています。引いた後は 501 万円です');
    expect(said).toBe(goalTaxNote(solved({ goalKind: 'cash', goal: 900 })));
  });

  const R0 = computeFundPlan(planOf(), RATES);
  const m1 = R0.months[0]!;
  const months: (CycleMonth | null)[] = Array.from({ length: 36 }, (_, i) =>
    i === 0 ? { t: 1, sales: m1.sales * 0.8, cost: null, labor: null, other: null, balance: 300, cause: '', action: '', done: false } : null,
  );

  it('★ 進み具合は、先に選んだ側から順に両方を言い、図も両方を出す', () => {
    const cash = goalProgress(planOf({ goalKind: 'cash', goal: 900 }), RATES, R0, months)!;
    const profit = goalProgress(planOf({ goalKind: 'profit', goal: 300 }), RATES, R0, months)!;
    expect([cash.bars, profit.series]).toEqual([[], []]);
    const a = goalProgress(planOf({ goalKind: 'cash', goal: 900, goalOther: 300 }), RATES, R0, months)!;
    expect(a).toEqual({ lines: [...cash.lines, ...profit.lines], series: cash.series, labels: cash.labels, bars: profit.bars });
    const b = goalProgress(planOf({ goalKind: 'profit', goal: 300, goalOther: 900 }), RATES, R0, months)!;
    expect(b).toEqual({ ...a, lines: [...profit.lines, ...cash.lines] });
    expect(goalProgress(planOf({ goal: 0, goalOther: 300 }), RATES, R0, months)).toBeNull();
  });

  it('★ いまの調子から欄に入れる道は、利益の目標を、どちらに決めていても同じ形で出す', () => {
    const only = paceApplies(planOf({ goalKind: 'profit', goal: 300 }), RATES, R0, months);
    expect(only.map((x) => x.key)).toEqual(['sales', 'costs', 'both']);
    const nums = (xs: readonly { plan: FundPlan }[]): number[][] => xs.map((x) => FUND_PLAN_NUMBER_KEYS.map((k) => x.plan[k]));
    expect(nums(paceApplies(planOf({ goalKind: 'cash', goal: 9000, goalOther: 300 }), RATES, R0, months))).toEqual(nums(only));
    expect(nums(paceApplies(planOf({ goalKind: 'profit', goal: 300, goalOther: 9000 }), RATES, R0, months))).toEqual(nums(only));
    expect(paceApplies(planOf({ goalKind: 'cash', goal: 900 }), RATES, R0, months)).toEqual([]);
  });
});

describe('紙に載せる目標', () => {
  it('★ 決めた目標だけを、先に選んだ側から並べ、届くか・いくら足りないかを言う', () => {
    const rows = (over: Partial<FundPlan>) => {
      const p = planOf(over);
      return goalRows(p, computeFundPlan(p, RATES)).map((r) => [r.key, r.label, r.goal, Math.round(r.reached), r.said]);
    };
    expect(rows({ goal: 0, goalOther: 300 })).toEqual([]);
    expect(rows({ goalKind: 'cash', goal: 500 })).toEqual([['cash', '3年目の終わりの現金', 500, 553, '届く']]);
    expect(rows({ goalKind: 'profit', goal: 300, goalOther: 600 })).toEqual([
      ['profit', '3年目の利益 (税金を引いた後)', 300, 89, '211 万円足りない'],
      ['cash', '3年目の終わりの現金', 600, 553, '47 万円足りない'],
    ]);
    expect(rows({ goalKind: 'cash', goal: 600, goalOther: 50, goalYear: '2' }).map((r) => [r[0], r[1]])).toEqual([['cash', '2年目の終わりの現金'], ['profit', '2年目の利益 (税金を引いた後)']]);
  });

  it('ちょうどの額は届く。1 万円に満たない不足も、届くとは言わない', () => {
    const p = planOf();
    const r = computeFundPlan(p, RATES);
    const exact = r.years[2]!.cash;
    expect(goalRows({ ...p, goal: exact }, r)[0]!.said).toBe('届く');
    expect(goalRows({ ...p, goal: exact + 0.2 }, r)[0]!.said).toBe('1 万円未満足りない');
  });

  it('「もし」の計算を渡すと、その数字で比べる', () => {
    const p = planOf({ goal: 500 });
    const bad = computeFundPlan(p, RATES, { salesPct: 80, lagMonths: 0, delayMonths: 0 });
    expect(goalRows(p, bad)[0]!.reached).toBe(bad.years[2]!.cash);
    expect(goalRows(p, bad)[0]!.said).toContain('足りない');
  });
});

describe('原価率を下げる道', () => {
  const bought = (p: FundPlan): number => computeFundPlan(p, RATES).years[2]!.cost;

  it('★ 原価率の欄だけを下げ、目標に届く、いちばん高い原価率 (小数 2 桁) を返す', () => {
    for (const o of [{ goalKind: 'profit', goal: 300 }, { goalKind: 'cash', goal: 1000 }]) {
      const r = route(solved(o), 'rate');
      expect(r.reachable).toBe(true);
      expect(Math.abs(r.plan.costPct * 100 - Math.round(r.plan.costPct * 100))).toBeLessThan(1e-9);
      expect({ ...r.plan, costPct: 35 }).toEqual(planOf(o));
      const y = (p: FundPlan): number => goalMetric(computeFundPlan(p, RATES), o.goalKind, 3);
      expect(y(r.plan)).toBeGreaterThanOrEqual(o.goal);
      expect(y({ ...r.plan, costPct: r.plan.costPct + 0.02 })).toBeLessThan(o.goal);
      expect(bought(r.plan)).toBeLessThan(bought(planOf(o)));
    }
    expect(route(solved({ goalKind: 'profit', goal: 300 }), 'rate').plan.costPct).toBe(18.99);
  });

  it('仕入れが無い計画 (原価率か売上が 0) では出さない', () => {
    const keys = (over: Partial<FundPlan>): string[] => solved({ goal: 5000, ...over }).routes.map((r) => r.key);
    expect(keys({ costPct: 0 })).toEqual(['sales', 'costs', 'both', 'funds']);
    expect(keys(NO_SALES)).not.toContain('rate');
    expect(keys({})).toContain('rate');
  });

  it('年ごとの動かし方・混ぜる割合は掛からない', () => {
    const p = planOf({ goalKind: 'profit', goal: 300 });
    const even = route(solveGoal(p, RATES) as GoalAnswer, 'rate').plan;
    for (const spread of ['ramp', 'later', 'own:0-2-4']) expect(route(solveGoal(p, RATES, '20', spread) as GoalAnswer, 'rate').plan).toEqual(even);
  });

  it('★ 道の文: 前と後の原価率と、年ごとの仕入れを言う。届かないときは 0% まで下げた数を言う', () => {
    expect(lines({ goalKind: 'profit', goal: 300 }, 'rate').slice(0, 2)).toEqual([
      '原価率 (仕入れ ÷ 売上) を、35% から 18.99% へ下げます。売上は変えず、仕入れを年ごとに 420・595・735 万円から 228・323・399 万円へ減らす計算です。',
      '3年目の利益は 300 万円になります (目標 300 万円)。',
    ]);
    const far = lines({ goalKind: 'profit', goal: 9000 }, 'rate');
    expect(far[0]).toContain('35% から 0% へ下げます');
    expect(far[0]).toContain('から 0・0・0 万円へ');
    expect(far[1]).toContain('この道だけでは届きません');
  });

  it('いまの調子からの道も、調子に置き直した原価率 (小数 2 桁) から言う', () => {
    const R0 = computeFundPlan(planOf(), RATES);
    const m1 = R0.months[0]!;
    const ms: (CycleMonth | null)[] = new Array<CycleMonth | null>(36).fill(null);
    ms[0] = { t: 1, sales: m1.sales, cost: m1.cost * 1.01, labor: null, other: null, balance: null, cause: '', action: '', done: false };
    const p = planOf({ goalKind: 'profit', goal: 300 });
    expect(profitTrack(p, RATES, R0, ms)!.lines[2]).toContain('原価率を 35.35% から 18.99% へ下げるか');
    const r = paceApplies(p, RATES, R0, ms).find((x) => x.key === 'rate')!;
    expect([r.label, r.plan.costPct]).toEqual(['原価率 (仕入れの割合) を下げる', 18.99]);
  });
});
