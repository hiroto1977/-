/**
 * ゴールコーチの「自分で疑ってみた点」(`critique`) の前半 —— 数字で測れるか・目的は具体的か・
 * 期限は読めるか・逆算の最短 (7 日) に満たないか —— と、習慣の「今日の分が残っているか」。
 *
 * どの検査も**疑いの一覧を丸ごと**比べる (`toEqual`)。文の一部だけを見ると、重さ (⚠ / 💭) や
 * 文面が変わっても通ってしまう。土台は「どの疑いも出ない状態」(`sound()`) で、そこから 1 か所だけ
 * 変えて、出る疑いがちょうどその 1 つであることを見る。
 *
 * ★ ここで留めていない物 (検査の穴ではなく、製品側の欠陥なので仕様として固定しない):
 *   「延ばして置いた」の知らせは `startedOn` (聞き取りを始めた日) から日数を測るが、木は**作った日**から
 *   逆算する。開始日より後に木を作り直すと食い違う —— 実測 (2026-12-23 · 会話を端から端まで通す):
 *   12-01 に始め、12-20 に「期限を変える: 2026-12-23」→ ゴールの期日は 12-27 に置かれ (4 日先へ延びる)、
 *   コーチは「期限を 2026-12-23 に変えて、逆算し直しました」と言い、見直しは延ばしたことを 1 文も言わない。
 *   下の検査はどれも「開始日 = 木を作った日」の場合だけを見る (その場合の答えは正しい)。
 */
import { describe, expect, it } from 'vitest';
import {
  buildTree,
  coachTurn,
  critique,
  dailyPlan,
  newCoachState,
  type CoachState,
  type Critique,
  type GoalNode,
  type HabitCycle,
} from '../goalCoach';
import { addIsoDays } from '../../../shared/isoDate';

const TODAY = '2026-12-23';
const FAR_DUE = '2027-06-30';

// 文面はここで字面として留める (実物の文と 1 字でも違えば落ちる)。
const NO_NUMBER: Critique = {
  severity: 'warn',
  message: '達成の判断に数字がありません。「いつ・いくつ」で測れないと、達成したのかどうかを後から議論することになります。数字か回数に直してください。',
};
const SHORT_WHY: Critique = {
  severity: 'warn',
  message: '目的が短く、何のためか読み取れません。目的が曖昧だと、忙しくなった週に最初に切り捨てられます。誰の何が変わるのかを具体的に書き直してください。',
};
const UNREADABLE_DUE: Critique = {
  severity: 'warn',
  message: '期限を日付として読めなかったので、仮に 90 日後で逆算しています。実際の期限を ISO 日付 (2026-12-31) か「3か月後」で教えてください。',
};
const HORIZON_EXTENDED: Critique = {
  severity: 'info',
  message: '期限まで 7 日未満だったので、逆算は 7 日に延ばして置いています。本当にその期限が動かせないなら、範囲を削るほうが先です。',
};

/** 今日からの日数を ISO 日付にする (読めなければ検査ごと落とす)。 */
function daysFromToday(n: number): string {
  const d = addIsoDays(TODAY, n);
  if (d === null) throw new Error(`日付を作れませんでした: ${n}`);
  return d;
}

/** 目的とゴールだけの木 (タスクが無いので「時間が足りない」は出ない)。 */
function trunk(goalTitle: string, purposeTitle = '家族を安心させたいから', goalDue: string = FAR_DUE): GoalNode[] {
  return [
    { id: 1, parent: null, kind: 'purpose', title: purposeTitle, due: null, minutes: 0, done: false },
    { id: 2, parent: 1, kind: 'goal', title: goalTitle, due: goalDue, minutes: 0, done: false },
  ];
}

/** どの疑いも出ない状態。ペルソナも障害も無いので、💭 の 2 つ (思い込み・失敗の形) も出ない。 */
function sound(over: Partial<CoachState> = {}, answers: CoachState['answers'] = {}): CoachState {
  return {
    v: 1,
    phase: 'active',
    persona: null,
    answers: {
      goal: '月の売上を伸ばす',
      why: '家族を安心させたいから',
      due: FAR_DUE,
      hours: '60分',
      measure: '月次売上が 100 万円を超えること',
      ...answers,
    },
    startedOn: TODAY,
    nodes: trunk('月の売上を伸ばす'),
    nextId: 3,
    ...over,
  };
}

/**
 * 期限が今日 (= 開始日) から n 日後の状態。木のゴールの期日は、実物の逆算と同じく最短の 7 日へ延ばした日に置く
 * (答えの期限と木を食い違わせない —— 実物の木がそう置かれることは、下の `buildTree` の検査が見る)。
 */
function dueIn(n: number, over: Partial<CoachState> = {}): CoachState {
  const goalDue = daysFromToday(Math.max(7, n));
  return sound({ nodes: trunk('月の売上を伸ばす', '家族を安心させたいから', goalDue), ...over }, { due: daysFromToday(n) });
}

describe('ゴールコーチの見直し: 土台', () => {
  it('数字・目的・期限がそろっていれば、疑いは 1 つも出ない', () => {
    expect(critique(sound(), TODAY)).toEqual([]);
  });

  it('木も答えも無い状態 (会話では作られない) でも投げず、数字と目的の 2 つは ⚠ で挙げる', () => {
    // 期限の 1 文はここでは留めない —— 木が無いのに「仮に 90 日後で逆算しています」と言うのは事実と違う
    // (会話はこの状態で見直しを呼ばない。届くのは手で直した保存値だけ)。期限の文は、木の在る状態で下が留める。
    const got = critique(newCoachState(TODAY), TODAY);
    expect(got.slice(0, 2)).toEqual([NO_NUMBER, SHORT_WHY]);
  });

  it('数字・目的・期限の 3 つが同時に欠けていれば、その順に 3 つとも挙げる', () => {
    const s = sound({}, { measure: 'うまくいくこと', why: '短い', due: 'そのうち' });
    expect(critique(s, TODAY)).toEqual([NO_NUMBER, SHORT_WHY, UNREADABLE_DUE]);
  });

  it('会話の「見直して」は、その 3 つを ⚠ 付きの行でそのまま見せる', () => {
    const s = sound({}, { measure: 'うまくいくこと', why: '短い', due: 'そのうち' });
    const t = coachTurn(s, '見直して', TODAY);
    expect(t).toEqual({
      state: s,
      text: `--- 自分で疑ってみた点 ---\n⚠ ${NO_NUMBER.message}\n⚠ ${SHORT_WHY.message}\n⚠ ${UNREADABLE_DUE.message}`,
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: [],
    });
  });

  it('期限が近いことの知らせは 💭 (知らせ) の行で出る —— ⚠ ではない', () => {
    const t = coachTurn(dueIn(3), '見直して', TODAY);
    expect(t?.text).toBe(`--- 自分で疑ってみた点 ---\n💭 ${HORIZON_EXTENDED.message}`);
  });
});

describe('ゴールコーチの見直し: 数字で測れるか', () => {
  it('達成の判断にもゴールにも数字が無ければ、その 1 つだけを ⚠ で挙げる', () => {
    expect(critique(sound({}, { measure: 'うまくいくこと' }), TODAY)).toEqual([NO_NUMBER]);
  });

  it('達成の判断を答えていなくても同じ (数字が無い)', () => {
    const { measure: dropped, ...rest } = sound().answers;
    expect(dropped).toBe('月次売上が 100 万円を超えること');
    expect(critique({ ...sound(), answers: rest }, TODAY)).toEqual([NO_NUMBER]);
  });

  it('達成の判断に数字が在れば足りる (ゴールの題に数字が無くてもよい)', () => {
    expect(critique(sound({}, { measure: '月に 3 件の契約' }), TODAY)).toEqual([]);
    expect(critique(sound({}, { measure: '月に３件の契約' }), TODAY)).toEqual([]); // 全角の数字
  });

  it('ゴールの題に数字が在れば足りる (達成の判断に数字が無くてもよい)', () => {
    const vague = { measure: 'うまくいくこと' };
    expect(critique(sound({ nodes: trunk('売上を 100 万円にする') }, vague), TODAY)).toEqual([]);
    expect(critique(sound({ nodes: trunk('売上を１００万円にする') }, vague), TODAY)).toEqual([]); // 全角の数字
    // 対照: 同じ答えで、題から数字を抜くと挙がる。
    expect(critique(sound({ nodes: trunk('売上を伸ばす') }, vague), TODAY)).toEqual([NO_NUMBER]);
  });

  it('見るのはゴールの題で、目的の題の数字は数えない', () => {
    const vague = { measure: 'うまくいくこと' };
    // 目的にだけ数字が在る → 測れない。
    expect(critique(sound({ nodes: trunk('売上を伸ばす', '3 年後に独立して家族と暮らす') }, vague), TODAY)).toEqual([NO_NUMBER]);
    // ゴールにだけ数字が在る (目的が木の先頭に在っても、ゴールを探して読む) → 測れる。
    expect(critique(sound({ nodes: trunk('3 年後に独立する', '家族を安心させたいから') }, vague), TODAY)).toEqual([]);
  });

  it('木にゴールが無ければ、達成の判断の数字だけで決める (投げない)', () => {
    const purposeOnly: GoalNode[] = [{ id: 1, parent: null, kind: 'purpose', title: '3 年後に独立して家族と暮らす', due: null, minutes: 0, done: false }];
    expect(critique(sound({ nodes: purposeOnly }, { measure: 'うまくいくこと' }), TODAY)).toEqual([NO_NUMBER]);
    expect(critique(sound({ nodes: purposeOnly }), TODAY)).toEqual([]);
    expect(critique(sound({ nodes: [] }, { measure: 'うまくいくこと' }), TODAY)).toEqual([NO_NUMBER]);
  });
});

describe('ゴールコーチの見直し: 目的は具体的か (8 文字が境目)', () => {
  it('7 文字は短い・8 文字と 9 文字は挙げない', () => {
    expect(critique(sound({}, { why: 'あいうえおかき' }), TODAY)).toEqual([SHORT_WHY]);
    expect(critique(sound({}, { why: 'あいうえおかきく' }), TODAY)).toEqual([]);
    expect(critique(sound({}, { why: 'あいうえおかきくけ' }), TODAY)).toEqual([]);
  });

  it('前後の空白は文字数に数えない (空白で 8 文字に届かせても短い)', () => {
    expect(critique(sound({}, { why: '  あいうえおかき  ' }), TODAY)).toEqual([SHORT_WHY]);
    expect(critique(sound({}, { why: '\u3000あいうえおかき\n' }), TODAY)).toEqual([SHORT_WHY]);
    // 対照: 中身が 8 文字なら、前後に空白が在っても挙げない。
    expect(critique(sound({}, { why: '  あいうえおかきく  ' }), TODAY)).toEqual([]);
  });

  it('目的を答えていなければ短い扱い (空と同じ)', () => {
    const { why: dropped, ...rest } = sound().answers;
    expect(dropped).toBe('家族を安心させたいから');
    expect(critique({ ...sound(), answers: rest }, TODAY)).toEqual([SHORT_WHY]);
    expect(critique(sound({}, { why: '' }), TODAY)).toEqual([SHORT_WHY]);
  });
});

describe('ゴールコーチの見直し: 期限は読めるか', () => {
  it('日付として読めない期限は、仮の 90 日で逆算していることを ⚠ で言う', () => {
    expect(critique(sound({}, { due: 'そのうち' }), TODAY)).toEqual([UNREADABLE_DUE]);
    expect(critique(sound({}, { due: '' }), TODAY)).toEqual([UNREADABLE_DUE]);
  });

  it('期限を答えていなくても同じ', () => {
    const { due: dropped, ...rest } = sound().answers;
    expect(dropped).toBe(FAR_DUE);
    expect(critique({ ...sound(), answers: rest }, TODAY)).toEqual([UNREADABLE_DUE]);
  });

  it('読める期限 (ISO 日付・「3か月後」) には言わない', () => {
    expect(critique(sound({}, { due: FAR_DUE }), TODAY)).toEqual([]);
    expect(critique(sound({}, { due: '3か月後' }), TODAY)).toEqual([]);
  });
});

describe('ゴールコーチの見直し: 逆算の最短 (7 日) に満たない期限 (開始日に木を作った場合)', () => {
  it('期限が 6 日後までは「延ばして置いた」と知らせ、7 日後からは言わない', () => {
    expect(critique(dueIn(0), TODAY)).toEqual([HORIZON_EXTENDED]);
    expect(critique(dueIn(1), TODAY)).toEqual([HORIZON_EXTENDED]);
    expect(critique(dueIn(6), TODAY)).toEqual([HORIZON_EXTENDED]);
    expect(critique(dueIn(7), TODAY)).toEqual([]);
    expect(critique(dueIn(8), TODAY)).toEqual([]);
    expect(critique(dueIn(90), TODAY)).toEqual([]);
  });

  it('開始日に作った木とは合っている: 3 日後の期限で作った木は、ゴールの期日が 7 日後に置かれる', () => {
    const near = daysFromToday(3);
    const built = buildTree({ ...sound({}, { due: near }), nodes: [], nextId: 1 }, TODAY);
    expect(built.nodes.find((n) => n.kind === 'goal')?.due).toBe(daysFromToday(7));
    expect(critique(built, TODAY).filter((c) => c.severity === 'info')).toEqual([HORIZON_EXTENDED]);
    // 対照: 7 日後の期限なら木はそのままで、知らせも出ない。
    const exact = buildTree({ ...sound({}, { due: daysFromToday(7) }), nodes: [], nextId: 1 }, TODAY);
    expect(exact.nodes.find((n) => n.kind === 'goal')?.due).toBe(daysFromToday(7));
    expect(critique(exact, TODAY).filter((c) => c.severity === 'info')).toEqual([]);
  });

  it('開始日が読めなければ、日数を測れないので「延ばした」と断定しない (測れない日数を 0 日と読まない)', () => {
    // 保存値の読み (`sanitizeCoachState`) は読めない開始日を断るので、会話からこの状態には届かない。
    // 留めるのは向きだけ: 測れなかった日数を「7 日未満」の側へ倒して、していない事を言わない。
    expect(critique(dueIn(3, { startedOn: '日付ではない' }), TODAY)).toEqual([]);
    expect(critique(dueIn(200, { startedOn: '日付ではない' }), TODAY)).toEqual([]);
    // 対照: 同じ期限で開始日が読めれば知らせる (上の空は「測れない」ためで、期限が遠いためではない)。
    expect(critique(dueIn(3, { startedOn: TODAY }), TODAY)).toEqual([HORIZON_EXTENDED]);
  });
});

describe('ゴールコーチの習慣: 今日の分が残っているか', () => {
  /** 習慣 1 つだけの状態 (使える時間は既定の 60 分)。 */
  function withHabit(repeat: HabitCycle, doneOn?: string): { state: CoachState; habit: GoalNode } {
    const habit: GoalNode = {
      id: 3,
      parent: 2,
      kind: 'task',
      title: '売上を記録する',
      due: FAR_DUE,
      minutes: 10,
      done: false,
      repeat,
      ...(doneOn === undefined ? {} : { doneOn }),
    };
    return { state: sound({ nodes: [...trunk('月の売上を伸ばす'), habit], nextId: 4 }), habit };
  }
  const NOTHING_TODAY = { items: [], overdue: [], minutes: 0, budget: 60 };

  it('まだ 1 度も済ませていない習慣は、今日の予定に入る', () => {
    const { state, habit } = withHabit('daily');
    expect(dailyPlan(state, TODAY)).toEqual({ items: [habit], overdue: [], minutes: 10, budget: 60 });
  });

  it('毎日の習慣: 今日済ませたら入らず、昨日済ませた分は今日また入る', () => {
    const today = withHabit('daily', TODAY);
    expect(dailyPlan(today.state, TODAY)).toEqual(NOTHING_TODAY);
    const yesterday = withHabit('daily', daysFromToday(-1));
    expect(dailyPlan(yesterday.state, TODAY)).toEqual({ items: [yesterday.habit], overdue: [], minutes: 10, budget: 60 });
  });

  it('毎週の習慣: 6 日前に済ませた分は入らず、7 日前の分は入る', () => {
    const six = withHabit('weekly', daysFromToday(-6));
    expect(dailyPlan(six.state, TODAY)).toEqual(NOTHING_TODAY);
    const seven = withHabit('weekly', daysFromToday(-7));
    expect(dailyPlan(seven.state, TODAY)).toEqual({ items: [seven.habit], overdue: [], minutes: 10, budget: 60 });
  });

  it('済ませた日が読めない習慣は、残っている側へ倒す (予定から黙って消さない)', () => {
    const broken = withHabit('daily', 'きのう');
    expect(dailyPlan(broken.state, TODAY)).toEqual({ items: [broken.habit], overdue: [], minutes: 10, budget: 60 });
    const brokenWeekly = withHabit('weekly', '2026-13-40');
    expect(dailyPlan(brokenWeekly.state, TODAY)).toEqual({ items: [brokenWeekly.habit], overdue: [], minutes: 10, budget: 60 });
    // 対照: 読める日付 (今日) なら予定から外れる —— 上の 2 つは「読めない」ために入っている。
    expect(dailyPlan(withHabit('daily', TODAY).state, TODAY)).toEqual(NOTHING_TODAY);
  });
});
