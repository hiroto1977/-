/**
 * **記録用紙の列の幅** (2026-12-17 · 実機で刷って測った)。
 *
 * 衛生管理の記録用紙 (食品の画面) は、日 × 点検の項目の表を A4 縦 (本文の幅 182mm = 688px) に刷る。表は中身で
 * 幅を分けるので、長い「気づいたこと」が 1 件在ると点検の列が **18px** まで縮み、見出し (「従事者の体調」
 * 「原材料の受入」) が 1 字ずつ縦に折れていた。振り返りの書く欄も、見出し 30% と書いたつもりが
 * `.bank-meta td { width: 34% }` が先に効いて**半々** (327px / 361px) に割れていた。
 *
 * ここは**規則の綴りと算術**を留める (jsdom は割り付けをしない): 見出しの列に最小の幅が在ること・その合計が
 * 紙の幅に収まり「気づいたこと」に書く幅が残ること・書く欄の幅が見出しと足して 100% になること。
 * 描いた幅そのものは実機の suite `kessanTax` が、両方の殻で測る。
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readOriginalSource } from '../../shared/__tests__/originalSource';
import { HYGIENE_CHECKS } from '../data/foodBusiness';
import { declOf, rules, type CssRule } from './themeCss';

const RENDERER = join(__dirname, '..');
/** A4 縦 (210mm) − 左右の余白 14mm × 2 = 182mm。96dpi で 688px。 */
const PAPER_PX = 688;
const PT = 96 / 72;

const rule = (selector: string, css?: string): CssRule | undefined =>
  (css === undefined ? rules() : rules(css)).filter((r) => r.context === '' && r.selector === selector).pop();

/** `5em` → 5。em で書いていなければ null (px で書くと、字の大きさを変えた日に合わなくなる)。 */
function em(value: string | undefined): number | null {
  const m = /^(\d+(?:\.\d+)?)em$/.exec(value ?? '');
  return m === null ? null : Number(m[1]);
}

const pct = (value: string | undefined): number | null => {
  const m = /^(\d+(?:\.\d+)?)%$/.exec(value ?? '');
  return m === null ? null : Number(m[1]);
};

describe('記録用紙の表の、見出しの列の最小の幅', () => {
  const tempEm = em(declOf(rule('.food-sheet-table th.food-sheet-temp') ?? { selector: '', decls: [], context: '' }, 'min-width'));
  const checkEm = em(declOf(rule('.food-sheet-table th.food-sheet-check') ?? { selector: '', decls: [], context: '' }, 'min-width'));

  it('★ 点検の列は 4 字ぶん以上・温度の列は 3 字ぶん以上 (見出しが 1 字ずつ縦に折れない)', () => {
    expect(checkEm).not.toBeNull();
    expect(tempEm).not.toBeNull();
    expect(checkEm!).toBeGreaterThanOrEqual(4);
    expect(tempEm!).toBeGreaterThanOrEqual(3);
  });

  it('★ 最小の幅を全部足しても紙に収まり、「気づいたこと」に紙の 4 分の 1 以上が残る (項目を足したら、ここで測り直す)', () => {
    const cell = rule('.food-sheet-table th, .food-sheet-table td');
    const fontPt = /^(\d+(?:\.\d+)?)pt$/.exec(declOf(cell!, 'font-size') ?? '');
    expect(fontPt).not.toBeNull();
    const fontPx = Number(fontPt![1]) * PT;
    // 1 列 = 最小の幅 + 左右の詰め物 (3px × 2) + 罫 (1px)。日の列は 2 桁 + 詰め物でおよそ 20px。
    const col = (n: number): number => n * fontPx + 7;
    const used = 20 + 2 * col(tempEm!) + HYGIENE_CHECKS.length * col(checkEm!);
    expect(PAPER_PX - used).toBeGreaterThanOrEqual(PAPER_PX / 4);
  });

  it('★ 見出しの印 (class) は、記録用紙の原文に在る (規則だけが残って、当たる相手が居ない形にしない)', () => {
    const src = readOriginalSource(join(RENDERER, 'pages/FoodPage.tsx'));
    expect(src).toContain('className="food-sheet-temp"');
    expect(src).toContain('className="food-sheet-check"');
  });
});

describe('記録用紙の振り返りの、書く欄の幅', () => {
  it('★ 書く欄は紙の 6 割以上で、見出しと足して 100% (書く欄の側にも幅を書く)', () => {
    const th = pct(declOf(rule('.food-sheet-review th')!, 'width'));
    const td = pct(declOf(rule('.food-sheet-review td')!, 'width'));
    expect(td).not.toBeNull();
    expect(td!).toBeGreaterThanOrEqual(60);
    expect(th! + td!).toBe(100);
  });

  it('★ 書く欄の幅は、紙の表の共通の規則 (.bank-meta td) より後ろに書く (同じ強さなので、後ろが勝つ)', () => {
    const order = rules().filter((r) => r.context === '').map((r) => r.selector);
    const shared = order.findIndex((sel) => sel.split(',').some((one) => one.trim() === '.bank-meta td') || sel === '.bank-meta td');
    const own = order.lastIndexOf('.food-sheet-review td');
    expect(shared).toBeGreaterThanOrEqual(0);
    expect(own).toBeGreaterThan(shared);
  });

  it('標本: 針は直す前の形 (書く欄に幅が無い・px で書いた最小の幅) を落とす', () => {
    const before = '.food-sheet-review th { width: 30%; } .food-sheet-review td { height: 18mm; }';
    expect(pct(declOf(rule('.food-sheet-review td', before)!, 'width'))).toBeNull();
    expect(pct(declOf(rule('.food-sheet-review th', before)!, 'width'))).toBe(30);
    expect(em('48px')).toBeNull();
    expect(em(undefined)).toBeNull();
    expect(em('4.5em')).toBe(4.5);
    // 同じ selector が 2 度在れば、後ろの規則を読む (CSS は後ろが勝つ)。
    expect(pct(declOf(rule('.x td', '.x td { width: 10%; } .x td { width: 70%; }')!, 'width'))).toBe(70);
  });
});
