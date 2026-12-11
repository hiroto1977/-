import { describe, expect, it } from 'vitest';
import { rereadModule } from '../../../shared/__tests__/rereadModule';
import { EMPTY_DEADLINE_SETTINGS, upcomingDeadlines, type Deadline, type DeadlineSettings } from '../deadlineCalendar';
import { ICS_DISCLAIMER, ICS_MIME, ICS_SCOPE_NOTE, deadlineIcsFilename, deadlinesToIcs, escapeIcsText, foldIcsLine, icsDeadlines } from '../deadlineIcs';

/**
 * 期限のカレンダーを iCalendar (.ics) にする計算の検査。
 * 形式の決まり (RFC 5545): 行の終わりは CRLF・文の欄は `\` `;` `,` と改行を逃がす・1 行は 75 オクテットまで
 * (続きの行は空白 1 つで始める)・終日の予定の終わりは次の日。
 */

const deadline = (patch: Partial<Deadline>): Deadline => ({
  id: 'income-tax',
  date: '2027-03-15',
  weekend: null,
  holiday: null,
  title: '所得税の確定申告と納付',
  note: null,
  basis: 'tax-filing-deadline',
  daysLeft: 95,
  level: null,
  done: false,
  ...patch,
});

const octets = (s: string): number => new TextEncoder().encode(s).length;

/** 折った行を元の 1 行へ戻す (CRLF + 空白 1 つを消す)。 */
const unfold = (ics: string): string[] => ics.replace(/\r\n /g, '').split('\r\n');

describe('入れる期限 —— 済んでいない物・過ぎていない物', () => {
  it('済んだ物と、過ぎた物は入れない (当日は入れる)。並びは一覧のまま', () => {
    const list = [
      deadline({ id: 'employment-insurance-enroll', daysLeft: -1 }),
      deadline({ id: 'withholding-monthly', daysLeft: 0 }),
      deadline({ id: 'withholding-slip', daysLeft: 5, done: true }),
      deadline({ id: 'income-tax', daysLeft: 95 }),
    ];
    expect(icsDeadlines(list).map((d) => d.id)).toEqual(['withholding-monthly', 'income-tax']);
    expect(icsDeadlines([])).toEqual([]);
  });
});

describe('ファイルの名前', () => {
  it('変わるのは今日の日付だけ。暦に無い日付なら日付を入れない', () => {
    expect(deadlineIcsFilename('2026-12-11')).toBe('service-hub-deadlines-2026-12-11.ics');
    for (const bad of ['', '2026-02-31', '2026-12', '../x', '2026-12-11/..']) expect(deadlineIcsFilename(bad)).toBe('service-hub-deadlines.ics');
  });
});

describe('文の欄の逃がし', () => {
  it('`\\` `;` `,` と改行を逃がす (改行は 3 つの綴りとも `\\n` 1 つになる)', () => {
    expect(escapeIcsText('a\\b')).toBe('a\\\\b');
    expect(escapeIcsText('a;b;c')).toBe('a\\;b\\;c');
    expect(escapeIcsText('a,b,c')).toBe('a\\,b\\,c');
    expect(escapeIcsText('a\nb')).toBe('a\\nb');
    expect(escapeIcsText('a\rb')).toBe('a\\nb');
    expect(escapeIcsText('a\r\nb')).toBe('a\\nb');
    expect(escapeIcsText('a\n\nb')).toBe('a\\n\\nb');
    // `\` を先に逃がす (後から足した `\` を 2 重に逃がさない)。
    expect(escapeIcsText('\\;')).toBe('\\\\\\;');
    expect(escapeIcsText('\\\\')).toBe('\\\\\\\\');
    expect(escapeIcsText('雇用保険の資格取得届 (12 月 1 日に雇った人の分)')).toBe('雇用保険の資格取得届 (12 月 1 日に雇った人の分)');
    expect(escapeIcsText('')).toBe('');
  });
});

describe('1 行を 75 オクテットで折る', () => {
  it('75 オクテットちょうどは折らない・76 で折る', () => {
    expect(foldIcsLine('a'.repeat(75))).toEqual(['a'.repeat(75)]);
    expect(foldIcsLine('a'.repeat(76))).toEqual(['a'.repeat(75), ' a']);
    expect(foldIcsLine('')).toEqual(['']);
    expect(foldIcsLine('SUMMARY:x')).toEqual(['SUMMARY:x']);
  });

  it('続きの行は空白 1 つで始まり、その空白も 75 に数える', () => {
    // 75 + 74 + 74 + 1 = 224 字。
    expect(foldIcsLine('a'.repeat(224))).toEqual(['a'.repeat(75), ` ${'a'.repeat(74)}`, ` ${'a'.repeat(74)}`, ' a']);
    expect(foldIcsLine('a'.repeat(223))).toEqual(['a'.repeat(75), ` ${'a'.repeat(74)}`, ` ${'a'.repeat(74)}`]);
  });

  it('字の途中では折らない (字ごとのオクテット数: 1・2・3・4 の境目)', () => {
    // 日本語は 1 字 3 オクテット: 25 字で 75 ちょうど。
    expect(foldIcsLine('あ'.repeat(25))).toEqual(['あ'.repeat(25)]);
    expect(foldIcsLine('あ'.repeat(26))).toEqual(['あ'.repeat(25), ' あ']);
    // 74 オクテットの後ろに 3 オクテットの字 → 字を割らず、次の行へ送る。
    expect(foldIcsLine(`${'a'.repeat(74)}あ`)).toEqual(['a'.repeat(74), ' あ']);
    // U+007F は 1 オクテット・U+0080 は 2 オクテット。
    expect(foldIcsLine(`${'a'.repeat(74)}\u007f`)).toEqual([`${'a'.repeat(74)}\u007f`]);
    expect(foldIcsLine(`${'a'.repeat(74)}\u0080`)).toEqual(['a'.repeat(74), ' \u0080']);
    // U+07FF は 2 オクテット・U+0800 は 3 オクテット。
    expect(foldIcsLine(`${'a'.repeat(73)}߿`)).toEqual([`${'a'.repeat(73)}߿`]);
    expect(foldIcsLine(`${'a'.repeat(73)}ࠀ`)).toEqual(['a'.repeat(73), ' ࠀ']);
    // U+FFFD は 3 オクテット・U+10000 (面を越える字) は 4 オクテットで、2 つの単位に割らない。
    expect(foldIcsLine(`${'a'.repeat(72)}�`)).toEqual([`${'a'.repeat(72)}�`]);
    expect(foldIcsLine(`${'a'.repeat(72)}\u{10000}`)).toEqual(['a'.repeat(72), ' \u{10000}']);
    expect(foldIcsLine(`${'a'.repeat(71)}\u{10000}`)).toEqual([`${'a'.repeat(71)}\u{10000}`]);
  });

  it('★ 折った行はどれも 75 オクテット以下で、つなぎ直すと元の 1 行に戻る', () => {
    const samples = ['あ'.repeat(200), `SUMMARY:${'雇用保険の資格取得届 (12 月 1 日に雇った人の分)'.repeat(6)}`, `a${'😀'.repeat(60)}`, 'aあ'.repeat(90)];
    for (const line of samples) {
      const folded = foldIcsLine(line);
      expect(folded.length).toBeGreaterThan(1);
      for (const part of folded) expect(octets(part)).toBeLessThanOrEqual(75);
      expect(folded.map((part, i) => (i === 0 ? part : part.slice(1))).join('')).toBe(line);
      for (const part of folded.slice(1)) expect(part.startsWith(' ')).toBe(true);
    }
  });
});

describe('ファイルの中身', () => {
  it('期限 1 件: 全文を留める (行の終わりは CRLF・終日の予定・終わりは次の日)', () => {
    const ics = deadlinesToIcs([deadline({})], '2026-12-11');
    expect(ics).toBe(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Service Hub//Deadline Calendar//JA',
        'CALSCALE:GREGORIAN',
        'BEGIN:VEVENT',
        'UID:income-tax-20270315@service-hub.invalid',
        'DTSTAMP:20261211T000000Z',
        'DTSTART;VALUE=DATE:20270315',
        'DTEND;VALUE=DATE:20270316',
        'SUMMARY:所得税の確定申告と納付',
        // 12 + 27 + 2 + 33 = 74 オクテット (次の「日」を足すと 77)。
        'DESCRIPTION:日付は暦どおりです (土日・祝日で延びる前の',
        // 1 + 7 + 66 = 74 オクテット。
        ' 日付)。正確な期限は、提出先か専門家に確かめてくだ',
        ' さい。',
        'TRANSP:TRANSPARENT',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    );
  });

  it('説明は、条件の文 → 休みの日の文 → 断りの順 (在る物だけ・改行は `\\n`)。題の `,` は逃がす', () => {
    const d = deadline({
      id: 'statutory-reports',
      date: '2027-01-31',
      weekend: 'sun',
      holiday: null,
      title: '題, その 2; 終わり',
      note: '前の年に払った給与や報酬についての、主な法定調書の期限です。',
    });
    const lines = unfold(deadlinesToIcs([d], '2026-12-11') as string);
    expect(lines).toContain('SUMMARY:題\\, その 2\\; 終わり');
    expect(lines).toContain(
      `DESCRIPTION:前の年に払った給与や報酬についての、主な法定調書の期限です。\\nこの日は日曜日です。延びた後の期限は、提出先に確かめてください。\\n${ICS_DISCLAIMER}`,
    );
    // 休みの日でなく条件の文も無ければ、断りだけ。
    expect(unfold(deadlinesToIcs([deadline({})], '2026-12-11') as string)).toContain(`DESCRIPTION:${ICS_DISCLAIMER}`);
    // 祝日だけのとき。
    const holiday = unfold(deadlinesToIcs([deadline({ holiday: '祝日「成人の日」' })], '2026-12-11') as string);
    expect(holiday).toContain(`DESCRIPTION:この日は祝日「成人の日」です。延びた後の期限は、提出先に確かめてください。\\n${ICS_DISCLAIMER}`);
  });

  it('月末・年末の次の日 (終わりの日付)', () => {
    const end = (date: string): string | undefined =>
      unfold(deadlinesToIcs([deadline({ date })], '2026-12-11') as string).find((l) => l.startsWith('DTEND'));
    expect(end('2027-01-31')).toBe('DTEND;VALUE=DATE:20270201');
    expect(end('2027-12-31')).toBe('DTEND;VALUE=DATE:20280101');
    expect(end('2028-02-28')).toBe('DTEND;VALUE=DATE:20280229');
    expect(end('2027-02-28')).toBe('DTEND;VALUE=DATE:20270301');
  });

  it('複数の期限は一覧の順に 1 件ずつ。同じ日付でも UID は期限ごとに違う', () => {
    const ics = deadlinesToIcs(
      [
        deadline({ id: 'withholding-slip', date: '2027-01-31', title: '源泉徴収票を本人へ渡す' }),
        deadline({ id: 'statutory-reports', date: '2027-01-31', title: '法定調書の提出 (税務署へ)' }),
        deadline({ id: 'depreciable-asset', date: '2027-01-31', done: true }),
        deadline({ id: 'employment-insurance-enroll', date: '2026-11-10', daysLeft: -31 }),
      ],
      '2026-12-11',
    ) as string;
    const lines = unfold(ics);
    expect(lines.filter((l) => l.startsWith('UID:'))).toEqual([
      'UID:withholding-slip-20270131@service-hub.invalid',
      'UID:statutory-reports-20270131@service-hub.invalid',
    ]);
    expect(lines.filter((l) => l.startsWith('SUMMARY:'))).toEqual(['SUMMARY:源泉徴収票を本人へ渡す', 'SUMMARY:法定調書の提出 (税務署へ)']);
    expect(lines.filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(2);
    expect(lines.filter((l) => l === 'END:VEVENT')).toHaveLength(2);
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines.slice(-2)).toEqual(['END:VCALENDAR', '']);
  });

  it('入れる期限が無い・今日の日付が暦に無いときは作らない (空のファイルを作らない)', () => {
    expect(deadlinesToIcs([], '2026-12-11')).toBeNull();
    expect(deadlinesToIcs([deadline({ done: true }), deadline({ daysLeft: -1 })], '2026-12-11')).toBeNull();
    expect(deadlinesToIcs([deadline({})], '2026-02-31')).toBeNull();
    expect(deadlinesToIcs([deadline({})], '')).toBeNull();
    expect(deadlinesToIcs([deadline({})], '2026-12-11')).not.toBeNull();
  });

  it('★ 実物の一覧 (全部の欄を選んだ設定) でも、どの行も 75 オクテット以下・CRLF だけで終わる', () => {
    const all: DeadlineSettings = {
      ...EMPTY_DEADLINE_SETTINGS,
      entity: 'corporation',
      fiscalEndMonth: 3,
      corpInterim: 'yes',
      withholding: 'monthly',
      residentTax: 'yes',
      laborInsurance: 'yes',
      socialInsurance: 'yes',
      hiredOn: '2026-12-01',
      hiredOn2: '2026-12-15',
      hiredOn3: '2027-01-05',
    };
    const deadlines = upcomingDeadlines(all, '2026-12-11');
    const ics = deadlinesToIcs(deadlines, '2026-12-11') as string;
    const physical = ics.split('\r\n');
    expect(physical.length).toBeGreaterThan(100);
    for (const line of physical) {
      expect(octets(line)).toBeLessThanOrEqual(75);
      expect(line).not.toMatch(/[\r\n]/);
    }
    // 1 件ずつ、題がそのまま入っている (この一覧の題に、逃がす字は `,` も `;` も無い)。
    const summaries = unfold(ics).filter((l) => l.startsWith('SUMMARY:'));
    expect(summaries).toEqual(deadlines.map((d) => `SUMMARY:${d.title}`));
    expect(summaries.length).toBeGreaterThanOrEqual(13);
  });
});

describe('★ 読み直しても同じ答え (直下の値をすべて主張する)', () => {
  it('形式の名前と文は記録した値のまま', async () => {
    const m = await rereadModule<typeof import('../deadlineIcs')>(import.meta.url, '../deadlineIcs');
    const values = Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v !== 'function'));
    expect(values).toEqual({
      ICS_MIME: 'text/calendar;charset=utf-8',
      ICS_DISCLAIMER: '日付は暦どおりです (土日・祝日で延びる前の日付)。正確な期限は、提出先か専門家に確かめてください。',
      ICS_SCOPE_NOTE:
        'いま出ている期限のうち、済んでいない物を 1 つのファイルにします (過ぎた期限は入りません。入れる期限が無いときは押せません)。'
        + '入るのは次の回だけです —— 期限が変わったら、もう一度保存してください。'
        + 'お使いのカレンダーアプリが、このファイル (.ics) の読み込みに対応している必要があります。',
    });
    expect(ICS_MIME).toBe(m.ICS_MIME);
    expect(ICS_SCOPE_NOTE).toBe(m.ICS_SCOPE_NOTE);
    // 読み直した計算も、同じ折り方をする (上限の 75 は直下の値)。
    expect(m.foldIcsLine('a'.repeat(76))).toEqual(['a'.repeat(75), ' a']);
    expect(m.foldIcsLine('a'.repeat(75))).toEqual(['a'.repeat(75)]);
  });
});
