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
import { MAX_ANSWER_CHARS, PERSONAS, QUESTIONS, coachTurn, critique, isSafeForCoach, newCoachState, type CoachState, type PersonaId } from '../goalCoach';
import { COACH_OPTIONS, MEASURE_NUMBER_NOTE, NO_BLOCKER, OPTIONS_NOTE, coachOptions } from '../goalCoachOptions';
import { countChars } from '../../../shared/inputCeiling';

const TODAY = '2026-12-22';
const KEYS = ['why', 'measure', 'blocker'] as const;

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
  why: ['続ける'],
  measure: ['続ける', '続けると変わるから', '半年後', '1時間'],
  blocker: ['続ける', '続けると変わるから', '半年後', '1時間', '月に 5 回'],
};

describe('候補の表', () => {
  it('★ どの立場にも 3 つの問いの候補が 3 つずつあり、同じ文が無く、答えの長さに収まる', () => {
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
    expect(seen).toBe(PERSONAS.length * 10);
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
  it('★ 候補のある問いには選び方を添え、ほかの問いは今までどおり', () => {
    const ask = (key: string) => QUESTIONS.find((q) => q.key === key)!.ask;
    expect(run('owner')).toMatchObject({ suggestions: [] });
    expect(run('owner').text).not.toContain(OPTIONS_NOTE);
    expect(run('owner', ...BEFORE.why).text).toBe(`(2/6) ${ask('why')}\n${OPTIONS_NOTE}`);
    const due = run('owner', '続ける', '続けると変わるから');
    expect([due.text, due.suggestions]).toEqual([`(3/6) ${ask('due')}`, []]);
    const hours = run('owner', '続ける', '続けると変わるから', '半年後');
    expect([hours.text, hours.suggestions]).toEqual([`(4/6) ${ask('hours')}`, []]);
    expect(run('owner', ...BEFORE.measure).text).toBe(`(5/6) ${ask('measure')}\n${OPTIONS_NOTE}\n${MEASURE_NUMBER_NOTE}`);
    expect(run('owner', ...BEFORE.blocker).text).toBe(`(6/6) ${ask('blocker')}\n${OPTIONS_NOTE}`);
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
    expect(coachOptions({ persona: 'owner', answers: {} }, 'measure').chips).toEqual(COACH_OPTIONS.owner.measure);
    expect(NO_BLOCKER).toBe('なし');
  });
});
