import { describe, expect, it, vi } from 'vitest';
import { fetchResumeSnapshot } from '../resume';
import { RESUME_FORM_NOTES, RESUME_PHOTO_LINES, RESUME_PHOTO_MM } from '../../../shared/resumeGuide';
import { SNAPSHOT } from '../../../renderer/data/snapshot';

describe('fetchResumeSnapshot (ローカル; 利用者の履歴書は持たない)', () => {
  it('網を叩かず、様式の断り書きと写真の大きさだけを返す', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const snap = await fetchResumeSnapshot({ token: 'unused', fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(snap.notes).toEqual(RESUME_FORM_NOTES);
    expect(snap.photo).toEqual(RESUME_PHOTO_MM);
    expect(Object.keys(snap)).toEqual(['notes', 'photo']);
    expect(snap.photo).toEqual({ heightMin: 36, heightMax: 40, widthMin: 24, widthMax: 30 });
    expect(RESUME_PHOTO_LINES).toEqual(['縦 36〜40mm', '横 24〜30mm']);
  });

  it('資格情報が無くても失敗しない (LOCAL_SERVICES)', async () => {
    await expect(fetchResumeSnapshot({ token: '' })).resolves.toEqual(SNAPSHOT.resume);
  });
});
