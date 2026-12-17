/** @vitest-environment jsdom */
/**
 * 食品の製造販売・飲食店の画面 (2026-12-13 · 利用者の依頼「これらの事業をアプリに入れ、その事業に必要と
 * 思われる機能を作って」)。
 *
 * 5 つの面 (レシピ原価 / 食品表示 / 衛生管理の記録 / 許可・届出 / 定款の事業目的) を切り替え、どの面も描いたまま
 * (`hidden`) にする。実物の画面を描き、実際に打って押して、保管層へ入って一覧に出ることを見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FoodPage } from '../FoodPage';
import { FOOD_VIEWS } from '../../data/screenViews';
import { navigateTo, _resetNavigationIntentForTests } from '../../navigate';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { FOOD_HYGIENE_COLLECTION, FOOD_PERMITS_COLLECTION, FOOD_PURCHASES_COLLECTION, FOOD_RECIPES_COLLECTION, HYGIENE_CHECKS } from '../../data/foodBusiness';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement, waitForText } from '../../__tests__/jsdomWait';
import { addIsoDays } from '../../../shared/isoDate';
import { localIsoDate } from '../../../shared/localDate';

let container: HTMLDivElement;
let root: Root | null = null;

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

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  _resetNavigationIntentForTests();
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
  await act(async () => root!.render(createElement(FoodPage)));
  await waitForElement(() => container.querySelector('[data-food-views]'), '食品の画面の面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null => q('[data-food-view][aria-pressed="true"]')?.getAttribute('data-food-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-food-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-food-panel') ?? '');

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

describe('食品の製造販売・飲食店 —— 5 つの面を切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定はレシピ原価だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-food-view]')).map((b) => b.textContent);
    expect(labels).toEqual(FOOD_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('recipe');
    expect(shownPanels()).toEqual(['recipe']);
  });

  it('押すと面が替わり、他の面は描いたまま隠れる', async () => {
    await mount();
    await click(q('[data-food-view="permits"]'), '許可・届出のボタン');
    expect(pressed()).toBe('permits');
    expect(shownPanels()).toEqual(['permits']);
    expect(container.querySelectorAll('[data-food-panel]').length).toBe(FOOD_VIEWS.length);
  });

  it('★ 「今やること」から面を名指して開ける (知らない面は既定へ)', async () => {
    navigateTo('food', { view: 'hygiene' });
    await mount();
    expect(pressed()).toBe('hygiene');
    await act(async () => root!.unmount());
    root = null;
    navigateTo('food', { view: 'nope' });
    await mount();
    expect(pressed()).toBe('recipe');
  });
});

describe('レシピ原価', () => {
  it('★ 材料を入れて足すと保管され、1 個の原価と原価率が出る', async () => {
    await mount();
    typeInto('品名', '鮭弁当');
    typeInto('売値', '500');
    typeInto('1 回でできる数', '10');
    typeInto('材料 1 の名前', '米');
    typeInto('材料 1 の仕入れ値', '400');
    typeInto('材料 1 の仕入れた量', '1000');
    typeInto('材料 1 の使う量', '500');
    await click(q('[data-food-add-recipe]'), 'レシピを足すボタン');
    await waitForElement(() => q('[data-food-recipe-cost]'), 'レシピの原価');
    expect(q('[data-food-recipe-cost]')!.textContent).toContain('原価率 4.0%');
    const stored = await getRecordStore().list(FOOD_RECIPES_COLLECTION);
    expect(stored.length).toBe(1);
  });

  it('★ 材料が 1 つも無ければ断り、保管しない', async () => {
    await mount();
    typeInto('品名', 'おにぎり');
    typeInto('売値', '150');
    await click(q('[data-food-add-recipe]'), 'レシピを足すボタン');
    await waitForText(() => container.textContent ?? '', '材料を 1 つ以上入力してください');
    expect((await getRecordStore().list(FOOD_RECIPES_COLLECTION)).length).toBe(0);
  });
});

describe('衛生管理の記録', () => {
  it('★ 自分で入れた目安を超えた温度に印が付き、今日の記録が済んだと言う', async () => {
    navigateTo('food', { view: 'hygiene' });
    await mount();
    expect(q('[data-food-sanitation-fact]')).not.toBeNull();
    typeInto('冷蔵庫の温度', '12');
    typeInto('冷蔵庫の目安', '10');
    await click(q('[data-food-add-hygiene]'), '衛生の記録を足すボタン');
    await waitForElement(() => q('[data-food-hygiene-row]'), '衛生の記録の行');
    const row = q('[data-food-hygiene-row]')!.textContent ?? '';
    expect(row).toContain('冷蔵 12℃ ⚠ 目安を超えています');
    expect(row).toContain('未確認');
    expect(q('[data-food-hygiene-today]')!.textContent).not.toContain('まだ');
  });

  it('★ 6 つの確認を記録し、毎月の振り返りが確かめなかった項目を日数で数える', async () => {
    const opened: string[] = [];
    (globalThis as unknown as { serviceHub: { openExternal: (u: string) => Promise<void> } }).serviceHub.openExternal = (u) => {
      opened.push(u);
      return Promise.resolve();
    };
    navigateTo('food', { view: 'hygiene' });
    await mount();
    expect(q('[data-food-hygiene-review-empty]')).not.toBeNull();
    const boxes = [...container.querySelectorAll<HTMLInputElement>('[data-food-hygiene-check]')];
    expect(boxes.map((b) => b.getAttribute('data-food-hygiene-check'))).toEqual(['handwash', 'healthCheck', 'receiving', 'crossContamination', 'utensils', 'toilet']);
    expect(boxes.every((b) => !b.checked)).toBe(true);
    for (const b of boxes) if (b.getAttribute('data-food-hygiene-check') !== 'utensils') await click(b, `確認欄 ${b.getAttribute('data-food-hygiene-check')}`);
    await click(q('[data-food-add-hygiene]'), '衛生の記録を足すボタン');
    await waitForElement(() => q('[data-food-hygiene-month]'), '振り返りの月');
    const stored = (await getRecordStore().list(FOOD_HYGIENE_COLLECTION)).map((r) => r.data);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ handwash: true, healthCheck: true, receiving: true, crossContamination: true, utensils: false, toilet: true });
    expect(q('[data-food-hygiene-row]')!.textContent).toContain('未確認: 器具の洗浄・消毒');
    const month = q('[data-food-hygiene-month]')!;
    expect(month.getAttribute('data-food-hygiene-month')).toBe(localIsoDate().slice(0, 7));
    expect(month.textContent).toContain('記録 1 日');
    expect(month.textContent).toContain('確かめなかった日: 器具の洗浄・消毒 1 日');
    // 記録した後は確認欄が空に戻る (次の日の記録が前の日の印を引き継がない)。
    expect([...container.querySelectorAll<HTMLInputElement>('[data-food-hygiene-check]')].every((b) => !b.checked)).toBe(true);
    await click(q('[data-food-hygiene-handbook]'), '手引書を開くボタン');
    expect(opened).toEqual(['https://www.mhlw.go.jp/content/11130500/001190337.pdf']);
  });

  it('★ 振り返りから記録用紙を開いて印刷でき、戻ると打ちかけの入力が残っている', async () => {
    const today = localIsoDate();
    await getRecordStore().insert(FOOD_HYGIENE_COLLECTION, { date: today, fridgeC: 3, handwash: true, healthCheck: true, toilet: false });
    navigateTo('food', { view: 'hygiene' });
    await mount();
    await waitForElement(() => q('[data-food-hygiene-open-sheet]'), '記録用紙を開くボタン');
    typeInto('気づいたこと', '書きかけ');
    await click(q(`[data-food-hygiene-open-sheet="${today.slice(0, 7)}"]`), '記録用紙を開くボタン');
    const sheet = await waitForElement(() => q('[data-food-hygiene-sheet]'), '記録用紙');
    // 記録用紙は自分で保管層を読む —— 記録が届くまで待つ (空の月を測らない)。
    await waitForElement(() => q('[data-food-hygiene-sheet-row][data-recorded="yes"]'), '記録のある行');
    expect(sheet.textContent).toContain(`${Number(today.slice(0, 4))}年${Number(today.slice(5, 7))}月`);
    const rows = [...container.querySelectorAll('[data-food-hygiene-sheet-row]')];
    const lastDay = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate();
    expect(rows).toHaveLength(lastDay);
    const mine = rows.find((r) => r.getAttribute('data-food-hygiene-sheet-row') === today)!;
    expect(mine.getAttribute('data-recorded')).toBe('yes');
    expect([...mine.querySelectorAll('td')].map((td) => td.textContent)).toEqual([String(Number(today.slice(8))), '3', '', '○', '○', '', '', '', '×', '']);
    expect(q('[data-food-hygiene-sheet-review]')!.textContent).toContain('確かめなかった日: トイレの洗浄・消毒 1 日');
    // 見出しの列は最小の幅の印を持つ (温度 2 列・点検は項目の数だけ) —— 無いと見出しが 1 字ずつ縦に折れる。
    const heads = [...sheet.querySelectorAll('.food-sheet-table thead th')];
    expect(heads.map((h) => h.className)).toEqual(['', 'food-sheet-temp', 'food-sheet-temp', ...HYGIENE_CHECKS.map(() => 'food-sheet-check'), '']);
    expect(heads.flatMap((h) => h.getAttribute('data-food-hygiene-sheet-check') ?? [])).toEqual(HYGIENE_CHECKS.map((c) => c.key));
    // 画面の残りは描いたまま隠す (印刷にも出ない)。
    expect(q('[data-food-views]')!.closest('[hidden]')).not.toBeNull();
    let printed = 0;
    const original = window.print;
    window.print = () => {
      printed += 1;
    };
    try {
      await click(q('[data-food-hygiene-print]'), '印刷のボタン');
    } finally {
      window.print = original;
    }
    expect(printed).toBe(1);
    await click(q('[data-food-hygiene-sheet-close]'), '戻るボタン');
    expect(q('[data-food-hygiene-sheet]')).toBeNull();
    expect(q('[data-food-views]')!.closest('[hidden]')).toBeNull();
    expect((container.querySelector<HTMLInputElement>('input[aria-label="気づいたこと"]'))!.value).toBe('書きかけ');
  });

  it('目安を入れていなければ温度を判定しない (値を作らない)', async () => {
    navigateTo('food', { view: 'hygiene' });
    await mount();
    typeInto('冷蔵庫の温度', '12');
    await click(q('[data-food-add-hygiene]'), '衛生の記録を足すボタン');
    await waitForElement(() => q('[data-food-hygiene-row]'), '衛生の記録の行');
    expect(q('[data-food-hygiene-row]')!.textContent).not.toContain('目安を超えています');
  });
});

describe('許可・届出', () => {
  it('★ 期限を過ぎた許可は「過ぎています」と出る', async () => {
    const today = localIsoDate();
    await getRecordStore().insert(FOOD_PERMITS_COLLECTION, { name: '飲食店営業許可', expiresOn: addIsoDays(today, -3)! });
    navigateTo('food', { view: 'permits' });
    await mount();
    await waitForElement(() => q('[data-food-permit-row]'), '許可の行');
    expect(q('[data-food-permit-row]')!.getAttribute('data-food-permit-state')).toBe('expired');
    expect(q('[data-food-permit-row]')!.textContent).toContain('期限を 3 日過ぎています');
  });
});

describe('食品表示 (2026-12-15)', () => {
  it('★ 印を付けた原材料を、表示が義務の物と推奨の物に分けて言う。カシューナッツは経過措置を添える', async () => {
    await mount();
    await click(q('[data-food-view="labeling"]'), '食品表示の面のボタン');
    expect(shownPanels()).toEqual(['labeling']);
    expect(q('[data-food-allergen-result]')?.textContent).toBe('まだ印がありません。');
    for (const n of ['小麦', 'アーモンド', 'カシューナッツ']) await click(q(`input[data-food-allergen="${n}"]`), n);
    expect(q('[data-food-allergen-required]')?.textContent).toBe('表示が義務: 小麦・カシューナッツ');
    expect(q('[data-food-allergen-recommended]')?.textContent).toBe('表示が推奨: アーモンド');
    expect(q('[data-food-allergen-cashew]')?.textContent).toContain('令和10年3月31日');
    // もう一度押すと外れる。
    await click(q('input[data-food-allergen="カシューナッツ"]'), 'カシューナッツ');
    expect(q('[data-food-allergen-required]')?.textContent).toBe('表示が義務: 小麦');
    expect(q('[data-food-allergen-cashew]')).toBeNull();
    await click(q('input[data-food-allergen="小麦"]'), '小麦');
    expect(q('[data-food-allergen-required]')?.textContent).toBe('表示が義務: ありません');
  });

  it('★ 確証済みの事実 2 件を出典つきで出し、出典は OS のブラウザで開く', async () => {
    const opened: string[] = [];
    const hub = (globalThis as unknown as { serviceHub: { openExternal: (u: string) => Promise<void> } }).serviceHub;
    const prev = hub.openExternal;
    hub.openExternal = (u: string) => { opened.push(u); return Promise.resolve(); };
    try {
      await mount();
      expect(q('[data-food-fact="allergen"]')?.textContent).toContain('カシューナッツ の 9 品目');
      expect(q('[data-food-fact="nutrition"]')?.textContent).toContain('食塩相当量');
      const first = q('[data-food-fact="allergen"] button');
      await click(first, '出典のボタン');
      expect(opened).toEqual(['https://www.caa.go.jp/policies/policy/food_labeling/food_sanitation/allergy/']);
    } finally {
      hub.openExternal = prev;
    }
  });
});

describe('品ごとにアレルギーの原材料を記録する (2026-12-15)', () => {
  it('★ 印を付けて記録すると保管され、品の行に義務・推奨が出る。「食品表示」の面で品を選ぶと印が写る', async () => {
    await mount();
    typeInto('品名', '鮭弁当');
    typeInto('売値', '500');
    typeInto('1 回でできる数', '10');
    typeInto('材料 1 の名前', '米');
    typeInto('材料 1 の仕入れ値', '400');
    typeInto('材料 1 の仕入れた量', '1000');
    typeInto('材料 1 の使う量', '500');
    for (const n of ['卵', 'さけ']) await click(q(`input[data-food-recipe-allergen="${n}"]`), n);
    expect(q('[data-food-recipe-allergens] summary')?.textContent).toContain('2 個に印');
    await click(q('[data-food-add-recipe]'), 'レシピを足すボタン');
    await waitForElement(() => q('[data-food-recipe-allergen-line]'), '品の行のアレルギー');
    expect(q('[data-food-recipe-allergen-line]')!.textContent).toBe('アレルギー表示 —— 義務: 卵 / 推奨: さけ');
    const stored = await getRecordStore().list(FOOD_RECIPES_COLLECTION);
    expect((stored[0]!.data as { allergens?: unknown }).allergens).toEqual(['卵', 'さけ']);
    // 記録したら印は外れる (次の品へ持ち越さない)。
    expect(q('[data-food-recipe-allergens] summary')?.textContent).toContain('0 個に印');
    // 「食品表示」の面で品を選ぶと、その品の印が写る。
    await click(q('[data-food-view="labeling"]'), '食品表示の面のボタン');
    const select = await waitForElement(() => container.querySelector<HTMLSelectElement>('select[data-food-labeling-recipe]'), '品の選択');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, stored[0]!.id);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(q('[data-food-allergen-required]')?.textContent).toBe('表示が義務: 卵');
    expect(q('[data-food-allergen-recommended]')?.textContent).toBe('表示が推奨: さけ');
  });

  it('★ 印の欄が無い (前の) 記録は何も言わず、「食品表示」の面の選択にも並べない', async () => {
    await getRecordStore().insert(FOOD_RECIPES_COLLECTION, { name: '前の品', price: 100, yields: 1, ingredients: [{ name: '米', cost: 1, purchased: 1, used: 1 }] });
    await mount();
    await waitForElement(() => q('[data-food-recipe-cost]'), '前の品の原価');
    expect(q('[data-food-recipe-allergen-line]')).toBeNull();
    expect(q('select[data-food-labeling-recipe]')).toBeNull();
  });
});

describe('食材の仕入れ (2026-12-15)', () => {
  it('★ 仕入れを記録すると一覧と月の合計に出て、レシピの材料へ「仕入れから写す」で金額と量が入る', async () => {
    await mount();
    await click(q('[data-food-view="purchases"]'), '食材の仕入れの面のボタン');
    expect(shownPanels()).toEqual(['purchases']);
    typeInto('仕入れた日', '2026-12-10');
    typeInto('仕入れた食材', '米');
    typeInto('仕入れた量', '5000');
    typeInto('量の単位', 'g');
    typeInto('仕入れの金額', '2,500');
    await click(q('[data-food-add-purchase]'), '仕入れを記録するボタン');
    await waitForElement(() => q('[data-food-purchase-row]'), '仕入れの行');
    expect(q('[data-food-purchase-saved]')?.textContent).toBe('「米」の仕入れを記録しました。');
    expect(q('[data-food-purchase-month="2026-12"]')?.textContent).toContain('1 件');
    const stored = await getRecordStore().list(FOOD_PURCHASES_COLLECTION);
    expect(stored.map((r) => r.data)).toEqual([{ date: '2026-12-10', item: '米', qty: 5000, unit: 'g', cost: 2500 }]);

    await click(q('[data-food-view="recipe"]'), 'レシピ原価の面のボタン');
    typeInto('材料 1 の名前', '米');
    await click(q('[data-food-copy-purchase="0"]'), '仕入れから写すボタン');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="材料 1 の仕入れ値"]')!.value).toBe('2500');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="材料 1 の仕入れた量"]')!.value).toBe('5000');
    expect(q('[data-food-copy-note="0"]')?.textContent).toBe('2026-12-10 の仕入れを写しました (単位: g)。');
  });

  it('★ 名前が合う仕入れが無ければ写さず、理由を言う', async () => {
    await mount();
    await click(q('[data-food-copy-purchase="0"]'), '仕入れから写すボタン');
    expect(q('[data-food-copy-note="0"]')?.textContent).toBe('先に材料の名前を書いてください。');
    typeInto('材料 1 の名前', '鮭');
    await click(q('[data-food-copy-purchase="0"]'), '仕入れから写すボタン');
    expect(q('[data-food-copy-note="0"]')?.textContent).toBe('「鮭」の仕入れの記録がありません (名前は書いたとおりに比べます)。');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="材料 1 の仕入れ値"]')!.value).toBe('');
  });
});
