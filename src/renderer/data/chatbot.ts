/**
 * AI コンシェルジュ (チャットボット) 応答エンジン — 純ロジック・IO なし。
 *
 * AI オーケストレーション組織 (CEO→COO→役員→秘書室→管理職→一般職チーム) を
 * 「中の人」として、ユーザーの自然文の要望に応える。設計原則は**単一の真実源から
 * 知識を導出する**こと:
 *
 *   - サービス知識  → `ChatContext.services` (呼び出し側が `SERVICES` を注入。
 *                      scaffold で増えた将来のサービスにも自動連動)
 *   - 実行可能な操作 → `ChatContext.capabilities` (voiceCommand の能力テーブル)
 *   - 担当部署      → `ChatContext.org` (orchestration/registry.json 由来の
 *                      `OrgIndex`。ラウンドで組織が成長しても自動追随)
 *   - 画面の場所    → `ChatContext.knowledge` (全画面と画面の中の面の索引 ——
 *                      `appKnowledge.ts`。「カカオはどこ？」に行き方で答える · 2026-12-08)
 *
 * 意図解析は既存の `voiceCommand.ts` (正規化・サービス別名・action ルール・
 * 破壊的操作の確認要否) に委譲し、本モジュールは「チャットとしての返答組み立て」
 * と「組織ルーティング (どの部長/役員が承るか)」だけを担う。
 * I/O (画面遷移・serviceHub.invoke・永続化) は UI 側 (ChatbotWidget) の責務。
 */

import { voiceWriteActionLabel } from '../../shared/voiceWriteRequirements';
import type { ServiceId } from '../../shared/serviceId';
import {
  normalizeUtterance,
  parseVoiceCommand,
  routeCommand,
  requiresConfirmation,
  type AvailableCapabilities,
  type VoiceIntent,
} from './voiceCommand';
import { asksWhere, findInApp, whereAnswer, type KnowledgeEntry } from './appKnowledge';
import { routeTopic, routeTopicScored, routeLabel, orgSummaryLine, type OrgIndex } from './chatOrg';
import { parseCalcQuery, runCalcQuery, formatCalcAnswer } from './chatCalc';
import type { WelfareRates } from '../../shared/welfareScheme';
import { counsel, detectCrisis, detectHarmToOthers, detectDestructiveUrge } from './counseling';

/** チャットボットが知っているサービス 1 件 (SERVICES から注入)。 */
export interface ChatService {
  readonly id: ServiceId;
  readonly label: string;
  readonly description: string;
}

/** 応答組み立てに必要な知識一式 (すべて単一の真実源から注入)。 */
export interface ChatContext {
  readonly services: readonly ChatService[];
  readonly org: OrgIndex;
  readonly capabilities: AvailableCapabilities;
  /** 画面の場所の索引 (渡さなければ場所の案内はしない)。 */
  readonly knowledge?: readonly KnowledgeEntry[];
  /** よく使う画面 (お気に入り・最近開いた画面)。同じ点で割れた候補のうち、これを先にする。 */
  readonly preferred?: readonly ServiceId[];
  /** 手取り計算に使う社会保険の料率 (設定の数値パラメータ)。渡さなければ既定の率。 */
  readonly rates?: WelfareRates;
}

/** 返答の種別。 */
export type ChatReplyKind =
  | 'org' // 組織・体制の質問
  | 'request' // 機能要望の受付 (バックログ候補として記録)
  | 'help' // 何ができるか
  | 'action' // 書き込み操作 (UI が確認のうえ invoke)
  | 'calc' // 手取り計算 (純ロジックで即答)
  | 'counsel' // 感情への寄り添い (カウンセリングエンジン。危機は最優先)
  | 'navigate' // 画面案内
  | 'service-info' // サービスについての質問
  | 'fallback'; // 解釈不能 (LLM フォールバック余地)

/** チャット返答 (構造は logic、text は表現)。 */
export interface ChatReply {
  readonly kind: ChatReplyKind;
  /** ユーザーへ表示する本文。 */
  readonly text: string;
  /** 画面案内する serviceId (navigate / service-info / action 実行後)。 */
  readonly navigateTo?: ServiceId;
  /** 案内した画面の中の面 (`screenViews.ts` の鍵 —— 画面がその面を開いて始める)。 */
  readonly navigateView?: string;
  /** 実行する意図 (kind='action' のとき)。UI が確認 UI を経由して invoke する。 */
  readonly intent?: VoiceIntent;
  /** 破壊的操作で実行前確認が必須か (kind='action' のとき)。 */
  readonly needsConfirmation?: boolean;
  /** 承った指揮系統 (例: 税務(所得税)チーム → 税務部長 → 最高財務責任者 (CFO))。 */
  readonly routedThrough: string;
  /** クイック返信の候補。 */
  readonly suggestions: readonly string[];
}

// --- 特殊意図の検出辞書 ----------------------------------------------------
//
// 辞書は宣言データ (StringLiteral 変異は等価で低シグナル)。検出ロジック
// (detectSpecialIntent) は実テストで撃墜する。
/** 組織・体制の質問マーカー。 */
export const ORG_MARKERS: readonly string[] = [
  '組織',
  'おーけすとれーしょん',
  'オーケストレーション',
  '役員',
  '部長',
  '秘書',
  '管理職',
  '一般職',
  '指揮系統',
  '体制',
  'ちーむすう',
  'チーム数',
  'coo',
  'ceo',
];

/** 機能要望マーカー (新機能の追加依頼)。 */
export const REQUEST_MARKERS: readonly string[] = [
  '要望',
  'ようぼう',
  '追加して',
  '作って',
  'つくって',
  '欲しい',
  'ほしい',
  '実装して',
  '改善して',
  '対応して',
];

/** ヘルプ (何ができるか) マーカー。 */
export const HELP_MARKERS: readonly string[] = [
  '何ができる',
  'なにができる',
  'できること',
  '使い方',
  'つかいかた',
  'へるぷ',
  'ヘルプ',
  'help',
];

/** 既定のクイック返信。 */
const DEFAULT_SUGGESTIONS: readonly string[] = [
  '何ができる？',
  '組織の体制を教えて',
  '税務試算を開いて',
];

/** 感情の吐露を示すマーカー (カウンセリングエンジンへ橋渡しする)。 */
export const EMOTION_MARKERS: readonly string[] = [
  'つらい',
  '辛い',
  'しんどい',
  '疲れた',
  'つかれた',
  '悲しい',
  'かなしい',
  '不安',
  'ふあん',
  '眠れない',
  'ねむれない',
  '落ち込',
  'おちこ',
  'イライラ',
  'いらいら',
  '腹が立',
  'むかつく',
  '寂しい',
  'さみしい',
  'さびしい',
  '嬉しい',
  'うれしい',
  '楽しい',
  'たのしい',
  '気分が重い',
  'やる気が出ない',
  'ストレス',
  'すとれす',
];

/** 文字列中にマーカー群のいずれかが含まれるか。 */
function containsAny(text: string, markers: readonly string[]): boolean {
  for (const m of markers) {
    if (text.includes(m)) return true;
  }
  return false;
}

/**
 * 特殊意図 (組織 / 要望 / ヘルプ) を検出する。
 *
 * `haystack` には正規化済みテキストと生テキストを連結したものを渡す想定 —
 * normalizeUtterance は語尾を落とす (例: 「何ができる？」→「何が」) ため、
 * 正規化形のみではマーカーを取りこぼす。
 */
export function detectSpecialIntent(haystack: string): 'org' | 'request' | 'help' | null {
  if (containsAny(haystack, REQUEST_MARKERS)) return 'request';
  if (containsAny(haystack, ORG_MARKERS)) return 'org';
  if (containsAny(haystack, HELP_MARKERS)) return 'help';
  return null;
}

/** serviceId からサービス定義を引く (注入された services から)。 */
export function findService(
  services: readonly ChatService[],
  id: ServiceId | undefined,
): ChatService | undefined {
  // id が undefined のときは何にも一致せず undefined が返る (専用ガード不要)。
  return services.find((s) => s.id === id);
}

/** サービスの担当部署ラベルを解決する (label を話題として組織索引を引く)。
 *  スコアリング型ルーティング (chatOrg.routeTopicScored) で最良候補を選び精度を高める。 */
export function routeForService(org: OrgIndex, service: ChatService | undefined): string {
  if (service === undefined) return routeLabel({});
  return routeLabel(routeTopicScored(org, normalizeUtterance(service.label)).route);
}

/**
 * カウンセリングエンジンの応答をチャット返信へ整形する。
 * 危機時は専門窓口を本文に展開する。画面遷移はしない (気持ちの途中で
 * ページを切り替えない) — 代わりに Emotions ページをクイック返信で提案する。
 */
export function buildCounselReply(text: string, ctx: ChatContext): ChatReply {
  const response = counsel({ note: text });
  const lines: string[] = [response.message, `💡 ${response.suggestion}`];
  // resources は危機時のみ非空 (counseling の契約) なので無条件で展開してよい。
  for (const r of response.resources) {
    lines.push(`📞 ${r.label}: ${r.detail}`);
  }
  lines.push(response.disclaimer);
  return {
    kind: 'counsel',
    // Stryker disable StringLiteral,ArrayDeclaration: 案内文と選択肢の文言 (機能は上の検査で固定済み)
    text: lines.join('\n'),
    routedThrough: routeLabel(routeTopic(ctx.org, '感情')),
    suggestions: response.isCrisis
      ? ['よりそいホットラインとは？', 'Emotionsを開いて']
      : ['Emotionsを開いて', '気分を記録したい', '何ができる？'],
    // Stryker restore StringLiteral,ArrayDeclaration
  };
}

/**
 * ユーザーの 1 メッセージに対する返答を組み立てる (純粋・決定論的)。
 *
 * 判定順: **危機 (最優先・無条件)** → 具体的な書き込み操作 (action) → 計算 →
 * 感情の吐露 (カウンセリング) → 要望 → 組織 → ヘルプ →
 * 案内/説明 (navigate / query) → fallback。
 *
 * - 危機マーカーは何があっても最初に判定する (counseling.ts の安全思想)。
 * - action を要望より先に判定するのは「issue を作って」のような操作動詞
 *   (作って 等) が要望マーカーと重なるため。
 * - 感情マーカーは navigate より優先 (サービス名を含む愚痴でも寄り添いを先に)。
 */
export function replyTo(text: string, ctx: ChatContext): ChatReply {
  // 危機検知 (自傷) と他害衝動は何よりも先 (操作・計算より優先 — counseling.ts の
  // 安全思想)。専門窓口はカウンセリングエンジンの応答に含めて本文へ展開する。
  if (detectCrisis(text) || detectHarmToOthers(text)) {
    return buildCounselReply(text, ctx);
  }

  // 正規化形 + 生テキストの両方をマーカー照合の対象にする (語尾除去対策)。
  const haystack = `${normalizeUtterance(text)}\n${text}`;
  const routed = routeCommand(parseVoiceCommand(text), ctx.capabilities);
  const service = findService(ctx.services, routed.serviceId);
  const through = routeForService(ctx.org, service);

  // service が見つかる ⇒ routed.serviceId は定義済み (findService は id 一致のみ返す)
  // ため、serviceId の重複チェックは持たない (navigateTo は service.id を使う)。
  if (routed.kind === 'action' && service !== undefined) {
    const needs = requiresConfirmation(routed);
    return {
      kind: 'action',
      text:
        // Stryker disable StringLiteral: 案内文 (確認を促す一文と操作名は検査で固定済み)
        `🛠 ${service.label} で「${voiceWriteActionLabel(service.id, routed.action)}」を実行します。` +
        (needs ? '\n⚠ 書き込み操作のため、実行前に確認してください。' : ''),
        // Stryker restore StringLiteral
      navigateTo: service.id,
      intent: routed,
      needsConfirmation: needs,
      routedThrough: through,
      suggestions: ['実行して', 'やめる'],
    };
  }

  // 手取り計算 (純ロジック・即答)。「手取り30万欲しい」のような要望マーカー併発時も
  // 金額付きなら計算を優先する (金額なしの「手取り機能が欲しい」は要望のまま)。
  const calcQuery = parseCalcQuery(text);
  if (calcQuery !== null) {
    const answer = runCalcQuery(calcQuery, undefined, ctx.rates);
    return {
      kind: 'calc',
      text: formatCalcAnswer(answer),
      // Stryker disable StringLiteral,ArrayDeclaration: 案内文と選択肢の文言
      routedThrough: routeLabel(routeTopic(ctx.org, '給与')),
      suggestions: ['税務試算を開いて', '手取り30万に必要な額面は？', '何ができる？'],
      // Stryker restore StringLiteral,ArrayDeclaration
    };
  }

  // 感情の吐露 (つらい/不安/嬉しい 等) と破壊衝動 (壊したい 等) はカウンセリングへ橋渡し。
  // 要望マーカー (欲しい 等) と重なる場合も、感情の言葉が含まれていれば寄り添いを優先。
  if (containsAny(haystack, EMOTION_MARKERS) || detectDestructiveUrge(text)) {
    return buildCounselReply(text, ctx);
  }

  const special = detectSpecialIntent(haystack);

  if (special === 'request') {
    return {
      kind: 'request',
      text:
        // Stryker disable StringLiteral: 受付の案内文 (引用部分は検査で固定済み)
        `📥 機能のご要望として承りました。\n` +
        `「${text.trim()}」\n` +
        `最高戦略責任者 (CSO) 配下のバックログ候補として記録します。次回オーケストレーション・` +
        `ラウンドの計画 (orchestrate dispatch) で着手判断されます。`,
        // Stryker restore StringLiteral
      routedThrough: '要望受付 → 最高戦略責任者 (CSO) → COO',
      suggestions: ['他の要望も伝える', '組織の体制を教えて', '何ができる？'],
    };
  }

  if (special === 'org') {
    return {
      kind: 'org',
      text:
        // Stryker disable StringLiteral: 組織の説明文 (件数は org から差し込むので別途検査)
        `🏢 AI オーケストレーション組織は現在稼働中です。\n` +
        `${orgSummaryLine(ctx.org)}\n` +
        `CEO (人間・オーナー) の方針のもと、COO (Claude) が 5 役員・8 部長・` +
        `${ctx.org.counts.teams} チームを統括し、品質ゲート (型検査・ユニットテスト・verify:all) を` +
        `通過したものだけが出荷されます。`,
        // Stryker restore StringLiteral
      routedThrough: 'COO 直轄',
      suggestions: ['何ができる？', '税務の担当は誰？', '新機能の要望を伝える'],
    };
  }

  if (special === 'help') {
    const count = ctx.services.length;
    const sample = ctx.services.slice(0, 5).map((s) => s.label).join(' / ');
    return {
      kind: 'help',
      text:
        // Stryker disable StringLiteral: できること一覧の説明文 (件数・例示 5 件は検査で固定済み)
        `💁 私は AI オーケストレーション組織のコンシェルジュです。できること:\n` +
        `・${count} のサービス (${sample} など) への案内 —「◯◯を開いて」\n` +
        `・操作の実行 —「GitHub で issue 作って」「カレンダーに予定を入れて」(破壊的操作は確認します)\n` +
        `・手取り計算 —「額面40万の手取りは？」「手取り30万に必要な額面は？」(その場で概算)\n` +
        `・目標のコーチ —「目標を決めたい」で、目標から今日やることまでの計画を一緒に作ります (計画は、この端末に保存します)。計画ができたら、「コーチの使い方」で言い方を案内します\n` +
        `・気持ちの相談 —「疲れた」「不安で眠れない」(寄り添いカウンセリング。つらいときは窓口もご案内)\n` +
        `・サービスの説明 —「◯◯って何？」\n` +
        `・画面の場所 —「カカオはどこ？」(画面の中の面まで行き方を言い、その画面を開きます)\n` +
        `・あなたのことを覚える —「「朝は 9 時から作業する」と覚えて」「何を覚えてる？」「A社について覚えてる？」「2 番を忘れて」(この端末の中だけ。AI へは、自由な質問に関係しそうなときだけ中身を見せて尋ね、選んだときだけ送ります)\n` +
        `・調べて送る —「今月の売上を Slack の #general に送って」で数字を調べ、「今日の用事を #general に送って」で用事をまとめ (「(アドレス) 宛のメールの下書きにして」なら下書きに・「Notion のページにして (親のページのリンク)」なら Notion のページに)、送る中身を見せてから確認して送ります\n` +
        `・今日の用事 —「おはよう」「今日の用事」で、近い期限・今やること・覚えていることの件数を言い、その画面をボタンで開けます (この端末の中だけ)\n` +
        `・覚えたことからの案内 —「おすすめは？」で、覚えたことに書いてある近い日付と、関係しそうな画面を案内します (この端末の中だけ)\n` +
        `・組織の状態 —「体制を教えて」\n` +
        `・機能要望の受付 —「◯◯が欲しい」(オーケストレーションのバックログ候補に記録)`,
      routedThrough: 'COO 直轄',
        // Stryker restore StringLiteral
      suggestions: DEFAULT_SUGGESTIONS,
    };
  }

  // 画面の場所 (「カカオはどこ？」)。「どこ」と尋ねたとき・画面の中の面が合ったとき・画面の名前が
  // 読めなかったときだけ索引で答える —— 「GitHubを開いて」のように名前で読めた案内は下の経路のまま。
  const hits = findInApp(text, ctx.knowledge ?? [], 3, ctx.preferred ?? []);
  const top = hits[0];
  // 「どこ」も面も無く名前だけが読めなかったときは、1 位が 2 位より高いときだけ案内する
  // (「AIについて教えて」のように同点で割れる問いは、案内せずに下の経路 (自由質問) へ渡す)。
  // Stryker disable next-line ConditionalExpression: top が無ければ hits[1] も無く、下の if が top を検める (等価)。
  const unique = top !== undefined && (hits[1] === undefined || top.score > hits[1].score);
  if (top !== undefined && (asksWhere(text) || top.view !== null || (service === undefined && unique))) {
    const others = hits.slice(1).map((h) => h.view?.label ?? h.entry.label);
    return {
      kind: 'navigate',
      text: whereAnswer(top) + (others.length > 0 ? `\nほかの候補: ${others.join(' / ')}` : ''),
      navigateTo: top.entry.id,
      ...(top.view !== null ? { navigateView: top.view.key } : {}),
      routedThrough: routeForService(ctx.org, top.entry),
      suggestions: [...others.map((o) => `${o}はどこ？`), '何ができる？'],
    };
  }

  if (routed.kind === 'query' && service !== undefined) {
    return {
      kind: 'service-info',
      text: `ℹ️ ${service.label}: ${service.description}\nページを開いて詳細を確認できます。`,
      navigateTo: service.id,
      routedThrough: through,
      suggestions: [`${service.label}を開いて`, '何ができる？'],
    };
  }

  // Stryker disable StringLiteral,ConditionalExpression: 案内文。分岐は query が先に返るため単独では観測不能
  if (routed.kind === 'navigate' && service !== undefined) {
    return {
      kind: 'navigate',
      text: `🧭 ${service.label} へご案内します。`,
  // Stryker restore StringLiteral,ConditionalExpression
      navigateTo: service.id,
      routedThrough: through,
      suggestions: ['他のサービスも見る', '何ができる？'],
    };
  }

  return {
    kind: 'fallback',
    text:
      // Stryker disable StringLiteral: 解釈できなかったときの案内文
      `🤔 うまく解釈できませんでした。サービス名 (例: 税務試算 / GitHub / 売上集計) を含めるか、` +
      `「何ができる？」と聞いてください。Ollama 接続時は自由質問にもお答えします。`,
      // Stryker restore StringLiteral
    routedThrough: 'COO 直轄',
    suggestions: DEFAULT_SUGGESTIONS,
  };
}
