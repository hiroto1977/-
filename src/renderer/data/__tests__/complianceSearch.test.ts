import { describe, expect, it } from 'vitest';
import { complianceSearchNote, matchesComplianceQuery } from '../complianceSearch';
import { VERIFIED_COMPLIANCE } from '../complianceKnowledge';

const fact = { title: 'インボイス制度（適格請求書等保存方式）', statement: '登録番号を記載した請求書を保存する。', authority: '消費税法57条の4' };

describe('制度知識の絞り込み', () => {
  it('空の語 (空白だけを含む) はどれにも当たる', () => {
    expect(matchesComplianceQuery(fact, '')).toBe(true);
    expect(matchesComplianceQuery(fact, '  　 ')).toBe(true);
  });

  it('名前・中身・根拠の法令のどれに当たっても当たる', () => {
    expect(matchesComplianceQuery(fact, 'インボイス')).toBe(true);
    expect(matchesComplianceQuery(fact, '登録番号')).toBe(true);
    expect(matchesComplianceQuery(fact, '57条')).toBe(true);
  });

  it('全角・半角と大文字・小文字、空白をそろえて比べる', () => {
    expect(matchesComplianceQuery(fact, '５７条')).toBe(true);
    expect(matchesComplianceQuery({ ...fact, authority: 'DX Act' }, 'dx act')).toBe(true);
    expect(matchesComplianceQuery(fact, 'インボイス 制度')).toBe(true);
  });

  it('どこにも無い語には当たらない', () => {
    expect(matchesComplianceQuery(fact, '有給休暇')).toBe(false);
  });

  it('実物の知識: 語で絞ると全件より少なく、0 件より多い', () => {
    const hits = VERIFIED_COMPLIANCE.filter((c) => matchesComplianceQuery(c.value, 'インボイス')).length;
    expect(hits).toBeGreaterThan(0);
    expect(hits).toBeLessThan(VERIFIED_COMPLIANCE.length);
  });

  it('結果の 1 文: 語が空なら言わない・0 件と N 件を言い分ける', () => {
    expect(complianceSearchNote('', new Set())).toBeNull();
    expect(complianceSearchNote('  ', new Set(['a', 'b']))).toBeNull();
    expect(complianceSearchNote('有給', new Set())).toBe('当たる事実はありません。');
    expect(complianceSearchNote('有給', new Set(['a', 'b', 'c']))).toBe('当たった事実は 3 件です。');
  });
});
