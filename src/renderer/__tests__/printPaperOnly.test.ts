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
 *
 * **同じ日の続き (既定の殻で刷って測った)**: 殻は画面の境界の**外**にも部品を描く。既定の殻 (サイドバー) の
 * 「先頭へ戻る」の丸いボタンは位置が固定で、下へ送った状態で刷ると紙の右下に重なって刷られていた (PDF の絵で確認)。
 * 位置が固定の部品はどのページにも刷られるので、**位置が固定の規則を stylesheet から全部拾い**、1 つずつ
 * 「印刷で隠す」か「流れに戻す」かを台帳に書かせる (両方向)。端末の保存の知らせ (両方の殻が画面の上に描く) も隠す。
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

/** 印刷の規則 (`@media print` の `body.ds-printing <tail>`) のうち、`display: none !important` を持つ物の tail。 */
function printHidden(css?: string): Set<string> {
  const out = new Set<string>();
  for (const r of css === undefined ? rules() : rules(css)) {
    if (r.context !== PRINT || !/^none\s*!important$/.test(declOf(r, 'display') ?? '')) continue;
    for (const one of r.selector.split(',')) {
      const m = /^body\.ds-printing (\S+)$/.exec(one.trim());
      if (m !== null) out.add(m[1]!);
    }
  }
  return out;
}

const hides = (css: string | undefined, attr: string): boolean => printHidden(css).has(`[${attr}]`);

/**
 * 殻が画面の境界の**外**に描く部品 → 印 (class / 属性) を書いている原文と、印刷で隠す selector。
 * 境界の中の部品 (上の `SIBLINGS`) と違い、原文の 1 か所から機械では拾えない —— 位置が固定の物は下の
 * `FIXED` が stylesheet から拾い、画面の上に描く知らせはここに名指しする。
 */
const OUTSIDE: Readonly<Record<string, { readonly file: string; readonly written: string; readonly selector: string }>> = {
  '先頭へ戻るボタン (既定の殻)': { file: 'App.tsx', written: 'className={`scroll-top ', selector: '.scroll-top' },
  '端末の保存の知らせ (両方の殻)': { file: 'components/DeviceStoreFailureBanner.tsx', written: 'data-device-store-failure=', selector: '[data-device-store-failure]' },
};

/**
 * 位置が固定 (`position: fixed`) の規則 → 刷るときの扱い。`hide` は印刷で隠す selector (自分か、同じ要素に付く class)、
 * `static` は印刷で流れに戻す (紙を入れている枠)。**位置が固定の部品は、刷るとどのページにも重なる。**
 */
const FIXED: Readonly<Record<string, { readonly hide: string } | { readonly static: true }>> = {
  '.sidebar-backdrop': { hide: '.sidebar-backdrop' },
  '.scroll-top': { hide: '.scroll-top' },
  '.concierge.floating': { hide: '.concierge' },
  // 浮いた 🤖 のボタンは `chatbot-widget concierge-fab` と 2 つの class を持つ (ChatbotWidget.tsx)。
  '.concierge-fab': { hide: '.chatbot-widget' },
  '.sidebar': { hide: '.sidebar' },
  '.village-hall-backdrop': { hide: '.village-hall-backdrop' },
  // 窓そのものは紙を入れている枠 —— 隠さず、流れに戻す。
  '.village-hall': { static: true },
};

/** stylesheet の、印刷の外で `position: fixed` を持つ規則の selector。 */
function fixedSelectors(css?: string): string[] {
  const all = css === undefined ? rules() : rules(css);
  return [...new Set(all.filter((r) => !r.context.includes(PRINT) && declOf(r, 'position') === 'fixed').map((r) => r.selector))].sort();
}

/** 印刷の規則が、その selector を流れに戻している (`position: static`) か。 */
const madeStatic = (selector: string): boolean =>
  rules().some((r) => r.context === PRINT && r.selector === `body.ds-printing ${selector}` && declOf(r, 'position') === 'static');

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

  it('★ 殻が境界の外に描く部品 (先頭へ戻るボタン・端末の保存の知らせ) も、印刷の規則で隠す', () => {
    const hidden = printHidden();
    for (const [name, { file, written, selector }] of Object.entries(OUTSIDE)) {
      expect([name, hidden.has(selector)]).toEqual([name, true]);
      // 印は部品の原文に在る (規則だけが残って、隠す相手が居ない形にしない)。
      expect([name, readOriginalSource(join(RENDERER, file)).includes(written)]).toEqual([name, true]);
    }
    // 端末の保存の知らせは、どちらの殻も画面の境界の外に描く (だから境界の中の台帳には現れない)。
    for (const shell of SHELLS) {
      const src = readOriginalSource(join(RENDERER, shell.file));
      expect([shell.file, src.includes('<DeviceStoreFailureBanner />')]).toEqual([shell.file, true]);
      expect([shell.file, siblingsOf(src, shell.page).includes('DeviceStoreFailureBanner')]).toEqual([shell.file, false]);
    }
  });

  it('★ 位置が固定の規則は、台帳のとおり (両方向) —— 刷るときは隠すか、流れに戻す', () => {
    expect(fixedSelectors()).toEqual(Object.keys(FIXED).sort());
    const hidden = printHidden();
    for (const [selector, how] of Object.entries(FIXED)) {
      const ok = 'hide' in how ? hidden.has(how.hide) : madeStatic(selector);
      expect([selector, ok]).toEqual([selector, true]);
    }
  });

  it('標本: 位置が固定の規則を拾う針と、まとめて書いた隠す規則を読む針', () => {
    const css =
      '.a { position: fixed; } .b { position: absolute; } @media (max-width: 768px) { .c { position: fixed; } }' +
      '@media print { .d { position: fixed; } body.ds-printing .a, body.ds-printing .c { display: none !important; } body.ds-printing .e { display: none; } }';
    // 印刷の中の規則は母集団に入れない (刷るときの形そのもの)。幅で切り替える規則の中は拾う。
    expect(fixedSelectors(css)).toEqual(['.a', '.c']);
    // カンマで並べた規則は 1 つずつ読む。`!important` の無い規則は数えない。
    expect([...printHidden(css)].sort()).toEqual(['.a', '.c']);
    // 直す前の形: 先頭へ戻るボタンを隠す規則が無い。
    expect(printHidden('@media print { body.ds-printing .sidebar { display: none !important; } }').has('.scroll-top')).toBe(false);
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
