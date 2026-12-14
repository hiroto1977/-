#!/usr/bin/env bash
# Service Hub — 開発環境の移行ペイロード backup / restore
#
# docs/LINUX_MIGRATION.md フェーズ0 (旧マシン) とフェーズ4 (新マシン) の
# 手作業だった部分を自動化する:
#
#   旧マシン:  bash scripts/migrate.sh backup [--out FILE] [--scan DIR] [--encrypt]
#     - ~/.ssh / ~/.gitconfig / ~/.config/git を tar.gz に収集 (権限保持)
#     - --scan DIR (既定 $HOME, 深さ4) 配下の git リポジトリを走査し、
#       未コミット変更・stash・未 push コミットを manifest に列挙
#       → 「push 漏れがないか全リポジトリで確認」を機械化
#     - アーカイブは秘密鍵を含むため chmod 600 + SHA256 を表示
#     - --encrypt: AES-256-CBC + PBKDF2 (60万回) でパスフレーズ暗号化した
#       .tar.gz.enc を生成 → Google Drive 等のクラウドストレージ経由で
#       USB なしに移送できる (パスフレーズは非保存・忘れると復元不能)
#
#   新マシン:  bash scripts/migrate.sh restore ARCHIVE [--force]
#     - .enc 拡張子なら自動でパスフレーズを尋ねて復号
#     - $HOME に展開 (既存ファイルは --force 無しでは上書きしない)
#     - ~/.ssh は 700、鍵は 600 に正規化
#     - manifest (push 漏れ警告) を再表示
#
# Windows が旧マシンの場合は Git Bash か WSL から実行する。
# サービストークンは対象外 (safeStorage のマシン固有鍵で復号不能なため、
# 新マシンで再登録する — docs/LINUX_MIGRATION.md フェーズ5)。

set -euo pipefail

info() { printf '\033[1;34m[migrate]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[  ok  ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[ warn ]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[ fail ]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,26p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 1
}

MODE="${1:-}"
shift || true

# ---------------------------------------------------------------------------
# backup
# ---------------------------------------------------------------------------
do_backup() {
  local out="" scan="$HOME" encrypt=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --out)  out="${2:?--out requires FILE}"; shift 2 ;;
      --scan) scan="${2:?--scan requires DIR}"; shift 2 ;;
      --encrypt) encrypt=1; shift ;;
      *) die "unknown option: $1" ;;
    esac
  done
  [ -n "$out" ] || out="$HOME/service-hub-migration-$(date +%Y%m%d-%H%M%S).tar.gz"
  if [ "$encrypt" = "1" ]; then
    command -v openssl >/dev/null 2>&1 || die "--encrypt には openssl が必要です"
    case "$out" in *.enc) ;; *) out="${out}.enc" ;; esac
  fi

  # trap は関数 return 後 (スクリプト終了時) に走るため local にしない
  stage="$(mktemp -d)"
  trap 'rm -rf "$stage"' EXIT
  mkdir -p "$stage/payload"

  # --- 1. 設定ファイル収集 (存在するものだけ・権限保持) -------------------
  local collected=0
  local p
  for p in .ssh .gitconfig .config/git; do
    if [ -e "$HOME/$p" ]; then
      mkdir -p "$stage/payload/$(dirname "$p")"
      cp -a "$HOME/$p" "$stage/payload/$(dirname "$p")/"
      info "収集: ~/$p"
      collected=$((collected + 1))
    fi
  done
  [ "$collected" -gt 0 ] || warn "収集対象が 1 つも見つかりません (~/.ssh も ~/.gitconfig も無い)"

  # --- 2. git リポジトリ走査 → push 漏れ manifest --------------------------
  local manifest="$stage/payload/MIGRATION_MANIFEST.txt"
  {
    echo "# Service Hub 移行 manifest — $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "# 旧マシンで push 漏れの可能性があるリポジトリ一覧 (走査: $scan, 深さ4)"
    echo
  } > "$manifest"

  local dirty_count=0 repo gitdir
  while IFS= read -r gitdir; do
    repo="$(dirname "$gitdir")"
    local issues=()
    [ -n "$(git -C "$repo" status --porcelain 2>/dev/null)" ] && issues+=("未コミット変更")
    [ "$(git -C "$repo" stash list 2>/dev/null | wc -l)" -gt 0 ] && issues+=("stash あり")
    # upstream 比較で先行コミット (= 未 push) を検出。upstream 無し branch も列挙
    local br
    while IFS= read -r br; do
      if git -C "$repo" rev-parse --abbrev-ref "$br@{upstream}" >/dev/null 2>&1; then
        [ "$(git -C "$repo" rev-list --count "$br@{upstream}..$br" 2>/dev/null || echo 0)" -gt 0 ] \
          && issues+=("未push: $br")
      else
        issues+=("upstream無し: $br")
      fi
    done < <(git -C "$repo" for-each-ref --format='%(refname:short)' refs/heads 2>/dev/null)
    if [ "${#issues[@]}" -gt 0 ]; then
      # IFS はマルチバイト文字を扱えないため ASCII の " / " で連結
      local joined
      joined="$(printf '%s / ' "${issues[@]}")"
      printf '%s\n  - %s\n' "$repo" "${joined% / }" >> "$manifest"
      dirty_count=$((dirty_count + 1))
    fi
  done < <(find "$scan" -maxdepth 4 -name .git -type d 2>/dev/null)

  if [ "$dirty_count" -eq 0 ]; then
    echo "(全リポジトリ clean — push 漏れなし)" >> "$manifest"
    ok "git リポジトリ走査: push 漏れなし"
  else
    warn "push 漏れの可能性: ${dirty_count} リポジトリ (manifest 参照 — 移行前に push 推奨)"
    sed -n '4,30p' "$manifest" >&2
  fi

  # --- 3. アーカイブ生成 (秘密鍵入りのため 600) ----------------------------
  if [ "$encrypt" = "1" ]; then
    # クラウドストレージ経由の移送用: AES-256-CBC + PBKDF2 (60万回) で暗号化。
    # パスフレーズはどこにも保存されない — 忘れると復元不能。
    local pp1 pp2
    printf '暗号化パスフレーズ: '
    read -rs pp1; echo
    printf 'もう一度: '
    read -rs pp2; echo
    [ "$pp1" = "$pp2" ] || die "パスフレーズが一致しません"
    [ "${#pp1}" -ge 8 ] || die "パスフレーズは 8 文字以上にしてください"
    # env 経由で渡し、ps の引数からパスフレーズが見えないようにする
    export MIGRATE_PASSPHRASE="$pp1"
    if ! tar -cz -C "$stage/payload" . \
        | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt \
            -pass env:MIGRATE_PASSPHRASE -out "$out"; then
      unset MIGRATE_PASSPHRASE
      die "暗号化に失敗しました"
    fi
    unset MIGRATE_PASSPHRASE pp1 pp2
  else
    tar -czf "$out" -C "$stage/payload" .
  fi
  chmod 600 "$out"
  local sha
  if command -v sha256sum >/dev/null 2>&1; then
    sha="$(sha256sum "$out" | awk '{print $1}')"
  else
    sha="$(shasum -a 256 "$out" | awk '{print $1}')"
  fi
  ok "作成: $out"
  ok "SHA256: $sha"
  if [ "$encrypt" = "1" ]; then
    cat <<EOS

次の一歩:
  1. $out を Google Drive / Dropbox 等のクラウドストレージにアップロード
  2. 新マシンでダウンロードし SHA256 が上と一致することを確認
  3. bash scripts/migrate.sh restore $(basename "$out")  (パスフレーズを入力)
⚠ パスフレーズはどこにも保存されない — 忘れると復元不能。
EOS
  else
    cat <<EOS

次の一歩 (新マシンで):
  bash scripts/migrate.sh restore $(basename "$out")
  → SHA256 が上と一致することを確認してから展開すること。
⚠ このアーカイブは SSH 秘密鍵を含む (平文)。クラウドに置く場合は
  --encrypt で暗号化バックアップを作り直すこと。
EOS
  fi
}

# ---------------------------------------------------------------------------
# restore
# ---------------------------------------------------------------------------
do_restore() {
  local archive="${1:-}" force=0
  [ -n "$archive" ] || usage
  shift
  while [ $# -gt 0 ]; do
    case "$1" in
      --force) force=1; shift ;;
      *) die "unknown option: $1" ;;
    esac
  done
  [ -f "$archive" ] || die "アーカイブが見つかりません: $archive"

  # trap は関数 return 後 (スクリプト終了時) に走るため local にしない
  stage="$(mktemp -d)"
  trap 'rm -rf "$stage"' EXIT
  case "$archive" in
    *.enc)
      command -v openssl >/dev/null 2>&1 || die "暗号化アーカイブの復号には openssl が必要です"
      local pp
      printf '暗号化パスフレーズ: '
      read -rs pp; echo
      export MIGRATE_PASSPHRASE="$pp"
      if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 \
          -pass env:MIGRATE_PASSPHRASE -in "$archive" \
          | tar -xz -C "$stage"; then
        unset MIGRATE_PASSPHRASE
        die "復号に失敗しました (パスフレーズ誤り、またはファイル破損)"
      fi
      unset MIGRATE_PASSPHRASE pp
      ;;
    *)
      tar -xzf "$archive" -C "$stage"
      ;;
  esac

  # 既存ファイルを壊さない: --force 無しでは存在しないものだけ配置
  local restored=0 skipped=0 f rel dest
  while IFS= read -r f; do
    rel="${f#"$stage"/}"
    dest="$HOME/$rel"
    if [ -e "$dest" ] && [ "$force" = "0" ]; then
      warn "スキップ (既存): ~/$rel  (--force で上書き)"
      skipped=$((skipped + 1))
    else
      mkdir -p "$(dirname "$dest")"
      cp -a "$f" "$dest"
      restored=$((restored + 1))
    fi
  done < <(find "$stage" -type f ! -name MIGRATION_MANIFEST.txt)

  # SSH 権限の正規化 (緩いと ssh が鍵を拒否する)
  if [ -d "$HOME/.ssh" ]; then
    chmod 700 "$HOME/.ssh"
    find "$HOME/.ssh" -type f ! -name '*.pub' -exec chmod 600 {} +
    find "$HOME/.ssh" -type f -name '*.pub' -exec chmod 644 {} +
    ok "~/.ssh の権限を正規化 (700 / 600 / pub=644)"
  fi

  ok "展開: ${restored} ファイル (スキップ: ${skipped})"
  if [ -f "$stage/MIGRATION_MANIFEST.txt" ]; then
    echo
    info "旧マシンの push 漏れ manifest:"
    cat "$stage/MIGRATION_MANIFEST.txt"
  fi
  cat <<'EOS'

次の一歩:
  bash scripts/setup-linux.sh --verify   # 開発環境セットアップ + 品質ゲート
  bash scripts/setup-linux.sh --doctor   # 環境診断のみ
EOS
}

# ---------------------------------------------------------------------------
# self-test —— 秘密の扱いと、展開先の封じ込めを**実際に走らせて**確かめる
#
# 2026-08-26 に足した。それまでこのスクリプトには挙動の検査が 1 件も無く、
# `lint:shell` が見ていたのは `bash -n` と strict mode だけだった。
# パスフレーズを受け取り、$HOME へ書き戻し、`rm -rf` もする本である。
# ---------------------------------------------------------------------------
do_self_test() {
  local bad=0 code
  say_ok()  { printf '  \033[1;32m✓\033[0m %s\n' "$*"; }
  say_bad() { printf '  \033[1;31m✗\033[0m %s\n' "$*"; bad=$((bad + 1)); }

  code="$(grep -v '^[[:space:]]*#' "${BASH_SOURCE[0]}" || true)"

  # 1. パスフレーズを argv へ載せない。
  #    /proc/<pid>/cmdline はモード 444 (誰でも読める) / environ は 400 (本人だけ)。
  #    実測で確かめた差なので、`-pass env:` から `-pass pass:` へ戻れば鳴る。
  # 探す字面を**組み立てる**。素朴に書くと、この検査の grep 引数そのものが
  # 本文に当たって鳴る (実際に鳴った —— 同じ罠をこのセッションで 3 回踏んだ)。
  local want_form bad_form
  want_form='-pass env:MIGRATE_PASSPHRASE'
  bad_form='-pass pa''ss:'
  if printf '%s' "$code" | grep -qF -- "$want_form" &&
     ! printf '%s' "$code" | grep -qF -- "$bad_form"; then
    say_ok 'パスフレーズを argv へ渡していない (-pass env:)'
  else
    say_bad 'パスフレーズが argv に載っている (/proc/<pid>/cmdline は 444)'
  fi

  # 2. アーカイブは 600 で閉じる (秘密鍵が入る)。
  if printf '%s' "$code" | grep -q 'chmod 600 "\$out"'; then
    say_ok 'アーカイブを 600 にしている'
  else
    say_bad 'アーカイブの権限を絞っていない'
  fi

  # 3. **展開先の封じ込め。** 敵対的な書庫を実際に作って復元し、
  #    $HOME の外へ 1 バイトも出ないことを見る。
  local sandbox home_dir arc
  sandbox="$(mktemp -d)"
  home_dir="$sandbox/home"; mkdir -p "$home_dir" "$sandbox/build/payload/sub" "$sandbox/outside"
  echo 'benign' > "$sandbox/build/payload/sub/keep.txt"
  echo 'ORIGINAL' > "$sandbox/outside/target.txt"
  # (a) `..` で外へ出ようとする member  (b) 外を指す symlink
  ln -s "$sandbox/outside/target.txt" "$sandbox/build/payload/escape-link"
  arc="$sandbox/hostile.tar.gz"
  ( cd "$sandbox/build/payload" && tar -czf "$arc" . ../../outside/target.txt 2>/dev/null ) || true

  ( HOME="$home_dir" bash "${BASH_SOURCE[0]}" restore "$arc" >/dev/null 2>&1 ) || true

  if [ "$(cat "$sandbox/outside/target.txt")" = "ORIGINAL" ]; then
    say_ok '敵対的な書庫を復元しても $HOME の外を書き換えない'
  else
    say_bad '$HOME の外のファイルが書き換わった'
  fi
  if [ -f "$home_dir/sub/keep.txt" ]; then
    say_ok '陰性対照: まっとうな member はちゃんと復元される'
  else
    say_bad '陰性対照が落ちた — 復元そのものが動いていない (上の合格は無意味)'
  fi
  # `..` を含む member は tar が先頭を削るので `outside/target.txt` になり、
  # **$HOME の中**へ落ちる。それが正しい姿 —— 「$HOME の下に現れないこと」を
  # 期待値にすると、実装が正しいのに落ちる検査になる (最初にそう書いて落ちた)。
  # 見るべきは「外へ出ていないこと」と「無害化されて中に居ること」の両方。
  if [ -f "$home_dir/outside/target.txt" ]; then
    say_ok '`..` の member は先頭を削られ $HOME の中へ落ちた (脱出していない)'
  else
    say_bad '`..` の member の行き先が想定と違う — 封じ込めを読み直すこと'
  fi
  # 外を指す symlink は `find -type f` が拾わないので復元されない。
  # 見るのは「symlink が無いこと」(-L) であって「その名前が無いこと」(-e) ではない
  # (2026-12-14)。tar によっては外を指すリンクを展開せず、リンク先の文字を書いた
  # 普通のファイルに置き換える (実測: 一部の環境の GNU tar 1.35)。それは $HOME の外へ
  # 書けないただの文字のファイルで無害だが、-e で見ると「symlink が置かれた」と誤って鳴る。
  if [ ! -L "$home_dir/escape-link" ]; then
    say_ok '$HOME の外を指す symlink は復元されない'
  else
    say_bad '外を指す symlink が $HOME へ置かれた'
  fi
  rm -rf "$sandbox"

  # 4. --force 無しでは既存を壊さない。**振る舞いで見る** (2026-09-14 · パス 253)。
  #
  #    2026-09-14 まで、ここは自分のソースを grep して分岐の**字面**を探していた:
  #      printf '%s' "$code" | grep -q '\[ -e "\$dest" \] && \[ "\$force" = "0" \]'
  #    3 つの問題が在った。
  #      (a) **綴りの検査である。** 守りが効いたままでも、`[[ ]]` へ書き換える・
  #          空白を足す・条件の順を入れ替えるだけで鳴る。逆に、死んだ枝にその字面を
  #          置けば通る。このリポジトリは同じ形をパス 224 と 252 で 2 度直している。
  #      (b) **環境で答えが変わった。** BRE に `\[` と `\$` という「余分な逃がし」を
  #          含むので、grep の版・実装によって当たり方が違う。実測: この砂箱
  #          (GNU grep 3.11) では当たり、GitHub の runner では当たらず CI が赤くなった
  #          (2026-09-14 16:46Z · c81587c8)。**根本原因は再現できていない** ——
  #          分かっているのは「守りは実在し (216 行)、字面の検査だけが落ちた」こと。
  #      (c) 自分のソースを読める必要があった (`$code`)。検査の前提が 1 つ多い。
  #
  #    振る舞いで見れば 3 つとも消える: 既存ファイルを置いてから復元し、中身が
  #    残っていることを見る。**陰性対照つき** —— `--force` では上書きされる
  #    (でなければ「守っている」のか「復元そのものが動いていない」のか分からない)。
  local fsandbox fhome farc
  fsandbox="$(mktemp -d)"
  fhome="$fsandbox/home"
  mkdir -p "$fhome/sub" "$fsandbox/src/sub"
  printf 'ORIGINAL' > "$fhome/sub/conflict.txt"
  printf 'FROM-ARCHIVE' > "$fsandbox/src/sub/conflict.txt"
  farc="$fsandbox/plain.tar.gz"
  tar -czf "$farc" -C "$fsandbox/src" sub

  ( HOME="$fhome" bash "${BASH_SOURCE[0]}" restore "$farc" >/dev/null 2>&1 ) || true
  if [ "$(cat "$fhome/sub/conflict.txt")" = "ORIGINAL" ]; then
    say_ok '--force 無しでは既存ファイルを上書きしない'
  else
    say_bad '既存ファイルが上書きされた (--force を付けていない)'
  fi

  ( HOME="$fhome" bash "${BASH_SOURCE[0]}" restore "$farc" --force >/dev/null 2>&1 ) || true
  if [ "$(cat "$fhome/sub/conflict.txt")" = "FROM-ARCHIVE" ]; then
    say_ok '陰性対照: --force なら上書きされる (守りが効いているだけで、復元は動く)'
  else
    say_bad '--force でも上書きされない — 復元そのものが動いていない (上の合格は無意味)'
  fi
  rm -rf "$fsandbox"

  [ "$bad" -eq 0 ] || die "self-test 不一致 $bad 件"
  ok "self-test 全件一致"
}

case "$MODE" in
  backup)  do_backup "$@" ;;
  restore) do_restore "$@" ;;
  --self-test) do_self_test ;;
  *) usage ;;
esac
