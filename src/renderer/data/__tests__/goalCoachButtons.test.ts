/**
 * ゴールコーチの毎日の記録をボタンで (2026-12-23)。「できた」「できなかった」「取り消し」と原因のボタンが、
 * 番号を打つのと同じに働き、寄り添い・記憶・用事の働きに取られないことを見る。
 */
import { describe, expect, it } from 'vitest';
import { isBriefingCommand } from '../agentBriefing';
import { isGuideCommand } from '../agentGuide';
import { parseMemoryCommand } from '../agentMemory';
import { EMOTION_MARKERS } from '../chatbot';
import { MAX_PLAN_BUTTONS, coachTurn, dailyPlan, isSafeForCoach, newCoachState, sanitizeCoachState, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-23';

/** 押す (または話す)。どのボタンもコーチが受けることを、毎回確かめる。 */
function press(state: CoachState, label: string): CoachTurn & { readonly state: CoachState } {
  expect(isSafeForCoach(label, EMOTION_MARKERS), label).toBe(true);
  expect([parseMemoryCommand(label), isBriefingCommand(label), isGuideCommand(label)], label).toEqual([null, false, false]);
  const t = coachTurn(state, label, TODAY);
  expect(t, label).not.toBeNull();
  // 保存して読み戻しても同じ状態
  expect(sanitizeCoachState(JSON.parse(JSON.stringify(t!.state))), label).toEqual(t!.state);
  return t as CoachTurn & { readonly state: CoachState };
}
function started(hours = '1時間'): CoachTurn & { readonly state: CoachState } {
  let state = newCoachState(TODAY);
  for (const say of ['会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', hours, '1 週間に学んだ時間', 'なし']) state = press(state, say).state;
  return press(state, '進めて');
}
const node = (s: CoachState, id: number) => s.nodes.find((n) => n.id === id)!;
const today = (s: CoachState) => dailyPlan(s, TODAY).items.map((n) => n.id);

describe('予定のボタン', () => {
  it('★ 予定に出たタスクごとに「できた」「できなかった」を出す。計画の確定・今日の予定のどちらでも', () => {
    const t = started();
    const ids = today(t.state);
    expect(ids.length).toBeGreaterThan(1);
    expect(ids.length).toBeLessThanOrEqual(MAX_PLAN_BUTTONS);
    const tasks = ids.flatMap((id) => [`✅ #${id} できた`, `💦 #${id} できなかった`]);
    expect(t.suggestions).toEqual([...tasks, '全体を見せて']);
    expect(press(t.state, '今日の予定').suggestions).toEqual([...tasks, '全体を見せて', '見直して']);
    expect(t.text).toContain('終わったら下の「できた」を押してください');
  });

  it('タスクが多い日は、先頭の数だけに出す', () => {
    const t = started('10時間');
    expect(today(t.state).length).toBeGreaterThan(MAX_PLAN_BUTTONS);
    expect(t.suggestions.filter((c) => c.includes('できた'))).toEqual(today(t.state).slice(0, MAX_PLAN_BUTTONS).map((id) => `✅ #${id} できた`));
    expect(MAX_PLAN_BUTTONS).toBe(3);
  });

  it('★ 「できた」を押すと完了になり、次のタスクのボタンへ替わる', () => {
    const { state } = started();
    const id = today(state)[0]!;
    const done = press(state, `✅ #${id} できた`);
    expect(node(done.state, id)).toMatchObject({ done: true, doneOn: TODAY });
    expect(done.suggestions).not.toContain(`✅ #${id} できた`);
    expect(done.suggestions).toContain(`✅ #${today(done.state)[0]!} できた`);
    expect(done.suggestions.slice(-2)).toEqual([`↩ #${id} 取り消し`, '全体を見せて']);
    // 打つのと同じ答え
    expect(done.state).toEqual(coachTurn(state, `#${id} 完了`, TODAY)!.state);
  });

  it('★ 「できなかった」を押すと原因のボタンが出て、どれを押しても割れる。キャンセルなら元のまま', () => {
    const { state } = started();
    const id = today(state).find((i) => node(state, i).minutes >= 20)!;
    const ask = press(state, `💦 #${id} できなかった`);
    expect(ask.state.splitFor).toBe(id);
    expect(ask.suggestions).toEqual(['大きすぎた', '時間が取れなかった', '何から始めるか分からなかった', 'キャンセル']);
    for (const [i, cause] of ask.suggestions.slice(0, 3).entries()) {
      const split = press(ask.state, cause);
      expect(split.text, cause).toContain(`原因は「${cause}」ですね`);
      expect(split.state, cause).toEqual(coachTurn(ask.state, `${i + 1}`, TODAY)!.state);
      expect(split.state.nodes.length).toBeGreaterThan(state.nodes.length);
    }
    expect(press(ask.state, 'キャンセル').state).toEqual(state);
  });

  it('習慣には「できた」だけを出す (習慣は割らない)', () => {
    const { state } = started();
    const id = today(state)[0]!;
    const habit = press(state, `#${id} 習慣にする`).state;
    const chips = press(habit, '今日の予定').suggestions;
    expect(chips).toContain(`✅ #${id} できた`);
    expect(chips).not.toContain(`💦 #${id} できなかった`);
  });
});

describe('完了の取り消し', () => {
  it('★ 押し間違えた「できた」を戻すと、押す前と同じ状態になる', () => {
    const { state } = started();
    const id = today(state)[0]!;
    const undone = press(press(state, `✅ #${id} できた`).state, `↩ #${id} 取り消し`);
    expect(undone.state).toEqual(state);
    expect(undone.text).toContain('の完了を取り消しました');
    expect(undone.suggestions).toContain(`✅ #${id} できた`);
  });

  it('★ 習慣の今日の分も戻せて、もう一度押せる', () => {
    const { state } = started();
    const id = today(state)[0]!;
    const habit = press(state, `#${id} 習慣にする`).state;
    const done = press(habit, `✅ #${id} できた`);
    expect(done.suggestions).toContain(`↩ #${id} 取り消し`);
    expect(today(done.state)).not.toContain(id);
    expect(press(done.state, `↩ #${id} 取り消し`).state).toEqual(habit);
  });

  it('★ 最後の 1 つを押し間違えても戻せる', () => {
    let state = started().state;
    let last: CoachTurn = started();
    while (today(state).length > 0) {
      last = press(state, `✅ #${today(state)[0]!} できた`);
      state = last.state!;
    }
    expect(last.text).toContain('すべてのタスクが完了しました');
    expect(last.suggestions[0]).toMatch(/^↩ #\d+ 取り消し$/);
    expect(today(press(state, last.suggestions[0]!).state)).toHaveLength(1);
  });

  it('完了していない物・無い番号は、変えずに理由を言う。番号の無い「取り消し」は飲み込まない', () => {
    const { state } = started();
    const id = today(state)[0]!;
    const no = press(state, `#${id} 取り消し`);
    expect([no.state, no.text]).toEqual([state, `#${id} 「${node(state, id).title}」は完了になっていません。`]);
    expect(press(state, '#999 取り消し').text).toContain('見当たりません');
    expect(coachTurn(state, '予約を取り消して', TODAY)).toBeNull();
    // 「完了を取り消して」を完了の報告と読み違えない
    const done = press(state, `#${id} 完了`).state;
    expect(press(done, `#${id} の完了を取り消して`).state).toEqual(state);
  });
});
