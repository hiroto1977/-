/**
 * 覚えたことからの案内 (2026-12-21)。拾う言い回し・文に書いてある日付の読み・勧める画面・返事の文を見る。
 * **読まない側** (日数・言った日から数える言葉・何の日か分からない数) を読む側と同じ数だけ置く。
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_GUIDE_LABEL,
  GUIDE_WINDOW_DAYS,
  MAX_GUIDE_DATES,
  MAX_GUIDE_SCREENS,
  MIN_GUIDE_SCORE,
  guideDateLine,
  guideDates,
  guideOpenPhrase,
  guideOpenedText,
  guideScreenFor,
  guideScreens,
  guideText,
  isGuideCommand,
  memoryDateSoon,
} from '../agentGuide';
import { APP_KNOWLEDGE } from '../../appKnowledgeIndex';

const rows = (...texts: unknown[]): Record<string, unknown>[] => texts.map((text) => ({ text, savedAt: '2026-12-01' }));

describe('isGuideCommand —— 拾う言い回し', () => {
  it.each([
    'おすすめは？', 'おすすめ', 'オススメを教えて', 'お勧めは何？', '何かおすすめある？', 'おすすめを教えてください。', ' 私へのおすすめは？ ', '私におすすめは？', '自分向けのおすすめは？',
    'おすすめはありますか？', '覚えたことから案内して', '覚えたことを使って案内して', '覚えてることから提案して', '覚えていることで何かおすすめは？', '覚えたことをもとに提案してほしい', '覚えたことに合わせて案内してください',
  ])('「%s」は拾う', (t) => {
    expect(isGuideCommand(t)).toBe(true);
  });

  it.each([
    '覚えたこと', '何を覚えてる？', 'おすすめの本は？', 'おすすめの店を覚えて', '案内して', '税務試算を開いて', '今日の用事', '「おすすめ」と覚えて', '取引先へのおすすめは？', '覚えたことから案内してと送って',
  ])('「%s」は拾わない', (t) => {
    expect(isGuideCommand(t)).toBe(false);
  });
});

describe('memoryDateSoon —— 文に書いてある日付だけを読む', () => {
  // [覚えた文, 今日, 当たる日, 残りの日数]
  it.each([
    ['取引先 A社の締めは 20 日', '2026-12-17', '2026-12-20', 3],
    ['取引先 Ａ社の締めは ２０ 日', '2026-12-17', '2026-12-20', 3],
    ['毎月25日に給料を払う', '2026-12-25', '2026-12-25', 0],
    ['毎月 1 日は掃除', '2026-12-31', '2027-01-01', 1],
    ['A社は20日締め', '2026-12-13', '2026-12-20', 7],
    ['家賃は25日払い', '2026-12-21', '2026-12-25', 4],
    ['電気代 28日引き落とし', '2026-12-21', '2026-12-28', 7],
    ['振込: 28日', '2026-12-21', '2026-12-28', 7],
    ['12月28日に棚卸をする', '2026-12-21', '2026-12-28', 7],
    ['結婚記念日は5月3日', '2027-05-01', '2027-05-03', 2],
    ['展示会は2027年1月5日', '2026-12-30', '2027-01-05', 6],
    ['請求書は月末に出す', '2026-12-25', '2026-12-31', 6],
    ['毎月末に締める', '2027-02-25', '2027-02-28', 3],
    ['消費税の申告は3月末', '2027-03-30', '2027-03-31', 1],
    ['給与の支払いは31日', '2027-02-26', '2027-02-28', 2],
    ['カカオの仕入れは毎週月曜', '2026-12-20', '2026-12-21', 1],
    ['カカオの仕入れは毎週月曜', '2026-12-21', '2026-12-21', 0],
    ['ごみ出しは毎週火・金曜日', '2026-12-24', '2026-12-25', 1],
    ['A社の締めは20日、支払いは翌月末', '2026-12-18', '2026-12-20', 2],
    ['A社の締めは20日、支払いは翌月10日', '2026-12-18', '2026-12-20', 2],
    ['棚卸は12月末', '2026-12-28', '2026-12-31', 3],
    ['締めは20日、支払いは25日', '2026-12-21', '2026-12-25', 4],
  ])('「%s」を %s に見ると %s', (text, today, date, daysLeft) => {
    expect(memoryDateSoon(text, today)).toEqual({ date, daysLeft });
  });

  // ★ 読まない側。どれも「同じ数の日付」が知らせる範囲に入る日に見る。
  it.each([
    ['有給は20日', '2026-12-18'],
    ['納品まで20日間かかる', '2026-12-18'],
    ['支払いは20日以内', '2026-12-18'],
    ['支払いは20日後', '2026-12-18'],
    ['支払いは20日前', '2026-12-18'],
    ['納品は20日かかる', '2026-12-18'],
    ['発注は20日ごと', '2026-12-18'],
    ['毎月20日間は出張', '2026-12-18'],
    ['来月の締めは20日', '2026-12-18'],
    ['今月末に締める', '2026-12-28'],
    ['翌月の締めは20日', '2026-12-18'],
    ['支払いは翌月末', '2026-12-28'],
    ['展示会は2025年12月20日', '2026-12-18'],
    ['締めは翌月末20日', '2026-12-18'],
    ['締めは0日', '2026-12-31'],
    ['締めは32日', '2026-12-31'],
    ['締めは20日', '2026-12-12'],
    ['締めは20日', '2026-12-21'],
    ['仕入れは毎週月曜', '2026-12-19'],
    ['仕入れは月曜', '2026-12-21'],
    ['3月末に申告', '2026-12-30'],
    ['朝は 9 時から作業する', '2026-12-09'],
    ['納品は12月20日間', '2026-12-18'],
    ['', '2026-12-18'],
  ])('「%s」は %s に何も知らせない', (text, today) => {
    expect(memoryDateSoon(text, today)).toBeNull();
  });

  it('暦に無い今日では何も知らせない (落ちない)', () => {
    expect(memoryDateSoon('締めは20日', 'こわれた日付')).toBeNull();
  });
});

describe('guideDates —— 近い順に並べる', () => {
  it('近い順・同じ日は覚えた順・読めない行は飛ばす', () => {
    const got = guideDates(rows('支払いは25日', '締めは22日', 42, '', '入金は22日', '有給は22日'), '2026-12-21');
    expect(got).toEqual([
      { memory: '締めは22日', date: '2026-12-22', daysLeft: 1 },
      { memory: '入金は22日', date: '2026-12-22', daysLeft: 1 },
      { memory: '支払いは25日', date: '2026-12-25', daysLeft: 4 },
    ]);
  });

  it(`${MAX_GUIDE_DATES} 件までで、残すのは近い側`, () => {
    const got = guideDates(rows(...[28, 27, 26, 25, 24, 23].map((d) => `締めは${d}日`)), '2026-12-21');
    expect(got.map((d) => d.daysLeft)).toEqual([2, 3, 4, 5, 6]);
    expect(GUIDE_WINDOW_DAYS).toBe(7);
  });

  it('行の文 (今日と、あと N 日)', () => {
    expect(guideDateLine({ memory: '締めは22日', date: '2026-12-22', daysLeft: 1 })).toBe('・「締めは22日」—— 2026-12-22 (あと 1 日)');
    expect(guideDateLine({ memory: '締めは22日', date: '2026-12-22', daysLeft: 0 })).toBe('・「締めは22日」—— 2026-12-22 (今日)');
  });
});

describe('guideScreens —— 関係しそうな画面', () => {
  it('★ 実物の索引から、面や複数の語が合った画面だけを新しい順に選ぶ', () => {
    const got = guideScreens(rows('消費税の申告は3月末', '犬の名前はポチ', 'カカオの仕入れは毎週月曜', null), APP_KNOWLEDGE, []);
    expect(got.map((s) => [s.memory, s.id])).toEqual([
      ['カカオの仕入れは毎週月曜', got[0]!.id],
      ['消費税の申告は3月末', 'tax'],
    ]);
    expect(got[0]!.label).toBe('品の原価と仕入れ');
    expect(got[1]!.inner).toBe('消費税');
  });

  const entry = (n: number) => ({ ...APP_KNOWLEDGE[n]!, label: `倉庫${'甲乙丙丁'[n]!}`, english: '', description: `説明${'甲乙丙丁'[n]!}`, views: [], keywords: [], sections: [] });
  const four = [0, 1, 2, 3].map(entry);

  it(`同じ画面は 1 度だけ・${MAX_GUIDE_SCREENS} 件まで・面が無ければ画面そのもの`, () => {
    const got = guideScreens(rows('倉庫甲', '倉庫乙', '倉庫丙', '倉庫丁', 'また 倉庫丁'), four, []);
    expect(got.map((s) => s.label)).toEqual(['倉庫丁', '倉庫丙', '倉庫乙']);
    expect(got[0]).toEqual({ memory: 'また 倉庫丁', id: four[3]!.id, label: '倉庫丁', inner: null, viewKey: null });
  });

  it('同じ点で割れたら、よく使う画面を先にする。合う画面が 1 つも無ければ勧めない', () => {
    const [a, b] = [0, 1].map((n) => ({ ...four[n]!, label: `倉庫の${n}`, keywords: ['倉庫'] }));
    const text = rows('倉庫の棚の倉庫の棚の倉庫');
    const plain = guideScreens(rows('倉庫、倉庫'), [a!, b!], []);
    expect(plain).toEqual(guideScreens(rows('倉庫、倉庫'), [a!, b!], [a!.id]));
    expect(guideScreens(text, [a!, b!], [b!.id])[0]!.id).toBe(b!.id);
    expect(guideScreens(text, [], [])).toEqual([]);
  });

  it('点の下限ちょうどは勧め、1 語が説明に在るだけ (4 点) は勧めない', () => {
    expect(MIN_GUIDE_SCORE).toBe(12);
    const base = { ...four[0]!, label: '別の名', description: '' };
    const twelve = { ...base, views: [{ key: 'v', label: '面の名', keywords: [] }] } as unknown as (typeof four)[0];
    expect(guideScreens(rows('面の名'), [twelve], []).map((s) => s.inner)).toEqual(['面の名']);
    expect(guideScreens(rows('倉庫'), [{ ...base, description: '倉庫' }], [])).toEqual([]);
    expect(guideScreens(rows('倉庫'), [{ ...base, keywords: ['倉庫'], sections: ['倉庫'] }], [])).toEqual([]);
  });

  it('★ 勧めたボタンの言葉は、勧めた画面だけを指す (どの画面の名前でも・言葉の解釈を通さない)', () => {
    const all = APP_KNOWLEDGE.map((e) => ({ memory: '', id: e.id, label: e.label, inner: null, viewKey: null }));
    expect(all.length).toBeGreaterThan(50);
    for (const g of all) expect(guideScreenFor(guideOpenPhrase(g), all)?.id).toBe(g.id);
    expect(guideScreenFor('税務試算を開いて', [])).toBeNull();
    expect(guideScreenFor('税務試算', all)).toBeNull();
  });

  it('開くときの返事は、画面と面の名前を言う', () => {
    const g = guideScreens(rows('消費税の申告は3月末'), APP_KNOWLEDGE, [])[0]!;
    expect(g.viewKey).not.toBeNull();
    expect(guideOpenedText(g)).toBe('🧭 税務試算 (消費税) を開きます。');
    expect(guideOpenedText({ ...g, inner: null })).toBe('🧭 税務試算 を開きます。');
  });
});

describe('guideText —— 返事', () => {
  const date = { memory: '締めは22日', date: '2026-12-22', daysLeft: 1 };
  const screen = { memory: '消費税の申告は3月末', id: 'tax' as const, label: '税務試算', inner: '消費税', viewKey: null };

  it('日付と画面を、元の文を添えて並べる', () => {
    expect(guideText(2, [date], [screen, { ...screen, label: 'ホーム', inner: null }])).toBe(
      [
        '🧭 覚えていることからの案内です (この端末の中だけで調べました)。',
        '',
        '近い日付:',
        '・「締めは22日」—— 2026-12-22 (あと 1 日)',
        '',
        '関係しそうな画面 (下のボタンで開けます):',
        '・税務試算 (消費税) ← 「消費税の申告は3月末」',
        '・ホーム ← 「消費税の申告は3月末」',
      ].join('\n'),
    );
  });

  it('片方だけなら、無い側の見出しを出さない', () => {
    expect(guideText(1, [date], [])).toBe('🧭 覚えていることからの案内です (この端末の中だけで調べました)。\n\n近い日付:\n・「締めは22日」—— 2026-12-22 (あと 1 日)');
    expect(guideText(1, [], [screen])).toBe('🧭 覚えていることからの案内です (この端末の中だけで調べました)。\n\n関係しそうな画面 (下のボタンで開けます):\n・税務試算 (消費税) ← 「消費税の申告は3月末」');
  });

  it('覚えていることが無い・案内できる物が無いときは、別の理由を言う', () => {
    expect(guideText(0, [], [])).toBe('🧭 まだ何も覚えていないので、案内できる物がありません。「覚えて: 取引先 A社の締めは 20 日」のように話しかけると、近い日付や関係する画面をここで案内します。');
    expect(guideText(3, [], [])).toBe('🧭 覚えていること 3 件からは、近い日付も関係しそうな画面も見つかりませんでした。「何を覚えてる？」で中身を見られます。');
    expect(AGENT_GUIDE_LABEL).toBe('パーソナルエージェント · 覚えたことからの案内 (この端末の中だけ)');
  });
});
