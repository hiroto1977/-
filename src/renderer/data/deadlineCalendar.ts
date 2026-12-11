/**
 * 期限のカレンダー (2026-12-10) —— 申告と納付の期限を、選んだ設定と今日の日付から出す。
 *
 * 利用者が選ぶのは 7 つ (法人か個人事業か・法人の決算月・法人税の中間申告が在るか・源泉所得税の納め方・
 * 住民税を給与から天引きしているか・労働保険と社会保険に入っているか) と、任意の日付 (人を雇った日・3 人分まで)。そこから
 * 「次の期限はいつか」を暦の計算だけで出す。AI も網も使わない純関数で、記録は読まない。
 *
 * ## 根拠
 * どの期限も、確証済みの法務知識 (`complianceKnowledge.ts` · 独立 2 出典) の 1 項目を `basis` に持つ。
 * 期限の決まり (2 か月以内・翌月 10 日・3 月 15 日 ほか) がその項目の本文に在ることは
 * `deadlineCalendar.test.ts` が突き合わせる —— 知識の側が改正で変わったら、ここが古いと鳴る。
 * 知識そのものは import しない (読むのは検査だけ。軽量版に 1 バイトも足さない)。
 *
 * ## 出す日付は「延びる前の日付」
 * 国税の期限は、土日・祝日に当たると次の開庁日まで延びる。ここでは暦どおりの日付を出す ——
 * 本当の期限より遅い日付を出すことは無い (早い側へ倒す)。その日が土日・祝日・年末年始の休みに
 * 当たるときは、行に 1 文を添える (祝日の判定は `japaneseHolidays.ts` —— 春分の日・秋分の日は見ない)。
 * 延びた後の日付は出さない (提出先ごとの決まりをここでは確かめていない)。
 *
 * ## 出さない物 (画面の断りが名指しする)
 * 中間申告・住民税・保険料の毎月の納付・賞与支払届・月額変更届は出さない (労働保険と社会保険は、
 * 年に 1 度の年度更新と算定基礎届だけを出す)。申告期限の延長・設立 1 年目・決算期の変更・
 * 月末でない決算日は扱わない (決算月の末日を事業年度の終わりとして数える)。
 */
import { isCalendarDate, parseIsoDate, utcMsFromParts } from '../../shared/isoDate';
import { closedDayLabel } from './japaneseHolidays';

export type DeadlineEntity = 'corporation' | 'sole-proprietor';

export const DEADLINE_ENTITIES: readonly DeadlineEntity[] = ['corporation', 'sole-proprietor'];

export const DEADLINE_ENTITY_LABEL: Readonly<Record<DeadlineEntity, string>> = Object.freeze({
  corporation: '法人',
  'sole-proprietor': '個人事業',
});

export type WithholdingMode = 'none' | 'monthly' | 'semiannual';

export const WITHHOLDING_MODES: readonly WithholdingMode[] = ['none', 'monthly', 'semiannual'];

export const WITHHOLDING_MODE_LABEL: Readonly<Record<WithholdingMode, string>> = Object.freeze({
  none: '給与や報酬を払っていない',
  monthly: '毎月納める',
  semiannual: '年 2 回にまとめて納める (納期の特例)',
});

/** 入っているか・いないかを選ぶ欄 (労働保険・社会保険)。 */
export type InsuranceChoice = 'no' | 'yes';

export const INSURANCE_CHOICES: readonly InsuranceChoice[] = ['no', 'yes'];

export const LABOR_INSURANCE_LABEL: Readonly<Record<InsuranceChoice, string>> = Object.freeze({
  no: '入っていない (従業員を雇っていない)',
  yes: '入っている (従業員を雇っている)',
});

export const SOCIAL_INSURANCE_LABEL: Readonly<Record<InsuranceChoice, string>> = Object.freeze({
  no: '入っていない',
  yes: '入っている (健康保険・厚生年金)',
});

/**
 * 法人税の中間申告が在るか。在るかどうかは前の事業年度の税額で決まり、この端末からは分からないので、利用者が選ぶ。
 */
export const CORP_INTERIM_LABEL: Readonly<Record<InsuranceChoice, string>> = Object.freeze({
  no: '無い (前の事業年度の法人税が 20 万円以下・設立 1 年目 など)',
  yes: '在る',
});

/** 従業員の住民税を給与から天引きして納めているか (特別徴収)。 */
export const RESIDENT_TAX_LABEL: Readonly<Record<InsuranceChoice, string>> = Object.freeze({
  no: '給与から天引きしていない',
  yes: '給与から天引きして、毎月納めている',
});

export const DEADLINE_IDS = [
  'corp-tax',
  'corp-consumption',
  'income-tax',
  'sole-consumption',
  'withholding-monthly',
  'withholding-first-half',
  'withholding-second-half',
  'withholding-slip',
  'depreciable-asset',
  'labor-insurance-renewal',
  'social-insurance-santei',
  'employment-insurance-enroll',
  'employment-insurance-enroll-2',
  'employment-insurance-enroll-3',
  'resident-tax-monthly',
  'statutory-reports',
  'corp-interim',
] as const;

export type DeadlineId = (typeof DEADLINE_IDS)[number];

/** 期限ごとの根拠 —— 確証済みの法務知識の id (検査が実在と本文を突き合わせる)。 */
export const DEADLINE_BASIS: Readonly<Record<DeadlineId, string>> = Object.freeze({
  'corp-tax': 'tax-corp-tax-return-deadline',
  'corp-consumption': 'tax-consumption-final-return',
  'income-tax': 'tax-filing-deadline',
  'sole-consumption': 'tax-filing-deadline',
  'withholding-monthly': 'tax-withholding',
  'withholding-first-half': 'tax-withholding-payment-special',
  'withholding-second-half': 'tax-withholding-payment-special',
  'withholding-slip': 'tax-withholding-slip',
  'depreciable-asset': 'tax-depreciable-asset-filing',
  'labor-insurance-renewal': 'labor-workers-comp',
  'social-insurance-santei': 'labor-standard-remuneration',
  'employment-insurance-enroll': 'labor-employment-insurance',
  'employment-insurance-enroll-2': 'labor-employment-insurance',
  'employment-insurance-enroll-3': 'labor-employment-insurance',
  'resident-tax-monthly': 'tax-special-collection-resident',
  'statutory-reports': 'tax-hotei-chosho-etax',
  'corp-interim': 'tax-corp-interim-return',
});

/**
 * 人を雇った日の欄 (3 人分まで) と、その欄から出す期限の id。
 * 欄ごとに id を分けるのは、「済んだ」を人ごとに付けるため (同じ月に雇った 2 人は期限の日付が同じ)。
 */
export const HIRE_SLOTS = Object.freeze([
  Object.freeze({ field: 'hiredOn', id: 'employment-insurance-enroll', label: '人を雇った日 (1 人目)' }),
  Object.freeze({ field: 'hiredOn2', id: 'employment-insurance-enroll-2', label: '人を雇った日 (2 人目)' }),
  Object.freeze({ field: 'hiredOn3', id: 'employment-insurance-enroll-3', label: '人を雇った日 (3 人目)' }),
] as const);

export type HireField = (typeof HIRE_SLOTS)[number]['field'];

/** 年に 1〜2 回の期限を知らせ始める日数と、「急ぎ」に変える日数。 */
export const DEADLINE_NOTICE_DAYS = 30;
export const DEADLINE_URGENT_DAYS = 7;
/** 毎月の期限 (源泉所得税) は、30 日前から出すと 1 年じゅう出たままになるので短くする。 */
export const MONTHLY_NOTICE_DAYS = 7;
export const MONTHLY_URGENT_DAYS = 3;

export const FISCAL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export interface DeadlineSettings {
  /** まだ選んでいなければ `null` (そのときは 1 件も出さない)。 */
  readonly entity: DeadlineEntity | null;
  /** 法人の決算月 (1〜12)。個人事業では使わない。 */
  readonly fiscalEndMonth: number | null;
  readonly withholding: WithholdingMode;
  /** 労働保険 (労災保険・雇用保険) に入っているか。 */
  readonly laborInsurance: InsuranceChoice;
  /** 社会保険 (健康保険・厚生年金) に入っているか。 */
  readonly socialInsurance: InsuranceChoice;
  /** 法人税の中間申告が在るか (法人のときだけ使う)。 */
  readonly corpInterim: InsuranceChoice;
  /** 従業員の住民税を給与から天引きして、毎月納めているか。 */
  readonly residentTax: InsuranceChoice;
  /**
   * 人を雇った日 (YYYY-MM-DD)・3 人分まで。入れていなければ `null`。
   * 労働保険に入っているときだけ使う (雇用保険の資格取得届の期限を、この日から数える)。
   */
  readonly hiredOn: string | null;
  readonly hiredOn2: string | null;
  readonly hiredOn3: string | null;
  /** 「済んだ」と押した期限 —— 期限の id → その期限の日付。日付が次の回へ進むと、また出る。 */
  readonly done: Readonly<Partial<Record<DeadlineId, string>>>;
}

export const EMPTY_DEADLINE_SETTINGS: DeadlineSettings = Object.freeze({
  entity: null,
  fiscalEndMonth: null,
  withholding: 'none',
  laborInsurance: 'no',
  socialInsurance: 'no',
  corpInterim: 'no',
  residentTax: 'no',
  hiredOn: null,
  hiredOn2: null,
  hiredOn3: null,
  done: Object.freeze({}),
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readDone(raw: unknown): DeadlineSettings['done'] {
  if (!isRecord(raw)) return {};
  const out: Partial<Record<DeadlineId, string>> = {};
  for (const id of DEADLINE_IDS) {
    const date = Object.hasOwn(raw, id) ? raw[id] : undefined;
    if (isCalendarDate(date)) out[id] = date;
  }
  return out;
}

/**
 * 保存値を読む。読めない欄は「選んでいない」へ倒す (欄ごと —— 1 欄が壊れても他は残す)。
 * 何を渡しても投げない。
 */
export function sanitizeDeadlineSettings(raw: unknown): DeadlineSettings {
  if (!isRecord(raw)) return EMPTY_DEADLINE_SETTINGS;
  const entity = DEADLINE_ENTITIES.find((e) => e === raw.entity) ?? null;
  const fiscalEndMonth = FISCAL_MONTHS.find((m) => m === raw.fiscalEndMonth) ?? null;
  const withholding = WITHHOLDING_MODES.find((m) => m === raw.withholding) ?? 'none';
  const laborInsurance = INSURANCE_CHOICES.find((c) => c === raw.laborInsurance) ?? 'no';
  const socialInsurance = INSURANCE_CHOICES.find((c) => c === raw.socialInsurance) ?? 'no';
  const corpInterim = INSURANCE_CHOICES.find((c) => c === raw.corpInterim) ?? 'no';
  const residentTax = INSURANCE_CHOICES.find((c) => c === raw.residentTax) ?? 'no';
  const hiredOn = isCalendarDate(raw.hiredOn) ? raw.hiredOn : null;
  const hiredOn2 = isCalendarDate(raw.hiredOn2) ? raw.hiredOn2 : null;
  const hiredOn3 = isCalendarDate(raw.hiredOn3) ? raw.hiredOn3 : null;
  return {
    entity,
    fiscalEndMonth,
    withholding,
    laborInsurance,
    socialInsurance,
    corpInterim,
    residentTax,
    hiredOn,
    hiredOn2,
    hiredOn3,
    done: readDone(raw.done),
  };
}

export type DeadlineLevel = 'now' | 'soon';

/** 期限の日が土曜・日曜のどちらに当たるか (祝日と年末年始は `Deadline.holiday` が持つ)。 */
export type DeadlineWeekend = 'sat' | 'sun';

export interface Deadline {
  readonly id: DeadlineId;
  /** 暦どおりの日付 (YYYY-MM-DD)。土日・祝日で延びる前の日付。 */
  readonly date: string;
  /** 暦どおりの日付が土曜・日曜なら、その曜日。平日なら `null`。 */
  readonly weekend: DeadlineWeekend | null;
  /**
   * 暦どおりの日付が祝日・振替休日・年末年始の休みなら、その名前 (文へそのまま入る形)。
   * 当たらない・分からない (春分の日と秋分の日の近く) なら `null`。
   */
  readonly holiday: string | null;
  readonly title: string;
  /** 当てはまる条件 (課税事業者だけ ほか)。無ければ `null`。 */
  readonly note: string | null;
  readonly basis: string;
  readonly daysLeft: number;
  /** 知らせる段階。まだ先なら `null`。 */
  readonly level: DeadlineLevel | null;
  readonly done: boolean;
}

interface Day {
  readonly y: number;
  readonly m: number;
  readonly d: number;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function isoOf(p: Day): string {
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

function daysBetween(from: Day, to: Day): number {
  return Math.round((utcMsFromParts(to.y, to.m, to.d) - utcMsFromParts(from.y, from.m, from.d)) / 86_400_000);
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
}

/** 毎年同じ月日の期限の、今日以後で最初の回。 */
function nextAnnual(today: Day, m: number, d: number): Day {
  const thisYear = { y: today.y, m, d };
  return daysBetween(today, thisYear) >= 0 ? thisYear : { y: today.y + 1, m, d };
}

/** 毎月 10 日の期限の、今日以後で最初の回。 */
function nextTenth(today: Day): Day {
  if (today.d <= 10) return { y: today.y, m: today.m, d: 10 };
  return today.m === 12 ? { y: today.y + 1, m: 1, d: 10 } : { y: today.y, m: today.m + 1, d: 10 };
}

/** 確定申告は決算月の 2 か月後、中間申告は 8 か月後の末日。 */
const FINAL_RETURN_MONTHS_AFTER = 2;
const INTERIM_RETURN_MONTHS_AFTER = 8;

/**
 * 法人の申告と納付の期限 —— 決算月の `monthsAfter` か月後の末日。
 * - 確定申告: 事業年度が終わった日の翌日から 2 か月以内。決算月の末日を事業年度の終わりとして数えるので
 *   「決算月の 2 か月後の末日」になる (3 月決算 → 5 月 31 日・11 月決算 → 翌年 1 月 31 日・12 月決算 → 翌年 2 月末日)。
 * - 中間申告: 事業年度が始まった日から 6 か月を経過した日から 2 か月以内。事業年度は決算月の翌月 1 日に始まるので
 *   「決算月の 8 か月後の末日」になる (3 月決算 → 4 月 1 日に始まり、10 月 1 日から 2 か月以内 → 11 月 30 日)。
 * 毎年同じ月の末日に来るので、今日以後で最初のその日を返す (末日はうるう年で変わるので年ごとに数える)。
 */
function nextCorporateDue(today: Day, fiscalEndMonth: number, monthsAfter: number): Day {
  const month = ((fiscalEndMonth + monthsAfter - 1) % 12) + 1;
  const thisYear = { y: today.y, m: month, d: daysInMonth(today.y, month) };
  return daysBetween(today, thisYear) >= 0 ? thisYear : { y: today.y + 1, m: month, d: daysInMonth(today.y + 1, month) };
}

/**
 * 雇用保険の資格取得届の期限 —— 被保険者になった日 (ふつうは雇った日) の属する月の、翌月 10 日。
 * 毎年くり返す期限ではないので、今日より前の日付になることがある (過ぎたことを言う)。
 */
function enrollmentDue(hiredOn: string | null): { readonly hired: Day; readonly due: Day } | null {
  // 入れていない (`null`) も、暦に無い綴りも、`parseIsoDate` が同じく `null` を返す (分けて確かめない)。
  const h = parseIsoDate(hiredOn);
  if (h === null || h.day === null) return null;
  const due = h.month === 12 ? { y: h.year + 1, m: 1, d: 10 } : { y: h.year, m: h.month + 1, d: 10 };
  return { hired: { y: h.year, m: h.month, d: h.day }, due };
}

interface Candidate {
  readonly id: DeadlineId;
  readonly day: Day;
  readonly title: string;
  readonly note: string | null;
  readonly monthly: boolean;
}

function candidates(s: DeadlineSettings, today: Day): readonly Candidate[] {
  const consumptionNote = '消費税を納める事業者 (課税事業者) だけです。';
  const out: Candidate[] = [];
  if (s.entity === 'corporation' && s.fiscalEndMonth !== null) {
    const day = nextCorporateDue(today, s.fiscalEndMonth, FINAL_RETURN_MONTHS_AFTER);
    out.push({ id: 'corp-tax', day, title: '法人税の確定申告と納付', note: null, monthly: false });
    out.push({ id: 'corp-consumption', day, title: '消費税の確定申告と納付', note: consumptionNote, monthly: false });
    if (s.corpInterim === 'yes') {
      out.push({
        id: 'corp-interim',
        day: nextCorporateDue(today, s.fiscalEndMonth, INTERIM_RETURN_MONTHS_AFTER),
        title: '法人税の中間申告と納付',
        note: '事業年度が 6 か月以下の場合は要りません。出さなくても税額は決まるので、納付だけは遅れないようにします。',
        monthly: false,
      });
    }
  }
  if (s.entity === 'sole-proprietor') {
    out.push({ id: 'income-tax', day: nextAnnual(today, 3, 15), title: '所得税の確定申告と納付', note: null, monthly: false });
    out.push({ id: 'sole-consumption', day: nextAnnual(today, 3, 31), title: '消費税の確定申告と納付', note: consumptionNote, monthly: false });
  }
  // 毎月 10 日の期限 (源泉所得税・住民税) は、前の月に差し引いた分を納める。
  const tenth = nextTenth(today);
  const withheldMonth = tenth.m === 1 ? 12 : tenth.m - 1;
  if (s.withholding === 'monthly') {
    out.push({ id: 'withholding-monthly', day: tenth, title: `源泉所得税の納付 (${withheldMonth} 月に差し引いた分)`, note: null, monthly: true });
  }
  if (s.residentTax === 'yes') {
    out.push({
      id: 'resident-tax-monthly',
      day: tenth,
      title: `住民税の納入 (${withheldMonth} 月に給与から差し引いた分)`,
      note: '従業員が住む市区町村へ納めます。毎月納めていない場合は、この日付ではありません。',
      monthly: true,
    });
  }
  if (s.withholding === 'semiannual') {
    out.push({ id: 'withholding-first-half', day: nextAnnual(today, 7, 10), title: '源泉所得税の納付 (1〜6 月に差し引いた分)', note: null, monthly: false });
    out.push({ id: 'withholding-second-half', day: nextAnnual(today, 1, 20), title: '源泉所得税の納付 (7〜12 月に差し引いた分)', note: null, monthly: false });
  }
  if (s.withholding !== 'none') {
    out.push({ id: 'withholding-slip', day: nextAnnual(today, 1, 31), title: '源泉徴収票を本人へ渡す', note: '給与を払った相手ごとに作ります。', monthly: false });
    out.push({
      id: 'statutory-reports',
      day: nextAnnual(today, 1, 31),
      title: '法定調書の提出 (税務署へ)',
      note: '前の年に払った給与や報酬についての、主な法定調書の期限です。',
      monthly: false,
    });
  }
  out.push({ id: 'depreciable-asset', day: nextAnnual(today, 1, 31), title: '償却資産の申告 (市町村へ)', note: '事業用の機械や備品を持っている場合です。', monthly: false });
  if (s.laborInsurance === 'yes') {
    out.push({ id: 'labor-insurance-renewal', day: nextAnnual(today, 7, 10), title: '労働保険の年度更新 (保険料の申告と納付)', note: '受付は 6 月 1 日からです。', monthly: false });
  }
  if (s.socialInsurance === 'yes') {
    out.push({ id: 'social-insurance-santei', day: nextAnnual(today, 7, 10), title: '社会保険の算定基礎届', note: '受付は 7 月 1 日からです。4〜6 月に払った報酬を届け出ます。', monthly: false });
  }
  if (s.laborInsurance === 'yes') {
    // 同じ日に雇った人は 1 行にまとめる (題が同じ行を 2 つ並べない)。
    const seen = new Set<string>();
    for (const slot of HIRE_SLOTS) {
      const enroll = enrollmentDue(s[slot.field]);
      if (enroll === null || seen.has(isoOf(enroll.hired))) continue;
      seen.add(isoOf(enroll.hired));
      out.push({
        id: slot.id,
        day: enroll.due,
        title: `雇用保険の資格取得届 (${enroll.hired.m} 月 ${enroll.hired.d} 日に雇った人の分)`,
        note: '週 20 時間以上働き、31 日以上の雇用が見込まれる人が対象です。ハローワークへ出します。',
        monthly: false,
      });
    }
  }
  return out;
}

function weekendOf(d: Day): DeadlineWeekend | null {
  const dow = new Date(utcMsFromParts(d.y, d.m, d.d)).getUTCDay();
  if (dow === 6) return 'sat';
  return dow === 0 ? 'sun' : null;
}

function levelOf(daysLeft: number, monthly: boolean): DeadlineLevel | null {
  if (daysLeft <= (monthly ? MONTHLY_URGENT_DAYS : DEADLINE_URGENT_DAYS)) return 'now';
  return daysLeft <= (monthly ? MONTHLY_NOTICE_DAYS : DEADLINE_NOTICE_DAYS) ? 'soon' : null;
}

/**
 * 今日以後で最初に来る期限を、近い順に並べる (同じ日は上の定義の順)。
 * 雇った日から数える期限だけは、今日より前になることがある (残りの日数が負 —— いちばん上に並ぶ)。
 * 法人か個人事業かを選んでいない・今日の日付が読めないときは 1 件も出さない。
 */
export function upcomingDeadlines(settings: DeadlineSettings, today: string): readonly Deadline[] {
  const t = parseIsoDate(today);
  if (settings.entity === null || t === null || t.day === null) return [];
  const day: Day = { y: t.year, m: t.month, d: t.day };
  return candidates(settings, day)
    .map((c): Deadline => {
      const date = isoOf(c.day);
      const daysLeft = daysBetween(day, c.day);
      return {
        id: c.id,
        date,
        weekend: weekendOf(c.day),
        holiday: closedDayLabel(c.day.y, c.day.m, c.day.d),
        title: c.title,
        note: c.note,
        basis: DEADLINE_BASIS[c.id],
        daysLeft,
        level: levelOf(daysLeft, c.monthly),
        done: settings.done[c.id] === date,
      };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

export interface DeadlineAlert {
  /** 知らせる期限のうち、いちばん近い物。 */
  readonly deadline: Deadline;
  /** ほかに知らせる段階に入っている期限の数。 */
  readonly others: number;
}

/** 「今やること」へ渡す 1 件 —— 済んでいない・知らせる段階に入った期限のうち、いちばん近い物。 */
export function deadlineAlert(deadlines: readonly Deadline[]): DeadlineAlert | null {
  const due = deadlines.filter((d) => !d.done && d.level !== null);
  const first = due[0];
  return first === undefined ? null : { deadline: first, others: due.length - 1 };
}

/**
 * 残りの日数の文。整数でない値 (NaN・小数) には日数を名乗らない (「あと NaN 日」と刷らない)。
 * 負の値は、過ぎた日数として言う (「あと -3 日」と刷らない)。
 */
export function deadlineDaysText(daysLeft: number): string {
  if (!Number.isInteger(daysLeft)) return '残りの日数が読めません';
  if (daysLeft < 0) return `${-daysLeft} 日過ぎています`;
  return daysLeft === 0 ? '今日が期限です' : `あと ${daysLeft} 日`;
}

/**
 * 期限の日が土日・祝日・年末年始の休みに当たるときに、その行へ添える 1 文。どれにも当たらなければ `null`。
 * 曜日と祝日は暦の事実なので言い切る。延びた後の日付は出さない (提出先ごとの決まりを
 * ここでは確かめていない) —— 確かめる先を言う。
 */
export function deadlineClosedText(weekend: DeadlineWeekend | null, holiday: string | null): string | null {
  const tail = '延びた後の期限は、提出先に確かめてください。';
  if (weekend === null) return holiday === null ? null : `この日は${holiday}です。${tail}`;
  const dayName = weekend === 'sat' ? '土曜日' : '日曜日';
  return holiday === null ? `この日は${dayName}です。${tail}` : `この日は${dayName}で、${holiday}でもあります。${tail}`;
}

/** 「済んだ」を押した・戻した後の設定。 */
export function withDeadlineDone(settings: DeadlineSettings, d: Pick<Deadline, 'id' | 'date'>, done: boolean): DeadlineSettings {
  const rest = Object.fromEntries(Object.entries(settings.done).filter(([id]) => id !== d.id));
  return { ...settings, done: done ? { ...rest, [d.id]: d.date } : rest };
}

export type DeadlineChoice = 'entity' | 'fiscalEndMonth' | 'corpInterim' | 'withholding' | 'residentTax' | 'laborInsurance' | 'socialInsurance' | HireField;

/**
 * 選ぶ欄 (select) と日付の欄の値を設定へ入れる。値は画面の文字列のまま受け、ここで読む
 * (一覧に無い値・暦に無い日付・空は「選んでいない」へ倒れる)。
 * 雇った日を変えたら、その欄の雇用保険の資格取得届の「済んだ」は外す (別の人の届出なので、前の印を引き継がない ——
 * 同じ月に雇った別の人は期限の日付が同じで、日付だけでは見分けられない)。ほかの欄の印は動かさない。
 */
export function withDeadlineChoice(settings: DeadlineSettings, field: DeadlineChoice, value: string): DeadlineSettings {
  if (field === 'fiscalEndMonth') {
    return { ...settings, fiscalEndMonth: FISCAL_MONTHS.find((m) => String(m) === value) ?? null };
  }
  const slot = HIRE_SLOTS.find((h) => h.field === field);
  if (slot !== undefined) {
    const done = Object.fromEntries(Object.entries(settings.done).filter(([id]) => id !== slot.id));
    return sanitizeDeadlineSettings({ ...settings, [field]: value, done });
  }
  return sanitizeDeadlineSettings({ ...settings, [field]: value });
}

export interface HireSlotView {
  readonly field: HireField;
  readonly label: string;
  /** 日付の欄へそのまま入れる値 (入れていなければ空)。 */
  readonly value: string;
}

/**
 * 画面に出す「人を雇った日」の欄。労働保険に入っているときだけ出す。
 * 2 人目・3 人目の欄は、1 つ前の欄か自分の欄に日付が在るときに出す (最初から 3 つ並べない)。
 */
export function visibleHireSlots(settings: DeadlineSettings): readonly HireSlotView[] {
  if (settings.laborInsurance !== 'yes') return [];
  const out: HireSlotView[] = [];
  let previousFilled = true;
  for (const slot of HIRE_SLOTS) {
    const value = settings[slot.field];
    if (previousFilled || value !== null) out.push({ field: slot.field, label: slot.label, value: value ?? '' });
    previousFilled = value !== null;
  }
  return out;
}

export const DEADLINE_UNSET_NOTE = '法人か個人事業かを選ぶと、申告と納付の期限を出します。';

export const DEADLINE_FISCAL_MONTH_NOTE = '決算月を選ぶと、法人税と消費税の期限を出します。';

export const DEADLINE_WEEKEND_NOTE =
  '日付は暦どおりです。国税の期限は、土日・祝日に当たると次の開庁日まで延びます (ここに出るのは、延びる前の日付です)。';

export const DEADLINE_SCOPE_NOTE =
  'ここに出るのは、法人税・消費税・所得税の確定申告、法人税の中間申告 (在ると選んだとき)、'
  + '源泉所得税の納付、源泉徴収票、法定調書の提出、償却資産の申告、'
  + '住民税の納入 (給与から天引きした分)、'
  + '労働保険の年度更新、社会保険の算定基礎届、雇用保険の資格取得届 (雇った日を入れたとき) だけです。'
  + '消費税の中間申告・所得税の予定納税・自分で納める住民税・保険料の毎月の納付・賞与支払届・月額変更届の期限は出ません。'
  + '申告期限の延長を届け出ている場合、設立 1 年目、決算期を変えた年、決算日が月末でない場合は、日付が変わります。'
  + '正確な期限は、税理士・社会保険労務士か、税務署・労働局・年金事務所に確かめてください。';
