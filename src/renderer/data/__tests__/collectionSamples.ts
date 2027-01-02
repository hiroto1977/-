/**
 * **collection ごとの「書く側の形の標本」** —— `collectionShapes.test.ts` から
 * 出した (2026-09-24 · パス 441)。
 *
 * ここは `__tests__/` の中の**検査ではない**ファイル (`malformedRows.ts` /
 * `docCheckSource.ts` / `jsdomWait.ts` と同じ形)。2 本目の読み手
 * (`__audits__/malformedFieldSweep.audit.ts` —— 欄ごとに 1 つずつ壊す走査) が
 * 要ったので出した。**検査ファイルから import すると、その describe が 2 度登録される。**
 *
 * 標本そのものは手書きである。それが**構造上ずれない側**であることは
 * パス 439 が測った —— 形を書いた本人が同じ台帳に書くので、形を変えれば
 * 同じ手が標本も直す。`collectionShapes.test.ts` が `COLLECTION_SHAPES` と
 * **両方向**に突き合わせるので、23 個目が足された日は落ちる。
 *
 * だからここは「**その collection の正しい行はこれ**」の 1 つの出どころとして使える ——
 * 走査が「正しい行 + 1 欄だけ壊す」を作るには、正しい行の側が要る。
 */
export interface Sample {
  readonly good: Record<string, unknown>;
  readonly required: readonly string[];
  readonly optional: readonly string[];
  /** 列挙の欄と、一覧の外の値。 */
  readonly enumOut?: readonly (readonly [string, string])[];
  /**
   * **null を値として書く**任意の欄 (台帳)。既定では任意の欄の null は「在るのに違う」で落とすが、
   * ここに挙げた欄は null を「未入力」として通す (投資信託の年初来リターン · パス 122)。台帳に無い欄の
   * null が通れば、それは形が緩んだ報せ。
   */
  readonly nullable?: readonly string[];
}

const KPI = {
  good: { period: '2026-04', unit: '全社', revenue: 1000, cogs: 100, advertising: 10, sga: 50, depreciation: 5, laborCost: 30 },
  required: ['period', 'unit', 'revenue', 'cogs', 'advertising', 'sga', 'depreciation'],
  optional: ['laborCost'],
} as const satisfies Sample;

export const SAMPLES: Readonly<Record<string, Sample>> = {
  'sales-entries': {
    good: { date: '2026-04-01', channel: 'amazon', amount: 1000, orders: 1, note: 'x' },
    required: ['date', 'channel', 'amount', 'orders'],
    optional: ['note'],
    enumOut: [['channel', 'nope']],
  },
  'kpi-actuals': KPI,
  'kpi-budgets': KPI,
  'kpi-improvement-cycles': {
    good: { kind: 'cycle', targetMarginPct: 20, leverId: 'sga', expectedGainPt: 1.5, beforePeriod: '2026-04', afterPeriod: '2026-05' },
    required: ['kind'],
    optional: ['targetMarginPct', 'leverId', 'expectedGainPt', 'beforePeriod', 'afterPeriod'],
    enumOut: [['kind', 'nope'], ['leverId', 'nope']],
  },
  'balance-sheet': {
    good: {
      asOf: '2026-03-31', currentAssets: 8, cash: 3, inventory: 1, accountsReceivable: 2, fixedAssets: 4,
      currentLiabilities: 5, accountsPayable: 1, fixedLiabilities: 3, interestBearingDebt: 2, ordinaryProfit: 2, netIncome: 1,
    },
    required: ['asOf', 'currentAssets', 'fixedAssets', 'currentLiabilities', 'fixedLiabilities', 'netIncome'],
    optional: ['cash', 'inventory', 'accountsReceivable', 'accountsPayable', 'interestBearingDebt', 'ordinaryProfit'],
  },
  'team-members': {
    good: { name: '山田', email: 'y@example.com', role: 'member' },
    required: ['name', 'email', 'role'],
    optional: [],
    enumOut: [['role', 'god']],
  },
  'business-units': {
    good: { name: 'EC', category: '小売', startedOn: '2026-01', note: 'n', revenue: 100, variableCost: 10, fixedCost: 5 },
    required: ['name'],
    optional: ['category', 'startedOn', 'note', 'revenue', 'variableCost', 'fixedCost'],
  },
  'bank-submission-settings': {
    good: { profile: { companyName: 'X' }, format: { unit: 'yen' } },
    required: [],
    optional: ['profile', 'format'],
  },
  'shigyo-contacts': {
    good: { serviceId: 'tax-accountant', name: '田中', firm: '事務所', phone: '03', email: 't@example.com', monthlyFee: 33000, outstandingInvoice: 0 },
    required: ['serviceId', 'name'],
    optional: ['firm', 'phone', 'email', 'monthlyFee', 'outstandingInvoice'],
  },
  'shigyo-consultations': {
    good: { serviceId: 'tax-accountant', date: '2026-04-01', topic: '決算', status: '相談予約' },
    required: ['serviceId', 'date', 'topic', 'status'],
    optional: [],
    enumOut: [['status', '不明']],
  },
  'shigyo-documents': {
    good: { serviceId: 'tax-accountant', title: '試算表', direction: 'received', date: '2026-04-01' },
    required: ['serviceId', 'title', 'direction', 'date'],
    optional: [],
    enumOut: [['direction', '不明']],
  },
  'mentor-sessions': {
    good: { member: 'a@example.com', answers: { style: '率直に' }, checkins: [], relations: [], shareWithTeam: false },
    required: ['member', 'answers', 'checkins', 'relations', 'shareWithTeam'],
    optional: [],
  },
  'agent-memory': {
    good: { text: '朝は 9 時から作業する', savedAt: '2026-12-20' },
    required: ['text', 'savedAt'],
    optional: [],
  },
  'work-assignments': {
    good: { member: 'a@example.com', title: '月次決算', hoursPerWeek: 8, note: '締め日まで' },
    required: ['member', 'title', 'hoursPerWeek'],
    optional: ['note'],
  },
  'a8net-rewards': {
    good: { month: '2026-11', program: '動画配信サービス 登録', amount: 1200, status: 'confirmed' },
    required: ['month', 'program', 'amount', 'status'],
    optional: [],
  },
  'vending-machines': {
    good: { name: '本社1階 飲料', placement: 'office', monthlyRevenue: 85000, operational: true, needsRestock: false },
    required: ['name', 'placement', 'monthlyRevenue', 'operational', 'needsRestock'],
    optional: [],
  },
  'unmanned-stores': {
    good: { name: '駅前 無人店', monthlyRevenue: 420000, monthlyCustomers: 600, lossRatePct: 2.5 },
    required: ['name', 'monthlyRevenue', 'monthlyCustomers', 'lossRatePct'],
    optional: [],
  },
  'food-recipes': {
    good: { name: '鮭おにぎり', price: 200, yields: 10, ingredients: [{ name: '米', cost: 1000, purchased: 2000, used: 1000 }], allergens: ['小麦', 'さけ'] },
    required: ['name', 'price', 'yields', 'ingredients'],
    optional: ['allergens'],
  },
  'food-hygiene-logs': {
    good: { date: '2026-12-13', fridgeC: 4, freezerC: -18, fridgeMaxC: 10, freezerMaxC: -15, handwash: true, healthCheck: true, receiving: true, crossContamination: true, utensils: false, toilet: true, note: '異常なし' },
    required: ['date', 'handwash', 'healthCheck'],
    optional: ['fridgeC', 'freezerC', 'fridgeMaxC', 'freezerMaxC', 'receiving', 'crossContamination', 'utensils', 'toilet', 'note'],
  },
  'food-purchases': {
    good: { date: '2026-12-15', item: '米', qty: 5000, unit: 'g', cost: 2500, supplier: '米穀店', note: '新米' },
    required: ['date', 'item', 'qty', 'cost'],
    optional: ['unit', 'supplier', 'note'],
  },
  'fund-plan': {
    good: { own: 10, loan: 11, investUntaxed: 12, investTaxed: 13, depreciation: 14, costPct: 15, corpTaxPct: 16, salesReduced1: 17, salesReduced2: 18, salesReduced3: 19, salesStandard1: 20, salesStandard2: 21, salesStandard3: 22, labor1: 23, labor2: 24, labor3: 25, other1: 26, other2: 27, other3: 28, interest1: 29, interest2: 30, interest3: 31, repay1: 32, repay2: 33, repay3: 34, growth: 'up', costRate: 'reduced', deemed: '60', tax1: 'standard', tax2: 'standard', tax3: 'exempt', start: '2027-04', goalKind: 'cash', goalYear: '2', goal: 900, goalOther: 300 },
    required: ['own', 'loan', 'investUntaxed', 'investTaxed', 'depreciation', 'costPct', 'corpTaxPct', 'salesReduced1', 'salesReduced2', 'salesReduced3', 'salesStandard1', 'salesStandard2', 'salesStandard3', 'labor1', 'labor2', 'labor3', 'other1', 'other2', 'other3', 'interest1', 'interest2', 'interest3', 'repay1', 'repay2', 'repay3', 'growth', 'costRate', 'deemed', 'tax1', 'tax2', 'tax3', 'start'],
    optional: ['goalKind', 'goalYear', 'goal', 'goalOther'],
  },
  'fund-plan-cycle': {
    good: { months: [{ t: 1, sales: 90, cost: 30, labor: 40, other: 25, balance: 380, cause: '雨の日が多かった', action: '持ち帰りを試す', done: true }] },
    required: ['months'],
    optional: [],
  },
  projects: {
    good: { key: 'p1', name: '春の新商品', goal: '知ってもらう', owner: 'Aさん', start: '2026-12-30', due: '2027-03-01', status: 'active', budget: 300000 },
    required: ['key', 'name', 'status'],
    optional: ['goal', 'owner', 'start', 'due', 'budget'],
    nullable: ['budget'],
  },
  'project-tasks': {
    good: { key: 't1', project: 'p1', title: '試しに作る', assignee: 'Aさん', start: '2026-12-30', due: '2027-01-10', status: 'doing', progress: 50, level: 'high', milestone: false, after: '', hours: 3, doneOn: '', note: '', repeat: '', repeatDay: null, repeatStartDay: null, rounds: 0, rolledTo: '' },
    required: ['key', 'project', 'title', 'status'],
    optional: ['assignee', 'start', 'due', 'progress', 'level', 'milestone', 'after', 'hours', 'doneOn', 'note', 'repeat', 'repeatDay', 'repeatStartDay', 'rounds', 'rolledTo'],
    nullable: ['progress', 'hours', 'repeatDay', 'repeatStartDay'],
  },
  'project-costs': {
    good: { project: 'p1', date: '2026-12-30', item: '材料', amount: 5000 },
    required: ['project', 'date', 'item', 'amount'],
    optional: [],
  },
  'project-issues': {
    good: { project: 'p1', title: '届く日が決まらない', level: 'high', status: 'open', due: '', action: '別の店にも聞く' },
    required: ['project', 'title', 'status'],
    optional: ['level', 'due', 'action'],
  },
  'daily-check-items': {
    good: { label: '火の元を確かめた' },
    required: ['label'],
    optional: [],
  },
  resumes: {
    good: {
      era: 'seireki',
      title: 'A社 営業職',
      asOf: '2026-12-17',
      birth: '1990-04-01',
      name: '見本 太郎',
      kana: 'みほん たろう',
      gender: '',
      zip: '100-0001',
      address: '東京都千代田区千代田1-1',
      addressKana: 'とうきょうとちよだくちよだ',
      phone: '03-0000-0000',
      email: 'taro@example.com',
      contactZip: '',
      contactAddress: '',
      contactAddressKana: '',
      contactPhone: '',
      motivation: '見本の志望動機',
      wishes: '',
      education: [{ ym: '2009-03', text: '見本高等学校 卒業' }],
      work: [{ ym: '2013-04', text: '見本株式会社 入社' }],
      licenses: [{ ym: '2010-08', text: '普通自動車第一種運転免許 取得' }],
      hidden: ['gender'],
      extras: [{ label: '趣味・特技', text: '見本の趣味' }],
    },
    required: ['name', 'education', 'work', 'licenses'],
    optional: ['era', 'title', 'asOf', 'birth', 'kana', 'gender', 'zip', 'address', 'addressKana', 'phone', 'email', 'contactZip', 'contactAddress', 'contactAddressKana', 'contactPhone', 'motivation', 'wishes', 'hidden', 'extras'],
  },
  'daily-check-logs': {
    good: { date: '2026-12-16', checks: [{ label: '火の元を確かめた', ok: true }], note: '異常なし' },
    required: ['date', 'checks'],
    optional: ['note'],
  },
  'food-permits': {
    good: { name: '飲食店営業許可', expiresOn: '2031-03-31', note: '保健所' },
    required: ['name'],
    optional: ['expiresOn', 'note'],
  },
  'claim-cases': {
    good: {
      receivedAt: '2026-12-08', channel: 'mail', level: 'caution', problems: ['delivery'], demands: ['refund'],
      escalate: true, summary: '商品がまだ届かない。〔強い言葉〕', harshWords: 1, status: 'escalated',
      refs: ['A-1'], reviewedLevel: 'normal', closedAt: '2026-12-09',
    },
    required: ['receivedAt', 'channel', 'level', 'problems', 'demands', 'escalate', 'summary', 'harshWords', 'status'],
    optional: ['refs', 'reviewedLevel', 'closedAt'],
  },
  'watch-weekly': {
    good: {
      week: '2026-11-16', xPosts: 12, xImpressions: 15000, xEngagements: 450, xFollowers: 1020,
      adCost: 30000, adImpressions: 50000, adClicks: 1000, adConversions: 20,
      gaUsers: 1800, gaSessions: 2400, gaPageviews: 6000, gaConversions: 48,
    },
    required: ['week'],
    optional: ['xPosts', 'xImpressions', 'xEngagements', 'xFollowers', 'adCost', 'adImpressions', 'adClicks', 'adConversions', 'gaUsers', 'gaSessions', 'gaPageviews', 'gaConversions'],
  },
  'realestate-properties': {
    good: { name: 'A', type: 'apartment', monthlyRent: 100, purchasePrice: 1000, occupied: true, monthlyExpenses: 1, monthlyLoan: 2 },
    required: ['name', 'type', 'monthlyRent', 'purchasePrice', 'occupied'],
    optional: ['monthlyExpenses', 'monthlyLoan'],
  },
  'mutualfund-holdings': {
    good: { code: '1234', name: 'F', units: 10, navPerUnit: 10000, valuation: 10000, valuationMode: 'auto', acquisitionCost: 9000, ytdReturnPct: 1 },
    required: ['name', 'units', 'navPerUnit', 'valuation'],
    optional: ['code', 'valuationMode', 'acquisitionCost', 'ytdReturnPct'],
    enumOut: [['valuationMode', 'guess']],
    // 空欄で足した控えは null を書く (パス 122 / 123)。復元の形が null を落とせば、控えごと消える。
    nullable: ['acquisitionCost', 'ytdReturnPct'],
  },
  'parameter-overrides': {
    good: { values: { 'tax.rate': 0.1 } },
    required: [],
    optional: ['values'],
  },
  'manual-metrics': {
    good: { scope: 'all', label: 'L', value: 1, unit: 'yen', note: 'n', businessId: 'b1' },
    required: ['scope', 'label', 'value', 'unit'],
    optional: ['note', 'businessId'],
    enumOut: [['unit', 'kg']],
  },
  'manual-overrides': {
    good: { scope: 'all', path: 'a.b', value: 1 },
    required: ['scope', 'path', 'value'],
    optional: [],
  },
  'hydroponics-setup': {
    good: {
      floorAreaSqm: 100, tiers: 4, usableRatioPct: 70, cropId: 'lettuce', yieldRatePct: 90, unitPriceYen: 150,
      electricityYenPerKwh: 30, energyIntensityKwhPerKg: 10, seedYenPerPlant: 5, nutrientYenPerPlant: 3,
      packagingYenPerPlant: 10, laborYenPerMonth: 200000, depreciationYenPerMonth: 50000, rentYenPerMonth: 80000,
      otherFixedYenPerMonth: 10000, lowPotassium: true, switchDaysBeforeHarvest: 7, measuredPotassiumMgPer100g: 120,
      measuredSodiumMgPer100g: 10,
    },
    required: ['floorAreaSqm', 'tiers', 'usableRatioPct', 'cropId'],
    optional: [
      'yieldRatePct', 'unitPriceYen', 'electricityYenPerKwh', 'energyIntensityKwhPerKg', 'seedYenPerPlant',
      'nutrientYenPerPlant', 'packagingYenPerPlant', 'laborYenPerMonth', 'depreciationYenPerMonth', 'rentYenPerMonth',
      'otherFixedYenPerMonth', 'lowPotassium', 'switchDaysBeforeHarvest', 'measuredPotassiumMgPer100g', 'measuredSodiumMgPer100g',
    ],
  },
  'hydroponics-crops': { good: { crops: [] }, required: [], optional: ['crops'] },
  // 養蜂・養殖 (2026-11-18)。一覧はまるごと 1 記録・概算の入力は別の collection。
  'beekeeping-products': { good: { products: [] }, required: [], optional: ['products'] },
  'beekeeping-plan': {
    good: { hives: 10, costPerHiveYen: 15000, fixedCostYen: 200000 },
    required: ['hives', 'costPerHiveYen', 'fixedCostYen'],
    optional: [],
  },
  'aquaculture-species': { good: { species: [] }, required: [], optional: ['species'] },
  'aquaculture-plan': {
    good: { speciesId: 'rainbow-trout', stockCount: 5000, fryYenPerFish: 30, feedYenPerKg: 200, otherCostYen: 300000 },
    required: ['speciesId', 'stockCount', 'fryYenPerFish', 'feedYenPerKg', 'otherCostYen'],
    optional: [],
  },
  // カカオ・クラフトチョコ (2026-12-08)。一覧 2 つはまるごと 1 記録・試算の入力は別の collection。
  'craft-chocolate-sides': { good: { sides: [] }, required: [], optional: ['sides'] },
  'craft-chocolate-investments': { good: { investments: [] }, required: [], optional: ['investments'] },
  'craft-chocolate-plan': {
    good: { cacaoTrees: 18, dryBeanKgPerTreeYear: 1, monthsToFirstHarvest: 36, boughtBeanYenPerKg: 4000, cacaoPct: 35, nibYieldPct: 80, batchKg: 4, batchesPerMonth: 4, pieceGrams: 15, piecePriceYen: 600, sellThroughPct: 70, packagingYenPerPiece: 80, otherIngredientYenPerKg: 800, salesFeePct: 10, electricityYenPerMonth: 120000, suppliesYenPerMonth: 20000, workDaysPerWeek: 2, hoursPerWorkDay: 4, hourlyWageYen: 1500, hoursPerBatch: 6, farmHoursPerWeek: 3, fixedYenPerMonth: 60000 },
    required: ['cacaoTrees', 'dryBeanKgPerTreeYear', 'monthsToFirstHarvest', 'boughtBeanYenPerKg', 'cacaoPct', 'nibYieldPct', 'batchKg', 'batchesPerMonth', 'pieceGrams', 'piecePriceYen', 'sellThroughPct', 'packagingYenPerPiece', 'otherIngredientYenPerKg', 'salesFeePct', 'electricityYenPerMonth', 'suppliesYenPerMonth', 'workDaysPerWeek', 'hoursPerWorkDay', 'hourlyWageYen', 'hoursPerBatch', 'farmHoursPerWeek', 'fixedYenPerMonth'],
    optional: [],
  },
  // 運転管理 (2026-09-13 ・ パス 194)。
  'hydroponics-readings': {
    good: { at: '2026-09-13', values: { ec: 1.0, ph: 6.0, co2Ppm: null }, batchId: 'b1', note: 'n' },
    required: ['at', 'values', 'batchId'],
    optional: ['note'],
  },
  'hydroponics-batches': {
    good: {
      id: 'b1',
      cropId: 'leaf-lettuce',
      sowDate: '2026-09-01',
      panels: 10,
      state: 'nursery',
      transplantedDate: null,
      harvestedDate: null,
      solutionChangedDate: null,
      note: '',
    },
    required: [
      'id', 'cropId', 'sowDate', 'panels', 'state',
      // `orNull(calendarDate)` なので **null は通るが undefined は落ちる** —— 必須の側。
      'transplantedDate', 'harvestedDate', 'solutionChangedDate',
    ],
    optional: ['note'],
    enumOut: [['state', 'sprouting']],
  },
  'hydroponics-control': {
    good: {
      waterTempLowC: 18,
      waterTempHighC: 22,
      airTempLowC: 18,
      airTempHighC: 25,
      humidityLowPct: 60,
      humidityHighPct: 80,
      co2LowPpm: 400,
      co2HighPpm: 1500,
      dissolvedOxygenLowMgL: 5,
      waterLevelLowPct: 60,
      tankLiters: null,
      stockEcRisePerMlPerL: null,
      alkalinityMgCaCO3PerL: null,
      acidNormality: null,
      residualAlkalinityMgCaCO3PerL: 30,
      solutionChangeIntervalDays: 14,
      readingStaleDays: 3,
      harvestNoticeDays: 3,
    },
    required: [
      'waterTempLowC', 'waterTempHighC', 'airTempLowC', 'airTempHighC', 'humidityLowPct',
      'humidityHighPct', 'co2LowPpm', 'co2HighPpm', 'dissolvedOxygenLowMgL', 'waterLevelLowPct',
      'residualAlkalinityMgCaCO3PerL', 'solutionChangeIntervalDays', 'readingStaleDays', 'harvestNoticeDays',
      // 設備の 4 欄は `orNull(num)` —— **未入力 (null) は通るが、欄そのものが
      // 無い控えは落とす** (「入力していない」と「古い版の控え」を混ぜない)。
      'tankLiters', 'stockEcRisePerMlPerL', 'alkalinityMgCaCO3PerL', 'acidNormality',
    ],
    optional: [],
  },
  'highlight-settings': {
    good: { declineWarnStreak: 2, declineCriticalStreak: 3, laborShareWarnPct: 60, singleChannelWarnPct: 60, budgetShortfallWarnPct: 90 },
    required: [],
    optional: ['declineWarnStreak', 'declineCriticalStreak', 'laborShareWarnPct', 'singleChannelWarnPct', 'budgetShortfallWarnPct'],
  },
  'overview-overrides': { good: { path: 'a', value: 1, note: 'n' }, required: ['path', 'value'], optional: ['note'] },
  'overview-custom-metrics': {
    good: { label: 'L', value: 1, unit: 'pct', note: 'n' },
    required: ['label', 'value', 'unit'],
    optional: ['note'],
    enumOut: [['unit', 'kg']],
  },
  'connector-output': { good: { connectorId: 'c', key: 'k', payload: { anything: [1, 'x'] } }, required: ['connectorId', 'key'], optional: [] },
};
