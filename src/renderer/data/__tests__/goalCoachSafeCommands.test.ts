/**
 * ゴールコーチ: **言ったことと違う物が変わらない** (2026-12-23)。
 *
 * 検査を固める途中 (同日) に実測で見つかった、重い読み違いを直した後の約束を留める。どれも「直す前は何が起きたか」を
 * 検査の題に書き、直す前の形へ戻すと落ちることを対照で確かめてある:
 * - 題に終了・やり直しの言葉が在るタスクを足しても、計画を捨てない。やり直し・終了は、それを言った発話だけを読む。
 * - 「○○を追加して」の題は「○○」。題の無い「追加:」はタスクを作らずに聞き返す。
 * - 番号は数の並びを丸ごと読む (先頭 3 桁で切って別のタスクを変えない)。
 * - 原因を聞いている途中でも、ほかの頼み (別のタスクの完了・振り返り・使い方) は原因として飲み込まない。
 * - 作り直しは、途中まで済ませた部品を割ったまま引き継ぐ。残るタスクの番号は変えない。
 *
 * ★ 直しを別の目で見直して (同日)、**読み方を広げすぎた所・狭めすぎた所**が見つかった。その境目も留めてある:
 *   原因の答えの中の数・「全体」「見直し」(原因として読む)、前に別の頼みが在る「…を追加」(足さない)、
 *   「もう1つ追加 ○○」(足す)、頼む形の「やり直しでお願いします」(やり直す)、「目標を消しといて」(終了)。
 * - 同じ番号が 2 つ在る・親が実在しない・親が輪になる保存値は読まない。
 * - 聞き取りが全部済んでいる控えは、計画を作る (同じ文を返し続けない)。
 *
 * 習慣の読み (やめる・周期) は `goalCoachChangeHabitB.test.ts` に在る。
 */
import { describe, expect, it } from 'vitest';
import { MAX_NODES, coachTurn, critique, dailyPlan, parseAddRequest, parseSplitCause, renderTree, sanitizeCoachState, withoutAsked, type CoachState, type CoachTurn, type GoalNode } from '../goalCoach';

const TODAY = '2026-12-23';

function say(state: CoachState | null, line: string): CoachTurn {
  const t = coachTurn(state, line, TODAY);
  if (t === null) throw new Error(`コーチが応答しませんでした: ${line}`);
  return t;
}
function stateOf(t: CoachTurn): CoachState {
  if (t.state === null) throw new Error('状態がありません');
  return t.state;
}
const INTERVIEW = ['目標を決めたい', '1', '月の売上を 100 万円にする', '家族を安心させたいから', '2027-03-31', '1時間', '月次売上が 100 万円を超えること', '営業の時間が取れない'];
/** 聞き取りの途中 (n 個目の発話まで)。 */
function upTo(n: number): CoachState {
  let state: CoachState | null = null;
  for (const line of INTERVIEW.slice(0, n)) state = say(state, line).state;
  if (state === null) throw new Error('状態がありません');
  return state;
}
/** 計画の確認中。 */
const reviewing = (): CoachState => upTo(INTERVIEW.length);
/** 計画が動いている。 */
const active = (): CoachState => stateOf(say(reviewing(), '進めて'));
function nodeOf(state: CoachState, id: number): GoalNode {
  const n = state.nodes.find((x) => x.id === id);
  if (n === undefined) throw new Error(`#${id} がありません`);
  return n;
}
const titles = (s: CoachState): string[] => s.nodes.filter((n) => n.kind === 'task').map((n) => n.title);

describe('タスクを足す言い方 (parseAddRequest)', () => {
  it('★ 「追加: ○○」は区切りの後ろが題。区切りは全角でも、前後に空白が在ってもよい', () => {
    for (const text of ['追加: 牛乳を買う', '追加：牛乳を買う', '追加:牛乳を買う', '追加 : 牛乳を買う', '追加:  牛乳を買う', '足して: 牛乳を買う', '加えて：牛乳を買う', 'タスクを追加: 牛乳を買う', 'これも追加: 牛乳を買う']) {
      expect(parseAddRequest(text), text).toEqual({ title: '牛乳を買う' });
    }
    // 題の中の区切りは題の一部 (最初の区切りで切る)
    expect(parseAddRequest('追加:A社 への返信: 見積もり')).toEqual({ title: 'A社 への返信: 見積もり' });
  });

  it('★ 区切りが無くても、発話の頭に在れば後ろが題', () => {
    for (const text of ['追加 牛乳を買う', '追加牛乳を買う', '加えて 牛乳を買う', '足して 牛乳を買う', 'タスクを追加 牛乳を買う', 'タスクに追加 牛乳を買う', 'タスクへ追加 牛乳を買う', 'タスク追加 牛乳を買う']) {
      expect(parseAddRequest(text), text).toEqual({ title: '牛乳を買う' });
    }
  });

  it('★ 追加の語の後ろに空白を挟めば、前に何が在っても後ろが題 (「もう1つ追加 ○○」・題が「し」で始まっても)', () => {
    for (const text of ['もう1つ追加 見積書を送る', 'タスクの追加 見積書を送る', '新しいタスクを追加 見積書を送る', 'タスクを1件追加 見積書を送る', 'やること追加 見積書を送る', 'これも追加\u3000見積書を送る', '追加\n見積書を送る']) {
      expect(parseAddRequest(text), JSON.stringify(text)).toEqual({ title: '見積書を送る' });
    }
    // 題が追加の語で終わっても、空白の後ろを丸ごと題にする (題の末尾の「追加する」を頼みの語として読まない)
    for (const [text, title] of [['追加 HPに新商品を追加する', 'HPに新商品を追加する'], ['追加 取引先リストにB社を追加', '取引先リストにB社を追加'], ['追加 商品ページの追加', '商品ページの追加'], ['タスク追加 A社を取引先に追加する', 'A社を取引先に追加する'], ['追加 資料に図を加えて', '資料に図を加えて'], ['もう1つ追加 HPに新商品を追加する', 'HPに新商品を追加する']] as const) {
      expect(parseAddRequest(text), text).toEqual({ title });
    }
    expect(parseAddRequest('あと追加 5件の入金済みチェック')).toEqual({ title: '5件の入金済みチェック' });
    expect(parseAddRequest('これも追加 #3 の完了報告を書く')).toEqual({ title: '#3 の完了報告を書く' });
    for (const title of ['しないことリストを作る', 'したいことを10個書く', 'するべきことを整理する', 'しなければならない連絡を済ませる']) {
      expect(parseAddRequest(`追加 ${title}`), title).toEqual({ title });
    }
    // 空白が無ければ、発話の頭に在る形だけ (前に言葉が在る「砂糖を加えてから…」は読まない)
    expect(parseAddRequest('追加見積書を送る')).toEqual({ title: '見積書を送る' });
    expect(parseAddRequest('これも追加見積書を送る')).toBeNull();
  });

  it('★ 「○○を追加して」は「○○」が題 (直す前は「して」という題のタスクを作っていた)', () => {
    for (const text of ['見積書のひな形を追加', '見積書のひな形を追加して', '見積書のひな形を追加する', '見積書のひな形を追加します', '見積書のひな形を追加したい', '見積書のひな形を追加してください', '見積書のひな形を追加して下さい', '見積書のひな形を追加してほしい', '見積書のひな形を追加して欲しい', '見積書のひな形を追加お願いします', '見積書のひな形を追加お願い', '見積書のひな形を 追加して。', '見積書のひな形を追加して！', '見積書のひな形を追加して.', '見積書のひな形を追加して．', '見積書のひな形を追加して!', ' 見積書のひな形を追加して', '見積書のひな形を追加 ']) {
      expect(parseAddRequest(text), text).toEqual({ title: '見積書のひな形' });
    }
    // 題の中の「を」は題の一部 (「を追加」の手前までが題)
    expect(parseAddRequest('資料を読むを追加して')).toEqual({ title: '資料を読む' });
    // 題の中の追加の語・「不足して」の中の「足して」では切らない (最後の追加の語の手前までが題)
    expect(parseAddRequest('追加の資料を追加して')).toEqual({ title: '追加の資料' });
    expect(parseAddRequest('不足している資料を追加')).toEqual({ title: '不足している資料' });
    expect(parseAddRequest('不足している資料')).toBeNull();
    expect(parseAddRequest('資料が不足して 進まない')).toBeNull();
    expect(parseAddRequest('不足して: 人手')).toBeNull();
    expect(parseAddRequest('足して: 人手')).toEqual({ title: '人手' }); // 針が的に当たる標本 (「不」が無ければ足す頼み)
    expect(parseAddRequest('A社に電話するを追加して')).toEqual({ title: 'A社に電話する' });
    // 後ろに言う形は「追加」だけ。「足して」「加えて」は計算の頼みと見分けられないので読まない (足すなら「追加: ○○」)
    for (const text of ['見積書のひな形を足して', '見積書のひな形を加えて', '見積書のひな形を足してください', '消費税の確認を加えて']) expect(parseAddRequest(text), text).toBeNull();
  });

  it('★ 前に別の頼みが在りうる「…を追加」は、足す頼みとして読まない (前の頼みごと題にしない)。計算の頼みも読まない', () => {
    for (const text of [
      // 句読点・# で区切った別の頼み
      '#5 完了。次に請求書送付を追加',
      '#4 完了、あと議事録を追加',
      '#4 できなかった。代わりに電話を追加',
      '#4 の優先度を上げて、メモを追加',
      '全体を見せて。あと「電話」を追加',
      '目標を消して、新しい目標を追加して',
      '終わった!メモを追加',
      '終わった！メモを追加',
      '今日は何?予定を追加',
      '今日は何？予定を追加',
      'A,Bを追加',
      '#5のメモを追加',
      // 空白でつないだ別の頼み (句読点も # も無い)
      '4 完了 請求書送付を追加',
      '4 できた 次は見積書を追加',
      '4 できなかった 代わりに電話を追加',
      '今日の予定を見せて あと電話を追加',
      '電話\nメモを追加',
      '電話\u3000メモを追加',
      // 計算・指示語・数だけ
      '1000に80を足して',
      '売上に消費税を加えて',
      '10と20を足して',
      '500円を足して',
      '消費税10%を加えて',
      '売上と経費を足して',
      'それを足して',
      'これを追加',
      'それを追加して',
      'あれを追加',
      '80を追加',
      '1.5 を追加',
      // 題の候補が「を」で終わらない
      'あと1件追加',
      'これも追加',
      '請求書送付に追加',
    ]) {
      expect(parseAddRequest(text), JSON.stringify(text)).toBeNull();
    }
    // 針が的に当たる標本: 1 つの句なら題になる
    expect(parseAddRequest('請求書送付を追加')).toEqual({ title: '請求書送付' });
    expect(parseAddRequest('消費税の確認を追加')).toEqual({ title: '消費税の確認' });
    expect(parseAddRequest('それの確認を追加')).toEqual({ title: 'それの確認' });
    expect(parseAddRequest('80件の確認を追加')).toEqual({ title: '80件の確認' });
  });
  it('★ 題が無い頼みは「題なし」と読む (直す前は「追加:」が「:」という題のタスクを作っていた)', () => {
    for (const text of ['追加', '追加:', '追加: ', '追加：', '追加:\u3000', '追加: \u200b', '追加: 。', '追加::', '足して', '加えて:', 'タスクを追加', 'タスクを追加して', 'タスクを追加してください', 'タスク を追加して', '今日のタスクを追加', '新しいタスクを追加して', 'やることを追加', '新しいやることを追加', '今日やることを追加', '次のタスクを追加', '新規タスクを追加', 'サブタスクを追加', 'タスク を 追加', 'タスクを追加 ', 'タスクに追加', 'タスクへ追加', 'タスクの追加', 'タスク追加', '追加 して', '追加して', '追加する', '追加します', '追加したい', '追加してください', '追加して下さい', '追加してほしい', '追加お願いします', '追加をお願い', '追加の', '追加。']) {
      expect(parseAddRequest(text), JSON.stringify(text)).toBe('blank');
    }
  });

  it('★ 足す頼みでない文は読まない (直す前は「砂糖を加えてから混ぜる」が「から混ぜる」という題のタスクを作っていた)', () => {
    for (const text of ['砂糖を加えてから混ぜる', '売上に追加の費用が出た', '追加しすぎたのでやり直し', '追加したタスクを見せて', '追加するか迷っている', '追加しないで', '追加しますか', '今日の予定', '#3 完了', '事業を追加した話', '']) {
      expect(parseAddRequest(text), JSON.stringify(text)).toBeNull();
    }
  });

  it('題は上限の長さで切る (前後の空白は落とす)', () => {
    const long = 'あ'.repeat(400);
    const got = parseAddRequest(`追加: ${long}`);
    expect(got).not.toBe('blank');
    expect(got).not.toBeNull();
    expect((got as { title: string }).title).toBe(`${'あ'.repeat(159)}…`); // 160 字 (切ったことは「…」で言う)
    expect(parseAddRequest('追加:   牛乳を買う   ')).toEqual({ title: '牛乳を買う' });
  });
});

describe('題に終了・やり直しの言葉が在るタスクを足しても、計画を捨てない', () => {
  it('★ 「追加: やり直しの手順を書く」はタスクを足す (直す前は計画ごと最初からやり直していた)', () => {
    const s = active();
    for (const [text, title] of [
      ['追加: やり直しの手順を書く', 'やり直しの手順を書く'],
      ['追加: 古い目標を消す', '古い目標を消す'],
      ['追加: コーチをやめる日を決める', 'コーチをやめる日を決める'],
      ['追加: コーチをやり直す手順', 'コーチをやり直す手順'],
      ['追加: コーチをリセットする前の控え', 'コーチをリセットする前の控え'],
      ['やり直しの手順を追加して', 'やり直しの手順'],
      ['追加 やり直し', 'やり直し'],
    ] as const) {
      const t = say(s, text);
      const next = stateOf(t);
      expect(next.phase, text).toBe('active');
      expect(next.nodes.length, text).toBe(s.nodes.length + 1);
      expect(nodeOf(next, s.nextId).title, text).toBe(title);
      expect(next.nodes.slice(0, s.nodes.length), text).toEqual(s.nodes);
      expect(t.text.startsWith(`#${s.nextId} 「${title}」を追加しました`), text).toBe(true);
    }
  });

  it('★ 題の無い「追加:」は足さずに聞き返す (計画は変えない)', () => {
    const s = active();
    for (const text of ['追加:', '追加', 'タスクを追加して', '追加: \u200b']) {
      expect(say(s, text), JSON.stringify(text)).toEqual({
        state: s,
        text: '足すタスクの名前が読めませんでした。「追加: 見積書を送る」のように、追加: の後ろに名前を書いてください。',
        suggestions: ['今日の予定', '全体を見せて'],
        relatedServices: say(s, '今日の予定').relatedServices,
      });
    }
  });

  it('「○○を追加して」の題でタスクを足す (「して」という題にしない)', () => {
    const s = active();
    const next = stateOf(say(s, '見積書のひな形を追加して'));
    expect(titles(next)).toContain('見積書のひな形');
    expect(titles(next)).not.toContain('して');
    expect(titles(stateOf(say(s, '追加: して')))).toContain('して'); // 針が的に当たる標本 (「して」という題そのものは足せる)
  });

  it('★ 前に別の頼みが在る発話は、その頼みとして読む (直す前と同じ: 完了・できなかった・優先度・終了・予定)', () => {
    const s = active();
    for (const text of ['#5 完了。次に請求書送付を追加', '5 完了 請求書送付を追加']) {
      const done = stateOf(say(s, text));
      expect(nodeOf(done, 5).done, text).toBe(true);
      expect(done.nodes.length, text).toBe(s.nodes.length);
    }
    for (const text of ['#4 できなかった。代わりに電話を追加', '4 できなかった 代わりに電話を追加']) {
      const failed = stateOf(say(s, text));
      expect(failed.splitFor, text).toBe(4);
      expect(failed.nodes, text).toEqual(s.nodes);
    }
    const raised = stateOf(say(s, '#4 の優先度を上げて、メモを追加'));
    expect(nodeOf(raised, 4).priority).toBe(1);
    expect(raised.nodes.length).toBe(s.nodes.length);
    expect(say(s, '今日の予定を見せて あと電話を追加').text.startsWith(`📅 ${TODAY} の予定`)).toBe(true);
    // 終了と足す頼みを一緒に言われたら、どちらも行わずに合言葉を返す (2026-12-24 まで、ここで計画が消えていた)
    for (const text of ['目標を消して、新しい目標を追加して', '目標を消して新しい目標を追加']) {
      const t = say(s, text);
      expect(withoutAsked(stateOf(t)), text).toEqual(s);
      expect(t.text, text).toContain('終了するなら「コーチを終了」とだけ話してください。');
    }
    // 計算の頼みはコーチが飲まない
    for (const text of ['1000に80を足して', '売上に消費税を加えて', 'それを足して', '10と20を足して', '500円を足して', '消費税10%を加えて']) expect(coachTurn(s, text, TODAY), text).toBeNull();
    // 呼び名だけの頼みは聞き返す (「今日のタスク」「次のタスク」という題のタスクを作らない)
    for (const text of ['今日のタスクを追加', '今日やることを追加', '次のタスクを追加', '新規タスクを追加']) {
      const t = say(s, text);
      expect(t.text, text).toBe('足すタスクの名前が読めませんでした。「追加: 見積書を送る」のように、追加: の後ろに名前を書いてください。');
      expect(t.state, text).toEqual(s);
    }
  });
  it('★ 題の中の数字と「済」「完了」で、別のタスクを完了にしない (足す頼みとして読む)', () => {
    const s = active();
    for (const [text, title] of [['あと追加 5件の入金済みチェック', '5件の入金済みチェック'], ['これも追加 #3 の完了報告を書く', '#3 の完了報告を書く'], ['追加 しないことリストを作る', 'しないことリストを作る'], ['追加 HPに新商品を追加する', 'HPに新商品を追加する']] as const) {
      const next = stateOf(say(s, text));
      expect(nodeOf(next, s.nextId).title, text).toBe(title);
      expect(next.nodes.slice(0, s.nodes.length), text).toEqual(s.nodes);
    }
  });

  it('★ 題は読めないが足す頼みの形で言い終わる発話は、題を聞き返す (題の中の数・「済」「できなかった」「毎日やる」で、言っていないタスクを変えない)', () => {
    const s = active();
    const ask = '足すタスクの名前が読めませんでした。「追加: 見積書を送る」のように、追加: の後ろに名前を書いてください。';
    for (const text of [
      '#5の後に決済の確認を追加して',
      '#9 の前に返済計画の作成を追加して',
      '10日までに決済の確認を追加しておいて',
      '19日の支払い済みチェックを追加しといて',
      '請求書 5 通の送付と入金済みの確認を追加して',
      '#7 の後に毎日やる体操を追加して',
      '#6 の前に優先度を上げてもらう交渉を追加して',
      '昨日できなかった電話を追加してね',
      '時間がなくて終わらなかった分を追加しておいて',
      '大きすぎて終わらなかった資料を小分けにして追加して。',
      '見積書を追加したいです',
      '見積書送付を追加します。よろしく',
      '見積書 送付を追加する',
      '見積書送付の追加をお願いします',
      '見積書を送るを追加でお願いします',
      'A社、B社への連絡を追加して',
    ]) {
      const t = say(s, text);
      expect(t.text, text).toBe(ask);
      expect(t, text).toEqual(say(s, '追加:')); // 題の無い「追加:」と同じ返事 (文・ボタン・関連の画面)
    }
    expect(say(s, '追加:').suggestions).toEqual(['今日の予定', '全体を見せて']);
    // 「足して」「加えて」の後ろの頼む言葉では聞き返さない (計算の頼みはコーチが飲まない)
    for (const text of ['売上に消費税を加えてお願いします', '1000に80を足してしておいて']) expect(coachTurn(s, text, TODAY), text).toBeNull();
    // 原因を聞いている途中も同じ (原因の言葉・「キャンセル」が題に在っても、割らない・問いを取り消さない)
    const pending = stateOf(say(s, '#5 できなかった'));
    for (const text of ['忙しい日の段取りを追加しておいて', 'キャンセルの連絡を追加しておいて', '時間が足りず終わらなかった分を追加しといて']) {
      const t = say(pending, text);
      expect(t.text, text).toBe(ask);
      expect(t.state, text).toEqual(withoutAsked(pending));
    }
    // 針が的に当たる標本: 頼む言い終わりが無ければ、今までどおり後ろの読みへ渡す
    expect(nodeOf(stateOf(say(s, '#5 完了。次に請求書送付を追加')), 5).done).toBe(true);
    expect(nodeOf(stateOf(say(s, '追加した #5 完了')), 5).done).toBe(true);
    expect(nodeOf(stateOf(say(s, '#5 完了。追加するか迷っている')), 5).done).toBe(true);
    expect(nodeOf(stateOf(say(s, '#5 完了。追加しますか')), 5).done).toBe(true);
    expect(nodeOf(stateOf(say(s, '#5 完了。足して')), 5).done).toBe(true);
  });

  it('★ 足す言葉の後ろに字が続くのに題を読めない発話は、後ろの読みが計画を書き換えるなら、書き換えずに題を聞き返す', () => {
    const s = active();
    const ask = say(s, '追加:');
    // 頼む言い終わりの一覧に無い形 (「…を追加で」「…を追加よろしく」「…の追加、お願いします」「…を追加しよう」) と、
    // 「足して」「加えて」の後ろに字が続く形。直す前は題の中の数・「できなかった」で、言っていないタスクを完了・分割にしていた。
    for (const text of [
      '5日までに返済を追加で',
      '5日までに返済の追加、お願いします',
      '5日までに返済を追加よろしく',
      '5日までに返済を追加しよう',
      '5日までに返済を追加しましょう',
      '5日までに返済を追加するね',
      '5日までに返済を追加ね',
      '5日までに返済を追加できますか',
      '5日までに返済を追加願います',
      'あと追加で5日までに返済',
      'ついでに追加、5日までに返済',
      '10日の決済確認も追加で',
      '請求書19通の送付済みチェックを追加で。',
      '昨日できなかった電話も追加で',
      '時間がなくて終わらなかった分も追加で',
      '大きすぎて終わらなかった資料の分割を追加しよう',
      '#9 の前に優先度を上げる交渉を追加よろしく',
      '5日までに返済を足しておいて',
      '5日までに返済を足してください',
      '5日までに返済を足してほしい',
      '5日までに返済も足してね',
      '5日までに返済を足して。',
      '10日の決済確認を加えておいて',
      '10日の決済確認を加えてください',
      '昨日できなかった電話を足してください',
      '時間がなくて終わらなかった分を足しておいて',
      '#9 の前に優先度を上げる交渉を足しておいて',
      '返済額に5万円を足してください',
      '追加したい。5日までの返済を足して',
      // 足す言葉が 2 つ: 最初が足す頼みでない言及でも、後ろの足す頼みを同じ規則で見る
      'さっき追加したタスクとは別に、5日までに返済も追加で',
      '昨日追加した分に加えて、10日の決済確認も追加よろしく',
      '先週追加された仕事の続きで、昨日できなかった電話も追加で',
      '追加したばかりで悪いけど、時間がなくて終わらなかった資料作りを足しておいて',
      'さっき追加しましたが、#9 の優先度を上げる交渉も追加で',
      '追加した #5 完了。メモに加えておいた',
    ]) {
      expect(say(s, text), text).toEqual(ask);
    }
    // 原因を聞いている途中も同じ (割らない・問いを取り消さない)
    const pending = stateOf(say(s, '#5 できなかった'));
    for (const text of ['忙しい日の段取りを追加で', '始め方の手順を追加しよう', 'キャンセルの連絡を追加で', '忙しい日の段取りを足しておいて', 'キャンセルの連絡を加えておいて', 'さっき追加した件とは別に、キャンセルの連絡も追加で']) {
      const t = say(pending, text);
      expect(t.text, text).toBe(ask.text);
      expect(t.state, text).toEqual(withoutAsked(pending));
    }
    // 完了を取り消さない
    const done = stateOf(say(stateOf(say(s, '#4 完了')), '#5 完了'));
    for (const text of ['4月の完了の取り消し手順を追加で', '完了を取り消す手順 4 つを足しておいて']) {
      const t = say(done, text);
      expect(t.text, text).toBe(ask.text);
      expect(t.state, text).toEqual(done);
    }
    // 対照 1: 後ろの読みが計画を書き換えない返事は、そのまま返す (計算の頼みはコーチが飲まない・表示はそのまま出す)
    for (const text of ['1000に80を足してください', '売上に消費税を加えてお願いします', '砂糖を加えてから混ぜる', '売上に追加の費用が出た']) expect(coachTurn(s, text, TODAY), text).toBeNull();
    expect(say(s, 'それと追加で今日の予定を見せて').state).toEqual(s);
    expect(say(s, 'それと追加で今日の予定を見せて').text).not.toBe(ask.text);
    // 対照 2: 足す言葉の後ろに字が無い発話と、足す頼みでない続き (した・しすぎ・しない・するか・しますか・された) は、今までどおり後ろの読みへ渡す
    for (const text of [
      '#5 完了。次に請求書送付を追加',
      '#5 完了。足して',
      '追加した #5 完了',
      '#5 完了。追加しすぎた',
      '#5 完了。追加しない',
      '#5 完了。追加するか迷っている',
      '#5 完了。追加しますか',
      '仕事を追加されたけど #5 完了',
      '#5 完了。見積書も追加しました',
      '資料を追加しまして、#5 完了です',
      '追加した件は追加しないことにして #5 完了', // 足す言葉が 2 つとも足す頼みでない続き
      'さっき追加した #5 完了。次に請求書送付を追加', // 2 つ目の足す言葉の後ろに字が無い
    ]) {
      expect(nodeOf(stateOf(say(s, text)), 5).done, text).toBe(true);
    }
    expect(stateOf(say(pending, '急ぎの案件を追加されて時間がなかった')).nodes.length, '原因の答え').toBeGreaterThan(pending.nodes.length);
    expect(stateOf(say(pending, '時間がないのに上司が仕事を追加しました')).nodes.length, '原因の答え (丁寧な形)').toBeGreaterThan(pending.nodes.length);
    // 対照 3: 「不足して」は足す言葉ではない
    expect(nodeOf(stateOf(say(s, '人手が不足しているが #5 完了')), 5).done).toBe(true);
  });

  it('足す頼みでない文は、タスクを足さない (コーチは応えず、ほかの係へ渡す)', () => {
    const s = active();
    for (const text of ['砂糖を加えてから混ぜる', '売上に追加の費用が出た', '追加したタスクを見せてほしい']) expect(coachTurn(s, text, TODAY), text).toBeNull();
  });

  it('計画の確認中・聞き取り中は、足す言い方でタスクを足さない (足せるのは計画が動いてから)。名乗った足す頼みの題の中の終了・やり直しの言葉では、計画も聞き取りも捨てない', () => {
    const r = reviewing();
    const waiting = '計画の確認中です。「進めて」で確定、「見直して」で疑う点の再確認、「やり直し」で最初からになります。';
    for (const text of ['追加: 牛乳を買う', '追加: やり直しの手順を書く', '追加: コーチをやめる日を決める', '追加: 古い目標を消す', '追加: コーチをやり直す手順', '追加 やり直し', '追加: やり直し']) {
      const t = say(r, text);
      expect(withoutAsked(stateOf(t)), text).toEqual(r);
      expect(t.text, text).toBe(waiting);
    }
    // 聞き取り中: 質問の答えとして受け取る (終了・やり直しにしない)
    const asked = upTo(2);
    for (const text of ['追加: コーチをやめる日を決める', '追加: やり直し', '追加: 古い目標を消す']) {
      const next = stateOf(say(asked, text));
      expect(next.phase, text).toBe('interview');
      expect(next.answers.goal, text).toBe(text);
    }
    // 立場の問い: 立場として読めないので聞き直す (状態は変えない)
    const persona = upTo(1);
    expect(persona.phase).toBe('persona');
    const again = say(persona, '追加: コーチをやめる日を決める');
    expect(again.state).toEqual(persona);
    expect(again.text.startsWith('読み取れませんでした。')).toBe(true);
    // 針が的に当たる標本: 足す言い方でなければ、どの段階でも終了・やり直しを読む
    expect(say(r, 'コーチをやめる').state).toBeNull();
    expect(stateOf(say(r, 'コーチをやり直す')).phase).toBe('persona');
    expect(say(asked, 'コーチをやめる').state).toBeNull();
    expect(say(persona, 'コーチをやめる').state).toBeNull();
    expect(stateOf(say(asked, 'やり直し')).phase).toBe('persona');
    // 後ろに言う形 (名乗っていない) でも、終了を言い切っていない話では消さない (2026-12-24 まで、ここで計画が消えていた)
    for (const text of ['コーチをやめる日を追加して', 'コーチをやめる、あと1件追加']) expect(withoutAsked(stateOf(say(r, text))), text).toEqual(r);
    expect(titles(stateOf(say(active(), 'コーチをやめる日を追加して')))).toContain('コーチをやめる日');
    for (const text of ['コーチをやめるので足して', 'コーチをやめる、あと1件追加']) expect(withoutAsked(stateOf(say(active(), text))), text).toEqual(active());
    // やり直しも、それだけを言ったときだけ
    expect(withoutAsked(stateOf(say(r, '追加しすぎたのでやり直し')))).toEqual(r);
    // 呼び名だけの足す頼みは名乗った形: 呼び名の中の終了の言葉で計画を捨てずに、題を聞き返す
    const a = active();
    expect(say(a, 'コーチ終了タスクを追加').state).toEqual(a);
    expect(say(a, 'コーチ終了タスクを追加').text.startsWith('足すタスクの名前が読めませんでした。')).toBe(true);
  });
});

describe('やり直し・終了は、それを言った発話だけを読む', () => {
  it('★ 文の途中の「やり直し」では計画を捨てない (直す前は「#5 はやり直しになったので できなかった」で計画ごと消えた)', () => {
    const s = active();
    const failed = say(s, '#5 はやり直しになったので できなかった');
    expect(stateOf(failed).phase).toBe('active');
    expect(stateOf(failed).nodes).toEqual(s.nodes);
    expect(stateOf(failed).splitFor).toBe(5);
    for (const text of ['#4 完了。やり直しは無かった', 'やり直しが多いので見直して', '資料のやり直しが出た。今日の予定']) {
      const t = say(s, text);
      expect(stateOf(t).phase, text).toBe('active');
      expect(stateOf(t).nodes.length, text).toBe(s.nodes.length);
    }
  });

  it('★ 聞き取りの答えに「やり直し」「目標を消化」が在っても、答えとして受け取る (直す前は聞き取りが最初へ戻り、後者は計画ごと消えた)', () => {
    const asked = upTo(2); // 立場まで答えた (次は目標)
    const goal = say(asked, 'ミスによるやり直しを減らす');
    expect(stateOf(goal).answers.goal).toBe('ミスによるやり直しを減らす');
    expect(stateOf(goal).persona).toBe(asked.persona);
    const digest = say(asked, '毎月の目標を消化する');
    expect(stateOf(digest).answers.goal).toBe('毎月の目標を消化する');
  });

  /** やり直しの合言葉を返しただけで、答えも計画も変えていない。 */
  function redoAsked(from: CoachState, text: string): void {
    const t = say(from, text);
    expect(withoutAsked(stateOf(t)), text).toEqual(from);
    expect(t.text, text).toContain('やり直すなら「やり直し」とだけ話してください。');
    expect(t.suggestions, text).toContain('やり直し');
  }

  it('★ やり直しは、それだけを言った発話なら、どの段階でも行う (言い方の違い・文末の記号)', () => {
    for (const text of [
      'やり直し', 'やり直しお願いします', 'やり直しお願い',
      // 語尾 (で・に・を + 頼む言葉)
      'やり直しで', 'やり直しでお願いします', 'やり直しをお願いします', 'やり直しにして', 'やり直しにしてください', 'やり直しする', 'やり直しします',
      // 前置き (読点や空白を挟んでもよい)
      '最初からやり直し', '初めからやり直します', '最初から やり直し', '1からやり直し', '１からやり直し', 'ゼロからやり直してください', 'コーチをやり直し', 'コーチをやり直して', 'コーチをやり直す', 'コーチをやり直してもらえますか？',
      'ごめん、やり直し', 'すみません やり直し', 'はい、やり直しで', 'うん、やり直し', 'OK、やり直しで',
      // やり直しと語尾の間の空白・読点、案内の文のかぎ括弧
      'やり直し お願いします', 'やり直し、お願いします', 'やり直し,お願い', 'やり直し。お願いします', '「やり直し」', '『やり直し』', ' 「やり直し」。',
      'やり直し。', 'やり直し！', ' やり直し ',
    ]) {
      for (const from of [active(), reviewing(), upTo(4)]) {
        const t = say(from, text);
        expect(stateOf(t).phase, text).toBe('persona');
        expect([stateOf(t).nodes, stateOf(t).answers], text).toEqual([[], {}]);
      }
    }
  });

  it('★ 進行中・聞き取り中は、「やり直したい」「もう一度やり直します」では消さずに、合言葉を返す (タスクや作文のやり直しとも読める。2026-12-24 まで、ここで計画が消えていた)', () => {
    for (const text of [
      'やり直したい', 'やり直して', 'やり直します', 'やり直してください', 'やり直してほしい', 'やり直しです', 'やり直したいです', 'やり直しましょう', 'やり直しにしよう', 'やり直しといて', '了解、やり直します',
      '全部やり直し', 'もう一度やり直し', 'もう一回やり直し', 'もう1回やり直し', 'もう1度やり直し', 'やっぱりやり直したい', 'はじめからやり直したい', '一からやり直したい', 'ごめん,全部やり直し', 'やっぱり最初からやり直したい',
      '計画をやり直したい', '目標をやり直して', '聞き取りをやり直したい', '全体をやり直したい', 'この計画はやり直し', 'この計画、やり直しで', '計画のやり直しをお願いします', 'コーチをやり直したいです',
      // 動詞の形
      'やり直す', 'やり直そう', 'もう一度やり直す', 'もう一回やり直そう', '一からやり直す', '全部やり直そう。', '目標をやり直す',
    ]) {
      redoAsked(active(), text);
      redoAsked(upTo(2), text); // 質問の答えとしても保存しない
    }
    // 何をやり直すか言わない問い・感想は、進行中はコーチが取らない (AI の文の話かもしれない)。聞き取り中は、問いなら案内し、ほかは答えとして受け取る
    for (const text of ['やり直せる？', 'やり直しできる？']) {
      expect(coachTurn(active(), text, TODAY), text).toBeNull();
      redoAsked(upTo(2), text);
    }
    for (const text of ['最初からやり直しは嫌', 'やり直しは嫌だ', 'やり直さない', 'やり直しでいいか迷う', 'やり直すか迷う']) {
      expect(coachTurn(active(), text, TODAY), text).toBeNull();
      expect(stateOf(say(upTo(2), text)).answers.goal, text).toBe(text);
    }
  });

  it('★ 計画の確認中は、「直すなら「やり直し」」と案内しているので、「やり直したい」「計画をやり直して」も受ける。条件・一部だけ・後での話は、合言葉を返す', () => {
    const r = reviewing();
    for (const text of [
      'やり直したい', 'やり直して', 'やり直します', 'やり直してください', 'やり直して下さい', 'やり直してほしい', 'やり直して欲しい', 'やり直したいです', 'やり直しましょう', 'やり直しにしよう', 'やり直しといて', '了解、やり直します', 'やり直してもらえますか？',
      '全部やり直し', 'もう一度やり直し', 'もう1回やり直し', 'やっぱりやり直したい', '一からやり直したい', '計画をやり直したい', '目標をやり直して', '計画のやり直しをお願いします', 'コーチをやり直したいです', 'はい、やり直しましょう',
    ]) {
      const t = say(r, text);
      expect(stateOf(t).phase, text).toBe('persona');
      expect(t.text.startsWith('最初からやり直します。'), text).toBe(true);
    }
    for (const text of [
      '進めないで、やり直し', '進めずにやり直したい', 'このまま進めるのはやめてやり直したい', 'そのやり直し', '間違えたのでやり直し', '進めないでやり直してください。', '時間だけやり直したい', '答えを1つ間違えたのでやり直したいです', '最後のタスクだけやり直して',
      'やり直す', '進めて、だめならやり直します', 'あとでやり直します', '来月やり直します', 'この計画で生活をやり直します', '人生をやり直したい',
      'やり直しで進めて', 'やり直しでOK', '進めるよりやり直しかな', 'やり直しの手順は？',
    ]) redoAsked(r, text);
    // やり直さない話は、いまの計画でよいという話 (やり直し方を説明しない)
    for (const text of ['やり直しはいらない', 'やり直しは不要です', 'やり直しはしません', 'やり直さなくて大丈夫です', 'やり直しはしないで進めて', 'はい、やり直すのは無しで']) {
      const t = say(r, text);
      expect([withoutAsked(stateOf(t)), t.text.includes('まだやり直していません'), t.text.includes('「進めて」')], text).toEqual([r, false, true]);
    }
    // 足す言葉で始まる発話は、名乗った足す頼みとして読む (確認中はまだ足せないので、確認中の案内を返す)
    for (const text of ['追加はいらない。やり直し', '追加はいいので、やり直しでお願いします', '追加の質問はいらない。コーチを終了して', 'タスクの追加はいいから、目標を消して']) {
      const t = say(r, text);
      expect(withoutAsked(stateOf(t)), text).toEqual(r);
      // 一緒に言った終了の話は、まだだと言う
      expect(t.text, text).toBe(`計画の確認中です。「進めて」で確定、「見直して」で疑う点の再確認、「やり直し」で最初からになります。${text.includes('コーチを終了') ? '\n\n(コーチの終了の話は、まだ何もしていません。終了するなら「コーチを終了」とだけ話してください)' : ''}`);
    }
    // 「進めて」と言い切った後の、もしもの話では、確定する
    for (const text of ['進めて', 'はい', 'OK', '追加はいらない。進めて', 'やり直しはいらない。進めて', 'やり直しは無しで OK', '進めてください。合わなければやり直します']) expect(stateOf(say(r, text)).phase, text).toBe('active');
  });

  it('★ ほかの物のやり直し・過ぎた話は、コーチの話と読まない', () => {
    const s = active();
    for (const text of ['やり直しの手順', 'そのやり直し', 'やり直しになった', 'やり直しを減らす', 'やり直しにくい', 'ミスのやり直し', 'やっぱりそのやり直し', 'やり直してよかった', '間違えたのでやり直し', '一からやり直す気持ちで頑張ります！', '見積書を最初から作り直したい', '企画書を一から作り直しました', '事業計画書を作り直したい', '漢字の宿題ぜんぶやり直しって言われた']) {
      expect(coachTurn(s, text, TODAY), text).toBeNull();
    }
    const goal = stateOf(say(upTo(2), '人生をやり直したい'));
    expect([goal.phase, goal.answers.goal]).toEqual(['interview', '人生をやり直したい']);
  });

  it('★ 終了は、それだけを言ったときに行う。「目標を消化」は終了の話ではない', () => {
    const s = active();
    for (const text of ['コーチをやめる', 'コーチ終了', 'コーチを終了して', '目標を消す', '目標を消して', '目標を消します', '目標を消去して']) {
      for (const from of [s, reviewing(), upTo(2), upTo(1)]) expect(say(from, text).state, text).toBeNull();
    }
    // リセット (やり直しとも読める)・「消したい」「消そう」は、合言葉を返す (2026-12-24 まで、ここで計画が消えていた)
    for (const text of ['コーチをリセット', '目標を消したい', '目標を消そう', '目標を消しといて', '目標を消しちゃって', '目標を消しましょう', '目標を消せ']) {
      for (const from of [s, upTo(2)]) {
        const t = say(from, text);
        expect(withoutAsked(stateOf(t)), text).toEqual(from);
        expect(t.text, text).toContain('終了するなら「コーチを終了」とだけ話してください。');
      }
    }
    // 「消」で始まる別の語は終了ではない
    for (const text of ['目標を消化する', '目標を消費した', '目標を消耗させない', '目標を消極的に考える']) expect(coachTurn(s, text, TODAY), text).toBeNull();
  });
});

describe('番号は数の並びを丸ごと読む', () => {
  /** #123 が在る計画 (手で番号を振り直す)。 */
  function with123(): CoachState {
    const s = active();
    return { ...s, nodes: s.nodes.map((n) => (n.id === 5 ? { ...n, id: 123 } : n)), nextId: 124 };
  }

  it('★ 「#1234 完了」は #123 を完了にしない (直す前は先頭 3 桁で切っていた)', () => {
    const s = with123();
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(s)))).toEqual(s);
    for (const text of ['#1234 完了', '1234 完了', '#12345 完了', '＃１２３４ 完了']) {
      const t = say(s, text);
      expect(t.state, text).toEqual(s);
      expect(t.text, text).toMatch(/^#\d+ というタスクは見当たりません。/u);
      expect(t.text, text).not.toContain('#123 「');
    }
    expect(say(s, '#123 完了').text).toContain('#123 「'); // 針が的に当たる標本 (直す前は上の 4 つがこの返事だった)
    expect(say(s, '#1234 完了').text).toBe('#1234 というタスクは見当たりません。「全体を見せて」で番号を確かめてください。');
    // 針が的に当たる標本: 番号が合えば完了になる
    expect(nodeOf(stateOf(say(s, '#123 完了')), 123).done).toBe(true);
    expect(nodeOf(stateOf(say(s, '123 完了')), 123).done).toBe(true);
  });

  it('★ できなかった・取り消し・優先度・習慣も、同じ読み方で別のタスクを変えない', () => {
    const s = with123();
    for (const text of ['#1234 できなかった', '#1234 取り消し', '#1234 優先度を上げて', '#1234 習慣にする', '#1234 習慣をやめる', '1234 の完了を取り消して']) {
      const t = say(s, text);
      expect(t.state, text).toEqual(s);
      expect(t.text, text).toBe('#1234 というタスクは見当たりません。「全体を見せて」で番号を確かめてください。');
    }
  });

  it('★ 4 桁以上の番号のタスクも名指しできる (直す前は 3 桁までしか読めなかった)', () => {
    const s = active();
    const big: CoachState = { ...s, nodes: s.nodes.map((n) => (n.id === 5 ? { ...n, id: 1234 } : n)), nextId: 1235 };
    expect(nodeOf(stateOf(say(big, '#1234 完了')), 1234).done).toBe(true);
    expect(nodeOf(stateOf(say(big, '1234 完了')), 1234).done).toBe(true);
    expect(nodeOf(stateOf(say(big, '#1234 優先度を上げて')), 1234).priority).toBe(1);
  });

  it('★ 桁の多い番号も切らずに読み、「見当たりません」と答える (読めない番号として捨てて、別のタスクを割らない)', () => {
    const s = active();
    const missing = '#1234567890 というタスクは見当たりません。「全体を見せて」で番号を確かめてください。';
    for (const text of ['#1234567890 完了', '1234567890 完了', '#1234567890 できなかった', '#1234567890 は大きすぎてできなかった', '#1234567890 優先度を上げて', '#1234567890 習慣にする', '#1234567890 取り消し']) {
      const t = say(s, text);
      expect(t.text, text).toBe(missing);
      expect(t.state, text).toEqual(s);
    }
    // 針が的に当たる標本: # の無い「できなかった」は、今日の予定の先頭のタスクの原因を聞く (番号を捨てると、上の発話がこうなる)
    expect(stateOf(say(s, 'できなかった')).splitFor).toBe(4);
    // # の付いた番号は、前に別の数が在っても読む
    expect(nodeOf(stateOf(say(s, '12/23 の #4 完了')), 4).done).toBe(true);
  });
});

describe('原因を聞いている途中でも、ほかの頼みを原因として飲み込まない', () => {
  /** #4 の原因を聞いている途中。 */
  function asking(): CoachState {
    const t = say(active(), '#4 できなかった');
    const s = stateOf(t);
    if (s.splitFor !== 4) throw new Error('原因を聞いていません');
    return s;
  }

  it('★ 別のタスクを # で名指しした完了の報告は、そのタスクを完了にする (直す前は #7 を完了にせず、保留中の #4 を割っていた)', () => {
    const s = asking();
    const done7 = stateOf(say(s, '#7 は時間がかかったけど完了'));
    expect(nodeOf(done7, 7).done).toBe(true);
    expect(done7.nodes.length).toBe(s.nodes.length); // 割っていない
    expect(done7.splitFor).toBe(4); // 保留は残る
    const done5 = stateOf(say(s, '#5 完了。大きい山は越えた'));
    expect(nodeOf(done5, 5).done).toBe(true);
    expect(done5.nodes.length).toBe(s.nodes.length);
    // 全角の ＃ でも同じ
    expect(nodeOf(stateOf(say(s, '＃７ は時間がかかったけど完了')), 7).done).toBe(true);
  });
  it('★ コーチの使い方を聞く発話は、原因として読まない (「分からない」を原因と読んで割らない)', () => {
    const s = asking();
    for (const text of ['コーチの使い方が分からない', 'コーチって何から始めるの', 'コーチのヘルプ。忙しいので短く']) {
      const t = say(s, text);
      expect(stateOf(t).nodes, text).toEqual(s.nodes);
      expect(stateOf(t).splitFor, text).toBe(4);
      expect(t.text.startsWith('使える言い方:'), `${text} → ${t.text.slice(0, 30)}`).toBe(true);
    }
    // 針が的に当たる標本: 使い方の言い方でなければ、同じ言葉は原因として読む
    expect(stateOf(say(s, '何から始めるか分からない')).nodes.length).toBe(s.nodes.length + 2);
    // 使い方の発話に「できなかった」や数が在っても、使い方だけを答える (今日の先頭のタスクを割らない・数のタスクを完了にしない)
    const p7 = stateOf(say(active(), '#7 できなかった'));
    for (const text of ['コーチの使い方が分からなくてできなかった', 'コーチの使い方が分からなくて進まなかった', 'コーチの使い方が分からないまま 5 日で終わった', 'コーチのヘルプを読んでも何から始めるか分からなかった']) {
      const t = say(p7, text);
      expect(t.state, text).toEqual(withoutAsked(p7));
      expect(t.text.startsWith('使える言い方:'), text).toBe(true);
    }
    expect(stateOf(say(p7, '何から始めるか分からなくてできなかった')).nodes.length).toBe(p7.nodes.length + 2);
    // 保留中のタスクを # で名指ししていれば、使い方の語が在っても原因の答え
    expect(stateOf(say(p7, '#7 はコーチの使い方が分からなくて、何から始めるか分からなかった')).nodes.length).toBe(p7.nodes.length + 2);
  });
  it('★ 原因の答えは、今までどおり保留中のタスクを割る (番号・言葉・保留中のタスク自身の番号つき)', () => {
    const s = asking();
    for (const text of ['1', '2番', '3番目', '2つ目', '1.', '大きすぎた', '時間が取れなかった', '何から始めるか分からなかった', '忙しくてできなかった', '#4 大きすぎた', '#4 は時間が取れなかった']) {
      const next = stateOf(say(s, text));
      expect(next.splitFor, text).toBeUndefined();
      expect(next.nodes.length, text).toBeGreaterThan(s.nodes.length);
      expect(next.nodes.filter((n) => n.title.startsWith(`${nodeOf(s, 4).title.slice(0, 10)}`)).length, text).toBeGreaterThan(1);
    }
  });

  it('★ 数と「終わり」「済」「完了」を含む原因の答えは、原因として読む (# の無い数を番号にして、別のタスクを完了にしない)', () => {
    const s = asking();
    for (const [text, label] of [
      ['大きすぎて5日あっても終わりが見えない', '大きすぎた'],
      ['時間が取れず、7日たっても終わりませんでした', '時間が取れなかった'],
      ['時間がなくて、6割までしか完了できていない', '時間が取れなかった'],
      ['返済の件で3日つぶれて時間が取れなかった', '時間が取れなかった'],
      ['5分しか時間が取れず終わりにした', '時間が取れなかった'],
      ['6時間かけたが済まなかった。大きすぎ', '大きすぎた'],
      ['大きすぎた。4時間かけても終わりが見えない', '大きすぎた'],
      ['1時間では終わりそうにないくらい大きすぎた', '大きすぎた'],
      // 単位の無い数・範囲・小数・時刻・日付
      ['5〜6日かかっても終わりが見えない、大きすぎた', '大きすぎた'],
      ['4.5時間かけても終わりが見えない、大きすぎた', '大きすぎた'],
      ['5連勤で時間が取れず、終わりが見えない', '時間が取れなかった'],
      ['10社分のデータで大きすぎた。終わりが見えない', '大きすぎた'],
      ['仕事が19:00終わりで時間が取れなかった', '時間が取れなかった'],
      ['10/5から忙しくて終わりが見えない', '時間が取れなかった'],
      ['5 社の決済対応で時間が取れなかった', '時間が取れなかった'],
      // 保留中のタスクを # の無い番号で言う・選択肢の番号を頭に書く
      ['4 は終わりが見えない。大きすぎた', '大きすぎた'],
      ['4 はまだ済んでいません。時間が取れなくて', '時間が取れなかった'],
      ['2 時間が取れなかった。済みません', '時間が取れなかった'],
      ['6 完了まで遠い。大きすぎた', '大きすぎた'],
    ] as const) {
      const t = say(s, text);
      const next = stateOf(t);
      expect(t.text.startsWith(`原因は「${label}」ですね。#4 `), `${text} → ${t.text.slice(0, 30)}`).toBe(true);
      expect(next.splitFor, text).toBeUndefined();
      expect(next.nodes.length, text).toBe(s.nodes.length + 2);
      expect(next.nodes.filter((n) => n.done), text).toEqual([]);
    }
    // 針が的に当たる標本: 原因の問いが無ければ、# の無い数と「完了」は完了の報告 (上の答えを原因として読むのは、問いの途中だから)
    expect(nodeOf(stateOf(say(active(), '6 完了')), 6).done).toBe(true);
    // 「完了まで遠い」は、問いの途中でなくても完了の報告ではない (直す前は #6 を完了にした)
    const far = say(active(), '6 完了まで遠い。大きすぎた');
    expect(stateOf(far)).toEqual(active());
    expect(far.text).toContain('まだ何も変えていません。');
  });
  it('★ 「全体」「見直し」「今日の予定」「振り返り」を含む原因の答えは、原因として読む (木・予定・見直しを出して問いを宙に浮かせない)', () => {
    const s = asking();
    for (const text of [
      '全体的に大きすぎた',
      '全体が大きすぎて何から手を付けていいか分からない',
      '全体像が分からなくて何から始めればいいか分からない',
      '今日やる時間が取れなかった',
      '今日の予定が詰まっていて時間が取れなかった',
      '今日のタスクが大きすぎた',
      '見直しても大きすぎた',
      '見直しが必要なくらい大きすぎた',
      '計画を見ても何から始めるか分からなかった',
      '計画の見直しに時間を取られた',
      '1週間の振り返りをしていて時間が取れなかった',
      // 原因の言葉の後ろに在っても同じ
      '時間が取れなかった。全体的に',
      '大きすぎて今日やるのは無理だった',
      '何から始めるか分からなくて、計画を見ても進まなかった',
    ]) {
      const next = stateOf(say(s, text));
      expect(next.splitFor, text).toBeUndefined();
      expect(next.nodes.length, text).toBe(s.nodes.length + 2);
    }
  });

  it('★ 保留中のタスクが今日の予定の先頭でなくても、原因の答えは保留中のタスクを割る (別のタスクを割らない)', () => {
    const s = stateOf(say(active(), '#7 できなかった'));
    expect(s.splitFor).toBe(7);
    for (const text of ['全体的に時間が足りなくて進まなかった', '今日やる時間が取れなくて終わらなかった']) {
      const t = say(s, text);
      expect(t.text.startsWith('原因は「時間が取れなかった」ですね。#7 '), text).toBe(true);
      expect(nodeOf(stateOf(t), 4), text).toEqual(nodeOf(s, 4));
    }
  });

  it('★ # を 2 つ書いた答えは、保留中のタスクの番号が在れば原因として読む。無ければ割らない', () => {
    const s = asking();
    const next = stateOf(say(s, '#5 より #4 のほうが大きすぎた'));
    expect(next.splitFor).toBeUndefined();
    expect(next.nodes.length).toBe(s.nodes.length + 2);
    expect(nodeOf(next, 5)).toEqual(nodeOf(s, 5));
    // 別のタスクだけを名指しした原因の言葉・桁の多い番号では、保留中のタスクを割らない (コーチは応えない)
    for (const text of ['#12と#13は時間が足りなかった', '#1234567890 は時間が取れなかった']) expect(coachTurn(s, text, TODAY), text).toBeNull();
  });

  it('★ 別のタスクを名指しした「できなかった」は、名指ししたタスクを割る (保留中のタスクは割らない)', () => {
    const s = asking();
    const next = stateOf(say(s, '#5 は大きすぎてできなかった'));
    expect(nodeOf(next, 4)).toEqual(nodeOf(s, 4));
    expect(next.nodes.filter((n) => n.title.startsWith(nodeOf(s, 5).title)).length).toBeGreaterThan(1);
  });

  it('原因の番号は「3番目」「2つ目」でも読む (直す前は読めず、コーチが何も言わなかった)', () => {
    expect([parseSplitCause('3番目'), parseSplitCause('2つ目'), parseSplitCause('1番'), parseSplitCause('２番目')]).toEqual(['start', 'time', 'large', 'time']);
    expect([parseSplitCause('4番目'), parseSplitCause('0つ目'), parseSplitCause('3番目の件'), parseSplitCause('12')]).toEqual([null, null, null, null]);
    // 前後の空白 (全角も) は落として読む
    expect([parseSplitCause(' 2 '), parseSplitCause('\u3000３番目\u3000'), parseSplitCause('1 。')]).toEqual(['time', 'start', 'large']);
  });
});

describe('作り直しは、途中まで済ませた部品を割ったまま引き継ぐ', () => {
  it('★ 部品の一部だけ済ませて期限を変えても、済ませた部品・優先度・習慣を失わない (直す前は元の 1 件へ未完了で戻していた)', () => {
    let s = active();
    const orig = nodeOf(s, 5);
    s = stateOf(say(s, '#5 できなかった 大きすぎた'));
    const parts = s.nodes.filter((n) => n.title.startsWith(`${orig.title}（`));
    expect(parts.length).toBe(3);
    const [a, b, c] = parts as [GoalNode, GoalNode, GoalNode];
    s = stateOf(say(s, `#${a.id} 完了`));
    s = stateOf(say(s, `#${b.id} 優先度を上げて`));
    s = stateOf(say(s, `#${c.id} 習慣にする`));
    const doneBefore = s.nodes.filter((n) => n.kind === 'task' && n.done).length;
    const t = say(s, '期限を変える: 2027-06-30');
    const next = stateOf(t);
    const kept = next.nodes.filter((n) => n.title.startsWith(`${orig.title}（`));
    // 部品は 3 つのまま。済ませた印・完了日・優先度・習慣が残る。分の合計も変わらない
    expect(kept.map((n) => [n.title, n.minutes, n.done, n.doneOn, n.priority, n.repeat])).toEqual([
      [a.title, a.minutes, true, TODAY, undefined, undefined],
      [b.title, b.minutes, false, undefined, 1, undefined],
      [c.title, c.minutes, false, undefined, undefined, 'daily'],
    ]);
    // 元の 1 件 (割る前の題) は並ばない (二重にしない)
    expect(next.nodes.some((n) => n.title === orig.title)).toBe(false);
    // 番号は 3 つとも元のまま (先頭の部品は割る前の #5)。作り直した木の節目の下に、その新しい期日で付く
    expect([a.id, b.id, c.id]).toEqual([5, s.nextId - 2, s.nextId - 1]);
    expect(kept.map((n) => n.id)).toEqual([a.id, b.id, c.id]);
    const slot = next.nodes.find((n) => n.title === a.title) as GoalNode;
    const milestone = nodeOf(next, slot.parent as number);
    expect(milestone.kind).toBe('milestone');
    expect(milestone.due).not.toBe(a.due); // 期日が動く標本である
    expect(kept.map((n) => [n.parent, n.due])).toEqual([[milestone.id, milestone.due], [milestone.id, milestone.due], [milestone.id, milestone.due]]);
    expect(next.nextId).toBe(s.nextId);
    expect(new Set(next.nodes.map((n) => n.id)).size).toBe(next.nodes.length);
    expect(next.nodes.every((n) => n.id < next.nextId)).toBe(true);
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(next)))).toEqual(next);
    // 返事は、引き継いだ後の計画に在る完了と、割ったまま引き継いだ数を言う
    expect(t.text.split('\n')[1]).toBe(`完了済みの ${doneBefore} 件はそのまま、自分で足した・割ったタスク 3 件も引き継ぎました。`);
    expect(doneBefore).toBe(1);
    // 木にも今日の予定にも、割ったままの部品が出る
    expect(renderTree(next)).toContain(`☑ #${slot.id} ${a.title}`);
    expect(dailyPlan(next, TODAY).items.some((n) => n.title === c.title)).toBe(true);
  });

  it('★ 部品が全部済んでいれば、今までどおり元の 1 件を完了として引き継ぐ', () => {
    let s = active();
    const orig = nodeOf(s, 5);
    s = stateOf(say(s, '#5 できなかった 大きすぎた'));
    for (const p of s.nodes.filter((n) => n.title.startsWith(`${orig.title}（`))) s = stateOf(say(s, `#${p.id} 完了`));
    const t = say(s, '期限を変える: 2027-06-30');
    const next = stateOf(t);
    expect(next.nodes.filter((n) => n.title.startsWith(`${orig.title}（`))).toEqual([]);
    expect(next.nodes.find((n) => n.title === orig.title)?.done).toBe(true);
    expect(t.text.split('\n')[1]).toBe('完了済みの 1 件はそのまま、自分で足した・割ったタスク 0 件も引き継ぎました。');
  });

  it('★ 「完了済み」は、自分で足して済ませたタスクも数える (直す前は数えず、完了が減ったように読めた)', () => {
    let s = active();
    s = stateOf(say(s, '追加: 見積書を送る'));
    const added = s.nextId - 1;
    s = stateOf(say(s, `#${added} 完了`));
    s = stateOf(say(s, '#4 完了'));
    const t = say(s, '期限を変える: 2027-06-30');
    expect(stateOf(t).nodes.filter((n) => n.kind === 'task' && n.done).length).toBe(2);
    expect(t.text.split('\n')[1]).toBe('完了済みの 2 件はそのまま、自分で足した・割ったタスク 1 件も引き継ぎました。');
  });

  it('★ 作り直しても、残るタスクの番号は変わらない (直す前は詰め直していて、足したタスクの番号が別のタスクを指した)', () => {
    let s = active();
    s = stateOf(say(s, '追加: 見積書を送る'));
    const added = s.nextId - 1;
    s = stateOf(say(s, '#13 できなかった 大きすぎた'));
    const partIds = s.nodes.filter((n) => n.title.startsWith(`${nodeOf(active(), 13).title}（`)).map((n) => n.id);
    expect(partIds).toEqual([13, added + 1, added + 2]);
    s = stateOf(say(s, '#13 完了'));
    s = stateOf(say(s, '追加: 請求書を送る'));
    const before = new Map(s.nodes.filter((n) => n.kind === 'task').map((n) => [n.id, n.title]));
    const next = stateOf(say(s, '期限を変える: 2027-06-30'));
    // どの番号も、作り直す前と同じ題のタスクを指す
    expect(new Map(next.nodes.filter((n) => n.kind === 'task').map((n) => [n.id, n.title]))).toEqual(before);
    expect(next.nextId).toBe(s.nextId);
    expect(nodeOf(next, added).title).toBe('見積書を送る');
    // 続けて番号で言えば、そのタスクが完了になる
    const done = stateOf(say(next, `#${added} 完了`));
    expect(nodeOf(done, added)).toMatchObject({ title: '見積書を送る', done: true });
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(next)))).toEqual(next);
  });

  it('作り直した木の番号と重なる番号のタスクだけは、新しい番号を取る (番号は重ならない)', () => {
    const s = active();
    const anchor = s.nodes.find((n) => n.kind === 'milestone') as GoalNode;
    // 作り直す木が使う番号 (#5 の題を変えて、自分で足した物にする) と、木の外の番号
    const own: CoachState = { ...s, nodes: s.nodes.map((n) => (n.id === 5 ? { ...n, title: '自分で書き換えた物' } : n)).concat([{ id: 40, parent: anchor.id, kind: 'task', title: '足した物', due: anchor.due, minutes: 30, done: false }]), nextId: 41 };
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(own)))).toEqual(own);
    const next = stateOf(say(own, '期限を変える: 2027-06-30'));
    expect(next.nodes.find((n) => n.title === '足した物')?.id).toBe(40); // 木の外の番号はそのまま
    expect(next.nodes.find((n) => n.title === '自分で書き換えた物')?.id).toBe(41); // #5 は作り直した木が使うので、次の番号
    expect(nodeOf(next, 5).title).toBe(nodeOf(s, 5).title);
    expect(next.nextId).toBe(42);
    expect(new Set(next.nodes.map((n) => n.id)).size).toBe(next.nodes.length);
  });

  it('次の番号は、作り直した木と元の計画の大きいほうの続き。部品は作り直した木の節目に付け直す (読み戻せる形のまま)', () => {
    const s = active();
    // 手で小さくした保存値: 次の番号が、作り直す木の番号より小さい
    const small: CoachState = { ...s, nodes: s.nodes.filter((n) => n.id <= 4).map((n) => (n.id === 4 ? { ...n, title: '自分で足した物' } : n)), nextId: 5 };
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(small)))).toEqual(small);
    const grown = stateOf(say(small, '期限を変える: 2027-06-30'));
    expect(new Set(grown.nodes.map((n) => n.id)).size).toBe(grown.nodes.length);
    expect(grown.nodes.every((n) => n.id < grown.nextId)).toBe(true);
    expect(grown.nodes.find((n) => n.title === '自分で足した物')?.id).toBe(s.nextId); // #4 は作り直した木が使うので、木の続きの番号
    expect(grown.nextId).toBe(s.nextId + 1);
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(grown)))).toEqual(grown);
    // 部品が元と違う親に付いている保存値 (手で動かした物): 作り直した木の、元のタスクの節目へ付け直す
    let split = stateOf(say(s, '#5 できなかった 大きすぎた'));
    const partIds = split.nodes.filter((n) => n.title.startsWith(`${nodeOf(s, 5).title}（`)).map((n) => n.id);
    split = stateOf(say(split, `#${partIds[0]} 完了`));
    const moved: CoachState = { ...split, nodes: split.nodes.map((n) => (partIds.includes(n.id) ? { ...n, parent: 16 } : n)) };
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(moved)))).toEqual(moved);
    const rebuilt = stateOf(say(moved, '期限を変える: 2027-06-30'));
    expect(partIds.map((id) => nodeOf(rebuilt, id).parent)).toEqual([3, 3, 3]);
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(rebuilt)))).toEqual(rebuilt);
  });

  it('割ったまま引き継ぐと上限を超えるなら、切らずに断る (計画は変えない)', () => {
    let s = active();
    const orig = nodeOf(s, 5);
    s = stateOf(say(s, '#5 できなかった 大きすぎた'));
    const partCount = s.nodes.filter((n) => n.title.startsWith(`${orig.title}（`)).length;
    // 作り直した木 (聞き取りから作る数) + 部品の増えた分 + 足した物 がちょうど上限になる数だけ足す
    const base = active().nodes.length;
    const room = MAX_NODES - (base + partCount - 1);
    const anchor = s.nodes.find((n) => n.kind === 'milestone') as GoalNode;
    const extra = (count: number): CoachState => ({
      ...s,
      nodes: [...s.nodes, ...Array.from({ length: count }, (_, i): GoalNode => ({ id: s.nextId + i, parent: anchor.id, kind: 'task', title: `足した物 ${i}`, due: anchor.due, minutes: 30, done: false }))],
      nextId: s.nextId + count,
    });
    const fits = say(extra(room), '期限を変える: 2027-06-30');
    expect(stateOf(fits).nodes.length).toBe(MAX_NODES);
    const over = extra(room + 1);
    const refused = say(over, '期限を変える: 2027-06-30');
    expect(refused.state).toEqual(over);
    expect(refused.text).toBe(`計画を作り直すと大きくなりすぎるので、変えていません (上限 ${MAX_NODES})。要らないタスクを「#番号 を計画から外す」で外すか、「やり直し」で最初から作り直してください (今の計画は消えます)。`);
  });
});

describe('保存値: 木の形になっていない計画は読まない', () => {
  const base = (nodes: readonly unknown[]): unknown => ({ v: 1, phase: 'active', persona: 'owner', answers: {}, startedOn: TODAY, nextId: 10, nodes });
  const goal = { id: 1, parent: null, kind: 'goal', title: '目標', due: '2027-01-10', minutes: 0, done: false };
  const task = (id: number, parent: number | null): unknown => ({ id, parent, kind: 'task', title: `タスク ${id}`, due: '2027-01-10', minutes: 30, done: false });

  it('★ 同じ番号が 2 つ在る計画は読まない (直す前は受け取り、木の表示が止まらない再帰で落ちた)', () => {
    expect(sanitizeCoachState(base([goal, { ...(task(1, 1) as object) }]))).toBeNull();
    expect(sanitizeCoachState(base([goal, task(2, 1), task(2, 1)]))).toBeNull();
    // 針が的に当たる標本: 番号が別なら読める
    const ok = sanitizeCoachState(base([goal, task(2, 1), task(3, 1)]));
    expect(ok?.nodes.map((n) => n.id)).toEqual([1, 2, 3]);
  });

  it('★ 親が実在しない・自分自身・輪になっている計画は読まない (直す前は、木に出ないのに今日の予定に出た)', () => {
    expect(sanitizeCoachState(base([goal, task(2, 77)]))).toBeNull();
    expect(sanitizeCoachState(base([goal, task(2, -3)]))).toBeNull();
    expect(sanitizeCoachState(base([goal, task(2, 0)]))).toBeNull();
    expect(sanitizeCoachState(base([goal, task(2, 2)]))).toBeNull();
    expect(sanitizeCoachState(base([goal, task(2, 3), task(3, 2)]))).toBeNull();
    expect(sanitizeCoachState(base([goal, task(2, 4), task(3, 2), task(4, 3)]))).toBeNull();
    // 針が的に当たる標本: 親を辿って根に着けば読める (深い木・並びが親より先でも)
    const deep = sanitizeCoachState(base([task(4, 3), task(3, 2), task(2, 1), goal]));
    expect(deep?.nodes.map((n) => [n.id, n.parent])).toEqual([[4, 3], [3, 2], [2, 1], [1, null]]);
    // 根が 2 つ在る (親の無いタスク) は木の集まりとして読める
    expect(sanitizeCoachState(base([goal, task(2, null)]))).not.toBeNull();
  });

  it('コーチが作る計画は、どの手の後も木の形のまま (聞き取り・追加・割る・作り直し)', () => {
    let s = active();
    const check = (st: CoachState): void => expect(sanitizeCoachState(JSON.parse(JSON.stringify(st)))).toEqual(st);
    check(s);
    for (const line of ['追加: 見積書を送る', '#5 できなかった 大きすぎた', '#4 完了', '期限を変える: 2027-06-30', '目標を変える: 月の売上を 120 万円にする', '#6 できなかった 何から始めるか分からなかった']) {
      s = stateOf(say(s, line));
      check(s);
    }
  });
});

describe('聞き取りが全部済んでいる控えは、計画を作る', () => {
  it('★ 何と答えても同じ文を返し続けない (直す前は「「進めて」と答えると計画を作ります」と言い、作らなかった)', () => {
    const answered: CoachState = { ...upTo(INTERVIEW.length - 1), answers: { ...reviewing().answers } };
    expect(answered.phase).toBe('interview');
    expect(answered.nodes).toEqual([]);
    expect(sanitizeCoachState(JSON.parse(JSON.stringify(answered)))).toEqual(answered);
    const t = say(answered, '進めて');
    const built = stateOf(t);
    // 聞き取りの最後の答えで作る計画と同じ物・同じ返事になる (何と答えても)
    const normal = say(upTo(INTERVIEW.length - 1), INTERVIEW[INTERVIEW.length - 1] as string);
    for (const text of ['進めて', 'いいえ、まだです', '今日の予定', '?']) expect(say(answered, text), text).toEqual(normal);
    expect(built.phase).toBe('review');
    expect(built.nodes.length).toBeGreaterThan(0);
    expect(t.suggestions).toEqual(['進めて', '見直して', 'やり直し']);
    expect(t.text.startsWith('聞き取りを元に、期限から逆算して計画を作りました。\n\n')).toBe(true);
    expect(t.text).toContain(`--- 自分で疑ってみた点 ---\n${critique(built, TODAY).map((c) => `${c.severity === 'warn' ? '⚠' : '💭'} ${c.message}`).join('\n')}`);
    // 続けて「進めて」と答えれば、計画が動き出す
    expect(stateOf(say(built, '進めて')).phase).toBe('active');
  });
});
