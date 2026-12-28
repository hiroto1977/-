/**
 * パーソナルエージェントの**複数の手順** (2026-12-20 · 段 4 · 利用者の答え「進めて」——
 * 「次は段 4「数字を調べて、確認してから送る」を作りますか？」への)。
 *
 * AI コンシェルジュに「今月の売上を Slack の #general に送って」と話しかけると、
 * ① 端末の記録から数字を調べ (読むだけ —— 続けて行う)、② その答えを送る文にし、
 * ③ **送る前に**今ある確認の窓 (送る欄と値を並べる・`voiceWritePreview`) で見せ、「実行」を押したときだけ送る。
 *
 * - **外へ送る手順は 1 つずつ確認を取る**。ここは意図を組むだけで、送るのは確認の窓の「実行」(既存の `runIntent`)。
 *   送る文の天井と必須欄の判定も既存の関門 (`voiceWriteRefusal`) が掛ける。
 * - **送り先は引用の外の `#channel` を 1 つだけ**。2 つ以上なら読まない (どれへ送るか決めない)。
 *   引用 (「…」) が在る発話は、利用者が送る文を自分で書いた形なので、今までの経路 (その文を送る) に任せる。
 * - 数字の問いの読み方は `chatData.ts` の 1 つ (写さない)。
 *
 * 「今月の売上を name@example.com 宛のメールの下書きにして」なら、同じ答えを Gmail の**下書き**にする (2026-12-22)。
 * メールは送らない。用事の下書き (`agentBriefingSend.ts`) も、宛先の読み方と意図の組み方はここの 1 つを通る。
 *
 * 純関数で、IO は持たない (読み取りと確認は `ChatbotWidget` がする)。
 */
import { isPlainDataPhrase, parseDataQuestion, type DataAnswer, type DataQuestion, type DataTopic } from './chatData';
import { channelTokens, quotedSpan, type VoiceIntent } from './voiceCommand';

/** 返事に付ける札。 */
export const AGENT_CHAIN_LABEL = 'パーソナルエージェント · 調べて送る (送る前に確認)';

/** 「(を) (まとめて) (Slack の) #channel に送って」の結び。 */
const SEND_TAIL =
  /(?:を|は)?\s*(?:まとめて|調べて)?\s*(?:slack|スラック)?\s*(?:の)?\s*[#＃][\p{L}\p{N}_-]+\s*(?:チャンネル)?\s*(?:に|へ)\s*(?:送って|送信して|投稿して|流して)(?:ください|下さい)?\s*[。.！!]*\s*$/iu;

/** 読み取った「調べて送る」。 */
export interface DataSendCommand {
  readonly question: DataQuestion;
  /** 送り先のチャンネル (`#` つき)。 */
  readonly channel: string;
}

/** 「〜を #channel に送って」の、結びより前 (送ると言われた物) と送り先。 */
export interface SendPhrase {
  readonly head: string;
  /** 送り先のチャンネル (`#` つき)。 */
  readonly channel: string;
}

/**
 * 「〜を #channel に送って」を読む。引用が在る・送り先が 1 つに決まらないなら `null` (今までの経路へ渡す)。
 * 数字を送る形 (下) と、用事を送る形 (`agentBriefingSend.ts`) が同じこの 1 つを通る。
 */
export function parseSendPhrase(raw: string): SendPhrase | null {
  const tail = SEND_TAIL.exec(raw);
  if (tail === null) return null;
  if (quotedSpan(raw) !== null) return null;
  const channels = channelTokens(raw);
  if (channels.length !== 1) return null;
  // 結びより前だけを読む (送り先の名前 —— 「#売上」ほか —— を話題に数えない)。
  return { head: raw.slice(0, tail.index), channel: channels[0]! };
}

/**
 * 「(数字の問い) を #channel に送って」を読む。そうでなければ `null` (今までの経路へ渡す)。
 * 数字の問いは、結びを外した残りを `parseDataQuestion` に問いとして渡して読む
 * (「売上」だけでも「最後の月の売上は？」と読む —— 送ると言われた物を調べる)。前後の空白は問いの読み方に効かない。
 */
export function parseDataSendCommand(raw: string): DataSendCommand | null {
  const phrase = parseSendPhrase(raw);
  if (phrase === null) return null;
  const question = parseDataQuestion(`${phrase.head}？`);
  return question === null ? null : { question, channel: phrase.channel };
}

/** 送る意図 (確認の窓へ渡す)。本文は調べた答えそのもの。 */
export function dataSendIntent(cmd: Pick<DataSendCommand, 'channel'>, answerText: string): VoiceIntent {
  // 確信度は 1 —— 言い回しは結びの形で読み、送り先は 1 つだけのときにしか組まない (推測で埋めない)。
  return { kind: 'action', serviceId: 'slack', action: 'send-message', params: { channel: cmd.channel, text: answerText }, confidence: 1 };
}

/** 調べた答えに添える、送る前の案内。 */
export function dataSendLeadText(answerText: string, channel: string): string {
  return `${answerText}\n\n📤 この内容を Slack の ${channel} に送ります。下の確認で送る中身を見て、「実行」を押したときだけ送ります。`;
}

/** 数字を答えられなかったとき、お断りの文を外の人へ送らない (その文に、送らない理由を添えて利用者にだけ見せる)。 */
export function dataNotSentText(answer: Pick<DataAnswer, 'text'>): string {
  return `${answer.text}\n\n送る数字が無いので、送る文は作っていません。`;
}

// --- メールの下書き ----------------------------------------------------------

/** 発話の中のメールアドレス (英数字の並びだけ。日本語の字が続いても巻き込まない)。 */
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gu;

/** アドレスと空白を除いた残り —— 「(宛に) 今日の用事を (宛の) メールの下書きにして」。 */
const DRAFT_PHRASE =
  /^(?:宛て?|あて)?(?:に|へ|の)?(.+?)[をはの](?:まとめて)?[と、,]*(?:宛て?|あて)?(?:に|へ|の)?(?:gmail|ジーメール|メール)(?:の)?(?:下書き)?(?:に|を|で|として)?[と、,]*(?:宛て?|あて)?(?:に|へ)?(?:して|作って|作成して|送って|送信して|書いて)(?:ください|下さい)?[。.!]*$/iu;

/** 読み取った「〜を (アドレス) 宛のメールの下書きにして」。 */
export interface DraftPhrase {
  /** 下書きにすると言われた物 (空白なし)。 */
  readonly head: string;
  /** 宛先。発話に書かれたアドレスが 1 つのときだけ (無い・2 つ以上なら `null` —— どれへ送るか決めない)。 */
  readonly to: string | null;
  /** 発話に書かれていたアドレスの数。 */
  readonly found: number;
}

/** 「〜を (アドレス) 宛のメールの下書きにして」を読む。そうでなければ `null`。 */
export function parseDraftPhrase(raw: string): DraftPhrase | null {
  // 全角の英数字と「＠」「！」を半角へ (スマホの日本語入力でよく混ざる)。
  const text = raw.normalize('NFKC');
  const addresses = text.match(ADDRESS) ?? [];
  const phrase = DRAFT_PHRASE.exec(text.replace(ADDRESS, '').replace(/\s/gu, ''));
  if (phrase === null) return null;
  return { head: phrase[1]!, to: addresses.length === 1 ? addresses[0]! : null, found: addresses.length };
}

/** 宛先が 1 つに決まらないときの案内。`what` は例に出す物の名前。 */
export function draftAddressRefusal(found: number, what: string): string {
  return `宛先のメールアドレスを 1 つだけ書いてください (${found === 0 ? '見つかりませんでした' : `${found} つ書かれています`})。例: ${what}を name@example.com 宛のメールの下書きにして`;
}

/** 下書きを作る意図 (確認の窓へ渡す)。 */
export function mailDraftIntent(to: string, subject: string, body: string): VoiceIntent {
  return { kind: 'action', serviceId: 'gmail', action: 'create-draft', params: { to, subject, body }, confidence: 1 };
}

/** 下書きを作る前の案内。 */
export function mailDraftLeadText(body: string, to: string): string {
  return `${body}\n\n✉️ この内容で ${to} 宛のメールの下書きを Gmail に作ります (メールは送りません)。下の確認で中身を見て、「実行」を押したときだけ作ります。送るときは、Gmail で下書きを開いて自分で送ってください。`;
}

// --- Notion のページ ----------------------------------------------------------

/** 発話の中のリンク (半角の字の並びだけ。日本語の字が続いても巻き込まない)。 */
const LINK = /https?:\/\/[!-~]+/giu;
/** Notion のページの ID (32 桁の 16 進。ハイフン入りの形も)。前後に 16 進の字が続く並びは数えない。 */
const PAGE_ID = /(?<![0-9a-f])[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}(?![0-9a-f])/giu;

/** リンクと空白を除いた残り —— 「今日の用事を (の下に) Notion のページにして」。 */
const PAGE_PHRASE =
  /^(?:(?:の(?:下|中))?(?:に|へ))?(.+?)[をはの](?:まとめて)?[と、,]*(?:(?:の(?:下|中))?(?:に|へ))?(?:notion|ノーション)(?:の)?(?:ページ)?(?:に|へ|を|で|として)?[と、,]*(?:して|作って|作成して|送って|送信して|書いて|追加して|保存して|入れて)(?:ください|下さい)?[。.!]*$/iu;

/** 読み取った「〜を Notion のページにして (親のページのリンク)」。 */
export interface PagePhrase {
  /** ページにすると言われた物 (空白なし)。 */
  readonly head: string;
  /** 親のページの ID。発話に書かれた ID が 1 つのときだけ (無い・2 つ以上なら `null` —— どこへ作るか決めない)。 */
  readonly parent: string | null;
  /** 発話に書かれていた ID の数。 */
  readonly found: number;
}

/** 「〜を Notion のページにして (親のページのリンク)」を読む。そうでなければ `null`。引用が在る発話は読まない。 */
export function parsePagePhrase(raw: string): PagePhrase | null {
  const text = raw.normalize('NFKC');
  if (quotedSpan(text) !== null) return null;
  const ids = text.match(PAGE_ID) ?? [];
  const phrase = PAGE_PHRASE.exec(text.replace(LINK, '').replace(PAGE_ID, '').replace(/\s/gu, ''));
  if (phrase === null) return null;
  return { head: phrase[1]!, parent: ids.length === 1 ? ids[0]!.toLowerCase() : null, found: ids.length };
}

/** 親のページが 1 つに決まらないときの案内。`what` は例に出す物の名前。 */
export function pageParentRefusal(found: number, what: string): string {
  return `親にする Notion のページのリンクを 1 つだけ貼ってください (${found === 0 ? '見つかりませんでした' : `ページの ID が ${found} つ書かれています`})。例: ${what}を Notion のページにして (ここに、親にするページのリンク)`;
}

/** ページを作る意図 (確認の窓へ渡す)。 */
export function notionPageIntent(parentPageId: string, title: string, body: string): VoiceIntent {
  return { kind: 'action', serviceId: 'notion', action: 'create-page', params: { parentPageId, title, body }, confidence: 1 };
}

/** ページを作る前の案内。 */
export function notionPageLeadText(body: string): string {
  return `${body}\n\n📄 この内容で Notion のページを作ります (親のページは、インテグレーションに共有済みの物にしてください)。下の確認で中身を見て、「実行」を押したときだけ作ります。`;
}

/** 数字の答えを Notion のページにする頼み。 */
export type DataPageCommand = { readonly question: DataQuestion; readonly parent: string } | { readonly refusal: string };

/** 「(数字の名前) を Notion のページにして (親のページのリンク)」を読む。別の用件が混ざる形は読まない。 */
export function parseDataPageCommand(raw: string): DataPageCommand | null {
  const phrase = parsePagePhrase(raw);
  if (phrase === null || !isPlainDataPhrase(phrase.head)) return null;
  const question = parseDataQuestion(`${phrase.head}？`);
  if (question === null) return null;
  return phrase.parent === null ? { refusal: pageParentRefusal(phrase.found, phrase.head) } : { question, parent: phrase.parent };
}

/** 数字の答えをページにする意図。 */
export function dataPageIntent(cmd: { readonly question: DataQuestion; readonly parent: string }, body: string, today: string): VoiceIntent {
  return notionPageIntent(cmd.parent, `${DATA_SUBJECT[cmd.question.topic]} (${today})`, body);
}

/** 数字の答えをメールの下書きにする頼み。 */
export type DataDraftCommand = { readonly question: DataQuestion; readonly to: string } | { readonly refusal: string };

/** 下書きの件名 (この後ろに日付が付く)。 */
const DATA_SUBJECT: Readonly<Record<DataTopic, string>> = { sales: '売上', profit: '営業利益', cash: '手元の現預金', members: 'チームの人数' };

/** 「(数字の名前) を (アドレス) 宛のメールの下書きにして」を読む。別の用件が混ざる形は読まない。 */
export function parseDataDraftCommand(raw: string): DataDraftCommand | null {
  const phrase = parseDraftPhrase(raw);
  if (phrase === null || !isPlainDataPhrase(phrase.head)) return null;
  const question = parseDataQuestion(`${phrase.head}？`);
  if (question === null) return null;
  return phrase.to === null ? { refusal: draftAddressRefusal(phrase.found, phrase.head) } : { question, to: phrase.to };
}

/** 数字の答えを下書きにする意図。 */
export function dataDraftIntent(cmd: { readonly question: DataQuestion; readonly to: string }, body: string, today: string): VoiceIntent {
  return mailDraftIntent(cmd.to, `${DATA_SUBJECT[cmd.question.topic]} (${today})`, body);
}
