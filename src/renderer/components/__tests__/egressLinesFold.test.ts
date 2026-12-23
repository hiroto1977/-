/**
 * @vitest-environment jsdom
 *
 * 会話の窓の断りの畳み方 (2026-12-23)。スマホの浮いた窓では、断りが全部開いていると会話の本文と入力欄が窓の外へ出た。
 * 1 行目 (何を・どこへ送るか) はいつも見え、残りも消えずに「くわしく」の中に在ることを見る。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AiEgressNotice } from '../AiEgressNotice';
import { VoiceEgressNotice } from '../VoiceEgressNotice';
import { ChatbotWidget } from '../ChatbotWidget';
import { aiEgressNoticeLines, type AiEgressSubject } from '../../../shared/aiEgressNotice';
import { voiceEgressNoticeLines } from '../../../shared/voiceEgressNotice';

let root: Root | null = null;
let el: HTMLDivElement;
async function draw(node: ReactElement): Promise<void> {
  el = document.createElement('div');
  document.body.appendChild(el);
  await act(async () => {
    root = createRoot(el);
    root.render(node);
  });
}
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = null;
  el.remove();
  localStorage.clear();
});

const REMOTE: AiEgressSubject = { what: '質問', recipients: { remote: ['A 社'], local: ['この端末の B'] } };
const fold = () => el.querySelector<HTMLDetailsElement>('details[data-egress-fold]');

describe('断りの畳み方', () => {
  it('★ foldable: 1 行目は見出しに出て、残りの文も全部「くわしく」の中に在る', async () => {
    await draw(createElement(AiEgressNotice, { subject: REMOTE, foldable: true }));
    const lines = aiEgressNoticeLines(REMOTE);
    expect(lines.length).toBeGreaterThan(2);
    expect(fold()?.open).toBe(false);
    expect(fold()?.querySelector('summary')?.textContent).toBe(`${lines[0]} (くわしく)`);
    for (const line of lines.slice(1)) {
      expect(fold()?.textContent).toContain(line);
      expect(fold()?.querySelector('summary')?.textContent).not.toContain(line);
    }
  });

  it('★ 送り先を確認できないとき・プロキシを通るときは、開いたまま出す', async () => {
    await draw(createElement(AiEgressNotice, { subject: { what: '質問', recipients: { remote: [], unknown: true } }, foldable: true }));
    expect(fold()?.open).toBe(true);
    await act(async () => { root!.render(createElement(AiEgressNotice, { key: 'proxy', subject: { what: '質問', recipients: { remote: ['A 社'], viaProxy: ['A 社'] } }, foldable: true })); });
    expect(fold()?.open).toBe(true);
  });

  it('既定 (ほかの画面) は今までどおり畳まない', async () => {
    await draw(createElement(AiEgressNotice, { subject: REMOTE }));
    expect(fold()).toBeNull();
    expect(el.textContent).toBe(aiEgressNoticeLines(REMOTE).join(''));
    await act(async () => { root!.render(createElement(VoiceEgressNotice, { subject: { transcriptStaysLocal: true } })); });
    expect(fold()).toBeNull();
    expect(el.textContent).toBe(voiceEgressNoticeLines({ transcriptStaysLocal: true }).join(''));
  });

  it('★ コンシェルジュの窓の断りは畳んだ形で、入力欄より前に在る', async () => {
    if (!('scrollTo' in Element.prototype)) (Element.prototype as unknown as Record<string, unknown>).scrollTo = () => {};
    await draw(createElement(ChatbotWidget));
    await act(async () => { el.querySelector('button')!.click(); });
    const notice = el.querySelector('[data-ai-egress]');
    const input = el.querySelector('.concierge-input');
    expect(notice?.querySelector('details[data-egress-fold]')).not.toBeNull();
    expect(notice!.compareDocumentPosition(input!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
