/**
 * アプリの中身の索引 —— 「どこに何があるか」をコンシェルジュが答えるための知識 (2026-12-08)。
 *
 * 利用者は「カカオ・クラフトチョコ」がどこに在るか分からなかった。それはサイドバーに出ない
 * (「水耕栽培・養蜂・養殖」の画面の中の 4 つ目の面) ので、画面の名前だけで案内する従来の
 * コンシェルジュでは見つけられない。ここは全画面の名前・英語の名前・説明・置き場所 (業務の区分) と、
 * 画面の中の面 (`screenViews.ts`) を 1 つの索引にし、問いの文から最も合う画面と面を選ぶ。
 *
 * **知識は単一の真実源から注入する** —— 画面の一覧 (`services.ts`) をここで import すると全画面を
 * 読み込むことになるので、組み立ては呼び手 (`ChatbotWidget`) がして、この関数は渡された物だけを読む
 * (純粋・決定論的)。網へは出ない —— 端末の中の索引を引くだけである。
 */

import type { ServiceId } from '../../shared/serviceId';
import type { ScreenView } from './screenViews';

/** 索引の 1 行 (画面 1 つ)。 */
export interface KnowledgeEntry {
  readonly id: ServiceId;
  readonly label: string;
  readonly english: string;
  readonly description: string;
  /** 置き場所 (メニューの区分) の名前。 */
  readonly areaLabel: string;
  readonly views: readonly ScreenView[];
  /** 画面の中に在る物の名前を手で選んだ物 (税目・設定の項目・書式の名前 —— 面のように切り替えはしない)。 */
  readonly keywords: readonly string[];
  /** 画面の節の名前 (全画面から自動で集めた物 —— 数が多く語が広いので、手で選んだ物より軽く数える)。 */
  readonly sections: readonly string[];
}

/** 引いた結果 1 件。 */
export interface KnowledgeHit {
  readonly entry: KnowledgeEntry;
  /** 合った面 (面が合わなければ null —— 画面そのもの)。 */
  readonly view: ScreenView | null;
  /** 合った画面の中の物 (節・書式の名前)。面が合ったとき・物が合わなかったときは null。 */
  readonly item: string | null;
  readonly score: number;
}

/** 「どこ？」と尋ねる言い方。 */
export const WHERE_MARKERS: readonly string[] = ['どこ', '場所', '見つから', 'わからない', '分からない', '探して', 'どの画面'];

/** 問いの文から落とす言い回し (残りが「探している物」)。長い物から順に落とす。 */
const QUESTION_PHRASES: readonly string[] = [
  'はどこにありますか', 'はどこにある', 'どこにありますか', 'どこにある', 'はどこ', 'どこ',
  'が見つからない', '見つからない', 'がわからない', 'わからない', '分からない',
  'を探して', '探して', 'の画面', '画面', 'を開いて', '開いて', 'の場所', '場所', 'を教えて', '教えて',
];

/** 点の下限 (説明に語が 1 つ現れれば届く —— 4 点)。 */
export const MIN_KNOWLEDGE_SCORE = 4;

/**
 * よく使う画面 (お気に入り・最近開いた画面) に足す点。下限を越えた後にだけ足すので、関係の無い画面を
 * 案内に引き上げることは無い —— 同じ点で割れたときに、その人がよく使う画面を先にする (パーソナル)。
 */
export const PERSONAL_BONUS = 1;

/** 比べるための形 (全角・半角と大文字・小文字をそろえ、空白と句読点を落とす)。 */
export function normalizeForSearch(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[\s?!。、・「」()（）]/g, '');
}

/** 問いの文から言い回しを落とした残り (探している物)。 */
export function searchCore(query: string): string {
  let core = normalizeForSearch(query);
  for (const p of QUESTION_PHRASES) core = core.split(p).join('');
  return core;
}

/** 「どこ？」と尋ねているか。 */
export function asksWhere(text: string): boolean {
  return WHERE_MARKERS.some((m) => text.includes(m));
}

/** 面 1 つの点 (問いが面の名前か探すときの語を含めば 12 点)。 */
function viewScore(q: string, core: string, view: ScreenView): number {
  const words = [view.label, ...view.keywords].map(normalizeForSearch);
  return words.some((w) => q.includes(w) || (core.length >= 2 && w.includes(core))) ? 12 : 0;
}

/**
 * 同じ点の面どうしを分ける数 (2026-12-15): 問いの中身の語のうち、面の名前か探すときの語に現れる物の数。
 * 面の点は合えば 12 の二値なので、「消費税の還付はどこ」は「消費税」(消費税の面の名前) と「還付」(納付・還付の面の語) が
 * 同点になり、先に並ぶ面が勝っていた。両方の語を持つ面 (「消費税の納付・還付」) を選ぶ。**画面の点には足さない** ——
 * どの画面を選ぶかは今までどおりで、同じ画面の中の面の選び方だけが変わる。
 */
function viewCoverage(q: string, words: readonly string[], view: ScreenView): number {
  const own = [view.label, ...view.keywords].map(normalizeForSearch);
  const text = own.join('\n');
  // 問いの語で面に在る物と、面の語で問いに在る物 (ひらがなだけの語「はちみつ」は問いの語に入らないので両方から数える)。
  const matched = new Set<string>([...words.filter((w) => text.includes(w)), ...own.filter((w) => q.includes(w))]);
  return matched.size;
}

/**
 * 探している物の中身の語 —— ひらがなの並び (助詞・語尾・送り仮名) で切った、漢字・カタカナ・英数字の
 * 2 文字以上の塊 (「手取りの計算」→ 手取・計算、「請求書を作りたい」→ 請求書)。ひらがなだけの語は
 * どの文にも現れて合っていない画面を拾うので数えない。
 */
export function contentWords(core: string): string[] {
  // Stryker disable next-line Regex: 1 字ずつ切っても、増えるのは空の塊だけで下の 2 文字以上の選別が落とす (等価)。
  return core.split(/[\p{Script=Hiragana}]+/u).filter((w) => [...w].length >= 2);
}

/** 画面 1 つの点と、合った面。 */
export function scoreEntry(query: string, entry: KnowledgeEntry): KnowledgeHit {
  const q = normalizeForSearch(query);
  const core = searchCore(query);
  const words = contentWords(core);
  const label = normalizeForSearch(entry.label);
  const description = normalizeForSearch(entry.description);
  let score = q.includes(label) ? 10 : 0;
  // Stryker disable next-line Regex: 1 字ずつ切っても、増えるのは空の語だけで下の 3 文字以上の選別が落とす (等価)。
  for (const w of entry.english.toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length >= 3 && q.includes(w)) score += 6;
  }
  // 語ごとに: 名前に在れば 8 点、手で選んだ物の名前に在れば 6 点、節の名前に在れば 4 点、説明に在れば 4 点。
  let item: string | null = null;
  for (const w of words) {
    if (label.includes(w)) score += 8;
    const found = entry.keywords.find((kw) => normalizeForSearch(kw).includes(w));
    if (found !== undefined) {
      score += 6;
      item ??= found;
    }
    const section = entry.sections.find((t) => normalizeForSearch(t).includes(w));
    if (section !== undefined) {
      score += 4;
      item ??= section;
    }
    if (description.includes(w)) score += 4;
  }
  // 面の点は合えば 12 の二値 (`viewScore`)。合った面のうち、問いの語を多く持つ面を選ぶ (同じ数なら先の面)。
  let view: ScreenView | null = null;
  let best = 0;
  let bestCoverage = 0;
  for (const v of entry.views) {
    const s = viewScore(q, core, v);
    if (s === 0) continue;
    const c = viewCoverage(q, words, v);
    if (view === null || c > bestCoverage) {
      best = s;
      bestCoverage = c;
      view = v;
    }
  }
  return { entry, view, item: view === null ? item : null, score: score + best };
}

/** 問いに合う画面を点の高い順に (下限に届かない物は落とす・同点は索引の順)。 */
export function findInApp(
  query: string,
  entries: readonly KnowledgeEntry[],
  limit: number,
  // 既定値は置かない —— 呼び手 2 つ (チャットの相談役・窓) はどちらも明示して渡す。
  // 空の一覧を既定にすると、そこへ何を入れても点が変わらない等価の変異体が残った (2026-12-09 実測)。
  preferred: readonly ServiceId[],
): KnowledgeHit[] {
  return entries
    .map((e) => scoreEntry(query, e))
    .filter((h) => h.score >= MIN_KNOWLEDGE_SCORE)
    .map((h) => (preferred.includes(h.entry.id) ? { ...h, score: h.score + PERSONAL_BONUS } : h))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** 行き方の文 (メニューの区分 → 画面 → 面のボタンか、画面の中の物)。 */
export function wayTo(hit: KnowledgeHit): string {
  const steps = [`メニューの「${hit.entry.areaLabel}」`, `「${hit.entry.label}」`];
  if (hit.view !== null) steps.push(`画面の上のボタン「${hit.view.label}」`);
  else if (hit.item !== null) steps.push(`画面の中の「${hit.item}」`);
  return steps.join(' → ');
}

/** 案内の文。面が合ったときは、その面がどの画面の中に在るかを先に言う。 */
export function whereAnswer(hit: KnowledgeHit): string {
  const inner = hit.view?.label ?? hit.item;
  const head = inner !== null
    ? `「${inner}」は「${hit.entry.label}」の画面の中にあります。`
    : `「${hit.entry.label}」の画面です。`;
  return `🧭 ${head}\n行き方: ${wayTo(hit)}\nいまその画面を開きます。`;
}

/**
 * AI (オラマ / グロック) へ自由質問を渡すときに添える参考 (2026-12-08)。索引で 1 つに決められなかった問いでも、
 * 関係しそうな画面と行き方を添えれば、AI が画面の場所を作り話で答えずに済む。添えるのはアプリ自身の画面の名前と
 * 行き方だけで、利用者の記録は 1 つも入らない。合う画面が無ければ何も添えない。
 */
export function knowledgeHintForLlm(hits: readonly KnowledgeHit[]): string {
  if (hits.length === 0) return '';
  const lines = hits.map((h) => `「${h.view?.label ?? h.item ?? h.entry.label}」: ${wayTo(h)}`);
  return `\n\n(参考: このアプリで関係しそうな画面 —— ${lines.join(' / ')})`;
}
