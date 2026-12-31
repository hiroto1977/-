/** @vitest-environment jsdom */
/**
 * 輪の呼び方 (PDCA / OODA) を端末に残す (2026-12-31 · `fundCycleModeStore.ts`)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CYCLE_MODES } from '../fundCycle';
import {
  CYCLE_MODE_KEY,
  CYCLE_MODE_KEYS,
  DEFAULT_CYCLE_MODE,
  loadCycleMode,
  sanitizeCycleMode,
  saveCycleMode,
} from '../fundCycleModeStore';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(CYCLE_MODE_KEY);
});

describe('sanitizeCycleMode', () => {
  it('選べる 2 つはそのまま通す', () => {
    for (const k of CYCLE_MODE_KEYS) expect(sanitizeCycleMode(k)).toBe(k);
    expect(CYCLE_MODE_KEYS).toEqual(['pdca', 'ooda']);
    expect(CYCLE_MODE_KEYS).toEqual(Object.keys(CYCLE_MODES));
  });

  it('知らない値・形の違う値は PDCA', () => {
    expect(DEFAULT_CYCLE_MODE).toBe('pdca');
    for (const raw of [null, undefined, '', 'OODA', 'ooda ', 'kaizen', 1, {}, ['ooda']]) {
      expect(sanitizeCycleMode(raw)).toBe('pdca');
    }
  });
});

describe('load / save', () => {
  it('何も無ければ PDCA。書いた物を読める', () => {
    expect(loadCycleMode()).toEqual({ mode: 'pdca', note: null });
    expect(saveCycleMode('ooda')).toEqual({ ok: true });
    expect(localStorage.getItem(CYCLE_MODE_KEY)).toBe('ooda');
    expect(loadCycleMode()).toEqual({ mode: 'ooda', note: null });
    expect(saveCycleMode('pdca')).toEqual({ ok: true });
    expect(localStorage.getItem(CYCLE_MODE_KEY)).toBe('pdca');
    expect(loadCycleMode()).toEqual({ mode: 'pdca', note: null });
  });

  it('鍵の綴りは台帳と同じ', () => {
    expect(CYCLE_MODE_KEY).toBe('servicehub.fundCycle.mode.v1');
  });

  it('壊れた保存値は PDCA で読む。書くときも受けられない値は PDCA にする', () => {
    localStorage.setItem(CYCLE_MODE_KEY, 'kaizen');
    expect(loadCycleMode()).toEqual({ mode: 'pdca', note: null });
    localStorage.setItem(CYCLE_MODE_KEY, 'ooda');
    saveCycleMode('kaizen' as never);
    expect(localStorage.getItem(CYCLE_MODE_KEY)).toBe('pdca');
  });

  it('保存領域が読めなければ PDCA と理由を返す。書けなければ成否で返す', () => {
    localStorage.setItem(CYCLE_MODE_KEY, 'ooda');
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const r = loadCycleMode();
    expect(r.mode).toBe('pdca');
    expect(typeof r.note).toBe('string');
    expect(r.note).not.toBe('');
    get.mockRestore();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const w = saveCycleMode('ooda');
    expect(w.ok).toBe(false);
  });
});
