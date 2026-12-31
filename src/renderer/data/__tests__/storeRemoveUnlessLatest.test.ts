/**
 * `store.removeUnlessLatest` —— その行が、いまの最新でなければ消す (2026-12-31)。
 *
 * 最新の 1 件を採用する記録 (3 年の資金計画) は、保存のたびに行を足す。前の保存を消す口が、消す前に
 * 「選んだ行が最新なら消さない」と確かめても、確かめてから消すまでの間に、別の画面で新しい行が消されると、
 * 選んだ行が最新になっている —— 素の `remove` はそれを消し、採用される計画が黙って 1 つ前へ戻る。
 *
 * 背骨は 3 つ:
 *  1. **答えの 3 通り** —— 消した / 最新だった / もう無い。消さなかったときは、何も消さず、何も知らせない。
 *  2. **最新の選び方は `latestRecord(list(…))` と同じ** —— 索引は id の順に返すので、並びの先頭や末尾を最新と取り違えない。
 *  3. **その collection の行だけ** —— 別の collection の同じ id は消さない。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecordStore } from '../store';
import { latestRecord } from '../latestRecord';
import { subscribeCollection, _resetCollectionSubscribersForTests } from '../collectionChange';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';

// 形の検査 (`importAll` の関門) を通る標本にする —— 同点は `importAll` でしか作れない。
const C = 'highlight-settings';
const A = { declineWarnStreak: 2, declineCriticalStreak: 3, laborShareWarnPct: 60 };
const B = { ...A, laborShareWarnPct: 61 };
const T = 1_700_000_000_000;

let fired = 0;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  fired = 0;
  subscribeCollection(C, () => {
    fired++;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const ids = async (): Promise<string[]> => (await getRecordStore().list(C)).map((r) => r.id).sort();
const latestId = async (): Promise<string | undefined> => latestRecord(await getRecordStore().list(C))?.id;
const row = (id: string, createdAt: number, data: Record<string, unknown> = A) => ({ id, collection: C, createdAt, updatedAt: createdAt, data: { ...data } });

describe('removeUnlessLatest —— 答えの 3 通り', () => {
  it('★ 最新でない行は消す (その行だけ)。消したら知らせる', async () => {
    const store = getRecordStore();
    await store.importAll([row('old', T), row('mid', T + 10), row('new', T + 20, B)]);
    fired = 0;
    expect(await store.removeUnlessLatest(C, 'mid')).toBe('removed');
    expect(await ids()).toEqual(['new', 'old']);
    expect(fired).toBe(1);
    expect(await store.removeUnlessLatest(C, 'old')).toBe('removed');
    expect(await ids()).toEqual(['new']);
    expect(fired).toBe(2);
  });

  it('★ 最新の行は消さない (何も消さず、何も知らせない)。1 件だけの行も、最新', async () => {
    const store = getRecordStore();
    await store.importAll([row('old', T), row('new', T + 20, B)]);
    fired = 0;
    expect(await store.removeUnlessLatest(C, 'new')).toBe('latest');
    expect(await ids()).toEqual(['new', 'old']);
    expect(fired).toBe(0);
    // 前の保存を消して 1 件になっても、その 1 件は消さない。
    expect(await store.removeUnlessLatest(C, 'old')).toBe('removed');
    expect(await store.removeUnlessLatest(C, 'new')).toBe('latest');
    expect(await ids()).toEqual(['new']);
    expect(fired).toBe(1);
  });

  it('★ もう無い行は「無い」と答える (何も消さず、何も知らせない)。空の collection でも同じ', async () => {
    const store = getRecordStore();
    expect(await store.removeUnlessLatest(C, 'nobody')).toBe('gone');
    await store.importAll([row('old', T), row('new', T + 20, B)]);
    fired = 0;
    expect(await store.removeUnlessLatest(C, 'nobody')).toBe('gone');
    expect(await store.removeUnlessLatest(C, '')).toBe('gone');
    expect(await ids()).toEqual(['new', 'old']);
    expect(fired).toBe(0);
    // 消した行を、もう 1 度消そうとしても「無い」。
    expect(await store.removeUnlessLatest(C, 'old')).toBe('removed');
    expect(await store.removeUnlessLatest(C, 'old')).toBe('gone');
    expect(fired).toBe(1);
  });

  it('★ 別の collection の行は、同じ id でも消さない (「無い」と答える)', async () => {
    const store = getRecordStore();
    const other = await store.insert('sales-entries', { date: '2026-12-01', channel: 'store', amount: 1000, orders: 1 });
    await store.importAll([row('old', T), row('new', T + 20, B)]);
    fired = 0;
    expect(await store.removeUnlessLatest(C, other.id)).toBe('gone');
    expect((await store.list('sales-entries')).map((r) => r.id)).toEqual([other.id]);
    expect(fired).toBe(0);
    // その collection の中では、その行は 1 件だけなので最新。
    expect(await store.removeUnlessLatest('sales-entries', other.id)).toBe('latest');
    expect((await store.list('sales-entries')).map((r) => r.id)).toEqual([other.id]);
  });

  it('collection の名前が不正なら投げる (何も読まない)', async () => {
    await expect(getRecordStore().removeUnlessLatest('../x', 'a')).rejects.toThrow('collection が不正です');
    await expect(getRecordStore().removeUnlessLatest('', 'a')).rejects.toThrow('collection が不正です');
  });
});

describe('removeUnlessLatest —— 最新の選び方は latestRecord と同じ', () => {
  /*
   * 索引は同じ collection の中を **id の順**に返す (新しい順ではない)。id が乱数 (uuid) だと並びは偶然で決まるので、
   * id を選んで並びを固定する (先に並ぶ行が新しい形・後に並ぶ行が新しい形の両方)。
   */
  it('★ 索引 (id の順) で先に並ぶ行が古くても、createdAt の新しい行を最新として守る', async () => {
    const store = getRecordStore();
    await store.importAll([row('a-older', T), row('b-newer', T + 10, B)]);
    expect(await latestId()).toBe('b-newer');
    expect(await store.removeUnlessLatest(C, 'b-newer'), '索引で後に並ぶ新しい行を消した').toBe('latest');
    expect(await store.removeUnlessLatest(C, 'a-older')).toBe('removed');
    expect(await ids()).toEqual(['b-newer']);
  });

  it('★ 索引 (id の順) で先に並ぶ行が新しくても、その行を最新として守る', async () => {
    const store = getRecordStore();
    await store.importAll([row('a-newer', T + 10, B), row('b-older', T)]);
    expect(await latestId()).toBe('a-newer');
    expect(await store.removeUnlessLatest(C, 'a-newer'), '索引で先に並ぶ新しい行を消した').toBe('latest');
    expect(await store.removeUnlessLatest(C, 'b-older')).toBe('removed');
    expect(await ids()).toEqual(['a-newer']);
  });

  it('★ createdAt が同じ 2 行なら、一覧で先の行が最新 (latestRecord(list) と同じ行を守る)', async () => {
    const store = getRecordStore();
    await store.importAll([row('b-row', T), row('a-row', T, B)]);
    const chosen = await latestId();
    const other = chosen === 'a-row' ? 'b-row' : 'a-row';
    expect(await store.removeUnlessLatest(C, chosen as string), '採用される行を消した').toBe('latest');
    expect(await store.removeUnlessLatest(C, other)).toBe('removed');
    expect(await ids()).toEqual([chosen]);
  });
});

describe('removeUnlessLatest —— 確かめるのと消すのが 1 つの取引', () => {
  it('★ 全部の行へ同時に投げても、最新の 1 件は必ず残る', async () => {
    const store = getRecordStore();
    await store.importAll([row('r1', T), row('r2', T + 10), row('r3', T + 20), row('r4', T + 30, B)]);
    const answers = await Promise.all(['r4', 'r1', 'r3', 'r2'].map((id) => store.removeUnlessLatest(C, id)));
    expect(answers).toEqual(['latest', 'removed', 'removed', 'removed']);
    expect(await ids()).toEqual(['r4']);
  });

  it('★ 新しい行の削除と同時に投げても、「最新になった行」を消さない (どちらが先でも、1 件は残る)', async () => {
    const store = getRecordStore();
    await store.importAll([row('old', T), row('new', T + 20, B)]);
    // 先に走る方: 新しい行の削除 → 古い行が最新になる → 「最新」と答えて消さない。
    const [, answer] = await Promise.all([store.remove('new'), store.removeUnlessLatest(C, 'old')]);
    expect(answer).toBe('latest');
    expect(await ids()).toEqual(['old']);
  });
});
