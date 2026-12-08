import { describe, expect, it } from 'vitest';
import {
  CRAFT_CHOCOLATE_PERMITS,
  CRAFT_CHOCOLATE_PLAN_DEFAULTS as D,
  CRAFT_CHOCOLATE_PLAN_KEYS,
  DEFAULT_INVESTMENTS,
  DEFAULT_SIDE_PRODUCTS,
  INVESTMENT_SPEC,
  MAX_HOURS_PER_WORK_DAY,
  MAX_WORK_DAYS_PER_WEEK,
  SIDE_PRODUCT_SPEC,
  adviseSchedule,
  beanKgPerChocolateKg,
  craftChocolateWarnings,
  estimateCraftChocolate,
  expansionSteps,
  laborCheck,
  monthlyDepreciation,
  monthlyEconomics,
  monthlyProduction,
  paybackMonth,
  scheduleAdviceNote,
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

describe('値を留める (変異検査が教えた境目と文面)', () => {
  const noPayback = (e: ReturnType<typeof estimateCraftChocolate>) => ({ ...e, paybackMonths: null });

  it('歩留まり 0 は、カカオ由来の割合も 0 でも Infinity (0 ÷ 0 の NaN にしない)', () => {
    expect(beanKgPerChocolateKg({ cacaoPct: 0, nibYieldPct: 0 })).toBe(Infinity);
  });

  it('自家の豆が余っているときは、買う単価が在っても買わない (負の量を買わない)', () => {
    const p = monthlyProduction({ ...SIMPLE, cacaoTrees: 240, boughtBeanYenPerKg: 3000 }, true);
    expect(p).toMatchObject({ ownBeanKg: 20, neededBeanKg: 10, boughtBeanKg: 0, batches: 4 });
  });

  it('仕上がり 0 × 歩留まり 0 (NaN) でも仕込みは 0 回 (NaN を出さない)', () => {
    const p = monthlyProduction({ ...SIMPLE, batchKg: 0, nibYieldPct: 0 }, true);
    expect(p.batches).toBe(0);
    expect(p.pieces).toBe(0);
  });

  it('1 粒の重さ 0 なら 0 粒 (Infinity 粒にしない)', () => {
    expect(monthlyProduction({ ...SIMPLE, pieceGrams: 0 }, true).pieces).toBe(0);
  });

  it('売上の合計 = チョコ + 生鮮・副産物', () => {
    const e = monthlyEconomics(SIMPLE, [{ id: 'x', label: 'x', unitsPerMonth: 10, pricePerUnitYen: 500, costPerUnitYen: 100 }], [], true);
    expect(e.revenueYen).toBe(805_000);
  });

  it('費用の名前', () => {
    expect(monthlyEconomics(SIMPLE, [], [], true).costs.map((c) => c.label)).toEqual([
      '包材', '副原料', '買った豆', '販売手数料', '電気代', '水道・肥料・消耗品', '人件費', 'その他の固定費', '生鮮・副産物の原価',
    ]);
  });

  it('回収: 投資 0 以下は 0 か月・NaN と -Infinity は null・ちょうど 120 か月目は届く', () => {
    expect(paybackMonth(0, 0, 0, 0)).toBe(0);
    expect(paybackMonth(-5, 0, 0, 0)).toBe(0);
    expect(paybackMonth(Number.NEGATIVE_INFINITY, 0, 10, 0)).toBeNull();
    expect(paybackMonth(120, 0, 1, 0)).toBe(120);
    expect(paybackMonth(121, 0, 1, 0)).toBeNull();
  });

  it('感度の 4 行の値 (手で計算した営業利益)。収穫前の計画でも、感度は収穫後の 1 か月で出す', () => {
    const want = [
      { key: 'price-20', label: '1 粒の単価が 2 割下がる', operatingProfitYen: 244_000 },
      { key: 'sell-half', label: '売れる割合が半分になる', operatingProfitYen: 28_000 },
      { key: 'electricity+50', label: '電気代が 5 割上がる', operatingProfitYen: 338_000 },
      { key: 'beans-half', label: '自家の豆が半分しか採れない', operatingProfitYen: 88_000 },
    ];
    expect(estimateCraftChocolate(SIMPLE, [], []).sensitivity).toEqual(want);
    expect(estimateCraftChocolate({ ...SIMPLE, monthsToFirstHarvest: 6 }, [], []).sensitivity).toEqual(want);
  });

  it('要る豆と自家の豆がちょうど同じ・利益率ちょうど 50%・収穫前の持ち出しちょうど 0 は、注意を出さない', () => {
    expect(craftChocolateWarnings(SIMPLE, noPayback(estimateCraftChocolate(SIMPLE, [], [])))).toEqual([]);
    const half = { ...SIMPLE, piecePriceYen: 1037.5 };
    const e = estimateCraftChocolate(half, [], []);
    expect(e.steady.operatingMarginPct).toBe(50);
    expect(craftChocolateWarnings(half, noPayback(e))).toEqual([]);
    const pre = { ...e, paybackMonths: null, preHarvest: { ...e.steady, cashYen: 0 } };
    expect(craftChocolateWarnings({ ...half, monthsToFirstHarvest: 3 }, pre)).toEqual([]);
  });

  it('売上 0 (利益率が null) なら利益率の注意は出さない', () => {
    const free = { ...SIMPLE, piecePriceYen: 0 };
    const e = estimateCraftChocolate(free, [], []);
    expect(e.steady.operatingMarginPct).toBeNull();
    expect(craftChocolateWarnings(free, noPayback(e)).some((w) => w.includes('営業利益率'))).toBe(false);
  });

  it('豆の不足の文 (買う場合・買わず木の収量も 0 の場合)', () => {
    const buy = { ...SIMPLE, cacaoTrees: 60, boughtBeanYenPerKg: 3000 };
    expect(craftChocolateWarnings(buy, noPayback(estimateCraftChocolate(buy, [], [])))).toEqual([
      '自家の豆が足りません: 計画の仕込みには乾燥豆が月 10 kg 要りますが、木 60 本から採れるのは月 5 kg です (自家の豆だけで賄うには約 120 本)。不足の 5 kg は買う前提で計算しています。',
    ]);
    const none = { ...SIMPLE, dryBeanKgPerTreeYear: 0 };
    expect(craftChocolateWarnings(none, noPayback(estimateCraftChocolate(none, [], [])))[0]).toBe(
      '自家の豆が足りません: 計画の仕込みには乾燥豆が月 10 kg 要りますが、木 120 本から採れるのは月 0 kg です。豆を買わない設定なので、仕込みを月 0 回に減らして計算しています。',
    );
  });

  it('作業・利益率・回収・持ち出しの文', () => {
    const base = estimateCraftChocolate(SIMPLE, [], []);
    const over = { ...SIMPLE, workDaysPerWeek: 1 };
    expect(craftChocolateWarnings(over, noPayback(estimateCraftChocolate(over, [], [])))).toContain(
      '作業が人の入る時間に収まりません: 月 33 h 要りますが、入るのは月 17.3 h です。稼働日・時間を増やすか、仕込み回数を減らすか、加工の半自動化 (第 3 段階) を前倒しで考えます。',
    );
    const rich = { ...SIMPLE, piecePriceYen: 3000 };
    expect(craftChocolateWarnings(rich, noPayback(estimateCraftChocolate(rich, [], [])))).toContain(
      '営業利益率が 76.2% と、ものづくりの事業としては非常に高い値です。電気代 (熱帯の温度を一年中保つ費用)・人件費・家賃・包材・販売の手間が抜けていないか確かめてください。',
    );
    expect(craftChocolateWarnings(SIMPLE, { ...base, paybackMonths: 12 })).toEqual([
      '初期投資が 12 か月で回収できる計算です。1 年以内の回収は前提がどれか楽観的なことが多いので、下の「悪い側へ動かしたとき」と見比べてください。',
    ]);
    expect(craftChocolateWarnings(SIMPLE, { ...base, paybackMonths: 13 })).toEqual([]);
    const pre = { ...base, paybackMonths: null, preHarvest: { ...base.steady, cashYen: -12_345 } };
    expect(craftChocolateWarnings({ ...SIMPLE, monthsToFirstHarvest: 3 }, pre)).toEqual([
      '収穫が始まるまでの 3 か月は、月 12,345 円の持ち出しです。その間の運転資金を初期投資とは別に用意します。',
    ]);
  });

  it('稼働日の段取りの文 (週 3 日・手入れ週 3 h なら 1 日 1 h)', () => {
    expect(workDayPlan(SIMPLE, monthlyProduction(SIMPLE, true))).toEqual([
      '毎回の初め (1 h 目安): 室温・湿度・養液・水位の記録と警告を見て、収穫・手入れ・受粉 (室内では虫が来ないので、カカオ・バニラは人の手で受粉することが多い) をする。',
      '仕込み: 週 0.9 回ぶん —— 発酵・乾燥の済んだ豆を焙煎・皮むき・磨砕し、テンパリング・成形する (1 回 5 h)。',
      '包装・出荷: 週 230 粒が上限。予約の数だけ包み、残りは試食・破損の分として記録する。',
      '最後に: 次の稼働日までの無人の間に見る値 (温度の上下限・水位) が設定どおりかを確かめ、衛生の記録をつける。',
    ]);
    // 稼働日 0 は 1 日として割る (0 で割らない)
    expect(workDayPlan({ ...SIMPLE, workDaysPerWeek: 0 }, monthlyProduction(SIMPLE, true))[0]).toContain('(3 h 目安)');
  });

  it('段階の目安の文 (作業が収まる / 超えて黒字 / 超えて赤字 / 利益ちょうど 0)', () => {
    const fits = expansionSteps(estimateCraftChocolate(SIMPLE, [], []));
    expect(fits.map((s) => s.title)).toEqual(['小さく始めて実測する', '加工の半自動化 (割果・充填・包装の機械)', '収穫・搬送のロボット化']);
    expect(fits[0]).toMatchObject({
      when: '最初の 3〜6 か月。電気代・1 回の仕込みの時間・売れる割合・実際の単価を記録する。',
      status: '試算の置き値を、実測した数に書き換えていく段階です。',
    });
    expect(fits[1]).toMatchObject({
      when: '作業が人の入る時間を超え、かつ黒字が続いているとき。',
      status: '今の試算では作業 (月 33 h) は人の入る時間 (月 52 h) に収まっています。急いで機械を買う理由はまだありません。',
    });
    expect(fits[2]).toMatchObject({
      when: '拠点を増やし、同じ作業が人の手に余るほど繰り返されるようになってから。1 拠点の小さな規模では元が取れにくい。',
      status: '今の試算の営業利益は月 388,000 円です。ロボットの見積もりを、この利益の何か月分で回収できるかで見ます。',
    });
    const overEst = estimateCraftChocolate({ ...SIMPLE, workDaysPerWeek: 1 }, [], []);
    expect(expansionSteps(overEst)[1]!.status).toBe(
      '今の試算では作業 (月 33 h) が人の入る時間 (月 17.3 h) を超えています。黒字なので、機械の見積もりを取る段階です。',
    );
    const zero = { ...overEst, steady: { ...overEst.steady, operatingProfitYen: 0 } };
    expect(expansionSteps(zero)[1]!.status).toBe(
      '今の試算では作業 (月 33 h) が人の入る時間 (月 17.3 h) を超えています。ただし赤字なので、まず単価と売れる割合を見直します。',
    );
    expect(expansionSteps(zero)[2]!.status).toBe('今の試算は赤字なので、この段階はまだ先です。');
    // 作業がちょうど人の入る時間と同じなら「超えて」いない
    const equal = { ...overEst, labor: { neededHours: 20, availableHours: 20 } };
    expect(expansionSteps(equal)[1]!.status).toContain('に収まっています');
    expect(craftChocolateWarnings(SIMPLE, { ...equal, paybackMonths: null, steady: estimateCraftChocolate(SIMPLE, [], []).steady })).toEqual([]);
  });
});

describe('稼働の最適化 (2026-12-08)', () => {
  const S = DEFAULT_SIDE_PRODUCTS;
  const I = DEFAULT_INVESTMENTS;

  it('探す範囲は週 7 日・1 日 8 時間 (労働基準法32条)', () => {
    expect(MAX_WORK_DAYS_PER_WEEK).toBe(7);
    expect(MAX_HOURS_PER_WORK_DAY).toBe(8);
  });

  it('既定 (週 2 日 × 4 時間) は作業 37 h に足りず、収まる中で最も短いのは週 3 日 × 3 時間 (39 h)', () => {
    const a = adviseSchedule(D, S, I);
    expect(a.neededHours).toBe(37);
    expect(a.current).toEqual({
      days: 2,
      hours: 4,
      availableHours: 34.7,
      laborYen: 55_500,
      paybackMonths: estimateCraftChocolate(D, S, I).paybackMonths,
    });
    expect(a.best).toEqual({
      days: 3,
      hours: 3,
      availableHours: 39,
      laborYen: 58_500,
      paybackMonths: estimateCraftChocolate({ ...D, workDaysPerWeek: 3, hoursPerWorkDay: 3 }, S, I).paybackMonths,
    });
  });

  it('作る量・単価・売れる割合は動かさない (稼働だけを替える)', () => {
    const a = adviseSchedule(D, S, I);
    const viaBest = estimateCraftChocolate({ ...D, workDaysPerWeek: a.best!.days, hoursPerWorkDay: a.best!.hours }, S, I);
    expect(viaBest.steady.revenueYen).toBe(estimateCraftChocolate(D, S, I).steady.revenueYen);
  });

  it('ちょうど収まる組み合わせも収まる側 (要る時間 = 入る時間)・同じ時間なら日数の少ない方', () => {
    // 仕込み 0 回 → 要る時間は栽培の 3 h/週 × 52/12 = 13 h。1 日 × 3 時間 = 13 h (3 日 × 1 時間も 13 h)。
    const a = adviseSchedule({ ...D, batchesPerMonth: 0, workDaysPerWeek: 5, hoursPerWorkDay: 8 }, S, I);
    expect(a.neededHours).toBe(13);
    expect(a.best).toMatchObject({ days: 1, hours: 3, availableHours: 13 });
  });

  it('要る時間は収穫後 (定常) の仕込みで数える (収穫前は豆が無く仕込めないことがある)', () => {
    const a = adviseSchedule(SIMPLE, S, I);
    expect(a.neededHours).toBe(estimateCraftChocolate(SIMPLE, S, I).labor.neededHours);
    expect(a.neededHours).toBeGreaterThan(laborCheck(SIMPLE, monthlyProduction(SIMPLE, false)).neededHours);
  });

  it('週 7 日・1 日 8 時間も探す範囲に入る', () => {
    // 要る 210 h → 週 7 日 × 7 時間 (212.3 h) だけが収まる最短
    expect(adviseSchedule({ ...D, hoursPerBatch: 49.25 }, S, I).best).toMatchObject({ days: 7, hours: 7, availableHours: 212.3 });
    // 要る 230 h → 週 7 日 × 8 時間 (242.7 h) だけが収まる
    expect(adviseSchedule({ ...D, hoursPerBatch: 54.25 }, S, I).best).toMatchObject({ days: 7, hours: 8, availableHours: 242.7 });
  });

  it('週 7 日 × 8 時間でも収まらなければ null', () => {
    expect(adviseSchedule({ ...D, batchesPerMonth: 100, boughtBeanYenPerKg: 4000 }, S, I).best).toBeNull();
  });

  it('時給 0 なら人件費は 0 円 (費用の表の人件費の行から引く)', () => {
    const a = adviseSchedule({ ...D, hourlyWageYen: 0 }, S, I);
    expect(a.current.laborYen).toBe(0);
  });

  describe('文', () => {
    it('収まらない: 減らすか半自動化', () => {
      expect(scheduleAdviceNote(adviseSchedule({ ...D, batchesPerMonth: 100, boughtBeanYenPerKg: 4000 }, S, I))).toBe(
        '作業は月 613 h です。週 7 日 × 8 時間でも収まりません。仕込み回数を減らすか、加工の半自動化 (第 3 段階) を考えます。',
      );
    });

    it('今が最良: そう言う', () => {
      expect(scheduleAdviceNote(adviseSchedule({ ...D, workDaysPerWeek: 3, hoursPerWorkDay: 3 }, S, I))).toBe(
        '作業は月 37 h です。今の稼働 (週 3 日 × 3 時間) が、作業の収まる中でいちばん空き時間の少ない組み合わせです。',
      );
    });

    it('日数だけ同じで時間が違えば最良ではない (時間も見る)', () => {
      expect(scheduleAdviceNote(adviseSchedule({ ...D, workDaysPerWeek: 3, hoursPerWorkDay: 8 }, S, I))).toContain('週 3 日 × 3 時間 (月 39 h)');
    });

    it('時間だけ同じで日数が違えば最良ではない (日数も見る)', () => {
      expect(scheduleAdviceNote(adviseSchedule({ ...D, workDaysPerWeek: 7, hoursPerWorkDay: 3 }, S, I))).toContain('週 3 日 × 3 時間 (月 39 h)');
    });

    it('足りない: 今の稼働では収まらないこと・残業として数えていることを言い、最良と差を出す', () => {
      const a = adviseSchedule(D, S, I);
      const p = (m: number | null) => (m === null ? '10 年で届かない' : `${m} か月`);
      expect(scheduleAdviceNote(a)).toBe(
        '作業は月 37 h です。今の稼働 (週 2 日 × 4 時間 = 月 34.7 h) では収まりません (試算は足りない分を同じ時給の残業として数えています)。' +
          '作業が収まる中でいちばん空き時間の少ない稼働は、週 3 日 × 3 時間 (月 39 h) です。' +
          `人件費は月 55,500 円 → 58,500 円、回収は ${p(a.current.paybackMonths)} → ${p(a.best!.paybackMonths)}。` +
          '上の欄の「人が入る日数」「1 日の作業時間」を変えて保存すると、試算に反映されます。',
      );
    });

    it('空き時間が多い: 残業の断りは出さず、人件費が下がることを言う', () => {
      const t = scheduleAdviceNote(adviseSchedule({ ...D, workDaysPerWeek: 5, hoursPerWorkDay: 8 }, S, I));
      expect(t.startsWith('作業は月 37 h です。作業が収まる中で')).toBe(true);
      expect(t).toContain('人件費は月 259,950 円 → 58,500 円');
    });

    it('ちょうど足りる今の稼働には残業の断りを出さない', () => {
      const t = scheduleAdviceNote(adviseSchedule({ ...D, batchesPerMonth: 0, workDaysPerWeek: 3, hoursPerWorkDay: 1 }, S, I));
      expect(t).not.toContain('収まりません');
    });

    it('回収に届くなら月数で言う', () => {
      const good = { ...D, piecePriceYen: 2000, sellThroughPct: 90 };
      const a = adviseSchedule(good, S, I);
      expect(a.current.paybackMonths).not.toBeNull();
      expect(a.best!.paybackMonths).not.toBeNull();
      expect(scheduleAdviceNote(a)).toContain(`回収は ${a.current.paybackMonths} か月 → ${a.best!.paybackMonths} か月。`);
    });

    it('回収に届かなければ「10 年で届かない」', () => {
      const huge = [{ ...I[0]!, amountYen: 1e12 }];
      const t = scheduleAdviceNote(adviseSchedule(D, S, huge));
      expect(t).toContain('回収は 10 年で届かない → 10 年で届かない。');
    });
  });
});
