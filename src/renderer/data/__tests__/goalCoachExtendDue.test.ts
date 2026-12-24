/**
 * ゴールコーチの**期限を延ばす** (「期限を延ばす: 3か月」「期限を3か月延ばして」) の検査
 * (2026-12-24 · 利用者の答え「進めて」——「次は、「期限を延ばす: 3か月」で今の期限から 3 か月延ばせるようにしますか？」)。
 *
 * 長さは**いまの期限から暦どおりに**足す。今日からとも読める言い方は選んでもらい、早まる日は「延ばす」では受け取らない。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, withoutAsked, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
type Said = CoachTurn & { readonly state: CoachState };

function say(state: CoachState | null, line: string, today = TODAY): Said {
  const t = coachTurn(state, line, today);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
}
const REVIEW = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'].reduce<CoachState | null>((s, l) => say(s, l).state, null) as CoachState;
/** 動いている計画で、期限が `due` の物。 */
const active = (due: string): CoachState => say(say(REVIEW, '進めて').state, `期限を変える: ${due}`).state;
const dueAfter = (state: CoachState, line: string): string | undefined => say(state, line).state.answers.due;
const goalDue = (state: CoachState): string | null | undefined => state.nodes.find((n) => n.kind === 'goal')?.due;

describe('期限を延ばす: いまの期限から、暦どおりに', () => {
  it('★ 長さはいまの期限から数える (今日からではない)', () => {
    const s = active('2027-06-30');
    for (const [line, want] of [
      ['期限を延ばす: 1か月', '2027-07-30'], ['期限を延ばす: 3か月', '2027-09-30'], ['期限を延ばす: 半年', '2027-12-30'], ['期限を延ばす: 1年', '2028-06-30'],
      ['期限を延ばす: 1年半', '2028-12-30'], ['期限を延ばす: 1か月半', '2027-08-14'], ['期限を延ばす: 2週間', '2027-07-14'], ['期限を延ばす: 10日間', '2027-07-10'], ['期限を延ばす: 100日', '2027-10-08'],
      ['期限を延ばす: あと3か月', '2027-09-30'], ['期限を伸ばす: 三か月', '2027-09-30'], ['期限をのばす: 約3ヶ月', '2027-09-30'], ['期限を延長: 3か月', '2027-09-30'], ['期限を延期する: 3か月', '2027-09-30'],
      ['期限を遅らせる: 3か月', '2027-09-30'], ['期限を変えて延ばす: 3か月', '2027-09-30'], ['目標の期限を延ばす: 3か月', '2027-09-30'], ['「期限を延ばす: 3か月」', '2027-09-30'], ['期限を延ばす: 6年半', '2033-12-30'],
    ] as const) expect(dueAfter(s, line), line).toBe(want);
  });

  it('★ 月の終わりの日は、延ばした先の月の終わりへ丸める (暦に無い日を作らない)', () => {
    for (const [from, line, want] of [
      ['2027-01-31', '1か月', '2027-02-28'], ['2027-08-31', '半年', '2028-02-29'], ['2027-12-31', '2か月', '2028-02-29'], ['2028-02-29', '1年', '2029-02-28'], ['2027-11-30', '1か月', '2027-12-30'], ['2027-12-15', '1か月', '2028-01-15'],
    ] as const) expect(dueAfter(active(from), `期限を延ばす: ${line}`), `${from} + ${line}`).toBe(want);
  });

  it('★ 文のままの頼みも読む', () => {
    const s = active('2027-06-30');
    for (const line of ['期限を3か月延ばして', '期限を3か月延ばす', '期限をあと3か月延ばしたいです', '期限を３ヶ月ほど延長してください', '期限を3か月延長', '締め切りを3か月伸ばして', '締め切りを3か月遅らせて', '期限は3か月延ばして', '期限だけ3か月延ばして', '忙しいので期限を3か月延ばして', 'まだ終わりません。期限を3か月延ばして', '目標を消さずに期限だけ3か月延ばして', '目標の期限を三か月間延ばしたい。', '期限3か月延ばして', '期限を3か月延ばしてもらえますか？', '期限を3か月延ばしてくれる？', '期限を3か月延ばしてくれませんか？', '期限を3か月延ばしてもらえません？', '期限を3か月延ばすね', '期限を9月30日まで延ばして', '期限を9月末まで延長したい', '締切を9月30日に延ばしてください']) expect(dueAfter(s, line), line).toBe('2027-09-30');
    expect(dueAfter(s, '期限を10日延ばして')).toBe('2027-07-10');
    expect(dueAfter(s, '期限を1週間延ばして')).toBe('2027-07-07');
  });

  it('★ 番号の無い「期日」は、タスクの日か目標の期限かを聞く。「計画を1か月延ばして」「忙しいので5日延ばして」も、変えずに言い方を案内する', () => {
    const s = active('2027-06-30');
    for (const [line, says] of [
      ['期日を1か月延ばして', ['#4 の期日を延ばす: 1か月', '期限を延ばす: 1か月']],
      ['期日を7月10日まで延ばして', ['期限を変える: 2027-07-10']],
      ['計画を1か月延ばして', ['期限を延ばす: 1か月']],
      ['スケジュール全体を1か月延ばしてください', ['期限を延ばす: 1か月']],
      ['忙しいので5日延ばして', ['期限を延ばす: 5日間']],
    ] as const) {
      const t = say(s, line);
      expect(withoutAsked(t.state), line).toEqual(s);
      expect(t.suggestions, line).toEqual([...says, '全体を見せて']);
      for (const v of says) expect(t.text, line).toContain(`「${v}」`);
    }
  });

  it('★ 何日から何日へ変えたかを言い、計画を作り直し、完了した物は残す。確認中でも使える', () => {
    const s = active('2027-06-30');
    const task = s.nodes.find((n) => n.kind === 'task');
    const done = say(s, `#${task?.id} 完了`).state;
    const t = say(done, '期限を延ばす: 3か月');
    expect(t.text.split('\n')[0]).toBe('📆 期限を 2027-06-30 から 3か月延ばして 2027-09-30 にし、逆算し直しました。');
    expect(goalDue(t.state)).toBe('2027-09-30');
    expect(t.state.nodes.find((n) => n.id === task?.id)?.done).toBe(true);
    expect(REVIEW.phase).toBe('review');
    expect(say(REVIEW, '期限を延ばす: 1か月').state).toMatchObject({ phase: 'review', answers: { due: '2027-07-24' } });
  });
});

describe('期限を延ばす: 決めずに確かめる', () => {
  const s = active('2027-06-30');

  it('★ 今日からとも読める長さは、2 つの言い方から選んでもらう (どちらも押せば通る)', () => {
    for (const line of ['期限をずらす: 1か月', '期限を更新: 1か月', '期限を変える: あと1か月', '期限を変える: できればあと1か月で', '期限を延ばす: 1か月以内', '期限を延ばす: 今日から1か月', '期限を延ばす: 残り1か月', '期限を1か月ずらして', '期限を1か月に延ばして', '期限を1か月まで延長したい', '期限を1か月ほどずらしたいです']) {
      const t = say(s, line);
      expect(withoutAsked(t.state), line).toEqual(s);
      expect(t.suggestions, line).toEqual(['期限を延ばす: 1か月', '期限を変える: 1か月後', '全体を見せて']);
      expect(t.text, line).toContain('いまの期限 (2027-06-30) から延ばして 2027-07-30 にする');
    }
    expect(dueAfter(s, '期限を延ばす: 1か月')).toBe('2027-07-30');
    expect(dueAfter(s, '期限を変える: 1か月後')).toBe('2027-01-23');
    // 「30日」は日付とも読めるので、選ぶ言い方は「30日間」にする
    const days = say(s, '期限を変える: あと30日');
    expect(days.suggestions[0]).toBe('期限を延ばす: 30日間');
    expect(dueAfter(s, String(days.suggestions[0]))).toBe('2027-07-30');
    const years = say(s, '期限を変える: あと6年間');
    expect(dueAfter(s, String(years.suggestions[0]))).toBe('2033-06-30');
    // 対照: 「変える」の後ろの長さだけなら、今までどおり今日から
    expect(dueAfter(s, '期限を変える: 3か月')).toBe('2027-03-24');
  });

  it('★ 「延ばす」と言われた日がいまの期限より早ければ、変えずに確かめる', () => {
    for (const [line, day] of [['期限を延ばす: 3月31日', '2027-03-31'], ['期限を延ばす: 月末', '2026-12-31'], ['期限を延ばす: 3か月後', '2027-03-24'], ['期限を3月31日まで延ばして', '2027-03-31']] as const) {
      const t = say(s, line);
      expect(t.state, line).toBe(s);
      expect(t.text, line).toContain(`${day} はいまの期限 2027-06-30 より早い日`);
      expect(t.suggestions[0], line).toBe(`期限を変える: ${day}`);
      expect(dueAfter(s, String(t.suggestions[0])), line).toBe(day);
    }
    // 対照: 先の日なら受け取る。同じ日は変えない。「変える」「ずらす」なら早い日も受け取る
    expect(dueAfter(s, '期限を延ばす: 2028年3月末')).toBe('2028-03-31');
    expect(say(s, '期限を延ばす: 6月30日').text).toBe('いまの期限と同じです。変えていません。');
    expect(dueAfter(s, '期限を変える: 3月31日')).toBe('2027-03-31');
    expect(dueAfter(s, '期限をずらす: 3月31日')).toBe('2027-03-31');
  });

  it('★ 長さを言わない・1 つに決まらない頼みには、どれだけ延ばすかを聞く', () => {
    for (const line of ['期限を延ばしたい', '期限を延長したい', '期限を遅らせて', '期限を2〜3か月延ばして', '期限を2、3か月延長して', '期限延長して', '締め切りを延ばしたい', '期限をもう少し延ばして', '期限を延長したいんだけど', '期限を延ばしたいな', '期限を延ばしてもいい？', '期限を延ばす:']) {
      const t = say(s, line);
      expect(withoutAsked(t.state), line).toEqual(s);
      expect(t.text, line).toContain('どれだけ延ばしますか');
      expect(t.suggestions, line).toEqual(['期限を延ばす: 1か月', '期限を延ばす: 3か月', '全体を見せて']);
    }
    // 文に挙げた例の日付も、そのまま打てば通る
    expect(say(s, '期限を延ばしたい').text).toContain('「期限を延ばす: 2027-09-30」');
    expect(dueAfter(s, '期限を延ばす: 2027-09-30')).toBe('2027-09-30');
  });

  it('★ 出すボタンは、どの期限でも押せば期限が変わる (過ぎた期限・10 年の上限の近く)', () => {
    for (const [due, today] of [['2027-06-30', TODAY], ['2027-06-30', '2027-08-15'], ['2027-06-30', '2027-12-24'], ['2036-11-30', TODAY], ['2036-12-10', TODAY]] as const) {
      const st = active(due);
      for (const line of ['期限を延ばしたい', '期限を0か月延ばして', '期限を延ばす: 5年', '期限を変える: あと1か月', '期限をずらす: 3か月', '3週延ばして', '6年半延ばして', '期限を3週ずらして', '期限を延ばす: 今日から2週間']) {
        const t = say(st, line, today);
        // 押せるボタンと、文に「」で挙げた言い方
        const buttons = t.state === st ? [...t.suggestions, ...[...t.text.matchAll(/「(期限を[^」]+)」/gu)].map((m) => String(m[1]))].filter((b) => b.startsWith('期限を')) : [];
        for (const b of buttons) expect(say(st, b, today).state.answers.due, `${due} / ${today} / ${line} → ${b}`).not.toBe(due);
        if (t.state === st) expect(buttons.length, `${due} / ${today} / ${line}`).toBeGreaterThan(0);
      }
    }
  });

  it('★ 「期限を」の無い「3か月延ばして」は、変えずに言い方を案内する (動いている計画だけ)', () => {
    // 確かめる問いも同じ (何日になるかを言い、変えない)
    for (const line of ['期限を3か月延ばす？', '期限を3か月延ばしてもいい？', '期限を3か月延長しても大丈夫ですか']) expect(say(s, line), line).toEqual(say(s, '3か月延ばして'));
    const t = say(s, '3か月延ばして');
    expect(withoutAsked(t.state)).toEqual(s);
    expect(t.text).toContain('2027-06-30 から 2027-09-30 になります');
    expect(t.suggestions).toEqual(['期限を延ばす: 3か月', '全体を見せて']);
    expect(dueAfter(s, String(say(s, 'あと10日延ばして').suggestions[0]))).toBe('2027-07-10');
    expect(coachTurn(REVIEW, '3か月延ばして', TODAY)?.text ?? '').not.toContain('延ばすなら');
  });

  it('★ 期限の読めない古い計画では、延ばせないわけを言い、決め直すボタンを出す', () => {
    const old: CoachState = { ...s, answers: { ...s.answers, due: '来年の夏ごろ' } };
    const u = say(old, '期限を延ばす: 1か月');
    expect(u.state).toBe(old);
    expect(u.text).toContain('いまの期限を日付として読めない');
    expect(dueAfter(old, String(u.suggestions[0]))).toBe('2027-03-24');
  });

  it('対照: 延ばさない・ほかの話・足すタスクの題は、期限を変えない', () => {
    for (const line of ['期限を延ばさない', '期限を3か月延ばさないで', '期限を3か月延ばすのはやめる', '髪を1か月伸ばして', '期限を延ばさない: 3か月', '期限を延ばさないで: 3か月', '#4 の期限を延ばす: 1週間', '納品の期限を延ばす: 1か月', '納品の期限をずらす: 1か月', '追加: 納品の期限を延ばす: 1週間', '期限を契約から1年後に延ばして', '期限をもう1年後に延ばして', '期限を延ばさず: 3か月', '期限を延ばす理由: 3か月', '期限を延ばしていい？: 3か月', '期限を3か月延ばしてくれません', '締切を1週間延ばしてもらえません。', '期限を今の期限から1年後に延ばして', '期限を延ばしたくない', '期限を延ばすな', '期限を3か月延ばすな', '期限を絶対に延ばして', '期限を延長する連絡を追加', '期限を延長したらどうなる？', '期限を延長する件: 佐藤さんに連絡', '期限を延長する件: 3か月', '期限を延長するな', '期限を遅らせるな', '追加: 納品の期限を3か月延長する交渉', '納品の期限を3か月延長して', '取引先に期限を延長: 3か月', '期限を延ばす: 2〜3か月', '期限を延ばす: 30日', '期限を延ばす: 1.5か月']) {
      const t = coachTurn(s, line, TODAY);
      expect(t?.state?.answers.due ?? '2027-06-30', line).toBe('2027-06-30');
      expect(t?.text ?? '', line).not.toContain('どれだけ延ばしますか');
    }
    expect(say(s, '追加: 納品の期限を3か月延長する交渉').state.nodes.length).toBe(s.nodes.length + 1);
    // コーチの話ではないので、ほかの働き (質問など) へ回す
    for (const line of ['期限を絶対に延ばして', '期限を延長したらどうなる？', '髪を1か月伸ばして']) expect(coachTurn(s, line, TODAY), line).toBeNull();
    expect(say(s, '期限を延長する連絡を追加').state.nodes.length).toBe(s.nodes.length + 1);
  });

  it('★ 長さとして読めない数は、読めなかったと言い、変えない', () => {
    for (const line of ['期限を0か月延ばして', '期限を延ばす: 0日間', '期限を1.5年延ばして', '期限を二三か月延ばして', '期限を99999年延ばして', '期限をずらす: 1.5か月']) {
      const t = say(s, line);
      expect(withoutAsked(t.state), line).toEqual(s);
      expect(t.text, line).toContain('を延ばす長さとして読めませんでした');
    }
  });

  it('★ 「〆切」「後ろ倒し」「先送り」「先延ばし」も、くだけた言い終わりも、同じ頼みとして読む', () => {
    for (const line of ['〆切を3か月延ばして', '締め切りを3か月延ばして', '期限を3か月後ろ倒しして', '期限を3か月先送りにして', '期限を3か月先延ばしにして', '期限を3か月後ろにずらして', '期限を3か月延長でお願いします', '期限を3か月延ばしておいて', '期限を3か月延ばしといて', '期限を3か月延ばしてよ', '期限を3か月延ばしてくれ', '期限を3か月延ばしてくださいね', '期限を3か月延ばしてくれない？', '期限を3か月延ばしてもらっていい？', '期限を3か月延ばして🙏🏻', '期限を後ろ倒しする: 3か月', '期限を先送りにする: 3か月', '〆切を延ばす: 3か月', '締め切りを延長: 3か月']) expect(dueAfter(s, line), line).toBe('2027-09-30');
    // 対照: 番号の無い「期日を変える: ○○」は、どのタスクのことか決まらないので読まない
    expect(coachTurn(s, '期日を変える: 4月10日', TODAY)).toBeNull();
  });

  it('★ ほかの物の期限の話では、目標の期限を変えない', () => {
    for (const line of ['納品の期限を延ばす: 9月30日', '家賃の期限を変える: 来年9月末', '追加: 期限を延ばす: 1週間']) {
      const t = say(s, line);
      expect(t.state, line).toBe(s);
      expect(t.text, line).toContain('変えられるのは、目標の期限と、番号から話すタスクの期日 (「#4 の期日を延ばす: 1週間」) です。期限は変えていません。');
    }
    // 番号が在れば、そのタスクの期日を (前置きが付いているので) 変えずに確かめる
    for (const line of ['メモ: #4 の期限を延ばす: 1週間', 'メモ: #4期限を変える: 9月30日']) {
      const t = say(s, line);
      expect([t.state.nodes, t.state.answers], line).toEqual([s.nodes, s.answers]);
      expect(t.text, line).toMatch(/^#4 「[^」]+」の期日は、?(?:まだ)?変えていません/u);
    }
    // 番号から話せばタスクの期日 (`goalCoachTaskDue.test.ts`)。動かせるタスクが無ければ、目標の期限だけと言う
    expect(say(s, '#4 の期限を延ばす: 1週間').state.answers.due).toBe('2027-06-30');
    const finished: CoachState = { ...s, nodes: s.nodes.map((n) => (n.kind === 'task' ? { ...n, done: true } : n)) };
    expect(say(finished, '納品の期限を延ばす: 9月30日').text).toContain('変えられるのは目標の期限だけです。期限は変えていません。');
    // 目標の期限のことだったなら、案内のとおりに話せば変わる
    expect(say(s, '納品の期限を延ばす: 9月30日').text).toContain('「期限を延ばす: 9月30日」とだけ話してください');
    expect(dueAfter(s, '期限を延ばす: 9月30日')).toBe('2027-09-30');
    // 対照: 目標の期限を指す言い方・前置きの付いた頼みは通る
    for (const line of ['この期限を延ばす: 9月30日', '今の期限を延ばす: 9月30日', '売上の目標の期限を延ばす: 9月30日', 'やっぱり期限を延ばす: 9月30日', 'OK、期限を延ばす: 3か月', '私の期限を変える: 9月30日']) expect(dueAfter(s, line), line).toBe('2027-09-30');
    // 対照: 今日から数えると言った「1年後」は、その日
    for (const line of ['期限を1年後に延ばして', '期限を今日から1年後に延ばして', '期限を今から1年後まで延ばしたい']) expect(dueAfter(s, line), line).toBe('2027-12-24');
  });

  it('★ 延ばしても過ぎている・遠すぎるときは断り、延ばした日を言う', () => {
    const late = say(s, '期限を延ばす: 1か月', '2027-12-01');
    expect(late.state).toBe(s);
    expect(late.text).toContain('いまの期限 2027-06-30 から 1か月延ばすと 2027-07-30 です。2027-07-30 はすでに過ぎています');
    expect(late.suggestions).toContain('期限を変える: 3か月後');
    expect(say(s, '期限を延ばす: 1年', '2027-12-01').state.answers.due).toBe('2028-06-30');
    // 今日から数えれば決められるなら、その言い方だけを出す
    const again = say(s, '期限を変える: あと2週間', '2027-12-01');
    expect(withoutAsked(again.state)).toEqual(s);
    expect(again.suggestions).toEqual(['期限を変える: 2週間後', '全体を見せて']);
    expect(again.text).toContain('2027-12-15 になります');
    // 今日から数えても決められない長さは、延ばせないわけだけを言う
    for (const line of ['期限を20年ずらして', '期限を二三か月ずらして']) {
      const t = say(s, line);
      expect(t.state, line).toBe(s);
      expect(t.suggestions, line).toEqual(['期限を延ばす: 1か月', '期限を延ばす: 3か月', '全体を見せて']);
      expect(t.text, line).not.toContain('今日から数えるなら');
    }
    const far = say(s, '期限を20年延ばして');
    expect(far.state).toBe(s);
    expect(far.text).toContain('約 10 年');
  });
});
