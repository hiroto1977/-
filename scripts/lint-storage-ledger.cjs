#!/usr/bin/env node
'use strict';

/*
 * ブラウザに残す物を台帳で固定する (`npm run lint:storage`)。
 *
 * ## なぜ要るのか
 *
 * 2026-08-25、立ち退きの警告に「バックアップを書き出してください」と書いて
 * しまい、**そのバックアップにトークンは入らない**ことを後から見つけた。
 * 直したが、直したのは**文言**であって、**同じ間違いが再び起きる構造**は
 * そのまま残っていた ——
 *
 *   - このアプリが何をどこへ残しているかを**機械が知っている場所が無い**
 *   - 利用者向けの `BACKUP_EXCLUSIONS` は**人が書いた散文**で、
 *     3 行目の「…など**ブラウザ内の設定**」に何が含まれるかは読めない
 *     (実際そこには**プロキシの共有秘密**と**保存先フォルダの許可**が居た)
 *   - 新しい保存先を足しても**何も鳴らない**。資格情報を持つ保存先が
 *     増えても、開示にも、バックアップの範囲にも、立ち退きの説明にも
 *     反映されないまま出荷できる
 *
 * **文言を直すだけでは、次に足す人が同じ穴に落ちる。** 保存先そのものを
 * 台帳にして、**双方向**で照合する。
 *
 * ## 規則
 *
 *   1. 走査が生きている (見つけた保存箇所が床以上)
 *   2. 実在する保存先はすべて台帳にある (**新しい保存先が黙って増えない**)
 *   3. 台帳の保存先はすべて実在する (**消したのに台帳が残らない**)
 *   4. 鍵が定数でない呼び出しは、**その箇所ごと台帳に登録**されている
 *      (静かに飛ばさない —— 飛ばせば「覆っているつもり」になる)
 *   5. 登録された間接呼び出しが実在する (古い登録が残らない)
 *   6. 間接呼び出しが名乗る鍵も台帳にある
 *   7. **バックアップが覆う保存先はちょうど 1 つ**で、それは業務レコードの
 *      データベースである (`EVICTION_RECOVERY` が画面で言っていること)
 *   8. どの行にも「何が入るか」が書いてある
 *   9. **秘密や利用者の書いた物を持つ保存先は、監査報告に名前で載っている**
 *      (`docs/DATA_PROTECTION.md` —— 「漏洩・損壊・消失は防げるか」に答える文書)
 *  12. **入口 (`data/localWrite.ts`) へ流れる鍵は、入口の登録が名乗る鍵に限る (双方向)**
 *      —— 規則 4 の登録は散文で「新しい呼び出し元を足したら鍵をここへ書く」と言っていたが、
 *      2026-09-17 (パス 310) まで 4 つのうち 2 つが書かれておらず、直接の getItem が同じ鍵を
 *      名乗っていたので規則 3 は満たされ、誰も鳴らなかった。呼び出しから鍵を解いて突き合わせる
 *
 * ## 評価は純関数
 *
 * `evaluate({ files })` は読み込み済みの `[{ path, text }]` だけを見る。
 * self-test が合成ソースを流し込めるようにするためで、
 * 「注入できないから試せない枝」を作らないという同日の教訓に従う。
 */

const fs = require('node:fs');
const path = require('node:path');
const { reportTrackedCrossCheck, crossCheckSuffix } = require('./lib/tracked-cross-check.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');
/**
 * **走査の条件** (下の `walk` が使う物そのもの · 2026-09-26 · パス 472)。
 * 根は `src` だが歩くのは `src/renderer` の下だけなので、経路の条件で絞る。
 */
const CROSS_CHECK = {
  roots: ['src'],
  skipDirs: ['__tests__', 'node_modules'],
  accept: (name) => /\.tsx?$/.test(name),
  acceptPath: (rel) => rel.startsWith('src/renderer/'),
};

const SCAN_DIR = path.join(REPO_ROOT, 'src/renderer');

/** 走査が死んで 0 件になったのを「違反なし」と読まないための床。 */
const MIN_SITES = 20;
/**
 * 規則 13 の床: 監査報告から拾えるべき件数の名乗りの数。**実測 (6) に張り付けない** ——
 * 文書を書き直して名乗りを減らすのは正当で、そのたびに落ちる門は「直した日に落ちる門」になる。
 * 守るのは「走査が 1 件も拾えなくなった」だけなので 1 にする (書き方ごとの当たりは self-test の合成標本が見る)。
 */
const MIN_STATED_COUNTS = 1;

/** バックアップが覆う唯一の保存先 (`BackupPanel` が `exportAll()` する物)。 */
const BACKED_UP_STORE = 'business-hub-data';

/**
 * このアプリがブラウザに残す物、すべて。
 *
 * `backedUp` は「`BackupPanel` の書き出しに入るか」。**入らない物が
 * 大半である**ことがこの台帳の要点で、立ち退き (生成元ごと消える) では
 * 入らない物が全部失われる。
 *
 * `sensitive` は「**漏れたら困る物が入るか**」——
 * (a) 資格情報・鍵材料、または (b) **利用者が書いた内容**や業務の記録。
 * ここが真の行は `docs/DATA_PROTECTION.md` に**名前で**載っていなければ
 * ならない。あの文書は「漏洩・損壊・消失は防げるか」に答えるための
 * **在庫表**であり、載っていない保存先は**問われもしない**。
 *
 * 2026-08-25 に突き合わせたら、4 つの IndexedDB のうち**2 つが載っていな
 * かった** —— 書類の blob を平文で持つライブラリと、プロキシの共有秘密を
 * 平文で持つ preferences。sessionStorage は媒体ごと無かった。
 * 配色や銘柄一覧まで載せろという話ではないので、基準を書いて線を引く。
 */
/*
 * 媒体の表示名。**監査報告と突き合わせるために要る。**
 *
 * 規則 9 は「sensitive な保存先が名前で載っているか」を見るが、
 * `service-hub-v4` (Cache Storage) は sensitive でないので**規則 9 では
 * 呼ばれない** —— 2026-08-26 に測ったとき、Cache Storage は
 * `docs/DATA_PROTECTION.md` に**媒体ごと**在庫から抜けていた。
 * 個々の行ではなく**媒体**を数える規則が要る (規則 10)。
 * 在庫の欠落は評価の欠落で、それは行の単位でも媒体の単位でも起きる。
 */
const MEDIUM_LABELS = {
  indexeddb: 'IndexedDB',
  cachestorage: 'Cache Storage',
  localstorage: 'localStorage',
  sessionstorage: 'sessionStorage',
  cookie: 'cookie',
  opfs: 'OPFS',
};

const STORES = {
  // -- IndexedDB --
  'business-hub-data': {
    medium: 'indexeddb',
    holds: '業務レコード (売上・KPI・CRM・不動産 …)',
    backedUp: true,
    sensitive: true,
  },
  'business-hub-vault': {
    medium: 'indexeddb',
    holds: 'API キー・トークン (AES-GCM-256 で封緘)',
    backedUp: false,
    sensitive: true,
  },
  'business-hub-library': {
    medium: 'indexeddb',
    holds: 'ライブラリの書類 (blob・**平文**)',
    backedUp: false,
    sensitive: true,
  },
  'business-hub-preferences': {
    medium: 'indexeddb',
    // **ここに資格情報が居る。** プロキシの共有秘密は平文で入る
    // (`network/proxy.ts` の冒頭に、漏れたときに何が起きるかまで実測済み)。
    // 「ブラウザ内の設定」という括りに埋めてはいけない行。
    holds: 'プロキシ設定 (共有秘密を含む・平文) / 保存先フォルダの許可',
    backedUp: false,
    sensitive: true,
  },

  // -- Cache Storage (Service Worker) --
  // 2026-09-26 (パス 480) に v2 → v3 へ。`activate` は名前の違う古いキャッシュを
  // 捨てるので、**以前の precache が残した `app.html` (生 11.97 MB) を既存の端末から
  // 回収する**ため。回収は disk の都合だけではない —— Cache Storage はオリジンの
  // 保存枠を食い、枠が尽きたときの立ち退きは暗号化されたトークンごと持っていく
  // (`storageDurability.ts` / パス 351)。1 度も開かれていないアプリ本体のために
  // 枠を埋めておくのは、その危険を見返りなく上げることである。
  //
  // 2026-09-26 (パス 485) に v3 → v4 へ。鍵をパスだけで作るようにした (クエリと
  // 断片を落とす) ので、以前の鍵で焼いた写し —— `app.html?fbclid=…` のような
  // クエリ違いが 1 つ 11.8 MB ずつ —— は新しいコードからは読まれも上書きもされない。
  // 実 chromium の実測: クエリ違いの遷移 5 回で同じ 11,831,187 B が 6 つ = 71,024,096 B。
  'service-hub-v4': {
    medium: 'cachestorage',
    /*
     * **同一オリジンの成功応答だけ**が入る。第三者 API の応答 (業務データ・
     * 漏洩調査の結果) が入らないことは `assets/sw.js` の同一オリジンの判定と
     * `src/shared/__tests__/serviceWorker.test.ts` が留めている。
     * ここが `sensitive: true` に変わるとしたら、その 2 つが同時に壊れたとき。
     *
     * install で先読みするのは**小さなシェル 3 件だけ** (index.html / manifest /
     * icon = gzip 合計 9,570 B)。アプリ本体は network-first の fetch ハンドラが
     * **実際に開かれた時点で**焼くので、ここに入るのは利用者が読み込んだ物だけである。
     *
     * **鍵はパスだけ** (パス 485) —— 焼く物の数は公開しているファイルの数で頭打ちになる。
     * クエリを鍵に入れていた頃は、追跡パラメタ 1 つにつきアプリ本体の写しが 1 つ増えた。
     */
    holds: 'アプリシェル (index.html / アイコン / manifest) + 実際に開いたアプリ HTML (パスごとに 1 つ)',
    backedUp: false,
    sensitive: false,
  },

  // -- localStorage --
  'servicehub.recents': { medium: 'localstorage', holds: '最近開いたサービス', backedUp: false },
  'servicehub.favorites': { medium: 'localstorage', holds: 'お気に入りのサービス', backedUp: false },
  'servicehub.plan': { medium: 'localstorage', holds: '料金プランの選択', backedUp: false },
  'servicehub.internalLicense': { medium: 'localstorage', holds: '招待コードの引き換え状態', backedUp: false },
  'servicehub.recordEncryption': {
    medium: 'localstorage',
    // **この salt はバックアップに入らない。** 入らないので、レコード暗号化を
    // 有効にしたまま書き出したバックアップは他の端末で開けない
    // (`BackupPanel` が警告を出す理由)。
    holds: 'レコード暗号化の設定と鍵導出の salt',
    backedUp: false,
  },
  'servicehub.docstudio.v1': { medium: 'localstorage', holds: 'DocStudio の下書き', backedUp: false, sensitive: true },
  'servicehub.teamradar.draft.v1': { medium: 'localstorage', holds: 'Team Radar の下書き', backedUp: false, sensitive: true },
  'servicehub.ollama.endpoint': { medium: 'localstorage', holds: 'Ollama の接続先', backedUp: false },
  'servicehub.ollama.port': { medium: 'localstorage', holds: 'Ollama の待ち受けポート', backedUp: false },
  'servicehub.theme': { medium: 'localstorage', holds: '配色の選択 (ライト / ダーク / OS に合わせる)', backedUp: false },
  'servicehub.design': { medium: 'localstorage', holds: 'デザインの選択 (すっきり / かわいい)', backedUp: false },
  // グーグルアナリティクスの画面で最後に選んだプロパティ ID (数字だけ・秘密ではない · 2026-11-22)。
  'servicehub.googleAnalytics.propertyId': { medium: 'localstorage', holds: 'グーグルアナリティクスで最後に選んだプロパティ ID (数字だけ)', backedUp: false },
  // 期限のカレンダーの設定 (2026-12-10)。法人か個人事業か・決算月・源泉所得税の納め方・済んだ印だけで、名前も金額も入らない。
  // 選び直せば戻るのでバックアップには入れない。消す手は「すべてのデータを削除」。
  'servicehub.deadlines.v1': { medium: 'localstorage', holds: '期限のカレンダーの設定 (事業の形・決算月・源泉所得税の納め方・済んだ印)', backedUp: false },
  // 粗利の目標の開業前の見込み (2026-12-11)。業種のメモ・見込みの粗利率・単価・月の粗利だけで、名前も記録も入らない。
  // 入れ直せば戻るのでバックアップには入れない。消す手は画面の「見込みを消す」と「すべてのデータを削除」。
  'servicehub.goalPlan.v1': { medium: 'localstorage', holds: '粗利の目標の開業前の見込み (業種のメモ・見込みの粗利率・単価・月の粗利)', backedUp: false },
  'servicehub.dailyCheckRest.v1': { medium: 'localstorage', holds: '毎日の点検の定休日 (曜日の番号だけ)', backedUp: false },
  'servicehub.charts.period.v1': { medium: 'localstorage', holds: '「可視化」の連携グラフで選んだ時点のまとめ方 (month / quarter / year の 1 語だけ)', backedUp: false },
  'servicehub.fundCycle.mode.v1': { medium: 'localstorage', holds: '資金計画の「計画と実績の輪」で選んだ呼び方 (pdca / ooda の 1 語だけ)', backedUp: false },
  'servicehub.fundGoal.spread.v1': { medium: 'localstorage', holds: '資金計画の逆算で選んだ、年ごとの動かし方 (even / ramp / later の 1 語か、年ごとの強さの own:0-2-4 の形だけ)', backedUp: false },
  'servicehub.fundGoal.mix.v1': { medium: 'localstorage', holds: '資金計画の逆算の「混ぜる道」で決めた割合の決め方 (選択欄の値 1 つだけ —— `10` / `up20` / `cut:12.5` の形)', backedUp: false },
  'servicehub.consumptionInputs.v1': { medium: 'localstorage', holds: '消費税の欄の入力 (経営サマリーのカードと税務ページ ⑩ / ⑩-3 の売上・仕入の額と選択) と、同じカードの法人税の欄 (資本金・従業員数・繰越欠損金の額)', backedUp: false },
  // 自分の事業の道具箱の選択 (2026-12-16)。選んだ事業の型・条件と、足した・外した道具の鍵だけで、名前も金額も入らない。
  // 選び直せば戻るのでバックアップには入れない。消す手は「すべてのデータを削除」。
  'servicehub.businessKit.v1': { medium: 'localstorage', holds: '自分の事業の道具箱の選択 (事業の型・条件と、足した・外した道具の鍵)', backedUp: false },
  // 暗号化した控えの目印 (いつ・何件・記録の指紋・ファイル名)。記録の中身もパスフレーズも入らない (2026-11-11 · docs/CLOUD_CONTINUITY.md)。
  'servicehub.encryptedCopy.last': { medium: 'localstorage', holds: '暗号化した控えの目印 (書いた時刻・件数・記録の指紋・ファイル名)', backedUp: false },
  // チームレーダーの保存状態 (部署名・メンバーの氏名・軸ごとの 1〜5 評価・付箋)。第三者の人事評価
  // なので sensitive。デスクトップ版は ~/.local/business-hub/team-radar.json (0600) で、こちらは
  // ブラウザ版の置き場 —— 2026-09-09 (パス 118) から fetchSnapshot が読む (それまで書くだけだった)。
  'teamradar.state': { medium: 'localstorage', holds: 'チームレーダーの保存状態 (部署・メンバーの氏名・評価・付箋)', backedUp: false, sensitive: true },
  // 人材育成の入力 (部署ごとの組織病の申告・施策の達成確率・メンバーの STEP)。
  // 部署名と個人名が入るので sensitive。デスクトップ版は
  // ~/.local/business-hub/talent.json (0600) で、こちらはブラウザ版の置き場。
  'servicehub.talent.state.v1': { medium: 'localstorage', holds: '人材育成の入力 (組織病の申告 / 施策 / メンバーの STEP)', backedUp: false, sensitive: true },
  'assistant-history': { medium: 'localstorage', holds: 'アシスタントの会話履歴', backedUp: false, sensitive: true },
  'assistant-theme': { medium: 'localstorage', holds: 'アシスタントの配色', backedUp: false },
  'assistant-provider': { medium: 'localstorage', holds: 'アシスタントの提供元の選択', backedUp: false },
  'chatbot-history': { medium: 'localstorage', holds: 'チャットの会話履歴', backedUp: false, sensitive: true },
  'chatbot-requests': { medium: 'localstorage', holds: 'チャットの要求履歴', backedUp: false, sensitive: true },
  'chatbot-ollama-model': { medium: 'localstorage', holds: 'チャットで使うモデル名', backedUp: false },
  // ゴールコーチの状態 (目標・その理由・障害・使える時間・逆算した計画)。利用者の私的な目標なので sensitive。
  // 外へは送らない (AI を使わない純ロジック)。消す手は会話の「コーチを終了」・「🗑 履歴」・「すべてのデータを削除」。
  'coach-state': { medium: 'localstorage', holds: 'ゴールコーチの目標と計画 (目標・理由・障害・計画)', backedUp: false, sensitive: true },
  'emotions.store': { medium: 'localstorage', holds: '気分の記録', backedUp: false, sensitive: true },
  'stocks.watchlist': { medium: 'localstorage', holds: '銘柄のウォッチリスト', backedUp: false },
  'google-client-id': { medium: 'localstorage', holds: 'Google OAuth のクライアント ID (秘密ではない)', backedUp: false },
  'ms365-client-id': { medium: 'localstorage', holds: 'Microsoft 365 のクライアント ID (秘密ではない)', backedUp: false },

  // -- sessionStorage --
  // **`pkce.verifier` が本物の秘密である。** これを握られると、傍受した
  // 認可コードをトークンへ交換できてしまう (PKCE が防ごうとしている物そのもの)。
  // タブを閉じれば消えるので立ち退きやバックアップの話には乗らないが、
  // **秘密を置く面である**以上、保存先の台帳に載っていないほうがおかしい。
  // 4 つを 1 行にまとめないのは、秘密なのは 1 つだけだからである。
  'pkce.verifier': { medium: 'sessionstorage', holds: 'PKCE の code_verifier (**秘密**)', backedUp: false, sensitive: true },
  'pkce.state': { medium: 'sessionstorage', holds: 'OAuth の state (CSRF 照合用)', backedUp: false },
  'pkce.clientId': { medium: 'sessionstorage', holds: '交換に使うクライアント ID (秘密ではない)', backedUp: false },
  'pkce.redirectUri': { medium: 'sessionstorage', holds: '交換に使う redirect_uri', backedUp: false },
};

/**
 * 鍵が定数でない呼び出し。**静かに飛ばさない。**
 *
 * 走査は呼び出しの場所しか見えず、値が助数関数を通ると追えない。
 * 追えないことを黙って飛ばすと「全部覆った」と読めてしまうので、
 * **どこが追えないか**と**そこへ何が流れるか**を書いて残す。
 */
const INDIRECT_SITES = [
  {
    file: 'src/renderer/App.tsx',
    expr: 'key',
    keys: ['servicehub.recents', 'servicehub.favorites'],
    why: '`loadIds(key)` / `saveIds(key, …)` の助数関数越し。呼び出し元は RECENTS_KEY / FAVORITES_KEY の 2 つだけ。',
  },
  {
    file: 'src/renderer/oauth/pkceSessionHost.ts',
    expr: 'key',
    keys: ['pkce.verifier', 'pkce.state', 'pkce.clientId', 'pkce.redirectUri'],
    why: '`sessionStorage` の口 (置く・読む・消す) は Mamori の外の小さな host 関数 (MG-017)。鍵は pkceSession.mamori が `KEY_PREFIX + k` で組み、`KEYS` は 4 つに固定で、増やすならその配列だけ (同ファイルにそう書いてある)。',
  },
  {
    file: 'src/renderer/data/localWrite.ts',
    expr: 'key',
    keys: ['servicehub.docstudio.v1', 'servicehub.teamradar.draft.v1', 'chatbot-requests', 'google-client-id', 'servicehub.theme', 'servicehub.design', 'coach-state', 'servicehub.encryptedCopy.last', 'servicehub.googleAnalytics.propertyId', 'servicehub.deadlines.v1', 'servicehub.goalPlan.v1', 'servicehub.businessKit.v1', 'servicehub.consumptionInputs.v1', 'servicehub.dailyCheckRest.v1', 'servicehub.charts.period.v1', 'servicehub.fundCycle.mode.v1', 'servicehub.fundGoal.mix.v1', 'servicehub.fundGoal.spread.v1'],
    why:
      '成否を返す共通の入口 (書き 2026-09-06・読み 2026-09-12 パス 160)。鍵は呼び出し元の定数で、通るのは書類スタジオの'
      + '差込値・Team Radar の下書き・チャットの要望 (2026-09-06)・Google のクライアント ID (書きはパス 155・読みはパス 310)・配色の選択 (パス 317・`theme.ts`)・デザインの選択 (2026-09-26・`theme.ts`)・ゴールコーチの目標 (`coachStore.ts`)・暗号化した控えの目印 (2026-11-11・`encryptedCopy.ts`)・グーグルアナリティクスのプロパティ ID (2026-11-22・`googleAnalyticsProperty.ts`)・期限のカレンダーの設定 (2026-12-10・`deadlineStore.ts`)・粗利の目標の開業前の見込み (2026-12-11・`goalPlanStore.ts`)・消費税の欄の入力 (2026-12-18・`consumptionInputs.ts`)・毎日の点検の定休日 (2026-12-18・`dailyCheckRestStore.ts`)・「可視化」のまとめ方 (2026-12-30・`linkedPeriodStore.ts`)・資金計画の輪の呼び方 (2026-12-31・`fundCycleModeStore.ts`)・逆算の混ぜる道の割合の決め方 (2026-12-31・`fundGoalMixStore.ts`)・逆算の年ごとの動かし方 (2026-12-31・同じ `fundGoalMixStore.ts`) の 17 個。'
      + '**新しい呼び出し元を足したら、その鍵をここへ書く** —— `writeLocalJson(key, …)` は鍵を組み立てないので、台帳が唯一の一覧になる。'
      + '2026-09-17 (パス 310) まで後の 2 つが書かれておらず、直接の getItem が同じ鍵を名乗っていたので誰も鳴らなかった ——'
      + ' Google の読みを入口へ寄せた瞬間に「実在しない保存先」として出た。規則 10 が入口の呼び出しから鍵を解いて突き合わせる。',
  },
  {
    file: 'src/renderer/fs/fsaHost.ts',
    // 字面で書くと lint:forbidden が鳴る (ここは保管層ではない) ので組み立てる。
    expr: 'indexedDB' + '.open(DB_NAME)',
    keys: ['business-hub-preferences'],
    why: 'IndexedDB の口 (開く・消す・置く・読む) は Mamori の外の host 関数 (MG-063)。DB の名前は fsa.mamori の `DB_NAME` が持ち、`hostOpenDb(DB_NAME, …)` / `hostDeleteDb(DB_NAME)` の引数で渡る —— host は名前を決めない。同じ DB を proxyHost.ts も開く (そちらは名前を自分で持つ)。',
  },
  {
    file: 'src/renderer/web-shim.ts',
    expr: 'TALENT_STORAGE_KEY',
    keys: ['servicehub.talent.state.v1'],
    why: '`src/shared/talent.ts` の定数を import している。デスクトップ版と読み書きの入口を 1 つにするため、鍵の定義も shared 側に置いた (走査は同一ファイル内の const しか解決しない)。',
  },
  {
    file: 'src/renderer/web-shim.ts',
    expr: 'TEAM_RADAR_STORAGE_KEY',
    keys: ['teamradar.state'],
    why: '`src/shared/teamRadarState.ts` の定数を import している (パス 118)。デスクトップ版と同じ判定・組み立てを shared に置いたので、鍵の定義も shared 側 —— 書く (save-state) と読む (fetchSnapshot) の両方がこの定数を通る。',
  },
];

// --- 走査 -----------------------------------------------------------------

const CONST_RE = /const\s+([A-Za-z_$][\w$]*)\s*=\s*'([^']*)'\s*;/g;
const IDB_OPEN_RE = /indexedDB\.open\(/;
const DB_NAME_RE = /const\s+DB_NAME\s*=\s*'([^']+)'/;
const WEB_STORAGE_RE = /\b(localStorage|sessionStorage)\.(?:setItem|getItem|removeItem)\(/g;
/** 成否を返す入口 (規則 12)。ここへ渡る鍵は登録の一覧と突き合わせる。 */
const ENTRANCE_FILE = 'src/renderer/data/localWrite.ts';
const ENTRANCE_CALL_RE = /\b(?:read|write)Local(?:Json|String)\(/g;

/*
 * ブラウザが生成元ごとに持つ**残る場所**は、この 3 つで終わりではない。
 * 2026-08-26 に測ったら、`caches.open(` も `document.cookie =` も OPFS も
 * 走査の外に在り、renderer に足しても**この門は ✅ を返した** ——
 * 「保存先は台帳どおりです」という文が、3 媒体についてしか真でなかった。
 *
 * Cache Storage は実在する (Service Worker が使う)。しかも 2026-07 に
 * 一度事故っている —— 全 GET を焼いていて第三者 API の応答が平文で
 * 端末に残っていた。直したのは `assets/sw.js` の側だけで、**戻されても
 * 鳴る物が無かった**。台帳へ入れて、媒体ごと数える。
 */
const CACHES_OPEN_RE = /\bcaches\.open\(/g;
/** 代入だけを見る。`document.cookie` の**字面**は XSS の標本にも出る (`securityRange.ts`)。 */
const COOKIE_WRITE_RE = /\bdocument\.cookie\s*=(?!=)/g;
/** OPFS は生成元に 1 つきりなので名前を持たない。台帳では `opfs` と呼ぶ。 */
const OPFS_RE = /\bnavigator\.storage\.getDirectory\(/;

/**
 * `document.cookie = 'name=value; …'` の `name` を取る。
 * 先頭が文字列リテラルでなければ解決しない (→ INDIRECT_SITES 行き)。
 */
function cookieName(text, from) {
  const m = /^\s*['"`]([A-Za-z0-9_.~-]+)=/.exec(text.slice(from, from + 200));
  return m === null ? null : m[1];
}

/**
 * 第 1 引数を切り出す。`[^,)]+` で済ませると `storageKey(k)` の**内側の
 * 括弧**で切れて `storageKey(k` になる (実際にそうなった)。
 * 深さを数えて、深さ 0 の `,` か `)` まで取る。
 */
function firstArg(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) return text.slice(from, i);
      depth -= 1;
    } else if (c === ',' && depth === 0) return text.slice(from, i);
  }
  return text.slice(from);
}
const IMPORT_RE = /import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g;

function localConsts(text) {
  const out = new Map();
  for (const m of text.matchAll(CONST_RE)) out.set(m[1], m[2]);
  return out;
}

/**
 * 呼び出しの場所のファイルを**先に**見る。`LS_KEY` のような名前は複数の
 * ファイルで別の値に使われており、横断の表で引くと取り違える
 * (2026-08-25 に実際に取り違えた —— `LS_KEY` に候補が 3 つ出た)。
 */
function resolveKey(byPath, filePath, text, expr) {
  const e = expr.trim();
  const lit = /^'([^']*)'$|^"([^"]*)"$/.exec(e);
  if (lit !== null) return lit[1] ?? lit[2];
  const local = localConsts(text).get(e);
  if (local !== undefined) return local;
  for (const m of text.matchAll(IMPORT_RE)) {
    const names = m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0].trim());
    if (!names.includes(e)) continue;
    const spec = m[2];
    if (!spec.startsWith('.')) continue;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(filePath), spec));
    for (const cand of [base + '.ts', base + '.tsx', base + '/index.ts']) {
      const t = byPath.get(cand);
      if (t !== undefined) {
        const v = localConsts(t).get(e);
        if (v !== undefined) return v;
      }
    }
  }
  return null;
}

/** `{ found, unresolved, siteCount }` を返す。 */
function scan(files) {
  const byPath = new Map(files.map((f) => [f.path, f.text]));
  const found = new Map(); // name -> Set<medium>
  const unresolved = [];
  let siteCount = 0;
  const add = (name, medium) => {
    if (!found.has(name)) found.set(name, new Set());
    found.get(name).add(medium);
    siteCount += 1;
  };
  for (const f of files) {
    const p = f.path;
    const text = f.text;
    if (IDB_OPEN_RE.test(text)) {
      const m = DB_NAME_RE.exec(text);
      // 字面で書くと lint:forbidden が鳴る (ここは保管層ではない) ので組み立てる。
      if (m === null) unresolved.push({ file: p, expr: 'indexedDB' + '.open(DB_NAME)' });
      else add(m[1], 'indexeddb');
    }
    for (const m of text.matchAll(WEB_STORAGE_RE)) {
      const medium = m[1] === 'localStorage' ? 'localstorage' : 'sessionstorage';
      const arg = firstArg(text, m.index + m[0].length).trim();
      const key = resolveKey(byPath, p, text, arg);
      if (key === null) unresolved.push({ file: p, expr: arg });
      else add(key, medium);
    }
    for (const m of text.matchAll(CACHES_OPEN_RE)) {
      const arg = firstArg(text, m.index + m[0].length).trim();
      const key = resolveKey(byPath, p, text, arg);
      if (key === null) unresolved.push({ file: p, expr: 'caches.open(' + arg + ')' });
      else add(key, 'cachestorage');
    }
    for (const m of text.matchAll(COOKIE_WRITE_RE)) {
      const key = cookieName(text, m.index + m[0].length);
      if (key === null) unresolved.push({ file: p, expr: 'document.cookie =' });
      else add(key, 'cookie');
    }
    if (OPFS_RE.test(text)) add('opfs', 'opfs');
  }
  return { found, unresolved, siteCount };
}

// --- 評価 -----------------------------------------------------------------

/*
 * 規則 11 の在庫 (2026-09-09 · パス 136)。設定画面の「すべてのデータを削除」が消す物の一覧は
 * `src/renderer/security/eraseAll.ts` の `ERASE_*` にあり、台帳の行と**両方向**に突き合わせる。
 * 媒体ごとに一覧が要る —— 台帳に新しい媒体 (cookie / OPFS) の行が現れたら、在庫にも一覧が要る。
 */
const ERASE_SOURCE = 'src/renderer/security/eraseAll.ts';
const ERASE_LIST_BY_MEDIUM = {
  indexeddb: 'ERASE_INDEXEDDB',
  cachestorage: 'ERASE_CACHE_STORAGE',
  localstorage: 'ERASE_LOCAL_STORAGE_KEYS',
  sessionstorage: 'ERASE_SESSION_STORAGE_KEYS',
};

function readEraseSource() {
  const full = path.join(REPO_ROOT, ERASE_SOURCE);
  if (!fs.existsSync(full)) throw new Error('ハードリセットの在庫が消えている: ' + ERASE_SOURCE);
  return fs.readFileSync(full, 'utf8');
}

/**
 * 在庫を扉から読む形 —— `ERASE_X: readonly string[] = pkceSessionKeys()`。鍵を知っているモジュールが
 * 1 つに決まっている媒体は、在庫がその関数を呼ぶ (字面に鍵を写さない)。規則はその関数の持ち主の
 * `INDIRECT_SITES` の登録 (流れる鍵の一覧) から解く —— 登録は規則 4〜6 が実在と台帳に縛っている。
 */
// 鍵の登録 (INDIRECT_SITES) は sessionStorage に触る host の口 (pkceSessionHost.ts) に在る —— 関数 pkceSessionKeys は pkceSession.ts が輸出する (MG-017)。
const ERASE_DELEGATES = { pkceSessionKeys: 'src/renderer/oauth/pkceSessionHost.ts' };

/** `export const ERASE_X: readonly string[] = [ '…', … ]` (か扉の関数) の字面から名前を拾う (無い一覧は載せない)。 */
function parseEraseLists(text, indirect = INDIRECT_SITES) {
  const lists = {};
  for (const listName of Object.values(ERASE_LIST_BY_MEDIUM)) {
    const viaDoor = new RegExp(listName + '\\s*:\\s*readonly string\\[\\]\\s*=\\s*([A-Za-z_]+)\\(\\)').exec(text);
    if (viaDoor !== null) {
      const owner = ERASE_DELEGATES[viaDoor[1]];
      const site = owner === undefined ? undefined : indirect.find((s) => s.file === owner);
      lists[listName] = site === undefined ? [] : [...site.keys];
      continue;
    }
    const m = new RegExp(listName + '\\s*:\\s*readonly string\\[\\]\\s*=\\s*\\[([^\\]]*)\\]').exec(text);
    if (m === null) continue;
    lists[listName] = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  }
  return lists;
}

/**
 * 規則 13 の走査: 監査報告の中で「媒体の表示名 + 数 + 数え方の語」が並ぶ所を全部拾う。
 * 表示名は `MEDIUM_LABELS` から組む (媒体を足せば自動で拾う側に入る)。括弧は全角・半角の両方
 * (見出しは「localStorage（22 キー・…）」の形で書かれている)。
 */
function statedStorageCounts(doc, labels = MEDIUM_LABELS) {
  const byLabel = new Map(Object.entries(labels).map(([medium, label]) => [label, medium]));
  const alternatives = [...byLabel.keys()]
    .sort((a, b) => b.length - a.length)
    .map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp('(' + alternatives.join('|') + ')[ \\t\\u3000]*[（(]?[ \\t\\u3000]*(\\d+)[ \\t\\u3000]*(?:キー|鍵|件|つ|個)', 'g');
  const out = [];
  for (const m of doc.matchAll(re)) {
    const line = doc.slice(0, m.index).split('\n').length;
    out.push({ label: m[1], medium: byLabel.get(m[1]), count: Number(m[2]), line });
  }
  return out;
}

function evaluate(input) {
  const files = input.files;
  const stores = input.stores ?? STORES;
  const indirect = input.indirect ?? INDIRECT_SITES;
  const minSites = input.minSites ?? MIN_SITES;
  // 監査報告の本文。渡されなければ照合しない (self-test が合成を流せるように
  // 純関数のまま置く —— IO は main が持つ)。
  const auditDoc = input.auditDoc;
  const labels = input.labels ?? MEDIUM_LABELS;
  const problems = [];
  const scanned = scan(files);
  const found = scanned.found;
  const unresolved = scanned.unresolved;

  if (scanned.siteCount < minSites) {
    problems.push(
      '保存箇所が ' + scanned.siteCount + ' 件しか見つからない (床 ' + minSites + ') — 走査が壊れている可能性',
    );
  }

  // 2. 実在するのに台帳に無い
  for (const [name, mediums] of found) {
    const row = stores[name];
    if (row === undefined) {
      problems.push(
        '台帳に無い保存先: ' + name + ' (' + [...mediums].join('/') + ') — STORES に足し、開示とバックアップの範囲を見直すこと',
      );
      continue;
    }
    if (!mediums.has(row.medium)) {
      problems.push('保存先 ' + name + ' の媒体が台帳と違う: 実際 ' + [...mediums].join('/') + ' / 台帳 ' + row.medium);
    }
  }

  // 3. 台帳にあるのに実在しない
  const declaredByIndirect = new Set(indirect.flatMap((s) => s.keys));
  for (const name of Object.keys(stores)) {
    if (!found.has(name) && !declaredByIndirect.has(name)) {
      problems.push('台帳にあるが実在しない保存先: ' + name + ' — 消したなら STORES からも消すこと');
    }
  }

  /*
   * 12. **入口 (`data/localWrite.ts`) へ流れる鍵は、入口の登録が名乗る鍵に限る (双方向)。**
   *
   * 入口の `getItem(key)` / `setItem(key, …)` は鍵を組み立てないので、規則 4 の登録 (INDIRECT_SITES の
   * localWrite の行) が「そこへ流れる鍵の一覧」を持つ。2026-09-17 (パス 310) までその一覧は 4 つのうち
   * 2 つしか書かれておらず、鳴らなかった —— 直接の getItem が同じ鍵を名乗り、規則 3 が満たされていた
   * ため。Google の読みを入口へ寄せた瞬間に「実在しない保存先」として出た。呼び出し
   * (`readLocal*` / `writeLocal*`) から鍵を解いて突き合わせる。解けない鍵は規則 4 と同じ登録を要る。
   */
  const byPathForCalls = new Map(files.map((f) => [f.path, f.text]));
  const flowing = new Map(); // key -> caller files
  const unresolvedCalls = [];
  for (const f of files) {
    if (f.path === ENTRANCE_FILE) continue;
    for (const m of f.text.matchAll(ENTRANCE_CALL_RE)) {
      const expr = firstArg(f.text, m.index + m[0].length);
      const key = resolveKey(byPathForCalls, f.path, f.text, expr);
      if (key === null) unresolvedCalls.push({ file: f.path, expr: expr.trim() });
      else {
        if (!flowing.has(key)) flowing.set(key, []);
        flowing.get(key).push(f.path);
      }
    }
  }
  const entranceKeys = new Set(indirect.filter((s) => s.file === ENTRANCE_FILE).flatMap((s) => s.keys));
  for (const [key, callers] of flowing) {
    if (!entranceKeys.has(key)) {
      problems.push(
        '入口 (' + ENTRANCE_FILE + ') へ流れる鍵が登録に無い: ' + key + ' (' + [...new Set(callers)].join(', ') +
          ') — INDIRECT_SITES の localWrite の行の keys に足すこと',
      );
    }
  }
  for (const key of entranceKeys) {
    if (!flowing.has(key)) {
      problems.push('入口の登録が名乗る鍵をどの呼び出しも渡していない: ' + key + ' — 消したなら keys からも消すこと');
    }
  }

  // 4/5. 鍵が定数でない箇所の登録 (入口へ渡す鍵が解けない呼び出しも同じ登録を要る)
  const regKey = (s) => s.file + ' ' + s.expr;
  const registered = new Set(indirect.map(regKey));
  const seenUnresolved = new Set([...unresolved, ...unresolvedCalls].map(regKey));
  for (const u of [...unresolved, ...unresolvedCalls]) {
    if (!registered.has(regKey(u))) {
      problems.push(
        '鍵が定数でない保存箇所が台帳に無い: ' + u.file + ' の `' + u.expr + '` — INDIRECT_SITES に、そこへ流れる鍵と理由を書くこと',
      );
    }
  }
  for (const s of indirect) {
    if (!seenUnresolved.has(regKey(s))) {
      problems.push('INDIRECT_SITES の登録が実在しない: ' + s.file + ' の `' + s.expr + '` — 定数になったなら登録を消すこと');
    }
    if (typeof s.why !== 'string' || s.why.trim() === '') {
      problems.push('INDIRECT_SITES の理由が空: ' + s.file + ' の `' + s.expr + '`');
    }
    // 6. 間接呼び出しが名乗る鍵も台帳に
    for (const k of s.keys) {
      if (stores[k] === undefined) {
        problems.push('INDIRECT_SITES が台帳に無い鍵を名乗っている: ' + k + ' (' + s.file + ')');
      }
    }
  }

  // 7. バックアップが覆うのはちょうど 1 つ
  const backed = Object.keys(stores).filter((k) => stores[k].backedUp);
  if (backed.length !== 1 || backed[0] !== BACKED_UP_STORE) {
    problems.push(
      'バックアップが覆う保存先は ' + BACKED_UP_STORE + ' の 1 つだけのはず — 実際 [' + backed.join(', ') + ']。' +
        '変えたなら EVICTION_RECOVERY と BACKUP_EXCLUSIONS も直すこと',
    );
  }

  // 8. 何が入るかが書いてある
  for (const [name, row] of Object.entries(stores)) {
    if (typeof row.holds !== 'string' || row.holds.trim() === '') {
      problems.push('台帳の「何が入るか」が空: ' + name);
    }
  }

  /*
   * 9. **秘密や利用者の書いた物を持つ保存先は、監査報告に名前で載っている。**
   *
   * `docs/DATA_PROTECTION.md` は「漏洩・損壊・消失は防げるか」に答えるための
   * 在庫表である。**載っていない保存先は、問われもしない。**
   * 2026-08-25 の実測で、4 つの IndexedDB のうち 2 つ (ライブラリ /
   * preferences) と sessionStorage が丸ごと抜けていた。
   */
  if (typeof auditDoc === 'string') {
    for (const [name, row] of Object.entries(stores)) {
      if (row.sensitive !== true) continue;
      if (!auditDoc.includes(name)) {
        problems.push(
          '監査報告に載っていない保存先: ' + name + ' (' + row.holds + ') — ' +
            'docs/DATA_PROTECTION.md の在庫表に名前で足すこと (載っていない物は問われない)',
        );
      }
    }
  }

  /*
   * 10. **媒体そのものが在庫に載っている。**
   *
   * 規則 9 は sensitive な行しか見ないので、`sensitive: false` の行しか
   * 持たない媒体は**丸ごと抜けても鳴らない**。実際に Cache Storage が
   * そうなっていた。媒体の側から数え直す (0-a-18 と同じ形 —— 数える単位を
   * 守りたい物の単位に合わせる)。
   */
  const mediums = new Set(Object.values(stores).map((r) => r.medium));
  for (const m of mediums) {
    const label = labels[m];
    if (label === undefined) {
      problems.push(
        '媒体に表示名が無い: ' + m + ' — MEDIUM_LABELS に足すこと (名前が無ければ監査報告と突き合わせられない)',
      );
      continue;
    }
    if (typeof auditDoc === 'string' && !auditDoc.includes(label)) {
      problems.push(
        '監査報告に載っていない媒体: ' + label + ' — docs/DATA_PROTECTION.md の在庫に節を足すこと ' +
          '(媒体ごと抜けていると、その中の行は 1 つも問われない)',
      );
    }
  }

  /*
   * 11. **ハードリセットが台帳の全行を覆う** (2026-09-09 · パス 136)。
   *
   * 設定画面の「すべてのデータを削除」は 2026-09-09 まで保管庫 (business-hub-vault) しか消さず、
   * 台帳 30 行のうち 29 行 (業務レコード・ライブラリ・共有秘密・気分の記録 …) が「最初の
   * セットアップ画面」の裏に残っていた。台帳に在って在庫に無い = 消えない物が在るのに「すべて」と
   * 言う。在庫に在って台帳に無い = 消したはずの保存先が残っているか、綴りが違う。
   */
  const eraseSource = input.eraseSource;
  if (typeof eraseSource === 'string') {
    const lists = parseEraseLists(eraseSource, indirect);
    for (const [name, row] of Object.entries(stores)) {
      const listName = ERASE_LIST_BY_MEDIUM[row.medium];
      if (listName === undefined) {
        problems.push(
          'ハードリセットが覆わない媒体: ' + row.medium + ' (' + name + ') — ' + ERASE_SOURCE +
            ' に一覧を足し、ERASE_LIST_BY_MEDIUM に登録すること (媒体ごと抜けると、その中の行は 1 つも消えない)',
        );
        continue;
      }
      const list = lists[listName];
      if (list === undefined) {
        problems.push(ERASE_SOURCE + ' に ' + listName + ' が無い (' + row.medium + ' の在庫。' + name + ' が消えない)');
        continue;
      }
      if (!list.includes(name)) {
        problems.push(
          'ハードリセットが消さない保存先: ' + name + ' (' + row.holds + ') — ' + ERASE_SOURCE + ' の ' + listName +
            ' に足すこと (消えない物が在るのに「すべてのデータを削除」と言う)',
        );
      }
    }
    for (const [listName, list] of Object.entries(lists)) {
      for (const name of list) {
        const row = stores[name];
        if (row === undefined || ERASE_LIST_BY_MEDIUM[row.medium] !== listName) {
          problems.push(
            'ハードリセットが台帳に無い名前を消そうとしている: ' + name + ' (' + listName + ') — ' +
              '消した保存先なら在庫からも消し、綴りが違うなら直すこと',
          );
        }
      }
    }
  }

  /*
   * 13. **監査報告が名乗る件数は、台帳の件数と一致する** (2026-09-27)。
   *
   * 規則 9 / 10 は「名前が載っているか」だけを見て、**数**は見ていなかった。
   * 2026-09-26 (UI: すっきり × 3 列) で `servicehub.design` を台帳・在庫・ハードリセットへ
   * 1 行ずつ足したとき、この文書の「localStorage 22 キー」は **3 か所とも据え置かれ**
   * (実物は 23)、どのゲートも鳴らなかった。同じ数を CLAUDE.md は `verify:arch` の
   * live metric として持つので、**同じ事実の 2 つの写しのうち片方だけが縛られていた**。
   *
   * 媒体の表示名の直後に来る「N キー / 鍵 / 件 / つ / 個」を全部拾い、その媒体の
   * 台帳の行数と比べる。この文書は**今の在庫**を名乗る物なので、過去の件数を書くなら
   * 媒体の名前と数を並べない (並べれば今の数として読まれる —— 読む人も、この規則も)。
   * 拾えた数が床 (`minStatedCounts`) を割れば走査の故障として鳴る (0 件を「矛盾なし」と読まない)。
   */
  if (typeof auditDoc === 'string') {
    const stated = statedStorageCounts(auditDoc, labels);
    const counts = {};
    for (const row of Object.values(stores)) counts[row.medium] = (counts[row.medium] ?? 0) + 1;
    for (const s of stated) {
      const actual = counts[s.medium] ?? 0;
      if (s.count !== actual) {
        problems.push(
          '監査報告の件数が台帳と食い違う: ' + s.label + ' ' + s.count + ' (docs/DATA_PROTECTION.md:' + s.line +
            ') — 台帳は ' + actual + ' 件。文書の数を直すこと (台帳が正しくないなら台帳を)',
        );
      }
    }
    const minStated = input.minStatedCounts ?? 0;
    if (stated.length < minStated) {
      problems.push(
        '監査報告から件数の名乗りを ' + stated.length + ' 件しか拾えない (床 ' + minStated + ') — ' +
          '走査が壊れたか、文書の書き方が変わった (拾えない数は縛られない)',
      );
    }
  }

  return problems;
}

// --- IO -------------------------------------------------------------------

/*
 * renderer に加えて **`assets/sw.js`** も読む。Service Worker が Cache Storage
 * へ書く物は、利用者のブラウザに残る物そのものである —— 置き場所が
 * `src/renderer` の外だからという理由で台帳から外れていた。
 */
const EXTRA_FILES = ['assets/sw.js'];

function readSources(dir = SCAN_DIR, extra = EXTRA_FILES) {
  const out = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === '__tests__' || ent.name === 'node_modules') continue;
        walk(full);
      } else if (/\.tsx?$/.test(ent.name)) {
        out.push({
          path: path.relative(REPO_ROOT, full).split(path.sep).join('/'),
          text: fs.readFileSync(full, 'utf8'),
        });
      }
    }
  };
  walk(dir);
  for (const rel of extra) {
    const full = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(full)) throw new Error('走査対象が消えている: ' + rel);
    out.push({ path: rel, text: fs.readFileSync(full, 'utf8') });
  }
  return out;
}

// --- self-test ------------------------------------------------------------

const SRC = (p, text) => ({ path: p, text });

/*
 * 合成標本を**組み立てて**作る。`indexedDB.open(` の字面をこのファイルが
 * 持つと `lint:forbidden` の「保管層の外で保管領域を直接触る」規則が鳴る ——
 * 正しく鳴っている (ここは保管層ではない)。**ゲートが、別のゲートの禁じる物を
 * 自分で持ち歩かない。** 同じ手を `lint:charset` で使っている
 * (禁じる文字を符号位置から作る)。
 */
const IDB_OPEN = 'indexedDB' + '.open(';
const idbSource = (dbName) => "const DB_NAME = '" + dbName + "';\n" + IDB_OPEN + 'DB_NAME, 1);';
const BASE_STORES = {
  'business-hub-data': { medium: 'indexeddb', holds: 'レコード', backedUp: true },
  'k.one': { medium: 'localstorage', holds: '何か', backedUp: false },
};
/** 規則 11 の合成標本: 在庫の字面 (`ls` が null なら localStorage の一覧そのものを書かない)。 */
const ERASE_SRC = (idb, ls) =>
  "export const ERASE_INDEXEDDB: readonly string[] = [" + idb.map((n) => "'" + n + "'").join(', ') + '];\n' +
  (ls === null ? '' : "export const ERASE_LOCAL_STORAGE_KEYS: readonly string[] = [" + ls.map((n) => "'" + n + "'").join(', ') + '];\n') +
  'export const ERASE_SESSION_STORAGE_KEYS: readonly string[] = [];\n' +
  'export const ERASE_CACHE_STORAGE: readonly string[] = [];\n';
const BASE_FILES = [
  SRC('src/renderer/data/store.ts', idbSource('business-hub-data')),
  SRC('src/renderer/a.ts', "const K = 'k.one';\nlocalStorage.setItem(K, '1');"),
];

function selfTest() {
  const opts = { stores: BASE_STORES, indirect: [], minSites: 2 };
  const dyn = SRC('src/renderer/e.ts', 'localStorage.setItem(dyn, "1");');
  const cases = [
    ['実物どおりなら 0 件', { files: BASE_FILES, ...opts }, 0],
    [
      '新しい保存先が黙って増えたら鳴る',
      { files: [...BASE_FILES, SRC('src/renderer/b.ts', "localStorage.setItem('k.new', '1');")], ...opts },
      1,
    ],
    [
      '新しい IndexedDB が黙って増えたら鳴る',
      {
        files: [...BASE_FILES, SRC('src/renderer/c.ts', idbSource('other-db'))],
        ...opts,
      },
      1,
    ],
    [
      'sessionStorage も見る',
      { files: [...BASE_FILES, SRC('src/renderer/d.ts', "sessionStorage.setItem('k.sess', '1');")], ...opts },
      1,
    ],
    ['台帳にあるのに実在しなければ鳴る', { files: [BASE_FILES[0]], ...opts, minSites: 1 }, 1],

    /*
     * 2026-08-26 に足した媒体。どれも「足しても ✅ が出た」実測から来ている。
     * **陰性対照 (最後の 2 つ) が要る** —— 読み出しと XSS の標本まで鳴らす
     * 規則にすると、受理すべき物が出て無視されるようになる。
     */
    [
      'Cache Storage も見る',
      {
        files: [...BASE_FILES, SRC('src/renderer/f.ts', "caches.open('probe-cache-v1');")],
        ...opts,
      },
      1,
    ],
    [
      'cookie も見る',
      {
        files: [...BASE_FILES, SRC('src/renderer/g.ts', "document.cookie = 'probe_tok=1; path=/';")],
        ...opts,
      },
      1,
    ],
    [
      'OPFS も見る',
      {
        files: [...BASE_FILES, SRC('src/renderer/h.ts', 'navigator.storage.getDirectory();')],
        ...opts,
      },
      1,
    ],

    /*
     * 規則 12 (2026-09-17 · パス 310): 入口へ流れる鍵と登録の一覧を双方向に突き合わせる。
     * 合成の入口は `setItem(key, …)` だけを持つ (規則 4 の登録が要る形)。
     */
    [
      '規則 12: 入口へ流れる鍵が登録に無ければ鳴る',
      {
        files: [...BASE_FILES, SRC('src/renderer/i.ts', "const K2 = 'k.one';\nwriteLocalJson(K2, 1);")],
        ...opts,
      },
      1,
    ],
    [
      '規則 12: 入口の登録が名乗る鍵をどの呼び出しも渡していなければ鳴る (逆向き)',
      {
        files: [...BASE_FILES, SRC(ENTRANCE_FILE, 'localStorage.setItem(key, v);')],
        ...opts,
        indirect: [{ file: ENTRANCE_FILE, expr: 'key', keys: ['k.one'], why: '試験' }],
      },
      1,
    ],
    [
      '規則 12: 登録と呼び出しが揃っていれば 0 件',
      {
        files: [
          ...BASE_FILES,
          SRC(ENTRANCE_FILE, 'localStorage.setItem(key, v);'),
          SRC('src/renderer/i.ts', "const K2 = 'k.one';\nreadLocalJson(K2, (x) => x);"),
        ],
        ...opts,
        indirect: [{ file: ENTRANCE_FILE, expr: 'key', keys: ['k.one'], why: '試験' }],
      },
      0,
    ],
    [
      '規則 12: 入口へ渡す鍵が定数でない呼び出しは登録が要る',
      {
        files: [...BASE_FILES, SRC(ENTRANCE_FILE, 'localStorage.setItem(key, v);'), SRC('src/renderer/j.ts', 'writeLocalJson(dynKey, 1);')],
        ...opts,
        indirect: [{ file: ENTRANCE_FILE, expr: 'key', keys: [], why: '試験' }],
      },
      1,
    ],
    [
      'Cache Storage の名前が定数でなければ、登録が無いかぎり鳴る',
      { files: [...BASE_FILES, SRC('src/renderer/i.ts', 'caches.open(dyn);')], ...opts },
      1,
    ],
    [
      '台帳に在る Cache Storage は鳴らない',
      {
        files: [...BASE_FILES, SRC('assets/sw.js', "const CACHE = 'sh-v9';\ncaches.open(CACHE);")],
        ...opts,
        stores: { ...BASE_STORES, 'sh-v9': { medium: 'cachestorage', holds: 'アプリシェル', backedUp: false } },
      },
      0,
    ],
    [
      '陰性対照: cookie の**読み出し**は保存ではない',
      { files: [...BASE_FILES, SRC('src/renderer/j.ts', 'export const c = document.cookie;')], ...opts },
      0,
    ],
    /* 規則 11 — ハードリセットが台帳の全行を覆う (2026-09-09 · パス 136)。 */
    [
      'ハードリセットの在庫が台帳の全行を持てば通る',
      { files: BASE_FILES, ...opts, eraseSource: ERASE_SRC(['business-hub-data'], ['k.one']) },
      0,
    ],
    [
      '★ 台帳に在って在庫に無い鍵は鳴る (消えない物が在るのに「すべて」と言う)',
      { files: BASE_FILES, ...opts, eraseSource: ERASE_SRC(['business-hub-data'], []) },
      1,
    ],
    [
      '★ 在庫に在って台帳に無い名前は鳴る (消したはずの保存先か、綴り違い)',
      { files: BASE_FILES, ...opts, eraseSource: ERASE_SRC(['business-hub-data'], ['k.one', 'k.gone']) },
      1,
    ],
    [
      '在庫の一覧そのものが無い媒体は鳴る (一覧が消えたら、その媒体は 1 行も消えない)',
      { files: BASE_FILES, ...opts, eraseSource: ERASE_SRC(['business-hub-data'], null) },
      1,
    ],
    [
      '台帳に一覧の無い媒体 (cookie) の行が現れたら鳴る',
      {
        files: [...BASE_FILES, SRC('src/renderer/g.ts', "document.cookie = 'probe_tok=1; path=/';")],
        ...opts,
        stores: { ...BASE_STORES, probe_tok: { medium: 'cookie', holds: '標本', backedUp: false } },
        eraseSource: ERASE_SRC(['business-hub-data'], ['k.one']),
      },
      1,
    ],
    ['eraseSource を渡さなければ照合しない (見ていないことを明示)', { files: BASE_FILES, ...opts }, 0],
    /* 規則 10 — 媒体そのものが在庫に載っているか。 */
    [
      '媒体が監査報告に無ければ鳴る',
      { files: BASE_FILES, ...opts, auditDoc: 'business-hub-data と k.one は書いてある' },
      2,
    ],
    [
      '媒体が監査報告に在れば通る',
      {
        files: BASE_FILES,
        ...opts,
        auditDoc: '### IndexedDB\nbusiness-hub-data\n### localStorage\nk.one',
      },
      0,
    ],
    [
      '表示名の無い媒体は鳴る (黙って媒体を足せない)',
      {
        files: BASE_FILES,
        ...opts,
        labels: { indexeddb: 'IndexedDB' },
        auditDoc: '### IndexedDB\nbusiness-hub-data\nk.one',
      },
      1,
    ],
    [
      '陰性対照: XSS 標本の中の document.cookie は鳴らない',
      {
        files: [
          ...BASE_FILES,
          SRC('src/renderer/k.ts', "export const P = ['javascript:alert(document.cookie)'];"),
        ],
        ...opts,
      },
      0,
    ],
    ['鍵が定数でなければ、登録が無いかぎり鳴る', { files: [...BASE_FILES, dyn], ...opts }, 1],
    [
      '登録すれば通る',
      {
        files: [...BASE_FILES, dyn],
        ...opts,
        indirect: [{ file: 'src/renderer/e.ts', expr: 'dyn', keys: ['k.one'], why: '試験' }],
      },
      0,
    ],
    [
      '古い登録が残っていれば鳴る',
      { files: BASE_FILES, ...opts, indirect: [{ file: 'src/renderer/zz.ts', expr: 'dyn', keys: ['k.one'], why: '試験' }] },
      1,
    ],
    [
      '登録の理由が空なら鳴る',
      {
        files: [...BASE_FILES, dyn],
        ...opts,
        indirect: [{ file: 'src/renderer/e.ts', expr: 'dyn', keys: ['k.one'], why: '  ' }],
      },
      1,
    ],
    [
      '登録が台帳に無い鍵を名乗れば鳴る',
      {
        files: [...BASE_FILES, dyn],
        ...opts,
        indirect: [{ file: 'src/renderer/e.ts', expr: 'dyn', keys: ['k.ghost'], why: '試験' }],
      },
      1,
    ],
    ['走査が死んで 0 件なら鳴る', { files: [], ...opts, minSites: 2 }, 3],
    [
      'バックアップが覆う先が増えたら鳴る',
      {
        files: BASE_FILES,
        ...opts,
        stores: { ...BASE_STORES, 'k.one': { medium: 'localstorage', holds: '何か', backedUp: true } },
      },
      1,
    ],
    [
      'バックアップが覆う先が消えたら鳴る',
      {
        files: BASE_FILES,
        ...opts,
        stores: {
          'business-hub-data': { medium: 'indexeddb', holds: 'レコード', backedUp: false },
          'k.one': { medium: 'localstorage', holds: '何か', backedUp: false },
        },
      },
      1,
    ],
    [
      '「何が入るか」が空なら鳴る',
      { files: BASE_FILES, ...opts, stores: { ...BASE_STORES, 'k.one': { medium: 'localstorage', holds: '', backedUp: false } } },
      1,
    ],
    [
      '媒体が食い違えば鳴る',
      {
        files: BASE_FILES,
        ...opts,
        stores: { ...BASE_STORES, 'k.one': { medium: 'sessionstorage', holds: '何か', backedUp: false } },
      },
      1,
    ],
    /*
     * **同じ名前が別のファイルで別の値なら、呼び出し元のファイルを見る。**
     * 横断の表で引くと取り違える (2026-08-25 に実際にやった: `LS_KEY` が
     * 3 つの別の値に使われていて、候補が 3 つ出た)。
     */
    [
      '同名の定数を取り違えない (呼び出し元のファイルを見る)',
      {
        files: [
          BASE_FILES[0],
          SRC('src/renderer/x.ts', "const LS_KEY = 'k.one';\nlocalStorage.setItem(LS_KEY, '1');"),
          SRC('src/renderer/y.ts', "const LS_KEY = 'k.two';\nlocalStorage.setItem(LS_KEY, '1');"),
        ],
        ...opts,
        stores: { ...BASE_STORES, 'k.two': { medium: 'localstorage', holds: '何か', backedUp: false } },
      },
      0,
    ],
    /*
     * 監査報告との突き合わせ。**`auditDoc` を渡さなければ照合しない**ので、
     * 「渡したのに素通り」と「そもそも見ていない」を別々に固定する。
     *
     * 以下の合成 `auditDoc` が媒体の見出しを持っているのは**規則 10 を
     * 満たすため**であって飾りではない。1 件が 2 つの規則を測ると、
     * どちらが鳴ったのか読めなくなる (規則 10 を足したとき実際に
     * この 3 件が落ち、原因を取り違えかけた)。
     */
    [
      '監査報告に名前が無ければ鳴る',
      {
        files: BASE_FILES,
        ...opts,
        stores: { ...BASE_STORES, 'k.one': { medium: 'localstorage', holds: '何か', backedUp: false, sensitive: true } },
        auditDoc: '### IndexedDB / ### localStorage — 在庫: business-hub-data のみ',
      },
      1,
    ],
    [
      '監査報告に名前があれば通る',
      {
        files: BASE_FILES,
        ...opts,
        stores: { ...BASE_STORES, 'k.one': { medium: 'localstorage', holds: '何か', backedUp: false, sensitive: true } },
        auditDoc: '### IndexedDB / ### localStorage — 在庫: business-hub-data と k.one',
      },
      0,
    ],
    [
      'sensitive でない行は監査報告に無くてよい',
      { files: BASE_FILES, ...opts, auditDoc: '### IndexedDB / ### localStorage (行の名前は書いていない)' },
      0,
    ],
    [
      'auditDoc を渡さなければ照合しない (見ていないことを明示)',
      {
        files: BASE_FILES,
        ...opts,
        stores: { ...BASE_STORES, 'k.one': { medium: 'localstorage', holds: '何か', backedUp: false, sensitive: true } },
      },
      0,
    ],
    [
      '別ファイルから import した定数も辿る',
      {
        files: [
          BASE_FILES[0],
          SRC('src/renderer/keys.ts', "const K = 'k.one';\nexport { K };"),
          SRC('src/renderer/z.ts', "import { K } from './keys';\nlocalStorage.setItem(K, '1');"),
        ],
        ...opts,
      },
      0,
    ],
    /*
     * 規則 13 — 監査報告が名乗る件数は台帳と一致する (2026-09-27)。合成の台帳は
     * IndexedDB 1 行 / localStorage 1 行。見出しの形は実物の 3 通り (全角の括弧 +「キー」/
     * 半角の空白 +「鍵」/「つ」) を全部使う —— 拾えない書き方が在れば、そこは縛られない。
     */
    [
      '規則 13: 件数が台帳と合えば通る (全角の括弧・鍵・つ)',
      {
        files: BASE_FILES,
        ...opts,
        auditDoc: '### IndexedDB（1 つ）\nbusiness-hub-data\n### localStorage（1 キー・すべて平文）\nk.one\n' +
          'IndexedDB 1 つ・localStorage 1 鍵・sessionStorage 0 鍵',
      },
      0,
    ],
    [
      '規則 13: 見出しの件数が台帳より少なければ鳴る (2026-09-26 に 22 のまま残った形)',
      {
        files: BASE_FILES,
        ...opts,
        auditDoc: '### IndexedDB\nbusiness-hub-data\n### localStorage（0 キー・すべて平文）\nk.one',
      },
      1,
    ],
    [
      '規則 13: 同じ媒体の数が 2 か所で食い違えば、ずれた方だけが鳴る',
      {
        files: BASE_FILES,
        ...opts,
        auditDoc: '### IndexedDB\nbusiness-hub-data\n### localStorage\nk.one\nlocalStorage 1 キー / localStorage 2 鍵 / IndexedDB 2 つ',
      },
      2,
    ],
    [
      '規則 13: 拾えた名乗りが床を割れば鳴る (0 件を「矛盾なし」と読まない)',
      {
        files: BASE_FILES,
        ...opts,
        minStatedCounts: 1,
        auditDoc: '### IndexedDB\nbusiness-hub-data\n### localStorage\nk.one',
      },
      1,
    ],
  ];

  let bad = 0;

  /*
   * **合成だけでは足りない。** 「実物には当たらない正規表現」を書いても
   * 合成の標本には当たってしまう。実ファイルで 1 度、台帳の行を外すと
   * 鳴ることを確かめる (規則を 1 つ潰して、何かが鳴るか)。
   */
  const realFiles = readSources();
  const realAudit = fs.readFileSync(path.join(REPO_ROOT, 'docs/DATA_PROTECTION.md'), 'utf8');
  const realProblems = evaluate({ files: realFiles, auditDoc: realAudit });
  const withoutVault = { ...STORES };
  delete withoutVault['business-hub-vault'];
  const ablated = evaluate({ files: realFiles, stores: withoutVault, auditDoc: realAudit });
  const ablationWorks = realProblems.length === 0 && ablated.length > 0;
  if (!ablationWorks) bad += 1;
  console.log(
    '  ' + (ablationWorks ? '✓' : '✗') + ' 実ファイル: 台帳から business-hub-vault を外すと鳴る ' +
      '(実物 ' + realProblems.length + ' 件 / 外したとき ' + ablated.length + ' 件)',
  );

  /*
   * **監査報告のほうを削っても鳴るか。** 台帳を削る対照だけだと、
   * 「文書を読んでいる」ことは示せない (規則 9 を消しても 1 本目は通る)。
   */
  const docWithoutLibrary = realAudit.split('business-hub-library').join('（消した）');
  const docAblated = evaluate({ files: realFiles, stores: STORES, auditDoc: docWithoutLibrary });
  const docAblationWorks = docAblated.length > 0;
  if (!docAblationWorks) bad += 1;
  console.log(
    '  ' + (docAblationWorks ? '✓' : '✗') + ' 実ファイル: 監査報告から business-hub-library を消すと鳴る ' +
      '(' + docAblated.length + ' 件)',
  );

  /*
   * **規則 11 も実物で 1 度。** 在庫から気分の記録の鍵を外すと 1 件だけ鳴り、実物どおりなら鳴らない
   * (規則が実物の字面に当たっていることの証拠 —— 合成標本だけでは示せない)。
   */
  const realErase = readEraseSource();
  const eraseOk = evaluate({ files: realFiles, auditDoc: realAudit, eraseSource: realErase });
  const eraseAblated = evaluate({
    files: realFiles,
    auditDoc: realAudit,
    eraseSource: realErase.replace("'emotions.store',", ''),
  });
  const eraseAblationWorks =
    eraseOk.length === 0 && eraseAblated.length === 1 && eraseAblated[0].includes('emotions.store');
  // 扉から読む形も実物で: pkceSessionKeys() を空の配列に替えると sessionStorage の 4 鍵が全部鳴る。
  const doorAblated = evaluate({
    files: realFiles,
    auditDoc: realAudit,
    eraseSource: realErase.replace('= pkceSessionKeys();', '= [];'),
  });
  const doorAblationWorks =
    realErase.includes('= pkceSessionKeys();') && doorAblated.length === 4 && doorAblated.every((m) => m.includes('pkce.'));
  if (!doorAblationWorks) bad += 1;
  console.log(
    '  ' + (doorAblationWorks ? '✓' : '✗') + ' 実ファイル: 在庫の扉 (pkceSessionKeys) を空にすると sessionStorage の 4 鍵が鳴る ' +
      '(' + doorAblated.length + ' 件)',
  );
  if (!eraseAblationWorks) bad += 1;
  console.log(
    '  ' + (eraseAblationWorks ? '✓' : '✗') + ' 実ファイル: ハードリセットの在庫から emotions.store を外すと 1 件鳴る ' +
      '(実物 ' + eraseOk.length + ' 件 / 外したとき ' + eraseAblated.length + ' 件)',
  );

  /*
   * **規則 13 も実物で 1 度。** 実物の在庫から件数の名乗りが床以上に拾えて、どれも台帳と合い、
   * 最初の名乗りを 1 つずらすとちょうど 1 件鳴る (合成の見出しだけでは、実物の書き方に当たることを示せない)。
   */
  const realStated = statedStorageCounts(realAudit);
  const firstStated = realStated[0];
  const shiftedDoc =
    firstStated === undefined
      ? realAudit
      : realAudit.replace(
          new RegExp('(' + firstStated.label + '[ \\t\\u3000]*[（(]?[ \\t\\u3000]*)' + firstStated.count),
          '$1' + (firstStated.count + 1),
        );
  const countAblated = evaluate({ files: realFiles, auditDoc: shiftedDoc }).filter((m) => m.includes('件数が台帳と食い違う'));
  const countRuleWorks =
    realStated.length >= MIN_STATED_COUNTS &&
    evaluate({ files: realFiles, auditDoc: realAudit, minStatedCounts: MIN_STATED_COUNTS }).length === 0 &&
    countAblated.length === 1;
  if (!countRuleWorks) bad += 1;
  console.log(
    '  ' + (countRuleWorks ? '✓' : '✗') + ' 実ファイル: 在庫の件数の名乗り ' + realStated.length + ' 件 (床 ' + MIN_STATED_COUNTS +
      ') がどれも台帳と合い、1 つずらすと 1 件鳴る (' + countAblated.length + ' 件)',
  );

  for (const [label, input, want] of cases) {
    const n = evaluate(input).length;
    const okCase = n === want;
    if (!okCase) bad += 1;
    console.log('  ' + (okCase ? '✓' : '✗') + ' ' + label + ': ' + n + ' 件 (期待 ' + want + ')');
  }
  if (bad > 0) {
    console.error('❌ self-test 不一致 ' + bad + ' 件 — ゲートが鳴らない / 鳴りすぎている');
    return 1;
  }
  console.log('✅ self-test 全件一致');
  return 0;
}

function main(argv) {
  if (argv.includes('--self-test')) return selfTest();
  const files = readSources();
  // 2 つ目の数え方: 追跡されている renderer のソースは、どれも走査に出る (パス 472)。
  const cross = reportTrackedCrossCheck(files.map((f) => f.path), CROSS_CHECK, REPO_ROOT, 'lint:storage');
  if (cross.code !== 0) return 1;
  const auditDoc = fs.readFileSync(path.join(REPO_ROOT, 'docs/DATA_PROTECTION.md'), 'utf8');
  const eraseSource = readEraseSource();
  const problems = evaluate({ files, auditDoc, eraseSource, minStatedCounts: MIN_STATED_COUNTS });
  const eraseCount = Object.values(parseEraseLists(eraseSource)).reduce((n, l) => n + l.length, 0);
  const siteCount = scan(files).siteCount;
  const byMedium = Object.values(STORES).reduce((acc, r) => {
    acc[r.medium] = (acc[r.medium] ?? 0) + 1;
    return acc;
  }, {});
  console.log(
    'Scanned ' + files.length + ' renderer file(s), ' + siteCount + ' 保存箇所 — 台帳 ' +
      Object.keys(STORES).length + ' 件 (' +
      Object.entries(byMedium).map(([m, n]) => m + ' ' + n).join(' / ') + ')、' +
      'バックアップが覆うのは ' + BACKED_UP_STORE + ' のみ、ハードリセットの在庫 ' + eraseCount + ' 件 (規則 11) · ' +
      crossCheckSuffix(cross.source),
  );
  if (problems.length === 0) {
    console.log('✅ 保存先は台帳どおりです');
    return 0;
  }
  console.error('❌ ' + problems.length + ' 件:');
  for (const p of problems) console.error('  ' + p);
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { evaluate, scan, STORES, INDIRECT_SITES, BACKED_UP_STORE, MEDIUM_LABELS, CROSS_CHECK };
