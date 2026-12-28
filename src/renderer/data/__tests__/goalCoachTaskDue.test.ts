/**
 * ゴールコーチの**タスク 1 つの期日を動かす** (「#4 を1週間延ばして」「#4 の期日を変える: 4月10日」) の検査
 * (2026-12-24 · 利用者の答え「進めて」——「次は、「#4 を1週間延ばして」でタスク 1 つの期日だけを延ばせるようにしますか？」)。
 *
 * 動くのは名指しした物だけ。長さは**いまの期日から暦どおりに**足し、日は 1 つに決まる物だけを読む。決まらない・できないなら変えずに、通る言い方を出す。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, sanitizeCoachState, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';

const TODAY = '2026-12-24';
type Said = CoachTurn & { readonly state: CoachState };

function say(state: CoachState | null, line: string, today = TODAY): Said {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
}
const talk = (state: CoachState | null, lines: readonly string[], today = TODAY): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l, today).state, state) as CoachState;
const answers = (due: string): readonly string[] => ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', due, '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, answers('半年後'));
/** 動いている計画 (目標の期限 2027-06-30・#4〜#6 の期日 2027-02-09)。 */
const PLAN = talk(REVIEW, ['進めて', '期限を変える: 2027-06-30']);
const node = (state: CoachState, id: number): GoalNode => {
  const n = state.nodes.find((x) => x.id === id);
  if (n === undefined) throw new Error(`#${id} が無い`);
  return n;
};
const dueOf = (state: CoachState, id = 4): string | null => node(state, id).due;
const dueAfter = (line: string, state = PLAN, today = TODAY): string | null => dueOf(say(state, line, today).state);
const patched = (state: CoachState, id: number, change: Partial<GoalNode>): CoachState => ({ ...state, nodes: state.nodes.map((n) => (n.id === id ? { ...n, ...change } : n)) });
/** 期日を自分で動かした姿。 */
const moved = (state: CoachState, id: number, due: string): CoachState => patched(state, id, { due, ownDue: true });
/** 期日を聞いた印・動かした印を除いた姿 (印は次の 1 手の読み方だけに効く)。 */
const bare = ({ dueFor: _asked, dueMoved: _moved, ...rest }: CoachState): Omit<CoachState, 'dueFor' | 'dueMoved'> => rest;
/** タスクの期日の話としての返事。 */
const ABOUT_DUE = /の新しい期日|の期日は|をいつにしますか|1 つずつ/u;
/** 期日を決め直す言い方 (と、読めない日)。 */
const DUE_SAY = /の期日を変える|null/u;
/** 何も変えていない。 */
const unchanged = (t: Said, line: string, state = PLAN): void => expect(bare(t.state), line).toEqual(bare(state));
const T4 = node(PLAN, 4).title;
const T5 = node(PLAN, 5).title;

/** ボタンと、文に「」で挙げた言い方のうち、期日か期限か習慣を動かす物。 */
const offered = (t: CoachTurn): readonly string[] => [...new Set([...t.suggestions, ...[...t.text.matchAll(/「((?:#[0-9]+ |期限を)[^」○]+)」/gu)].map((m) => String(m[1]))])].filter((b) => /^(?:#[0-9]+ (?:の期日|習慣をやめる)|期限を)/u.test(b));
const planOf = (s: CoachState): string => JSON.stringify([s.nodes, s.answers]);

// 2026-12-28 から、戻す物が無いときの「元に戻して」には、コーチが「戻せる変更が、いまはありません」と答える (何も戻さない)。直す前は、コーチが応えなかった。
/** 「元に戻して」に、戻す物が無いと答えるだけか (計画も期限も変えない)。 */
const backNone = (s: CoachState): boolean => {
  const t = coachTurn(s, '元に戻して', TODAY);
  return t !== null && t.state !== null && t.text.startsWith('戻せる変更が、いまはありません') && JSON.stringify([t.state.nodes, t.state.answers, t.state.rest ?? null]) === JSON.stringify([s.nodes, s.answers, s.rest ?? null]);
};

describe('タスクの期日: 長さで延ばす', () => {
  it('標本: 目標の期限と #4 の期日', () => {
    expect([PLAN.answers.due, dueOf(PLAN), dueOf(PLAN, 5), dueOf(PLAN, 16), PLAN.phase, REVIEW.phase]).toEqual(['2027-06-30', '2027-02-09', '2027-02-09', '2027-06-30', 'active', 'review']);
  });

  it('★ いまの期日から、暦どおりに延ばす', () => {
    for (const [line, want] of [
      ['#4 を1週間延ばして', '2027-02-16'], ['#4 を3日延ばして', '2027-02-12'], ['#4 を10日延ばす', '2027-02-19'], ['#4 を1か月延ばして', '2027-03-09'], ['#4 を1か月半延ばして', '2027-03-24'], ['#4 の期日を延ばす: 2週間', '2027-02-23'],
      ['#4 を延ばす: 3日間', '2027-02-12'], ['#4 の期限を延ばす: 1週間', '2027-02-16'], ['#4 の期日を1週間延長', '2027-02-16'], ['#4 の〆切を1週間延ばして', '2027-02-16'], ['#4 の納期を1週間延ばして', '2027-02-16'], ['#4 の締め切りは1週間延ばして', '2027-02-16'],
      ['#4 の締切日を1週間延ばして', '2027-02-16'], ['#4 の期限日を1週間延ばして', '2027-02-16'], ['#4 の予定を1週間延ばして', '2027-02-16'], ['#4 の予定日を1週間延ばして', '2027-02-16'], ['#4 の日程を1週間延ばして', '2027-02-16'], ['#4 の日付を1週間延ばして', '2027-02-16'],
      ['#4 を1か月延長でお願いします', '2027-03-09'], ['#4 を遅らせる: 1週間', '2027-02-16'], ['#4 を期日の1週間後にして', '2027-02-16'], ['#4 をもう1週間後にして', '2027-02-16'], ['#4 をさらに1週間後にずらして', '2027-02-16'], ['#4 の期日の3日後にして', '2027-02-12'], ['#4 の期限から1週間後に変えて', '2027-02-16'],
    ] as const) expect(dueAfter(line), line).toBe(want);
    // 月の終わりは、先の月の終わりへ丸める
    expect(dueAfter('#4 を1か月延ばして', patched(PLAN, 4, { due: '2027-01-31' }))).toBe('2027-02-28');
  });

  it('★ 動くのは名指しした 1 つだけ。何日から何日へかを言い、元へ戻すボタンを出す', () => {
    const t = say(PLAN, '#5 を1週間延ばして');
    expect(t.state).toEqual({ ...moved(PLAN, 5, '2027-02-16'), dueMoved: [{ id: 5, from: '2027-02-09' }] });
    expect(t.text).toBe(`📆 #5 「${T5}」の期日を 2027-02-09 から 2027-02-16 に変えました。\n(段階「現状の数字をつかむ」の期日 2027-02-09 より後になります。ほかのタスクの期日は変えていません)`);
    expect(t.suggestions).toEqual(['今日の予定', '全体を見せて', '#5 の期日を変える: 2027-02-09']);
    // 段階の期日と同じ日へ戻せば、自分で動かした印も外れる
    unchanged(say(t.state, '#5 の期日を変える: 2027-02-09'), '戻す');
    // 段階の期日より前へ動かすなら、断り書きは要らない
    expect(say(PLAN, '#5 の期日を変える: 1月20日').text).toBe(`📆 #5 「${T5}」の期日を 2027-02-09 から 2027-01-20 に変えました。`);
    // もう過ぎた日には戻せないので、戻すボタンを出さない
    expect(say(PLAN, '#5 の期日を変える: 1週間後', '2027-02-20').suggestions).toEqual(['今日の予定', '全体を見せて']);
  });

  it('★ 計画の確認中も使える (確認のまま)', () => {
    for (const line of ['はい、#4 を1週間延ばして', 'OKです。#4 だけ1週間延ばしてください', '#4 を1週間延ばして、進めて']) {
      const t = say(REVIEW, line);
      expect(t.state.phase, line).toBe('review');
      expect(bare(t.state), line).toEqual(moved(REVIEW, 4, '2027-02-15'));
      expect(t.suggestions, line).toEqual(['進めて', '見直して', 'やり直し', '#4 の期日を変える: 2027-02-08']);
      expect(t.text, line).toMatch(/\n\nこの計画で進めてよければ「進めて」と答えてください。$/u);
    }
  });

  it('★ 同じ頼みのいろいろな言い方を読む', () => {
    for (const line of [
      '＃４を１週間延ばして', '#4 を1週間延ばしてください', '#4 を1週間延ばしてほしいです', '#4 を1週間延ばしたいです', '#4 を1週間延ばしてくれる？', '#4 を1週間延ばしてもらえますか？', '#4 を1週間延ばしておいて', '#4 を1週間延ばしといてください', '#4 を一週間のばして', '#4 1週間延期', '#4 は1週間延期で', '#4 を約1週間延ばして', '#4 の期日だけ1週間延ばして', '#4 をいまの期日から1週間延ばして', '来週は出張なので #4 を1週間延ばして', 'やっぱ #4 を1週間延ばして',
      '#4 を1週間後ろ倒しして', '#4 を1週間後ろにずらして', '#4 を1週間先送りにして', '#4 をもう1週間だけ延ばして', '#4 もう1週間延ばして', '#4、1週間延ばして', '#4 を、1週間、延ばして', '#4 だけ1週間延ばして', '「#4 を1週間延ばして」', '#4 を1週間延ばして🙏🏻', '#4 を1週間延ばして〜！', '#4 を1週間延ばしてよ',
      '#4 を1週間延ばしてくれない？', '#4 を1週間延ばしてもらっていい？', '#4 のタスクを1週間延ばして', '#4 の期日も1週間延ばして', '#4 の完了日を1週間延ばして', '#4 の完了予定日を1週間延ばして',
      `#4 「${T4}」を1週間延ばして`, `#4 の「${T4}」を1週間延ばして`, `#4 ${T4} を1週間延ばして`, '#4 売上と費用を1週間延ばして', '#4 「売上と費用」を1週間延ばして', 'タスク #4 を1週間延ばして', 'やっぱり、#4 を1週間延ばして', 'すみませんが #4 を1週間延ばして', 'あと #4 を1週間延ばして', '今日は #4 を1週間延ばして', 'お疲れさまです。#4 を1週間延ばして', 'できたら #4 を1週間延ばして', '1. #4 を1週間延ばして', '体調が悪くて #4 を1週間延ばして',
      '#4 を1週間延ばして。よろしく', '#4 を1週間延ばして、お願いします', '#4 を1週間延ばして、よろしくお願いします🙏', '#4 を1週間延ばして。ありがとう！', '#4 を1週間延ばして、助かる！', '#4 を1週間延ばして、ごめんね',
    ]) expect(dueAfter(line), line).toBe('2027-02-16');
  });

  it('★ わけを前に添えた頼みを読む (わけの中の「できなかった」「日付」「終わらない」に引かれない)', () => {
    for (const line of [
      '忙しいので #4 を1週間延ばして', '来客があるため、#4 を1週間延ばして', '#5 が遅れているので #4 を1週間延ばして', '#4 は忙しいので1週間延ばして', '#4 は忙しくて、1週間延ばして', '#4 できなかったので1週間延ばして', '#4 できなかった。1週間延ばして', '#4 が終わらないから1週間延ばして', '#4 が終わりません。1週間延ばしてください',
      '#4 は先方の都合で1週間延ばして', '#4 は出張で、1週間延ばして', '#4 を4月10日の納品のため1週間延ばして', '#4 は1週間延ばしたかったけど無理だったので、1週間延ばして', '#4 は半分できたけど、1週間延ばして', '#4 なんだけど、1週間延ばして',
      '#4 できなかった、1週間延ばして', '#4 は毎日やる時間がないので1週間延ばして', '#4 は取り消しの連絡を待っているので1週間延ばして', '#4 はやり直しになったので1週間延ばして', '#4 は優先度が低いので1週間延ばして', '#4 は完了できそうにないので1週間延ばして',
    ]) {
      const t = say(PLAN, line);
      expect(dueOf(t.state), line).toBe('2027-02-16');
      expect(t.state.splitFor, line).toBeUndefined();
    }
    // 対照: 頼みが無ければ、今までどおり原因を聞く
    expect(say(PLAN, '#4 できなかった').state.splitFor).toBe(4);
    expect(say(PLAN, '#4 は雨なのでできなかった').state.splitFor).toBe(4);
  });

  it('★ わけを後ろに添えた頼みも読む', () => {
    for (const line of ['#4 を1週間延ばして、忙しいので', '#4 を1週間延ばして 忙しいから', '#4 を1週間延ばして(忙しいので)', '#4 を1週間延ばして。体調が悪くて', '#4 を1週間延ばして。今日は無理', '#4 を1週間延ばして。半分はできた', '#4 を1週間延ばして、まだ終わりそうにない', '#4 を1週間延ばしてください。忙しくて終わりません']) expect(dueAfter(line), line).toBe('2027-02-16');
  });
});

describe('タスクの期日: 日を言う', () => {
  it('★ 1 つに決まる日を読む (今日・明日・日付・今日から数える日)', () => {
    for (const [line, want] of [
      ['#4 の期日を変える: 4月10日', '2027-04-10'], ['#4 の期日を変える 4月10日', '2027-04-10'], ['#4 の期日を変える: 2027-04-10', '2027-04-10'], ['#4 の期限を変える: 2027年4月10日(土)', '2027-04-10'], ['#4 の期日を変更: 来月末', '2027-01-31'], ['#4 の期日: 4月10日', '2027-04-10'], ['#4 をずらす: 4月10日', '2027-04-10'], ['#4 の完了日を変える: 4月10日', '2027-04-10'],
      ['#4 を4月10日にして', '2027-04-10'], ['#4 を4月10日に変えて', '2027-04-10'], ['#4 を4月10日に設定して', '2027-04-10'], ['#4 を4月10日まで延ばして', '2027-04-10'], ['#4 を4月10日へ変更', '2027-04-10'], ['#4 を4月10日に移動して', '2027-04-10'], ['#4 の期日を4月10日にしておいて', '2027-04-10'],
      ['#4 は4月10日まで', '2027-04-10'], ['#4 の期日は4月10日', '2027-04-10'], ['#4 の期日を4月10日に', '2027-04-10'], ['#4 の期日は4月10日です', '2027-04-10'], ['#4 は4月10日でお願いします', '2027-04-10'],
      ['#4 を今日中にして', TODAY], ['#4 を明日にして', '2026-12-25'], ['#4 を明日に', '2026-12-25'], ['#4 をあしたに回して', '2026-12-25'], ['#4 を明日に持ち越して', '2026-12-25'], ['#4 を明後日にずらして', '2026-12-26'], ['#4 をしあさってにして', '2026-12-27'], ['#4 は明日で', '2026-12-25'], ['#4 は4月10日で', '2027-04-10'], ['#4 今日できないから明日にして', '2026-12-25'], ['今日は無理なので #4 を明日にして', '2026-12-25'],
      ['#4 を3日後にして', '2026-12-27'], ['#4 の期日を変える: 1週間後', '2026-12-31'], ['#4 を今日から1週間後にして', '2026-12-31'], ['#4 の期日を変える: 1週間', '2026-12-31'], ['#4 を月末にして', '2026-12-31'], ['#4 を来月10日にして', '2027-01-10'], ['#4 を今月の28日にして', '2026-12-28'], ['#4 を再来月の1日にして', '2027-02-01'],
      ['#4 を1週間以内にして', '2026-12-31'], ['#4 を3月の終わりにして', '2027-03-31'], ['#4 の期日は4月10日です。よろしくお願いします', '2027-04-10'], ['#4 の期日を変える: 4月10日、よろしく', '2027-04-10'],
    ] as const) expect(dueAfter(line), line).toBe(want);
    // 年をまたぐ「来月10日」
    expect(dueAfter('#4 を来月10日にして', PLAN, '2026-12-01')).toBe('2027-01-10');
    // 暦に無い日は、読めなかったと言う
    expect(say(PLAN, '#4 を再来月の30日にして').text).toContain('日付として読めませんでした');
  });

  it('★ わけの中の日付を、新しい期日と取り違えない', () => {
    for (const [line, want] of [
      ['#4 は2月9日に間に合わないので明日にして', '2026-12-25'], ['#4 は1月10日に出張があるので明日にして', '2026-12-25'], ['#4 は12/28から休みなので明日にして', '2026-12-25'], ['#4 は12/20まで忙しかったので明日にして', '2026-12-25'], ['#4 は1月10日に出張があるので来月末にして', '2027-01-31'],
      ['#4 は忙しいので4月10日にして', '2027-04-10'], ['#4 は忙しいから3日後にして', '2026-12-27'], ['#4 は雨だから3日後にして', '2026-12-27'], ['#4 は先方の確認が終わったので明日にして', '2026-12-25'], ['#4 を明日にして。今日は終わり', '2026-12-25'], ['#4 は12/28の予定だったけど明日にして', '2026-12-25'], ['#4 が無理、明日にして', '2026-12-25'],
    ] as const) {
      expect(dueAfter(line), line).toBe(want);
      expect(node(say(PLAN, line).state, 4).done, line).toBe(false);
    }
    // 過ぎた日を言うわけを、来年の同じ日と読まない
    for (const line of ['#4 は2月9日までにできなかったので明日にして', '#4 は2月9日だったけど明日にして']) expect(dueAfter(line, PLAN, '2027-02-20'), line).toBe('2027-02-21');
  });

  it('★ 1 つに決まらない日は、変えずに読める言い方を案内する', () => {
    for (const line of ['#4 は会議から3日後にして', '#4 は会議の3日後にして', '#4 を納品から1週間後にして', '#4 を明日の翌日にして', '#4 を来週まで延ばして', '#4 の期日を変える: そのうち', '#4 を2〜3日後にして', '#4 を4月1日からにして', '#4 を延ばす: いつか', '#5 は #4 の3日後にして', '#4 を4月10日の翌日にして', '#4 を4月10日の前日にして', '#4 を年明けにして', '#4 は忙しいので年明けにして', '#4 を4月10日ではなく来週にして']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.text, line).toContain('の新しい期日を日付として読めませんでした。');
      expect(t.text, line).toContain('期日は変えていません (いまは 2027-02-09)。');
      expect(t.suggestions.length, line).toBe(3);
    }
    // 例は、いま打って通る日付と長さ (いまの期日より後)
    const t = say(PLAN, '#4 を年明けにして');
    expect(t.text).toContain('「#4 の期日を変える: 2027-02-16」のような日付か、「#4 の期日を延ばす: 1週間」のような長さで話してください。');
    expect(t.suggestions).toEqual(['#4 の期日を延ばす: 1週間', '#4 の期日を延ばす: 3日間', '全体を見せて']);
    expect(dueAfter('#4 の期日を変える: 2027-02-16')).toBe('2027-02-16');
  });

  it('★ 日付にほかの言葉が混ざるなら、その日でよいかを確かめる', () => {
    for (const line of ['#4 を4月10日の会議の前にして', '#4 の期日を変える: 4月10日の会議まで', '#4 を4月10日にしてもいい？', '#4 を4月10日にしたいんだけど', '#4 を4月10日にして？', '#4 は4月10日に完了予定', '#4 を4月10日までに完了', '#4 は4月10日にやる', '#4 を4月10日までに終わらせる', '#4 の期日は4月10日ですか', '#4 の期日、4月10日か', '#4 を4月10日まで延ばしますか', '#4 の期日は4月10日で、まだ余裕がある']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.text, line).toContain('まだ変えていません (いまは 2027-02-09)。2027-04-10 にするなら「#4 の期日を変える: 2027-04-10」と話してください。');
      expect(t.suggestions, line).toEqual(['#4 の期日を変える: 2027-04-10', '全体を見せて']);
    }
  });

  it('★ 「明日にするか」「明日にしますか」は、変えずに確かめる', () => {
    for (const line of ['#4 を明日にするか', '#4 を明日にしますか', '#4 を明日にするかな', '#4 を明日にすると思う', '#4 を明日にしても大丈夫ですか？', '#4 を明日にしていい？', '#4 を明日の朝にして', '#4 を明日の15時にして', '#4 を4月10日ではなく明日にして', '#4 を4月10日じゃなくて明日にして']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.suggestions, line).toEqual(['#4 の期日を変える: 2026-12-25', '全体を見せて']);
    }
  });

  it('★ 読んだ日のほかにも日を言っていれば、その日と決めずに確かめる。曜日が合っていれば受け取る', () => {
    for (const [line, day] of [
      ['#4 を3か月後の月末にして', '2027-03-24'], ['#4 を年末の30日にして', '2026-12-31'], ['#4 を4月10日(金)にして', '2027-04-10'], ['#4 を来週の4月10日にして', '2027-04-10'],
      ['#4 を2月8日から明日に変えて', '2026-12-25'], ['#4 の期日を2月10日から2月20日に変更', '2027-02-20'], ['#4 を3月末か4月10日にして', '2027-04-10'],
    ] as const) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.suggestions[0], line).toBe(`#4 の期日を変える: ${day}`);
    }
    for (const [line, day] of [['#4 を1週間後の木曜にして', '2026-12-31'], ['#4 を4月10日の土曜日にして', '2027-04-10'], ['#4 を4月10日(土)にして', '2027-04-10'], ['#4 を今日から1週間後にして', '2026-12-31'], ['#4 を遅くとも4月10日までにして', '2027-04-10']] as const) expect(dueAfter(line), line).toBe(day);
  });
});

describe('タスクの期日: 決めずに確かめる', () => {
  it('★ いまの期日からとも今日からとも読める長さは、2 つの言い方から選んでもらう', () => {
    for (const line of ['#4 をあと1週間後にして', '#4 を1週間ずらして', '#4 を1週間後にずらして', '#4 を1週間後に延ばして', '#4 を今日から1週間延ばして', '#4 を明日から1週間延ばして', '#4 を1週間に延ばして', '#4 を1週間ずらして。よろしく', '#4 の期日をずらす: 1週間', '#4 をずらす: 1週間後', '#4 の期日を変える: あと1週間', '#4 の期日を1週間にして', '#4 を延ばす: 今日から1週間']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.suggestions, line).toEqual(['#4 の期日を延ばす: 1週間', '#4 の期日を変える: 1週間後', '全体を見せて']);
      expect(t.text, line).toContain('・いまの期日から延ばす: 「#4 の期日を延ばす: 1週間」 → 2027-02-16\n・今日から数える: 「#4 の期日を変える: 1週間後」 → 2026-12-31 (いまの期日より早い日)');
    }
    // 今日から数えた日が、いまの期日と同じなら、その言い方は出さない (押しても何も変わらない)
    const same = say(patched(PLAN, 4, { due: '2026-12-31' }), '#4 を1週間ずらして');
    expect(same.suggestions).toEqual(['#4 の期日を延ばす: 1週間', '全体を見せて']);
    // 「30日」は日付とも読めるので、言い方は「30日間」にする
    const days = say(PLAN, '#4 を30日ずらして');
    expect(days.suggestions[0]).toBe('#4 の期日を延ばす: 30日間');
    expect(dueAfter(String(days.suggestions[0]))).toBe('2027-03-11');
    // いまの期日から延ばすと目標の期限を越えるなら、そのわけと、先に話す言い方も出す
    const last = say(PLAN, '#16 を1週間ずらして');
    expect(last.text).toContain('(いまの期日から1週間延ばすと 2027-07-07 で、目標の期限 2027-06-30 より先です。2027-07-07 にするなら、先に「期限を変える: 2027-07-07」と話し (計画全体の日付が変わります)、その後で「#16 の期日を変える: 2027-07-07」と話してください。)');
    expect(last.suggestions).toEqual(['期限を変える: 2027-07-07', '#16 の期日を変える: 1週間後', '全体を見せて']);
  });

  it('★ 確かめる問いには、何日になるかだけを答える', () => {
    for (const line of ['#4 を1週間延ばす？', '#4 を1週間延ばしてもいい？', '#4 を1週間延ばしたいんだけど', '#4 の期日を1週間延長しても大丈夫ですか？', '#4 は #5 が終わらないので1週間延ばして', '#4 は#5 の後なので1週間延ばして', '#4 をさらに1週間延ばして？', '#4 を1週間延ばせますか？', '#4 が終わりそうにないので1週間延ばせますか？']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.text, line).toContain('まだ変えていません (いまは 2027-02-09)。こう話すと変わります。\n・いまの期日から延ばす: 「#4 の期日を延ばす: 1週間」 → 2027-02-16');
      expect(t.suggestions, line).toEqual(['#4 の期日を延ばす: 1週間', '全体を見せて']);
    }
  });

  it('★ いつにするかを言わない頼みには、日を聞く', () => {
    for (const line of ['#4 を延ばしたい', '#4 を延ばして', '#4 をもう少し延ばして', '#4 もう少し延ばして', '#4 のばして', '#4 を後ろにずらして', '#4 を2〜3日延ばして', '#4 を2、3日延ばして', '#4 の期日を変えたい', '#4 の期日をずらして', '#4 の期限を変更して', '#4 を延ばしてもいい？', '#4 延ばせる？', '#4 を延ばすことはできますか', '#4 の期日は変えられますか', '#4 の期日を変えてもいいですか', '#4 の期日だけ変えたい', '#4 をもっと延ばして', '#4 は延期で', '#4 は忙しいので延ばしたい', '#4 を延ばしたいです。よろしくお願いします', '#4 を見直してから1週間延ばして']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.text, line).toBe(`#4 「${T4}」の期日 (いまは 2027-02-09) をいつにしますか？ 「#4 の期日を延ばす: 3日間」のように教えてください。`);
      expect(t.suggestions, line).toEqual(['#4 の期日を延ばす: 3日間', '#4 の期日を延ばす: 1週間', '#4 の期日を延ばす: 1か月', '全体を見せて']);
    }
  });

  it('★ 目標の期限が手前に在って延ばせないなら、日を聞かずにわけを言う (早まる日を勧めない)', () => {
    for (const line of ['#16 を延ばしたい', '#16 の期日を変えたい', '#16 を来週まで延ばして']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.text, line).toContain('の期日は変えていません (いまは 2027-06-30)。目標の期限 2027-06-30 より後の日にはできません。延ばすなら、先に目標の期限を延ばしてください (計画全体の日付が変わります)。');
      expect(t.suggestions, line).toEqual(['期限を延ばす: 1か月', '期限を延ばす: 3か月', '全体を見せて']);
    }
  });

  it('★ 「延ばす」と言われた日がいまの期日より早ければ、変えずに確かめる。「変える」なら受け取る', () => {
    for (const line of ['#4 を1月10日まで延ばして', '#4 の期日を延ばす: 1月10日']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.text, line).toContain('2027-01-10 はいまの期日 2027-02-09 より早い日');
      expect(t.suggestions, line).toEqual(['#4 の期日を変える: 2027-01-10', '#4 の期日を延ばす: 1週間', '#4 の期日を延ばす: 3日間', '全体を見せて']);
    }
    expect(dueAfter('#4 の期日を変える: 2027-01-10')).toBe('2027-01-10');
    expect(say(PLAN, '#4 の期日を延ばす: 2月9日').text).toBe(`#4 「${T4}」の期日は、いまと同じ 2027-02-09 です。変えていません。`);
  });
});

describe('タスクの期日: 番号を言わない続き', () => {
  it('★ 「いつにしますか？」への答えは、聞いたタスクの話として読む (目標の期限を動かさない)', () => {
    const asked = say(PLAN, '#4 を延ばしたい').state;
    expect(asked.dueFor).toEqual({ ids: [4], yes: null, later: true });
    for (const line of ['期日を1週間延ばして', '1週間延ばして', '2月16日にして', '2月16日', '期日は2月16日', '忙しいので1週間延ばして', '2月16日でいいです', '2月16日がいいです', 'じゃあ2月16日', 'やっぱり2月16日', 'はい、2月16日で', 'じゃあ1週間延ばして']) {
      const t = say(asked, line);
      expect(dueOf(t.state), line).toBe('2027-02-16');
      expect([t.state.answers.due, 'dueFor' in t.state], line).toEqual(['2027-06-30', false]);
    }
    // 長さだけの答えと、いまの期日より早い日は確かめる
    for (const line of ['1週間', '1週間後', '1週間くらい', '1週間だけ', '1週間でいい', 'はい、1週間でお願いします']) {
      const t = say(asked, line);
      unchanged(t, line);
      expect(t.suggestions, line).toEqual(['#4 の期日を延ばす: 1週間', '#4 の期日を変える: 1週間後', '全体を見せて']);
      expect(t.state.dueFor, line).toEqual({ ids: [4], yes: null, later: true, picks: ['#4 の期日を延ばす: 1週間', '#4 の期日を変える: 1週間後'] });
    }
    for (const line of ['明日にして', '明日', '明日で', '明日でいい', 'はい、明日で']) {
      const t = say(asked, line);
      unchanged(t, line);
      expect(t.suggestions[0], line).toBe('#4 の期日を変える: 2026-12-25');
      expect(t.state.dueFor, line).toEqual({ ids: [4], yes: '#4 の期日を変える: 2026-12-25', later: false });
    }
    // 読めない日も、同じタスクについて言い直してもらう
    expect(say(asked, '来週').text).toContain('#4 「');
    // 「期限を…」は、目標の期限のこと
    expect(say(asked, '期限を1週間延ばして').state.answers.due).toBe('2027-07-07');
    // ほかの話をすれば、聞いた印は消える
    const after = say(asked, '今日の予定').state;
    expect('dueFor' in after).toBe(false);
    unchanged(say(after, '1週間延ばして'), '印が消えた後');
    for (const line of ['3', '今日の天気は？']) expect(coachTurn(asked, line, TODAY), line).toBeNull();
  });

  it('★ 確かめる問いへの「はい」は、確かめた日にする。言い方が 1 つに決まらなければ日を聞く (計画を確定しない)', () => {
    for (const s of [PLAN, REVIEW]) {
      for (const yes of ['はい', 'はい、お願いします', 'いいよ', 'OK', 'それでお願いします。']) {
        const day = say(talk(s, ['#4 を明日にしてもいい？']), yes).state;
        expect([dueOf(day), day.phase], yes).toEqual(['2026-12-25', s.phase]);
        const long = say(talk(s, ['#4 を1週間延ばしてもいい？']), yes).state;
        expect([dueOf(long) !== dueOf(s), long.phase], yes).toEqual([true, s.phase]);
        for (const line of ['#4 を1週間ずらして', '#4 を延ばしたい', '#4 を半年延ばして', '#4 を来週にして']) {
          const t = say(talk(s, [line]), yes);
          unchanged(t, `${line} → ${yes}`, s);
          expect(t.text, line).toContain('をいつにしますか？');
        }
      }
      // 「進めて」は、計画の話
      expect(say(talk(REVIEW, ['#4 を1週間延ばしてもいい？']), '進めて').state.phase).toBe('active');
    }
    // 対照: 聞いていなければ、確認中の「はい」は今までどおり計画の確定
    expect(say(REVIEW, 'はい').state.phase).toBe('active');
    expect(coachTurn(PLAN, 'はい', TODAY)).toBeNull();
  });

  it('★ 確かめる問いへの答え方のいろいろ (計画の確認中も、確定と取らない)', () => {
    for (const s of [PLAN, REVIEW]) {
      const asked = say(s, '#4 を明日にしてもいい？').state;
      for (const yes of ['OKです', 'はい、それでいいです', 'はい、よろしくお願いします', 'はい、そうしてください', 'はい、変えてください', 'はい、大丈夫です', 'うん、いいよ', 'はいはい', 'その日でいいよ', 'はい、やって', 'ええ、お願いします']) {
        const t = say(asked, yes).state;
        expect([dueOf(t), t.phase], yes).toEqual(['2026-12-25', s.phase]);
      }
      for (const no of ['いいえ', 'やめておく', 'キャンセル', 'やっぱりやめる', 'やめて', 'そのままで', 'そのままでいいよ', 'やっぱりいいよ', '変えないで', 'やっぱりいいです']) {
        const t = say(asked, no);
        unchanged(t, no, s);
        expect(t.text, no).toBe('#4 の期日は変えていません。変えるときは「#4 の期日を変える: 2026-12-25」と話してください。');
        // 断った後の「はい」では、もう動かさない
        expect(dueOf(coachTurn(t.state, 'はい', TODAY)?.state ?? t.state), no).toBe(dueOf(s));
      }
    }
    // 日を聞いた後の、日を付けた「はい」「OK」は、日の答え
    for (const s of [PLAN, REVIEW]) for (const line of ['はい、2月16日で', 'はい、2月16日でお願いします', 'はい、2月16日', 'OK、2月16日で', '2月16日でいいよ']) {
      const t = say(talk(s, ['#4 を延ばしたい']), line).state;
      expect([dueOf(t), t.phase], line).toEqual(['2027-02-16', s.phase]);
    }
  });

  it('★ 2 つの言い方から選ぶ問いは、付けた名前と番号でも答えられる', () => {
    const which = say(PLAN, '#4 を1週間ずらして').state;
    for (const line of ['いまの期日から延ばす', 'いまの期日から', 'いまの期日から1週間延ばして', '1']) expect(dueOf(say(which, line).state), line).toBe('2027-02-16');
    for (const line of ['今日から数える', '今日から', '2']) expect(dueOf(say(which, line).state), line).toBe('2026-12-31');
  });

  it('★ 「20日」だけなら、何月の 20 日か、20 日間延ばすのかを選んでもらう', () => {
    const t = say(PLAN, '#4 を20日まで延ばして');
    unchanged(t, '#4 を20日まで延ばして');
    expect(t.text).toBe(`#4 「${T4}」の期日は、まだ変えていません (いまは 2027-02-09)。何月の 20 日にしますか？ 「#4 の期日を変える: 2027-02-20」のように教えてください。20 日間延ばすなら「#4 の期日を延ばす: 20日間」です (2027-03-01 になります)。`);
    expect(t.suggestions).toEqual(['#4 の期日を延ばす: 20日間', '#4 の期日を変える: 2027-02-20', '#4 の期日を変える: 2027-03-20', '#4 の期日を変える: 2027-04-20', '全体を見せて']);
    // 延ばすと言っていなければ、長さの言い方は出さない。暦に無い月 (2 月 30 日) は飛ばす
    expect(say(PLAN, '#4 を30日にして').suggestions).toEqual(['#4 の期日を変える: 2026-12-30', '#4 の期日を変える: 2027-01-30', '#4 の期日を変える: 2027-03-30', '全体を見せて']);
    // 日を聞いた後の答えも同じ (「まで」が付けば、長さではない)
    expect(say(say(PLAN, '#4 を延ばしたい').state, '20日まで').suggestions[0]).toBe('#4 の期日を変える: 2027-02-20');
    expect(say(say(PLAN, '#4 を延ばしたい').state, '20日').suggestions.slice(0, 2)).toEqual(['#4 の期日を延ばす: 20日間', '#4 の期日を変える: 2027-02-20']);
    expect(say(say(PLAN, '#4 の期日を1月にして').state, '20日').suggestions).toContain('#4 の期日を変える: 2027-01-20');
  });

  it('★ 日を聞いた後の、日ではない返事で、ほかのタスクを完了にしたり割ったりしない', () => {
    const asked = say(PLAN, '#9 を延ばしたい').state;
    for (const line of ['5日あれば終わりそう', '5月10日には終わりそう', '忙しくて終わらなかったので', '忙しくて終わらなかった']) {
      const t = say(asked, line);
      unchanged(t, line);
      expect(t.text, line).toContain('#9 「');
    }
    // 番号を言い直せば、そのタスクの話になる
    for (const line of ['違う、#5', 'いや、#5 の方', '#5']) expect(dueOf(talk(asked, [line, '2月20日']), 5), line).toBe('2027-02-20');
    for (const line of ['いや #5 を1週間延ばして', '違う #5 を1週間延ばして', 'えっと #5 を1週間延ばして']) expect(dueOf(say(asked, line).state, 5), line).toBe('2027-02-16');
    // ほかの用件の言葉は、日の答えと読まない (ふつうのチャットへ渡す)
    for (const s of [asked, say(PLAN, '#4 できなかった').state])
      for (const line of ['翻訳して: こんにちは', '翻訳して: 納期を1週間延ばしてください', '今日の議事録を箇条書きにして', '明日の挨拶を英語にして', '明日の持ち物をリストにして']) expect(coachTurn(s, line, TODAY), line).toBeNull();
    // 問いに付けた「全体を見せて」を押した後も、日を答えられる
    expect(dueOf(talk(PLAN, ['#4 を延ばしたい', '全体を見せて', '2月16日']))).toBe('2027-02-16');
    // ほかの番号の返事の後の「はい」は、前の問いの答えではない
    const other = talk(PLAN, ['#4 を明日にしてもいい？', '#5 完了、#6 は明日にして']);
    expect(coachTurn(other, 'はい', TODAY)).toBeNull();
  });

  it('★ 動かしたばかりの期日は「元に戻して」で戻る。言い直しは、どちらの日から数えるかを聞く', () => {
    const once = say(PLAN, '#4 を1週間延ばして').state;
    for (const line of ['元に戻して', 'やっぱり戻して', '#4 の期日を元に戻して', '#4 の延期を取り消して', '#4 を元に戻して']) unchanged(say(once, line), line);
    for (const line of ['やっぱり3日延ばして', 'やっぱり #4 は3日延ばして']) {
      const t = say(once, line);
      expect(dueOf(t.state), line).toBe('2027-02-16');
      expect(t.text, line).toBe('#4 の期日は、2027-02-09 から 2027-02-16 に動かしたばかりです。どちらから 3日延ばしますか？ まだ変えていません。\n・元の期日 (2027-02-09) から: 「#4 の期日を変える: 2027-02-12」\n・いまの期日 (2027-02-16) から: 「#4 の期日を延ばす: 3日間」');
      expect(t.suggestions, line).toEqual(['#4 の期日を変える: 2027-02-12', '#4 の期日を延ばす: 3日間', '全体を見せて']);
    }
    // 対照: 動かしていなければ、「元に戻して」はコーチの話ではない
    // (標本の PLAN は期限を変えたばかり —— 2026-12-28 から、その「元に戻して」は期限を戻す。変えていない計画で確かめる)
    expect(backNone(talk(REVIEW, ['進めて']))).toBe(true);
    expect(say(PLAN, '元に戻して').text.startsWith('↩ 期限を 2027-06-24 に戻し、計画も作り直す前に戻しました。')).toBe(true);
  });

  it('★ 言われたとおり目標の期限を先に延ばしたら、続けて話すタスクの言い方を出す', () => {
    const four = say(say(PLAN, '#4 を半年延ばして').state, '期限を変える: 2027-08-09');
    expect(four.text).toContain('続けて「#4 の期日を変える: 2027-08-09」と話すと、#4 をその日にできます。');
    expect(four.suggestions[0]).toBe('#4 の期日を変える: 2027-08-09');
    expect(dueOf(say(four.state, 'はい').state)).toBe('2027-08-09');
    // 目標の期限と一緒に動いた物は、もうその日になったと言う
    const last = say(say(PLAN, '#16 を1週間延ばして').state, '期限を変える: 2027-07-07');
    expect([last.text.includes('#16 の期日も 2027-07-07 になりました。'), dueOf(last.state, 16)]).toEqual([true, '2027-07-07']);
    // 対照: 聞いていないときは、何も足さない
    expect(say(PLAN, '期限を変える: 2027-07-07').text).not.toContain('の期日も');
  });

  it('★ 動かしたばかりの物は「もう1週間延ばして」で続けて動かせる。「もう」が無ければ、目標の期限を確かめる', () => {
    const once = say(PLAN, '#4 を1週間延ばして').state;
    for (const line of ['もう1週間延ばして', '期日をもう1週間延ばして', 'さらに1週間延ばして', 'あと1週間延ばして', 'もう1週間', 'もう1週間お願いします']) expect(dueOf(say(once, line).state), line).toBe('2027-02-23');
    // 「期日」は、動かしたばかりのタスクの日 (目標の期限を動かさない)
    for (const line of ['期日を3日延ばして', '締め切りを3日延ばして', '〆切を3日延ばして']) {
      const t = say(once, line).state;
      expect([dueOf(t), t.answers.due], line).toEqual(['2027-02-19', '2027-06-30']);
    }
    for (const line of ['もう少し延ばして', 'もっと延ばして', 'さらに延ばして']) expect(say(once, line).text, line).toContain('をいつにしますか？');
    const goal = say(once, '1週間延ばして');
    unchanged(goal, '1週間延ばして', once);
    expect(goal.suggestions[0]).toBe('期限を延ばす: 1週間');
    expect(say(talk(once, ['今日の予定']), 'もう1週間延ばして').suggestions[0]).toBe('期限を延ばす: 1週間');
  });

  it('★ できなかった原因を聞いている途中: 同じタスクの日の話なら問いを閉じる (原因と読んで割らない)。ほかのタスクなら問いを残す', () => {
    const asked = say(PLAN, '#4 できなかった').state;
    for (const line of ['#4 を1週間延ばして', '時間がなかったので1週間延ばして', '1週間延ばして']) {
      const t = say(asked, line).state;
      expect([dueOf(t), 'splitFor' in t, t.nodes.length], line).toEqual(['2027-02-16', false, PLAN.nodes.length]);
    }
    expect(dueOf(say(asked, '忙しかった。明日にして').state)).toBe('2026-12-25');
    // 原因の答えに「明日やる」が続けば、原因のほうを受ける
    for (const line of ['時間が取れなかった。明日やります', '大きすぎた。明日やる', '時間が取れなかった。明日にします']) expect(say(asked, line).state.nodes.length, line).toBeGreaterThan(PLAN.nodes.length);
    // 「期限を…」は、目標の期限のこと
    for (const line of ['期限を延ばす: 1か月', '「期限を延ばす: 1か月」', 'やっぱり期限を延ばす: 1か月']) {
      const t = say(asked, line).state;
      expect([t.answers.due, node(t, 4).ownDue], line).toEqual(['2027-07-30', undefined]);
    }
    // ほかの話を 1 つはさめば、番号を言わない期日の話は、もうこのタスクの話ではない
    expect(say(talk(asked, ['今日の予定']), '締め切りを1か月延ばして').state.answers.due).toBe('2027-07-30');
    expect('splitFor' in say(asked, '#4 を延ばしたい').state).toBe(false);
    // 日を聞いた後の「時間がないので来週」は、日の答え (割らない)
    const when = say(talk(asked, ['#4 を延ばしたい']), '時間がないので来週');
    unchanged(when, '時間がないので来週');
    expect(when.text).toContain('来週のどの日にしますか？');
    expect(say(when.state, String(when.suggestions[0])).state.nodes.find((n) => n.id === 4)?.due).toBe('2026-12-28');
    expect(say(asked, '#5 を1週間延ばして').state.splitFor).toBe(4);
    // 対照: 原因を答えれば、今までどおり割る
    for (const line of ['大きすぎた', '時間が取れなかった', '1']) expect(say(asked, line).state.nodes.length, line).toBeGreaterThan(PLAN.nodes.length);
  });

  it('★ 聞いた印・動かした印は、保存値からは読まない', () => {
    const asked = say(PLAN, '#4 を延ばしたい').state;
    const once = say(PLAN, '#4 を1週間延ばして').state;
    const loaded = (s: unknown): CoachState => sanitizeCoachState(JSON.parse(JSON.stringify(s))) as CoachState;
    for (const s of [asked, once]) expect(loaded(s)).toEqual(bare(s));
    expect(node(loaded(once), 4).ownDue).toBe(true);
    // 自分で動かした印は、形が違う物・期日の無い物・タスクでない物では捨てる
    for (const change of [{ ownDue: 'はい' }, { ownDue: true, due: null }, { ownDue: false }]) expect(loaded({ ...once, nodes: once.nodes.map((n) => ({ ...n, ...change })) }).nodes.some((n) => 'ownDue' in n), JSON.stringify(change)).toBe(false);
    expect(loaded({ ...once, nodes: once.nodes.map((n) => ({ ...n, ownDue: true })) }).nodes.filter((n) => n.ownDue === true).every((n) => n.kind === 'task')).toBe(true);
  });
});

describe('タスクの期日: 動かせないとき', () => {
  it('★ 無い番号・完了した物・習慣は、わけを言う', () => {
    expect(say(PLAN, '#99 を1週間延ばして').text).toBe('#99 というタスクは見当たりません。「全体を見せて」で番号を確かめてください。');
    // 節目の番号 (木には出ない) も、タスクではない
    expect(say(PLAN, '#3 を1週間延ばして').text).toContain('#3 というタスクは見当たりません');
    const done = say(PLAN, '#4 完了').state;
    const closed = say(done, '#4 を1週間延ばして');
    unchanged(closed, '#4 を1週間延ばして', done);
    expect([closed.text, closed.suggestions]).toEqual(['#4 はすでに完了しているので、期日は変えません。もう一度やるなら、先に「#4 取り消し」と話してください。', ['#4 取り消し', '今日の予定', '全体を見せて']]);
    expect(node(say(closed.state, '#4 取り消し').state, 4).done).toBe(false);
    for (const [line, label] of [['#4 毎日やる', '毎日'], ['#4 毎週やる', '毎週']] as const) {
      const habit = say(PLAN, line).state;
      const t = say(habit, '#4 を1週間延ばして');
      unchanged(t, line, habit);
      expect(t.suggestions).toEqual(['全体を見せて', '#4 習慣をやめる']);
      expect(t.text).toBe(`#4 は習慣なので、期日は使いません (${label}の予定に出ます)。日を決めて 1 度だけやるなら、先に「#4 習慣をやめる」と話してください。`);
      expect(dueAfter('#4 を1週間延ばして', say(habit, String(t.suggestions[1])).state)).toBe('2027-02-16');
    }
  });

  it('★ 目標の期限より先へは動かさず、2 つの頼みを順に話せばその日になると言う', () => {
    const t = say(PLAN, '#4 を半年延ばして');
    unchanged(t, '#4 を半年延ばして');
    expect(t.text).toBe(`#4 「${T4}」の期日は変えていません (いまは 2027-02-09)。いまの期日 2027-02-09 から 半年延ばすと 2027-08-09 です。2027-08-09 は目標の期限 2027-06-30 より先です。2027-08-09 にするなら、先に「期限を変える: 2027-08-09」と話し (計画全体の日付が変わります)、その後で「#4 の期日を変える: 2027-08-09」と話してください。`);
    expect(t.suggestions).toEqual(['期限を変える: 2027-08-09', '#4 の期日を延ばす: 1週間', '#4 の期日を延ばす: 3日間', '全体を見せて']);
    // 文のとおりに順に話すと、その日になる
    const two = talk(t.state, ['期限を変える: 2027-08-09', '#4 の期日を変える: 2027-08-09']);
    expect([two.answers.due, dueOf(two)]).toEqual(['2027-08-09', '2027-08-09']);
    expect(say(PLAN, '#4 を9月30日にして').suggestions[0]).toBe('期限を変える: 2027-09-30');
    // 境目: 目標の期限ちょうどは通る
    expect(dueAfter('#4 を6月30日にして')).toBe('2027-06-30');
    expect(dueAfter('#4 を7月1日にして')).toBe('2027-02-09');
    // 遠すぎる日 (10 年より先) は打ち間違いとして断り、その日を目標の期限には勧めない
    const far = say(PLAN, '#4 を20年延ばして');
    expect(far.text).toContain('約 10 年');
    expect(far.suggestions).toEqual(['#4 の期日を延ばす: 1週間', '#4 の期日を延ばす: 3日間', '全体を見せて']);
  });

  it('★ 期日を過ぎた物は、延ばしても過ぎているなら、今日から数える言い方を出す', () => {
    const late = '2027-02-25';
    expect(dueAfter('#4 を1週間延ばして', PLAN, '2027-02-10')).toBe('2027-02-16'); // 延ばせば先の日になるなら、いまの期日から
    const t = say(PLAN, '#4 を1週間延ばして', late);
    unchanged(t, '#4 を1週間延ばして');
    expect(t.text).toContain('いまの期日 2027-02-09 から 1週間延ばすと 2027-02-16 です。2027-02-16 はすでに過ぎています。');
    expect(t.text).toContain('今日から数えるなら「#4 の期日を変える: 1週間後」と話してください (2027-03-04 になります)。');
    expect(t.suggestions).toEqual(['#4 の期日を変える: 1週間後', '全体を見せて']);
    expect(dueAfter('#4 の期日を変える: 1週間後', PLAN, late)).toBe('2027-03-04');
    expect(say(PLAN, '#4 を延ばしたい', late).suggestions).toEqual(['#4 の期日を変える: 3日後', '#4 の期日を変える: 1週間後', '#4 の期日を変える: 1か月後', '全体を見せて']);
    // 過ぎた日は断る
    expect(say(PLAN, '#4 の期日を変える: 2027-02-20', late).text).toContain('2027-02-20 はすでに過ぎています。');
    // 対照: 期日が先の物に、今日から数えて早まる日を「延ばす」の代わりに勧めない
    expect(say(patched(PLAN, 4, { due: '2027-06-20' }), '#4 を1か月延ばして').text).not.toContain('今日から数えるなら');
  });

  it('★ 目標の期限を過ぎていれば、先に目標の期限を決め直してもらう。当日なら、延ばすことが先だと言う', () => {
    for (const line of ['#4 を1週間延ばして', '#4 の期日を変える: 1週間後', '#4 を延ばしたい', '#4 を来週にして', '#4 を1日延ばして']) {
      const t = say(PLAN, line, '2027-07-10');
      unchanged(t, line);
      expect(t.text, line).toBe(`#4 「${T4}」の期日は変えていません (いまは 2027-02-09)。目標の期限 2027-06-30 を過ぎているので、先に目標の期限を決め直してください (計画全体の日付が変わります)。`);
      expect(t.suggestions.every((b) => /^(?:期限を|全体)/u.test(b)), line).toBe(true);
    }
    const last = say(PLAN, '#4 を延ばしたい', '2027-06-30');
    expect(last.text).toContain('目標の期限 2027-06-30 より後の日にはできません。');
    expect(dueAfter('#4 を今日にして', PLAN, '2027-06-30')).toBe('2027-06-30');
  });

  it('★ 期限まで 7 日未満の計画でも、目標の期限は利用者が答えた日で言う', () => {
    const near = talk(talk(null, answers('3日後')), ['進めて']);
    expect([near.answers.due !== undefined, near.nodes.find((n) => n.kind === 'goal')?.due]).toEqual([true, '2026-12-31']);
    const t = say(near, '#4 を12月30日にして');
    unchanged(t, '#4 を12月30日にして', near);
    expect(t.text).toContain('2026-12-30 は目標の期限 2026-12-27 より先です。');
    expect(dueAfter('#4 を12月27日にして', near)).toBe('2026-12-27');
  });

  it('★ 長さとして読めない数は、読めなかったと言う。期日の無いタスクは、延ばした日を出せないと言う', () => {
    for (const line of ['#4 を0日延ばして', '#4 を1.5か月延ばして', '#4 を二三日延ばして', '#4 を99999年延ばして']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.text, line).toMatch(/^「[^」]+」を延ばす長さとして読めませんでした。「#4 の期日を延ばす: 1週間」のように教えてください。期日は変えていません \(いまは 2027-02-09\)。$/u);
    }
    const none = patched(PLAN, 4, { due: null });
    expect(say(none, '#4 を1週間延ばして').text).toContain('には期日が無いので、延ばした日を出せません。「#4 の期日を変える: 1週間後」のように教えてください。');
    const set = say(none, '#4 の期日を変える: 1週間後');
    expect(set.text).toContain('の期日を 期日なし から 2026-12-31 に変えました。');
    expect(set.suggestions).toEqual(['今日の予定', '全体を見せて']);
  });
});

describe('タスクの期日: 番号が 2 つ以上', () => {
  const both = (line: string): Said => say(PLAN, line);

  it('★ どれも期日の頼みなら、まとめて動かす。何日から何日へかを 1 件ずつ言い、元へ戻すボタンを出す', () => {
    const t = both('#4 と #5 を1週間延ばして');
    expect(bare(t.state)).toEqual(moved(moved(PLAN, 4, '2027-02-16'), 5, '2027-02-16'));
    expect(t.text).toBe(`📆 2 件の期日を変えました (ほかのタスクの期日は変えていません)。\n・#4 「${T4}」 2027-02-09 → 2027-02-16\n・#5 「${T5}」 2027-02-09 → 2027-02-16`);
    expect(t.suggestions).toEqual(['今日の予定', '全体を見せて', '#4 と #5 の期日を変える: 2027-02-09']);
    unchanged(say(t.state, String(t.suggestions[2])), '戻す');
    for (const [line, want] of [
      ['#4、#5 の期日を変える: 1週間後', ['2026-12-31', '2026-12-31', '2027-02-09']],
      ['#4 も #5 も1週間延ばして', ['2027-02-16', '2027-02-16', '2027-02-09']],
      ['#4 #5 #6 を4月10日まで延ばして', ['2027-04-10', '2027-04-10', '2027-04-10']],
      ['#4〜#6 を1週間延ばして', ['2027-02-16', '2027-02-16', '2027-02-16']],
      ['#4から#6を1週間延ばして', ['2027-02-16', '2027-02-16', '2027-02-16']],
      ['#6〜#4 を1週間延ばして', ['2027-02-16', '2027-02-09', '2027-02-16']],
      ['#4 を1週間延ばして\n#5 を3日延ばして', ['2027-02-16', '2027-02-12', '2027-02-09']],
      ['#4 を1週間延ばして、それから #5 を3日延ばして', ['2027-02-16', '2027-02-12', '2027-02-09']],
      ['#4 を1週間、#5 を3日延ばして', ['2027-02-16', '2027-02-12', '2027-02-09']],
      ['#4 は明日、#5 は明後日にして', ['2026-12-25', '2026-12-26', '2027-02-09']],
    ] as const) {
      const s = both(line).state;
      expect([dueOf(s, 4), dueOf(s, 5), dueOf(s, 6)], line).toEqual(want);
    }
    // 元の日がそろっていなければ、戻すボタンは出さない (1 つのボタンでは戻せない)
    expect(say(patched(PLAN, 5, { due: '2027-02-12' }), '#4 と #5 を1週間延ばして').suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(say(PLAN, '#4 と #5 の期日を変える: 1週間後', '2027-02-20').suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(say(REVIEW, '#4 と #5 を1週間延ばして').suggestions.slice(0, 3)).toEqual(['進めて', '見直して', 'やり直し']);
  });

  it('★ 範囲の間は、未完了のタスクだけを動かす (済んだ物・習慣・段階の番号で止めない)', () => {
    const some = talk(PLAN, ['#5 完了', '#6 毎日やる']);
    const s = say(some, '#4〜#8 を1週間延ばして').state;
    expect([dueOf(s, 4), dueOf(s, 5), dueOf(s, 6)]).toEqual(['2027-02-16', '2027-02-09', '2027-02-09']);
    expect(dueOf(s, 8)).not.toBe(dueOf(some, 8));
    // 自分で言った番号が動かせなければ、止めてわけを言う
    expect(say(some, '#4 と #5 を1週間延ばして').text).toContain('#5 はすでに完了しているので、期日は変えません。');
  });

  it('★ 1 つでも動かせなければ、何も変えずにわけと、動かせる物のボタンを出す', () => {
    const t = both('#4 と #99 を1週間延ばして');
    unchanged(t, '#4 と #99');
    expect(t.text).toBe('まとめては動かせないので、まだ何も変えていません。\n#99 というタスクは見当たりません。「全体を見せて」で番号を確かめてください。\n下のボタンから 1 つ選べます。');
    expect(t.suggestions).toEqual(['#4 の期日を延ばす: 1週間', '全体を見せて']);
    // 前の番号を動かした後で止まっても、動かす前の計画のまま
    unchanged(both('#4 と #5 と #98 を1週間延ばして'), '#4 と #5 と #98');
    // どの番号も動かせなければ、最初の 1 つのわけを言う
    expect(both('#98 と #99 を1週間延ばして').text).toContain('#98 というタスクは見当たりません');
    expect(both('#4 と #5 を1年延ばして').text).toContain('2028-02-09 は目標の期限 2027-06-30 より先です。');
    expect(both('#4 と #5 を延ばしたい').text).toContain('をいつにしますか？');
  });

  /** 名指しした番号の、いまの姿 (完了・優先度・期日)。 */
  const now = (s: CoachState, id: number): readonly unknown[] => [node(s, id).done, node(s, id).priority ?? 0, dueOf(s, id)];

  it('★ ほかのはっきりした頼みも在れば、どちらも行う (言った番号だけ)', () => {
    const D = '2027-02-09';
    for (const [line, four, five] of [
      ['#4 を1週間延ばして、#5 を完了', [false, 0, '2027-02-16'], [true, 0, D]],
      ['#5 を完了。それから #4 を1週間延ばして', [false, 0, '2027-02-16'], [true, 0, D]],
      ['- #5 完了\n- #4 を1週間延ばして', [false, 0, '2027-02-16'], [true, 0, D]],
      ['#4 は用事があるから明日にして、#5 は完了', [false, 0, '2026-12-25'], [true, 0, D]],
      ['#4 は1週間延期で、#5 は完了', [false, 0, '2027-02-16'], [true, 0, D]],
      ['#4 は4月10日で、#5 は完了', [false, 0, '2027-04-10'], [true, 0, D]],
      ['#4 昨日終わったから #5 を1週間延ばして', [true, 0, D], [false, 0, '2027-02-16']],
      ['#4 が終わったので、#5 を1週間延ばして', [true, 0, D], [false, 0, '2027-02-16']],
      ['#4 を1週間延ばして、優先度を下げて', [false, -1, '2027-02-16'], [false, 0, D]],
      ['#4 の優先度を上げて、1週間延ばして', [false, 1, '2027-02-16'], [false, 0, D]],
      ['#4 は優先度を下げて4月10日まで延ばして', [false, -1, '2027-04-10'], [false, 0, D]],
      ['#4 の期日を変える: 4月10日、優先度を下げて', [false, -1, '2027-04-10'], [false, 0, D]],
    ] as const) {
      const t = both(line);
      expect([now(t.state, 4), now(t.state, 5)], line).toEqual([four, five]);
      // ほかのタスクと目標の期限は、そのまま
      const rest = (s: CoachState): string => JSON.stringify([s.answers, s.phase, s.nodes.filter((n) => n.id !== 4 && n.id !== 5)]);
      expect(rest(t.state), line).toBe(rest(PLAN));
    }
    const t = both('#4 と #6 は完了、#5 は延期です');
    expect([node(t.state, 4).done, node(t.state, 6).done, node(t.state, 5).done, dueOf(t.state, 5)]).toEqual([true, true, false, D]);
    expect(t.text).toContain(`#5 「${T5}」の期日 (いまは 2027-02-09) をいつにしますか？`);
    // 完了にした物は、どれも取り消せる。今日の予定は、期日を動かす前の物なので出さない
    expect(t.suggestions).toEqual(expect.arrayContaining(['↩ #4 取り消し', '↩ #6 取り消し', '#5 の期日を延ばす: 1週間']));
    expect(t.text).not.toContain('の予定 (使える時間');
    expect(dueOf(say(t.state, '1週間延ばして').state, 5)).toBe('2027-02-16');
    // 済んだ物は、取り消してから日を決める
    for (const line of ['#4 を取り消して4月10日にして', '#4 の完了を取り消して4月10日にして']) expect(now(say(talk(PLAN, ['#4 完了']), line).state, 4), line).toEqual([false, 0, '2027-04-10']);
    const undo = say(talk(PLAN, ['#4 完了']), '#4 の完了を戻して、#5 を1週間延ばして').state;
    expect([now(undo, 4), now(undo, 5)]).toEqual([[false, 0, D], [false, 0, '2027-02-16']]);
  });

  it('★ できなかった話と一緒なら、原因を聞く問いも、期日の返事も残す', () => {
    const t = both('#4 できなかった。#5 を1週間延ばして');
    expect([t.state.splitFor, dueOf(t.state, 5), dueOf(t.state, 4)]).toEqual([4, '2027-02-16', '2027-02-09']);
    expect(t.text).toContain('原因はどれに近いですか？');
    expect(t.suggestions).toContain('大きすぎた');
    expect(say(t.state, '大きすぎた').state.nodes.length).toBeGreaterThan(PLAN.nodes.length);
    // 同じタスクの話なら、期日の問いだけにする (押しても効かない原因のボタンを出さない)
    const same = both('#4 できなかった。#4 を延ばしたい');
    expect([same.state.splitFor, same.suggestions.includes('大きすぎた')]).toEqual([undefined, false]);
    expect(same.text).toContain('をいつにしますか？');
  });

  it('★ 一緒には行えない頼みは、何も変えずに 1 つずつ押せるボタンにする (言っていない完了や習慣をボタンにしない)', () => {
    for (const [line, buttons] of [
      ['#4 を1週間延ばして、毎日やる', ['#4 の期日を延ばす: 1週間', '#4 毎日やる']],
      ['#4 を延ばしたい。毎週やる', ['#4 毎週やる']],
      ['#4 を1週間延ばして、#4 を3日延ばして', ['#4 の期日を延ばす: 1週間', '#4 の期日を延ばす: 3日間']],
    ] as const) {
      const t = both(line);
      unchanged(t, line);
      expect(t.text, line).toBe('頼みは 1 つずつ話してください。まだ何も変えていません。\n(残りは、その後でもう一度話してください)\n下のボタンから 1 つ選べます。');
      expect(t.suggestions, line).toEqual([...buttons, '全体を見せて']);
      for (const b of buttons) expect(planOf(say(t.state, b).state), b).not.toBe(planOf(PLAN));
    }
    // 読み取れない番号が混ざれば、その番号は変えていないと言う
    const t = both('#4 はどう？ #5 を1週間延ばして');
    unchanged(t, '#4 はどう？');
    expect(t.suggestions[0]).toBe('#5 の期日を延ばす: 1週間');
  });

  it('★ 計画の確認中は、期日のほかの頼みを受けていないと言い、期日だけを動かす', () => {
    const t = say(REVIEW, '#4 完了。#5 を1週間延ばして');
    expect([node(t.state, 4).done, dueOf(t.state, 5), t.state.phase]).toEqual([false, '2027-02-15', 'review']);
    expect(t.text).toMatch(/^「#4 完了」は、計画を確定した後に話してください \(まだ何も記録していません\)。\n\n📆 #5 /u);
  });

  it('★ まとめて確かめる問い・まとめて聞く問いは、番号を全部言い、答えも全部に効く', () => {
    for (const [line, say2] of [['#4 と #5 を明日にしてもいい？', '#4 と #5 の期日を変える: 2026-12-25'], ['#4 と #5 を1週間延ばしてもいい？', '#4 と #5 の期日を延ばす: 1週間']] as const)
      for (const s of [PLAN, REVIEW]) {
        const t = say(s, line);
        unchanged(t, line, s);
        expect(t.text, line).toBe(`#4 と #5 の期日は、まだ変えていません。こう話すと変わります。\n・「${say2}」`);
        expect(t.suggestions, line).toEqual([say2, '全体を見せて']);
        for (const yes of ['はい', 'お願いします', 'はい、そうしてください', say2]) {
          const done = say(t.state, yes);
          expect([dueOf(done.state, 4) !== dueOf(s, 4), dueOf(done.state, 5) === dueOf(done.state, 4), dueOf(done.state, 6) === dueOf(s, 6), done.state.phase], `${line} → ${yes}`).toEqual([true, true, true, s.phase]);
        }
      }
    const open = both('#4 と #5 を延ばしたい');
    expect(open.text).toBe('#4 と #5 の期日をいつにしますか？ 「#4 と #5 の期日を延ばす: 1週間」のように教えてください。まだ何も変えていません。');
    const answered = say(open.state, '2月20日').state;
    expect([dueOf(answered, 4), dueOf(answered, 5), dueOf(answered, 6)]).toEqual(['2027-02-20', '2027-02-20', '2027-02-09']);
    // 動かした後の「もう1週間」も、動かした物全部
    const more = talk(PLAN, ['#4 と #5 を1週間延ばして', 'もう1週間延ばして']);
    expect([dueOf(more, 4), dueOf(more, 5), dueOf(more, 6)]).toEqual(['2027-02-23', '2027-02-23', '2027-02-09']);
    const back = talk(more, ['元に戻して']);
    expect([dueOf(back, 4), dueOf(back, 5)]).toEqual(['2027-02-16', '2027-02-16']);
    // 数え始めが決まらない頼みは、番号を全部入れた 2 つの言い方から選ぶ
    const which = both('#4 と #5 を1週間ずらして');
    expect(which.suggestions).toEqual(['#4 と #5 の期日を延ばす: 1週間', '#4 と #5 の期日を変える: 1週間後', '全体を見せて']);
    const chosen = say(which.state, 'いまの期日から').state;
    expect([dueOf(chosen, 4), dueOf(chosen, 5)]).toEqual(['2027-02-16', '2027-02-16']);
  });

  it('★ わけだけの番号は動かさない (#4 が終わらないので、#5 を…)', () => {
    for (const line of ['#4 がまだ終わりそうにないので、#5 を1週間延ばして', '#4 が遅れているから #5 を1週間延ばして', '#4 は忙しくてできなかったから #5 を1週間延ばして', '#4 は先方の確認が終わったので、#5 を1週間延ばして']) {
      const t = both(line);
      expect([dueOf(t.state, 4), dueOf(t.state, 5), node(t.state, 4).done], line).toEqual(['2027-02-09', '2027-02-16', false]);
    }
  });

  it('対照: 期日の頼みが入っていない発話は、今までどおり', () => {
    expect(node(both('#4 と #5 を完了').state, 4).done).toBe(true);
    expect(node(both('#4 の優先度を上げて、#5 は後で').state, 4).priority).toBe(1);
  });
});

describe('タスクの期日: ほかの頼みと混ざるとき', () => {
  it('★ 言い切っていない頼みに続く言葉で、計画を捨てたり完了にしたりしない', () => {
    for (const [state, line] of [[REVIEW, '#4 を1週間延ばしてやり直して'], [REVIEW, '#4 を4月10日にしてやり直し'], [PLAN, '#4 を1週間延ばして完了させます'], [PLAN, '#4 を1週間延ばして、と言われたけど断った'], [PLAN, '#4 を1週間延ばして、やっぱりやめた'], [PLAN, '#4 を1週間延ばして、いや3日延ばして']] as const) {
      const t = say(state, line);
      unchanged(t, line, state);
      expect(t.text, line).toMatch(/まだ(?:何も)?変えていません/u);
    }
  });

  it('★ 済んだ報告に延期の話が続くなら、完了にしてから日を聞く', () => {
    const t = say(PLAN, '#4 完了しました。#5 は延期です');
    expect([node(t.state, 4).done, dueOf(t.state, 5)]).toEqual([true, '2027-02-09']);
    expect(t.text).toContain('☑ #4 ');
    expect(t.text).toContain(`#5 「${T5}」の期日 (いまは 2027-02-09) をいつにしますか？`);
    expect(t.suggestions).toContain('#5 の期日を延ばす: 1週間');
    // 期日の側が通らないときも、完了にするのは言った番号だけ (先頭の番号を完了にしない)
    const late = say(PLAN, '#4 を1週間延ばして、#5 は完了', '2027-02-20');
    expect([node(late.state, 4).done, node(late.state, 5).done, dueOf(late.state)]).toEqual([false, true, '2027-02-09']);
    expect(late.text).toContain('今日から数えるなら「#4 の期日を変える: 1週間後」');
    expect(say(PLAN, '#4 は完了、#5 は来週に延期').text).toMatch(/^☑ #4 [\s\S]*#5 「[^」]+」の新しい期日を日付として読めませんでした。/u);
    const failed = say(PLAN, '#4 できなかった。#5 は延期です');
    expect([failed.state.splitFor, failed.state.dueFor]).toEqual([4, { ids: [5], yes: null, later: true }]);
    expect(failed.text).toMatch(/#4 [\s\S]*がうまく進まなかったのですね。[\s\S]*#5 「[^」]+」の期日 \(いまは 2027-02-09\) をいつにしますか？/u);
    // 延ばした後に済ませた報告は、完了だけを受ける
    const after = say(PLAN, '#4 を1年延ばして、完了').state;
    expect([node(after, 4).done, dueOf(after)]).toEqual([true, '2027-02-09']);
  });

  it('★ 済んだ・取り消し・習慣・優先度・目標の期限の話は、日付が入っていても今までどおり', () => {
    for (const line of ['#4 を1週間延ばしたので完了', '#4 は12/20に終わっていたので完了にして', '#4 4月10日に完了', '#4 を12/24に完了にして', '#4 は今日で終わりにして', '#4 は先方の都合で1週間延期、昨日完了しました', '#4 の期日は4月10日。昨日完了しました', '#4 は半年分まとめて完了にして', '#4 は12/24で終わりにして', '#4 は年末で終わりにして', '#4 は3日で終わりにして', '#4 を1週間延ばしてもらって完了しました', '#4 が終わったので期限を3か月延ばして']) expect(node(say(PLAN, line).state, 4).done, line).toBe(true);
    const done = say(PLAN, '#4 完了').state;
    for (const line of ['#4 完了を戻して', '#4 の完了を取り消して', '#4 は12/28にやるので取り消しにして']) expect(node(say(done, line).state, 4).done, line).toBe(false);
    expect(say(PLAN, '#4 1週間延ばしたけどできなかった').state.splitFor).toBe(4);
    expect(node(say(PLAN, '#4 毎週やる').state, 4).repeat).toBe('weekly');
    expect(node(say(PLAN, '#4 は年末まで毎日やることにする').state, 4).repeat).toBe('daily');
    expect(node(say(PLAN, '#4 は年末までにやりたいので優先度アップにして').state, 4).priority).toBe(1);
    const added = say(PLAN, '追加: #4 を1週間延ばして').state;
    expect([added.nodes.length, dueOf(added)]).toEqual([PLAN.nodes.length + 1, '2027-02-09']);
    expect(added.nodes[added.nodes.length - 1]?.title).toBe('#4 を1週間延ばして');
    expect(say(PLAN, '期限を延ばす: 1か月').state.answers.due).toBe('2027-07-30');
    // これからの予定は、済んだ報告ではない
    unchanged(say(PLAN, '#4 は12月20日に完了予定'), '#4 は12月20日に完了予定');
    // 確認中に、番号の付いた「やり直し」で計画を捨てない。番号が無ければ、今までどおりやり直す
    for (const line of ['#4 をやり直して', '#4 がおかしいのでやり直し']) unchanged(say(REVIEW, line), line, REVIEW);
    expect(say(REVIEW, 'やり直し').state.nodes).toEqual([]);
    // 聞き取り中は、答えとして読む
    const asking = talk(null, ['目標を決めたい', '1']);
    expect(say(asking, '#4 を1週間延ばして').state.answers.goal).toBe('#4 を1週間延ばして');
  });

  it('★ 番号のわけの後ろの「期限を…」は、#4 の期日か目標の期限かを聞く。済んだ報告の後ろなら、報告と目標の期限の両方を受ける', () => {
    for (const [line, task, goal] of [
      ['#4 が終わりそうにないので期限を1週間延ばして', '#4 の期日を延ばす: 1週間', '期限を延ばす: 1週間'],
      ['#4 が終わらない。期限を1週間延ばして', '#4 の期日を延ばす: 1週間', '期限を延ばす: 1週間'],
      ['#4 が遅れているので期限を変える: 4月10日', '#4 の期日を変える: 2027-04-10', '期限を変える: 2027-04-10'],
    ] as const) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.text, line).toBe('「期限」は、#4 の期日のことですか？ 目標の期限のことですか？ まだ何も変えていません。\n下のボタンから 1 つ選べます。');
      expect(t.suggestions, line).toEqual([task, goal, '全体を見せて']);
      expect([say(t.state, task).state.answers.due, dueOf(say(t.state, task).state) !== dueOf(PLAN)], line).toEqual(['2027-06-30', true]);
      expect(say(t.state, goal).state.answers.due, line).not.toBe('2027-06-30');
    }
    for (const line of ['#4 が終わったので期限を延ばす: 1か月', '#4 が終わったので期限を1か月延ばして']) {
      const t = say(PLAN, line);
      expect([node(t.state, 4).done, t.state.answers.due], line).toEqual([true, '2027-07-30']);
      expect(t.text, line).toMatch(/^☑ #4 [\s\S]*2027-07-30/u);
    }
    // 目標の期限と言っていれば、聞かずに受ける。#4 の期限と言っていれば、#4 だけ
    expect(say(PLAN, '#4 が遅れているので目標の期限を1か月延ばして').state.answers.due).toBe('2027-07-30');
    for (const line of ['#4 の完了期限を1週間延ばして', '#4 の提出期限を変える: 2月16日']) {
      const t = say(PLAN, line).state;
      expect([dueOf(t), t.answers.due], line).toEqual(['2027-02-16', '2027-06-30']);
    }
  });

  it('★ 「#4 の完了日は12月20日です」は、過ぎたばかりの日なら済んだ報告。今日なら、完了か期日かを聞く', () => {
    for (const line of ['#4 の完了日は12月20日です', '#4 の完了日は12/20', '#4 の完了日は2026年12月20日です', '#4 の完了日は昨日です']) expect(node(say(PLAN, line).state, 4).done, line).toBe(true);
    const t = say(PLAN, '#4 の完了日は今日です');
    unchanged(t, '#4 の完了日は今日です');
    expect(t.text).toBe('#4 は、今日完了したということですか？ それとも、期日を今日にすることですか？ まだ何も変えていません。\n下のボタンから 1 つ選べます。');
    expect(t.suggestions).toEqual(['#4 完了', '#4 の期日を変える: 2026-12-24', '全体を見せて']);
    // これから先の日なら、期日の話
    const plan = say(PLAN, '#4 の完了日は4月10日です');
    expect([node(plan.state, 4).done, plan.text.includes('2027-04-10')]).toEqual([false, true]);
    for (const line of ['#4 は7月10日に完了予定', '#4 の完了予定は4月10日', '#4 は4月10日までに完了できそうです', '#4 は来週完了予定']) expect(node(say(PLAN, line).state, 4).done, line).toBe(false);
  });

  it('★ 習慣の今日の分は、明日の話を添えても記録する', () => {
    const habit = say(PLAN, '#4 毎日やる').state;
    for (const line of ['#4 今日の分完了', '#4 今日の分完了。今日はここまでにします', '#4 今日の分完了。明日もやります', '#4 今日の分完了！明日もやる', '#4 今日の分終わり。また明日やります', '#4 完了。残りは明日に回します']) expect(node(say(habit, line).state, 4).doneOn, line).toBe(TODAY);
  });

  it('★ ほかの物の延期・取り下げ・後ろに添えた話で、期日を動かしたり、報告を落としたりしない', () => {
    for (const line of ['#4 は進行中です。会議が1週間延期です', '#4 の会議は1週間延期です', '#4 を1週間延ばして、やっぱりいいです', '#4 を1週間延ばして。やっぱりいい', '#4 を1週間延ばして。いや、やめておく']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(planOf(t?.state ?? PLAN), line).toBe(planOf(PLAN));
    }
    for (const line of ['#4 完了。この調子で売上を伸ばしていきたい', '#4 完了。会議はずらしてもらった', '#4 できた！売上を伸ばしていきます']) {
      const t = say(PLAN, line);
      expect([node(t.state, 4).done, t.text.includes('をいつにしますか')], line).toEqual([true, false]);
    }
    for (const line of ['#4 を1週間延ばして。急用ができた', '#4 を1週間延ばして。別の仕事が終わったら始めます']) expect(node(say(PLAN, line).state, 4).done, line).toBe(false);
    for (const line of ['#4 は毎日やるのがきついので延ばしたい', '#4 を延ばしたい。毎日やるのは無理', '#4 を延ばしたい。優先度を下げたくない', '#4 を延ばしたい。優先度を上げてもいい？', '#5 は延期。#4 は毎日やると言われた']) {
      const t = say(PLAN, line);
      unchanged(t, line);
      expect(t.text, line).toContain('をいつにしますか？');
    }
  });

  it('★ 計画の確認中: 番号を言った話の「いいよ」「OK」では確定しない。「進めて」と言えば確定し、期日の話も続ける', () => {
    for (const line of ['#4 は4月10日でお願いします。あとはいいよ', '#4 は4月10日でいいよ', '#4 は4月10日でOK', '#4 は明日に。他はOK', '了解。#4 は2月20日で']) {
      const t = say(REVIEW, line);
      expect([t.state.phase, dueOf(t.state) !== dueOf(REVIEW)], line).toEqual(['review', true]);
    }
    for (const line of ['#4 の期日だけ変えたい。他はOK', '#4 を延ばしてから進めて', '#4 の期日はいつ？', '#4 はいつまで延ばせる？', '#4 を延ばしたい。他はOK', '#4 を4月10日にしたらOK', '#4 を1週間延ばせばOK', '#4 は来週でいいよ', '#4 を1週間延ばしてもOK？', '#4 の期日は4月10日でOK？', '#4 はこれでいいよ', '#4 はOK', '#4 はいつもの分']) unchanged(say(REVIEW, line), line, REVIEW);
    expect(say(REVIEW, '#4 を延ばしてから進めて').text).toContain('をいつにしますか？');
    for (const line of ['進めてください。#4 は延期で', 'この計画で進めて。#4 は明日やります']) {
      const t = say(REVIEW, line);
      expect([t.state.phase, planOf(t.state)], line).toEqual(['active', planOf(REVIEW)]);
      expect(t.text, line).toMatch(/^計画を確定しました。[\s\S]*#4 「/u);
    }
    // 対照: 番号が無ければ、今までどおり「いいよ」で確定
    for (const line of ['いいよ', 'OK', 'はい、進めて', '#4 はこのままで進めて']) expect(say(REVIEW, line).state.phase, line).toBe('active');
  });

  it('★ 延ばさない・期日でない話は読まない', () => {
    for (const line of [
      '#4 を延ばさない', '#4 を1週間延ばすな', '#4 を1週間延ばさないで', '#4 を1週間延ばすのはやめる', '#4 を1週間延ばしたらどうなる？', '#4 を1週間延ばす連絡をする',
      '#4 を半分にして', '#4 を1日30分にして', '#4 を1週間にして', '#4 を3番目にして', '#4 を最後にして', '#4 を変更: 見積書を送る', '#4 を変えたい', '#4 の担当を変える: 佐藤さん', '#4 は4月10日の会議で使う', '#4 を1月10日に前もって変えて', '#4 のメモ', '#4 目標の期限を3か月延ばして', '#4 の会議を1週間延ばして', '#4 会議を1週間延ばして', '#4 の予定は？', '#4 の予定を見せて',
      'メモ #4 を1週間延ばして', '4番を1週間延ばして', '#番号 を1週間延ばして', '#4 の期日はもう1週間後です',
    ]) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null || planOf(t.state as CoachState) === planOf(PLAN), line).toBe(true);
      expect(t?.text ?? '', line).not.toMatch(ABOUT_DUE);
    }
    // 見本: 期日の話と読めば、この文が出る
    expect(say(PLAN, '#4 の期日を変えたい').text).toMatch(ABOUT_DUE);
  });

  it('★ 期日の頼みが入った文で、言っていない完了・習慣・優先度・確定・やり直しをしない (組み合わせ)', () => {
    const leads = ['', 'お疲れさまです。', '忙しいので', '- ', 'はい、', 'メモ: ', '#5 が終わらないので '];
    const subs = ['#4 を', '#4 は', '#4 ', '#4 の期日を', '#4 が'];
    const whys = ['', '終わらないので', '終わりそうにないので', '終わりません。', '半分終わったけど', 'まだできていないから', '毎日やる時間がないので', '取り消しの連絡を待っているので', 'やり直しになったので', '優先度が低いので', '4月10日の会議まで動けないので'];
    const asks = ['1週間延ばして', '明日にして', '延ばしたい', '1週間ずらして', '来週にして', '4月10日に変えて', '1か月延長でお願いします', '1週間延期で', '明日やります'];
    const tails = ['', '、忙しいので', '。まだ終わりそうにない', '。今日は終わりにします', '。できたら連絡します', '。やり直しが多くて', '。毎日少しずつやります', '。毎日やるのは無理', '。急用ができた', '。他はOK'];
    let seen = 0;
    let k = 0;
    for (const state of [PLAN, REVIEW]) for (const lead of leads) for (const sub of subs) for (const why of whys) for (const ask of asks) for (const tail of tails) {
      k += 1;
      if (k % 13 !== 0) continue; // 均等に間引く (13 はどの並びの数とも約数を持たないので、どの 2 つの組も試す)
      seen += 1;
      const line = `${lead}${sub}${why}${ask}${tail}`;
      const next = coachTurn(state, line, TODAY)?.state ?? state;
      const others = (s: CoachState): string => JSON.stringify([s.phase, s.answers, s.nodes.map((n) => (n.id === 4 ? { ...n, due: null, ownDue: undefined } : n))]);
      expect(others(next) === others(state), `[${state.phase}] ${line}`).toBe(true);
    }
    expect(seen).toBeGreaterThan(4000);
  });

  it('★ 長い入力でも待たせない', () => {
    for (const line of [`#4 を${'1'.repeat(3000)}`, `#4 を${'1週間'.repeat(700)}延ばして`, `#4 ${'忙しいので'.repeat(400)}1週間延ばして`, `#4 の期日を変える: ${'までに'.repeat(700)}`, `#4 を1週間延ばして${'、1週間延ばして'.repeat(300)}`, `${'#4 と '.repeat(500)}#5 を1週間延ばして`, `${'#1〜#999、'.repeat(300)}#5 を1週間延ばして`, `#4 の期日を変える: ${'4月1日から'.repeat(300)}`, `${'やっぱり、'.repeat(400)}#4 を1週間延ばして`, `#4 を${'、'.repeat(3000)}延ばして`, `#4 を${' '.repeat(3000)}1週間延ばして`, `#4 ${'終わらないから'.repeat(300)}延ばして`, `#4 を${'1日、'.repeat(700)}延ばして`, `#4 完了${'。'.repeat(5000)}よ #5 も完了`, `今日は${'。'.repeat(20000)}疲れた`, `今日は${'…'.repeat(10000)}疲れた`, `#4 の期日を変える: ${'に'.repeat(10000)}x`, `#4${'と'.repeat(10000)}よ #5 も完了`, `${'〜'.repeat(20000)}x #4 延ばして`, `${'#4 と '.repeat(20)}#5 を明日にしてもいい？ ${'毎日やる'.repeat(2500)}`]) {
      const at = performance.now();
      coachTurn(PLAN, line, TODAY);
      // 直す前は、点の並びの後ろに字が続くだけで数秒かかる形が在った (1 文ずつ測る: 合計で測ると、混んだ機械で揺れる)
      expect(performance.now() - at, line.slice(0, 20)).toBeLessThan(1500);
    }
  });
});

describe('タスクの期日: 案内と引き継ぎ', () => {
  it('★ 出すボタンと、文に挙げた言い方は、どの日でも打てば計画が変わる', () => {
    let seen = 0;
    for (const today of [TODAY, '2027-02-20', '2027-06-20', '2027-06-28', '2027-06-29', '2027-06-30', '2027-07-10'])
      for (const line of ['#4 を1週間延ばして', '#4 を1年延ばして', '#4 を延ばしたい', '#4 を1週間ずらして', '#4 を1週間延ばす？', '#4 を来週にして', '#4 を0日延ばして', '#4 を4月10日の会議の前にして', '#4 を1月10日まで延ばして', '#4 の期日を変える: 1か月後', '#13 を1日延ばして', '#16 を延ばしたい', '#16 を1週間ずらして', '#4 と #5 を1週間延ばして', '#4 を1週間延ばして、#5 は完了', '納品の期限を延ばす: 9月30日', '今週の振り返り', '今日の予定', 'コーチの使い方', '見直して']) {
        const t = say(PLAN, line, today);
        for (const b of offered(t)) {
          seen += 1;
          // 「先に「期限を変える: D」、その後で「#4 の期日を変える: D」」は、順に話す
          const goal = /先に「(期限を変える: [0-9-]+)」と話し[^「]*その後で「([^」]+)」/u.exec(t.text);
          const from = goal !== null && b === goal[2] ? say(t.state, String(goal[1]), today).state : t.state;
          const pressed = say(from, b, today);
          // 先の 1 つで、もうその日になっている (目標の期限と一緒に動く物) なら、2 つ目は要らない
          const already = b.startsWith('#') && dueOf(from, Number(/[0-9]+/u.exec(b)?.[0])) === b.slice(-10);
          expect(planOf(pressed.state) !== planOf(from) || already, `${today} / ${line} → ${b}: ${pressed.text.slice(0, 80)}`).toBe(true);
        }
      }
    expect(seen).toBeGreaterThan(200);
  });

  it('★ 期日を過ぎた物が在るときの案内 (予定・振り返り・割れない返事) は、日を決め直す言い方を出す', () => {
    const late = '2027-02-20';
    const say4 = '日を決め直すなら「#4 の期日を変える: 1週間後」と話してください。';
    const plan = say(PLAN, '今日の予定', late);
    expect(plan.text).toContain(`${say4}目標の期限を延ばすときは「期限を変える: ○○」です。`);
    const week = say(PLAN, '今週の振り返り', late);
    expect(week.text).toContain(say4);
    expect(week.suggestions).toEqual(['#4 できなかった', '#4 の期日を変える: 1週間後', '今日の予定']);
    const small = say(patched(PLAN, 4, { minutes: 5 }), '#4 できなかった', late);
    expect(small.text).toContain(`これ以上は割れません (最小 5 分)。`);
    expect(small.text).toContain(say4);
    expect(small.suggestions).toEqual(['#4 の期日を変える: 1週間後', '今日の予定', '見直して']);
    // 期日がまだ先なら、いまの期日から延ばす言い方にする (早まる日を勧めない)
    const early = say(patched(PLAN, 4, { minutes: 5 }), '#4 できなかった');
    expect(early.suggestions).toEqual(['#4 の期日を延ばす: 1週間', '今日の予定', '見直して']);
    // 目標の期限が近ければ、入る長さで言う。過ぎていれば、日を決め直す言い方は出さない (通らないので)
    expect(say(PLAN, '今日の予定', '2027-06-26').text).toContain('「#4 の期日を変える: 3日後」');
    expect(say(PLAN, '今日の予定', '2027-06-29').text).toContain('「#4 の期日を変える: 1日後」');
    for (const line of ['今日の予定', '今週の振り返り', 'コーチの使い方']) expect(say(PLAN, line, '2027-07-10').text, line).not.toMatch(DUE_SAY);
    expect(say(PLAN, '今日の予定', '2027-06-26').text).toMatch(DUE_SAY); // 見本: 期限の前なら言う
    // 対照: 過ぎた物が無ければ言わない
    expect(say(PLAN, '今日の予定').text).not.toContain('日を決め直すなら');
  });

  it('★ 計画を作り直しても、自分で動かした期日を残す (新しい期限に合わない物は、段階の期日に戻して言う)', () => {
    const own = talk(PLAN, ['#4 を3月20日にして', '#5 を6月20日にして']);
    const t = say(own, '期限を変える: 2027-05-31');
    expect([dueOf(t.state, 4), dueOf(t.state, 5)]).toEqual(['2027-03-20', dueOf(t.state, 6)]);
    expect(t.text).toContain('自分で動かした期日 1 件も残しました。');
    expect(t.text).toContain('自分で動かした期日 1 件は、新しい計画に合わないので段階の期日に戻しました。');
    const wide = say(own, '期限を延ばす: 3か月');
    expect([dueOf(wide.state, 4), dueOf(wide.state, 5)]).toEqual(['2027-03-20', '2027-06-20']);
    expect(wide.text).toContain('自分で動かした期日 2 件も残しました。');
    expect(wide.text).not.toContain('戻しました');
    // 作り直す日に過ぎている期日は、残さない
    const past = say(own, '期限を変える: 2027-07-31', '2027-04-01');
    expect(dueOf(past.state, 4)).toBe(dueOf(past.state, 6));
    expect(past.text).toContain('自分で動かした期日 1 件も残しました。自分で動かした期日 1 件は、');
    // 目標の文だけを変えたときも同じ
    expect(dueOf(say(own, '目標を変える: 売上を月120万円にする').state, 4)).toBe('2027-03-20');
    // 対照: 動かしていない計画では、何も言わない
    expect(say(PLAN, '期限を延ばす: 3か月').text).not.toContain('自分で動かした期日');
  });

  it('★ 残した日が新しい段階の期日とたまたま同じになっても、次の変更で黙って動かない', () => {
    // 段階の期日が #4 の動かした日と重なる期限を探し、そこを通ってからもう一度変える
    let hits = 0;
    for (let d = 1; d <= 60; d += 1) {
      const own = say(PLAN, '#4 を2月20日にして').state;
      const over = say(own, `期限を延ばす: ${d}日間`).state;
      if (dueOf(over, 6) !== '2027-02-20') continue;
      hits += 1;
      const next = say(over, '期限を延ばす: 1か月');
      expect([dueOf(next.state, 4), dueOf(next.state, 6) === '2027-02-20'], String(d)).toEqual(['2027-02-20', false]);
      expect(next.text, String(d)).toContain('自分で動かした期日 1 件も残しました。');
    }
    expect(hits).toBeGreaterThan(0);
  });

  it('★ 足した物・割った物も同じ。済んだ物と習慣は、残した数に数えない', () => {
    const added = say(PLAN, '追加: 見積書を送る').state;
    const id = added.nextId - 1;
    const own = say(added, `#${id} を4月10日にして`).state;
    expect(dueOf(say(own, '期限を延ばす: 1か月').state, id)).toBe('2027-04-10');
    const split = talk(PLAN, ['#4 を4月10日にして', '#4 できなかった', '大きすぎた']);
    const parts = split.nodes.filter((n) => n.kind === 'task' && n.due === '2027-04-10');
    expect([parts.length > 1, parts.every((n) => n.ownDue === true)]).toEqual([true, true]);
    const again = say(say(split, `#${parts[0]?.id} 完了`).state, '期限を延ばす: 1か月');
    expect(again.state.nodes.filter((n) => n.kind === 'task' && n.due === '2027-04-10').length).toBe(parts.length);
    expect(again.text).toContain(`自分で動かした期日 ${parts.length - 1} 件も残しました。`);
    // 割った部品が全部済んで 1 件に戻っても、動かした日のまま
    const whole = say(talk(split, parts.map((n) => `#${n.id} 完了`)), '期限を延ばす: 1か月').state;
    expect([node(whole, 4).done, dueOf(whole), whole.nodes.filter((n) => n.due === '2027-04-10').length]).toEqual([true, '2027-04-10', 1]);
    const quiet = say(talk(PLAN, ['#4 を4月10日にして', '#4 毎日やる']), '期限を延ばす: 1か月');
    expect(quiet.text).not.toContain('自分で動かした期日');
    const done = say(talk(PLAN, ['#4 を4月10日にして', '#4 完了']), '期限を延ばす: 1か月');
    expect(done.text).not.toContain('自分で動かした期日');
    // 合わなくなって段階の期日に戻した物は、もう「自分で動かした物」ではない
    const back = say(talk(PLAN, ['#4 を6月20日にして']), '期限を変える: 2027-05-31').state;
    expect('ownDue' in node(back, 4)).toBe(false);
  });
});
