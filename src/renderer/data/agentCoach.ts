/**
 * パーソナルエージェントの**覚えたことをゴールコーチに寄せる** (2026-12-22 · 段 3 の残り · 利用者の依頼「出来る事を崩さずに
 * パーソナル AI エージェントとして機能するような仕組みを構築して」)。
 *
 * ゴールコーチ (`goalCoach.ts`) の返事に、覚えたこと (`agentMemory.ts`) から拾った手がかりを**添える**だけで、
 * コーチの問い・計画・保存する状態は 1 つも変えない。
 *
 * - **聞き取りの間**: 立場・目標・期限・使える時間の問いに、答えの候補を元の文つきで出し、押せば答えになるボタンを足す。
 *   **勝手に答えにしない** —— 押すか話しかけるまで、コーチは今までどおり待つ。
 * - **今日の予定を出したとき**: 動く時間帯の決まり (「朝は 9 時から作業する」) と、近い日付 (`guideDates`) を添える。
 * - **網へ出さない**。端末の中で読むだけで、AI へは送らない。
 *
 * 純関数で、IO は持たない (読み取りは `ChatbotWidget` がする)。
 */
import { displayField } from '../../shared/apiResponse';
import { countChars } from '../../shared/inputCeiling';
import { isCalendarDate } from '../../shared/isoDate';
import { MAX_AGENT_MEMORY_CHARS } from './agentMemory';
import { guideDateLine, guideDates } from './agentGuide';
import { relevantMemories } from './agentMemoryShare';
import { MAX_ANSWER_CHARS, PERSONAS, QUESTIONS, detectPersona, parseDailyMinutes, parseDue, type CoachState, type QuestionKey } from './goalCoach';

/** コーチの返事に添える物。 */
export interface CoachMemoryHint {
  /** 返事の後ろに足す文 (無ければ空)。 */
  readonly note: string;
  /** コーチのボタンの前に置く答えの候補。 */
  readonly chips: readonly string[];
}

const NONE: CoachMemoryHint = { note: '', chips: [] };

/** 1 つの問いに出す候補の数の天井。 */
export const MAX_COACH_CANDIDATES = 2;

/** 予定に添える、動く時間帯の決まりの数の天井。 */
export const MAX_COACH_ROUTINES = 2;

/** 答えの候補 1 つ (押すと答えになる言葉と、元の文)。 */
interface Candidate {
  readonly chip: string;
  readonly memory: string;
}

const compact = (s: string): string => s.normalize('NFKC').replace(/\s/gu, '');

/** 自分の立場を述べている文 (「私は会社員」「仕事は税理士」)。取引先の職業を自分の立場として出さない。 */
const SELF_ROLE = /^(?:私|わたし|僕|ぼく|俺|自分)は|^(?:仕事|職業|職種|本業)[は:]/u;

/** 目標として書いてある文。 */
const GOAL_HEAD = /^\s*(?:目標|ゴール|夢)\s*(?:は|[:：])\s*/u;
const GOAL_TAIL = /(?:したい|なりたい|増やしたい|減らしたい|合格する|達成する)[。．.！!]*\s*$/u;

/** 1 日に使える時間として書いてある文 (「会議は 1 時間」「毎日 7 時間寝る」は拾わない)。 */
const DAILY_TIME = /(?:毎日|平日|[1一]日).*(?:時間|分).*(?:使え|空い|取れ|でき|作業|勉強|充て)/u;

/** 動く時間帯の決まり。 */
const TIME_OF_DAY = /(?:朝|昼|夕方|夜|午前|午後|\d{1,2}時(?!間))/u;
const ACTIVITY = /(?:作業|仕事|勉強|集中|働|休)/u;

function personaCandidate(memory: string): string | null {
  if (!SELF_ROLE.test(compact(memory))) return null;
  const id = detectPersona(memory);
  return id === null ? null : `${PERSONAS.findIndex((p) => p.id === id) + 1}`;
}

function goalCandidate(memory: string): string | null {
  if (!GOAL_HEAD.test(memory) && !GOAL_TAIL.test(memory)) return null;
  const goal = memory.replace(GOAL_HEAD, '');
  // 天井を超える文は、切れた目標を勧めるより出さない。
  return goal !== '' && countChars(goal) <= MAX_ANSWER_CHARS ? goal : null;
}

function dueCandidate(memory: string, today: string): string | null {
  const m = /(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/u.exec(compact(memory));
  if (m === null) return null;
  if (m[1] === undefined) return parseDue(`${m[2]}/${m[3]}`, today);
  const iso = `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  return isCalendarDate(iso) && iso >= today ? iso : null;
}

function hoursCandidate(memory: string): string | null {
  const t = compact(memory);
  const minutes = DAILY_TIME.test(t) ? parseDailyMinutes(t) : null;
  return minutes === null ? null : `${minutes}分`;
}

/** いまコーチが待っている問い (聞き取りの外なら `null`)。 */
function waitingFor(state: CoachState): 'persona' | QuestionKey | null {
  if (state.phase === 'persona') return 'persona';
  if (state.phase !== 'interview') return null;
  return QUESTIONS.find((q) => state.answers[q.key] === undefined)?.key ?? null;
}

function candidates(state: CoachState, memories: readonly string[], rows: readonly Record<string, unknown>[], today: string): readonly Candidate[] {
  const pick = (from: readonly string[], read: (memory: string) => string | null): readonly Candidate[] => {
    const out: Candidate[] = [];
    for (const memory of from) {
      const chip = read(memory);
      if (chip !== null && !out.some((c) => c.chip === chip)) out.push({ chip, memory });
    }
    return out.slice(0, MAX_COACH_CANDIDATES);
  };
  switch (waitingFor(state)) {
    case 'persona':
      return pick(memories, personaCandidate);
    case 'goal':
      return pick(memories, goalCandidate);
    case 'due':
      // 期限は、答えた目標と同じ語を持つ記憶だけから (別の用事の日付を期限に勧めない)。
      // 問いは目標 → 期限の順なので、期限を待つときには目標が必ず在る (`waitingFor` は表の順で最初の空きを返す)。
      return pick(relevantMemories(state.answers.goal!, rows), (m) => dueCandidate(m, today));
    case 'hours':
      return pick(memories, hoursCandidate);
    default:
      return [];
  }
}

/** 候補の 1 行 (立場は番号なので、名前を添える)。 */
function candidateLine(state: CoachState, c: Candidate): string {
  const answer = state.phase === 'persona' ? `${c.chip}. ${PERSONAS[Number(c.chip) - 1]!.label}` : c.chip;
  return `・「${displayField(c.memory, MAX_AGENT_MEMORY_CHARS)}」 → ${answer}`;
}

/** 今日の予定を出した返事か (「今日の予定」と、計画を確定した直後)。完了の報告に続く予定には、毎回は添えない。 */
function showsToday(before: CoachState | null, after: CoachState, turnText: string): boolean {
  return after.phase === 'active' && (before?.phase === 'review' || turnText.startsWith('📅'));
}

/**
 * コーチの返事に添える手がかり。
 * `before` / `after` はコーチの 1 手の前後の状態、`turnText` はコーチの返事、`rows` は新しい順でも古い順でもよい記憶の行。
 */
export function coachMemoryHint(
  before: CoachState | null,
  after: CoachState | null,
  turnText: string,
  rows: readonly Record<string, unknown>[],
  today: string,
): CoachMemoryHint {
  if (after === null) return NONE;
  const memories = rows.map((r) => displayField(r.text, MAX_AGENT_MEMORY_CHARS));

  if (showsToday(before, after, turnText)) {
    const routines = memories.filter((m) => TIME_OF_DAY.test(compact(m)) && ACTIVITY.test(m)).slice(0, MAX_COACH_ROUTINES);
    const lines = [
      ...routines.map((m) => `・「${m}」—— 今日の最初のタスクを、この時間に合わせて置いてみてください。`),
      ...guideDates(rows, today).map(guideDateLine),
    ];
    return lines.length === 0 ? NONE : { note: `\n\n🧠 覚えていることから:\n${lines.join('\n')}`, chips: [] };
  }

  const found = candidates(after, memories, rows, today);
  if (found.length === 0) return NONE;
  return {
    note: `\n\n🧠 覚えていることからの候補 (合っていれば下のボタンを押してください。違えばそのまま答えてください):\n${found.map((c) => candidateLine(after, c)).join('\n')}`,
    chips: found.map((c) => c.chip),
  };
}
