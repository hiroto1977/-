/**
 * カカオ・クラフトチョコ —— 週に数日だけ人が入る小さな工房の、月ごとの収支と回収の試算 (2026-12-08)。
 *
 * 利用者の依頼は 3 段階 (① 週 2 日稼働での採算・回収の試算 → ② 自動化のソフト → ③ 無人化の拡張) で、
 * **① が先に確定しないと ② ③ の予算も機器も決まらない**。ここはその ① を持つ。
 *
 * ## 置き値は置き値である
 *
 * {@link CRAFT_CHOCOLATE_PLAN_DEFAULTS} と参考の一覧は**出典のある統計ではない**。入力欄を埋めやすく
 * するための数で、画面がそう述べ、利用者は自分の見積もり・実測に書き換えて使う。
 * 依頼に添えられた試算 (粒 2,000 円・月 1,000 粒完売・電気代月 1〜3 万円・利益率 80%・半年〜1 年で回収)
 * を**既定には写さない** —— それを入れたときに何が成り立たないかを {@link craftChocolateWarnings} が言う。
 *
 * ## 試算の式 (1 か月あたり)
 *
 * - 自家の乾燥豆 (kg/月) = 木の本数 × 1 本あたりの年間の乾燥豆 (kg) ÷ 12 —— 収穫が始まってから
 * - 仕上がり 1 kg に要る乾燥豆 (kg) = 仕上がりに占めるカカオ由来の割合 (%) ÷ 豆からニブへの歩留まり (%)
 * - 計画の豆 (kg/月) = 月の仕込み回数 × 1 回の仕上がり (kg) × 仕上がり 1 kg に要る豆
 * - 豆が足りなければ: 買う単価が在れば不足分を買う / 無ければ仕込み回数を豆の量まで減らす
 * - 粒数 = 仕込み回数 × 1 回の仕上がり (g) ÷ 1 粒の重さ (g) (端数は切り捨て)
 * - 売れる粒数 = 粒数 × 売れる割合 (端数は切り捨て)
 * - 売上 = 売れる粒数 × 1 粒の単価 + 生鮮・副産物の売上
 * - 費用 = 包材 (作った粒数ぶん) + 副原料 + 買った豆 + 販売手数料 + 電気 + 水道・資材 + 人件費 + 固定費 + 生鮮・副産物の原価
 *   (人件費は「人が入る時間」と「作業に要る時間」の多いほう × 時給)
 * - 営業利益 = 売上 − 費用 − 減価償却 (設備ごとに 取得額 ÷ 耐用年数 ÷ 12)
 * - 回収: 初期投資を 0 か月目に払い、月ごとの手元の残り (営業利益 + 減価償却) を足していって
 *   初めて 0 以上になる月。収穫前の月は自家の豆が無い前提で同じ式を回す。10 年で届かなければ null。
 *
 * 簡略: 税・借入の返済・在庫の持ち越し (作った月に売れなかった粒) は入れていない。画面がそう述べる。
 */
import { nonNeg } from './num';
import { NO_EXTRA_FIELDS, type FarmItem, type FarmListSpec } from './farmProductList';

/** 1 年を 12 か月・1 か月を 52 ÷ 12 週として数える。 */
export const WEEKS_PER_MONTH = 52 / 12;

/** 回収を探す長さ (か月)。これを過ぎても届かなければ「10 年で回収できない」と言う。 */
export const PAYBACK_SEARCH_MONTHS = 120;

/** 試算の入力 (欄の鍵と同じ名前)。 */
export interface CraftChocolatePlan {
  /** カカオの木の本数 (本)。 */
  readonly cacaoTrees: number;
  /** 成木 1 本あたりの年間の乾燥豆 (kg)。 */
  readonly dryBeanKgPerTreeYear: number;
  /** 自家の豆の収穫が始まるまで (か月)。もう採れていれば 0。 */
  readonly monthsToFirstHarvest: number;
  /** 足りない豆を買うときの単価 (円/kg)。0 なら買わない (仕込みを豆の量まで減らす)。 */
  readonly boughtBeanYenPerKg: number;
  /**
   * 仕上がり (粒) に占めるカカオ豆由来の割合 (%)。ボンボンはチョコのシェルと中身 (ガナッシュほか) で、
   * チョコが粒の半分ほど・そのチョコのカカオ分が 70% なら約 35%。
   */
  readonly cacaoPct: number;
  /** 豆からニブへの歩留まり (%) —— 焙煎・皮むきで減る分を引いた残り。 */
  readonly nibYieldPct: number;
  /** 1 回の仕込みで仕上がる量 (粒にした重さ · kg)。 */
  readonly batchKg: number;
  /** 1 か月の仕込み回数 (回)。 */
  readonly batchesPerMonth: number;
  /** 1 粒の重さ (g)。 */
  readonly pieceGrams: number;
  /** 1 粒の単価 (円・手取りの前)。 */
  readonly piecePriceYen: number;
  /** 作った粒のうち売れる割合 (%)。 */
  readonly sellThroughPct: number;
  /** 1 粒あたりの包材 (円)。 */
  readonly packagingYenPerPiece: number;
  /** 仕上がり 1 kg あたりの副原料 (砂糖・乳・生クリーム・具材ほか · 円)。 */
  readonly otherIngredientYenPerKg: number;
  /** 決済・通販・委託の手数料 (売上に対する %)。 */
  readonly salesFeePct: number;
  /** 電気代 (円/月) —— 栽培室の温度・湿度・光と加工の機械。 */
  readonly electricityYenPerMonth: number;
  /** 水道・肥料・消耗品 (円/月)。 */
  readonly suppliesYenPerMonth: number;
  /** 人が入る日数 (日/週)。 */
  readonly workDaysPerWeek: number;
  /** 1 日の作業時間 (h)。 */
  readonly hoursPerWorkDay: number;
  /** 時給 (円/h) —— 自分で作業するときも、人を頼んだときの額で入れる。 */
  readonly hourlyWageYen: number;
  /** 1 回の仕込み (焙煎〜成形〜包装) にかかる時間 (h)。 */
  readonly hoursPerBatch: number;
  /** 栽培の手入れ・収穫・出荷にかかる時間 (h/週)。 */
  readonly farmHoursPerWeek: number;
  /** その他の固定費 (円/月) —— 家賃・通信・保険・許可の更新・システムの維持ほか。 */
  readonly fixedYenPerMonth: number;
}

/** 欄の鍵 (画面の関門の表・保存・検査が同じ並びを使う)。 */
export const CRAFT_CHOCOLATE_PLAN_KEYS = [
  'cacaoTrees',
  'dryBeanKgPerTreeYear',
  'monthsToFirstHarvest',
  'boughtBeanYenPerKg',
  'cacaoPct',
  'nibYieldPct',
  'batchKg',
  'batchesPerMonth',
  'pieceGrams',
  'piecePriceYen',
  'sellThroughPct',
  'packagingYenPerPiece',
  'otherIngredientYenPerKg',
  'salesFeePct',
  'electricityYenPerMonth',
  'suppliesYenPerMonth',
  'workDaysPerWeek',
  'hoursPerWorkDay',
  'hourlyWageYen',
  'hoursPerBatch',
  'farmHoursPerWeek',
  'fixedYenPerMonth',
] as const satisfies readonly (keyof CraftChocolatePlan)[];
export type CraftChocolatePlanKey = (typeof CRAFT_CHOCOLATE_PLAN_KEYS)[number];

/**
 * 入力欄の初期値。**置き値であって実績でも推奨でもない** —— 保存するまで試算は出さない。
 * 週 2 日 × 4 時間・月 4 回の仕込みという依頼の稼働の形だけを写し、単価と量は控えめな側に置いた。
 *
 * 目安にした公表値 (2026-12-08 に調べた):
 * - 乾燥豆は管理の良い成木で約 1 kg/本/年 (Fairtrade の収量推計の基準値・1 本あたり約 9 ㎡)。
 *   実際の産地の平均は 0.2〜0.6 kg/本/年 (ICCO)。165 ㎡ に植えられるのは 15〜18 本ほど。
 * - 初収穫まで 3〜4 年 (沖縄・大宜味村の報道)。国内のハウス・屋内での実収量の公的な統計は見つからなかった。
 * - 豆からニブへの歩留まりは約 80% (焙煎 1〜2%・皮むき 17〜25% の損失)。
 * - 熱帯の温度 (25 ℃前後) を通年保つ電気代の公的な試算は見つからなかった —— 断熱・地域・契約で大きく変わる。
 */
export const CRAFT_CHOCOLATE_PLAN_DEFAULTS: CraftChocolatePlan = Object.freeze({
  cacaoTrees: 18,
  dryBeanKgPerTreeYear: 1,
  monthsToFirstHarvest: 36,
  boughtBeanYenPerKg: 4000,
  cacaoPct: 35,
  nibYieldPct: 80,
  batchKg: 4,
  batchesPerMonth: 4,
  pieceGrams: 15,
  piecePriceYen: 600,
  sellThroughPct: 70,
  packagingYenPerPiece: 80,
  otherIngredientYenPerKg: 800,
  salesFeePct: 10,
  electricityYenPerMonth: 120_000,
  suppliesYenPerMonth: 20_000,
  workDaysPerWeek: 2,
  hoursPerWorkDay: 4,
  hourlyWageYen: 1500,
  hoursPerBatch: 6,
  farmHoursPerWeek: 3,
  fixedYenPerMonth: 60_000,
});

/** 生鮮・副産物 (いちご・食べられる花・はちみつ・塩ほか) の数値の欄。 */
export const SIDE_PRODUCT_FIELDS = ['unitsPerMonth', 'pricePerUnitYen', 'costPerUnitYen'] as const;
export type SideProductField = (typeof SIDE_PRODUCT_FIELDS)[number];
export type SideProduct = FarmItem<SideProductField, object>;

/** 参考の生鮮・副産物。**置き値** (上の説明)。 */
export const DEFAULT_SIDE_PRODUCTS: readonly SideProduct[] = Object.freeze([
  { id: 'strawberry', label: 'いちご (1 パック)', unitsPerMonth: 60, pricePerUnitYen: 900, costPerUnitYen: 250 },
  { id: 'edible-flower', label: '食べられる花 (1 パック)', unitsPerMonth: 40, pricePerUnitYen: 600, costPerUnitYen: 150 },
]);

/** 生鮮・副産物の一覧の決まり。範囲は**桁誤りを止める幅**で、適正な値の幅ではない。 */
export const SIDE_PRODUCT_SPEC: FarmListSpec<SideProductField, object> = {
  noun: '生鮮・副産物',
  numericFields: SIDE_PRODUCT_FIELDS,
  labels: {
    unitsPerMonth: '1 か月に売る数',
    pricePerUnitYen: '1 つの単価 (円)',
    costPerUnitYen: '1 つの原価 (円)',
  },
  bounds: {
    unitsPerMonth: { min: 0, max: 100_000, integer: true },
    pricePerUnitYen: { min: 0, max: 10_000_000, integer: false },
    costPerUnitYen: { min: 0, max: 10_000_000, integer: false },
  },
  orders: [],
  extra: NO_EXTRA_FIELDS,
  builtins: DEFAULT_SIDE_PRODUCTS,
};

/** 初期投資の数値の欄。 */
export const INVESTMENT_FIELDS = ['amountYen', 'usefulYears'] as const;
export type InvestmentField = (typeof INVESTMENT_FIELDS)[number];
export type InvestmentItem = FarmItem<InvestmentField, object>;

/**
 * 参考の初期投資。**置き値** —— 見積もりを取って書き換える。耐用年数は減価償却の目安として置いた
 * 数で、税務上の法定耐用年数の判定ではない (税理士に確かめる)。
 */
export const DEFAULT_INVESTMENTS: readonly InvestmentItem[] = Object.freeze([
  { id: 'processing', label: '加工の機械 (焙煎・メランジャー・テンパリング)', amountYen: 2_500_000, usefulYears: 8 },
  { id: 'kitchen', label: '菓子製造の作業場の内装・設備', amountYen: 3_000_000, usefulYears: 10 },
  { id: 'growing-room', label: '栽培室 (温度・湿度・光・灌水)', amountYen: 6_000_000, usefulYears: 10 },
  { id: 'trees', label: 'カカオの苗木・成木', amountYen: 900_000, usefulYears: 15 },
]);

/** 初期投資の一覧の決まり。 */
export const INVESTMENT_SPEC: FarmListSpec<InvestmentField, object> = {
  noun: '設備',
  numericFields: INVESTMENT_FIELDS,
  labels: {
    amountYen: '取得額 (円)',
    usefulYears: '使う年数 (年)',
  },
  bounds: {
    amountYen: { min: 0, max: 10_000_000_000, integer: false },
    usefulYears: { min: 1, max: 50, integer: true },
  },
  orders: [],
  extra: NO_EXTRA_FIELDS,
  builtins: DEFAULT_INVESTMENTS,
};

/** 1 か月の生産と販売。 */
export interface MonthlyProduction {
  /** 自家の乾燥豆 (kg)。収穫前は 0。 */
  readonly ownBeanKg: number;
  /** 計画どおり仕込むのに要る乾燥豆 (kg)。 */
  readonly neededBeanKg: number;
  /** 買う乾燥豆 (kg)。 */
  readonly boughtBeanKg: number;
  /** 実際に仕込める回数 (豆が足りなければ計画より少ない · 小数のこともある)。 */
  readonly batches: number;
  /** 作る粒数。 */
  readonly pieces: number;
  /** 売れる粒数。 */
  readonly piecesSold: number;
}

/** 1 か月の収支。 */
export interface MonthlyEconomics {
  readonly production: MonthlyProduction;
  readonly chocolateRevenueYen: number;
  readonly sideRevenueYen: number;
  readonly revenueYen: number;
  readonly costs: readonly { readonly key: string; readonly label: string; readonly yen: number }[];
  readonly costYen: number;
  readonly depreciationYen: number;
  /** 営業利益 (減価償却を引いた後)。 */
  readonly operatingProfitYen: number;
  /** 営業利益率 (%)。売上が 0 なら null。 */
  readonly operatingMarginPct: number | null;
  /** 手元の残り (営業利益 + 減価償却)。回収の計算に使う。 */
  readonly cashYen: number;
}

/** 作業時間の点検。 */
export interface LaborCheck {
  /** 1 か月に要る時間 (h)。 */
  readonly neededHours: number;
  /** 1 か月に人が入る時間 (h)。 */
  readonly availableHours: number;
}

export interface CraftChocolateEstimate {
  /** 自家の豆が採れる月 (定常)。 */
  readonly steady: MonthlyEconomics;
  /** 収穫前の月 (自家の豆が無い)。収穫が既に始まっていれば null。 */
  readonly preHarvest: MonthlyEconomics | null;
  readonly labor: LaborCheck;
  /** 初期投資の合計 (円)。 */
  readonly investmentYen: number;
  /** 回収に届く月 (0 か月目に投資)。10 年で届かなければ null。 */
  readonly paybackMonths: number | null;
  /** 来月の予約で受けてよい上限 (粒)。売れる割合を掛けない —— 作れる数そのもの。 */
  readonly reservableNextMonth: number;
  /** 感度: 前提を 1 つずつ悪い側へ動かしたときの定常の営業利益 (円/月)。 */
  readonly sensitivity: readonly { readonly key: string; readonly label: string; readonly operatingProfitYen: number }[];
}

/** 仕上がり 1 kg に要る乾燥豆 (kg)。歩留まりが 0 なら Infinity (豆が足りない側へ倒れる)。 */
export function beanKgPerChocolateKg(plan: Pick<CraftChocolatePlan, 'cacaoPct' | 'nibYieldPct'>): number {
  const yieldRatio = nonNeg(plan.nibYieldPct) / 100;
  return yieldRatio === 0 ? Infinity : nonNeg(plan.cacaoPct) / 100 / yieldRatio;
}

/** 1 か月の生産。`ownBeansAvailable` が偽なら自家の豆は 0 (収穫前)。 */
export function monthlyProduction(plan: CraftChocolatePlan, ownBeansAvailable: boolean): MonthlyProduction {
  const ownBeanKg = ownBeansAvailable ? (nonNeg(plan.cacaoTrees) * nonNeg(plan.dryBeanKgPerTreeYear)) / 12 : 0;
  const perKg = beanKgPerChocolateKg(plan);
  const batchKg = nonNeg(plan.batchKg);
  const planned = nonNeg(plan.batchesPerMonth);
  const perBatchBeans = batchKg * perKg;
  const neededBeanKg = planned * perBatchBeans;
  const buys = nonNeg(plan.boughtBeanYenPerKg) > 0;
  let batches: number;
  let boughtBeanKg = 0;
  // Stryker disable next-line EqualityOperator: ちょうど等しいとき下の 2 つの枝も同じ答え (買う量 0・仕込み = 計画) を返すので、`<` は等価。
  if (neededBeanKg <= ownBeanKg) {
    batches = planned;
  } else if (buys && Number.isFinite(neededBeanKg)) {
    batches = planned;
    boughtBeanKg = neededBeanKg - ownBeanKg;
  } else {
    // ここへ来るのは要る豆が自家の豆より多いときだけなので、1 回あたりの豆は 0 ではない。
    // 歩留まり 0 (Infinity) は自家の豆 ÷ Infinity = 0 回、仕上がり 0 × Infinity (NaN) は比較が偽で 0 回。
    // Stryker disable next-line EqualityOperator: 1 回あたりの豆が 0 ならこの枝に来ない (要る豆 0 は上の枝) ので、`>= 0` は等価。
    batches = perBatchBeans > 0 ? Math.min(planned, ownBeanKg / perBatchBeans) : 0;
  }
  const grams = nonNeg(plan.pieceGrams);
  const pieces = grams > 0 ? Math.floor((batches * batchKg * 1000) / grams) : 0;
  const piecesSold = Math.floor((pieces * Math.min(100, nonNeg(plan.sellThroughPct))) / 100);
  return {
    ownBeanKg: round1(ownBeanKg),
    neededBeanKg: Number.isFinite(neededBeanKg) ? round1(neededBeanKg) : neededBeanKg,
    boughtBeanKg: round1(boughtBeanKg),
    batches: Math.round(batches * 100) / 100,
    pieces,
    piecesSold,
  };
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** 1 か月の減価償却 (円)。 */
export function monthlyDepreciation(investments: readonly InvestmentItem[]): number {
  return Math.round(
    investments.reduce((sum, i) => sum + nonNeg(i.amountYen) / Math.max(1, nonNeg(i.usefulYears)) / 12, 0),
  );
}

/** 1 か月の収支。 */
export function monthlyEconomics(
  plan: CraftChocolatePlan,
  sides: readonly SideProduct[],
  investments: readonly InvestmentItem[],
  ownBeansAvailable: boolean,
): MonthlyEconomics {
  const production = monthlyProduction(plan, ownBeansAvailable);
  const chocolateRevenueYen = Math.round(production.piecesSold * nonNeg(plan.piecePriceYen));
  const sideRevenueYen = Math.round(sides.reduce((s, p) => s + nonNeg(p.unitsPerMonth) * nonNeg(p.pricePerUnitYen), 0));
  const revenueYen = chocolateRevenueYen + sideRevenueYen;
  const chocolateKg = production.batches * nonNeg(plan.batchKg);
  // 人件費は「人が入る時間」と「作業に要る時間」の多いほう —— 作業が収まらなければ、その分は残業か人を頼む。
  const labor = laborCheck(plan, production);
  const laborHours = Math.max(labor.neededHours, labor.availableHours);
  const costs = [
    { key: 'packaging', label: '包材', yen: production.pieces * nonNeg(plan.packagingYenPerPiece) },
    { key: 'ingredients', label: '副原料', yen: chocolateKg * nonNeg(plan.otherIngredientYenPerKg) },
    { key: 'beans', label: '買った豆', yen: production.boughtBeanKg * nonNeg(plan.boughtBeanYenPerKg) },
    { key: 'fees', label: '販売手数料', yen: (revenueYen * nonNeg(plan.salesFeePct)) / 100 },
    { key: 'electricity', label: '電気代', yen: nonNeg(plan.electricityYenPerMonth) },
    { key: 'supplies', label: '水道・肥料・消耗品', yen: nonNeg(plan.suppliesYenPerMonth) },
    { key: 'labor', label: '人件費', yen: laborHours * nonNeg(plan.hourlyWageYen) },
    { key: 'fixed', label: 'その他の固定費', yen: nonNeg(plan.fixedYenPerMonth) },
    {
      key: 'side-cost',
      label: '生鮮・副産物の原価',
      yen: sides.reduce((s, p) => s + nonNeg(p.unitsPerMonth) * nonNeg(p.costPerUnitYen), 0),
    },
  ].map((c) => ({ ...c, yen: Math.round(c.yen) }));
  const costYen = costs.reduce((s, c) => s + c.yen, 0);
  const depreciationYen = monthlyDepreciation(investments);
  const operatingProfitYen = revenueYen - costYen - depreciationYen;
  return {
    production,
    chocolateRevenueYen,
    sideRevenueYen,
    revenueYen,
    costs,
    costYen,
    depreciationYen,
    operatingProfitYen,
    operatingMarginPct: revenueYen > 0 ? Math.round((operatingProfitYen / revenueYen) * 1000) / 10 : null,
    cashYen: operatingProfitYen + depreciationYen,
  };
}

/** 作業時間の点検。 */
export function laborCheck(plan: CraftChocolatePlan, production: MonthlyProduction): LaborCheck {
  return {
    neededHours: round1(production.batches * nonNeg(plan.hoursPerBatch) + nonNeg(plan.farmHoursPerWeek) * WEEKS_PER_MONTH),
    availableHours: round1(nonNeg(plan.workDaysPerWeek) * nonNeg(plan.hoursPerWorkDay) * WEEKS_PER_MONTH),
  };
}

/**
 * 回収に届く月。0 か月目に投資を払い、1 か月目から手元の残りを足す。収穫前の月は `pre` を使う。
 * 届かなければ null。投資が 0 なら 0。
 */
export function paybackMonth(investmentYen: number, pre: number, steady: number, monthsToFirstHarvest: number): number | null {
  // 投資が 0 以下なら 0 か月。読めない投資額 (NaN / -Infinity) は「すぐ回収」とは言わず null へ倒す
  // (+Infinity は下のループで届かず null になる)。
  if (!(investmentYen > 0)) return Number.isFinite(investmentYen) ? 0 : null;
  let cumulative = -investmentYen;
  const harvestFrom = Math.floor(nonNeg(monthsToFirstHarvest)) + 1;
  for (let m = 1; m <= PAYBACK_SEARCH_MONTHS; m += 1) {
    cumulative += m < harvestFrom ? pre : steady;
    if (cumulative >= 0) return m;
  }
  return null;
}

/** 前提を 1 つずつ悪い側へ動かす (感度の表)。 */
const SENSITIVITY_CASES: readonly { readonly key: string; readonly label: string; readonly apply: (p: CraftChocolatePlan) => CraftChocolatePlan }[] = [
  { key: 'price-20', label: '1 粒の単価が 2 割下がる', apply: (p) => ({ ...p, piecePriceYen: p.piecePriceYen * 0.8 }) },
  { key: 'sell-half', label: '売れる割合が半分になる', apply: (p) => ({ ...p, sellThroughPct: p.sellThroughPct / 2 }) },
  {
    key: 'electricity+50',
    label: '電気代が 5 割上がる',
    apply: (p) => ({ ...p, electricityYenPerMonth: p.electricityYenPerMonth * 1.5 }),
  },
  { key: 'beans-half', label: '自家の豆が半分しか採れない', apply: (p) => ({ ...p, dryBeanKgPerTreeYear: p.dryBeanKgPerTreeYear / 2 }) },
];

/** 試算の全部。 */
export function estimateCraftChocolate(
  plan: CraftChocolatePlan,
  sides: readonly SideProduct[],
  investments: readonly InvestmentItem[],
): CraftChocolateEstimate {
  const steady = monthlyEconomics(plan, sides, investments, true);
  const harvestPending = nonNeg(plan.monthsToFirstHarvest) > 0;
  const preHarvest = harvestPending ? monthlyEconomics(plan, sides, investments, false) : null;
  const investmentYen = Math.round(investments.reduce((s, i) => s + nonNeg(i.amountYen), 0));
  const nextMonth = preHarvest ?? steady;
  return {
    steady,
    preHarvest,
    labor: laborCheck(plan, steady.production),
    investmentYen,
    paybackMonths: paybackMonth(investmentYen, (preHarvest ?? steady).cashYen, steady.cashYen, plan.monthsToFirstHarvest),
    reservableNextMonth: nextMonth.production.pieces,
    sensitivity: SENSITIVITY_CASES.map((c) => ({
      key: c.key,
      label: c.label,
      operatingProfitYen: monthlyEconomics(c.apply(plan), sides, investments, true).operatingProfitYen,
    })),
  };
}

/** 稼働の組み合わせを探す範囲: 1 日の作業時間の上限 (労働基準法32条の 1 日 8 時間)。 */
export const MAX_HOURS_PER_WORK_DAY = 8;
/** 稼働の組み合わせを探す範囲: 週の稼働日の上限。 */
export const MAX_WORK_DAYS_PER_WEEK = 7;

/** 稼働 (週の日数 × 1 日の時間) 1 つの結果。 */
export interface ScheduleOption {
  readonly days: number;
  readonly hours: number;
  /** 1 か月に人が入る時間 (h)。 */
  readonly availableHours: number;
  /** 定常の人件費 (円/月)。 */
  readonly laborYen: number;
  readonly paybackMonths: number | null;
}

/** 稼働の見直し。 */
export interface ScheduleAdvice {
  /** 1 か月に要る作業時間 (h) —— 稼働の組み合わせに依らない。 */
  readonly neededHours: number;
  readonly current: ScheduleOption;
  /** 作業が収まる中で、人が入る時間がいちばん短い組み合わせ。週 7 日 × 8 時間でも収まらなければ null。 */
  readonly best: ScheduleOption | null;
}

function scheduleOption(
  plan: CraftChocolatePlan,
  sides: readonly SideProduct[],
  investments: readonly InvestmentItem[],
): ScheduleOption {
  const est = estimateCraftChocolate(plan, sides, investments);
  return {
    days: plan.workDaysPerWeek,
    hours: plan.hoursPerWorkDay,
    availableHours: est.labor.availableHours,
    // 費用の表は人件費の行を必ず 1 つ持つ (`monthlyEconomics`)。
    laborYen: est.steady.costs.filter((c) => c.key === 'labor').reduce((sum, c) => sum + c.yen, 0),
    paybackMonths: est.paybackMonths,
  };
}

/**
 * 稼働の最適化 —— 作業 (仕込み + 栽培の手入れ) が収まる中で、人が入る時間がいちばん短い
 * 「週の日数 × 1 日の時間」を探す (日数 1〜7・時間 1〜8 の整数を総当たり。同じ時間なら日数の少ない方)。
 * 人件費は「人が入る時間」と「要る時間」の多いほうで数えるので、収まる範囲で空き時間が短いほど安い。
 * **作る量・単価・売れる割合は動かさない** —— 売れる見込みは記録が無いと分からないので、
 * 増産を勧める側には倒さない。
 */
export function adviseSchedule(
  plan: CraftChocolatePlan,
  sides: readonly SideProduct[],
  investments: readonly InvestmentItem[],
): ScheduleAdvice {
  const current = scheduleOption(plan, sides, investments);
  const neededHours = laborCheck(plan, monthlyProduction(plan, true)).neededHours;
  let best: { days: number; hours: number; available: number } | null = null;
  for (let days = 1; days <= MAX_WORK_DAYS_PER_WEEK; days += 1) {
    for (let hours = 1; hours <= MAX_HOURS_PER_WORK_DAY; hours += 1) {
      const available = round1(days * hours * WEEKS_PER_MONTH);
      if (available >= neededHours && (best === null || available < best.available)) best = { days, hours, available };
    }
  }
  return {
    neededHours,
    current,
    best: best === null ? null : scheduleOption({ ...plan, workDaysPerWeek: best.days, hoursPerWorkDay: best.hours }, sides, investments),
  };
}

/** 回収の月を文にする (届かなければその旨)。 */
function paybackText(m: number | null): string {
  return m === null ? '10 年で届かない' : `${m} か月`;
}

/** 稼働の見直しを利用者向けの文で。 */
export function scheduleAdviceNote(a: ScheduleAdvice): string {
  const need = `作業は月 ${a.neededHours} h です。`;
  if (a.best === null) {
    return `${need}週 ${MAX_WORK_DAYS_PER_WEEK} 日 × ${MAX_HOURS_PER_WORK_DAY} 時間でも収まりません。仕込み回数を減らすか、加工の半自動化 (第 3 段階) を考えます。`;
  }
  const b = a.best;
  const c = a.current;
  const shortage = a.neededHours > c.availableHours
    ? `今の稼働 (週 ${c.days} 日 × ${c.hours} 時間 = 月 ${c.availableHours} h) では収まりません (試算は足りない分を同じ時給の残業として数えています)。`
    : '';
  if (b.days === c.days && b.hours === c.hours) {
    return `${need}今の稼働 (週 ${c.days} 日 × ${c.hours} 時間) が、作業の収まる中でいちばん空き時間の少ない組み合わせです。`;
  }
  return (
    `${need}${shortage}作業が収まる中でいちばん空き時間の少ない稼働は、週 ${b.days} 日 × ${b.hours} 時間 (月 ${b.availableHours} h) です。` +
    `人件費は月 ${c.laborYen.toLocaleString('ja-JP')} 円 → ${b.laborYen.toLocaleString('ja-JP')} 円、回収は ${paybackText(c.paybackMonths)} → ${paybackText(b.paybackMonths)}。` +
    '上の欄の「人が入る日数」「1 日の作業時間」を変えて保存すると、試算に反映されます。'
  );
}

/**
 * 前提の点検。**試算の数字が成り立たない理由**を利用者向けの文で返す (無ければ空)。
 * 判定は計算の結果と入力の食い違いだけで、相場の正しさは見ない (相場は画面の断りが述べる)。
 */
export function craftChocolateWarnings(plan: CraftChocolatePlan, est: CraftChocolateEstimate): string[] {
  const out: string[] = [];
  const s = est.steady;
  if (s.production.neededBeanKg > s.production.ownBeanKg) {
    const perTreeMonth = (nonNeg(plan.dryBeanKgPerTreeYear) / 12);
    const treesNeeded = perTreeMonth > 0 && Number.isFinite(s.production.neededBeanKg)
      ? Math.ceil(s.production.neededBeanKg / perTreeMonth)
      : null;
    out.push(
      `自家の豆が足りません: 計画の仕込みには乾燥豆が月 ${s.production.neededBeanKg} kg 要りますが、` +
        `木 ${plan.cacaoTrees} 本から採れるのは月 ${s.production.ownBeanKg} kg です` +
        (treesNeeded !== null ? ` (自家の豆だけで賄うには約 ${treesNeeded} 本)。` : '。') +
        (nonNeg(plan.boughtBeanYenPerKg) > 0
          ? `不足の ${s.production.boughtBeanKg} kg は買う前提で計算しています。`
          : `豆を買わない設定なので、仕込みを月 ${s.production.batches} 回に減らして計算しています。`),
    );
  }
  if (est.labor.neededHours > est.labor.availableHours) {
    out.push(
      `作業が人の入る時間に収まりません: 月 ${est.labor.neededHours} h 要りますが、入るのは月 ${est.labor.availableHours} h です。` +
        '稼働日・時間を増やすか、仕込み回数を減らすか、加工の半自動化 (第 3 段階) を前倒しで考えます。',
    );
  }
  // 売上 0 (率が null) は高いとも低いとも言わない —— NaN との比較は偽。
  if ((s.operatingMarginPct ?? Number.NaN) > 50) {
    out.push(
      `営業利益率が ${s.operatingMarginPct}% と、ものづくりの事業としては非常に高い値です。` +
        '電気代 (熱帯の温度を一年中保つ費用)・人件費・家賃・包材・販売の手間が抜けていないか確かめてください。',
    );
  }
  if (est.paybackMonths !== null && est.paybackMonths <= 12) {
    out.push(
      `初期投資が ${est.paybackMonths} か月で回収できる計算です。1 年以内の回収は前提がどれか楽観的なことが多いので、` +
        '下の「悪い側へ動かしたとき」と見比べてください。',
    );
  }
  if (nonNeg(plan.sellThroughPct) >= 100) {
    out.push('作った粒が全部売れる前提です。予約制でも売れ残り・試食・破損は出るので、100% 未満で見ておくのが安全です。');
  }
  if (est.preHarvest !== null && est.preHarvest.cashYen < 0) {
    out.push(
      `収穫が始まるまでの ${plan.monthsToFirstHarvest} か月は、月 ${Math.abs(est.preHarvest.cashYen).toLocaleString('ja-JP')} 円の持ち出しです。` +
        'その間の運転資金を初期投資とは別に用意します。',
    );
  }
  return out;
}

/**
 * 週の稼働日の段取り (第 2 段階のうち、アプリでできる部分)。人が入る日に何をするかを、試算の数から組む。
 * 機械の自動制御はしない —— 段取りの表を出すだけ。
 */
export function workDayPlan(plan: CraftChocolatePlan, production: MonthlyProduction): string[] {
  const days = Math.max(1, Math.floor(nonNeg(plan.workDaysPerWeek)));
  const batchesPerWeek = Math.round((production.batches / WEEKS_PER_MONTH) * 10) / 10;
  const piecesPerWeek = Math.floor(production.pieces / WEEKS_PER_MONTH);
  const farmPerDay = Math.round((nonNeg(plan.farmHoursPerWeek) / days) * 10) / 10;
  const lines = [
    `毎回の初め (${farmPerDay} h 目安): 室温・湿度・養液・水位の記録と警告を見て、収穫・手入れ・受粉 (室内では虫が来ないので、カカオ・バニラは人の手で受粉することが多い) をする。`,
    `仕込み: 週 ${batchesPerWeek} 回ぶん —— 発酵・乾燥の済んだ豆を焙煎・皮むき・磨砕し、テンパリング・成形する (1 回 ${nonNeg(plan.hoursPerBatch)} h)。`,
    `包装・出荷: 週 ${piecesPerWeek} 粒が上限。予約の数だけ包み、残りは試食・破損の分として記録する。`,
    '最後に: 次の稼働日までの無人の間に見る値 (温度の上下限・水位) が設定どおりかを確かめ、衛生の記録をつける。',
  ];
  return lines;
}

/**
 * 始める前に窓口で確かめること。**アプリは許可・届出の要否を判定しない** —— どこで確かめるかを述べるだけ
 * (養蜂の `BEEKEEPING_NOTICE` と同じ立場)。
 * 2026-12-08 に公表資料で確かめた範囲で書き、確かめられなかった物は「確かめられていない」と書く。
 */
export const CRAFT_CHOCOLATE_PERMITS: readonly { readonly key: string; readonly what: string; readonly where: string }[] =
  Object.freeze([
    {
      key: 'confectionery',
      what: 'チョコを作って売る: 菓子製造業の営業許可 (作業場が施設基準を満たすこと) と、HACCP の考え方を取り入れた衛生管理の記録。売る物には食品表示法の表示 (名称・原材料・アレルゲン・内容量・期限・保存方法・製造者ほか)。',
      where: '作業場を管轄する保健所 (工事の前に図面を持って相談する)',
    },
    {
      key: 'salt',
      what: '海水から作った塩を売る: 塩事業法により、塩の製造には財務 (支) 局への登録が要ります (特殊な製法・用途の塩だけを作る場合は届出)。量で手続きが分かれるかは確かめられていません。',
      where: '管轄の財務 (支) 局',
    },
    {
      key: 'honey',
      what: 'はちみつ: 採るだけなら営業許可の対象外ですが、瓶詰め・小分けして売るときの扱いは地域で確かめます。蜜蜂を飼うときは養蜂振興法の飼育届 (毎年 1 月末まで)。',
      where: '保健所 (売り方) と都道府県の畜産の窓口 (飼育届)',
    },
    {
      key: 'stingless-bee',
      what: 'ハリナシバチ (日本にいない熱帯の蜂): 養蜂振興法・家畜伝染病予防法 (輸入の検疫)・外来生物法での扱いは確かめられていません。入手・飼育の前に必ず確かめます。',
      where: '動物検疫所・都道府県の畜産の窓口・環境省 (地方環境事務所)',
    },
    {
      key: 'edible-flower',
      what: '食べられる花: 食品として売るので、使った農薬が食品の残留農薬基準 (ポジティブリスト) に合うこと。観賞用の苗や農薬をそのまま使わない。',
      where: '保健所・都道府県の農業の窓口',
    },
    {
      key: 'facility',
      what: '設備: 制御盤・電源の工事は電気工事士の仕事です。海水の取水・排水 (濃い塩水の捨て方) と浄化槽・下水への排水の決まりは自治体で確かめます。アプリはこれらの基準を緩める前提で計算しません。',
      where: '施工業者・自治体 (下水道・環境の担当)',
    },
  ]);

/** 第 3 段階 (無人化へ近づける) に進む目安。試算の数から、今どこに居るかを言う。 */
export interface ExpansionStep {
  readonly key: string;
  readonly title: string;
  readonly when: string;
  readonly status: string;
}

/**
 * 段階の目安。**判断はしない** —— 次の投資に進む前に、どの数が揃っていればよいかを並べる。
 * 実際の販売の実績は記録が要るので、試算から言えること (作業時間・利益) だけで状態を書く。
 */
export function expansionSteps(est: CraftChocolateEstimate): ExpansionStep[] {
  const over = est.labor.neededHours > est.labor.availableHours;
  const profit = est.steady.operatingProfitYen;
  return [
    {
      key: 'measure',
      title: '小さく始めて実測する',
      when: '最初の 3〜6 か月。電気代・1 回の仕込みの時間・売れる割合・実際の単価を記録する。',
      status: '試算の置き値を、実測した数に書き換えていく段階です。',
    },
    {
      key: 'semi-auto',
      title: '加工の半自動化 (割果・充填・包装の機械)',
      when: '作業が人の入る時間を超え、かつ黒字が続いているとき。',
      status: over
        ? `今の試算では作業 (月 ${est.labor.neededHours} h) が人の入る時間 (月 ${est.labor.availableHours} h) を超えています。` +
          (profit > 0 ? '黒字なので、機械の見積もりを取る段階です。' : 'ただし赤字なので、まず単価と売れる割合を見直します。')
        : `今の試算では作業 (月 ${est.labor.neededHours} h) は人の入る時間 (月 ${est.labor.availableHours} h) に収まっています。急いで機械を買う理由はまだありません。`,
    },
    {
      key: 'robot',
      title: '収穫・搬送のロボット化',
      when: '拠点を増やし、同じ作業が人の手に余るほど繰り返されるようになってから。1 拠点の小さな規模では元が取れにくい。',
      status: profit > 0
        ? `今の試算の営業利益は月 ${profit.toLocaleString('ja-JP')} 円です。ロボットの見積もりを、この利益の何か月分で回収できるかで見ます。`
        : '今の試算は赤字なので、この段階はまだ先です。',
    },
  ];
}
