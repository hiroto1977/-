/**
 * ゴールコーチ: 習慣にする / やめる の 1 手を、返す物ぜんぶ (状態・文・ボタン・関連する画面) で留める。
 *
 * 既存の検査 (`goalCoach.test.ts` の「習慣 (繰り返しタスク)」) は文の一部と 1 つの欄だけを見ていたので、
 * 断りのときのボタン・習慣にしたときの文の全文・「やめる」が他の習慣に触らないことが測られていなかった。
 * ここでは 1 手ごとに `CoachTurn` を丸ごと比べる (文とボタンは字面で書く —— 利用者が読む・押す物そのものなので)。
 *
 * ★ 仕様として留めていない物 (2026-12-23 の監査で製品側の気になる点として報告した。直すのは製品の側):
 *   - 番号が無いときの例は「#3 習慣にする」だが、#3 はどの立場の計画でも節目で、そのまま打つと
 *     「#3 というタスクは見当たりません」と断られる。だから例の番号は字面で留めない (形だけ見る)。
 *   - 毎日の習慣に「#4 毎週やる」と言っても「すでに習慣です」とだけ答え、周期は変わらない
 *     (いまの周期も、変え方も言わない)。周期を言い直したときの答えはここでは主張しない。
 */
import { describe, expect, it } from 'vitest';
import { MAX_HABITS, coachTurn, dailyPlan, sanitizeCoachState, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';

const TODAY = '2026-12-23';

/** 経営者として聞き取りを終え、計画を確定した状態 (タスクは #4〜#7・#9〜#11・#13〜#15・#17〜#19)。 */
function activeState(): CoachState {
  let state: CoachState | null = null;
  for (const line of ['目標を決めたい', '1', '月の売上を 100 万円にする', '家族を安心させたいから', '2027-03-31', '1時間', '月次売上が 100 万円を超えること', '営業の時間が取れない', '進めて']) {
    const t = coachTurn(state, line, TODAY);
    if (t === null) throw new Error(`コーチが応答しませんでした: ${line}`);
    state = t.state;
  }
  if (state === null) throw new Error('状態がありません');
  return state;
}

function say(state: CoachState, line: string): CoachTurn & { readonly state: CoachState } {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応答しませんでした: ${line}`);
  // どの 1 手の後も、保存して読み戻せる
  expect(sanitizeCoachState(JSON.parse(JSON.stringify(t.state))), line).toEqual(t.state);
  return t as CoachTurn & { readonly state: CoachState };
}

function nodeOf(state: CoachState, id: number): GoalNode {
  const n = state.nodes.find((x) => x.id === id);
  if (n === undefined) throw new Error(`#${id} がありません`);
  return n;
}

/** 1 つのノードだけを書き換えた状態 (期待値を組むため)。 */
const withNode = (state: CoachState, id: number, to: GoalNode): CoachState => ({ ...state, nodes: state.nodes.map((n) => (n.id === id ? to : n)) });

/**
 * 経営者の立場で会話に添える画面 (どの 1 手でも同じ物を添える)。
 * 字面で書く —— 製品の `personaOf('owner').services` から引くと、期待値を検査する相手に作らせることになる。
 */
const RELATED: CoachTurn['relatedServices'] = ['kpi', 'business', 'funding', 'tax-accountant'];

/** その日の予定に並ぶ番号 (並び順のまま)。 */
const planIds = (state: CoachState, day: string): number[] => dailyPlan(state, day).items.map((n) => n.id);

const TITLE_4 = '「営業の時間が取れない」への対処を 1 つ決める';
const TITLE_5 = '直近 3 か月の売上と費用を一覧にする';

describe('習慣の 1 手: 前提 (標本の形)', () => {
  it('計画の #1〜#3 は目的・目標・節目で、#4 と #5 は未完了のタスク', () => {
    const s = activeState();
    expect(s.phase).toBe('active');
    expect([1, 2, 3].map((id) => nodeOf(s, id).kind)).toEqual(['purpose', 'goal', 'milestone']);
    expect(nodeOf(s, 4)).toEqual({ id: 4, parent: 3, kind: 'task', title: TITLE_4, due: '2027-01-17', minutes: 45, done: false });
    expect(nodeOf(s, 5)).toEqual({ id: 5, parent: 3, kind: 'task', title: TITLE_5, due: '2027-01-17', minutes: 40, done: false });
    expect(s.persona).toBe('owner');
    // 何もしていない日の予定は #4 から (使える時間 1 時間に 45 分の #4 だけが収まる)
    expect(planIds(s, TODAY)).toEqual([4]);
  });
});

describe('習慣の 1 手: 番号が読めない・タスクでない', () => {
  it('★ 番号が無ければ、言い方の例を返し「全体を見せて」を出す (にする・やめるのどちらでも・状態はそのまま)', () => {
    const s = activeState();
    // 例の番号は字面で留めない (冒頭の注記: いまの例 #3 は節目で、そのまま打つと断られる)。3 つの言い方を挙げる形だけ見る
    const EXAMPLES = /^番号を付けて教えてください。例: 「#\d+ 習慣にする」「#\d+ 毎週やる」「#\d+ 習慣をやめる」$/u;
    for (const line of ['習慣にする', '習慣をやめる']) {
      const { text, ...rest } = say(s, line);
      expect(rest, line).toEqual({ state: s, suggestions: ['全体を見せて'], relatedServices: RELATED });
      expect(text, line).toMatch(EXAMPLES);
    }
  });

  it('★ 存在しない番号は「見当たりません」と断り、「全体を見せて」を出す', () => {
    const s = activeState();
    const expected: CoachTurn = {
      state: s,
      text: '#999 というタスクは見当たりません。「全体を見せて」で番号を確かめてください。',
      suggestions: ['全体を見せて'],
      relatedServices: RELATED,
    };
    expect(say(s, '#999 習慣にする')).toEqual(expected);
    expect(say(s, '#999 習慣をやめる')).toEqual(expected);
  });

  it('★ 目的・目標・節目の番号は、タスクではないので習慣にしない (やめるも同じ断り)', () => {
    const s = activeState();
    for (const id of [1, 2, 3]) {
      const expected: CoachTurn = {
        state: s,
        text: `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`,
        suggestions: ['全体を見せて'],
        relatedServices: RELATED,
      };
      expect(say(s, `#${id} 習慣にする`), `#${id} にする`).toEqual(expected);
      expect(say(s, `#${id} 習慣をやめる`), `#${id} やめる`).toEqual(expected);
    }
    // 対照: 同じ言い方でも、タスクの番号なら習慣になる (上の断りは番号の種類で決まっている)
    expect(nodeOf(say(s, '#4 習慣にする').state, 4).repeat).toBe('daily');
  });
});

describe('習慣の 1 手: 習慣にする', () => {
  it('★ 毎日の習慣: 文の全文・ボタン・状態 (そのタスクにだけ repeat が付く)', () => {
    const s = activeState();
    const t = say(s, '#4 習慣にする');
    expect(t).toEqual({
      state: withNode(s, 4, { ...nodeOf(s, 4), repeat: 'daily' }),
      text: `🔁 #4 「${TITLE_4}」を毎日の習慣にしました。完了にしても、翌日にまた今日の予定へ戻ります。習慣は目標の達成件数には数えません。外すときは「#4 習慣をやめる」。`,
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: RELATED,
    });
    // 「毎日やる」も同じ答え
    expect(say(s, '#4 毎日やる')).toEqual(t);
  });

  it('★ 毎週の習慣: 「毎週」と「7 日後」を言う (「毎週やる」「週1」のどちらでも)', () => {
    const s = activeState();
    const t = say(s, '#5 毎週やる');
    expect(t).toEqual({
      state: withNode(s, 5, { ...nodeOf(s, 5), repeat: 'weekly' }),
      text: `🔁 #5 「${TITLE_5}」を毎週の習慣にしました。完了にしても、7 日後にまた今日の予定へ戻ります。習慣は目標の達成件数には数えません。外すときは「#5 習慣をやめる」。`,
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: RELATED,
    });
    expect(say(s, '#5 習慣にする 週1')).toEqual(t);
    // 全角の「週１」も同じに読む
    expect(say(s, '＃5 習慣にする 週１')).toEqual(t);
  });

  it('★ 文が言う周期と、状態の周期・予定へ戻る日が合っている', () => {
    const s = activeState();
    const daily = say(s, '#4 習慣にする');
    const weekly = say(s, '#4 毎週やる');
    expect(daily.text).toContain('毎日の習慣にしました。完了にしても、翌日にまた今日の予定へ戻ります。');
    expect(weekly.text).toContain('毎週の習慣にしました。完了にしても、7 日後にまた今日の予定へ戻ります。');
    expect([nodeOf(daily.state, 4).repeat, nodeOf(weekly.state, 4).repeat]).toEqual(['daily', 'weekly']);
    const doneDaily = say(daily.state, '#4 完了').state;
    const doneWeekly = say(weekly.state, '#4 完了').state;
    const has4 = (st: CoachState, day: string): boolean => planIds(st, day).includes(4);
    // 対照: 完了にする前は、どちらも今日の予定に出ている (下の「出ない」は完了にしたから)
    expect([has4(daily.state, TODAY), has4(weekly.state, TODAY)]).toEqual([true, true]);
    // 毎日: 当日は出ず、翌日に戻る
    expect([has4(doneDaily, TODAY), has4(doneDaily, '2026-12-24')]).toEqual([false, true]);
    // 毎週: 6 日後はまだ・7 日後に戻る
    expect([has4(doneWeekly, '2026-12-24'), has4(doneWeekly, '2026-12-29'), has4(doneWeekly, '2026-12-30')]).toEqual([false, false, true]);
  });

  it('★ すでに習慣なら、そう言って何も変えない (周期を言わない「習慣にする」で毎週が毎日に書き換わらない)。出すのは「今日の予定」だけ', () => {
    const s = activeState();
    const weekly = say(s, '#4 毎週やる').state;
    expect(nodeOf(weekly, 4).repeat).toBe('weekly');
    const expected: CoachTurn = { state: weekly, text: '#4 はすでに毎週の習慣です。', suggestions: ['今日の予定'], relatedServices: RELATED };
    // 同じ周期をもう一度・周期を言わない言い方。
    expect(say(weekly, '#4 毎週やる')).toEqual(expected);
    expect(say(weekly, '#4 習慣にする')).toEqual(expected);
    expect(nodeOf(say(weekly, '#4 習慣にする').state, 4).repeat).toBe('weekly');
    const daily = say(s, '#4 毎日やる').state;
    expect(say(daily, '#4 習慣にする').text).toBe('#4 はすでに毎日の習慣です。');
  });

  it('★ 周期を名指しして今と違えば、周期を変えてそう言う (2026-12-23 —— 直す前は「すでに習慣です」とだけ答え、頼みが通らなかった)', () => {
    const s = activeState();
    const title = nodeOf(s, 4).title;
    const weekly = say({ ...s, nodes: s.nodes.map((n) => (n.id === 4 ? { ...n, repeat: 'weekly' as const, doneOn: '2026-12-20' } : n)) }, '#4 毎日やる');
    expect(weekly.text).toBe(`🔁 #4 「${title}」を毎週から毎日の習慣に変えました。`);
    expect(weekly.suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(weekly.relatedServices).toEqual(RELATED);
    // 変わるのは周期だけ (最後に済ませた日は残る)。ほかのノードは 1 つも変わらない
    expect(nodeOf(weekly.state, 4)).toEqual({ ...nodeOf(s, 4), repeat: 'daily', doneOn: '2026-12-20' });
    expect(weekly.state.nodes.filter((n) => n.id !== 4)).toEqual(s.nodes.filter((n) => n.id !== 4));
    const back = say(weekly.state, '#4 週1でやる。習慣にする');
    expect(back.text).toBe(`🔁 #4 「${title}」を毎日から毎週の習慣に変えました。`);
    expect(nodeOf(back.state, 4).repeat).toBe('weekly');
  });

  it('★ 「毎日」と「毎週」の両方を言われたら、どちらにも決めずに聞き返す (習慣にしていない物も、している物も変えない)', () => {
    const s = activeState();
    const ask: CoachTurn = { state: s, text: '毎日と毎週のどちらにするか読めませんでした。「#4 毎日やる」か「#4 毎週やる」で教えてください。', suggestions: ['全体を見せて'], relatedServices: RELATED };
    expect(say(s, '#4 毎日ではなく毎週やる')).toEqual(ask);
    // すでに習慣の物にも、同じ文で聞き返す (状態は変えない)
    const weekly = say(s, '#4 毎週やる').state;
    expect(say(weekly, '#4 毎週やるのを毎日やるに')).toEqual({ ...ask, state: weekly });
  });

  it('★ 打ち消し・やめる話の中の周期は、名指しとして読まない (「毎日は無理」「毎日曜」「毎日やるのはやめて毎週やる」)', () => {
    const s = activeState();
    const weekly = say(s, '#4 毎週やる').state;
    const daily = say(s, '#4 毎日やる').state;
    // 毎週の習慣は、打ち消した「毎日」・語の中の「毎日」では毎日に変わらない
    for (const text of ['#4 を毎日曜にやる習慣にして', '#4 は毎日やるのは無理', '#4 を習慣にしてるけど毎日は無理', '#4 習慣にする。毎日もできないので', '#4 習慣にする。毎日はきつい']) {
      const t = say(weekly, text);
      expect(t.text, text).toBe('#4 はすでに毎週の習慣です。');
      expect(t.state, text).toEqual(weekly);
    }
    // 「A はやめて B」は B への変更 (どちらの向きも)
    expect(nodeOf(say(daily, '#4 毎日やるのはやめて毎週やる').state, 4).repeat).toBe('weekly');
    expect(nodeOf(say(weekly, '#4 毎週やるのはやめて毎日やる').state, 4).repeat).toBe('daily');
    expect(nodeOf(say(weekly, '#4 毎週は無理なので毎日やる').state, 4).repeat).toBe('daily');
    // 針が的に当たる標本: 打ち消しが無ければ周期は変わる
    expect(nodeOf(say(weekly, '#4 毎日やる').state, 4).repeat).toBe('daily');
    expect(nodeOf(say(weekly, '#4 習慣にする。毎日').state, 4).repeat).toBe('daily');
  });

  it('★ 周期は名指しした言葉で決める: 「来週12日」「週10分」の「週1」は毎週と読まない (2026-12-23)', () => {
    const s = activeState();
    const cycle = (text: string): string | undefined => nodeOf(say(s, text).state, 4).repeat;
    expect(cycle('来週12日から #4 毎日やる')).toBe('daily');
    expect(cycle('#4 習慣にする 週10分')).toBe('daily');
    expect(cycle('今週1回やって決める #4 習慣にする')).toBe('daily');
    expect(cycle('先週1回やった #4 を習慣にする')).toBe('daily');
    expect(cycle('翌週1日から #4 習慣にする')).toBe('daily');
    expect(cycle('再来週1日から #4 習慣にする')).toBe('daily');
    expect(cycle('#4 習慣にする 週12回')).toBe('daily');
    expect(cycle('#4 習慣にする')).toBe('daily');
    // 針が的に当たる標本: 名指しすれば毎週になる
    expect(cycle('#4 習慣にする 週1')).toBe('weekly');
    expect(cycle('#4 習慣にする 週に1回')).toBe('weekly');
    expect(cycle('#4 習慣にする 週 1')).toBe('weekly');
    expect(cycle('#4 毎週やる')).toBe('weekly');
    expect(cycle('#4 習慣にする 週１')).toBe('weekly');
  });

  it('★ 習慣にする言い方に「やめる」が続けば、外す頼みとして読む (2026-12-23 —— 直す前は「#4 毎週やるのをやめる」が毎週の習慣にしていた)', () => {
    const s = activeState();
    const title = nodeOf(s, 4).title;
    // 習慣でない物には「習慣ではありません」と答え、習慣にしない
    for (const text of ['#4 毎週やるのをやめる', '#4 毎日やるのは止める', '#4 毎日やるのを辞めたい', '#4 毎週やるのはやらない', '#4 習慣にするのは解除', '#4 毎日やるのを外して', '#4 毎日やるのを外す', '#4 習慣化しない']) {
      const t = say(s, text);
      expect(t.text, text).toBe('#4 は習慣ではありません。');
      expect(t.state, text).toEqual(s);
    }
    // 習慣にしている物は外す
    const weekly = say(s, '#4 毎週やる').state;
    const off = say(weekly, '#4 毎週やるのをやめる');
    expect(off.text).toBe(`🔁 #4 「${title}」を習慣から外し、ふつうのタスク (未完了) に戻しました。`);
    expect(nodeOf(off.state, 4).repeat).toBeUndefined();
    // 針が的に当たる標本: 「やめる」の語が無ければ習慣にする
    expect(nodeOf(say(s, '#4 毎週やるのを続ける').state, 4).repeat).toBe('weekly');
  });

  it('★ 「やめる」「しない」が習慣にする言い方のすぐ後ろに無ければ、外す頼みとして読まない (理由・題の中の語・打ち消し)', () => {
    const s = activeState();
    // 習慣でない物は、習慣になる (「しない」「やめ」「やらない」「解除」が文のほかの場所に在るだけ)
    for (const text of ['#4 先延ばししないよう習慣にする', '#4 後回しにしないために習慣にして', '#4 途中でやめないように毎日やる', '無理しない範囲で #4 を毎日やる', '#4 夜更かしをやめるために毎日やる', '#4 毎日やる。言い訳はしない', '#4 を習慣にして、先延ばしをやめたい', '#4 やらないことを決める を習慣にする', '#4 習慣化 (解除はあとで)']) {
      expect(nodeOf(say(s, text).state, 4).repeat, text).toBe('daily');
    }
    // 習慣にしている物は、外れない (直後の語が打ち消しでも同じ)
    const daily = say(s, '#4 毎日やる').state;
    for (const text of ['#4 妥協しないで毎日やる', '#4 は毎日やる、やめない', '#4 は毎日やるのをやめない', '#4 毎日やるのは止めず続ける', '#4 毎日やるのは辞めません', '#4 を毎日やるのは解除しないで', '#4 毎日やるのは解除しません', '#4 毎日やるのは解除せずに', '#4 毎日やるのは外さない', '#4 毎日やるのは外しません']) {
      const t = say(daily, text);
      expect(t.text, text).toBe('#4 はすでに毎日の習慣です。');
      expect(t.state, text).toEqual(daily);
    }
    // 針が的に当たる標本: すぐ後ろに言えば外れる (「の」「こと」・助詞・空白を挟んでも)
    for (const text of ['#4 毎日やるのをやめる', '#4 毎日やることはやめる', '#4 毎日やるのもやめる', '#4 毎日やる やめる', '#4 毎日やるやめる', '#4 毎日やるのは外して', '#4 毎日やるのは解除して', '#4 習慣にするのをやめる', '#4 習慣にして…は止める'.replace('…は', 'は')]) {
      expect(nodeOf(say(daily, text).state, 4).repeat, text).toBeUndefined();
    }
  });

  it('★ 完了したタスクは習慣にしない。出すのは「全体を見せて」', () => {
    const s = activeState();
    const done = say(s, '#4 完了').state;
    expect(nodeOf(done, 4)).toMatchObject({ done: true, doneOn: TODAY });
    expect(say(done, '#4 習慣にする')).toEqual({
      state: done,
      text: '#4 はすでに完了しています。習慣にするのは未完了のタスクだけです。',
      suggestions: ['全体を見せて'],
      relatedServices: RELATED,
    });
  });

  it('★ 習慣は上限まで。上限ちょうどまでは受け、次の 1 件を理由と外し方つきで断る', () => {
    expect(MAX_HABITS).toBe(5);
    let s = activeState();
    const ids = s.nodes.filter((n) => n.kind === 'task').map((n) => n.id);
    expect(ids.length).toBeGreaterThan(MAX_HABITS);
    // 上限の 1 つ手前まで
    for (const id of ids.slice(0, MAX_HABITS - 1)) s = say(s, `#${id} 習慣にする`).state;
    expect(s.nodes.filter((n) => n.repeat !== undefined).length).toBe(MAX_HABITS - 1);
    // 上限ちょうどの 1 件は受ける
    const lastId = ids[MAX_HABITS - 1]!;
    const full = say(s, `#${lastId} 習慣にする`);
    expect(full.suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(full.state.nodes.filter((n) => n.repeat !== undefined).map((n) => n.id)).toEqual(ids.slice(0, MAX_HABITS));
    // その次は断る (状態はそのまま)
    const overId = ids[MAX_HABITS]!;
    expect(say(full.state, `#${overId} 習慣にする`)).toEqual({
      state: full.state,
      text: '習慣は 5 件までです (毎日の時間を習慣が占めないため)。不要な習慣を「#番号 習慣をやめる」で外してください。',
      suggestions: ['全体を見せて'],
      relatedServices: RELATED,
    });
    // 案内どおり 1 件外せば、断られたタスクを習慣にできる
    const freed = say(full.state, `#${ids[0]!} 習慣をやめる`).state;
    expect(nodeOf(say(freed, `#${overId} 習慣にする`).state, overId).repeat).toBe('daily');
  });
});

describe('習慣の 1 手: 習慣をやめる', () => {
  it('★ 習慣でないタスクは「習慣ではありません」と断り、「全体を見せて」を出す', () => {
    const s = activeState();
    expect(say(s, '#4 習慣をやめる')).toEqual({ state: s, text: '#4 は習慣ではありません。', suggestions: ['全体を見せて'], relatedServices: RELATED });
  });

  it('★ やめると、そのタスクだけが repeat と今日の完了の記録を失い、ふつうの未完了タスクに戻る (他の習慣はそのまま)', () => {
    const s = activeState();
    // #4 は毎日・#5 は毎週の習慣で、どちらも今日の分を完了にしてある
    let habits = say(s, '#4 習慣にする').state;
    habits = say(habits, '#5 毎週やる').state;
    habits = say(habits, '#4 完了').state;
    habits = say(habits, '#5 完了').state;
    expect(nodeOf(habits, 4)).toEqual({ ...nodeOf(s, 4), repeat: 'daily', doneOn: TODAY });
    expect(nodeOf(habits, 5)).toEqual({ ...nodeOf(s, 5), repeat: 'weekly', doneOn: TODAY });

    const off = say(habits, '#4 習慣をやめる');
    expect(off).toEqual({
      // #4 は計画を確定したときの形へ戻る。#5 は repeat も doneOn も残る
      state: withNode(habits, 4, nodeOf(s, 4)),
      text: `🔁 #4 「${TITLE_4}」を習慣から外し、ふつうのタスク (未完了) に戻しました。`,
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: RELATED,
    });
    expect(Object.keys(nodeOf(off.state, 4)).sort()).toEqual(['done', 'due', 'id', 'kind', 'minutes', 'parent', 'title']);
    expect(nodeOf(off.state, 5)).toEqual({ ...nodeOf(s, 5), repeat: 'weekly', doneOn: TODAY });
    // 対照: 外す前は、今日の分が済んだ #4 も #5 も今日の予定に無い
    expect(planIds(habits, TODAY)).toEqual([6, 7]);
    // 外した #4 は今日の予定の先頭へ戻る。#5 が今日の完了の記録を失っていれば、習慣として #4 より先に並ぶ
    expect(planIds(off.state, TODAY)).toEqual([4]);
    // #5 は毎週の習慣のまま: 6 日後はまだ出ず、7 日後に戻る
    expect(planIds(off.state, '2026-12-29')).not.toContain(5);
    expect(planIds(off.state, '2026-12-30')).toEqual([5]);
  });

  it('やめる言い方はどれも同じ答え (「習慣を外す」「習慣にしない」「習慣解除」)', () => {
    const habit = say(activeState(), '#4 習慣にする').state;
    const off = say(habit, '#4 習慣をやめる');
    expect(off.text).toBe(`🔁 #4 「${TITLE_4}」を習慣から外し、ふつうのタスク (未完了) に戻しました。`);
    expect('repeat' in nodeOf(off.state, 4)).toBe(false);
    for (const line of ['#4 習慣を外す', '#4 習慣にしない', '#4 習慣解除']) expect(say(habit, line), line).toEqual(off);
  });
});
