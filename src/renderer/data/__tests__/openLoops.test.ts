/**
 * やりかけの用事 (`data/openLoops.ts`) —— 士業への相談と、KPI 改善サイクルの途中。
 *
 * 今日の日付は引数で渡す (壁時計に依らない)。改善サイクルは実物の書き手 (`parseGoal` / `parseCycle`) で組む。
 */
import { describe, expect, it } from 'vitest';
import type { KpiActual } from '../kpiActuals';
import { MAX_CONSECUTIVE_MISSES } from '../kpiImprovementLoop';
import { parseCycle, parseGoal, type ImprovementRecord } from '../kpiImprovementStore';
import {
  improvementWait,
  openConsultations,
  SALES_GAP_NOTICE_DAYS,
  SALES_GAP_QUIET_AFTER_DAYS,
  salesRecordGap,
  weeklyNumbersGap,
  WEEKLY_NUMBERS_QUIET_AFTER_WEEKS,
} from '../openLoops';
import { MAX_CONSULTATION_TOPIC_CHARS } from '../shigyoDirectory';
import type { StoredRecord } from '../store';

const TODAY = '2027-03-10';
const consult = (serviceId: unknown, date: unknown, topic: unknown, status: unknown) => ({ serviceId, date, topic, status });

describe('士業への相談', () => {
  it('1 件も無ければ 0 件・開く画面も無い', () => {
    expect(openConsultations([], TODAY)).toEqual({ count: 0, target: null, oldest: null });
  });

  it('完了になっていない相談を数え、いちばん古い相談の士業を開く画面にする', () => {
    expect(
      openConsultations(
        [
          consult('lawyer', '2027-02-20', '契約書の確認', '相談中'),
          consult('tax-accountant', '2027-01-15', '決算前の節税相談', '対応中'),
          consult('cpa', '2027-03-10', '監査の準備', '相談予約'),
          consult('lawyer', '2026-12-01', '済んだ相談', '完了'),
        ],
        TODAY,
      ),
    ).toEqual({ count: 3, target: 'tax-accountant', oldest: { date: '2027-01-15', topic: '決算前の節税相談' } });
  });

  it('同じ日の相談は、先の 1 件をいちばん古い相談にする', () => {
    expect(
      openConsultations([consult('lawyer', '2027-01-15', '先', '相談中'), consult('cpa', '2027-01-15', '後', '相談中')], TODAY),
    ).toEqual({ count: 2, target: 'lawyer', oldest: { date: '2027-01-15', topic: '先' } });
  });

  it('相談日が今日より先の予約は数えない (今日の相談は数える)', () => {
    expect(openConsultations([consult('lawyer', '2027-03-11', '明日', '相談予約')], TODAY)).toEqual({ count: 0, target: null, oldest: null });
    expect(openConsultations([consult('lawyer', '2027-03-10', '今日', '相談予約')], TODAY).count).toBe(1);
  });

  it('日付が読めない相談も数える —— 開く画面は最初の 1 件の士業・いちばん古い相談は言わない', () => {
    expect(
      openConsultations([consult('sme-consultant', '2027-02-31', 'a', '相談中'), consult('lawyer', 20270101, 'b', '相談中')], TODAY),
    ).toEqual({ count: 2, target: 'sme-consultant', oldest: null });
  });

  it('日付が読める相談が後から来たら、そちらの士業を開く', () => {
    expect(
      openConsultations([consult('sme-consultant', '', 'a', '相談中'), consult('lawyer', '2027-01-01', 'b', '相談中')], TODAY),
    ).toEqual({ count: 2, target: 'lawyer', oldest: { date: '2027-01-01', topic: 'b' } });
  });

  it('士業の画面に出ない行 (serviceId が士業でない・読めない) は数えない', () => {
    expect(
      openConsultations(
        [consult('github', '2027-01-01', 'a', '相談中'), consult(42, '2027-01-01', 'b', '相談中'), consult(undefined, '2027-01-01', 'c', '相談中')],
        TODAY,
      ),
    ).toEqual({ count: 0, target: null, oldest: null });
  });

  it('状態が読めない行は、完了していない側へ数える (落とさない)', () => {
    expect(openConsultations([consult('lawyer', '2027-01-01', 'a', undefined), consult('lawyer', '2027-01-02', 'b', 7)], TODAY).count).toBe(2);
  });

  it('相談テーマは入口と同じ天井で切り、文字列でなければ空にする', () => {
    const long = 'あ'.repeat(MAX_CONSULTATION_TOPIC_CHARS + 50);
    const got = openConsultations([consult('lawyer', '2027-01-01', long, '相談中')], TODAY).oldest!;
    expect(got.topic).toBe('あ'.repeat(MAX_CONSULTATION_TOPIC_CHARS) + '…');
    expect(openConsultations([consult('lawyer', '2027-01-01', { a: 1 }, '相談中')], TODAY).oldest).toEqual({ date: '2027-01-01', topic: '' });
  });
});

let seq = 0;
const stored = (data: ImprovementRecord): StoredRecord<ImprovementRecord> => {
  seq += 1;
  return { id: `r${seq}`, collection: 'kpi-improvement-cycles', createdAt: seq, updatedAt: seq, data };
};
/** 営業利益率 = (売上 − 原価) / 売上。販管費ほかは 0。 */
const actual = (period: string, revenue: number, cogs: number): KpiActual => ({
  period,
  unit: '全社',
  revenue,
  cogs,
  advertising: 0,
  sga: 0,
  depreciation: 0,
});
const goal = (pct: number) => stored(parseGoal({ targetMarginPct: pct }));
const cycle = (leverId: string, beforePeriod: string, afterPeriod: string) =>
  stored(parseCycle({ leverId, expectedGainPt: 5, beforePeriod, afterPeriod }));

describe('KPI 改善サイクル', () => {
  it('目標が未設定なら、途中ではない (記録が在っても)', () => {
    expect(improvementWait([], [actual('2027-01', 1000, 900)], '2027-03')).toBeNull();
    expect(improvementWait([cycle('cogs', '2027-01', '2027-02')], [actual('2027-01', 1000, 900)], '2027-03')).toBeNull();
  });

  it('結果待ちの月がもう過ぎていれば、その月を返す', () => {
    const records = [goal(30), cycle('cogs', '2027-01', '2027-02')];
    expect(improvementWait(records, [actual('2027-01', 1000, 900)], '2027-03')).toEqual({ kind: 'await', period: '2027-02' });
  });

  it('結果待ちの月が今月・先の月なら知らせない (実績がまだ出ない)', () => {
    const records = [goal(30), cycle('cogs', '2027-01', '2027-02')];
    expect(improvementWait(records, [actual('2027-01', 1000, 900)], '2027-02')).toBeNull();
    expect(improvementWait(records, [actual('2027-01', 1000, 900)], '2027-01')).toBeNull();
    expect(improvementWait(records, [actual('2027-01', 1000, 900)], '')).toBeNull();
  });

  it('見込み外れが続いて止まったら、止まった理由を返す', () => {
    const records = [goal(30), cycle('cogs', '2027-01', '2027-02'), cycle('advertising', '2027-02', '2027-03'), cycle('sga', '2027-03', '2027-04')];
    const flatMonths = ['2027-01', '2027-02', '2027-03', '2027-04'].map((p) => actual(p, 1000, 900));
    expect(MAX_CONSECUTIVE_MISSES).toBe(3);
    expect(improvementWait(records, flatMonths, '2027-05')).toEqual({
      kind: 'stopped',
      reason: '見込みを外す周が連続 3 回に達しました。目標か打ち手の前提を見直してください。',
    });
  });

  it('次の打ち手を選べる・目標に届いた・実績が無い、は途中ではない', () => {
    // 次の打ち手を選べる (記録なし・目標に届いていない)
    expect(improvementWait([goal(30)], [actual('2027-01', 1000, 900)], '2027-03')).toBeNull();
    // 目標に届いた
    expect(improvementWait([goal(30)], [actual('2027-01', 1000, 500)], '2027-03')).toBeNull();
    // 実績が 1 件も無い
    expect(improvementWait([goal(30)], [], '2027-03')).toBeNull();
  });
});

describe('週ごとの数字の書き忘れ (見張りアシスタント)', () => {
  // 2027-03-10 は水曜日。今週の月曜日は 03-08・先週の月曜日は 03-01。
  const week = (w: unknown) => ({ week: w, xPosts: 1 });

  it('記録が 1 件も無ければ知らせない (始めていない)', () => {
    expect(weeklyNumbersGap([], TODAY)).toBeNull();
  });

  it('先週ぶんが在れば知らせない・今週ぶんだけ在っても知らせない', () => {
    expect(weeklyNumbersGap([week('2027-03-01')], TODAY)).toBeNull();
    expect(weeklyNumbersGap([week('2027-03-08')], TODAY)).toBeNull();
  });

  it('最後の記録が先々週なら、先週ぶんの 1 週が抜けている', () => {
    expect(weeklyNumbersGap([week('2027-02-22')], TODAY)).toEqual({ week: '2027-03-01', lastRecorded: '2027-02-22', missed: 1 });
  });

  it('いちばん新しい記録で決める (並びの順に依らない)', () => {
    expect(weeklyNumbersGap([week('2027-02-08'), week('2027-02-15'), week('2027-02-01')], TODAY)).toEqual({
      week: '2027-03-01',
      lastRecorded: '2027-02-15',
      missed: 2,
    });
  });

  it(`${WEEKLY_NUMBERS_QUIET_AFTER_WEEKS} 週ぶんの抜けまでは知らせ、それより長ければ知らせない (使うのをやめたと見る)`, () => {
    expect(WEEKLY_NUMBERS_QUIET_AFTER_WEEKS).toBe(4);
    expect(weeklyNumbersGap([week('2027-02-01')], TODAY)).toEqual({ week: '2027-03-01', lastRecorded: '2027-02-01', missed: 4 });
    expect(weeklyNumbersGap([week('2027-01-25')], TODAY)).toBeNull();
  });

  it('月曜日でない日付の記録は、その週の月曜日として読む', () => {
    expect(weeklyNumbersGap([week('2027-02-25')], TODAY)).toEqual({ week: '2027-03-01', lastRecorded: '2027-02-22', missed: 1 });
  });

  it('週の日付が読めない行は数えない (読める行だけで決める)', () => {
    expect(weeklyNumbersGap([week('2027-02-31'), week(20270222), week(undefined)], TODAY)).toBeNull();
    expect(weeklyNumbersGap([week('2027-02-31'), week('2027-02-22'), week(null)], TODAY)).toEqual({
      week: '2027-03-01',
      lastRecorded: '2027-02-22',
      missed: 1,
    });
  });

  it('先の週の記録 (日付の打ち間違い) が在れば知らせない', () => {
    expect(weeklyNumbersGap([week('2027-02-22'), week('2027-04-05')], TODAY)).toBeNull();
  });

  it('今日の日付が読めなければ知らせない', () => {
    expect(weeklyNumbersGap([week('2027-02-22')], '2027-02-31')).toBeNull();
    expect(weeklyNumbersGap([week('2027-02-22')], '')).toBeNull();
  });

  it('月曜日・日曜日でも、今週と先週の境目は月曜始まりで決める', () => {
    // 03-08 (月): 今週は 03-08・先週は 03-01。
    expect(weeklyNumbersGap([week('2027-02-22')], '2027-03-08')).toEqual({ week: '2027-03-01', lastRecorded: '2027-02-22', missed: 1 });
    // 03-07 (日): 今週は 03-01・先週は 02-22 —— 02-22 の記録が在るので知らせない。
    expect(weeklyNumbersGap([week('2027-02-22')], '2027-03-07')).toBeNull();
  });
});

describe('売上の記録の止まり', () => {
  const sale = (date: unknown) => ({ date, channel: 'direct', amount: 1000, orders: 1 });

  it('記録が 1 件も無ければ知らせない (始めていない)', () => {
    expect(salesRecordGap([], TODAY)).toBeNull();
  });

  it(`最後の記録から ${SALES_GAP_NOTICE_DAYS} 日たつまでは知らせない・ちょうどその日から知らせる`, () => {
    expect(SALES_GAP_NOTICE_DAYS).toBe(14);
    // 2027-03-10 の 13 日前は 02-25・14 日前は 02-24。
    expect(salesRecordGap([sale('2027-02-25')], TODAY)).toBeNull();
    expect(salesRecordGap([sale('2027-02-24')], TODAY)).toEqual({ lastDate: '2027-02-24', days: 14 });
  });

  it(`${SALES_GAP_QUIET_AFTER_DAYS} 日ちょうどまでは知らせ、過ぎたら知らせない (使うのをやめたと見る)`, () => {
    expect(SALES_GAP_QUIET_AFTER_DAYS).toBe(45);
    // 45 日前は 01-24・46 日前は 01-23。
    expect(salesRecordGap([sale('2027-01-24')], TODAY)).toEqual({ lastDate: '2027-01-24', days: 45 });
    expect(salesRecordGap([sale('2027-01-23')], TODAY)).toBeNull();
  });

  it('いちばん新しい記録で決める (並びの順に依らない)', () => {
    expect(salesRecordGap([sale('2027-02-01'), sale('2027-02-20'), sale('2027-01-15')], TODAY)).toEqual({ lastDate: '2027-02-20', days: 18 });
    // 新しい記録が 1 件在れば、古い記録が何件在っても知らせない。
    expect(salesRecordGap([sale('2027-02-01'), sale('2027-03-09')], TODAY)).toBeNull();
  });

  it('日付が読めない行は数えない (読める行だけで決める)', () => {
    expect(salesRecordGap([sale('2027-02-31'), sale(20270220), sale(undefined)], TODAY)).toBeNull();
    expect(salesRecordGap([sale('2027-02-31'), sale('2027-02-20'), sale(null)], TODAY)).toEqual({ lastDate: '2027-02-20', days: 18 });
  });

  it('今日より先の日付の記録が在れば知らせない', () => {
    expect(salesRecordGap([sale('2027-02-20'), sale('2027-04-01')], TODAY)).toBeNull();
  });

  it('今日の日付が読めなければ知らせない', () => {
    expect(salesRecordGap([sale('2027-02-20')], '2027-02-31')).toBeNull();
    expect(salesRecordGap([sale('2027-02-20')], '')).toBeNull();
  });
});
