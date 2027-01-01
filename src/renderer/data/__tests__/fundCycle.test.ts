/**
 * 計画と実績の輪 (PDCA / OODA) の純関数の検査 (2026-12-30)。
 */
import { describe, expect, it } from 'vitest';
import {
  CYCLE_ACTUAL_LABEL,
  CYCLE_AVERAGE_LABEL,
  CYCLE_DONE_LABEL,
  CYCLE_GOAL_LABEL,
  CYCLE_ITEMS,
  CYCLE_ITEM_LABELS,
  CYCLE_MODES,
  CYCLE_PLAN_LABEL,
  CYCLE_RADAR_MAX,
  CYCLE_STEPS,
  FUND_CYCLE_COLLECTION,
  MAX_CYCLE_NOTE_CHARS,
  cycleDone,
  cycleFocus,
  cycleGaps,
  comparablePlan,
  cycleMonthOf,
  cycleMonths,
  cycleOutlook,
  cycleProgress,
  cycleRotations,
  cycleSheet,
  cycleKpiCosts,
  cyclePurchases,
  cycleSales,
  cycleSkipped,
  cycleSkippedNote,
  cycleStall,
  cycleSummary,
  cycleViews,
  fundCycleForm,
  fundCycleOf,
  actualAfter,
  goalTrack,
  planMonthIndex,
  type CycleMonth,
  type CycleRowForm,
  type FundCycle,
} from '../fundCycle';
import type { KpiActual } from '../kpiActuals';
import type { SalesEntry } from '../sales';
import type { FundPlanMonth, FundPlanResult } from '../fundPlan';

/** 計画: 毎月 売上 100・仕入れ 30・人件費 40・経費 20、月末の現金は 500 から毎月 10 ずつ減る (36 か月目は 150)。 */
const planMonth = (t: number, over: Partial<FundPlanMonth> = {}): FundPlanMonth => ({
  t, sales: 100, receipts: 100, cost: 30, labor: 40, other: 20, interest: 0, repay: 0, vat: 0, corp: 0, change: -10, balance: 510 - 10 * t, ...over,
});
const resultOf = (months: readonly FundPlanMonth[]): FundPlanResult => ({ months } as unknown as FundPlanResult);
const RESULT = resultOf(Array.from({ length: 36 }, (_, i) => planMonth(i + 1)));

const EMPTY: CycleRowForm = { sales: '', cost: '', labor: '', other: '', balance: '', cause: '', action: '', done: false };
const month = (t: number, over: Partial<CycleMonth> = {}): CycleMonth => ({
  t, sales: null, cost: null, labor: null, other: null, balance: null, cause: '', action: '', done: false, ...over,
});
/** 4 つとも入った月。 */
const full = (t: number, over: Partial<CycleMonth> = {}): CycleMonth => month(t, { sales: 90, cause: '理由', action: 'やる事', done: true, ...over });
/** 36 か月ぶんの並び (入れた月だけを置く)。 */
const months = (...ms: readonly CycleMonth[]): (CycleMonth | null)[] => {
  const out: (CycleMonth | null)[] = new Array<CycleMonth | null>(36).fill(null);
  for (const m of ms) out[m.t - 1] = m;
  return out;
};

describe('名前と天井', () => {
  it('collection の名前・項目・段の数', () => {
    expect(FUND_CYCLE_COLLECTION).toBe('fund-plan-cycle');
    expect(CYCLE_ITEMS).toEqual(['sales', 'cost', 'labor', 'other', 'balance']);
    expect(CYCLE_ITEM_LABELS).toEqual({ sales: '売上', cost: '仕入れ', labor: '人件費', other: '経費', balance: '月末の現金' });
    expect(MAX_CYCLE_NOTE_CHARS).toBe(200);
    expect(CYCLE_STEPS).toBe(4);
    expect(CYCLE_RADAR_MAX).toBe(200);
    expect(CYCLE_MODES).toEqual({
      pdca: { label: 'PDCA', steps: ['計画', '実行', '評価', '改善'] },
      ooda: { label: 'OODA', steps: ['観察', '状況判断', '意思決定', '行動'] },
    });
    expect([CYCLE_PLAN_LABEL, CYCLE_ACTUAL_LABEL, CYCLE_AVERAGE_LABEL, CYCLE_DONE_LABEL]).toEqual(['計画', '実績', '入れた月の平均', '回し終えた']);
  });
});

describe('fundCycleForm —— 保存値 → 入力欄', () => {
  it('保存が無ければ、36 か月ぶんの空の欄', () => {
    const form = fundCycleForm(null);
    expect(form).toHaveLength(36);
    expect(form).toEqual(new Array(36).fill(EMPTY));
  });

  it('入れた月だけが埋まる (添字 = 何か月目か − 1)', () => {
    const form = fundCycleForm({ months: [month(1, { sales: 90, balance: 0 }), month(36, { cost: 12.5, cause: '理由', action: 'やる事', done: true })] });
    expect(form[0]).toEqual({ ...EMPTY, sales: '90', balance: '0' });
    expect(form[35]).toEqual({ ...EMPTY, cost: '12.5', cause: '理由', action: 'やる事', done: true });
    expect(form[1]).toEqual(EMPTY);
  });

  it('★ 壊れた保存値で落ちない —— 読めない月は飛ばし、読めない欄は空のまま', () => {
    const broken = {
      months: [
        null,
        'x',
        42,
        { t: 0, sales: 1 },
        { t: 37, sales: 1 },
        { t: 1.5, sales: 1 },
        { t: '2', sales: 1 },
        { t: 3, sales: '90', cost: Number.NaN, labor: Infinity, other: null, balance: {}, cause: 42, action: ['x'], done: 'true' },
      ],
    } as unknown as FundCycle;
    const form = fundCycleForm(broken);
    expect(form.slice(0, 2).concat(form.slice(3))).toEqual(new Array(35).fill(EMPTY));
    // 範囲の外の月を、並びの外 (添字 −1 など) へ書かない。
    expect(Object.keys(form)).toHaveLength(36);
    expect(Object.keys(fundCycleForm({ months: [{ t: -1, sales: 1 }, { t: 0, sales: 1 }] } as unknown as FundCycle))).toHaveLength(36);
    // 3 か月目は月として読めるので、読める欄だけを採る (この標本では 1 つも読めない)。
    expect(form[2]).toEqual(EMPTY);
  });

  it('months が配列でなければ、空の欄', () => {
    for (const bad of [{ months: 'x' }, { months: { 0: month(1, { sales: 1 }) } }, {}, { months: null }]) {
      expect(fundCycleForm(bad as unknown as FundCycle)).toEqual(new Array(36).fill(EMPTY));
    }
  });

  it('同じ月が 2 つ在れば、後の物を採る', () => {
    expect(fundCycleForm({ months: [month(4, { sales: 1 }), month(4, { sales: 2 })] })[3]!.sales).toBe('2');
  });

  it('理由とやる事は、天井の字数で切る', () => {
    const long = 'あ'.repeat(MAX_CYCLE_NOTE_CHARS + 5);
    const row = fundCycleForm({ months: [month(1, { cause: long, action: long })] })[0]!;
    expect(row.cause).toBe('あ'.repeat(MAX_CYCLE_NOTE_CHARS));
    expect(row.action).toBe('あ'.repeat(MAX_CYCLE_NOTE_CHARS));
  });
});

describe('cycleMonthOf / cycleMonths / fundCycleOf —— 入力欄 → 記録', () => {
  it('何も入れていない月は null', () => {
    expect(cycleMonthOf(EMPTY, 1)).toBeNull();
    expect(cycleMonthOf({ ...EMPTY, cause: '  ', action: ' ' }, 1)).toBeNull();
  });

  it.each([
    ['sales', { sales: '90' }, { sales: 90 }],
    ['cost', { cost: '30' }, { cost: 30 }],
    ['labor', { labor: '40' }, { labor: 40 }],
    ['other', { other: '0' }, { other: 0 }],
    ['balance', { balance: '1,200' }, { balance: 1200 }],
    ['cause', { cause: ' 理由 ' }, { cause: '理由' }],
    ['action', { action: ' やる事 ' }, { action: 'やる事' }],
    ['done', { done: true }, { done: true }],
  ] as const)('%s だけ入れても、その月の記録になる', (_, patch, want) => {
    expect(cycleMonthOf({ ...EMPTY, ...patch }, 7)).toEqual(month(7, want));
  });

  it('読めない数は、入れていない扱い (null)', () => {
    expect(cycleMonthOf({ ...EMPTY, sales: 'abc', cause: '理由' }, 2)).toEqual(month(2, { cause: '理由' }));
  });

  it('cycleMonths は 36 か月ぶん・fundCycleOf は入れた月だけ', () => {
    const form = fundCycleForm({ months: [month(2, { sales: 90 }), month(5, { done: true })] });
    const all = cycleMonths(form);
    expect(all).toHaveLength(36);
    expect(all.map((m) => m?.t ?? 0).filter((t) => t > 0)).toEqual([2, 5]);
    expect(all[1]).toEqual(month(2, { sales: 90 }));
    expect(fundCycleOf(form)).toEqual({ months: [month(2, { sales: 90 }), month(5, { done: true })] });
    expect(fundCycleOf(fundCycleForm(null))).toEqual({ months: [] });
  });
});

describe('cycleProgress / cycleDone —— 何段まで済んだか', () => {
  const states: readonly (readonly [string, CycleMonth | null, number, number])[] = [
    ['記録なし', null, 1, 0],
    ['理由だけ (実績が無い)', month(1, { cause: '理由', action: 'やる事', done: true }), 1, 0],
    ['実績だけ', month(1, { balance: 0 }), 2, 1],
    ['実績と、やる事 (理由が無い)', month(1, { sales: 1, action: 'やる事', done: true }), 2, 1],
    ['実績と理由', month(1, { cost: 1, cause: '理由' }), 3, 2],
    ['実績・理由・やる事 (やる前)', month(1, { labor: 1, cause: '理由', action: 'やる事' }), 3, 3],
    ['実績・理由・やった印 (やる事が無い)', month(1, { other: 1, cause: '理由', done: true }), 3, 2],
    ['4 つとも', full(1), 4, 4],
  ];
  it.each(states)('%s', (_, m, pdca, ooda) => {
    expect(cycleProgress(m, 'pdca')).toBe(pdca);
    expect(cycleProgress(m, 'ooda')).toBe(ooda);
    expect(cycleDone(m)).toBe(ooda === 4);
  });

  it('項目のどれか 1 つでも入っていれば、実績が在る', () => {
    for (const k of CYCLE_ITEMS) expect(cycleProgress(month(1, { [k]: 0 }), 'ooda')).toBe(1);
  });
});

describe('planMonthIndex —— 今日が計画の何か月目か', () => {
  it.each([
    ['2027-04', '2027-04-01', 1],
    ['2027-04', '2027-04-30', 1],
    ['2027-04', '2027-05-01', 2],
    ['2027-04', '2028-03-31', 12],
    ['2027-04', '2028-04-01', 13],
    ['2027-04', '2027-03-31', 0],
    ['2027-04', '2026-04-01', -11],
    ['2027-12', '2028-01-15', 2],
    ['2027-04', '2031-04-01', 49],
  ])('1 か月目が %s・今日が %s → %i', (start, today, want) => {
    expect(planMonthIndex(start, today)).toBe(want);
  });

  it('1 か月目を決めていない・今日が読めないときは null', () => {
    expect(planMonthIndex('', '2027-04-01')).toBeNull();
    expect(planMonthIndex('2027-13', '2027-04-01')).toBeNull();
    expect(planMonthIndex('2027-04', '')).toBeNull();
    expect(planMonthIndex('2027-04', '2027-00-01')).toBeNull();
  });
});

describe('cycleFocus / cycleRotations —— いま回している月', () => {
  it('何も入れていなくて、今日も分からなければ 1 か月目', () => {
    expect(cycleFocus(months(), null)).toBe(1);
  });

  it('何も入れていなければ、終わったばかりの月 (先月) から', () => {
    expect(cycleFocus(months(), 5)).toBe(4);
    expect(cycleFocus(months(), 2)).toBe(1);
    expect(cycleFocus(months(), 1)).toBe(1);
    expect(cycleFocus(months(), 0)).toBe(1);
    expect(cycleFocus(months(), -3)).toBe(1);
    expect(cycleFocus(months(), 37)).toBe(36);
    expect(cycleFocus(months(), 60)).toBe(36);
  });

  it('途中の輪が在れば、その月 (いちばん古い物)', () => {
    expect(cycleFocus(months(full(1), month(2, { sales: 1 }), month(4, { sales: 1 })), 9)).toBe(2);
    expect(cycleFocus(months(month(3, { cause: '理由' })), null)).toBe(3);
  });

  it('途中の輪が無ければ、最後に入れた月の次 (今日が何か月目でも)', () => {
    expect(cycleFocus(months(full(1), full(2)), 9)).toBe(3);
    expect(cycleFocus(months(full(5)), null)).toBe(6);
    expect(cycleFocus(months(full(36)), null)).toBe(36);
  });

  it('回し終えた輪の数', () => {
    expect(cycleRotations(months())).toBe(0);
    expect(cycleRotations(months(full(1), month(2, { sales: 1 }), full(9)))).toBe(2);
  });
});

describe('cycleStall —— 終わった月の輪の止まり (ホームの「今やること」)', () => {
  // 1 か月目が 2027-04。2027-08-15 は 5 か月目 (終わった月は 4 か月目まで)。
  const START = '2027-04';
  const TODAY = '2027-08-15';

  it('途中の輪が在れば、その月と次に入れる物を言う (4 段それぞれ)', () => {
    const stall = (m: CycleMonth) => cycleStall(START, months(full(1), m), TODAY);
    expect(stall(month(2, { cause: '理由' }))).toEqual({ t: 2, label: '2027年5月', next: '実績 (売上・支払い・月末の現金) を入れる' });
    expect(stall(month(2, { sales: 1 }))).toEqual({ t: 2, label: '2027年5月', next: '計画との差の理由を書く' });
    expect(stall(month(2, { sales: 1, cause: '理由' }))).toEqual({ t: 2, label: '2027年5月', next: '次にやる事を 1 つ決めて書く' });
    expect(stall(month(2, { sales: 1, cause: '理由', action: 'やる事' }))).toEqual({ t: 2, label: '2027年5月', next: '決めた事をやったら、やった印を付ける' });
  });

  it('回し終えた月の次が、もう終わった月なら、その月の実績から', () => {
    expect(cycleStall(START, months(full(1), full(2)), TODAY)).toEqual({ t: 3, label: '2027年6月', next: '実績 (売上・支払い・月末の現金) を入れる' });
    // 並びが 36 か月ぶんより短くても同じ。
    expect(cycleStall(START, [full(1)], TODAY)).toEqual({ t: 2, label: '2027年5月', next: '実績 (売上・支払い・月末の現金) を入れる' });
  });

  it('今月とその先の月は急かさない (まだ終わっていない)', () => {
    expect(cycleStall(START, months(full(1), full(2), full(3), full(4)), TODAY)).toBeNull();
    expect(cycleStall(START, months(full(4), month(5, { sales: 1 })), TODAY)).toBeNull();
    expect(cycleStall(START, months(full(1), month(6, { sales: 1 })), TODAY)).toBeNull();
    // 先月の輪が途中なら出す (境目)。
    expect(cycleStall(START, months(month(4, { sales: 1 })), TODAY)?.t).toBe(4);
  });

  it('輪を回し始めていない・1 か月目の年月が無い・今日が読めないときは出さない', () => {
    expect(cycleStall(START, months(), TODAY)).toBeNull();
    expect(cycleStall(START, [], TODAY)).toBeNull();
    expect(cycleStall('', months(month(2, { sales: 1 })), TODAY)).toBeNull();
    expect(cycleStall(START, months(month(2, { sales: 1 })), '')).toBeNull();
  });

  it('36 か月とも回し終えた後は出さない', () => {
    expect(cycleStall(START, months(...Array.from({ length: 36 }, (_, i) => full(i + 1))), '2031-01-01')).toBeNull();
    // 36 か月目が途中なら、計画の期間を過ぎても出す。
    expect(cycleStall(START, months(month(36, { sales: 1 })), '2031-01-01')).toEqual({ t: 36, label: '2030年3月', next: '計画との差の理由を書く' });
  });
});

describe('cycleSales —— 売上集計の月の合計', () => {
  const sale = (date: string, amount: number, over: Partial<SalesEntry> = {}): SalesEntry => ({ date, channel: 'shopify', amount, orders: 1, ...over });
  const SALES = [sale('2027-05-01', 1_000_000), sale('2027-05-31', 234_567), sale('2027-06-01', 50_000), sale('2026-05-10', 9_000_000)];

  it('★ 計画の何か月目かに当たる暦の月だけを合計し、万円 (小数 2 桁) の字と件数で返す', () => {
    expect(cycleSales(SALES, '2027-04', 2)).toEqual({ man: '123.46', count: 2 });
    expect(cycleSales(SALES, '2027-04', 3)).toEqual({ man: '5', count: 1 });
    expect(cycleSales(SALES, '2027-05', 1)).toEqual({ man: '123.46', count: 2 });
  });

  it('1 か月目の年月が無い・その月の記録が無い・合計が 0 以下なら null', () => {
    expect(cycleSales(SALES, '', 2)).toBeNull();
    expect(cycleSales(SALES, '2027-04', 1)).toBeNull();
    expect(cycleSales([], '2027-04', 2)).toBeNull();
    expect(cycleSales([sale('2027-05-01', 0)], '2027-04', 2)).toBeNull();
    expect(cycleSales([sale('2027-05-01', -5)], '2027-04', 2)).toBeNull();
  });

  it('日付か金額の読めない記録は、合計にも件数にも入れない', () => {
    const rows = [sale('2027-05-01', 20_000), sale('2027-05-40', 70_000), sale('2027-05-02', 'x' as unknown as number)];
    expect(cycleSales(rows, '2027-04', 2)).toEqual({ man: '2', count: 1 });
  });
});

describe('cycleKpiCosts —— 経営指標の実績の人件費と経費', () => {
  const kpi = (period: string, over: Partial<KpiActual> = {}): KpiActual => ({ period, unit: '店', revenue: 1, cogs: 7_000_000, advertising: 30_000, sga: 500_000, depreciation: 9_000_000, laborCost: 400_000, ...over });

  it('★ その月の全事業を足し、販管費から人件費を引いて分ける。減価償却費と原価は入れない', () => {
    const rows = [kpi('2027-05'), kpi('2027-05', { unit: '通販', advertising: 0, sga: 20_000, laborCost: 0 }), kpi('2027-06')];
    expect(cycleKpiCosts(rows, '2027-04', 2)).toEqual({ labor: { man: '40', count: 2 }, other: { man: '15', count: 2 }, noLabor: 0 });
  });

  it('人件費を入れていない実績が 1 件でも在れば分けず、件数を返す (人件費を経費に数えない)', () => {
    expect(cycleKpiCosts([kpi('2027-05'), kpi('2027-05', { unit: '通販', laborCost: undefined })], '2027-04', 2)).toEqual({ labor: null, other: null, noLabor: 1 });
  });

  it('0 円の側は null。その月の実績が無い・年月が無い・読めない実績だけなら全体が null', () => {
    expect(cycleKpiCosts([kpi('2027-05', { advertising: 0, sga: 0, laborCost: 0 })], '2027-04', 2)).toEqual({ labor: null, other: null, noLabor: 0 });
    expect(cycleKpiCosts([kpi('2027-05')], '2027-04', 3)).toBeNull();
    expect(cycleKpiCosts([kpi('2027-05')], '', 2)).toBeNull();
    expect(cycleKpiCosts([kpi('2027-05', { sga: 'x' as unknown as number })], '2027-04', 2)).toBeNull();
  });
});

describe('cyclePurchases —— 仕入れの記録の月の合計', () => {
  it('★ 計画の何か月目かに当たる月の、読める行だけを合計する。年月が無い・記録が無い・合計 0 なら null', () => {
    const rows = [{ date: '2027-05-01', cost: 120_000 }, { date: '2027-05-31', cost: 3_456 }, { date: '2027-05-02', cost: 'x' }, { date: '2027-06-01', cost: 0 }];
    expect(cyclePurchases(rows, '2027-04', 2)).toEqual({ man: '12.35', count: 2 });
    expect(cyclePurchases(rows, '2027-04', 3)).toBeNull();
    expect(cyclePurchases(rows, '2027-04', 1)).toBeNull();
    expect(cyclePurchases(rows, '', 2)).toBeNull();
  });
});

describe('cycleSkipped —— 間を飛ばした月', () => {
  it('★ 前にも後にも記録が在る、空の月だけを古い順に返す。回し始める前・最後の記録より後は数えない', () => {
    expect(cycleSkipped(months(full(2), month(5, { sales: 1 }), full(7)))).toEqual([3, 4, 6]);
    expect(cycleSkipped(months(full(1), full(2)))).toEqual([]);
    expect(cycleSkipped(months(full(36)))).toEqual([]);
    expect(cycleSkipped(months())).toEqual([]);
    expect(cycleSkipped([])).toEqual([]);
    // 0 を入れた月・理由だけの月は、飛ばしていない。
    expect(cycleSkipped(months(full(1), month(2, { sales: 0 }), month(3, { cause: '理由' }), full(4)))).toEqual([]);
  });

  it('文: 数と月の名前を言い、6 つを超えた分は数で言う。無ければ何も言わない', () => {
    const tail = '休んだ月は、実績に 0 を入れると、飛ばした月に数えません。';
    expect(cycleSkippedNote([], '2027-04')).toBeNull();
    expect(cycleSkippedNote([2], '')).toBe(`記録を飛ばしている月が 1 か月あります: 2か月目。${tail}`);
    expect(cycleSkippedNote([2, 3], '2027-04')).toBe(`記録を飛ばしている月が 2 か月あります: 2027年5月・2027年6月。${tail}`);
    expect(cycleSkippedNote([1, 2, 3, 4, 5, 6], '')).toBe(`記録を飛ばしている月が 6 か月あります: 1か月目・2か月目・3か月目・4か月目・5か月目・6か月目。${tail}`);
    expect(cycleSkippedNote([1, 2, 3, 4, 5, 6, 7, 8], '')).toContain('・6か月目 ほか 2 か月。');
  });
});

describe('cycleGaps —— 計画と実績の差', () => {
  it('実績を入れていない項目は、差も比も null', () => {
    expect(cycleGaps(planMonth(1), null)).toEqual([
      { item: 'sales', plan: 100, actual: null, diff: null, pct: null },
      { item: 'cost', plan: 30, actual: null, diff: null, pct: null },
      { item: 'labor', plan: 40, actual: null, diff: null, pct: null },
      { item: 'other', plan: 20, actual: null, diff: null, pct: null },
      { item: 'balance', plan: 500, actual: null, diff: null, pct: null },
    ]);
  });

  it('差は 実績 − 計画・比は 実績 ÷ 計画 (%)', () => {
    const gaps = cycleGaps(planMonth(1), month(1, { sales: 88, cost: 30, labor: 50, other: 0, balance: 450 }));
    expect(gaps.map((g) => [g.actual, g.diff, g.pct])).toEqual([
      [88, -12, 88],
      [30, 0, 100],
      [50, 10, 125],
      [0, -20, 0],
      [450, -50, 90],
    ]);
  });

  it('計画が 0 以下の項目は、差は出すが比は出さない', () => {
    const gaps = cycleGaps(planMonth(1, { cost: 0, balance: -40 }), month(1, { cost: 5, balance: 10 }));
    expect(gaps[1]).toEqual({ item: 'cost', plan: 0, actual: 5, diff: 5, pct: null });
    expect(gaps[4]).toEqual({ item: 'balance', plan: -40, actual: 10, diff: 50, pct: null });
  });

  it('★ 計画が、万円に丸めて 0 の項目は、比を出さない (ごく小さい計画に実績を割って、桁外れの % にしない)', () => {
    // 境目は 0.5 万円 (丸めて 1)。
    expect([0, 1e-15, 0.49, 0.5, 1, 100, -1, Number.NaN].map(comparablePlan)).toEqual([false, false, false, true, true, true, false, false]);
    const gaps = cycleGaps(planMonth(1, { sales: 3.5e-15, cost: 0.49, labor: 0.5 }), month(1, { sales: 80, cost: 30, labor: 1 }));
    expect(gaps[0]).toEqual({ item: 'sales', plan: 3.5e-15, actual: 80, diff: 80, pct: null });
    expect(gaps[1]).toEqual({ item: 'cost', plan: 0.49, actual: 30, diff: 30 - 0.49, pct: null });
    expect(gaps[2]).toEqual({ item: 'labor', plan: 0.5, actual: 1, diff: 0.5, pct: 200 });
  });
});

describe('cycleOutlook —— 現金の見通し', () => {
  it('月末の現金の実績が 1 つも無ければ null', () => {
    expect(cycleOutlook(RESULT, months())).toBeNull();
    expect(cycleOutlook(RESULT, months(month(1, { sales: 90 })))).toBeNull();
  });

  it('いちばん新しい実績の差を、その後の月へそのまま足す', () => {
    // 3 か月目: 計画 480・実績 450 (−30)。その後のいちばん少ない月は 36 か月目の 150 − 30 = 120。
    const o = cycleOutlook(RESULT, months(month(1, { balance: 999 }), month(3, { balance: 450 }), month(5, { sales: 1 })));
    expect(o).toEqual({ t: 3, shift: -30, lowest: { t: 36, balance: 120 }, firstShort: 0 });
  });

  it('足りなくなる最初の月', () => {
    // 2 か月目: 計画 490・実績 300 (−190)。510 − 10t − 190 < 0 になる最初は t = 33。
    const o = cycleOutlook(RESULT, months(month(2, { balance: 300 })));
    expect(o).toEqual({ t: 2, shift: -190, lowest: { t: 36, balance: -40 }, firstShort: 33 });
  });

  it('ちょうど 0 は、足りないに入れない', () => {
    // 36 か月目の計画 150 に −150 でちょうど 0。
    expect(cycleOutlook(RESULT, months(month(1, { balance: 350 })))).toEqual({ t: 1, shift: -150, lowest: { t: 36, balance: 0 }, firstShort: 0 });
  });

  it('いちばん少ない月が 2 つ在れば、先の月', () => {
    const flat = resultOf([planMonth(1, { balance: 100 }), planMonth(2, { balance: 50 }), planMonth(3, { balance: 50 }), planMonth(4, { balance: 80 })]);
    expect(cycleOutlook(flat, [month(1, { balance: 110 }), null, null, null])?.lowest).toEqual({ t: 2, balance: 60 });
  });

  it('最後の月に実績が在れば、その後の月は無い', () => {
    expect(cycleOutlook(RESULT, months(month(36, { balance: 200 })))).toEqual({ t: 36, shift: 50, lowest: null, firstShort: 0 });
  });

  it('計画に無い月の実績は、見通しに使わない', () => {
    expect(cycleOutlook(resultOf([planMonth(1)]), [null, month(2, { balance: 1 })])).toBeNull();
  });
});

describe('cycleSummary —— いまの輪を文で言う', () => {
  it('計画に無い月は、何も言わない', () => {
    expect(cycleSummary(RESULT, months(), 37, 'pdca', '')).toEqual([]);
  });

  it('記録が無い月 —— 段と、次にやる事 (呼び方ごと)', () => {
    expect(cycleSummary(RESULT, months(), 2, 'pdca', '')).toEqual(['2か月目の輪は、PDCA の「実行」の段です。次にやる事: 実績 (売上・支払い・月末の現金) を入れる。']);
    expect(cycleSummary(RESULT, months(), 2, 'ooda', '2027-04')).toEqual(['2027年5月の輪は、OODA の「観察」の段です。次にやる事: 実績 (売上・支払い・月末の現金) を入れる。']);
  });

  it.each([
    [month(1, { sales: 100 }), '評価', '状況判断', '計画との差の理由を書く'],
    [month(1, { sales: 100, cause: '理由' }), '改善', '意思決定', '次にやる事を 1 つ決めて書く'],
    [month(1, { sales: 100, cause: '理由', action: 'やる事' }), '改善', '行動', '決めた事をやったら、やった印を付ける'],
  ] as const)('段ごとの、次にやる事 %#', (m, pdca, ooda, next) => {
    expect(cycleSummary(RESULT, months(m), 1, 'pdca', '')[0]).toBe(`1か月目の輪は、PDCA の「${pdca}」の段です。次にやる事: ${next}。`);
    expect(cycleSummary(RESULT, months(m), 1, 'ooda', '')[0]).toBe(`1か月目の輪は、OODA の「${ooda}」の段です。次にやる事: ${next}。`);
  });

  it('回し終えた月', () => {
    expect(cycleSummary(RESULT, months(full(1, { sales: 100 })), 1, 'pdca', '')).toEqual(['1か月目の輪は回し終えました。']);
    expect(cycleSummary(RESULT, months(full(1, { sales: 100 })), 1, 'ooda', '')).toEqual(['1か月目の輪は回し終えました。']);
  });

  it('計画といちばん差が大きい項目 (月末の現金は除く・差が 0 の項目は除く)', () => {
    const m = month(1, { sales: 88, cost: 30, labor: 60, other: 20.4, balance: 100 });
    const lines = cycleSummary(RESULT, months(m), 1, 'pdca', '');
    expect(lines[1]).toBe('計画といちばん差が大きいのは「人件費」で、計画より 20万円多いです (計画の 150%)。');
  });

  it('少ないときの言い方・比が出せないときは比を言わない', () => {
    expect(cycleSummary(RESULT, months(month(1, { sales: 88 })), 1, 'pdca', '')[1]).toBe('計画といちばん差が大きいのは「売上」で、計画より 12万円少ないです (計画の 88%)。');
    const zero = resultOf([planMonth(1, { cost: 0 })]);
    expect(cycleSummary(zero, [month(1, { cost: 7 })], 1, 'pdca', '')[1]).toBe('計画といちばん差が大きいのは「仕入れ」で、計画より 7万円多いです。');
  });

  it('差が同じ大きさなら、先の項目', () => {
    expect(cycleSummary(RESULT, months(month(1, { sales: 110, cost: 20 })), 1, 'pdca', '')[1]).toContain('「売上」');
  });

  it('差が無ければ (四捨五入して 0)、差の行は出さない', () => {
    expect(cycleSummary(RESULT, months(month(1, { sales: 100.4, cost: 29.6 })), 1, 'pdca', '')).toHaveLength(1);
    // 0.5 は四捨五入して 1 になるので、出す。
    expect(cycleSummary(RESULT, months(month(1, { sales: 100.5 })), 1, 'pdca', '')).toHaveLength(2);
  });

  it('現金の見通し —— 残る・足りなくなる・計画どおり・後の月が無い', () => {
    const last = (ms: (CycleMonth | null)[], t = 1): string => cycleSummary(RESULT, ms, t, 'pdca', '2027-04').at(-1) as string;
    expect(last(months(month(3, { balance: 450 })))).toBe('2027年6月の月末の現金は、計画より 30万円少ないです。この差がそのまま続いても、いちばん少ない2030年3月で 120万円残ります。');
    expect(last(months(month(2, { balance: 300 })))).toBe('2027年5月の月末の現金は、計画より 190万円少ないです。この差がそのまま続くと、2029年12月に現金が足りなくなります。');
    expect(last(months(month(2, { balance: 520 })))).toBe('2027年5月の月末の現金は、計画より 30万円多いです。この差がそのまま続いても、いちばん少ない2030年3月で 180万円残ります。');
    expect(last(months(month(2, { balance: 490.4 })))).toBe('2027年5月の月末の現金は、計画どおりです。この差がそのまま続いても、いちばん少ない2030年3月で 150万円残ります。');
    expect(last(months(month(36, { balance: 200 })), 36)).toBe('2030年3月の月末の現金は、計画より 50万円多いです。');
  });

  it('見通しは、見ている月ではなく、いちばん新しい実績から言う', () => {
    const lines = cycleSummary(RESULT, months(month(3, { balance: 450 })), 1, 'pdca', '');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('3か月目の月末の現金は');
  });
});

describe('cycleViews —— 4 つの図の入力', () => {
  const recorded = months(
    full(1, { sales: 90, cost: 30, labor: 44, other: 10, balance: 450 }),
    month(2, { sales: 110, balance: 500 }),
    month(14, { sales: 50, cause: '理由' }),
  );

  it('折れ線: 選んだ月の年の 12 か月 (計画と実績・実績の無い月は NaN)', () => {
    const v = cycleViews(RESULT, recorded, 2, 'pdca', '2027-04');
    expect(v.line.map((s) => s.label)).toEqual(['計画', '実績']);
    expect(v.line[0]!.values).toEqual([500, 490, 480, 470, 460, 450, 440, 430, 420, 410, 400, 390]);
    expect(v.line[1]!.values.slice(0, 2)).toEqual([450, 500]);
    expect(v.line[1]!.values.slice(2).every((x) => Number.isNaN(x))).toBe(true);
    expect(v.lineLabels).toEqual(['2027/4', '2027/5', '2027/6', '2027/7', '2027/8', '2027/9', '2027/10', '2027/11', '2027/12', '2028/1', '2028/2', '2028/3']);
    expect(v.lineMark).toBe(1);
  });

  it('折れ線: 年の境目 (12 か月目は 1 年目・13 か月目は 2 年目)', () => {
    const y1 = cycleViews(RESULT, recorded, 12, 'pdca', '');
    expect([y1.lineLabels[0], y1.lineLabels[11], y1.lineMark]).toEqual(['1か月目', '12か月目', 11]);
    const y2 = cycleViews(RESULT, recorded, 13, 'pdca', '');
    expect([y2.lineLabels[0], y2.lineLabels[11], y2.lineMark]).toEqual(['13か月目', '24か月目', 0]);
    expect(y2.line[0]!.values[0]).toBe(380);
    const y3 = cycleViews(RESULT, recorded, 36, 'pdca', '');
    expect([y3.lineLabels[0], y3.lineLabels[11], y3.lineMark]).toEqual(['25か月目', '36か月目', 11]);
  });

  it('棒: 選んだ月の 実績 − 計画 (入れていない項目は null)', () => {
    expect(cycleViews(RESULT, recorded, 1, 'pdca', '').bars).toEqual([
      { label: '売上', value: -10 },
      { label: '仕入れ', value: 0 },
      { label: '人件費', value: 4 },
      { label: '経費', value: -10 },
      { label: '月末の現金', value: -50 },
    ]);
    expect(cycleViews(RESULT, recorded, 2, 'pdca', '').bars.map((b) => b.value)).toEqual([10, null, null, null, 10]);
    expect(cycleViews(RESULT, recorded, 3, 'pdca', '').bars.map((b) => b.value)).toEqual([null, null, null, null, null]);
  });

  it('円: 1 か月目から、見ている月と記録の在る月までを、段ごとに数える (呼び方ごと)', () => {
    // 記録は 14 か月目まで: 1 = 回し終えた・2 = 実績だけ・14 = 実績と理由・ほか 11 か月は記録なし。
    expect(cycleViews(RESULT, recorded, 1, 'pdca', '').pie).toEqual([
      { label: '「計画」の段', value: 0 },
      { label: '「実行」の段', value: 11 },
      { label: '「評価」の段', value: 1 },
      { label: '「改善」の段', value: 1 },
      { label: '回し終えた', value: 1 },
    ]);
    expect(cycleViews(RESULT, recorded, 1, 'ooda', '').pie).toEqual([
      { label: '「観察」の段', value: 11 },
      { label: '「状況判断」の段', value: 1 },
      { label: '「意思決定」の段', value: 1 },
      { label: '「行動」の段', value: 0 },
      { label: '回し終えた', value: 1 },
    ]);
    // 見ている月のほうが後なら、そこまで数える。
    expect(cycleViews(RESULT, recorded, 20, 'ooda', '').pie.map((s) => s.value)).toEqual([17, 1, 1, 0, 1]);
    expect(cycleViews(RESULT, months(), 3, 'ooda', '').pie.map((s) => s.value)).toEqual([3, 0, 0, 0, 0]);
  });

  it('レーダー: 実績 ÷ 計画 (%)。選んだ月と、入れた月の平均', () => {
    const v = cycleViews(RESULT, recorded, 1, 'pdca', '2027-04');
    expect(v.radarAxes).toEqual(['売上', '仕入れ', '人件費', '経費', '月末の現金']);
    expect(v.radar.map((s) => s.label)).toEqual(['2027/4', '入れた月の平均']);
    expect(v.radar[0]!.values).toEqual([90, 100, 110, 50, 90]);
    // 売上の平均は (90 + 110 + 50) ÷ 3・月末の現金は (90 + 500 ÷ 490 × 100) ÷ 2。
    expect(v.radar[1]!.values).toEqual([83.3, 100, 110, 50, 96]);
  });

  it('レーダー: 入れていない項目は中心 (0)・上端を超える比は上端・マイナスは 0', () => {
    expect(cycleViews(RESULT, recorded, 3, 'pdca', '').radar[0]!.values).toEqual([0, 0, 0, 0, 0]);
    const wild = months(month(1, { sales: 250, cost: 60.04, other: -5 }));
    expect(cycleViews(RESULT, wild, 1, 'pdca', '').radar[0]!.values).toEqual([200, 200, 0, 0, 0]);
    expect(cycleViews(RESULT, months(month(1, { cost: 30.04 })), 1, 'pdca', '').radar[0]!.values[1]).toBe(100.1);
    expect(cycleViews(RESULT, months(), 1, 'pdca', '').radar[1]!.values).toEqual([0, 0, 0, 0, 0]);
  });

  it('範囲の外の月は、端の月に寄せる', () => {
    expect(cycleViews(RESULT, recorded, 0, 'pdca', '').lineMark).toBe(0);
    expect(cycleViews(RESULT, recorded, 99, 'pdca', '').radar[0]!.label).toBe('36か月目');
    expect(cycleViews(RESULT, recorded, 99, 'pdca', '').lineMark).toBe(11);
  });

  it('計画の月が無いとき、棒は空・レーダーの名前は空', () => {
    const v = cycleViews(resultOf([]), months(), 1, 'pdca', '');
    expect(v.bars).toEqual([]);
    expect(v.line.map((s) => s.values)).toEqual([[], []]);
    expect(v.radar[0]).toEqual({ label: '', values: [0, 0, 0, 0, 0] });
  });
});

describe('actualAfter —— 決まった月より後に、実績が在るか', () => {
  it('その月より後の月に、5 つの項目のどれかが入っていれば true (その月までの実績・理由だけの月は数えない)', () => {
    expect(actualAfter(months(), 12)).toBe(false);
    expect(actualAfter(months(month(12, { sales: 1, balance: 1 })), 12)).toBe(false);
    for (const k of CYCLE_ITEMS) expect(actualAfter(months(month(13, { [k]: 0 })), 12)).toBe(true);
    expect(actualAfter(months(month(36, { balance: 5 })), 12)).toBe(true);
    expect(actualAfter(months(month(13, { cause: '理由', action: 'やる事', done: true })), 12)).toBe(false);
    expect(actualAfter(months(month(13, { sales: 1 })), 13)).toBe(false);
    expect(actualAfter(months(month(13, { sales: 1 })), 0)).toBe(true);
    expect(actualAfter(months(month(36, { sales: 1 })), 36)).toBe(false);
  });
});

describe('goalTrack —— 目標までの進み具合', () => {
  // 計画の月末の現金: 1 か月目 500・3 か月目 480・36 か月目 150。
  const plan = (goal: number, goalKind = 'cash', start = '2027-04', goalYear = '3') => ({ goal, goalKind, start, goalYear });

  it('目標を決めていなければ null', () => {
    expect(goalTrack(plan(0), RESULT, months())).toBeNull();
    expect(goalTrack(plan(-5), RESULT, months())).toBeNull();
    expect(goalTrack(plan(Number.NaN), RESULT, months())).toBeNull();
  });

  it('現金の目標: 実績が無ければ入れるよう言い、計画と目標の線だけを描く', () => {
    const t = goalTrack(plan(200), RESULT, months(month(3, { sales: 90 })))!;
    expect(t.lines).toEqual(['月末の現金の実績を入れると、目標の 200 万円までの進み具合を言います。']);
    expect(t.series.map((s) => s.label)).toEqual(['計画', '実績', CYCLE_GOAL_LABEL]);
    expect(CYCLE_GOAL_LABEL).toBe('目標');
    expect(t.series.map((s) => s.values.length)).toEqual([36, 36, 36]);
    expect([t.series[0]!.values[0], t.series[0]!.values[35]]).toEqual([500, 150]);
    expect(t.series[1]!.values.every((v) => Number.isNaN(v))).toBe(true);
    expect(t.series[2]!.values.every((v) => v === 200)).toBe(true);
    expect(t.bars).toEqual([]);
  });

  it('横軸の名前は 6 か月ごと (ほかは空)', () => {
    const labels = goalTrack(plan(200), RESULT, months())!.labels;
    expect(labels).toHaveLength(36);
    expect(labels.flatMap((l, i) => (l === '' ? [] : [[i, l]]))).toEqual([[0, '2027/4'], [6, '2027/10'], [12, '2028/4'], [18, '2028/10'], [24, '2029/4'], [30, '2029/10']]);
    expect(goalTrack(plan(200, 'cash', ''), RESULT, months())!.labels[6]).toBe('7か月目');
  });

  it('実績が在れば、いちばん新しい月の現金と、差が続いたときの 3 年目の終わりを言う', () => {
    // 3 か月目: 計画 480・実績 500 (差 +20) → 3 年目の終わりは 150 + 20 = 170。
    const ms = months(month(1, { balance: 300 }), month(3, { balance: 500 }));
    const t = goalTrack(plan(200), RESULT, ms)!;
    expect(t.lines).toEqual([
      '2027年6月の月末の現金は 500 万円です (目標は 200 万円)。',
      '計画との差がそのまま続くと、3年目の終わりは 170 万円で、目標に 30 万円足りません。',
    ]);
    expect([t.series[1]!.values[0], t.series[1]!.values[2], Number.isNaN(t.series[1]!.values[1])]).toEqual([300, 500, true]);
    expect(t.bars).toEqual([]);
    expect(goalTrack(plan(170), RESULT, ms)!.lines[1]).toBe('計画との差がそのまま続くと、3年目の終わりは 170 万円で、目標に届きます。');
    expect(goalTrack(plan(160), RESULT, ms)!.lines[1]).toBe('計画との差がそのまま続くと、3年目の終わりは 170 万円で、目標に届きます。');
    // 足りない額は丸めずに比べる: 万円に丸めて 0 の差 (5,000 円未満) は「1 万円未満」と言う (「届きます」とは言わない)・1 万円からは額で言う。
    expect(goalTrack(plan(170.4), RESULT, ms)!.lines[1]).toBe('計画との差がそのまま続くと、3年目の終わりは 170 万円で、目標に 1 万円未満足りません。');
    expect(goalTrack(plan(170.6), RESULT, ms)!.lines[1]).toContain('目標に 1 万円足りません。');
    // 計算の端数 (0.01 円以下) は、足りないと数えない。
    expect(goalTrack(plan(170 + 1e-9), RESULT, ms)!.lines[1]).toContain('目標に届きます。');
    expect(goalTrack(plan(200, 'cash', ''), RESULT, ms)!.lines[0]).toBe('3か月目の月末の現金は 500 万円です (目標は 200 万円)。');
  });

  it('36 か月目の実績が在れば、届いたかどうかを言う', () => {
    const at = (balance: number) => goalTrack(plan(200), RESULT, months(month(36, { balance })))!.lines;
    expect(at(100)).toEqual(['2030年3月の月末の現金は 100 万円です (目標は 200 万円)。', '3年目の終わりの現金なので、目標に 100 万円届きませんでした。']);
    expect(at(200)).toEqual(['2030年3月の月末の現金は 200 万円です (目標は 200 万円)。', '3年目の終わりの現金なので、目標に届きました。']);
    expect(at(250)[1]).toBe('3年目の終わりの現金なので、目標に届きました。');
  });

  it('★ 目標の年を 1 年目・2 年目にすると、その年の終わり (12・24 か月目) の現金と比べ、目標の線はそこまで引く', () => {
    // 計画の月末の現金: 12 か月目 390・24 か月目 270。3 か月目の実績 500 (差 +20)。
    const ms = months(month(3, { balance: 500 }));
    const y1 = goalTrack(plan(400, 'cash', '2027-04', '1'), RESULT, ms)!;
    expect(y1.lines).toEqual([
      '2027年6月の月末の現金は 500 万円です (目標は 400 万円)。',
      '計画との差がそのまま続くと、1年目の終わりは 410 万円で、目標に届きます。',
    ]);
    expect(goalTrack(plan(420, 'cash', '2027-04', '1'), RESULT, ms)!.lines[1]).toBe('計画との差がそのまま続くと、1年目の終わりは 410 万円で、目標に 10 万円足りません。');
    expect(goalTrack(plan(400, 'cash', '2027-04', '2'), RESULT, ms)!.lines[1]).toBe('計画との差がそのまま続くと、2年目の終わりは 290 万円で、目標に 110 万円足りません。');
    // 目標の線: 目標の年の終わりまで (その先は引かない)。計画と実績の線は 36 か月ぶんのまま。
    const line = (year: string): readonly number[] => goalTrack(plan(400, 'cash', '2027-04', year), RESULT, ms)!.series[2]!.values;
    expect(line('1').map((v) => (Number.isNaN(v) ? '-' : v))).toEqual([...new Array<number>(12).fill(400), ...new Array<string>(24).fill('-')]);
    expect(line('2').filter((v) => v === 400)).toHaveLength(24);
    expect(Number.isNaN(line('2')[24])).toBe(true);
    expect(line('3').every((v) => v === 400)).toBe(true);
    expect(y1.series.map((s) => s.values.length)).toEqual([36, 36, 36]);
    expect(y1.series[0]!.values[35]).toBe(150);
    // 知らない年・前の版の記録 (年が無い) は、3 年目。
    for (const year of ['', '0', '4', 'x']) expect(goalTrack(plan(200, 'cash', '2027-04', year), RESULT, ms)!.lines[1]).toBe('計画との差がそのまま続くと、3年目の終わりは 170 万円で、目標に 30 万円足りません。');
    expect(goalTrack({ goal: 200, start: '2027-04' } as unknown as Parameters<typeof goalTrack>[0], RESULT, ms)!.lines[1]).toContain('3年目の終わりは 170 万円');
  });

  it('目標の年の終わりの月の実績が在れば、届いたかどうかを言う (1 年目なら 12 か月目)', () => {
    const at = (balance: number) => goalTrack(plan(400, 'cash', '2027-04', '1'), RESULT, months(month(12, { balance })))!.lines;
    expect(at(380)).toEqual(['2028年3月の月末の現金は 380 万円です (目標は 400 万円)。', '1年目の終わりの現金なので、目標に 20 万円届きませんでした。']);
    expect(at(400)[1]).toBe('1年目の終わりの現金なので、目標に届きました。');
    // 11 か月目までは、見通しで言う (届いたとは言わない)。
    expect(goalTrack(plan(400, 'cash', '2027-04', '1'), RESULT, months(month(11, { balance: 400 })))!.lines[1]).toBe('計画との差がそのまま続くと、1年目の終わりは 390 万円で、目標に 10 万円足りません。');
  });

  it('★ 目標の年の終わりを過ぎた後は、その月の実績で言う (実績が無ければ、入れるよう言う)。見通しでは言わない', () => {
    const y1 = (ms: (CycleMonth | null)[], goal = 400) => goalTrack(plan(goal, 'cash', '2027-04', '1'), RESULT, ms)!.lines;
    // 13 か月目の実績だけ: 12 か月目の実績が無い。
    expect(y1(months(month(13, { balance: 900 })))).toEqual([
      '2028年4月の月末の現金は 900 万円です (目標は 400 万円)。',
      '1年目の終わり (2028年3月) は過ぎましたが、その月の月末の現金の実績が入っていません。入れると、目標に届いたかを言います。',
    ]);
    // 12 か月目の実績が在る: その数で言う (13 か月目がどれだけ多くても)。
    const both = months(month(12, { balance: 380 }), month(13, { balance: 900 }));
    expect(y1(both)).toEqual([
      '2028年4月の月末の現金は 900 万円です (目標は 400 万円)。',
      '1年目の終わり (2028年3月) の現金の実績は 380 万円で、目標に 20 万円届きませんでした。',
    ]);
    expect(y1(both, 380)[1]).toBe('1年目の終わり (2028年3月) の現金の実績は 380 万円で、目標に届きました。');
    expect(y1(both, 300)[1]).toBe('1年目の終わり (2028年3月) の現金の実績は 380 万円で、目標に届きました。');
    // 万円に丸めて 0 の差は「1 万円未満」と言う (「届きました」とは言わない)・1 万円からは額で言う。
    expect(y1(both, 380.4)[1]).toBe('1年目の終わり (2028年3月) の現金の実績は 380 万円で、目標に 1 万円未満届きませんでした。');
    expect(y1(both, 380.6)[1]).toContain('目標に 1 万円届きませんでした。');
    expect(y1(both, 380 + 1e-9)[1]).toContain('目標に届きました。');
    // 2 年目の目標で、25 か月目まで来たとき (開業の月を決めていなければ、何か月目で言う)。
    expect(goalTrack(plan(300, 'cash', '', '2'), RESULT, months(month(24, { balance: 310 }), month(25, { balance: 100 })))!.lines).toEqual([
      '25か月目の月末の現金は 100 万円です (目標は 300 万円)。',
      '2年目の終わり (24か月目) の現金の実績は 310 万円で、目標に届きました。',
    ]);
    // 後の月に、月末の現金のほかの実績だけが在るときも、過ぎたと読む (見通しでは言わない)。
    expect(y1(months(month(11, { balance: 400 }), month(13, { sales: 100 })))).toEqual([
      '2028年2月の月末の現金は 400 万円です (目標は 400 万円)。',
      '1年目の終わり (2028年3月) は過ぎましたが、その月の月末の現金の実績が入っていません。入れると、目標に届いたかを言います。',
    ]);
    expect(y1(months(month(12, { balance: 380 }), month(20, { other: 0 })))[1]).toBe('1年目の終わり (2028年3月) の現金の実績は 380 万円で、目標に 20 万円届きませんでした。');
    // 理由と次にやる事だけを書いた月は、実績ではない (過ぎたとは読まない)。
    expect(y1(months(month(11, { balance: 400 }), month(13, { cause: '理由', action: 'やる事', done: true })))[1]).toBe('計画との差がそのまま続くと、1年目の終わりは 390 万円で、目標に 10 万円足りません。');
    // 図は、過ぎた後も描く (折れ線だけ・棒は無い)。
    const passed = goalTrack(plan(400, 'cash', '2027-04', '1'), RESULT, both)!;
    expect([passed.series.length, passed.labels.length, passed.bars]).toEqual([3, 36, []]);
  });
});

describe('紙に載せる計画と実績', () => {
  it('★ 何か入れた月だけを月の順に並べ、計画と実績・理由・やる事をそのまま持つ', () => {
    const s = cycleSheet(RESULT, months(month(3, { cause: '雨', action: '店の前に立つ' }), full(1, { sales: 80 })), '2027-04');
    expect(s.rows.map((r) => [r.t, r.name, r.cause, r.action, r.done])).toEqual([[1, '2027/4', '理由', 'やる事', true], [3, '2027/6', '雨', '店の前に立つ', false]]);
    expect(s.rows[0]!.gaps.map((g) => [g.item, g.plan, g.actual])).toEqual([['sales', 100, 80], ['cost', 30, null], ['labor', 40, null], ['other', 20, null], ['balance', 500, null]]);
  });

  it('★ 合計は、項目ごとに、実績を入れた月だけの計画と実績を足す。月末の現金は足さない', () => {
    const s = cycleSheet(RESULT, months(month(1, { sales: 80, cost: 20, balance: 300 }), month(2, { sales: 130, balance: 320 }), month(5, { cause: '雨' })), '');
    expect(s.totals).toEqual([{ item: 'sales', plan: 200, actual: 210 }, { item: 'cost', plan: 30, actual: 20 }]);
  });

  it('実績の 0 は入れた月として数える。何も入れていなければ空', () => {
    expect(cycleSheet(RESULT, months(month(1, { labor: 0 })), '').totals).toEqual([{ item: 'labor', plan: 40, actual: 0 }]);
    expect(cycleSheet(RESULT, months(), '')).toEqual({ rows: [], totals: [] });
  });
});
