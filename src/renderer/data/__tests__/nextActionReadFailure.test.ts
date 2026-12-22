/**
 * 「今やること」を保管層から読む (2026-12-22 · AI コンシェルジュの「おはよう」)。
 * **どの記録が 1 つ読めなくても、一覧を組まずに `null`** —— 読めない記録を 0 件として組むと、在る用事を無いと言う。
 * 画面と同じ一覧になることは `components/__tests__/nextActionsPanel.test.ts` が場面ごとに見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecordStore } from '../store';
import { readNextActionsNow } from '../nextActionSources';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';

const TODAY = '2026-12-09';

beforeEach(async () => {
  await resetRecordStore();
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function collectionsRead(): Promise<string[]> {
  const seen: string[] = [];
  const store = getRecordStore();
  const real = store.list.bind(store);
  const spy = vi.spyOn(store, 'list').mockImplementation(((c: string) => {
    seen.push(c);
    return real(c);
  }) as typeof store.list);
  await readNextActionsNow(TODAY);
  spy.mockRestore();
  return seen;
}

describe('readNextActionsNow —— 読めない記録', () => {
  it('★ 読む記録のどれか 1 つが読めなければ、一覧を組まない', async () => {
    const all = await collectionsRead();
    expect(new Set(all).size).toBe(16);
    expect(all).toHaveLength(16);
    const store = getRecordStore();
    const real = store.list.bind(store);
    for (const broken of all) {
      const spy = vi.spyOn(store, 'list').mockImplementation(((c: string) => (c === broken ? Promise.reject(new Error('locked')) : real(c))) as typeof store.list);
      expect(await readNextActionsNow(TODAY), broken).toBeNull();
      spy.mockRestore();
    }
    expect((await readNextActionsNow(TODAY))!.actions.length).toBeGreaterThan(0);
  });
});
