/** @vitest-environment jsdom */
/**
 * 税金・社会保険の画面の「入力の確認」が、見えていない面の欄を名指すときに「その面を開く」を添える
 * (2026-12-13 · 利用者の依頼「推奨案で進めて」—— 残作業「入力の確認が隠れた面の欄を名指す」)。
 *
 * 画面を面に分けたので (`TAX_VIEWS`)、面の外 (上) に置いた「入力の確認」が名指す欄は、
 * 今は見えていない面に在ることがある。名指された人はその欄を探せない —— 札 (どの面の欄か) を
 * 指摘に付け、見えていない面の欄には「「消費税」の面を開く」を出す。
 *
 * 札は手で書くので、**札が欄の実際の置き場と一致すること**を原文で突き合わせる: 札の付いた検査の行
 * `['<面>', <値の名前>, …` ごとに、その値を表示する入力欄 (`value={<名前>}` か、表の行
 * `['…', <名前>, set…]`) が、その面の `data-tax-panel` の区画の中に在ること。
 *
 * ★ 同じ突き合わせで見つかった誤り: 消費税の「税抜金額」欄を、検査は「目標手取り (円)」と名乗っていた
 * (画面のどこにも無い欄の名前)。直した。
 */
import 'fake-indexeddb/auto';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TaxPage } from '../TaxPage';
import { TAX_VIEWS } from '../../data/screenViews';
import { _resetNavigationIntentForTests } from '../../navigate';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement } from '../../__tests__/jsdomWait';

const TAG_ROW = new RegExp(`^\\s*\\['(${TAX_VIEWS.map((v) => v.key).join('|')})', (\\w+),`);
import { readOriginalSource } from '../../../shared/__tests__/originalSource';

const SRC = readOriginalSource(path.join(__dirname, '..', 'TaxPage.tsx'));
const LINES = SRC.split('\n');

/** 札の付いた検査の行: [面, 値の名前, 行番号]。 */
function taggedEntries(): { view: string; name: string; line: number }[] {
  const out: { view: string; name: string; line: number }[] = [];
  LINES.forEach((l, i) => {
    // 札の名前は台帳から導く (手で並べると面を足した日に札の付いた行が走査から消える —— 2026-12-13 に 1 度そうなった)。
    const m = TAG_ROW.exec(l);
    if (m) out.push({ view: m[1]!, name: m[2]!, line: i + 1 });
  });
  return out;
}

/** 面の区画の [始め, 終わり) の行 (次の面の始め、無ければ末尾まで)。 */
function panelRanges(): Map<string, [number, number]> {
  const starts: { view: string; line: number }[] = [];
  LINES.forEach((l, i) => {
    const m = /data-tax-panel="([\w-]+)"/.exec(l);
    if (m) starts.push({ view: m[1]!, line: i + 1 });
  });
  const out = new Map<string, [number, number]>();
  starts.forEach((s, i) => out.set(s.view, [s.line, starts[i + 1]?.line ?? LINES.length + 1]));
  return out;
}

/** 値を表示する入力欄の行 (`value={名前}` か、表の行 `['…', 名前, set…]` —— 名前がテンプレートの行も)。 */
function fieldLines(name: string): number[] {
  const out: number[] = [];
  LINES.forEach((l, i) => {
    if (l.includes(`value={${name}}`) || new RegExp(`\\[(?:'[^']*'|\`[^\`]*\`), ${name}, set\\w+\\]`).test(l)) out.push(i + 1);
  });
  return out;
}

/** 画面の欄の名前 (`<label>` の中の文字か、表の行の先頭)。テンプレートの名前は `${` の前まで。 */
function visibleLabel(name: string): string | null {
  for (let k = 0; k < LINES.length; k++) {
    const row = new RegExp(`\\[(?:'([^']*)'|\`([^\`]*)\`), ${name}, set\\w+\\]`).exec(LINES[k]!);
    if (row) return (row[1] ?? row[2]!).split('${')[0]!;
    if (LINES[k]!.includes(`value={${name}}`)) {
      for (let j = k - 1; j > k - 10 && j >= 0; j--) {
        const t = LINES[j]!.trim();
        const own = /<label[^>]*>([^<{]+)<\/label>/.exec(t);
        if (own) return own[1]!.trim();
        if (t !== '' && !/^[<{/*]/.test(t) && !/[>{(]$/.test(t) && !t.includes('=')) return t;
      }
      return null;
    }
  }
  return null;
}

/** 検査が名乗る欄の名前 (札の行か、次の行の `label:` / `dependentCountSpec('…')`)。 */
function guardLabel(line: number): string | null {
  for (const l of [LINES[line - 1]!, LINES[line] ?? '']) {
    const m = /(?:label: '|dependentCountSpec\(')([^']*)'/.exec(l);
    if (m) return m[1]!;
  }
  return null;
}

describe('★ 検査が名乗る欄の名前は、画面の名前そのもの + 試算の番号', () => {
  // 「入力の確認」は全部の面の上に在るので、名乗る名前で画面の欄を探せなければならない (2026-12-13 まで、47 欄のうち
  // 40 欄の名前が画面と食い違っていた —— 例: 画面の「額面年収 (円)」を「給与収入 (円)」と名乗る)。
  // 同じ名前の欄が 2 つの試算に在る (② と ③ の「額面年収 (円)」) ので、前に試算の番号を付けて見分ける。
  it('★ どの検査の名前も「<番号> <画面の名前>」の形で、番号はその欄の試算の見出しに在る', () => {
    const wrong: string[] = [];
    for (const e of taggedEntries()) {
      const label = guardLabel(e.line);
      const vis = visibleLabel(e.name);
      if (label === null || vis === null) {
        wrong.push(`${e.name}: 名前が読めない (${label} / ${vis})`);
        continue;
      }
      const tmpl = vis.endsWith('・上限') ? vis.slice(0, -'・上限'.length) + ')' : vis;
      if (!label.endsWith(' ' + tmpl)) {
        wrong.push(`${e.name}: 検査「${label}」・画面「${vis}」`);
        continue;
      }
      const marker = label.slice(0, label.length - tmpl.length - 1).replace(/\([a-e]\)$/, '');
      if (marker === '' || !SRC.includes(`<Section title="${marker}`)) wrong.push(`${e.name}: 番号「${marker}」の試算が無い`);
    }
    expect(wrong).toEqual([]);
  });

  it('★ 検査の名前はどれも違う (同じ名前を 2 つの欄に付けない)', () => {
    const labels = taggedEntries().map((e) => guardLabel(e.line));
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('標本: 画面と食い違う名前は鳴る (針が的に当たる)', () => {
    const vis = visibleLabel('dGrossStr');
    expect(vis).toBe('額面年収 (円)');
    expect('③ 給与収入 (円)'.endsWith(' ' + vis)).toBe(false);
  });
});

describe('★ 札が欄の実際の置き場と一致する (原文の突き合わせ)', () => {
  it('札の付いた検査の行は 40 件以上 (走査が空虚でない床)', () => {
    expect(taggedEntries().length).toBeGreaterThanOrEqual(40);
  });

  it('面の区画は TAX_VIEWS の面と一致する (両方向)', () => {
    expect([...panelRanges().keys()].sort()).toEqual(TAX_VIEWS.map((v) => v.key).sort());
  });

  it('★ どの札も、その欄が置かれた面を名乗る', () => {
    const ranges = panelRanges();
    const wrong: string[] = [];
    for (const e of taggedEntries()) {
      const lines = fieldLines(e.name);
      const [a, b] = ranges.get(e.view)!;
      if (lines.length === 0) wrong.push(`${e.name}: 入力欄が見つからない`);
      else if (!lines.every((n) => n >= a && n < b)) wrong.push(`${e.name}: 札は ${e.view}・欄は ${lines.join(',')} 行`);
    }
    expect(wrong).toEqual([]);
  });

  it('標本: 札を誤らせた行は鳴る (針が的に当たる)', () => {
    const ranges = panelRanges();
    const [a, b] = ranges.get('assets')!;
    const ct = fieldLines('ctSalesStr');
    expect(ct.length).toBe(1);
    expect(ct.every((n) => n >= a && n < b)).toBe(false);
  });

  it('★ 消費税の税抜金額を「目標手取り」と名乗らない (画面に無い欄の名前)', () => {
    const label = /\['consumption', netStr, \{ label: '([^']*)'/.exec(SRC)?.[1];
    expect(label).toBe('消費税の計算 税抜金額 (円)');
  });
});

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

async function typeInto(el: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function press(el: HTMLElement): Promise<void> {
  await act(async () => el.click());
}

/** 消費税の面の最初の入力欄 (= 税抜金額) を読めない値にする。 */
async function breakConsumptionField(): Promise<void> {
  const input = q('[data-tax-panel="consumption"] input[type="text"]') as HTMLInputElement | null;
  expect(input).not.toBeNull();
  await typeInto(input!, '1万円くらい');
}

describe('★ 見えていない面の欄には「その面を開く」が出る (振る舞い)', () => {
  it('所得税・住民税の面にいるとき、消費税の欄の指摘に「「消費税」の面を開く」が出て、押すと開く', async () => {
    await mount();
    await breakConsumptionField();
    const summary = await waitForElement(() => q('[data-guard-summary]'), '入力の確認');
    expect(summary.textContent).toContain('消費税の計算 税抜金額 (円)');
    expect(summary.textContent).not.toContain('目標手取り');
    const go = summary.querySelector<HTMLButtonElement>('[data-guard-go]');
    expect(go?.textContent).toBe('「消費税」の面を開く');
    expect(q('[data-tax-panel="consumption"]')!.hidden).toBe(true);
    await press(go!);
    expect(q('[data-tax-panel="consumption"]')!.hidden).toBe(false);
    expect(q('[data-tax-view="consumption"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('その欄の面が見えているときは出さない (見えている欄を指して面を開かせない)', async () => {
    await mount();
    await press(q('[data-tax-view="consumption"]')!);
    await breakConsumptionField();
    const summary = await waitForElement(() => q('[data-guard-summary]'), '入力の確認');
    expect(summary.textContent).toContain('消費税の計算 税抜金額 (円)');
    expect(summary.querySelector('[data-guard-go]')).toBeNull();
  });
});
