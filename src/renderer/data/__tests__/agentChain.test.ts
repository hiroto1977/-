/**
 * パーソナルエージェントの複数の手順 (2026-12-20 · 段 4)。「(数字の問い) を #channel に送って」の読み方と、組む意図。
 */
import { describe, expect, it } from 'vitest';
import { AGENT_CHAIN_LABEL, dataSendIntent, dataSendLeadText, parseDataSendCommand } from '../agentChain';

describe('parseDataSendCommand —— 調べて送る言い回し', () => {
  it.each([
    ['今月の売上を Slack の #general に送って', { topic: 'sales', span: 'this-month' }, '#general'],
    ['今月の売上をまとめて Slack の #general に送って', { topic: 'sales', span: 'this-month' }, '#general'],
    ['先月の利益を #keiei へ投稿してください', { topic: 'profit', span: 'last-month' }, '#keiei'],
    ['社員の人数をスラックの＃team に送って。', { topic: 'members', span: 'latest' }, '#team'],
    ['売上を #sales チャンネルに流して', { topic: 'sales', span: 'latest' }, '#sales'],
    // ★ 送り先の名前に話題の語が在っても、問いは結びより前だけから読む
    ['社員の人数を #売上 に送って', { topic: 'members', span: 'latest' }, '#売上'],
  ])('「%s」は調べて送る', (raw, question, channel) => {
    expect(parseDataSendCommand(raw)).toEqual({ question, channel });
  });

  // ★ 今までの経路に任せる形 —— 送る文を利用者が書いた・送り先が決まらない・数字の問いでない・送ると言っていない
  it.each([
    'Slack の #general に「今月の売上は好調」と送って',
    '今月の売上を #general と #sales に送って',
    '今月の売上を送って',
    '会議の資料を #general に送って',
    '今月の売上は？',
    '今月の売上を #general で見せて',
    '「好調」の売上を #general に送って',
  ])('「%s」は読まない', (raw) => {
    expect(parseDataSendCommand(raw)).toBeNull();
  });
});

describe('組む意図と文', () => {
  it('★ 送る意図は Slack の送信で、本文は調べた答えそのもの・送り先は読んだ 1 つ', () => {
    const cmd = parseDataSendCommand('今月の売上を #general に送って')!;
    expect(dataSendIntent(cmd, '今月の売上は 10 万円です。')).toEqual({
      kind: 'action',
      serviceId: 'slack',
      action: 'send-message',
      params: { channel: '#general', text: '今月の売上は 10 万円です。' },
      confidence: 1,
    });
  });

  it('送る前の案内は、確認で「実行」を押したときだけ送ると言う', () => {
    expect(dataSendLeadText('今月の売上は 10 万円です。', '#general')).toBe(
      '今月の売上は 10 万円です。\n\n📤 この内容を Slack の #general に送ります。下の確認で送る中身を見て、「実行」を押したときだけ送ります。',
    );
    expect(AGENT_CHAIN_LABEL).toBe('パーソナルエージェント · 調べて送る (送る前に確認)');
  });
});
