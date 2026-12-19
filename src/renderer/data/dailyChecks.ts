/**
 * 毎日の点検 —— 項目を自分で決められる、日ごとの点検の記録 (2026-12-16 · 利用者の依頼「どんな事業にも連携出来る
 * 汎用性の高いアプリ」の続き)。
 *
 * 「食品の製造販売・飲食店」の衛生管理の記録は項目が食品に固定で、他の事業の開店前の点検・安全点検には使えなかった。
 * ここは**項目をアプリが決めない** —— 利用者が自分の事業の項目を足し、日ごとに「確かめた / 確かめなかった」を残す。
 *
 * 記録は端末の record store の 2 つの collection:
 * - `daily-check-items` —— 点検の項目 (1 行 = 1 項目・並びは足した順)
 * - `daily-check-logs` —— 日ごとの記録。**その日の項目の名前ごと残す** (後から項目を消しても変えても、過去の記録は
 *   その日に何を確かめたかを言える)
 *
 * ここは純関数だけで、読み書きと描画は `pages/DailyChecksPage.tsx`。
 */
import { moreThanChars } from '../../shared/inputCeiling';
import { isCalendarDate, isCalendarMonth, isoDaysBetween, parseIsoDate, utcMsFromParts } from '../../shared/isoDate';

export const DAILY_CHECK_ITEMS_COLLECTION = 'daily-check-items';
export const DAILY_CHECK_LOGS_COLLECTION = 'daily-check-logs';

/** 項目の名前の長さ (文字)。 */
export const MAX_CHECK_ITEM_CHARS = 40;
/** 項目の数。1 日に確かめる数として十分広く、記録 1 件が大きくなりすぎない天井。 */
export const MAX_CHECK_ITEMS = 30;
/** 気づいたことの長さ (文字)。 */
export const MAX_CHECK_NOTE_CHARS = 200;

/** 点検の項目 1 つ。 */
export interface CheckItem extends Record<string, unknown> {
  readonly label: string;
}

/** 1 項目の結果。 */
export interface CheckResult {
  readonly label: string;
  /** 確かめたか。 */
  readonly ok: boolean;
}

/** 1 日の点検の記録。 */
export interface CheckLog extends Record<string, unknown> {
  /** 記録した日 (`YYYY-MM-DD`)。 */
  readonly date: string;
  readonly checks: readonly CheckResult[];
  readonly note?: string;
}

/** 読める項目の名前か (文字列で、空でなく、天井の中)。 */
function readableLabel(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '' && !moreThanChars(v, MAX_CHECK_ITEM_CHARS);
}

/**
 * 保管した項目の行から、項目の名前を並びのまま取り出す。読めない行と、同じ名前の 2 つ目は落とす
 * (復元や古い版で入った行が、記録の画面を使えなくしないように)。
 */
export function checkItemLabels(rows: readonly Readonly<Record<string, unknown>>[]): readonly string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (!readableLabel(r.label)) continue;
    const label = r.label.trim();
    if (!out.includes(label)) out.push(label);
  }
  return out.slice(0, MAX_CHECK_ITEMS);
}

/** 画面の入力を項目にする。`existing` は今の項目の名前 (保管層から読み直した物)。 */
export function parseCheckItem(input: { label?: unknown }, existing: readonly string[]): CheckItem {
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (label === '') throw new Error('項目の名前が未入力です');
  if (moreThanChars(label, MAX_CHECK_ITEM_CHARS)) throw new Error(`項目の名前は ${MAX_CHECK_ITEM_CHARS} 文字以内で入力してください`);
  if (existing.includes(label)) throw new Error(`「${label}」は既に項目にあります`);
  if (existing.length >= MAX_CHECK_ITEMS) throw new Error(`項目は ${MAX_CHECK_ITEMS} 個までです（使わない項目を外してから足してください）`);
  return { label };
}

/** 画面の入力を 1 日の記録にする。 */
export function parseCheckLog(input: { date?: unknown; checks?: unknown; note?: unknown }): CheckLog {
  if (!isCalendarDate(input.date)) throw new Error('記録した日は YYYY-MM-DD 形式で入力してください');
  const raw = Array.isArray(input.checks) ? input.checks : [];
  if (raw.length === 0) throw new Error('点検の項目がありません（先に項目を足してください）');
  if (raw.length > MAX_CHECK_ITEMS) throw new Error(`項目は ${MAX_CHECK_ITEMS} 個までです`);
  const checks: CheckResult[] = [];
  for (const c of raw) {
    const row = Object(c) as Record<string, unknown>;
    if (!readableLabel(row.label) || typeof row.ok !== 'boolean') throw new Error('項目を確かめたかを選んでください');
    checks.push({ label: row.label.trim(), ok: row.ok });
  }
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (moreThanChars(note, MAX_CHECK_NOTE_CHARS)) throw new Error(`気づいたことは ${MAX_CHECK_NOTE_CHARS} 文字以内で入力してください`);
  return note === '' ? { date: input.date, checks } : { date: input.date, checks, note };
}

/** 保管した記録から、読める結果だけを取り出す (名前が読めない・確かめたかが真偽でない物は落とす)。 */
export function storedChecks(row: Readonly<Record<string, unknown>>): readonly CheckResult[] {
  if (!Array.isArray(row.checks)) return [];
  const out: CheckResult[] = [];
  for (const c of row.checks.slice(0, MAX_CHECK_ITEMS)) {
    const item = Object(c) as Record<string, unknown>;
    if (readableLabel(item.label) && typeof item.ok === 'boolean') out.push({ label: item.label.trim(), ok: item.ok });
  }
  return out;
}

/** その記録で確かめなかった項目の名前。 */
export function missedChecks(row: Readonly<Record<string, unknown>>): readonly string[] {
  return storedChecks(row)
    .filter((c) => !c.ok)
    .map((c) => c.label);
}

/** その日の記録が在るか。 */
export function hasCheckLogOn(day: string, rows: readonly Readonly<Record<string, unknown>>[]): boolean {
  return rows.some((r) => r.date === day);
}

/**
 * 何日止まったら、ホームで知らせるのをやめるか。これより長く止まった記録は「毎日の点検を使うのをやめた」と見る ——
 * いつまでも「今日がまだ」と言い続けない (売上の記録・週ごとの数字の止まりと同じ考え方)。
 */
export const DAILY_CHECK_QUIET_AFTER_DAYS = 7;

/** 今日の点検がまだ記録されていない様子。 */
export interface DailyCheckGap {
  /** 決めてある項目の数 (1 以上)。 */
  readonly items: number;
  /** 最後に記録した日。 */
  readonly lastDate: string;
  /** その日から今日までの日数 (1 以上)。 */
  readonly days: number;
}

/** 曜日の呼び名 (0 = 日曜 … 6 = 土曜。`Date#getUTCDay` と同じ並び)。 */
export const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'] as const;

/** `YYYY-MM-DD` の曜日 (0 = 日曜 … 6 = 土曜)。暦に無い日・読めない値は null。 */
export function isoWeekday(day: unknown): number | null {
  const p = parseIsoDate(day);
  if (p === null || p.day === null) return null;
  return new Date(utcMsFromParts(p.year, p.month, p.day)).getUTCDay();
}

/**
 * 今日の点検がまだか。まだなら、項目の数・最後に記録した日・そこからの日数を返す。
 * - 今日が定休日 (`closedWeekdays` の曜日) → null (休みの日に「まだです」と言わない · 2026-12-18)。
 * - 項目を 1 つも決めていない → null (点検する物が無い)。
 * - 記録が 1 件も無い (始めていない) → null。日付が読めない行は数えない (読める行だけで決める)。
 * - 今日の記録が在る → null。今日より先の日付の記録が在っても null (日数が 0 以下になる)。
 * - 最後の記録から `DAILY_CHECK_QUIET_AFTER_DAYS` 日を過ぎたら null (使うのをやめたと見る)。
 */
export function dailyCheckGap(
  itemRows: readonly Readonly<Record<string, unknown>>[],
  logRows: readonly Readonly<Record<string, unknown>>[],
  today: string,
  closedWeekdays: readonly number[],
): DailyCheckGap | null {
  // 曜日が読めない日 (null) はどの休みの曜日とも等しくないので、null の判定を別に置かない (置くと等価変異になる)。
  const weekday = isoWeekday(today);
  if (closedWeekdays.some((d) => d === weekday)) return null;
  const items = checkItemLabels(itemRows).length;
  if (items === 0) return null;
  const last = logRows
    .flatMap((r) => (isCalendarDate(r.date) ? r.date : []))
    .sort()
    .pop();
  const days = isoDaysBetween(last, today);
  // Stryker disable next-line ConditionalExpression: 等価 —— 読めないとき (null) は下の比べが 0 として真になり、同じく知らせない (型の絞り込みのためだけに在る)
  if (days === null) return null;
  if (days < 1 || days > DAILY_CHECK_QUIET_AFTER_DAYS) return null;
  // `days` が出たので、`last` は暦に在る日である。
  return { items, lastDate: last as string, days };
}

/** 1 か月の振り返り。 */
export interface CheckMonth {
  /** `YYYY-MM`。 */
  readonly month: string;
  /** 記録した日の数 (同じ日の記録が 2 件あっても 1 日)。 */
  readonly days: number;
  /** 項目ごとに、確かめなかった日の数 (0 の項目は載せない・その月に初めて出た順)。 */
  readonly missed: readonly { readonly label: string; readonly days: number }[];
}

/**
 * 記録を月ごとに畳む (新しい月から)。日付が読めない記録は月に入れず、数だけ返す ——
 * 黙って落とすと、振り返りの数が記録より少ないことに気付けない。
 */
export function checkMonthReview(rows: readonly Readonly<Record<string, unknown>>[]): { months: readonly CheckMonth[]; unreadable: number } {
  const byMonth = new Map<string, { days: Set<string>; missed: Map<string, Set<string>> }>();
  let unreadable = 0;
  for (const r of rows) {
    if (!isCalendarDate(r.date)) {
      unreadable += 1;
      continue;
    }
    const day = r.date;
    const month = day.slice(0, 7);
    const m = byMonth.get(month) ?? { days: new Set<string>(), missed: new Map<string, Set<string>>() };
    byMonth.set(month, m);
    m.days.add(day);
    for (const label of missedChecks(r)) {
      const set = m.missed.get(label) ?? new Set<string>();
      m.missed.set(label, set);
      set.add(day);
    }
  }
  const months = [...byMonth.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, m]) => ({
      month,
      days: m.days.size,
      missed: [...m.missed.entries()].map(([label, set]) => ({ label, days: set.size })),
    }));
  return { months, unreadable };
}

/**
 * 記録用紙の表 1 つに並べる列 (項目) の数。これを超える月 (月の途中で項目を入れ替えた月) は、表を分ける。
 * 実測 (2026-12-17 · 実 chromium · A4 縦): 30 列は紙の幅に収まり、60 列を 1 つの表に並べると紙の幅 (688px) を
 * 1,066px に超えて右が切れ、「気づいたこと」の欄は 1 字ずつ折り返した。項目の天井と同じ数なので、
 * 項目を入れ替えていない月は必ず表 1 つに収まる。
 */
export const MAX_SHEET_COLUMNS = MAX_CHECK_ITEMS;

/** 表 1 つぶんの列の範囲 (`start` は 0 始まり)。 */
export interface SheetColumnGroup {
  readonly start: number;
  readonly count: number;
}

/**
 * 列を、表 1 つぶん (`MAX_SHEET_COLUMNS` 列) ずつに分ける。列が 1 つも無くても表は 1 つ (日と「気づいたこと」だけの表)。
 */
export function sheetColumnGroups(columns: number): readonly SheetColumnGroup[] {
  const groups: SheetColumnGroup[] = [];
  for (let start = 0; start < columns; start += MAX_SHEET_COLUMNS) {
    groups.push({ start, count: Math.min(MAX_SHEET_COLUMNS, columns - start) });
  }
  return groups.length === 0 ? [{ start: 0, count: 0 }] : groups;
}

/** 記録用紙の 1 行 (その日の記録 1 件。記録の無い日は手で書くための空の行)。 */
export interface CheckSheetRow {
  /** `YYYY-MM-DD`。 */
  readonly date: string;
  /** 列ごとの印: ○ = 確かめた・× = 確かめなかった・空 = その日の記録にその項目が無い / 記録の無い日。 */
  readonly marks: readonly string[];
  readonly note: string;
  /** その日の記録が在るか (無ければ手で書く行)。 */
  readonly recorded: boolean;
}

/** 1 か月の記録用紙。 */
export interface CheckSheet {
  /** 列になる項目の名前。その月の記録に出た項目 (日付の古い順・記録の中の並び) の後に、今の項目のうちまだ出ていない物。 */
  readonly columns: readonly string[];
  readonly rows: readonly CheckSheetRow[];
}

/**
 * 印刷する記録用紙の月 (読めない月は `null` —— 値を作らない)。
 *
 * 項目は利用者が変えられるので、列は月ごとに決める: その月の記録に出た項目は全部載せ (外した項目も、記録した日の印が残る)、
 * 今の項目でまだ記録に出ていない物も載せる (記録の無い日に手で書けるように)。
 */
export function checkSheet(
  month: unknown,
  rows: readonly Readonly<Record<string, unknown>>[],
  currentLabels: readonly string[],
): CheckSheet | null {
  if (!isCalendarMonth(month)) return null;
  const byDay: { date: string; logs: readonly Readonly<Record<string, unknown>>[] }[] = [];
  for (let day = 1; day <= 31; day += 1) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    if (!isCalendarDate(date)) break;
    byDay.push({ date, logs: rows.filter((r) => r.date === date) });
  }
  const columns: string[] = [];
  const add = (label: string) => {
    if (!columns.includes(label)) columns.push(label);
  };
  for (const d of byDay) for (const r of d.logs) for (const c of storedChecks(r)) add(c.label);
  for (const label of currentLabels) add(label);
  const out: CheckSheetRow[] = [];
  for (const d of byDay) {
    if (d.logs.length === 0) {
      out.push({ date: d.date, marks: columns.map(() => ''), note: '', recorded: false });
      continue;
    }
    for (const r of d.logs) {
      const checks = storedChecks(r);
      out.push({
        date: d.date,
        marks: columns.map((label) => {
          const hit = checks.find((c) => c.label === label);
          return hit === undefined ? '' : hit.ok ? '○' : '×';
        }),
        note: typeof r.note === 'string' ? r.note : '',
        recorded: true,
      });
    }
  }
  return { columns, rows: out };
}
