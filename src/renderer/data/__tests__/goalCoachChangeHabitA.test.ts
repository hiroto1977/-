/**
 * ゴールコーチ: 「目標を変える / 期限を変える」の断りと、優先度の上げ下げの返事。
 *
 * 既存の検査 (`goalCoach.test.ts`) は返事を部分一致 (`toContain`) で見ており、
 * **添えるボタン**と**文の細部 (上げ / 下げ・符号)** は誰も留めていなかった。
 * ここでは返事を 1 手まるごと (状態・文・ボタン・関連画面) 値で留める。
 * 例外は例の日付を含む 2 つの文 (読めない期限の断り・書き方の案内) で、
 * 実物に直書きされた例の日付だけは綴りを留めない (`splitAtIsoDate` の注記)。
 *
 * 日付は固定 (`TODAY`)。実物の時計は読まない。
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_DUE_DAYS,
  MAX_PRIORITY,
  coachTurn,
  dailyPlan,
  personaOf,
  sanitizeCoachState,
  type CoachState,
  type CoachTurn,
  type GoalNode,
} from '../goalCoach';
import { addIsoDays } from '../../../shared/isoDate';
import type { ServiceId } from '../../../shared/serviceId';

const TODAY = '2026-12-23';
const GOAL = '月の売上を 100 万円にする';
const DUE = '2027-03-31';
/** 経営者 (1) として聞き取りを終えるまでの発話。障害を書くので、最初の段階の先頭に対処のタスクが入る。 */
const INTERVIEW: readonly string[] = ['目標を決めたい', '1', GOAL, '家族を安心させたいから', DUE, '1時間', '月次売上が 100 万円を超えること', '営業の時間が取れない'];

const say = (s: CoachState, line: string): CoachTurn => {
  const t = coachTurn(s, line, TODAY);
  if (t === null) throw new Error(`コーチが応答しませんでした: ${line}`);
  return t;
};

/** 発話を順に渡した後の状態。 */
function stateAfter(lines: readonly string[]): CoachState {
  let state: CoachState | null = null;
  for (const l of lines) {
    const t = coachTurn(state, l, TODAY);
    if (t === null || t.state === null) throw new Error(`コーチの状態がありません: ${l}`);
    state = t.state;
  }
  if (state === null) throw new Error('発話がありません');
  return state;
}

const reviewState = (): CoachState => stateAfter(INTERVIEW);
const activeState = (): CoachState => stateAfter([...INTERVIEW, '進めて']);
/**
 * 経営者の関連画面 (どの返事にも添える)。期待値を実物の `personaOf` から引くので、
 * 空なら「添え忘れ (= 既定の空)」と見分けが付かない —— 空でないことをここで確かめる。
 */
const related = (): readonly ServiceId[] => {
  const services = personaOf('owner').services;
  if (services.length === 0) throw new Error('経営者の関連画面が空です (添え忘れを見分けられません)');
  return services;
};

const tasksOf = (s: CoachState): GoalNode[] => s.nodes.filter((n) => n.kind === 'task');
const nodeOf = (s: CoachState | null, id: number): GoalNode => {
  const n = s?.nodes.find((x) => x.id === id);
  if (n === undefined) throw new Error(`#${id} がありません`);
  return n;
};
/** 未完了のタスクを 1 つ (並びの i 番目)。 */
const taskAt = (s: CoachState, i: number): GoalNode => {
  const n = tasksOf(s)[i];
  if (n === undefined) throw new Error(`タスク ${i} がありません`);
  return n;
};
/** 状態を `n` 回、同じ発話で進める。 */
const repeatSay = (s: CoachState, line: string, n: number): CoachState => {
  let cur = s;
  for (let i = 0; i < n; i += 1) {
    const next = say(cur, line).state;
    if (next === null) throw new Error(`状態が消えました: ${line}`);
    cur = next;
  }
  return cur;
};

/** 発話を 1 つ渡した後の状態 (状態が消えたら落とす)。 */
const step = (s: CoachState, line: string): CoachState => repeatSay(s, line, 1);

/**
 * 文の中の例の日付 (ISO) を 1 つ取り出し、前後に分ける。
 * 例の日付は実物に**直書き**されており (2026-12-31 / 2027-03-31)、その日を過ぎると
 * 「例のとおりに打つと『すでに過ぎています』と断られる」形になる (実物の側の課題)。
 * 検査はその綴りを仕様として留めず、前後の文と「例が ISO 日付であること」だけを留める。
 */
const splitAtIsoDate = (text: string): { readonly before: string; readonly date: string; readonly after: string } => {
  const m = /\d{4}-\d{2}-\d{2}/.exec(text);
  const date = m?.[0];
  if (m === null || date === undefined) throw new Error(`例の日付がありません: ${text}`);
  return { before: text.slice(0, m.index), date, after: text.slice(m.index + date.length) };
};

const CHANGED_TAIL = '今日の予定では、優先度の高い物が期日より先に並びます。';
/** TODAY (2026-12-23) から 90 日後 / 182 日後 (暦で数えた値。実物と同じ関数で作らない)。 */
const IN_90_DAYS = '2027-03-23';
const IN_182_DAYS = '2027-06-23';

describe('ゴールコーチ: 目標を変える —— 同じ目標は変えずに、次の一手を添える', () => {
  it('いまの目標と同じ文なら、状態を変えずに「同じです」と言い、予定と全体のボタンを添える', () => {
    const s = activeState();
    const t = say(s, `目標を変える: ${GOAL}`);
    expect(t).toEqual({
      state: s,
      text: 'いまの目標と同じです。変えていません。',
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: related(),
    });
    // 対照: 文が 1 字でも違えば作り直す (「同じ」の判定が何でも受けているのではない)。
    const changed = say(s, `目標を変える: ${GOAL}。`);
    expect(changed.state?.answers.goal).toBe(`${GOAL}。`);
    expect(changed.text.startsWith(`🎯 目標を「${GOAL}。」に変えて、期限から逆算し直しました。\n`)).toBe(true);
  });

  it('進行中の計画では、添えた 2 つのボタンはどちらも押せば応える (予定・全体)', () => {
    const s = activeState();
    const offered = say(s, `目標を変える: ${GOAL}`).suggestions;
    expect(offered).toEqual(['今日の予定', '全体を見せて']);
    expect(say(s, '今日の予定').text.startsWith(`📅 ${TODAY} の予定 `)).toBe(true);
    expect(say(s, '全体を見せて').text.startsWith('🌱 家族を安心させたいから\n')).toBe(true);
  });

  it('前後・途中の空白の違いは同じ目標として読む (保存する形に揃えてから比べる)', () => {
    const s = activeState();
    expect(say(s, '目標を変える:   月の売上を   100 万円にする  ').text).toBe('いまの目標と同じです。変えていません。');
  });

  it('目標が未記入の計画 (保存値として読める) は、空でない文 (標本 4 つ) を新しい目標として受け取る', () => {
    const s = activeState();
    const answers = Object.fromEntries(Object.entries(s.answers).filter(([k]) => k !== 'goal'));
    const blank = sanitizeCoachState(JSON.parse(JSON.stringify({ ...s, answers })));
    if (blank === null) throw new Error('目標が未記入の計画を読めませんでした');
    expect(blank.answers.goal).toBeUndefined();
    expect(blank.phase).toBe('active');
    // 「未記入」は空の文として比べる。目印になりやすい英語の一文でも「同じ」と取り違えない。
    for (const value of ['月の売上を 120 万円にする', 'x', 'Stryker was here!', 'undefined']) {
      const t = say(blank, `目標を変える: ${value}`);
      expect(t.state?.answers.goal, value).toBe(value);
      expect(t.state?.nodes.find((n) => n.kind === 'goal')?.title, value).toBe(value);
      expect(t.text.startsWith(`🎯 目標を「${value}」に変えて、期限から逆算し直しました。\n`), value).toBe(true);
    }
  });
});

describe('ゴールコーチ: 期限を変える —— 読めない・受けられない・同じ期限の返事', () => {
  it('日付として読めなければ、読める形を 3 つ、そのまま押せる言い方で添える (状態は変えない)', () => {
    const s = activeState();
    const t = say(s, '期限を変える: そのうち');
    expect(t.state).toBe(s);
    expect(t.suggestions).toEqual(['期限を変える: 3か月後', '期限を変える: 半年後', '期限を変える: 年末']);
    expect(t.relatedServices).toEqual(related());
    // 文は例の日付 (実物に直書き) を除いて留める。
    const { before, date, after } = splitAtIsoDate(t.text);
    expect(before).toBe('期限を日付として読めませんでした。ISO 日付 (');
    expect(after).toBe(')・「3か月後」・「半年後」・「年末」のどれかで教えてください。\n(日付は推測せず、読めたものだけを使います)');
    // 例に出した日付は、この日 (TODAY) に例のとおり打てば期限として受け取られる。
    expect(date).not.toBe(DUE);
    expect(say(s, `期限を変える: ${date}`).state?.answers.due).toBe(date);
  });

  it('添えた 3 つの言い方は、どれを押しても期限として読める (押せないボタンを出さない)', () => {
    const s = activeState();
    const offered = say(s, '期限を変える: そのうち').suggestions;
    expect(offered).toHaveLength(3);
    const dues = offered.map((line) => say(s, line).state?.answers.due);
    expect(dues).toEqual([IN_90_DAYS, IN_182_DAYS, '2026-12-31']);
  });

  it('過ぎた日付は断り、ボタンを 1 つも添えない (状態は変えない)', () => {
    const s = activeState();
    expect(say(s, '期限を変える: 2020-01-01')).toEqual({
      state: s,
      text: '2020-01-01 はすでに過ぎています。これから先の日付で教えてください。',
      suggestions: [],
      relatedServices: related(),
    });
  });

  it('遠すぎる日付も断り、ボタンを 1 つも添えない (上限ちょうどは受ける)', () => {
    const s = activeState();
    const edge = addIsoDays(TODAY, MAX_DUE_DAYS);
    const over = addIsoDays(TODAY, MAX_DUE_DAYS + 1);
    if (edge === null || over === null) throw new Error('日付を作れませんでした');
    expect(say(s, `期限を変える: ${over}`)).toEqual({
      state: s,
      text: `${over} は ${MAX_DUE_DAYS} 日 (約 10 年) より先です。日付の打ち間違いかもしれないので、もう一度教えてください。`,
      suggestions: [],
      relatedServices: related(),
    });
    expect(say(s, `期限を変える: ${edge}`).state?.answers.due).toBe(edge);
  });

  it('いまの期限と同じ日付なら、作り直さずに「同じです」と言い、予定と全体のボタンを添える', () => {
    const s = activeState();
    expect(s.answers.due).toBe(DUE);
    const t = say(s, `期限を変える: ${DUE}`);
    expect(t).toEqual({
      state: s,
      text: 'いまの期限と同じです。変えていません。',
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: related(),
    });
    // 対照: 1 日でも違えば作り直す。
    const moved = say(s, '期限を変える: 2027-04-01');
    expect(moved.state?.answers.due).toBe('2027-04-01');
    expect(moved.text.startsWith('📆 期限を 2027-04-01 に変えて、逆算し直しました。\n')).toBe(true);
  });

  it('同じ期限は、進んだ計画 (完了・優先度) を作り直しで並べ替えない —— 状態はそのまま返す', () => {
    const base = activeState();
    const first = taskAt(base, 0);
    const last = taskAt(base, tasksOf(base).length - 1);
    const s = step(step(base, `#${first.id} 完了`), `#${last.id} 優先度を上げて`);
    // 前提: 計画は実際に進んでいる (完了 1 件・優先度 1 件)。
    expect(nodeOf(s, first.id).done).toBe(true);
    expect(nodeOf(s, last.id).priority).toBe(1);
    const t = say(s, `期限を延ばす: ${DUE}`);
    expect(t.text).toBe('いまの期限と同じです。変えていません。');
    expect(t.state).toBe(s);
  });

  it('相対の言い方でも、読んだ日付がいまの期限と同じなら変えない', () => {
    const base = activeState();
    const s = step(base, '期限を変える: 半年後');
    expect(s.answers.due).toBe(IN_182_DAYS);
    expect(say(s, '期限を変える: 半年後')).toEqual({
      state: s,
      text: 'いまの期限と同じです。変えていません。',
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: related(),
    });
  });
});

describe('ゴールコーチ: 変える内容が無いときの案内', () => {
  it.each(['目標を変えたい', 'ゴールを書き換えたい', '期限を延ばしたい', '期限をずらして'])('「%s」はコロンの後ろの書き方を案内し、押せる例と全体のボタンを添える', (line) => {
    const s = activeState();
    const t = say(s, line);
    expect(t.state).toBe(s);
    expect(t.suggestions).toEqual(['期限を変える: 半年後', '全体を見せて']);
    expect(t.relatedServices).toEqual(related());
    // 文は例の日付 (実物に直書き) を除いて留める。
    const { before, after } = splitAtIsoDate(t.text);
    expect(before).toBe('変える内容をコロンの後ろに書いてください。\n例: 「目標を変える: 月の売上を 120 万円にする」「期限を変える: ');
    expect(after).toBe('」(「半年後」も読めます)');
  });

  it('案内の文に書いた 2 つの例は、この日 (TODAY) に例のとおり打てば目標・期限として受け取られる', () => {
    // 期限をいったん別の日へ動かしておく (例の日付がいまの期限と同じだと「同じです」で終わり、受け取ったかを見分けられない)。
    const s = step(activeState(), '期限を変える: 半年後');
    const guide = say(s, '期限を変えたい').text;
    const { date } = splitAtIsoDate(guide);
    expect(s.answers.due).toBe(IN_182_DAYS);
    expect(date).not.toBe(IN_182_DAYS);
    expect(say(s, `期限を変える: ${date}`).state?.answers.due).toBe(date);
    expect(guide).toContain('「目標を変える: 月の売上を 120 万円にする」');
    expect(say(s, '目標を変える: 月の売上を 120 万円にする').state?.answers.goal).toBe('月の売上を 120 万円にする');
  });

  it('案内に添えた例は、押せばそのまま期限が変わる', () => {
    const s = reviewState();
    const guide = say(s, '期限を変えたい');
    expect(guide.suggestions[0]).toBe('期限を変える: 半年後');
    const t = say(s, guide.suggestions[0] ?? '');
    expect(t.state?.answers.due).toBe(IN_182_DAYS);
    expect(t.state?.phase).toBe('review');
  });
});

describe('ゴールコーチ: 優先度 —— 断るときの返事', () => {
  it('番号が無ければ、番号の付け方と番号の調べ方を言い、全体のボタンを添える', () => {
    const s = activeState();
    for (const line of ['優先度を上げて', '優先度を下げて']) {
      expect(say(s, line), line).toEqual({
        state: s,
        text: '番号を付けて教えてください。例: 「#3 優先度を上げて」(番号は「全体を見せて」で分かります)',
        suggestions: ['全体を見せて'],
        relatedServices: related(),
      });
    }
  });

  it('存在しない番号は「見当たりません」と言い、全体のボタンを添える', () => {
    const s = activeState();
    expect(say(s, '#999 優先度を上げて')).toEqual({
      state: s,
      text: '#999 というタスクは見当たりません。「全体を見せて」で番号を確かめてください。',
      suggestions: ['全体を見せて'],
      relatedServices: related(),
    });
  });

  it('タスクでない番号 (目的・ゴール・段階) の優先度は変えない —— タスクの番号だけを受ける', () => {
    const s = activeState();
    const others = s.nodes.filter((n) => n.kind !== 'task');
    expect(others.map((n) => n.kind)).toEqual(['purpose', 'goal', 'milestone', 'milestone', 'milestone', 'milestone']);
    for (const n of others) {
      for (const line of [`#${n.id} 優先度を上げて`, `#${n.id} 優先度を下げて`]) {
        expect(say(s, line), line).toEqual({
          state: s,
          text: `#${n.id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`,
          suggestions: ['全体を見せて'],
          relatedServices: related(),
        });
      }
    }
    // 対照: 同じ言い方でも、タスクの番号なら優先度が付く。
    const task = taskAt(s, 0);
    expect(nodeOf(say(s, `#${task.id} 優先度を上げて`).state, task.id).priority).toBe(1);
  });

  it('完了したタスクは優先度を変えず、予定のボタンを添える', () => {
    const base = activeState();
    const task = taskAt(base, 0);
    const s = step(base, `#${task.id} 完了`);
    expect(nodeOf(s, task.id).done).toBe(true);
    for (const line of [`#${task.id} 優先度を上げて`, `#${task.id} 優先度を下げて`]) {
      expect(say(s, line), line).toEqual({
        state: s,
        text: `#${task.id} はすでに完了しているので、優先度は変えません。`,
        suggestions: ['今日の予定'],
        relatedServices: related(),
      });
    }
  });

  it('幅の端 (±MAX_PRIORITY) を超える上げ下げは、どちらの端かを言って断り、予定のボタンを添える', () => {
    const base = activeState();
    const task = taskAt(base, 3);
    const top = repeatSay(base, `#${task.id} 優先度を上げて`, MAX_PRIORITY);
    expect(nodeOf(top, task.id).priority).toBe(MAX_PRIORITY);
    expect(say(top, `#${task.id} 優先度を上げて`)).toEqual({
      state: top,
      text: `#${task.id} はすでに最上位です (幅は ±${MAX_PRIORITY})。`,
      suggestions: ['今日の予定'],
      relatedServices: related(),
    });
    const bottom = repeatSay(base, `#${task.id} 優先度を下げて`, MAX_PRIORITY);
    expect(nodeOf(bottom, task.id).priority).toBe(-MAX_PRIORITY);
    expect(say(bottom, `#${task.id} 優先度を下げて`)).toEqual({
      state: bottom,
      text: `#${task.id} はすでに最下位です (幅は ±${MAX_PRIORITY})。`,
      suggestions: ['今日の予定'],
      relatedServices: related(),
    });
    // 対照: 端からでも、内側へ戻す向きは受ける。
    expect(nodeOf(say(top, `#${task.id} 優先度を下げて`).state, task.id).priority).toBe(MAX_PRIORITY - 1);
    expect(nodeOf(say(bottom, `#${task.id} 優先度を上げて`).state, task.id).priority).toBe(-MAX_PRIORITY + 1);
  });
});

describe('ゴールコーチ: 優先度 —— 変えたときの返事は、向きと変えた後の値を正しく言う', () => {
  it('0 から上げると「上げました (+1)」、0 から下げると「下げました (-1)」', () => {
    const s = activeState();
    const task = taskAt(s, 2);
    expect(say(s, `#${task.id} 優先度を上げて`)).toEqual({
      state: { ...s, nodes: s.nodes.map((n) => (n.id === task.id ? { ...n, priority: 1 } : n)) },
      text: `#${task.id} 「${task.title}」の優先度を上げました (+1)。${CHANGED_TAIL}`,
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: related(),
    });
    expect(say(s, `#${task.id} 優先度を下げて`)).toEqual({
      state: { ...s, nodes: s.nodes.map((n) => (n.id === task.id ? { ...n, priority: -1 } : n)) },
      text: `#${task.id} 「${task.title}」の優先度を下げました (-1)。${CHANGED_TAIL}`,
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: related(),
    });
  });

  it('0 に戻ったときは符号を付けずに「(0)」と言う —— 上げて戻っても、下げて戻っても', () => {
    const s = activeState();
    const task = taskAt(s, 2);
    const lowered = step(s, `#${task.id} 優先度を下げて`);
    const upToZero = say(lowered, `#${task.id} 優先度を上げて`);
    expect(upToZero.text).toBe(`#${task.id} 「${task.title}」の優先度を上げました (0)。${CHANGED_TAIL}`);
    expect(upToZero.suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(upToZero.state).toEqual(s);
    expect('priority' in nodeOf(upToZero.state, task.id)).toBe(false);

    const raised = step(s, `#${task.id} 優先度を上げて`);
    const downToZero = say(raised, `#${task.id} 優先度を下げて`);
    expect(downToZero.text).toBe(`#${task.id} 「${task.title}」の優先度を下げました (0)。${CHANGED_TAIL}`);
    expect(downToZero.suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(downToZero.state).toEqual(s);
    expect('priority' in nodeOf(downToZero.state, task.id)).toBe(false);
  });

  it('プラスの側で下げても「+」は残り、マイナスの側で上げても「-」は残る (符号は向きではなく値で決まる)', () => {
    const s = activeState();
    const task = taskAt(s, 2);
    const plus2 = repeatSay(s, `#${task.id} 優先度を上げて`, 2);
    expect(say(plus2, `#${task.id} 優先度を上げて`).text).toBe(`#${task.id} 「${task.title}」の優先度を上げました (+3)。${CHANGED_TAIL}`);
    expect(say(plus2, `#${task.id} 優先度を下げて`).text).toBe(`#${task.id} 「${task.title}」の優先度を下げました (+1)。${CHANGED_TAIL}`);
    const minus2 = repeatSay(s, `#${task.id} 優先度を下げて`, 2);
    expect(say(minus2, `#${task.id} 優先度を下げて`).text).toBe(`#${task.id} 「${task.title}」の優先度を下げました (-3)。${CHANGED_TAIL}`);
    expect(say(minus2, `#${task.id} 優先度を上げて`).text).toBe(`#${task.id} 「${task.title}」の優先度を上げました (-1)。${CHANGED_TAIL}`);
  });

  it('返事の約束どおり、上げたタスクは今日の予定の先頭に来て、先頭のタスクを下げると次のタスクが先頭に来る', () => {
    const s = activeState();
    const head = dailyPlan(s, TODAY).items[0];
    if (head === undefined) throw new Error('今日の予定が空です');
    // 前提: 何も変えていない予定の先頭は並びの最初のタスクで、最後のタスクは先頭ではない。
    const second = taskAt(s, 1);
    const last = taskAt(s, tasksOf(s).length - 1);
    expect(head.id).toBe(taskAt(s, 0).id);
    expect(new Set([head.id, second.id, last.id]).size).toBe(3);
    const up = step(s, `#${last.id} 優先度を上げて`);
    expect(dailyPlan(up, TODAY).items[0]?.id).toBe(last.id);
    const down = step(s, `#${head.id} 優先度を下げて`);
    expect(dailyPlan(down, TODAY).items[0]?.id).toBe(second.id);
  });
});
