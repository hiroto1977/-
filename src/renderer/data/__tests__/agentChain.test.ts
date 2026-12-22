/**
 * パーソナルエージェントの複数の手順 (2026-12-20 · 段 4)。「(数字の問い) を #channel に送って」の読み方と、組む意図。
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_CHAIN_LABEL,
  dataDraftIntent,
  dataNotSentText,
  dataSendIntent,
  dataSendLeadText,
  mailDraftLeadText,
  parseDataDraftCommand,
  parseDataSendCommand,
} from '../agentChain';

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

describe('parseDataDraftCommand —— 数字をメールの下書きに (2026-12-22)', () => {
  const TO = 'keiri@example.com';
  it.each([
    [`今月の売上を ${TO} 宛のメールの下書きにして`, 'sales', 'this-month'],
    [`先月の営業利益を ${TO} にメールして`, 'profit', 'last-month'],
    [`売上高の合計を ${TO} 宛にメールの下書きを作って`, 'sales', 'all'],
    [`現預金を ${TO} にメールで送って`, 'cash', 'latest'],
    [`社員の人数を ${TO} 宛のメールの下書きにして`, 'members', 'latest'],
  ])('「%s」', (raw, topic, span) => {
    expect(parseDataDraftCommand(raw)).toEqual({ question: { topic, span }, to: TO });
  });

  // ★ 話題の語を含むだけの、別の用件のメールを、数字の頼みと取り違えない
  it.each([
    `今月の売上についての相談を ${TO} にメールして`, `売上が落ちた理由を ${TO} にメールして`, `今日の用事を ${TO} にメールして`,
    `今月を ${TO} にメールして`, `手元の現金の動きを ${TO} にメールして`, `今月の売上を ${TO} に送って`, '今月の売上を #general に送って', '今月の売上は？',
  ])('「%s」は読まない', (raw) => {
    expect(parseDataDraftCommand(raw)).toBeNull();
  });

  it('★ 宛先が 1 つに決まらなければ、言った物を例にして案内する', () => {
    expect(parseDataDraftCommand('今月の売上をメールの下書きにして')).toEqual({
      refusal: '宛先のメールアドレスを 1 つだけ書いてください (見つかりませんでした)。例: 今月の売上を name@example.com 宛のメールの下書きにして',
    });
    expect(parseDataDraftCommand('利益を a@example.com と b@example.com にメールして')).toEqual({
      refusal: '宛先のメールアドレスを 1 つだけ書いてください (2 つ書かれています)。例: 利益を name@example.com 宛のメールの下書きにして',
    });
  });

  it('下書きの意図と案内: 件名は話題と日付・本文は答えそのもの・メールは送らないと言う', () => {
    const subject = (topic: 'sales' | 'profit' | 'cash' | 'members') => dataDraftIntent({ question: { topic, span: 'latest' }, to: TO }, '本文', '2026-12-22');
    expect(subject('sales')).toEqual({ kind: 'action', serviceId: 'gmail', action: 'create-draft', params: { to: TO, subject: '売上 (2026-12-22)', body: '本文' }, confidence: 1 });
    expect((['profit', 'cash', 'members'] as const).map((t) => subject(t).params!.subject)).toEqual(['営業利益 (2026-12-22)', '手元の現預金 (2026-12-22)', 'チームの人数 (2026-12-22)']);
    expect(mailDraftLeadText('本文です', TO)).toBe(
      `本文です\n\n✉️ この内容で ${TO} 宛のメールの下書きを Gmail に作ります (メールは送りません)。下の確認で中身を見て、「実行」を押したときだけ作ります。送るときは、Gmail で下書きを開いて自分で送ってください。`,
    );
    expect(dataNotSentText({ text: '記録がありません。' })).toBe('記録がありません。\n\n送る数字が無いので、送る文は作っていません。');
  });
});
