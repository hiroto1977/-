/**
 * ゴールコーチ: **計画を作った後に、聞き取りの答えを直す** (「目標を間違えた」「前の質問に戻って」「理由を変える: …」) (2026-12-28)。
 *
 * 直す前は、計画の確認中は確認の案内だけを返し、進行中はコーチが応えなかった。理由と指標は、直す言い方が無かった。
 *
 * - 理由・指標は、コロンの後ろに書くと変える。計画は作り直さない (期日もタスクも、そのまま)。すぐ次の「元に戻して」で戻る。
 * - 名前だけの頼みには、いまの答えと、直す言い方を答える (何も変えない)。障害は、ここでは直せないと言う。
 * - 名前の無い頼み (「前の質問に戻って」) には、答えを全部並べる (何も変えない)。
 * - 「元に戻して」「戻って」は、ひとつ前の手を戻す頼みのまま。「目標を変えたい」「期限を変えて」は、前からの係のまま。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, sanitizeCoachState, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string, today = TODAY): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const STILL = 'まだ何も変えていません。';
const GO = '\n\nこの計画で進めてよければ「進めて」と答えてください。';
const ACTIVE_CHIPS = ['今日の予定', '全体を見せて'];
const REVIEW_CHIPS = ['進めて', '見直して', 'やり直し'];
const plan = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.spare]);
const LIST = [
  '聞き取りの答えは、次のとおりです。直す物を話してください。',
  '・目標: 「売上を月100万円にする」 → 「目標を変える: 」に続けて、新しい目標を話してください',
  '・理由: 「家族との時間を増やす」 → 「理由を変える: 」に続けて、新しい理由を話してください',
  '・期限: 2027-06-24 → 「期限を変える: 3か月後」のように話してください',
  '・1 日に使える時間: 60 分 → 「使える時間を 90分に変える」のように話してください',
  '・指標: 「月次の売上」 → 「指標を変える: 」に続けて、新しい指標を話してください',
  '・障害: 「なし」 → 計画を作った後は直せません (最初から答え直すなら「やり直し」とだけ話してください)',
].join('\n');

describe('ゴールコーチ: 計画を作った後に、聞き取りの答えを直す', () => {
  it('★ 「理由を変える: …」は、理由だけを変える (計画は作り直さない。直す前は、直す言い方が無かった)', () => {
    for (const [base, tail, chips] of [[PLAN, '', ['元に戻して', ...ACTIVE_CHIPS]], [REVIEW, GO, REVIEW_CHIPS]] as const) {
      for (const line of ['理由を変える: 自由な時間を増やす', '理由を変えて：自由な時間を増やす', '理由を直す: 自由な時間を増やす', '理由を変更: 　自由な時間を増やす　', '理由をかえる: 自由な時間を増やす', '理由を書き換えて: 自由な時間を増やす', '理由をなおして: 自由な時間を増やす', '理由を直してください: 自由な時間を増やす']) {
        const t = say(base, line);
        expect([t.text, t.suggestions], line).toEqual([`🌱 理由を「自由な時間を増やす」に変えました (前は「家族との時間を増やす」)。目標・期限・タスクは、そのままです。戻すなら、すぐ次に「元に戻して」と話してください。${tail}`, chips]);
        expect(t.state.answers).toEqual({ ...base.answers, why: '自由な時間を増やす' });
        // 木は、いちばん上の題だけが変わる (期日・番号・ほかの題は、そのまま)。
        expect(t.state.nodes).toEqual(base.nodes.map((n) => (n.kind === 'purpose' ? { ...n, title: '自由な時間を増やす' } : n)));
        expect([t.state.phase, t.state.nextId, sanitizeCoachState(JSON.parse(JSON.stringify(t.state))) !== null]).toEqual([base.phase, base.nextId, true]);
      }
    }
  });

  it('★ 「指標を変える: …」は、指標だけを変える (木は、そのまま)', () => {
    for (const [base, tail, chips] of [[PLAN, '', ['元に戻して', ...ACTIVE_CHIPS]], [REVIEW, GO, REVIEW_CHIPS]] as const) {
      for (const line of ['指標を変える: 月次の利益 30万円', '測り方を変える: 月次の利益 30万円']) {
        const t = say(base, line);
        expect([t.text, t.suggestions], line).toEqual([`📏 指標を「月次の利益 30万円」に変えました (前は「月次の売上」)。目標・期限・タスクは、そのままです。戻すなら、すぐ次に「元に戻して」と話してください。${tail}`, chips]);
        expect([t.state.answers, JSON.stringify(t.state.nodes)]).toEqual([{ ...base.answers, measure: '月次の利益 30万円' }, JSON.stringify(base.nodes)]);
      }
    }
  });

  it('★ 変えたすぐ次の「元に戻して」で戻る (確認中も、進行中も)', () => {
    for (const [base, tail, chips] of [[PLAN, '', ACTIVE_CHIPS], [REVIEW, GO, REVIEW_CHIPS]] as const) {
      const why = say(say(base, '理由を変える: 自由な時間を増やす').state, '元に戻して');
      expect([why.text, why.suggestions, plan(why.state)]).toEqual([`↩ 理由を「家族との時間を増やす」に戻しました。${tail}`, chips, plan(base)]);
      const named = say(say(base, '理由を変える: 自由な時間を増やす').state, '理由を元に戻して');
      expect([named.text, plan(named.state)]).toEqual([`↩ 理由を「家族との時間を増やす」に戻しました。${tail}`, plan(base)]);
      const measure = say(say(base, '指標を変える: 受注 5 件').state, 'やっぱり取り消して');
      expect([measure.text, plan(measure.state)]).toEqual([`↩ 指標を「月次の売上」に戻しました。${tail}`, plan(base)]);
      // 戻した後に、もう一度「元に戻して」と言っても、行ったり来たりしない。
      const again = coachTurn(why.state, '元に戻して', TODAY);
      expect(again === null || again.state === null ? plan(base) : plan(again.state)).toBe(plan(base));
    }
    // 期日の話 (「期日を元に戻して」) は、この戻しとして読まない。
    const due = coachTurn(say(PLAN, '理由を変える: 自由な時間を増やす').state, '期日を元に戻して', TODAY);
    expect(due === null || due.state === null || due.state.answers.why === '自由な時間を増やす').toBe(true);
  });

  it('新しい答えが空・同じなら、変えない。長すぎる答えは、聞き取りと同じ長さに切る', () => {
    for (const base of [PLAN, REVIEW]) {
      const chips = base === PLAN ? ACTIVE_CHIPS : REVIEW_CHIPS;
      const empty = say(base, '理由を変える: ');
      expect([empty.text, empty.suggestions, plan(empty.state)]).toEqual([`${STILL}新しい理由を、コロンの後ろに書いてください (いまは「家族との時間を増やす」)。`, chips, plan(base)]);
      const same = say(base, '指標を変える: 月次の売上');
      expect([same.text, same.suggestions, plan(same.state)]).toEqual([`${STILL}いまの指標と同じです。`, chips, plan(base)]);
    }
    // 新しい答えは、打ったままの字で持つ (聞き取りの答えと同じ。全角の字や「！」を、書き換えない)。
    expect(say(PLAN, '理由を変える: 家族とＡＢＣを楽しむ！').state.answers.why).toBe('家族とＡＢＣを楽しむ！');
    const long = say(PLAN, `理由を変える: ${'あ'.repeat(300)}`);
    expect([Array.from(long.state.answers.why ?? '').length, long.state.nodes.find((n) => n.kind === 'purpose')?.title, sanitizeCoachState(JSON.parse(JSON.stringify(long.state))) !== null]).toEqual([120, long.state.answers.why, true]);
  });

  it('★ 名前だけの頼みには、いまの答えと、直す言い方を答える (何も変えない。直す前は、確認の案内だけ・応えない)', () => {
    const due = ['期限を変える: 3か月後', '期限を変える: 年末'];
    const hours = ['使える時間を 90分に変える'];
    const cases: readonly (readonly [string, string, readonly string[]])[] = [
      ['目標を間違えた', 'いまの目標は、「売上を月100万円にする」です。直すなら、「目標を変える: 」に続けて、新しい目標を話してください。', []],
      ['目標を間違えました。', 'いまの目標は、「売上を月100万円にする」です。直すなら、「目標を変える: 」に続けて、新しい目標を話してください。', []],
      ['ゴールを答え直したい', 'いまの目標は、「売上を月100万円にする」です。直すなら、「目標を変える: 」に続けて、新しい目標を話してください。', []],
      ['目標の質問に戻って', 'いまの目標は、「売上を月100万円にする」です。直すなら、「目標を変える: 」に続けて、新しい目標を話してください。', []],
      ['理由を変えたい', 'いまの理由は、「家族との時間を増やす」です。直すなら、「理由を変える: 」に続けて、新しい理由を話してください。', []],
      ['理由を間違えた', 'いまの理由は、「家族との時間を増やす」です。直すなら、「理由を変える: 」に続けて、新しい理由を話してください。', []],
      ['指標を直したい', 'いまの指標は、「月次の売上」です。直すなら、「指標を変える: 」に続けて、新しい指標を話してください。', []],
      ['測り方を変えて', 'いまの指標は、「月次の売上」です。直すなら、「指標を変える: 」に続けて、新しい指標を話してください。', []],
      ['期限を間違えた', 'いまの期限は、2027-06-24 です。直すなら、「期限を変える: 3か月後」のように話してください。', due],
      ['締め切りを直したい', 'いまの期限は、2027-06-24 です。直すなら、「期限を変える: 3か月後」のように話してください。', due],
      ['使える時間を間違えた', 'いま 1 日に使える時間は、60 分です。直すなら、「使える時間を 90分に変える」のように話してください。', hours],
      ['時間を間違えた', 'いま 1 日に使える時間は、60 分です。直すなら、「使える時間を 90分に変える」のように話してください。', hours],
      ['障害を直したい', '障害の答え (いまは「なし」) は、計画を作った後は直せません (最初から答え直すなら「やり直し」とだけ話してください)。', []],
      ['障害を間違えた', '障害の答え (いまは「なし」) は、計画を作った後は直せません (最初から答え直すなら「やり直し」とだけ話してください)。', []],
    ];
    for (const [base, chips] of [[PLAN, ACTIVE_CHIPS], [REVIEW, REVIEW_CHIPS]] as const) {
      for (const [line, text, first] of cases) {
        const t = say(base, line);
        expect([t.text, t.suggestions, plan(t.state)], line).toEqual([`${STILL}${text}`, [...first, ...chips], plan(base)]);
      }
    }
  });

  it('★ 名前の無い頼み (「前の質問に戻って」) には、答えを全部並べる (何も変えない)', () => {
    for (const [base, chips] of [[PLAN, ACTIVE_CHIPS], [REVIEW, REVIEW_CHIPS]] as const) {
      for (const line of ['前の質問に戻って', 'ひとつ前の質問に戻りたい', '質問に戻りたい', '答えを直したい', 'さっきの答えを間違えた', '聞き取りの答えを変えたい', '最初の質問に戻してください。']) {
        const t = say(base, line);
        expect([t.text, t.suggestions, plan(t.state)], line).toEqual([`${STILL}${LIST}`, chips, plan(base)]);
      }
    }
  });

  it('★ 出した言い方は、そのまま話すと効く', () => {
    expect(say(PLAN, String(say(PLAN, '期限を間違えた').suggestions[0])).state.answers.due).toBe('2027-03-24');
    expect(say(PLAN, String(say(PLAN, '時間を間違えた').suggestions[0])).state.answers.hours).toBe('90分');
    expect(say(PLAN, '目標を変える: 売上を月200万円にする').state.answers.goal).toBe('売上を月200万円にする');
    expect(say(REVIEW, 'やり直し').state.phase).toBe('persona');
    // 使える時間が 60 分でなければ、60 分を例に出す。
    const ninety = say(PLAN, '使える時間を 90分に変える').state;
    expect(say(ninety, '時間を間違えた').suggestions[0]).toBe('使える時間を 60分に変える');
    expect(say(ninety, String(say(ninety, '時間を間違えた').suggestions[0])).state.answers.hours).toBe('60分');
  });

  it('確認中に答えた後の「はい」では、確定しない (変えた後は、「進めて」と聞いているので確定する)', () => {
    for (const line of ['目標を間違えた', '前の質問に戻って', '理由を変える: ']) {
      const yes = coachTurn(say(REVIEW, line).state, 'はい', TODAY);
      expect(yes?.state?.phase, line).toBe('review');
    }
    expect(say(say(REVIEW, '理由を変える: 自由な時間を増やす').state, '進めて').state.phase).toBe('active');
  });

  it('前からの読みは、そのまま (「元に戻して」「目標を変えたい」「期限を変えて」「使える時間を変えたい」)', () => {
    // 戻す物が無いときの「元に戻して」「戻って」「質問」だけの話は、この係が読まない。
    for (const line of ['元に戻して', '戻って', '前に戻して', '質問', '質問があります', '答えを教えて', '回答を見直して']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t === null || !t.text.includes('聞き取りの答えは、次のとおりです'), line).toBe(true);
    }
    for (const base of [PLAN, REVIEW]) {
      expect(say(base, '目標を変えたい').text.startsWith('変える内容をコロンの後ろに書いてください。')).toBe(true);
      expect(say(base, '期限を変えたい').text.startsWith('変える内容をコロンの後ろに書いてください。')).toBe(true);
      expect(say(base, '使える時間を変えたい').text.includes('いまの')).toBe(false);
      expect(say(base, '目標を変える: 売上を月200万円にする').state.answers.goal).toBe('売上を月200万円にする');
    }
  });

  it('ほかの話は、読まない (打ち消し・コロンの無い新しい答え・ほかの物の名前)', () => {
    const lines = ['理由は変えない: あ', '理由を変えない: あ', '理由を変えた: あ', '理由を変えるのは後で: あ', '指標を変えると言われた: あ', '彼の理由を変える: あ', '目的地を変える: あ', '理由を自由な時間を増やすに変えて', 'ついでに理由を間違えた', '目標を間違えた気がする？', '障害物を直したい', 'ついでに答えを直したい', '答えを直したいと思ったけどやめた', '質問に戻りたくない'];
    for (const line of lines) {
      for (const base of [PLAN, REVIEW]) {
        const t = coachTurn(base, line, TODAY);
        expect(t === null || t.state === null ? [plan(base), false] : [plan(t.state), /理由を「|指標を「|聞き取りの答えは|^まだ何も変えていません。(?:いま|障害)/u.test(t.text)], line).toEqual([plan(base), false]);
      }
    }
  });

  it('終了の案内の後 (ひとことを聞かれている) でも、答えを直す頼みとして読む', () => {
    const asked = say(PLAN, 'コーチを終了したい').state;
    const t = say(asked, '理由を変える: 自由な時間を増やす');
    expect([t.state.answers.why, t.text.startsWith('🌱 理由を「自由な時間を増やす」に変えました')]).toEqual(['自由な時間を増やす', true]);
    expect(say(asked, '目標を間違えた').text.startsWith(`${STILL}いまの目標は、`)).toBe(true);
  });

  it('期日を聞かれている途中でも、答えの話として読み、聞いた印は外す (続く「はい」「3日間」で、期日を動かさない)', () => {
    const asked = say(PLAN, '#4 の期日を延ばして').state;
    expect(asked.dueFor).toBeDefined();
    for (const line of ['目標を間違えた', '前の質問に戻って', '理由を変える: 自由な時間を増やす', '理由を変える: ']) {
      const t = say(asked, line);
      expect([t.state.dueFor, JSON.stringify(t.state.nodes.filter((n) => n.kind === 'task'))], line).toEqual([undefined, JSON.stringify(PLAN.nodes.filter((n) => n.kind === 'task'))]);
    }
  });

  it('聞き取りの途中は、前のまま (その質問の答えを消して聞き直す)', () => {
    const mid = talk(null, SEED.slice(0, 5));
    const back = say(mid, '目標を間違えた');
    expect([back.state.answers.goal, back.text.startsWith('「目標」の質問に戻りました')]).toEqual([undefined, true]);
  });
});
