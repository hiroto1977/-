/** @vitest-environment jsdom */
/** 決算ごとの財務指標の表 (2027-01-01)。実物の保管層へ入れて、実物の部品を描く。 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RecordIndicators } from '../RecordIndicators';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { BALANCE_SHEET_COLLECTION } from '../../data/balanceSheet';
import { KPI_ACTUALS_COLLECTION } from '../../data/kpiActuals';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const q = (sel: string) => container.querySelector<HTMLElement>(sel);
const heads = () => [...container.querySelectorAll('thead th')].map((e) => e.textContent);
const sheet = (asOf: string, over: Record<string, unknown> = {}) => ({ asOf, currentAssets: 600, fixedAssets: 400, currentLiabilities: 200, fixedLiabilities: 300, netIncome: 90, ...over });
const draw = () => act(async () => root.render(createElement(RecordIndicators)));

it('貸借対照表が無ければ入れ方を言い、基準日の無い控えは数える', async () => {
  await getRecordStore().insert(BALANCE_SHEET_COLLECTION, sheet(''));
  await draw();
  await settleUntil(() => q('[data-record-indicators-skipped]') !== null, '控えが届く');
  expect(q('[data-record-indicators-waiting]')!.textContent).toContain('基準日を付けて');
  expect(q('[data-record-indicators-skipped]')!.textContent).toContain('1 件は、入れていません');
  expect(q('table')).toBeNull();
});

it('決算が 4 つ以上なら、見る決算を選んで 10 年前までさかのぼれる', async () => {
  const store = getRecordStore();
  for (let y = 2016; y <= 2026; y += 1) await store.insert(BALANCE_SHEET_COLLECTION, sheet(`${y}-03-31`));
  for (let m = 1; m <= 12; m += 1) {
    await store.insert(KPI_ACTUALS_COLLECTION, { period: `${m < 4 ? 2026 : 2025}-${String(m).padStart(2, '0')}`, unit: '店', revenue: 100, cogs: 40, advertising: 5, sga: 35, depreciation: 5, laborCost: 20 });
  }
  await draw();
  await settleUntil(() => q('[data-fund-indicator="operatingMargin"]')?.textContent?.includes('15%') === true, '実績が届く');
  expect(heads()).toEqual(['指標', '2024-03-31', '2025-03-31', '2026-03-31']);
  // 図: レーダーは表の両端の決算を重ね、折れ線は 10 の決算をつなぐ。
  expect(q('[data-indicator-chart="radar"] figcaption')!.textContent).toBe('2024-03-31と2026-03-31の点数 (外側ほど良い)');
  expect(q('[data-indicator-changes]')!.textContent).toBe('点数が同じ: 5 種類どちらかで点数が出ないので、比べていません: 借入金月商倍率・債務償還年数・営業利益率・経常利益率・当期純利益率・労働分配率・償却前営業利益率・売上債権回転率・棚卸資産回転率・現金化日数');
  expect(container.querySelectorAll('[data-indicator-chart="line"] circle')).toHaveLength(10);
  expect([...container.querySelectorAll('[data-chart-x-label]')].map((e) => e.textContent).filter((t) => t !== '')).toEqual(['2017-03-31', '2026-03-31']);
  expect(q('[data-indicator-average-note]')!.textContent).toContain('違います');
  const trend = q('[aria-label="折れ線で見る指標"]') as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(trend, 'operatingMargin');
    trend.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(q('[data-indicator-chart="line"] figcaption')!.textContent).toBe('営業利益率の移り変わり');
  expect(container.querySelectorAll('[data-indicator-chart="line"] circle')).toHaveLength(1);
  expect(q('[data-indicator-average-note]')).toBeNull();
  const select = q('[aria-label="財務指標を見る決算"]') as HTMLSelectElement;
  expect(select.options).toHaveLength(11);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, '2018-03');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(heads()).toEqual(['指標', '2016-03-31', '2017-03-31', '2018-03-31']);
  expect(container.querySelectorAll('[data-fund-indicator]')).toHaveLength(15);
});

it('決算が 3 つまでなら、選ぶ欄は出さない', async () => {
  await getRecordStore().insert(BALANCE_SHEET_COLLECTION, sheet('2026-03-31'));
  await draw();
  await settleUntil(() => q('table') !== null, '表が出る');
  expect(q('select')).toBeNull();
  expect(q('[data-indicator-charts]')).toBeNull();
  expect(q('[data-fund-indicator-notes]')!.textContent).toContain('実績が 0 か月分');
});
