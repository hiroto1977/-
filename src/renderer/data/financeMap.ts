/**
 * **決算書・税金・社会保険料と財務指標のつながり** (2026-12-17)。
 *
 * 財務分析の画面は、指標 (レーダーの 15 軸と投下資本利益率) を点数で並べる。だが「この指標は決算書のどの項目から
 * 出来ていて、税金と社会保険料はどこに入るのか」を 1 枚で見る面が無かった。ここはその**つながりの台帳**である:
 *
 * - 枝 ({@link FINANCE_MAP}) … 損益計算書・貸借対照表・お金の出入りの項目を、決算書の並びのまま木にしたもの。
 *   税金と社会保険料の項目には印 (`mark`) を付ける。
 * - 流れ ({@link flowsOf}) … 「a が動くと b が動く」。木の子 → 親と、損益計算書の上から下・決算書をまたぐ道。
 * - 指標 ({@link FINANCE_MAP_INDICATORS}) … 指標ごとの式と、計算に入る入力。
 *
 * **式を 2 か所に持たないための留め方**: 指標の計算そのものは `financialRatios.ts` の `computeFinancialRatios` が
 * 持つ。ここの `uses` は「その計算に入る入力の一覧」で、検査が実物の計算へ入力を 1 つずつ動かして当て、
 * **動く入力の集合と一致する**ことを両方向で見る (式を書き換えたのに図が古いままなら落ちる)。
 *
 * 税金・社会保険料の項目の説明は、決算書の一般的な並びだけを述べる。率・期限・負担の割合は書かない
 * (それは税と社会保険の画面が、出典つきの値で持つ)。科目の分け方を決めるのは利用者の会計処理である。
 */
import { RADAR_AXIS_KEYS, type RadarAxisKey } from '../../shared/financialHealthBands';
import type { FinancialInputs, FinancialRatios } from './financialRatios';
import { buildBalanceSheet, buildIncomeStatement } from './financialStatements';
import { lookup } from '../../shared/lookup';
import { isFiniteNumber } from '../../shared/num';

/** 項目の印 —— 税金か、社会保険料か。 */
export type FinanceMapMark = 'tax' | 'social';

export const FINANCE_MAP_MARK_LABEL: Readonly<Record<FinanceMapMark, { readonly short: string; readonly long: string }>> = {
  tax: { short: '税', long: '税金' },
  social: { short: '保', long: '社会保険料' },
};

export interface FinanceMapNode {
  readonly id: string;
  readonly label: string;
  /** 流れの記号。前の行から引く (−)・答え (=)。 */
  readonly op?: '−' | '=';
  readonly mark?: FinanceMapMark;
  /** この項目の金額が、指標の計算にそのまま入る入力。 */
  readonly input?: keyof FinancialInputs;
  /** 1〜2 文の説明 (押したときに出す)。 */
  readonly note?: string;
  readonly children?: readonly FinanceMapNode[];
}

export interface FinanceMapBranch {
  readonly id: string;
  readonly title: string;
  readonly nodes: readonly FinanceMapNode[];
}

export const FINANCE_MAP: readonly FinanceMapBranch[] = [
  {
    id: 'pl',
    title: '損益計算書 (1 年間のもうけ)',
    nodes: [
      { id: 'revenue', label: '売上高', input: 'revenue' },
      { id: 'cogs', label: '売上原価', op: '−', input: 'cogs' },
      { id: 'grossProfit', label: '売上総利益', op: '=' },
      {
        id: 'sga',
        label: '販売費及び一般管理費',
        op: '−',
        children: [
          {
            id: 'laborCost',
            label: '人件費',
            input: 'laborCost',
            children: [
              { id: 'wages', label: '給与・賞与' },
              {
                id: 'socialEmployer',
                label: '社会保険料の会社負担分',
                mark: 'social',
                note: '会社が負担する社会保険料です (健康保険・介護保険・厚生年金・雇用保険・労災保険・子ども・子育て拠出金・子ども・子育て支援金・石綿の一般拠出金)。経費 (法定福利費) として、人件費に入れるのが一般的です。',
              },
            ],
          },
          { id: 'depreciation', label: '減価償却費', input: 'depreciation' },
          { id: 'taxesAndDues', label: '租税公課', mark: 'tax', note: '固定資産税・都市計画税・自動車税・事業所税・印紙税・登録免許税など、経費になる税金です。' },
          { id: 'otherSga', label: 'そのほかの経費' },
        ],
      },
      { id: 'operatingProfit', label: '営業利益', op: '=', input: 'operatingProfit' },
      { id: 'interestExpense', label: '営業外費用 (支払利息)', op: '−', input: 'interestExpense' },
      { id: 'ordinaryProfit', label: '経常利益', op: '=', input: 'ordinaryProfit' },
      {
        id: 'incomeTaxes',
        label: '法人税等',
        op: '−',
        mark: 'tax',
        note: '法人税・地方法人税・法人住民税・法人事業税・特別法人事業税です。この画面では「経常利益 × 実効税率」で概算しています。',
      },
      { id: 'netProfit', label: '当期純利益', op: '=', input: 'netProfit', note: '残った利益は、貸借対照表の純資産 (利益剰余金) に積み上がります。' },
    ],
  },
  {
    id: 'assets',
    title: '貸借対照表・資産 (持っているもの)',
    nodes: [
      {
        id: 'currentAssets',
        label: '流動資産',
        input: 'currentAssets',
        children: [
          { id: 'cash', label: '現預金' },
          { id: 'accountsReceivable', label: '売上債権', input: 'accountsReceivable' },
          { id: 'inventory', label: '棚卸資産', input: 'inventory' },
        ],
      },
      { id: 'fixedAssets', label: '固定資産', input: 'fixedAssets' },
      { id: 'totalAssets', label: '総資産', op: '=', input: 'totalAssets' },
    ],
  },
  {
    id: 'liabilities',
    title: '貸借対照表・負債と純資産 (お金の出どころ)',
    nodes: [
      {
        id: 'currentLiabilities',
        label: '流動負債',
        input: 'currentLiabilities',
        children: [
          { id: 'accountsPayable', label: '仕入債務', input: 'accountsPayable' },
          { id: 'shortTermDebt', label: '短期の借入金' },
          { id: 'accruedIncomeTaxes', label: '未払法人税等', mark: 'tax', note: '決算で計算した法人税等のうち、まだ納めていない分です。納めるまで負債に残ります。' },
          {
            id: 'accruedConsumptionTax',
            label: '未払消費税等',
            mark: 'tax',
            note: '預かった消費税から支払った消費税を引いた、これから納める分です。税抜経理では、損益には入りません。',
          },
          { id: 'withheldTaxes', label: '預り金 (源泉所得税・住民税)', mark: 'tax', note: '給与から預かった税金です。納めるまで負債に残ります。' },
          { id: 'withheldSocial', label: '預り金 (社会保険料の本人負担分)', mark: 'social', note: '給与から預かった本人負担分です。会社負担分と合わせて納めるまで、負債に残ります。' },
        ],
      },
      { id: 'fixedLiabilities', label: '固定負債', input: 'fixedLiabilities', children: [{ id: 'longTermDebt', label: '長期の借入金' }] },
      { id: 'interestBearingDebt', label: '有利子負債 (借入金の合計)', input: 'interestBearingDebt', note: '短期と長期の借入金を合わせた額です。' },
      {
        id: 'equity',
        label: '純資産 (自己資本)',
        input: 'equity',
        children: [{ id: 'retainedEarnings', label: '利益剰余金', note: '毎年の当期純利益が、ここに積み上がります。' }],
      },
    ],
  },
  {
    id: 'cash',
    title: 'お金の出入りと税率',
    nodes: [
      {
        id: 'operatingCashflow',
        label: '営業キャッシュフロー',
        input: 'operatingCashflow',
        note: '本業で増えたお金です。入力が無いときは「営業利益 + 減価償却費」で概算しています。',
      },
      { id: 'effectiveTaxRate', label: '実効税率', mark: 'tax', input: 'effectiveTaxRate', note: '利益に掛かる税金の、おおよその率です。設定の「数値パラメータ」で変えられます。' },
    ],
  },
];

/** 木を上から歩いて、全部の項目を並べる。 */
function walk(nodes: readonly FinanceMapNode[], parent: FinanceMapNode | null, out: { node: FinanceMapNode; parent: FinanceMapNode | null }[]): void {
  for (const node of nodes) {
    out.push({ node, parent });
    if (node.children !== undefined) walk(node.children, node, out);
  }
}

const ENTRIES: readonly { readonly node: FinanceMapNode; readonly parent: FinanceMapNode | null }[] = (() => {
  const out: { node: FinanceMapNode; parent: FinanceMapNode | null }[] = [];
  for (const branch of FINANCE_MAP) walk(branch.nodes, null, out);
  return out;
})();

/** 図の全部の項目 (木の順)。 */
export function financeMapNodes(): readonly FinanceMapNode[] {
  return ENTRIES.map((e) => e.node);
}

/**
 * 木の親子では表せない流れ —— 損益計算書の上から下と、決算書をまたぐ道。
 * 木の「子 → 親」(内訳が動くと合計が動く) は {@link flowsOf} が木から足す。
 */
export const FINANCE_MAP_CROSS_FLOWS: readonly (readonly [from: string, to: string])[] = [
  ['revenue', 'grossProfit'],
  ['cogs', 'grossProfit'],
  ['grossProfit', 'operatingProfit'],
  ['sga', 'operatingProfit'],
  ['operatingProfit', 'ordinaryProfit'],
  ['interestExpense', 'ordinaryProfit'],
  ['ordinaryProfit', 'netProfit'],
  ['incomeTaxes', 'netProfit'],
  // 決算書をまたぐ道
  ['netProfit', 'retainedEarnings'],
  ['incomeTaxes', 'accruedIncomeTaxes'],
  ['shortTermDebt', 'interestBearingDebt'],
  ['longTermDebt', 'interestBearingDebt'],
  ['currentAssets', 'totalAssets'],
  ['fixedAssets', 'totalAssets'],
  ['operatingProfit', 'operatingCashflow'],
  ['depreciation', 'operatingCashflow'],
];

/** 「a が動くと b が動く」の全部 (木の子 → 親 + またぐ道)。 */
export function flowsOf(): readonly (readonly [from: string, to: string])[] {
  const tree = ENTRIES.flatMap((e): (readonly [string, string])[] => (e.parent === null ? [] : [[e.node.id, e.parent.id]]));
  return [...tree, ...FINANCE_MAP_CROSS_FLOWS];
}

/** その項目から流れを辿って届く項目。流れは輪にならない (検査が全項目で見る) ので、自分へは戻らない。 */
export function downstreamOf(id: string): readonly string[] {
  const flows = flowsOf();
  const seen = new Set<string>();
  const queue = [id];
  while (queue.length > 0) {
    const at = queue.shift() as string;
    for (const [from, to] of flows) {
      if (from !== at || seen.has(to)) continue;
      seen.add(to);
      queue.push(to);
    }
  }
  return ENTRIES.map((e) => e.node.id).filter((n) => seen.has(n));
}

/** 図に載せる指標の鍵 —— レーダーの 15 軸と、投下資本利益率。 */
export type FinanceMapIndicatorKey = RadarAxisKey | 'roic';

export interface FinanceMapIndicator {
  readonly key: FinanceMapIndicatorKey;
  /** 計算結果の欄 (`computeFinancialRatios` の戻り)。 */
  readonly ratio: keyof FinancialRatios;
  /** 式 (項目の名前で)。 */
  readonly formula: string;
  /** 計算に入る入力。検査が実物の計算と突き合わせる。 */
  readonly uses: readonly (keyof FinancialInputs)[];
}

/** 投下資本利益率の名前と単位 (レーダーの軸ではないので、ここが持つ)。 */
export const ROIC_LABEL = '投下資本利益率';
export const ROIC_UNIT = '%';

export const FINANCE_MAP_INDICATORS: readonly FinanceMapIndicator[] = [
  { key: 'equityRatio', ratio: 'equityRatioPct', formula: '純資産 ÷ 総資産', uses: ['equity', 'totalAssets'] },
  { key: 'currentRatio', ratio: 'currentRatioPct', formula: '流動資産 ÷ 流動負債', uses: ['currentAssets', 'currentLiabilities'] },
  { key: 'fixedLongTermFit', ratio: 'fixedLongTermFitPct', formula: '固定資産 ÷ (純資産 + 固定負債)', uses: ['fixedAssets', 'equity', 'fixedLiabilities'] },
  { key: 'debtToMonthlySales', ratio: 'debtToMonthlySalesRatio', formula: '有利子負債 ÷ 月商 (売上高 ÷ 12)', uses: ['interestBearingDebt', 'revenue'] },
  {
    key: 'debtRepaymentYears',
    ratio: 'debtRepaymentYears',
    formula: '有利子負債 ÷ 営業キャッシュフロー (入力が無いときは 営業利益 + 減価償却費)',
    uses: ['interestBearingDebt', 'operatingCashflow', 'operatingProfit', 'depreciation'],
  },
  { key: 'operatingMargin', ratio: 'operatingMarginPct', formula: '営業利益 ÷ 売上高', uses: ['operatingProfit', 'revenue'] },
  { key: 'ordinaryMargin', ratio: 'ordinaryMarginPct', formula: '経常利益 ÷ 売上高', uses: ['ordinaryProfit', 'revenue'] },
  { key: 'netMargin', ratio: 'netMarginPct', formula: '当期純利益 ÷ 売上高', uses: ['netProfit', 'revenue'] },
  { key: 'laborShare', ratio: 'laborSharePct', formula: '人件費 ÷ 付加価値 (営業利益 + 人件費 + 減価償却費)', uses: ['laborCost', 'operatingProfit', 'depreciation'] },
  { key: 'ebitdaMargin', ratio: 'ebitdaMarginPct', formula: '(営業利益 + 減価償却費) ÷ 売上高', uses: ['operatingProfit', 'depreciation', 'revenue'] },
  { key: 'receivablesTurnover', ratio: 'receivablesTurnover', formula: '売上高 ÷ 売上債権', uses: ['revenue', 'accountsReceivable'] },
  { key: 'inventoryTurnover', ratio: 'inventoryTurnover', formula: '売上原価 ÷ 棚卸資産', uses: ['cogs', 'inventory'] },
  {
    key: 'ccc',
    ratio: 'cccDays',
    formula: '売上債権の回転日数 + 棚卸資産の回転日数 − 仕入債務の回転日数',
    uses: ['accountsReceivable', 'revenue', 'inventory', 'cogs', 'accountsPayable'],
  },
  { key: 'roa', ratio: 'roaPct', formula: '当期純利益 ÷ 総資産', uses: ['netProfit', 'totalAssets'] },
  { key: 'roe', ratio: 'roePct', formula: '当期純利益 ÷ 純資産', uses: ['netProfit', 'equity'] },
  {
    key: 'roic',
    ratio: 'roicPct',
    formula: '税引後営業利益 (営業利益 × (1 − 実効税率)) ÷ (有利子負債 + 純資産)',
    uses: ['operatingProfit', 'effectiveTaxRate', 'interestBearingDebt', 'equity'],
  },
];

/** レーダーの軸の並びと同じ順で、図の指標の鍵。 */
export const FINANCE_MAP_INDICATOR_KEYS: readonly FinanceMapIndicatorKey[] = [...RADAR_AXIS_KEYS, 'roic'];

/**
 * その入力が、指標の計算に入るか。入力を持たない項目 (`undefined`) は、どの指標にも入らない ——
 * `uses` に `undefined` は無いので、型を広げて引くだけで答えが出る (「在るか」を別に問う枝を持たない)。
 */
function usesInput(uses: readonly (keyof FinancialInputs)[], input: keyof FinancialInputs | undefined): boolean {
  return (uses as readonly (keyof FinancialInputs | undefined)[]).includes(input);
}

/** その指標の計算に入る項目 (図の木の順)。 */
export function nodesOfIndicator(key: FinanceMapIndicatorKey): readonly string[] {
  const indicator = FINANCE_MAP_INDICATORS.find((i) => i.key === key);
  if (indicator === undefined) return [];
  return ENTRIES.filter((e) => usesInput(indicator.uses, e.node.input)).map((e) => e.node.id);
}

export interface TouchedIndicators {
  /** この項目の金額が、計算にそのまま入る指標。 */
  readonly direct: readonly FinanceMapIndicatorKey[];
  /** この項目が動くと、流れの先の項目を通じて動く指標 (`direct` は除く)。 */
  readonly through: readonly FinanceMapIndicatorKey[];
}

/** その項目が動くと動く指標。知らない項目なら、どちらも空。 */
export function indicatorsTouchedBy(id: string): TouchedIndicators {
  const own = ENTRIES.find((e) => e.node.id === id)?.node.input;
  const later = new Set(downstreamOf(id));
  // 流れの先の項目の入力 (入力を持たない項目のぶんは `undefined` が混ざるが、`uses` に無いので当たらない)。
  const laterInputs = ENTRIES.filter((e) => later.has(e.node.id)).map((e) => e.node.input);
  const direct = FINANCE_MAP_INDICATORS.filter((i) => usesInput(i.uses, own)).map((i) => i.key);
  const through = FINANCE_MAP_INDICATORS.filter((i) => !direct.includes(i.key) && laterInputs.some((u) => usesInput(i.uses, u))).map((i) => i.key);
  return { direct, through };
}

/** 入力を持たない項目のうち、金額を決算書 (この画面の概算) の行から引く物 —— 項目 → 行の名前。 */
export const FINANCE_MAP_STATEMENT_LINES: Readonly<Record<string, { readonly from: 'pl' | 'assets'; readonly label: string }>> = {
  grossProfit: { from: 'pl', label: '売上総利益' },
  sga: { from: 'pl', label: '販売費及び一般管理費' },
  otherSga: { from: 'pl', label: '（うち その他）' },
  incomeTaxes: { from: 'pl', label: '法人税等' },
  cash: { from: 'assets', label: '現預金' },
};

/**
 * 項目ごとの金額 (円)。入力を持つ項目はその入力、決算書の行から引ける項目はその行。
 * どちらでもない項目 (税金・社会保険料の内訳など、この画面が分けて持っていない額) と、
 * 入力が無い・数として読めない額は**載せない** —— 0 円と刷らない。実効税率は金額ではないので載せない。
 */
export function financeMapAmounts(f: FinancialInputs): Readonly<Record<string, number>> {
  const out: Record<string, number> = {};
  const byLabel = (lines: readonly { readonly label: string; readonly amount: number | null }[]): Map<string, number | null> =>
    new Map(lines.map((l) => [l.label, l.amount]));
  const lines = { pl: byLabel(buildIncomeStatement(f)), assets: byLabel(buildBalanceSheet(f).assets) };
  for (const { node } of ENTRIES) {
    const line = lookup(FINANCE_MAP_STATEMENT_LINES, node.id);
    const value =
      node.input !== undefined && node.input !== 'effectiveTaxRate' ? f[node.input] : line !== undefined ? lines[line.from].get(line.label) : undefined;
    if (isFiniteNumber(value)) out[node.id] = value;
  }
  return out;
}
