/**
 * ゴールコーチ: **習慣を足す・済ませた話** (「習慣を追加: 毎日10分読書」「読書を習慣にしたい」「習慣できた」「習慣は何日続いてる？」「今日の分は全部終わった」) (2026-12-29)。
 *
 * 直す前は、「習慣を追加: 毎日10分読書」が 1 度きりのタスクになり、「習慣に読書を追加」は「習慣に読書」という名前のタスクになっていた。
 *
 * - 習慣だと言って、名前も言った頼みだけ、習慣として足す。元の計画のタスクは変えない。
 * - 済ませた話は、どれのことかを決めずに、番号の付いた言い方を返す。何も変えない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, MAX_HABITS, type CoachState, type CoachTurn } from '../goalCoach';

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
const HABIT = talk(PLAN, ['習慣を追加: 毎日10分読書']);
const TWO = talk(HABIT, ['習慣を追加: 毎週掃除']);
const SAY = '「習慣を追加: 毎日10分読書」のように話してください';
/** 足した習慣 1 つだけの [名前, 周期, 時間]。ほかのタスクは変わっていないこと。 */
const added = (line: string, state = PLAN): readonly unknown[] => {
  const next = say(state, line).state;
  expect(next.nodes.slice(0, -1), line).toEqual(state.nodes);
  const node = next.nodes[next.nodes.length - 1];
  return [node?.title, node?.repeat, node?.minutes];
};
const all = (lines: readonly string[], ...want: readonly [string, string, number]): void => {
  for (const line of lines) expect(added(line), line).toEqual(want);
};
const kept = (lines: readonly string[], text: string, state = PLAN): void => {
  for (const line of lines) expect([say(state, line).text, say(state, line).state.nodes], line).toEqual([text, state.nodes]);
};

describe('ゴールコーチ: 習慣を足す・済ませた話', () => {
  it('★ 「習慣を追加: 毎日10分読書」は、毎日の習慣を 1 つ足す', () => {
    expect(say(PLAN, '習慣を追加: 毎日10分読書').text).toBe('🔁 #19 「読書」を毎日の習慣として追加しました (10分)。完了にしても、翌日にまた今日の予定へ戻ります。外すときは「#19 習慣をやめる」。');
    all(['習慣を追加: 毎日10分読書', '習慣を追加して: 10分の読書', '習慣: 読書 10分', '新しい習慣: 毎日10分間読書', '習慣を登録: 読書 (10分)', '習慣を追加: 1日1回10分読書', '習慣を追加: 10分だけ読書'], '読書', 'daily', 10);
    all(['習慣を追加: 毎週30分掃除', '習慣を追加: 週に1回掃除', '習慣を追加: 週1回の掃除'], '掃除', 'weekly', 30);
    all(['習慣を追加: 毎朝散歩'], '毎朝散歩', 'daily', 30);
    all(['習慣を追加: 「日記」', '習慣を追加: 日記'], '日記', 'daily', 30);
    all(['習慣を追加: 毎日5分体操'], '体操', 'daily', 5);
    all(['習慣を追加: 毎日45分体操'], '体操', 'daily', 45);
    // 足した習慣は、案内どおりに外せて、ひとつ前にも戻せる
    expect(say(HABIT, '#19 習慣をやめる').state.nodes.find((n) => n.id === 19)?.repeat).toBeUndefined();
    expect(say(HABIT, '元に戻して').state.nodes).toEqual(PLAN.nodes);
    expect(say(PLAN, '習慣を追加: 毎週掃除').text).toContain('7 日後にまた');
  });

  it('★ 「読書を習慣にしたい」「習慣に読書を追加」も、習慣として足す', () => {
    all(['読書を習慣にしたい', '読書も習慣にしたい', '読書を習慣にして', '読書を習慣にしてください', '読書を習慣にしたいです', '読書することを習慣にしたい', '読書するのを習慣にしたい', '読書を習慣化したい', '読書を毎日の習慣にしたい', '読書を習慣に追加', '読書を習慣に追加してください', '習慣に読書を追加', '習慣として読書を足したい', '習慣に読書を入れて'], '読書', 'daily', 30);
    all(['毎日10分の読書を習慣にして'], '読書', 'daily', 10);
    all(['毎週の掃除を習慣にして'], '掃除', 'weekly', 30);
  });

  it('★ 幅の外の時間は、名前に残して、そう言う', () => {
    for (const [line, title, m] of [['習慣を追加: 毎日60分運動', '60分運動', 60], ['習慣を追加: 運動 4分', '運動 4分', 4], ['習慣を追加: 毎日46分運動', '46分運動', 46]] as const) {
      expect(added(line), line).toEqual([title, 'daily', 30]);
      expect(say(PLAN, line).text, line).toContain(`\n時間は 1 回 5〜45分なので、${m}分は名前に残しました。`);
    }
  });

  it('★ 名前が無い・同じ名前が在る・5 件まで来ているときは、足さない', () => {
    const own = 'いまのタスクを習慣にするなら「#4 毎日やる」です (番号は例です)。';
    kept(['習慣を追加したい', '習慣を増やしたい', '習慣を作りたいです', '新しい習慣を始めたい', '習慣を身につけたい', '習慣を作るには？', '何か習慣を追加して'], `どんな習慣ですか？ ${SAY} (「毎週」も選べます)。${own}`);
    kept(['習慣を追加: 毎日', '習慣を追加: 10分', '習慣を追加: #4', '習慣: 4番', '習慣を追加: これ', '習慣にこれを追加', '習慣に4番を追加', '習慣を追加: 読書。#6 は完了'], `習慣の名前が読めませんでした。${SAY}。`);
    const open = PLAN.nodes.find((n) => n.id === 6)?.title as string;
    kept([`習慣を追加: ${open}`], `同じ名前のタスク #6 が在ります。それを習慣にするなら「#6 毎日やる」と話してください。足していません。`);
    expect(say(PLAN, `習慣を追加: ${open}`).suggestions).toEqual(['#6 毎日やる']);
    // 「…を習慣にして」の名前がいまのタスクのときは、前からの読みのまま、そのタスクを習慣にする
    for (const line of [`${open}を習慣にして`, '数字が合わない所を習慣にして']) expect([say(PLAN, line).state.nodes.length, say(PLAN, line).state.nodes.find((n) => n.id === 6)?.repeat], line).toEqual([PLAN.nodes.length, 'daily']);
    expect(say(PLAN, `習慣を追加: 毎週${open}`).suggestions).toEqual(['#6 毎週やる']);
    kept(['習慣を追加: 毎日20分読書'], '#19 「読書」は、もう毎日の習慣です。', HABIT);
    const full = talk(PLAN, Array.from({ length: MAX_HABITS }, (_, i) => `習慣を追加: 体操その${'あいうえお'[i]}`));
    for (const line of ['習慣を追加: 読書', '習慣を増やしたい']) expect([say(full, line).text.startsWith('習慣は 5 件までです'), say(full, line).state.nodes], line).toEqual([true, full.nodes]);
  });

  it('★ 「習慣できた」には、今回の分が残る習慣を、番号の付いた言い方で返す', () => {
    const t = say(TWO, '習慣できた');
    expect(t.text).toBe('まだ何も変えていません。習慣の、今回の分は 2 件です。済んだ物を、番号で話してください。\n☐ #19 読書 (10分・🔁毎日)\n☐ #20 掃除 (30分・🔁毎週)');
    expect(t.suggestions).toEqual(['#19 と #20 できた', '#19 完了', '#20 完了', '今日の予定']);
    kept(['習慣できた', '今日の習慣終わった', '今日の分の習慣はできました', '習慣は全部やったよ', '習慣を済ませた'], t.text, TWO);
    const one = talk(TWO, ['#19 完了']);
    expect(say(one, '習慣できた').suggestions).toEqual(['#20 完了', '今日の予定']);
    kept(['習慣できた'], '今回の分は、どの習慣ももう済んでいます。', talk(one, ['#20 完了']));
    kept(['習慣できた', '習慣は何日続いてる？'], `習慣にしたタスクはありません。足すときは、${SAY}。`);
  });

  it('★ 「習慣は何日続いてる？」には、最後に済ませた日を答える。「今日の習慣は？」は、習慣の一覧', () => {
    const one = talk(TWO, ['#19 完了']);
    kept(['習慣は何日続いてる？', '習慣は続いていますか？', '習慣の記録を見せて', '習慣はちゃんと続けられてる？', '習慣の継続日数を教えて'], `続いた日数は、記録していません。分かるのは、最後に済ませた日です (今日は ${TODAY})。\n・#19 読書 (毎日): ${TODAY}\n・#20 掃除 (毎週): まだ済ませていません`, one);
    kept(['今日の習慣は？'], say(TWO, '習慣は？').text, TWO);
  });

  it('★ 「今日の分は全部終わった」には、今日の予定の残りを、番号の付いた言い方で返す', () => {
    const t = say(PLAN, '今日の分は全部終わった');
    expect(t.text.startsWith('まだ何も変えていません。今日の予定の残りは 2 件です。済んだ物を、番号で話してください。\n☐ #4 ')).toBe(true);
    expect(t.suggestions).toEqual(['#4 と #5 できた', '#4 完了', '#5 完了', '今日の予定']);
    kept(['今日の分全部終わった', '今日のタスク完了', '今日の予定は全部終わりました', '本日のやることは済んだ', '今日の分はもう片付いた'], t.text);
    expect(say(say(PLAN, '今日の分は全部終わった').state, '#4 と #5 できた').state.nodes.filter((n) => n.done).map((n) => n.id)).toEqual([4, 5]);
    kept(['今日の分は全部終わった'], '今日の予定に、残っているタスクはありません。', talk(PLAN, ['今日は何もしない']));
  });

  it('「追加: 毎日10分読書」は、いままでどおり 1 つのタスクで足し、習慣にする言い方を添える', () => {
    const t = say(PLAN, '追加: 毎日10分読書');
    expect([t.state.nodes[t.state.nodes.length - 1]?.repeat, t.text.split('\n')[1]]).toEqual([undefined, 'くり返すなら「#19 毎日やる」と話すと、習慣になります。']);
    expect(say(t.state, '#19 毎日やる').state.nodes.find((n) => n.id === 19)?.repeat).toBe('daily');
    expect(say(PLAN, '追加: 毎週掃除').text).toContain('「#19 毎週やる」');
    expect(say(PLAN, '追加: 掃除').text).not.toContain('くり返す');
  });

  it('番号の付いた話・指す言葉・問い・確認中は、前からの読みのまま', () => {
    for (const line of ['これを習慣にして', '疲れやすい。運動を習慣にしたい', '忙しいから運動を習慣にしたい']) expect(say(PLAN, line).text, line).toContain('番号を付けて教えてください');
    for (const line of ['#4 を習慣にして', '習慣に#4を追加', 'タスク4を習慣化して']) expect([say(PLAN, line).state.nodes.length, say(PLAN, line).state.nodes.find((n) => n.id === 4)?.repeat], line).toEqual([PLAN.nodes.length, 'daily']);
    for (const line of ['これを習慣にして', 'タスクを習慣にしたい', '習慣にしたい', '運動を習慣にできなかった', '早起きを習慣にするコツは？', '忙しいけど、運動を習慣にしたい', '忙しいから運動を習慣にしたい', '疲れやすい。運動を習慣にしたい', '田中さんが散歩を習慣にしたい', '習慣にこれを追加', '今日の会議は終わった', '田中さんの習慣は続いてる？', '最初のタスクを習慣にして']) {
      expect(coachTurn(PLAN, line, TODAY)?.state?.nodes ?? PLAN.nodes, line).toEqual(PLAN.nodes);
    }
    for (const line of ['習慣を追加: 毎日10分読書', '読書を習慣にしたい', '習慣できた', '今日の分は全部終わった']) expect(say(REVIEW, line).state.nodes, line).toEqual(REVIEW.nodes);
  });
});
