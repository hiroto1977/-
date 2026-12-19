/** @vitest-environment jsdom */
/**
 * 毎日の点検の画面 (2026-12-16)。実物の画面を描き、実際に打って押して、保管層へ入って一覧に出ることを見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DailyChecksPage } from '../DailyChecksPage';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { DAILY_CHECK_ITEMS_COLLECTION, DAILY_CHECK_LOGS_COLLECTION, MAX_CHECK_ITEMS } from '../../data/dailyChecks';
import { DAILY_CHECK_EXAMPLES } from '../../../shared/dailyChecksGuide';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil, waitForElement } from '../../__tests__/jsdomWait';
import { localIsoDate } from '../../../shared/localDate';
import { loadDailyCheckRest } from '../../data/dailyCheckRestStore';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  container.remove();
});

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(DailyChecksPage)));
  await waitForElement(() => container.querySelector('[data-daily-check-today]'), '今日の点検の知らせ');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const all = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(sel));

async function click(el: HTMLElement | null, label: string): Promise<void> {
  if (el === null) throw new Error(`${label} が無い`);
  await act(async () => el.click());
}

/** React の制御された欄へ打つ (値の tracker を通すため prototype の setter → input)。 */
function typeInto(label: string, value: string): void {
  const el = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (el === null) throw new Error(`欄「${label}」が無い`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function addItem(label: string): Promise<void> {
  await act(async () => typeInto('足す項目', label));
  await click(q('[data-daily-check-add-item]'), '項目を足すボタン');
}

const itemTexts = (): string[] => all('[data-daily-check-item] span').map((s) => s.textContent ?? '');
const boxLabels = (): string[] => all('[data-daily-check-box]').map((b) => b.getAttribute('data-daily-check-box') ?? '');

describe('毎日の点検 —— 項目を自分で決める', () => {
  it('項目が無いうちは、記録の欄を出さずに項目を足すよう案内する', async () => {
    await mount();
    expect(q('[data-daily-check-no-items]')).not.toBeNull();
    expect(q('[data-daily-check-record]')).toBeNull();
    expect(q('[data-daily-check-empty]')).not.toBeNull();
    expect(q('[data-daily-check-review-empty]')).not.toBeNull();
    expect(q('[data-daily-check-today]')!.textContent).toContain('まだ');
  });

  it('項目を足すと、足した順に一覧と今日の点検の欄に出て、保管層に入る', async () => {
    await mount();
    await addItem('火の元を確かめた');
    await settleUntil(() => itemTexts().length === 1, '1 つ目の項目');
    await addItem('戸締まりをした');
    await settleUntil(() => itemTexts().length === 2, '2 つ目の項目');
    expect(itemTexts()).toEqual(['火の元を確かめた', '戸締まりをした']);
    expect(boxLabels()).toEqual(['火の元を確かめた', '戸締まりをした']);
    expect(q('[data-daily-check-no-items]')).toBeNull();
    expect(container.querySelector<HTMLInputElement>('input[aria-label="足す項目"]')!.value).toBe('');
    const stored = await getRecordStore().list(DAILY_CHECK_ITEMS_COLLECTION);
    expect(stored.map((r) => r.data.label).sort()).toEqual(['戸締まりをした', '火の元を確かめた']);
  });

  it('★ 同じ名前の 2 つ目・空の名前は断り、保管層へ入れない', async () => {
    await mount();
    await addItem('火の元を確かめた');
    await settleUntil(() => itemTexts().length === 1, '1 つ目の項目');
    await addItem('火の元を確かめた');
    const err = await waitForElement(() => q('[data-daily-check-item-error]'), '項目の断り');
    expect(err.textContent).toBe('「火の元を確かめた」は既に項目にあります');
    await addItem('   ');
    await settleUntil(() => q('[data-daily-check-item-error]')?.textContent === '項目の名前が未入力です', '空の名前の断り');
    expect(await getRecordStore().list(DAILY_CHECK_ITEMS_COLLECTION)).toHaveLength(1);
  });

  it('★ 重複は購読の写しではなく保管層の今で決める (別の所で足された同じ項目を 2 つにしない)', async () => {
    await mount();
    // 画面の購読を外してから保管層へ直に入れる = 別のタブが足した形 (画面の一覧には出ていない)。
    _resetCollectionSubscribersForTests();
    await getRecordStore().insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '火の元を確かめた' });
    expect(itemTexts()).toEqual([]);
    await addItem('火の元を確かめた');
    const err = await waitForElement(() => q('[data-daily-check-item-error]'), '項目の断り');
    expect(err.textContent).toBe('「火の元を確かめた」は既に項目にあります');
    expect(await getRecordStore().list(DAILY_CHECK_ITEMS_COLLECTION)).toHaveLength(1);
  });

  it('★ 数の天井も保管層の今で決める', async () => {
    const store = getRecordStore();
    for (let i = 0; i < MAX_CHECK_ITEMS; i += 1) await store.insert(DAILY_CHECK_ITEMS_COLLECTION, { label: `項目${i + 1}` });
    await mount();
    await settleUntil(() => itemTexts().length === MAX_CHECK_ITEMS, '上限いっぱいの項目');
    await addItem('もう 1 つ');
    const err = await waitForElement(() => q('[data-daily-check-item-error]'), '項目の断り');
    expect(err.textContent).toContain(`項目は ${MAX_CHECK_ITEMS} 個までです`);
    expect(await store.list(DAILY_CHECK_ITEMS_COLLECTION)).toHaveLength(MAX_CHECK_ITEMS);
  });

  it('例は押すと項目に足され、足した例は押せなくなる', async () => {
    await mount();
    const example = DAILY_CHECK_EXAMPLES[0]!.items[0]!;
    const btn = q(`[data-daily-check-example="${example}"]`) as HTMLButtonElement | null;
    expect(btn?.disabled).toBe(false);
    await click(btn, '例のボタン');
    await settleUntil(() => itemTexts().length === 1, '例から足した項目');
    expect(itemTexts()).toEqual([example]);
    expect((q(`[data-daily-check-example="${example}"]`) as HTMLButtonElement).disabled).toBe(true);
    expect(all('[data-daily-check-example]')).toHaveLength(DAILY_CHECK_EXAMPLES.flatMap((g) => g.items).length);
  });

  it('項目を外すと一覧と今日の欄から消える', async () => {
    await mount();
    await addItem('火の元を確かめた');
    await settleUntil(() => itemTexts().length === 1, '1 つ目の項目');
    await click(q('[aria-label="項目「火の元を確かめた」を外す"]'), '外すボタン');
    await settleUntil(() => itemTexts().length === 0, '外した後の一覧');
    expect(boxLabels()).toEqual([]);
    expect(await getRecordStore().list(DAILY_CHECK_ITEMS_COLLECTION)).toEqual([]);
  });
});

describe('毎日の点検 —— 記録して振り返る', () => {
  async function withItems(...labels: string[]): Promise<void> {
    await mount();
    for (const [i, label] of labels.entries()) {
      await addItem(label);
      await settleUntil(() => itemTexts().length === i + 1, `項目 ${label}`);
    }
  }

  it('印を付けた項目は「確かめた」、付けなかった項目は「確かめなかった」として残り、振り返りに数えられる', async () => {
    await withItems('火の元を確かめた', '戸締まりをした');
    const today = localIsoDate();
    await click(q('[data-daily-check-box="火の元を確かめた"]'), '確認欄');
    await act(async () => typeInto('気づいたこと', '裏口の鍵が固い'));
    await click(q('[data-daily-check-record]'), '記録するボタン');
    const row = await waitForElement(() => q('[data-daily-check-row]'), '記録の行');
    expect(row.textContent).toContain(today);
    expect(row.textContent).toContain('確かめなかった: 戸締まりをした');
    expect(row.textContent).toContain('裏口の鍵が固い');
    expect(q('[data-daily-check-saved]')!.textContent).toBe(`${today} の点検を記録しました。`);
    expect(q('[data-daily-check-today]')!.textContent).toBe(`今日 (${today}) の記録はあります。`);
    const month = await waitForElement(() => q('[data-daily-check-month]'), '振り返りの月');
    expect(month.getAttribute('data-daily-check-month')).toBe(today.slice(0, 7));
    expect(month.textContent).toContain('記録 1 日');
    expect(month.textContent).toContain('確かめなかった日: 戸締まりをした 1 日');
    // 記録した後は欄が空に戻る。
    expect(all('[data-daily-check-box]').every((b) => !(b as HTMLInputElement).checked)).toBe(true);
    expect(container.querySelector<HTMLInputElement>('input[aria-label="気づいたこと"]')!.value).toBe('');
    const stored = await getRecordStore().list(DAILY_CHECK_LOGS_COLLECTION);
    expect(stored.map((r) => r.data)).toEqual([
      {
        date: today,
        checks: [
          { label: '火の元を確かめた', ok: true },
          { label: '戸締まりをした', ok: false },
        ],
        note: '裏口の鍵が固い',
      },
    ]);
  });

  it('全部に印を付けた日は「すべて確かめた」と出て、振り返りは「確かめなかった項目なし」', async () => {
    await withItems('火の元を確かめた', '戸締まりをした');
    for (const b of all('[data-daily-check-box]')) await click(b, '確認欄');
    await click(q('[data-daily-check-record]'), '記録するボタン');
    const row = await waitForElement(() => q('[data-daily-check-row]'), '記録の行');
    expect(row.textContent).toContain('2 項目すべて確かめた');
    const month = await waitForElement(() => q('[data-daily-check-month]'), '振り返りの月');
    expect(month.textContent).toContain('確かめなかった項目なし');
  });

  it('★ 項目を外しても、過去の記録はその日の項目の名前のまま残る', async () => {
    await withItems('火の元を確かめた', '戸締まりをした');
    await click(q('[data-daily-check-record]'), '記録するボタン');
    await waitForElement(() => q('[data-daily-check-row]'), '記録の行');
    await click(q('[aria-label="項目「戸締まりをした」を外す"]'), '外すボタン');
    await settleUntil(() => itemTexts().length === 1, '外した後の一覧');
    expect(q('[data-daily-check-row]')!.textContent).toContain('確かめなかった: 火の元を確かめた・戸締まりをした');
    expect(q('[data-daily-check-month]')!.textContent).toContain('戸締まりをした 1 日');
  });

  it('暦に無い日は断り、保管層へ入れない', async () => {
    await withItems('火の元を確かめた');
    await act(async () => typeInto('記録した日', ''));
    await click(q('[data-daily-check-record]'), '記録するボタン');
    const err = await waitForElement(() => q('[data-daily-check-error]'), '記録の断り');
    expect(err.textContent).toBe('記録した日は YYYY-MM-DD 形式で入力してください');
    expect(await getRecordStore().list(DAILY_CHECK_LOGS_COLLECTION)).toEqual([]);
  });

  it('記録の × で消せる・日付が読めない記録は振り返りに入れず数を言う', async () => {
    const store = getRecordStore();
    await store.insert(DAILY_CHECK_LOGS_COLLECTION, { date: '2026-02-31', checks: [{ label: '火の元', ok: false }] });
    await mount();
    await waitForElement(() => q('[data-daily-check-row]'), '記録の行');
    expect(q('[data-daily-check-unreadable]')!.textContent).toContain('日付が読めない記録が 1 件');
    expect(q('[data-daily-check-review-empty]')).not.toBeNull();
    await click(q('[aria-label="2026-02-31 の記録を消す"]'), '消すボタン');
    await settleUntil(() => q('[data-daily-check-row]') === null, '消した後の一覧');
    expect(q('[data-daily-check-unreadable]')).toBeNull();
    expect(await store.list(DAILY_CHECK_LOGS_COLLECTION)).toEqual([]);
  });

  it('壊れた保管値 (項目の名前が物・結果が配列でない) でも画面は描ける', async () => {
    const store = getRecordStore();
    await store.insert(DAILY_CHECK_ITEMS_COLLECTION, { label: { a: 1 } } as never);
    await store.insert(DAILY_CHECK_LOGS_COLLECTION, { date: 42, checks: 'x', note: { a: 1 } } as never);
    await mount();
    await waitForElement(() => q('[data-daily-check-row]'), '記録の行');
    expect(q('[data-daily-check-row]')!.textContent).toContain('(日付が読めません)');
    expect(q('[data-daily-check-row]')!.textContent).toContain('項目が読めません');
    expect(itemTexts()).toEqual(['(名前が読めません)']);
    expect(boxLabels()).toEqual([]);
  });
});

describe('毎日の点検 —— 記録用紙 (1 か月分を印刷)', () => {
  const today = localIsoDate();
  const month = today.slice(0, 7);

  it('★ 振り返りの月から開くと、その月の全部の日・番号の付いた項目・記録した日の印が出て、戻ると打ちかけの入力が残る', async () => {
    const store = getRecordStore();
    await store.insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '火の元を確かめた' });
    await store.insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '戸締まりをした' });
    await store.insert(DAILY_CHECK_LOGS_COLLECTION, {
      date: today,
      checks: [
        { label: '火の元を確かめた', ok: true },
        { label: '戸締まりをした', ok: false },
      ],
      note: '裏口の鍵が固い',
    });
    await mount();
    await waitForElement(() => q('[data-daily-check-box]'), '確認欄');
    await act(async () => typeInto('気づいたこと', '打ちかけ'));
    await click(await waitForElement(() => q(`[data-daily-check-open-sheet="${month}"]`), '記録用紙を開くボタン'), '記録用紙を開くボタン');
    const sheet = await waitForElement(() => q('[data-daily-check-sheet]'), '記録用紙');
    expect(sheet.getAttribute('data-daily-check-sheet')).toBe(month);
    await waitForElement(() => q('[data-daily-check-sheet-row][data-recorded="yes"]'), '記録のある行');
    expect(q('[data-daily-check-sheet-legend]')!.textContent).toBe('点検の項目: 1 火の元を確かめた / 2 戸締まりをした');
    expect(all('[data-daily-check-sheet] thead th').map((th) => th.textContent)).toEqual(['日', '1', '2', '気づいたこと']);
    // 列が少ない月は表 1 つ (分けた印は出さない)。
    expect(all('[data-daily-check-sheet-table]')).toHaveLength(1);
    expect(q('[data-daily-check-sheet-part]')).toBeNull();
    const rows = all('[data-daily-check-sheet-row]');
    const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
    expect(rows).toHaveLength(days);
    const mine = rows.find((r) => r.getAttribute('data-daily-check-sheet-row') === today)!;
    expect(Array.from(mine.querySelectorAll('td')).map((td) => td.textContent)).toEqual([String(Number(today.slice(8))), '○', '×', '裏口の鍵が固い']);
    expect(rows.filter((r) => r.getAttribute('data-recorded') === 'yes')).toHaveLength(1);
    expect(q('[data-daily-check-sheet-review]')!.textContent).toBe('記録 1 日・確かめなかった日: 戸締まりをした 1 日');
    // 用紙を開いている間、ふだんの画面は隠す (印刷に出ない)。
    expect((q('[data-daily-check-today]')!.closest('div[hidden]') as HTMLElement | null) !== null).toBe(true);

    const printed = vi.fn();
    const original = window.print;
    window.print = printed;
    try {
      await click(q('[data-daily-check-print]'), '印刷のボタン');
      expect(printed).toHaveBeenCalledTimes(1);
    } finally {
      window.print = original;
    }

    await click(q('[data-daily-check-sheet-close]'), '戻るボタン');
    expect(q('[data-daily-check-sheet]')).toBeNull();
    expect(q('[data-daily-check-today]')!.closest('div[hidden]')).toBeNull();
    expect(container.querySelector<HTMLInputElement>('input[aria-label="気づいたこと"]')!.value).toBe('打ちかけ');
  });

  it('今月の記録がまだ無くても、項目が在れば今月の用紙を開ける (全部の行が手で書く欄)', async () => {
    await getRecordStore().insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '火の元を確かめた' });
    await mount();
    const open = await waitForElement(() => q(`[data-daily-check-open-sheet="${month}"]`), '今月の用紙を開くボタン');
    expect(open.textContent).toBe(`今月 (${month}) の記録用紙を開く`);
    await click(open, '今月の用紙を開くボタン');
    await waitForElement(() => q('[data-daily-check-sheet-row]'), '用紙の行');
    await settleUntil(() => q('[data-daily-check-sheet-legend]')?.textContent === '点検の項目: 1 火の元を確かめた', '項目の番号');
    expect(all('[data-daily-check-sheet-row]').every((r) => r.getAttribute('data-recorded') === 'no')).toBe(true);
    expect(q('[data-daily-check-sheet-review]')!.textContent).toBe('この月の記録はありません。');
  });

  it('★ 月の途中で項目を入れ替えて列が 60 になった月は、表を 2 つに分ける (1 つの表に並べると紙の幅を超える)', async () => {
    const set = (prefix: string) => Array.from({ length: 30 }, (_, i) => ({ label: `${prefix}${i + 1}`, ok: i % 2 === 0 }));
    // 1 日は入れ替える前の 30 項目・2 日は入れ替えた後の 30 項目 (列は日付の古い順に決まる)。
    await getRecordStore().insert(DAILY_CHECK_LOGS_COLLECTION, { date: `${month}-01`, checks: set('甲'), note: '入れ替える前' });
    await getRecordStore().insert(DAILY_CHECK_LOGS_COLLECTION, { date: `${month}-02`, checks: set('乙') });
    await mount();
    await click(await waitForElement(() => q(`[data-daily-check-open-sheet="${month}"]`), '記録用紙を開くボタン'), '記録用紙を開くボタン');
    await waitForElement(() => q('[data-daily-check-sheet-row][data-recorded="yes"]'), '記録のある行');
    const tables = all('[data-daily-check-sheet-table]');
    expect(tables.map((t) => t.getAttribute('data-daily-check-sheet-table'))).toEqual(['1', '2']);
    expect(all('[data-daily-check-sheet-part]').map((p) => p.textContent)).toEqual(['項目 1〜30 (表 1 / 2)', '項目 31〜60 (表 2 / 2)']);
    const heads = tables.map((t) => Array.from(t.querySelectorAll('thead th')).map((th) => th.textContent));
    const nums = (from: number): string[] => Array.from({ length: 30 }, (_, i) => String(from + i));
    // 「気づいたこと」は最初の表にだけ置く。
    expect(heads).toEqual([['日', ...nums(1), '気づいたこと'], ['日', ...nums(31)]]);
    // どちらの表も、同じ日の並び (1 か月分の行)。
    const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
    expect(tables.map((t) => t.querySelectorAll('[data-daily-check-sheet-row]').length)).toEqual([days, days]);
    const cells = (t: HTMLElement, day: string): string[] =>
      Array.from(t.querySelector(`[data-daily-check-sheet-row="${month}-${day}"]`)!.querySelectorAll('td')).map((td) => td.textContent ?? '');
    const marks = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? '○' : '×'));
    const blank = Array.from({ length: 30 }, () => '');
    expect(cells(tables[0]!, '01')).toEqual(['1', ...marks, '入れ替える前']);
    expect(cells(tables[0]!, '02')).toEqual(['2', ...blank, '']);
    expect(cells(tables[1]!, '01')).toEqual(['1', ...blank]);
    expect(cells(tables[1]!, '02')).toEqual(['2', ...marks]);
  });

  it('項目が 1 つも無ければ、今月の用紙を開くボタンを出さない', async () => {
    await mount();
    expect(q('[data-daily-check-open-sheet]')).toBeNull();
  });
});

describe('定休日を選ぶ (2026-12-18)', () => {
  it('7 つの曜日のボタンが在り、押すと休みになって端末に残る。もう 1 度押すと外れる', async () => {
    await mount();
    const days = all('[data-daily-check-rest-day]');
    expect(days.map((b) => b.textContent)).toEqual(['日', '月', '火', '水', '木', '金', '土']);
    expect(days.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    await click(q('[data-daily-check-rest-day="0"]'), '日曜');
    expect(q('[data-daily-check-rest-day="0"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(loadDailyCheckRest().rest.closedWeekdays).toEqual([0]);
    // 開き直しても残る。
    await act(async () => root!.unmount());
    root = null;
    await mount();
    expect(q('[data-daily-check-rest-day="0"]')?.getAttribute('aria-pressed')).toBe('true');
    await click(q('[data-daily-check-rest-day="0"]'), '日曜');
    expect(loadDailyCheckRest().rest.closedWeekdays).toEqual([]);
  });
});
