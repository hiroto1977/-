import { describe, expect, it } from 'vitest';
import { MAX_EMOTIONS_STORE_UNITS, analysisExcerpt, assertEmotionsRoom } from '../emotionsLimits';

describe('気分の記録を残す大きさの上限 (2026-12-31)', () => {
  it('ちょうど上限は通り、1 つ超えると断る', () => {
    // JSON の字面は、両端の引用符 2 つを足した長さ。
    expect(() => assertEmotionsRoom('a'.repeat(MAX_EMOTIONS_STORE_UNITS - 2))).not.toThrow();
    expect(() => assertEmotionsRoom('a'.repeat(MAX_EMOTIONS_STORE_UNITS - 1))).toThrow(
      new Error('気分ログと分析が、この端末に残せる大きさに達しているため、記録を中止しました。これまでの記録は消していません。'),
    );
  });
});

describe('分析の抜粋の出所', () => {
  it('空の出所には印を付けない', () => {
    expect(analysisExcerpt('', '本文')).toBe('本文');
    expect(analysisExcerpt('メモ', '本文')).toBe('[メモ] 本文');
  });
});
