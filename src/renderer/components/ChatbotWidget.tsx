/**
 * ChatbotWidget — AI オーケストレーション組織のコンシェルジュ。
 *
 * 描き方は 2 通り (2026-09-26): 画面右下の 🤖 ボタンから開く**浮いた窓** (既定) と、
 * 「すっきり」のデザインで広い画面のときに App が置く**列** (`docked` —— サイドバー | この列 | 画面 の 3 列)。
 * 中身 (会話・入力・確認) は 1 つで、違うのは外枠と開け閉めの口だけ。判断ロジックは
 * 純粋核 (`../data/chatbot.ts` / `../data/chatOrg.ts`) に全委譲し、本コンポーネントは
 * I/O の配線だけを担う:
 *   - 画面遷移   → `servicehub:navigate` CustomEvent (App.tsx が listen)
 *   - 操作の実行 → `window.serviceHub.invoke` (破壊的操作は確認ボタンを経由)
 *   - 要望の記録 → localStorage (`chatbot-requests`) + Markdown エクスポート
 *   - 自由質問   → `assistant/chat`（用途 concierge = LiteLLM の balanced。届かなければ Claude）
 *
 * 知識はすべて単一の真実源から導出する (SERVICES / orchestration registry /
 * 音声コマンドの能力テーブル) ため、将来のサービス・組織の拡張に自動連動する。
 */
import { escapeMarkdownInline } from '../../shared/escape';
import { navigateTo } from '../navigate';
import { newConversationWorkRunId, publishConversationWork } from '../data/conversationWork';
import { arrayOf, chatMessages, isRecord, storedLabel, type ChatFieldReaders } from '../data/persistedShape';
import { classifyActionResult } from '../data/actionOutcome';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SERVICES } from '../services';
import type { ServiceId } from '../../shared/serviceId';
import { APP_KNOWLEDGE } from '../appKnowledgeIndex';
import { findInApp, knowledgeHintForLlm } from '../data/appKnowledge';
import { useShell } from '../shellContext';
import { EMOTION_MARKERS, replyTo, type ChatReply } from '../data/chatbot';
import { besideTalk, coachAside, COACH_UNDO, coachSuggestions, coachTurn, dailyPlan, isSafeForCoach, personaOf, undoneTurn, type CoachState } from '../data/goalCoach';
import { clearCoachState, loadCoachState, saveCoachState } from '../data/coachStore';
import { localIsoDate } from '../../shared/localDate';
import { useParameters } from '../data/parameterOverrides';
import { employerOnlyRates, socialInsuranceRates } from '../../shared/parameters';
import { answerDataQuestion, parseDataQuestion, type DataSnapshot } from '../data/chatData';
import { readCollectionNow, readRecordsNow } from '../data/readCollectionNow';
import { getRecordStore } from '../data/store';
import { detectCrisis, detectHarmToOthers } from '../data/counseling';
import {
  AGENT_MEMORY_COLLECTION,
  AGENT_MEMORY_LABEL,
  agentMemoryRecord,
  confirmsForgetAll,
  isWholeMemoryAsk,
  forgetAllConfirmText,
  forgetIndexRefusal,
  forgottenText,
  formatMemoryList,
  memoryRefusal,
  orderMemories,
  parseMemoryCommand,
  recallMemoriesText,
  rememberedText,
  type MemoryCommand,
} from '../data/agentMemory';
import { AGENT_BRIEFING_LABEL, briefingCoachChips, briefingScreens, briefingText, isBriefingCommand } from '../data/agentBriefing';
import { readNextActionsNow } from '../data/nextActionSources';
import {
  AGENT_GUIDE_LABEL,
  guideDates,
  guideOpenedText,
  guideOpenPhrase,
  guideScreenFor,
  guideScreens,
  guideText,
  isGuideCommand,
  type GuideScreen,
} from '../data/agentGuide';
import { coachMemoryHint } from '../data/agentCoach';
import { briefingDraftIntent, briefingPageIntent, briefingSendBody, parseBriefingDraftCommand, parseBriefingPageCommand, parseBriefingSendCommand } from '../data/agentBriefingSend';
import {
  AGENT_CHAIN_LABEL,
  dataDraftIntent,
  dataNotSentText,
  dataPageIntent,
  dataSendIntent,
  dataSendLeadText,
  mailDraftLeadText,
  notionPageLeadText,
  parseDataDraftCommand,
  parseDataPageCommand,
  parseDataSendCommand,
} from '../data/agentChain';
import {
  MEMORY_DROPPED_NOTE,
  MEMORY_SHARE_NO,
  MEMORY_SHARE_YES,
  memoryShareQuestionText,
  relevantMemories,
  sharedPrompt,
} from '../data/agentMemoryShare';
import { upcomingDeadlines } from '../data/deadlineCalendar';
import { loadDeadlineSettings } from '../data/deadlineStore';
import { BALANCE_SHEET_COLLECTION } from '../data/balanceSheet';
import { MEMBERS_COLLECTION, type Member } from '../data/members';
import { SALES_COLLECTION, type SalesEntry } from '../data/sales';
import { KPI_ACTUALS_COLLECTION, type KpiActual } from '../data/kpiActuals';
import { buildOrgIndex, type RawOrg, type RawTeam } from '../data/chatOrg';
import { CAPABILITIES } from '../data/voiceCapabilities';
import { isExecutableIntent, type VoiceIntent } from '../data/voiceCommand';
import { org as registryOrg, teams as registryTeams } from '../../../orchestration/registry.json';
import { writeLocalJson, type LocalWriteResult } from '../data/localWrite';
import {
  MAX_VOICE_PREVIEW_CHARS,
  voiceWriteActionLabel,
  voiceWriteFieldName,
  voiceWritePreview,
  voiceWriteRefusal,
  voiceWriteRefusalMessage,
} from '../../shared/voiceWriteRequirements';
import { MAX_OLLAMA_PROMPT_CHARS } from '../../shared/ollama';
import {
  chatbotOllamaRecipient,
  localGatewayRefusalNote,
  remoteOllamaNotice,
} from '../data/chatbotOllama';
import {
  CONCIERGE_SYSTEM_PROMPT,
  GROK_LABEL,
  conciergeUsesGrok,
  grokEgressRecipients,
  grokRefusalNote,
} from '../data/chatbotGrok';
import { externalTextOnOneLine } from '../data/assistantMarkdown';
import { useBuildKind } from '../hooks/useBuildKind';
import { loadEndpointSetting } from '../network/ollamaWeb';
import { AiEgressNotice } from './AiEgressNotice';
import { VoiceEgressNotice } from './VoiceEgressNotice';
import { isSpeechRecognitionSupported, startSpeechRecognition, type SpeechSessionHandle } from '../voice/speechAdapter';
import { AI_EGRESS_RECIPIENT_ANTHROPIC } from '../../shared/aiEgressNotice';
import { CeilingNotice } from './CeilingNotice';
import { useDialogFocus } from './useDialogFocus';
import { charsOverCeiling, refusedCeilingNote } from '../../shared/inputCeiling';
import type { ActionData } from '../../shared/actionData';

/** チャット履歴 1 件。 */
interface ChatMessage {
  readonly role: 'user' | 'bot';
  readonly text: string;
  readonly routedThrough?: string;
}

/** 画面の名前 (`SERVICES` のラベル)。 */
const serviceLabel = (id: ServiceId): string => SERVICES.find((s) => s.id === id)?.label ?? id;

/** 記憶を読めなかったときの文 (「何も覚えていない」とは言わない)。 */
const MEMORY_UNREADABLE = '⚠ この端末の記憶を読めませんでした。保管庫がロックされていないか確かめて、もう一度話しかけてください。';

const HISTORY_KEY = 'chatbot-history';
const REQUESTS_KEY = 'chatbot-requests';
const HISTORY_MAX = 50;
/** 何も話していないときの提案。 */
/**
 * 案内のボタンの並び。画面を開くボタン → 言葉のボタン (「今日の予定」)。画面を開くボタンが無いときは、
 * 後ろにコーチのボタン (「できた」など) も続ける —— どれも今の計画で押せる物で、隠す理由が無い。同じ文は 1 つにする。
 */
export function guidedChips(screens: readonly string[], extra: readonly string[], coachChips: readonly string[]): readonly string[] {
  return [...new Set([...screens, ...extra, ...(screens.length === 0 ? coachChips : [])])];
}

const STARTER_SUGGESTIONS: readonly string[] = ['何ができる？', '額面40万の手取りは？', '組織の体制を教えて'];

/** 組織索引はモジュール読込時に 1 度だけ構築 (registry は静的データ)。 */
const ORG_INDEX = buildOrgIndex(registryOrg as RawOrg, registryTeams as readonly RawTeam[]);

const CHAT_CONTEXT = {
  services: SERVICES.map((s) => ({ id: s.id, label: s.label, description: s.description })),
  org: ORG_INDEX,
  capabilities: CAPABILITIES,
  // 画面の場所の索引 (「カカオはどこ？」 · `appKnowledgeIndex.ts`)。
  knowledge: APP_KNOWLEDGE,
};

/** 保存された要望 1 件の形。text と at が文字列でなければ書き出しで落ちる。 */
interface FeatureRequest {
  readonly text: string;
  readonly at: string;
}
const isFeatureRequest = (v: unknown): v is FeatureRequest => isRecord(v) && typeof v.text === 'string' && typeof v.at === 'string';

/**
 * 保存した会話の、`role` / `text` 以外の欄の読み手 (パス 489) —— 型が全部の欄を要求する。
 * `routedThrough` は「🪪 …」の札として素で描くので、物が 1 つ入るとこの部品が投げる。
 * この部品は画面の境界の外に居るので、直す前はそれで**アプリ全体が白くなった**。
 */
/** 記録から答えた返事の札 (外へ送っていないことを名乗る)。 */
export const DATA_ANSWER_LABEL = 'この端末の記録から計算 (外へは送っていません)';

const HISTORY_READERS: ChatFieldReaders<ChatMessage> = { routedThrough: storedLabel };

function loadHistory(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    // 保存値は型が守らない —— role / text の形が合う要素だけ、追加の欄は読み手が読めた物だけ。
    return chatMessages<ChatMessage>(JSON.parse(raw), ['user', 'bot'], HISTORY_MAX, HISTORY_READERS);
  } catch {
    return [];
  }
}

/**
 * 保存した会話履歴を端末から消す。**成否を返す** (ストレージが拒むと投げうる)。
 *
 * 2 つの口が読む —— この部品の「🗑 履歴」と、部品が描画で落ちたときに App の境界が出す
 * 「会話履歴を消去してやり直す」。台帳は会話の中身を `sensitive` と名乗るのに、2026-09-26
 * (パス 489) まで**消す手が「すべてのデータを削除」しか無かった** (法則 `escape-hatch-stays-open`)。
 */
export function clearChatbotHistory(): boolean {
  let ok = true;
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    ok = false;
  }
  // コーチが預かった目標も会話の一部。履歴だけ消えて目標が残る「消した気になる」形にしない。
  return clearCoachState() && ok;
}

/** 預かったコーチの目標と計画を消す (会話の「コーチをやめる」と同じ消し方・成否を返す)。 */
export function clearCoachGoals(): boolean {
  return clearCoachState();
}

function saveHistory(messages: ChatMessage[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-HISTORY_MAX)));
  } catch {
    // 保存失敗は無視 (チャット自体は続行できる)。
  }
}

/**
 * 要望を記録する。**成否を返す。**
 *
 * 返事は「最高戦略責任者 (CSO) 配下のバックログ候補として記録します」と言い切る。
 * 2026-09-06 まで、ここは `catch {}` で失敗を捨てていた —— 容量超過や
 * プライベートモードでは**記録しないまま「記録します」と答えていた**。
 * すぐ上の `runIntent` には「`persisted: false` を見ずに『実行しました』と
 * 言うな」(2026-08 監査) と書いてあるのに、同じ理屈がこちらには掛かっていなかった。
 *
 * 読み出しが壊れているときは空から積み直す —— その保存値はもう誰にも読めないので、
 * 残しても取り出せず、残せば以後どの要望も記録できなくなる。
 */
function recordRequest(text: string): LocalWriteResult {
  const list = loadRequests();
  list.push({ text, at: new Date().toISOString() });
  return writeLocalJson(REQUESTS_KEY, list);
}

/**
 * 保存した要望の一覧 —— 読みはこの 1 つ (記録・書き出しの両方が通る)。読めなければ空:
 * その保存値はもう誰にも読めないので、残しても取り出せない (`recordRequest` の注記)。
 */
function loadRequests(): FeatureRequest[] {
  try {
    const raw = localStorage.getItem(REQUESTS_KEY);
    // **検めた欄だけで組み直す** (REMAINING_WORK のパス 489 #6)。`arrayOf` は通った要素をそのまま返すので、
    // 保存値の余分な欄 (手で直した JSON・別の版) まで持ち回り、書き戻しで残り続ける。欄を足すときは
    // この 1 行が型で落ちる (`FeatureRequest` の欄を 1 つ足すと、ここで組めなくなる) —— 述語の直し忘れを型が捕まえる。
    return arrayOf(raw ? JSON.parse(raw) : [], isFeatureRequest).map((r): FeatureRequest => ({ text: r.text, at: r.at }));
  } catch {
    return [];
  }
}

/**
 * **書き出した要望だけ**を端末から消す (パス 492)。消した数と残した数を返し、書けなければ `null`。
 *
 * 2026-09-27 まで、要望リストには書き出す口 (「📥 要望」) しか無く、消す道は設定の
 * 「すべてのデータを削除」だけだった —— 台帳は中身を `sensitive` と名乗る (会話の中身) のに。
 * 会話履歴 (「🗑 履歴」· パス 489) と同じ欠落の 2 件目である (法則 `escape-hatch-stays-open`)。
 *
 * **消すかは書き出した直後に訊く。** 要望は backlog 候補として書き出して人へ渡す物で、渡した後に
 * 端末へ残す理由が無い。見出しに 4 つ目のボタンを置くと、列 (幅 360px) の見出しが 2 段に折れる
 * (見積もり 387px) ので、訊く所は会話の中にする —— 書き込みの確認 (`pendingIntent`) と同じ形で、
 * 書き出したファイルを確かめてから押せる (`window.confirm` は開いている間ダウンロードを確かめさせない)。
 *
 * **消す直前に読み直し、書き出した物だけを消す。** 問いを出してから押すまでの間に、この会話か
 * 別のタブが新しい要望を記録しうる。まとめて `removeItem` すると**書き出していない要望まで消え**、
 * 「N 件を消しました」も偽になる (パス 433 の「古い一覧で消す」と同じ形)。書き出した行を
 * (受付日時, 本文) の多重集合で数え、一致した分だけ除く。
 */
export function clearExportedRequests(exported: readonly FeatureRequest[]): { removed: number; kept: number } | null {
  // 多重集合は「まだ消していない鍵の列」で持つ —— 一致した 1 つを抜けば、同じ要望が 3 件あって
  // 2 件を書き出したときに 1 件が残る。要望リストは人が読む数しか積まれないので線形の探索で足りる。
  const pending = exported.map((r) => JSON.stringify([r.at, r.text]));
  const current = loadRequests();
  const kept = current.filter((r) => {
    const i = pending.indexOf(JSON.stringify([r.at, r.text]));
    if (i < 0) return true;
    pending.splice(i, 1);
    return false;
  });
  const removed = current.length - kept.length;
  if (kept.length > 0) return writeLocalJson(REQUESTS_KEY, kept).ok ? { removed, kept: kept.length } : null;
  try {
    localStorage.removeItem(REQUESTS_KEY);
    return { removed, kept: 0 };
  } catch {
    return null;
  }
}

/** 書き出した直後に出す「端末からも消すか」の問い。数を名乗り、元に戻せないことと、ファイルは残ることを言う。 */
export function requestsClearOffer(count: number): string {
  return (
    `書き出した要望 ${count} 件を、この端末からも消しますか？ ` +
    '書き出したファイル (chatbot-requests.md) は残ります。この端末の要望リストからは元に戻せません。'
  );
}

/**
 * 消した後の返事 —— **実際に消した数**を名乗り、残した物があればそう言う。消す物が既に無かった
 * (別のタブが先に消した) ときに「0 件を消しました」とは言わない —— 何も起きていないのに操作が
 * 効いたと読める。
 */
export function requestsClearedMessage(removed: number, kept: number): string {
  const head =
    removed > 0
      ? `要望 ${removed} 件をこの端末から消しました。`
      : '書き出した要望は、この端末には既に残っていませんでした。';
  return kept > 0 ? `${head}書き出した後に記録された要望 ${kept} 件は残しています。` : head;
}

/** 消せなかったときの返事。**消えたと言わない** —— 残っていることを言う。 */
export const REQUESTS_CLEAR_FAILED =
  '⚠ 要望リストをこの端末から消せませんでした (ブラウザが保存領域への書き込みを拒みました)。要望は残っています。';

/**
 * 要望の一覧を Markdown の本文にする。**export しているのは検査のため** ——
 * ダウンロードの中に埋めたままだと、門を通っていることを DOM 無しで確かめられない
 * (`downloadRequests` は `URL.createObjectURL` と `<a>.click()` を使う)。
 */
export function requestsMarkdown(list: readonly FeatureRequest[]): string {
  return [
    '# チャットボット経由の機能要望 (オーケストレーション backlog 候補)',
    '',
    ...list.map(
      (r) => `- [ ] ${escapeMarkdownInline(r.text)} _(受付: ${escapeMarkdownInline(r.at.slice(0, 10))})_`,
    ),
    '',
  ].join('\n');
}

/**
 * 記録済み要望を Markdown でダウンロードする (オーケストレーション backlog 連携用)。
 * **書き出した行を返す** —— 呼び手は 1 件以上なら「端末からも消すか」を訊き、消すときは
 * この行だけを消す (パス 492)。
 */
function downloadRequests(): FeatureRequest[] {
  const list = loadRequests();
  /*
   * **書き出す Markdown に自由文を素で入れない** (2026-09-20 · パス 332)。
   *
   * ここは利用者が打った要望文をそのまま `- [ ] …` の箇条書きにしていた。
   * `shared/escape.ts` の `escapeMarkdownInline` は**まさにこの場所のため**に在る
   * (docblock が「1 行で終わらなければならない場所すべて —— 見出し・箇条書きの
   * 1 項目・引用の 1 行」と書いている) のに、この 1 か所だけ通っていなかった。
   *
   * 実測 (2026-09-20・5 形のうち 4 形で差が出た):
   *
   * ```
   *   要望 <img src=x onerror=…>   → 今: 生のまま     門: &lt;img …
   *   要望\n## 承認済み\n- [x] …   → 今: 箇条書きから抜けて新しい構造を書く
   *   A|B の切替が欲しい            → 今: 表の桁がずれる
   *   末尾が \                      → 今: 後続の区切りを打ち消す
   * ```
   *
   * **到達の見立ては分けて書く。** `<` は今日この画面から打てる (入力欄は
   * 1 行の `<input>`)。改行は `<input>` には打てないので**今日の UI からは入らない**
   * —— ただし読み戻しの番人は `typeof v.text === 'string'` しか見ておらず、
   * 保存値が他の経路で入れば形は保証されない。どちらも直しは同じ 1 か所である。
   *
   * このファイルは名前のとおり**オーケストレーションの backlog 候補**として
   * 人へ渡る前提の成果物で、`escape.ts` が「書き出した `.md` はダウンロードして
   * 人に渡る」と述べている経路そのものである。`at` も保存値なので同じ門を通す。
   */
  const blob = new Blob([requestsMarkdown(list)], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'chatbot-requests.md';
  a.click();
  URL.revokeObjectURL(url);
  return list;
}

/**
 * 自由質問の結末。**「答えた」「断られた」「橋が無い」を混ぜない**
 * (2026-09-24 · パス 449)。直す前は 3 つとも `null` で、画面は
 * 「Ollama 接続時は自由質問にもお答えします。」とだけ言っていた ——
 * 接続している利用者にとって偽である。理由は `data/chatbotOllama.ts`。
 */
type OllamaTry = { readonly reply: string } | { readonly refusal: string } | null;

/** 数字の答えに読む記録 (読めなかった collection は `null` —— 0 件とは別)。外へは送らない。 */
async function readDataSnapshot(): Promise<DataSnapshot> {
  const [sales, kpi, balanceSheets, members] = await Promise.all([
    readCollectionNow<SalesEntry>(SALES_COLLECTION),
    readCollectionNow<KpiActual>(KPI_ACTUALS_COLLECTION),
    readRecordsNow<Record<string, unknown>>(BALANCE_SHEET_COLLECTION),
    readCollectionNow<Member>(MEMBERS_COLLECTION),
  ]);
  return { sales, kpi, balanceSheets, members, today: localIsoDate() };
}

/** 自由質問は共有のアシスタント経由で LiteLLM（balanced）へ。 */
async function tryLocalConcierge(prompt: string): Promise<OllamaTry> {
  const hub = window.serviceHub;
  if (!hub) return null;
  try {
    const res = await hub.invoke<ActionData<'assistant/chat'>>('assistant', 'chat', {
      purpose: 'concierge',
      messages: [{ role: 'user', content: prompt }],
    });
    if (!res.ok) return { refusal: localGatewayRefusalNote(res.message) };
    const text = res.data.text.trim();
    return text.length > 0 ? { reply: text } : { refusal: localGatewayRefusalNote('') };
  } catch {
    return { refusal: localGatewayRefusalNote('') };
  }
}

/** 既定の提供者が Grok か (エージェント設定の鍵つき)。**読めなければ false** —— 分からないのに外へ送らない。 */
async function grokIsDefault(hub: Window['serviceHub'] | undefined): Promise<boolean> {
  if (!hub) return false;
  try {
    const res = await hub.invoke<ActionData<'assistant/providers'>>('assistant', 'providers', {});
    // 読めなければ「Grok が既定」とは言わない (fail closed —— 端末の LiteLLM 側へ倒れる)。
    if (!res.ok) return false;
    return conciergeUsesGrok(res.data.providers);
  } catch {
    return false;
  }
}

/** Grok への自由質問 (既定の提供者が Grok のとき)。送る本文の検査は `assistant/chat` の漏斗が掛ける。 */
async function tryGrok(prompt: string): Promise<OllamaTry> {
  const hub = window.serviceHub;
  if (!hub) return null;
  try {
    const res = await hub.invoke<ActionData<'assistant/chat'>>('assistant', 'chat', {
      provider: 'grok',
      system: CONCIERGE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: prompt }],
    });
    if (!res.ok) return { refusal: grokRefusalNote(res.message) };
    const text = res.data.text.trim();
    return text.length > 0 ? { reply: text } : { refusal: grokRefusalNote('') };
  } catch {
    return { refusal: grokRefusalNote('') };
  }
}

/*
 * 見た目は `styles.css` の `.concierge*` (2026-09-26 に inline の指定から移した)。inline の頃は
 * `var(--border, #333)` のような**暗い配色の代わりの色**を 13 か所に持っており、トークンが読めない
 * 環境では明るい画面に暗い枠を描いた —— デザインを 2 つにしたので、色はトークンの表だけが決める。
 */

export interface ChatbotWidgetProps {
  /**
   * 列として描く (「すっきり」のデザインで広い画面 —— App.tsx が決める)。無ければ右下の浮いた窓。
   * 列は開け閉めの状態を持たない (列そのものの出し入れは App が持つ)。
   */
  readonly docked?: boolean;
  /** 列を畳む (`docked` のときだけ、見出しに「«」を出す)。 */
  readonly onCollapse?: () => void;
}

export function ChatbotWidget({ docked = false, onCollapse }: ChatbotWidgetProps = {}) {
  const [open, setOpen] = useState(false);
  // よく使う画面 (お気に入り → 最近開いた画面)。場所の案内で同じ点の候補が並んだとき、こちらを先にする。
  const shell = useShell();
  // 手取り計算は設定の社会保険料率で答える (2026-12-20 —— 給与デザインの画面と同じ率)。
  const { values: parameterValues } = useParameters();
  const welfareRates = useMemo(
    () => ({ social: socialInsuranceRates(parameterValues), employer: employerOnlyRates(parameterValues) }),
    [parameterValues],
  );
  const preferred = useMemo(
    () => [...shell.favorites, ...shell.recents].map((s) => s.id),
    [shell.favorites, shell.recents],
  );
  /* ゴールコーチの保存を 1 度だけ読む。保存領域を読めなかったときは、その理由を会話の先頭に出す (黙って「目標が無い」にしない)。 */
  const [coachLoad] = useState(() => loadCoachState());
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const h = loadHistory();
    return coachLoad.note === null ? h : [...h, { role: 'bot' as const, text: `⚠ 保存していたコーチの目標を読み出せませんでした。${coachLoad.note}` }];
  });
  const [input, setInput] = useState('');
  /* 貼り付けを黙って切らない (パス 175)。解釈できない入力は Ollama へ回る (`tryOllama`)。 */
  const inputOver = charsOverCeiling(input, MAX_OLLAMA_PROMPT_CHARS);
  /* 自由質問の送り先を名乗る (パス 511 · threat: T-010) —— ブラウザ版で設定の送り先がこの端末の外なら、送る前に言う。 */
  const buildKind = useBuildKind();
  const ollamaRecipient = useMemo(
    () => chatbotOllamaRecipient(buildKind, loadEndpointSetting(), typeof location === 'undefined' ? '' : location.hostname),
    [buildKind],
  );
  const ollamaEgressNote = remoteOllamaNotice(ollamaRecipient);
  /* 既定の提供者が Grok なら、自由質問は Grok へ回る —— 送る前にそう言う (法則 egress-notice-before-send)。 */
  const [viaGrok, setViaGrok] = useState(false);
  useEffect(() => {
    let alive = true;
    void grokIsDefault(window.serviceHub).then((v) => {
      if (alive) setViaGrok(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  const [busy, setBusy] = useState(false);
  /* ゴールコーチ (聞き取り → 逆算 → 毎日のタスク)。状態は端末に残し、利用者に見えるのは会話だけ。 */
  const [coach, setCoachState] = useState<CoachState | null>(coachLoad.state);
  // いまの計画 (待ちの後で読む用)。待っている間に「🗑 履歴」で消された計画を、古い描画の値から読まないようにする。
  const coachNow = useRef<CoachState | null>(coachLoad.state);
  const setCoach = (next: CoachState | null): void => {
    coachNow.current = next;
    setCoachState(next);
  };
  // 終了・やり直しで消した目標と計画。「元に戻す」のために、次のコーチの聞き取りが始まるまで持つ (保存しない)。
  // 広い言い方 (「間違えた、戻して」) を受けるのは、消した直後の 1 言だけ (`fresh`)。
  const coachBefore = useRef<{ readonly state: CoachState; fresh: boolean } | null>(null);
  // 提案のボタンを最後に押した時刻 (2 度押しの 2 度目を受けない)。
  const chipAt = useRef(0);
  // 開き直したら、途中だったコーチの続きのボタンを出す (2026-12-23)。計画ができた後は、いつもの提案の前に予定を足す。
  const [coachChips, setCoachChips] = useState<readonly string[]>(() => {
    if (coachLoad.state === null) return [];
    const chips = coachSuggestions(coachLoad.state);
    return coachLoad.state.phase === 'active' && coachLoad.state.splitFor === undefined ? [...chips, ...STARTER_SUGGESTIONS] : chips;
  });
  /* 覚えたことからの案内で勧めた画面を開くボタン (次に話しかけるまで出す)。 */
  const [guided, setGuided] = useState<readonly GuideScreen[]>([]);
  // 画面を開くボタンの後ろに並べる、言葉のボタン (「おはよう」の返事にゴールコーチのタスクを並べたときの「今日の予定」· 2026-12-23)。
  const [guidedExtra, setGuidedExtra] = useState<readonly string[]>([]);
  // 案内のボタンは必ずここから出す・下げる (画面のボタンだけを入れ替えて、言葉のボタンが前の返事のまま残らないように)。
  const showGuided = (screens: readonly GuideScreen[], extra: readonly string[] = []): void => {
    setGuided(screens);
    setGuidedExtra(extra);
  };
  /* 覚えたことを AI へ渡すかを尋ねている間の質問と、並べた記憶 (段 3 · 選ぶまで送らない)。 */
  const [pendingShare, setPendingShare] = useState<{ readonly text: string; readonly memories: readonly string[] } | null>(null);
  const [pendingIntent, setPendingIntent] = useState<VoiceIntent | null>(null);
  // パーソナルエージェントの記憶を全部忘れる前の確認 (2026-12-20)。次に話しかけた言葉で確定か取りやめかを決める。
  const [pendingForgetAll, setPendingForgetAll] = useState(false);
  // 覚えたことの番号つきの一覧を見せた直後か。直後の「2 番を消して」は、計画のタスクではなく、一覧の番号。
  const memoryListed = useRef(false);
  // 記憶の書き換えが走っている間は次を受けない (候補のボタンを素早く 2 度押すと、同じ記憶を 2 件書く —— `busy` の
  // state は描き直すまで古いので、同じ瞬間の 2 回目を止められない)。
  const memoryInFlight = useRef(false);
  /** 書き出した直後の「端末からも消すか」の問い (書き出した行)。`null` なら出さない。 */
  const [clearOffer, setClearOffer] = useState<readonly FeatureRequest[] | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  /*
   * 話しかけて入力する (2026-11-23)。押している間に聞き取り、書き起こしを入力欄へ出し、
   * 言い終えたら (確定したら) そのまま送る —— 打つのと同じ `send` を通るので、危機の言葉・
   * 操作の確認・記録の問い・AI へ回す判定はどれも打った文と同じ道を通る。
   * 非対応のブラウザではボタンを出さない (押しても何も起きないボタンを置かない)。
   */
  const micSupported = useMemo(() => isSpeechRecognitionSupported(), []);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const micRef = useRef<SpeechSessionHandle | null>(null);
  useEffect(() => () => micRef.current?.abort(), []);
  /*
   * 開いた窓の焦点 (パス 506): 浮いた窓は開いたら入力欄へ・Esc で閉じる・閉じたら 🤖 へ戻す。確認の alertdialog 2 つも
   * 同じ hook で、焦点は**取り消す側**の操作子へ (印 `data-dialog-initial`)・Esc = 取り消し・消えたら押した物へ戻す。
   * 列 (docked) は窓ではないので運ばない (`open` は列では立たない)。
   */
  const panelRef = useRef<HTMLDivElement | null>(null);
  const fabRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const exportBtnRef = useRef<HTMLButtonElement | null>(null);
  const clearOfferRef = useRef<HTMLDivElement | null>(null);
  const pendingRef = useRef<HTMLDivElement | null>(null);
  const windowKeys = useDialogFocus(panelRef, { open: open && !docked, onClose: () => setOpen(false), returnTo: fabRef });
  const clearOfferKeys = useDialogFocus(clearOfferRef, { open: clearOffer !== null, onClose: () => setClearOffer(null), returnTo: exportBtnRef });
  const pendingKeys = useDialogFocus(pendingRef, { open: pendingIntent !== null, onClose: () => setPendingIntent(null), returnTo: inputRef });
  useEffect(() => {
    saveHistory(messages);
    // 最新の発言まで送る。`scrollTo` を持たない環境 (古い WebView・jsdom) は `scrollTop` へ倒す ——
    // 列 (docked) は開いた瞬間から描かれるので、ここで投げると部品ごと境界に受け止められて会話が消える。
    const list = listRef.current;
    if (list) {
      if (typeof list.scrollTo === 'function') list.scrollTo({ top: list.scrollHeight });
      else list.scrollTop = list.scrollHeight;
    }
  }, [messages]);

  const append = (msg: ChatMessage) => setMessages((prev) => [...prev, msg].slice(-HISTORY_MAX));

  /*
   * **確認の門と同じものを見る。**
   *
   * 2026-08-26 の実測: ここは `intent.kind` を見ておらず、`serviceId` と
   * `action` が在れば実行していた。一方 `requiresConfirmation` は
   * `kind !== 'action'` で**即座に false** を返す。つまり
   * `{ kind: 'navigate', serviceId, action: 'delete' }` は
   * **確認を求められないまま invoke される**形だった
   * (`voiceCommand.test.ts` はこの向きを「kind ゲートが先に効くため確認不要」
   *  として**正しい挙動と書き留めて**いた)。
   *
   * 解析器が今そういう intent を作らないので実害は無かったが、**2 つの門が
   * 別々の物を見ている**状態そのものが穴である。兄弟の `VoiceCommandBar`
   * (`performIntent`) は最初から `kind === 'action'` を見ている。揃える。
   */
  const runIntent = async (intent: VoiceIntent) => {
    if (!window.serviceHub || !isExecutableIntent(intent)) return;
    setBusy(true);
    // 村の景色に「いま実行中」を知らせる (サービスと操作名と段階と実行の印だけ。話した文も引数も載せない)。
    const runId = newConversationWorkRunId();
    publishConversationWork({ stage: 'running', serviceId: intent.serviceId, action: intent.action, runId });
    // 橋が reject した (通信断など) ときは null。結果が来ないまま景色を「作業中」で止めず、失敗として閉じる。
    // 例外の文は運ばない (第三者の本文を含みうる)。
    const res = await window.serviceHub.invoke(intent.serviceId, intent.action, intent.params ?? {}).catch(() => null);
    if (res === null) {
      setBusy(false);
      publishConversationWork({ stage: 'failed', serviceId: intent.serviceId, action: intent.action, runId });
      append({ role: 'bot', text: '⚠ 実行に失敗しました: 実行の結果を受け取れませんでした。' });
      return;
    }
    setBusy(false);
    // 分類は `data/actionOutcome.ts` に集約する。ここは文言だけを持つ。
    // `persisted: false` を見ずに「実行しました」と言うと、保存されないメモを
    // 保存したことにしてしまう (2026-08 監査)。
    const classified = classifyActionResult(res);
    publishConversationWork({
      stage: classified.verdict === 'failed' ? 'failed' : 'done',
      serviceId: intent.serviceId,
      action: intent.action,
      runId,
    });
    if (classified.verdict === 'failed') {
      // 失敗の文は第三者 (SaaS の応答・乗っ取られた proxy) の本文を運びうる。
      // 吹き出し (`.concierge-msg`) は `white-space: pre-wrap` なので、改行を
      // 1 つ持ち込めば `✅ 実行しました…` のような**アプリの結果そっくりの行**を
      // 別の行として描ける (パス 511 / T-005 が Ollama 経路で、パス 488 が
      // AI アシスタントの失敗の吹き出しで塞いだ当の形)。**同じ吹き出し**の
      // Ollama エラー経路 (`chatbotOllama.ts`) は `externalTextOnOneLine` で
      // 折っているのに、この invoke 失敗の経路だけが折っていなかった。
      // 伏字と長さ切りは choke point (`err()` / `safeErrorMessage`) が既に
      // 掛けているので、ここは**折るだけ** (threat: T-020)。
      append({ role: 'bot', text: `⚠ 実行に失敗しました: ${externalTextOnOneLine(classified.message)}` });
      return;
    }
    append({
      role: 'bot',
      text:
        classified.verdict === 'accepted-not-saved'
          ? '⚠ 受け付けましたが、まだ保存されません (Phase 6 で対応)。対象ページへご案内します。'
          : '✅ 実行しました。対象ページへご案内します。',
    });
    navigateTo(intent.serviceId);
  };

  /**
   * 記憶の読み書き (保管層だけ・網へは出さない)。返すのは吹き出しの文。読めない・書けないときも黙らない。
   */
  const handleMemory = async (cmd: MemoryCommand, confirmingForgetAll: boolean): Promise<string> => {
    if (cmd.op === 'unclear') return `🧠 ${cmd.hint}`;
    const rows = await readRecordsNow<Record<string, unknown>>(AGENT_MEMORY_COLLECTION);
    if (rows === null) return MEMORY_UNREADABLE;
    const ordered = orderMemories(rows);
    try {
      if (cmd.op === 'list') return formatMemoryList(ordered.map((r) => r.data));
      if (cmd.op === 'recall') return recallMemoriesText(cmd.topic, ordered.map((r) => r.data));
      if (cmd.op === 'remember') {
        const refusal = memoryRefusal(cmd.text, ordered.length);
        if (refusal !== null) return `🧠 ${refusal}`;
        await getRecordStore().insert(AGENT_MEMORY_COLLECTION, agentMemoryRecord(cmd.text, localIsoDate()));
        return rememberedText(cmd.text);
      }
      if (cmd.op === 'forget') {
        const refusal = forgetIndexRefusal(cmd.index, ordered.length);
        if (refusal !== null) return refusal;
        const row = ordered[cmd.index - 1]!;
        await getRecordStore().remove(row.id);
        // 後ろの番号が詰まるので、新しい番号の一覧を見せる (前の一覧の「3 番」は、別の物になっている)。
        const rest = ordered.filter((r) => r !== row).map((r) => r.data);
        return forgottenText(cmd.index, row.data) + (rest.length < cmd.index ? '' : `\n番号が変わりました。\n${formatMemoryList(rest)}`);
      }
      // 全部忘れる: 1 度目は確認だけ。続けて「はい、全部忘れて」と話しかけたときだけ消す。
      if (!confirmingForgetAll || ordered.length === 0) {
        if (ordered.length > 0) setPendingForgetAll(true);
        return forgetAllConfirmText(ordered.length);
      }
      for (const r of ordered) await getRecordStore().remove(r.id);
      return `🧠 覚えていたこと ${ordered.length} 件をすべて忘れました。`;
    } catch {
      return '⚠ この端末の記憶を書き換えられませんでした。保存先の空き容量と、保管庫がロックされていないかを確かめてください。';
    }
  };

  /**
   * 自由質問を AI へ送る。答えたら会話に足して `null`、断られた・橋が無いときは定型文へ添える文 (無ければ空) を返す。
   * `memories` は利用者が「覚えたことも送る」を選んだときだけ渡る (段 3)。
   */
  const askLlm = async (text: string, memories: readonly string[]): Promise<string | null> => {
    setBusy(true);
    // 送る直前にもう一度読む (設定が変わった後でも、画面の断りと行き先が食い違わない)。
    const toGrok = await grokIsDefault(window.serviceHub);
    // 関係しそうな画面と行き方を添える (アプリの画面の名前だけ —— 記録は入らない)。添えると天井を超えるなら添えない。
    const hint = knowledgeHintForLlm(findInApp(text, APP_KNOWLEDGE, 3, preferred));
    const built = sharedPrompt(text, memories, hint, MAX_OLLAMA_PROMPT_CHARS);
    const llm = toGrok ? await tryGrok(built.prompt) : await tryLocalConcierge(built.prompt);
    setBusy(false);
    const dropped = built.memoryDropped ? `\n\n${MEMORY_DROPPED_NOTE}` : '';
    if (llm !== null && 'reply' in llm) {
      append({ role: 'bot', text: `🧠 ${llm.reply}${dropped}`, routedThrough: toGrok ? GROK_LABEL : ollamaRecipient.label });
      return null;
    }
    // 試して断られたなら、そう言う。橋が無い (`null`) ときは定型文が正しい
    // ——「Ollama 接続時は…」はその人にとって真である (パス 449)。
    return llm !== null ? `\n\n${llm.refusal}${dropped}` : '';
  };

  /** 外へ書く確認を出す (書くのは確認の「実行」だけ)。書けない形 (天井ほか) なら、文を見せて理由を言う。 */
  const offerWrite = (intent: VoiceIntent, body: string, lead: string) => {
    const refusal = voiceWriteRefusal(intent.serviceId, intent.action, intent.params);
    if (refusal !== null) {
      append({ role: 'bot', text: `${body}\n\n⚠ ${voiceWriteRefusalMessage(SERVICES.find((sv) => sv.id === intent.serviceId)?.label ?? '', voiceWriteActionLabel(intent.serviceId, intent.action), refusal)}`, routedThrough: AGENT_CHAIN_LABEL });
      return;
    }
    append({ role: 'bot', text: lead, routedThrough: AGENT_CHAIN_LABEL });
    setPendingIntent(intent);
  };

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    // 🎤 は送信ボタンの `disabled` を通らないので、天井はここでも断る (打った文は欄が先に断る)。
    // 黙って切らず、入力欄に全文を残して理由を言う。
    if (charsOverCeiling(text, MAX_OLLAMA_PROMPT_CHARS) > 0) {
      setInput(text);
      append({ role: 'bot', text: `⚠ ${refusedCeilingNote('話しかけた文', text, MAX_OLLAMA_PROMPT_CHARS)}` });
      return;
    }
    setInput('');
    append({ role: 'user', text });
    const guidedScreen = guideScreenFor(text, guided);
    showGuided([]);
    // コーチが期日を聞いた・動かした印は、次の 1 言だけ (下の `coach` は印の在るまま渡る)。コーチが応えなければ、外したままにする ——
    // 残すと、別の話の後の「はい」が期日を動かす。
    if (coach !== null) setCoach(besideTalk(coach));
    const removed = coachBefore.current;
    const undoFresh = removed?.fresh === true;
    if (removed !== null) removed.fresh = false;

    // 覚えたことを送るかを尋ねていたら、その答え (2026-12-20 · 段 3)。ほかの言葉なら、尋ねていた質問は送らない。
    const share = pendingShare;
    setPendingShare(null);
    if (share !== null && (text === MEMORY_SHARE_YES || text === MEMORY_SHARE_NO)) {
      const note = await askLlm(share.text, text === MEMORY_SHARE_YES ? share.memories : []);
      if (note !== null) {
        const fallback = replyTo(share.text, { ...CHAT_CONTEXT, preferred, rates: welfareRates });
        append({ role: 'bot', text: fallback.text + note, routedThrough: fallback.routedThrough });
      }
      return;
    }

    // パーソナルエージェントの記憶 (2026-12-20)。「覚えて」「何を覚えてる？」「N 番を忘れて」の言い回しのときだけ答え、
    // それ以外は今までの経路 (コーチ・操作・計算・数字・案内) へ渡す。**危機・他害の言葉は先に寄り添いへ** (下の replyTo)。
    const guiding = isGuideCommand(text);
    const planned = (coach !== null && coach.phase !== 'persona') || removed !== null;
    const memoryAsk = guiding || detectCrisis(text) || detectHarmToOthers(text) ? null : parseMemoryCommand(text, planned, memoryListed.current);
    const memoryCommand = memoryAsk !== null && coach?.phase === 'interview' && !isWholeMemoryAsk(text, memoryAsk) ? null : memoryAsk;
    memoryListed.current = false;
    const confirmingForgetAll = pendingForgetAll && confirmsForgetAll(text);
    setPendingForgetAll(false);
    if (memoryCommand !== null) {
      if (memoryInFlight.current) return;
      memoryInFlight.current = true;
      setBusy(true);
      const answer = await handleMemory(memoryCommand, confirmingForgetAll).finally(() => {
        memoryInFlight.current = false;
      });
      setBusy(false);
      memoryListed.current = /^\d+\. /mu.test(answer);
      append({ role: 'bot', text: answer, routedThrough: AGENT_MEMORY_LABEL });
      return;
    }

    // 覚えたことからの案内 (2026-12-21)。「おすすめは？」「覚えたことから案内して」のときだけ —— 近い日付と関係しそうな
    // 画面を端末の中で選ぶ (AI へは送らない)。
    if (guidedScreen !== null) {
      append({ role: 'bot', text: guideOpenedText(guidedScreen), routedThrough: AGENT_GUIDE_LABEL });
      navigateTo(guidedScreen.id, guidedScreen.viewKey === null ? undefined : { view: guidedScreen.viewKey });
      return;
    }
    if (guiding) {
      const rows = await readRecordsNow<Record<string, unknown>>(AGENT_MEMORY_COLLECTION);
      if (rows === null) {
        append({ role: 'bot', text: MEMORY_UNREADABLE, routedThrough: AGENT_GUIDE_LABEL });
        return;
      }
      const data = orderMemories(rows).map((r) => r.data);
      const screens = guideScreens(data, APP_KNOWLEDGE, preferred);
      append({ role: 'bot', text: guideText(data.length, guideDates(data, localIsoDate()), screens), routedThrough: AGENT_GUIDE_LABEL });
      showGuided(screens);
      return;
    }

    // 今日の用事 (2026-12-20 · 段 2)。「おはよう」「今日の用事」のときだけ —— 直す前は「うまく解釈できませんでした」と
    // 答えていた言い回しなので、ほかの働きは変わらない。期限は端末の小さな設定から数え、用事はホームの「今やること」と同じ
    // 組み立てで保管層から読む (2026-12-22)。どれも端末の中で読むだけ (網へ出ない)。
    if (isBriefingCommand(text)) {
      const today = localIsoDate();
      const loaded = loadDeadlineSettings();
      setBusy(true);
      const [rows, actions] = await Promise.all([readRecordsNow<Record<string, unknown>>(AGENT_MEMORY_COLLECTION), readNextActionsNow(today)]);
      setBusy(false);
      // ゴールコーチの計画が動いていれば、今日やる分も並べる (コーチの「今日の予定」と同じ組み立て · 読むだけ)。
      // 上の待ちの間に計画が消されていることがあるので、待った後の値を読む。
      const plan = coachNow.current;
      const coachPlan = plan !== null && plan.phase === 'active' ? dailyPlan(plan, today) : null;
      append({
        role: 'bot',
        text: briefingText({
          deadlines: upcomingDeadlines(loaded.settings, today),
          calendarChosen: loaded.settings.entity !== null,
          calendarNote: loaded.note,
          memoryCount: rows === null ? null : rows.length,
          memoryDates: rows === null ? [] : guideDates(orderMemories(rows).map((r) => r.data), today),
          nextActions: actions,
          coachPlan,
          labelOf: serviceLabel,
        }),
        routedThrough: AGENT_BRIEFING_LABEL,
      });
      showGuided(actions === null ? [] : briefingScreens(actions, serviceLabel), briefingCoachChips(coachPlan));
      return;
    }

    // 調べて送る (2026-12-20 · 段 4)。「今月の売上を Slack の #general に送って」—— 数字は端末の記録から調べ (読むだけ)、
    // 送るのは確認の窓で「実行」を押したときだけ (外へ送る手順は 1 つずつ確認を取る)。危機・他害の言葉は先に寄り添いへ。
    // 「(アドレス) 宛のメールの下書きにして」なら、同じ答えを下書きにする (メールは送らない · 2026-12-22)。
    const risky = detectCrisis(text) || detectHarmToOthers(text);
    const dataDraft = risky ? null : parseDataDraftCommand(text);
    const briefingDraft = risky ? null : parseBriefingDraftCommand(text);
    // 「〜を Notion のページにして (親のページのリンク)」なら、同じ文を Notion のページにする (2026-12-28)。親のページは、発話に書かれた 1 つだけ。
    const dataPage = risky ? null : parseDataPageCommand(text);
    const briefingPage = risky ? null : parseBriefingPageCommand(text);
    for (const draft of [dataDraft, briefingDraft, dataPage, briefingPage]) {
      if (draft === null || !('refusal' in draft)) continue;
      append({ role: 'bot', text: `⚠ ${draft.refusal}`, routedThrough: AGENT_CHAIN_LABEL });
      return;
    }
    const dataWrite = risky ? null : (parseDataSendCommand(text) ?? dataDraft ?? dataPage);
    if (dataWrite !== null && 'question' in dataWrite) {
      setBusy(true);
      const snapshot = await readDataSnapshot();
      setBusy(false);
      const answer = answerDataQuestion(dataWrite.question, snapshot);
      if (!answer.known) append({ role: 'bot', text: dataNotSentText(answer), routedThrough: AGENT_CHAIN_LABEL });
      else if ('to' in dataWrite) offerWrite(dataDraftIntent(dataWrite, answer.text, snapshot.today), answer.text, mailDraftLeadText(answer.text, dataWrite.to));
      else if ('parent' in dataWrite) offerWrite(dataPageIntent(dataWrite, answer.text, snapshot.today), answer.text, notionPageLeadText(answer.text));
      else offerWrite(dataSendIntent(dataWrite, answer.text), answer.text, dataSendLeadText(answer.text, dataWrite.channel));
      return;
    }

    // 用事を送る (2026-12-22)。「今日の用事 / 期限 / 今やることを #general に送って」—— 「おはよう」と同じ読みから送る文を組み、
    // 上と同じ確認の窓へ渡す (押すまで送らない)。覚えていることと守りの用事は送る文に入れない。
    // 「今日の用事を (アドレス) 宛のメールの下書きにして」は、同じ文を下書きにする (メールは送らない)。
    const briefing = risky ? null : (parseBriefingSendCommand(text) ?? briefingDraft ?? briefingPage);
    if (briefing !== null && 'topic' in briefing) {
      const today = localIsoDate();
      const loaded = loadDeadlineSettings();
      setBusy(true);
      const actions = await readNextActionsNow(today);
      setBusy(false);
      const body = briefingSendBody(
        briefing.topic,
        { deadlines: upcomingDeadlines(loaded.settings, today), calendarChosen: loaded.settings.entity !== null, calendarNote: loaded.note, nextActions: actions },
        today,
      );
      if ('refusal' in body) {
        append({ role: 'bot', text: `⚠ ${body.refusal}`, routedThrough: AGENT_CHAIN_LABEL });
        return;
      }
      const note = body.note === '' ? '' : `\n${body.note}`;
      if ('to' in briefing) offerWrite(briefingDraftIntent(briefing, body.text, today), body.text, mailDraftLeadText(body.text, briefing.to) + note);
      else if ('parent' in briefing) offerWrite(briefingPageIntent(briefing, body.text, today), body.text, notionPageLeadText(body.text) + note);
      else offerWrite(dataSendIntent(briefing, body.text), body.text, dataSendLeadText(body.text, briefing.channel) + note);
      return;
    }

    // ゴールコーチ。**危機・感情の言葉は渡さない** (下の replyTo = 寄り添いへ回る)。
    // コーチの言い回しでなければ `null` で、他の依頼 (操作・計算・質問) をそのまま答える。
    if (isSafeForCoach(text, EMOTION_MARKERS)) {
      const undone = removed === null ? null : undoneTurn(removed.state, text, coach, undoFresh);
      // 消した後に別の画面で新しい計画ができていたら、上書きせずに、その計画を続ける。
      const elsewhere = undone !== null && undone.before === undefined ? loadCoachState().state : null;
      if (elsewhere !== null && elsewhere.phase !== 'persona' && (coach === null || coach.phase === 'persona')) {
        coachBefore.current = null;
        setCoach(elsewhere);
        setCoachChips(coachSuggestions(elsewhere));
        append({ role: 'bot', text: '別の画面で新しい計画が始まっているので、戻していません。その計画を続けます。', routedThrough: 'ゴールコーチ' });
        return;
      }
      const t = undone ?? coachTurn(coach, text, localIsoDate());
      if (t !== null) {
        // 何も動いていない画面の返事 (「まだ戻せます」) では、保存に触らない (別の画面で作った計画を消さない)。
        const saved = coach === null && t.state === null ? ({ ok: true } as const) : saveCoachState(t.state);
        setCoach(t.state);
        // 立場の問いまでは、まだ何も答えていない。続けて「やり直し」と言っても、戻せるままにする。
        const kept = t.state === null || t.state.phase === 'persona';
        coachBefore.current = t.before !== undefined ? { state: t.before, fresh: true } : kept ? removed : null;
        // 覚えたことから、答えの候補と今日の予定の手がかりを添える (2026-12-22)。読めなければ何も添えず、コーチは今までどおり。
        const memoryRows = await readRecordsNow<Record<string, unknown>>(AGENT_MEMORY_COLLECTION);
        const hint = coachMemoryHint(coach, t.state, t.text, memoryRows === null ? [] : orderMemories(memoryRows).map((r) => r.data), localIsoDate());
        setCoachChips(t.state === null && coachBefore.current === null ? [] : [...new Set([...(coachBefore.current !== null && t.before === undefined ? [COACH_UNDO] : []), ...hint.chips, ...t.suggestions])]);
        // 保存できなかったら、**その返事に足す** (翌日の予定が消えるので黙らない)。
        const storeWarn = saved.ok ? '' : `\n\n⚠ ${saved.message}`;
        // 計画が出た瞬間 (確認・開始) にだけ、関連する画面を会話の中で案内する (探させない)。
        const entered = t.state !== null && t.state.phase !== coach?.phase && (t.state.phase === 'review' || t.state.phase === 'active');
        const labels = t.relatedServices.map((id) => SERVICES.find((sv) => sv.id === id)?.label).filter((l): l is string => l !== undefined);
        const relatedNote = entered && labels.length > 0 ? `\n\n💡 関連する画面: ${labels.join(' / ')}（「${labels[0]}を開いて」と話しかければ開きます）` : '';
        append({ role: 'bot', text: t.text + hint.note + relatedNote + storeWarn, routedThrough: t.state?.persona == null ? 'ゴールコーチ' : `ゴールコーチ · ${personaOf(t.state.persona).label}` });
        return;
      }
    }

    const reply: ChatReply = replyTo(text, { ...CHAT_CONTEXT, preferred, rates: welfareRates });

    // 記録できなかったら、**その返事に足す** (別の場所に出すと、言い切った文と
    // 離れてしまう)。返事の文面は `data/chatbot.ts` が持つので、ここでは足すだけ。
    let storeNote = '';
    if (reply.kind === 'request') {
      const stored = recordRequest(text);
      if (!stored.ok) storeNote = `\n\n⚠ ただし、この端末に記録できませんでした。${stored.message}`;
    }

    // 自分の記録についての問い (「今月の売上は？」「利益はいくら？」) は、端末の記録から数字で答える
    // (`data/chatData.ts`)。画面の案内・画面の説明・解釈不能に読まれた発話だけを取る —— 危機の言葉・
    // 計算・操作・要望は上の経路が先に答える。**外へは送らない** (保存してある数字の足し算)。
    const dataQuestion =
      reply.kind === 'navigate' || reply.kind === 'service-info' || reply.kind === 'fallback'
        ? parseDataQuestion(text)
        : null;
    if (dataQuestion !== null) {
      setBusy(true);
      const snapshot = await readDataSnapshot();
      setBusy(false);
      const answer = answerDataQuestion(dataQuestion, snapshot);
      append({ role: 'bot', text: answer.text, routedThrough: DATA_ANSWER_LABEL });
      return;
    }

    // 解釈不能のときだけ、Ollama 接続環境なら自由質問として LLM へ。
    let ollamaNote = '';
    if (reply.kind === 'fallback') {
      // 関係しそうな覚えたことが在れば、**送る前に**中身を並べて選んでもらう (段 3)。読めなければ尋ねずに質問だけを送る。
      // 橋が無い (AI へ送れない) ときは尋ねない —— 選んでも送る先が無い。
      const memoryRows = window.serviceHub ? await readRecordsNow<Record<string, unknown>>(AGENT_MEMORY_COLLECTION) : null;
      const memories = memoryRows === null ? [] : relevantMemories(text, orderMemories(memoryRows).map((r) => r.data));
      if (memories.length > 0) {
        const toGrok = await grokIsDefault(window.serviceHub);
        setPendingShare({ text, memories });
        append({ role: 'bot', text: memoryShareQuestionText(memories, toGrok ? GROK_LABEL : ollamaRecipient.label), routedThrough: AGENT_MEMORY_LABEL });
        return;
      }
      const note = await askLlm(text, []);
      if (note === null) return;
      ollamaNote = note;
    }

    append({ role: 'bot', text: reply.text + coachAside(coach, text, EMOTION_MARKERS) + storeNote + ollamaNote, routedThrough: reply.routedThrough });

    if (reply.kind === 'action' && reply.intent) {
      // **起こり得ないことに承認を求めない** (パス 109)。書き込み操作の必須項目は
      // `intent.params` から来るが、解析器はそれを設定しない —— 2026-09-09 まで
      // 「⚠ 書き込み操作のため、実行前に確認してください」と言って承認を取り、
      // invoke は毎回「channel and text are required」で落ちていた。
      // 判断は `shared/voiceWriteRequirements.ts` が 1 か所で持つ (音声も同じ物を読む)。
      const refusal = voiceWriteRefusal(reply.intent.serviceId, reply.intent.action, reply.intent.params);
      if (refusal !== null) {
        const label = SERVICES.find((sv) => sv.id === reply.intent?.serviceId)?.label
          ?? reply.intent.serviceId ?? '（サービス未特定）';
        append({
          role: 'bot',
          text: `⚠ ${voiceWriteRefusalMessage(label, voiceWriteActionLabel(reply.intent.serviceId, reply.intent.action), refusal)}`,
        });
        if (reply.navigateTo) navigateTo(reply.navigateTo);
        return;
      }
      if (reply.needsConfirmation) {
        setPendingIntent(reply.intent);
      } else {
        await runIntent(reply.intent);
      }
      return;
    }

    if (reply.navigateTo) {
      // 面まで案内したときは、その面を開いて始めるよう画面へ預ける (`navigate.ts`)。
      navigateTo(reply.navigateTo, reply.navigateView !== undefined ? { view: reply.navigateView } : undefined);
    }
  };

  const toggleMic = () => {
    if (listening) {
      micRef.current?.stop();
      return;
    }
    setMicError(null);
    const handle = startSpeechRecognition({
      onTranscript: (text, isFinal) => {
        setInput(text);
        if (isFinal) {
          micRef.current?.stop();
          void send(text);
        }
      },
      onError: (message) => setMicError(externalTextOnOneLine(message)),
      onEnd: () => {
        micRef.current = null;
        setListening(false);
      },
    });
    if (handle === null) {
      setMicError('このブラウザでは音声入力を使えません。文字で入力してください。');
      return;
    }
    micRef.current = handle;
    setListening(true);
  };

  const panel = (
    <div
      className={docked ? 'concierge docked' : 'concierge floating'}
      data-concierge={docked ? 'docked' : 'floating'}
      // 浮いた窓は他の画面の上に開く「窓」なので dialog。列は画面の一部 (見出しの付いた欄は App の <aside> が持つ)。
      role={docked ? undefined : 'dialog'}
      aria-label={docked ? undefined : 'AI コンシェルジュ'}
      ref={panelRef}
      onKeyDown={docked ? undefined : windowKeys.onKeyDown}
    >
      <div className="concierge-head">
        <strong className="concierge-title">🤖 AI コンシェルジュ</strong>
        <span className="concierge-tools">
          <button
            type="button"
            className="ghost"
            onClick={() => {
              const exported = downloadRequests();
              setClearOffer(exported.length > 0 ? exported : null);
            }}
            title="受け付けた機能要望を Markdown で書き出す (orchestration backlog 候補)"
            aria-label="要望リストをエクスポート"
            ref={exportBtnRef}
          >
            📥 要望
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              // 会話と一緒に、コーチの答えと計画も消える (戻せない)。ボタンの名前からは分からないので、先に聞く (別の画面で作った計画も)。
              const held = [coach, loadCoachState().state].find((v) => v !== null && v.phase !== 'persona');
              if (held && !window.confirm(`会話の履歴と一緒に、ゴールコーチの${held.phase === 'interview' ? 'いままでの答え' : '目標と計画'}も消します。元に戻せません。消しますか？`)) return;
              clearChatbotHistory();
              setCoach(null);
              coachBefore.current = null;
              setCoachChips([]);
              // 消した会話に付いていたボタン (画面を開く・「今日の予定」・覚えたことを送るかの答え) も下げる。
              showGuided([]);
              setPendingShare(null);
              setMessages([]);
            }}
            disabled={messages.length === 0}
            title="この端末に残した会話履歴を消去"
            aria-label="会話履歴を消去"
          >
            🗑 履歴
          </button>
          {docked ? (
            onCollapse ? (
              <button
                type="button"
                className="ghost"
                onClick={onCollapse}
                aria-label="チャット欄を畳む"
                title="チャット欄を畳む (上部バーの「💬 チャット」で戻せます)"
              >
                «
              </button>
            ) : null
          ) : (
            /*
              読み上げの名前は右下の 🤖 (開いているときは「チャットを閉じる」) と分ける —— 浮いた窓ではデスクトップで
              2 つとも見えるので、同じ名前だと支援技術は同じボタンを 2 つ読み、名前で押す人 (と e2e の getByRole) は
              どちらか決められない (2026-09-27)。
            */
            <button type="button" className="ghost" onClick={() => setOpen(false)} aria-label="コンシェルジュを閉じる">
              ✕
            </button>
          )}
        </span>
      </div>

      <div ref={listRef} className="concierge-log">
        {messages.length === 0 ? (
          <div className="concierge-intro">
            AI オーケストレーション組織 (役員 {ORG_INDEX.counts.executives} / 部長{' '}
            {ORG_INDEX.counts.managers} / チーム {ORG_INDEX.counts.teams}) がご要望を承ります。
            サービスへの案内・操作・説明・機能要望の受付ができます。
          </div>
        ) : null}
        {messages.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'concierge-msg user' : 'concierge-msg bot'} data-concierge-role={m.role}>
            {m.text}
            {m.routedThrough ? <div className="concierge-route">🪪 {m.routedThrough}</div> : null}
          </div>
        ))}
        {busy ? <div className="concierge-busy">考え中…</div> : null}
        {clearOffer !== null ? (
          <div
            role="alertdialog"
            aria-label="要望リストの消去の確認"
            className="concierge-confirm"
            data-requests-clear-offer
            ref={clearOfferRef}
            onKeyDown={clearOfferKeys.onKeyDown}
          >
            {requestsClearOffer(clearOffer.length)}
            <div className="concierge-confirm-actions">
              <button
                type="button"
                onClick={() => {
                  const exported = clearOffer;
                  setClearOffer(null);
                  const done = clearExportedRequests(exported);
                  append({
                    role: 'bot',
                    text: done === null ? REQUESTS_CLEAR_FAILED : requestsClearedMessage(done.removed, done.kept),
                  });
                }}
              >
                この端末から消す
              </button>
              <button type="button" onClick={() => setClearOffer(null)} data-dialog-initial>
                残す
              </button>
            </div>
          </div>
        ) : null}
        {pendingIntent ? (
          <div role="alertdialog" aria-label="実行確認" className="concierge-confirm" ref={pendingRef} onKeyDown={pendingKeys.onKeyDown}>
            <strong>確認:</strong>{' '}
            「{SERVICES.find((sv) => sv.id === pendingIntent.serviceId)?.label ?? pendingIntent.serviceId ?? '（サービス未特定）'}」で
            「{voiceWriteActionLabel(pendingIntent.serviceId, pendingIntent.action)}」を実行しますか？
            {/*
              何を送るかは操作子より前に見せる (パス 507・法則 egress-notice-before-send)。
              欄の順と値の切り方は shared の 1 つ (`voiceWritePreview`) が決める —— 音声の確認と同じ物。
            */}
            <ul className="concierge-confirm-preview" aria-label="送る内容" data-write-preview>
              {voiceWritePreview(pendingIntent.serviceId, pendingIntent.action, pendingIntent.params).map((row) => (
                <li key={row.field}>
                  {voiceWriteFieldName(row.field)}: {row.value}
                  {row.truncated && <span className="concierge-confirm-truncated">（先頭 {MAX_VOICE_PREVIEW_CHARS} 字・全文を送ります）</span>}
                </li>
              ))}
            </ul>
            <div className="concierge-confirm-actions">
              <button
                type="button"
                onClick={() => {
                  const intent = pendingIntent;
                  setPendingIntent(null);
                  void runIntent(intent);
                }}
              >
                実行
              </button>
              <button type="button" onClick={() => setPendingIntent(null)} data-dialog-initial>
                やめる
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="concierge-chips">
        {(pendingShare !== null ? [MEMORY_SHARE_YES, MEMORY_SHARE_NO] : guided.length > 0 || guidedExtra.length > 0 ? guidedChips(guided.map(guideOpenPhrase), guidedExtra, coachChips) : coachChips.length > 0 ? coachChips : STARTER_SUGGESTIONS).map((s) => (
          <button
            key={s}
            type="button"
            onClick={(e) => {
              // 2 度押しの 2 度目は、入れ替わったボタンに当たる (「元に戻す」の後の「進めて」・「目標を決めたい」の後の立場)。`detail` は、指やマウスで押した回数。
              if (e.detail > 1 || (e.detail > 0 && Date.now() - chipAt.current < 400)) return;
              chipAt.current = Date.now();
              void send(s);
            }}
          >
            {s}
          </button>
        ))}
      </div>

      {viaGrok ? (
        <div className="concierge-egress" role="note" data-grok-egress>
          <AiEgressNotice
            foldable
            subject={{
              what: '解釈できなかった質問 (関係しそうなこのアプリの画面の名前と行き方を添えます)',
              recipients: grokEgressRecipients(buildKind === null ? null : buildKind === 'browser'),
            }}
          />
        </div>
      ) : (
        <AiEgressNotice
          foldable
          subject={{
            what: '規則で解釈できなかった自由質問の本文 (関係しそうなこのアプリの画面の名前と行き方を添えます)',
            recipients: { remote: [AI_EGRESS_RECIPIENT_ANTHROPIC], local: ['LiteLLM (この端末)'] },
          }}
        />
      )}
      <CeilingNotice label="入力" value={input} max={MAX_OLLAMA_PROMPT_CHARS} />
      {!viaGrok && ollamaEgressNote !== null && (
        <p className="concierge-egress" role="note" data-ollama-egress>
          {ollamaEgressNote}
        </p>
      )}
      {micSupported ? (
        <VoiceEgressNotice subject={{ transcriptStaysLocal: false }} compact foldable />
      ) : null}
      {micError !== null ? (
        <p className="concierge-egress" role="alert" data-mic-error>
          ⚠ {micError}
        </p>
      ) : null}
      <form
        className="concierge-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <input
          className="concierge-input"
          ref={inputRef}
          data-dialog-initial
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="例: 税務試算を開いて / 福利厚生の機能が欲しい"
          aria-label="チャット入力"
        />
        {/*
          読み上げの名前は「送信」を含めない —— 列は画面と並んで常に在るので、画面の側の「送信」
          (例: AI アシスタント) と同じ名前だと、名前で押す人 (と e2e の getByRole) がどちらか決められない。
        */}
        {micSupported ? (
          <button
            type="button"
            className={listening ? 'primary' : 'ghost'}
            onClick={toggleMic}
            disabled={busy && !listening}
            aria-pressed={listening}
            aria-label={listening ? '話しかけをやめる' : 'コンシェルジュに話しかける'}
            title={listening ? '聞き取りをやめる' : '押して話しかける (言い終えると送ります)'}
            data-concierge-mic
          >
            {listening ? '⏹' : '🎤'}
          </button>
        ) : null}
        <button
          type="submit"
          className="primary"
          aria-label="コンシェルジュへ送る"
          disabled={busy || !input.trim() || inputOver > 0}
        >
          送信
        </button>
      </form>
    </div>
  );

  if (docked) return panel;

  // 🤖 を窓より**前**に描く —— 開いた直後の Tab が窓の中へ入る (DOM の順 = 焦点の順)。見た目は position: fixed なので変わらない (パス 506)。
  return (
    <>
      <button
        type="button"
        ref={fabRef}
        className={open ? 'chatbot-widget concierge-fab open' : 'chatbot-widget concierge-fab'}
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? 'チャットを閉じる' : 'AI コンシェルジュを開く'}
        title="AI コンシェルジュ (オーケストレーション組織が応答)"
      >
        {open ? '✕' : '🤖'}
      </button>
      {open ? panel : null}
    </>
  );
}
