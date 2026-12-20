/**
 * @vitest-environment jsdom
 *
 * パーソナルエージェントの記憶 (2026-12-20)。実物の AI コンシェルジュに「覚えて」「何を覚えてる？」「N 番を忘れて」と打ち、
 * **この端末の保管層だけ**で覚え・答え・忘れること (橋の invoke = 網への道を 1 回も通らない) と、
 * 記憶の言い回しでない文は今までの経路へ渡ること (出来る事を崩さない) を見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ChatbotWidget } from '../ChatbotWidget';
import { getRecordStore } from '../../data/store';
import { AGENT_MEMORY_COLLECTION, AGENT_MEMORY_LABEL } from '../../data/agentMemory';
import { AGENT_BRIEFING_LABEL } from '../../data/agentBriefing';
import { DEADLINE_SETTINGS_KEY } from '../../data/deadlineStore';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement, waitForText } from '../../__tests__/jsdomWait';

if (!('scrollTo' in Element.prototype)) {
  (Element.prototype as unknown as Record<string, unknown>).scrollTo = () => {};
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let invoked: string[] = [];

beforeEach(async () => {
  await resetRecordStore();
  invoked = [];
  (window as unknown as Record<string, unknown>).serviceHub = {
    fetchSnapshot: async () => ({ ok: true, data: {} }),
    invoke: async (service: string, action: string) => {
      if (service === 'assistant' && action === 'providers') return { ok: true, data: { providers: [] } };
      invoked.push(`${service}/${action}`);
      return { ok: true, data: { text: 'LLM の答え' } };
    },
  };
});

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  container?.remove();
  root = null;
  container = null;
  delete (window as unknown as Record<string, unknown>).serviceHub;
  localStorage.clear();
});

async function ask(text: string): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  const el = container;
  await act(async () => {
    root = createRoot(el);
    root.render(createElement(ChatbotWidget));
  });
  const fab = await waitForElement(() => el.querySelector('button'), 'AI コンシェルジュのボタン');
  await act(async () => { fab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const input = await waitForElement<HTMLInputElement>(() => el.querySelector('input'), 'チャットの入力欄');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = await waitForElement(
    () => Array.from(el.querySelectorAll('button')).find((b) => b.textContent === '送信') ?? null,
    '送信ボタン',
  );
  await act(async () => { send.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  return el;
}


async function say(el: HTMLElement, text: string): Promise<void> {
  const input = el.querySelector('input')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = Array.from(el.querySelectorAll('button')).find((b) => b.textContent === '送信')!;
  await act(async () => { send.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

async function memories(): Promise<string[]> {
  const rows = await getRecordStore().list<Record<string, unknown>>(AGENT_MEMORY_COLLECTION);
  return rows.map((r) => String(r.data.text)).sort();
}

describe('AI コンシェルジュ — パーソナルエージェントの記憶', () => {
  it('★ 覚えて → 一覧 → 1 件忘れる。どれも保管層だけで済み、網へ出ない', async () => {
    const el = await ask('「朝は 9 時から作業する」と覚えて');
    await waitForText(() => el.textContent ?? '', '覚えました:「朝は 9 時から作業する」');
    expect(el.textContent ?? '').toContain(AGENT_MEMORY_LABEL);
    expect(await memories()).toEqual(['朝は 9 時から作業する']);

    await say(el, '覚えて: 取引先 A社の締めは 20 日');
    await waitForText(() => el.textContent ?? '', '覚えました:「取引先 A社の締めは 20 日」');

    await say(el, '何を覚えてる？');
    await waitForText(() => el.textContent ?? '', '覚えていること (2 件 · この端末の中だけ)');
    const t = el.textContent ?? '';
    expect(t).toContain('1. 朝は 9 時から作業する');
    expect(t).toContain('2. 取引先 A社の締めは 20 日');

    await say(el, '1 番を忘れて');
    await waitForText(() => el.textContent ?? '', '1 番「朝は 9 時から作業する');
    expect(await memories()).toEqual(['取引先 A社の締めは 20 日']);
    expect(invoked).toEqual([]);
  });

  it('★ 秘密は覚えない (保管層に 1 件も入らない)', async () => {
    const el = await ask('パスワードは abc123 だと覚えて');
    await waitForText(() => el.textContent ?? '', '秘密は覚えません');
    expect(await memories()).toEqual([]);
    expect(invoked).toEqual([]);
  });

  it('★ 全部忘れるは確認を挟む —— 1 度目は消さず、「はい、全部忘れて」で消す。ほかの言葉で取りやめる', async () => {
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: 'A', savedAt: '2026-12-01' });
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: 'B', savedAt: '2026-12-02' });
    const el = await ask('全部忘れて');
    await waitForText(() => el.textContent ?? '', '2 件をすべて忘れます。元に戻せません');
    expect(await memories()).toEqual(['A', 'B']);
    // ほかの言葉で取りやめ —— 続けて「全部忘れて」と言っても、もう一度確認から始める
    await say(el, '何を覚えてる？');
    await waitForText(() => el.textContent ?? '', '覚えていること (2 件');
    await say(el, 'はい、全部忘れて');
    await waitForText(() => (el.textContent ?? '').split('すべて忘れます').length > 2 ? 'twice' : '', 'twice');
    expect(await memories()).toEqual(['A', 'B']);
    await say(el, 'はい、全部忘れて');
    await waitForText(() => el.textContent ?? '', '覚えていたこと 2 件をすべて忘れました');
    expect(await memories()).toEqual([]);
  });

  it('★ 範囲外の番号は断り、何も消さない', async () => {
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: 'A', savedAt: '2026-12-01' });
    const el = await ask('5 番を忘れて');
    await waitForText(() => el.textContent ?? '', '5 番の記憶はありません (いま覚えているのは 1〜1 番)');
    expect(await memories()).toEqual(['A']);
  });

  it('★ 危機の言葉は記憶より先に寄り添いへ (覚えない)', async () => {
    const el = await ask('死にたいと覚えて');
    await waitForText(() => el.textContent ?? '', '相談');
    expect(await memories()).toEqual([]);
  });

  it('★ 「〜について覚えてる？」は覚えたことから探し、一覧と同じ番号で答える。網へ出ない', async () => {
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: '朝は 9 時から作業する', savedAt: '2026-12-01' });
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: '取引先 A社の締めは 20 日', savedAt: '2026-12-02' });
    const el = await ask('A社について覚えてる？');
    await waitForText(() => el.textContent ?? '', '「A社」について覚えていること (1 件');
    const t = el.textContent ?? '';
    expect(t).toContain('2. 取引先 A社の締めは 20 日');
    expect(t).not.toContain('朝は 9 時から作業する');
    await say(el, 'C社について覚えてる？');
    await waitForText(() => el.textContent ?? '', '「C社」について覚えていることはありません');
    expect(invoked).toEqual([]);
  });

  it('対照: 記憶の言い回しでない文は今までどおり (自由質問は LLM へ回る)', async () => {
    const el = await ask('量子力学について教えて');
    await waitForText(() => el.textContent ?? '', 'LLM の答え');
    expect(invoked.length).toBeGreaterThan(0);
    expect(await memories()).toEqual([]);
  });
});

describe('AI コンシェルジュ — パーソナルエージェントの今日の用事 (段 2)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('★ 「おはよう」で近い期限と覚えている件数を言う。網へ出ない', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 0, 7, 9, 0, 0));
    localStorage.setItem(DEADLINE_SETTINGS_KEY, JSON.stringify({ entity: 'sole-proprietor', withholding: 'monthly' }));
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: 'A', savedAt: '2026-12-01' });
    const el = await ask('おはよう');
    await waitForText(() => el.textContent ?? '', '今日の用事です。');
    const t = el.textContent ?? '';
    expect(t).toContain('源泉所得税の納付 (12 月に差し引いた分) —— 2027-01-10 (あと 3 日)');
    expect(t).toContain('覚えていることが 1 件あります');
    expect(t).toContain(AGENT_BRIEFING_LABEL);
    expect(invoked).toEqual([]);
  });

  it('★ 期限のカレンダーを使っていなければ、選ぶ場所を言う', async () => {
    const el = await ask('今日の用事を教えて');
    await waitForText(() => el.textContent ?? '', '期限はまだ数えていません');
    expect(el.textContent ?? '').not.toContain('覚えていることが');
    expect(invoked).toEqual([]);
  });

  it('対照: ゴールコーチの「今日の予定」は今日の用事にしない', async () => {
    const el = await ask('今日の予定');
    await waitForText(() => el.textContent ?? '', 'ゴールコーチ');
    expect(el.textContent ?? '').not.toContain(AGENT_BRIEFING_LABEL);
  });
});
