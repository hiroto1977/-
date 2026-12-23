/**
 * ゴールコーチ: 「今週の振り返り」の**返事の文面とボタン**を値ごと留める。
 *
 * `weeklyReview` (数える側) は goalCoach.test.ts が見ている。ここが見るのは、その数を
 * 利用者へ言う側 —— `coachTurn(state, '今週の振り返り', today)` が返す文・ボタン・状態である。
 * 部分一致 (`toContain`) だと、行の繋ぎ目・括弧の有無・「ほか」の境目・空行が変わっても通るので、
 * 返事は**丸ごと**比べる。問いの文 (`❓` の後ろ) だけは `weeklyReview` の答えをそのまま借りる
 * (問いを選ぶのはあちらの仕事で、ここは「選ばれた問いを 1 つだけ、空行を挟んで最後に言う」を見る)。
 *
 * ★ 借りた問いの**中身が正しいこと**は、ここでは主張していない。監査 (2026-12-23) で、問いが
 * 上の行と食い違う状態が 2 つ在ると分かった (どちらも `weeklyReview` の側・ここでは文を写さない):
 * 完了日の無い完了しか無いのに「直近 7 日に完了したタスクは 0 件です。最初の一手を…」と言い切る形と、
 * 経過を算出していないのに「進みは今のところ遅れていません」と言う形。直ればこの検査はそのまま通る。
 */
import { describe, expect, it } from 'vitest';
import { REVIEW_WINDOW_DAYS, coachTurn, personaOf, weeklyReview, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';

/** 今日 (固定)。開始 2026-11-03 から 50 日・期限 2027-02-11 まで 100 日なので、経過はちょうど 50%。 */
const TODAY = '2026-12-23';
const STARTED = '2026-11-03';
const GOAL_DUE = '2027-02-11';
const YESTERDAY = '2026-12-22';

/** 振り返りを頼む言い方。 */
const ASK = '今週の振り返り';

/** 手で組んだ確定済みの計画 (タスクの id は 10 から)。 */
function plan(tasks: readonly Partial<GoalNode>[], over: { goalDue?: string | null; startedOn?: string } = {}): CoachState {
  const goalDue = over.goalDue === undefined ? GOAL_DUE : over.goalDue;
  const nodes: GoalNode[] = [
    { id: 1, parent: null, kind: 'purpose', title: '家族と過ごす時間を増やすため', due: null, minutes: 0, done: false },
    { id: 2, parent: 1, kind: 'goal', title: '月の売上を 100 万円にする', due: goalDue, minutes: 0, done: false },
    ...tasks.map((t, i): GoalNode => ({ id: 10 + i, parent: 2, kind: 'task', title: `タスク ${i}`, due: GOAL_DUE, minutes: 30, done: false, ...t })),
  ];
  return { v: 1, phase: 'active', persona: 'owner', answers: { hours: '60分' }, startedOn: over.startedOn ?? STARTED, nodes, nextId: 10 + tasks.length };
}

function review(state: CoachState): CoachTurn {
  const t = coachTurn(state, ASK, TODAY);
  if (t === null) throw new Error('コーチが応答しませんでした');
  return t;
}

/** 完了 (完了日つき) と未完了を並べる。 */
const dated = (done: number, total: number): Partial<GoalNode>[] => Array.from({ length: total }, (_, i) => (i < done ? { done: true, doneOn: YESTERDAY } : {}));

/** 期待する返事: 行を改行 1 つで繋ぎ、空行を 1 つ挟んで問いを最後に置く。 */
const reply = (lines: readonly string[], question: string): string => `${lines.join('\n')}\n\n❓ ${question}`;

const HEAD = `📊 今週の振り返り (${TODAY} 時点・数字だけで言います)`;

describe('ゴールコーチ: 今週の振り返りの返事 (文面を丸ごと)', () => {
  it('期日を過ぎた物も、完了日の無い完了も、習慣も無い計画: 5 行 + 空行 + 問い 1 つ。余計な括弧も習慣の行も付けない', () => {
    const state = plan(dated(1, 4));
    const r = weeklyReview(state, TODAY);
    // 前提: この計画には「括弧で補う物」が 1 つも無い。
    expect(r.doneUndated).toBe(0);
    expect(r.overdue).toEqual([]);
    expect(r.habits).toBe(0);
    expect(r.elapsedPct).toBe(50);
    expect(r.donePct).toBe(25);
    expect(r.question.length).toBeGreaterThan(0);
    expect(REVIEW_WINDOW_DAYS).toBe(7);

    const t = review(state);
    expect(t.text).toBe(
      `📊 今週の振り返り (2026-12-23 時点・数字だけで言います)\n` +
        `・完了 1 / 4 件 (25%)・作業量 (分) では 25%\n` +
        `・直近 7 日の完了: 1 件\n` +
        `・期日を過ぎた未完了: 0 件\n` +
        `・期間の経過: 50% (完了率との差 25 ポイント)\n` +
        `\n` +
        `❓ ${r.question}`,
    );
    // 行の数も留める (繋ぎ目が消えれば 1 行になり、習慣の行が紛れ込めば 8 行になる)。
    expect(t.text.split('\n')).toHaveLength(7);
    expect(t.text.split('\n')[5]).toBe('');
  });

  it('振り返りは読むだけ: 状態を変えず、関連する画面はペルソナの物をそのまま返す', () => {
    const state = plan(dated(1, 4));
    // 返る状態は渡した物と同じ参照になりうるので、呼ぶ前の写しと比べる (渡した物どうしを比べても、
    // その場で書き換えられたことは見えない)。
    const before = JSON.parse(JSON.stringify(state)) as CoachState;
    const t = review(state);
    expect(t.state).toEqual(before);
    expect(state).toEqual(before);
    expect(t.relatedServices).toEqual(personaOf('owner').services);
    expect(t.relatedServices.length).toBeGreaterThan(0);

    // ペルソナが変われば、返る画面もそのペルソナの物に変わる (固定の一覧を返しているのではない)。
    const investor = review({ ...state, persona: 'investor' });
    expect(investor.relatedServices).toEqual(personaOf('investor').services);
    expect(investor.relatedServices).not.toEqual(t.relatedServices);
  });
});

describe('ゴールコーチ: 今週の振り返り —— 完了日が記録されていない完了', () => {
  const line = (state: CoachState): string => review(state).text.split('\n')[2] ?? '';

  it('0 件なら何も付けない・1 件から件数つきで断る (境目は 0 と 1 の間)', () => {
    // 0 件: 完了は在るが、どれも完了日を持つ。
    const none = plan([{ done: true, doneOn: YESTERDAY }, {}, {}]);
    expect(weeklyReview(none, TODAY).doneUndated).toBe(0);
    expect(line(none)).toBe(`・直近 ${REVIEW_WINDOW_DAYS} 日の完了: 1 件`);

    // 1 件: 完了日の無い完了は「直近の完了」に数えられないので、その旨を同じ行で言う。
    const one = plan([{ done: true }, {}, {}]);
    expect(weeklyReview(one, TODAY).doneUndated).toBe(1);
    expect(line(one)).toBe(`・直近 ${REVIEW_WINDOW_DAYS} 日の完了: 0 件 (完了日が記録されていない完了が 1 件あります)`);

    // 2 件: 断りの中の数は doneUndated そのもの (直近の件数とは別の数)。
    const two = plan([{ done: true }, { done: true }, { done: true, doneOn: YESTERDAY }, {}]);
    expect(weeklyReview(two, TODAY).doneUndated).toBe(2);
    expect(line(two)).toBe(`・直近 ${REVIEW_WINDOW_DAYS} 日の完了: 1 件 (完了日が記録されていない完了が 2 件あります)`);
  });

  it('断りが付いても、ほかの行は動かない (返事を丸ごと)', () => {
    const state = plan([{ done: true }, {}, {}, {}]);
    const r = weeklyReview(state, TODAY);
    expect(review(state).text).toBe(
      reply(
        [
          HEAD,
          '・完了 1 / 4 件 (25%)・作業量 (分) では 25%',
          '・直近 7 日の完了: 0 件 (完了日が記録されていない完了が 1 件あります)',
          '・期日を過ぎた未完了: 0 件',
          '・期間の経過: 50% (完了率との差 25 ポイント)',
        ],
        r.question,
      ),
    );
  });
});

describe('ゴールコーチ: 今週の振り返り —— 期日を過ぎた未完了の名指し', () => {
  const line = (state: CoachState): string => review(state).text.split('\n')[3] ?? '';

  it('0 件なら括弧を付けない (空の括弧も出さない)', () => {
    const state = plan([{}, {}, { due: TODAY }]); // 今日が期日の物は、まだ過ぎていない
    expect(weeklyReview(state, TODAY).overdue).toEqual([]);
    expect(line(state)).toBe('・期日を過ぎた未完了: 0 件');
  });

  it('1 件なら番号を 1 つ、# を付けて括弧で言う (「ほか」は付けない)', () => {
    const state = plan([{}, {}, { due: '2026-12-10' }]);
    expect(weeklyReview(state, TODAY).overdue.map((n) => n.id)).toEqual([12]);
    expect(line(state)).toBe('・期日を過ぎた未完了: 1 件 (#12)');
  });

  it('3 件までは全部を「・」で繋いで言う (期日の早い順)・「ほか」は付けない', () => {
    const state = plan([{ due: '2026-12-20' }, { due: '2026-12-22' }, { due: '2026-12-10' }, {}]);
    expect(weeklyReview(state, TODAY).overdue.map((n) => n.id)).toEqual([12, 10, 11]);
    expect(line(state)).toBe('・期日を過ぎた未完了: 3 件 (#12・#10・#11)');
  });

  it('4 件からは先頭の 3 件だけを挙げて「ほか」を付ける (件数は全部の数のまま)', () => {
    const state = plan([{ due: '2026-12-20' }, { due: '2026-12-22' }, { due: '2026-12-10' }, { due: '2026-12-01' }, {}]);
    expect(weeklyReview(state, TODAY).overdue.map((n) => n.id)).toEqual([13, 12, 10, 11]);
    expect(line(state)).toBe('・期日を過ぎた未完了: 4 件 (#13・#12・#10 ほか)');
  });

  it('期日を過ぎた未完了が在る週の返事を丸ごと: 名指しの行と、その先頭のタスクを指す問い', () => {
    const state = plan([{ due: '2026-12-20' }, { due: '2026-12-22' }, { due: '2026-12-10' }, { due: '2026-12-01' }, { done: true, doneOn: YESTERDAY }]);
    const r = weeklyReview(state, TODAY);
    expect(r.question).toContain('#13 できなかった');
    expect(review(state).text).toBe(
      reply(
        [
          HEAD,
          '・完了 1 / 5 件 (20%)・作業量 (分) では 20%',
          '・直近 7 日の完了: 1 件',
          '・期日を過ぎた未完了: 4 件 (#13・#12・#10 ほか)',
          '・期間の経過: 50% (完了率との差 30 ポイント)',
        ],
        r.question,
      ),
    );
  });
});

describe('ゴールコーチ: 今週の振り返り —— 期間の経過', () => {
  const line = (state: CoachState): string => review(state).text.split('\n')[4] ?? '';

  it('経過も完了率も出せるときは、経過 % と「経過 − 完了率」の差を言う', () => {
    // 経過 50%・完了 25% → 差は 25 (足せば 75 になるので、引いていることが分かる)。
    expect(line(plan(dated(1, 4)))).toBe('・期間の経過: 50% (完了率との差 25 ポイント)');
    // 経過 50%・完了 10% → 差は 40。
    expect(line(plan(dated(1, 10)))).toBe('・期間の経過: 50% (完了率との差 40 ポイント)');
  });

  it('開始日を日付として読めなければ % を言わず、読めないので算出していないと言う (null% とは言わない)', () => {
    // 文面が言う理由 (「日付を読めない」) がそのまま当てはまる状態で、文面を値ごと留める。
    const state = plan(dated(1, 4), { startedOn: 'いつか' });
    const r = weeklyReview(state, TODAY);
    expect(r.elapsedPct).toBeNull();
    expect(r.donePct).toBe(25);
    expect(line(state)).toBe('・期間の経過: 日付を読めないので算出していません');
    expect(review(state).text).toBe(
      reply(
        [HEAD, '・完了 1 / 4 件 (25%)・作業量 (分) では 25%', '・直近 7 日の完了: 1 件', '・期日を過ぎた未完了: 0 件', '・期間の経過: 日付を読めないので算出していません'],
        r.question,
      ),
    );
  });

  it('目標の期日が無いときも、数・%・差の括弧を言わない (理由の言い方までは留めない)', () => {
    // 期日が「無い」ときに「日付を読めない」と言うのは理由が合っていないので、その文は写さない。
    // 留めるのは「出せなかった経過を数として言わない」ことだけ。
    const state = plan(dated(1, 4), { goalDue: null });
    const r = weeklyReview(state, TODAY);
    expect(r.elapsedPct).toBeNull();
    expect(r.donePct).toBe(25);
    const l = line(state);
    expect(l.startsWith('・期間の経過: ')).toBe(true);
    expect(l.length).toBeGreaterThan('・期間の経過: '.length);
    expect(l).not.toMatch(/\d/);
    expect(l).not.toContain('%');
    expect(l).not.toContain('null');
    expect(l).not.toContain('完了率との差');
    // 針が的に当たる標本: 経過を出せた行と、null をそのまま刷った行。
    const computed = line(plan(dated(1, 4)));
    expect(computed).toMatch(/\d/);
    expect(computed).toContain('%');
    expect(computed).toContain('完了率との差');
    expect(`・期間の経過: ${String(r.elapsedPct)}%`).toContain('null');
  });

  it('タスクが 0 件で完了率を出せないときは、経過 % だけを言い、差の括弧を付けない', () => {
    const state = plan([]);
    const r = weeklyReview(state, TODAY);
    expect(r.elapsedPct).toBe(50);
    expect(r.donePct).toBeNull();
    expect(line(state)).toBe('・期間の経過: 50%');
    expect(review(state).text).toBe(
      reply([HEAD, '・完了 0 / 0 件 (—)・作業量 (分) では —', '・直近 7 日の完了: 0 件', '・期日を過ぎた未完了: 0 件', '・期間の経過: 50%'], r.question),
    );
  });

  it('経過も完了率も出せないときも、算出していないとだけ言う', () => {
    const state = plan([], { startedOn: 'いつか' });
    const r = weeklyReview(state, TODAY);
    expect(r.elapsedPct).toBeNull();
    expect(r.donePct).toBeNull();
    expect(line(state)).toBe('・期間の経過: 日付を読めないので算出していません');
  });
});

describe('ゴールコーチ: 今週の振り返り —— 習慣の行', () => {
  it('習慣が 1 件も無ければ行ごと出さない・在れば経過の行の次に件数を言う', () => {
    // 習慣なし: 経過の行の次は空行 (問いの前の区切り)。
    const without = plan(dated(1, 4));
    const linesWithout = review(without).text.split('\n');
    expect(weeklyReview(without, TODAY).habits).toBe(0);
    expect(linesWithout).toHaveLength(7);
    expect(linesWithout[5]).toBe('');
    expect(linesWithout.filter((l) => l.startsWith('・習慣'))).toEqual([]);

    // 習慣あり (2 件・うち 1 件は今日の分が済み): 同じ針がその行に当たる。
    const withHabits = plan([...dated(1, 4), { repeat: 'daily', doneOn: TODAY }, { repeat: 'weekly' }]);
    const r = weeklyReview(withHabits, TODAY);
    expect(r.habits).toBe(2);
    const linesWith = review(withHabits).text.split('\n');
    expect(linesWith.filter((l) => l.startsWith('・習慣'))).toEqual(['・習慣: 2 件 (今日の分が済んだ物 1 件)']);
    expect(review(withHabits).text).toBe(
      reply(
        [
          HEAD,
          '・完了 1 / 4 件 (25%)・作業量 (分) では 25%',
          '・直近 7 日の完了: 1 件',
          '・期日を過ぎた未完了: 0 件',
          '・期間の経過: 50% (完了率との差 25 ポイント)',
          '・習慣: 2 件 (今日の分が済んだ物 1 件)',
        ],
        r.question,
      ),
    );
  });
});

describe('ゴールコーチ: 今週の振り返り —— 次の一手のボタン', () => {
  it('期日を過ぎた未完了が無ければ「今日の予定」「見直して」の 2 つ', () => {
    const t = review(plan(dated(1, 4)));
    expect(t.suggestions).toEqual(['今日の予定', '見直して']);
  });

  it('期日を過ぎた未完了が在れば、いちばん期日の早いタスクの「#番号 できなかった」を先頭に、「今日の予定」を続ける', () => {
    const state = plan([{ due: '2026-12-20' }, { due: '2026-12-22' }, { due: '2026-12-10' }, { due: '2026-12-01' }, {}]);
    expect(weeklyReview(state, TODAY).overdue[0]?.id).toBe(13);
    expect(review(state).suggestions).toEqual(['#13 できなかった', '今日の予定']);

    // 1 件だけでも同じ形 (番号はそのタスクの物)。
    const single = plan([{}, {}, { due: '2026-12-10' }]);
    expect(review(single).suggestions).toEqual(['#12 できなかった', '今日の予定']);
  });

  it('先頭のボタンはそのまま発話として通り、名指ししたタスクの原因を聞く流れへ入る', () => {
    const state = plan([{}, {}, { due: '2026-12-10' }]);
    const first = review(state).suggestions[0];
    expect(first).toBe('#12 できなかった');
    const next = coachTurn(state, first ?? '', TODAY);
    expect(next?.state?.splitFor).toBe(12);
    expect(next?.text).toContain('#12 「タスク 2」');
    expect(next?.text).toContain('原因はどれに近いですか');
  });
});
