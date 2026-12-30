/** @vitest-environment jsdom */
/**
 * 連携グラフのまとめ方を端末に残す (2026-12-30 · `linkedPeriodStore.ts`)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LINKED_PERIODS } from '../linkedSources';
import {
  DEFAULT_LINKED_PERIOD,
  LINKED_PERIOD_KEY,
  loadLinkedPeriod,
  sanitizeLinkedPeriod,
  saveLinkedPeriod,
} from '../linkedPeriodStore';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(LINKED_PERIOD_KEY);
});

describe('sanitizeLinkedPeriod', () => {
  it('選べる 3 つはそのまま通す', () => {
    for (const p of LINKED_PERIODS) expect(sanitizeLinkedPeriod(p)).toBe(p);
    expect(LINKED_PERIODS).toEqual(['month', 'quarter', 'year']);
  });

  it('知らない値・形の違う値は月ごと', () => {
    expect(DEFAULT_LINKED_PERIOD).toBe('month');
    for (const raw of [null, undefined, '', 'week', 'Quarter', 'year ', 1, {}, ['year']]) {
      expect(sanitizeLinkedPeriod(raw)).toBe('month');
    }
  });
});

describe('load / save', () => {
  it('何も無ければ月ごと。書いた物を読める', () => {
    expect(loadLinkedPeriod()).toEqual({ period: 'month', note: null });
    expect(saveLinkedPeriod('quarter')).toEqual({ ok: true });
    expect(localStorage.getItem(LINKED_PERIOD_KEY)).toBe('quarter');
    expect(loadLinkedPeriod()).toEqual({ period: 'quarter', note: null });
    expect(saveLinkedPeriod('year')).toEqual({ ok: true });
    expect(loadLinkedPeriod()).toEqual({ period: 'year', note: null });
  });

  it('鍵の綴りは台帳と同じ', () => {
    expect(LINKED_PERIOD_KEY).toBe('servicehub.charts.period.v1');
  });

  it('壊れた保存値は月ごとで読む。書くときも受けられない値は月ごとにする', () => {
    localStorage.setItem(LINKED_PERIOD_KEY, 'decade');
    expect(loadLinkedPeriod()).toEqual({ period: 'month', note: null });
    saveLinkedPeriod('decade' as never);
    expect(localStorage.getItem(LINKED_PERIOD_KEY)).toBe('month');
  });

  it('保存領域が読めなければ月ごとと理由を返す。書けなければ成否で返す', () => {
    localStorage.setItem(LINKED_PERIOD_KEY, 'year');
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const r = loadLinkedPeriod();
    expect(r.period).toBe('month');
    expect(typeof r.note).toBe('string');
    expect(r.note).not.toBe('');
    get.mockRestore();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const w = saveLinkedPeriod('year');
    expect(w.ok).toBe(false);
  });
});
