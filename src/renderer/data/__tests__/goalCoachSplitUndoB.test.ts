/**
 * ゴールコーチ: 「できなかった」のタスクを割る 1 手 (2026-12-23)。
 *
 * 割った結果は**値ごと**留める —— 部品の題・分・番号・並び、返事の全文、押せるボタン、割ったあとの状態。
 * 断片の `toContain` では、題の番号が 1 つずれても・助言が別の原因の物でも・一覧の改行が消えても通ってしまう。
 *
 * 状態は手で組む (聞き取りを通すと、題と分が立場の定義に引きずられて境目の標本を置けない)。
 * 日付は固定 (`TODAY`)。実時計は読まない。
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_NODES,
  MAX_SPLIT_PARTS,
  MIN_SPLIT_MINUTES,
  coachTurn,
  personaOf,
  sanitizeCoachState,
  splitMinutes,
  splitParts,
  type CoachState,
  type CoachTurn,
  type GoalNode,
} from '../goalCoach';

const TODAY = '2026-12-23';
const DUE = '2027-01-31';

/** タスク 1 つ (親はマイルストーン #3・期日は同じ)。 */
const task = (id: number, title: string, minutes: number, extra: Partial<GoalNode> = {}): GoalNode => ({
  id,
  parent: 3,
  kind: 'task',
  title,
  due: DUE,
  minutes,
  done: false,
  ...extra,
});

const SKELETON: readonly GoalNode[] = [
  { id: 1, parent: null, kind: 'purpose', title: '家族を安心させる', due: null, minutes: 0, done: false },
  { id: 2, parent: 1, kind: 'goal', title: '月の売上を 100 万円にする', due: '2027-03-31', minutes: 0, done: false },
  { id: 3, parent: 2, kind: 'milestone', title: '現状の数字をつかむ', due: DUE, minutes: 0, done: false },
];

/** 進行中の計画。#5 は 3 つに・#6 は 2 つに割れる。#8 だけが優先度を持つ。 */
function plan(tasks: readonly GoalNode[] = [task(4, '請求書の様式を決める', 20), task(5, '見込み客を書き出す', 32), task(6, '価格表を作り直す', 12), task(8, '提案書を送る', 45, { priority: 2 })]): CoachState {
  return {
    v: 1,
    phase: 'active',
    persona: 'owner',
    answers: { goal: '月の売上を 100 万円にする', why: '家族を安心させる', due: '2027-03-31', hours: '60分', measure: '月次売上', blocker: '営業の時間が取れない' },
    startedOn: '2026-12-01',
    nodes: [...SKELETON, ...tasks],
    nextId: 9,
  };
}

/** 計画を `total` 件ちょうどまで埋める (埋め草は割る対象にしない 10 分のタスク)。 */
function crowded(s: CoachState, total: number): CoachState {
  const extra = Array.from({ length: total - s.nodes.length }, (_, i) => task(s.nextId + i, `埋め草 ${i}`, 10));
  return { ...s, nodes: [...s.nodes, ...extra], nextId: s.nextId + extra.length };
}

function say(s: CoachState, line: string): CoachTurn & { readonly state: CoachState } {
  const t = coachTurn(s, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応答しませんでした: ${line}`);
  return t as CoachTurn & { readonly state: CoachState };
}

const related = () => personaOf('owner').services;
const titlesOf = (s: CoachState, ids: readonly number[]): string[] => ids.map((id) => s.nodes.find((n) => n.id === id)?.title ?? `(#${id} が無い)`);

const ADVICE_LARGE = '1 つが小さくなったので、今日は最初の 1 つだけやってみてください。';
const ADVICE_TIME = '使える時間が実態に合っていない可能性があります。「見直して」で、時間が足りているかを数字で確かめてください。';
const ADVICE_START = '最初の一歩だけで構いません。それが終われば、次は迷わず進められます。';

describe('割る: 原因ごとの題・分・助言 (返事の全文と状態)', () => {
  it('前提: 標本の #5 は 3 つ、#6 は 2 つに割れる (割る数の上限は 3)', () => {
    expect(MAX_SPLIT_PARTS).toBe(3);
    expect(MIN_SPLIT_MINUTES).toBe(5);
    expect(splitParts(32)).toBe(3);
    expect(splitParts(12)).toBe(2);
    expect(splitMinutes(32, 3, 'large')).toEqual([12, 10, 10]);
    expect(splitMinutes(32, 3, 'start')).toEqual([5, 14, 13]);
    expect(splitMinutes(12, 2, 'start')).toEqual([5, 7]);
    // 関連画面の期待値 (`related()`) は立場の定義から引く。空なら「関連画面を落とした」返事と見分けられず、
    // 立場ごとに同じなら「別の立場の画面を出した」返事と見分けられないので、ここで留める。
    expect(related().length).toBeGreaterThan(0);
    expect(related()).not.toEqual(personaOf('student').services);
  });

  it('★ 「大きすぎた」: 題に (何番目/全体) を付け、最初の部品が元の番号・残りは新しい番号で、元の場所に並ぶ', () => {
    const before = plan();
    const t = say(before, '#5 できなかった 大きすぎた');
    expect(t.text).toBe(
      '原因は「大きすぎた」ですね。#5 「見込み客を書き出す」(32分) を 3 つに割りました (合計 32分は変わりません)。\n' +
        '☐ #5 見込み客を書き出す（1/3） (12分)\n' +
        '☐ #9 見込み客を書き出す（2/3） (10分)\n' +
        '☐ #10 見込み客を書き出す（3/3） (10分)\n' +
        `\n${ADVICE_LARGE}`,
    );
    expect(t.suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(t.relatedServices).toEqual(related());
    expect(t.state).toStrictEqual({
      ...before,
      nodes: [
        ...SKELETON,
        task(4, '請求書の様式を決める', 20),
        task(5, '見込み客を書き出す（1/3）', 12),
        task(9, '見込み客を書き出す（2/3）', 10),
        task(10, '見込み客を書き出す（3/3）', 10),
        task(6, '価格表を作り直す', 12),
        task(8, '提案書を送る', 45, { priority: 2 }),
      ],
      nextId: 11,
    });
    // 保存して読み戻しても同じ
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(t.state)))).toEqual(t.state);
  });

  it('★ 「時間が取れなかった」: 題は「短く 何番目/全体」、助言は時間の見直し', () => {
    const before = plan();
    const t = say(before, '#5 できなかった 時間が取れなかった');
    expect(t.text).toBe(
      '原因は「時間が取れなかった」ですね。#5 「見込み客を書き出す」(32分) を 3 つに割りました (合計 32分は変わりません)。\n' +
        '☐ #5 見込み客を書き出す（短く 1/3） (12分)\n' +
        '☐ #9 見込み客を書き出す（短く 2/3） (10分)\n' +
        '☐ #10 見込み客を書き出す（短く 3/3） (10分)\n' +
        `\n${ADVICE_TIME}`,
    );
    expect(t.suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(t.state).toStrictEqual({
      ...before,
      nodes: [
        ...SKELETON,
        task(4, '請求書の様式を決める', 20),
        task(5, '見込み客を書き出す（短く 1/3）', 12),
        task(9, '見込み客を書き出す（短く 2/3）', 10),
        task(10, '見込み客を書き出す（短く 3/3）', 10),
        task(6, '価格表を作り直す', 12),
        task(8, '提案書を送る', 45, { priority: 2 }),
      ],
      nextId: 11,
    });
  });

  it('★ 「何から始めるか分からなかった」: 最初の 1 つだけが「最初の一歩」(最小の分)、残りは残りの中で数え直す', () => {
    const before = plan();
    const t = say(before, '#5 できなかった 何から始めるか分からなかった');
    expect(t.text).toBe(
      '原因は「何から始めるか分からなかった」ですね。#5 「見込み客を書き出す」(32分) を 3 つに割りました (合計 32分は変わりません)。\n' +
        '☐ #5 見込み客を書き出す（最初の一歩: 何をやるかを 1 行で書く） (5分)\n' +
        '☐ #9 見込み客を書き出す（1/2） (14分)\n' +
        '☐ #10 見込み客を書き出す（2/2） (13分)\n' +
        `\n${ADVICE_START}`,
    );
    expect(t.suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(t.state).toStrictEqual({
      ...before,
      nodes: [
        ...SKELETON,
        task(4, '請求書の様式を決める', 20),
        task(5, '見込み客を書き出す（最初の一歩: 何をやるかを 1 行で書く）', 5),
        task(9, '見込み客を書き出す（1/2）', 14),
        task(10, '見込み客を書き出す（2/2）', 13),
        task(6, '価格表を作り直す', 12),
        task(8, '提案書を送る', 45, { priority: 2 }),
      ],
      nextId: 11,
    });
  });

  it('2 つにしか割れないタスクでも、番号の振り方は同じ (「最初の一歩」の残りは 1/1)', () => {
    const large = say(plan(), '#6 できなかった 大きすぎた');
    expect(titlesOf(large.state, [6, 9])).toEqual(['価格表を作り直す（1/2）', '価格表を作り直す（2/2）']);
    expect(large.text).toBe(
      '原因は「大きすぎた」ですね。#6 「価格表を作り直す」(12分) を 2 つに割りました (合計 12分は変わりません)。\n' +
        '☐ #6 価格表を作り直す（1/2） (6分)\n' +
        '☐ #9 価格表を作り直す（2/2） (6分)\n' +
        `\n${ADVICE_LARGE}`,
    );
    const time = say(plan(), '#6 できなかった 時間が取れなかった');
    expect(titlesOf(time.state, [6, 9])).toEqual(['価格表を作り直す（短く 1/2）', '価格表を作り直す（短く 2/2）']);
    const start = say(plan(), '#6 できなかった 何から始めるか分からなかった');
    expect(start.text).toBe(
      '原因は「何から始めるか分からなかった」ですね。#6 「価格表を作り直す」(12分) を 2 つに割りました (合計 12分は変わりません)。\n' +
        '☐ #6 価格表を作り直す（最初の一歩: 何をやるかを 1 行で書く） (5分)\n' +
        '☐ #9 価格表を作り直す（1/1） (7分)\n' +
        `\n${ADVICE_START}`,
    );
    expect(start.state.nodes.length).toBe(plan().nodes.length + 1);
    expect(start.state.nextId).toBe(10);
  });

  it('原因を後から答えても (番号・ボタンの名前)、同じ発話にあった時と同じ結果になり、保留は外れる', () => {
    const asked = say(plan(), '#5 できなかった');
    expect(asked.state.splitFor).toBe(5);
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ['1', '#5 できなかった 大きすぎた', ADVICE_LARGE],
      ['大きすぎた', '#5 できなかった 大きすぎた', ADVICE_LARGE],
      ['2', '#5 できなかった 時間が取れなかった', ADVICE_TIME],
      ['時間が取れなかった', '#5 できなかった 時間が取れなかった', ADVICE_TIME],
      ['3', '#5 できなかった 何から始めるか分からなかった', ADVICE_START],
      ['何から始めるか分からなかった', '#5 できなかった 何から始めるか分からなかった', ADVICE_START],
    ];
    for (const [answer, oneLine, advice] of cases) {
      const later = say(asked.state, answer);
      const direct = say(plan(), oneLine);
      expect(later.text, answer).toBe(direct.text);
      expect(later.text.endsWith(`\n\n${advice}`), answer).toBe(true);
      expect(later.suggestions, answer).toEqual(['今日の予定', '全体を見せて']);
      expect(later.state, answer).toStrictEqual(direct.state);
      expect(Object.hasOwn(later.state, 'splitFor'), answer).toBe(false);
    }
    // 対照: 答える前の状態は保留の欄を持つ
    expect(Object.hasOwn(asked.state, 'splitFor')).toBe(true);
  });

  it('助言は原因ごとに別の文で、3 つとも互いに違う', () => {
    const advice = (line: string): string => {
      const text = say(plan(), line).text;
      return text.slice(text.lastIndexOf('\n\n') + 2);
    };
    const got = [advice('#5 できなかった 大きすぎた'), advice('#5 できなかった 時間が取れなかった'), advice('#5 できなかった 何から始めるか分からなかった')];
    expect(got).toEqual([ADVICE_LARGE, ADVICE_TIME, ADVICE_START]);
    // 数えるのは製品が返した文 (検査の定数どうしを比べても、製品が何を返しても通ってしまう)
    expect(new Set(got).size).toBe(3);
    for (const a of got) expect(a.length).toBeGreaterThan(0);
  });
});

describe('割る: 優先度の持ち越し', () => {
  it('★ 優先度のあるタスクを割ると、どの部品も同じ優先度を持つ', () => {
    const before = plan();
    const t = say(before, '#8 できなかった 大きすぎた');
    expect(t.state.nodes.slice(-3)).toStrictEqual([
      task(8, '提案書を送る（1/3）', 15, { priority: 2 }),
      task(9, '提案書を送る（2/3）', 15, { priority: 2 }),
      task(10, '提案書を送る（3/3）', 15, { priority: 2 }),
    ]);
  });

  it('★ 優先度の無いタスクを割っても、部品に優先度の欄は生えない (値の無い欄を持たせない)', () => {
    const t = say(plan(), '#5 できなかった 大きすぎた');
    const made = t.state.nodes.filter((n) => n.title.startsWith('見込み客を書き出す（'));
    expect(made.map((n) => n.id)).toEqual([5, 9, 10]);
    expect(made.map((n) => Object.hasOwn(n, 'priority'))).toEqual([false, false, false]);
    expect(made.map((n) => Object.keys(n).sort())).toEqual([
      ['done', 'due', 'id', 'kind', 'minutes', 'parent', 'title'],
      ['done', 'due', 'id', 'kind', 'minutes', 'parent', 'title'],
      ['done', 'due', 'id', 'kind', 'minutes', 'parent', 'title'],
    ]);
    // 対照: 優先度を持つタスクの部品には欄が在る (針が当たることの標本)
    const withPriority = say(plan(), '#8 できなかった 大きすぎた').state.nodes.filter((n) => n.title.startsWith('提案書を送る（'));
    expect(withPriority.map((n) => Object.hasOwn(n, 'priority'))).toEqual([true, true, true]);
  });
});

describe('割る: 長い題は、番号の印を付ける余白を空けてから切る', () => {
  // 題の上限は 160 文字。印 (いちばん長い「最初の一歩…」で 22 文字) のために 24 文字を空け、元の題は 136 文字までを使う。
  const longPlan = (chars: number): CoachState => plan([task(4, '請求書の様式を決める', 20), task(5, 'あ'.repeat(chars), 32)]);
  const SUFFIX_START = '（最初の一歩: 何をやるかを 1 行で書く）';

  it('136 文字ちょうどの題は切らずに印を付ける', () => {
    const title = 'あ'.repeat(136);
    const t = say(longPlan(136), '#5 できなかった 大きすぎた');
    expect(titlesOf(t.state, [5, 9, 10])).toEqual([`${title}（1/3）`, `${title}（2/3）`, `${title}（3/3）`]);
  });

  it('★ 137 文字の題は 135 文字 + 「…」に切ってから印を付ける (印は欠けない)', () => {
    const base = `${'あ'.repeat(135)}…`;
    const t = say(longPlan(137), '#5 できなかった 大きすぎた');
    expect(titlesOf(t.state, [5, 9, 10])).toEqual([`${base}（1/3）`, `${base}（2/3）`, `${base}（3/3）`]);
  });

  it('★ 上限いっぱい (160 文字) の題でも、どの原因でも印が残り、題は上限に収まる', () => {
    const base = `${'あ'.repeat(135)}…`;
    const large = say(longPlan(160), '#5 できなかった 大きすぎた');
    expect(titlesOf(large.state, [5, 9, 10])).toEqual([`${base}（1/3）`, `${base}（2/3）`, `${base}（3/3）`]);
    const time = say(longPlan(160), '#5 できなかった 時間が取れなかった');
    expect(titlesOf(time.state, [5, 9, 10])).toEqual([`${base}（短く 1/3）`, `${base}（短く 2/3）`, `${base}（短く 3/3）`]);
    const start = say(longPlan(160), '#5 できなかった 何から始めるか分からなかった');
    expect(titlesOf(start.state, [5, 9, 10])).toEqual([`${base}${SUFFIX_START}`, `${base}（1/2）`, `${base}（2/2）`]);
    expect(Array.from(SUFFIX_START).length).toBe(22);
    for (const s of [large.state, time.state, start.state]) {
      for (const n of s.nodes) expect(Array.from(n.title).length).toBeLessThanOrEqual(160);
      expect(sanitizeCoachState(JSON.parse(JSON.stringify(s)))).toEqual(s);
    }
    // 返事の一覧にも、切った題がそのまま出る (元の題は見出しに全文で出る)
    expect(start.text).toBe(
      `原因は「何から始めるか分からなかった」ですね。#5 「${'あ'.repeat(160)}」(32分) を 3 つに割りました (合計 32分は変わりません)。\n` +
        `☐ #5 ${base}${SUFFIX_START} (5分)\n☐ #9 ${base}（1/2） (14分)\n☐ #10 ${base}（2/2） (13分)\n\n${ADVICE_START}`,
    );
  });
});

describe('割る: 計画の上限 (MAX_NODES) の境目', () => {
  // 断りの文の頭 (字面)。上限の数は下の「前提」が製品の定数と突き合わせる —— describe の本体 (収集時) では製品の値を読まない。
  // 続きの「完了した物を整理してください。」は留めない: 完了した物を計画から外す言い方がコーチに無く、利用者はその指示に従えない
  // (2026-12-23 の監査で実測 —— 製品側の文の問題なので、検査が仕様として固定しない)。
  const REFUSAL_HEAD = '計画が大きくなりすぎていて割れません (上限 200)。';
  const CAUSE_ASK_HEAD = '原因はどれに近いですか？';

  it('前提: 計画の上限は 200 件 (断りの文が名乗る数)', () => {
    expect(MAX_NODES).toBe(200);
  });

  it('★ 割った結果がちょうど上限なら割る (3 つに割る = 2 件増える)', () => {
    const before = crowded(plan(), MAX_NODES - 2);
    expect(before.nodes).toHaveLength(MAX_NODES - 2);
    const t = say(before, '#5 できなかった 大きすぎた');
    expect(t.state.nodes).toHaveLength(MAX_NODES);
    expect(titlesOf(t.state, [5, before.nextId, before.nextId + 1])).toEqual(['見込み客を書き出す（1/3）', '見込み客を書き出す（2/3）', '見込み客を書き出す（3/3）']);
    expect(t.state.nextId).toBe(before.nextId + 2);
    expect(t.suggestions).toEqual(['今日の予定', '全体を見せて']);
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(t.state)))).toEqual(t.state);
  });

  it('上限より 1 件少なく収まるなら、もちろん割る', () => {
    const before = crowded(plan(), MAX_NODES - 3);
    const t = say(before, '#5 できなかった 大きすぎた');
    expect(t.state.nodes).toHaveLength(MAX_NODES - 1);
  });

  it('★ 割った結果が上限を 1 件でも超えるなら割らない: 状態はそのまま・ボタンは「全体を見せて」だけ', () => {
    const before = crowded(plan(), MAX_NODES - 1);
    const t = say(before, '#5 できなかった 大きすぎた');
    expect(t.state).toStrictEqual(before);
    expect(t.text.startsWith(REFUSAL_HEAD)).toBe(true);
    expect(t.suggestions).toEqual(['全体を見せて']);
    expect(t.relatedServices).toEqual(related());
    // 同じ計画でも、2 つに割るタスク (1 件しか増えない) なら上限ちょうどに収まるので割る
    const two = say(before, '#6 できなかった 大きすぎた');
    expect(two.state.nodes).toHaveLength(MAX_NODES);
    expect(titlesOf(two.state, [6, before.nextId])).toEqual(['価格表を作り直す（1/2）', '価格表を作り直す（2/2）']);
  });

  it('上限いっぱいの計画では、2 つに割るタスクも割らない', () => {
    const before = crowded(plan(), MAX_NODES);
    const t = say(before, '#6 できなかった 大きすぎた');
    expect(t.state).toStrictEqual(before);
    expect(t.text.startsWith(REFUSAL_HEAD)).toBe(true);
    expect(t.suggestions).toEqual(['全体を見せて']);
  });

  it('原因の答えを待っている計画が上限に達していたら、答えが来ても割らずに保留だけ外す (同じ問いを繰り返さない)', () => {
    // 保留つきの状態は手で組む。「聞く時点で割れないと分かっているのに原因を聞く」流れ (今日の製品はそう動く) を
    // この検査の前提にしない —— 留めるのは「保留つきで上限に当たったときの 1 手」だけ。
    const full = crowded(plan(), MAX_NODES - 1);
    const pending: CoachState = { ...full, splitFor: 5 };
    for (const answer of ['大きすぎた', '2', '何から始めるか分からなかった']) {
      const t = say(pending, answer);
      expect(t.state, answer).toStrictEqual(full);
      expect(Object.hasOwn(t.state, 'splitFor'), answer).toBe(false);
      expect(t.text.startsWith(REFUSAL_HEAD), answer).toBe(true);
      expect(t.text, answer).not.toContain(CAUSE_ASK_HEAD);
      expect(t.suggestions, answer).toEqual(['全体を見せて']);
    }
    // 対照: 保留の欄は手で組んだ状態に在り、問いの文は聞くときの返事に実際に出る (上の「無い」が当たることの標本)
    expect(Object.hasOwn(pending, 'splitFor')).toBe(true);
    expect(say(plan(), '#5 できなかった').text).toContain(CAUSE_ASK_HEAD);
    // 対照: 同じ保留でも、余裕のある計画なら割る
    const roomy: CoachState = { ...crowded(plan(), MAX_NODES - 2), splitFor: 5 };
    expect(say(roomy, '大きすぎた').state.nodes).toHaveLength(MAX_NODES);
  });
});
