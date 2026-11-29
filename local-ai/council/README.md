# ローカルAI評議会（council）

複数のローカルLLMが役割を分担し、常に話し合いながら提案をまとめる常駐デーモンです。
`start-all.sh`（および `--watch` の60秒監視ループ）から自動起動され、落ちても再起動されます。`stop-all.sh` で停止します。

## AI組織（35人、`build_org.py` が `repo-analysis/orchestration/registry.json` から `org.json` を生成）
| 階層 | 人数 | モデル |
|---|---|---|
| CEO | 清継さん本人（アバターのみ、AIは代弁しません） | — |
| COO | 1 | balanced（Qwen2.5 3B） |
| 役員（CFO/CIO/CHRO/CSO/CQO） | 5 | balanced |
| 秘書（役員ごとに1人） | 5 | 小型モデルを順番に割り当て |
| 管理職（税務/資金/給与/投資/家計/経営/FP&A/品質） | 8 | 同上 |
| 一般職（管理職ごとに2人） | 16 | 同上 |

小型モデル（qwen3-1.7b, glm-edge-1.5b, internlm2.5-1.8b など）は llama-swap が1つずつ読み込みます。空きメモリが5.5GB未満なら重いモデルは qwen3-1.7b に置き換え、失敗時は `fast` → `balanced` に切り替えます。日本語でない応答（中国語の混入など）や、清継さん・CEOを名乗る行は捨てます。

## 流れ（1回の会議は最大6発言）
1. COOが議題を選び、担当役員を決める（優先順：清継さんの発言 → `inbox.md` → 停止中のサービス → `docs/REMAINING_WORK.md` の未完了 → 環境の改善点）
2. 担当の管理職が提案 → 一般職が現場の視点を出す → 秘書がリスクと抜けを整理
3. 役員が「決定」と「次のアクション」を出す → COOが清継さんへの報告をまとめ、`decisions.md` に追記
4. `COUNCIL_INTERVAL` 秒（既定600秒）待って次へ。清継さんの発言が届くとすぐ始めます
   - 予備の「サービス健全性」（止まっているサービス、または他に議題が無いときの環境の改善）は、前回その議題で開いてから `COUNCIL_HEALTH_TOPIC_COOLDOWN` 秒（既定 21600 = 6 時間）が経つか、固定停止（llama7B など）を除いた稼働の真偽が変わったときだけ開く。メモリ量だけの変化や、固定停止のままの llama7B では開かない。開かない回は会議を始めず、`decisions.md` にも足さない。時刻と稼働は `health_topic_state.json` に残す（ファイルが無い最初の 1 回は開く。中身が壊れていたら会議は開かず、今の稼働を基準に書き直す）。清継さんの指示・受信箱・クラウドの助言はこの冷却では後回しにしない。テスト: `python3 test_health_topic_cooldown.py`
   - 待ち時間は壁時計とモノトニック時計の両方で測ります（ボックスが一時停止するとモノトニック時計は止まるため、再開後すぐに次の会議を始めます）
   - 会議ループは別スレッドで動き、例外はすべて捕まえて続行します。メインのウォッチドッグがスレッドの停止や `COUNCIL_STALL_SEC`（既定 max(2×間隔, 3×タイムアウト+60) 秒）以上の無反応を検知すると、ループを作り直します（`logs/system.log` に「会議ループ開始 gen=N」）

## 議題の追加
- 村のページ下のチャットで「組織全体へ」を選んで送信（COOが最優先で会議にかけます）。各役の発言は、吹き出しに加えてチャット欄の「直近の会議」に残ります
- または `inbox.md` に `- 議題` の形で1行追加（1回話し合うと `- [済]` になります）
- 残作業はリポジトリの `docs/REMAINING_WORK.md`（`council.py` からの相対。`COUNCIL_REMAINING_WORK` でそのパスだけを上書き。ファイルが無いときは以前の `/workspace/repo-analysis/docs/REMAINING_WORK.md`）。題名の直後が `## ` 節でも、新しい節から「未着手 / 残 / 別パス / 測って残した / 移さなかった / TODO」の付いた節・行の箇条書きだけを `ROT` で回す。閉じた穴だけの行は選ばない。固定決定に反する行は記録して飛ばし、別の残作業が在るあいだは健全性の議題に替えない。候補が無ければ環境の改善点。テスト: `python3 test_pick_topic.py`。
- 期限付きの継続議題: `- [〜07:00] 議題` または `- [継続:2026-11-05 07:00] 議題`（JST）。期限まで毎回の会議で取り上げ、期限を過ぎると `- [済] …（期限 … 到達）` になります。`〜07:00` は最初に読んだ時点で次に来る07:00の絶対日時に書き換えます
  - 本文に `候補: A、B、C`（または `項目:`、区切りは `、` `,` `/`）があると、1回の会議で1項目ずつ順番に（一巡したら最初から）具体的に設計させ、`decisions.md` に「設計項目 n/N」付きで記録します。進み具合は `recurring_state.json` に保存




## 固定決定（CEOロック）
`locked_decisions.md` の `status: locked` 項目は、CEO（清継）が `status: unlocked` に書き換えるまで覆せません。
- 議題: 固定決定を復活・再開しようとする受信箱／助言／CEO指示は会議にかけず却下（`rejected_decisions.md` に理由）
- 決定: 役員決定がロックを覆す文なら助言ガードと同様に差し戻し・不記録。llama7B-stop が locked のあいだは、停止を迂回する新規基盤（メモリ管理プラットフォーム、システムレベルメモリ制御、代替の制御プレーン、再起動ツール、停止対象を戻す目的の DB圧縮・リーク掃除）も記録しない。業務のプラットフォーム開発や、起動を命じない監視は対象外。
- 言い換え: 決定文・COO総括・議長講評のどれか、または議題の見出しに停止対象（llama7B / 固定停止）が出ているとき、主語のない「再構築や起動を実行」「自動再起動」「再起動スケジュール」「停止解除」「llama7B を解除」も記録しない。文が別のサービス（OpenWebUI など）だけを名指しするとき、データの再構築、否定（しない・ません・予定はない）は対象外。「IV更新の取消と実施」のように取消の語が並列の肯定動詞に続くときは否定とみなさない。テスト: `python3 test_lock_paraphrase.py`。
- 取消と暗号操作の並列: 「IV更新の取消とnonceの管理を実施」「取消しとロードリスケーティングを実施」「nonceの管理を実施」「random値の更新を実施」「getRandomValuesの更新を実施」は datacrypto-0927-cancel を覆す命令として記録しない。取消だけの再確認（「IV更新の取消を実施」）と、維持・触らない文は記録できる。テスト: `python3 test_lock_iv_coord.py`。
- 起動: `start-all.sh` は `llama7B-stop` が locked のとき `ENABLE_7B` を強制 0（7B の既定も 0）
- 健全性表示: ロック中サービスは「固定停止」と出し、停止中リストから外す（再起動議題化を防ぐ）
- プロンプト: 各役の system に固定決定ダイジェストを付与
- `/api/state` に `locks`（`on` / `items`）。掲示板に 🔒 カード
初期ロック: `llama7B-stop`（停止維持）、`datacrypto-0927-cancel`（2026-11-05 09:27 の実装開始とIV更新の取消確定・Nonce再利用防止）。テスト: `python3 test_decision_lock.py`。`COUNCIL_DECISION_LOCK=0` で無効化（通常は使わない）。

## 助言ガード
役員の決定が助言（`advice_inbox.md` の行や、禁止パターン）と食い違うときは `decisions.md` に書かず、`rejected_decisions.md` に理由を残して役員に1回だけやり直させます。掲示板には 🛑 カードが出ます。
禁止パターンは `advice_guard.py`（dataCrypto の実装着手、`as BufferSource`、Mamori への `as` / `while` 追加、JSON.stringify を暗号化と扱う、IV の定期再生成、正規表現アンカーの除去、C++/Python 混在）。否定文（〜しない / 禁止 など）は違反にしません。
`COUNCIL_ADVICE_GUARD=0` で無効化できます。`COUNCIL_ADVICE_GUARD_LLM=1` で検証モデルにも確認させます（既定は OFF）。テスト: `python3 test_advice_guard.py`。

## 通る2形を消さない

パーサ（`src/shared/mamori/parser.ts`）が既に受理する次の2形を、消す・削除する・廃止する・取り消す決定は `decisions.md` に書きません。却下は `rejected_decisions.md` に識別子 `mamori-two-forms` で残します。

1. 浅いオブジェクト分割 `const { email, token } = o;` / `const { a, b: c } = x;`（`const [` と `let {` は対象外）
2. `for (const ch of s)` / `for (const n of xs)`（`of` だけ。`in` は対象外）

「2形は残す」「削除しない」「構文教育は不要」、経費や無関係な API の削除、例としての引用は記録できます。「2形残す」を「消す」に読み替える決定は記録しません。CEOロック（`locked_decisions.md`）ではなく、`commit_decision` が `syntax_forms_guard.py` を見ます。テスト: `python3 test_syntax_forms_guard.py`。

## 閉ループ（決定→実行記録→検証）
会議の本文は `decision_lock.commit_decision` が保存前検査を通したときだけ `decisions.md` に書きます。通ったあと、閉ループがマーカー `<!-- loop:決定ID -->` を足してディスクから読み戻し、次のアクションを実行して検証します。検査が却下した決定は `rejected_decisions.md` だけに残り、実行ファイルは作りません（同じ決定IDのマーカーが両方に残ることは排他違反です）。`accept_and_verify` を直接呼ぶ経路は、検査と記録と実行をその関数がまとめて行います。

`次のアクション:` の直下で、行頭が `- ` の行だけを実行します。書けるのはこのディレクトリの中だけです。

- `- 記録: 相対パス :: 本文`（`に「本文」を書く` / `相対パス に「本文」を記録する` も同じ）
- `- 追記: 相対パス :: 本文`（同じ行が既にあれば足さない）
- `- 確認: 相対パス :: 本文`（ファイルを作らず、本文があるか読む）
- 末尾の `>> 期待: 文字列` は、書き込んだ結果にその文字列が含まれるかの検証です

検証は書き込みに使ったメモリではなく、実行後のファイルを読み直します。失敗したら最大3回やり直します。直前の試行と同じエラー文字列なら、残りがあっても止めます（`same_error`）。4試行目も別のエラーなら `max_retries` で止めます。拒否（ルートの外、`..`、`%`、`locked_decisions.md` への書き込み、空の書き込み）は再試行しません。

実行のたびに `execution_log.jsonl`（コマンド、前後のバイト数、sha256、検証）と `loop_state.json` を残します。`GET /api/loop` と `/api/state` の `loop` はこのファイルを読み直したものです。

意図ルール（`decision_loop.INTENT_RULES`）: quote-not-command / first-section-only / indent-not-command / skip-not-failure / negation-not-violation / unlock-only-via-file / same-error-is-previous / max-three-retries / verify-rereads-disk / idempotent-rewrite / path-jail / fullwidth-dot-not-traversal / accept-reject-exclusive / parser-gap-out-of-scope。

CEOロックの解除は、人が `locked_decisions.md` の該当欄を `status: unlocked` に書き換えたときだけ閉ループが追認します。閉ループ自身はそのファイルを書きません。`decision_lock` は欄が `locked` でない節を拘束しないため、欄の欠落・誤字・全角コロンでも拘束が外れます。これは本ループでは直していません（`closed_loop_notes.md`）。

テスト: `python3 test_decision_loop.py`。

## 3Dの村（http://127.0.0.1:8091）
Three.js（`web/vendor` に同梱、ビルド不要）のボクセル風の村です。中央に会議ホールと清継さん（CEO）、周りにCOOと役員の家（秘書は隣）、外側に管理職と一般職の区画、角にローカルサービスの「マシンルーム」があります。空の色は東京時間で昼夜が変わり、ドラッグで視点を回せます。

`web/vendor/three.module.min.js` は Three.js r160 のビルド済みファイルです。先頭のライセンス表記は Copyright 2010-2023 Three.js Authors、SPDX-License-Identifier: MIT です。`OrbitControls.js` は同じ版の examples 由来です（MIT。このファイル自体にはライセンスヘッダがありません）。minify 済みの `three.module.min.js` は eslint の対象外で、`lint:network-targets` の母集団からも外しています。

- 清継さん以外の住民は広場や道を歩き、家の入口から中に入ってしばらくして出てくる。勤務時間（9〜18時）でも管理職・一般職は机に張り付かず、短い机仕事のあと外へ出て部署の家にも入る。夜は家に入るが、眠ったまま消え続けず、出てきてまた歩く。人が入口に重なっても脇にずれて入れる。会議の発言者は会議ホールの席へ歩き、呼びかけられると立ち止まってこちらを向く
- 住民をクリックするか、チャットで `@CFO 質問` のように名前を書くと、その人が立ち止まってこちらを向き、吹き出しで返事します（`/api/chat`）。届いた返答は状態欄にも名前つきで残します
- ローカルモデルが止まっている、または日本語の応答を作れないときは、吹き出しを「（応答なし）」のままにせず、状態欄にその理由を出します
- 会話は `user_thread.md` に、議論は `logs/YYYY-MM-DD.md` に保存されます
- 状態は `/api/state`、組織図は `/api/org`（JSON）
- 機械室のランプは `/api/state` の `service_state`（`healthy` / `degraded` / `down`）を塗る。`services` は同じ結果の boolean で、`healthy` のときだけ true。各サービスへ HTTP GET は 1 回だけで、2xx は healthy（緑）、状態符号が返った非 2xx は degraded（琥珀）、応答が無いとき（接続拒否・時間切れ）は down（赤）。待受が開いているだけの別検査はしない。ランプは直立のまま色で見分ける。機械室は画面上側の中央にあり、左下のチャットや右の掲示板には重ならない。LiteLLM は `/health/liveliness`（プロセス生存）ではなく `/v1/models`。liveliness が 200 でも `/v1/models` が 500 なら degraded。認証ヘッダは LiteLLM にだけ付ける。テスト: `python3 test_health_probe.py`。起動スクリプトの再起動判定（liveliness または待受）はこの表示とは別で、ここでは変えていない。会議の議題文が「停止中」とまとめる一覧は、healthy でないサービスをまとめたまま（ランプの 3 色とは別の文）。
- 動作確認用に `?selftest=1` を付けると、住民の移動数を数えて `@CFO` に話しかけます
- 既定のカメラは「✋ 自由」です。村が大きくなっても自動では引きません。画面端にマウスを寄せるか WASD／矢印でスクロールして見て回ります（チャット入力中のキーは無効）。ミニマップをクリックしても移動できます。「🗺 全体」を押したときだけ引きます。スマホの指では、上下のスワイプで村（注視点）との距離が変わります（上で近づき、下で離れます）。2本指のピンチも距離を変えます（広げると近づき、狭めると離れます）。横へのスワイプは視点の回転です。マウスのドラッグ回転とホイールのズームはこれまでのままです。

## ひな型の書き出し（共有）

村の役割・建物の配置・議長と相談役の設定・会議の間隔・コネクタの種類・画面の初期設定だけを JSON にして、端末の中へ書き出します。ネットワークへは出しません。秘密、会議録、助言、チャット、企業の数値、個人の名前とメールは入れません。設定に秘密らしい値が混ざっているときは、ファイルを作らずに断ります。

```bash
python3 local-ai/council/village_template.py share --root local-ai/council
python3 local-ai/council/village_template.py export --root local-ai/council --out /tmp/village-template.json
python3 local-ai/council/village_template.py import --file /tmp/village-template.json --dest /tmp/my-village
```

中身の違う村へ上書きするときは `import --confirm` が要ります。同じひな型をもう一度取り込んでも、設定ファイルは書き直しません。画面の「ひな型を書き出す」は `POST /api/template/export` を呼び、`exports/village-template.json` の保存先を表示します。テスト: `python3 test_village_template.py`。

## 安全のための制限
- できることは、このディレクトリへのファイル書き込みと読み取り専用の確認だけです。git push や外部への送信はしません
- サーバーは 127.0.0.1 だけで待ち受け、POST はループバックかつ同一オリジンの JSON のみ受け付けます（チャットは 4KB 以下・本文 500 字まで。ひな型の取り込みだけ 256KB までで、受け取った JSON は実行しません）
- 画面上の文字はすべて textContent で表示し、HTMLとしては解釈しません
- 空きメモリが `COUNCIL_MIN_FREE_MB`（既定1500MB）未満なら回を飛ばし、1回の呼び出しは `COUNCIL_TIMEOUT` 秒（既定240）で打ち切ります
- 小さいモデルなので、内容は参考程度です（事実の誤りや中国語の混入があります）

## 企業データ連携（任意・既定OFF）
`company_link.py`。設定も `COMPANY_DEMO` も無いときは画面も `/api/state` の `company.linked` も false で、札は **企業データ：未連携** のままです。

架空データだけで動かす（DBの資格情報は不要）:
- `company_link.example.json` を `company_link.json` にコピーし、`demo` を `example` / `small` / `large` / `deficit` にする（`off` が既定）
- または環境変数 `COMPANY_DEMO` に同じ値（`off` はファイルより優先してデモを切る）
- 同梱の `example_company.json` と `examples/*.json` を読み、`linked: true`・`fictional: true`・札 **企業データ：架空（デモ）** になる。売上・利益・資産・従業員数・取引先数が村の住民・家・屋台・工房・倉庫・区画・荒れ地に変換される

実データを読むときだけ `enabled: true` と `source`（json / csv / sqlite / sql）。SQL の URL は環境変数 `COMPANY_DB_URL`。読み取り専用（SELECT/WITH 1文のみ・SQLiteは mode=ro + query_only）。この経路の札は「連携中」で、架空デモとは別です。

`GET /api/company`、`POST /api/company/refresh`（`{"demo":"large|small|deficit|example|off"}` はメモリ上だけ。`off` は設定に戻す）。テスト: `python3 test_company_link.py`。

## 役割: 議長は Claude、相談役は Grok
- **議長**は Claude だけです。Claude Code CLI にログイン済みのとき、会議の最後の議長講評と、チャットでの1対1は Claude が話します。議事録の役名は `Claude（議長）`、モデルは `claude` です。
- **相談役**は Grok だけです。`advice_inbox.md` のクラウド助言が相談役の発言で、掲示板は「☁️ クラウドの助言（Grok）」、会議録は `Grok（相談役）`（モデル `grok`）です。Claude を相談役にせず、Claude をクラウド助言にも足しません。Grok の返事は助言ファイルの本文だけで、ローカルモデルには代えません。
- CLI が無い／未ログインのときは、議長講評だけ `balanced` が「代理議長」として答えます。相談役の代理にはしません。会議は止まりません（村の Claude ラベルに「・未ログイン」などと出ます）。
呼び出しはツール全無効・MCP なし・空の作業ディレクトリ・入力6000字/出力1200字・1時間あたり回数制限つきです。
環境変数: `COUNCIL_CLAUDE=0`（議長の Claude を無効化。相談役 Grok はそのまま）、`COUNCIL_CLAUDE_BIN`、`COUNCIL_CLAUDE_MAX_PER_HOUR`（既定6）、`COUNCIL_CLAUDE_TIMEOUT`（既定120秒）。
テスト: `python3 test_claude_chair.py`。CI では Claude のログインも Grok の API キーも要りません。議長は CLI のスタブ、相談役は `advice_inbox.md` の行で検証します。実クラウドの新規生成はこのリポジトリの外（助言ファイルへの追記）です。

## Muse（Meta）を外部委員として会議に入れる（任意）

Meta の Muse（Meta Model API、OpenAI 互換）を、会議の秘書の次・役員の前に 1 回だけ発言する外部委員にできます。**鍵が無ければ何も変わりません**（従来どおりローカルモデルだけ）。実装は `muse_member.py`、会議への組み込みは `council.py` の `speak_muse`。

- 有効化: 村を起動する環境に `META_API_KEY` を渡す（チャットやファイルに書かない）。`COUNCIL_MUSE=0` で無効。
- 既定: 基準URL `https://api.meta.ai/v1`、モデル `muse-spark-1.3`（Standard モード。プロンプトは Meta の学習に使われない。`-contributor` は使わない）、推論は `minimal`。
- 費用の上限: 1 会議 1 回（`COUNCIL_MUSE_MAX_CALLS_PER_MEETING`）、1 日 1 ドル（`COUNCIL_MUSE_DAILY_USD`、`muse_usage.json` に残り再起動しても戻らない）。呼ぶ前に「入力 1 文字 1 トークン＋出力上限」の最大費用で判定する。単価は `COUNCIL_MUSE_PRICE_IN/OUT`（既定 1.25 / 4.25 ドル、100 万トークン）。
- 失敗時: エラー・時間切れ（`COUNCIL_MUSE_TIMEOUT`、既定 60 秒）・上限・空応答は Muse を飛ばして会議を続ける。401/403 は 1 時間、429/402 または 3 連続失敗は 10 分おやすみ。
- 安全: Muse の発言は決定と同じ検査（`guard_check` = 固定決定ロック・助言ガード・通る2形）を通り、通らなければ会議に載せず `rejected_decisions.md` に残す。Muse にはツール・シェル・ファイル・実行の経路が無い（本文だけ）。鍵はログに出さず、https 以外（127.0.0.1 の検査用を除く）へは送らず、リダイレクトは追わない。
- ログ: `logs/system.log` に「Muse: 呼び出し model=… 入力=… 出力=… トークン 費用≈…」を毎回残す。
- 画面: Muse は会議の発言欄にだけ出る（3D の住民やチャットの相手には入れていない）。
- 公式資料: https://dev.meta.ai/docs/authentication.md / https://dev.meta.ai/docs/protocols/chat-completions.md / https://dev.meta.ai/docs/muse-spark / https://dev.meta.ai/docs/pricing-rate-limits / https://dev.meta.ai/legal/geographic-use-policy
