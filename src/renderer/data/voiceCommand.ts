/**
 * 音声コマンド・コア (round 83) — 「全機能を話しかけるだけで進行するシステム」の中核。
 *
 * 本モジュールは **純粋ロジック (IO なし)** で、テキスト化済みの発話文字列を
 * 「意図 (intent)」へ解析し、実在の serviceId / action へルーティングする。
 * 実際の音声認識 (Web Speech API) は後続の薄いアダプタが担当し、ここには関与しない。
 *
 * パイプライン:
 *   発話文字列
 *     → normalizeUtterance()  正規化 (全角→半角 / カタカナ→ひらがな / 敬語・空白除去)
 *     → parseVoiceCommand()   意図解析 ({ kind, serviceId?, action?, params?, confidence })
 *     → routeCommand()        実在の serviceId/action へ解決 (曖昧なら候補リスト)
 *     → requiresConfirmation() 破壊的/外部送信/課金系は確認必須 (安全側)
 *     → disambiguate()        複数候補時の絞り込み
 *
 * SERVICE_IDS と整合させるため serviceId.ts を import する (変更はしない)。
 */

import { SERVICE_IDS, isServiceId, type ServiceId } from '../../shared/serviceId';

// ---------------------------------------------------------------------------
// 型
// ---------------------------------------------------------------------------

/** 解析された意図の種類。 */
export type IntentKind = 'navigate' | 'action' | 'query' | 'unknown';

/** parseVoiceCommand / routeCommand が返す意図。 */
export interface VoiceIntent {
  readonly kind: IntentKind;
  /** 解決済みサービス (navigate / action / query で設定)。 */
  readonly serviceId?: ServiceId;
  /** action 種別 (kind==='action' のとき)。例: 'create-issue'。 */
  readonly action?: string;
  /**
   * 発話から取り出した欄 (`extractWriteParams`・パス 507)。書き込みの必須欄
   * (`shared/voiceWriteRequirements.ts` の台帳) はここから来る。取れた欄だけを持ち、
   * 1 つも無ければ欄ごと無い。2026-10-08 まで「将来拡張用; 現状は最小限」と書かれたまま
   * 1 度も設定されず、確認の窓は死んだ UI だった。
   */
  readonly params?: Readonly<Record<string, string>>;
  /** 0..1。マッチの確からしさ。unknown は 0。 */
  readonly confidence: number;
  /** 複数サービスがマッチした場合の候補 (曖昧)。 */
  readonly candidates?: readonly ServiceId[];
}

// ---------------------------------------------------------------------------
// 正規化
// ---------------------------------------------------------------------------

/** カタカナ → ひらがな (1 文字単位; 半角ｶﾅは先に NFKC で全角化される)。 */
function katakanaToHiragana(s: string): string {
  // U+30A1..U+30F6 を 0x60 引いて U+3041..U+3096 へ。長音符ーは対象外で残す。
  return s.replace(/[ァ-ヶ]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60),
  );
}

/** 文末の敬語・丁寧表現を落とす (「〜してください」「〜して」「〜を」など)。 */
const POLITE_SUFFIXES: readonly string[] = [
  'をお願いします',
  'お願いします',
  'をおねがいします',
  'おねがいします',
  'してください',
  'してくれ',
  'してね',
  'してよ',
  'できますか',
  'できる',
  'ください',
  'ちょうだい',
  'しといて',
  'しておいて',
  'たいです',
  'たい',
  'ますか',
  'ですか',
  'でしょうか',
  'なのか',
];

function stripPoliteSuffixes(s: string): string {
  let out = s;
  // 末尾から繰り返し剥がす。
  let changed = true;
  while (changed) {
    changed = false;
    for (const suf of POLITE_SUFFIXES) {
      if (out.length > suf.length && out.endsWith(suf)) {
        out = out.slice(0, out.length - suf.length);
        changed = true;
        break;
      }
    }
  }
  return out;
}

/**
 * 発話文字列を正規化する。
 * - NFKC で全角英数記号 / 半角カナを正規化
 * - 小文字化
 * - カタカナ → ひらがな
 * - 空白・句読点・記号を除去
 * - 末尾の敬語表現を除去
 */
export function normalizeUtterance(text: string): string {
  if (typeof text !== 'string') return '';
  let s = text.normalize('NFKC').toLowerCase();
  s = katakanaToHiragana(s);
  // 空白・句読点・約物を除去 (英数字とひらがな・漢字・長音符は残す)。
  // Stryker disable next-line Regex: 文字クラスの個々の約物は等価変異が多発。除去「ロジック」は実テストで撃墜。
  s = s.replace(/[\s、。．，！？!?「」『』（）()・,.\-_/\\:;~〜＋"'`]+/g, '');
  s = stripPoliteSuffixes(s);
  return s;
}

// ---------------------------------------------------------------------------
// サービス別名辞書
// ---------------------------------------------------------------------------

/**
 * serviceId → 別名 (正規化後の表記)。SERVICE_IDS と整合。
 * 音声認識 (Web Speech API) の出力は漢字混じりになるため、漢字・ひらがな・
 * カタカナ・英語表記をすべて含める。比較は normalizeUtterance を通した形
 * (小文字・カタカナ→ひらがな・記号なし; 漢字はそのまま) で行われるため、
 * カタカナ別名はここでもひらがなで記述する。
 *
 * 注: 大量の文字列リテラル辞書のため StringLiteral / ArrayDeclaration mutation は
 * block-level disable する (罠#2)。マッチ「ロジック」自体は実テストで撃墜する。
 */
const SERVICE_ALIASES: Readonly<Record<ServiceId, readonly string[]>> = {
  home: ['ほーむ', 'とっぷ', 'top', 'home'],
  charts: ['ぐらふ', 'かしか', 'ちゃーと', 'graph', 'chart', 'おれせん', 'えんぐらふ', 'れーだー'],
  village: ['むら', 'village', 'ゔぃれっじ', 'どうぶつのもり', 'aiのむら', 'えーあいのむら'],
  docstudio: ['しょるい', 'しょるいすたじお', '書類', 'けいやくしょ', 'ていかん', 'しゅうぎょうきそく'],
  cursor: ['cursor', 'かーそる', 'かーそるairi', 'えでぃた'],
  github: ['github', 'ぎっとはぶ', 'ぎっと'],
  wordpress: ['wordpress', 'わーどぷれす', 'wp'],
  atlassian: ['atlassian', 'あとらしあん', 'jira', 'じら', 'confluence', 'こんふるえんす'],
  notion: ['notion', 'のーしょん'],
  drive: ['googledrive', 'gどらいぶ', 'どらいぶ', 'drive', 'ぐーぐるどらいぶ'],
  'google-analytics': ['googleanalytics', 'ぐーぐるあなりてぃくす', 'あなりてぃくす', 'analytics', 'ga4', 'あくせす解析', 'ほうもんしゃすう', '訪問者数'],
  calendar: ['googlecalendar', 'かれんだー', 'calendar', '予定', 'よてい', 'すけじゅーる'],
  gmail: ['gmail', 'じーめーる', 'めーる', 'mail', 'メール'],
  slack: ['slack', 'すらっく'],
  canva: ['canva', 'きゃんば'],
  skills: ['skills', 'すきる', 'skill'],
  security: ['security', 'せきゅりてぃ', '安全', 'あんぜん'],
  cloudflare: ['cloudflare', 'くらうどふれあ'],
  emotions: ['emotions', '感情', 'かんじょう', 'えもーしょん', '気分', 'きぶん'],
  ollama: ['ollama', 'おらま', 'ろーかるllm'],
  kpi: ['kpi', 'けーぴーあい', 'bep', '損益分岐', 'そんえきぶんき'],
  stocks: ['stocks', '株価', '株', 'かぶか', 'かぶ', 'stock', '証券', 'しょうけん'],
  business: ['事業ダッシュボード', '事業だっしゅぼーど', 'じぎょうだっしゅぼーど', 'びじねすだっしゅぼーど', 'だっしゅぼーど', '事業', 'じぎょう'],
  teamradar: ['チームレーダー', 'ちーむれーだー', 'teamradar', 'れーだー'],
  talent: ['じんざいいくせい', '人材育成', 'いくせい', 'そしきびょう', 'とうよう', 'ろーどまっぷ'],
  grok: ['ぐろっく', 'ぐろっくえーあい', 'grok', 'ぐろく', 'xai', 'えっくすえーあい'],
  'daily-checks': ['まいにちのてんけん', '毎日の点検', 'てんけん', '点検', 'にちじょうてんけん', '日常点検', 'ちぇっくりすと', 'チェックリスト'],
  projects: ['ぷろじぇくとかんり', 'プロジェクト管理', 'ぷろじぇくと', 'プロジェクト', 'がんとちゃーと', 'ガントチャート', 'こうていひょう', '工程表'],
  'fund-plan': ['しきんけいかく', '資金計画', 'さんねんのしきんけいかく', '3年の資金計画', 'げんきんのけいかく', '現金の計画'],
  resume: ['りれきしょ', '履歴書', 'りれきしょをつくる', '履歴書を作る', 'りれきしょさくせい', '履歴書作成'],
  'product-cost': ['しなのげんか', '品の原価', 'げんかけいさん', '原価計算', 'しいれのきろく', '仕入れの記録', 'あらり', '粗利'],
  food: ['しょくひん', '食品', 'いんしょくてん', '飲食店', 'れしぴげんか', 'レシピ原価', 'げんかりつ', '原価率', 'えいせいかんり', '衛生管理', 'えいぎょうきょか', '営業許可'],
  claims: ['くれーむいちじたいおう', 'クレーム一次対応', 'くれーむ', 'クレーム', 'かすはら', 'カスハラ', 'くじょう', '苦情'],
  watch: ['みはりあしすたんと', '見張りアシスタント', 'みはり', '見張り', 'しゅうじれぽーと', '週次レポート', 'へんしんのしたがき', '返信の下書き'],
  vrio: ['ぶりお', 'ぶりおぶんせき', 'vrio', 'じんじひょうか', '人事評価', 'きかくひょうか', '企画評価'],
  mentor: ['かうんせらー', 'せんぞくかうんせらー', '専属カウンセラー', 'めんたー', 'mentor', 'counselor', 'そうだんやく'],
  hydroponics: ['すいこうさいばい', '水耕栽培', '水耕', 'ようえき', '養液', 'ようえきかんり', 'ec', 'ph', 'ざっしょく', '植物工場', 'hydroponics', 'ようほう', '養蜂', 'はちみつ', 'ようしょく', '養殖'],
  templates: ['テンプレート', 'てんぷれーと', 'templates', '雛形', 'ひながた', 'template'],
  library: ['ライブラリ', 'らいぶらり', 'library', '資料', 'しりょう'],
  settings: ['設定', 'せってい', 'settings', 'こんふぃぐ', 'setting'],
  'real-estate': ['不動産投資', 'ふどうさんとうし', '不動産', 'ふどうさん', 'realestate'],
  'mutual-funds': ['投資信託', 'とうししんたく', 'ふぁんど', 'mutualfunds', '信託', 'しんたく'],
  quality: ['品質ダッシュボード', '品質', 'ひんしつ', 'quality', 'くおりてぃ'],
  'microsoft-365': ['microsoft365', 'まいくろそふと', 'office365', 'おふぃす', 'ms365'],
  dropbox: ['dropbox', 'どろっぷぼっくす'],
  salesforce: ['salesforce', 'せーるすふぉーす'],
  discord: ['discord', 'でぃすこーど'],
  asana: ['asana', 'あさな'],
  linear: ['linear', 'りにあ'],
  sentry: ['sentry', 'せんとり'],
  shopify: ['shopify', 'しょっぴふぁい'],
  stripe: ['stripe', 'すとらいぷ'],
  line: ['line', 'らいん'],
  storage: ['ストレージ最適化', 'すとれーじ', 'storage', '容量', 'ようりょう'],
  'tax-accountant': ['税理士', 'ぜいりし'],
  'labor-consultant': ['社労士', 'しゃろうし', '社会保険労務士', 'しゃかいほけんろうむし'],
  lawyer: ['弁護士', 'べんごし'],
  'judicial-scrivener': ['司法書士', 'しほうしょし'],
  'admin-scrivener': ['行政書士', 'ぎょうせいしょし'],
  'sme-consultant': ['中小企業診断士', 'ちゅうしょうきぎょうしんだんし', '診断士', 'しんだんし'],
  'patent-attorney': ['弁理士', 'べんりし'],
  cpa: ['公認会計士', 'こうにんかいけいし', '会計士', 'かいけいし', '監査', 'かんさ'],
  base: ['base', 'べーす'],
  netsea: ['netsea', 'ねっしー'],
  'super-delivery': ['すーぱーでりばりー', 'superdelivery'],
  topseller: ['topseller', 'とっぷせらー'],
  a8net: ['a8net', 'a8', 'えーはちねっと'],
  'ai-blogkun': ['aiぶろぐくん', 'ぶろぐくん', 'blogkun'],
  moneyforward: ['マネーフォワード', 'まねーふぉわーど', 'moneyforward', 'まねーふぉーわーど'],
  amazon: ['amazon', 'あまぞん'],
  'amazon-associates': ['amazonあそしえいと', 'あまぞんあそしえいと', 'あそしえいと'],
  sales: ['売上集計', '売上高', '売上', 'うりあげだか', 'うりあげしゅうけい', 'うりあげ', 'せーるす', 'sales'],
  team: ['チーム管理', 'ちーむかんり', 'チーム', 'ちーむ', 'team', 'めんばー'],
  youtube: ['youtube', 'ゆーちゅーぶ'],
  overview: ['経営サマリー', '経営さまりー', 'けいえいさまりー', 'さまりー', 'overview', '税引後利益', 'ぜいびきごりえき', '利益', 'りえき', '経営', 'けいえい'],
  coconala: ['ここなら', 'coconala'],
  tiktok: ['tiktok', 'てぃっくとっく'],
  tax: ['税務試算', '税務', 'ぜいむ', '税金', 'ぜいきん', 'tax', '納税', 'のうぜい'],
  funding: ['資金調達レーダー', '資金調達', 'しきんちょうたつ', 'funding', '融資', 'ゆうし'],
  freee: ['freee', 'ふりー', 'freee会計', '会計', 'かいけい'],
  connectors: ['こねくたー', 'connectors', '自動化', 'じどうか', '連携', 'れんけい', 'ぷらぐいん', 'plugin'],
  linux: ['linux', 'りなっくす', 'しすてむもにたー', 'systemmonitor', 'かーねる', 'kernel'],
  compliance: ['こんぷらいあんす', 'compliance', '法令', 'ほうれい', '確証', 'かくしょう', 'コンプラ', 'こんぷら'],
  obsidian: ['obsidian', 'おぶしじあん', 'おぶしでぃあん', 'vault', 'ばると', 'のーと', 'note', '知識べーす'],
  docker: ['docker', 'どっかー', 'こんてな', 'container', 'いめーじ', 'image', 'こんてなー'],
  assistant: ['assistant', 'あしすたんと', 'えーあい', 'ai', 'ちゃっと', 'chat', 'ちゃっとぼっと', 'こんしぇるじゅ'],
};

// ---------------------------------------------------------------------------
// 動詞 → action / kind 辞書
// ---------------------------------------------------------------------------

interface ActionRule {
  readonly verbs: readonly string[];
  readonly action: string;
}

/**
 * 発話動詞から「アクション種別」を推定するためのルール。
 * SaaS の write 系 action 名 (create-issue / send-message / create-event 等) に対応。
 */
const ACTION_RULES: readonly ActionRule[] = [
  { verbs: ['イシュー', 'いしゅー', 'issue', '課題作', 'かだいつく'], action: 'create-issue' },
  { verbs: ['メッセージ', 'めっせーじ', '送って', 'おくっ', '送信', 'そうしん', '投稿', 'とうこう'], action: 'send-message' },
  { verbs: ['イベント', 'いべんと', '予定作', 'よていつく', '予定登録', 'よていとうろく'], action: 'create-event' },
  { verbs: ['バックアップ', 'ばっくあっぷ', 'backup', '退避', 'たいひ'], action: 'backup' },
  { verbs: ['記録', 'きろく', '入力', 'にゅうりょく', '登録', 'とうろく', 'れこーど'], action: 'record-entry' },
  { verbs: ['削除', 'さくじょ', '消し', 'けし', '消す', 'でりーと', 'delete'], action: 'delete' },
];

/**
 * **発話から生まれうる action の全部。** `ACTION_RULES` から導出するので、
 * 動詞ルールを足せばここも自動で増える (写経ではない)。
 *
 * これを公開しているのは `requiresConfirmation` との**閉包**を検査するため。
 * 実行経路は 2 つあり、どちらも「確認不要」と判定された action を**そのまま実行**する
 * (`VoiceCommandBar` は `phase === 'parsed'` を自動承認、`ChatbotWidget` は
 * `else await runIntent(...)`)。後者は**マイクを要さない**。
 * つまり「発話・入力から生まれうる action」は 1 つ残らず確認必須でなければならない。
 *
 * 今日は 6 つとも `CONFIRM_ACTIONS` に載っているが、この 2 つは別々に手で
 * 保たれている表なので、7 つ目の動詞ルールを足した人が名簿に載せ忘れうる。
 * 既定が fail closed である限り即座の危険ではないが、**既定を戻したい日に
 * 名簿が現実と合っていないと戻せない**。機械で留める
 * (閉包のゲートは `isKnownDangerousAction` を呼ぶ —— 2026-08-31 まで
 * `requiresConfirmation` を呼んでいて、常に `true` なので載せ忘れても
 * 鳴らなかった)。
 */
export const PARSEABLE_ACTIONS: readonly string[] = ACTION_RULES.map((r) => r.action);

/**
 * navigate を示す典型動詞 (正規化後)。これらが含まれれば「表示・移動」の意図。
 * query を示す疑問語 (正規化後)。
 */
const NAVIGATE_VERBS: readonly string[] = [
  '見せ', 'みせ', '見たい', 'みたい', '開い', 'ひらい', '開け', 'ひらけ', '行き', 'いき', '表示', 'ひょうじ', '出し', 'だし', 'ちぇっく', '確認', 'かくにん', '見て', 'みて',
];
const QUERY_MARKERS: readonly string[] = [
  'いくら', 'なんぼ', 'どれくらい', 'どのくらい', '何', 'なに', 'なん', '教え', 'おしえ', '知りたい', 'しりたい',
];

// ---------------------------------------------------------------------------
// 別名マッチ
// ---------------------------------------------------------------------------

/**
 * 正規化済みテキストから、含まれるサービス候補を返す。
 * 複数サービスが一致する場合は全て返す (曖昧)。最長別名一致のサービスを先頭に置く。
 */
export function matchServices(normalized: string): readonly ServiceId[] {
  // 空文字は下のループで何もマッチせず hits 空 → [] が返るため早期 return 不要。
  const hits: { id: ServiceId; aliasLen: number }[] = [];
  for (const id of SERVICE_IDS) {
    const aliases = SERVICE_ALIASES[id];
    let best = 0;
    for (const alias of aliases) {
      // alias は辞書由来で常に非空 (空文字ガードは不要)。
      // `alias.length > best` で同一サービス内の最長一致 (= 最大長) を採る。
      // EqualityOperator (`>` → `>=`) は等価変異: best は最大値計算であり、同長 alias の
      // 再代入は値を変えないため最終 best は不変。
      // Stryker disable next-line EqualityOperator
      if (normalized.includes(alias) && alias.length > best) {
        best = alias.length;
      }
    }
    if (best > 0) {
      hits.push({ id, aliasLen: best });
    }
  }
  // 最長別名一致のサービスを最有力に (長さ降順で安定ソート)。空配列でも安全。
  hits.sort((a, b) => b.aliasLen - a.aliasLen);
  return hits.map((h) => h.id);
}

/** 正規化済みテキストに最初にマッチした action ルールを返す (なければ null)。 */
function matchAction(normalized: string): string | null {
  for (const rule of ACTION_RULES) {
    for (const verb of rule.verbs) {
      // verb は辞書由来で常に非空。
      if (normalized.includes(verb)) {
        return rule.action;
      }
    }
  }
  return null;
}

function containsAny(normalized: string, markers: readonly string[]): boolean {
  for (const m of markers) {
    // m は辞書由来で常に非空。
    if (normalized.includes(m)) return true;
  }
  return false;
}

/**
 * 生発話が疑問文か。正規化で記号が落ちる前に判定する必要があるため raw を受ける。
 * 疑問符 (半角 ? / 全角 ？) を含めば疑問とみなす (音声認識は文中疑問符を稀にしか出さない)。
 */
export function isQuestion(rawText: string): boolean {
  if (typeof rawText !== 'string') return false;
  return rawText.includes('?') || rawText.includes('？');
}

// ---------------------------------------------------------------------------
// 必須欄の取り出し (生の発話から)
// ---------------------------------------------------------------------------

/**
 * **書き込みの必須欄を、生の発話から取り出す** (2026-10-08 · パス 507)。
 *
 * `normalizeUtterance` は引用符・`#`・`/` を落とすので、欄の値は**正規化の前**の文から取る
 * (`isQuestion` が生の文を受けるのと同じ理由)。取り出す形は 3 つだけで、どれも口で言える物:
 *
 * | 形 | 欄 | 例 |
 * | --- | --- | --- |
 * | 引用 「…」『…』“…” "…" の中身 (最初の 1 つ) | 本文 (`text` / `title` / `note`) | 不動産に「物件 A を内見」を記録して |
 * | `#channel` (全角 ＃ は NFKC で #) | Slack の `channel` | slack の #general に「おはよう」を送って |
 * | `owner/repo` (`github.com/owner/repo` でも) | GitHub の `owner` / `repo` | github の hiroto1977/- に「落ちる」を issue にして |
 *
 * 日時 (`calendar/create-event` の `start` / `end`) は取り出さない —— 「明日 10 時」の解釈は
 * 曖昧で、**誤った日時で予定を作るほうが、断るより悪い**。その action は今までどおり
 * `voiceWriteRefusal` が断り、画面で入力するよう案内する。
 *
 * 取れた欄だけを返す (部分でもよい —— 足りない物は `voiceWriteRefusal` が名指しする)。
 * 1 つも取れなければ `undefined` で、欄を持たない intent は今までと同じ形になる。
 * **2026-10-08 まで `VoiceIntent.params` は 1 度も設定されず**、音声とチャットの確認
 * (alertdialog) はどの発話からも届かない死んだ UI だった (パス 506 の実測)。
 */
const QUOTE_PAIRS: readonly (readonly [string, string])[] = [
  ['「', '」'],
  ['『', '』'],
  ['“', '”'],
  ['"', '"'],
];

/**
 * 発話の**閉じている引用の範囲**を、左から右へ重ならないように (T-183 · 中身は `start` 以上 `end` 未満)。
 * 開き記号が先に現れた引用がその範囲を取り、中に別の種類の記号があっても読み直さない (入れ子にしない)。
 * 閉じ記号が**これより後ろに無い**と分かった対は覚えて再び走査しない (2026-10-16 · パス 524 · threat: T-082 ——
 * 開き記号だけを 2 万個並べた発話は開き記号ごとに末尾まで走査し直し、1.5 秒かかった)。
 *
 * **`quotedSpan` (本文を取る) と `outsideQuotes` (送り先を取る) は同じ範囲を使う** (T-183): 以前は
 * `quotedSpan` が先頭の開き記号から取り、`outsideQuotes` が引用の種類ごとに順に塗りつぶしていたので、
 * 種類が混ざると 2 つの「引用の中」が食い違い (`“#evil 「” x」` —— 本文は `#evil 「`、塗りつぶしは
 * `「…」` を先に取って `“` の閉じを消す)、**本文の中の `#evil` が送り先になった**。
 */
function quoteSpans(raw: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  const noCloserAfter = new Set<string>();
  let skipTo = 0;
  for (const [i, ch] of raw.split('').entries()) {
    if (i < skipTo) continue;
    const pair = QUOTE_PAIRS.find(([open]) => open === ch);
    if (pair === undefined || noCloserAfter.has(pair[1])) continue;
    const end = raw.indexOf(pair[1], i + 1);
    if (end === -1) noCloserAfter.add(pair[1]);
    if (end === -1) continue;
    spans.push({ start: i + 1, end });
    skipTo = end + 1;
  }
  return spans;
}

/**
 * 最初に**閉じている**引用の中身 (前後の空白は落とす)。空の引用は飛ばして
 * 次を探す —— `「」と「x」` は `x`。無ければ `null`。
 */
export function quotedSpan(raw: string): string | null {
  for (const { start, end } of quoteSpans(raw)) {
    const value = raw.slice(start, end).trim();
    if (value !== '') return value;
  }
  return null;
}

/**
 * チャンネル名の後ろに続く助詞・動詞。`\p{L}` は仮名も数えるので、これが無いと日本語は
 * 名前と続けて書かれた文の残りを飲み込む (パス 508 の実測: `#generalにこんにちはと送って`
 * → `#generalにこんにちはと送って`、引用つきでも `#generalに`)。確認はその値を見せるが、
 * 見せる物が誤っていれば確認の意味が無い。名前の**先頭**では切らない (`#にほん` の `に` で空に
 * なるのを防ぐ)。`も` `の` `は` は名前の中にも現れるので入れない (`#もくもく` を切らない)。
 */
const CHANNEL_BOUNDARIES = ['に', 'へ', 'で', 'と', 'を', '送', '投稿'] as const;

function channelName(found: string): string {
  let name = found;
  for (const b of CHANNEL_BOUNDARIES) {
    const at = name.indexOf(b, 1);
    if (at !== -1) name = name.slice(0, at);
  }
  // 名前は必ず 1 字以上残る (境界は先頭の字より後ろでしか切らない) —— 空の名前は作られない。
  return `#${name}`;
}

/** `#general` / `＃一般` → `#general` / `#一般` (Slack は名前に `#` を付けた形を受ける)。 */
export function channelToken(raw: string): string | null {
  const m = /#([\p{L}\p{N}_-]+)/u.exec(raw.normalize('NFKC'));
  return m === null ? null : channelName(m[1]!);
}

/** 発話に現れるチャンネル名をすべて (重複は 1 つに)。 */
export function channelTokens(raw: string): readonly string[] {
  const names = [...raw.normalize('NFKC').matchAll(/#([\p{L}\p{N}_-]+)/gu)].map((m) => channelName(m[1]!));
  return [...new Set(names)];
}

/**
 * 引用の**中身**を空白で潰した発話 (2026-10-12 · パス 511 · threat: T-006)。
 *
 * 送り先 (`#channel` / `owner/repo`) は**引用の外**から読む。引用の中は送る本文
 * (他人の文の転送であることが多い) で、AI 監査 (パス 511) が再現した ——
 * `slackで「#incident 対応中です」を #general に送って` は送り先を `#incident` と取り、
 * `githubで「foo/bar が落ちる」を hiroto/app の issue にして` は `foo/bar` へ起票しようとした。
 * 確認は本当の送り先を見せるが、**本文が送り先を決めてよい理由は無い**。
 * 長さを保つ (文字ごとに空白へ) ので、引用の外の位置は変わらない。
 */
export function outsideQuotes(raw: string): string {
  // 範囲は `quoteSpans` (本文を取る側と同じ) から。範囲を先に集めて 1 度だけ組む (threat: T-094 · パス 525 ——
  // 対ごとに文字列全体を作り直すと、`「a」` を 5 万個並べた発話は 9.6 秒、10 万個では 36 秒かかった)。
  const parts: string[] = [];
  let copied = 0;
  for (const { start, end } of quoteSpans(raw)) {
    parts.push(raw.slice(copied, start), ' '.repeat(end - start));
    copied = end;
  }
  return parts.join('') + raw.slice(copied);
}

/**
 * `owner/repo`。`github.com/owner/repo` の形を先に見る (そうしないと `github.com` が owner に
 * なる)。素の `owner/repo` は、owner が字を 1 つは含む物だけ —— `10/08` のような日付を
 * 組として取らないため。
 */
export function ownerRepoToken(raw: string): { readonly owner: string; readonly repo: string } | null {
  return ownerRepoTokens(raw)[0] ?? null;
}

/** 発話に現れる `owner/repo` をすべて (同じ組は 1 つに)。`github.com/…` の形が在ればそれだけを見る。 */
export function ownerRepoTokens(raw: string): readonly { readonly owner: string; readonly repo: string }[] {
  const s = raw.normalize('NFKC');
  const urls = [...s.matchAll(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/g)];
  const found =
    urls.length > 0
      ? urls.map((m) => ({ owner: m[1]!, repo: m[2]! }))
      : [...s.matchAll(/(?<![A-Za-z0-9_./-])([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/g)]
          .filter((m) => /[A-Za-z]/.test(m[1]!))
          .map((m) => ({ owner: m[1]!, repo: m[2]! }));
  const seen = new Set<string>();
  return found.filter((t) => {
    const key = `${t.owner}/${t.repo}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** action ごとに、取り出せる欄を集める。取れた物だけを持つ (1 つも無ければ `undefined`)。 */
export function extractWriteParams(raw: string, action: string): Readonly<Record<string, string>> | undefined {
  const out: Record<string, string> = {};
  const quoted = quotedSpan(raw);
  // 送り先は引用の外からだけ読み、2 つ以上なら取らない (= 必須欄が欠けて断られる)。
  const outside = outsideQuotes(raw);
  if (action === 'send-message') {
    const channels = channelTokens(outside);
    if (channels.length === 1) out.channel = channels[0]!;
    if (quoted !== null) out.text = quoted;
  } else if (action === 'create-issue') {
    const repos = ownerRepoTokens(outside);
    if (repos.length === 1) {
      out.owner = repos[0]!.owner;
      out.repo = repos[0]!.repo;
    }
    if (quoted !== null) out.title = quoted;
  } else if (action === 'record-entry') {
    if (quoted !== null) out.note = quoted;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

// ---------------------------------------------------------------------------
// 意図解析
// ---------------------------------------------------------------------------

const UNKNOWN: VoiceIntent = { kind: 'unknown', confidence: 0 };

/**
 * 発話文字列を意図へ解析する。
 *
 * 判定順:
 *   1. 正規化 → 空なら unknown
 *   2. サービス候補を抽出
 *   3. action 動詞があれば kind='action'
 *   4. query マーカーがあり (navigate 動詞が無く) service があれば kind='query'
 *   5. service があれば kind='navigate'
 *   6. いずれも無ければ unknown
 */
export function parseVoiceCommand(text: string): VoiceIntent {
  // 空文字は matchServices=[] / matchAction=null となり下の primary===undefined 分岐で
  // UNKNOWN を返すため、専用の早期 return は不要。
  const normalized = normalizeUtterance(text);
  const services = matchServices(normalized);
  const action = matchAction(normalized);
  const primary = services[0];
  const ambiguous = services.length > 1;

  // service が特定できない場合: service 非依存 action (backup) だけ拾う。
  if (primary === undefined) {
    if (action === 'backup') {
      return { kind: 'action', action: 'backup', confidence: 0.6 };
    }
    return UNKNOWN;
  }

  // action 意図 (動詞 + サービス)。必須欄は生の発話から取る (正規化は引用符を落とす)。
  if (action !== null) {
    const conf = ambiguous ? 0.5 : action === 'backup' ? 0.8 : 0.9;
    const params = extractWriteParams(text, action);
    return {
      kind: 'action',
      serviceId: primary,
      action,
      confidence: conf,
      ...(params === undefined ? {} : { params }),
      ...(ambiguous ? { candidates: services } : {}),
    };
  }

  // query 意図 (疑問 + サービス)。navigate 動詞があれば navigate を優先。
  const navHit = containsAny(normalized, NAVIGATE_VERBS);
  const queryHit = containsAny(normalized, QUERY_MARKERS) || isQuestion(text);
  if (queryHit && !navHit) {
    return {
      kind: 'query',
      serviceId: primary,
      confidence: ambiguous ? 0.5 : 0.7,
      ...(ambiguous ? { candidates: services } : {}),
    };
  }

  // navigate 意図 (サービスのみ / 表示動詞)
  return {
    kind: 'navigate',
    serviceId: primary,
    confidence: ambiguous ? 0.5 : 0.7,
    ...(ambiguous ? { candidates: services } : {}),
  };
}

// ---------------------------------------------------------------------------
// ルーター
// ---------------------------------------------------------------------------

/** routeCommand が参照する実在の能力テーブル。 */
export interface AvailableCapabilities {
  /** 実在する serviceId 集合 (通常 SERVICE_IDS)。 */
  readonly serviceIds: readonly ServiceId[];
  /** serviceId → 実在 action 名集合。未登録のサービスは action 不可。 */
  readonly actions: Readonly<Partial<Record<ServiceId, readonly string[]>>>;
}

/**
 * intent を実在の serviceId / action へ解決する。
 * - serviceId が available.serviceIds に無ければ unknown
 * - action が available.actions[serviceId] に無ければ navigate へ降格 (action は破棄)
 * - 候補が複数残る曖昧ケースは candidates を保持したまま confidence 0.5 で返す
 */
export function routeCommand(
  intent: VoiceIntent,
  available: AvailableCapabilities,
): VoiceIntent {
  // service 非依存 action (backup) はそのまま通す。
  // unknown / serviceId 無しの非 action はここで UNKNOWN へ落ちる。
  if (intent.serviceId === undefined) {
    if (intent.kind === 'action' && intent.action !== undefined) {
      return intent;
    }
    return UNKNOWN;
  }

  const known = new Set<string>(available.serviceIds);
  if (!known.has(intent.serviceId)) {
    return UNKNOWN;
  }

  // 曖昧候補がある場合: available に存在する候補だけへ絞り込む。
  if (intent.candidates !== undefined && intent.candidates.length > 1) {
    const filtered = intent.candidates.filter((c) => known.has(c));
    if (filtered.length === 0) return UNKNOWN;
    if (filtered.length === 1) {
      return resolveResolved(
        { ...intent, serviceId: filtered[0]!, candidates: undefined, confidence: bumpConfidence(intent) },
        filtered[0]!,
        available,
      );
    }
    return {
      ...intent,
      candidates: filtered,
      serviceId: filtered[0]!,
      confidence: 0.5,
    };
  }

  return resolveResolved(intent, intent.serviceId, available);
}

/** 曖昧解消後に confidence を確定値へ引き上げる。 */
function bumpConfidence(intent: VoiceIntent): number {
  return intent.kind === 'action' ? 0.9 : 0.7;
}

/**
 * service が単一に確定した intent を action 有無で最終解決する。
 * serviceId は呼び出し側で確定済みのものを渡す (intent.serviceId と同値)。
 */
function resolveResolved(
  intent: VoiceIntent,
  serviceId: ServiceId,
  available: AvailableCapabilities,
): VoiceIntent {
  // action でない / action 名が無い intent はそのまま返す (副作用なし)。
  if (intent.kind !== 'action' || intent.action === undefined) {
    return intent;
  }
  const actions = available.actions[serviceId];
  if (actions !== undefined && actions.includes(intent.action)) {
    return intent;
  }
  // action が未登録 (またはサービスに action 無し) なら navigate へ降格。
  return {
    kind: 'navigate',
    serviceId,
    confidence: 0.6,
  };
}

// ---------------------------------------------------------------------------
// 確認要否
// ---------------------------------------------------------------------------

/**
 * 破壊的 / 外部送信 / 課金と**分かっている** action の名簿。
 *
 * ## 「確認が要るか」とは別の問いになった (2026-08-31)
 *
 * 2026-08-26 に `requiresConfirmation` の既定が fail closed (= action が在れば
 * 必ず確認) へ倒れた。その時点で、この名簿も下の語幹表も **`requiresConfirmation`
 * の結果を一切変えなくなった** —— どちらに当たっても、当たらなくても `true` である。
 *
 * 実測 (2026-08-31) でそれが出た: `requiresConfirmation` の 6 変異体が全部生き残り、
 * `CONFIRM_ACTIONS.has(action)` を `true` にしても `false` にしても、語幹の
 * ループを丸ごと空にしても、**何も落ちなかった**。死んだ枝は測れない。
 *
 * さらに、この上の注記は「`PARSEABLE_ACTIONS ⊆ CONFIRM_ACTIONS` はゲートが
 * 強制している」と書いていたが、**そのゲートは `requiresConfirmation` を呼んで
 * いた** —— つまり常に `true` が返るので、載せ忘れても鳴らない。
 * **書いてある不変条件を、検査が確かめていなかった。**
 *
 * 直し方: 死んだ枝を `requiresConfirmation` から外し、名簿の主張は
 * `isKnownDangerousAction` という**別の問い**として残す。閉包のゲートは
 * そちらを呼ぶので、載せ忘れが実際に鳴るようになる。
 */
const CONFIRM_ACTIONS: ReadonlySet<string> = new Set([
  'delete',
  'send-message',
  'create-issue',
  'create-event',
  'backup',
  'record-entry',
  'create-pr',
  'pay',
  'checkout',
  'purchase',
  'publish',
]);
const DANGEROUS_STEMS: readonly string[] = [
  'delete',
  'remove',
  'send',
  'pay',
  'buy',
  'purchase',
  'publish',
  'destroy',
  'create',
];

/**
 * intent が実行前に確認を要するか。
 *
 * **判定の単位は `action` の有無**であって `kind` ではない。実行側が見るのが
 * それだからである。2026-08-26 まで冒頭が `kind !== 'action' → false` で、
 * `ChatbotWidget` の実行側は `kind` を見ずに `serviceId` と `action` が在れば
 * invoke していた —— **2 つの門が別々の物を見ていた**。実害は無かった
 * (解析器が navigate に `action` を付けない) が、それは**どこにも書かれて
 * いない不変条件**に依っていた。両側を `action` の有無へ揃える。
 *
 * - `action` が無い → false (実行するものが無い)
 * - **それ以外の `action` → true (fail closed)**
 *
 * 2 行目が 2026-08-26 の変更点。以前は false (= 無確認で実行) だった。
 * 見覚えのない物を無確認で実行する既定は、安全側ではない。
 *
 * 2026-08-31 まで、この間に「名簿にある → true」「危険な語幹を含む → true」の
 * 2 段が挟まっていた。**既定が `true` になった時点でどちらも結果を変えられず**、
 * 変異検査で 6 件が生き残っていた (死んだ枝は測れない)。名簿の主張は
 * `isKnownDangerousAction` へ移した。
 */
/**
 * intent が**実際に invoke されうる**か。
 *
 * 実行経路は 2 つある (`VoiceCommandBar.performIntent` と
 * `ChatbotWidget.runIntent`)。2026-08-26 まで**片方は `kind` を見て、もう片方は
 * 見ていなかった**。さらに `requiresConfirmation` は 3 つ目の基準で判定して
 * いた。3 か所が別々の物を見ている状態では、「確認を求めないなら実行もされない」
 * を誰も保証できない。
 *
 * **1 つの述語にして、3 か所ともここを通す。** そうすれば不変条件は
 * 「`isExecutableIntent(i) && !requiresConfirmation(i)` が空であること」という
 * **1 行の検査**になる。
 */
export type ExecutableIntent = VoiceIntent & { readonly serviceId: ServiceId; readonly action: string };

export function isExecutableIntent(intent: VoiceIntent): intent is ExecutableIntent {
  return (
    intent.kind === 'action' &&
    intent.serviceId !== undefined &&
    intent.action !== undefined &&
    intent.action !== ''
  );
}

export function requiresConfirmation(intent: VoiceIntent): boolean {
  // 空文字と undefined は「実行するものが無い」。実行側の門も同じ形で止まる。
  // それ以外は**すべて確認を要する** (2026-08-26 に fail closed へ倒した)。
  //
  // 名簿と語幹の判定はここから外した (2026-08-31) —— 既定が `true` になった
  // 時点でどちらも結果を変えられず、**死んだ枝**になっていた。名簿の主張は
  // `isKnownDangerousAction` に移してある。
  const action = intent.action;
  return action !== undefined && action !== '';
}

/**
 * その action が、破壊的 / 外部送信 / 課金と**分かっている**ものか。
 *
 * **`requiresConfirmation` とは別の問い。** 確認は 2026-08-26 から全 action に
 * 要る (fail closed) ので、こちらは「要るか」ではなく「名簿と語幹が
 * 追いつけているか」を測るためにある —— 発話から到達できる action
 * (`PARSEABLE_ACTIONS`) が 1 つ残らずここに載ることを、検査が留める。
 *
 * 2 つの表はどちらも手で保たれているので、7 つ目の動詞ルールを足した人が
 * 名簿に載せ忘れうる。既定が fail closed である限りそれは即座の危険では
 * ないが、**既定を戻したい日が来たときに、名簿が現実と合っていないと
 * 戻せない**。合っていることを測り続ける。
 */
export function isKnownDangerousAction(action: string): boolean {
  if (CONFIRM_ACTIONS.has(action)) return true;
  // ヒューリスティック: 破壊的/外部送信を示す語幹を含むなら危険側。
  const lowered = action.toLowerCase();
  for (const stem of DANGEROUS_STEMS) {
    if (lowered.includes(stem)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 曖昧性解消
// ---------------------------------------------------------------------------

/** disambiguate の結果。単一確定なら resolved、未確定なら candidates のみ。 */
export interface DisambiguationResult {
  readonly resolved?: ServiceId;
  readonly candidates: readonly ServiceId[];
}

/** 「いちばんめ」「つぎ」等の序数語で候補を選ぶためのルール。 */
const ORDINAL_MARKERS: readonly { readonly tokens: readonly string[]; readonly index: number }[] = [
  { tokens: ['一番目', 'いちばんめ', '一つ目', 'ひとつめ', '最初', 'さいしょ', '1番目'], index: 0 },
  { tokens: ['二番目', 'にばんめ', '二つ目', 'ふたつめ', '次', 'つぎ', '2番目'], index: 1 },
  { tokens: ['三番目', 'さんばんめ', '三つ目', 'みっつめ', '3番目'], index: 2 },
];

function pickByOrdinal(normalized: string, candidates: readonly ServiceId[]): ServiceId | null {
  for (const rule of ORDINAL_MARKERS) {
    for (const token of rule.tokens) {
      // token は辞書由来で常に非空。
      if (normalized.includes(token)) {
        // 候補数を超える序数 (例: 候補2件で「三番目」) は undefined → null へ畳んで弾く。
        return candidates[rule.index] ?? null;
      }
    }
  }
  return null;
}

/**
 * 複数候補から、追加の発話 (text) で 1 つへ絞り込む。
 * - 入力候補を実在 serviceId のみへ正規化
 * - text の別名一致 (最長優先) で確定を試みる
 * - 別名一致が無ければ序数語 (いちばんめ等) で選択
 * - 1 つに絞れれば resolved、未確定なら絞り込み後 candidates を返す
 */
export function disambiguate(
  text: string,
  candidates: readonly ServiceId[],
): DisambiguationResult {
  const valid = candidates.filter((c) => isServiceId(c));
  // valid.length===1 のみ早期確定。0 件 / 空文字 / 無一致は下のフォールスルーで
  // {candidates: valid} (valid が空なら []) を返すため専用ガードは不要。
  if (valid.length === 1) return { resolved: valid[0]!, candidates: valid };

  const normalized = normalizeUtterance(text);

  // 候補のうち、発話にマッチするものを抽出 (最長別名一致を優先)。
  const matched: { id: ServiceId; len: number }[] = [];
  for (const id of valid) {
    let best = 0;
    for (const alias of SERVICE_ALIASES[id]) {
      // alias は辞書由来で常に非空。最長一致 (= 最大長) を採る。
      // EqualityOperator (`>` → `>=`) は等価変異 (最大値計算のため最終 best は不変)。
      // Stryker disable next-line EqualityOperator
      if (normalized.includes(alias) && alias.length > best) {
        best = alias.length;
      }
    }
    if (best > 0) matched.push({ id, len: best });
  }

  if (matched.length === 0) {
    const ordinal = pickByOrdinal(normalized, valid);
    if (ordinal !== null) return { resolved: ordinal, candidates: valid };
    return { candidates: valid };
  }

  matched.sort((a, b) => b.len - a.len);
  // 最長一致が単独 (1 件 or 2 位と差あり) なら確定。
  if (matched.length === 1 || matched[0]!.len > matched[1]!.len) {
    return { resolved: matched[0]!.id, candidates: valid };
  }
  // 同点複数 → 絞り込んだ候補のみ返す。
  return { candidates: matched.map((m) => m.id) };
}
