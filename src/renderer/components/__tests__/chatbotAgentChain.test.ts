/**
 * @vitest-environment jsdom
 *
 * パーソナルエージェントの複数の手順 (2026-12-20 · 段 4)。実物の AI コンシェルジュに「売上の合計を #general に送って」と打ち、
 * 数字を端末の記録から調べ、**送る前に**確認の窓で送る中身 (送り先と本文) を見せ、「実行」を押したときだけ送ること
 * (やめれば 1 回も送らない) を見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ChatbotWidget } from '../ChatbotWidget';
import { getRecordStore } from '../../data/store';
import { AGENT_CHAIN_LABEL } from '../../data/agentChain';
import { SALES_COLLECTION } from '../../data/sales';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement, waitForText } from '../../__tests__/jsdomWait';

if (!('scrollTo' in Element.prototype)) {
  (Element.prototype as unknown as Record<string, unknown>).scrollTo = () => {};
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let invoked: string[] = [];
let sentPayloads: Record<string, unknown>[] = [];

beforeEach(async () => {
  await resetRecordStore();
  invoked = [];
  sentPayloads = [];
  (window as unknown as Record<string, unknown>).serviceHub = {
    fetchSnapshot: async () => ({ ok: true, data: {} }),
    invoke: async (service: string, action: string, payload?: Record<string, unknown>) => {
      if (service === 'assistant' && action === 'providers') return { ok: true, data: { providers: [] } };
      invoked.push(`${service}/${action}`);
      if (payload) sentPayloads.push(payload);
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



const SALES = { date: '2026-04-01', channel: 'amazon', amount: 120000, orders: 3, note: 'x' };

async function clickButton(el: HTMLElement, label: string): Promise<void> {
  const b = await waitForElement(
    () => Array.from(el.querySelectorAll('button')).find((x) => x.textContent === label) ?? null,
    `「${label}」のボタン`,
  );
  await act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

describe('AI コンシェルジュ — 調べて送る (段 4 · 送る前に確認)', () => {
  beforeEach(async () => {
    await getRecordStore().insert(SALES_COLLECTION, SALES);
  });

  it('★ 数字を調べて見せ、確認の窓に送り先と本文を並べる。押すまで送らない', async () => {
    const el = await ask('売上の合計を Slack の #general に送って');
    await waitForText(() => el.textContent ?? '', 'この内容を Slack の #general に送ります');
    const dialog = await waitForElement(() => el.querySelector('[role="alertdialog"]'), '実行確認');
    const preview = dialog.querySelector('[data-write-preview]')?.textContent ?? '';
    expect(preview).toContain('#general');
    expect(preview).toContain('120,000');
    expect(el.textContent ?? '').toContain(AGENT_CHAIN_LABEL);
    expect(invoked).toEqual([]);
  });

  it('★ 「実行」を押したときだけ、見せた本文を Slack へ送る', async () => {
    const el = await ask('売上の合計を Slack の #general に送って');
    await waitForElement(() => el.querySelector('[role="alertdialog"]'), '実行確認');
    await clickButton(el, '実行');
    await waitForText(() => (invoked.includes('slack/send-message') ? 'sent' : ''), 'sent');
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]!.channel).toBe('#general');
    expect(String(sentPayloads[0]!.text)).toContain('120,000');
  });

  it('★ 「やめる」を押すと 1 回も送らない', async () => {
    const el = await ask('売上の合計を Slack の #general に送って');
    await waitForElement(() => el.querySelector('[role="alertdialog"]'), '実行確認');
    await clickButton(el, 'やめる');
    await waitForText(() => (el.querySelector('[role="alertdialog"]') === null ? 'closed' : ''), 'closed');
    expect(invoked).toEqual([]);
  });

  it('対照: 送ると言わない数字の問いは、今までどおり答えるだけで確認を出さない', async () => {
    const el = await ask('売上の合計は？');
    await waitForText(() => el.textContent ?? '', '120,000');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked).toEqual([]);
  });
});
