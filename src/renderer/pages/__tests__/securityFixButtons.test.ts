/** @vitest-environment jsdom */
/**
 * セキュリティ診断の「その設定を開く」(2026-12-09) —— 実物の 2 画面を描いて押す。
 *
 * ① 直せる項目のうち、設定画面に欄が在る物だけにボタンが付く (行き先の無い物には付けない)
 * ② 押すと設定画面へ移り、名指しした欄まで送る
 * ③ 指示は 1 度だけ —— 後から設定画面を普通に開いても欄へは送らない
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SecurityPage } from '../SecurityPage';
import { SettingsPage } from '../SettingsPage';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement } from '../../__tests__/jsdomWait';
import { onNavigate, navigateTo } from '../../navigate';
import { buildDbSecurityReport } from '../../../shared/dbSecurityPosture';
import { currentDbSecurityInputs } from '../../data/dbPosture';
import {
  SETTINGS_PANEL_LABEL,
  SETTINGS_PANEL_SELECTOR,
  isSettingsPanelKey,
  securityFixTarget,
} from '../../data/securityFixTargets';

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0'),
    listConfigured: () => Promise.resolve([]),
    fetchSnapshot: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    invoke: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    openExternal: () => Promise.resolve(),
    oauthSupported: () => Promise.resolve(false),
    setToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
    storageProtection: () => Promise.resolve({ available: false, plaintextCount: 0 }),
    eraseAll: () => Promise.resolve({ ok: true, erased: [], failed: [] }),
  };
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
      configurable: true,
    });
  }
});

let container: HTMLDivElement;
let root: Root | null = null;
let scrolled: Element[] = [];

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  localStorage.clear();
  scrolled = [];
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    value(this: Element) {
      scrolled.push(this);
    },
    configurable: true,
    writable: true,
  });
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function render(page: () => unknown): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(page as never));
  });
}

describe('項目 → 欄の台帳', () => {
  it('暗号化と改ざん検知は「業務記録の暗号化」、控えの 3 項目は「暗号化した控え」', () => {
    expect(securityFixTarget('encryption')).toBe('record-encryption');
    expect(securityFixTarget('integrity')).toBe('record-encryption');
    expect(securityFixTarget('backup-configured')).toBe('encrypted-copy');
    expect(securityFixTarget('backup-fresh')).toBe('encrypted-copy');
    expect(securityFixTarget('backup-encrypted')).toBe('encrypted-copy');
  });

  it('行き先の欄が無い項目と、知らない id・prototype の鍵は null', () => {
    expect(securityFixTarget('master-password')).toBeNull();
    expect(securityFixTarget('auto-lock')).toBeNull();
    expect(securityFixTarget('nope')).toBeNull();
    expect(securityFixTarget('toString')).toBeNull();
    expect(securityFixTarget('__proto__')).toBeNull();
  });

  it('診断の全項目が台帳のどちらか (欄 / 行き先なし) に載る —— 項目を足したら決めさせる', () => {
    const ids = buildDbSecurityReport(currentDbSecurityInputs()).checks.map((c) => c.id).sort();
    const decided = new Set(['encryption', 'integrity', 'backup-configured', 'backup-fresh', 'backup-encrypted', 'master-password', 'auto-lock']);
    expect(ids).toEqual([...decided].sort());
  });

  it('欄の鍵の判定は台帳の鍵だけを通す', () => {
    expect(isSettingsPanelKey('record-encryption')).toBe(true);
    expect(isSettingsPanelKey('encrypted-copy')).toBe(true);
    expect(isSettingsPanelKey('chocolate')).toBe(false);
    expect(isSettingsPanelKey('toString')).toBe(false);
    expect(isSettingsPanelKey(undefined)).toBe(false);
    expect(isSettingsPanelKey(42)).toBe(false);
  });
});

describe('★ セキュリティ診断の画面', () => {
  it('暗号化も控えも無い端末では、直せる 5 項目にボタンが付き、行き先の文字を名乗る', async () => {
    await render(SecurityPage);
    await waitForElement(() => container.querySelector('[data-security-fix]'), '「その設定を開く」が出る');
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('[data-security-fix]')];
    expect(buttons.map((b) => b.getAttribute('data-security-fix')).sort()).toEqual([
      'encrypted-copy',
      'encrypted-copy',
      'encrypted-copy',
      'record-encryption',
      'record-encryption',
    ]);
    for (const b of buttons) {
      const key = b.getAttribute('data-security-fix');
      expect(isSettingsPanelKey(key)).toBe(true);
      expect(b.textContent).toBe(SETTINGS_PANEL_LABEL[key as 'record-encryption']);
    }
  });

  it('押すと設定画面へ移る指示を出す', async () => {
    const seen: string[] = [];
    const off = onNavigate((t) => seen.push(t));
    try {
      await render(SecurityPage);
      const b = await waitForElement(
        () => container.querySelector<HTMLButtonElement>('[data-security-fix="encrypted-copy"]'),
        '控えのボタンが出る',
      );
      await act(async () => b.click());
      expect(seen).toEqual(['settings']);
    } finally {
      off();
      navigateTo('settings'); // 預かった指示を捨てる
    }
  });
});

describe('★ 設定画面は名指しされた欄まで送る', () => {
  it('「暗号化した控え」を名指しすると、その欄へ送って印を付ける', async () => {
    navigateTo('settings', { view: 'encrypted-copy' });
    await render(SettingsPage);
    const panel = await waitForElement(
      () => container.querySelector<HTMLElement>(SETTINGS_PANEL_SELECTOR['encrypted-copy']),
      '控えの欄が出る',
    );
    expect(scrolled).toContain(panel);
    expect(panel.getAttribute('data-settings-focus')).toBe('true');
  });

  it('「業務記録の暗号化」を名指しすると、その欄へ送る', async () => {
    navigateTo('settings', { view: 'record-encryption' });
    await render(SettingsPage);
    const panel = await waitForElement(
      () => container.querySelector<HTMLElement>(SETTINGS_PANEL_SELECTOR['record-encryption']),
      '暗号化の欄が出る',
    );
    expect(scrolled).toContain(panel);
  });

  it('対照: 名指しが無ければ、どの欄へも送らない', async () => {
    navigateTo('settings');
    await render(SettingsPage);
    await waitForElement(
      () => container.querySelector<HTMLElement>(SETTINGS_PANEL_SELECTOR['encrypted-copy']),
      '控えの欄が出る',
    );
    expect(scrolled).toEqual([]);
    expect(container.querySelector('[data-settings-focus]')).toBeNull();
  });

  it('読めない名指し (別の画面の面) は無視する', async () => {
    navigateTo('settings', { view: 'chocolate' });
    await render(SettingsPage);
    await waitForElement(
      () => container.querySelector<HTMLElement>(SETTINGS_PANEL_SELECTOR['encrypted-copy']),
      '控えの欄が出る',
    );
    expect(scrolled).toEqual([]);
  });
});
