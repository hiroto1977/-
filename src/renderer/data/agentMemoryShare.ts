/**
 * パーソナルエージェントの**覚えたことを AI へ渡す** (2026-12-20 · 段 3 · 利用者の答え「お願い」——
 * 「送る前に毎回中身を見せて選んでもらう形で作ってよいですか？」への)。
 *
 * AI コンシェルジュの自由質問 (端末内の AI・Grok へ回る物) に、関係しそうな覚えたことが在るときだけ、
 * **送る前に**その中身を会話に並べて「覚えたことも送る」「質問だけ送る」を選んでもらう。
 *
 * - **選ぶまで送らない**。関係しそうな記憶が 1 件も無ければ、今までどおり質問だけを送る (尋ねない)。
 * - **送る物は見せた物だけ**。並べた記憶の本文 (`relevantMemories` の結果) をそのまま本文に足す。
 * - **天井**。足すと送る文の天井を超えるなら、記憶は送らずにそう言う (切って一部だけ送らない)。
 * - 送る本文の検査 (秘密の綴りを断る) は `assistant/chat` の漏斗が掛ける。記憶は書く時にも秘密を断っている。
 *
 * 純関数で、IO は持たない (読み書きと送信は `ChatbotWidget` がする)。
 */
import { displayField } from '../../shared/apiResponse';
import { charsOverCeiling } from '../../shared/inputCeiling';
import { MAX_AGENT_MEMORY_CHARS } from './agentMemory';

/** 一度に AI へ渡す記憶の数の天井。 */
export const MAX_SHARED_MEMORIES = 5;

/** 覚えたことも一緒に送るときに押す (話しかける) 言葉。 */
export const MEMORY_SHARE_YES = '覚えたことも送る';

/** 質問だけを送るときに押す (話しかける) 言葉。 */
export const MEMORY_SHARE_NO = '質問だけ送る';

/** 比べるための形 (全角と半角・大文字と小文字を揃える)。 */
function fold(s: string): string {
  return s.normalize('NFKC').toLowerCase();
}

/**
 * 質問から手がかりの語を取り出す —— 漢字・片仮名・英字・数字が 2 文字以上続く所 (平仮名は助詞が多いので区切りにする)。
 */
export function questionTerms(question: string): readonly string[] {
  return fold(question).match(/[\p{Script=Han}\p{Script=Katakana}ーa-z0-9]{2,}/gu) ?? [];
}

/**
 * 質問に関係しそうな記憶の本文 (覚えた順のまま・`MAX_SHARED_MEMORIES` 件まで)。
 * 手がかりの語を 1 つでも含む記憶を選ぶ。読めない行は選ばない。
 */
export function relevantMemories(question: string, rows: readonly Record<string, unknown>[]): readonly string[] {
  // 語が無ければ `some` が偽を返すので、1 件も選ばない (別の門は要らない)。
  const terms = questionTerms(question);
  const out: string[] = [];
  for (const r of rows) {
    if (typeof r.text !== 'string') continue;
    // 空の本文は、どの語 (2 文字以上) も含まないので選ばれない。
    const body = r.text.trim();
    const key = fold(body).replace(/\s/gu, '');
    if (terms.some((t) => key.includes(t))) out.push(body);
    if (out.length === MAX_SHARED_MEMORIES) break;
  }
  return out;
}

/** 送る前に見せる文 (並べた記憶の本文がそのまま送る物)。 */
export function memoryShareQuestionText(memories: readonly string[], recipient: string): string {
  return [
    `🧠 この質問に関係しそうな覚えたことが ${memories.length} 件あります。${recipient}へ一緒に送ると答えに使えます。送るのは次の本文です:`,
    ...memories.map((m) => `・${displayField(m, MAX_AGENT_MEMORY_CHARS)}`),
    '',
    `一緒に送るなら「${MEMORY_SHARE_YES}」、質問だけなら「${MEMORY_SHARE_NO}」を押してください (ほかの言葉を話しかけると、この質問は送りません)。`,
  ].join('\n');
}

/** AI へ送る本文に足す記憶の段落。 */
export function memoryContextForLlm(memories: readonly string[]): string {
  return ['', '', '参考 —— 利用者が覚えておくよう頼んだこと (この質問に関係しそうな物):', ...memories.map((m) => `- ${m}`)].join('\n');
}

/** 送る本文の組み立ての結果。 */
export interface SharedPrompt {
  readonly prompt: string;
  /** 記憶を足すと天井を超えたので、記憶を送らなかった。 */
  readonly memoryDropped: boolean;
}

/**
 * 送る本文を組む。足す順は 記憶 → 画面の案内 で、天井を超えるなら案内から先に外し、それでも超えるなら記憶も外す
 * (外したことは `memoryDropped` で言う —— 記憶の一部だけを送ることはしない)。
 */
export function sharedPrompt(question: string, memories: readonly string[], hint: string, ceiling: number): SharedPrompt {
  const withMemory = memories.length === 0 ? question : question + memoryContextForLlm(memories);
  if (charsOverCeiling(withMemory + hint, ceiling) === 0) return { prompt: withMemory + hint, memoryDropped: false };
  if (charsOverCeiling(withMemory, ceiling) === 0) return { prompt: withMemory, memoryDropped: false };
  return { prompt: question, memoryDropped: memories.length > 0 };
}

/** 記憶を送れなかったときに答えへ添える文。 */
export const MEMORY_DROPPED_NOTE = '⚠ 覚えたことを足すと送れる長さを超えるので、覚えたことは送らず質問だけを送りました。';
