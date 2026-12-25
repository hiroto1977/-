/**
 * パーソナルエージェントの記憶 (`agentMemory.ts`) の言い回し・断り・文。
 *
 * 要点は 2 つ —— ① 記憶の言い回しのときだけ答え、それ以外 (画面の案内・操作・計算・普通の文) は `null` で
 * 今までの経路へ渡す (出来る事を崩さない) ② 秘密は覚えない・天井を超えたら切らずに断る。
 */
import { describe, expect, it } from 'vitest';
import {
  isWholeMemoryAsk,
  agentMemoryRecord,
  forgetAllConfirmText,
  orderMemories,
  formatMemoryList,
  forgetIndexRefusal,
  MAX_AGENT_MEMORIES,
  MAX_AGENT_MEMORY_CHARS,
  memoryLine,
  memoryRefusal,
  MAX_RECALL_TOPIC_CHARS,
  parseMemoryCommand,
  recallMemoriesText,
  rememberedText,
  confirmsForgetAll,
} from '../agentMemory';

describe('parseMemoryCommand — 記憶の言い回し', () => {
  it.each([
    ['「朝は 9 時から作業する」と覚えて', '朝は 9 時から作業する'],
    ['取引先 A社の締めは 20 日だと覚えておいて', '取引先 A社の締めは 20 日だ'],
    ['覚えて: 好きな画面は KPI', '好きな画面は KPI'],
    ['メモ：来月は税理士に相談する', '来月は税理士に相談する'],
    ['猫アレルギーを覚えてください。', '猫アレルギー'],
    ['決算は 3 月ってメモして', '決算は 3 月'],
    ['  朝型を覚えて  ', '朝型'],
    ['覚えて: 締めは 20 日   ', '締めは 20 日'],
  ])('覚える: %s', (raw, text) => {
    expect(parseMemoryCommand(raw)).toEqual({ op: 'remember', text });
  });

  it.each([
    '何を覚えてる？',
    '何を覚えている?',
    '覚えていることを教えて',
    '記憶を見せて',
    'メモの一覧',
    '私について何を知ってる？',
  ])('一覧: %s', (raw) => {
    expect(parseMemoryCommand(raw)).toEqual({ op: 'list' });
  });

  it.each([
    ['2 番を忘れて', 2],
    ['３番目を消して', 3],
    ['10を削除して', 10],
    ['1 番の記憶を忘れてください', 1],
  ])('1 件を忘れる: %s', (raw, index) => {
    expect(parseMemoryCommand(raw)).toEqual({ op: 'forget', index });
  });

  it.each(['全部忘れて', 'すべての記憶を消して', '全てのメモを削除して'])('全部を忘れる: %s', (raw) => {
    expect(parseMemoryCommand(raw)).toEqual({ op: 'forget-all' });
  });

  it('何をするかが読めない形は、尋ね返す (覚えるなら例を、忘れるなら番号を尋ねる)', () => {
    const remember = '何を覚えますか？ 例:「「朝は 9 時から作業する」と覚えて」「覚えて: 取引先 A社の締めは 20 日」';
    expect(parseMemoryCommand('覚えて')).toEqual({ op: 'unclear', hint: remember });
    expect(parseMemoryCommand('メモ:')).toEqual({ op: 'unclear', hint: remember });
    expect(parseMemoryCommand('記憶を忘れて')).toEqual({
      op: 'unclear',
      hint: '忘れる記憶の番号を教えてください (例:「2 番を忘れて」)。「何を覚えてる？」で番号つきの一覧を出します。',
    });
  });

  it('★ 「#4 を消して」は、計画の番号の話なので記憶を消さない。計画が在る間は「4 番を消して」「計画を全部消して」も消さない (「忘れて」なら消す)', () => {
    for (const raw of ['#4 を消して', '＃4 を削除して', '#45 を消して', '# 4 を忘れて']) for (const planned of [false, true]) expect(parseMemoryCommand(raw, planned), raw).toBeNull();
    for (const raw of ['4 番を消して', '4番を削除して', '4を消して', '計画を全部消して', '目標もタスクも全部削除して']) expect(parseMemoryCommand(raw, true), raw).toBeNull();
    // 標本: 計画が無ければ、または「忘れて」「記憶」と言えば、今までどおり消す
    expect(parseMemoryCommand('4 番を消して')).toEqual({ op: 'forget', index: 4 });
    for (const raw of ['4 番を忘れて', '4番を忘れてください！', '4 番の記憶を消して', '4 番のメモを削除して', '4番目のメモを消して', '4つ目の記憶を消して', '記憶の4番を消して', 'メモから4番を消して', '覚えたことの4番を消して', '覚えていることの4番を消して']) expect(parseMemoryCommand(raw, true), raw).toEqual({ op: 'forget', index: 4 });
    for (const raw of ['全部忘れて', 'すべての記憶を消して', 'メモを全部消して']) expect(parseMemoryCommand(raw, true), raw).toEqual({ op: 'forget-all' });
    // わけの「忘れた」「覚える」・タスクや計画と名指しした番号は、記憶の話ではない
    for (const raw of ['言い忘れてたけど4番を消して', '忘れてた、4番を消して', '忘れてました。4番を消してください', 'やるのを忘れていたので4番を消して', '忘れてしまったので4番を消して', 'メモを見ながらやったので4番を消して', 'メモしたから4番を消して', 'メモに書いたので5番を削除して', 'メモ済みなので4番を消して', '記憶にないので4番を消して', 'やるの忘れたので4番を削除して', '忘れそうなので4番を消して', '覚えられないので4番を消して', '英単語を覚えるタスク4番を消して', 'タスク4を忘れて', '計画の4番を忘れて', '#4 と 5 を忘れて', '♯4 を忘れて', '予定を全部消して', 'やることを全部消して', '今までの答えを全部消して', 'スケジュールを全部消して']) expect(parseMemoryCommand(raw, true), raw).toBeNull();
  });

  it('★ 全部忘れる確認は、言い切ったときだけ「はい」と読む (問い・打ち消し・ためらいでは消さない)', () => {
    for (const raw of ['はい、全部忘れて', '全部忘れて', 'はい、全部消して', 'うん、全部消して', '全部消してください', '全部忘れてください！', '全部消していいよ', '「はい、全部忘れて」', 'すべての記憶を消して']) expect(confirmsForgetAll(raw), raw).toBe(true);
    for (const raw of ['はい', '全部消していいの？', '全部消してもいい？', 'いや、全部消してほしくない', '全部消して、いや待って', 'やっぱり全部消して', '計画を全部消して', '全部忘れてしまった']) expect(confirmsForgetAll(raw), raw).toBe(false);
  });

  it('★ 記憶の言い回しでない文は null (今までの経路 —— 案内・操作・計算・質問 —— へ渡す)', () => {
    for (const raw of [
      'KPI を開いて',
      '手取り 30 万に必要な額面は？',
      'Slack の #general に「こんにちは」と送って',
      '今月の売上は？',
      '傘を忘れて困った',
      '傘を忘れて',
      'メモを書いた',
      '昨日のことを覚えていない',
      'パスワードを忘れた',
      '何ができる？',
      '',
      '   ',
    ]) {
      expect(parseMemoryCommand(raw), raw).toBeNull();
    }
  });
});

describe('memoryRefusal — 覚えてよいか', () => {
  it('普通の事実は覚える', () => {
    expect(memoryRefusal('朝は 9 時から作業する', 0)).toBeNull();
  });

  it('★ 秘密の言葉・伏字が反応する綴りは断る', () => {
    // 鍵の形の見本は実行時に組む (ソースに鍵の綴りを置くと lint:secrets が鳴る —— 正しく)
    const keyLike = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('-');
    for (const t of ['パスワードは abc123', '暗証番号 1234', 'API キーを覚えて', keyLike, 'カード番号は 4111']) {
      expect(memoryRefusal(t, 0), t).toMatch(/秘密は覚えません/);
    }
  });

  it('天井を超えたら切らずに断る (文字で数える)', () => {
    expect(memoryRefusal('あ'.repeat(MAX_AGENT_MEMORY_CHARS), 0)).toBeNull();
    expect(memoryRefusal('😀'.repeat(MAX_AGENT_MEMORY_CHARS), 0)).toBeNull();
    expect(memoryRefusal('あ'.repeat(MAX_AGENT_MEMORY_CHARS + 1), 0)).toContain(`${MAX_AGENT_MEMORY_CHARS} 文字まで`);
    expect(memoryRefusal('x', MAX_AGENT_MEMORIES - 1)).toBeNull();
    expect(memoryRefusal('x', MAX_AGENT_MEMORIES)).toContain(`${MAX_AGENT_MEMORIES} 件まで`);
    expect(memoryRefusal('   ', 0)).toBe('覚える内容が空です。');
  });
});

describe('文', () => {
  it('書き手は前後の空白を落とし、日を持つ', () => {
    expect(agentMemoryRecord('  朝型  ', '2026-12-20')).toEqual({ text: '朝型', savedAt: '2026-12-20' });
  });

  it('一覧は番号つき・覚えた順・消し方を言う。空なら覚え方を言う', () => {
    const list = formatMemoryList([
      { text: '朝型', savedAt: '2026-12-01' },
      { text: '締めは 20 日', savedAt: '2026-12-02' },
    ]);
    expect(list).toContain('覚えていること (2 件 · この端末の中だけ)');
    expect(list).toContain('1. 朝型 (2026-12-01)');
    expect(list).toContain('2. 締めは 20 日 (2026-12-02)');
    expect(list).toContain('「N 番を忘れて」');
    expect(formatMemoryList([])).toContain('まだ何も覚えていません');
  });

  it('一覧の文は全文で決まる', () => {
    expect(formatMemoryList([{ text: '朝型', savedAt: '2026-12-01' }])).toBe(
      '🧠 覚えていること (1 件 · この端末の中だけ):\n1. 朝型 (2026-12-01)\n\n消すときは「N 番を忘れて」、全部なら「全部忘れて」と話しかけてください。',
    );
    expect(memoryLine({ text: '  朝型  ' })).toBe('朝型');
  });

  it('並びは覚えた順 (古い物が 1 番)・同じ時刻なら id の順', () => {
    const rows = [
      { id: 'b', createdAt: 2, data: {} },
      { id: 'c', createdAt: 1, data: {} },
      { id: 'a', createdAt: 2, data: {} },
      { id: 'd', createdAt: 1, data: {} },
    ];
    expect(orderMemories(rows).map((r) => r.id)).toEqual(['c', 'd', 'a', 'b']);
    expect(orderMemories([...rows].reverse()).map((r) => r.id)).toEqual(['c', 'd', 'a', 'b']);
    expect(rows.map((r) => r.id)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('全部忘れる前の確認は件数を言い、0 件なら何も尋ねない', () => {
    expect(forgetAllConfirmText(0)).toBe('🧠 まだ何も覚えていません。');
    expect(forgetAllConfirmText(2)).toBe(
      '🧠 覚えていること 2 件をすべて忘れます。元に戻せません。よければ「はい、全部忘れて」と話しかけてください (ほかの言葉を話しかけると取りやめます)。',
    );
  });

  it('★ 読めない行も一覧に残す (消せるように)・長すぎる行は畳む', () => {
    expect(memoryLine({ text: 42 })).toBe('(内容が読めません)');
    expect(memoryLine({ text: 'x'.repeat(5000), savedAt: '2026-12-20' })).toBe(`${'x'.repeat(MAX_AGENT_MEMORY_CHARS)}… (2026-12-20)`);
  });

  it('覚えた返事は「AI へは送りません」と言う', () => {
    expect(rememberedText(' 朝型 ')).toBe('🧠 覚えました:「朝型」\nこの端末の中だけに置き、AI へは送りません。「何を覚えてる？」で一覧を出せます。');
  });

  it('番号の範囲外は断る', () => {
    expect(forgetIndexRefusal(1, 0)).toBe('🧠 まだ何も覚えていません。');
    expect(forgetIndexRefusal(1, 3)).toBeNull();
    expect(forgetIndexRefusal(3, 3)).toBeNull();
    expect(forgetIndexRefusal(4, 3)).toContain('4 番の記憶はありません (いま覚えているのは 1〜3 番)');
    expect(forgetIndexRefusal(0, 3)).toContain('0 番の記憶はありません');
  });
});

describe('一覧を見せた直後と、ゴールコーチの聞き取り中', () => {
  it('★ 一覧を見せた直後 (`listed`) の番号は、計画の語が無ければ一覧の番号 (「計画の3番」「#3」は、直後でも計画の番号)', () => {
    for (const raw of ['3番を消して', '3 を削除して']) {
      expect(parseMemoryCommand(raw, true, true), raw).toEqual({ op: 'forget', index: 3 });
      expect(parseMemoryCommand(raw, true, false), raw).toBeNull();
    }
    for (const raw of ['計画の3番を消して', 'タスクの3番を忘れて', '#3 を消して', '計画を全部消して']) expect(parseMemoryCommand(raw, true, true), raw).toBeNull();
  });

  it('★ 聞き取り中は、発話の全体が記憶の頼みのときだけ記憶の話 (「嫌なことを全部忘れて過ごしたい」「顔と名前を覚えていること」は、答え)', () => {
    const whole = (raw: string): boolean | null => {
      const c = parseMemoryCommand(raw, true);
      return c === null ? null : isWholeMemoryAsk(raw, c);
    };
    for (const raw of ['全部忘れて', 'はい、全部忘れて', '何を覚えてる？', '私のこと何を覚えてる？', '覚えていることを教えて', '記憶を見せて', 'メモの一覧を見せてください', '「朝は 9 時から」と覚えて', '2 番を忘れて', '歯医者について覚えてる？']) expect(whole(raw), raw).toBe(true);
    for (const raw of ['借金を全部消して家を買う', '嫌なことを全部忘れて笑って過ごしたいから', '習ったことを全部忘れてしまう', 'お客さんの顔と名前を覚えていること', '年で覚えていることが少ない', '先生に言われたことを覚えていること']) expect(whole(raw), raw).toBe(false);
  });
});

describe('覚えたことから探す (段 3 · 「〜について覚えてる？」)', () => {
  it.each([
    ['A社について覚えてる？', 'A社'],
    ['A社のこと覚えてる?', 'A社'],
    ['A社について何か覚えてる？', 'A社'],
    ['取引先 B社に関して覚えていることはある？', '取引先 B社'],
    ['締めについて覚えてることある？', '締め'],
    ['朝のことで覚えている？', '朝'],
  ])('「%s」は「%s」を探す', (raw, topic) => {
    expect(parseMemoryCommand(raw)).toEqual({ op: 'recall', topic });
  });

  it('★ 自分を指す語は一覧のまま・長すぎる手がかりは探さない', () => {
    expect(parseMemoryCommand('私について覚えてる？')).toEqual({ op: 'list' });
    expect(parseMemoryCommand('自分のこと覚えてる？')).toEqual({ op: 'list' });
    const long = 'あ'.repeat(MAX_RECALL_TOPIC_CHARS);
    expect(parseMemoryCommand(`${long}について覚えてる？`)).toEqual({ op: 'recall', topic: long });
    expect(parseMemoryCommand(`${long}いについて覚えてる？`)).not.toEqual(expect.objectContaining({ op: 'recall' }));
  });

  it('★ 当たった記憶を一覧と同じ番号で並べる (全角と半角・大文字と小文字・空白を揃えて比べる)', () => {
    const rows = [
      { text: '朝は 9 時から作業する', savedAt: '2026-12-01' },
      { text: '取引先 Ａ社の締めは 20 日', savedAt: '2026-12-02' },
      { text: 'a社 の担当は佐藤さん', savedAt: '2026-12-03' },
    ];
    expect(recallMemoriesText('A社', rows)).toBe(
      ['🧠 「A社」について覚えていること (2 件 · この端末の中だけ):', '2. 取引先 Ａ社の締めは 20 日 (2026-12-02)', '3. a社 の担当は佐藤さん (2026-12-03)'].join('\n'),
    );
  });

  it('★ 空白の有無は比べない (手がかりにだけ空白がある・記憶にだけ空白がある)', () => {
    const rows = [{ text: '取引先 A社の締めは 20 日', savedAt: '2026-12-02' }];
    expect(recallMemoriesText('取引先A社', rows)).toContain('1. 取引先 A社の締めは 20 日');
    expect(recallMemoriesText('A 社', [{ text: 'A社の担当', savedAt: '2026-12-03' }])).toContain('1. A社の担当');
    expect(recallMemoriesText('先 A', rows)).toContain('(1 件');
  });

  it('当たらなければそう言い、全部を見る言い方を言う。読めない行には当たらない', () => {
    expect(recallMemoriesText('C社', [{ text: 'A社', savedAt: '2026-12-01' }, { text: 42 }])).toBe(
      '🧠 「C社」について覚えていることはありません。「何を覚えてる？」で全部を見られます。',
    );
    expect(recallMemoriesText('4', [{ text: 42, savedAt: '4' }])).toContain('覚えていることはありません');
  });
});
