/**
 * **書く側が実際に書く物は、復元の形の検査 (`collectionShapes.ts`) を必ず通る** —— 対照。
 *
 * 台帳の判定が厳し過ぎると、正しいバックアップの復元でレコードが黙って消える (= 別の事故)。
 * だから collection ごとに、アプリ自身の書き手 (parseX / 画面が組む literal / 既定値) で作った
 * 中身を **JSON で往復させてから** (NaN → null、undefined の欄は消える) 判定に通す。
 *
 * ## 母集団の照合 (2026-09-24 · パス 439)
 *
 * 隣の `collectionShapes.test.ts` は **`SAMPLES` が `COLLECTION_SHAPES` と両方向に揃うこと**を
 * 機械で留めている。ところが**その標本は手書きのリテラル**で、形を書いた人が同じファイルに書く
 * ので**構造上一致する**。食い違いうるのは**アプリの実物の書き手**のほう —— つまり
 * **機械が載っていたのは、食い違えない写しの側だった**。
 *
 * 24 個目の collection が足された日、手書きの標本は既存の門が強制するが、ここは黙る。
 * その書き手が形の拒む物を出していれば、利用者自身の記録が**復元で落ちる** ——
 * `collectionShapes.ts` 自身が「落とし過ぎは復元の欠落 = 別の事故になる」と書いている当のことである。
 *
 * だから**綴りではなく振る舞いで数える** —— 照合したことを `roundTrips()` が記録し、
 * 最後の `it` が `COLLECTION_SHAPES` の鍵と**両方向**に突き合わせる。検査ファイルを綴りで
 * 走査する形にすると、書き方を変えた日に黙る (パス 334 / 412 / 418 の家系)。
 */
import { describe, expect, it } from 'vitest';
import { COLLECTION_SHAPES, hasCollectionShape } from '../collectionShapes';
import { parseSalesEntry } from '../sales';
import { parseKpiActual } from '../kpiActuals';
import { parseCycle, parseGoal } from '../kpiImprovementStore';
import { parseBalanceSheet } from '../balanceSheet';
import { parseMember } from '../members';
import { parseBusinessUnit } from '../businessUnits';
import { parseSubmissionProfile, EMPTY_PROFILE } from '../bankSubmission';
import { parseBankFormat } from '../../../shared/bankFormat';
import { parseShigyoContact, parseShigyoConsultation, parseShigyoDocument } from '../shigyoDirectory';
import { parseHoldingEntry, parsePropertyEntry } from '../investments';
import { parseManualMetric } from '../manualData';
import { parseCustomMetric } from '../overviewOverrides';
import { parseHighlightSettings } from '../highlightSettings';
import { HYDROPONICS_DEFAULTS } from '../hydroponicsSetup';
import { DEFAULT_CROP_LIST } from '../../../shared/hydroponicCrops';
import { BEE_PLAN_DEFAULTS, CHOCO_PLAN_DEFAULTS, FISH_PLAN_DEFAULTS } from '../farmSetup';
import { FUND_PLAN_EXAMPLE, fundPlanForm, fundPlanOf } from '../fundPlan';
import { fundCycleForm, fundCycleOf } from '../fundCycle';
import { DEFAULT_INVESTMENTS, DEFAULT_SIDE_PRODUCTS, INVESTMENT_SPEC, SIDE_PRODUCT_SPEC } from '../../../shared/craftChocolate';
import { BEE_PRODUCT_SPEC, DEFAULT_BEE_PRODUCTS } from '../../../shared/beekeeping';
import { DEFAULT_FISH_SPECIES, FISH_SPECIES_SPEC } from '../../../shared/aquaculture';
import { addFarmItem } from '../../../shared/farmProductList';
import { parseBatch, parseControlRecord, parseReading } from '../hydroponicsLog';
import { executeFreeConnector } from '../connectorExecution';
import { FREE_CONNECTOR_REGISTRY } from '../../../shared/connectors/freeConnectors';
import { addCheckIn, answerQuestion, emptyMentorSession, setRelation } from '../../../shared/mentor';
import { parseAssignment } from '../../../shared/workAssignment';
import { parseA8netReward } from '../a8netRewards';
import { parseUnmannedStore, parseVendingMachine } from '../vendingBusiness';
import { parseWatchWeek } from '../watchWeekly';
import { claimCaseFromTriage } from '../claimCases';
import { agentMemoryRecord } from '../agentMemory';
import { parseFoodPermit, parseFoodPurchase, parseFoodRecipe, parseHygieneLog } from '../foodBusiness';
import { parseCheckItem, parseCheckLog } from '../dailyChecks';
import { parseProject, parseProjectCost, parseProjectIssue, parseProjectTask } from '../projects';
import { parseResume } from '../resume';
import { triageClaim } from '../../../shared/claimShield';

/** IndexedDB / バックアップと同じ往復 (structured clone は NaN を残すが、バックアップ JSON は null にする)。 */
const viaJson = (v: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(v)) as Record<string, unknown>;
/**
 * 照合しつつ**どの collection を実際に通したか**を記録する。
 *
 * 記録を綴りの走査ではなく実行で採るのは、`for (const c of [...])` のような形でも
 * 数えられるようにするため (走査だと書き方に依る)。
 */
const CHECKED = new Set<string>();
function roundTrips(collection: string, value: unknown, label?: string): void {
  CHECKED.add(collection);
  expect(hasCollectionShape(collection, viaJson(value)), label ?? collection).toBe(true);
}

const okOf = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
};

describe('書く側の出力 → collectionShapes (往復)', () => {
  it('sales-entries: parseSalesEntry (note あり / 無し)', () => {
    roundTrips('sales-entries', parseSalesEntry({ date: '2026-04-01', channel: 'amazon', amount: '1000', orders: '2', note: 'x' }));
    roundTrips('sales-entries', parseSalesEntry({ date: '2026-04-01', channel: 'shopify', amount: 1000, orders: 1 }));
  });

  it('kpi-actuals / kpi-budgets: parseKpiActual (laborCost あり / 無し)', () => {
    const withLabor = viaJson(parseKpiActual({ period: '2026-04', unit: '全社', revenue: '1000', cogs: '100', advertising: '10', sga: '50', depreciation: '5', laborCost: '30' }));
    const without = viaJson(parseKpiActual({ period: '2026-04', unit: 'EC', revenue: 1000, cogs: 100, advertising: 10, sga: 50, depreciation: 5 }));
    for (const c of ['kpi-actuals', 'kpi-budgets']) {
      roundTrips(c, withLabor, c);
      roundTrips(c, without, c);
    }
  });

  it('kpi-improvement-cycles: parseGoal / parseCycle (目標 / 打ち手の記録)', () => {
    roundTrips('kpi-improvement-cycles', parseGoal({ targetMarginPct: '20' }), 'goal');
    roundTrips(
      'kpi-improvement-cycles',
      parseCycle({ leverId: 'sga', expectedGainPt: 1.5, beforePeriod: '2026-04', afterPeriod: '2026-05' }),
      'cycle',
    );
  });

  it('balance-sheet: parseBalanceSheet (任意欄あり / 無し)', () => {
    const full = viaJson(parseBalanceSheet({
      asOf: '2026-03-31', currentAssets: '8', cash: '3', inventory: '1', accountsReceivable: '2', fixedAssets: '4',
      currentLiabilities: '5', accountsPayable: '1', fixedLiabilities: '3', interestBearingDebt: '2', ordinaryProfit: '-2', netIncome: '1',
    }));
    const minimal = viaJson(parseBalanceSheet({ asOf: '2026-03-31', currentAssets: 8, fixedAssets: 4, currentLiabilities: 5, fixedLiabilities: 3, netIncome: -1 }));
    roundTrips('balance-sheet', full);
    roundTrips('balance-sheet', minimal);
  });

  it('team-members: parseMember (役割 3 種)', () => {
    for (const role of ['member', 'admin', 'owner']) {
      roundTrips('team-members', parseMember({ name: '山田', email: 'y@example.com', role }), role);
    }
  });

  it('business-units: parseBusinessUnit (全部 / 名前だけ)', () => {
    roundTrips('business-units', okOf(parseBusinessUnit({ name: 'EC', category: '小売', startedOn: '2026-01', note: 'n', revenue: '100', variableCost: '10', fixedCost: '5' })).entry);
    roundTrips('business-units', okOf(parseBusinessUnit({ name: 'EC' })).entry);
  });

  it('bank-submission-settings: parseSubmissionProfile + parseBankFormat (画面が保存する組)', () => {
    const profile = okOf(parseSubmissionProfile({ companyName: '株式会社X', representative: '山田', address: '東京', fiscalYearEnd: '2026-03' })).profile;
    roundTrips('bank-submission-settings', { profile, format: parseBankFormat({}) });
    roundTrips('bank-submission-settings', { profile: EMPTY_PROFILE, format: parseBankFormat({ unit: 'thousand', negative: 'minus' }) });
  });

  it('shigyo-contacts / shigyo-consultations: parseShigyoContact / parseShigyoConsultation', () => {
    roundTrips('shigyo-contacts', parseShigyoContact({ serviceId: 'tax-accountant', name: '田中', firm: '', phone: '', email: '' }));
    roundTrips('shigyo-contacts', parseShigyoContact({ serviceId: 'tax-accountant', name: '田中' }));
    roundTrips('shigyo-contacts', parseShigyoContact({ serviceId: 'tax-accountant', name: '田中', monthlyFee: '33000', outstandingInvoice: 22000 }));
    roundTrips('shigyo-consultations', parseShigyoConsultation({ serviceId: 'tax-accountant', date: '2026-04-01', topic: '決算', status: '相談予約' }));
  });

  it('shigyo-documents: parseShigyoDocument', () => {
    roundTrips('shigyo-documents', parseShigyoDocument({ serviceId: 'tax-accountant', title: '試算表', direction: 'received', date: '2026-04-01' }));
    roundTrips('shigyo-documents', parseShigyoDocument({ serviceId: 'lawyer', title: '契約書', direction: 'sent', date: '2026-04-02' }));
  });

  it('realestate-properties / mutualfund-holdings: parsePropertyEntry / parseHoldingEntry (任意欄あり / 無し)', () => {
    roundTrips('realestate-properties', parsePropertyEntry({ name: 'A', type: 'apartment', monthlyRent: '100000', purchasePrice: '10000000', occupied: true, monthlyExpenses: '1000', monthlyLoan: '50000' }));
    roundTrips('realestate-properties', parsePropertyEntry({ name: 'A', type: 'apartment', monthlyRent: 100000, purchasePrice: 10000000, occupied: false }));
    roundTrips('mutualfund-holdings', parseHoldingEntry({ code: '1234', name: 'F', units: '10000', navPerUnit: '12345', acquisitionCost: '10000', ytdReturnPct: '1.5' }));
    roundTrips('mutualfund-holdings', parseHoldingEntry({ name: 'F', units: 0, navPerUnit: 0, valuation: '500000' }));
    // ★ 年初来リターンを空欄で足した控えは null を書く (パス 122)。復元の形が null を落とせば、その控えごと消える。
    const blankYtd = parseHoldingEntry({ name: 'F', units: '10000', navPerUnit: '12345' });
    expect(blankYtd.ytdReturnPct).toBeNull();
    expect(blankYtd.acquisitionCost).toBeNull(); // 取得額の空欄も null (パス 123)
    roundTrips('mutualfund-holdings', blankYtd);
  });

  it('manual-metrics / manual-overrides: parseManualMetric + scope、画面の { scope, path, value }', () => {
    const metric = okOf(parseManualMetric({ label: '来店数', value: '120', unit: 'count', note: 'n', businessId: 'b1' })).entry;
    roundTrips('manual-metrics', { scope: 'sales', ...metric });
    const bare = okOf(parseManualMetric({ label: '来店数', value: '120', unit: 'count' })).entry;
    roundTrips('manual-metrics', { scope: 'sales', ...bare });
    roundTrips('manual-overrides', { scope: 'sales', path: 'summary.revenue', value: 1000 });
  });

  it('overview-overrides / overview-custom-metrics: 画面の { path, value, note } と parseCustomMetric', () => {
    roundTrips('overview-overrides', { path: 'kpi.revenue', value: 1000, note: 'n' });
    roundTrips('overview-overrides', { path: 'kpi.revenue', value: 1000 });
    roundTrips('overview-custom-metrics', okOf(parseCustomMetric({ label: 'L', value: '12', unit: 'pct', note: 'n' })).entry);
    roundTrips('overview-custom-metrics', okOf(parseCustomMetric({ label: 'L', value: '12', unit: 'yen' })).entry);
  });

  it('highlight-settings: parseHighlightSettings (既定 / 指定)', () => {
    roundTrips('highlight-settings', parseHighlightSettings({}));
    roundTrips('highlight-settings', parseHighlightSettings({ declineWarnStreak: '2', declineCriticalStreak: '4', laborShareWarnPct: '55', singleChannelWarnPct: '70' }));
  });

  it('hydroponics-setup / hydroponics-crops: 既定値と品目一覧', () => {
    roundTrips('hydroponics-setup', HYDROPONICS_DEFAULTS);
    roundTrips('hydroponics-setup', { ...HYDROPONICS_DEFAULTS, lowPotassium: true, switchDaysBeforeHarvest: 7, measuredPotassiumMgPer100g: 120, measuredSodiumMgPer100g: 10 });
    roundTrips('hydroponics-crops', { crops: DEFAULT_CROP_LIST });
  });

  it('beekeeping-* / aquaculture-*: 一覧は実物の足す口の結果・概算は置き値 (2026-11-18)', () => {
    // 一覧は**実物の書き手** (`addFarmItem` の結果) を通す —— 画面が保存するのはこの形である。
    const bees = addFarmItem(BEE_PRODUCT_SPEC, DEFAULT_BEE_PRODUCTS, { label: 'ローヤルゼリー', yieldPerHiveKg: 0.2, pricePerKgYen: 50000 });
    expect(bees.ok).toBe(true);
    roundTrips('beekeeping-products', { products: bees.ok ? bees.items : [] });
    roundTrips('beekeeping-plan', BEE_PLAN_DEFAULTS);
    const fish = addFarmItem(FISH_SPECIES_SPEC, DEFAULT_FISH_SPECIES, {
      label: 'アユ', water: 'fresh', growOutDays: 150, harvestWeightG: 80, survivalPct: 70, feedConversion: 1.5, pricePerKgYen: 3000, tempLowC: 15, tempHighC: 25,
    });
    expect(fish.ok).toBe(true);
    roundTrips('aquaculture-species', { species: fish.ok ? fish.items : [] });
    roundTrips('aquaculture-plan', FISH_PLAN_DEFAULTS);
  });

  it('craft-chocolate-*: 一覧は実物の足す口の結果・試算は置き値 (2026-12-08)', () => {
    const sides = addFarmItem(SIDE_PRODUCT_SPEC, DEFAULT_SIDE_PRODUCTS, { label: 'バニラ', unitsPerMonth: 10, pricePerUnitYen: 800, costPerUnitYen: 100 });
    expect(sides.ok).toBe(true);
    roundTrips('craft-chocolate-sides', { sides: sides.ok ? sides.items : [] });
    const inv = addFarmItem(INVESTMENT_SPEC, DEFAULT_INVESTMENTS, { label: '冷蔵ショーケース', amountYen: 400000, usefulYears: 6 });
    expect(inv.ok).toBe(true);
    roundTrips('craft-chocolate-investments', { investments: inv.ok ? inv.items : [] });
    roundTrips('craft-chocolate-plan', CHOCO_PLAN_DEFAULTS);
  });

  it('fund-plan: 入力欄 → 保存する計画 (2026-12-30)', () => {
    roundTrips('fund-plan', fundPlanOf(fundPlanForm(FUND_PLAN_EXAMPLE)));
    roundTrips('fund-plan', fundPlanOf(fundPlanForm(null)));
  });

  it('fund-plan-cycle: 入力欄 → 保存する輪の記録 (2026-12-30)', () => {
    const form = fundCycleForm({ months: [{ t: 2, sales: 90, cost: null, labor: 40, other: null, balance: 380, cause: '理由', action: '', done: false }] });
    roundTrips('fund-plan-cycle', fundCycleOf(form));
    roundTrips('fund-plan-cycle', fundCycleOf(fundCycleForm(null)));
  });

  it('hydroponics-readings / -batches / -control: 書く側の parse (パス 194)', () => {
    // 測定 —— **空欄は null (未測定)**。形の判定が null を落とせば、その控えごと消える。
    const reading = parseReading({ at: '2026-09-13', values: { ec: '1.2', ph: '' } });
    expect(reading.values.ph).toBeNull();
    roundTrips('hydroponics-readings', reading);
    roundTrips('hydroponics-readings', parseReading({ at: '2026-09-13', values: { ec: '1.2' }, batchId: 'b1', note: 'n' }));
    // ロット —— 日付の 3 欄は未定なら null。
    const batch = parseBatch({ id: 'b1', cropId: 'leaf-lettuce', sowDate: '2026-09-01', panels: '10', state: 'nursery' });
    expect(batch.transplantedDate).toBeNull();
    roundTrips('hydroponics-batches', batch);
    // 設定 —— **設備の 4 欄は未入力の null**。
    const control = parseControlRecord({});
    expect(control.tankLiters).toBeNull();
    roundTrips('hydroponics-control', control);
    roundTrips('hydroponics-control', parseControlRecord({ tankLiters: '1000', stockEcRisePerMlPerL: '0.002', alkalinityMgCaCO3PerL: '80', acidNormality: '1' }));
  });

  it('parameter-overrides: 書く側の literal', () => {
    roundTrips('parameter-overrides', { values: { 'tax.corporate.rate': 0.232 } });
    roundTrips('parameter-overrides', { values: {} });
  });

  it('mentor-sessions: 実物の書き手 (emptyMentorSession → answerQuestion → addCheckIn → setRelation) の出力', () => {
    const empty = emptyMentorSession('a@example.com');
    roundTrips('mentor-sessions', empty, 'empty');
    const answered = answerQuestion(empty, 'style', '朝に集中したい');
    const checked = addCheckIn(answered, { on: '2026-10-29', mood: 3, workload: 4, note: '締切が重なる' });
    const related = setRelation(checked, { with: 'b@example.com', trust: 2, note: '話す機会が少ない' });
    roundTrips('mentor-sessions', { ...related, shareWithTeam: true }, 'full');
  });

  it('work-assignments: 実物の書き手 (parseAssignment) の出力', () => {
    roundTrips('work-assignments', parseAssignment({ member: 'a@example.com', title: '月次決算', hoursPerWeek: '8' }), 'no-note');
    roundTrips('work-assignments', parseAssignment({ member: 'a@example.com', title: '月次決算', hoursPerWeek: '2.5', note: '締め日まで' }), 'note');
  });

  it('agent-memory: 実物の書き手 (agentMemoryRecord) の出力', () => {
    roundTrips('agent-memory', agentMemoryRecord('  朝は 9 時から作業する ', '2026-12-20'), 'trimmed');
  });

  it('claim-cases: 実物の書き手 (claimCaseFromTriage) の出力', () => {
    roundTrips('claim-cases', claimCaseFromTriage(triageClaim({ channel: 'mail', body: '注文番号 A-123 の商品がまだ届かない。返金して' }), '2026-12-08'), 'escalated');
    roundTrips('claim-cases', claimCaseFromTriage(triageClaim({ channel: 'chat', body: '担当者の言い方が失礼でした' }), '2026-12-01'), 'open');
  });

  it('food-recipes / food-hygiene-logs / food-permits: 実物の書き手の出力', () => {
    roundTrips(
      'food-recipes',
      parseFoodRecipe({ name: '鮭おにぎり', price: '200', yields: '10', ingredients: [{ name: '米', cost: '1,000', purchased: '2000', used: '1000' }] }),
      'recipe',
    );
    roundTrips('food-hygiene-logs', parseHygieneLog({ date: '2026-12-13', fridgeC: '4', freezerC: '-18', fridgeMaxC: '10', freezerMaxC: '-15', handwash: true, healthCheck: true, receiving: true, crossContamination: true, utensils: false, toilet: true, note: '異常なし' }), 'full');
    roundTrips('food-hygiene-logs', parseHygieneLog({ date: '2026-12-12', handwash: false, healthCheck: false }), 'bare');
    roundTrips('food-permits', parseFoodPermit({ name: '飲食店営業許可', expiresOn: '2031-03-31', note: '保健所' }), 'full');
    roundTrips('food-permits', parseFoodPermit({ name: '食品衛生責任者' }), 'bare');
    roundTrips('food-purchases', parseFoodPurchase({ date: '2026-12-15', item: '米', qty: '5000', unit: 'g', cost: '2,500', supplier: '米穀店', note: '新米' }), 'full');
    roundTrips('food-purchases', parseFoodPurchase({ date: '2026-12-15', item: '米', qty: '5000', cost: '2500' }), 'bare');
  });

  it('projects / project-tasks / project-costs / project-issues: 実物の書き手の出力', () => {
    roundTrips('projects', parseProject({ key: 'p1', name: '春の新商品', goal: '知ってもらう', owner: 'Aさん', start: '2026-12-30', due: '2027-03-01', status: 'active', budget: '300000' }, []), 'full');
    roundTrips('projects', parseProject({ key: 'p1', name: '春の新商品', status: 'planning' }, []), 'bare');
    roundTrips(
      'project-tasks',
      parseProjectTask({ key: 't1', project: 'p1', title: '試しに作る', assignee: 'Aさん', start: '2026-12-30', due: '2027-01-10', status: 'done', progress: '50', level: 'high', milestone: true, after: 't0', hours: '3', doneOn: '2027-01-09', note: '2 回目' }, []),
      'full',
    );
    roundTrips('project-tasks', parseProjectTask({ key: 't1', project: 'p1', title: '試しに作る', status: 'todo', level: 'normal' }, []), 'bare');
    roundTrips('project-tasks', parseProjectTask({ key: 't2', project: 'p1', title: '請求書を出す', status: 'todo', level: 'normal', start: '2027-02-28', due: '2027-02-28', repeat: 'monthly', repeatDay: 31, repeatStartDay: 31, rounds: 2, doneOn: '2027-01-31', rolledTo: '2027-02-28' }, []), 'repeat');
    roundTrips('project-costs', parseProjectCost({ project: 'p1', date: '2026-12-30', item: '材料', amount: '0' }), 'full');
    roundTrips('project-issues', parseProjectIssue({ project: 'p1', title: '届く日が決まらない', level: 'high', status: 'open', due: '2027-01-05', action: '別の店にも聞く' }), 'full');
    roundTrips('project-issues', parseProjectIssue({ project: 'p1', title: '届く日が決まらない', level: 'low', status: 'closed' }), 'bare');
  });

  it('daily-check-items / daily-check-logs: 実物の書き手の出力', () => {
    roundTrips('daily-check-items', parseCheckItem({ label: '火の元を確かめた' }, []), 'item');
    roundTrips(
      'daily-check-logs',
      parseCheckLog({ date: '2026-12-16', checks: [{ label: '火の元を確かめた', ok: true }, { label: '戸締まりをした', ok: false }], note: '異常なし' }),
      'full',
    );
    roundTrips('daily-check-logs', parseCheckLog({ date: '2026-12-15', checks: [{ label: '火の元を確かめた', ok: false }] }), 'bare');
  });

  it('resumes: 実物の書き手 (parseResume) の出力', () => {
    roundTrips(
      'resumes',
      parseResume({
        era: 'wareki',
        title: 'A社 営業職',
        asOf: '2026-12-17',
        birth: '1990-04-01',
        name: '見本 太郎',
        kana: 'みほん たろう',
        address: '東京都千代田区千代田1-1',
        phone: '03-0000-0000',
        education: [{ ym: '2009-03', text: '見本高等学校 卒業' }],
        work: [{ ym: '', text: 'なし' }],
        licenses: [{ ym: '2010-08', text: '普通自動車第一種運転免許 取得' }],
        motivation: '見本の志望動機',
        hidden: ['gender', 'contact'],
        extras: [{ label: '趣味・特技', text: '見本の趣味' }],
      }),
      'full',
    );
    roundTrips('resumes', parseResume({ name: '見本 太郎' }), 'bare');
  });

  it('watch-weekly: 実物の書き手 (parseWatchWeek) の出力', () => {
    roundTrips('watch-weekly', parseWatchWeek({ week: '2026-11-18', xPosts: '12', adCost: '30,000', gaSessions: 2400 }), 'some');
    roundTrips('watch-weekly', parseWatchWeek({ week: '2026-11-16', xFollowers: 0 }), 'zero');
  });

  it('a8net-rewards: 実物の書き手 (parseA8netReward) の出力', () => {
    roundTrips('a8net-rewards', parseA8netReward({ month: '2026-11', program: '動画配信サービス 登録', amount: '1,200', status: 'pending' }), 'pending');
    roundTrips('a8net-rewards', parseA8netReward({ month: '2026-10', program: 'P', amount: 0, status: 'rejected' }), 'zero');
  });

  it('vending-machines / unmanned-stores: 実物の書き手 (parseVendingMachine / parseUnmannedStore) の出力', () => {
    roundTrips('vending-machines', parseVendingMachine({ name: '本社1階', placement: 'office', monthlyRevenue: '85,000', operational: true, needsRestock: false }), 'office');
    roundTrips('vending-machines', parseVendingMachine({ name: '駅', placement: 'station', monthlyRevenue: 0, operational: false, needsRestock: true }), 'stopped');
    roundTrips('unmanned-stores', parseUnmannedStore({ name: '駅前', monthlyRevenue: '420000', monthlyCustomers: '600', lossRatePct: '2.5' }), 'store');
    roundTrips('unmanned-stores', parseUnmannedStore({ name: '空', monthlyRevenue: 0, monthlyCustomers: 0, lossRatePct: 0 }), 'zero');
  });

  /**
   * connector-output は**実物の書き手が挿した物そのもの**を通す。
   *
   * 手書きの literal を置くと、それは**形を書いた人が書いた写し**なので構造上一致し、
   * 実物の `executeFreeConnector` が別の欄を挿すようになっても黙る (この検査ファイル
   * そのものが直そうとしている非対称・パス 439)。シンクは注入できるので捕まえられる。
   */
  it('connector-output: 実物の executeFreeConnector が挿した記録', async () => {
    const inserted: { collection: string; record: Record<string, unknown> }[] = [];
    const result = await executeFreeConnector(
      FREE_CONNECTOR_REGISTRY,
      'stocks-to-storage-export',
      { symbol: 'AAPL', shares: 10, avgCost: 150 },
      {
        putLibrary: async () => {
          throw new Error('この経路は storage なのでライブラリへは書かない');
        },
        insertStorage: async (collection, record) => {
          inserted.push({ collection, record });
        },
      },
    );
    expect(result.ok, result.message).toBe(true);
    expect(inserted, '実物の書き手が 1 件挿した').toHaveLength(1);
    expect(inserted[0]!.collection).toBe('connector-output');
    roundTrips('connector-output', inserted[0]!.record);
  });
});

/**
 * **母集団の照合 —— 走らせた結果で数える** (`describe` の後ろに置くので全件の後に走る)。
 *
 * 「どの collection を実物の書き手で通したか」は `roundTrips()` が実行時に記録する。
 * 検査ファイルを綴りで走査する形にすると、書き方を変えた日に黙る (パス 334 / 412 / 418 の家系)。
 */
describe('往復の母集団 (実行で数える)', () => {
  it('★ 形を持つ collection は全部、実物の書き手で往復させている (両方向)', () => {
    expect([...CHECKED].sort(), '往復させた collection vs 形の台帳').toEqual(Object.keys(COLLECTION_SHAPES).sort());
  });

  it('走査が空虚でない (床)', () => {
    expect(CHECKED.size, '往復させた collection の数').toBeGreaterThanOrEqual(23);
  });
});
