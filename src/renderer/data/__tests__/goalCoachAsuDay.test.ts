/**
 * ゴールコーチ: **「あした」「あす」を、どの読みでも「明日」と同じ答えにする** (2026-12-28)。
 *
 * 直す前は、漢字の「明日」とひらがなの「あした」「あす」で、同じ頼みへの答えが割れていた (約 5,700 通りの言い方で測って、「あす」312 件・「あした」283 件)。
 * 原因は 2 つ —— 日を言う言葉の並びに「あす」(所により「あした」) が抜けていた所と、**「あした」の「した」「た」・「あす」の「す」を、文の終わりの字として読んでいた所**。
 *
 * - 「あしたが期日 #5 完了」「あしたが #5 完了」「あすが #5 完了」で、完了にしていた (「したが」「すが」を、言い終わった文・話のついでと読んだ)。何も変えずに聞き返す。
 * - 「#4 の期日を変える: あしたから3日後」で、期日を**今日から** 3 日後に変えていた (「たから」を、わけの「から」と読んだ)。日を聞き直す。
 * - 「あした #4 を1週間延ばして」「あすから #4 を1週間延ばして」で、確かめずに延ばしていた。「明日…」と同じく、どこから数えるかを聞く。
 * - 「あしたから期限を3か月延ばして」「あしたが期限を3か月延ばして」で、目標の期限を延ばしていた。「明日から…」「明日が…」と同じく、コーチは変えない。
 * - 期日を動かしたすぐ後の「あしたにして」「あすにして」に、応えなかった。「明日にして」と同じく、その日に直す。
 * - 「#4はあした完了予定です」(期日を聞いたまま)・「#5 をあす完了にして」・「進めて。あすから頑張ります」・「…延ばして。あすやる」も、「明日」と同じ答えにする。
 * - 字の並びの中の「あす」(「まあすぐ」「わあすごい」) と、言い終わった文 (「連絡したが」「終わった」)・わけの「から」(「忙しいから」) は、今までどおり。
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
const SEED = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす', '半年後', '1時間', '月次の売上', 'なし'];
const REVIEW = talk(null, SEED);
const PLAN = talk(REVIEW, ['進めて']);
const ASKING = talk(PLAN, ['#4 の期日を変えたい']);
const MOVED = talk(PLAN, ['#4 を1週間延ばして']);
const BASES: readonly (readonly [string, CoachState])[] = [['進行中', PLAN], ['確認中', REVIEW], ['期日を聞いたまま', ASKING], ['動かしたすぐ後', MOVED]];
const done = (s: CoachState, id: number): boolean => s.nodes.find((n) => n.id === id)?.done === true;
const due = (s: CoachState, id: number): string | null | undefined => s.nodes.find((n) => n.id === id)?.due;
const goalDue = (s: CoachState): string | null | undefined => s.nodes.find((n) => n.kind === 'goal')?.due;
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null]);
const UNCLEAR = 'まだ何も変えていません。\n#5 「一番大きい費用を 3 つ書き出す」は、いま未完了です。終わったら「#5 完了」、進まないときは「#5 できなかった」と話してください。';
const UNREAD = '#4 「直近 3 か月の売上と費用を一覧にする」の新しい期日を日付として読めませんでした';
const NOT_YET = '#4 「直近 3 か月の売上と費用を一覧にする」の期日は、まだ変えていません';
const DAYS = ['明日', 'あした', 'あす'] as const;
const flat = (v: string): string => v.replace(/明日|あした|あす/gu, 'D');
/** 日の言葉をそろえた返事 (言葉だけが違う返事を、同じと数える)。 */
const shape = (state: CoachState, line: string): string => {
  const t = coachTurn(state, line, TODAY);
  return t === null ? 'AI' : JSON.stringify([t.state === null ? null : kept(t.state), t.state?.dueFor ?? null, flat(t.text), t.suggestions.map(flat)]);
};

describe('ゴールコーチ: 「あした」「あす」を、どの読みでも「明日」と同じ答えにする', () => {
  it('標本: いまの期日と、「明日」と言ったときの答え', () => {
    expect([due(PLAN, 4), due(MOVED, 4), goalDue(PLAN)]).toEqual(['2027-02-08', '2027-02-15', '2027-06-24']);
    expect(say(PLAN, '明日が期日 #5 完了').text).toBe(UNCLEAR);
    expect(say(PLAN, '#4 の期日を変える: 明日から3日後').text.startsWith(UNREAD)).toBe(true);
    expect(due(say(MOVED, '明日にして').state, 4)).toBe('2026-12-25');
    expect(coachTurn(PLAN, '明日から期限を3か月延ばして', TODAY)).toBeNull();
  });

  it('★ 「あしたが期日 #5 完了」は、完了にしない (「したが」を、言い終わった文と読まない)', () => {
    for (const line of ['あしたが期日 #5 完了', 'あしたが締め切りの #5 完了', 'あしたがんばる #5 完了', 'あしたが #5 完了']) {
      const t = say(PLAN, line);
      expect([done(t.state, 5), kept(t.state) === kept(PLAN)], line).toEqual([false, true]);
      expect(shape(PLAN, line), line).toBe(shape(PLAN, line.replace('あした', '明日')));
      expect(shape(PLAN, line.replace('あした', 'あす')), line).toBe(shape(PLAN, line.replace('あした', '明日')));
    }
    for (const line of ['あしたが期日 #5 完了', 'あしたが #5 完了', 'あすが #5 完了']) expect(say(PLAN, line).text, line).toBe(UNCLEAR);
    // 言い終わった文 (「連絡したが」「確認しましたが」) の後ろは、今までどおり完了にする
    for (const line of ['連絡したが #5 完了', '確認したが、#5 は完了', '時間はかかったが #5 完了', '確認しましたが、#5 完了', '行きますが #5 完了', '急いでいるから #5 完了', '手間取ったけど #5 完了', '来週話すが #5 完了', 'そういえば遅れたが #5 完了', '明日に延期したが今日 #5 完了', '来週に変更したが結局 #5 完了', 'あしたやると返事したが先に #5 完了']) expect(done(say(PLAN, line).state, 5), line).toBe(true);
  });

  it('★ 「あしたから3日後」「あすから3日後」で、期日を今日から 3 日後に変えない (日を聞き直す)', () => {
    for (const [name, base] of BASES) {
      for (const d of DAYS) {
        const t = say(base, `#4 の期日を変える: ${d}から3日後`);
        expect([due(t.state, 4), t.text.startsWith(UNREAD)], `${name}: ${d}`).toEqual([due(base, 4), true]);
      }
    }
    for (const line of ['#4 の期日を変える: あしたから1週間後', '#4 の期日を変える: あすから10日後']) expect([due(say(PLAN, line).state, 4), say(PLAN, line).text.startsWith(UNREAD)], line).toEqual(['2027-02-08', true]);
    // わけの「から」(「忙しいから3日後」) は、今までどおり今日から数える。ほかの物から数える日 (「会議から3日後」) は、今までどおり聞き直す
    expect(due(say(PLAN, '#4 の期日を変える: 忙しいから3日後').state, 4)).toBe('2026-12-27');
    expect(say(PLAN, '#4 の期日を変える: 会議から3日後').text.startsWith(UNREAD)).toBe(true);
  });

  it('★ 「あした #4 を1週間延ばして」「あすから #4 を1週間延ばして」は、確かめずに延ばさない (「明日…」と同じ)', () => {
    for (const lead of ['D ', 'Dから ', 'Dから、', 'Dは ']) {
      for (const d of DAYS) {
        const line = `${lead.replace('D', d)}#4 を1週間延ばして`;
        const t = say(PLAN, line);
        expect([due(t.state, 4), kept(t.state) === kept(PLAN)], line).toEqual(['2027-02-08', true]);
        expect(shape(PLAN, line), line).toBe(shape(PLAN, `${lead.replace('D', '明日')}#4 を1週間延ばして`));
      }
    }
    expect(say(PLAN, 'あした #4 を1週間延ばして').text.startsWith(NOT_YET)).toBe(true);
    expect(say(PLAN, 'あすから #4 を1週間延ばして').text.startsWith(NOT_YET)).toBe(true);
    // 言い終わった文・わけの後ろは、今までどおり延ばす
    for (const line of ['終わった #4 を1週間延ばして', '忙しいから #4 を1週間延ばして', '出張が入ったから #4 を1週間延ばして', 'あしたから出張なので #4 を1週間延ばして', 'あすは忙しいから #4 を1週間延ばして']) expect(due(say(PLAN, line).state, 4), line).toBe('2027-02-15');
  });

  it('★ 「あしたから期限を3か月延ばして」で、目標の期限を延ばさない (「明日から…」と同じく、コーチは変えない)', () => {
    for (const d of DAYS) expect(coachTurn(PLAN, `${d}から期限を3か月延ばして`, TODAY), d).toBeNull();
    // 「あしたが」の「たが」を、言い終わった文 (「頑張ったが」) と読まない
    for (const d of DAYS) expect(coachTurn(PLAN, `${d}が期限を3か月延ばして`, TODAY), d).toBeNull();
    // わけの後ろは、今までどおり延ばす
    for (const line of ['忙しいから期限を3か月延ばして', 'あすから忙しいので期限を3か月延ばして', 'あしたから始めます。期限を3か月延ばして', '頑張ったが期限を3か月延ばして', 'あしたが期日だが期限を3か月延ばして']) expect(goalDue(say(PLAN, line).state), line).toBe('2027-09-24');
  });

  it('★ 期日を動かしたすぐ後の「あしたにして」「あすにして」は、その日に直す (「明日にして」と同じ)', () => {
    for (const frame of ['Dにして', 'Dにしてください', 'Dにします', 'Dへ変えて', 'はい、Dにして', '忙しかった。Dにして', '時間が取れなかった。Dにします', 'Dに延ばして', 'Dまで延ばして', '今日は忙しくてできなかったのでDに延ばして']) {
      for (const d of ['あした', 'あす']) {
        expect(shape(MOVED, frame.replace('D', d)), frame.replace('D', d)).toBe(shape(MOVED, frame.replace('D', '明日')));
      }
    }
    for (const line of ['あしたにして', 'あすにして', 'はい、あすにして', 'あしたにしてください']) expect(due(say(MOVED, line).state, 4), line).toBe('2026-12-25');
    expect(due(say(MOVED, 'あさってにして').state, 4)).toBe('2026-12-26');
    expect(shape(MOVED, 'あさってにして')).toBe(shape(MOVED, '明後日にして'));
    // 動かしたすぐ後でなければ、何の日か決まらないので、今までどおりコーチは変えない
    for (const d of DAYS) expect(coachTurn(PLAN, `${d}にして`, TODAY)?.state == null || kept(coachTurn(PLAN, `${d}にして`, TODAY)?.state as CoachState) === kept(PLAN), d).toBe(true);
  });

  it('★ 期日を聞いたままの「#4はあした完了予定です」は、その日にする (「明日完了予定」と同じ)', () => {
    for (const d of DAYS) expect(due(say(ASKING, `#4は${d}完了予定です`).state, 4), d).toBe('2026-12-25');
    for (const d of ['あした', 'あす']) expect(shape(ASKING, `#4は${d}完了予定です`), d).toBe(shape(ASKING, '#4は明日完了予定です'));
    expect(due(say(ASKING, '#4はあさって完了予定です').state, 4)).toBe('2026-12-26');
    expect(shape(ASKING, '#4はあさって完了予定です')).toBe(shape(ASKING, '#4は明後日完了予定です'));
  });

  it('★ 「#5 をあす完了にして」「進めて。あすから頑張ります」「…延ばして。あすやる」も、「明日」と同じ', () => {
    for (const base of [PLAN, REVIEW]) {
      expect(due(say(base, '#5 をあす完了にして').state, 5)).toBe('2026-12-25');
      expect(shape(base, '#5 をあす完了にして')).toBe(shape(base, '#5 を明日完了にして'));
    }
    expect(say(REVIEW, '進めて。あすから頑張ります').state.phase).toBe('active');
    expect(shape(REVIEW, '進めて。あすから頑張ります')).toBe(shape(REVIEW, '進めて。明日から頑張ります'));
    // 頼みの後ろに日の話が続くなら、確かめる (「あすやる」を、添えただけの話と読まない)
    for (const d of DAYS) expect([due(say(PLAN, `#4 を1週間延ばして。${d}やる`).state, 4), say(PLAN, `#4 を1週間延ばして。${d}やる`).text.startsWith(NOT_YET)], d).toEqual(['2027-02-08', true]);
    for (const d of DAYS) expect(say(REVIEW, `#4 は${d}から進めます`).state.dueFor !== undefined, d).toBe(true);
    expect(shape(REVIEW, '#4 はあすから進めます')).toBe(shape(REVIEW, '#4 は明日から進めます'));
  });

  it('★ どの言い回しでも、「あした」「あす」は「明日」と同じ答え (進行中・確認中・期日を聞いたまま・動かしたすぐ後)', () => {
    const HEADS = ['D', 'Dに', 'Dまでに', 'Dから', 'Dは', 'Dにして', 'Dに延ばして', 'D完了予定です', 'Dが期日', 'Dやります', 'Dから3日後', 'Dから始める', 'Dには終わります', 'D完了'];
    const FRAMES = ['{h}', '#4 を{h}', '#4 は{h}', '#4 の期日を変える: {h}', '{h} #5 完了', '{h}。#5 完了', '{h}期限を3か月延ばして', '{h} #4 を1週間延ばして', '忙しかった。{h}', '進めて。{h}'];
    const lines = FRAMES.flatMap((f) => HEADS.map((h) => f.replace('{h}', h)));
    expect(lines.length).toBe(140);
    for (const [name, base] of BASES) {
      for (const line of lines) {
        const [tomorrow, ashita, asu] = DAYS.map((d) => shape(base, line.replace('D', d)));
        expect(ashita, `${name}: ${line} (あした)`).toBe(tomorrow);
        expect(asu, `${name}: ${line} (あす)`).toBe(tomorrow);
      }
    }
  });

  it('★ 「あす」の後ろに動く言葉が続く形 (「あすやる #5 完了にします」「あすこそ…」) も、完了にしない (「明日…」と同じ)', () => {
    for (const frame of ['Dやる #5 完了にします', 'Dこそ #5 完了にする', 'Dやる分の #5 を完了にして', 'Dやります。#5 完了にして']) {
      const line = frame.replace('D', 'あす');
      expect(shape(PLAN, line), line).toBe(shape(PLAN, frame.replace('D', '明日')));
      expect(shape(PLAN, frame.replace('D', 'あした')), frame).toBe(shape(PLAN, frame.replace('D', '明日')));
    }
    for (const line of ['あすやる #5 完了にします', 'あすこそ #5 完了にする', 'あすやる分の #5 を完了にして']) expect([done(say(PLAN, line).state, 5), say(PLAN, line).text], line).toEqual([false, UNCLEAR]);
  });

  it('字の並びの中の「あす」は、今までどおり日として読まない', () => {
    for (const line of ['まあすぐ終わるので #5 完了', 'じゃあすぐに #5 完了', 'わあすごい #5 完了', 'さあすすめよう。#5 完了', 'ああすればよかった。#5 完了']) expect(done(say(PLAN, line).state, 5), line).toBe(true);
    // 「まあすぐ」「じゃあすぐ」の後ろの頼みは、確かめずに行う (日の話と読まない)
    for (const line of ['まあすぐ終わるから #4 を1週間延ばして', 'じゃあすぐやるので #4 を1週間延ばして']) expect(due(say(PLAN, line).state, 4), line).toBe('2027-02-15');
  });
});
