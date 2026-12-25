/**
 * ゴールコーチ: **番号の無い報告** (「売上の一覧できたよ」「見積書送った」) を、題の言葉から読む (2026-12-25)。
 *
 * 1 つに決まるときだけ行い (話の言葉がどれも題に在り、終わりの動きも合う)、決まらなければ番号の付いた言い方を返す。
 * 起きる事の読み方: `4完` は #4 が完了・`原因4` は #4 の「できなかった」のわけを聞いた・`聞く` は何も変えずに番号の付いた言い方を返した・`応えない` はふつうのチャットが応える。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-25';
const talk = (from: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, line) => coachTurn(s, line, TODAY)?.state ?? s, from) as CoachState;
const PLAN = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし', '進めて']);
/** 自分で足したタスク (#19〜#26)。 */
const OWN = talk(PLAN, ['A社へ見積書を送る', '請求書の整理', '歯医者に電話する', 'チラシのデザインを頼む', '銀行に行く', '会議の資料を作る', '家賃を払う', '契約書を読む'].map((v) => `追加: ${v}`));

function outcome(from: CoachState, line: string): string {
  const t = coachTurn(from, line, TODAY);
  if (t === null) return '応えない';
  const out = (t.state?.nodes ?? []).flatMap((n) => {
    const o = from.nodes.find((x) => x.id === n.id);
    return o === undefined ? [`足す${n.id}`] : JSON.stringify(o) === JSON.stringify(n) ? [] : [`${n.id}${n.done ? '完' : '変'}`];
  });
  if (t.state?.splitFor !== undefined && t.state.splitFor !== from.splitFor) out.push(`原因${t.state.splitFor}`);
  return out.join('・') || (/のことなら「#\d+ /u.test(t.text) ? '聞く' : '変えない');
}

const ROWS: readonly (readonly [want: string, lines: readonly string[]])[] = [
  ['4完', ['売上の一覧できたよ', '売上と費用の一覧できたよ', '売上一覧できた', '直近3か月の売上と費用、一覧にしました！', '売上の一覧できた。次は？', '売上の一覧、昨日の夜にできました', '売上の一覧ができたので褒めて']],
  ['5完', ['一番大きい費用3つ、書き出しました', '費用書き出すのおわった']],
  ['6完', ['数字が合わない所、全部洗い出しました', '数字合わないとこ洗い出すの、やっと終わった😅']],
  ['8完', ['打ち手の候補書いた', '打ち手の候補を5つ書きました！']],
  ['9完', ['効果と手間で並べて1つ選んだ']],
  ['10完', ['やらないこと決めた', 'やらないことを決めるの、終わった']],
  ['14完', ['1回目の数字を記録しました', '今日は数字の記録ができた']],
  ['16完', ['目標との差を出した']],
  ['4完・5完', ['売上の一覧できた。費用の書き出しもできた']],
  ['原因4', ['売上の一覧できなかった', '売上の一覧、間に合わなかった😭']],
  ['19完', ['見積書送ったよ', 'A社に見積書を送りました', '見積書を送ったけど返事が来ない']],
  ['20完', ['請求書整理した', '請求書の整理終わった']],
  ['21完', ['歯医者に電話した', '歯医者電話した']],
  ['22完', ['デザイン頼んだ', 'チラシのデザインを頼みました']],
  ['23完', ['銀行行った', '銀行に行ってきた']],
  ['24完', ['会議の資料作った']],
  ['25完', ['家賃払った', '家賃払いました']],
  ['26完', ['契約書読んだ']],
  ['聞く', ['一覧できた', '一覧にするやつ終わりました', '売上の一覧とグラフができた', '売上の一覧の下書きできた', '売上の一覧と費用の書き出しできた', '会議が長引いて売上の一覧できなかった', '費用トップ3の書き出し完了です', '会議の資料できた', '電話した', '記録した']],
  // 済んだと言い切らない・ほかの物の話・相談
  ['応えない', ['売上の一覧はまだできてない', '売上の一覧できた？', '売上の一覧できたっけ', '売上の一覧できたら教えるね', '売上の一覧は明日できます', '売上の一覧だけできた', '売上の一覧はできたけど費用がまだ', '売上の一覧を作る方法教えて', '費用の書き出しは半分できた', '費用を書き出しておいて', '費用を書き出したい', '数字が合わないとこ洗い出せたと思う', '見積書まだ送ってない', '見積書送っておいて', '見積書を送ったら連絡する', '見積書送った？', '家賃払うの忘れた', '家賃払わなきゃ', '契約書読んでる', 'メールが返ってきた', '銀行が閉まってた', '目標が達成できた', '売上が終わった', '会議が終わった', '洗濯終わった', '書類できた', '売上の分析ができた', '売上の数字が合わない']],
];

describe('ゴールコーチ: 番号の無い報告', () => {
  it('標本: 足したタスクの番号', () => {
    expect(OWN.nodes.filter((n) => n.id >= 19).map((n) => `${n.id} ${n.title}`)).toEqual(['19 A社へ見積書を送る', '20 請求書の整理', '21 歯医者に電話する', '22 チラシのデザインを頼む', '23 銀行に行く', '24 会議の資料を作る', '25 家賃を払う', '26 契約書を読む']);
  });

  it.each(ROWS)('%s', (want, lines) => {
    for (const line of lines) expect(outcome(OWN, line), line).toBe(want);
  });

  it('決まらないときの返事は、そのまま打てる番号の付いた言い方とボタンを返す', () => {
    const t = coachTurn(OWN, '会議の資料できた', TODAY) as CoachTurn;
    expect(t.text).toBe('まだ何も変えていません。\n「会議の資料を作る」のことなら「#24 完了」と話してください。');
    expect(t.suggestions[0]).toBe('#24 完了');
    expect(outcome(OWN, '#24 完了')).toBe('24完');
  });

  it('★ どのタスクも、題をそのまま言って済んだと言えば完了にし、済んだと言い切らなければ何も変えない', () => {
    const tasks = OWN.nodes.filter((n) => n.kind === 'task');
    const missed: string[] = [];
    const wrong: string[] = [];
    for (const n of tasks) {
      for (const join of ['の', 'のは', 'のが', '、']) {
        for (const said of ['終わった', '終わりました！', '完了しました', 'できたよ']) if (outcome(OWN, `${n.title}${join}${said}`) !== `${n.id}完`) missed.push(`${n.title}${join}${said}`);
      }
      for (const join of ['', 'は', '、', 'が']) {
        for (const said of ['まだです', '終わってない', '終わりません', 'できてない', '半分できた', 'ほとんど終わった', '終わった？', '終わったかも', '終わったら教える', '明日終わらせる', '終わらせたい', '終わったことにしないで', '完了じゃない', '完了予定', '終わりそう', '終わったっけ', '終わったと聞いた', '完了にするな', 'もうすぐ終わる']) {
          if (/完/u.test(outcome(OWN, `${n.title}${join}${said}`))) wrong.push(`${n.title}${join}${said}`);
        }
      }
    }
    expect(missed).toEqual([]);
    expect(wrong).toEqual([]);
    expect(tasks.length).toBeGreaterThanOrEqual(18);
  });

  it('題に記号が在っても落ちない (題の動きから組む式へ、記号を入れない)', () => {
    for (const title of ['案内を送る(仮', '在庫を見る[1]*+?', '見出しを直す\\', 'メモ|覚え']) {
      const own = talk(PLAN, [`追加: ${title}`]);
      expect(own.nodes.length, title).toBe(PLAN.nodes.length + 1);
      expect(() => coachTurn(own, '案内送ったよ', TODAY), title).not.toThrow();
    }
  });

  it('わけを聞いている途中でも、ほかのタスクが済んだ報告をわけと取らない (「一番大きい費用」の「大きい」)', () => {
    const asked = talk(OWN, ['#4 できなかった']);
    expect(asked.splitFor).toBe(4);
    expect(outcome(asked, '一番大きい費用3つ、書き出しました')).toBe('5完');
    // 対照: わけだけを言えば、割る
    expect(outcome(asked, '大きすぎた')).toContain('足す27');
  });

  it('済んだタスクの題を言えば、もう済んでいると答える・題がどれでもなければコーチは応えない', () => {
    const done = talk(OWN, ['#19 完了']);
    expect(outcome(done, '見積書送ったよ')).toBe('変えない');
    expect(coachTurn(done, '見積書送ったよ', TODAY)?.text).toContain('すでに完了');
  });
});
