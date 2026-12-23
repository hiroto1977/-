/**
 * ゴールコーチ: 「できなかった」の原因の読み・完了の取り消し・割れないときの断り (2026-12-23)。
 *
 * ここで留めるのは **答えそのもの** である —— 文面・ボタン・返す状態を丸ごと比べる。
 * 例外は 2 か所で、どちらもその場に理由を書いた (習慣の案内の一部・すべて完了した計画での「できなかった」):
 * 利用者が従えない案内を、仕様として固定しないため。
 * - 原因の番号は「1」〜「3」を**それだけ**答えたときにだけ番号として読む (文の中の数字は番号ではない)。
 * - 取り消し・できなかったは、対象が無い / タスクでない / 完了していない / 完了済み / 習慣 / 小さすぎる、の
 *   それぞれに別の理由を言い、計画は変えない。
 * - 原因を聞いている途中の保留 (`splitFor`) が割れない物を指していたら、割らずに保留だけ外す。
 *
 * 標本は手で組んだ小さな計画 (保存値として読めることを最初の検査が確かめる)。聞き取りの台本に依らないので、
 * 番号・題・分をそのまま文面に書ける。
 */
import { describe, expect, it } from 'vitest';
import { MIN_SPLIT_MINUTES, coachTurn, dailyPlan, parseSplitCause, personaOf, sanitizeCoachState, splitParts, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';

const TODAY = '2026-12-23';
const STAGE_DUE = '2027-02-07';
/** 割れない大きさ (最小の 2 倍に 1 分足りない) と、ちょうど割れる大きさ。 */
const TOO_SMALL = MIN_SPLIT_MINUTES * 2 - 1;
const JUST_ENOUGH = MIN_SPLIT_MINUTES * 2;

const task = (id: number, title: string, minutes: number): GoalNode => ({ id, parent: 3, kind: 'task', title, due: STAGE_DUE, minutes, done: false });

/** 確定済みの小さな計画: #4 (30分)・#5 (15分)・#6 (割れない)・#7 (ちょうど割れる)。1〜3 は目的・ゴール・段階。 */
function plan(): CoachState {
  return {
    v: 1,
    phase: 'active',
    persona: 'employee',
    answers: { goal: '評価を上げる', why: '自信を持って働く', due: '2027-06-23', hours: '60分', measure: '学んだ時間', blocker: 'なし' },
    startedOn: TODAY,
    nodes: [
      { id: 1, parent: null, kind: 'purpose', title: '自信を持って働く', due: null, minutes: 0, done: false },
      { id: 2, parent: 1, kind: 'goal', title: '評価を上げる', due: '2027-06-23', minutes: 0, done: false },
      { id: 3, parent: 2, kind: 'milestone', title: '現状と期待をそろえる', due: STAGE_DUE, minutes: 0, done: false },
      task(4, '役割と評価の基準を書く', 30),
      task(5, '上司と話す場を決める', 15),
      task(6, 'メモを 1 行書く', TOO_SMALL),
      task(7, '資料を読む', JUST_ENOUGH),
    ],
    nextId: 8,
  };
}

const patched = (s: CoachState, id: number, patch: Partial<GoalNode>): CoachState => ({ ...s, nodes: s.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
/** `keep` 以外のタスクをすべて完了にした計画。 */
const doneExcept = (s: CoachState, keep: number | null): CoachState => ({ ...s, nodes: s.nodes.map((n) => (n.kind === 'task' && n.id !== keep ? { ...n, done: true, doneOn: TODAY } : n)) });
const saved = (s: CoachState): unknown => JSON.parse(JSON.stringify(s));

/** コーチが受けた 1 手 (受けなければ検査を落とす)。 */
function say(state: CoachState, text: string): CoachTurn & { readonly state: CoachState } {
  const t = coachTurn(state, text, TODAY);
  expect(t, text).not.toBeNull();
  expect(t!.state, text).not.toBeNull();
  return t as CoachTurn & { readonly state: CoachState };
}

/** 期待する 1 手 (関連する画面は立場から決まる)。 */
const reply = (state: CoachState, text: string, suggestions: readonly string[]): CoachTurn => ({ state, text, suggestions, relatedServices: personaOf('employee').services });

const notFound = (id: number): string => `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`;
const CAUSE_BUTTONS = ['大きすぎた', '時間が取れなかった', '何から始めるか分からなかった', 'キャンセル'];

describe('標本の計画', () => {
  it('保存値として読め、今日の予定は #4・#5・#6 (60 分に収まる範囲)', () => {
    const s = plan();
    expect(sanitizeCoachState(saved(s))).toEqual(s);
    expect(dailyPlan(s, TODAY).items.map((n) => n.id)).toEqual([4, 5, 6]);
    expect([splitParts(TOO_SMALL), splitParts(JUST_ENOUGH)]).toEqual([null, 2]);
    // reply() は関連する画面を personaOf から引く。ここで字面と突き合わせておく (空でも通る比較にしない)。
    expect(personaOf('employee').services).toEqual(['skills', 'calendar', 'emotions']);
  });
});

describe('原因の読み (parseSplitCause)', () => {
  it('前後の空白 (半角・全角・タブ・改行) は落として読む', () => {
    expect(parseSplitCause(' 1 ')).toBe('large');
    expect(parseSplitCause('\t2\n')).toBe('time');
    expect(parseSplitCause('\u3000３\u3000')).toBe('start');
  });

  it('番号と「番」「.」「、」「。」の間に空白があっても読む', () => {
    expect(parseSplitCause('1 番')).toBe('large');
    expect(parseSplitCause('2 .')).toBe('time');
    expect(parseSplitCause('3\u3000。')).toBe('start');
    expect(parseSplitCause('2 、')).toBe('time');
    expect(parseSplitCause('２、')).toBe('time');
    // 空白なしも同じ
    expect(parseSplitCause('1番')).toBe('large');
  });

  it('★ 番号は、それだけを答えたときにだけ番号として読む (2 桁の数・数字まじりの語は原因ではない)', () => {
    // 標本: 1 桁なら読める
    expect([parseSplitCause('1'), parseSplitCause('2'), parseSplitCause('3')]).toEqual(['large', 'time', 'start']);
    // 後ろに字が続く
    expect(parseSplitCause('10')).toBeNull();
    expect(parseSplitCause('1x')).toBeNull();
    expect(parseSplitCause('3日')).toBeNull();
    // 前に字がある
    expect(parseSplitCause('21')).toBeNull();
    expect(parseSplitCause('x2')).toBeNull();
    expect(parseSplitCause('タスク3')).toBeNull();
  });

  it('★ 文の中に数字が在っても、言葉で言った原因を取る (数字に引きずられない)', () => {
    // 先頭の数字は番号ではない (番号なら「時間」になる)
    expect(parseSplitCause('2時間は多すぎた')).toBe('large');
    // 末尾の数字も番号ではない (番号なら「大きすぎた」になる)
    expect(parseSplitCause('忙しかった。残りは 1')).toBe('time');
    expect(parseSplitCause('大きすぎた。あと 3')).toBe('large');
  });

  it('★ 原因を聞いている途中でも、2 桁の数は原因として飲み込まない (コーチの言い回しではない)', () => {
    const asking: CoachState = { ...plan(), splitFor: 4 };
    expect(coachTurn(asking, '10', TODAY)).toBeNull();
    expect(coachTurn(asking, '21', TODAY)).toBeNull();
    // 標本: 1 桁なら同じ状態で割れる (#4 は 30 分 → 3 つ)
    const split = say(asking, '1');
    expect(split.state.nodes.filter((n) => n.title.startsWith('役割と評価の基準を書く（')).map((n) => [n.id, n.minutes])).toEqual([
      [4, 10],
      [8, 10],
      [9, 10],
    ]);
    expect('splitFor' in split.state).toBe(false);
  });
});

describe('完了の取り消し: 取り消せないときは理由を言い、計画は変えない', () => {
  it('★ 無い番号・タスクでない番号 (ゴール・段階) は「見当たりません」', () => {
    const s = plan();
    for (const id of [999, 2, 3]) {
      expect(say(s, `#${id} 取り消し`), `#${id}`).toStrictEqual(reply(s, notFound(id), ['全体を見せて']));
    }
    // 「完了を取り消して」と言っても同じ (ゴールは完了の印を持つタスクではない)
    expect(say(s, '#2 の完了を取り消して')).toStrictEqual(reply(s, notFound(2), ['全体を見せて']));
  });

  it('★ 完了していないタスクは「完了になっていません」と題を添えて言う', () => {
    const s = plan();
    expect(say(s, '#5 取り消し')).toStrictEqual(reply(s, '#5 「上司と話す場を決める」は完了になっていません。', ['今日の予定', '全体を見せて']));
    // 標本: 完了にした後なら、同じ言葉で取り消せる
    const done = say(s, '#5 完了').state;
    expect(done.nodes.find((n) => n.id === 5)).toEqual({ ...task(5, '上司と話す場を決める', 15), done: true, doneOn: TODAY });
    const undone = say(done, '#5 取り消し');
    expect(undone.state).toStrictEqual(s);
    expect(undone.text.split('\n')[0]).toBe('↩ #5 「上司と話す場を決める」の完了を取り消しました。');
  });
});

describe('できなかった: 対象を決められないとき・割れないとき', () => {
  it('★ 番号が無く、今日の予定に割れる候補が無ければ、番号を聞く (計画は変えない)。聞いたとおりに番号を付ければ先へ進む', () => {
    const ask = 'どのタスクか分かりませんでした。「#番号 できなかった」と教えてください。(番号は「全体を見せて」で分かります)';
    // 今日の枠 (60 分) を習慣 #4 (45 分) が先に使い、未完了の #7 (30 分) は今日の予定に入らない
    const s = plan();
    const crowded: CoachState = {
      ...s,
      nodes: s.nodes.map((n): GoalNode => {
        if (n.id === 4) return { ...n, minutes: 45, repeat: 'daily' };
        if (n.id === 7) return { ...n, minutes: 30 };
        return n.kind === 'task' ? { ...n, done: true, doneOn: TODAY } : n;
      }),
    };
    expect(sanitizeCoachState(saved(crowded))).toEqual(crowded);
    expect(dailyPlan(crowded, TODAY).items.map((n) => n.id)).toEqual([4]);
    expect(say(crowded, 'できなかった')).toStrictEqual(reply(crowded, ask, ['全体を見せて']));
    // 標本: 案内どおりに番号を付ければ、そのタスクの原因を聞く
    expect(say(crowded, '#7 できなかった').state.splitFor).toBe(7);
    // 残っているのは習慣だけ (習慣は割らないので対象に選ばない。番号を付ければ習慣の案内へ進む)
    const habitOnly = patched(doneExcept(plan(), 4), 4, { repeat: 'daily' });
    expect(dailyPlan(habitOnly, TODAY).items.map((n) => n.id)).toEqual([4]);
    expect(say(habitOnly, 'できなかった')).toStrictEqual(reply(habitOnly, ask, ['全体を見せて']));
    expect(say(habitOnly, '#4 できなかった').text.startsWith('#4 は習慣なので割りません。')).toBe(true);
    // 標本: 今日の予定に未完了のタスクが在れば、番号が無くても先頭を対象にする
    expect(say(plan(), 'できなかった').state.splitFor).toBe(4);
  });

  it('すべて完了した計画で「できなかった」と言われても、計画は変えず、保留も作らない', () => {
    // ここでは文面を留めない。この状態で「#番号 できなかった」と促しても、どの番号も「すでに完了しています」になる
    // (同じ状態の「今日の予定」は「未完了のタスクはありません」と答える) —— 行き止まりの案内なので、仕様として固定しない。
    const finished = doneExcept(plan(), null);
    expect(dailyPlan(finished, TODAY).items).toEqual([]);
    const t = say(finished, 'できなかった');
    expect(t.state).toStrictEqual(finished);
    expect(t.text.length).toBeGreaterThan(0);
  });

  it('★ 無い番号・タスクでない番号 (ゴール・段階) は「見当たりません」', () => {
    const s = plan();
    for (const id of [999, 2, 3]) {
      expect(say(s, `#${id} できなかった`), `#${id}`).toStrictEqual(reply(s, notFound(id), ['全体を見せて']));
    }
  });

  it('★ 完了済みのタスクは「すでに完了しています」', () => {
    const done = say(plan(), '#4 完了').state;
    expect(say(done, '#4 できなかった')).toStrictEqual(reply(done, '#4 はすでに完了しています。', ['今日の予定']));
  });

  it('★ 習慣は割らず、外し方 (「#番号 習慣をやめる」) を案内する (計画は変えない)', () => {
    const habit = say(plan(), '#5 習慣にする').state;
    expect(habit.nodes.find((n) => n.id === 5)?.repeat).toBe('daily');
    const t = say(habit, '#5 できなかった');
    // 状態・ボタン・関連する画面は丸ごと比べる。文面は確かめられる部分だけを留める ——
    // 「時間を短くするか」は留めない (コーチにはタスクの分を変える言い方が無く、案内として果たせない)。
    expect({ ...t, text: '' }).toStrictEqual(reply(habit, '', ['全体を見せて']));
    expect(t.text.startsWith('#5 は習慣なので割りません。')).toBe(true);
    expect(t.text).toContain('「#5 習慣をやめる」で外してください。');
    // 標本: 案内した言い方は、そのまま通じる (習慣から外れ、ふつうの未完了のタスクに戻る)
    expect(say(habit, '#5 習慣をやめる').state).toStrictEqual(plan());
  });

  it('★ 最小の 2 倍に満たないタスクは割れないと言い、ちょうど 2 倍なら原因を聞く', () => {
    const s = plan();
    expect(say(s, '#6 できなかった')).toStrictEqual(
      reply(
        s,
        `#6 「メモを 1 行書く」は ${TOO_SMALL} 分で、これ以上は割れません (最小 ${MIN_SPLIT_MINUTES} 分)。割るより、「#6 優先度を上げて」今日の最初に置くか、「見直して」で時間が足りているか確かめてください。`,
        ['今日の予定', '見直して'],
      ),
    );
    expect(say(s, '#7 できなかった')).toStrictEqual(
      reply(
        { ...s, splitFor: 7 },
        `#7 「資料を読む」(${JUST_ENOUGH}分) がうまく進まなかったのですね。\n原因はどれに近いですか？ 番号か言葉で教えてください。(やめるときは「キャンセル」)\n1. 大きすぎた\n2. 時間が取れなかった\n3. 何から始めるか分からなかった`,
        CAUSE_BUTTONS,
      ),
    );
  });

  it('割らないと答えるとき (小さすぎる・習慣・完了済み) は、前の「できなかった」の保留も外す', () => {
    const asking = say(plan(), '#4 できなかった').state;
    expect(asking.splitFor).toBe(4);
    for (const [words, state] of [
      ['#6 できなかった', asking],
      ['#5 できなかった', patched(asking, 5, { repeat: 'weekly' })],
      ['#5 できなかった', patched(asking, 5, { done: true, doneOn: TODAY })],
    ] as const) {
      expect('splitFor' in say(state, words).state, words).toBe(false);
    }
  });
});

describe('原因を聞いている途中の保留が、割れない物を指しているとき', () => {
  const refused = (id: number): string => `#${id} は割れません。「全体を見せて」で確かめてください。`;

  it('★ 小さすぎるタスクを指す保留 (保存値としては読める) は、どの原因を答えても割らず、保留だけ外す', () => {
    const s = plan();
    const asking: CoachState = { ...s, splitFor: 6 };
    expect(sanitizeCoachState(saved(asking))).toEqual(asking);
    for (const cause of ['1', '時間が取れなかった', '何から始めるか分からなかった']) {
      expect(say(asking, cause), cause).toStrictEqual(reply(s, refused(6), ['全体を見せて']));
    }
    // 標本: ちょうど割れる大きさを指す保留なら、同じ答えで 2 つに割れる
    const split = say({ ...s, splitFor: 7 }, '1');
    expect(split.state.nodes.slice(-2)).toEqual([task(7, '資料を読む（1/2）', MIN_SPLIT_MINUTES), task(8, '資料を読む（2/2）', MIN_SPLIT_MINUTES)]);
    expect(split.state.nextId).toBe(9);
  });

  it.each<[string, (s: CoachState) => CoachState, number]>([
    ['無い番号', (s) => s, 999],
    ['完了済みのタスク', (s) => patched(s, 4, { done: true, doneOn: TODAY }), 4],
    ['習慣', (s) => patched(s, 4, { repeat: 'daily' }), 4],
  ])('★ 保留が%sを指す状態 (保存値としては読めない形) を渡されても、割らずに保留だけ外す', (_name, make, id) => {
    const s = make(plan());
    const asking: CoachState = { ...s, splitFor: id };
    expect(sanitizeCoachState(saved(asking))).toBeNull();
    // 標本: 保留を外せば読める (読めない理由は保留の指す先だけ)
    expect(sanitizeCoachState(saved(s))).toEqual(s);
    expect(say(asking, '大きすぎた')).toStrictEqual(reply(s, refused(id), ['全体を見せて']));
    expect(say(asking, '3')).toStrictEqual(reply(s, refused(id), ['全体を見せて']));
  });

  it('★ 保留がタスクでない節点 (分を持つ段階) を指す状態を渡されても、割らずに保留だけ外す', () => {
    // 型の上でだけ組める形 (段階は分を持たない約束)。保存値として読めるかはここでは問わず、コーチの 1 手だけを留める。
    const s = patched(plan(), 3, { minutes: 30 });
    const asking: CoachState = { ...s, splitFor: 3 };
    expect(say(asking, '大きすぎた')).toStrictEqual(reply(s, refused(3), ['全体を見せて']));
    expect(say(asking, '3')).toStrictEqual(reply(s, refused(3), ['全体を見せて']));
    // 標本: 同じ 30 分でも、タスク (#4) を指す保留なら 3 つに割れる (断った理由は「タスクでない」ことだけ)
    expect(say({ ...s, splitFor: 4 }, '大きすぎた').state.nodes.length).toBe(s.nodes.length + 2);
  });
});
