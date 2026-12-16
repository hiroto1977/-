/**
 * 毎日の点検の純関数 (2026-12-16)。項目はアプリが決めず、記録はその日の項目の名前ごと残す。
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_CHECK_ITEMS,
  MAX_CHECK_ITEM_CHARS,
  MAX_CHECK_NOTE_CHARS,
  checkItemLabels,
  checkMonthReview,
  hasCheckLogOn,
  missedChecks,
  parseCheckItem,
  parseCheckLog,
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
