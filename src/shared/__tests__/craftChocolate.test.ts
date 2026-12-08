import { describe, expect, it } from 'vitest';
import {
  CRAFT_CHOCOLATE_PERMITS,
  CRAFT_CHOCOLATE_PLAN_DEFAULTS as D,
  CRAFT_CHOCOLATE_PLAN_KEYS,
  DEFAULT_INVESTMENTS,
  DEFAULT_SIDE_PRODUCTS,
  INVESTMENT_SPEC,
  SIDE_PRODUCT_SPEC,
  beanKgPerChocolateKg,
  craftChocolateWarnings,
  estimateCraftChocolate,
  expansionSteps,
  laborCheck,
  monthlyDepreciation,
  monthlyEconomics,
  monthlyProduction,
  paybackMonth,
  workDayPlan,
  type CraftChocolatePlan,
} from '../craftChocolate';
import { farmListOrDefault, sanitizeFarmList } from '../farmProductList';

/** 計算を追いやすい入力 (自家の豆で足りる・生鮮なし・設備なし)。 */
const SIMPLE: CraftChocolatePlan = {
  ...D,
  cacaoTrees: 120,
  dryBeanKgPerTreeYear: 1, // 月 10 kg
  monthsToFirstHarvest: 0,
  boughtBeanYenPerKg: 0,
  cacaoPct: 40,
  nibYieldPct: 80, // 仕上がり 1 kg に豆 0.5 kg
  batchKg: 5,
  batchesPerMonth: 4, // 豆 10 kg
  pieceGrams: 20, // 1 回 250 粒・月 1000 粒
  piecePriceYen: 1000,
  sellThroughPct: 80, // 800 粒
  packagingYenPerPiece: 100,
  otherIngredientYenPerKg: 1000,
  salesFeePct: 10,
  electricityYenPerMonth: 100_000,
  suppliesYenPerMonth: 10_000,
  workDaysPerWeek: 3,
  hoursPerWorkDay: 4, // 月 52 h
  hourlyWageYen: 1000,
  hoursPerBatch: 5,
  farmHoursPerWeek: 3, // 月 20 + 13 = 33 h
  fixedYenPerMonth: 50_000,
};

describe('カカオ・クラフトチョコの試算', () => {
  it('仕上がり 1 kg に要る豆 = カカオ由来の割合 ÷ 歩留まり。歩留まり 0 は Infinity (足りない側へ倒れる)', () => {
    expect(beanKgPerChocolateKg({ cacaoPct: 40, nibYieldPct: 80 })).toBeCloseTo(0.5);
    expect(beanKgPerChocolateKg({ cacaoPct: 40, nibYieldPct: 0 })).toBe(Infinity);
  });

  it('自家の豆で足りれば計画どおり仕込み、粒数と売れる数は切り捨て', () => {
    const p = monthlyProduction(SIMPLE, true);
    expect(p).toEqual({ ownBeanKg: 10, neededBeanKg: 10, boughtBeanKg: 0, batches: 4, pieces: 1000, piecesSold: 800 });
  });

  it('豆が足りず買わない設定なら、仕込みを豆の量まで減らす', () => {
    const p = monthlyProduction({ ...SIMPLE, cacaoTrees: 60 }, true); // 月 5 kg
    expect(p.batches).toBe(2);
    expect(p.pieces).toBe(500);
    expect(p.boughtBeanKg).toBe(0);
  });

  it('豆が足りず買う単価が在れば、不足分を買って計画どおり仕込む', () => {
    const p = monthlyProduction({ ...SIMPLE, cacaoTrees: 60, boughtBeanYenPerKg: 3000 }, true);
    expect(p.batches).toBe(4);
    expect(p.boughtBeanKg).toBe(5);
  });

  it('収穫前は自家の豆が 0 で、買わない設定なら 1 粒も作らない', () => {
    expect(monthlyProduction(SIMPLE, false)).toMatchObject({ ownBeanKg: 0, batches: 0, pieces: 0, piecesSold: 0 });
  });

  it('売れる割合は 100% を超えて数えない', () => {
    expect(monthlyProduction({ ...SIMPLE, sellThroughPct: 150 }, true).piecesSold).toBe(1000);
  });

  it('1 か月の収支は内訳の和と一致し、減価償却を引いて営業利益を出す', () => {
    const e = monthlyEconomics(SIMPLE, [], [{ id: 'm', label: '機械', amountYen: 1_200_000, usefulYears: 10 }], true);
    expect(e.chocolateRevenueYen).toBe(800_000);
    const byKey = Object.fromEntries(e.costs.map((c) => [c.key, c.yen]));
    expect(byKey).toEqual({
      packaging: 100_000, // 作った 1000 粒ぶん
      ingredients: 20_000, // 仕上がり 20 kg
      beans: 0,
      fees: 80_000,
      electricity: 100_000,
      supplies: 10_000,
      labor: 52_000, // 人が入る 52 h (要る 33 h より多い)
      fixed: 50_000,
      'side-cost': 0,
    });
    expect(e.costYen).toBe(412_000);
    expect(e.depreciationYen).toBe(10_000);
    expect(e.operatingProfitYen).toBe(800_000 - 412_000 - 10_000);
    expect(e.operatingMarginPct).toBe(47.3);
    expect(e.cashYen).toBe(e.operatingProfitYen + 10_000);
  });

  it('作業が人の入る時間を超えたら、人件費は要る時間で数える', () => {
    const plan = { ...SIMPLE, workDaysPerWeek: 1 }; // 入る 17.3 h < 要る 33 h
    const e = monthlyEconomics(plan, [], [], true);
    expect(laborCheck(plan, e.production)).toEqual({ neededHours: 33, availableHours: 17.3 });
    expect(e.costs.find((c) => c.key === 'labor')!.yen).toBe(33_000);
  });

  it('売上が 0 なら営業利益率は null (割らない)', () => {
    expect(monthlyEconomics({ ...SIMPLE, piecePriceYen: 0 }, [], [], true).operatingMarginPct).toBeNull();
  });

  it('生鮮・副産物は売上と原価の両方に入る', () => {
    const e = monthlyEconomics(SIMPLE, [{ id: 'x', label: 'いちご', unitsPerMonth: 10, pricePerUnitYen: 500, costPerUnitYen: 100 }], [], true);
    expect(e.sideRevenueYen).toBe(5000);
    expect(e.costs.find((c) => c.key === 'side-cost')!.yen).toBe(1000);
  });

  it('減価償却は 取得額 ÷ 年数 ÷ 12 の和', () => {
    expect(monthlyDepreciation([
      { id: 'a', label: 'a', amountYen: 1_200_000, usefulYears: 10 },
      { id: 'b', label: 'b', amountYen: 600_000, usefulYears: 5 },
    ])).toBe(20_000);
  });

  it('回収: 0 か月目に投資し、収穫前の月は pre・以後は steady を足して、初めて 0 以上になる月', () => {
    expect(paybackMonth(0, -1, 1, 0)).toBe(0);
    expect(paybackMonth(100, 0, 10, 0)).toBe(10);
    expect(paybackMonth(100, -10, 20, 3)).toBe(3 + 7); // 3 か月で -30 → 130 を 20 ずつ
    expect(paybackMonth(100, 0, 0, 0)).toBeNull();
    // 読めない投資額は 0 か月 (= すぐ回収) とは言わない
    expect(paybackMonth(Number.NaN, 0, 10, 0)).toBeNull();
    expect(paybackMonth(Number.POSITIVE_INFINITY, 0, 10, 0)).toBeNull();
  });

  it('試算の全部: 予約の上限は来月に作れる粒数 (収穫前なら収穫前の月)', () => {
    const e = estimateCraftChocolate({ ...SIMPLE, monthsToFirstHarvest: 6, boughtBeanYenPerKg: 4000 }, [], []);
    expect(e.preHarvest).not.toBeNull();
    expect(e.reservableNextMonth).toBe(e.preHarvest!.production.pieces);
    expect(estimateCraftChocolate(SIMPLE, [], []).preHarvest).toBeNull();
  });

  it('感度の表は 4 行で、どれも基準より悪い (かそれ以下)', () => {
    const e = estimateCraftChocolate({ ...SIMPLE, cacaoTrees: 60, boughtBeanYenPerKg: 3000 }, [], []);
    expect(e.sensitivity.map((s) => s.key)).toEqual(['price-20', 'sell-half', 'electricity+50', 'beans-half']);
    for (const s of e.sensitivity) expect(s.operatingProfitYen).toBeLessThanOrEqual(e.steady.operatingProfitYen);
  });
});

describe('前提の点検 —— 依頼に添えられた試算を入れると、どこが成り立たないかを言う', () => {
  // 依頼の数: 1 粒 2,000 円・全部売れる・電気代 2 万円・160〜200 ㎡ に植わる木 (約 18 本) の豆だけで作る。
  const PASTED: CraftChocolatePlan = {
    ...D,
    cacaoTrees: 18,
    dryBeanKgPerTreeYear: 1,
    monthsToFirstHarvest: 0,
    boughtBeanYenPerKg: 0,
    piecePriceYen: 2000,
    sellThroughPct: 100,
    electricityYenPerMonth: 20_000,
  };
  const e = estimateCraftChocolate(PASTED, [], []);
  const w = craftChocolateWarnings(PASTED, e);

  it('自家の豆では月 1,000 粒に届かない (作れる粒数を言う)', () => {
    expect(e.steady.production.pieces).toBeLessThan(800);
    expect(w.some((x) => x.startsWith('自家の豆が足りません') && x.includes('仕込みを月'))).toBe(true);
  });

  it('全部売れる前提を断る', () => {
    expect(w.some((x) => x.includes('全部売れる前提'))).toBe(true);
  });

  it('対照: 控えめな置き値では「全部売れる」の注意は出ない', () => {
    const d = estimateCraftChocolate(D, DEFAULT_SIDE_PRODUCTS, DEFAULT_INVESTMENTS);
    expect(craftChocolateWarnings(D, d).some((x) => x.includes('全部売れる前提'))).toBe(false);
  });

  it('利益率が 50% を超えると、費用の漏れを確かめるよう言う (標本)', () => {
    const rich = estimateCraftChocolate({ ...SIMPLE, piecePriceYen: 3000 }, [], []);
    expect(rich.steady.operatingMarginPct).toBeGreaterThan(50);
    expect(craftChocolateWarnings({ ...SIMPLE, piecePriceYen: 3000 }, rich).some((x) => x.includes('非常に高い'))).toBe(true);
  });

  it('1 年以内の回収を楽観として断る (標本)', () => {
    const fast = estimateCraftChocolate({ ...SIMPLE, piecePriceYen: 3000 }, [], [{ id: 'm', label: 'm', amountYen: 1_000_000, usefulYears: 10 }]);
    expect(fast.paybackMonths).not.toBeNull();
    expect(fast.paybackMonths!).toBeLessThanOrEqual(12);
    expect(craftChocolateWarnings(SIMPLE, fast).some((x) => x.includes('1 年以内の回収'))).toBe(true);
  });

  it('作業が収まらないときと、収穫前の持ち出しを言う (標本)', () => {
    const plan = { ...SIMPLE, workDaysPerWeek: 1, monthsToFirstHarvest: 12 };
    const est = estimateCraftChocolate(plan, [], []);
    const ws = craftChocolateWarnings(plan, est);
    expect(ws.some((x) => x.startsWith('作業が人の入る時間に収まりません'))).toBe(true);
    expect(ws.some((x) => x.startsWith('収穫が始まるまでの 12 か月'))).toBe(true);
  });
});

describe('段取り・段階・窓口の案内', () => {
  it('稼働日の段取りは 4 行で、週の上限の粒数を名乗る', () => {
    const lines = workDayPlan(SIMPLE, monthlyProduction(SIMPLE, true));
    expect(lines).toHaveLength(4);
    expect(lines[2]).toContain(`週 ${Math.floor(1000 / (52 / 12))} 粒が上限`);
  });

  it('第 3 段階の目安: 作業が収まっていれば「急いで機械を買う理由はまだありません」', () => {
    const steps = expansionSteps(estimateCraftChocolate(SIMPLE, [], []));
    expect(steps.map((s) => s.key)).toEqual(['measure', 'semi-auto', 'robot']);
    expect(steps[1]!.status).toContain('急いで機械を買う理由はまだありません');
    const over = expansionSteps(estimateCraftChocolate({ ...SIMPLE, workDaysPerWeek: 1 }, [], []));
    expect(over[1]!.status).toContain('超えています');
  });

  it('窓口の案内は判定をせず、確かめる先を必ず持つ。ハリナシバチは「確かめられていない」と言う', () => {
    expect(CRAFT_CHOCOLATE_PERMITS.length).toBeGreaterThanOrEqual(6);
    for (const p of CRAFT_CHOCOLATE_PERMITS) expect(p.where.length).toBeGreaterThan(0);
    expect(CRAFT_CHOCOLATE_PERMITS.find((p) => p.key === 'stingless-bee')!.what).toContain('確かめられていません');
  });
});

describe('置き値と一覧の決まり', () => {
  it('置き値は全部の欄を持ち、欄の鍵の並びと一致する (両方向)', () => {
    expect(Object.keys(D).sort()).toEqual([...CRAFT_CHOCOLATE_PLAN_KEYS].sort());
  });

  it('参考の一覧は自分の決まりを通る (保存が壊れていれば参考へ戻る)', () => {
    expect(sanitizeFarmList(SIDE_PRODUCT_SPEC, DEFAULT_SIDE_PRODUCTS)).toEqual(DEFAULT_SIDE_PRODUCTS);
    expect(sanitizeFarmList(INVESTMENT_SPEC, DEFAULT_INVESTMENTS)).toEqual(DEFAULT_INVESTMENTS);
    expect(farmListOrDefault(INVESTMENT_SPEC, 'broken')).toBe(INVESTMENT_SPEC.builtins);
  });

  it('使う年数は 1 以上の整数 (0 年で割らない)', () => {
    expect(sanitizeFarmList(INVESTMENT_SPEC, [{ id: 'x', label: 'x', amountYen: 1, usefulYears: 0 }])).toEqual([]);
  });
});
