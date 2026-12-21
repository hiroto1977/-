/**
 * パーソナルエージェントの**覚えたことを使った案内** (2026-12-21 · 段 3 の残り · 利用者の依頼「出来る事を崩さずに
 * パーソナル AI エージェントとして機能するような仕組みを構築して」)。
 *
 * AI コンシェルジュに「おすすめは？」「覚えたことから案内して」と話しかけると、覚えたこと (`agentMemory.ts`) の中から
 * ① **近い日付** (「A社の締めは 20 日」「毎月末」「毎週月曜」) と ② **関係しそうな画面** を選んで並べる。
 * 「今日の用事」(`agentBriefing.ts`) も ① を添える。
 *
 * - **網へ出さない**。記憶は端末の中で読むだけで、AI へは送らない。画面はアプリの索引 (`appKnowledge.ts`) を引く。
 * - **日付を作らない**。文に書いてある日付だけを読む。「来月」「明日」のような言った日から数える言葉が在る文・
 *   「20 日間」「10 日後」のような日数・何の日か読めない「有給は 20 日」は読まない (外れた日を知らせるより黙る)。
 * - **元の文を必ず見せる**。読み違えても利用者が気付けるように、日付と画面の隣に覚えた文をそのまま置く。
 *
 * 純関数で、IO は持たない (読み取りは `ChatbotWidget` がする)。
 */
import { displayField } from '../../shared/apiResponse';
import { addIsoDays } from '../../shared/isoDate';
import type { ServiceId } from '../../shared/serviceId';
import { MAX_AGENT_MEMORY_CHARS } from './agentMemory';
import { findInApp, type KnowledgeEntry } from './appKnowledge';

/** 返事に付ける札。 */
export const AGENT_GUIDE_LABEL = 'パーソナルエージェント · 覚えたことからの案内 (この端末の中だけ)';

/** 何日先の日付まで知らせるか。 */
export const GUIDE_WINDOW_DAYS = 7;

/** 毎週の決まりは前の日から知らせる (7 日先まで見ると毎日出てしまう)。 */
export const GUIDE_WEEKLY_WINDOW_DAYS = 1;

/** 並べる日付の数の天井。 */
export const MAX_GUIDE_DATES = 5;

/** 並べる画面の数の天井。 */
export const MAX_GUIDE_SCREENS = 3;

/** 画面を勧める点の下限 (面か、複数の語が合った物 —— 説明に語が 1 つ在るだけの 4 点では勧めない)。 */
export const MIN_GUIDE_SCORE = 12;

const GUIDE_PATTERNS: readonly RegExp[] = [
  /^覚え(?:た|て(?:い)?る)こと(?:から|を使って|をもとに|を元に|に合わせて|で)(?:何か|なにか)?(?:案内|提案|おすすめ)(?:は|を|して|を?教えて)?(?:ください|下さい|ほしい|欲しい)?$/u,
  /^(?:(?:私|わたし|僕|ぼく|俺|自分)(?:への|に|向けの)|何か|なにか)?(?:おすすめ|オススメ|お勧め)(?:は|を|が)?(?:何か|なにか|何|なに)?(?:ある|あります|ありますか|教えて|教えてください|教えて下さい)?$/u,
];

/** 「覚えたことからの案内」を求める言い回しか (空白と文末の記号は見ない)。 */
export function isGuideCommand(raw: string): boolean {
  const text = raw.replace(/[\s。．.！!？?]/gu, '');
  return GUIDE_PATTERNS.some((re) => re.test(text));
}

/** 言った日から数える言葉 (在れば、その文の日付は読まない)。 */
const RELATIVE_WORDS = /(?:今日|明日|明後日|昨日|今週|来週|先週|今月|来月|先月|翌月|翌々月|今年|来年|昨年|去年)/u;

/** 「N 日」の後ろに続くと日付ではなくなる字 (20 日間・10 日後・3 日かかる・5 日以内)。 */
const NOT_A_DATE = '(?!間|以|後|前|目|分|ごと|おき|ほど|くらい|ぐらい|か|連続)';

/** 「は 20 日」を毎月の日付として読んでよい文か (何の日かが書いてある)。 */
const DUE_WORDS = /(?:締|払|納|期限|引落|引き落とし|振込|振替|給料日|給与日|請求|発注|棚卸|入金|返済)/u;

/** 文に書いてある日付の決まり —— その日 (`YYYY-MM-DD`) が当たるか。 */
interface DateRule {
  readonly windowDays: number;
  readonly hits: (iso: string) => boolean;
}

/** 日 (1〜31) と、その月の最後の日。 */
const dayOf = (iso: string): number => Number(iso.slice(8));
const lastDayOf = (iso: string): number => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();
const isMonthEnd = (iso: string): boolean => dayOf(iso) === lastDayOf(iso);

/** 曜日は UTC で読む (日付だけの値なので、端末の時間帯で前の日にずらさない)。 */
const WEEKDAYS = '日月火水木金土';
function weekdayOf(iso: string): string {
  return WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]!;
}

const pad = (n: string): string => n.padStart(2, '0');

/** 日付の決まりを読む形へ揃える。 */
function dateForm(text: string): string {
  // 「翌月末」「翌月 10 日」は取引ごとに決まる日なので、そこだけ読まずに残りを読む (「締めは 20 日、支払いは翌月末」)。
  return text.normalize('NFKC').replace(/\s/gu, '').replace(/翌々?月(?:末|\d{1,2}日)/gu, '、');
}

/** 揃えた文から日付の決まりを読む (読めなければ空)。 */
function dateRules(t: string): readonly DateRule[] {
  const soon = (hits: DateRule['hits']): DateRule => ({ windowDays: GUIDE_WINDOW_DAYS, hits });

  const yearly = [...t.matchAll(new RegExp(`(?<!\\d)(?:(\\d{4})年)?(\\d{1,2})月(\\d{1,2})日${NOT_A_DATE}`, 'gu'))].map((m) => {
    const tail = `${m[1] ?? ''}-${pad(m[2]!)}-${pad(m[3]!)}`;
    return soon((iso) => iso.endsWith(tail));
  });
  const due = DUE_WORDS.test(t);
  const monthly = [
    ...t.matchAll(new RegExp(`毎月(\\d{1,2})日${NOT_A_DATE}`, 'gu')),
    ...t.matchAll(/(?<![\d月])(\d{1,2})日(?=締|払|支払|引落|引き落とし|振込|振替|入金|納)/gu),
    ...[...t.matchAll(new RegExp(`[はがを:](\\d{1,2})日${NOT_A_DATE}`, 'gu'))].filter(() => due),
  ]
    .map((m) => Number(m[1]))
    .filter((day) => day <= 31)
    // 31 日が無い月は月末に当てる。
    .map((day) => soon((iso) => dayOf(iso) === Math.min(day, lastDayOf(iso))));
  const monthEnds = [...t.matchAll(/(?<!\d)(\d{1,2})?月末/gu)].map((m) =>
    soon((iso) => isMonthEnd(iso) && (m[1] === undefined || iso.slice(5, 7) === pad(m[1]))),
  );
  const weekly = [...t.matchAll(/毎週([日月火水木金土・、と]+)曜/gu)].map((m) => ({
    windowDays: GUIDE_WEEKLY_WINDOW_DAYS,
    hits: (iso: string) => m[1]!.includes(weekdayOf(iso)),
  }));
  return [...yearly, ...monthly, ...monthEnds, ...weekly];
}

/** 近い日付 1 件。 */
export interface GuideDate {
  readonly memory: string;
  readonly date: string;
  readonly daysLeft: number;
}

/** 覚えた文に書いてある日付のうち、今日から数えていちばん近い物 (知らせる範囲の外・読めない文は `null`)。 */
export function memoryDateSoon(text: string, today: string): Omit<GuideDate, 'memory'> | null {
  const t = dateForm(text);
  if (RELATIVE_WORDS.test(t)) return null;
  const rules = dateRules(t);
  for (let n = 0; n <= GUIDE_WINDOW_DAYS; n += 1) {
    const date = addIsoDays(today, n);
    if (date !== null && rules.some((r) => n <= r.windowDays && r.hits(date))) return { date, daysLeft: n };
  }
  return null;
}

/** 記憶の本文 (覚えた順のまま)。読めない行は空の文になり、日付にも画面にも当たらない。 */
function memoryTexts(rows: readonly Record<string, unknown>[]): readonly string[] {
  return rows.map((r) => displayField(r.text, MAX_AGENT_MEMORY_CHARS));
}

/** 近い日付を近い順に (同じ日なら覚えた順・`MAX_GUIDE_DATES` 件まで)。 */
export function guideDates(rows: readonly Record<string, unknown>[], today: string): readonly GuideDate[] {
  return memoryTexts(rows)
    .flatMap((memory) => {
      const soon = memoryDateSoon(memory, today);
      return soon === null ? [] : [{ memory, ...soon }];
    })
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .slice(0, MAX_GUIDE_DATES);
}

/** 近い日付の行。 */
export function guideDateLine(d: GuideDate): string {
  return `・「${d.memory}」—— ${d.date} (${d.daysLeft === 0 ? '今日' : `あと ${d.daysLeft} 日`})`;
}

/** 関係しそうな画面 1 件。 */
export interface GuideScreen {
  readonly memory: string;
  readonly id: ServiceId;
  readonly label: string;
  /** 画面の中の面か物の名前 (画面そのものなら `null`)。 */
  readonly inner: string | null;
  /** 開いて始める面の鍵 (`screenViews.ts` · 面が合わなければ `null`)。 */
  readonly viewKey: string | null;
}

/**
 * 覚えたことに関係しそうな画面 (新しく覚えた物から・同じ画面は 1 度だけ・`MAX_GUIDE_SCREENS` 件まで)。
 * 同じ点で割れたら、よく使う画面 (`preferred`) を先にする。
 */
export function guideScreens(
  rows: readonly Record<string, unknown>[],
  entries: readonly KnowledgeEntry[],
  preferred: readonly ServiceId[],
): readonly GuideScreen[] {
  const out: GuideScreen[] = [];
  for (const memory of [...memoryTexts(rows)].reverse()) {
    const top = findInApp(memory, entries, 1, preferred)[0];
    if (top === undefined || top.score < MIN_GUIDE_SCORE || out.some((s) => s.id === top.entry.id)) continue;
    out.push({ memory, id: top.entry.id, label: top.entry.label, inner: top.view?.label ?? top.item, viewKey: top.view?.key ?? null });
  }
  return out.slice(0, MAX_GUIDE_SCREENS);
}

/** 画面を開くために押す (話しかける) 言葉。 */
export function guideOpenPhrase(s: GuideScreen): string {
  return `${s.label}を開いて`;
}

/**
 * 話しかけた言葉が、いま勧めている画面のボタンの言葉なら、その画面。**言葉の解釈には渡さない** ——
 * 「スラックを開いて」のように、解釈すると別の答えになる名前が在る (実測 2026-12-21: 5 画面)。
 */
export function guideScreenFor(text: string, screens: readonly GuideScreen[]): GuideScreen | null {
  return screens.find((s) => guideOpenPhrase(s) === text) ?? null;
}

/** 勧めた画面を開くときの返事。 */
export function guideOpenedText(s: GuideScreen): string {
  return `🧭 ${s.label}${s.inner === null ? '' : ` (${s.inner})`} を開きます。`;
}

/** 案内の返事。 */
export function guideText(memoryCount: number, dates: readonly GuideDate[], screens: readonly GuideScreen[]): string {
  if (memoryCount === 0) {
    return '🧭 まだ何も覚えていないので、案内できる物がありません。「覚えて: 取引先 A社の締めは 20 日」のように話しかけると、近い日付や関係する画面をここで案内します。';
  }
  if (dates.length === 0 && screens.length === 0) {
    return `🧭 覚えていること ${memoryCount} 件からは、近い日付も関係しそうな画面も見つかりませんでした。「何を覚えてる？」で中身を見られます。`;
  }
  const lines = ['🧭 覚えていることからの案内です (この端末の中だけで調べました)。'];
  if (dates.length > 0) lines.push('', '近い日付:', ...dates.map(guideDateLine));
  if (screens.length > 0) {
    lines.push('', '関係しそうな画面 (下のボタンで開けます):');
    for (const s of screens) lines.push(`・${s.label}${s.inner === null ? '' : ` (${s.inner})`} ← 「${s.memory}」`);
  }
  return lines.join('\n');
}
