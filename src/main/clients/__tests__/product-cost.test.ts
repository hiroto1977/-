import { describe, expect, it, vi } from 'vitest';
import { fetchProductCostSnapshot } from '../product-cost';
import { PRODUCT_COST_EXCLUDED } from '../../../shared/productCostGuide';
import { SNAPSHOT } from '../../../renderer/data/snapshot';

describe('fetchProductCostSnapshot (ローカル; 利用者の記録は持たない)', () => {
  it('網を叩かず、原価に入れていない物の断りだけを返す', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const snap = await fetchProductCostSnapshot({ token: 'unused', fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(snap.excluded).toEqual(PRODUCT_COST_EXCLUDED);
    expect(Object.keys(snap)).toEqual(['excluded']);
  });

  it('資格情報が無くても失敗しない (LOCAL_SERVICES)', async () => {
    await expect(fetchProductCostSnapshot({ token: '' })).resolves.toEqual(SNAPSHOT['product-cost']);
  });
});
