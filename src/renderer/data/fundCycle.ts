/**
 * 計画と実績の輪 (2026-12-30 · 利用者の依頼「3年の資金計画と連動して PDCA / OODA を常に回転させ、
 * 棒・折れ線・円・レーダーで見られるように」)。
 *
 * 資金計画の 1 か月が 1 つの輪になる。月ごとに入れるのは 4 つ —— 実績・計画との差の理由・次にやる事・やった印。
 * 同じ 4 つを、PDCA (計画 → 実行 → 評価 → 改善) と OODA (観察 → 状況判断 → 意思決定 → 行動) の 2 つの呼び方で見る。
 * 1 か月を回し終えると、次の月の輪へ進む。
 *
 * 金額は資金計画と同じ **万円・税込み**。ここは純関数だけで、原因や打ち手はアプリが決めない (利用者が書く)。
 */

import { isCalendarMonth } from '../../shared/isoDate';
import { isFiniteNumber } from '../../shared/num';
import { clampToCeiling } from '../../shared/inputCeiling';
import type { BarInput, LineSeries, PieSlice, RadarSeries } from './charts';
import { readNumberOrNull } from './inputGuards';
import { FUND_PLAN_MONTHS, goalYearOf, manText, planMonthLabel, shortOf, shortText, type FundPlan, type FundPlanMonth, type FundPlanResult } from './fundPlan';
import { purchaseMonthTotals } from './foodBusiness';
import { readableKpiRows, type KpiActual } from './kpiActuals';
import { monthlyTotals, readableSalesRows, type SalesEntry } from './sales';

export const FUND_CYCLE_COLLECTION = 'fund-plan-cycle';

/** 実績を入れる項目 (資金計画の月の表と同じ名前の欄)。 */
export const CYCLE_ITEMS = ['sales', 'cost', 'labor', 'other', 'balance'] as const;
export type CycleItem = (typeof CYCLE_ITEMS)[number];
export const CYCLE_ITEM_LABELS: Readonly<Record<CycleItem, string>> = {
  sales: '売上',
  cost: '仕入れ',
  labor: '人件費',
  other: '経費',
  balance: '月末の現金',
};
/** 理由・やる事の字数の天井。 */
export const MAX_CYCLE_NOTE_CHARS = 200;

/** 1 か月分の記録。数は万円で、入れていなければ null。 */
export interface CycleMonth extends Readonly<Record<CycleItem, number | null>> {
  /** 何か月目か (1〜36)。 */
  readonly t: number;
  readonly cause: string;
  readonly action: string;
  readonly done: boolean;
}

/** 保存する形 —— 何か入れた月だけを並べる。 */
export interface FundCycle extends Record<string, unknown> {
  readonly months: readonly CycleMonth[];
}

/** 1 か月分の入力欄。 */
export interface CycleRowForm extends Readonly<Record<CycleItem, string>> {
  readonly cause: string;
  readonly action: string;
  readonly done: boolean;
}
/** 入力欄は 36 か月ぶん (添字 = 何か月目か − 1)。 */
export type FundCycleForm = readonly CycleRowForm[];

const EMPTY_ROW: CycleRowForm = { sales: '', cost: '', labor: '', other: '', balance: '', cause: '', action: '', done: false };

const noteOf = (v: unknown): string => (typeof v === 'string' ? clampToCeiling(v, MAX_CYCLE_NOTE_CHARS) : '');

/** 保存値 → 入力欄。読めない月・読めない欄は空のまま (壊れた保存値で画面を落とさない)。 */
export function fundCycleForm(saved: FundCycle | null): FundCycleForm {
  const rows: CycleRowForm[] = Array.from({ length: FUND_PLAN_MONTHS }, () => EMPTY_ROW);
  const months: unknown = saved?.months;
  if (!Array.isArray(months)) return rows;
  for (const raw of months as readonly unknown[]) {
    // 物でない要素 (文字・数) は、どの欄も読めないので、下の「何か月目か」で飛ばされる。
    const m = (raw ?? {}) as Readonly<Record<string, unknown>>;
    const t = m.t;
    if (!Number.isInteger(t) || (t as number) < 1 || (t as number) > FUND_PLAN_MONTHS) continue;
    const row: Record<string, unknown> = { cause: noteOf(m.cause), action: noteOf(m.action), done: m.done === true };
    for (const k of CYCLE_ITEMS) row[k] = isFiniteNumber(m[k]) ? String(m[k]) : '';
    rows[(t as number) - 1] = row as unknown as CycleRowForm;
  }
  return rows;
}

/** 1 か月分の入力欄 → 記録。何も入れていなければ null。 */
export function cycleMonthOf(row: CycleRowForm, t: number): CycleMonth | null {
  const out = {
    t,
    sales: readNumberOrNull(row.sales),
    cost: readNumberOrNull(row.cost),
    labor: readNumberOrNull(row.labor),
    other: readNumberOrNull(row.other),
    balance: readNumberOrNull(row.balance),
    cause: row.cause.trim(),
    action: row.action.trim(),
    done: row.done,
  };
  return hasActual(out) || out.cause !== '' || out.action !== '' || out.done ? out : null;
}

/** 入力欄 → 36 か月ぶんの記録 (入れていない月は null)。 */
export function cycleMonths(form: FundCycleForm): readonly (CycleMonth | null)[] {
  return form.map((row, i) => cycleMonthOf(row, i + 1));
}

/** 入力欄 → 保存する形。 */
export function fundCycleOf(form: FundCycleForm): FundCycle {
  return { months: cycleMonths(form).filter((m): m is CycleMonth => m !== null) };
}

function hasActual(m: Readonly<Record<CycleItem, number | null>>): boolean {
  return CYCLE_ITEMS.some((k) => m[k] !== null);
}

/** 輪の呼び方。段は 4 つで、左から順に進む。 */
export const CYCLE_MODES = {
  pdca: { label: 'PDCA', steps: ['計画', '実行', '評価', '改善'] },
  ooda: { label: 'OODA', steps: ['観察', '状況判断', '意思決定', '行動'] },
} as const;
export type CycleMode = keyof typeof CYCLE_MODES;
export const CYCLE_STEPS = 4;

/** 次に入れる物 —— 月ごとに入れる 4 つ (実績・理由・やる事・やった印) のうち、最初に欠けている物。回し終えていれば 4。 */
function missing(m: CycleMonth | null): number {
  if (m === null) return 0;
  const at = [hasActual(m), m.cause !== '', m.action !== '', m.done].indexOf(false);
  return at === -1 ? CYCLE_STEPS : at;
}

/** この月の輪を回し終えたか (4 つとも入っている)。 */
export function cycleDone(m: CycleMonth | null): boolean {
  return missing(m) === CYCLE_STEPS;
}

/**
 * 何段まで済んだか (0〜4)。4 は回し終えた。
 * PDCA の「計画」は資金計画そのものなので、初めから済んでいる。「改善」は、やる事を決めて、やった印が付いて済む。
 * OODA の 4 段は、入れる 4 つと 1 つずつ対応する。
 */
export function cycleProgress(m: CycleMonth | null, mode: CycleMode): number {
  const at = missing(m);
  if (mode === 'ooda') return at;
  return at === CYCLE_STEPS ? CYCLE_STEPS : Math.min(at + 1, CYCLE_STEPS - 1);
}

const NEXT_THINGS = [
  '実績 (売上・支払い・月末の現金) を入れる',
  '計画との差の理由を書く',
  '次にやる事を 1 つ決めて書く',
  '決めた事をやったら、やった印を付ける',
] as const;

/** 今日が、計画の何か月目か。1 か月目の年月を決めていない・今日が読めないときは null (範囲の外の数もそのまま返す)。 */
export function planMonthIndex(start: string, today: string): number | null {
  const now = today.slice(0, 7);
  if (!isCalendarMonth(start) || !isCalendarMonth(now)) return null;
  const at = (s: string): number => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));
  return at(now) - at(start) + 1;
}

const clampMonth = (t: number): number => Math.min(Math.max(t, 1), FUND_PLAN_MONTHS);

/**
 * いま回している月。途中の輪が在ればその月 (いちばん古い物)。無ければ、最後に入れた月の次。
 * まだ何も入れていなくて、今日が計画の何か月目か分かるなら、終わったばかりの月 (先月) から始める。
 */
export function cycleFocus(months: readonly (CycleMonth | null)[], nowT: number | null): number {
  const open = months.find((m) => m !== null && !cycleDone(m));
  if (open) return open.t;
  const last = Math.max(0, ...months.map((m) => m?.t ?? 0));
  // 今日が何か月目か分からなければ、1 か月目から (2 − 1)。
  return clampMonth(last === 0 ? (nowT ?? 2) - 1 : last + 1);
}

/** 止まっている輪 (ホームの「今やること」に出す)。 */
export interface CycleStall {
  /** 何か月目の輪か。 */
  readonly t: number;
  /** その月の呼び方 (文の中の形)。 */
  readonly label: string;
  /** 次に入れる物。 */
  readonly next: string;
}

/**
 * 終わった月の輪が止まっていれば、その月と次に入れる物を返す。止まっていなければ null。
 * 見るのは、輪を回し始めた計画だけ (1 か月目の年月を決めていて、どこかの月に何か入れてある)。
 * 今月とその先の月は、まだ終わっていないので急かさない。
 */
export function cycleStall(start: string, months: readonly (CycleMonth | null)[], today: string): CycleStall | null {
  // 今日が何か月目か分からなければ 0 (どの月も「まだ終わっていない」ので、下で出さない側になる)。
  const nowT = planMonthIndex(start, today) ?? 0;
  if (months.every((m) => m === null)) return null;
  const t = cycleFocus(months, nowT);
  const m = months[t - 1] ?? null;
  if (t >= nowT || cycleDone(m)) return null;
  return { t, label: planMonthLabel(start, t, true), next: NEXT_THINGS[missing(m)]! };
}

/** 飛ばした月を 1 行で言うときに、名前を並べる数。 */
const SKIPPED_NAMED = 6;

/** 間を飛ばした月 (前にも後にも記録が在るのに、何も入っていない月)。古い順。最初の記録より前の月は、回し始める前なので数えない。 */
export function cycleSkipped(months: readonly (CycleMonth | null)[]): readonly number[] {
  const entered = (part: readonly (CycleMonth | null)[]): boolean => part.some((m) => m !== null);
  return months.flatMap((m, i) => (m === null && entered(months.slice(0, i)) && entered(months.slice(i)) ? [i + 1] : []));
}

/** 飛ばした月を言う文。無ければ null。飛ばした理由は決めつけない (休んだ月の入れ方だけを言う)。 */
export function cycleSkippedNote(skipped: readonly number[], start: string): string | null {
  if (skipped.length === 0) return null;
  const named = skipped.slice(0, SKIPPED_NAMED).map((t) => planMonthLabel(start, t, true)).join('・');
  const rest = skipped.length > SKIPPED_NAMED ? ` ほか ${skipped.length - SKIPPED_NAMED} か月` : '';
  return `記録を飛ばしている月が ${skipped.length} か月あります: ${named}${rest}。休んだ月は、実績に 0 を入れると、飛ばした月に数えません。`;
}

/** ほかの画面の記録の、ある月の合計 (輪の実績の欄へ入れる候補)。 */
export interface CycleRecordTotal {
  /** 欄へ入れる字 (万円・小数 2 桁まで)。 */
  readonly man: string;
  /** 合計した記録の件数。 */
  readonly count: number;
}

/** 円 → 万円の欄へ入れる字。 */
const manField = (yen: number): string => String(Math.round(yen / 100) / 100);

/**
 * 計画の t か月目に当たる暦の月の、売上集計の合計。1 か月目の年月を決めていない・その月の記録が無い・合計が 0 以下なら null。
 * 日付か金額が読めない記録は入らない (漏斗は `sales.ts` の 1 つ)。税込みかどうかは、記録からは分からない (面がそう言う)。
 */
export function cycleSales(entries: readonly SalesEntry[], start: string, t: number): CycleRecordTotal | null {
  const hit = monthlyTotals(entries).find((m) => planMonthIndex(start, m.month) === t);
  if (hit === undefined || !(hit.amount > 0)) return null;
  const count = readableSalesRows(entries).rows.filter((e) => e.date.startsWith(hit.month)).length;
  return { man: manField(hit.amount), count };
}

/** 同じことを、仕入れの記録 (「品の原価と仕入れ」・「食品の製造販売・飲食店」の画面で入れる 1 つの記録) で。読めない行の選び方も、その画面と同じ。 */
export function cyclePurchases(rows: readonly Readonly<Record<string, unknown>>[], start: string, t: number): CycleRecordTotal | null {
  const hit = purchaseMonthTotals(rows).months.find((m) => planMonthIndex(start, m.month) === t);
  return hit === undefined || hit.total === 0 ? null : { man: manField(hit.total), count: hit.count };
}

/** 「経営指標・損益分岐点」の実績から出す、ある月の人件費と経費。 */
export interface CycleKpiCosts {
  /** 人件費の合計。0 か、分けられないときは null。 */
  readonly labor: CycleRecordTotal | null;
  /** 経費の合計 (広告宣伝費 + 人件費を除いた販管費)。0 以下か、分けられないときは null。 */
  readonly other: CycleRecordTotal | null;
  /** 人件費を入れていない実績の件数。1 件でも在れば、販管費から人件費を分けられない。 */
  readonly noLabor: number;
}

/**
 * 計画の t か月目に当たる月の、全事業の人件費と経費。その月の実績が無ければ null。
 * 人件費は販管費の内数なので引いて分ける (引かないと、人件費を 2 度数える)。減価償却費は、お金が出ていかないので入れない。
 */
export function cycleKpiCosts(actuals: readonly KpiActual[], start: string, t: number): CycleKpiCosts | null {
  const rows = readableKpiRows(actuals).rows.filter((r) => planMonthIndex(start, r.period) === t);
  if (rows.length === 0) return null;
  const split = rows.flatMap((r) => (r.laborCost === undefined ? [] : [{ labor: r.laborCost, other: r.advertising + r.sga - r.laborCost }]));
  const noLabor = rows.length - split.length;
  const total = (k: 'labor' | 'other'): CycleRecordTotal | null => {
    const yen = split.reduce((a, r) => a + r[k], 0);
    return noLabor > 0 || !(yen > 0) ? null : { man: manField(yen), count: rows.length };
  };
  return { labor: total('labor'), other: total('other'), noLabor };
}

/** 回し終えた輪の数。 */
export function cycleRotations(months: readonly (CycleMonth | null)[]): number {
  return months.filter(cycleDone).length;
}

/**
 * 実績 ÷ 計画 を出せる計画か: 万円に丸めて 1 以上。
 * 丸めて 0 の計画 (画面には「0」と出る) に実績を割ると、桁外れの % になる (例: 計画 0.0004 万円・実績 80 万円 → 2,000 万 %)。
 * 売上を月へ分けるとき、最初の月がごく小さい数になる計画が在る (前の年との差が大きく、増え方が幅いっぱいのとき)。
 */
export const comparablePlan = (planned: number): boolean => Math.round(planned) > 0;

/** 計画と実績の差 (1 項目)。実績を入れていなければ差も比も null。比は、計画が万円に丸めて 1 以上のときだけ (`comparablePlan`)。 */
export interface CycleGap {
  readonly item: CycleItem;
  readonly plan: number;
  readonly actual: number | null;
  readonly diff: number | null;
  readonly pct: number | null;
}

export function cycleGaps(plan: FundPlanMonth, m: CycleMonth | null): readonly CycleGap[] {
  return CYCLE_ITEMS.map((item) => {
    const actual = m?.[item] ?? null;
    const planned = plan[item];
    return {
      item,
      plan: planned,
      actual,
      diff: actual === null ? null : actual - planned,
      pct: actual === null || !comparablePlan(planned) ? null : (actual / planned) * 100,
    };
  });
}

/** 紙に載せる 1 か月分 (計画と実績・差の理由と次にやる事)。 */
export interface CycleSheetRow {
  readonly t: number;
  readonly name: string;
  readonly gaps: readonly CycleGap[];
  readonly cause: string;
  readonly action: string;
  readonly done: boolean;
}

/** 紙に載せる計画と実績 (2027-01-01)。 */
export interface CycleSheet {
  /** 何か入れた月だけ (月の順)。 */
  readonly rows: readonly CycleSheetRow[];
  /** 実績を入れた月の合計 (項目ごと。計画も、その項目の実績を入れた月だけを足す)。月末の現金は足さない。実績が無い項目は並べない。 */
  readonly totals: readonly { readonly item: CycleItem; readonly plan: number; readonly actual: number }[];
}

/** 保存した輪の記録を、紙に載せる形にする。何も入れていなければ、行も合計も空。 */
export function cycleSheet(result: FundPlanResult, months: readonly (CycleMonth | null)[], start: string): CycleSheet {
  const rows = result.months.flatMap((p): CycleSheetRow[] => {
    const m = months[p.t - 1] ?? null;
    return m === null ? [] : [{ t: p.t, name: planMonthLabel(start, p.t), gaps: cycleGaps(p, m), cause: m.cause, action: m.action, done: m.done }];
  });
  const totals = CYCLE_ITEMS.flatMap((item) => {
    const entered = rows.flatMap((r) => r.gaps.flatMap((g) => (g.item === item && g.actual !== null ? [{ plan: g.plan, actual: g.actual }] : [])));
    if (item === 'balance' || entered.length === 0) return [];
    return [{ item, plan: entered.reduce((a, e) => a + e.plan, 0), actual: entered.reduce((a, e) => a + e.actual, 0) }];
  });
  return { rows, totals };
}

/** 実績の現金と計画の差が、そのまま続いたときの見通し。月末の現金の実績が 1 つも無ければ null。 */
export interface CycleOutlook {
  /** 月末の現金の実績が在る、いちばん新しい月。 */
  readonly t: number;
  /** 実績 − 計画 (万円)。 */
  readonly shift: number;
  /** その後の月で、いちばん少ない月末 (後の月が無ければ null)。 */
  readonly lowest: { readonly t: number; readonly balance: number } | null;
  /** その後の月で、最初に足りなくなる月 (無ければ 0)。 */
  readonly firstShort: number;
}

export function cycleOutlook(result: FundPlanResult, months: readonly (CycleMonth | null)[]): CycleOutlook | null {
  const known = months.filter((m): m is CycleMonth & { balance: number } => m !== null && m.balance !== null);
  const latest = known[known.length - 1];
  const plan = latest && result.months[latest.t - 1];
  if (!latest || !plan) return null;
  const shift = latest.balance - plan.balance;
  const after = result.months.slice(latest.t).map((m) => ({ t: m.t, balance: m.balance + shift }));
  const lowest = after.reduce<{ t: number; balance: number } | null>((a, m) => (a === null || m.balance < a.balance ? m : a), null);
  return { t: latest.t, shift, lowest, firstShort: after.find((m) => m.balance < 0)?.t ?? 0 };
}

const pctText = (pct: number): string => `${Math.round(pct)}%`;
/** 差の向きの言い方 (0 の差は、呼ぶ前に除いてある)。 */
const SIDE: Readonly<Record<number, string>> = { [-1]: '少ない', 1: '多い' };
const moreLess = (diff: number): string => `${manText(Math.abs(diff))}万円${SIDE[Math.sign(diff)] as string}`;

/**
 * いまの輪を文で言う (図だけに頼らない)。1 行目は段と次にやる事・2 行目は計画といちばん差が大きい項目・
 * 3 行目は現金の見通し。原因は言わない (差の事実だけ)。
 */
export function cycleSummary(
  result: FundPlanResult,
  months: readonly (CycleMonth | null)[],
  t: number,
  mode: CycleMode,
  start: string,
): readonly string[] {
  const label = (at: number): string => planMonthLabel(start, at, true);
  const m = months[t - 1] ?? null;
  const plan = result.months[t - 1];
  if (!plan) return [];
  const { steps, label: name } = CYCLE_MODES[mode];
  const p = cycleProgress(m, mode);
  const lines: string[] = [
    p === CYCLE_STEPS
      ? `${label(t)}の輪は回し終えました。`
      : `${label(t)}の輪は、${name} の「${steps[p] as string}」の段です。次にやる事: ${NEXT_THINGS[missing(m)] as string}。`,
  ];
  // 実績の無い項目の差 (null) は、`Number` で 0 になり、差が無い項目と同じく除かれる。
  const gaps = cycleGaps(plan, m).filter((g): g is CycleGap & { diff: number } => g.item !== 'balance' && Math.round(Number(g.diff)) !== 0);
  if (gaps.length > 0) {
    const top = gaps.reduce((a, g) => (Math.abs(g.diff) > Math.abs(a.diff) ? g : a));
    lines.push(`計画といちばん差が大きいのは「${CYCLE_ITEM_LABELS[top.item]}」で、計画より ${moreLess(top.diff)}です${top.pct === null ? '' : ` (計画の ${pctText(top.pct)})`}。`);
  }
  const o = cycleOutlook(result, months);
  if (o !== null) {
    const head = Math.round(o.shift) === 0 ? `${label(o.t)}の月末の現金は、計画どおりです。` : `${label(o.t)}の月末の現金は、計画より ${moreLess(o.shift)}です。`;
    const tail =
      o.lowest === null
        ? ''
        : o.firstShort > 0
          ? `この差がそのまま続くと、${label(o.firstShort)}に現金が足りなくなります。`
          : `この差がそのまま続いても、いちばん少ない${label(o.lowest.t)}で ${manText(o.lowest.balance)}万円残ります。`;
    lines.push(head + tail);
  }
  return lines;
}

/** 決まった月より後に、実績 (5 つの項目のどれか) が 1 つでも入っているか —— 入っていれば、その月は過ぎている。 */
export function actualAfter(months: readonly (CycleMonth | null)[], t: number): boolean {
  return months.slice(t).some((m) => m !== null && CYCLE_ITEMS.some((k) => m[k] !== null));
}

export const CYCLE_GOAL_LABEL = '目標';
/** 目標の図の横軸に、名前を書く間隔 (月)。36 か月ぶんを全部書くと、字が重なる。 */
const GOAL_LABEL_EVERY = 6;

/** 目標までの進み具合 (文と、図の入力)。 */
export interface GoalTrack {
  readonly lines: readonly string[];
  /** 折れ線 (現金の目標): 月末の現金の計画・実績と、目標の線。利益の目標では空。 */
  readonly series: readonly LineSeries[];
  readonly labels: readonly string[];
  /** 棒 (利益の目標 —— `fundGoal.ts` の `profitTrack`): 目標の年の利益の目標・計画・いまの調子。現金の目標では空。 */
  readonly bars: readonly BarInput[];
}

/**
 * 現金の目標 (目標の年の終わりの現金) に、実績がどこまで来ているか。目標を決めていなければ (0 以下) null。
 * 見通しは、現金の見通し (`cycleOutlook`) と同じ置き方 (実績と計画の差が、そのまま続く)。
 * 目標の年の終わりを過ぎた後 (その後の月に、どれかの実績が入っている) は、その月の月末の現金の実績で、届いたかを言う
 * (実績が無ければ、入れるよう言う)。今日の日付では判定しない (実績を入れた月だけで言う)。
 * 目標の線は、目標の年の終わりまで引く。
 * 利益の目標は `fundGoal.ts` の `profitTrack` が受け持つ (税金まで数え直すので、資金計画の計算を呼ぶ)。
 */
export function goalTrack(
  plan: Pick<FundPlan, 'goal' | 'start' | 'goalYear'>,
  result: FundPlanResult,
  months: readonly (CycleMonth | null)[],
): GoalTrack | null {
  if (!(plan.goal > 0)) return null;
  const goal = `${manText(plan.goal)} 万円`;
  const year = goalYearOf(plan);
  // 目標の年の終わりの月 (1 年 = 12 か月)。
  const endT = year * 12;
  const series: LineSeries[] = [
    { label: CYCLE_PLAN_LABEL, values: result.months.map((m) => m.balance) },
    { label: CYCLE_ACTUAL_LABEL, values: result.months.map((m) => months[m.t - 1]?.balance ?? Number.NaN) },
    { label: CYCLE_GOAL_LABEL, values: result.months.map((m) => (m.t <= endT ? plan.goal : Number.NaN)) },
  ];
  const labels = result.months.map((m, i) => (i % GOAL_LABEL_EVERY === 0 ? planMonthLabel(plan.start, m.t) : ''));
  const o = cycleOutlook(result, months);
  if (o === null) return { lines: [`月末の現金の実績を入れると、目標の ${goal}までの進み具合を言います。`], series, labels, bars: [] };
  const last = result.months[endT - 1] as FundPlanMonth;
  const at = (result.months[o.t - 1] as FundPlanMonth).balance + o.shift;
  const lines = [`${planMonthLabel(plan.start, o.t, true)}の月末の現金は ${manText(at)} 万円です (目標は ${goal})。`];
  // 足りない額は丸めずに比べる (`shortOf`)。万円に丸めて 0 の額は「1 万円未満」と言う (`shortText`)。
  const said = (short: number, missed: string, met: string): string => (short > 0 ? `目標に ${shortText(short)}${missed}` : met);
  // 月末の現金の実績が、目標の年の終わりより後の月に在るときも、ここに入る (その月も「後の月の実績」)。
  if (actualAfter(months, endT)) {
    // 目標の年の終わりを過ぎた: その月の実績で言う (見通しでは言わない)。
    const ended = months[last.t - 1]?.balance ?? null;
    const when = `${year}年目の終わり (${planMonthLabel(plan.start, last.t, true)})`;
    lines.push(
      ended === null
        ? `${when} は過ぎましたが、その月の月末の現金の実績が入っていません。入れると、目標に届いたかを言います。`
        : `${when} の現金の実績は ${manText(ended)} 万円で、${said(shortOf(plan.goal, ended), '届きませんでした。', '目標に届きました。')}`,
    );
  } else {
    const short = shortOf(plan.goal, last.balance + o.shift);
    lines.push(
      o.t === last.t
        ? `${year}年目の終わりの現金なので、${said(short, '届きませんでした。', '目標に届きました。')}`
        : `計画との差がそのまま続くと、${year}年目の終わりは ${manText(last.balance + o.shift)} 万円で、${said(short, '足りません。', '目標に届きます。')}`,
    );
  }
  return { lines, series, labels, bars: [] };
}

/** レーダーの目盛りの上端 (計画どおりが 100)。 */
export const CYCLE_RADAR_MAX = 200;
export const CYCLE_PLAN_LABEL = '計画';
export const CYCLE_ACTUAL_LABEL = '実績';
export const CYCLE_AVERAGE_LABEL = '入れた月の平均';
export const CYCLE_DONE_LABEL = '回し終えた';

export interface CycleViews {
  /** 折れ線: 選んだ月の年の、月末の現金 (計画と実績)。 */
  readonly line: readonly LineSeries[];
  readonly lineLabels: readonly string[];
  /** 折れ線の中の、選んだ月の位置。 */
  readonly lineMark: number;
  /** 棒: 選んだ月の、実績 − 計画 (万円)。 */
  readonly bars: readonly BarInput[];
  /** 円: 選んだ月までの輪が、いまどの段に在るか (月の数)。 */
  readonly pie: readonly PieSlice[];
  /** レーダー: 実績 ÷ 計画 (%)。選んだ月と、入れた月の平均。 */
  readonly radarAxes: readonly string[];
  readonly radar: readonly RadarSeries[];
}

const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
/** レーダーに置く値。比が無い項目は中心 (0)・上端を超える比は上端。 */
const onRadar = (pct: number | null): number => Math.round(Math.min(Math.max(pct ?? 0, 0), CYCLE_RADAR_MAX) * 10) / 10;

/** 選んだ月から、4 つの図の入力を作る (4 つとも同じ月・同じ記録から導く)。 */
export function cycleViews(
  result: FundPlanResult,
  months: readonly (CycleMonth | null)[],
  t: number,
  mode: CycleMode,
  start: string,
): CycleViews {
  const at = clampMonth(t);
  const from = Math.floor((at - 1) / 12) * 12;
  const year = result.months.slice(from, from + 12);
  const gapsAt = (m: FundPlanMonth): readonly CycleGap[] => cycleGaps(m, months[m.t - 1] ?? null);
  const selected = result.months[at - 1];
  const gaps = selected ? gapsAt(selected) : [];
  const through = Math.max(at, ...months.map((m) => m?.t ?? 0));
  const { steps } = CYCLE_MODES[mode];
  const counts = new Array<number>(CYCLE_STEPS + 1).fill(0);
  for (const m of months.slice(0, through)) counts[cycleProgress(m, mode)]! += 1;
  const all = result.months.map(gapsAt);
  return {
    line: [
      { label: CYCLE_PLAN_LABEL, values: year.map((m) => m.balance) },
      { label: CYCLE_ACTUAL_LABEL, values: year.map((m) => months[m.t - 1]?.balance ?? Number.NaN) },
    ],
    lineLabels: year.map((m) => planMonthLabel(start, m.t)),
    lineMark: at - 1 - from,
    bars: gaps.map((g) => ({ label: CYCLE_ITEM_LABELS[g.item], value: g.diff })),
    pie: counts.map((value, p) => ({ label: p === CYCLE_STEPS ? CYCLE_DONE_LABEL : `「${steps[p] as string}」の段`, value })),
    radarAxes: CYCLE_ITEMS.map((k) => CYCLE_ITEM_LABELS[k]),
    radar: [
      { label: selected ? planMonthLabel(start, at) : '', values: CYCLE_ITEMS.map((_, i) => onRadar(gaps[i]?.pct ?? null)) },
      {
        label: CYCLE_AVERAGE_LABEL,
        values: CYCLE_ITEMS.map((_, i) => onRadar(mean(all.map((g) => g[i]!.pct).filter((v): v is number => v !== null)))),
      },
    ],
  };
}
