/**
 * ゴールコーチ: **聞き返しへの「いいえ」と、選ぶ問いへの「はい」** (2026-12-26)。
 *
 * 直す前は、「これでよければ「はい」と答えてください」「下のボタンから 1 つ選べます」と聞いた後の「いいえ」「やめておく」に、
 * コーチが応えなかった (ふつうのチャットへ回っていた)。選ぶ問いへの「はい」も同じ。
 *
 * - 「いいえ」: 何も変えずに「そのままにします」と答え、問いを閉じる (その後の「はい」では行わない)。
 * - 選ぶ問いへの「はい」: どれのことかが決まらないので、変えずに、もう一度ボタンを出す。
 * - 番号を聞いた問い・計画から外す問い・原因の問い・外した直後・計画の確認中は、今までどおり。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-24';
const say = (state: CoachState | null, line: string): CoachTurn & { readonly state: CoachState } => {
  const t = coachTurn(state, line, TODAY);
  if (t === null || t.state === null) throw new Error(`コーチが応えない: ${line}`);
  return { ...t, state: t.state };
};
const talk = (state: CoachState | null, lines: readonly string[]): CoachState => lines.reduce<CoachState | null>((s, l) => say(s, l).state, state) as CoachState;
const REVIEW = talk(null, ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし']);
const PLAN = talk(REVIEW, ['進めて']);
const core = (s: CoachState): string => JSON.stringify([s.phase, s.nodes, s.answers.due, s.rest ?? null, s.splitFor ?? null]);
const NO = ['いいえ', 'やめておく', 'やっぱりいいです', 'そのままで', '大丈夫です'];
const KEPT = 'そのままにします。何も変えていません。';

describe('ゴールコーチ: 聞き返しへの「いいえ」', () => {
  it('★ 「はい」で行う問いへの「いいえ」は、変えずにそう答えて、問いを閉じる (直す前は、コーチが応えなかった)', () => {
    for (const [first, yes] of [
      ['#5 以外を1週間延ばして', '#4 を1週間延ばして'],
      ['今日は全部やらない', '#4 と #5 を今日はやらない'],
      ['全体を1週間延ばして', '期限を延ばす: 1週間'],
    ] as const) {
      const asked = say(PLAN, first);
      expect(asked.state.dueFor?.yes, first).toBe(yes);
      for (const line of NO) {
        const t = say(asked.state, line);
        expect([core(t.state), t.text, t.suggestions[0], t.state.dueFor], `${first} → ${line}`).toEqual([core(PLAN), `${KEPT}変えるときは「${yes}」と話してください。`, yes, undefined]);
        // 問いは閉じたので、続く「はい」では行わない。案内した言い方は、そのまま通る
        const after = coachTurn(t.state, 'はい', TODAY);
        expect(after === null || after.state === null ? core(PLAN) : core(after.state), `${first} → ${line} → はい`).toBe(core(PLAN));
        expect(core(say(t.state, yes).state) === core(PLAN), `${first} → ${line} → ${yes}`).toBe(false);
      }
      // 対照: 「はい」なら行う
      expect(core(say(asked.state, 'はい').state) === core(PLAN), first).toBe(false);
    }
  });

  it('★ 選ぶ問い・目標の期限の問いへの「いいえ」も、変えずにそう答える', () => {
    for (const first of ['全部1週間延ばして', '#4 を早めて', '期限を早めて', '#4 と #8 を3日早めて', '期限を延ばして']) {
      const asked = say(PLAN, first);
      expect([core(asked.state), asked.state.dueFor?.ids, asked.state.dueFor?.yes], first).toEqual([core(PLAN), [], null]);
      for (const line of NO) {
        const t = say(asked.state, line);
        expect([core(t.state), t.text, t.suggestions, t.state.dueFor], `${first} → ${line}`).toEqual([core(PLAN), KEPT, ['今日の予定', '全体を見せて'], undefined]);
      }
    }
  });

  it('★ 選ぶ問いへの「はい」は、どれのことかが決まらないので、変えずにもう一度ボタンを出す (直す前は、コーチが応えなかった)', () => {
    for (const first of ['全部1週間延ばして', '期限を早めて', '#4 と #8 を3日早めて']) {
      const asked = say(PLAN, first);
      const picks = asked.state.dueFor?.picks ?? [];
      expect(picks.length, first).toBeGreaterThan(1);
      for (const line of ['はい', 'わかりました', 'お願いします']) {
        const t = say(asked.state, line);
        expect([core(t.state), t.text, t.suggestions.slice(0, picks.length), t.state.dueFor?.picks], `${first} → ${line}`).toEqual([
          core(PLAN),
          'どれにするかが決まらないので、まだ何も変えていません。下のボタンから 1 つ選んでください。',
          picks,
          picks,
        ]);
        // 出し直したボタンは、そのまま通る
        expect(core(say(t.state, String(picks[0])).state) === core(PLAN), `${first} → ${line} → ${String(picks[0])}`).toBe(false);
      }
    }
  });

  it('★ 番号を聞いた問い・計画から外す問い・終了の「いいえ」・原因の問い・外した直後・何も聞いていないときは、今までどおり', () => {
    const second = (first: string, line: string): CoachTurn | null => coachTurn(say(PLAN, first).state, line, TODAY);
    expect(second('#4 は明日やる', 'いいえ')?.text).toBe('#4 の期日は変えていません。変えるときは「#4 の期日を変える: 2026-12-25」と話してください。');
    expect(second('#4 を来週にして', 'いいえ')?.text).toBe('#4 の期日は変えていません。');
    expect(second('#4 を消して', 'いいえ')?.text).toBe('#4 は、そのままです。何も変えていません。');
    expect(second('コーチを終了したい', 'いいえ')?.text).toBe('コーチを続けます。目標と計画は、そのままです。');
    for (const [first, line] of [['#5 できなかった', 'いいえ'], ['#4 を計画から外す', 'いいえ'], ['今日の予定', 'いいえ'], ['今日の予定', 'はい']] as const) expect(second(first, line)?.text ?? '', `${first} → ${line}`).not.toContain('そのままにします');
    // 原因の問いの「やめておく」「キャンセル」は、割るのをやめる返事
    for (const line of ['やめておく', 'キャンセル']) expect(second('#5 できなかった', line)?.text, line).toBe('割るのをやめました。タスクはそのままです。');
    // 終了の合言葉を案内した後の「そのままで」には、そのままにすると答える (直す前は、コーチが応えなかった)
    expect(second('#10 の習慣はやめるけど、コーチはやめないよ', 'そのままで')?.text).toBe(KEPT);
  });

  it('★ 計画の確認中は、今までどおり (「いいえ」「はい」のどちらでも、変えも確定もしない)', () => {
    for (const first of ['期限を早めて', '全部1週間延ばして']) {
      const asked = say(REVIEW, first);
      for (const line of ['いいえ', 'はい', 'そのままで', 'やめておく', '大丈夫です']) {
        const t = say(asked.state, line);
        expect([core(t.state), t.text.includes(KEPT), t.text.includes('どれにするかが決まらない')], `${first} → ${line}`).toEqual([core(REVIEW), false, false]);
      }
    }
  });
});

/**
 * 「#5 できなかった」の原因を聞いた後の「いいえ」「はい」(2026-12-27)。
 * 直す前は、「やめておく」「キャンセル」のほかの断りと、「はい」に、コーチが応えなかった。
 */
describe('ゴールコーチ: 原因の問いへの「いいえ」「はい」', () => {
  const ASKED = say(PLAN, '#5 できなかった').state;
  const STOPPED = '割るのをやめました。タスクはそのままです。';

  it('標本: 「#5 できなかった」は、割る前に原因を聞く (保留は #5)', () => {
    expect([ASKED.splitFor, JSON.stringify(ASKED.nodes) === JSON.stringify(PLAN.nodes)]).toEqual([5, true]);
  });

  it('★ 「いいえ」「そのままで」「割らなくていい」は、割るのをやめる返事 (直す前は、コーチが応えなかった)', () => {
    for (const line of ['いいえ', '大丈夫です', 'そのままで', 'やっぱりいいです', '違います', 'やめる', '結構です', '割らなくていい', '分けないでください', '時間が取れなかったので、割らないで', 'やめておく', 'キャンセル']) {
      const t = say(ASKED, line);
      expect([t.text, core(t.state), t.state.dueFor, t.suggestions], line).toEqual([STOPPED, core(PLAN), undefined, ['今日の予定', '全体を見せて']]);
      // 保留は閉じたので、続く「1」では割らない
      const after = coachTurn(t.state, '1', TODAY);
      expect(after === null || after.state === null ? core(PLAN) : core(after.state), `${line} → 1`).toBe(core(PLAN));
    }
  });

  it('★ 「はい」だけでは、どの原因かが決まらないので、割らずにもう一度聞く (その後の答えで割る)', () => {
    for (const line of ['はい', 'わかりました', 'お願いします']) {
      const t = say(ASKED, line);
      expect([t.text, core(t.state), t.suggestions], line).toEqual([
        'どの原因かが決まらないので、まだ何も変えていません。番号 (1〜3) か言葉で教えてください (やめるときは「キャンセル」)。',
        core(ASKED),
        ['大きすぎた', '時間が取れなかった', '何から始めるか分からなかった', 'キャンセル'],
      ]);
      for (const answer of ['1', String(t.suggestions[1])]) expect(say(t.state, answer).text, `${line} → ${answer}`).toContain('を 3 つに割りました');
      expect(say(t.state, 'キャンセル').text, line).toBe(STOPPED);
    }
  });

  it('★ 原因やほかの頼みが続く返事は、今までどおり (断りや「はい」だけとは読まない)', () => {
    for (const line of ['いや、時間が取れなかった', 'いいえ、大きすぎた', 'はい、大きすぎた', '割らなくていいと思ったけど、時間が取れなかった', '2']) expect(say(ASKED, line).text, line).toContain('を 3 つに割りました');
    const other = say(ASKED, 'いいえ、#4 は完了');
    expect(other.state.nodes.find((n) => n.id === 4)?.done).toBe(true);
    // 原因を聞いていないときの「割らなくていい」「はい」は、この読みではない
    const never = /割るのをやめました|どの原因か/u;
    for (const line of ['割らなくていい', 'はい']) {
      expect(say(ASKED, line).text, line).toMatch(never);
      expect(coachTurn(PLAN, line, TODAY)?.text ?? '', line).not.toMatch(never);
    }
  });
});
