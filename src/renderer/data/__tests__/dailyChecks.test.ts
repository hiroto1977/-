/**
 * 毎日の点検の純関数 (2026-12-16)。項目はアプリが決めず、記録はその日の項目の名前ごと残す。
 */
import { describe, expect, it } from 'vitest';
import {
  WEEKDAY_LABELS,
  isoWeekday,
  DAILY_CHECK_QUIET_AFTER_DAYS,
  MAX_CHECK_ITEMS,
  MAX_CHECK_ITEM_CHARS,
  MAX_CHECK_NOTE_CHARS,
  MAX_SHEET_COLUMNS,
  checkItemLabels,
  checkMonthReview,
  checkSheet,
  dailyCheckGap,
  hasCheckLogOn,
  missedChecks,
  parseCheckItem,
  parseCheckLog,
  sheetColumnGroups,
  storedChecks,
} from '../dailyChecks';

const many = (n: number): string[] => Array.from({ length: n }, (_, i) => `項目${i + 1}`);

describe('点検の項目', () => {
  it('前後の空白を落として項目にする', () => {
    expect(parseCheckItem({ label: '  火の元を確かめた ' }, [])).toEqual({ label: '火の元を確かめた' });
  });

  it('空・文字列でない物は断る', () => {
    expect(() => parseCheckItem({ label: '   ' }, [])).toThrow(new Error('項目の名前が未入力です'));
    expect(() => parseCheckItem({ label: 42 }, [])).toThrow(new Error('項目の名前が未入力です'));
    expect(() => parseCheckItem({}, [])).toThrow(new Error('項目の名前が未入力です'));
  });

  it('長さは文字で数える —— 上限ちょうどは通し、+1 は断る (絵文字も 1 文字)', () => {
    expect(parseCheckItem({ label: '😀'.repeat(MAX_CHECK_ITEM_CHARS) }, []).label).toBe('😀'.repeat(MAX_CHECK_ITEM_CHARS));
    expect(() => parseCheckItem({ label: 'あ'.repeat(MAX_CHECK_ITEM_CHARS + 1) }, [])).toThrow(
      new Error(`項目の名前は ${MAX_CHECK_ITEM_CHARS} 文字以内で入力してください`),
    );
  });

  it('同じ名前の 2 つ目は断る (空白を落とした後で比べる)', () => {
    expect(() => parseCheckItem({ label: ' 戸締まりをした ' }, ['戸締まりをした'])).toThrow(new Error('「戸締まりをした」は既に項目にあります'));
    expect(parseCheckItem({ label: '戸締まりをした' }, ['火の元を確かめた']).label).toBe('戸締まりをした');
  });

  it('数の天井 —— 上限の 1 つ手前までは足せ、上限に達していれば断る', () => {
    expect(parseCheckItem({ label: '最後の 1 つ' }, many(MAX_CHECK_ITEMS - 1)).label).toBe('最後の 1 つ');
    expect(() => parseCheckItem({ label: 'もう 1 つ' }, many(MAX_CHECK_ITEMS))).toThrow(
      new Error(`項目は ${MAX_CHECK_ITEMS} 個までです（使わない項目を外してから足してください）`),
    );
  });

  it('保管した行からは、読める名前だけを並びのまま取り出す (読めない行・同じ名前の 2 つ目・天井の先は落とす)', () => {
    const rows = [
      { label: '火の元を確かめた' },
      { label: 42 },
      {},
      { label: '   ' },
      { label: 'あ'.repeat(MAX_CHECK_ITEM_CHARS + 1) },
      { label: ' 戸締まりをした ' },
      { label: '火の元を確かめた' },
    ];
    expect(checkItemLabels(rows)).toEqual(['火の元を確かめた', '戸締まりをした']);
    expect(checkItemLabels(many(MAX_CHECK_ITEMS + 5).map((label) => ({ label })))).toEqual(many(MAX_CHECK_ITEMS));
    expect(checkItemLabels([])).toEqual([]);
  });
});

describe('1 日の記録', () => {
  const checks = [
    { label: '火の元を確かめた', ok: true },
    { label: '戸締まりをした', ok: false },
  ];

  it('日付・項目ごとの結果・気づいたことを記録にする (気づいたことが空なら欄ごと持たない)', () => {
    expect(parseCheckLog({ date: '2026-12-16', checks, note: ' 異常なし ' })).toEqual({ date: '2026-12-16', checks, note: '異常なし' });
    const bare = parseCheckLog({ date: '2026-12-16', checks, note: '  ' });
    expect(bare).toEqual({ date: '2026-12-16', checks });
    expect('note' in bare).toBe(false);
    expect('note' in parseCheckLog({ date: '2026-12-16', checks })).toBe(false);
  });

  it('項目の名前の前後の空白を落とす', () => {
    expect(parseCheckLog({ date: '2026-12-16', checks: [{ label: ' 火の元 ', ok: true }] }).checks).toEqual([{ label: '火の元', ok: true }]);
  });

  it('暦に無い日・形の違う日付は断る', () => {
    for (const date of ['2026-02-31', '2026/12/16', '', undefined, 20261216]) {
      expect(() => parseCheckLog({ date, checks }), String(date)).toThrow(new Error('記録した日は YYYY-MM-DD 形式で入力してください'));
    }
  });

  it('項目が 1 つも無い記録は断る (配列でない物も)', () => {
    for (const c of [[], undefined, 'x', { length: 1 }]) {
      expect(() => parseCheckLog({ date: '2026-12-16', checks: c })).toThrow(new Error('点検の項目がありません（先に項目を足してください）'));
    }
  });

  it('項目の数は上限ちょうどまで', () => {
    const at = many(MAX_CHECK_ITEMS).map((label) => ({ label, ok: true }));
    expect(parseCheckLog({ date: '2026-12-16', checks: at }).checks).toHaveLength(MAX_CHECK_ITEMS);
    expect(() => parseCheckLog({ date: '2026-12-16', checks: [...at, { label: '超えた分', ok: true }] })).toThrow(
      new Error(`項目は ${MAX_CHECK_ITEMS} 個までです`),
    );
  });

  it('名前が読めない・確かめたかが真偽でない結果は断る', () => {
    const bad = [{ label: '', ok: true }, { label: 'あ'.repeat(MAX_CHECK_ITEM_CHARS + 1), ok: true }, { label: '火の元', ok: 'yes' }, { ok: true }, null, 'x'];
    for (const c of bad) {
      expect(() => parseCheckLog({ date: '2026-12-16', checks: [c] }), JSON.stringify(c)).toThrow(new Error('項目を確かめたかを選んでください'));
    }
  });

  it('気づいたことは上限ちょうどまで (文字で数える)', () => {
    expect(parseCheckLog({ date: '2026-12-16', checks, note: '😀'.repeat(MAX_CHECK_NOTE_CHARS) }).note).toBe('😀'.repeat(MAX_CHECK_NOTE_CHARS));
    expect(() => parseCheckLog({ date: '2026-12-16', checks, note: 'あ'.repeat(MAX_CHECK_NOTE_CHARS + 1) })).toThrow(
      new Error(`気づいたことは ${MAX_CHECK_NOTE_CHARS} 文字以内で入力してください`),
    );
  });
});

describe('保管した記録の読み取り', () => {
  it('読める結果だけを取り出す (壊れた要素は落とし、行は残す)', () => {
    const row = { date: '2026-12-16', checks: [{ label: ' 火の元 ', ok: true }, null, { label: 42, ok: true }, { label: '戸締まり', ok: 'no' }, { label: '釣り銭', ok: false }] };
    expect(storedChecks(row)).toEqual([
      { label: '火の元', ok: true },
      { label: '釣り銭', ok: false },
    ]);
    expect(missedChecks(row)).toEqual(['釣り銭']);
  });

  it('checks が配列でない記録は、結果 0 件として読む (投げない)', () => {
    for (const checks of [undefined, 'x', 42, { 0: { label: 'a', ok: false } }]) {
      expect(storedChecks({ date: '2026-12-16', checks })).toEqual([]);
      expect(missedChecks({ date: '2026-12-16', checks })).toEqual([]);
    }
  });

  it('天井より多い結果は、天井までしか読まない', () => {
    const checks = many(MAX_CHECK_ITEMS + 3).map((label) => ({ label, ok: false }));
    expect(storedChecks({ checks })).toHaveLength(MAX_CHECK_ITEMS);
  });

  it('その日の記録が在るか', () => {
    const rows = [{ date: '2026-12-15' }, { date: 42 }];
    expect(hasCheckLogOn('2026-12-15', rows)).toBe(true);
    expect(hasCheckLogOn('2026-12-16', rows)).toBe(false);
    expect(hasCheckLogOn('2026-12-16', [])).toBe(false);
  });
});

describe('毎月の振り返り', () => {
  const ok = (label: string) => ({ label, ok: true });
  const ng = (label: string) => ({ label, ok: false });

  it('月ごとに、記録した日と、項目ごとに確かめなかった日を数える (新しい月から)', () => {
    const rows = [
      { date: '2026-11-30', checks: [ok('火の元'), ng('戸締まり')] },
      { date: '2026-12-01', checks: [ng('戸締まり'), ng('火の元')] },
      { date: '2026-12-02', checks: [ok('戸締まり'), ng('火の元')] },
      { date: '2026-12-03', checks: [ok('戸締まり'), ok('火の元')] },
    ];
    expect(checkMonthReview(rows)).toEqual({
      months: [
        { month: '2026-12', days: 3, missed: [{ label: '戸締まり', days: 1 }, { label: '火の元', days: 2 }] },
        { month: '2026-11', days: 1, missed: [{ label: '戸締まり', days: 1 }] },
      ],
      unreadable: 0,
    });
  });

  it('同じ日の 2 件は 1 日として数える (確かめなかった日も)', () => {
    const rows = [
      { date: '2026-12-01', checks: [ng('火の元')] },
      { date: '2026-12-01', checks: [ng('火の元')] },
    ];
    expect(checkMonthReview(rows).months).toEqual([{ month: '2026-12', days: 1, missed: [{ label: '火の元', days: 1 }] }]);
  });

  it('日付が読めない記録は月に入れず、数だけ返す', () => {
    const rows = [{ date: '2026-02-31', checks: [ng('火の元')] }, { checks: [ng('火の元')] }, { date: '2026-12-01', checks: [ok('火の元')] }];
    expect(checkMonthReview(rows)).toEqual({ months: [{ month: '2026-12', days: 1, missed: [] }], unreadable: 2 });
  });

  it('記録が無ければ月も無い', () => {
    expect(checkMonthReview([])).toEqual({ months: [], unreadable: 0 });
  });
});

describe('記録用紙 (1 か月分)', () => {
  const ok = (label: string) => ({ label, ok: true });
  const ng = (label: string) => ({ label, ok: false });

  it('★ その月の全部の日が 1 行ずつ並び、記録の無い日は空の行 (手で書く欄)', () => {
    const sheet = checkSheet('2026-02', [{ date: '2026-02-03', checks: [ok('火の元'), ng('戸締まり')], note: '裏口' }], ['火の元', '戸締まり'])!;
    expect(sheet.columns).toEqual(['火の元', '戸締まり']);
    expect(sheet.rows).toHaveLength(28);
    expect(sheet.rows.map((r) => r.date)).toEqual(Array.from({ length: 28 }, (_, i) => `2026-02-${String(i + 1).padStart(2, '0')}`));
    expect(sheet.rows[2]).toEqual({ date: '2026-02-03', marks: ['○', '×'], note: '裏口', recorded: true });
    expect(sheet.rows[0]).toEqual({ date: '2026-02-01', marks: ['', ''], note: '', recorded: false });
    expect(sheet.rows.filter((r) => r.recorded)).toHaveLength(1);
  });

  it('月の日数は暦どおり (うるう年の 2 月は 29 行・12 月は 31 行)', () => {
    expect(checkSheet('2028-02', [], [])!.rows).toHaveLength(29);
    expect(checkSheet('2026-12', [], [])!.rows).toHaveLength(31);
    expect(checkSheet('2026-04', [], [])!.rows).toHaveLength(30);
  });

  it('★ 列は、その月の記録に出た項目 (日付の古い順) の後に、今の項目のうちまだ出ていない物', () => {
    const rows = [
      { date: '2026-12-05', checks: [ok('釣り銭'), ok('火の元')] },
      { date: '2026-12-02', checks: [ok('火の元'), ng('外した項目')] },
      { date: '2026-11-30', checks: [ok('先月だけの項目')] },
    ];
    const sheet = checkSheet('2026-12', rows, ['戸締まり', '火の元'])!;
    expect(sheet.columns).toEqual(['火の元', '外した項目', '釣り銭', '戸締まり']);
    // 外した項目も、記録した日の印が残る。その日の記録に無い項目は空欄 (「確かめなかった」と書かない)。
    expect(sheet.rows[1]!.marks).toEqual(['○', '×', '', '']);
    expect(sheet.rows[4]!.marks).toEqual(['○', '', '○', '']);
  });

  it('同じ日の 2 件は 2 行になる', () => {
    const rows = [
      { date: '2026-12-01', checks: [ok('火の元')] },
      { date: '2026-12-01', checks: [ng('火の元')] },
    ];
    const sheet = checkSheet('2026-12', rows, [])!;
    expect(sheet.rows).toHaveLength(32);
    expect(sheet.rows.slice(0, 2).map((r) => r.marks)).toEqual([['○'], ['×']]);
  });

  it('気づいたことが文字列でない記録は、空欄にする (投げない)', () => {
    const sheet = checkSheet('2026-12', [{ date: '2026-12-01', checks: [ok('火の元')], note: { a: 1 } }], [])!;
    expect(sheet.rows[0]).toEqual({ date: '2026-12-01', marks: ['○'], note: '', recorded: true });
  });

  it('項目も記録も無ければ、列の無い空の用紙', () => {
    const sheet = checkSheet('2026-12', [], [])!;
    expect(sheet.columns).toEqual([]);
    expect(sheet.rows.every((r) => !r.recorded && r.marks.length === 0)).toBe(true);
  });

  it('★ 読めない月は null (用紙を作らない)', () => {
    for (const month of ['2026-13', '2026-1', '2026/12', '', undefined, 202612, '2026-12-01']) {
      expect(checkSheet(month, [], ['火の元']), String(month)).toBeNull();
    }
  });
});

describe('記録用紙の列を、表 1 つぶんずつに分ける', () => {
  it('表 1 つの列の数は、項目の天井と同じ (項目を入れ替えていない月は必ず表 1 つ)', () => {
    expect(MAX_SHEET_COLUMNS).toBe(MAX_CHECK_ITEMS);
    expect(MAX_SHEET_COLUMNS).toBe(30);
  });

  it('列が無くても表は 1 つ (日と「気づいたこと」だけ)', () => {
    expect(sheetColumnGroups(0)).toEqual([{ start: 0, count: 0 }]);
  });

  it('★ 境目: 30 列までは表 1 つ・31 列から 2 つ', () => {
    expect(sheetColumnGroups(1)).toEqual([{ start: 0, count: 1 }]);
    expect(sheetColumnGroups(30)).toEqual([{ start: 0, count: 30 }]);
    expect(sheetColumnGroups(31)).toEqual([
      { start: 0, count: 30 },
      { start: 30, count: 1 },
    ]);
  });

  it('60 列は 30 列ずつ 2 つ・61 列は 3 つ (最後の表は余りだけ)', () => {
    expect(sheetColumnGroups(60)).toEqual([
      { start: 0, count: 30 },
      { start: 30, count: 30 },
    ]);
    expect(sheetColumnGroups(61)).toEqual([
      { start: 0, count: 30 },
      { start: 30, count: 30 },
      { start: 60, count: 1 },
    ]);
  });

  it('分けた範囲は、列を漏れなく・重なりなく覆う', () => {
    for (const n of [0, 1, 29, 30, 31, 59, 60, 61, 95]) {
      const groups = sheetColumnGroups(n);
      expect([n, groups.reduce((sum, g) => sum + g.count, 0)]).toEqual([n, n]);
      expect([n, groups.every((g, i) => g.start === i * MAX_SHEET_COLUMNS && g.count <= MAX_SHEET_COLUMNS)]).toEqual([n, true]);
    }
  });
});

describe('今日の点検がまだか (ホームの「今やること」へ渡す)', () => {
  const ITEMS = [{ label: '火の元' }, { label: '戸締まり' }];
  const TODAY = '2026-12-17';

  it('昨日まで記録していて、今日がまだなら知らせる (項目の数・最後の日・日数)', () => {
    expect(dailyCheckGap(ITEMS, [{ date: '2026-12-15' }, { date: '2026-12-16' }], TODAY, [])).toEqual({
      items: 2,
      lastDate: '2026-12-16',
      days: 1,
    });
  });

  it('最後の記録は、並びに依らずいちばん新しい日', () => {
    expect(dailyCheckGap(ITEMS, [{ date: '2026-12-14' }, { date: '2026-12-11' }], TODAY, [])).toEqual({
      items: 2,
      lastDate: '2026-12-14',
      days: 3,
    });
  });

  it('今日の記録が在れば知らせない', () => {
    expect(dailyCheckGap(ITEMS, [{ date: '2026-12-16' }, { date: TODAY }], TODAY, [])).toBeNull();
  });

  it('項目を 1 つも決めていなければ知らせない (記録が在っても)', () => {
    expect(dailyCheckGap([], [{ date: '2026-12-16' }], TODAY, [])).toBeNull();
    // 名前が読めない項目は数えない。
    expect(dailyCheckGap([{ label: 42 }, { label: '' }], [{ date: '2026-12-16' }], TODAY, [])).toBeNull();
  });

  it('記録が 1 件も無ければ知らせない (始めていない)', () => {
    expect(dailyCheckGap(ITEMS, [], TODAY, [])).toBeNull();
  });

  it(`★ 境目: ${DAILY_CHECK_QUIET_AFTER_DAYS} 日前までは知らせ、それより前は黙る (使うのをやめたと見る)`, () => {
    expect(DAILY_CHECK_QUIET_AFTER_DAYS).toBe(7);
    expect(dailyCheckGap(ITEMS, [{ date: '2026-12-10' }], TODAY, [])).toEqual({ items: 2, lastDate: '2026-12-10', days: 7 });
    expect(dailyCheckGap(ITEMS, [{ date: '2026-12-09' }], TODAY, [])).toBeNull();
  });

  it('今日より先の日付の記録が在れば知らせない', () => {
    expect(dailyCheckGap(ITEMS, [{ date: '2026-12-16' }, { date: '2026-12-18' }], TODAY, [])).toBeNull();
  });

  it('日付が読めない記録は数えない (読める行だけで決める)', () => {
    const unreadable = [{ date: '2026-13-01' }, { date: 20261216 }, { date: '2026-12-99' }, {}];
    expect(dailyCheckGap(ITEMS, unreadable, TODAY, [])).toBeNull();
    expect(dailyCheckGap(ITEMS, [...unreadable, { date: '2026-12-16' }], TODAY, [])).toEqual({ items: 2, lastDate: '2026-12-16', days: 1 });
  });

  it('今日の日付が読めなければ知らせない', () => {
    expect(dailyCheckGap(ITEMS, [{ date: '2026-12-16' }], 'today', [])).toBeNull();
  });
});

describe('定休日には「今日の点検がまだ」を出さない (2026-12-18)', () => {
  const ITEMS = [{ label: '火の元' }];
  const LOGS = [{ date: '2026-12-16' }];
  // 2026-12-17 は木曜 (4)。

  it('曜日: 0 = 日曜 … 6 = 土曜。暦に無い日・読めない値は null', () => {
    expect(isoWeekday('2026-12-17')).toBe(4);
    expect(isoWeekday('2026-12-20')).toBe(0);
    expect(isoWeekday('2026-12-19')).toBe(6);
    expect(isoWeekday('2024-02-29')).toBe(4);
    for (const v of ['2026-02-30', '2026-12', 'x', 20261217, null]) expect(isoWeekday(v)).toBeNull();
    expect(WEEKDAY_LABELS).toEqual(['日', '月', '火', '水', '木', '金', '土']);
  });

  it('今日の曜日が休みなら知らせない。他の曜日が休みでも、今日が営業日なら知らせる', () => {
    expect(dailyCheckGap(ITEMS, LOGS, '2026-12-17', [4])).toBeNull();
    expect(dailyCheckGap(ITEMS, LOGS, '2026-12-17', [0, 6])).toEqual({ items: 1, lastDate: '2026-12-16', days: 1 });
    // 休みの曜日が無ければ (空) 今までどおり。
    expect(dailyCheckGap(ITEMS, LOGS, '2026-12-17', [])).toEqual({ items: 1, lastDate: '2026-12-16', days: 1 });
  });

  it('休みの次の営業日は、最後の記録からの日数で知らせる (土曜に記録・日曜休み・月曜)', () => {
    expect(dailyCheckGap(ITEMS, [{ date: '2026-12-19' }], '2026-12-20', [0])).toBeNull();
    expect(dailyCheckGap(ITEMS, [{ date: '2026-12-19' }], '2026-12-21', [0])).toEqual({ items: 1, lastDate: '2026-12-19', days: 2 });
  });
});
