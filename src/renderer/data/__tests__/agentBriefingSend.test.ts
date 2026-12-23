/**
 * 用事を送る (2026-12-22)。拾う言い回しと、**端末の外の人が読む文**に入れない物 (守りの用事・理由の文・覚えていること) と、
 * 欠けたまま送らないことを見る。
 */
import { describe, expect, it } from 'vitest';
import { SECURITY_ACTION_IDS, briefingDraftIntent, briefingSendBody, parseBriefingDraftCommand, parseBriefingSendCommand, type BriefingSendInput } from '../agentBriefingSend';
import { MAX_BRIEFING_DEADLINES, briefingDeadlineLine, dueDeadlines } from '../agentBriefing';
import { parseDataSendCommand } from '../agentChain';
import { EMPTY_DEADLINE_SETTINGS, sanitizeDeadlineSettings, upcomingDeadlines, type Deadline } from '../deadlineCalendar';
import type { DailyPlan } from '../goalCoach';
import type { NextAction, NextActions } from '../nextActions';

const TODAY = '2027-01-07';
const deadlines = upcomingDeadlines(sanitizeDeadlineSettings({ ...EMPTY_DEADLINE_SETTINGS, entity: 'sole-proprietor', withholding: 'monthly' }), TODAY);
const action = (patch: Partial<NextAction>): NextAction => ({ id: 'sales-gap', level: 'soon', title: '売上の記録が止まっています', why: '相手の名前を含む理由', target: 'sales', ...patch });
const list = (actions: readonly NextAction[], hidden = 0): NextActions => ({ actions, hidden, counts: { now: 0, soon: 0 } });
const input = (patch: Partial<BriefingSendInput> = {}): BriefingSendInput => ({ deadlines, calendarChosen: true, calendarNote: null, nextActions: list([action({})]), ...patch });
const GUARD = '守りの用事と覚えていることは、送る文に入れていません。';
/** 「今日の用事」を送るとき (画面の返事はゴールコーチのタスクも並べるので、それも入れないと言う)。 */
const GUARD_BOTH = '守りの用事・覚えていること・ゴールコーチのタスクは、送る文に入れていません。';

describe('parseBriefingSendCommand —— 拾う言い回し', () => {
  it.each([
    ['今日の用事を #general に送って', 'both', '#general'],
    ['今日の用事をまとめて Slack の #general に送ってください', 'both', '#general'],
    ['今日の用事の一覧を #general に送って', 'both', '#general'],
    ['期限を スラックの ＃経理 へ投稿して', 'deadlines', '#経理'],
    ['近い 期限 を #general に送って', 'deadlines', '#general'],
    ['今月の締め切りの一覧を #general に送って', 'deadlines', '#general'],
    ['締切を #general に送って', 'deadlines', '#general'],
    ['今やることを #team に流して', 'actions', '#team'],
    ['今日やることの一覧を #team に送って', 'actions', '#team'],
  ])('「%s」', (raw, topic, channel) => {
    expect(parseBriefingSendCommand(raw)).toEqual({ topic, channel });
    expect(parseDataSendCommand(raw)).toBeNull();
  });

  it.each([
    '今日の用事', '今日の用事を送って', '今日の用事を #a と #b に送って', '「今日の用事」を #general に送って',
    '会議の期限を #general に送って', '期限切れの物を #general に送って', '私が今やることを #general に送って', '今やること全部を #general に送って',
    '昨日の今日の用事を #general に送って', '今日の用事の件を #general に送って', '今月の売上を #general に送って',
  ])('「%s」は拾わない', (raw) => {
    expect(parseBriefingSendCommand(raw)).toBeNull();
  });
});

describe('briefingSendBody —— 送る文', () => {
  const due = dueDeadlines(deadlines);

  it('★ 期限と今やることを、時点と題だけで並べる (理由の文は入れない)', () => {
    const body = briefingSendBody('both', input({ nextActions: list([action({ id: 'claims-open', level: 'now', title: '苦情が 1 件' }), action({})]) }), TODAY);
    expect(body).toEqual({
      text: [`近い期限 (${TODAY} 時点):`, ...due.map(briefingDeadlineLine), `今やること (${TODAY} 時点):`, '・[急ぎ] 苦情が 1 件', '・[早めに] 売上の記録が止まっています'].join('\n'),
      note: GUARD_BOTH,
    });
    expect(due.length).toBeGreaterThan(0);
  });

  it('★ 守りの用事は送らない。それしか無ければ送る文を作らない', () => {
    expect(SECURITY_ACTION_IDS).toEqual(['security-critical', 'backup']);
    const guards = SECURITY_ACTION_IDS.map((id) => action({ id, title: `弱い所 ${id}` }));
    const body = briefingSendBody('actions', input({ nextActions: list([...guards, action({})], 2) }), TODAY);
    expect(body).toEqual({
      text: `今やること (${TODAY} 時点):\n・[早めに] 売上の記録が止まっています`,
      note: `${GUARD}一覧に出ていない用事がほかに 2 件あり、それも入っていません。`,
    });
    const only = { refusal: '送る用事が見つかりませんでした (守りの用事は送りません)。' };
    expect(briefingSendBody('actions', input({ nextActions: list(guards) }), TODAY)).toEqual(only);
    expect(briefingSendBody('deadlines', input({ deadlines: [] }), TODAY)).toEqual(only);
    // 「今日の用事」は、画面の返事に並ぶゴールコーチのタスクも送らないと言う
    expect(briefingSendBody('both', input({ deadlines: [], nextActions: list(guards) }), TODAY)).toEqual({ refusal: '送る用事が見つかりませんでした (守りの用事とゴールコーチのタスクは送りません)。' });
  });

  it('期限の用事は、両方を送るときは 1 度だけ・今やることだけなら入れる', () => {
    const next = list([action({ id: 'deadline-now', title: '期限の用事' })]);
    const both = briefingSendBody('both', input({ nextActions: next }), TODAY);
    expect(both).toEqual({ text: [`近い期限 (${TODAY} 時点):`, ...due.map(briefingDeadlineLine)].join('\n'), note: GUARD_BOTH });
    expect(briefingSendBody('actions', input({ nextActions: next }), TODAY)).toEqual({ text: `今やること (${TODAY} 時点):\n・[早めに] 期限の用事`, note: GUARD });
  });

  it('期限だけなら今やることも但し書きも付けない。多ければ件数を言う', () => {
    expect(briefingSendBody('deadlines', input({ nextActions: list([action({})], 3) }), TODAY)).toEqual({ text: [`近い期限 (${TODAY} 時点):`, ...due.map(briefingDeadlineLine)].join('\n'), note: '' });
    const many = (n: number): Deadline[] => Array.from({ length: n }, (_, i) => ({ ...due[0]!, title: `期限${i + 1}` }));
    const text = (n: number): string[] => (briefingSendBody('deadlines', input({ deadlines: many(n) }), TODAY) as { text: string }).text.split('\n');
    expect(text(MAX_BRIEFING_DEADLINES)).toHaveLength(MAX_BRIEFING_DEADLINES + 1);
    expect(text(MAX_BRIEFING_DEADLINES + 2).slice(-2)).toEqual([briefingDeadlineLine({ ...due[0]!, title: `期限${MAX_BRIEFING_DEADLINES}` }), 'ほか 2 件']);
  });

  it('★ 読めなかった物が在れば、欠けたまま送らずに断る', () => {
    for (const topic of ['deadlines', 'actions', 'both'] as const) {
      expect(briefingSendBody(topic, input({ calendarNote: '保存領域を読めません' }), TODAY)).toEqual({ refusal: '期限の設定を読めませんでした (保存領域を読めません)。欠けたまま送らないよう、送る文は作っていません。' });
      expect(briefingSendBody(topic, input({ nextActions: null }), TODAY)).toEqual({
        refusal: '記録を読めませんでした。欠けたまま送らないよう、送る文は作っていません。保管庫がロックされていないか確かめて、もう一度話しかけてください。',
      });
    }
  });

  it('期限のカレンダーを選んでいなければ、期限だけなら選ぶ場所を言い、両方なら入っていないと言う', () => {
    const none = { deadlines: [], calendarChosen: false };
    expect(briefingSendBody('deadlines', input(none), TODAY)).toEqual({
      refusal: '期限はまだ数えていません —— 「経営サマリー」の画面の「期限のカレンダー」で法人か個人事業かを選ぶと、送れるようになります。',
    });
    expect(briefingSendBody('both', input(none), TODAY)).toEqual({ text: `今やること (${TODAY} 時点):\n・[早めに] 売上の記録が止まっています`, note: `期限はまだ数えていないので入っていません。${GUARD_BOTH}` });
    expect(briefingSendBody('actions', input(none), TODAY)).toMatchObject({ note: GUARD });
  });
});

describe('parseBriefingDraftCommand —— メールの下書き', () => {
  const TO = 'taro.yamada+biz@mail.example.co.jp';
  it.each([
    [`今日の用事を ${TO} 宛のメールの下書きにして`, 'both'],
    [`今日の用事を${TO}宛てのメールの下書きにしてください。`, 'both'],
    [`今日の用事をまとめて ${TO} あてにメールの下書きを作って`, 'both'],
    [`今日の用事の一覧を ${TO} にメールして`, 'both'],
    [`今日の用事をメールで ${TO} に送って`, 'both'],
    [`${TO} 宛に今日の用事のメールの下書きを作成して`, 'both'],
    [`${TO} に期限をメールで送信して!`, 'deadlines'],
    [`今月の締切は ${TO} へ Gmail の下書きとして書いて下さい`, 'deadlines'],
    [`今やることを ${TO} 宛てにジーメールで送って`, 'actions'],
    ['今日の用事を ｔａｒｏ．ｙａｍａｄａ＋ｂｉｚ＠ｍａｉｌ．ｅｘａｍｐｌｅ．ｃｏ．ｊｐ 宛のメールの下書きにして！', 'both'],
  ])('「%s」', (raw, topic) => {
    expect(parseBriefingDraftCommand(raw)).toEqual({ topic, to: TO });
    expect(parseBriefingSendCommand(raw)).toBeNull();
  });

  it.each([
    `「今日の用事」を ${TO} 宛のメールの下書きにして`, `会議の期限を ${TO} 宛のメールの下書きにして`, `今日の用事を ${TO} 宛のメールの下書きにしてから寝る`,
    `昨日、今日の用事を ${TO} にメールして`, `今日の用事を ${TO} に送って`, '今日の用事', 'メールの下書きを作って', '今日の用事を #general に送って', 'おはよう',
  ])('「%s」は拾わない', (raw) => {
    expect(parseBriefingDraftCommand(raw)).toBeNull();
  });

  it('★ 宛先が無い・2 つ以上なら、推測せずに言い方を案内する', () => {
    expect(parseBriefingDraftCommand('今日の用事をメールの下書きにして')).toEqual({
      refusal: '宛先のメールアドレスを 1 つだけ書いてください (見つかりませんでした)。例: 今日の用事を name@example.com 宛のメールの下書きにして',
    });
    expect(parseBriefingDraftCommand('期限を a@example.com と b@example.com にメールして')).toEqual({
      refusal: '宛先のメールアドレスを 1 つだけ書いてください (2 つ書かれています)。例: 期限を name@example.com 宛のメールの下書きにして',
    });
    expect(parseBriefingDraftCommand('今やることをメールして')).toMatchObject({ refusal: expect.stringContaining('例: 今やることを name@example.com 宛') as string });
    // 案内の例は、そのまま言えば通る。
    expect(parseBriefingDraftCommand('今日の用事を name@example.com 宛のメールの下書きにして')).toEqual({ topic: 'both', to: 'name@example.com' });
  });

  it('下書きの意図: 件名に日付を付ける', () => {
    expect(briefingDraftIntent({ topic: 'deadlines', to: TO }, '本文です', TODAY)).toEqual({
      kind: 'action', serviceId: 'gmail', action: 'create-draft', params: { to: TO, subject: `期限 (${TODAY})`, body: '本文です' }, confidence: 1,
    });
  });
});

describe('ゴールコーチのタスクは送らない (2026-12-23)', () => {
  it('★ 「おはよう」の読みにコーチの予定が入っていても、送る文には 1 字も入らない (3 つの話題とも)', () => {
    const coachPlan: DailyPlan = {
      items: [{ id: 4, parent: 1, kind: 'task', title: '転職の面接の練習', due: '2027-01-10', minutes: 20, done: false }],
      overdue: [],
      minutes: 20,
      budget: 60,
    };
    // 「おはよう」と同じ読みをそのまま渡す (型は余分な欄を許す) —— 送る側が読まないことを、返す文で確かめる
    const whole = { ...input(), memoryCount: 0, memoryDates: [], coachPlan, labelOf: (id: string): string => id };
    for (const topic of ['deadlines', 'actions', 'both'] as const) {
      const body = briefingSendBody(topic, whole, TODAY);
      expect(body).toEqual(briefingSendBody(topic, input(), TODAY));
      expect(JSON.stringify(body)).not.toContain('面接');
      // 但し書き (利用者にだけ見せる) は「入れていません」と名前を言う。送る文そのものには名前も出ない
      expect('text' in body ? body.text : 'x').not.toContain('ゴールコーチ');
      expect('text' in body).toBe(true);
    }
    expect(JSON.stringify(coachPlan)).toContain('面接'); // 針が的に当たる標本
  });
});
