/**
 * ゴールコーチ: **期日・期限を早める頼み** (「#4 を1週間早めて」「期限を1か月前倒しして」) (2026-12-26)。
 *
 * 直す前は、延ばす頼みは読むのに、早める頼みにはコーチが応えなかった (ふつうのチャットへ回っていた)。
 *
 * - いまの日から数えて前の日にする (「#4 の期日を変える: 日付」「期限を変える: 日付」と話したのと同じに行う。直後の「元に戻して」も効く)。
 * - 長さを言わなければ、何も変えずに、どれだけ早めるかを聞く (そのまま通る言い方だけを出す)。
 * - 今日より前になる・いまより前の日にならないなら、変えずにわけを言う。
 * - 話の全部がこの頼みのときだけ読む。問い (「早められる？」) は読まない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, withoutAsked, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const REVIEW = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし']);
const PLAN = talk(REVIEW, ['進めて']);
const due = (s: CoachState, id: number): string | null | undefined => s.nodes.find((n) => n.id === id)?.due;
/** 期日が変わったタスク。 */
const moved = (from: CoachState, to: CoachState): readonly string[] => to.nodes.flatMap((n) => (n.kind === 'task' && from.nodes.some((o) => o.id === n.id) && due(from, n.id) !== n.due ? [`${n.id}=${String(n.due)}`] : []));

describe('ゴールコーチ: 期日・期限を早める', () => {
  it('標本: #4〜#6 の期日は 2027-02-08・#8 は 2027-03-25・目標の期限は 2027-06-24', () => {
    expect([4, 5, 6, 8].map((id) => due(PLAN, id))).toEqual(['2027-02-08', '2027-02-08', '2027-02-08', '2027-03-25']);
    expect(PLAN.answers.due).toBe('2027-06-24');
  });

  it('★ 「#4 を1週間早めて」は、#4 の期日だけを、いまの期日から数えて前の日にする (直す前は、コーチが応えなかった)', () => {
    for (const [line, day] of [
      ['#4 を1週間早めて', '2027-02-01'],
      ['#4 の期日を1週間早めて', '2027-02-01'],
      ['#4 の締切を3日早めたい', '2027-02-05'],
      ['4番を1週間早めて', '2027-02-01'],
      ['#4 を1週間前倒しして', '2027-02-01'],
      ['#4を1週間前倒しでお願いします', '2027-02-01'],
      ['#4 を1週間早くして', '2027-02-01'],
      ['#4 を3日繰り上げて', '2027-02-05'],
      ['#4 を1日早めて', '2027-02-07'],
      ['#4 を1か月早めて', '2027-01-08'],
      ['#4 を2月1日に早めて', '2027-02-01'],
      ['#4 を明日に早めて', '2026-12-25'],
    ] as const) {
      const t = say(PLAN, line);
      expect(moved(PLAN, t.state), line).toEqual([`4=${day}`]);
      expect(t.text, line).toBe(`📆 #4 「直近 3 か月の売上と費用を一覧にする」の期日を 2027-02-08 から ${day} に変えました。`);
      // 直後の「元に戻して」で戻る
      expect(withoutAsked(say(t.state, '元に戻して').state).nodes, line).toEqual(PLAN.nodes);
    }
  });

  it('★ いまの期日が同じタスクは、まとめて早める。違うなら、何も変えずに、1 つずつの言い方を返す', () => {
    const t = say(PLAN, '#4 と #6 を3日早めて');
    expect(moved(PLAN, t.state)).toEqual(['4=2027-02-05', '6=2027-02-05']);
    const two = say(PLAN, '#4 と #8 を3日早めて');
    expect([withoutAsked(two.state), two.text, two.suggestions]).toEqual([PLAN, 'いまの期日がそろっていないので、まとめては早められません。まだ何も変えていません。\n下のボタンから 1 つ選べます。', ['#4 を3日早めて', '#8 を3日早めて', '全体を見せて']]);
    // ボタンの言い方は、そのまま通る
    expect(moved(PLAN, say(two.state, '#8 を3日早めて').state)).toEqual(['8=2027-03-22']);
  });

  it('★ 長さを言わなければ、何も変えずに、どれだけ早めるかを聞く (出す言い方は、どれもそのまま通る)', () => {
    for (const line of ['#4 を早めて', '#4 を前倒しして', '#4 の期日を早めたい']) {
      const t = say(PLAN, line);
      expect(withoutAsked(t.state), line).toEqual(PLAN);
      expect(t.text, line).toBe('まだ何も変えていません。#4 の期日 (いまは 2027-02-08) を、どれだけ早めますか？\n・1日早める: 「#4 の期日を変える: 2027-02-07」\n・3日早める: 「#4 の期日を変える: 2027-02-05」\n・1週間早める: 「#4 の期日を変える: 2027-02-01」\n・1か月早める: 「#4 の期日を変える: 2027-01-08」\n下のボタンから 1 つ選べます。');
      expect(t.suggestions, line).toEqual(['#4 の期日を変える: 2027-02-07', '#4 の期日を変える: 2027-02-05', '#4 の期日を変える: 2027-02-01', '#4 の期日を変える: 2027-01-08', '今日の予定', '全体を見せて']);
      for (const [pick, day] of [['#4 の期日を変える: 2027-02-05', '2027-02-05'], ['1', '2027-02-07'], ['3', '2027-02-01']] as const) expect(moved(PLAN, say(t.state, pick).state), `${line} → ${pick}`).toEqual([`4=${day}`]);
      // 選ばずに「はい」では、変えない
      expect(moved(PLAN, coachTurn(t.state, 'はい', TODAY)?.state ?? PLAN), line).toEqual([]);
    }
    // 今日より前になる長さは、出さない (期日が近いタスク)
    const near = say(PLAN, '#4 の期日を変える: 2026-12-27').state;
    expect(say(near, '#4 を早めて').suggestions).toEqual(['#4 の期日を変える: 2026-12-26', '#4 の期日を変える: 2026-12-24', '今日の予定', '全体を見せて']);
  });

  it('★ 今日より前になる・いまより前の日にならないなら、変えずにわけを言う', () => {
    const past = say(PLAN, '#4 を100日早めて');
    expect([past.state, past.text]).toEqual([PLAN, '#4 の期日は、変えていません (いまは 2027-02-08)。100日早めると 2026-10-31 で、今日 (2026-12-24) より前になります。ほかの日にするなら、「#4 の期日を変える: 」に続けて、日付を話してください。']);
    const later = say(PLAN, '#4 を3月1日に早めて');
    expect([later.state, later.text]).toEqual([PLAN, '#4 の期日 (いまは 2027-02-08) は、変えていません。「3月1日」が、いまより前の日として読めませんでした。「#4 の期日を変える: 」に続けて、日付を話してください。']);
    // 計画に無い番号・済んだタスク・習慣は、変えずにわけを言う
    expect([withoutAsked(say(PLAN, '#99 を1週間早めて').state), say(PLAN, '#99 を1週間早めて').text]).toEqual([PLAN, '#99 というタスクは見当たりません。「全体を見せて」で番号を確かめてください。']);
    for (const [first, why] of [['#4 完了', '#4 はすでに完了しているので、期日は変えません。'], ['#4 毎日やる', '#4 は習慣なので、期日は使いません']] as const) {
      const from = say(PLAN, first).state;
      const t = say(from, '#4 を1週間早めて');
      expect([moved(from, t.state), t.text.startsWith(why)], first).toEqual([[], true]);
    }
  });

  it('★ 目標の期限も早められる (計画を逆算し直す)。長さを言わなければ聞く', () => {
    for (const [line, day] of [['期限を1週間早めて', '2027-06-17'], ['期限を1か月前倒しして', '2027-05-24'], ['目標の期限を1か月早めて', '2027-05-24'], ['期限を3月末に早めて', '2027-03-31']] as const) {
      const t = say(PLAN, line);
      expect([t.state.answers.due, t.text.startsWith(`📆 期限を ${day} に変えて、逆算し直しました。`)], line).toEqual([day, true]);
    }
    const ask = say(PLAN, '期限を早めて');
    expect(withoutAsked(ask.state)).toEqual(PLAN);
    expect(ask.text).toBe('まだ何も変えていません。目標の期限 (いまは 2027-06-24) を、どれだけ早めますか？\n・1日早める: 「期限を変える: 2027-06-23」\n・3日早める: 「期限を変える: 2027-06-21」\n・1週間早める: 「期限を変える: 2027-06-17」\n・1か月早める: 「期限を変える: 2027-05-24」\n下のボタンから 1 つ選べます。');
    expect(say(ask.state, '期限を変える: 2027-05-24').state.answers.due).toBe('2027-05-24');
    const later = say(PLAN, '期限を来年に早めて');
    expect([later.state, later.text]).toEqual([PLAN, '目標の期限 (いまは 2027-06-24) は、変えていません。「来年」が、いまより前の日として読めませんでした。「期限を変える: 」に続けて、日付を話してください。']);
  });

  it('★ 計画の確認中も早められる。何も変えなかった返事の後の「はい」では、確定しない', () => {
    const t = say(REVIEW, '#4 を1週間早めて');
    expect([t.state.phase, moved(REVIEW, t.state)]).toEqual(['review', ['4=2027-02-01']]);
    for (const line of ['#4 を早めて', '#4 を100日早めて', '#99 を1週間早めて']) {
      const none = say(REVIEW, line);
      expect(withoutAsked(none.state), line).toEqual(REVIEW);
      expect(say(none.state, 'はい').state.phase, line).toBe('review');
    }
  });

  it('★ 話の全部が早める頼みでなければ、読まない (問い・ほかの話・足す頼み)', () => {
    for (const line of ['#4 を1週間早めて？', '#4 を1週間早める？', '#4 を1週間早められる？', '#4 を1週間早めてもいい？', '#4 を早めに終わらせたい', '#4 をもっと早く', '#4 を1週間早めて、#5 は完了', '納品を1週間早めて', '1週間早めて', '追加: #4 を1週間早めて', '会議を早めてほしいと連絡する']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(moved(PLAN, t?.state ?? PLAN), line).toEqual([]);
      expect(t?.state?.answers.due ?? PLAN.answers.due, line).toBe(PLAN.answers.due);
    }
    // 延ばす頼みは、今までどおり
    expect(moved(PLAN, say(PLAN, '#4 を1週間延ばして').state)).toEqual(['4=2027-02-15']);
  });

  it('★ 済んだ報告と一緒に言っても、目標の期限を早める (直す前は「読み取れませんでした」と答えていた)', () => {
    const done = (s: CoachState): boolean => s.nodes.find((n) => n.id === 4)?.done === true;
    for (const line of ['#4 が終わったので期限を1か月早めて', '#4 は完了。期限を1か月前倒しして']) {
      const t = say(PLAN, line);
      expect([done(t.state), t.state.answers.due, t.text.includes('読み取れませんでした')], line).toEqual([true, '2027-05-24', false]);
    }
    // 長さが無ければ、済んだ報告を記録してから、どれだけ早めるかを聞く (期限は変えない)
    const ask = say(PLAN, '#4 が終わったので期限を早めて');
    expect([done(ask.state), ask.state.answers.due]).toEqual([true, '2027-06-24']);
    expect(ask.text).toContain('目標の期限 (いまは 2027-06-24) を、どれだけ早めますか？');
    expect(ask.suggestions).toContain('期限を変える: 2027-05-24');
    expect(say(ask.state, '期限を変える: 2027-05-24').state.answers.due).toBe('2027-05-24');
    // 計画の確認中: 済んだ報告は確定の後に話してもらい、期限は早める
    const review = say(REVIEW, '#4 が終わったので期限を1か月早めて');
    expect([review.state.phase, done(review.state), review.state.answers.due]).toEqual(['review', false, '2027-05-24']);
    expect(review.text).toContain('「#4 完了」は、計画を確定した後に話してください (まだ何も記録していません)。');
  });

  it('★ 動かした直後の「もう1週間早めて」は、動かしたばかりのタスクの話 (直す前は、コーチが応えなかった)', () => {
    const first = say(PLAN, '#4 を1週間早めて').state;
    for (const [line, day] of [
      ['もう1週間早めて', '2027-01-25'],
      ['さらに3日前倒しして', '2027-01-29'],
      ['あと1日早めてください', '2027-01-31'],
      ['1週間早めて', '2027-01-25'],
    ] as const) {
      const t = say(first, line);
      expect(moved(first, t.state), line).toEqual([`4=${day}`]);
      expect(t.text, line).toContain(`の期日を 2027-02-01 から ${day} に変えました。`);
    }
    // 続けて言える。直後の「元に戻して」は、ひとつ前の日へ戻す
    const twice = say(say(first, 'もう1週間早めて').state, 'さらに3日早めて');
    expect(due(twice.state, 4)).toBe('2027-01-22');
    expect(due(say(twice.state, '元に戻して').state, 4)).toBe('2027-01-25');
    // 延ばした直後でも、動かしたばかりのタスクを早める。2 つ動かした直後は、2 つとも
    expect(moved(PLAN, say(say(PLAN, '#4 を1週間延ばして').state, 'もう3日早めて').state)).toEqual(['4=2027-02-12']);
    const both = say(PLAN, '#4 と #5 を3日早めて').state;
    expect(moved(both, say(both, 'もう3日早めて').state)).toEqual(['4=2027-02-02', '5=2027-02-02']);
    // 長さを言わなければ、変えずに、動かしたばかりのタスクをどれだけ早めるかを聞く
    const ask = say(first, 'もう少し早めて');
    expect([moved(first, ask.state), ask.text.startsWith('まだ何も変えていません。#4 の期日 (いまは 2027-02-01) を、どれだけ早めますか？')]).toEqual([[], true]);
    expect(say(first, 'もっと早めて').text).toBe(ask.text);
    // 済ませた物は、動かしたばかりでも早めない (目標の期限のことかを確かめる)
    const done = say(first, '#4 完了').state;
    const asked = say(done, 'もう1週間早めて');
    expect([moved(done, asked.state), asked.text.startsWith('目標の期限を 1週間早めるなら、')]).toEqual([[], true]);
    // 頭の言葉も長さも無い「早めて」・問いは、動かした直後でも読まない
    for (const line of ['早めて', 'もう1週間早めて？', 'もう1週間早めてもらえますか？']) expect(coachTurn(first, line, TODAY), line).toBeNull();
  });

  it('★ 動かしたばかりのタスクが無ければ、目標の期限のことかを確かめる (「はい」で早める。長さが無ければ読まない)', () => {
    const t = say(PLAN, 'もう1週間早めて');
    expect([moved(PLAN, t.state), t.state.answers.due, t.state.dueFor?.yes]).toEqual([[], '2027-06-24', '期限を1週間早めて']);
    expect(t.text).toBe('目標の期限を 1週間早めるなら、「期限を1週間早めて」と話してください (2027-06-24 から 2027-06-17 になります)。期限はまだ変えていません。');
    expect(t.suggestions).toEqual(['期限を1週間早めて', '全体を見せて']);
    expect(say(t.state, 'はい').state.answers.due).toBe('2027-06-17');
    expect(say(t.state, '期限を1週間早めて').state.answers.due).toBe('2027-06-17');
    // 期限を早めた直後の「もう1か月早めて」も、確かめてから
    const goal = say(PLAN, '期限を1か月早めて').state;
    const again = say(goal, 'もう1か月早めて');
    expect([again.state.answers.due, again.text.includes('(2027-05-24 から 2027-04-24 になります)')]).toEqual(['2027-05-24', true]);
    // 計画の確認中: 確かめた後の「はい」は、期限を早める (計画は確定しない)
    const review = say(say(REVIEW, '1週間早めて').state, 'はい').state;
    expect([review.phase, review.answers.due]).toEqual(['review', '2027-06-17']);
    // 長さの無い話・今日より前になる話・問いは、読まない
    for (const line of ['もう少し早めて', 'もっと早めて', '早めて', 'もう10年早めて', 'もう1週間早めて？']) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
  });
});
