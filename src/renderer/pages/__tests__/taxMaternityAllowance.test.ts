/** @vitest-environment jsdom */
/**
 * **税務ページの ⑯-2 出産手当金** (2026-12-21 · 利用者の答え「進めて」)。
 *
 * 見る物 (実物の画面を描いて打つ):
 *   - 既定 (月給 30 万・単胎・遅れ 0 日) は 1 日 6,667 円 × 98 日 (産前 42・産後 56) = 653,366 円
 *   - 多胎妊娠は産前 98 日・予定日より遅れた日数は足す
 *   - 休んだ日の給与は差だけが出る
 *   - 加入 12 か月未満は 32 万円と比べて低いほう
 *   - 遅れた日数が読めなければ計算せずに理由を言う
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
const section = (): string => container.querySelector('[data-tax-maternity]')?.textContent ?? '';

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
  await waitForText(text, '⑯-2 出産手当金の試算');
}

/** ⑯-2 の節の枠 (⑯ にも同じ名前の欄があるので、節の中だけを探す)。 */
function scope(): Element {
  const box = container.querySelector('[data-tax-maternity]') ?? container.querySelector('[data-tax-maternity-refused]');
  const sectionEl = box?.parentElement;
  if (!sectionEl) throw new Error('⑯-2 の節が無い');
  return sectionEl;
}

function byLabel(label: string): HTMLInputElement {
  const found = Array.from(scope().querySelectorAll('label')).find((l) => (l.textContent ?? '').trim() === label);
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

/** ⑯-2 の中の `<Stat label=…>` の値。 */
function stat(label: string): string {
  const box = container.querySelector('[data-tax-maternity]');
  if (!box) throw new Error('⑯-2 の結果が無い');
  const hits = Array.from(box.querySelectorAll('div')).filter(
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

describe('税務ページ ⑯-2 出産手当金', () => {
  it('既定 (月給 30 万・単胎) は 1 日 6,667 円 × 98 日 = 653,366 円', async () => {
    await mount();
    expect(stat('標準報酬日額')).toBe(jpy(10_000));
    expect(stat('1 日あたりの支給額')).toBe(jpy(6_667));
    expect(stat('支給する日数')).toBe('98 日 (産前 42 日・産後 56 日)');
    expect(stat('出産手当金 (合計)')).toBe(jpy(653_366));
    expect(section()).toContain(`標準報酬月額 ${jpy(300_000)}`);
  });

  it('多胎妊娠は産前 98 日 (合計 154 日)', async () => {
    await mount();
    const box = Array.from(scope().querySelectorAll('label'))
      .find((l) => (l.textContent ?? '').includes('多胎妊娠'))
      ?.querySelector('input');
    if (!box) throw new Error('多胎妊娠の印が無い');
    await act(async () => {
      box.click();
    });
    await waitForText(section, jpy(6_667 * 154));
    expect(stat('支給する日数')).toBe('154 日 (産前 98 日・産後 56 日)');
  });

  it('予定日より遅れた日数を産前に足す', async () => {
    await mount();
    await type('予定日より遅れた日数 (日)', '5');
    await waitForText(section, jpy(6_667 * 103));
    expect(stat('支給する日数')).toBe('103 日 (産前 47 日・産後 56 日)');
  });

  it('休んだ日に給与が出ていれば差だけが出る', async () => {
    await mount();
    await type('休んだ日に出た給与 (1 日・円)', '2000');
    await waitForText(section, jpy(4_667 * 98));
    expect(stat('1 日あたりの支給額')).toBe(jpy(4_667));
  });

  it('加入 12 か月未満は 32 万円と比べて低いほう (月給 50 万)', async () => {
    await mount();
    await type('休む前の月給 (報酬月額・円)', '500000');
    const box = Array.from(scope().querySelectorAll('label'))
      .find((l) => (l.textContent ?? '').includes('加入して 12 か月未満'))
      ?.querySelector('input');
    if (!box) throw new Error('加入 12 か月未満の印が無い');
    await act(async () => {
      box.click();
    });
    await waitForText(section, `標準報酬月額 ${jpy(320_000)}`);
    expect(stat('1 日あたりの支給額')).toBe(jpy(7_113));
  });

  it('遅れた日数が整数でなければ計算せずに理由を言う', async () => {
    await mount();
    await type('予定日より遅れた日数 (日)', '2.5');
    await waitForText(text, '予定日より遅れた日数は 0 から 60 の整数で入力してください。');
    expect(container.querySelector('[data-tax-maternity-refused]')?.textContent).toContain('出産手当金は計算していません');
    expect(container.querySelector('[data-tax-maternity]')).toBeNull();
    // ⑯ (傷病手当金) は巻き込まれない
    expect(container.querySelector('[data-tax-sick]')).not.toBeNull();
  });

  it('★ 日付から数える: 予定日 6/30・出産日 7/5・6/10 から休み → 産前 26 日 (遅れ 5 日を含む) + 産後 56 日 (2026-12-21)', async () => {
    await mount();
    const dates = (): string => container.querySelector('[data-tax-maternity-dates]')?.textContent ?? '';
    expect(dates()).toContain('出産予定日を入れると');
    await type('出産予定日 (任意)', '2026-06-30');
    await type('出産日 (任意)', '2026-07-05');
    await type('産前に休み始めた日 (任意)', '2026-06-10');
    // 産前の期間 5/20〜7/5 (47 日)。6/10〜7/5 の 26 日を休んだ
    await waitForText(dates, 'そのうち休んだのは 26 日です');
    expect(dates()).toContain('2026-05-20 から 2026-07-05 まで (47 日・予定日より遅れた 5 日を含む)');
    expect(stat('支給する日数')).toBe('82 日 (産前 26 日・産後 56 日)');
    expect(stat('出産手当金 (合計)')).toBe(jpy(6_667 * 82));
  });

  it('対照: 出産予定日なしで出産日だけを入れたら計算せずに理由を言う', async () => {
    await mount();
    await type('出産日 (任意)', '2026-07-05');
    await waitForText(text, '出産予定日も入れてください');
    expect(container.querySelector('[data-tax-maternity]')).toBeNull();
  });

  it('★ 産後に早く復帰した日と、途中で出勤した日数を引く (2026-12-22)', async () => {
    await mount();
    const note = (): string => container.querySelector('[data-tax-maternity-return]')?.textContent ?? '';
    expect(note()).toBe('');
    await type('途中で出勤した日数 (日)', '3');
    await waitForText(section, '出勤した 3 日を引く');
    expect(stat('支給する日数')).toBe('95 日 (産前 42 日・産後 56 日・出勤した 3 日を引く)');
    expect(stat('出産手当金 (合計)')).toBe(jpy(6_667 * 95));
    await type('出産予定日 (任意)', '2026-06-30');
    await type('出産日 (任意)', '2026-07-05');
    // 7/6〜8/16 の 42 日 (6 週間) を休んで復帰
    await type('産後に復帰した日 (任意)', '2026-08-17');
    await waitForText(note, '復帰の前日までの 42 日');
    expect(note()).toContain('医師の判断が要ります');
    expect(stat('支給する日数')).toBe('86 日 (産前 47 日・産後 42 日・出勤した 3 日を引く)');
    expect(stat('出産手当金 (合計)')).toBe(jpy(6_667 * 86));
    // 6 週間より前の復帰は、計算はするが決まりを言う
    await type('産後に復帰した日 (任意)', '2026-08-16');
    await waitForText(note, '復帰の前日までの 41 日');
    expect(note()).toContain('産後 6 週間は本人が望んでも働けません');
  });

  it('対照: 復帰した日が出産日以前・予定日なし・出勤した日数が多すぎれば計算せずに理由を言う', async () => {
    await mount();
    await type('産後に復帰した日 (任意)', '2026-08-17');
    await waitForText(text, '復帰した日から数えるには、出産予定日も入れてください');
    await type('出産予定日 (任意)', '2026-08-17');
    await waitForText(text, '産後に復帰した日は、出産日 (まだなら予定日) より後');
    await type('産後に復帰した日 (任意)', '');
    await type('途中で出勤した日数 (日)', '99');
    await waitForText(text, '途中で出勤した日数は 0 から 98 (休んだ期間の日数) の整数');
    expect(container.querySelector('[data-tax-maternity]')).toBeNull();
    await type('途中で出勤した日数 (日)', '98');
    await waitForText(section, '出勤した 98 日を引く');
    expect(stat('出産手当金 (合計)')).toBe(jpy(0));
  });

  it('★ 健康保険組合の上乗せ: 率を入れたときだけ計算し、法定の合計は変えない (2026-12-22)', async () => {
    await mount();
    const box = () => container.querySelector('[data-tax-maternity-topup]');
    const LABEL = '健康保険組合の上乗せ: 合わせて標準報酬日額の何 % (任意)';
    expect(box()).toBeNull();
    await type(LABEL, '85');
    await waitForText(section, '上乗せ込みの合計');
    expect(stat('組合の上乗せ (1 日)')).toBe(jpy(1_833));
    expect(stat('組合の上乗せ (合計)')).toBe(jpy(1_833 * 98));
    expect(stat('出産手当金 (合計)')).toBe(jpy(6_667 * 98));
    expect(stat('上乗せ込みの合計')).toBe(jpy(8_500 * 98));
    expect(box()?.textContent).toContain('組合ごとに違います');
    expect(box()?.textContent).not.toContain('上回る分がありません');
    await type(LABEL, '60');
    await waitForText(section, '上回る分がありません');
    expect(stat('上乗せ込みの合計')).toBe(jpy(6_667 * 98));
    for (const bad of ['0', '101', 'abc']) {
      await type(LABEL, bad);
      await waitForText(text, '0 より大きく 100 以下で入力してください');
      expect(container.querySelector('[data-tax-maternity]')).toBeNull();
    }
  });
});
