/**
 * ゴールコーチ: 習慣にする / やめる の 1 手を、返す物ぜんぶ (状態・文・ボタン・関連する画面) で留める。
 *
 * 既存の検査 (`goalCoach.test.ts` の「習慣 (繰り返しタスク)」) は文の一部と 1 つの欄だけを見ていたので、
 * 断りのときのボタン・習慣にしたときの文の全文・「やめる」が他の習慣に触らないことが測られていなかった。
 * ここでは 1 手ごとに `CoachTurn` を丸ごと比べる (文とボタンは字面で書く —— 利用者が読む・押す物そのものなので)。
 *
 * ★ 仕様として留めていない物 (2026-12-23 の監査で製品側の気になる点として報告した。直すのは製品の側):
 *   - 毎日の習慣に「#4 毎週やる」と言っても「すでに習慣です」とだけ答え、周期は変わらない
 *     (いまの周期も、変え方も言わない)。周期を言い直したときの答えはここでは主張しない。
 */
import { describe, expect, it } from 'vitest';
import { MAX_HABITS, coachTurn, dailyPlan, sanitizeCoachState, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';

const TODAY = '2026-12-23';
const HOW_TO_CHANGE = '周期を変えるときは、「#4 習慣をやめる」で外してから「#4 毎日やる」か「#4 毎週やる」と言ってください。';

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
    // 例の番号は、この計画でそのまま打って通じるタスク
    expect(say(s, '習慣にする')).toEqual({ state: s, text: '番号を付けて教えてください。例: 「#4 習慣にする」「#4 毎週やる」(番号は「全体を見せて」で分かります)', suggestions: ['全体を見せて'], relatedServices: RELATED });
    expect(nodeOf(say(s, '#4 習慣にする').state, 4).repeat).toBe('daily');
    // やめる方は、習慣が在ればその番号・無ければ無いと言う
    expect(say(s, '習慣をやめる')).toEqual({ state: s, text: '習慣にしたタスクはありません。', suggestions: ['全体を見せて'], relatedServices: RELATED });
    const habit = say(s, '#5 毎日やる').state;
    expect(say(habit, '習慣をやめる').text).toBe('番号を付けて教えてください。例: 「#5 習慣をやめる」(番号は「全体を見せて」で分かります)');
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

  it('★ すでに習慣なら、今の周期と変え方を言って何も変えない (周期を言わない「習慣にする」で毎週が毎日に書き換わらない)。出すのは「今日の予定」だけ', () => {
    const s = activeState();
    const weekly = say(s, '#4 毎週やる').state;
    expect(nodeOf(weekly, 4).repeat).toBe('weekly');
    const expected: CoachTurn = { state: weekly, text: `#4 はすでに毎週の習慣です。${HOW_TO_CHANGE}`, suggestions: ['今日の予定'], relatedServices: RELATED };
    // 同じ周期をもう一度・周期を言わない言い方。
    expect(say(weekly, '#4 毎週やる')).toEqual(expected);
    expect(say(weekly, '#4 習慣にする')).toEqual(expected);
    expect(nodeOf(say(weekly, '#4 習慣にする').state, 4).repeat).toBe('weekly');
    const daily = say(s, '#4 毎日やる').state;
    expect(say(daily, '#4 習慣にする').text).toBe(`#4 はすでに毎日の習慣です。${HOW_TO_CHANGE}`);
  });
  it('★ 在る習慣の周期は、発話から読んで変えない (2026-12-23)。別の周期を言われても、今の周期と変え方を答える', () => {
    const s = activeState();
    const weekly = say(s, '#4 毎週やる').state;
    const daily = say(s, '#4 毎日やる').state;
    // 打ち消し・語の中・理由の中の「毎日」で、毎週の習慣を黙って毎日に変えない
    for (const text of ['#4 毎日やる', '#4 を毎日曜にやる習慣にして', '#4 毎週やるのを毎日やるに', '#4 毎日ではなく毎週やる', '#4 習慣にする。毎日はきつい']) {
      expect(say(weekly, text), text).toEqual({ state: weekly, text: `#4 はすでに毎週の習慣です。${HOW_TO_CHANGE}`, suggestions: ['今日の予定'], relatedServices: RELATED });
    }
    // 頼みとも報告とも決まらない話は、いまの様子と、やめる言い方を返す
    for (const text of ['#4 は毎日やるのは無理', '#4 を習慣にしてるけど毎日は無理']) {
      const t = say(weekly, text);
      expect(t.state, text).toEqual(weekly);
      expect(t.text, text).toBe(`まだ何も変えていません。\n#4 「${nodeOf(s, 4).title}」は、いま未完了・毎週の習慣です。習慣をやめるなら「#4 習慣をやめる」と話してください。`);
    }
    for (const text of ['#4 毎週やる', '#4 週1でやる。習慣にする', '#4 毎日やるのはやめて毎週やる', '#4 先延ばししないよう毎週やる']) {
      expect(say(daily, text), text).toEqual({ state: daily, text: `#4 はすでに毎日の習慣です。${HOW_TO_CHANGE}`, suggestions: ['今日の予定'], relatedServices: RELATED });
    }
    // 案内どおりにすれば周期が変わる (外してから、別の周期で習慣にする)
    const off = say(weekly, '#4 習慣をやめる').state;
    expect(nodeOf(off, 4).repeat).toBeUndefined();
    expect(nodeOf(say(off, '#4 毎日やる').state, 4).repeat).toBe('daily');
  });
  it('習慣にするときの周期: 「毎週」を言えば毎週、言わなければ毎日 (両方を言えば毎週)', () => {
    const s = activeState();
    const cycle = (text: string): string | undefined => nodeOf(say(s, text).state, 4).repeat;
    expect(cycle('#4 毎日ではなく毎週やる')).toBe('weekly');
    expect(cycle('#4 毎週ではなく毎日やる')).toBe('weekly');
    expect(cycle('#4 毎日やる')).toBe('daily');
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
    // 「週に1」「週 1」は今までどおり毎週と読まない (「毎日やる 週に1日は休む」を毎週にしない)
    expect(cycle('#4 習慣にする 週に1回')).toBe('daily');
    expect(cycle('#4 習慣にする 週 1')).toBe('daily');
    expect(cycle('#4 毎日やる 週に1日は休む')).toBe('daily');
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
    // 針が的に当たる標本: 「やめる」の語が無ければ習慣にする。「続ける」は、いま習慣でないので決めない
    expect(nodeOf(say(s, '#4 毎週やる').state, 4).repeat).toBe('weekly');
    expect(say(s, '#4 毎週やるのを続ける').state).toEqual(s);
  });

  it('★ 番号を 2 つ言って「…のをやめる」で言い終わる発話は、そう言った番号の習慣だけを外す (先頭の番号のタスクの習慣を外さない)', () => {
    const s = activeState();
    const both = say(say(s, '#5 毎日やる').state, '#6 毎日やる').state;
    for (const [text, off, today] of [
      ['#5 完了。#6 は毎日やるのをやめる', 6, true], ['#5 できた。#6 は毎日やるのをやめたい', 6, true], ['#5 は続ける。#6 は習慣にするのをやめる', 6, false], ['#6 は続けるけど #5 は毎日やるのをやめる', 5, false],
    ] as const) {
      const t = say(both, text);
      expect([5, 6].filter((id) => nodeOf(t.state, id).repeat === undefined), text).toEqual([off]);
      expect(nodeOf(t.state, 5).doneOn, text).toBe(today ? TODAY : undefined);
    }
    // 針が的に当たる標本: 番号が 1 つ (同じ番号を 2 度言っても) なら外す
    expect(nodeOf(say(both, '#6 は毎日やるのをやめる').state, 6).repeat).toBeUndefined();
    expect(nodeOf(say(both, '#6 は、#6 だけは毎日やるのをやめる').state, 6).repeat).toBeUndefined();
    expect(nodeOf(say(both, '#6 は毎日やるのをやめる').state, 5).repeat).toBe('daily');
  });

  it('★ 「やめる」の語で言い終わらなければ、外す頼みとして読まない (理由・題の中の語・打ち消し・先へ続く文)', () => {
    const s = activeState();
    // 習慣でない物は、習慣になる (「しない」「やめ」「やらない」「解除」が文のほかの場所に在るだけ)
    for (const text of ['#4 先延ばししないよう習慣にする', '#4 後回しにしないために習慣にして', '#4 途中でやめないように毎日やる', '無理しない範囲で #4 を毎日やる', '#4 夜更かしをやめるために毎日やる', '#4 毎日やる。言い訳はしない', '#4 を習慣にして、先延ばしをやめたい', '#4 やらないことを決める を習慣にする', '#4 習慣化 (解除はあとで)', '#4 は毎日やる、しないと続かない']) {
      expect(nodeOf(say(s, text).state, 4).repeat, text).toBe('daily');
    }
    // 習慣にしている物は、外れない (すぐ後ろの語が打ち消しでも・文が先へ続いても)
    const daily = say(s, '#4 毎日やる').state;
    for (const text of [
      '#4 妥協しないで毎日やる', '#4 は毎日やる、やめない', '#4 毎日やるのはやめて毎週やる',
    ]) {
      const t = say(daily, text);
      expect(t.text, text).toBe(`#4 はすでに毎日の習慣です。${HOW_TO_CHANGE}`);
      expect(t.state, text).toEqual(daily);
    }
    // 打ち消し・迷い・問いは、習慣の頼みと決めない: 習慣でない物を習慣にせず、習慣の物も外さない
    for (const text of [
      '#4 毎日やるしないと忘れる', '#4 は毎日やるのをやめない', '#4 毎日やるのは止めず続ける', '#4 毎日やるのは辞めません', '#4 を毎日やるのは解除しないで', '#4 毎日やるのは解除しません', '#4 毎日やるのは解除せずに', '#4 毎日やるのは外さない', '#4 毎日やるのは外しません',
      '#4 毎日やるのをやめたくない', '#4 毎日やるのはやめられない', '#4 毎日やるのをやめるつもりはない', '#4 毎日やるのをやめるか迷う', '#4 毎日やるのはしないといけない', '#4 毎日やるのは止めたほうがいい？',
    ]) {
      expect(say(s, text).state, text).toEqual(s);
      const t = say(daily, text);
      expect(t.state, text).toEqual(daily);
      expect(t.text, text).toContain('は、いま未完了・毎日の習慣です。習慣をやめるなら「#4 習慣をやめる」と話してください。');
    }
    // 針が的に当たる標本: すぐ後ろに言って言い終われば外れる (「の」「こと」・助詞・空白・頼む語尾・文末の記号を挟んでも)
    for (const text of [
      '#4 毎日やるのをやめる', '#4 毎日やることはやめる', '#4 毎日やるのもやめる', '#4 毎日やる やめる', '#4 毎日やるやめる', '#4 毎日やるのをやめ', '#4 毎日やるのをやめます', '#4 毎日やるのをやめたい', '#4 毎日やるのをやめて', '#4 毎日やるのをやめよう', '#4 毎日やるのをやめとく', '#4 毎日やるのをやめておく',
      '#4 毎日やるのは止める', '#4 毎日やるのは辞める', '#4 毎日やるのはやらない', '#4 毎日やるのはしない', '#4 毎日やるのは外す', '#4 毎日やるのは外して', '#4 毎日やるのは外します', '#4 毎日やるのは外したい', '#4 毎日やるのは解除', '#4 毎日やるのは解除する', '#4 毎日やるのは解除して', '#4 毎日やるのは解除します', '#4 毎日やるのは解除したい',
      '#4 毎日やるのをやめたいです', '#4 毎日やるのをやめてください', '#4 毎日やるのをやめて下さい', '#4 毎日やるのをやめてほしい', '#4 毎日やるのをやめて欲しい', '#4 毎日やるのは解除お願いします', '#4 毎日やるのは解除お願い', '#4 毎日やるのをやめる。', '#4 毎日やるのをやめる！', '#4 毎日やるのをやめる ',
      '#4 習慣にするのをやめる', '#4 習慣化はやめる', '#4 毎週やるのをやめる', 'いろいろ考えたけれど、これからは #4 を毎日やるのをやめる',
    ]) {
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
