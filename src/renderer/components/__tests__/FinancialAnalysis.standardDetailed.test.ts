/** @vitest-environment jsdom */
/**
 * 経営サマリーの消費税の概算 —— **本則課税をくわしく計算できる** (2026-12-18)。
 *
 * 2026-12-18 までこのカードの本則課税は「課税売上高 × 10% − 課税仕入高 × 10%」だけで、
 * 簡易課税には事業区分の欄が在るのに、本則課税には入れる欄が 1 つも無かった
 * (軽減 8%・非課税売上・インボイスの無い仕入は注記で「未考慮」と言うだけだった)。
 *
 * ここは**実物のカードに実際に打って**、本則課税の額・内訳・最有利の札が動くことを見る。
 * 計算そのものは `shared/__tests__/taxConsumptionBusiness.test.ts` と
 * `data/__tests__/standardTaxCard.test.ts` が持つ —— ここが見るのは配線である。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FinancialAnalysis, type FinancialUnit } from '../FinancialAnalysis';
import { CONSUMPTION_INPUTS_KEY } from '../../data/consumptionInputs';

const UNIT: FinancialUnit = {
  id: 'u',
  label: 'テスト事業',
  current: { revenue: 50_000_000, variableCost: 20_000_000, fixedCost: 15_000_000, profit: 10_000_000, profitMargin: 20 },
  history: [],
};

const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });

let container: HTMLDivElement;
let root: Root | null = null;

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(FinancialAnalysis, { units: [UNIT] }));
  });
}

function field<T extends HTMLElement>(id: string): T {
  const el = container.querySelector<T>(`#${id}`);
  if (!el) throw new Error(`欄が見つからない: #${id}`);
  return el;
}

async function type(id: string, value: string): Promise<void> {
  const el = field<HTMLInputElement>(id);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function choose(id: string, value: string): Promise<void> {
  const el = field<HTMLSelectElement>(id);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** 方式の枠の文 (額と札と添え書き)。 */
function tile(method: string): string {
  const el = container.querySelector(`[data-ct-method="${method}"]`);
  if (!el) throw new Error(`方式の枠が見つからない: ${method}`);
  return el.textContent ?? '';
}

const breakdown = (): string => container.querySelector('[data-ct-standard-breakdown]')?.textContent ?? '';

beforeEach(() => {
  // インボイスの無い仕入で引ける割合の既定は「今日の段」なので、今日を固定する (70% の段)。
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 18, 12, 0, 0));
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container.remove();
  vi.useRealTimers();
});

describe('消費税の概算: 本則課税をくわしく計算する', () => {
  it('入れる欄が在る (折りたたみの中・簡易課税の事業区分と同じカード)', async () => {
    await mount();
    const box = container.querySelector('[data-ct-standard-inputs]');
    expect(box?.tagName).toBe('DETAILS');
    expect(box?.querySelector('summary')?.textContent).toContain('本則課税をくわしく計算する');
    for (const id of ['ct-reduced-sales', 'ct-reduced-purchases', 'ct-exempt-sales', 'ct-export-sales', 'ct-uninvoiced']) {
      const input = field<HTMLInputElement>(id);
      expect(box?.contains(input)).toBe(true);
      expect(input.getAttribute('inputmode')).toBe('decimal');
      expect(input.getAttribute('aria-label')).not.toBe('');
    }
    // 引ける割合は今日の段 (2026-12-18 = 70%) が選ばれている。
    expect(field<HTMLSelectElement>('ct-uninvoiced-rate').value).toBe('2026-10-01');
    expect(field<HTMLSelectElement>('ct-uninvoiced-rate').selectedOptions[0]?.textContent).toBe('70%（2028年9月まで）');
    // 方式の既定は、内訳が要らない一括比例配分方式。用途の内訳の欄はまだ出ない。
    expect(field<HTMLSelectElement>('ct-credit-method').value).toBe('proportional');
    expect(container.querySelector('#ct-exempt-only')).toBeNull();
    expect(container.querySelector('#ct-common')).toBeNull();
  });

  it('空欄のままなら、今までどおり「売上の税 − 仕入の税」(全額控除)', async () => {
    await mount();
    await type('ct-sales', '10000000');
    await type('ct-purchases', '4000000');
    expect(tile('standard')).toContain(yen.format(600_000));
    expect(tile('standard')).toContain('全額控除');
    expect(breakdown()).toContain(`売上の消費税: ${yen.format(1_000_000)}`);
    expect(breakdown()).toContain(`仕入の消費税: ${yen.format(400_000)} → 引ける額: ${yen.format(400_000)}（全額控除）`);
    expect(breakdown()).toContain('課税売上割合: 100.0%');
    expect(breakdown()).toContain('仕入の消費税を全額引けます');
    expect(container.querySelector('[data-ct-standard-payable]')?.textContent).toBe(`納める額（本則課税）: ${yen.format(600_000)}`);
    expect(container.querySelector('[data-ct-uninvoiced-lost]')).toBeNull();
    expect(container.querySelector('[data-ct-standard-issues]')).toBeNull();
  });

  it('★ 非課税売上を入れると全額は引けなくなり、本則課税の額が増える', async () => {
    await mount();
    await type('ct-sales', '10000000');
    await type('ct-purchases', '4000000');
    await type('ct-exempt-sales', '10000000');
    // 課税売上割合 50% → 引ける額は 400,000 × 50% = 200,000。
    expect(tile('standard')).toContain(yen.format(800_000));
    expect(tile('standard')).toContain('一括比例配分方式');
    expect(breakdown()).toContain('課税売上割合: 50.0%');
    expect(breakdown()).toContain(`引ける額: ${yen.format(200_000)}（一括比例配分方式）`);
    expect(breakdown()).toContain('課税売上割合が 50.0% で 95% に届かないため、仕入の消費税は全額を引けません。');
  });

  it('個別対応方式を選ぶと用途の内訳の欄が出て、内訳で額が変わる', async () => {
    await mount();
    await type('ct-sales', '10000000');
    await type('ct-purchases', '4000000');
    await type('ct-exempt-sales', '10000000');
    await choose('ct-credit-method', 'itemized');
    // 内訳が空欄 → 全部が課税売上用として引かれる。そのことを言う。
    expect(tile('standard')).toContain(yen.format(600_000));
    expect(breakdown()).toContain('用途の内訳が空欄のため');
    // 全部が共通の仕入なら、課税売上割合 50% だけ引ける。
    await type('ct-common', '4000000');
    expect(tile('standard')).toContain(yen.format(800_000));
    expect(breakdown()).not.toContain('用途の内訳が空欄のため');
    // 全部が非課税売上にだけ使う仕入なら、1 円も引けない。
    await type('ct-common', '');
    await type('ct-exempt-only', '4000000');
    expect(tile('standard')).toContain(yen.format(1_000_000));
  });

  it('★ インボイスの無い仕入を入れると、引けない額が出て本則課税の額が増える', async () => {
    await mount();
    await type('ct-sales', '10000000');
    await type('ct-purchases', '4000000');
    await type('ct-uninvoiced', '1000000');
    // 無い分の税 100,000 のうち、70% の段なので 30% = 30,000 が引けない。
    expect(container.querySelector('[data-ct-uninvoiced-lost]')?.textContent).toBe(
      `インボイスの無い仕入のために引けない額: ${yen.format(30_000)}`,
    );
    expect(tile('standard')).toContain(yen.format(630_000));
    // 割合を選び直すと額が動く (経過措置の後 = 1 円も引けない)。
    await choose('ct-uninvoiced-rate', 'none');
    expect(tile('standard')).toContain(yen.format(700_000));
    await choose('ct-uninvoiced-rate', '2023-10-01');
    expect(tile('standard')).toContain(yen.format(620_000));
  });

  it('軽減 8% の売上は、本則だけでなく簡易課税・2割特例の額にも効く', async () => {
    await mount();
    await type('ct-sales', '10000000');
    await type('ct-purchases', '0');
    await type('ct-reduced-sales', '10000000');
    // 売上の税 = 1,000 万 × 8% = 800,000。簡易 (既定はサービス業 50%) = 400,000。2割特例 = 160,000。
    expect(tile('standard')).toContain(yen.format(800_000));
    expect(tile('simplified')).toContain(yen.format(400_000));
    expect(tile('twenty-percent')).toContain(yen.format(160_000));
  });

  it('仕入の税が上回れば、内訳は「還付の見込み」と正の額で言う', async () => {
    await mount();
    await type('ct-sales', '1000000');
    await type('ct-purchases', '4000000');
    expect(container.querySelector('[data-ct-standard-payable]')?.textContent).toBe(`還付の見込み（本則課税）: ${yen.format(300_000)}`);
    expect(tile('standard')).toContain('仕入超過 → 還付見込み');
  });

  it('内訳は、入れる欄のすぐ下・方式の枠より前に在る', async () => {
    await mount();
    const inputs = container.querySelector('[data-ct-standard-inputs]')!;
    const box = container.querySelector('[data-ct-standard-breakdown]')!;
    const firstTile = container.querySelector('[data-ct-method="standard"]')!;
    expect(inputs.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(box.compareDocumentPosition(firstTile) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it('軽減 8% の仕入は 8% の税額で引く', async () => {
    await mount();
    await type('ct-sales', '10000000');
    await type('ct-purchases', '4000000');
    await type('ct-reduced-purchases', '4000000');
    expect(breakdown()).toContain(`仕入の消費税: ${yen.format(320_000)}`);
    expect(tile('standard')).toContain(yen.format(680_000));
  });

  it('免税売上 (輸出) は税額 0 で、課税売上割合を上げる', async () => {
    await mount();
    await type('ct-sales', '5000000');
    await type('ct-purchases', '4000000');
    await type('ct-exempt-sales', '5000000');
    expect(breakdown()).toContain('課税売上割合: 50.0%');
    await type('ct-export-sales', '10000000');
    // (500 万 + 1,000 万) ÷ 2,000 万 = 75%。
    expect(breakdown()).toContain('課税売上割合: 75.0%');
    expect(breakdown()).toContain(`売上の消費税: ${yen.format(500_000)}`);
  });

  it('★ くわしく計算した本則課税の額で「最有利」が決まる', async () => {
    await mount();
    await type('ct-sales', '20000000');
    await type('ct-purchases', '19000000');
    expect(tile('standard')).toContain(yen.format(100_000));
    expect(tile('standard')).toContain('· 最有利');
    // 仕入が全部インボイス無し・1 円も引けない → 本則 2,000,000。簡易 (サービス業 50%) = 1,000,000 が最有利へ。
    await type('ct-uninvoiced', '19000000');
    await choose('ct-uninvoiced-rate', 'none');
    expect(tile('standard')).toContain(yen.format(2_000_000));
    expect(tile('standard')).not.toContain('· 最有利');
    expect(tile('simplified')).toContain('· 最有利');
    expect(container.textContent).toContain('消費税は最有利方式（簡易課税）で合算');
  });

  it('「うち」の額が合計を超えたら、止めたことを言う', async () => {
    await mount();
    await type('ct-sales', '10000000');
    await type('ct-purchases', '4000000');
    await type('ct-reduced-sales', '20000000');
    const issues = container.querySelector('[data-ct-standard-issues]');
    expect(issues?.getAttribute('role')).toBe('alert');
    expect(issues?.textContent).toContain('軽減 8% の売上が課税売上高を超えています。課税売上高と同じ額として計算しています。');
    // 止めた額 (全部が軽減 8%) で計算している。
    expect(breakdown()).toContain(`売上の消費税: ${yen.format(800_000)}`);
  });

  it('読めない値は欄の下で指摘し、0 円として計算する', async () => {
    await mount();
    await type('ct-sales', '10000000');
    await type('ct-purchases', '4000000');
    await type('ct-exempt-sales', '1億');
    expect(container.querySelector('[data-ctax-issue="非課税売上"]')).not.toBeNull();
    expect(breakdown()).toContain('課税売上割合: 100.0%');
  });

  it('注記は「未考慮」と言わなくなり、概算の前提を言う', async () => {
    await mount();
    const text = container.textContent ?? '';
    expect(text).toContain('本則課税は「本則課税をくわしく計算する」に入れた額を反映します');
    expect(text).toContain('同じ割合で含まれるものとして概算します');
    // 直す前の注記 (標本: 2026-12-17 までの文面そのもの) は消えている。
    const OLD = '軽減税率 8% の売上・仕入は未考慮。';
    expect('…2割特例…軽減税率 8% の売上・仕入は未考慮。本則課税は…'.includes(OLD)).toBe(true);
    expect(text.includes(OLD)).toBe(false);
  });
});

describe('消費税の概算: 入力をこの端末に残す (2026-12-18)', () => {
  async function remount(): Promise<void> {
    await act(async () => {
      root!.unmount();
    });
    root = null;
    await mount();
  }

  it('開いただけでは保存領域へ書かない', async () => {
    await mount();
    expect(localStorage.getItem(CONSUMPTION_INPUTS_KEY)).toBeNull();
  });

  it('打った値と選んだ方式は、開き直しても残る', async () => {
    await mount();
    await type('ct-sales', '10000000');
    await type('ct-purchases', '4000000');
    await type('ct-exempt-sales', '10000000');
    await choose('ct-credit-method', 'itemized');
    await remount();
    expect(field<HTMLInputElement>('ct-sales').value).toBe('10000000');
    expect(field<HTMLInputElement>('ct-exempt-sales').value).toBe('10000000');
    expect(field<HTMLSelectElement>('ct-credit-method').value).toBe('itemized');
    expect(tile('standard')).toContain('個別対応方式');
  });

  it('「入力を消す」で空欄へ戻り、開き直しても空欄', async () => {
    await mount();
    await type('ct-sales', '10000000');
    const clear = container.querySelector<HTMLButtonElement>('[data-ct-clear]');
    expect(clear?.textContent).toContain('入力を消す');
    await act(async () => {
      clear!.click();
    });
    expect(field<HTMLInputElement>('ct-sales').value).toBe('');
    await remount();
    expect(field<HTMLInputElement>('ct-sales').value).toBe('');
    expect(field<HTMLSelectElement>('ct-credit-method').value).toBe('proportional');
  });
  it('法人税の欄 (資本金・従業員数・繰越欠損金) も開き直して残る (2026-12-19)', async () => {
    await mount();
    await type('ctax-capital', '50000000');
    await type('ctax-employees', '12');
    await type('ctax-carryforward', '3000000');
    await remount();
    expect(field<HTMLInputElement>('ctax-capital').value).toBe('50000000');
    expect(field<HTMLInputElement>('ctax-employees').value).toBe('12');
    expect(field<HTMLInputElement>('ctax-carryforward').value).toBe('3000000');
  });

  it('★ 「入力を消す」は節ごと —— 法人税の欄を消しても消費税の欄は残り、その逆も', async () => {
    await mount();
    await type('ctax-capital', '50000000');
    await type('ct-sales', '10000000');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-corp-clear]')!.click();
    });
    expect(field<HTMLInputElement>('ctax-capital').value).toBe('');
    await remount();
    expect(field<HTMLInputElement>('ctax-capital').value).toBe('');
    expect(field<HTMLInputElement>('ct-sales').value).toBe('10000000');
    await type('ctax-capital', '20000000');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-ct-clear]')!.click();
    });
    await remount();
    expect(field<HTMLInputElement>('ct-sales').value).toBe('');
    expect(field<HTMLInputElement>('ctax-capital').value).toBe('20000000');
  });
});
