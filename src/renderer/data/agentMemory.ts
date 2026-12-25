/**
 * パーソナルエージェントの**記憶** (2026-12-20 · 利用者の依頼「出来る事を崩さずにパーソナル AI エージェントとして
 * 機能するような仕組みを構築して」)。
 *
 * AI コンシェルジュに「覚えて」「何を覚えてる？」「3 番を忘れて」と話しかけると、利用者のことを**この端末の中だけ**に
 * 覚え、聞かれたら答え、言われたら忘れる。既に在る能力 (画面の案内・操作・計算・数字の答え・ゴールコーチ・寄り添い) は
 * 1 つも変えない —— この口は「覚えて / 忘れて / 何を覚えてる」の言い回しのときだけ答え、それ以外は `null` を返して
 * 今までの経路へ渡す。
 *
 * 守り:
 * - **網へ出さない**。記憶は暗号化できる記録の保管層 (`agent-memory`) に置き、AI へ送る文にも混ぜない
 *   (送るかどうかは利用者が決めることなので、この手では送る道を作らない)。
 * - **秘密は覚えない**。パスワード・暗証番号・鍵の言葉、伏字 (`redactSecrets`) が反応する綴りは断る ——
 *   覚えた物は画面の一覧に素で出るので、秘密を置く場所にしない。
 * - **天井**。1 件 `MAX_AGENT_MEMORY_CHARS` 文字・全部で `MAX_AGENT_MEMORIES` 件。超えたら切らずに断る。
 * - **逃げ口**。「何を覚えてる？」で番号つきの一覧を出し、「N 番を忘れて」「全部忘れて」で消せる
 *   (全部のときは確認を挟む)。設定の「すべてのデータを削除」も記録の保管層ごと消す。
 *
 * 純関数で、IO は持たない (読み書きは `ChatbotWidget` が保管層へ渡す)。
 */
import { quotedSpan } from './voiceCommand';
import { redactSecrets } from '../../shared/redact';
import { countChars } from '../../shared/inputCeiling';
import { displayField } from '../../shared/apiResponse';

/** 記録の保管層の collection 名。 */
export const AGENT_MEMORY_COLLECTION = 'agent-memory';

/** 1 件の記憶の天井 (文字)。 */
export const MAX_AGENT_MEMORY_CHARS = 200;

/** 覚えておける件数の天井。 */
export const MAX_AGENT_MEMORIES = 200;

/** 保管する 1 件。 */
export interface AgentMemory extends Record<string, unknown> {
  /** 覚えた内容 (利用者の言葉のまま・前後の空白は落とす)。 */
  readonly text: string;
  /** 覚えた日 (YYYY-MM-DD · 端末の暦)。 */
  readonly savedAt: string;
}

/** 記憶の言い回しを読んだ結果。 */
export type MemoryCommand =
  | { readonly op: 'remember'; readonly text: string }
  | { readonly op: 'list' }
  | { readonly op: 'forget'; readonly index: number }
  | { readonly op: 'forget-all' }
  /** 「〜について覚えてる？」(段 3 · 覚えたことから探して答える)。 */
  | { readonly op: 'recall'; readonly topic: string }
  /** 言い回しは記憶の物だが、何をするかが読めない (「覚えて」だけ・番号の無い「忘れて」)。 */
  | { readonly op: 'unclear'; readonly hint: string };

/** 「覚えて」の言い回し (文末)。前の助詞 (を / と / って) ごと落として内容を残す。 */
const REMEMBER_TAIL =
  /\s*(?:を|と|って|っての|ということ|ってこと)?\s*(?:覚えて(?:おいて|といて|置いて)?|メモして|記憶して|覚えておいてね)(?:ください|下さい|ね|よ|ほしい|欲しい|おいて)?\s*[。．.！!]*\s*$/u;

/** 「覚えて:」「メモ:」の形 (先頭に置いて、後ろが内容)。 */
const REMEMBER_HEAD = /^\s*(?:覚えて(?:おいて)?|メモして|記憶して|メモ)\s*[:：]\s*/u;

/** 一覧を求める言い回し。 */
const LIST_PATTERNS: readonly RegExp[] = [
  /何を?(?:覚えて(?:い)?る|記憶して(?:い)?る)/u,
  /覚えて(?:い)?ること/u,
  /(?:記憶|メモ)を?(?:見せて|教えて)/u,
  /(?:記憶|メモ)の一覧/u,
  /私(?:について|のこと)(?:何を?)?(?:知って(?:い)?る|覚えて(?:い)?る)/u,
];

/** 「〜について覚えてる？」—— 手がかりの語は 1 つ目の組。 */
const RECALL =
  /^\s*(.+?)\s*(?:について|のこと|に関して|に関すること)(?:で|は)?\s*(?:何か|なにか)?\s*(?:覚えて(?:い)?る|記憶して(?:い)?る)(?:こと)?(?:は|が)?\s*(?:ある|あります)?\s*(?:か)?\s*[？?。]*\s*$/u;

/** 自分を指す語 (「私について覚えてる？」「自分のこと覚えてる？」は全部の一覧を出す)。 */
const SELF_TOPIC = /^(?:私|わたし|僕|ぼく|俺|おれ|自分)$/u;

/** 探す手がかりの語の天井 (文字)。 */
export const MAX_RECALL_TOPIC_CHARS = 40;

/** 番号を指して忘れる。 */
const FORGET_ONE = /(\d{1,4})\s*(?:番|番目|つ目|個目)?\s*(?:を|の記憶を|のメモを)?\s*(?:忘れて|消して|削除して)(?:ください|下さい|ね)?\s*[。！!]*\s*$/u;

/** 全部忘れる。 */
const FORGET_ALL = /(?:全部|すべて|全て|みんな)(?:の記憶|のメモ)?\s*(?:を)?\s*(?:忘れて|消して|削除して)/u;

/** 全部忘れる確認への「はい、全部忘れて」。「全部消していいの？」「全部消してほしくない」は違う。 */
const FORGET_ALL_YES = /^[「\s]*(?:(?:はい|うん|ok|お願いします)[、,。\s]*)?(?:全部|すべて|全て|みんな)(?:の記憶|のメモ)?\s*を?\s*(?:忘れて|消して|削除して)(?:ください|下さい|いい(?:です)?よ?|ね|よ)?[\s。！!」]*$/iu;
export const confirmsForgetAll = (text: string): boolean => FORGET_ALL_YES.test(text);

/** 全体が、覚えたことの一覧の頼みか (「何を覚えてる？」「覚えていることを教えて」)。 */
const LIST_ONLY = /^[「\s]*(?:私(?:の|について|のこと)?)?(?:(?:何|なに)を?(?:覚えて|記憶して|知って)い?(?:る|ます)|今?覚えてい?ること|(?:記憶|メモ)(?:の一覧)?)[をは]?(?:見せて|教えて|出して)?(?:ください)?[\sかの?？。！!」]*$/u;
/** ゴールコーチの聞き取り中は、発話の全体が記憶の頼みのときだけ記憶の話 (「嫌なことを全部忘れて過ごしたい」「顔と名前を覚えていること」は、コーチの問いの答え)。 */
export const isWholeMemoryAsk = (text: string, c: MemoryCommand): boolean => (c.op === 'forget-all' ? confirmsForgetAll(text) : c.op !== 'list' || LIST_ONLY.test(text));

/** ゴールコーチの計画の話の言葉。 */
const PLAN_TALK = /計画|目標|タスク|コーチ|予定|やること|答え|スケジュール|プラン|ゴール/u;
/** 覚えたことの話と、言い切っている言葉 —— 頼みが「忘れて」か、番号のすぐ隣に「記憶」「メモ」「覚えたこと」(「忘れてた、4番を消して」「メモしたから4番を消して」は、わけ)。 */
const MEMORY_TALK = /忘れて(?:ください|下さい|ね)?[\s。！!]*$|(?:記憶|メモ|覚え(?:た|てい?る)(?:こと|物))(?:の|から)?\s*\d|\d\s*(?:番目?|つ目|個目)?の(?:記憶|メモ)/u;

/** 「忘れて」で終わる (番号が無い) —— 何を忘れるかを尋ねる。 */
const FORGET_BARE = /(?:記憶|メモ|覚えたこと)?(?:を)?\s*(?:忘れて|消して)(?:ください|下さい|ね)?\s*[。！!]*\s*$/u;

/** 全角の数字を半角へ。 */
function halfWidthDigits(s: string): string {
  return s.replace(/[０-９]/gu, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
}

/**
 * 話しかけた文を記憶の言い回しとして読む。記憶の言い回しでなければ `null` (今までの経路へ渡す)。
 * `planned` は、ゴールコーチの計画が在るか —— 在る間の「4 番を消して」「計画を全部消して」は計画の話かもしれないので、記憶を消さずに
 * コーチへ渡す (コーチが「覚えたことを消すなら「4 番を忘れて」」と答える)。`listed` は、覚えたことの番号つきの一覧を見せた直後か —— 計画の語が
 * 無い番号は、一覧の番号。
 */
export function parseMemoryCommand(raw: string, planned = false, listed = false): MemoryCommand | null {
  // 前後の空白は見ない (どの言い回しも前後の空白を許す形で書いてある)。空の文はどの言い回しにも当たらず null になる。
  const text = halfWidthDigits(raw);

  const plan = PLAN_TALK.test(text);
  if (FORGET_ALL.test(text) && !(planned && plan)) return { op: 'forget-all' };
  // 「#4 を消して」は、いつでも計画の番号の話。
  const one = /[#＃♯]/u.test(text) || (planned && (plan || !(listed || MEMORY_TALK.test(text)))) ? null : FORGET_ONE.exec(text);
  if (one !== null) {
    const index = Number(one[1]);
    return { op: 'forget', index };
  }

  const recall = RECALL.exec(text);
  if (recall !== null) {
    // 前後の空白は式の `\s*` が組の外へ出すので、組は前後の空白を持たない。
    const topic = recall[1]!;
    if (SELF_TOPIC.test(topic)) return { op: 'list' };
    if (countChars(topic) <= MAX_RECALL_TOPIC_CHARS) return { op: 'recall', topic };
  }

  for (const p of LIST_PATTERNS) {
    if (p.test(text)) return { op: 'list' };
  }

  const head = REMEMBER_HEAD.exec(text);
  if (head !== null) {
    const rest = text.slice(head[0].length).trim();
    return rest === '' ? { op: 'unclear', hint: rememberHint() } : { op: 'remember', text: rest };
  }
  if (REMEMBER_TAIL.test(text)) {
    const quoted = quotedSpan(text);
    const body = quoted ?? text.replace(REMEMBER_TAIL, '').trim();
    return body === '' ? { op: 'unclear', hint: rememberHint() } : { op: 'remember', text: body };
  }

  // 「〜を忘れて」で番号が無い。記憶の話であると読める形 (記憶 / メモ / 覚えたこと) のときだけ答える ——
  // 「傘を忘れて困った」のような普通の文は今までの経路へ渡す (計画が在る間の「メモしたから4番を消して」も、コーチへ)。
  if (/(?:記憶|メモ|覚えたこと)/u.test(text) && FORGET_BARE.test(text) && !(planned && /\d/u.test(text))) {
    return { op: 'unclear', hint: '忘れる記憶の番号を教えてください (例:「2 番を忘れて」)。「何を覚えてる？」で番号つきの一覧を出します。' };
  }
  return null;
}

function rememberHint(): string {
  return '何を覚えますか？ 例:「「朝は 9 時から作業する」と覚えて」「覚えて: 取引先 A社の締めは 20 日」';
}

/** 秘密を思わせる言葉 (覚えると画面の一覧に素で出るので断る)。 */
const SECRET_WORDS = /(?:パスワード|パスコード|暗証番号|合言葉|秘密の?鍵|秘密鍵|API\s*キー|アクセストークン|トークン|復旧(?:の)?(?:24\s*語|語)|マスターパスワード|クレジットカード(?:番号)?|カード番号|セキュリティコード)/iu;

/**
 * 覚えてよいか。よければ `null`、断るなら理由の文。
 */
export function memoryRefusal(text: string, storedCount: number): string | null {
  const t = text.trim();
  if (t === '') return '覚える内容が空です。';
  if (countChars(t) > MAX_AGENT_MEMORY_CHARS) {
    return `1 件は ${MAX_AGENT_MEMORY_CHARS} 文字までです (いまは ${countChars(t)} 文字)。短くして、もう一度話しかけてください。`;
  }
  if (SECRET_WORDS.test(t) || redactSecrets(t) !== t) {
    return 'パスワード・暗証番号・鍵のような秘密は覚えません (覚えた物は一覧にそのまま出るため)。秘密は設定の「API キーとトークン」や保管庫に置いてください。';
  }
  if (storedCount >= MAX_AGENT_MEMORIES) {
    return `覚えておけるのは ${MAX_AGENT_MEMORIES} 件までです。「何を覚えてる？」で一覧を出し、要らない物を「N 番を忘れて」と話しかけて消してから、もう一度話しかけてください。`;
  }
  return null;
}

/** 書き手 —— 保管する 1 件を組む。 */
export function agentMemoryRecord(text: string, today: string): AgentMemory {
  return { text: text.trim(), savedAt: today };
}

/** 保管層から読んだ 1 件を、表示に使える形へ (読めない行は理由つきで残す —— 消せるように)。 */
export function memoryLine(data: Record<string, unknown>): string {
  // 天井は書き手と同じ数 (長すぎる行は畳んで `…` で言う)・見えない字は逃がす (`displayField`)。
  const shown = displayField(typeof data.text === 'string' ? data.text.trim() : '', MAX_AGENT_MEMORY_CHARS);
  const text = shown === '' ? '(内容が読めません)' : shown;
  const at = displayField(data.savedAt, 10);
  return at === '' ? text : `${text} (${at})`;
}

/** 一覧の文 (番号は 1 から・覚えた順)。 */
export function formatMemoryList(rows: readonly Record<string, unknown>[]): string {
  if (rows.length === 0) {
    return '🧠 まだ何も覚えていません。「「〜」と覚えて」と話しかけると、この端末の中だけに覚えます。';
  }
  const lines = rows.map((r, i) => `${i + 1}. ${memoryLine(r)}`);
  return [
    `🧠 覚えていること (${rows.length} 件 · この端末の中だけ):`,
    ...lines,
    '',
    '消すときは「N 番を忘れて」、全部なら「全部忘れて」と話しかけてください。',
  ].join('\n');
}

/** 覚えたときの返事。 */
export function rememberedText(text: string): string {
  return `🧠 覚えました:「${text.trim()}」\nこの端末の中だけに置き、AI へは送りません。「何を覚えてる？」で一覧を出せます。`;
}

/** 番号を指して忘れるときの断り (範囲外)。範囲内なら `null`。 */
export function forgetIndexRefusal(index: number, count: number): string | null {
  if (count === 0) return '🧠 まだ何も覚えていません。';
  if (!Number.isInteger(index) || index < 1 || index > count) {
    return `🧠 ${index} 番の記憶はありません (いま覚えているのは 1〜${count} 番)。「何を覚えてる？」で一覧を出せます。`;
  }
  return null;
}

/** 保管層の行 (id と書いた時刻つき)。 */
export interface StoredMemoryRow {
  readonly id: string;
  readonly createdAt: number;
  readonly data: Record<string, unknown>;
}

/**
 * 一覧の並び —— **覚えた順** (古い物が 1 番)。保管層の `list()` は新しい順で返すので、番号と行が
 * 食い違わないよう、一覧と「N 番を忘れて」は必ずこの 1 つの並びを通す。同じ時刻なら id で決める。
 */
export function orderMemories<T extends StoredMemoryRow>(rows: readonly T[]): readonly T[] {
  // id は保管層が作る uuid (英小文字と数字) なので、localeCompare の順と符号単位の順は一致する。
  return [...rows].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** 返事に付ける担当の札。 */
export const AGENT_MEMORY_LABEL = 'パーソナルエージェント · 記憶 (この端末の中だけ)';

/** 全部忘れる前の確認。 */
export function forgetAllConfirmText(count: number): string {
  return count === 0
    ? '🧠 まだ何も覚えていません。'
    : `🧠 覚えていること ${count} 件をすべて忘れます。元に戻せません。よければ「はい、全部忘れて」と話しかけてください (ほかの言葉を話しかけると取りやめます)。`;
}

/** 1 件忘れたときの返事。 */
export function forgottenText(index: number, data: Record<string, unknown>): string {
  return `🧠 ${index} 番「${memoryLine(data)}」を忘れました。`;
}

/** 比べるための形 (全角と半角・大文字と小文字・空白を揃える)。 */
function recallKey(s: string): string {
  const folded = s.normalize('NFKC');
  // Stryker disable next-line MethodExpression: 大文字へ揃えても小文字へ揃えても答えは同じ (比べる両側をこの 1 つの関数で揃えるので等価)
  return folded.toLowerCase().replace(/\s/gu, '');
}

/**
 * 「〜について覚えてる？」の返事 —— 手がかりの語を含む記憶を、**一覧と同じ番号**で並べる (そのまま「N 番を忘れて」に使える)。
 * 比べるのは全角と半角・大文字と小文字・空白を揃えた形。AI へは送らない (この端末の中で探すだけ)。
 */
export function recallMemoriesText(topic: string, rows: readonly Record<string, unknown>[]): string {
  const key = recallKey(topic);
  const shownTopic = displayField(topic, MAX_RECALL_TOPIC_CHARS);
  const hits = rows
    .map((r, i) => ({ r, n: i + 1 }))
    .filter(({ r }) => typeof r.text === 'string' && recallKey(r.text).includes(key));
  if (hits.length === 0) {
    return `🧠 「${shownTopic}」について覚えていることはありません。「何を覚えてる？」で全部を見られます。`;
  }
  return [`🧠 「${shownTopic}」について覚えていること (${hits.length} 件 · この端末の中だけ):`, ...hits.map(({ r, n }) => `${n}. ${memoryLine(r)}`)].join('\n');
}
