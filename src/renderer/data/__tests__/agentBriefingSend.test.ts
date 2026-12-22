/**
 * 用事を送る (2026-12-22)。拾う言い回しと、**端末の外の人が読む文**に入れない物 (守りの用事・理由の文・覚えていること) と、
 * 欠けたまま送らないことを見る。
 */
import { describe, expect, it } from 'vitest';
import { SECURITY_ACTION_IDS, briefingSendBody, parseBriefingSendCommand, type BriefingSendInput } from '../agentBriefingSend';
import { MAX_BRIEFING_DEADLINES, briefingDeadlineLine, dueDeadlines } from '../agentBriefing';
import { parseDataSendCommand } from '../agentChain';
import { EMPTY_DEADLINE_SETTINGS, sanitizeDeadlineSettings, upcomingDeadlines, type Deadline } from '../deadlineCalendar';
import type { NextAction, NextActions } from '../nextActions';

const TODAY = '2027-01-07';
const deadlines = upcomingDeadlines(sanitizeDeadlineSettings({ ...EMPTY_DEADLINE_SETTINGS, entity: 'sole-proprietor', withholding: 'monthly' }), TODAY);
const action = (patch: Partial<NextAction>): NextAction => ({ id: 'sales-gap', level: 'soon', title: '売上の記録が止まっています', why: '相手の名前を含む理由', target: 'sales', ...patch });
const list = (actions: readonly NextAction[], hidden = 0): NextActions => ({ actions, hidden, counts: { now: 0, soon: 0 } });
const input = (patch: Partial<BriefingSendInput> = {}): BriefingSendInput => ({ deadlines, calendarChosen: true, calendarNote: null, nextActions: list([action({})]), ...patch });
const GUARD = '守りの用事と覚えていることは、送る文に入れていません。';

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
      note: GUARD,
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
  });

  it('期限の用事は、両方を送るときは 1 度だけ・今やることだけなら入れる', () => {
    const next = list([action({ id: 'deadline-now', title: '期限の用事' })]);
    const both = briefingSendBody('both', input({ nextActions: next }), TODAY);
    expect(both).toEqual({ text: [`近い期限 (${TODAY} 時点):`, ...due.map(briefingDeadlineLine)].join('\n'), note: GUARD });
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
    expect(briefingSendBody('both', input(none), TODAY)).toEqual({ text: `今やること (${TODAY} 時点):\n・[早めに] 売上の記録が止まっています`, note: `期限はまだ数えていないので入っていません。${GUARD}` });
    expect(briefingSendBody('actions', input(none), TODAY)).toMatchObject({ note: GUARD });
  });
});
