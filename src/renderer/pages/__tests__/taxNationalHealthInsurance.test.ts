/** @vitest-environment jsdom */
/**
 * **税務ページの ⑬ 国民健康保険料** (2026-12-19 · 利用者の依頼「オススメで」)。
 *
 * `taxNationalHealthInsurance.ts` は 2026-12-19 まで画面から呼ばれていなかった。「退職金・譲渡・年金ほか」の面に
 * 欄を足し、台帳 (設定の数値パラメータ「国民健康保険」) の料率と限度額で計算する。
 *
 * 見る物 (実物の画面を描いて打つ):
 *   - 既定の入力で、4 区分と合計が手の計算と一致する (令和8年度 特別区の基準)
 *   - 40〜64 歳に印を付けると介護分が足される
 *   - 18 歳未満の人数は子ども・子育て支援金分の均等割だけを 0 にする
 *   - 加入者数が読めない・18 歳未満が加入者数を超えるときは計算せずに理由を言う
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TaxPage } from '../TaxPage';
import { _resetRecordStoreForTests } from '../../data/store';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { jpy } from '../../../shared/formatters';
import { nationalHealthInsurance } from '../../../shared/taxNationalHealthInsurance';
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
const section = (): string => container.querySelector('[data-tax-nhi]')?.textContent ?? '';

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
  await waitForText(text, '⑬ 国民健康保険料の試算');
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

/** ⑬ の中の `<Stat label=…>` の値。 */
function stat(label: string): string {
  const scope = container.querySelector('[data-tax-nhi]');
  if (!scope) throw new Error('⑬ の結果が無い');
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

describe('税務ページ ⑬ 国民健康保険料', () => {
  it('既定の入力 (総所得 400 万・1 人・40 歳未満) は手の計算と一致する', async () => {
    await mount();
    // 賦課基準額 3,570,000
    //   医療分   268,107 + 47,600 = 315,707 → 315,700
    //   支援金分  99,960 + 17,600 = 117,560 → 117,500
    //   子ども分   9,639 +  1,873 =  11,512 →  11,500
    expect(stat('医療分')).toBe(jpy(315_700));
    expect(stat('後期高齢者支援金分')).toBe(jpy(117_500));
    expect(stat('介護分 (40〜64 歳)')).toBe(jpy(0));
    expect(stat('子ども・子育て支援金分')).toBe(jpy(11_500));
    expect(stat('国民健康保険料 (年額)')).toBe(jpy(444_700));
    expect(section()).toContain(`賦課基準額 ${jpy(3_570_000)}`);
  });

  it('40〜64 歳に印を付けると介護分が足される', async () => {
    await mount();
    const box = Array.from(container.querySelectorAll('label'))
      .find((l) => (l.textContent ?? '').includes('40〜64 歳の人がいる'))
      ?.querySelector('input');
    if (!box) throw new Error('介護分の印が無い');
    await act(async () => {
      box.click();
    });
    // 介護分 86,751 + 17,800 = 104,551 → 104,500
    await waitForText(section, jpy(549_200));
    expect(stat('介護分 (40〜64 歳)')).toBe(jpy(104_500));
  });

  it('18 歳未満の人数は子ども・子育て支援金分の均等割だけを減らす', async () => {
    await mount();
    await type('国保の加入者数 (人)', '3');
    await type('うち 18 歳未満 (人)', '2');
    const want = nationalHealthInsurance({ totalIncome: 4_000_000, members: 3, childrenUnder18: 2 });
    const noKids = nationalHealthInsurance({ totalIncome: 4_000_000, members: 3 });
    expect(want.childSupport).toBeLessThan(noKids.childSupport);
    expect(want.medical).toBe(noKids.medical);
    await waitForText(section, jpy(want.total));
    expect(stat('子ども・子育て支援金分')).toBe(jpy(want.childSupport));
    expect(stat('医療分')).toBe(jpy(noKids.medical));
  });

  it('★ 小学校に入る前の子は、医療分と支援金分の均等割が半分になる (2026-12-21)', async () => {
    await mount();
    await type('国保の加入者数 (人)', '3');
    await type('うち 18 歳未満 (人)', '2');
    await type('うち小学校に入る前 (人)', '1');
    const want = nationalHealthInsurance({ totalIncome: 4_000_000, members: 3, childrenUnder18: 2, preschoolChildren: 1 });
    const noPreschool = nationalHealthInsurance({ totalIncome: 4_000_000, members: 3, childrenUnder18: 2 });
    expect(want.medical).toBeLessThan(noPreschool.medical);
    await waitForText(section, jpy(want.total));
    expect(stat('医療分')).toBe(jpy(want.medical));
    expect(stat('後期高齢者支援金分')).toBe(jpy(want.support));
    expect(stat('子ども・子育て支援金分')).toBe(jpy(noPreschool.childSupport));
  });

  it('対照: 小学校に入る前の人数が 18 歳未満の人数を超えると計算せずに理由を言う', async () => {
    await mount();
    await type('うち小学校に入る前 (人)', '1');
    await waitForText(text, 'うち小学校に入る前の人数は、0 から 18 歳未満の人数までの整数で入力してください。');
    expect(container.querySelector('[data-tax-nhi]')).toBeNull();
  });

  it('★ 65 歳以上の人の年金所得を入れると、軽減の判定で 15 万円まで引く (55 万円・1 人: 5 割 → 7 割)', async () => {
    await mount();
    await type('総所得金額等 (年・円)', '550000');
    await waitForText(() => stat('低所得の世帯の軽減'), '5割');
    await type('65 歳以上の人の年金所得 (1 人目・円・任意)', '550000');
    await waitForText(() => stat('低所得の世帯の軽減'), '7割');
    const want = nationalHealthInsurance({ totalIncome: 550_000, members: 1, over65PensionIncomes: [550_000] });
    expect(stat('国民健康保険料 (年額)')).toBe(jpy(want.total));
  });

  it('対照: 年金所得の合計が総所得金額等を超えると計算せずに理由を言う', async () => {
    await mount();
    await type('総所得金額等 (年・円)', '100000');
    await type('65 歳以上の人の年金所得 (1 人目・円・任意)', '200000');
    await waitForText(text, '65 歳以上の人の年金所得の合計が、総所得金額等を超えています');
    expect(container.querySelector('[data-tax-nhi]')).toBeNull();
  });

  it('18 歳未満が加入者数を超えると計算せずに理由を言う', async () => {
    await mount();
    await type('うち 18 歳未満 (人)', '2');
    await waitForText(text, 'うち 18 歳未満の人数は、0 から加入者数までの整数で入力してください。');
    expect(container.querySelector('[data-tax-nhi-refused]')?.textContent).toContain('保険料は計算していません');
    expect(container.querySelector('[data-tax-nhi]')).toBeNull();
  });

  it('既定では軽減なしと言う', async () => {
    await mount();
    expect(stat('低所得の世帯の軽減')).toBe('なし');
  });

  it('総所得が低いと均等割が 7 割軽くなる (40 万円・1 人)', async () => {
    await mount();
    await type('総所得金額等 (年・円)', '400000');
    // 医療 14,280 → 14,200 / 支援 5,280 → 5,200 / 子ども 561.9 → 500
    await waitForText(section, jpy(19_900));
    expect(stat('低所得の世帯の軽減')).toBe('7割');
    expect(stat('医療分')).toBe(jpy(14_200));
    expect(stat('子ども・子育て支援金分')).toBe(jpy(500));
  });

  it('給与・年金をもらう人の数を判定へ渡す (63 万円・1 人: 0 人なら 5 割・3 人なら 7 割)', async () => {
    await mount();
    await type('総所得金額等 (年・円)', '630000');
    await waitForText(section, '低所得の世帯の軽減5割');
    await type('給与・年金をもらう人の数 (人)', '3');
    await waitForText(section, '低所得の世帯の軽減7割');
    const want = nationalHealthInsurance({ totalIncome: 630_000, members: 1, earners: 3 });
    expect(stat('国民健康保険料 (年額)')).toBe(jpy(want.total));
  });

  it('給与・年金をもらう人の数が整数でなければ計算せずに理由を言う', async () => {
    await mount();
    await type('給与・年金をもらう人の数 (人)', '1.5');
    await waitForText(text, '給与・年金をもらう人の数は 0 以上の整数で入力してください。');
    expect(container.querySelector('[data-tax-nhi]')).toBeNull();
  });

  it('加入者数が 0 なら計算せずに理由を言う', async () => {
    await mount();
    await type('国保の加入者数 (人)', '0');
    await waitForText(text, '加入者数は 1 以上の整数で入力してください。');
    expect(container.querySelector('[data-tax-nhi]')).toBeNull();
  });

  it('★ 後期高齢者医療へ移った家族: 期間を聞くのは国保に 1 人だけ残る世帯だけ・平等割の無い料率なら額は変わらないと言う', async () => {
    await mount();
    const phase = () => container.querySelector('[data-tax-nhi-phase]');
    expect(phase()).toBeNull();
    await type('後期高齢者医療へ移った家族 (人)', '1');
    expect(phase()).not.toBeNull();
    expect(stat('平等割の軽減')).toBe('半額');
    expect(stat('国民健康保険料 (年額)')).toBe(jpy(444_700));
    expect(section()).toContain('平等割の軽減で額は変わりません');
    await type('国保の加入者数 (人)', '2');
    expect(phase()).toBeNull();
    expect(stat('平等割の軽減')).toBe('なし');
    expect(section()).not.toContain('平等割の軽減で額は変わりません');
    // 注意書きは、入っている軽減を「入っていない」と言わない。
    expect(section()).toContain('産前産後の免除');
    expect(section()).not.toContain('未就学児の均等割の軽減・平等割は入っていません');
    await type('後期高齢者医療へ移った家族 (人)', '1.5');
    expect(text()).toContain('後期高齢者医療へ移った家族の人数は 0 以上の整数で入力してください。');
  });
});
