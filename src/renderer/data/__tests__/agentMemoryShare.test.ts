/**
 * 覚えたことを AI へ渡す (2026-12-20 · 段 3)。関係しそうな記憶の選び方・送る前に見せる文・送る本文の組み立てを見る。
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_SHARED_MEMORIES,
  MEMORY_DROPPED_NOTE,
  MEMORY_SHARE_NO,
  MEMORY_SHARE_YES,
  memoryContextForLlm,
  memoryShareQuestionText,
  questionTerms,
  relevantMemories,
  sharedPrompt,
} from '../agentMemoryShare';

const ROWS = [
  { text: '朝は 9 時から作業する', savedAt: '2026-12-01' },
  { text: '取引先 Ａ社の締めは 20 日', savedAt: '2026-12-02' },
  { text: '  A社の担当は佐藤さん  ', savedAt: '2026-12-03' },
  { text: 42, savedAt: '2026-12-04' },
  { text: '   ', savedAt: '2026-12-05' },
];

describe('questionTerms —— 手がかりの語', () => {
  it('漢字・片仮名・英字・数字が 2 文字以上続く所を取り、平仮名で区切る (全角と大文字は揃える)', () => {
    expect(questionTerms('Ａ社への請求書はいつ送ればいい？')).toEqual(['a社', '請求書']);
    expect(questionTerms('メールの書き方を教えて 2024年')).toEqual(['メール', '2024年']);
    expect(questionTerms('こんにちは')).toEqual([]);
  });
});

describe('relevantMemories —— 関係しそうな記憶', () => {
  it('★ 手がかりの語を含む記憶だけを、覚えた順で選ぶ (全角と半角・空白を揃えて比べる・本文は前後の空白を落とす)', () => {
    expect(relevantMemories('A社にいつ請求する？', ROWS)).toEqual(['取引先 Ａ社の締めは 20 日', 'A社の担当は佐藤さん']);
    expect(relevantMemories('取引先A社のこと', ROWS)).toEqual(['取引先 Ａ社の締めは 20 日']);
  });

  it('手がかりの語が無い・当たらない・読めない行は選ばない', () => {
    expect(relevantMemories('こんにちは', ROWS)).toEqual([]);
    expect(relevantMemories('B社の件', ROWS)).toEqual([]);
    expect(relevantMemories('42 の件', [{ text: 42 }, { text: '   ' }])).toEqual([]);
  });

  it(`選ぶのは ${MAX_SHARED_MEMORIES} 件まで`, () => {
    const many = Array.from({ length: MAX_SHARED_MEMORIES + 2 }, (_, i) => ({ text: `A社のメモ ${i + 1}` }));
    const got = relevantMemories('A社', many);
    expect(got).toHaveLength(MAX_SHARED_MEMORIES);
    expect(got[MAX_SHARED_MEMORIES - 1]).toBe(`A社のメモ ${MAX_SHARED_MEMORIES}`);
  });
});

describe('送る前に見せる文と送る本文', () => {
  it('★ 見せる文は件数・送り先・送る本文・2 つの選び方を言う', () => {
    expect(memoryShareQuestionText(['A社の締めは 20 日'], 'Grok (xAI)')).toBe(
      [
        '🧠 この質問に関係しそうな覚えたことが 1 件あります。Grok (xAI)へ一緒に送ると答えに使えます。送るのは次の本文です:',
        '・A社の締めは 20 日',
        '',
        `一緒に送るなら「${MEMORY_SHARE_YES}」、質問だけなら「${MEMORY_SHARE_NO}」を押してください (ほかの言葉を話しかけると、この質問は送りません)。`,
      ].join('\n'),
    );
  });

  it('記憶の段落は見せた本文をそのまま並べる', () => {
    expect(memoryContextForLlm(['A', 'B'])).toBe('\n\n参考 —— 利用者が覚えておくよう頼んだこと (この質問に関係しそうな物):\n- A\n- B');
  });

  it('★ 組み立て: 天井に収まれば 質問 + 記憶 + 案内。超えるなら案内から外し、それでも超えるなら記憶も外してそう言う', () => {
    const mem = memoryContextForLlm(['A社']);
    expect(sharedPrompt('Q', ['A社'], 'H', 1000)).toEqual({ prompt: `Q${mem}H`, memoryDropped: false });
    expect(sharedPrompt('Q', ['A社'], 'H', `Q${mem}`.length)).toEqual({ prompt: `Q${mem}`, memoryDropped: false });
    expect(sharedPrompt('Q', ['A社'], 'H', `Q${mem}`.length - 1)).toEqual({ prompt: 'Q', memoryDropped: true });
    expect(sharedPrompt('Q', [], 'H', 2)).toEqual({ prompt: 'QH', memoryDropped: false });
    expect(sharedPrompt('Q', [], 'H', 1)).toEqual({ prompt: 'Q', memoryDropped: false });
    // 記憶が無ければ、質問だけで天井を超える形でも「記憶を送らなかった」とは言わない
    expect(sharedPrompt('QQ', [], '', 1)).toEqual({ prompt: 'QQ', memoryDropped: false });
    expect(MEMORY_DROPPED_NOTE).toBe('⚠ 覚えたことを足すと送れる長さを超えるので、覚えたことは送らず質問だけを送りました。');
  });
});
