import { describe, expect, it, vi } from 'vitest';
import { fetchFoodSnapshot } from '../food';
import { FOOD_PERMIT_SUGGESTIONS, FOOD_PURPOSE_EXAMPLES } from '../../../shared/foodBusinessGuide';
import { SNAPSHOT } from '../../../renderer/data/snapshot';

describe('fetchFoodSnapshot (ローカル; 利用者の記録は持たない)', () => {
  it('網を叩かず、許可の名前の候補と事業目的の例文だけを返す', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const snap = await fetchFoodSnapshot({ token: 'unused', fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(snap.permitSuggestions).toEqual([...FOOD_PERMIT_SUGGESTIONS]);
    expect(snap.purposeExamples).toEqual(FOOD_PURPOSE_EXAMPLES);
    expect(Object.keys(snap)).toEqual(['permitSuggestions', 'purposeExamples']);
  });

  it('資格情報が無くても失敗しない (LOCAL_SERVICES)', async () => {
    await expect(fetchFoodSnapshot({ token: '' })).resolves.toEqual(SNAPSHOT.food);
  });
});
