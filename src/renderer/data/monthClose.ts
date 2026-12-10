/**
 * 月の締め (経営サマリーの枠 · 2026-12-09)。
 *
 * 1 か月ぶんの記録が揃ったかを、別々の画面の記録から判定する —— 売上の記録・KPI 実績・貸借対照表・
 * 苦情の記録・暗号化した控え。純関数で、AI も網も使わない。何も書き換えない (揃っていない項目を
 * 行き先つきで並べるだけ)。
 *
 * 「揃った」の判定は、その月の記録が**在るか**までである。金額が正しいか・漏れが無いかは
 * 判定できない (`MONTH_CLOSE_SCOPE_NOTE` が画面でそう述べる)。
 */
import { jpyWhole } from '../../shared/formatters';
import { isCalendarMonth, isoMonthOf } from '../../shared/isoDate';
import type { ServiceId } from '../../shared/serviceId';
import type { KpiActual } from './kpiActuals';
import { readableSalesRows, type SalesEntry } from './sales';
import type { SettingsPanelKey } from './securityFixTargets';

export interface CloseStep {
  readonly id: 'sales' | 'kpi' | 'balance-sheet' | 'claims' | 'copy';
  readonly label: string;
  readonly done: boolean;
  /** 揃っていれば中身の要約、揃っていなければ何をすればよいか。 */
  readonly detail: string;
  readonly target: ServiceId;
  /** 設定画面の中の欄 (`target` が設定のときだけ)。 */
  readonly view?: SettingsPanelKey;
}

export interface MonthCloseInputs {
  /** 締める月 (`YYYY-MM`)。 */
  readonly month: string;
  /** 売上の記録 (保管層の行)。 */
  readonly sales: readonly SalesEntry[];
  /** KPI 実績 (期と金額が読める行だけ)。 */
  readonly kpi: readonly KpiActual[];
  /** 貸借対照表の記録 (基準日だけを読む)。 */
  readonly balanceSheets: readonly Readonly<Record<string, unknown>>[];
  /** 苦情の記録 (保管層の行)。 */
  readonly claimRows: readonly Readonly<Record<string, unknown>>[];
  /** 暗号化した控えを最後に書いた日 (`YYYY-MM-DD`)。1 度も書いていなければ null。 */
  readonly lastCopyDate: string | null;
}

export interface MonthClose {
  readonly month: string;
  readonly steps: readonly CloseStep[];
  /** 揃った項目の数。 */
  readonly done: number;
  /** その月の売上の記録か KPI 実績が 1 件でも在るか (無ければ、まだ締める物が無い)。 */
  readonly started: boolean;
}

export const MONTH_CLOSE_SCOPE_NOTE =
  '判定は「その月の記録が在るか」までです。金額が正しいか・入れ漏れが無いかまでは分かりません。';

function sum(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}

function salesStep(count: number, recorded: number): CloseStep {
  const base = { id: 'sales', label: '売上の記録', target: 'sales' } as const;
  if (count === 0) return { ...base, done: false, detail: 'この月の売上の記録がまだありません。' };
  return { ...base, done: true, detail: `${count} 件・合計 ${jpyWhole(recorded)}` };
}

function kpiStep(i: MonthCloseInputs, salesCount: number, recorded: number): CloseStep {
  const rows = i.kpi.filter((r) => r.period === i.month);
  const base = { id: 'kpi', label: 'KPI 実績 (売上高と売上原価)', target: 'kpi' } as const;
  if (rows.length === 0) {
    return { ...base, done: false, detail: 'この月の売上高と売上原価を入れると、粗利と損益分岐点が出ます。' };
  }
  const revenue = sum(rows.map((r) => r.revenue));
  const summary = `売上高 ${jpyWhole(revenue)}・売上総利益 ${jpyWhole(revenue - sum(rows.map((r) => r.cogs)))}`;
  const gap = Math.abs(revenue - recorded);
  // 差は知らせるだけ —— 売上の記録に入れていない売上が在れば、差が出るのは正しい。
  // 売上の記録が 1 件も無い月は比べない (比べる相手が無い)。
  const note = salesCount === 0 || gap === 0 ? '' : ` (売上の記録の合計とは ${jpyWhole(gap)} の差があります)`;
  return { ...base, done: true, detail: summary + note };
}

function balanceSheetStep(i: MonthCloseInputs): CloseStep {
  const dates = i.balanceSheets.map((b) => b.asOf).filter((d): d is string => (isoMonthOf(d) ?? '') >= i.month);
  const base = { id: 'balance-sheet', label: '貸借対照表', target: 'kpi' } as const;
  if (dates.length === 0) {
    return { ...base, done: false, detail: 'この月以降を基準日にした貸借対照表がありません。入れると、資金繰りと安全性が出ます。' };
  }
  return { ...base, done: true, detail: `基準日 ${[...dates].sort()[0]}` };
}

function claimsStep(i: MonthCloseInputs): CloseStep {
  // 受け付けた日が読めない行は「この月までに受けた」側へ数える (落とすと、終了していない苦情が消える)。
  const open = i.claimRows.filter((r) => r.status !== 'closed' && (isoMonthOf(r.receivedAt) ?? '') <= i.month).length;
  const base = { id: 'claims', label: '苦情の記録', target: 'claims' } as const;
  if (open === 0) return { ...base, done: true, detail: 'この月までに受け付けて、終了になっていない苦情はありません。' };
  return { ...base, done: false, detail: `この月までに受け付けた苦情が ${open} 件、終了になっていません。` };
}

function copyStep(i: MonthCloseInputs): CloseStep {
  const base = { id: 'copy', label: '暗号化した控え', target: 'settings', view: 'encrypted-copy' } as const;
  if (i.lastCopyDate === null) return { ...base, done: false, detail: '暗号化した控えをまだ 1 度も取っていません。' };
  if ((isoMonthOf(i.lastCopyDate) ?? '') > i.month) return { ...base, done: true, detail: `最後の控え ${i.lastCopyDate}` };
  return { ...base, done: false, detail: `最後の控えは ${i.lastCopyDate} —— この月を締めた後の控えがありません。` };
}

/** その月の締めの進み具合。月として読めなければ null。 */
export function monthClose(input: MonthCloseInputs): MonthClose | null {
  if (!isCalendarMonth(input.month)) return null;
  const monthSales = readableSalesRows(input.sales).rows.filter((e) => isoMonthOf(e.date) === input.month);
  const recorded = sum(monthSales.map((e) => e.amount));
  const sales = salesStep(monthSales.length, recorded);
  const kpi = kpiStep(input, monthSales.length, recorded);
  const steps = [sales, kpi, balanceSheetStep(input), claimsStep(input), copyStep(input)];
  return { month: input.month, steps, done: steps.filter((s) => s.done).length, started: sales.done || kpi.done };
}

/** まだ締める物が無い月に出す文。 */
export function monthCloseNotStartedNote(c: MonthClose): string {
  return `${c.month} の売上の記録も KPI 実績もまだありません。どちらかを入れると、締めの進み具合がここに出ます。`;
}

/** 進み具合の 1 行。 */
export function monthCloseStatusLine(c: MonthClose): string {
  const left = c.steps.length - c.done;
  return left === 0
    ? `${c.month} は ${c.steps.length} 項目すべて揃いました。`
    : `${c.month} は ${c.steps.length} 項目のうち ${c.done} 項目が揃い、あと ${left} 項目です。`;
}

/** 揃っていない項目の名前 (「今やること」が理由に使う)。 */
export function monthClosePendingLabels(c: MonthClose): string {
  return c.steps.filter((s) => !s.done).map((s) => s.label).join('・');
}
