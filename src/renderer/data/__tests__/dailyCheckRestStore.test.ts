/** @vitest-environment jsdom */
/**
 * 毎日の点検の定休日を端末に残す (2026-12-18 · `dailyCheckRestStore.ts`)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rereadModule } from '../../../shared/__tests__/rereadModule';
import {
  DAILY_CHECK_REST_KEY,
  loadDailyCheckRest,
  sanitizeDailyCheckRest,
  saveDailyCheckRest,
  toggleClosedWeekday,
} from '../dailyCheckRestStore';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(DAILY_CHECK_REST_KEY);
});

describe('sanitizeDailyCheckRest', () => {
  it('0〜6 の整数だけ・小さい順・重なりなし', () => {
    expect(sanitizeDailyCheckRest({ closedWeekdays: [6, 0, 6, 3] })).toEqual({ closedWeekdays: [0, 3, 6] });
    expect(sanitizeDailyCheckRest({ closedWeekdays: [-1, 7, 1.5, '2', null, Number.NaN, 0] })).toEqual({ closedWeekdays: [0] });
  });

  it('形の違う値は休みなし', () => {
    for (const raw of [null, undefined, 1, 'x', [0], { closedWeekdays: 'x' }, { closedWeekdays: { 0: 1 } }]) {
      expect(sanitizeDailyCheckRest(raw)).toEqual({ closedWeekdays: [] });
    }
  });
});

describe('toggleClosedWeekday', () => {
  it('押した曜日の向きだけを入れ替える', () => {
    const a = toggleClosedWeekday({ closedWeekdays: [] }, 0);
    expect(a).toEqual({ closedWeekdays: [0] });
    const b = toggleClosedWeekday(a, 6);
    expect(b).toEqual({ closedWeekdays: [0, 6] });
    expect(toggleClosedWeekday(b, 0)).toEqual({ closedWeekdays: [6] });
  });
});

describe('load / save', () => {
  it('書いた物を読める。何も無ければ休みなし', () => {
    expect(loadDailyCheckRest()).toEqual({ rest: { closedWeekdays: [] }, note: null });
    expect(saveDailyCheckRest({ closedWeekdays: [3, 0] })).toEqual({ ok: true });
    expect(loadDailyCheckRest()).toEqual({ rest: { closedWeekdays: [0, 3] }, note: null });
    expect(JSON.parse(localStorage.getItem(DAILY_CHECK_REST_KEY)!)).toEqual({ closedWeekdays: [0, 3] });
  });

  it('書くときも受けられない値は落とす', () => {
    saveDailyCheckRest({ closedWeekdays: [9, 2] });
    expect(loadDailyCheckRest().rest).toEqual({ closedWeekdays: [2] });
  });

  it('保存領域が読めなければ理由を返す。書けなければ成否で返す', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const r = loadDailyCheckRest();
    expect(r.rest).toEqual({ closedWeekdays: [] });
    expect(r.note).not.toBeNull();
    get.mockRestore();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(saveDailyCheckRest({ closedWeekdays: [1] }).ok).toBe(false);
  });
});

describe('保存の鍵', () => {
  it('★ 鍵の綴りは在庫 (docs/DATA_PROTECTION.md・lint:storage の台帳) と同じ物 —— 変えると前の保存を読めなくなる', async () => {
    const fresh = await rereadModule<typeof import('../dailyCheckRestStore')>(import.meta.url, '../dailyCheckRestStore');
    expect(fresh.DAILY_CHECK_REST_KEY).toBe('servicehub.dailyCheckRest.v1');
  });
});
