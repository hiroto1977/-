/** @vitest-environment jsdom */
/**
 * 制度知識の画面を分野ごとに畳み、語で絞り込む (2026-12-12 · 利用者の依頼「UI や UX がスッキリするように」)。
 * 前は約 400 件を開いたまま並べ、スマホで約 200 枚あった。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CompliancePage } from '../CompliancePage';
import { VERIFIED_COMPLIANCE, COMPLIANCE_DOMAINS } from '../../data/complianceKnowledge';
import { matchesComplianceQuery } from '../../data/complianceSearch';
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

beforeEach(() => {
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
  await act(async () => root!.render(createElement(CompliancePage)));
  await waitForElement(() => container.querySelector('[data-compliance-search]'), '制度知識の検索欄');
}

const body = (d: string): HTMLElement => container.querySelector<HTMLElement>(`[data-compliance-domain="${d}"]`)!;
const toggle = (d: string): HTMLButtonElement => container.querySelector<HTMLButtonElement>(`[data-compliance-domain-toggle="${d}"]`)!;
const visibleFacts = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-compliance-fact]'))
    .filter((f) => !f.hidden && !(f.closest('[data-compliance-domain]') as HTMLElement).hidden)
    .map((f) => f.getAttribute('data-compliance-fact') ?? '');

async function type(value: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('[data-compliance-search]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('制度知識 —— 分野ごとに畳む', () => {
  it('既定はどの分野も閉じていて、事実は描いたまま (全件)', async () => {
    await mount();
    for (const d of COMPLIANCE_DOMAINS) {
      expect(body(d).hidden).toBe(true);
      expect(toggle(d).getAttribute('aria-expanded')).toBe('false');
      expect(toggle(d).getAttribute('aria-controls')).toBe(body(d).id);
    }
    expect(container.querySelectorAll('[data-compliance-fact]')).toHaveLength(VERIFIED_COMPLIANCE.length);
    expect(visibleFacts()).toEqual([]);
  });

  it('見出しのボタンで分野を開閉する (ほかの分野は閉じたまま)', async () => {
    await mount();
    await act(async () => toggle('labor').click());
    expect(body('labor').hidden).toBe(false);
    expect(body('tax').hidden).toBe(true);
    expect(visibleFacts()).toHaveLength(VERIFIED_COMPLIANCE.filter((c) => c.value.domain === 'labor').length);
    await act(async () => toggle('labor').click());
    expect(body('labor').hidden).toBe(true);
  });
});

describe('制度知識 —— 語で絞り込む', () => {
  it('★ 当たった事実だけが見え、当たった分野が開く (開閉のボタンは押せない)', async () => {
    await mount();
    await type('インボイス');
    const want = VERIFIED_COMPLIANCE.filter((c) => matchesComplianceQuery(c.value, 'インボイス')).map((c) => c.value.id);
    expect(want.length).toBeGreaterThan(0);
    expect(visibleFacts().sort()).toEqual([...want].sort());
    for (const d of COMPLIANCE_DOMAINS) {
      const anyHit = VERIFIED_COMPLIANCE.some((c) => c.value.domain === d && want.includes(c.value.id));
      expect(body(d).hidden).toBe(!anyHit);
      expect(toggle(d).disabled).toBe(true);
    }
    expect(container.querySelector('[data-compliance-search-note]')?.textContent).toBe(`当たった事実は ${want.length} 件です。`);
  });

  it('当たらない語では、どの分野も開かず 0 件と言う', async () => {
    await mount();
    await type('zzz存在しない語zzz');
    expect(visibleFacts()).toEqual([]);
    expect(container.querySelector('[data-compliance-search-note]')?.textContent).toBe('当たる事実はありません。');
  });

  it('語を消すと、開いていた分野の状態へ戻る', async () => {
    await mount();
    await act(async () => toggle('tax').click());
    await type('有給');
    await type('');
    expect(body('tax').hidden).toBe(false);
    expect(body('labor').hidden).toBe(true);
    expect(container.querySelector('[data-compliance-search-note]')).toBeNull();
    expect(toggle('tax').disabled).toBe(false);
  });
});
