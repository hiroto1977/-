// @vitest-environment jsdom
/** 資金計画の財務指標の表に、いちばん新しい決算を並べる (2027-01-02)。実物の保管層へ入れて、実物の部品を描く。 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FundIndicators } from '../FundIndicators';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { BALANCE_SHEET_COLLECTION } from '../../data/balanceSheet';
import { KPI_ACTUALS_COLLECTION } from '../../data/kpiActuals';
import { FUND_PLAN_EXAMPLE, computeFundPlan } from '../../data/fundPlan';
import { DEFAULT_SCHEDULE_PARAMS } from '../../../shared/taxConsumptionSchedule';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil } from '../../__tests__/jsdomWait';

const RESULT = computeFundPlan(FUND_PLAN_EXAMPLE, {
  standard: 0.1, reduced: 0.08, schedule: DEFAULT_SCHEDULE_PARAMS, corporateInterimLine: 200_000, exemptionLine: 10_000_000, simplifiedLine: 50_000_000,
});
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
const cells = (key: string) => [...container.querySelectorAll(`[data-fund-indicator="${key}"] td`)].slice(1).map((e) => e.textContent);
const draw = () => act(async () => root.render(createElement(FundIndicators, { plan: FUND_PLAN_EXAMPLE, result: RESULT })));
const BOX = '[aria-label="いちばん新しい決算と並べる"]';

it('決算の記録が無ければ、入れ方を言い、並べる欄は出さない', async () => {
  await draw();
  expect(q('[data-fund-indicator-no-record]')!.textContent).toContain('貸借対照表を入れると');
  expect(q(BOX)).toBeNull();
  expect(heads()).toEqual(['指標', '1年目', '2年目', '3年目']);
});

it('選ぶと、いちばん新しい決算が左の列に入り、レーダーは決算と 3 年目を重ねる。外すと元の 3 列へ戻る', async () => {
  const sheet = (asOf: string, currentAssets: number) => ({ asOf, currentAssets, fixedAssets: 400, currentLiabilities: 200, fixedLiabilities: 300, netIncome: 90 });
  await getRecordStore().insert(BALANCE_SHEET_COLLECTION, sheet('2026-03-31', 600));
  await getRecordStore().insert(BALANCE_SHEET_COLLECTION, sheet('2025-03-31', 300));
  for (let m = 1; m <= 12; m += 1) {
    await getRecordStore().insert(KPI_ACTUALS_COLLECTION, { period: `${m < 4 ? 2026 : 2025}-${String(m).padStart(2, '0')}`, unit: '店', revenue: 100, cogs: 40, advertising: 5, sga: 35, depreciation: 5, laborCost: 20 });
  }
  await draw();
  await settleUntil(() => q(BOX) !== null, '決算が届く');
  expect(q('[data-fund-indicator-no-record]')).toBeNull();
  const planned = cells('equityRatio');
  const notes = q('[data-fund-indicator-notes]')!.textContent;
  expect(planned).toHaveLength(3);
  await act(async () => q(BOX)!.click());
  await settleUntil(() => cells('operatingMargin')[0]?.startsWith('15%') === true, '実績が届く');
  expect(heads()).toEqual(['指標', '直近の決算', '1年目', '2年目', '3年目']);
  // 自己資本 500 ÷ 総資産 1000 (古い方の決算なら 28.6%)。計画の 3 列はそのまま。
  expect(cells('equityRatio')).toEqual([expect.stringMatching(/^50%/), ...planned]);
  expect(container.querySelectorAll('[data-fund-indicator-average] td')).toHaveLength(5);
  expect(q('[data-indicator-chart="radar"] figcaption')!.textContent).toBe('直近の決算と3年目の点数 (外側ほど良い)');
  const joined = q('[data-fund-indicator-notes]')!.textContent!;
  expect(joined).toContain('いちばん新しい基準日 (2026-03-31) の記録です。計画は、この計画に入れた事業だけの数字です');
  expect(joined).toContain('売上債権・棚卸資産・仕入債務・有利子負債・経常利益が空なので');
  expect(joined.endsWith(notes!)).toBe(true);
  await act(async () => q(BOX)!.click());
  expect(heads()).toEqual(['指標', '1年目', '2年目', '3年目']);
  expect(q('[data-fund-indicator-notes]')!.textContent).toBe(notes);
});
