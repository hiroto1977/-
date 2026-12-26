/**
 * ゴールコーチ: **タスクを計画から外す** (2026-12-25)。
 *
 * 直す前は「#4 を消して」に「タスクを消すことは、まだできません」と答えるだけで、要らないタスクは計画に残り続けた
 * (毎日の予定に出続け、進み具合の分母にも入る)。
 *
 * - 外すのは、外す言い方 (「#4 を計画から外す」) **だけ**を話したときと、外すかを聞かれて「はい」と答えたとき。
 *   ほかの言い方 (「#4 を消して」「#4 はいらない」「売上の一覧を消して」) には、何も変えずに聞き返す。
 * - 外したすぐ次の「元に戻す」「#4 を計画に戻す」で、元の位置に戻る。
 * - 外した番号は使い回さない。外したタスクは、目標や期限を変えて計画を作り直しても戻らない。
 */
import { describe, expect, it } from 'vitest';
import { buildTree, coachTurn, dailyPlan, renderTree, sanitizeCoachState, withoutAsked, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const REVIEW = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし']);
const PLAN = talk(REVIEW, ['進めて']);
const T4 = '直近 3 か月の売上と費用を一覧にする';
const ids = (s: CoachState): readonly number[] => s.nodes.filter((n) => n.kind === 'task').map((n) => n.id);
/** 保存して読み直した状態 (読めなければ落ちる)。 */
const stored = (s: CoachState): CoachState => {
  const back = sanitizeCoachState(JSON.parse(JSON.stringify(s)));
  if (back === null) throw new Error('保存した状態を読めない');
  return back;
};

describe('ゴールコーチ: タスクを計画から外す', () => {
  it('標本: 計画のタスクの番号と #4 の題', () => {
    expect(ids(PLAN)).toEqual([4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18]);
    expect(PLAN.nodes.find((n) => n.id === 4)?.title).toBe(T4);
  });

  it('★ 「#4 を計画から外す」だけを話すと、#4 だけを外す。返事は外した物と戻し方を言い、ボタンの言い方はそのまま通る', () => {
    for (const line of ['#4 を計画から外す', '#4を計画から外す', '#4 を計画から外す。', '4番を計画から外す', '＃４ を計画から外す', '「#4 を計画から外す」']) {
      const t = say(PLAN, line);
      expect(ids(t.state), line).toEqual([5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18]);
      // ほかのノードは、1 つも変えない
      expect(t.state.nodes, line).toEqual(PLAN.nodes.filter((n) => n.id !== 4));
      expect(t.text, line).toBe(`#4 「${T4}」を計画から外しました。\n間違えたときは、すぐ次に「#4 を計画に戻す」と話すと戻せます。`);
      expect(t.suggestions, line).toEqual(['#4 を計画に戻す', '今日の予定', '全体を見せて']);
      expect(t.state.nextId, line).toBe(PLAN.nextId);
    }
    const gone = say(PLAN, '#4 を計画から外す').state;
    // 今日の予定・全体にも出ない
    expect(dailyPlan(gone, TODAY).items.map((n) => n.id)).not.toContain(4);
    expect(dailyPlan(PLAN, TODAY).items.map((n) => n.id)).toContain(4);
    expect(renderTree(gone)).not.toContain('#4 ');
    expect(renderTree(PLAN)).toContain('#4 ');
  });

  it('★ 外す言い方だけではない話では、外さない (聞き返すか、ほかの読みに任せる)', () => {
    for (const line of ['#4 を計画から外して', '#4 を計画から外してください', '#4 を計画から外したい', '#4 を計画から外すとどうなる？', '#4 を計画から外す？', '#4 を計画から外すのはやめて', '#4 を計画から外すか迷っています', '#4 を計画から外す。#5 完了', 'もし無理なら #4 を計画から外す', '#4 を計画から外すな', '#4 を消して', '#4 はいらない', '売上の一覧を消して', '売上の一覧はいらない', '売上の一覧を計画から外す', '費用の書き出しを計画から外す', '計画から外す', '全部を計画から外す']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(ids(t?.state ?? PLAN), line).toEqual(ids(PLAN));
    }
    // 「#4 を計画から外す。#5 完了」の #5 の報告は行い、#4 の話はまだだと言う (黙って落とさない)
    for (const [line, done, left] of [['#4 を計画から外す。#5 完了', 5, 4], ['#4 完了。#5 を計画から外す', 4, 5]] as const) {
      const t = say(PLAN, line);
      expect([t.state.nodes.find((n) => n.id === done)?.done, ids(t.state)], line).toEqual([true, ids(PLAN)]);
      expect(t.text, line).toContain(`(#${left} の話は読み取れなかったので、何も変えていません)`);
    }
    // ふつうの報告には、その注を付けない (対照)
    expect(say(PLAN, '#5 完了').text).not.toContain('読み取れなかった');
  });

  it('★ 聞き返しに「はい」と答えると外し、「いいえ」なら変えない。ほかの返事では外さない', () => {
    for (const first of ['#4 を消して', '4番はいらない', '売上の一覧を消して', '#4 を計画から外して', '売上の一覧を計画から外す']) {
      const asked = say(PLAN, first);
      expect(withoutAsked(asked.state), first).toEqual(PLAN);
      expect(asked.text, first).toContain(`まだ何も変えていません。#4 「${T4}」を計画から外しますか？\n外すなら「#4 を計画から外す」と話すか、「はい」と答えてください。`);
      expect(asked.suggestions[0], first).toBe('#4 を計画から外す');
      for (const yes of ['はい', 'はーい', 'うん', 'ええ', 'OK', 'お願いします', 'はい、お願いします', 'はい、外してください', '外して', '外してください', '外す', '#4 を計画から外す']) expect(ids(say(asked.state, yes).state), `${first} → ${yes}`).toEqual(ids(PLAN).filter((id) => id !== 4));
      for (const no of ['いいえ', 'いや、いいです', 'やっぱりいいです', 'そのままで']) {
        const t = say(asked.state, no);
        expect([t.state, t.text], `${first} → ${no}`).toEqual([PLAN, '#4 は、そのままです。何も変えていません。']);
      }
      for (const other of ['わかりました', '大丈夫です', 'ありがとう', 'うーん', 'はい？', 'はい、#5 は完了', '今日の予定', '全体を見せて', '#5 完了']) expect(ids(coachTurn(asked.state, other, TODAY)?.state ?? PLAN), `${first} → ${other}`).toContain(4);
      // 「いいえ」の後・ほかの話の後の「はい」では、外さない
      expect(coachTurn(say(asked.state, 'いいえ').state, 'はい', TODAY)?.state ?? PLAN, first).toEqual(PLAN);
      expect(ids(coachTurn(say(asked.state, '今日の予定').state, 'はい', TODAY)?.state ?? PLAN), first).toContain(4);
    }
    // 聞かれていない「はい」「外して」では、外さない
    for (const line of ['はい', '外して', 'お願いします']) expect(coachTurn(PLAN, line, TODAY)?.state ?? PLAN, line).toEqual(PLAN);
  });

  it('★ 外したすぐ次の「元に戻す」「#4 を計画に戻す」で、元の位置に戻る (状態は外す前と同じ)', () => {
    const gone = say(PLAN, '#4 を計画から外す').state;
    for (const line of ['元に戻す', '元に戻して', '戻して', 'やっぱり戻して', '取り消して', '#4 を計画に戻す', '4番を計画に戻す']) {
      const t = say(gone, line);
      expect(t.state, line).toEqual(PLAN);
      expect(t.text, line).toBe(`#4 「${T4}」を計画に戻しました。`);
      expect(t.suggestions, line).toEqual(['今日の予定', '全体を見せて']);
    }
    // ほかの話をはさんだ後は、戻さない (戻せないことと、足し方を言う)
    const later = say(gone, '今日の予定').state;
    const t = say(later, '#4 を計画に戻す');
    expect([ids(t.state), t.text]).toEqual([ids(gone), '戻せるのは、外したすぐ後だけです。何も変えていません。同じ題で足すなら「追加: ○○」と話してください。']);
    // 外していないのに「計画に戻す」と言われても、何も変えない
    expect(say(PLAN, '#4 を計画に戻す').state).toEqual(PLAN);
    // 戻す先に同じ番号が在る・親の段階が無いなら、戻さない (同じ番号を 2 つにしない・木を壊さない)
    const mark = gone.dueFor;
    const node = PLAN.nodes.find((n) => n.id === 4);
    expect(mark?.gone?.map((g) => [g.at, g.node])).toEqual([[PLAN.nodes.findIndex((n) => n.id === 4), node]]);
    for (const [name, from] of [['同じ番号', { ...PLAN, dueFor: mark }], ['親が無い', { ...gone, nodes: gone.nodes.filter((n) => n.id !== node?.parent && n.parent !== node?.parent) }]] as const) {
      const back = say(from as CoachState, '元に戻す');
      expect([back.state.nodes, back.text], name).toEqual([from.nodes, '戻せるタスクがありません。何も変えていません。']);
    }
  });

  it('★ 2 つ以上もまとめて外せて、まとめて戻せる (並びも元のまま)', () => {
    const asked = say(PLAN, '#4 と #5 を消して');
    expect(asked.text).toBe('まだ何も変えていません。#4・#5を計画から外しますか？\n外すなら「#4 と #5 を計画から外す」と話すか、「はい」と答えてください。');
    for (const line of ['#4 と #5 を計画から外す', 'はい']) {
      const t = say(asked.state, line);
      expect(ids(t.state), line).toEqual([6, 8, 9, 10, 12, 13, 14, 16, 17, 18]);
      expect(t.text, line).toBe('#4・#5を計画から外しました。\n間違えたときは、すぐ次に「#4 と #5 を計画に戻す」と話すと戻せます。');
      expect(t.suggestions[0], line).toBe('#4 と #5 を計画に戻す');
      for (const back of ['#4 と #5 を計画に戻す', '元に戻す']) expect(say(t.state, back).state, back).toEqual(PLAN);
    }
    // 離れた 2 つ・逆順で言っても、元の並びに戻る
    const far = say(PLAN, '#16 と #4 を計画から外す').state;
    expect(ids(far)).toEqual([5, 6, 8, 9, 10, 12, 13, 14, 17, 18]);
    expect(say(far, '元に戻す').state).toEqual(PLAN);
    // 1 つでも計画に無ければ、どれも外さない
    const t = say(PLAN, '#4 と #99 を計画から外す');
    expect([t.state, t.text]).toEqual([PLAN, '99 番のタスクは、計画にありません。何も変えていません。「全体を見せて」で番号を確かめてください。']);
  });

  it('★ 目的・目標・段階は外せない (計画の木を壊さない)', () => {
    for (const id of [1, 2, 3, 7]) {
      const node = PLAN.nodes.find((n) => n.id === id);
      expect(node?.kind, String(id)).not.toBe('task');
      const t = say(PLAN, `#${id} を計画から外す`);
      expect([t.state, t.text], String(id)).toEqual([PLAN, `#${id} 「${String(node?.title)}」は、タスクではないので外せません。何も変えていません。`]);
    }
    const t = say(PLAN, '#4 と #3 を計画から外す');
    expect(t.state).toEqual(PLAN);
  });

  it('★ 外した後の状態は、保存して読み直せる (番号は使い回さない・原因を聞いている途中のタスクを外しても読める)', () => {
    const gone = say(PLAN, '#4 を計画から外す').state;
    expect(ids(stored(gone))).toEqual(ids(gone));
    expect(stored(gone).dropped).toEqual([T4]);
    // 次に足したタスクは、新しい番号
    const added = say(gone, '追加: 新しいタスク').state;
    expect(added.nodes.at(-1)?.id).toBe(PLAN.nextId);
    expect(ids(added)).not.toContain(4);
    // 「できなかった」の原因を聞いている途中のタスクを外すと、保留も外れる
    const pending = say(PLAN, '#4 できなかった').state;
    expect(pending.splitFor).toBe(4);
    const out = say(pending, '#4 を計画から外す').state;
    expect([out.splitFor, ids(stored(out))]).toEqual([undefined, ids(gone)]);
    // 習慣・済んだタスク・最後の 1 つも外せる
    for (const first of ['#4 毎日やる', '#4 完了']) expect(ids(stored(say(say(PLAN, first).state, '#4 を計画から外す').state)), first).toEqual(ids(gone));
    const none = ids(PLAN).reduce((s, id) => say(s, `#${id} を計画から外す`).state, PLAN);
    expect(ids(stored(none))).toEqual([]);
    expect(say(none, '今日の予定').text).toContain('計画にタスクがありません。「追加: ○○」で足してください。');
    // 読めない控えのために、計画を捨てない
    for (const bad of [42, 'x', [1, null, '', T4], { a: 1 }]) expect(ids(sanitizeCoachState({ ...JSON.parse(JSON.stringify(gone)), dropped: bad }) as CoachState), JSON.stringify(bad)).toEqual(ids(gone));
    expect((sanitizeCoachState({ ...JSON.parse(JSON.stringify(gone)), dropped: [1, null, '', T4] }) as CoachState).dropped).toEqual([T4]);
  });

  it('★ 外したタスクは、期限や目標を変えて計画を作り直しても戻らない (ほかのタスクの番号も変わらない)', () => {
    const gone = say(PLAN, '#4 を計画から外す').state;
    for (const line of ['期限を1か月延ばして', '期限を変える: 2027-09-30', '目標を変える: 売上を月200万円にする']) {
      const t = say(gone, line);
      expect(ids(t.state), line).toEqual(ids(gone));
      expect(t.state.nodes.filter((n) => n.kind === 'task').map((n) => n.title), line).toEqual(gone.nodes.filter((n) => n.kind === 'task').map((n) => n.title));
      // 外していなければ、#4 は残る (対照)
      expect(ids(say(PLAN, line).state), line).toEqual(ids(PLAN));
    }
    // 続けて 2 度作り直しても、戻らない (外した題の控えは、作り直した後も残る)
    const twice = talk(gone, ['期限を1か月延ばして', '期限を1か月延ばして']);
    expect([ids(twice), twice.dropped]).toEqual([ids(gone), [T4]]);
    // 「できなかった」で保留を外す道を通っても、控えは残る
    expect(talk(gone, ['#5 できなかった', 'キャンセル', '期限を1か月延ばして']).nodes.some((n) => n.title === T4)).toBe(false);
    // 戻した物は、作り直しても在る
    expect(ids(say(say(gone, '元に戻す').state, '期限を1か月延ばして').state)).toEqual(ids(PLAN));
    // 外した後に同じ題で足し直した物は、足した番号のまま残る
    const again = talk(gone, [`追加: ${T4}`, '期限を1か月延ばして']);
    expect(again.nodes.filter((n) => n.title === T4).map((n) => n.id)).toEqual([PLAN.nextId]);
    // 割った部品を全部外したタスクも、戻らない。一部だけ外したなら、残りは在る
    const split = talk(PLAN, ['#4 できなかった', '大きすぎた']);
    const parts = split.nodes.filter((n) => n.title.startsWith(`${T4}（`)).map((n) => n.id);
    expect(parts.length).toBeGreaterThan(1);
    const noParts = talk(split, [...parts.map((id) => `#${id} を計画から外す`), '期限を1か月延ばして']);
    expect(noParts.nodes.filter((n) => n.title.startsWith(T4))).toEqual([]);
    const onePart = talk(split, [`#${String(parts[0])} を計画から外す`, '期限を1か月延ばして']);
    expect(onePart.nodes.filter((n) => n.title.startsWith(T4)).length).toBe(parts.length - 1);
  });

  it('★ 障害のタスクを外しても、作り直しでほかのタスクの番号がずれない (障害なしと読む答えで作った古い計画でも)', () => {
    const old = buildTree({ ...REVIEW, phase: 'active', nodes: [], nextId: 1 }, TODAY, true);
    const blocker = old.nodes.find((n) => n.id === 4);
    expect(ids(old)).toEqual([4, 5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 18, 19]);
    expect(blocker?.title).not.toBe(T4);
    const gone = say(old, '#4 を計画から外す').state;
    const rebuilt = say(gone, '期限を1か月延ばして').state;
    expect(rebuilt.nodes.filter((n) => n.kind === 'task').map((n) => [n.id, n.title])).toEqual(gone.nodes.filter((n) => n.kind === 'task').map((n) => [n.id, n.title]));
    // 外していなければ、障害のタスクも残る (対照)
    expect(ids(say(old, '期限を1か月延ばして').state)).toEqual(ids(old));
  });

  it('★ 計画の確認中も外せる。外した後の「はい」では確定せず、「進めて」で確定する', () => {
    const asked = say(REVIEW, '#4 を消して');
    expect(asked.suggestions).toEqual(['#4 を計画から外す', '進めて', '見直して', 'やり直し']);
    for (const line of ['はい', '#4 を計画から外す']) {
      const t = say(asked.state, line);
      expect([t.state.phase, ids(t.state)], line).toEqual(['review', ids(PLAN).filter((id) => id !== 4)]);
      expect(t.text, line).toBe(`#4 「${T4}」を計画から外しました。\n間違えたときは、すぐ次に「#4 を計画に戻す」と話すと戻せます。\n\nこの計画で進めてよければ「進めて」と答えてください。`);
      expect(t.suggestions, line).toEqual(['#4 を計画に戻す', '進めて', '見直して', 'やり直し']);
      expect(say(t.state, 'はい').state.phase, line).toBe('review');
      expect(say(t.state, '進めて').state.phase, line).toBe('active');
      expect(withoutAsked(say(t.state, '元に戻す').state), line).toEqual(REVIEW);
    }
    // 外さなかった返事 (「いいえ」・計画に無い番号・段階) の後の「はい」でも、確定しない (直す前は確定していた)
    for (const lines of [['#4 を消して', 'いいえ'], ['#99 を計画から外す'], ['#3 を計画から外す'], ['#4 を計画に戻す']]) {
      const held = talk(REVIEW, lines);
      expect(withoutAsked(held), lines.join(' → ')).toEqual(REVIEW);
      expect(say(held, 'はい').state.phase, lines.join(' → ')).toBe('review');
      expect(say(held, '進めて').state.phase, lines.join(' → ')).toBe('active');
    }
  });

  it('★ 上限で断る返事が言う「#番号 を計画から外す」は、そのまま働く (外すと、足せるようになる)', () => {
    let full = PLAN;
    for (let i = 0; full.nodes.length < 200; i += 1) full = say(full, `追加: 追加のタスク${i}`).state;
    const refused = say(full, '追加: もう 1 つ');
    expect([refused.state, refused.text]).toEqual([full, '計画が大きくなりすぎているので、足していません (上限 200)。要らないタスクを「#番号 を計画から外す」で外すか、「やり直し」で最初から作り直してください (今の計画は消えます)。']);
    const freed = say(full, '#4 を計画から外す').state;
    expect(say(freed, '追加: もう 1 つ').state.nodes.length).toBe(200);
  });
});
