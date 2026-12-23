/**
 * ゴールコーチ: 計画の木の描画 (「全体を見せて」) と、習慣の印。
 *
 * 利用者はこの木を見て番号を選び、「#番号 完了」「#番号 優先度を上げて」と話す。
 * だから 1 行の形 —— 印・番号・題・期日・所要の分・習慣と優先度の印 —— を、行ごとの値で留める。
 * 部分一致ではなく行の全文で比べる (印が 1 つ抜けても、余分な字が 1 つ付いても落ちるように)。
 */
import { describe, expect, it } from 'vitest';
import { MAX_PRIORITY, coachTurn, dailyPlan, newCoachState, renderTree, sanitizeCoachState, type CoachState, type GoalNode } from '../goalCoach';

const TODAY = '2026-12-23';

/** 手で組むノード (欄を省いたら、未完了・期日なし・0 分)。 */
function node(id: number, parent: number | null, kind: GoalNode['kind'], title: string, rest: Partial<Omit<GoalNode, 'id' | 'parent' | 'kind' | 'title'>> = {}): GoalNode {
  return { id, parent, kind, title, due: null, minutes: 0, done: false, ...rest };
}

function stateOf(nodes: readonly GoalNode[]): CoachState {
  return { v: 1, phase: 'active', persona: 'employee', answers: {}, startedOn: TODAY, nodes, nextId: nodes.reduce((m, n) => Math.max(m, n.id), 0) + 1 };
}

/** タスク 1 つだけの木を描いた 1 行。 */
function taskLine(rest: Partial<Omit<GoalNode, 'id' | 'parent' | 'kind' | 'title'>>): string {
  return renderTree(stateOf([node(1, null, 'task', '資料を読む', { minutes: 20, ...rest })]));
}

/** 状態を持ち回しながら、発話を順に渡す (どの発話にもコーチが答えること)。 */
function converse(lines: readonly string[], start: CoachState): CoachState {
  let state = start;
  for (const l of lines) {
    const t = coachTurn(state, l, TODAY);
    if (t === null || t.state === null) throw new Error(`コーチが応答しませんでした: ${l}`);
    state = t.state;
  }
  return state;
}

/** 聞き取りを終えて計画を確定した状態 (会社員・既定は毎日 60 分)。 */
function active(hours = '1時間'): CoachState {
  return converse(['会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', hours, '1 週間に学んだ時間', 'なし', '進めて'], newCoachState(TODAY));
}

/** 印の無い未完了タスクの行 (段階の下 = 深さ 3)。木を作ったときの題・期日・分から組む —— 描画の結果を写さない。 */
function plainLine(n: GoalNode): string {
  if (n.due === null) throw new Error(`#${n.id} に期日がありません`);
  return `      ☐ #${n.id} ${n.title} (〜${n.due}) ${n.minutes}分`;
}

/** その番号のタスクの行 (無ければ落とす)。 */
function lineOf(text: string, id: number): string {
  const hit = text.split('\n').filter((l) => l.includes(`#${id} `));
  expect(hit, `#${id} の行`).toHaveLength(1);
  return hit[0]!;
}

const taskOf = (s: CoachState, id: number): GoalNode => {
  const n = s.nodes.find((x) => x.id === id && x.kind === 'task');
  if (n === undefined) throw new Error(`#${id} というタスクがありません`);
  return n;
};

describe('計画の木: 1 行の形', () => {
  it('ノードが 1 つも無ければ、何も書かない (空の文字列)', () => {
    expect(renderTree(stateOf([]))).toBe('');
    // 対照: 1 つ在れば、その 1 行だけを書く
    expect(renderTree(stateOf([node(1, null, 'purpose', '自信を持って働く')]))).toBe('🌱 自信を持って働く');
  });

  it('★ 目的 → ゴール → 段階 → タスクを、親の下に 2 字ずつ下げて 1 行ずつ書く', () => {
    const s = stateOf([
      node(1, null, 'purpose', '自信を持って働く'),
      node(2, 1, 'goal', '評価を上げる', { due: '2027-06-23' }),
      node(3, 2, 'milestone', '現状を測る', { due: '2027-02-07' }),
      node(4, 3, 'task', '強みを書き出す', { due: '2027-02-07', minutes: 30 }),
      node(5, 3, 'task', '上司に聞く', { due: '2027-02-01', minutes: 15, done: true, doneOn: TODAY }),
      node(6, 2, 'milestone', '成果を示す', { due: '2027-06-23' }),
      node(7, 6, 'task', '要点を 3 行にする', { minutes: 45 }),
      node(8, null, 'task', '本を読む', { due: '2027-01-10', minutes: 5 }),
    ]);
    expect(renderTree(s)).toBe(
      [
        '🌱 自信を持って働く',
        '  🎯 評価を上げる (〜2027-06-23)',
        '    🏁 現状を測る (〜2027-02-07)',
        '      ☐ #4 強みを書き出す (〜2027-02-07) 30分',
        '      ☑ #5 上司に聞く (〜2027-02-01) 15分',
        '    🏁 成果を示す (〜2027-06-23)',
        '      ☐ #7 要点を 3 行にする 45分',
        '☐ #8 本を読む (〜2027-01-10) 5分',
      ].join('\n'),
    );
  });

  it('タスクの印は完了で ☑、未完了で ☐ (ほかの欄は同じ)', () => {
    expect(taskLine({ done: false })).toBe('☐ #1 資料を読む 20分');
    expect(taskLine({ done: true })).toBe('☑ #1 資料を読む 20分');
  });

  it('期日は在るときだけ「 (〜日付)」を題の直後に書く (タスク・ゴール・段階のどれでも)', () => {
    expect(taskLine({ due: null })).toBe('☐ #1 資料を読む 20分');
    expect(taskLine({ due: '2027-01-31' })).toBe('☐ #1 資料を読む (〜2027-01-31) 20分');
    expect(renderTree(stateOf([node(1, null, 'goal', '評価を上げる')]))).toBe('🎯 評価を上げる');
    expect(renderTree(stateOf([node(1, null, 'goal', '評価を上げる', { due: '2027-06-23' })]))).toBe('🎯 評価を上げる (〜2027-06-23)');
    expect(renderTree(stateOf([node(1, null, 'milestone', '現状を測る')]))).toBe('🏁 現状を測る');
    expect(renderTree(stateOf([node(1, null, 'milestone', '現状を測る', { due: '2027-02-07' })]))).toBe('🏁 現状を測る (〜2027-02-07)');
  });

  it('所要の分と番号はタスクだけに書く (目的・ゴール・段階には書かない)', () => {
    expect(taskLine({ minutes: 20 })).toBe('☐ #1 資料を読む 20分');
    expect(renderTree(stateOf([node(1, null, 'purpose', '自信を持って働く')]))).toBe('🌱 自信を持って働く');
    expect(renderTree(stateOf([node(1, null, 'goal', '評価を上げる')]))).toBe('🎯 評価を上げる');
    expect(renderTree(stateOf([node(1, null, 'milestone', '現状を測る')]))).toBe('🏁 現状を測る');
  });
});

describe('計画の木: 習慣と優先度の印', () => {
  it('★ 優先度は正なら ⬆、負なら ⬇、0 と無しは印なし (境目の −1 / 0 / +1 と両端)', () => {
    expect(taskLine({})).toBe('☐ #1 資料を読む 20分');
    expect(taskLine({ priority: 0 })).toBe('☐ #1 資料を読む 20分');
    expect(taskLine({ priority: 1 })).toBe('☐ #1 資料を読む 20分 ⬆');
    expect(taskLine({ priority: -1 })).toBe('☐ #1 資料を読む 20分 ⬇');
    expect(taskLine({ priority: MAX_PRIORITY })).toBe('☐ #1 資料を読む 20分 ⬆');
    expect(taskLine({ priority: -MAX_PRIORITY })).toBe('☐ #1 資料を読む 20分 ⬇');
  });

  it('★ 習慣は周期を書く: 毎日は「🔁毎日」、毎週は「🔁毎週」、習慣でなければ書かない', () => {
    expect(taskLine({})).toBe('☐ #1 資料を読む 20分');
    expect(taskLine({ repeat: 'daily' })).toBe('☐ #1 資料を読む 20分 🔁毎日');
    expect(taskLine({ repeat: 'weekly' })).toBe('☐ #1 資料を読む 20分 🔁毎週');
  });

  it('習慣と優先度が両方在れば、習慣の印 → 優先度の印の順に並べる', () => {
    expect(taskLine({ repeat: 'weekly', priority: 2, due: '2027-01-31' })).toBe('☐ #1 資料を読む (〜2027-01-31) 20分 🔁毎週 ⬆');
    expect(taskLine({ repeat: 'daily', priority: -2 })).toBe('☐ #1 資料を読む 20分 🔁毎日 ⬇');
  });

  it('印はタスクのもの: 段階に同じ欄が紛れても書かない (その形は保存値としても読まない)', () => {
    const marked = { due: '2027-02-07', priority: 2, repeat: 'weekly' } as const;
    const onTask = stateOf([node(1, null, 'task', '現状を測る', { ...marked, minutes: 20 })]);
    const onStage = stateOf([node(1, null, 'milestone', '現状を測る', marked)]);
    // 同じ欄でも、タスクなら印が出る (針が当たる標本)
    expect(renderTree(onTask)).toBe('☐ #1 現状を測る (〜2027-02-07) 20分 🔁毎週 ⬆');
    expect(renderTree(onStage)).toBe('🏁 現状を測る (〜2027-02-07)');
    // 段階に優先度・習慣が付いた保存値は読めない物として捨てる。タスクなら読める
    const reread = (s: CoachState): CoachState | null => sanitizeCoachState(JSON.parse(JSON.stringify(s)));
    expect(reread(onStage)).toBeNull();
    expect(reread(onTask)).toEqual(onTask);
    // 対照: 捨てる理由は 2 つの欄そのもの —— 同じ段階でも欄が無ければ読め、どちらか 1 つ在るだけで捨てる
    const stage = (rest: Partial<Pick<GoalNode, 'priority' | 'repeat'>>): CoachState => stateOf([node(1, null, 'milestone', '現状を測る', { due: '2027-02-07', ...rest })]);
    expect(reread(stage({}))).toEqual(stage({}));
    expect(reread(stage({ priority: 2 }))).toBeNull();
    expect(reread(stage({ repeat: 'weekly' }))).toBeNull();
  });
});

describe('会話から見た木', () => {
  it('★ 「全体を見せて」は今の状態の木をそのまま返し、会話で付けた印が行に出る', () => {
    const start = active();
    const tasks = start.nodes.filter((n) => n.kind === 'task');
    const [up, down, weekly, daily, plain] = [tasks[0]!, tasks[1]!, tasks[2]!, tasks[3]!, tasks[4]!];
    const s = converse(
      [`#${up.id} 優先度を上げて`, `#${down.id} 優先度を下げて`, `#${weekly.id} 毎週やる`, `#${daily.id} 習慣にする`, `#${daily.id} 優先度を上げて`, `#${up.id} 完了`],
      start,
    );
    const t = coachTurn(s, '全体を見せて', TODAY);
    expect(t?.text).toBe(renderTree(s));
    expect(t?.suggestions).toEqual(['今日の予定', '見直して']);
    const text = t?.text ?? '';
    // タスクは段階の下 (深さ 3) に在る。題・期日・分は木を作ったときのまま
    expect(lineOf(text, up.id)).toBe(`${plainLine(up).replace('☐', '☑')} ⬆`);
    expect(lineOf(text, down.id)).toBe(`${plainLine(down)} ⬇`);
    expect(lineOf(text, weekly.id)).toBe(`${plainLine(weekly)} 🔁毎週`);
    expect(lineOf(text, daily.id)).toBe(`${plainLine(daily)} 🔁毎日 ⬆`);
    expect(lineOf(text, plain.id)).toBe(plainLine(plain));
    // 木の 1 行目のタスクは字面でも留める (会社員の計画の最初の一手)
    expect(plainLine(up)).toBe('      ☐ #4 今期の自分の役割と評価の基準を書く (〜2027-02-07) 30分');
    // 先頭の 2 行は目的とゴール (聞き取りで打った答えそのもの。目的に期日は無く、ゴールの期日は「半年後」)
    expect(text.split('\n').slice(0, 2)).toEqual(['🌱 自信を持って働けるようになる', '  🎯 評価を上げる (〜2027-06-23)']);
  });

  it('優先度を上げてから下げて 0 に戻すと、印は消える (下げてから上げても同じ)', () => {
    const start = active();
    const first = start.nodes.find((n) => n.kind === 'task')!;
    const id = first.id;
    const plain = plainLine(first);
    expect(lineOf(renderTree(start), id)).toBe(plain);
    const up = converse([`#${id} 優先度を上げて`], start);
    expect(lineOf(renderTree(up), id)).toBe(`${plain} ⬆`);
    expect(lineOf(renderTree(converse([`#${id} 優先度を下げて`], up)), id)).toBe(plain);
    const down = converse([`#${id} 優先度を下げて`], start);
    expect(lineOf(renderTree(down), id)).toBe(`${plain} ⬇`);
    expect(lineOf(renderTree(converse([`#${id} 優先度を上げて`], down)), id)).toBe(plain);
  });

  it('習慣をやめると周期の印が消え、ふつうのタスクの行に戻る', () => {
    const start = active();
    const first = start.nodes.find((n) => n.kind === 'task')!;
    const id = first.id;
    const plain = plainLine(first);
    expect(lineOf(renderTree(start), id)).toBe(plain);
    const habit = converse([`#${id} 毎週やる`], start);
    expect(lineOf(renderTree(habit), id)).toBe(`${plain} 🔁毎週`);
    expect(lineOf(renderTree(converse([`#${id} 習慣をやめる`], habit)), id)).toBe(plain);
  });
});

describe('今日の予定: 習慣は期日の代わりに周期を書く', () => {
  it('★ 毎日の習慣は「🔁毎日」、毎週の習慣は「🔁毎週」、ふつうのタスクは期日', () => {
    const start = active('2時間');
    const tasks = start.nodes.filter((n) => n.kind === 'task');
    // 先の段階のタスクを習慣にする (習慣は今日が期日として、期日が先のタスクより前に予定へ入る)
    const [first, weekly, daily] = [tasks[0]!, tasks[tasks.length - 1]!, tasks[tasks.length - 2]!];
    expect(dailyPlan(start, TODAY).budget).toBe(120);
    const s = converse([`#${weekly.id} 毎週やる`, `#${daily.id} 習慣にする`], start);
    expect(dailyPlan(s, TODAY).items.slice(0, 3).map((n) => n.id)).toEqual([daily.id, weekly.id, first.id]);
    const text = coachTurn(s, '今日の予定', TODAY)?.text ?? '';
    expect(lineOf(text, daily.id)).toBe(`☐ #${daily.id} ${taskOf(s, daily.id).title} (${daily.minutes}分・🔁毎日)`);
    expect(lineOf(text, weekly.id)).toBe(`☐ #${weekly.id} ${taskOf(s, weekly.id).title} (${weekly.minutes}分・🔁毎週)`);
    // ふつうのタスクは字面で留める (期日が無い枝の「期日なし」と取り違えないよう、期日は式で埋めない)
    expect(lineOf(text, first.id)).toBe('☐ #4 今期の自分の役割と評価の基準を書く (30分・〜2027-02-07)');
  });
});
