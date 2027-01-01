/**
 * 保存した資金計画どうしを比べる純関数 (2026-12-31)。
 */
import { describe, expect, it } from 'vitest';
import { FUND_PLAN_EXAMPLE, FUND_PLAN_NUMBER_KEYS, FUND_PLAN_CHOICES, type FundPlan, type FundPlanResult } from '../fundPlan';
import {
  MAX_EARLIER_PLANS,
  MAX_EARLIER_PLANS_IN_YEAR,
  chosenEarlier,
  earlierPlans,
  outcomeRows,
  planChanges,
  countUpTo,
  removeAllEarlierConfirm,
  removeAllEarlierNote,
  removeEarlierConfirm,
  removeEarlierNote,
  savedAtText,
  savedDay,
  savedPlans,
  type PlanFieldKey,
  type SavedPlan,
} from '../fundPlanHistory';

const row = (id: string, createdAt: number, over: Partial<FundPlan> = {}) => ({ id, createdAt, data: { ...FUND_PLAN_EXAMPLE, ...over } });
const many = (n: number): SavedPlan[] => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, at: 1000 - i, plan: FUND_PLAN_EXAMPLE }));

const LABELS = Object.fromEntries(
  [...FUND_PLAN_NUMBER_KEYS, ...Object.keys(FUND_PLAN_CHOICES), 'start', 'goal', 'goalOther'].map((k) => [k, `欄:${k}`]),
) as Record<PlanFieldKey, string>;

describe('savedPlans —— 保存した行を新しい順に', () => {
  it('createdAt の新しい順に並べ、時刻と id を運ぶ (渡された並びには頼らない)', () => {
    const out = savedPlans([row('a', 10, { own: 1 }), row('c', 30, { own: 3 }), row('b', 20, { own: 2 })]);
    expect(out.map((s) => [s.id, s.at, s.plan.own])).toEqual([['c', 30, 3], ['b', 20, 2], ['a', 10, 1]]);
  });

  it('同じ時刻なら、渡された並びのまま', () => {
    expect(savedPlans([row('x', 5), row('y', 5), row('z', 9)]).map((s) => s.id)).toEqual(['z', 'x', 'y']);
  });

  it('渡した配列は並べ替えない', () => {
    const rows = [row('a', 1), row('b', 2)];
    savedPlans(rows);
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('壊れた欄は、欄を開くときと同じ読み方で直す (数でない額は 0・並びに無い選び方は既定)', () => {
    const broken = { ...FUND_PLAN_EXAMPLE, own: 'abc', tax1: 'zzz', start: '2027-13', goal: -5 } as unknown as FundPlan;
    const [s] = savedPlans([{ id: 'k', createdAt: 1, data: broken }]);
    expect([s!.plan.own, s!.plan.tax1, s!.plan.start, s!.plan.goal]).toEqual([0, 'standard', '', 0]);
    expect(s!.plan.loan).toBe(700);
  });

  it('1 件も無ければ空', () => {
    expect(savedPlans([])).toEqual([]);
  });
});

describe('比べる相手を選ぶ', () => {
  it('いちばん新しい保存は相手にせず、その前から MAX 件まで。選べない古い保存の数も返す', () => {
    expect([MAX_EARLIER_PLANS, MAX_EARLIER_PLANS_IN_YEAR]).toEqual([10, 200]);
    expect(earlierPlans(many(0))).toEqual({ plans: [], hidden: 0, max: 10 });
    expect(earlierPlans(many(1))).toEqual({ plans: [], hidden: 0, max: 10 });
    expect(earlierPlans(many(3)).plans.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(earlierPlans(many(MAX_EARLIER_PLANS + 1))).toMatchObject({ hidden: 0 });
    const twelve = earlierPlans(many(MAX_EARLIER_PLANS + 2));
    expect(twelve.plans).toHaveLength(MAX_EARLIER_PLANS);
    expect([twelve.plans[0]!.id, twelve.plans.at(-1)!.id, twelve.hidden]).toEqual(['s1', `s${MAX_EARLIER_PLANS}`, 1]);
  });

  it('★ 年を選ぶと、その年に保存した前の計画だけから選べる (新しい方から 200 件まで)', () => {
    const at = (id: string, y: number, mo: number, d: number): SavedPlan => ({ id, at: new Date(y, mo - 1, d, 12).getTime(), plan: many(1)[0]!.plan });
    const saved = [at('now', 2026, 12, 31), at('a', 2026, 3, 1), at('b', 2016, 12, 31), at('c', 2016, 1, 1), at('d', 2015, 12, 31), { ...at('e', 2015, 1, 1), at: Number.NaN }];
    expect(savedDay(saved[2]!)).toBe('2016-12-31');
    expect(savedDay(saved[5]!)).toBeNull();
    expect(earlierPlans(saved, 2016)).toEqual({ plans: [saved[2], saved[3]], hidden: 0, max: 200 });
    // いま保存されている計画は、その年を選んでも相手にしない。
    expect(earlierPlans(saved, 2026).plans.map((s) => s.id)).toEqual(['a']);
    expect(earlierPlans(saved, 2020)).toEqual({ plans: [], hidden: 0, max: 200 });
    const lots = [at('now', 2026, 12, 31), ...Array.from({ length: 203 }, (_, i) => at(`x${i}`, 2016, 5, 1))];
    expect(earlierPlans(lots, 2016)).toMatchObject({ hidden: 3 });
    expect(earlierPlans(lots, 2016).plans).toHaveLength(200);
  });

  it('選んだ id の保存を返す。並びに無い id・まだ選んでいないときは 1 つ前', () => {
    const earlier = earlierPlans(many(4)).plans;
    expect(chosenEarlier(earlier, 's3')!.id).toBe('s3');
    expect(chosenEarlier(earlier, 's0')!.id).toBe('s1');
    expect(chosenEarlier(earlier, null)!.id).toBe('s1');
    expect(chosenEarlier([], 's1')).toBeNull();
    expect(chosenEarlier([], null)).toBeNull();
  });
});

describe('savedAtText —— 保存した時刻', () => {
  it('端末の時刻で「年-月-日 時:分」(1 桁は 0 で埋める)', () => {
    expect(savedAtText(new Date(2026, 0, 5, 3, 7).getTime())).toBe('2026-01-05 03:07');
    expect(savedAtText(new Date(2026, 11, 31, 23, 59).getTime())).toBe('2026-12-31 23:59');
  });

  it('読めない時刻は、時刻を名乗らない', () => {
    expect(savedAtText(Number.NaN)).toBe('時刻不明');
    expect(savedAtText(Number.POSITIVE_INFINITY)).toBe('時刻不明');
  });
});

describe('前の保存を消すときの文', () => {
  const AT = new Date(2026, 0, 5, 3, 7).getTime();

  it('消す前に確かめる文: いつの保存か・元に戻せないこと・いまの計画と欄は変わらないことを言う', () => {
    expect(removeEarlierConfirm(AT)).toBe('2026-01-05 03:07 に保存した計画を消します。元に戻せません。いま保存されている計画と、欄の数字は変わりません。よろしいですか？');
    expect(removeEarlierConfirm(Number.NaN)).toBe('時刻不明 に保存した計画を消します。元に戻せません。いま保存されている計画と、欄の数字は変わりません。よろしいですか？');
  });

  it('消そうとした後の文: 答えごとに言い分け、やめたときは何も言わない', () => {
    expect(removeEarlierNote('removed', AT)).toBe('2026-01-05 03:07 に保存した計画を消しました。いま保存されている計画は変わっていません。');
    expect(removeEarlierNote('latest', AT)).toBe('消していません。2026-01-05 03:07 に保存した計画は、いま保存されている計画になっていました (いま保存されている計画は、ここからは消せません)。');
    expect(removeEarlierNote('gone', AT)).toBe('消していません。2026-01-05 03:07 に保存した計画は、別の画面で既に消されていました。');
    expect(removeEarlierNote('unreadable', AT)).toBe(
      '保存した計画を読めなかったため、処理を中止しました（どれが、いま保存されている計画かを確かめられません）。画面を開き直してから、もう一度お試しください。',
    );
    expect(removeEarlierNote('declined', AT)).toBeNull();
  });
});

describe('前の保存を全部消すときの文', () => {
  it('消す前に確かめる文: 件数・元に戻せないこと・いまの計画と欄は変わらないことを言う', () => {
    expect(removeAllEarlierConfirm(3)).toBe('前に保存した計画を、3 件すべて消します。元に戻せません。いま保存されている計画と、欄の数字は変わりません。よろしいですか？');
  });

  it('消そうとした後の文: 消した件数を言い、消さなかった分が在ればそれも言う。やめたときは何も言わない', () => {
    expect(removeAllEarlierNote({ status: 'removed', removed: 3, asked: 3 })).toBe('前に保存した計画を 3 件消しました。いま保存されている計画は変わっていません。');
    expect(removeAllEarlierNote({ status: 'removed', removed: 2, asked: 3 })).toBe(
      '前に保存した計画を 2 件消しました (1 件は、別の画面で既に消されていたか、いま保存されている計画になっていたので、消していません)。いま保存されている計画は変わっていません。',
    );
    expect(removeAllEarlierNote({ status: 'removed', removed: 0, asked: 2 })).toBe(
      '前に保存した計画を 0 件消しました (2 件は、別の画面で既に消されていたか、いま保存されている計画になっていたので、消していません)。いま保存されている計画は変わっていません。',
    );
    expect(removeAllEarlierNote({ status: 'none' })).toBe('消していません。前に保存した計画は、もうありません。');
    expect(removeAllEarlierNote({ status: 'unreadable' })).toBe(removeEarlierNote('unreadable', 0));
    expect(removeAllEarlierNote({ status: 'declined' })).toBeNull();
  });

  it('★ 古い物だけを消すときは、いつまでに保存した物かを、どの文でも言う', () => {
    const AT = new Date(2026, 11, 31, 9, 5).getTime();
    const at = savedAtText(AT);
    expect(removeAllEarlierConfirm(2, AT)).toBe(`${at} までに保存した前の計画を、2 件すべて消します。元に戻せません。いま保存されている計画と、欄の数字は変わりません。よろしいですか？`);
    expect(removeAllEarlierNote({ status: 'removed', removed: 2, asked: 2 }, AT)).toBe(`${at} までに保存した前の計画を 2 件消しました。いま保存されている計画は変わっていません。`);
    expect(removeAllEarlierNote({ status: 'none' }, AT)).toBe(`消していません。${at} までに保存した前の計画は、もうありません。`);
  });

  it('選んだ保存と、それより古い保存を数える (同じ時刻は数え、いま保存されている計画は数えない)', () => {
    const plans = many(5);
    expect(plans.map((s) => countUpTo(plans, s.at))).toEqual([4, 4, 3, 2, 1]);
    expect(countUpTo(plans, 0)).toBe(0);
    expect(countUpTo([], 1000)).toBe(0);
  });
});

describe('planChanges —— 変えた欄', () => {
  it('同じ計画なら 1 行も無い', () => {
    expect(planChanges(FUND_PLAN_EXAMPLE, { ...FUND_PLAN_EXAMPLE }, LABELS)).toEqual([]);
  });

  it('違う欄だけを、画面の欄の順 (目標 → 開業の月 → 数の欄 → 選ぶ欄) で、画面の呼び名で並べる', () => {
    const after: FundPlan = {
      ...FUND_PLAN_EXAMPLE, goalYear: '2', goalKind: 'profit', goal: 1200, start: '2027-04', own: 1500, labor2: 610.5, corpTaxPct: 30, growth: 'flat', tax2: 'exempt', deemed: '90',
    };
    expect(planChanges(FUND_PLAN_EXAMPLE, after, LABELS)).toEqual([
      { key: 'goalYear', label: '欄:goalYear', before: '3年目', after: '2年目' },
      { key: 'goalKind', label: '欄:goalKind', before: '3年目の終わりの現金', after: '2年目の利益 (税金を引いた後)' },
      { key: 'goal', label: '欄:goal', before: '決めていない', after: '1,200' },
      { key: 'start', label: '欄:start', before: '決めていない', after: '2027年4月' },
      { key: 'own', label: '欄:own', before: '500', after: '1,500' },
      { key: 'corpTaxPct', label: '欄:corpTaxPct', before: '25', after: '30' },
      { key: 'labor2', label: '欄:labor2', before: '600', after: '610.5' },
      { key: 'growth', label: '欄:growth', before: '毎月すこしずつ増える', after: '毎月おなじ' },
      { key: 'deemed', label: '欄:deemed', before: 'その他・飲食 60%', after: '卸売 90%' },
      { key: 'tax2', label: '欄:tax2', before: '本則課税', after: '免税 (納めない)' },
    ]);
  });

  it('目標にする数字は、選び方が違うときだけ出し、「その年」をその計画の目標の年で言う', () => {
    // 年だけを変えた: 年の行だけ (数字の選び方は同じなので、出さない)。
    expect(planChanges(FUND_PLAN_EXAMPLE, { ...FUND_PLAN_EXAMPLE, goalYear: '1' }, LABELS)).toEqual([
      { key: 'goalYear', label: '欄:goalYear', before: '3年目', after: '1年目' },
    ]);
    // 数字だけを変えた: 年の行は無いが、どの年の数字かを言う。
    const y1: FundPlan = { ...FUND_PLAN_EXAMPLE, goalYear: '1' };
    expect(planChanges(y1, { ...y1, goalKind: 'profit' }, LABELS)).toEqual([
      { key: 'goalKind', label: '欄:goalKind', before: '1年目の終わりの現金', after: '1年目の利益 (税金を引いた後)' },
    ]);
    expect(planChanges({ ...FUND_PLAN_EXAMPLE, goalKind: 'profit' }, FUND_PLAN_EXAMPLE, LABELS)).toEqual([
      { key: 'goalKind', label: '欄:goalKind', before: '3年目の利益 (税金を引いた後)', after: '3年目の終わりの現金' },
    ]);
    // 知らない年は 3 年目・並びに無い選び方は、そのままの字。
    expect(planChanges({ ...FUND_PLAN_EXAMPLE, goalYear: 'x' }, { ...FUND_PLAN_EXAMPLE, goalYear: 'x', goalKind: 'zzz' }, LABELS)).toEqual([
      { key: 'goalKind', label: '欄:goalKind', before: '3年目の終わりの現金', after: 'zzz' },
    ]);
  });

  it('もう 1 つの目標の額の差も、目標の額の次に言う', () => {
    expect(planChanges({ ...FUND_PLAN_EXAMPLE, goal: 800 }, { ...FUND_PLAN_EXAMPLE, goal: 900, goalOther: 1200 }, LABELS)).toEqual([
      { key: 'goal', label: '欄:goal', before: '800', after: '900' },
      { key: 'goalOther', label: '欄:goalOther', before: '決めていない', after: '1,200' },
    ]);
  });

  it('逆向きに比べると、前と今が入れ替わる (決めていた目標と開業の月を外した)', () => {
    const before: FundPlan = { ...FUND_PLAN_EXAMPLE, goal: 800, start: '2026-12' };
    expect(planChanges(before, FUND_PLAN_EXAMPLE, LABELS)).toEqual([
      { key: 'goal', label: '欄:goal', before: '800', after: '決めていない' },
      { key: 'start', label: '欄:start', before: '2026年12月', after: '決めていない' },
    ]);
  });

  it('並びに無い選び方は、そのままの字で出す', () => {
    const odd = { ...FUND_PLAN_EXAMPLE, costRate: 'zzz' } as FundPlan;
    expect(planChanges(FUND_PLAN_EXAMPLE, odd, LABELS)).toEqual([{ key: 'costRate', label: '欄:costRate', before: '食品 (軽減税率)', after: 'zzz' }]);
  });

  it('数の欄は、どの鍵も 1 行ずつ拾う', () => {
    const after = { ...FUND_PLAN_EXAMPLE, ...Object.fromEntries(FUND_PLAN_NUMBER_KEYS.map((k) => [k, FUND_PLAN_EXAMPLE[k] + 1])) } as FundPlan;
    expect(planChanges(FUND_PLAN_EXAMPLE, after, LABELS).map((c) => c.key)).toEqual(FUND_PLAN_NUMBER_KEYS);
  });
});

describe('outcomeRows —— 結果の数字', () => {
  const result = (cash: readonly number[], lowest: number, profit3: number, short: number): FundPlanResult =>
    ({
      years: cash.map((c, k) => ({ cash: c, afterTax: k === 2 ? profit3 : 9999 })),
      lowest: { t: 1, balance: lowest },
      shortMonths: short,
    }) as unknown as FundPlanResult;

  it('年ごとの現金・いちばん少ないとき・3 年目の利益・足りない月の数を、前 → 今 → 差で並べる', () => {
    const rows = outcomeRows(result([384, 477, 553], 351, 120, 2), result([400, 477, 1553.4], -30.6, 80, 0));
    expect(rows).toEqual([
      { key: 'cash1', label: '1年目の終わりの現金', unit: '万円', before: '384', after: '400', diff: '+16' },
      { key: 'cash2', label: '2年目の終わりの現金', unit: '万円', before: '477', after: '477', diff: '変わらず' },
      { key: 'cash3', label: '3年目の終わりの現金', unit: '万円', before: '553', after: '1,553', diff: '+1,000' },
      { key: 'lowest', label: 'いちばん少ないときの現金', unit: '万円', before: '351', after: '△31', diff: '△382' },
      { key: 'profit3', label: '3年目の利益 (税金を引いた後)', unit: '万円', before: '120', after: '80', diff: '△40' },
      { key: 'short', label: '現金が足りない月の数', unit: 'か月', before: '2', after: '0', diff: '△2' },
    ]);
  });

  it('差は、表に出した (丸めた) 数字どうしで数える', () => {
    const [c1, c2] = outcomeRows(result([100.4, 100.4, 0], 0, 0, 0), result([100.6, 100.45, 0], 0, 0, 0));
    expect([c1!.before, c1!.after, c1!.diff]).toEqual(['100', '101', '+1']);
    expect([c2!.before, c2!.after, c2!.diff]).toEqual(['100', '100', '変わらず']);
  });
});
