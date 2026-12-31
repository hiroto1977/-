#!/usr/bin/env node
 
/**
 * Lint the runtime source tree for patterns that are forbidden by the
 * project's security invariants (see docs/ARCHITECTURE.md §8.1):
 *
 *   #9  dangerouslySetInnerHTML / eval / new Function are banned in
 *       runtime code paths
 *   #5  External URLs only via app:openExternal (no shell.openExternal
 *       direct calls in non-main files)
 *   #7-#8  Ollama allowlist enforced (no /api/pull|create|push|copy|
 *       delete|blobs|upload literals in clients/ollama.ts outside the
 *       allowlist + warning string)
 *
 * Where these checks live before this script:
 *   - human eyeballs during security review
 *   - the doc claims "0 occurrences" but nothing prevented regressions
 *
 * Where they live now: CI grep. Any future PR that introduces one of
 * these patterns will fail the verify-forbidden-patterns step.
 *
 * Run via:   node scripts/lint-forbidden-patterns.cjs
 *            npm run lint:forbidden
 *
 * Exits 1 on any finding.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { stripComments } = require('./lib/strip-non-code.cjs');
const { gitLsFilesOrNull } = require('./lib/tracked-cross-check.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');

// Files / dirs that are excluded from forbidden-pattern checks:
//   - tests (they intentionally construct forbidden inputs)
//   - the script itself (it lists the patterns as strings)
//   - the architecture doc (it documents the patterns)
//   - docs in general (they describe the patterns)
//   - the renderer index.html (mentions security headers)
const EXCLUDE_PATTERNS = [
  /__tests__/,
  /scripts\/lint-forbidden-patterns\.cjs$/,
  /scripts\/verify-architecture\.cjs$/,
  /scripts\/cross-doc-consistency\.cjs$/,
  /docs\//,
  /node_modules/,
  /dist[\\/]/,
  /dist-electron/,
  /dist-chunks/,
  /coverage\//,
  /\.stryker-tmp/,
  /reports\//,
];

const FORBIDDEN_PATTERNS = [
  // --- Electron の隔離を解く設定 -------------------------------------------
  // 2026-08-22 の点検で見つけた抜け: **CLAUDE.md は「lint:forbidden が
  // nodeIntegration: true / contextIsolation: false を弾く」と 2 か所で
  // 宣言しているのに、その規則がここに無かった。** 実装より説明が先を
  // 行っていた形で、CLAUDE.md は Claude Code セッションへの指示書でもあるため、
  // 「ゲートが守ってくれる」と信じたまま書き換えられる余地があった。
  //
  // どれも 1 語で隔離を解く。解けば、レンダラーの任意コードが Node API に
  // 届く = XSS が即座に RCE になる。`main.ts` の webPreferences は
  // `mainWindow.test.ts` が実物を見て固定しているが、**別の場所で新しい
  // BrowserWindow を作られたら**そちらは見ていない。ここで字面ごと止める。
  {
    name: 'nodeIntegration: true (レンダラーへ Node API を通す)',
    pattern: /\bnodeIntegration(?:InWorker|InSubFrames)?\s*:\s*true\b/,
    codeOnly: true,
    rationale:
      'レンダラーは sandbox 前提。Node が要るものは preload の bridge を広げること ' +
      '(src/preload/preload.ts)。CLAUDE.md の「Conventions」も同じことを言っている',
  },
  {
    name: 'contextIsolation: false (preload とページの世界を混ぜる)',
    pattern: /\bcontextIsolation\s*:\s*false\b/,
    codeOnly: true,
    rationale:
      'これを外すと、ページ側の JS が preload のオブジェクトを直に書き換えられる ' +
      '(bridge の関数を差し替えて資格情報を横取りできる)',
  },
  {
    name: 'sandbox: false (レンダラープロセスの OS サンドボックスを外す)',
    pattern: /\bsandbox\s*:\s*false\b/,
    codeOnly: true,
    // 実機を起こす開発ツールの台帳。どれも `xvfb-run … --no-sandbox` で
    // 起動する = OS サンドボックスは**起動フラグの時点で既に切れて**おり、
    // webPreferences 側の `sandbox: false` はそれに揃えているだけ。
    // いずれも出荷物には含まれない (package.json の exp:* / smoke)。
    //
    // **一覧で持つことに意味がある** — 新しく増やすときは、ここへ 1 行足す
    // という明示的な操作が要る。正規表現を緩めて「scripts/ は全部許す」に
    // すると、出荷する窓を作るスクリプトが混ざっても気付けない。
    allowFile: (rel) =>
      [
        'scripts/overflow-check.cjs',
        'scripts/runtime-security-exp.cjs',
        'scripts/screenshot-dashboard.cjs',
        'scripts/screenshot.cjs',
        'scripts/soak-test.cjs',
      ].includes(rel),
    rationale: '出荷する窓では常に true。開発ツールだけが例外で、上の台帳へ明記すること',
  },
  // --- 保管領域の内部を直接触る --------------------------------------------
  // 2026-08-24 に見つけた 3 件の発生源が全部この形だった:
  //
  //   - 画面が `indexedDB.deleteDatabase` で保管庫を消してから作り直していた
  //     → 失窓で資格情報が消え、控えたリカバリーフレーズも通らなくなっていた
  //   - 第三者画像 URL の関門がコンポーネントの中に居た → 変異検査から外れていた
  //   - CSS の `url()` へ生の値を差し込んでいた → スキーム検証を素通り
  //
  // 共通するのは「**その層の仕事でないものが、その層に書かれていた**」こと。
  // 保管領域を開けてよいファイルを台帳で固定する。増やすときは 1 行足すという
  // 明示的な操作が要る (画面から足そうとすれば、そこで気付ける)。
  {
    name: '保管領域 (IndexedDB) の内部を直接触っている',
    pattern: /indexedDB\.|\.transaction\(|objectStore\(/,
    codeOnly: true,
    allowFile: (rel) =>
      [
        // 保管層のモジュール。
        'src/renderer/security/vaultHost.ts',
        'src/renderer/data/store.ts',
        'src/renderer/network/proxyHost.ts',
        'src/renderer/library/library.ts',
        'src/renderer/fs/fsaHost.ts',
        // **外から**保管領域を覗いて検証する道具 (アプリの層とは逆向き)。
        // 「保存されている物が本当に暗号化されているか」を実物で確かめる側で、
        // ここを禁じると検証手段のほうが消える。
        'scripts/runtime-security-exp.cjs',
        'scripts/soak-test.cjs',
        'scripts/screenshot.cjs',
        // 実機 E2E の vaultOpacity suite。アプリの層を通しては見えない
        // (通せば復号された値が返る) ので、生のまま舐めるのが目的そのもの。
        'scripts/e2e/core.cjs',
      ].includes(rel),
    rationale:
      '保管層のモジュール越しに使うこと。画面が保管庫の内部を組み立てると、' +
      '原子性も不変条件も画面側の書き方次第になる (2026-08-24 に実際に失われた)',
  },
  // --- CSS の url() へ値を差し込む ------------------------------------------
  // R3-6 (2026-07 監査) は第三者由来の画像 URL を `safeImageSrc` に寄せ、
  // その冒頭に「同じ値が **CSS `url()`** へ流れた瞬間に危険」と**予告して
  // いた**。2026-08-24 に見たら、`pages/AssistantPage.tsx` の背景画像が
  // まさにその形で、しかも関門を通っていなかった (値は localStorage の
  // `assistant-theme` = 同一オリジンの別ページや拡張から書き換えられる)。
  //
  // **予告だけでは止まらなかった**ので字面で止める。CSS へ差し込むなら
  // `safeCssUrl` を通すこと (スキーム検証と引用がそこに 1 つだけ在る)。
  //
  // 2026-10-30 (パス 560): 針は**テンプレート文字列**の形 (`url(${…})`) だけを見ており、**文字列の連結**
  // (`'url("' + raw + '")'`) は木のどこに書いても素通りだった。関門を Mamori へ移した日 (言語にテンプレート
  // 文字列が無いので連結で書いた) に、この例外が「効いていない」として鳴って分かった。連結の形も同じ規則で止める。
  {
    name: 'CSS の url() へ生の値を差し込んでいる',
    pattern: /url\(["']?\$\{|url\(["']?["']\s*\+/,
    codeOnly: true,
    // 関門そのもの。ここだけが url(...) を組み立ててよい。
    allowFile: (rel) => rel === 'src/shared/imageUrlGate.ts',
    rationale:
      'safeCssUrl (src/renderer/components/DataList.tsx) を通すこと。' +
      'スキーム検証を描画箇所ごとに書くと、次の描画箇所でまた抜ける',
  },
  {
    name: 'webSecurity: false (同一オリジンポリシーを切る)',
    pattern: /\bwebSecurity\s*:\s*false\b/,
    codeOnly: true,
    rationale: '切ると CSP も同一オリジンも効かず、ローカルファイル読み出しまで通る',
  },
  {
    name: 'allowRunningInsecureContent: true (https のページに http を混ぜる)',
    pattern: /\ballowRunningInsecureContent\s*:\s*true\b/,
    codeOnly: true,
    rationale: '混在コンテンツを許すと、経路上で差し替えられたスクリプトが走る',
  },
  /*
   * 2026-08-22 追加。上の 5 つで Electron の危ない webPreferences を止めて
   * いるつもりだったが、**5 つでは足りていなかった**。実際の設定を読むと
   * `webviewTag` は既定 false に依存しているだけで、明示的に禁じてはいない。
   *
   * とくに `webviewTag` が効く: `<webview>` は**レンダラー側から作れる**ので、
   * main.ts が `win.webContents` に張った番人 (setWindowOpenHandler /
   * will-navigate / will-redirect) の外側に、新しい webContents が生える。
   * 窓に対して守りを固めても、窓の中から別の窓を生やされたら意味が無い。
   *
   * `nodeIntegrationInWorker` / `nodeIntegrationInSubFrames` は**既に上の
   * `nodeIntegration` 規則が拾っている** (正規表現に含まれている) ——
   * 別建てにしようとして自己検査が「2 件鳴る」と教えてくれた。二重に持つと
   * 1 件の違反が 2 件に見えるので足さない。
   *
   * 現行の木では 3 つとも 0 件。0 件のうちに固定しておく (後から足す側は
   * 「なぜ既定を変えるのか」をここで説明させられる)。
   */
  {
    name: 'webviewTag: true (<webview> をレンダラーから作れるようにする)',
    pattern: /\bwebviewTag\s*:\s*true\b/,
    codeOnly: true,
    rationale: 'main.ts の番人は win.webContents にしか張っていない — 別の webContents はその外',
  },
  {
    name: 'experimentalFeatures: true (未成熟な Web 機能を有効化)',
    pattern: /\bexperimentalFeatures\s*:\s*true\b/,
    codeOnly: true,
    rationale: '検証の浅い機能を増やす — 攻撃面を広げるだけで、この用途に要る機能は無い',
  },
  {
    /*
     * `experimentalFeatures` の兄弟。あちらは規則が在り、こちらは
     * **1 件も無かった** (2026-08-25 実測)。どちらも「既定で切ってある
     * 未成熟な Blink 機能を開ける」口で、危険の質は同じである。
     *
     * 値は真偽ではなく**機能名の文字列**なので `: true` では捕まらない ——
     * 名指しの規則を並べていると、**書き方が違う兄弟だけが漏れる**。
     */
    name: 'enableBlinkFeatures (既定で切ってある Blink 機能を開ける)',
    pattern: /\benableBlinkFeatures\s*:/,
    codeOnly: true,
    rationale:
      '既定で無効な機能は検証が浅い。開けるなら「どの機能を・なぜ」を人が見ること (disableBlinkFeatures は逆向きなので対象外)',
  },
  {
    name: 'enableRemoteModule: true (remote モジュール)',
    pattern: /\benableRemoteModule\s*:\s*true\b/,
    codeOnly: true,
    rationale: 'Electron 14 で削除済み。残っていれば古い危険な前提が持ち込まれた印',
  },
  // --- 本物に見える資格情報の直書き -----------------------------------------
  // 2026-08-22 追加。出荷物 (dist/standalone.html) と src を実際に走査して
  // **1 件も無い**ことを確かめたうえで、その状態を固定する。
  //
  // ブラウザ版は 1 枚の HTML に全部を焼き込むので、`snapshot.ts` などの
  // 見本データに本物らしいトークンが 1 つ混ざると、**利用者全員へ配られる**。
  // GitHub の secret scanning は push 後に気付く仕組みで、しかも対応する
  // 発行元に限られる。ここで push 前に落とす。
  //
  // 接頭辞のあとに 20 文字以上を要求する — `ghp_...` のような入力欄の
  // プレースホルダや、`redact.ts` の伏字パターン自体を巻き込まないため。
  // `__tests__` は EXCLUDE_PATTERNS で除外済み (伏字の検査は本物らしい
  // 文字列を**わざと**書く必要がある)。
  {
    name: '本物に見える資格情報の直書き (接頭辞 + 20 文字以上)',
    pattern:
      /\b(ghp_|ghs_|ghu_|gho_|ghr_|xoxb-|xoxp-|xoxa-|sk-ant-|AIza|ya29\.|ATATT|secret_)[A-Za-z0-9_.-]{20,}/,
    rationale:
      '見本データに 1 つ混ざるとブラウザ版の HTML に焼き込まれて全利用者へ配られる。' +
      '本物なら失効させ、説明用なら接頭辞だけ (`ghp_...`) にすること',
  },
  {
    name: '秘密鍵の直書き',
    pattern: /-----BEGIN\s+[A-Z ]*PRIVATE KEY-----/,
    rationale: '鍵はリポジトリに置かない。署名鍵は CI の secrets 経由で渡す',
  },
  {
    name: 'dangerouslySetInnerHTML',
    pattern: /\bdangerouslySetInnerHTML\b/,
    rationale: 'React XSS sink — invariant #9 bans it in runtime code',
  },
  {
    name: 'eval(',
    // `$` は非単語文字なので `\b` が成立してしまい、**Playwright の
    // `$$eval(` / `$eval(` に誤爆する** (2026-08-24 に実際に踏んだ)。
    // 直前の `$` を除外する。`eval(` / `;eval(` / `window.eval(` は今も当たる。
    pattern: /(?<!\$)\beval\s*\(/,
    rationale: 'arbitrary code execution — invariant #9',
  },
  {
    /*
     * モデル ID を写経しない。
     *
     * 2026-08-22 の点検で、既定モデル `claude-sonnet-4-6` が **5 か所**に
     * 写経されていた —— `AI_PROVIDERS.anthropic.defaultModel` という正典が在り、
     * `clients/assistant.ts` だけが正しく参照していた。`web-shim.ts` に至っては
     * **同じファイルの 108 行目で AI_PROVIDERS を import しながら**
     * 375/466 行でリテラルを書いていた。高速モデルのほうも 2 か所に散っていた。
     *
     * モデルが引退したとき、直し忘れた側は**実行時の API エラーでしか
     * 分からない** (型検査もテストも通る)。正典を 1 つにして機械で留める。
     *
     * 対象は `claude-<系統>-` の形だけ。第三者サービスが自分の呼び方で報告して
     * くる文字列 (Cursor の使用統計に出る `claude-4.5-sonnet` など) は
     * こちらが送るモデル ID ではないので当たらない。
     */
    name: 'hardcoded Claude model id',
    pattern: /['"`]claude-(sonnet|opus|haiku|fable)-/,
    rationale:
      'モデル ID の写経 — src/shared/ai/providers.ts の AI_PROVIDERS.<provider>.defaultModel'
      + ' か ANTHROPIC_FAST_MODEL を参照してください。写すと、引退時に直し忘れた側が'
      + ' 実行時の API エラーになるまで分かりません',
    allowFile: (rel) => rel === 'src/shared/ai/providers.ts',
  },
  {
    /*
     * RFC 2822 のヘッダ行を補間で手組みしない。
     *
     * 2026-08-22 に `clients/shopify.ts` で見つけた形: gmail の下書き作成を
     * **同じ手順で写しておきながら `To:` の CR/LF 検査だけを落として**いた。
     * `assertOrder` は `id` と `name` しか見ないので `order.email` は型も改行も
     * 無検査で、payload は `action:invoke` 経由で renderer から届く。つまり
     * `"a@b.example\r\nBcc: attacker@evil.example"` で下書きに Bcc が載った。
     *
     * 正典は 1 つ: src/shared/rfc2822.ts の buildRfc2822 (`isSafeHeaderValue` を先に通す)。
     * 2026-09-19 (パス 321) までは main と renderer に 1 つずつ在り (renderer は
     * main を import できないため)、パリティ検査が同じ答えを返すことで守っていた。
     * shared は両方が読めるので 1 つに畳んだ。2 つ目を作らせない。
     */
    name: 'hand-rolled RFC 2822 header line',
    pattern: /`(?:To|Cc|Bcc|From|Reply-To|Return-Path|Subject):\s*\$\{/,
    rationale:
      'メールヘッダの手組み — buildRfc2822 (src/shared/rfc2822.ts) を使ってください。'
      + '写すと CR/LF 検査が落ちます (不変条件 #11)',
    allowFile: (rel) => rel === 'src/shared/rfc2822.ts',
  },
  {
    name: 'new Function',
    pattern: /\bnew\s+Function\s*\(/,
    rationale: 'arbitrary code execution — invariant #9',
    /*
     * 唯一の例外。`orchestration/knowledge-context.cjs` は確証済みデータの
     * `.ts` を型除去して評価する (出典配列がモジュール内 const を参照するため、
     * 正規表現では読めない)。ビルド時にしか走らず出荷物には入らないので、
     * 実質 `require()` と同じ強さ —— ただしそれは**評価対象が
     * `src/renderer/data/` 配下に限られている限り**の話。
     * その前提は同ファイルの `loadModuleExports` が関門として強制している
     * (外を指したら throw。相対パス・前方一致する兄弟・.ts 以外も拒否)。
     * ここを 1 行広げることは「任意コード実行を許す」と同義なので、
     * 例外はファイル名で 1 つだけに縛る。
     */
    allowFile: (rel) => rel === 'orchestration/knowledge-context.cjs',
  },
  {
    /*
     * `new` の無い形。`Function('return 1')()` は `new Function(...)` と
     * まったく同じに動くのに、上の規則は `new` を必須にしていて 2026-08-22 まで
     * **裸の `Function(` を素通ししていた** (実在は 0 件の潜在的な穴)。
     *
     * ただし `\bFunction\s*\(` だけに広げると**散文に当たる** —— 実際
     * `academicKnowledge.ts` の出典ラベル
     * "Cobb-Douglas Production Function (overview)" で誤検出した。
     * `codeOnly` はコメント行しか外さないので効かない (文字列リテラル内の一致)。
     *
     * コードを組み立てる `Function` 呼び出しは**第 1 引数が文字列**である、を
     * 見分けに使う。散文は括弧の次が語なので当たらない。
     */
    name: 'Function() without new',
    pattern: /(?<!\bnew\s)\bFunction\s*\(\s*['"`]/,
    rationale: 'arbitrary code execution — invariant #9 (new の有無は無関係)',
    allowFile: (rel) => rel === 'orchestration/knowledge-context.cjs',
  },
  {
    // setTimeout('code', ms) / setInterval('code', ms) の文字列形は eval と同じ。
    // 引数が文字列リテラルで始まる呼び出しだけを見る (関数を渡す通常形は素通り)。
    name: "setTimeout('…') / setInterval('…') の文字列形",
    pattern: /\b(?:setTimeout|setInterval)\s*\(\s*['"`]/,
    codeOnly: true,
    rationale: '文字列を渡す形は eval 相当 — invariant #9。関数を渡すこと',
  },
  {
    /*
     * **「今日」を UTC で取る。**
     *
     * `new Date().toISOString().slice(0, 10)` は UTC の日付で、日本 (UTC+9) では
     * 0 時から 9 時までの間**前日**になる。2026-09-02 の総当たりで 13 か所が
     * これを「今日」として使っていた —— 経営レポートの作成日、Shopify 取り込みの
     * 売上日 (月初未明の注文が前月に付く)、福祉の説明資料の日付、気分ログの
     * 折れ線の日付キー (保存側は利用者の時計なので朝は今日の記録が図から消える)。
     * `shared/localDate.ts` の `localIsoDate()` を使うこと。
     *
     * 当てるのは引数なしの `new Date()` に続く形だけ。瞬間 (epoch) を UTC の
     * 日付にする `new Date(ms).toISOString()` は API の都合で正しいことがある。
     */
    name: '今日を UTC で取る (new Date().toISOString().slice(0, 10))',
    pattern: /\bnew Date\(\)\s*\.toISOString\(\)\s*\.(?:slice\(0,\s*10\)|substring\(0,\s*10\)|split\(['"]T['"]\)\[0\])/,
    codeOnly: true,
    rationale: 'UTC の日付は日本の朝 9 時まで前日。`localIsoDate()` (src/shared/localDate.ts) を使う',
    allowFile: (rel) =>
      [
        // 注記の中で禁止の字面そのものを説明している (この門と同じ形)。
        'src/shared/localDate.ts',
        // 生成物の実行 ID (YYYYMMDD) の刻印。利用者に見せる日付ではなく、
        // 走るのは UTC の CI。TS の helper を .cjs から import できない。
        'scripts/orchestrate.cjs',
        // 週次の依存監査の実行日の刻印。走るのは UTC の CI (毎週日曜 22:00 UTC) で、
        // 利用者の画面には出ない。報告の文面も「(UTC)」と明記する。同上の import 制約。
        'scripts/dependency-audit-report.cjs',
        // 脅威ウォッチの窓 (直近 30 日) の基準日。CISA KEV の `dateAdded` は UTC の日付なので、
        // 比べる側も UTC で取るのが正しい (日本時間で取ると朝 9 時まで窓が 1 日ずれる)。同上の import 制約。
        'scripts/threat-watch.cjs',
      ].includes(rel),
  },
  {
    /*
     * **`fetch` 以外の送信手段。**
     *
     * 2026-08-26 の実測: 資格情報の流出経路の台帳 (`lint:network-targets`) が
     * 知っている「通信」は `fetch` 一族の**関数名 9 つ**だけで、
     * `navigator.sendBeacon` / `new WebSocket` / `new XMLHttpRequest` /
     * `new Image().src =` は視界の外だった。トークンを可変ホストへ載せる
     * 4 本を植えて回したところ**全ゲートが緑**で、しかも台帳は
     * 「✅ 送り先が変数の通信 13 件はすべて台帳にあり」と印字した ——
     * あの一文は `fetch` 一族についてしか真でない。
     *
     * これらは中央の口を通らないので、`limitedFetch` の打ち切りも
     * `readCapped` の上限も `redactSecrets` も**構造的に掛からない**
     * (0-a-18 の形。中心の口に守りを入れても、その口を使わない経路は
     * 守られない)。`sendBeacon` は応答を持たず unload を跨いで飛ぶので、
     * 呼び出し側で結果を確かめる手立てすら無い。
     *
     * **CSP は当てにできない。** ブラウザ版は `connect-src 'self' https:`、
     * デスクトップ版は `connect-src 'self'` だが、**両方とも
     * `img-src 'self' data: https:`** である (SaaS のサムネイルとアバターに
     * 要る。`safeImageSrc` はスキームの関門であって送り先の関門ではない)。
     * つまり `new Image().src = 'https://…/p.gif?t=' + token` は
     * **どちらの出荷物でも CSP を通る**。ブラウザ版の renderer は
     * 解錠後に平文のトークンを持つので、ここが唯一の関門になる。
     *
     * 2026-08-26 時点で実在 0 件。足すときは送り先の絞り方と、
     * 上の 3 つ (打ち切り・上限・伏字) をどう代替するかをここに書くこと。
     */
    name: 'fetch 以外の送信 (sendBeacon / WebSocket / EventSource / XMLHttpRequest / new Image)',
    pattern:
      /\bnavigator\.sendBeacon\s*\(|\bnew\s+(?:WebSocket|EventSource|XMLHttpRequest|Image)\s*\(|\bcreateElement\s*\(\s*['"`]img['"`]\s*\)/,
    codeOnly: true,
    rationale:
      '中央の口 (limitedFetch) を通らないので打ち切り・応答上限・伏字がどれも掛からない。' +
      'img は CSP の img-src が https: を許しているため出荷物でも通る。' +
      '足すなら送り先の絞り方と 3 つの代替をこの台帳に書くこと',
  },
  {
    // window.postMessage の受け口。origin を確かめない listener は
    // 任意のページからアプリ内部へ命令を送れる入口になる。2026-08 の監査時点で
    // 0 件なので allowFile は無い — 足すときは event.origin の確認と一緒に、
    // なぜ安全かをここに書くこと。
    name: "addEventListener('message', …)",
    pattern: /addEventListener\s*\(\s*['"`]message['"`]/,
    codeOnly: true,
    rationale:
      'postMessage の受け口は origin を確認しないと任意のページからの命令を受ける。' +
      '追加するときは event.origin を検証したうえで、この台帳に例外として登録すること',
  },
  {
    /*
     * `.innerHTML` だけでは足りない。`.outerHTML =` と
     * `.insertAdjacentHTML(…)` は同じ HTML パーサに文字列を流し込む
     * 別名で、どちらも 2026-08-22 まで素通りだった (実在は 0 件)。
     */
    name: '.innerHTML / .outerHTML / insertAdjacentHTML',
    pattern: /\.(?:inner|outer)HTML\s*=|\.insertAdjacentHTML\s*\(/,
    rationale: 'DOM XSS sink — banned in renderer; React rendering only',
  },
  {
    /*
     * **同じ HTML パーサへの、上の規則が知らない別名 3 つ + 1。** (2026-09-15 · パス 270)
     *
     * 上の規則は 2026-08-22 に `.innerHTML` から `.outerHTML` /
     * `.insertAdjacentHTML` へ広げられている —— 「別名で抜けられる」と
     * 分かっていたからである。**その別名の一覧が、その日の DOM で止まっていた。**
     *
     * 止まっている間に増えた綴り (どれも文字列を HTML パーサへ流す = 同じ sink):
     *
     *   `el.setHTMLUnsafe(s)`              Element / ShadowRoot (2024 年に出荷。
     *                                      **名前が Unsafe と言っている**)
     *   `Document.parseHTMLUnsafe(s)`      静的メソッド版
     *   `range.createContextualFragment(s)` Range —— 古くから在る XSS sink だが、
     *                                      2026-08-22 の一覧に入っていなかった
     *   `iframe.srcdoc = s`                 文書ごと差し込む (属性でも JSX でも)
     *
     * **実在は 0 件** (src/ を走査して実測)。だから今日の欠陥ではない ——
     * 直しているのは**網の目の大きさ**である。パス 269 で、同期の綴りしか
     * 見ていない網が「無いこと」の主張を 1 件空にしていたのと同じ形:
     * **網の目は、網そのものと同じくらい確かめる必要がある。**
     *
     * `DOMParser().parseFromString(s, 'text/html')` は**入れていない** ——
     * 切り離された文書へ解析するだけで、危険になるのは採り込んだ時である。
     * 同じ class だと言うには弱いので、言わない (実在も 0 件)。
     */
    name: 'setHTMLUnsafe / parseHTMLUnsafe / createContextualFragment / srcdoc',
    pattern: /\.setHTMLUnsafe\s*\(|\bparseHTMLUnsafe\s*\(|\.createContextualFragment\s*\(|\bsrcdoc\s*=/,
    codeOnly: true,
    rationale:
      '上の規則と同じ DOM XSS sink の別名 (invariant #9)。' +
      'React の描画だけを使うこと — 文字列から DOM を作る必要が本当に出たら、' +
      'この台帳に理由つきで例外を登録する',
  },
  {
    // `writeln` も同じ sink。`write` だけを見ていると別名で抜けられる。
    name: 'document.write / writeln',
    pattern: /\bdocument\.write(?:ln)?\s*\(/,
    rationale: 'DOM XSS sink — invariant #9',
  },
  {
    name: 'shell.openExternal direct call outside main process',
    pattern: /shell\.openExternal/,
    // 2026-10-30 (パス 559 · T-220) から OS の口は `osSinks.ts` の包みだけが呼ぶ —— 包みは関門が作る印つきの型
    // (VettedExternalUrl) しか受けないので、main.ts (IPC と窓の扉) と oauth.ts (同意画面) は包みを通る。
    // それまでは main.ts と oauth.ts の 2 本が素で呼んでいた。
    allowFile: (rel) => rel === 'src/main/osSinks.ts',
    rationale: 'invariant #5 — external URLs flow through app:openExternal',
  },
  {
    // `serviceHub.invoke()` の戻り値を捨てている呼び出し。
    //
    // `action:invoke` は失敗しても reject せず `{ ok: false, code, message }` を
    // 返す (未知のサービス・未登録アクション・トークン未設定・アクション内の
    // throw をすべて戻り値で表す)。したがって戻り値を捨てると **失敗が成功と
    // 区別できなくなる**。2026-08 の監査時点で `VoiceCommandBar.performIntent`
    // が実際にそうなっており、トークン未設定でも「実行した」ことになって
    // 対象ページへ遷移していた (「GitHub に issue を作って」が黙って何も
    // 作らない)。
    //
    // 見るのは「文の先頭が await/void 付きの invoke で、代入も return も
    // されていない」形だけ。`const r = await …` / `return await …` /
    // `(await …).ok` は素通りする。網羅ではなく、この書き方の再発を止めるもの。
    name: 'serviceHub.invoke の戻り値を捨てている',
    pattern: /^\s*(?:await|void)\s+window\.serviceHub\??\.invoke\b/,
    codeOnly: true,
    rationale:
      'invoke は失敗を例外ではなく戻り値で返すため、捨てると失敗が成功に見える。' +
      'classifyActionResult (renderer/data/actionOutcome.ts) を通して、' +
      'failed なら理由を出し、成功を装う遷移をしないこと',
  },
  {
    name: 'window.open',
    pattern: /\bwindow\.open\s*\(/,
    // 唯一の例外がブラウザ版の外へ開く口の包み (`vettedSinks.ts` · パス 559 · T-220)。包みは関門
    // (externalUrlOrNull) が作る印つきの型しか受けず、noopener,noreferrer を固定する。web-shim の
    // openExternal はその包みを呼ぶ (2026-10-30 まで web-shim が素で呼んでいた)。
    allowFile: (rel) => rel === 'src/renderer/vettedSinks.ts',
    // 散文で経緯を書けるように、コメント行は数えない。コメントの中の
    // 呼び出しは実行されないので、見逃しにはならない。
    codeOnly: true,
    rationale:
      '外部 URL は serviceHub.openExternal 経由に統一する (CLAUDE.md の規約)。' +
      'blob:/data: を window.open すると生成元と同一オリジンの文書になり、' +
      'そこで走るスクリプトが IndexedDB と localStorage に届く',
  },
  {
    name: 'unredacted response body in an error message',
    // 「redactSecrets を通していない行で body.slice( を使っている」を捕まえる。
    // 否定先読みで同一行の redactSecrets を除外している。
    pattern: /^(?!.*redactSecrets).*\bbody\.slice\(/,
    // 走査は行単位なので、`const body = await res.text()` → `body.slice(...)`
    // という**このリポジトリで実際に使われている書き方**しか見ない。
    // `(await res.text()).slice(...)` のように書けばすり抜ける。網羅ではなく、
    // 既にある書き方の再発を止めるためのもの。
    codeOnly: true,
    rationale:
      '連携先が応答に資格情報を反射しうる。このエラー文字列は画面にそのまま出て' +
      '不具合報告にも貼られるので、shared/redact.ts の redactSecrets を通す。' +
      'jsonFetch / http.ts / oauth.ts / proxy.ts は最初から通していたが、' +
      '同じ書き方の 8 箇所が素通しだった',
  },
  {
    name: 'markup / Markdown escaping / color / control-char check reimplemented outside its shared module',
    // マークアップ用エスケープの自前実装（実体参照 '&amp;' を自分で書いている行、
    // または 5 文字クラスをまとめて置換している行）、色の判定の自前実装
    // （`#RRGGBB` の正規表現）、制御文字の判定の自前実装（`=== 0x7f`）を捕まえる。
    // いずれも「利用者の入力が、書き出したファイルや通信の宛先になる」経路を
    // 守る判断で、写経すると必ずどれかが緩む。
    //
    // 制御文字を `=== 0x7f` の形に限っているのは、
    // `components/serviceActionUtils.ts` の `isStrippableControlChar` が
    // **別の判断**だから。あちらはメモの保存前サニタイズで、タブ・改行は残し
    // C1 (0x80–0x9f) まで落とす。URL を弾く判定とは保つものが違うので、
    // 1 つに畳むと片方の意図が壊れる。範囲比較 (`>= 0x7f && <= 0x9f`) は
    // 通し、等値比較だけを見る。網羅ではなく、既にある書き方の再発を止めるもの。
    // Markdown の区切り `|` を自前で落としている行 (`.replace(/\|/g, …)`) も
    // 見る。**この検出はもともと HTML/XML の形しか見ていなかった**ので、
    // `main/clients/stocks.ts` が関数内に持っていた
    // `escMd = s => s.replace(/\|/g, '\\|')` は網に掛からなかった。
    // 形が違うだけで守っているものは同じ (書き出したファイルに利用者や
    // AI の応答が埋まる経路) なので、同じ 1 つへ寄せる。
    // 2026-08-23: **危ない方が素通りしていた。** 上の 3 つは「`&` を `&amp;` に
    // する」「`[&<>…]` の文字クラス」を見るので、*正しく書けている*写経しか
    // 掛からない。実測すると
    //
    //     s.replace(/&/g, '&amp;').replace(/</g, '&lt;')   → 鳴る
    //     s.replace(/</g, '&lt;').replace(/>/g, '&gt;')    → 鳴らない  ← 危ない方
    //
    // で、後者は `"` と `'` を落としていない —— 属性に埋めると値から抜け出せる。
    // `gen-econ-asset-chart.cjs` で実際に起きた形そのもの (下の rationale)。
    // 実体参照を**作り出している** `.replace(…, '&lt;')` を最後の枝で見る。
    // 復号側 (`.replace(/&lt;/g, '<')`) は置換先が実体参照でないので掛からない。
    pattern: /\.replace\(\s*\/(?:&\/g\s*,\s*'&amp;'|\[&<>|\\\|\/g)|\[0-9a-fA-F\]\{6\}|===\s*0x7f\b|\.replace\([^)]*,\s*'&(?:lt|gt|quot|amp|#39|#x27);'/i,
    // 出荷コード (src/**) だけを見る。scripts/ の図生成は素の CJS で
    // TS の共有実装を読めないため対象外にしている — ただし落とす文字は
    // **揃っていなかった** —— 2026-08 に `gen-econ-asset-chart.cjs` を直したとき、
    // `build-landing.cjs` と `gen-econ-history-chart.cjs` は `'` を落として
    // おらず、この注記だけが「揃えてある」と言っていた (2026-08-23 実測で
    // 判明・両方に足した)。今は 3 つとも 5 文字で、
    // `src/shared/__tests__/buildScriptEscapes.test.ts` が字面で留める。
    allowFile: (rel) =>
      !rel.startsWith('src/') ||
      rel === 'src/shared/escape.ts' ||
      rel === 'src/shared/controlChars.ts' ||
      // 出口のエスケープではない (台帳の注記を参照)。件数つきで留めてあるので、
      // このファイルに 2 つめが増えれば鳴る。
      rel === 'src/shared/securityRange.ts',
    codeOnly: true,
    rationale:
      'escape.ts の冒頭に「アプリ全体で 1 つだけ持つ」と書いてあるのに、' +
      '2026-08 時点で main の business.ts / stocks.ts と renderer の ' +
      'stocksAnalysisWeb.ts に写経が 3 つ残っていた。' +
      'この種の関数は片方だけ文字を足し忘れても見た目に出ず、' +
      '「その書き出しだけエスケープが漏れる」状態が静かに残る。' +
      '実際にビルドスクリプト側では 1 つだけ " と \' を落としていなかった。' +
      '説明で 1 つだと言うのではなく、増やせないようにする。' +
      '色の判定 (`#RRGGBB`) も同じ理由で 1 つにした — main の templates.ts と ' +
      'renderer の TemplatesPage.tsx に同じ正規表現が 1 つずつあり、' +
      'さらに shared には受け入れ範囲の違う safeColor があって判断が 3 通りに割れていた。' +
      '制御文字の判定 (0x7f) も同じで、shared/atlassianSite.ts が持っていたものを ' +
      'shared/aiEndpoint.ts が書き直しかけたので shared/controlChars.ts へ寄せた — ' +
      '「0x1f まで」か「0x20 未満」か、0x7f を入れるかは一見して差が出ない。' +
      'Markdown のエスケープ (`|`) も 2026-08-20 に同じ形で見つかった — ' +
      '書き出しが 3 箇所あって stocks.ts だけが `|` を落とし、' +
      'stocksAnalysisWeb.ts と business.ts は素通しだった。' +
      'この検出が HTML/XML の形しか見ていなかったので気付けなかった',
  },
  {
    // 切ってから伏せる書き方。`redactSecrets(body.slice(0, 200))` は
    // **模様の終わりを切り落として規則ごと外す**ので、見えている秘密が
    // そのまま残る。2026-08-21 の実測では、閉じ引用符が切り口の外側に
    // 落ちる位置で 60 文字のトークンが**全部**残った (断片ではない)。
    // 正しい順序は shared/redact.ts の `redactForMessage` が 1 つだけ持つ。
    //
    // **切り方の綴りは 2 つある** (2026-09-13 · パス 196)。パス 196 で
    // `redactForMessage` の内側を `input.slice(…)` から
    // `clampToCeiling(input, …)` (文字境界で切る) に替えたところ、
    // この規則が**その行を見なくなった** —— 意味は同じ「切ってから伏せる」
    // なのに、綴りが変わったので当たらない。台帳の例外が「効いていない」と
    // 鳴ったので気付けた (パス 25 の無言 pragma と同じ形を、自分で作りかけた)。
    // 規則は**切る意味**を追う: `.slice(` と `clampToCeiling(` の両方を見る。
    name: 'redactSecrets(x.slice(…)) — 切ってから伏せている',
    pattern: /redactSecrets\s*\(\s*[^)]*(?:\.slice\s*\(|clampToCeiling\s*\()/,
    allowFile: (rel) => !rel.startsWith('src/') || rel === 'src/shared/redact.ts',
    codeOnly: true,
    rationale:
      '`redactSecrets` は模様で秘密を見つけるので、模様の終わり ' +
      '(JSON の閉じ引用符 / Bearer の 16 文字 / 接頭辞の 8 文字) が ' +
      '切り落とされると規則そのものが当たらず、見えている秘密が残る。' +
      '2026-08-21 の監査時点で呼び出し 17 箇所すべてがこの順序で書かれており、' +
      '実測で 60 文字のトークンが全部残る位置があった。' +
      'この文字列は画面に出て不具合報告に貼られる — それが redactSecrets の存在理由。' +
      '`redactForMessage(body, 200)` を使うこと',
  },
  {
    // 食事補助の非課税限度額を地の文で書いた箇所。2026-04-01 施行の改正で
    // 3,500 円 → 7,500 円になったが、この数字は**出典もゲートも無いまま
    // 4 箇所に地の文で**書かれていたので、4 か月以上どこも古いままだった。
    // しかも画面の会社負担の既定値は 7,500 円で、免責文が掲げる 3,500 円の
    // 上限を自分で超えていた。値は `MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN` が
    // 1 つだけ持ち、出典と施行日をとなりに置いてある。
    name: '食事補助の非課税限度額を地の文に書いている (3,500 円は改正前の値)',
    pattern: /3,500\s*円|月\s*3500\b/,
    allowFile: (rel) =>
      !/welfare/i.test(rel) || rel === 'src/shared/welfareScheme.ts',
    codeOnly: false,
    rationale:
      '2026-04-01 施行の改正 (令和8年3月31日付 法令解釈通達・所得税基本通達 36-38の2) で ' +
      '食事の現物支給の非課税限度額は月 3,500 円から 7,500 円になった。' +
      '42 年ぶりの引き上げで、深夜勤務者の夜食代の金銭支給も 300 円から 650 円になっている。' +
      '古い上限を掲げると、規程を読んだ人が非課税枠を実際より小さく見積もる。' +
      '`MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN` を使うこと',
  },
  {
    name: 'child_process exec/spawn',
    /*
     * **呼び方を数え上げず、モジュールへの到達を塞ぐ。**
     *
     * 元の式は `child_process` と呼び名が**同じ行に、その順で**並ぶことを
     * 求めていた。ところが自然な書き方は逆順になる。実測 (2026-08-23) ——
     * 8 通りのうち **7 通りが素通り**した:
     *
     * ```
     *   ★素通り  import { execSync } from 'node:child_process';
     *   ★素通り  const { execSync } = require('child_process');
     *   ★素通り  import cp from 'node:child_process';   +  cp.execSync(cmd)
     *   捕まる    require('child_process').execSync(cmd);
     * ```
     *
     * 実際に `src/main` へ `import { execSync }` と呼び出しを足すと、
     * `lint:forbidden` / `lint:imports` / `typecheck` の **3 つとも緑**だった。
     * 不変条件 #9 (実行時コードからサブプロセスを起動しない) は
     * **書いてあるだけで、守らせている物が無かった**。
     *
     * 呼び方は無数にあるが、**モジュールを読み込まずには呼べない**。
     * だから読み込みの側を見る —— 悪い形を数え上げるのではなく、
     * 入口で判定する (`exportPaths.ts` と同じ考え方)。
     */
    pattern: /(^|[^\w.])(node:)?child_process\b/,
    // Build/dev scripts are allowed; runtime src is not.
    // この門自身も除く —— 上の注記が**標本として**禁止の字面を抱えるため
    // (ReDoS の門が自分の標本を指摘したのと同じ形)。
    allowFile: (rel) => rel.startsWith('scripts/'),
    rationale: 'invariant: no subprocess execution from runtime code paths',
  },
  {
    name: 'Ollama write-side endpoints in network code',
    // Only flag if the string appears as part of an actual URL/path
    // construction: preceded by `/`, in a template literal or quoted
    // string used in a fetch context. JSX display text wrapped in
    // <code>…</code> tags is rendered statically and doesn't reach
    // the network (the renderer's CSP `connect-src 'self'` blocks it).
    pattern: /\/api\/(pull|create|push|copy|delete|blobs|upload)\b/,
    // Skip renderer pages (display only; can't make network calls per CSP)
    // and the two modules that *define* the deny-list: the Ollama client
    // (ALLOWED_ENDPOINTS) and src/shared/ollama.ts (OLLAMA_READ_PATHS —
    // the allowlist both processes share). Both enumerate these paths in
    // order to refuse them, and the advisory ledger notice (advisoryLedgerNotice /
    // OLLAMA_ADVISORIES) must name them for the user-facing warning to mean anything. Listed as exact paths, not a
    // prefix, so a new file under src/shared/ is still checked.
    allowFile: (rel) =>
      rel === 'src/main/clients/ollama.ts' ||
      rel === 'src/shared/ollama.ts' ||
      rel === 'src/shared/ollamaCore.ts' ||
      // CLI も「呼ばない API」を明記して利用者に伝える必要がある (--help に出る)。
      rel === 'scripts/ollama-cli.cjs' ||
      rel.startsWith('src/renderer/'),
    rationale: 'invariants #7-#8 — these endpoints are CVE prone',
  },
  {
    /*
     * 表への所属判定に `in` を使う形。**`in` はプロトタイプ鎖まで辿る**ので、
     * 表に無い 'constructor' / 'toString' / '__proto__' / 'valueOf' /
     * 'hasOwnProperty' / 'isPrototypeOf' / 'propertyIsEnumerable' /
     * 'toLocaleString' の 8 個が**すべて通る**。
     *
     * 2026-08-22 の走査で 2 件見つかった:
     *   - `business.ts` の `isBusinessCategoryId` —— IPC 境界で
     *     `askBusinessAdvisor` の `categories` を絞る唯一の番人。8 個とも
     *     通っていて、外部 API へ送るプロンプトに載っていた
     *   - `screenshot.cjs` の smoke スタブ突き合わせ —— **不足を数える**検査
     *     なので、見落とす側に倒れる
     * 判断自体は `templates.ts` の `isTemplateId` に先に書いてあった
     * (「`in` ではなく `Object.hasOwn` を使う」)。**1 か所に書いても隣は直らない**。
     *
     * 散文の "in" を避けるため、右辺が大文字定数 (この repo の表の命名) で、
     * その直後が式の切れ目 `) ; , ?` か行末のときだけ当てる。
     * `for (const k in TABLE)` は左辺の直前が `const`/`let`/`var` なので外す
     * (`for...in` は列挙可能な自前の性質しか回さないため、この穴は無い)。
     */
    name: '表への所属判定に in を使っている',
    pattern:
      /(?:^|[^\w.$])(?<!\b(?:const|let|var)\s)(?:[A-Za-z_$][\w$.]*|'[^']*'|"[^"]*")\s+in\s+[A-Z][A-Z0-9_]{2,}\s*(?=[)\];,?]|$)/,
    codeOnly: true,
    rationale: 'プロトタイプ鎖まで拾う — Object.hasOwn か Set(...).has を使うこと',
  },
  /*
   * OAuth の認可 / トークン端点は **ハードコードされた表からしか来ない**。
   *
   * `lint:network-targets` の台帳は `src/main/oauth.ts` の
   * `fetchFn(config.tokenUrl, …)` を「変数の送り先」として認めているが、
   * その理由は **「OAUTH_CONFIGS がハードコードだから」**の一点である
   * (台帳の `guard` にそう書いてある)。送信直前の `assertHttpsEndpoint` が
   * 見るのは**スキームだけでホストは見ない**ので、表が変数由来になった瞬間、
   * client secret と認可コードの送り先を外部が選べるようになる。
   *
   * その前提は 2026-08-25 まで**散文でしか書かれていなかった**。実際に
   * `oauth:authorize` が第 3 引数で tokenUrl を受け取るように変えても、
   * 鳴るのは integrity chain (「保護ファイルが変わった」) だけで、
   * **意味を見ているゲートは 1 つも無い**。ここで機械の主張にする。
   *
   * 許すのは 2 形だけ: `'https://…'` の文字列リテラルと、型宣言の
   * `: string;`。短縮記法 (`{ ...base, tokenUrl }`) も塞ぐ ——
   * これを開けると値の出どころが行から読めなくなる。
   * 実測の誤検知 0 (src/ 410 ファイル・既存 22 行すべて通過)。
   */
  {
    name: 'OAuth の端点が定数の https リテラルでない',
    pattern:
      /\b(?:authorizeUrl|tokenUrl)\s*:(?!\s*(?:'https:\/\/|"https:\/\/|string;))|(?<![.\w])(?:authorizeUrl|tokenUrl)\s*[,}]/,
    codeOnly: true,
    rationale:
      'OAuth の端点は src/main/oauth.ts の OAUTH_CONFIGS (ハードコード表) からしか'
      + ' 来てはいけない。送信直前の assertHttpsEndpoint はスキームしか見ないので、'
      + ' 端点が変数由来になると client secret と認可コードの送り先を外部が選べる。'
      + ' 値を変えたいなら表を直すこと (差し替え可能にする変更は、資格情報の宛先を'
      + ' 外部に委ねる変更と同義)',
  },
  /*
   * 秘密を prompt で受けない (2026-09-09 · パス 131)。
   *
   * ブラウザの prompt は入力を**平文で映す** (マスクが無い) ので、合言葉・トークンの
   * 入口には使えない。加えて Electron の renderer は prompt を実装しない
   * (null を返し console に "prompt() is and will not be supported" と出す) ——
   * つまりデスクトップ版ではその道が必ず「入力されなかった」に落ちる。
   * 復元の合言葉が 2026-09-09 までこの形だった (`components/BackupPanel.tsx` ——
   * 隣にマスクされた欄が在るのに、空なら prompt で訊いていた)。受けるなら
   * `type="password"` の欄で。`prompt` の直後に `(` が続く形だけを当てる
   * (性質名 `prompt:` / 変数 `prompt` / `buildPrompt(` は当てない)。
   */
  {
    name: 'prompt() で入力を受ける (平文で映る・Electron は未実装)',
    pattern: /\b(?:window|globalThis|self)\.prompt\(|(?<![\w.$])prompt\(/,
    codeOnly: true,
    rationale:
      'prompt() はマスクの無い平文の入力で、合言葉やトークンを受ける口にできない。'
      + ' Electron の renderer は prompt() を実装しておらず null を返すので、'
      + ' デスクトップ版ではその経路が必ず失敗する。type="password" の欄で受けること'
      + ' (components/BackupPanel.tsx の合言葉欄がその形)',
  },
];

/**
 * 行コメントか (行頭が `//` / `*` / `/*`)。
 *
 * 完全な構文解析ではない。狙いは「なぜこの書き方を禁じたか」を
 * ソースの散文で説明できるようにすることだけで、コメントの中の呼び出しは
 * 実行されないので、緩めても見逃しにはならない。
 */
function hitsCodeOnly(fp, line) {
  return fp.pattern.test(fp.codeOnly === true ? stripComments(line) : line);
}

/**
 * **例外が実際に効いている場所の台帳** (`規則名 :: パス`)。
 *
 * `allowFile` は規則に開けた穴である。他の台帳 (`lint:charset` の ALLOWLIST /
 * `lint:network-targets` の REVIEWED / `lint:mutation-scope` の KNOWN_BROAD) は
 * どれも双方向なのに、ここだけ片方向だった —— **規則が当たらなくなった後も
 * 例外は残り続け、そのファイルだけ永久に規則の外に居られる**。
 *
 * 双方向にする:
 *   - 台帳に無い場所で例外が効いた → 新しい穴。理由を書いて登録すること
 *   - 台帳にあるのに効かなかった   → もう要らない穴。削除すること
 *
 * (2026-08-22 の実測で、当時の 23 件はすべて生きていた = 死んだ例外は無かった。
 *  それを固定するための台帳であって、既知の負債の一覧ではない。)
 *
 * ## 件数まで留める (2026-08-23)
 *
 * 双方向にしても**粒度がファイル単位**だったので、例外の効いているファイルは
 * **その規則から丸ごと外れて**いた。実測: `web-shim.ts` へ `noopener` 無しの
 * `window.open(u, '_blank')` を足しても**緑のまま**通った
 * (`window.open :: src/renderer/web-shim.ts` の例外が新しい違反まで覆う)。
 *
 * 鍵を `規則名 :: パス :: 件数` にした。例外のあるファイルに違反が増えれば
 * 件数が変わって鳴る。
 *
 * **残る隙間 (正直に書く)**: 正当な 1 件を消して同時に危ない 1 件を足すと
 * 件数が変わらない。一致行の中身まで台帳に載せれば閉じるが、
 * 変数名を変えただけで鳴る台帳になり、読む人が中身を追えなくなる。
 * 「新しい違反が増える」ほうが実際に起きる形なので、そちらを取った。
 */
const KNOWN_SUPPRESSIONS = [
  // child_process: ビルド/開発の道具だけが使う。**実行時コード (src/) は 0 件**で、
  // そこが規則の目的 (不変条件 #9)。規則を「モジュールへの到達」で見るよう
  // 直した結果、これまで素通りしていた import 形が全部当たるようになり、
  // scripts/ 側で例外が効く場所が可視化された (2026-08-23)。
  'child_process exec/spawn :: scripts/check-import-boundaries.cjs :: 2',
  // 2026-09-20 (パス 342): `src` の外の網の口の母集団を **git に聞く**
  // (`git ls-files --cached --others --exclude-standard`)。無視の規則を書き写すと
  // `dist/` / `dist-electron/` の生成物を拾って母集団が走るたびに変わるし、
  // 未追跡のファイルを落とすと「手元では緑・CI では赤」になる (パス 341 の実績)。
  // 引数は固定でシェルを経由しない (`execFileSync`)。2 件は require と呼び出し。
  'child_process exec/spawn :: scripts/lint-network-targets.cjs :: 2 (code 1)',
  // 報告の「生存」を 1 件ずつ原文へ当てて `vitest related` を走らせる定期点検の道具
  // (パス 356)。**検査を実際に走らせずには成り立たない** —— 目的は
  // 「その書き換えで本当に誰も鳴らないか」を測ることそのものである。
  // 引数は固定でシェルを経由しない (`execFileSync` に配列で渡す)。1 件は呼び出し。
  'child_process exec/spawn :: scripts/verify-survivors.cjs :: 1',
  // Mamori の対戦場 (2026-11-08): 守る側と攻める側を、ネットワーク・ファイル・子プロセスを全部閉じた箱
  // (`unshare -rn node --permission` の子プロセス) の中で戦わせる審判。**箱を別プロセスに作らずには成り立たない**
  // (vm は安全境界ではないので外側の箱が要る)。引数は固定の配列でシェルを経由せず、渡す物は仮想データの JSON だけ
  // (標準入力)、環境変数は空。箱の中の物は本物の秘密を 1 つも持たない。1 件は呼び出し。
  'child_process exec/spawn :: scripts/lib/mamori-arena-judge.cjs :: 1',
  // 対戦場の津波 (2026-11-09): 箱を走らせる審判は同期なので、波を箱の組ごとに別プロセスの CLI へ割って並べる。引数は固定の配列でシェルを経由せず、環境変数は継ぐだけ。1 件は呼び出し。
  'child_process exec/spawn :: scripts/lib/mamori-arena-wave.cjs :: 1',
  // 言語を育てる輪 (2026-11-18): 「能力モジュールを直接 import する壁は Mamori へ移せない」を判定するための
  // **モジュール名の一覧** (`CAPABILITY_MODULES` —— 本物は `src/shared/mamori/checker.ts`) に、名前が文字列として 1 つ在るだけ。
  // この本は子プロセスを作らない (require も呼び出しも 0 件)。1 件はその一覧の中の綴り。
  'child_process exec/spawn :: scripts/mamori-growth.cjs :: 1',
  // 実物のデスクトップアプリを起動する道具。`electron .` を子プロセスで
  // 立ち上げ、8 秒生きているかと致命的な出力の有無を見る。起動そのものを
  // 確かめるのが目的なので、プロセスを作らずには成り立たない。
  'child_process exec/spawn :: scripts/smoke-app.cjs :: 1',
  // 梱包した実物 (electron-builder --dir の unpacked) を起動する道具 (threat: T-165)。梱包 (electron-builder・
  // @electron/fuses の読み取り) とバイナリの起動そのものが目的なので、プロセスを作らずには成り立たない。
  // 引数は固定の配列でシェルを経由せず、渡す値はリポジトリ内の道と一時ディレクトリだけ。
  'child_process exec/spawn :: scripts/smoke-packaged.cjs :: 1',
  'child_process exec/spawn :: scripts/verify-packaged-fuses.cjs :: 1',
  // セキュリティの床を測り直す道具 (`npm run audit:floors`)。床ちょうどの版だけを持つ
  // **使い捨ての依存関係**を一時ディレクトリに作り、`npm install --package-lock-only` と
  // `npm audit --json` を子プロセスで走らせる。npm の解決と勧告データベースを使うのが目的
  // なので、プロセスを作らずには成り立たない。渡す引数は台帳 (`SECURITY_FLOORS`) の
  // パッケージ名と版だけで、シェルを経由しない (`execFileSync`)。
  'child_process exec/spawn :: scripts/audit-floors.cjs :: 1',
  // 資格情報の形を追跡ファイルから探す門 (`lint:secrets`・パス 509)。母集団は
  // `git ls-files` に聞く (固定の引数・シェルを経由しない `execFileSync`)。
  // 無視の規則を書き写すと母集団が走るたびに変わるので、git の答えを使う。1 件は呼び出し。
  'child_process exec/spawn :: scripts/lint-secrets.cjs :: 1',
  // 悪意のあるコードの形を探す門 (`lint:malware`・パス 510)。`git ls-files` を配列渡しで読む
  // (`execFileSync`・シェルを経由しない)。合計 5 件 (注記と見本の綴りを含む) のうち実行は 3 か所。
  // 実行の綴りの台帳は `lint-malware.cjs` の ACCEPTED が件数で縛る。
  'child_process exec/spawn :: scripts/lint-malware.cjs :: 5 (code 3)',
  // 固定回数の待ちへの依存を**振る舞いで**測る定期点検の道具 (パス 369)。
  // 周回数を 0 に書き換えた検査を `npx vitest run <ファイル…>` で実際に走らせる ——
  // 「その回数に依っているか」は走らせないと答えが出ないので、
  // プロセスを作らずには成り立たない。母集団は `git ls-files` に聞き、
  // どちらも引数を配列で渡す (シェルを経由しない)。
  'child_process exec/spawn :: scripts/audit-tick-sensitivity.cjs :: 1',
  // 台帳の穴を開け直す道具 (パス 565 · threat: T-226)。守りを直す前の形へ戻す書き換えを
  // 当てて、名指しの回帰検査が鳴るかを `npx vitest run` で測る —— 「本当に鳴るか」は
  // 走らせないと答えが出ないので、プロセスを作らずには成り立たない。引数は配列で渡し、
  // 書き換えは git worktree の写しの上で当てて `finally` で戻す (シェルを経由しない)。
  'child_process exec/spawn :: scripts/threat-ablation.cjs :: 1',
  // 「正しい行 + 1 欄だけ壊す」全面走査の定期点検の道具 (パス 441)。
  // `npx vitest run --config vitest.audit.config.ts` を子プロセスで走らせる ——
  // 「壊れた 1 行の下で 74 画面が投げるか」は**実際に描かないと答えが出ない**ので、
  // プロセスを作らずには成り立たない。引数は固定の 5 語で、シェルを経由しない
  // (`spawnSync` に配列で渡す)。
  'child_process exec/spawn :: scripts/audit-malformed-fields.cjs :: 1',
  // 「注記が答えになっている検査」の定期点検の道具 (パス 465)。注記の本文を
  // 無意味にしてから `npm test` を子プロセスで走らせる —— 「この検査は注記に
  // 騙されているか」は**走らせないと答えが出ない** (綴りに現れない) ので、
  // プロセスを作らずには成り立たない。引数は固定の 1 語で、シェルを経由しない
  // (`spawnSync` に配列で渡す)。書き換えたソースは `finally` で必ず戻し、
  // **戻したことを内容で照合する**。
  'child_process exec/spawn :: scripts/audit-comment-blind.cjs :: 1',
  // 「ゲートの床」の定期点検の道具 (パス 468)。隔離した写し (git worktree) を作り、
  // 母集団を空にしてから**ゲート自身を子プロセスで走らせる** —— 測るのは終了コードで、
  // 「空にしても落ちないか」は走らせないと答えが出ない (床の綴りは 7 通りあり、
  // どれを数えても取りこぼす)。引数は台帳のリテラルで、シェルを経由する形は
  // `git` の呼び出しと空にする手だけ (どちらもこの道具が組んだ文字列で、外から
  // 値は入らない)。写しは `finally` で必ず片付ける。
  // (2 件目はパス 470 —— self-test が前置きを子プロセスで実際に走らせて、
  //  `keep` がどの群も空にしないこと・広い一覧だけが間引かれることを確かめる。
  //  このプロセスの fs を書き換えずに測るには子プロセスが要る。)
  'child_process exec/spawn :: scripts/audit-gate-floors.cjs :: 2',
  // `mutate` に載っているファイルを触ったパスが、そのファイルだけを測る道具 (パス 479)。
  // 週次の変異検査 (`mutation.yml`) は `thresholds.break = 99.8` を掛けるが per-PR には
  // 無いので、**触った側がその場で測れないと赤は 6 日後に別の人の変更として出る**
  // (実測: パス 478 が `sourceVerification.ts` を 98.92% に落としていた)。
  // 子プロセスは 2 通り —— `git` (変更ファイルの一覧・引数は固定リテラル) と
  // `npx stryker` (測る対象は `mutate` の台帳と git の一覧の**積**なので、外から
  // 任意の道は入らない)。どちらもシェルを経由しない。測ったあとは `finally` で
  // `.stryker-incremental.json` と `reports/mutation` を消す (古い incremental は
  // **偽の生存**を作る —— config の `_commentEquivalentPragmas` が 2026-08 の実例を持つ)。
  'child_process exec/spawn :: scripts/audit-mutate-changed.cjs :: 1',
  // `verify:all` を止まらずに全ゲート回して落ちた物を一度に挙げる定期点検の道具
  // (`scripts/audit-verify-keep-going.cjs`・パス 526)。子プロセスは `npm run <ゲート名>` だけで、
  // ゲート名は `package.json` の `verify:all` の本文から導く (外から任意の物は入らない)。シェルは経由しない。
  'child_process exec/spawn :: scripts/audit-verify-keep-going.cjs :: 1',
  // Rust → Wasm の検算役を組む script (`scripts/build-mamori-verify.cjs`・2026-11-02)。子プロセスは `cargo build`
  // (固定の引数・`--locked`) と `rustc --version` だけで、シェルを経由しない (`execFileSync` に配列で渡す)。
  // 組んだ物の sha256 は BUILD.json に残り、rustVerifier.test.ts と `--check` が突き合わせる。
  'child_process exec/spawn :: scripts/build-mamori-verify.cjs :: 1',
  // SHA 固定の 40 桁が実在の commit で注記の版と同じ物かを `git ls-remote` / `git fetch` で測る
  // 定期点検の道具 (`scripts/audit-pinned-action-shas.cjs`・パス 534)。子プロセスは `git` だけで、
  // リポジトリ名・タグ・SHA は厳しい正規表現を通した後に固定の形へ組む。シェルは経由しない。
  'child_process exec/spawn :: scripts/audit-pinned-action-shas.cjs :: 1',
  // オーケストレーションの書き手 (`record` / `import-requests`) が、書き上がる台帳を
  // **書く前に門そのもの** (`verify-orchestration.cjs --registry <一時ファイル>`) で検める
  // (パス 484)。門の中身を関数として写すと「書き手が正しいと思う台帳」と「CI の門が正しいと
  // 思う台帳」が 2 つになるので、プロセスごと走らせる。引数は固定 (node 自身の実行ファイル・
  // 門の道・一時ファイルの道) で、シェルを経由しない (`spawnSync` に配列で渡す)。
  // 取り込む要望文は引数にも環境にも渡らない (一時ファイルの中身として門が読むだけ)。
  'child_process exec/spawn :: scripts/orchestrate.cjs :: 1',
  // 走査を「一部だけ」殺す前置き (パス 470 で 2 つ目の数え方を包んだ)。
  // `git ls-files` の出力を母集団にするゲートは木を歩かないので、同期実行の
  // 戻り値を包む以外に間引く手が無い。**呼び出しは元の実装へそのまま委ね**、
  // 一覧を濾すだけ (新しいプロセスは作らない)。1 件はコード・1 件は注記。
  'child_process exec/spawn :: scripts/lib/partial-scan-preamble.cjs :: 2 (code 1)',
  // 週次の依存監査。`npm audit --json` を全体と --omit=dev の 2 回走らせて
  // 突き合わせる。npm の勧告データベースを使うのが目的なので、
  // プロセスを作らずには成り立たない。引数は固定 (シェルを経由しない execFileSync)。
  'child_process exec/spawn :: scripts/dependency-audit-report.cjs :: 1',
  'child_process exec/spawn :: scripts/knowledge-autopilot.cjs :: 1',
  // 追跡ファイルの一覧 (`git ls-files -z`) を引く**共有の 1 つ** (2026-09-25 · パス 471)。
  // パス 470 は `lint-repo-size.cjs` / `lint-shell.cjs` に写しを 1 つずつ置いていたが、
  // 木を歩く 6 ゲートが 3 人目の消費者になったので中心へ出した
  // (法則 `center-then-count-callers`)。引数は固定でシェルを経由しない (execFileSync)。
  'child_process exec/spawn :: scripts/lib/tracked-cross-check.cjs :: 1',
  'child_process exec/spawn :: scripts/lint-shell.cjs :: 1',
  'child_process exec/spawn :: scripts/mcp-check.cjs :: 1',
  'child_process exec/spawn :: scripts/mutate-changed.cjs :: 1',
  'child_process exec/spawn :: scripts/progress.cjs :: 1',
  'child_process exec/spawn :: scripts/quality-report.cjs :: 1',
  'child_process exec/spawn :: scripts/session-context.cjs :: 1',
  // 生成物の実行 ID (YYYYMMDD) の刻印。利用者に見せる日付ではなく、走るのは UTC の CI。
  // TS の helper (`localIsoDate`) を .cjs から import できない (2026-09-02)。
  '今日を UTC で取る (new Date().toISOString().slice(0, 10)) :: scripts/orchestrate.cjs :: 1',
  // 週次の依存監査の**実行日の刻印**。走るのは UTC の CI (毎週日曜 22:00 UTC) で、
  // 利用者の画面には出ない。報告の文面も「(UTC)」と明記する。
  // TS の helper (`localIsoDate`) を .cjs から import できないのは orchestrate.cjs と同じ。
  '今日を UTC で取る (new Date().toISOString().slice(0, 10)) :: scripts/dependency-audit-report.cjs :: 1',
  // 脅威ウォッチ (T-164) の窓の基準日。KEV の `dateAdded` が UTC の日付なので比べる側も UTC。
  '今日を UTC で取る (new Date().toISOString().slice(0, 10)) :: scripts/threat-watch.cjs :: 1',
  'Ollama write-side endpoints in network code :: scripts/ollama-cli.cjs :: 1 (code 0)',
  // 2026-09-14 (パス 248): 3 → 2。許可表を `OLLAMA_READ_PATHS` から組み立てるようにした際、
  // ヘッダの docblock が同じ経路名を**もう一度**並べていたのをやめた —— 2 か所で数え上げても
  // 守りは増えず、抑止する字面が増えるだけである。今の 2 行はどちらも `ALLOWED_ENDPOINTS` の注記。
  'Ollama write-side endpoints in network code :: src/main/clients/ollama.ts :: 2 (code 0)',
  'Ollama write-side endpoints in network code :: src/renderer/pages/OllamaPage.tsx :: 2',
  // 2026-09-09 (パス 139): 3 → 8。脆弱性の台帳 OLLAMA_ADVISORIES の要約 5 行が「呼ばない口」の名前を
  // 事実として書く (Probllama = /api/pull、CVE-2024-39719/39721 と CVE-2026-7482 = /api/create、
  // CVE-2024-39722 = /api/push)。呼び出しではなく台帳の文言。
  'Ollama write-side endpoints in network code :: src/shared/ollamaCore.ts :: 4 (code 2)',
  // CSS の url() を組み立ててよい唯一の場所。`safeCssUrl` の本体で、
  // スキーム検証 (`safeImageSrc`) を通した値だけを引用して包む。
  // ここを例外にしないと関門自身が自分の規則に引っかかる。
  // (2026-08-24: 関門を `components/DataList.tsx` から `src/shared/` へ出した。
  //  変異検査の対象に `.tsx` が 1 件も無く、壁がコンポーネントに隠れていたため。
  //  **この台帳が双方向なので、移動した瞬間に「効いていない例外」として鳴った。**)
  // 保管領域を開けてよい 5 ファイル。**ここに足すのは「新しい保管層を作る」
  // という判断**であって、画面の都合で足すものではない。
  // 外から保管領域を覗いて検証する道具 (アプリの層とは逆向き)。
  // 2026-08-26: 1 → 6。「保存済みが本当に暗号化されているか」の走査に
  // **陽性対照** (平文バイトを植えて、同じ探し方が見つけること) を足した。
  // 対照が無いと `encrypted` は探し方が壊れていても出る。
  '保管領域 (IndexedDB) の内部を直接触っている :: scripts/runtime-security-exp.cjs :: 6',
  '保管領域 (IndexedDB) の内部を直接触っている :: scripts/soak-test.cjs :: 2',
  // 実機 E2E の vaultOpacity suite。**預けた資格情報が保存された姿で読めないこと**を
  // 外から確かめる。アプリの層を通しては見えない (通せば復号された値が返る) ので、
  // 生のまま舐めるのがこの検査の目的そのものである。
  // 2026-09-28 (パス 499): 13 → 16。crossTabData suite が、アプリの行ごとの錠
  // (`servicehub.record.<id>`) を**もう 1 枚のタブで持つ**ためにその行の id を読む
  // (open / transaction / objectStore の 3 行)。アプリの層は行の id を画面に出さないので、
  // 外から読むしかない。**読むだけで書かない** —— 錠が 2 枚のタブで同じ物かを実物で確かめる側である。
  // 2026-11-05 (旧UI廃止 S3): 16 → 18。村の殻は解錠だけでは業務レコードの DB を開かないので、vaultOpacity の陽性対照
  // (平文を植えて探し方が当たることを確かめる 2 本) は、固定の名前を開かず「既に在る DB のうち store を持つ最初の物」を探して植える
  // (存在しない名前を開くと空の DB を作ってしまう)。`indexedDB.databases()` と `open` の 2 行ぶん増えた。
  // 2026-12-30: 18 → 21。charts suite が、自分の記録 (架空の売上 42 件と資金計画 1 件) を保管領域へ直に置いてから「可視化」を開く
  // (open / transaction / objectStore の 3 行)。画面から 43 件を打ち込む代わりで、見るのはスマホ幅の割り付けだけである。
  '保管領域 (IndexedDB) の内部を直接触っている :: scripts/e2e/core.cjs :: 21',
  // 2026-09-09 (パス 136): 各保管層が自分の DB を消す (deleteRecordDatabase / deleteLibraryDatabase /
  // deletePreferencesDatabase — ハードリセットの在庫 security/eraseAll.ts が呼ぶ)。27→28 / 7→8 / 11→12。
  // 2026-09-28 (パス 500): 28→32。最新の 1 件を比べてから書く 2 つの口 (`insertIfLatest` /
  // `replaceLatestIfUnchanged`) が、比べてから書くまでを 1 つの readwrite 取引の中で行うために
  // 取引と索引の cursor を自分で開く (各 2 か所)。保管層そのものの実装なので、ここが唯一の置き場である。
  // 2026-12-31: 32→34。「最新でなければ消す」(`removeUnlessLatest`) が、最新かを確かめてから消すまでを
  // 1 つの readwrite 取引の中で行うために、取引と索引の cursor を自分で開く (2 か所)。同じく保管層そのものの実装である。
  '保管領域 (IndexedDB) の内部を直接触っている :: src/renderer/data/store.ts :: 34',
  // 2026-11-10 (MG-063): fsa.ts を Mamori へ移した。IndexedDB を触る 8 か所は判断を持たない host の口 (fsaHost.ts) へ移り、
  // 生成物の fsa.ts には 1 つも残らない (どの DB のどの鍵かは fsa.mamori が決めて引数で渡す)。
  '保管領域 (IndexedDB) の内部を直接触っている :: src/renderer/fs/fsaHost.ts :: 8',
  '保管領域 (IndexedDB) の内部を直接触っている :: src/renderer/library/library.ts :: 14',
  '保管領域 (IndexedDB) の内部を直接触っている :: src/renderer/network/proxyHost.ts :: 6',
  // 2026-09-07: 13 → 12。届かない後追い診断 (`indexedDB.databases()` で
  // 削除を再確認していた) を消したので、直接触る箇所が 1 つ減った。
  // 2026-11-15 (MG-070): vault.ts を Mamori へ移した。IndexedDB を触る 12 か所は判断を持たない host の口 (vaultHost.ts) へ移り、
  // 生成物の vault.ts には 1 つも残らない (どの store のどの鍵へ何を書くかは vault.mamori が決めて引数で渡す)。
  '保管領域 (IndexedDB) の内部を直接触っている :: src/renderer/security/vaultHost.ts :: 12',
  'CSS の url() へ生の値を差し込んでいる :: src/shared/imageUrlGate.ts :: 1',
  'hand-rolled RFC 2822 header line :: src/shared/rfc2822.ts :: 2',
  'hardcoded Claude model id :: src/shared/ai/providers.ts :: 2',
  // `build-academic-md.cjs` は docs/ACADEMIC_KNOWLEDGE.md の概念表を生成する素の CJS で、
  // TS の `escapeMarkdownInline` を読めないため同じ 4 置換の写しを持つ。写しが共有実装と
  // ずれていないことは `src/shared/__tests__/academicMdTable.test.ts` が同じ標本を
  // 両方に通して留める (規則に掛かるのは `|` と `<` の 2 行)。
  'markup / Markdown escaping / color / control-char check reimplemented outside its shared module :: scripts/build-academic-md.cjs :: 2',
  'markup / Markdown escaping / color / control-char check reimplemented outside its shared module :: scripts/build-landing.cjs :: 5',
  'markup / Markdown escaping / color / control-char check reimplemented outside its shared module :: scripts/gen-econ-asset-chart.cjs :: 5',
  'markup / Markdown escaping / color / control-char check reimplemented outside its shared module :: scripts/gen-econ-history-chart.cjs :: 5',
  // 2026-09-21 (パス 363): `inject-pwa.cjs` は注入先の文書自身の `:root { --bg }` を
  // 読んで theme-color を決める (それまでは `#fff7fa` の手書きで、3 文書のうち
  // ランディングに対して誤っていた)。素の CJS なので `src/shared/escape.ts` の
  // `isHexColor` を読めず、`#[0-9a-fA-F]{6}` の写しを 1 つ持つ。写しが共有実装と
  // ずれていないことは `src/shared/__tests__/hostChromeColorCensus.test.ts` が
  // **実物の関数と `isHexColor` に同じ標本を通して**留める。
  'markup / Markdown escaping / color / control-char check reimplemented outside its shared module :: scripts/inject-pwa.cjs :: 1',
  // `local-llm-handoff.cjs` の `sanitizeForModelfile` は Modelfile の SYSTEM 文へ入れる前に C0 制御文字と DEL を落とす。
  // 守るのは「URL を弾く判定」ではなく Modelfile の構文 (`"""` と制御文字で SYSTEM が壊れない) で、
  // タブ・改行は残す別の判断。`.cjs` は `.ts` の共有実装を読めない。振る舞いは localLlmHandoff.test.ts が留める。
  'markup / Markdown escaping / color / control-char check reimplemented outside its shared module :: scripts/lib/local-llm-handoff.cjs :: 1',
  'markup / Markdown escaping / color / control-char check reimplemented outside its shared module :: src/shared/controlChars.ts :: 1',
  'markup / Markdown escaping / color / control-char check reimplemented outside its shared module :: src/shared/escape.ts :: 5',
  // `securityRange.ts` は**出口のエスケープではない**。`applyEvasion` は
  // レッドチーム用に「実体参照で符号化した攻撃文字列」を*作る*側で、
  // 検出器がそれを見破れるかを試すためのもの。同じファイルの
  // `normalizeForDetection` は逆に実体参照を*復号*する (置換先が
  // 実体参照でないので、この規則には最初から掛からない)。
  'markup / Markdown escaping / color / control-char check reimplemented outside its shared module :: src/shared/securityRange.ts :: 1',
  'new Function :: orchestration/knowledge-context.cjs :: 1',
  'redactSecrets(x.slice(…)) — 切ってから伏せている :: src/shared/redact.ts :: 1',
  'sandbox: false (レンダラープロセスの OS サンドボックスを外す) :: scripts/overflow-check.cjs :: 1',
  'sandbox: false (レンダラープロセスの OS サンドボックスを外す) :: scripts/runtime-security-exp.cjs :: 1',
  'sandbox: false (レンダラープロセスの OS サンドボックスを外す) :: scripts/screenshot-dashboard.cjs :: 1',
  'sandbox: false (レンダラープロセスの OS サンドボックスを外す) :: scripts/screenshot.cjs :: 1',
  'sandbox: false (レンダラープロセスの OS サンドボックスを外す) :: scripts/soak-test.cjs :: 1',
  'shell.openExternal direct call outside main process :: src/main/osSinks.ts :: 1',
  'window.open :: src/renderer/vettedSinks.ts :: 1',
  '食事補助の非課税限度額を地の文に書いている (3,500 円は改正前の値) :: src/shared/welfareScheme.ts :: 2 (code 0)',
];

/**
 * **走査する場所と、そこに必ず在るはずの本数。**
 *
 * ## なぜ本数を書くのか (2026-09-07 実測)
 *
 * この検査には錨が 1 つあった —— `KNOWN_SUPPRESSIONS` の双方向照合である。
 * 走査が死んで例外の一致が消えれば「台帳にあるのに効いていない」で鳴る。
 * 実測で確かめた: `src` の走査を落とすと 20 件、`scripts` でも、
 * `orchestration` でも鳴る。
 *
 * **ところが錨は「例外が在る場所」にしか無い。** 同じ実測で、
 * `assets` の走査を落とすと **exit 0 のまま**だった (532 → 531 と 1 本減るだけ)。
 * その 1 本は `assets/sw.js` —— **出荷される Service Worker**、つまり
 * 単一 HTML の外側で全てのタブに常駐する唯一のスクリプトである。
 * この根を足したのは 2026-08-22 で、理由は下のコメントに書いてある通り
 * 「丸ごと見えていなかった」から。その直しに錨が無く、**同じ形で黙って
 * 元に戻れる**状態だった。
 *
 * 実測の内訳 (2026-09-07): src 452 / scripts 76 / build 0 /
 * orchestration 3 / assets 1 = 532。
 */
const SCAN_ROOTS = [
  { dir: 'src', min: 350 },
  { dir: 'scripts', min: 50 },
  {
    dir: 'build',
    min: 0,
    // 走査対象の拡張子は **今日 0 件** (electron-builder のアイコン png/svg だけ)。
    // 根を消さないのは、ここに置かれるのが `afterSign` などの**ビルドフック**で、
    // 置かれた日に見られていないと困る側だから。0 を明記して「床が無い」と
    // 「床が 0」を区別する。
    why: 'アイコンだけ。ビルドフックが置かれた日に見るための根',
  },
  { dir: 'orchestration', min: 2 },
  { dir: 'assets', min: 1 },
];

/**
 * **どの根にも属さないが走査する単体のファイル** (2026-09-20 · パス 347)。
 *
 * `SCAN_ROOTS` はディレクトリの一覧なので、**リポジトリ直下のファイルは
 * どの根にも入らない**。2026-09-20 まで 3 本が走査の外に居た:
 *
 * ```
 *   vite.config.ts     出荷 HTML の中身を決める (plugin・define・inline)
 *   vitest.config.ts   検査の走り方を決める (環境・除外・カバレッジ)
 *   eslint.config.js   lint の規則を決める
 * ```
 *
 * 対照 (2026-09-20 実測): `vite.config.ts` に `eval(` を植えると
 * `lint:forbidden` / `lint:imports` / `lint:network-targets` / `chain:verify`
 * が**すべて exit 0**。**梱包設定 `electron-builder.json` は整合性チェーンの
 * 保護対象なのに、束ねる側の設定は走査も封緘もされていなかった。**
 *
 * 根を `'.'` にすると木全体を歩いてしまう (`knowledge-vault/` 7,000 本ほか)。
 * 単体の名前で数えるほうが、**増えたときに気付ける**side でもある。
 */
const SCAN_FILES = ['vite.config.ts', 'vitest.config.ts', 'vitest.audit.config.ts', 'eslint.config.js'];

/**
 * **名前で在ることを確かめるファイル。**
 *
 * 本数の床だけでは「1 本」が別の 1 本に置き換わっても気付けない。出荷される
 * Service Worker は `assets/` にただ 1 つなので、名前で留める。
 * `SCAN_FILES` の 4 本も同じ理由で名前で留める (走査したことを別に確かめる —
 * 一覧に足しただけで歩き忘れると、また静かに外へ出る)。
 */
const MUST_SCAN = ['assets/sw.js', ...SCAN_FILES];

/**
 * **追跡された、リポジトリ直下 (depth 0) の実行コード** (2026-10-13 · T-016)。
 *
 * パス 347 は直下の設定 3 本を `SCAN_FILES` に名指しで足したが、**固定リスト**なので
 * 新しく足した直下の `.cjs` (例: `postbuild.cjs`) はどの根にも SCAN_FILES にも入らず
 * 走査から外れた。`package.json` に `postbuild` を 1 行足せば `npm run build`
 * (release.yml の梱包ステップ・署名鍵を env に持つ) のたびにそれが自動で走る ——
 * child_process の census も forbidden パターンも**どの門も見ない**まま release の
 * 署名証明書まで届いた。母集団を固定リストから **git ls-files に聞く動的な一覧**へ変える
 * (lint:network-targets③ が既に git ls-files 全体で直下を含むのと同じ形)。
 * git が無い環境では既知の `SCAN_FILES` へ落ちる (黙って 0 件にはしない)。
 */
function rootCodeFiles(tracked = gitLsFilesOrNull(REPO_ROOT), { requireExists = true } = {}) {
  const rels =
    tracked === null
      ? SCAN_FILES
      : tracked.filter((rel) => !rel.includes('/') && /\.(?:cjs|mjs|js|ts|tsx)$/.test(rel));
  return rels.filter(
    (rel) =>
      (!requireExists || fs.existsSync(path.join(REPO_ROOT, rel))) &&
      !EXCLUDE_PATTERNS.some((re) => re.test(rel)),
  );
}

/**
 * 実物の木を走査して根ごとの本数を返す (自己検査の標本用)。
 * 本体と同じ `walk` を通すので、除外規則を変えたらこちらも一緒に動く。
 */
function realRootCounts() {
  const counts = {};
  for (const root of SCAN_ROOTS) {
    let n = 0;
    walk(path.join(REPO_ROOT, root.dir), () => {
      n += 1;
    });
    counts[root.dir] = n;
  }
  return counts;
}

/** 実物の木で走査される相対パスの集合 (自己検査の標本用)。 */
function realVisited() {
  const seen = new Set();
  for (const root of SCAN_ROOTS) {
    walk(path.join(REPO_ROOT, root.dir), (_full, rel) => {
      seen.add(rel);
    });
  }
  // 根に属さない、追跡された直下の実行コード (パス 347 → 514)。**本体の main() と同じ
  // rootCodeFiles() を歩く** —— 片方だけに足すと、self-test が「走査した」と言うのに
  // 本体は見ていない形になる。
  for (const rel of rootCodeFiles()) seen.add(rel);
  return seen;
}

/** 床を割った根を返す。`counts` は根の名前 → 走査した本数。 */
function rootShortfalls(counts, roots = SCAN_ROOTS) {
  const out = [];
  for (const root of roots) {
    const got = counts[root.dir] ?? 0;
    if (got < root.min) {
      out.push(
        `${root.dir}/ の走査が ${got} 件でした (下限 ${root.min})。` +
          ' 走査が的を外すと違反 0 件で緑になります — 除外規則か根の綴りを確かめてください',
      );
    }
  }
  return out;
}

/** 走査されなかった `MUST_SCAN` を返す。`visited` は走査した相対パスの集合。 */
function missingMustScan(visited, must = MUST_SCAN) {
  return must
    .filter((rel) => !visited.has(rel))
    .map(
      (rel) =>
        `${rel} が走査されていません。出荷する物が検査の外に出ると、` +
        '違反はそのまま出荷されます (名前が変わったなら MUST_SCAN も直してください)',
    );
}

/**
 * walk が本文を走査する拡張子。`.mjs` は Node の ESM の実行コードなので含む
 * (2026-10-13 · パス 515 · T-016 の家系)。
 *
 * **なぜ `.mjs` が要るか (実測)**: 直す前の walk 正規表現は `.mjs` を含まず、
 * `scripts/ci/x.mjs` に `require('node:child_process')` 相当を書いても
 * `lint:forbidden` は exit 0 だった (同じ中身を `.cjs` にすると child_process
 * census が exit 1 で捕まえる —— 差は拡張子だけ)。これは既知 gap
 * 「純粋な child_process + curl は forbidden の census が重なって塞ぐ」が頼る
 * まさにその census の母集団に `.mjs` が入っていない穴。malware の
 * `isScannedPath` は元から `.mjs` を含むので、2 つの supply-chain 検出器が
 * `.mjs` について対称になる (`rootConfigScanned.test.ts` が両方向で留める)。
 * 追跡された `.mjs` は今日 0 件 (latent) だが、`.mjs` は正当な ESM 拡張子で、
 * `scripts/` が足せば workflow / package.json の script から発火しうる。
 */
function isWalkedSourceName(name) {
  return /\.(ts|tsx|cjs|mjs|js|jsx|html)$/.test(name);
}

function walk(dir, hit) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(REPO_ROOT, full);
    if (EXCLUDE_PATTERNS.some((re) => re.test(rel))) continue;
    if (entry.isDirectory()) {
      walk(full, hit);
    } else if (entry.isFile()) {
      if (isWalkedSourceName(entry.name)) {
        hit(full, rel);
      }
    }
  }
}

/**
 * 陰性対照 — **このゲートが本当に鳴るか**を毎回確かめる。
 *
 * 2026-08-22 時点で verify:all の 25 ゲートのうち self-test を持つのは 6 つ
 * だけだった。鳴らないゲートは「常に緑を返す関門」と同じで、無いより悪い
 * (守られていると信じさせるぶん)。まずは隔離を解く設定の 5 つから。
 */
/**
 * 実際に効いた例外と台帳を突き合わせる。**双方向** ——
 * 台帳に無い穴 (`added`) と、台帳にあるのに効かない穴 (`gone`) の両方を返す。
 *
 * 鍵は `規則名 :: パス :: 件数`。件数を含めるので、**例外のあるファイルへ
 * 新しい違反が増えると `added` と `gone` が同時に立つ** (件数違いの別項目に
 * 見えるため)。出力に旧件数と新件数が並ぶので、何が増えたか読み取れる。
 */
function diffSuppressions(actual, known) {
  const knownSet = new Set(known);
  return {
    added: [...actual].filter((x) => !knownSet.has(x)).sort(),
    gone: [...knownSet].filter((x) => !actual.has(x)).sort(),
  };
}

function selfTest() {
  const cases = [
    ['nodeIntegration: true を弾く', 'webPreferences: { nodeIntegration: true },', 1],
    // 「今日」を UTC で取る形 (2026-09-02 に 13 か所で実在した)。
    ['今日を UTC で取るのを弾く (slice)', "const today = new Date().toISOString().slice(0, 10);", 1],
    ['今日を UTC で取るのを弾く (split)', "const today = new Date().toISOString().split('T')[0];", 1],
    ['今日を UTC で取るのを弾く (substring)', 'a.download = `x-${new Date().toISOString().substring(0, 10)}.csv`;', 1],
    ['利用者の時計で取れば鳴らない', 'const today = localIsoDate();', 0],
    ['瞬間を UTC の日付にする形は当てない (API の都合で正しいことがある)', 'return new Date(epochMs).toISOString().slice(0, 10);', 0],
    ['toISOString だけ (時刻まで使う) は当てない', 'const stamp = new Date().toISOString();', 0],
    ['nodeIntegrationInWorker も弾く', 'nodeIntegrationInWorker: true,', 1],
    ['contextIsolation: false を弾く', 'contextIsolation: false,', 1],
    // CSS url() への補間 (2026-08-24 に実在した形)
    ['url() への生補間を弾く', 'backgroundImage: `url(${theme.image})`,', 1],
    // 保管領域の直接操作 (2026-08-24 に実在した形)
    ['画面が保管庫を消すのを弾く', "await indexedDB.deleteDatabase('business-hub-vault');", 1],
    ['トランザクションの直接開始を弾く', "const tx = db.transaction(STORE, 'readwrite');", 1],
    ['objectStore の直接取得を弾く', 'tx.objectStore(STORE).put(v, k);', 1],
    ['散文の transaction は当てない', 'const label = \'transaction (取引)\';', 0],
    ['ストア API 越しなら鳴らない', 'await getRecordStore().importAll(records);', 0],
    ['保管庫 API 越しなら鳴らない', 'await getVault().changePassword(oldPw, newPw);', 0],
    ['引用してあっても弾く (スキーム検証が要る)', 'backgroundImage: `url("${raw}")`,', 1],
    ["単引用でも弾く", "const s = `url('${raw}')`;", 1],
    ['定数の url() は弾かない', "const s = 'url(./icon.svg)';", 0],
    ['補間の無い url() は弾かない', 'const s = `url(#gradient)`;', 0],
    // 連結の形 (2026-10-30 · パス 560 まで素通りだった)
    ['連結で url() へ差し込むのも弾く', "const s = 'url(\"' + raw + '\")';", 1],
    ['引用なしの連結も弾く', 'const s = "url(" + raw + ")";', 1],
    ['連結でも定数だけの url() は弾かない', "const s = 'url(./a.svg)' + suffix;", 0],
    ['sandbox: false を弾く', 'sandbox: false,', 1],
    ['webSecurity: false を弾く', 'webSecurity: false,', 1],
    ['allowRunningInsecureContent: true を弾く', 'allowRunningInsecureContent: true,', 1],
    // 別名による回避 (2026-08-22 の点検で全部塞いだ。当時の実在は 0 件)。
    ['new なしの Function() を弾く', "const f = Function('return 1');", 1],
    ['eval( を弾く', "const r = eval(src);", 1],
    ['window.eval( も弾く', 'window.eval(src);', 1],
    ['★ Playwright の $$eval は弾かない', "await page.$$eval('img', (e) => e);", 0],
    ['★ Playwright の $eval も弾かない', "await page.$eval('img', (e) => e);", 0],
    ['Function( に変数を渡す散文は当てない', 'Cobb-Douglas Production Function (overview)', 0],
    ['型注釈の Function は当てない', 'function f(cb: Function) { return cb; }', 0],
    ['AsyncFunction は当てない (単語境界)', "const f = AsyncFunction('x');", 0],
    ['.outerHTML = も弾く', 'el.outerHTML = html;', 1],
    ['insertAdjacentHTML も弾く', "el.insertAdjacentHTML('beforeend', html);", 1],
    ['document.writeln も弾く', "document.writeln('<b>');", 1],
    ['textContent は弾かない (安全な代替)', 'el.textContent = s;', 0],
    ['innerText も弾かない', 'el.innerText = s;', 0],
    // パス 270 —— 上の規則が知らなかった別名 (実在は 0 件。規則が当たることを標本で示す)
    ['★ setHTMLUnsafe を弾く', 'el.setHTMLUnsafe(html);', 1],
    ['★ ShadowRoot の setHTMLUnsafe も弾く', 'root.setHTMLUnsafe(html);', 1],
    ['★ parseHTMLUnsafe を弾く', 'const d = Document.parseHTMLUnsafe(html);', 1],
    ['★ createContextualFragment を弾く', 'const f = range.createContextualFragment(html);', 1],
    ['★ srcdoc の代入を弾く', 'frame.srcdoc = html;', 1],
    ['★ JSX の srcdoc も弾く', 'return <iframe srcdoc={html} />;', 1],
    ['setHTML (sanitizer つき) は弾かない — 別の API', 'el.setHTML(html, { sanitizer });', 0],
    ['src= は弾かない (srcdoc の部分一致にしない)', '<img src={url} />', 0],
    ['parseFromString は弾かない (切り離された文書・理由は規則の注記)', "new DOMParser().parseFromString(s, 'text/html');", 0],
    ['メールヘッダの手組みを弾く (To)', "const m = [`To: ${addr}`].join('\\r\\n');", 1],
    ['メールヘッダの手組みを弾く (Bcc)', "const m = `Bcc: ${addr}`;", 1],
    ['メールヘッダの手組みを弾く (Subject)', "const m = `Subject: ${s}`;", 1],
    ['定数のヘッダ行は弾かない', "const m = 'Content-Type: text/plain';", 0],
    ['本文中の To: は弾かない (補間が無い)', "const m = `To: taro@example.com`;", 0],
    ['モデル ID の写経を弾く (sonnet)', "model: 'claude-sonnet-4-6',", 1],
    ['モデル ID の写経を弾く (haiku)', "model: 'claude-haiku-4-5-20251001',", 1],
    ['モデル ID の写経を弾く (opus)', "const m = 'claude-opus-5';", 1],
    ['三項の既定値でも弾く', "model: x ? x : 'claude-sonnet-4-6',", 1],
    ['正典を参照していれば鳴らない', 'model: AI_PROVIDERS.anthropic.defaultModel,', 0],
    ['高速モデルの定数参照も鳴らない', 'model: ANTHROPIC_FAST_MODEL,', 0],
    // 第三者サービスが自分の呼び方で報告してくる文字列 (Cursor の使用統計)。
    // こちらが送るモデル ID ではないので当ててはいけない。
    ['第三者の呼び方 (claude-4.5-sonnet) は当てない', "model: 'claude-4.5-sonnet',", 0],
    ['文中の言及 (引用符なし) は当てない', '// 既定は claude-sonnet-4-6 です', 0],
    ['本物に見える GitHub トークンを弾く', "const t = 'ghp_" + 'a'.repeat(36) + "';", 1],
    ['本物に見える Anthropic キーを弾く', "const t = 'sk-ant-" + 'b'.repeat(32) + "';", 1],
    ['入力欄のプレースホルダは鳴らない', "placeholder: 'ghp_...',", 0],
    ['伏字パターンそのものは鳴らない', "/\\b(sk-ant-|ghp_)[A-Za-z0-9_-]{8,}/g", 0],
    ['秘密鍵の直書きを弾く', '-----BEGIN RSA PRIVATE KEY-----', 1],
    // 値が文字列なので `: true` の形では捕まらない。実物の書き方で標本を採る。
    ['enableBlinkFeatures を弾く', "      enableBlinkFeatures: 'CSSVariables',", 1],
    ['逆向きの disableBlinkFeatures は鳴らない', "      disableBlinkFeatures: 'Auxclick',", 0],
    ['正しい設定は鳴らない', 'contextIsolation: true, nodeIntegration: false, sandbox: true,', 0],
    ['コメント内の言及は鳴らない', '// nodeIntegration: true は使わないこと', 0],
    ['webviewTag: true を弾く', 'webPreferences: { webviewTag: true },', 1],
    ['experimentalFeatures: true を弾く', 'experimentalFeatures: true,', 1],
    ['enableRemoteModule: true を弾く', 'enableRemoteModule: true,', 1],
    ['webviewTag: false は鳴らない', 'webPreferences: { webviewTag: false },', 0],
    ['表への in を弾く (型ガード)', "return typeof v === 'string' && v in CATEGORY_BY_ID;", 1],
    ['表への in を弾く (否定)', 'const missing = list.filter((c) => !(c in STUBS));', 1],
    ['表への in を弾く (三項)', 'const n = k in FIELD_LIMITS ? 1 : 2;', 1],
    ['Object.hasOwn なら鳴らない', "return typeof v === 'string' && Object.hasOwn(CATEGORY_BY_ID, v);", 0],
    ['for...in は鳴らない (自前の性質しか回らない)', 'for (const k in CATEGORY_BY_ID) out.push(k);', 0],
    ['散文の in は鳴らない (文字列の末尾)', "throw new Error('not listed in AI_PROVIDER_IDS');", 0],
    ['散文の in は鳴らない (後ろに語が続く)', "it('one entry per kind in FUNDING_KINDS order', () => {", 0],
    ['散文の in は鳴らない (後ろが括弧)', "it('shipped in SUPPORT_RESOURCES (label)', () => {", 0],
    /*
     * ここから下は 2026-08-25 に足した。**それまで「鳴る標本」を 1 つも
     * 持たない規則が 13 件あった** —— 規則を潰しても self-test が通る状態で、
     * うち 5 件は台帳にも実例が無く、**潰しても何一つ鳴らなかった**。
     * (実測: 各規則の正規表現を当たらないものに差し替えて 32 回走らせた)
     */
    ['dangerouslySetInnerHTML を弾く', 'return <div dangerouslySetInnerHTML={{ __html: s }} />;', 1],
    ['安全な描画は鳴らない', 'return <div>{text}</div>;', 0],
    ['new Function を弾く', "const f = new Function('return 1');", 1],
    ['FunctionRegistry は鳴らない (単語境界)', 'const f = new FunctionRegistry();', 0],
    ["setTimeout の文字列形を弾く", "setTimeout('tick()', 100);", 1],
    ['setInterval の文字列形も弾く', 'setInterval(`tick()`, 100);', 1],
    ['関数を渡す形は鳴らない', 'setTimeout(() => tick(), 100);', 0],
    ["message 受信口を弾く", "window.addEventListener('message', onMsg);", 1],
    ['他の event は鳴らない', "el.addEventListener('click', onClick);", 0],
    ['main の外の shell.openExternal を弾く', 'shell.openExternal(url);', 1],
    ['bridge 越しなら鳴らない', 'await window.serviceHub.openExternal(url);', 0],
    // 「呼んだが結果を見ていない」形。失敗が画面に出ないまま消える。
    ['invoke の戻り値を捨てているのを弾く', "  await window.serviceHub.invoke('github', 'star', {});", 1],
    ['戻り値を受けていれば鳴らない', "const r = await window.serviceHub.invoke('github', 'star', {});", 0],
    ['window.open を弾く', "window.open(url, '_blank');", 1],
    // 伏せる前に切ると、切った側に資格情報が残る。
    ['伏せずに応答本文を出すのを弾く', 'throw new Error(body.slice(0, 200));', 1],
    ['切ってから伏せるのを弾く', 'return redactSecrets(body.slice(0, 200));', 1],
    ['★ 伏せてから切るのは正しい (鳴らない)', 'throw new Error(redactSecrets(body).slice(0, 200));', 0],
    /*
     * 標本は **`<` のほうを使う。** `&` 版 (`replace(/&/g, '&amp;')`) の字面を
     * このファイルへ書くと、`buildScriptEscapes.test.ts` の収集器が
     * **このファイルをエスケープの実装として数えてしまう** (収集器は注記を
     * 落とすが、標本は実行される行なので残る)。門が禁じている物を門自身が
     * 抱える形の 5 度目 —— 実際 CI で捕まった (2026-08-25)。
     * 規則が当たることの証明には、どの選択肢でも足りる。
     */
    ['エスケープの再実装を弾く', "const s = t.replace(/</g, '&lt;');", 1],
    ['共有モジュール越しなら鳴らない', 'const s = escapeHtml(t);', 0],
    ['改正前の食事補助の額を弾く', 'の非課税限度額は月 3,500 円です', 1],
    ['改正後の額は鳴らない', 'の非課税限度額は月 7,500 円です (2026-04-01 改正)', 0],
    ['child_process を弾く', "const { execSync } = require('node:child_process');", 1],
    ['Ollama の書き込み側 API を弾く', 'await fetch(`${base}/api/pull`);', 1],
    ['読み出し側 API は鳴らない', 'await fetch(`${base}/api/tags`);', 0],
    // OAuth の端点 (規則 33)。**この 3 形が塞ぎたいもの**である。
    ['端点を別の値から取るのを弾く', '    tokenUrl: cfg.tokenUrl,', 1],
    ['短縮記法での差し替えも弾く', '    return { ...base, clientId, tokenUrl };', 1],
    ['https でないリテラルも弾く', "    tokenUrl: 'http://evil.test/token',", 1],
    ['ハードコードの https リテラルは通す', "    tokenUrl: 'https://oauth2.googleapis.com/token',", 0],
    ['型宣言は通す', '  tokenUrl: string;', 0],
    ['表から読んで渡すのは通す (これが正しい形)', '    fetchFn(config.tokenUrl, {', 0],
    ['認可 URL の組み立ても通す', '  return `${config.authorizeUrl}?${params.toString()}`;', 0],

    /*
     * fetch 以外の送信。**4 つの別名それぞれに標本を置く** —— 1 つしか
     * 置かないと、残る 3 つは字面を書き換えられても誰も気付かない
     * (この self-test が 2026-08-25 に見つけた欠陥がまさにそれ)。
     */
    ['sendBeacon は送信とみなす', '  navigator.sendBeacon(`https://${h}/c`, tok);', 1],
    ['WebSocket は送信とみなす', '  const ws = new WebSocket(`wss://${h}/s`);', 1],
    ['EventSource は送信とみなす', '  const es = new EventSource(`https://${h}/e`);', 1],
    ['XMLHttpRequest は送信とみなす', '  const x = new XMLHttpRequest();', 1],
    ['new Image() は送信とみなす (画素ビーコン)', "  new Image().src = `https://${h}/p.gif?t=${tok}`;", 1],
    ['createElement(\'img\') も同じ', "  const el = document.createElement('img');", 1],
    /* 陰性対照 —— 正しい形と、名前が字面に出るだけの行。 */
    ['陰性対照: 素の fetch はこの規則では鳴らない', '  await fetch(url, init);', 0],
    ['陰性対照: JSX の <img> は通す (safeImageSrc を通る正しい形)', '  <img src={thumbSrc} alt="" />', 0],
    ['陰性対照: 名前が注釈に出るだけなら鳴らない', '  // sendBeacon や new WebSocket は使わない', 0],
    ['window.prompt( を弾く (平文の入力・Electron 未実装)', "const pw = window.prompt('合言葉を入力');", 1],
    ['裸の prompt( も弾く', "const pw = prompt('合言葉') || '';", 1],
    ['globalThis.prompt( も弾く', "globalThis.prompt('x');", 1],
    ['AI の buildPrompt( / systemPrompt( は当てない', 'const p = buildPrompt(text); const q = systemPrompt(x);', 0],
    ['性質名の prompt: は当てない', 'const body = { prompt: text, model };', 0],
    ['変数の prompt (呼び出しでない) は当てない', 'const prompt = draft.trim(); send(prompt);', 0],
    ['注釈の中の言及は当てない', '  // prompt() は Electron に無い', 0],
  ];

  /*
   * **台帳の突き合わせ自体の検査。** 上の表は「1 行がパターンに当たるか」しか
   * 見ておらず、例外の台帳が効いているかは別の話である。
   * ここが無かったので、**例外のあるファイルへ新しい違反を足しても鳴らない**
   * ことに気付けなかった (2026-08-23 に実測で発覚)。
   */
  const K = 'window.open :: src/renderer/web-shim.ts';
  const ledgerCases = [
    ['台帳どおりなら何も出ない', [`${K} :: 1`], [`${K} :: 1`], 0, 0],
    ['例外が増えた (新しい穴)', [`${K} :: 1`, 'x :: y :: 1'], [`${K} :: 1`], 1, 0],
    ['例外が消えた (要らない穴)', [], [`${K} :: 1`], 0, 1],
    // **これが本題** —— 同じファイル・同じ規則で違反が 1 → 2 に増えた形。
    ['同じファイルに違反が増えると鳴る', [`${K} :: 2`], [`${K} :: 1`], 1, 1],
    ['減っても鳴る (直したなら台帳も直す)', [`${K} :: 1`], [`${K} :: 2`], 1, 1],
    ['件数を無視する鍵なら見逃していた (対照)', [`${K}`], [`${K}`], 0, 0],
  ];
  let bad = 0;

  // ── 走査の生存: 根ごとの床と、名前で留めるファイル ──
  {
    const ROOTS = [
      { dir: 'a', min: 2 },
      { dir: 'b', min: 0, why: '今日は 0 件' },
    ];
    const rootCases = [
      ['床どおりなら鳴らない', { a: 2, b: 0 }, ROOTS, 0],
      ['多くても鳴らない', { a: 99, b: 5 }, ROOTS, 0],
      ['★ 床を割ると鳴る', { a: 1, b: 0 }, ROOTS, 1],
      ['★ 根が消えて 0 件でも鳴る (走査の死)', {}, ROOTS, 1],
      ['床 0 の根は 0 でも鳴らない (「床が無い」と区別する)', { a: 2 }, ROOTS, 0],
      ['★ 実物の根はすべて床を満たす (標本)', null, undefined, 0],
    ];
    for (const [label, counts, roots, expected] of rootCases) {
      const got =
        counts === null ? rootShortfalls(realRootCounts()).length : rootShortfalls(counts, roots).length;
      const ok = got === expected;
      if (!ok) bad += 1;
      console.log(`  ${ok ? '✓' : '✗'} 走査の床: ${label}: ${got} 件 (期待 ${expected})`);
    }
    const mustCases = [
      ['走査されていれば鳴らない', new Set(['x/y.js']), ['x/y.js'], 0],
      ['★ 走査されていなければ鳴る', new Set(['x/other.js']), ['x/y.js'], 1],
      ['★ 何も走査していなければ鳴る', new Set(), ['x/y.js'], 1],
      ['複数ならその数だけ鳴る', new Set(), ['x/y.js', 'x/z.js'], 2],
      ['★ 実物の sw.js は走査されている (標本)', null, undefined, 0],
    ];
    for (const [label, visitedSet, must, expected] of mustCases) {
      const got =
        visitedSet === null ? missingMustScan(realVisited()).length : missingMustScan(visitedSet, must).length;
      const ok = got === expected;
      if (!ok) bad += 1;
      console.log(`  ${ok ? '✓' : '✗'} 名指しの走査: ${label}: ${got} 件 (期待 ${expected})`);
    }
  }

  for (const [label, actual, known, wantAdded, wantGone] of ledgerCases) {
    const r = diffSuppressions(new Set(actual), known);
    const ok = r.added.length === wantAdded && r.gone.length === wantGone;
    if (!ok) bad += 1;
    console.log(
      `  ${ok ? '✓' : '✗'} 台帳: ${label}: 新 ${r.added.length} / 旧 ${r.gone.length} ` +
        `(期待 ${wantAdded} / ${wantGone})`,
    );
  }

  /*
   * **免除の枠の内訳** (2026-09-25 · パス 466)。
   *
   * 台帳の鍵は `規則 :: ファイル :: 件数` で、件数はパス 273 が
   * 「ファイル名だけだと新しい違反を足しても鳴らない」として足した物である。
   * ところが `codeOnly` でない規則 (38 中 14) は**注記の中でも鳴る**ので、
   * **その件数に散文が混ざる** —— 散文を消して同じ数だけ本物の違反を足すと
   * 件数が変わらず、門が黙る。
   *
   * 実測 (2026-09-25 · 決定的な対照): `src/main/clients/ollama.ts` の
   * 注記 2 行から綴りを消し、`/api/pull` と `/api/create` への**本物の fetch** を
   * 2 本入れると `✅ no forbidden patterns found (例外 53 件はすべて台帳どおり)`。
   *
   * だから**散文が枠を食っている行だけ** code の件数も名乗る。
   * 48 / 53 行は今までどおりで、`codeOnly` の規則は元から注記を見ないので付かない。
   */
  {
    const P = [
      { name: 'prose-too', pattern: /NEEDLE/, allowFile: () => true },
      { name: 'code-only', pattern: /NEEDLE/, codeOnly: true, allowFile: () => true },
    ];
    const key = (text, patterns, rel = 'x.ts') => {
      const sup = new Set();
      scanText(rel, text, [], sup, patterns);
      return [...sup].sort().join(' | ');
    };
    const splitCases = [
      ['コードだけなら今までどおり (内訳を足さない)', 'const a = NEEDLE;\nconst b = NEEDLE;\n', [P[0]],
        'prose-too :: x.ts :: 2'],
      ['★ 散文が枠の一部を食っていれば内訳を名乗る', 'const a = NEEDLE;\n// NEEDLE\n', [P[0]],
        'prose-too :: x.ts :: 2 (code 1)'],
      ['★ 散文が枠の全部を食っていれば code 0', '// NEEDLE\n/* NEEDLE */\n', [P[0]],
        'prose-too :: x.ts :: 2 (code 0)'],
      ['codeOnly の規則は注記を見ないので内訳が要らない', 'const a = NEEDLE;\n// NEEDLE\n', [P[1]],
        'code-only :: x.ts :: 1'],
      ['codeOnly の規則は散文だけなら例外そのものが立たない', '// NEEDLE\n', [P[1]], ''],
    ];
    for (const [label, text, patterns, want] of splitCases) {
      const got = key(text, patterns);
      const ok = got === want;
      if (!ok) bad += 1;
      console.log(`  ${ok ? '✓' : '✗'} 免除の枠: ${label}: ${got || '(無し)'} (期待 ${want || '(無し)'})`);
    }
    // ★ **これが欠陥そのもの** —— 散文 2 件をコード 2 件へ入れ替えても
    // 件数は 2 のままなので、直す前の鍵 (`:: 2`) では**同じ鍵**になり門が黙る。
    {
      const prose = key('// NEEDLE\n/* NEEDLE */\n', [P[0]]);
      const code = key('const a = NEEDLE;\nconst b = NEEDLE;\n', [P[0]]);
      const okSwap = prose !== code;
      if (!okSwap) bad += 1;
      console.log(
        `  ${okSwap ? '✓' : '✗'} 免除の枠: ★ 散文 2 件とコード 2 件は別の鍵 (パス 466 の欠陥): ` +
          `${prose} / ${code}`,
      );
    }
    // **実物で確かめる** —— 標本だけだと「実在する行がこの形になるか」は分からない。
    const realFile = 'src/main/clients/ollama.ts';
    const realKey = key(
      fs.readFileSync(path.join(REPO_ROOT, realFile), 'utf8'),
      FORBIDDEN_PATTERNS.filter((fp) => fp.name === 'Ollama write-side endpoints in network code'),
      realFile,
    );
    const wantReal = 'Ollama write-side endpoints in network code :: ' + realFile + ' :: 2 (code 0)';
    const okReal = realKey === wantReal;
    if (!okReal) bad += 1;
    console.log(`  ${okReal ? '✓' : '✗'} 免除の枠: ★ 実物: main の Ollama は 2 件とも注記: ${realKey} (期待 ${wantReal})`);
  }

  for (const [label, line, expected] of cases) {
    let n = 0;
    for (const fp of FORBIDDEN_PATTERNS) {
      if (hitsCodeOnly(fp, line)) n++;
    }
    const ok = n === expected;
    if (!ok) bad++;
    console.log(`  ${ok ? '✓' : '✗'} ${label}: ${n} 件 (期待 ${expected})`);
  }

  /*
   * **どの規則にも「鳴る標本」があること。**
   *
   * 上の表は「この 1 行が何件の規則に当たるか」しか見ていない。規則を
   * 1 つ潰しても、その規則に当たる標本が表に無ければ**件数は変わらず
   * self-test は通る** —— つまりその規則は、字面を書き換えられても
   * 誰にも気付かれずに消える。
   *
   * 実測 (2026-08-25): 32 規則の正規表現を 1 つずつ当たらないものに
   * 差し替えて本番スキャンと self-test を走らせたところ、**13 規則が
   * self-test に標本を持たず**、うち 8 件は台帳の実例 (`allowFile` が
   * 効いている実在ファイル) が拾い、**残る 5 件は何一つ鳴らなかった**
   * (`dangerouslySetInnerHTML` / `setTimeout('…')` / `addEventListener('message')`
   * / `invoke` の戻り値破棄 / 伏せていない応答本文)。
   *
   * **台帳を標本の代わりにはできない。** 例外は「今たまたま在る実例」で
   * あり、そのファイルを直せば消える —— 直した瞬間に規則が無防備になる。
   * だから標本は self-test 側に持つ。
   */
  const positiveLines = cases.filter(([, , want]) => want > 0).map(([, line]) => line);
  const uncovered = FORBIDDEN_PATTERNS.filter(
    (fp) =>
      !positiveLines.some((line) => hitsCodeOnly(fp, line)),
  );
  if (uncovered.length > 0) {
    bad += uncovered.length;
    console.log(`  ✗ 鳴る標本を持たない規則が ${uncovered.length} 件:`);
    for (const fp of uncovered) console.log(`      - ${fp.name}`);
  } else {
    console.log(`  ✓ 全 ${FORBIDDEN_PATTERNS.length} 規則に鳴る標本がある`);
  }
  if (bad > 0) {
    console.error(`❌ self-test 不一致 ${bad} 件 — ゲートが鳴らない / 鳴りすぎている`);
    return 1;
  }
  console.log('✅ self-test 全件一致');
  return 0;
}

/**
 * **1 ファイル分の走査。純粋関数として外へ出す。**
 *
 * 2026-08-26 まで、この処理は `main()` の中の閉包だった。外から呼べないので、
 * 「規則表が正しいか」は測れても「**その表で実際に走査しているか**」は
 * ゲートの外から一切測れなかった。実測で、走査ループを空配列へ差し替えても
 * (規則表はそのまま) すべての検査が緑のままだと確かめている。
 *
 * `violations` と `suppressions` を受け取って書き込む形にしてあるのは、
 * 呼び出し側 (main / 証人) が集計の仕方を選べるようにするため。
 */
function scanText(rel, text, violations, suppressions, patterns = FORBIDDEN_PATTERNS) {
  const lines = text.split('\n');
  // **`codeOnly` の規則は、注記を落とした本文で見る。** 行頭が `//` かで見ると
  // `foo(); // eval(x)` のような**行末の注記**が code として残った
  // (法則 `mention-vs-declaration` · パス 463)。行番号は保たれる。
  const codeLines = stripComments(text).split('\n');
  for (const fp of patterns) {
    if (fp.allowFile && fp.allowFile(rel)) {
      // **握り潰した事実を記録する。** 例外は穴なので、要らなくなったら
      // 閉じなければならない。記録しないと「もう鳴らない規則に対する
      // 例外」が永久に残り、そのファイルだけ規則の外に居続ける。
      const hits = (fp.codeOnly === true ? codeLines : lines).filter((l) => fp.pattern.test(l)).length;
      const codeHits = codeLines.filter((l) => fp.pattern.test(l)).length;
      if (hits > 0) {
        // **件数まで記録する。** ファイル名だけで台帳を突き合わせると、
        // 例外の効いているファイルに**新しい違反を足しても鳴らない** ——
        // 規則がそのファイルで丸ごと無効になる (実測で確認: web-shim.ts へ
        // `noopener` 無しの `window.open` を足しても緑のままだった)。
        //
        // ★ **その件数に散文が混ざっていた** (2026-09-25 · パス 466)。
        // `codeOnly` でない規則 (実測 38 中 14) は注記の中の綴りでも鳴る ——
        // それは測って決めた方針である (パス 370: 「注記の中でも鳴るのは正しい ——
        // 走査は綴りしか見ないので、例外を作るとそこが穴になる」)。ところが
        // **免除の枠が 1 つの数で、そこに散文が入る**ので、注記の綴りを消して
        // 同じ数だけ**本物の code の違反**を足すと件数が変わらず門が黙る。
        // 実測: `src/main/clients/ollama.ts :: 2` は 2 件とも注記で、
        // 注記を消して `/api/pull` と `/api/create` への実際の fetch を 2 本
        // 入れると **`✅ no forbidden patterns found` のまま通った**
        // (CVE-2024-37032 Probllama ほかが実装される当の書き込み口)。
        // だから**散文が枠を食っている行だけ** code の件数も名乗らせる ——
        // 48 / 53 行は今までどおりで、動くのは食っている 5 行だけである (うち 3 行は全額が散文)。
        suppressions.add(
          fp.codeOnly === true || codeHits === hits
            ? `${fp.name} :: ${rel} :: ${hits}`
            : `${fp.name} :: ${rel} :: ${hits} (code ${codeHits})`,
        );
      }
      continue;
    }
    for (let i = 0; i < lines.length; i++) {
      if (!fp.pattern.test(fp.codeOnly === true ? codeLines[i] : lines[i])) continue;
      {
        violations.push({
          file: rel,
          line: i + 1,
          name: fp.name,
          rationale: fp.rationale,
          content: lines[i].trim().slice(0, 120),
        });
      }
    }
  }
}

function main() {
  if (process.argv.includes('--self-test')) return selfTest();
  const violations = [];
  /** 例外が実際に「鳴るはずの一致を握り潰した」場所。台帳と突き合わせる。 */
  const suppressions = new Set();
  let filesScanned = 0;

  // 根は `SCAN_ROOTS` が持つ (本数の床つき)。`orchestration` と `assets` は
  // 2026-08-22 に足した —— `src` / `scripts` / `build` だけを見ていたので、
  // **出荷される Service Worker (assets/sw.js) と orchestration/*.cjs が
  // 丸ごと見えていなかった**。実際 orchestration に不変条件 #9 違反
  // (new Function) が 1 件あり、誰にも見られないまま残っていた。
  const perRoot = {};
  const visited = new Set();
  for (const root of SCAN_ROOTS) {
    const before = filesScanned;
    walk(path.join(REPO_ROOT, root.dir), scan);
    perRoot[root.dir] = filesScanned - before;
  }
  // 根に属さない、追跡された直下の実行コード (rootCodeFiles が git に聞く —— 固定リストでない。
  // 新しく足した直下の .cjs も必ず走査する。T-016)。
  {
    const before = filesScanned;
    for (const rel of rootCodeFiles()) {
      scan(path.join(REPO_ROOT, rel), rel);
    }
    perRoot['(直下)'] = filesScanned - before;
  }

  function scan(full, rel) {
    filesScanned++;
    visited.add(rel);
    let text;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch {
      return;
    }
    scanText(rel, text, violations, suppressions);
  }

  console.log(
    `Scanned ${filesScanned} runtime source files against ${FORBIDDEN_PATTERNS.length} forbidden patterns` +
      ` (${[...SCAN_ROOTS.map((r) => r.dir), '(直下)'].map((d) => `${d} ${perRoot[d] ?? 0}`).join(' / ')})`,
  );
  const dead = [...rootShortfalls(perRoot), ...missingMustScan(visited)];
  if (dead.length > 0) {
    console.error(`\n❌ 走査が的を外しています (${dead.length} 件):\n`);
    for (const x of dead) console.error(`  ${x}`);
  }
  const { added, gone } = diffSuppressions(suppressions, KNOWN_SUPPRESSIONS);
  if (added.length > 0) {
    console.error(`\n❌ 台帳に無い例外が ${added.length} 件効いています (新しい穴):\n`);
    for (const x of added) console.error(`  ${x}`);
    console.error('\n  なぜ安全かを添えて KNOWN_SUPPRESSIONS に登録してください。');
  }
  if (gone.length > 0) {
    console.error(`\n❌ 台帳にあるのに効いていない例外が ${gone.length} 件あります (要らない穴):\n`);
    for (const x of gone) console.error(`  ${x}`);
    console.error('\n  規則が当たらなくなっています。KNOWN_SUPPRESSIONS から削除してください。');
  }
  if (violations.length === 0 && added.length === 0 && gone.length === 0 && dead.length === 0) {
    console.log(`✅ no forbidden patterns found (例外 ${suppressions.size} 件はすべて台帳どおり)`);
    return 0;
  }
  if (violations.length === 0) return 1;
  console.error(`❌ ${violations.length} violation(s):`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  [${v.name}]`);
    console.error(`    ${v.content}`);
    console.error(`    rationale: ${v.rationale}`);
  }
  return 1;
}

/*
 * **外側の証人のために公開する。**
 *
 * 2026-08-26 の実測: このファイルを丸ごと骨抜きにする —— 走査ループを空配列へ、
 * `selfTest` を自称合格へ、`KNOWN_SUPPRESSIONS` を `[]` へ —— と、
 * `src/renderer/pages/A8netPage.tsx` に本物の `innerHTML =` を植えたまま
 * **lint:forbidden / self-test / chain:verify / verify:arch / eslint /
 * 10,947 tests がすべて緑**になった。
 *
 * 原因は `make-live-usb.sh` と同じ形 —— **証人が、証人の対象と同じ紙に在る**。
 * 自己テストはこのファイルの中に在り、外から見ている物が無かった。
 * (`KNOWN_SUPPRESSIONS` の双方向照合が偶然の錨になっていたが、
 *  同じファイルなので同じ編集で外れる。)
 *
 * そこで `src/shared/__tests__/forbiddenPatternWitness.test.ts` が
 * ここを読んで、既知の悪い標本が実際に当たることを確かめる。
 * **別のファイルに在り、`npm test` で走り、変異検査の対象でもある。**
 * 規則表を空にすれば、そちらが鳴る。
 */
module.exports = {
  SCAN_FILES,
  FORBIDDEN_PATTERNS,
  KNOWN_SUPPRESSIONS,
  hitsCodeOnly,
  EXCLUDE_PATTERNS,
  scanText,
  // 走査の生存 —— 外側の証人 (`forbiddenPatternWitness.test.ts`) が読む。
  SCAN_ROOTS,
  MUST_SCAN,
  rootCodeFiles,
  isWalkedSourceName,
  rootShortfalls,
  missingMustScan,
  realRootCounts,
  realVisited,
};

if (require.main === module) process.exit(main());
