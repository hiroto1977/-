/** @vitest-environment jsdom */
/**
 * 可視化の「連携」の面を、自分の記録で描く (2026-12-30 · 利用者の依頼「後で様々な事業とも連携出来る様にして」)。
 *
 * 実物の保管層へ売上集計・KPI 実績の記録を入れて、実物の画面を描く。題材に「自分の記録」が出ること・
 * 図が記録の数字を描くこと・入れなかった記録を言うことを見る。期待値は `ownLinkedSources` から作る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ChartsPage } from '../ChartsPage';
import { CHART_DATASETS } from '../../data/chartFixtures';
import { linkedSummary } from '../../data/linkedCharts';
import { ownLinkedSources } from '../../data/linkedSources';
import { LINKED_PERIOD_KEY } from '../../data/linkedPeriodStore';
import { SALES_COLLECTION, type SalesEntry } from '../../data/sales';
import { KPI_ACTUALS_COLLECTION, type KpiActual } from '../../data/kpiActuals';
import { PROJECTS_COLLECTION, PROJECT_COSTS_COLLECTION } from '../../data/projects';
import { FUND_CYCLE_COLLECTION } from '../../data/fundCycle';
import { FUND_PLAN_COLLECTION, FUND_PLAN_EXAMPLE } from '../../data/fundPlan';
import { getRecordStore } from '../../data/store';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { _resetNavigationIntentForTests } from '../../navigate';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil, waitForElement } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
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
});

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(ChartsPage)));
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const all = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(sel));
const text = (sel: string): string => q(sel)?.textContent ?? '';
const picker = (): HTMLSelectElement => q('select[aria-label="データセット選択"]') as HTMLSelectElement;
const options = (): string[] => Array.from(picker().options).map((o) => o.textContent ?? '');
async function choose(value: string): Promise<void> {
  await act(async () => {
    picker().value = value;
    picker().dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const SALES: SalesEntry[] = [
  { date: '2099-01-10', channel: 'shopify', amount: 120_000, orders: 1 },
  { date: '2099-03-02', channel: 'amazon', amount: 300_000, orders: 2 },
  { date: '2099-03-05', channel: 'shopify', amount: 50_000, orders: 1 },
];
const KPI: KpiActual[] = [
  { period: '2099-02', unit: '店舗', revenue: 500_000, cogs: 200_000, advertising: 10_000, sga: 150_000, depreciation: 5_000, laborCost: 100_000 },
  { period: '2099-03', unit: '通販', revenue: 900_000, cogs: 300_000, advertising: 50_000, sga: 100_000, depreciation: 0 },
];
async function seed(sales: readonly SalesEntry[], kpi: readonly KpiActual[]): Promise<void> {
  for (const s of sales) await getRecordStore().insert(SALES_COLLECTION, s);
  for (const k of kpi) await getRecordStore().insert(KPI_ACTUALS_COLLECTION, k);
}

describe('可視化 —— 自分の記録で連携して描く', () => {
  it('記録が無ければ、題材は見本だけ。見本の数字だと言い、記録を入れる画面の名前を言う', async () => {
    await mount();
    await waitForElement(() => q('[data-linked-own-hint]'), '見本だという文');
    expect(options()).toEqual(CHART_DATASETS.map((d) => d.label));
    expect(text('[data-linked-own-hint]')).toBe(
      'いま描いているのは見本の数字です。「売上集計」「経営指標・損益分岐点」「プロジェクト管理」に記録を入れるか、「3年の資金計画」を保存すると、題材に自分の数字が出て、自分の数字で同じ図を描けます。',
    );
    expect(q('[data-linked-own-note]')).toBeNull();
  });

  it('★ 記録があれば「自分の記録」が見本より先に並び、選ぶ前から最初の 1 つ (売り先ごとの売上) を描く', async () => {
    await seed(SALES, KPI);
    await mount();
    const own = ownLinkedSources({ sales: SALES, actuals: KPI, projects: [], projectCosts: [], fundPlan: null, fundCycle: null });
    expect(own.map((s) => s.id)).toEqual(['own-sales-channels', 'own-kpi-units', 'own-kpi-costs']);
    await settleUntil(() => options().length === CHART_DATASETS.length + 3, '自分の記録の題材');
    expect(options()).toEqual([...own.map((s) => s.label), ...CHART_DATASETS.map((d) => d.label)]);
    expect(picker().value).toBe('own-sales-channels');
    const sales = own[0]!;
    expect(all('[data-linked-row]').map((b) => b.textContent)).toEqual(['すべて', 'Amazon', 'Shopify']);
    expect(Array.from((q('select[aria-label="時点"]') as HTMLSelectElement).options).map((o) => o.textContent)).toEqual(['99/1月', '2月', '3月']);
    expect(all('[data-linked-summary] p').map((p) => p.textContent)).toEqual(linkedSummary(sales.table, {}, '万円'));
    expect(text('[data-linked-summary]')).toContain('3月: 合計 35 万円。いちばん大きいのは「Amazon」の 30 万円');
    expect(text('[data-linked-chart="bar"] figcaption')).toBe('3月の項目ごとの値');
    // 自分の記録を描いているあいだは、見本だという文は出さない。入れなかった記録も無いので、断りも出ない。
    expect(q('[data-linked-own-hint]')).toBeNull();
    expect(q('[data-linked-own-note]')).toBeNull();
  });

  it('題材を替えると、事業ごとの売上高・費用の内訳も同じ図で描ける。見本へも戻れる', async () => {
    await seed(SALES, KPI);
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 3, '自分の記録の題材');
    await choose('own-kpi-units');
    expect(all('[data-linked-row]').map((b) => b.textContent)).toEqual(['すべて', '通販', '店舗']);
    // 店舗は 3 月の実績が無い: 0 の棒ではなく「値なし」。
    expect(text('[data-linked-chart="bar"]')).toContain('値なし: 店舗');
    expect(text('[data-linked-summary]')).toContain('値の無い項目が 1 つあります。');
    await choose('own-kpi-costs');
    expect(all('[data-linked-row]').map((b) => b.textContent)).toEqual(['すべて', '売上原価', '広告宣伝費', '人件費', '販管費ほか', '減価償却費']);
    expect(text('[data-linked-summary]')).toContain('3月: 合計 45 万円。いちばん大きいのは「売上原価」の 30 万円');
    await choose(CHART_DATASETS[0]!.id);
    expect(all('[data-linked-row]').map((b) => b.textContent)).toEqual(['すべて', ...CHART_DATASETS[0]!.table!.rows]);
    // 自分の記録があるので、見本を選んでも「記録を入れると…」の案内は出さない。
    expect(q('[data-linked-own-hint]')).toBeNull();
  });

  it('読めない記録・入れきれない月は、図の下で言う (選んでいる題材の分だけ)', async () => {
    const bad = { date: '2099-02-31', channel: 'base', amount: 9_990_000, orders: 1 } as SalesEntry;
    await seed([...SALES, bad, { date: '2097-12-01', channel: 'base', amount: 10_000, orders: 1 }], KPI);
    await mount();
    await waitForElement(() => q('[data-linked-own-note]'), '断り');
    expect(text('[data-linked-own-note]')).toBe('12 か月ずつ描いています（この範囲より前に 4 か月あります。「前の期間」「次の期間」で動かせます。記録が 1 つも無い範囲は飛ばします）。読めない記録 1 件は入れていません。');
    // 12 か月より前にしか記録の無い売り先 (BASE) は並ばず、読めない 999 万円は合計に入らない。
    expect(all('[data-linked-row]').map((b) => b.textContent)).toEqual(['すべて', 'Amazon', 'Shopify']);
    expect(text('[data-linked-summary]')).toContain('3月: 合計 35 万円。');
    await choose('own-kpi-units');
    expect(q('[data-linked-own-note]')).toBeNull();
  });

  it('売上の記録だけなら、売上の題材だけが足される', async () => {
    await seed(SALES, []);
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 1, '自分の記録の題材');
    expect(options()[0]).toBe('自分の記録: 売り先ごとの売上 (月次)');
    expect(picker().value).toBe('own-sales-channels');
  });

  it('★ プロジェクトの「使ったお金」も題材になる。見つからないプロジェクトの行は、図の下で言う', async () => {
    await getRecordStore().insert(PROJECTS_COLLECTION, { key: 'p1', name: '新店の開業' });
    await getRecordStore().insert(PROJECTS_COLLECTION, { key: 'p2', name: 'サイトの作り直し' });
    for (const c of [
      { project: 'p1', date: '2099-02-10', item: '内装', amount: 800_000 },
      { project: 'p2', date: '2099-03-01', item: '制作', amount: 300_000 },
      { project: 'p1', date: '2099-03-15', item: '什器', amount: 200_000 },
      { project: 'gone', date: '2099-03-20', item: '?', amount: 990_000 },
    ]) await getRecordStore().insert(PROJECT_COSTS_COLLECTION, c);
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 1, '自分の記録の題材');
    expect(options()[0]).toBe('自分の記録: プロジェクトごとの使ったお金 (月次)');
    expect(picker().value).toBe('own-project-costs');
    expect(all('[data-linked-row]').map((b) => b.textContent)).toEqual(['すべて', '新店の開業', 'サイトの作り直し']);
    expect(text('[data-linked-summary]')).toContain('3月: 合計 50 万円。いちばん大きいのは「サイトの作り直し」の 30 万円');
    expect(text('[data-linked-own-note]')).toBe('読めない記録 1 件は入れていません。');
    expect(q('[data-linked-own-hint]')).toBeNull();
  });

  it('★ 保存した資金計画も題材になる。2 件あれば、いちばん新しい保存を描く', async () => {
    await getRecordStore().insert(FUND_PLAN_COLLECTION, { ...FUND_PLAN_EXAMPLE, labor3: 111 });
    await new Promise((r) => setTimeout(r, 5));
    await getRecordStore().insert(FUND_PLAN_COLLECTION, { ...FUND_PLAN_EXAMPLE, salesReduced3: 1100, salesStandard3: 0, costPct: 35, labor3: 360, other3: 200, repay3: 100, interest3: 0 });
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 1, '自分の計画の題材');
    expect(options()[0]).toBe('自分の計画: 3年の資金計画のお金の出ていく先 (年ごと)');
    expect(picker().value).toBe('own-fund-plan');
    expect(Array.from((q('select[aria-label="時点"]') as HTMLSelectElement).options).map((o) => o.textContent)).toEqual(['1年目', '2年目', '3年目']);
    expect(all('[data-linked-row]').map((b) => b.textContent)).toEqual(['すべて', '仕入れ', '人件費', 'そのほかの経費', '借入の返済と利息']);
    expect(text('[data-linked-summary]')).toContain('3年目: 合計 1,045 万円。いちばん大きいのは「仕入れ」の 385 万円');
    expect(q('[data-linked-own-note]')).toBeNull();
    expect(q('[data-linked-own-hint]')).toBeNull();
  });

  it('★ 資金計画の輪に入れた実績も題材になる (計画の 1 か月目の年月が決まっているとき)', async () => {
    await getRecordStore().insert(FUND_PLAN_COLLECTION, { ...FUND_PLAN_EXAMPLE, start: '2027-04' });
    await getRecordStore().insert(FUND_CYCLE_COLLECTION, { months: [{ t: 2, sales: 90, cost: 30, labor: 40, other: 20, balance: null, cause: '', action: '', done: false }] });
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 2, '計画と輪の題材');
    expect(options()[1]).toBe('自分の記録: 資金計画の輪に入れた、出ていったお金 (月次)');
    await choose('own-fund-cycle');
    expect(text('[data-linked-summary]')).toContain('27/5月: 合計 90 万円。いちばん大きいのは「人件費」の 40 万円');
  });

  it('★ まとめ方を「四半期ごと」「年ごと」に替えると、同じ題材のまま描き直す。見本と資金計画では欄を出さない', async () => {
    await seed(SALES, KPI);
    await getRecordStore().insert(FUND_PLAN_COLLECTION, FUND_PLAN_EXAMPLE);
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 4, '自分の記録の題材');
    const by = (): HTMLSelectElement | null => q('select[aria-label="時点のまとめ方"]') as HTMLSelectElement | null;
    const times = (): (string | null)[] => Array.from((q('select[aria-label="時点"]') as HTMLSelectElement).options).map((o) => o.textContent);
    expect(Array.from(by()!.options).map((o) => o.textContent)).toEqual(['月ごと', '四半期ごと', '年ごと']);
    expect(by()!.value).toBe('month');
    await act(async () => {
      by()!.value = 'quarter';
      by()!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(picker().value).toBe('own-sales-channels');
    expect(options()[0]).toBe('自分の記録: 売り先ごとの売上 (四半期)');
    expect(times()).toEqual(['99/1〜3月']);
    expect(text('[data-linked-summary]')).toContain('99/1〜3月: 合計 47 万円。');
    await act(async () => {
      by()!.value = 'year';
      by()!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(times()).toEqual(['2099年']);
    // 題材を替えても、選んだまとめ方のまま。
    await choose('own-kpi-units');
    expect(by()!.value).toBe('year');
    expect(times()).toEqual(['2099年']);
    // 資金計画 (計画の年) と見本では、まとめ方の欄を出さない。
    await choose('own-fund-plan');
    expect(by()).toBeNull();
    expect(times()).toEqual(['1年目', '2年目', '3年目']);
    await choose(CHART_DATASETS[0]!.id);
    expect(by()).toBeNull();
  });

  it('まとめ方を替えると、選んでいた時点は持ち越さず、いちばん新しい時点から描く', async () => {
    await seed([...SALES, { date: '2098-11-20', channel: 'shopify', amount: 70_000, orders: 1 }], []);
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 1, '自分の記録の題材');
    const time = (): HTMLSelectElement => q('select[aria-label="時点"]') as HTMLSelectElement;
    await act(async () => {
      time().value = '0';
      time().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(text('[data-linked-summary]')).toContain('98/11月: 合計 7 万円。');
    const by = q('select[aria-label="時点のまとめ方"]') as HTMLSelectElement;
    await act(async () => {
      by.value = 'quarter';
      by.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(Array.from(time().options).map((o) => o.textContent)).toEqual(['98/10〜12月', '99/1〜3月']);
    expect(time().value).toBe('1');
    expect(text('[data-linked-summary]')).toContain('99/1〜3月: 合計 47 万円。');
  });

  it('★ 選んだまとめ方は端末に残り、開き直しても同じまとめ方で描く', async () => {
    await seed(SALES, []);
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 1, '自分の記録の題材');
    const by = (): HTMLSelectElement => q('select[aria-label="時点のまとめ方"]') as HTMLSelectElement;
    expect(localStorage.getItem(LINKED_PERIOD_KEY)).toBeNull();
    await act(async () => {
      by().value = 'quarter';
      by().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(localStorage.getItem(LINKED_PERIOD_KEY)).toBe('quarter');
    expect(q('[data-linked-period-note]')).toBeNull();
    // 画面を閉じて開き直す。
    await act(async () => root?.unmount());
    _resetCollectionSubscribersForTests();
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 1, '開き直した後の題材');
    expect(by().value).toBe('quarter');
    expect(options()[0]).toBe('自分の記録: 売り先ごとの売上 (四半期)');
    expect(text('[data-linked-summary]')).toContain('99/1〜3月: 合計 47 万円。');
  });

  it('壊れた保存値は月ごとで開く。端末に残せなかったときは、選択は画面に残して理由を言う', async () => {
    localStorage.setItem(LINKED_PERIOD_KEY, 'decade');
    await seed(SALES, []);
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 1, '自分の記録の題材');
    const by = (): HTMLSelectElement => q('select[aria-label="時点のまとめ方"]') as HTMLSelectElement;
    expect(by().value).toBe('month');
    expect(q('[data-linked-period-note]')).toBeNull();
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await act(async () => {
      by().value = 'year';
      by().dispatchEvent(new Event('change', { bubbles: true }));
    });
    set.mockRestore();
    expect(by().value).toBe('year');
    expect(text('[data-linked-period-note]')).toContain('まとめ方の選択を、この端末に残せていません。');
    // 次に残せたら、知らせは消える。
    await act(async () => {
      by().value = 'quarter';
      by().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(q('[data-linked-period-note]')).toBeNull();
    expect(localStorage.getItem(LINKED_PERIOD_KEY)).toBe('quarter');
  });

  it('保存領域が読めないときは、月ごとで開いて理由を言う', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    await seed(SALES, []);
    await mount();
    get.mockRestore();
    await settleUntil(() => options().length === CHART_DATASETS.length + 1, '自分の記録の題材');
    expect((q('select[aria-label="時点のまとめ方"]') as HTMLSelectElement).value).toBe('month');
    expect(text('[data-linked-period-note]')).toContain('まとめ方の選択を、この端末に残せていません。');
  });

  it('題材の欄は、長い名前でも行の幅までに収まる形 (スマホで右へはみ出さない)', async () => {
    await seed(SALES, []);
    await mount();
    await settleUntil(() => options().length === CHART_DATASETS.length + 1, '自分の記録の題材');
    // 実物の幅は jsdom では測れない (369px の実物で 463px まで出ていた)。縮める指定が在ることを留める。
    expect([picker().style.maxWidth, picker().style.minWidth]).toEqual(['100%', '0px']);
    const label = picker().parentElement as HTMLElement;
    expect([label.style.display, label.style.maxWidth, label.style.minWidth]).toEqual(['flex', '100%', '0px']);
  });

  it('「前の期間」で 10 年前の記録まで戻り、題材かまとめ方を替えると新しい範囲へ戻る', async () => {
    await seed([{ date: '2089-03-02', channel: 'amazon', amount: 70_000, orders: 1 }, ...SALES], KPI);
    await mount();
    await waitForElement(() => q('[data-linked-move]'), '期間を動かす段');
    const btn = (sel: string): HTMLButtonElement => q(sel) as HTMLButtonElement;
    const press = async (sel: string): Promise<void> => act(async () => btn(sel).click());
    expect([text('[data-linked-move] [role="status"]'), btn('[data-linked-older]').disabled, btn('[data-linked-newer]').disabled]).toEqual(['2098年4月 〜 2099年3月', false, true]);
    await press('[data-linked-older]');
    expect([text('[data-linked-move] [role="status"]'), btn('[data-linked-older]').disabled, btn('[data-linked-newer]').disabled]).toEqual(['2089年3月 〜 2089年3月', true, false]);
    await press('[data-linked-newer]');
    expect(text('[data-linked-move] [role="status"]')).toBe('2098年4月 〜 2099年3月');
    // まとめ方を替えると、新しい範囲から描き直す。
    await press('[data-linked-older]');
    const by = q('select[aria-label="時点のまとめ方"]') as HTMLSelectElement;
    await act(async () => {
      by.value = 'quarter';
      by.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(text('[data-linked-move] [role="status"]')).toBe('2096年4〜6月 〜 2099年1〜3月');
    // 題材を替えても同じ。続きの無い題材には、動かす段を出さない。
    await press('[data-linked-older]');
    await choose('own-kpi-costs');
    expect(q('[data-linked-move]')).toBeNull();
    await choose('own-sales-channels');
    expect(text('[data-linked-move] [role="status"]')).toBe('2096年4〜6月 〜 2099年1〜3月');
  });
});
