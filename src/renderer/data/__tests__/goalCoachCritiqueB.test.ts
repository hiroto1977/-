/**
 * ゴールコーチの「批判的な見直し」(critique) の後半 —— 期限・時間・障害・失敗の形。
 *
 * 見直しは**疑う所だけを挙げ、無ければ空を返す**。だから検査は「疑う所が 1 つも無い状態」を
 * 1 つ置き、そこから 1 か所だけ崩して**その 1 件だけ**が (段階と文面ごと) 出ることを見る。
 * 空であること (= 何も言わない) を主張する所には、同じ検査の中で「崩せば言う」標本を添える。
 *
 * 日付は固定 (実時計を読まない)。状態は手で組む —— 見直しは状態だけを読む純関数で、
 * 手で組めば「残り日数」「必要な分」を境界ちょうどに置ける。
 * 手で組む状態は**木の組み立て (`buildTree`) が作る形に合わせる** —— 答えた期限が 7 日より近ければ
 * ゴールの節の期日は「組んだ日 + 7 日」。合わない組み合わせ (「7 日に延ばした」と言いながら 14 日ぶんの
 * 時間を数える) を期待値に置くと、コーチが自分と食い違う答えを仕様として留めることになる。
 *
 * ★ ここで**意図して留めていない**振る舞い (監査で実測した製品側の食い違い —— 直すのは製品で、検査で固定しない):
 *   - 答えた期限が過ぎた後も、時間の指摘は「期限までに使えるのは約 N 時間」と言う (過ぎた期限でも平日 1 日・
 *     延ばして置いたゴールの期日が先なら その日数ぶん)。「過ぎています」と同じ一覧に並ぶ。
 *   - 不足が 0.1 時間の丸めより小さいと「約 10 時間 … 約 10 時間で、足りません」と同じ数が並ぶ。
 *   - 「期限を変える」で 7 日より近い期限へ変えると、木は 7 日に延びるのに「延ばして置いています」が出ない
 *     (近さを聞き取りを始めた日から測っているため)。
 *   - 「特にありません」「ありません。」「特にない」は「なし」と読まれず、「事実ですか、思い込みですか」と問い返される。
 */
import { describe, expect, it } from 'vitest';
import { MAX_TASK_MINUTES, PERSONAS, coachTurn, critique, newCoachState, type CoachState, type Critique, type GoalNode, type PersonaId } from '../goalCoach';
import { addIsoDays } from '../../../shared/isoDate';

const TODAY = '2026-12-23';

/** 今日から n 日後 (負なら前) の ISO 日付。 */
function day(n: number): string {
  const d = addIsoDays(TODAY, n);
  if (d === null) throw new Error(`日付を作れませんでした: ${n}`);
  return d;
}

/** 疑う所が出ない答え (数字のある測り方・十分に長い目的・読める期限・障害なし)。 */
function soundAnswers(): CoachState['answers'] {
  return {
    goal: '月の売上を 100 万円にする',
    why: '家族を安心させたいから',
    due: day(60),
    hours: '1時間',
    measure: '月次売上が 100 万円を超えること',
    blocker: 'なし',
  };
}

/** 合計が total 分になる未完了タスク (1 つは上限 `MAX_TASK_MINUTES` まで)。 */
function tasksOf(total: number, due: string, parent: number, firstId: number): GoalNode[] {
  const out: GoalNode[] = [];
  let rest = total;
  let id = firstId;
  while (rest > 0) {
    const minutes = Math.min(MAX_TASK_MINUTES, rest);
    out.push({ id, parent, kind: 'task', title: `作業 ${id}`, due, minutes, done: false });
    rest -= minutes;
    id += 1;
  }
  return out;
}

interface Shape {
  readonly answers?: CoachState['answers'];
  readonly persona?: PersonaId | null;
  readonly startedOn?: string;
  /** ゴールの節の期日 (逆算で置いた期限)。 */
  readonly goalDue?: string;
  /** 未完了タスクの合計分。 */
  readonly needMinutes?: number;
  /** 木そのものを差し替える (ゴールの節が無い状態など)。 */
  readonly nodes?: readonly GoalNode[];
}

/**
 * 疑う所が 1 つも無い状態を土台に、渡した所だけを差し替える。
 * ペルソナは既定で null (失敗の形の 1 件を出さない —— その 1 件は専用の検査が見る)。
 */
function stateOf(shape: Shape = {}): CoachState {
  const goalDue = shape.goalDue ?? day(60);
  const tasks = tasksOf(shape.needMinutes ?? 0, goalDue, 3, 4);
  const nodes: readonly GoalNode[] = shape.nodes ?? [
    { id: 1, parent: null, kind: 'purpose', title: '家族を安心させたいから', due: null, minutes: 0, done: false },
    { id: 2, parent: 1, kind: 'goal', title: '月の売上を 100 万円にする', due: goalDue, minutes: 0, done: false },
    { id: 3, parent: 2, kind: 'milestone', title: '現状の数字をつかむ', due: goalDue, minutes: 0, done: false },
    ...tasks,
  ];
  return {
    v: 1,
    phase: 'active',
    persona: shape.persona === undefined ? null : shape.persona,
    answers: shape.answers ?? soundAnswers(),
    startedOn: shape.startedOn ?? day(-30),
    nodes,
    nextId: nodes.length + 1,
  };
}

const PAST_DUE = (due: string): Critique => ({
  severity: 'warn',
  message: `期限 ${due} はすでに過ぎています。逆算は無効なので、新しい期限を決め直してください。`,
});

const STRETCHED: Critique = {
  severity: 'info',
  message: '期限まで 7 日未満だったので、逆算は 7 日に延ばして置いています。本当にその期限が動かせないなら、範囲を削るほうが先です。',
};

const SHORT_OF_TIME = (needHours: string, haveHours: string): Critique => ({
  severity: 'warn',
  message: `必要な作業は約 ${needHours} 時間、期限までに使えるのは約 ${haveHours} 時間で、足りません。時間を増やすか、範囲を削るか、期限を延ばすかのどれかを選ぶ必要があります。`,
});

const DOUBT_BLOCKER = (blocker: string): Critique => ({
  severity: 'info',
  message: `「${blocker}」は事実ですか、それとも思い込みですか？ 先に小さく試して確かめれば、計画全体を変えずに済むかもしれません。`,
});

const PRE_MORTEM = (risk: string): Critique => ({
  severity: 'info',
  message: `失敗するとしたら: ${risk}。この形を避ける仕組み (測定日を予定に入れる・先に時間を確保する) を 1 つ置いてください。`,
});

/** 経営者 (`owner`) の失敗の形 —— 製品の表から引かず、字面で持つ (引くと「表と同じ」しか言えない)。 */
const OWNER_RISK = '忙しさで測定が止まり、効いたかどうかが分からないまま終わる';

describe('ゴールコーチの見直し: 疑う所が無ければ何も言わない', () => {
  it('土台の状態は空を返す (崩せばその 1 件が出る)', () => {
    expect(critique(stateOf(), TODAY)).toEqual([]);
    // 標本: 同じ土台で障害を 1 つ書けば、その 1 件だけが出る (空は「何も見ていない」ではない)。
    expect(critique(stateOf({ answers: { ...soundAnswers(), blocker: '営業の時間が取れない' } }), TODAY)).toEqual([DOUBT_BLOCKER('営業の時間が取れない')]);
  });
});

describe('ゴールコーチの見直し: 過ぎた期限', () => {
  it('期限が昨日なら、期限の日付を名指しして「過ぎています」と警告する', () => {
    const s = stateOf({ answers: { ...soundAnswers(), due: day(-1) }, goalDue: day(-1) });
    expect(critique(s, TODAY)).toEqual([PAST_DUE('2026-12-22')]);
  });

  it('期限が今日・明日なら「過ぎています」とは言わない (今日はまだ期限の内)', () => {
    const on = (offset: number): readonly Critique[] => critique(stateOf({ answers: { ...soundAnswers(), due: day(offset) }, goalDue: day(offset) }), TODAY);
    expect(on(0)).toEqual([]);
    expect(on(1)).toEqual([]);
    // 標本: 1 日だけ手前へ動かすと言う (境界は「今日より前」)。
    expect(on(-1)).toEqual([PAST_DUE(day(-1))]);
  });

  it('同じ期限でも、見る日が期限を越えた時点で言い始める', () => {
    const s = stateOf({ answers: { ...soundAnswers(), due: '2026-12-25' }, goalDue: '2026-12-25' });
    expect(critique(s, '2026-12-24')).toEqual([]);
    expect(critique(s, '2026-12-25')).toEqual([]);
    expect(critique(s, '2026-12-26')).toEqual([PAST_DUE('2026-12-25')]);
  });

  it('過ぎた期限には「延ばして置いた」を重ねて言わない (期限についての指摘は「過ぎた」の 1 件)', () => {
    // 2 日前に始めて「翌日」を期限に答えた状態 (木は 7 日に延びて day(5) が期日)。もう過ぎているので、
    // 期限については警告のほうだけを出す。未完了のタスクは置いていない —— 時間の指摘はこの検査の外。
    const s = stateOf({ answers: { ...soundAnswers(), due: day(-1) }, startedOn: day(-2), goalDue: day(5) });
    expect(critique(s, TODAY)).toEqual([PAST_DUE(day(-1))]);
  });
});

describe('ゴールコーチの見直し: 近すぎる期限', () => {
  it('始めた日に 3 日後の期限を答えていれば、逆算を 7 日に延ばしたことを 💭 (info) で告げる', () => {
    const s = stateOf({ answers: { ...soundAnswers(), due: day(3) }, startedOn: TODAY, goalDue: day(7) });
    expect(critique(s, TODAY)).toEqual([STRETCHED]);
  });

  it('境界は 7 日 —— 始めた日の 6 日後なら告げ、7 日後 (延ばしていない) なら告げない', () => {
    // 木の組み立ては「7 日より近い期限」だけを 7 日へ延ばす。ちょうど 7 日後は延ばしていないので、言えば嘘になる。
    const on = (offset: number): readonly Critique[] => critique(stateOf({ answers: { ...soundAnswers(), due: day(offset) }, startedOn: TODAY, goalDue: day(7) }), TODAY);
    expect(on(6)).toEqual([STRETCHED]);
    expect(on(7)).toEqual([]);
  });

  it('始めた日から十分に先の期限なら、延ばしたとは言わない', () => {
    const far = stateOf({ answers: { ...soundAnswers(), due: day(60) }, startedOn: TODAY, goalDue: day(60) });
    expect(critique(far, TODAY)).toEqual([]);
    // 標本: 期限だけを 3 日後へ寄せると言う。
    const near = stateOf({ answers: { ...soundAnswers(), due: day(3) }, startedOn: TODAY, goalDue: day(7) });
    expect(critique(near, TODAY)).toEqual([STRETCHED]);
  });

  it('聞き取りで 3 日後の期限を答えると、計画の確認にその 1 行が出る', () => {
    const lines = ['目標を決めたい', '1', '月の売上を 100 万円にする', '家族を安心させたいから', day(3), '8時間', '月次売上が 100 万円を超えること', 'なし'];
    let state: CoachState | null = null;
    let text = '';
    for (const l of lines) {
      const t = coachTurn(state, l, TODAY);
      if (t === null) throw new Error(`コーチが応答しませんでした: ${l}`);
      state = t.state;
      text = t.text;
    }
    expect(state?.phase).toBe('review');
    expect(text.split('\n')).toContain(`💭 ${STRETCHED.message}`);
  });
});

describe('ゴールコーチの見直し: 時間が足りるか', () => {
  it('使える時間は「残り日数 × 5 ÷ 7 (切り捨て) の平日 × 1 日の時間」—— 残り 14 日・1 日 1 時間なら 10 時間', () => {
    const fits = stateOf({ goalDue: day(14), needMinutes: 600 });
    expect(critique(fits, TODAY)).toEqual([]);
    const over = stateOf({ goalDue: day(14), needMinutes: 660 });
    expect(critique(over, TODAY)).toEqual([SHORT_OF_TIME('11', '10')]);
  });

  it('残り 10 日は平日 7 日 (50 ÷ 7 の切り捨て) —— 1 日 90 分なら 10.5 時間', () => {
    const answers = { ...soundAnswers(), hours: '90分' };
    expect(critique(stateOf({ answers, goalDue: day(10), needMinutes: 630 }), TODAY)).toEqual([]);
    expect(critique(stateOf({ answers, goalDue: day(10), needMinutes: 660 }), TODAY)).toEqual([SHORT_OF_TIME('11', '10.5')]);
  });

  it('必要な分がちょうど使える分と同じなら足りる・1 分でも超えれば警告する', () => {
    const at = (needMinutes: number): readonly Critique[] => critique(stateOf({ goalDue: day(14), needMinutes }), TODAY);
    expect(at(599)).toEqual([]);
    expect(at(600)).toEqual([]);
    const over = at(601);
    expect(over).toHaveLength(1);
    expect(over[0]?.severity).toBe('warn');
    // 数字の部分は留めない —— 601 分も 600 分も 0.1 時間に丸めると同じ「10」で、「約 10 時間 … 約 10 時間で、足りません」と
    // 並ぶ (製品側の表示の食い違い)。ここで見るのは「1 分の超過で警告が出る」ことだけ。
    expect(over[0]?.message).toContain('時間で、足りません。時間を増やすか、範囲を削るか、期限を延ばすかのどれかを選ぶ必要があります。');
  });

  it('時間は 0.1 時間の単位に丸めて言う (500 分 → 8.3 時間・450 分 → 7.5 時間)', () => {
    const s = stateOf({ answers: { ...soundAnswers(), hours: '45分' }, goalDue: day(14), needMinutes: 500 });
    expect(critique(s, TODAY)).toEqual([SHORT_OF_TIME('8.3', '7.5')]);
  });

  it('1 日の時間を答えていなければ 1 時間として数える', () => {
    const sound = soundAnswers();
    const rest: CoachState['answers'] = { goal: sound.goal, why: sound.why, due: sound.due, measure: sound.measure, blocker: sound.blocker };
    expect(rest.hours).toBeUndefined();
    expect(critique(stateOf({ answers: rest, goalDue: day(14), needMinutes: 600 }), TODAY)).toEqual([]);
    expect(critique(stateOf({ answers: rest, goalDue: day(14), needMinutes: 690 }), TODAY)).toEqual([SHORT_OF_TIME('11.5', '10')]);
  });

  it('ゴールの節が無い状態 (木を組む前) でも落ちずに答える', () => {
    expect(critique(stateOf({ nodes: [] }), TODAY)).toEqual([]);
    // 標本: 同じ「節が無い」状態でも、障害を書けばその 1 件は出る (空は例外の握り潰しではない)。
    expect(critique(stateOf({ nodes: [], answers: { ...soundAnswers(), blocker: '人手が足りない' } }), TODAY)).toEqual([DOUBT_BLOCKER('人手が足りない')]);
    // 始めたばかりの状態 (答えも木も無い) も、落ちずに警告 3 件 (数字が無い・目的が短い・期限が読めない) だけを返す。
    const fresh = critique(newCoachState(TODAY), TODAY);
    expect(fresh.map((c) => c.severity)).toEqual(['warn', 'warn', 'warn']);
  });
});

describe('ゴールコーチの見直し: 障害は事実か思い込みか', () => {
  it('障害が書かれていれば、その言葉を引いて 💭 (info) で問い返す', () => {
    const s = stateOf({ answers: { ...soundAnswers(), blocker: '営業の時間が取れない' } });
    expect(critique(s, TODAY)).toEqual([DOUBT_BLOCKER('営業の時間が取れない')]);
  });

  it('「なし」に当たる答え・空の答え・答えていない場合は問い返さない', () => {
    for (const none of ['なし', 'ない', '特になし', '無し', 'ありません', '']) {
      expect(critique(stateOf({ answers: { ...soundAnswers(), blocker: none } }), TODAY), `「${none}」`).toEqual([]);
    }
    const sound = soundAnswers();
    const unanswered: CoachState['answers'] = { goal: sound.goal, why: sound.why, due: sound.due, hours: sound.hours, measure: sound.measure };
    expect(unanswered.blocker).toBeUndefined();
    expect(critique(stateOf({ answers: unanswered }), TODAY)).toEqual([]);
    // 標本: 何か書けば問い返す。
    expect(critique(stateOf({ answers: { ...unanswered, blocker: '資金' } }), TODAY)).toEqual([DOUBT_BLOCKER('資金')]);
  });

  it('「ない」「なし」「ありません」で始まるだけの文は、障害として問い返す', () => {
    for (const b of ['ないものねだりをしてしまう', 'なしでは済まない事情がある', 'ありませんとは言い切れない']) {
      expect(critique(stateOf({ answers: { ...soundAnswers(), blocker: b } }), TODAY), b).toEqual([DOUBT_BLOCKER(b)]);
    }
  });
});

describe('ゴールコーチの見直し: 失敗の形 (pre-mortem)', () => {
  it('ペルソナごとに、その人の失敗の形を 💭 (info) で添える', () => {
    expect(PERSONAS.length).toBeGreaterThanOrEqual(7);
    // 失敗の形が全員ちがうこと —— 同じ文が並んでいたら、下の照合は「別の人の形を出す」取り違えを見分けられない。
    expect(new Set(PERSONAS.map((p) => p.risk)).size).toBe(PERSONAS.length);
    for (const p of PERSONAS) {
      expect(p.risk.length, p.id).toBeGreaterThan(0);
      // 期待値は表の行そのものから取る (見直しが使う引き当て `personaOf` を通さない)。
      expect(critique(stateOf({ persona: p.id }), TODAY), p.id).toEqual([PRE_MORTEM(p.risk)]);
    }
  });

  it('経営者の失敗の形は「測定が止まる」', () => {
    expect(critique(stateOf({ persona: 'owner' }), TODAY)).toEqual([
      {
        severity: 'info',
        message:
          '失敗するとしたら: 忙しさで測定が止まり、効いたかどうかが分からないまま終わる。この形を避ける仕組み (測定日を予定に入れる・先に時間を確保する) を 1 つ置いてください。',
      },
    ]);
  });

  it('ペルソナが決まっていなければ、失敗の形は言わない (落ちもしない)', () => {
    expect(critique(stateOf({ persona: null }), TODAY)).toEqual([]);
    // 標本: ペルソナを決めれば言う。
    expect(critique(stateOf({ persona: 'owner' }), TODAY)).toEqual([PRE_MORTEM(OWNER_RISK)]);
  });

  it('指摘は 期限 → 時間 → 障害 → 失敗の形 の順に並び、失敗の形が最後', () => {
    const s = stateOf({
      persona: 'owner',
      answers: { ...soundAnswers(), due: day(3), blocker: '営業の時間が取れない' },
      startedOn: TODAY,
      // 3 日後の期限は 7 日に延ばして置く —— ゴールの期日は 7 日後 (平日 5 日 × 1 時間 = 5 時間)。
      goalDue: day(7),
      needMinutes: 660,
    });
    expect(critique(s, TODAY)).toEqual([STRETCHED, SHORT_OF_TIME('11', '5'), DOUBT_BLOCKER('営業の時間が取れない'), PRE_MORTEM(OWNER_RISK)]);
  });
});
