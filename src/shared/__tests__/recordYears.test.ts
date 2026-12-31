import { describe, expect, it } from 'vitest';
import { RECORD_YEARS_BACK, TEN_YEARS_OF_DAYS, rowsOfYear, yearChoices, yearOf } from '../recordYears';

describe('記録を年で選んでさかのぼる (2026-12-31)', () => {
  it('10 年分の日数は、どの 10 年でも足りる (うるう年は多くて 3 回)', () => {
    expect(RECORD_YEARS_BACK).toBe(10);
    expect(TEN_YEARS_OF_DAYS).toBe(3653);
    for (let y = 2000; y < 2100; y += 1) {
      expect((Date.UTC(y + 10, 0, 1) - Date.UTC(y, 0, 1)) / 86_400_000).toBeLessThanOrEqual(TEN_YEARS_OF_DAYS);
    }
  });

  it('日付と期の年を読む。読めない値は null', () => {
    expect(yearOf('2016-04-01')).toBe(2016);
    expect(yearOf('2016-04')).toBe(2016);
    for (const v of ['', '2016', '2016/04', 'x2016-04', '16-04-01', null, undefined, 20160401, {}]) expect(yearOf(v)).toBeNull();
  });

  it('★ 今年と、その前の 10 年は、記録が無くても選べる (新しい順・件数つき)', () => {
    const c = yearChoices(['2026-01-05', '2026-03', '2016-12-31'], '2026-12-31');
    expect(c.map((x) => x.year)).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016]);
    expect(c[0]).toEqual({ year: 2026, count: 2 });
    expect(c[1]).toEqual({ year: 2025, count: 0 });
    expect(c[10]).toEqual({ year: 2016, count: 1 });
  });

  it('10 年より古い年・先の年は、記録が在るときだけ選べる。読めない日付は数えない', () => {
    const c = yearChoices(['2009-01-01', '2028-01-01', 'いつか', null], '2026-12-31');
    expect(c[0]).toEqual({ year: 2028, count: 1 });
    expect(c[c.length - 1]).toEqual({ year: 2009, count: 1 });
    expect(c).toHaveLength(13);
    expect(yearChoices(['2020-01-01'], '読めない今日')).toEqual([{ year: 2020, count: 1 }]);
  });

  it('選んだ年だけにする。選んでいなければ、読めない日付の記録も含めて全部', () => {
    const rows = [{ d: '2026-01-01' }, { d: '2025-01-01' }, { d: '?' }];
    expect(rowsOfYear(rows, (r) => r.d, 2025)).toEqual([{ d: '2025-01-01' }]);
    expect(rowsOfYear(rows, (r) => r.d, 2019)).toEqual([]);
    expect(rowsOfYear(rows, (r) => r.d, null)).toBe(rows);
  });
});
