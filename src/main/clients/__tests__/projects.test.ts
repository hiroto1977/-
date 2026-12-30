import { describe, expect, it, vi } from 'vitest';
import { fetchProjectsSnapshot } from '../projects';
import { PROJECT_TEMPLATES } from '../../../shared/projectGuide';
import { SNAPSHOT } from '../../../renderer/data/snapshot';

describe('fetchProjectsSnapshot (ローカル; 利用者の記録は持たない)', () => {
  it('網を叩かず、タスクのひな形だけを返す', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const snap = await fetchProjectsSnapshot({ token: 'unused', fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(snap.templates).toEqual(PROJECT_TEMPLATES);
    expect(Object.keys(snap)).toEqual(['templates']);
  });

  it('資格情報が無くても失敗しない (LOCAL_SERVICES)', async () => {
    await expect(fetchProjectsSnapshot({ token: '' })).resolves.toEqual(SNAPSHOT.projects);
  });
});
