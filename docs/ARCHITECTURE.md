# Service Hub — Architecture

> 自己検証: `npm run verify:arch` で 699 個の `file:line` 参照 + 44 個のライブメトリクスが
> 毎 push 検証されます (`.github/workflows/ci.yml`)。**この 2 つの数もライブメトリクス
> なので、ゲートが大きくなれば一緒に動く** —— 2026-09-15 (パス 279) まで
> 「170 個 + 5 個」と書いたままで、実測の 4 倍・7 倍の過小申告だった。
> 下の §「同じ事実に 4 つの数字が並んでいた —— 要約の数を誰も見ていなかった」
> (2026-09-07) が名指しした形が、**この見出しの中に残っていた。**

---

## 全体像 (System at a Glance)

Service Hub は **Electron + React + TypeScript** のデスクトップ + ブラウザ単体
ダッシュボード。62 のサービス (Home / 事業ダッシュボード / チームレーダー /
Canva テンプレート / Library / Settings + 分析・ツール 7 種 + 外部 SaaS 連携 9 種)
を 1 つのサイドバー UI で一元操作する。`npm run build:web` でビルドした
standalone HTML (403 KB) はブラウザ単体で動作する。

### TL;DR

| 軸 | 値 | 出典 |
|---|---:|---|
| サービス数 | 86 | `src/shared/serviceId.ts:9-43` |
| IPC ハンドラ数 | 15 | `src/main/main.ts:213-432` |
| client モジュール (fetcher + actions) | 86 | `src/main/clients/index.ts:44-83` |
| OAuth 対応サービス | 11 (drive / calendar / gmail / google-analytics / freee / microsoft-365 / slack / notion / canva / wordpress / atlassian) | `src/main/oauth.ts:103-255` |
| 外部接続先ホスト | 38 (§3.3 の Host 欄に載る名前。うちローカル `127.0.0.1` 1 件。ユーザー指定の AI 互換 API は数に入らない) | §3.3 |
| ユニットテスト | **25431** | `npm test` (静的 `it(` 数; `it.each` / テンプレート for ループ展開で実行時はさらに増える) |
| 追跡行数（リポジトリ全体・下限） | **≥ 600000** | 自己検証（`git ls-files` 全ファイルの改行数合算。現在 ~650k。インライン化したブラウザ版 HTML（約 39 万行のビルド生成物）を追跡から外したため、100 万行台から実ソース基準の 65 万行台へ再設定した。なお生成物へのパス参照をこの表に書くと、ローカルでは実ファイルがあって通り CI の fresh checkout で落ちるため書かない） |
| Mutation score (total) | **100.00%** | `docs/QUALITY.md` (**2026-09-01 の報告** —— 今のコードを測った物ではない。`docs/REMAINING_WORK.md` の「パス 494」) |
| Mutation score (covered) | **100.00%** | `docs/QUALITY.md` (同上) |
| Stryker break threshold | **99.8%** (全件の変異検査がこれを下回ると CI が赤くなる。**今のコードが到達しているかは分からない** —— 上の 2 行は 2026-09-01 の報告で、2026-09-27 の全掃引は測定の人工物で汚れていた (パス 494)。2026-09-27 (パス 490) までこの欄は「生存 0 / 未到達 0 で到達済み」と日付なしに書いていた。対象ファイル数と閾値の実数は §5.5) | `stryker.config.json` |
| `npm audit` (prod / dev) | 0 vulnerabilities (2026-09-10 実測。CI が `--omit=dev --audit-level=high` で毎回確認 —— dev 依存と moderate 以下を落とさないのは意図的で、理由は `ci.yml` の注記。**その外側は `lint:deps` のセキュリティの床 6 件**が受け持つ: 自分で押さえた版は道を問わず台帳に載り、緩めば落ちる) | `package-lock.json` |
| 陰性対照つきゲート | 36 / 39 (`lint:malware` を足した · パス 510。残る 3 件は外部ツール 2 (`typecheck` / eslint) と `chain:verify` (対照は `integrityChainWitness.test.ts` が持つ)。★ 2026-09-25 (パス 467) に `lint:knowledge-refs` と `verify:orchestration` へ `--self-test` を付けた —— 2 本は「2026-08-25 に実物へ違反を植えて鳴ることを確認済み」という理由で免除されていたが、それは**母集団が非空のとき**の対照で、**空にする側**は 1 度も試されておらず、実測すると壊れた台帳も `rounds: []` も `org.secretaries` 削除も**すべて ✅ exit 0** だった。`lint:doi-prefix` は同じ理由で今も免除だが、空にする側は測っていない) | `package.json` |
| 不変条件 (CI で fail-on-violation) | 16 | §8.1 |
| `file:line` 参照数 | 716 | 自己検証 |
| 図の中の `file:line` 参照数 | 29 | 自己検証 (mermaid のクラス図・パス 180) |

### 統合フロー図

```mermaid
flowchart LR
  subgraph U["User layer"]
    USER[End user]
  end

  subgraph ELE["Electron app (single OS process tree)"]
    direction TB
    subgraph RND["Renderer (sandboxed, contextIsolated, CSP)"]
      PAGES[68 React pages<br/>+ useServiceData hook]
    end
    subgraph PRE["Preload (contextBridge)"]
      BRIDGE[window.serviceHub<br/>8 methods, typed]
    end
    subgraph MN["Main (Node, full privileges)"]
      IPC[ipcMain.handle × 14]
      CLIENTS[68 clients<br/>fetcher + ActionMap]
      SEC[secrets.ts<br/>safeStorage + 1MB cap]
      OA[oauth.ts<br/>PKCE + loopback]
    end
    subgraph STORE["Process-local storage"]
      KC[(OS keychain)]
      JSON[(secrets.json<br/>mode 0o600)]
    end
  end

  subgraph EXT["External (HTTPS only, 12 hosts allowlisted)"]
    APIS[api.github.com<br/>api.notion.com<br/>api.canva.com<br/>... 9 SaaS APIs]
    GOOG[accounts.google.com<br/>oauth2.googleapis.com<br/>www.googleapis.com<br/>gmail.googleapis.com<br/>sheets.googleapis.com]
    LOC[127.0.0.1:11434<br/>Ollama, hardcoded]
  end

  subgraph BR["Out-of-band"]
    BROW[System browser<br/>OAuth consent]
  end

  USER -->|click, type| PAGES
  PAGES -->|window.serviceHub.*| BRIDGE
  BRIDGE -->|ipcRenderer.invoke| IPC
  IPC -->|dispatch| CLIENTS
  IPC -->|read/write| SEC
  IPC -->|authorize| OA
  SEC -->|encryptString| KC
  SEC -->|fs.writeFile| JSON
  CLIENTS -->|HTTPS + jsonFetch| APIS
  CLIENTS -.->|HTTPS Bearer<br/>(OAuth services)| GOOG
  CLIENTS -->|HTTP allowlist only| LOC
  OA -->|shell.openExternal| BROW
  BROW -->|302 redirect| OA
  OA -->|POST /token| GOOG

  classDef render fill:#1e3a8a,color:#fff,stroke:#3b82f6
  classDef pre fill:#7c2d12,color:#fff,stroke:#ea580c
  classDef main fill:#14532d,color:#fff,stroke:#22c55e
  classDef store fill:#374151,color:#fff,stroke:#9ca3af
  classDef ext fill:#581c87,color:#fff,stroke:#a855f7
  class PAGES render
  class BRIDGE pre
  class IPC,CLIENTS,SEC,OA main
  class KC,JSON store
  class APIS,GOOG,LOC ext
```

このアーキテクチャに **5 つの不変条件** が貫いている (全項を §8.1 で展開):

1. Renderer は **Node API を直接呼ばない**。`window.serviceHub` 経由のみ。
2. Renderer に **raw token は届かない**。`secrets:list` は ID のみ返す。
3. 外部接続は **main プロセスからのみ** (デスクトップ版。ブラウザ版は renderer が §3.3 と同じ宛先へ直接つなぐ)。renderer の CSP `connect-src 'self'` で遮断。
4. **すべてのエラー** は `safeErrorMessage()` → `redactSecrets()` を経由してマスク。
5. 任意のシステム呼び出しは **allowlist + isServiceId 検証** を必ず通る。

---

## 1. 信頼境界とプロセス

### 1.0 テスタビリティ設計原則

mutation score を限りなく 100% に近づけるための **二段構え**:

**Phase 1 — Side-effecting code を pure helper でラップ**

| Module | Side-effecting wrapper | 抽出された pure helpers |
|---|---|---|
| `oauth.ts` | `listenForCallback` (HTTP server) | `isLoopbackHost()`, `classifyCallback()` |
| `security.ts` | `detectNorton` (fs.stat loop) | `findExistingDirectory(candidates, probe)`, `nortonNotFoundDetails(platform)` |
| `ollama.ts` | `chat`, `fetchOllamaSnapshot` | `isAllowedEndpoint`, `isSafeModelName`, `isVersionSafe`, `compareVersions` |
| `skills.ts` | `runSkill`, `scanSkills` | `isSafeSkillName`, `parseFrontmatter`, `stripBalancedQuotes` |
| `gmail.ts` | `createDraft` | (パス 321 から shared の `src/shared/rfc2822.ts` に `isSafeHeaderValue`, `buildRfc2822` —— main は re-export) |
| `secrets.ts` | `readStore`/`writeStore` (safeStorage) | (pure helpers already factored — `isTokenSet`) |

**Phase 2 — Integration test for side-effecting wrappers**

純粋関数を外しただけでは「HTTP server / DB / fs 操作」など実物が必要なコードはまだ no-cov
として残る。それらは **テスト内で実物を起動** して reachable に変える。

| Wrapper | Integration test pattern |
|---|---|
| `listenForCallback` (`oauth.ts`) | テスト内で `http.request` を実際に投げ、loopback server の挙動を黒箱で観測。9 tests で 46 no-cov mutants を covered 化。 |
| `detectNorton` (`security.ts`) | `probe` パラメータ注入で in-memory stub。5 no-cov → 0。 |

**Phase 3 — End-to-end orchestration tests**

複数の side-effecting 部品を組み合わせた **完全フロー** (例: OAuth authorize の 5 段)
は、Phase 1/2 では reach できない unhandled-rejection 経路や orchestration 順序の bug を
持ち得る。E2E test では電子のような外部依存を mock しつつ、**残りの部品は実物を動かす**。

| End-to-end flow | テスト構成 |
|---|---|
| `authorize()` (`oauth.ts`) | `electron.shell.openExternal` を `vi.mock('electron')` でモック → 実 loopback server 起動 → URL から port + state 抽出 → 実 `http.request` で callback 送信 → mock fetch で token endpoint レスポンス。4 tests で残り 19 no-cov mutants を覆う。 |

**累積効果**: oauth.ts は 46.83% → **92.11%** (+45.28)。Phase 1+2+3 で no-coverage 100 → **2**。
残る 2 mutants は `server.on('error', ...)` の listen 競合パスで、Node の port 0 (任意 port 割当)
を使う限り発生しないため equivalent と判定。

### 1.1 TypeScript 設定

両 tsconfig (`tsconfig.app.json`, `tsconfig.node.json`) で **5 つの strict 設定**を有効化:

| 設定 | 効果 |
|---|---|
| `strict: true` | strictNullChecks, noImplicitAny, strictFunctionTypes 等を一括有効化 |
| `noUncheckedIndexedAccess: true` | 配列/オブジェクトの index access が `T \| undefined` を返す。すべての `arr[i]` で null チェックが必要 |
| `noImplicitOverride: true` | サブクラスの override に明示的な `override` キーワードを要求 |
| `noUnusedLocals`, `noUnusedParameters` | (app config) 未使用変数 / 引数を error |
| `noFallthroughCasesInSwitch` | switch case の fall-through を error |

`noUncheckedIndexedAccess` の導入で本番コードに 5 件の **本物の null safety バグ** が見つかった
(skills/atlassian/ollama/emotions/main.ts) → 即時修正済み。

### 1.2 三プロセス構成

| プロセス | 権限 | 主責任 | 設定箇所 |
|---|---|---|---|
| **Renderer** | `nodeIntegration: false` + `sandbox: true` + `contextIsolation: true` + CSP | 表示・ユーザ入力 (Node API 不可) | `src/main/main.ts:42-48` |
| **Preload** | contextIsolated bridge | `window.serviceHub` の expose のみ | `src/main/main.ts:43` + `src/preload/preload.ts:1-41` |
| **Main** | フル Node | IPC dispatch + secrets + OAuth + REST + `shell.openExternal` | `src/main/main.ts:99-224` |

**並列実行モデル**: Electron は main を単一スレッドで動かす。`ipcMain.handle` は async だが
**同一サービスの fetch:snapshot/action:invoke は直列で発行される** (renderer 側で `useServiceData` が
loading 中なら refresh ボタンを disable する設計)。クライアント自体は `Promise.all` で
内部の per-message 取得を並列化 (例: gmail の各 message GET)。

### 1.3 Content Security Policy (verbatim — `src/renderer/index.html:29`)

```
default-src 'self';
script-src  'self';
style-src   'self' 'unsafe-inline';
img-src     'self' data: https:;
connect-src 'self' http://localhost:5173 ws://localhost:5173;
object-src  'none';
frame-src   'none';
base-uri    'self';
form-action 'none';
```

`localhost:5173` は dev mode Vite HMR 専用。production renderer の外向き HTTP は **ゼロ**。

### 1.4 IPC 契約 (14 チャンネル —— `ipcMain.handle` の全部。`verify:arch` が漏れを落とす)

`src/preload/preload.ts:6-16` で型定義、`src/main/main.ts:99-224` で実装:

| チャンネル | 引数 | 戻り値 | 検証 | エラー code |
|---|---|---|---|---|
| `app:getVersion` | — | `string` | — | — |
| `app:openExternal` | `url: string` | `void` | `URL.protocol ∈ {http,https}` | — |
| `app:revealInFolder` | `filePath: string` | `OsOpResult` | **`shellTargetOrNull`** (realpath して書き出し根の内側か + 拡張子 allowlist) | 弾いた理由を `message` で返す |
| `app:openPath` | `filePath: string` | `OsOpResult` | 同上。**OS の「開く」動詞**を使うので Windows では関連付け次第で実行される | `shell.openPath` の失敗文字列を返す |
| `app:checkUpdate` | — | `UpdateVerdict` | 送り先は定数。応答は `parseLatestRelease` が形と案内先ホストまで確かめる | 失敗はすべて `unknown` へ寄せる |
| `secrets:protection` | — | `StorageProtection` | (出力のみ) 保存先・暗号化の有無・平文の件数を返す。**トークンそのものは返さない** | — |
| `app:eraseAll` | — | `DesktopEraseReport` | (出力のみ) トークン・状態ファイル (控え・残骸) と renderer の保存領域を消し、ファイルごとの結果を返す。**全部消えた時だけ**再起動する (パス 137) | — |
| `app:setColorScheme` | `(scheme, background)` | `OsOpResult` | `scheme ∈ {light,dark}` + `background` は `#rrggbb` だけ (`windowPrefs.ts`)。今ある窓の下地・`nativeTheme` を変えてから userData の service-hub-window.json に残す —— 次の起動は窓を作る前に読む (パス 318) | 保存の失敗は `message` で返す (窓の色はもう変わっている) |
| `secrets:set` | `(serviceId, token)` | `void` | `isServiceId` + token 長さ `(0, 65536]` | — |
| `secrets:clear` | `serviceId` | `void` | `isServiceId` | — |
| `secrets:list` | — | `ServiceId[]` | (出力のみ) | — |
| `fetch:snapshot` | `serviceId` | `FetchResult<T>` | `isServiceId` + `Object.hasOwn(LIVE_FETCHERS, id)` | `not_implemented \| not_configured \| fetch_failed` |
| `action:invoke` | `(serviceId, action, payload)` | `ActionResult<T>` | `isServiceId` + action 長さ + own-property + payload plain-object + **`LOCAL_SERVICES` はトークン不要** (パス 267) | `action_not_found \| not_configured \| action_failed` |
| `oauth:isSupported` | `serviceId` | `boolean` | `isServiceId` | — |
| `oauth:authorize` | `serviceId` | `OAuthResult` | `isServiceId` + `config.clientId` 必須 | `not_supported \| authorize_failed` |

### 1.5 Result 型 (`src/preload/preload.ts:6-16`)

```typescript
type FetchResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: 'not_implemented' | 'not_configured' | 'fetch_failed'; message: string };

type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: 'action_not_found' | 'not_configured' | 'action_failed'; message: string };

type OAuthResult =
  | { ok: true; data: { scope?: string; expiresAt?: number } }
  | { ok: false; code: 'not_supported' | 'authorize_failed'; message: string };
```

`ok:false` の `message` は **必ず** `safeErrorMessage()` (`src/shared/redact.ts:569-571`。
2026-08-22 に main.ts の中から共有へ移した — ブラウザ版の `web-shim.ts` は main の
役目を引き受けているのに同じ関門が無く、片側にしか無い状態だった) →
`redactSecrets()` (`src/shared/redact.ts`、`src/main/clients/types.ts` が再輸出) を
経由する。redact 対象は **資格情報ヘッダの値**
(`Authorization` / `proxy-authorization` / `x-api-key` / `x-goog-api-key` / `api-key`。
`名前: 値` の線上の形と `"名前":"値"` の JSON の形の両方)、ヘッダ名の付かない裸の
`Bearer …` / `Basic …` (16 字以上)、`sk-ant-…`, `ghp_…`, `xoxb-…`, `ya29.…`,
`secret_…`, `ATATT…` + JSON の
`access_token` / `refresh_token` / `token` / `api_key` / `apikey` / `password`。

---

## 2. データフローと状態機械

### 2.1 Renderer 状態機械 (`useServiceData` hook)

各ページは `useServiceData<T>(serviceId, snapshot)` でデータを取得する
(`src/renderer/hooks/useServiceData.ts:34-102`)。`data / source / status / errorKind` の
4 軸で UI 状態を表現する:

```mermaid
stateDiagram-v2
  [*] --> SnapshotIdle: useServiceData(svc, SNAPSHOT[svc])

  state "snapshot / idle" as SnapshotIdle
  state "live / loading" as LiveLoading
  state "live / idle (success)" as LiveIdle
  state "snapshot / error" as Error

  SnapshotIdle --> LiveLoading: isConfigured && mount<br/>(autoRefreshFired guard)
  SnapshotIdle --> LiveLoading: user clicks 更新

  LiveLoading --> LiveIdle: result.ok = true
  LiveLoading --> Error: result.ok = false<br/>classifyError(message)

  Error --> LiveLoading: user retries
  LiveIdle --> LiveLoading: user clicks 更新

  state Error {
    [*] --> Auth: 401 / invalid_auth / bad credentials
    [*] --> RateLimit: 429 / 403+rate
    [*] --> Network: ECONN / ENOTFOUND / timeout
    [*] --> Unknown: その他
  }

  Auth --> [*]: StatusBar が再認証 UI 表示
```

`classifyError()` (`useServiceData.ts:45-51`) が message の HTTP code / phrase からエラー種別を
4 値 (`auth / rate_limit / network / unknown`) に分類し、UI が auth 時に再認証 CTA を出す。
`autoRefreshFired` ref (`useServiceData.ts:68`) が React.StrictMode の二重 effect から
保護する。

#### 取得元の宣言 (`src/shared/dataOrigin.ts`) — 2026-08 監査で入れた 5 軸目

上の状態機械には長く穴があった。`refresh` は fetch 成功を**無条件に**
`setData(result.data)` + `setSource('live')` で受けていたが、公式 API 未配線の
サービスは `createSnapshotStub` / `createShigyoFetcher` が返す**空の値**を
「成功」として返す。つまり「更新」を押すと画面が同梱 snapshot から空へ置き換わり、
バッジは緑の「ライブ」になった。士業 8 画面では顧問料・未払請求・連絡先・相談履歴が
0 件になり、それが最新の実データであるかのように見えた。**該当 24 サービス**
(uber-eats / demae-can / real-estate / mutual-funds / dropbox / salesforce /
discord / asana / linear / sentry / shopify / stripe / line / storage /
士業 8 種 / obsidian / docker)。ブラウザ版では同じサービスが `not_implemented` を
返すため、取得先が無いだけなのに「エラー」と表示されていた。

原因は「取得しない」という状態を型として持っていなかったこと。
`SERVICE_DATA_ORIGIN` (`src/shared/dataOrigin.ts:37`) が全 `ServiceId` について
取得元を宣言する:

| 取得元 | 意味 | バッジ | 件数 |
|---|---|---|---|
| `remote` | 資格情報で外部 API を叩く | 取得後「ライブ」(緑) | 15 |
| `local` | OS / ファイル / レコードストアから導出 | 取得後「ローカル」(緑) | 17 |
| `sample` | fetcher が stub。I/O 無し | 常に「内蔵サンプル」(灰) | 42 |

`useServiceData` は `sample` なら `refresh` の冒頭で return して IPC 自体を呼ばず、
`StatusBar` は「更新」ボタンを出さずに「外部連携なし」と明示する。門番は
**`refresh` の 1 箇所だけ**に置いている — 自動取得側にも同じ判定を書くと、
`refresh` が先に return するので観測差の無い分岐が増えるだけだった
(対照実験で「門番を外してもテストが通る」ことを確認して削除した)。

分類は判断ではなく規則で決まる: stub なら `sample`、そうでなく `LOCAL_SERVICES`
なら `local`、それ以外は `remote`。`scripts/lint-data-origin.cjs` が実装側から
同じ規則で導出して宣言と**双方向に**照合するため、Phase 6 で stub に実 API を
配線して宣言を直し忘れると落ち (「取れるのに取りに行かない画面」)、逆に live 実装を
stub へ戻して直し忘れても落ちる (元の嘘が戻る)。`--self-test` が規則ごとに
1 件だけ鳴ることを合成入力で確かめる。

#### 資格情報の用途 (`src/shared/credentialUse.ts`) — 読み手のいない鍵を預からない

取得元を宣言したことで、別の食い違いが見えた。**通信もアクションもしないのに
トークン入力欄を出しているサービスが 8 つあった** (`asana` / `discord` /
`dropbox` / `line` / `linear` / `salesforce` / `sentry` / `stripe`)。入力すれば
`safeStorage` (ブラウザ版は WebCrypto の Vault) で暗号化保存するが、fetcher は
stub、`LIVE_ACTIONS` に登録なし、`src/shared/api/` にもクライアントなし —
**どの経路でも読まれない**。Stripe の秘密鍵や LINE のチャネルトークンを
使う予定が来るまで預かる理由は無く、読み手のいない資格情報は漏えい面の追加に
しかならない。利用者から見れば「入れれば繋がる」という誤解にもなる。

`SERVICE_CREDENTIAL_USE` (`src/shared/credentialUse.ts:35`) が全 `ServiceId` に
ついて用途を宣言する:

| 用途 | 意味 | 件数 |
|---|---|---|
| `fetch` | `dataOrigin` が `remote` で client が `token` を参照する | 15 |
| `action` | 取得には要らないが write アクションが `token` を参照する | 8 |
| `none` | どの経路でも読まれない — **入力欄を出してはいけない** | 51 |

`StatusBar` は `tokenSetup` を直接見ず、`collectsCredential` を通した `tokenUi`
だけを見る。入力欄・OAuth ボタン・認証エラー時の自動編集開始の 3 か所へ同じ条件を
書き写すと必ずどれか 1 つ残るため、判定は 1 か所に置いている。該当 8 ページからは
`tokenSetup` 自体も外した (画面が求めていないことを画面に書く)。

**入力欄を消すだけでは足りない** — 過去に保存された分が残り、入力欄と一緒に
「削除」ボタンも消えるので画面から消す手段が無くなる。設定画面の
`UnusedCredentialSection` が `unusedStoredCredentials()` で該当を挙げ、個別に
削除できる (0 件なら節ごと描かない)。

`scripts/lint-credential-use.cjs` は宣言と実装を双方向に照合し、さらに
**`none` のサービスに `tokenSetup` を書いたページが無いこと**まで見る。
判定材料は `lint-data-origin.cjs` から export した解析関数を再利用しており、
2 つのゲートが同じ読み方をしていることを構造で保証している。見ているのは
「client モジュールが `token` という名前に触るか」で、データフロー解析ではない —
「触るが実は使っていない」形は通り、**触りもしないのに預かる**形は落ちる。

#### アクション結果の読み方 (`src/renderer/data/actionOutcome.ts`)

`action:invoke` の IPC ハンドラは **失敗しても reject せず** `{ ok: false, code,
message }` を返す (未知のサービス・未登録アクション・トークン未設定・アクション内の
throw をすべて戻り値で表す)。ブラウザ版の `web-shim.ts` も同じ約束を **`withFloor`
(invoke / fetchSnapshot の外側 1 か所・パス 312)** で守る —— 2026-09-17 までは 32 の枝の
中の 19 の `try` (同じ規則の写し) だけが守っており、Web Storage が拒む環境・null の
payload・形の違う payload でそれぞれ reject した。同じアクションを呼ぶ 3 経路が、
この事実の扱いを別々に持っていた:

| 経路 | `ok:false` | `persisted:false` |
|---|---|---|
| `ServiceActionPanel` | 表示していた | 表示していた |
| `ChatbotWidget` | 表示していた | **見ていなかった** |
| `VoiceCommandBar` | **戻り値ごと捨てていた** | **見ていなかった** |

音声経路がいちばん重い。`await invoke()` の後ろに `.catch()` を置いていたが
reject が来ないので不動作で、**トークン未設定でも「実行した」ことになり対象ページへ
遷移**していた。「GitHub に issue を作って」「Slack に送って」が黙って何もせず、
しかも遷移が「やった」という合図になる。

`classifyActionResult()` が判別可能ユニオン (`failed` / `accepted-not-saved` /
`ok`) を返し、`failed` を弾いた後は `data` が narrow される。**分類だけ**を共有し、
文言は経路ごとに残している (パネルは時刻を添える・チャットは遷移を予告する)。
失敗時は遷移しない — 対象ページが開くこと自体が主張になるため。

音声セッションの状態機械には `notice` 相を足した。`executed` で `idle` へ戻すと
パネルが閉じて但し書きが伝わらないので、但し書きがある時だけ `notice` に留まる
(`timeout` では消さず、`cancel` / 次の発話で閉じる)。

`lint:forbidden` の 14 番目のパターンが「文の先頭が `await` / `void` 付きの
`serviceHub.invoke` で、代入も return もされていない」形を落とす。`const r = await …`
や `(await …).ok` は素通りする。監査時点で違反 0 件なので allowFile は持たせて
いない。陰性対照 8 通り (捨てる 4 形 + 使う 4 形) で発火と素通りを確かめている。

#### 資格情報の書き込みも結果を返す (`src/shared/tokenInput.ts`)

同じ「失敗が見えない」形が資格情報の保存にもあった。`secrets:set` は

```ts
if (!isServiceId(serviceId) || typeof token !== 'string') return;
const trimmed = token.trim();
if (trimmed.length === 0 || trimmed.length > 65536) return;
```

と **弾いたことを黙って捨てて** おり、戻り値は `void`。`StatusBar.saveToken` は
それを成功として扱い、入力欄を閉じて `onRefresh()` まで呼んでいた。つまり
**上限を超える貼り付けは保存されないまま「保存した」ように見え**、次の取得で
認証エラーが出ても原因が画面に出ない。

- `checkTokenInput()` が受理可否と**理由**を返す。上限 (`MAX_TOKEN_INPUT_CHARS`) の
  定義もここ 1 つ — main と renderer に書き写すとずれる。
- `secrets:set` は `TokenSaveResult` (`invalid_service` / `invalid_token` /
  `write_failed`) を返す。`secrets.ts` の書き込み失敗も握り潰さない。
- ブラウザ版 (`web-shim.ts`) の `setToken` も同じ規則・同じ戻り値にした。

OAuth の失敗も同様に見えていなかった。`StatusBar.browserAuth` は

```ts
// Surface failure inline via the existing errorMessage slot.
console.error('OAuth authorize failed:', res.message);
```

と、**コメントは「errorMessage スロットに出す」と書いてあるのに console にしか
出していなかった** (`errorMessage` は親の `useServiceData` から来る prop なので、
StatusBar からは書けない)。同意拒否・通信失敗・成功が利用者から区別できない状態
だった。独立した `credentialError` 状態を持たせ、保存失敗と認証失敗の両方を
`[data-credential-error]` として画面に出す。対象は OAuth 配線済みの 10 プロバイダ。

#### 「無い」と「読めない」を分ける (`src/main/secrets.ts`)

同じ根の 3 つ目。`decode()` は OS キーチェーンが使えない時に `null` を返し、
呼び出し側は**未設定**と解釈して画面に「トークン未設定」と出していた。実際には
値は保存されていて、読めないだけである。利用者はその案内どおり貼り直すが、
キーチェーンが無い状態なので `encode()` は `plain:` (base64 の難読化のみ) で
保存する — **暗号化されていた資格情報が、誤った案内のせいで平文相当へ格下げ
される**。同時に `listConfiguredServices()` は登録済みと答えるので、画面は
「トークン更新」(設定済み) と「トークン未設定」(取得失敗) を同時に出していた。

`StoredTokenRead` が `absent` と `undecryptable` を分ける。`undecryptable` は
キーチェーン不在と値の破損で文言を分け、**貼り直すと格下げになること**まで
案内に含める。

さらに `safeStorage.decryptString()` は壊れた値や別の鍵で **throw** する。
その呼び出しが `fetch:snapshot` / `action:invoke` の `try` の**外**にあったため、
IPC ハンドラごと reject し、`useServiceData.refresh` に受け皿が無いので
**バッジが「読込中…」のまま永久に止まっていた**。3 段で塞いだ:

1. `decode()` が `decryptString` の throw を受けて `undecryptable` を返す
2. 両ハンドラが資格情報の読み出しを `try` の中で行う (約束どおり戻り値で表す)
3. `refresh()` が `fetchSnapshot` の reject を受けて `status='error'` にする
   (約束は main 側で守るが、**止まらないことは renderer 側でも保証する**)

`secrets.ts` は Electron ランタイムを要するため mutation の対象外だが
(`stryker.config.json` の `_commentScope`)、`electron` をモックした単体テストで
5 経路 (復号成功 / 未設定 / キーチェーン不在 / `plain:` は読める / throw) を固定した。

#### ハンドラが reject しないことをゲートで固定する

上の 3 段目 (renderer の受け皿) は保険で、本筋は **ハンドラが約束を守ること**
である。同じ形が残っていないか全 13 ハンドラを走査したところ 3 件見つかった:

| ハンドラ | 監査前の状態 |
|---|---|
| `app:openPath` | `shell.openPath` の**エラー文字列を捨てて**いた (契約はコメントに書いてあった) |
| `app:revealInFolder` | パスを弾いた時も失敗した時も `undefined` |
| `secrets:clear` | 削除の失敗を黙る = 消したつもりの資格情報が残る |

いずれも呼び出し側は `catch {}` で握り潰すしかなく、**書き出した書類が開けなくても
画面には何も出なかった** (押しても無反応に見える)。3 つとも `OsOpResult`
(`{ ok: true } | { ok: false; message }`) を返し、`ExportActions` /
`HomePage` / `StatusBar` が `[data-os-op-error]` / `[data-credential-error]` で
理由を出す。`HomePage` は **`done` 状態を保ったまま**理由を出す — `status` を
error に倒すとファイル名と「開く」ボタンごと消え、出来上がった書類に辿れなくなる。

`scripts/lint-ipc-handlers.cjs` (22 ゲート目) が「ハンドラ本体で `try {` より前に
`await` がある」形を落とす。`await` の無いハンドラと、try の中だけで await する
ハンドラは通る。実コードでの陰性対照も取っている (`app:openPath` を監査前の形に
戻すと 1 件鳴る)。

**ブラウザ版の同じ約束は構造ではなく動作で留める** (`src/renderer/__tests__/webShimInvokeNeverRejects.test.ts`)。
このゲートは `src/main` しか見ないので、`web-shim.ts` の `invoke` / `fetchSnapshot` は
2026-08-23 から「敵対条件を作って全組を叩き、reject が 0」で守ってきた。ただし列挙した
条件の外は見えない —— 2026-09-17 (パス 312) に条件を 3 つ足すと (Web Storage が拒む /
payload が null / 欄の形が違う) それぞれで reject が出た。守っていたのは 32 の枝の中の
19 の `try` で、床が無かった。main と同じ床 (`withFloor` → `err()` → `safeErrorMessage`)
を外側 1 か所に置き、検査は 3 条件の全組走査に加えて**枝の try の外で投げる注入**
(`probeOllama`) で床そのものを叩く。対照 3 本 (invoke の床を外す → 5 件 / 床の伏字を
外す → 2 件 / fetchSnapshot の床を外す → 1 件)。

#### 「測っていない」は「緑」ではない (`scripts/lint-mutation-scope.cjs`)

`src/renderer/data/store.ts` は先頭で 13 種の mutator を**ファイル全体**に対して
`Stryker disable` していた (末尾に restore はあるが実装全体が挟まれていた)。
変異検査は **3 変異体・100%** と報告し、ゲートは緑を返し続けていた。無効化を
外して実測すると **256 変異体・71.09%・生存 44 / 未到達 30**。100% という数字は、
分母が小さければ何も言っていないのと同じになる。

そこには**実バグ**が潜んでいた。全 11 箇所で `db.close()` が `await txDone(tx)` の
**後ろ**にあり、書き込みが失敗すると接続が閉じられず残る。溜まると以後の
`deleteDatabase` やバージョン変更が blocked になる。`withDb()` で `finally` に
畳み、覚えておく規約ではなく構造で閉じるようにした。

仕上げの手順は「テストを足す → 等価変異はまずコードの単純化を疑う → 残りだけ
1 行 pragma」。uuid の組み立てを添字アクセスから `Array.from` の走査へ変えるだけで
到達しない `?? 0` が 2 つ消えた。最終的に **242 変異体・100%** (真の 100%)。

`lint:mutation-scope` は **範囲**で線を引く — `next-line` は**理由を並記してあれば**可、
範囲指定は restore まで 30 行以内なら可、それを超える / restore が無いものは
台帳 `KNOWN_BROAD` にある分だけ可。台帳は**双方向**で、増えても減っても落ちる
(直したら台帳も直す)。自己検査は毎回走り、件数を実行時に印字する
(数を文書側にも書くと、育った日に片方だけ腐る)。

#### 無言の pragma —— 契約は「理由を並記」だった (2026-09-07)

すぐ上の規則は**範囲だけ**を見ていた。`next-line` を「常に可」と読むと、
**理由を書かない 1 行の pragma は無制限に増やせる**。実測すると `mutate`
271 ファイル中 127 ファイルに **661 個**の pragma が在り、うち **93 個は理由が
どこにも書かれていない** (27 個は `all` —— その行の変異体を全種類まとめて消す)。
範囲の規則が捕まえるのは 30 行超の 1 件だけで、残り 660 個は規則の外だった。

対照を回して確かめた: `src/shared/num.ts` の `yen()` に
`// Stryker disable next-line all` を 1 行入れると、`lint:mutation-scope` /
`lint:forbidden` / `verify:arch` / `lint:docs` が**4 つとも緑**を返した。
つまり「赤い変異検査を緑にする最短手順は、無言の pragma を 1 行足すこと」で、
変異検査は生存した変異体を数えるが**消された変異体は数えない**。

`checkBarePragmas` が理由を要求する。判定するのは「理由が良いか」ではなく
「**黙って消していないか**」だけ: 同じ行の `: <理由>` / 直前の説明文 /
同じ mutator の pragma が直前 6 行以内に在ってそちらに理由が有る、の 3 つ。
残る 93 個は `PRAGMA_BARE` に実測値で置き、双方向にした (増えても減っても落ちる)。
総数には床 (400) を置いてある —— 形を取り違えて 0 件になると
「理由の無い pragma は無い」で緑になるため。

**消化を始めて分かったこと (2026-09-07・93 → 86)**: この 93 個の多くは module
レベルの定数・表の上に載っていて、「静的だから構造的に殺せない」ように見える。
**それは違う。** 壁の 2 か所で外して実測すると 6 個が生存したが、値そのものは
**既に検査が字面で持っていた** —— `src/renderer/security/__tests__/autoLock.test.ts` は操作イベント 4 種を
literal で並べており、`src/renderer/security/__tests__/vault.test.ts` は派生接頭辞を手で書いている。生きていた
理由は「テストが無い」ではなく「**変異体が届いていない**」で、module レベルの
`const` は import の時点で評価済みなので Stryker の実行時の切替が効かない。
`stryker.config.json` の `_commentIgnoreStatic` に手順が書いてある通り
`vi.resetModules()` + 動的 `import()` で読み直す検査を足したら 6 個とも落ち、
pragma は 2 つ消えた (`src/renderer/security/vault.ts` 3 → 2 / `src/renderer/security/autoLock.ts` 1 → 0)。
**静的な定数の上の無言 pragma を見たら、理由を書きに行く前にまず読み直して測る。**
なお 5 個は規則側の見落としだった —— `src/renderer/network/proxy.ts` などは pragma の**直後**に
段落で理由を書く形で、`barePragmasOf` が直前しか見ていなかった (直後 1 行も
理由と認める規則を足した)。残りは **86 個 / 33 ファイル**。

内訳で多いのは静的なスナップショット表を持つ main のクライアント
(`src/main/clients/stocks.ts` 8 / `src/main/clients/business.ts` 6 / 出前館・投資信託・不動産・Uber Eats 各 5) で、
上と同じ形の可能性が高い。

残債は **36 ファイル / 46 箇所 / 5,189 行** で、`security/`・`network/`・`oauth/` に
集中している (`src/renderer/security/vault.ts` 610 行 /
`src/renderer/network/proxy.ts` 501 行 / `src/renderer/oauth/pkce.ts` 180 行 /
`src/shared/ai/credentials.ts` 176 行)。内訳と進め方は `docs/REMAINING_WORK.md`。

#### SSRF 判定は「その範囲だけ」に効いていること (`src/renderer/network/proxy.ts`)

この BYO プロキシも 501 行を無効化しており、外して実測すると **422 変異体 73.70%**。
生存 111 のうち **43 が `isPrivateOrReservedTarget`** — 送り先が私設 / 予約
アドレスかを決める関数そのものだった。冒頭の pragma には「13 の統合テストで
固定されている」と書いてあったが、実際のテストは 56 件あってなお足りていない。

内訳は「**遮断側は書いてあるが、遮断しすぎていないことを誰も見ていない**」形が
大半だった。`a === 169 && b === 254` を `||` に変えても全テストが緑になる —
「169.254 だけを弾く」ことを何も証明していなかった。片側だけの検査は、規則を
丸ごと `return true` に潰しても気付けない。

**実際の穴も 1 つ出た。** `URL` は `http://.local/` を hostname `.local` のまま
通し、`lastIndexOf('.')` が 0 になるため `lastDot > 0` の最終ラベル判定を
素通りしていた (`..internal` は当たるのに `.internal` は当たらない、という
非対称)。2026-07 監査で塞いだ**末尾**ドット回避の鏡像である。先頭ドットも
剥がすようにした。

あわせて、単一ラベルのホスト (`internal` / `local` 単体) も遮断側へ寄せた。
以前は「裸の TLD は DNS で解決しないから」通していたが、単一ラベル名は
**検索ドメインの補完で解決する**。通す理由が成り立っていなかった。

到達しないコードは pragma ではなく削除した — オクテット範囲検査
(`n < 0 || n > 255`) は `URL` が 255 超をパース時に弾くため到達せず
(実測: `new URL('http://256.1.1.1/')` → ERR_INVALID_URL)、変異体 10 個が
測れないまま残っていた。共有シークレットの `&& length > 0` も `''` が falsy な
ぶん冗長だった。最終的に **321 変異体 100%**。

#### 金庫の中心の性質に証拠が無かった (`src/renderer/security/vault.ts`)

AES-GCM の金庫も 610 行 (全 788 行のうち 3 箇所) を無効化しており、外して
実測すると **357 変異体 78.71%**。生存 51 / 未到達 25。

**一番大事な性質が証明されていなかった。** `importKey(..., false, ...)` の
`false` — マスター鍵を `extractable: false` で作る指定 — を `true` に変えても、
どのテストも落ちなかった。「鍵は WebCrypto の外へ出ない」は CLAUDE.md にも
このファイルの冒頭にも書いてあるが、書いてあるだけだった。

鍵オブジェクトは外へ公開していない (公開すればそれ自体が新しい経路になる)。
そこで **WebCrypto 側を覗いて渡している引数を見る** — `crypto.subtle.deriveKey`
/ `importKey` を包み、生成されたすべての AES-GCM / PBKDF2 鍵が
`extractable === false` であることを確かめる。`true` に変えると 3 件落ちる。

同じ形で**メモリ衛生**も証拠を残した。`finally { raw.fill(0) }` は外から
観測できないので変異体が生存していたが、`Uint8Array.prototype.fill` を数えれば
「実際に 0 で潰している」ことは観測できる。pragma で黙らせるのではなく検査にした。

他に証明されていなかったガード: パスワード長の境界 (12 / 256)、`serviceId`
(1-64) と `token` (1-8192) の長さ、**施錠中は読み書きできないこと**、復旧
ブランチ 5 項目の完全性 (どれか 1 つ欠けても復旧しない)。旧世代の金庫
(`master-wrap` 無し) と復旧ブランチ欠落は、IndexedDB を直接いじって作った。

最終的に **307 変異体 100%**、テスト 49 件追加。

**この過程でゲート自身が仕事をした。** `} finally {` の行には
`Stryker disable next-line` が効かないため `try` 全体を範囲指定で囲んだところ、
`lint:mutation-scope` が「広い無効化が新規に増えました (3 箇所 / 120 行)」で
落とした。610 行の死角を 120 行の死角に付け替えるところだった。範囲を
26 行以内に収め直して解決した。

#### PKCE は「送る中身」が防御そのもの (`src/renderer/oauth/pkce.ts`)

OAuth の入口も 180 行 (全 211 行) を無効化しており、外して実測すると
**171 変異体 77.71%**。生存していたのは「**送っている中身を誰も見ていない**」形が
中心だった — トークン要求の本文 (`grant_type` / `code_verifier` / `redirect_uri`) を
`{}` に潰しても、認可 URL の `code_challenge_method: 'S256'` を消しても、
どのテストも落ちなかった。`S256` が `plain` に落ちれば verifier がそのまま流れる。

**実際の取りこぼしも 1 つあった。** URL 判定の `^` アンカーを外す変異体が生存して
いたが、これは等価ではない — Google のコールバックは
`scope=https://www.googleapis.com/auth/...` を含むため、先頭一致でないと
クエリ文字列が「URL」と誤認されて `new URL` が失敗し、正しいコールバックを
取りこぼす。検査を足して固定した。

冗長なコードは消した。`trimmed.startsWith('?') ? trimmed.slice(1) : trimmed` は
`URLSearchParams` 自身が先頭の `?` を落とすため、一度も結果を変えていなかった。
同じ形の分岐が 2 つ残っていたのを 2026-08-20 に消した (下記)。

**等価変異は「黙らせる / 放置する」の二択ではなかった (2026-08-20 訂正)。**
以前はここだけ 100% にしておらず、理由を「残る 2 つは真の等価変異で、範囲指定で
囲めば 100% になるが 66 個の測定を捨てることになる (163 変異体 98.77% →
97 変異体 100%)」と書いていた。その二択の比較そのものは正しかったが、**第三の道を
見落としていた** — 結果を変えない分岐は、黙らせるのではなく**消せる**。

`} else if (trimmed.includes('='))` は、`=` を含まない文字列がその枝へ入っても
`URLSearchParams` が空になり結局 `!code || !state` で null に落ちるため、条件の
有無で結果が変わらない。同じ理由で空文字の早期 return も要らない。両方消したら
**158 変異体 100%** になった。捨てた測定は 5 個だけで、66 個ではない。

これが `stryker.config.json` の言う「等価変異が出たら、黙らせる前にコードを
単純化できないか先に疑うこと」の実例である。分岐を消しても答えが変わらないことは
検査で固定してある (`parseGoogleCallback — クエリでない貼り付け`)。

**罠 (3 回踏んだ)**: `Stryker disable next-line` は**閉じ括弧で始まる行に効かない**。
`} catch {` / `} finally {` / `} else if (` はいずれも直前のコメントと結び付かず、
指定したつもりで測定が続く。囲むなら範囲指定を使い、`try` 全体の前に置く。

#### 空の API キーは「設定済み」ではない (`src/shared/ai/credentials.ts`)

AI プロバイダの資格情報もファイル全体を無効化しており、pragma には
「解析・解決は完全一致 golden で固定する」と書いてあった。外して実測すると
**159 変異体 90.57%** — golden は組み合わせを網羅していても、**空文字**という
1 つの値の扱いを押さえていなかった。

`c.anthropic.length > 0` を `>= 0` に変えても誰も気付かない。つまり**空の
API キーが「設定済み」として通る**。空のキーで呼びに行けば 401 が返るだけだが、
画面には「設定済み」と出るので、利用者は原因の分からない失敗を見ることになる。
5 プロバイダすべてで空文字を未設定として固定した。

冗長な早期 return も消した。JSON パース失敗時の `return { anthropic: text }` は、
`parsed` が undefined のまま下の形チェック (`typeof undefined !== 'object'`) へ
落ちれば同じ結果になる。同じ判断が 2 箇所に分かれていると、片方だけ直る事故になる。
**157 変異体 100%**。

#### 殺せない赤は本物の不足を埋もれさせる — static 変異体 (`stryker.config.json`)

AI プロバイダ定義も 301 行 (全 322 行) を無効化しており、外して実測すると
**255 変異体 72.16%**。全プロバイダの**応答パーサが無証明**だった — パーサは
対向 API から返る任意の JSON を受け、相手が仕様を変えても落ちずに空文字を返すのが
契約なのに、その契約を誰も確かめていなかった。壊れた応答 7 形 × 5 プロバイダを固定した。

**生存 48 件のうち 40 件は static 変異体だった。** モジュール読み込み時に一度だけ
評価される初期化コード (定数テーブル / レジストリ) の変異体は、vitest が
モジュールを変異体ごとに読み直さないため**構造的に殺せない**。既定のままだと
「生存」と報告され、テストの不足と区別が付かなくなる。**殺せない赤は「常に緑を
返すゲート」と同じで、本物の不足を埋もれさせる。**

そこで `ignoreStatic: true` を採用した。変異体を生成しないだけなので既に 100% の
ファイルのスコアは変わらない (実測確認済み)。これでこのリポジトリの広い無効化は
**「まだ測っていない実コード」だけ**を指すようになり、static 変異体を隠すための
無効化と混ざらなくなった。判別は Stryker の JSON レポート (reports/mutation 配下の生成物) にある `static` フラグで行う。

実バグではないが、`?.` の 1 つが実際に落ちる形も見つけた — Gemini が安全性ブロックで
返す `{candidates:[{}]}` (content 無し) で `content?.parts` の `?.` を落とすと例外になる。
検査を足して固定した。**189 変異体 100%**。

#### 「タブを隠したら施錠」に検査が 1 つも無かった (`src/renderer/security/autoLock.ts`)

このファイルの冒頭は「席を離れた / タブを隠した時に自動ロック」を**脅威モデルの
中核**と書いている。85 行の無効化を外して実測すると **63 変異体 55.56%**、
そして **`onVisibilityChange` が丸ごと未到達**だった。中核の約束に、テストが
1 つも触れていなかった。

pragma には「idle timer fires, activity resets, dispose cleans up, double-lock is
suppressed をテストが固定する」と書いてあった。idle 側は本当に固定されていたが、
**hidden 側は 1 行も通っていなかった**。

`document.hidden` を差し替えて、隠す → 戻すの両方向を通した (猶予前後 / 戻れば
解除 / 隠した時刻の記録 / 戻ったら操作扱い / hidden が idle より先に効く /
dispose 後は施錠しない)。

**検査が「証拠」になっていない形も 2 つ直した**:

- ハーネスの hidden 猶予が既定と同じ 300,000ms だったため、`?? DEFAULT` を潰しても
  差が出なかった。既定と**違う**値で確かめる形にした
- 「dispose 後にタイマーが発火しない」だけでは解除の証拠にならない —
  `lockAndDispose` が `disposed` で早期 return するので、解除し忘れても
  `onLock` は呼ばれない。`clearTimeout` の呼び出しを直接観測する形にした

残る等価変異は DOM の有無による分岐 (`typeof document !== 'undefined'`) で、
テストが jsdom で走る以上、無い側を再現できない。**49 変異体 100%**。

#### 認可の送り先を決める表が測られていなかった (`src/main/oauth.ts`)

デスクトップ版の OAuth (PKCE + loopback) も 55 行を無効化しており、外して実測すると
**394 変異体 70.05%**。生存 117 のうち **103 件が `OAUTH_CONFIGS`** — 9 サービスの
認可 URL / トークン URL / スコープを並べた表だった。既存の検査は主要サービスの
一部を `toMatchObject` (部分一致) で見ていたため、触れていないサービスや
フィールドは丸ごと素通りしていた。この表は**利用者の認可がどこへ送られるか**を
決める。全サービス完全一致の golden にした。

**ここで測定の前提そのものを 1 つ訂正した。** 当初「モジュール読み込み時に一度だけ
評価される static 変異体は構造的に殺せない」と書いて `ignoreStatic: true` を入れたが、
不正確だった。`ignoreStatic` が無視するのは**どのテストにも覆われていない** static
変異体だけで、覆われているものは実行され、モジュールが変異体の有効化より前に
読み込まれているために「生存」と報告される。

**覆われた static 変異体は、テスト側でモジュールを読み直せば殺せる。**
`vi.resetModules()` + 動的 `await import()` で毎回評価し直すと、表を書き換える変異体が
比較で落ちる (`oauth.test.ts` の `freshConfigs` / `freshListen`)。これだけで
70.05% → 92.13% に上がった。定数表やレジストリは「測れない」のではなく
**読み直せば測れる**。

**結び先も固定した。** `server.listen(0, '127.0.0.1')` の host 引数が消えると
全インタフェース (0.0.0.0) で待ち受けることになり、同一ネットワークの別ホストから
OAuth コールバック口が見える。サーバを外へ出していないので、`listen` に渡した
**引数を直接観測する**形にした (最初に書いた検査は無条件に通る空検査で、
陰性対照を取るまで気付かなかった)。**379 変異体 100%**。

#### 「次にどこへ書くか」を決める経路が丸ごと未到達だった (`src/renderer/fs/fsa.ts`)

実フォルダへの書き出し (File System Access) も 128 行 (全 145 行) を無効化しており、
外して実測すると **119 変異体 49.58%・未到達 48**。未到達の大半が **handle の永続化**
(`pickFolder` の保存 / `loadFolderHandle` / `clearFolderHandle`) だった。この経路は
「**次にどのフォルダへ書き込むか**」を決める。

除外の理由はコメントに書いてあった — 「fake-indexeddb が vitest の関数モックを
structured-clone できないため」。**これは回避できた**: handle として関数を持たない
素のオブジェクトを使えば clone できる。`queryPermission` は任意メソッドなので、
無ければ permission は `'unknown'` になるのが元々の契約である。

再読み込み後に**再度許可を求めるかどうか**を決める `queryPermission` の分岐は、
読み出し経路だけ差し替えて granted / prompt / 例外の 3 通りを通した。

権限の問い合わせに `{ mode: 'readwrite' }` を渡していることも固定した — これが
落ちると読み取り権限の判定になり、書き込めない相手を「許可済み」と見なす。
ファイル名の上限 (256 文字ちょうど) も境界を固定した。**91 変異体 100%**。

#### 台帳をすり抜ける方法があった (`src/main/clients/exportPaths.ts`)

`lint:mutation-scope` は `stryker.config.json` の `mutate` に**載っている**
ファイルしか見ない。裏を返すと、**載せなければ何も言われない**。

`exportPaths.ts` がそれだった。ここは 2026-07 監査で 4 か所に散っていた
書き出し先の検査を 1 つにまとめた関数で、`business` / `stocks` / `templates` /
`teamradar` の書き出しは全部ここを通る。レンダラーが乗っ取られたときに
「**どこへ書けるか**」を決める最後の壁である。その中には
`Stryker disable ConditionalExpression,EqualityOperator,LogicalOperator,BooleanLiteral`
が掛かっていた — しかしファイル自体が `mutate` に無いので**変異体が 1 つも
作られず**、pragma は飾りで、ゲートも無反応だった。範囲は 11 行しかないので
`MAX_SPAN` (30 行) にも掛からない。**小さくても致命的な盲点**は、行数では
捕まえられない。

一覧に入れて pragma を外すと **29 変異体 93.10%**。生き残った 2 つはどちらも
実際の穴だった。

- **長さ上限 1024 の境界がどちら側か**を誰も見ていなかった (`> 1024` を
  `>= 1024` にしても検査は全部通る)。ちょうど 1024 文字は通り 1025 は弾く、
  という形で固定した。
- **空文字判定は後段の拡張子検査と重なっていて単独では観測できない**。
  消さずに残す (拡張子検査が将来ゆるくなったときの唯一の根拠になる) 代わりに、
  `typeof` 判定と**行を分けて**から 1 行 pragma を置いた。同じ行に置くと
  `typeof` 側の 3 変異体まで巻き添えで測定から外れる — 実測で 29 → 25 に縮んだ。
  行を分けて **27 変異体 100%**。**分母を縮めて買った 100% は正直な 93% より
  価値が低い。**

塞ぐために `MUST_MEASURE` (必ず測る壁の一覧) を `lint:mutation-scope` へ足した。
権限・資格情報・書き出し先を決める 9 ファイルが `mutate` から黙って外れたら
落ちる。検出器そのものの陰性対照も `--self-test` に 3 件足してある
(壁が 1 つ外れたら 1 件、一覧が空なら全件)。

#### 無効化の 11 箇所中 6 箇所は、測れていた場所を隠していただけだった (`src/main/clients/templates.ts`)

519 行に 11 箇所の `Stryker disable` が積まれていた。全部外して実測すると
**222 変異体 47.30%** だが、内訳を見ると話が逆だった — **6 箇所は外しても
100% のまま**で、既に検査が届いている場所を黙らせていただけである
(カタログ 123 行、`validateParams` 33 行、`isSafeSvgExportPath` など)。
無効化は「測れない」ことの説明として書かれていたが、実態は**確かめずに
書かれた説明**だった。

本当に測れていなかったのは 2 つ。

- **書き出しの既定値が 1 度も動いていなかった。** 検査はすべて `ExportDeps` を
  差し替えて呼ぶので、`fs.mkdir({recursive:true})` / `fs.writeFile` / `new Date()`
  も、レンダラーが実際に呼ぶ `ACTIONS['export-template']` 自体も未到達だった。
  `node:os` の `homedir` だけ一時ディレクトリへ差し替えて、本物のファイル
  システムを 1 度通す検査を足した。
  なお最初は `process.env.HOME` を書き換えて通したが、**変異検査の初回実行で
  落ちた** — libuv の `uv_os_homedir` は OS 側の環境を読むため、worker thread
  では `process.env` への代入が届かない。Stryker は worker thread で走るので、
  `npx vitest run` でだけ緑になる検査になっていた。差し替えが効いていることを
  確かめる陰性対照を検査の 1 件目に置いてある。
- **折り返した行の段組み。** 1 行目だけ `dy=0` で 2 行目以降が行間ぶん下がる、
  という分岐 (`i === 0 ? 0 : N`) が 4 つの書式すべてで無証明だった。反転しても
  SVG は壊れず、見出しが枠から外れるだけなので目視でしか気付けない。

残したのは**座標の算術 139 行だけ**である。`d.height / 2 - 220` のような数値は
「そこに置くと収まりが良い」以上の意味を持たないので測らない。それ以外
(折り返し・分岐・エスケープ) は帯の外にある。**136 変異体 100%**。

#### 認可の送り先が 1 つも固定されていなかった (`src/main/clients/calendar.ts`)

Google カレンダーの client は 99 行 (全 127 行) を無効化しており、外すと
**60 変異体 43.33%**。生き残ったのは**問い合わせの中身そのもの**だった。

- 送り先 URL (`calendarList` / `calendars/primary/events`) を空にしても通る
- `Authorization: Bearer <token>` を空にしても通る
- `singleEvents=true` / `orderBy=startTime` / `timeMin=<now>` / `maxResults=10`
  がまるごと消えても通る

いちばん効くのは 3 つ目である。`singleEvents` が落ちると繰り返しの予定が
「親」1 件で返り、開始日は初回のもの (何年も前かもしれない) になる。`timeMin`
が落ちると過去の予定まで全部返る。どちらも画面には「予定が出ている」ので、
中身が違うことに気付けない。URL とヘッダを固定し、クエリは
`URL.searchParams` で 1 つずつ見る形にした。トークンが URL 側に出ていないこと
(クエリはサーバのアクセスログに残る) も併せて固定してある。

`defaultTimeZone()` の `UTC` へのフォールバックも未到達だった。**CI の TZ が
UTC なので、既存の検査は「常に UTC を返す実装」と見分けが付かない** —
`Intl` を差し替えて `Asia/Tokyo` を返させて初めて区別できる。**60 変異体 100%**。

#### 私的な記録を 0600 で書いていることを誰も見ていなかった (`src/main/clients/emotions.ts`)

気分の日記と感情解析は、その人の私的な記録そのものである。`userData` 配下に
平文の JSON で置くので、せめて本人以外が読めない権限で書く。

```ts
await fs.writeFile(storePath(), JSON.stringify(store), { mode: 0o600 });
```

234 行 (全 268 行) の無効化を外すと **215 変異体 55.35%**。`{ mode: 0o600 }` を
`{}` に変えても検査は全部通った — **既定 (0644) に戻れば同じ端末の別ユーザーから
日記が読めるのに、それを見ている検査が 1 つも無かった**。

もう 1 つ重いのが読み出しである。

```ts
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { moods: [], analyses: [] };
  throw err;
}
```

この判定を「常に真」に変えても検査は通った。つまり **ENOENT 以外の失敗
(壊れた JSON など) を「まだ無い」と同じ扱いにして、次の書き込みで日記を空に
置き換えてしまう経路**が無証明だった。壊れた記録を置いてから書き込みを試し、
**拒むこと**と**ファイルが消えていないこと**の両方を固定した。

消去も同じ形で危うかった。`clear-history` の 26 変異体のうち 16 が生きており、
「気分だけ消したのに解析まで消える」「知らない `kind` で全部消える」が
どちらも通ってしまう。取り返しがつかない動作なので、`moods` / `analyses` /
`all` / 未指定 / 知らない値の 5 通りを 1 つずつ固定した。

**等価変異体は 3 つとも書き方を変えて消した** (pragma で隠さない)。

- 保存件数の上限 `if (len > MAX) x = x.slice(-MAX)` — `slice` は短い配列に
  対して恒等なので判定が要らない。判定を残すと「常に切る / 常に切らない」の
  どちらへ変異させても結果が変わらない。
- `pickDominant` の番兵 (`bestKey = 'joy'` / `bestVal = -1`) — 必ず 1 周目で
  上書きされる。初期値なしの `reduce` にすると番兵ごと消える。
- `extractJson` の `fence && fence[1] != null` — 一致時に捕獲群は必ず非 null
  なので後段は観測不能。`text.match(...)?.[1]` にすると判定が 1 つで済む。

残ったのは `readFile` の `'utf8'` だけで、これは**空文字にすると Buffer が
返るが `JSON.parse` は `toString()` 経由で読むため結果が変わらない**ことを実測
したうえで、理由を書いた 1 行 pragma にした。**197 変異体 100%**。

#### 「弱い検査」は無い検査と同じ (`drive` / `wordpress` / `notion` / `canva`)

薄い SaaS クライアント 4 つを続けて測った。無効化を外すと 57.89% /
64.79% / 65.38% / 71.67%。**4 つとも同じ形で穴が開いていた** — 応答の
整形は検査されているのに、**問い合わせそのもの**が誰にも見られていない。
送り先 URL を空にしても、`Authorization` を空にしても、クエリが丸ごと
消えても、検査は全部通る。

クエリが効く例:

| 落ちるもの | 画面はどう見えるか |
|---|---|
| Drive の `orderBy=modifiedTime desc` | 「最近さわったファイル」が作成順になる |
| Notion の `sort: last_edited_time descending` | 「最近のページ」が関連度順になる |
| Canva の `sort_by=modified_descending` | 「最近の作業」が別の順になる |
| Drive / WordPress の `fields=…` | 要らないメタデータまで受け取る |

どれも**ページは正しく並んで見える**ので、中身が違うことに気付けない。

`notion.ts` には**弱い検査**の実例があった。

```ts
expect(headers['Notion-Version']).toBeDefined();   // 空文字でも通る
```

Notion は版を名乗らないと 400 を返す。`toBeDefined()` は `''` を通すので、
この検査は「ヘッダの名前がある」ことしか見ていない。値そのものを固定する
形に直した。**部分一致・存在確認は、変異検査から見ると無い検査と同じ**である
(同じ理由で `toThrow('...')` の部分一致も 1 か所直した — 末尾に何が付いても
通ってしまう)。

`wordpress.ts` では**判定の順番**が無証明だった。`isPaidPlan` は
`is_free` の明示を最優先し、無いときだけ slug を見る。順番が入れ替わると
無料プランを有料として画面に出す。5 通り (明示 true / 明示 false / slug のみ /
空オブジェクト / 大文字 slug) を 1 つずつ固定した。同時に
`slug !== 'free_plan'` を削除している — `!slug.includes('free')` に必ず
含まれるので、どちらへ変異させても結果が変わらない条件だった。

4 ファイルとも **100%** (38 / 66 / 78 / 59 変異体)。台帳は 1,923 → 1,540 行。

#### 既定でプロキシしないことを誰も見ていなかった (`src/main/clients/cloudflare.ts`)

`proxied`（オレンジ雲）は DNS の応答そのものを変える。真にすると公開 IP が
Cloudflare のものへ差し替わり、HTTP 以外のプロトコルは通らなくなる。
**利用者が頼んでいないのに付けてはいけない**性質の旗である。

```ts
if (type === 'A' || type === 'AAAA' || type === 'CNAME') {
  body.proxied = proxied ?? false;
}
```

189 行の無効化を外すと **115 変異体 66.96%**。この `false` を `true` に
変えても検査は全部通った。A / AAAA / CNAME の 3 種別と、付けてはいけない
TXT / MX / 未知の種別を 1 つずつ固定した。

同じファイルで他に測れていなかったもの:

- **ページ送りの上限** (`page <= MAX_PAGES`) — 20 ページ 1000 件で打ち切る
  境界。満杯のページを返し続ける相手で 20 回・1000 件を固定した。
- **`unwrap` の「不明なエラー」経路** — `success: false` なのに `errors` が
  空だったり `message` を持たない応答で、`?.` と `??` が効いているか。
- **`purge_cache` の入口** — `purgeEverything` も `files` も無いときに
  **送る前に**断ること。送ってから断るのでは遅い (キャッシュは消える)。

**115 変異体 100%**。

#### 「どのファイルを読むか」を決める層が丸ごと未到達だった (`src/main/clients/devEnv.ts`)

`readDevEnv` は `.nvmrc` / `go.mod` / `.python-version` / `.tool-versions` /
`.git/HEAD` / ロックファイル 3 種を読む。**名前を 1 つ間違えても整形側は
動く**ので、既存の検査 (整形ロジックに直接入力を渡す形) では捕まらない。
コメントには「fs からの読み取りはランタイム依存のため除外」と書いてあった
が、一時ディレクトリを作れば普通に測れる。

`existsSafe` の `try`/`catch` は削除した。`fs.existsSync` は仕様として
例外を投げず、NUL 入りのパスでも長すぎるパスでも `false` を返すことを実測
した。到達しない `catch` は、そこで何をしても結果が変わらない — 測っても
何も分からない場所になる。

文言だけは測らない (「npm install が必要です」を別の言い回しにしても間違い
ではない)。帯は `readinessChecks` 関数だけに掛け、`ok` の真偽は測る側に
残した。**197 変異体 100%**。

#### モック表の隣に本物の税計算があった (`src/main/clients/funding.ts`)

`/* Stryker disable all */` が 2 か所、モックデータの表に掛かっていた。
表そのものはモジュール直下の定数なので変異体は**静的**になり、
`ignoreStatic` で最初から数に入らない — つまり無効化しても数字は変わらない。
外して測ると **30 変異体 83.33%**。

生き残った 5 つは表ではなく、**その隣にあった消費税の式**だった。

```ts
const accountingTotal = MOCK_ACCOUNTING.reduce((s, [, v]) => s + v, 0);
taxableInputTax: Math.round((accountingTotal * 0.6 * 0.1) / 1.1),
```

課税仕入れを 60% と見て、税込額から 10% 分を取り出す (×10/110)。仮置きの
入力値ではあるが、**計算そのものは本物**で、崩れると画面に出る「控除でき
ない仕入税額」が静かにずれる。導いた値 (8,910,000 / 486,000) を固定した。

途中で自分の検査が 12 円ずれて落ちた。`specifiedIncomeRatio` は**表に出す
ときだけ 4 桁に丸めて**おり、税額の計算には丸める前を使う。丸めたほうを
掛けると合わない。**30 変異体 100%**、pragma はゼロになった。

#### 「測れない」の理由を検査にする — 速算表の連続性 (`src/shared/taxCalc.ts`)

53 行の無効化を外すと **439 変異体 91.72%**。生存 38 のうち **11 が速算表の
境界**だった。

```ts
const bracket = INCOME_TAX_BRACKETS.find((b) => floored <= b.upTo);
if (grossAnnual <= 1_625_000) return 550_000;
```

境界を `<` に変えても税額は 1 円も変わらない。調べると理由がはっきりした —
**日本の速算表は境界で前後の式が一致するように作られている**。控除額の列
(97,500 / 427,500 / …) はそのために存在する。実測すると 6 つの所得税
ブラケットも 5 段の給与所得控除も、境界で完全に一致した。

つまり境界の不等号は**原理的に観測できない**。そこで境界を 1 点ずつ突く
のをやめ、**連続性そのものを検査にした**。

```ts
it.each(BOUNDARIES)('%d 円ちょうどの前後で控除額が跳ばない', (boundary) => {
  expect(Math.abs(calcSalaryIncomeDeduction(boundary + 1) - at)).toBeLessThanOrEqual(1);
});
```

こちらのほうが実際の危険に近い。**控除額の定数を写し間違えると表が
不連続になり、この検査が落ちる** — 不等号をどちらに倒したかより、定数を
間違えるほうがずっと起こりやすい。金額では区別できない境界も、`marginalIncomeTaxRate`
(ふるさと納税の特例分に効く) では区別できるので、そちらで固定した。

`needsAdvisor` (税理士への個別相談が特に必須、という印) は全 14 件を golden で
固定した。立て忘れ・立て過ぎのどちらも実害がある。**424 変異体 100%**。

#### 危機応答の本文が消えても誰も気付かなかった (`src/renderer/data/counseling.ts`)

120 行の無効化を外すと **129 変異体 94.57%**。生存の中に、
**自殺念慮・他害衝動・破壊衝動それぞれの応答本文**が入っていた。

トーン (`crisis` / `harm-other` / `destructive`) と窓口の有無は既に検査して
あったが、**文章が空になっても検査は全部通る**。画面は壊れず、窓口だけが
並ぶ。「つらい」と打ち明けた人が最初に読む文章なので、何を伝えるかを
固定した — 打ち明けたことを受け止める / 一人で抱えないよう促す /
行動に移す前に場を離れる / 本人を責めない。

`profile.lowStreak >= 3` の閾値も無証明だった。ここは「専門家に頼ることを
勧め始める」側へ寄せる境目なので、2 日では触れず 3 日で触れる、を 1 日
ずらして固定した。**129 変異体 100%**。

#### 書き込み操作の確認を促す一文 (`src/renderer/data/chatbot.ts`)

83 行の無効化を外すと **170 変異体 67.06%**。大半はコンシェルジュの案内文
だが、その中に 1 つだけ機能があった。

```ts
text: `🛠 ${service.label} で「${routed.action ?? ''}」を実行します。` +
  (needs ? '\n⚠ 書き込み操作のため、実行前に確認してください。' : ''),
```

`needsConfirmation` の旗は検査されていたが、**画面に理由を書く一文は空に
しても通った**。旗だけ立てても利用者には見えない。実行する操作名
(`create-issue`) が本文に出ることと併せて固定した。

残った案内文は **8 つの小さい帯**に分けて除外した (最大 9 行)。ファイル
全体を黙らせると、この確認の一文も一緒に消える。**115 変異体 100%**。

#### 図は「何本描かれるか」で測る (`src/main/clients/teamradar.ts`)

237 行 (4 箇所) の無効化を外すと **433 変異体 66.74%**。ここは 3 種類の
穴が同居していた。

1. **保存の実経路が 1 度も動いていなかった。** 保存は tmp へ書いてから
   rename する形 (途中で落ちても本体が壊れない) だが、検査はすべて
   `StateDeps` を差し替えて呼ぶので `fs.rename` まで届いていなかった。
   一時ホームを作って本物を 1 度通し、**tmp が残っていないこと**まで見る。
2. **入力の長さの境界が無証明。** 部署名 64 / 評価時点 32 / 氏名 64 /
   メモ 200 / 人数 50 / 題名 120 — すべて「ちょうど」が通るか弾かれるかで
   決まるのに、どれも固定されていなかった。
3. **図の構造。** 座標の数値は測らなくてよいが、**何が何本描かれるか**は
   意味がある。目盛りの輪が 4 本しか無い、軸が 1 本足りない、多角形の
   頂点が 1 つ欠ける、頂点の丸が中心に集まる — どれも図としては誤りだが
   SVG は壊れないので目視でしか気付けない。輪の本数・軸の本数・多角形の
   頂点数・頂点の丸の位置・軸名の寄せ方 (真上は中央・左右 2 本ずつ) を
   固定した。

`saveTeamRadarStateImpl` が `saveTeamRadarState` と**同じ長さ検査を重ねて
いた**ので消した。二重にすると、外側を外しても内側が同じ文言で弾くため
観測できない分岐になる — 規則を決める場所は 1 つでよい。

残したのは座標と書式だけで、**5 つの小さい帯**に分けてある。ここで
**自分の検査が自分の誤りを捕まえた** — 帯を機械的に挿入したところ、
`// Stryker disable …` の行が SVG のテンプレートリテラルの内側に入り、
コメントがそのまま図に描かれた。「図の中に地の文が混ざらない」という
検査が落ちて気付いた。**288 変異体 100%**。

#### 保存済みファイルを消す経路が無証明だった (`src/renderer/library/library.ts`)

ブラウザ版の資料棚は利用者のファイルを IndexedDB に持つ。217 行の無効化を
外すと **196 変異体 68.88%**。

- **受け付ける値の検査** — ファイル名 256 / MIME 128 / serviceId の形
  (`^[a-z][a-z0-9-]{0,63}$`) / NUL・改行・スラッシュの排除 / 50 MB の上限。
  どれも「ちょうど」が通るか弾かれるかで決まるのに固定されていなかった。
- **間引き** — 上限を超えたとき古いものから消す。これは**保存済みの
  ファイルを消す唯一の経路**である。合計がちょうど 50 MB のときに消して
  しまわないか、件数 100 ちょうどで消さないか、を 1 件ずらして固定した。
- **`randomUUID` が無い環境の id 生成** — 古い WebView や非セキュア
  コンテキストでは `crypto.randomUUID` が無く、自前で組み立てる。この経路
  が丸ごと未到達で、**id が衝突すれば保存済みのファイルを上書きする**。

`monotonicNow` で 1 つ学んだ。`Math.max(_lastTs + 1, now)` を `Math.min` に
しても「増えてはいる」ので、順序だけを見る検査では区別できない — `_lastTs`
が 0 から始まるため、min は 1, 2, 3… と数える連番になるからである。差が出る
のは**実時刻でなくなる**ことのほう (画面には 1970 年として出る)。
`createdAt` が 2020 年より後であることを併せて見る形にして、陰性対照で
落ちることを確かめた。

`padStart(2, '0')` の検査も一度**乱数任せ**になっていた。0x10 未満のバイトが
1 つも出なければ通ってしまい、確率は 3 回に 1 回。`getRandomValues` を
差し替えて必ず 1 桁のバイトを含める形にした。

IndexedDB の失敗イベント (`onerror` / `onabort`) は決定的に起こせないので、
理由を書いた帯で外してある。**投げること自体**は「DB を開けないときは
待ち続けない」の検査で固定した。**134 変異体 100%**。

#### 実データにいつでも切り替えられるようにした (`src/renderer/network/liveRead.ts`)

**きっかけは「この 3 人は実在しますか」という問いだった。** 公開ページの
Cursor 画面には佐藤健・鈴木彩・田中悠という**架空の 3 人**が氏名・メール・
利用額つきで並んでいる。同梱サンプル (`src/renderer/data/snapshot.ts`) の値で、
メールは RFC 2606 で文書用に予約された `example.com` なので実在しようがない。

問題は 2 つあった。

**(1) バッジが「スナップショット」と言っていた。** これは *実データをある時点で
写したもの* と読める。`describeOrigin` は取得元が `remote` でも未取得なら
この語を出していたので、作り物が実在の同僚と受け取られる余地があった。
未取得の `remote` は **「サンプル（未連携）」** と言い切る形に変えた。

**(2) 資格情報を入れても実データにならなかった。** ブラウザ版の
`fetchSnapshot` は**全サービスで `not_implemented` を返していた**。書き込み
(`invoke`) は利用者のプロキシ経由で実データに届くのに、読み取りだけは
永久に同梱サンプルのままだったので、Admin API キーを登録しても画面は
変わらない。「いつでも実データを反映できる」という当たり前の期待が
成り立っていなかった。

塞ぎ方は既存の方針に合わせた。**判定と正規化を `src/shared/api/` に 1 つ置き、
通信手段だけを差し替える。** `src/main/clients/cursor.ts` は Node の fetch を
渡す薄い層になり、ブラウザ版は利用者のプロキシ経由の fetch を渡して
**同じモジュール**を呼ぶ。片方だけ直したときにもう片方が古いまま残る、という
形の食い違いが起きない (`src/shared/ollama.ts` と同じ考え方)。

実データにならない理由は **3 つに分けて返す**。黙って空にすると、連携できて
いないのか本当に 0 件なのかが画面から判別できない。

| code | 意味 | 画面での扱い |
|---|---|---|
| `live_read_unsupported` | ブラウザ版から読めないサービス | サンプルのまま |
| `not_configured` | 資格情報が未登録 | 認証エラー扱いで入力欄が開く |
| `proxy_required` | プロキシ未設定 (CORS を通さない相手) | 設定への案内を出す |
| `live_read_failed` | 取得そのものの失敗 | 相手の応答を添えて出す |

**自分の変更が自分の検査に引っかかった。** deps のプロパティを `getToken` と
名付けたところ、`src/renderer/security/__tests__/bridgeSurface.security.test.ts` の「ブラウザ版のブリッジは
生の秘密を渡さない」検査が落ちた。あれは `web-shim.ts` の原文を
`/^\s*getToken\s*:/m` で grep する素朴な作りで、ブリッジ表面ではない局所の
プロパティも拾ってしまう。**検査を緩めるのではなく、こちらの名前を
`readCredential` へ譲った** — 守っている約束は本物で、grep の素朴さは
その約束を安く保つための対価である。

**呼び手の無い分岐は落とした。** 最初は「CORS を許す相手なら直接 fetch」の
枝も置いたが、Cursor はプロキシ必須なので**どのサービスもその枝を通らず**、
実測で丸ごと未到達だった (86.36%)。資格情報を第三者のホストへ送る経路を、
動かないまま置いておくほうが危ない。**必ずプロキシを通す**形に絞り、CORS を
許すサービスを足すときにその検査と一緒に戻すことをコメントに書いた。

対応済みは Cursor だけで、`LIVE_READERS` に 1 行足せば増やせる。**一覧に無い
こと自体が「まだ実データにできない」という表明**になる。

実測: `src/shared/api/cursor.ts` **103 変異体 100%**、
`src/renderer/network/liveRead.ts` **38 変異体 100%**、
薄くした `src/main/clients/cursor.ts` **4 変異体 100%**、
`src/shared/dataOrigin.ts` **45 変異体 100%**。

#### 壊れた TokenSet を Bearer に載せていた (`src/shared/vaultToken.ts`)

保存された資格情報は 2 種類ある — 貼り付けた生の文字列 (`ghp_…`) と、OAuth の
結果である TokenSet の JSON (`{accessToken, refreshToken, …}`)。どちらも同じ
`getToken` から出てくるので、呼び出し側は区別できない。

ブラウザ版の `bearerFromVaultToken` はこう書いてあった:

```ts
try {
  const parsed = JSON.parse(raw);
  if (… typeof parsed.accessToken === 'string') return parsed.accessToken;
} catch { /* not JSON */ }
return raw;          // ← JSON なのに accessToken が無い場合もここへ来る
```

**JSON として読めたのに `accessToken` が無ければ、その JSON 丸ごとが
`Authorization: Bearer` に載る。** TokenSet には `refreshToken` が入る:

- アクセストークンより強い refresh token が、渡す必要のない相手へ出る
  (ブラウザ版は利用者のプロキシ = 第三者のホストも経由する)
- しかも JSON の塊は Bearer として通らないので、**認証は必ず失敗する** —
  漏らす代償だけ払って得るものが無い

主プロセス側 (`secrets.ts` の `getOAuthTokens`) は同じ状況で **null** を返して
いた。**同じ規則を 2 か所に書いて片方だけ緩い**という形だったので、規則を
`src/shared/vaultToken.ts` に 1 つだけ置いて両方から呼ぶ。壊れた TokenSet は
送らずに「登録し直してください」と返す。

判定は 4 行で足りる (どれも実測で固定):

| 保存された値 | 返す |
|---|---|
| JSON として読めない (`ghp_abc`) | その文字列 |
| JSON だがオブジェクトでない (`12345`) | その文字列 (数字だけの API キー) |
| オブジェクトで `accessToken` が非空文字列 | その `accessToken` |
| オブジェクトだが使える `accessToken` が無い | **null** |

**同じ形がもう 1 か所あった。** notion / slack の invoke は `runProxyBearer` を
使わず手順を手書きで写しており、**その写しだけ TokenSet の取り出しが抜けて
いた**。どちらも `OAUTH_CONFIGS` にある OAuth 対応サービスなので、TokenSet が
保存されれば refreshToken ごと送る形になっていた (今のブラウザ版は貼り付けた
生のトークンしか保存しないので実害には至っていない)。写しを消して
`runProxyBearer` 1 本に寄せた。

**Atlassian はここへ寄せてはいけない。** 資格情報が `{email, token, site}` の
JSON で、Bearer ではなく Basic 認証に組み立てるため、`bearerFromStoredToken` に
通すと「accessToken の無いオブジェクト」= 壊れた TokenSet と判定されて null に
なる。理由をコードに書いた。

資格情報の確認は**プロキシを用意する前**に行う。使えないと分かっている資格情報の
ために外へ出ていく準備を始める理由が無いし、「プロキシを登録してください」という
無関係な案内で利用者を回り道させることにもなる。

#### 壁の一覧を「自称」で洗い直した — 10 → 17、うち 1 つは未測定だった (2026-08-20)

`MUST_MEASURE` は 2 度直しているが (2026-08-18 新設 / 08-19 に `src/shared/ollama.ts` を
追加)、どちらも**そのとき見つけたものを足しただけ**で、一覧そのものが網羅的かを
確かめていなかった。

そこで基準を決めて機械的に洗った: `mutate` 全 226 件の冒頭 30 行を
「関門 / fail-closed / SSRF / 送り先 / 踏み台 / 絞る / 1 本の口」で走査し、
**モジュールが自分の説明文で門だと名乗っているもの**を全部拾う。7 件出た。

| 追加した壁 | 自称 |
|---|---|
| `src/shared/proxyEndpoint.ts` | 「アプリが持つ資格情報のほぼ全部が通る 1 本の口」 |
| `src/shared/aiEndpoint.ts` | `x-api-key` / Bearer を載せる送り先の検証 |
| `src/shared/atlassianSite.ts` | 「そのまま連結すると社内ホストへ向けさせられる (SSRF)」 |
| `src/shared/tokenInput.ts` | 資格情報の保存要求の検証 (main と renderer で同じ規則) |
| `src/shared/scanTarget.ts` | 「VirusTotal に投入するのは『調べる』ではなく『公開する』に近い」 |
| `src/renderer/network/liveRead.ts` | 資格情報を第三者のプロキシへ渡す経路 |
| `src/renderer/security/webauthn.ts` | 「必ず throw する fail-closed」 |

6 件は既に `mutate` に在籍しており実測 100% だった — つまり**測られてはいたが、
外されても誰も気付かない**状態だった。宣言はそこを塞ぐ。

**`src/renderer/security/webauthn.ts` だけは `mutate` にも無く、実測 68 変異体 61.76% (生存 26)。**
このモジュールは誰からも呼ばれていない — 存在理由は「将来これを解錠ゲートへ
配線する人に条件を残すこと」で、冒頭に不変条件が 4 つ書いてある。ところが
**`userVerification: 'required'` を空文字に書き換えてもどの検査も落ちなかった**。
条件を書いた場所が、条件を守らせていなかった。不変条件を 1 つずつ固定して
**53 変異体 100%**。

等価変異は 2 つ消し、1 つだけ残した:

- `atob` は仕様上 `=` を取り除いてから復号する (HTML の forgiving-base64 decode)
  ので、`base64urlToBuffer` の**パディング復元は結果を変えていなかった** — 削除
- 手書きの復号ループは `i <= len` の変異体が TypedArray の範囲外書き込み
  (黙って捨てられる) になって殺せない — `Uint8Array.from` に寄せて境界ごと削除
- `isBiometricAvailable` の `typeof window === 'undefined'` の門は、直後の
  try/catch が同じ `false` へ吸収するため観測できない。非ブラウザから読まれるのは
  **正常な経路**で、そこで例外を制御フローに使いたくないので門は残し、1 行の
  pragma に理由を書いた

#### 隣の壁だけが測られていた (`src/shared/ollama.ts`)

`MUST_MEASURE` (必ず変異検査に載せる壁の一覧) は 2026-08-18 に
`exportPaths.ts` の穴を塞いだとき作ったが、**そのとき見つけた 9 つを並べただけ**で、
他に壁が無いかは調べていなかった。追跡下の `.ts` を `mutate` と全件突き合わせて
出てきたのが `src/shared/ollama.ts` である。

このモジュールには `isAllowedOllamaBase` — 接続先を (1) ループバック、
(2) ページ自身と同じホスト名への http、(3) 任意の https の 3 通りに限る判定 —
があり、冒頭に自分でこう書いている。

> 任意ホストへの http を許すとページが内部ネットワークの探索に使える踏み台になる

にもかかわらず `mutate` に無く、**変異体が 1 つも作られていなかった**。同じ
`network/` にある `src/renderer/network/proxy.ts` は「SSRF の関門」として
`MUST_MEASURE` に載っていた
ので、**隣の壁だけが測られていた**ことになる。実測すると **442 変異体 80.54%**。

無証明だったもの:

- **認証情報つき URL の拒否** — `http://user:pass@…` は固定されていたが、
  ユーザ名が空の `http://:pass@…` は誰も見ていなかった。判定は 2 つの条件の
  論理和なので、片方だけを突く検査では**もう片方を消しても落ちない**。
- **文字列以外の入力の拒否** — `new URL()` は `toString` を呼ぶので、
  `{ toString: () => 'http://127.0.0.1:11434' }` は型検査を外すと通ってしまう。
- **ポート番号の境界** (1 / 65535) と、`0x2b` → 43 のような表記の取り違え。

等価変異はすべて**コードの単純化**で消した。`typeof port === 'number'` の分岐は
数値も文字列も同じ結論になるので削除、`pathname !== ''` は URL の pathname が
最低でも `/` なので削除、`pageHostname !== ''` は http URL の hostname が必ず
非空なので削除。`extractOllamaError` の「空文字なら次へ」も、trim した結果が
`''` なら返り値も `''` になるので消えた。**376 変異体 100%**、残したのは
既定値 (`?? ''` / `?? []`) の 8 箇所だけで、いずれも 1 行の帯に理由を書いてある。

**ブラウザ側の呼び出し口 `src/renderer/network/ollamaWeb.ts` も測り切った**
(2026-08-20)。着手時は 454 変異体 59.25% で、生存の中身は「利用者が貼り付ける
セットアップ手順の文字列」「chat の成功経路そのもの」「通信の枠 (時間切れ・
サイズ上限・キャッシュ無効)」だった。手順の文字列は golden で固定し、残りは
テストを足して **437 変異体 100%**（pragma 0 個）。

pragma を 1 つも足さずに済んだのは、**等価変異が出るたびに黙らせずコードを
単純化した**から。この 4 つの形が繰り返し出た:

| 出た形 | なぜ確かめられないか | 直し方 |
|---|---|---|
| `catch { return false }` / `catch { return [] }` | 中身を空にすると `undefined` が返るが、偽値・空配列と同じ枝に落ちる | `Promise.allSettled` で**成否そのものを値にする** |
| `typeof x === 'string' ? x : ''` | `''` も番人の値も「一致しない」に潰れる | 型の確認と中身の確認を並べて書き、`''` を置かない |
| 既定引数の `typeof location !== 'undefined' ? location.hostname : ''` | `location` の無い環境では空側しか通らない | `pageHost()` として**名前を付け、外から叩けるようにする** |
| `JSON.parse` の失敗を `null` で返す | 呼び出し側は `null` と `undefined` を区別しない | `parseJsonOrNull` / `readTextOrEmpty` を export して**約束だけを直接固定する** |

到達不能な `=== null` ガードを 3 つ削除した (`buildOllamaUrl` は許可済みの base と
定数のパスからは null を返さない)。分類に効かない引数も 1 つ削った。

#### 時価評価の式を 3 つ持っていた (`src/main/clients/stocks.ts`)

169 行の無効化を外すと **759 変異体 92.49%**。**生存 57 は全部この帯の中**に
あった。帯には「色や符号は HTML の飾りで、変異させても有効な HTML のままだから
利用者から見た差は化粧の違いにすぎない」と書いてあった。

そうではなかった。**損をしているかどうかは色と `+` の有無でしか出ない**し、
「買い」/「売り」の 2 文字は**何をしたかの記録**である。帯は関数の先頭から
掛かっていたので、**現在資産の時価評価**まで一緒に外れていた。

`toContain('#22c55e')` が落ちない理由は business と同じだが、こちらは緑が
**買いシグナルの chip** と**戦略比較の最良行**にも出る。実際に確かめた —
損益タイルの判定を `>= 0` から `> 0` へ 1 文字ずらす (0 円を損あつかいする)
と、`(kills color-flip mutant)` と名乗っていた既存の検査は**通ったまま**で、
新しい検査だけが落ちた。

固定したのは 6 つ。損益タイル (色・金額・率を 1 つの塊として)、現在資産の
時価評価、初期入金 0 のときの 0 除算、変動率、シグナルの色とラベルの対、
取引履歴の売買の別。加えて**直近 20 件の切り出し**を固定した — `.slice(-20)`
を `.slice(20)` にすると**古い方から**出るのに見出しは「直近」と言い続け、
`Math.min(20, n)` を `Math.max` にすると見出しが表の行数より多い件数を名乗る。
見出しの数と行数が一致することを検査にした。

**同じ式が 3 箇所にあった。** 時価評価は `portfolioEquity()` にありながら、
HTML 側と Markdown 側がそれぞれ写しを持っていた。Markdown 側の pragma には
「find の述語が `true` になると先頭の行を返すので、複数保有があると過大計上
する」と**書いてあり、そのうえでその mutator を止めて**いた。書ける程度に
分かっているなら検査にできる。3 つを `portfolioEquity` へ寄せ、ウォッチリスト
から値段表を作る `watchlistPrices()` だけを画面側に置いた。

値段の分からない保有銘柄は**時価に足さない**ことも固定した (取得原価で
埋めると、持っていないお金を資産に載せることになる)。**747 変異体 100%**、
pragma はゼロ。

#### 赤字を緑で出せた (`src/main/clients/business.ts`)

経営ダッシュボードは 10 事業の売上・原価・利益を 1 枚にまとめる。199 行の
無効化 (3 箇所) を外すと **294 変異体 89.80%**。**生存 30 のうち 24 が
利益の符号と色**だった。

利益が黒字か赤字かは、表の上では**色**と **`+` の有無**でしか表に出ない。
金額そのもの (`-400,000`) は符号付きで正しく出るが、`profit >= 0` の判定が
反転するとセルは緑になり、利益率も `+` が付いて**黒字の顔をする**。
数字は合っているので、目視では気付きにくい。

**検査はあった。ただし通り続ける形だった。**

```ts
expect(html(400_000, 40)).toContain(GREEN);   // 緑は他の用途にも出る
expect(html(0, 0)).toContain('+0');           // '+0' は他の桁にも出る
```

`#22c55e` はスパークラインや見出しにも使うので、ページ全体を `toContain` で
見るかぎり**判定を反転させても緑は必ず見つかる**。`'+0'` も同様に、別の列の
`+0.0%` や `+0` 件に当たる。場所で絞る形に変えた — 事業行の利益セルと
月次利益タイルだけを取り出し、`toEqual` で**両方**を一度に固定する。

```ts
function profitColors(page: string): { row: string; tile: string } {
  const row = /<td class="num" style="color:(#[0-9a-f]{6})">[^<]*<\/td>/.exec(page)?.[1] ?? '';
  const tile = /月次利益<\/div><div class="value" style="color:(#[0-9a-f]{6})"/.exec(page)?.[1] ?? '';
  return { row, tile };
}
expect(profitColors(html(-400_000, -40))).toEqual({ row: RED, tile: RED });
```

境界は **0 を黒字あつかい**にする (損していないので赤にしない)。HTML と
Markdown で同じ規則にしてあることも、合計行を取り出して固定した。

**折れ線が売上を読んでいるかも無証明だった。** `u.history.map((h) => h.revenue)`
の `h => h.revenue` を `h => undefined` にしても、線は引かれるので SVG は壊れず
テストも通る。履歴の額を変えたときに `points` が変わることで固定した
(teamradar の「図は何本描かれるかで測る」と同じ形)。

残したのは助言 JSON の検査にある `typeof` の前置きだけで、**5 行の帯**に
収めてある。`typeof rec.categoryId !== 'string' || !allowedIds.has(...)` の
前半は、後半の判定が型違いをそのまま落とすため単独では観測できない。
判定の本体は測る側に残している。**278 変異体 100%**。

#### 診断は観測から組み立てる (`src/renderer/data/dbPosture.ts`)

`SecurityPage` の DB セキュリティ診断は入力を**画面の中で**組み立てており、
`autoLockEnabled` を `false` 固定で渡していた (「未検出 (要確認)」というコメント
付き)。ところがブラウザ版では自動ロックが動いており、**診断が「自動ロック:
未対応」と告げていた**。診断の目的は現状を正しく写すことなので、観測できる事実は
観測する — `src/renderer/security/autoLock.ts` が `isAutoLockActive()` を公開し、
`src/renderer/data/dbPosture.ts` がそれを入力へ載せる。

**画面の中で組み立てていたこと自体が問題だった。** 検出器にテストがあっても、
画面がそれを呼んでいるかは誰も見ていない — 実際、`SecurityPage` の値を定数へ
戻してもテストは全部緑のままだった (罠 3-b と同じ形)。組み立てを
`data/dbPosture.ts` へ出し、「実測が入力に反映される」ことをテストで固定した
(定数へ戻すと 2 件落ちる)。

まだ観測していない `integrityVerified` については、`boolean` しか取れない入力
形のせいで「確認していない」が「対応していない」として減点され続ける。
**手を打っても消えない改善候補**は診断全体を無視させるので、`unknown` を別枠に
する案とその判断材料を `docs/REMAINING_WORK.md` に残した (点数の意味が変わるため、
実装より先に「診断が何を約束するか」を決める必要がある)。

#### 入力の警告と計算の上限は別物 (`src/shared/depreciation.ts`)

`GuardedNumber` は**入力を書き換えない** — 「黙って 0 や上限に丸めない」という
意図的な設計で、`guardNumber` が警告文を返し、欄の色と `data-guard` が変わるだけ。
したがって `max: 100` を宣言しても、`99999999` は state に入り計算へ届く。

2026-08 監査で見つけた実害: `RealEstatePage` の 耐用年数 欄がそれを
`straightLineSchedule` に渡し、`useMemo` の中で 1 億行の配列を組み立てていた。
**実測 1,000 万行で 2.4 秒 / ヒープ 777 MB** — 描画スレッドが固まり、モバイル
(LITE 版) では落ちる。1 文字打つごとに再計算されるので、入力途中で詰まる。
しかもページは `schedule.length` しか使っておらず、**表を出していない** — 既に
分かっている数を得るために最大 777 MB を割り当てていた。

2 段で直した:

1. `MAX_SCHEDULE_YEARS = 100` を超える `usefulLife` では組み立てず `[]` を返す
   (`usefulLife <= 0` と同じ既存の契約に揃えた)。**黙って切り詰めない** —
   途中まで作った表を出すと「100 年で償却し終わる」という誤った内容になる。
   法定耐用年数の最長は 50 年 (鉄骨鉄筋コンクリート造の事務所) なので、実在の
   計算では当たらない位置。
2. ページは長さを読むためにスケジュールを作らない。`isSchedulableLife()` で
   判定し、範囲外なら「1〜100 年で入力してください」と出す。

陰性対照は上限を外して単体テストを流すことで取った — **テスト実行そのものが
2 分で終わらず**、固まることが直接示された (アサーション失敗より強い証拠)。

#### 事業間比較に自分の事業を出す (`src/renderer/data/businessUnits.ts`)

経営サマリーの「事業別 財務指標分析」は `SNAPSHOT.business.units` の **10 件に
固定**で、利用者が登録した事業 (`business-units`) は `name` / `category` /
`startedOn` / `note` しか持てず、**金額が無いので比較に出られなかった**。

月次の `revenue` / `variableCost` / `fixedCost` を任意項目として足し、
`financialUnitsFromBusinessUnits()` が比較用の形へ変換する。判断は 3 つ:

- **売上のある事業だけを出す。** 売上が無い事業を 0 として並べると「利益率 0%
  の事業」に見えるが、実際は「まだ入力していない」であって 0 ではない。
  名前だけの登録は数値の紐づけ先としては有効なまま (棒グラフには出ない)。
- **費用だけの入力は入口で断る。** 比較指標はすべて売上を分母に取るので、
  費用しか無い事業は保存できても行き場が無く「入れたのに出ない」になる。
- **履歴は空にする。** 手入力で分かるのは当月の 1 点だけ。1 点を履歴として渡すと
  折れ線が横ばいに見え、**測っていないものを測ったように見せる**
  (`analyzeMarginTrend` は 2 点未満で傾向を返さないので、空が正しい表現)。

**同梱の 10 件はラベルに「(サンプル)」を付ける。** これは模擬データで、
利用者の実績と同じ軸に並ぶ以上、見分けが付かないと自分の数字を
サンプルと比べて意味のある差だと読んでしまう。利用者の事業を先に置くので、
登録があれば既定の選択も自分の事業になる。

E2E の陰性対照で**自分の書き方の誤り**を 1 つ潰した。「(サンプル)」を本文全体で
探すと、説明文に書いた同じ語に当たって素通りする。棒グラフの行に
`data-bar-row` を付け、**ラベルそのもの**で判定する形に直した (罠 3-b の再発)。

#### 全業務を 3 軸で重ねる (`src/renderer/data/businessAxonometric.ts`)

財務指標は「いつの」「どの事業の」「何の」値かで決まる。2 軸の折れ線では
このうち 2 つしか置けないので、事業ごとに図を分けるか期間を捨てて棒にするしか
なく、**事業間の差と時間の動きを同時に読めなかった**。奥行きを斜めに倒した軸
(斜投影 / カバリエ図法) を足して 3 つ同時に置く:

- **横軸 (X)** 期間 — 月次実績を古い順に
- **縦軸 (Y)** 指標の値 — 単位はその指標のもの
- **斜め軸 (Z)** 業務 — 登録した事業と同梱サンプルを奥へ

判断は 5 つ:

- **平行投影にする (遠近法にしない)。** 奥で縮めると奥の事業の変化が小さく
  見え、「奥は動きが少ない」という嘘の印象を作る。
- **縦軸は常に 1 指標・1 単位。** 17 指標は単位が違う (% / 倍 / ヶ月 / 年 /
  日 / 円)。混ぜると「ROE 34.9」と「CCC 39.5」が同じ高さに並び、比べられない
  ものが比べられるように見える。指標はセレクタで切り替える。
- **横軸は右詰め (当月を右端に揃える)。** 履歴の長さが事業ごとに違うので、
  左詰めにすると同じ縦線が事業ごとに別の月を指す。
- **各期の値はその期の実績から算出する。** `deriveBusinessFinancials` →
  `computeFinancialRatios` を月次実績ごとに通す。当期の値で過去を埋めない。
- **円グラフは足せる量だけ。** 比率を足しても意味を成さないので、構成比の
  対象は金額 (売上高 / 当期純利益 / EBITDA / 人件費) に限る (`additive`)。
  **負の値は 0% に丸めず別に返す** — 丸めると赤字の事業が黙って消え、全体が
  黒字であるかのように見える。

`projectAxonometric(x, y, depth)` の `depth` は**段数ではなく長さ**で受け取る。
段数をそのまま渡す取り違えを実際にやり、`x` が画素・`depth` が添字になって
奥行きが 1 画素も動かない図を描いた (実機で確認して直した)。

#### 水耕栽培も 1 事業として並べる (`hydroponicsBusinessUnit`)

栽培を別枠の「参考」に置くと、全社の数字に入っているのかどうかが画面から
分からない。`HydroponicsEconomics` を `BusinessFinancialUnit` へ変換して、
棒・3 軸・構成比・連結三表のすべてに他の事業と同じ資格で載せる。

- `MonthlyPnl.sga` は**人件費を内数に含む** (`estimateEconomics` の定義)。
  固定費を `sga + depreciation + laborCost` と足すと人件費を二重に数えて
  営業利益がその分小さく出る。`fixedPerMonth = sga + depreciation` に合わせる。
- 人件費は実額が分かっているので `MonthlyBusinessKpi.laborCost` として渡す。
  無い事業は従来どおり固定費の約半分で概算するが、**入力した人件費が
  労働分配率に効かない**状態は作らない。
- **履歴は空。** この収支は「今の設備と単価ならこうなる」という 1 時点の
  見積りで、設定の変更履歴は**計画の改訂**であって月次の実績ではない。
- 未入力なら並べない (経営サマリーに勝手なサンプルを混ぜない)。

#### 見積りと運転管理は別の層 (`src/shared/hydroponicsControl.ts`・2026-09-13 パス 194)

上の `src/shared/hydroponics.ts` は**見積り**の層である —— 「この設備と単価なら
年にいくらか」を出す。**今日この槽をどうするか**を答える物は無かった。
利用者の求めは「水耕栽培に必要な情報を集め自動管理出来る仕様」なので、
**運転管理**の層を別に置いた (混ぜると、日々の測定が経営の試算を書き換える)。

- **測る物の台帳** — `READING_FIELDS` は 8 項目 (EC / pH / 根圏温度 / 気温 /
  湿度 / CO₂ / 溶存酸素 / 液位)。単位・妥当範囲・目標域は `READING_FIELD_SPECS`
  が 1 か所で持ち、EC と pH の妥当範囲は**品目別の参考値** (`HYDROPONIC_CROP_BOUNDS`)
  から導く —— 数字を写さない。
- **5 つの状態** — `FieldStatus` は `ok` / `low` / `high` / `unmeasured` /
  `unreadable`。**未測定は緑にしないし、赤にもしない** (パス 51・67・74 と同じ規則)。
  `assessReading().allOk` は未測定と読めない値が 0 件のときだけ真になる。
- **目標域の根拠の強さを明示する** — `TARGET_BASIS` は全項目 `'reference'`
  (目安)。法定値でも検証済みでもないので、画面がそう述べる。
- **出せない量は出さない** — `DoseAdvice` の `{ kind: 'cannot', missing, how }`
  は足りない欄の名前と埋め方を返す。pH は**目標 pH までの酸の量を出さない** ——
  緩衝曲線が要るので水量だけでは定まらない。代わりにアルカリ度の中和当量
  (`MG_CACO3_PER_MEQ = 50.04`) と手順を返す。
- **日程は実績から数える** — `batchSchedule` は定植の実績が在ればそこから収穫日を
  数え (`harvestCountedFrom`)、無ければ播種日から数える。工程を飛ばさない
  (育苗中のロットに「収穫する」は出さない)。
- **組み立ては 1 か所** — `buildHydroponicsSnapshot()` を主プロセスの fetcher
  (`src/main/clients/hydroponics.ts`)・ブラウザ版の `web-shim.ts`・静的
  `SNAPSHOT` の**3 つが同じ関数を呼ぶ**。ブラウザ版に枝を足し忘れて台帳が空に
  なる形 (パス 118) を e2e が実測で拾ったので、置き場所を 1 つに寄せた。
- **保存は端末内** — 測定・ロット・設定は record store の 3 collection
  (`src/renderer/data/hydroponicsLog.ts`)。fetcher は**利用者のデータを返さない**。

仕様は `docs/HYDROPONICS.md` —— **今は無いこと** (機器制御・センサ取り込み・
収量予測・N/P/K の個別測定) も同じ文書が並べる。

#### 連結は出所を混ぜない (`src/renderer/data/consolidation.ts`)

上の変更で `units` に**利用者の実績と同梱サンプルが同居**するようになった。
棒グラフは 1 本ずつラベルが付くので並べてよいが、**連結は全部を 1 つの数に
潰す**。実績 1 件とサンプル 10 件を足した合計はどちらの会社の数でもないのに、
画面には「連結（全事業合算）」と出ていた — 変更前は全件がサンプルだったので
成り立っていた前提が、変更で崩れていた (自分で作り込んだ退行)。

`consolidationScope(items, isSample)` が出所で切り分ける:

- 実績が 1 件でもあれば**実績だけ**を合算する (サンプルは足さない)
- 実績が 1 件も無ければ**全部**を合算する — 空を返して連結ビューごと消すと、
  サンプルしか無い状態を説明できなくなる
- `consolidationLabel()` が**合算した集合と件数を必ず見出しに書く**。
  出所を伏せた「全事業合算」は、読む人が自分の会社の数として受け取る
- CSV のファイル名も `consolidated-own` / `consolidated-sample` に分ける。
  手元に残った CSV は文脈を失う

E2E の陰性対照で**もう 1 つ**自分の誤りを潰した。最初「サンプル混入額
264,000,000 が出ないこと」を書いたが、実際の混入額は **264,276,612** で、
その検査は常に緑になる (罠 3-b と同型)。損益計算書の「売上高」**行の値**を
読んで実績 1 件ぶんと一致するかを見る形に直した。加えて対照ビルドが
`TS6133` で失敗しているのに E2E が**前回の正しいバンドル**を検査して緑を
返す事故も起きた — ビルド出力を捨てなかったので気付けた (罠 3-d の再発)。

### 2.2 `fetch:snapshot` シーケンス

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant H as useServiceData
  participant B as serviceHub bridge
  participant M as ipcMain (main.ts:129)
  participant C as clients/<svc>.ts
  participant API as External API

  U->>H: open <svc> tab → mount
  H-->>U: snapshot / idle (instant)
  H->>B: listConfigured() (effect)
  B->>M: 'secrets:list'
  M-->>B: configured: ServiceId[]
  alt configured.includes(svc)
    H->>B: fetchSnapshot(svc) (auto)
  else
    Note over H: stay on snapshot;<br/>show "トークン未設定" CTA
  end

  Note over U,H: ... user clicks 更新 ...
  H->>B: fetchSnapshot(svc)
  B->>M: 'fetch:snapshot' (svc)
  Note over M: isServiceId ✓<br/>Object.hasOwn(LIVE_FETCHERS, svc) ✓
  alt LOCAL_SERVICES.has(svc)
    M->>M: getValidToken(svc) ?? ''
  else
    M->>M: getValidToken(svc)
    M-->>B: {ok:false, code:'not_configured'} if null
  end
  M->>C: fetcher({token, fetch})
  C->>API: HTTPS GET
  API-->>C: JSON
  C-->>M: NormalizedSnapshot
  M-->>B: {ok:true, data}
  B-->>H: result
  H-->>U: live / idle
```

### 2.3 `action:invoke` シーケンス

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant R as Renderer (form)
  participant B as serviceHub bridge
  participant M as ipcMain (main.ts:162)
  participant A as ActionMap[action]
  participant API as External API

  U->>R: form submit (e.g. create draft)
  R->>B: invoke('gmail', 'create-draft', payload)
  B->>M: 'action:invoke' (svc, action, payload)
  Note over M: isServiceId(svc) ✓<br/>typeof action === 'string', 1 ≤ len ≤ 64 ✓<br/>Object.hasOwn(LIVE_ACTIONS, svc) ✓<br/>Object.hasOwn(actions, action) ✓<br/>payload coerced to plain object
  M->>M: getValidToken(svc)
  M-->>B: {ok:false, code:'not_configured'} if null
  M->>A: action({token, payload, fetch})
  Note over A: per-action input validation:<br/>gmail: isSafeHeaderValue(to)<br/>skills: isSafeSkillName(name)<br/>ollama: isSafeModelName + \0 reject + 天井超えは断る
  A->>API: HTTPS POST
  API-->>A: JSON
  A-->>M: result data
  M-->>B: {ok:true, data}
  B-->>R: success UI
```

### 2.4 OAuth (PKCE + loopback callback)

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant M as Main (oauth.ts)
  participant L as Loopback HTTP server<br/>127.0.0.1:RAND
  participant B as System browser
  participant G as accounts.google.com

  U->>M: oauth:authorize('drive')
  M->>M: generatePkce() →<br/>verifier (43 chars), challenge (43 chars)
  M->>M: state = randomBytes(32).base64url
  M->>L: listen on 127.0.0.1:0
  L-->>M: port
  M->>B: shell.openExternal(buildAuthorizeUrl(...))
  B->>G: GET /o/oauth2/v2/auth?...&state=...<br/>&code_challenge=...&code_challenge_method=S256
  U->>G: consent
  G->>B: 302 → http://127.0.0.1:RAND/oauth/callback?code=...&state=...
  B->>L: GET /oauth/callback
  Note over L: Host header ∈ {127.0.0.1, localhost, [::1]} ✓<br/>pathname === '/oauth/callback' ✓<br/>state === expectedState ✓
  L-->>B: 200 + CALLBACK_HTML ("認証完了")
  L-->>M: {code, state}
  M->>G: POST /token (buildTokenExchangeBody)
  G-->>M: {access_token, refresh_token, expires_in, scope}
  M->>M: setOAuthTokens(svc, ts)
```

### 2.5 OAuth トークン更新 state machine (`src/main/secrets.ts:728-817`)

```mermaid
stateDiagram-v2
  [*] --> NoToken
  NoToken --> RawBearer: setToken(raw)
  NoToken --> TokenSet: setOAuthTokens(ts)

  RawBearer --> RawBearer: getValidToken → raw

  TokenSet --> Valid: expiresAt - now > 60s
  TokenSet --> ExpiringSoon: expiresAt - now ≤ 60s

  Valid --> Valid: getValidToken → accessToken
  ExpiringSoon --> Refreshing: refresh(config, tokens)
  Refreshing --> Valid: 200<br/>persist fresh TokenSet
  Refreshing --> Stale: 4xx / network<br/>(revoked / offline)
  Stale --> Stale: return stale accessToken<br/>upstream 401 triggers UI re-auth
  Stale --> Valid: user re-authorizes

  NoToken --> [*]: clearToken
  RawBearer --> [*]: clearToken
  Valid --> [*]: clearToken
  Stale --> [*]: clearToken
```

### 2.6 Secrets 永続化

```mermaid
flowchart LR
  T[token: string] --> E{safeStorage<br/>available?}
  E -->|yes| ENC["safeStorage.encryptString(t)<br/>→ base64"]
  E -->|no, 起動時 1 回 warn| PLN["'plain:' + base64(t)"]
  ENC --> J["secrets.json<br/>{svc: encoded}"]
  PLN --> J
  J --> FS["fs.writeFile<br/>mode 0o600"]
  FS --> DISK["userData/<br/>service-hub-secrets.json"]

  DISK --> RD{stat size<br/>≤ 1MB?}
  RD -->|no| ERR["console.error + return {}"]
  RD -->|yes| PARSE["JSON.parse"]
  PARSE --> SHAPE{plain object?<br/>string values only?}
  SHAPE -->|yes| OUT[Record<string, string>]
  SHAPE -->|no| EMPTY[return {}]
```

OAuth サービスは値が `JSON.stringify(TokenSet)`、それ以外は生 bearer 文字列。
`getValidToken()` (`src/main/secrets.ts:768-817`) が `JSON.parse` → `isTokenSet` で振り分け。

---

## 3. サービスレジストリ

### 3.1 70 services の認証スタイル

`src/shared/serviceId.ts:9-33` の `SERVICE_IDS` が **single source of truth**。
Renderer (`services.ts`) / Main (`clients/index.ts`) / Preload (`bridge.d.ts`) が同じ
union を参照する。

| ID | label | 認証 | LOCAL? | OAuth? | actions |
|---|---|---|:---:|:---:|---|
| `home` | ホーム (1-click ランチャー) | none | ✅ | | (read-only — templates / teamradar / business の export action を裏で呼び出す UI) |
| `github` | GitHub | Bearer (PAT) | | | `create-issue` |
| `wordpress` | WordPress.com | Bearer | | | `create-post-draft` |
| `atlassian` | Atlassian | Basic + site URL (JSON blob) | | | `create-issue` |
| `notion` | Notion | Bearer | | | `create-page` |
| `drive` | Google Drive | OAuth PKCE / Bearer | | ✅ | `create-folder`, `export-sheet` |
| `calendar` | Google Calendar | OAuth PKCE / Bearer | | ✅ | `create-event` |
| `gmail` | Gmail | OAuth PKCE / Bearer | | ✅ | `create-draft` |
| `google-analytics` | グーグルアナリティクス (Google Analytics 4) | OAuth PKCE (`analytics.readonly`) / Bearer | | ✅ | `run-report` (読み取りだけ —— 選んだプロパティ・期間の訪問者数と流入元。プロパティの一覧は取得が読む) |
| `slack` | Slack | Bearer (user token) | | | `send-message` |
| `canva` | Canva | Bearer | | | `create-folder` |
| `skills` | Skills (local) | Bearer (Anthropic) | ✅ | | `run-skill` |
| `security` | Security | API keys JSON `{hibp, vt}` | ✅ | | `check-email-breach`, `scan-url` |
| `cloudflare` | Cloudflare | Bearer (API token) | | | `create-dns-record`, `purge-cache` |
| `emotions` | Emotions | Bearer (Anthropic) | ✅ | | `log-mood`, `analyze-text` |
| `ollama` | Ollama (local) | none | ✅ | | `chat` |
| `kpi` | KPI / BEP (local mock) | none | ✅ | | (read-only — Phase 6 で API 接続) |
| `hydroponics` | 水耕栽培 — 運転管理 (測定の判定 / 今日やること / 栽培ロットの日程) | none | ✅ | | (read-only — fetcher は「何を測るか」の台帳だけを返す。測定・ロット・設定は端末内の record store。組み立ては `src/shared/hydroponicsControl.ts` に 1 つ) |
| `food` | 食品の製造販売・飲食店 — レシピ原価 / 衛生管理の記録 / 許可・届出の期限 / 定款の事業目的の記載例 | none | ✅ | | (read-only — fetcher は許可・届出の候補と事業目的の記載例だけを返す。レシピ・衛生の記録・許可は端末内の record store。計算は `src/renderer/data/foodBusiness.ts`) |
| `daily-checks` | 毎日の点検 — 項目を自分で決める日ごとの点検の記録 / 毎月の振り返り | none | ✅ | | (read-only — fetcher は項目の例だけを返す。項目と記録は端末内の record store `daily-check-items` / `daily-check-logs`。読み取りは `src/renderer/data/dailyChecks.ts`) |
| `product-cost` | 品の原価と仕入れ — 品の原価・原価率・粗利 / 材料・部品・商品の仕入れの記録 (業種に依らない言葉) | none | ✅ | | (read-only — fetcher は原価に入れていない物の断りだけを返す。記録は端末内の record store `food-recipes` / `food-purchases` (食品の画面と同じ記録)。計算は `src/renderer/data/foodBusiness.ts`・面は `src/renderer/pages/FoodPage.tsx` の 2 つを描く) |
| `resume` | 履歴書 — 自分の履歴書を書いて A4 の紙に刷る (欄は外せて足せる / 学歴・職歴の表は 26 行 / 満年齢の計算 / 応募先ごとの控え) | none | ✅ | | (read-only — fetcher は様式の断り書きと写真の大きさだけを返す。履歴書は端末内の record store `resumes`。読み取りと紙の組み立ては `src/renderer/data/resume.ts`) |
| `projects` | プロジェクト管理 — 複数のプロジェクトのタスク・期限・担当・日程の表・予算・困りごと / 紙の報告書 | none | ✅ | | (read-only — fetcher はタスクのひな形だけを返す。記録は端末内の record store `projects` / `project-tasks` / `project-costs` / `project-issues`。計算は `src/renderer/data/projects.ts`) |
| `fund-plan` | 3 年の資金計画 — 年の額から 36 か月分の現金・足りなくなる月・消費税と法人の税金・「もし」の比べ / 紙の計画書 | none | ✅ | | (read-only — fetcher は「もし」の並びと前提の文だけを返す。計画は端末内の record store `fund-plan`) |
| `mentor` | 専属カウンセラー — メンバー 1 人に 1 人の相談役 (聞き取り / 週 1 のチェックイン / 関係の仲介 / 助言) | none | ✅ | | (read-only — fetcher は聞き取りの問いの台帳だけを返す。記録は端末内の record store `mentor-sessions`。判断は `src/shared/mentor.ts` に 1 つ。AI へ送るのは本人の記録と相談文だけで、画面が送る前に断る) |
| `grok` | Grok (xAI) — 接続状態の確認と直接の質問 (AI 提供者 Grok の窓) | none | ✅ | | (read-only — fetcher は提供者の台帳から導いた見本だけを返す。鍵と既定の提供者は `assistant` スロット (エージェント設定)・質問は `assistant/chat` の `provider: 'grok'`。画面は送る前に送り先を名乗る) |
| `watch` | 見張りアシスタント — 貼り付けたメール・スラック・予定の文から平日の要約と返信の下書きを、週ごとの数字 (エックス・広告・アナリティクス) から週次レポートを作る | none | ✅ | | (read-only — fetcher は見張る先と返信の方向の一覧だけを返す。貼り付けた文は画面の中にだけ在り、保存も送信もしない。週ごとの数字は record store の `watch-weekly`。読み取り・要約・下書きは `src/shared/watchAssistant.ts`、レポートは `src/renderer/data/watchWeekly.ts`) |
| `claims` | クレーム一次対応 — 届いたクレームの文から、強い言葉を伏せて事実 (いつ・何が・何を求めているか・番号) を取り出し、カスハラの疑いを判定し、一次回答の下書きと責任者への引き継ぎの文を作る。返金・補償・交換を約束する言葉は下書きに出さず、送る前の返信も同じ表で確かめる | none | ✅ | | (read-only — fetcher は窓口と判定の段の一覧だけを返す。貼り付けた文は画面の中にだけ在り、記録 (`claim-cases`) は原文を持たない。送信の口は無い) |
| `vrio` | VRIO 分析 — 従業員の評価 (階層のウェイト × 職種の観点・昇格の推奨ゲート・育成の一手) と、商品企画の GO / NO-GO 判定 | none | ✅ | | (read-only — fetcher は階層・職種・判定の id の台帳だけを返す。点数と Yes / No は画面の中にだけ在り、保存も送信もしない。算定・ゲート・判定の分岐は `src/shared/vrio.ts` に 1 つ) |
| `stocks` | Stocks (local mock) | Bearer (Anthropic, advisor のみ) | ✅ | | `register-ticker`, `unregister-ticker`, `backtest`, `compare-strategies`, `advise`, `export-dashboard`, `export-dashboard-md` (永続化済み、Phase 7 で broker 接続) |
| `business` | 事業ダッシュボード (10 categories) | none | ✅ | | `advise`, `export-dashboard`, `export-dashboard-md` (EC / dropship / OEM/ODM / blog / blog-affiliate / PPC-affiliate / video-production / video-upload / video-distribution / sns-ops, Phase 6 で 実 API 接続) |
| `funding` | 資金調達レーダー — 補助金/助成金/融資/公庫/給付金/CF を会計・株式連携で可視化 (レーダー/折れ線/円/棒) | none (local mock) | ✅ | | (read-only — 集計は src/shared/funding.ts の純粋関数。Phase 6 で会計/公庫 API 接続) |
| `freee` | freee 会計 — 取引から月次の営業キャッシュフローを取得 (資金調達レーダーに連携) | OAuth (read scope) | ✅ | | (read-only — deals を月次CFに正規化。書き込みなし) |
| `teamradar` | チームレーダー (1-5 評価 × 5 軸 × N 人) | none | ✅ | | `save-state`, `export-svg` (Canva ドラッグ&ドロップ可能な SVG 出力) |
| `talent` | 人材育成 (組織病の診断 / 登用判定 / 達成確率100%キープ / 育成ロードマップ) | none | ✅ | | `save-state`, `judge-leader` (判定は `src/shared/talent.ts` — main とブラウザ版が同じ関数を読む) |
| `templates` | Canva 連動テンプレートギャラリー (8 種) | none | ✅ | | `export-template` (プレゼン / 名刺 / SNS / チラシ / 証明書 / 請求書 / 履歴書、SVG 出力) |
| `library` | アプリ内ライブラリ (IndexedDB) | none | ✅ | | (read-only — ブラウザ版で全エクスポート結果を保管) |
| `settings` | 設定 (API キー管理 + Vault + **数値パラメータ**) | none | ✅ | | (read-only — Vault で全 token を AES-GCM-256 で暗号化。数値パラメータは `components/ParametersPanel.tsx` — 台帳 `src/shared/parameters.ts` の 146 件〔法定値 / 参考値 / しきい値 / 前提〕を機能ごとに並べ、上書きは `parameter-overrides` collection の **1 レコード**を書き換える〔`data/parameterOverrides.ts`〕。下の「数値パラメータ」節) |
| `real-estate` | 不動産投資 (snapshot + 物件の任意追加 = record store) | Bearer (将来 REIT/楽待) | ✅ | | (ローカル編集 — 保有物件の追加/削除 / 月次キャッシュフロー / 利回り / 入居率。数値入力は `data/inputGuards.ts` + `components/GuardedNumber.tsx` で検査し、読み取れない入力が黙って 0 になるのを防ぐ) |
| `mutual-funds` | 投資信託 (snapshot + 銘柄の任意追加 = record store) | Bearer (将来 SBI/楽天証券) | ✅ | | (ローカル編集 — 保有銘柄の追加/削除 / 評価額 / 基準価額 / 分配金。試算の数値入力は `data/inputGuards.ts` 経由に統一 — 従来 `Number('30,000')` が NaN→0 に落ちていた) |
| `quality` | 品質ダッシュボード (snapshot のみ) | none | ✅ | | (read-only — テスト件数 / Mutation スコア / 検証パイプライン / レビュー履歴) |
| `microsoft-365` | Microsoft 365 (Outlook/OneDrive/Teams、snapshot) | OAuth (将来) | | | (read-only — メール / ファイル / 会議) |
| `dropbox` | Dropbox | アクセストークン (Bearer) | | | (read-only — アカウント / 容量 / 最近のアイテム。トークンは App Console で作る自前アプリのもの・権限は読み取りだけ。書き込みは行わない) |
| `salesforce` | Salesforce CRM (snapshot) | Bearer (将来) | | | (read-only — 商談 / リード / パイプライン) |
| `charts` | 可視化 (折れ線 / 円 / レーダー) | none | ✅ | | (read-only — 座標計算は `data/charts.ts` の純関数、仮想データは `data/chartFixtures.ts`。外部ライブラリを入れず SVG を自前で組む〔ブラウザ版は CSP が厳しく外部ホストへ取りに行けない単一 HTML のため〕。図は壊れていても『それらしい図』が出るので、`data/chartSelfCheck.ts` の自己検査を画面にも出す — テストと同じ関数を呼ぶので画面とテストで判定がずれない) |
| `cursor` | Cursor (AI コードエディタのチーム管理) | Bearer (Cursor Admin API) | | | (read-only — メンバー / 日次利用状況 / 当月支出。書き込みは行わない〔席の増減・上限変更は課金に直結するため〕。取れるのはチーム全体の集計で個人の作業内容ではない。受入率が 100% を超える日は Cursor 側の集計が噛み合っていないので `overCounted` で印を付けてそのまま出す。金額は請求通貨の米ドルのまま — 為替を当てて円換算するといつのレートか画面から追えなくなる) |
| `discord` | Discord | ボットのトークン (`Authorization: Bot`) | | | (read-only — ボットが参加しているサーバーの一覧。メッセージは読まない) |
| `asana` | Asana タスク管理 — 自分の担当の未完了タスク (2026-11-18 から実データ) | Bearer (個人アクセストークン) | | | (read-only — 利用者とワークスペース / 未完了タスク 20 件まで。タスクの作成・完了などの書き込みは持たない) |
| `linear` | Linear (snapshot) | Bearer (将来) | | | (read-only — issue / cycle / project) |
| `sentry` | Sentry (snapshot) | Bearer (将来) | | | (read-only — errors / performance / releases) |
| `shopify` | Shopify EC (snapshot) | Bearer (将来) | | | (read-only — 注文 / 売上 / 商品) |
| `stripe` | Stripe 決済 — 残高と最近の入金 (2026-11-18 から実データ) | Bearer (読み取り専用の制限付きキー) | | | (read-only — 残高 / 最近の入金 10 件。返金・請求の作成などの書き込みは持たない) |
| `line` | LINE 公式アカウント — アカウントの情報と今月の配信数 (2026-11-18 から実データ) | Bearer (チャネルアクセストークン) | | | (read-only — アカウントの情報 / 配信の上限 / 今月の配信数。メッセージの送信・友だちの情報の照会は持たない) |
| `storage` | ストレージ最適化 (snapshot のみ) | none | ✅ | | (read-only — ディスク使用 / クリーンアップ推奨 / フラグメント率 / メモリ) |
| `tax-accountant` | 税理士連携 (snapshot のみ) | Bearer (将来) | | | (read-only — 連絡先 / 相談履歴 / 書類 / 月次顧問料・**書類スタジオで作る書類** (2026-09-04): 仕分け表の逆引き `docsForProfessional` — `src/renderer/data/businessTriage.ts` — がこの士業の独占 / 相談先の書式を並べ、書類スタジオへ intent 付きで遷移する。計算書類が関わる士業〔税理士・公認会計士〕は「経営サマリーの数値から計算書類を作る」、全士業に「経営サマリーを開く」「金融機関等提出用の書面を開く」。「やり取り中の書類」の各行に「書類スタジオで探す →」〔題名を書式検索に入れて開く〕) |
| `labor-consultant` | 社労士連携 (snapshot のみ) | Bearer (将来) | | | (read-only — 連絡先 / 社保手続 / 給与計算 / 顧問料・書類スタジオで作る書類 (`docsForProfessional` の逆引き・2026-09-04)) |
| `lawyer` | 弁護士連携 (snapshot のみ) | Bearer (将来) | | | (read-only — 連絡先 / 契約書レビュー / 紛争対応・書類スタジオで作る書類 (`docsForProfessional` の逆引き・2026-09-04)) |
| `judicial-scrivener` | 司法書士連携 (snapshot のみ) | Bearer (将来) | | | (read-only — 連絡先 / 商業登記 / 不動産登記・書類スタジオで作る書類 (`docsForProfessional` の逆引き・2026-09-04)) |
| `admin-scrivener` | 行政書士連携 (snapshot のみ) | Bearer (将来) | | | (read-only — 連絡先 / 許認可申請 / 補助金・書類スタジオで作る書類 (`docsForProfessional` の逆引き・2026-09-04)) |
| `sme-consultant` | 中小企業診断士連携 (snapshot のみ) | Bearer (将来) | | | (read-only — 連絡先 / 経営診断 / 事業計画・書類スタジオで作る書類 (`docsForProfessional` の逆引き・2026-09-04)) |
| `patent-attorney` | 弁理士連携 (snapshot のみ) | Bearer (将来) | | | (read-only — 連絡先 / 特許 / 商標 / 意匠出願・書類スタジオで作る書類 (`docsForProfessional` の逆引き・2026-09-04)) |
| `cpa` | 公認会計士連携 (snapshot のみ) | Bearer (将来) | | | (read-only — 連絡先 / 監査 / 内部統制 / 決算分析・書類スタジオで作る書類 (`docsForProfessional` の逆引き・2026-09-04)) |
| `base` | BASE ネットショップ (公式 OAuth API 実配線) | OAuth (`api.thebase.in`) | | ✅ | (read-only — 商品 / 価格 / 在庫 / 公開状態) |
| `netsea` | NETSEA B2B 卸 (snapshot のみ) | パートナー API (未公開) | ✅ | | (read-only) |
| `super-delivery` | スーパーデリバリー B2B 卸 (snapshot のみ) | 公開 API なし | ✅ | | (read-only) |
| `topseller` | TopSeller ドロップシッピング卸 (snapshot のみ) | CSV/契約 (公開 API なし) | ✅ | | (read-only) |
| `a8net` | A8.net アフィリエイト ASP (成果を端末内に記録・A8.net へはつながない) | 管理画面/CSV (公開 API なし) | ✅ | | (read-only) |
| `ai-blogkun` | AIブログくん 自動ブログ生成 (snapshot のみ) | 公開 API なし | ✅ | | (read-only) |
| `moneyforward` | マネーフォワード クラウド会計 (snapshot のみ) | OAuth (パートナー登録必須) | ✅ | | (read-only) |
| `amazon` | Amazon セラー SP-API (snapshot のみ) | LWA+IAM (要出品者登録) | ✅ | | (read-only — 注文/在庫/売上) |
| `amazon-associates` | Amazon アソシエイト (snapshot のみ) | PA-API (要承認) | ✅ | | (read-only — 成果レポート) |
| `sales` | 売上集計 — EC チャネル横断 (実データ・ローカル保存) | 認証不要 (record store) | ✅ | | (read/write — record store collection `sales-entries`) |
| `team` | チーム管理 — メンバー/権限 (実データ・ローカル保存) + 給与計算 (通勤手当の非課税限度・賞与の源泉徴収) | 認証不要 (record store) | ✅ | | (read/write — collection `team-members`; RBAC は `src/shared/team.ts`。給与計算は `src/shared/payroll.ts`、入力欄は `components/GuardedNumber.tsx` を通す〔以前は `Number(x) \|\| 0` で全角や「50万」を黙って 0 にし、「源泉徴収税額 ¥0」と出していた。距離は `NumKind` の `km`〕) |
| `youtube` | YouTube Data API v3 実連携 | API キー (`{apiKey,channelId}`) | | | (read-only — チャンネル統計 / 最近の動画) |
| `overview` | 経営サマリー — 売上/KPI/チーム/プラン横断集約 (実データ) + 45 項目の手入力上書き (`data/overviewOverrides.ts`) + 水耕栽培の試算 | 認証不要 (record store) | ✅ | | (read — `data/overview.ts` で純粋集約。水耕栽培は `src/shared/hydroponics.ts` — 栽培条件〔品目別の育苗/定植後日数・養液 EC/pH・1株重量・パネル穴数〕→ 生産量〔床面積×段数×有効率 → 株密度 → 年回転数 → 出荷株数〕→ 月次損益 の 3 段。**電力は歩留まり前の生産量で計算する** — 照明も空調もその株が売り物になるかと無関係に動くので、歩留まりが落ちると売上だけ減って電気代は減らない。電気代は販管費に入れる〔変動費に入れると限界利益が実態より大きく出て損益分岐点を低く見せる〕。入力は `data/hydroponicsSetup.ts` の利用者レコードのみで、参考値は入力欄の初期値としてだけ使う〔サンプルを経営数値に混ぜない〕)。**品目は固定の一覧ではない** — `src/shared/hydroponicCrops.ts` が追加 / 削除 / 参考値へ戻す を純粋関数で持ち、画面は一覧を `hydroponics-crops` collection に 1 レコードで保存する〔設定レコードとは別 — 品目を足すたびに設定の履歴が増えないように〕。守る不変条件は 3 つ: 一覧は空にならない〔最後の 1 件は消せず、壊れた保存は参考値の 5 品目へ戻る〕・id は機械が振る `custom-<n>`〔空き番号の最小〕・数値は**桁誤りを止める幅**で断る〔定植後日数 0 は 0 除算、pH 99〕— 値の正しさは見ない〔利用者の実測が最も正しい〕。断るときは投げずに理由コードと文言を返す (`CropListChange`)。設備・費用・実測値の入力欄は `components/GuardedNumber.tsx` を通す〔読み取り `readNumberOr0` と警告 `guardNumber` が同じ関数 — 以前は `Number()` で読めない値を黙って 0 にし、全角の「１００」で床面積 0 の試算が自信ありげに出ていた。0 を断るのは試算が意味を失う欄だけ〔床面積・段数・割合・単価〕、実測値は 0 = 未測定 が仕様なので通す。単位語を正しく言うため `NumKind` に `days` / `energy` / `mgPer100g` を足した〕。「最新の 1 件を採用する」collection は `data/latestRecord.ts` が createdAt で選ぶ — `RecordStore.list` は**新しい順**なので `records[records.length - 1]` は**最古**であり、経営サマリーの水耕栽培・貸借対照表・ハイライトしきい値と KPI ページの BS の 4 か所がそれを「最新」と読んでいた〔2 回目の保存から画面が動かなかった。2026-09-02 に品目一覧を同じ書き方で足そうとして発見〕。**低カリウム栽培**〔腎臓病の方向け〕は同モジュールの第 4 節 — 収穫前 7〜10 日に培養液の硝酸カリウムを同濃度の硝酸ナトリウムへ置換し、カリウムを抜いた分をナトリウムで補って浸透圧と EC を保つ〔ALIC 野菜情報〕。**成分は実測値でしか受け取らない** — `assessLowPotassium` は実測カリウムが正の有限値のときだけ `measured: true` を返し、0 や未測定を「カリウムが無い」と読み替えない。`servingGramsWithinLimit` は CKD 病期別の 1 日上限〔G3b 2,000mg / G4〜G5 1,500mg・日本腎臓学会〕から食べられる g 数を出すが、制限のない病期と未測定では null を返す〔上限が無いことを数字で塗り潰さない〕。**金融機関等提出用の書面** (2026-09-04) — 「金融機関等提出用の書式で表示」で経営サマリーの各項目を決算書と同じ読み方に揃えて A4 縦の紙にする。`src/shared/bankFormat.ts` が書式の純粋関数〔千円 / 円 / 百万円・単位未満切捨て / 四捨五入・負数は △ / ▲ / -・比率は小数第 1 位・和暦 / 西暦・算定不能は「―」〕、`src/renderer/data/bankSubmission.ts` が経営サマリーの値を「項目 / 数値 / 算式・備考」の表へ組む〔**計算はしない** — `src/renderer/data/overview.ts` / `src/shared/managementScorecard.ts` / `src/renderer/data/cashflowDebtService.ts` の値をそのまま書式に通すので画面と書面で数字が食い違わない。出せない値は「―」で**行を残す** — 項目ごと消えると未入力か未算定かが読めない〕。ただし**印刷した行同士の式は、印刷した数字で成り立たせる** — 「純資産」は円から丸めるのではなく**表示単位へ丸めた総資産 − 負債合計**で出す〔各行を円から別々に丸めていた 2026-09-06 まで、貸借対照表の値を 40 通り振ると **21 通り**で「純資産 = 総資産 − 負債合計」が印刷した数字ではずれた。式を備考に書いておきながら数字が合わない書面は金融機関に出せない。`src/shared/bankFormat.ts` の `formatScaled` が表示単位の整数を書式化する口で、`formatAmount` は「円 → 丸め → formatScaled」で通る。現金化サイクル (CCC) は `src/renderer/data/workingCapital.ts` が回転日数を先に小数 1 桁へ丸め、その**丸めた値の和**で作るので元から合っている (実測 3,000 通りで食い違い 0)〕、`src/renderer/components/BankSubmissionSheet.tsx` が紙と操作〔書式の選択・提出者情報・印刷〕。印刷は `src/renderer/data/printDocument.ts` — `body.ds-printing` で UI を隠す入口を書類スタジオと共有する。書式と提出者情報〔商号・代表者・所在地・決算期〕は `bank-submission-settings` collection に 1 レコードで保存し最新を採用〔`latestRecord`〕。壊れた保存は既定の書式と空の提出者情報へ倒れ、書面は必ず出る。**書類スタジオ・士業との連携** (2026-09-04) — 先頭の「書類スタジオで計算書類を作る」は `src/renderer/navigate.ts` の intent〔`doc: kessan` + `action: import-overview`〕付きで書類スタジオへ遷移し、取り込みパネルを開く。「税理士に相談」「公認会計士に相談」は士業のページへ。士業のページから `action: bank-sheet` で来ると mount 直後に提出用の書面を開く。**経営スコアカードの入力の組み替えは `src/renderer/data/overviewScorecard.ts`** (2026-09-07 に画面から出した) —— `mutate` に `.tsx` は 1 件も無いので、画面の中に書いた算術と条件は変異検査の対象外になる。実際 1 件ずれていた: 総資産回転率を `revenue > 0` で切っており、**分母は総資産なので売上 0 でも 0 倍と定まる**のに 「算定不能」として軸を落としていた。`buildManagementScorecard` は `undefined` の軸を採点対象から外すので、貸借対照表が在って売上 0 の会社は効率性の総資産回転率を**採点されず**、**売上が 0 → 1 円に増えると効率性の点数が下がる** (0 点の軸が現れるため)。「効率性が低水準」の警告も出なかった。同じ画面の財務指標 (`dupontAssetTurnover`) は総資産 0 のときだけ算定不能としており、**2 つの実装が「算定不能」の定義で食い違っていた**。算術は `src/renderer/data/financialRatios.ts` の `assetTurnoverRatio` の 1 か所に寄せ (デュポン分解もこれを呼ぶ)、算定不能は「貸借対照表なし / 総資産 0」だけにした。分母が売上の 3 指標 (営業利益率・粗利率・限界利益率) は 0 除算で本当に定まらないので、売上 0 で落とすのが正しい —— **「売上 0 なら全部落とす」ではなく、分母が何かで決まる。** 変異検査 100% (24)・`null → undefined` の畳み込み 2 か所も検査で留めた (`null` が漏れると `band()` が NaN を返す)。**同じ軸に 2 つ目の欠陥があった** (2026-09-07) —— 総資産回転率は**流れ ÷ 溜まり**なので分子を年に揃えないと比率の意味が定まらないのに、分子が `overview.kpi.revenue` (= 入力済みの全期の合計) だった。実測 (月商 100 万・総資産 500 万・毎月同じ実績): 1 か月 0.2 倍/効率性 7 → 3 か月 0.6 倍/20 → 6 か月 1.2 倍/65 → 12 か月 2.4 倍/88 で、**同じ経営で効率性が 7 → 88**・総合の格付けも good → excellent へ動いた (軸の帯 0→1.5 倍は年商前提)。年換算は `computeRevenueLandingForecast` の `runRateForecast` (実績 ÷ 経過月 × 12・最新年) が既に持っており、上の実測ではどの月数でも 1,200 万 —— **正しい数字が同じ `overview` の中に在るのに、回転率だけが素の合計を見ていた**。分子をこれに替え、年換算の基礎が無ければ算定不能とする (素の合計へ倒すと同じ欠陥が黙って戻る)。算定不能の 3 条件は `turnoverAxis` が 1 か所で持つ。なお ROA / ROE は同じ形に見えて健全 —— 分子の当期純利益を**貸借対照表のレコード自身**から取るので両辺の期が揃う。**流れ ÷ 溜まりの比率は、両辺の期を揃えてから作る** **刷った算式が刷った数字を出さない行が、もう 1 つ在った —— 安全余裕率** (2026-09-07) —— `src/renderer/data/kpiActuals.ts` / `src/main/clients/kpi.ts` は安全余裕率を `Math.max(0, 100 - bepRatio)` で**下から止めて**いた。分母は売上なので損益分岐点を下回れば真値は負になるのに、**0.0% と表示していた**。実測 (売上 1,000・変動費 400): 損益分岐点ちょうど → 比率 100%・表示 0.0%、固定費 900 → 比率 150%・表示 **0.0%** (真値 −50%・営業利益 −300)、固定費 1,800 → 比率 300%・表示 **0.0%** (真値 −200%・営業利益 −1,200)、限界利益 ≤ 0 → 比率 ∞・表示 **0.0%** (算定不能)。`KpiPage` は「損益分岐点 (BEP) / 比率 150.0%」の札の**隣**に「安全余裕率 0.0%」を出すので、**同じ画面の 2 つの数字が両立しない** (100 − 150 ≠ 0)。金融機関等提出用の書面はさらに算式 「(売上高 − 損益分岐点売上高) ÷ 売上高」を数字の隣に刷るので、パス 81 の「純資産」と同じ形の欠陥が 2 行目に在った —— しかも `src/renderer/data/__tests__/bankSubmissionText.test.ts` の**全文の見本自身**が 「損益分岐点売上高 15,953 / 安全余裕率 0.0%」と刷っており、誰も気付いていなかった。直し方: 負の値をそのまま返し、**損益分岐点が存在しない (限界利益 ≤ 0) ときだけ `null` = 算定不能**とする。0 に倒すと「損益分岐点上に居る」という最も安全な読みで最悪の会社を見せることになる (パス 28 と同じ形)。`safetyMargin: number | null` にしたので型検査が消費側 8 か所を列挙した —— 画面 2 つは「―」、書面は既存の空欄 (`kp`)、スコアカードは `?? undefined` で軸を落とす、経営ハイライトは **所見そのものを分けた** (負 → critical「売上高が損益分岐点売上高を下回っています」/ 算定不能 → critical「限界利益が 0 以下で…損益分岐点が存在しません」/ 0〜10 → 従来の warning)。直す前は損益分岐点を 200% 割っている会社にも「**売上減少に弱い**状態です」(warning) と出ていた —— 弱いのではなく既に割っている。**下から止めた数字は、最悪の場合を最良の顔で見せる。** **書面は、宣言した決算期と合算した期間の関係を述べる** (2026-09-07) —— ヘッダは 決算期 (提出者情報で**利用者が打つ**) と 対象期間 (KPI 実績の期から機械が出す) を並べて刷り、§1 は「対象期間の累計」を刷るが、両者を突き合わせる物が無く `OverviewPage` は `kpiRecords` の**全期**を渡していた。実測 (決算期 2026-03・KPI 実績 2025-01〜2026-08 の 20 か月): 対象期間 令和7年1月〜令和8年8月・§1 売上高 **20,000 千円**・断り書き **無し** —— 事業年度 (2025-04〜2026-03) は 12,000 千円なので**決算期の名前の下に 67% 過大な金額**が並んでいた。**道具も規則も既に在った** —— `src/renderer/data/kessanImport.ts` の `fiscalYearWindow` は決算期から事業年度の 12 か月を出し、計算書類の取り込みと `src/renderer/data/docImports.ts` の差込は**これで切り出し、切り出せないときは注記する**。つまり**注記が在るのは金融機関へ出さない方だけ**で、同じ資料から作る 2 つの書面が食い違っていた。**切り出さずに述べる** —— 期中の試算表 (決算期は来年 3 月・対象期間は 4〜8 月) は正当な使い方なので事業年度で切り落とすとそれが壊れる。金額は動かさず `periodScopeNote(fiscalYearEnd, periods, format)` が §1 の断り書きで関係を述べる (ちょうど 12 か月 → 無言 / 事業年度の中 → 「期中です。通年の金額ではありません」/ 外へはみ出す → 「12 か月とは一致しません」/ 決算期未設定 → 入れ方を案内)。**月数も数える** —— 最初と最後の月だけで判定すると事業年度の端の 2 か月で「ちょうど 1 年」に読めた。`fiscalYearWindow` は**写さずに読む** (kessanImport からこちらへの辺は `import type` だけなので実行時の循環にならない)。なお `src/renderer/data/__tests__/bankSubmissionText.test.ts` の見本自身が決算期 2026-03 の下に「2026-04 の 1 か月」を無言で刷っており、**基準文書が無言の食い違いを固定していた** (安全余裕率と同じ形で 2 例目)。 **貸借対照表の基準日がどの計算にも入っていなかった** (2026-09-07) —— `asOf` は保存・表示・印刷はされていたが `src/renderer/data/overview.ts` が一度も読んでいなかった。実測 (KPI を 2026-01〜2026-08 に固定し基準日だけ振る): 2026-08-31 / 2024-03-31 / **2019-03-31** のどれでも総資産回転率 80 点・CCC 34.3 日・自己資本比率 50%・総合 76 (good)・基準日に触れる所見 0 件 —— **7 年古い貸借対照表が当月のものと 1 バイトも変わらない出力になる**。効くのは**溜まり ÷ 流れ**の指標 3 つ (総資産回転率 = 総資産 ÷ 年換算売上 / CCC の DSO・DIO = 売掛金・棚卸資産 ÷ 売上・売上原価 / 資金ランウェイ = 現預金 ÷ 月次の純流出) —— 両辺が別の期に属していれば出てくる数字はどの期のものでもない。これはこの表の上の規則「流れ ÷ 溜まりの比率は、両辺の期を揃えてから作る」の**未履行分**で、パス 28 は分子の長さ (年換算) を揃えたが**日付**は揃えていなかった (ROA / ROE は当期純利益を貸借対照表のレコード自身から取るので免れている)。**測って述べる。数字は捨てない** —— `src/shared/balanceSheetFreshness.ts` (新設・純粋) が隔たりを測り、`buildBusinessOverview` が `overview.balanceSheetFreshness` を 1 か所で作る (実績の最新期は `isValidPeriod` を読み**期の綴りを写さない**)。`src/renderer/data/managementHighlights.ts` は 財政状態 に warning を出し**どの比率が別の期を見ているかまで言う**、書面は §4 と §5 に断り書きを出す。しきい値は計算に使う前提なので `src/shared/parameters.ts` の台帳へ (`overview.balanceSheetStaleAfterMonths`・既定 12 か月 = 1 事業年度)。`shared` に置いたのは台帳が既定値を写さずに参照するため (`shared` は `shared` しか import できない)。**測れないときに「新しい」と言わない** —— 基準日か実績が読めなければ `monthsBehind` は `null` で所見も断り書きも出さない。なお**隔たりが大きいとき混ざる 3 軸をスコアカードから落とすかどうかは変えていない** (格付けが動く仕様の選択・`docs/REMAINING_WORK.md`)。 **空欄のまま保存した貸借対照表が「最良の運転資金」を報告していた** (2026-09-07) —— `src/renderer/data/balanceSheet.ts` の `parseBalanceSheet` は内数の任意欄を `const opt = (v) => (v == null ? 0 : v)` で 0 に潰し、`normalizeBalanceSheet` も `inventory` / `accountsReceivable` / `accountsPayable` を 0 に倒していた。`KpiPage` の入力欄の既定は `''` なので**空欄で保存するのが既定の道**である。実測 (KPI 2026-06〜08・月商 400 万・原価 200 万): 4 欄を空欄で保存 / 欄そのものが無い古い控え / 本当に 0 の現金商売 の**3 通りがすべて同じ答え** —— DSO 0 日・DIO 0 日・DPO 0 日・**CCC 0 日**・運転資本 0 円 (埋めた控えは 60.8 / 60.8 / 68.4 / 53.2 日・187.5 万)。CCC 0 日は「即日回収・即日支払で資金が 1 日も寝ていない」最良の状態で、`managementHighlights` は good「仕入の支払より先に回収できています」を出し、スコアカードの効率性にも満点近くで加点され、**金融機関等へ出す書面の §5 にも印刷**されていた。当座比率も同じ形で緩む —— 棚卸資産 0 なら当座比率 = 流動比率 になり、**より厳しいはずの指標が緩い側の数字を名乗る** (流動性段階も `strong` に寄る)。**0 を算定不能にしてはいけない** —— 現金商売の DSO 0 日は正しく有用な数字である。区別するのは値ではなく**欄が埋まっているか**なので、直し方は入力と読み取りの境界で `undefined` を保つこと: 型は復元の形 (`data/collectionShapes.ts` は元から 5 欄すべて任意) へ合わせ、`optNonNeg` が `''` と空白だけの入力も未入力として通し (`Number('')===0` に任せない)、内数の上限照合 (`atMost`) は未入力を飛ばす。読む側はそれぞれ算定不能を選ぶ —— `computeCashConversionCycle` は欄ごとに `null` を返し (以前ここに在った「DIO と DPO は同じ `cogs` なので常に同時に null」という前提の Stryker pragma は**溜まりの有無が欄ごとになった時点で成り立たない**ので外した)、`quickRatioPct` は棚卸資産が未入力なら `null`、`classifyLiquidityStage` は `strong` を主張しないが **`tight` は落とさない** (都合の悪い判定は棚卸資産に依らず判る)。**そして「なぜ出せないか」を欄の名前で述べる** —— `CashConversionCycle.missingStocks` が未入力の欄名を持ち、経営サマリーの運転資金の節・経営ハイライトの warning・書面 §5 の但し書きが同じ一覧を出す (「—」だけを出すと利用者は「自社に運転資金の負担が無い」と読む)。計算書類の取り込み (`data/kessanImport.ts`) だけは**貸借を合わせないと書類が出せない**ので 0 で積むが、既に在った現預金の作法に倣い4 欄それぞれを注記に残す (「貸借対照表に売上債権が無いので売掛金は 0 とした。」)。**未入力を都合の良い値へ畳むと、最も助けが要る利用者に最も良い顔を見せる。** |
| `coconala` | ココナラ スキルマーケット (snapshot のみ) | 公開 API なし | ✅ | | (read-only — 出品/受注/評価) |
| `tiktok` | TikTok — SNS / 動画運用サマリー (snapshot のみ) | 公開 API なし (将来 OAuth) | ✅ | | (read-only — 投稿/広告/フォロワー) |
| `tax` | 税務試算 — 所得税/住民税/消費税/手取りの概算 + 節税案内 + 公式ツール導線 | 認証不要 (ローカル計算) | ✅ | | (read-only — 納付/申告は公式ツールで手動。42 の数値入力を `data/inputGuards.ts` の `guardAll` でまとめて検査し、読み取れない欄を `GuardSummary` で試算値の手前に表示。⑩-3 本則課税の仕入控除税額は `src/shared/taxConsumptionBusiness.ts` — `calcStandardTax` は課税仕入れの税額を**全額控除できる**前提の式で、成り立つのは課税売上割合 95% 以上かつ課税売上高 5億円以下のときだけ。住宅家賃・利子等の非課税売上があると按分が要り、按分せずに全額を引くと**納付が過少に出る**。`taxableSalesRatio`〔免税売上は分子・分母の両方に入る〕・`canDeductFully`・`itemizedInputCredit`〔個別対応方式 = 課税売上対応分 + 共通対応分 × 割合〕・`proportionalInputCredit`〔一括比例配分方式 = 仕入税額 × 割合・2 年継続適用〕・`calcStandardTaxDetailed`・`compareInputCreditMethods`〔控除が多い方が有利・同額なら縛りの無い個別対応〕。⑩-2 消費税の納付/還付スケジュールは `src/shared/taxConsumptionSchedule.ts` — 税率 0〜50% の掃引・国税/地方の区分と端数処理・中間申告の回数と期限・確定申告額と還付の入金目安。⑫ 貿易の税は `src/shared/tradeTax.ts` — 輸入は CIF 1,000円未満切捨て→関税100円未満切捨て→消費税の課税標準に関税を含める法定順序、少額免税〔1万円以下・革製品等の除外・2028年4月廃止予定〕と個人使用60%特例、輸出は日本に輸出関税なし〔消費税法7条の免税〕＋仕向国の関税と付加価値税〔CIF/FOB 基準の切替・DDP/DAP の負担者〕) |
| `connectors` | コネクター/自動化 — 無料(認証不要)ローカル連携カタログ + プラグインの一覧・ドライラン | 認証不要 (純ロジック) | ✅ | | (read-only — `shared/connectors/*` を描画。実送信はアダプタ層) |
| `linux` | Linux システムモニター — OS/カーネル/CPU/メモリ/ロード/稼働時間 | none | ✅ | | (read-only — Electron main の `os` から実値。シェル実行なし) |
| `compliance` | コンプライアンス — 法務/税務/労務の確証済み制度知識 (出典付き) | none | ✅ | | (read-only — 実データは renderer の complianceKnowledge。確証規律で集計) |
| `obsidian` | Obsidian — ローカル知識ベース (Vault) を GitHub 連携・暗号化し業務効率化を可視化 | none | ✅ | | (read-only — 実データは renderer の SNAPSHOT.obsidian。実 Vault は fs で読む Phase 6) |
| `docker` | Docker — コンテナ/イメージ・脆弱性スキャン・GHCR 連携で開発基盤を可視化 | none | ✅ | | (read-only — 実データは renderer の SNAPSHOT.docker。実 Engine は socket で読む Phase 6) |
| `assistant` | AI アシスタント — マルチエージェント AI ハブ。Claude / ChatGPT / Gemini / Ollama / OpenAI 互換 API を `src/shared/ai/providers.ts` のプロバイダレジストリで呼び分け | JSON マルチプロバイダ資格情報 (`src/shared/ai/credentials.ts`。生キーは Anthropic 後方互換) | ✅ | | `chat` + `providers` (RAG 文脈は renderer の `data/assistantContext.ts` で構築 — IDF 重み + 膠着語降格 + フレーズボーナス + 近似タイトル代表化。表/成果物は `data/assistantMarkdown.ts` で描画。未設定時は `data/chatbot.ts` の決定論エンジンへフォールバックし、解釈不能時のみ確証済みナレッジ直答 `buildOfflineKnowledgeAnswer` を先に試す。**「🏆 ベスト3」(2026-09-26) は新しい action を作らない** —— `data/bestAnswers.ts` が同じ `chat` を**観点 5 つ**で呼び (設定済みの AI へ順繰りに割り振る・AI の数を掛けない)、士業の業務地図 (`data/professionalMap.ts`) と確証済みナレッジ (`assistantContext.retrieveContext`) を観点ごとの system へ注入し、回答を renderer の**決定論の採点** (根拠 30・網羅 25・形 15・安全 15・合意 15。注入していない項目を参照に挙げると減点・独占業務の士業を名指さないと安全 0 点) で並べて上位 3 件を返す。仕事はモジュールに 1 つだけ持つ (`data/bestAnswersJob.ts` —— 画面を離れても走り続け、保存しない・同時に 1 つ・取り消すと結果を採らない)) |
| `village` | AIの村 — AI オーケストレーション組織 143 体をどうぶつの森風の全画面シーンに村人として可視化。タスク実行を常時アニメーションで表示し、画面に話しかけて対話 (音声) | none | ✅ | | (read-only — `orchestration/registry.json` から `data/villageData` が純導出。ルーティングは `data/chatOrg.routeTopicScored`、返答は `data/chatbot.replyTo`＋AI 設定時は `assistant/chat`。音声は `voice/speechAdapter`＋`voice/ttsAdapter`) |
| `docstudio` | 書類スタジオ — 経営書類 52 書式 (契約9/経理8/人事10/組織7/規程4/社内5/通知4/事業計画5)＋電子定款 (株式/合同)＋就業規則 (10章47条)＋計算書類4点 (PL/BS/株主資本等変動計算書/個別注記表。**書類一覧でそれぞれ独立した書類**＋「4点まとめて」、値は1つ)＋決算公告 を入力→交付前チェック→事業仕分け→印刷/PDF。検証済みコンプラ知識を注記に反映 | none | ✅ | | `list-collections` (read-only — テンプレートは renderer の `data/docStudioData.ts` 単一ソース。交付前チェックは `data/docStudioChecks.ts` の純関数 `checkDoc`〔fatal/warn/info〕。適格請求書/仕入明細書の明細は `src/shared/invoiceTax.ts` — 品目ごとに税率区分（標準/軽減/任意A・B 0〜50%/免税/非課税/不課税）を割り当てて自動仕分けし、**端数処理は区分ごとに1回**〔消費税法57条の4〕。**税率は台帳から来る** (2026-09-07) —— `GroupOptions` が `standardRate` / `reducedRate` を受け、画面が `useParameters()` の `tax.consumptionStandardRate` / `tax.consumptionReducedRate` を渡す。以前は受け口が無く、法定値 (`kind: 'law'`・法改正の日に変えるための欄) を上書きしても**相手に渡す書面だけが 10% のまま**だった〔上書きに従うのは税ページだけ〕。見積書・発注書・注文請書・納品書の明細表も同じ計算器を通す —— 以前は画面の中に `Math.floor(subtotal * 0.1)` と「消費税（10%）」の直書きを持ち、端数処理も税率も請求書と別で、**同じ取引の見積書と請求書で税額が食い違いうる**形だった〔ただしこの 4 書式には品目ごとの税率区分の欄が無いので全行を標準税率として扱う。軽減税率の品目を見積れないことは残る — `docs/REMAINING_WORK.md`〕。`TAX_KINDS` の既定率は `src/shared/taxCalc.ts` の定数を参照する〔写さない — 同じ法定値が 3 か所に在った〕。計算書類は `data/statementAccounts.ts`（標準科目 56 件の残高から段階利益・貸借対照表・決算公告の要旨を積み上げ、貸借差額と当期純利益→繰越利益剰余金の連結を検算）と `data/statementEquity.ts`（株主資本等変動計算書と個別注記表。期首残高は入力させず期末から逆算するので二表がずれない。会社法445条2項・3項の資本準備金上限、同4項の準備金積立不足を検算）の 2 本。資金繰り表は `data/cashPlan.ts` — 前月繰越を入力させず連鎖させ、資金ショート月を名指し。「自社でやるか士業に頼むか」は `data/businessTriage.ts` の 56 件。入力は localStorage 保存・印刷は `src/renderer/data/printDocument.ts`〔`body.ds-printing`〕。**経営サマリーからの取り込み** (2026-09-04) — 計算書類のタブに「経営サマリーから取り込む」パネル。`src/renderer/data/kessanImport.ts` が KPI 実績・貸借対照表・提出者情報を 56 科目の入力欄へ写す〔事業年度は提出者情報の決算期で 12 か月を切り出し、無ければ全期間を合算して注記。内訳の無い額は「その他」の科目に置いて理由を注記し〔売上原価 → 当期商品仕入高、人件費以外の販管費 → 雑費、固定資産 → その他の固定資産、有利子負債は固定負債に収まる分を長期借入金〕、資本金・役員報酬など出所の無い科目は触らない。唯一の逆算は繰越利益剰余金 (期首) で、資産合計 − 負債 − 資本金等 − 当期純利益 + 配当 + 積立 を置いて貸借を合わせる。法人税等は KPI の営業利益と貸借対照表の当期純利益の差が正のときだけ〕。取り込む前に「入力欄 / 値 / 出所」と注記・取り込めない物を全部見せ、押すまで localStorage には書かない。**他の画面からの遷移の指示** は `src/renderer/navigate.ts` の intent〔`doc` / `action`〕を mount 時に 1 度だけ受け取る〔書式 id・`kessan`・`teikan-kk` / `teikan-gk`・`shugyo` を開く、`import-overview` で計算書類のタブへ〕。事業仕分けパネルの各士業名は、その士業のページへのボタンになった。**資金繰り表・事業計画書にも同じパネル** (2026-09-04, `src/renderer/data/docImports.ts`): 資金繰り表は会計連携 (freee) の直近 12 か月の収入を売上入金・支出をその他経費に置き、貸借対照表の現預金を期首残高に〔借入の行は出所が無いので触らない〕。事業計画書は会社名・代表者・作成日と、直近の事業年度の実績を 1 年目の売上高・経常利益に置く〔2・3 年目は数字を作らない〕。指示の `query` は経営書類のタブで書式検索に入る〔士業のページの「やり取り中の書類」から〕。**計算書類 4 点は書類一覧の独立したエントリ** (2026-09-06・依頼「4点をそれぞれ別々の書類に分けて表示される仕様にして」) — それまでは一覧に「計算書類（4点）」の 1 つだけが在り 4 点は開いた先のタブだったので、**一覧を見た限りでは 1 つにまとめられて見えていた**。会社法435条2項の 4 点はそれぞれ別の書類なので一覧もそう並べる〔並び順は `KESSAN_SHEETS` から導き、順序を 2 か所に書かない。「まとめて」は決算公告の要旨つきで 1 枚に出す従来の出力として最後に残す〕。押した書類がそのまま開く〔札の通りに動かす〕ので、**書類の群れも `collection` として保存する** — `kessanSheet` だけを保存していると開き直しに戻れず、`data/docstudioStore.ts` 自身が書いている「開き直しても同じ書面から続けられる」が嘘になる〔保存値は `isDocstudioCollection` で読むたびに検査。会社法形態 `teikanType` は保存対象外で、その範囲は `docs/REMAINING_WORK.md` に記録〕。書類の中に在った重複するタブ行は削除し、残したのは「いま見ている書面の説明」だけ〔同じ状態を動かすボタンを 2 か所に置かない〕) |

- **LOCAL** = `LOCAL_SERVICES` set (`src/main/clients/index.ts:201-272`)。トークン未設定でも snapshot OK。
- **OAuth** = `OAUTH_CONFIGS` 登録あり (`src/main/oauth.ts:103-255`)。各プロバイダの `*_OAUTH_CLIENT_ID` 環境変数で有効化。Notion / Canva / WordPress.com / Atlassian は**機密クライアント**なので `*_OAUTH_CLIENT_SECRET` も必須 (未設定なら `isOAuthSupported()` が false を返し、押しても 401 にしかならない ボタンを出さない)。Slack だけは PKCE 対応の公開クライアントで secret 不要。

### 3.2 Action payload スキーマ (54 actions —— `ACTIONS` に登録された全部。`verify:arch` が漏れを落とす)

| Service | Action | Payload | 検証 / clamp | 出典 |
|---|---|---|---|---|
| github | `create-issue` | `{ owner, repo, title, body?, labels? }` | **共有台帳 `GITHUB_ISSUE_FIELDS` + `GITHUB_LABELS`** を共有の `checkIssue` が読む (型・長さ・件数を reject) + URL (`githubIssuesPath`・動的部分は `encodeURIComponent`)・要求 (`githubIssueInit`)・応答の読み (`parseCreatedIssue`) も共有 —— 両ビルドが同じ関数を通る (2026-09-18 のオントロジーの組み直し)。宣言は main の CreateIssuePayload | `src/shared/api/github.ts:164-254` |
| wordpress | `create-post-draft` | `{ siteId, title, content?, status? }` | **共有台帳 `WORDPRESS_POST_FIELDS`** を共有の `checkPost` が読む (型・長さ。`status` は台帳の一覧 (draft / publish / pending / private) 以外を reject —— publish も指定できるので画面の断りは「下書き**または**公開」) + URL (`wordpressPostsPath`・siteId は `encodeURIComponent`)・要求 (`wordpressPostInit`)・応答の読み (`parseCreatedPost`) も共有 —— 両ビルドが同じ関数を通る (2026-09-18)。宣言は main の CreatePostDraftPayload | `src/shared/api/wordpress.ts:110-174` |
| atlassian | `create-issue` | `{ projectKey, summary, description?, issueType? }` | **共有台帳 `ATLASSIAN_ISSUE_FIELDS`** を共有の `checkJiraIssue` が読む (型・長さ。issueType は空なら Task) + ADF・Basic 認証 (`basicAuthorization` —— UTF-8 を通す)・要求 (`jiraIssueInit`)・応答の読み (`parseCreatedJiraIssue`) も共有 —— 両ビルドが同じ関数を通る (2026-09-19)。site URL の https only + *.atlassian.net allowlist は呼び手の parseAtlassianToken (main / ブラウザ版。断りの運び方が違うので残す —— パス 284)。宣言は main の CreateJiraIssuePayload | `src/shared/api/atlassian.ts:126-218` |
| notion | `create-page` | `{ parentPageId, title, body? }` | **共有台帳 `NOTION_PAGE_FIELDS`** を共有の `checkPage` が読む (型・長さ。それ以上の形式検証なし — API 4xx で対処) + 要求 (`notionPageInit`)・応答の読み (`parseCreatedPage`) も共有 —— 両ビルドが同じ関数を通る (2026-09-18)。宣言は main の CreatePagePayload | `src/shared/api/notion.ts:90-150` |
| drive | `create-folder` | `{ name, parentId? }` | **共有台帳 `DRIVE_FOLDER_FIELDS`** を共有の `checkDriveFolder` が読む (型・長さ。それ以上は Google API 側で検証) + 要求 (`driveFolderInit`)・応答の読み (`parseCreatedDriveFolder` —— `webViewLink` が無ければフォルダの URL を組む) も共有 (2026-09-18)。宣言は main の CreateFolderPayload | `src/shared/api/google.ts:213-310` |
| drive | `export-sheet` | `{ title, columns, rows }` (売上集計の画面が読める売上の記録を表にして渡す) | **共有台帳 `DRIVE_SHEET_FIELDS` (表題) + `checkSheetTable` (列 8・行 500・文字列のセル 1,500・1 セル 256 字・見出し 50 字の天井。セルは文字列・有限の数・null だけ)** を共有の `checkSheetExport` が読む + 要求 (`sheetExportInit` —— セルは `stringValue` / `numberValue` だけで `formulaValue` を組まない = 数式インジェクションを書けない)・応答の読み (`parseCreatedSheet` —— `spreadsheetUrl` は外へ開く関門で正規化してから docs.google.com の https に限る) も共有 (2026-11-22)。宣言は main の ExportSheetPayload | `src/shared/api/google.ts:313-417` |
| google-analytics | `run-report` | `{ propertyId, days }` | **読み取りだけ**。共有の `checkGaReportRequest` が読む (プロパティ ID は数字だけ 1〜15 桁・`properties/` の接頭辞は外す・道へは `encodeURIComponent` も通す / 期間は 7・28・90 のどれか)。照会の本文 (`gaDailyUsersRequestInit` / `gaChannelsRequestInit`)・応答の読み (`buildGaReport` —— 読めない数は null で「不明」、期間の訪問者数は `totals` だけ) も共有 —— 両ビルドが同じ関数を通る (2026-11-22)。宣言は main の RunReportPayload | `src/shared/api/googleAnalytics.ts` |
| calendar | `create-event` | `{ summary, start, end, description?, location?, timeZone? }` | **共有台帳 `CALENDAR_EVENT_FIELDS`** を共有の `checkCalendarEvent` が読む (型・長さ。RFC3339 は API 側。timeZone の既定は端末の物 = 共有の `defaultTimeZone` 1 つ) + 要求 (`calendarEventInit`)・応答の読み (`parseCreatedEvent`) も共有 (2026-09-18)。宣言は main の CreateEventPayload | `src/shared/api/google.ts:419-508` |
| gmail | `create-draft` | `{ to, subject, body? }` | **共有台帳 `GMAIL_DRAFT_FIELDS`** を共有の `checkGmailDraft` が読む (型・長さ・`to` の CR/LF を 1 行の欄として reject) + RFC 2822 の組み立て (`buildRfc2822` —— 二重の備えの isSafeHeaderValue はその中)・base64url・要求 (`gmailDraftInit`)・応答の読み (`parseCreatedDraft` —— `message.id` が無ければ断る) も共有 —— 両ビルドと shopify の `sync-to-gmail` が同じ関数を通る (2026-09-19)。宣言は main の CreateDraftPayload | `src/shared/api/google.ts:510-571` |
| slack | `send-message` | `{ channel, text }` | **共有台帳 `SLACK_MESSAGE_FIELDS`** を共有の `checkMessage` が読む (型・長さ) + 要求 (`slackMessageInit`)・応答の読み (`readSlackPost` —— `ok: true` に `ts` が無ければ断る。main は 2026-09-18 まで '' に倒していた) も共有。宣言は main の SendMessagePayload | `src/shared/api/slack.ts:118-175` |
| canva | `create-folder` | `{ name, parentFolderId? }` | **共有台帳 `CANVA_FOLDER_FIELDS`** を共有の `checkFolder` が読む (型・長さ。親は省略なら root) + 要求 (`canvaFolderInit`)・応答の読み (`parseCreatedFolder`) も共有 (2026-09-18)。宣言は main の CreateFolderPayload | `src/shared/api/canva.ts:124-175` |
| skills | `run-skill` | `{ id, prompt }` | **`isSafeSkillName(id)`** + path containment。**`id` は一覧が出した `SkillEntry.id` (フォルダ名・ファイル名) で、画面に出ている題 (`label` = frontmatter の `name:`) ではない** —— パス 179 までここが題を受け取っており、題と実体が違うスキルは実行できない / **別のスキルの定義が送られる**。**`prompt` は `MAX_ASSISTANT_CONTENT_CHARS` 超を断る** (パス 112 まで天井なし)。**応答は `capAssistantReply` で 10 万字に打ち切り注記を残す** (パス 113 まで byte の天井だけ)。**`model` / `maxTokens` は payload から受けない** (2026-08-23 — 有料 API のパラメータをレンダラーに握らせない。定数 `SKILLS_MAX_TOKENS`) | `skills.ts:205-492` |
| security | `check-email-breach` | `{ email }` | 空白落としと空の断り (`checkBreachEmail` → `validateBreachEmail`)・URL (`hibpBreachedAccountPath`: `encodeURIComponent(email)`)・ヘッダ (`hibpInit`)・404 = 漏洩なし (`HIBP_NO_BREACH_STATUS`) は共有 —— 両ビルドが同じ関数を通る (2026-09-19)。送る道 (main は limitedFetch の上限つき) と User-Agent は呼び手。宣言は main の CheckEmailBreachPayload | `src/shared/api/security.ts:49-81` |
| security | `scan-url` | `{ url }` | **`checkScanUrl` → `validateScanUrl`** (http/https のみ・長さ上限) → 投入 (`vtSubmitInit`) → base64url(url) = VT id (`vtUrlId` / `vtReportPath`) → 検出数の集計 (`summarizeVtReport` —— 4 つの内訳を要求) は共有 —— 両ビルドが同じ関数を通る (2026-09-19)。宣言は main の ScanUrlPayload | `src/shared/api/security.ts:83-145` |
| cloudflare | `create-dns-record` | `{ zoneId, type, name, content, ttl?, proxied? }` | **共有台帳 `CLOUDFLARE_DNS_FIELDS`** を共有の `checkDnsRecord` が読む (型・長さ・**type は台帳の一覧 (A / AAAA / CNAME / TXT / MX) 以外を reject**・ttl は 1 以上の整数・proxied は真偽値で A / AAAA / CNAME にだけ載せる) + URL (`cloudflareDnsRecordsPath`・zoneId は encodeURIComponent)・要求 (`dnsRecordInit`)・封筒と結果の読み (`readCloudflareEnvelope` / `parseCreatedDnsRecord`) も共有 —— 両ビルドが同じ関数を通る (2026-09-19)。宣言は main の CreateDnsRecordPayload | `src/shared/api/cloudflare.ts:51-138` |
| cloudflare | `purge-cache` | `{ zoneId, files?, purgeEverything? }` | **共有台帳 `CLOUDFLARE_PURGE_FIELDS`** を共有の `checkPurge` が読む (files は文字列の配列で件数と 1 件の長さに天井・purgeEverything は真偽値・どちらかが要る = `CLOUDFLARE_PURGE_NEEDS_TARGET`) + URL (`cloudflarePurgePath`)・要求 (`purgeCacheInit`)・結果の読み (`parsePurgeResult`) も共有 (2026-09-19)。**`purgeEverything` はゾーン全体のキャッシュを落とす** —— 破壊的な既定値なので payload に載ることを明記する。宣言は main の PurgeCachePayload | `src/shared/api/cloudflare.ts:140-202` |
| emotions | `log-mood` | `{ date?, score, note? }` | score は 1..5 の数値・date は YYYY-MM-DD 形式・**note は `MAX_MOOD_NOTE_CHARS` (2000) 上限** | `emotions.ts:116-285` |
| emotions | `analyze-text` | `{ text, source? }` | **text は `MAX_ANALYZE_TEXT_CHARS` (5000) 上限** + extractJson | `emotions.ts:245-315` |
| ollama | `chat` | `{ model, prompt, system? }` | **`isSafeModelName(model)`** + `\0` reject + prompt 32,768 / system 8,192 字の天井 (**超えは切らずに断る** —— パス 114 まで黙って切っていた。文面は `inputTooLongMessage`)。**応答は `capAssistantReply` で 10 万字に打ち切り** (パス 113 まで 10 MiB まで素通し)。戻り値の形は台帳 `ActionData<'ollama/chat'>` (中身は shared/ollama.ts の OllamaChatResult。両ビルドと OllamaPage・チャットボットが同じ型を読む —— 台帳は登録済み action の全域: パス 117) | `ollama.ts:297-488` |
| microsoft-365 | `send-mail` | `{ to, subject, body? }` | **共有台帳 `MS365_MAIL_FIELDS`** を共有の `checkMail` が読む (型・長さ) + Graph message envelope も共有 (`graphMailInit`)。宣言は `SendMailPayload`、欄の名前のずれは検査が留める | `microsoft-365.ts:17-269` |
| microsoft-365 | `create-event` | `{ subject, start, end, location? }` | **共有台帳 `MS365_EVENT_FIELDS`** を共有の `checkEvent` が読む (型・長さ) + Graph event envelope も共有 (`graphEventInit`・時間帯は `GRAPH_EVENT_TIME_ZONE`)。宣言は `CreateEventPayload` | `microsoft-365.ts:17-300` |
| assistant | `chat` | `{ messages, system, model, provider, purpose }` | **最新の発話が 1 発話の天井を超えていれば切らずに断る (`latestTurnTooLong` · パス 112。履歴は窓)**。sanitizeMessages が role を user/assistant に限定し最後は user 必須。system は MAX_SYSTEM で切る。**maxTokens は payload から受けない** (ASSISTANT_MAX_TOKENS)。**model は読まない** (T-170)。provider を省略したときは `purpose` の別名でローカルの LiteLLM へ送り、届かなければ Anthropic。明示した provider は設定済み資格情報にしか解決せず、model が URL に入る Gemini 経路だけ encodeURIComponent で包む (shared/ai/providers.ts) | `assistant.ts:142-243` |
| assistant | `chatAll` | `{ messages, system, model, provider, purpose }` | 受け取る型は chat と同じ (`purpose` を含む)。合議は `purpose` を読まず、設定済みプロバイダ全部へ `runAiChat` で同時に投げ、失敗も per-provider に畳んで返す | `assistant.ts:142-243` |
| assistant | `providers` | (payload なし) | ctx.payload を読まない。資格情報の設定状況だけ返す | `assistant.ts:186-190` |
| business | `advise` | `{ question, categories }` | **model / maxTokens は payload から受けない** (定数)。有料 API 呼び出しには 2 分の締切と本文上限 | `business.ts:1124-1128` |
| business | `export-dashboard` | `{ path, advisorResult }` | path は書き出し関門 (clients/exportPaths.ts) を通る | `business.ts:1124-1128` |
| business | `export-dashboard-md` | `{ path, advisorResult }` | 同上 (Markdown 版) | `business.ts:1124-1128` |
| stocks | `register-ticker` | `{ symbol }` | **isSafeSymbol(symbol)** —— 英数と . - ^ のみ・空文字拒否 | `stocks.ts:2113-2121` |
| stocks | `unregister-ticker` | `{ symbol }` | 同上 (RegisterTickerPayload を共用) | `stocks.ts:2113-2121` |
| stocks | `backtest` | `{ symbol, strategy, initialCash }` | isSafeSymbol + strategy は登録済み戦略名のみ + initialCash は有限の正数 | `stocks.ts:2113-2121` |
| stocks | `compare-strategies` | `{ symbol, initialCash }` | 同上 (全戦略を同じ足で回す) | `stocks.ts:2113-2121` |
| stocks | `advise` | `{ question, universe }` | **model / maxTokens は payload から受けない** (定数)。universe 既定は MOCK_TICKERS。**応答の欄の天井は `advisorResponseLimits.ts` の株式用の定数** (パス 113 まで main / ブラウザ版に 5 / 400 / 200 が字面で) | `stocks.ts:2113-2121` |
| stocks | `export-dashboard` | `{ path, advisorResult, strategyComparison }` | path は書き出し関門を通る | `stocks.ts:2113-2121` |
| stocks | `export-dashboard-md` | `{ path, advisorResult, strategyComparison }` | 同上 (Markdown 版) | `stocks.ts:2113-2121` |
| templates | `export-template` | `{ templateId, params, path }` | templateId は目録の id のみ、params は既定値へ clamp、path は書き出し関門 | `templates.ts:344-349` |
| teamradar | `save-state` | `{ department, evaluatedAt, members, axes }` | members は形と件数を検証してから 0600 で保存。**axes はパス 190 で足した** —— それまで画面で付け直した軸名はブラウザの下書きにしか残らず、保存にも書き出しにも届かなかった (省略可: 既存の保存値をそのまま読む) | `teamradar.ts:312-315` |
| teamradar | `export-svg` | `{ path, title, chart }` | path は書き出し関門。図の文字列は escapeXml を通してから書く。**chart はパス 190 で足した画面の図** (validateTeamRadarState が通す形) —— それまで title だけを受け、本体は保存済み状態から読んでいたので、1 枚の SVG が 2 つの部署・2 つの評価時点を名乗った。省略時だけ保存済みへ落ちる | `teamradar.ts:312-315` |
| talent | `save-state` | (payload 全体を sanitize) | src/shared/talent.ts の入力検査 (sanitize) が申告・施策・ロードマップを型と上限で選り分ける。main とブラウザ版で同じ関数を通す | `talent.ts:184-187` |
| talent | `judge-leader` | `{ flagged, candidate }` | flagged は失格条項の id 以外を落とし、candidate は 64 字で切る | `talent.ts:184-187` |
| emotions | `clear-history` | `{ kind }` | kind は moods / analyses / all / 未指定 のみ意味を持つ (未指定は気分だけ) | `emotions.ts:367-381` |
| docstudio | `list-collections` | (payload なし) | ctx.payload を読まない (同梱の書式目録を返すだけ) | `docstudio.ts:34-36` |
| real-estate | `record-entry` | `{ note, amount }` | note は文字列必須・amount は任意の数値。**保存はしない** (persisted: false) | `real-estate.ts:75-78` |
| real-estate | `advise` | 画面の集計 (RealEstateAdviceInput: 物件の行・月次 CF・平均利回り・入居率・しきい値) | shared/serviceAdvisor.ts の規則で提案を組む (パス 119)。読めない payload は断る。ブラウザ版の枝も同じ関数・同じ文面 | `real-estate.ts:75-78` |
| mutual-funds | `record-entry` | `{ note, amount }` | 同上 | `mutual-funds.ts:75-78` |
| mutual-funds | `advise` | 画面の集計 (MutualFundsAdviceInput: 銘柄の行・評価額・評価損益率・しきい値) | 同上 (規則) | `mutual-funds.ts:75-78` |
| shopify | `sync-to-slack` | order + token + channel | 送り先は定数 (slack.com)。token は Bearer として載る。必須欄は CONNECTORS の requiredFields が持つ | `shopify.ts:414-420` |
| shopify | `sync-to-discord` | order + webhookUrl | **送り先が payload 由来**。https かつ hostname が discord.com のものだけ通す | `shopify.ts:414-420` |
| shopify | `sync-to-line` | order + token + to | 送り先は定数 (api.line.me)。to は宛先 ID | `shopify.ts:414-420` |
| shopify | `sync-to-gmail` | order + token | 送り先は定数。order.email が無ければ断る | `shopify.ts:414-420` |
| shopify | `sync-to-notion` | order + token + databaseId | 送り先は定数 (api.notion.com) | `shopify.ts:414-420` |
| shopify | `sync-to-salesforce` | order + token + instanceUrl | **送り先が payload 由来**。https かつ salesforce.com / *.salesforce.com のみ (2026-08-23 まで https しか見ておらず、トークンと顧客情報が任意のホストへ届いた) | `shopify.ts:414-420` |
| shopify | `sync-to-stripe` | order + token | 送り先は定数 (api.stripe.com) | `shopify.ts:414-420` |

### 3.3 ネットワーク egress マトリクス (38 ホスト + ユーザー指定)

デスクトップ版の外部接続は **main プロセスからのみ** (renderer は CSP `connect-src 'self'`)。ブラウザ版は同じ宛先へ
renderer が直接つなぐ (`src/renderer/data/saasWriteWeb.ts` / `src/shared/api/` の各クライアント / `src/renderer/network/ollamaWeb.ts` /
`src/renderer/oauth/pkce.ts` / `src/renderer/web-shim.ts`。CORS を許可しない相手 —— Notion / Atlassian / Cloudflare / Cursor —— は
利用者のプロキシ経由)。下記以外のホストへの接続は存在しない —— `verify:arch` が `src` 全体の字面と照合する
(`src/main` は全部、`src/shared` / `src/renderer` は送信文脈のもの。2026-09-09 までは `src/main` だけで、ブラウザ版が
走査の外だった —— パス 138)。宛先が**利用者の設定で決まる**通信 (AI 互換 API・Ollama の接続先・BYO プロキシ・Atlassian サイト・
Salesforce・Discord webhook) は、どう絞っているかを `lint:network-targets` の台帳 (`scripts/lint-network-targets.cjs` の
`REVIEWED`) が 1 件ずつ持つ。
**この表は最初の 1 ホップの話である** —— `fetch` の既定 `redirect: 'follow'` だと、表のホストが返す `302 Location:` 1 つで
表に無い先 (LAN・loopback を含む) へ取りに行く。2026-09-17 (パス 301) から**アプリ自身の fetch は転送に追随しない**:
規則は `src/shared/httpLimits.ts` の `egressInit` / `isRedirectResponse` / `redirectRefusal` に 1 つ、網の fetch 12 か所が全部それを
通ることは `src/shared/__tests__/egressRedirectCensus.test.ts` が両方向に留める (利用者が配る Worker は各ホップを再検査して**進む**が、
アプリは**止まって理由を言う** —— このアプリが呼ぶ API に転送を要る物は無い)。
**例外は `mode: 'no-cors'` の 1 形だけ** (パス 304): Fetch 標準は no-cors と `redirect ≠ 'follow'` の組み合わせを network error と
定めており (chromium 実測 `TypeError: Failed to fetch`)、Ollama の到達確認 (`src/renderer/network/ollamaWeb.ts` の no-cors の探り) がそれで落ちて
「起動しているが OLLAMA_ORIGINS 未設定」を「未起動」と診断していた。no-cors の要求は資格情報を載せられず応答も読めないので、
追随しても台帳の外へ運ぶ物が無い —— その 1 形だけ `egressInit` の**中で** 'follow' を明示する (規則は 1 つのまま。
undici は CORS を実装しないので単体検査には映らず、CI の外だった `e2e:ollama` だけが捕まえた —— 同日から `e2e.yml` で走る)。

| Service | Host | Method + Path | Auth | 出典 |
|---|---|---|---|---|
| github | `api.github.com` | `GET /user`, `GET /search/issues`, `GET /repos/{owner}/{repo}/pulls/{n}` (main) / `POST /repos/{owner}/{repo}/issues` (両ビルドが共有の関数を通る) | Bearer | `github.ts:74-150` + `src/shared/api/github.ts:231-235` |
| app (更新の確認・両ビルド) | `api.github.com` | `GET /repos/hiroto1977/-/releases/latest` (利用者が押した時だけ。応答は形と案内先ホストまで確かめる —— §1.4 の app:checkUpdate) | none | `main.ts:231-238`, `src/renderer/web-shim.ts:1089-1096` |
| wordpress | `public-api.wordpress.com` | `GET /rest/v1.1/me/sites` (main) / `POST /rest/v1.1/sites/{id}/posts/new` (両ビルドが共有の関数を通る) | Bearer | `wordpress.ts:46-70` + `src/shared/api/wordpress.ts:152-158` |
| atlassian | `*.atlassian.net` (https only) | `GET /rest/api/3/project/search` (main) / `POST /rest/api/3/issue` (両ビルドが共有の関数を通る) | Basic | `atlassian.ts:77-106` + `src/shared/api/atlassian.ts:202-208` |
| notion | `api.notion.com` | `POST /v1/search` (main) / `POST /v1/pages` (両ビルドが共有の関数を通る) | Bearer | `notion.ts:43-60` + `src/shared/api/notion.ts:133-139` |
| drive | `www.googleapis.com`, `drive.google.com` | `GET /drive/v3/files` (main) / `POST /drive/v3/files` (両ビルドが共有の関数を通る) | Bearer | `drive.ts:30-70` + `src/shared/api/google.ts:248-254` |
| drive (売上の書き出し) | `sheets.googleapis.com` | `POST /v4/spreadsheets?fields=spreadsheetId,spreadsheetUrl,properties.title` (売上集計の画面の「スプレッドシートに書き出す」。利用者が確認した時だけ。両ビルドが共有の関数を通る・ブラウザ版はプロキシ経由) | Bearer (Drive の OAuth スコープ `auth/drive` が覆う) | `drive.ts:106-118` + `src/shared/api/google.ts:383-389` |
| calendar | `www.googleapis.com` | `GET /calendar/v3/users/me/calendarList`, `events` (`GET` main / `POST` は両ビルドが共有の関数を通る) | Bearer | `calendar.ts:33-70` + `src/shared/api/google.ts:340-346` |
| gmail | `gmail.googleapis.com` | `GET /messages`, `GET /messages/{id}` (main) / `POST /drafts` (両ビルドと shopify が共有の関数を通る) | Bearer | `gmail.ts:29-46` + `src/shared/api/google.ts:406-412` |
| slack | `slack.com` | `GET /api/conversations.list`, `team.info` (main) / `POST /chat.postMessage` (両ビルドが共有の関数を通る) | Bearer | `slack.ts:53-70` + `src/shared/api/slack.ts:151-157` |
| canva | `api.canva.com` | `GET /rest/v1/designs`, `brand-kits` (main) / `POST /folders` (両ビルドが共有の関数を通る) | Bearer | `canva.ts:43-70` + `src/shared/api/canva.ts:158-164` |
| security (HIBP) | `haveibeenpwned.com` | `GET /api/v3/breachedaccount/{email}` (両ビルドが共有の URL とヘッダを通る) | `hibp-api-key` | `src/shared/api/security.ts:61-81` + `security.ts:205-209` |
| security (VT) | `www.virustotal.com` | `POST /api/v3/urls`, `GET /api/v3/urls/{id}` (両ビルドが共有の関数を通る) | `x-apikey` | `src/shared/api/security.ts:104-124` + `security.ts:251-255` |
| cloudflare | `api.cloudflare.com` | `GET /client/v4/user`, `/zones` (main) / `POST /zones/{id}/dns_records`, `/purge_cache` (両ビルドが共有の関数を通る) | Bearer | `cloudflare.ts:93-138` + `src/shared/api/cloudflare.ts:116-122,186-192` |
| skills, emotions | `api.anthropic.com` | `POST /v1/messages` | `x-api-key` | `skills.ts:465`, `emotions.ts:204` |
| assistant (AI ハブ・anthropic) | `api.anthropic.com` | `POST /v1/messages` | `x-api-key` | `src/shared/ai/providers.ts:166-203` |
| assistant (AI ハブ・openai) | `api.openai.com` | `POST /v1/chat/completions` | Bearer | `src/shared/ai/providers.ts:204-228` |
| assistant (AI ハブ・gemini) | `generativelanguage.googleapis.com` | `POST /v1beta/models/{model}:generateContent` | `x-goog-api-key` | `src/shared/ai/providers.ts:229-270` |
| assistant (AI ハブ・grok) | `api.x.ai` | `POST /v1/chat/completions` | Bearer | `src/shared/ai/providers.ts:271-296` |
| assistant (AI ハブ・ollama) | 既定 `127.0.0.1:11434` (資格情報で上書き可) | `POST /api/chat` | none | `src/shared/ai/providers.ts:297-330` |
| assistant (AI ハブ・compat) | ユーザー指定 (LiteLLM / Groq / LM Studio 等) | `POST /v1/chat/completions` | Bearer (任意) | `src/shared/ai/providers.ts:331-361` |
| OAuth (Google) | `accounts.google.com`, `oauth2.googleapis.com` | `GET /o/oauth2/v2/auth`, `POST /token` | — / form-urlencoded | `oauth.ts:58-85` |
| ollama | **`127.0.0.1:11434`** (hardcoded) | `GET /api/version`, `/api/tags`, `POST /api/chat` (allowlist 限定) | none | `ollama.ts:28, 40-46` |
| microsoft-365 | `graph.microsoft.com` | `GET /v1.0/me`, `POST /v1.0/me/sendMail`, `POST /v1.0/me/events` | Bearer | `microsoft-365.ts:21` |
| freee | `api.freee.co.jp` | `GET /api/1/companies`, `GET /api/1/deals` | Bearer | `freee.ts:21` |
| base | `api.thebase.in` | `GET /1/items` | Bearer | `base.ts:34` |
| cursor (両ビルド。ブラウザ版はプロキシ経由 —— api.cursor.com はブラウザ発の CORS を許可しない) | `api.cursor.com` | `GET /teams/members`, `POST /teams/daily-usage-data`, `POST /teams/spend` | Bearer (Admin API キー) | `src/shared/api/cursor.ts:252-262` |
| stripe (両ビルド。ブラウザ版はプロキシ経由 —— 開発環境から api.stripe.com へ届かず、ブラウザ発の CORS は確かめていない) | `api.stripe.com` | `GET /v1/balance`, `GET /v1/charges?limit=10` | Bearer (読み取り専用の制限付きキー) | `src/shared/api/stripe.ts:255-260` |
| asana (両ビルド。ブラウザ版はプロキシ経由 —— 開発環境から app.asana.com へ届かず、ブラウザ発の CORS は確かめていない) | `app.asana.com` | `GET /api/1.0/users/me`, `GET /api/1.0/tasks?assignee=me&workspace=<gid>` (gid は数字だけを確かめて符号化) | Bearer (個人アクセストークン) | `src/shared/api/asana.ts:229-235` |
| line (両ビルド。ブラウザ版はプロキシ経由 —— 開発環境から api.line.me へ届かず、ブラウザ発の CORS は確かめていない) | `api.line.me` | `GET /v2/bot/info`, `GET /v2/bot/message/quota`, `GET /v2/bot/message/quota/consumption` | Bearer (チャネルアクセストークン) | `src/shared/api/line.ts:186-192` |
| linear (両ビルド。ブラウザ版はプロキシ経由 —— 開発環境から api.linear.app へ届かず、ブラウザ発の CORS は確かめていない) | `api.linear.app` | `POST /graphql` (本文は固定の照会 1 つ —— 利用者の名前と自分の担当の未完了の課題。変更の照会は無い) | 個人の API キー (`lin_api_…` はそのまま・それ以外は Bearer) | `src/shared/api/linear.ts:236-238` |
| sentry (両ビルド。ブラウザ版はプロキシ経由 —— 開発環境から sentry.io へ届かず、ブラウザ発の CORS は確かめていない) | `sentry.io` | `GET /api/0/organizations/`・`GET /api/0/organizations/<slug>/issues/` (未解決だけ・21 件まで。slug は 1 つ目の照会の答えを形で確かめてから入れる。書き込みの照会は無い) | 個人のトークン (Bearer) | `src/shared/api/sentry.ts:283-289` |
| discord (両ビルド。ブラウザ版はプロキシ経由 —— 開発環境から discord.com へ届かず、ブラウザ発の CORS は確かめていない) | `discord.com` | `GET /api/v10/users/@me/guilds?limit=21&with_counts=true` (ボットが参加しているサーバーの名前と参加人数だけ。メッセージは照会しない。書き込みの照会は無い) | ボットのトークン (`Authorization: Bot`) | `src/shared/api/discord.ts:128-131` |
| dropbox (両ビルド。ブラウザ版はプロキシ経由 —— 開発環境から api.dropboxapi.com へ届かず、ブラウザ発の CORS は確かめていない) | `api.dropboxapi.com` | `POST /2/users/get_current_account`, `POST /2/users/get_space_usage`, `POST /2/files/list_folder` (ルート直下の先頭 20 件だけ。本文は固定の照会。書き込みの照会は無い) | アクセストークン (Bearer・App Console の自前アプリ、権限は読み取りだけ) | `src/shared/api/dropbox.ts` |
| google-analytics (両ビルド。ブラウザ版はプロキシ経由 —— 開発環境から Google の API へ届かず、ブラウザ発の CORS は確かめていない) | `analyticsadmin.googleapis.com`, `analyticsdata.googleapis.com` | `GET /v1beta/accountSummaries?pageSize=200` (見られるプロパティの一覧) / `POST /v1beta/properties/{id}:runReport` を 2 回 (日ごとの訪問者数・流入元のチャネル。id は数字だけを確かめて符号化。本文は固定の照会と期間の 3 択だけ。書き込みの照会は無い) | Bearer (OAuth `analytics.readonly` か貼ったアクセストークン) | `src/shared/api/googleAnalytics.ts` |
| shopify→discord | `discord.com` | `POST` webhook (payload 由来。https + hostname 完全一致で絞る) | webhook URL | `shopify.ts:172-194` |
| shopify→line | `api.line.me` | `POST /v2/bot/message/push` | Bearer | `shopify.ts:205-215` |
| shopify→stripe | `api.stripe.com` | `POST /v1/customers` | Bearer | `shopify.ts:354-366` |
| shopify→salesforce | `*.salesforce.com` | `POST /services/data/v59.0/sobjects/Contact/` (payload 由来。https + `*.salesforce.com` で絞る) | Bearer | `shopify.ts:330-340` |
| OAuth (Microsoft) | `login.microsoftonline.com` | `GET /common/oauth2/v2.0/authorize`, `POST /common/oauth2/v2.0/token` | — / PKCE | `oauth.ts:168-171` |
| OAuth (freee) | `accounts.secure.freee.co.jp` | `GET /public_api/authorize`, `POST /public_api/token` | — / PKCE | `oauth.ts:159-162` |
| OAuth (Atlassian) | `auth.atlassian.com` | `GET /authorize`, `POST /oauth/token` | — / client secret | `oauth.ts:267-270` |
| OAuth (Canva) | `www.canva.com` | `GET /api/oauth/authorize` (ブラウザで開く。main は fetch しない) | — | `oauth.ts:236-239` |

**Ollama 禁止リスト**: `/api/pull`, `/api/create`, `/api/push`, `/api/copy`, `/api/delete`,
`/api/blobs`, `/api/upload` — `ALLOWED_ENDPOINTS` (`ollama.ts:88-93`) に含まれず、
`withTimeout()` (`ollama.ts:123-171`) で実行時 reject。

### 3.4 新サービスの追加

```bash
npm run scaffold -- <id> "<Label>" <ICON>
```

`SCAFFOLD:ADD_*_ABOVE` マーカーを使って以下 7 箇所を一括挿入:

1. `src/shared/serviceId.ts:9-25` — `SERVICE_IDS` に id 追加
2. `src/main/clients/<id>.ts` — fetcher + ACTIONS の skeleton
3. `src/main/clients/index.ts:44-83` — `LIVE_FETCHERS` + `LIVE_ACTIONS` 登録
4. `src/renderer/data/snapshot.ts` — `SNAPSHOT[<id>]` 追加
5. `src/renderer/services.ts` — サイドバーエントリ
6. `src/renderer/pages/<Label>Page.tsx` — ページ skeleton
7. `src/main/clients/__tests__/<id>.test.ts` — テスト skeleton

詳細手順: `docs/ADDING_A_SERVICE.md`。

---

## 4. 多層防御

### 4.1 レイヤ図

```mermaid
graph TB
  subgraph "L0 — Electron 基礎"
    L0["contextIsolation + sandbox + nodeIntegration:false<br/>(main.ts:42-48)<br/>CSP meta (index.html:29)<br/>権限は既定で拒否 (main.ts:71)<br/>setWindowOpenHandler + will-navigate (main.ts:50-75)"]
  end
  subgraph "L1 — IPC 境界"
    L1["isServiceId() guard (serviceId.ts:60)<br/>Object.hasOwn() — proto lookup 無効<br/>action 名 1≤length≤64 + own-property<br/>payload plain-object 強制"]
  end
  subgraph "L2 — クライアント入力検証"
    L2["Ollama: ALLOWED_ENDPOINTS + isSafeModelName + \0 reject<br/>Skills: isSafeSkillName + path containment<br/>Gmail: isSafeHeaderValue (CR/LF/NUL reject)<br/>Atlassian: site https:// 必須<br/>GitHub PR detail: api.github.com pin<br/>URL 動的部分は encodeURIComponent"]
  end
  subgraph "L3 — Secrets / OAuth"
    L3["safeStorage (OS keychain)<br/>plain-base64 fallback + console.warn<br/>secrets.json mode 0o600 + 1MB cap<br/>OAuth PKCE + 32B state<br/>Loopback callback Host pin"]
  end
  subgraph "L4 — エラー出口"
    L4["redactSecrets: 資格情報ヘッダの値 (線上 / JSON 両方)<br/>裸の Bearer・Basic (16字以上)<br/>sk-ant- / ghp_ / xoxb- / ya29. / secret_ / ATATT<br/>+ JSON token fields<br/>jsonFetch error body 200B 切り詰め"]
  end
  L0 --> L1 --> L2 --> L3 --> L4
```

### 4.2 攻撃面 × 防御マトリクス

| 攻撃面 | 例 | 防御 (file:line) |
|---|---|---|
| **プロトタイプ汚染** | `serviceId="__proto__"` | `isServiceId` (`serviceId.ts:109`) + `Object.hasOwn` (`main.ts:135,171,174,207`) |
| **任意 URL の Ollama 接続** | renderer が他ホスト指定 | `OLLAMA_BASE` (`ollama.ts:60`) + `ALLOWED_ENDPOINTS` (`ollama.ts:88-93`) |
| **モデル file (GGUF) 経由の脆弱性** (CVE-2026-7482 ほか・台帳は shared/ollama.ts の OLLAMA_ADVISORIES) | 悪意 GGUF ロード | 危険な書き込み endpoint 全 reject + 日付つきの台帳の注意と当てはまる CVE の名指し (`buildWarnings`, `ollama.ts:202-206`) |
| **Skill id path traversal** | `id="../etc/passwd"` | `isSafeSkillName` (`skills.ts:367`) + realpath による封じ込め (読み出し `skills.ts:347-352` / **列挙 `skills.ts:151-189`**)。**鍵は一覧が出した `SkillEntry.id` で、frontmatter の `name:` は鍵にしない** (パス 179) |
| **RFC 2822 ヘッダ injection** | `to="x@y\r\nBcc: z"` | `isSafeHeaderValue` (`src/shared/rfc2822.ts:22-25`) + throw in `buildRfc2822` (`src/shared/rfc2822.ts:28-40`) —— 2026-09-19 から shared の 1 つ (両ビルド + shopify) |
| **token 漏洩 (error body echo)** | API が Authorization 反射 | `safeErrorMessage` (`main.ts:37`) + `redactSecrets` (`src/shared/redact.ts`) + 200B 切り詰め |
| **token 漏洩 (プロキシがヘッダを JSON で返す)** | 利用者の BYO Worker が `{"headers":{"authorization":"Bearer …"}}` を返す | `redactSecrets` を**ヘッダ名起点**にした (線上の `名前: 値` と JSON の `"名前":"値"` の両方)。旧規則はコロン直結のみを見ており、この形が素通りしていた (2026-08-20 実測) |
| **Renderer XSS** | (理論) | CSP + React auto-escape + `dangerouslySetInnerHTML` 0 件 |
| **External URL 開封** | `javascript:` / `file:` | `app:openExternal` http(s) 限定 (`main.ts:100-115`) |
| **secrets.json 改竄/巨大化** | ディスク満杯 / 攻撃者 | 1MB cap + shape 検証 (`secrets.ts:46-115`) |
| **OAuth CSRF** | 偽 state | 32B randomBytes + `state !== expectedState` reject (`oauth.ts:217-219`) |
| **OAuth DNS rebinding on loopback** | 別 host が callback ヒット | Host header pin (`oauth.ts:196-201`) |

### 4.3 Ollama CVE → 防御マッピング

| CVE / Issue | 脆弱性 | Fix | Service Hub の対応 |
|---|---|---|---|
| **CVE-2024-37032** (Probllama) | `/api/pull` でパストラバーサル → RCE | ≥ 0.1.34 | `/api/pull` を呼ばない + `ALLOWED_ENDPOINTS` で reject |
| **CVE-2024-39719** | `/api/create` でファイル存在情報漏洩 | ≥ 0.1.46 | `/api/create` を呼ばない |
| **CVE-2024-39720** | 不正 GGUF → OOB read (DoS) | ≥ 0.1.46 | 台帳の修正版未満なら名指しで警告 + アップロード面を絶つ |
| **CVE-2024-39721** | `/api/create` に `/dev/random` で DoS | ≥ 0.1.46 | `/api/create` を呼ばない |
| **CVE-2024-39722** | `/api/push` でファイル情報漏洩 | ≥ 0.1.46 | `/api/push` を呼ばない |
| **CVE-2025-66960** | GGUF v1 の文字列長で panic (`readGGUFV1String`) → DoS | **修正版未公表** (2026-09-09 時点) | 台帳の注意が「修正版未公表 1 件」と名指し + アップロード面を絶つ |
| **CVE-2026-7482** (Bleeding Llama) | `/api/create` に細工した GGUF → heap OOB read → プロセスメモリの漏洩 | ≥ 0.17.1 (2026-02-25) | 2026-05-12〜2026-09-09 は「未パッチ」の固定文で刷っていた (パス 139 で台帳へ)。危険 endpoint 全 reject + `\0` reject |
| **CVE-2026-86289** | GGUF の文字列長の整数オーバーフロー | ≥ 0.31.2 | 台帳の床 (`MIN_SAFE_VERSION` = 修正版の最大) |
| **台帳の期限** | 日付の無い安全の主張は黙って古くなる | — | `OLLAMA_ADVISORIES_VERIFIED_ON` / `_REVIEW_BY` を `lint:rate-freshness` が見る (60 日前から警告・過ぎたら落とす)。床と照合日は `lint:docs` が OLLAMA_SECURITY.md と照合 |

```mermaid
flowchart TB
  REQ["chat({model, prompt, system})"] --> V1{isSafeModelName?}
  V1 -->|no| FE1[throw FetchError]
  V1 -->|yes| V2{prompt/system に \\0?}
  V2 -->|yes| FE2[throw FetchError]
  V2 -->|no| WT[withTimeout]
  WT --> V3{url ∈ ALLOWED_ENDPOINTS?}
  V3 -->|no| FE3[throw FetchError]
  V3 -->|yes| AC[AbortController 30s]
  AC --> FETCH["fetch(127.0.0.1:11434/api/chat,<br/>{stream: false})"]
  FETCH --> CAP{res.text size ≤ 10MB?}
  CAP -->|no| FE4[throw FetchError]
  CAP -->|yes| OK[return {reply, durationMs}]

  classDef veto fill:#7f1d1d,color:#fff
  classDef ok fill:#14532d,color:#fff
  class FE1,FE2,FE3,FE4 veto
  class OK ok
```

---

### 4.4 コンポーネント別 error-handling matrix

各 module / function でのエラー処理ポリシー。「どう失敗するか」が **renderer の UI 文言** と
**ログ表示** の両方に影響するため、設計レベルで明文化:

| Component | エラー源 | 処理 | renderer 観測 |
|---|---|---|---|
| IPC `secrets:set` | 無効な serviceId / token 形式 | 静かに無視 (`return`) | 副作用なし (UI 側で listConfigured で再確認) |
| IPC `fetch:snapshot` | fetcher throw | `safeErrorMessage()` で redact → `{ok:false, code:'fetch_failed', message}` | error バナー (`errorKind` で 4 分類: auth / rate_limit / network / unknown) |
| IPC `action:invoke` | action throw | 同上 → `{ok:false, code:'action_failed', message}` | form 上のエラー表示 |
| IPC `oauth:authorize` | OAuth flow 失敗 (timeout / CSRF / network) | 同上 → `{ok:false, code:'authorize_failed', message}` | StatusBar の "再認証" CTA |
| `secrets.ts:readStore` | ファイル size > 1MB | `console.error` + return `{}` | "未設定" 扱い (auto re-auth) |
| `secrets.ts:readStore` | JSON parse fail / shape mismatch | return `{}` (silent) | 同上 |
| `secrets.ts:getValidToken` | OAuth refresh 失敗 | stale token を返す → caller が 401 を受けて再認証フロー | StatusBar `errorKind === 'auth'` |
| `oauth.ts:listenForCallback` | bad host / state mismatch / OAuth error | HTTP 400 + 適切な body + listener Promise reject | authorize() がエラーで reject |
| `oauth.ts:authorize` | clientId 未設定 | `throw Error('OAuth client ID is not configured')` | `{ok:false, code:'authorize_failed'}` |
| `ollama.ts:withTimeout` | URL not in `ALLOWED_ENDPOINTS` | `throw FetchError` | フェッチャ全体が fail |
| `ollama.ts:chat` | unsafe model name | `throw FetchError('unsafe model name: ...')` (32-char truncated) | form 上のエラー |
| `ollama.ts:chat` | prompt / system が天井超 (32,768 / 8,192 字) | `throw Error(inputTooLongMessage(...))` —— **送る前**に断る (パス 114 まで `slice` で黙って切っていた) | 同上 |
| `ollama.ts:chat` | response > 10 MB | `throw FetchError('response exceeded ...')` | 同上 |
| `clients/types.ts:limitedFetch` | 時間内に応答しない (既定 30 秒 / LLM は 120 秒) | `throw FetchError('<serviceId> が時間内に応答しませんでした', 0)` | 画面が「読込中…」で固まらない |
| `clients/types.ts:limitedFetch` | `Content-Length` が上限超 (10MiB) | `throw FetchError('... response too large')` —— **本文を読む前** | 同上 |
| `clients/types.ts:jsonFetch` | HTTP non-2xx | `throw FetchError(serviceId N: <body 200B>)` | redacted error message |
| `clients/types.ts:jsonFetch` | body read fail (network reset 等) | `.catch(() => '')` → 空文字で FetchError | 同上 |
| `useServiceData` hook | fetchSnapshot returns `ok:false` | `setStatus('error')` + `classifyError(message)` → 4 種類 | error UI + `errorKind` 別 CTA |

**統一原則**:
1. main から renderer に渡る **すべての error message** は `safeErrorMessage` → `redactSecrets` を必ず通す。
   **数える単位は「ハンドラ」ではなく「外へ出る値に載る文言」** —— 2026-08-23 まで
   `assistant.chatAll` の `answers[].error` と ollama スナップショットの `warnings[]` が
   関門の外に居り、実測で `sk-ant-...` が逐語で renderer まで届いた
   (`src/main/__tests__/rendererBoundMessages.test.ts` が実測で留める)
2. `code` フィールドは discriminated-union として **UI 分岐の唯一の正解** (`message` は人間向けのみ)
3. `safeStorage` の plain-base64 fallback / Ollama の脆弱性台帳の注意 (日付つき) など、**ユーザの操作を要しない警告** は warnings[] 配列で渡し、UI が permanent banner として表示

## 5. 品質パイプライン

```mermaid
graph LR
  subgraph "Developer"
    D1[npm run typecheck]
    D2[npm test<br/>1113 tests, 34 files]
    D3[npm run test:cov]
    D4[npm run mutate<br/>~2min, 9 files in scope]
    D5[npm run mutate:triage]
    D6[npm run quality:report<br/>→ docs/QUALITY.md]
    D7[npm run verify:arch<br/>170 refs + 6 metrics]
  end
  subgraph "CI (.github/workflows/ci.yml)"
    C1[typecheck]
    C2[verify:arch]
    C3[test]
    C4[coverage]
    C5[build:web]
  end
  subgraph "Weekly (mutation.yml)"
    M1[stryker run]
  end
  subgraph "On tag (release.yml)"
    R1[3-OS matrix]
    R2[electron-builder]
    R3[chunked AppImage]
  end
  D1 --> C1
  D7 --> C2
  D2 --> C3
  D3 --> C4
  D4 --> M1
  C5 --> R1 --> R2 --> R3
```

### 5.0 Mutation strategy & precision lifecycle

精度を **持続的に** 高めるための運用モデル。詳細は §1.0 で導入した 3-Phase テスタビリティ設計を
**実運用フェーズ** に拡張する形で次の 4 つのメカニズムを組み合わせる:

```mermaid
flowchart LR
  P1["Phase 1<br/>Pure helper extract"]
  P2["Phase 2<br/>Integration test"]
  P3["Phase 3<br/>E2E orchestration"]
  P4["Phase 4 — 運用<br/>Ratchet + Suppression"]
  P1 --> P2 --> P3 --> P4
  P4 -->|drift 検出| P1
```

**Phase 4** の 4 メカニズム:

| メカニズム | 仕組み | コスト | ROI |
|---|---|---:|---|
| **Stryker break ratchet** | `stryker.config.json` の `thresholds.break` を現状スコアの直下 (-2%) に固定。weekly mutation CI が下回ると fail | ゼロ | **無限大** (永続的 regression 防止) |
| **Equivalent-mutant suppression** | `// Stryker disable Regex` ブロックで真に equivalent な mutant を抑止。`equivalent-mutants-registry` に登録 | 軽 (block-form コメント) | 高 (ノイズ削減) |
| **Triage script** | `npm run mutate:triage` で top-20 高 impact survivors を抽出 (StringLiteral 除外) | ゼロ (既存) | 高 (重要度順を見える化) |
| **scope 拡張** | Stryker の `mutate[]` に未カバーの client を追加 (notion / drive / calendar 等) | テスト追記の負担 | 中 (新ファイルが scope に入る) |

### 5.1 Score history (ratchet 推移)

セッション開始から現在までのスコア climb と、各時点で導入された手法:

| 段階 | Total | Covered | Tests | 主な手法 |
|---:|---:|---:|---:|---|
| 開始 | 65.40% | 75.65% | 241 | strict TS + 既存 Vitest |
| Per-file mutation kill | 72.94% | 82.81% | 297 | 高 impact survivors 個別 kill |
| TS strict 拡張 | 74.91% | 84.05% | 320 | `noUncheckedIndexedAccess` + boundary tests |
| **Phase 1 refactor** | 78.54% | 85.81% | 349 | pure helper extract (oauth/security) |
| **Phase 2 integration** | 83.84% | 87.07% | 371 | 実 HTTP server test (oauth) |
| **Phase 3 E2E** | 86.10% | 87.85% | 378 | authorize() 完全フロー |
| **Phase 4 ratchet** | **87.11%** | **88.89%** | **390** | Stryker disable + threshold ratchet |
| **現在** | **100.00%** | **100.00%** | (TL;DR の表) | scope を 9 → 245 ファイルへ拡大し、生存 0 / 未到達 0 |

ratchet 値は **これ以上下げない** (上げるのみ)。

**この段落は 2026-09-01 まで「ratchet 値 `break: 85`」と書いていた** —— 実体はとうに
99.8 まで上がっており、Phase 4 当時の値がそのまま残っていた。閾値もスコアも
**出典から計算して突き合わせる**ようにした: 閾値と対象ファイル数は
`npm run verify:arch` が `stryker.config.json` から (`Stryker break threshold` /
`Stryker mutate scope`)、TL;DR のスコア 2 行は `npm run lint:docs` が
`docs/QUALITY.md` から。写した数は、繋いでおかないと必ず片方だけ腐る。

### 5.2 Equivalent-mutants registry

「真に kill 不可能 (equivalent mutant)」と判定して suppression コメント (`// Stryker disable Regex`)
を入れている箇所のリスト。各エントリには **suppression を解除するための条件** を明記。

| File | Line | Mutator | 等価判定の根拠 | 解除条件 |
|---|---:|---|---|---|
| `atlassian.ts` | host strip | Regex (`^https:\/\/` 中の `^` 削除) | `parseAtlassianToken` が https:// prefix を上流で強制 | parseAtlassianToken の上流バリデーションが緩んだ場合 |
| `oauth.ts` | base64url | Regex (`=+$` vs `=$`) | 16-byte (state) と 32-byte (verifier) のみ feed、両者とも = padding 1 | base64url が新たな buffer size を受け入れた場合 |
| `oauth.ts:96` | LogicalOperator (`process.env.X ?? ''`) | env var unset テスト時のシグネチャが固定 | OAUTH_CONFIGS shape test が `clientId === ''` を assert | プロダクション ENV を test setup で stub する場合 |

**運用ルール**:
1. equivalent と判定する前に「kill するための test を 1 つ書く」ことを試す
2. block-form コメントで suppress、レビュアーが registry に追加
3. **解除条件が満たされたら自動で suppress 解除** (将来コードに条件チェックを足す案あり)

### 5.3 ROI maximization (Phase 5)

精度が 90%+ に乗ると **kill 単価が急増** する (diminishing returns)。Phase 5 は
**「次に何を kill すべきか」を機械が決める** ことで dev 時間 ROI を最大化:

```mermaid
flowchart TB
  REPORT["reports/mutation/mutation.json<br/>(stryker output)"]
  SCORE["ROI scoring<br/>(impact × 1/coverage + file-bonus) / cost"]
  TOP["Top-N ranked targets<br/>(markdown, PR-pasteable)"]
  PATTERN["Per-mutator pattern hint<br/>(test scaffold suggestion)"]
  REPORT --> SCORE
  SCORE --> TOP
  SCORE --> PATTERN
  TOP --> DEV["開発者: 上位から順に kill"]
  PATTERN --> DEV
  DEV --> REPORT
```

#### `npm run mutate:next` (`scripts/suggest-next-kill.cjs`)

Stryker JSON レポートを読み、生存 mutant 全件に **ROI score** を付与:

```
ROI = (mutator-impact × 1/coveringTests + fileBonus) / killCost
```

- **mutator-impact**: ConditionalExpression/LogicalOperator (10) > MethodExpression (7) >
  Regex (5) > ObjectLiteral (4) > ArrayDeclaration (3) > StringLiteral (2)
  — 振る舞いを支配する mutator ほど高い
- **1/coveringTests**: 既存 test が少ない mutant ほど焦点を絞った kill test を書きやすい
- **fileBonus**: スコア最低 1/3 のファイルに +3、中位 +1 — floor を上げる kill を優先
- **killCost**: behavior mutator (新規 test 必要) は 2、StringLiteral 等 (assertion 追加のみ) は 1

#### Output (例)

```bash
$ npm run mutate:next -- --top=5
| # | ROI | File:line | Mutator | Suggested pattern |
|--:|----:|-----------|---------|-------------------|
| 1 | 7.00 | oauth.ts:278 | ObjectLiteral → `{}` | Assert specific properties... |
| 2 | 5.00 | ollama.ts:323 | StringLiteral → `""` | Assert exact string value with .toBe... |
...
```

各エントリには **per-mutator test pattern hint** が付き、開発者が「どんなテストを書けばよいか」を即座に理解できる。

#### ROI 評価メカニズム全体像

| Phase | 仕組み | 目的 |
|---|---|---|
| Phase 1-3 | Pure helper extract → integration test → E2E | 構造的 testability 確保 |
| **Phase 4** | **Stryker break ratchet (90%) + equivalent registry** | **regression-proof で precision を永続化** |
| **Phase 5** | **`mutate:next` が ROI ranked target を提示** | **dev 時間あたりの精度向上を最大化** |

**API 接続契約は別途 Phase 6 で deferred** — `suggest-next-kill.cjs` 自身は完全にローカル
分析 (mutation.json を読むのみ)、外部 API 呼び出しなし。将来的に CI からの自動 PR 起票
(GitHub API 経由で「kill これ」の issue 自動作成) を導入する場合の差し込み口は
`scripts/suggest-next-kill.cjs` の出力 (markdown) を消費する形で後付けする。

### 5.5 変異検査の範囲と内訳

**この節は 2026-09-01 まで「total 415, mutation total 90.41 / covered 91.81」という
見出しと、9 ファイル時代の per-file 表を抱えていた** —— しかも同じテストファイルが
2 度ずつ、別々のスコアで並んでおり、表そのものが自己矛盾していた。手で写した内訳は
必ずこうなるので、**per-file の数はここに置かない**。

per-file の kill / survived / no-cov / ignored / invalid は `docs/QUALITY.md` が
Stryker の JSON レポート (reports/mutation 配下の生成物) から機械生成して持つ
(`npm run quality:report`)。
Stryker の対象 (`stryker.config.json` の `mutate`) は **420 ファイル**。
2026-10-26 に `renderer/data` の `aegisLang` と `aegisLangSafety` の 2 モジュール (外へ何も出さない小さな言語の実行系と、実行前の安全の走査・規則ベースの修復の提案 —— Python の原型 AegisLang の考え方だけを移した純ロジック) を足した —— 1 度目の測定は **88.65% (生存 154)** で、生存の大半は利用者に見せる日本語の断りの文を値で主張していない物 (文面を空にしても検査が落ちない) と、走査の上限の添字の等価変異だった。文面を全件そのまま留める検査と、境界・状態の検査を足し、等価な添字は走査の形ごと消して (sticky 正規表現・`indexOf`・`split` と `map`)、**100.00% (Killed 1,286 / 生存 0 / 未到達 0)**。残した 2 つの `Stryker disable` は理由つき (収束しない入力への保険の周回上限・空の編集を適用しても変わらない最適化)。
2026-10-07 (パス 506) に `src/renderer/components/useDialogFocus.ts` (dialog の焦点の道 —— 開いたら印の操作子へ・Esc で閉じる / 取り消す・
消えたら押した物へ戻す) を足した —— push した直後の CI で `mutateScopeCensus` が「同名の検査が在り 100 行以上なのに `mutate` の外」と
名指ししたので、`audit:mutate-changed` で 62 変異体を測り (1 度目は **90.00% / 生存 6** —— `aria-disabled` を無効と読む 4 件・操作子の無い窓の `?.focus()`・省いた `returnTo` —— どれも「宣言した契約に標本が無い」だったので標本を 6 件足し、2 度目は **100.00% (Killed 60 / 生存 0 / 未到達 0・計装 62 のうち表に載らない 2 件は `ignoreStatic` が外した static 変異体と見ている)**) 載せた。
2026-09-27 (パス 493i) に `src/renderer/keyIntent.ts` (Enter / Escape を「意図」として読む口 —— 変換中の打鍵を送信・取り消しと読まない) を
**整合性チェーンの保護対象へ入れる**のと同時に足した (保護対象の `src/renderer/security/LockScreen.tsx` が読むので閉包の規則で入る)。
1 度目で **100.00% (生存 0 / 未到達 0)**。
2026-09-27 (パス 493d) に `src/shared/advisorQuestionLimits.ts` (有料 API へ送る質問の判定 —— 天井・CR/LF・銘柄の母集団・
断りの文) を**整合性チェーンの保護対象へ入れる**のと同時に足した (保護対象は変異検査に載せる —— `lint:mutation-scope` の逆向き)。
1 度目で **100.00% (Killed 29 / 生存 0 / 未到達 0)**。
2026-09-26 (パス 489) に `src/renderer/data/persistedShape.ts` (保存した会話履歴ほかを欄ごとに読む口) を足した ——
1 度目は **98.46% / 生存 1** で、生存は `typeof item.role !== 'string'` を消す**等価**の変異体だった (許可リストは
文字列なので、非文字列の `role` は型を見なくても一致しない)。同じ行の本物の 2 つまで黙らせる行の pragma は使わず、
型の検査を持たない形へ直して非文字列の `role` の標本を足し **100.00% (Killed 60)** を測ってから載せた。
2026-09-26 (パス 482) にベスト3 の 3 本 (`src/renderer/data/bestAnswers.ts` /
`src/renderer/data/bestAnswersJob.ts` / `src/renderer/data/assistantProviders.ts`) を足した —— 標準の手順で 773 変異体・**100.00%** (時間切れ 1 は
`for (;;)` の本体を空にした本物の無限ループ) を測ってから載せた。
2026-09-12 (パス 178) に `src/shared/inputCeiling.ts` を足した —— パス 167 / 168 / 172 / 174 / 175 が
「切ったのか、送らなかったのか」の言い分けをこの 3 関数に寄せた結果、**実装 18 モジュール・
呼び出し 23 か所 (画面の断り書きは 16 個) と検査 6 本が同じ判断を読む**ようになったのに、
測っていなかった (2026-09-12 実測。数え方は `docs/REMAINING_WORK.md` のパス 178 の節が
コマンドごと持つ —— **ここもそこも機械が検算していない手書きの数**である)。
載せる前に変異体 12 個を 1 つずつ手で当てて全部死ぬことを見た
(部分 Stryker の許可が無いので、実測は週次 `mutation.yml` が初めて出す)。
2026-09-12 (パス 181) に `src/shared/atlassianLinks.ts` を足した —— Atlassian のリンクの形と
`encodeURIComponent` の判断を **3 か所 (main / ブラウザ版 / 画面) が読む**ようになったので、
同じ理由で測る。変異体 5 個を手で当てて全部死ぬことを見た。
**その過程で自分の道具に欠陥を見つけた**: 変異を当てる script が vitest の出力から
「Tests N failed」を読む形だったため、**構文として壊れた変異 (`no tests` で止まる) を
「0 件失敗 = 生存」と読んだ**。0 件失敗と「検査が 1 本も走っていない」は別である。

#### 点数の定義 (分母に何を入れないか)

Stryker のスコアは **`Ignored` と評価不成立 (`RuntimeError` / `CompileError`) を
分母から外す**。有効な変異は `Killed + Timeout + Survived + NoCoverage` だけ。

**生きた数はここに書かない** (それが今回の腐り方だった)。下の列は
2026-09-01 に食い違いを見つけたときの実測で、履歴として置いてある。
現在値は `docs/QUALITY.md` が毎回機械生成する。

| 種別 | 発見時 (2026-09-01) の実測 | 分母 |
|---|---:|---|
| `Killed` + `Timeout` | 27,282 | 入る (分子) |
| `Survived` | 0 | 入る |
| `NoCoverage` | 0 | 入る |
| `Ignored` (`Stryker disable`) | 8,071 | **外れる** |
| `RuntimeError` (test runner が落ちた) | 6 | **外れる** |

`scripts/quality-report.cjs` はここを取り違えて `Ignored` も分母に入れており、
**同じ 1 つのレポートから Stryker が 100.00%、`docs/QUALITY.md` が 77.16% を出していた**
(2026-09-01 に修正)。しかも ARCHITECTURE の TL;DR は出典として `docs/QUALITY.md` を
名指ししながら 100.00% と書いており、出典と 23 ポイント食い違ったまま緑だった ——
出典を名指しすることと、その出典と一致していることは別である。今は
`npm run lint:docs` が TL;DR の 2 行を `docs/QUALITY.md` と突き合わせる。

外れる 2 種はどちらも「測っていない」であって「緑」ではないので、台帳で押さえる:

- `Ignored` の範囲 → `npm run lint:mutation-scope` (広い `Stryker disable` の一覧と
  `MUST_MEASURE`。§1 の「『測っていない』は『緑』ではない」を参照)
- 評価不成立 → `docs/QUALITY.md` が件数とファイル名を毎回書き出す。**0 でなければ
  その変異体は一度も評価されていない**ので、スコアが 100% でも盲点が残っている。
  **現在は 0**（下の 6 件を直した後の全掃引で確認: 246 ファイル / 有効 27,447 /
  生存 0 / 未到達 0 / 評価不成立 0）。

#### 評価不成立が出たときの読み方 (2026-09-01 の 6 件)

6 件はすべて**無限ループを止めているガード**の上に載っていた。ガードを外す変異体は
「間違った答え」ではなく **push し続けてメモリを食い尽くしプロセスが死ぬ** ため、
Stryker は Killed ではなく RuntimeError と分類し、分母から落としていた。

| 場所 | ガード | 外した変異体の壊れ方 |
|---|---|---|
| `src/renderer/data/cloudBackup.ts` `planChunks` | `chunkSize <= 0` | `length` が 0 のまま `while (offset < size)` が回り続ける |
| `src/shared/depreciation.ts` `decliningBalanceScheduleStrict` / `compareMethods` | 年数 | `usefulLife = Infinity` で行を作り続ける |
| `src/renderer/hooks/useServiceData.ts` | `window.serviceHub?.` | 例外が unhandled rejection として外へ出る |

直し方は 3 つとも同じ形 —— **壊れ方を「死」から「間違った答え」に変える**:

- `planChunks`: ループ内に前進の不変条件を置き、**ガードとは別の文言**で throw する
  (同じ文言だと `toThrow(/chunkSize/)` がどちらでも通り、変異体が生き残る)。
- 償却: 年数ガードを兄弟関数と同じ `isSchedulableLife` (上限 100 年) に揃え、
  ループ上限も `Math.min(usefulLife, MAX_SCHEDULE_YEARS)` で構造的に有限にした。
  **上限判定は 4 つある組み立て関数のうち 2 つにしか入っていなかった** ——
  2026-08 の「描画スレッドを固めない」修正が残り 2 つを覆っていなかった。
- `useServiceData`: マウント側の IPC reject に受け皿を付けた (同じファイルの
  `refresh` には最初からあった)。`?.` の変異体は受け皿を通ると観測差が無くなるので、
  RuntimeError ではなく**宣言された `Ignored`** になる。黙って外れるより台帳に載る。

### 5.6 Property-based fuzz (`src/main/__tests__/property.test.ts`, 29 tests, 約 5,000 trials)

| 対象 | 不変条件 | 試行数 |
|---|---|---:|
| `parseFrontmatter` | 任意 string で例外なし、出力 object | 200 |
| `parseSecurityKeys` | 任意 string で例外なし、shape 保持 | 200 |
| `parseAtlassianToken` | https URL で trailing `/+` 除去 | 200 |
| `generatePkce` | verifier/challenge 形状不変 | 100 |
| `buildAuthorizeUrl/Token/RefreshBody` | URL の必須パラメータ存在 | 600 |
| `tokenResponseToSet` | expiresAt 単調性 | 200 |
| `buildChannelPermalink` | host pin (slack.com) | 200 |
| `redactSecrets` | 6 シークレットパターン全 redaction | 600 |
| `isAllowedEndpoint` | 700 ランダム URL で write-side / non-loopback reject | 300 |
| `isSafeModelName` | 400 ランダム名で shell metachars / `..` / 制御文字 reject | 400 |
| `isSafeSkillName` | path traversal / `/` / `\` / NUL / 先頭 `.` reject | 500 |
| `isSafeHeaderValue` | CR / LF / NUL reject、clean は accept | 400 |

---

## 6. 配布パイプライン (chunked AppImage)

```mermaid
graph LR
  subgraph "Build (release.yml on v* tag)"
    B1[npm run build]
    B2[electron-builder<br/>→ release/*.AppImage]
    B3[split -b 30M<br/>→ dist-chunks/part-00..03]
    B4[sha256sum →<br/>scripts/assemble-appimage.sh]
  end
  subgraph "User machine"
    U1[git pull]
    U2[scripts/assemble-appimage.sh]
    U3["cat dist-chunks/part-* > AppImage"]
    U4[sha256 verify]
    U5[chmod +x]
    U6[./service-hub.AppImage]
  end
  B1 --> B2 --> B3 --> B4
  U1 --> U2 --> U3 --> U4 --> U5 --> U6
```

---

## 7. モジュール責任分担 (class 図)

```mermaid
classDiagram
  class IpcHandlers~main.ts~ {
    +app:getVersion()  : main.ts:99
    +app:openExternal(url) : main.ts:100
    +secrets:set(id, token) : main.ts:117
    +secrets:clear(id) : main.ts:123
    +secrets:list() : main.ts:127
    +fetch:snapshot(id) : main.ts:129
    +action:invoke(id, action, payload) : main.ts:162
    +oauth:isSupported(id) : main.ts:199
    +oauth:authorize(id) : main.ts:203
    -safeErrorMessage(err) : main.ts:37
  }

  class SecretsStore~secrets.ts~ {
    +setToken(id, token) : secrets.ts:468
    +getToken(id) : secrets.ts:549
    +clearToken(id) : secrets.ts:554
    +listConfiguredServices() : secrets.ts:576
    +setOAuthTokens(id, ts) : secrets.ts:681
    +getOAuthTokens(id) : secrets.ts:716
    +getValidToken(id) : secrets.ts:768 ~auto-refresh~
  }

  class OAuthHelper~oauth.ts~ {
    +OAUTH_CONFIGS : oauth.ts:220
    +isOAuthSupported(id) : oauth.ts:249
    +generatePkce() : oauth.ts:276
    +buildAuthorizeUrl() : oauth.ts:278
    +buildTokenExchangeBody() : oauth.ts:313
    +buildRefreshBody() : oauth.ts:322
    +tokenResponseToSet() : oauth.ts:351
    +authorize(config) : oauth.ts:585 ~loopback HTTP~
    +refresh(config, tokens) : oauth.ts:636
    -listenForCallback(state) : oauth.ts:599 ~Host pin~
  }

  class ServiceIdGuard~shared/serviceId.ts~ {
    +SERVICE_IDS : tuple of 22
    +isServiceId(v) : v is ServiceId
  }

  class FetchUtils~clients/types.ts~ {
    +limitedFetch(url, init, ctx) : Response
    +readCapped(res, ctx) : string
    +jsonFetch~T~(url, init, ctx) : types.ts:46
    +FetchError : types.ts:24
    +redactSecrets(text) : types.ts:37
  }

  class Client~clients/&lt;svc&gt;.ts~ {
    <<interface>>
    +fetcher(FetchContext) : Promise~Snapshot~
    +ACTIONS : ActionMap
  }

  %% 版と名前の 3 判定は shared/ollama.ts に在り、clients/ollama.ts は再 export だけ
  %% (2026-09-12 パス 180 —— 図は clients の行番号を指していた)。
  class OllamaGuards~clients/ollama.ts~ {
    +ALLOWED_ENDPOINTS : Set : ollama.ts:62
    +isAllowedEndpoint(url) : ollama.ts:92
    +isSafeModelName(name) : src/shared/ollamaCore.ts:204
    +compareOllamaVersions(a, b) : src/shared/ollamaCore.ts:236
    +isVersionSafe(v) : src/shared/ollamaCore.ts:269
    +buildWarnings() : shared/ollama.ts (台帳 OLLAMA_ADVISORIES)
    -withTimeout(f, url, init) : ollama.ts:123
  }

  class SkillsGuards~clients/skills.ts~ {
    +isSafeSkillName(id) : skills.ts:367
    -readSkillBody(id) : skills.ts:373 ~containment check~
  }

  class GmailGuards~shared/rfc2822.ts~ {
    +isSafeHeaderValue(v) : src/shared/rfc2822.ts:22
    +buildRfc2822(to, sub, body) : src/shared/rfc2822.ts:28 ~refuses CRLF~
  }

  IpcHandlers ..> ServiceIdGuard
  IpcHandlers ..> SecretsStore
  IpcHandlers ..> OAuthHelper
  IpcHandlers ..> Client
  Client ..> FetchUtils
  Client ..> OllamaGuards
  Client ..> SkillsGuards
  Client ..> GmailGuards
  SecretsStore ..> OAuthHelper : refresh expired
```

---

## 8. 不変条件と自己検証

### 8.1 不変条件 16 個 (PR で違反したら fail)

| # | 不変条件 | 回帰テスト / 検証箇所 |
|---|---|---|
| 1 | Renderer は Node API を直接呼ばない (必ず `window.serviceHub` 経由) | BrowserWindow 設定 (`src/main/main.ts:42-48`) |
| 2 | Renderer に raw token は届かない (`secrets:list` は ID のみ) | `listConfigured` `src/preload/preload.ts:35` |
| 3 | IPC で受けた serviceId は indexing 前に `isServiceId()` 検証 | **`lint:ipc-handlers`** (2026-08-22 追加。それまでの回帰テスト欄は `isServiceId` **自体**の検査 4 件で、各ハンドラが呼んでいるかは誰も見ていなかった) + `src/shared/__tests__/serviceId.test.ts` 4 件 |
| 4 | Error message は `safeErrorMessage()` / `redactSecrets()` 経由 | property fuzz 600 試行 (`src/main/__tests__/property.test.ts`) |
| 5 | 外部 URL を OS へ渡す扉は 2 つ (`app:openExternal` と新窓ハンドラ)、**どちらも同じ関門**を通る — http(s) 限定。**加えてプラットフォームが自分で辿る出口** (アンカーの属性) も同じ関門を通る (パス 298。それまで 2 本が台帳の生の値を属性に置いており、React のクリック handler で打ち消しても中クリックや右クリックの「新しいタブで開く」は関門の外だった) | `EXTERNAL_URL_SCHEMES` `src/shared/externalUrlGate.ts:100` + `src/shared/__tests__/externalUrlGate.test.ts` 37 件 (扉の数を数える検査を含む) + `src/shared/__tests__/followableUrlCensus.test.ts` 6 件 (動的な属性の母集団・両方向) |
| 6 | fetcher / action の URL path 動的部分は `encodeURIComponent` | **`lint:url-encoding`** (2026-08-22 新設。それまで機械検証は無く、各クライアントの個別テストだけだった) + `github.test.ts`, `wordpress.test.ts`, ... |
| 7 | Ollama ページのクライアント (main の ollama.ts) は `127.0.0.1:11434` 以外には接続しない (AI ハブの Ollama プロバイダは利用者の設定で決まる —— §3.3 の行と `lint:network-targets` の台帳) | `ollama.test.ts` `only ever hits 127.0.0.1:11434` |
| 8 | Ollama は `/api/pull|create|push|copy|delete|blobs|upload` を呼ばない | `ollama.test.ts` `isAllowedEndpoint` + property fuzz 700 試行 |
| 9 | `dangerouslySetInnerHTML` / `eval` / `new Function` 禁止 | `lint:forbidden` (24 パターン・自己検査つき)。§8.2 には最初から書いてあったのに、この欄だけ手作業の grep audit のままだった |
| 10 | Skill name は path traversal を含まない | `skills.test.ts` + property fuzz 500 試行 |
| 11 | Gmail `to` は CR/LF/NUL を含まない | `rfc2822.test.ts` (shared の 1 つ) + `gmail.test.ts` + property fuzz 400 試行 |
| 12 | OAuth callback の Host ヘッダは loopback のみ | `isLoopbackHost` `src/main/oauth.ts:408-413` |
| 13 | secrets.json は ≤ 1 MB かつ plain object | `MAX_STORE_SIZE` `src/main/secrets.ts:46` / `parseStore` `src/main/secrets.ts:93-115` |
| 14 | 新規 client は `LIVE_FETCHERS` (`src/main/clients/index.ts:81-90`) / `SERVICES` (`src/renderer/services.ts:118`) 両方に登録 | scaffold script + `lint:test-coverage` |
| 15 | ブラウザ権限は**既定で拒否** — 許すのはクリップボードの 2 つだけ (Electron の既定は全部承認) | `ALLOWED_PERMISSIONS` `src/main/main.ts:65` + `src/main/__tests__/mainWindow.test.ts` 「権限要求 — 既定は拒否、クリップボードだけ許す」24 件 |
| 16 | PR で `npm run typecheck && npm test && npm run verify:arch` が green | CI (`.github/workflows/ci.yml`) |

### 8.2 自己検証スクリプト群 (4 mechanism × CI gate)

doc 上の主張をすべて **mechanical CI gate** に格上げ。`npm run verify:all` で一括実行。

| Script | コマンド | 役割 |
|---|---|---|
| `scripts/verify-architecture.cjs` | `verify:arch` | `file:line` 参照 + ライブメトリクスの検証 (数は冒頭の要約が持つ — ここに写すと 3 つ目の数字になる) |
| `scripts/lint-forbidden-patterns.cjs` | `lint:forbidden` | invariants #5, #7-#9 を grep-codify (eval / dangerouslySetInnerHTML / shell.openExternal misuse / window.open / 未秘匿のエラー本文 / エスケープの再実装 / Ollama write-side endpoints) |
| `scripts/lint-network-targets.cjs` | `lint:network-targets` | **送り先ホストが変数で決まる通信**を双方向台帳で管理 (新規は fail / 直したら消す) |
| `scripts/lint-url-encoding.cjs` | `lint:url-encoding` | invariant #6 を機械化。通信呼び出しに渡る URL の authority より後ろに生の `${…}` があれば fail (束縛時の `encodeURIComponent` も認める)。ホストは `lint:network-targets` の担当、画面に出すリンクは #5 の担当。**authority の中の `${…}`** (ホストの位置に第三者の応答の値) は 3 つのどれも見ていなかったので、`src/shared/__tests__/hostInterpolationCensus.test.ts` が台帳制 (両方向) で持つ (パス 324) |
| `scripts/check-import-boundaries.cjs` | `lint:imports` | invariants #1, #14 を import graph で codify (renderer↛main, renderer↛node-builtin, type-only は exempt) |
| `scripts/cross-doc-consistency.cjs` | `lint:docs` | 複数 doc が同じ事実 (22 services / 11 IPC / 3 OAuth / service list) で一致することを確認 |
| `scripts/lint-test-coverage.cjs` | `lint:test-coverage` | SERVICE_IDS 全件に `<id>.test.ts` が存在、ACTIONS 全 action 名がテストで quoted-string として登場 |
| `scripts/lint-repo-size.cjs` | `lint:repo-size` | 追跡ファイルの大きさに**天井**を置く (1 ファイル 12MB / 追跡合計 120MB —— 2026-10-07 までは 80MB で、生成物ではなく記録 3 本と検査の増え方で当たった・85% で警告のみ)。`verify:arch` の追跡行数は**下限**なので膨張を捕まえない。履歴に入った blob は後から追跡を外しても消えず、消すには全 SHA の書き換えと GitHub Support の gc 依頼が要る (`docs/GIT_HISTORY_SHRINK.md`) ため、入れる前に止める |

#### verify:arch (`scripts/verify-architecture.cjs`)

1. **ファイル存在**: すべての ref のファイルが repo 内にある
2. **行範囲**: 行番号がファイルサイズに収まる
3. **シンボル局所性 (strict)**: doc が名前を挙げているシンボル (例 `isServiceId`) が
   **cited line から ±15 行以内に存在する**。drift した場合は実際の行番号を出力。
4. **ライブメトリクス**: doc の数値 (サービス数・IPC ハンドラ数・変異検査の対象数ほか) を **実コードから再計算** して一致確認 (具体的な数は下の metrics 表が持つ — ここに写すと腐る)

### 8.3 オントロジー —— 語彙・facet・法則を機械可読にした台帳 (2026-09-19 · パス 321)

320 パスで学んだ規則は、それまで CLAUDE.md / SESSION_HANDOFF / 各ゲートの docblock に**散文として**散っていた。
散文で述べた規則は落ちない (このリポジトリが繰り返し直してきた形) ので、規則そのものを `src/shared/ontology/` の
4 層に置き、実物に当てる検査と生成物を付けた:

| 層 | 置き場 | 述べていること | 実物に当てる機械 |
|---|---|---|---|
| 層とビルド | `src/shared/ontology/vocabulary.ts` (`ZONES` / `BUILDS`) | main / preload / renderer / shared の信頼の上限・import してよい層・node の可否・出荷されるビルド | `ontologyLaws.test.ts` が `scripts/check-import-boundaries.cjs` の `ALLOW` と一致することを留める |
| 実体クラス | 同 (`ENTITY_CLASSES`) | service / bridge-method / store / egress-site / url-door / surface / limit / parameter / knowledge-dataset / gate / census / protected-file / harness / document / workflow —— **一覧はどこに在り、それを実物と突き合わせる機械は何か** | 台帳と機械のパスが実在することを検査が留める |
| facet 行列と公理 | `src/shared/ontology/serviceFacets.ts` | サービス 1 つの性質は 7 つの台帳に分かれて宣言されている (配置 / 出所 / 資格情報の読み手 / local / OAuth / action / 士業)。台帳が区画を跨ぐのは設計なので 1 つに畳めず、代わりに **facet の間の関係を公理 10 本**で述べる (例: 出所が remote なら取得は資格情報を読む・ブラウザ版の action はデスクトップ版の部分集合・デスクトップだけの action は種類つきの台帳にちょうど載る) | `ontologyFacets.test.ts` が 76 サービスの実物 (`src/__tests__/ontologyFacts.ts` が台帳から集める) に当てる。例外は理由つきで双方向 |
| 法則と執行者 | `src/shared/ontology/laws.ts` (`LAWS` · 9 家系) | 「何を守るか」「どのパスで学んだか」「何がそれを守っているか (gate / test / harness / chain / type / ci / prose)」 | `validateLawLedger` が執行者のパスと npm script の実在を留め、**執行者が散文だけの法則**は文書の別節に集める (3 本) |

生成物 `docs/ONTOLOGY.md` は `npm run ontology:md` (`scripts/build-ontology-md.cjs` —— esbuild の `.ts` require hook。`new Function` は使わない) が
語彙と実物から組み、`ontologyDoc.test.ts` が「committed == 再生成」と「法則・実体クラス・公理・サービス id の網羅」を留める
(出力に日付や時刻は入れない —— 入れると再生成のたびに変わる)。

**公理と法則を実物に当てて出た欠落 (パス 321 で閉じた物):**

- `desktop-only-is-the-difference` —— shopify の 7 つの同期 action がデスクトップ版にだけ在るのに、種類つきの台帳 (`DESKTOP_ONLY`) に載っていなかった (`dead-action` として登録)。
- `shared/api/*.ts` の**書き込み**は 13 経路のうち 2 (MS365) しか通っておらず、残り 11 は main と `src/renderer/data/saasWriteWeb.ts` に写しが 1 つずつ在った。github / notion / slack / wordpress / canva / drive / calendar / gmail / cloudflare ×2 / atlassian / security ×2 の全 13 経路を `checkX` → `xInit` → `parseCreatedX` の共有の形へ寄せた (§3.2 / §3.3 の行がその在処を指す)。畳む途中で見えた差: slack の `ts` の無い ok:true を main だけ '' に倒していた・cloudflare の封筒の条件が main は falsy / ブラウザ版は `!== true`・atlassian の Basic 認証が main は Buffer / ブラウザ版は `btoa` (多バイトの email はブラウザ版だけが投げる)。RFC 2822 の組み立て (`buildRfc2822`) と資格情報の解析 (`parseSecurityKeys`) は**判定の双子**そのものを `src/shared/rfc2822.ts` / `src/shared/api/security.ts` へ畳み、パリティ検査は同一性 (`===`) の検査へ。
- `safety-limits-not-parameters` の裏側 —— 上限 114 のうち 2 つ (`MAX_RENDER_ERROR_CHARS` / `MAX_STOCK_ADVISOR_RATIONALE_CHARS`) はどの検査からも名前で参照されていなかった (数字の 160 / 400 は検査に在った)。`limitCoverageCensus.test.ts` が母集団を実装から導いて双方向に留める。
- 副産物: `lint:network-targets` の「URL らしさ」の門が `${creds.site}${JIRA_ISSUE_PATH}` (変数のホスト + **定数の経路**) を「URL ではない」と落としていた —— 経路をリテラルから定数へ寄せる refactor が、そのまま監視の外へ出る形。門を広げ、self-test と `networkTargetWitness.test.ts` に標本を置いた。

### 事業・数値の手入力 (全画面共通)

自動計算に載らない数字 (会計ソフト未連携・締め前の速報値・事業計画上の目標値) を
**どの画面でも**足せるようにしてある。入口は `components/ManualDataSection.tsx` 1 つで、
`App.tsx` が現在の画面の後ろに 1 回だけ描く。**画面ごとに貼らない** — 貼って回ると
必ずどれか 1 つが漏れるし、サービスを足すたびに忘れるため。

保存先も画面ごとに分けず、レコードが `scope` (サービス id) を持つ (`data/manualData.ts`)。

| 種類 | collection | どの画面で使えるか |
|---|---|---|
| 任意項目 | `manual-metrics` | **全 74 画面**。アプリが計算しない数字を足す |
| 置き換え | `manual-overrides` | 一覧 (allowlist) を持つ画面だけ (`overview` 45 / `sales` 3 / `kpi` 8 / `real-estate` 5 / `mutual-funds` 4 項目) |
| 事業 | `business-units` | 全画面で共有。任意項目の付け先になる |

外部 API の値を「置き換え」の対象にしないのは、取得元を書き換えたことにすると
**次の取得で黙って戻る**ため。そういう数字は足す側で表す。置き換えは
allowlist のパスだけを受ける — 任意のパスを書けると `__proto__` のような区間を
渡されたときに困る (`catalogFor` も `Object.hasOwn` で確かめてから引く。
`CATALOGS[scope] ?? []` だとプロトタイプ側の値が一覧として返る)。

上書きは**表示の置き換えであって再計算ではない**。売上を手で置いても営業利益率は
自動値のままで、`staleDerived` が「手入力から計算されるのに自動値のままの指標」を
返すので画面が注意を出す。どの派生値をどう直したいかは利用者にしか決められない。

事業を消しても数値は消さない。消えた事業に紐づく数値は「事業の指定なし」として
表示する — 分類を変えただけで帳簿が消えるのはおかしいため。

**保存の尺度と表示の尺度が違う数値は一覧に載せない。** 不動産の入居率は 0〜1 で
保存し画面には % で出すので、そのまま置き換え欄に出すと利用者は画面の数字 (80) を
打ち、保存側は 80 倍で受け取る。単位を増やして誤魔化すより、置けないものは
置けないままにしてある。

`useCollection` は同じ collection を見ている hook 同士へ変更を知らせる
(`subscriberSet` + `notifyCollection`)。instance ごとに records を持つので、
これが無いと**画面共通の入力欄が保存しても、その値を使うページは古いまま**になる。
入力欄には「手入力」と印が付くのに画面の数字が変わらないという、いちばん
分かりにくい壊れ方をする (2026-08 に実測)。

**断られた読み書きは、入口が 1 本の経路へ写す** (`data/deviceStoreFailure.ts`)。
対象は**同じ端末の同じ容量を分け合う 3 つの保管庫**で、文面の主語だけが変わる ——
`records` (業務レコード) / `files` (書き出した書類の実体 = `library/library.ts`) /
`settings` (端末ごとの設定 = `network/proxy.ts` のプロキシ設定と `fs/fsa.ts` のフォルダ handle)。
`useCollection` の `add` / `addMany` / `edit` / `remove` は失敗を `save` / `delete` として
報せてから投げ直し、`reload` は `read` として報せる (こちらは**投げない** —— マウント
effect と他 instance からの通知は戻り値を受け取らないので、投げても誰も気付けない)。
`pages/LibraryPage.tsx` は一覧・1 件・削除・全件削除の 4 か所を `files` として報せる。
画面側は `components/DeviceStoreFailureBanner.tsx` が内容領域の先頭で最後の 1 件を出す。

**資格情報の一覧も同じだった** (2026-09-06)。main の `listConfiguredServices` は
`readStore()` が返す `{}` の鍵を数えており、ブラウザ版の `listConfigured` は
`catch { return []; }` だった —— どちらも**読めなかったことを「1 件も登録されていない」と
名乗る**。画面は 76 サービスすべてに「トークン未設定」を出すので、利用者の自然な次の手は
**API キーの再入力**で、それは `setToken` が (正しく) 断るので徒労に終わる。
`readStoredToken` は既に `absent` / `undecryptable` を分けていたが、**保管ファイルが
読めない場合は `absent` に化けていた** —— `readStore` の `{}` に鍵が無いためである。
今は `store-unreadable` を名乗り、`fetch:snapshot` / `action:invoke` はその理由を出す
(「トークン未設定」は `absent` のときだけ)。一覧は両ビルドとも投げ、`useServiceData` が
`settings` として経路へ写す (橋がまだ無いだけのときは `?.` が短絡するのでここへ来ない)。

**設定の 2 つは「未設定」と「確認できない」を分ける** (2026-09-06)。`network/proxy.ts` の
`readStoredProxyConfig` と `fs/fsa.ts` の `loadFolderHandle` はどちらも
`catch { return null; }` で開けないことを飲み込んでおり、その `null` が
(a) 設定画面の**「未設定」の札**、(b) ブラウザ版の**「設定で URL を登録してください」**、
(c) `fs/folderMirror.ts` の `off` (警告を出さない側) になっていた ——
**登録した本人に登録し直させ、共有シークレットを打ち直させた末に同じ所で失敗する**。
`folderMirror` は「読めないのは `off` ではなく `failed`」と決めて書いてあったが、
**差を消していたのは 1 つ下の層**なので、その分岐には決して入らなかった。
今は両方が投げ、`inspectStoredProxyConfig` が `unreadable` を返し、
設定画面は `確認できません` の札と理由を出す (`data-proxy-unreadable` /
`data-fsa-unreadable`)。`getProxyConfig` も飲み込まない ——
「未設定でも構わない」呼び出し側がその場で `.catch()` を書く。

**保管庫そのものが最後の 1 つだった** (2026-09-06)。ブラウザ版 `security/vault.ts` の
`status()` は `openDb()` の失敗と meta の読取失敗を**どちらも飲み込んで `uninitialized`**
を返しており、`LockScreen` はそれを見て「ようこそ — はじめての利用です」の画面
(新しいマスターパスワードを作る画面) を出していた。**トークンを預けている本人に
「はじめての利用」と告げる**ので、まず「消えた」と読める。しかもその画面は行き止まりで、
「作る」を押しても `initialize()` は同じ `openDb()` で転ぶか、meta が読めれば
「既に初期化されています」で断る (上書きはしない —— `initialize()` が自分で meta を
読み直すため)。今は `VaultStatus` に `unreadable` を足し、`status()` は開けない場合と
読めない場合の両方でそれを返す。`LockScreen` は**パスワード欄を出さない**専用の画面
(`data-vault-unreadable`) で、直せる 2 つの原因 (プライベートウィンドウ・保存領域が一杯) と
「もう一度確認」だけを出す。文面は `VAULT_UNREADABLE_TEXT` に置き、画面側の試験は
`importOriginal` で**本物を読み直す** (綴りを写すと、変えたときに鳴らない検査になる) ——
**ただしそれだけでは文面の中身を誰も見ていない**。定数と表示が同時に変わるので、どの断片を
削っても通る同語反復になっており、変異検査が 5 本の生存として鳴らした。約束は 5 つ
(確認できなかったこと・「はじめて」に見えることの訂正・原因 2 つ・押すボタンの名前) なので
5 つに分けて `src/renderer/security/__tests__/vault.test.ts` で個別に留め、順序の対照を 1 本置いた。

**媒体そのものを断られる場合は、また別だった** (2026-09-06)。ここまでの直しは
「開いたが読めない」を扱ってきたが、`localStorage` / `sessionStorage` は
**触れることが投げる** —— サイトデータをブロックしたオリジンで Chrome は
`SecurityError: Access is denied for this document.` を返し、プライベートモードでも
同じ形になる。`data/localWrite.ts` の冒頭は「書き込み禁止」を 3 つの現実の理由の
1 つとして数えているのに、**読みと消しの側は誰も見ていなかった** (実測: 読み 21 か所の
うち 3 か所が `try` の外)。踏んだ形は 3 つとも別である:

- `oauth/pkceSession.ts` の `clearPkceSession()` は 4 連の生の `removeItem`。2 つ目で
  投げると残りが残る —— **このファイルの不変条件が「作れなくする」と宣言している
  「3 つ消して 1 つ残る」形**で、残るのは `code_verifier` (RFC 7636 の秘密)。しかも
  呼び出しは `SettingsPage` の `finally` に在るので、投げると本当の失敗 (state 不一致
  = CSRF の疑い) を投げ替え、後続の `setBusy(false)` も飛ばして「交換中…」で固まる。
  今は**鍵ごとに受けて投げず**、消せなかった鍵名を返す。画面は `sweep()` の 1 か所で
  受けて `data-pkce-leftover` の札を出す (`sessionStorage` はタブ単位なので、打ち手は
  「このタブを閉じる」)。`savePkceSession` は置けた分を消してから投げ、`start()` が
  文面を出す —— `onClick={start}` は async なので、投げたままだと拒否が宙に浮き
  **画面には何も出ない** (押しても認可 URL が現れないだけ) だった。
- `data/recordEncryption.ts` の `loadMeta()` は `getItem` が `try` の上に在り、
  `isEncryptionEnabled()` が投げていた。それは `components/BackupPanel.tsx` の
  **描画中**に呼ばれるので、保存領域が怪しい端末に限って**控えを取り出す画面が
  消える** —— いちばん要るときに使えない。今は degraded に数えて `null` を返すので
  画面は生き、`assertMetaWritable()` が上書きを断って salt を守る。`clearMeta()` も
  素だった —— そこは**全レコードを平文に戻した後**なので、消せないまま黙って成功を
  返すと「暗号化が有効」と表示しながら平文を保存する。両方の事実を文面にして投げる。
- `data/emotionsWeb.ts` の `loadStore()` も同じ形で、拒否が degraded にならず生で
  抜けていた —— つまりこの端末では上書きを断る `loadStoreForWrite()` も、送信前の門
  `assertStoreWritable()` も働かなかった。

`src/renderer/__tests__/storageReadPolicy.test.ts` が「`getItem` / `removeItem` は
同じ関数の中で失敗を受ける」を走査で留める (書き込み側の
`src/renderer/__tests__/storageWritePolicy.test.ts` と対になる)。
判定は波括弧の入れ子で `try` の内側かを見るので、**素の呼び出し・`try` の中・
`catch` の中**の 3 標本で判定そのものを確かめてから使う。
**受けた後にどう扱うか**は `src/renderer/__tests__/storageReadLedger.test.ts`
(2026-09-17 · パス 310) が場所ごとに方針 (entrance / three-state / fold / abort) と理由で
留める —— `try` の中で `return []` と畳めば前者は通るので、2 つは対である
(パス 309 の銘柄のウォッチリストがそれだった: 書きの台帳は 2026-09-06 から在り、
読みには「投げないか」の走査しか無かった)。三状態と名乗る項は「読めなかった」を運ぶ語を
実際に持たなければならず、`fold` は失う物と失ってよい理由を書く。

**配色の選択** (2026-09-18 · パス 317) は `src/renderer/theme.ts` の 1 か所が持つ —— localStorage
`servicehub.theme` を入口 `readLocalString` / `writeLocalString` で読み書きし (読みの台帳は three-state:
読めなければ既定のライトで描いて設定画面が理由を言う・書きの成否も画面が言う)、'system' は
`matchMedia('(prefers-color-scheme: dark)')` で解いてから `<html data-theme>` に**解いた後の値だけ**を置く
(CSS 側に `prefers-color-scheme` を書かない —— ダークのトークン表 `:root[data-theme="dark"]` を 2 か所に
持たない)。既定はライトで、何も選んでいない利用者の見た目は OS がダークでも変わらない。
`src/renderer/__tests__/themeTokens.test.ts` がライトの色トークンとダークの表を両方向に照合し、部品の規則に
残る直書き色を台帳で留める (パス 317 では半透明の影と光輪の 10 件・**パス 322 から 0 件**: 影と光輪も
`--shadow-*` / `--focus-ring` / `--primary-shadow` のトークンで、ダークでは影も配色に合わせて変わる)。起動時は `main.tsx` が描画より先に適用し、実機の
`theme` suite (e2e) が「再読込しても解錠の前からダーク」と OS への追随を見る。

**デザインの選択と 3 列の構成** (2026-09-26) —— 見た目は**デザイン** (すっきり = 既定 / かわいい = パス 322 の
パステル) × **配色** (ライト / ダーク) の掛け合わせで、`styles.css` の `:root` の**トークン表 4 枚**
(`:root` / `:root[data-theme="dark"]` / `:root[data-design="cute"]` / `:root[data-design="cute"][data-theme="dark"]`・
この順) が持つ。デザインの選択は `src/renderer/theme.ts` の同じ入口で `servicehub.design` に置き、`<html data-design>`
に反映する (配色と同じく三状態の読み・書きの成否を画面が言う・起動時は `main.tsx` が**デザイン → 配色**の順に
描画より先に適用する —— `--bg` はデザインで決まるので、窓の下地と PWA の theme-color を先に誤らせない)。
形の違い (角・余白・飾りの記号・文字の太さ・浮いたカードか) も**表の値**にした —— デザインで分けた規則を別に
書くと、スマホ向けの media 規則と特異性でぶつかる。`src/renderer/__tests__/themeTokens.test.ts` が 4 枚を照合する (2 つのデザインの
ライトは同じ名前の集合・各デザインのダークはライトの色を漏れなく上書き・4 枚とも `color-scheme`・表の順序)。
広い画面 (`CHAT_DOCK_MIN_WIDTH` = 1200px 以上) の「すっきり」では、AI コンシェルジュが**サイドバーと画面の間の列**
(`<aside class="chat-column">`) になり、上部バーの「💬 チャット」で畳める (畳んだ状態は保存しない —— 保存先を
1 つ増やさない)。判定は chatDock の `shouldDockChat` **1 か所**で (2026-11-04 に旧画面のサイドバーとともに廃止。会話の列は村の殻が常に持つ)、App.tsx はその答えで
`.chat-docked` を付け、CSS は組の有無だけを読む (同じ幅を CSS にも書くと、ずれた幅で列だけが 2 列目に残る)。
それ以外 (かわいい・狭い画面) は右下の 🤖 から開く浮いた窓で、スマホの「すっきり」では下から出るシートになる。
**入口は常に 1 つ** —— 列のときは 🤖 を出さない。列の送信ボタンの読み上げ名は「コンシェルジュへ送る」で、
画面の「送信」と名前で区別できる (e2e は `getByRole('button', { name: '送信' })` で画面の送信を押す)。
jsdom の chatDock の検査 (廃止済み・matchMedia の代役で幅を動かす) と実機の `design` suite (座標で 3 列を測る・
窓の幅への追随・4 枚の表の特異性と順序を出荷した stylesheet の規則から読んだ期待値で見る・スマホのシート) が見る。

**文字色の対比** (2026-10-02 · パス 503) —— 文字色と地の色は **WCAG 2.x AA** (通常の字 4.5:1・大きい字 =
24px 以上、太字なら 18.66px 以上 は 3:1) を、4 枚の表 (すっきり / かわいい × ライト / ダーク) のどれでも満たす。
実測 (実機で描画済みの色・4 配色 × 全画面・約 8.9 万の文字要素) では、割った要素が **468 / 455 / 10,343 / 577**
(すっきり × ライト / すっきり × ダーク / かわいい × ライト / かわいい × ダーク) あり、かわいいのライトが半分近くを占めたのは
主役の字の白が淡いグラデーションの上で 2.1:1 だったため (サイドバーの全項目の記号・ホームの全ボタンの字)。
**表の対が合っていても、描く側が別の対を作っていた** —— 塗りの上に地の字を載せる・意味色の塗りの上に固定の白を載せる・
配色に追随しない面 (濃紺の盤・白い板・村の景色) の上にトークンの字を載せる・不透明度で薄めた字・ライトでしか合わない固定色・
SVG の字。直しは**塗りごとに字のトークンを持つ**こと: `--on-accent` (`--accent` の上) / `--on-gradient` (`--gradient` の上) /
`--on-status` (`--success` / `--danger` / `--warning` / `--info` / `--text-muted` の塗りの上。意味色は地の上で字として読める値に
定めてあるので、塗りの上の字は地の色 `--bg` の別名で同じ対比になる)。`--accent` そのものは**字に使わない** (字の側は
`--accent-strong`)。系列の色そのものの上 (円グラフの扇) は配色のトークンでは決まらないので、`src/shared/readableInk.ts` が
塗りから白か黒を選ぶ (白と黒の対比の積は 21 で、どちらかは必ず √21 ≈ 4.58 以上 —— ほぼ黒では保証が崩れるので純黒)。
アシスタントの画面は地と字の既定が固定の白 + 黒で、ダークでは白い板の上にトークンの明るい字が載って断りが 1.13:1 だったので、
**選んでいなければアプリの配色に追随**し、以前の既定の保存値は「選んでいない」へ戻す (利用者が選んだ色はそのまま)。
**3 層で留める**: ① `src/renderer/__tests__/themeContrast.test.ts` が表の字 × 地の対を台帳 (`PAIRS`) で 4 枚すべてに (半透明は下の地に重ね、
グラデーションは全停止点の最悪) ② `src/renderer/__tests__/fillInkCensus.test.ts` が全 style の `background` と `color` の対を構文木で
(塗りのトークン → その字のトークン・配色のトークンの塗りに固定の白・黒を載せない) ③ 実機の `contrast` suite (e2e) が
Chromium で描画済みの色を 4 配色 × サイドバーの全 74 画面 + 初回の設定画面 + ロック画面で測る (測定器は
`scripts/lib/contrast.cjs` の 1 つ —— 同じ計算を ① も読む。SVG の字は**下に描かれた図形の塗り**で測る: 先祖の背景だけ見ると、
円グラフの扇の上の白い字を 1:1 と誤る)。**測っていない物**: 字ではない物の 3:1 のうち、入力欄の枠・焦点の輪・スライダーのつまみは
パス 504 が測る (下の段落)。残るのは枠線・アイコン・チャートの線 (WCAG 1.4.11)・ホバーなど操作途中の状態・
開く前の折りたたみやモーダル・無効化された部品 (WCAG が対象外)・canvas・
実効サイズの小さい字 (SVG のラベルは 1280px の 3 列で 4.5〜5.2px まで縮む)。

**操作子の見え方と届き方** (2026-10-03 · パス 504) —— 字の対比 (パス 503) の隣の軸、**字ではない物**。入力欄の輪郭・焦点の輪・
スライダーのつまみは下の地に 3:1 以上 (WCAG 2.x 1.4.11)・焦点の輪は幅 2px 以上で焦点を取ったら**見える** (2.4.7)・押す目標は
24×24px 以上 (周りに別の目標が無ければ小さくてよい —— 間隔の例外・2.5.8)・ポインタでしか押せない要素を作らない (2.1.1)・
操作子はすべて名前を持つ (4.1.2) —— 4 枚の表のどれでも。実測 (実機で描画済みの形・4 配色 × サイドバーの全 74 画面 + スマホ幅の 2 配色)
では、修正前の成果物で `controls` suite の 61 件のうち **32 件が落ちた**: 入力欄の輪郭は測った 735 / 735 / 661 / 661 欄のうち
729 / 729 / 655 / 655 欄が割り (1.2〜1.33:1 —— 既定の枠 `--border` が、空の欄の輪郭を示す唯一の物だった)・焦点の輪は焦点を取れた
1,242 / 1,242 / 1,042 / 1,042 件の**すべて**が割り (1.4〜2.64:1)・お気に入りの ♡ (`span.fav-toggle`) はホバーでしか現れず焦点でも
現れず・24px に満たない目標 7,414 / 7,414 / 7,197 / 7,197 件のうち約 5,850 件が間隔の例外も満たさず (♡ は 12.56×14px)・
村の建物カード 5 枚 (`div` + `onClick`) はポインタだけ・名前が空の操作子が 15,421 件のうち 26 件。**表の対が合っていても描く側が
別の対を作る**のはパス 503 と同じ形で、直しも同じ向き —— **色の台帳が 1 つ**: 入力欄の枠は `--control-border` (4 枚それぞれの字面の色)・
焦点の輪は `--focus-outline` (= `--accent-strong` の別名)・選んだ状態の塗り (`accent-color`) とスライダーのつまみの縁も `--accent-strong`・
ポインタを載せた入力欄は `--text-muted` (薄い `--list-hover-border` へ替えると**既定より弱くなる**)。台帳は
`src/renderer/__tests__/nonTextMarks.ts` で、使う側 (CSS・TSX) はそこに載った色しか使えず、台帳の色は表の側で全部の地に対して測る。
**3 層で留める**: ① `src/renderer/__tests__/themeNonTextContrast.test.ts` が台帳の色 × 地の対を 4 枚すべてに・CSS の規則 (`:focus-visible` が
`--focus-outline` で幅 2px 以上・入力欄の規則は台帳の色だけ・`.fav-toggle` は焦点でも現れる) を ② `src/renderer/__tests__/controlsCensus.test.ts` が
TSX を構文木で (入力欄の `border` は台帳の色・押せる非ネイティブ要素は role + tabIndex + onKeyDown・style に `outline` を書かない) ③ 実機の
`controls` suite (e2e の 38 番目・61 件) が Chromium で描画済みの形を測る (測定器は `scripts/lib/controls.cjs` の 1 つ・対照 14 件つき。
焦点は実際に Tab で取り、名前はブラウザの AX 木に訊く)。コンシェルジュの列は入力欄が**ぴったり囲む箱**の枠で輪郭を持ち、焦点の輪も箱が持つ
(欄そのものは `outline: none` —— 輪が 3 重になるため。台帳 `OUTLINE_REPLACED_BY_WRAPPER` が箱の側の規則を要求する)。
**測っていない物**: 検索欄のホバー 1 つの外の操作途中の状態・開く前の折りたたみとモーダルとポップオーバー・canvas・
チャートの線や図形・アイコン (1.4.11 のグラフィック)・テキスト間隔 (1.4.12)・`--accent` を UI の色として使う所 (かわいい × ライトで
2.67〜2.81:1)・`button` の中に入れた `span[role=button]` (お気に入りの ♡ —— 入れ子の操作子)。

**開いた窓とスマホ幅** (2026-10-07 · パス 506) —— パス 503 / 504 の実機の測定は**閉じた・静止した・1280px** の画面しか
測っていない。「開く前の物」を開いて測った: `<details>` と手入力パネルを開いた全画面 (4 配色 × 1,408 行) は割る物 0 (閉じたときから
増えない —— 対照として残す)。本物は 3 つ。① 浮いたコンシェルジュ (`role="dialog"`) とその中の確認 (`role="alertdialog"`) は
WAI-ARIA APG の dialog の約束を 1 つも持たなかった —— 開いても焦点は 🤖 のまま・窓は DOM で 🤖 より**前**なので Tab が窓を飛ばす・
Esc で閉じない・✕ で閉じると焦点は body。提案チップは 23px (WCAG 2.5.8)。② スマホのドロワーは閉じている間も焦点を取れ (☰ から
Shift+Tab で画面の外の 74 項目へ入る)、開いている間は暗幕の後ろの本文へ Tab で逃げた。③ **スマホ幅 (≤768px) の全画面の字が、
かわいい × ライトで 30 画面 212 要素 (3.84〜4.48:1)・かわいい × ダークで 10 画面 16 要素割った** —— 原因は
`@media (max-width: 768px)` の `.main { background: transparent }` で、本文の字が殻の光輪 (`--glow-*`) の上に直に載っていた
(字の台帳 `src/renderer/__tests__/themeContrast.test.ts` が測る地は `--panel` まで)。**表の対が合っていても、媒体規則が地を剥がす**。直し:
`src/renderer/components/useDialogFocus.ts` の hook 1 つ (開いたら印 `data-dialog-initial` の操作子へ焦点 —— 窓は入力欄・確認は
**取り消す側**・Esc = 閉じる / 取り消す (IME の変換確定の Esc は `keyIntent` の `isCancelEscape` で除く)・消えたら押した物へ戻す) を
3 つの dialog が読み、🤖 を窓より前に描く。App は `DRAWER_QUERY` (= CSS の `@media (max-width: 768px)` —— 2 か所の一致は検査が見る)
の幅でドロワーの開閉に合わせて `.main` / `.sidebar` を `inert` にし (React 18 は `inert` を属性として知らないので ref で付ける・
依存配列を持たない効果 —— 最初の commit は「読み込み中…」で ref が無い)、開いたら ✕ へ・閉じたら ☰ へ焦点を運ぶ。CSS はスマホの
`.main` の地を残し、チップを `min-height: 24px` にする。測定器 `scripts/lib/controls.cjs` の `present()` は `inert` の下を「無い」と
数える。**3 層で留める**: ① jsdom で実物を描いて押す (`src/renderer/components/__tests__/conciergeDialogFocus.test.ts` 7 件・
drawerKeyboard の検査 (旧画面のドロワーとともに廃止) 4 件・`src/renderer/components/__tests__/useDialogFocus.test.ts` 9 件) ② 構文木と CSS の規則
(`src/renderer/__tests__/dialogSitesCensus.test.ts` —— `role` が dialog / alertdialog の JSX は名前・`ref`・`onKeyDown` を持ち、
そのファイルは hook を呼ぶ・両方向の台帳 4 行 / `src/renderer/__tests__/openedStateCss.test.ts` —— スマホの `.main` は `background` を上書きせず、チップは
24px 以上) ③ 実機の `opened` suite (e2e の 39 番目・131 件 —— 4 配色 × 開いた全画面の字と操作子・浮いた窓のキーボードの道
(開いたら入力欄・🤖 の後ろ・Shift+Tab は窓の中・チップ 24px・1 往復した画面・alertdialog の焦点は「残す」・Esc で 📥 へ戻る・
Esc で閉じて 🤖 へ)・スマホ 412×915 × 4 配色 (閉じたドロワーは inert・☰ から Shift+Tab で入らない・開いたら ✕ と本文の inert・
Tab は本文へ出ない・Esc で ☰ へ・シート・全画面の字)・測定器の対照 2)。**測って何も無かった物**: 書き込みの確認
(`pendingIntent` / 音声の確認) は同じ hook で配線したが**その日その状態へ届く道は無かった** (7 つの書き込みはどれも必須欄を持ち、
解析器は `params` を設定しなかった —— 翌日のパス 507 が開いた・次の段落)。**測っていない物**: ポップオーバー (今日 0 件)・タブレット幅 (769〜1199px)・開いた後の操作途中の状態・
`--accent` のグラフィック・テキスト間隔。

**書き込みの確認へ届く道と、確認が見せる物** (2026-10-08 · パス 507) —— 音声・チャットの書き込み (`src/shared/voiceWriteRequirements.ts` の
台帳 7 行) は確認 (alertdialog) を経て `invoke` へ渡る形を持つが、`src/renderer/data/voiceCommand.ts` の解析器が `params` を 1 度も作らなかったので、
パス 109 の関門 (`voiceWriteRefusal`) が**どの発話も**断り、2 つの確認は実物の経路から 1 度も描かれなかった (実測: 標本 9 発話で 0)。
直しは 3 つ: ① 解析器は**生の発話**から欄を取り出す (`extractWriteParams` —— 引用「…」『…』“…” "…" の中身・`#channel`・`owner/repo`。正規化は
引用符と `#` と `/` を落とすので正規化の前に読む。日付は取り出さない —— 誤った予定より断る方が軽い) ② 関門は必須だけでなく同じ台帳の天井
(`src/shared/writeFieldLimits.ts` / `MAX_RECORD_NOTE_CHARS`) を確認の前に見る (`invalid-field`) ③ 確認は送る欄と値 (`voiceWritePreview` —— 台帳の
欄の順・`displayField` で 256 字) を `[data-write-preview]` に**操作子より前**に並べる。**3 層で留める**: ① 単体 (`src/renderer/data/__tests__/voiceCommand.test.ts`・
`src/shared/__tests__/voiceWriteRequirements.test.ts`) ② jsdom で実物の 2 部品を mock なしで描いて打つ (`src/renderer/components/__tests__/writeConfirmReachable.test.ts`
7 件) ③ 実機の `opened` suite +24 (デスクトップ 4 配色の浮いた窓とスマホ 4 配色のシート × 引用と `#channel` を持つ発話が実行確認に届き・欄と値が操作子より前・Esc は取り消し —— 131 → 155 件)。

**シェルの操作性** (2026-09-19 · パス 322) —— 2026-09-17 の見た目の再設計は色と形だけを変え、構造と文言と
`data-*` は触らなかった。パス 322 はサイドバー・トップバー・ホームの**操作**を変える: 検索欄の ✕ と件数と
ショートカットの札 (Apple の端末では ⌘K、それ以外は Ctrl K —— 押す鍵は両方とも受ける)、分類の見出し
(絵文字・件数・`aria-expanded` と一致する山形)、トップバーの ♡ と画面の記号・分類の札、ホームの
「お気に入り / 最近使った」のジャンプ列、本文の「先頭へ戻る」(閾値 320px・`prefers-reduced-motion` なら
滑らかにしない)、画面を切り替えたら先頭から、ドロワーの ✕ と Esc。**お気に入りと最近使ったの並びの出所は
App 1 つ**で、ホームは `src/renderer/shellContext.ts` の文脈 (`useShell`) から受け取る —— 画面側で
`localStorage` をもう 1 度読むと読み手が 2 つになり (`lint:storage` の規則 3 / 12 の行が増える)、♥ を押した
直後のホームが古いまま残る。`services.ts` が `HomePage` を import するので `HomePage` から `SERVICES` は
読めない (循環) —— だから文脈が運ぶのは id と表示に要る最小の欄だけ。配線は
appShell の検査 (廃止済み・jsdom で App を丸ごと描き、押した物が状態を変え、3 つの場所が
同じに描くことを見る。`scrollTo` は要素に模した物を持たせて向きまで見る) と実機の `shell` suite
(`position: fixed` の可視性とスクロール量は実ブラウザでしか測れない) が見る。

**捕まえた例外の文面が画面へ流れる行**は `src/renderer/__tests__/errorMessageSurfaceCensus.test.ts`
が数える (2026-09-18 · パス 314。パス 320 から母集団は shared も含む —— `src/shared/teamRadarState.ts` が保存値の壊れ方の理由に
生の保存値を載せたまま画面へ流していたのを renderer だけの走査は映さなかった)。renderer と shared の出荷 code で例外を文にする行は、同じ行で伏字
(`redactForMessage` / `safeErrorMessage` / `describeStorageError` / `describeRenderError` / `redactSecrets`、
`web-shim.ts` に限って `err()`) を通るか、ファイルごとの件数と出どころの種類 (invoke / 自前の関門 /
platform / 保管庫 / 通信 / 次の行で伏せる) を持つ台帳に載るか、どちらかでなければならない (双方向・窓は 1 行)。
伏字を通らない 64 行は読んで理由を書いた —— 相手の本文が乗る行は 0。

**取得元の札は、失敗した瞬間に消えていた** (2026-09-06)。`components/StatusBar.tsx` の
バッジは**枠が 1 つ**で、`status === 'error'` のときは「認証エラー」/「レート制限」/
「エラー」に差し替わる。つまり `src/shared/dataOrigin.ts` の `describeOrigin` が返す
取得元の宣言 —— 未取得の remote なら「サンプル（未連携）」—— が**押し出される**。
ところが画面の下では `SNAPSHOT[id]` の同梱データがそのまま並んでいるので、
トークンを保存して「更新」を押し 401 が返った人に見えるのは**数字の入った
ダッシュボードと `401 Bad credentials` の 1 行だけ**になる。`describeOrigin` の注記が
「『スナップショット』は実データを写したものと読める」「同梱の作り物 (架空の 3 人) が
実在の同僚と受け取られた」と書いているその危険が、**エラーのときだけ札の無い状態で
再現していた**。今は `staleDataNote(origin, source, failed)` が別枠の 1 行を返す
(`data-stale-note`) —— 未取得なら「同梱のサンプルです（まだあなたのデータでは
ありません）」、取得済みなら「前回取得できた内容です（今回の更新は反映されて
いません）」。文面は `dataOrigin.ts` に置く (取得元の言い回しを 2 か所へ散らさない)。
`loading` では出さない (すぐ決まる) し、取得しない画面にも出さない
(`data-sample-note` が常設で同梱データだと書いている)。

**取ってきた中身が作り物のときも、同じ嘘が付いていた** (2026-09-06)。
`main/clients/` の 11 モジュールは、実 API を差し込む前の値を返すときに
`isMock: true` を立てる。ところが**画面がそれを読まないと緑のバッジが付く** ——
`describeOrigin` の `tone: 'ok'` は「実際に取ってきた」時の色だと決めているのに、
`live` になっているだけで中身は同梱値である。いちばん重かったのが `funding`:
`fetchFundingSnapshot` は `MOCK_ITEMS` / `MOCK_ACCOUNTING` と固定の期首残高
300 万円から、補助金・融資の一覧・キャッシュランウェイ・債務償還年数・
**特定収入割合 (消費税の計算に関わる)** を組み立てて返し、「更新」を押すと
緑の「ローカル」が付いた。画面の既存の注記は「概算であり保証しない」で、
*その数字が自分のものではない*ことは言っていない。
実測で名乗る 11 件のうち画面が何か言っていたのは 3 件 (stocks / business / kpi) だけ。
今は `useServiceData` が取得した中身の名乗りを `payloadIsMock` として持ち、
`describeOrigin(origin, source, payloadIsMock)` が緑をやめて「同梱データ」を返す
(図表を持つ残り 2 画面 funding / teamradar が渡す)。未取得のときは名乗りを見ない ——
そちらは既に「サンプル（未連携）」と言い切っており、差し替えると弱くなる。
`src/renderer/__tests__/mockPayloadPolicy.test.ts` が台帳を双方向に検査し、
`badge` / `notice` と登録した画面に実際の配線が在ることまで見る
(数字を出すのに `no-figures` と登録する腐り方を別途 1 本で塞ぐ)。

実測 (2026-09-06): 書き込みを呼ぶ 15 か所のうち 12 か所が拒否された Promise を捨てて
いた (`void add()` / `onClick={async () => { await onSave(...) }}`)。容量超過・プライベート
モード・別タブの versionchange で断られると**行は増えず、文言も出ない** —— 打ち込んだ値
だけが残るので「押せていない」ように見える。読みの側はさらに静かで、`indexedDB` が
開けない端末では**全コレクションが空**になり、「まだ何も入力していない」画面と区別が
付かなかった (利用者から見れば業務データが消えたのと同じ)。読めなかった回は
**今持っている records を残す** —— 空へ置き換えると、報せより先に「消えた」が目に入る。

ライブラリ側も同じ形だった (2026-09-06 実測): `LibraryPage.refresh()` は
`useEffect(() => { refresh(); }, [])` で投げっぱなしなので、`indexedDB` が開けない端末では
見出しが「ライブラリ · 0 件 / 0 B」となり**書き出した書類が 1 つも無いのと区別が付かない**。
1 件を読む側では「消えている」(＝諦める) と「読めない」(＝容量を空ける / 通常の
ウィンドウで開く) を**混ぜない** —— 打ち手が違うので、`readItem` が `'unreadable'` を
返して呼び出し側は「見つかりません」を出さない。

15 か所へ同じ try/catch を配らないのは `ManualDataSection` を 1 か所に置いたのと同じ
理由 (配ると必ずどれか 1 つが漏れる)。押しただけの場所は `fireReported()` を通す ——
`void p` だと拒否が宙に浮き、画面には何も出ないまま `unhandledrejection` になる。
`__tests__/deviceStoreWritePolicy.test.ts` が「書き込みは台帳の場所からしか行わない」と
「`void` で捨てていない」を双方向に検査し、認めた例外には理由を要求する
(localStorage 側の `__tests__/storageWritePolicy.test.ts` と同じ形)。走査は
**2 つの保管庫の両方**に当たっていることを標本で確かめる (片方だけ拾う走査では通らない)。

#### 一つの数字に、出所は一つ (`src/shared/__tests__/rateDefaultPolicy.test.ts`)

CLAUDE.md の作法の後半 ——「**既定値はモジュールの定数をそのまま参照する
(数字を写さない)**」—— が破れている場所を 2 件見つけた (2026-09-06)。

1 件目は**法定値の写し**。`src/shared/funding.ts` の `summarize()` が
`consumptionTaxRate = 0.1` を持っていた。この `0.1` は消費税法の標準税率で、
出所は `src/shared/taxCalc.ts` の `CONSUMPTION_TAX_STANDARD` 1 つだけであり、
台帳 `tax.consumptionStandardRate` (`kind: 'law'`) の既定値もその定数を参照して
いる。ところが funding 側はリテラルで持ち、しかも**唯一の呼び出し元
(`src/main/clients/funding.ts` の `summarize(items)`) は率を渡していない**ので、
実際に使われるのは台帳と繋がっていない側だった。法が変わった日に、税ページと
資金調達ページが同じ法定値について違うことを言う。既定値を定数参照に変え、
`src/main/clients/__tests__/funding.test.ts` が `vi.doMock` で `taxCalc` の定数を
0.2 に差し替えて**消費税相当が追随する**ことを見る (字面走査ではなく値の比較なので、
リテラルへ戻すと落ちる)。

2 件目は**参考値の 4 重の写し**。緊急予備資金の月数 6 が
`src/shared/savingsPlanning.ts` の既定値 2 か所と
`src/renderer/pages/MutualFundsPage.tsx` の呼び出し 2 か所に散っていた。
6 は暦の定義ではなく**判断の要る目安** (会社員 3〜6 / 自営 6〜12 か月) で、
この画面は自営業者が見るのに長い側へ寄せる手段が無かった。
`EMERGENCY_FUND_MONTHS_DEFAULT` を唯一の出所にし、台帳へ
`savings.emergencyFundMonths` (`kind: 'reference'`) として登録して画面は
`useParameters()` で読む。配線は
`src/renderer/pages/__tests__/parameterWiring.test.ts` が対照つきで留める
(12 か月に上書きすると目標額 1,800,000 → 3,600,000・充足率 50% → 25%・
文言が動く。読まない形へ戻すと落ちる)。

再発を止めるゲートは「**引数の既定値の位置に居る素の数値リテラル**」を数える。
`src/shared` と `src/renderer/data` を走査し、名前が率・割合・しきい値・期間を
思わせる引数の既定値が素の数字なら、台帳 (ファイル + 引数名 + 値 + 個数) に
理由つきで載っていなければ落ちる。実測 23 か所を登録済み。
「台帳の定数と同じ値のリテラルを禁じる」形は**採れなかった** —— `kind: 'law'` の
既定値 91 件を実測すると 0.5 / 10 / 12 / 80 は容積率のボーナス率や地下水の
硝酸性窒素 (mg/L)、道路幅員 (m) と偶然一致し、偽陽性だらけになる。値の一致では
なく「素の数字が既定値の位置に増えたら人が理由を書く」に振った。

注記の中の字面 (`funding.ts` の JSDoc「無利息 (rate=0) は単純に P/n」) を拾って
しまったので、行頭が `*` / `//` の行は除いている。この除外が走査を殺していない
ことは標本 4 本 (拾う形 / 定数参照 / 代入文 / 注記) で確かめる。

なお資金調達ページの図表 (税引後の折れ線・純資金繰り・ランウェイ・シナリオ) は
主プロセス側で既定の実効税率 30% で算出されており、**設定の実効税率には追随しない**。
これは `fetchSnapshot` にパラメータを流す口が無いためで、同ページのデータは
`isMock: true` の同梱データなので実害は「見本の数字」に留まる。手当ては
docs/REMAINING_WORK.md に残した。

#### 割る値の下限は、割る側にも置く (`src/shared/taxConsumptionSchedule.ts`)

同じ日の続きで「画面に `¥NaN` / `¥Infinity` が出る道」を探した。`jpy()`
(`src/shared/formatters.ts`) は `toLocaleString` に素で渡すので**非有限値を弾かない**
—— 画面の 201 か所がこれを呼び、`Number.isFinite` を持つページは 3 つだけ。

走査は総当たりで行った: `src/shared` と `src/renderer/data` の 216 モジュールの
export 関数を 0・`[]`・`{}` で呼び (成功した呼び出し 2,621 件)、返り値の中の
非有限値を数える。ヒット 259 件のうち引数がすべて `number` 宣言の物は
**1 つだけ**だった —— `localRatioOf(0)` が `Infinity` を返す。ほかの 258 件は
型の外の呼び出し (オブジェクトを取る関数に 0 を渡した) で、TypeScript が止める。

`localRatioOf` は地方消費税の比を `(1 − 割合) ÷ 割合` で作る。割合 0 なら
`calcAnnualTax` の `local` / `total` を通って税ページに `¥Infinity` が出る。
守っていたのは台帳 `consumptionSchedule.nationalShare` の `min: 0.01` という
**リテラル 1 個**で、なぜ 0.01 なのかはどこにも書かれていなかった (下限を 1 行
下げれば画面が壊れる)。`MIN_NATIONAL_SHARE` を定数にして台帳の `min` がそれを
参照し、割る側でも `[MIN_NATIONAL_SHARE, 1]` に丸める (非有限値は下限扱い)。
守りが 2 つ独立に在ることは対照で確かめた —— 丸めを外すと「0・負値・非有限値でも
有限」が落ち、台帳の下限を 0 にすると「下限がこの定数」だけが落ちて**年税額の
非有限値の走査は通ったまま** (丸めが効いている)。

その走査は台帳の値を端 (min / max / 既定) に振って `calcAnnualTax` と
`planInterim` の全欄を見る形で残した。`jpy()` 側に「非有限なら ―」を入れるのは
**やめた** —— 実際に届く道が 1 つも無い今それを入れると、次に生まれた NaN が
画面から消えて開発時に見えなくなる (この方針は docs/REMAINING_WORK.md に記録)。

#### 形の検査が「任意」と言う欄を、型は「必須」と言っていた (読み取りの境界に補いを 1 つ)

復元の形の検査 (`src/renderer/data/collectionShapes.ts`) は意図して**緩い** ——
「必須は中核の欄だけ・任意は在るなら型を見る (前方互換。落とし過ぎは復元の欠落 =
別の事故)」と自分で書いてある。ところが**レコードの型はその欄を必須と宣言していた**
ので、欄の無い控え (古い版・手で直した JSON・別の道具が書いた控え) が復元を通ると
型が嘘になる。TypeScript は実行時には居ないので、行き着くのは画面である
(2026-09-06 実測・3 か所):

| 収集 | 形は任意 / 型は必須 | 起きること |
|---|---|---|
| `mutualfund-holdings` | `ytdReturnPct` | 一覧の `h.ytdReturnPct.toFixed(1)` が **TypeError**。投資信託の画面が `PageErrorBoundary` の枠になり、**その画面が保有銘柄の一覧なので利用者は消せない**。形は正しいので設定の「形式の合わないレコード」点検にも出ない |
| `mutualfund-holdings` | `acquisitionCost` / `code` / `valuationMode` | 取得原価の合計が NaN → 「¥NaN」。`valuationMode` だけは画面側に `?? 'auto'` が在った (**1 つだけ補われていて残りが漏れていた**) |
| `balance-sheet` | `inventory` / `accountsReceivable` / `accountsPayable` | `computeBalanceSheetMetrics` の足し算が NaN → 経営サマリーのタイルと**金融機関等へ出す書面に NaN が印刷される**。書面は「上記のとおり相違ありません。」と代表者印を添えて出す物なので、いちばん出てはいけない場所 |
| `realestate-properties` | `monthlyExpenses` / `monthlyLoan` | 年間キャッシュフローの引き算が NaN → 不動産ページの「¥NaN」 |

直し方は**読む所を 1 つにする** —— 使う場所ごとに `??` を置くと必ずどれか 1 つが
漏れる (`valuationMode` だけ補われていたのがまさにそれ)。既定値は型の注記と入力側の
約束をそのまま使う: `normalizeHolding` (取得額が無ければ評価額 = 損益 0、評価モードは
auto、年初来は 0)、`normalizeBalanceSheet` + `balanceSheetOrNull` (内数は 0。
**未入力 `null` は `null` のまま** —— ゼロの貸借対照表に化けさせると画面が「―」ではなく
0 円を断言する)、`normalizeProperty` (経費・返済は 0)。数でない値・非有限値も既定へ倒す。

**形の検査は緩いままにした。** 厳しくすると古い控えの復元でレコードが黙って消える
(それは別の事故)。緩い入口 + 読む所の補い、が今の形である。

対照は 3 本とも実物で取った: 旧の読み方に戻すと、投資信託は
`Cannot read properties of undefined (reading 'toFixed')` で画面が枠になり、
**金融機関等提出用の書面には NaN が印刷される** (`src/renderer/pages/__tests__/overviewBankSheet.test.ts` の
★ が落ち、揃った控えの対照は通ったまま)。変異検査で 1 か所**自分の検査の穴**も出た
—— 任意の欄の `typeof v === 'number' && Number.isFinite(v)` は、文字列だけを
標本にすると `&&`→`||` の差が出ない (NaN は typeof が number)。NaN と ±∞ の標本を足した。

まだ残っているのは `hydroponics-setup` の経済の欄 (歩留まり・単価・電力原単位ほか)。
ここは既定値が**参考値であって実績ではない**と自分で書いてあるので、欠けた欄を
既定で埋めると「その人の数字」として参考値が印刷されうる。0 で埋めるのも過小に
断言する。扱いは docs/REMAINING_WORK.md に選択肢を残した (低カリウムの**実測**欄は
型でも任意なので、この穴には入っていない)。

#### 同梱の形と取ってきた形 (`src/main/clients/__tests__/snapshotShapeParity.test.ts`)

CLAUDE.md は「fetcher は `SNAPSHOT[id]` と**同じ形**を返す」と約束しているが、
**文章だけで誰も測っていなかった** (2026-09-06)。画面は
`useServiceData(id, SNAPSHOT[id])` でまず同梱を描き、取得できたら差し替えるので、
欄が食い違うと**片方の道でだけ** `undefined` を読む —— 同梱にしか無い欄は
**取得できた瞬間に**空欄や `¥NaN` になり (最も気づきにくい壊れ方)、取得にしか無い欄は
未連携のあいだずっと出ない。

資格情報の要らない `LOCAL_SERVICES` は fetcher をその場で呼べるので、**50 件すべて**
同梱と突き合わせた。実測は**全件一致** —— これは直す検査ではなく「崩れたら気づく」検査。
`village` だけ同梱を持たない (registry.json から renderer 側で組む画面で
`useServiceData` を通らない) ので、理由つきの台帳に 1 件だけ載せて双方向に検査する。

**最初に書いた版は上端の鍵だけを比べていて、対照が鳴らなかった** ——
同梱から `summary.consumptionTaxEstimate` を消しても `summary` という鍵は残るので
差にならない。入れ子を歩く形に直したら、その場で 2 件を報告した。どちらも
**偽陽性**だったが、境界の決め方を教えてくれた: (1) `funding.diversification` は
同梱が `null as {…}` (「まだ無い」を表す普通の値・画面が真偽で守っている)、
(2) `talent.ladder.byStep` は**中身で鍵が決まる表**で同梱は空。よって
`null` / `undefined` の欄と、片方が空の配列・空の物は**比べない** ——
分からないことを鳴らすと、台帳が「鳴って当たり前」になって守らなくなる。

対照は 2 本とも入れ子で取った: 同梱から 1 欄消すと `取得だけ=[summary.consumptionTaxEstimate]`、
fetcher に 1 欄足すと `取得だけ=[extraFieldForControl]` で落ちる。標本は 6 本
(欄の増減・入れ子・空配列・空の物・null・物と非物)。

**ブラウザ版にも同じ物差しを当てた** (`src/renderer/__tests__/webShimSnapshotParity.test.ts`)。
`web-shim.ts` は別実装で **4 サービスだけ**自前に合成する
(stocks / emotions / talent / security) ので、ここがずれると
公開しているブラウザ版 (github.io の app.html) **でだけ**画面が壊れる。実測は 4 件とも一致。
残りは `not_implemented` で画面が同梱を見続けるか、`liveRead` 経由で **shared の
実装**を通る (`LIVE_READERS` は今 cursor 1 件・main と同じ
`fetchCursorSnapshotWith` を呼ぶので形はずれようがない)。物差しは
`src/shared/__tests__/shapeDiff.ts` に 1 つだけ置く —— 2 つ持つと片方だけ緩くなる。
対照はブラウザ版の合成に 1 欄足すと `合成だけ=[controlOnlyField]` で落ちる。

**この物差しが拾えない形も標本にしてある**: 片方の物の中身が**全部**消えた場合は
空の物 (Map 相当) と区別できないので鳴らない。最初に書いた標本がまさにその形で、
**自分の標本が落ちて**気づいた —— 「全部見ている」と思い込まないよう、
拾える形と拾えない形の両方を検査に残した。

#### 重なった取得 —— 後から返った古い応答が新しい内容を消していた

`useServiceData` の `refresh()` には**順序の番人が無かった** (2026-09-06)。更新ボタンは
`status === 'loading'` で無効になるが、**書き込みの操作は無効にならない** ——
気分の記録・銘柄の登録・人材の保存・Team Radar の保存・Microsoft 365 は成功後に
`refresh()` を呼ぶ (実測 5 画面 7 か所)。だから

1. 「更新」を押す → 取得 A が始まる (遅い)
2. その間に記録する → 書き込みは成功し、その直後の取得 B が**先に**返る (画面に反映)
3. A が後から返り、`setData(A)` で**さっき記録した物が消える**

しかも `source='live'` / `status='idle'` のままなので、画面は**取得できた顔で古い数字**を
出す (「記録しました」の文言だけが残り、一覧にその記録が無い)。

直しは**札 (identity)** で行う: 取得のたびに新しい物を `useRef` に置き、返ってきた
ときに自分の札がまだ最新かを見て、古ければ**何も書かずに返る**。数の増減で書くと
「+1 でも −1 でも同じに動く」等価な変異が残るだけで、守っている物 (最新だけが
書き換える) は札のほうが素直に表せる。失敗の側にも同じ番人を置く ——
遅れて返った古い失敗を拾うと、**成功した新しい取得の上に赤いバッジ**が乗る
(橋が reject する道にも同じ番人が要る。約束の外で throw する main を踏んだ実例がある)。

対照 3 本: 番人を外すと「古い応答が画面を戻さない」「古い失敗が赤くしない」
「古い例外が赤くしない」が落ち、重ならない場合の対照は通ったまま。

**同じ番人を `useCollection.reload()` にも置いた。** こちらの読みが重なる理由は 3 つ
(書いた本人が await する分・`notifyCollection` で他 instance に飛ぶ分・マウント
effect の分) で、`list()` は IndexedDB の読みだけでは終わらず**1 件ずつ復号してから**
返る (`recordEncryption` を有効にした端末)。読みの要求順は IndexedDB が守っても、
**復号にかかる時間は件数で変わる**ので返る順は要求順とは限らない —— 先に始まった
大きい読みが後から返ると、書いた直後の一覧が**書く前の姿に戻る** (記録は残っている
のに画面から消える)。対照は `list()` を手で解決できる store に差し替えて返る順を
逆にし、番人を外すと `expected [ '記録するまえ' ] to deeply equal [ '記録したあと' ]`
で落ちることを見た。`src/renderer/data/useCollection.ts` は変異検査 100% (54)。

一方で**書き込み側の順序は既に守られていた**: `store.update` / `remove` は id ごとの
鎖 (`serialize`) に載り、書く直前に存在を再確認する (2026-08 の
`importAll({replace:true})` との競合の直しがそのまま効いている)。
`SettingsPage` の資格情報スロットの `refresh()` は `busy` でボタンを止めた上で
`await` するので、残る隙はマウント直後の 1 回だけ —— 影響は「登録済み」の札が
1 描画分古いことなので、据え置いた (docs/REMAINING_WORK.md に記録)。
併せて `declaresMock` を簡素化した —— `typeof value === 'object'` は数・文字列に
`.isMock` が無いので要らず、置くと「関数が isMock を持つ場合」でしか差が出ない
等価な分岐だった。変異検査は `src/renderer/hooks/useServiceData.ts` が
**81.32% (生存 17) → 100% (82 変異体)**。

#### 同じ不変条件を、片方の入口だけが守っていた (最後のオーナー)

`src/shared/team.ts` の `canRemoveMember` は「組織にはオーナーが 1 人以上必要」を
守り、`TeamPage` の × ボタンも無効になって「最後のオーナーは削除できません。」と
言う。ところが**役割の `<select>` には守りが無かった** (2026-09-06 実測) ——
全員に 3 つの選択肢が出て、`onChangeRole` は素で `edit(id, { role })` を呼ぶだけ。
オーナーが 1 人の組織でその 1 人を「メンバー」にすると**オーナーが 0 人**になる。

0 人になると何が起きるかが厄介で、**削除の守り自体が外れる** ——
`canRemoveMember(*, 0)` は「誰でも削除できる」と答えるので、最後の 1 人まで
消せるようになる。さらに `canAssignRole` は「自分より下の役割しか与えられない」
規則なので (owner より上は無い)、その規則を UI に配線した将来の版では
**オーナーを作り直す道が無い**。

直しは同じ強さの述語を 1 つ増やして両方の入口で使う:
`canChangeRole(currentRole, nextRole, ownerCount)` は、オーナーが 1 人のときの
降格だけを断る (昇格・オーナーのまま・オーナー以外の変更は通す。既に 0 人に
なっている端末から立て直す道も閉じない)。`TeamPage` は断りの文言を出し、
**選べない選択肢は `<option disabled>` にする** (押してから断られるより早い)。

対照は実物の record store に 1 人だけオーナーを入れて `<select>` を動かす形で
取った: 守りを外すと「断りの文言が出る」と「選択肢が無効になっている」が落ち、
オーナー 2 人の対照と「メンバーをオーナーへ上げられる」対照は通ったまま。

#### 選べないと宣言した方式で「最有利」を決めていた (消費税の 3 方式)

税の概算 card は消費税を 3 方式 (本則 / 簡易 / 2 割特例) で並べ、いちばん安い物に
「· 最有利」の札を付け、税負担合計もその方式で合算する。ところが 3 方式のうち
**2 つは条件付き**である —— 簡易課税は基準期間の課税売上高 5,000 万円以下 + 事前届出、
2 割特例はインボイス登録で免税から課税になった事業者の経過措置。

2026-09-06 の実測では、card は簡易課税の欄に
「基準期間 5,000 万円超は選択不可」と**自分で書きながら**その欄に「· 最有利」を付け、
合計まで「消費税は最有利方式（簡易課税）で合算」と言っていた ——
**同じ枠の中で矛盾**していた。`canUseSimplified` は注記のためだけに呼ばれ、
**金額を選ぶ側には渡っていなかった** (今日の「同じ不変条件を片方の入口だけが守る」
と同じ形)。しかも 2 割特例には可否の判定すら無く、課税売上高 6,000 万円の事業者に
「最有利: 2 割特例」と出せた (元から免税ではないので対象になりえない)。

直しは `compareBusinessTaxMethods` に `MethodAvailability` を渡せるようにして、
**選べる方式の中からだけ**最安を採る (3 方式の金額そのものは今までどおり全部返す ——
画面は 3 つ並べて見せるので)。本則課税は届出も期限も無いので常に土台。画面側は
自分の注記と同じ判定を渡す: 簡易は `canUseSimplified(課税売上高)`、2 割特例は
`isTaxExempt(課税売上高)` —— 登録の有無は見えないが、**免税の水準を超える売上なら
元から免税ではない**ので、免税判定と同じ代理指標で外せる (画面の注記も
「基準期間（前々事業年度）も同水準なら」と同じ代理で書いている)。

検査は card の**入力欄を実際に打って**場面を作る。最初は props からの導出で
書いたが、仕入が売上と同額になって本則が常に最安になり、**どの場面でも通る空の
検査**だった (対照が 1 本も落ちなかったので気づいた)。対照は 3 本落ちる:
6,000 万円で「2 割特例」が最有利に戻り、3,000 万円でも「簡易課税」ではなく
2 割特例が選ばれる。免税水準 (800 万円) と「仕入が多く本則が最安」の 2 本は
どちらの版でも通る (場面が可否に依らないので)。

#### 期限つきの税制特例に、期限を見る仕組みが無かった (2026-09-06・残り 24 日)

上の直しは**売上高**の軸だけを塞いだ。2 割特例にはもう 1 つ軸がある ——
**ある日を境に使えなくなる**。`TWENTY_PERCENT_MEASURE_END = '2026-09-30'`
(src/shared/taxConsumption.ts) は 2026-08-23 に「機械が読める形に置くだけ」で入り、
注記も「この定数は計算を変えない。期限を過ぎたときに何をするかは税務上の判断」と
書いていた。`lint:rate-freshness` が 180 日前から警告する仕組みだけがあり、
**判定に使っている場所は 1 つも無かった**。実測で残り 24 日。

`twentyPercentMeasureStatus(today)` (src/shared/taxConsumption.ts) を足した。
**3 値である** —— 適用対象は「期限までの日の属する**課税期間**」なので、
今日の日付だけでは決まらない。3 月決算法人の課税期間 2026-04-01〜2027-03-31 は
2026-09-30 を含むので、期限を過ぎた 2026-10-01 でも**対象である**。

- `active` … 今日が期限内。今日を含む課税期間は必ず期限内の日を含む
- `period-dependent` … 期限は過ぎたが、含む**かもしれない**
- `ended` … 今日を含むどの課税期間も含み**えない**

`ended` の境目は「期限 + 1年 - 1日」。課税期間は 1 年を超えないので
(法人税法 13 条: 会計期間が 1 年を超えるときは 1 年ごとに区分／個人は暦年。
課税期間の特例は短くするだけ)、今日 T を含む課税期間の開始日は必ず
`T - 1年 + 1日` 以降にある。実測 2026-09-30 の期限なら **2027-09-30 から `ended`**。

**言い切れる `ended` でだけ**候補から外す (`data/eligibility.ts` の 3 値判定と
同じ理由 —— 分からないものを言い切ると、使える人の見積りから選択肢が消える)。
`period-dependent` の帯は選ばせたまま、欄に「令和8年9月30日を含む課税期間まで」と
条件を書く。日付の比較は `localIsoDate` の**利用者の暦日**で行う (`toISOString()` の
UTC 日付だと日本の 0〜9 時に前日として判定する)。文字列は `YYYY-MM-DD` の辞書順で
比べ、0 詰めするので桁が揃う。

**同じ穴が 2 か所にあった。** 上の直しでは経営分析の card しか見ておらず、
税務ページ ⑩ (src/renderer/pages/TaxPage.tsx) は**可否をどこでも見ていなかった** ——
すぐ上の説明文が「簡易課税は基準期間の課税売上5,000万円以下」と書いているのに、
その水準を超えても簡易課税を「✅ 最も納付が少ない方式」と出す。両方に
`MethodAvailability` を渡し、⑩ には**外した方式とその理由**を出す
(理由の文面は判定と同じ値から作るので、片方だけ直ることがない)。

画面に書き写されていた日付も定数から作るようにした ——
経営分析の「令和8年9月30日を含む課税期間まで」と、税務ページの「令和8年分まで」
(こちらは**法人には不正確**でもあった)。和暦の組み立ては `bankFormat.ts` の
`formatDate` 1 か所に置き、`era` だけを受けるよう引数の型を狭めた
(`Pick<BankFormat, 'era'>`) —— 書面の外から和暦ラベルが要るときに
`BankFormat` を丸ごと組ませないため。同じ節で見つけた**別の書き写し** 2 件も
直した: 免税・簡易課税の境目を注記が固定値で出しており、設定で上書きすると
**注記と計算が別の数字を言う**状態だった (`exemptionLimit` / `simplifiedLimit` へ)。

対照は 2 本とも狙った所だけ落ちる: 期限の判定を外すと「期限のあとは選ばない」が、
⑩ の可否を渡さないのを戻すと「期限を過ぎた時計」と「境目を超える売上」が落ちる。
変異検査は `taxConsumption.ts` が **0.00% (2 件 未到達) → 100% (39 件)**。
自分の標本が 2 度先に落ちて助かった: (1) 期限の文字列を読めるか確かめる前に
`t <= end` の比較を置いていたので、'いつか' のような値が期限として通っていた
('い' は '2' より大きい)、(2) 0 詰めを外す変異体は境目のすぐ隣の日
(2027-09-10) でしか見えない。自作の ISO 日付の読み取りは
`bankFormat.parseIsoDate` へ寄せた —— 日の検査が月の検査に包含されて**殺せない
変異体**になっていたため (2 桁の日がどう外れても繰り上がりで月が変わる)。

#### 経過措置の割合は表 1 つから (2026-09-10・パス 142)

免税事業者等 (適格請求書発行事業者でない者) からの課税仕入れは、経過措置として仕入税額相当額の
一定割合を控除できる。その割合は年月で段階的に縮小する —— `src/shared/invoiceTransition.ts` の
`INVOICE_TRANSITION_STAGES` が**唯一の出所**で、段は `{ from, to, rate }` を持ち、
`invoiceTransitionStageOn` / `invoiceTransitionRateOn` が今日の段を引く (措置の外と読めない時計は
**null**。「0%」と混ぜない)。文面 (`invoiceTransitionScheduleLabel` /
`invoiceTransitionCurrentLabel`) も表から組み、書類スタジオの注記と税務ページ ⑩-3 はそれを差し込む。

2026-09-10 まではこの日程が**6 か所に手で書かれ、2 か所が令和 8 年度改正の前のまま**だった
(知識台帳の 2 項目が同じ期間について 70% と 50% を言っていた)。散文の一致は
`src/renderer/data/__tests__/invoiceTransitionConsistency.test.ts` が見る —— 割合が**段の順に**現れること・
改正前の終わり (2029 年 9 月) を残していないこと・`免税事業者等` を書くファイルが台帳のとおりであること
(母集団の走査)。期限 `INVOICE_TRANSITION_END` は `lint:rate-freshness` の台帳に在る。

**この割合が計算に入るのは経営サマリーの消費税の概算と、税務ページの消費税 (⑩ / ⑩-3 / ⑩-2)** (2026-12-18)。「本則課税をくわしく計算する」に
インボイスの無い仕入の額と段を入れると、`calcStandardTaxDetailed` の `uninvoiced` として本則課税の控除額から引く
(欄の読み替えは `src/renderer/data/standardTaxCard.ts` —— 選択肢もこの表から組む)。同じ欄で軽減 8%・非課税売上
(課税売上割合)・免税売上も入れられ、最有利の札はその額で決まる。税務ページは ⑩ に同じ欄 (うち軽減 8% の仕入・うちインボイスの無い仕入と割合) を持ち、⑩-3 へは ⑩ の課税仕入に対する割合で移し、⑩-2 へは引けない分を除いた仕入高を渡す。

#### 2割特例の後継 —— 3割特例と納税者の区分 (2026-09-10・パス 141)

上の `twentyPercentMeasureStatus` は**法人の**帯である。個人事業者の課税期間は暦年なので
「期限の属する課税期間」は令和 8 年分 (2026 年) と言い切れる —— 期限の翌日から
1 年の period-dependent の帯は要らない。`TaxpayerKind` ('sole-proprietor' / 'corporation' /
'unknown' —— 分からないときは unknown) を足し、個人事業者なら期限の年の末日まで `active`・
翌年から `ended`。

令和 8 年度税制改正で 2割特例の後継が決まった: **個人事業者に限り**令和 9 年分・
令和 10 年分の納付税額を売上税額の 3 割とする「3割特例」(法人に後継は無い)。
`thirtyPercentMeasureStatus(today, kind)` (src/shared/taxConsumption.ts) は
`not-applicable` (法人) / `upcoming` / `active` / `ended` の 4 値で、読めない時計・日付は
`upcoming` に倒す (使えると言い切らない)。比較 (`compareBusinessTaxMethods`) の
`MethodAvailability.thirtyPercent` は**省略時 false** —— 他の 2 つと逆で、対象が区分と
年分で決まるので、呼ぶ側が言い切れるとき (個人事業者かつ対象年分) だけ true にする。
経営分析のカードは事業形態を「未選択」から選ばせ (未選択では額だけ出して候補に入れない)、
税務ページ ⑩ は節税制度カタログと共有する個人事業主 / 法人の切替を読む。

`lint:rate-freshness` の 2割特例の行には**猶予の帯** (`graceDays: 364`) を足した ——
期限の翌日から 1 年は判定の period-dependent の帯と同じ理由で落とさずに警告し、
帯を過ぎたら落とす。門と判定が同じ理由で同じ日に動く。後継の定数
`THIRTY_PERCENT_MEASURE_END` (2028-12-31) は台帳に載せ、パス 140 の母集団の走査が
台帳に無ければ落とす。

#### 同じ事実に 4 つの数字が並んでいた —— 要約の数を誰も見ていなかった (2026-09-07)

`verify:arch` は 18 個の live metric を実測と突き合わせていた。ところが**この表の
数値行 15 件のうち 2 件は、その 18 件に入っていなかった** —— 気付いたのは
「検証している metric の一覧」と「表の行」を並べて引き算したからである。

**(A) 外部接続先ホスト。** 同じ事実に 4 つの数字が在った:

```
  この表           14 + ローカル 1   出典に「§4.3」と書いてある
  §3.3 の見出し     26 ホスト
  ゲートの実測      29 documented    (src/main の字面 28 件と照合)
```

しかも **出典が違う節を指していた** —— §4.3 は Ollama の CVE 対応表で、
egress マトリクスは §3.3 である。ゲートが見ていたのは
「`src/main` の字面 ⊆ 表」の**包含だけ**で、要約の数は誰も見ていない。
§3.3 は「**下記以外のホストへの接続は存在しない**」という絶対の否定を置く節なので、
その規模を表す数が静かにずれるのは具合が悪い。

**(B) 不変条件の数。** 表は `| 1 |` から `| 16 |` まで番号を振っているのに、
§8.1 の見出しは「不変条件 **15** 個」、この表も **15** だった。#16 を足した人が
どちらの数も直していない。数そのものが「CI が何件を強制しているか」の主張である。

metric を 4 つ足した (§3.3 の見出し / この表のホスト数 / §8.1 の見出し / この表の
不変条件数)。**数を出す解析は 1 つに寄せた** —— `documentedEgressHosts()` を
egress の照合と指標の両方が使う。数え方を 2 つ持てば、必ずどちらかが古くなる
(それが今日の 4 つの数字の正体だった)。

対照は 2 本とも**実物に対して**取った: §8.1 に 17 行目を足すと 2 つの metric が
`16 → 17` で鳴り、§3.3 に宛先を 1 行足すと `29 → 30` で鳴る。

**1 本目の対照は空振りし、それは私の対照が間違っていた** —— §3.3 の Host は
**2 列目**なので、1 列目に偽ホストを書いた最初の対照では数が動かなかった。
**鳴らない対照は「合格」ではなく、まず対照自身を疑う**。

#### 変異検査の点数は総合しか見ておらず、死んだ 1 ファイルが見えなかった (2026-09-07)

`docs/QUALITY.md` は変異検査の点数の**正典**で、他の文書はこれと突き合わされる。
鮮度の検査 (`scripts/cross-doc-consistency.cjs` の `checkMutationScoreFresh`) は
「doc の点数が `stryker.config.json` の `thresholds.break` を下回っていないか」を見る。

**ところが読んでいるのは「Mutation score (total / covered)」の総合 1 行だけだった。**
同じ文書はファイルごとの表も持ち、そこは誰も見ていない。実測すると **246 行のうち
1 行が 0.00%** で (`src/shared/taxConsumption.ts`)、246 ファイルの総合はこの 1 件では
動かないので**総合は緑のまま**だった。気付いたのは表を数値で並べ替えたからで、
見た目 (245 行が 100.00) では隠れる。

**危ないのは、0.00 が 2 つの別物を区別できないこと**:

 - `mutate` に載せたのに**どの検査も覆っていない**モジュール
   —— 変異検査が存在する理由そのもの
 - モジュール直下の定数しか持たず、full run では静的変異体が「未到達」に落ちる
   だけのファイル (`stryker.config.json` の注記にある既知の形)

どちらも `0.00 | 0 殺 | 0 生存 | N 未到達` と出る。**前者を後者に見せかけて出荷できる。**

`checkPerFileMutationScores` を足した —— 閾値を下回る行は
`PER_FILE_BELOW_THRESHOLD` に理由つきで載っていなければ落ちる。台帳は**逆向きにも**
照合する: 直ったのに残っている行と、表から消えた行も落とす (「直ったのに台帳に残る」は、
次に本当に死んだファイルが来たときの目隠しになる)。表の行数に下限も置いた
(実測 246・下限 200) —— 表の形が変わって 0 件になったときに「問題なし」と読ませない。

今日の 1 件は**後者かつ既に古い**ものだった。subset 実行で実測すると
`src/shared/taxConsumption.ts` は **100.00% (39 殺・生存 0・未到達 0)** —— パス 10 で
判定関数と検査が入っている。台帳にはその実測値を理由として書き、次の週次実行で行が
更新されることを記した。**「今日はたまたま無害」は仕組みではない。**

self-test 11 件 (実在した形 / 台帳が在れば鳴らない / 理由が短い / **直ったのに残る** /
**表から消えた** / 全部 100 なら鳴らない / 行が少なければ鳴る / 閾値と設定と doc の
読めない組み合わせ 4 件)。対照は**実物**で取った —— 台帳を空にすると、実際の
`docs/QUALITY.md` に対してファイル名つきで鳴る。

**self-test が私の重複報告を教えてくれた**: 最初は理由の字数を前向き・逆向きの両方で
見ており、短い理由 1 件で 2 件報告していた。同じ問題を 2 度言う検査は、件数を
期待値にできない。字数は前向きだけで見る形に畳んだ。

#### 「復旧不可な形で消去されます」は、消えなくても同じ顔をしていた (2026-09-07)

`src/renderer/security/vault.ts` の `wipeAndReset` は **`onsuccess` / `onerror` /
`onblocked` のどれでも `resolve()`** していた。解決させるのは正しい判断で、注記も
理由を書いている (投げると UI がハングして、消せない端末で操作不能になる)。

**ところが呼ぶ側 2 か所は、解決したことを「消えた」と読んで無条件に
`window.location.reload()` していた。** 他のタブが IndexedDB の接続を掴んでいると
削除は `onblocked` に落ちて**何も消えない**ので、

 - 画面の約束「保管中の全トークン・暗号化メタデータ・現在のリカバリーキーが
   **復旧不可**な形で消去されます」に反して**データは残る**
 - 「実行後は…**最初のセットアップ画面**に戻ります」と書いてあるのに、保管庫は
   まだ初期化済みなので戻るのは**ロック解除の画面**
 - 唯一の報せは `console.warn` で**利用者には見えない**。しかも「500ms 後に
   `indexedDB.databases()` で本当に消えたか見る」後追い診断は、直後の
   `reload()` で**タイマーごと消えていた** —— 原理的に誰にも届かない診断だった

ロック画面側の「完全初期化」(`src/renderer/security/LockScreen.tsx`) が特に悪い。
押すのは**パスワードもリカバリーキーも失って閉じ出された本人**で、何も消えずに
同じロック画面へ戻れば「ボタンが壊れている」としか見えない。

解決を保ったまま**結果を返す** (`WipeOutcome = 'deleted' | 'blocked' | 'failed'`) 形に
変え、呼ぶ側は「消えた時だけ再読込する」と書けるようにした。文面は
`describeWipeOutcome()` の 1 か所で作る (呼ぶ側が 2 つあり、同じ結果に違う説明を
出す理由が無い —— 打ち手はどちらも「他のタブを閉じて、もう一度」)。届かない
後追い診断は消した。

**消す前に他のタブへ施錠を配る** (`announceLockToOtherTabs()`)。理由は 2 つで、
(1) 他のタブが書き込み中でなくなるので `onblocked` を踏みにくい、(2) 消した後に新しい
保管庫を作ると、生きた鍵を持ったままのタブが**新しい保管庫では読めない暗号文**を書ける。

**ここで `lockEverywhere()` を使うと直しが台無しになる** —— 購読している `App` が
押したタブを即座にロック画面へ差し替えるので、**設定ページが unmount して結果を
報せられない**。消せなかった理由が、まさにそれが要る場面で誰にも届かなくなる。
実測で一度そう書いてしまい、`VaultControls` だけを描く検査では**見えなかった** ——
`App` を丸ごと動かす検査を足して留めた (検査の harness が実物より狭いと、直した
つもりの穴がそのまま残る)。

**配るだけにするには、送受で同じ 1 本の `BroadcastChannel` を使う。**
実 Chromium で 2 つを測った (`file://`):

```
  送った channel 自身が受け取ったもの        → []        (受け取らない)
  同じ文書の別の channel が受け取ったもの    → ["lock"]  (受け取る)
```

つまり送信ごとに新しい channel を作ると、**このタブの中継が自分の合図を拾って自分を
施錠する** —— jsdom だけの癖ではなく、実ブラウザでもそうなる。1 本に固定すれば
除外は上段の仕様が保証する (「道は 1 本だけ作る」を検査で留めた)。

消す側のタブの鍵は `wipeAndReset` が落とすが、**消えた時だけ**落とす —— 消せなかった
なら何も変わっていないので半分だけ適用せず、利用者は他のタブを閉じてもう一度押せる
(落としてしまうと「解錠のまま鍵は死んでいる」という、直前のパスで直したのと同じ
食い違いを作る)。

`onblocked` / `onerror` は fake-indexeddb では起こせないので、`deleteDatabase` を
差し替えて**その枝だけ**を通す —— これで以前 `Stryker disable all` を掛けていた
多タブの枝が測れるようになった。対照 3 本 (設定ページの分岐を外す / ロック画面の
分岐を外す / どの枝も `'deleted'` を返す) は、それぞれ狙った検査だけを落とす。

**私の検査自身も対照に落とされた**: 最初は消せなかった証拠を
`toContain('他のタブ')` で見ていたが、**すぐ上の施錠の札**にも
「同じ保管庫を開いている他のタブも施錠します」と書いてあるので、文言が 1 つも
出ていなくても通る空の検査だった。`'failed'` の側で
`not.toContain('他のタブ')` が落ちて気づいた ——
**同じ画面の中に似た語が在るときは、その文面だけが持つ句で見る。**

#### 「今すぐロック」は、アプリも他のタブも施錠していなかった (2026-09-06)

`src/renderer/security/lockWorkspace.ts` は 2026-08-23 に作った施錠の門である ——
鍵を落とす行と画面を施錠表示にする行が並んでいると、前者だけ消えても全検査が
緑のまま通る (実測) ので、両方を 1 つの名前の中へ入れた。

**ところが、利用者が実際に押す施錠はその門を通っていなかった。** 設定ページの
「Vault を今すぐロック」は、門が消したはずの形をそのまま持っていた ——
`getVault().lock()` を直に呼び、見た目は **そのページの局所状態**を立てるだけ。
実測した中身は 3 段で悪い:

1. **門の迂回。** production で鍵を落としているのは、門の外ではここ **1 か所だけ**
   だった。門は在るのに一番目立つ施錠がそこを通らず、しかも誰も「全ての施錠経路が
   門を通ること」を測っていなかった (= 名簿を作る物が名簿に載っていない形)。
2. **アプリは施錠されない。** `src/renderer/App.tsx` の解錠状態はマウント時に 1 度
   だけ読むので、**ロック画面は出ない**。サイドバーで他のページへ移れば見た目は
   解錠のまま、資格情報の読み出しだけが落ちる —— しかも `getToken` は例外を飲むので
   **「トークン未設定」と区別が付かない** (`src/renderer/security/vault.ts` の
   `requireKey` の注記にある通り)。画面が言う「再度使うにはマスターパスワード入力が
   必要です」は誰も要求しない。ロック画面が出るのは、そのあと自動施錠が落ちる
   hidden 5 分 / 放置 15 分の後だった (偶然そう見えていた)。
3. **他のタブに届かない。** 鍵は JS 文脈ごとに持つので、同じ保管庫を開いた別のタブは
   **生きた鍵を持ったまま**残る。画面の文面は「**席を離れる前に**押すと…即座に
   遮断します」で、席を離れた直後がまさに空白になる。

直し方は**見た目を呼び出し側の仕事から外す**こと。`onLocked` を引数で受けている限り
「局所状態を立てるだけのコールバック」を渡せてしまう (2 がそれ) ので、通知を
**購読**にした —— 画面へ知らせるのは `App` が 1 度だけ登録する購読の仕事で、施錠を
起こす側は「施錠する」以外を書けない。迂回そのものは型では止められないため、
**名簿を測る検査**を置いた (`src/renderer/security/__tests__/lockPathCensus.test.ts`) ——
production で鍵を落とせるのは門だけ。標本つきなので、許可外のファイルに同じ行が
有れば鳴る。

明示的な施錠と自動施錠は**別にした**: 自動施錠はこの文脈だけを施錠する
(タブが hidden になるのは「同じアプリの別のタブへ移った」時でもあるので、配ると
**利用者が今使っているタブを施錠してしまう**)。利用者が押した施錠は意図が
「アプリを閉じる」なので、同じ保管庫を開いた全てのタブへ配る。

配る道は `BroadcastChannel`。**実測 (実 Chromium)**: `file://` の 2 文書間でも届き、
送った文書自身には返らない (輪にならない)。`postMessage` の直後に `close()` しても
相手には届く。無い環境では黙って諦める —— そのタブは自分の自動施錠で落ちる。
受け手は受けても**配り直さない** (配らなければ輪はそもそも起こり得ない)。

**実機 2 枚のタブで確かめた** (`crossTabLock` suite): 同じ保管庫をタブ A・B で
別々に解錠し、A で「🔒 ロックする」を押すと **A も B もロック画面へ差し替わる**。
陰性対照は本物 —— 配る行を外して作り直すと、A は施錠され **B だけが解錠のまま
残って落ちる** (これが直す前の姿である)。単体側は 13 本 + App を丸ごと動かす 4 本で、
配る / 配らないの別、受けても配り直さないこと、道を閉じること、
`BroadcastChannel` が無い環境でも施錠が成立することを留める。
`src/renderer/security/lockWorkspace.ts` は変異検査 **100%**。

#### 同じ id への書き換えの鎖は、タブをまたいでいなかった (2026-09-06)

`store.update` は「読む → 復号 → 混ぜる → 暗号化 → 書く」で、暗号化が非同期なので
読みと書きが**別のトランザクション**になる。2026-08-23 の実測では、その隙に別の
書き換えが挟まると **lost update** (`{a:2}` と `{b:3}` を同時に投げると `a` が消える) と
**消したはずの record の復活** が起き、しかも**どちらも呼んだ側には成功として返る**。
これは id ごとの鎖 (`perId`) で直してある。

**ただし鎖はメモリの Map で、この JS 文脈の中だけの物である。** ブラウザ版は
単一の HTML を開くだけなので**2 枚目のタブは普通に開かれ**、別タブは別の鎖を持つ。
つまり上の 2 つの失敗が、同じ形でそのまま戻る (デスクトップ版は窓が 1 つなので
実質はブラウザ版の話)。

`serialize` の中身を **Web Locks (`navigator.locks`)** で囲んだ ——
錠の名前は `servicehub.record.<id>` で、オリジン単位なのでタブをまたぐ。
無い環境 (jsdom の検査・拒まれる場合) では鎖だけで進む: 単一タブの保証は
変わらないので**壊れるより遅れるほうを選ぶ**。

**失敗の切り分けが要る。** `locks.request(name, cb)` は **cb の失敗もそのまま
reject する**ので、素朴に catch して `run()` を呼び直すと**書き換えが 2 回走る**
(1 回目は錠の中で実際に書いている)。`entered` の旗で「錠が取れたか」と
「操作が失敗したか」を分け、後者は再実行しない。**この取り違えは、データ損失を
直す変更がデータ破損を作る**形なので、対照で確かめてある (旗を外すと
「2 回書かない」の検査だけが落ちる)。

実機のタブ 2 枚は**ここでは試していない** (jsdom に錠も窓も無い)。確かめたのは
錠の名前・二重実行しないこと・錠が無い/壊れている環境での退避の 3 点で、
`src/renderer/data/store.ts` は変異検査 **99.65%** (残る 1 件は module 直下の
`DB_NAME`。週次の全実行では未到達として扱われる既知の形)。

**2026-09-28 (パス 499) に実機のタブ 2 枚で測った。** 実 chromium で `file://` の同じ HTML を
2 枚開き、片方 (B) が `servicehub.record.<id>` を持つ間にもう片方 (A) で同じ行を保存すると、
A の要求は **B から見た待ち行列 (`navigator.locks.query()` の `pending`) に同じ名前で現れ**、
その間 A も B も新しい値を出さず、B が放すと A の保存が届く —— 錠は 2 枚のタブで同じ物である。
e2e の `crossTabData` suite がこれを留め、対照 2 方向 (錠を外して鎖をこのタブの中だけにする /
錠の名前を呼ぶたびに変える) でどちらも「待つ」の 1 件が鳴る。

#### レコードストアの知らせと、開いた欄の保存が、タブをまたいでいなかった (2026-09-28 · パス 499)

上の錠は**書き込み同士**を並べるが、**古い表示から組んだ書き込み**は並べても直らない —— 並んだ順に
書けば、後から書く古い欄が先に書かれた新しい値を消す。実測 (直す前 · 実 chromium · `file://` の 2 枚):

| 操作 (タブ A) | タブ B |
| --- | --- |
| 投資信託の銘柄を 1 件足す | 一覧は 0 件のまま (保管層は 1 件) —— 再読込まで |
| その銘柄の評価額を 300,000 → 500,000 に書き換える | 一覧は 300,000 のまま。**B が開いていた編集の欄で名前だけ直して保存すると、評価額が 300,000 へ黙って戻る** (断り 0 文) |
| 7,777,777 円の売上を記録する | 経営サマリー (と、そこで組む金融機関等提出用の書面) は、その売上を含まないまま |

原因は 2 つで、**どちらか片方を直しても閉じない**:

1. **知らせがタブの中にしか届かない** (`src/renderer/data/collectionChange.ts`) —— 保管層 (IndexedDB) は
   オリジンで 1 つなのに、「変わった」の知らせは JS の Map だった。`BroadcastChannel` で別のタブへも配る
   (合図だけを運び中身は運ばない —— 封緘した記録の平文を別の文脈へ流さず、受けた側が合図ではなく保管層を
   信じるため。受け口は購読した時に開き、受けた合図は送り返さない)。
2. **編集の欄が開いた時の値で全部の欄を書く** —— 表示が新しくなっても、開いている欄の中は開いた時のまま。
   `store.updateIfUnchanged(id, 開いた時の中身, patch)` が**行ごとの鎖の中で**比べてから書き
   (`sameRecordData` —— 違う物を「同じ」と言うと上書きするので、迷ったら「違う」へ倒す)、
   書き換えられていれば何も書かずに今の行を返す。3 画面 (投資信託・不動産・士業の連絡先) は断って
   **入力を残し**、比べる基準を今の行へ移す (もう 1 度押せば知ったうえで上書きする)。

解析した実体を丸ごと `edit` へ渡す書き込みは `src/renderer/__tests__/editResultCensus.test.ts` が
構文木で数え、`editIfUnchanged` を通ることを要求する (実物 0 件)。残る窓 (Web Locks を使えない環境・
知ったうえでの 2 度目の保存・マージ復元) は `docs/REMAINING_WORK.md` の「パス 499」。

変異検査 (`npm run audit:mutate-changed` —— 5 ファイル / 515 変異体 / 52 分 55 秒) の初回は **98.91%** で break (99.8) を割った。
生存 3 + 未到達 2 はどれも**このパスで足した所**で、隣の `edit` / `add` には在る検査が新しい口に無かった —— 比べた後・書く前に
置換復元が行を消す窓 (`updateIfUnchanged` の `vanished` の枝)・断られた書き込みの種別 (`save`)・collection を差し替えた後の依存配列。
窓は時刻ではなく**暗号化の段を門にして**置換復元を挟んで作る (`storeConcurrency` の同じ窓の検査は時刻で作っている)。
3 件足して 5 つとも手で当てて狙った 1 件ずつが落ちることを確かめ、保管層 (`store`) と `useCollection` の 2 本を測り直して **100.00%** (Killed 359 / 生存 0 / 未到達 0・40 分 4 秒 —— 残る 3 本は初回で 100.00%)。

#### 最新の 1 件を採用する欄が、保管層より先に既定値で開いていた (2026-09-28 · パス 500)

水耕栽培の設定・経営ハイライトのしきい値・提出者情報と書式・運転の設定・品目の一覧・数値パラメータは、保存のたびに
行を足し (数値パラメータは最新の行を書き換え)、読む側は**最新の 1 件**を使う。上の 2 つ (錠・開いた時の中身との比較) は
**同じ行を書き換える**形のためのもので、この形には届かない —— 書く側が「今の最新」を知らないまま全部の欄を 1 件の新しい
行として足すと、その古い値が新しい最新になる。実測 (直す前 · 実 chromium · 同じ `file://` を開き直す):

| 欄 | 直す前 |
| --- | --- |
| 経営サマリーの水耕栽培 | `useState(保存値 ?? 既定値)` で開き、保存値は IndexedDB から後で届く —— **5 回とも既定値**で開き、販売単価だけ直して保存すると**保存していた 4 欄が既定値へ黙って戻った** (画面は「保存しました」) |
| 経営ハイライトのしきい値 | 読みの届く順で割れ、**5 回のうち 2 回**が既定値 |
| 提出者情報と書式 | 書面を開いた状態で来ると空欄で開き、書式の変更は描画した時の写しの提出者情報で記録を丸ごと書いた |

直しは 1 つの口 `src/renderer/data/useLatestForm.ts` に寄せた: 保管層が答えるまで欄を出さない・触っていない欄は最新に
付いていく (別のタブの保存にも)・保存は「開いた時の最新がまだ最新なら足す」を **1 つの readwrite 取引**で
(`store.insertIfLatest` —— 比べてから足すまでが 1 つの取引なので、錠に依らず IndexedDB の取引の直列化がタブをまたいで守る)・
断ったら入力を残して元を今の最新へ移す・一覧に足すような変更は今の最新に当て直す (`applyToLatest`)。

**数値パラメータ (最新 1 件を書き換える唯一の記録) は、最初の直しが古い行に書いていた。** 「読み直した行が読み直した時の
中身のままなら書く」(`updateIfUnchanged`) は**その行**しか比べないので、読んだ後・書く前に別の行が新しい最新として入ると、
書き換えは古い行に成功する —— 実測: `set(日数, 300)` は断りなく済み、300 は古い行にだけ入り、**有効値は 250 のまま**。
見つけたのは採用の census (`src/renderer/__tests__/latestAdoptionCensus.test.ts` —— 採用する collection への書き込みは
最新を比べる口だけ、を要求する) で、直しは `store.replaceLatestIfUnchanged` (1 つの取引の中で最新の目印 (id と updatedAt) を
比べ、同じならその行を置き換え、版をその行の updatedAt より必ず後ろへ進める)。

同じパスで、書き込みの答えと拒否を数える 2 つの census (`editResultCensus` / `storeWriteRejectionCensus`) が**口の一覧を
手で持っていた**ために、パス 499 / 500 の口を 1 つも見ていなかったことが分かった。口は hook の定義から導き、props で渡った
hook の結果 (`{...props}` の展開を含む) も追う形にした。e2e の `latestForm` suite が実 chromium の 2 タブで
「開き直すたびに保存値で開く」「1 欄の保存で他を戻さない」「触っていない欄は付いていく」「古い欄の保存は書かずに断る」を留める。
残る窓は `docs/REMAINING_WORK.md` の「パス 500」。

#### 危機時に見せる窓口の照合が、片方向だった (2026-09-06)

`src/renderer/data/counselorKnowledge.ts` は「テストで**全窓口が確証済み**を不変条件化する」と
書いていた。実際の検査 (`src/renderer/data/__tests__/sourceVerification.test.ts`) が
見ていたのは

> 確証済みの各件が、出荷する一覧に**在る**か

だけである。**危ないのは逆向き**で、危機応答で人に見せる `SUPPORT_RESOURCES`
(`src/renderer/data/counseling.ts`) に手打ちの窓口を 1 行足すと、**出典が 1 件も
無くても検査は全部緑のまま**通った。番号が古ければ、いま最も助けが要る人が
誰にも繋がらない電話を掛ける。自殺予防のダイヤルなので、影響は「表示の誤り」で
済まない。

`SupportResource` に `kind` を足し (`hotline` / `emergency`)、
`unverifiedSupportResources()` (`src/renderer/data/sourceVerification.ts`) が
**出荷する側から**照合する:

- `kind: 'hotline'` … `VERIFIED_SUPPORT_RESOURCES` に同じ `label|detail` が在り、
  `verifyClaim` が `confirmed` (独立 2 出典・うち公的 1) を返すこと。
  `detail` まで鍵にするので、**受付時間だけ書き換えた再確証なしの変更も鳴る**
- `kind: 'emergency'` … 119 / 110 を必ず含み、**自前のダイヤルイン番号を持てない**
  (未確証の窓口を `emergency` に隠せないようにする)

種別を欄にしたのは、**足す人の手元で規則が見える**ようにするため —— 窓口を
足す = `kind: 'hotline'` を書く = 出典が要る、が型から辿れる。

対照が決定的だった: 出典の無い窓口を 1 行足すと、**新しい検査だけが落ち、
以前からある片方向の検査は通り続ける** (24 passed / 1 failed)。守っていたつもりの
向きでは何も守れていなかったことが、そのまま見える。

番号の判定の境目も標本で留めた —— 先頭・末尾に置いた番号、区切りを除いた桁数
(8 桁は番号扱いしない・9 桁から番号扱い)。最初は緩い標本しか無く、変異検査で
5 件生き残って気づいた。`src/renderer/data/sourceVerification.ts` は **100% (80 変異体・無視 0)**
—— 以前は 28 殺・**5 件が未到達の static** だったので、方針の定数
(`DEFAULT_POLICY` / 公的種別) も読み直しで殺した。

#### lint:parameter-prose (`scripts/lint-parameter-prose.cjs`) —— 画面が刷る数字の出所

`src/shared/parameters.ts` の台帳に載せた値は利用者が上書きできる。計算は
`useParameters()` の有効値を受け取るが、**説明文や警告文がモジュールの既定定数を
直接刷っている**と、上書きした瞬間に**画面が自分の計算と違う数字を名乗る**。
台帳の設計注記が禁じている「設定できるのに効かない」の**裏返し**で、
こちらは効いているのに画面が古い数字で説明する。

2026-09-06 の 1 日で 5 件出た。最悪だったのは税務ページ ⑩-3 で、全額控除の要件
(課税売上割合 95% 以上・課税売上高 5 億円以下) を 3 か所で固定値から刷りながら、
判定 `canDeductFully` は上書きされた値で行っていた —— 割合の境目を 90% にした
利用者には、**90% で発火した ⚠ 警告が「割合 95% 未満」と嘘を言う**。
残る 2 件は経営分析の消費税 card の免税・簡易課税の境目 (同じ段落の中)。

**文言を直すだけでは次に足す人が同じ穴に落ちる**ので、使用そのものを台帳にした。
`parameters.ts` が import している定数 (実測 **111 個**) を renderer の
**251 ファイル**で走査し、直接使用を数える。既定への倒し込み —— `?? 定数`・
`|| 定数`・既定引数 `x: T = 定数`・「上書きされているか」を見る `=== 定数` ——
は規則の外 (いずれも**既定そのものについての式**なので嘘をつく形にならない)。
それ以外の直接使用は `ALLOWED` に理由つきで登録する (現在 1 件: 退化した帯の
三項による倒し込み)。走査が死んだら落ちる床を定数 90・ファイル 200 に置いた。

**三項は許さない。** `cond ? 定数 : x` は倒し込みだが、JSX の
`{cond ? 定数 : other}` と字面が同じで**刷るのと見分けが付かない**。同じ理由で
**1 行に定数が 2 回出たら許さない** —— `effective === 定数 ? '既定' : 定数` のように
許される形の隣で刷る抜け道を塞ぐ (行単位の検査なので、ここを見ないと 1 つ目の
形だけで行全体が通る)。self-test は 16 例 (★ 標本 6・対照 10)。

台帳に載っているのに**配線が留められていなかった**項目も同時に埋めた ——
`fullCreditRatioThreshold` / `fullCreditSalesThreshold` は
`src/renderer/pages/__tests__/parameterWiring.test.ts` に場面が無かった。60% に緩めると文言も判定も動く
(既定の入力は割合 80% なので、95% では満たさず 60% では満たす) ことを留めた。

#### lint:forbidden (`scripts/lint-forbidden-patterns.cjs`)

ランタイムソース **≥ 400 ファイル**を **38 個の禁止パターン** で scan し、
1 件でも検出すれば fail。

**走査の生存 (2026-09-07)。** 「1 件でも検出すれば fail」は、走査が的に当たって
いる限りの話である。この検査の錨は `KNOWN_SUPPRESSIONS` の双方向照合で、走査が
死んで例外の一致が消えれば鳴る —— 実測で `src` / `scripts` / `orchestration` の
どれを落としても鳴った。**ところが錨は「例外が在る場所」にしか無い。** `assets`
の根を落とすと **exit 0 のまま**で、そこに在る 1 本は `assets/sw.js`、つまり
**出荷される Service Worker** (単一 HTML の外で全タブに常駐する唯一のスクリプト)。
この根は 2026-08-22 に「丸ごと見えていなかった」から足したもので、その直しには
錨が無く、同じ形で黙って元へ戻れた。

区別が要る 3 つ: ファイルの**改竄**と**消失/改名**は `chain:verify` が鳴らす
(`assets/sw.js` は保護対象・どちらも実測で確認)。鳴らなかったのは
**ゲートが見るのをやめた**場合 —— 根を消す / 除外規則を広げる ——
だけである。そこに `SCAN_ROOTS` (根ごとの本数の床) と `MUST_SCAN`
(名前で在ることを確かめる出荷物) を置いた。実測 src 452 / scripts 76 /
build 0 / orchestration 3 / assets 1 = 532。`build` の床は 0 で、理由を
添えてある (アイコンだけ。ビルドフックが置かれた日に見るための根) ——
**「床が無い」と「床が 0」を区別する。** 床と名指しはゲート自身の中に在るので、
外側の証人 `src/shared/__tests__/forbiddenPatternWitness.test.ts` が
「出荷物が名指しに入っている / 実物の走査がそこへ届いている / 実物の根が床を
満たす」を別の紙から見る (対照 2 本: 名指しを空にすると 2 件・`assets` の床を
0 にすると 1 件落ちる)。

規則の一覧はここに写さず `FORBIDDEN_PATTERNS` (scripts/lint-forbidden-patterns.cjs)
を唯一の出典とする —— **以前はここに 13 個を書き写していて、実体が 26 個に
なっても誰も気づかなかった** (ファイル数も 57 のまま、実体は 466)。数だけは
`verify:arch` が突き合わせるので、規則を足し引きすればここも直さざるを得ない。

代表的なもの: `nodeIntegration`(`InWorker` / `InSubFrames` 含む) / `contextIsolation: false` /
`sandbox: false` / `webSecurity: false` / `allowRunningInsecureContent: true` /
`webviewTag: true` / `experimentalFeatures: true` / `enableRemoteModule: true` /
`dangerouslySetInnerHTML` / `eval(` / `Function(` (`new` の有無を問わず) /
`setTimeout('…')`・`setInterval('…')` の文字列形 / `.innerHTML`・`.outerHTML`・
`insertAdjacentHTML` / `document.write` / `addEventListener('message', …)` /
`shell.openExternal` (main / oauth 以外) / `window.open(` (web-shim.ts 以外) /
`redactSecrets` を通さない `body.slice(` / RFC 2822 ヘッダ行の自前組み立て /
Claude のモデル ID の直書き / 表への所属判定に `in` を使う形 /
マークアップ用エスケープ・色・制御文字の判定の自前実装 (それぞれの共有モジュール以外) /
`child_process exec|spawn` (scripts 以外) /
`/api/(pull|create|push|copy|delete|blobs|upload)` (ollama.ts / renderer 以外)。

エスケープの再実装を禁じるのは、`src/shared/escape.ts` の冒頭が
「アプリ全体で 1 つだけ持つ」と書いているのに、**2026-08 時点で写経が 3 つ
残っていた**ため (`src/main/clients/business.ts` / `src/main/clients/stocks.ts` の
`escapeHtml`、`src/renderer/data/stocksAnalysisWeb.ts` の `esc`)。実装が同じなら
実害は出ないが、この種の関数は片方だけ文字を足し忘れても見た目に出ない。
実際に取りこぼしはビルドスクリプト側で起きており、`scripts/gen-econ-asset-chart.cjs`
だけが `"` と `'` を落としていなかった。**説明が実装より先に「1 つだけ」と
言っていた**ので、説明ではなくゲートで固定した。`scripts/` は素の CJS で TS の
共有実装を読めないため対象外だが、落とす文字は 5 文字に揃えてある。

`setTimeout('…')` と `addEventListener('message', …)` は 2026-08 の監査で
**手で grep して 0 件を確認した**ものをそのままゲートにした (「手でやった検査は、
その場でゲートにする」)。前者は文字列を渡す形が eval 相当であるため、後者は
`postMessage` の受け口が `event.origin` を確かめないと任意のページから
アプリ内部へ命令を送れる入口になるため。どちらも現時点で 0 件なので allowFile は
持たせていない — 足すときは、なぜ安全かをこの台帳に書くことになる。

同じ理由で**色の判定**も 1 つにした。`#RRGGBB` の正規表現が
`src/main/clients/templates.ts` と `src/renderer/pages/TemplatesPage.tsx` に
1 つずつあり、さらに `safeColor` (3/6/8 桁 + 名前つきの色) が別にあって、
「色として妥当」の定義が 3 通りに割れていた。書き出し API の契約は
`isHexColor`（`#RRGGBB` のみ・main は throw / 画面は送信前に案内）、
描画時の緩い落とし方は `safeColor` と、役割で分けて `src/shared/escape.ts` に
両方置いてある。移設に伴い `templates.ts` にあった Stryker の Regex pragma は
**黙らせずに消えた** — 共有側でアンカー・桁数・文字クラスの変異体を全て殺せている
(`escape.ts` 28 mutants / 100%)。

**そして 2026-09-12 (パス 184) に、同じ 3 つのファイルで「本体」が同じ形をして
いたことが分かった。** 色の判定を 1 つにしたとき、**その色を埋める SVG の
組み立てそのものは 3 写しのまま残されていた** —— `templates.ts` の 8 つの
renderer、`web-templates.ts` の 8 つの `if` 枝、`TemplatesPage.tsx` の
`renderPreview` (自ら「Mirror of the backend renderers」と名乗っていた)。
実測すると **8 テンプレートすべてで、どの 2 つも一致しなかった**:

| | プレビュー | ブラウザ版の書き出し | デスクトップ版の書き出し |
| --- | --- | --- | --- |
| `<?xml … ?>` | ない | ある | ある |
| `role="img"` / `aria-label` | **ない** | **ない** | ある |
| `font-family` | **ない** | **ない** | ある (明朝 / ゴシック) |
| 長さ (プレゼン表紙) | 763 | 732 | 986 |

害は 3 つ。(1) 名刺・証明書・履歴書の見出しはデスクトップ版だけ**明朝**なので、
**プレビューで詰めた字面が書き出すと別の書体で組まれる** (字幅が違えば折り返しも
変わる)。(2) **代替テキストが付くのはデスクトップ版だけ** —— 同じテンプレートでも
ブラウザ版で書き出した SVG は読み上げできない。(3) 画面が「これが出ます」と
見せている物が、どちらのビルドでも出ない。

`src/shared/__tests__/templateCatalogParity.test.ts` は「**同じ id で同じ成果物を
出すはず**の表」と書いて id・寸法・既定値を突き合わせており、そこは完全に
一致していた。**成果物そのものを比べる者が居なかった。**

組み立ては `src/shared/templateSvg.ts` の 1 つに畳み、いちばん豊かな
デスクトップ版へ寄せた (他の 2 つは代替テキストと書体を失っていただけである)。
字数の上限も `TEMPLATE_FIELD_LIMITS` の 1 か所にして、画面の入力欄と
`validateParams` の両方が読む —— 画面は 80 / 120 / 48 / 400 を字面で持っており、
`templates.ts` の欄ごとの JSDoc は「40 字以内 / 80 字以内 / 200 字以内 /
24 字以内」と**実装の半分以下**を説明していた。留めるのは 3 本:

- `src/shared/__tests__/templateSvgAgreement.test.ts` — **実画面を描いて** `<img>` の
  data URL を復号し、両ビルドの書き出しと文字単位で比べる (25 検査)。
  「一致」だけでは貧しい側へ寄せても通るので、**寄せた方向** (代替テキスト・
  書体・証明書と履歴書の明朝) も直接留める
- `src/shared/__tests__/templateRendererCensus.test.ts` — 4 つ目の写しが生まれたら
  落ちる母集団の走査 (`<svg xmlns` かつテンプレート id 2 つ以上。
  パス 184 の前 3 件 / 後 1 件)
- 引数の入口は**畳まない** —— `validateParams` (IPC 境界・throw) と
  `normalizeTemplateParams` (既定値へ落とす) の差は意図的で、
  `src/shared/__tests__/templateParamsParity.test.ts` が理由つきで留めている

移設に伴い Stryker の `ArithmeticOperator` の帯 (座標計算の算術だけ測らない
139 行) も共有側へ移り、`lint:mutation-scope` の `KNOWN_BROAD` の行も移した
(台帳は双方向なので、移し忘れれば落ちる)。

**時刻を刷る所も同じ形だった** (2026-09-12 · パス 185)。保存値・取得値から
`Date` を作って刷る所は **7 か所**あり、**読めない値を断っていたのは 1 か所だけ**
(`src/renderer/data/backup.ts` の `backupExportedAt` —— パス 129 が
`Number.isFinite(Date.parse(v))` で書いた)。残り 6 か所は素の
`new Date(x).toLocale…()` を通す。これは例外を投げず、**英語で `Invalid Date` を
返す**ので、日本語の画面に本物の時刻と並んで出る。

`components/CloudSyncPanel.tsx` には `try`/`catch` が在ったが、**この場合に
catch は一度も走らない** (`new Date(1e20)` は投げない) —— 守っている向きが
違う形である (パス 12)。

数字の時刻にはパス 98 が `Number.isFinite` を足していたが、**`Date` の範囲を
見ていなかった**: `1e20` は有限で、しかも `new Date(1e20)` は Invalid Date。
`1e20` は**有効な JSON** なのでバックアップから持ち込める。境界は
`src/shared/isoDate.ts` の `MAX_TIMESTAMP_MS` (ちょうどまで有効・1 超えると無効)。

判定を `src/shared/isoDate.ts` の `parseTimestamp` 1 つにし (`YYYY-MM-DD` の綴りを
読む `parseIsoDate` と同じファイル —— **日付を読むのは 1 ファイル**)、7 か所
すべてが通る。`src/shared/__tests__/timestampPrintCensus.test.ts` が
`new Date(<引数>)` の値を `toLocale…` へ渡す形を原文の走査で禁じる。

**この走査は対照が広げさせた**: 最初の規則は直に繋いだ形
(`new Date(x).toLocale…`) だけを見ており、`CalendarPage` が直す前に書いていた
2 段の形 (`const d = new Date(x);` → `d.toLocaleString(…)`) を**見逃していた**
—— つまりこのパスを始めた当の欠陥に当たらない規則だった。対照 C1 で元の形へ
戻したときに鳴らなかったので気付いた (パス 183 の対照 C3 と同じ形)。

同じパスで `CalendarPage` の**終了 ≤ 開始**も画面で断るようにした。Google は
この組を 400 で拒むので「押せば必ず失敗する」操作で、画面には API の英語の
文面だけが出ていた (パス 109 の家系)。

**断り書きの数字そのものがずれていた例** (2026-09-12 · パス 186)。`AssistantPage` の
egress の断り (パス 106 / 107 が置いた「何が外へ出るか」) は「直近 16 **往復**までの
会話」と書いていたが、送るのは `history.slice(-TURN_WINDOW)` ——
**平らな発話の列の末尾 16 発話**で、往復 (利用者 + AI の 1 組) に直すと約 8 往復。
**送る量を 2 倍に述べていた。**

`pages/__tests__/aiEgressDisclosed.test.ts` には**この文を読む検査が既に在った** ——
「会話と書いてあるか」「数字を字面で写していないか」までは見ており、
**単位は見ていなかった**。正しい文を見て、違うことを訊いていた (パス 12 の家系)。
いまは単位 (`${TURN_WINDOW} 発話`) をそこで留め、**実際に送る件数**は
`pages/__tests__/assistantContextWindow.test.ts` が画面を描いて `invoke` の
payload を数える (数字と文面だけ合わせても「口はあるが繋がっていない」になる)。

`what:` は**1 つのテンプレートリテラル**で書く —— 走査の `whatOf` は `what:` の
最初のリテラルだけを読むので、`+` で連結すると文の後半が検査の外に出る
(直している途中で一度そうしてしまい、`往復` を見る検査が鳴って気付いた)。

**パス 185 の走査は、暦の部品を読む形を見ていなかった** (2026-09-12 · パス 188)。
パス 185 は `new Date(x)` → `toLocale…` を禁じたが、`Date` から読み出す口は他にも在り、
**`toISOString` は「返す」のではなく「投げる」**:

| 読み口 | 読めない `Date` での振る舞い |
| --- | --- |
| `toLocaleString` ほか | 英語で `Invalid Date` を返す (刷られる) |
| `getFullYear` / `getHours` ほか | `NaN` を返す (`NaN/NaN/NaN NaN:NaN` と刷られる) |
| **`toISOString`** | **`RangeError: Invalid time value` を投げる** |

実測 7 か所のうち、**到達するのは 2 つ**だった (残り 5 つは自前の時計か定数 ——
床として通しただけで欠陥ではない):

- `src/shared/api/cursor.ts` の `toIsoDate` は `normalizeUsage` が `api.cursor.com` の
  JSON の `date` をそのまま渡す所で、`Number.isFinite` だけを見ていた。**`1e20` は
  有限で有効な JSON**なので、**1 行の日付が読めないだけで取得そのものが失敗する**。
- `src/renderer/pages/LibraryPage.tsx` の `formatDate` は `NaN/NaN/NaN NaN:NaN` を刷り、
  `formatBytes` は `NaN MB` を刷っていた (見出しの合計も 1 件混ざれば `NaN MB`)。

**ライブラリの読み口には、表示より重い欠陥が 2 つ在った。**
`list()` は `cur.value as LibraryItem` と**無検査でキャスト**していた:

1. **`size: NaN` は 50 MB の上限を丸ごと無効にする。** `enforceLimits()` は
   `all.reduce((a, it) => a + it.size, 0)` で合計を作り `total > MAX_BYTES` で古い物を
   消すが、**`NaN > MAX_BYTES` は必ず false** —— 件数の上限だけが残る。
2. **`createdAt: NaN` の控えは `list()` から丸ごと見えない。** `NaN` は IndexedDB の
   有効なキーではないので `index('createdAt')` の走査に載らず、一覧に出ず・「削除」も
   押せず・容量の集計にも入らないのに場所は占める (パス 136 の「消せない物を作らない」)。

`metaFromStored` が読めない欄を `null` にし (行は落とさない —— `id` が在れば消せる)、
`list()` は索引の後に**本体も走って索引が拾えなかった控えを足す**。画面は
「時刻不明」「サイズ不明」と言い、合計から外した件数を `[data-library-unreadable]` に刷る。

**そして走査そのものが壊れていた。** パス 185 の `rawDatePrints` はコメントと文字列を
**並べた `replace`** で落としており、**行コメントの規則が文字列の中の `https://…` にも
当たる**。`'https://api.cursor.com/…'` は `'https:` になって**閉じない引用符**が残り、
その引用符が次の引用符と対にされて**間の本物のコードが消える**。実測で、
`cursor.ts` を元の形へ戻した対照が**鳴らなかった** —— 走査はそのファイルの後半を
見ていなかった。状態を持つ `stripNonCode` に替え、その壊れ方を標本で留めた
(`src/shared/__tests__/timestampPrintCensus.test.ts`)。

**「今」の写しは免除する** —— 引数が同じファイルで `new Date()` (引数なし) を受けた
識別子なら、それは必ず有効な `Date` である (`EmotionsPage` の 30 日スパークライン)。
台帳の免除ではなく**判定**で外し、両方向に標本を添えた。

**「合計しか出さない」も同じ形だった** (2026-09-12 · パス 187)。不動産投資 /
投資信託 / 士業の 3 画面は、同梱の見本 (snapshot) の行と利用者が登録した行を
**1 本のリストにまとめて集計**する (追加ゼロでも画面が空にならない設計)。
一覧の行には「デモ」の印が付くのに、**タイル・見出し・試算には付かない**。実測:

| | 合計 (見本を含む) | 自分の分 |
| --- | ---: | ---: |
| 不動産 家賃収入 (月) | ¥913,000 | ¥90,000 |
| 不動産 月次キャッシュフロー | +¥248,000 | +¥5,000 |
| 投信 評価額 | ¥8,340,140 | ¥100,000 |
| 投信 評価損益率 | +14.6% | +5.3% |
| 投信 実質コスト 5 年累計 | ¥594,505 | ¥7,128 |
| 士業 連携 | 2 名 | 1 名 (顧問料は見本の値) |

最後の 2 行が一番効く。「実質コスト」の節は `totalValuation` を**元本として**
コストを複利で積むので、自分の 10 万に対し **83 倍**の負担を刷っていた。
士業の見出しの「顧問料」は snapshot の値で、この画面は連携先ごとの顧問料を
持たない —— 自分の税理士を登録しても ¥33,000 は見本の額である。

**規準は同じファイルに在った**: `computeFundPortfolio` は 2026-09-09 (パス 123)
から銘柄ごとに `demo` を受けているのに、隣の `computeRealEstatePortfolio` は
受けていなかった。いまは両方が `demoCount` / `userCount` / `userOnly` を返し、
文面は 4 つの純関数が 1 か所で持つ (`demoMixNote` / `fundDemoMixNote` /
`fundCostPrincipalNote` in `src/renderer/data/investments.ts`,
`shigyoDemoMixNote` in `src/renderer/data/shigyoDirectory.ts`)。

**見本の基準費用は自分の側に入れない。** snapshot の運営費用 ¥380,000 と返済
¥200,000 を自分の分に足すと、同じ人の手残りが +¥5,000 → **−¥575,000** (符号が
逆) になる。`src/renderer/data/__tests__/demoMixNote.test.ts` がこの対照を持つ。

母集団は走査で数える (`src/renderer/__tests__/demoMixDisclosureCensus.test.ts`)
—— 見本の行の目印 `user: false as const` を持つ画面はすべて `data-…-demo-mix` の
断りを要求される。**粒度はファイル単位**で、ShigyoConsole のように 2 本の
リストを混ぜる画面では「1 本について述べていれば通る」——
どのリストで何を述べるかは画面のテストが持つ。

**「1 度も起きていないこと」を「±0 という成績」として刷る面も在った**
(2026-09-12 · パス 189)。株式の「ペーパー口座」の 5 タイル ——
現在資産 / 現金残高 / **損益** / 初期入金 / 取引履歴 —— は、画面と
書き出す HTML と書き出す Markdown の **3 面**で同じ組を刷る。実測
(`fetchStocksSnapshotImpl` に既定の差し替え口):

```
  watchlist   7203.T:hold 9984.T:hold 6758.T:hold AAPL:hold MSFT:hold
  positions   {}          history 0 entries
  cash        1000000     initialCash 1000000     equity 1000000
  pnl         0           pnlPct 0
```

3 面が揃って「**損益 +￥0 (+0.00%)**」を**緑で**刷る —— 1 度も約定していない
口座について。0 は偶然ではなく、理由が 3 つ重なっている:

| # | 理由 | 帰結 |
| --- | --- | --- |
| 1 | 取得のたびに `createPaperPortfolio(1_000_000)` から組み直す | 「取引履歴 N」は蓄積した記録ではない (2 度取っても 0) |
| 2 | `applySignal` は `last.close` で買い、評価も同じ `latestClose` | 買いが起きても `equity === initialCash`、**損益は構造上 ±0** |
| 3 | `SMA_CROSSOVER_STRATEGY` は最終足の**交差**だけを見る | 同梱のモック系列は滑らかなので 1 度も出ない |

3 の母集団は閉じている —— `createMockStocksDataSource` の種は
`(symbol.charCodeAt(0) || 1) * 1000` で**先頭 1 文字しか効かない**ので、
`isSafeSymbol` が通す 39 文字が全部である。実測 **39/39 が hold**
(`src/main/clients/__tests__/paperAccountReality.test.ts` が総当たりで留める)。
だから「買い」の絞り込みは**必ず**空になり、「取引履歴」の節
(`history.length > 0` の枝) は 1 度も描かれない。

ブラウザ版はさらに単純で、`buildStocksSnapshot` が
`{ cash: 1_000_000, initialCash: 1_000_000, positions: {}, history: [] }` という
**固定のリテラル**を返す (ペーパートレードを一切行わない)。それでも帯は
「過去データでの分析・シグナル生成・**ペーパートレードのみ稼働中**」と
名乗っていた —— パス 161 が直した「実行形態に依る文を無条件に刷る」形の再発。

規則は `src/shared/paperAccount.ts` に 1 つ置いた (`paperAccountView` は
取引 0 件なら `pnl` / `pnlPct` を `null` にし、`pnlLabel` / `pnlSubLabel` /
`pnlColor` が「—」「取引 0 件 — 損益は算定できません」「中立色」を返す;
`paperAccountNote` / `simulationScopeNote` が実行形態ごとの文を持ち、
`paperAccountExportNote` が同じことを書き出しに載せる —— 断りが画面にだけ
在って渡す物に乗らない形はパス 41 で 1 度直している)。

**時価評価の写しは 2 つ残っていた。** `src/main/clients/stocks.ts` は 2026-08 に
「時価評価は `portfolioEquity` に 1 つだけ置く。…値段の取り違えは画面に出ないので、
写し間違えても気付けない形だった」と**書いた**のに、実測ではその宣言の外に
`src/renderer/pages/StocksPage.tsx` の `useMemo` と
`src/renderer/data/stocksAnalysisWeb.ts` の私用 `portfolioEquity` が在った。
**散文の宣言は鍵にならない** —— `portfolioEquity` / `watchlistPrices` を shared へ
移して main とブラウザ版は再輸出で読み、
`src/shared/__tests__/paperEquityOneRule.test.ts` が「保有 × 値段を累算器へ
足し込む形」(`+= x.shares *`) が所有者の外に現れたら鳴る走査を持つ
(1 取引の現金の動き `const cost = shares * price` は別の量なので当たらない)。

**鳴らなかった対照を 1 つ記録する。** `if (price != null) equity += pos.shares * price`
を `equity += pos.shares * (price ?? 0)` に替えても何も落ちない —— `+= 0` は
足さないのと同じで、**等価な変異**だった。鳴る対照は
`price ?? pos.avgCost` (値段が分からない玉を取得原価で埋め、「持っていないお金」を
資産に載せる) で、これは 4 本落ちる。

**既存の検査 8 本が私の変更で落ちた**のも記録に値する。どれも雛形が
`history: []` のまま「+￥0」「+10.00%」「緑」を期待しており、
**検査の側が「1 度も約定していない口座の損益」を正解として留めていた**。
金額と色の検査は約定が在る口座に当てるべきもので、雛形に取引 1 件を足して
そのまま通る (期待値は変えていない)。

**渡す物が画面の図と別だった面も在った** (2026-09-12 · パス 190)。
チームレーダーの「SVG を保存 (Canva 用)」は、画面が `title` **だけ**を送り、
デスクトップ版は本体を**保存済み状態**から読んでいた。実測:

```
  svg title   編集したタイトル｜編集した部署 (2026-09-12)   ← 画面が送った値
  svg header  部署: 保存した部署 · 評価時点: 2026-01-01     ← 保存済み状態
  svg axes    営業力 | 顧客対応力 | プレゼン力 | …          ← 常に CANONICAL_AXES
```

1 枚のファイルが**2 つの部署・2 つの評価時点**を名乗り、まだ保存していなければ
同梱の見本 3 人が書き出される。画面は何も言わない。しかも `TeamRadarState` に
`axes` の欄が無かったので、**画面で付け直した軸名は保存にも書き出しにも 1 文字も
届かない** (下書き = localStorage にしか残らない)。パス 118 の「口はあるが
繋がっていない」の再発である。

3 つ目は幾何だった。`renderTeamRadarSvg` は `m.scores[i] ?? 0` を 2 か所で使い、
評点の無い軸の頂点が**中心そのもの**に落ちる (実測 720×720 で `360.0,370.0` = cx, cy)。
画面の `RadarChart` は 2026-09-09 (パス 65/66) からその幾何を拒んでいたのに、
**渡す物の側だけ**が古い形だった (パス 41 の「断りが画面にだけ乗る」+ パス 66 の
「1 か所しか直していない」)。

**ブラウザ版は既に正しかった** —— `web-shim.ts` は `tryGrabSvgFromPage()` で
画面の SVG をそのまま出す。**デスクトップ版だけが 2 つ目の実装で外れていた。**

**欠測はもう 1 つの形で画面にも残っていた。** `RadarChart` が見ていたのは
`null` / `undefined` だけで、**未評価の `0` は中心に描かれていた** ——
同じ画面の評点の欄が `isEvaluatedScore` を見て「—」と刷っているその横で。
0 が入る道は下書きで、`sanitizeRadarDraft` の `finiteOrZero` が数でない値
(古い版・手で直した localStorage) を 0 に倒す (評点の入力は 1-5 の range なので
画面からは書けない)。

直した形:

| 置いた物 | 役目 |
| --- | --- |
| `src/shared/radarPlot.ts` | `isPlottableScore` (欠測の判定 1 つ) / `planRadarPlot` (誰を描くか) / `omittedRadarNote` (誰の何が欠けたか) / `axisName` |
| `src/shared/teamRadarState.ts` | `TeamRadarState.axes` (省略可 —— 既存の保存値をそのまま読む) と `validateTeamRadarState` の判定 |
| `src/main/clients/teamradar.ts` | `export-svg` の payload に `chart` (画面の図)、`save-state` に `axes`。SVG は描かなかった人を**図の中に**書く |
| `src/renderer/data/memberCare.ts` | `isEvaluatedScore` が `isPlottableScore` へ委譲 (写しを持たない) |
| `src/renderer/pages/TeamRadarPage.tsx` | 図・凡例・注記が同じ計画を読む。書き出しと保存に軸名を送る |

**`verify:arch` の payload 台帳が私の直しの穴を教えた** —— `SaveStatePayload` に
`axes` の欄が無い間、画面が送った軸名は `saveTeamRadarStateImpl` の分解で
**黙って落ちていた**。同じパスの中に同じ形が残っていた。

**「`--self-test` と書いてある」ことと、「`--self-test` が在る」ことは別だった**
(2026-09-12 · パス 191)。`scripts/public-host-guard.cjs` は週次 CI
(`knowledge-auto.yml --links=400`) が出典 URL の生死を確かめるときに、第三者の
`302 Location:` で runner の網の内側へ向けられる経路を塞ぐ関門である。その冒頭は
こう書いていた:

```
 * 使い方:
 *   node scripts/public-host-guard.cjs --self-test
```

**`selfTest` は存在しなかった。** 関数も CLI の分岐も無く、引数を何にしても
黙って exit 0 を返す。書いてあるとおりに叩いた人は「関門は無事」と読む。

この形は 2026-08-25 の census を**すり抜けていた**。あのとき self-test を持つ
`scripts/*.cjs` 28 本を 1 本ずつ壊して終了コードを測ったが、数えたのは
**実装している物**だったので、名乗るだけのこれは母集団に入らなかった。
起動経路を数え直した実測 (npm / workflow / **vitest** の 3 経路):

```
  --self-test を名乗る script      38 本
    実装していて、走っている       37   ← 前回「2 本が孤児」と書いたのは私の
                                        計測が vitest を経路に数えていなかった誤り
    名乗るだけで実装が無い          1   ← public-host-guard.cjs
```

**走っていなかった分だけ、測られていなかった。** 行カバレッジで 126 文のうち
**18 文が一度も実行されていない**。中身は関門の要そのものである:

| 走っていなかった判定 | 何を塞ぐか |
| --- | --- |
| `parsed.username !== ''` | 資格情報を URL に載せた出典 (`https://u:pw@host/`) |
| `64:ff9b::/96` の埋め込み IPv4 | NAT64 経由の IMDS (`[64:ff9b::169.254.169.254]`) |
| `2002::/16` の埋め込み IPv4 | 6to4 経由の IMDS |
| `::a.b.c.d` (IPv4-compatible) | 同上 |
| `resolvesToPublicHost` の早期 return 全部 | 解決できない名前 → deny・答えが空 → deny・リテラルは解決しない |
| `expandV6` の境界 6 つ | ゾーン ID・`::` が 2 つ・hex でない群・8 群の完全形・埋める余地が無い形 |

**振る舞いはどれも正しかった** —— 34 形を手で当てて確かめた。無かったのは、
それを留めておく物である。

**そして、留めていなかった側でずれていた。** この判断は 3 実装ある
(`src/renderer/network/proxy.ts` = client / `docs/PROXY_EXAMPLE.md` = Worker / この関門 = CI) が、
`src/renderer/network/__tests__/proxyWorkerParity.test.ts` の比較は**リテラル (IP) の標本に限る**と明記して
**名前を比較の外に置いていた** —— 「名前は解決してから判定するから」。
その理由は正しいが、**解決を待たずに落とす名前**が両側に在る (loopback を指す
名前。hosts の書き換えと検索ドメインの補完で揺れるので、揺れる物を唯一の守りに
しないため)。そこが比較の外だった。名前 21 形を当てると **11 形で答えが違い、
ずれは両方向**だった:

```
  CI 側だけが通していた : localhost. / LOCALHOST. / ip6-localhost / ip6-loopback
                          ← 末尾ドットの迂回は 2026-07 の監査が client 側で
                            見つけて直したもので、CI 側には来ていなかった
  client だけが通していた: foo.localhost / foo.localhost.
                          ← RFC 6761 §6.3 は `localhost.` 直下の**すべて**を
                            loopback と定める。完全一致しか見ていなかった
```

つまり**両方が相手の穴を持っていた**。client 側は 2026-07 の監査と 2026-08 の
変異検査を通った、このリポジトリで最も固い部類のファイルである —— それでも
「比較の外に置いた区域」では 2 形を通していた。

直した形:

| 置いた物 | 役目 |
| --- | --- |
| `scripts/public-host-guard.cjs` の `selfTest` | 65 件の対照 (塞ぐ 31 / 通す 9 + URL 13 + 解決 12)。CLI の受け口と `module.exports` も付けた |
| 同 `LOOPBACK_NAMES` / `trimDots` | loopback の別名 3 つと、先頭・末尾ドットの正規化 (client と同じ規則) |
| `src/renderer/network/proxy.ts` の loopback 名の枝 | `*.localhost` を足した (RFC 6761 §6.3) |
| `src/shared/__tests__/gateSelfTests.test.ts` | 「名乗ったなら叩くと走る」「実装が在るなら誰かが走らせる」の両方向 census + 関門の self-test を CI の中で実行 |
| `src/renderer/network/__tests__/proxyWorkerParity.test.ts` の名前の節 | 名前を受け取る 2 実装を同じ標本へ。**設計で分かれる組は「違うこと」を留める** (client は先回り・CI は解決後に見る) |
| `scripts/integrity-chain.cjs` の `PROTECTED` | 関門を保護対象へ (`src/renderer/network/proxy.ts` の三つ子の 3 人目だけ鍵が無かった)。ブロック #176 |

**census を作りながら 3 度自分で踏んだ** —— (1) 起動経路に vitest を数えず
「孤児 2 本」と誤った。(2) 名乗りを `/--self-test/` だけで見たので、**他の
ファイルについて書いた注記**が名乗りとして当たった (`integrity-chain.cjs`)。
(3) 起動経路を「テストが名前に触れている」で数えたので、散文で名前を挙げている
だけのファイル (census 自身) が経路として数えられた。どれも**緩い判定が
「走っている」を作ってしまう**形で、規則を実際の書き方へ当てる標本
(`advertises` / `DISPATCHES` / `DEFINES` の 2 形ずつ) を同じ検査に添えて留めた。
判定は「関数が在るか」ではなく**引数の受け口が在るか**にした —— 欠陥は
「関数が無い」ではなく「叩いても何も起きない」だったから。

**母集団を「仕組み」で引くと、同じ危険が別の経路で外に落ちる** (2026-09-13 · パス 192)。
`ServiceActionPanel` (不動産投資 / 投資信託に載る「業務操作」) には独立した操作が
2 つ在る —— 業務メモの記録 (`record-entry`) と改善提案 (`advise`)。この 2 つが
**1 つの `phase` と 1 つの `result`** を共有していた。jsdom で実物の画面を押して測った:

```
  [1] メモを記録            → 「⚠ メモを受け付けました」が出る
  [2] 続けて改善提案を押す   → ★ 記録の確認が消える (提案に置き換わる)
  [3] 提案の後にもう一度記録 → ★ 提案が消える (確認に置き換わる)

  [4] メモを記録 (飛行中)    → 記録ボタンは「送信中…」で disabled (正しい)
  [5] その間に改善提案を押す  → ★ 記録ボタンが「メモを記録」に戻り disabled=false
  [6] もう一度押す          → ★ 同じメモで record-entry が 2 回飛ぶ
```

[2]/[3] は**どちらも成功しているのに片方しか残らない**。記録の確認が消えた後、
メモが受け付けられたことを示す物は画面に何も無い。[5]/[6] は
**隣のボタンが自分の関門を外す**形である。

パス 124 が 22 か所に入れた `useSubmitGuard` はここに来ていなかった。理由は
母集団の引き方で、`src/renderer/__tests__/submitGuardCensus.test.ts` は **`useCollection` /
`getRecordStore` を使うファイル**、つまり *record store に触るか*で線を引いていた。
このパネルは業務メモを `serviceHub.invoke(id, 'record-entry', …)` で送る ——
**記録する物は同じ**なのに経路が違うので、線の外側に落ちていた。
パス 191 の「実装している物だけを数えた census が、名乗るだけの物を見落とした」と
同じ形である。

直した形:

| 置いた物 | 役目 |
| --- | --- |
| `src/renderer/components/serviceActionMachine.ts` | 枠を 2 つ (`record` / `advice`)。`error` を `record/error` と `advise/error` に割る (1 つでは入れる枠が決まらない) |
| `src/renderer/components/ServiceActionPanel.tsx` | `useSubmitGuard` を操作ごとに 1 つ。結果は枠ごとに刷る (`data-record-feedback` / `data-record-error` / `data-advise-error`) |
| `src/renderer/__tests__/submitGuardCensus.test.ts` | 母集団を**危険**で引き直す —— record store に触るか、`record-entry` を `invoke` するか |

**押している間の守りは `useSubmitGuard` が持つ** —— reducer の state は次の描画まで
古い値なので、同じ tick の 2 度押しを止められない (`useSubmitGuard` は ref で見る)。
枠ごとの discriminated union は残したので、**1 つの操作の中では**今も不整合が起きない
(提案の失敗と古い提案は同じ枠なので両立しない)。

外部サービスへ書く入口 (GitHub の issue / Slack / Gmail / DNS) は**今も規則の外**
——書かれる先が相手方で、二重投稿は相手側に見える。パス 124 の「残る物」のまま。

**暗号パラメータ**も同じ形だった。AES-GCM の IV 長と PBKDF2 の強度が
`src/renderer/security/vault.ts` / `src/renderer/security/dataCrypto.ts` /
`src/renderer/data/cloudBackup.ts` の 3 モジュールに書き写され、同期は
コメント（「vault.ts の IV_BYTES と一致させる」）だけが担保していた。
最も危ういのは `BACKUP_KEY_DERIVATION = 'PBKDF2-SHA-256-600k'` で、
**反復回数を文字列に焼き込んでいた** — vault 側の強度を上げても、
バックアップに添える暗号メタは「600k」と言い続ける。復号する側が信じるのは
このメタデータなので、実装とずれれば「復号できないバックアップ」になる。
写経は既にずれ始めてもいた（ソルト長が vault 32 / dataCrypto 16）。
`src/shared/cryptoParams.ts` に「1 つであるべきもの」だけを集め、
識別子は `kdfLabel()` が定数から組み立てる（8 mutants / 100%）。
ソルト長は用途で分けてよい判断なので各モジュールに残し、下限だけ共有した。

**制御文字の判定**も同じ形で 2 つ目が生まれかけた。`src/shared/atlassianSite.ts` が
持っていたものを `src/shared/aiEndpoint.ts` が書き直そうとしたので、
`src/shared/controlChars.ts` へ寄せた（12 mutants / 100%）。「0x1f まで」か
「0x20 未満」か、0x7f を入れるかは一見して差が出ないので、片方だけ緩んでも
気付けない。

ただし `src/renderer/components/serviceActionUtils.ts` の
`isStrippableControlChar` は**畳んでいない**。あちらはメモの保存前サニタイズで、
タブ・改行は残し C1 (0x80–0x9f) まで落とす — URL を弾く判定とは保つものが違い、
1 つにすると片方の意図が壊れる。ゲートは等値比較 (`=== 0x7f`) だけを見て
範囲比較は通すことで、この 2 つを区別している（**ゲートを足した直後に
これを誤検出し、畳まない判断をした**）。

**数字の読み取り**も 1 本ではなかった。画面の入力欄は
`src/renderer/data/inputGuards.ts` の `readNumber` を通すのに、
`src/shared/hydroponicCrops.ts` の `parseCropNumber` は `Number(カンマを外した文字列)`、
`src/renderer/data/investments.ts` の `toAmount` は `Number(カンマと空白を外した文字列)`、
`src/renderer/data/businessUnits.ts` はまた別の写しで、**同じ文字列が場所によって
別の数**になっていた。`1,2` は画面では読めず品目では 12 (pH 1.2 と打った値が pH 12 として
範囲 0〜14 を通る)、家賃は**画面が ⛔ を出しながら 15 円が保存され**、全角の「１２００」は
逆に画面が読めて保存が断っていた。読み取りを `src/shared/readNumeric.ts` に寄せ、
4 つの口をそこへ通した (69 mutants / 100%)。同時に飾り (通貨記号・単位・桁区切り) を
落とす**位置**を決めた —— 位置を見ずに落としていた 2026-09-06 までは `100m2` が 1002、
`0.5m3` が 0.53、`2024年12月31日` が 20241231 と読め、**値が返るので指摘も出なかった**
(このモジュールが潰したはずの「黙って間違った数で計算する」が、0 ではなく別の数の形で
残っていた)。`src/renderer/__tests__/numberReadingParity.test.ts` が口ごとに読みの一致を
見るので、また 2 本目が生えたときに鳴る。

`body.slice(` の検査は、連携先の**エラー応答本文をそのままエラー文字列へ**
入れている箇所を捕まえる。この文字列は画面に出て不具合報告にも貼られるため、
連携先が資格情報を反射すると漏れる。`jsonFetch` (`src/main/clients/types.ts`)、
`src/shared/api/http.ts`、`src/main/oauth.ts`、`src/renderer/network/proxy.ts` は
最初から `redactSecrets` を通していたのに、**同じ書き方の 8 箇所が素通しだった**
(2026-08 監査)。行単位の走査なので
`const body = await res.text()` → `body.slice(...)` という実際に使われている
書き方しか見ない。網羅ではなく再発防止。

`window.open(` は 2 つの理由で禁じている。外部 URL を `serviceHub.openExternal` に
統一する規約 (invariant #5) と、`blob:` / `data:` を `window.open` すると
**生成元と同一オリジンの文書**になり、そこで走るスクリプトが IndexedDB
(ライブラリ本体と保管庫) と localStorage に届くこと。唯一の例外が
ブラウザ版の `openExternal` 実装本体で、そこは `^https?://` を確かめてから開く。
散文で経緯を書けるよう、このパターンだけコメント行を数えない
(コメント内の呼び出しは実行されないので見逃しにならない)。

#### lint:network-targets (`scripts/lint-network-targets.cjs`)

`src/main/clients` / `src/shared/api` / **`src/shared/ai`** / `src/renderer/data` /
`src/renderer/network` の
通信呼び出しを走査し、**送り先ホストが変数で決まるもの**を双方向台帳
(`REVIEWED`) で管理する。台帳に無いものが現れたら fail、台帳の項目が実在
しなくなっても fail (直したら消す)。

置いた理由は 2026-08 の監査で**同じ穴が 3 回**出たこと。送り先が保存内容や
renderer の payload で決まる経路が 4 つあり、3 つは絞っていて 1 つずつ
絞り忘れていた:

| 経路 | 送り先 | 当時のホスト検証 |
|---|---|---|
| Shopify → Discord | payload の `webhookUrl` | `discord.com` のみ ✅ |
| Shopify → Salesforce | payload の `instanceUrl` | **プロトコルのみ** ❌ |
| main の Atlassian | 保存内容の `site` | `*.atlassian.net` ✅ |
| ブラウザ版の Atlassian | 保存内容の `site` | **判定なし** ❌ |

どれも `Authorization` を付けて送るので、絞り忘れはそのまま資格情報の流出に
なる。4 つ目を人の目で見つけるのは無理なので機械に見張らせる。

見るのは**ホスト部だけ**。パスやクエリの補間は `encodeURIComponent` の話で
別の関心事であり、混ぜると無害な経路まで台帳に載って本当に危ない数件が
埋もれる。現在の台帳は **13 件**で、いずれも通し方が書いてある。

##### 2026-08: ゲート自身に 3 つの穴があった

置いた本人が測り直して見つけたもの。**ゲートは「見ている範囲」を書き忘れると
静かに空振りする。**

1. **走査対象に `src/shared/ai` が入っていなかった。** AI プロバイダ 5 種は
   いずれも `` `${base}/v1/messages` `` の形で送り先が変数になり、
   `x-api-key` / `Authorization: Bearer` を載せる。**1 件も台帳に無かった。**
2. **組み立てと送信が別モジュールだと素通りした。** `src/shared/ai/providers.ts` の
   `buildRequest` は `{ url, headers, body }` を返すだけで fetch せず、
   送信は `src/shared/ai/chat.ts` が `f(httpReq.url, …)` と**変数**で呼ぶ。
   テンプレートリテラルの前後 3 行に通信呼び出しを探す判定では、
   どちらの側にも掛からない。組み立て側の見た目 (`url:` / `const url =`) も
   入口として数えるようにした。
3. **`const url = new URL(...)` の直後に呼ぶ形も漏れていた。**
   `src/main/clients/atlassian.ts` のプロジェクト検索は `Authorization` 付きの
   実送信だが、`jsonFetch` が**次の行**にあるため直前 3 行の判定に掛からず、
   台帳から漏れていた（ホストは `src/shared/atlassianSite.ts` で絞ってあり実害はない）。

AI だけはホスト名の許可リストを張れない — 利用者が自分でエンドポイントを
決めるのが機能だからである。代わりに `src/shared/aiEndpoint.ts` で **送り方** を
絞る: http/https のみ・userinfo 禁止・制御文字禁止・クエリ/断片禁止・
**鍵が乗るなら loopback 以外の平文 http を禁止**。最後の条件が「鍵が乗るなら」
なのは、LAN の別マシンで動く Ollama (`http://192.168.1.5:11434`) が
**鍵を送らない**正当な使い方だからで、これは既存テストが落ちて気付いた。
`src/shared/privateTarget.ts` の `isPrivateOrReservedTarget` (BYO プロキシの SSRF 関門。
2026-09-17・パス 300 に `src/renderer/network/proxy.ts` から移し、第三者由来の `<img src>` も同じ 1 つを読む) は**判断の向きが逆**
(内部ホストへ到達させないのが目的で loopback も塞ぐ) なので流用していない。

BYO プロキシの**送り先**も同じ形で絞る (`src/shared/proxyEndpoint.ts`)。
`fetchViaProxy` は呼び出し側のヘッダをそのまま封筒に入れて worker へ POST するので、
ここは**アプリが持つ資格情報のほぼ全部が通る 1 本の口**である。2026-08 の監査時点で
検証は保存時 (`setProxyConfig`) にしか無く、読み出し (`getProxyConfig`) は
IndexedDB にあるものをそのまま返していた。検証を書き込み側にしか置かないと、
**検証が緩かった頃に保存された値**がそのまま資格情報の送り先になる
(vault の反復回数で一度踏んだのと同じ形)。いまは
`reviewStoredProxyConfig` 1 本を**保存時・読み出し時・送信直前**の 3 か所が通る。
loopback の判定は `aiEndpoint.ts` の `isLoopbackHostname` を借りていて、
同じ判断を 2 か所に書かない。`aiEndpoint` と違いクエリは許す — あちらは後ろに
パスを足す土台、こちらは POST する終点そのもので、`?v=2` のような route が
正当にありうるためである。

`lint:network-targets` には**送り先が丸ごと変数**の送信を見る 2 つ目の入口を足した。
1 つ目はテンプレートリテラルを探す設計なので、`fetch(cfg.url, …)` のように
**一度も組み立てられない送り先**は原理的に掛からず、それが最も価値の高い
送り先だった。新しい入口は限界も明記してある (ローカル変数へ一度移せば掛からない) —
完全な検査ではなく、新しい送り先が増えたときに台帳を書かせるための入口である。

#### lint:imports (`scripts/check-import-boundaries.cjs`)

`src/**/*.ts(x)` の 162 import 文を 3 ゾーン (renderer / preload / main) と shared / electron /
node-builtin / npm に分類し、許可される transition のみ通す。`import type` は runtime
coupling なしと判定して exempt。

#### lint:docs (`scripts/cross-doc-consistency.cjs`)

各 doc に登場する factual claim (service count / IPC handler count / OAuth count /
service ID list) を **canonical source から計算** し、doc の記述と比較。doc 同士の
矛盾 (片方が更新されもう片方が drift) を即時検出。

```bash
npm run verify:all
# → Verified 240 file:line references + 6 metrics ✅
# → Scanned 57 files × 13 patterns                 ✅
# → 162 imports across 52 files                    ✅
# → 4 cross-doc facts                              ✅
```

CI (`.github/workflows/ci.yml`) で typecheck → verify:arch → lint:forbidden →
lint:imports → lint:docs → test の順で走り、いずれかが fail すれば PR がブロックされる。

---

### 数値パラメータ (法定値・参考値・しきい値・前提の上書き)

各機能が計算に使う**固定の数字** (通勤手当の非課税限度・消費税率・DSCR のしきい値・
CKD の 1 日カリウム上限・栽培パネルの面積…) を、利用者が設定画面から任意の値に
置けるようにしてある (2026-09-03 依頼「全ての機能の数値を任意で設定出来る仕様に」)。
台帳は `src/shared/parameters.ts` の `PARAMETERS` (145 件、`ParameterId` 合併型)。

守っている設計は 4 つ:

| 規則 | 形 | 破ると |
|---|---|---|
| 既定値は各モジュールの定数**そのもの** | `defaultValue: COMMUTE_PUBLIC_TRANSPORT_CAP` (数字を写さない) | 法改正で定数を直したとき台帳だけ古くなる。`parameters.test.ts` が id ごとに定数と一致することを固定 |
| 計算は純粋なまま | 関数は**省略可の引数**で値を受け取り、省略時は従来の定数 (`calcDscr(noi, ads, t = DEFAULT_DSCR_THRESHOLDS)` / `publicTransportCommute(monthly, cap = …)` / `estimateProduction(input, p = DEFAULT_PRODUCTION_PARAMS)` / `assessLowPotassium(input, p = …)` / `servingGramsWithinLimit(…, limits = CKD_POTASSIUM_LIMIT_MG)`)。画面が `useParameters()` で有効値を読んで渡す。台帳を読む大域の状態は置かない | 既存の検査を 1 行も変えずに通す。上書きが効かない経路が見えなくなる |
| **登録した値は必ず配線する** | `pages/__tests__/parameterWiring.test.ts` が id ごとに上書きを record store へ置いてから画面を描き、**数字・文言が動く**ことを既定の描画と対照で見る | 「設定できるのに効かない」— 画面が嘘をつく最悪の形 |
| 範囲は桁誤りを止める幅 | `min` / `max` / `integer` を**内部値**で検査 (`parameterIssue`)。値の正しさ (この率が今年の法定値か) は見ない — 決めるのは利用者と出典 | 狭くすると改正に追随できず、広くすると 0 除算や pH 99 が通る |

載せないもの: **安全上限** (通信の打ち切り・応答サイズ・保存の上限・暗号の反復回数・
入力長) と、**画面の入力欄に直接ある値** (水耕栽培の電力原単位・単価)。前者は緩めても
画面上は何も変わらず気付けない。後者は同じ値を 2 か所で置けると、どちらが効いているか
画面から読めなくなる。

保存は `parameter-overrides` collection の **1 レコード** (`{ values: { id: number } }`)。
`useParameters().set/reset/resetAll` は書き込みを 1 本の列に並べ、**保存されている値に**
変更を重ねる (描画時の閉包に重ねると、2 つの欄を続けて保存したとき 2 つ目が 1 つ目を
消す)。読むときは `latestRecord` で最新 1 件を選び、`sanitizeParameterOverrides` が
知らない id と通らない値を捨てる (壊れた保存で画面ごと落ちない)。既定と同じ値も
「上書き」として残す — 利用者が明示的に置いた値は、既定が改正で動いても動かない。

% で見せる値 (税率) は `scale: 100` で内部値 0.1 を画面では 10 と見せる。
`toDisplayValue` は有効桁 12 で丸める (0.07 × 100 = 7.000000000000001 を画面に出さない)。

配線先 (wave 1): 水耕栽培 (経営サマリー — パネル面積 / 稼働日数 / 低カリウムの比較基準・
換算係数・切替の目安 / CKD 3 病期の上限。上書きされていれば案内文の出典が「日本腎臓学会」
から「設定画面で上書きした値」に変わる)、給与 (通勤手当の非課税限度)、不動産 (DSCR の
2 しきい値と文言)、税 (消費税率 標準 / 軽減 — 計算と % 表示の両方)、財務分析 (実効税率 →
NOPAT / ROIC。この 2 指標は計算していたのに表に無かったので、表へ出した)。

配線先 (wave 2a — 税): 社会保険 (`taxSocialInsurance.ts` — 厚生年金 / 健康保険 / 介護 / 雇用の
本人負担率と賞与の上限 2 つを `SocialInsuranceRates` で受ける。健康保険は都道府県別なので
「参考値」)、所得税・住民税 (`taxCalc.ts` — 復興特別所得税の付加率、手取り試算の社保概算率、
住民税の所得割率と均等割を `NetSalaryParams` / `SalaryTaxParams` で受ける。住民税は既存の
`MunicipalityOverride` の形に流し込む)。税ページの見出し (「復興税2.1%」「所得割10%」「約15%」)
と均等割の内訳文も同じ値から出し、均等割を変えると内訳の文 (基礎 4,000 + 森林環境税 1,000)
は「設定画面の値で計算」に変わる — 5,000 円でしか正しくない内訳を別の額の下に置かない。

配線先 (wave 2b — 所得控除・税額控除): `taxDeductions.ts` は `DeductionParams` (配偶者特別控除の
配偶者所得の上限 / 扶養親族の所得上限 / セルフメディケーションの足切りと上限 / 小規模企業共済の
拠出上限 / 寄附金控除の足切りと所得比の上限 / 雑損控除の 2 つの足切り / 調整控除の基礎控除分の
人的控除差) を `calcAllDeductions(input, p)` で受け、各サブ関数へ末尾引数で流す。ついでに
`calcSpouseDeduction` へ `input.taxYear` を渡すようにした (以前は現在の年で固定 — 年分をまたぐ
試算で配偶者控除の入口だけが動かなかった)。`taxCredits.ts` は `MortgageCreditParams` (合計所得
の上限 / 住民税側の上限率と上限額) を `calcMortgageCredit` / `calcAllTaxCredits` で受け、配当割
の源泉率は既存の `withheldRate` 引数へ画面が渡す。税ページ ③ の見出し (「小規模企業共済 (年・
上限¥840,000)」) と ⑧ の「(配当×5%)」も同じ値から出す。

配線先 (wave 2c — 不動産・登記・印紙・譲渡): `taxFixedAsset.ts` は税率 2 つを既存の引数で、免税点 3 つを
`FixedAssetThresholds` で受ける (`isBelowTaxThreshold(…, thresholds)` / `calcFixedAssetTaxTotal({ …, thresholds })`)。
`taxRealEstateAcquisition.ts` は `AcquisitionParams` (本則 / 軽減の税率と免税点 3 つ) を `acquisitionTaxRate` /
`isBelowAcquisitionThreshold` / `realEstateAcquisitionTax` の末尾引数で。`taxRegistrationLicense.ts` は登記種別ごとの
税率表を `realEstateRegistrationTax(input, rates)` で (土地売買の軽減 1.5% はここに置く)。`taxStampDuty.ts` は
一律額 2 つを `StampDutyParams` で。`taxCapitalGains.ts` は `CapitalGainsParams` (居住用財産の特別控除・軽減税率の
上限・付加率) を `calcCapitalGainsTax` で、概算取得費の割合を `estimatedAcquisitionCost` / `resolveAcquisitionCost`
の末尾引数で受ける — 付加率は所得税の項 (`incomeTax.reconstructionSurtaxRate`) を**共有**する (同じ法定値を 2 か所で
置かせない)。税ページ (a)〜(d) と ⑥ の見出し (「固定資産税 (1.4%)」「本則4%、土地・住宅は軽減3%」「概算取得費5%」
「居住用財産 (¥30,000,000控除+軽減税率)」) も同じ値から出す。

配線先 (wave 2d-1 — 法人税・事業者の消費税): `taxCorporate.ts` は `CorporateTaxRates` (法人税の軽減 / 本則の
税率と境目、地方法人税率、法人税割の率、均等割の既定と従業者数の境目、事業税の 3 段階の率と 2 つの境目、
特別法人事業税率、大法人の資本金の境目、繰越欠損金の控除限度) を `calcCorporateTax(income, profile, r)` で
受け、内部の各計算へ末尾引数で流す。事業税系の限界率 (`STATUTORY_BUSINESS_RATE_TIER*`) は率から組む
(既定では定数と同じ値、検査で固定)。`taxConsumptionBusiness.ts` は `BusinessConsumptionParams` (税率 2 つ +
2 割特例・3 割特例の割合、免税 / 簡易課税の境目、全額控除の 2 要件) を `compareBusinessTaxMethods` /
`calcStandardTaxDetailed` / `compareInputCreditMethods` / `isTaxExempt` / `canUseSimplified` で受ける — 税率は
「税」の消費税率 (`tax.consumptionStandardRate` / `ReducedRate`) を**共有**する。配線先は財務分析の法人税
カードと消費税カード (`FinancialAnalysis` の props → `CorporateTaxCard`、Markdown レポートにも同じ率)、
税ページ ⑩ (4 方式の比較・免税の注記・簡易課税の境目・仕入税額控除の方式比較)。

配線先 (wave 2d-2 — 年金・一時所得・ふるさと納税・貿易): `taxPublicPension.ts` は最低額 2 つを
`PensionDeductionParams` で、`taxCasual.ts` は特別控除の上限を末尾引数で、`taxFurusato.ts` は自己負担額と
付加率を `FurusatoParams` (付加率は所得税の項を共有) と寄附先自治体数の上限を末尾引数で、`tradeTax.ts` は
国税の率 2 つ・少額免税の基準・個人使用の係数を `ImportParams` で受ける。税ページ ⑤ / ⑦ / ⑨ / ⑫ の文言
(「特別控除50万円」「自己負担2,000円」「寄附先5自治体以内」「最低110万円」「国税 7.8%」「小売価格の60%」
「1万円以下の輸入」) も同じ値から出す。

配線先 (wave 2e-1 — 敷地計画・水循環): `zoningPlanner.ts` は建築基準法の数値 (容積率が幅員で制限される
幅員の上限、幅員 1 m あたりの容積率 2 区分、角地 / 耐火の建ぺい率の緩和幅、耐火建築物等が適用除外になる
指定値、道路斜線の勾配 2 区分) を `ZoningRules` として `planSite` / `roadSlopeFactor` / `planRoadSlope` /
`planSetbackTradeoff` の末尾引数で受ける — `planSite` の中に字面で書かれていた 12 / 40 / 60 / +10 / 80 を
定数へ出し、`ROAD_SLOPE_*` は同じ束に寄せた。建ぺい率・容積率の指定値・作業場の上限・日影規制の対象高さは
画面の入力欄にあるので載せない。`waterCyclePlanner.ts` は `EffluentStandards` (全窒素 / 全りんの一律排水基準、
窒素・りん規制の対象排出水量、地下水の環境基準) を `checkEffluent(input, s)` で受ける — 一律基準は自治体の
上乗せ条例で厳しくなるので、そちらの値を置く用途。硝化の化学量論 (7.14 / 4.57 / 2.0) は物理定数なので
載せない。配線先は不動産ページの敷地プランナー (用途区分の選択肢「(6/10)」・「角地 (+10%)」・法令の注記) と
水循環プランナー (規制対象の注記・目安の注記)。

配線先 (wave 2e-2 — 財務診断): レーダー 15 軸の 0 点 / 100 点の水準 (30 件) と、軸の評価「良好 / 注意」の下限
(2 件)・総合格付け S / A / B / C の下限 (4 件)。数字は `src/shared/financialHealthBands.ts` に置く — 読むのは
`src/renderer/data/financialRatios.ts` (`radarAxes(r, bands)`) と `src/renderer/data/financialDiagnosis.ts` (`diagnoseFinancials(axes, bands)` /
`levelOf` / `gradeOf`) だが、台帳は `shared` からしか import できない (import の境界)。幅 0 の帯 (0 点と 100 点が
同じ値) は `axisBand` が既定の帯に戻す — 台帳は 1 件ずつしか検査できず、2 件の組み合わせの矛盾はここで受ける。
`FinancialAnalysis` は props (`healthBands` / `radarBands`) で受け、`DiagnosisCard` のカテゴリの帯の色も `levelOf` で
同じ下限から決める (以前は 70 / 45 を色の分岐に写していた)。配線先は経営サマリーの財務分析 (格付け・総合スコア・
強み / 要改善・帯の色) と Markdown の診断レポート。

配線先 (wave 2f — 消費税の申告・納付・配当・感情ログ): `taxConsumptionSchedule.ts` は `ScheduleParams` (国税分の割合、
2 割特例・3 割特例の割合 (「消費税 (事業者)」の項を共有)、中間申告の回数の境目 3 つ) を `calcAnnualTax` / `interimCount` /
`interimBandLabel` / `planInterim` / `sweepRates` / `breakEvenRate` / `buildSchedule` の末尾引数で受ける。地方消費税の比
(22/78) は `localRatioOf(share)` が百万分率の整数比で組む (既定で `22 / 78` と同じ double — 1 − 0.78 の丸め誤差を
持ち込まない)。区分の文言 (「48万円超 400万円以下 — 年1回」) も境目から出す。`taxDividend.ts` は `DividendParams`
(源泉の所得税率の本体 15%、付加率・配当割 5%・住民税率は所得税・税額控除・住民税の項を共有) を
`compareDividendMethods(d, other, kind, p)` で受け、率は先に掛け合わせてから配当に掛ける (定数と同じ結合順 — 1 円の
差を出さない)。「申告分離課税 (20.315%)」の文言は `withholdingTotalRate(p)` から。感情ログは `EmotionThresholds`
(直近の窓・傾向のヒステリシス・低調の上限・よく出る言葉の出現回数) を `src/shared/emotionThresholds.ts` に置き
(`src/renderer/data/emotionInsights.ts` が読む — 台帳は `shared` からしか import できない)、`analyzeProfile(moods, analyses, t)` /
`classifyTrend` / `trailingLowStreak` / `extractTriggers` の末尾引数で受ける。配線先は税ページ ⑩ (年税額の国税 / 地方・
中間納付の回数と区分の文言) と ⑧ (源泉の税額・「源泉徴収20.315%」の文言)、感情ログの寄り添いカウンセリング
(傾向・連続して低調・よく出る言葉)。

載せないと決めた物 (wave 2f の走査で残った定数): セキュリティ診断の格付けの境目とバックアップ鮮度の日数
(`dbSecurityPosture.ts` — 緩めると診断が実態より安全に見える。診断が無いより悪い)、寄り添いカウンセリングの危機検知の
スコア (`src/renderer/data/counseling.ts` — 同じ理由)、会社負担の社会保険料率 (`payroll.ts` の `calcEmployerCost` は画面が呼んでいない)、
公的年金等控除の他の所得の段 (`calcPublicPensionIncome` は他の所得を受けない)、寄附金特別控除 (画面が呼んでいない)、
標準報酬月額の上限 (計算で使っていない)、`taxCalc.ts` の基礎控除の定数 (どこからも読まれていない)。

## Appendix A. コア型 (verbatim)

`src/main/clients/types.ts:3-17`:

```typescript
export interface FetchContext {
  token: string;
  fetch?: FetchFn;              // injectable for testing
}

export interface ActionContext {
  token: string;
  fetch?: FetchFn;
  payload: Record<string, unknown>;
}

export type ServiceAction = (ctx: ActionContext) => Promise<unknown>;
export type ActionMap     = Record<string, ServiceAction>;
```

`src/main/oauth.ts:22-44`:

```typescript
export interface OAuthConfig {
  authorizeUrl: string;
  tokenUrl: string;
  clientId: string;
  scopes: string[];
  scopeDelimiter?: string;                     // ' ' (default) or ','
  extraAuthParams?: Record<string, string>;    // e.g. { access_type: 'offline' }
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;                          // Unix ms
  scope?: string;
  tokenType?: string;
}
```

## Appendix B. 関連ドキュメント

| ドキュメント | 目的 |
|---|---|
| `docs/SECURITY.md` | 脅威モデル A1-A7 |
| `docs/SECURITY_AUDIT.md` | 監査ログ (P0-P3 findings + defense-in-depth) |
| `docs/OLLAMA_SECURITY.md` | Ollama CVE の台帳 (日付つき・再照合期限) と防御 |
| `docs/OAUTH_SETUP.md` | GOOGLE_OAUTH_CLIENT_ID 設定 |
| `docs/EMOTIONS_SETUP.md` | Anthropic API key 設定 |
| `docs/SECURITY_SETUP.md` | HIBP / VirusTotal キー設定 |
| `docs/CLOUDFLARE_SETUP.md` | Cloudflare API token 設定 |
| `docs/QUALITY.md` | (自動生成) coverage / mutation dashboard |
| `docs/QUALITY_WORKFLOW.md` | 品質運用 playbook |
| `docs/ADDING_A_SERVICE.md` | 新サービス追加チェックリスト |
| `docs/REMAINING_WORK.md` | Phase 4-7 ロードマップ |
| `docs/ONTOLOGY.md` | (生成物 · `npm run ontology:md`) 層とビルド・実体クラス・サービスの facet 行列と公理・法則と執行者 (§8.3) |
| `docs/MODEL_EFFORT_POLICY.md` | 指示のティア (light / standard / deep) で effort と任せる agent を決める方針 (`scripts/task-tier.cjs` の `UserPromptSubmit` hook・`.claude/agents/`) |
| `docs/PORTALS.md` | ポータル (社内 / パートナー / カスタマー) —— 対象者ごとの入口。台帳と関門は `src/shared/portal.mamori` (Mamori)、社外向けは別の単一 HTML (`npm run build:portal`)、取り込みの閉包・橋・殻・CSP を留める検査の一覧 (2026-11-11) |
| `docs/CLOUD_CONTINUITY.md` | 事業継続 —— 他社のクラウドが止まったとき。立ち位置の導出 (出どころと action の段階から)・提供者の台帳 `src/shared/cloudContinuity.ts`・両ビルドの取得の演習・責任の所在 (ソフトウェアは責任を移せない)・設定画面の節 (2026-11-11) |
| `CLAUDE.md` | Claude Code 向けプロジェクトガイド |
