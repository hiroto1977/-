/**
 * ゴールコーチの「読み」の境目 (立場・期限・1 日の時間・答えの長さ・取り消しの言い回し)。
 *
 * `goalCoach.test.ts` は代表的な答えが読めることを見る。ここは**境目**を見る ——
 * 前後の空白・数と単位の間の空白・ちょうど上限の値・今日ちょうどの日付・同じ長さの語・
 * 言葉に貼り付いた「取り消し」。境目の片側だけを見る検査は、比較の向きが変わっても通る。
 *
 * どの「読めない (null)・変えない」の主張にも、同じ `it` の中に「読める・変わる」標本を置く
 * (針が的に当たることを示す)。日付は固定 (`TODAY`) で、実時計は読まない。
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_ANSWER_CHARS,
  PERSONAS,
  buildTree,
  coachTurn,
  detectPersona,
  newCoachState,
  parseDailyMinutes,
  parseDue,
  personaOf,
  sanitizeCoachState,
  type CoachState,
  type CoachTurn,
  type PersonaId,
  withoutAsked,
} from '../goalCoach';

const TODAY = '2026-12-23';

/** 話しかける (コーチが受けなければ落とす)。 */
function say(state: CoachState, line: string): CoachTurn & { readonly state: CoachState } {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応答しませんでした: ${line}`);
  return t as CoachTurn & { readonly state: CoachState };
}

/** 聞き取りを終え、計画の確認 (review) まで進めた状態。 */
function reviewing(): CoachState {
  let state = newCoachState(TODAY);
  for (const line of ['会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', '1時間', '1 週間に学んだ時間', 'なし']) state = say(state, line).state;
  expect(state.phase).toBe('review');
  return state;
}

/** 計画を確定した (active) 状態。 */
const active = (): CoachState => say(reviewing(), '進めて').state;

const taskOf = (s: CoachState, id: number) => {
  const n = s.nodes.find((x) => x.id === id && x.kind === 'task');
  if (n === undefined) throw new Error(`#${id} というタスクがありません`);
  return n;
};

/** 表の中での立場の順番 (0 始まり)。 */
const orderOf = (id: PersonaId): number => PERSONAS.findIndex((p) => p.id === id);

describe('立場の読み: 番号', () => {
  it('前後に空白が付いた番号も読む (半角・全角の空白)', () => {
    expect(detectPersona(' 1 ')).toBe('owner');
    expect(detectPersona('\u3000７\u3000')).toBe('household');
    expect(detectPersona('\t3\n')).toBe('professional');
  });

  // ★ 題は「N番」に言葉が続く形に絞る。「先頭の数字は何でも番号」とは主張しない ——
  // 数える語が付いた数 (「3年目の会社員です」) は `goalCoachReadAnswers.test.ts` が見る。
  it('「N番です」「N番にします」のように、番号 +「番」に言葉が続いても、その番号で決める', () => {
    expect(detectPersona('2番です')).toBe('freelancer');
    expect(detectPersona('2番でお願いします')).toBe('freelancer');
    expect(detectPersona('4番にします')).toBe('employee');
    // 番号だけ・番号 + 区切りの形も同じ番号
    expect(['2', '2番', '2.', '2、', '2。'].map(detectPersona)).toEqual(['freelancer', 'freelancer', 'freelancer', 'freelancer', 'freelancer']);
  });

  it('文の途中に在る数字は番号として読まず、言葉で決める', () => {
    // 標本: 先頭に在れば、同じ数字は番号として読まれる
    expect(detectPersona('5')).toBe('student');
    expect(detectPersona('入社 5 年目の社員')).toBe('employee');
    expect(detectPersona('入社 5 年目')).toBeNull();
  });

  it('文の末尾に在る数字・「N番」も番号として読まず、言葉で決める', () => {
    // 標本: 先頭に在れば番号
    expect(detectPersona('3')).toBe('professional');
    expect(detectPersona('3番')).toBe('professional');
    expect(detectPersona('社員番号は3')).toBe('employee');
    expect(detectPersona('会社員で、候補は3番')).toBe('employee');
    expect(detectPersona('候補は3番')).toBeNull();
  });

  it('2 桁の数は一覧の番号ではない (先頭の 1 桁だけを取り出さない)', () => {
    // 標本: 1 桁なら読める
    expect(detectPersona('1')).toBe('owner');
    expect(detectPersona('12')).toBeNull();
    expect(detectPersona('10')).toBeNull();
    expect(detectPersona('70')).toBeNull();
  });
});

describe('立場の読み: 言葉が 2 つの立場に当たるとき', () => {
  it('いちばん長く合った語の立場にする (表で後ろに在る短い語に取られない)', () => {
    // 前提: 長い語の立場が表で先・短い語の立場が表で後
    expect(personaOf('freelancer').markers).toContain('フリーランス');
    expect(personaOf('investor').markers).toContain('株');
    expect(orderOf('freelancer')).toBeLessThan(orderOf('investor'));
    // 標本: 短い語だけなら、その立場になる
    expect(detectPersona('株もやります')).toBe('investor');
    expect(detectPersona('フリーランスですが株もやります')).toBe('freelancer');
  });

  it('同じ長さの語が並んだら、表で先に在る立場にする', () => {
    expect(personaOf('owner').markers).toContain('経営');
    expect(personaOf('household').markers).toContain('家族');
    expect(orderOf('owner')).toBeLessThan(orderOf('household'));
    // 標本: 後ろの立場の語だけなら、その立場になる
    expect(detectPersona('家族')).toBe('household');
    expect(detectPersona('経営と家族')).toBe('owner');
    // 文の中の順番ではなく、表の順番で決まる
    expect(detectPersona('家族と経営')).toBe('owner');
  });
});

describe('期限の読み: 空白', () => {
  it('前後に空白が付いた ISO 日付も読む', () => {
    expect(parseDue(' 2027-01-31 ', TODAY)).toBe('2027-01-31');
    expect(parseDue('\u30002027-01-31\u3000', TODAY)).toBe('2027-01-31');
  });

  it('数と単位の間に空白が在っても「N か月後」「N 週間後」を読む', () => {
    expect(parseDue('3 か月後', TODAY)).toBe('2027-03-23');
    expect(parseDue('3か月後', TODAY)).toBe('2027-03-23');
    expect(parseDue('2 週間後', TODAY)).toBe('2027-01-06');
    expect(parseDue('10\u3000日後', TODAY)).toBe('2027-01-02');
  });

  it('数と「月」「/」の間に空白が在っても「M 月 D 日」「M / D」を読む', () => {
    expect(parseDue('12 月 25 日', TODAY)).toBe('2026-12-25');
    expect(parseDue('12月25日', TODAY)).toBe('2026-12-25');
    expect(parseDue('12 / 25', TODAY)).toBe('2026-12-25');
    expect(parseDue('12 月 5 日', TODAY)).toBe('2027-12-05'); // 過ぎた日は翌年
  });

});

describe('期限の読み: 文の中に期限でない数が在るとき', () => {
  // 標本は**期限でない数が混ざる文**だけにする。「2か月と3日後」「1年3か月後」「2028年1月5日」のように
  // 数が 2 つとも期限の一部である文は `goalCoachReadAnswers.test.ts` が見る。
  it('「N 日後」の N は、単位に付いた数を読む (手前の、期限でない数を掴まない)', () => {
    expect(parseDue('5回目の締切は3日後', TODAY)).toBe('2026-12-26');
    expect(parseDue('第2回の提出は 2 週間後', TODAY)).toBe('2027-01-06');
  });

  it('「M月D日」の M は、「月」に付いた数を読む (手前の、期限でない数を掴まない)', () => {
    expect(parseDue('1回目は12月25日', TODAY)).toBe('2026-12-25');
  });
});

describe('期限の読み: 境目', () => {
  it('「N 日後」は 3650 まで読み、3651 からは読まない', () => {
    expect(parseDue('3649日後', TODAY)).toBe('2036-12-19');
    expect(parseDue('3650日後', TODAY)).toBe('2036-12-20');
    expect(parseDue('3651日後', TODAY)).toBeNull();
  });

  it('「M月D日」が今日ちょうどなら今年のその日 (今日は「これから先」に入る)。昨日なら翌年', () => {
    expect(parseDue('12月23日', TODAY)).toBe('2026-12-23');
    expect(parseDue('12/23', TODAY)).toBe('2026-12-23');
    expect(parseDue('12月24日', TODAY)).toBe('2026-12-24');
    expect(parseDue('12月22日', TODAY)).toBe('2027-12-22');
  });
});

describe('1 日の時間の読み', () => {
  it('小数は何桁でも読む (「1.25時間」は 75 分。小数の後ろの桁だけを時間として読まない)', () => {
    expect(parseDailyMinutes('1.25時間')).toBe(75);
    expect(parseDailyMinutes('0.75時間')).toBe(45);
    expect(parseDailyMinutes('1.250時間')).toBe(75); // 3 桁
    expect(parseDailyMinutes('1.375時間')).toBe(83); // 82.5 分 → 四捨五入
    expect(parseDailyMinutes('1.125')).toBe(68); // 数だけ・3 桁 (67.5 分 → 四捨五入)
    expect(parseDailyMinutes('1.5')).toBe(90);
    expect(parseDailyMinutes('1.25')).toBe(75);
    expect(parseDailyMinutes('2.0')).toBe(120);
  });

  it('数だけの答えは、前後の空白を除いて読む', () => {
    expect(parseDailyMinutes(' 2 ')).toBe(120);
    expect(parseDailyMinutes('\u300045\u3000')).toBe(45);
  });

  it('単位 (時間・分) の無い数に言葉・記号が付いた答えは、単位が分からないので読まない', () => {
    // 標本: 数だけなら読める。単位が付いていれば、言葉が付いていても読める
    expect(parseDailyMinutes('30')).toBe(30);
    expect(parseDailyMinutes('2')).toBe(120);
    expect(parseDailyMinutes('30分ぐらい')).toBe(30);
    expect(parseDailyMinutes('約 2時間')).toBe(120);
    expect(parseDailyMinutes('30ぐらい')).toBeNull();
    expect(parseDailyMinutes('2くらい')).toBeNull();
    expect(parseDailyMinutes('約 30')).toBeNull();
    expect(parseDailyMinutes('-2')).toBeNull();
    expect(parseDailyMinutes('1.5.2')).toBeNull();
  });

  it('数だけの答えは 12 までが時間、13 からは分 (境目は 12)', () => {
    expect(parseDailyMinutes('11')).toBe(660);
    expect(parseDailyMinutes('12')).toBe(720); // 12 時間
    expect(parseDailyMinutes('12.5')).toBe(15); // 12.5 分 → 下限の 15 分
    expect(parseDailyMinutes('13')).toBe(15); // 13 分 → 下限の 15 分 (13 時間 = 720 分ではない)
    expect(parseDailyMinutes('16')).toBe(16); // 下限の丸めに隠れない「分」
    expect(parseDailyMinutes('20')).toBe(20);
  });

  it('桁があふれて数として表せない答えは読まない (上限へ丸めて受け取らない)', () => {
    const huge = '9'.repeat(400);
    // 標本: 表せる数なら、大きくても上限へ丸めて受け取る
    expect(parseDailyMinutes('99時間')).toBe(720);
    expect(parseDailyMinutes('9999分')).toBe(720);
    expect(parseDailyMinutes(`${huge}時間`)).toBeNull();
    expect(parseDailyMinutes(`${huge}分`)).toBeNull();
    expect(parseDailyMinutes(huge)).toBeNull();
  });
});

describe('答えの長さと空白の整え', () => {
  /** 立場を選んだ直後 (最初の問い = 目標) の状態。 */
  const asked = (): CoachState => say(newCoachState(TODAY), '会社員').state;

  it(`答えはちょうど ${MAX_ANSWER_CHARS} 文字までそのまま受け取り、1 文字でも超えたら末尾を「…」にして ${MAX_ANSWER_CHARS} 文字に収める`, () => {
    const under = 'あ'.repeat(MAX_ANSWER_CHARS - 1);
    const exact = 'あ'.repeat(MAX_ANSWER_CHARS);
    const over = 'あ'.repeat(MAX_ANSWER_CHARS + 1);
    expect(say(asked(), under).state.answers).toEqual({ goal: under });
    expect(say(asked(), exact).state.answers).toEqual({ goal: exact });
    expect(say(asked(), over).state.answers).toEqual({ goal: `${'あ'.repeat(MAX_ANSWER_CHARS - 1)}…` });
  });

  it('長さは文字で数える (絵文字 1 つは 1 文字)', () => {
    const exact = '🎯'.repeat(MAX_ANSWER_CHARS);
    expect(exact.length).toBe(MAX_ANSWER_CHARS * 2); // コード単位では倍
    expect(say(asked(), exact).state.answers).toEqual({ goal: exact });
    expect(say(asked(), `${exact}🎯`).state.answers).toEqual({ goal: `${'🎯'.repeat(MAX_ANSWER_CHARS - 1)}…` });
  });

  it('保存値の答えと題は、前後の空白を除き、途中の空白の並びを 1 つにして読む', () => {
    const raw = {
      v: 1,
      phase: 'active',
      persona: 'owner',
      startedOn: TODAY,
      nextId: 3,
      answers: { goal: '  月の売上を \n 100  万円  ', why: '\t家族の\u3000安心 ' },
      nodes: [
        { id: 1, parent: null, kind: 'goal', title: '  月の売上を   100 万円 ', due: '2027-03-23', minutes: 0, done: false },
        { id: 2, parent: 1, kind: 'task', title: ' 費用を\n一覧にする  ', due: '2027-03-23', minutes: 30, done: false },
      ],
    };
    expect(sanitizeCoachState(raw)).toEqual({
      v: 1,
      phase: 'active',
      persona: 'owner',
      answers: { goal: '月の売上を 100 万円', why: '家族の 安心' },
      startedOn: TODAY,
      nodes: [
        { id: 1, parent: null, kind: 'goal', title: '月の売上を 100 万円', due: '2027-03-23', minutes: 0, done: false },
        { id: 2, parent: 1, kind: 'task', title: '費用を 一覧にする', due: '2027-03-23', minutes: 30, done: false },
      ],
      nextId: 3,
    });
  });

  it('保存値の答えも、ちょうど上限まではそのまま・超えたら「…」で収める', () => {
    const base = { v: 1, phase: 'interview', persona: 'owner', startedOn: TODAY, nextId: 1, nodes: [] };
    const exact = 'あ'.repeat(MAX_ANSWER_CHARS);
    expect(sanitizeCoachState({ ...base, answers: { goal: exact } })?.answers).toEqual({ goal: exact });
    expect(sanitizeCoachState({ ...base, answers: { goal: `${exact}あ` } })?.answers).toEqual({ goal: `${'あ'.repeat(MAX_ANSWER_CHARS - 1)}…` });
  });

  it('木を作るときも答えの前後の空白を除く (目的・ゴール・障害の題)', () => {
    const state: CoachState = {
      ...newCoachState(TODAY),
      phase: 'review',
      persona: 'owner',
      answers: { goal: '  売上を   伸ばす ', why: ' 家族の  安心  ', due: '2027-03-23', hours: '60分', measure: '月次売上', blocker: '  時間が  無い ' },
    };
    const built = buildTree(state, TODAY);
    expect(built.nodes.slice(0, 4).map((n) => [n.kind, n.title])).toEqual([
      ['purpose', '家族の 安心'],
      ['goal', '売上を 伸ばす'],
      ['milestone', '現状の数字をつかむ'],
      ['task', '「時間が 無い」への対処を 1 つ決める'],
    ]);
  });

  // ★ 主張は `buildTree` だけ。会話 (`coachTurn`) と保存値の読み (`sanitizeCoachState`) は答えの前後の空白を
  // 必ず除くので、空白つきの「なし」は手で組んだ状態にしか現れない。同じ状態を `critique` に渡すと
  // 「「なし」は事実ですか」と問う (あちらは空白を除かずに判定する —— 製品側の食い違い・ここでは留めない)。
  it('木を作るときは、空白に囲まれた「なし」を「障害なし」と読み、対処のタスクを足さない', () => {
    const base: CoachState = { ...newCoachState(TODAY), phase: 'review', persona: 'owner', answers: { goal: '売上を伸ばす', why: '家族の安心のため', due: '2027-03-23' } };
    const firstTask = (blocker: string): string | undefined => buildTree({ ...base, answers: { ...base.answers, blocker } }, TODAY).nodes.find((n) => n.kind === 'task')?.title;
    const ownerFirstStep = personaOf('owner').stages[0].steps[0]?.title;
    expect(ownerFirstStep).toBe('直近 3 か月の売上と費用を一覧にする');
    // 標本: 障害が書かれていれば、先頭は対処のタスク
    expect(firstTask('時間が無い')).toBe('「時間が無い」への対処を 1 つ決める');
    expect(firstTask('なし')).toBe(ownerFirstStep);
    expect(firstTask(' なし ')).toBe(ownerFirstStep);
    expect(firstTask('\u3000なし\n')).toBe(ownerFirstStep);
  });
});

describe('英字の言い回しは大文字・小文字・全角を区別しない', () => {
  it('計画の確認で「OK」「Ok」「ＯＫ」と答えても、「ok」「進めて」と同じに確定する', () => {
    const review = reviewing();
    const confirmed = say(review, '進めて');
    expect(confirmed.state.phase).toBe('active');
    expect(confirmed.text.startsWith('計画を確定しました。毎日、「今日の予定」と話しかけてください。\n\n')).toBe(true);
    // 比べる相手を字面で留める (下の `toEqual(confirmed)` は同じ関数の答え同士の比較なので、相手が崩れていれば何も示さない)
    expect(confirmed.suggestions).toEqual(['✅ #4 できた', '💦 #4 できなかった', '✅ #5 できた', '💦 #5 できなかった', '全体を見せて']);
    expect(confirmed.relatedServices).toEqual(['skills', 'calendar', 'emotions']);
    expect(confirmed.state.nodes).toBe(review.nodes); // 確定は計画を作り直さない
    for (const word of ['ok', 'OK', 'Ok', 'ＯＫ', 'ｏｋ', 'OK です']) expect(coachTurn(review, word, TODAY), word).toEqual(confirmed);
    // 標本: 確定の言葉でなければ、確認の段階に留まる
    const stay = say(review, 'うーん');
    expect(withoutAsked(stay.state)).toEqual(review);
    expect(stay.text).toBe('計画の確認中です。「進めて」で確定、「見直して」で疑う点の再確認、「やり直し」で最初からになります。');
  });
});

describe('「取り消し」に貼り付いた言葉は、別の完了の報告として読まない', () => {
  const ID = 4;

  it('未完了のタスクへの「#4 取り消し済み」「#4 取消済み」は、完了にせず「完了になっていません」と答える', () => {
    const state = active();
    const title = taskOf(state, ID).title;
    expect(taskOf(state, ID).done).toBe(false);
    const expected: CoachTurn = {
      state,
      text: `#${ID} 「${title}」は完了になっていません。`,
      suggestions: ['今日の予定', '全体を見せて'],
      relatedServices: personaOf('employee').services,
    };
    for (const line of [`#${ID} 取り消し済み`, `#${ID} 取消済み`, `#${ID} 取消し済み`, `#${ID} 取り消して。できたは押し間違いです`, `#${ID} 取り消し`]) {
      const t = say(state, line);
      expect(t, line).toEqual(expected);
      expect(t.state, line).toBe(state); // 状態そのものを変えていない
    }
  });

  it('空白で分かれた別の報告 (「#番号 取り消しの連絡 完了」) は、その報告として読み、完了にする', () => {
    const added = say(active(), '追加: 取り消しの連絡');
    const id = added.state.nextId - 1;
    expect(taskOf(added.state, id)).toMatchObject({ title: '取り消しの連絡', done: false });
    const done = say(added.state, `#${id} 取り消しの連絡 完了`);
    expect(taskOf(done.state, id)).toMatchObject({ done: true, doneOn: TODAY });
    expect(done.text.startsWith(`☑ #${id} 「取り消しの連絡」を完了にしました。残り 12 件。\n\n`)).toBe(true);
    // 「取消」と書いても同じ
    const done2 = say(added.state, `#${id} 取消の連絡 済み`);
    expect(taskOf(done2.state, id)).toMatchObject({ done: true, doneOn: TODAY });
  });

  it('完了済みのタスクは、貼り付いた言葉が在っても取り消す', () => {
    const done = say(active(), `#${ID} 完了`);
    expect(taskOf(done.state, ID)).toMatchObject({ done: true, doneOn: TODAY });
    const undone = say(done.state, `#${ID} 取り消し済み`);
    expect(taskOf(undone.state, ID)).toEqual(taskOf(active(), ID));
    expect(taskOf(undone.state, ID).done).toBe(false);
    expect(Object.hasOwn(taskOf(undone.state, ID), 'doneOn')).toBe(false); // 完了日も残さない (上の標本では在った)
    expect(undone.text.startsWith(`↩ #${ID} 「${taskOf(done.state, ID).title}」の完了を取り消しました。\n\n`)).toBe(true);
  });
});
