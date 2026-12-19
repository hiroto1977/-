/** @vitest-environment jsdom */
/**
 * **税務ページの ⑮ 社会保険料・厚生年金** (2026-12-19 · 利用者の依頼「社会保険料と厚生年金も入れて」)。
 *
 * ⑬ 国民健康保険・⑭ 国民年金 (自営業) の隣に、会社員・役員の社会保険料を本人負担と会社負担に分けて置いた。
 *
 * 見る物 (実物の画面を描いて打つ):
 *   - 既定 (月給 30 万・賞与なし) は手の計算と一致する
 *   - 賞与・40〜64 歳・役員の印が計算へ届く
 *   - 賞与の回数が 0〜12 の整数でなければ計算せずに理由を言う
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TaxPage } from '../TaxPage';
import { _resetRecordStoreForTests } from '../../data/store';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { jpy } from '../../../shared/formatters';
import { waitForText } from '../../__tests__/jsdomWait';
import { annualSocialInsuranceSplit } from '../../../shared/payroll';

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
const section = (): string => container.querySelector('[data-tax-si]')?.textContent ?? '';

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(TaxPage));
  });
  const tab = container.querySelector<HTMLButtonElement>('[data-tax-view="other-income"]');
  if (!tab) throw new Error('「退職金・譲渡・年金ほか」の面のボタンが無い');
  await act(async () => {
    tab.click();
  });
  await waitForText(text, '⑮ 社会保険料・厚生年金の試算');
}

function byLabel(label: string): HTMLInputElement {
  const found = Array.from(container.querySelectorAll('label')).find((l) => (l.textContent ?? '').trim() === label);
  const input = found?.querySelector('input');
  if (!input) throw new Error(`欄が見つからない: ${label}`);
  return input;
}

async function type(label: string, value: string): Promise<void> {
  const el = byLabel(label);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** ⑮ の中の `<Stat label=…>` の値。 */
function stat(label: string): string {
  const scope = container.querySelector('[data-tax-si]');
  if (!scope) throw new Error('⑮ の結果が無い');
  const hits = Array.from(scope.querySelectorAll('div')).filter(
    (d) => d.children.length === 2 && d.children[0]!.textContent === label,
  );
  if (hits.length !== 1) throw new Error(`札「${label}」が ${hits.length} 個`);
  return hits[0]!.children[1]!.textContent ?? '';
}

beforeEach(async () => {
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
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container.remove();
});

function row(label: string): [string, string] {
  const tr = container.querySelector(`[data-tax-si-row="${label}"]`);
  if (!tr) throw new Error(`行「${label}」が無い`);
  const cells = Array.from(tr.querySelectorAll('td')).map((td) => td.textContent ?? '');
  return [cells[1]!, cells[2]!];
}

async function tick(labelPart: string): Promise<void> {
  const box = Array.from(container.querySelectorAll('label'))
    .find((l) => (l.textContent ?? '').includes(labelPart))
    ?.querySelector('input');
  if (!box) throw new Error(`印が無い: ${labelPart}`);
  await act(async () => {
    box.click();
  });
}

async function choose(labelPart: string, value: string): Promise<void> {
  const label = Array.from(container.querySelectorAll('label')).find((l) => (l.textContent ?? '').startsWith(labelPart));
  const el = label?.querySelector('select');
  if (!el) throw new Error(`選ぶ欄が無い: ${labelPart}`);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('税務ページ ⑮ 社会保険料・厚生年金', () => {
  it('既定 (月給 30 万・賞与なし・40 歳未満) は手の計算と一致する', async () => {
    await mount();
    expect(stat('厚生年金保険料 (本人+会社)')).toBe(jpy(658_800));
    expect(stat('本人負担 (年額)')).toBe(jpy(531_540));
    expect(stat('会社負担 (年額)')).toBe(jpy(567_972));
    expect(stat('社会保険料の合計 (年額)')).toBe(jpy(1_099_512));
    expect(row('厚生年金')).toEqual([jpy(329_400), jpy(329_400)]);
    expect(row('健康保険')).toEqual([jpy(180_000), jpy(180_000)]);
    expect(row('雇用保険')).toEqual([jpy(18_000), jpy(30_600)]);
    expect(row('労災保険')).toEqual([jpy(0), jpy(10_800)]);
    expect(row('子ども・子育て拠出金')).toEqual([jpy(0), jpy(12_960)]);
    expect(row('合計')).toEqual([jpy(531_540), jpy(567_972)]);
  });

  it('賞与を入れると賞与の分も足される (月給 50 万・賞与 100 万 × 2 回)', async () => {
    await mount();
    await type('月給 (報酬月額・円)', '500000');
    await type('賞与 (1 回・円)', '1000000');
    await type('賞与の回数 (年・回)', '2');
    await waitForText(section, jpy(2_443_360));
    expect(stat('厚生年金保険料 (本人+会社)')).toBe(jpy(1_464_000));
    expect(row('健康保険')).toEqual([jpy(400_000), jpy(400_000)]);
  });

  it('40〜64 歳の印で健康保険に介護保険が上乗せされる', async () => {
    await mount();
    await tick('40〜64 歳 (介護保険)');
    await waitForText(section, '健康保険 (介護を含む)');
    expect(row('健康保険 (介護を含む)')).toEqual([jpy(209_160), jpy(209_160)]);
  });

  it('役員の印で雇用保険・労災保険・一般拠出金が 0 になる', async () => {
    await mount();
    await tick('役員 (雇用保険・労災保険なし)');
    const want = annualSocialInsuranceSplit({ monthly: 300_000, officer: true });
    await waitForText(section, jpy(want.total));
    expect(row('雇用保険')).toEqual([jpy(0), jpy(0)]);
    expect(row('労災保険')).toEqual([jpy(0), jpy(0)]);
    expect(row('一般拠出金 (石綿)')).toEqual([jpy(0), jpy(0)]);
    expect(stat('会社負担 (年額)')).toBe(jpy(526_500));
  });

  it('賞与の回数が 13 なら計算せずに理由を言う', async () => {
    await mount();
    await type('賞与の回数 (年・回)', '13');
    await waitForText(text, '賞与の回数は 0 から 12 の整数で入力してください。');
    expect(container.querySelector('[data-tax-si-refused]')?.textContent).toContain('保険料は計算していません');
    expect(container.querySelector('[data-tax-si]')).toBeNull();
  });

  it('労災保険の業種を選ぶと、その率で会社負担の労災保険料を計る (建築事業 1000 分の 9.5)', async () => {
    await mount();
    await choose('労災保険の業種', 'construction');
    // 3,600,000 × 9.5/1000 = 34,200
    await waitForText(section, jpy(34_200));
    expect(row('労災保険')).toEqual([jpy(0), jpy(34_200)]);
    expect(section()).toContain('労災保険 1000 分の 9.5');
  });

  it('その他を選ぶと率を入れられ、読めない率は計算せずに理由を言う', async () => {
    await mount();
    await choose('労災保険の業種', 'custom');
    await type('労災保険率 (1000 分の)', '12');
    // 3,600,000 × 12/1000 = 43,200
    await waitForText(section, jpy(43_200));
    expect(row('労災保険')).toEqual([jpy(0), jpy(43_200)]);
    await type('労災保険率 (1000 分の)', '101');
    await waitForText(text, '労災保険率は 0 以上 100 以下 (1000 分の) で入力してください。');
    expect(container.querySelector('[data-tax-si]')).toBeNull();
  });
});
