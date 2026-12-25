/**
 * ゴールコーチの答えの候補 (2026-12-22)。押した文が、会話の他の働きに取られず**そのままコーチの答えになる**ことを見る。
 */
import { describe, expect, it } from 'vitest';
import { parseBriefingDraftCommand, parseBriefingSendCommand } from '../agentBriefingSend';
import { isBriefingCommand } from '../agentBriefing';
import { parseDataDraftCommand, parseDataSendCommand } from '../agentChain';
import { isGuideCommand } from '../agentGuide';
import { parseMemoryCommand } from '../agentMemory';
import { EMOTION_MARKERS } from '../chatbot';
import { MAX_ANSWER_CHARS, PERSONAS, QUESTIONS, coachTurn, critique, coachSuggestions, isSafeForCoach, newCoachState, parseDailyMinutes, parseDue, type CoachState, type PersonaId } from '../goalCoach';
import { COACH_OPTIONS, DUE_OPTIONS, HOURS_OPTIONS, MEASURE_NUMBER_NOTE, NO_BLOCKER, OPTIONS_NOTE, coachOptions } from '../goalCoachOptions';
import { countChars } from '../../../shared/inputCeiling';

const TODAY = '2026-12-22';
const KEYS = ['goal', 'why', 'measure', 'blocker'] as const;

/** 答えを順に渡して、最後の 1 手を返す。 */
function run(persona: PersonaId, ...says: string[]) {
  let state: CoachState = newCoachState(TODAY);
  let last = coachTurn(state, `${PERSONAS.findIndex((p) => p.id === persona) + 1}`, TODAY)!;
  for (const t of says) {
    state = last.state!;
    last = coachTurn(state, t, TODAY)!;
  }
  return last;
}
const BEFORE: Record<(typeof KEYS)[number], string[]> = {
  goal: [],
  why: ['続ける'],
  measure: ['続ける', '続けると変わるから', '半年後', '1時間'],
  blocker: ['続ける', '続けると変わるから', '半年後', '1時間', '月に 5 回'],
};

describe('候補の表', () => {
  it('★ どの立場にも 4 つの問いの候補が 3 つずつあり、同じ文が無く、答えの長さに収まる', () => {
    expect(Object.keys(COACH_OPTIONS).sort()).toEqual(PERSONAS.map((p) => p.id).sort());
    for (const p of PERSONAS) {
      for (const key of KEYS) {
        const list = COACH_OPTIONS[p.id][key];
        expect(new Set(list).size, `${p.id}/${key}`).toBe(3);
        for (const o of list) {
          expect(o, o).toBe(o.trim());
          expect(countChars(o), o).toBeGreaterThan(3);
          expect(countChars(o), o).toBeLessThanOrEqual(28);
        }
      }
    }
    expect(MAX_ANSWER_CHARS).toBeGreaterThan(28);
  });

  it('★ どの候補も、寄り添い・記憶・用事・送る働きに取られず、そのままコーチの答えになる', () => {
    let seen = 0;
    for (const p of PERSONAS) {
      for (const key of KEYS) {
        const t = run(p.id, ...BEFORE[key]);
        const chips = COACH_OPTIONS[p.id][key];
        expect(t.suggestions, `${p.id}/${key}`).toEqual(key === 'blocker' ? [...chips, 'なし'] : chips);
        for (const o of t.suggestions) {
          seen += 1;
          expect(isSafeForCoach(o, EMOTION_MARKERS), o).toBe(true);
          expect([parseMemoryCommand(o), parseBriefingDraftCommand(o), parseBriefingSendCommand(o), parseDataDraftCommand(o), parseDataSendCommand(o)], o).toEqual([null, null, null, null, null]);
          expect([isGuideCommand(o), isBriefingCommand(o)], o).toEqual([false, false]);
          expect(coachTurn(t.state, o, TODAY)!.state!.answers[key], o).toBe(o);
        }
      }
    }
    expect(seen).toBe(PERSONAS.length * 13);
  });

  it('「なぜ」の候補は、コーチの見直しで「目的が短い」と言われない', () => {
    for (const p of PERSONAS) {
      for (const why of COACH_OPTIONS[p.id].why) {
        const done = run(p.id, '続ける', why, '半年後', '1時間', '月に 5 回', 'なし').state!;
        expect(critique(done, TODAY).map((c) => c.message).join('\n'), why).not.toContain('目的が短く');
      }
    }
    // 標本: 短い目的なら同じ指摘が出る
    expect(critique(run('owner', '続ける', '好き', '半年後', '1時間', '月に 5 回', 'なし').state!, TODAY).map((c) => c.message).join('\n')).toContain('目的が短く');
  });
});

describe('問いの出し方', () => {
  it('★ どの問いにも選び方と候補を添える (2026-12-23)', () => {
    const ask = (key: string) => QUESTIONS.find((q) => q.key === key)!.ask;
    const goal = run('owner');
    expect(goal.text).toBe(`「経営者・事業主」で進めます。いくつか質問します (やめるときは「コーチを終了」とだけ話してください)。(1/6)\n${ask('goal')}\n${OPTIONS_NOTE}`);
    expect(goal.suggestions).toEqual(COACH_OPTIONS.owner.goal);
    expect(run('owner', ...BEFORE.why).text).toBe(`(2/6) ${ask('why')}\n${OPTIONS_NOTE}`);
    const due = run('owner', '続ける', '続けると変わるから');
    expect([due.text, due.suggestions]).toEqual([`(3/6) ${ask('due')}\n${OPTIONS_NOTE}`, DUE_OPTIONS]);
    const hours = run('owner', '続ける', '続けると変わるから', '半年後');
    expect([hours.text, hours.suggestions]).toEqual([`(4/6) ${ask('hours')}\n${OPTIONS_NOTE}`, HOURS_OPTIONS]);
    expect(run('owner', ...BEFORE.measure).text).toBe(`(5/6) ${ask('measure')}\n${OPTIONS_NOTE}\n${MEASURE_NUMBER_NOTE}`);
    expect(run('owner', ...BEFORE.blocker).text).toBe(`(6/6) ${ask('blocker')}\n${OPTIONS_NOTE}`);
  });

  it('★ 期限と使える時間の候補は、どれもコーチが読める形', () => {
    expect(DUE_OPTIONS.map((d) => parseDue(d, TODAY))).toEqual(['2027-03-22', '2027-06-22', '2027-12-22', '2026-12-31']);
    expect(HOURS_OPTIONS.map(parseDailyMinutes)).toEqual([30, 60, 120]);
  });

  it('★ 立場のボタンは名前で出し、押すとその立場になる', () => {
    const start = coachTurn(null, '目標を決めたい', TODAY)!;
    expect(start.suggestions).toEqual(PERSONAS.map((p) => p.label));
    // 読み取れなかったときは、やめ方のボタンも出す (最後に)
    expect(coachTurn(start.state, 'どれでもない', TODAY)!.suggestions).toEqual([...start.suggestions, 'コーチを終了']);
    for (const p of PERSONAS) {
      expect(isSafeForCoach(p.label, EMOTION_MARKERS), p.label).toBe(true);
      expect(coachTurn(start.state, p.label, TODAY)!.state!.persona, p.label).toBe(p.id);
    }
  });

  it('★ 開き直したときのボタン (coachSuggestions): 聞き取りと確認の間はその段階の返事のボタンと同じ。計画ができた後は予定を開くボタン', () => {
    let t = coachTurn(null, '目標を決めたい', TODAY)!;
    for (const say of ['会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', '1時間', '1 週間に学んだ時間', 'なし', '進めて']) {
      expect(coachSuggestions(t.state!), say).toEqual(t.suggestions);
      t = coachTurn(t.state, say, TODAY)!;
    }
    expect(t.state!.phase).toBe('active');
    // 計画ができた後は、まず今日の予定を開くボタンを出す (会話に残っている予定は前の日の物かもしれない。
    // 予定の文は「見えないときは「今日の予定」と話すと出ます」と言う)
    expect(coachSuggestions(t.state!)).toEqual(['今日の予定', '全体を見せて']);
    const task = t.state!.nodes.find((n) => n.kind === 'task')!;
    const split = coachTurn(t.state, `#${task.id} できなかった`, TODAY)!;
    expect(coachSuggestions(split.state!)).toEqual(split.suggestions);
    // 答えの揃った聞き取り (保存値の食い違い) でも行き止まりにしない
    expect(coachSuggestions({ ...t.state!, phase: 'interview' })).toEqual(['進めて']);
  });

  it('空の答えを断るときも、同じ候補を出す', () => {
    const t = run('student', ...BEFORE.why, ' ');
    expect(t.text).toContain('空の答えは受け取れません');
    expect(t.suggestions).toEqual(COACH_OPTIONS.student.why);
  });

  it.each([
    ['月の売上を 100 万円にする', '100 万円'],
    ['売上を1,500万円にする', '1,500万円'],
    ['月に５件受注する', '5件'],
    ['体重を 60.5 kg にする', '60.5 kg'],
    ['TOEIC で 800点を取る', '800点'],
    ['簿記 2 級に合格する', '2 級'],
    ['3 千万円ためる', '3 千万円'],
  ])('★ 測り方: 目標「%s」の数字を先頭に出す', (goal, number) => {
    const { note, chips } = coachOptions({ persona: 'owner', answers: { goal } }, 'measure');
    expect(chips).toEqual([`目標の「${number}」に届いたか`, ...COACH_OPTIONS.owner.measure]);
    expect(note).toBe(OPTIONS_NOTE);
  });

  it.each(['売上を増やす', '2027 年に独立する', '第 3 者に頼む', '万円をためる', ''])('測り方: 単位の付いた数字が無い「%s」では、数字を作らない', (goal) => {
    expect(coachOptions({ persona: 'owner', answers: { goal } }, 'measure').chips).toEqual(COACH_OPTIONS.owner.measure);
  });

  it('立場か目標が欠けた保存値でも落ちない', () => {
    for (const key of KEYS) expect(coachOptions({ persona: null, answers: {} }, key)).toEqual({ note: '', chips: [] });
    expect(coachOptions({ persona: null, answers: {} }, 'due').chips).toEqual(DUE_OPTIONS);
    expect(coachOptions({ persona: null, answers: {} }, 'hours').chips).toEqual(HOURS_OPTIONS);
    expect(coachOptions({ persona: 'owner', answers: {} }, 'measure').chips).toEqual(COACH_OPTIONS.owner.measure);
    expect(NO_BLOCKER).toBe('なし');
  });
});
