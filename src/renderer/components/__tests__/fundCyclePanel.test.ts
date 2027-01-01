/** @vitest-environment jsdom */
/**
 * 計画と実績の輪 (PDCA / OODA) の面 (2026-12-30)。実物の面を描き、実際に打って押して、保管層と画面の両方を見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FundCyclePanel } from '../FundCyclePanel';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { FUND_PLAN_EXAMPLE, FUND_PLAN_NUMBER_KEYS, computeFundPlan, type FundPlan, type FundPlanMonth, type FundPlanRates, type FundPlanResult } from '../../data/fundPlan';
import { DEFAULT_SCHEDULE_PARAMS } from '../../../shared/taxConsumptionSchedule';
import { FUND_CYCLE_COLLECTION, MAX_CYCLE_NOTE_CHARS, type CycleMonth, type FundCycle } from '../../data/fundCycle';
import { CYCLE_MODE_KEY } from '../../data/fundCycleModeStore';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  vi.restoreAllMocks();
  applied.mockClear();
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

/** 計画: 毎月 売上 100・仕入れ 30・人件費 40・経費 20、月末の現金は 500 から毎月 10 ずつ減る。 */
const RESULT = {
  months: Array.from({ length: 36 }, (_, i): FundPlanMonth => ({
    t: i + 1, sales: 100, receipts: 100, cost: 30, labor: 40, other: 20, interest: 0, repay: 0, vat: 0, corp: 0, change: -10, balance: 500 - 10 * i,
  })),
} as unknown as FundPlanResult;
const planOf = (start = ''): FundPlan => ({ ...FUND_PLAN_EXAMPLE, start });
const RATES: FundPlanRates = {
  standard: 0.1, reduced: 0.08, schedule: DEFAULT_SCHEDULE_PARAMS, corporateInterimLine: 200_000, exemptionLine: 10_000_000, simplifiedLine: 50_000_000,
};

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const all = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(sel));
const text = (sel: string): string => q(sel)?.textContent ?? '';
const field = (label: string): HTMLInputElement | HTMLSelectElement => {
  const el = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`);
  if (el === null) throw new Error(`欄「${label}」が無い`);
  return el;
};

/** 欄へ入れる口に渡された計画 (親の代わり)。 */
const applied = vi.fn<(target: FundPlan) => void>();

async function mount(start = '', today = '2027-08-10', over: Partial<FundPlan> = {}, result: FundPlanResult = RESULT): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(FundCyclePanel, { plan: { ...planOf(start), ...over }, rates: RATES, result, today, onApply: applied })));
  await settleUntil(() => q('[data-cycle-save]') !== null, '輪の欄が開く');
}

async function click(sel: string): Promise<void> {
  const el = q(sel);
  if (el === null) throw new Error(`${sel} が無い`);
  await act(async () => el.click());
}

async function set(label: string, value: string): Promise<void> {
  const el = field(label);
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

const stored = async (): Promise<readonly FundCycle[]> => (await getRecordStore().list<FundCycle>(FUND_CYCLE_COLLECTION)).map((r) => r.data);
const seed = (...months: readonly Partial<CycleMonth>[]) =>
  getRecordStore().insert(FUND_CYCLE_COLLECTION, {
    months: months.map((m) => ({ t: 1, sales: null, cost: null, labor: null, other: null, balance: null, cause: '', action: '', done: false, ...m })),
  });
const month = (): string => field('輪を見る月').value;
const steps = (): string[] => all('[data-cycle-step]').map((e) => `${e.dataset.cycleStep}:${e.getAttribute('aria-label')}`);
const gapRow = (item: string): string[] => Array.from(q(`[data-cycle-gap="${item}"]`)!.querySelectorAll('td')).map((td) => td.textContent ?? '');
const saveButton = () => q('[data-cycle-save]') as HTMLButtonElement;

async function fillAndSave(): Promise<void> {
  await set('売上の実績 (万円)', '88');
  await set('月末の現金の実績 (万円)', '450');
  await set('計画との差の理由', '雨の日が多かった');
  await set('次にやる事', '持ち帰りを試す');
  await click('[aria-label="決めた事をやった"]');
  await click('[data-cycle-save]');
  await settleUntil(() => q('[data-cycle-saved]') !== null, '保存の知らせ');
}

describe('開いたとき', () => {
  it('記録が無ければ 1 か月目の輪で、PDCA の「実行」の段。4 つの図が並ぶ', async () => {
    await mount();
    expect(month()).toBe('1');
    expect(steps()).toEqual(['done:計画 (済み)', 'now:実行 (いまここ)', 'todo:評価 (これから)', 'todo:改善 (これから)']);
    expect(q('[data-cycle-step="now"]')!.getAttribute('aria-current')).toBe('step');
    expect(all('[data-cycle-step][aria-current]')).toHaveLength(1);
    expect(text('[data-cycle-summary]')).toBe('1か月目の輪は、PDCA の「実行」の段です。次にやる事: 実績 (売上・支払い・月末の現金) を入れる。');
    expect(text('[data-cycle-rotations]')).toBe('回し終えた輪: 0 回');
    expect(all('[data-cycle-chart]').map((e) => e.dataset.cycleChart)).toEqual(['line', 'bar', 'pie', 'radar']);
    expect(gapRow('sales')).toEqual(['売上', '100', '—', '—']);
    expect(gapRow('balance')).toEqual(['月末の現金', '500', '—', '—']);
    expect(all('[data-cycle-gap]')).toHaveLength(5);
    expect(q('[data-cycle-to-focus]')).toBeNull();
    expect(await stored()).toHaveLength(0);
  });

  it('1 か月目の年月が決まっていれば、終わったばかりの月から始まり、月は年月で呼ぶ', async () => {
    await mount('2027-04', '2027-08-10');
    expect(month()).toBe('4');
    expect(text('[data-cycle-summary]')).toContain('2027年7月の輪は、');
    expect(field('輪を見る月').querySelectorAll('option')).toHaveLength(36);
    expect(field('輪を見る月').querySelector('option')!.textContent).toBe('2027/4');
  });

  it('保存した記録が在れば、途中の輪の月を開く', async () => {
    await seed({ t: 1, sales: 90, cause: '理由', action: 'やる事', done: true }, { t: 2, sales: 95 });
    await mount();
    expect(month()).toBe('2');
    expect((field('売上の実績 (万円)') as HTMLInputElement).value).toBe('95');
    expect(text('[data-cycle-rotations]')).toBe('回し終えた輪: 1 回');
    expect(steps()[2]).toBe('now:評価 (いまここ)');
  });

  it('★ 壊れた保存値でも落ちない (読めない月は空の欄)', async () => {
    await getRecordStore().insert(FUND_CYCLE_COLLECTION, { months: [null, 'x', { t: 99 }, { t: 1, sales: 'abc', cause: 42, done: 'yes' }] } as unknown as FundCycle);
    await mount();
    expect(month()).toBe('1');
    expect((field('売上の実績 (万円)') as HTMLInputElement).value).toBe('');
    expect((field('計画との差の理由') as HTMLInputElement).value).toBe('');
    expect((field('決めた事をやった') as HTMLInputElement).checked).toBe(false);
  });
});

describe('入れて、回す', () => {
  it('実績を打つと、その場で差と段が変わる (保存はしない)', async () => {
    await mount();
    await set('売上の実績 (万円)', '88');
    expect(gapRow('sales')).toEqual(['売上', '100', '88', '△12']);
    expect(steps()[2]).toBe('now:評価 (いまここ)');
    expect(text('[data-cycle-summary]')).toContain('計画といちばん差が大きいのは「売上」で、計画より 12万円少ないです (計画の 88%)。');
    await set('人件費の実績 (万円)', '55');
    expect(gapRow('labor')).toEqual(['人件費', '40', '55', '+15']);
    expect(await stored()).toHaveLength(0);
  });

  it('4 つとも入れて保存すると端末に残り、次の月の輪へ進む', async () => {
    await mount();
    await fillAndSave();
    expect(await stored()).toEqual([
      { months: [{ t: 1, sales: 88, cost: null, labor: null, other: null, balance: 450, cause: '雨の日が多かった', action: '持ち帰りを試す', done: true }] },
    ]);
    expect(text('[data-cycle-rotations]')).toBe('回し終えた輪: 1 回');
    expect(month()).toBe('2');
    expect((field('売上の実績 (万円)') as HTMLInputElement).value).toBe('');
    // 見通しは、いちばん新しい実績 (1 か月目) から言う。
    expect(text('[data-cycle-summary]')).toContain('1か月目の月末の現金は、計画より 50万円少ないです。');
  });

  it('途中まで入れて保存すると、同じ月のまま', async () => {
    await mount();
    await set('売上の実績 (万円)', '88');
    await click('[data-cycle-save]');
    await settleUntil(() => q('[data-cycle-saved]') !== null, '保存の知らせ');
    expect(month()).toBe('1');
    expect(text('[data-cycle-rotations]')).toBe('回し終えた輪: 0 回');
    // 打ち直すと、保存の知らせは消える。
    await set('売上の実績 (万円)', '89');
    expect(q('[data-cycle-saved]')).toBeNull();
  });

  it('開き直しても同じ記録が開き、前の月へ戻って見られる', async () => {
    await mount();
    await fillAndSave();
    await act(async () => root?.unmount());
    root = null;
    await mount();
    expect(month()).toBe('2');
    await click('[data-cycle-step-month="prev"]');
    expect(month()).toBe('1');
    expect((field('売上の実績 (万円)') as HTMLInputElement).value).toBe('88');
    expect((field('決めた事をやった') as HTMLInputElement).checked).toBe(true);
    expect(steps().every((s) => s.startsWith('done:'))).toBe(true);
    expect(text('[data-cycle-summary]')).toContain('1か月目の輪は回し終えました。');
    await click('[data-cycle-to-focus]');
    expect(month()).toBe('2');
    expect(q('[data-cycle-to-focus]')).toBeNull();
  });

  it('★ 売上集計の月の合計を言い、押したときだけ売上の実績の欄に入れる (保存はしない)', async () => {
    const store = getRecordStore();
    const sale = (date: string, amount: unknown) => store.insert('sales-entries', { date, channel: 'shopify', amount, orders: 1 });
    await sale('2027-05-03', 700_000);
    await sale('2027-05-20', 250_000);
    await sale('2027-06-01', 10_000);
    await seed({ t: 1, sales: 90, cause: '理由', action: 'やる事', done: true });
    await mount('2027-04');
    await settleUntil(() => q('[data-cycle-record="sales"]') !== null, '売上集計の合計が届く');
    expect(month()).toBe('2');
    expect(text('[data-cycle-record="sales"]')).toContain('「売上集計」に入れた2027年5月の売上の合計は 95 万円です (2 件)。');
    expect(text('[data-cycle-record="sales"]')).toContain('税抜きで入れた記録のときは');
    expect((field('売上の実績 (万円)') as HTMLInputElement).value).toBe('');
    await click('[data-cycle-record-fill="sales"]');
    expect((field('売上の実績 (万円)') as HTMLInputElement).value).toBe('95');
    expect(q('[data-cycle-record-fill="sales"]')).toBeNull();
    expect(text('[data-cycle-record-same]')).toBe('売上の実績の欄は、この合計と同じです。');
    expect(gapRow('sales')).toEqual(['売上', '100', '95', '△5']);
    expect(await stored()).toHaveLength(1);
    // 記録の無い月では何も出さない。読めない記録が在れば、除いたことを言う。
    await click('[data-cycle-step-month="prev"]');
    expect(q('[data-cycle-record="sales"]')).toBeNull();
    await act(async () => {
      await sale('2027-05-21', 'x');
    });
    await click('[data-cycle-step-month="next"]');
    await settleUntil(() => text('[data-cycle-record="sales"]').includes('1 件は金額'), '読めない記録の件数を言う');
    expect(text('[data-cycle-record="sales"]')).toContain('合計は 95 万円です (2 件)');
  });

  it('★ 仕入れの記録の月の合計も、押したときだけ仕入れの実績の欄に入る。読めない記録の数を言う', async () => {
    const store = getRecordStore();
    await store.insert('food-purchases', { date: '2027-04-03', item: '粉', qty: 1, cost: 123_400 });
    await store.insert('food-purchases', { date: '2027-04-09', item: '油', qty: 1, cost: 'x' });
    await mount('2027-04', '2027-05-10');
    await settleUntil(() => q('[data-cycle-record="cost"]') !== null, '仕入れの合計が届く');
    expect(text('[data-cycle-record="cost"]')).toContain('「品の原価と仕入れ」に入れた2027年4月の仕入れの合計は 12.34 万円です (1 件)。');
    expect(text('[data-cycle-record="cost"]')).toContain('読めない仕入れの記録 1 件は、入れていません。');
    expect(q('[data-cycle-record="sales"]')).toBeNull();
    await click('[data-cycle-record-fill="cost"]');
    expect((field('仕入れの実績 (万円)') as HTMLInputElement).value).toBe('12.34');
    expect((field('売上の実績 (万円)') as HTMLInputElement).value).toBe('');
    expect(text('[data-cycle-record-same]')).toBe('仕入れの実績の欄は、この合計と同じです。');
  });

  it('★ 経営指標の実績から、人件費と経費をそれぞれの欄に入れられる。人件費を入れていない実績が在れば、分けずにそう言う', async () => {
    const store = getRecordStore();
    const kpi = { period: '2027-04', unit: '店', revenue: 1, cogs: 1, advertising: 30_000, sga: 500_000, depreciation: 0, laborCost: 400_000 };
    await store.insert('kpi-actuals', kpi);
    await mount('2027-04', '2027-05-10');
    await settleUntil(() => q('[data-cycle-record="labor"]') !== null, '人件費の合計が届く');
    expect(text('[data-cycle-record="labor"]')).toContain('「経営指標・損益分岐点」に入れた2027年4月の人件費の合計は 40 万円です (1 件)。全事業の合計です。');
    expect(text('[data-cycle-record="labor"]')).not.toContain('税込み');
    expect(text('[data-cycle-record="other"]')).toContain('経費の合計は 13 万円です (1 件)。全事業の合計で、');
    expect(text('[data-cycle-record="other"]')).toContain('輪の金額は税込みです。');
    await click('[data-cycle-record-fill="labor"]');
    await click('[data-cycle-record-fill="other"]');
    expect((field('人件費の実績 (万円)') as HTMLInputElement).value).toBe('40');
    expect((field('経費の実績 (万円)') as HTMLInputElement).value).toBe('13');
    expect(all('[data-cycle-record-same]')).toHaveLength(2);
    expect(q('[data-cycle-record-nolabor]')).toBeNull();
    await act(async () => {
      await store.insert('kpi-actuals', { ...kpi, unit: '通販', laborCost: undefined });
    });
    await settleUntil(() => q('[data-cycle-record-nolabor]') !== null, '人件費の無い実績を言う');
    expect(text('[data-cycle-record-nolabor]')).toContain('2027年4月の実績のうち 1 件は、人件費を入れていません。');
    expect(q('[data-cycle-record="other"]')).toBeNull();
  });

  it('★ 間を飛ばした月を言い、いちばん古い月の輪を開ける。入れると減り、無くなれば出ない', async () => {
    await seed({ t: 1, sales: 90 }, { t: 4, sales: 90 });
    await mount();
    expect(text('[data-cycle-skipped]')).toContain('記録を飛ばしている月が 2 か月あります: 2か月目・3か月目。');
    expect(text('[data-cycle-to-skipped]')).toBe('2か月目の輪を開く');
    await click('[data-cycle-to-skipped]');
    expect(month()).toBe('2');
    // 見ている月のほかに飛ばした月が在れば、そこへ進む口になる。
    expect(text('[data-cycle-to-skipped]')).toBe('3か月目の輪を開く');
    await set('売上の実績 (万円)', '0');
    expect(text('[data-cycle-skipped]')).toContain('1 か月あります: 3か月目。');
    await click('[data-cycle-to-skipped]');
    expect(month()).toBe('3');
    expect(q('[data-cycle-to-skipped]')).toBeNull();
    await set('売上の実績 (万円)', '80');
    expect(q('[data-cycle-skipped]')).toBeNull();
  });

  it('月の端では、前・次のボタンが押せない', async () => {
    await mount();
    expect((q('[data-cycle-step-month="prev"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-cycle-step-month="next"]') as HTMLButtonElement).disabled).toBe(false);
    await click('[data-cycle-step-month="next"]');
    expect(month()).toBe('2');
    expect((q('[data-cycle-step-month="prev"]') as HTMLButtonElement).disabled).toBe(false);
    await set('輪を見る月', '36');
    expect((q('[data-cycle-step-month="next"]') as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-cycle-to-focus]')).not.toBeNull();
  });
});

describe('呼び方を変える', () => {
  it('OODA を選ぶと、同じ記録を 観察 → 状況判断 → 意思決定 → 行動 で見る', async () => {
    await seed({ t: 1, sales: 90, cause: '理由', action: 'やる事' });
    await mount();
    expect(steps()).toEqual(['done:計画 (済み)', 'done:実行 (済み)', 'done:評価 (済み)', 'now:改善 (いまここ)']);
    expect(q('[data-cycle-mode="pdca"]')!.getAttribute('aria-pressed')).toBe('true');
    await click('[data-cycle-mode="ooda"]');
    expect(q('[data-cycle-mode="ooda"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-cycle-mode="pdca"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(steps()).toEqual(['done:観察 (済み)', 'done:状況判断 (済み)', 'done:意思決定 (済み)', 'now:行動 (いまここ)']);
    expect(text('[data-cycle-summary]')).toContain('OODA の「行動」の段です。');
    expect(text('[data-cycle-chart="pie"]')).toContain('OODA');
  });

  it('★ 選んだ呼び方は端末に残り、開き直しても同じ呼び方で見る', async () => {
    await seed({ t: 1, sales: 90, cause: '理由', action: 'やる事' });
    await mount();
    expect(localStorage.getItem(CYCLE_MODE_KEY)).toBeNull();
    expect(q('[data-cycle-mode-note]')).toBeNull();
    await click('[data-cycle-mode="ooda"]');
    expect(localStorage.getItem(CYCLE_MODE_KEY)).toBe('ooda');
    expect(q('[data-cycle-mode-note]')).toBeNull();

    await act(async () => root!.unmount());
    await mount();
    expect(q('[data-cycle-mode="ooda"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-cycle-mode="pdca"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(steps()).toEqual(['done:観察 (済み)', 'done:状況判断 (済み)', 'done:意思決定 (済み)', 'now:行動 (いまここ)']);

    await click('[data-cycle-mode="pdca"]');
    expect(localStorage.getItem(CYCLE_MODE_KEY)).toBe('pdca');
    expect(steps()[0]).toBe('done:計画 (済み)');
  });

  it('壊れた保存値は PDCA で開く (選び直せる)', async () => {
    localStorage.setItem(CYCLE_MODE_KEY, 'kaizen');
    await mount();
    expect(q('[data-cycle-mode="pdca"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-cycle-mode-note]')).toBeNull();
  });

  it('端末に書けないときは、呼び方は変わり、残せていないことを言う。書けるようになれば消える', async () => {
    await mount();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await click('[data-cycle-mode="ooda"]');
    expect(q('[data-cycle-mode="ooda"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(text('[data-cycle-mode-note]')).toContain('呼び方の選択を、この端末に残せていません。');
    expect(q('[data-cycle-mode-note]')!.getAttribute('role')).toBe('status');
    expect(text('[data-cycle-mode-note]').length).toBeGreaterThan('呼び方の選択を、この端末に残せていません。'.length);
    write.mockRestore();
    await click('[data-cycle-mode="pdca"]');
    expect(q('[data-cycle-mode-note]')).toBeNull();
    expect(localStorage.getItem(CYCLE_MODE_KEY)).toBe('pdca');
  });

  it('端末の保存領域が読めないときは、PDCA で開き、理由を言う', async () => {
    localStorage.setItem(CYCLE_MODE_KEY, 'ooda');
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    await mount();
    read.mockRestore();
    expect(q('[data-cycle-mode="pdca"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(text('[data-cycle-mode-note]')).toContain('呼び方の選択を、この端末に残せていません。');
  });
});

describe('断る', () => {
  it('読めない数字が在る間は、保存も、月の移動もできない (書かない)', async () => {
    await mount();
    await set('売上の実績 (万円)', 'abc');
    expect(saveButton().disabled).toBe(true);
    expect((q('[data-cycle-step-month="next"]') as HTMLButtonElement).disabled).toBe(true);
    expect((field('輪を見る月') as HTMLSelectElement).disabled).toBe(true);
    expect(text('[data-refused-fields]')).toContain('売上の実績 (万円)');
    await set('売上の実績 (万円)', '88');
    expect(saveButton().disabled).toBe(false);
    expect(q('[data-refused-fields]')).toBeNull();
    expect((q('[data-cycle-step-month="next"]') as HTMLButtonElement).disabled).toBe(false);
    expect(await stored()).toHaveLength(0);
  });

  it('開いた後に別の画面で保存されていたら、上書きせずに知らせる', async () => {
    await mount();
    await set('売上の実績 (万円)', '88');
    await seed({ t: 3, sales: 70 });
    await click('[data-cycle-save]');
    await settleUntil(() => q('[data-changed-latest]') !== null, '断りの知らせ');
    expect(q('[data-cycle-saved]')).toBeNull();
    expect((await stored()).map((c) => c.months.map((m) => m.t))).toEqual([[3]]);
    expect((field('売上の実績 (万円)') as HTMLInputElement).value).toBe('88');
    await act(async () => (q('[data-changed-latest] button') as HTMLButtonElement).click());
    expect(q('[data-changed-latest]')).toBeNull();
    expect((field('売上の実績 (万円)') as HTMLInputElement).value).toBe('');
  });

  it('理由とやる事は、天井の字数で切る', async () => {
    await mount();
    await set('計画との差の理由', 'あ'.repeat(MAX_CYCLE_NOTE_CHARS + 10));
    await set('次にやる事', 'い'.repeat(MAX_CYCLE_NOTE_CHARS + 10));
    expect((field('計画との差の理由') as HTMLInputElement).value).toBe('あ'.repeat(MAX_CYCLE_NOTE_CHARS));
    expect((field('次にやる事') as HTMLInputElement).value).toBe('い'.repeat(MAX_CYCLE_NOTE_CHARS));
  });
});

describe('目標までの進み具合', () => {
  const lines = (): string[] => all('[data-goal-track-line]').map((e) => e.textContent ?? '');

  it('目標を決めていなければ出さない', async () => {
    await mount();
    expect(q('[data-goal-track]')).toBeNull();
  });

  it('現金の目標: 月末の現金の実績を打つと、文と図がその場で変わる', async () => {
    await mount('2027-04', '2027-08-10', { goalKind: 'cash', goal: 200 });
    expect(lines()).toEqual(['月末の現金の実績を入れると、目標の 200 万円までの進み具合を言います。']);
    const dots = (): number[] => all('[data-goal-track-chart] [data-chart-series]').map((e) => e.querySelectorAll('circle').length);
    expect(all('[data-goal-track-chart] [data-chart-series]').map((e) => e.dataset.chartSeries)).toEqual(['計画', '実績', '目標']);
    expect(dots()).toEqual([36, 0, 36]);
    // 開いた月は 4 か月目 (計画 470)。実績 500 → 差 +30 → 3 年目の終わりは 150 + 30 = 180。
    await set('月末の現金の実績 (万円)', '500');
    expect(lines()).toEqual([
      '2027年7月の月末の現金は 500 万円です (目標は 200 万円)。',
      '計画との差がそのまま続くと、3年目の終わりは 180 万円で、目標に 20 万円足りません。',
    ]);
    expect(dots()).toEqual([36, 1, 36]);
    expect(q('[data-goal-track-chart] [data-chart-bar]')).toBeNull();
    expect(all('[data-goal-track-chart] [data-chart-x-label]').map((e) => e.textContent).filter((l) => l !== '')).toEqual(['2027/4', '2027/10', '2028/4', '2028/10', '2029/4', '2029/10']);
  });

  it('★ 目標の年を 1 年目にすると、1 年目の終わりの現金と比べ、目標の線は 12 か月目まで引く', async () => {
    await mount('2027-04', '2027-08-10', { goalKind: 'cash', goal: 200, goalYear: '1' });
    const dots = (): number[] => all('[data-goal-track-chart] [data-chart-series]').map((e) => e.querySelectorAll('circle').length);
    expect(dots()).toEqual([36, 0, 12]);
    expect(q('[data-goal-track-chart] figcaption')?.textContent).toBe('月末の現金の計画・実績（3 年ぶん）と、目標の線（1年目の終わりまで）');
    // 開いた月は 4 か月目 (計画 470)。実績 500 → 差 +30 → 1 年目の終わり (12 か月目・計画 390) は 420。
    await set('月末の現金の実績 (万円)', '500');
    expect(lines()).toEqual([
      '2027年7月の月末の現金は 500 万円です (目標は 200 万円)。',
      '計画との差がそのまま続くと、1年目の終わりは 420 万円で、目標に届きます。',
    ]);
    expect(dots()).toEqual([36, 1, 12]);
  });

  it('利益の目標の図の名前と断りは、目標の年で言う', async () => {
    const caption = (): string => q('[data-goal-track-chart] figcaption')?.textContent ?? '';
    const over = { goalKind: 'profit', goal: 300, goalYear: '2' };
    await mount('', '2027-08-10', over, computeFundPlan({ ...planOf(), ...over }, RATES));
    expect(lines()).toEqual(['実績 (売上・仕入れ・人件費・経費) を入れると、いまの調子が続いたときの 2年目の利益を言います。']);
    expect(caption()).toBe('2年目の利益（税金を引いた後）の目標・計画・いまの調子');
    expect(q('[data-goal-track-chart]')?.textContent).toContain('「いまの調子」は、2 年目の終わりまでに実績を入れた月の 実績 ÷ 計画 が、2 年目まで続くと置いて、税金まで数え直した数です。');
    expect(q('[data-goal-track] h4')?.textContent).toBe('目標までの進み具合');
  });

  it('利益の目標: 売上の実績を打つと、いまの調子の見込みと、あとどれだけ動かすかが、その場で変わる', async () => {
    const over = { goalKind: 'profit', goal: 300 };
    const real = computeFundPlan({ ...planOf(), ...over }, RATES);
    await mount('', '2027-08-10', over, real);
    expect(lines()).toEqual(['実績 (売上・仕入れ・人件費・経費) を入れると、いまの調子が続いたときの 3年目の利益を言います。']);
    const bars = (): (string | undefined)[] => all('[data-goal-track-chart] [data-chart-bar]').map((e) => e.dataset.chartBar);
    expect(bars()).toEqual(['目標', '計画']);
    // 1 か月目の売上の計画は 80.9 万円。実績 121.35 万円 (1.5 倍) → 目標に届く見込み。
    await set('売上の実績 (万円)', '121.35');
    expect(lines()).toEqual([
      '実績を入れた月の調子 (売上は計画の 150%) が 3 年目まで続くと、3年目の利益 (税金を引いた後) は 789 万円の見込みです。',
      '目標の 300 万円に届く見込みです。',
    ]);
    expect(bars()).toEqual(['目標', '計画', 'いまの調子']);
    await set('売上の実績 (万円)', '64.72');
    expect(lines()[0]).toContain('売上は計画の 80%');
    expect(lines()[1]).toMatch(/^目標の 300 万円に [0-9,]+ 万円足りません。$/);
    expect(lines()[2]).toMatch(/^この調子から目標に届くには、売上をさらに \d+% 増やすか、人件費と経費をさらに \d+% 減らすか、売上を \d+% 増やして人件費と経費も \d+% 減らすことが要ります。/);
    expect(q('[data-goal-track-chart] [data-line-chart]')).toBeNull();
  });
  it('利益の目標: いまの調子では足りないとき、届く道ごとに、数字を計画の欄へ入れるボタンを出す', async () => {
    const over = { goalKind: 'profit', goal: 300 };
    const base = { ...planOf(), ...over };
    await mount('', '2027-08-10', over, computeFundPlan(base, RATES));
    const buttons = (): (string | undefined)[] => all('[data-goal-track-apply-route]').map((e) => e.dataset.goalTrackApplyRoute);
    // 実績が無い間は、出さない。
    expect(buttons()).toEqual([]);
    await set('売上の実績 (万円)', '121.35');
    // 届く見込みのときも、出さない。
    expect(buttons()).toEqual([]);
    await set('売上の実績 (万円)', '64.72');
    expect(buttons()).toEqual(['sales', 'costs', 'both']);
    expect(all('[data-goal-track-apply-route]').map((e) => [e.textContent, e.getAttribute('aria-label')])).toEqual([
      ['売上を増やす道を欄に入れる', 'いまの調子から「売上を増やす」道の数字を計画の欄に入れる'],
      ['人件費と経費を減らす道を欄に入れる', 'いまの調子から「人件費と経費を減らす」道の数字を計画の欄に入れる'],
      ['売上を増やし、費用も減らす道を欄に入れる', 'いまの調子から「売上を増やし、費用も減らす」道の数字を計画の欄に入れる'],
    ]);
    expect(text('[data-goal-track-apply]')).toContain('保存するまで、計画は変わりません。');
    await click('[data-goal-track-apply-route="costs"]');
    expect(applied).toHaveBeenCalledTimes(1);
    const target = applied.mock.calls[0]![0];
    // 売上は 8 割の調子に置き直し (600 → 480)、人件費と経費を減らした計画。3 年目の利益は目標以上。
    expect([target.salesReduced1, target.labor1 < base.labor1, target.other1 < base.other1]).toEqual([480, true, true]);
    expect(computeFundPlan(target, RATES).years[2]!.afterTax).toBeGreaterThanOrEqual(300);
    // 親が計画を変えていない間は、入れたとは言わない。
    expect(q('[data-goal-track-applied]')).toBeNull();
  });

  it('利益の目標: 欄に入れた数字が計画の欄に在る間だけ、入れたことを言う', async () => {
    const start: FundPlan = { ...planOf(), goalKind: 'profit', goal: 300 };
    let setPlan: (p: FundPlan) => void = () => undefined;
    function Parent(): ReactElement {
      const [plan, set] = useState(start);
      setPlan = set;
      return createElement(FundCyclePanel, { plan, rates: RATES, result: computeFundPlan(plan, RATES), today: '2027-08-10', onApply: set });
    }
    root = createRoot(container);
    await act(async () => root!.render(createElement(Parent)));
    await settleUntil(() => q('[data-cycle-save]') !== null, '輪の欄が開く');
    await set('売上の実績 (万円)', '64.72');
    expect(q('[data-goal-track-applied]')).toBeNull();
    await click('[data-goal-track-apply-route="sales"]');
    expect(text('[data-goal-track-applied]')).toBe('上の計画の欄に入れました。数字を確かめて、計画を保存すると、次の輪からこの計画と比べます。');
    expect(q('[data-goal-track-applied]')!.getAttribute('role')).toBe('status');
    // いまの調子の見込みは、足りないまま (計画だけが、目標に届く数字になった)。
    expect(lines()[1]).toMatch(/^目標の 300 万円に [0-9,]+ 万円足りません。$/);
    // 計画の欄の数字を、その後に変えたら、言わない。
    const k = FUND_PLAN_NUMBER_KEYS[0]!;
    await act(async () => setPlan({ ...start, [k]: start[k] + 1 }));
    expect(q('[data-goal-track-applied]')).toBeNull();
  });

  it('現金の目標では、欄に入れるボタンを出さない', async () => {
    await mount('2027-04', '2027-08-10', { goal: 2000 });
    await set('売上の実績 (万円)', '50');
    await set('月末の現金の実績 (万円)', '100');
    expect(q('[data-goal-track]')).not.toBeNull();
    expect(q('[data-goal-track-apply]')).toBeNull();
  });
});
