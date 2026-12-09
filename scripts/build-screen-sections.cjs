#!/usr/bin/env node
'use strict';
/**
 * 画面の節の名前の表を組む (2026-12-08)。
 *
 * コンシェルジュの索引 (`renderer/appKnowledgeIndex.ts`) が「◯◯はどこ？」に答えるには、画面の名前と
 * 説明だけでは足りない —— 利用者は画面の中の節 (「数値パラメータ」「接続状況ハブ」ほか) の名前で探す。
 * 節の名前は各画面のファイルに `<Section title="…">` として書かれているので、それを全画面から集めて
 * `src/renderer/data/screenSections.generated.ts` に書く (生成物 —— 手で編集しない)。
 *
 *   node scripts/build-screen-sections.cjs          書き直す
 *   node scripts/build-screen-sections.cjs --check  書かずに、committed と一致するかだけ見る
 *
 * 画面の id と画面のファイルの対応は `src/renderer/services.ts` から読む (`id: '…'` の後の最初の
 * `page: X` と、`import { X } from './pages/X'`)。節の名前は注記を落としてから、字面が固定の
 * `title="…"` だけを拾う (補間を含む題名は実行時に決まるので載せない)。
 */

const fs = require('node:fs');
const path = require('node:path');
const { stripComments } = require('./lib/strip-non-code.cjs');

const ROOT = path.resolve(__dirname, '..');
const OUT = 'src/renderer/data/screenSections.generated.ts';

/** services.ts から { id → ページのファイル (repo 相対) } を組む。 */
function pageFiles(root) {
  const src = stripComments(fs.readFileSync(path.join(root, 'src/renderer/services.ts'), 'utf8'));
  const imports = new Map();
  for (const m of src.matchAll(/import \{ (\w+) \} from '\.\/pages\/(\w+)';/g)) imports.set(m[1], `src/renderer/pages/${m[2]}.tsx`);
  const out = new Map();
  for (const m of src.matchAll(/id: '([\w-]+)',[\s\S]*?page: (\w+),/g)) {
    const file = imports.get(m[2]);
    if (file === undefined) throw new Error(`services.ts: ${m[1]} の page ${m[2]} の import が見つからない`);
    out.set(m[1], file);
  }
  return out;
}

/** ページのファイルから節の名前 (重複なし・出てくる順)。 */
function sectionTitles(source) {
  const titles = [];
  for (const m of stripComments(source).matchAll(/<Section title="([^"]+)"/g)) {
    if (!titles.includes(m[1])) titles.push(m[1]);
  }
  return titles;
}

/** 全画面の表 (id の昇順・節の無い画面は載せない)。 */
function buildTable(root = ROOT) {
  const table = {};
  for (const [id, file] of [...pageFiles(root)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const titles = sectionTitles(fs.readFileSync(path.join(root, file), 'utf8'));
    if (titles.length > 0) table[id] = titles;
  }
  return table;
}

/** 生成物の本文。 */
function render(table) {
  const lines = Object.entries(table).map(([id, titles]) => `  ${JSON.stringify(id)}: ${JSON.stringify(titles)},`);
  return [
    '/**',
    ' * 画面の節の名前 (`<Section title="…">`) —— scripts/build-screen-sections.cjs が生成する。手で編集しない。',
    ' * 再生成は `node scripts/build-screen-sections.cjs`。committed と一致することは',
    ' * `renderer/__tests__/screenSections.test.ts` が見る。',
    ' */',
    "import type { ServiceId } from '../../shared/serviceId';",
    '',
    'export const SCREEN_SECTIONS: Readonly<Partial<Record<ServiceId, readonly string[]>>> = {',
    ...lines,
    '};',
    '',
  ].join('\n');
}

function main(argv) {
  const next = render(buildTable());
  const outPath = path.join(ROOT, OUT);
  if (argv.includes('--check')) {
    const now = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : '';
    if (now !== next) {
      console.error(`❌ ${OUT} が古い。node scripts/build-screen-sections.cjs で再生成する`);
      return 1;
    }
    console.log(`✅ ${OUT} は最新`);
    return 0;
  }
  fs.writeFileSync(outPath, next);
  console.log(`✅ ${OUT} を書いた`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { pageFiles, sectionTitles, buildTable, render, OUT };
