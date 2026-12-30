/**
 * 3 年の資金計画の画面の土台 (2026-12-30)。主プロセスの fetcher と画面の両方が読むので shared に置く。
 *
 * ここに在るのは「もし、こうなったら」の並びと、計算の前提の文だけ。利用者の計画は renderer の record store に在り、
 * ここには持たない。計算は `renderer/data/fundPlan.ts`。
 */

/** 計画とのずれ (どれも 0 / 100% なら計画どおり)。 */
export interface FundPlanScenario {
  /** 売上が計画の何 % か。 */
  readonly salesPct: number;
  /** 売上の代金が何か月後に入るか。 */
  readonly lagMonths: number;
  /** 開業が何か月遅れるか (人件費と経費は 1 か月目から出る)。 */
  readonly delayMonths: number;
}

export interface NamedFundPlanScenario extends FundPlanScenario {
  readonly key: string;
  readonly label: string;
}

/** 計画どおり。 */
export const AS_PLANNED: FundPlanScenario = Object.freeze({ salesPct: 100, lagMonths: 0, delayMonths: 0 });

/** 並べて比べる「もし」。1 つ目は計画どおり。 */
export const FUND_PLAN_SCENARIOS: readonly NamedFundPlanScenario[] = Object.freeze([
  { key: 'plan', label: '計画どおり', ...AS_PLANNED },
  { key: 'sales90', label: '売上が計画の 90%', ...AS_PLANNED, salesPct: 90 },
  { key: 'sales80', label: '売上が計画の 80%', ...AS_PLANNED, salesPct: 80 },
  { key: 'sales70', label: '売上が計画の 70%', ...AS_PLANNED, salesPct: 70 },
  { key: 'lag1', label: '入金が 1 か月遅れる', ...AS_PLANNED, lagMonths: 1 },
  { key: 'delay3', label: '開業が 3 か月遅れる', ...AS_PLANNED, delayMonths: 3 },
  { key: 'delay6', label: '開業が 6 か月遅れる', ...AS_PLANNED, delayMonths: 6 },
  { key: 'mixed', label: '売上 80%・開業 3 か月遅れ・入金 1 か月遅れ', salesPct: 80, lagMonths: 1, delayMonths: 3 },
]);

/**
 * 中間申告が要らない法人税の年額の上限 (円)。前の事業年度の税額の 6 か月分が 10 万円以下なら要らない
 * (法人税法 71 条) —— 年額では 20 万円以下。
 */
export const CORPORATE_INTERIM_LINE = 200_000;

/** 計算の前提 (画面と紙の両方に出す)。 */
export const FUND_PLAN_NOTES: readonly string[] = Object.freeze([
  '1 か月目は、開業した月です。決算は 12 か月ごとと見ています。',
  '売上は、年の合計が入れた額と同じになるように月へ分けています。仕入れは、売れた月に払うと見ています。',
  '人件費・経費・利息・返済は、年の額を 12 で割って毎月払うと見ています。人件費には、会社が払う社会保険料も入れてください。',
  '消費税と法人の税金は、決算の 2 か月後に納め、戻る分は 3 か月後に入ると見ています。前の年の税額が大きいときは、途中の納付も入れています。',
  '赤字は次の年から引いています (青色申告が前提)。赤字でもかかる住民税の均等割は入れていないので、その他の経費に足してください。',
  '個人事業の所得税・住民税・国民健康保険料は、この計算では出ません (法人の税金の割合で置きかえた目安になります)。',
  '数字は目安で、融資や税額を保証する物ではありません。金融機関へ出す前に、税理士などに確かめてください。',
]);

export interface FundPlanSnapshot {
  readonly scenarios: readonly NamedFundPlanScenario[];
  readonly notes: readonly string[];
}

export function buildFundPlanSnapshot(): FundPlanSnapshot {
  return { scenarios: FUND_PLAN_SCENARIOS, notes: FUND_PLAN_NOTES };
}
