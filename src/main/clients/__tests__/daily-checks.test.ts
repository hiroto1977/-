import { describe, expect, it, vi } from 'vitest';
import { fetchDailyChecksSnapshot } from '../daily-checks';
import { DAILY_CHECK_EXAMPLES } from '../../../shared/dailyChecksGuide';
import { SNAPSHOT } from '../../../renderer/data/snapshot';

describe('fetchDailyChecksSnapshot (ローカル; 利用者の記録は持たない)', () => {
  it('網を叩かず、項目の例だけを返す', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const snap = await fetchDailyChecksSnapshot({ token: 'unused', fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(snap.examples).toEqual(DAILY_CHECK_EXAMPLES);
    expect(Object.keys(snap)).toEqual(['examples']);
  });

  it('資格情報が無くても失敗しない (LOCAL_SERVICES)', async () => {
    await expect(fetchDailyChecksSnapshot({ token: '' })).resolves.toEqual(SNAPSHOT['daily-checks']);
  });
});
