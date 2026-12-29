/**
 * ゴールコーチ: **休む・やめたい・戻ってきたという話** (「今日はここまで」「明日は休む」「毎日1時間は無理」「目標をやめたい」「3日サボった」「再開したい」) (2026-12-29)。
 *
 * 直す前は、どれにもコーチが応えなかった (計画を知らない係へ回っていた)。
 *
 * - どれも、計画を変えずに答える。「やめたい」でも消さず、休む・延ばす・変えるの言い方と、終え方を並べる (計画を消す「コーチを終了」は、ボタンにしない)。
 * - 「疲れた」「もうやめたい」だけの話は、何の話か (つらいという話か) が決まらないので、前からどおり読まない。
 * - 先の日の休みは覚えられないので、そう言って、その日に話す言い方を出す。
 * - 間が空いた話には、計画が残っている事と、今日の予定を見せる。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const EMPTY = talk(PLAN, ['今日は何もしない']);
const DONE = talk(PLAN, [4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18].map((id) => `#${id} 完了`));
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
const same = (lines: readonly string[], text: string, state = PLAN): void => {
  for (const line of lines) expect([say(state, line).text, kept(say(state, line).state)], line).toEqual([text, kept(state)]);
};

describe('ゴールコーチ: 休む・やめたい・戻ってきたという話', () => {
  it('★ 「今日はここまで」には、何も変えずに、残っている物と、済んだ物・空にする言い方を答える', () => {
    same(
      ['今日はここまで', '今日はここまでにする', '今日は終わり', '今日はもう終わりです', '今日はこれで終わりにします', '今日はおしまい', '今日の作業は終わり', '今日は休憩', '今日は休んだ', 'ちょっと休憩', '休憩する', '休憩中', '「今日はここまで」'],
      'まだ何も変えていません。今日の予定には、#4・#5 が残っています。\n済んだ物が在れば、「#4 完了」のように話してください。残した物は、そのまま計画に残ります (期日も変わりません)。\n今日の予定を空にするなら「今日は何もしない」と話してください。',
    );
    expect(say(PLAN, '今日はここまで').suggestions).toEqual(['今日は何もしない', '明日の予定', '今日の予定']);
    for (const s of [EMPTY, DONE]) same(['今日はここまで'], '今日の予定に、残っているタスクはありません。', s);
  });

  it('★ 「明日は休む」には、先の休みは覚えられない事と、その日の言い方を答える', () => {
    const text = '先の日の休みは、覚えておけません (何も変えていません)。その日になったら「今日は何もしない」「今日は30分だけ」と話すと、その日の予定だけを軽くできます。';
    same(['明日は休む', '明日は休み', '明日は休みたいです', '明日は休みにします', '明日は時間がない', '明日は30分しかない', '明日は何もできない', '明日は忙しい', 'あしたは休む', 'あすは休む', 'あさっては休む', '来週は忙しい', '来週は休みます', '今週は時間が取れない', '週末は休む', '土日は休みたい', '金曜日は休み', '毎週土曜日は休む', '年末年始は休みたい', '連休はずっと忙しい'], `${text}\nいまのうちに期日を延ばすなら「#4 の期日を延ばす: 1週間」と話してください。`);
    expect(say(DONE, '明日は休む').text).toBe(text);
  });

  it('★ 「毎日1時間は無理」には、1 日に使える時間の変え方を答える', () => {
    same(['毎日1時間は無理', '1日1時間は多い', '1日に1時間は多すぎる', '1時間も取れない', '毎日60分はきついです'], say(PLAN, '使える時間を減らしたい').text);
  });

  it('★ 「目標をやめたい」では、消さない。休む・延ばす・変える・終える言い方を並べる (終える言い方は、ボタンにしない)', () => {
    const text = 'まだ何も変えていません。計画は、そのまま残っています。\n・今日だけ休む: 「今日は何もしない」\n・期日を延ばす: 「#4 の期日を延ばす: 1週間」\n・目標・理由・期限を変える (続けて、変える物を聞きます): 「目標を変えたい」\n・コーチを終える (いままでの答えと計画を消します): 「コーチを終了」';
    same(['目標をやめたい', '計画をもうやめたい', 'もう目標をやめたいです', '目標を諦めたい', '目標はあきらめる', 'ゴールを諦めます', '計画を投げ出したいなあ'], text);
    const t = say(PLAN, '目標をやめたい');
    expect(t.suggestions).toEqual(['今日は何もしない', '目標を変えたい', '全体を見せて']);
    expect(coachTurn(t.state, 'コーチを終了', TODAY)?.state).toBeNull();
    const done = say(DONE, '目標をやめたい');
    expect([done.text.includes('今日だけ休む'), done.text.includes('期日を延ばす'), done.suggestions]).toEqual([false, false, ['目標を変えたい', '全体を見せて']]);
  });

  it('★ 「3日サボった」「再開したい」には、計画が残っている事と、今日の予定を見せる', () => {
    const plan = say(PLAN, '今日の予定');
    same(['3日サボった', '3日間さぼってた', '昨日はサボった', '昨日は休んだ', 'しばらく休んでた', '1週間空いてしまった', '最近できてない', '久しぶり', 'お久しぶりです', '再開したい', '再開する', 'また始めたい', 'もう一度頑張りたい', '続きから', '続きをやりたい'], `計画は、そのまま残っています。今日は、ここから始められます。\n\n${plan.text}`);
    expect(say(PLAN, '再開したい').suggestions).toContain('✅ #4 できた');
    const late = coachTurn(PLAN, '3日サボった', '2027-02-10');
    expect([late?.text.includes('期日を過ぎた未完了が 3 件'), kept(late?.state as CoachState)]).toEqual([true, kept(PLAN)]);
  });

  it('計画の確認中は、確認の案内のまま。否定・ほかの物の話・ほかの頼みが続く話は、読まない', () => {
    for (const line of ['今日はここまで', '明日は休む', '目標をやめたい', '再開したい']) expect([say(REVIEW, line).text.includes('進めて'), kept(say(REVIEW, line).state)], line).toEqual([true, kept(REVIEW)]);
    // 済んだと言う話には、今日の予定の残りを並べて、どれかを聞く
    expect(say(PLAN, '今日の分は終わった').text).toContain('済んだ物を、番号で話してください');
    for (const line of ['もうやめたい', 'やめたい', '疲れた', 'もう疲れた', '諦めたい', '会社をやめたい', '会社の計画をやめたい', 'タバコをやめたい', 'やめたくない', '明日は休まない', '明日は会議', '明日は休むので #4 を外して', '田中さんは明日休み', '会議は今日はここまで', 'お店は明日休み', '1時間は無理と田中さんに送って', '会議に1時間は無理', 'サボった人は誰？', '続きを書いて', '会議を再開する', '目が疲れた', '久しぶりに走った']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null || !/まだ何も変えていません。(?:今日の予定には|計画は)|先の日の休み|そのまま残っています。今日は|軽くできます|1 日に使える時間は、いま/u.test(t.text), line).toBe(true);
    }
  });
});
