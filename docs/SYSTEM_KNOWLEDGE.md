# システムと学びのナレッジ (Service Hub)

## この文書について

- 2026-12-09 に作りました。7 つの領域を並べて解析し、その主張を別の手で反証しました。
- 正しいのは、この文書ではなく、引用したコードと台帳です。食い違ったら、コードと台帳を信じてください。
- 確かめ方:
  - 反証にかけた主張は 104 件です。
  - そのうち 103 件を採りました。6 件は訂正してから載せています。
  - 1 件 (`CLAUDE.md` の `lint:parameter-prose` の行にある「116 の定数」) は、何を数えた数か確かめられなかったので落としました。
  - 反証で偽と分かった主張は 0 件でした。
- この文書では、ファイルを 1 つも書き換えていません。npm test・ビルド・e2e・Stryker も走らせていません。
- 数は、反証で確かめた数だけを書きます。確かめていない数は書かず、「数は <場所> が持つ」と書きます。
- 5 つの見方を、次の印で示します。
  - 【論理】しくみを「原因 → 結果 → その先」の順に説明します。規則には、それが防いだ失敗を添えます。
  - 【客観】主張にはすべて根拠の場所を付けます。
  - 【合理】効き目と手間を比べて順に並べます。
  - 【批判】自分たちの仕組みの弱さを、自分で挙げます。
  - 【逆算】ゴールから必要条件を引き、今との差を出します。

---

## 1. ゴールから逆算した全体像 【逆算】

ゴールは 4 つです。それぞれ「必要条件 → 今の状態 → 足りない所 → 次の手」の順に並べます。

### G1 小さな事業者が、毎日の仕事を 1 つのアプリで回せる

- 必要条件
  1. 毎日の仕事に、使える画面がある。
  2. 画面が、利用者自身のデータで動く。
  3. 欲しい機能に迷わず着ける。
  4. 計算の前提を自社に合わせられる。
  5. 案内が今の実物と合っている。
- 今の状態
  - 条件 1 は満たしています。画面の唯一の正本は `src/shared/serviceId.ts` で、80 件あります。
  - 条件 2 は一部だけです。見本だけの画面が 11 件あります (`src/shared/dataOrigin.ts`)。ブラウザ版で実データを読めるのは 10 件だけです (`src/shared/browserFetchReach.ts`)。
  - 条件 3 は満たしています。コンシェルジュの索引は、画面の中の面まで引けます (`src/renderer/appKnowledgeIndex.ts`)。
  - 条件 4 は満たしています。数字の台帳は `src/shared/parameters.ts` で、151 項目あります。
  - 条件 5 は満たしていません。`docs/USER_GUIDE.md` と `README.md` に古い数が残っています。
- 足りない所
  - 利用者が最初に読む案内が古いままです。
  - その案内の数を照合する機械がありません。
- 次の手
  - 案内を直し、数を照合する検査を足します (10 章の 2 位)。

### G2 従業員と会社を守る

- 必要条件
  1. 資格情報を預かる所を最小にする。
  2. 外へ出る本文と、AI へ渡す第三者の文を、AI の外の規則で検める。
  3. 戻せない操作には人の確認を置く。
  4. 規則を型と文法に乗せ、改竄に気付けるようにする。
  5. 穴を探し続ける。
  6. 乱暴なクレームから従業員を守る。
- 今の状態
  - 条件 1〜4 は仕組みがあります (3 章)。
  - 条件 5 は止まっています。狩りの輪の記録は 1 周 (HC-001・2026-10-28) だけです (`security/hunt-cycles.json`)。学んだ型は 0 件です (`security/hacker-team.json`)。
  - 条件 6 は一部だけです。語の表で判定するので、表に無い言い回しは見逃します (`src/shared/claimShield.ts`)。
- 足りない所
  - 狩りの輪が止まり、自己学習が 1 度も動いていません。
  - 組織ごとの機微を止める台帳 `CUSTOM_DENY_PATTERNS` が空です (`src/shared/outboundContentGate.mamori`)。
- 次の手
  - 予約にリポジトリを付けて、狩りの輪を再開します (10 章の 1 位)。

### G3 育っても正しさが崩れない

- 必要条件
  1. 規則を機械で検める。
  2. 数を実物から数える。
  3. 守りを壊して、検査が落ちることを確かめる (対照)。
  4. 門が CI で必ず走る。
  5. 実機の検査と変異検査が、退行を出荷前に捕まえる。
- 今の状態
  - 条件 1〜4 は満たしています。ゲートは 39 本です (`package.json` の `verify:all`)。法則は 126 本で、そのうち 123 本を機械が守ります (`src/shared/ontology/laws.ts`)。
  - 条件 5 は弱いです。e2e は手動か、PR の `run-e2e` ラベルのときだけ走ります (`.github/workflows/e2e.yml`)。変異検査は PR の段階では走りません (`.github/workflows/mutation.yml`)。
- 足りない所
  - 回し忘れた退行が `main` に入りえます。
  - 品質ダッシュボードの分母が古いままです。
- 次の手
  - 触った範囲だけ、PR で e2e と変異検査を回します (10 章の 4 位)。

### G4 クラウドや網が止まっても使い続けられる

- 必要条件
  1. 正本を端末に置く。
  2. クラウドに依る部分を宣言しておく。
  3. 暗号文の控えを外へ置き、戻せることを確かめる。
  4. 止まっている間も、画面が正しく振る舞う。
- 今の状態
  - 条件 1・2・4 は満たしています (`docs/CLOUD_CONTINUITY.md`・`src/shared/cloudContinuity.ts`・`src/renderer/data/lastGoodFetch.ts`)。
  - 条件 3 は一部だけです。控えを作る仕組みはあります (`src/renderer/data/encryptedCopy.ts`) が、自動では書きません。
- 足りない所
  - 控えを取るかどうかが、利用者の手に任されています。
- 次の手
  - 最後に控えを取った日を見せて、取り忘れを促します (10 章の 3 位)。

---

## 2. しくみの地図

| 名前 | 場所 | 役割 | なぜ在るか |
|---|---|---|---|
| 画面の正本 | `src/shared/serviceId.ts` | 全画面の id の一覧 (80 件) | 一覧が 2 か所にあると食い違うので、1 つにする |
| サイドバーの定義 | `src/renderer/services.ts` | 名前・英語の名前・印・説明 | 画面をどう名乗るかを 1 か所で持つ |
| 業務の区分 | `src/renderer/data/businessArea.ts` | 画面を置く区分を決める | 「どこを開けばよいか」の答えを 1 つにする |
| データの出どころ | `src/shared/dataOrigin.ts` | 画面の数字が remote・local・sample のどれから来るか | 見本を「ライブ」と見せないため |
| 資格情報を読むか | `src/shared/credentialUse.ts` | fetch・action・none の 3 種 | 読み手のいない鍵を預からないため |
| データ取得の部品 | `src/renderer/hooks/useServiceData.ts` | 取得の状態と更新をまとめる | 失敗や未対応を、画面ごとに作り直さないため |
| ブラウザで読める先 | `src/shared/browserFetchReach.ts` | ブラウザ版で読める連携先 10 件 | 仕様で読めない物を、赤いエラーで見せないため |
| 殻の切り替え | `src/renderer/shellMode.ts` | 旧画面と村の殻を URL で選ぶ | 保存値が壊れても、どちらにも入れなくならないため |
| 社外向けポータル | `src/shared/portal.mamori`・`src/renderer/portal/` | 社外に出す画面を名指しする | 書いていない画面を社外へ出さないため |
| 操作の段階 | `src/shared/actionTier.ts` | 操作ごとの危なさの段階 | 確認と検査を、どこに掛けるか決めるため |
| 出力インターセプター | `src/shared/outboundContentGate.mamori` | 外へ出る本文を、規則で検める | AI が「送れ」と判断しても、秘密を止めるため |
| 注入の検査 | `src/shared/promptInjection.mamori` | 第三者の文に混ざった指示の形を止める | AI は命令とデータを区別できないため |
| 型の印 | `src/shared/vetted.ts` | 関門を通った値だけに印を付ける | 関門を飛ばした値を、型の段階で断るため |
| 外部 URL の関門 | `src/shared/externalUrlGate.ts` | 開いてよい URL を判定する | 調べた物と開く物を一致させるため |
| 本人確認の門 | `src/main/userPresence.ts` | 戻せない操作で、人に確かめる | 乗っ取られた画面からの操作を止めるため |
| 整合性チェーン | `scripts/integrity-chain.cjs`・`security/integrity-chain.json` | 守りのファイルのハッシュを鎖に残す | 黙った書き換えに気付くため |
| 起動時の自己検算 | `src/main/selfAttestation.ts` | 同梱したファイルを照合してから起動する | 1 ファイルの改竄で起動させないため |
| 脅威の台帳 | `security/threat-ledger.json` | 確認した攻撃と、その回帰検査 | 塞いだ穴を、二度と開かせないため |
| 王冠の宝石 | `security/crown-jewels.json` | 守る物ごとの 4 層 | 「起きにくい」を理由に守りを省かないため |
| 守りの言語 Mamori | `docs/MAMORI.md`・`src/shared/mamori/` | 守りの規則を文法に持たせる | 規則を破る 1 行を、書けなくするため |
| 39 のゲート | `package.json` の `verify:all` | 型・docs・禁止形・依存などを検める | 人の注意ではなく、落ちる機械で守るため |
| 変異検査 | `stryker.config.json` | コードを壊して、検査が落ちるか測る | 検査が実際に守っているかを測るため |
| 実機 E2E | `scripts/e2e/core.cjs` | 組んだ HTML を Chromium で検証する | 単体検査では見えない退行を捕まえるため |
| 法則の台帳 | `src/shared/ontology/laws.ts` | 学んだ規則と、それを守る物 | 規則を散文に置くと、誰も落とさないため |
| 確証済みコーパス | `src/renderer/data/*Knowledge.ts` | 出典つきの知識の正本 | 確かめた知識だけを使うため |
| 確証ゲート | `scripts/verify-knowledge-provenance.cjs` | 独立した出典の数を検める | 1 つの出典を 2 件として通さないため |
| 知識保管庫 | `knowledge-vault/` | 正本から作る Obsidian のノート | 手で書いた表が本体とずれたため |
| AI 組織の台帳 | `orchestration/registry.json` | 役員・チーム・ラウンドの記録 | 開発の組織を、検証できる形で持つため |
| AI プロバイダ統合 | `src/shared/ai/providers.ts`・`src/shared/ai/chat.ts` | 6 つの提供者を 1 つの契約で呼ぶ | モデル ID の写しを散らさないため |
| 指示のティア | `scripts/task-tier.cjs` | 指示の重さを 3 段で案内する | 仕事の重さに手間を合わせるため |
| 数値パラメータの台帳 | `src/shared/parameters.ts` | 計算の固定の数字 155 項目 | 前提を自社に合わせ、画面と計算を一致させるため |
| 粗利の目標 | `src/shared/grossProfitGoal.ts` | 目標と実績の差・月あたりに要る額の逆算 | 目標を、毎月の入力から測れる形にするため |
| 開業前の見込み | `src/renderer/data/goalPlan.ts` | 業種 (メモ)・見込みの粗利率・単価・月の粗利を後から入れ、実績が無い間だけ逆算と「目標に届くか」に使う (実績が入れば実績を使い、画面がどちらかを名乗る)。水耕栽培の試算から欄を埋められる (売上原価を「費用を全部」か「種・培養液・包装だけ」かで選ぶ)。業種ごとの「よくある粗利率」は持たない | 開業前でも、目標に要る売上高・件数を見られるようにするため |
| 今やること | `src/renderer/data/nextActions.ts` | 苦情・守り・期限・粗利の目標・月の締め・士業への相談・KPI 改善サイクル・売上の下落・売上の記録の止まり・週ごとの数字の書き忘れ・業務の割当 (法定労働時間の超えと偏り) を 1 つの順位へ束ね、先頭に段階ごとの件数をまとめた 1 文だけを出す。用事ごとに「定型 (手順どおりに済ませる)」「定量 (数字を見て決める —— 見る数字を添える)」「判断 (相手や責任者と話して決める —— 苦情)」の札を付け、内訳を一覧の下で 1 文で言う | 別々の画面の状態を、開かずに知るため |
| やりかけの用事 | `src/renderer/data/openLoops.ts` | 完了になっていない士業への相談・KPI 改善サイクルの結果待ちと止まり・見張りアシスタントの週ごとの数字の書き忘れ・売上の記録の止まりを数える | 途中のままの用事を、ホームから見つけるため |
| 期限をカレンダーアプリへ | `src/renderer/data/deadlineIcs.ts` | 期限のカレンダーに出ている期限のうち、済んでおらず過ぎてもいない物を、カレンダーアプリ用のファイル (.ics・終日の予定) にする。入るのは次の回だけ (繰り返しにしない)。説明には、休みに当たる旨と「日付は暦どおり」の断りを入れる。網へは出ない (端末に保存するだけ) | 期限を、ふだん使うカレンダーアプリの予定として見られるようにするため |
| 期限のカレンダー | `src/renderer/data/deadlineCalendar.ts` | 事業の形・決算月・法人税の中間申告が在るか・源泉所得税の納め方・従業員の住民税を天引きしているか・労働保険と社会保険に入っているかから、申告・納付・届出の次の期限を出す (根拠は確証済みの法務知識)。法人税の中間申告は決算月の 8 か月後の末日、法定調書の提出は 1 月 31 日、住民税の納入は毎月 10 日。雇った日 (任意・3 人分まで) を入れると、雇用保険の資格取得届の期限 (翌月 10 日) を 1 人ずつ出す —— この期限だけは過ぎても消さず、過ぎた日数を言う。土曜・日曜・祝日・振替休日・年末年始の休みに当たる期限には、そのことを 1 文で添える (日付は動かさない)。祝日は `japaneseHolidays.ts` が祝日法の決まりから数える (表を持たない・春分の日と秋分の日は見ない) | 期限が近づいたら、ホームの「今やること」で知らせるため |
| 月の締め | `src/renderer/data/monthClose.ts` | 先月の売上の記録・KPI 実績・貸借対照表・苦情・控えが揃ったかを並べる | 月ごとの入れ忘れを、数字が出る前に見つけるため |
| クレーム一次対応 | `src/shared/claimShield.ts` | 判定・伏せ字・下書き | 従業員を守り、最後の判断を人に残すため |
| 依存の毎日の点検 | `.github/workflows/dependency-audit.yml` | 勧告と床を測り、Issue にまとめる | PR の門の外側を、毎日見るため |
| ゼロトラストの入口 | `zero-trust-gateway/` | 自社 API の前に置く 6 層 (作りかけ) | 本体と別に、サーバ側の入口を作るため |

---

## 3. 守り

### 3.1 大原則 【論理】

- 守りは「侵入させない」を約束しません (`docs/ZERO_TRUST.md` の冒頭)。
  - 原因: 侵入されないことの保証は、どこにも存在しません。
  - 結果: 目標は「確率を下げ、侵入されても止め、止まった事実から学ぶ」に置き換わります。
  - その先: できないことを「保証しないこと」として書きます (`docs/ZERO_TRUST.md` の「3. 保証しないこと」)。
- 守りは「確率」ではなく「破られたら失う物」で決めます (`security/crown-jewels.json`)。
  - 守る物は 5 つです。
  - それぞれに「防ぐ・封じ込める・気付く・戻す」の 4 層を、別々の仕組みで持たせます。
  - 「起きにくいから省く」という書き方は、道具が落とします (`scripts/crown-jewels.cjs`)。

### 3.2 外へ出る道を守る 【論理】

- 出力インターセプター (`src/shared/outboundContentGate.mamori`)
  - 原因: AI は命令とデータを区別できません。乗っ取られれば「送れ」と判断します。
  - 結果: 送る直前に、規則で本文を検めます。止めるのは次の 3 つです。
    - 資格情報の形
    - マイナンバー (検査数字が合うもの)
    - カード番号 (Luhn が合うもの)
  - 場所: 全 action が通る 1 か所 (main の `action:invoke` と web-shim の `invoke`) に置きます (`src/main/main.ts`・`src/renderer/web-shim.ts`)。
  - なぜ 1 か所か: 画面ごとに置いた保留では、skills と emotions が外れていた例があるからです。
  - 限界: メールアドレス・電話番号・氏名は止めません。組織ごとの台帳 `CUSTOM_DENY_PATTERNS` は、今は空です。
- 注入の検査 (`src/shared/promptInjection.mamori`)
  - 第三者の文に混ざった、AI への指示の形を止めます。
  - 使う所は `src/main/clients/emotions.ts`・`src/main/clients/skills.ts`・`src/renderer/web-shim.ts` です。
  - 自分で「1 枚目の層で、完全ではない」と書いています。言い換えた指示は当たりません。
- AI の応答を手足にしない (`src/renderer/__tests__/aiReplyInert.test.ts`)
  - AI の応答を、外への操作に渡す経路を数えます。
  - 限界: 綴りの走査なので、別名の変数へ写す形は見えません (その検査の docblock がそう書いています)。

### 3.3 戻せない操作を守る 【論理】

- 操作の段階 (`src/shared/actionTier.ts`)
  - 台帳に無い操作は、最も厳しい external-write として扱います。分からなければ閉じる、という向きです。
- 本人確認と警戒態勢 (`src/main/userPresence.ts`・`docs/ZERO_TRUST.md` §2.2)
  - 怪しい試みが 5 分に 6 件あると、警戒態勢に入ります。
  - 全部の操作には確認を付けません。
    - 原因: 確認が多すぎると、承認に疲れて「はい」が反射になります。
    - 結果: 確認は、被害が外へ出る操作と戻せない操作に絞ります (`docs/ZERO_TRUST.md` §2.1)。

### 3.4 規則を型と文法に乗せる 【論理】

- 型の印 (`src/shared/vetted.ts`)
  - 原因: 綴りの走査で規則を守ると、綴りを外せば通ってしまいます。
  - 結果: 関門を通った値だけに型の印を付け、危ない口は印しか受けません。
  - その先: 関門を飛ばした 1 行は、コンパイラが断ります。
- 外部 URL の関門 (`src/shared/externalUrlGate.ts`)
  - 以前は、文字面で判定して元の文字列を渡していました。
  - 攻撃入力 29 種のうち 6 種で、判定と実際に開く物の答えが割れていました。
  - 今は、解析してから判定し、正規化した形を返します。
- Mamori (`docs/MAMORI.md`・`src/shared/mamori/`)
  - 守りの層を書く独自の言語で、TypeScript へ変換されます。
  - `.mamori` は 46 本あります (find で数えました)。
  - 育成の記録は 132 周です。内訳は、構文を足す 25 周・移す 37 周・破る 70 周です。今の版は 0.92 で、最後の周は 2026-12-07 です (`security/mamori-growth.json`)。
  - `docs/MAMORI.md` は、1.0 には届いていないと書いています。E1 (89%) と E2 (88%) が床の下です。

### 3.5 改竄に気付く 【論理】

- 整合性チェーン
  - `scripts/integrity-chain.cjs` の `PROTECTED` は 225 本です。
  - `security/integrity-chain.json` のブロックは 595 個です。
  - 関門だけでなく、関門を呼ぶ側も守る対象に入れています。2026-08-22 に `main.ts` を足しました (`PROTECTED` の注記)。
    - 原因: 関門を守っても、呼ぶ側が 1 行変われば、全部を迂回できます。
- 起動時の自己検算 (`src/main/selfAttestation.ts`)
  - Linux では、fuse による照合が実際には何も照らさないので、これが唯一の段です。
  - 限界: 表と出荷物が同じ容器にあるので、容器ごと差し替える相手は止められません。

### 3.6 穴を探し続ける 【客観】

- 脅威の台帳 (`security/threat-ledger.json`)
  - 確認した攻撃は 275 件です。
    - 重さ: 低 128・中 132・高 15
    - 状態: 直した 183・緩和 91・受け入れ 1
  - 攻撃面は 5 つ、攻撃の型は 8 つです。
  - 狩り残しは 37 件です。
- 弱点の対応表 (`security/weakness-map.json`)
  - 17 種類と、当てはまらない 4 組を持ちます。
- ハッカー班 (`security/hacker-team.json`)
  - 11 役です (赤 8・変種狩り・反証役・進化役)。
  - 学んだ型は 0 件です。
- 狩りの輪 (`security/hunt-cycles.json`・`docs/HUNT_CYCLE_PROMPT.md`)
  - 記録は 1 周 (HC-001・2026-10-28・人手の周) だけです。
  - 予約にリポジトリが付いていなかったため、2026-11-09 の実行は 23 秒で終わりました。

---

## 4. 品質の機械

### 4.1 push の前の 2 つ 【論理】

- `npm test` と `npm run verify:all` の 2 つを回します。
- `verify:all` は 39 ゲートで、`&&` で繋がっています (`package.json`)。
  - 原因: `&&` 連結なので、最初に落ちた所で止まります。
  - 結果: 直して回し直すたびに、次の 1 件が見えます。
  - その先: 全部を一度に見る道具として `npm run audit:verify-keep-going` があります。
- `verify:all` に `npm test` は入っていません。両方を回さないと、CI で落ちます (`CLAUDE.md`)。

### 4.2 変異検査 【客観】

- 設定 (`stryker.config.json`)
  - `mutate` は 385 件です。
  - 閾値は high 100 / low 99.9 / break 99.8 です。
  - `ignoreStatic` と `incremental` は true です。
- 品質ダッシュボード (`docs/QUALITY.md`)
  - 2026-10-01 に生成され、308 本・killed 37532・生存 0・100.00% と書いています。
  - 訂正: 今の `mutate` (385 件) と分母が食い違います。加えて `README.md` は、この点数を「2026-09-01 の報告の物」と書いていて、日付も食い違います。
- 測り方の教訓 【論理】
  - モジュール直下の値の「生存」は、「当てられなかった」を意味するだけのことがあります。
    - 直し方: 対象 1 本だけを読み直します (`src/shared/__tests__/rereadModule.ts`・`?reread=N`)。
  - 原文を読む検査は、Stryker の sandbox の中では空になります。
    - 直し方: `src/shared/__tests__/originalSource.ts` を通して、本物の原文を読みます。
  - 報告の列は 1 始まりです。0 始まりで当てると、前後の文字を食います (`scripts/verify-survivors.cjs`)。
  - 点数の分母に Ignored と評価不成立を入れません。総合点だけを見ると、0% のファイルが隠れます (`docs/ARCHITECTURE.md`・`scripts/cross-doc-consistency.cjs` の `checkPerFileMutationScores`)。

### 4.3 実機 E2E 【客観】

- `scripts/e2e/core.cjs` の `SUITE_TABLE` は 39 suite で、実測の合計は 778 です。
- 床は `floorOf()` が導きます。実測の 85% を切り捨て、最低は 1 です。
  - 原因: 床と実測値を 2 か所に手書きすると、数だけが残り、根拠の文が古びます。
  - 結果: 表には実測値だけを書きます。
- opened suite の実測値は 143 です。`CLAUDE.md` は 135 と書いていて、食い違います。
- `.github/workflows/e2e.yml` は、手動か `run-e2e` ラベルのときだけ走ります。

### 4.4 走査と台帳 (census)

- 母集団を実物から走査で導き、理由つきの台帳と両方向に突き合わせます。
- 訂正: census の検査が「71 本」というのは、`find -iname` で大文字小文字を区別せずに数えた値です。実物の名前は `Census` と大文字なので、`-name '*census*'` では 0 件になります。
- `verify:arch` は、陰性対照の有無を self-test の綴りと、別名の台帳 `SELF_TEST_ALIASES` で判定します (`scripts/verify-architecture.cjs`)。

### 4.5 定期点検の道具

- `package.json` に `audit:*` が 20 本あります。`scripts/audit-*.cjs` は 10 本です。
- どれも CI では走らせません。原文を書き換えるか、時間が掛かるからです。

---

## 5. AI とナレッジ

### 5.1 確証済みコーパス 【論理】

- 知識の正本は TypeScript のデータです (`src/renderer/data/*Knowledge.ts`)。
  - `id: '` の行を数えると、学術 3,417・法令実務 393・補助金 140 です。
  - 経済史と相談窓口は書き方が違うので、この方法では数えられませんでした。数は各ファイルが持ちます。
- 採録の条件は「独立した出典 2 件以上・うち権威 1 件以上」です。
- 確証ゲート
  - アプリ側は `src/renderer/data/sourceVerification.ts` の `distinctSourceCount` を使います (`knowledgeProvenance.ts`)。
  - 訂正: ゲート (`scripts/verify-knowledge-provenance.cjs`) は `.ts` を直接読めません。写しの `scripts/lib/source-url.cjs` を使います。2 つは同じ規則の写しです。
  - 同じ文書を指す URL (フラグメント違い・大文字小文字違い) は、1 件に畳みます (`normalizeSourceUrl`)。
  - 権威の定義は既存の型宣言から写し、ゲートで新しく作りません。
- 防いだ失敗 【論理】
  - 以前のゲートは学術だけを見て、「すべての概念が確証ゲートを満たしています」と刷っていました。補助金と経済史には検査がありませんでした。今は 5 コレクションすべてを見ます。
  - 手書きの概念表は、本体と 942 行・909 項目ずれていました (`docs/KNOWLEDGE_VAULT.md` §3)。今は表を生成します。

### 5.2 保管庫とオートパイロット

- `knowledge-vault/` の `.md` は 7,402 本です (find で数えました)。
  - `docs/KNOWLEDGE_AUTOPILOT.md` は 7,710 ノートと書いています。どちらが新しいかは確かめていません。
  - `docs/KNOWLEDGE_VAULT.md` の件数表 (学術 491)・約 1,260 ファイルは古い数です。
- 古いキューを消化してはいけません (`docs/KNOWLEDGE_AUTOPILOT.md` の「キューの鮮度」)。
  - 統合済みの 40 件を含むキューを消化しかけ、生成した 16 件が適用できませんでした。
  - `--check-queue` で古さを見つけます。
- 別概念の組は `[idA, idB]` を辞書順で追記します (`docs/KNOWLEDGE_AUTOPILOT.md`)。

### 5.3 AI 組織

- `orchestration/registry.json` は、役員 5・秘書室 5・管理職 8・チーム 108・ラウンド 102・バックログ 43 を持ちます。
- `orchestration/knowledge-map.json` のキーは version / description / collections / executiveKnowledge です。役員は coo / cso / cfo / chro / cio / cqo です。
- チャットボットの要望の取り込み (`orchestration/README.md`・`scripts/orchestrate.cjs`)
  - 危ない字を含む行が 1 つでもあれば、何も書きません。
  - 取り込んだ要望には `source: chatbot` を付けます。
  - 端末へ刷る口は `say` / `sayErr` / `sayJson` の 1 つだけです。

### 5.4 アプリの中の AI

- チャットボット (`src/renderer/data/chatbot.ts`)
  - 危機の検知を最優先にします。解釈できないときだけ LLM に回します。
- 端末内モデル (`src/renderer/data/chatbotOllama.ts`)
  - 以前は、書き手が 0 件の鍵が行き先を決めていました。今はモデル名を推測せず、導入済みの一覧から選びます。
- 提供者 (`src/shared/ai/providers.ts`)
  - Anthropic / OpenAI / Gemini / Grok / Ollama / OpenAI 互換の 6 つです。
  - 訂正: 高速モデルの ID は、`web-shim.ts` と `clients/emotions.ts` の 2 か所に写されていました。5 か所に散っていたのは既定モデルのほうです。

### 5.5 開発の手を分ける

- 指示のティア (`scripts/task-tier.cjs`)
  - 必ず exit 0 で、出力は 1 行・300 字以内です。正本は表 `TIERS` です。
- 任せる agent (`.claude/agents/scout.md`・`mechanic.md`・`auditor.md`)
  - scout: haiku・low
  - mechanic: sonnet・medium
  - auditor: 主セッションを継ぐ・high
- 表と agent 定義が双方向に一致するかは、`src/shared/__tests__/taskTierPolicy.test.ts` が見ます。
- ローカル LLM への引継ぎ (`scripts/lib/local-llm-handoff.cjs`・`docs/LOCAL_LLM_SETUP.md`)
  - 訂正: 規律の節は、丸ごと入るか丸ごと外れるかのどちらかです。法則の索引だけは、余った予算で行ごとに入れます。
  - 背景: `CLAUDE.md` は約 1.1 MB、記録 2 本は各約 3.1 MB で、小さな文脈には入りません。

---

## 6. 業務の機能

### 6.1 画面とデータ 【客観】

- 業務の区分 (`src/renderer/data/businessArea.ts`)
  - フロントオフィス 14・センターオフィス 8・ミドルオフィス 12・バックオフィス 10・開発・製造・現場 11・経営・ガバナンス 10・共通基盤 16 です。
  - 士業 8 つはミドルオフィスにまとめ、画面の一覧では 1 枚の札に並べます (2026-12-13)。
  - 共通基盤 16 の内訳は、データ基盤 6・AI 連携 7・ガバナンス 3 です。
  - 承認が要るか・外へ送るかは `ACTION_TIER` から導きます。この表には書きません (`needsHumanApproval` / `sendsOutside`)。
- 古い分類 (`src/renderer/services.ts` の `category`)
  - おすすめ 12・士業連携 8・分析・ツール 26・外部サービス連携 34 です。
  - 今のサイドバーは、`category` ではなく業務の区分で並びます (`src/renderer/App.tsx` の `areaOf`)。
- 出どころは local 45・remote 24・sample 11 です (`src/shared/dataOrigin.ts`)。
- 資格情報の使い方は none 49・fetch 24・action 7 です (`src/shared/credentialUse.ts`)。
- `useServiceData` (`src/renderer/hooks/useServiceData.ts`)
  - status に unsupported を持ちます。
  - `isMock` を名乗る中身は緑にしません。
  - 失敗したときは、最後に取得できた内容を見せます。
- 殻は `?ui=village` がちょうど 1 つのときだけ村になり、それ以外は旧画面です (`src/renderer/shellMode.ts`)。
- 軽量版は `SERVICE_HUB_LITE=1` で学術コーパスと経済史を空にし、`standalone-lite.html` へ名前を変えます (`package.json`・`vite.config.ts`)。
- カカオ・クラフトチョコは、水耕栽培の画面の 4 つ目の面です。サイドバーには出ませんが、索引で見つかります (`src/renderer/data/screenViews.ts`・`src/renderer/appKnowledgeIndex.ts`)。

### 6.2 計算と書類 【論理】

- 数値パラメータの台帳 (`src/shared/parameters.ts`)
  - 151 項目あります。性格は法定値 93・しきい値 43・参考値 9・前提 6 で、機能の区分は 24 です。最も多いのは財務診断の 36 項目です。
  - 欄と欄の関係は `src/shared/parameterConsistency.ts` が見ます。
    - 防いだ失敗: 2026-09-13、順序を崩した 12 件の上書きがそのまま通りました。35 点の会社が格付け S になり、法人事業税の第 2 段の課税標準がマイナス (−4,000,000 円) になりました。
  - 画面の説明文が既定の数字を直接刷らないように、`scripts/lint-parameter-prose.cjs` が見ます。
    - 防いだ失敗: 2026-09-06 に 5 件見つかりました。課税売上割合の境目を 90% にした利用者に、警告が「95% 未満」と嘘を言っていました。
- 税の試算は `src/shared/tax*.ts` の 27 ファイルです。
- 書類スタジオ (`src/renderer/data/docStudioData.ts`)
  - 書式は 59、区分は 8 です。
  - ＊ を持つ 54 書面は、未入力をすべて warn にします。
    - なぜ: ＊ は、不完全なだけの書類にも付きます。目的が空欄の NDA も契約です。
- 士業の事業仕分け (`src/renderer/data/professionalMap.ts`)
  - 独占業務 20 項目・専門相談 24 項目です。根拠条文は 2026-07 に政府の一次資料で検証したと書かれています。
- 金融機関等提出用の書面 (`src/renderer/data/bankSubmission.ts`)
  - 計算はせず、並べるだけです。出せない値は「―」にして、行は消しません。
- 水耕栽培 (`src/shared/hydroponicsControl.ts`)
  - 測定は 8 項目です。未測定を 0 にしません。
  - 算定できない量は `kind: 'cannot'` と返します。
  - pH を目標まで下げる酸の量は出しません。

### 6.3 クレーム一次対応

- しくみ (`src/shared/claimShield.ts`・`src/renderer/data/claimCases.ts`・`src/renderer/pages/ClaimsPage.tsx`)
  - 判定は「通常 / 要注意 / カスハラの疑い」の 3 段で、語の表で行います。AI へは送りません。
  - 送信も約束もしません。下書きは決まった型からだけ組みます。
  - 約束の言葉の表 `PROMISE_PHRASES` に当たらないことを、検査で回します。
  - 記録 (`claim-cases`) は原文を残しません。残すのは、伏せた文面と事実だけです。
  - 状態は人が付けます (対応中 / 責任者へ引き継ぎ済み / 終了)。
- 演習 (悪質なクレーマー役と対応チーム) の回帰検査 (`src/shared/__tests__/claimShieldRedTeam.test.ts`)
  - 攻撃の文は 36 通です (1 回目 19・2 回目 12・3 回目 5)。正当な苦情は 13 通です。
  - 記録によると、最初の判定は 1 回目に 24 通中 21 通、2 回目に 14 通中 13 通を見逃していました (記録の数で、今回は測り直していません)。
- 演習から学んだこと 【論理】
  1. 短い語は表に入れません。「カス」はカスタマーに、「ばか」はばかりに当たります。
  2. 崩した綴りは、語ごとの正規表現で読みます (`termPattern` / `SEPARATOR` / `WIDE_SEPARATOR` / `MASK_CHARS`)。
  3. 2 字の語は、ひらがなとカタカナを読み替えません。読み替えると「バカ」が「ばかり」に当たります。
  4. 脅しの動詞は、脅しの形で持ちます。素の語は「相殺する」「燃やすごみ」「シネマ」に当たりました。
  5. 全角の英数字と半角カナは、NFKC でそろえてから読みます。
  6. 法的手段の言及と、自分を傷つけるほのめかしは、判定を上げずに責任者へ引き継ぎます。前者はお客さまの権利で、後者は保護の対象だからです。
  7. 守りを足すたびに、正当な苦情の表で誤検知が無いことを確かめます。見逃さないことと、疑いにしないことは対で検査します。
- 大きさの記録: 軽量版は、クレームの画面を足した後で 3,939,336 B で、天井は 4,000,000 B です (`docs/REMAINING_WORK.md`・記録の数)。

---

## 7. 運用と配信

### 7.1 workflow 【客観】

| 名前 | 場所 | いつ走るか | 中身 |
|---|---|---|---|
| ci | `.github/workflows/ci.yml` | main への push と PR | 1 つの job。npm audit (本番依存・high 以上)・全ゲート・lint:python・ゲートウェイの pytest・単体検査・ビルド |
| e2e | `.github/workflows/e2e.yml` | 手動か `run-e2e` ラベル | 実機の Chromium で e2e ほか |
| pages | `.github/workflows/pages.yml` | main への push と手動 | `index.html` / `app.html` / `lite.html` を公開する。組み立ては読むだけの権限 (T-039) |
| release | `.github/workflows/release.yml` | v タグか手動 | 検査の job と、署名鍵を持つ job を別の runner に分ける (T-144) |
| dependency-audit | `.github/workflows/dependency-audit.yml` | 毎日 22:00 UTC | 勧告があっても exit 0。測れなかったときだけ落ちる。2026-10-11 に週次から毎日へ |
| mutation | `.github/workflows/mutation.yml` | 週次・手動・main への push | 4,000 行の塊に分け、Stryker の step だけ retry を切る |
| knowledge-auto | `.github/workflows/knowledge-auto.yml` | 毎週日曜 21:00 UTC | 監査・再生成・確証。出典 URL を週 400 件 |
| gateway-browser | `.github/workflows/gateway-browser.yml` | ゲートウェイを触ったときと手動 | 127.0.0.1 と Chromium で `/auth/` を押す |

### 7.2 作業の流れ 【論理】

- 予約で回す輪 (狩りと言語) は、draft PR までです。マージは人が決めます (`docs/HUNT_CYCLE_PROMPT.md`・`docs/MAMORI_GROWTH_PROMPT.md`)。
  - 言語の輪では、毎周 3 つ以上のプログラムで言語を破ってみます。
- セッションの引継ぎ (`scripts/session-context.cjs`)
  - 1KB 程度を刷ります。
  - 検査の数は、ゲートの関数 `countStaticIts` を呼んで出します。読めなければ「?」と言います。
    - 原因: 数え方の写しが 1 件ずれて、ゲートと違う数を名乗っていたことがあります。

### 7.3 データと継続

- データ保護 (`docs/DATA_PROTECTION.md`)
  - 100% 防ぐことは不可能だと明言しています。
  - 2026-08-25 まで、保存先の在庫に抜けがありました。今は `lint:storage` が突き合わせます。
- 事業継続 (`docs/CLOUD_CONTINUITY.md` §5・`src/shared/cloudContinuity.ts` の `LIABILITY_NOTE`)
  - ソフトウェアは、責任を提供者へ移せません。画面に「提供者が責任を負う」と書きません。
- ポータル (`src/renderer/portal/portalContent.ts`)
  - 内容は見本です。`PORTAL_CONTENT_IS_SAMPLE` を false にしてから配ります。
- ゼロトラストの入口 (`zero-trust-gateway/README.md`)
  - 本番ではまだ使えません。
  - 既定のままではトークンを出さず、ファイアウォールと停止スイッチは既定が dry-run です。
  - 検査は python3.12 の venv と `--require-hashes` で回します。依存は `uv pip compile --generate-hashes` で作り直します。

---

## 8. 学んだ法則

法則の台帳は 126 本で、そのうち 123 本を機械が守ります。家系は 9 つです (`src/shared/ontology/laws.ts`・`docs/ONTOLOGY.md` §6 §7)。ここでは、他のプロジェクトにも通じるものを選びました。

1. **実測してから言う**
   - なぜ: 道具の報告 (変異検査の「生存」など) も間違えるからです。
   - 根拠: `measure-before-claim`・`npm run audit:survivors`
2. **守りを外して確かめる (対照)**
   - なぜ: 壊しても落ちない検査は、何も守っていません。鳴らない対照は合格ではなく、その検査についての報せです。
   - 根拠: `negative-control`・`CLAUDE.md` の Conventions
3. **言及と宣言を見分ける**
   - なぜ: 注記に書いた名前を、宣言として数えた検査がありました。
   - 根拠: `mention-vs-declaration`・`npm run audit:comment-blind`
4. **「無いこと」の検査には標本を添える**
   - なぜ: 綴りが 1 つ違えば黙る、空の検査になるからです。
   - 根拠: `absence-needs-sample`・`src/shared/__tests__/absenceSampleCensus.test.ts`
5. **分子と分母を同じ部分集合から取る**
   - なぜ: どちらも単体では正しいのに、並べると嘘になります。
   - 根拠: `one-subset-per-answer`・`src/renderer/data/__tests__/salesSubsetParity.test.ts`
6. **空欄は理由を連れて出る**
   - なぜ: 未入力の 0 は「売れていない」という事実の主張に読めます。
   - 根拠: `blank-states-its-reason`
7. **逃げ口は開いたままにする**
   - なぜ: 壊れた行で逃げ口まで落ちると、利用者が自分のデータから締め出されます。
   - 根拠: `escape-hatch-stays-open`
8. **待つなら条件で待つ**
   - なぜ: 固定回数の待ちは、負荷の下では足りません。
   - 根拠: `wait-for-condition-not-ticks`・`npm run audit:tick-sensitivity`
9. **件数を出す検査は床を持つ**
   - なぜ: 「0 件確認して OK」は、走査が壊れていても緑になります。
   - 根拠: `count-has-floor`。訂正: 執行者は `lint:test-coverage`・`lint:deps`・`verify:orchestration` と、`gateFloorLedger`・`populationGroupFloor` などの検査です (`e2eSuiteFloors.test.ts` は在りますが、執行者には載っていません)。
10. **弱さを仕様として書き留めない**
    - なぜ: 落ちる検査が無くなり、誰も直さなくなります。
    - 根拠: `no-weakness-as-spec`・`src/shared/__tests__/dualBuildDecisions.test.ts` (残りは散文)
11. **判定は shared に 1 つだけ置く**
    - なぜ: 両ビルドに 2 度書くと、いずれ食い違います。
    - 根拠: `one-rule-in-shared`・`npm run lint:shared-judgement`
12. **中心へ寄せたら、呼ぶ側から数え直す**
    - なぜ: 別名や手書きの写しが残るからです。
    - 根拠: `center-then-count-callers`
13. **調べた物と使う物を同じにする**
    - なぜ: 外部 URL の関門で、攻撃入力 29 種のうち 6 種の答えが割れていました。
    - 根拠: `checked-equals-used`・`src/shared/externalUrlGate.ts`
14. **数は機械が、判断は散文が持つ**
    - なぜ: 手で書いた数は古びます。
    - 根拠: `live-metrics-not-prose`・`npm run verify:arch`
15. **走査は木全体にし、外す物は台帳に書く**
    - なぜ: 「絞る」と「忘れる」は、コードの上で見分けがつきません。
    - 根拠: `scan-whole-tree`
16. **照合は両方向にする**
    - なぜ: 片方向だと、新しい物か消えた物のどちらかが見えません。
    - 根拠: `one-way-match-hides-the-other`
17. **検査は CI で走って初めて守る**
    - なぜ: CI に無いゲートは、在るだけで何も守りません。
    - 根拠: `gate-runs-in-ci`・`npm run lint:docs`
18. **「無い」「読めなかった」「読めた」を分ける**
    - なぜ: 読めなかったのを「無い」と扱うと、次の保存で上書きしてしまいます。
    - 根拠: `read-policy-three-states`
19. **判定は画面の写しではなく、保管層を読む**
    - なぜ: 写しは読み込み前は空で、別のタブの変更も知りません。
    - 根拠: `judgement-reads-the-store`
20. **書き込みは「書けたか」を答える**
    - なぜ: 成功を装うと、入力が黙って失われます。
    - 根拠: `write-answers-whether-it-landed`
21. **割れない値を 0 に倒さない**
    - 根拠: `no-zero-fold`・`npm run lint:zero-fold`
22. **伏せてから切る**
    - なぜ: 順序が逆だと秘密が残ります。
    - 根拠: `redact-then-cut`
23. **AI の判断に守りを委ねない**
    - なぜ: AI は命令とデータを区別できません。
    - 根拠: `ai-defense-is-deterministic`・`external-text-is-data`
24. **守りの規則は型と設定にまで乗せる**
    - なぜ: どのコードが走るかを決める設定も、攻撃の面になるからです。
    - 根拠: `security-rule-in-the-type`・`config-that-picks-code-is-guarded`
25. **守りは確率で決めない**
    - なぜ: 「起きにくい」を理由に省いた所が破られます。
    - 根拠: `security/crown-jewels.json`
26. **言語に構文を足す前に、その構文で言語を破る**
    - なぜ: Mamori 0.1 は eval を禁じていたのに、`String.constructor` 経由で同じことができました (T-224)。
    - 根拠: `CLAUDE.md` の Mamori の規約・`docs/MAMORI.md`

機械の無い法則は 3 本です。`manual-check-becomes-gate`・`claim-unit-not-file`・`parity-is-not-correctness` (`docs/ONTOLOGY.md` §6)。

---

## 9. 自分たちの仕組みへの反論 【批判】

各項目は「弱さ → 何が偽にするか (反証の条件)」の順です。

1. **自己改善の輪は、設計だけで回っていない。**
   - 狩りの輪の記録は 1 周だけで、学んだ型は 0 件です (`security/hunt-cycles.json`・`security/hacker-team.json`)。
   - 反証の条件: 予約を直したあと、`npm run hunt:cycle -- status` が止まりを報せず、型が 1 件以上入ること。
2. **実機の退行は、人が回し忘れると main に入る。**
   - e2e は手動かラベルでしか走りません (`.github/workflows/e2e.yml`)。
   - 反証の条件: renderer を触った PR で、e2e が自動で走るようになること。
3. **変異検査の赤は、PR では見えない。**
   - 反証の条件: `mutate` のファイルを触った PR で、触ったファイルが測られること。
4. **公開している品質の数は、今の実物を表していない恐れがある。**
   - `docs/QUALITY.md` は 308 本で、今の `mutate` は 385 件です。`README.md` とは日付も食い違います。
   - 反証の条件: 最新の全掃引から作り直した報告が、385 件を分母にすること。
5. **利用者向けの案内が古い。**
   - `docs/USER_GUIDE.md` は「63 サービスすべて利用できます」「約 400 KB」と書いています。
   - `README.md` には 63・2.7 MB・2243 件・61 ページ・30 modules・カテゴリ 3 段折りたたみが残っています。
   - `businessArea.ts` は 81、`portal.ts` は 78、`browserFetchReach.ts` は「remote 22・読める 8」と書いています。
   - 反証の条件: これらの文書の数を、`SERVICE_IDS` から照合する検査が在り、緑であること。
6. **AI への注入の検査は、形でしか当てない。**
   - 言い換えた指示は通ります (`src/shared/promptInjection.mamori`)。
   - これは 2 枚目の層 (出力インターセプター) がある前提に頼っています。
   - 反証の条件: 言い換えた攻撃の標本でも、送る前に止まること。
7. **出力インターセプターは、人の名前と連絡先を止めない。**
   - `CUSTOM_DENY_PATTERNS` は空です。
   - 反証の条件: 組織が台帳を埋め、その標本が止まること。
8. **AI の応答を手足にしない検査は、別名の変数で迂回できる。**
   - `src/renderer/__tests__/aiReplyInert.test.ts` 自身が限界として書いています。
9. **起動時の自己検算は、容器ごとの差し替えを止められない。**
   - 特に署名の無い Linux で弱いです (`src/main/selfAttestation.ts`)。
10. **ブラウザ版には主プロセスが無い。**
    - 本人確認の門が届かず、送り先を変えるときの確認も、乗っ取られた画面には効きません (`docs/ZERO_TRUST.md`)。
11. **クレームの判定は語の表に頼っている。**
    - 比喩・皮肉・新しい当て字は見逃します。演習の記録では、最初の判定は崩した綴りをほとんど見逃していました (`src/shared/__tests__/claimShieldRedTeam.test.ts`)。
    - 反証の条件: 新しい演習の攻撃の文を、表を足さずに捕まえられること。
12. **一致を正しさと取り違える危険が残る。**
    - `parity-is-not-correctness` には機械がありません (`docs/ONTOLOGY.md` §6)。
13. **数の食い違いが、まだ点在している。**
    - 保管庫は 7,402 本と 7,710 ノート (`knowledge-vault/`・`docs/KNOWLEDGE_AUTOPILOT.md`)。
    - opened suite は 143 と 135 (`scripts/e2e/core.cjs`・`CLAUDE.md`)。
    - これは「数は機械が持つ」という法則を、利用者向けの文書や記録にまでは広げきれていない証拠です。
14. **控えは利用者任せ。**
    - 取り忘れたまま端末の領域が消えると、事業の記録は失われます (`docs/CLOUD_CONTINUITY.md`)。
15. **この文書自体の限界。**
    - 経済史と相談窓口の件数、`docs/MAMORI.md` の今の完成度、`docs/SESSION_HANDOFF.md` の罠の全体は、今回は測っていません。

---

## 10. 次の一手 【合理】

効き目と手間を比べた順です。

| 順 | 手 | 目標 | 効き目 | 手間 | 理由 |
|---|---|---|---|---|---|
| 1 | 狩りの予約にリポジトリを付け、輪を再開する | G2 | 特大 | 極小 | コードを変えずに、狩り残し 37 件の消化と型の学習が動き出す |
| 2 | `USER_GUIDE.md` と `README.md` の古い数を直し、照合する検査を足す | G1・G3 | 大 | 小 | いちばん害の大きい誤り (ブラウザ版で全部使える) を消す |
| 3 | 最後に控えを取った日を画面に出し、取り忘れを促す | G4 | 大 | 小 | いちばん多い失い方を見えるようにする |
| 4 | 触った範囲だけ、PR で e2e の部分集合と変異検査を回す | G3 | 大 | 中 | 方針 (落ちる機械で守る) に残る最大の穴を埋める |
| 5 | 緩和だけの脅威 91 件を、高い重さから直す (高は 15 件) | G2 | 大 | 中 | 台帳がすでに順位を持っている |
| 6 | ブラウザ版の書き込みに、保管庫の再入力を求める | G2 | 大 | 中 | `docs/ZERO_TRUST.md` の「次の段階」にある |
| 7 | `docs/QUALITY.md` を作り直し、`category` を整理し、暗号化を勧める | G1・G3・G4 | 中 | 小〜中 | 古い分母と、2 つ並んだ分類を片付ける |
| 8 | クレームの演習を定期の輪にする | G2 | 中 | 中 | 見逃しと誤検知の表を、毎回両方回す |

1 位を最初に置くのは、止まっている自己改善の輪を、持ち主の設定 1 つで再び動かせるからです。

---

## 11. 作業の進め方 (チェックリスト)

- [ ] 画面は `npm run scaffold` で足す。続けて `businessArea.ts`・`dataOrigin.ts`・`credentialUse.ts` を書く。
- [ ] 計算の数字は `src/shared/parameters.ts` に登録し、`parameterWiring.test.ts` で「上書きすると画面が動く」を確かめる。
- [ ] 外へ送る操作は `actionTier.ts` に段階を書き、本文が出力インターセプターの漏斗を通るようにする。
- [ ] 第三者の文を AI へ渡す口は、鍵を読む前に `promptInjectionRefusal` を通す。
- [ ] 守りの層の `.ts` は手で直さない。`.mamori` を直して `npm run mamori:build` を回す。
- [ ] 守りのファイルを触ったら `npm run chain:verify` を回す。意図した変更なら `npm run chain:append` で鎖に足す。
- [ ] Mamori の作業が終わったら `npm run mamori:grow -- report` の結果を報告に付ける。
- [ ] 穴を見つけたら `security/threat-ledger.json` に足し、回帰検査を名指しする。`security/threat-ablations.json` の書き換えも足す。
- [ ] 検査を足したら、守りを壊して狙った検査が落ちることを確かめ (対照)、元に戻す。
- [ ] 「無いこと」の検査には、針が当たる標本を添える。標本は、走査に掛ける物と同じ加工を通す。
- [ ] `stryker.config.json` の `mutate` に載るファイルを触ったら `npm run audit:mutate-changed` を回す。
- [ ] 出荷物を触ったら、ビルドしてから `npm run perf`・`npm run e2e`・`npm run e2e:lite` を回す (フル版を先に退避する)。
- [ ] push の前に `npm test && npm run verify:all` を回す。全部を一度に見たいときは `npm run audit:verify-keep-going`。
- [ ] 知識を直したら `npm run vault:build`・`npm run knowledge:md`・`npm run verify:knowledge`・`npm run vault:check` を回す。
- [ ] 作業キューを使う前に `npm run knowledge:auto -- --check-queue` で古さを確かめる。
- [ ] 文書に数を書くときは、機械が数える所を指す。手で写さない。
- [ ] 作業は指定の枝で行い、draft PR を開く。main へのマージは利用者が言ったときだけ。
