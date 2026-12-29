/**
 * ゴールコーチ: **使い方を尋ねる話** (「完了にするには？」「期日を変える方法を教えて」「どうやってタスクを追加するの？」「何て言えばいい？」) (2026-12-28)。
 *
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。「タスクの追加方法を教えて」は、「方法を教えて」というタスクを足していた。
 *
 * - 何も変えずに、その事の言い方を答える。言い方は、いまの計画でそのまま話すと効く物だけ (読むだけの言い方と「元に戻して」は、そのまま出す)。
 * - 計画の確認中は、確認中に使える言い方だけを出す。使える言い方が無い事 (完了・追加・名前・今日の予定) は、確定した後にできると言う。
 * - 行う事の言葉が無い問い (「目標を達成するには？」「締め切りを守るには？」)・番号を言った話は、読まない。前からの読み (優先度・習慣・終了・やり直し・目標) は、そのまま。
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
const HEAD = 'こう話すと、できます (例の番号は、いまの計画の物です。番号は「全体を見せて」で分かります)。';
const LATER = 'その事は、計画を確定した後にできます (「進めて」で確定します)。';
/** 計画・答え・今日の予定・聞いたままの事。 */
const kept = (s: CoachState): string => JSON.stringify([s.nodes, s.answers, s.phase, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
/** 返事に並んだ言い方 (「・呼び名: 「言い方」」の行)。 */
const waysOf = (text: string): readonly (readonly [string, string])[] => text.split('\n').flatMap((l) => { const m = /^・(.+?): 「(.+)」$/u.exec(l); return m === null ? [] : [[String(m[1]), String(m[2])] as const]; });
/** 読むだけの言い方・前の変更が要る言い方 (話しても、計画は変わらない)。 */
const READS = ['元に戻して', '全体を見せて', '今日の予定', '進み具合を教えて', '何が残ってる？', '目標を変えたい'];

describe('ゴールコーチ: 使い方を尋ねる話', () => {
  it('その事の言い方を答える。何も変えない。並べた言い方は、そのまま話すと効く', () => {
    const asks: readonly (readonly [string, readonly string[]])[] = [
      ['完了にするには？', ['終わったとき', '進まなかったとき']],
      ['どうやって完了にするの？', ['終わったとき', '進まなかったとき']],
      ['完了の仕方を教えて', ['終わったとき', '進まなかったとき']],
      ['どうやったら完了にできる？', ['終わったとき', '進まなかったとき']],
      ['タスクが終わったらどうしたらいい？', ['終わったとき', '進まなかったとき']],
      ['完了にするにはなんて打てばいい？', ['終わったとき', '進まなかったとき']],
      ['タスクが終わったらどうすればいい？', ['終わったとき', '進まなかったとき']],
      ['期日を変えるには？', ['いまの期日から延ばす', '日を決める']],
      ['期日の変え方を教えて', ['いまの期日から延ばす', '日を決める']],
      ['締め切りを延ばす方法を教えて', ['いまの期日から延ばす', '日を決める']],
      ['タスクを追加するには？', ['タスクを足す']],
      ['どうやってタスクを追加するの？', ['タスクを足す']],
      ['タスクを消すには？', ['計画から外す', '今日だけ外す']],
      ['時間を変えるにはどうすればいい？', ['タスクの時間を変える', '1 日に使える時間を変える', '今日だけ短くする']],
      ['名前を変える方法は？', ['名前を変える']],
      ['今日は休むにはどうしたらいい？', ['1 つ外す', 'ぜんぶ休む', '時間を短くする']],
      ['元に戻すには？', ['すぐ前の変更を戻す (変えたすぐ次に話します)', '最初から作り直す (いままでの答えと計画を消します)']],
      ['間違えたときはどうする？', ['すぐ前の変更を戻す (変えたすぐ次に話します)', '最初から作り直す (いままでの答えと計画を消します)']],
      ['計画を確認するには？', ['計画の全体', '今日やること', '進み具合', '残りのタスク']],
    ];
    for (const [ask, names] of asks) {
      const t = say(PLAN, ask);
      expect(t.text.startsWith(`${HEAD}\n・`), ask).toBe(true);
      expect(waysOf(t.text).map(([name]) => name), ask).toEqual(names);
      expect(kept(t.state), ask).toBe(kept(PLAN));
      expect(t.suggestions, ask).toEqual(['全体を見せて', '今日の予定']);
      for (const [, way] of waysOf(t.text)) {
        if (way === 'やり直し' || way === '元に戻して') continue;
        const next = coachTurn(t.state, way, TODAY);
        expect(next === null ? null : next.state === null ? null : READS.includes(way) || kept(next.state) !== kept(PLAN), `${ask} → ${way}`).toBe(true);
      }
    }
    expect(say(PLAN, '完了にするには？').text).toBe(`${HEAD}\n・終わったとき: 「#4 完了」\n・進まなかったとき: 「#4 できなかった」`);
    expect(say(PLAN, 'タスクを追加するには？').text).toBe(`${HEAD}\n・タスクを足す: 「追加: 見積書を送る」`);
  });

  it('例の番号は、今日の予定の最初の物。聞いたままの事は、取り下げる', () => {
    const rested = say(PLAN, '今日は #4 をやらない').state;
    expect(say(rested, '完了にするには？').text).toBe(`${HEAD}\n・終わったとき: 「#5 完了」\n・進まなかったとき: 「#5 できなかった」`);
    expect(waysOf(say(say(PLAN, '使える時間を3時間に変えて').state, '時間を変えるには？').text).map(([name]) => name)).toEqual(['タスクの時間を変える', '1 日に使える時間を変える', '今日だけ短くする']);
    const moved = say(PLAN, '#4 を1週間延ばして').state;
    expect(moved.dueMoved).toBeDefined();
    expect(say(moved, 'タスクを追加するには？').state.dueMoved).toBeUndefined();
  });

  it('「元に戻して」は、変えたすぐ次に話すと戻る。完了を取り消す言い方は、済んだ物が在るときだけ出す', () => {
    const done = say(PLAN, '#4 完了').state;
    expect(kept(say(done, '元に戻して').state)).toBe(kept(PLAN));
    const t = say(done, '元に戻すには？');
    expect(waysOf(t.text).map(([, way]) => way)).toEqual(['元に戻して', '#4 取り消し', 'やり直し']);
    expect(say(talk(done, ['今日の予定']), '#4 取り消し').state.nodes.find((n) => n.id === 4)?.done).toBe(false);
    expect(waysOf(say(PLAN, '元に戻すには？').text).map(([, way]) => way)).toEqual(['元に戻して', 'やり直し']);
  });

  it('計画の確認中は、確認中に使える言い方だけを出す。使える言い方が無い事は、確定した後にできると言う (その後の「はい」では、確定しない)', () => {
    for (const ask of ['完了にするには？', 'タスクを追加するには？', '名前を変える方法は？', '今日は休むにはどうしたらいい？']) {
      const t = say(REVIEW, ask);
      expect(t.text, ask).toBe(LATER);
      expect(t.suggestions, ask).toEqual(['進めて', '見直して', 'やり直し']);
      expect(kept(t.state), ask).toBe(kept(REVIEW));
      expect(say(t.state, 'はい').state.phase, ask).toBe('review');
      expect(say(t.state, '進めて').state.phase, ask).toBe('active');
    }
    const names: readonly (readonly [string, readonly string[]])[] = [
      ['期日を変えるには？', ['いまの期日から延ばす', '日を決める']],
      ['タスクを消すには？', ['計画から外す']],
      ['時間を変えるにはどうすればいい？', ['1 日に使える時間を変える']],
      ['計画を確認するには？', ['計画の全体']],
    ];
    for (const [ask, want] of names) {
      const t = say(REVIEW, ask);
      expect(waysOf(t.text).map(([name]) => name), ask).toEqual(want);
      expect(kept(t.state), ask).toBe(kept(REVIEW));
      expect(say(t.state, 'はい').state.phase, ask).toBe('review');
      for (const [, way] of waysOf(t.text)) expect(READS.includes(way) || kept(say(t.state, way).state) !== kept(REVIEW), `${ask} → ${way}`).toBe(true);
    }
  });

  it('「何て言えばいい？」「どう話せばいいですか」には、使える言い方の一覧を答える', () => {
    for (const ask of ['何て言えばいい？', 'どう話せばいいですか', 'コーチには何て言えばいいの？', 'なんて言えばいいでしょうか']) {
      const t = say(PLAN, ask);
      expect(t.text.startsWith('使える言い方: かぎかっこの中を、そのまま話せます。\n📅 見る: 「今日の予定」'), ask).toBe(true);
      expect(kept(t.state), ask).toBe(kept(PLAN));
    }
    expect(say(REVIEW, '何て言えばいい？').text.startsWith('使える言い方: ')).toBe(true);
    expect(coachTurn(PLAN, '部長には何て言えばいい？', TODAY)).toBeNull();
  });

  it('行う事の言葉が無い問い・ほかの話は、読まない (コーチが応えない)', () => {
    for (const line of ['Asanaのタスクを完了にするには？', '仕事が終わったらどうすればいい？', 'Slackのタスクを消す方法は？', 'スマホでタスクを追加するには？', '#4 と #5 の時間を変えるには？', '#99 の名前を変える方法は？', '目標を達成するには？', '予定を追加するには？', '完了にしたはずなのに', '期日を変えたばかり', 'タスクを消したくない', '時間を変えたくない', '名前を変えるのはやめた', '何て言えばいいか、上司に聞く文面を作って', '売上を上げる方法を教えて', 'タスクを早く終わらせるには？', '締め切りを守るには？', '時間を作るにはどうしたらいい？', 'やり方がわからない', '期日を変えるには、まず上司に相談したほうがいいと思うので、その文面を一緒に考えてほしいです', '完了にするコツは']) {
      expect(coachTurn(PLAN, line, TODAY), line).toBeNull();
    }
  });

  it('前からの読みは、そのまま (番号を言った話・優先度・習慣・終了・やり直し・目標)', () => {
    expect(say(PLAN, '#4 を完了にするには？').text.startsWith('まだ何も変えていません。\n#4 ')).toBe(true);
    expect(say(PLAN, '優先度を上げるには？').text.startsWith('番号を付けて教えてください。')).toBe(true);
    expect(say(PLAN, '習慣にするには？').text.startsWith('番号を付けて教えてください。')).toBe(true);
    expect(say(PLAN, 'コーチをやめるには？').text.startsWith('コーチは終了していません。')).toBe(true);
    expect(say(PLAN, '計画を作り直すには？').text.startsWith('まだやり直していません。')).toBe(true);
    expect(say(PLAN, '目標を変えるには？').text.startsWith('変える内容をコロンの後ろに書いてください。')).toBe(true);
    expect(say(REVIEW, '売上を上げる方法を教えて').text.startsWith('計画の確認中です。')).toBe(true);
    expect(say(PLAN, '完了にする').text.startsWith('どのタスクのことか、番号を付けて話してください。')).toBe(true);
  });

  it('「タスクの追加方法を教えて」は、タスクを足さない (足す頼みは、今までどおり足す)', () => {
    for (const ask of ['タスクの追加方法を教えて', '追加方法は？', '追加方法を教えて', 'タスクの追加の仕方を教えて', '追加のやり方がわからない', '追加方法', '追加のしかたを知りたい', '追加方法って？', '追加方法が分からない', '追加やり方は']) {
      const t = coachTurn(PLAN, ask, TODAY);
      expect(t === null ? kept(PLAN) : kept(t.state as CoachState), ask).toBe(kept(PLAN));
    }
    expect(say(PLAN, 'タスクの追加方法を教えて').text).toBe(`${HEAD}\n・タスクを足す: 「追加: 見積書を送る」`);
    const titles = (s: CoachState): readonly string[] => s.nodes.filter((n) => n.id > 18).map((n) => n.title);
    expect(titles(say(PLAN, '追加: 方法を調べる').state)).toEqual(['方法を調べる']);
    expect(titles(say(PLAN, '追加 方法を教えてもらう').state)).toEqual(['方法を教えてもらう']);
    expect(titles(say(PLAN, '方法の比較表を追加して').state)).toEqual(['方法の比較表']);
    expect(titles(say(PLAN, '追加方法の比較表を作る').state)).toEqual(['方法の比較表を作る']);
  });
});
