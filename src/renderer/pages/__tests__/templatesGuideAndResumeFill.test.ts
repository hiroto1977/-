/** @vitest-environment jsdom */
/**
 * テンプレートの画面: 使い道・使い方の説明と、履歴書から履歴書ヘッダーへ入れる口 (2026-12-17)。
 * 実物の画面を描き、実際に選んで押して、入力欄と見本の絵が変わることを見る。氏名などは架空の人 (見本)。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TemplatesPage } from '../TemplatesPage';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { RESUMES_COLLECTION, parseResume } from '../../data/resume';
import { TEMPLATE_AFTER_SAVE, TEMPLATE_STEPS, TEMPLATE_USES } from '../../data/templateGuide';
import { SNAPSHOT } from '../../data/snapshot';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil, waitForElement } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
  // 橋: 版 (ブラウザ版) と、見本の取得だけ。書き出しはこの検査では押さない。
  (window as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: async () => '0.1.0-web',
    listConfigured: async () => [],
    oauthSupported: async () => false,
    fetchSnapshot: async () => ({ ok: false, error: 'not_implemented', message: '同梱の内容を表示しています' }),
  };
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  container.remove();
  delete (window as unknown as { serviceHub?: unknown }).serviceHub;
  vi.restoreAllMocks();
});

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const all = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(sel));

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(TemplatesPage)));
  await waitForElement(() => q('[data-template-guide]'), '使い方の箱');
}

async function click(el: HTMLElement | null | undefined, label: string): Promise<void> {
  if (!el) throw new Error(`${label} が無い`);
  await act(async () => el.click());
}

/** 一覧から形を選ぶ (名前で)。 */
const pick = (label: string) =>
  click(
    all('button').find((b) => (b.textContent ?? '').startsWith(label)),
    `形「${label}」`,
  );

/** 入力欄の値 (欄の見出しで引く)。 */
function fieldValue(heading: string): string {
  const label = all('label').find((l) => (l.textContent ?? '').startsWith(heading));
  const el = label?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input[type="text"], textarea');
  if (!el) throw new Error(`欄「${heading}」が無い`);
  return el.value;
}

/** 見本の絵 (SVG) の中身。 */
const previewSvg = (alt: string): string => decodeURIComponent(container.querySelector<HTMLImageElement>(`img[alt="${alt}"]`)?.getAttribute('src') ?? '');

const saveResume = (raw: Record<string, unknown>) => getRecordStore().insert(RESUMES_COLLECTION, parseResume(raw));

describe('テンプレートの画面 —— 使い道と使い方', () => {
  it('★ 何を作る画面かと、3 手の使い方と、保存した後のことを先に言う', async () => {
    await mount();
    const guide = q('[data-template-guide]')!;
    expect(guide.textContent).toContain('この画面でできること:');
    expect(guide.textContent).toContain('飾りの画像');
    expect(all('[data-template-guide] ol li').map((li) => li.textContent)).toEqual([...TEMPLATE_STEPS]);
    expect(guide.textContent).toContain(TEMPLATE_AFTER_SAVE);
    // 使い方の箱は、形の一覧より前に在る (読んでから選ぶ)。
    const first = all('button').find((b) => (b.textContent ?? '').startsWith(SNAPSHOT.templates.templates[0]!.label))!;
    expect(guide.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('見出しは手の順 (① 形を選ぶ → できあがりの見本 → ② 文字と色を入れる → ③ 画像を保存する)', async () => {
    await mount();
    const t = container.textContent ?? '';
    const at = ['① 形を選ぶ', 'できあがりの見本', '② 文字と色を入れる', '③ 画像を保存する'].map((h) => t.indexOf(h));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('★ 選んだ形の使い道を、見本の下に出す (形を替えると文も替わる)', async () => {
    await mount();
    expect(q('[data-template-use]')!.textContent).toBe(`使い道: ${TEMPLATE_USES['presentation-cover']}`);
    await pick('履歴書ヘッダー');
    expect(q('[data-template-use]')!.textContent).toBe(`使い道: ${TEMPLATE_USES['resume-header']}`);
    await pick('請求書ヘッダー');
    expect(q('[data-template-use]')!.textContent).toBe(`使い道: ${TEMPLATE_USES['invoice-header']}`);
  });
});

describe('履歴書ヘッダー —— 履歴書から入れる', () => {
  it('履歴書ヘッダー以外の形では、履歴書から入れる口を出さない', async () => {
    await saveResume({ name: '見本 太郎' });
    await mount();
    expect(q('[data-resume-fill]')).toBeNull();
    await pick('請求書ヘッダー');
    expect(q('[data-resume-fill]')).toBeNull();
  });

  it('★ 保存した履歴書が無ければ、どこで保存すれば入れられるかを言う (押せない口を出さない)', async () => {
    await mount();
    await pick('履歴書ヘッダー');
    await waitForElement(() => q('[data-resume-fill-empty]'), '履歴書が無いときの案内');
    expect(q('[data-resume-fill-empty]')!.textContent).toBe(
      '「履歴書」の画面で履歴書を保存すると、その氏名・ふりがな・連絡先をここへ入れられます。',
    );
    expect(q('[data-resume-fill-apply]')).toBeNull();
  });

  it('★ 押すと、氏名・ふりがな・連絡先が入力欄と見本の絵に入り、何を入れたかを言う。色とブランド名は変えない', async () => {
    await saveResume({
      title: 'A社 営業職',
      name: '見本 花子',
      kana: 'みほん はなこ',
      address: '東京都見本区 1-2-3',
      phone: '03-0000-0000',
      email: 'hanako@example.com',
    });
    await mount();
    await pick('履歴書ヘッダー');
    await waitForElement(() => q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    expect(fieldValue('タイトル')).toBe('山田 太郎');
    const colorsBefore = all('input[type="color"]').map((i) => (i as HTMLInputElement).value);

    await click(q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    expect(fieldValue('タイトル')).toBe('見本 花子');
    expect(fieldValue('副題')).toBe('みほん はなこ');
    expect(fieldValue('本文')).toBe('東京都見本区 1-2-3 · 03-0000-0000 · hanako@example.com');
    expect(fieldValue('ブランド名')).toBe('');
    expect(all('input[type="color"]').map((i) => (i as HTMLInputElement).value)).toEqual(colorsBefore);
    const svg = previewSvg('履歴書ヘッダー');
    expect(svg).toContain('見本 花子');
    expect(svg).not.toContain('山田 太郎');
    expect(q('[data-resume-fill-note]')!.textContent).toBe('「A社 営業職」の氏名・ふりがな・連絡先を入れました。下の欄で直せます。');
  });

  it('★ 書いていない欄では、見本の内容を消さない (氏名だけの履歴書は、タイトルだけを替える)', async () => {
    await saveResume({ name: '見本 次郎' });
    await mount();
    await pick('履歴書ヘッダー');
    await waitForElement(() => q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    const subtitle = fieldValue('副題');
    const body = fieldValue('本文');
    await click(q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    expect(fieldValue('タイトル')).toBe('見本 次郎');
    expect(fieldValue('副題')).toBe(subtitle);
    expect(fieldValue('本文')).toBe(body);
    expect(q('[data-resume-fill-note]')!.textContent).toBe('「見本 次郎」の氏名を入れました。下の欄で直せます。');
  });

  it('★ 履歴書が 2 通あれば選べて、選んだほうが入る (初めに選ばれていないほうを選ぶ)', async () => {
    await saveResume({ title: '控え 1', name: '見本 一郎' });
    await saveResume({ title: '控え 2', name: '見本 二郎' });
    await mount();
    await pick('履歴書ヘッダー');
    const select = (await waitForElement(
      () => container.querySelector<HTMLSelectElement>('select[aria-label="氏名などを入れる履歴書"]'),
      '履歴書を選ぶ欄',
    )) as HTMLSelectElement;
    await settleUntil(() => select.options.length === 2, '履歴書 2 通');
    expect(Array.from(select.options).map((o) => o.textContent).sort()).toEqual(['控え 1', '控え 2']);
    const NAME: Readonly<Record<string, string>> = { '控え 1': '見本 一郎', '控え 2': '見本 二郎' };
    // 初めに選ばれているほうを押すと、そのほうが入る。
    const first = select.selectedOptions[0]!.textContent!;
    await click(q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    expect(fieldValue('タイトル')).toBe(NAME[first]);
    // もう一方を選んで押すと、選んだほうが入る (先頭の 1 通に決め打ちしない)。
    const other = Array.from(select.options).find((o) => o.textContent !== first)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, other.value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(select.selectedOptions[0]!.textContent).toBe(other.textContent);
    await click(q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    expect(fieldValue('タイトル')).toBe(NAME[other.textContent!]);
    expect(fieldValue('タイトル')).not.toBe(NAME[first]);
    expect(q('[data-resume-fill-note]')!.textContent).toBe(`「${other.textContent}」の氏名を入れました。下の欄で直せます。`);
  });

  it('★ 外した欄は入れない (ふりがなを外した履歴書は、副題を替えない)', async () => {
    await saveResume({ name: '見本 三郎', kana: 'みほん さぶろう', hidden: ['kana'] });
    await mount();
    await pick('履歴書ヘッダー');
    await waitForElement(() => q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    const subtitle = fieldValue('副題');
    await click(q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    expect(fieldValue('タイトル')).toBe('見本 三郎');
    expect(fieldValue('副題')).toBe(subtitle);
    expect(fieldValue('副題')).not.toContain('みほん');
  });

  it('形を替えると、入れた知らせは消える (別の形に前の知らせを残さない)', async () => {
    await saveResume({ name: '見本 太郎' });
    await mount();
    await pick('履歴書ヘッダー');
    await waitForElement(() => q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    await click(q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    expect(q('[data-resume-fill-note]')).not.toBeNull();
    await pick('請求書ヘッダー');
    await pick('履歴書ヘッダー');
    await waitForElement(() => q('[data-resume-fill-apply]'), '履歴書から入れるボタン');
    expect(q('[data-resume-fill-note]')).toBeNull();
    expect(fieldValue('タイトル')).toBe('山田 太郎');
  });
});
