/**
 * @vitest-environment jsdom
 *
 * パーソナルエージェントの複数の手順 (2026-12-20 · 段 4)。実物の AI コンシェルジュに「売上の合計を #general に送って」と打ち、
 * 数字を端末の記録から調べ、**送る前に**確認の窓で送る中身 (送り先と本文) を見せ、「実行」を押したときだけ送ること
 * (やめれば 1 回も送らない) を見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ChatbotWidget } from '../ChatbotWidget';
import { getRecordStore } from '../../data/store';
import { AGENT_CHAIN_LABEL } from '../../data/agentChain';
import { SECURITY_ACTION_IDS } from '../../data/agentBriefingSend';
import { AGENT_MEMORY_COLLECTION } from '../../data/agentMemory';
import { CLAIM_CASES_COLLECTION } from '../../data/claimCases';
import { COACH_STATE_KEY } from '../../data/coachStore';
import { coachTurn, dailyPlan, newCoachState, type CoachState } from '../../data/goalCoach';
import { readNextActionsNow } from '../../data/nextActionSources';
import { localIsoDate } from '../../../shared/localDate';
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

/** 開いたままの窓に続けて話す (入力欄が押せるようになるのを待つ)。 */
async function say(el: HTMLElement, text: string): Promise<void> {
  const input = await waitForElement<HTMLInputElement>(() => { const i = el.querySelector('input'); return i !== null && !i.disabled ? i : null; }, '押せる入力欄');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = await waitForElement(
    () => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '送信' && !b.disabled) ?? null,
    '押せる送信ボタン',
  );
  await act(async () => { send.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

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

  it('★ 数字をメールの下書きにする。「実行」を押したときだけ、見せた答えで作る', async () => {
    const el = await ask('売上の合計を keiri@example.com 宛のメールの下書きにして');
    await waitForText(() => el.textContent ?? '', 'メールは送りません');
    const dialog = await waitForElement(() => el.querySelector('[role="alertdialog"]'), '実行確認');
    expect(dialog.querySelector('[data-write-preview]')?.textContent ?? '').toContain(`件名: 売上 (${localIsoDate()})`);
    expect(invoked).toEqual([]);
    await clickButton(el, '実行');
    await waitForText(() => (invoked.includes('gmail/create-draft') ? 'made' : ''), 'made');
    expect(sentPayloads[0]!.to).toBe('keiri@example.com');
    expect(String(sentPayloads[0]!.body)).toContain('120,000');
  });

  it('★ 数字を Notion のページにする。「実行」を押したときだけ、見せた答えで作る (2026-12-28)', async () => {
    const el = await ask(`売上の合計を Notion のページにして https://www.notion.so/My-Page-${'0123456789abcdef'.repeat(2)}`);
    await waitForText(() => el.textContent ?? '', 'この内容で Notion のページを作ります');
    const dialog = await waitForElement(() => el.querySelector('[role="alertdialog"]'), '実行確認');
    expect(dialog.querySelector('[data-write-preview]')?.textContent ?? '').toContain(`件名: 売上 (${localIsoDate()})`);
    expect(invoked).toEqual([]);
    await clickButton(el, '実行');
    await waitForText(() => (invoked.includes('notion/create-page') ? 'made' : ''), 'made');
    expect(sentPayloads[0]!.parentPageId).toBe('0123456789abcdef'.repeat(2));
    expect(String(sentPayloads[0]!.body)).toContain('120,000');
  });

  it('★ 数字を Notion のページにする頼みに親のページのリンクが無ければ、言い方を案内して確認を出さない', async () => {
    const el = await ask('売上の合計を Notion のページにして');
    await waitForText(() => el.textContent ?? '', '親にする Notion のページのリンクを 1 つだけ貼ってください (見つかりませんでした)。例: 売上の合計を Notion のページにして');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked).toEqual([]);
  });

  // 親のページが読める形 (確認へ進む道) と、読めない形 (言い方の案内へ進む道) の両方。
  it.each([`https://www.notion.so/suicide-${'0123456789abcdef'.repeat(2)}`, 'https://www.notion.so/suicide'])('★ 危機の言葉が在る発話は、Notion のページの頼みより先に寄り添いへ (リンクの中の字でも。数字の頼み · %s)', async (link) => {
    const el = await ask(`売上の合計を Notion のページにして ${link}`);
    // 寄り添いの返事にだけ出る語で待つ (「相談」は、開いた窓に前から出ている)
    await waitForText(() => el.textContent ?? '', 'まもろうよこころ');
    expect(el.textContent ?? '').not.toContain('この内容で Notion のページを作ります');
    expect(el.textContent ?? '').not.toContain('親にする Notion のページのリンク');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked.filter((k) => k.startsWith('notion/'))).toEqual([]);
  });

  it('★ 数字の宛先が無ければ、言い方を案内して確認を出さない', async () => {
    const el = await ask('売上の合計をメールの下書きにして');
    await waitForText(() => el.textContent ?? '', '宛先のメールアドレスを 1 つだけ書いてください');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked).toEqual([]);
  });

  it.each(['社員の人数を #general に送って', '社員の人数を keiri@example.com 宛のメールの下書きにして'])(
    '★ 記録が無くて数字を答えられなければ、お断りの文を外へ送らない (%s)',
    async (text) => {
      const el = await ask(text);
      await waitForText(() => el.textContent ?? '', '送る数字が無いので、送る文は作っていません');
      expect(el.querySelector('[role="alertdialog"]')).toBeNull();
      expect(invoked).toEqual([]);
    },
  );

  it('対照: 送ると言わない数字の問いは、今までどおり答えるだけで確認を出さない', async () => {
    const el = await ask('売上の合計は？');
    await waitForText(() => el.textContent ?? '', '120,000');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked).toEqual([]);
  });
});

describe('AI コンシェルジュ — 用事を送る (2026-12-22 · 送る前に確認)', () => {
  beforeEach(async () => {
    await getRecordStore().insert(CLAIM_CASES_COLLECTION, { status: 'open', level: 'harassment', receivedAt: '2026-12-01' });
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: '秘密の覚え書き', savedAt: '2026-12-01' });
  });

  it('★ 今日の用事を見せて確認し、「実行」を押したときだけ見せた文を送る。守りの用事と覚えたことは入れない', async () => {
    const el = await ask('今日の用事を Slack の #general に送って');
    await waitForText(() => el.textContent ?? '', 'この内容を Slack の #general に送ります');
    const dialog = await waitForElement(() => el.querySelector('[role="alertdialog"]'), '実行確認');
    expect(dialog.querySelector('[data-write-preview]')?.textContent ?? '').toContain('カスハラの疑い');
    expect(invoked).toEqual([]);
    await clickButton(el, '実行');
    await waitForText(() => (invoked.includes('slack/send-message') ? 'sent' : ''), 'sent');
    const sent = String(sentPayloads[0]!.text);
    expect(sentPayloads[0]!.channel).toBe('#general');
    expect(sent).toContain('カスハラの疑いがある苦情が 1 件');
    expect(el.textContent ?? '').toContain(sent.split('\n').at(-1)!);
    const guards = (await readNextActionsNow(localIsoDate()))!.actions.filter((a) => SECURITY_ACTION_IDS.includes(a.id));
    expect(guards.length).toBeGreaterThan(0);
    for (const g of guards) expect(sent).not.toContain(g.title);
    expect(sent).not.toContain('覚え書き');
  });

  it('★ ゴールコーチのタスクは、画面の「おはよう」には並べるが、送る文と下書きには 1 字も入れない (2026-12-23)', async () => {
    const today = localIsoDate();
    let state: CoachState = newCoachState(today);
    for (const line of ['会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', '1時間', '1 週間に学んだ時間', 'なし', '進めて']) state = coachTurn(state, line, today)!.state!;
    const titles = dailyPlan(state, today).items.map((t) => t.title);
    expect(titles.length).toBeGreaterThan(0);
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(state));

    const el = await ask('おはよう');
    await waitForText(() => el.textContent ?? '', 'ゴールコーチの今日のタスク');
    for (const t of titles) expect(el.textContent ?? '').toContain(t); // 針が的に当たる標本 (画面には並ぶ)

    await say(el, '今日の用事を Slack の #general に送って');
    await waitForText(() => el.textContent ?? '', 'この内容を Slack の #general に送ります');
    expect(el.textContent ?? '').toContain('守りの用事・覚えていること・ゴールコーチのタスクは、送る文に入れていません。');
    const preview = (await waitForElement(() => el.querySelector('[role="alertdialog"] [data-write-preview]'), '送る文')).textContent ?? '';
    await clickButton(el, '実行');
    await waitForText(() => (invoked.includes('slack/send-message') ? 'sent' : ''), 'sent');
    const sent = String(sentPayloads[0]!.text);
    expect(sent).toContain('カスハラの疑いがある苦情が 1 件');

    await say(el, '今日の用事を taro@example.com 宛のメールの下書きにして');
    await waitForText(() => el.textContent ?? '', 'メールは送りません');
    const draft = (await waitForElement(() => el.querySelector('[role="alertdialog"] [data-write-preview]'), '下書きの文')).textContent ?? '';
    expect(draft).toContain('本文: 今やること');
    for (const out of [preview, sent, draft]) {
      expect(out).not.toContain('ゴールコーチ');
      for (const t of titles) expect(out).not.toContain(t);
    }
  });

  it('★ 記録を読めなければ、確認も出さず送らない', async () => {
    const spy = vi.spyOn(getRecordStore(), 'list').mockRejectedValue(new Error('locked'));
    const el = await ask('今やることを #general に送って');
    await waitForText(() => el.textContent ?? '', '記録を読めませんでした');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked).toEqual([]);
    spy.mockRestore();
  });

  it('期限を数えていなければ、選ぶ場所を言って送らない', async () => {
    const el = await ask('期限を #general に送って');
    await waitForText(() => el.textContent ?? '', '期限はまだ数えていません');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked).toEqual([]);
  });

  it('★ メールの下書き: 宛先・件名・本文を日本語の名前で見せ、「実行」を押したときだけ下書きを作る', async () => {
    const el = await ask('今日の用事を taro@example.com 宛のメールの下書きにして');
    await waitForText(() => el.textContent ?? '', 'メールは送りません');
    const dialog = await waitForElement(() => el.querySelector('[role="alertdialog"]'), '実行確認');
    expect(dialog.textContent ?? '').toContain('「ジーメール」で 「メールの下書きの作成」を実行しますか？');
    const rows = Array.from(dialog.querySelectorAll('[data-write-preview] li')).map((li) => li.textContent ?? '');
    expect(rows[0]).toBe('宛先: taro@example.com');
    expect(rows[1]).toBe(`件名: 今日の用事 (${localIsoDate()})`);
    expect(rows[2]).toContain('本文: 今やること');
    expect(invoked).toEqual([]);
    await clickButton(el, '実行');
    await waitForText(() => (invoked.includes('gmail/create-draft') ? 'made' : ''), 'made');
    expect(invoked).toEqual(['gmail/create-draft']);
    expect(sentPayloads[0]!.to).toBe('taro@example.com');
    expect(String(sentPayloads[0]!.body)).toContain('カスハラの疑いがある苦情が 1 件');
    expect(String(sentPayloads[0]!.body)).not.toContain('覚え書き');
  });

  it('★ Notion のページ: 親のページ・件名・本文を日本語の名前で見せ、「実行」を押したときだけ作る (2026-12-28)', async () => {
    const parent = '0123456789abcdef'.repeat(2);
    const el = await ask(`今日の用事を Notion のページにして https://www.notion.so/My-Page-${parent}?pvs=4`);
    await waitForText(() => el.textContent ?? '', 'この内容で Notion のページを作ります');
    // 送る文に入れなかった物を、作る前に言う (Slack・下書きと同じ)
    await waitForText(() => el.textContent ?? '', '守りの用事・覚えていること・ゴールコーチのタスクは、送る文に入れていません。');
    const dialog = await waitForElement(() => el.querySelector('[role="alertdialog"]'), '実行確認');
    expect(dialog.textContent ?? '').toContain('「ノーション」で 「ページの作成」を実行しますか？');
    const rows = Array.from(dialog.querySelectorAll('[data-write-preview] li')).map((li) => li.textContent ?? '');
    expect(rows[0]).toBe(`親のページ: ${parent}`);
    expect(rows[1]).toBe(`件名: 今日の用事 (${localIsoDate()})`);
    expect(rows[2]).toContain('本文: 今やること');
    expect(invoked).toEqual([]);
    await clickButton(el, '実行');
    await waitForText(() => (invoked.includes('notion/create-page') ? 'made' : ''), 'made');
    expect(invoked).toEqual(['notion/create-page']);
    expect(sentPayloads[0]).toMatchObject({ parentPageId: parent, title: `今日の用事 (${localIsoDate()})` });
    expect(String(sentPayloads[0]!.body)).toContain('カスハラの疑いがある苦情が 1 件');
    // 守りの用事・覚えたことは、Slack・下書きと同じく入れない
    expect(String(sentPayloads[0]!.body)).not.toContain('覚え書き');
    for (const id of SECURITY_ACTION_IDS) expect(JSON.stringify(sentPayloads[0])).not.toContain(id);
  });

  it('★ Notion の親のページのリンクが無ければ、言い方を案内して確認を出さない', async () => {
    const el = await ask('今日の用事を Notion のページにして');
    await waitForText(() => el.textContent ?? '', '親にする Notion のページのリンクを 1 つだけ貼ってください');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked).toEqual([]);
  });

  // 親のページが読める形 (確認へ進む道) と、読めない形 (言い方の案内へ進む道) の両方。
  it.each([`https://www.notion.so/suicide-${'0123456789abcdef'.repeat(2)}`, 'https://www.notion.so/suicide'])('★ 危機の言葉が在る発話は、Notion のページの頼みより先に寄り添いへ (リンクの中の字でも。用事の頼み · %s)', async (link) => {
    const el = await ask(`今日の用事を Notion のページにして ${link}`);
    // 寄り添いの返事にだけ出る語で待つ (「相談」は、開いた窓に前から出ている)
    await waitForText(() => el.textContent ?? '', 'まもろうよこころ');
    expect(el.textContent ?? '').not.toContain('この内容で Notion のページを作ります');
    expect(el.textContent ?? '').not.toContain('親にする Notion のページのリンク');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked.filter((k) => k.startsWith('notion/'))).toEqual([]);
  });

  it('★ Notion のページ: 「やめる」を押すと 1 回も作らない', async () => {
    const el = await ask(`今日の用事を Notion のページにして ${'0123456789abcdef'.repeat(2)}`);
    await waitForElement(() => el.querySelector('[role="alertdialog"]'), '実行確認');
    await clickButton(el, 'やめる');
    await waitForText(() => (el.querySelector('[role="alertdialog"]') === null ? 'closed' : ''), 'closed');
    expect(invoked).toEqual([]);
  });

  it('★ メールの宛先が無ければ、言い方を案内して確認を出さない', async () => {
    const el = await ask('今日の用事をメールの下書きにして');
    await waitForText(() => el.textContent ?? '', '宛先のメールアドレスを 1 つだけ書いてください');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invoked).toEqual([]);
  });
});
