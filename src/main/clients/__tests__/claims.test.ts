import { describe, expect, it, vi } from 'vitest';
import { fetchClaimsSnapshot } from '../claims';
import { CLAIM_CHANNELS, CLAIM_LEVELS, CLAIM_OWNER_NOTE } from '../../../shared/claimShield';
import { SNAPSHOT } from '../../../renderer/data/snapshot';

describe('fetchClaimsSnapshot (ローカル; 貼り付けた文は画面の中だけ)', () => {
  it('網を叩かず、窓口と判定の段の一覧だけを返す (人の文を持たない)', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const snap = await fetchClaimsSnapshot({ token: 'unused', fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(snap.channels.map((c) => c.id)).toEqual([...CLAIM_CHANNELS]);
    expect(snap.levels.map((l) => l.id)).toEqual([...CLAIM_LEVELS]);
    expect(snap.ownerNote).toBe(CLAIM_OWNER_NOTE);
    expect(Object.keys(snap)).toEqual(['channels', 'levels', 'ownerNote']);
  });

  it('資格情報が無くても失敗しない (LOCAL_SERVICES)', async () => {
    await expect(fetchClaimsSnapshot({ token: '' })).resolves.toEqual(SNAPSHOT.claims);
  });
});
