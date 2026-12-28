/**
 * パーソナルエージェントの**用事を送る** (2026-12-22 · 段 4 の続き · 利用者の答え「終わったらマージして進めて」——
 * 「次は、期限や今やることを Slack へ送る機能に進めますか？」への)。
 *
 * AI コンシェルジュに「今日の用事を #general に送って」「期限を…」「今やることを…」と話しかけると、
 * 「おはよう」と同じ読み (`agentBriefing.ts`) から送る文を組み、**送る前に**今ある確認の窓で見せる。
 * 送るのは「実行」を押したときだけ (`agentChain.ts` と同じ道)。
 *
 * 「今日の用事を a@example.com 宛のメールの下書きにして」なら、同じ文を Gmail の**下書き**にする (2026-12-22)。
 * メールは送らない —— 「メールで送って」と言われても作るのは下書きまでで、返事でそう言う。
 *
 * 端末の外の人が読む文なので、「おはよう」より狭い:
 * - **覚えていることは送らない** (件数も日付も)。端末の中だけに置く約束の物である。
 * - **ゴールコーチのタスクは送らない** (2026-12-23)。自分の目標は端末の中だけの物で、送る側が読む欄 (`BriefingSendInput`) に入れていない。
 * - **守りの用事は送らない** (`SECURITY_ACTION_IDS`)。「暗号化した控えが無い」のような弱い所を人の集まる場所へ流さない。
 * - 送るのは題だけ。理由の文 (`why`) は相談の題や相手の名前を含むことがあるので載せない。
 * - 読めなかった物が在れば、**一部だけを全部のように送らず**断る。
 *
 * 純関数で、IO は持たない (読み取りと確認は `ChatbotWidget` がする)。
 */
import { MAX_BRIEFING_DEADLINES, briefingActions, briefingDeadlineLine, dueDeadlines, type BriefingInput } from './agentBriefing';
import { draftAddressRefusal, mailDraftIntent, notionPageIntent, pageParentRefusal, parseDraftPhrase, parsePagePhrase, parseSendPhrase } from './agentChain';
import { NEXT_ACTION_LEVEL_LABEL } from './nextActions';
import type { VoiceIntent } from './voiceCommand';

/** 送る物 (期限だけ・今やることだけ・両方)。 */
export type BriefingSendTopic = 'deadlines' | 'actions' | 'both';

export interface BriefingSendCommand {
  readonly topic: BriefingSendTopic;
  readonly channel: string;
}

const TOPICS: readonly (readonly [BriefingSendTopic, RegExp])[] = [
  ['deadlines', /^(?:近い|今月の)?(?:期限|締切|締め切り)(?:の一覧)?$/u],
  ['actions', /^(?:今|今日)やること(?:の一覧)?$/u],
  ['both', /^今日の用事(?:の一覧)?$/u],
];

/** 話題の言い回し (空白なし) が、どの用事か。 */
function topicOf(head: string): BriefingSendTopic | null {
  return TOPICS.find(([, re]) => re.test(head))?.[0] ?? null;
}

/** 「(期限 / 今やること / 今日の用事) を #channel に送って」を読む。そうでなければ `null`。 */
export function parseBriefingSendCommand(raw: string): BriefingSendCommand | null {
  const phrase = parseSendPhrase(raw);
  if (phrase === null) return null;
  const topic = topicOf(phrase.head.replace(/\s/gu, ''));
  return topic === null ? null : { topic, channel: phrase.channel };
}

/** 用事をメールの下書きにする頼み。`refusal` は、用事の頼みだと読めたが宛先が 1 つに決まらないときの案内。 */
export type BriefingDraftCommand = { readonly topic: BriefingSendTopic; readonly to: string } | { readonly refusal: string };

/**
 * 「(期限 / 今やること / 今日の用事) を (アドレス) 宛のメールの下書きにして」を読む。そうでなければ `null`。
 * 宛先は**この発話に書かれた 1 つだけ** —— 無い・2 つ以上なら、推測せずに言い方を案内する。
 * 引用 (「…」) の在る発話は、話題の言い回しに字の並びごと一致しないので拾わない。
 */
export function parseBriefingDraftCommand(raw: string): BriefingDraftCommand | null {
  const phrase = parseDraftPhrase(raw);
  if (phrase === null) return null;
  const topic = topicOf(phrase.head);
  if (topic === null) return null;
  return phrase.to === null ? { refusal: draftAddressRefusal(phrase.found, BRIEFING_SUBJECT[topic]) } : { topic, to: phrase.to };
}

/** 下書きの件名 (この後ろに日付が付く)。 */
const BRIEFING_SUBJECT: Readonly<Record<BriefingSendTopic, string>> = { deadlines: '期限', actions: '今やること', both: '今日の用事' };

/** 下書きを作る意図 (確認の窓へ渡す)。 */
export function briefingDraftIntent(cmd: { readonly topic: BriefingSendTopic; readonly to: string }, body: string, today: string): VoiceIntent {
  return mailDraftIntent(cmd.to, `${BRIEFING_SUBJECT[cmd.topic]} (${today})`, body);
}

/** 用事を Notion のページにする頼み。`refusal` は、用事の頼みだと読めたが親のページが 1 つに決まらないときの案内。 */
export type BriefingPageCommand = { readonly topic: BriefingSendTopic; readonly parent: string } | { readonly refusal: string };

/**
 * 「(期限 / 今やること / 今日の用事) を Notion のページにして (親のページのリンク)」を読む。そうでなければ `null`。
 * 親のページは**この発話に書かれた 1 つだけ** —— 無い・2 つ以上なら、推測せずに言い方を案内する。
 */
export function parseBriefingPageCommand(raw: string): BriefingPageCommand | null {
  const phrase = parsePagePhrase(raw);
  if (phrase === null) return null;
  const topic = topicOf(phrase.head);
  if (topic === null) return null;
  return phrase.parent === null ? { refusal: pageParentRefusal(phrase.found, BRIEFING_SUBJECT[topic]) } : { topic, parent: phrase.parent };
}

/** ページを作る意図 (確認の窓へ渡す)。 */
export function briefingPageIntent(cmd: { readonly topic: BriefingSendTopic; readonly parent: string }, body: string, today: string): VoiceIntent {
  return notionPageIntent(cmd.parent, `${BRIEFING_SUBJECT[cmd.topic]} (${today})`, body);
}

/** 端末の守りについての用事 (人の集まる場所へは送らない)。 */
export const SECURITY_ACTION_IDS: readonly string[] = ['security-critical', 'backup'];

/** 組んだ送る文 (`note` は送る文には入れず、利用者にだけ見せる)、または送らない理由。 */
export type BriefingSendBody = { readonly text: string; readonly note: string } | { readonly refusal: string };

/** 送る文を組むのに読む物 (「おはよう」と同じ読みの一部)。 */
export type BriefingSendInput = Pick<BriefingInput, 'deadlines' | 'calendarChosen' | 'calendarNote' | 'nextActions'>;

/** 送る文を組む。 */
export function briefingSendBody(topic: BriefingSendTopic, input: BriefingSendInput, today: string): BriefingSendBody {
  if (input.calendarNote !== null) {
    return { refusal: `期限の設定を読めませんでした (${input.calendarNote})。欠けたまま送らないよう、送る文は作っていません。` };
  }
  if (input.nextActions === null) {
    return { refusal: '記録を読めませんでした。欠けたまま送らないよう、送る文は作っていません。保管庫がロックされていないか確かめて、もう一度話しかけてください。' };
  }
  if (topic === 'deadlines' && !input.calendarChosen) {
    return { refusal: '期限はまだ数えていません —— 「経営サマリー」の画面の「期限のカレンダー」で法人か個人事業かを選ぶと、送れるようになります。' };
  }
  const due = topic === 'actions' ? [] : dueDeadlines(input.deadlines);
  const wanted = topic === 'deadlines' ? [] : topic === 'both' ? briefingActions(input.nextActions) : input.nextActions.actions;
  const actions = wanted.filter((a) => !SECURITY_ACTION_IDS.includes(a.id));
  if (due.length === 0 && actions.length === 0) {
    // 「今日の用事」は、画面の返事がゴールコーチのタスクも並べる。送らないことを、ここでも言う。
    return { refusal: `送る用事が見つかりませんでした (${topic === 'both' ? '守りの用事とゴールコーチのタスク' : '守りの用事'}は送りません)。` };
  }
  const lines: string[] = [];
  if (due.length > 0) {
    lines.push(`近い期限 (${today} 時点):`, ...due.slice(0, MAX_BRIEFING_DEADLINES).map(briefingDeadlineLine));
    if (due.length > MAX_BRIEFING_DEADLINES) lines.push(`ほか ${due.length - MAX_BRIEFING_DEADLINES} 件`);
  }
  if (actions.length > 0) {
    lines.push(`今やること (${today} 時点):`, ...actions.map((a) => `・[${NEXT_ACTION_LEVEL_LABEL[a.level]}] ${a.title}`));
  }
  const notes: string[] = [];
  if (topic === 'both' && !input.calendarChosen) notes.push('期限はまだ数えていないので入っていません。');
  if (topic !== 'deadlines') {
    notes.push(topic === 'both' ? '守りの用事・覚えていること・ゴールコーチのタスクは、送る文に入れていません。' : '守りの用事と覚えていることは、送る文に入れていません。');
    // 一覧は上から決まった数で切ってある。切った分は題が分からないので、入っていないことだけを言う。
    if (input.nextActions.hidden > 0) notes.push(`一覧に出ていない用事がほかに ${input.nextActions.hidden} 件あり、それも入っていません。`);
  }
  return { text: lines.join('\n'), note: notes.join('') };
}
