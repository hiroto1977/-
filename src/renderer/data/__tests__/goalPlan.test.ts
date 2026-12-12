/**
 * 粗利の目標の「開業前の見込み」(2026-12-11) —— 保存値の選別・入力欄から組む・水耕栽培の試算から組む。
 */
import { describe, expect, it } from 'vitest';
import { rereadModule } from '../../../shared/__tests__/rereadModule';
import { grossProfitGoalProgress, type GoalActualRow, type GoalPlanRatios } from '../../../shared/grossProfitGoal';
import {
  EMPTY_GOAL_PLAN,
  GOAL_MARGIN_SPEC,
  GOAL_MONTHLY_GROSS_SPEC,
  GOAL_UNIT_PRICE_SPEC,
  HYDROPONICS_BASIS_LABEL,
  HYDROPONICS_COST_BASES,
  HYDROPONICS_INDUSTRY,
  MAX_GOAL_INDUSTRY_CHARS,
  MAX_GOAL_PLAN_YEN,
  goalPlanForm,
  goalPlanFromForm,
  countsArePlants,
  goalCountUnit,
  goalPlanFromHydroponics,
  hydroponicsCapacityFrom,
  hydroponicsCapacityGap,
  hydroponicsCapacityLine,
  hydroponicsCapacityText,
  hydroponicsMonthlyGross,
  goalPlanRatios,
  industryRefusal,
  isEmptyGoalPlan,
  sanitizeGoalPlan,
  type GoalPlan,
  type GoalPlanForm,
} from '../goalPlan';

const FULL: GoalPlan = { industry: '水耕栽培', marginPct: 40, unitPrice: 5_000, monthlyGross: 8_000_000 };
const form = (patch: Partial<GoalPlanForm> = {}): GoalPlanForm => ({ industry: '', marginPct: '', unitPrice: '', monthlyGross: '', ...patch });

describe('保存値の選別', () => {
  it('正しい値はそのまま・業種は前後の空白を落とす', () => {
    expect(sanitizeGoalPlan(FULL)).toEqual(FULL);
    expect(sanitizeGoalPlan({ ...FULL, industry: '  水耕栽培 ' }).industry).toBe('水耕栽培');
  });

  it('物でない保存値 (null・配列・文字列・数) は空の見込み', () => {
    for (const raw of [null, undefined, [FULL], 'x', 42]) expect(sanitizeGoalPlan(raw)).toEqual(EMPTY_GOAL_PLAN);
  });

  it('読めない欄だけ「入れていない」へ倒し、行ごとは捨てない', () => {
    expect(sanitizeGoalPlan({ ...FULL, marginPct: '40' })).toEqual({ ...FULL, marginPct: null });
    expect(sanitizeGoalPlan({ ...FULL, unitPrice: Number.NaN })).toEqual({ ...FULL, unitPrice: null });
    expect(sanitizeGoalPlan({ ...FULL, monthlyGross: Number.POSITIVE_INFINITY })).toEqual({ ...FULL, monthlyGross: null });
    expect(sanitizeGoalPlan({ ...FULL, industry: 42 })).toEqual({ ...FULL, industry: null });
  });

  it('境目: 粗利率は 0 を断り 100 まで・円は 0 を断り上限まで・業種は空と上限超えを断る', () => {
    expect(sanitizeGoalPlan({ marginPct: 0 }).marginPct).toBeNull();
    expect(sanitizeGoalPlan({ marginPct: -5 }).marginPct).toBeNull();
    expect(sanitizeGoalPlan({ marginPct: 100 }).marginPct).toBe(100);
    expect(sanitizeGoalPlan({ marginPct: 100.1 }).marginPct).toBeNull();
    expect(sanitizeGoalPlan({ unitPrice: 0 }).unitPrice).toBeNull();
    expect(sanitizeGoalPlan({ unitPrice: MAX_GOAL_PLAN_YEN }).unitPrice).toBe(MAX_GOAL_PLAN_YEN);
    expect(sanitizeGoalPlan({ unitPrice: MAX_GOAL_PLAN_YEN * 2 }).unitPrice).toBeNull();
    expect(sanitizeGoalPlan({ monthlyGross: 0.5 }).monthlyGross).toBe(0.5);
    expect(sanitizeGoalPlan({ industry: '   ' }).industry).toBeNull();
    expect(sanitizeGoalPlan({ industry: 'あ'.repeat(MAX_GOAL_INDUSTRY_CHARS) }).industry).toBe('あ'.repeat(MAX_GOAL_INDUSTRY_CHARS));
    expect(sanitizeGoalPlan({ industry: 'あ'.repeat(MAX_GOAL_INDUSTRY_CHARS + 1) }).industry).toBeNull();
    // 文字で数える (絵文字 1 字は 2 コード単位)。
    expect(sanitizeGoalPlan({ industry: '🌱'.repeat(MAX_GOAL_INDUSTRY_CHARS) }).industry).toBe('🌱'.repeat(MAX_GOAL_INDUSTRY_CHARS));
  });
});

describe('空かどうか・計算へ渡す形・入力欄の文字列', () => {
  it('どれか 1 つでも入っていれば空ではない', () => {
    expect(isEmptyGoalPlan(EMPTY_GOAL_PLAN)).toBe(true);
    for (const key of ['industry', 'marginPct', 'unitPrice', 'monthlyGross'] as const) {
      expect(isEmptyGoalPlan({ ...EMPTY_GOAL_PLAN, [key]: FULL[key] })).toBe(false);
    }
  });

  it('粗利率は 0〜1 へ・他はそのまま・業種は計算へ渡さない', () => {
    expect(goalPlanRatios(FULL)).toEqual({ marginRatio: 0.4, unitPrice: 5_000, monthlyGross: 8_000_000 });
    expect(goalPlanRatios(EMPTY_GOAL_PLAN)).toEqual({ marginRatio: null, unitPrice: null, monthlyGross: null });
  });

  it('入力欄の文字列: 入れていない欄は空欄', () => {
    expect(goalPlanForm(FULL)).toEqual({ industry: '水耕栽培', marginPct: '40', unitPrice: '5000', monthlyGross: '8000000' });
    expect(goalPlanForm(EMPTY_GOAL_PLAN)).toEqual(form());
  });
});

describe('入力欄から組む', () => {
  it('全部空欄は空の見込み (どれも任意)', () => {
    expect(goalPlanFromForm(form())).toEqual({ plan: EMPTY_GOAL_PLAN });
  });

  it('全角・桁区切り・% も読み、業種の空白は落とす', () => {
    expect(goalPlanFromForm(form({ industry: ' 水耕栽培 ', marginPct: '４０%', unitPrice: '5,000', monthlyGross: '8,000,000' }))).toEqual({
      plan: FULL,
    });
  });

  it('⛔ の欄が在れば保存しない (理由は欄の名前つき・在る分だけ)', () => {
    const r = goalPlanFromForm(form({ marginPct: '0', unitPrice: '5千円', monthlyGross: '-1' }));
    expect('refusals' in r && r.refusals).toEqual([
      `${GOAL_MARGIN_SPEC.label}: 0 % では計算できません。直すまで保存できません。`,
      `${GOAL_UNIT_PRICE_SPEC.label}: 「5千円」は単位付きのため読み取れません。直すまで保存できません。単位を付けず 円 の数値だけを入力してください。`,
      `${GOAL_MONTHLY_GROSS_SPEC.label}: マイナスの値（-1）は指定できません。直すまで保存できません。`,
    ]);
  });

  it('粗利率は 100 % まで・業種は上限まで (超えると断る)', () => {
    expect('refusals' in goalPlanFromForm(form({ marginPct: '100' }))).toBe(false);
    expect(goalPlanFromForm(form({ marginPct: '101' }))).toEqual({
      refusals: [`${GOAL_MARGIN_SPEC.label}: 100 % 以下で入力してください（現在 101）。直すまで保存できません。`],
    });
    const long = 'あ'.repeat(MAX_GOAL_INDUSTRY_CHARS + 1);
    expect(industryRefusal(long)).toBe(`業種は ${MAX_GOAL_INDUSTRY_CHARS} 文字までです。保存できません。`);
    expect(industryRefusal(` ${'あ'.repeat(MAX_GOAL_INDUSTRY_CHARS)} `)).toBeNull();
    expect(goalPlanFromForm(form({ industry: long }))).toEqual({ refusals: [`業種は ${MAX_GOAL_INDUSTRY_CHARS} 文字までです。保存できません。`] });
  });

  it('⚠ (桁の問い) だけなら保存する —— 断るのは ⛔ だけ', () => {
    expect(goalPlanFromForm(form({ unitPrice: String(MAX_GOAL_PLAN_YEN) }))).toEqual({ plan: { ...EMPTY_GOAL_PLAN, unitPrice: MAX_GOAL_PLAN_YEN } });
  });
});

describe('水耕栽培の試算から組む (売上原価の数え方は利用者が選ぶ)', () => {
  // 経営サマリーの試算 (月商 13,271,713 円・営業利益 7,867,586 円・限界利益率 88.7%) に近い数字。
  const HYDRO = { unitPriceYen: 150, shippedPlantsPerMonth: 88_478, revenue: 13_271_713, cogs: 1_500_000, operatingProfit: 7_867_586 };

  it('★ 費用を全部、売上原価に: 粗利は試算の営業利益 (慎重な側)', () => {
    expect(goalPlanFromHydroponics(HYDRO, 'all-costs')).toEqual({
      industry: HYDROPONICS_INDUSTRY,
      marginPct: 59.3,
      unitPrice: 150,
      monthlyGross: 7_867_586,
    });
  });

  it('★ 売上原価は種・培養液・包装だけ: 粗利は月商 − その 3 つ (試算の分け方どおり)', () => {
    expect(goalPlanFromHydroponics(HYDRO, 'materials-only')).toEqual({
      industry: HYDROPONICS_INDUSTRY,
      marginPct: 88.7,
      unitPrice: 150,
      monthlyGross: 11_771_713,
    });
  });

  it('画面に並べる 2 つの月の粗利は、取り込む値と同じ・慎重な側が先', () => {
    expect(HYDROPONICS_COST_BASES).toEqual(['all-costs', 'materials-only']);
    for (const basis of HYDROPONICS_COST_BASES) {
      expect(hydroponicsMonthlyGross(HYDRO, basis)).toBe(goalPlanFromHydroponics(HYDRO, basis).monthlyGross);
    }
    expect(HYDROPONICS_BASIS_LABEL).toEqual({ 'all-costs': '費用を全部、売上原価に', 'materials-only': '売上原価は種・培養液・包装だけ' });
  });

  it('赤字・月商 0 の試算からは粗利率と月の粗利を取り込まない (欄は空のまま)', () => {
    expect(goalPlanFromHydroponics({ ...HYDRO, operatingProfit: -1_000 }, 'all-costs')).toEqual({
      industry: HYDROPONICS_INDUSTRY,
      marginPct: null,
      unitPrice: 150,
      monthlyGross: null,
    });
    expect(goalPlanFromHydroponics({ ...HYDRO, cogs: 20_000_000 }, 'materials-only').monthlyGross).toBeNull();
    expect(goalPlanFromHydroponics({ unitPriceYen: 0, shippedPlantsPerMonth: 0, revenue: 0, cogs: 0, operatingProfit: 0 }, 'materials-only')).toEqual({
      industry: HYDROPONICS_INDUSTRY,
      marginPct: null,
      unitPrice: null,
      monthlyGross: null,
    });
  });

  it('境目: 粗利率がちょうど 0、または丸めて 0 になるなら粗利率は取り込まない', () => {
    expect(goalPlanFromHydroponics({ ...HYDRO, revenue: 10_000, operatingProfit: 0 }, 'all-costs').marginPct).toBeNull();
    // 丸めると 0 になる率も取り込まない (欄に「0」を入れると保存できないため)・0.05% は 0.1 に丸める。
    expect(goalPlanFromHydroponics({ ...HYDRO, revenue: 10_000, operatingProfit: 4 }, 'all-costs').marginPct).toBeNull();
    expect(goalPlanFromHydroponics({ ...HYDRO, revenue: 10_000, operatingProfit: 5 }, 'all-costs').marginPct).toBe(0.1);
  });

  it('取り込んだ見込みは、そのまま保存値の選別を通る (入力欄へ入れて保存しても同じ)', () => {
    for (const basis of HYDROPONICS_COST_BASES) {
      const p = goalPlanFromHydroponics(HYDRO, basis);
      expect(sanitizeGoalPlan(p)).toEqual(p);
      expect(goalPlanFromForm(goalPlanForm(p))).toEqual({ plan: p });
    }
  });
});

describe('件数を出荷株数として読み、試算の出荷能力と比べる', () => {
  const CAP = { unitPriceYen: 150, shippedPlantsPerMonth: 88_478 };
  const progress = (plan: GoalPlanRatios, rows: readonly GoalActualRow[] = [], aov: number | null = null) => {
    const g = grossProfitGoalProgress(rows, '2026-12-11', aov, undefined, plan);
    if (g === null) throw new Error('進み具合が null');
    return g;
  };

  it('★ 単価が見込みで試算の 1 株の値段と同じなら株・出荷能力と比べる (慎重な見方の試算: 足りない)', () => {
    const g = progress({ marginRatio: 0.593, unitPrice: 150, monthlyGross: 7_867_586 });
    expect(g.requiredOrdersPerMonth).toBe(93_686);
    expect(countsArePlants(g, CAP)).toBe(true);
    expect(goalCountUnit(g, CAP)).toBe('株');
    expect(hydroponicsCapacityLine(g, CAP)).toBe(
      '試算の出荷は月 88,478 株 —— 要る 93,686 株に 5,208 株足りません (設備を増やすか、単価か粗利率を上げる必要があります)。',
    );
  });

  it('境目: 出荷がちょうど要る株数なら届く (余裕 0 株)', () => {
    const g = progress({ marginRatio: 0.593, unitPrice: 150, monthlyGross: null });
    const need = g.requiredOrdersPerMonth ?? Number.NaN;
    expect(hydroponicsCapacityLine(g, { ...CAP, shippedPlantsPerMonth: need })).toBe(
      `試算の出荷は月 ${need.toLocaleString('ja-JP')} 株 —— 要る ${need.toLocaleString('ja-JP')} 株に届きます (月 0 株の余裕)。`,
    );
    expect(hydroponicsCapacityLine(g, { ...CAP, shippedPlantsPerMonth: need - 1 })).toContain('1 株足りません');
  });

  it('対照: 単価が試算と違う・試算が無い・件数が出ないなら「件」で、比べない', () => {
    const other = progress({ marginRatio: 0.593, unitPrice: 200, monthlyGross: null });
    expect([countsArePlants(other, CAP), goalCountUnit(other, CAP), hydroponicsCapacityLine(other, CAP)]).toEqual([false, '件', null]);
    const g = progress({ marginRatio: 0.593, unitPrice: 150, monthlyGross: null });
    expect([countsArePlants(g, null), goalCountUnit(g, null), hydroponicsCapacityLine(g, null)]).toEqual([false, '件', null]);
    const noMargin = progress({ marginRatio: null, unitPrice: 150, monthlyGross: null });
    expect(noMargin.requiredOrdersPerMonth).toBeNull();
    expect(countsArePlants(noMargin, CAP)).toBe(true);
    expect(hydroponicsCapacityLine(noMargin, CAP)).toBeNull();
  });

  it('組と文: 経営サマリーの 1 文と「今やること」は同じ組から同じ文を組む', () => {
    const g = progress({ marginRatio: 0.593, unitPrice: 150, monthlyGross: null });
    const gap = hydroponicsCapacityGap(g, CAP);
    expect(gap).toEqual({ need: 93_686, cap: 88_478 });
    expect(hydroponicsCapacityText(gap!)).toBe(hydroponicsCapacityLine(g, CAP));
    expect(hydroponicsCapacityGap(g, null)).toBeNull();
    expect(hydroponicsCapacityGap(progress({ marginRatio: null, unitPrice: 150, monthlyGross: null }), CAP)).toBeNull();
  });

  it('保存した設定と試算から出荷能力を組む (どちらかが無ければ null)', () => {
    expect(hydroponicsCapacityFrom({ unitPriceYen: 150 }, { shippedPlantsPerMonth: 88_478 })).toEqual(CAP);
    expect(hydroponicsCapacityFrom(null, { shippedPlantsPerMonth: 88_478 })).toBeNull();
    expect(hydroponicsCapacityFrom({ unitPriceYen: 150 }, null)).toBeNull();
  });

  it('対照: 実績の平均受注単価で割った件数は注文の数 —— 単価が同じ値でも株と読まない', () => {
    const g = progress({ marginRatio: 0.593, unitPrice: 150, monthlyGross: null }, [], 150);
    expect(g.unitPriceSource).toBe('actual');
    expect([countsArePlants(g, CAP), goalCountUnit(g, CAP), hydroponicsCapacityLine(g, CAP)]).toEqual([false, '件', null]);
  });
});

describe('★ 読み直しても同じ答え (直下の値をすべて主張する)', () => {
  it('欄の宣言・文・上限は記録した値のまま', async () => {
    const m = await rereadModule<typeof import('../goalPlan')>(import.meta.url, '../goalPlan');
    const values = Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v !== 'function'));
    expect(values).toEqual({
      EMPTY_GOAL_PLAN: { industry: null, marginPct: null, unitPrice: null, monthlyGross: null },
      MAX_GOAL_INDUSTRY_CHARS: 40,
      MAX_GOAL_PLAN_YEN: 1e13,
      GOAL_MARGIN_SPEC: { label: '見込みの粗利率 (%)', kind: 'percent', allowEmpty: true, allowZero: false, absent: 'null', refusedBy: 'save', min: 0, max: 100 },
      GOAL_UNIT_PRICE_SPEC: { label: '見込みの単価 (円・1 件あたりの売上)', kind: 'money', allowEmpty: true, allowZero: false, absent: 'null', refusedBy: 'save', max: 1e13 },
      GOAL_MONTHLY_GROSS_SPEC: { label: '見込みの月の粗利 (円)', kind: 'money', allowEmpty: true, allowZero: false, absent: 'null', refusedBy: 'save', max: 1e13 },
      GOAL_PLAN_NOTE:
        'まだ実績が無い間は、ここに入れた見込みで「月あたりに要る売上高・件数」を逆算します。実績が入ると、実績を使います。'
        + 'どの欄も任意で、後から入れられます。業種はメモで、計算には使いません。',
      GOAL_PERIOD_NOTE: '期間 (開始の年・月と、何か月か) と目標額は、設定の数値パラメータで変えられます。',
      HYDROPONICS_BASIS_LABEL: { 'all-costs': '費用を全部、売上原価に', 'materials-only': '売上原価は種・培養液・包装だけ' },
      HYDROPONICS_COST_BASES: ['all-costs', 'materials-only'],
      HYDROPONICS_IMPORT_NOTE:
        '水耕栽培の試算から取り込むと、単価は 1 株の販売単価になります。粗利は売上原価に何を入れるかで変わります —— '
        + '「費用を全部」は人件費・電気代・家賃・減価償却も製造の費用とみなす慎重な見方 (粗利 = 試算の営業利益)、'
        + '「種・培養液・包装だけ」は試算の分け方どおりです。どちらで数えるかは、決算で売上原価をどう分けるかに合わせてください。',
      HYDROPONICS_INDUSTRY: '水耕栽培 (植物工場)',
    });
    expect(Object.isFrozen(m.EMPTY_GOAL_PLAN)).toBe(true);
  });
});
