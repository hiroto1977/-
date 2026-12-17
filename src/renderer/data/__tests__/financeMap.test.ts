/**
 * 決算書・税金・社会保険料と財務指標のつながり (`financeMap.ts`) —— **図が実物の計算と同じことを言っているか**。
 *
 * 図は式を文で持つ (「営業利益 ÷ 売上高」)。計算そのものは `computeFinancialRatios` が持つので、
 * 2 つがずれると図だけが古びる。ここは実物の計算へ入力を 1 つずつ動かして当て、**動く入力の集合**と
 * 図の `uses` を両方向で突き合わせる。指標の母集団はレーダーの軸の台帳 (`RADAR_AXIS_KEYS`) から導く。
 */
import { describe, expect, it } from 'vitest';
import { RADAR_AXIS_KEYS } from '../../../shared/financialHealthBands';
import { computeFinancialRatios, radarAxes, type FinancialInputs } from '../financialRatios';
import { buildBalanceSheet, buildIncomeStatement } from '../financialStatements';
import {
  FINANCE_MAP,
  FINANCE_MAP_CROSS_FLOWS,
  FINANCE_MAP_INDICATORS,
  FINANCE_MAP_INDICATOR_KEYS,
  FINANCE_MAP_STATEMENT_LINES,
  downstreamOf,
  financeMapAmounts,
  financeMapNodes,
  flowsOf,
  indicatorsTouchedBy,
  nodesOfIndicator,
} from '../financeMap';

/** どの指標も算定できる、きりの悪い数の見本 (動かしたときに丸めで消えない大きさ)。 */
const BASE: FinancialInputs = {
  revenue: 120_000_000,
  cogs: 70_000_000,
  operatingProfit: 9_000_000,
  ordinaryProfit: 8_200_000,
  netProfit: 5_700_000,
  depreciation: 3_100_000,
  laborCost: 21_000_000,
  interestExpense: 800_000,
  totalAssets: 96_000_000,
  equity: 31_000_000,
  currentAssets: 52_000_000,
  currentLiabilities: 28_000_000,
  fixedAssets: 44_000_000,
  fixedLiabilities: 37_000_000,
  accountsReceivable: 15_000_000,
  inventory: 6_000_000,
  accountsPayable: 7_000_000,
  interestBearingDebt: 33_000_000,
};

/** 入力の欄の全部 (任意の欄を含む)。 */
const ALL_INPUTS: readonly (keyof FinancialInputs)[] = [
  'revenue', 'cogs', 'operatingProfit', 'ordinaryProfit', 'netProfit', 'depreciation', 'laborCost', 'interestExpense',
  'operatingCashflow', 'totalAssets', 'equity', 'currentAssets', 'currentLiabilities', 'fixedAssets', 'fixedLiabilities',
  'accountsReceivable', 'inventory', 'accountsPayable', 'interestBearingDebt', 'capitalExpenditure', 'effectiveTaxRate',
];

/** その入力だけを動かした見本。率は 0.3 → 0.2、金額は 1.37 倍 (未入力の任意の欄は、きりの悪い額を置く)。 */
function moved(key: keyof FinancialInputs): FinancialInputs {
  if (key === 'effectiveTaxRate') return { ...BASE, effectiveTaxRate: 0.2 };
  const now = BASE[key];
  return { ...BASE, [key]: typeof now === 'number' ? Math.round(now * 1.37) : 4_321_000 };
}

describe('図の指標は、実物の計算と同じ入力を名乗る', () => {
  it('★ 指標の母集団 = レーダーの 15 軸 + 投下資本利益率 (両方向・並びも同じ)', () => {
    expect(FINANCE_MAP_INDICATORS.map((i) => i.key)).toEqual([...RADAR_AXIS_KEYS, 'roic']);
    expect(FINANCE_MAP_INDICATOR_KEYS).toEqual(FINANCE_MAP_INDICATORS.map((i) => i.key));
    // レーダーの軸の名前は `radarAxes` が持つ —— 図の鍵は、その軸の鍵と 1 対 1。
    expect(radarAxes(computeFinancialRatios(BASE)).map((a) => a.key)).toEqual([...RADAR_AXIS_KEYS]);
  });

  it.each(FINANCE_MAP_INDICATORS.map((i) => [i.key, i] as const))('★ %s: 動かすと答えが変わる入力の集合 = 図の uses (両方向)', (_key, indicator) => {
    const base = computeFinancialRatios(BASE)[indicator.ratio];
    expect(base).not.toBeNull();
    const moving = ALL_INPUTS.filter((k) => computeFinancialRatios(moved(k))[indicator.ratio] !== base);
    expect([...moving].sort()).toEqual([...indicator.uses].sort());
  });

  it('対照: 見本は、どの入力を動かしても何かの計算結果が変わる (動かし方が効いている)', () => {
    const base = JSON.stringify(computeFinancialRatios(BASE));
    for (const k of ALL_INPUTS) expect([k, JSON.stringify(computeFinancialRatios(moved(k))) !== base]).toEqual([k, true]);
  });

  it('★ 債務償還年数: 営業キャッシュフローを入れると、営業利益と減価償却費では動かなくなる (式の但し書きのとおり)', () => {
    const withCf: FinancialInputs = { ...BASE, operatingCashflow: 10_000_000 };
    const base = computeFinancialRatios(withCf).debtRepaymentYears;
    expect(computeFinancialRatios({ ...withCf, operatingProfit: 1 }).debtRepaymentYears).toBe(base);
    expect(computeFinancialRatios({ ...withCf, depreciation: 1 }).debtRepaymentYears).toBe(base);
    expect(computeFinancialRatios({ ...withCf, operatingCashflow: 20_000_000 }).debtRepaymentYears).not.toBe(base);
  });
});

describe('図の木', () => {
  const nodes = financeMapNodes();
  const ids = nodes.map((n) => n.id);

  it('★ 項目の id は重ならない・入力は 1 つの項目だけが名乗る', () => {
    expect(new Set(ids).size).toBe(ids.length);
    const inputs = nodes.flatMap((n) => n.input ?? []);
    expect(new Set(inputs).size).toBe(inputs.length);
  });

  it('★ 指標の計算に入る入力は、どれも図の項目に在る (押しても印が付かない指標を作らない)', () => {
    const inputs = new Set(nodes.flatMap((n) => n.input ?? []));
    for (const i of FINANCE_MAP_INDICATORS) {
      expect([i.key, i.uses.filter((u) => !inputs.has(u))]).toEqual([i.key, []]);
      expect([i.key, nodesOfIndicator(i.key).length]).toEqual([i.key, i.uses.length]);
    }
    expect(nodesOfIndicator('operatingMargin')).toEqual(['revenue', 'operatingProfit']);
  });

  it('★ 税金と社会保険料の項目は、損益計算書と貸借対照表の両方に在る・どれも説明を持つ', () => {
    const marked = (branch: string, mark: string): string[] => {
      const out: string[] = [];
      const visit = (list: typeof nodes): void => {
        for (const n of list) {
          if (n.mark === mark) out.push(n.id);
          if (n.children !== undefined) visit(n.children);
        }
      };
      visit(FINANCE_MAP.find((b) => b.id === branch)!.nodes);
      return out;
    };
    expect(marked('pl', 'tax')).toEqual(['taxesAndDues', 'incomeTaxes']);
    expect(marked('pl', 'social')).toEqual(['socialEmployer']);
    expect(marked('liabilities', 'tax')).toEqual(['accruedIncomeTaxes', 'accruedConsumptionTax', 'withheldTaxes']);
    expect(marked('liabilities', 'social')).toEqual(['withheldSocial']);
    for (const n of nodes) if (n.mark !== undefined) expect([n.id, (n.note ?? '').length > 10]).toEqual([n.id, true]);
  });

  it('★ 損益計算書の枝は、画面の損益計算書と同じ並び (上から下)', () => {
    const pl = FINANCE_MAP.find((b) => b.id === 'pl')!.nodes.map((n) => n.label);
    const statement = buildIncomeStatement(BASE).filter((l) => (l.indent ?? 0) === 0).map((l) => l.label.replace('（', ' (').replace('）', ')'));
    expect(pl).toEqual(statement);
  });
});

describe('流れ (a が動くと b が動く)', () => {
  it('★ またぐ道の両端は、どれも図の項目・木の子 → 親も流れに入る', () => {
    const ids = new Set(financeMapNodes().map((n) => n.id));
    for (const [from, to] of FINANCE_MAP_CROSS_FLOWS) expect([from, to, ids.has(from) && ids.has(to)]).toEqual([from, to, true]);
    expect(flowsOf()).toContainEqual(['socialEmployer', 'laborCost']);
    expect(flowsOf()).toContainEqual(['laborCost', 'sga']);
    // 流れは「項目 → 項目」の対だけ: 木の子 → 親 (子を持つ枝の子の数だけ) + またぐ道。枝の先頭の項目からは親への道を作らない。
    const children = financeMapNodes().reduce((n, node) => n + (node.children?.length ?? 0), 0);
    expect(flowsOf()).toHaveLength(children + FINANCE_MAP_CROSS_FLOWS.length);
    for (const flow of flowsOf()) expect([flow, Array.isArray(flow) && flow.length === 2 && ids.has(flow[0]) && ids.has(flow[1])]).toEqual([flow, true]);
  });

  it('★ 社会保険料の会社負担分: 人件費 → 販管費 → 営業利益 → … → 純資産 まで届く', () => {
    expect(downstreamOf('socialEmployer')).toEqual([
      'sga', 'laborCost', 'operatingProfit', 'ordinaryProfit', 'netProfit', 'equity', 'retainedEarnings', 'operatingCashflow',
    ]);
    const touched = indicatorsTouchedBy('socialEmployer');
    expect(touched.direct).toEqual([]);
    expect(touched.through).toEqual([
      'equityRatio', 'fixedLongTermFit', 'debtRepaymentYears', 'operatingMargin', 'ordinaryMargin', 'netMargin', 'laborShare', 'ebitdaMargin', 'roa', 'roe', 'roic',
    ]);
  });

  it('★ 法人税等: 当期純利益と未払法人税等の両方へ流れる (利益の指標と流動比率が動く)', () => {
    expect(downstreamOf('incomeTaxes')).toEqual(['netProfit', 'currentLiabilities', 'accruedIncomeTaxes', 'equity', 'retainedEarnings']);
    expect(indicatorsTouchedBy('incomeTaxes').through).toEqual(['equityRatio', 'currentRatio', 'fixedLongTermFit', 'netMargin', 'roa', 'roe', 'roic']);
  });

  it('★ 未払消費税等と預り金は流動負債だけへ流れる (動くのは流動比率)', () => {
    for (const id of ['accruedConsumptionTax', 'withheldTaxes', 'withheldSocial']) {
      expect([id, downstreamOf(id)]).toEqual([id, ['currentLiabilities']]);
      expect([id, indicatorsTouchedBy(id)]).toEqual([id, { direct: [], through: ['currentRatio'] }]);
    }
  });

  it('★ 入力を持つ項目: そのまま計算に入る指標と、流れの先で動く指標を分ける', () => {
    const t = indicatorsTouchedBy('laborCost');
    expect(t.direct).toEqual(['laborShare']);
    expect(t.through).not.toContain('laborShare');
    expect(t.through).toContain('operatingMargin');
    expect(indicatorsTouchedBy('effectiveTaxRate')).toEqual({ direct: ['roic'], through: [] });
  });

  it('知らない項目は、何も動かさない・流れは自分へ戻らない', () => {
    expect(indicatorsTouchedBy('no-such-node')).toEqual({ direct: [], through: [] });
    expect(downstreamOf('no-such-node')).toEqual([]);
    expect(nodesOfIndicator('no-such' as never)).toEqual([]);
    for (const n of financeMapNodes()) expect([n.id, downstreamOf(n.id).includes(n.id)]).toEqual([n.id, false]);
  });
});

describe('項目の金額', () => {
  it('★ 入力を持つ項目はその入力・決算書から引く項目は画面の決算書の行と同じ額', () => {
    const a = financeMapAmounts(BASE);
    expect(a.revenue).toBe(BASE.revenue);
    expect(a.equity).toBe(BASE.equity);
    expect(a.grossProfit).toBe(50_000_000);
    expect(a.sga).toBe(41_000_000);
    expect(a.otherSga).toBe(16_900_000);
    expect(a.incomeTaxes).toBe(2_500_000);
    expect(a.cash).toBe(31_000_000);
  });

  it('★ 決算書から引く行の名前は、実物の決算書に在る (行の名前が変わったら、ここで落ちる)', () => {
    const lines = { pl: buildIncomeStatement(BASE), assets: buildBalanceSheet(BASE).assets };
    const ids = new Set(financeMapNodes().map((n) => n.id));
    for (const [id, line] of Object.entries(FINANCE_MAP_STATEMENT_LINES)) {
      expect([id, ids.has(id), lines[line.from].some((l) => l.label === line.label)]).toEqual([id, true, true]);
    }
  });

  it('★ 分けて持っていない額・未入力の額・読めない額は載せない (0 円と刷らない)・率は金額にしない', () => {
    const a = financeMapAmounts({ ...BASE, effectiveTaxRate: 0.3, revenue: Number.NaN });
    for (const id of ['wages', 'socialEmployer', 'taxesAndDues', 'accruedIncomeTaxes', 'accruedConsumptionTax', 'withheldTaxes', 'withheldSocial', 'retainedEarnings', 'operatingCashflow', 'effectiveTaxRate', 'revenue']) {
      expect([id, Object.hasOwn(a, id)]).toEqual([id, false]);
    }
    expect(financeMapAmounts({ ...BASE, operatingCashflow: 9_000_000 }).operatingCashflow).toBe(9_000_000);
  });
});
