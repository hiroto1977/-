/** @vitest-environment jsdom */
/**
 * 決算書・税金・社会保険料と財務指標のつながりの図 (`FinanceMap`) —— **押すと結ばれるか**を実物の部品で見る。
 *
 * 何がどれにつながるかは台帳 (`data/financeMap.ts`) の検査が持つ。ここは描いた物が台帳のとおりで、
 * 項目を押すと指標に印が付き、指標を押すと項目に印が付き、もう 1 度押すと消えることを見る。
 * 同期で描く部品なので、待ちは要らない (固定回数の待ちも持たない)。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FinanceMap } from '../FinanceMap';
import { FinancialAnalysis, type FinancialUnit } from '../FinancialAnalysis';
import { computeFinancialRatios, radarAxes, type FinancialInputs } from '../../data/financialRatios';
import { diagnoseFinancials } from '../../data/financialDiagnosis';
import { FINANCE_MAP_INDICATOR_KEYS, ROIC_LABEL, financeMapNodes, indicatorsTouchedBy, nodesOfIndicator } from '../../data/financeMap';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIN: FinancialInputs = {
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

let container: HTMLDivElement;
let root: Root;

function mount(fin: FinancialInputs = FIN): void {
  const ratios = computeFinancialRatios(fin);
  const axes = radarAxes(ratios);
  act(() => root.render(createElement(FinanceMap, { fin, ratios, axes, categories: diagnoseFinancials(axes).categories })));
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const node = (id: string): HTMLButtonElement => container.querySelector<HTMLButtonElement>(`[data-finance-map-node="${id}"]`)!;
const chip = (key: string): HTMLButtonElement => container.querySelector<HTMLButtonElement>(`[data-finance-map-indicator="${key}"]`)!;
const press = (el: HTMLElement): void => act(() => el.click());
const hitNodes = (): string[] => [...container.querySelectorAll('[data-finance-map-node][data-hit]')].map((e) => e.getAttribute('data-finance-map-node')!);
const hitChips = (how: string): string[] =>
  [...container.querySelectorAll(`[data-finance-map-indicator][data-hit="${how}"]`)].map((e) => e.getAttribute('data-finance-map-indicator')!);

describe('決算書・税金・社会保険料と財務指標のつながりの図', () => {
  it('★ 台帳の項目と指標を全部描く (項目・16 指標・税金と社会保険料の印)', () => {
    mount();
    const drawn = [...container.querySelectorAll('[data-finance-map-node]')].map((e) => e.getAttribute('data-finance-map-node'));
    expect(drawn).toEqual(financeMapNodes().map((n) => n.id));
    const chips = [...container.querySelectorAll('[data-finance-map-indicator]')].map((e) => e.getAttribute('data-finance-map-indicator'));
    expect([...chips].sort()).toEqual([...FINANCE_MAP_INDICATOR_KEYS].sort());
    expect(chips).toHaveLength(16);
    // 印: 木の中の税金 6・社会保険料 2 (説明の文の中の見本 2 つは数えない)。
    expect(container.querySelectorAll('.fin-map-tree [data-mark="tax"]')).toHaveLength(6);
    expect(container.querySelectorAll('.fin-map-tree [data-mark="social"]')).toHaveLength(2);
    expect(container.querySelector('.fin-map-title')!.textContent).toContain('16 指標');
  });

  it('★ 指標の札は、名前と値を出す (レーダーと同じ名前・算定できない値は —)', () => {
    mount();
    expect(chip('operatingMargin').textContent).toBe('営業利益率7.5%');
    expect(chip('debtToMonthlySales').textContent).toBe('借入金月商倍率3.3ヶ月');
    expect(chip('roic').textContent).toContain(ROIC_LABEL);
    // 売上 0 なら利益率は算定できない —— 0% と刷らない。
    act(() => root.unmount());
    root = createRoot(container);
    mount({ ...FIN, revenue: 0 });
    expect(chip('operatingMargin').textContent).toBe('営業利益率—');
  });

  it('★ 金額: 入力と決算書の行は円で出し、分けて持っていない項目には出さない', () => {
    mount();
    expect(node('revenue').textContent).toContain('120,000,000');
    expect(node('grossProfit').textContent).toContain('50,000,000');
    expect(node('incomeTaxes').textContent).toContain('2,500,000');
    expect(node('socialEmployer').querySelector('.fin-map-amount')).toBeNull();
    expect(node('accruedConsumptionTax').querySelector('.fin-map-amount')).toBeNull();
    expect(node('effectiveTaxRate').querySelector('.fin-map-amount')).toBeNull();
  });

  it('★ 社会保険料の会社負担分を押すと、説明が出て、流れの先で動く指標に印が付く。もう 1 度押すと消える', () => {
    mount();
    expect(container.querySelector('[data-finance-map-detail]')).toBeNull();
    press(node('socialEmployer'));
    expect(node('socialEmployer').getAttribute('aria-pressed')).toBe('true');
    const detail = container.querySelector('[data-finance-map-detail="socialEmployer"]')!;
    expect(detail.textContent).toContain('法定福利費');
    expect(detail.textContent).toContain('流れの先で動く指標 (○): 自己資本比率・固定長期適合率・債務償還年数・営業利益率');
    const touched = indicatorsTouchedBy('socialEmployer');
    expect(hitChips('through').sort()).toEqual([...touched.through].sort());
    expect(hitChips('direct')).toEqual([]);
    expect(chip('laborShare').textContent).toBe('○ 労働分配率' + chip('laborShare').querySelector('.fin-map-amount')!.textContent);
    press(node('socialEmployer'));
    expect(node('socialEmployer').getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('[data-finance-map-detail]')).toBeNull();
    expect(container.querySelectorAll('[data-finance-map-indicator][data-hit]')).toHaveLength(0);
  });

  it('★ 入力を持つ項目 (人件費) は、そのまま計算に入る指標 (●) と流れの先の指標 (○) を分けて出す', () => {
    mount();
    press(node('laborCost'));
    expect(hitChips('direct')).toEqual(['laborShare']);
    expect(hitChips('through')).toContain('operatingMargin');
    const detail = container.querySelector('[data-finance-map-detail="laborCost"]')!.textContent!;
    expect(detail).toContain('そのまま計算に入る指標 (●): 労働分配率');
    expect(chip('laborShare').textContent).toMatch(/^● 労働分配率/);
  });

  it('★ 未払消費税等を押すと、動くのは流動比率だけ (損益には入らないと述べる)', () => {
    mount();
    press(node('accruedConsumptionTax'));
    expect(hitChips('through')).toEqual(['currentRatio']);
    expect(container.querySelector('[data-finance-map-detail="accruedConsumptionTax"]')!.textContent).toContain('損益には入りません');
  });

  it('★ 指標を押すと式が出て、計算に入る項目に印が付く。項目の選択は外れる', () => {
    mount();
    press(node('laborCost'));
    press(chip('roe'));
    expect(node('laborCost').getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('[data-finance-map-detail]')).toBeNull();
    expect(chip('roe').getAttribute('aria-pressed')).toBe('true');
    expect(hitNodes()).toEqual([...nodesOfIndicator('roe')]);
    expect(hitNodes()).toEqual(['netProfit', 'equity']);
    const formula = container.querySelector('[data-finance-map-formula="roe"]')!.textContent!;
    expect(formula).toContain('自己資本利益率 = 当期純利益 ÷ 純資産');
    expect(formula).toContain('計算に入る項目 (●): 当期純利益・純資産 (自己資本)');
    expect(node('netProfit').textContent).toMatch(/● 当期純利益/);
    // 別の指標へ替えると、印も式も替わる。
    press(chip('roic'));
    expect(hitNodes()).toEqual(['operatingProfit', 'interestBearingDebt', 'equity', 'effectiveTaxRate']);
    expect(container.querySelector('[data-finance-map-formula="roic"]')!.textContent).toContain('実効税率');
    press(chip('roic'));
    expect(container.querySelector('[data-finance-map-formula]')).toBeNull();
    expect(hitNodes()).toEqual([]);
  });

  it('★ 財務分析の画面に載っていて、選んだ事業の決算書 (月次 × 12) と同じ額を出す', () => {
    const unit: FinancialUnit = {
      id: 'u',
      label: '見本の事業',
      current: { revenue: 700_000, variableCost: 200_000, fixedCost: 300_000, profit: 200_000, profitMargin: 28.6 },
      history: [],
    };
    act(() => root.render(createElement(FinancialAnalysis, { units: [unit] })));
    expect(container.querySelectorAll('[data-finance-map]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-finance-map-indicator]')).toHaveLength(16);
    expect(node('revenue').textContent).toContain('8,400,000');
    expect(node('operatingProfit').textContent).toContain('2,400,000');
    // 札の値は、同じ画面の指標の一覧と同じ (営業利益率 28.6%)。
    expect(chip('operatingMargin').textContent).toBe('営業利益率28.6%');
  });

  it('★ 指標は分類ごとに並ぶ (診断と同じ分類・入らない指標は「そのほか」)', () => {
    mount();
    const groups = [...container.querySelectorAll('[data-finance-map-group]')].map((g) => [
      g.getAttribute('data-finance-map-group'),
      g.querySelectorAll('[data-finance-map-indicator]').length,
    ]);
    expect(groups).toEqual([
      ['安全性', 5],
      ['収益性', 7],
      ['効率性', 3],
      ['そのほか', 1],
    ]);
  });
});
