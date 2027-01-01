/**
 * 保存した資金計画どうしを比べる (2026-12-31 · 利用者の依頼「進め続けて」—— 計画を直したときの、前の計画との差)。
 *
 * 計画は保存のたびに 1 件ずつ端末に増える (`useLatestForm`)。ここは、その並びから「いま保存されている計画」と
 * 「前に保存した計画」を取り出し、変えた欄と、結果の数字の差を並べるだけの純関数である。
 * 何が原因か・どちらが良いかは言わない (数字だけを並べる)。
 */
import { parseTimestamp } from '../../shared/isoDate';
import { localIsoDate } from '../../shared/localDate';
import { rowsOfYear } from '../../shared/recordYears';
import { unreadableForJudgementNote } from './readCollectionNow';
import type { EarlierRemoval, EarlierSweep } from './useLatestForm';
import {
  FUND_PLAN_CHOICES,
  FUND_PLAN_NUMBER_KEYS,
  fundPlanForm,
  fundPlanOf,
  goalYearOf,
  manText,
  planMonthLabel,
  type FundPlan,
  type FundPlanChoiceKey,
  type FundPlanNumberKey,
  type FundPlanResult,
} from './fundPlan';

/** 年を選んでいないとき、比べる相手として選べる前の保存の数 (新しい方から)。 */
export const MAX_EARLIER_PLANS = 10;
/** 年を選んだとき、その年の中で選べる数 (新しい方から · 2026-12-31)。 */
export const MAX_EARLIER_PLANS_IN_YEAR = 200;

/** 保存した計画 1 件 (壊れた欄は、欄を開くときと同じ読み方で直してある)。 */
export interface SavedPlan {
  readonly id: string;
  /** 保存した時刻 (epoch ミリ秒)。 */
  readonly at: number;
  readonly plan: FundPlan;
}

interface PlanRow {
  readonly id: string;
  readonly createdAt: number;
  readonly data: FundPlan;
}

/** 保存した行を、新しい順に並べる (同じ時刻なら、渡された並びのまま)。 */
export function savedPlans(records: readonly PlanRow[]): readonly SavedPlan[] {
  return [...records]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((r) => ({ id: r.id, at: r.createdAt, plan: fundPlanOf(fundPlanForm(r.data)) }));
}

/** 保存した日 (利用者の時計の日付)。読めない時刻は null。 */
export function savedDay(s: SavedPlan): string | null {
  const d = parseTimestamp(s.at);
  return d === null ? null : localIsoDate(d);
}

/** 比べる相手に選べる保存と、選べない古い保存の数。 */
export interface EarlierChoice {
  readonly plans: readonly SavedPlan[];
  /** 選べない古い保存の数 (0 なら、全部選べる)。 */
  readonly hidden: number;
  /** 選べる数の上限。 */
  readonly max: number;
}

/**
 * 比べる相手に選べる保存 (いま保存されている計画より前の物・新しい方から)。
 * 年を選んでいなければ新しい `MAX_EARLIER_PLANS` 件、選んでいればその年の `MAX_EARLIER_PLANS_IN_YEAR` 件まで。
 */
export function earlierPlans(saved: readonly SavedPlan[], year: number | null = null): EarlierChoice {
  const rows = rowsOfYear(saved.slice(1), savedDay, year);
  const max = year === null ? MAX_EARLIER_PLANS : MAX_EARLIER_PLANS_IN_YEAR;
  return { plans: rows.slice(0, max), hidden: Math.max(0, rows.length - max), max };
}

/** 選んだ id の保存を返す。並びに無ければ (保存し直して並びが動いた・まだ選んでいない)、1 つ前の保存。 */
export function chosenEarlier(earlier: readonly SavedPlan[], id: string | null): SavedPlan | null {
  return earlier.find((s) => s.id === id) ?? earlier[0] ?? null;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** 保存した時刻を「年-月-日 時:分」で言う。読めない時刻は時刻を名乗らない。 */
export function savedAtText(at: number): string {
  const d = parseTimestamp(at);
  if (d === null) return '時刻不明';
  return `${localIsoDate(d)} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** 前の保存を消す前に、確かめる文。消した保存は戻せない (足し直すと、それが「いま保存されている計画」になる)。 */
export function removeEarlierConfirm(at: number): string {
  return `${savedAtText(at)} に保存した計画を消します。元に戻せません。いま保存されている計画と、欄の数字は変わりません。よろしいですか？`;
}

/** 前の保存を消そうとした後に言う文 (やめたときは何も言わない)。どの保存の話かを、時刻で言う (選ぶ欄は、この後に別の保存へ移りうる)。 */
export function removeEarlierNote(result: EarlierRemoval, at: number): string | null {
  switch (result) {
    case 'removed':
      return `${savedAtText(at)} に保存した計画を消しました。いま保存されている計画は変わっていません。`;
    case 'latest':
      return `消していません。${savedAtText(at)} に保存した計画は、いま保存されている計画になっていました (いま保存されている計画は、ここからは消せません)。`;
    case 'gone':
      return `消していません。${savedAtText(at)} に保存した計画は、別の画面で既に消されていました。`;
    case 'unreadable':
      return unreadableForJudgementNote('保存した計画', 'どれが、いま保存されている計画か');
    case 'declined':
      return null;
  }
}

/** まとめて消す物の呼び名 (`upTo` までに保存した物だけなら、その時刻を言う)。 */
const sweptPlans = (upTo: number | null): string => (upTo === null ? '前に保存した計画' : `${savedAtText(upTo)} までに保存した前の計画`);

/** 比べる相手に選んだ保存と、それより古い保存の数 (いま保存されている計画は数えない)。 */
export function countUpTo(saved: readonly SavedPlan[], at: number): number {
  return saved.slice(1).filter((s) => s.at <= at).length;
}

/** 前の保存を全部消す前に、確かめる文。件数は、保管層の今で数えた数 (選ぶ欄に出ていない古い保存も入る)。 */
export function removeAllEarlierConfirm(count: number, upTo: number | null = null): string {
  return `${sweptPlans(upTo)}を、${count} 件すべて消します。元に戻せません。いま保存されている計画と、欄の数字は変わりません。よろしいですか？`;
}

/** 前の保存を全部消そうとした後に言う文 (やめたときは何も言わない)。 */
export function removeAllEarlierNote(result: EarlierSweep, upTo: number | null = null): string | null {
  switch (result.status) {
    case 'removed': {
      const left = result.asked - result.removed;
      const skipped = left === 0 ? '' : ` (${left} 件は、別の画面で既に消されていたか、いま保存されている計画になっていたので、消していません)`;
      return `${sweptPlans(upTo)}を ${result.removed} 件消しました${skipped}。いま保存されている計画は変わっていません。`;
    }
    case 'none':
      return `消していません。${sweptPlans(upTo)}は、もうありません。`;
    case 'unreadable':
      return unreadableForJudgementNote('保存した計画', 'どれが、いま保存されている計画か');
    case 'declined':
      return null;
  }
}

export type PlanFieldKey = FundPlanNumberKey | FundPlanChoiceKey | 'start' | 'goal' | 'goalOther';

/** 変えた欄 1 つ。 */
export interface PlanChange {
  readonly key: PlanFieldKey;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

const NOT_DECIDED = '決めていない';
/** 目標の選ぶ欄 (並びの初めに、別に言う)。 */
const GOAL_CHOICES: readonly FundPlanChoiceKey[] = ['goalYear', 'goalKind'];
const CHOICE_KEYS = Object.keys(FUND_PLAN_CHOICES) as FundPlanChoiceKey[];
const numberText = (v: number): string => v.toLocaleString('ja-JP');
const startText = (v: string): string => (v === '' ? NOT_DECIDED : planMonthLabel(v, 1, true));
const goalText = (v: number): string => (v === 0 ? NOT_DECIDED : numberText(v));
const choiceText = (key: FundPlanChoiceKey, v: string): string => (FUND_PLAN_CHOICES[key] as Readonly<Record<string, string>>)[v] ?? v;
/** 目標にする数字の呼び名を、その計画の目標の年で言う (「3年目の終わりの現金」)。 */
const kindText = (p: FundPlan): string => choiceText('goalKind', p.goalKind).replace('その年', `${goalYearOf(p)}年目`);

/**
 * 2 つの計画で、値の違う欄を並べる (並びは画面の欄の順: 目標 → 始めるときのお金 → 年ごとの額 → 割合と消費税)。
 * 欄の呼び名は画面が渡す (画面の欄と同じ名前で言うため)。
 */
export function planChanges(before: FundPlan, after: FundPlan, labels: Readonly<Record<PlanFieldKey, string>>): readonly PlanChange[] {
  const out: PlanChange[] = [];
  const push = (key: PlanFieldKey, b: string, a: string): void => {
    if (b !== a) out.push({ key, label: labels[key], before: b, after: a });
  };
  push('goalYear', choiceText('goalYear', before.goalYear), choiceText('goalYear', after.goalYear));
  // 目標にする数字は、選び方が違うときだけ出し、「その年」を年で言う (年の行が表に無くても、どの年の数字かが分かるように)。
  if (before.goalKind !== after.goalKind) push('goalKind', kindText(before), kindText(after));
  push('goal', goalText(before.goal), goalText(after.goal));
  push('goalOther', goalText(before.goalOther), goalText(after.goalOther));
  push('start', startText(before.start), startText(after.start));
  for (const k of FUND_PLAN_NUMBER_KEYS) push(k, numberText(before[k]), numberText(after[k]));
  for (const k of CHOICE_KEYS.filter((c) => !GOAL_CHOICES.includes(c))) push(k, choiceText(k, before[k]), choiceText(k, after[k]));
  return out;
}

/** 結果の数字 1 行 (前 → 今 と、その差)。 */
export interface OutcomeRow {
  readonly key: string;
  readonly label: string;
  readonly unit: '万円' | 'か月';
  readonly before: string;
  readonly after: string;
  /** 表に出した数字どうしの差 (同じなら「変わらず」)。 */
  readonly diff: string;
}

function outcome(key: string, label: string, unit: OutcomeRow['unit'], before: number, after: number): OutcomeRow {
  const [b, a] = [Math.round(before), Math.round(after)];
  const d = a - b;
  return { key, label, unit, before: manText(b), after: manText(a), diff: d > 0 ? `+${manText(d)}` : d < 0 ? manText(d) : '変わらず' };
}

/** 2 つの計画の結果を並べる (どちらも計画どおりの数字)。 */
export function outcomeRows(before: FundPlanResult, after: FundPlanResult): readonly OutcomeRow[] {
  return [
    ...after.years.map((y, k) => outcome(`cash${k + 1}`, `${k + 1}年目の終わりの現金`, '万円', before.years[k]!.cash, y.cash)),
    outcome('lowest', 'いちばん少ないときの現金', '万円', before.lowest.balance, after.lowest.balance),
    outcome('profit3', '3年目の利益 (税金を引いた後)', '万円', before.years[2]!.afterTax, after.years[2]!.afterTax),
    outcome('short', '現金が足りない月の数', 'か月', before.shortMonths, after.shortMonths),
  ];
}
