/**
 * 覚えたことをゴールコーチに寄せる (2026-12-22)。コーチの実物 (`coachTurn`) を進めながら、
 * 添える候補が**そのままコーチの答えとして読める**ことと、関係の無い記憶では何も添えないことを見る。
 */
import { describe, expect, it } from 'vitest';
import { MAX_COACH_CANDIDATES, MAX_COACH_ROUTINES, coachMemoryHint } from '../agentCoach';
import { MAX_ANSWER_CHARS, PERSONAS, coachTurn, newCoachState, type CoachState } from '../goalCoach';

const TODAY = '2026-12-22';
const rows = (...texts: unknown[]): Record<string, unknown>[] => texts.map((text) => ({ text, savedAt: '2026-12-01' }));
const HEAD = '\n\n🧠 覚えていることからの候補 (合っていれば下のボタンを押してください。違えばそのまま答えてください):\n';
const NONE = { note: '', chips: [] };

/** 答えを順に渡して、コーチの状態を進める。 */
function after(...says: string[]): CoachState {
  let state: CoachState = newCoachState(TODAY);
  for (const t of says) state = coachTurn(state, t, TODAY)!.state!;
  return state;
}
const hint = (state: CoachState, ...texts: unknown[]) => coachMemoryHint(null, state, '', rows(...texts), TODAY);

const AT_GOAL = ['2'];
const AT_DUE = [...AT_GOAL, '簿記の資格を取る', '独立して家族を支えたいから'];
const AT_HOURS = [...AT_DUE, '半年後'];
const AT_REVIEW = [...AT_HOURS, '1時間', '合格 1 回', 'なし'];

describe('聞き取りの間 —— 答えの候補', () => {
  it('★ 立場: 番号と名前を元の文つきで出し、その番号はコーチがその立場として読む', () => {
    const h = hint(after(), '私は会社員', '犬の名前はポチ');
    expect(h).toEqual({ note: `${HEAD}・「私は会社員」 → 4. 会社員`, chips: ['4'] });
    expect(coachTurn(after(), h.chips[0]!, TODAY)!.state!.persona).toBe('employee');
    for (const [i, p] of PERSONAS.entries()) expect(hint(after(), `仕事は${p.label}`).chips, p.label).toEqual([`${i + 1}`]);
  });

  it.each(['A社の担当は税理士の人', '取引先は会社員が多い', '私はポチの飼い主', '税理士', 'その私は会社員'])('立場: 自分の立場を述べていない「%s」では出さない', (t) => {
    expect(hint(after(), t)).toEqual(NONE);
  });

  it.each(['わたしは会社員', '僕は 会社員', 'ぼくは会社員', '俺は会社員', '自分は会社員', '職業: 会社員', '職種は会社員', '本業は会社員'])('立場: 「%s」を読む', (t) => {
    expect(hint(after(), t).chips).toEqual(['4']);
  });

  it('★ 目標: 目標と書いた文・したいことの文を、答えの形にして出す', () => {
    const h = hint(after(...AT_GOAL), '目標は 月の売上を 100 万円にする', '朝は 9 時から作業する', '英語を話せるようになりたい。');
    expect(h.chips).toEqual(['月の売上を 100 万円にする', '英語を話せるようになりたい。']);
    expect(h.note).toBe(`${HEAD}・「目標は 月の売上を 100 万円にする」 → 月の売上を 100 万円にする\n・「英語を話せるようになりたい。」 → 英語を話せるようになりたい。`);
    expect(coachTurn(after(...AT_GOAL), h.chips[0]!, TODAY)!.state!.answers.goal).toBe('月の売上を 100 万円にする');
  });

  it('目標: 書き方の違い・空・長すぎ・同じ物・件数の天井', () => {
    const at = after(...AT_GOAL);
    expect(hint(at, 'ゴール： 資格を取る').chips).toEqual(['資格を取る']);
    expect(hint(at, ' 夢:店を持つ').chips).toEqual(['店を持つ']);
    expect(hint(at, '来春に合格する！').chips).toEqual(['来春に合格する！']);
    expect(hint(at, '目標は')).toEqual(NONE);
    expect(hint(at, '今年の目標は秘密', 'したいことの一覧', '')).toEqual(NONE);
    expect(hint(at, `目標は${'あ'.repeat(MAX_ANSWER_CHARS)}`).chips).toHaveLength(1);
    expect(hint(at, `目標は${'あ'.repeat(MAX_ANSWER_CHARS + 1)}`)).toEqual(NONE);
    expect(hint(at, '目標は痩せる', '目標: 痩せる').chips).toEqual(['痩せる']);
    expect(hint(at, '目標は一', '目標は二', '目標は三').chips).toEqual(['一', '二']);
    expect(MAX_COACH_CANDIDATES).toBe(2);
  });

  it('★ 期限: 答えた目標と同じ語を持つ記憶の日付だけを出す', () => {
    const h = hint(after(...AT_DUE), '簿記の試験は 2 月 28 日', '棚卸は 1 月 5 日', '簿記の申込は早めに');
    expect(h).toEqual({ note: `${HEAD}・「簿記の試験は 2 月 28 日」 → 2027-02-28`, chips: ['2027-02-28'] });
    expect(coachTurn(after(...AT_DUE), h.chips[0]!, TODAY)!.state!.answers.due).toBe('2027-02-28');
  });

  it('期限: 年を書いた日付はその年で読み、過ぎた日・暦に無い日は出さない', () => {
    const at = after(...AT_DUE);
    expect(hint(at, '簿記の試験は2028年6月5日').chips).toEqual(['2028-06-05']);
    expect(hint(at, '簿記の試験は2026年12月22日').chips).toEqual([TODAY]);
    expect(hint(at, '簿記の試験は2026年12月21日')).toEqual(NONE);
    expect(hint(at, '簿記の試験は2027年2月30日')).toEqual(NONE);
    expect(hint(at, '簿記の試験は13月1日')).toEqual(NONE);
  });

  it('★ 使える時間: 1 日に使えると書いた文だけを分にして出す', () => {
    const at = after(...AT_HOURS);
    const h = hint(at, '平日は 1.5 時間なら使える', '会議は1時間', '毎日7時間寝る');
    expect(h).toEqual({ note: `${HEAD}・「平日は 1.5 時間なら使える」 → 90分`, chips: ['90分'] });
    expect(coachTurn(at, h.chips[0]!, TODAY)!.state!.answers.hours).toBe('90分');
    expect(hint(at, '毎日３０分は勉強できる').chips).toEqual(['30分']);
    expect(hint(at, '1日に2時間は作業する').chips).toEqual(['120分']);
    expect(hint(at, '毎日何時間でも使える')).toEqual(NONE);
  });

  it('候補を持たない問い (なぜ・測り方・障害) と、計画の確認中は何も添えない', () => {
    const all = ['私は会社員', '目標は痩せる', '簿記の試験は2月28日', '毎日1時間使える'];
    for (const says of [[...AT_GOAL, '簿記の資格を取る'], [...AT_HOURS, '1時間'], [...AT_HOURS, '1時間', '合格 1 回'], AT_REVIEW]) {
      expect(hint(after(...says), ...all), says.at(-1)).toEqual(NONE);
    }
  });
});

describe('保存値の食い違い —— 答えの欠けた計画・答えの揃った聞き取り', () => {
  it('どちらも候補を出さず、落ちない', () => {
    expect(hint({ ...after(...AT_GOAL), phase: 'review' }, '目標は痩せる')).toEqual(NONE);
    expect(hint({ ...after(...AT_REVIEW), phase: 'interview' }, '目標は痩せる')).toEqual(NONE);
    expect(hint({ ...after(...AT_REVIEW), phase: 'active' }, '朝に作業')).toEqual(NONE);
  });
});

describe('今日の予定 —— 時間帯の決まりと近い日付', () => {
  const review = after(...AT_REVIEW);
  const started = coachTurn(review, '進めて', TODAY)!;
  const active = started.state!;
  const MEM = ['朝は 9 時から作業する', '締めは 25 日', '犬の名前はポチ'];
  const NOTE = '\n\n🧠 覚えていることから:\n・「朝は 9 時から作業する」—— 今日の最初のタスクを、この時間に合わせて置いてみてください。\n・「締めは 25 日」—— 2026-12-25 (あと 3 日)';

  it('★ 計画を確定した直後と「今日の予定」に添える', () => {
    expect(coachMemoryHint(review, active, started.text, rows(...MEM), TODAY)).toEqual({ note: NOTE, chips: [] });
    const today = coachTurn(active, '今日の予定', TODAY)!;
    expect(coachMemoryHint(active, today.state, today.text, rows(...MEM), TODAY)).toEqual({ note: NOTE, chips: [] });
  });

  it('完了の報告・全体の表示・計画の確認中には添えない (同じ文を何度も出さない)', () => {
    const task = active.nodes.find((n) => n.kind === 'task')!;
    for (const say of [`#${task.id} 完了`, '全体を見せて', '見直して']) {
      const t = coachTurn(active, say, TODAY)!;
      expect(coachMemoryHint(active, t.state, t.text, rows(...MEM), TODAY), say).toEqual(NONE);
    }
    expect(coachMemoryHint(review, review, '📅', rows(...MEM), TODAY)).toEqual(NONE);
  });

  it('時間帯だけ・することだけの文は決まりとして出さない。決まりは天井まで', () => {
    const show = (...t: unknown[]) => coachMemoryHint(review, active, '', rows(...t), TODAY).note;
    expect(show('朝はパンを食べる', '作業は静かな所でする', '会議は3時間、作業も', 42)).toBe('');
    expect(show('14 時から 勉強')).toContain('「14 時から 勉強」');
    const many = show('朝に作業', '夜に勉強', '昼は休む');
    expect(many.split('\n・')).toHaveLength(MAX_COACH_ROUTINES + 1);
    expect(many).not.toContain('昼は休む');
  });

  it('コーチを終えたとき・記憶が無いときは何も添えない', () => {
    expect(coachMemoryHint(active, null, '📅', rows(...MEM), TODAY)).toEqual(NONE);
    expect(coachMemoryHint(review, active, '', [], TODAY)).toEqual(NONE);
  });
});
