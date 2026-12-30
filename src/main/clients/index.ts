import { fetchGithubSnapshot, ACTIONS as GITHUB_ACTIONS } from './github';
import { fetchNotionSnapshot, ACTIONS as NOTION_ACTIONS } from './notion';
import { fetchWordPressSnapshot, ACTIONS as WORDPRESS_ACTIONS } from './wordpress';
import { fetchSlackSnapshot, ACTIONS as SLACK_ACTIONS } from './slack';
import { fetchDriveSnapshot, ACTIONS as DRIVE_ACTIONS } from './drive';
import { fetchCalendarSnapshot, ACTIONS as CALENDAR_ACTIONS } from './calendar';
import { fetchGmailSnapshot, ACTIONS as GMAIL_ACTIONS } from './gmail';
import { fetchCanvaSnapshot, ACTIONS as CANVA_ACTIONS } from './canva';
import { fetchAtlassianSnapshot, ACTIONS as ATLASSIAN_ACTIONS } from './atlassian';
import { fetchSkillsSnapshot, ACTIONS as SKILLS_ACTIONS } from './skills';
import { fetchSecuritySnapshot, ACTIONS as SECURITY_ACTIONS } from './security';
import { fetchCloudflareSnapshot, ACTIONS as CLOUDFLARE_ACTIONS } from './cloudflare';
import { fetchEmotionsSnapshot, ACTIONS as EMOTIONS_ACTIONS } from './emotions';
import { fetchOllamaSnapshot, ACTIONS as OLLAMA_ACTIONS } from './ollama';
import { fetchKpiSnapshot } from './kpi';
import { fetchStocksSnapshot, ACTIONS as STOCKS_ACTIONS } from './stocks';
import { fetchBusinessOpsSnapshot, ACTIONS as BUSINESS_ACTIONS } from './business';
import { fetchTeamRadarSnapshot, ACTIONS as TEAMRADAR_ACTIONS } from './teamradar';
import { fetchTemplatesSnapshot, ACTIONS as TEMPLATES_ACTIONS } from './templates';
import { fetchHomeSnapshot } from './home';
import { fetchVillageSnapshot } from './village';
import { fetchLibrarySnapshot } from './library';
import { fetchSettingsSnapshot } from './settings';
import { fetchRealEstateSnapshot, ACTIONS as REAL_ESTATE_ACTIONS } from './real-estate';
import { fetchMutualFundsSnapshot, ACTIONS as MUTUAL_FUNDS_ACTIONS } from './mutual-funds';
import { fetchChartsSnapshot } from './charts';
import { fetchQualitySnapshot } from './quality';
import { fetchMicrosoft365Snapshot, ACTIONS as MICROSOFT365_ACTIONS } from './microsoft-365';
import { fetchDropboxSnapshot } from './dropbox';
import { fetchSalesforceSnapshot } from './salesforce';
import { fetchDiscordSnapshot } from './discord';
import { fetchAsanaSnapshot } from './asana';
import { fetchLinearSnapshot } from './linear';
import { fetchSentrySnapshot } from './sentry';
import { fetchShopifySnapshot, ACTIONS as SHOPIFY_ACTIONS } from './shopify';
import { fetchStripeSnapshot } from './stripe';
import { fetchLineSnapshot } from './line';
import { fetchStorageSnapshot } from './storage';
import { fetchTaxAccountantSnapshot } from './tax-accountant';
import { fetchLaborConsultantSnapshot } from './labor-consultant';
import { fetchLawyerSnapshot } from './lawyer';
import { fetchJudicialScrivenerSnapshot } from './judicial-scrivener';
import { fetchAdminScrivenerSnapshot } from './admin-scrivener';
import { fetchSmeConsultantSnapshot } from './sme-consultant';
import { fetchPatentAttorneySnapshot } from './patent-attorney';
import { fetchCpaSnapshot } from './cpa';
import { fetchBaseSnapshot } from './base';
import { fetchNetseaSnapshot } from './netsea';
import { fetchSuperDeliverySnapshot } from './super-delivery';
import { fetchTopsellerSnapshot } from './topseller';
import { fetchA8netSnapshot } from './a8net';
import { fetchAiBlogkunSnapshot } from './ai-blogkun';
import { fetchMoneyforwardSnapshot } from './moneyforward';
import { fetchAmazonSnapshot } from './amazon';
import { fetchAmazonAssociatesSnapshot } from './amazon-associates';
import { fetchSalesSnapshot } from './sales';
import { fetchTeamSnapshot } from './team';
import { fetchYoutubeSnapshot } from './youtube';
import { fetchOverviewSnapshot } from './overview';
import { fetchCoconalaSnapshot } from './coconala';
import { fetchTiktokSnapshot } from './tiktok';
import { fetchTaxSnapshot } from './tax';
import { fetchFundingSnapshot } from './funding';
import { fetchFreeeSnapshot } from './freee';
import { fetchConnectorsSnapshot } from './connectors';
import { fetchLinuxSnapshot } from './linux';
import { fetchComplianceSnapshot } from './compliance';
import { fetchObsidianSnapshot } from './obsidian';
import { fetchDockerSnapshot } from './docker';
import { fetchAssistantSnapshot, ACTIONS as ASSISTANT_ACTIONS } from './assistant';
import { fetchDocstudioSnapshot, ACTIONS as DOCSTUDIO_ACTIONS } from './docstudio';
import { fetchCursorSnapshot, ACTIONS as CURSOR_ACTIONS } from './cursor';
import { fetchTalentSnapshot, ACTIONS as TALENT_ACTIONS } from './talent';
import { fetchHydroponicsSnapshot } from './hydroponics';
import { fetchMentorSnapshot } from './mentor';
import { fetchGrokSnapshot } from './grok';
import { fetchVrioSnapshot } from './vrio';
import { fetchWatchSnapshot } from './watch';
import { fetchClaimsSnapshot } from './claims';
import { fetchGoogleAnalyticsSnapshot, ACTIONS as GOOGLEANALYTICS_ACTIONS } from './google-analytics';
import { fetchFoodSnapshot } from './food';
import { fetchDailyChecksSnapshot } from './daily-checks';
import { fetchProjectsSnapshot } from './projects';
import { fetchFundPlanSnapshot } from './fund-plan';
import { fetchProductCostSnapshot } from './product-cost';
import { fetchResumeSnapshot } from './resume';
// SCAFFOLD:ADD_FETCHER_IMPORT_ABOVE
import type { ActionMap, FetchContext } from './types';
import { SERVICE_IDS, type ServiceId } from '../../shared/serviceId';

export type { ServiceId };

export const LIVE_FETCHERS: Record<ServiceId, (ctx: FetchContext) => Promise<unknown>> = {
  home: fetchHomeSnapshot,
  village: fetchVillageSnapshot,
  github: fetchGithubSnapshot,
  wordpress: fetchWordPressSnapshot,
  atlassian: fetchAtlassianSnapshot,
  notion: fetchNotionSnapshot,
  drive: fetchDriveSnapshot,
  calendar: fetchCalendarSnapshot,
  gmail: fetchGmailSnapshot,
  slack: fetchSlackSnapshot,
  canva: fetchCanvaSnapshot,
  skills: fetchSkillsSnapshot,
  security: fetchSecuritySnapshot,
  cloudflare: fetchCloudflareSnapshot,
  emotions: fetchEmotionsSnapshot,
  ollama: fetchOllamaSnapshot,
  kpi: fetchKpiSnapshot,
  stocks: fetchStocksSnapshot,
  business: fetchBusinessOpsSnapshot,
  teamradar: fetchTeamRadarSnapshot,
  templates: fetchTemplatesSnapshot,
  library: fetchLibrarySnapshot,
  settings: fetchSettingsSnapshot,
  'real-estate': fetchRealEstateSnapshot,
  'mutual-funds': fetchMutualFundsSnapshot,
  charts: fetchChartsSnapshot,
  quality: fetchQualitySnapshot,
  'microsoft-365': fetchMicrosoft365Snapshot,
  dropbox: fetchDropboxSnapshot,
  salesforce: fetchSalesforceSnapshot,
  discord: fetchDiscordSnapshot,
  asana: fetchAsanaSnapshot,
  linear: fetchLinearSnapshot,
  sentry: fetchSentrySnapshot,
  shopify: fetchShopifySnapshot,
  stripe: fetchStripeSnapshot,
  line: fetchLineSnapshot,
  storage: fetchStorageSnapshot,
  'tax-accountant': fetchTaxAccountantSnapshot,
  'labor-consultant': fetchLaborConsultantSnapshot,
  lawyer: fetchLawyerSnapshot,
  'judicial-scrivener': fetchJudicialScrivenerSnapshot,
  'admin-scrivener': fetchAdminScrivenerSnapshot,
  'sme-consultant': fetchSmeConsultantSnapshot,
  'patent-attorney': fetchPatentAttorneySnapshot,
  cpa: fetchCpaSnapshot,
  base: fetchBaseSnapshot,
  netsea: fetchNetseaSnapshot,
  'super-delivery': fetchSuperDeliverySnapshot,
  topseller: fetchTopsellerSnapshot,
  a8net: fetchA8netSnapshot,
  'ai-blogkun': fetchAiBlogkunSnapshot,
  moneyforward: fetchMoneyforwardSnapshot,
  amazon: fetchAmazonSnapshot,
  'amazon-associates': fetchAmazonAssociatesSnapshot,
  sales: fetchSalesSnapshot,
  team: fetchTeamSnapshot,
  youtube: fetchYoutubeSnapshot,
  overview: fetchOverviewSnapshot,
  coconala: fetchCoconalaSnapshot,
  tiktok: fetchTiktokSnapshot,
  tax: fetchTaxSnapshot,
  funding: fetchFundingSnapshot,
  freee: fetchFreeeSnapshot,
  connectors: fetchConnectorsSnapshot,
  linux: fetchLinuxSnapshot,
  compliance: fetchComplianceSnapshot,
  obsidian: fetchObsidianSnapshot,
  docker: fetchDockerSnapshot,
  assistant: fetchAssistantSnapshot,
  docstudio: fetchDocstudioSnapshot,
  cursor: fetchCursorSnapshot,
  talent: fetchTalentSnapshot,
  hydroponics: fetchHydroponicsSnapshot,
  mentor: fetchMentorSnapshot,
  grok: fetchGrokSnapshot,
  vrio: fetchVrioSnapshot,
  watch: fetchWatchSnapshot,
  claims: fetchClaimsSnapshot,
  'google-analytics': fetchGoogleAnalyticsSnapshot,
  food: fetchFoodSnapshot,
  'daily-checks': fetchDailyChecksSnapshot,
  projects: fetchProjectsSnapshot,
  'fund-plan': fetchFundPlanSnapshot,
  'product-cost': fetchProductCostSnapshot,
  resume: fetchResumeSnapshot,
  // SCAFFOLD:ADD_FETCHER_ENTRY_ABOVE
};

// Runtime invariant: every SERVICE_ID must have a fetcher.
// This trips at module load (= app start) if a new ID was added to
// SERVICE_IDS but its fetcher was forgotten — surfaces the bug as a
// loud, deterministic crash rather than an opaque "unknown service id"
// at first user interaction.
{
  /*
   * **静的 import で読む。**
   *
   * ここは 2026-08-26 まで `require('../../shared/serviceId')` だった
   * ——「循環 import の面を広げないため」という理由が添えてあったが、
   * `shared/serviceId.ts` は import を 1 つも持たない葉なので循環は起きない。
   *
   * そして実行時 `require()` は**バンドラが書き換えない**。出来上がった
   * `dist-electron/main.js` にはそのまま `require("../../shared/serviceId")`
   * が残り、`dist-electron/` から見て repo の外を指すので解決できない。
   * 実測 (2026-08-26):
   *
   *   electron .  →  App threw an error during load
   *                  Cannot find module '../../shared/serviceId'
   *
   * **デスクトップ版が起動しない。** しかも落ちているのは、まさに
   * 「新しい id にフェッチャを足し忘れたら起動時に大きく落とす」ための
   * 不変条件そのものだった。CI はここを一度も通らない —— smoke は
   * `scripts/screenshot.cjs` を主プロセスにして自前で窓を作り、e2e は
   * ブラウザ版の HTML を読み、release.yml はインストーラを作るが起動はしない。
   */
  for (const id of SERVICE_IDS) {
    if (!Object.hasOwn(LIVE_FETCHERS, id)) {
      throw new Error(
        `[clients] missing LIVE_FETCHERS entry for service "${id}". ` +
          `Add it before shipping — SERVICE_IDS and LIVE_FETCHERS must be in sync.`,
      );
    }
  }
}

/**
 * Services for which **a missing saved credential is not an error**.
 *
 * The name says "local", and most members do read local resources (filesystem,
 * process state). But the set is wider than that: the IPC handlers in main.ts
 * (`fetch:snapshot` and, since pass 267, `action:invoke`) consult it purely to
 * decide whether an absent token should refuse the call. Measured 2026-09-24:
 * **7 of 52 members do read `ctx.token`** (`skills` / `security` / `emotions` /
 * `stocks` / `business` / `teamradar` / `assistant`) — for them a credential is
 * *optional*, not absent. So read this set as "no **saved** credential is
 * required", not as "no network" (pass 452 — the old wording was narrower than
 * the membership, and that matters when deciding whether a service belongs).
 */
/*
 * **LOCAL のうち、保存済みの資格情報を実際に読む 7 件** (2026-10-17 · パス 528 · 狩り 527 H-1)。
 *
 * `main.ts` の `fetch:snapshot` / `action:invoke` は資格情報を読む `getValidToken` を先に呼び、
 * 保管ファイルが読めない (壊れた・上限超え・権限) と**全サービス**を `not_configured` で断る。
 * 資格情報を読まない LOCAL サービス (KPI・テンプレート・人材育成ほか 40 件超) までその不調に
 * 巻き込まれ、しかも復旧口 (`secrets:clear` / `secrets:set`) は読めない保管ファイルを上書きしない
 * 設計 (T-061) で閉じているので、残る道は `app:eraseAll` だけで、それは止まっていた記録まで消す。
 * 読まない物は読まない —— この集合に居ない LOCAL サービスは `getValidToken` を呼ばず token = '' で進む。
 * 集合と `ctx.token` の読み手は `localTokenReaders.test.ts` が双方向に突き合わせる。
 */
export const TOKEN_CONSUMING_LOCAL: ReadonlySet<ServiceId> = new Set<ServiceId>([
  'skills',
  'security',
  'emotions',
  'stocks',
  'business',
  'teamradar',
  'assistant',
]);

/** 保存済みの資格情報を読んでから呼ぶべきサービスか (LOCAL でない物と、LOCAL でも読む 7 件)。 */
export function readsSavedToken(id: ServiceId): boolean {
  return !LOCAL_SERVICES.has(id) || TOKEN_CONSUMING_LOCAL.has(id);
}

export const LOCAL_SERVICES: ReadonlySet<ServiceId> = new Set<ServiceId>([
  'home',
  // 書類スタジオ: テンプレートは renderer 内蔵。認証・ネットワーク不要。
  'docstudio',
  // AIの村: registry.json から renderer 側で導出する全画面シーン。認証不要。
  'village',
  'skills',
  'security',
  'emotions',
  'ollama',
  'kpi',
  'stocks',
  'business',
  'funding',
  'teamradar',
  // 人材育成: 判定はすべて純粋関数、状態は ~/.local/business-hub/。認証・通信なし。
  'talent',
  // 専属カウンセラー: 判断は shared/mentor.ts の純関数、記録は renderer の record store。認証・通信なし。
  'mentor',
  // Grok (xAI) の画面: 鍵は assistant スロット・呼び出しは assistant/chat。自分の通信も認証もない。
  'grok',
  // VRIO 分析: 算定と判定は shared/vrio.ts の純関数、入力は画面の中だけ。認証・通信・保存なし。
  'vrio',
  // 見張りアシスタント: 要約と下書きは shared/watchAssistant.ts の純関数、週ごとの数字は renderer の record store。認証・通信なし。
  'watch',
  // クレーム一次対応: 判定・伏せ字・下書きは shared/claimShield.ts の純関数、記録は renderer の record store。認証・通信なし。
  'claims',
  // 食品の製造販売・飲食店: 原価の計算は renderer の純関数、記録は renderer の record store。認証・通信なし。
  'food',
  // 毎日の点検: 項目と記録は renderer の record store。認証・通信なし。
  'daily-checks',
  // プロジェクト管理: 記録は renderer の record store。認証・通信なし。
  'projects',
  // 3 年の資金計画: 計算は renderer の純関数、計画は renderer の record store。認証・通信なし。
  'fund-plan',
  // 品の原価と仕入れ: 計算は renderer の純関数、記録は renderer の record store (食品の画面と同じ)。認証・通信なし。
  'product-cost',
  // 履歴書: 履歴書は renderer の record store。認証・通信なし。
  'resume',
  'templates',
  'library',
  'settings',
  'real-estate',
  'mutual-funds',
  // 水耕栽培の運転管理: 台帳は shared に在り、記録は renderer の record store。認証・通信なし。
  'hydroponics',
  'charts',
  // ストレージ最適化: Electron main の fs/os でディスク・フォルダ・メモリを実測。認証不要。
  'storage',
  // 士業: 個別の専門家連携で公式 API なし、永続的に snapshot-only。
  'tax-accountant',
  'labor-consultant',
  'lawyer',
  'judicial-scrivener',
  'admin-scrivener',
  'sme-consultant',
  'patent-attorney',
  'cpa',
  // EC 仕入れ/卸/ASP/AI 執筆: 公開 API なし or パートナー限定で snapshot-only。
  /*
   * **`shopify` (2026-09-24 · パス 452)。**
   *
   * 資格情報の宣言を `action` → `none` へ直し、画面から入力欄を外した
   * (7 つのコネクタは `ctx.payload` から**連携先**のトークンを取り、
   * `fetchShopifySnapshotImpl(_ctx)` は引数を無視して STUB を返す ——
   * Shopify 自身の `ctx.token` を読む出荷コードは 0 件)。
   *
   * ★ **ここへ足さないと、欄を外した瞬間に画面が使えなくなる** —— `fetch:snapshot`
   * と `action:invoke` はこの集合に居ないサービスについて「トークン未設定」で
   * 断るので、**読まれない資格情報が「門」として働いていた**。それは
   * 「Shopify の Admin API トークンを預けないと静的な見本すら見せない」形で、
   * しかも預けた鍵は誰も読まない。欄を外すだけだと**開ける手が無くなる**
   * (法則 `escape-hatch-stays-open` の裏返し)。
   * 気付いたのはオントロジーの公理 `actions-need-reader-or-local` で、
   * 「action を持つのに読み手も local でもない書き込みは行き先が無い」と鳴った。
   */
  'shopify',
  'netsea',
  'super-delivery',
  'topseller',
  'a8net',
  'ai-blogkun',
  // クラウド会計 (公式 API はパートナー登録 + OAuth 必須) で snapshot-only。
  'moneyforward',
  // Amazon セラー (SP-API) / アソシエイト: 要パートナー承認で snapshot-only。
  'amazon',
  'amazon-associates',
  // 売上集計: データは renderer の record store に保存、認証不要。
  'sales',
  // チーム管理: メンバーは renderer の record store に保存、認証不要。
  'team',
  // 経営サマリー: 既存機能の集約のみ。認証不要。
  'overview',
  // ココナラ: 公開 API なしで snapshot-only。
  'coconala',
  // TikTok: 公式 API はパートナー審査 + OAuth 前提で snapshot-only。
  'tiktok',
  // 税務試算: 計算のみ・公式ツールへ導線。納付は手動。snapshot-only。
  'tax',
  // コネクター/自動化: 無料(認証不要)カタログの可視化のみ。snapshot-only。
  'connectors',
  // Linux システムモニター: Electron main の `os` から実値を読む。認証不要。
  'linux',
  // コンプライアンス: 確証済み知識の表示のみ。実データは renderer。認証不要。
  'compliance',
  // Obsidian: ローカル Vault (Markdown) の可視化。認証不要。Obsidian の設定から
  // Vault を特定し、ノート数・語数・タグ・内部リンクと Git 連携を集計する (Phase 6)。
  'obsidian',
  // Docker: ローカル Docker Engine の可視化。認証不要。Engine API を unix socket
  // 経由で読み取り専用に集計する (Phase 6)。CLI は起動しない (サブプロセス禁止)。
  'docker',
  // AI アシスタント: ページ表示は認証不要 (会話は Anthropic キー設定時のみ)。
  'assistant',
]);

/** Per-service write-side actions. Each service may register one or more
 *  named actions; renderer invokes them via `serviceHub.invoke()`. */
export const LIVE_ACTIONS: Partial<Record<ServiceId, ActionMap>> = {
  github: GITHUB_ACTIONS,
  notion: NOTION_ACTIONS,
  slack: SLACK_ACTIONS,
  calendar: CALENDAR_ACTIONS,
  atlassian: ATLASSIAN_ACTIONS,
  wordpress: WORDPRESS_ACTIONS,
  gmail: GMAIL_ACTIONS,
  skills: SKILLS_ACTIONS,
  drive: DRIVE_ACTIONS,
  canva: CANVA_ACTIONS,
  security: SECURITY_ACTIONS,
  cloudflare: CLOUDFLARE_ACTIONS,
  emotions: EMOTIONS_ACTIONS,
  ollama: OLLAMA_ACTIONS,
  stocks: STOCKS_ACTIONS,
  business: BUSINESS_ACTIONS,
  teamradar: TEAMRADAR_ACTIONS,
  templates: TEMPLATES_ACTIONS,
  'real-estate': REAL_ESTATE_ACTIONS,
  'mutual-funds': MUTUAL_FUNDS_ACTIONS,
  shopify: SHOPIFY_ACTIONS,
  'microsoft-365': MICROSOFT365_ACTIONS,
  assistant: ASSISTANT_ACTIONS,
  docstudio: DOCSTUDIO_ACTIONS,
  cursor: CURSOR_ACTIONS,
  talent: TALENT_ACTIONS,
  'google-analytics': GOOGLEANALYTICS_ACTIONS,
  // SCAFFOLD:ADD_ACTIONS_ENTRY_ABOVE
};

export { FetchError } from './types';
