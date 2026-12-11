/**
 * 役所が休みの日の名前 (`japaneseHolidays.ts`) —— 祝日法の決まりどおりに数えているか。
 *
 * 期待値は 2 通りで持つ: 実際の暦で確かめた日付 (名指し) と、別の数え方 (1 日ずつ歩いて月曜を数える) との突き合わせ。
 */
import { describe, expect, it } from 'vitest';
import { utcMsFromParts } from '../../../shared/isoDate';
import { rereadModule } from '../../../shared/__tests__/rereadModule';
import { FISCAL_MONTHS, upcomingDeadlines, type DeadlineSettings } from '../deadlineCalendar';
import { HOLIDAY_RULES_SINCE, closedDayLabel, isEquinoxWindow } from '../japaneseHolidays';

const YEAR_END = '年末年始 (12 月 29 日〜1 月 3 日) の休み';

function label(iso: string): string | null {
  const [y, m, d] = iso.split('-').map(Number);
  return closedDayLabel(y as number, m as number, d as number);
}

/** 別の数え方: 月の 1 日から歩いて、n 回目の月曜日を探す。 */
function nthMondayByWalking(y: number, m: number, n: number): number {
  let seen = 0;
  for (let d = 1; d <= 31; d += 1) {
    if (new Date(utcMsFromParts(y, m, d)).getUTCDay() === 1) seen += 1;
    if (seen === n) return d;
  }
  throw new Error(`${y}-${m} に ${n} 回目の月曜が無い`);
}

describe('月日で決まる祝日', () => {
  it('月日が固定の 9 日を名前つきで言う (元日は、年末年始の休みとして答える)', () => {
    expect(label('2027-01-01')).toBe(YEAR_END);
    expect(label('2027-02-11')).toBe('祝日「建国記念の日」');
    expect(label('2027-02-23')).toBe('祝日「天皇誕生日」');
    expect(label('2027-04-29')).toBe('祝日「昭和の日」');
    expect(label('2027-05-03')).toBe('祝日「憲法記念日」');
    expect(label('2027-05-04')).toBe('祝日「みどりの日」');
    expect(label('2027-05-05')).toBe('祝日「こどもの日」');
    expect(label('2027-08-11')).toBe('祝日「山の日」');
    expect(label('2027-11-03')).toBe('祝日「文化の日」');
    expect(label('2027-11-23')).toBe('祝日「勤労感謝の日」');
  });

  it('隣の日・同じ日の別の月は祝日と言わない', () => {
    for (const iso of [
      '2027-02-10', '2027-02-12', '2027-02-22', '2027-02-24', '2027-04-28', '2027-04-30',
      '2027-05-02', '2027-05-06', '2027-08-10', '2027-08-12', '2027-11-02', '2027-11-04',
      '2027-11-22', '2027-11-24',
      // 同じ日・別の月 (月を見ていることの対照)。
      '2027-03-11', '2027-03-23', '2027-06-29', '2027-06-03', '2027-06-04', '2027-06-11',
      '2027-12-03', '2027-12-23', '2027-06-23', '2027-03-03', '2027-03-04', '2027-03-05',
    ]) {
      expect(label(iso), iso).toBeNull();
    }
  });

  it('1 月 1 日以外の「1 日」は祝日ではない・1 月 4 日は振替休日にならない', () => {
    expect(label('2027-02-01')).toBeNull();
    expect(label('2027-06-01')).toBeNull();
    // 2023-01-01 は日曜。振替の 1 月 2 日は年末年始の休みの中で、1 月 4 日までは延びない。
    expect(label('2023-01-02')).toBe(YEAR_END);
    expect(label('2023-01-04')).toBeNull();
  });
});

describe('「第 n 月曜日」で決まる祝日', () => {
  it('実際の暦: 成人の日・海の日・敬老の日・スポーツの日', () => {
    expect(label('2026-01-12')).toBe('祝日「成人の日」');
    expect(label('2027-01-11')).toBe('祝日「成人の日」');
    expect(label('2028-01-10')).toBe('祝日「成人の日」');
    expect(label('2026-07-20')).toBe('祝日「海の日」');
    expect(label('2026-09-21')).toBe('祝日「敬老の日」');
    expect(label('2022-10-10')).toBe('祝日「スポーツの日」');
    expect(label('2027-10-11')).toBe('祝日「スポーツの日」');
  });

  it('別の数え方 (1 日ずつ歩く) と、2022〜2040 年のすべての年で一致する', () => {
    const rules = [
      { m: 1, n: 2, name: '成人の日' },
      { m: 7, n: 3, name: '海の日' },
      { m: 9, n: 3, name: '敬老の日' },
      { m: 10, n: 2, name: 'スポーツの日' },
    ];
    let checked = 0;
    for (let y = 2022; y <= 2040; y += 1) {
      for (const r of rules) {
        const want = nthMondayByWalking(y, r.m, r.n);
        for (let d = 4; d <= 28; d += 1) {
          const got = closedDayLabel(y, r.m, d);
          if (d === want) expect(got, `${y}-${r.m}-${d}`).toBe(`祝日「${r.name}」`);
          else if (got !== null) expect(got, `${y}-${r.m}-${d}`).toMatch(/^(振替休日|祝日「山の日」)$/); // 7・9・10 月の他の休み
          checked += 1;
        }
      }
    }
    expect(checked).toBe(19 * 4 * 25);
  });

  it('月の 1 日がどの曜日でも数えられる (7 通りすべてを踏む)', () => {
    const firstDows = new Set<number>();
    for (let y = 2022; y <= 2040; y += 1) firstDows.add(new Date(utcMsFromParts(y, 1, 1)).getUTCDay());
    expect([...firstDows].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('月曜日でも、回が違えば祝日ではない', () => {
    expect(label('2027-01-04')).toBeNull(); // 第 1 月曜
    expect(label('2027-01-18')).toBeNull(); // 第 3 月曜
    expect(label('2026-07-13')).toBeNull(); // 第 2 月曜
    expect(label('2026-07-27')).toBeNull(); // 第 4 月曜
    expect(label('2027-10-04')).toBeNull();
    expect(label('2027-10-18')).toBeNull();
    expect(label('2026-09-14')).toBeNull();
  });
});

describe('振替休日', () => {
  it('祝日が日曜日なら、次の月曜日', () => {
    expect(label('2024-02-12')).toBe('振替休日'); // 2/11 が日曜
    expect(label('2025-02-24')).toBe('振替休日'); // 2/23 が日曜
    expect(label('2029-04-30')).toBe('振替休日'); // 4/29 が日曜
    expect(label('2024-08-12')).toBe('振替休日'); // 8/11 が日曜
    expect(label('2024-11-04')).toBe('振替休日'); // 11/3 が日曜
    expect(label('2025-11-24')).toBe('振替休日'); // 11/23 が日曜
  });

  it('祝日が続くときは、その後の最初の祝日でない日 (5 月 6 日)', () => {
    expect(label('2026-05-06')).toBe('振替休日'); // 5/3 が日曜
    expect(label('2025-05-06')).toBe('振替休日'); // 5/4 が日曜
    expect(label('2024-05-06')).toBe('振替休日'); // 5/5 が日曜
    expect(label('2027-05-06')).toBeNull(); // 2027 年は 5/3 が月曜 —— 日曜の祝日が無い
    expect(label('2026-05-07')).toBeNull(); // 振替は 1 日だけ
  });

  it('祝日が日曜日でなければ、翌日は休みではない', () => {
    expect(label('2027-02-12')).toBeNull(); // 2/11 は木曜
    expect(label('2027-04-30')).toBeNull(); // 4/29 は木曜
    expect(label('2026-08-12')).toBeNull(); // 8/11 は火曜
  });

  it('月曜日の祝日 (成人の日) の翌日は、振替休日ではない', () => {
    expect(label('2027-01-12')).toBeNull();
    expect(label('2027-10-12')).toBeNull();
  });

  it('祝日の前の日曜日は、振替休日ではない (さかのぼる向きを取り違えない)', () => {
    expect(label('2027-05-02')).toBeNull(); // 日曜・翌日が憲法記念日
    expect(label('2026-11-22')).toBeNull(); // 日曜・翌日が勤労感謝の日
  });
});

describe('年末年始の休み', () => {
  it('12 月 29 日〜1 月 3 日の 6 日', () => {
    for (const iso of ['2027-12-29', '2027-12-30', '2027-12-31', '2028-01-01', '2028-01-02', '2028-01-03']) {
      expect(label(iso), iso).toBe(YEAR_END);
    }
  });

  it('その外の日は言わない (12 月 28 日・1 月 4 日・別の月の同じ日)', () => {
    for (const iso of ['2027-12-28', '2028-01-04', '2027-11-29', '2027-11-30', '2027-10-31', '2027-02-02', '2027-03-03', '2027-06-30']) {
      expect(label(iso), iso).toBeNull();
    }
  });
});

describe('言わない日', () => {
  it('2021 年以前は何も言わない (祝日が動いた年を、今の決まりで数えない)', () => {
    expect(HOLIDAY_RULES_SINCE).toBe(2022);
    expect(label('2021-02-11')).toBeNull();
    expect(label('2021-12-31')).toBeNull();
    expect(label('2021-01-11')).toBeNull();
    expect(label('2022-02-11')).toBe('祝日「建国記念の日」');
    expect(label('2022-01-01')).toBe(YEAR_END);
  });

  it('年が整数でなければ何も言わない', () => {
    expect(closedDayLabel(Number.NaN, 2, 11)).toBeNull();
    expect(closedDayLabel(2027.5, 2, 11)).toBeNull();
    expect(closedDayLabel(Number.POSITIVE_INFINITY, 12, 31)).toBeNull();
  });

  it('春分の日・秋分の日の近くの 7 日を名指しする (端の外は入らない)', () => {
    const inWindow: string[] = [];
    for (let m = 1; m <= 12; m += 1) {
      for (let d = 1; d <= 31; d += 1) if (isEquinoxWindow(m, d)) inWindow.push(`${m}/${d}`);
    }
    expect(inWindow).toEqual(['3/20', '3/21', '3/22', '9/21', '9/22', '9/23', '9/24']);
  });

  it('その 7 日では、月日で決まる祝日 (敬老の日) だけを言う —— 春分の日・秋分の日は言わない', () => {
    expect(label('2026-09-21')).toBe('祝日「敬老の日」');
    expect(label('2026-03-20')).toBeNull(); // 実際は春分の日
    expect(label('2026-09-22')).toBeNull(); // 実際は国民の休日
    expect(label('2026-09-23')).toBeNull(); // 実際は秋分の日
    expect(label('2027-03-22')).toBeNull(); // 実際は振替休日
  });

  it('★ 期限のカレンダーが出す日付は、その 7 日に 1 度も当たらない (全設定 × 2026〜2032 年の毎日)', () => {
    const base = { withholding: 'monthly', laborInsurance: 'yes', socialInsurance: 'yes', corpInterim: 'yes', residentTax: 'yes', hiredOn: '2026-03-15', hiredOn2: '2027-08-31', hiredOn3: '2029-02-10', done: {} } as const;
    const all: DeadlineSettings[] = [
      { ...base, entity: 'sole-proprietor', fiscalEndMonth: null },
      { ...base, entity: 'sole-proprietor', fiscalEndMonth: null, withholding: 'semiannual' },
      ...FISCAL_MONTHS.map((fiscalEndMonth): DeadlineSettings => ({ ...base, entity: 'corporation', fiscalEndMonth })),
    ];
    const hits: string[] = [];
    let seen = 0;
    for (let ms = utcMsFromParts(2026, 1, 1); ms <= utcMsFromParts(2032, 12, 31); ms += 86_400_000) {
      const today = new Date(ms).toISOString().slice(0, 10);
      for (const s of all) {
        for (const d of upcomingDeadlines(s, today)) {
          seen += 1;
          const [, m, day] = d.date.split('-').map(Number);
          if (isEquinoxWindow(m as number, day as number)) hits.push(`${today} ${d.id} ${d.date}`);
        }
      }
    }
    expect(seen).toBeGreaterThan(100_000);
    expect(hits).toEqual([]);
  });
});

describe('モジュール直下の値', () => {
  it('読み直しても同じ (直下の定数は 1 つ)', async () => {
    const again = await rereadModule<typeof import('../japaneseHolidays')>(import.meta.url, '../japaneseHolidays');
    expect(again.HOLIDAY_RULES_SINCE).toBe(2022);
    expect(Object.keys(again).sort()).toEqual(['HOLIDAY_RULES_SINCE', 'closedDayLabel', 'isEquinoxWindow']);
  });
});
