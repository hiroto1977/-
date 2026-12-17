/**
 * 履歴書 —— 自分の履歴書を書いて、紙に刷る (2026-12-17 · 利用者の依頼「履歴書作成アプリを作って」
 * 「全ての欄を任意で増減出来る仕様にして」)。
 *
 * 初めに並ぶ欄は厚生労働省の履歴書様式例 (2021 年 4 月) に合わせる:
 * 氏名・ふりがな・生年月日・性別 (任意)・現住所・電話・連絡先 (現住所以外に連絡を希望する場合のみ)・
 * 学歴・職歴・免許・資格・志望の動機など・本人希望記入欄。様式例に無い欄 (通勤時間・扶養家族数・配偶者・
 * 配偶者の扶養義務) は初めは置かない。
 *
 * **どの欄も、利用者が外せて、足せる**: 初めに並ぶ欄は 1 つずつ外せ (`hidden`)、名前を付けた欄を足せ (`extras`)、
 * 学歴・職歴・免許・資格は行を増やせる。外した欄は紙に出さず、保存するときに中身も消す (見えない所に残さない)。
 *
 * 記録は端末の record store の collection `resumes` (1 行 = 履歴書 1 通。応募先ごとに控えを分けられる)。
 * ここは純関数だけで、読み書きと描画は `pages/ResumePage.tsx`。
 */
import { clampToCeiling, moreThanChars } from '../../shared/inputCeiling';
import { isCalendarDate, isCalendarMonth } from '../../shared/isoDate';
import { ERA_STYLES, formatDate, toWareki, type EraStyle } from '../../shared/bankFormat';

export const RESUMES_COLLECTION = 'resumes';

/** 学歴・職歴・免許・資格の 1 行の長さ (文字)。 */
export const MAX_RESUME_LINE_CHARS = 60;

/** 文字の欄の名前。 */
export type ResumeTextKey =
  | 'title'
  | 'name'
  | 'kana'
  | 'gender'
  | 'zip'
  | 'address'
  | 'addressKana'
  | 'phone'
  | 'email'
  | 'contactZip'
  | 'contactAddress'
  | 'contactAddressKana'
  | 'contactPhone'
  | 'motivation'
  | 'wishes';

/** 文字の欄 1 つ (名前・画面の呼び名・長さの天井)。 */
export interface ResumeTextField {
  readonly key: ResumeTextKey;
  readonly label: string;
  /** 長さの天井 (文字)。 */
  readonly max: number;
}

/** 文字の欄の一覧。書き手・読み手・画面がこの 1 つを読む。 */
export const RESUME_TEXT_FIELDS: readonly ResumeTextField[] = Object.freeze([
  { key: 'title', label: '控えの名前', max: 40 },
  { key: 'name', label: '氏名', max: 40 },
  { key: 'kana', label: '氏名のふりがな', max: 60 },
  { key: 'gender', label: '性別', max: 20 },
  { key: 'zip', label: '郵便番号', max: 10 },
  { key: 'address', label: '現住所', max: 100 },
  { key: 'addressKana', label: '現住所のふりがな', max: 150 },
  { key: 'phone', label: '電話', max: 20 },
  { key: 'email', label: 'メールアドレス', max: 100 },
  { key: 'contactZip', label: '連絡先の郵便番号', max: 10 },
  { key: 'contactAddress', label: '連絡先', max: 100 },
  { key: 'contactAddressKana', label: '連絡先のふりがな', max: 150 },
  { key: 'contactPhone', label: '連絡先の電話', max: 20 },
  { key: 'motivation', label: '志望の動機、特技、好きな学科、アピールポイントなど', max: 600 },
  { key: 'wishes', label: '本人希望記入欄', max: 300 },
] satisfies readonly ResumeTextField[]);

/** 日付の欄の名前。 */
export type ResumeDateKey = 'asOf' | 'birth';

/** 日付の欄の一覧。 */
export const RESUME_DATE_FIELDS: readonly { readonly key: ResumeDateKey; readonly label: string }[] = Object.freeze([
  { key: 'asOf', label: '記入日' },
  { key: 'birth', label: '生年月日' },
]);

/** 行を増やせる欄の名前。 */
export type ResumeListKey = 'education' | 'work' | 'licenses';

/** 行を増やせる欄 1 つ (名前・画面の呼び名・行の数の天井)。 */
export interface ResumeListField {
  readonly key: ResumeListKey;
  readonly label: string;
  /** 行の数の天井。 */
  readonly max: number;
}

/** 行を増やせる欄の一覧。 */
export const RESUME_LISTS: readonly ResumeListField[] = Object.freeze([
  { key: 'education', label: '学歴', max: 20 },
  { key: 'work', label: '職歴', max: 30 },
  { key: 'licenses', label: '免許・資格', max: 20 },
] satisfies readonly ResumeListField[]);

/** 外せる欄のまとまりの名前 (紙の上の 1 つの欄)。 */
export type ResumeSectionKey =
  | 'asOf'
  | 'name'
  | 'kana'
  | 'birth'
  | 'gender'
  | 'photo'
  | 'address'
  | 'phone'
  | 'email'
  | 'contact'
  | 'education'
  | 'work'
  | 'licenses'
  | 'motivation'
  | 'wishes';

/** 外せる欄のまとまり 1 つ (名前・画面の呼び名・そのまとまりが持つ入力の欄)。 */
export interface ResumeSection {
  readonly key: ResumeSectionKey;
  readonly label: string;
  /** このまとまりを外したときに、中身を消す入力の欄。 */
  readonly fields: readonly (ResumeDateKey | ResumeTextKey | ResumeListKey)[];
}

/** 外せる欄のまとまりの一覧 (紙の上の並び)。控えの名前は紙に出ないので、ここには無い。 */
export const RESUME_SECTIONS: readonly ResumeSection[] = Object.freeze([
  { key: 'asOf', label: '記入日', fields: ['asOf'] },
  { key: 'name', label: '氏名', fields: ['name'] },
  { key: 'kana', label: '氏名のふりがな', fields: ['kana'] },
  { key: 'birth', label: '生年月日', fields: ['birth'] },
  { key: 'gender', label: '性別', fields: ['gender'] },
  { key: 'photo', label: '写真をはる位置', fields: [] },
  { key: 'address', label: '現住所', fields: ['zip', 'address', 'addressKana'] },
  { key: 'phone', label: '電話', fields: ['phone'] },
  { key: 'email', label: 'メールアドレス', fields: ['email'] },
  { key: 'contact', label: '連絡先', fields: ['contactZip', 'contactAddress', 'contactAddressKana', 'contactPhone'] },
  { key: 'education', label: '学歴', fields: ['education'] },
  { key: 'work', label: '職歴', fields: ['work'] },
  { key: 'licenses', label: '免許・資格', fields: ['licenses'] },
  { key: 'motivation', label: '志望の動機、特技、好きな学科、アピールポイントなど', fields: ['motivation'] },
  { key: 'wishes', label: '本人希望記入欄', fields: ['wishes'] },
] satisfies readonly ResumeSection[]);

/** 足した欄 1 つ (利用者が名前を付けた欄)。 */
export interface ResumeExtra {
  readonly label: string;
  readonly text: string;
}

/** 足せる欄の数。 */
export const MAX_RESUME_EXTRAS = 10;
/** 足した欄の名前の長さ (文字)。 */
export const MAX_RESUME_EXTRA_LABEL_CHARS = 30;
/** 足した欄の内容の長さ (文字)。 */
export const MAX_RESUME_EXTRA_TEXT_CHARS = 600;

/** 学歴・職歴・免許・資格の 1 行。 */
export interface ResumeLine {
  /** 年月 (`YYYY-MM`)。年月を書かない行 (「なし」「現在に至る」) は空。 */
  readonly ym: string;
  readonly text: string;
}

/** 画面の入力の形 (どの欄も必ず在る。空は空の文字)。保管した行を読んだ結果もこの形。 */
export type ResumeForm = {
  readonly era: EraStyle;
  /** 外した欄のまとまり (紙の上の並び)。 */
  readonly hidden: readonly ResumeSectionKey[];
  /** 足した欄。 */
  readonly extras: readonly ResumeExtra[];
} & Readonly<Record<ResumeDateKey, string>> &
  Readonly<Record<ResumeTextKey, string>> &
  Readonly<Record<ResumeListKey, readonly ResumeLine[]>>;

/** 保管する履歴書 1 通。入力と同じ形 (空の欄は空の文字で持つ —— 直したときに、空にした欄も上書きできるように)。 */
export type Resume = ResumeForm & Record<string, unknown>;

/** 年の書き方の既定 (西暦)。年月を選ぶ欄と同じ数字が紙に出る。 */
export const RESUME_ERA_DEFAULT: EraStyle = 'seireki';

/** 何も書いていない入力。記入日だけ `asOf` を入れる。 */
export function emptyResumeForm(asOf: string): ResumeForm {
  const out: Record<string, unknown> = { era: RESUME_ERA_DEFAULT, hidden: [], extras: [], asOf, birth: '' };
  for (const f of RESUME_TEXT_FIELDS) out[f.key] = '';
  for (const l of RESUME_LISTS) out[l.key] = [];
  return out as ResumeForm;
}

/** 年の書き方を読む (知らない値は既定へ)。 */
function readEra(v: unknown): EraStyle {
  return ERA_STYLES.find((e) => e === v) ?? RESUME_ERA_DEFAULT;
}

/** 文字として読む (文字でない値は空)。 */
function textOf(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** 外した欄のまとまりを読む (知らない名前・重なりは落とし、紙の上の並びにそろえる)。 */
function readHidden(v: unknown): ResumeSectionKey[] {
  if (!Array.isArray(v)) return [];
  const list: readonly unknown[] = v;
  return RESUME_SECTIONS.map((s) => s.key).filter((k) => list.includes(k));
}

/** 外した欄の中身を落とした写し (外した欄は検めず、保存せず、紙にも出さない)。 */
function dropHidden(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const hidden = readHidden(input.hidden);
  const gone: readonly string[] = RESUME_SECTIONS.filter((s) => hidden.includes(s.key)).flatMap((s) => s.fields);
  return Object.fromEntries(Object.entries(input).filter(([key]) => !gone.includes(key)));
}

/** 画面の行を、保管する行にする。年月も内容も空の行は落とす。 */
function parseLines(raw: unknown, list: ResumeListField): ResumeLine[] {
  const out: ResumeLine[] = [];
  if (!Array.isArray(raw)) return out;
  raw.forEach((r: unknown, i) => {
    const row = Object(r) as Record<string, unknown>;
    const ym = textOf(row.ym);
    const text = textOf(row.text).trim();
    if (ym === '' && text === '') return;
    if (text === '') throw new Error(`${list.label}の ${i + 1} 行目の内容が未入力です`);
    if (ym !== '' && !isCalendarMonth(ym)) throw new Error(`${list.label}の ${i + 1} 行目の年月を選び直してください`);
    if (moreThanChars(text, MAX_RESUME_LINE_CHARS)) {
      throw new Error(`${list.label}の ${i + 1} 行目は ${MAX_RESUME_LINE_CHARS} 文字以内で入力してください`);
    }
    out.push({ ym, text });
  });
  if (out.length > list.max) throw new Error(`${list.label}は ${list.max} 行までです`);
  return out;
}

/** 足した欄を、保管する形にする。名前も内容も空の欄は落とす (名前だけの欄は、手で書く欄として残す)。 */
function parseExtras(raw: unknown): ResumeExtra[] {
  const out: ResumeExtra[] = [];
  if (!Array.isArray(raw)) return out;
  raw.forEach((r: unknown, i) => {
    const row = Object(r) as Record<string, unknown>;
    const label = textOf(row.label).trim();
    const text = textOf(row.text).trim();
    if (label === '' && text === '') return;
    if (label === '') throw new Error(`足した欄の ${i + 1} つ目の名前が未入力です`);
    if (moreThanChars(label, MAX_RESUME_EXTRA_LABEL_CHARS)) {
      throw new Error(`足した欄の ${i + 1} つ目の名前は ${MAX_RESUME_EXTRA_LABEL_CHARS} 文字以内で入力してください`);
    }
    if (moreThanChars(text, MAX_RESUME_EXTRA_TEXT_CHARS)) {
      throw new Error(`足した欄「${label}」は ${MAX_RESUME_EXTRA_TEXT_CHARS} 文字以内で入力してください`);
    }
    out.push({ label, text });
  });
  if (out.length > MAX_RESUME_EXTRAS) throw new Error(`足す欄は ${MAX_RESUME_EXTRAS} 個までです`);
  return out;
}

/**
 * 画面の入力を、保管する履歴書にする。どの欄も空けたまま保存できるが、一覧で見分けられるように
 * 氏名か控えの名前のどちらかは要る。外した欄の中身は検めずに消す。
 */
export function parseResume(raw: Readonly<Record<string, unknown>>): Resume {
  const input = dropHidden(raw);
  const out: Record<string, unknown> = { era: readEra(input.era), hidden: readHidden(input.hidden) };
  for (const f of RESUME_TEXT_FIELDS) {
    const v = textOf(input[f.key]).trim();
    if (moreThanChars(v, f.max)) throw new Error(`${f.label}は ${f.max} 文字以内で入力してください`);
    out[f.key] = v;
  }
  if (out.name === '' && out.title === '') throw new Error('氏名か控えの名前のどちらかを入力してください');
  for (const d of RESUME_DATE_FIELDS) {
    const v = input[d.key] ?? '';
    if (v !== '' && !isCalendarDate(v)) throw new Error(`${d.label}を選び直してください`);
    out[d.key] = v;
  }
  if (out.asOf !== '' && textOf(out.birth) > textOf(out.asOf)) throw new Error('生年月日が記入日より後になっています');
  for (const l of RESUME_LISTS) out[l.key] = parseLines(input[l.key], l);
  out.extras = parseExtras(input.extras);
  return out as Resume;
}

/** 保管した行を読む。読めない行・内容が空の行は落とし、長すぎる内容は天井で切る。 */
function storedLines(raw: unknown, max: number): ResumeLine[] {
  const out: ResumeLine[] = [];
  if (!Array.isArray(raw)) return out;
  for (const r of raw.slice(0, max) as readonly unknown[]) {
    const row = Object(r) as Record<string, unknown>;
    const text = clampToCeiling(textOf(row.text).trim(), MAX_RESUME_LINE_CHARS);
    if (text !== '') out.push({ ym: isCalendarMonth(row.ym) ? row.ym : '', text });
  }
  return out;
}

/** 保管した「足した欄」を読む。名前の無い欄は落とし、長すぎる文字は天井で切る。 */
function storedExtras(raw: unknown): ResumeExtra[] {
  const out: ResumeExtra[] = [];
  if (!Array.isArray(raw)) return out;
  for (const r of raw.slice(0, MAX_RESUME_EXTRAS) as readonly unknown[]) {
    const row = Object(r) as Record<string, unknown>;
    const label = clampToCeiling(textOf(row.label).trim(), MAX_RESUME_EXTRA_LABEL_CHARS);
    if (label !== '') out.push({ label, text: clampToCeiling(textOf(row.text).trim(), MAX_RESUME_EXTRA_TEXT_CHARS) });
  }
  return out;
}

/**
 * 保管した 1 通を、画面の入力の形で読む。読めない欄は空にし、長すぎる文字は天井で切る
 * (復元や古い版で入った行が、画面と紙を使えなくしないように)。
 */
export function resumeFromStored(row: Readonly<Record<string, unknown>>): ResumeForm {
  const out: Record<string, unknown> = { era: readEra(row.era), hidden: readHidden(row.hidden), extras: storedExtras(row.extras) };
  for (const d of RESUME_DATE_FIELDS) out[d.key] = isCalendarDate(row[d.key]) ? row[d.key] : '';
  for (const f of RESUME_TEXT_FIELDS) out[f.key] = clampToCeiling(textOf(row[f.key]).trim(), f.max);
  for (const l of RESUME_LISTS) out[l.key] = storedLines(row[l.key], l.max);
  return out as ResumeForm;
}

/** 一覧で見分けるための名前 (控えの名前 → 氏名 → 読めないことを言う)。 */
export function resumeListName(row: Readonly<Record<string, unknown>>): string {
  const f = resumeFromStored(row);
  return f.title || f.name || '(名前が読めません)';
}

/**
 * 満年齢 (記入日の時点)。誕生日が来ていなければ 1 つ引く。どちらかの日付が読めない・生年月日が記入日より後なら null。
 */
export function ageOn(birth: unknown, asOf: unknown): number | null {
  if (!isCalendarDate(birth) || !isCalendarDate(asOf) || birth > asOf) return null;
  const years = Number(asOf.slice(0, 4)) - Number(birth.slice(0, 4));
  return asOf.slice(5) < birth.slice(5) ? years - 1 : years;
}

/** 紙の表の 1 行。 */
export interface ResumePaperRow {
  /** head = 「学歴」「職歴」の見出し / line = 書いた行 / end = 「以上」 / blank = 空けてある行。 */
  readonly kind: 'head' | 'line' | 'end' | 'blank';
  readonly year: string;
  readonly month: string;
  readonly text: string;
}

/** 紙の住所の欄 (ふりがな・郵便番号・住所)。 */
export interface ResumePaperAddress {
  readonly kana: string;
  /** 「〒100-0001」。郵便番号が空なら「〒」だけ。 */
  readonly zip: string;
  readonly text: string;
}

/** 紙の、字を書く箱 (志望の動機・本人希望・足した欄)。 */
export interface ResumePaperBox {
  readonly title: string;
  readonly text: string;
  /** 箱の高さ (tall = 志望の動機 / short = 本人希望 / small = 足した欄)。 */
  readonly size: 'tall' | 'short' | 'small';
}

/** 紙に出す形。外した欄は null (箱は一覧から外す)。 */
export interface ResumePaper {
  /** 「2026年12月17日現在」。記入日が空なら、手で書けるように空けた形。 */
  readonly asOf: string | null;
  readonly kana: string | null;
  readonly name: string | null;
  /** 「1990年4月1日生 (満 36 歳)」。空の所は、手で書けるように空けた形。 */
  readonly birth: string | null;
  readonly gender: string | null;
  /** 写真をはる位置を出すか。 */
  readonly photo: boolean;
  readonly address: ResumePaperAddress | null;
  /** 現住所の横の欄 (電話・書いてあればメールアドレス)。電話を外し、メールアドレスも出さないなら null。 */
  readonly tel: { readonly label: string; readonly lines: readonly string[] } | null;
  readonly contact: (ResumePaperAddress & { readonly phone: string }) | null;
  /** 学歴・職歴の表 (見出し・書いた行・「以上」・空けてある行)。両方外したら null。 */
  readonly history: { readonly title: string; readonly rows: readonly ResumePaperRow[] } | null;
  /** 免許・資格の表。 */
  readonly licenses: readonly ResumePaperRow[] | null;
  /** 字を書く箱 (志望の動機 → 本人希望 → 足した欄の順)。 */
  readonly boxes: readonly ResumePaperBox[];
  /** 学歴・職歴の表の後ろに出す物 (免許・資格と箱) が在るか。表の続きに並べる (改ページは決め打ちにしない)。 */
  readonly second: boolean;
}

/**
 * 学歴・職歴の表の行の数 (これより少なければ空けてある行で埋める)。見出し (学歴・職歴) と「以上」も数に入る。
 * 26 行は利用者の指定 (2026-12-17)。A4 の 1 枚目には収まらないので、表は 2 枚目へ続く (見出しの行は繰り返す)。
 */
export const MIN_RESUME_HISTORY_ROWS = 26;
/** 免許・資格の表の行の数。 */
export const MIN_RESUME_LICENSE_ROWS = 6;

const BLANK_ROW: ResumePaperRow = Object.freeze({ kind: 'blank', year: '', month: '', text: '' });
const END_ROW: ResumePaperRow = Object.freeze({ kind: 'end', year: '', month: '', text: '以上' });

/** 学歴・職歴の両方を出すときの、表の見出し (様式例の断り書きつき)。 */
export const RESUME_HISTORY_TITLE = '学歴・職歴 (各別にまとめて書く)';
/** 志望の動機の箱の見出し。 */
export const RESUME_MOTIVATION_TITLE = '志望の動機、特技、好きな学科、アピールポイントなど';
/** 本人希望記入欄の箱の見出し (様式例の断り書きつき)。 */
export const RESUME_WISHES_TITLE = '本人希望記入欄 (特に給料・職種・勤務時間・勤務地・その他についての希望などがあれば記入)';

/** 年月を、紙の「年」と「月」の欄の字にする。年月の無い行は両方とも空。 */
function paperLine(line: ResumeLine, era: EraStyle): ResumePaperRow {
  if (line.ym === '') return { kind: 'line', year: '', month: '', text: line.text };
  const year = Number(line.ym.slice(0, 4));
  const month = Number(line.ym.slice(5));
  const w = era === 'wareki' ? toWareki(year, month, 1) : null;
  return {
    kind: 'line',
    year: w === null ? String(year) : `${w.era}${w.year === 1 ? '元' : String(w.year)}`,
    month: String(month),
    text: line.text,
  };
}

/** 表を、決めた行の数まで空けてある行で埋める (足りているときは 0 行を足す —— 長さが負の並びは空になる)。 */
function padRows(rows: readonly ResumePaperRow[], min: number): readonly ResumePaperRow[] {
  return [...rows, ...Array.from({ length: min - rows.length }, () => BLANK_ROW)];
}

/**
 * 入力を、紙に出す形にする。外した欄は出さない。学歴と職歴は見出しを付けて分け (様式例の「各別にまとめて書く」。
 * 片方だけなら表の見出しがその名前になる)、1 行でも書いてあれば最後に「以上」を置く。
 */
export function resumePaper(form: ResumeForm): ResumePaper {
  const f = resumeFromStored(dropHidden(form));
  const on = (key: ResumeSectionKey): boolean => !f.hidden.includes(key);
  const era = { era: f.era };
  const age = ageOn(f.birth, f.asOf);
  const born = f.birth === '' ? '　　　　年　　月　　日生' : `${formatDate(f.birth, era)}生`;
  const shown = RESUME_LISTS.filter((l) => l.key !== 'licenses' && on(l.key));
  const [first, second] = shown;
  const both = second !== undefined;
  const lines = shown.flatMap((l) => [
    ...(both ? [{ kind: 'head', year: '', month: '', text: l.label } as const] : []),
    ...f[l.key].map((x) => paperLine(x, f.era)),
  ]);
  const written = shown.some((l) => f[l.key].length > 0);
  const telLines = [...(on('phone') ? [f.phone] : []), ...(f.email !== '' ? [f.email] : [])];
  const boxes: ResumePaperBox[] = [
    ...(on('motivation') ? [{ title: RESUME_MOTIVATION_TITLE, text: f.motivation, size: 'tall' } as const] : []),
    ...(on('wishes') ? [{ title: RESUME_WISHES_TITLE, text: f.wishes, size: 'short' } as const] : []),
    ...f.extras.map((x) => ({ title: x.label, text: x.text, size: 'small' }) as const),
  ];
  const history =
    first === undefined
      ? null
      : {
          title: both ? RESUME_HISTORY_TITLE : first.label,
          rows: padRows(written ? [...lines, END_ROW] : lines, MIN_RESUME_HISTORY_ROWS),
        };
  const licenses = on('licenses') ? padRows(f.licenses.map((x) => paperLine(x, f.era)), MIN_RESUME_LICENSE_ROWS) : null;
  return {
    asOf: !on('asOf') ? null : f.asOf === '' ? '　　　　年　　月　　日現在' : `${formatDate(f.asOf, era)}現在`,
    kana: on('kana') ? f.kana : null,
    name: on('name') ? f.name : null,
    birth: on('birth') ? `${born} (${age === null ? '満　　歳' : `満 ${age} 歳`})` : null,
    gender: on('gender') ? f.gender : null,
    photo: on('photo'),
    address: on('address') ? { kana: f.addressKana, zip: `〒${f.zip}`, text: f.address } : null,
    tel: telLines.length === 0 ? null : { label: on('phone') ? '電話' : 'メール', lines: telLines },
    contact: on('contact') ? { kana: f.contactAddressKana, zip: `〒${f.contactZip}`, text: f.contactAddress, phone: f.contactPhone } : null,
    history,
    licenses,
    boxes,
    second: licenses !== null || boxes.length > 0,
  };
}

/** 空いていたら知らせる欄 (様式例が任意・該当するときだけと書いている欄と、メールアドレス・職歴・免許は入れない)。 */
const NOTED_WHEN_BLANK = ['asOf', 'name', 'kana', 'birth', 'address', 'phone', 'education', 'motivation'] as const satisfies readonly ResumeSectionKey[];

/** 空いている欄の呼び名 (紙を開いたときに知らせる。空けたまま刷ることもできる)。外した欄は言わない。 */
export function resumeBlanks(form: ResumeForm): readonly string[] {
  const f = resumeFromStored(dropHidden(form));
  return RESUME_SECTIONS.filter((s) => NOTED_WHEN_BLANK.some((key) => key === s.key && !f.hidden.includes(key) && f[key].length === 0)).map(
    (s) => s.label,
  );
}

/** 2 通の中身が同じか (読んだ形で比べる。欄の並びには依らない)。 */
export function sameResume(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  return JSON.stringify(resumeFromStored(a)) === JSON.stringify(resumeFromStored(b));
}

/**
 * 保存したばかりの 1 通を、保管層の一覧 (新しい順) から探して id を返す。中身が同じ行のうち最初の 1 つ。
 * 見つからなければ null (そのときは、続けて保存すると新しい控えになる)。
 */
export function findSavedResume(
  rows: readonly { readonly id: string; readonly data: Readonly<Record<string, unknown>> }[],
  saved: Resume,
): string | null {
  return rows.find((r) => sameResume(r.data, saved))?.id ?? null;
}
