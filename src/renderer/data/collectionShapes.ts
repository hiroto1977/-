/**
 * record store の各 collection が持つ**中身の形** —— バックアップの復元が封筒しか見ていなかった穴。
 *
 * `store.importAll()` は `isValidStoredRecord` で封筒 (id / collection / createdAt / updatedAt /
 * data がオブジェクト) だけを確かめ、`data` の中身はどの collection でも素通しだった (2026-09-05 実測)。
 * SHA-256 は破損を検知するが、手で直した・別の版のアプリが書いた・別の道具が作ったバックアップは
 * 検査数字が合った上で `amount: "abc"` や `channel: 5` を持ち込める。読む側は `useCollection<SalesEntry>`
 * の型を信じるので、合計が NaN になる・並べ替えで `localeCompare` が投げる (画面の境界が受けるが、
 * その画面はレコードを消すまで開けない)。localStorage の読み取りで塞いだのと同じ穴が IndexedDB の
 * 入口にもあった。
 *
 * ## 方針
 * - **挙げた欄だけ見る。知らない欄は通す** (新しい版が足した欄を古い版の復元で落とさない)。
 * - **必須 (`req`) は最初からある中核の欄だけ。** 後から足された欄・読む側が既定値で補う欄は
 *   `opt` (無ければ通す・在るなら型を見る)。落とし過ぎは復元の欠落 = 別の事故になる。
 * - 列挙値の一覧は**書く側の 1 つ**を参照する (写さない)。参照は関数の中で解決する —— この
 *   モジュールは `store.ts` から読まれ、`store.ts` は多くのデータモジュールから読まれるので、
 *   モジュール評価時に他モジュールの定数へ触ると読み込み順で TDZ になり得る。
 * - 知らない collection は通す (前方互換)。既知の collection が漏れていないことは
 *   `collectionShapes.test.ts` が `*_COLLECTION` 定数の走査で留める。
 * - 封緘済み (`__enc`) の中身は見られないので、呼び出し側が先に除ける。
 */
import { SALES_CHANNELS } from './sales';
import { CONSULTATION_STATUSES, DOCUMENT_DIRECTIONS } from './shigyoDirectory';
import { METRIC_UNITS } from './overviewOverrides';
import { ROLE_ORDER } from '../../shared/team';
import { isCalendarDate, isCalendarDateOrMonth } from '../../shared/isoDate';
import { relationsHold } from './recordRelations';
import { BATCH_STATE_LABELS } from '../../shared/hydroponicsControl';
import { IMPROVEMENT_KINDS, LEVER_IDS } from './kpiImprovementStore';
import { TASK_REPEATS } from '../../shared/projectGuide';
import { ISSUE_STATUSES, PROJECT_LEVELS, PROJECT_STATUSES, TASK_STATUSES } from './projects';
import { FUND_PLAN_NUMBER_KEYS } from './fundPlan';

type Rec = Record<string, unknown>;
type Check = (v: unknown) => boolean;

const str: Check = (v) => typeof v === 'string';
/** 数値。`Number.isFinite` は数値以外・NaN・±Infinity に false (typeof は要らない)。 */
const num: Check = (v) => Number.isFinite(v);
const bool: Check = (v) => typeof v === 'boolean';
const rec: Check = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr: Check = (v) => Array.isArray(v);
const any: Check = () => true;
/** 無ければ通す (古い版の記録)。在るなら型を見る。null は「在るのに違う」。 */
const opt =
  (check: Check): Check =>
  (v) =>
    v === undefined || check(v);
/**
 * 在るなら「null か型どおり」。**null を値として書く欄だけ**に使う —— 年初来リターン (パス 122) と
 * 取得額 (パス 123) の未入力 (`investments.ts`)。他の欄の null は今までどおり「在るのに違う」。
 */
const orNull =
  (check: Check): Check =>
  (v) =>
    v === null || check(v);
/**
 * 列挙値。一覧は呼ばれた時に解く (モジュール評価時に他モジュールへ触らない)。
 * `includes` は === で照合するので、文字列以外は typeof を挟まなくても落ちる (挟むと等価変異が残る)。
 */
const oneOf =
  (values: () => readonly string[]): Check =>
  (v) =>
    (values() as readonly unknown[]).includes(v);
/** 値がすべて数値の辞書 (`parameter-overrides.values`)。 */
const numRec: Check = (v) => rec(v) && Object.values(v as Rec).every((n) => num(n));
/** 暦に在る `YYYY-MM-DD` (判定は `shared/isoDate.ts`)。型だけ見て `2026-02-30` を通していた (パス 115)。 */
const calendarDate: Check = (v) => isCalendarDate(v);
/** 未入力 ('') か、暦に在る `YYYY-MM-DD` / `YYYY-MM`。 */
const blankOrCalendar: Check = (v) => v === '' || isCalendarDateOrMonth(v);

/** ロットの状態の一覧。**ラベルの台帳から導く** —— 状態を 2 か所に書かない。 */
const BATCH_STATES: readonly string[] = Object.keys(BATCH_STATE_LABELS);

/** collection の中身の形 —— 判定関数に、挙げた欄の名前を添える (個人情報の欄の走査に使う · パス 130)。 */
export interface CollectionShape {
  (data: Rec): boolean;
  /** 挙げた欄の名前 (判定の対象)。 */
  readonly fields: readonly string[];
}

/** 欄ごとの判定を並べた形。挙げた欄だけ見る。 */
function shape(fields: Readonly<Record<string, Check>>): CollectionShape {
  const check = (data: Rec): boolean => Object.entries(fields).every(([key, c]) => c(data[key]));
  return Object.assign(check, { fields: Object.keys(fields) });
}

const KPI_SHAPE = shape({
  period: str,
  unit: str,
  revenue: num,
  cogs: num,
  advertising: num,
  sga: num,
  depreciation: num,
  laborCost: opt(num),
});

/** 欄ごとの判定だけ (関係は下の `withRelations` が足す)。 */
const FIELD_SHAPES: Readonly<Record<string, CollectionShape>> = {
  'sales-entries': shape({ date: calendarDate, channel: oneOf(() => SALES_CHANNELS), amount: num, orders: num, note: opt(str) }),
  'kpi-actuals': KPI_SHAPE,
  'kpi-budgets': KPI_SHAPE,
  // 月次KPI改善の輪: 目標 (kind: goal) と選んだ打ち手の記録 (kind: cycle) を 1 つの collection に置く。読む側 (`improvementState`) が行ごとに読めるものだけ採る。
  'kpi-improvement-cycles': shape({
    kind: oneOf(() => IMPROVEMENT_KINDS),
    targetMarginPct: opt(num),
    leverId: opt(oneOf(() => LEVER_IDS)),
    expectedGainPt: opt(num),
    beforePeriod: opt(str),
    afterPeriod: opt(str),
  }),
  'balance-sheet': shape({
    asOf: blankOrCalendar,
    currentAssets: num,
    cash: opt(num),
    inventory: opt(num),
    accountsReceivable: opt(num),
    fixedAssets: num,
    currentLiabilities: num,
    accountsPayable: opt(num),
    fixedLiabilities: num,
    interestBearingDebt: opt(num),
    ordinaryProfit: opt(num),
    netIncome: num,
  }),
  'team-members': shape({ name: str, email: str, role: oneOf(() => ROLE_ORDER) }),
  'business-units': shape({
    name: str,
    category: opt(str),
    startedOn: opt(blankOrCalendar),
    note: opt(str),
    revenue: opt(num),
    variableCost: opt(num),
    fixedCost: opt(num),
  }),
  // 読む側 (`settingsFromRecord`) が欄ごとに既定へ倒すので、ここは入れ物の形だけ。
  'bank-submission-settings': shape({ profile: opt(rec), format: opt(rec) }),
  // monthlyFee / outstandingInvoice は 2026-11-18 に後から足した欄 —— 古い記録には無いので opt。
  'shigyo-contacts': shape({ serviceId: str, name: str, firm: opt(str), phone: opt(str), email: opt(str), monthlyFee: opt(num), outstandingInvoice: opt(num) }),
  'shigyo-consultations': shape({ serviceId: str, date: calendarDate, topic: str, status: oneOf(() => CONSULTATION_STATUSES) }),
  'shigyo-documents': shape({ serviceId: str, title: str, direction: oneOf(() => DOCUMENT_DIRECTIONS), date: calendarDate }),
  // 専属カウンセラー (パス 551): 入れ子 (answers / checkins / relations) の中身は `shared/mentor.ts` の
  // `sanitizeMentorSession` が読むときに項目ごとに落とす (形で行ごと捨てると復元で記録を失う)。
  'mentor-sessions': shape({ member: str, answers: rec, checkins: arr, relations: arr, shareWithTeam: bool }),
  // 業務の割当 (パス 556): 時間は数としてだけ見る —— 範囲の外 (0 以下・168 超え) は読み手 (`sanitizeAssignment`) が
  // 「読めない記録」として集計から外し、一覧の × で消せる。形で落とすと復元で行ごと消え、利用者が消す手を失う。
  'work-assignments': shape({ member: str, title: str, hoursPerWeek: num, note: opt(str) }),
  // パーソナルエージェントの記憶 (2026-12-20): 文字列としてだけ見る —— 長すぎる行・読めない行も落とさず、
  // コンシェルジュの一覧 (「何を覚えてる？」) に番号つきで出して「N 番を忘れて」で消せるようにする。
  'agent-memory': shape({ text: str, savedAt: str }),
  'realestate-properties': shape({
    name: str,
    type: str,
    monthlyRent: num,
    purchasePrice: num,
    occupied: bool,
    monthlyExpenses: opt(num),
    monthlyLoan: opt(num),
  }),
  // A8.net の成果の記録 (2026-11-19): 発生月と状態は**文字列としてだけ**見る —— 読めない綴りの行は
  // 読み手 (`summarizeA8netRewards`) が合計から外して件数を言い、一覧の × で消せる。形で落とすと
  // 復元で行ごと消え、利用者が消す手を失う (業務の割当と同じ判断)。
  'a8net-rewards': shape({ month: str, program: str, amount: num, status: str }),
  // 自販機と無人販売店舗の記録 (2026-11-24 · PR #795 の作り直し)。名前と設置場所は文字列としか見ない ——
  // 知らない設置場所の行も復元で落とさず、画面の一覧に出して × で消せるようにする。
  'vending-machines': shape({ name: str, placement: str, monthlyRevenue: num, operational: bool, needsRestock: bool }),
  'unmanned-stores': shape({ name: str, monthlyRevenue: num, monthlyCustomers: num, lossRatePct: num }),
  // 見張りアシスタントの週ごとの数字 (2026-11-21): 週は**文字列としてだけ**見る —— 読めない綴りの行は
  // 読み手 (`buildWatchWeeklyReport`) がレポートから外して件数を言い、一覧の × で消せる。数字は入力した欄だけを持つ。
  // クレーム一次対応の記録 (2026-12-08): 原文は持たず、伏せた文面と整理した事実だけ。窓口・判定・状態は
  // **文字列としてだけ**見る —— 読めない綴りの行は画面が「読めません」と述べて一覧に並べ、× で消せる。
  'claim-cases': shape({
    receivedAt: str,
    channel: str,
    level: str,
    problems: arr,
    demands: arr,
    escalate: bool,
    summary: str,
    harshWords: num,
    status: str,
    refs: opt(arr),
    reviewedLevel: opt(str),
    closedAt: opt(str),
  }),
  // 食品の製造販売・飲食店 (2026-12-13): 名前は**文字列としてだけ**見る —— 材料の中身・温度の値は読み手
  // (`recipeCost` / `hygieneFindings`) が読めなければ「読めません」と言い、一覧の × で消せる。形で落とすと
  // 復元で行ごと消え、利用者が消す手を失う。
  'food-recipes': shape({ name: str, price: num, yields: num, ingredients: arr, allergens: opt(arr) }),
  'food-hygiene-logs': shape({
    date: str,
    fridgeC: opt(num),
    freezerC: opt(num),
    fridgeMaxC: opt(num),
    freezerMaxC: opt(num),
    handwash: bool,
    healthCheck: bool,
    receiving: opt(bool),
    crossContamination: opt(bool),
    utensils: opt(bool),
    toilet: opt(bool),
    note: opt(str),
  }),
  // 毎日の点検 (2026-12-16): 項目は名前だけ、記録はその日の項目の名前ごと持つ。
  'daily-check-items': shape({ label: str }),
  'daily-check-logs': shape({ date: str, checks: arr, note: opt(str) }),
  /** 3 年の資金計画 (2026-12-30)。数の欄の鍵は `FUND_PLAN_NUMBER_KEYS` そのもの。選ぶ欄は、知らない値なら読む側が既定へ寄せる。 */
  'fund-plan': shape({
    ...Object.fromEntries(FUND_PLAN_NUMBER_KEYS.map((k) => [k, num])),
    growth: str, costRate: str, deemed: str, tax1: str, tax2: str, tax3: str, start: str,
    // 3 年後の目標 (2026-12-31)。前の版の記録には無い。
    goalKind: opt(str), goalYear: opt(str), goal: opt(num), goalOther: opt(num),
  }),
  /** 計画と実績の輪 (2026-12-30)。月ごとの中身は、読む側 (`fundCycleForm`) が 1 欄ずつ確かめる。 */
  'fund-plan-cycle': shape({ months: arr }),
  // プロジェクト管理 (2026-12-30): 決めていない日は ''・入れていない数は null。つなぐのは id ではなく key。
  projects: shape({ key: str, name: str, goal: opt(str), owner: opt(str), start: opt(str), due: opt(str), status: oneOf(() => PROJECT_STATUSES), budget: opt(orNull(num)) }),
  'project-tasks': shape({
    key: str,
    project: str,
    title: str,
    assignee: opt(str),
    start: opt(str),
    due: opt(str),
    status: oneOf(() => TASK_STATUSES),
    progress: opt(orNull(num)),
    level: opt(oneOf(() => PROJECT_LEVELS)),
    milestone: opt(bool),
    after: opt(str),
    hours: opt(orNull(num)),
    doneOn: opt(str),
    note: opt(str),
    repeat: opt(oneOf(() => TASK_REPEATS)),
    repeatDay: opt(orNull(num)),
    repeatStartDay: opt(orNull(num)),
    rounds: opt(num),
    rolledTo: opt(str),
  }),
  'project-costs': shape({ project: str, date: calendarDate, item: str, amount: num }),
  'project-issues': shape({ project: str, title: str, level: opt(oneOf(() => PROJECT_LEVELS)), status: oneOf(() => ISSUE_STATUSES), due: opt(str), action: opt(str) }),
  // 履歴書 (2026-12-17): 氏名と 3 つの表だけを必須にし、他の欄は文字としてだけ見る。長さと日付の綴りは
  // 読み手 (`resumeFromStored`) が欄ごとに直す —— 形で落とすと、1 欄が読めないだけで履歴書 1 通を復元で失う。
  resumes: shape({
    name: str,
    era: opt(str),
    title: opt(str),
    asOf: opt(str),
    birth: opt(str),
    kana: opt(str),
    gender: opt(str),
    zip: opt(str),
    address: opt(str),
    addressKana: opt(str),
    phone: opt(str),
    email: opt(str),
    contactZip: opt(str),
    contactAddress: opt(str),
    contactAddressKana: opt(str),
    contactPhone: opt(str),
    motivation: opt(str),
    wishes: opt(str),
    education: arr,
    work: arr,
    licenses: arr,
    // 外した欄のまとまりと、利用者が足した欄 (2 つとも後から足した欄なので、無い行も通す)。
    hidden: opt(arr),
    extras: opt(arr),
  }),
  'food-permits': shape({ name: str, expiresOn: opt(str), note: opt(str) }),
  'food-purchases': shape({ date: str, item: str, qty: num, unit: opt(str), cost: num, supplier: opt(str), note: opt(str) }),
  'watch-weekly': shape({
    week: str,
    xPosts: opt(num),
    xImpressions: opt(num),
    xEngagements: opt(num),
    xFollowers: opt(num),
    adCost: opt(num),
    adImpressions: opt(num),
    adClicks: opt(num),
    adConversions: opt(num),
    gaUsers: opt(num),
    gaSessions: opt(num),
    gaPageviews: opt(num),
    gaConversions: opt(num),
  }),
  'mutualfund-holdings': shape({
    code: opt(str),
    name: str,
    units: num,
    navPerUnit: num,
    valuation: num,
    valuationMode: opt(oneOf(() => ['auto', 'manual'])),
    // 未入力は null で書かれる (パス 123 —— 年初来リターン (パス 122) と同じ)。
    acquisitionCost: opt(orNull(num)),
    // 未入力は null で書かれる (パス 122)。num だけだと、空欄で足した控えが復元で丸ごと落ちる。
    ytdReturnPct: opt(orNull(num)),
  }),
  // 読む側 (`sanitizeParameterOverrides`) が値ごとに落とすので、辞書であることと値が数値であることだけ。
  'parameter-overrides': shape({ values: opt(numRec) }),
  'manual-metrics': shape({ scope: str, label: str, value: num, unit: oneOf(() => METRIC_UNITS), note: opt(str), businessId: opt(str) }),
  'manual-overrides': shape({ scope: str, path: str, value: num }),
  'hydroponics-setup': shape({
    floorAreaSqm: num,
    tiers: num,
    usableRatioPct: num,
    cropId: str,
    yieldRatePct: opt(num),
    unitPriceYen: opt(num),
    electricityYenPerKwh: opt(num),
    energyIntensityKwhPerKg: opt(num),
    seedYenPerPlant: opt(num),
    nutrientYenPerPlant: opt(num),
    packagingYenPerPlant: opt(num),
    laborYenPerMonth: opt(num),
    depreciationYenPerMonth: opt(num),
    rentYenPerMonth: opt(num),
    otherFixedYenPerMonth: opt(num),
    // 低カリウム栽培 —— 実測値の欄が数値以外だと「低カリウム」の表示の根拠が壊れる。在るなら数値。
    lowPotassium: opt(bool),
    switchDaysBeforeHarvest: opt(num),
    measuredPotassiumMgPer100g: opt(num),
    measuredSodiumMgPer100g: opt(num),
  }),
  // 品目の 1 件ずつは読む側 (`sanitizeCropList`) が落とす。ここは配列であることだけ。
  'hydroponics-crops': shape({ crops: opt(arr) }),
  /*
   * 養蜂・養殖 (2026-11-18)。一覧の 1 件ずつは読む側 (`sanitizeFarmList`) が落とす —— ここは配列で
   * あることだけ。概算の入力は数であること (読む側は `nonNeg` を通すが、文字列が入ると掛け算が
   * 文字列連結になるので入口で断る)。
   */
  'beekeeping-products': shape({ products: opt(arr) }),
  'beekeeping-plan': shape({ hives: num, costPerHiveYen: num, fixedCostYen: num }),
  'aquaculture-species': shape({ species: opt(arr) }),
  'aquaculture-plan': shape({ speciesId: str, stockCount: num, fryYenPerFish: num, feedYenPerKg: num, otherCostYen: num }),
  /*
   * カカオ・クラフトチョコ (2026-12-08)。一覧は養蜂・養殖と同じく配列であることだけを見る。
   * 試算の入力は全部が数 (欄の鍵は `CRAFT_CHOCOLATE_PLAN_KEYS` と同じ —— 一致は farmSetup の検査が見る)。
   */
  'craft-chocolate-sides': shape({ sides: opt(arr) }),
  'craft-chocolate-investments': shape({ investments: opt(arr) }),
  'craft-chocolate-plan': shape({
    cacaoTrees: num,
    dryBeanKgPerTreeYear: num,
    monthsToFirstHarvest: num,
    boughtBeanYenPerKg: num,
    cacaoPct: num,
    nibYieldPct: num,
    batchKg: num,
    batchesPerMonth: num,
    pieceGrams: num,
    piecePriceYen: num,
    sellThroughPct: num,
    packagingYenPerPiece: num,
    otherIngredientYenPerKg: num,
    salesFeePct: num,
    electricityYenPerMonth: num,
    suppliesYenPerMonth: num,
    workDaysPerWeek: num,
    hoursPerWorkDay: num,
    hourlyWageYen: num,
    hoursPerBatch: num,
    farmHoursPerWeek: num,
    fixedYenPerMonth: num,
  }),
  /*
   * 運転管理 (2026-09-13 ・ パス 194)。
   *
   * - 測定: `at` は**暦に在る日**。`values` の中身は読む側
   *   (`readingFromStored`) が項目ごとに見る —— ここは入れ物の形だけ。
   *   **測っていない項目は `null` で書く**ので `values` は `rec`。
   * - ロット: 日付の 3 欄は**未定なら `null`** を値として書くので
   *   `orNull(calendarDate)` (パス 122 / 123 と同じ使い方)。状態は列挙値。
   * - 設定: 設備の 4 欄は**未入力を `null` で持つ** —— 既定を入れると
   *   「量を出せる」に化けるので、`orNull(num)` で受ける。
   */
  'hydroponics-readings': shape({
    at: calendarDate,
    values: rec,
    batchId: orNull(str),
    note: opt(str),
  }),
  'hydroponics-batches': shape({
    id: str,
    cropId: str,
    sowDate: calendarDate,
    panels: num,
    state: oneOf(() => BATCH_STATES),
    transplantedDate: orNull(calendarDate),
    harvestedDate: orNull(calendarDate),
    solutionChangedDate: orNull(calendarDate),
    note: opt(str),
  }),
  'hydroponics-control': shape({
    waterTempLowC: num,
    waterTempHighC: num,
    airTempLowC: num,
    airTempHighC: num,
    humidityLowPct: num,
    humidityHighPct: num,
    co2LowPpm: num,
    co2HighPpm: num,
    dissolvedOxygenLowMgL: num,
    waterLevelLowPct: num,
    tankLiters: orNull(num),
    stockEcRisePerMlPerL: orNull(num),
    alkalinityMgCaCO3PerL: orNull(num),
    acidNormality: orNull(num),
    residualAlkalinityMgCaCO3PerL: num,
    solutionChangeIntervalDays: num,
    readingStaleDays: num,
    harvestNoticeDays: num,
  }),
  // 読む側 (`parseHighlightSettings`) が欄ごとに既定へ倒す。在るなら数値。
  'highlight-settings': shape({
    declineWarnStreak: opt(num),
    declineCriticalStreak: opt(num),
    laborShareWarnPct: opt(num),
    singleChannelWarnPct: opt(num),
    // パス 493c で足した欄。それより前の控えには無いので、無ければ既定 (90) へ倒す。
    budgetShortfallWarnPct: opt(num),
  }),
  'overview-overrides': shape({ path: str, value: num, note: opt(str) }),
  'overview-custom-metrics': shape({ label: str, value: num, unit: oneOf(() => METRIC_UNITS), note: opt(str) }),
  // コネクタの出力は payload の形が実行計画ごとに違う。宛先と鍵だけ。
  'connector-output': shape({ connectorId: str, key: str, payload: any }),
};

/**
 * 型の検査を通った記録に、**欄と欄の関係**も当てる (パス 223)。
 *
 * 画面の入口 (`hydroponicsLog.ts`) と**同じ台帳** (`recordRelations.ts`) を読む ——
 * 2026-09-14 まで画面は関係を 7 件断っていたのに、ここは 0/7 しか見ておらず、
 * 復元・古い保存・手で直した JSON が「播種の 1 か月前に収穫予定」のような記録を
 * そのまま通していた。関係を 2 か所に書くと必ず片方が古びるので、台帳は 1 つ。
 */
function withRelations(name: string, base: CollectionShape): CollectionShape {
  const check = (data: Rec): boolean => base(data) && relationsHold(name, data);
  return Object.assign(check, { fields: base.fields });
}

/** collection 名 → 中身の判定。名前は各モジュールの `*_COLLECTION` 定数と同じ文字列。 */
export const COLLECTION_SHAPES: Readonly<Record<string, CollectionShape>> = Object.fromEntries(
  Object.entries(FIELD_SHAPES).map(([name, base]) => [name, withRelations(name, base)]),
);

/**
 * その collection の中身として通るか。知らない collection は通す (前方互換)。
 * `Object.hasOwn` —— collection 名は `^[a-z][a-z0-9-]*$` なので `constructor` も名前として合法。
 * 素の添字だと `Object.prototype.constructor` が「判定関数」として呼ばれる。
 */
export function hasCollectionShape(collection: string, data: Rec): boolean {
  if (!Object.hasOwn(COLLECTION_SHAPES, collection)) return true;
  return COLLECTION_SHAPES[collection]!(data);
}

/**
 * 個人情報の欄の名前。**中身の形から導く** (パス 130) —— どの collection に個人情報が入るかを
 * 手で挙げると、欄を足した日に台帳が置き去りになる。欄の名前で走査し、台帳は「入れ物の形だけ
 * なので欄の名前から導けない collection」に限る (`NESTED_PERSONAL_DATA`)。
 */
export const PERSONAL_DATA_FIELDS: readonly string[] = ['email', 'phone', 'address', 'representative'];

/**
 * 欄の名前から導けない個人情報 (理由つき)。入れ物 (`rec`) の形だけを見る collection は、
 * 中の欄が走査に出ない。空の理由は認めない (検査が見る)。
 */
export const NESTED_PERSONAL_DATA: Readonly<Record<string, { readonly fields: readonly string[]; readonly why: string }>> = {
  'bank-submission-settings': {
    fields: ['representative', 'address'],
    why: '提出者情報 (`profile: opt(rec)`) は読む側が欄ごとに既定へ倒すので、形は入れ物だけ。代表者名と住所はその中に在る。',
  },
};

/**
 * **中身で機微な collection** (2026-09-23 · パス 423) —— 欄の名前からは導けない第 3 の分類。
 *
 * 上の 2 つは「欄の名前が `email` / `phone` 等である」か「入れ物の形なので欄が走査に出ない」で、
 * どちらも**欄の名前**を手がかりにする。ところが **何を記録しているかだけが機微**な collection が在る:
 * 士業の相談記録は `{serviceId, date, topic, status}` で、名前の手がかりを 1 つも持たないのに
 * **「いつ・どの士業に・何を相談したか」**を綴った記録である (入口の placeholder は
 * 「例: 決算前の節税相談」で、弁護士・司法書士の画面なら相続や解雇の相談がそのまま入る)。
 *
 * ★ **実測 (2026-09-23 · 直す前)**: 相談記録だけを持つ利用者は平文で書き出しても
 *   **確認文が `null`** (無言で書かれる)。連絡先 1 件 + 相談 2 件の利用者は
 *   **「個人情報を含む記録が 1 件入ります」** —— 数が**過少**に出る。
 *   **同じ士業 CRM の連絡先は個人情報と判定されるのに、より機微な側が判定されない。**
 *
 * ★ **確認文の目的は「個人情報か」ではなく「持ち出すと困るか」である** ——
 *   その文自身が「このファイルを持ち出す・共有するなら…暗号化してください」と言う。
 *   だから分類も目的に合わせて広げ、文面も「個人情報・機微な記録」と名乗り直した。
 *
 * **空の理由は認めない** (検査が見る)。
 */
export const SENSITIVE_BY_CONTENT: Readonly<Record<string, { readonly fields: readonly string[]; readonly why: string }>> = {
  'shigyo-consultations': {
    fields: ['topic', 'date', 'serviceId'],
    why: '「いつ・どの士業に・何を相談したか」の記録。欄の名前に個人情報の手がかりは無いが、'
      + '相続・解雇・破産などの相談テーマがそのまま入るので、持ち出せば連絡先より機微になりうる。',
  },
  'shigyo-documents': {
    fields: ['title', 'date', 'serviceId'],
    why: '「いつ・どの士業と・何の書類をやり取りしたか」の記録。書類名には相続・登記・契約など'
      + '相談の中身そのものが入りうるので、相談記録と同じく持ち出すときに数える。',
  },
  'mentor-sessions': {
    fields: ['answers', 'checkins', 'relations', 'member'],
    why: '専属カウンセラーへの聞き取り・気分と負荷のチェックイン・同僚との関係の本音 (メールアドレスで本人に結ぶ)。'
      + '欄の名前に手がかりは無いが、持ち出せば人事と人間関係の機微そのもので、本人以外は読まない約束の記録。',
  },
  'claim-cases': {
    fields: ['summary', 'problems', 'demands', 'receivedAt'],
    why: '「いつ・どの窓口で・どんなクレームがあったか」の記録。原文は持たず強い言葉は伏せてあるが、'
      + '伏せた文面にはお客さまの事情や名前が入りうるので、持ち出すときに数える。',
  },
  'agent-memory': {
    fields: ['text', 'savedAt'],
    why: 'パーソナルエージェントに「覚えて」と話しかけた利用者自身のこと (予定の癖・取引先の事情・家族のこと)。'
      + '欄の名前に手がかりは無いが、中身は本人について本人が語った事実そのもので、持ち出すときに数える。',
  },
  projects: {
    fields: ['name', 'goal', 'owner'],
    why: 'プロジェクトの名前・目的・責任者。まだ外に出していない商品や取引の名前と、人の名前がそのまま入りうる。',
  },
  'project-tasks': {
    fields: ['title', 'assignee', 'note'],
    why: '誰がいつまでに何をするかの記録。担当の欄には人の名前が入りうるので、割当の記録と同じく持ち出すときに数える。',
  },
  'project-issues': {
    fields: ['title', 'action'],
    why: 'プロジェクトの困りごと・心配ごとの記録。取引先や担当者の事情がそのまま書かれうるので、持ち出すときに数える。',
  },
  'work-assignments': {
    fields: ['member', 'title', 'hoursPerWeek', 'note'],
    why: '誰に・どの業務を・週何時間割り当てたかの記録 (メールアドレスで本人に結ぶ)。欄の名前に手がかりは無いが、'
      + '1 人ずつの予定の労働時間と担当業務そのもので、持ち出せば労務の記録として扱うべき物。',
  },
};

export interface PersonalDataCollection {
  readonly collection: string;
  /** 個人情報の欄 (走査で当たった名前、または台帳の名前)。 */
  readonly fields: readonly string[];
}

/** 持ち出すと困る記録を持つ collection —— 走査 (欄の名前) + 台帳 2 つ (入れ子 / 中身で機微)。同じ collection が 2 つに出ることはない (検査が留める)。 */
export function personalDataCollections(): readonly PersonalDataCollection[] {
  const out: PersonalDataCollection[] = [];
  for (const [collection, s] of Object.entries(COLLECTION_SHAPES)) {
    const fields = s.fields.filter((f) => PERSONAL_DATA_FIELDS.includes(f));
    if (fields.length > 0) out.push({ collection, fields });
  }
  for (const [collection, entry] of Object.entries(NESTED_PERSONAL_DATA)) {
    if (!out.some((p) => p.collection === collection)) out.push({ collection, fields: entry.fields });
  }
  for (const [collection, entry] of Object.entries(SENSITIVE_BY_CONTENT)) {
    if (!out.some((p) => p.collection === collection)) out.push({ collection, fields: entry.fields });
  }
  return out;
}
