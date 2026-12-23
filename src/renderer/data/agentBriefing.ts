/**
 * パーソナルエージェントの**今日の用事** (2026-12-20 · 段 2 · 利用者の依頼「出来る事を崩さずにパーソナル AI エージェント
 * として機能するような仕組みを構築して」)。
 *
 * AI コンシェルジュに「おはよう」「今日の用事」と話しかけると、ホームの「今やること」(2026-12-22 から) と、近い期限 (`deadlineCalendar.ts` が暦から数えた物) と、
 * 覚えていることの件数 (段 1 · `agentMemory.ts`) を 1 つの返事にまとめて言う。
 *
 * - **網へ出さない**。読むのは端末の小さな設定 (期限のカレンダー) と記録の保管層の件数だけで、AI へは送らない。
 * - **今までの働きを崩さない**。拾う言い回しは、直す前のコンシェルジュが「うまく解釈できませんでした」と答えていた物だけ
 *   (実測 2026-12-20: 「おはよう」「おはようございます」「今日の用事」「今日の用事を教えて」)。ゴールコーチの
 *   「今日の予定」「今日のタスク」と、期限のカレンダーを開く「期限」は拾わない (それぞれの持ち主が答える)。
 * - **期限の文は計算した物だけ**。題・日付・残りの日数は `deadlineCalendar.ts` の物をそのまま使い、ここで法の期限を書かない。
 * - **ゴールコーチの今日のタスクも並べる** (2026-12-23 · 利用者の答え「進めて」)。計画が動いているときだけ、コーチの
 *   「今日の予定」と同じ組み立て (`dailyPlan`) の題を並べる。記録 (できた / できなかった) はコーチの持ち場なので、
 *   ここでは言い方 (「今日の予定」) を案内するだけにする。外へ送る文 (`agentBriefingSend.ts`) には入れない。
 *
 * 純関数で、IO は持たない (読み取りは `ChatbotWidget` がする)。
 */
import { guideDateLine, type GuideDate, type GuideScreen } from './agentGuide';
import { deadlineDaysText, type Deadline } from './deadlineCalendar';
import type { DailyPlan } from './goalCoach';
import { NEXT_ACTION_LEVEL_LABEL, type NextAction, type NextActions } from './nextActions';
import type { ServiceId } from '../../shared/serviceId';

/** 返事に付ける札。 */
export const AGENT_BRIEFING_LABEL = 'パーソナルエージェント · 今日の用事 (この端末の中だけ)';

/** 返事に並べる期限の数の天井 (それより多ければ件数だけ言う)。 */
export const MAX_BRIEFING_DEADLINES = 5;

/** 返事に並べるゴールコーチのタスクの数の天井 (それより多ければ件数だけ言う)。 */
export const MAX_BRIEFING_COACH_TASKS = 5;

/** ゴールコーチの予定を出す言い方 (コーチが拾う言葉。返事の案内と、下に出すボタンが同じ 1 つを使う)。 */
export const COACH_PLAN_PHRASE = '今日の予定';

const BRIEFING_PATTERNS: readonly RegExp[] = [
  /^\s*おはよ(?:う|ー)(?:ございます)?\s*[。．.！!〜~ー]*\s*$/u,
  /^\s*今日の用事(?:は|を)?\s*(?:何|なに|ある|教えて(?:ください|下さい)?)?\s*[？?。．.！!]*\s*$/u,
];

/** 「今日の用事」を求める言い回しか。 */
export function isBriefingCommand(raw: string): boolean {
  return BRIEFING_PATTERNS.some((re) => re.test(raw));
}

/** 返事を組むのに要る物。 */
export interface BriefingInput {
  /** 暦から数えた期限 (`upcomingDeadlines` の結果)。 */
  readonly deadlines: readonly Deadline[];
  /** 期限のカレンダーで法人か個人事業かを選んでいるか。 */
  readonly calendarChosen: boolean;
  /** 期限の設定を読めなかった理由 (読めたら `null`)。 */
  readonly calendarNote: string | null;
  /** 覚えていることの件数 (読めなかったら `null`)。 */
  readonly memoryCount: number | null;
  /** 覚えていることに書いてある近い日付 (`guideDates` の結果 · 2026-12-21)。 */
  readonly memoryDates: readonly GuideDate[];
  /** ホームの「今やること」と同じ一覧 (`readNextActionsNow` の結果 · 2026-12-22)。記録を読めなかったら `null`。 */
  readonly nextActions: NextActions | null;
  /** ゴールコーチの今日やる分 (`dailyPlan` の結果 · 2026-12-23)。計画が動いていなければ `null` (何も言わない)。 */
  readonly coachPlan: DailyPlan | null;
  /** 画面の名前を引く (`SERVICES` のラベル)。 */
  readonly labelOf: (id: ServiceId) => string;
}

/** ゴールコーチの今日のタスクの行 (計画が動いていなければ 0 行)。 */
export function briefingCoachLines(plan: DailyPlan | null): readonly string[] {
  if (plan === null) return [];
  if (plan.items.length === 0) return ['ゴールコーチの今日のタスクは、残っていません。'];
  const lines = [`ゴールコーチの今日のタスク (${plan.items.length} 件・${plan.minutes} 分):`];
  for (const t of plan.items.slice(0, MAX_BRIEFING_COACH_TASKS)) lines.push(`・#${t.id} ${t.title} (${t.minutes}分)`);
  const rest = plan.items.length - MAX_BRIEFING_COACH_TASKS;
  if (rest > 0) lines.push(`ほか ${rest} 件あります。`);
  if (plan.overdue.length > 0) lines.push(`⚠ 期日を過ぎたタスクが ${plan.overdue.length} 件あります。`);
  lines.push(`「${COACH_PLAN_PHRASE}」と話すと、終わった印を付けるボタンが出ます。`);
  return lines;
}

/** 「今日の用事」の返事の下に足すボタン (ゴールコーチのタスクが残っているときだけ)。 */
export function briefingCoachChips(plan: DailyPlan | null): readonly string[] {
  return plan !== null && plan.items.length > 0 ? [COACH_PLAN_PHRASE] : [];
}

/**
 * 返事に並べる「今やること」。期限の用事は上の「近い期限」が全部並べているので外す
 * (同じ期限を 1 つの返事で 2 度言わない)。
 */
export function briefingActions(n: NextActions): readonly NextAction[] {
  return n.actions.filter((a) => !a.id.startsWith('deadline-'));
}

/** 知らせる段階に入っていて、まだ済んでいない期限 (近い順のまま)。 */
export function dueDeadlines(deadlines: readonly Deadline[]): readonly Deadline[] {
  return deadlines.filter((d) => !d.done && d.level !== null);
}

/** 期限 1 件の行。 */
export function briefingDeadlineLine(d: Deadline): string {
  return `・${d.title} —— ${d.date} (${deadlineDaysText(d.daysLeft)})`;
}

/** 並べた用事の画面を開くボタン (同じ画面は 1 つ・先に並ぶ用事の面を開く)。押した後の扱いは案内 (`agentGuide.ts`) と同じ。 */
export function briefingScreens(n: NextActions, labelOf: (id: ServiceId) => string): readonly GuideScreen[] {
  const out: GuideScreen[] = [];
  for (const a of briefingActions(n)) {
    if (out.some((s) => s.id === a.target)) continue;
    out.push({ memory: a.title, id: a.target, label: labelOf(a.target), inner: null, viewKey: a.view ?? null });
  }
  return out;
}

/** 「今日の用事」の返事。 */
export function briefingText(input: BriefingInput): string {
  const lines: string[] = ['今日の用事です。'];
  if (input.calendarNote !== null) {
    lines.push(`⚠ 期限の設定を読めませんでした (${input.calendarNote})。`);
  } else if (!input.calendarChosen) {
    lines.push('期限はまだ数えていません —— 「経営サマリー」の画面の「期限のカレンダー」で法人か個人事業かを選ぶと、ここでも知らせます。');
  } else {
    const due = dueDeadlines(input.deadlines);
    if (due.length === 0) {
      lines.push('近いうちに来る期限はありません。');
    } else {
      lines.push('近い期限:');
      for (const d of due.slice(0, MAX_BRIEFING_DEADLINES)) lines.push(briefingDeadlineLine(d));
      const rest = due.length - MAX_BRIEFING_DEADLINES;
      if (rest > 0) lines.push(`ほか ${rest} 件 —— 「経営サマリー」の画面の「期限のカレンダー」に全部並びます。`);
    }
  }
  if (input.memoryDates.length > 0) lines.push('覚えていることの近い日付:', ...input.memoryDates.map(guideDateLine));
  if (input.memoryCount === null) {
    lines.push('覚えていることは読めませんでした。');
  } else if (input.memoryCount > 0) {
    lines.push(`覚えていることが ${input.memoryCount} 件あります (「何を覚えてる？」で見られます)。`);
  }
  lines.push(...briefingCoachLines(input.coachPlan));
  if (input.nextActions === null) {
    lines.push('⚠ 「今やること」は、記録を読めなかったので並べられませんでした。「ホーム」の画面で確かめてください。');
  } else {
    const actions = briefingActions(input.nextActions);
    if (actions.length === 0) {
      lines.push('ほかに、今すぐやることは見つかりませんでした。');
    } else {
      lines.push('今やること (下のボタンで画面を開けます):');
      for (const a of actions) lines.push(`・[${NEXT_ACTION_LEVEL_LABEL[a.level]}] ${a.title} → ${input.labelOf(a.target)}`);
    }
    const { hidden } = input.nextActions;
    if (hidden > 0) lines.push(`ほかに ${hidden} 件あります (上の用事が片付くと出ます)。`);
    lines.push('理由と進め方は、「ホーム」の画面の「今やること」に並びます。');
  }
  return lines.join('\n');
}
