/**
 * ゴールコーチ: **聞き取りの途中の、質問そのものへの問い** (「理由は？」「目標って何？」「例を教えて」「どういう意味？」) (2026-12-28)。
 *
 * 直す前は、その問いが、そのまま答えとして保存されていた (「障害って？」は、「「障害って？」への対処を 1 つ決める」というタスクになっていた)。
 *
 * - 質問の意味・答え方・例を尋ねる話と、質問の名前で尋ねる話は、答えにせず、質問の説明を返して聞き直す (何度言われても)。
 * - 答え済みの質問を名前で尋ねたら、その答えを言う。この後で聞く質問なら、そう言う。
 * - 「わからない」と、問いの形の話 (終わりが「？」「ですか」) は、答えかもしれないので、もう一度そのまま言えば受け取る。
 * - 期限と時間は、読めた日・時間だけを受け取る (問いの形でも、読めれば答え)。
 * - 「理由は特にない」「売上は上がったか？」(指標) は、今までどおり答え。
 */
import { describe, expect, it } from 'vitest';
import { QUESTIONS, coachTurn, type CoachState, type CoachTurn, type QuestionKey } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
/** n 番目 (1 始まり) の質問を聞かれている所。 */
const at = (n: number): CoachState => talk(null, SEED.slice(0, n + 1));
const KEYS: readonly QuestionKey[] = ['goal', 'why', 'due', 'hours', 'measure', 'blocker'];
const NOT_TAKEN = 'いまの言葉は、答えとして受け取っていません。';
const SAY_AGAIN = '(いまの言葉が答えなら、もう一度そのまま話してください)';
const HELP: Readonly<Record<QuestionKey, string>> = {
  goal: 'ここで聞いているのは、あなたが達成したいこと (目標) です。計画は、この目標から作ります。',
  why: 'ここで聞いているのは、その目標を目指す理由 (目的) です。計画のいちばん上に置きます。',
  due: 'ここで聞いているのは、目標を達成したい日 (期限) です。この日から逆算して、計画を作ります (日付は推測しません)。',
  hours: 'ここで聞いているのは、平日 1 日に、この目標のために使える時間です。今日やることを選ぶときの目安にします。',
  measure: 'ここで聞いているのは、達成したかどうかを確かめる数字や事実 (指標) です。',
  blocker: 'ここで聞いているのは、いま進めにくくしているもの (障害) です。答えると、その対処を決めるタスクを計画に 1 つ入れます (なければ「なし」)。',
};
const asked = (n: number): string => `(${n}/6) ${String(QUESTIONS[n - 1]?.ask)}`;

describe('ゴールコーチ: 聞き取りの途中の、質問そのものへの問い', () => {
  it('★ 質問の意味・答え方・例を尋ねる話は、どの質問でも答えにせず、説明を返して聞き直す (直す前は、そのまま答えになっていた)', () => {
    const lines = [
      'どういう意味？',
      'これはどういうことですか',
      '質問の意味がわからない',
      '意味が分かりません',
      '何を書けばいい？',
      '何を答えればいいですか',
      'どう答えたらいいの？',
      '例を教えて',
      '例は？',
      '具体例を見せてください',
      'ヒント',
      'ヒントをください',
      '例えば？',
      'たとえばどんなの？',
      'もう一度質問を言って',
      '質問をもう一度',
      'いまの質問は何？',
      'この質問はどういう意味ですか',
      '理由ってどういうこと？',
      '質問の意味が分かりません',
      '理由って何を書けばいい？',
      'ここは何て言えばいいですか',
      '目標の例はありますか',
      '答えの例を見せて',
    ];
    for (const [i, key] of KEYS.entries()) {
      const base = at(i + 1);
      // 質問を聞いたときのボタン (答えの候補) を、もう一度出す。
      const chips = say(talk(null, SEED.slice(0, i + 1)), String(SEED[i + 1])).suggestions;
      for (const line of lines) {
        const t = say(base, line);
        expect(t.state, `${key}: ${line}`).toEqual(base);
        expect(t.suggestions, `${key}: ${line}`).toEqual(chips);
        expect(t.text.startsWith(`${HELP[key]}${NOT_TAKEN}\n\n${asked(i + 1)}`), `${key}: ${line}`).toBe(true);
        expect(t.text).not.toContain(SAY_AGAIN);
        // 何度言われても、説明する (答えにしない)。
        expect(say(t.state, line).state).toEqual(base);
      }
    }
  });

  it('★ 質問の名前で尋ねたら、いまの質問なら説明・答え済みならその答え・この後の質問ならそう言う (何も変えない)', () => {
    const names: readonly (readonly [QuestionKey, readonly string[], string])[] = [
      ['goal', ['目標は？', '目標って何？', '目標は何ですか'], '目標'],
      ['why', ['理由は？', '理由って何？', '目的は何？'], '理由'],
      ['due', ['期限はいつ？', '締め切りは？', '期限って何？'], '期限'],
      ['hours', ['使える時間は？', '時間はどれくらい？', '時間は？', '1日の時間は何分？'], '1 日に使える時間'],
      ['measure', ['指標って何？', '測り方は？', '指標は何ですか'], '指標'],
      ['blocker', ['障害って？', '障害は何？', '障害は？'], '障害'],
    ];
    const fix: Readonly<Record<QuestionKey, string>> = { goal: '目標', why: '理由', due: '期限', hours: '使える時間', measure: '指標', blocker: '障害' };
    for (const [i, now] of KEYS.entries()) {
      const base = at(i + 1);
      for (const [key, lines, label] of names) {
        const answer = base.answers[key];
        const head =
          key === now
            ? `${HELP[now]}${NOT_TAKEN}`
            : answer === undefined
              ? `「${label}」は、この後で聞く質問です。何も変えていません。`
              : `${label}の答えは、「${answer}」です (直すなら「${fix[key]}を間違えた」と話してください)。何も変えていません。`;
        for (const line of lines) {
          const t = say(base, line);
          expect(t.state, `${now} で ${line}`).toEqual(base);
          expect(t.text, `${now} で ${line}`).toBe(`${head}\n\n${asked(i + 1)}\n${t.text.split('\n').at(-1) ?? ''}`);
        }
      }
    }
    // 答えは、聞き取りで受け取った形 (期限は日付・時間は分)。
    expect(say(at(5), '期限はいつ？').text).toContain('期限の答えは、「2027-06-24」です');
    expect(say(at(5), '時間は？').text).toContain('1 日に使える時間の答えは、「60分」です');
  });

  it('★ 案内した直す言い方 (「…を間違えた」) は、そのまま打つと、その質問へ戻る', () => {
    const base = at(6);
    for (const [key, name] of [['goal', '目標'], ['why', '理由'], ['due', '期限'], ['hours', '使える時間'], ['measure', '指標']] as const) {
      const back = say(base, `${name}を間違えた`);
      expect(back.state.answers[key], name).toBeUndefined();
      expect(back.text.startsWith(`「${name}」の質問に戻りました`), name).toBe(true);
    }
  });

  it('★ 「聞き取りの答えを見せて」は、ここまでの答えを並べる (まだ無ければ、そう言う)', () => {
    const base = at(4);
    const t = say(base, '聞き取りの答えを見せて');
    expect(t.state).toEqual(base);
    expect(t.text.startsWith('ここまでの答えは、次のとおりです (直すなら「目標を間違えた」のように、質問の名前で話してください)。\n・目標: 「売上を月100万円にする」\n・理由: 「家族との時間を増やす」\n・期限: 「2027-06-24」\n\n(4/6) ')).toBe(true);
    expect(say(at(1), '私の答えを教えて').text.startsWith(`まだ、答えを 1 つも受け取っていません。\n\n${asked(1)}`)).toBe(true);
    // 前の質問へ戻った後は、残っている答えの先頭の名前で案内する。
    const back = say(at(4), '目標を間違えた').state;
    expect(say(back, '聞き取りの答えを見せて').text.startsWith('ここまでの答えは、次のとおりです (直すなら「理由を間違えた」のように')).toBe(true);
  });

  it('★ 「わからない」と、問いの形の話は、1 度目は聞き返し、もう一度そのまま言えば答えになる (自由に答える質問だけ)', () => {
    const unsure = ['わからない', '分かりません', 'まだ決まっていない', '思いつかない', 'まだ決めてないです', '考え中', 'うーん、わからないな'];
    // 後ろの 5 つは、質問の説明を頼む形に似ているが、ほかの物の話 (質問そのものへの問いとは読まない)。
    const asks = ['これは必須ですか？', 'あとで変えられる？', '飛ばしてもいいですか', 'どれを選べばいいですか', '売上が伸びないのはどういうこと？', '提案書に何を書けばいい？', '値上げの例はある？', '値上げって、例えばどんなの？', 'あの人にもう一度言ってもらえる？'];
    for (const [i, key] of KEYS.entries()) {
      if (key === 'due' || key === 'hours') continue;
      const base = at(i + 1);
      for (const line of [...unsure, ...asks]) {
        const first = say(base, line);
        expect(first.state.answers, `${key}: ${line}`).toEqual(base.answers);
        expect(first.state.phase).toBe('interview');
        const head = unsure.includes(line) ? `${HELP[key]}${NOT_TAKEN}` : `いまの言葉は質問のように読めるので、まだ答えとして受け取っていません。${HELP[key]}`;
        expect(first.text.startsWith(`${head}\n\n${asked(i + 1)}`), `${key}: ${line}`).toBe(true);
        expect(first.text.endsWith(`\n${SAY_AGAIN}`), `${key}: ${line}`).toBe(true);
        // もう一度そのまま言えば、答えになる (だれも詰まらない)。
        expect(say(first.state, line).state.answers[key], `${key}: ${line}`).toBe(line);
        // 別の言葉なら、その言葉が答えになる。
        expect(say(first.state, '月の利益').state.answers[key]).toBe('月の利益');
      }
    }
  });

  it('★ 「障害って？」は、障害の答えにならず、タスクも作らない (直す前は、「「障害って？」への対処を 1 つ決める」ができていた)', () => {
    const base = at(6);
    const t = say(base, '障害って？');
    expect(t.state).toEqual(base);
    const planned = say(t.state, 'なし').state;
    expect(planned.phase).toBe('review');
    expect(planned.nodes.some((n) => n.title.includes('障害って'))).toBe(false);
  });

  it('期限と時間は、読めた日・時間だけを受け取る (問いの形でも、読めれば答え。読めなければ、今までどおり読める形を案内する)', () => {
    expect(say(at(3), '3月31日でいいですか？').state.answers.due).toBe('2027-03-31');
    expect(say(at(4), '1時間でいいですか？').state.answers.hours).toBe('60分');
    const due = say(at(3), 'わからない');
    expect(due.state).toEqual(at(3));
    expect(due.text.startsWith('期限を日付として読めませんでした。')).toBe(true);
    const hours = say(at(4), 'これは必須ですか？');
    expect(hours.state).toEqual(at(4));
    expect(hours.text.startsWith('時間として読めませんでした。')).toBe(true);
  });

  it('対照: 問いではない答えは、今までどおり 1 度で受け取る', () => {
    const answers: readonly (readonly [number, QuestionKey, readonly string[]])[] = [
      [1, 'goal', ['月の売上を 100 万円にする', '目標は売上100万円', '例の案件を受注する', '意味のある仕事を増やす', 'ヒントになる本を 3 冊読む', '質問に 1 日で答える体制を作る', 'どんなことでも相談できる人を見つける', '意味がわからない資料をなくす', 'もう一度お客さんに会いに行く', 'わからないことを聞ける相手を作る']],
      [2, 'why', ['理由は特にない', '家族と過ごす時間を増やせる', '理由はお金', '何を書けばいいか迷わない仕組みにしたい']],
      [5, 'measure', ['売上は上がったか？', 'やり直しが減ったか？', '月次の売上', '受注 5 件', '成功事例', '例えば月に 5 件の受注']],
      [6, 'blocker', ['時間がない', '例の取引先の返事が遅い', '何から始めればよいか分からない', '仕事の意味が分からない', '値上げの話を切り出せない']],
    ];
    for (const [n, key, lines] of answers) {
      for (const line of lines) expect(say(at(n), line).state.answers[key], line).toBe(line);
    }
  });

  it('計画を作った後は、変えない (「例を教えて」「どういう意味？」は、コーチが応えない)', () => {
    const plan = talk(null, [...SEED, '進めて']);
    for (const line of ['例を教えて', 'どういう意味？', '何を書けばいい？']) expect(coachTurn(plan, line, TODAY), line).toBeNull();
  });
});
