/**
 * アプリの中身の索引 (`appKnowledge.ts`) —— 「どこに何があるか」を答える部品。
 *
 * 背骨は振る舞い: 実物の画面の一覧から組んだ索引で、利用者が実際に尋ねる形 (「カカオはどこ？」
 * 「請求書を作りたい」) が正しい画面と面へ届くこと。値の検査は点の内訳を 1 つずつ留める
 * (点を足す規則のどれか 1 つが消えれば、ここのどれかが落ちる)。
 */

import { describe, expect, it } from 'vitest';
import {
  MIN_KNOWLEDGE_SCORE,
  WHERE_MARKERS,
  asksWhere,
  contentWords,
  findInApp,
  knowledgeHintForLlm,
  PERSONAL_BONUS,
  normalizeForSearch,
  scoreEntry,
  searchCore,
  wayTo,
  whereAnswer,
  type KnowledgeEntry,
} from '../appKnowledge';
import { FARM_VIEWS } from '../screenViews';

const FARM: KnowledgeEntry = {
  id: 'hydroponics',
  label: '水耕栽培・養蜂・養殖',
  english: 'Hydroponics / Beekeeping / Aquaculture',
  description: '水耕栽培の毎日の測定 → 判定 → 今日やること。',
  areaLabel: '🛠 開発・製造・現場',
  views: FARM_VIEWS,
  keywords: [],
  sections: [],
};

const TAX: KnowledgeEntry = {
  id: 'tax',
  label: '税務試算',
  english: 'Tax Estimate',
  description: '所得税と住民税の概算。',
  areaLabel: '🧾 バックオフィス',
  views: [],
  keywords: ['手取り', '消費税'],
  sections: [],
};

const BLANK: KnowledgeEntry = {
  id: 'home',
  label: 'ホーム',
  english: 'Home',
  description: '',
  areaLabel: '🧱 共通基盤',
  views: [],
  keywords: [],
  sections: [],
};

describe('言い回しを落とす', () => {
  it('全角・半角と大文字をそろえ、空白と句読点を落とす', () => {
    expect(normalizeForSearch('ＡＢＣ　カ・カ?オ！。、「x」(y)（z）')).toBe('abcカカオxyz');
  });

  it('「どこ」「画面」「開いて」ほかの言い回しを落とした残りが探している物', () => {
    expect(searchCore('カカオはどこにありますか？')).toBe('カカオ');
    expect(searchCore('チョコの画面を開いて')).toBe('チョコ');
    expect(searchCore('請求書が見つからない')).toBe('請求書');
    expect(searchCore('税の場所を教えて')).toBe('税');
  });

  it('「どこ？」と尋ねているか', () => {
    for (const m of WHERE_MARKERS) expect(asksWhere(`カカオ${m}`)).toBe(true);
    expect(asksWhere('カカオの収支')).toBe(false);
  });

  it('中身の語はひらがなで切った 2 文字以上の塊', () => {
    expect(contentWords('手取りの計算')).toEqual(['手取', '計算']);
    expect(contentWords('請求書を作りたい')).toEqual(['請求書']);
    expect(contentWords('こんにちは')).toEqual([]);
    // 1 文字の塊は数えない (「税」だけで全画面の説明に当たらないように)
    expect(contentWords('税を')).toEqual([]);
  });
});

describe('点の内訳', () => {
  it('問いが画面の名前を含めば 10 点 (中身の語としても名前に在るので 8 点が足される)', () => {
    expect(scoreEntry('ホームを開いて', BLANK).score).toBe(18);
    // 中身の語が名前の一部でしかないときは 8 点だけ
    expect(scoreEntry('ホーはどこ', { ...BLANK, label: 'ホーム' }).score).toBe(8);
  });

  it('英語の名前の 3 文字以上の語が問いに在れば 6 点ずつ (2 文字以下は数えない)', () => {
    expect(scoreEntry('tax の画面', TAX).score).toBe(6);
    expect(scoreEntry('estimate tax', TAX).score).toBe(12);
    expect(scoreEntry('ta', TAX).score).toBe(0);
    // 2 文字の英語の語と、区切りで出る空の語は数えない
    expect(scoreEntry('ai', { ...BLANK, english: ' AI Tools' }).score).toBe(0);
  });

  it('中身の語が名前に在れば 8 点、手で選んだ物に在れば 6 点、節に在れば 4 点、説明に在れば 4 点', () => {
    expect(scoreEntry('税務はどこ', TAX).score).toBe(8);
    expect(scoreEntry('手取りはどこ', TAX).score).toBe(6);
    expect(scoreEntry('住民はどこ', TAX).score).toBe(4);
    expect(scoreEntry('控除はどこ', { ...TAX, sections: ['医療費控除の計算'] }).score).toBe(4);
    // 1 つの語が名前と説明の両方に在れば両方を足す
    expect(scoreEntry('水耕の手順', { ...FARM, views: [] }).score).toBe(12);
  });

  it('合った物の名前を覚える (手で選んだ物が先・無ければ節・どちらも最初に合った語の物)', () => {
    const t = { ...TAX, sections: ['医療費控除の計算', '手取りの内訳'] };
    expect(scoreEntry('手取りはどこ', t).item).toBe('手取り');
    expect(scoreEntry('控除はどこ', t).item).toBe('医療費控除の計算');
    expect(scoreEntry('控除と内訳', t).item).toBe('医療費控除の計算');
    expect(scoreEntry('内訳と手取り', t).item).toBe('手取りの内訳');
    expect(scoreEntry('税務はどこ', t).item).toBeNull();
    // 面が合ったときは物を言わない (面を言う)
    expect(scoreEntry('カカオの手順', { ...FARM, keywords: ['手順書'] }).item).toBeNull();
    expect(scoreEntry('手順', { ...FARM, keywords: ['手順書'] }).item).toBe('手順書');
  });

  it('面の名前か探すときの語を問いが含めば、その面に 12 点', () => {
    const hit = scoreEntry('カカオの収支', FARM);
    expect(hit.score).toBe(12);
    expect(hit.view?.key).toBe('chocolate');
  });

  it('探している物が面の語に含まれても合う (「ハリナシ」→ ハリナシバチ)', () => {
    expect(scoreEntry('ハリナシはどこ', FARM).view?.key).toBe('chocolate');
  });

  it('1 文字の探し物は面の語に含まれても合わない・2 文字なら合う', () => {
    const v = [{ key: 'x', label: 'ぜんぜん', keywords: ['さかなや'] }];
    expect(scoreEntry('か', { ...FARM, views: v }).view).toBeNull();
    expect(scoreEntry('かな', { ...FARM, views: v }).view?.key).toBe('x');
    expect(scoreEntry('ハリ', FARM).view?.key).toBe('chocolate');
  });

  it('面がいくつも合えば最初に合った物 (同点は先の面)', () => {
    const hit = scoreEntry('はちみつとカカオ', FARM);
    expect(hit.view?.key).toBe('beekeeping');
  });

  /**
   * 2026-12-15: 面の点は合えば 12 の二値なので、「消費税の還付はどこ」は「消費税」(先の面の名前) と「還付」(後の面の語) が
   * 同点になり、先の面が勝っていた。問いの語を多く持つ面を選ぶ (画面の点には足さない)。
   */
  it('★ 同点の面どうしは、問いの語を多く持つ面を選ぶ', () => {
    const v = [
      { key: 'a', label: '消費税', keywords: ['インボイス'] },
      { key: 'b', label: '消費税の納付・還付', keywords: ['還付'] },
    ];
    const hit = scoreEntry('消費税の還付はどこ', { ...FARM, views: v });
    expect(hit.view?.key).toBe('b');
    // 画面の点は面を何枚選んでも 12 しか増えない (選び方を変えても点は変えない)。
    expect(hit.score).toBe(scoreEntry('消費税の還付はどこ', { ...FARM, views: [v[0]!] }).score);
    // 問いの語を同じ数だけ持つなら、今までどおり先の面。
    expect(scoreEntry('消費税はどこ', { ...FARM, views: v }).view?.key).toBe('a');
    expect(scoreEntry('インボイスと還付', { ...FARM, views: v }).view?.key).toBe('a');
  });

  it('★ 問いの語を面の中に持つだけで、面の名前も語も問いに合わない面は選ばない', () => {
    // 「申告」は「中間申告」の中に在るが、問い全体は面の語に合わない (面の点 0)。
    const v = [{ key: 'x', label: 'ぜんぜん', keywords: ['中間申告'] }];
    const hit = scoreEntry('申告と経費', { ...FARM, views: v });
    expect(hit.view).toBeNull();
    expect(hit.score).toBe(0);
  });

  it('★ 同じ語を両方の向きで数えない (問いの語と面の語が同じ「消費税」は 1 つ)', () => {
    // a: 「消費税」が問いの語としても面の語としても合う → 1 つ。
    // b: 「消費税」は面の「消費税額」の中に在り、「はちみつ」は面の語として問いに在る → 2 つ。
    const v = [
      { key: 'a', label: '消費税', keywords: [] },
      { key: 'b', label: '消費税額', keywords: ['はちみつ'] },
    ];
    expect(scoreEntry('はちみつと消費税', { ...FARM, views: v }).view?.key).toBe('b');
  });

  it('★ 問いの語は面の語 1 つの中で探す (2 つの語をまたいで当てない)', () => {
    // b の語は「消費」と「税額」で、つなげると「消費税額」になるが、どちらの語にも「消費税」は無い。
    // 正しく数えると a も b も 2 つ (同じ数なら先の面)。またいで数えると b が 3 つになり b を選ぶ。
    const v = [
      { key: 'a', label: '消費税', keywords: ['はちみつ'] },
      { key: 'b', label: 'はちみつ', keywords: ['消費', '税額'] },
    ];
    expect(scoreEntry('はちみつと消費税', { ...FARM, views: v }).view?.key).toBe('a');
  });

  it('何も合わなければ 0 点で面は無い', () => {
    const hit = scoreEntry('こんにちは', FARM);
    expect(hit).toEqual({ entry: FARM, view: null, item: null, score: 0 });
  });
});

describe('引く', () => {
  it('下限に届かない画面は落とし、点の高い順に並べる', () => {
    expect(MIN_KNOWLEDGE_SCORE).toBe(4);
    const hits = findInApp('手取りはどこ', [BLANK, FARM, TAX], 3, []);
    expect(hits.map((h) => h.entry.id)).toEqual(['tax']);
    expect(findInApp('住民はどこ', [TAX], 3, []).map((h) => h.score)).toEqual([4]);
    expect(findInApp('天気は？', [BLANK, FARM, TAX], 3, [])).toEqual([]);
  });

  it('高い順 (低い物が先に在っても後ろへ)', () => {
    const hits = findInApp('税務と手取りと住民', [{ ...TAX, id: 'linux', keywords: [] }, TAX], 3, []);
    expect(hits.map((h) => h.entry.id)).toEqual(['tax', 'linux']);
  });

  it('よく使う画面は、下限を越えた後にだけ 1 点足して先にする (関係の無い画面は引き上げない)', () => {
    expect(PERSONAL_BONUS).toBe(1);
    const twin: KnowledgeEntry = { ...TAX, id: 'linux' };
    expect(findInApp('手取り', [TAX, twin], 3, []).map((h) => h.entry.id)).toEqual(['tax', 'linux']);
    const pref = findInApp('手取り', [TAX, twin], 3, ['linux']);
    expect(pref.map((h) => `${h.entry.id}:${h.score}`)).toEqual(['linux:7', 'tax:6']);
    // 下限に届かない画面は、よく使っていても出さない
    expect(findInApp('天気', [BLANK], 3, ['home'])).toEqual([]);
  });

  it('既定は 3 件まで・数を渡せばその数まで', () => {
    const many = [1, 2, 3, 4].map(() => TAX);
    expect(findInApp('手取り', many, 3, [])).toHaveLength(3);
    expect(findInApp('手取り', many, 1, [])).toHaveLength(1);
  });
});

describe('案内の文', () => {
  it('面まで: メニューの区分 → 画面 → 上のボタン', () => {
    const hit = scoreEntry('カカオ', FARM);
    expect(wayTo(hit)).toBe('メニューの「🛠 開発・製造・現場」 → 「水耕栽培・養蜂・養殖」 → 画面の上のボタン「カカオ・クラフトチョコ」');
    expect(whereAnswer(hit)).toBe(
      '🧭 「カカオ・クラフトチョコ」は「水耕栽培・養蜂・養殖」の画面の中にあります。\n' +
        '行き方: メニューの「🛠 開発・製造・現場」 → 「水耕栽培・養蜂・養殖」 → 画面の上のボタン「カカオ・クラフトチョコ」\n' +
        'いまその画面を開きます。',
    );
  });

  it('画面の中の物まで: 「物」は「画面」の中・行き方の最後に画面の中の物', () => {
    const hit = scoreEntry('手取り', TAX);
    expect(whereAnswer(hit)).toBe(
      '🧭 「手取り」は「税務試算」の画面の中にあります。\n行き方: メニューの「🧾 バックオフィス」 → 「税務試算」 → 画面の中の「手取り」\nいまその画面を開きます。',
    );
  });

  it('AI へ添える参考: 合う画面が無ければ何も添えず、あれば面・物・画面の名前と行き方を並べる', () => {
    expect(knowledgeHintForLlm([])).toBe('');
    const hits = [scoreEntry('カカオ', FARM), scoreEntry('手取り', TAX), scoreEntry('税務', TAX)];
    expect(knowledgeHintForLlm(hits)).toBe(
      '\n\n(参考: このアプリで関係しそうな画面 —— ' +
        '「カカオ・クラフトチョコ」: メニューの「🛠 開発・製造・現場」 → 「水耕栽培・養蜂・養殖」 → 画面の上のボタン「カカオ・クラフトチョコ」 / ' +
        '「手取り」: メニューの「🧾 バックオフィス」 → 「税務試算」 → 画面の中の「手取り」 / ' +
        '「税務試算」: メニューの「🧾 バックオフィス」 → 「税務試算」)',
    );
  });

  it('画面まで (面も物も無いとき)', () => {
    const hit = scoreEntry('税務', TAX);
    expect(whereAnswer(hit)).toBe(
      '🧭 「税務試算」の画面です。\n行き方: メニューの「🧾 バックオフィス」 → 「税務試算」\nいまその画面を開きます。',
    );
  });
});
