/**
 * ゴールコーチの**元に戻せない頼み (終了・やり直し) と計画の確定は、それだけを言ったとき** (2026-12-24)。
 *
 * 直す前は、語が文のどこかに在るだけで行っていた。集めた 1,143 文で測ると、頼んでいないのに計画が消える文が 41・確定する文が 27 あった
 * (「コーチをやめないで」「コーチを終了するとどうなる？」で目標と計画が消え、聞き取りの答え「少年野球のコーチをやめるまでに…」で
 * 答えが消え、「進めてもいい？」「はい、でも…」で計画が確定した)。「頼んだと読める言い方」を並べて直すと、別の目で約 1 万文を試して
 * 「今日は時間がないのでコーチはやめておきます」「進めないでください。お願いします」がまだ通った。だから**知らない言葉が 1 つでも
 * 付いたら行わず、そのまま打てる言い方を返す**。ここは両方向を留める —— 合言葉とふつうの返事は通り、ほかの話では何も変わらない。
 *
 * やり直しの言い方の表は `goalCoachSafeCommands.test.ts` に在る。
 */
import { describe, expect, it } from 'vitest';
import { besideTalk, coachAside, COACH_UNDO, coachSuggestions, coachTurn, undoneTurn, withoutAsked, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
type Said = CoachTurn & { readonly state: CoachState };
function say(state: CoachState | null, line: string): Said {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えないか、終了した: ${line}`);
  return { ...t, state: t.state };
}
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
/** 立場の問い・目標の問い・計画の確認中・計画が進行中。 */
const PERSONA = talk(null, SEED.slice(0, 1));
const GOAL = talk(null, SEED.slice(0, 2));
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const PHASES = [['立場の問い', PERSONA], ['聞き取り', GOAL], ['確認中', REVIEW], ['進行中', PLAN]] as const;
/** 段階ごとの案内 (消える物が違う)。 */
const EXIT_NOTE: Readonly<Record<string, string>> = {
  persona: 'コーチは終了していません。終了するなら「コーチを終了」とだけ話してください。',
  interview: 'コーチは終了していません。終了すると、いままでの答えを消します (直後なら「元に戻す」で戻せます)。終了するなら「コーチを終了」とだけ話してください。',
  review: 'コーチは終了していません。終了すると、いままでの答えと計画を消します (直後なら「元に戻す」で戻せます)。終了するなら「コーチを終了」とだけ話してください。',
  active: 'コーチは終了していません。終了すると、いままでの答えと計画を消します (直後なら「元に戻す」で戻せます)。終了するなら「コーチを終了」とだけ話してください。',
};
const REVISE = '目標や期限だけを直すなら「目標を変えたい」「期限を変えたい」と話してください。';
const REDO_NOTE = `まだやり直していません。最初からやり直すと、いままでの答えと計画を消します (直後なら「元に戻す」で戻せます)。やり直すなら「やり直し」とだけ話してください。${REVISE}`;
const WAITING = '計画の確認中です。「進めて」で確定、「見直して」で疑う点の再確認、「やり直し」で最初からになります。';
/** 「進めて」と言っているのに確定しないときと、読み取れない話の後の「はい」の返事。 */
const ASK = '計画はまだ確認中です。この計画で進めてよければ「進めて」とだけ答えてください。';
const CONFIRMED = '計画を確定しました。毎日、「今日の予定」と話しかけてください。';

/** 何も変えずに (次の 1 手の印だけは在ってよい)、終了の案内を返し、合言葉のボタンを**最後に**置く。 */
function exitAsked(from: CoachState, line: string): void {
  const t = say(from, line);
  expect(withoutAsked(t.state), `${from.phase}: ${line}`).toEqual(from);
  expect(t.text, `${from.phase}: ${line}`).toContain(EXIT_NOTE[from.phase]);
  expect(t.suggestions.at(-1), `${from.phase}: ${line}`).toBe('コーチを終了');
  expect(t.suggestions.length, `${from.phase}: ${line}`).toBeGreaterThan(1);
}

describe('終了は、それだけを言ったとき', () => {
  it('標本: 4 つの段階', () => {
    expect(PHASES.map(([, s]) => s.phase)).toEqual(['persona', 'interview', 'review', 'active']);
  });

  it('★ しない・問い・迷い・弱音では、どの段階でも何も消さずに、何が起きるかを言う', () => {
    for (const line of [
      'コーチをやめないで', 'コーチをやめないでください🙏', 'コーチをやめたくない', 'コーチをやめるつもりはないです', 'コーチを終了しないで', 'コーチをリセットしないでね', '目標を消さないで', '目標は消したくないです',
      'コーチをやめるとどうなる？', 'コーチを終了するとどうなりますか', 'コーチを終了したら今までの記録って残る？', 'コーチをやめてもいい？', 'コーチをやめる方法を教えて', '目標を消すにはどうすればいいですか', 'コーチ終了？', 'コーチ終了❓', 'コーチ終了ですか',
      'コーチをやめたい', 'コーチをやめたいです', 'もうコーチやめたい😭', 'コーチをやめたいんですけど', 'コーチを終了したいのですが', 'コーチをやめようか迷ってる', 'もうコーチやめようかな', 'コーチは終了です', 'コーチを停止して', 'コーチを中止して', 'コーチやめる', '目標を削除してください',
    ]) for (const [, from] of PHASES) exitAsked(from, line);
  });

  it('★ わけ・条件・先の話・今日だけの話・残してほしい話・人の言葉が付いたら、消さずに聞き返す (直す前と、言い方を並べた直し方では消えた)', () => {
    for (const line of [
      // 今日は休む・今日の分は終わり
      '今日は時間がないのでコーチはやめておきます', '今日のタスクは全部終わったのでコーチを終了します', '今日はもうコーチ終了！', '寝るのでコーチを終了します', 'コーチを終了します。明日もよろしくお願いします', 'コーチ終了。続きは明日お願いします', '今日のコーチは終了！また明日お願いします',
      // 条件
      'だめならコーチをやめます', 'だめだったらもうコーチをやめます', '目標を達成したら コーチをやめます', 'うまくいけば、コーチを終了します', 'もし無理ならコーチをやめる', '来月までに数字が動かなかったらコーチを終了する',
      // 先の話
      '来月からコーチをやめます', '今月末で、コーチを終了します', 'コーチをやめます。来月から', '後でコーチを終了して', '春からコーチをやめます', '明日コーチを終了します', '12/31で、コーチを終了します',
      // 計画は残したい・消えるのかを聞く
      'コーチを終了します。計画は消さずに残してください', 'コーチを終了したい。計画は消えますか', 'コーチをやめたい。計画は消したくない', 'コーチを終了したいです。先に保存をお願いします', '忙しいのでコーチを終了します。また再開するので',
      // 取り下げ・人の言葉・過ぎた話
      'コーチをやめて、やっぱり待って', 'コーチをやめて。すみません、取り消しでお願いします', '「コーチをやめて。」って言われたので', '妻に「コーチをリセットしたら？」って言われました', '先月は3日でコーチをやめました。今回は続けます！', 'すみません、目標を消してしまって',
      // 消した後のおわび・お礼、別の目標、驚き、迷い
      '目標を消してごめん', '目標を消してありがとう', 'コーチをやめてごめんなさい', '違う目標を消して', '違うコーチをやめる', 'いや、コーチをやめる', 'ええ！コーチ終了！', 'コーチをやめる…', 'コーチを終了……',
      '目標を消して新しい目標にしたほうがいい？', '目標、消しといて', 'コーチをリセットして', 'コーチを終了して。計画も全部消して', '忙しくなったので、コーチを終了してください',
    ]) for (const from of [REVIEW, PLAN]) exitAsked(from, line);
  });

  it('★ 前置き・読点・泣く絵文字が 1 つ付いただけで、答えが変わらない (消さない)', () => {
    for (const line of [
      'ごめん、違う目標を消して', 'すみません、違うコーチをやめる', '目標を消して、ごめん', '目標を消して、ありがとう', 'コーチをやめて、ごめんなさい', '目標を消して…😢', 'もうコーチをやめます…😢', '目標を消して、', 'コーチをやめて、', 'コーチ終了😱', 'コーチを終了🆖', 'コーチを辞める', 'コーチを辞めます',
      'コーチ終わり', 'コーチを閉じて', 'コーチの終わり方は？', 'コーチを一旦終了したい', 'コーチを終えます', '目標消して', '目標削除',
    ]) for (const from of [REVIEW, PLAN]) exitAsked(from, line);
    for (const line of ['最初からやり直し😭', 'やり直し😭', 'やり直し😱', 'やり直し⛔', '最初からやり直して、', 'すみません、違います。やり直し', 'ごめん、違う、やり直し']) {
      for (const from of [REVIEW, PLAN]) expect([withoutAsked(say(from, line).state), say(from, line).text], `${from.phase}: ${line}`).toEqual([from, REDO_NOTE]);
    }
    for (const line of ['やり直し、ありがとうございました', 'やり直し、お疲れさまでした', 'やり直しで、すみません', 'やり直し…ごめん']) {
      expect([withoutAsked(say(REVIEW, line).state), coachTurn(PLAN, line, TODAY)?.state ?? PLAN], line).toEqual([REVIEW, PLAN]);
    }
  });

  it('★ 直前の事のやり直し・おわび・お礼・言いかけとも読める「やり直し」では、消さずに聞き返す', () => {
    for (const line of ['やり直しでごめん', 'やり直しですみません', 'やり直してありがとう', 'やり直しありがとうございます']) {
      expect(withoutAsked(say(REVIEW, line).state), line).toEqual(REVIEW);
      expect(coachTurn(PLAN, line, TODAY)?.state ?? PLAN, line).toEqual(PLAN);
    }
    for (const line of ['違う、やり直し', 'いや、やり直し', 'ちがう、やり直し', '違うやり直し', 'ええ！やり直し！', 'やり直し…', 'やり直しを…', 'やり直しに']) {
      for (const from of [REVIEW, PLAN]) {
        const t = say(from, line);
        expect(withoutAsked(t.state), `${from.phase}: ${line}`).toEqual(from);
        expect([t.text, t.suggestions.at(-1)], `${from.phase}: ${line}`).toEqual([REDO_NOTE, 'やり直し']);
      }
    }
    // できなかったわけを聞いた直後の「最初からやり直します」は、そのタスクの話かもしれない。合言葉だけなら行う
    const cause = say(PLAN, '#4 できなかった');
    expect(cause.state.splitFor).toBe(4);
    for (const line of ['最初からやり直します', 'やり直しでお願いします']) expect([say(cause.state, line).state.answers, say(cause.state, line).text], line).toEqual([PLAN.answers, REDO_NOTE]);
    expect(say(cause.state, 'やり直し').state.phase).toBe('persona');
    // 済んだタスクの期日を動かせないと言う返事は、「やり直す」と言わない (合言葉と取り違える)
    const closed = say(talk(PLAN, ['#4 完了']), '#4 を1週間延ばして');
    expect(closed.text).toContain('もう一度やるなら、先に「#4 取り消し」と話してください。');
    expect(closed.text).not.toContain('やり直');
  });

  it('★ それだけを言った頼みは、どの段階でも 1 度で通る (お礼・おわび・ていねいな聞き方が付いてもよい)', () => {
    for (const line of [
      'コーチを終了', 'コーチ終了', 'コーチを終了して', 'コーチを終了してください。', 'コーチを終了します', 'コーチを終了してもらえますか？', 'コーチを終了していただけますか。', 'このコーチを終了して', 'ゴールコーチを終了',
      'コーチをやめる', 'コーチをやめます', 'コーチをやめて', 'コーチをやめてください', 'もうコーチをやめます', 'やっぱりコーチをやめる！！', '「コーチを終了」', 'うん、コーチを終了して', 'ごめん、コーチ終了して', '申し訳ないですがコーチをやめてください',
      'コーチを終了してください🙏', 'コーチを終了。お願いします', 'もうコーチをやめます。短い間でしたがありがとうございました', 'コーチをやめます。お世話になりました', '目標を消す', 'この目標を消して', '目標を消去して',
      'コーチ終了です', 'コーチを終了でお願いします', 'コーチを終了しますね', 'コーチを終了します😊', 'コーチを終了。お疲れさまでした', 'コーチを終了していただけませんか',
    ]) {
      for (const [name, from] of PHASES) {
        const t = coachTurn(from, line, TODAY);
        expect(t?.state, `${name}: ${line}`).toBeNull();
        expect(t?.text, `${name}: ${line}`).toContain('コーチを終了し、保存していた目標と計画を消しました。');
      }
    }
  });

  it('★ 案内の後の「はい」「終了して」「お願いします」では、消しも確定もしない (もう一度案内する)。合言葉を打てば行う', () => {
    for (const [name, from] of PHASES) {
      const asked = say(from, 'コーチをやめるとどうなる？');
      for (const line of ['はい', 'お願いします', '終了して', 'はい、終了します', '終了', 'やめます', 'OK', 'はい、お願いします', '消していいです', '消えてもいいです', 'いいですよ', '終わりにしたいです', 'はい、進めてください', 'それで進めて', '実行してください', 'それで大丈夫です']) {
        const t = say(asked.state, line);
        expect(withoutAsked(t.state), `${name}: ${line}`).toEqual(from);
        // 確認中に「進めて」が入っていれば、計画のことも聞き直す
        expect(t.text, `${name}: ${line}`).toBe(from.phase === 'review' && line.includes('進めて') ? ASK : asked.text);
        // もう一度言っても同じ (「進めて」が入っていれば、計画のことを聞き直した後の返事なので確定する)
        if (!line.includes('進めて')) expect(withoutAsked(say(t.state, line).state), `${name}: ${line} (2 度目)`).toEqual(from);
      }
      expect(coachTurn(asked.state, 'コーチを終了', TODAY)?.state, name).toBeNull();
      const redo = say(from, 'コーチをやり直すとどうなる？');
      for (const line of ['はい', 'やり直しでいいよ', 'やり直したい気持ちはある']) expect([withoutAsked(say(redo.state, line).state), say(redo.state, line).text.startsWith('まだやり直していません。')], `${name}: ${line}`).toEqual([from, true]);
      for (const line of ['やり直し', '本当にやり直し']) expect(say(redo.state, line).state.phase, `${name}: ${line}`).toBe('persona');
    }
    // 続ける・わかったという返事は、答えとして受け取らずに、いまの問い (か、計画がそのまま在ること) を言う
    for (const [name, from] of PHASES) {
      const asked = say(from, 'コーチをやめたい');
      const next = { persona: '番号 (1〜7) か、', interview: 'いま達成したいことを、ひと言で教えてください。', review: '計画はまだ確認中です。', active: '目標と計画は、そのままです。' }[String(from.phase)];
      for (const line of ['続けます', 'なるほど、続けます', 'わかりました', 'わかった', 'オッケー', 'いいえ', 'ありがとう', '承知しました', 'もういいです', 'やっぱり続けます！', 'やめません', 'やっぱりいい', 'やっぱりいいです', '戻って']) {
        const t = say(asked.state, line);
        expect(t.state, `${name}: ${line}`).toEqual(from);
        expect(t.text.startsWith(`コーチを続けます。${String(next)}`), `${name}: ${line} → ${t.text}`).toBe(true);
      }
    }
    // 決まった形でない短い返事も、案内への返事 (直す前は、聞き取りの答えとして受け取った)
    for (const [name, from] of PHASES) {
      const asked = say(from, 'コーチをやめたい');
      for (const line of ['本当にやめたい', 'だからやめたい', '早く終了して', '消えてもいいから終了して', '終わらせて', 'わかった、終わりにして', 'コーチ終わり', 'コーチを終了して構いません', 'やめとく', '終了でいいです', 'え、消えるの？', 'なんで？', '計画は残せる？']) {
        const t = say(asked.state, line);
        expect([withoutAsked(t.state), t.text.startsWith('コーチは終了していません。')], `${name}: ${line}`).toEqual([from, true]);
      }
      for (const line of ['じゃあ続けます', 'もう少し続けます', '続けてみます', '続けてください', 'やめるのやめた', 'じゃあやめない', '間違えました', 'いや', 'キャンセル', 'じゃあいいです']) {
        const t = say(asked.state, line);
        expect([t.state, t.text.startsWith('コーチを続けます。')], `${name}: ${line}`).toEqual([from, true]);
      }
      // 「わかりました」「本当に」を付けた合言葉は、そのまま行う
      for (const line of ['わかりました、コーチを終了', '本当にコーチを終了します']) expect(coachTurn(asked.state, line, TODAY)?.state, `${name}: ${line}`).toBeNull();
      if (from.phase === 'review') continue;
      const redo = say(from, 'コーチをやり直したい');
      for (const line of ['最初からお願いします', '消えてもいいからやり直して', '早くやり直して', 'やり直しで構いません', 'やり直しでいいです']) {
        expect([withoutAsked(say(redo.state, line).state), say(redo.state, line).text.startsWith('まだやり直していません。')], `${name}: ${line}`).toEqual([from, true]);
      }
      expect(say(redo.state, 'わかりました、やり直し').state.answers, name).toEqual({});
    }
    // 案内のすぐ後の「目標だけ変えたい」には、変え方が入った案内を返す
    for (const line of ['目標だけ変えたい', '期限だけ変えたい', '計画だけ作り直したい']) expect(say(say(PLAN, 'コーチをやり直したい').state, line).text, line).toBe(REDO_NOTE);
    // 確認中は、案内の後でも「やり直して」「やり直したいです」で行う (案内の前と同じ)。「進めて」が付いた話には、計画のことを聞き直す
    for (const line of ['やり直してください', 'やり直したいです', 'はい、やり直してください', 'やっぱりやり直して']) expect(say(say(REVIEW, '違うのでやり直したい').state, line).state.phase, line).toBe('persona');
    for (const line of ['進めてください', 'やっぱり進めて', 'じゃあ進めて', 'すみません、進めてください']) expect([say(say(REVIEW, 'コーチをやめたい').state, line).state, say(say(REVIEW, 'コーチをやめたい').state, line).text], line).toEqual([REVIEW, ASK]);
    // 案内に続けてほかの話をすれば、ふつうに読む
    expect(say(say(REVIEW, 'コーチをやめるとどうなる？').state, '進めて').state.phase).toBe('active');
    expect(say(say(GOAL, 'コーチをやめるとどうなる？').state, '売上を月100万円にする').state.answers.goal).toBe('売上を月100万円にする');
    expect(say(say(PLAN, 'コーチをやめるとどうなる？').state, '#4 完了').text).toContain('☑ #4');
  });

  it('★ コーチが動いていないときの「コーチを終了」「コーチありがとう」では、また始めない (直す前は、2 度言うとコーチが始まった)', () => {
    for (const line of ['コーチを終了', 'コーチをやめたい', 'コーチ終了です', 'コーチありがとう', 'コーチ、今日はお疲れさま']) {
      const t = coachTurn(null, line, TODAY);
      expect([t?.state, t?.text, t?.before], line).toEqual([null, 'コーチは、いま動いていません。始めるときは「目標を決めたい」と話しかけてください。', undefined]);
    }
    for (const line of ['コーチ', 'コーチを始めて', 'コーチをお願い', '目標を決めたい', '今日の予定']) expect(coachTurn(null, line, TODAY)?.state?.phase, line).toBe('persona');
  });

  it('立場の問いと聞き取りでは、案内の後に、いまの質問をもう一度出す', () => {
    const who = say(PERSONA, 'コーチをやめるとどうなる？');
    expect(who.text).toContain('番号 (1〜7) か、あてはまる言葉で答えてください。\n1. 経営者・事業主');
    expect(who.suggestions).toEqual([...say(null, '目標を決めたい').suggestions, 'コーチを終了']);
    // わけの中の「会社」「試験」は、立場の答えではない。辞めて何をするかの話は、答え
    for (const line of ['会社が忙しいのでコーチをやめたい', '試験があるのでコーチをやめたいです', '転職するのでコーチをやめます']) exitAsked(PERSONA, line);
    expect(say(PERSONA, 'コーチを辞めて会社を作りたいです').state.persona).toBe('owner');
    const goal = say(GOAL, 'コーチをやめるとどうなる？');
    expect(goal.text).toContain('続けるなら、質問に答えてください。いま達成したいことを、ひと言で教えてください。');
    expect(say(REVIEW, 'コーチをやめるとどうなる？').suggestions).toEqual(['進めて', '見直して', 'やり直し', 'コーチを終了']);
    expect(say(PLAN, 'コーチをやめるとどうなる？').suggestions).toEqual(['今日の予定', '全体を見せて', 'コーチを終了']);
    expect([say(PLAN, 'コーチをやり直すとどうなる？').text, say(PLAN, 'コーチをやり直すとどうなる？').suggestions]).toEqual([REDO_NOTE, ['今日の予定', '全体を見せて', 'やり直し']]);
  });

  it('★ ほかのコーチの話・目標のほかの話は、終了の話と読まない', () => {
    for (const line of ['野球のコーチをやめた', '英語のコーチを今月で終了する', 'サッカー部のコーチをやめる先生に渡す色紙', '目標を消化する', '目標が消えた', '目標の変更を取り消して', '目標を書いた消しゴム', '目標を達成して借金を消したい']) {
      const t = coachTurn(PLAN, line, TODAY);
      expect(t?.state ?? PLAN, line).toEqual(PLAN);
      expect(t?.text ?? '', line).not.toContain('コーチは終了していません');
    }
    // 「AIのコーチ」「このコーチ」は、このコーチ
    for (const line of ['AIのコーチをやめたい', 'このコーチをやめたい', '目標設定のコーチを終了して']) exitAsked(PLAN, line);
    // 聞き取りの答えに在っても、答えとして受け取る (直す前は、答えも計画も消えた)
    for (const line of [
      '少年野球のコーチをやめるまでに、チームを県大会に連れて行きたい', '3月で教室のコーチを終了して、自分のスクールを開きたい', 'ゴルフのコーチをやめて自己流で100を切る', '毎年途中で目標を消してしまうので、来年こそ本を12冊読み切りたいです',
      '今度こそ目標を消さないで最後までやり切る', 'さっきコーチをやり直したので同じ目標でお願いします。売上を月100万円にする', '人生を最初からやり直したい',
      'サッカーコーチを辞めて飲食店を開く', 'テニスコーチを卒業して起業する', 'コーチを辞めて独立する', 'コーチを辞めさせてもらえない', 'コーチングを卒業したい',
      'やり直しが多い', '作り直しが多い', 'やり直し率', 'やり直しゼロ', 'やり直しをなくす', 'やり直しが減ること', '一からやり直すのが大変', '計画をやり直してばかり', '計画を作り直す時間がない', 'もう一度やり直したいから', '目標を消さずに続けられたか',
    ]) {
      const t = say(GOAL, line);
      expect([t.state.phase, t.state.answers.goal], line).toEqual(['interview', line]);
    }
  });

  it('★ 進行中は、ほかの物の作り直し・ほかのコーチの相談・コーチへの報告を取らない (AI や画面の案内へ渡す)', () => {
    for (const line of [
      '来期の計画を作り直したい', '売上の目標を作り直したい', '会社の計画を作り直したい', '目標設定シートを作り直したい', 'KPIの目標を削除して', '売上目標を削除して', '目標金額を消して',
      '違う、作り直して', 'もう一度作り直して', '作り直して', 'やり直しを頼むメールを書いて', 'やり直し依頼のメールを作って',
      'サッカーコーチを辞めるときの挨拶文を書いて', 'コーチを辞めたら失業保険もらえる？', 'コーチングを終了するときのメール文面を考えて',
      'コーチ終わりました！', 'コーチ終わらせました！次は？', 'コーチ終わらない', 'コーチを卒業します', '事業計画を削除して', 'やめたい', '終了', 'キャンセル',
      '計画を消費税込みで計算して', '計画を消化できない', '計画を消化するコツは？', '計画を消耗戦にしない', '計画を消防署に出す', 'コーチをやめるLINEの文章作って', 'コーチをやめると伝える文章を考えて', 'コーチをやめたいと言われたらどう返す？',
    ]) expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    // 標本: 同じ言葉でも、このコーチの計画・目標のことなら案内する
    for (const line of ['私の計画を作り直したい', 'この目標を最初から作り直して']) expect(say(PLAN, line).text, line).toBe(REDO_NOTE);
    for (const line of ['今日コーチを終了したい', '私の目標を削除して', 'この計画を消して', '計画を全部削除したい', 'コーチを消して', 'コーチを止めて', 'コーチはもういらない', 'コーチ、終了']) exitAsked(PLAN, line);
  });

  it('★ 聞き取り中のコーチの話は、言い回しが長くても答えにしない。コーチや計画の語が入った答えは、答えにする', () => {
    for (const line of [
      'コーチをやめたいと思います', 'コーチを終了したいと思います', 'コーチをやめようと思います', 'コーチをやめさせてください', 'コーチを終了させてください', 'コーチをやめたいです、お願いします', 'コーチをやめるボタンはどこ', 'コーチをやめるには何て言えばいい',
      'コーチをやめたらまた始められる？', 'コーチをやめる前に確認したい', 'コーチを終了と打つと消えるの？', '目標を消して新しくしたい', '目標を消して書き直したい', 'コーチは終わりにします', '終わりにします', 'やめときます', 'いったんやめます', 'どうやってやめるの？', 'やめさせてください', 'もういいです', 'じゃあいいや',
    ]) exitAsked(GOAL, line);
    for (const line of ['すみませんやり直してください', 'すみませんやり直したいです', 'コーチをやり直したいと思います', 'コーチをやり直させてください']) {
      expect([withoutAsked(say(GOAL, line).state), say(GOAL, line).text.startsWith('まだやり直していません。')], line).toEqual([GOAL, true]);
    }
    for (const line of ['古い計画を破棄する', '無理な計画を削除する', '使わない計画を消す', 'もういい加減に太りたくない', 'やめたいと思っている仕事を続ける', '計画を消化できるようになる']) expect(say(GOAL, line).state.answers.goal, line).toBe(line);
    // 「#4 を消して」は、聞き取りの答えではない
    for (const [line, memo] of [['4番を消して', '覚えたことを消すなら「4 番を忘れて」と話してください。'], ['#4 を消して', '']] as const) {
      const t = say(GOAL, line);
      expect([withoutAsked(t.state), t.text.startsWith(`4 番のタスクは、計画にありません。${memo}\n\nいま達成したいことを、ひと言で教えてください。`)], line).toEqual([GOAL, true]);
    }
    // できなかったわけの答えの「計画を作り直すのに…」も、答え
    expect(say(say(PLAN, '#4 できなかった').state, '計画を作り直すのに時間がかかる').text).toContain('原因は「時間が取れなかった」ですね。');
  });

  it('★ 計画が動き出す前は、「やめたい」「終了」だけでも、コーチのやめ方を案内する (直す前は、答えとして受け取るか、読み取れないと言うだけだった)', () => {
    for (const line of ['やめたい', 'やめます', 'もうやめたいです', '終了', '終わりにしたい', 'キャンセル', 'やめ方を教えて']) for (const [, from] of PHASES) if (from.phase !== 'active') exitAsked(from, line);
    // 終了とやり直しの、言い替え
    for (const from of [GOAL, PLAN]) expect(say(say(from, 'コーチをやめたい').state, 'やり直して').text).toMatch(/^まだやり直していません。/u);
    expect(say(say(GOAL, 'やり直したい').state, '終了して').text).toMatch(/^コーチは終了していません。/u);
    expect(say(say(REVIEW, 'コーチをやめたい').state, 'やり直して').state.phase).toBe('persona');
  });

  it('★ 番号の話と一緒に言われたら、文を分けて言った報告は記録し、分けられない話は名指しする (「4番」も「#4」と同じ)', () => {
    for (const line of ['#4 完了。もうコーチやめようかな', '4番終わった。もうコーチやめたい']) {
      const both = say(PLAN, line);
      expect(both.state.nodes.find((n) => n.id === 4)?.done, line).toBe(true);
      expect(both.text, line).toMatch(/☑ #4 [\s\S]*コーチは終了していません。/u);
      expect(both.suggestions.at(-1), line).toBe('コーチを終了');
    }
    // 分けられない話・これから先の条件の話 (直す前は「#4 が終わったら、…」で #4 が完了になった)
    for (const line of ['コーチをやめたいけど #4 は完了', '4番終わったけどコーチやめたい', 'コーチをやめないで #4 を完了にして', 'コーチをやり直すと #4 の完了も消えちゃう？', '#4 が終わったら、コーチをやめたい', '#4 を完了したら、コーチを終了して', '4番が終わったら、コーチをやめる', '#4 が完了しないなら、コーチをやめたい', '#4 が完了したら、計画を最初からやり直したい', '#4 を完了したら、計画をやり直したい', '#4 が終わった後、コーチをやめたい', '目標、消して。#4 も完了']) {
      const t = say(PLAN, line);
      expect(withoutAsked(t.state), line).toEqual(PLAN);
      expect(t.text, line).toContain('\n(#4 の話は、まだ何もしていません)');
    }
    // 番号が 2 つ在れば、片方だけを行わない
    const two = say(PLAN, '#4 完了。#5 が残っているけどコーチをやめたい');
    expect([withoutAsked(two.state), two.text.endsWith('\n(#4・#5 の話は、まだ何もしていません)')]).toEqual([PLAN, true]);
    // 仕事の「作り直した」は、このコーチのやり直しではない
    for (const line of ['4番終わった。目標のシートも作り直した', '4番完了。計画どおり資料を作り直しました', '#4 終わったので計画の資料を作り直した', '計画を作り直したので #4 完了']) {
      const t = say(PLAN, line);
      expect([t.state.nodes.find((n) => n.id === 4)?.done, t.text.includes('やり直')], line).toEqual([true, false]);
    }
  });

  it('★ ほかの頼みを行ったら、一緒に言った終了の話はまだだと言う (直す前は、黙って落とした)', () => {
    for (const line of ['#4 完了、#5 完了、コーチをやめたい', '#4 を2月15日にして。コーチは終了したい', '#4 を1週間延ばして。もうコーチやめたい😭']) {
      const t = say(PLAN, line);
      // 絵文字を付けた話は、期日を確かめる問いと一緒に言う
      expect(JSON.stringify(t.state.nodes) !== JSON.stringify(PLAN.nodes), line).toBe(!line.includes('😭'));
      expect(t.text.endsWith('\n\n(コーチの終了の話は、まだ何もしていません。終了するなら「コーチを終了」とだけ話してください)') || t.text.includes('\n\nコーチは終了していません。'), line).toBe(true);
      expect(t.suggestions.at(-1), line).toBe('コーチを終了');
    }
    for (const line of ['#4 を1週間延ばして。コーチはやめないでね', '#4 完了。サッカーのコーチもやめたい', '#4 完了']) expect(say(PLAN, line).text, line).not.toContain('終了の話は');
  });

  it('★ 表示の頼みを一緒に言われたら、それに応えて、案内も添える', () => {
    for (const [line, shown] of [['コーチをやめる前に全体を見せて', '🎯 売上を月100万円にする'], ['コーチをやめるかは置いといて、今日やることだけ教えて', '📅 2026-12-24 の予定'], ['コーチをやめたいです。今日のタスクもできてないし', '📅 2026-12-24 の予定']] as const) {
      const t = say(PLAN, line);
      expect([withoutAsked(t.state), t.text.includes(shown)], line).toEqual([PLAN, true]);
      expect(t.text.endsWith(`\n\n${String(EXIT_NOTE.active)}`), line).toBe(true);
      expect(t.suggestions.at(-1), line).toBe('コーチを終了');
    }
    // 案内を添えた返事の後の「はい」も、計画の確定ではない (もう一度案内する)。「進めて」なら確定する
    for (const [line, shown] of [['コーチをやめたいです。計画を見てもピンとこなくて', '🎯 売上を月100万円にする'], ['コーチをやめる前に計画を見直して', '--- 自分で疑ってみた点 ---']] as const) {
      const t = say(REVIEW, line);
      expect([withoutAsked(t.state), t.text.includes(shown), t.text.includes(String(EXIT_NOTE.review))], line).toEqual([REVIEW, true, true]);
      for (const yes of ['はい', 'お願いします']) expect([withoutAsked(say(t.state, yes).state), say(t.state, yes).text], `${line} → ${yes}`).toEqual([REVIEW, EXIT_NOTE.review]);
      expect(say(t.state, '進めて').state.phase, line).toBe('active');
    }
  });
});

describe('終了・やり直しは、すぐ次の 1 言だけ元に戻せる', () => {
  it('★ 消した返事は、消す前の続きと「元に戻す」のボタンを持ち、そう言えば続きへ戻る', () => {
    for (const [name, from] of PHASES) {
      for (const line of ['コーチを終了', 'やり直し']) {
        const t = coachTurn(from, line, TODAY);
        if (from.phase === 'persona') {
          // 立場を選ぶ前は、消える物が無い
          expect([t?.before, t?.text.includes('元に戻す'), t?.suggestions.includes(COACH_UNDO)], `${name}: ${line}`).toEqual([undefined, false, false]);
          continue;
        }
        expect(t?.before, `${name}: ${line}`).toEqual(from);
        expect(t?.text, `${name}: ${line}`).toContain('間違えたときは、すぐ次に「元に戻す」と話すと戻せます。');
        expect(t?.suggestions, `${name}: ${line}`).toContain(COACH_UNDO);
        for (const back of [COACH_UNDO, '元に戻して', '元に戻してください。', '「元に戻す」', '元にもどして！']) {
          const u = undoneTurn(t?.before ?? null, back);
          expect([u?.state, u?.suggestions], `${name}: ${back}`).toEqual([from, coachSuggestions(from)]);
          expect(u?.text, `${name}: ${back}`).toMatch(/^元に戻しました。/u);
        }
      }
    }
    const goal = undoneTurn(GOAL, COACH_UNDO);
    expect(goal?.text.startsWith('元に戻しました。いま達成したいことを、ひと言で教えてください。')).toBe(true);
    expect(undoneTurn(PLAN, COACH_UNDO)?.text).toBe('元に戻しました。目標と計画は、そのままです。');
  });

  it('★ 戻すほうは何も消さないので、消した直後は広く受ける。迷っている話には、まだ戻せることを言って、戻す機会を残す', () => {
    for (const [line, now] of [['コーチを終了', null], ['やり直し', PERSONA]] as const) {
      const t = coachTurn(PLAN, line, TODAY);
      const undone = (v: string, fresh = true): CoachTurn | null => undoneTurn(t?.before ?? null, v, now, fresh);
      const WIDE = ['元に戻して🙏', 'ごめん、元に戻して', 'あ、元に戻して', '間違えた、元に戻して', 'やっぱり元に戻して', '元に戻してほしい', '元に戻したいです', '元に戻してもらえますか？', 'もとに戻して', '元へ戻す', '元に戻してー', 'はい、元に戻す', '元に戻す。お願いします', '戻して', '取り消して', '計画を元に戻して', 'コーチを元に戻して', 'やっぱりコーチを続けます'];
      for (const v of WIDE) expect([undone(v)?.state, undone(v)?.text], `${line}: ${v}`).toEqual([PLAN, '元に戻しました。目標と計画は、そのままです。']);
      for (const v of ['待って', '間違えた', '違う', 'えっ、消えた？', '元に戻せる？', '元に戻すとどうなる？', '続けて', line]) {
        const u = undone(v);
        expect([u?.state ? withoutAsked(u.state) : u?.state, u?.before, u?.suggestions[0]], `${line}: ${v}`).toEqual([now, PLAN, COACH_UNDO]);
        expect(u?.text, `${line}: ${v}`).toMatch(/「元に戻す」と話すと、消す前の続きに戻ります。/u);
      }
      // 間にほかの話をはさんだ後は、はっきり言ったときだけ戻す (「取り消して」は、その話のことかもしれない)
      for (const v of ['元に戻す', '「元に戻す」', '計画を元に戻して', 'コーチを元に戻して']) expect(undone(v, false)?.state, `${line}: ${v} (後で)`).toEqual(PLAN);
      for (const v of ['取り消して', '戻して', '待って', '間違えた', '続けて']) expect(undone(v, false), `${line}: ${v} (後で)`).toBeNull();
      // 「元に戻して」は、その話のことかもしれないので戻さず、まだ戻せることを言う
      for (const v of ['元に戻せる？', '元に戻して', '計画を元に戻せる？']) {
        const u = undone(v, false);
        expect([u?.state ? withoutAsked(u.state) : u?.state, u?.before], `${line}: ${v} (後で)`).toEqual([now, PLAN]);
      }
      // 2 度目の「コーチを終了」では、新しく消える物が無いので、戻す機会を持ち越す
      expect([undone('コーチを終了', false)?.state, undone('コーチを終了', false)?.before]).toEqual([null, PLAN]);
    }
  });

  it('★ 戻す物が無いときの「元に戻す」は、答えにせず、もう戻せないと言う', () => {
    const late = '消した目標と計画は、もう戻せません (戻せるのは、消した直後だけです)。';
    expect([coachTurn(null, '元に戻す', TODAY)?.state, coachTurn(null, '元に戻す', TODAY)?.text]).toEqual([null, `${late}始めるときは「目標を決めたい」と話しかけてください。`]);
    expect([say(PERSONA, '元に戻す').state, say(PERSONA, '元に戻す').text.startsWith(late)]).toEqual([PERSONA, true]);
    expect([say(GOAL, '元に戻す').state, say(GOAL, '元に戻す').text.startsWith(`${late}いま達成したいことを、ひと言で教えてください。`)]).toEqual([GOAL, true]);
  });

  it('ほかの話では戻さない。消していなければ、戻す物が無い', () => {
    for (const line of ['ありがとう', '元に戻さないで', '#4 を元に戻して', '目標を決めたい', '']) expect(undoneTurn(PLAN, line), line).toBeNull();
    expect(undoneTurn(null, COACH_UNDO)).toBeNull();
    // 消さなかった返事は、消す前の続きを持たない
    for (const line of ['コーチをやめたい', '#4 完了', '全体を見せて']) expect(say(PLAN, line).before, line).toBeUndefined();
  });
});

describe('計画の確定は、「この計画でよい」と言う言葉だけのとき', () => {
  it('★ 問い・待ってほしい話・条件・直してほしい話・「はい、でも…」では確定しない', () => {
    // 進めてよいかを聞く。すぐ後の「はい」は、その問いへの返事なので確定する
    for (const line of [
      '進めてもいい？', '進めて良い？', 'これで進めても大丈夫ですか？', 'どう進めればいいですか', '「進めて」って打てばいいんですか', '進めて、いい？', '進めていいよね？', '進めましょうか', '進めて、あ、まって', 'このまま進めるか迷う', '年が明けたら進めてください',
      'はい、#4 はこのままで', 'はい、#4 はそのままでいいです', '#4 はそのままでお願いします', '期日はこれでOK', '期限は大丈夫です', '日程も問題ないです', '期限はこのままでいいです。', 'そうですね', 'なるほど', 'いいですね', 'いいです', '計画、分かりやすいです', 'この計画わかりやすいです', '内容を確認しました。ありがとうございます',
      'この計画はいいです', '内容はいいです', '進めて。保留で', '進めたいです。質問があります', '進めて。期限は延ばす方向で', 'このままで', 'これで', 'この計画で', '計画どおり', 'スケジュールをお願いします', '計画をお願いします', 'この計画大丈夫', 'できそうです',
      '始めてなのでよろしくお願いします', '確定できたらいいですね', 'お疲れ様です。よろしくお願いします', 'おはようございます。よろしくお願いします', 'こんにちは、よろしくお願いします', '来週から始めたいです', 'ダイエットを始めたい', '直すところはないです', '始めたいんですけど', '進めたいけど、ちょっと', '始めて見ました', '見直すので進めて', 'この期限で大丈夫です', 'この日程でお願いします', '目標はこれでいいです', 'コーチを始めて', 'ありがとうございます', '完璧です', '頑張ります', '任せます', `はい、${'進めて'.repeat(100)}`,
    ]) {
      const t = say(REVIEW, line);
      expect([t.state, t.text], line).toEqual([REVIEW, ASK]);
      expect(say(t.state, 'はい').state.phase, `${line} → はい`).toBe('active');
    }
    // ほかの話。すぐ後の「はい」でも確定せず、進めてよいかを聞く
    for (const line of [
      'これでOK？', 'はい？', 'ok?', '進めたあとでも直せますか？',
      '進めるのは待って', '進めて、あ、やっぱ待って', '進めて。いや、やめて', '進めて、あ、だめ', '進めて。今のなし', 'この計画では進めてほしくないです', '進めたくない', 'このまま進めたら間に合わない気がします', '見終わったら進めるから待って', '違う目標で始めたい', '進めて。あ、まだです', '進めて。なしで', '進めて。と思ったけど無理', '期限ちょっときついけど、進めるのは無理',
      'はい、でも…', 'はい、ただ期限がちょっと気になってます', 'はい、その前に1つ聞いてもいいですか', 'はい、まだ考え中なので', 'はい、量が多すぎるので', 'はい、お願いがあるんですが', 'OKだけど期限だけ治したい', 'はいはい、あとでね', 'OKじゃないです', 'まだ了解してません', 'いいよとは言ってないよ', 'はい、無理です',
      // 断り・頼みの後ろの「お願いします」「はい」
      'まだ進めないでください。お願いします', 'ちょっと待ってください。お願いします', 'もう少し簡単にしてください。お願いします', '土日は休みにして。よろしくお願いします', '取り消しお願いします', 'もう少しお願いします', '期限がちょっときついですね、はい', 'もう少し考えます、はい',
      // 直してほしい所を言った後の「それでお願いします」「進めて」・一部だけの同意
      'タスクを減らしたいので、それでお願いします', '#8 を減らしてほしいですけど、それで進めて', '1日30分にしたいので進めて', 'もっと軽くしたいですが、これで進めて', 'もっと軽くしたいけど、進めて', '#4 以外は問題ないので、進めて', '土日は休みにするので、それで進めてください', '進めてください。別の計画でお願いします', '別の計画を進めて', 'もっと簡単なことから始めたい',
      // 言いかけ・驚き・感想・「もういい」
      'はい、えっと', 'そうですね、まず', 'ええ！すごい！', 'ええええ', 'これはすごい！ありがとうございます！', 'もういいよ', 'うん、もういいです', 'はい、もう結構です', 'いいですよもう',
      // 断り・別の話の後の「それで」・後ろで言い直す話
      'この計画は結構です', 'それはいいです', 'わかりました。結構です', '忙しいので、これは結構です', '自分でやるので、計画は大丈夫です', 'OK、やっぱりいいです', 'じゃあいいよ', '全部お断りします',
      '1日30分にします。それでお願いします', '別の計画がいいです。それでお願いします', '目標は英語です。それでお願いします', 'キャンセルします。それでお願いします',
      '無理のない計画でお願いします', '忙しいので、無理のないスケジュールでお願いします', 'わかりました。後で確認します', 'わかりました。今日は何もできません', 'もういいや', '承認はまだです', '計画通りにはいかないです', 'これすごいね', 'それもいいね', '計画はもういいです', 'やっぱりいいよ',
      'それもお願いします', 'これからやります', 'お願いだから', 'はい、忙しいですが', 'はい…', '結構です', 'うーん', 'これでいいのかな', '大丈夫かな', 'こんにちは', '難しそう', '期限がきついです', '量が多いです', '計画が気に入らない',
      '始めたいけど時間がない', 'この計画で始めたいけど、難しい', '進めてもいいけど、難しい', 'この計画はきついので、無理のないペースでお願いします', '難しいので、分かりやすい計画でお願いします', 'いい計画でお願いします', 'わかった、あとで見直す', 'うん、今日は何もしたくない', 'わかりました。何からやるか迷います', 'うん、何をやるか忘れた', 'お願いします、後で直します', 'わかりました、ちょっと',
    ]) {
      const t = say(REVIEW, line);
      expect(withoutAsked(t.state), line).toEqual(REVIEW);
      expect([ASK, ASK + REVISE, WAITING, WAITING + REVISE], line).toContain(t.text);
      const yes = say(t.state, 'はい');
      expect([yes.state, yes.text], `${line} → はい`).toEqual([REVIEW, ASK]);
    }
    // 直したい話には、直し方も言う。直す所が無いという話・やり直しの話には言わない
    for (const line of ['タスクを減らしたい', '期限がきついです', '量が多すぎる', '1日30分にしたいので進めて', 'このまま進めたら間に合わない気がします', '別の計画がいい', '日程を修正したい']) expect(say(REVIEW, line).text.endsWith(REVISE), line).toBe(true);
    for (const line of ['直すところはないです', 'うーん', 'なるほど', '進めるのは待って']) expect(say(REVIEW, line).text, line).not.toContain(REVISE);
    expect(say(REVIEW, '見直しお願いします').text).toContain('--- 自分で疑ってみた点 ---');
    for (const line of ['作り直しお願いします', '計画を最初から作り直してください', 'やり直すので進めてください', '進めて。じゃなくて、やり直し', '進めてください。やり直しでお願いします', 'やり直します。それでお願いします']) expect([withoutAsked(say(REVIEW, line).state), say(REVIEW, line).text], line).toEqual([REVIEW, REDO_NOTE]);
    for (const line of ['コーチを終了しますので、進めてください', '目標を消したいので進めてください', 'コーチは終了です。それで進めて', '目標を消します。それでお願いします']) exitAsked(REVIEW, line);
  });

  it('★ 自然な返事で確定する (直す前は「これでお願いします」「この計画でいきます！」「おけ」などが通らなかった)', () => {
    for (const line of [
      '進めて', '進めてください', '進めて〜🎄', '進めちゃってください', 'すすめてー', 'これで勧めてください', '進めてもらえますか？', '進めて頂けますか？', '進めてもらっていいですか', '進めてもらってもいい？', '進めてもらって構いません', '進めていただけると助かります', '進めていいよ', '進めたい', '進めてください(^^)', '進めて（笑）',
      'この計画を進めて', 'このプランを進めて', 'この計画で進めていきたいです', '計画を確定して', '確定でお願いします', '始めましょう', '進めて。今日の予定は？', 'はい、今日の予定を見せて',
      'はい', 'はーい、これでお願いします！', 'はい、進めてください', 'はい、わかりました', 'はい、いいです', 'はい、やります', 'はい、やってみます', 'はい、いいですね', 'はい頑張ります', 'うん、これで', 'OK', 'ＯＫです', 'OK です', 'OK、やります', 'オッケー', 'これでオッケー', 'おっけー！', 'おけ', 'りょうかい！', '了解しました、この計画で始めます', '承知しました。こちらの計画でお願いいたします', '👍',
      'いいよ', 'いいですよ、これでいきましょう', 'いいと思います！', 'お願いしまーす', 'よろしくお願いします', '問題ないよ〜', '異議なし！', 'それでOK', '期日はこれでOK。進めて', '全部OKです', 'この計画でいきます！', 'これでやってみます', 'このままで大丈夫です', '直すところはないです、このままで', 'これで結構です',
      '期限ちょっときついけど、これでやります！', '忙しいですが進めてください', '後で見直すので進めて', '続けたいので進めて', '進めてください、これで大丈夫なので', '進めて。明日から頑張ります', '進めてください。合わなければやり直します', 'もう迷わない、これでいく！', '追加はいらない。進めて', '問題がないなら、進めてください', 'それなら進めて',
      '期限は大丈夫です。この計画でお願いします', '期限は問題ないし、これでいいです', 'もう大丈夫です。進めてください', 'もうこれでいきます', '確認しました。大丈夫です', 'はい、確認しました', '期日はこれでOK。この計画でお願いします',
      'よし、進めて！', 'よければ進めてください', 'よろしければ進めてください', 'できれば進めてください', 'できたら進めて', 'この計画で進めたいと思います', '早く進めて', 'どんどん進めて', '少しずつ進めます', '一緒に進めましょう', 'この目標で進めてください', '進めてみてください', '進めていただきたいです', '是非進めてください', 'なるほど、これで進めて', '進めて♡', '進めてください m(__)m', 'はい、良いと思います', 'はい、任せます', 'はじめます', 'この計画にします',
      '進めて。今日やること教えて', '進めて。今日は何すればいい？', '進めて。何から始めればいい？', 'はい、今日は何をすればいい？', 'OK、次は？',
      '期限の変更はなしで進めて', 'これで行きたいです', 'これでいいや', '計画どおりやります', '承認します', 'かしこまりました', 'これでやっていきます', 'たのむ',
      '忙しいけど進めて', '自信はないけど、これでやってみます', 'これに決めました', 'これにします', '全部読みました。無理のない順番だと思うので、この計画で進めてください', 'もうやり直しはいらない、この計画で進めて！', '待たせてごめん、これで進めて', 'ええ、お願いします', 'そうですね、お願いします', 'すごい！これでお願いします',
      '予定通り進めてください', 'この方針で進めてください', 'さっきの計画で進めてください', 'はやく進めて', '多いけど進めて', '少し多いですが進めてください', '量が多いけど進めて', 'できそうなので進めてください', '納得したので進めてください', '理解しました、進めてください', '確認できました。進めてください', '素晴らしいです。進めてください', '特にないので進めてください', '分からないけど進めて', '変えずに進めて', '修正はいいので進めて', 'お手数ですが進めてください', 'まあいいや、進めて', '無理せず進めます', '計画OKです', '見直しはいいので進めて', '計画わかりやすいです。これでお願いします',
    ]) {
      const t = say(REVIEW, line);
      expect(t.state.phase, line).toBe('active');
      expect(t.text, line).toContain(CONFIRMED);
    }
  });

  it('★ 「はい」の後ろに別の頼みを言ったら、その頼みに応える (直す前は、確定だけして頼みを落とした)', () => {
    expect(say(REVIEW, 'はい、見直して').text).toContain('--- 自分で疑ってみた点 ---');
    expect(say(REVIEW, 'はい、全体を見せて').text).toContain('🎯 売上を月100万円にする');
    for (const line of ['はい、見直して', 'はい、全体を見せて']) expect(withoutAsked(say(REVIEW, line).state), line).toEqual(REVIEW);
    // 今日の予定だけを聞かれたら、確定した後に出せることを言う
    expect([say(REVIEW, '今日の予定は？').state, say(REVIEW, '今日の予定は？').text]).toEqual([REVIEW, '今日の予定は、計画を確定した後に出せます。この計画で進めてよければ「進めて」と答えてください。']);
  });

  it('★ 日のことを聞いた直後の返事は、日の話への返事。計画は「進めて」と言われたときだけ確定する', () => {
    const asked = say(REVIEW, '期限を1か月延ばせる？');
    for (const line of ['はい', 'はーい', 'おっけー', 'おけ', 'りょうかいです', '承知しました', 'お願いしまーす']) {
      const t = say(asked.state, line);
      expect([t.state.phase, t.state.answers.due], line).toEqual(['review', '2027-07-24']);
    }
    for (const line of ['これでお願いします', '問題ないです', 'それでいきましょう']) {
      const t = say(asked.state, line);
      expect(t.state, line).toEqual(REVIEW);
      expect(t.text, line).toBe(ASK);
    }
    expect(say(asked.state, '進めて').state.phase).toBe('active');
    // 「はい、進めてください」は、延ばすのを進めてほしいとも読める
    for (const line of ['はい、進めてください', 'それで進めて']) expect(withoutAsked(say(asked.state, line).state), line).toEqual(REVIEW);
  });

  it('★ 日や目標を変えられなかった返事・ほかの係の返事の後の「わかりました」「お願いします」でも、確定しない (直した言い方では確定していた)', () => {
    for (const first of ['期限を延ばして', '期限を1か月延ばして、目標も変えたい', '期限を変える: 2〜3か月後', '期限を変える: 昨日', '期限を変える: 100年後', '期限を延ばす: 2026-12-31', '全部1週間延ばして', '目標を変える: 売上を月100万円にする']) {
      const asked = say(REVIEW, first);
      expect(withoutAsked(asked.state), first).toEqual(REVIEW);
      for (const line of ['お願いします', 'わかりました', 'はい']) expect([say(asked.state, line).state, say(asked.state, line).text], `${first} → ${line}`).toEqual([REVIEW, ASK]);
    }
    // 計画から外すかを聞いた後の「わかりました」も、確定ではない (「はい」は、外す返事)
    const drop = say(REVIEW, '#4 を消して');
    expect(withoutAsked(drop.state)).toEqual(REVIEW);
    for (const line of ['わかりました', '了解です']) expect([say(drop.state, line).state, say(drop.state, line).text], line).toEqual([REVIEW, ASK]);
    // 「大丈夫です」は、外さなくてよいという返事
    expect([withoutAsked(say(drop.state, '大丈夫です').state), say(drop.state, '大丈夫です').text]).toEqual([REVIEW, '#4 は、そのままです。何も変えていません。']);
    // ほかの係 (寄り添い・案内・記憶) が答えた後
    for (const line of ['お願いします', 'わかりました', 'はい']) expect([say(besideTalk(REVIEW), line).state, say(besideTalk(REVIEW), line).text], line).toEqual([REVIEW, ASK]);
    expect(say(besideTalk(REVIEW), '進めて').state.phase).toBe('active');
    expect(besideTalk(PLAN)).toEqual(PLAN);
    expect(besideTalk(say(PLAN, '#4 を1週間延ばせる？').state)).toEqual(PLAN);
  });

  it('★ 気持ちの話には、寄り添いの返事に、コーチの続け方だけを添える', () => {
    const FEEL = ['疲れ', 'しんどい', 'つらい', '不安'];
    const quit = '\n\n(コーチは続いています。終了するなら「コーチを終了」とだけ話してください)';
    for (const from of [REVIEW, PLAN, GOAL]) for (const line of ['疲れたのでコーチをやめたい', 'しんどいのでコーチを終了して', 'つらいからコーチやめる']) expect(coachAside(from, line, FEEL), line).toBe(quit);
    for (const line of ['不安だけど進めて', 'ちょっと不安ですが進めてください']) {
      expect(coachAside(REVIEW, line, FEEL), line).toBe(`\n\n(${ASK})`);
      expect(coachAside(PLAN, line, FEEL), line).toBe('');
    }
    // コーチが無い・気持ちの言葉が無い・コーチの話でない・危機の言葉には、添えない
    for (const [from, line] of [[null, '疲れたのでコーチをやめたい'], [PLAN, 'コーチをやめたい'], [PLAN, '疲れた'], [PLAN, 'つらい。死にたい。コーチをやめたい']] as const) expect(coachAside(from, line, FEEL), line).toBe('');
  });

  it('★ 直してほしい話・疑ってみた点・目標の変え方の後の「お願いします」「わかりました」は、計画の確定ではない (「進めて」なら確定する)', () => {
    for (const first of ['もう少し簡単な計画にして', '土日は休みにして', '別の計画がいい', 'まだ進めないで', '目標を間違えました', 'まだ決められない', 'タスクが多すぎる', '期限が早すぎる', '税務試算を開いて', 'うーん', '見直して', '目標を変えたい']) {
      const asked = say(REVIEW, first);
      expect(withoutAsked(asked.state), first).toEqual(REVIEW);
      for (const line of ['お願いします', 'はい', 'わかりました', 'うん', 'それでお願いします']) {
        const t = say(asked.state, line);
        expect(t.state, `${first} → ${line}`).toEqual(REVIEW);
        expect(t.text, `${first} → ${line}`).toBe(ASK);
        // 聞き返した後の「はい」は、その問いへの返事
        expect(say(t.state, 'はい').state.phase, `${first} → ${line} → はい`).toBe('active');
      }
      expect(say(asked.state, '進めて').state.phase, first).toBe('active');
      // 「はい、進めてください」は、変え方を聞いた後だけ、その話とも読める
      expect(say(asked.state, 'はい、進めてください').state.phase, first).toBe(first === '目標を変えたい' ? 'review' : 'active');
    }
  });

  it('★ 「#4 を消して」「4番はいらない」には、何も変えずに、計画から外すかを聞く (外す言い方とボタンを返す)', () => {
    const task = REVIEW.nodes.find((n) => n.id === 4)?.title;
    const ASK_DROP = `まだ何も変えていません。#4 「${String(task)}」を計画から外しますか？\n外すなら「#4 を計画から外す」と話すか、「はい」と答えてください。`;
    for (const line of ['#4 を消して', '#4 を削除して', '#4 はいらない', '#4 はやらなくていい', '#4 はやらないことにした', '#4 をやめたい', '#4 はなしで', '#4 はいらないです、すみません', '4番を消して', '4番はいらない', '#4 を外して', '#4 を計画から外して', '#4 を計画から外したい', '#4 を計画から消して']) {
      const t = say(PLAN, line);
      expect(withoutAsked(t.state), line).toEqual(PLAN);
      expect(t.text, line).toBe(`${ASK_DROP}\n終わった物は「#4 完了」、大きすぎる物は「#4 できなかった」と話してください。${line === '4番を消して' ? '覚えたことを消すなら「4 番を忘れて」と話してください。' : ''}`);
      expect(t.suggestions, line).toEqual(['#4 を計画から外す', '今日の予定', '全体を見せて']);
      const r = say(REVIEW, line);
      expect(withoutAsked(r.state), line).toEqual(REVIEW);
      expect(r.text.startsWith(ASK_DROP), line).toBe(true);
      expect(r.suggestions, line).toEqual(['#4 を計画から外す', '進めて', '見直して', 'やり直し']);
    }
    // 言われた言い方は、そのまま通る
    expect(say(PLAN, '#4 完了').text).toContain('☑ #4');
    expect(say(PLAN, '#4 できなかった').state.splitFor).toBe(4);
    expect(say(PLAN, '#4 を計画から外す').state.nodes.some((n) => n.id === 4)).toBe(false);
    // 計画に無い番号は、無いと言う (在る番号を、無いとは言わない)
    for (const line of ['#99 を消して', '計画の #99 を消して', '#4 と #99 を消して']) expect([say(PLAN, line).state, say(PLAN, line).text], line).toEqual([PLAN, '99 番のタスクは、計画にありません。']);
    // 習慣には「習慣をやめる」も言う。済んだタスクには、通らない言い方を言わない
    const habit = say(PLAN, '#4 毎日やる').state as CoachState;
    const done = say(PLAN, '#4 完了').state as CoachState;
    for (const [plan, rest] of [[habit, '\n続けないだけなら「#4 習慣をやめる」と話してください。'], [done, '']] as const) {
      const t = say(plan, '#4 を消して');
      expect([withoutAsked(t.state), t.text]).toEqual([plan, `${ASK_DROP}${rest}`]);
    }
    expect((say(habit, '#4 習慣をやめる').state as CoachState).nodes).toEqual(PLAN.nodes);
    expect(say(PLAN, '#4 と #5 を消して').text).toBe('まだ何も変えていません。#4・#5を計画から外しますか？\n外すなら「#4 と #5 を計画から外す」と話すか、「はい」と答えてください。');
    expect(say(PLAN, '1番を消して').text).toBe('1 番のタスクは、計画にありません。覚えたことを消すなら「1 番を忘れて」と話してください。');
    // 計画の段階は外せない
    expect([say(PLAN, '#3 を消して').state, say(PLAN, '#3 を消して').text]).toEqual([PLAN, `計画の段階は外せません。#3 「${String(PLAN.nodes.find((n) => n.id === 3)?.title)}」は、そのままです。`]);
    // 問い・ほかの物は、コーチが答えない
    for (const line of ['#4 の期日を消す方法は？', '4番目の写真を消して', '古いメモを消して', '#4 やらなかった', '4番やらなきゃ', '#4 をやらないといけない', '#5 不要な費用も書いた方がいい？']) expect(coachTurn(PLAN, line, TODAY)?.text ?? '', line).not.toContain('計画から外');
  });

  it('★ 番号の話と一緒に「進めて」と言われたら、確定して、番号の話はまだだと言う (いまのままでよい話なら、言わない)', () => {
    const [CLEAR, DONE] = [['#4 はこのままで進めて', '#4 は明日から始めるね。進めて', '#4 は来週やるので、この計画で進めて', '#4 の期日はそのままで進めておいて', '#4 の期日はそのままで。始めて', '#4 の期日は近いけど進めます', '#4 は自分でできるので進めて', '#4 も #5 もできそうなので進めて', '進めて。#4 からやる'], ['#4 は完了です。進めて', '4番はもう終わっているので進めてください', '4番いらないから進めて', '#4 はもうやったので進めて', '進めて。#4 は終わってる', '進めて。4番は終わってる', '#4 いらない。進めて', '#4 はいらないので進めて', '#4 はスキップします。進めて', '#4 は無理です。進めて', '#4 は15分に減らします。進めて', '#4 は別の人がやります。進めて']];
    for (const line of CLEAR) expect([say(REVIEW, line).state.phase, say(REVIEW, line).text.includes('まだ何もしていません')], line).toEqual(['active', false]);
    for (const line of DONE) {
      const t = say(REVIEW, line);
      expect([t.state.phase, t.state.nodes], line).toEqual(['active', REVIEW.nodes]);
      expect(t.text.endsWith('\n\n(#4 の話は、まだ何もしていません。終わっているなら「#4 完了」と話してください)'), line).toBe(true);
    }
    // 言われた番号のタスクが無ければ、名指ししない
    expect(say(REVIEW, '#99 は終わっているので進めて').text).not.toContain('まだ何もしていません');
    // 番号のタスクだけの「いいよ」「OK」・待ってほしい話・直してほしい話は、計画の確定ではない
    for (const line of ['進めて。#4 は待って', '#4 を減らして。進めて', '#4 はこれでいいよ', '#4 はOK', '#4 の期日はそのままで進めないで', '#4 の期日はそのままで。進めるのは待って', '#4 の期日が不安なので進めるのは後で']) expect(say(REVIEW, line).state.phase, line).toBe('review');
  });
});

it('★ 長い文でも、すぐに返す (言葉の並びの読み方が、長さの 2 乗・2 の長さ乗にならない)', () => {
  const N = 30_000;
  // 終了の案内の後・日を聞いた後は、返事を先に読む (「ああああ…」が 38 字で 4 秒かかっていた)
  const froms = [...PHASES, ['案内の後', say(PLAN, 'コーチをやめたい').state], ['日を聞いた後', say(PLAN, '#4 を1週間延ばせる？').state], ['確認中の案内の後', say(REVIEW, 'コーチをやめたい').state]] as const;
  const texts = [
    'あ'.repeat(44), `${'ああ、'.repeat(20)}x`, 'もいい'.repeat(N / 3), `${'と#1'.repeat(N / 3)}x`, `#4 は進めて${'もらっていいです'.repeat(24)}`, `計画${' '.repeat(N)}x`, `#4 は${' '.repeat(N)}x`, `#4 は${' '.repeat(N)}の計画`, `目標${' '.repeat(N)}を消して`, `やり直し${' '.repeat(N)}x`,
    `やり直し${'よろしくお願い'.repeat(40)}x`, `コーチを終了${'お願い'.repeat(N / 3)}x`, `コーチをやめて。${'記録は'.repeat(N / 3)}`, `コーチを終了${' '.repeat(N)}x`, `${'はい、'.repeat(N / 3)}x`, `${'進めて'.repeat(N / 3)}x`, `${'るので'.repeat(N / 3)}x`,
    `野球の${' '.repeat(N)}コーチをやめた`, '目標を'.repeat(N / 3), `進めて${'🙏'.repeat(N / 2)}x`,
    'コーチをやめ'.repeat(N / 6), 'コーチを終了し'.repeat(N / 7), 'やり直'.repeat(N / 3), '計画を消'.repeat(N / 4), '計画をやり直'.repeat(N / 6), '目標を消'.repeat(N / 4), '#4 は終わった。'.repeat(N / 9), '4番'.repeat(N / 2), `進めて。${'何から'.repeat(N / 3)}`, `今日は${'何'.repeat(N)}`, `コーチを終了${'。'.repeat(N)}x`,
  ];
  for (const text of texts) {
    for (const [name, from] of froms) {
      const at = performance.now();
      coachTurn(from, text, TODAY);
      expect(performance.now() - at, `${name}: ${text.slice(0, 12)}…`).toBeLessThan(1000);
    }
  }
});
