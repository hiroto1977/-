/**
 * 月の締め (`monthClose.ts`) へ渡す記録を、保管層から集める hook (2026-12-09)。
 *
 * 締める月は「今日の 1 つ前の月」。判定は `monthClose.ts` が持つ —— ここは集めるだけで、
 * どの記録も書き換えない。経営サマリーの枠とホームの「今やること」が同じ 1 つを読む
 * (2 つの画面が別々に集めると、片方だけが 1 つの記録を見落とす形が開く)。
 */
import { useMemo } from 'react';
import { isoMonthOf, parseTimestamp } from '../../shared/isoDate';
import { localIsoDate } from '../../shared/localDate';
import { BALANCE_SHEET_COLLECTION, type BalanceSheet } from './balanceSheet';
import { CLAIM_CASES_COLLECTION, type ClaimCase } from './claimCases';
import { loadCopyMarker } from './encryptedCopy';
import { KPI_ACTUALS_COLLECTION, readableKpiRows, type KpiActual } from './kpiActuals';
import { monthClose, type MonthClose } from './monthClose';
import { SALES_COLLECTION, type SalesEntry } from './sales';
import { previousMonth } from './salesTrend';
import type { StoredRecord } from './store';
import { useCollection } from './useCollection';

export interface UseMonthClose {
  /** 先月の締めの進み具合 (今日が日付として読めなければ null)。 */
  readonly close: MonthClose | null;
  /** 保管層がまだ答えていない (答える前の空の一覧で「揃っていない」と言わないために見る)。 */
  readonly loading: boolean;
  /** 集めた KPI 実績 (期と金額が読める行だけ) —— 同じ画面が別に購読し直さずに済むよう返す。 */
  readonly kpiRows: readonly KpiActual[];
  /** 集めた苦情の記録。 */
  readonly claimRows: readonly ClaimCase[];
  /** 集めた売上の記録 (保管層の行のまま)。 */
  readonly salesRows: readonly SalesEntry[];
}

/** 控えを最後に書いた日 (端末の暦で)。目印が無い・読めないなら null。 */
function lastCopyDate(): string | null {
  const at = parseTimestamp(loadCopyMarker().marker?.at);
  return at === null ? null : localIsoDate(at);
}

/** 締めへ渡す記録 (保管層の行のまま)。 */
export interface MonthCloseRecords {
  readonly sales: readonly StoredRecord<SalesEntry>[];
  readonly kpi: readonly StoredRecord<KpiActual>[];
  readonly balanceSheets: readonly StoredRecord<BalanceSheet>[];
  readonly claims: readonly StoredRecord<ClaimCase>[];
}

/** 集めた記録から先月の締めを組む —— 画面 (下の hook) と AI コンシェルジュ (`nextActionSources.ts`) が同じ 1 つを通る。 */
export function monthCloseFrom(records: MonthCloseRecords, today: string): Omit<UseMonthClose, 'loading'> {
  const kpiRows = readableKpiRows(records.kpi.map((r) => r.data)).rows;
  const claimRows = records.claims.map((r) => r.data);
  const salesRows = records.sales.map((r) => r.data);
  const month = previousMonth(isoMonthOf(today) ?? '');
  const close =
    month === null
      ? null
      : monthClose({ month, sales: salesRows, kpi: kpiRows, balanceSheets: records.balanceSheets.map((r) => r.data), claimRows, lastCopyDate: lastCopyDate() });
  return { close, kpiRows, claimRows, salesRows };
}

export function useMonthClose(today: string): UseMonthClose {
  const sales = useCollection<SalesEntry>(SALES_COLLECTION);
  const kpi = useCollection<KpiActual>(KPI_ACTUALS_COLLECTION);
  const balanceSheets = useCollection<BalanceSheet>(BALANCE_SHEET_COLLECTION);
  const claims = useCollection<ClaimCase>(CLAIM_CASES_COLLECTION);

  const collected = useMemo(
    () => monthCloseFrom({ sales: sales.records, kpi: kpi.records, balanceSheets: balanceSheets.records, claims: claims.records }, today),
    [sales.records, kpi.records, balanceSheets.records, claims.records, today],
  );

  return { ...collected, loading: sales.loading || kpi.loading || balanceSheets.loading || claims.loading };
}
