/**
 * ゴールコーチ: **タスクの時間と名前を変える 1 手** (「#4 を30分にして」「#4 の名前を変える: …」) (2026-12-28)。
 *
 * 直す前は、どの言い方にもコーチが応えなかった (タスクの時間と名前は、作った後に変える手が無かった)。
 *
 * - 時間は 5〜45 分 (保存値が読める幅)。幅の外・完了した物・タスクでない番号には、何も変えずに答える。
 * - 名前は、言ったままの字で受ける (: の後ろか、「」の中)。日の言葉を日付に書き換えない。
 * - 話のぜんぶがその頼みのときだけ読む。問い・打ち消し・番号だけで言う「#4 を「…」に変えて」は読まない。
 * - 変えた後は、返事に書いた言い方でも、すぐ次の「元に戻して」でも戻せる。
 */
import { describe, expect, it } from 'vitest';
import { coachTurn, sanitizeCoachState, type CoachState, type CoachTurn } from '../goalCoach';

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
const OLD = '直近 3 か月の売上と費用を一覧にする';
const node = (s: CoachState, id: number) => s.nodes.find((n) => n.id === id);
/** #id の欄を 1 つだけ変えた計画 (ほかは、PLAN のまま)。 */
const withNode = (id: number, patch: object): string => JSON.stringify(PLAN.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)));
const nodesOf = (s: CoachState): string => JSON.stringify(s.nodes);
const UNCHANGED = nodesOf(PLAN);
const SET_30 =
  `#4 「${OLD}」の時間を 40分 から 30分 に変えました。期日は変えていません。\n戻すなら「#4 を 40分にする」と話してください。\n\n📅 2026-12-24 の予定 (使える時間 60 分のうち 50 分)\n☐ #4 ${OLD} (30分・〜2027-02-08)\n☐ #5 一番大きい費用を 3 つ書き出す (20分・〜2027-02-08)\n`;

describe('ゴールコーチ: タスクの時間を変える', () => {
  it('★ 「#4 を30分にして」で、そのタスクの時間だけが変わる (直す前は、コーチが応えなかった)', () => {
    for (const line of ['#4 を30分にして', '#4 を30分に変えて', '#4 を 30 分にする', '#4 の時間を30分に', '#4 の所要時間を30分に変更してください', '#4 は30分に', '4番を30分にして', 'タスク4を30分にしたい', '＃４を３０分にして。', '#4 を30分間にしてください']) {
      const t = say(PLAN, line);
      expect([nodesOf(t.state), t.text.startsWith(SET_30), t.suggestions[0]], line).toEqual([withNode(4, { minutes: 30 }), true, '#4 を 40分にする']);
    }
  });

  it('幅の端 (5 分・45 分) は受け、外 (4 分・46 分・1 時間) は、何も変えずに幅を言う', () => {
    expect(node(say(PLAN, '#4 を5分にして').state, 4)?.minutes).toBe(5);
    expect(node(say(PLAN, '#4 を45分にして').state, 4)?.minutes).toBe(45);
    const over = `タスクの時間は、5〜45 分で言ってください (#4 「${OLD}」は、いま 40分)。もっと掛かる作業は、「追加: ○○」でタスクを分けて足せます。何も変えていません。`;
    for (const line of ['#4 を46分にして', '#4 を1時間にして', '#4 を2時間にして', '#4 を1時間半にして', '#4 を1時間10分にして', '#4 を999分にして', '#4 を10分長くして']) {
      const t = say(PLAN, line);
      expect([t.text, nodesOf(t.state), t.suggestions], line).toEqual([over, UNCHANGED, ['今日の予定', '全体を見せて']]);
    }
    for (const line of ['#4 を4分にして', '#4 を0分にして', '#4 を40分短くして', '#4 を1時間短くして']) {
      const t = say(PLAN, line);
      expect([t.text, nodesOf(t.state)], line).toEqual([`タスクの時間は、5〜45 分で言ってください (#4 「${OLD}」は、いま 40分)。何も変えていません。`, UNCHANGED]);
    }
  });

  it('時間と分で言う形は、分に直して読む (「0時間30分」「0時間半」)', () => {
    expect(node(say(PLAN, '#4 を0時間30分にして').state, 4)?.minutes).toBe(30);
    expect(node(say(PLAN, '#4 を0時間半にして').state, 4)?.minutes).toBe(30);
    expect(node(say(PLAN, '#4 を0時間20分にして').state, 4)?.minutes).toBe(20);
  });

  it('「10分短くして」「5分長くして」は、いまの時間から動かす', () => {
    expect(nodesOf(say(PLAN, '#4 を10分短くして').state)).toBe(withNode(4, { minutes: 30 }));
    expect(nodesOf(say(PLAN, '#4 の時間を5分長くする').state)).toBe(withNode(4, { minutes: 45 }));
    expect(nodesOf(say(PLAN, '#5 を5分長くしてください').state)).toBe(withNode(5, { minutes: 25 }));
  });

  it('同じ時間・完了した物・タスクでない番号・無い番号には、何も変えずに答える', () => {
    const cases: readonly (readonly [CoachState, string, string, readonly string[]])[] = [
      [PLAN, '#4 を40分にして', '#4 は、もう 40分 です。何も変えていません。', ['今日の予定', '全体を見せて']],
      [PLAN, '#3 を30分にして', '#3 は、タスクではありません (名前と時間を変えられるのは、タスクだけです)。何も変えていません。', ['全体を見せて']],
      [PLAN, '#99 を30分にして', '99 番のタスクは、計画にありません。「全体を見せて」で番号を確かめてください。何も変えていません。', ['全体を見せて']],
      [talk(PLAN, ['#4 完了']), '#4 を30分にして', '#4 は、すでに完了しているので、時間は変えません。何も変えていません。', ['今日の予定', '全体を見せて']],
    ];
    for (const [from, line, text, chips] of cases) {
      const t = say(from, line);
      expect([t.text, t.suggestions, nodesOf(t.state)], line).toEqual([text, chips, nodesOf(from)]);
    }
  });

  it('新しい時間を言わない頼みには、いまの時間を言って聞く。出した言い方は、そのまま話すと効く', () => {
    for (const line of ['#4 の時間を変えたい', '#4 の時間を変更して', '#4 の所要時間を直したいです']) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, nodesOf(t.state)], line).toEqual([`#4 「${OLD}」は、いま 40分 です。何分にしますか？ 「#4 を 15分にする」のように話してください (5〜45 分)。何も変えていません。`, ['#4 を 15分にする', '#4 を 30分にする', '今日の予定'], UNCHANGED]);
    }
    // いまと同じ時間は、候補に出さない (#6 は 30 分)
    const six = say(PLAN, '#6 の時間を変えたい');
    expect(six.suggestions).toEqual(['#6 を 15分にする', '#6 を 45分にする', '今日の予定']);
    expect(node(say(six.state, String(six.suggestions[1])).state, 6)?.minutes).toBe(45);
  });

  it('★ 戻し方: 返事に書いた言い方でも、すぐ次の「元に戻して」でも、変える前に戻る', () => {
    const changed = say(PLAN, '#4 を30分にして');
    expect(nodesOf(say(changed.state, String(changed.suggestions[0])).state)).toBe(UNCHANGED);
    const back = say(changed.state, '元に戻して');
    expect([nodesOf(back.state), back.text.startsWith(`↩ ひとつ前の状態に戻しました (#4 「${OLD}」を変える前に戻しました)。`)]).toEqual([UNCHANGED, true]);
  });

  it('期日を聞かれている途中でも読み、聞いた印は外す (後の「はい」で期日を動かさない・「元に戻して」で戻る)', () => {
    const asked = say(PLAN, '#4 を30分延ばして');
    expect(asked.state.dueFor).toBeDefined();
    const t = say(asked.state, '#4 を30分にして');
    expect([t.state.dueFor, nodesOf(t.state)]).toEqual([undefined, withNode(4, { minutes: 30 })]);
    expect(nodesOf(say(t.state, '元に戻して').state)).toBe(UNCHANGED);
  });

  it('変えた後の状態は、保存して読み直せる', () => {
    for (const line of ['#4 を5分にして', '#4 を45分にして', `#4 の名前を変える: ${'長'.repeat(200)}`]) {
      const s = say(PLAN, line).state;
      expect(nodesOf(sanitizeCoachState(JSON.parse(JSON.stringify(s))) as CoachState), line).toBe(nodesOf(s));
    }
  });
});

describe('ゴールコーチ: タスクの名前を変える', () => {
  const NEW = '先月の売上を数える';
  const RENAMED = `#4 の名前を「${OLD}」から「${NEW}」に変えました。期日も時間も変えていません。\n戻すなら「#4 の名前を変える: ${OLD}」と話してください。`;

  it('★ 「#4 の名前を変える: …」「#4 の名前を「…」に変えて」で、そのタスクの名前だけが変わる (直す前は、コーチが応えなかった)', () => {
    const lines = [
      `#4 の名前を変える: ${NEW}`,
      `#4 の名前: ${NEW}`,
      `#4 のタイトルを変更：${NEW}`,
      `4番の題名を書き換える: ${NEW}`,
      `#4 の名前を変えてください: ${NEW}`,
      `タスク4の件名は: ${NEW}`,
      `#4 の名前を「${NEW}」に変えて`,
      `#4 のタイトルは『${NEW}』にしてください`,
      `#4 の名前を「${NEW}」に書き換えて。`,
      `#4 の名称を「${NEW}」に`,
      `#4 の名前を「${NEW}」へ変更お願いします`,
    ];
    for (const line of lines) {
      const t = say(PLAN, line);
      expect([nodesOf(t.state), t.text, t.suggestions], line).toEqual([withNode(4, { title: NEW }), RENAMED, ['今日の予定', '全体を見せて']]);
    }
  });

  it('★ 新しい名前は、言ったままの字で受ける (日の言葉を日付にしない・大文字と全角を変えない・中の「」と : を残す)', () => {
    expect(node(say(PLAN, '#4 の名前を変える: 来週の月曜の Excel 会議 ＡＢＣ').state, 4)?.title).toBe('来週の月曜の Excel 会議 ＡＢＣ');
    expect(node(say(PLAN, '#4 の名前を「来月末までの Excel 集計」に変えて').state, 4)?.title).toBe('来月末までの Excel 集計');
    expect(node(say(PLAN, '#4 の名前を「会議: 「見積」の準備」に変えて').state, 4)?.title).toBe('会議: 「見積」の準備');
    expect(node(say(PLAN, '#4 の名前を変える: 「見積書」を送る').state, 4)?.title).toBe('「見積書」を送る');
    // 話の終わりの日の言葉も、日付に書き換えない (1 日に決まらない言い方でも、聞き返さずに受ける)
    expect(node(say(PLAN, '#4 の名前を変える: 提出は来週の月曜').state, 4)?.title).toBe('提出は来週の月曜');
    expect(node(say(PLAN, '#4 の名前を「納品は3月上旬」に変えて').state, 4)?.title).toBe('納品は3月上旬');
    // 期日は変わらない
    expect(node(say(PLAN, '#4 の名前を変える: 3月5日の会議の準備').state, 4)?.due).toBe('2027-02-08');
  });

  it('長すぎる名前は 160 字に詰める。空白は 1 つにそろえる', () => {
    const t = node(say(PLAN, `#4 の名前を変える: ${'長'.repeat(200)}`).state, 4)?.title ?? '';
    expect([Array.from(t).length, t.endsWith('…')]).toEqual([160, true]);
    expect(node(say(PLAN, '#4 の名前を変える:   見積書を\n  送る  ').state, 4)?.title).toBe('見積書を 送る');
  });

  it('新しい名前を言わない頼み・空の名前・同じ名前には、何も変えずに答える', () => {
    const ask = `#4 「${OLD}」の新しい名前を、「#4 の名前を変える: 新しい名前」のように、: の後ろに書いてください。何も変えていません。`;
    for (const line of ['#4 の名前を変える', '#4 の名前を変えたい', '#4 のタイトルを変更してください', '#4 の名前を書き換えたい', '#4 の名前を変える:', '#4 の名前を変える: 　 ', '#4 の名前を「」に変えて', '#4 の名前を「 。」に変えて']) {
      const t = say(PLAN, line);
      expect([t.text, t.suggestions, nodesOf(t.state)], line).toEqual([ask, ['今日の予定', '全体を見せて'], UNCHANGED]);
    }
    const same = say(PLAN, `#4 の名前を変える: ${OLD}`);
    expect([same.text, nodesOf(same.state)]).toEqual(['#4 は、もうその名前です。何も変えていません。', UNCHANGED]);
  });

  it('完了したタスクの名前も変えられる。タスクでない番号・無い番号は、変えない', () => {
    const done = talk(PLAN, ['#4 完了']);
    expect(node(say(done, `#4 の名前を変える: ${NEW}`).state, 4)).toEqual({ ...node(done, 4), title: NEW });
    expect(say(PLAN, `#2 の名前を変える: ${NEW}`).text).toBe('#2 は、タスクではありません (名前と時間を変えられるのは、タスクだけです)。何も変えていません。');
    expect(say(PLAN, `#99 の名前を「${NEW}」に変えて`).text).toBe('99 番のタスクは、計画にありません。「全体を見せて」で番号を確かめてください。何も変えていません。');
    expect(nodesOf(say(PLAN, `#2 の名前を変える: ${NEW}`).state)).toBe(UNCHANGED);
  });

  it('★ 戻し方: 返事に書いた言い方でも、すぐ次の「元に戻して」でも、変える前に戻る (名前に日の言葉が在っても)', () => {
    const dated = say(PLAN, '#4 の名前を変える: 来週の月曜の会議の準備');
    const again = say(dated.state, `#4 の名前を変える: ${NEW}`);
    expect(again.text).toContain('戻すなら「#4 の名前を変える: 来週の月曜の会議の準備」と話してください。');
    expect(nodesOf(say(again.state, '#4 の名前を変える: 来週の月曜の会議の準備').state)).toBe(nodesOf(dated.state));
    expect(nodesOf(say(dated.state, `#4 の名前を変える: ${OLD}`).state)).toBe(UNCHANGED);
    expect(nodesOf(say(dated.state, '元に戻して').state)).toBe(UNCHANGED);
  });
});

describe('ゴールコーチ: タスクの時間と名前を変える話として読まない物', () => {
  it('★ 問い・打ち消し・ほかの話は、タスクの時間も名前も変えない', () => {
    const lines = [
      '#4 を30分にしてもいい？',
      '#4 を30分にしないで',
      '#4 を30分にしたら終わる？',
      '#4 は30分で終わる',
      '#4 を30分にして、#5 を完了',
      '部長に #4 を30分にしてと言われた',
      '#4 と #5 を30分にして',
      '#4 を30分延ばして',
      '4を30分にして',
      '#4 の時間',
      '#4 の時間は？',
      '#4 の時間を教えて',
      '#4 の名前',
      '#4 の名前は？',
      '#4 の名前を教えて',
      '#4 の名前を「先月」にしないで',
      '#4 の名前を「先月」にしてもいい？',
      '#4 の名前を「先月」に変えたら分かりやすい？',
      '部長が #4 の名前を「先月」に変えてと言った',
      '#4 を「先月の売上を数える」に変えて',
      '名前を変える: 先月の売上を数える',
      'ついでに #4 を30分にして',
      'ついでに #4 を10分短くして',
      '#4 を10分短くしてもいい？',
      'ついでに #4 の時間を変えたい',
      'ついでに #4 の名前を変えたい',
      'ついでに #4 の名前を「先月」に変えて',
      'ついでに #4 の名前を変える: 先月',
    ];
    const brief = (s: CoachState | null | undefined): string => JSON.stringify((s ?? PLAN).nodes.map((n) => [n.id, n.title, n.minutes]));
    // この係の返事 (聞き返し・幅の断り) も出さない
    const SAYS = ['何分にしますか', 'の新しい名前を', 'タスクの時間は、'];
    for (const line of lines) {
      const t = coachTurn(PLAN, line, TODAY);
      expect([brief(t?.state), SAYS.filter((v) => (t?.text ?? '').includes(v))], line).toEqual([brief(PLAN), []]);
    }
  });

  it('番号だけで言う「#4 を「3月5日」に変えて」は、前からの読みのまま (期日の話)', () => {
    const t = say(PLAN, '#4 を「3月5日」に変えて');
    expect([node(t.state, 4)?.due, node(t.state, 4)?.title]).toEqual(['2027-03-05', OLD]);
  });

  it('計画の確認中は、変えずに、確定した後に変えられると言う (続く「はい」では確定しない)', () => {
    for (const line of ['#4 を30分にして', '#4 の名前を変える: 先月の売上を数える']) {
      const t = say(REVIEW, line);
      expect([t.text, t.suggestions, nodesOf(t.state), t.state.phase], line).toEqual(['タスクの名前と時間は、計画を確定した後に変えられます。何も変えていません。', ['進めて', '見直して', 'やり直し'], nodesOf(REVIEW), 'review']);
      expect(say(t.state, 'はい').state.phase, line).toBe('review');
    }
  });

  it('聞き取りの途中は、質問への答えとして読む', () => {
    const mid = talk(null, SEED.slice(0, 2));
    const t = say(mid, '#4 を30分にして');
    expect([t.state.phase, t.text.includes('タスクの名前と時間')]).toEqual(['interview', false]);
  });
});
