/**
 * 期限のカレンダーを、カレンダーアプリが読める 1 つのファイル (iCalendar · RFC 5545 · `.ics`) にする。
 *
 * - 入れるのは、いま一覧に出ている期限のうち **済んでいない物・過ぎていない物** だけ。
 *   一覧は「次の回」しか持たないので、その先の回は入らない (期限が変わったら保存し直す —— 画面がそう言う)。
 * - 予定は終日の予定 (時刻を持たない)。日付は一覧と同じ、暦どおりの日付。
 * - 題と説明は、このアプリが組んだ文だけ (利用者が打った自由文は入らない)。それでも、形式の決まりどおりに
 *   `\` `;` `,` と改行を逃がし、1 行を 75 オクテットで折る (日本語は 1 字 3 オクテットなので、字の途中で折らない)。
 * - 端末の外へは何も送らない。ファイルを作るだけで、保存するのは画面 (利用者が押したとき)。
 */
import { addIsoDays, isCalendarDate } from '../../shared/isoDate';
import { deadlineClosedText, type Deadline } from './deadlineCalendar';

export const ICS_MIME = 'text/calendar;charset=utf-8';

/** 予定の説明の最後に必ず入れる 1 文 (カレンダーアプリの側でも、暦どおりの日付だと分かるように)。 */
export const ICS_DISCLAIMER = '日付は暦どおりです (土日・祝日で延びる前の日付)。正確な期限は、提出先か専門家に確かめてください。';

/** 画面のボタンの下に出す断り。 */
export const ICS_SCOPE_NOTE =
  'いま出ている期限のうち、済んでいない物を 1 つのファイルにします (過ぎた期限は入りません。入れる期限が無いときは押せません)。'
  + '入るのは次の回だけです —— 期限が変わったら、もう一度保存してください。'
  + 'お使いのカレンダーアプリが、このファイル (.ics) の読み込みに対応している必要があります。';

/** 1 行の上限 (オクテット)。折った行の先頭の空白 1 つも、この数に入る。 */
const ICS_LINE_OCTETS = 75;

/** ファイルへ入れる期限 —— 済んでいない物・過ぎていない物。並びは一覧のまま。 */
export function icsDeadlines(deadlines: readonly Deadline[]): readonly Deadline[] {
  return deadlines.filter((d) => !d.done && d.daysLeft >= 0);
}

/** 保存するファイルの名前。変わるのは今日の日付だけ (暦に無い日付なら、日付を入れない)。 */
export function deadlineIcsFilename(today: string): string {
  return isCalendarDate(today) ? `service-hub-deadlines-${today}.ics` : 'service-hub-deadlines.ics';
}

/** 文の欄 (題・説明) の値を逃がす。改行は `\n` の 2 字になる。 */
export function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function octetsOf(ch: string): number {
  const cp = ch.codePointAt(0) as number;
  if (cp < 0x80) return 1;
  if (cp < 0x800) return 2;
  return cp < 0x10000 ? 3 : 4;
}

/**
 * 1 行を 75 オクテット以下の行へ折る (続きの行は空白 1 つで始まる)。字の途中では折らない。
 * 返すのは折った後の行の並び (改行は付けない)。
 */
export function foldIcsLine(line: string): readonly string[] {
  const out: string[] = [];
  let current = '';
  let used = 0;
  for (const ch of line) {
    const n = octetsOf(ch);
    if (used + n > ICS_LINE_OCTETS) {
      out.push(current);
      current = ' ';
      used = 1;
    }
    current += ch;
    used += n;
  }
  out.push(current);
  return out;
}

function compact(iso: string): string {
  return iso.replace(/-/g, '');
}

function eventLines(d: Deadline, stamp: string): readonly string[] {
  const closed = deadlineClosedText(d.weekend, d.holiday);
  const description = [d.note, closed, ICS_DISCLAIMER].filter((part): part is string => part !== null).join('\n');
  return [
    'BEGIN:VEVENT',
    `UID:${d.id}-${compact(d.date)}@service-hub.invalid`,
    `DTSTAMP:${stamp}T000000Z`,
    `DTSTART;VALUE=DATE:${compact(d.date)}`,
    // 終日の予定の終わりは「次の日」(その日を含まない)。
    `DTEND;VALUE=DATE:${compact(addIsoDays(d.date, 1) as string)}`,
    `SUMMARY:${escapeIcsText(d.title)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
  ];
}

/**
 * 期限の一覧を iCalendar の文字列にする。入れる期限が 1 件も無い・今日の日付が暦に無いときは `null`
 * (空のファイルは作らない)。行の終わりは CRLF。
 */
export function deadlinesToIcs(deadlines: readonly Deadline[], today: string): string | null {
  const events = icsDeadlines(deadlines);
  if (events.length === 0 || !isCalendarDate(today)) return null;
  const stamp = compact(today);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Service Hub//Deadline Calendar//JA',
    'CALSCALE:GREGORIAN',
    ...events.flatMap((d) => eventLines(d, stamp)),
    'END:VCALENDAR',
  ];
  return lines.flatMap((line) => foldIcsLine(line)).join('\r\n') + '\r\n';
}
