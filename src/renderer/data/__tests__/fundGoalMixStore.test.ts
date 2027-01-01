/** @vitest-environment jsdom */
/**
 * 逆算の混ぜる道で決めた割合の決め方を端末に残す (2026-12-31 · `fundGoalMixStore.ts`)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_TYPED_CUT, MAX_TYPED_UP, MIX_CUTS, MIX_UPS, mixTypedValue, mixUpValue, typedMix } from '../fundGoal';
import { DEFAULT_GOAL_MIX, GOAL_MIX_KEY, GOAL_SPREAD_KEY, loadGoalMix, loadGoalSpread, sanitizeGoalMix, saveGoalMix, saveGoalSpread } from '../fundGoalMixStore';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(GOAL_MIX_KEY);
  localStorage.removeItem(GOAL_SPREAD_KEY);
});

describe('sanitizeGoalMix', () => {
  it('選択肢の値はそのまま通す (費用の割合は数字・売上の割合は up 付き)', () => {
    for (const c of MIX_CUTS) expect(sanitizeGoalMix(String(c))).toBe(String(c));
    for (const u of MIX_UPS) expect(sanitizeGoalMix(mixUpValue(u))).toBe(mixUpValue(u));
    expect(sanitizeGoalMix('10')).toBe('10');
    expect(sanitizeGoalMix('up20')).toBe('up20');
  });

  it('自分で打った割合は、決まった数だけを、数の綴りで残す', () => {
    expect(sanitizeGoalMix('cut:12.5')).toBe('cut:12.5');
    expect(sanitizeGoalMix('up:35')).toBe('up:35');
    // 綴りを揃える (末尾の 0・全角)。
    expect(sanitizeGoalMix('cut:12.50')).toBe('cut:12.5');
    expect(sanitizeGoalMix('up:１２')).toBe('up:12');
    // 上限ちょうどは残す。
    expect(sanitizeGoalMix(mixTypedValue('cut', String(MAX_TYPED_CUT)))).toBe(`cut:${MAX_TYPED_CUT}`);
    expect(sanitizeGoalMix(mixTypedValue('up', String(MAX_TYPED_UP)))).toBe(`up:${MAX_TYPED_UP}`);
    // 残した値は、読み戻すと同じ割合になる。
    expect(typedMix(sanitizeGoalMix('cut:12.50'))?.pct).toBe(12.5);
  });

  it('打ちかけ (空欄・読めない字・範囲の外・小数 3 桁) は、側だけを残す', () => {
    for (const text of ['', 'abc', '0', '0.5', String(MAX_TYPED_CUT + 1), '12.345', '-5', '1e2']) {
      expect(sanitizeGoalMix(mixTypedValue('cut', text)), text).toBe('cut:');
    }
    for (const text of ['', 'abc', '0', String(MAX_TYPED_UP + 1), '12.345']) {
      expect(sanitizeGoalMix(mixTypedValue('up', text)), text).toBe('up:');
    }
    // 長い字を残さない。
    expect(sanitizeGoalMix(`cut:${'9'.repeat(5000)}`)).toBe('cut:');
  });

  it('知らない値・形の違う値は「同じ割合」', () => {
    expect(DEFAULT_GOAL_MIX).toBe('');
    for (const raw of [null, undefined, '', '7', 'up7', 'up', 'UP20', ' 10', 'mix', 'down:5', 1.5, {}, ['10'], true]) {
      expect(sanitizeGoalMix(raw)).toBe('');
    }
  });
});

describe('load / save', () => {
  it('何も無ければ「同じ割合」。書いた物を読める', () => {
    expect(loadGoalMix()).toEqual({ mix: '', note: null });
    expect(saveGoalMix('10')).toEqual({ ok: true });
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('10');
    expect(loadGoalMix()).toEqual({ mix: '10', note: null });
    expect(saveGoalMix('up:35')).toEqual({ ok: true });
    expect(loadGoalMix()).toEqual({ mix: 'up:35', note: null });
    expect(saveGoalMix('')).toEqual({ ok: true });
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('');
    expect(loadGoalMix()).toEqual({ mix: '', note: null });
  });

  it('鍵の綴りは台帳と同じ', () => {
    expect(GOAL_MIX_KEY).toBe('servicehub.fundGoal.mix.v1');
  });

  it('壊れた保存値は「同じ割合」で読む。書くときも、受けられない値は残さない', () => {
    localStorage.setItem(GOAL_MIX_KEY, '<script>');
    expect(loadGoalMix()).toEqual({ mix: '', note: null });
    saveGoalMix('cut:abc');
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('cut:');
    saveGoalMix('kaizen');
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('');
  });

  it('保存領域が読めなければ「同じ割合」と理由を返す。書けなければ成否で返す', () => {
    localStorage.setItem(GOAL_MIX_KEY, '10');
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const r = loadGoalMix();
    expect(r.mix).toBe('');
    expect(typeof r.note).toBe('string');
    expect(r.note).not.toBe('');
    get.mockRestore();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const w = saveGoalMix('10');
    expect(w.ok).toBe(false);
  });
});

describe('年ごとの動かし方', () => {
  it('書いた物を読める。無い・壊れた値は「どの年も同じ割合」', () => {
    expect(GOAL_SPREAD_KEY).toBe('servicehub.fundGoal.spread.v1');
    expect(loadGoalSpread()).toEqual({ spread: 'even', note: null });
    expect(saveGoalSpread('ramp')).toEqual({ ok: true });
    expect(localStorage.getItem(GOAL_SPREAD_KEY)).toBe('ramp');
    expect(loadGoalSpread()).toEqual({ spread: 'ramp', note: null });
    saveGoalSpread('own:0-2-4');
    expect(localStorage.getItem(GOAL_SPREAD_KEY)).toBe('own:0-2-4');
    expect(loadGoalSpread()).toEqual({ spread: 'own:0-2-4', note: null });
    localStorage.setItem(GOAL_SPREAD_KEY, '<script>');
    expect(loadGoalSpread()).toEqual({ spread: 'even', note: null });
    saveGoalSpread('kaizen');
    expect(localStorage.getItem(GOAL_SPREAD_KEY)).toBe('even');
  });

  it('保存領域が読めなければ理由を返す。書けなければ成否で返す', () => {
    localStorage.setItem(GOAL_SPREAD_KEY, 'ramp');
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const r = loadGoalSpread();
    expect(r.spread).toBe('even');
    expect(r.note).toEqual(expect.stringMatching(/./));
    get.mockRestore();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(saveGoalSpread('later').ok).toBe(false);
  });
});
