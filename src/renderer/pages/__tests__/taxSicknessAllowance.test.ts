/** @vitest-environment jsdom */
/**
 * **税務ページの ⑯ 傷病手当金** (2026-12-19 · 利用者の依頼「傷病手当てもたして」)。
 *
 * 見る物 (実物の画面を描いて打つ):
 *   - 既定 (月給 30 万・30 日休む) は 1 日 6,667 円 × 27 日 = 180,009 円
 *   - 休んだ日の給与は差だけが出る
 *   - 加入 12 か月未満は 32 万円と比べて低いほう
 *   - 日数が読めなければ計算せずに理由を言う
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
const section = (): string => container.querySelector('[data-tax-sick]')?.textContent ?? '';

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
  await waitForText(text, '⑯ 傷病手当金の試算');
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

/** ⑯ の中の `<Stat label=…>` の値。 */
function stat(label: string): string {
  const scope = container.querySelector('[data-tax-sick]');
  if (!scope) throw new Error('⑯ の結果が無い');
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

describe('税務ページ ⑯ 傷病手当金', () => {
  it('既定 (月給 30 万・30 日休む) は 1 日 6,667 円 × 27 日 = 180,009 円', async () => {
    await mount();
    expect(stat('標準報酬日額')).toBe(jpy(10_000));
    expect(stat('1 日あたりの支給額')).toBe(jpy(6_667));
    expect(stat('支給する日数')).toBe('27 日');
    expect(stat('傷病手当金 (合計)')).toBe(jpy(180_009));
    expect(section()).toContain(`標準報酬月額 ${jpy(300_000)}`);
  });

  it('月給は健康保険の等級表に当てる (月給 33 万 → 標準報酬月額 34 万)', async () => {
    await mount();
    await type('休む前の月給 (報酬月額・円)', '330000');
    // 340,000 / 30 = 11,333.3… → 11,330 → 7,553.3… → 7,553
    await waitForText(section, `標準報酬月額 ${jpy(340_000)}`);
    expect(stat('1 日あたりの支給額')).toBe(jpy(7_553));
  });

  it('休んだ日に給与が出ていれば差だけが出る', async () => {
    await mount();
    await type('休んだ日に出た給与 (1 日・円)', '2000');
    await waitForText(section, jpy(4_667 * 27));
    expect(stat('1 日あたりの支給額')).toBe(jpy(4_667));
  });

  it('加入 12 か月未満は 32 万円と比べて低いほう (月給 50 万)', async () => {
    await mount();
    await type('休む前の月給 (報酬月額・円)', '500000');
    const box = Array.from(container.querySelectorAll('label'))
      .find((l) => (l.textContent ?? '').includes('加入して 12 か月未満'))
      ?.querySelector('input');
    if (!box) throw new Error('加入 12 か月未満の印が無い');
    await act(async () => {
      box.click();
    });
    // 320,000 / 30 → 10,670 → 7,113
    await waitForText(section, `標準報酬月額 ${jpy(320_000)}`);
    expect(stat('1 日あたりの支給額')).toBe(jpy(7_113));
  });

  it('日数が整数でなければ計算せずに理由を言う', async () => {
    await mount();
    await type('連続して休んだ日数 (日)', '2.5');
    await waitForText(text, '休んだ日数は 0 から 548 の整数で入力してください。');
    expect(container.querySelector('[data-tax-sick-refused]')?.textContent).toContain('傷病手当金は計算していません');
    expect(container.querySelector('[data-tax-sick]')).toBeNull();
  });

  it('★ 通算 1 年 6 か月の上限: 支給開始日と受けた日数で、残りの日数だけ出す (2026-12-21)', async () => {
    await mount();
    expect(container.querySelector('[data-tax-sick-limit]')?.textContent).toContain('支給開始日を入れると');
    await type('支給開始日 (休んで 4 日目・任意)', '2022-03-04');
    await type('同じ病気・けがですでに受けた日数 (日)', '540');
    // 上限 549 日・残り 9 日 → 27 日のうち 9 日だけ
    await waitForText(section, '残りは 9 日です');
    expect(section()).toContain('上限は 549 日です');
    expect(section()).toContain('上限を超える 18 日分は支給されません');
    expect(stat('支給する日数')).toBe('9 日');
    expect(stat('傷病手当金 (合計)')).toBe(jpy(6_667 * 9));
  });

  it('対照: 受けた日数が上限を超えていれば計算せずに理由を言う', async () => {
    await mount();
    await type('支給開始日 (休んで 4 日目・任意)', '2022-03-04');
    await type('同じ病気・けがですでに受けた日数 (日)', '550');
    await waitForText(text, '1 年 6 か月の上限 549 日を超えています');
    expect(container.querySelector('[data-tax-sick]')).toBeNull();
  });

  it('★ 健康保険組合の上乗せ: 率を入れたときだけ計算し、法定の合計は変えない (2026-12-22)', async () => {
    await mount();
    const box = () => container.querySelector('[data-tax-sick-topup]');
    const LABEL = '健康保険組合の上乗せ: 合わせて標準報酬日額の何 % (任意)';
    expect(box()).toBeNull();
    await type(LABEL, '85');
    await waitForText(section, '上乗せ込みの合計');
    expect(stat('組合の上乗せ (1 日)')).toBe(jpy(1_833));
    expect(stat('組合の上乗せ (合計)')).toBe(jpy(1_833 * 27));
    expect(stat('傷病手当金 (合計)')).toBe(jpy(6_667 * 27));
    expect(stat('上乗せ込みの合計')).toBe(jpy(8_500 * 27));
    expect(box()?.textContent).toContain('組合ごとに違います');
    expect(box()?.textContent).not.toContain('上回る分がありません');
    await type(LABEL, '60');
    await waitForText(section, '上回る分がありません');
    expect(stat('上乗せ込みの合計')).toBe(jpy(6_667 * 27));
    for (const bad of ['0', '101', 'abc']) {
      await type(LABEL, bad);
      await waitForText(text, '0 より大きく 100 以下で入力してください');
      expect(container.querySelector('[data-tax-sick]')).toBeNull();
    }
  });
});
