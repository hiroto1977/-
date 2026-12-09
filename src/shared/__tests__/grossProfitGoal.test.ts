import { describe, expect, it } from 'vitest';
import { rereadModule } from './rereadModule';
import {
  DEFAULT_GROSS_PROFIT_GOAL_PARAMS,
  GOAL_DISCLAIMER,
  goalMissingNote,
  goalOrdersBlankReason,
  goalPaceLine,
  goalPeriods,
  goalRevenueBlankReason,
  goalStatusLine,
  grossProfitGoalProgress,
  type GoalActualRow,
  type GrossProfitGoalParams,
  type GrossProfitGoalProgress,
} from '../grossProfitGoal';

const row = (period: string, revenue: number, cogs: number): GoalActualRow => ({ period, revenue, cogs });
const P = DEFAULT_GROSS_PROFIT_GOAL_PARAMS;
const must = (g: GrossProfitGoalProgress | null): GrossProfitGoalProgress => {
  if (g === null) throw new Error('進み具合が null');
  return g;
};

describe('期間の月', () => {
  it('既定は 2027 年 1 月から 6 か月', () => {
    expect(goalPeriods(P)).toEqual(['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']);
  });

  it('年をまたぐ (11 月から 4 か月)', () => {
    expect(goalPeriods({ ...P, startMonth: 11, months: 4 })).toEqual(['2027-11', '2027-12', '2028-01', '2028-02']);
  });

  it('12 月始まりの 1 か月は 12 月だけ・13 か月は翌年の同じ月まで', () => {
    expect(goalPeriods({ ...P, startMonth: 12, months: 1 })).toEqual(['2027-12']);
    const long = goalPeriods({ ...P, months: 13 });
    expect(long).toHaveLength(13);
    expect(long[11]).toBe('2027-12');
    expect(long[12]).toBe('2028-01');
  });

  it('0 か月なら空', () => {
    expect(goalPeriods({ ...P, months: 0 })).toEqual([]);
  });
});

describe('進み具合と逆算', () => {
  const ROWS = [
    row('2026-12', 100_000_000, 0), // 期間の外 —— 使わない
    row('2027-01', 20_000_000, 12_000_000), // 粗利 800 万
    row('2027-02', 10_000_000, 4_000_000), // 粗利 600 万 (事業 A)
    row('2027-02', 5_000_000, 4_000_000), // 粗利 100 万 (事業 B) —— 同じ月は足す
  ];

  it('★ 3 月の半ば: 累計・残り・月あたり・売上・件数・目安との差', () => {
    const g = must(grossProfitGoalProgress(ROWS, '2027-03-15', 50_000, P));
    expect(g.goalYen).toBe(50_000_000);
    expect(g.firstPeriod).toBe('2027-01');
    expect(g.lastPeriod).toBe('2027-06');
    expect(g.phase).toBe('running');
    expect(g.achieved).toBe(15_000_000);
    expect(g.remaining).toBe(35_000_000);
    expect(g.reached).toBe(false);
    expect(g.monthsLeft).toBe(4);
    expect(g.missingPastPeriods).toEqual([]);
    expect(g.requiredPerMonth).toBe(8_750_000);
    expect(g.grossMarginRatio).toBeCloseTo(15 / 35, 12);
    expect(g.requiredRevenuePerMonth).toBeCloseTo(8_750_000 / (15 / 35), 4);
    expect(g.requiredOrdersPerMonth).toBe(409); // 20,416,666.67 ÷ 50,000 = 408.33 → 切り上げ
    expect(g.expectedByNow).toBeCloseTo((50_000_000 * 2) / 6, 4);
    expect(g.paceGap).toBeCloseTo(15_000_000 - (50_000_000 * 2) / 6, 4);
    expect(g.months).toEqual([
      { period: '2027-01', grossProfit: 8_000_000, cumulative: 8_000_000 },
      { period: '2027-02', grossProfit: 7_000_000, cumulative: 15_000_000 },
      { period: '2027-03', grossProfit: null, cumulative: 15_000_000 },
      { period: '2027-04', grossProfit: null, cumulative: 15_000_000 },
      { period: '2027-05', grossProfit: null, cumulative: 15_000_000 },
      { period: '2027-06', grossProfit: null, cumulative: 15_000_000 },
    ]);
  });

  it('今月の実績が入っていれば、今月は「残りの月」に数えない', () => {
    const g = must(grossProfitGoalProgress([...ROWS, row('2027-03', 3_000_000, 1_000_000)], '2027-03-15', null, P));
    expect(g.monthsLeft).toBe(3);
    expect(g.achieved).toBe(17_000_000);
    expect(g.requiredPerMonth).toBe(11_000_000);
  });

  it('★ 先月までの未入力は 0 円と数えず、月を名指しする (残りの月にも入れない)', () => {
    const g = must(grossProfitGoalProgress([row('2027-01', 9_000_000, 1_000_000), row('2027-03', 4_000_000, 2_000_000)], '2027-04-10', null, P));
    expect(g.missingPastPeriods).toEqual(['2027-02']);
    expect(g.monthsLeft).toBe(3);
    expect(g.achieved).toBe(10_000_000);
    expect(g.months[1]).toEqual({ period: '2027-02', grossProfit: null, cumulative: 8_000_000 });
    expect(g.expectedByNow).toBe(25_000_000);
  });

  it('開始前: 6 か月ぜんぶが残り・月あたりは均等割り・率と件数は算定しない', () => {
    const g = must(grossProfitGoalProgress([], '2026-12-09', 50_000, P));
    expect(g.phase).toBe('before');
    expect(g.monthsLeft).toBe(6);
    expect(g.achieved).toBe(0);
    expect(g.remaining).toBe(50_000_000);
    expect(g.requiredPerMonth).toBeCloseTo(50_000_000 / 6, 4);
    expect(g.grossMarginRatio).toBeNull();
    expect(g.requiredRevenuePerMonth).toBeNull();
    expect(g.requiredOrdersPerMonth).toBeNull();
    expect(g.expectedByNow).toBe(0);
    expect(g.paceGap).toBe(0);
    expect(g.missingPastPeriods).toEqual([]);
  });

  it('★ 期間の境目: 開始月の 1 日から期間内・最終月の末日まで期間内・翌月は終了・前月は開始前', () => {
    expect(must(grossProfitGoalProgress([], '2026-12-31', null, P)).phase).toBe('before');
    expect(must(grossProfitGoalProgress([], '2027-01-01', null, P)).phase).toBe('running');
    expect(must(grossProfitGoalProgress([], '2027-06-30', null, P)).phase).toBe('running');
    expect(must(grossProfitGoalProgress([], '2027-07-01', null, P)).phase).toBe('ended');
  });

  it('終了後: 残りの月は無く、月あたりは算定しない・未入力の月は全部名指し', () => {
    const g = must(grossProfitGoalProgress([row('2027-01', 9_000_000, 1_000_000)], '2027-08-01', 50_000, P));
    expect(g.phase).toBe('ended');
    expect(g.monthsLeft).toBe(0);
    expect(g.requiredPerMonth).toBeNull();
    expect(g.requiredRevenuePerMonth).toBeNull();
    expect(g.requiredOrdersPerMonth).toBeNull();
    expect(g.missingPastPeriods).toEqual(['2027-02', '2027-03', '2027-04', '2027-05', '2027-06']);
    expect(g.expectedByNow).toBe(50_000_000);
    expect(g.remaining).toBe(42_000_000);
  });

  it('★ ちょうど目標で達成・超えても残りは負にならない・1 円足りなければ未達', () => {
    const exact = must(grossProfitGoalProgress([row('2027-01', 60_000_000, 10_000_000)], '2027-02-01', null, P));
    expect(exact.reached).toBe(true);
    expect(exact.remaining).toBe(0);
    expect(exact.requiredPerMonth).toBeNull();
    const over = must(grossProfitGoalProgress([row('2027-01', 70_000_000, 10_000_000)], '2027-02-01', null, P));
    expect(over.reached).toBe(true);
    expect(over.remaining).toBe(0);
    const under = must(grossProfitGoalProgress([row('2027-01', 59_999_999, 10_000_000)], '2027-02-01', null, P));
    expect(under.reached).toBe(false);
    expect(under.remaining).toBe(1);
    expect(under.requiredPerMonth).toBe(1 / 5);
  });

  it('★ 粗利率を仮に置かない: 売上 0・粗利 0・粗利が負なら率も必要な売上も算定しない', () => {
    // 売上 0 で粗利だけ正 (原価が負の行) —— 0 で割らない
    const zeroRevenue = must(grossProfitGoalProgress([row('2027-01', 0, -100)], '2027-02-01', 1_000, P));
    expect(zeroRevenue.achieved).toBe(100);
    expect(zeroRevenue.grossMarginRatio).toBeNull();
    expect(zeroRevenue.requiredRevenuePerMonth).toBeNull();
    expect(zeroRevenue.requiredOrdersPerMonth).toBeNull();
    // 粗利ちょうど 0
    const zeroGross = must(grossProfitGoalProgress([row('2027-01', 100, 100)], '2027-02-01', 1_000, P));
    expect(zeroGross.grossMarginRatio).toBeNull();
    expect(zeroGross.requiredRevenuePerMonth).toBeNull();
    // 粗利が負
    const negative = must(grossProfitGoalProgress([row('2027-01', 100, 300)], '2027-02-01', 1_000, P));
    expect(negative.achieved).toBe(-200);
    expect(negative.remaining).toBe(50_000_200);
    expect(negative.grossMarginRatio).toBeNull();
  });

  it('★ 平均受注単価が無い・0・負・数でないなら件数は算定しない (売上高は出る)', () => {
    for (const aov of [null, 0, -5, Number.NaN]) {
      const g = must(grossProfitGoalProgress(ROWS, '2027-03-15', aov, P));
      expect(g.requiredRevenuePerMonth, String(aov)).not.toBeNull();
      expect(g.requiredOrdersPerMonth, String(aov)).toBeNull();
    }
  });

  it('割り切れる件数は切り上げで増えない', () => {
    // 粗利率 50%・残り 4,000 万を 4 か月 → 月 1,000 万の粗利 = 売上 2,000 万 ÷ 単価 100 万 = 20 件
    const g = must(grossProfitGoalProgress([row('2027-01', 20_000_000, 10_000_000), row('2027-02', 0, 0)], '2027-03-01', 1_000_000, P));
    expect(g.requiredRevenuePerMonth).toBe(20_000_000);
    expect(g.requiredOrdersPerMonth).toBe(20);
  });

  it('上書きした目標・期間・開始月で数える', () => {
    const p: GrossProfitGoalParams = { goalYen: 12_000_000, months: 3, startYear: 2028, startMonth: 4 };
    const g = must(grossProfitGoalProgress([row('2028-04', 5_000_000, 1_000_000), row('2027-01', 9, 0)], '2028-05-20', null, p));
    expect(g.firstPeriod).toBe('2028-04');
    expect(g.lastPeriod).toBe('2028-06');
    expect(g.achieved).toBe(4_000_000);
    expect(g.monthsLeft).toBe(2);
    expect(g.requiredPerMonth).toBe(4_000_000);
    expect(g.expectedByNow).toBe(4_000_000);
    expect(g.paceGap).toBe(0);
  });

  it('既定の引数は既定の目標', () => {
    expect(grossProfitGoalProgress([], '2027-01-10', null)).toEqual(grossProfitGoalProgress([], '2027-01-10', null, P));
  });

  it('★ 今日が暦に無い日付・期間が 0 か月なら null (でっち上げない)', () => {
    expect(grossProfitGoalProgress(ROWS, 'bad', null, P)).toBeNull();
    expect(grossProfitGoalProgress(ROWS, '2027-02-31', null, P)).toBeNull();
    expect(grossProfitGoalProgress(ROWS, '2027-03-15', null, { ...P, months: 0 })).toBeNull();
  });
});

describe('画面の文', () => {
  const ROWS = [row('2027-01', 20_000_000, 12_000_000), row('2027-02', 15_000_000, 8_000_000)];

  it('期間内: 残りと月あたり', () => {
    const g = must(grossProfitGoalProgress(ROWS, '2027-03-15', null, P));
    expect(goalStatusLine(g)).toBe('残り ¥35,000,000 を、残り 4 か月で —— 月あたり ¥8,750,000 の粗利が要ります。');
  });

  it('開始前: 期間を名乗ってから、残りと月あたり (端数は切り上げ —— 足りない側へ丸めない)', () => {
    const g = must(grossProfitGoalProgress([], '2026-12-09', null, P));
    expect(goalStatusLine(g)).toBe(
      '開始前です (2027-01 〜 2027-06)。残り ¥50,000,000 を、残り 6 か月で —— 月あたり ¥8,333,334 の粗利が要ります。',
    );
  });

  it('達成: 目標と累計を言う', () => {
    const g = must(grossProfitGoalProgress([row('2027-01', 70_000_000, 10_000_000)], '2027-02-01', null, P));
    expect(goalStatusLine(g)).toBe('目標 ¥50,000,000 を達成しました (粗利の累計 ¥60,000,000)。');
  });

  it('終了して未達 / 期間内で残りの月が無い —— 文を分ける', () => {
    const ended = must(grossProfitGoalProgress(ROWS, '2027-08-01', null, P));
    expect(goalStatusLine(ended)).toBe('期間は終わりました。目標まで ¥35,000,000 届きませんでした。');
    const all = ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06'].map((p) => row(p, 2_000_000, 1_000_000));
    const full = must(grossProfitGoalProgress(all, '2027-06-20', null, P));
    expect(full.phase).toBe('running');
    expect(goalStatusLine(full)).toBe('期間に残りの月はありません。目標まで ¥44,000,000 足りません。');
  });

  it('★ 目安との差: 不足・先行・ちょうど (0 円は先行と言う)・開始前と達成後は言わない', () => {
    const behind = must(grossProfitGoalProgress(ROWS, '2027-03-15', null, P));
    expect(goalPaceLine(behind)).toBe('先月までの目安 ¥16,666,667 に対して、¥1,666,667 不足しています。');
    const ahead = must(grossProfitGoalProgress([row('2027-01', 30_000_000, 10_000_000)], '2027-02-10', null, P));
    expect(goalPaceLine(ahead)).toBe('先月までの目安 ¥8,333,333 に対して、¥11,666,667 先行しています。');
    const even = must(grossProfitGoalProgress([row('2027-01', 20_000_000, 10_000_000)], '2027-02-10', null, { ...P, goalYen: 60_000_000 }));
    expect(even.paceGap).toBe(0);
    expect(goalPaceLine(even)).toBe('先月までの目安 ¥10,000,000 に対して、¥0 先行しています。');
    expect(goalPaceLine(must(grossProfitGoalProgress([], '2026-12-09', null, P)))).toBeNull();
    const reached = must(grossProfitGoalProgress([row('2027-01', 70_000_000, 10_000_000)], '2027-02-01', null, P));
    expect(reached.expectedByNow).toBeGreaterThan(0);
    expect(goalPaceLine(reached)).toBeNull();
  });

  it('未入力の月: 無ければ言わない・在れば件数と月を名指しする', () => {
    expect(goalMissingNote(must(grossProfitGoalProgress(ROWS, '2027-03-15', null, P)))).toBeNull();
    const g = must(grossProfitGoalProgress([row('2027-01', 2, 1)], '2027-04-10', null, P));
    expect(goalMissingNote(g)).toBe(
      '実績が未入力の月が 2 か月あります (2027-02・2027-03)。0 円とは数えていません —— 入力すると累計に入ります。',
    );
  });

  it('★ 空欄の理由は 1 つだけ言う: 売上高が空ならその理由・件数だけ空ならその理由・埋まっていれば言わない', () => {
    const noMargin = must(grossProfitGoalProgress([], '2027-01-10', null, P));
    expect(goalRevenueBlankReason(noMargin)).toBe('必要な売上高は、期間内に粗利の実績が入ると算定します (実績の粗利率で割ります)。');
    expect(goalOrdersBlankReason(noMargin)).toBeNull(); // 売上高の側が先に空 —— 理由を重ねない
    const noAov = must(grossProfitGoalProgress(ROWS, '2027-03-15', null, P));
    expect(goalRevenueBlankReason(noAov)).toBeNull();
    expect(goalOrdersBlankReason(noAov)).toBe('必要な受注件数は、売上集計に記録が入ると算定します (平均受注単価で割ります)。');
    const full = must(grossProfitGoalProgress(ROWS, '2027-03-15', 50_000, P));
    expect(goalRevenueBlankReason(full)).toBeNull();
    expect(goalOrdersBlankReason(full)).toBeNull();
    // 達成済みは「要る額」そのものが無い —— 理由も言わない
    const reached = must(grossProfitGoalProgress([row('2027-01', 70_000_000, 10_000_000)], '2027-02-01', null, P));
    expect(goalRevenueBlankReason(reached)).toBeNull();
    expect(goalOrdersBlankReason(reached)).toBeNull();
  });

  it('断りは達成を約束しないと述べる', () => {
    expect(GOAL_DISCLAIMER).toBe(
      'これは目標と実績の差を示す計算です。達成を約束するものではありません —— 売上・原価の実績が入るほど、逆算は実態に近づきます。',
    );
  });
});

/**
 * 変異検査は変異体を検査ファイルの `beforeAll` でしか有効にしないので、読み込みの時点で評価した直下の値には
 * 届かない (パス 502)。読み直した物の直下の値を全部主張する (パス 495 の規則)。
 */
describe('★ 読み直しても同じ答え (直下の値をすべて主張する)', () => {
  it('既定の目標・断りは記録した値のまま', async () => {
    const m = await rereadModule<typeof import('../grossProfitGoal')>(import.meta.url, '../grossProfitGoal');
    const values = Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v !== 'function'));
    expect(values).toEqual({
      GROSS_PROFIT_GOAL_YEN: 50_000_000,
      GROSS_PROFIT_GOAL_MONTHS: 6,
      GROSS_PROFIT_GOAL_START_YEAR: 2027,
      GROSS_PROFIT_GOAL_START_MONTH: 1,
      DEFAULT_GROSS_PROFIT_GOAL_PARAMS: { goalYen: 50_000_000, months: 6, startYear: 2027, startMonth: 1 },
      GOAL_DISCLAIMER:
        'これは目標と実績の差を示す計算です。達成を約束するものではありません —— 売上・原価の実績が入るほど、逆算は実態に近づきます。',
    });
    expect(Object.isFrozen(m.DEFAULT_GROSS_PROFIT_GOAL_PARAMS)).toBe(true);
  });
});
