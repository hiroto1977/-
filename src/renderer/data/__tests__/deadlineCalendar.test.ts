/**
 * 期限のカレンダー (`data/deadlineCalendar.ts`) —— 設定の読み・日付の境目・知らせる段階・根拠。
 *
 * 今日の日付は引数で渡す (壁時計に依らない)。日付と文は値ごと留める。
 * 根拠は確証済みの法務知識の本文と突き合わせる (知識が改正で変わったら、ここが鳴る)。
 */
import { describe, expect, it } from 'vitest';
import { rereadModule } from '../../../shared/__tests__/rereadModule';
import { VERIFIED_COMPLIANCE } from '../complianceKnowledge';
import { verifyClaim } from '../sourceVerification';
import {
  DEADLINE_BASIS,
  DEADLINE_IDS,
  DEADLINE_WEEKEND_NOTE,
  EMPTY_DEADLINE_SETTINGS,
  deadlineAlert,
  deadlineClosedText,
  deadlineDaysText,
  sanitizeDeadlineSettings,
  upcomingDeadlines,
  visibleHireSlots,
  withDeadlineChoice,
  withDeadlineDone,
  type Deadline,
  type DeadlineId,
  type DeadlineSettings,
} from '../deadlineCalendar';

const settings = (patch: Partial<DeadlineSettings>): DeadlineSettings => ({ ...EMPTY_DEADLINE_SETTINGS, ...patch });
const corp = (fiscalEndMonth: number | null, patch: Partial<DeadlineSettings> = {}): DeadlineSettings =>
  settings({ entity: 'corporation', fiscalEndMonth, ...patch });
const sole = (patch: Partial<DeadlineSettings> = {}): DeadlineSettings => settings({ entity: 'sole-proprietor', ...patch });

const list = (s: DeadlineSettings, today: string): string[] => upcomingDeadlines(s, today).map((d) => `${d.id} ${d.date}`);
const one = (s: DeadlineSettings, today: string, id: DeadlineId): Deadline => {
  const d = upcomingDeadlines(s, today).find((x) => x.id === id);
  if (d === undefined) throw new Error(`${id} が一覧に無い (${list(s, today).join(', ')})`);
  return d;
};

describe('設定の読み (何を渡しても投げない)', () => {
  it('物でない値は「選んでいない」', () => {
    for (const raw of [null, undefined, 'x', 42, true, [], [{ entity: 'corporation' }]]) {
      expect(sanitizeDeadlineSettings(raw)).toEqual({ entity: null, fiscalEndMonth: null, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    }
  });

  it('読める欄はそのまま受ける', () => {
    expect(
      sanitizeDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'semiannual', done: { 'corp-tax': '2027-05-31' } }),
    ).toEqual({
      entity: 'corporation',
      fiscalEndMonth: 3,
      withholding: 'semiannual',
      laborInsurance: 'no',
      socialInsurance: 'no', corpInterim: 'no', residentTax: 'no',
      hiredOn: null, hiredOn2: null, hiredOn3: null,
      done: { 'corp-tax': '2027-05-31' },
    });
    expect(sanitizeDeadlineSettings({ entity: 'sole-proprietor', withholding: 'monthly', laborInsurance: 'yes', socialInsurance: 'yes' })).toEqual({
      entity: 'sole-proprietor',
      fiscalEndMonth: null,
      withholding: 'monthly',
      laborInsurance: 'yes',
      socialInsurance: 'yes', corpInterim: 'no', residentTax: 'no',
      hiredOn: null, hiredOn2: null, hiredOn3: null,
      done: {},
    });
    // 2 つの欄は別々に読む (片方だけ「入っている」)。
    expect(sanitizeDeadlineSettings({ laborInsurance: 'yes' })).toMatchObject({ laborInsurance: 'yes', socialInsurance: 'no' });
    expect(sanitizeDeadlineSettings({ socialInsurance: 'yes' })).toMatchObject({ laborInsurance: 'no', socialInsurance: 'yes' });
  });

  it('読めない欄だけを倒す (他の欄は残す)', () => {
    expect(sanitizeDeadlineSettings({ entity: 'company', fiscalEndMonth: 3, withholding: 'monthly' })).toEqual({
      entity: null,
      fiscalEndMonth: 3,
      withholding: 'monthly',
      laborInsurance: 'no',
      socialInsurance: 'no', corpInterim: 'no', residentTax: 'no',
      hiredOn: null, hiredOn2: null, hiredOn3: null,
      done: {},
    });
    expect(sanitizeDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'weekly' }).withholding).toBe('none');
    for (const bad of [true, 1, 'はい', 'YES', null]) {
      expect(sanitizeDeadlineSettings({ laborInsurance: bad, socialInsurance: bad })).toMatchObject({ laborInsurance: 'no', socialInsurance: 'no' });
    }
  });

  it('決算月は 1〜12 の整数だけ', () => {
    for (const ok of [1, 12]) expect(sanitizeDeadlineSettings({ fiscalEndMonth: ok }).fiscalEndMonth).toBe(ok);
    for (const bad of [0, 13, 1.5, '3', Number.NaN, null, -1]) {
      expect(sanitizeDeadlineSettings({ fiscalEndMonth: bad }).fiscalEndMonth).toBeNull();
    }
  });

  it('済んだ印は、知っている期限 × 暦に在る日付だけを受ける', () => {
    const inherited: unknown = Object.create({ 'corp-tax': '2027-05-31' });
    expect(sanitizeDeadlineSettings({ done: inherited }).done).toEqual({});
    expect(
      sanitizeDeadlineSettings({
        done: { 'corp-tax': '2027-05-31', 'income-tax': '2027-02-31', 'withholding-slip': 20270131, unknown: '2027-01-31' },
      }).done,
    ).toEqual({ 'corp-tax': '2027-05-31' });
    for (const bad of ['x', 3, null, ['corp-tax']]) expect(sanitizeDeadlineSettings({ done: bad }).done).toEqual({});
  });
});

describe('出さない場面', () => {
  it('法人か個人事業かを選んでいなければ 1 件も出さない (源泉所得税だけ選んでいても)', () => {
    expect(upcomingDeadlines(settings({ withholding: 'monthly' }), '2026-12-10')).toEqual([]);
  });

  it('今日の日付が読めなければ 1 件も出さない', () => {
    for (const today of ['', 'x', '2026-12', '2026-13-01', '2026-02-30']) expect(upcomingDeadlines(corp(3), today)).toEqual([]);
  });

  it('法人で決算月が未選択なら、法人税と消費税は出さない (償却資産は出す)', () => {
    expect(list(corp(null), '2026-12-10')).toEqual(['depreciable-asset 2027-01-31']);
  });

  it('給与や報酬を払っていなければ、源泉所得税と源泉徴収票は出さない', () => {
    expect(list(sole(), '2026-12-10')).toEqual(['depreciable-asset 2027-01-31', 'income-tax 2027-03-15', 'sole-consumption 2027-03-31']);
  });
});

describe('法人 —— 決算月の 2 か月後の末日', () => {
  it('3 月決算は 5 月 31 日。一覧は中身ごと留める', () => {
    expect(upcomingDeadlines(corp(3), '2026-12-10')).toEqual([
      {
        id: 'depreciable-asset',
        date: '2027-01-31',
        weekend: 'sun',
        holiday: null,
        title: '償却資産の申告 (市町村へ)',
        note: '事業用の機械や備品を持っている場合です。',
        basis: 'tax-depreciable-asset-filing',
        daysLeft: 52,
        level: null,
        done: false,
      },
      {
        id: 'corp-tax',
        date: '2027-05-31',
        weekend: null,
        holiday: null,
        title: '法人税の確定申告と納付',
        note: null,
        basis: 'tax-corp-tax-return-deadline',
        daysLeft: 172,
        level: null,
        done: false,
      },
      {
        id: 'corp-consumption',
        date: '2027-05-31',
        weekend: null,
        holiday: null,
        title: '消費税の確定申告と納付',
        note: '消費税を納める事業者 (課税事業者) だけです。',
        basis: 'tax-consumption-final-return',
        daysLeft: 172,
        level: null,
        done: false,
      },
    ]);
  });

  it('12 か月ぶんの決算月 (今日 = 2027-03-01)', () => {
    const due = (m: number): string => one(corp(m), '2027-03-01', 'corp-tax').date;
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(due)).toEqual([
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
      '2027-06-30',
      '2027-07-31',
      '2027-08-31',
      '2027-09-30',
      '2027-10-31',
      '2027-11-30',
      '2027-12-31',
      '2028-01-31',
      '2028-02-29',
    ]);
  });

  it('11・12 月決算は、前の年に終わった事業年度の期限が今年に来る', () => {
    expect(one(corp(12), '2027-01-15', 'corp-tax')).toMatchObject({ date: '2027-02-28', daysLeft: 44 });
    expect(one(corp(11), '2027-01-31', 'corp-tax')).toMatchObject({ date: '2027-01-31', daysLeft: 0, level: 'now' });
    expect(one(corp(11), '2027-02-01', 'corp-tax').date).toBe('2028-01-31');
  });

  it('期限の当日は今年の回・翌日からは次の回', () => {
    expect(one(corp(10), '2026-12-31', 'corp-tax')).toMatchObject({ date: '2026-12-31', daysLeft: 0 });
    expect(one(corp(10), '2027-01-01', 'corp-tax').date).toBe('2027-12-31');
    expect(one(corp(3), '2027-05-31', 'corp-consumption').date).toBe('2027-05-31');
    expect(one(corp(3), '2027-06-01', 'corp-consumption').date).toBe('2028-05-31');
  });

  it('2 月末日はうるう年で変わる (4 年ごと・100 年ごとは平年・400 年ごとはうるう年)', () => {
    expect(one(corp(12), '2028-01-10', 'corp-tax').date).toBe('2028-02-29');
    expect(one(corp(12), '2027-01-10', 'corp-tax').date).toBe('2027-02-28');
    expect(one(corp(12), '2100-01-10', 'corp-tax').date).toBe('2100-02-28');
    expect(one(corp(12), '2000-01-10', 'corp-tax').date).toBe('2000-02-29');
  });

  it('個人事業の期限は出さない', () => {
    const ids = upcomingDeadlines(corp(3), '2026-12-10').map((d) => d.id);
    expect(ids).not.toContain('income-tax');
    expect(ids).not.toContain('sole-consumption');
    // 標本: 個人事業なら出る。
    expect(upcomingDeadlines(sole(), '2026-12-10').map((d) => d.id)).toContain('income-tax');
  });
});

describe('個人事業 —— 所得税は 3 月 15 日・消費税は 3 月 31 日', () => {
  it('当日は今年の回・翌日からは翌年の回', () => {
    expect(one(sole(), '2027-03-15', 'income-tax')).toMatchObject({
      date: '2027-03-15',
      weekend: null,
      holiday: null,
      title: '所得税の確定申告と納付',
      daysLeft: 0,
      level: 'now',
      note: null,
      basis: 'tax-filing-deadline',
    });
    expect(one(sole(), '2027-03-16', 'income-tax').date).toBe('2028-03-15');
    expect(one(sole(), '2027-03-15', 'sole-consumption')).toMatchObject({
      date: '2027-03-31',
      weekend: null,
      holiday: null,
      daysLeft: 16,
      level: 'soon',
      title: '消費税の確定申告と納付',
      note: '消費税を納める事業者 (課税事業者) だけです。',
      basis: 'tax-filing-deadline',
    });
    expect(one(sole(), '2027-04-01', 'sole-consumption').date).toBe('2028-03-31');
  });

  it('決算月を持っていても、法人の期限は出さない', () => {
    const ids = upcomingDeadlines(sole({ fiscalEndMonth: 3 }), '2026-12-10').map((d) => d.id);
    expect(ids).not.toContain('corp-tax');
    // 標本: 法人なら出る。
    expect(upcomingDeadlines(corp(3), '2026-12-10').map((d) => d.id)).toContain('corp-tax');
  });
});

describe('源泉所得税', () => {
  it('毎月納める: 10 日までは今月の 10 日・11 日からは来月の 10 日 (差し引いた月を名乗る)', () => {
    const s = sole({ withholding: 'monthly' });
    expect(one(s, '2026-12-10', 'withholding-monthly')).toEqual({
      id: 'withholding-monthly',
      date: '2026-12-10',
      weekend: null,
      holiday: null,
      title: '源泉所得税の納付 (11 月に差し引いた分)',
      note: null,
      basis: 'tax-withholding',
      daysLeft: 0,
      level: 'now',
      done: false,
    });
    expect(one(s, '2026-12-11', 'withholding-monthly')).toMatchObject({ date: '2027-01-10', title: '源泉所得税の納付 (12 月に差し引いた分)', daysLeft: 30, level: null });
    expect(one(s, '2027-01-11', 'withholding-monthly')).toMatchObject({ date: '2027-02-10', title: '源泉所得税の納付 (1 月に差し引いた分)' });
    expect(one(s, '2027-01-01', 'withholding-monthly').date).toBe('2027-01-10');
  });

  it('毎月の期限は 7 日前から知らせ、3 日前から急ぎ', () => {
    const s = sole({ withholding: 'monthly' });
    const level = (today: string) => one(s, today, 'withholding-monthly').level;
    expect(level('2027-01-02')).toBeNull();
    expect(level('2027-01-03')).toBe('soon');
    expect(level('2027-01-06')).toBe('soon');
    expect(level('2027-01-07')).toBe('now');
  });

  it('年 2 回: 7 月 10 日と 1 月 20 日', () => {
    const s = corp(3, { withholding: 'semiannual' });
    expect(one(s, '2027-01-20', 'withholding-second-half')).toMatchObject({
      date: '2027-01-20',
      weekend: null,
      holiday: null,
      title: '源泉所得税の納付 (7〜12 月に差し引いた分)',
      basis: 'tax-withholding-payment-special',
      note: null,
    });
    expect(one(s, '2027-01-21', 'withholding-second-half').date).toBe('2028-01-20');
    expect(one(s, '2027-01-21', 'withholding-first-half')).toMatchObject({
      date: '2027-07-10',
      weekend: 'sat',
      holiday: null,
      title: '源泉所得税の納付 (1〜6 月に差し引いた分)',
      basis: 'tax-withholding-payment-special',
      note: null,
    });
    expect(one(s, '2027-07-11', 'withholding-first-half').date).toBe('2028-07-10');
    expect(upcomingDeadlines(s, '2027-01-21').map((d) => d.id)).not.toContain('withholding-monthly');
  });

  it('給与を払っていれば、源泉徴収票 (1 月 31 日) も出す', () => {
    for (const withholding of ['monthly', 'semiannual'] as const) {
      expect(one(sole({ withholding }), '2026-12-10', 'withholding-slip')).toEqual({
        id: 'withholding-slip',
        date: '2027-01-31',
        weekend: 'sun',
        holiday: null,
        title: '源泉徴収票を本人へ渡す',
        note: '給与を払った相手ごとに作ります。',
        basis: 'tax-withholding-slip',
        daysLeft: 52,
        level: null,
        done: false,
      });
    }
    expect(upcomingDeadlines(sole({ withholding: 'monthly' }), '2026-12-10').map((d) => d.id)).not.toContain('withholding-first-half');
  });
});

describe('労働保険と社会保険 —— どちらも 7 月 10 日', () => {
  it('入っていなければ出さない (既定)', () => {
    expect(list(sole(), '2027-06-01')).not.toContain('labor-insurance-renewal 2027-07-10');
    expect(list(sole(), '2027-06-01').some((l) => l.startsWith('labor-insurance-renewal') || l.startsWith('social-insurance-santei'))).toBe(false);
  });

  it('労働保険に入っていれば、年度更新を出す (社会保険の届は出さない)', () => {
    expect(one(sole({ laborInsurance: 'yes' }), '2027-06-01', 'labor-insurance-renewal')).toEqual({
      id: 'labor-insurance-renewal',
      date: '2027-07-10',
      weekend: 'sat',
      holiday: null,
      title: '労働保険の年度更新 (保険料の申告と納付)',
      note: '受付は 6 月 1 日からです。',
      basis: 'labor-workers-comp',
      daysLeft: 39,
      level: null,
      done: false,
    });
    expect(list(sole({ laborInsurance: 'yes' }), '2027-06-01').some((l) => l.startsWith('social-insurance-santei'))).toBe(false);
  });

  it('社会保険に入っていれば、算定基礎届を出す (労働保険の年度更新は出さない)', () => {
    expect(one(corp(3, { socialInsurance: 'yes' }), '2027-06-01', 'social-insurance-santei')).toEqual({
      id: 'social-insurance-santei',
      date: '2027-07-10',
      weekend: 'sat',
      holiday: null,
      title: '社会保険の算定基礎届',
      note: '受付は 7 月 1 日からです。4〜6 月に払った報酬を届け出ます。',
      basis: 'labor-standard-remuneration',
      daysLeft: 39,
      level: null,
      done: false,
    });
    expect(list(corp(3, { socialInsurance: 'yes' }), '2027-06-01').some((l) => l.startsWith('labor-insurance-renewal'))).toBe(false);
  });

  it('当日は今年の回・翌日からは翌年の回', () => {
    const both = sole({ laborInsurance: 'yes', socialInsurance: 'yes' });
    expect(one(both, '2027-07-10', 'labor-insurance-renewal')).toMatchObject({ date: '2027-07-10', daysLeft: 0, level: 'now' });
    expect(one(both, '2027-07-11', 'labor-insurance-renewal').date).toBe('2028-07-10');
    expect(one(both, '2027-07-10', 'social-insurance-santei')).toMatchObject({ date: '2027-07-10', daysLeft: 0, level: 'now' });
    expect(one(both, '2027-07-11', 'social-insurance-santei').date).toBe('2028-07-10');
  });

  it('事業の形を選んでいなければ出さない (保険だけ選んでいても)', () => {
    expect(upcomingDeadlines(settings({ laborInsurance: 'yes', socialInsurance: 'yes' }), '2027-06-01')).toEqual([]);
  });
});

describe('土曜・日曜に当たる期限', () => {
  it('曜日は暦から出す (土曜・日曜・平日)', () => {
    // 2027-07-10 は土曜・2027-01-31 は日曜・2027-05-31 は月曜。
    expect(one(sole({ laborInsurance: 'yes' }), '2027-06-01', 'labor-insurance-renewal').weekend).toBe('sat');
    expect(one(sole(), '2027-01-05', 'depreciable-asset').weekend).toBe('sun');
    expect(one(corp(3), '2027-04-01', 'corp-tax').weekend).toBeNull();
    // 金曜 (2026-07-10) と月曜 (2028-07-10) は平日 —— 土日の隣を取り違えない。
    expect(one(sole({ laborInsurance: 'yes' }), '2026-06-01', 'labor-insurance-renewal')).toMatchObject({ date: '2026-07-10', weekend: null });
    expect(one(sole({ laborInsurance: 'yes' }), '2027-07-11', 'labor-insurance-renewal')).toMatchObject({ date: '2028-07-10', weekend: null });
    // 日曜 (2022-07-10) の隣: 土曜 (2021-07-10) も別に見る。
    expect(one(sole({ laborInsurance: 'yes' }), '2022-07-01', 'labor-insurance-renewal')).toMatchObject({ date: '2022-07-10', weekend: 'sun' });
    expect(one(sole({ laborInsurance: 'yes' }), '2021-07-01', 'labor-insurance-renewal')).toMatchObject({ date: '2021-07-10', weekend: 'sat' });
  });

  it('日付は動かさない (延びた後の日付を出さない)', () => {
    const d = one(sole({ laborInsurance: 'yes' }), '2027-06-01', 'labor-insurance-renewal');
    expect(d.date).toBe('2027-07-10');
    expect(d.daysLeft).toBe(39);
  });

  it('行に添える文は、曜日を言い切り、確かめる先を言う', () => {
    expect(deadlineClosedText('sat', null)).toBe('この日は土曜日です。延びた後の期限は、提出先に確かめてください。');
    expect(deadlineClosedText('sun', null)).toBe('この日は日曜日です。延びた後の期限は、提出先に確かめてください。');
  });
});

describe('祝日・年末年始の休みに当たる期限', () => {
  const monthly = (): DeadlineSettings => sole({ withholding: 'monthly' });

  it('毎月 10 日が成人の日・スポーツの日に当たる年は、その名前を持つ', () => {
    // 2028-01-10 は第 2 月曜 (成人の日)・2033-10-10 は第 2 月曜 (スポーツの日)。
    expect(one(monthly(), '2028-01-05', 'withholding-monthly')).toMatchObject({ date: '2028-01-10', weekend: null, holiday: '祝日「成人の日」' });
    expect(one(monthly(), '2033-10-05', 'withholding-monthly')).toMatchObject({ date: '2033-10-10', weekend: null, holiday: '祝日「スポーツの日」' });
    // 対照: 2027-01-10 は日曜 (成人の日は翌 11 日) —— 祝日とは言わない。
    expect(one(monthly(), '2027-01-05', 'withholding-monthly')).toMatchObject({ date: '2027-01-10', weekend: 'sun', holiday: null });
  });

  it('2 月決算の法人の期限 (4 月 30 日) が振替休日に当たる年', () => {
    // 2029-04-29 (昭和の日) が日曜 → 4 月 30 日は振替休日。
    expect(one(corp(2), '2029-04-01', 'corp-tax')).toMatchObject({ date: '2029-04-30', weekend: null, holiday: '振替休日' });
    expect(one(corp(2), '2029-04-01', 'corp-consumption').holiday).toBe('振替休日');
    expect(one(corp(2), '2027-04-01', 'corp-tax')).toMatchObject({ date: '2027-04-30', weekend: null, holiday: null });
  });

  it('10 月決算の法人の期限 (12 月 31 日) は、毎年、年末年始の休みに当たる', () => {
    const yearEnd = '年末年始 (12 月 29 日〜1 月 3 日) の休み';
    expect(one(corp(10), '2027-12-01', 'corp-tax')).toMatchObject({ date: '2027-12-31', weekend: null, holiday: yearEnd });
    // 2028-12-31 は日曜 —— 曜日と休みの両方を持つ。
    expect(one(corp(10), '2028-12-01', 'corp-tax')).toMatchObject({ date: '2028-12-31', weekend: 'sun', holiday: yearEnd });
  });

  it('当たらない期限は null (平日の 3 月 15 日・7 月 10 日)', () => {
    expect(one(sole(), '2027-03-01', 'income-tax')).toMatchObject({ date: '2027-03-15', weekend: null, holiday: null });
    expect(one(sole({ laborInsurance: 'yes' }), '2026-06-01', 'labor-insurance-renewal').holiday).toBeNull();
  });

  it('日付は動かさない (延びた後の日付を出さない)', () => {
    const d = one(monthly(), '2028-01-05', 'withholding-monthly');
    expect(d.date).toBe('2028-01-10');
    expect(d.daysLeft).toBe(5);
  });

  it('行に添える文: 休みだけ・曜日と休みの両方・どちらでもない', () => {
    const tail = '延びた後の期限は、提出先に確かめてください。';
    expect(deadlineClosedText(null, '祝日「成人の日」')).toBe(`この日は祝日「成人の日」です。${tail}`);
    expect(deadlineClosedText(null, '振替休日')).toBe(`この日は振替休日です。${tail}`);
    expect(deadlineClosedText('sun', '年末年始 (12 月 29 日〜1 月 3 日) の休み')).toBe(
      `この日は日曜日で、年末年始 (12 月 29 日〜1 月 3 日) の休みでもあります。${tail}`,
    );
    expect(deadlineClosedText('sat', '振替休日')).toBe(`この日は土曜日で、振替休日でもあります。${tail}`);
    expect(deadlineClosedText(null, null)).toBeNull();
  });
});

describe('雇った日から数える期限 (雇用保険の資格取得届)', () => {
  const hired = (hiredOn: string | null, patch: Partial<DeadlineSettings> = {}): DeadlineSettings => sole({ laborInsurance: 'yes', hiredOn, ...patch });

  it('雇った日の属する月の、翌月 10 日 (月のどの日に雇っても同じ)', () => {
    expect(one(hired('2026-12-01'), '2026-12-10', 'employment-insurance-enroll')).toEqual({
      id: 'employment-insurance-enroll',
      date: '2027-01-10',
      weekend: 'sun',
      holiday: null,
      title: '雇用保険の資格取得届 (12 月 1 日に雇った人の分)',
      note: '週 20 時間以上働き、31 日以上の雇用が見込まれる人が対象です。ハローワークへ出します。',
      basis: 'labor-employment-insurance',
      daysLeft: 31,
      level: null,
      done: false,
    });
    expect(one(hired('2026-12-31'), '2026-12-31', 'employment-insurance-enroll')).toMatchObject({ date: '2027-01-10', daysLeft: 10, level: 'soon' });
    expect(one(hired('2027-03-15'), '2027-03-15', 'employment-insurance-enroll')).toMatchObject({
      date: '2027-04-10',
      title: '雇用保険の資格取得届 (3 月 15 日に雇った人の分)',
    });
    // 11 月に雇えば 12 月 10 日 (年をまたぐのは 12 月に雇ったときだけ)。
    expect(one(hired('2026-11-30'), '2026-12-01', 'employment-insurance-enroll').date).toBe('2026-12-10');
  });

  it('労働保険に入っていない・雇った日を入れていないときは出さない', () => {
    const ids = (s: DeadlineSettings): string[] => upcomingDeadlines(s, '2026-12-10').map((d) => d.id);
    expect(ids(hired('2026-12-01'))).toContain('employment-insurance-enroll');
    expect(ids(hired('2026-12-01', { laborInsurance: 'no' }))).not.toContain('employment-insurance-enroll');
    expect(ids(hired(null))).not.toContain('employment-insurance-enroll');
    // 暦に無い日付・月だけの綴りが設定に入っていても出さない (投げない)。
    expect(ids(hired('2026-02-31'))).not.toContain('employment-insurance-enroll');
    expect(ids(hired('2026-12'))).not.toContain('employment-insurance-enroll');
  });

  it('★ 過ぎた期限は消さない —— 過ぎた日数を言い、いちばん上に並べる', () => {
    const s = hired('2026-10-20', { withholding: 'monthly' });
    const d = one(s, '2026-12-10', 'employment-insurance-enroll');
    expect(d).toMatchObject({ date: '2026-11-10', daysLeft: -30, level: 'now', done: false });
    expect(upcomingDeadlines(s, '2026-12-10')[0]?.id).toBe('employment-insurance-enroll');
    expect(deadlineAlert(upcomingDeadlines(s, '2026-12-10'))?.deadline.id).toBe('employment-insurance-enroll');
    // 期限の当日と翌日の境目。
    expect(one(s, '2026-11-10', 'employment-insurance-enroll')).toMatchObject({ daysLeft: 0, level: 'now' });
    expect(one(s, '2026-11-11', 'employment-insurance-enroll')).toMatchObject({ daysLeft: -1, level: 'now' });
  });

  it('過ぎた日数の文 (「あと -3 日」と刷らない)', () => {
    expect(deadlineDaysText(-1)).toBe('1 日過ぎています');
    expect(deadlineDaysText(-30)).toBe('30 日過ぎています');
  });

  it('「済んだ」は期限の日付に付き、雇った日を入れ直すと外れる (同じ月の 2 人目へ引き継がない)', () => {
    const s = hired('2026-12-01');
    const marked = withDeadlineDone(s, { id: 'employment-insurance-enroll', date: '2027-01-10' }, true);
    expect(one(marked, '2026-12-10', 'employment-insurance-enroll').done).toBe(true);
    const second = withDeadlineChoice({ ...marked, done: { ...marked.done, 'depreciable-asset': '2027-01-31' } }, 'hiredOn', '2026-12-20');
    expect(second.hiredOn).toBe('2026-12-20');
    expect(second.done).toEqual({ 'depreciable-asset': '2027-01-31' });
    expect(one(second, '2026-12-21', 'employment-insurance-enroll')).toMatchObject({ date: '2027-01-10', done: false });
  });

  it('日付の欄の値を読む (暦に無い日付・空は「入れていない」)', () => {
    const s = hired(null);
    expect(withDeadlineChoice(s, 'hiredOn', '2026-12-01')).toEqual({ ...s, hiredOn: '2026-12-01' });
    for (const bad of ['', '2026-02-31', '2026-12', '2026/12/01', 'x']) expect(withDeadlineChoice({ ...s, hiredOn: '2026-12-01' }, 'hiredOn', bad).hiredOn).toBeNull();
    // 他の欄は動かさない。
    expect(withDeadlineChoice(corp(3, { withholding: 'monthly', laborInsurance: 'yes' }), 'hiredOn', '2026-12-01')).toMatchObject({
      entity: 'corporation',
      fiscalEndMonth: 3,
      withholding: 'monthly',
      laborInsurance: 'yes',
    });
  });

  it('保存値の雇った日は、暦に在る日付だけを受ける', () => {
    expect(sanitizeDeadlineSettings({ hiredOn: '2026-12-01' }).hiredOn).toBe('2026-12-01');
    for (const bad of ['2026-02-31', '2026-12', 20261201, null, ['2026-12-01'], '']) expect(sanitizeDeadlineSettings({ hiredOn: bad }).hiredOn).toBeNull();
  });

  it('期限の日が祝日・土日なら、他の期限と同じく 1 文を持つ', () => {
    // 2027-12 に雇う → 2028-01-10 (成人の日)。
    expect(one(hired('2027-12-15'), '2027-12-20', 'employment-insurance-enroll')).toMatchObject({ date: '2028-01-10', weekend: null, holiday: '祝日「成人の日」' });
  });
});

describe('雇った日は 3 人分まで (欄ごとに、別の期限として出す)', () => {
  const hired3 = (a: string | null, b: string | null, c: string | null, patch: Partial<DeadlineSettings> = {}): DeadlineSettings =>
    sole({ laborInsurance: 'yes', hiredOn: a, hiredOn2: b, hiredOn3: c, ...patch });
  const enrolls = (s: DeadlineSettings, today: string): string[] =>
    upcomingDeadlines(s, today)
      .filter((d) => d.id.startsWith('employment-insurance-enroll'))
      .map((d) => `${d.id} ${d.date} ${d.title}`);

  it('3 人とも別の日なら、3 行 (期限の近い順)', () => {
    expect(enrolls(hired3('2026-12-01', '2026-10-20', '2027-01-05'), '2026-12-10')).toEqual([
      'employment-insurance-enroll-2 2026-11-10 雇用保険の資格取得届 (10 月 20 日に雇った人の分)',
      'employment-insurance-enroll 2027-01-10 雇用保険の資格取得届 (12 月 1 日に雇った人の分)',
      'employment-insurance-enroll-3 2027-02-10 雇用保険の資格取得届 (1 月 5 日に雇った人の分)',
    ]);
    const third = one(hired3('2026-12-01', '2026-10-20', '2027-01-05'), '2026-12-10', 'employment-insurance-enroll-3');
    expect(third).toMatchObject({
      basis: 'labor-employment-insurance',
      note: '週 20 時間以上働き、31 日以上の雇用が見込まれる人が対象です。ハローワークへ出します。',
      level: null,
      done: false,
    });
  });

  it('同じ日に雇った人は 1 行にまとめる (題が同じ行を並べない) —— 同じ月の別の日は別の行', () => {
    expect(enrolls(hired3('2026-12-01', '2026-12-01', '2026-12-01'), '2026-12-10')).toEqual([
      'employment-insurance-enroll 2027-01-10 雇用保険の資格取得届 (12 月 1 日に雇った人の分)',
    ]);
    expect(enrolls(hired3('2026-12-01', '2026-12-15', '2026-12-01'), '2026-12-10')).toEqual([
      'employment-insurance-enroll 2027-01-10 雇用保険の資格取得届 (12 月 1 日に雇った人の分)',
      'employment-insurance-enroll-2 2027-01-10 雇用保険の資格取得届 (12 月 15 日に雇った人の分)',
    ]);
    // 1 人目が空で、2 人目・3 人目が同じ日 → 2 人目の行だけ。
    expect(enrolls(hired3(null, '2026-12-15', '2026-12-15'), '2026-12-10')).toEqual([
      'employment-insurance-enroll-2 2027-01-10 雇用保険の資格取得届 (12 月 15 日に雇った人の分)',
    ]);
  });

  it('2 人目・3 人目も、労働保険に入っていなければ出さない・暦に無い日付は出さない', () => {
    expect(enrolls(hired3('2026-12-01', '2026-12-02', '2026-12-03', { laborInsurance: 'no' }), '2026-12-10')).toEqual([]);
    expect(enrolls(hired3(null, '2026-02-31', '2026-12'), '2026-12-10')).toEqual([]);
  });

  it('★「済んだ」は欄ごと —— 同じ月の 2 人は期限の日付が同じでも、別々に付く', () => {
    const s = hired3('2026-12-01', '2026-12-15', null);
    const marked = withDeadlineDone(s, { id: 'employment-insurance-enroll', date: '2027-01-10' }, true);
    expect(one(marked, '2026-12-20', 'employment-insurance-enroll').done).toBe(true);
    expect(one(marked, '2026-12-20', 'employment-insurance-enroll-2').done).toBe(false);
    const both = withDeadlineDone(marked, { id: 'employment-insurance-enroll-2', date: '2027-01-10' }, true);
    // 2 人目の日付を入れ直すと、2 人目の印だけが外れる (1 人目の印は残る)。
    const changed = withDeadlineChoice(both, 'hiredOn2', '2026-12-20');
    expect(changed.hiredOn2).toBe('2026-12-20');
    expect(changed.done).toEqual({ 'employment-insurance-enroll': '2027-01-10' });
    // 3 人目の欄も同じ (自分の印だけを外す)。
    const third = withDeadlineChoice({ ...both, done: { ...both.done, 'employment-insurance-enroll-3': '2027-02-10' } }, 'hiredOn3', '2027-01-05');
    expect(third.hiredOn3).toBe('2027-01-05');
    expect(third.done).toEqual({ 'employment-insurance-enroll': '2027-01-10', 'employment-insurance-enroll-2': '2027-01-10' });
  });

  it('日付の欄の値を読む (2 人目・3 人目も、暦に無い日付・空は「入れていない」)', () => {
    const s = hired3('2026-12-01', null, null);
    expect(withDeadlineChoice(s, 'hiredOn2', '2026-12-15')).toEqual({ ...s, hiredOn2: '2026-12-15' });
    expect(withDeadlineChoice(s, 'hiredOn3', '2026-12-16')).toEqual({ ...s, hiredOn3: '2026-12-16' });
    for (const bad of ['', '2026-02-31', '2026-12', 'x']) {
      expect(withDeadlineChoice({ ...s, hiredOn2: '2026-12-15' }, 'hiredOn2', bad).hiredOn2).toBeNull();
      expect(withDeadlineChoice({ ...s, hiredOn3: '2026-12-15' }, 'hiredOn3', bad).hiredOn3).toBeNull();
    }
  });

  it('保存値の 2 人目・3 人目も、暦に在る日付だけを受ける', () => {
    expect(sanitizeDeadlineSettings({ hiredOn2: '2026-12-01', hiredOn3: '2026-12-02' })).toMatchObject({ hiredOn: null, hiredOn2: '2026-12-01', hiredOn3: '2026-12-02' });
    for (const bad of ['2026-02-31', '2026-12', 20261201, null, ['2026-12-01'], '']) {
      expect(sanitizeDeadlineSettings({ hiredOn2: bad }).hiredOn2).toBeNull();
      expect(sanitizeDeadlineSettings({ hiredOn3: bad }).hiredOn3).toBeNull();
    }
  });

  it('画面に出す欄: 労働保険に入っているときだけ・次の欄は、前の欄か自分に日付が在るときに出す', () => {
    const fields = (s: DeadlineSettings): string[] => visibleHireSlots(s).map((v) => `${v.field}=${v.value}`);
    expect(visibleHireSlots(hired3('2026-12-01', '2026-12-02', '2026-12-03', { laborInsurance: 'no' }))).toEqual([]);
    expect(visibleHireSlots(hired3(null, null, null))).toEqual([{ field: 'hiredOn', label: '人を雇った日 (1 人目)', value: '' }]);
    expect(visibleHireSlots(hired3('2026-12-01', null, null))).toEqual([
      { field: 'hiredOn', label: '人を雇った日 (1 人目)', value: '2026-12-01' },
      { field: 'hiredOn2', label: '人を雇った日 (2 人目)', value: '' },
    ]);
    expect(fields(hired3('2026-12-01', '2026-12-02', null))).toEqual(['hiredOn=2026-12-01', 'hiredOn2=2026-12-02', 'hiredOn3=']);
    expect(fields(hired3('2026-12-01', '2026-12-02', '2026-12-03'))).toEqual(['hiredOn=2026-12-01', 'hiredOn2=2026-12-02', 'hiredOn3=2026-12-03']);
    // 前の欄を消しても、日付の在る欄は隠さない (隠すと、出ている期限の元が画面から消える)。
    expect(fields(hired3(null, '2026-12-02', null))).toEqual(['hiredOn=', 'hiredOn2=2026-12-02', 'hiredOn3=']);
    expect(fields(hired3(null, null, '2026-12-03'))).toEqual(['hiredOn=', 'hiredOn3=2026-12-03']);
    expect(fields(hired3('2026-12-01', null, '2026-12-03'))).toEqual(['hiredOn=2026-12-01', 'hiredOn2=', 'hiredOn3=2026-12-03']);
  });
});

describe('住民税の納入 (給与から天引きした分) —— 毎月 10 日', () => {
  it('10 日までは今月の 10 日・11 日からは来月の 10 日 (差し引いた月を名乗る)', () => {
    const s = sole({ residentTax: 'yes' });
    expect(one(s, '2026-12-10', 'resident-tax-monthly')).toEqual({
      id: 'resident-tax-monthly',
      date: '2026-12-10',
      weekend: null,
      holiday: null,
      title: '住民税の納入 (11 月に給与から差し引いた分)',
      note: '従業員が住む市区町村へ納めます。毎月納めていない場合は、この日付ではありません。',
      basis: 'tax-special-collection-resident',
      daysLeft: 0,
      level: 'now',
      done: false,
    });
    expect(one(s, '2026-12-11', 'resident-tax-monthly')).toMatchObject({ date: '2027-01-10', title: '住民税の納入 (12 月に給与から差し引いた分)', daysLeft: 30, level: null });
    expect(one(s, '2027-01-11', 'resident-tax-monthly')).toMatchObject({ date: '2027-02-10', title: '住民税の納入 (1 月に給与から差し引いた分)' });
  });

  it('毎月の期限なので、知らせるのは 7 日前から・3 日前から「今」', () => {
    const s = sole({ residentTax: 'yes' });
    expect(one(s, '2026-12-02', 'resident-tax-monthly').level).toBeNull();
    expect(one(s, '2026-12-03', 'resident-tax-monthly').level).toBe('soon');
    expect(one(s, '2026-12-06', 'resident-tax-monthly').level).toBe('soon');
    expect(one(s, '2026-12-07', 'resident-tax-monthly').level).toBe('now');
  });

  it('選んでいなければ出さない・源泉所得税の選び方に依らない', () => {
    const ids = (s: DeadlineSettings): string[] => upcomingDeadlines(s, '2026-12-05').map((d) => d.id);
    expect(ids(sole())).not.toContain('resident-tax-monthly');
    expect(ids(sole({ withholding: 'monthly' }))).not.toContain('resident-tax-monthly');
    expect(ids(sole({ residentTax: 'yes' }))).not.toContain('withholding-monthly');
    expect(ids(sole({ residentTax: 'yes', withholding: 'semiannual' }))).toContain('resident-tax-monthly');
    expect(ids(corp(3, { residentTax: 'yes' }))).toContain('resident-tax-monthly');
    // 源泉所得税 (毎月) と並ぶときは、同じ日付で 2 行。
    expect(list(sole({ residentTax: 'yes', withholding: 'monthly' }), '2026-12-05').slice(0, 2)).toEqual([
      'withholding-monthly 2026-12-10',
      'resident-tax-monthly 2026-12-10',
    ]);
  });

  it('設定の読みと画面からの操作 (知らない値は「天引きしていない」)', () => {
    expect(sanitizeDeadlineSettings({ residentTax: 'yes' }).residentTax).toBe('yes');
    for (const bad of ['monthly', 'YES', true, 1, null, ['yes']]) expect(sanitizeDeadlineSettings({ residentTax: bad }).residentTax).toBe('no');
    const base = sole({ withholding: 'monthly' });
    expect(withDeadlineChoice(base, 'residentTax', 'yes')).toEqual({ ...base, residentTax: 'yes' });
    expect(withDeadlineChoice({ ...base, residentTax: 'yes' }, 'residentTax', 'x').residentTax).toBe('no');
  });

  it('「済んだ」は、その月の分にだけ付く (次の月の分には引き継がない)', () => {
    const s = sole({ residentTax: 'yes' });
    const marked = withDeadlineDone(s, { id: 'resident-tax-monthly', date: '2026-12-10' }, true);
    expect(one(marked, '2026-12-05', 'resident-tax-monthly').done).toBe(true);
    expect(one(marked, '2026-12-11', 'resident-tax-monthly')).toMatchObject({ date: '2027-01-10', done: false });
  });
});

describe('法定調書の提出 —— 1 月 31 日 (給与や報酬を払っているとき)', () => {
  it('源泉徴収票と同じ日に、その次の行として出る', () => {
    expect(one(sole({ withholding: 'monthly' }), '2026-12-10', 'statutory-reports')).toEqual({
      id: 'statutory-reports',
      date: '2027-01-31',
      weekend: 'sun',
      holiday: null,
      title: '法定調書の提出 (税務署へ)',
      note: '前の年に払った給与や報酬についての、主な法定調書の期限です。',
      basis: 'tax-hotei-chosho-etax',
      daysLeft: 52,
      level: null,
      done: false,
    });
    // 1 月 31 日までは今年・2 月 1 日からは来年。
    expect(one(sole({ withholding: 'semiannual' }), '2027-01-31', 'statutory-reports')).toMatchObject({ date: '2027-01-31', daysLeft: 0, level: 'now' });
    expect(one(sole({ withholding: 'semiannual' }), '2027-02-01', 'statutory-reports')).toMatchObject({ date: '2028-01-31', level: null });
    // 年に 1 回の期限なので、30 日前から知らせる。
    expect(one(sole({ withholding: 'monthly' }), '2027-01-01', 'statutory-reports').level).toBe('soon');
    expect(one(sole({ withholding: 'monthly' }), '2026-12-31', 'statutory-reports').level).toBeNull();
  });

  it('給与や報酬を払っていなければ出さない (法人でも同じ)', () => {
    const ids = (s: DeadlineSettings): string[] => upcomingDeadlines(s, '2026-12-10').map((d) => d.id);
    expect(ids(sole())).not.toContain('statutory-reports');
    expect(ids(corp(3))).not.toContain('statutory-reports');
    expect(ids(corp(3, { withholding: 'semiannual' }))).toContain('statutory-reports');
  });
});

describe('法人税の中間申告 —— 決算月の 8 か月後の末日 (在ると選んだとき)', () => {
  const interim = (fiscalEndMonth: number, today: string): Deadline => one(corp(fiscalEndMonth, { corpInterim: 'yes' }), today, 'corp-interim');

  it('3 月決算は 11 月 30 日 (4 月 1 日に始まり、6 か月を経過した 10 月 1 日から 2 か月以内)', () => {
    expect(interim(3, '2026-12-10')).toEqual({
      id: 'corp-interim',
      date: '2027-11-30',
      weekend: null,
      holiday: null,
      title: '法人税の中間申告と納付',
      note: '事業年度が 6 か月以下の場合は要りません。出さなくても税額は決まるので、納付だけは遅れないようにします。',
      basis: 'tax-corp-interim-return',
      daysLeft: 355,
      level: null,
      done: false,
    });
    // 当日までは今年・翌日からは来年。
    expect(interim(3, '2026-11-30')).toMatchObject({ date: '2026-11-30', daysLeft: 0, level: 'now' });
    expect(interim(3, '2026-12-01')).toMatchObject({ date: '2027-11-30' });
    // 年に 1 回の期限なので、30 日前から知らせる。
    expect(interim(3, '2026-10-31').level).toBe('soon');
    expect(interim(3, '2026-10-30').level).toBeNull();
  });

  it('決算月ごとの月と末日 (年をまたぐ月・うるう年の 2 月)', () => {
    const dates = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => `${m}:${interim(m, '2027-01-01').date}`);
    expect(dates).toEqual([
      '1:2027-09-30',
      '2:2027-10-31',
      '3:2027-11-30',
      '4:2027-12-31',
      '5:2027-01-31',
      '6:2027-02-28',
      '7:2027-03-31',
      '8:2027-04-30',
      '9:2027-05-31',
      '10:2027-06-30',
      '11:2027-07-31',
      '12:2027-08-31',
    ]);
    // 6 月決算 → 2 月末日。うるう年は 29 日。
    expect(interim(6, '2028-01-01').date).toBe('2028-02-29');
    expect(interim(6, '2028-03-01').date).toBe('2029-02-28');
  });

  it('確定申告の日付は変わらない (同じ計算を使うので、並べて確かめる)', () => {
    const finals = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => `${m}:${one(corp(m), '2027-01-01', 'corp-tax').date}`);
    expect(finals).toEqual([
      '1:2027-03-31',
      '2:2027-04-30',
      '3:2027-05-31',
      '4:2027-06-30',
      '5:2027-07-31',
      '6:2027-08-31',
      '7:2027-09-30',
      '8:2027-10-31',
      '9:2027-11-30',
      '10:2027-12-31',
      '11:2027-01-31',
      '12:2027-02-28',
    ]);
  });

  it('「無い」のとき・決算月を選んでいないとき・個人事業のときは出さない', () => {
    const ids = (s: DeadlineSettings): string[] => upcomingDeadlines(s, '2026-12-10').map((d) => d.id);
    expect(ids(corp(3, { corpInterim: 'yes' }))).toContain('corp-interim');
    expect(ids(corp(3))).not.toContain('corp-interim');
    expect(ids(corp(null, { corpInterim: 'yes' }))).not.toContain('corp-interim');
    expect(ids(sole({ corpInterim: 'yes' }))).not.toContain('corp-interim');
  });

  it('設定の読みと画面からの操作 (知らない値は「無い」)', () => {
    expect(sanitizeDeadlineSettings({ corpInterim: 'yes' }).corpInterim).toBe('yes');
    for (const bad of ['YES', true, 1, null, ['yes']]) expect(sanitizeDeadlineSettings({ corpInterim: bad }).corpInterim).toBe('no');
    const base = corp(3);
    expect(withDeadlineChoice(base, 'corpInterim', 'yes')).toEqual({ ...base, corpInterim: 'yes' });
    expect(withDeadlineChoice({ ...base, corpInterim: 'yes' }, 'corpInterim', 'x').corpInterim).toBe('no');
  });
});

describe('知らせる段階と並び', () => {
  it('年に 1〜2 回の期限は 30 日前から知らせ、7 日前から急ぎ', () => {
    const level = (today: string) => one(sole(), today, 'depreciable-asset').level;
    expect(level('2026-12-31')).toBeNull();
    expect(level('2027-01-01')).toBe('soon');
    expect(level('2027-01-23')).toBe('soon');
    expect(level('2027-01-24')).toBe('now');
    expect(level('2027-01-31')).toBe('now');
  });

  it('年に 1〜2 回の期限は、どれも 20 日前に「早めに」になる (毎月の期限の短い幅を借りない)', () => {
    const cases: readonly (readonly [DeadlineSettings, string, DeadlineId])[] = [
      [corp(3), '2027-05-11', 'corp-tax'],
      [corp(3), '2027-05-11', 'corp-consumption'],
      [sole(), '2027-02-23', 'income-tax'],
      [sole(), '2027-03-11', 'sole-consumption'],
      [sole({ withholding: 'semiannual' }), '2027-06-20', 'withholding-first-half'],
      [sole({ withholding: 'semiannual' }), '2026-12-31', 'withholding-second-half'],
      [sole({ withholding: 'monthly' }), '2027-01-11', 'withholding-slip'],
      [sole(), '2027-01-11', 'depreciable-asset'],
      [sole({ laborInsurance: 'yes' }), '2027-06-20', 'labor-insurance-renewal'],
      [sole({ socialInsurance: 'yes' }), '2027-06-20', 'social-insurance-santei'],
    ];
    for (const [s, today, id] of cases) expect(one(s, today, id), id).toMatchObject({ daysLeft: 20, level: 'soon' });
    // 対照: 毎月の期限は、20 日前にはまだ知らせない。
    expect(one(sole({ withholding: 'monthly' }), '2027-01-21', 'withholding-monthly')).toMatchObject({ daysLeft: 20, level: null });
  });

  it('近い順に並べる。同じ日は定義の順', () => {
    expect(list(sole({ withholding: 'monthly' }), '2027-01-05')).toEqual([
      'withholding-monthly 2027-01-10',
      'withholding-slip 2027-01-31',
      'statutory-reports 2027-01-31',
      'depreciable-asset 2027-01-31',
      'income-tax 2027-03-15',
      'sole-consumption 2027-03-31',
    ]);
  });

  it('済んだ印は、その回の日付と一致するときだけ効く (次の回はまた出る)', () => {
    expect(one(corp(3, { done: { 'corp-tax': '2027-05-31' } }), '2026-12-10', 'corp-tax').done).toBe(true);
    expect(one(corp(3, { done: { 'corp-tax': '2026-05-31' } }), '2026-12-10', 'corp-tax').done).toBe(false);
    expect(one(corp(3, { done: { 'corp-tax': '2027-05-31' } }), '2026-12-10', 'corp-consumption').done).toBe(false);
  });
});

describe('「今やること」へ渡す 1 件', () => {
  const at = '2027-01-25';
  const s = sole({ withholding: 'monthly' });

  it('知らせる段階に入った物のうち、いちばん近い 1 件と、ほかの数', () => {
    // 1/31 の 3 件が急ぎ (6 日前)。所得税 (49 日前) と 2/10 の源泉 (16 日前) はまだ。
    const a = deadlineAlert(upcomingDeadlines(s, at));
    expect(a?.deadline.id).toBe('withholding-slip');
    expect(a?.others).toBe(2);
  });

  it('済んだ物は数えない', () => {
    const done = { 'withholding-slip': '2027-01-31', 'statutory-reports': '2027-01-31' };
    const a = deadlineAlert(upcomingDeadlines({ ...s, done }, at));
    expect(a?.deadline.id).toBe('depreciable-asset');
    expect(a?.others).toBe(0);
    expect(deadlineAlert(upcomingDeadlines({ ...s, done: { ...done, 'depreciable-asset': '2027-01-31' } }, at))).toBeNull();
  });

  it('まだ先の期限だけなら null', () => {
    expect(deadlineAlert(upcomingDeadlines(corp(3), '2026-12-10'))).toBeNull();
    expect(deadlineAlert([])).toBeNull();
  });

  it('残りの日数の文', () => {
    expect(deadlineDaysText(0)).toBe('今日が期限です');
    expect(deadlineDaysText(1)).toBe('あと 1 日');
    expect(deadlineDaysText(30)).toBe('あと 30 日');
    // 整数でない値には、日数を名乗らない。
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1.5]) expect(deadlineDaysText(bad)).toBe('残りの日数が読めません');
  });
});

describe('画面からの操作', () => {
  const base = corp(3, { withholding: 'monthly', done: { 'corp-tax': '2027-05-31' } });

  it('済んだ印を付ける・戻す (他の印は残す・元は書き換えない)', () => {
    const marked = withDeadlineDone(base, { id: 'depreciable-asset', date: '2027-01-31' }, true);
    expect(marked.done).toEqual({ 'corp-tax': '2027-05-31', 'depreciable-asset': '2027-01-31' });
    expect(base.done).toEqual({ 'corp-tax': '2027-05-31' });
    // 同じ期限の次の回は、日付を置き換える。
    expect(withDeadlineDone(marked, { id: 'corp-tax', date: '2028-05-31' }, true).done).toEqual({
      'corp-tax': '2028-05-31',
      'depreciable-asset': '2027-01-31',
    });
    expect(withDeadlineDone(marked, { id: 'corp-tax', date: '2027-05-31' }, false).done).toEqual({ 'depreciable-asset': '2027-01-31' });
    expect(withDeadlineDone(marked, { id: 'corp-tax', date: '2027-05-31' }, false)).toMatchObject({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'monthly' });
  });

  it('選ぶ欄の値を読む (一覧に無い値・空は「選んでいない」)', () => {
    expect(withDeadlineChoice(base, 'entity', 'sole-proprietor')).toEqual({ ...base, entity: 'sole-proprietor' });
    expect(withDeadlineChoice(base, 'entity', '').entity).toBeNull();
    expect(withDeadlineChoice(base, 'withholding', 'semiannual')).toEqual({ ...base, withholding: 'semiannual' });
    expect(withDeadlineChoice(base, 'withholding', 'x').withholding).toBe('none');
    expect(withDeadlineChoice(base, 'fiscalEndMonth', '12')).toEqual({ ...base, fiscalEndMonth: 12 });
    for (const bad of ['', '0', '13', '03', 'x']) expect(withDeadlineChoice(base, 'fiscalEndMonth', bad).fiscalEndMonth).toBeNull();
    expect(withDeadlineChoice(base, 'laborInsurance', 'yes')).toEqual({ ...base, laborInsurance: 'yes' });
    expect(withDeadlineChoice(base, 'socialInsurance', 'yes')).toEqual({ ...base, socialInsurance: 'yes' });
    expect(withDeadlineChoice({ ...base, laborInsurance: 'yes' }, 'laborInsurance', 'x').laborInsurance).toBe('no');
  });
});

describe('★ 根拠 —— 期限の決まりは、確証済みの法務知識の本文に在る', () => {
  /** 期限ごとに、計算が寄りかかっている決まりの文 (知識の本文にこの綴りで在ること)。 */
  const RELIES_ON: Readonly<Record<DeadlineId, string>> = {
    'corp-tax': '各事業年度終了の日の翌日から2か月以内',
    'corp-consumption': '課税期間の末日の翌日から2か月以内',
    'income-tax': '翌年2月16日から3月15日まで',
    'sole-consumption': '翌年3月31日が申告・納付期限',
    'withholding-monthly': '翌月10日までに',
    'withholding-first-half': '1月〜6月分は7月10日',
    'withholding-second-half': '7月〜12月分は翌年1月20日',
    'withholding-slip': '翌年1月31日まで',
    'depreciable-asset': '毎年1月31日までに',
    'labor-insurance-renewal': '年度更新として毎年6月1日から7月10日までに行う',
    'social-insurance-santei': '提出期間は7月1日から7月10日',
    'employment-insurance-enroll': '属する月の翌月10日までに雇用保険被保険者資格取得届をハローワークへ提出する',
    'employment-insurance-enroll-2': '属する月の翌月10日までに雇用保険被保険者資格取得届をハローワークへ提出する',
    'employment-insurance-enroll-3': '属する月の翌月10日までに雇用保険被保険者資格取得届をハローワークへ提出する',
    'resident-tax-monthly': '徴収した税額は翌月10日までに納入する',
    'statutory-reports': '主な法定調書の提出期限は翌年1月31日',
    'corp-interim': '事業年度開始の日以後6か月を経過した日から2か月以内に中間申告・納付を行う',
  };
  const fact = (id: string) => VERIFIED_COMPLIANCE.find((c) => c.value.id === id);

  it.each(DEADLINE_IDS.map((id) => [id] as const))('%s', (id) => {
    const claim = fact(DEADLINE_BASIS[id]);
    expect(claim, `${DEADLINE_BASIS[id]} が知識に無い`).toBeDefined();
    expect(verifyClaim(claim!)).toBe('confirmed');
    expect(claim!.value.statement).toContain(RELIES_ON[id]);
  });

  it('土日・祝日で延びることも、知識の本文に在る', () => {
    expect(fact('tax-filing-deadline')?.value.statement).toContain('期限が土日祝日に当たる場合は翌開庁日');
    expect(DEADLINE_WEEKEND_NOTE).toContain('土日・祝日に当たると次の開庁日まで延びます');
  });

  it('根拠の表は、期限の一覧と過不足なく対応する', () => {
    expect(Object.keys(DEADLINE_BASIS).sort()).toEqual([...DEADLINE_IDS].sort());
  });
});

describe('★ 読み直しても同じ答え (直下の値をすべて主張する)', () => {
  it('札・日数・文は記録した値のまま', async () => {
    const m = await rereadModule<typeof import('../deadlineCalendar')>(import.meta.url, '../deadlineCalendar');
    const values = Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v !== 'function'));
    expect(values).toEqual({
      DEADLINE_ENTITIES: ['corporation', 'sole-proprietor'],
      DEADLINE_ENTITY_LABEL: { corporation: '法人', 'sole-proprietor': '個人事業' },
      WITHHOLDING_MODES: ['none', 'monthly', 'semiannual'],
      WITHHOLDING_MODE_LABEL: {
        none: '給与や報酬を払っていない',
        monthly: '毎月納める',
        semiannual: '年 2 回にまとめて納める (納期の特例)',
      },
      DEADLINE_IDS: [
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
      ],
      INSURANCE_CHOICES: ['no', 'yes'],
      CORP_INTERIM_LABEL: { no: '無い (前の事業年度の法人税が 20 万円以下・設立 1 年目 など)', yes: '在る' },
      LABOR_INSURANCE_LABEL: { no: '入っていない (従業員を雇っていない)', yes: '入っている (従業員を雇っている)' },
      SOCIAL_INSURANCE_LABEL: { no: '入っていない', yes: '入っている (健康保険・厚生年金)' },
      RESIDENT_TAX_LABEL: { no: '給与から天引きしていない', yes: '給与から天引きして、毎月納めている' },
      HIRE_SLOTS: [
        { field: 'hiredOn', id: 'employment-insurance-enroll', label: '人を雇った日 (1 人目)' },
        { field: 'hiredOn2', id: 'employment-insurance-enroll-2', label: '人を雇った日 (2 人目)' },
        { field: 'hiredOn3', id: 'employment-insurance-enroll-3', label: '人を雇った日 (3 人目)' },
      ],
      DEADLINE_BASIS: {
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
      },
      DEADLINE_NOTICE_DAYS: 30,
      DEADLINE_URGENT_DAYS: 7,
      MONTHLY_NOTICE_DAYS: 7,
      MONTHLY_URGENT_DAYS: 3,
      EMPTY_DEADLINE_SETTINGS: { entity: null, fiscalEndMonth: null, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} },
      FISCAL_MONTHS: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      DEADLINE_UNSET_NOTE: '法人か個人事業かを選ぶと、申告と納付の期限を出します。',
      DEADLINE_FISCAL_MONTH_NOTE: '決算月を選ぶと、法人税と消費税の期限を出します。',
      DEADLINE_WEEKEND_NOTE:
        '日付は暦どおりです。国税の期限は、土日・祝日に当たると次の開庁日まで延びます (ここに出るのは、延びる前の日付です)。',
      DEADLINE_SCOPE_NOTE:
        'ここに出るのは、法人税・消費税・所得税の確定申告、法人税の中間申告 (在ると選んだとき)、'
        + '源泉所得税の納付、源泉徴収票、法定調書の提出、償却資産の申告、'
        + '住民税の納入 (給与から天引きした分)、'
        + '労働保険の年度更新、社会保険の算定基礎届、雇用保険の資格取得届 (雇った日を入れたとき) だけです。'
        + '消費税の中間申告・所得税の予定納税・自分で納める住民税・保険料の毎月の納付・賞与支払届・月額変更届の期限は出ません。'
        + '申告期限の延長を届け出ている場合、設立 1 年目、決算期を変えた年、決算日が月末でない場合は、日付が変わります。'
        + '正確な期限は、税理士・社会保険労務士か、税務署・労働局・年金事務所に確かめてください。',
    });
    expect(Object.isFrozen(m.EMPTY_DEADLINE_SETTINGS)).toBe(true);
    expect(Object.isFrozen(m.EMPTY_DEADLINE_SETTINGS.done)).toBe(true);
    expect(Object.isFrozen(m.DEADLINE_BASIS)).toBe(true);
    expect(Object.isFrozen(m.LABOR_INSURANCE_LABEL)).toBe(true);
    expect(Object.isFrozen(m.SOCIAL_INSURANCE_LABEL)).toBe(true);
    expect(Object.isFrozen(m.RESIDENT_TAX_LABEL)).toBe(true);
    expect(Object.isFrozen(m.CORP_INTERIM_LABEL)).toBe(true);
    expect(Object.isFrozen(m.HIRE_SLOTS)).toBe(true);
    expect(m.HIRE_SLOTS.every((h) => Object.isFrozen(h))).toBe(true);
    // 読み直した計算も、同じ日付を出す。
    expect(m.upcomingDeadlines({ ...m.EMPTY_DEADLINE_SETTINGS, entity: 'corporation', fiscalEndMonth: 3 }, '2026-12-10').map((d) => d.date)).toEqual([
      '2027-01-31',
      '2027-05-31',
      '2027-05-31',
    ]);
  });
});
