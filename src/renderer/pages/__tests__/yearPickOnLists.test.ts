/** @vitest-environment jsdom */
/**
 * 一覧の「見る年」(2026-12-31 · 利用者の依頼「全ての記録を現在～過去10年分迄遡れる様にして」)。
 *
 * 日付のある記録の一覧を持つ画面に、実物の保管層で 10 年前と今年の記録を 1 件ずつ入れて描き、
 * 年を選ぶとその年の行だけが残ること・「全部の年」で戻ること・記録の無い年でも「まだ記録がありません」と
 * 言わないことを、画面ごとに見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { A8netPage } from '../A8netPage';
import { ClaimsPage } from '../ClaimsPage';
import { DailyChecksPage } from '../DailyChecksPage';
import { FoodPage } from '../FoodPage';
import { KpiPage } from '../KpiPage';
import { ProjectsPage } from '../ProjectsPage';
import { SalesPage } from '../SalesPage';
import { WatchPage } from '../WatchPage';
import { SAMPLES } from '../../data/__tests__/collectionSamples';
import { getRecordStore } from '../../data/store';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { _resetNavigationIntentForTests } from '../../navigate';
import { installPageRenderGlobals } from '../../__tests__/pageRenderHarness';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement } from '../../__tests__/jsdomWait';
import { localIsoDate } from '../../../shared/localDate';

const THIS_YEAR = Number(localIsoDate().slice(0, 4));
const OLD_YEAR = THIS_YEAR - 10;

/** 一覧を持つ画面: 名前・記録の種類・日付の欄・日付の綴り (年より後)。 */
const LISTS: readonly (readonly [label: string, page: () => ReactElement, collection: string, field: string, rest: string])[] = [
  ['販売記録', SalesPage, 'sales-entries', 'date', '-01-04'],
  ['実績', KpiPage, 'kpi-actuals', 'period', '-01'],
  ['予算', KpiPage, 'kpi-budgets', 'period', '-01'],
  ['貸借対照表', KpiPage, 'balance-sheet', 'asOf', '-01-04'],
  ['仕入れ', FoodPage, 'food-purchases', 'date', '-01-04'],
  ['衛生管理の記録', FoodPage, 'food-hygiene-logs', 'date', '-01-04'],
  ['点検の記録', DailyChecksPage, 'daily-check-logs', 'date', '-01-04'],
  ['成果', A8netPage, 'a8net-rewards', 'month', '-01'],
  ['記録した週', WatchPage, 'watch-weekly', 'week', '-01-04'],
  ['苦情の記録', ClaimsPage, 'claim-cases', 'receivedAt', '-01-04'],
  ['使ったお金', ProjectsPage, 'project-costs', 'date', '-01-04'],
];

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  installPageRenderGlobals((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  _resetNavigationIntentForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
  vi.restoreAllMocks();
});

const picker = (label: string): HTMLSelectElement | null => container.querySelector<HTMLSelectElement>(`select[aria-label="${label}を見る年"]`);
/** 「見る年」より後ろに並ぶ物 (= 一覧) の字。 */
function listText(label: string): string {
  let out = '';
  for (let el = picker(label)!.closest('label')!.nextElementSibling; el !== null; el = el.nextElementSibling) out += `${el.textContent ?? ''}\n`;
  return out;
}
async function pick(label: string, value: string): Promise<void> {
  await act(async () => {
    const el = picker(label)!;
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function open(label: string, page: () => ReactElement, collection: string, field: string, dates: readonly string[]): Promise<void> {
  const store = getRecordStore();
  for (const d of dates) await store.insert(collection, { ...SAMPLES[collection]!.good, [field]: d });
  if (collection === 'project-costs') await store.insert('projects', SAMPLES['projects']!.good);
  root = createRoot(container);
  await act(async () => root!.render(createElement(page)));
  if (collection === 'project-costs') {
    const btn = await waitForElement(() => container.querySelector<HTMLButtonElement>('button[aria-label$="を開く"]'), 'プロジェクトを開くボタン');
    await act(async () => btn.click());
  }
  await waitForElement(() => picker(label), `「${label}」の見る年`);
}

describe('一覧の「見る年」', () => {
  it.each(LISTS)('%s: 10 年前の年を選ぶと、その年の記録だけが並ぶ', async (label, page, collection, field, rest) => {
    const [old, now] = [`${OLD_YEAR}${rest}`, `${THIS_YEAR}${rest}`];
    await open(label, page, collection, field, [old, now]);
    expect(listText(label)).toContain(old);
    expect(listText(label)).toContain(now);
    await pick(label, String(OLD_YEAR));
    expect(listText(label)).toContain(old);
    expect(listText(label)).not.toContain(now);
    // 記録の無い年も選べる。行は 0 件で、「まだ記録がありません」とは言わない (ほかの年に記録がある)。
    await pick(label, String(OLD_YEAR + 1));
    expect(listText(label)).not.toContain(old);
    expect(listText(label)).not.toContain(now);
    expect(listText(label)).not.toContain('まだ記録');
    await pick(label, '');
    expect(listText(label)).toContain(old);
    expect(listText(label)).toContain(now);
  });

  it('仕入れの月の合計: 選ぶ前は新しい 3 か月、年を選ぶとその年の月が全部出る', async () => {
    await open('仕入れ', FoodPage, 'food-purchases', 'date', [...[1, 2, 3, 4, 5].map((m) => `${OLD_YEAR}-0${m}-10`), ...[1, 2].map((m) => `${THIS_YEAR}-0${m}-10`)]);
    const months = (): (string | null)[] => Array.from(container.querySelectorAll('[data-food-purchase-month]')).map((e) => e.getAttribute('data-food-purchase-month'));
    expect(months()).toEqual([`${THIS_YEAR}-02`, `${THIS_YEAR}-01`, `${OLD_YEAR}-05`]);
    await pick('仕入れ', String(OLD_YEAR));
    expect(months()).toEqual([5, 4, 3, 2, 1].map((m) => `${OLD_YEAR}-0${m}`));
  });
});
