/**
 * 画面の節の名前の表 (`data/screenSections.generated.ts`) —— 全画面のファイルから
 * `scripts/build-screen-sections.cjs` が組む生成物。committed が実物と食い違えば、コンシェルジュは
 * 消えた節へ案内し、新しい節を知らない。
 */
import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
const gen = require('../../../scripts/build-screen-sections.cjs') as {
  buildTable: (root?: string) => Record<string, string[]>;
  render: (t: Record<string, string[]>) => string;
  sectionTitles: (src: string) => string[];
  pageFiles: (root: string) => Map<string, string>;
  OUT: string;
};
import { SERVICES } from '../services';
import { readOriginalSource } from '../../shared/__tests__/originalSource';

const ROOT = resolve(__dirname, '../../..');

describe('画面の節の名前の表', () => {
  it('★ committed は全画面のファイルから組み直した物と一致する (古ければ node scripts/build-screen-sections.cjs)', () => {
    expect(readOriginalSource(resolve(ROOT, 'src/renderer/data/screenSections.generated.ts'))).toBe(gen.render(gen.buildTable(ROOT)));
  });

  it('画面の id とファイルの対応は全画面ぶん在る', () => {
    expect([...gen.pageFiles(ROOT).keys()].sort()).toEqual(SERVICES.map((s) => s.id).sort());
  });

  it('字面が固定の題名だけを、重複なしに出てくる順で拾う (注記と補間は拾わない)', () => {
    const src = [
      '<Section title="一つ目">',
      '<Section title={`補間 ${x}`}>',
      '/* <Section title="注記の中"> */',
      '<Section title="二つ目" count={1}>',
      '<Section title="一つ目">',
    ].join('\n');
    expect(gen.sectionTitles(src)).toEqual(['一つ目', '二つ目']);
  });

  it('節の無い画面は表に載せない・載る画面はどれも 1 つ以上', () => {
    const t = gen.buildTable(ROOT);
    for (const titles of Object.values(t)) expect(titles.length).toBeGreaterThan(0);
    expect(Object.keys(t).length).toBeGreaterThanOrEqual(60);
  });
});
