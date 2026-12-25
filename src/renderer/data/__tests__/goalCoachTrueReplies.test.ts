/**
 * ゴールコーチの**返事の文が、その場の事実と合い、案内したとおりに話せば通じる**ことの検査
 * (2026-12-24 · 利用者の答え「終わったらマージして進めて」——「コーチの返事の文が実際と食い違う 8 件を直しますか？」)。
 *
 * 決まりは 2 つ: ① していない事・残っている物を取り違えて言わない ② 「」で名指しした言い方とボタンは、その状態で実際に働く。
 */
import { describe, expect, it } from 'vitest';
import { MAX_NODES, coachTurn, critique, dailyPlan, sanitizeCoachState, weeklyReview, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';
import { addIsoDays } from '../../../shared/isoDate';

const TODAY = '2026-12-23';
const day = (n: number): string => {
  const d = addIsoDays(TODAY, n);
  if (d === null) throw new Error(`日付を作れない: ${n}`);
  return d;
};
function say(state: CoachState | null, line: string, today: string = TODAY): CoachTurn & { readonly state: CoachState } {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
}
/** 会話だけで作る計画 (経営者・障害なし)。 */
function review(due = '2027-06-30', measure = '月次の売上が 100 万円を超えること', today = TODAY, goal = '売上を伸ばす'): CoachState {
  let s: CoachState | null = null;
  for (const l of ['目標を決めたい', '1', goal, '家族との時間を増やしたいから', due, '1時間', measure, 'なし']) s = say(s, l, today).state;
  if (s?.phase !== 'review') throw new Error(`確認の段階でない: ${s?.phase}`);
  return s;
}
const active = (...a: Parameters<typeof review>): CoachState => say(review(...a), '進めて', a[2] ?? TODAY).state;
const tasks = (s: CoachState): readonly GoalNode[] => s.nodes.filter((n) => n.kind === 'task');
/** 指定したタスクだけを残して、会話で全部完了にする。最後の返事を返す。 */
function finish(from: CoachState, keep: readonly number[] = []): CoachTurn & { readonly state: CoachState } {
  let t: (CoachTurn & { readonly state: CoachState }) | null = null;
  for (const n of tasks(from)) if (!keep.includes(n.id)) t = say(t?.state ?? from, `#${n.id} 完了`);
  if (t === null) throw new Error('完了にする物が無い');
  return t;
}
const messages = (s: CoachState, today = TODAY): string => critique(s, today).map((c) => c.message).join('\n');
/** 上限いっぱいまで、未完了のタスクを足した計画。 */
function full(s: CoachState): CoachState {
  const parent = s.nodes.find((n) => n.kind === 'milestone')?.id ?? null;
  const add = MAX_NODES - s.nodes.length;
  const extra = Array.from({ length: add }, (_, i): GoalNode => ({ id: s.nextId + i, parent, kind: 'task', title: `足した物 ${i}`, due: s.nodes.find((n) => n.kind === 'goal')?.due ?? null, minutes: 30, done: false }));
  const out = { ...s, nodes: [...s.nodes, ...extra], nextId: s.nextId + add };
  expect(sanitizeCoachState(JSON.parse(JSON.stringify(out)))).toEqual(out);
  return out;
}
const START_AGAIN = '「やり直し」と話しかけてください';

describe('すべて完了したあと', () => {
  it('★ 次の目標の始め方は、実際に始まる言い方で言う (「目標を決めたい」では始まらない)', () => {
    const t = finish(active());
    expect(t.text).toContain('すべてのタスクが完了しました');
    expect(t.text).toContain(START_AGAIN);
    expect(t.suggestions).toContain('やり直し');
    expect(say(t.state, 'やり直し').state.phase).toBe('persona');
    // 直す前に案内していた言葉は、計画が残っている間はコーチが受けない
    expect(coachTurn(t.state, '目標を決めたい', TODAY)?.state?.phase).not.toBe('persona');
    expect(t.text).not.toContain('「目標を決めたい」');
  });

  it('★ タスクを済ませただけで「目標は達成済み」とは言わない', () => {
    const t = say(finish(active()).state, '今日の予定');
    expect(t.text).toContain('未完了のタスクはありません。');
    expect(t.text).toContain(START_AGAIN);
    expect(t.text).not.toContain('達成済み');
  });

  it('★ 習慣が残っていれば「すべて」と言わず、残る習慣を予定として見せる', () => {
    const base = active();
    const id = tasks(base)[0]?.id ?? 0;
    const t = finish(say(base, `#${id} 毎日やる`).state, [id]);
    expect(t.text).toContain('習慣のほかのタスクは、すべて完了しました');
    expect(t.text).toContain(`☐ #${id} `);
    expect(t.suggestions).toContain(`✅ #${id} できた`);
    // その習慣も済ませた日は、次の周期に戻ることを言う。翌日には本当に戻る
    const done = say(t.state, `#${id} できた`);
    const plan = say(done.state, '今日の予定');
    expect(plan.text).toContain('今日やる分は済んでいます');
    expect(plan.text).toContain('次の周期が来ると予定に戻ります');
    expect(dailyPlan(done.state, day(1)).items.map((n) => n.id)).toEqual([id]);
  });

  it('★ 「できなかった」には、番号を言わせず、割れる物が無いことを言う', () => {
    const t = say(finish(active()).state, 'できなかった');
    expect(t.text).toBe('小さく割れる未完了のタスクはありません (完了した物と習慣は割りません)。');
  });
});

describe('期限の見直し', () => {
  it('★ 始めて日が経ってから近い期限へ変えても、延ばして置いたことを言う', () => {
    const s = active('2027-06-30', undefined, '2026-12-01');
    const t = say(s, `期限を変える: ${day(3)}`);
    expect(t.state.nodes.find((n) => n.kind === 'goal')?.due).toBe(day(7));
    expect(t.text).toContain('逆算は 7 日に延ばして置いています');
    // 対照: 7 日後なら延ばしていないので言わない
    const exact = say(s, `期限を変える: ${day(7)}`);
    expect(exact.state.nodes.find((n) => n.kind === 'goal')?.due).toBe(day(7));
    expect(exact.text).not.toContain('延ばして置いています');
  });

  it('★ 過ぎた期限に「期限までに使えるのは」と続けない', () => {
    const s = active(day(8));
    const past = messages(s, day(9));
    expect(past).toContain('はすでに過ぎています');
    expect(past).not.toContain('期限までに使えるのは');
    // 標本: 過ぎる前の日には、足りない時間を言う
    expect(messages(s, day(7))).toContain('期限までに使えるのは');
  });

  it('★ 期日を過ぎた未完了が在れば、見直しがその件数と、実際に働く次の手を言う', () => {
    const s = active();
    const late = dailyPlan(s, '2027-03-01').overdue;
    expect(late.length).toBeGreaterThan(0);
    const id = late[0]?.id ?? 0;
    const review1 = say(s, '見直して', '2027-03-01').text;
    expect(review1).toContain(`期日を過ぎた未完了が ${late.length} 件あります。`);
    expect(review1).toContain(`「#${id} できなかった」`);
    const plan = say(s, '今日の予定', '2027-03-01').text;
    expect(plan).toContain(`期日を過ぎた未完了が ${late.length} 件あります。`);
    expect(plan).toContain(`「#${id} できなかった」`);
    expect(say(s, `#${id} できなかった`, '2027-03-01').state.splitFor).toBe(id);
    // 対照: 過ぎた物が無い日は、どちらも言わない
    expect(messages(s)).not.toContain('期日を過ぎた');
    expect(say(s, '今日の予定').text).not.toContain('期日を過ぎた');
  });
});

describe('達成を測る数字', () => {
  it('★ 量の名前だけの答え (「1 週間に学んだ時間」「1 件あたりの利益」) の 1 は、目標の数字と数えない', () => {
    for (const m of ['1 週間に学んだ時間', '1 週間に勉強した時間', '1日に読んだページ数', '１か月に会った人の数', '1 件あたりの利益', '1人当たりの売上', '1 時間あたりの収入の額', '1 件あたりにかかる時間']) {
      expect(messages(review(undefined, m)), m).toContain('達成の判断に数字がありません');
    }
  });

  it('対照: 目標の数字が在れば言わない (単位の 1 と並んでいても・1 そのものが目標でも)', () => {
    for (const m of ['1 週間に 3 回', '1日に30分', '1件あたり500円の利益', '1位になること', '11週間に会った人が増える', '売上を1割増やす', '2027年1月に合格', '第1志望に合格', '会議を 1 時間に短縮する', '1時間に収まったか', '1日ごとに運動する', '1週間ごとに記事を公開する', '来年の1月あたりに開業する', '納期を1週間に縮める', '1月に開業する', '来年 1 月に出版する', '休肝日を週1日にする', '残業を月に1時間に抑える']) {
      expect(messages(review(undefined, m)), m).not.toContain('達成の判断に数字がありません');
    }
    // 測り方に無くても、目標の側に在れば言わない
    expect(messages(review(undefined, '売上', TODAY, '売上を月 100 万円にする'))).not.toContain('達成の判断に数字がありません');
  });
});

describe('上限いっぱいの計画', () => {
  it('★ 足せない・割れない・作り直せないときは、コーチに無い「整理」ではなく、実際に働く「やり直し」を案内する', () => {
    const s = full(active());
    const id = tasks(s).find((n) => n.minutes >= 20)?.id ?? 0;
    const grown = { ...s, nodes: s.nodes.filter((n) => n.id !== tasks(s)[0]?.id) };
    const tries = [say(s, '追加: もう一つ'), say(s, `#${id} できなかった 大きすぎた`), say({ ...grown, nodes: [...grown.nodes, { ...(s.nodes[s.nodes.length - 1] as GoalNode), id: s.nextId }], nextId: s.nextId + 1 }, '期限を変える: 2027-09-30')];
    for (const t of tries) {
      expect(t.text).toContain(`(上限 ${MAX_NODES})`);
      expect(t.text).toContain('「やり直し」で最初から作り直してください (今の計画は消えます)');
      expect(t.text).not.toContain('整理');
      expect(t.state.nodes).toHaveLength(MAX_NODES);
      expect(say(t.state, 'やり直し').state.phase).toBe('persona');
    }
  });
});

describe('確認中のボタン', () => {
  it('★ 「同じです」の返事のボタンは、確認中に実際に働く物だけ', () => {
    const s = review();
    for (const line of ['目標を変える: 売上を伸ばす', '期限を変える: 2027-06-30']) {
      const t = say(s, line);
      expect(t.text, line).toContain('変えていません');
      expect(t.suggestions, line).toEqual(['進めて', '見直して', 'やり直し']);
      expect(say(t.state, '進めて').state.phase).toBe('active');
    }
    // 対照: 進めた後は、予定と全体のボタン
    expect(say(active(), '目標を変える: 売上を伸ばす').suggestions).toEqual(['今日の予定', '全体を見せて']);
  });
});

describe('印と、習慣の言い方', () => {
  it('★ 優先度を下げたタスクには、予定でも全体でも ⬇ が付く', () => {
    const s = active();
    const id = tasks(s)[0]?.id ?? 0;
    const down = say(s, `#${id} 優先度を下げて`).state;
    const line = (text: string): string => text.split('\n').find((l) => l.includes(`#${id} `)) ?? '';
    const wide = { ...down, answers: { ...down.answers, hours: '8時間' } };
    expect(line(say(wide, '今日の予定').text)).toMatch(/⬇$/u);
    expect(line(say(wide, '全体を見せて').text)).toMatch(/⬇$/u);
    expect(line(say({ ...wide, nodes: s.nodes }, '今日の予定').text)).not.toMatch(/[⬆⬇]/u);
  });

  it('★ 毎週の習慣は「今週の分」、毎日の習慣は「今日の分」と言う', () => {
    const s = active();
    const id = tasks(s)[0]?.id ?? 0;
    const weekly = say(say(s, `#${id} 毎週やる`).state, `#${id} できた`).state;
    expect(say(weekly, `#${id} できた`, day(3)).text).toContain('は今週の分がすでに完了しています');
    const daily = say(say(s, `#${id} 毎日やる`).state, `#${id} できた`).state;
    expect(say(daily, `#${id} できた`).text).toContain('は今日の分がすでに完了しています');
    // 振り返りは「今日済ませた物」を数える —— 3 日前に済ませた毎週の習慣は入らない
    expect(say(weekly, '今週の振り返り', day(3)).text).toContain('・習慣: 1 件 (今日済ませた物 0 件)');
    expect(say(weekly, '今週の振り返り').text).toContain('・習慣: 1 件 (今日済ませた物 1 件)');
  });
});

describe('今週の振り返り: 期間の経過を出せないとき', () => {
  it('★ 理由を取り違えず、「遅れていません」とも言わない', () => {
    const s = active();
    const withDue = (due: string | null): CoachState => ({ ...s, answers: due === null ? { ...s.answers, due: undefined } : { ...s.answers, due }, nodes: s.nodes.map((n) => (n.kind === 'goal' ? { ...n, due } : n)) });
    for (const [state, reason] of [
      [withDue(null), '期限が無いので'],
      [withDue(TODAY), '期限が始めた日より後になっていないので'],
      [{ ...s, startedOn: 'いつか' }, '日付を読めないので'],
    ] as const) {
      const text = say(state, '今週の振り返り').text;
      expect(text).toContain(`・期間の経過: ${reason}算出していません`);
      expect(text).toContain('遅れているかどうかは言えません');
      expect(text).not.toContain('遅れていません');
    }
    // 全部済んでいれば、経過を出せなくても遅れてはいない
    expect(say(finish(active(TODAY)).state, '今週の振り返り').text).not.toContain('遅れているかどうかは言えません');
    // 標本: 出せるときは数で言い、遅れていなければそう言う
    expect(weeklyReview(s, TODAY).elapsedPct).toBe(0);
    expect(say(say(s, `#${tasks(s)[0]?.id} 完了`).state, '今週の振り返り').text).toContain('進みは今のところ遅れていません');
  });
});

describe('今週の振り返り: 進みの言い方', () => {
  it('★ 1 件も済んでいない・経過より低いときは「遅れていません」「順調」と言わない', () => {
    const s = active(day(30));
    const none = say(s, '今週の振り返り', day(6)).text;
    expect(none).toContain('完了したタスクはまだありません');
    expect(none).not.toContain('順調');
    const one = say(s, `#${tasks(s)[0]?.id} 完了`).state;
    const behind = weeklyReview(one, day(6));
    expect((behind.elapsedPct ?? 0) - (behind.donePct ?? 0)).toBeGreaterThan(0);
    expect(behind.question).toContain(`${(behind.elapsedPct ?? 0) - (behind.donePct ?? 0)} ポイント低いです`);
    // 標本: 済ませた割合が経過以上なら、遅れていないと言う
    expect(weeklyReview(one, TODAY).question).toContain('遅れていません');
  });
});

describe('期限の数え方と、過ぎたあとの変更', () => {
  it('★ 答えた期限を過ぎたら、振り返りは「遅れていません」と言わない (逆算を延ばして置いた期日で数えない)', () => {
    let s = active(day(1));
    for (const n of tasks(s).slice(0, 6)) s = say(s, `#${n.id} 完了`).state;
    const t = say(s, '今週の振り返り', day(2)).text;
    expect(t).toContain('・期間の経過: 100%');
    expect(t).toContain(`期限 ${day(1)} を過ぎて、未完了が 6 件残っています。`);
    expect(t).not.toContain('遅れていません');
    // 標本: 期限の当日は、過ぎたとは言わない
    expect(say(s, '今週の振り返り', day(1)).text).not.toContain('を過ぎて');
  });

  it('★ 例に挙げる期限の言い方は、いつ打っても断られない (決め打ちの日付を案内しない)', () => {
    for (const now of [TODAY, '2027-01-04', '2027-04-01']) {
      let s: CoachState | null = null;
      for (const l of ['目標を決めたい', '1', '売上を伸ばす', '家族との時間を増やしたいから']) s = say(s, l, now).state;
      const asked = say(s, 'わからない', now).text;
      expect(asked).toContain('「3月31日」');
      expect(asked).not.toMatch(/\d{4}-\d{2}-\d{2}/u);
      expect(say(s, '3月31日', now).state.answers.due).toMatch(/-03-31$/u);
    }
  });

  it('★ 使える時間は、延ばして置いた期日ではなく、答えた期限までで数える', () => {
    const t = messages(review(day(1)));
    expect(t).toContain('期限までに使えるのは約 1 時間で');
    expect(t).toContain('逆算は 7 日に延ばして置いています');
  });

  it('★ 期限を過ぎてから目標を変えたら「期限から逆算し直した」とは言わず、仮に置いたと言う', () => {
    const s = active(day(8));
    const past = say(s, '目標を変える: 月の売上を 200 万円にする', day(9));
    expect(past.text.split('\n')[0]).toBe('🎯 目標を「月の売上を 200 万円にする」に変えました。期限は過ぎているので、日付は今日から 7 日で仮に置いています。');
    expect(past.state.nodes.find((n) => n.kind === 'goal')?.due).toBe(day(16));
    // 対照: 過ぎていなければ、今までどおり期限から逆算したと言う
    expect(say(s, '目標を変える: 月の売上を 200 万円にする').text.split('\n')[0]).toBe('🎯 目標を「月の売上を 200 万円にする」に変えて、期限から逆算し直しました。');
  });

  it('★ 確認中の見直しは、確認中に働かない「できなかった」を案内しない (働く「期限を変える」だけ)', () => {
    const s = review();
    const t = say(s, '見直して', '2027-03-01').text;
    expect(t).toContain('期日を過ぎた未完了が');
    expect(t).not.toContain('できなかった');
    expect(t).toContain('「期限を変える: 半年後」');
    expect(say(s, '期限を変える: 半年後', '2027-03-01').text).not.toContain('期日を過ぎた');
  });

  it('★ 受け取れない期限の断りは、その場で働く言い方とボタンを添える', () => {
    const s = active();
    for (const line of ['期限を変える: いつか', '期限を変える: 2020-01-01', '期限を変える: 2099-01-01']) {
      const t = say(s, line);
      expect(t.state, line).toEqual(s);
      expect(t.text, line).toContain('「期限を変える: 半年後」');
      expect(t.suggestions, line).toHaveLength(3);
      for (const c of t.suggestions) expect(say(s, c).text, c).toContain('逆算し直しました');
    }
  });
});

describe('割れない物の案内', () => {
  it('★ 上限で割れない計画では、原因を聞く前に断る (どの原因を選んでも割れない)', () => {
    const s = full(active());
    const id = tasks(s).find((n) => n.minutes >= 20)?.id ?? 0;
    const t = say(s, `#${id} できなかった`);
    expect(t.text).toContain('計画が大きくなりすぎていて割れません');
    expect(t.state.splitFor).toBeUndefined();
    expect(t.suggestions).toEqual(['全体を見せて']);
  });

  it('★ 最上位のタスクには「優先度を上げて」を勧めない (上げられる間は勧め、そのとおりに通じる)', () => {
    let s = active();
    const id = tasks(s)[0]?.id ?? 0;
    s = { ...s, nodes: s.nodes.map((n) => (n.id === id ? { ...n, minutes: 5 } : n)) };
    expect(say(s, `#${id} できなかった`).text).toContain(`「#${id} 優先度を上げて」`);
    for (let i = 0; i < 3; i += 1) s = say(s, `#${id} 優先度を上げて`).state;
    expect(say(s, `#${id} 優先度を上げて`).text).toContain('すでに最上位です');
    expect(say(s, `#${id} できなかった`).text).not.toContain('優先度を上げて');
    expect(say(s, `#${id} できなかった`).text).toContain('これ以上は割れません');
  });
});

describe('言い方の例', () => {
  /** 返事の中の「#数 …」の例。 */
  const examples = (t: CoachTurn): readonly string[] => Array.from(t.text.matchAll(/「(#\d+ [^」]+)」/g), (m) => m[1] ?? '');
  const REFUSED = /見当たりません|すでに|ではありません|割りません|なっていません/u;

  it('★ 番号の例は、そのまま打って通じる物だけ (進行中・習慣だけが残る計画・すべて完了した計画)', () => {
    const s = active();
    const id = tasks(s)[1]?.id ?? 0;
    const habitOnly = finish(say(s, `#${id} 毎日やる`).state, [id]).state;
    const done = finish(s).state;
    for (const [state, line, count] of [
      [s, '優先度を上げて', 1], [s, '優先度を下げて', 1], [s, '習慣にする', 2], [s, '習慣をやめる', 0], [s, 'コーチの使い方', 5], [say(s, `#${id} 毎日やる`).state, 'コーチの使い方', 6],
      [habitOnly, '優先度を上げて', 1], [habitOnly, '習慣にする', 0], [habitOnly, '習慣をやめる', 1], [habitOnly, 'コーチの使い方', 3],
      [done, '優先度を上げて', 0], [done, '習慣にする', 0], [done, '習慣をやめる', 0], [done, 'コーチの使い方', 0],
    ] as const) {
      const found = examples(say(state, line));
      expect(found, line).toHaveLength(count);
      for (const e of found) expect(say(state, e).text, e).not.toMatch(REFUSED);
    }
    // 針が的に当たる標本: 済ませた物・習慣でない物・無い番号への言い方は断られる
    for (const e of [`#${id} 完了`, `#${id} 習慣をやめる`, '#999 完了']) expect(say(done, e).text, e).toMatch(REFUSED);
    expect(say(done, '優先度を上げて').text).toBe('優先度を変えられる未完了のタスクがありません。');
    expect(say(done, '習慣にする').text).toBe('未完了のタスクがありません。');
    expect(say(habitOnly, '習慣にする').text).toBe('習慣のほかに、未完了のタスクはありません。');
  });

  it('★ 上げられない・これ以上は習慣にできない・取り消せる物が無いときは、通じない例を出さない', () => {
    let s = active();
    const first = tasks(s)[0]?.id ?? 0;
    for (let i = 0; i < 3; i += 1) s = say(s, `#${first} 優先度を上げて`).state;
    expect(examples(say(s, '優先度を上げて'))).toEqual([`#${tasks(s)[1]?.id} 優先度を上げて`]);
    expect(examples(say(s, '優先度を下げて'))).toEqual([`#${first} 優先度を下げて`]);
    let five = active();
    for (const n of tasks(five).slice(0, 5)) five = say(five, `#${n.id} 毎日やる`).state;
    expect(say(five, '習慣にする').text).toContain('習慣は 5 件までです');
    expect(say(five, 'コーチの使い方').text).not.toContain('習慣にする');
    const fresh = active();
    expect(say(fresh, '#5 と #6 は毎日やるのをやめる').text).toBe('#5 は習慣ではありません。\n\n#6 は習慣ではありません。');
    expect(say(fresh, '習慣をやめる').text).toBe('習慣にしたタスクはありません。');
    expect(say(fresh, '完了を取り消して').text).toContain('取り消せる完了はありません');
  });

  it('★ 割れない大きさのタスクしか無ければ「できなかった」を例に挙げず、割れる物が在ればその番号で挙げる', () => {
    const s = active();
    const big = tasks(s)[3]?.id ?? 0;
    const small = (keep: number): CoachState => ({ ...s, nodes: s.nodes.map((n) => (n.kind === 'task' && n.id !== keep ? { ...n, minutes: 5 } : n)) });
    expect(say(small(big), 'コーチの使い方').text).toContain(`「#${big} できなかった」`);
    expect(say(small(0), 'コーチの使い方').text).not.toContain('できなかった');
  });

  it('★ 済ませたのが習慣だけでも、取り消す番号を聞く。振り返りは「習慣のほかに」完了が無いと言う', () => {
    const s = active();
    const id = tasks(s)[0]?.id ?? 0;
    const once = say(say(s, `#${id} 毎日やる`).state, `#${id} できた`).state;
    expect(say(once, '完了を取り消して').text).toContain('どのタスクの完了を取り消すか分かりませんでした');
    expect(say(once, `#${id} 取り消し`).text).toContain('完了を取り消しました');
    expect(say(once, '今週の振り返り').text).toContain('❓ 習慣のほかに、完了したタスクはまだありません');
    expect(say(s, '今週の振り返り').text).toContain('❓ 完了したタスクはまだありません');
  });

  it('タスクが 1 つも無い計画では、完了と言わず、足す言い方を案内する', () => {
    const s = active();
    const bare = { ...s, nodes: s.nodes.filter((n) => n.kind !== 'task') };
    expect(say(bare, '今日の予定').text).toBe('計画にタスクがありません。「追加: ○○」で足してください。');
    expect(tasks(say(bare, '追加: 電話をかける').state)).toHaveLength(1);
  });

  it('★ 案内の「#番号 …」をそのまま打っても、読める頼みは今までどおり読み、読めない物は何に替えるかを答える', () => {
    const s = active();
    for (const line of ['#番号 完了', '「#番号 完了」', '＃番号 取り消し']) {
      const t = say(s, line);
      expect(t.state).toEqual(s);
      expect(t.text, line).toBe('「#番号」の所は、タスクの番号に替えてください。番号は「全体を見せて」で分かります。');
    }
    // 対照: ほかの読みに当たる発話は奪わない
    expect(say(s, '#番号 できなかった').state.splitFor).toBe(tasks(s)[0]?.id);
    expect(say(s, '#番号が分からないので全体を見せて').text).toContain('🌱');
    const id = tasks(s)[2]?.id ?? 0;
    expect(say(s, `#番号${id} 完了`).state.nodes.find((n) => n.id === id)?.done).toBe(true);
  });
});
