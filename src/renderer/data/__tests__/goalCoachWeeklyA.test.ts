/**
 * ゴールコーチ: 今週の振り返りの「数える側」(2026-12-23)。
 *
 * 振り返りは数字だけで言う —— 完了率・作業量・直近の完了・期日超過・期間の経過・習慣。
 * ここでは、その数字が**境目でどちらに倒れるか**と、返す文が 1 字ずつどう組まれるかを値で留める
 * (既存の `goalCoach.test.ts` は部分一致で見ているので、割合の綴りや並び順が崩れても通っていた)。
 */
import { describe, expect, it } from 'vitest';
import { REVIEW_WINDOW_DAYS, coachTurn, personaOf, sanitizeCoachState, weeklyReview, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';
import { addIsoDays, isoDaysBetween } from '../../../shared/isoDate';

const TODAY = '2026-12-23';

/** 今日から n 日ずらした日付 (負は過去)。 */
function day(n: number): string {
  const d = addIsoDays(TODAY, n);
  if (d === null) throw new Error(`日付を作れませんでした: ${n}`);
  return d;
}

interface Over {
  readonly startedOn?: string;
  readonly goalDue?: string;
}

/** 目的 1・ゴール 2・タスク 10〜 の小さな計画 (開始は 100 日前・期限は 100 日後 = 期間の 50%)。 */
function mini(tasks: readonly Partial<GoalNode>[], over: Over = {}): CoachState {
  const goalDue = over.goalDue ?? day(100);
  const nodes: GoalNode[] = [
    { id: 1, parent: null, kind: 'purpose', title: '目的を具体的に書いた文', due: null, minutes: 0, done: false },
    { id: 2, parent: 1, kind: 'goal', title: '目標 100', due: goalDue, minutes: 0, done: false },
    ...tasks.map((t, i): GoalNode => ({ id: 10 + i, parent: 2, kind: 'task', title: `タスク ${i}`, due: goalDue, minutes: 30, done: false, ...t })),
  ];
  return { v: 1, phase: 'active', persona: 'owner', answers: { hours: '60分' }, startedOn: over.startedOn ?? day(-100), nodes, nextId: 100 };
}

function say(s: CoachState, line: string, today = TODAY): CoachTurn {
  const t = coachTurn(s, line, today);
  if (t === null) throw new Error(`コーチが応答しませんでした: ${line}`);
  return t;
}

/** 保存して読み戻せる状態か (検査の標本が、実際に保存されうる形であることの確認)。 */
const savable = (s: CoachState): void => {
  expect(sanitizeCoachState(JSON.parse(JSON.stringify(s)))).toEqual(s);
};

const ON_TRACK = '進みは今のところ遅れていません。ただ、順調な理由は来週も再現できる物ですか、それとも今週だけの事情ですか？ 達成の判断に使う数字 (聞き取りの「何で判断するか」) で実際に確かめましたか？';
// 期待値は字面で持つ (製品の定数から組むと、定数が変わったときに期待値も一緒に動く)。7 = REVIEW_WINDOW_DAYS は窓の検査が別に留める。
const STALLED = '直近 7 日に完了したタスクは 0 件です。最初の一手を止めているのは、タスクの大きさ・時間・始め方のどれですか？ 「#番号 できなかった」と答えると、小さく割ります。';
const NO_TASKS = '計画にタスクがありません。このままでは今日やることが決まりません。何から始めるか、「追加: ○○」で 1 つ足してください。';
/** `mixed()` の計画に返す問い (期日を過ぎた #14 を名指しする)。数える側と会話の返事の 2 つの検査が同じ字面を読む。 */
const MIXED_QUESTION =
  '期日を過ぎた「タスク 4」(〜2026-12-22) は、やらないと決めたのですか、それとも着手できなかったのですか？ 着手できなかったなら「#14 できなかった」と教えてください。原因を 1 つ聞いて、小さく割って組み直します。';

/**
 * 完了・未完了・期日超過・習慣が混ざった計画 (どの数字も別々の値になるように分を変えてある)。
 *
 * ★ 習慣の「今日の分が済んだ物」は、毎日の習慣と、今日済ませた・1 度も済ませていない週次の習慣でだけ見る。
 * 「数日前に済ませた週次の習慣」は標本に入れない —— 振り返りは `doneOn === today` で数える (= 済んでいない側) のに、
 * 今日の予定 (`habitDue`) は周期が来るまで「今日の分は残っていない」と扱うので、同じ習慣に 2 つの答えが出る。
 * どちらが正しいかは製品の側で決めることで、ここで片方を仕様として留めない。
 */
const mixed = (): CoachState =>
  mini([
    { minutes: 10, done: true, doneOn: TODAY }, // #10 今日の完了
    { minutes: 20, done: true, doneOn: day(-6) }, // #11 6 日前
    { minutes: 30, done: true, doneOn: day(-7) }, // #12 7 日前 (窓の外)
    { minutes: 40, done: true }, // #13 完了日なし
    { minutes: 45, due: day(-1) }, // #14 昨日が期日 (超過)
    { minutes: 5, due: TODAY }, // #15 今日が期日 (まだ超過ではない)
    { minutes: 15 }, // #16 期限は先
    { minutes: 25, repeat: 'daily', doneOn: TODAY }, // #17 習慣・今日の分は済み
    { minutes: 25, repeat: 'daily', doneOn: day(-1), due: day(-30) }, // #18 毎日の習慣・昨日済ませた (今日の分はまだ)・期日は 30 日前 (超過に数えない)
    { minutes: 25, repeat: 'daily' }, // #19 習慣・まだ 1 度も
  ]);

describe('今週の振り返り: 数字の全体', () => {
  it('★ 混ざった計画の振り返りを、欄ごとの値で返す (習慣は完了率・作業量・期日超過に混ぜない)', () => {
    const s = mixed();
    savable(s);
    expect(isoDaysBetween(s.startedOn, TODAY)).toBe(100);
    const r = weeklyReview(s, TODAY);
    expect(r).toEqual({
      total: 7,
      done: 4,
      donePct: 57, // 4 / 7 = 57.1…
      minutesPct: 61, // (10 + 20 + 30 + 40) / 165 = 60.6…
      doneThisWeek: 2,
      doneUndated: 1,
      overdue: [{ id: 14, parent: 2, kind: 'task', title: 'タスク 4', due: day(-1), minutes: 45, done: false }],
      elapsedPct: 50,
      habits: 3,
      habitsDoneToday: 1,
      question: MIXED_QUESTION,
    });
  });

  it('★ 会話の返事は、同じ数字を 1 行ずつ言う (割合は「57%」の綴り・状態は書き換えない)', () => {
    const s = mixed();
    const t = say(s, '今週の振り返り');
    expect(t.text).toBe(
      [
        '📊 今週の振り返り (2026-12-23 時点・数字だけで言います)',
        '・完了 4 / 7 件 (57%)・作業量 (分) では 61%',
        '・直近 7 日の完了: 2 件 (完了日が記録されていない完了が 1 件あります)',
        '・期日を過ぎた未完了: 1 件 (#14)',
        '・期間の経過: 50% (完了率との差 -7 ポイント)',
        '・習慣: 3 件 (今日の分が済んだ物 1 件)',
        '',
        `❓ ${MIXED_QUESTION}`,
      ].join('\n'),
    );
    expect(t.suggestions).toEqual(['#14 できなかった', '今日の予定']);
    expect(t.relatedServices.length).toBeGreaterThan(0);
    expect(t.relatedServices).toEqual(personaOf('owner').services);
    // 返す状態も、渡した状態そのものも、作りたての計画と同じ (同じ物どうしを比べると、その場で書き換えられていても通る)
    expect(t.state).toEqual(mixed());
    expect(s).toEqual(mixed());
  });

  it('期日超過は無いが、完了率が期間の経過より 25 ポイント遅れている計画の返事 (割合が 2 つとも数字で出る・割れないときだけ「—」)', () => {
    const s = mini([{ minutes: 10, done: true, doneOn: TODAY }, { minutes: 20 }, { minutes: 30 }, { minutes: 40 }]);
    savable(s);
    const t = say(s, '今週の振り返り');
    expect(t.text).toBe(
      [
        '📊 今週の振り返り (2026-12-23 時点・数字だけで言います)',
        '・完了 1 / 4 件 (25%)・作業量 (分) では 10%',
        '・直近 7 日の完了: 1 件',
        '・期日を過ぎた未完了: 0 件',
        '・期間の経過: 50% (完了率との差 25 ポイント)',
        '',
        '❓ 期間の 50% が過ぎたのに、完了は 25% です。このペースで期限に間に合うと言える根拠は何ですか？ 根拠が言えないなら、範囲を削るか期限を延ばす (「期限を変える: ○○」) 判断が先です。',
      ].join('\n'),
    );
    expect(t.suggestions).toEqual(['今日の予定', '見直して']);
    // タスクが 0 件なら割れないので「—」(同じ行の綴りが切り替わることの対)
    const empty = say(mini([]), '今週の振り返り');
    expect(empty.text.split('\n')[1]).toBe('・完了 0 / 0 件 (—)・作業量 (分) では —');
  });
});

describe('今週の振り返り: 作業量 (分) の割合', () => {
  it('完了したタスクの分 ÷ 全タスクの分 (件数の割合とは別の数になる)', () => {
    const r = weeklyReview(mini([{ minutes: 45, done: true, doneOn: TODAY }, { minutes: 5 }, { minutes: 5 }, { minutes: 5 }]), TODAY);
    expect(r.donePct).toBe(25);
    expect(r.minutesPct).toBe(75);
    // 完了が 1 件も無ければ 0% (割れるので null ではない)
    expect(weeklyReview(mini([{ minutes: 45 }, { minutes: 5 }]), TODAY).minutesPct).toBe(0);
    // 全部完了なら 100%
    expect(weeklyReview(mini([{ minutes: 45, done: true }, { minutes: 5, done: true }]), TODAY).minutesPct).toBe(100);
  });
});

describe('今週の振り返り: 直近の完了の窓', () => {
  it('今日の完了から 6 日前までを数え、7 日前・明日・日付なしは数えない', () => {
    const one = (doneOn?: string): number => weeklyReview(mini([doneOn === undefined ? { done: true } : { done: true, doneOn }, {}]), TODAY).doneThisWeek;
    expect(REVIEW_WINDOW_DAYS).toBe(7);
    expect(one(TODAY)).toBe(1); // 0 日前 (窓の手前の端)
    expect(one(day(-1))).toBe(1);
    expect(one(day(-6))).toBe(1); // 窓の奥の端
    expect(one(day(-7))).toBe(0);
    expect(one(day(1))).toBe(0); // 未来の日付は数えない
    expect(one()).toBe(0);
    // 日付なしの完了は別の欄に出る
    expect(weeklyReview(mini([{ done: true }, {}]), TODAY).doneUndated).toBe(1);
  });
});

describe('今週の振り返り: 期日を過ぎた未完了', () => {
  it('期日が昨日なら超過・今日ならまだ超過ではない・期日の無いタスクと完了済み・習慣は数えない', () => {
    const s = mini([
      { due: day(-1) }, // #10 超過
      { due: TODAY }, // #11 今日が期日
      { due: day(1) }, // #12
      { due: null }, // #13 期日なし
      { due: day(-5), done: true, doneOn: day(-5) }, // #14 完了済み
      { due: day(-5), repeat: 'daily' }, // #15 習慣
    ]);
    savable(s);
    expect(weeklyReview(s, TODAY).overdue.map((n) => n.id)).toEqual([10]);
    // 翌日になれば、今日が期日だった #11 も超過に入る
    expect(weeklyReview(s, day(1)).overdue.map((n) => n.id)).toEqual([10, 11]);
  });

  it('期日の無いタスクは、今日の綴りが日付でなくても超過に数えない', () => {
    // 期日なし (null) を落とす門は、読める日付の「今日」では外しても答えが変わらない (null と日付の綴りの比較は必ず偽)。
    // 数として読める綴り ('2027') を今日に渡したときだけ、門が無いと null が 0 として比べられて超過に入る。
    // ★ これは「期日なしを超過と言わない」の検査で、読めない今日に対する超過の決め方を仕様として述べる物ではない
    //   (#11 が入ることは、この走査が空でないことの標本)。今日は実際には時計から来るので、画面からこの形は届かない。
    const s = mini([{ due: null }, { due: day(-1) }]);
    const ids = weeklyReview(s, '2027').overdue.map((n) => n.id);
    expect(ids).toContain(11);
    expect(ids).not.toContain(10);
    // 対: 読める今日でも同じ (期日なしは入らず、昨日が期日の 1 件だけ)
    expect(weeklyReview(s, TODAY).overdue.map((n) => n.id)).toEqual([11]);
  });

  it('★ 並びは期日の早い順・同じ期日なら番号の小さい順 (計画に書かれた順ではない)', () => {
    const task = (id: number, due: string): GoalNode => ({ id, parent: 2, kind: 'task', title: `遅れ ${id}`, due, minutes: 30, done: false });
    const base = mini([]);
    const s: CoachState = { ...base, nodes: [...base.nodes, task(14, day(-3)), task(12, day(-10)), task(13, day(-20)), task(11, day(-10)), task(10, day(-3))] };
    savable(s);
    const r = weeklyReview(s, TODAY);
    expect(r.overdue.map((n) => n.id)).toEqual([13, 11, 12, 10, 14]);
    expect(r.overdue.map((n) => n.due)).toEqual([day(-20), day(-10), day(-10), day(-3), day(-3)]);
    // 問いが名指しするのは、いちばん古い期日の 1 件
    expect(r.question).toBe(
      '期日を過ぎた「遅れ 13」(〜2026-12-03) は、やらないと決めたのですか、それとも着手できなかったのですか？ 着手できなかったなら「#13 できなかった」と教えてください。原因を 1 つ聞いて、小さく割って組み直します。',
    );
    // 返事は先頭 3 件の番号と「ほか」を言い、ボタンは先頭の 1 件
    const t = say(s, '今週の振り返り');
    expect(t.text.split('\n')[3]).toBe('・期日を過ぎた未完了: 5 件 (#13・#11・#12 ほか)');
    expect(t.suggestions).toEqual(['#13 できなかった', '今日の予定']);
  });

  it('期日が違えば番号が大きくても先・番号だけが違えば小さい番号が先 (2 件ずつで見る)', () => {
    const task = (id: number, due: string): GoalNode => ({ id, parent: 2, kind: 'task', title: `遅れ ${id}`, due, minutes: 30, done: false });
    const base = mini([]);
    const ids = (nodes: readonly GoalNode[]): number[] => weeklyReview({ ...base, nodes: [...base.nodes, ...nodes] }, TODAY).overdue.map((n) => n.id);
    // 期日だけで決まる (どちらの順で書かれていても、古い期日の #20 が先)
    expect(ids([task(10, day(-2)), task(20, day(-9))])).toEqual([20, 10]);
    expect(ids([task(20, day(-9)), task(10, day(-2))])).toEqual([20, 10]);
    // 同じ期日は番号で決まる
    expect(ids([task(20, day(-2)), task(10, day(-2))])).toEqual([10, 20]);
    expect(ids([task(10, day(-2)), task(20, day(-2))])).toEqual([10, 20]);
    // 3 件: 書かれた順が逆でも同じ答え
    expect(ids([task(30, day(-2)), task(20, day(-2)), task(10, day(-2))])).toEqual([10, 20, 30]);
    expect(ids([task(10, day(-2)), task(20, day(-5)), task(30, day(-9))])).toEqual([30, 20, 10]);
  });
});

describe('今週の振り返り: 期間の経過', () => {
  it('開始から期限までのうち、今日までに過ぎた割合 (四捨五入・0〜100 に収める)', () => {
    const at = (startedOn: string, goalDue: string): number | null => weeklyReview(mini([{}], { startedOn, goalDue }), TODAY).elapsedPct;
    expect(at(day(-100), day(100))).toBe(50);
    expect(at(day(-1), day(2))).toBe(33); // 1 / 3
    expect(at(day(-2), day(1))).toBe(67); // 2 / 3
    expect(at(TODAY, day(10))).toBe(0); // 今日始めた
    expect(at(day(3), day(10))).toBe(0); // 開始がまだ先 (負にしない)
    expect(at(day(-10), TODAY)).toBe(100); // 今日が期限
    expect(at(day(-10), day(-3))).toBe(100); // 期限を過ぎた (100 を超えない)
  });

  it('★ 期間が 0 日以下なら算出しない: 期限が開始日と同じ・開始日より前は null、1 日でも在れば数字', () => {
    const at = (startedOn: string, goalDue: string): number | null => weeklyReview(mini([{}], { startedOn, goalDue }), TODAY).elapsedPct;
    expect(at(day(-5), day(-5))).toBeNull(); // 期間 0 日 (過ぎた日数は 5)
    expect(at(TODAY, TODAY)).toBeNull(); // 期間 0 日 (過ぎた日数も 0)
    expect(at(day(-5), day(-6))).toBeNull(); // 期間 -1 日
    expect(at(day(-5), day(-4))).toBe(100); // 期間 1 日
    expect(at(TODAY, day(1))).toBe(0); // 期間 1 日・今日始めた
  });

  it('ゴールの無い計画でも落ちずに「算出していません」と言う', () => {
    const s: CoachState = { v: 1, phase: 'active', persona: null, answers: {}, startedOn: day(-30), nodes: [], nextId: 1 };
    savable(s);
    const r = weeklyReview(s, TODAY);
    expect(r).toEqual({ total: 0, done: 0, donePct: null, minutesPct: null, doneThisWeek: 0, doneUndated: 0, overdue: [], elapsedPct: null, habits: 0, habitsDoneToday: 0, question: NO_TASKS });
    const t = say(s, '今週の振り返り');
    // 理由の字面までは留めない —— 期限そのものが無い計画に「日付を読めないので」と言うのは原因の取り違えで
    // (読めないのではなく無い)、その文面を仕様にしない。留めるのは「割合を出さず、算出していないと言う」こと。
    const line = t.text.split('\n')[4] ?? '';
    expect(line.startsWith('・期間の経過: ')).toBe(true);
    expect(line.endsWith('算出していません')).toBe(true);
    expect(line.includes('%')).toBe(false);
    expect(t.relatedServices).toEqual([]);
    // 対: ゴールに期限が在れば数字で言う
    expect(say(mini([]), '今週の振り返り').text.split('\n')[4]).toBe('・期間の経過: 50%');
  });

  it('★ 今日の日付が読めなければ算出しない (0% と言わない)', () => {
    const s = mini([{}]);
    // 暦に無い日 (2 月 30 日) を今日として渡す —— 開始からの日数が読めない
    expect(isoDaysBetween(s.startedOn, '2027-02-30')).toBeNull();
    expect(weeklyReview(s, '2027-02-30').elapsedPct).toBeNull();
    expect(say(s, '今週の振り返り', '2027-02-30').text.split('\n')[4]).toBe('・期間の経過: 日付を読めないので算出していません');
    // 対: 同じ計画でも、読める日付なら数字になる
    expect(weeklyReview(s, TODAY).elapsedPct).toBe(50);
  });
});

describe('今週の振り返り: 問いの選び方 (止まっているか)', () => {
  it('★ 未完了が在り、直近に完了が無く、開始から 7 日たっていれば「止めている物」を問う (6 日ではまだ問わない)', () => {
    const q = (startedOn: string): string => weeklyReview(mini([{}, {}], { startedOn }), TODAY).question;
    expect(REVIEW_WINDOW_DAYS).toBe(7);
    expect(q(day(-6))).toBe(ON_TRACK);
    expect(q(day(-7))).toBe(STALLED);
    expect(q(day(-8))).toBe(STALLED);
  });

  it('★ すべて完了している計画には「止めている物」を問わない (未完了が 0 件)', () => {
    // 完了はどれも窓の外 (10 日前・日付なし) で、開始から 30 日。未完了が 1 件でも在れば止まりを問う形。
    const allDone = mini([{ done: true, doneOn: day(-10) }, { done: true }], { startedOn: day(-30) });
    savable(allDone);
    const r = weeklyReview(allDone, TODAY);
    expect([r.total, r.done, r.doneThisWeek]).toEqual([2, 2, 0]);
    expect(r.question).toBe(ON_TRACK);
    // 対: 同じ形で 1 件だけ未完了にすると、止まりを問う
    const oneOpen = mini([{ done: true, doneOn: day(-10) }, {}], { startedOn: day(-30) });
    expect(weeklyReview(oneOpen, TODAY).question).toBe(STALLED);
  });

  it('直近に 1 件でも完了が在れば、止まりは問わない', () => {
    const s = mini([{ done: true, doneOn: day(-6) }, {}], { startedOn: day(-30) });
    expect(weeklyReview(s, TODAY).question).toBe(ON_TRACK);
    expect(weeklyReview(mini([{ done: true, doneOn: day(-7) }, {}], { startedOn: day(-30) }), TODAY).question).toBe(STALLED);
  });
});

describe('今週の振り返り: 習慣', () => {
  it('★ 今日の分が済んだ習慣だけを数える (昨日済ませた物・まだの物は数えない)', () => {
    const s = mini([{ repeat: 'daily', doneOn: TODAY }, { repeat: 'daily', doneOn: day(-1) }, { repeat: 'weekly' }, {}]);
    savable(s);
    const r = weeklyReview(s, TODAY);
    expect([r.habits, r.habitsDoneToday, r.total]).toEqual([3, 1, 1]);
    expect(say(s, '今週の振り返り').text.split('\n')[5]).toBe('・習慣: 3 件 (今日の分が済んだ物 1 件)');
    // 翌日に見れば、今日済ませた物は「今日の分」ではなくなり、どれも済んでいない
    expect(weeklyReview(s, day(1)).habitsDoneToday).toBe(0);
    // 昨日の時点で見れば、昨日済ませた 1 件
    expect(weeklyReview(s, day(-1)).habitsDoneToday).toBe(1);
  });

  it('どれも今日済んでいれば件数と同じ・どれも済んでいなければ 0', () => {
    const all = weeklyReview(mini([{ repeat: 'daily', doneOn: TODAY }, { repeat: 'weekly', doneOn: TODAY }]), TODAY);
    expect([all.habits, all.habitsDoneToday]).toEqual([2, 2]);
    // (数日前に済ませた週次の習慣は入れない —— `mixed()` の注記のとおり、今日の予定と答えが分かれる形)
    const none = weeklyReview(mini([{ repeat: 'weekly' }, { repeat: 'daily', doneOn: day(-3) }]), TODAY);
    expect([none.habits, none.habitsDoneToday]).toEqual([2, 0]);
  });

  it('習慣に数えるのはタスクだけ (段階に繰り返しの印が付いた状態を渡されても数えない)', () => {
    const base = mini([{ repeat: 'daily' }]);
    const stage: GoalNode = { id: 3, parent: 2, kind: 'milestone', title: '段階', due: day(50), minutes: 0, done: false, repeat: 'daily' };
    const r = weeklyReview({ ...base, nodes: [...base.nodes, stage] }, TODAY);
    expect(r.habits).toBe(1);
    // 対: タスクに印を付ければ 2 件になる
    const task: GoalNode = { ...stage, kind: 'task' };
    expect(weeklyReview({ ...base, nodes: [...base.nodes, task] }, TODAY).habits).toBe(2);
  });
});
