/**
 * 用事と数字を **Notion のページ**にする (2026-12-28 · 利用者の答え「進めて」——「Notion への送信を作りますか？」への)。
 *
 * - 「今日の用事を Notion のページにして (親のページのリンク)」を読む。親のページは、**発話に書かれた ID が 1 つのときだけ**。
 *   無い・2 つ以上なら、推測せずに言い方を案内する。
 * - 組むのは意図だけ (作るのは、確認の窓の「実行」)。必須欄と天井は、今ある関門 (`voiceWriteRefusal`) が掛ける。
 * - Slack へ送る言い方・メールの下書きの言い方は、今までどおり (こちらは拾わない)。
 */
import { describe, expect, it } from 'vitest';
import { parseBriefingDraftCommand, parseBriefingPageCommand, parseBriefingSendCommand, briefingPageIntent } from '../agentBriefingSend';
import { dataPageIntent, notionPageIntent, notionPageLeadText, pageParentRefusal, parseDataDraftCommand, parseDataPageCommand, parseDataSendCommand, parsePagePhrase } from '../agentChain';
import { FIELD_PHRASES, voiceWriteActionLabel, voiceWritePreview, voiceWriteRefusal } from '../../../shared/voiceWriteRequirements';

const ID = '0123456789abcdef0123456789abcdef';
const DASHED = '01234567-89ab-cdef-0123-456789abcdef';
const URL = `https://www.notion.so/workspace/My-Page-${ID}?pvs=4`;
const TODAY = '2026-12-28';

describe('parsePagePhrase —— 拾う言い回しと、親のページ', () => {
  it.each([
    [`今日の用事を Notion のページにして ${URL}`, '今日の用事'],
    [`今日の用事をNotionのページにして${URL}`, '今日の用事'],
    [`${URL} の下に今日の用事を Notion のページにして`, '今日の用事'],
    [`今日の用事を ${URL} の下に Notion のページとして作ってください`, '今日の用事'],
    [`今日の用事を${URL}にNotionのページとして作って`, '今日の用事'],
    [`今日の用事をまとめて ノーション に送って ${URL}`, '今日の用事'],
    [`期限を Notion に保存して ${URL}`, '期限'],
    [`今やることを Notion に追加して。 ${URL}`, '今やること'],
    [`今月の売上を Ｎｏｔｉｏｎ のページにして ${URL}`, '今月の売上'],
    [`今日の用事を NOTION に書いて ${ID}`, '今日の用事'],
  ])('「%s」', (raw, head) => {
    expect(parsePagePhrase(raw)).toEqual({ head, parent: ID, found: 1 });
  });

  it('ハイフン入りの ID・大文字の ID も読む (小文字にそろえる)。ハイフンは、そのまま渡す', () => {
    expect(parsePagePhrase(`今日の用事を Notion のページにして ${DASHED}`)?.parent).toBe(DASHED);
    expect(parsePagePhrase(`今日の用事を Notion のページにして https://www.notion.so/${ID.toUpperCase()}`)?.parent).toBe(ID);
  });

  it('★ 親のページは、ID が 1 つのときだけ。無い・2 つ以上なら決めない', () => {
    expect(parsePagePhrase('今日の用事を Notion のページにして')).toEqual({ head: '今日の用事', parent: null, found: 0 });
    expect(parsePagePhrase('今日の用事を Notion のページにして https://www.notion.so/My-Page')).toEqual({ head: '今日の用事', parent: null, found: 0 });
    // データベースの表示のリンク (ID が 2 つ)・リンクが 2 本
    expect(parsePagePhrase(`今日の用事を Notion のページにして https://www.notion.so/${ID}?v=${'f'.repeat(32)}`)).toEqual({ head: '今日の用事', parent: null, found: 2 });
    expect(parsePagePhrase(`今日の用事を Notion のページにして ${URL} ${URL}`)?.found).toBe(2);
    // 32 桁より長い・短い 16 進の並び (コミットの名前ほか) は、ページの ID に数えない (リンクの中なら「見つからない」・裸なら、この頼みとして読まない)
    expect(parsePagePhrase(`今日の用事を Notion のページにして https://example.com/${'a'.repeat(40)}`)).toEqual({ head: '今日の用事', parent: null, found: 0 });
    expect(parsePagePhrase(`今日の用事を Notion のページにして https://example.com/${'a'.repeat(31)}`)?.found).toBe(0);
    expect(parsePagePhrase(`今日の用事を Notion のページにして ${'a'.repeat(40)}`)).toBeNull();
  });

  it.each([
    `「今日の用事」を Notion のページにして ${URL}`,
    `今日の用事を Notion のページにして「${URL}」`,
    `Notion を開いて`,
    `Notion のページを見せて ${URL}`,
    `今日の用事を Notion について教えて`,
    `今日の用事を Notion のページにしてから帰る ${URL}`,
    `今日の用事を Notion のページにしない ${URL}`,
    `今日の用事を #general に送って`,
    `今日の用事を a@example.com 宛のメールの下書きにして`,
    `今日の用事をページにして ${URL}`,
  ])('「%s」は読まない', (raw) => {
    expect(parsePagePhrase(raw)).toBeNull();
  });
});

describe('用事を Notion のページにする', () => {
  it.each([
    [`今日の用事を Notion のページにして ${URL}`, 'both'],
    [`今日の用事の一覧を Notion に送って ${URL}`, 'both'],
    [`期限を Notion のページにして ${URL}`, 'deadlines'],
    [`今月の締め切りを Notion に保存して ${URL}`, 'deadlines'],
    [`今やることを Notion のページにして ${URL}`, 'actions'],
  ])('「%s」', (raw, topic) => {
    expect(parseBriefingPageCommand(raw)).toEqual({ topic, parent: ID });
    // Slack へ送る読み・メールの下書きの読み・数字の読みは、拾わない
    expect([parseBriefingSendCommand(raw), parseBriefingDraftCommand(raw), parseDataPageCommand(raw), parseDataSendCommand(raw), parseDataDraftCommand(raw)]).toEqual([null, null, null, null, null]);
  });

  it('★ 親のページが 1 つに決まらなければ、言い方を案内する (推測しない)', () => {
    expect(parseBriefingPageCommand('今日の用事を Notion のページにして')).toEqual({
      refusal: '親にする Notion のページのリンクを 1 つだけ貼ってください (見つかりませんでした)。例: 今日の用事を Notion のページにして (ここに、親にするページのリンク)',
    });
    expect(parseBriefingPageCommand(`期限を Notion のページにして ${URL} ${DASHED}`)).toEqual({ refusal: pageParentRefusal(2, '期限') });
    expect(pageParentRefusal(2, '期限')).toContain('ページの ID が 2 つ書かれています');
  });

  it.each([`会議の議事録を Notion のページにして ${URL}`, `昨日の今日の用事を Notion のページにして ${URL}`, `今日の用事を #general に送って`, `今日の用事を a@example.com 宛のメールの下書きにして`])(
    '「%s」は拾わない',
    (raw) => {
      expect(parseBriefingPageCommand(raw)).toBeNull();
    },
  );

  it('★ 意図: 親のページ・件名 (話題と日付)・本文。今ある関門を通り、確認の窓には日本語の名前で並ぶ', () => {
    const intent = briefingPageIntent({ topic: 'both', parent: ID }, '今やること (2026-12-28 時点):\n・[早めに] 売上の記録が止まっています', TODAY);
    expect(intent).toEqual({
      kind: 'action', serviceId: 'notion', action: 'create-page', confidence: 1,
      params: { parentPageId: ID, title: '今日の用事 (2026-12-28)', body: '今やること (2026-12-28 時点):\n・[早めに] 売上の記録が止まっています' },
    });
    expect(voiceWriteRefusal(intent.serviceId, intent.action, intent.params)).toBeNull();
    expect(voiceWriteActionLabel('notion', 'create-page')).toBe('ページの作成');
    const rows = voiceWritePreview(intent.serviceId, intent.action, intent.params);
    expect(rows.map((r) => `${FIELD_PHRASES[r.field]?.name}: ${r.value.split('\\u000a')[0]}`)).toEqual([`親のページ: ${ID}`, '件名: 今日の用事 (2026-12-28)', '本文: 今やること (2026-12-28 時点):']);
    expect(briefingPageIntent({ topic: 'deadlines', parent: ID }, 'x', TODAY).params?.title).toBe('期限 (2026-12-28)');
    expect(briefingPageIntent({ topic: 'actions', parent: ID }, 'x', TODAY).params?.title).toBe('今やること (2026-12-28)');
  });

  it('★ 親のページが欠けた意図は、関門が断る (確認を出さない)', () => {
    expect(voiceWriteRefusal('notion', 'create-page', { title: 't', body: 'b' })).toEqual({ kind: 'missing-fields', missing: ['parentPageId'], screenInput: true });
    expect(voiceWriteRefusal('notion', 'create-page', notionPageIntent(ID, 't', 'x'.repeat(20_001)).params)?.kind).toBe('invalid-field');
  });

  it('案内の文: 作る前に見せること・押すまで作らないこと・親のページの条件を言う', () => {
    expect(notionPageLeadText('本文')).toBe('本文\n\n📄 この内容で Notion のページを作ります (親のページは、インテグレーションに共有済みの物にしてください)。下の確認で中身を見て、「実行」を押したときだけ作ります。');
  });
});

describe('数字を Notion のページにする', () => {
  it('数字の名前だけの頼みを読む。件名は、数字の名前と日付', () => {
    const cmd = parseDataPageCommand(`今月の売上を Notion のページにして ${URL}`);
    expect(cmd).toMatchObject({ parent: ID, question: { topic: 'sales' } });
    if (cmd === null || !('question' in cmd)) throw new Error('読めない');
    expect(dataPageIntent(cmd, '今月の売上は 120,000 円です。', TODAY).params).toEqual({ parentPageId: ID, title: '売上 (2026-12-28)', body: '今月の売上は 120,000 円です。' });
    expect(parseBriefingPageCommand(`今月の売上を Notion のページにして ${URL}`)).toBeNull();
  });

  it('親のページが無ければ、言い方を案内する。別の用件が混ざる形は読まない', () => {
    expect(parseDataPageCommand('今月の売上を Notion のページにして')).toEqual({ refusal: pageParentRefusal(0, '今月の売上') });
    expect(parseDataPageCommand(`今月の売上と来月の予定を Notion のページにして ${URL}`)).toBeNull();
    expect(parseDataPageCommand(`今日の用事を Notion のページにして ${URL}`)).toBeNull();
  });
});
