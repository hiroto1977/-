/**
 * ゴールコーチ: **タスクの一覧を尋ねる話** (「何が残ってる？」「終わったタスクは？」「期日を過ぎたタスクは？」「全部終わった？」) (2026-12-28)。
 *
 * 直す前は、進行中はコーチが応えず (計画を知らない係へ回っていた)、計画の確認中は確認の案内だけを返した。
 *
 * - 残り (期日の早い順)・済んだ物・期日を過ぎた未完了を並べる。何も変えない。習慣は、残りに数えず、件数だけ言う。
 * - 12 件より多いときは、12 件まで並べて、残りの数と「全体を見せて」を言う。
 * - 「全部終わった？」には、はい / まだ を先に言う。？ の無い「全部終わった」は報告なので、前からの読みのまま。
 * - 「残りの予算は？」「期限切れの商品は？」「田中さんの残りのタスクは？」「終わった？」は、読まない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string, today = TODAY): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const plan = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null]);
/** 検査の側で数え直す: 済んでいない (習慣でない) タスクを、期日の早い順・番号の順で。 */
const openOf = (s: CoachState): GoalNode[] => s.nodes.filter((n) => n.kind === 'task' && !n.done && n.repeat === undefined).sort((a, b) => String(a.due).localeCompare(String(b.due)) || a.id - b.id);
const line = (n: GoalNode): string => `☐ #${n.id} ${n.title} (${n.minutes}分・〜${String(n.due)})${(n.priority ?? 0) > 0 ? ' ⬆' : (n.priority ?? 0) < 0 ? ' ⬇' : ''}`;
const LEFT = ['何が残ってる？', '何が残っていますか', 'まだ何が残ってる？', '残りは？', '残りのタスクを見せて', '残りのタスクは何？', '未完了のタスクは？', '未完了を教えてください。', '残っているタスクは？', '終わっていないタスクはある？', 'やってないものを見せて', '完了していないタスクは何件ありますか', '残りある？', '未完了のタスクいくつある？'];
const DONE = ['終わったタスクは？', '完了したタスクを見せて', '完了済みは？', '済んだものを教えて', '終わっているタスクはある？', '完了済みのタスクを見せてください', '終わったタスクある？'];
const LATE = ['期日を過ぎたタスクは？', '期限が過ぎているタスクはある？', '遅れているタスクは？', '期限切れは？', '期限切れのタスクを見せて', '締め切りを過ぎたものはありますか', '期限切れある？', '遅れてるタスクは何件ある？'];
const ALL = ['全部終わった？', 'もう全部終わった？', 'すべて完了しましたか', 'ぜんぶ済んだ？'];

describe('ゴールコーチ: タスクの一覧を尋ねる話', () => {
  it('★ 「何が残ってる？」「残りのタスクを見せて」には、残りを期日の早い順に並べる (何も変えない。直す前は、コーチが応えなかった)', () => {
    const s = talk(PLAN, ['#4 完了', '#9 完了', '#6 の優先度を上げて']);
    const open = openOf(s);
    expect(open).toHaveLength(10);
    const text = `残りは 10 件です (期日の早い順)。\n${open.map(line).join('\n')}`;
    expect(text).toContain('☐ #6 数字が合わない所を洗い出す (30分・〜2027-02-08) ⬆');
    for (const l of LEFT) {
      const t = say(s, l);
      expect(t.text, l).toBe(text);
      expect(t.suggestions, l).toEqual(['#5 完了', '今日の予定', '全体を見せて']);
      expect(plan(t.state), l).toBe(plan(s));
    }
    // 出した言い方は、そのまま話すと効く。
    expect(plan(say(s, '#5 完了').state)).not.toBe(plan(s));
  });

  it('★ 「終わったタスクは？」には、済んだ物を並べる (まだ無ければ、そう言う)', () => {
    const s = talk(PLAN, ['#4 完了', '#9 完了']);
    for (const l of DONE) {
      const t = say(s, l);
      expect(t.text, l).toBe('完了したタスクは 2 件です。\n☑ #4 直近 3 か月の売上と費用を一覧にする (2026-12-24)\n☑ #9 効果と手間で並べて 1 つ選ぶ (2026-12-24)');
      expect(t.suggestions, l).toEqual(['今日の予定', '全体を見せて']);
      expect(plan(t.state), l).toBe(plan(s));
      expect(say(PLAN, l).text, l).toBe('完了したタスクは、まだありません。');
    }
    // 習慣は、済んだ物に数えない (その回の分を済ませても)。
    const habit = talk(PLAN, ['#5 毎日やる', '#5 完了', '#4 完了']);
    expect(say(habit, '終わったタスクは？').text).toBe('完了したタスクは 1 件です。\n☑ #4 直近 3 か月の売上と費用を一覧にする (2026-12-24)');
  });

  it('★ 「期日を過ぎたタスクは？」には、過ぎた未完了だけを並べる (無ければ、そう言う。期日の当日は、過ぎていない)', () => {
    const s = talk(PLAN, ['#5 完了']);
    for (const l of LATE) {
      expect(say(s, l).text, l).toBe('期日を過ぎた未完了は、ありません。');
      // 過ぎた物が無いときは、「できなかった」の言い方を出さない。
      expect(say(s, l).suggestions, l).toEqual(['今日の予定', '全体を見せて']);
      expect(say(s, l, '2027-02-08').text, l).toBe('期日を過ぎた未完了は、ありません。');
      const t = say(s, l, '2027-02-09');
      expect(t.text, l).toBe('期日を過ぎた未完了は 2 件です (今日は 2027-02-09)。\n☐ #4 直近 3 か月の売上と費用を一覧にする (40分・〜2027-02-08)\n☐ #6 数字が合わない所を洗い出す (30分・〜2027-02-08)');
      expect(t.suggestions, l).toEqual(['#4 できなかった', '今日の予定', '全体を見せて']);
      expect(plan(t.state), l).toBe(plan(s));
    }
    // 出した言い方は、そのまま話すと効く (できなかった原因を聞く)。
    expect(say(s, '#4 できなかった', '2027-02-09').state.splitFor).toBe(4);
    expect(s.splitFor).toBeUndefined();
  });

  it('★ 「全部終わった？」には、はい / まだ を先に言う', () => {
    const some = talk(PLAN, ['#4 完了', '#9 完了']);
    const ids = openOf(PLAN).map((n) => n.id);
    const all = talk(PLAN, ids.map((id) => `#${id} 完了`));
    for (const l of ALL) {
      expect(say(some, l).text, l).toBe(`まだです。12 件のうち 2 件が完了で、残りは 10 件です (期日の早い順)。\n${openOf(some).map(line).join('\n')}`);
      const t = say(all, l);
      expect(t.text, l).toBe('はい。残りのタスクはありません (12 件すべて完了)。');
      expect(t.suggestions, l).toEqual(['今日の予定', '全体を見せて']);
      expect(plan(t.state), l).toBe(plan(all));
    }
    expect(say(all, '何が残ってる？').text).toBe('残りのタスクはありません (12 件すべて完了)。');
  });

  it('★ 習慣は残りに数えず、件数だけ言う。12 件より多いときは、12 件まで並べて、残りの数を言う', () => {
    const habit = talk(PLAN, ['#5 毎日やる', '#8 毎週やる']);
    const t = say(habit, '残りは？');
    expect(t.text).toBe(`残りは 10 件です (期日の早い順)。ほかに、習慣が 2 件あります。\n${openOf(habit).map(line).join('\n')}`);
    expect(t.text).not.toContain('#5 ');
    const many = talk(PLAN, ['追加: 見積もりを送る', '追加: 請求書を送る']);
    const open = openOf(many);
    expect(open).toHaveLength(14);
    expect(say(many, '残りは？').text).toBe(`残りは 14 件です (期日の早い順)。\n${open.slice(0, 12).map(line).join('\n')}\n…ほか 2 件 (「全体を見せて」で、ぜんぶ見られます)`);
    // ちょうど 12 件は、ぜんぶ並べる。
    expect(say(PLAN, '残りは？').text).toBe(`残りは 12 件です (期日の早い順)。\n${openOf(PLAN).map(line).join('\n')}`);
  });

  it('★ 計画の確認中は、そこで通じる言い方だけを出し、その後の「はい」では確定しない', () => {
    const t = say(REVIEW, '何が残ってる？');
    expect(t.text).toBe(`残りは 12 件です (期日の早い順)。\n${openOf(REVIEW).map(line).join('\n')}`);
    expect(t.suggestions).toEqual(['進めて', '全体を見せて']);
    expect(plan(t.state)).toBe(plan(REVIEW));
    expect(say(t.state, 'はい').state.phase).toBe('review');
    expect(say(t.state, '進めて').state.phase).toBe('active');
    // ？ の無い「全部終わった」は、確認中も、問いとして読まない (確認の案内のまま)。
    const waiting = say(REVIEW, 'これは何の話でしょう').text;
    for (const l of ['全部終わった', 'もう全部済んだ']) expect(say(REVIEW, l).text, l).toBe(waiting);
    expect(say(REVIEW, '全部終わった？').text.startsWith('まだです。12 件のうち 0 件が完了で、残りは 12 件です')).toBe(true);
  });

  it('ほかの物の残り・ほかの人の話・頼み・？ の無い話は、読まない (コーチが応えない)', () => {
    const lines = ['残りの予算は？', '期限切れの商品は？', '田中さんの残りのタスクは？', '終わった？', '残りは', '残りのタスクを減らして', '終わったタスクを消して', '期日を過ぎたタスクがある', '何が残ってるか分からない', '遅れているタスクはあります', '全部終わったら教えて', 'ついでに残りは？', '残りはどうする？', '田中さんの終わったタスクは？', '田中さんの期限切れは？', '完了済みの書類は？', '終わっていないって何？', '完了したって何？', '遅れているって何？', '全部終わりましたかと聞かれた', '仕事は全部終わった？', '残りあります', '期限切れの'];
    for (const l of lines) expect(coachTurn(PLAN, l, TODAY), l).toBeNull();
  });

  it('前からの読みは、そのまま (数だけを尋ねる「残りは何件？」は振り返り・？ の無い「全部終わった」は報告の確かめ)', () => {
    expect(say(PLAN, '残りは何件？').text.startsWith('📊 今週の振り返り')).toBe(true);
    expect(say(PLAN, 'あと何件？').text.startsWith('📊 今週の振り返り')).toBe(true);
    expect(say(PLAN, '全部終わった').text.startsWith('まだ何も変えていません。どのタスクのことかを確かめさせてください。')).toBe(true);
    // 聞き取りの途中は、質問への答えの読み (タスクは、まだ無い)。
    const asking = talk(null, SEED.slice(0, 3));
    expect(say(asking, '何が残ってる？').text.startsWith('残りは')).toBe(false);
  });
});
