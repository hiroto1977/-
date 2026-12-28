/**
 * ゴールコーチ: **使える時間を変える 1 手** (「使える時間を2時間に変えて」「今日は30分しかない」) (2026-12-28)。
 *
 * 直す前は、どの言い方にもコーチが応えなかった (使える時間は、聞き取りの答えのまま変える手が無かった)。
 *
 * - 毎日の時間: 聞き取りの答えを書き換える (15 分〜12 時間)。タスクも期日も変えない。計画の確認中でも変えられる。
 * - 今日だけの時間: 今日の予定だけを、その時間で組み直す (5 分〜12 時間)。明日からは、ふだんの時間に戻る。
 * - 話のぜんぶがその頼みのときだけ読む。問い・ほかの話に混ざった形は読まない。
 * - 変えた後は、返事に書いた言い方でも、すぐ次の「元に戻して」でも戻せる。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, dailyPlan, parseDailyMinutes, sanitizeCoachState, type CoachState, type CoachTurn } from '../goalCoach';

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
const budget = (s: CoachState, day = TODAY): number => dailyPlan(s, day).budget;
/** 変わってよい欄 (毎日の時間の答え・今日だけの時間) のほかの、計画の中身。 */
const rest = (s: CoachState): string => JSON.stringify([s.nodes, { ...s.answers, hours: '' }, s.phase, s.rest, s.dueFor, s.splitFor]);
const FIRST = '☐ #4 直近 3 か月の売上と費用を一覧にする (40分・〜2027-02-08)\n';
const DAILY_30 = `1 日に使える時間を 60 分から 30 分に変えました。タスクも期日も変えていません。\n戻すなら「使える時間を 60分に変える」と話してください。\n\n📅 2026-12-24 の予定 (使える時間 30 分のうち 40 分)\n${FIRST}\n終わったら`;
const TODAY_30 = `今日 (2026-12-24) だけ、使える時間を 30 分にしました (ふだんは 60 分)。明日からは、ふだんの時間に戻ります。期日も計画も変えていません。\n戻すなら「今日の時間を元に戻す」と話してください。\n\n📅 2026-12-24 の予定 (今日だけの時間 30 分のうち 40 分)\n${FIRST}\n終わったら`;

describe('ゴールコーチ: 毎日の使える時間を変える', () => {
  it('★ 「使える時間を30分に変えて」で、毎日の時間だけが変わる (直す前は、コーチが応えなかった)', () => {
    for (const line of ['使える時間を30分に変えて', '使える時間は30分に', '1日に使える時間を30分に減らして', '毎日の時間を30分にして', '平日の作業時間を30分にする', '1日30分にして', '毎日30分に変えたい', '1日の時間を30分へ変更してください。', '取れる時間を30分にします']) {
      const t = say(PLAN, line);
      expect([t.state.answers.hours, budget(t.state), rest(t.state), t.state.spare, t.text.startsWith(DAILY_30), t.suggestions[0]], line).toEqual(['30分', 30, rest(PLAN), undefined, true, '使える時間を 60分に変える']);
    }
  });

  it('書き換えた答えは、聞き取りと同じ書き方で、同じ分に読める (15 分〜12 時間のどの分でも)。幅の端は受ける', () => {
    for (let m = 15; m <= 720; m += 1) {
      if (m === 60) continue;
      const s = say(PLAN, `1日${m}分にして`).state;
      expect([s.answers.hours, parseDailyMinutes(s.answers.hours ?? ''), budget(s)], String(m)).toEqual([`${m}分`, m, m]);
    }
    expect(say(PLAN, '使える時間を12時間に変えて').state.answers.hours).toBe('720分');
    expect(say(PLAN, '使える時間を1時間半に変えて').state.answers.hours).toBe('90分');
    expect(say(PLAN, '使える時間を2時間15分に変えて').state.answers.hours).toBe('135分');
  });

  it('幅の外・同じ時間には、何も変えずに答える', () => {
    for (const line of ['使える時間を10分にして', '使える時間を0分に変えて', '1日13時間にして', '使える時間を721分に変えて']) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual(['1 日に使える時間は、15 分〜12 時間で言ってください (いまは 60 分)。何も変えていません。', ['今日の予定', '全体を見せて'], JSON.stringify(PLAN)]);
    }
    const same = say(PLAN, '使える時間を1時間に変えて');
    expect([same.text, JSON.stringify(same.state)]).toEqual(['1 日に使える時間は、もう 60 分です。何も変えていません。', JSON.stringify(PLAN)]);
  });

  it('新しい時間を言わない頼みには、いまの時間を言って聞く。出した言い方は、そのまま話すと効く', () => {
    for (const line of ['使える時間を変えたい', '1日の時間を増やしたい', '使える時間を減らして', '毎日の作業時間を変更してください']) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual([
        '1 日に使える時間は、いま 60 分です。何分にしますか？ 「使える時間を 30分に変える」のように話してください (15 分〜12 時間)。何も変えていません。',
        ['使える時間を 30分に変える', '使える時間を 120分に変える', '今日の予定', '全体を見せて'],
        JSON.stringify(PLAN),
      ]);
    }
    // いまと同じ時間は、候補に出さない
    const half = say(PLAN, '使える時間を30分に変えて').state;
    const t = say(half, '使える時間を変えたい');
    expect(t.suggestions.slice(0, 2)).toEqual(['使える時間を 60分に変える', '使える時間を 120分に変える']);
    expect(budget(say(half, String(t.suggestions[1])).state)).toBe(120);
  });

  it('★ 戻し方: 返事に書いた言い方でも、すぐ次の「元に戻して」でも、変える前に戻る', () => {
    const changed = say(PLAN, '使える時間を30分に変えて');
    expect(budget(say(changed.state, String(changed.suggestions[0])).state)).toBe(60);
    for (const line of ['元に戻して', '使える時間を元に戻して', 'やっぱり戻して']) {
      const back = say(changed.state, line);
      expect([JSON.stringify(back.state), back.text.startsWith(`↩ 1 日に使える時間を 60 分に戻しました。\n\n📅 2026-12-24 の予定 (使える時間 60 分のうち 60 分)\n${FIRST}`)], line).toEqual([JSON.stringify(PLAN), true]);
    }
    // 期日の話は、この戻し方では読まない
    expect(budget(coachTurn(changed.state, '期日を元に戻して', TODAY)?.state ?? changed.state)).toBe(30);
  });

  it('計画の確認中でも変えられる (進めてよいかを、続けて聞く)。「元に戻して」でも戻る', () => {
    const t = say(REVIEW, '使える時間を2時間に変えて');
    expect([t.text, t.suggestions, t.state.phase, t.state.answers.hours, rest(t.state)]).toEqual([
      '1 日に使える時間を 60 分から 120 分に変えました。タスクも期日も変えていません。\n戻すなら「使える時間を 60分に変える」と話してください。\n\nこの計画で進めてよければ「進めて」と答えてください。',
      ['進めて', '見直して', 'やり直し'],
      'review',
      '120分',
      rest(REVIEW),
    ]);
    expect(budget(say(t.state, '進めて').state)).toBe(120);
    const back = say(t.state, '元に戻して');
    expect([back.text, back.state.phase, back.state.answers.hours]).toEqual(['↩ 1 日に使える時間を 60 分に戻しました。\n\nこの計画で進めてよければ「進めて」と答えてください。', 'review', '60分']);
  });

  it('期限までの時間が足りないときは、そう言う。足りるようになったら、そう言う', () => {
    const tight = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '2週間後', '15分', '月次の売上', 'なし', '進めて']);
    const still = say(tight, '使える時間を20分に変えて').text;
    expect(still).toContain('に変えました。タスクも期日も変えていません。\n⚠ 必要な作業は');
    expect(still).toContain('で、足りません。');
    expect(say(tight, '使える時間を2時間に変えて').text).toContain('に変えました。タスクも期日も変えていません。\n必要な作業は、期限までに使える時間に収まります。\n戻すなら「使える時間を 15分に変える」と話してください。');
  });
});

describe('ゴールコーチ: 今日だけの使える時間', () => {
  it('★ 「今日は30分しかない」で、今日の予定だけを、その時間で組み直す (直す前は、コーチが応えなかった)', () => {
    for (const line of ['今日は30分しかない', '今日は30分だけ', '今日は30分しかできない', '今日は時間が30分しかありません', '今日だけ30分にして', '本日は30分だけです', '今日は30分だけやる', '今日は、30分しか取れない。', '今日は使える時間が30分だけ']) {
      const t = say(PLAN, line);
      expect([t.state.spare, budget(t.state), budget(t.state, '2026-12-25'), JSON.stringify({ ...t.state, spare: undefined }), t.text.startsWith(TODAY_30), t.suggestions[0]], line).toEqual([{ day: TODAY, minutes: 30 }, 30, 60, JSON.stringify(PLAN), true, '今日の時間を元に戻す']);
    }
    expect(say(PLAN, '今日は2時間使える').state.spare).toEqual({ day: TODAY, minutes: 120 });
    expect(say(PLAN, '今日は1時間半できる').state.spare).toEqual({ day: TODAY, minutes: 90 });
    expect(say(PLAN, '今日は5分だけ').state.spare).toEqual({ day: TODAY, minutes: 5 });
    expect(say(PLAN, '今日は12時間使える').state.spare).toEqual({ day: TODAY, minutes: 720 });
    // 印の日は、話した日 (始めた日ではない)
    expect(coachTurn(PLAN, '今日は30分だけ', '2026-12-25')?.state?.spare).toEqual({ day: '2026-12-25', minutes: 30 });
  });

  it('★ 戻し方: 「今日の時間を元に戻す」でも、すぐ次の「元に戻して」でも、ふだんの時間に戻る', () => {
    const short = say(PLAN, '今日は30分しかない');
    for (const line of ['今日の時間を元に戻す', '今日の使える時間を元に戻してください', '今日は1時間使える']) {
      const back = say(short.state, line);
      expect([JSON.stringify(back.state), back.text.startsWith(`今日の使える時間を、ふだんの 60 分に戻しました。\n\n📅 2026-12-24 の予定 (使える時間 60 分のうち 60 分)\n${FIRST}`)], line).toEqual([JSON.stringify(PLAN), true]);
    }
    const undone = say(short.state, '元に戻して');
    expect([JSON.stringify(undone.state), undone.text.startsWith('↩ ひとつ前の状態に戻しました (今日の使える時間を戻しました)。\n\n📅 2026-12-24 の予定 (使える時間 60 分のうち 60 分)\n')]).toEqual([JSON.stringify(PLAN), true]);
    const none = say(PLAN, '今日の時間を元に戻す');
    expect([none.text, JSON.stringify(none.state)]).toEqual(['今日の使える時間は、ふだんの 60 分のままです。何も変えていません。', JSON.stringify(PLAN)]);
  });

  it('同じ時間・幅の外には、何も変えずに答える', () => {
    const short = say(PLAN, '今日は30分しかない').state;
    const cases: readonly (readonly [CoachState, string, string])[] = [
      [PLAN, '今日は1時間だけ', '今日の使える時間は、ふだんと同じ 60 分です。何も変えていません。'],
      [short, '今日は30分だけ', '今日の使える時間は、もう 30 分です。何も変えていません。'],
      [PLAN, '今日は0分しかない', '今日の使える時間は、5 分〜12 時間で言ってください。今日は休むなら「今日は何もしない」と話してください。何も変えていません。'],
      [PLAN, '今日は4分だけ', '今日の使える時間は、5 分〜12 時間で言ってください。今日は休むなら「今日は何もしない」と話してください。何も変えていません。'],
      [PLAN, '今日は13時間使える', '今日の使える時間は、5 分〜12 時間で言ってください。何も変えていません。'],
    ];
    for (const [from, line, text] of cases) {
      const t = say(from, line);
      expect([t.text, JSON.stringify(t.state)], line).toEqual([text, JSON.stringify(from)]);
    }
  });

  it('時間を言わない「今日は時間がない」には、何分使えるかを聞く。出した言い方は、そのまま話すと効く', () => {
    for (const line of ['今日は時間がない', '今日はあまり時間が取れません', '今日は時間が少ないです', '本日は、ほとんど時間がありません']) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, JSON.stringify(t.state)], line).toEqual([
        '今日は何分使えますか？ 「今日は30分だけ」のように話すと、今日の予定をその時間で組み直します (ふだんは 60 分)。今日は休むなら「今日は何もしない」と話してください。何も変えていません。',
        ['今日は30分だけ', '今日は15分だけ', '今日は何もしない', '今日の予定'],
        JSON.stringify(PLAN),
      ]);
      expect(say(t.state, String(t.suggestions[1])).state.spare?.minutes, line).toBe(15);
    }
    // いまの今日の時間は、候補に出さない
    const short = say(PLAN, '今日は30分しかない').state;
    expect(say(short, '今日は時間がない').suggestions.slice(0, 2)).toEqual(['今日は15分だけ', '今日は45分だけ']);
  });

  it('毎日の時間を変えても、今日だけの時間は、そのまま (予定の見出しに出る)', () => {
    const short = say(PLAN, '今日は30分しかない').state;
    const t = say(short, '使える時間を2時間に変えて');
    expect([t.state.spare, budget(t.state), budget(t.state, '2026-12-25')]).toEqual([{ day: TODAY, minutes: 30 }, 30, 120]);
    expect(t.text).toContain('📅 2026-12-24 の予定 (今日だけの時間 30 分のうち 40 分)');
  });

  it('今日だけの時間は、ほかの手の後も残る。保存して読み直せる。読めない値は、その欄だけを捨てる', () => {
    const short = say(PLAN, '今日は30分しかない').state;
    const asked = say(short, '#4 できなかった').state;
    expect([asked.splitFor, asked.spare]).toEqual([4, { day: TODAY, minutes: 30 }]);
    expect(say(asked, 'いいえ').state.spare).toEqual({ day: TODAY, minutes: 30 });
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(short)))).toEqual(short);
    for (const spare of [{ day: TODAY, minutes: 4 }, { day: TODAY, minutes: 721 }, { day: TODAY, minutes: 30.5 }, { day: TODAY, minutes: '30' }, { day: 'きょう', minutes: 30 }, { day: '2026-02-31', minutes: 30 }, { minutes: 30 }, 'x', null]) {
      expect(sanitizeCoachState(JSON.parse(JSON.stringify({ ...PLAN, spare }))), JSON.stringify(spare)).toEqual(PLAN);
    }
  });

  it('期日を聞かれている途中でも読み、聞いた印は外す', () => {
    const asked = say(PLAN, '#4 を30分延ばして').state;
    expect(asked.dueFor).toBeDefined();
    expect(say(asked, '今日は30分だけ').state.dueFor).toBeUndefined();
    expect(say(asked, '使える時間を30分に変えて').state.dueFor).toBeUndefined();
  });

  it('計画の確認中は、変えずに、確定した後に使えると言う (続く「はい」では確定しない)', () => {
    for (const line of ['今日は30分しかない', '今日は時間がない', '今日の時間を元に戻す']) {
      const t = say(REVIEW, line);
      expect([t.text, t.suggestions, t.state.spare, t.state.phase], line).toEqual(['今日の予定は、計画を確定した後に使えます。何も変えていません。', ['進めて', '見直して', 'やり直し'], undefined, 'review']);
      expect(say(t.state, 'はい').state.phase, line).toBe('review');
    }
  });
});

describe('ゴールコーチ: 使える時間を変える話として読まない物', () => {
  it('★ 問い・ほかの話に混ざった形・言い切らない形は、使える時間を変えない (この係の返事も出さない)', () => {
    const lines = [
      '今日は30分しかないけど頑張る',
      '今日は30分しかない？',
      '今日は30分しかないので #4 を完了',
      '今日は #4 を30分だけやる',
      '明日は30分しかない',
      '今日は30分後に出かける',
      '今日は30分',
      '今日は30分だけでいい？',
      '今日は時間がないわけではない',
      '今日は時間がないので休みたい',
      '今日の時間',
      '今日の時間を教えて',
      '使える時間',
      '勉強に使える時間は？',
      '勉強に使える時間を教えて',
      '使える時間を30分にしてもいい？',
      '使える時間を30分にしないで',
      '部長が使える時間を30分にしてと言った',
      '勉強の時間を増やして',
      '時間を30分にして',
      '1日30分',
      '1日30分歩く',
      '毎日30分読書する',
      'ついでに使える時間を30分にして',
      'ついでに使える時間を変えたい',
      'ついでに今日は30分だけ',
      'ついでに今日は時間がない',
      'ついでに今日の時間を元に戻す',
      '使える時間を変えたいけど迷う',
      '今日の時間を元に戻すべき？',
    ];
    const SAYS = ['1 日に使える時間', '今日の使える時間', '今日は何分使えますか', '使える時間を'];
    const brief = (s: CoachState | null | undefined): string => JSON.stringify([(s ?? PLAN).answers, (s ?? PLAN).spare]);
    for (const line of lines) {
      const t = coachTurn(PLAN, line, TODAY);
      expect([brief(t?.state), SAYS.filter((v) => (t?.text ?? '').includes(v))], line).toEqual([brief(PLAN), []]);
    }
  });

  it('終了の案内の後でも、時間・名前を変える頼みは、その頼みとして読む (聞き取りの途中は、前からの読みのまま)', () => {
    const noted = say(PLAN, 'コーチをやめようか迷ってる').state;
    expect(noted.dueFor?.farewell).toBeTruthy();
    expect(budget(say(noted, '使える時間を2時間に変えて').state)).toBe(120);
    expect(say(noted, '#4 を30分に変えて').state.nodes.find((n) => n.id === 4)?.minutes).toBe(30);
    expect(say(say(REVIEW, 'コーチをやめようか迷ってる').state, '使える時間を2時間に変えて').state.answers.hours).toBe('120分');
    const mid = say(talk(null, SEED.slice(0, 2)), 'コーチをやめようか迷ってる').state;
    const t = say(mid, '使える時間を2時間に変えて');
    expect([t.text.startsWith('コーチは終了していません。'), JSON.stringify(t.state.answers)]).toEqual([true, JSON.stringify(mid.answers)]);
  });

  it('聞き取りの途中は、質問への答えとして読む', () => {
    const mid = talk(null, SEED.slice(0, 2));
    for (const line of ['使える時間を30分に変えて', '今日は30分しかない']) {
      const t = say(mid, line);
      expect([t.state.phase, t.state.spare, t.text.includes('使える時間を')], line).toEqual(['interview', undefined, false]);
    }
  });
});
