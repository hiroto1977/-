/**
 * 財務分析 — 台帳の法人税等の率と事業者の消費税の境目が、法人税カードと消費税カードに効く。
 * 既定 (省略) の描画を対照に置く。
 */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FinancialAnalysis, type FinancialUnit } from '../FinancialAnalysis';
import { deriveBusinessFinancials } from '../../data/businessFinancials';
import { calcCorporateTax, DEFAULT_CORPORATE_TAX_RATES } from '../../../shared/taxCorporate';
import { DEFAULT_BUSINESS_CONSUMPTION_PARAMS } from '../../../shared/taxConsumptionBusiness';
import { computeFinancialRatios, radarAxes } from '../../data/financialRatios';
import { diagnoseFinancials } from '../../data/financialDiagnosis';
import { RADAR_AXIS_BANDS } from '../../../shared/financialHealthBands';

const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });

const UNIT: FinancialUnit = {
  id: 'u',
  label: 'テスト事業',
  current: { revenue: 50_000_000, variableCost: 20_000_000, fixedCost: 15_000_000, profit: 10_000_000, profitMargin: 20 },
  history: [],
};

describe('FinancialAnalysis — 法人税等の率と事業者の消費税 (台帳の値)', () => {
  it('対照: 省略時は定数で組む', () => {
    const html = renderToStaticMarkup(createElement(FinancialAnalysis, { units: [UNIT] }));
    const fin = deriveBusinessFinancials(UNIT.current);
    const b = calcCorporateTax(fin.ordinaryProfit);
    expect(html).toContain(`法人税: ${yen.format(b.corporateIncomeTax)}`);
    expect(html).toContain('売上税額 × 20%');
    expect(html).toContain('売上税額 × 30%（個人事業者・令和9年分・令和10年分）');
  });

  it('率を渡すと法人税カードの各項目が動き、2 割特例の割合の文言も動く', () => {
    const corporateTaxRates = { ...DEFAULT_CORPORATE_TAX_RATES, reducedRate: 0.1, standardRate: 0.3, localCorpTaxRate: 0.2 };
    const businessConsumption = { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, twentyPercentRate: 0.3, thirtyPercentRate: 0.45, simplifiedEligibilityThreshold: 10_000_000 };
    const html = renderToStaticMarkup(createElement(FinancialAnalysis, { units: [UNIT], corporateTaxRates, businessConsumption }));
    const fin = deriveBusinessFinancials(UNIT.current);
    const b = calcCorporateTax(fin.ordinaryProfit, {}, corporateTaxRates);
    expect(b.corporateIncomeTax).not.toBe(calcCorporateTax(fin.ordinaryProfit).corporateIncomeTax);
    expect(html).toContain(`法人税: ${yen.format(b.corporateIncomeTax)}`);
    expect(html).toContain(`地方法人税: ${yen.format(b.localCorporateTax)}`);
    expect(html).toContain('売上税額 × 30%');
    expect(html).not.toContain('売上税額 × 20%');
    // 3 割特例の割合 (パス 141) は別の欄 —— 2 割特例の 30% と混ざらない。
    expect(html).toContain('売上税額 × 45%（個人事業者・令和9年分・令和10年分）');
    expect(html).not.toContain('売上税額 × 30%（個人事業者');
    // 簡易課税の境目を年商より下げると「選択不可」の注記がその額で出る。
    expect(html).toContain(`基準期間${yen.format(10_000_000)}超は選択不可`);
  });
});

describe('FinancialAnalysis — 本則課税の全額控除の要件 (台帳の値 · 2026-12-18)', () => {
  // 既定の課税売上高は決算書の売上高。境目をその上と下に置いて、内訳の文と引き方の両方が動くことを見る。
  const sales = Math.max(0, deriveBusinessFinancials(UNIT.current).revenue);
  const render = (fullCreditSalesThreshold: number, fullCreditRatioThreshold = DEFAULT_BUSINESS_CONSUMPTION_PARAMS.fullCreditRatioThreshold) =>
    renderToStaticMarkup(
      createElement(FinancialAnalysis, {
        units: [UNIT],
        businessConsumption: { ...DEFAULT_BUSINESS_CONSUMPTION_PARAMS, fullCreditSalesThreshold, fullCreditRatioThreshold },
      }),
    );

  it('上限を課税売上高より上に置くと全額控除になり、文は渡した境目を刷る', () => {
    const html = render(sales + 1, 0.995);
    expect(html).toContain(`課税売上割合が 99.5% 以上で、課税売上高が ${yen.format(sales + 1)} 以下のため、仕入の消費税を全額引けます。`);
    expect(html).toContain('（全額控除）');
  });

  it('上限を課税売上高より下に置くと全額は引けず、文は渡した境目を名指しする', () => {
    const html = render(sales - 1);
    expect(html).toContain(`課税売上高が ${yen.format(sales - 1)} を超えるため、仕入の消費税は全額を引けません。`);
    expect(html).toContain('（一括比例配分方式）');
    expect(html).not.toContain('仕入の消費税を全額引けます');
  });
});

describe('FinancialAnalysis — 財務診断の下限とレーダーの水準 (台帳の値)', () => {
  const overall = (html: string) => Number(/総合 (\d+)<span/.exec(html)?.[1]);
  const bars = (html: string, color: string) => html.split(`height:100%;background:${color}`).length - 1;

  it('対照: 省略時は既定の帯と下限で採点・格付けする', () => {
    const html = renderToStaticMarkup(createElement(FinancialAnalysis, { units: [UNIT] }));
    const d = diagnoseFinancials(radarAxes(computeFinancialRatios(deriveBusinessFinancials(UNIT.current))));
    expect(overall(html)).toBe(d.overallScore);
    expect(html).toContain(`>${d.grade}</span>`);
  });

  it('下限を全部 100 にすると D で 3 カテゴリの帯が要改善の色、0 にすると S で良好の色', () => {
    const hundred = { goodMin: 100, warnMin: 100, gradeSMin: 100, gradeAMin: 100, gradeBMin: 100, gradeCMin: 100 };
    const html = renderToStaticMarkup(createElement(FinancialAnalysis, { units: [UNIT], healthBands: hundred }));
    expect(html).toContain('>D</span>');
    expect(bars(html, 'var(--danger)')).toBe(3);
    expect(bars(html, 'var(--success)')).toBe(0);
    const zero = { goodMin: 0, warnMin: 0, gradeSMin: 0, gradeAMin: 0, gradeBMin: 0, gradeCMin: 0 };
    const html0 = renderToStaticMarkup(createElement(FinancialAnalysis, { units: [UNIT], healthBands: zero }));
    expect(html0).toContain('>S</span>');
    expect(bars(html0, 'var(--success)')).toBe(3);
    expect(bars(html0, 'var(--danger)')).toBe(0);
  });

  it('レーダーの水準を渡すと総合スコアが動く', () => {
    const ratios = computeFinancialRatios(deriveBusinessFinancials(UNIT.current));
    const bands = {
      ...RADAR_AXIS_BANDS,
      operatingMargin: { bad: -5, good: 1000 },
      ordinaryMargin: { bad: -5, good: 1000 },
      netMargin: { bad: -5, good: 1000 },
    };
    const expected = diagnoseFinancials(radarAxes(ratios, bands)).overallScore;
    expect(expected).not.toBe(diagnoseFinancials(radarAxes(ratios)).overallScore);
    const html = renderToStaticMarkup(createElement(FinancialAnalysis, { units: [UNIT], radarBands: bands }));
    expect(overall(html)).toBe(expected);
  });
});
