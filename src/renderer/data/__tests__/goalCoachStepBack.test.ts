/**
 * ゴールコーチ: **聞き取りの途中の「前の質問に戻って」** (2026-12-28)。
 *
 * 直す前は、「前の質問に戻って」「戻って」が、そのまま答えとして記録されていた (目標が「前の質問に戻って」になる)。
 * 期限・時間の質問では「読めませんでした」と返すだけで、前の質問へ戻る手が無かった。
 *
 * - ひとつ前の質問に戻り、その答えを 1 つだけ消して聞き直す。消した答えは、返事とボタン (先頭) に出す —— 押せば、元の続きに戻る。
 * - 最初の質問では、戻る先が無いと言って、何も変えない。
 * - 話のぜんぶがこの頼みのときだけ読む。「実家に戻る」「前の会社に戻りたい」「やり方を変えたい」は、答え。
 * - 聞き取りの途中だけ。立場を選ぶ所・確認中・進行中の読みは、変えない。
 * - 質問の名前で指す形 (「目標を間違えた」「期限を答え直したい」) は、その質問の答えだけを消して聞き直す。ほかの答えは、そのまま (同じ日に追加)。
 */
import { describe, expect, it } from 'vitest';
import { QUESTIONS, coachTurn, sanitizeCoachState, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const SAID = ['売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'] as const;
/** 保存される答え (期限は日付・時間は分に直る)。 */
const KEPT = ['売上を月100万円にする', '家族との時間を増やす', '2027-06-24', '60分', '月次の売上'] as const;
/** `n` 個の質問に答えた所 (0 = 最初の質問を聞かれた所)。 */
const answered = (n: number): CoachState => talk(null, ['目標を決めたい', '1', ...SAID.slice(0, n)]);
const keys = (s: CoachState): readonly string[] => Object.keys(s.answers);

describe('ゴールコーチ: 聞き取りの途中の「前の質問に戻って」', () => {
  it('標本: 質問は 6 つ。3 つ答えた所では、4 つ目 (時間) を聞かれている', () => {
    expect([QUESTIONS.map((q) => q.key), answered(3).phase, answered(3).answers]).toEqual([
      ['goal', 'why', 'due', 'hours', 'measure', 'blocker'],
      'interview',
      { goal: '売上を月100万円にする', why: '家族との時間を増やす', due: '2027-06-24' },
    ]);
  });

  it('★ どの質問からでも、ひとつ前の質問に戻り、その答えを 1 つだけ消す (直す前は、「前の質問に戻って」が答えになっていた)', () => {
    for (const n of [1, 2, 3, 4, 5]) {
      const from = answered(n);
      const t = say(from, '前の質問に戻って');
      expect([t.state.phase, keys(t.state), t.state.answers], `${n}`).toEqual(['interview', keys(from).slice(0, -1), answered(n - 1).answers]);
      expect(t.text.startsWith(`ひとつ前の質問に戻りました (前の答え「${KEPT[n - 1]}」は消しました。同じでよければ、もう一度答えてください)。\n(${n}/6) ${QUESTIONS[n - 1]?.ask}`), `${n}`).toBe(true);
      // 消した答えは、ボタンの先頭に出す。押せば、戻る前と同じ所に戻る
      expect(t.suggestions[0], `${n}`).toBe(KEPT[n - 1]);
      expect(say(t.state, String(t.suggestions[0])).state.answers, `${n}`).toEqual(from.answers);
    }
  });

  it('返事の全文: 質問の番号・質問・選び方の案内を、ふつうに聞くときと同じ形で出す', () => {
    expect(say(answered(2), '戻って').text).toBe('ひとつ前の質問に戻りました (前の答え「家族との時間を増やす」は消しました。同じでよければ、もう一度答えてください)。\n(2/6) それが叶うと、あなたの何が変わりますか？ なぜそれが大事ですか？\n下のボタンから選ぶか、自分の言葉で答えてください。');
  });

  it('言い方: 「戻って」「ひとつ前に戻る」「さっきの答えを直したい」「答えを間違えました」', () => {
    const from = answered(2);
    for (const line of [
      '戻って',
      '戻る',
      '戻りたい',
      '戻してください',
      'もどって',
      '戻って。',
      '戻ってもらえますか',
      '前に戻って',
      'ひとつ前に戻る',
      '一つ前に戻して',
      '1つ前の質問に戻りたいです',
      '前の質問に戻ってください',
      'さっきの質問に戻って',
      '元に戻して',
      'さっきの答えを直したい',
      '前の答えを変えたい',
      '前の答えを訂正したい',
      '答えを直したい',
      'さっきのを直して',
      '答えを間違えました',
    ])
      expect(say(from, line).state.answers, line).toEqual({ goal: '売上を月100万円にする' });
  });

  it('続けて言えば、もうひとつ前へ。最初の質問では、戻る先が無いと言って、何も変えない', () => {
    const first = talk(answered(2), ['戻って', '戻って']);
    expect(first.answers).toEqual({});
    const t = say(first, '戻って');
    expect([t.state, t.text]).toEqual([first, 'これが最初の質問なので、戻る先がありません。立場から選び直すなら「やり直し」とだけ話してください。\n\nいま達成したいことを、ひと言で教えてください。(例: 月の売上を 100 万円にする)']);
    expect(t.suggestions).toEqual(say(talk(null, ['目標を決めたい']), '1').suggestions);
    // 案内した言い方は、そのまま効く
    expect(say(first, 'やり直し').state.phase).toBe('persona');
  });

  it('★ 期限・時間を読めないと言われた後でも、戻れる (直す前は、前の質問へ戻る手が無かった)', () => {
    const stuck = say(answered(2), 'そのうち');
    expect([stuck.text.startsWith('期限を日付として読めませんでした。'), keys(stuck.state)]).toEqual([true, ['goal', 'why']]);
    expect(keys(say(stuck.state, '戻って').state)).toEqual(['goal']);
    const hours = say(answered(3), 'たくさん');
    expect([keys(hours.state), keys(say(hours.state, '前の質問に戻って').state)]).toEqual([
      ['goal', 'why', 'due'],
      ['goal', 'why'],
    ]);
  });

  it('消した答えがボタンの例と同じなら、ボタンは重ねない。聞き返しの印は、残さない', () => {
    const t = say(talk(answered(3), ['30分']), '戻って');
    expect(t.suggestions.filter((v) => v === '30分')).toEqual(['30分']);
    const noted = say(answered(2), '4番を消して').state;
    expect([noted.dueFor === undefined, say(noted, '戻って').state.dueFor]).toEqual([false, undefined]);
  });

  it('★ 読まない話: 「戻る」「変えたい」の付く答えは、答えとして受け取る', () => {
    for (const line of [
      '実家に戻る',
      '前の会社に戻りたい',
      '元の生活に戻りたい',
      '体重を元に戻したい',
      '売上を前の水準に戻す',
      '客足が戻ってほしい',
      '戻ってきた社員を育てる',
      '戻らないようにしたい',
      '今の仕事を変えたい',
      'やり方を変えたい',
      '前の質問に戻って目標を変えたい',
    ]) {
      const t = say(answered(1), line);
      expect(t.state.answers, line).toEqual({ goal: '売上を月100万円にする', why: line });
    }
  });

  it('聞き取りの途中だけ: 立場を選ぶ所・確認中・進行中は、前からの読みのまま', () => {
    const persona = talk(null, ['目標を決めたい']);
    expect(say(persona, '戻って').text.startsWith('読み取れませんでした。')).toBe(true);
    const review = answered(6);
    const held = say(review, '前の質問に戻って');
    expect([review.phase, held.state.answers, JSON.stringify(held.state.nodes) === JSON.stringify(review.nodes)]).toEqual(['review', review.answers, true]);
    const plan = talk(review, ['進めて']);
    const t = coachTurn(plan, '前の質問に戻って', TODAY);
    expect(t === null || (t.state !== null && JSON.stringify([t.state.answers, t.state.nodes]) === JSON.stringify([plan.answers, plan.nodes]))).toBe(true);
  });
});

describe('ゴールコーチ: 聞き取りの質問を、名前で指して答え直す', () => {
  it('★ 「目標を間違えた」は、目標の答えだけを消して聞き直す。ほかの答えは、そのまま (直す前は、その言葉が答えになっていた)', () => {
    const from = answered(4);
    const t = say(from, '目標を間違えた');
    expect(t.state.answers).toEqual({ why: '家族との時間を増やす', due: '2027-06-24', hours: '60分' });
    expect(t.text).toBe('「目標」の質問に戻りました (前の答え「売上を月100万円にする」は消しました。同じでよければ、もう一度答えてください。ほかの答えは、そのままです)。\n(1/6) いま達成したいことを、ひと言で教えてください。(例: 月の売上を 100 万円にする)\n下のボタンから選ぶか、自分の言葉で答えてください。');
    expect(t.suggestions[0]).toBe('売上を月100万円にする');
    // 答え直すと、まだ答えていない質問 (5 つ目) へ進む
    const again = say(t.state, '売上を月200万円にする');
    expect([again.state.answers, again.text.startsWith('(5/6) 達成したかどうかは')]).toEqual([{ goal: '売上を月200万円にする', why: '家族との時間を増やす', due: '2027-06-24', hours: '60分' }, true]);
    // 途中の答えが抜けた状態も、保存して読み直せる
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(t.state)))).toEqual(t.state);
  });

  it('名前と質問: 目標・理由・期限・時間・指標・障害', () => {
    const from = answered(5);
    for (const [line, key] of [
      ['目標を直したい', 'goal'],
      ['ゴールを変えたい', 'goal'],
      ['理由を言い直したい', 'why'],
      ['期限を答え直したい', 'due'],
      ['締め切りを間違えました', 'due'],
      ['締切を変えて', 'due'],
      ['時間を訂正したい', 'hours'],
      ['使える時間を変えたい', 'hours'],
      ['指標を直して', 'measure'],
      ['測り方を変えたい', 'measure'],
      ['目標の質問に戻って', 'goal'],
      ['期限の答えを直したい', 'due'],
      ['期限に戻りたいです', 'due'],
      ['期限を変える。', 'due'],
    ] as const) {
      const t = say(from, line);
      expect(keys(t.state), line).toEqual(keys(from).filter((k) => k !== key));
    }
    // すぐ前の質問を名前で指したときは、「ほかの答えは、そのままです」を付けない (ひとつ前へ戻るのと同じ)
    expect(say(answered(3), '期限を間違えた').text.startsWith('「期限」の質問に戻りました (前の答え「2027-06-24」は消しました。同じでよければ、もう一度答えてください)。\n(3/6) ')).toBe(true);
  });

  it('まだ答えていない質問を指したら、何も変えずに、そう言う', () => {
    const from = answered(2);
    const now = say(from, '期限を間違えました');
    expect([now.state, now.text]).toEqual([from, '「期限」は、いま聞いている質問です。何も変えていません。\n\nいつまでに達成したいですか？ (例: 3月31日 / 3か月後 / 半年後 / 年末)']);
    const later = say(from, '障害を直したい');
    expect([later.state, later.text.startsWith('「障害」は、この後で聞く質問です。何も変えていません。\n\nいつまでに')]).toEqual([from, true]);
    expect(now.suggestions).toEqual(say(answered(1), SAID[1]).suggestions);
  });

  it('★ 読まない話: 名前の付く答えは、答えとして受け取る', () => {
    for (const line of ['今期の目標を変えたい', '目標を変えたいと部下に言われた', '時間の使い方を変えたい', '目標の立て方を直したい', '期限を守れるようになりたい', '理由を説明できるようになる', '障害を乗り越えたい']) {
      const t = say(answered(1), line);
      expect(t.state.answers, line).toEqual({ goal: '売上を月100万円にする', why: line });
    }
  });
});
