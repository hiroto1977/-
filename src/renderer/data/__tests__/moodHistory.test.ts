import { describe, expect, it } from 'vitest';
import { monthlyMoods } from '../moodHistory';

describe('monthlyMoods', () => {
  it('記録の在る月だけを、新しい順に、平均と日数で返す', () => {
    expect(
      monthlyMoods([
        { date: '2020-01-05', score: 2 },
        { date: '2020-03-01', score: 5 },
        { date: '2020-01-06', score: 3 },
        { date: '2019-12-31', score: 1 },
      ]),
    ).toEqual([
      { month: '2020-03', average: 5, count: 1 },
      { month: '2020-01', average: 2.5, count: 2 },
      { month: '2019-12', average: 1, count: 1 },
    ]);
    expect(monthlyMoods([])).toEqual([]);
  });
});
