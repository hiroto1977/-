/**
 * **紙を刷るとき、紙の外の部品を一緒に刷らない** (2026-12-17)。
 *
 * 殻 (村の殻・旧い殻) は、開いた画面の下に「事業・数値の手入力」の欄を 1 か所で描く。紙 (契約書・提出用の書面・
 * 記録用紙) を刷る規則はサイドバー・上部バー・会話・窓の枠を隠していたが、**この欄を隠す規則が無かった**。
 * 実測 (2026-12-17 · 実 chromium で PDF にして字を読む): 書類スタジオの秘密保持契約書・毎日の点検の記録用紙の
 * どちらも、最後に「▸ 事業・数値の手入力 この画面に任意の数値を足す / 置き換える（0 件）」の 1 行が刷られていた。
 * 紙の外で見えていた部品は、どの紙でもこの欄 1 つだけだった。
 *
 * ここは**規則の綴りと母集団**を留める: 殻が画面の隣に描く部品を原文から拾い、台帳 (部品 → 印刷で隠す selector) と
 * 両方向に突き合わせ、台帳の selector に印刷の規則が在ることを見る。殻に部品を足したら、ここで落ちて
 * 「刷るときどうするか」を書かせる。描画済みの形は実機の suite `kessanTax` が見る。
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readOriginalSource } from '../../shared/__tests__/originalSource';
import { declOf, rules } from './themeCss';

const RENDERER = join(__dirname, '..');
const PRINT = '@media print';

/** 殻のファイルと、その中で開いた画面を描く部品の名前。 */
const SHELLS: readonly { readonly file: string; readonly page: string }[] = [
  { file: 'components/VillageShell.tsx', page: 'OpenPage' },
  { file: 'App.tsx', page: 'PageComponent' },
];

/** 殻が画面の隣 (同じ境界の中) に描く部品 → 部品のファイルと、印刷で隠す selector。 */
const SIBLINGS: Readonly<Record<string, { readonly file: string; readonly attr: string }>> = {
  ManualDataSection: { file: 'components/ManualDataSection.tsx', attr: 'data-manual-data' },
};

/** 開いた画面と同じ境界 (`PageErrorBoundary`) の中に描かれる、画面以外の部品の名前。 */
function siblingsOf(src: string, page: string): string[] {
  const at = src.indexOf(`<${page} />`);
  if (at < 0) throw new Error(`<${page} /> が見つからない`);
  const start = src.lastIndexOf('<PageErrorBoundary', at);
  const end = src.indexOf('</PageErrorBoundary>', at);
  if (start < 0 || end < 0) throw new Error(`<${page} /> を囲む境界が見つからない`);
  return [...src.slice(start, end).matchAll(/<([A-Z]\w*)\b/g)].map((m) => m[1]!).filter((n) => n !== 'PageErrorBoundary' && n !== page);
}

const hides = (css: string | undefined, attr: string): boolean => {
  const rule = (css === undefined ? rules() : rules(css)).find((r) => r.context === PRINT && r.selector === `body.ds-printing [${attr}]`);
  return rule !== undefined && /^none\s*!important$/.test(declOf(rule, 'display') ?? '');
};

describe('紙を刷るとき、殻が画面の隣に描く部品は刷らない', () => {
  it('★ 殻が画面の隣に描く部品は、台帳のとおり (両方向 —— 足したら、刷るときどうするかを書く)', () => {
    for (const shell of SHELLS) {
      const found = siblingsOf(readOriginalSource(join(RENDERER, shell.file)), shell.page);
      expect([shell.file, [...new Set(found)].sort()]).toEqual([shell.file, Object.keys(SIBLINGS).sort()]);
    }
  });

  it('★ 台帳の部品はどれも、印刷の規則で隠す (display: none !important)', () => {
    for (const [name, { attr }] of Object.entries(SIBLINGS)) {
      expect([name, hides(undefined, attr)]).toEqual([name, true]);
    }
  });

  it('台帳の印 (属性) は、部品の原文に属性として在る', () => {
    for (const [name, { file, attr }] of Object.entries(SIBLINGS)) {
      const src = readOriginalSource(join(RENDERER, file));
      expect([name, new RegExp(`<div\\s+${attr}\\s`).test(src)]).toEqual([name, true]);
    }
  });

  it('標本: 針は直す前の形 (隠す規則が無い・!important が無い・印刷の外に在る) を落とし、足した部品を拾う', () => {
    const before = '@media print { body.ds-printing .village-hall-body { overflow: visible; padding: 0; } }';
    expect(hides(before, 'data-manual-data')).toBe(false);
    expect(hides('@media print { body.ds-printing [data-manual-data] { display: none; } }', 'data-manual-data')).toBe(false);
    expect(hides('body.ds-printing [data-manual-data] { display: none !important; }', 'data-manual-data')).toBe(false);
    expect(hides('@media print { body.ds-printing [data-manual-data] { display: none !important; } }', 'data-manual-data')).toBe(true);

    const shell = '<PageErrorBoundary label={t}>\n<OpenPage />\n<ManualDataSection scope={id} />\n<NewBand />\n</PageErrorBoundary>';
    expect(siblingsOf(shell, 'OpenPage')).toEqual(['ManualDataSection', 'NewBand']);
    // 境界の外の部品は数えない。
    expect(siblingsOf(`<Outside />\n${shell}\n<After />`, 'OpenPage')).toEqual(['ManualDataSection', 'NewBand']);
  });
});
