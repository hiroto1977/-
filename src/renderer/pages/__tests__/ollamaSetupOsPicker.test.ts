/** @vitest-environment jsdom */
/**
 * Ollama の「はじめて使う」の手順は OS ごとに 1 つだけ見せる (2026-12-15 · 利用者の依頼「画面の短縮を続けて」)。
 *
 * 前は macOS / Linux / Windows / 1 回だけ試す の 4 つのコマンドを縦に並べ、スマホで約 0.8 画面あった
 * (Ollama の画面は約 2.5 画面)。既定はこの端末の OS で、他の OS はボタンで切り替える。どれも描いたまま (`hidden`)。
 * Ollama 本体の入手先は OS を問わず 1 行で出す (macOS の手順の中にしか無かった)。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ConnectionSetup, defaultSetupOs } from '../OllamaPage';
import { setupCommands } from '../../network/ollamaWeb';
import { waitForElement } from '../../__tests__/jsdomWait';

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0-web'),
  };
});

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function mount(errorMessage: string): Promise<void> {
  root = createRoot(container);
  await act(async () =>
    root!.render(createElement(ConnectionSetup, { running: false, errorMessage, onReconnect: () => {} })),
  );
  await waitForElement(() => container.querySelector('[data-ollama-os-picker]'), 'OS を選ぶボタン');
}

const shown = (): string[] =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-ollama-os-steps]'))
    .filter((d) => !d.hidden)
    .map((d) => d.getAttribute('data-ollama-os-steps') ?? '');

describe('Ollama の導入手順 —— OS ごとに 1 つだけ見せる', () => {
  it('★ 手順はどの OS も描いたまま、見えるのは 1 つだけ。ボタンで切り替える', async () => {
    await mount('接続できませんでした');
    const oses = setupCommands('http://localhost').map((s) => s.os);
    const buttons = Array.from(container.querySelectorAll<HTMLElement>('[data-ollama-os]'));
    expect(buttons.map((b) => b.getAttribute('data-ollama-os'))).toEqual(oses);
    expect(container.querySelectorAll('[data-ollama-os-steps]')).toHaveLength(oses.length);
    expect(shown()).toHaveLength(1);
    const other = buttons.find((b) => b.getAttribute('aria-pressed') !== 'true')!;
    await act(async () => other.click());
    expect(shown()).toEqual([other.getAttribute('data-ollama-os')]);
    expect(other.getAttribute('aria-pressed')).toBe('true');
  });

  it('★ 入手先はどの OS を選んでいても見える', async () => {
    await mount('接続できませんでした');
    for (const b of Array.from(container.querySelectorAll<HTMLElement>('[data-ollama-os]'))) {
      await act(async () => b.click());
      const visible = Array.from(container.querySelectorAll<HTMLElement>('p')).filter((p) => p.closest('[hidden]') === null);
      expect(visible.some((p) => (p.textContent ?? '').includes('https://ollama.com/download'))).toBe(true);
    }
  });

  it('CORS で止まっているときも、許可の手順を OS ごとに 1 つだけ見せる', async () => {
    await mount('CORS で拒否されました');
    expect(container.querySelectorAll('[data-ollama-os]').length).toBeGreaterThanOrEqual(3);
    expect(shown()).toHaveLength(1);
  });
});

describe('defaultSetupOs —— 既定はこの端末の OS', () => {
  const oses = ['macOS', 'Linux (systemd)', 'Windows (PowerShell)', '1 回だけ試す'];
  it('端末の OS に合う物を選ぶ', () => {
    expect(defaultSetupOs(oses, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows (PowerShell)');
    expect(defaultSetupOs(oses, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('macOS');
    expect(defaultSetupOs(oses, 'Mozilla/5.0 (X11; Linux x86_64)')).toBe('Linux (systemd)');
  });
  it('スマホと分からない端末は先頭', () => {
    expect(defaultSetupOs(oses, 'Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('macOS');
    expect(defaultSetupOs(oses, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe('macOS');
    expect(defaultSetupOs(oses, '')).toBe('macOS');
    expect(defaultSetupOs([], '')).toBe('');
  });
});
