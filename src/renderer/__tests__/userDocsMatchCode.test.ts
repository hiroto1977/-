import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BROWSER_LIVE_READ_SERVICES } from '../../shared/browserFetchReach';
import { SERVICE_IDS } from '../../shared/serviceId';
import { SERVICES } from '../services';
import { proxyRoutedActions } from './webShimScan';
import { originalSourcePath, readOriginalSource } from '../../shared/__tests__/originalSource';

/**
 * ★ 利用者が最初に読む 2 つの文書 (`README.md` / `docs/USER_GUIDE.md`) の数と一覧を、実物と突き合わせる。
 *
 * 2026-12-09 のナレッジ化で、`docs/USER_GUIDE.md` が「ブラウザ版でできないことは特にありません。63 サービスすべて
 * 利用できます」と書いていたのを見つけた。実物は 80 サービスで、ブラウザ版で実データを取れる連携先は一部だけ
 * (`BROWSER_LIVE_READ_SERVICES`)。`README.md` にも 63・2243 件・61 ページ・30 modules が残っていた。
 * どちらも照合する機械が無く、誰も検算しなかった —— 写しの数は、機械が結ばなければ必ず古びる。
 */
// 変異検査の sandbox でも本物の木を読む (__dirname を先に戻す)。
const ROOT = path.resolve(originalSourcePath(__dirname), '../../..');
const read = (rel: string): string => readOriginalSource(path.join(ROOT, rel));
const README = read('README.md');
const GUIDE = read('docs/USER_GUIDE.md');

const labelOf = (id: string): string => {
  const s = SERVICES.find((x) => x.id === id);
  if (s === undefined) throw new Error(`サイドバーに無い id: ${id}`);
  return s.label;
};

/** 「N サービス」と数を名乗る所 (歴史の注記 —— 「」で引用した古い数 —— は数えない)。 */
const SERVICE_COUNT = /(\d+) ?サービス|サービス一覧 \((\d+)\)/g;
function claimedServiceCounts(text: string): number[] {
  const out: number[] = [];
  for (const line of text.split('\n')) {
    if (/「[^」]*\d+ ?services?[^」]*」/.test(line)) continue;
    for (const m of line.matchAll(SERVICE_COUNT)) out.push(Number(m[1] ?? m[2]));
  }
  return out;
}

/** 区切りの「・」で並べた名前の一覧 (名前の後ろの「 (…)」の補足は落とす)。 */
const names = (list: string): string[] =>
  list.split('・').map((x) => x.replace(/\s*\([^)]*\)\s*$/, '').trim()).filter((x) => x !== '');

describe('★ 利用者向けの文書の数と一覧は実物と一致する', () => {
  it('「N サービス」と名乗る数は、サービスの実数と一致する', () => {
    const claims = [...claimedServiceCounts(README), ...claimedServiceCounts(GUIDE)];
    // 床: README は少なくとも見出しと本文で 2 度名乗る (走査が空になって自明に通らないため)。
    expect(claims.length).toBeGreaterThanOrEqual(2);
    for (const n of claims) expect(n).toBe(SERVICE_IDS.length);
    // 針が古い数に当たる標本。
    expect(claimedServiceCounts('63 サービスすべて利用できます')).toEqual([63]);
    expect(claimedServiceCounts('## サービス一覧 (63)')).toEqual([63]);
    // 「」で引いた歴史の注記は数えない。
    expect(claimedServiceCounts('「unit tests 2243」「63 services」と書いたまま')).toEqual([]);
  });

  it('ブラウザ版で実データを取れる連携先の一覧は、BROWSER_LIVE_READ_SERVICES と同じ', () => {
    const m = /ブラウザ版で取れるのは一部だけ\*\*です \(([^)]+)\)/.exec(GUIDE);
    expect(m, 'USER_GUIDE の「方法 A」に一覧が無い').not.toBeNull();
    const listed = names(m![1]!).sort();
    expect(listed).toEqual(BROWSER_LIVE_READ_SERVICES.map(labelOf).sort());
  });

  it('ブラウザ版でプロキシが要る連携先の一覧は、web-shim がプロキシへ回す連携先と同じ', () => {
    const m = /\*\*直接通信できません\*\* \([^)]*\): ([^\n]+?)。\n/.exec(GUIDE);
    expect(m, 'USER_GUIDE の「CORS で動かないサービス」に一覧が無い').not.toBeNull();
    const listed = names(m![1]!).sort();
    const routed = [...new Set(proxyRoutedActions(read('src/renderer/web-shim.ts')).map((k) => k.split('/')[0]!))];
    expect(routed.length).toBeGreaterThanOrEqual(5);
    expect(listed).toEqual(routed.map(labelOf).sort());
  });

  it('「全部使える」「できないことは特にない」とブラウザ版を言い切らない', () => {
    const FORBIDDEN = /できないことは特にありません|すべて両方で使えます|サービスすべて利用できます/;
    expect(GUIDE).not.toMatch(FORBIDDEN);
    expect(README).not.toMatch(FORBIDDEN);
    // 針が直す前の文に当たる標本。
    expect('ブラウザ版でできないことは特にありません。63 サービスすべて利用できます。').toMatch(FORBIDDEN);
  });
});
