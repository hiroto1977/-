import { describe, expect, it, vi } from 'vitest';
import { fetchFundPlanSnapshot } from '../fund-plan';
import { FUND_PLAN_NOTES, FUND_PLAN_SCENARIOS } from '../../../shared/fundPlanGuide';
import { SNAPSHOT } from '../../../renderer/data/snapshot';

describe('fetchFundPlanSnapshot (ローカル; 利用者の計画は持たない)', () => {
  it('網を叩かず、「もし」の並びと前提の文だけを返す', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const snap = await fetchFundPlanSnapshot({ token: 'unused', fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(snap).toEqual({ scenarios: FUND_PLAN_SCENARIOS, notes: FUND_PLAN_NOTES });
  });

  it('資格情報が無くても失敗しない (LOCAL_SERVICES)', async () => {
    await expect(fetchFundPlanSnapshot({ token: '' })).resolves.toEqual(SNAPSHOT['fund-plan']);
  });
});
