/**
 * ゴールコーチの会話の 1 手 (`coachTurn`) —— 入口・終了・やり直し・聞き取り・計画の確認・追加の**返事そのもの**を留める
 * (2026-12-23)。文面とボタンは 1 字ずつ照合する (「含む」で照合すると、文の半分が消えても通る)。
 *
 * - 文面のうち、別の関数が組む部分 (木の描画・疑う点の中身・立場の一覧・候補のボタン) は export された物から導く。
 *   この手が自分で書く文は、字面をそのまま書く。
 * - 今日は固定 (`TODAY`)。実物の時計は読まない。
 */
import { describe, expect, it } from 'vitest';
import {
  PERSONAS,
  QUESTIONS,
  buildTree,
  coachTurn,
  critique,
  isCoachEntry,
  newCoachState,
  personaOf,
  renderTree,
  sanitizeCoachState,
  splitParts,
  type CoachState,
  type CoachTurn,
} from '../goalCoach';
import { DUE_OPTIONS, HOURS_OPTIONS, OPTIONS_NOTE } from '../goalCoachOptions';

const TODAY = '2026-12-23';
const YESTERDAY = '2026-12-22';
const TOMORROW = '2026-12-24';

type LiveTurn = CoachTurn & { readonly state: CoachState };

/** 1 手。コーチが受けて、状態が残る手だけに使う。 */
function say(state: CoachState | null, text: string): LiveTurn {
  const t = coachTurn(state, text, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが状態つきで応答しませんでした: ${text}`);
  return t as LiveTurn;
}

/** 発話を順に渡した最後の手。 */
function converse(lines: readonly string[], start: CoachState | null = null): LiveTurn {
  let last: LiveTurn | null = null;
  let state = start;
  for (const l of lines) {
    last = say(state, l);
    state = last.state;
  }
  if (last === null) throw new Error('発話がありません');
  return last;
}

/** 会社員として、期限の問いの手前まで答えた聞き取り。 */
const UNTIL_DUE = ['目標を決めたい', '会社員', '評価を上げる', '自信を持って働けるようになる'] as const;
/** 最後の問い (障害) の手前まで。 */
const UNTIL_BLOCKER = [...UNTIL_DUE, '半年後', '1時間', '1 週間に学んだ時間'] as const;

/** 計画の確認中 (review)。 */
const reviewing = (): LiveTurn => converse([...UNTIL_BLOCKER, 'なし']);
/** 計画を確定した後 (active)。 */
const running = (): LiveTurn => converse([...UNTIL_BLOCKER, 'なし', '進めて']);

/** 立場の一覧 (番号つき)。 */
const personaMenu = (): string => PERSONAS.map((p, i) => `${i + 1}. ${p.label} — ${p.blurb}`).join('\n');
/** 立場を選ぶボタン。 */
const personaChips = (): string[] => PERSONAS.map((p) => p.label);
/** 疑う点の描画 (1 行に 1 つ)。 */
function critiqueText(state: CoachState): string {
  const items = critique(state, TODAY);
  if (items.length === 0) return '今の情報の範囲では、大きな穴は見当たりません。';
  return items.map((c) => `${c.severity === 'warn' ? '⚠' : '💭'} ${c.message}`).join('\n');
}
const ask = (i: number): string => QUESTIONS[i]!.ask;
const EMPLOYEE_SERVICES = (): readonly string[] => personaOf('employee').services;

/** 立場の欠けた保存値 (手で直した JSON・古い版) から読んだ、確認中の計画。 */
function reviewingWithoutPersona(): CoachState {
  return buildTree(
    { ...newCoachState(TODAY), phase: 'review', answers: { goal: '月の売上を 100 万円にする', why: '家族を安心させたいから', due: '2027-06-30', hours: '60分', measure: '月次売上が 100 万円', blocker: 'なし' } },
    TODAY,
  );
}

/** 例の期限は、いまの期限と違う日になる物 (同じ日を案内すると、押しても変わらない)。 */
const changeGuide = (due: string): string => `変える内容をコロンの後ろに書いてください。\n例: 「目標を変える: 月の売上を 120 万円にする」「期限を変える: ${due}」(「3月31日」のような日付も読めます)`;

/** 確認中に別の事を聞いた印 (次の「はい」「わかりました」で、計画を確定しない)。保存はしない。 */
const asked = (state: CoachState, more: object = {}): CoachState => ({ ...state, dueFor: { ids: [], yes: null, later: false, ...more } });
/** 確認中に読み取れない話をした印 (次の「はい」では確定しないが、「はい、進めてください」なら確定する)。 */
const UNREAD = { farewell: null };

describe('入口・終了・やり直しの返事', () => {
  it('★ 状態が無いときの入口の言葉には、自己紹介と立場の一覧を返し、立場の問いから始める', () => {
    expect(coachTurn(null, '目標を決めたい', TODAY)).toEqual({
      state: newCoachState(TODAY),
      text:
        '🎯 ゴールコーチです。あなたの目標を聞き取り、期限から逆算して、今日やることまで落とし込みます。\n' +
        `まず、いちばん近いものを選んでください。\n${personaMenu()}\n\n番号か、あてはまる言葉で答えてください。`,
      suggestions: personaChips(),
      relatedServices: [],
    });
  });

  it('★ 「コーチをやめる」は状態を消し、また始めるための言葉をボタンに出す', () => {
    const t = coachTurn(running().state, 'コーチをやめる', TODAY);
    expect(t).toEqual({
      state: null,
      text: 'コーチを終了し、保存していた目標と計画を消しました。間違えたときは、すぐ次に「元に戻す」と話すと戻せます。また始めるときは「目標を決めたい」と話しかけてください。',
      suggestions: ['元に戻す', '目標を決めたい', '何ができる？'],
      relatedServices: [],
      before: running().state,
    });
    // 案内した言葉・2 つ目のボタンで、本当にまた始められる。
    expect(isCoachEntry('目標を決めたい')).toBe(true);
    expect(coachTurn(null, t!.suggestions[1]!, TODAY)?.state).toEqual(newCoachState(TODAY));
  });

  it('★ 「やり直し」は立場の問いへ戻り、立場の一覧をもう一度見せる', () => {
    expect(coachTurn(reviewing().state, 'やり直し', TODAY)).toEqual({
      state: newCoachState(TODAY),
      text: `最初からやり直します。間違えたときは、すぐ次に「元に戻す」と話すと戻せます。\n${personaMenu()}\n\n番号か、あてはまる言葉で答えてください。`,
      suggestions: [...personaChips(), '元に戻す'],
      relatedServices: [],
      before: reviewing().state,
    });
  });
});

describe('目標・期限の変更は、計画ができてから (確認中・進行中) だけ読む', () => {
  it('★ 確認中に「目標を変える: ○○」と言うと、作り直した計画と疑う点を見せ、立場の関連画面も添える', () => {
    const before = reviewing().state;
    const t = say(before, '目標を変える: 転職の準備を整える');
    expect(t.state.phase).toBe('review');
    expect(t.state.answers).toEqual({ ...before.answers, goal: '転職の準備を整える' });
    expect(t.state.nodes.find((n) => n.kind === 'goal')?.title).toBe('転職の準備を整える');
    expect(t.text).toBe(
      '🎯 目標を「転職の準備を整える」に変えて、期限から逆算し直しました。\n' +
        '完了済みの 0 件はそのまま、自分で足した・割ったタスク 0 件も引き継ぎました。\n\n' +
        `${renderTree(t.state)}\n\n--- 自分で疑ってみた点 ---\n${critiqueText(t.state)}\n\n` +
        'この計画で進めてよければ「進めて」と答えてください。',
    );
    expect(t.suggestions).toEqual(['進めて', '見直して', 'やり直し']);
    expect(t.relatedServices).toEqual(EMPLOYEE_SERVICES());
    expect(EMPLOYEE_SERVICES().length).toBeGreaterThan(0);
  });

  it('進行中に「期限を変える: ○○」と言っても、立場の関連画面を添える', () => {
    const t = say(running().state, '期限を変える: 2027-12-31');
    expect(t.state.phase).toBe('active');
    expect(t.state.answers.due).toBe('2027-12-31');
    expect(t.suggestions).toEqual(['今日の予定', '全体を見せて', '見直して']);
    expect(t.relatedServices).toEqual(EMPLOYEE_SERVICES());
  });

  it('★ 聞き取りの途中では、変更の言い回しを含む答えも答えとして受け取る (計画ができてからは使い方を案内する)', () => {
    const answer = 'ゴールを変えずにやり切った自信がつく';
    const asking = converse(['目標を決めたい', '会社員', '評価を上げる']).state;
    expect(coachTurn(asking, answer, TODAY)).toEqual({
      state: { ...asking, answers: { goal: '評価を上げる', why: answer } },
      text: `(3/6) ${ask(2)}\n${OPTIONS_NOTE}`,
      suggestions: DUE_OPTIONS,
      relatedServices: EMPLOYEE_SERVICES(),
    });
    // 標本: 変更の合図はこの文にも当たる (否定の「変えずに」でも当たる) —— 計画の確認中なら、同じ文に使い方の案内が返る。
    // 案内を返すだけで、計画は変えない。
    const review = reviewing().state;
    expect(coachTurn(review, answer, TODAY)).toEqual({
      state: asked(review),
      text: changeGuide('3か月後'),
      suggestions: ['期限を変える: 3か月後', '全体を見せて'],
      relatedServices: EMPLOYEE_SERVICES(),
    });
  });

  it('立場を選ぶ前も、変更の言い回しは変更として読まず、立場を聞き直す', () => {
    const start = newCoachState(TODAY);
    expect(coachTurn(start, '期限を変えたい', TODAY)).toEqual({
      state: start,
      text: `読み取れませんでした。番号 (1〜${PERSONAS.length}) か、あてはまる言葉で答えてください。\n${personaMenu()}\n(やめるなら「コーチを終了」とだけ話してください)`,
      suggestions: [...personaChips(), 'コーチを終了'],
      relatedServices: [],
    });
  });

  it('★ 立場の欠けた保存値でも変更の案内は返り、関連画面は空で返す (作り物の名前を入れない)', () => {
    const state = reviewingWithoutPersona();
    expect(state.persona).toBeNull();
    // 標本: この状態は、保存値としてそのまま読める (作り物の状態ではない)。
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(coachTurn(state, '期限を変えたい', TODAY)).toEqual({
      state: asked(state),
      text: changeGuide('半年後'),
      suggestions: ['期限を変える: 半年後', '全体を見せて'],
      relatedServices: [],
    });
    const active: CoachState = { ...state, phase: 'active' };
    expect(coachTurn(active, '目標を変えたい', TODAY)).toEqual({
      state: active,
      text: changeGuide('半年後'),
      suggestions: ['期限を変える: 半年後', '全体を見せて'],
      relatedServices: [],
    });
  });
});

describe('聞き取りの返事', () => {
  it('★ 立場の欠けた保存値でも聞き取りは続き、候補が無い問いは問いの文だけで終わる (末尾に空行を残さない・関連画面は空)', () => {
    const start: CoachState = { ...newCoachState(TODAY), phase: 'interview' };
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(start)))).toEqual(start);
    expect(coachTurn(start, '売上を伸ばす', TODAY)).toEqual({
      state: { ...start, answers: { goal: '売上を伸ばす' } },
      text: `(2/6) ${ask(1)}`,
      suggestions: [],
      relatedServices: [],
    });
    // 標本: 立場が在れば、同じ問いの後ろに候補の案内が 1 行付く。
    const withPersona: CoachState = { ...start, persona: 'employee' };
    expect(say(withPersona, '売上を伸ばす').text).toBe(`(2/6) ${ask(1)}\n${OPTIONS_NOTE}`);
  });

  it('★ 期限の境目: きのうは断り、きょう・あすは受け取る', () => {
    const asking = converse(UNTIL_DUE).state;
    expect(coachTurn(asking, YESTERDAY, TODAY)).toEqual({
      state: asking,
      text: `${YESTERDAY} はすでに過ぎています。これから先の日付で教えてください。`,
      suggestions: DUE_OPTIONS,
      relatedServices: EMPLOYEE_SERVICES(),
    });
    for (const day of [TODAY, TOMORROW]) {
      expect(coachTurn(asking, day, TODAY), day).toEqual({
        state: { ...asking, answers: { ...asking.answers, due: day } },
        text: `(4/6) ${ask(3)}\n${OPTIONS_NOTE}`,
        suggestions: HOURS_OPTIONS,
        relatedServices: EMPLOYEE_SERVICES(),
      });
    }
  });

  it('★ 使える時間が読めない答えは受け取らず、読める書き方を例で示す', () => {
    const asking = converse([...UNTIL_DUE, '半年後']).state;
    expect(coachTurn(asking, 'たくさん', TODAY)).toEqual({
      state: asking,
      text: '時間として読めませんでした。「1時間」「30分」「1.5時間」のように教えてください。',
      suggestions: HOURS_OPTIONS,
      relatedServices: EMPLOYEE_SERVICES(),
    });
    // 標本: 例に挙げた書き方は、どれも書いたとおりの時間として読める。
    for (const [ok, minutes] of [['1時間', '60分'], ['30分', '30分'], ['1.5時間', '90分']] as const) {
      expect(say(asking, ok).state.answers.hours, ok).toBe(minutes);
    }
  });

  it('★ 最後の答えで計画を作り、木・疑う点・次に答える言葉 (進めて / やり直し / 見直して) を 1 つの返事で見せる', () => {
    const asking = converse(UNTIL_BLOCKER).state;
    const t = say(asking, 'なし');
    expect(t.state).toEqual(buildTree({ ...asking, phase: 'review', answers: { ...asking.answers, blocker: 'なし' } }, TODAY));
    expect(t.text).toBe(
      `聞き取りを元に、期限から逆算して計画を作りました。\n\n${renderTree(t.state)}\n\n--- 自分で疑ってみた点 ---\n${critiqueText(t.state)}\n\n` +
        'この計画で進めてよければ「進めて」と答えてください。直すなら「やり直し」、疑いを見直すなら「見直して」と答えてください。',
    );
    expect(t.suggestions).toEqual(['進めて', '見直して', 'やり直し']);
    expect(t.relatedServices).toEqual(EMPLOYEE_SERVICES());
    // ボタンの 3 つは、どれも返事の文が「」で名指ししている (文に無いボタンを出さない)。
    for (const word of t.suggestions) expect(t.text).toContain(`「${word}」`);
  });

  it('答えがすべて埋まったまま聞き取りの段階に居る保存値でも、落ちずに応答し、答えを失わない', () => {
    // ★ この状態の返事の文とボタンは、ここでは留めない (案内どおりに答えても先へ進まない —— 報告済みの疑い)。
    const stuck: CoachState = {
      ...newCoachState(TODAY),
      phase: 'interview',
      persona: 'employee',
      answers: { goal: '評価を上げる', why: '自信を持って働けるようになる', due: '2027-06-23', hours: '60分', measure: '1 週間に学んだ時間', blocker: 'なし' },
    };
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(stuck)))).toEqual(stuck);
    const t = say(stuck, 'こんにちは');
    expect(t.state.answers).toEqual(stuck.answers);
    expect(t.state.persona).toBe('employee');
  });
});

describe('計画の確認中の返事', () => {
  it('★ 「見直して」は疑う点だけをもう一度見せ、進める・やり直すのボタンを出す', () => {
    const state = reviewing().state;
    expect(coachTurn(state, '見直して', TODAY)).toEqual({
      state: asked(state, UNREAD),
      text: `--- 自分で疑ってみた点 ---\n${critiqueText(state)}`,
      suggestions: ['進めて', 'やり直し'],
      relatedServices: EMPLOYEE_SERVICES(),
    });
    expect(critique(state, TODAY).length).toBeGreaterThan(0);
  });

  it('★ 「全体を見せて」は木と進め方を見せ、進める・やり直すのボタンを出す', () => {
    const state = reviewing().state;
    expect(coachTurn(state, '全体を見せて', TODAY)).toEqual({
      state,
      text: `${renderTree(state)}\n\nこの計画で進めてよければ「進めて」と答えてください。`,
      suggestions: ['進めて', 'やり直し'],
      relatedServices: EMPLOYEE_SERVICES(),
    });
    expect(renderTree(state)).toContain('🎯 評価を上げる');
  });

  it('★ どれでもない言葉には、使える 3 つの答えを文とボタンの両方で案内する', () => {
    const state = reviewing().state;
    const t = coachTurn(state, 'こんにちは', TODAY);
    expect(t).toEqual({
      state: asked(state, UNREAD),
      text: '計画の確認中です。「進めて」で確定、「見直して」で疑う点の再確認、「やり直し」で最初からになります。',
      suggestions: ['進めて', '見直して', 'やり直し'],
      relatedServices: EMPLOYEE_SERVICES(),
    });
    // 案内した 3 つは、それぞれ別の返事になる (押しても同じ案内へ戻らない)。
    const replies = t!.suggestions.map((s) => coachTurn(state, s, TODAY)?.text);
    expect(new Set([...replies, t!.text]).size).toBe(4);
  });

  it('立場の欠けた保存値でも、確認中の返事の関連画面は空で返す', () => {
    const state = reviewingWithoutPersona();
    expect(coachTurn(state, '見直して', TODAY)).toEqual({
      state: asked(state, UNREAD),
      text: `--- 自分で疑ってみた点 ---\n${critiqueText(state)}`,
      suggestions: ['進めて', 'やり直し'],
      relatedServices: [],
    });
  });
});

describe('「できなかった」の保留の後始末', () => {
  it('保留が無く、状態を変えない返事は、渡した状態をそのまま返す (組み直さない)', () => {
    const review = reviewing().state;
    expect(coachTurn(review, '全体を見せて', TODAY)?.state).toBe(review);
    const active = running().state;
    expect(coachTurn(active, '全体を見せて', TODAY)?.state).toBe(active);
  });

  it('★ 保留が、もう無いタスクやタスクでない物を指していたら外す (読み戻せる状態で返す)。割れるタスクを指す保留は残す', () => {
    const state = running().state;
    const milestone = state.nodes.find((n) => n.kind === 'milestone')!;
    const splittable = state.nodes.find((n) => n.kind === 'task' && splitParts(n.minutes) !== null)!;
    expect(state.nodes.some((n) => n.id === 999)).toBe(false);

    for (const [label, splitFor] of [['無い番号', 999], ['マイルストーン', milestone.id]] as const) {
      const broken: CoachState = { ...state, splitFor };
      // 標本: この保留のままでは、保存値として読めない。
      expect(sanitizeCoachState(JSON.parse(JSON.stringify(broken))), label).toBeNull();
      const t = say(broken, '全体を見せて');
      expect(t.text, label).toBe(renderTree(state));
      expect('splitFor' in t.state, label).toBe(false);
      expect(t.state, label).toEqual(state);
      expect(sanitizeCoachState(JSON.parse(JSON.stringify(t.state))), label).toEqual(state);
    }

    // 対照: 割れる未完了のタスクを指す保留は、同じ発話でも残る。
    const pending: CoachState = { ...state, splitFor: splittable.id };
    const kept = say(pending, '全体を見せて');
    expect(kept.state.splitFor).toBe(splittable.id);
    expect(kept.state).toEqual(pending);
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(kept.state)))).toEqual(pending);
  });
});

describe('タスクの追加 (進行中)', () => {
  /** 足したタスクの題 (足されなければ null)。 */
  function addedTitle(state: CoachState, text: string): string | null {
    const t = coachTurn(state, text, TODAY);
    if (t === null || t.state === null || t.state.nodes.length !== state.nodes.length + 1) return null;
    return t.state.nodes[t.state.nodes.length - 1]!.title;
  }

  it('★ 「追加: ○○」は、未完了のタスクが残る最初のマイルストーンへ 30 分のタスクを足し、番号と期日を伝える', () => {
    const state = running().state;
    const [milestone, second] = state.nodes.filter((n) => n.kind === 'milestone');
    if (milestone === undefined || second === undefined) throw new Error('マイルストーンが 2 つありません');
    const id = state.nextId;
    const node = { id, parent: milestone.id, kind: 'task', title: '資料を読む', due: milestone.due, minutes: 30, done: false };
    const t = say(state, '追加: 資料を読む');
    expect(t.state).toEqual({ ...state, nodes: [...state.nodes, node], nextId: id + 1 });
    expect(t.suggestions).toEqual(['今日の予定']);
    expect(t.relatedServices).toEqual(EMPLOYEE_SERVICES());
    // 番号・題・時間・期日だけを伝える (足したタスクの時間は作り直しでも変わらないので、直すとは約束しない)。
    const head = `#${id} 「資料を読む」を追加しました (30分・〜${milestone.due})。`;
    expect(t.text).toBe(head);
    expect(milestone.due).toBe('2027-02-07');

    // 最初のマイルストーンのタスクがすべて済んでいれば、未完了が残る次のマイルストーンへ足す。
    const firstDone: CoachState = {
      ...state,
      nodes: state.nodes.map((n) => (n.kind === 'task' && n.parent === milestone.id ? { ...n, done: true, doneOn: TODAY } : n)),
    };
    expect(firstDone.nodes.some((n) => n.kind === 'task' && n.parent === milestone.id && n.done)).toBe(true);
    const later = say(firstDone, '追加: 資料を読む');
    expect(later.state.nodes[later.state.nodes.length - 1]).toEqual({ ...node, parent: second.id, due: second.due });
    expect(second.due).not.toBe(milestone.due);
  });

  it('★ コロンの有無・全角半角・前後の空白に関わらず、合図の後ろを丸ごと題にする', () => {
    const state = running().state;
    const forms = [
      '追加:牛乳を買う', // 空白なし
      '追加：牛乳を買う', // 全角コロン
      '追加 牛乳を買う', // コロンなし
      '追加牛乳を買う', // 区切りなし
      '追加 : 牛乳を買う',
      '追加:  牛乳を買う',
      '足して: 牛乳を買う',
      '加えて 牛乳を買う',
      'タスクを追加: 牛乳を買う',
    ];
    for (const form of forms) expect(addedTitle(state, form), form).toBe('牛乳を買う');
    // 題の中の空白とコロンは題の一部として残る。
    expect(addedTitle(state, '追加:A社 への返信: 見積もり')).toBe('A社 への返信: 見積もり');
  });

  it('改行を含む発話からは、1 行目だけを題にしたタスクを足さない', () => {
    // ★ 留めるのは「1 行目だけの題で足さない」ことだけ。いまの実物はこの発話を受け取らない (null を返す) が、
    //   断る・行をつないで足す、のどれが正しいかはここでは決めない (入力欄は 1 行なので、今日の画面から改行は入らない)。
    const state = running().state;
    // 標本: 1 行なら、その題で足す。
    expect(addedTitle(state, '追加: 資料を読む')).toBe('資料を読む');
    const t = coachTurn(state, '追加: 資料を読む\n明日でもいい', TODAY);
    const nodes = t === null || t.state === null ? state.nodes : t.state.nodes;
    expect(nodes.map((n) => n.title)).not.toContain('資料を読む');
  });
});
