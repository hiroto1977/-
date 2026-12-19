/** @vitest-environment jsdom */
/**
 * **税務ページの消費税 (⑩ / ⑩-3) で、軽減 8% の仕入とインボイスの無い仕入を数える** (2026-12-18)。
 *
 * ⑩ の本則課税は「課税仕入 × 10%」を全額引く概算で、⑩-3 の注記は 2026-12-18 まで
 * 「免税事業者等からの仕入は経過措置の割合しか控除できません。この試算はその区別をしていません」と
 * 書くだけだった。経営サマリーの消費税の概算 (同じ日) と同じ欄を足し、同じ共有の計算を通す。
 *
 * 見る物 (実物の画面を描いて打つ):
 *   - 何も足さなければ、本則課税の額は今までどおり (全額控除・仕入はすべて 10%)
 *   - 軽減 8% の仕入は 8% で引く
 *   - インボイスの無い仕入は、選んだ割合だけ引き、引けない額を画面が名乗る
 *   - ⑩-3 の 2 方式の控除額にも、同じ割合で効く
 *   - 「うち」の額が合計を超えたら、止めたことを言う
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TaxPage } from '../TaxPage';
import { _resetRecordStoreForTests } from '../../data/store';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { NO_INVOICE_CREDIT_KEY } from '../../data/standardTaxCard';
import { CONSUMPTION_INPUTS_KEY } from '../../data/consumptionInputs';
import { jpy } from '../../../shared/formatters';
import { waitForText } from '../../__tests__/jsdomWait';

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0-web'),
    listConfigured: () => Promise.resolve([]),
    fetchSnapshot: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    invoke: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    openExternal: () => Promise.resolve(),
    oauthSupported: () => Promise.resolve(false),
    setToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
  };
});

let container: HTMLDivElement;
let root: Root | null = null;

const text = (): string => container.textContent ?? '';

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(TaxPage));
  });
  await waitForText(text, '最も納付が少ない方式');
}

function byId<T extends HTMLElement>(id: string): T {
  const el = container.querySelector<T>(`#${id}`);
  if (!el) throw new Error(`欄が見つからない: #${id}`);
  return el;
}

/** ラベルの文で入力欄を引く (⑩-3 の欄は id を持たない)。 */
function byLabel(label: string): HTMLInputElement {
  const found = Array.from(container.querySelectorAll('label')).find((l) => (l.firstChild?.textContent ?? '').trim() === label);
  const input = found?.querySelector('input');
  if (!input) throw new Error(`欄が見つからない: ${label}`);
  return input;
}

async function type(el: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function choose(id: string, value: string): Promise<void> {
  const el = byId<HTMLSelectElement>(id);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** `<Stat label=…>` の値。同じ札が 2 つ在れば落とす (取り違えない)。 */
function stat(label: string): string {
  const hits = Array.from(container.querySelectorAll('div')).filter(
    (d) => d.children.length === 2 && d.children[0]!.textContent === label,
  );
  if (hits.length !== 1) throw new Error(`札「${label}」が ${hits.length} 個`);
  return hits[0]!.children[1]!.textContent ?? '';
}

const breakdown = (): string => container.querySelector('[data-tax-ct-standard-breakdown]')?.textContent ?? '';

beforeEach(async () => {
  // インボイスの無い仕入で引ける割合の既定は「今日の段」(70% の段)。
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 18, 12, 0, 0));
  _resetRecordStoreForTests();
  _resetCollectionSubscribersForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('business-hub-data');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  vi.useRealTimers();
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  document.body.removeChild(container);
});

describe('税務ページ ⑩: 本則課税の軽減 8% の仕入とインボイスの無い仕入', () => {
  it('対照: 何も足さなければ今までどおり (売上 800 万 × 10% − 仕入 300 万 × 10%)', async () => {
    await mount();
    expect(stat('本則課税')).toBe(jpy(500_000));
    expect(breakdown()).toContain(`売上の消費税 ${jpy(800_000)}`);
    expect(breakdown()).toContain(`引ける仕入の消費税 ${jpy(300_000)}`);
    expect(container.querySelector('[data-tax-ct-uninvoiced-lost]')).toBeNull();
    expect(container.querySelector('[data-tax-ct-issues]')).toBeNull();
  });

  it('軽減 8% の仕入は 8% で引く (仕入 300 万のうち 100 万)', async () => {
    await mount();
    await type(byId('tax-ct-reduced-purchases'), '1000000');
    // 200 万 × 10% + 100 万 × 8% = 280,000。
    expect(stat('本則課税')).toBe(jpy(520_000));
  });

  it('インボイスの無い仕入は、既定 (今日の段 70%) の割合だけ引き、引けない額を名乗る', async () => {
    await mount();
    await type(byId('tax-ct-uninvoiced'), '1000000');
    // 100 万 × 10% × (1 − 70%) = 30,000 を引けない。
    expect(stat('本則課税')).toBe(jpy(530_000));
    const lost = container.querySelector('[data-tax-ct-uninvoiced-lost]')?.textContent ?? '';
    expect(lost).toContain(jpy(30_000));
    expect(lost).toContain('引ける割合 70%');
  });

  it('割合を「経過措置の終了後 (0%)」にすると、無い分は 1 円も引かない', async () => {
    await mount();
    await type(byId('tax-ct-uninvoiced'), '1000000');
    await choose('tax-ct-uninvoiced-rate', NO_INVOICE_CREDIT_KEY);
    expect(stat('本則課税')).toBe(jpy(600_000));
    expect(container.querySelector('[data-tax-ct-uninvoiced-lost]')?.textContent ?? '').toContain(jpy(100_000));
  });

  it('「うち」の額が課税仕入を超えたら、止めたことを言う', async () => {
    await mount();
    await type(byId('tax-ct-uninvoiced'), '9000000');
    const issues = container.querySelector('[data-tax-ct-issues]');
    expect(issues?.getAttribute('role')).toBe('alert');
    expect(issues?.textContent ?? '').toContain('インボイスの無い仕入が課税仕入高を超えています');
  });
});

describe('税務ページ ⑩-3: 2 方式の控除額にも同じ割合で効く', () => {
  it('対照: 何も足さなければ今までどおり', async () => {
    await mount();
    // 課税売上割合 80% (課税 800 万 ÷ 総 1,000 万)。仕入 200 万 / 60 万 / 40 万。
    // 個別対応 = 200,000 + 40,000 × 80% = 232,000 / 一括比例 = 300,000 × 80% = 240,000。
    expect(stat('個別対応方式 — 控除税額')).toBe(jpy(232_000));
    expect(stat('一括比例配分方式 — 控除税額')).toBe(jpy(240_000));
    expect(text()).not.toContain('この試算はその区別をしていません');
  });

  it('⑩ の課税仕入の半分がインボイスの無い仕入 (引ける割合 0%) なら、3 区分の半分ずつを引かない', async () => {
    await mount();
    await type(byId('tax-ct-uninvoiced'), '1500000');
    await choose('tax-ct-uninvoiced-rate', NO_INVOICE_CREDIT_KEY);
    expect(stat('個別対応方式 — 控除税額')).toBe(jpy(116_000));
    expect(stat('一括比例配分方式 — 控除税額')).toBe(jpy(120_000));
    // 納付税額も同じ控除額から出る (売上の税 800,000)。
    expect(stat('個別対応方式 — 納付税額')).toBe(jpy(684_000));
    expect(stat('一括比例配分方式 — 納付税額')).toBe(jpy(680_000));
  });

  it('割合は ⑩ の課税仕入に対して取り、⑩-3 の合計へ移す (合計が違っても割合は同じ)', async () => {
    await mount();
    await type(byId('tax-ct-uninvoiced'), '1500000');
    await choose('tax-ct-uninvoiced-rate', NO_INVOICE_CREDIT_KEY);
    // ⑩-3 の課税売上用を 200 万 → 600 万 (合計 700 万)。無い分は 700 万 × 50% として数える。
    await type(byLabel('課税売上にのみ要する仕入 (円)'), '6000000');
    // 一括比例: 700 万 × 10% × 80% × (1 − 50%) = 280,000。
    expect(stat('一括比例配分方式 — 控除税額')).toBe(jpy(280_000));
  });
});

describe('税務ページ ⑩: 入力をこの端末に残す (2026-12-18)', () => {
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

  it('打った値と選んだ割合は、開き直しても残る', async () => {
    await mount();
    await type(byId('tax-ct-uninvoiced'), '1000000');
    await choose('tax-ct-uninvoiced-rate', NO_INVOICE_CREDIT_KEY);
    await type(byLabel('非課税売上 (税抜・年・円)'), '0');
    await remount();
    expect(byId<HTMLInputElement>('tax-ct-uninvoiced').value).toBe('1000000');
    expect(byId<HTMLSelectElement>('tax-ct-uninvoiced-rate').value).toBe(NO_INVOICE_CREDIT_KEY);
    expect(byLabel('非課税売上 (税抜・年・円)').value).toBe('0');
    expect(stat('本則課税')).toBe(jpy(600_000));
  });

  it('「入力を消す」で見本の値へ戻り、開き直しても見本の値', async () => {
    await mount();
    await type(byId('tax-ct-uninvoiced'), '1000000');
    const clear = container.querySelector<HTMLButtonElement>('[data-tax-ct-clear]');
    expect(clear?.textContent).toContain('入力を消す');
    await act(async () => {
      clear!.click();
    });
    expect(byId<HTMLInputElement>('tax-ct-uninvoiced').value).toBe('0');
    expect(stat('本則課税')).toBe(jpy(500_000));
    await remount();
    expect(byId<HTMLInputElement>('tax-ct-uninvoiced').value).toBe('0');
    expect(stat('本則課税')).toBe(jpy(500_000));
  });

  it('保存領域へ書けなければ、⚠️ で理由を言う', async () => {
    await mount();
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    try {
      await type(byId('tax-ct-uninvoiced'), '1000000');
      const note = container.querySelector('[data-tax-ct-save-note]');
      expect(note?.getAttribute('role')).toBe('alert');
      expect(note?.textContent ?? '').not.toBe('');
    } finally {
      spy.mockRestore();
    }
  });
});
