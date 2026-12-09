/** @vitest-environment jsdom */
/**
 * 経営サマリーの「月の締め」(2026-12-09) —— 実物の保管層へ入れて、実物の部品を描いて押す。
 *
 * 今日の日付は引数で渡す (壁時計に依らない)。締める月は「今日の 1 つ前の月」。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MonthClosePanel } from '../MonthClosePanel';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement } from '../../__tests__/jsdomWait';
import { onNavigate, takeNavigationIntent } from '../../navigate';
import { BALANCE_SHEET_COLLECTION } from '../../data/balanceSheet';
import { CLAIM_CASES_COLLECTION } from '../../data/claimCases';
import { ENCRYPTED_COPY_MARKER_KEY } from '../../data/encryptedCopy';
import { KPI_ACTUALS_COLLECTION } from '../../data/kpiActuals';
import { MONTH_CLOSE_SCOPE_NOTE } from '../../data/monthClose';
import { SALES_COLLECTION } from '../../data/sales';
import { SERVICES } from '../../services';

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0'),
    listConfigured: () => Promise.resolve([]),
  };
});

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

const TODAY = '2027-03-10';
const MONTH = '2027-02';

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(MonthClosePanel, { today: TODAY }));
  });
  await waitForElement(() => container.querySelector('[data-month-close]'), '「月の締め」が出る');
}

const kpi = (period: string, revenue: number, cogs: number) => ({ period, unit: '全社', revenue, cogs, advertising: 0, sga: 0, depreciation: 0 });
const sale = (date: string, amount: number) => ({ date, channel: 'shopify', amount, orders: 1 });
const labelOf = (id: string): string => SERVICES.find((s) => s.id === id)?.label ?? '';
const steps = (): string[] =>
  [...container.querySelectorAll('[data-close-step]')].map((e) => `${e.getAttribute('data-close-step')}:${e.getAttribute('data-close-done')}`);
const stepEl = (id: string): HTMLElement => {
  const el = container.querySelector<HTMLElement>(`[data-close-step="${id}"]`);
  if (el === null) throw new Error(`項目 ${id} が無い (出ているのは ${steps().join(', ')})`);
  return el;
};
/** 控えの目印を置く (端末の暦でその日の正午)。 */
const markCopy = (y: number, m: number, d: number): void => {
  localStorage.setItem(
    ENCRYPTED_COPY_MARKER_KEY,
    JSON.stringify({
      at: new Date(y, m - 1, d, 12).getTime(),
      count: 1,
      fingerprint: 'a'.repeat(64),
      filename: 'service-hub-copy-2027-03-02-encrypted.json',
    }),
  );
};

describe('★ 先月の記録が何も無い', () => {
  it('項目を並べず、締める物がまだ無いことを 1 文で述べる', async () => {
    await mount();
    expect(container.querySelector('[data-month-close]')?.getAttribute('data-month-close')).toBe('not-started');
    expect(container.textContent).toBe('2027-02 の売上の記録も KPI 実績もまだありません。どちらかを入れると、締めの進み具合がここに出ます。');
    expect(container.querySelectorAll('[data-close-step]')).toHaveLength(0);
  });

  it('他の月の記録だけでは始まらない', async () => {
    const store = getRecordStore();
    await store.insert(SALES_COLLECTION, sale('2027-03-01', 1000));
    await store.insert(KPI_ACTUALS_COLLECTION, kpi('2027-01', 1000, 0));
    await mount();
    expect(container.querySelector('[data-month-close]')?.getAttribute('data-month-close')).toBe('not-started');
  });
});

describe('★ 別々の画面の記録が 1 つの表に届く', () => {
  it('売上の記録だけ入れた月 —— 残りの項目を「まだ」として並べる', async () => {
    await getRecordStore().insert(SALES_COLLECTION, sale('2027-02-03', 1500));
    await mount();
    await waitForElement(() => container.querySelector('[data-close-step="sales"][data-close-done="true"]'), '売上の記録が届く');
    expect(container.querySelector('[data-month-close]')?.getAttribute('data-month-close')).toBe(MONTH);
    expect(steps()).toEqual(['sales:true', 'kpi:false', 'balance-sheet:false', 'claims:true', 'copy:false']);
    expect(container.querySelector('[data-month-close-status]')?.textContent).toBe('2027-02 は 5 項目のうち 2 項目が揃い、あと 3 項目です。');
    expect(stepEl('sales').textContent).toContain('揃った');
    expect(stepEl('sales').textContent).toContain('1 件・合計 ¥1,500');
    expect(stepEl('sales').querySelector('.badge')?.className).toBe('badge ok');
    expect(stepEl('kpi').textContent).toContain('まだ');
    expect(stepEl('kpi').querySelector('.badge')?.className).toBe('badge warn');
    expect(stepEl('copy').textContent).toContain('暗号化した控えをまだ 1 度も取っていません。');
    expect(container.textContent).toContain(MONTH_CLOSE_SCOPE_NOTE);
  });

  it('5 つの記録が全部揃うと、揃ったと述べる', async () => {
    const store = getRecordStore();
    await store.insert(SALES_COLLECTION, sale('2027-02-03', 1500));
    await store.insert(KPI_ACTUALS_COLLECTION, kpi(MONTH, 1500, 500));
    await store.insert(BALANCE_SHEET_COLLECTION, { asOf: '2027-02-28' });
    await store.insert(CLAIM_CASES_COLLECTION, { status: 'closed', level: 'normal', receivedAt: '2027-02-10' });
    markCopy(2027, 3, 2);
    await mount();
    await waitForElement(() => container.querySelector('[data-close-step="balance-sheet"][data-close-done="true"]'), '貸借対照表が届く');
    expect(steps()).toEqual(['sales:true', 'kpi:true', 'balance-sheet:true', 'claims:true', 'copy:true']);
    expect(container.querySelector('[data-month-close-status]')?.textContent).toBe('2027-02 は 5 項目すべて揃いました。');
    expect(stepEl('kpi').textContent).toContain('売上高 ¥1,500・売上総利益 ¥1,000');
    expect(stepEl('balance-sheet').textContent).toContain('基準日 2027-02-28');
    expect(stepEl('copy').textContent).toContain('最後の控え 2027-03-02');
  });

  it('終了していない苦情と、月の中に取った控えは「まだ」', async () => {
    const store = getRecordStore();
    await store.insert(KPI_ACTUALS_COLLECTION, kpi(MONTH, 1500, 500));
    await store.insert(CLAIM_CASES_COLLECTION, { status: 'open', level: 'normal', receivedAt: '2027-02-10' });
    markCopy(2027, 2, 20);
    await mount();
    await waitForElement(() => container.querySelector('[data-close-step="claims"][data-close-done="false"]'), '苦情の記録が届く');
    expect(steps()).toEqual(['sales:false', 'kpi:true', 'balance-sheet:false', 'claims:false', 'copy:false']);
    expect(stepEl('claims').textContent).toContain('この月までに受け付けた苦情が 1 件、終了になっていません。');
    expect(stepEl('copy').textContent).toContain('最後の控えは 2027-02-20 —— この月を締めた後の控えがありません。');
  });

  it('金額が数として読めない実績は数えない (読める行だけを渡す)', async () => {
    const store = getRecordStore();
    await store.insert(SALES_COLLECTION, sale('2027-02-03', 1500));
    await store.insert(KPI_ACTUALS_COLLECTION, { ...kpi(MONTH, 0, 0), revenue: '900000000' });
    await mount();
    await waitForElement(() => container.querySelector('[data-close-step="sales"][data-close-done="true"]'), '売上の記録が届く');
    expect(stepEl('kpi').getAttribute('data-close-done')).toBe('false');
  });
});

describe('★ ボタンは行き先の画面の名前を名乗り、押すとその画面へ移る', () => {
  it('設定は「暗号化した控え」の欄まで送り、他は画面だけ', async () => {
    await getRecordStore().insert(SALES_COLLECTION, sale('2027-02-03', 1500));
    await mount();
    await waitForElement(() => container.querySelector('[data-close-step="sales"]'), '項目が並ぶ');
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    const button = (id: string): HTMLButtonElement => stepEl(id).querySelector<HTMLButtonElement>('button')!;

    expect(button('sales').textContent).toBe(labelOf('sales'));
    expect(button('sales').getAttribute('data-close-open')).toBe('sales');
    expect(button('kpi').textContent).toBe(labelOf('kpi'));
    expect(button('balance-sheet').textContent).toBe(labelOf('kpi'));
    expect(button('claims').textContent).toBe(labelOf('claims'));
    expect(button('copy').textContent).toBe(labelOf('settings'));

    await act(async () => button('sales').click());
    expect(seen).toEqual(['sales']);
    expect(takeNavigationIntent('sales')).toBeNull();

    await act(async () => button('copy').click());
    expect(seen).toEqual(['sales', 'settings']);
    expect(takeNavigationIntent('settings')).toEqual({ view: 'encrypted-copy' });

    await act(async () => button('claims').click());
    expect(seen).toEqual(['sales', 'settings', 'claims']);
    off();
  });
});
