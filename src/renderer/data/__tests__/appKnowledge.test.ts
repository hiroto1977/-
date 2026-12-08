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
};

const TAX: KnowledgeEntry = {
  id: 'tax',
  label: '税務試算',
  english: 'Tax Estimate',
  description: '所得税と住民税の概算。',
  areaLabel: '🧾 バックオフィス',
  views: [],
  keywords: ['手取り', '消費税'],
};

const BLANK: KnowledgeEntry = {
  id: 'home',
  label: 'ホーム',
  english: 'Home',
  description: '',
  areaLabel: '🧱 共通基盤',
  views: [],
  keywords: [],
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
  it('問いが画面の名前を含めば 10 点 (中身の語としても名前に在るので 6 点が足される)', () => {
    expect(scoreEntry('ホームを開いて', BLANK).score).toBe(16);
    // 中身の語が名前の一部でしかないときは 6 点だけ
    expect(scoreEntry('ホーはどこ', { ...BLANK, label: 'ホーム' }).score).toBe(6);
  });

  it('英語の名前の 3 文字以上の語が問いに在れば 6 点ずつ (2 文字以下は数えない)', () => {
    expect(scoreEntry('tax の画面', TAX).score).toBe(6);
    expect(scoreEntry('estimate tax', TAX).score).toBe(12);
    expect(scoreEntry('ta', TAX).score).toBe(0);
    // 2 文字の英語の語と、区切りで出る空の語は数えない
    expect(scoreEntry('ai', { ...BLANK, english: ' AI Tools' }).score).toBe(0);
  });

  it('中身の語が名前に在れば 6 点、画面の中の物に在れば 6 点、説明に在れば 4 点', () => {
    expect(scoreEntry('税務はどこ', TAX).score).toBe(6);
    expect(scoreEntry('手取りはどこ', TAX).score).toBe(6);
    expect(scoreEntry('住民はどこ', TAX).score).toBe(4);
    // 1 つの語が名前と説明の両方に在れば両方を足す
    expect(scoreEntry('水耕の手順', { ...FARM, views: [] }).score).toBe(10);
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

  it('何も合わなければ 0 点で面は無い', () => {
    const hit = scoreEntry('こんにちは', FARM);
    expect(hit).toEqual({ entry: FARM, view: null, score: 0 });
  });
});

describe('引く', () => {
  it('下限に届かない画面は落とし、点の高い順に並べる', () => {
    expect(MIN_KNOWLEDGE_SCORE).toBe(4);
    const hits = findInApp('手取りはどこ', [BLANK, FARM, TAX]);
    expect(hits.map((h) => h.entry.id)).toEqual(['tax']);
    expect(findInApp('住民はどこ', [TAX]).map((h) => h.score)).toEqual([4]);
    expect(findInApp('天気は？', [BLANK, FARM, TAX])).toEqual([]);
  });

  it('高い順 (低い物が先に在っても後ろへ)', () => {
    const hits = findInApp('税務と手取りと住民', [{ ...TAX, id: 'linux', keywords: [] }, TAX]);
    expect(hits.map((h) => h.entry.id)).toEqual(['tax', 'linux']);
  });

  it('既定は 3 件まで・数を渡せばその数まで', () => {
    const many = [1, 2, 3, 4].map(() => TAX);
    expect(findInApp('手取り', many)).toHaveLength(3);
    expect(findInApp('手取り', many, 1)).toHaveLength(1);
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

  it('画面まで (面が無いとき)', () => {
    const hit = scoreEntry('手取り', TAX);
    expect(whereAnswer(hit)).toBe(
      '🧭 「税務試算」の画面です。\n行き方: メニューの「🧾 バックオフィス」 → 「税務試算」\nいまその画面を開きます。',
    );
  });
});
