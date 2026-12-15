/** @vitest-environment jsdom */
/**
 * 税金・社会保険の画面の 4 つの面 (2026-12-12 · 利用者の依頼「UI や UX がスッキリするように」)。
 *
 * 前は 19 の試算と案内を縦に並べ、スマホで約 23 枚あった。所得税・住民税 / 消費税 / 不動産・貿易 /
 * 節税・申告 の 4 つに分け、ボタンで切り替える。どの面も描いたまま (`hidden`) —— 切り替えても
 * 打ち込んだ値を失わない。秒単位の帯と入力の確認は面の外に置き、いつも見える。
 *
 * 2026-12-13 (利用者の依頼「推奨案で進めて」): 所得税・住民税の面がまだスマホで約 7.8 枚あったので、
 * ④〜⑨ (退職金・一時所得・譲渡・ふるさと納税・配当・年金) を「退職金・譲渡・年金ほか」の面へ分けた (5 つの面)。
 *
 * 2026-12-14 (利用者の依頼「終わったらマージして進めて」): 不動産・貿易の面がスマホで約 4.9 画面分あった
 * (⑪ 不動産 2.4 + ⑫ 貿易 2.5) ので、⑫ を「貿易」の面へ分けた (6 つの面)。
 *
 * 2026-12-15 (同じ依頼の続き): 節税・申告の面がスマホで約 4.0 画面分あり、その 4 割強 (約 1.7 画面) が
 * 給与デザイン / 福利厚生スキーム試算だったので、「給与・福利厚生」の面へ分けた (7 つの面)。
 *
 * 2026-12-15 (同じ依頼の続き): 消費税の面がスマホで約 3.7 画面分あり、その 4 割 (約 1.5 画面) が
 * ⑩-2 納付/還付の金額と時期だったので、「消費税の納付・還付」の面へ分けた (8 つの面)。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TaxPage } from '../TaxPage';
import { TAX_VIEWS } from '../../data/screenViews';
import { navigateTo, _resetNavigationIntentForTests } from '../../navigate';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement } from '../../__tests__/jsdomWait';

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
  await act(async () => root!.render(createElement(TaxPage)));
  await waitForElement(() => container.querySelector('[data-tax-views]'), '税金・社会保険の面のボタン');
}

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const pressed = (): string | null => q('[data-tax-view][aria-pressed="true"]')?.getAttribute('data-tax-view') ?? null;
const shownPanels = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-tax-panel]'))
    .filter((p) => !p.hidden)
    .map((p) => p.getAttribute('data-tax-panel') ?? '');
/** その面の中にある節の見出し。 */
const headingsIn = (key: string): string =>
  Array.from(q(`[data-tax-panel="${key}"]`)?.querySelectorAll('h2, h3') ?? [])
    .map((h) => h.textContent ?? '')
    .join(' / ');

async function click(el: HTMLElement | null, label: string): Promise<void> {
  if (el === null) throw new Error(`${label} が無い`);
  await act(async () => el.click());
}

describe('税金・社会保険 —— 19 の試算を 8 つの面に分けて切り替える', () => {
  it('面のボタンは台帳の名前と並びで出て、既定は所得税・住民税だけが見える', async () => {
    await mount();
    const labels = Array.from(container.querySelectorAll('[data-tax-view]')).map((b) => b.textContent);
    expect(labels).toEqual(TAX_VIEWS.map((v) => v.label));
    expect(pressed()).toBe('income');
    expect(shownPanels()).toEqual(['income']);
    // 8 つとも描いたまま (切り替えても中身を失わない)。
    expect(container.querySelectorAll('[data-tax-panel]')).toHaveLength(TAX_VIEWS.length);
  });

  it('どの試算も、名乗った面の中に在る', async () => {
    await mount();
    expect(headingsIn('income')).toContain('① 課税所得から所得税・住民税を試算');
    expect(headingsIn('income')).toContain('③ 全控除込みの精密試算');
    // ④〜⑨ は別の面 (2026-12-13 に所得税・住民税の面から分けた)。
    expect(headingsIn('other-income')).toContain('④ 退職所得の試算');
    expect(headingsIn('other-income')).toContain('⑦ ふるさと納税');
    expect(headingsIn('other-income')).toContain('⑨ 公的年金等の雑所得');
    expect(headingsIn('income')).not.toContain('④ 退職所得の試算');
    expect(headingsIn('consumption')).toContain('消費税の計算');
    expect(headingsIn('consumption')).toContain('⑩-3 本則課税の仕入控除税額');
    // ⑩-2 は別の面 (2026-12-15 に消費税の面から分けた)。
    expect(headingsIn('consumption-refund')).toContain('⑩-2 納付/還付の金額と時期');
    expect(headingsIn('consumption')).not.toContain('⑩-2 納付/還付の金額と時期');
    expect(headingsIn('assets')).toContain('⑪ 不動産・資産にかかる税');
    // ⑫ は別の面 (2026-12-14 に不動産の面から分けた)。
    expect(headingsIn('trade')).toContain('⑫ 貿易にかかる税');
    expect(headingsIn('assets')).not.toContain('⑫ 貿易にかかる税');
    expect(headingsIn('trade')).not.toContain('⑪ 不動産・資産にかかる税');
    expect(headingsIn('saving')).toContain('節税制度の案内');
    expect(headingsIn('saving')).toContain('公式ツールで申告・納付する');
    // 給与デザイン / 福利厚生の試算は別の面 (2026-12-15 に節税・申告の面から分けた)。
    expect(headingsIn('welfare')).toContain('給与デザイン / 福利厚生スキーム試算');
    expect(headingsIn('saving')).not.toContain('給与デザイン');
    // 消費税の節は所得税の面に混ざらない (面の境目が合っている)。
    expect(headingsIn('income')).not.toContain('消費税の計算');
  });

  it('★ 秒単位の帯は面の外に在り、どの面でも見える', async () => {
    await mount();
    const realtime = Array.from(container.querySelectorAll('h2, h3')).find((h) => h.textContent?.includes('いま この瞬間'));
    expect(realtime).toBeDefined();
    expect(realtime!.closest('[data-tax-panel]')).toBeNull();
  });

  it('★ 秒単位の帯は畳んで出し、見出しの件数は帯の行の数と一致する', async () => {
    await mount();
    const fold = q('[data-tax-realtime]');
    if (!(fold instanceof HTMLDetailsElement)) throw new Error('秒単位の帯の畳みが無い');
    expect(fold.open).toBe(false);
    const rows = fold.querySelectorAll('[data-ticker-row]').length;
    expect(rows).toBeGreaterThan(0);
    expect(fold.querySelector('summary')?.textContent).toContain(`（${rows} 項目）`);
    // 中身は描かれている (壁時計の印は畳みの中に在る —— 走査の除外が空振りしない)
    expect(fold.querySelector('[data-live-clock]')).not.toBeNull();
  });

  it('ボタンを押すとその面だけが見え、打ち込んだ値は切り替えても残る', async () => {
    await mount();
    const input = q('[data-tax-panel="income"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('所得税の面の入力欄が無い');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, '7777777');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(q('[data-tax-view="consumption"]'), '消費税のボタン');
    expect(pressed()).toBe('consumption');
    expect(shownPanels()).toEqual(['consumption']);
    await click(q('[data-tax-view="income"]'), '所得税・住民税のボタン');
    expect(shownPanels()).toEqual(['income']);
    expect(input.value).toBe('7777777');
  });

  it('★ コンシェルジュが面を名指して開けば、その面から始まる (1 度だけ)', async () => {
    navigateTo('tax', { view: 'trade' });
    await mount();
    expect(pressed()).toBe('trade');
    expect(shownPanels()).toEqual(['trade']);
    await act(async () => root!.unmount());
    root = null;
    await mount();
    expect(pressed()).toBe('income');
  });

  it('読めない面の鍵は所得税・住民税へ倒す', async () => {
    navigateTo('tax', { view: 'nope' });
    await mount();
    expect(pressed()).toBe('income');
  });
});

/**
 * 2026-12-15: 面のボタンが 1 つ増えて段が折り返し、所得税・住民税の面の「40〜64歳 (介護保険料を上乗せ)」が
 * スマホでチャットの入力欄の下へ下がった。そのチェックボックスの行は高さ 19px で 24px を割り、
 * 実機の controls suite (WCAG 2.5.8) が鳴った。
 * 位置の偶然で決まらないよう、チェックボックスを包む行はどの面でも高さ 24px 以上にする。
 */
describe('税金・社会保険 —— チェックボックスの行は押せる高さを持つ', () => {
  it('★ 描いている全部の面のチェックボックスは、包む行の高さが 24px 以上', async () => {
    await mount();
    const boxes = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    // 走査が空にならない床 (2026-12-15 の実測 20 個・畳まれた欄は出ていない)。
    expect(boxes.length).toBeGreaterThanOrEqual(18);
    const short = boxes
      .map((b) => b.closest('label'))
      .filter((l) => l === null || !(Number.parseFloat(l.style.minHeight) >= 24))
      .map((l) => l?.textContent?.trim().slice(0, 30) ?? '(行が無い)');
    expect(short).toEqual([]);
  });
});
