/**
 * ゴールコーチの毎日の会話 (計画を確定した後) の答えを、文・ボタン・状態の値ごと留める (2026-12-23)。
 *
 * 見る所: 原因を聞いている途中の「キャンセル」/ 完了の取り消しの読み分け / 完了の報告
 * (番号が合わない・すでに済んでいる・習慣・ふつうのタスク・最後の 1 件) / 見直し・全体・使い方。
 *
 * 状態は手で組む (タスク 2 件の小さな木) —— 聞き取りから作ると件数と文が立場の表に引きずられ、
 * 「残り 1 件」「残り 0 件」の境目を 1 手で置けない。手で組んだ状態が**保存値として読める形**で
 * あることは、最初の検査が `sanitizeCoachState` の往復で確かめる。
 */
import { describe, expect, it } from 'vitest';
import {
  coachSuggestions,
  coachTurn,
  critique,
  dailyPlan,
  personaOf,
  renderTree,
  sanitizeCoachState,
  type CoachState,
  type CoachTurn,
  type GoalNode,
} from '../goalCoach';
import type { ServiceId } from '../../../shared/serviceId';

const TODAY = '2026-12-23';
const T4 = '見込み客を 10 社書き出す';
const T5 = '提案書の型を作る';

const mk = (id: number, parent: number | null, kind: GoalNode['kind'], title: string, due: string | null, minutes: number, extra: Partial<GoalNode> = {}): GoalNode => ({
  id,
  parent,
  kind,
  title,
  due,
  minutes,
  done: false,
  ...extra,
});

/** 目的 → ゴール → 段階 (#3) → タスク 2 件 (#4 30 分・#5 20 分)。引数で各ノードの欄を足す。 */
const tree = (t4: Partial<GoalNode> = {}, t5: Partial<GoalNode> = {}, stage: Partial<GoalNode> = {}): GoalNode[] => [
  mk(1, null, 'purpose', '家族を安心させたいから', null, 0),
  mk(2, 1, 'goal', '月の売上を 100 万円にする', '2027-03-31', 0),
  mk(3, 2, 'milestone', '現状の数字をつかむ', '2027-01-31', 0, stage),
  mk(4, 3, 'task', T4, '2027-01-31', 30, t4),
  mk(5, 3, 'task', T5, '2027-01-31', 20, t5),
];

const active = (nodes: readonly GoalNode[], extra: Partial<CoachState> = {}): CoachState => ({
  v: 1,
  phase: 'active',
  persona: 'owner',
  answers: { goal: '月の売上を 100 万円にする', why: '家族を安心させたいから', due: '2027-03-31', hours: '60分', measure: '月次売上が 100 万円を超えること', blocker: 'なし' },
  startedOn: TODAY,
  nodes,
  nextId: 6,
  ...extra,
});

const DONE = { done: true, doneOn: TODAY } as const;

/** この立場 (経営者) に結び付いた画面。どの答えにも同じ物が付く。 */
const related = (): readonly ServiceId[] => personaOf('owner').services;

const say = (state: CoachState, line: string): CoachTurn => {
  const t = coachTurn(state, line, TODAY);
  if (t === null) throw new Error(`コーチが応答しませんでした: ${line}`);
  return t;
};

/** 今日の予定の文 (コーチが「今日の予定」に答える文そのもの)。 */
const planText = (state: CoachState): string => say(state, '今日の予定').text;

/** 疑う点の一覧の文 (警告は ⚠・問いかけは 💭)。 */
const critiqueText = (state: CoachState): string =>
  critique(state, TODAY)
    .map((c) => `${c.severity === 'warn' ? '⚠' : '💭'} ${c.message}`)
    .join('\n');

/** 出したボタンは、どれも押せばコーチが受ける (空のボタン・読めないボタンを出さない)。 */
const expectPressable = (t: CoachTurn): void => {
  expect(t.suggestions.length).toBeGreaterThan(0);
  for (const chip of t.suggestions) {
    expect(chip.trim(), '空のボタン').not.toBe('');
    expect(t.state === null ? null : coachTurn(t.state, chip, TODAY), chip).not.toBeNull();
  }
};

const todayIds = (state: CoachState, today = TODAY): number[] => dailyPlan(state, today).items.map((n) => n.id);

describe('検査の土台', () => {
  it('手で組んだ状態は、どれも保存値として読める形である', () => {
    const states: CoachState[] = [
      active(tree()),
      active(tree(), { splitFor: 4 }),
      active(tree(DONE)),
      active(tree(DONE, DONE)),
      active(tree({ done: true })),
      active(tree({}, { repeat: 'daily' })),
      active(tree({}, { repeat: 'daily', doneOn: TODAY })),
      active(tree({}, { repeat: 'weekly' })),
      active(tree({}, { repeat: 'weekly', doneOn: '2026-12-17' })),
      active(tree({}, { repeat: 'weekly', doneOn: '2026-12-16' })),
      active(tree({}, { repeat: 'weekly', doneOn: TODAY })),
      active(tree({}, { repeat: 'daily', doneOn: '2026-12-22' })),
      active(tree(DONE, { repeat: 'weekly' })),
      active(tree({}, {}, { done: true })),
    ];
    for (const s of states) expect(sanitizeCoachState(JSON.parse(JSON.stringify(s)))).toEqual(s);
    // 今日の予定の文は、予定が在れば日付の見出しから始まる (下の検査が「予定を添える」を確かめる土台)
    expect(planText(active(tree())).startsWith(`📅 ${TODAY} の予定 (使える時間 60 分のうち 50 分)\n☐ #4 ${T4}`)).toBe(true);
  });
});

describe('原因を聞いている途中の「キャンセル」', () => {
  it('★ 保留だけを外し、タスクは変えずに、そう言って次の一手のボタンを出す', () => {
    const asking = active(tree(), { splitFor: 4 });
    // コーチ自身が、聞いている間はこのボタンを出している
    expect(coachSuggestions(asking)).toContain('キャンセル');
    for (const line of ['キャンセル', 'やめておく', '今はいい']) {
      const t = say(asking, line);
      expect(t, line).toEqual({
        state: active(tree()),
        text: '割るのをやめました。タスクはそのままです。',
        suggestions: ['今日の予定', '全体を見せて'],
        relatedServices: related(),
      });
      // 保留の欄そのものが残らない (標本: 聞いている間は在る)
      expect('splitFor' in asking).toBe(true);
      expect(t.state !== null && 'splitFor' in t.state, line).toBe(false);
      expectPressable(t);
    }
  });
});

describe('完了の取り消し: どのタスクか・取り消しか報告かの読み分け', () => {
  it('★ 番号の無い「完了を取り消して」は、何も変えずに番号の言い方を案内する', () => {
    const state = active(tree(DONE));
    const t = say(state, '完了を取り消して');
    expect(t).toEqual({
      state,
      text: 'どのタスクの完了を取り消すか分かりませんでした。「#番号 取り消し」と教えてください。(番号は「全体を見せて」で分かります)',
      suggestions: ['全体を見せて'],
      relatedServices: related(),
    });
    expectPressable(t);
    // 案内どおりに言えば戻せる
    expect(say(state, '#4 取り消し').state).toEqual(active(tree()));
  });

  it('★ 今日の分を済ませた習慣に「完了は間違い、取り消し」と言うと、完了の報告ではなく取り消しとして読む', () => {
    const doneToday = active(tree({}, { repeat: 'daily', doneOn: TODAY }));
    const back = active(tree({}, { repeat: 'daily' }));
    expect(todayIds(doneToday)).toEqual([4]);
    const t = say(doneToday, '#5 完了は間違い、取り消し');
    expect(t.state).toEqual(back);
    expect(t.text).toBe(`↩ #5 「${T5}」の完了を取り消しました。\n\n${planText(back)}`);
    // 戻した習慣は、また今日の予定に出る
    expect(todayIds(back)).toEqual([5, 4]);
  });

  it('★ 完了の日付を持たない完了済みのタスク (古い保存値) も、同じ文で取り消せる', () => {
    const legacy = active(tree({ done: true }));
    const t = say(legacy, '#4 完了は間違い、取り消し');
    expect(t.state).toEqual(active(tree()));
    expect(t.text).toBe(`↩ #4 「${T4}」の完了を取り消しました。\n\n${planText(active(tree()))}`);
  });

  it('取り消しの判定が見るのはタスクだけ —— 段階に完了の印が付いた保存値でも、発話の読み方は変わらない', () => {
    // コーチ自身は段階 (#3) を完了にしない。手で直した・古い保存値として読める形。
    const plain = active(tree());
    const marked = active(tree({}, {}, { done: true }));
    const line = '#3 取り消し 完了 今週の振り返り';
    const a = say(plain, line);
    const b = say(marked, line);
    expect([b.text, b.suggestions, b.state]).toEqual([a.text, a.suggestions, marked]);
    // 標本: 同じ文でも、完了済みの**タスク**の番号なら取り消しとして読む (この文は取り消しになりうる)
    const undone = say(active(tree(DONE)), '#4 取り消し 完了 今週の振り返り');
    expect(undone.state).toEqual(plain);
    expect(undone.text).not.toBe(a.text);
  });
});

describe('完了の報告: 番号が合わない・すでに済んでいる', () => {
  it('★ 無い番号・タスクでない番号は、何も変えずに番号の確かめ方を案内する', () => {
    const state = active(tree());
    for (const id of [99, 3]) {
      const t = say(state, `#${id} 完了`);
      expect(t, String(id)).toEqual({
        state,
        text: `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`,
        suggestions: ['全体を見せて'],
        relatedServices: related(),
      });
      expectPressable(t);
    }
  });

  it('★ すでに完了したタスクは二重に記録せず、そう言う', () => {
    const state = active(tree(DONE));
    const t = say(state, '#4 完了');
    expect(t).toEqual({ state, text: '#4 はすでに完了しています。', suggestions: ['今日の予定'], relatedServices: related() });
    expectPressable(t);
  });

  it('★ 今日の分を済ませた毎日の習慣は、もう一度は記録せず、そう言う', () => {
    const state = active(tree({}, { repeat: 'daily', doneOn: TODAY }));
    const t = say(state, '#5 完了');
    expect(t).toEqual({ state, text: `#5 「${T5}」は今日の分がすでに完了しています。`, suggestions: ['今日の予定'], relatedServices: related() });
    expectPressable(t);
  });

  it('周期の途中の毎週の習慣も、記録を変えずに「今日の予定」へ案内する', () => {
    const state = active(tree({}, { repeat: 'weekly', doneOn: '2026-12-17' })); // 6 日前
    const t = say(state, '#5 完了');
    // 済ませたのは 6 日前なので「今日の分」とは言わない (記録するときの「今週の分」と同じ言い方をする)。
    expect(t).toEqual({ state, text: `#5 「${T5}」は今週の分がすでに完了しています。`, suggestions: ['今日の予定'], relatedServices: related() });
  });
});

describe('完了の報告: 習慣 (終わらず、周期が来ると戻る)', () => {
  it('★ 毎週の習慣は「今週の分」を完了にし、7 日後に戻ると言う —— 実際に 7 日後の予定へ戻る', () => {
    const state = active(tree({}, { repeat: 'weekly' }));
    const next = active(tree({}, { repeat: 'weekly', doneOn: TODAY }));
    const t = say(state, '#5 完了');
    expect(t).toEqual({
      state: next,
      text: `🔁 #5 「${T5}」の今週の分を完了にしました。習慣なので、7 日後にまた予定へ戻ります。\n\n${planText(next)}`,
      suggestions: ['✅ #4 できた', '💦 #4 できなかった', '↩ #5 取り消し', '全体を見せて'],
      relatedServices: related(),
    });
    expectPressable(t);
    // 文のとおり: 6 日後はまだ出ず、7 日後に出る
    expect(todayIds(next, '2026-12-29')).toEqual([4]);
    expect(todayIds(next, '2026-12-30')).toEqual([5, 4]);
  });

  it('★ 毎日の習慣は「今日の分」を完了にし、翌日に戻ると言う —— 実際に翌日の予定へ戻る', () => {
    const state = active(tree({}, { repeat: 'daily' }));
    const next = active(tree({}, { repeat: 'daily', doneOn: TODAY }));
    const t = say(state, '#5 完了');
    expect(t).toEqual({
      state: next,
      text: `🔁 #5 「${T5}」の今日の分を完了にしました。習慣なので、翌日にまた予定へ戻ります。\n\n${planText(next)}`,
      suggestions: ['✅ #4 できた', '💦 #4 できなかった', '↩ #5 取り消し', '全体を見せて'],
      relatedServices: related(),
    });
    expectPressable(t);
    expect(todayIds(next, TODAY)).toEqual([4]);
    expect(todayIds(next, '2026-12-24')).toEqual([5, 4]);
  });

  it('周期が来た習慣 (毎週は 7 日前・毎日は前日に済ませた分) は、また完了にできる', () => {
    for (const [repeat, doneOn] of [['weekly', '2026-12-16'], ['daily', '2026-12-22']] as const) {
      const t = say(active(tree({}, { repeat, doneOn })), '#5 完了');
      expect(t.state, repeat).toEqual(active(tree({}, { repeat, doneOn: TODAY })));
    }
  });
});

describe('完了の報告: ふつうのタスク', () => {
  it('★ 残りが在るうちは、残りの件数を言い、続けて今日の予定と次のボタンを出す', () => {
    const state = active(tree());
    const next = active(tree(DONE));
    const t = say(state, '#4 完了');
    expect(t).toEqual({
      state: next,
      text: `☑ #4 「${T4}」を完了にしました。残り 1 件。\n\n${planText(next)}`,
      suggestions: ['✅ #5 できた', '💦 #5 できなかった', '↩ #4 取り消し', '全体を見せて'],
      relatedServices: related(),
    });
    expect(t.text).toContain(`📅 ${TODAY} の予定`);
    expectPressable(t);
  });

  it('★ 最後の 1 件を完了にすると、予定は添えず、取り消しとやり直しのボタンだけを出す', () => {
    const state = active(tree(DONE));
    const next = active(tree(DONE, DONE));
    const t = say(state, '#5 完了');
    expect(t.state).toEqual(next);
    // 次の目標の始め方は、下のボタン「やり直し」と同じ言葉で言う (計画が残っている間、「目標を決めたい」では始まらない)。
    expect(t.text).toBe(`☑ #5 「${T5}」を完了にしました。残り 0 件。\n\n🎉 すべてのタスクが完了しました。目標を振り返り、次の目標を決めましょう。次の目標を始めるときは「やり直し」と話しかけてください (今の計画は消えます)。`);
    // 予定の見出しは付かない (標本: 残りが在るときの答えには付く)
    expect(say(active(tree()), '#4 完了').text).toContain('📅');
    expect(t.text).not.toContain('📅');
    expect(t.suggestions).toEqual(['↩ #5 取り消し', 'やり直し']);
    expect(t.relatedServices).toEqual(related());
    expectPressable(t);
    // 押し間違いなら戻せて、次の目標へ進むなら最初 (立場の質問) からやり直せる
    expect(say(next, '↩ #5 取り消し').state).toEqual(state);
    expect(say(next, 'やり直し').state?.phase).toBe('persona');
  });
});

describe('見直し・全体・使い方 (計画を確定した後)', () => {
  it('★ 「見直して」は疑う点だけを挙げ、状態を変えず、予定と全体へ戻るボタンを出す', () => {
    const state = active(tree());
    expect(critique(state, TODAY).length).toBeGreaterThan(0);
    for (const line of ['見直して', '計画を疑ってみて', 'レビューして']) {
      const t = say(state, line);
      expect(t, line).toEqual({
        state,
        text: `--- 自分で疑ってみた点 ---\n${critiqueText(state)}`,
        suggestions: ['今日の予定', '全体を見せて'],
        relatedServices: related(),
      });
      expectPressable(t);
    }
  });

  it('★ 「全体を見せて」は木をそのまま出し、予定と見直しへ戻るボタンを出す', () => {
    const state = active(tree(DONE, { repeat: 'weekly' }));
    for (const line of ['全体を見せて', 'ツリーを見せて', '計画を見せて']) {
      const t = say(state, line);
      expect(t, line).toEqual({ state, text: renderTree(state), suggestions: ['今日の予定', '見直して'], relatedServices: related() });
      expectPressable(t);
    }
    // 木の文そのもの (上の期待値は同じ描画を呼ぶので、文は値でも留める)
    expect(renderTree(state)).toBe(
      [
        '🌱 家族を安心させたいから',
        '  🎯 月の売上を 100 万円にする (〜2027-03-31)',
        '    🏁 現状の数字をつかむ (〜2027-01-31)',
        `      ☑ #4 ${T4} (〜2027-01-31) 30分`,
        `      ☐ #5 ${T5} (〜2027-01-31) 20分 🔁毎週`,
      ].join('\n'),
    );
  });

  it('★ 「コーチの使い方」は言い方の一覧を出し、挙げた言い方はどれもコーチが答える (番号の例は、実在のタスクの番号)', () => {
    const state = active(tree());
    const t = say(state, 'コーチの使い方');
    expect(t).toEqual({
      state,
      text: [
        '使える言い方: かぎかっこの中を、そのまま話せます。',
        '📅 見る: 「今日の予定」「明日の予定」「全体を見せて」「今週の振り返り」',
        '❓ 尋ねる: 「何が残ってる？」「今週が期日のタスクは？」「すぐ終わるタスクは？」「期限まであと何日？」「今の段階は？」「習慣は？」',
        '✅ 記録する・変える: 「#4 完了」「#4 優先度を上げて」「#4 習慣にする」「#4 できなかった」「#4 を分けて」「#4 の期日を延ばす: 1週間」「追加: ○○」',
        '🎯 目標を直す: 「目標を変える: ○○」「期限を変える: ○○」「見直して」「やり直し」「コーチをやめる」',
        'ほかの変え方は、「期日を変えるには？」のように尋ねてください。完了にした物は、「#番号 取り消し」で元に戻せます (番号は「全体を見せて」で分かります)。',
      ].join('\n'),
      suggestions: ['今日の予定', '全体を見せて', '見直して'],
      relatedServices: related(),
    });
    expectPressable(t);
    const phrases = Array.from(t.text.matchAll(/「([^」]+)」/g), (m) => m[1] ?? '');
    expect(phrases).toHaveLength(25);
    for (const p of phrases) expect(coachTurn(state, p, TODAY), p).not.toBeNull();
    // 例の番号は、この計画に実在するタスク —— 挙げた言い方をそのまま打つと、どれもそのタスクについて答える。
    const numbered = phrases.filter((p) => p.includes('#4'));
    expect(numbered).toEqual(['#4 完了', '#4 優先度を上げて', '#4 習慣にする', '#4 できなかった', '#4 を分けて', '#4 の期日を延ばす: 1週間']);
    for (const p of numbered) expect(say(state, p).text, p).toContain('#4');
    for (const p of numbered) expect(say(state, p).text, p).not.toContain('見当たりません');
  });
});
