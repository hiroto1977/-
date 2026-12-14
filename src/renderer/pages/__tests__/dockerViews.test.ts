// @vitest-environment jsdom
/**
 * ドッカーの画面の 2 つの面 (2026-12-14 · スマホの幅で約 2.2 枚あった) ——
 * 稼働 (エンジンの概要・コンテナ・イメージ) / 点検 (ギットハブ連携のセキュリティ・業務効率化)。
 * どちらの面も描いたまま隠す (`hidden`) ので、隠れた面の節も探せる。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DockerPage, initialDockerView } from '../DockerPage';
import { DOCKER_VIEWS } from '../../data/screenViews';
import { waitForElement } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0-web'),
    listConfigured: () => Promise.resolve([]),
    fetchSnapshot: () => Promise.resolve({ ok: false, code: 'not_implemented', message: 'x' }),
    invoke: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    openExternal: () => Promise.resolve(),
    oauthSupported: () => Promise.resolve(false),
    setToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(DockerPage)));
  await waitForElement(() => container.querySelector('[data-docker-views]'), 'ドッカーの面の切り替え');
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

const panelOf = (key: string): HTMLElement => container.querySelector<HTMLElement>(`[data-docker-panel="${key}"]`)!;

describe('ドッカーの画面の面', () => {
  it('既定は稼働の面。点検の面は描いたまま隠れている', () => {
    expect(panelOf('run').hidden).toBe(false);
    expect(panelOf('review').hidden).toBe(true);
    expect(panelOf('run').textContent).toContain('コンテナ');
    expect(panelOf('review').textContent).toContain('業務効率化ワークフロー');
    expect(container.querySelector('[data-docker-view="run"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('「点検」を押すと面が入れ替わる', async () => {
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-docker-view="review"]')!.click();
    });
    expect(panelOf('run').hidden).toBe(true);
    expect(panelOf('review').hidden).toBe(false);
  });

  it('面の鍵で開ける・読めない鍵は稼働', () => {
    for (const v of DOCKER_VIEWS) expect(initialDockerView(v.key)).toBe(v.key);
    expect(initialDockerView('nope')).toBe('run');
    expect(initialDockerView(undefined)).toBe('run');
  });
});
