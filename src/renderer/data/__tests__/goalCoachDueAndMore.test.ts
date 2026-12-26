/**
 * ゴールコーチの**期日の話に、ほかの話が続く文** (「#4 を1週間延ばして。目標の期限も1か月延ばして」「…。なかったことにして」「…、#5 も」) の検査 (2026-12-24)。
 *
 * 何が変わるかは `goalCoachTaskDueTable.test.ts` の表が見る。こちらは**返事の文とボタン** —— 行わなかった頼みを名指しするか・
 * 変えた後に「まだ何も変えていません」と言わないか・聞いたことに答えられるか —— を見る。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, withoutAsked, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
type Said = CoachTurn & { readonly state: CoachState };
function say(state: CoachState | null, line: string, today = TODAY): Said {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
}
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const answers = (due: string): readonly string[] => ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', due, '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, answers('半年後'));
/** 動いている計画 (目標の期限 2027-06-24・#4〜#6 の期日 2027-02-08)。 */
const PLAN = talk(REVIEW, ['進めて']);
const taskOf = (state: CoachState, id: number): CoachState['nodes'][number] => {
  const n = state.nodes.find((x) => x.id === id);
  if (n === undefined) throw new Error(`#${id} が無い`);
  return n;
};
const dueOf = (state: CoachState, id: number): string | null => taskOf(state, id).due;
/** 頼みを読み取れなかったと言う文。 */
const UNREAD = /読めません|読み取れません/u;
/** 計画そのもの (問いの印のほか)。 */
const planOf = (s: CoachState): string => JSON.stringify([s.phase, s.answers, s.nodes]);

describe('期日の話の後の、取り下げと迷い', () => {
  const BACK = ['やめて', 'やっぱりやめる', 'キャンセル', 'キャンセルして', 'なしで', '無しで', '今のなし', '今のは無しで', '今のは無視して', 'なかったことにして', 'ごめん、なかったことにして', '取り下げます', '取り下げて', '撤回します', '戻して', '元に戻して', '取り消して', '間違えた', '間違えました', '待って', '保留で', '不要です', 'いりません', '忘れて', '冗談です', 'やっぱりいいです', '結構です', '迷ってる', '迷っています', '気が変わった', '確認してから', 'だめかも', '延ばさないで', '変えないで', 'そのままで'];

  it('★ 同じ文で取り下げた頼みは行わず、変えていないと言って、そのまま打てる言い方を出す', () => {
    for (const [from, name] of [[PLAN, '進行中'], [REVIEW, '確認中']] as const) {
      for (const back of BACK) {
        const t = say(from, `#4 を1週間延ばして。${back}`);
        expect(planOf(t.state), `${name}: ${back}`).toBe(planOf(from));
        expect(t.suggestions, `${name}: ${back}`).toContain('#4 の期日を延ばす: 1週間');
        expect(t.text, `${name}: ${back}`).toMatch(/まだ(?:何も)?変えていません/u);
      }
    }
  });

  it('対照: わけやお礼を添えただけなら、そのまま動かす', () => {
    for (const more of ['ご迷惑をおかけします', '迷惑をかけてごめんなさい', '検討中です', '先方に確認してからになるので', '体調が悪いので', 'まだ手を付けていません', 'よろしくお願いします', 'ありがとう', 'ほかはそのままで', '期限はそのままで', '計画は変えないで']) {
      expect(dueOf(say(PLAN, `#4 を1週間延ばして。${more}`).state, 4), more).toBe('2027-02-15');
    }
  });
});

describe('期日の話に添えた、済んだ話', () => {
  it('★ ほかの物が済んだ話 (「先方には連絡済み」) で、そのタスクを完了にしない・完了のボタンも出さない', () => {
    for (const line of ['#4 は1週間延期、先方には連絡済み', '#4 は1週間延期、下書きは完了', '#4 を1週間延ばして。資料は準備済みです', '#4 は先方に連絡済み。1週間延ばして']) {
      const t = say(PLAN, line);
      expect([taskOf(t.state, 4).done, dueOf(t.state, 4)], line).toEqual([false, '2027-02-15']);
    }
    const ask = say(PLAN, '#4 は延期。他は完了');
    expect(planOf(ask.state)).toBe(planOf(PLAN));
    expect(ask.text).toContain('をいつにしますか？');
    expect(ask.suggestions.filter((v) => v.includes('完了'))).toEqual([]);
  });

  it('★ このタスクが済んだのか決まらないときは、変えずに聞き、完了はまだ記録していないと言う', () => {
    for (const line of ['#4 は下書き完了。残りは明日にして', '#4 は明日やります。先方には連絡済みです']) {
      const t = say(PLAN, line);
      expect(planOf(t.state), line).toBe(planOf(PLAN));
      expect(t.text, line).toContain('(完了は、まだ記録していません。済んだなら「#4 完了」と話してください)');
      expect(t.suggestions, line).toEqual(expect.arrayContaining(['#4 の期日を変える: 2026-12-25', '#4 完了']));
    }
  });

  it('対照: そのタスクが済んだと言い切っていれば、完了にする', () => {
    for (const line of ['#4 は1週間延期、昨日完了しました', '#4 は延期、作業は終わりました', '#4 は完了。来週提出します', '#4 完了。残りは明日に回します']) expect(taskOf(say(PLAN, line).state, 4).done, line).toBe(true);
  });

  it('★ 済んだ後に残りを延ばす頼みは、完了を記録して、残りはまだ変えていないと言う', () => {
    for (const line of ['#4 は終わったので残りを1週間延ばして', '#4 完了。残りのタスクを1週間延ばして', '#4 完了。ほかのタスクの期日も1週間延ばして']) {
      const t = say(PLAN, line);
      expect([taskOf(t.state, 4).done, dueOf(t.state, 4), dueOf(t.state, 5)], line).toEqual([true, '2027-02-08', '2027-02-08']);
      expect(t.text, line).toContain('ほかのタスクの期日は、まだ変えていません。「#5 の期日を延ばす: 1週間」のように');
      expect(dueOf(say(t.state, '#5 の期日を延ばす: 1週間').state, 5)).toBe('2027-02-15');
    }
  });
});

describe('1 つの文で言った 2 つの頼み', () => {
  it('★ 番号の話と目標の期限の話は、どちらが先でも両方行う。前の返事に、後で変わる事を「変えていません」と言わない', () => {
    for (const line of ['#4 を1週間延ばして。目標の期限を1か月延ばして', '#4 を1週間延ばして、期限を1か月延ばして', '#4 を1週間延ばして。それと、目標の期限も1か月延ばして', '#4 を1週間延ばして\n目標の期限を延ばす: 1か月']) {
      const t = say(PLAN, line);
      expect([dueOf(t.state, 4), t.state.answers.due], line).toEqual(['2027-02-15', '2027-07-24']);
      expect(t.text, line).toContain('の期日を 2027-02-08 から 2027-02-15 に変えました。');
      expect(t.text, line).toContain('📆 期限を 2027-06-24 から 1か月延ばして 2027-07-24 にし');
      expect(t.text, line).toContain('自分で動かした期日 1 件も残しました');
      expect(t.text, line).not.toContain('変えていません');
    }
    // 目標の期限が先でも、#5 はいま見えている期日 (2027-02-08) から数える
    for (const line of ['期限を1か月延ばして。#5 を1週間延ばして', '期限を1か月延ばして、#5 も1週間延ばして']) {
      const t = say(PLAN, line);
      expect([dueOf(t.state, 5), t.state.answers.due], line).toEqual(['2027-02-15', '2027-07-24']);
    }
    const done = say(PLAN, '期限を1か月延ばして。#4 は完了しました');
    expect([taskOf(done.state, 4).done, done.state.answers.due]).toEqual([true, '2027-07-24']);
    // 計画の確認中も同じ (確定はしない)
    const review = say(REVIEW, '期限を1か月延ばして。#5 を1週間延ばして');
    expect([review.state.phase, dueOf(review.state, 5), review.state.answers.due]).toEqual(['review', '2027-02-15', '2027-07-24']);
  });

  it('★ 目標の期限を変えても、番号の期日は言われた日になる (いま見えている日から数える)。「そのままで」の番号は動かさない', () => {
    for (const [line, goal, dues] of [
      ['期限を1か月延ばして、#4 を1週間延ばして', '2027-07-24', { 4: '2027-02-15', 5: '2027-02-15' }],
      ['期限を1か月延ばして、#4 の期日は変えないで', '2027-07-24', { 4: '2027-02-08', 5: '2027-02-15' }],
      ['#4 はそのままで、目標の期限を1か月延ばして', '2027-07-24', { 4: '2027-02-08', 5: '2027-02-15' }],
      ['#4 と #5 を3日延ばして。期限も1か月延ばして', '2027-07-24', { 4: '2027-02-11', 5: '2027-02-11' }],
      ['#4 と期限を1週間延ばして', '2027-07-01', { 4: '2027-02-15' }],
      ['#4 も期限も1か月延ばして', '2027-07-24', { 4: '2027-03-08' }],
      ['期限を1か月延ばして。#4 も', '2027-07-24', { 4: '2027-03-08' }],
      ['#4 を1か月延ばして。期限も', '2027-07-24', { 4: '2027-03-08' }],
      ['期限を1か月、#4 を1週間延ばして', '2027-07-24', { 4: '2027-02-15' }],
      ['期限を1か月延ばして。#16 も1か月延ばして', '2027-07-24', { 16: '2027-07-24' }],
      ['忙しいので #4 を明日にして。期限も1か月延ばしてください。よろしくお願いします。', '2027-07-24', { 4: '2026-12-25' }],
    ] as const) {
      for (const from of [PLAN, REVIEW]) {
        const t = say(from, line);
        expect([t.state.phase, t.state.answers.due], line).toEqual([from.phase, goal]);
        for (const [id, due] of Object.entries(dues)) expect(dueOf(t.state, Number(id)), `${line}: #${id}`).toBe(due);
        expect(t.text, line).not.toContain('まだ何も変えていません');
      }
    }
    expect(say(PLAN, '期限を1か月延ばして、#4 の期日は変えないで').text).toContain('#4 の期日は 2027-02-08 のままです。');
    // 元の日へ戻すボタンは、押すと戻る
    const both = say(PLAN, '期限を1か月延ばして、#4 を1週間延ばして');
    expect(both.suggestions).toContain('#4 の期日を変える: 2027-02-08');
    expect(dueOf(say(both.state, '#4 の期日を変える: 2027-02-08').state, 4)).toBe('2027-02-08');
  });

  it('★ 目標の期限と並べた頼みのうち、行わなかった物・後で話してもらう物を名指しする', () => {
    const extra = say(PLAN, '#4 を1週間延ばして、小さく分けて。目標の期限も1か月延ばして');
    expect([dueOf(extra.state, 4), extra.state.answers.due]).toEqual(['2027-02-15', '2027-07-24']);
    expect(extra.text).toContain('(「小さく分けて」は、していません)');
    // 計画の確認中の「完了」「できなかった」は、確定した後
    for (const [line, waits] of [['期限を1か月延ばして。#5 は完了', '「#5 完了」は、計画を確定した後に話してください (まだ何も記録していません)。'], ['#4 は完了。目標の期限も1か月延ばして', '「#4 完了」は、計画を確定した後に話してください (まだ何も記録していません)。']] as const) {
      const t = say(REVIEW, line);
      expect([t.state.phase, t.state.answers.due, t.state.nodes.some((n) => n.done)], line).toEqual(['review', '2027-07-24', false]);
      expect(t.text, line).toContain(waits);
    }
    // 目標の期限を聞くことになるなら、済んだ報告は先に記録し、「できなかった」は後で話してもらう
    const done = say(PLAN, '#4 が終わったので期限を8月31日にして');
    expect([taskOf(done.state, 4).done, done.state.answers.due]).toEqual([true, '2027-06-24']);
    expect(done.text).toContain('2027-08-31 にするなら「期限を変える: 2027-08-31」');
    const fail = say(PLAN, '#4 は終わりませんでした。期限を8月31日にして');
    expect(planOf(fail.state)).toBe(planOf(PLAN));
    expect(fail.text).toContain('「#4 できなかった」は、期限を決めた後に話してください (まだ何も記録していません)。');
    const vague = say(PLAN, '#4 が終わったので期限を少し変えて');
    expect([taskOf(vague.state, 4).done, vague.state.answers.due]).toEqual([true, '2027-06-24']);
    expect(vague.text).toContain('目標の期限の話は、読み取れませんでした。期限は変えていません。');
    // 「早めて」は読める (2026-12-26): 済んだ報告を記録して、期限も早める。長さが無ければ、記録してから聞く。
    const early = say(PLAN, '#4 が終わったので期限を1か月早めて');
    expect([taskOf(early.state, 4).done, early.state.answers.due]).toEqual([true, '2027-05-24']);
    const ask = say(PLAN, '#4 が終わったので期限を早めて');
    expect([taskOf(ask.state, 4).done, ask.state.answers.due]).toEqual([true, '2027-06-24']);
    expect(ask.text).toContain('目標の期限 (いまは 2027-06-24) を、どれだけ早めますか？');
    expect(ask.suggestions).toContain('期限を変える: 2027-05-24');
  });

  it('★ 行わなかった話・記録していない完了・読めなかった番号を、目標の期限の返事にも添える', () => {
    for (const [line, goal, note] of [
      ['#4 の下書きは完了。目標の期限を1か月延ばして', '2027-07-24', '(完了は、まだ記録していません。済んだなら「#4 完了」と話してください)'],
      ['期限を1か月延ばして。#4 の下書きは完了', '2027-07-24', '(完了は、まだ記録していません。済んだなら「#4 完了」と話してください)'],
      ['期限を1か月延ばして。#4 は削除して', '2027-07-24', '(#4 の話は、読み取れませんでした)'],
      ['期限を延ばしたい。#4 も', '2027-06-24', '(#4 の話は、読み取れませんでした)'],
      ['#4 を2月20日にして。期限も同じで', '2027-06-24', '(「期限も同じで」は、していません)'],
    ] as const) {
      const t = say(PLAN, line);
      expect([t.state.answers.due, taskOf(t.state, 4).done], line).toEqual([goal, false]);
      expect(t.text, line).toContain(note);
    }
    // 言い切った頼みは、期限と一緒に行う (直す前は「読み取れませんでした」と断っていた)
    const both = say(PLAN, '期限を1か月延ばして。#4 は後回しにして');
    expect([both.state.answers.due, taskOf(both.state, 4).priority]).toEqual(['2027-07-24', -1]);
    expect(both.text).toContain('の優先度を下げました');
    expect(say(PLAN, '期限を延ばしたい。#4 も').text).toContain('どれだけ延ばしますか？ いまの期限は 2027-06-24 です。');
  });

  it('★ 目標の言葉を変える頼みと番号の話も、どちらが先でも両方行う。目標は、打たれたとおりの字を全部入れる', () => {
    for (const [line, goal] of [
      ['目標を変える: Webサイトを公開する。#4 を1週間延ばして', 'Webサイトを公開する'],
      ['#4 を1週間延ばして。それと、目標を変える: Webサイトを公開する', 'Webサイトを公開する'],
      ['目標を変える: 売上を 月120万円にする。忙しいので #4 を1週間延ばして', '売上を 月120万円にする'],
      ['目標を変える: A社と契約する。B社とも契約する。#4 を1週間延ばして', 'A社と契約する。B社とも契約する'],
    ] as const) {
      for (const from of [PLAN, REVIEW]) {
        const t = say(from, line);
        expect([t.state.phase, t.state.answers.goal, t.state.answers.due, dueOf(t.state, 4)], line).toEqual([from.phase, goal, '2027-06-24', '2027-02-15']);
        expect(t.text, line).toContain('の期日を 2027-02-08 から 2027-02-15 に変えました。');
        expect(t.text, line).toContain(`🎯 目標を「${goal}」に変えて`);
        expect(t.text, line).not.toMatch(UNREAD);
      }
    }
    // 番号だけの話は、読めなかったと言う (上の `UNREAD` が当たる見本)。確認中の完了は、後で話してもらう
    expect(say(PLAN, '目標を変える: 売上を月120万円にする。#5 も').text).toMatch(UNREAD);
    expect(say(PLAN, '目標を変える: 売上を月120万円にする。#5 も').text).toContain('(#5 の話は、読み取れませんでした)');
    expect(say(REVIEW, '#5 は完了。目標を変える: 売上を月120万円にする').text).toContain('「#5 完了」は、計画を確定した後に話してください (まだ何も記録していません)。');
    // 対照: 目標の言葉だけなら、今までと同じ
    expect(say(PLAN, '目標を変える: Webサイトを公開する').state.answers.goal).toBe('Webサイトを公開する');
  });

  it('★ 目標の頼みの前や間に、わけが付いても両方行い、番号の期日は見えている日から数える', () => {
    for (const why of ['忙しいので', '間に合わないかもしれないので', '無理だと思うので', '今月は忙しいです。', 'できれば']) {
      for (const line of [`${why}期限を1か月延ばして。#4 を1週間延ばして`, `期限を1か月延ばして。${why}#4 を1週間延ばして`]) {
        const t = say(PLAN, line);
        expect([t.state.answers.due, dueOf(t.state, 4)], line).toEqual(['2027-07-24', '2027-02-15']);
      }
      const after = say(PLAN, `#4 は完了。${why}期限を1か月延ばして`);
      expect([after.state.answers.due, taskOf(after.state, 4).done], why).toEqual(['2027-07-24', true]);
      expect(after.text, why).not.toContain('読み取れませんでした');
    }
  });

  it('★ 番号の頼みと目標の頼みの片方だけを読めたら、読めなかった方を名指しする (黙って落とさない)', () => {
    const goal = '(目標の期限の話は、読み取れませんでした。期限は変えていません)';
    const task = '(#4 の話は、読み取れませんでした)';
    for (const line of ['もし可能なら期限を1か月延ばして。#4 は完了', '#4 は完了。もし可能なら期限を1か月延ばして', '期限を1か月延ばして。難しいかもしれません。#4 は完了']) {
      const t = say(PLAN, line);
      expect([t.state.answers.due, taskOf(t.state, 4).done], line).toEqual(['2027-06-24', true]);
      expect(t.text, line).toContain(goal);
      expect(t.text, line).not.toContain(task);
    }
    for (const line of ['期限を1か月延ばして。もし可能なら #4 は完了', '期限を1か月延ばして。もし可能なら #4 を延ばしたい']) {
      const t = say(PLAN, line);
      expect(planOf(t.state), line).toBe(planOf(PLAN));
      expect(t.text, line).toContain(task);
      expect(t.text, line).not.toContain(goal);
    }
    // 計画の木に「#4」と並んでも、触れたことにならない
    const told = say(PLAN, '#4 は完了。目標を変える: SNS で #5 位以内に入る');
    expect([told.state.answers.goal, taskOf(told.state, 4).done]).toEqual(['SNS で #5 位以内に入る', false]);
    expect(told.text).toContain(task);
    // 3 つの頼みのうち、期限か目標の言葉の話だけが読めなかったとき
    for (const line of ['目標を変える: 売上を2倍にする。#4 は完了。期限を1か月延ばして', '期限を1か月延ばして。目標を変える: 売上を2倍にする。#4 は完了']) {
      const t = say(PLAN, line);
      expect([t.state.answers.goal, t.state.answers.due, taskOf(t.state, 4).done], line).toEqual(['売上を2倍にする', '2027-06-24', true]);
      expect(t.text, line).toContain(goal);
    }
    // 時間が足りない計画の「疑ってみた点」に「期限」と出ても、触れたことにならない
    const tight = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '2週間後', '10分', '月次の売上', 'なし', '進めて']);
    const short = say(tight, '期限を1か月延ばして。目標を変える: 売上を2倍にする。#4 は完了');
    expect(short.text).toContain('期限までに使えるのは');
    expect(short.text).toContain(goal);
    const words = say(PLAN, '期限を1か月延ばして。#4 は完了。目標を変える: 毎日英語を勉強する');
    expect([words.state.answers.goal, words.state.answers.due]).toEqual([PLAN.answers.goal, '2027-07-24']);
    expect(words.text).toContain('(目標の言葉の話は、読み取れませんでした。目標は変えていません)');
    // 計画の確認中の、案内だけの返事にも
    const review = say(REVIEW, '期限を1か月延ばして。難しいかもしれません。#4 は完了');
    expect(planOf(review.state)).toBe(planOf(REVIEW));
    expect([review.text.includes(goal), review.text.includes(task)]).toEqual([true, true]);
  });

  it('対照: 両方に応えた返事・わけとして言った番号・目標の頼みが無い文には、「読み取れませんでした」を添えない', () => {
    for (const line of ['期限を1か月延ばして。#4 は完了', '期限を1か月延ばして。#4 が終わらないので', '期限を1か月延ばして。#4 は日程が厳しいので', '期限を1か月延ばして。#4 は忙しい', '#4 期限を1か月延ばして', '期限が近いので #4 を1週間延ばして', '#4 を1週間延ばして。期限は変えないで', '#4 が終わらないので期限を1か月延ばして', '#4 の期限を1か月延ばして', '#4 は完了', '目標を変える: 売上を月100万円にする。#4 を1週間延ばして', '期限を変える: 2027-06-24。#4 は完了', '#4 目標を変える: 毎日英語を勉強する', '#5 は完了。目標を変える: 計画を変更して売上を2倍にする']) {
      expect(say(PLAN, line).text, line).not.toContain('読み取れませんでした');
    }
  });

  it('★ 目標の言葉の中の番号 (「#5 位以内」) では切らない。はっきりしない言葉の後の番号の頼みは、1 つずつ選んでもらう', () => {
    for (const goal of ['SNS で #5 位以内に入る', '売れ筋 #1 商品を月100個売る', '#4 を終わらせる', '商品 #4 の売上を月10万円にする', '売上を上げる。#4 商品を中心に売る', '部屋 #4 を明日までに片付ける', '動画 #10 を12月31日までに公開する']) {
      for (const from of [PLAN, REVIEW]) {
        const t = say(from, `目標を変える: ${goal}`);
        expect(t.state.answers.goal, goal).toBe(goal);
        expect(t.text, goal).not.toContain('読み取れませんでした');
      }
    }
    const asked = say(PLAN, '目標を変える: Webの売上を120万円にする。もしできれば #4 を1週間延ばして');
    expect(planOf(asked.state)).toBe(planOf(PLAN));
    expect(asked.text).toContain('頼みは 1 つずつ話してください。まだ何も変えていません。');
    expect(asked.suggestions.slice(0, 2)).toEqual(['目標を変える: Webの売上を120万円にする', '#4 の期日を延ばす: 1週間']);
    expect(say(PLAN, String(asked.suggestions[0])).state.answers.goal).toBe('Webの売上を120万円にする');
    expect(say(PLAN, '目標を変える: 月の売上を120万円にする。やめるので #4 は完了').suggestions).toContain('#4 完了');
  });

  it('★ 「#4 は終わったけど、#5 が終わらないので期限を…」: 済んだ報告を先に行い (確認中は、後で話してもらい)、期限はどちらのことかを聞く', () => {
    const line = '#4 は終わったけど、#5 が終わらないので期限を1か月延ばして';
    for (const [from, first, done] of [[PLAN, '☑ #4 ', true], [REVIEW, '「#4 完了」は、計画を確定した後に話してください (まだ何も記録していません)。', false]] as const) {
      const t = say(from, line);
      expect([t.state.phase, taskOf(t.state, 4).done, dueOf(t.state, 5), t.state.answers.due]).toEqual([from.phase, done, '2027-02-08', '2027-06-24']);
      expect(t.text.startsWith(first), t.text).toBe(true);
      expect(t.text).toContain('「期限」は、#5 の期日のことですか？ 目標の期限のことですか？ こちらは、まだ変えていません。');
      expect(dueOf(say(t.state, '#5 の期日を延ばす: 1か月').state, 5)).toBe('2027-03-08');
      expect(say(t.state, '期限を延ばす: 1か月').state.answers.due).toBe('2027-07-24');
      expect(t.suggestions.slice(0, 2)).toEqual(['#5 の期日を延ばす: 1か月', '期限を延ばす: 1か月']);
    }
  });

  it('標本: 上の「変えていません」の綴りは、番号の話だけなら出る', () => {
    expect(say(PLAN, '#4 を1週間延ばして').text).toMatch(/ほかのタスクの期日は変えていません/u);
  });

  it('★ 目標の期限をどれだけ延ばすか言っていなければ、番号の話を行ってから聞く', () => {
    for (const line of ['#4 を1週間延ばして、目標の期限も延ばして', '期限を延ばしたい。#4 を1週間延ばして']) {
      const t = say(PLAN, line);
      expect([dueOf(t.state, 4), t.state.answers.due], line).toEqual(['2027-02-15', PLAN.answers.due]);
      expect(t.text, line).toMatch(/に変えました。[\s\S]*どれだけ延ばしますか？/u);
      expect(t.suggestions, line).toEqual(expect.arrayContaining(['期限を延ばす: 1か月', '#4 の期日を変える: 2027-02-08']));
      expect(say(t.state, '期限を延ばす: 1か月').state.answers.due).toBe('2027-07-24');
    }
  });

  it('★ 読めない番号の話が続いても、目標の期限の頼みは行い、読めなかった番号を言う', () => {
    const t = say(PLAN, '期限を1か月延ばして。#4 の会議');
    expect(t.state.answers.due).toBe('2027-07-24');
    expect(t.text).toContain('(#4 の話は、読み取れませんでした)');
  });

  it('★ 「#5 も」は、前の番号と同じ頼み', () => {
    for (const line of ['#4 を1週間延ばして、#5 も', '#4 を1週間延ばして。#5 もお願いします', '#4 を1週間延ばして、#5 も同じで', '#4 を1週間延ばして、#5 も延ばして']) {
      const t = say(PLAN, line);
      expect([dueOf(t.state, 4), dueOf(t.state, 5), dueOf(t.state, 6)], line).toEqual(['2027-02-15', '2027-02-15', '2027-02-08']);
    }
    const three = say(PLAN, '#4 を1週間延ばして、#5 も、#6 は完了');
    expect([4, 5, 6].map((id) => [dueOf(three.state, id), taskOf(three.state, id).done])).toEqual([['2027-02-15', false], ['2027-02-15', false], ['2027-02-08', true]]);
    // 日を言っていない頼みは、まだ決まらないので写さない
    expect(planOf(say(PLAN, '#4 を延ばしたい、#5 も').state)).toBe(planOf(PLAN));
  });

  it('★ 行わない頼みは、していないと名指しする。読み取れなかった番号も言う', () => {
    for (const [line, note] of [['#4 を1週間延ばして、小さく分けて', '(「小さく分けて」は、していません)'], ['#4 を1週間延ばして、カレンダーにも入れて', '(「カレンダーにも入れて」は、していません)']] as const) {
      const t = say(PLAN, line);
      expect(dueOf(t.state, 4), line).toBe('2027-02-15');
      expect(t.text, line).toContain(note);
    }
    // わけ (「会議が入って」) は頼みではない
    expect(say(PLAN, '#4 を1週間延ばして、会議が入って').text).not.toContain('していません)');
    expect(say(PLAN, '#4 を1週間延ばして、#6 の納期の話').text).toContain('(#6 の話は読み取れなかったので、何も変えていません)');
  });

  it('★ 前の頼みで計画を変えた後は、「まだ何も変えていません」と言わない', () => {
    for (const line of ['#4 完了。#5 と #6 を延ばしたい', '#4 完了。#5 と #16 を1週間延ばして', '#4 の優先度を上げて、#5 と #6 は延期']) {
      const t = say(PLAN, line);
      expect(planOf(t.state), line).not.toBe(planOf(PLAN));
      expect(t.text, line).toMatch(/こちらは、?まだ変えていません/u);
      expect(t.text, line).not.toContain('まだ何も変えていません');
    }
  });

  it('★ 「できなかった」と目標の期限の頼みなら、期限を延ばしてから原因を聞き、その答えを受ける', () => {
    for (const line of ['#4 できなかった。目標の期限を1か月延ばして', '#4 できなかった 期限を1か月延ばして']) {
      const t = say(PLAN, line);
      expect([t.state.answers.due, t.state.splitFor], line).toEqual(['2027-07-24', 4]);
      expect(t.text, line).toMatch(/2027-07-24 にし[\s\S]*原因はどれに近いですか？/u);
      for (const answer of ['大きすぎた', '1']) expect(say(t.state, answer).text, answer).toContain('に割りました');
    }
  });
});

describe('動かした期日と、聞いた日の後の答え', () => {
  it('★ 「元の期日から」は動かす前の日から数える。動かしていなければ、日を聞く', () => {
    const moved = say(PLAN, '#4 を1週間延ばして').state;
    for (const line of ['元の期日から3日延ばして', '#4 は元の期日の3日後にして', '#4 を元の期日から3日延ばして']) expect(dueOf(say(moved, line).state, 4), line).toBe('2027-02-11');
    const asked = say(moved, 'やっぱり3日延ばして');
    expect(asked.text).toContain('どちらから 3日延ばしますか？');
    for (const [line, want] of [['元の期日から3日延ばして', '2027-02-11'], ['元の期日から', '2027-02-11'], ['元の期日から5日延ばして', '2027-02-13'], ['いまの期日から', '2027-02-18'], ['いまの期日から3日延ばして', '2027-02-18'], ['元に戻して', '2027-02-08']] as const) {
      expect(dueOf(say(asked.state, line).state, 4), line).toBe(want);
    }
    const none = say(PLAN, '#4 は元の期日の3日後にして');
    expect(planOf(none.state)).toBe(planOf(PLAN));
    expect(none.text).toContain('をいつにしますか？');
  });

  it('★ 動かしたばかりの番号を、ほかの頼みと一緒に「変えないで」と言われたら、いまの日のままにして、戻す言い方を添える', () => {
    const moved = say(PLAN, '#4 を1週間延ばして').state;
    for (const line of ['#5 を3日延ばして。#4 は変えないで', '#4 はそのままで、#5 を3日延ばして']) {
      const t = say(moved, line);
      expect([4, 5].map((id) => dueOf(t.state, id)), line).toEqual(['2027-02-15', '2027-02-11']);
      expect(t.text, line).toContain('(#4 の期日は 2027-02-15 のままです。2027-02-08 に戻すなら「#4 の期日を変える: 2027-02-08」と話してください)');
      expect(dueOf(say(t.state, '#4 の期日を変える: 2027-02-08').state, 4), line).toBe('2027-02-08');
    }
    // 対照: それだけを言えば、動かしたことの取り下げ。動かしていない番号なら、添えない
    expect(dueOf(say(moved, '#4 は変えないで').state, 4)).toBe('2027-02-08');
    expect(say(PLAN, '#5 を3日延ばして。#4 は変えないで').text).not.toContain('のままです');
  });

  it('★ 日を聞いているときの「3月15日でいいので進めて」は、その日にする (確定して日を落とさない)。「5完了」は #5 の報告', () => {
    const asked = say(REVIEW, '#4 を延ばしたい').state;
    for (const line of ['3月15日でいいので進めて', '3月15日で進めてください']) {
      const t = say(asked, line);
      expect([t.state.phase, dueOf(t.state, 4)], line).toEqual(['review', '2027-03-15']);
    }
    for (const line of ['このままでいいので進めて', '進めて']) expect(say(asked, line).state.phase, line).toBe('active');
    const open = say(PLAN, '#4 を延ばしたい').state;
    for (const line of ['5完了', '5は完了']) expect([4, 5].map((id) => taskOf(say(open, line).state, id).done), line).toEqual([false, true]);
  });

  it('★ 「#4 は3日」は、何月の 3 日かと、3 日間延ばすのかの両方を言う', () => {
    const t = say(PLAN, '#4 は3日');
    expect(planOf(t.state)).toBe(planOf(PLAN));
    expect(t.text).toContain('何月の 3 日にしますか？');
    expect(t.text).toContain('3 日間延ばすなら「#4 の期日を延ばす: 3日間」');
    expect(dueOf(say(t.state, '#4 の期日を延ばす: 3日間').state, 4)).toBe('2027-02-11');
  });

  it('★ 計画の確認中: いまの日のままでよい話に、日を聞かない', () => {
    for (const line of ['#4 の期日はこれでOK。進めて', '#4 の期日は変えないで進めて', '#4 の期日も問題ないので進めて', '#4 は明日から始めるね。進めて', '#4 は来週やるので、この計画で進めて']) {
      const t = say(REVIEW, line);
      expect([t.state.phase, dueOf(t.state, 4)], line).toEqual(['active', '2027-02-08']);
    }
    for (const line of ['#4 の期日は変えないで', '#4 は延ばさないで']) expect(say(REVIEW, line).text, line).toContain('計画の確認中です。「進めて」で確定');
  });

  it('★ 目標の期限が 1 年近く先の計画では、年を言わない「終了日は11月5日です」を、完了と決めずに聞く', () => {
    const year = talk(null, [...answers('1年後'), '進めて']);
    for (const line of ['#14 の終了日は11月5日です', '#14 の完了日は11月5日の予定です']) {
      const t = say(year, line);
      expect(planOf(t.state), line).toBe(planOf(year));
      expect(t.text, line).toContain('もう完了したということですか？ それとも、期日を 2027-11-05 にすることですか？');
      expect(dueOf(say(t.state, '期日です').state, 14)).toBe('2027-11-05');
      expect(taskOf(say(t.state, '完了です').state, 14).done).toBe(true);
    }
    // 過去の形なら、昨日済んだ報告
    expect(taskOf(say(year, '#4 の完了日は12月23日でした').state, 4).done).toBe(true);
  });

  it('対照: 問いの印が無ければ、同じ状態をそのまま返す', () => {
    expect(withoutAsked(PLAN)).toBe(PLAN);
    const asked = say(PLAN, '#4 を延ばしたい').state;
    expect(asked.dueFor?.ids).toEqual([4]);
    expect([withoutAsked(asked).dueFor, planOf(withoutAsked(asked))]).toEqual([undefined, planOf(PLAN)]);
  });
});
