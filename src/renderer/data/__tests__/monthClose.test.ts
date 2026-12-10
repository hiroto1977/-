/**
 * 月の締め (`data/monthClose.ts`) —— 項目 1 つずつ・進み具合・文。
 *
 * 文は値ごと留める (断片の `toContain` では、繋ぎ目を変える変異体が通る)。
 */
import { describe, expect, it } from 'vitest';
import { rereadModule } from '../../../shared/__tests__/rereadModule';
import type { KpiActual } from '../kpiActuals';
import {
  monthClose,
  monthCloseNotStartedNote,
  monthClosePendingLabels,
  monthCloseStatusLine,
  type CloseStep,
  type MonthClose,
  type MonthCloseInputs,
} from '../monthClose';
import type { SalesEntry } from '../sales';

const M = '2027-02';
const sale = (date: string, amount: number): SalesEntry => ({ date, channel: 'shopify', amount, orders: 1 });
const kpi = (period: string, revenue: number, cogs: number): KpiActual => ({
  period,
  unit: '全社',
  revenue,
  cogs,
  advertising: 0,
  sga: 0,
  depreciation: 0,
});

const EMPTY: MonthCloseInputs = { month: M, sales: [], kpi: [], balanceSheets: [], claimRows: [], lastCopyDate: null };
const close = (patch: Partial<MonthCloseInputs>): MonthClose => {
  const c = monthClose({ ...EMPTY, ...patch });
  if (c === null) throw new Error('締めが null');
  return c;
};
const step = (c: MonthClose, id: CloseStep['id']): CloseStep => {
  const s = c.steps.find((x) => x.id === id);
  if (s === undefined) throw new Error(`項目 ${id} が無い`);
  return s;
};

describe('何も無い月', () => {
  it('5 項目を決まった順に並べ、苦情だけが揃っている (終了していない苦情が無い)', () => {
    expect(close({})).toEqual({
      month: M,
      done: 1,
      started: false,
      steps: [
        { id: 'sales', label: '売上の記録', target: 'sales', done: false, detail: 'この月の売上の記録がまだありません。' },
        {
          id: 'kpi',
          label: 'KPI 実績 (売上高と売上原価)',
          target: 'kpi',
          done: false,
          detail: 'この月の売上高と売上原価を入れると、粗利と損益分岐点が出ます。',
        },
        {
          id: 'balance-sheet',
          label: '貸借対照表',
          target: 'kpi',
          done: false,
          detail: 'この月以降を基準日にした貸借対照表がありません。入れると、資金繰りと安全性が出ます。',
        },
        { id: 'claims', label: '苦情の記録', target: 'claims', done: true, detail: 'この月までに受け付けて、終了になっていない苦情はありません。' },
        {
          id: 'copy',
          label: '暗号化した控え',
          target: 'settings',
          view: 'encrypted-copy',
          done: false,
          detail: '暗号化した控えをまだ 1 度も取っていません。',
        },
      ],
    });
  });

  it('月として読めなければ null', () => {
    expect(monthClose({ ...EMPTY, month: '2027-13' })).toBeNull();
    expect(monthClose({ ...EMPTY, month: '2027-02-01' })).toBeNull();
    expect(monthClose({ ...EMPTY, month: '' })).toBeNull();
  });
});

describe('売上の記録', () => {
  it('その月の読める行だけを数えて合計する (他の月・読めない日付・読めない金額は数えない)', () => {
    const c = close({
      sales: [
        sale('2027-02-01', 1000),
        sale('2027-02-28', 2500),
        sale('2027-01-31', 90_000),
        sale('2027-03-01', 90_000),
        sale('2027-02-31', 90_000),
        { ...sale('2027-02-10', 0), amount: '90000' as unknown as number },
      ],
    });
    expect(step(c, 'sales')).toEqual({ id: 'sales', label: '売上の記録', target: 'sales', done: true, detail: '2 件・合計 ¥3,500' });
    expect(c.started).toBe(true);
    expect(c.done).toBe(2);
  });

  it('合計が 0 円でも、記録が在れば揃っている', () => {
    expect(step(close({ sales: [sale('2027-02-05', 0)] }), 'sales').detail).toBe('1 件・合計 ¥0');
  });
});

describe('KPI 実績', () => {
  it('その月の行を合算する (事業が 2 つ在れば足す)・他の月は数えない', () => {
    const c = close({ kpi: [kpi(M, 1000, 400), kpi(M, 500, 100), kpi('2027-01', 90_000, 0)] });
    expect(step(c, 'kpi')).toEqual({
      id: 'kpi',
      label: 'KPI 実績 (売上高と売上原価)',
      target: 'kpi',
      done: true,
      detail: '売上高 ¥1,500・売上総利益 ¥1,000',
    });
    expect(c.started).toBe(true);
  });

  it('売上の記録と合計が違えば、差を知らせる (どちらが多くても同じ額)', () => {
    expect(step(close({ kpi: [kpi(M, 1500, 500)], sales: [sale('2027-02-02', 1200)] }), 'kpi').detail).toBe(
      '売上高 ¥1,500・売上総利益 ¥1,000 (売上の記録の合計とは ¥300 の差があります)',
    );
    expect(step(close({ kpi: [kpi(M, 1200, 200)], sales: [sale('2027-02-02', 1500)] }), 'kpi').detail).toBe(
      '売上高 ¥1,200・売上総利益 ¥1,000 (売上の記録の合計とは ¥300 の差があります)',
    );
  });

  it('合計が同じなら差を言わない・売上の記録が無い月は比べない', () => {
    expect(step(close({ kpi: [kpi(M, 1500, 500)], sales: [sale('2027-02-02', 1500)] }), 'kpi').detail).toBe('売上高 ¥1,500・売上総利益 ¥1,000');
    expect(step(close({ kpi: [kpi(M, 1500, 500)] }), 'kpi').detail).toBe('売上高 ¥1,500・売上総利益 ¥1,000');
  });

  it('売上の記録が 0 円の 1 件だけでも、比べる (記録は在る)', () => {
    expect(step(close({ kpi: [kpi(M, 700, 0)], sales: [sale('2027-02-02', 0)] }), 'kpi').detail).toBe(
      '売上高 ¥700・売上総利益 ¥700 (売上の記録の合計とは ¥700 の差があります)',
    );
  });
});

describe('貸借対照表', () => {
  it('基準日がその月以降なら揃っている —— いちばん早い基準日を言う', () => {
    const c = close({ balanceSheets: [{ asOf: '2027-04-30' }, { asOf: '2027-02-28' }, { asOf: '2027-01-31' }] });
    expect(step(c, 'balance-sheet')).toEqual({ id: 'balance-sheet', label: '貸借対照表', target: 'kpi', done: true, detail: '基準日 2027-02-28' });
  });

  it('その月の中の日も数える・前の月と読めない基準日は数えない', () => {
    expect(step(close({ balanceSheets: [{ asOf: '2027-02-01' }] }), 'balance-sheet').done).toBe(true);
    expect(step(close({ balanceSheets: [{ asOf: '2027-01-31' }] }), 'balance-sheet').done).toBe(false);
    expect(step(close({ balanceSheets: [{ asOf: '期末' }, { asOf: 20270228 }, {}] }), 'balance-sheet').done).toBe(false);
  });
});

describe('苦情の記録', () => {
  it('この月までに受け付けて終了していない件を数える (後の月・終了した件は数えない)', () => {
    const c = close({
      claimRows: [
        { status: 'open', receivedAt: '2027-02-28' },
        { status: 'escalated', receivedAt: '2026-12-01' },
        { status: 'closed', receivedAt: '2027-02-10' },
        { status: 'open', receivedAt: '2027-03-01' },
      ],
    });
    expect(step(c, 'claims')).toEqual({
      id: 'claims',
      label: '苦情の記録',
      target: 'claims',
      done: false,
      detail: 'この月までに受け付けた苦情が 2 件、終了になっていません。',
    });
    expect(c.done).toBe(0);
  });

  it('受け付けた日が読めない件は、終了していなければ数える (落とさない)', () => {
    expect(step(close({ claimRows: [{ status: 'open', receivedAt: 'いつか' }, { status: 'open' }] }), 'claims').detail).toBe(
      'この月までに受け付けた苦情が 2 件、終了になっていません。',
    );
  });
});

describe('暗号化した控え', () => {
  it('この月が終わった後の控えが在れば揃っている', () => {
    expect(step(close({ lastCopyDate: '2027-03-01' }), 'copy')).toEqual({
      id: 'copy',
      label: '暗号化した控え',
      target: 'settings',
      view: 'encrypted-copy',
      done: true,
      detail: '最後の控え 2027-03-01',
    });
  });

  it('この月の中・前の月の控えでは揃わない —— 最後の控えの日を言う', () => {
    expect(step(close({ lastCopyDate: '2027-02-28' }), 'copy')).toEqual({
      id: 'copy',
      label: '暗号化した控え',
      target: 'settings',
      view: 'encrypted-copy',
      done: false,
      detail: '最後の控えは 2027-02-28 —— この月を締めた後の控えがありません。',
    });
    expect(step(close({ lastCopyDate: '2027-01-15' }), 'copy').done).toBe(false);
  });

  it('控えの日が読めなければ揃っていない側へ倒す', () => {
    expect(step(close({ lastCopyDate: 'x' }), 'copy').done).toBe(false);
  });
});

describe('進み具合と文', () => {
  const all = close({
    sales: [sale('2027-02-02', 1500)],
    kpi: [kpi(M, 1500, 500)],
    balanceSheets: [{ asOf: '2027-02-28' }],
    lastCopyDate: '2027-03-02',
  });

  it('全部揃えば 5 項目・揃った文', () => {
    expect(all.done).toBe(5);
    expect(all.steps.map((s) => s.done)).toEqual([true, true, true, true, true]);
    expect(monthCloseStatusLine(all)).toBe('2027-02 は 5 項目すべて揃いました。');
    expect(monthClosePendingLabels(all)).toBe('');
  });

  it('残りが在れば、揃った数と残りの数を言う', () => {
    const c = close({ sales: [sale('2027-02-02', 1500)] });
    expect(c.done).toBe(2);
    expect(monthCloseStatusLine(c)).toBe('2027-02 は 5 項目のうち 2 項目が揃い、あと 3 項目です。');
    expect(monthClosePendingLabels(c)).toBe('KPI 実績 (売上高と売上原価)・貸借対照表・暗号化した控え');
  });

  it('締め始めたかは、売上の記録か KPI 実績のどちらかで決まる (貸借対照表や控えだけでは始まらない)', () => {
    expect(close({ sales: [sale('2027-02-02', 1)] }).started).toBe(true);
    expect(close({ kpi: [kpi(M, 1, 0)] }).started).toBe(true);
    expect(close({ balanceSheets: [{ asOf: '2027-02-28' }], lastCopyDate: '2027-03-02' }).started).toBe(false);
  });

  it('まだ締める物が無い月の文', () => {
    expect(monthCloseNotStartedNote(close({}))).toBe(
      '2027-02 の売上の記録も KPI 実績もまだありません。どちらかを入れると、締めの進み具合がここに出ます。',
    );
  });
});

describe('★ 読み直しても同じ答え (直下の値をすべて主張する)', () => {
  it('断りの文は記録した値のまま', async () => {
    const m = await rereadModule<typeof import('../monthClose')>(import.meta.url, '../monthClose');
    const values = Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v !== 'function'));
    expect(values).toEqual({
      MONTH_CLOSE_SCOPE_NOTE: '判定は「その月の記録が在るか」までです。金額が正しいか・入れ漏れが無いかまでは分かりません。',
    });
  });
});
