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
 * 純関数で、IO は持たない (読み取りと確認は `ChatbotWidget` がする)。
 */
import { parseDataQuestion, type DataQuestion } from './chatData';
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
