import { navigateTo, takeNavigationIntent } from '../navigate';
import { SETTINGS_PANEL_SELECTOR, isSettingsPanelKey, type SettingsPanelKey } from '../data/securityFixTargets';
import { SETTINGS_VIEWS, type SettingsViewKey } from '../data/screenViews';
import { useCallback, useEffect, useState } from 'react';
import { ThemeSection } from '../components/ThemeSection';
import { DESIGN_CHOICES, THEME_CHOICES } from '../theme';
import { Section, StatusBar } from '../components/StatusBar';
import { SERVICES, CATEGORY_LABEL, type ServiceCategory } from '../services';
import { summarizeConnections } from '../data/connectionStatus';
import { BackupPanel } from '../components/BackupPanel';
import { RecordShapeAuditPanel } from '../components/RecordShapeAuditPanel';
import { CloudContinuityPanel } from '../components/CloudContinuityPanel';
import { CloudSyncPanel } from '../components/CloudSyncPanel';
import { EncryptedCopyPanel } from '../components/EncryptedCopyPanel';
import { RecordEncryptionPanel } from '../components/RecordEncryptionPanel';
import { ParametersPanel } from '../components/ParametersPanel';
import { PARAMETERS } from '../../shared/parameters';
import { usePlan } from '../plan/usePlan';
import { getPlan } from '../../shared/plan';
import { issueInviteCode } from '../plan/internalLicense';
import { getVault, MAX_TOKEN_CHARS, MIN_PASSWORD_LENGTH, meetsPasswordPolicy } from '../security/vault';
import { CeilingNotice } from '../components/CeilingNotice';
import { charsOverCeiling, refusedCeilingNote } from '../../shared/inputCeiling';
import { checkTokenInput } from '../../shared/tokenInput';
import { describeEraseReport, eraseScopeSummary } from '../security/eraseAll';
import { describeDesktopEraseReport, desktopEraseScopeSummary } from '../../shared/eraseReport';
import { isBrowserBuild } from '../runtimeMode';
import { useBuildKind } from '../hooks/useBuildKind';
import { pasteOAuthUnreadNote, credentialSlotUnreadNote, proxyUnusedNote } from '../../shared/buildDestinations';
import { announceLockToOtherTabs, lockEverywhere } from '../security/lockWorkspace';
import { credentialUseOf, unusedStoredCredentials } from '../../shared/credentialUse';
import { EVICTION_RECOVERY, isEvictableStorage } from '../../shared/storageDurability';
import { describeStateStores } from '../../shared/atRestInventory';
import type { ServiceId } from '../../shared/serviceId';
import { inspectStoredProxyConfig, setProxyConfig, PROXY_UNVERIFIED_MESSAGE, type ProxyConfig, type ProxyMacProblem } from '../network/proxy';
import { StepUpPassword } from '../components/StepUpPassword';
import { STEP_UP_CANCELLED, proxyChangeNeedsStepUp, stepUpReason } from '../security/egressStepUp';
import { deviceStoreFailureMessage, reportDeviceStoreFailure } from '../data/deviceStoreFailure';
import {
  MAX_PROXY_SECRET_CHARS,
  MAX_PROXY_URL_CHARS,
  describeProxyEndpointFailure,
  type ProxyEndpointFailure,
} from '../../shared/proxyEndpoint';
import {
  isFsaSupported,
  pickFolder,
  loadFolderHandle,
  clearFolderHandle,
  ensurePermission,
} from '../fs/fsa';
import { describeUpdate, type UpdateVerdict } from '../../shared/updateCheck';
import {
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  generatePkce,
  GOOGLE_SCOPES,
  parseGoogleCallback,
  type PkceSecrets,
} from '../oauth/pkce';
import { describeCryptoFailure } from '../security/webCrypto';
import {
  CALLBACK_PASTE_HINT,
  CALLBACK_PASTE_PLACEHOLDER,
  describeCallbackPasteFailure,
  LOOPBACK_REDIRECT_URI,
  OAUTH_FIELD_CHARS,
  OAUTH_FIELD_LABEL,
  oauthFieldTooLong,
  redirectBlockedReason,
} from '../oauth/callbackPaste';
import { clearPkceSession, readPkceSession, savePkceSession } from '../oauth/pkceSession';
import { isSubmitEnter } from '../keyIntent';
import { externalTextOnOneLine } from '../data/assistantMarkdown';

/**
 * Settings — 22 番目のサービス。
 *
 * AI 経営アドバイザー (Anthropic) や外部 SaaS 連携で使う API キー / PAT を
 * Vault に保管するためのフォーム。マスターパスワードの変更、Vault の手動
 * ロックも提供。
 */

interface CredentialSlot {
  /** Vault に保存する serviceId。サイドバーのサービス id と必ずしも一致しない。 */
  vaultKey: string;
  emoji: string;
  label: string;
  description: string;
  placeholder: string;
  /** リファレンス URL (任意)。クリックで新規タブに飛ぶ。 */
  helpUrl?: string;
  /**
   * **デスクトップ版でこの鍵が効く画面の `SERVICES` ラベル** (パス 455)。
   *
   * この行は保管庫 (= ブラウザ版だけが読む) へ書くので、デスクトップ版では
   * 1 枚も保存できない (保管庫が施錠されたままで解錠の操作子が無い)。
   * 断りが利用者を送る先がここで、**省くと「どこで設定するか」を言えない**。
   *
   * 省略してよいのは `anthropic` だけ —— `ServiceId` ではなく、
   * デスクトップ版の AI 鍵は使うサービスごとのスロットに分かれるので
   * 1 枚の画面では名乗れない (`credentialSlotUnreadNote` がその枝を持つ)。
   */
  desktopScreen?: string;
}

const SLOTS: readonly CredentialSlot[] = [
  {
    vaultKey: 'anthropic',
    emoji: '🤖',
    label: 'Anthropic API キー',
    description: 'AI 経営アドバイザー / Skills / Emotions で使用。console.anthropic.com で発行 (sk-ant- で始まる)。',
    placeholder: 'sk-ant-...',
    helpUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    vaultKey: 'github',
    emoji: '🐙',
    label: 'GitHub Personal Access Token',
    description: 'GitHub サービスで使用。github.com/settings/tokens で発行 (ghp_ で始まる)。',
    placeholder: 'ghp_...',
    helpUrl: 'https://github.com/settings/tokens',
    desktopScreen: 'ギットハブ',
  },
  {
    vaultKey: 'notion',
    emoji: '📝',
    label: 'Notion インテグレーショントークン',
    description: 'Notion サービスで使用。notion.so/profile/integrations で発行 (secret_ で始まる)。',
    placeholder: 'secret_...',
    helpUrl: 'https://www.notion.so/profile/integrations',
    desktopScreen: 'ノーション',
  },
  {
    vaultKey: 'slack',
    emoji: '💬',
    label: 'Slack User Token',
    description: 'Slack サービスで使用。api.slack.com/apps で発行 (xoxp- で始まる)。',
    placeholder: 'xoxp-...',
    helpUrl: 'https://api.slack.com/apps',
    desktopScreen: 'スラック',
  },
  {
    vaultKey: 'wordpress',
    emoji: '🌐',
    label: 'WordPress.com Bearer',
    description: 'WordPress.com サービスで使用。',
    placeholder: 'Bearer token',
    desktopScreen: 'ワードプレス',
  },
  {
    vaultKey: 'atlassian',
    emoji: '🟦',
    label: 'Atlassian (Jira) トークン',
    description:
      'Atlassian (Jira) 課題作成で使用。JSON 形式で保存: {"email":"you@example.com","token":"<APIトークン>","site":"https://your-team.atlassian.net"}。id.atlassian.com で API トークンを発行。',
    placeholder: '{"email":"...","token":"...","site":"https://...atlassian.net"}',
    helpUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    desktopScreen: 'アトラシアン',
  },
  {
    vaultKey: 'canva',
    emoji: '🎨',
    label: 'Canva Connect トークン',
    description: 'Canva フォルダ作成で使用。Canva Developers で Connect API のアクセストークンを発行。',
    placeholder: 'Bearer token',
    helpUrl: 'https://www.canva.com/developers/',
    desktopScreen: 'キャンバ',
  },
  {
    vaultKey: 'cloudflare',
    emoji: '☁️',
    label: 'Cloudflare API トークン',
    description: 'Cloudflare DNS / キャッシュ操作で使用。dash.cloudflare.com の My Profile → API Tokens で Zone 編集権限のトークンを発行。',
    placeholder: 'Cloudflare API token',
    helpUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    desktopScreen: 'クラウドフレア',
  },
  {
    vaultKey: 'security',
    emoji: '🛡️',
    label: 'セキュリティ (HIBP / VirusTotal)',
    description:
      'メール漏洩チェック (HIBP) と URL スキャン (VirusTotal) で使用。JSON 形式で保存: {"hibp":"<HIBPキー>","vt":"<VirusTotalキー>"}。どちらか一方だけでも可。',
    placeholder: '{"hibp":"...","vt":"..."}',
    helpUrl: 'https://haveibeenpwned.com/API/Key',
    desktopScreen: 'セキュリティ',
  },
];

/** 保管庫スロット 1 行。**jsdom の検査から直接 mount するため export している。** */
export function CredentialRow({ slot, onChange }: { slot: CredentialSlot; onChange: () => void }) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** 一覧が読めなかった理由。**「未設定」と混ぜない** (パス 159)。 */
  const [unreadable, setUnreadable] = useState<string | null>(null);
  /*
   * **この実行形態でこの欄が働くか** (2026-09-25 · パス 455)。
   *
   * 保管庫を読む出荷コードは `web-shim.ts` だけで、その shim は
   * ブラウザ版にしか据え付かない。さらにデスクトップ版の保管庫は
   * **施錠されたままで解錠する操作子が無い** (`unlock()` を呼ぶのは
   * `LockScreen` だけ・その画面は `browserMode` の下にしか描かれない) ので、
   * `setToken` の入口 `requireKey()` が必ず投げる。実測すると利用者は
   * 本物の API キーを貼ってから「Vault がロックされています」を受け取り、
   * その状態を動かす手がどこにも無い (パス 388 の家系)。
   *
   * **分からないあいだ (`null`) は断らない。** 既定を `'desktop'` へ倒すと
   * 橋の `getVersion` が一瞬遅れただけで、ブラウザ版の**唯一の**
   * 資格情報入力欄が死ぬ —— 間違って断るほうが、1 フレーム遅れて断るより
   * 害が大きい (同じ判断が `useBuildKind` の docblock に在る)。
   */
  const buildKind = useBuildKind();
  const unread = buildKind === null ? null : credentialSlotUnreadNote(buildKind, slot.desktopScreen);
  /*
   * **貼ったトークンを黙って切らない** (2026-09-13 · パス 196)。
   *
   * この欄は `maxLength={MAX_TOKEN_CHARS}` を持っていた。実機 chromium で測ると
   * `maxlength` は (a) **コード単位で**数え、(b) 超えた**貼り付けを黙って切り**、
   * (c) プログラムで入れた値は素通りさせる (`validity.tooLong === false`) ——
   * つまり関門ではなく、ただの無言の切り落としである。トークンは人が別の画面から
   * 貼る値なので、末尾が落ちれば**壊れた資格情報が保存され**、失敗はあとで
   * 「認証できません」として出る —— 原因を指していない断りになる。
   * `setToken` 側の断り (`countChars(token) > MAX_TOKEN_CHARS`) はここが先に切る
   * 限り**永久に届かない**ので、切るのをやめて断りを見せる (パス 172 と同じ向き)。
   */
  const valueOver = charsOverCeiling(value, MAX_TOKEN_CHARS);

  /*
   * **「読めなかった」を「未設定」に畳まない。**
   *
   * 2026-09-12 (パス 159) まで、ここは `catch { setConfigured(false) }` だった ——
   * 保管庫が施錠中・IndexedDB が容量超過・プライベートウィンドウで拒まれた端末では
   * **16 枚の札すべてが「未設定」**になり、設定した本人に「設定する」と勧めていた。
   * パス 86 / 87 が `ProxySection` / `FsaSection` / 使われていない資格情報の節で
   * 直したのと同じ形で、**同じファイルの中に規準が 3 つ在った**
   * (どれも「確認できません」+ 理由を出す)。この 1 枚だけが残っていた。
   */
  async function refresh() {
    try {
      const list = await getVault().listConfigured();
      setConfigured(list.includes(slot.vaultKey));
      setUnreadable(null);
    } catch (e) {
      setConfigured(null);
      setUnreadable(deviceStoreFailureMessage('settings', 'read', e));
      // 経路にも写す (上端の帯は最後の 1 件だけを出すので、16 枚でも 1 本になる)。
      reportDeviceStoreFailure('settings', 'read', `credential:${slot.vaultKey}`, e);
    }
  }
  useEffect(() => {
    refresh();
  }, []);

  async function save() {
    setErr(null);
    // **床。** 下の描画がこの実行形態では「設定する」を出さないので今日ここへ
    // 届く道は無いが、欄を別の入口から開けるようにした日に書き込みが復活する。
    // 断りは保管庫の内部の文言 (`Vault がロックされています`) ではなく、
    // **働く道を名指しする文**にする。
    if (unread !== null) {
      setErr(unread);
      return;
    }
    /*
     * **同じ規則を通す。**
     *
     * `shared/tokenInput.ts` の冒頭は「この規則を main と renderer で同じに
     * するために在る」と書いてある。ところが実際に通していたのは
     * `main.ts` の `secrets:set` と `web-shim.ts` の `setToken` の 2 か所だけで、
     * **この経路 (保管庫を直接叩く資格情報スロット 9 枚) は弱い写し**
     * —— `value.length === 0` だけ —— を持っていた (2026-09-14 実測)。
     * ブラウザ版でこの 9 つを入力する口はここしかない。
     *
     * 何が起きるか: 制御文字の混ざった値は
     * `Authorization: Bearer …` / `hibp-api-key: …` に載る。`new Headers()` が
     * 「is an invalid header value」で投げ、**その文面に値が入って**画面の
     * 赤いバッジへ出る (`shared/__tests__/headerValueLeak.test.ts` が実測。
     * 伏字の側もこの形に当たるよう直したが、**そちらは結果の遮断**であって
     * 原因はここ)。同じ値を `serviceHub.setToken` に渡せば
     * 「改行や制御文字が含まれています」と理由つきで断られる ——
     * **隣の口が断る物を、この口が受け取っていた。**
     *
     * 通り抜けるのは改行ではなく **NUL や垂直タブ**である —— HTML の値の消毒が
     * `<input>` の値から CR / LF だけを要素の側で落とすため
     * (`__tests__/settingsCredentialSave.test.ts` の「前提」が実物で測っている)。
     *
     * 長さの天井はここでは見ない。`CeilingNotice` + `valueOver` が保管庫の
     * `MAX_TOKEN_CHARS` (8,192 —— `checkTokenInput` の 65,536 より厳しい) で
     * 既に「保存」を無効にしている (パス 167 / 196)。
     */
    const checked = checkTokenInput(value);
    if (!checked.ok) {
      setErr(checked.message);
      return;
    }
    setBusy(true);
    try {
      await getVault().setToken(slot.vaultKey, checked.value);
      setValue('');
      setEditing(false);
      await refresh();
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    if (!confirm(`${slot.label} を削除しますか?`)) return;
    setBusy(true);
    setErr(null);
    try {
      // **削除の失敗を黙らない。** 保管庫は施錠中なら投げ (`vault.clearToken`)、
      // IndexedDB も容量やプライベートモードで失敗しうる。捨てると
      // 「消したつもりの資格情報が残っている」状態になる (main の
      // `secrets:clear` は同じ理由で `{ ok: false }` を返している)。
      await getVault().clearToken(slot.vaultKey);
      await refresh();
      onChange();
    } catch (e) {
      setErr(`削除できませんでした: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      style={{
        background: 'var(--bg-elev)',
        border: '1px solid var(--border)',
        borderRadius: 8,
        padding: 14,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ fontSize: 28 }}>{slot.emoji}</div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>{slot.label}</div>
            {configured === true && (
              <span style={{ fontSize: 10, padding: '2px 6px', background: 'var(--success)', color: 'var(--on-status)', borderRadius: 4 }}>
                設定済み
              </span>
            )}
            {configured === false && (
              <span style={{ fontSize: 10, padding: '2px 6px', background: 'var(--bg)', color: 'var(--text-mute)', border: '1px solid var(--border)', borderRadius: 4 }}>
                未設定
              </span>
            )}
            {/* 語彙は同じファイルの `ProxySection` / `FsaSection` と揃える (パス 159)。 */}
            {unreadable !== null && (
              <span
                data-credential-unreadable={slot.vaultKey}
                style={{ fontSize: 10, padding: '2px 6px', background: 'var(--warning-bg)', color: '#000', borderRadius: 4 }}
              >
                確認できません
              </span>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.5 }}>
            {slot.description}
            {slot.helpUrl && (
              <>
                {' '}
                <a
                  href="#"
                  onClick={(e) => {
                    e.preventDefault();
                    window.serviceHub.openExternal(slot.helpUrl!);
                  }}
                  style={{ color: 'var(--accent-strong)' }}
                >
                  発行ページを開く →
                </a>
              </>
            )}
          </div>
        </div>
      </div>

      {editing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="password"
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (isSubmitEnter(e) && !busy && valueOver === 0) save();
              }}
              placeholder={slot.placeholder}
              autoFocus
              style={{
                flex: 1,
                padding: '6px 10px',
                background: 'var(--bg)',
                border: '1px solid var(--control-border)',
                borderRadius: 10,
                color: 'var(--text)',
                fontSize: 12,
                fontFamily: 'monospace',
              }}
            />
            <button type="button" onClick={save} disabled={busy || valueOver > 0} style={btn('accent', busy || valueOver > 0)}>
              {busy ? '保存中…' : '保存'}
            </button>
            <button type="button" onClick={() => { setEditing(false); setValue(''); setErr(null); }} style={btn()}>
              キャンセル
            </button>
          </div>
          <CeilingNotice label="トークン" value={value} max={MAX_TOKEN_CHARS} />
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 6 }}>
          {/*
            **読めていないときに「設定する」を勧めない** (パス 159)。
            既に入っているかどうかが分からない状態で新しい値を書くと、
            見えていない資格情報を黙って上書きしうる。しかも読みを断った
            保管庫は書きも断るので、押しても同じ所で失敗する
            (パス 155 の Google カードで「サインインは止めない」と決めたのとは
             別の状況 —— あちらはトークンの保管層が別で、書けば本当に通った)。
          */}
          {unreadable !== null ? (
            <button type="button" onClick={() => void refresh()} style={btn('accent')}>
              やり直す
            </button>
          ) : (
            <>
              {/*
                **働かない実行形態では、秘密を貼らせない** (パス 455)。
                ここで「設定する」を出すと、利用者は本物の API キーを
                貼り付けた**後で**断られる。断りは押す前に言う
                (パス 453 で削除の確認について下したのと同じ判断)。
              */}
              {unread === null && (
                <button type="button" onClick={() => setEditing(true)} style={btn(configured ? undefined : 'accent')}>
                  {configured ? '変更' : '設定する'}
                </button>
              )}
              {/*
                **「削除」は実行形態で隠さない** (法則 `escape-hatch-stays-open`)。
                デスクトップ版で保管庫に値が入る道は今日 1 つも無い (書けないので)
                が、隠す条件を実行形態にすると、書ける道が 1 つ生えた日に
                **消す口だけが消える** —— パス 453 / 454 で閉じた当の形である。
                条件は今までどおり「値が在るか」だけにする。
              */}
              {configured && (
                <button type="button" onClick={clear} disabled={busy} style={{ ...btn(), color: 'var(--danger)' }}>
                  削除
                </button>
              )}
            </>
          )}
        </div>
      )}

      {unread !== null && (
        <div
          role="alert"
          data-credential-unread={slot.vaultKey}
          style={{ fontSize: 11, color: 'var(--warning)', lineHeight: 1.6 }}
        >
          ⚠ {unread}
        </div>
      )}
      {unreadable !== null && (
        <div
          role="alert"
          data-credential-unreadable-reason={slot.vaultKey}
          style={{ fontSize: 11, color: 'var(--warning)', lineHeight: 1.6 }}
        >
          ⚠ {unreadable}
        </div>
      )}
      {err && (
        <div data-credential-error={slot.vaultKey} role="alert" style={{ fontSize: 11, color: 'var(--danger)' }}>
          {err}
        </div>
      )}
    </div>
  );
}

/** Sentinel value the user must type into the second confirmation step of
 *  the "wipe all data" flow. Kept top-level so it's easy to localize and
 *  unit-testable (and so Stryker can't mutate the literal in two unrelated
 *  spots out of sync). */
const WIPE_CONFIRM_PHRASE = 'DELETE';

/**
 * 検査のために公開している (`ProxySection` / `FsaSection` / `CredentialRow` /
 * `UnusedCredentialSection` と同じ理由 —— 画面全体を組まずに、この札の振る舞いを
 * 実物で描いて確かめる)。
 */
export function VaultControls() {
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Two-step ハードリセット confirmation. `wipeStage` advances
  //   'idle'     → user has not clicked the button yet
  //   'confirm1' → first dialog ("really?") accepted, now showing typed-confirmation
  //   'wiping'   → wipeAndReset in flight; UI locked
  const [wipeStage, setWipeStage] = useState<'idle' | 'confirm1' | 'wiping' | 'restarting'>('idle');
  const [wipeConfirmText, setWipeConfirmText] = useState('');
  const [wipeErr, setWipeErr] = useState<string | null>(null);
  // デスクトップ版には保管庫が無い (トークンは main の secrets.json) —— パスワード変更と施錠は出さず、
  // 「すべてのデータを削除」は main がファイルごと消して再起動する (パス 137)。判定は App と同じ 1 つ。
  const [desktop, setDesktop] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void isBrowserBuild().then((web) => {
      if (alive) setDesktop(!web);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function changePassword() {
    setErr(null);
    setMsg(null);
    if (newPw !== confirm) {
      setErr('新しいパスワードが一致しません');
      return;
    }
    // **強制しているのは `vault.ts` の `MIN_PASSWORD_LENGTH` (12)。**
    // ここは長らく `< 8` で「8 文字以上にしてください」と出しており、
    // 10 文字を入れると「8 文字以上」と言われた後に vault が「12 文字以上」で
    // 弾く、という二段の食い違いになっていた (2026-08-23)。
    // 数字を 2 か所に持たない —— 実物の定数から出す。
    // 式ごと関門を読む (パス 252) —— `newPw.length` はコード単位を数えていた。
    if (!meetsPasswordPolicy(newPw)) {
      setErr(`新しいパスワードは ${MIN_PASSWORD_LENGTH} 文字以上にしてください`);
      return;
    }
    setBusy(true);
    try {
      /*
       * 保管庫へ委ねる。**画面が保管庫の内部を組み立てない。**
       *
       * 以前ここには「全トークンを平文で読む → `indexedDB.deleteDatabase` で
       * 保管庫ごと消す → `initialize()` → ループで書き戻す」が書かれていた。
       * 2026-08-24 に実測して 2 つの結果が確認できた:
       *
       *  1. **消してから書き戻すまでが失窓** —— その間、資格情報の唯一の複製は
       *     メモリ上の平文だけ。中断 (書き込み失敗・自動施錠・タブを閉じる・
       *     再読込) で、まだ書き戻していない分は永久に失われる
       *  2. **`initialize()` は新しい 24 語を生成して返す**のに、その戻り値を
       *     捨てていた → 利用者が控えたフレーズは通らなくなり、通るフレーズは
       *     どこにも存在しない = リカバリー枝が永久に使えなくなる
       *
       * トークンはマスター鍵で暗号化されており、パスワードはそのマスター鍵を
       * 包んでいるだけなので、**包み直すだけでよい**。`vault.changePassword` が
       * meta と master-wrap を 1 トランザクションで差し替える。
       * トークンもリカバリー枝も触らないので、控えた 24 語は生き続ける。
       */
      await getVault().changePassword(oldPw, newPw);
      setOldPw('');
      setNewPw('');
      setConfirm('');
      setMsg('パスワードを変更しました');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  /*
   * 施錠は `lockEverywhere` の仕事 —— **鍵を落とす行をここに書かない**。
   *
   * 直す前はこの中で `getVault().lock()` と `onLocked()` を並べており、
   * `onLocked` は設定ページの局所状態を立てるだけだった。つまり
   * **ロック画面は出ず**、他のページへ移れば見た目は解錠のまま。文面は
   * 「席を離れる前に押すと…即座に遮断します」なのに、他のタブは生きた鍵を
   * 持ったまま残った (2026-09-06 実測)。今は鍵を落とすのも画面を施錠表示に
   * するのも他のタブへ伝えるのも `lockEverywhere` の中で 1 つ。
   *
   * 出す言葉は**保管庫に聞いてから**決める。押した事実ではなく
   * 「施錠する鍵が有ったか」を報せる —— この行が施錠の代わりを務められない
   * ようにするため。ブラウザ版では直後にロック画面へ差し替わるので、
   * この文言が見えるのは保管庫を使わない版だけ。
   */
  function lockNow() {
    const hadKey = getVault().isUnlocked();
    lockEverywhere();
    setMsg(hadKey ? '施錠しました' : '保管庫は使用中ではありません (落とす鍵がありません)');
  }

  /*
   * **消えた時だけ再読込する。**
   *
   * 直す前は `await wipeAndReset()` の後で無条件に `location.reload()` して
   * いたが、`wipeAndReset` は `onblocked` (他のタブが保管庫を掴んでいる) でも
   * 解決する。つまり**データが残ったまま**「復旧不可な形で消去されます」と
   * 同じ画面になり、戻るのは最初のセットアップ画面ではなく**ロック解除の
   * 画面**で、理由はどこにも出なかった (2026-09-07 実測)。
   *
   * 先に他のタブへ施錠を配るのは 2 つの理由から:
   *   1. 他のタブが**書き込み中でなくなる**ので `onblocked` を踏みにくい。
   *   2. 消した後に新しい保管庫を作ると、生きた鍵を持ったままの他のタブは
   *      **新しい保管庫が読めない暗号文**を書ける。鍵を落とさせておく。
   *
   * **配るだけで、このタブは施錠しない** (`lockEverywhere` ではない) ——
   * 施錠すると `App` が即座にロック画面へ差し替え、**この画面が unmount して
   * 結果を報せられない**。消せなかった時の文言が、まさにそれが要る場面で
   * 誰にも届かなくなる。このタブの鍵は `wipeAndReset` が成功時に落とす。
   */
  async function wipeEverything() {
    setWipeErr(null);
    setWipeStage('wiping');
    try {
      announceLockToOtherTabs();
      // パス 136: 保管庫だけでなく、台帳 (lint:storage) の全行を消す。全部消えた時だけ再読込 (パス 20 の規則を全媒体へ)。
      // パス 137: 橋は両ビルドで 1 つ —— ブラウザ版は媒体ごと、デスクトップ版は main がファイルごと消して再起動する。
      const report = await window.serviceHub.eraseAll();
      const problem = report.kind === 'desktop' ? describeDesktopEraseReport(report) : describeEraseReport(report);
      if (problem !== null) {
        setWipeErr(problem);
        setWipeStage('confirm1');
        return;
      }
      if (report.kind === 'desktop') {
        setWipeStage('restarting'); // main が再起動する。ここで reload すると消した後の画面を一瞬描く
        return;
      }
      // Reload to bring up the first-run LockScreen flow from a clean slate.
      window.location.reload();
    } catch (e) {
      setWipeErr(e instanceof Error ? e.message : String(e));
      setWipeStage('confirm1');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {desktop !== true && (
        <>
      <div style={{ background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 8, padding: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>マスターパスワード変更</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            type="password"
            autoComplete="current-password"
            value={oldPw}
            onChange={(e) => setOldPw(e.target.value)}
            placeholder="現在のパスワード"
            style={pwInput}
          />
          <input
            type="password"
            autoComplete="new-password"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            placeholder={`新しいパスワード (${MIN_PASSWORD_LENGTH} 文字以上)`}
            style={pwInput}
          />
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="新しいパスワード (確認)"
            style={pwInput}
          />
          <button type="button" onClick={changePassword} disabled={busy} style={btn('accent', busy)}>
            {busy ? '変更中…' : 'パスワードを変更'}
          </button>
          {msg && <div style={{ fontSize: 11, color: 'var(--success)' }}>{msg}</div>}
          {err && <div style={{ fontSize: 11, color: 'var(--danger)' }}>{err}</div>}
        </div>
      </div>

      <div style={{ background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 8, padding: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>Vault を今すぐロック</div>
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 10 }}>
          席を離れる前に押すと、保管している API キーへのアクセスを即座に遮断します。
          同じ保管庫を開いている<strong>他のタブも施錠します</strong>。
          再度使うにはマスターパスワード入力が必要です。
        </div>
        <button type="button" onClick={lockNow} style={btn()}>
          🔒 ロックする
        </button>
      </div>
        </>
      )}

      <div
        style={{
          background: 'var(--bg-elev)',
          border: '1px solid var(--danger)',
          borderRadius: 8,
          padding: 14,
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6, color: 'var(--danger)' }}>
          ⚠ すべてのデータを削除 (ハードリセット)
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 10, lineHeight: 1.5 }}>
          マスターパスワードもリカバリーキーも紛失した場合の最終手段、または端末を手放す・共用の PC で使い終えるときの消去です。
          {desktop === true ? desktopEraseScopeSummary() : eraseScopeSummary()} どれも <strong>復旧不可</strong> です。
          {desktop === true
            ? '実行後はアプリが再起動し、最初の状態に戻ります。'
            : '実行後はページが再読込みされ、最初のセットアップ画面に戻ります。'}
        </div>
        {wipeStage === 'idle' && (
          <button
            type="button"
            onClick={() => {
              setWipeErr(null);
              setWipeConfirmText('');
              setWipeStage('confirm1');
            }}
            style={{
              ...btn(),
              color: 'var(--danger)',
              border: '1px solid var(--danger)',
            }}
          >
            すべてのデータを削除…
          </button>
        )}
        {wipeStage === 'confirm1' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div
              style={{
                padding: '10px 12px',
                background: 'rgba(239, 68, 68, 0.10)',
                border: '1px solid var(--danger)',
                borderRadius: 6,
                fontSize: 11,
                color: 'var(--danger)',
                lineHeight: 1.5,
              }}
            >
              <strong>本当に削除しますか?</strong>
              <br />
              {desktop === true
                ? 'すべての保存済みトークン・状態ファイル (気分の記録・人材育成・チームレーダー・ウォッチリスト)・業務レコード・ライブラリの書類・設定と記録が無効になります。'
                : 'すべての保存済みトークン・現在の 24 単語リカバリーキー・業務レコード・ライブラリの書類・設定と記録が無効になります。'}
              この操作は取り消せません。
              <br />
              続行するには、下の欄に <code style={{ background: 'var(--bg)', padding: '1px 4px', borderRadius: 3 }}>{WIPE_CONFIRM_PHRASE}</code> と入力してください。
            </div>
            <input
              type="text"
              value={wipeConfirmText}
              onChange={(e) => setWipeConfirmText(e.target.value)}
              placeholder={WIPE_CONFIRM_PHRASE}
              autoFocus
              style={{ ...pwInput, fontFamily: 'monospace' }}
            />
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                onClick={wipeEverything}
                disabled={wipeConfirmText !== WIPE_CONFIRM_PHRASE}
                style={{
                  ...btn(),
                  background: wipeConfirmText === WIPE_CONFIRM_PHRASE ? 'var(--danger)' : 'var(--bg)',
                  // 押せない間は地 (--bg) の上に赤い字 —— 塗りの上の字 (--on-status) を地に置くと見えなくなる。
                  color: wipeConfirmText === WIPE_CONFIRM_PHRASE ? 'var(--on-status)' : 'var(--danger)',
                  border: '1px solid var(--danger)',
                  opacity: wipeConfirmText === WIPE_CONFIRM_PHRASE ? 1 : 0.5,
                  cursor: wipeConfirmText === WIPE_CONFIRM_PHRASE ? 'pointer' : 'not-allowed',
                }}
              >
                確定して削除
              </button>
              <button
                type="button"
                onClick={() => {
                  setWipeStage('idle');
                  setWipeConfirmText('');
                  setWipeErr(null);
                }}
                style={btn()}
              >
                キャンセル
              </button>
            </div>
            {wipeErr && <div style={{ fontSize: 11, color: 'var(--danger)' }}>{wipeErr}</div>}
          </div>
        )}
        {wipeStage === 'wiping' && (
          <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
            {desktop === true ? '削除中…' : '削除中… ページを再読み込みします'}
          </div>
        )}
        {wipeStage === 'restarting' && (
          <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>削除しました。アプリを再起動します…</div>
        )}
      </div>
    </div>
  );
}

/**
 * 社内ライセンス (招待コードで全機能無償) のパネル。
 *
 * **検査のために公開している** (パス 158)。2026-09-12 の計測でこの節は行カバレッジ 0%
 * で、`revokeInvite` を呼ぶ「解除」ボタンを出していた —— そのボタンは
 * `usePlan.test.ts` が**「押しても internalUnlocked=true のまま」と既に固定していた**
 * 操作である (自社商品ビルドでは `SELF_PRODUCT_ALL_ACCESS` が開放を続ける)。
 * 論理は分かっていて、画面だけが知らなかった。
 */
export function LicenseSection() {
  const { plan, internalUnlocked, licenseSource, redeemInvite, revokeInvite } = usePlan();
  const [code, setCode] = useState('');
  const [holder, setHolder] = useState('');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  // オーナーが配布できる汎用招待コード (合言葉から導出・固定)。
  const ownerCode = issueInviteCode('');

  function redeem() {
    const ok = redeemInvite(code.trim(), holder.trim());
    setMsg(ok
      ? { text: '✅ 全機能を有効化しました（社内ライセンス・無償）。', ok: true }
      : { text: '⚠ 招待コードが正しくありません。', ok: false });
    if (ok) setCode('');
  }

  const inputStyle: React.CSSProperties = {
    background: 'var(--bg)', border: '1px solid var(--control-border)', borderRadius: 10,
    color: 'var(--text)', padding: '8px 10px', fontSize: 13, width: 220,
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* **開いている理由で文面を変える** (パス 158)。「入力すると使えます」は
            `build` では嘘になる —— このビルドは入力を求めずに開いている。 */}
      <p style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: 0 }}>
        {licenseSource === 'build' ? (
          <>
            <strong>このビルドは招待コードを必要としません。</strong>
            自社商品として配布されているため、起動した時点で全機能が
            <strong>無償</strong>で開いています（{getPlan('internal').label}・
            {getPlan('internal').audience}）。
          </>
        ) : (
          <>
            自社商品のため、<strong>オーナー・自社社員・招待された方</strong>は招待コードを入力すると
            全機能を<strong>無償</strong>で利用できます（{getPlan('internal').label}・
            {getPlan('internal').audience}）。
          </>
        )}
      </p>

      {internalUnlocked ? (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: 'var(--success)' }}>
            ✅ 社内ライセンス有効 — 全機能が無償で利用できます（現在のプラン: {getPlan(plan).label}）。
          </span>
          {/*
            **効かない操作はボタンにしない** (パス 158)。`build` で開いている間は
            解除しても `hasInternalLicense()` がビルド定数で true を返すので、
            押しても何も起きない。代わりに「なぜ解除できないのか」を出す。
          */}
          {licenseSource === 'build' ? (
            <span data-license-cannot-revoke style={{ fontSize: 11, color: 'var(--text-mute)' }}>
              このビルドでは解除できません（ビルド設定で開放しているため、招待コードの保存を
              消しても Free には戻りません）。
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                const freed = revokeInvite();
                setMsg(
                  freed
                    ? { text: '社内ライセンスを解除しました（Free に戻りました）。', ok: true }
                    : { text: '⚠ 解除しましたが、このビルドでは全機能が開いたままです。', ok: false },
                );
              }}
            >
              解除
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            招待コード
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="SVCHUB-XXXXXXXX" style={inputStyle} />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            お名前 / メール（任意）
            <input value={holder} onChange={(e) => setHolder(e.target.value)} placeholder="例: 山田太郎" style={inputStyle} />
          </label>
          <button type="button" onClick={redeem} disabled={code.trim().length === 0}>有効化</button>
        </div>
      )}

      {msg && <div style={{ fontSize: 12, color: msg.ok ? 'var(--success)' : 'var(--danger)' }}>{msg.text}</div>}

      <details style={{ fontSize: 12, color: 'var(--text-mute)' }}>
        <summary style={{ cursor: 'pointer' }}>オーナー向け — 招待コードを発行・配布する</summary>
        <div style={{ marginTop: 8, lineHeight: 1.7 }}>
          下記の<strong>汎用招待コード</strong>を社員・招待者に共有してください。受け取った人は
          このページで入力するだけで全機能が無償で開放されます。
          {licenseSource === 'build' && (
            <>
              {' '}
              <strong>
                ただし現在のビルドは招待コード無しで全機能が開いているため、このコードを配っても
                受け取った人の見え方は変わりません
              </strong>
              （有償配布へ切り替えたときに効きます）。
            </>
          )}
          <div style={{ marginTop: 6, fontFamily: 'monospace', fontSize: 14, color: 'var(--text)', userSelect: 'all' }}>
            {ownerCode}
          </div>
          <div style={{ marginTop: 6 }}>
            ※ このコードを知っている範囲が配布範囲になります。社外に広く出さないでください。
          </div>
        </div>
      </details>
    </div>
  );
}

/** 接続状況ハブ — 全サービスの資格情報設定状況を一覧し、未接続はページへ誘導する。 */
/** 検査のために公開 (`ProxySection` / `FsaSection` / `CredentialRow` と同じ理由)。 */
export function ConnectionHub({ refreshKey }: { refreshKey: number }) {
  const [configured, setConfigured] = useState<ReadonlySet<string> | null>(null);

  useEffect(() => {
    let cancelled = false;
    /*
     * **橋を読む。保管庫を直に読まない** (2026-09-25 · パス 456)。
     *
     * 橋の `listConfigured` は実行形態ごとに振り分く —— ブラウザ版は shim が
     * 保管庫へ、デスクトップ版は main の保管ファイルへ。ここが `getVault()` を
     * 直に読んでいたので、**デスクトップ版では必ず空**だった (あの保管庫は
     * デスクトップ版で書けないため · パス 455)。
     *
     * 実測 (2026-09-25 · 直す前 · 橋が github / slack を「設定済み」と答える端末):
     * この節は **0 / 74 サービスが接続済み**・未接続 74 件と述べ、
     * 「✅ 接続済み」の節そのものが出なかった。**設定した本人に、1 件も
     * 設定していないと告げていた** —— しかも「クリックで開いて接続」と
     * 74 件ぜんぶをやり直しに誘う。
     *
     * 隣の `UnusedCredentialSection` は最初から橋を読んでいる (同じ画面で
     * 同じ問いに 2 通り答えていた)。
     */
    const hub = window.serviceHub;
    if (!hub) {
      // 橋が無いのは「1 件も設定していない」ではないが、この節に出せる面が
      // 無い (札は上端の報せが持つ)。空で描いて、読めた側の報せに任せる。
      setConfigured(new Set());
      return;
    }
    hub
      .listConfigured()
      .then((ids) => {
        if (!cancelled) setConfigured(new Set(ids));
      })
      .catch((err: unknown) => {
        // 読めなかっただけで「1 件も設定していない」と見せない —— 一覧の札は
        // 画面上端の報せが訂正する (`data/deviceStoreFailure.ts` の settings)。
        reportDeviceStoreFailure('settings', 'read', 'credentials', err);
        if (!cancelled) setConfigured(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const summary = summarizeConnections(
    SERVICES.map((s) => ({ id: s.id, label: s.label, category: s.category })),
    configured ?? new Set(),
  );

  const open = navigateTo;

  if (configured === null) {
    return <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>読み込み中…</div>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 13 }}>
        <strong>{summary.connectedCount}</strong> / {summary.total} サービスが接続済み
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {summary.byCategory.map((c) => (
          <span
            key={c.category}
            style={{
              fontSize: 12,
              border: '1px solid var(--border)',
              borderRadius: 999,
              padding: '2px 10px',
              color: 'var(--text-mute)',
            }}
          >
            {CATEGORY_LABEL[c.category as ServiceCategory] ?? c.category}: {c.connected}/{c.total}
          </span>
        ))}
      </div>

      {summary.connected.length > 0 ? (
        <div>
          <div style={{ fontSize: 12, color: 'var(--success)', marginBottom: 4 }}>✅ 接続済み</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {summary.connected.map((s) => (
              <button key={s.id} type="button" onClick={() => open(s.id)} style={{ fontSize: 12 }}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div>
        <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 4 }}>
          ⚪ 未接続 ({summary.notConnected.length}) — クリックで開いて接続
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
          {summary.notConnected.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => open(s.id)}
              style={{ fontSize: 12, opacity: 0.85 }}
              title={`${s.label} を開いて接続する`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', margin: 0, lineHeight: 1.6 }}>
        ※ Microsoft 365 / Google (Drive・Calendar・Gmail) は各ページの「かんたん接続」から、
        ローカルツール (税務試算・コネクター 等) は認証不要で利用できます。
      </p>
    </div>
  );
}


/**
 * 読み手のいないサービスに保存されている資格情報の掃除。
 *
 * 2026-08 監査で、通信もアクションもしない 8 サービス
 * (asana / discord / dropbox / line / linear / salesforce / sentry / stripe) が
 * トークン入力欄を出していた。入力欄は消したが、**それだけでは既に保存された
 * 分が残る** — しかも入力欄と一緒に「削除」ボタンも消えるので、画面から
 * 消す手段が無くなる。ここがその出口。
 *
 * 該当が無ければ何も描かない。「0 件です」を常時出すと、他の警告と混ざって
 * 読み飛ばされる。
 */
/** 使われていない資格情報の一覧。**jsdom の検査から直接 mount するため export している。** */
export function UnusedCredentialSection({ refreshKey }: { refreshKey: number }) {
  const [ids, setIds] = useState<readonly ServiceId[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [forgetError, setForgetError] = useState<string | null>(null);
  /** 一覧が読めなかった理由。**0 件と混ぜない** (この節は 0 件に意味がある)。 */
  const [unreadable, setUnreadable] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const hub = window.serviceHub;
    if (!hub) {
      setIds([]);
      return;
    }
    try {
      setIds(unusedStoredCredentials(await hub.listConfigured()));
      setUnreadable(null);
    } catch (err) {
      /*
       * **この節は「0 件」に意味がある。** 預かりを減らすための節なので、
       * 読めなかっただけで空にすると「減らす物は無い」と読めてしまう。
       * 理由をこの場に出し (節が消えるので上端の報せだけでは足りない)、
       * 経路にも写す。
       */
      setUnreadable(deviceStoreFailureMessage('settings', 'read', err));
      reportDeviceStoreFailure('settings', 'read', 'credentials', err);
      setIds([]);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, refreshKey]);

  // `forget` から呼ぶので、宣言はその前に置く (早期 return の後ろだと TDZ を踏みうる)。
  const labelOf = (id: ServiceId) => SERVICES.find((s) => s.id === id)?.label ?? id;

  const forget = async (id: ServiceId) => {
    const hub = window.serviceHub;
    if (!hub) return;
    setBusy(id);
    setForgetError(null);
    try {
      // **戻り値を見る。** main の `secrets:clear` は「削除の失敗を黙ると
      // 『消したつもりの資格情報が残っている』状態になる」から `{ ok: false }` を
      // 返す設計で、ここがそれを捨てていた (2026-09-06)。預かりを減らす画面が
      // 減らせていないことを黙るのは、この節の目的そのものに反する。
      const res = await hub.clearToken(id);
      if (!res.ok) {
        setForgetError(`${labelOf(id)} を削除できませんでした: ${externalTextOnOneLine(res.message)}`);
        return;
      }
      await reload();
    } catch (e) {
      setForgetError(`${labelOf(id)} を削除できませんでした: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  /*
   * **読めなかったときは、節を消さずに理由を出す。** 0 件で消すと
   * 「減らす物は無い」と読めるが、そもそも数えられていない。
   */
  if (unreadable !== null) {
    return (
      <section data-unused-credentials>
        <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>使われていない資格情報</h3>
        <div role="alert" data-unused-unreadable style={{ fontSize: 12, color: 'var(--warning)', lineHeight: 1.7 }}>
          ⚠ {unreadable}
        </div>
      </section>
    );
  }

  if (ids === null || ids.length === 0) return null;


  return (
    <section data-unused-credentials>
      <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>使われていない資格情報 {ids.length} 件</h3>
      <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 8 }}>
        以下のサービスは現在どの経路でも資格情報を読みません（公式 API 未配線）。
        保存したままにしても接続はされず、預かっているぶんだけ漏えいの面が広がります。
        削除しても表示中のデータは変わりません。
      </div>
      {forgetError !== null && (
        <div
          role="alert"
          data-forget-error
          style={{ fontSize: 12, color: 'var(--danger)', marginBottom: 8, lineHeight: 1.6 }}
        >
          ⛔ {forgetError}（預かりは減っていません）
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {ids.map((id) => (
          <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <span data-unused-credential={id} style={{ minWidth: 160 }}>
              {labelOf(id)}
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-mute)' }}>
              用途: {credentialUseOf(id) === 'none' ? 'なし' : credentialUseOf(id)}
            </span>
            <button type="button" onClick={() => void forget(id)} disabled={busy === id}>
              {busy === id ? '削除中…' : '削除'}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

/** 欄の鍵 → その欄が載る面。別の画面が欄を名指して開いたら、まずその面を出す。 */
const PANEL_VIEW: Readonly<Record<SettingsPanelKey, SettingsViewKey>> = Object.freeze({
  'record-encryption': 'data',
  'encrypted-copy': 'data',
});

/** 移動の指示の `view` から、最初に出す面を決める (欄の鍵・面の鍵・どちらでもない)。 */
export function initialSettingsView(view: unknown): SettingsViewKey {
  if (isSettingsPanelKey(view)) return PANEL_VIEW[view];
  const hit = SETTINGS_VIEWS.find((v) => v.key === view);
  return hit ? hit.key : 'look';
}

const PANEL_STYLE = { display: 'flex', flexDirection: 'column', gap: 20 } as const;

export function SettingsPage() {
  const [refreshKey, setRefreshKey] = useState(0);

  /*
   * 17 の欄を 5 つの面に分けて切り替える (2026-12-13)。どの面も描いたまま (`hidden`) ——
   * 切り替えても打ち込んだ値を失わない。別の画面 (セキュリティ診断の「その設定を開く」) から
   * 欄を名指しで送られたら、その欄の面を出してから欄まで送る。指示は 1 度だけ受け取って消える
   * (`takeNavigationIntent`)。欄は子の部品が描くので描画の後に探す。
   */
  const [intent] = useState(() => takeNavigationIntent('settings'));
  const [settingsView, setSettingsView] = useState<SettingsViewKey>(() => initialSettingsView(intent?.view));
  useEffect(() => {
    const view = intent?.view;
    if (!isSettingsPanelKey(view)) return;
    const el = document.querySelector(SETTINGS_PANEL_SELECTOR[view]);
    if (el instanceof HTMLElement) {
      el.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      el.setAttribute('data-settings-focus', 'true');
    }
  }, [intent]);
  const panel = (key: SettingsViewKey) => ({
    'data-settings-panel': key,
    hidden: settingsView !== key,
    style: settingsView === key ? PANEL_STYLE : undefined,
  });

  /*
   * 施錠したときの画面は**このページの持ち物ではない** ——
   * `App` が購読して本物のロック画面へ差し替える。ここに局所の
   * 「ロックしました」を持っていた頃は、それが**唯一の見た目の変化**で、
   * サイドバーで他のページへ移れば解錠の見た目に戻っていた (2026-09-06 実測)。
   * 「再開するにはページを再読み込みしてください」も要らなくなった ——
   * ロック画面がそのまま解錠の入口になる。
   */
  return (
    <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
      <StatusBar
        who="設定 · API キーとマスターパスワード"
        serviceId="settings"
        source="snapshot"
        status="idle"
        isConfigured
        onRefresh={() => setRefreshKey((k) => k + 1)}
      />

      <div
        style={{
          padding: '12px 16px',
          background: 'rgba(91,141,239,0.08)',
          border: '1px solid var(--border)',
          borderRadius: 8,
          fontSize: 12,
          color: 'var(--text-mute)',
          lineHeight: 1.6,
        }}
      >
        <strong style={{ color: 'var(--text)' }}>セキュリティ:</strong>{' '}
        ここで入力した API キーはマスターパスワードで暗号化 (AES-GCM-256) されてブラウザに保管されます。
        パスワードを知らない人が IndexedDB を読み取っても復号できません。共用 PC では使わないでください。
      </div>

      <div role="group" aria-label="設定の面" data-settings-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {SETTINGS_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={settingsView === v.key}
            data-settings-view={v.key}
            className={settingsView === v.key ? 'primary' : undefined}
            onClick={() => setSettingsView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div {...panel('look')}>
        <Section title="見た目 (デザイン: すっきり / かわいい · 配色: ライト / ダーク / 端末の設定に合わせる)" count={DESIGN_CHOICES.length + THEME_CHOICES.length}>
          <ThemeSection />
        </Section>

        <Section title="接続状況ハブ" count={SERVICES.length}>
          <ConnectionHub refreshKey={refreshKey} />
        </Section>

        <Section title="ライセンス · 招待コード (全機能を無償開放)" count={1}>
          <LicenseSection />
        </Section>
      </div>

      <div {...panel('data')}>
        <BackupPanel />

        <RecordEncryptionPanel />

        <EncryptedCopyPanel />

        <RecordShapeAuditPanel />

        <CloudSyncPanel />

        <CloudContinuityPanel />
      </div>

      <div {...panel('parameters')}>
        <Section title="数値パラメータ (法定値・参考値・しきい値・前提)" count={PARAMETERS.length}>
          <ParametersPanel />
        </Section>
      </div>

      <div {...panel('keys')}>
        <Section title="接続の鍵 (API key) とトークン" count={SLOTS.length}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(380px, 100%), 1fr))', gap: 12 }} key={refreshKey}>
            {SLOTS.map((s) => (
              <CredentialRow key={s.vaultKey} slot={s} onChange={() => setRefreshKey((k) => k + 1)} />
            ))}
          </div>
        </Section>

        <UnusedCredentialSection refreshKey={refreshKey} />

        <Section title="ネットワーク (Phase D)" count={2}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(380px, 100%), 1fr))', gap: 12 }}>
            <ProxySection />
            <UpdateSection />
            <FsaSection />
          </div>
        </Section>

        <Section title="グーグル (Google) の認可 (OAuth)" count={1}>
          <GoogleOAuthSection />
        </Section>
      </div>

      <div {...panel('vault')}>
        <Section title="保管庫 (Vault) の管理" count={3}>
          <VaultControls />
        </Section>

        <Section title="保存時の保護状態" count={1}>
          <StorageProtectionNotice />
        </Section>
      </div>
    </div>
  );
}

/**
 * 保存時の保護状態を表示する。
 *
 * Electron 版で OS キーチェーン (safeStorage) が使えない環境 (gnome-keyring /
 * kwallet 不在の Linux 等) では、トークンは base64 の難読化のみで保存される。
 * これは以前から `console.warn` で警告していたが、GUI 利用者は標準出力を見ない
 * ため「本人が判断すべきリスクが本人に届かない」状態だった (2026-07 監査の
 * フォローアップ)。ここで可視化して、暗号化を有効にする手順まで案内する。
 */
/**
 * 立ち退きの注意。**暗号化できる場合とできない場合の両方から呼ばれる**ので、
 * 文言はここ 1 か所にしかない (2 か所に書くと黙って食い違う)。
 *
 * **「バックアップを書き出してください」とだけ言ってはいけない。**
 * 最初の実装はそう書いており、それは「暗号化されたトークンごと失われます」の
 * 直後に置かれていたので、**書き出せばトークンも戻ると読める**。実際には
 * このアプリのバックアップは業務レコードだけで、API キーは構造的に入らない
 * (`BACKUP_EXCLUSIONS` の 1 番目)。**守られたつもりで失う**のがいちばん悪い。
 * 何が戻って何が戻らないかは `EVICTION_RECOVERY` が持つ。
 */
function EvictionNotice() {
  return (
    <>
      <br />
      <strong style={{ color: 'var(--warn)' }}>
        ⚠️ この保管庫は「消えうる」領域にあります
      </strong>
      <br />
      ブラウザが空き容量の都合や長期の無操作でこの領域を消すことがあります
      (Safari は無操作 7 日で消します)。消えるときは
      <strong>この生成元の保存領域ごと</strong>消えるため、保管庫だけでなく
      ライブラリの書類やブラウザ内の設定も一緒に失われます。
      <br />
      <strong>控えた 24 語では戻せません</strong> ——
      フレーズは保管庫を開けるためのもので、消えたときは暗号化された
      トークンごと失われるため、開ける対象が残りません。
      {EVICTION_RECOVERY.map((r) => (
        <span key={r.what}>
          <br />
          ・<strong>{r.what}</strong>:{' '}
          {r.recoverable ? '戻せます' : <strong>戻せません</strong>} — {r.note}
        </span>
      ))}
      <br />
      アプリとして<strong>インストール</strong>すると、ブラウザが
      この領域を保護対象に格上げすることがあります。
    </>
  );
}

/** 検査のために公開 (`ProxySection` / `FsaSection` と同じ理由)。 */
export function StorageProtectionNotice() {
  const [state, setState] = useState<{
    encrypted: boolean;
    plainCount: number;
    file: string;
    mechanism?: 'os-keychain' | 'webcrypto-vault' | 'obfuscated';
    durability?: 'file' | 'persistent' | 'best-effort';
  } | null>(
    null,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    window.serviceHub
      .storageProtection()
      .then((r) => {
        if (alive) setState(r);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (failed) {
    return <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>保護状態を取得できませんでした。</p>;
  }
  if (!state) {
    return <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>確認中…</p>;
  }

  if (state.encrypted && state.plainCount === 0) {
    return (
      <div style={{ fontSize: 13, lineHeight: 1.7 }}>
        {/*
          **見出しも範囲を名乗る。** 本文は元から「トークンは」と書いており、
          警告側も「トークンを暗号化できません」と書いているのに、成功側の
          見出しだけが範囲を落としていた。節の題が「保存時の保護状態」なので、
          範囲の無い ✅ は「保存する物は全部暗号化されている」と読める。
          実際には proxy の共有秘密 (`business-hub-preferences`)・ライブラリの
          書類・localStorage の各ストアは平文のまま (2026-08-23 実測)。
        */}
        <strong style={{ color: 'var(--success)' }}>✅ トークンは暗号化されています</strong>
        <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
          {/*
            **何が鍵を握っているかを取り違えない。** 2026-08-23 まで、ここは
            `encrypted` が true なら無条件に「OS のキーチェーン由来の鍵で」と
            書いていた。ブラウザ版には OS キーチェーンが無く、鍵は
            **マスターパスワード**から導出している。「OS が守る」と
            「あなたのパスフレーズが守る」は利用者にとって別の話で、
            後者はパスフレーズの強さがそのまま強度になる。
          */}
          {state.mechanism === 'webcrypto-vault' ? (
            <>
              トークンは<strong>マスターパスワードから導出した鍵</strong>で暗号化
              (AES-GCM-256 / PBKDF2-SHA-256 60 万回) して保存されています。
              <br />
              <strong>強度はパスフレーズの強さで決まります</strong> ——
              OS のキーチェーンは使っていません (ブラウザには存在しません)。
            </>
          ) : (
            <>トークンは OS のキーチェーン由来の鍵で暗号化して保存されています。</>
          )}
          <br />
          {/*
            **トークン以外の保存物の状態も言う** (パス 135)。節の題は「保存時の保護状態」なので、
            トークンしか言わないと「保存する物は全部この状態」と読める。デスクトップ版は気分の記録・
            人材育成・チームレーダーの状態ファイルを同じ鍵で封緘し (パス 132 / 133)、ブラウザ版はそれらを
            保管庫の外 (localStorage) に平文で置く。在庫と文は `shared/atRestInventory.ts` が 1 か所で持つ。
          */}
          {describeStateStores(state.mechanism ?? 'os-keychain')}
          <br />
          保存先: <code>{state.file}</code>
          {/*
            **暗号化と、消えないことは別の話である。**

            ブラウザ版の保管庫は IndexedDB に在り、既定では best-effort の
            領域になる (実測 2026-08-25: `persisted()` も `persist()` も false)。
            この状態では**空き容量の都合や無操作でブラウザが立ち退かせうる**
            —— Safari の ITP は無操作 7 日で消す。

            **控えた 24 語では戻せない。** リカバリーフレーズは保管庫を
            *開ける*ための物で、立ち退きでは暗号化されたトークンごと消える
            ため、開ける物が残らない。

            **バックアップでも戻らない** —— このアプリのバックアップは
            業務レコードだけで、API キーは `BACKUP_EXCLUSIONS` の 1 番目が
            言うとおり構造的に入らない。文言は `EVICTION_RECOVERY` が持つ
            (`shared/storageDurability.ts` の注記に経緯)。

            暗号化の状態 (`encrypted`) とは独立に出す —— 暗号化されていても
            消えるときは消える。
          */}
          {isEvictableStorage(state.durability) && <EvictionNotice />}
        </p>
      </div>
    );
  }

  return (
    <div style={{ fontSize: 13, lineHeight: 1.7 }}>
      <strong style={{ color: 'var(--warn)' }}>
        ⚠️ このデバイスではトークンを暗号化できません
      </strong>
      <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
        OS のキーチェーン (safeStorage) が利用できないため、トークンは
        <strong> base64 の難読化のみ</strong>で保存されています（暗号化ではありません）。
        このユーザーでファイルを読める人・バックアップ・root は復元できます。
        <br />
        {/* 難読化のみ、はトークンだけの話ではない (パス 135) —— 健康に関わる記録と他人の評価も同じ。 */}
        {describeStateStores('obfuscated')}
        {state.plainCount > 0 && (
          <>
            <br />
            未暗号化のまま保存されている項目: <strong>{state.plainCount} 件</strong>
          </>
        )}
        <br />
        保存先: <code>{state.file}</code>
        {/*
          **暗号化と、消えないことは別の話である。**

          ブラウザ版の保管庫は IndexedDB に在り、既定では best-effort の
          領域になる (実測 2026-08-25: `persisted()` も `persist()` も false)。
          この状態では**空き容量の都合や無操作でブラウザが立ち退かせうる**
          —— Safari の ITP は無操作 7 日で消す。

          **控えた 24 語では戻せない。** リカバリーフレーズは保管庫を
          *開ける*ための物で、立ち退きでは暗号化されたトークンごと消える
          ため、開ける物が残らない。

          **バックアップでも戻らない** —— このアプリのバックアップは
          業務レコードだけで、API キーは `BACKUP_EXCLUSIONS` の 1 番目が
          言うとおり構造的に入らない。文言は `EVICTION_RECOVERY` が持つ
          (`shared/storageDurability.ts` の注記に経緯)。

          暗号化の状態 (`encrypted`) とは独立に出す —— 暗号化されていても
          消えるときは消える。
        */}
        {isEvictableStorage(state.durability) && <EvictionNotice />}
      </p>
      <p style={{ margin: '8px 0 0' }}>
        <strong>対処:</strong> Linux では <code>gnome-keyring</code> または{' '}
        <code>kwallet</code> をインストールして再起動すると、次回のトークン保存時に
        既存の項目もまとめて暗号化へ移行します。それが難しい場合は、重要度の高い
        トークンをこの端末に保存しない運用を検討してください。
      </p>
    </div>
  );
}

// --- Phase D1: BYO Proxy ----------------------------------------------

/**
 * 更新の確認。**取得もインストールもしない。**
 *
 * 署名と公証が入るまで自動更新は入れない方針なので、ここは「新しい版が
 * あるか」を見て、あればリリースページを開く案内をするだけにしてある。
 * 開くのは `openExternal` 経由 (http(s) しか通らない) で、案内先の URL は
 * `parseLatestRelease` が github.com のものだけを通している。
 */
function UpdateSection() {
  const [verdict, setVerdict] = useState<UpdateVerdict | null>(null);
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    try {
      const v = await window.serviceHub?.checkUpdate();
      setVerdict(v ?? null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-update-section
      style={{ background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 8, padding: 14 }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
        <div style={{ fontSize: 28 }}>⬆️</div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>更新の確認</div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.5 }}>
            新しい版があるかを調べます。<strong>自動でのダウンロードとインストールは行いません</strong>
            （配布物の署名が入るまで、取得と実行の経路は増やさない方針です）。
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" onClick={() => void check()} disabled={busy} style={btn('accent')}>
          {busy ? '確認中…' : '更新を確認'}
        </button>
        {verdict !== null && verdict.url !== null && verdict.status === 'update-available' && (
          <button
            type="button"
            onClick={() => void window.serviceHub?.openExternal(verdict.url ?? '')}
            style={btn()}
          >
            リリースページを開く
          </button>
        )}
      </div>
      {verdict !== null && (
        <div data-update-result style={{ fontSize: 11, marginTop: 6, lineHeight: 1.6, color: 'var(--text-mute)' }}>
          {describeUpdate(verdict)}
        </div>
      )}
    </div>
  );
}

/** 検査のために公開 (実物の札と文面を jsdom で確かめる)。 */
export function ProxySection() {
  const [cfg, setCfg] = useState<ProxyConfig | null>(null);
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // 「保存はされているが、今の規則では使えない」状態。黙って未設定に見せると
  // 利用者はプロキシが効かない理由に辿り着けない。
  const [rejected, setRejected] = useState<ProxyEndpointFailure | null>(null);
  /**
   * **保存時 MAC が検証できない状態** (2026-10-31 · 566-B · threat: T-230)。保存されている設定が
   * 署名されていない (レガシー / 剥がされた) か、改竄されている。資格情報の送り先なので、検証できない
   * 設定は使わず、保存し直しを促す。判定と文面は `network/proxy.ts`。
   */
  const [unverified, setUnverified] = useState<ProxyMacProblem | null>(null);
  /**
   * **「未設定」と「確認できない」を分ける。**
   *
   * 保管先 (IndexedDB) が開けないと `config` は `null` になる。それを「未設定」の
   * 札で見せると、**設定した本人に「登録してください」と言う**ことになり、
   * URL と共有シークレットを打ち直した末に同じ所で失敗する。
   */
  const [unreadable, setUnreadable] = useState<string | null>(null);
  /**
   * **保存は持ち主の確認を通ってから書く** (2026-10-29 · パス 554 · threat: T-219)。
   * ここに置いた設定 (URL + 共有秘密) は、以後の経由する要求に `Authorization` ごと渡る先を
   * 決める —— 資格情報の書き込みと同じ重さなのに、2026-10-29 まで 1 押しで書けた。
   * 「保存」は書かずにここへ置き、`StepUpPassword` が保管庫のパスワードで照合してから
   * `applySave` が書く。判定と文面は `security/egressStepUp.ts`。
   */
  const [pending, setPending] = useState<ProxyConfig | null>(null);

  /*
   * **この実行形態は、ここが書く設定を読むのか** (2026-09-25 · パス 456)。
   *
   * 実測: `getProxyConfig` / `fetchViaProxy` を呼ぶ出荷コードは `web-shim.ts` と
   * それだけが import する `data/saasWriteWeb.ts` で、shim はブラウザ版にしか
   * 据え付かない (`web-shim.ts:1966`)。main 側にプロキシの仕組みは **0 件**なので、
   * デスクトップ版で保存された設定は**誰も読まない**。
   * 直す前はそれでも保存が成功し、画面は「プロキシ設定を保存しました」と言い、
   * 札まで「設定済み」へ変わっていた (共有秘密も一緒に入る)。
   *
   * **分からないあいだ (`null`) は断らない** —— 既定を `'desktop'` に倒すと、
   * 橋の `getVersion` が一瞬遅れただけでブラウザ版の唯一の中継の道が死ぬ
   * (同じ判断が `useBuildKind` の docblock と `GoogleOAuthSection` に在る)。
   */
  const buildKind = useBuildKind();
  const unused = buildKind === null ? null : proxyUnusedNote(buildKind);

  async function refresh() {
    const { config, rejected: why, unverified: mac, unreadable: cause } = await inspectStoredProxyConfig();
    setUnreadable(cause === null ? null : deviceStoreFailureMessage('settings', 'read', cause));
    setCfg(config);
    setRejected(why);
    setUnverified(mac);
    setUrl(config?.url ?? '');
    setSecret(config?.sharedSecret ?? '');
  }
  useEffect(() => {
    refresh();
  }, []);

  async function save() {
    setErr(null);
    setMsg(null);
    // **働かない道へは書かない。** 下の「設定する」を出さないので今日ここへは
    // 届かないが、2 つ目の呼び手が生えた日のための床である (パス 455 と同じ形)。
    if (unused !== null) {
      setErr(unused);
      return;
    }
    const next: ProxyConfig = secret.length > 0
      ? { url, sharedSecret: secret }
      : { url };
    if (proxyChangeNeedsStepUp(next)) {
      setPending(next);
      return;
    }
    await applySave(next);
  }

  /** 持ち主の確認を通った後にだけ呼ばれる書き込み。 */
  async function applySave(next: ProxyConfig) {
    setPending(null);
    try {
      await setProxyConfig(next);
      await refresh();
      setEditing(false);
      setMsg('プロキシ設定を保存しました');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function disconnect() {
    if (!confirm('プロキシ設定を削除しますか?')) return;
    setErr(null);
    setMsg(null);
    try {
      await setProxyConfig(null);
    } catch (e) {
      // 消せていないので「削除しました」とは言わない。設定はそのまま残る。
      setErr(deviceStoreFailureMessage('settings', 'delete', e));
      return;
    }
    await refresh();
    setMsg('プロキシ設定を削除しました');
  }

  return (
    <div style={{ background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 8, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
        <div style={{ fontSize: 28 }}>🔀</div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>BYO プロキシ</div>
            {unreadable !== null ? (
              <span data-proxy-unreadable style={{ fontSize: 10, padding: '2px 6px', background: 'var(--warning-bg)', color: '#000', borderRadius: 4 }}>確認できません</span>
            ) : cfg ? (
              <span style={{ fontSize: 10, padding: '2px 6px', background: 'var(--success)', color: 'var(--on-status)', borderRadius: 4 }}>設定済み</span>
            ) : (
              <span style={{ fontSize: 10, padding: '2px 6px', background: 'var(--bg)', color: 'var(--text-mute)', border: '1px solid var(--border)', borderRadius: 4 }}>未設定</span>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.5 }}>
            Notion / Atlassian / Cloudflare は CORS でブラウザ直接呼び出し不可。
            自前で Cloudflare Worker 等を立てて URL を指定すると経由できます。
            設定方法は docs/PROXY_EXAMPLE.md を参照。
            {/*
              **「自前で」は前提であって、警告ではなかった。**

              この欄は自由入力の URL で、他人の Worker を入れても止まらない
              (止めようも無い —— どの URL が「あなたの物」かは判定できない)。
              そして経由するとき渡るのは宛先だけではない ——
              `fetchViaProxy` は呼び出し側のヘッダをそのまま封筒に載せる
              (`headers: flatHeaders`) ので、**`Authorization: Bearer <トークン>`
              が Worker の運用者に見える**。HIBP のメールアドレスや
              VirusTotal の URL も同じ経路を通る (同日、その 2 つには
              経路の説明を足した)。

              すぐ下には、秘密を省いたときに他人が中継できることが
              書いてある —— **他人があなたの Worker を使う**側の話である。
              (画面の文言はここへ引き写さない。写すと、字面で位置を探す
               検査にとって**囮**になる —— 実際この注記が検査の窓を
               ずらして落とした。)
              **あなたが他人の Worker を使う**側は、帯域ではなく資格情報を
              失うので明らかに重い。片側だけ書いてあった。

              判定できない以上、**言うことが唯一の対策**になる。
            */}
            <br />
            <strong style={{ color: 'var(--warn)' }}>
              入れてよいのは、あなたが管理している Worker だけです。
            </strong>
            {' '}
            経由する要求には <strong>API トークン (Authorization ヘッダ) がそのまま乗ります</strong>。
            他人の URL を入れると、その運用者に登録済みの資格情報が渡ります。
          </div>
        </div>
      </div>

      {editing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {/*
            **`maxLength` は持たない** (2026-09-13 · パス 197)。貼った Worker URL の
            末尾が黙って落ちると、要求は**別のホストへ** (Authorization ヘッダを
            載せたまま) 飛ぶ。天井は `normalizeProxyEndpoint` / `isValidProxySecret`
            が断るので、画面は切らずに述べる。
          */}
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://my-worker.example.com/proxy"
            style={pwInput}
          />
          <CeilingNotice label="proxy URL" value={url} max={MAX_PROXY_URL_CHARS} />
          <input
            type="password"
            autoComplete="off"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder="共有秘密 (空欄にすると誰でも中継できます)"
            style={pwInput}
          />
          <CeilingNotice label="共有秘密" value={secret} max={MAX_PROXY_SECRET_CHARS} />
          {/*
            「任意・空欄可」とだけ書いてあると、省いても何も起きないように読める。
            省くと Worker は URL を知っている誰からでも要求を受ける (docs/
            PROXY_EXAMPLE.md は「公開サーバとして第三者に開放しないでください」と
            書いているが、画面には出ていなかった)。宛先は Worker の allowlist に
            限られるので他人の資格情報は盗れないが、帯域と割り当ては使われる。
          */}
          <div style={{ fontSize: 10, color: 'var(--text-mute)', lineHeight: 1.5 }}>
            共有秘密を空欄にすると、URL を知っている人なら誰でもあなたの Worker を
            経由できます (中継先は Worker 側の allowlist に限られ、あなたの
            資格情報は渡りませんが、帯域と割り当ては消費されます)。
          </div>
          <div data-proxy-worker-redeploy style={{ fontSize: 10, color: 'var(--text-mute)', lineHeight: 1.5 }}>
            2026-10-20 以降の配布版の Worker は、Worker 側の SHARED_SECRET が空のままだと
            すべての要求を 401 で断ります。それより前に配った Worker は空のままでも通すので、
            作り直して SHARED_SECRET を設定し、ここにも同じ値を入れてください。
          </div>
          {pending !== null && (
            <StepUpPassword
              reason={stepUpReason('proxy', pending.url)}
              onApproved={() => applySave(pending)}
              onCancel={() => { setPending(null); setMsg(STEP_UP_CANCELLED); }}
            />
          )}
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              onClick={save}
              disabled={pending !== null || charsOverCeiling(url, MAX_PROXY_URL_CHARS) > 0 || charsOverCeiling(secret, MAX_PROXY_SECRET_CHARS) > 0}
              style={btn('accent', charsOverCeiling(url, MAX_PROXY_URL_CHARS) > 0 || charsOverCeiling(secret, MAX_PROXY_SECRET_CHARS) > 0)}
            >
              保存
            </button>
            <button type="button" onClick={() => { setEditing(false); refresh(); }} style={btn()}>キャンセル</button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {cfg && (
            <div style={{ fontSize: 11, color: 'var(--text-mute)', wordBreak: 'break-all', marginBottom: 6, width: '100%' }}>
              URL: <code>{cfg.url}</code>
              {cfg.sharedSecret ? (
                ' · 共有秘密あり'
              ) : (
                <span style={{ color: 'var(--warning)' }}> · 共有秘密なし (誰でも中継できます)</span>
              )}
            </div>
          )}
          {/*
            **断りは押す前に言う** —— 読まれない設定へ共有秘密を打たせてから
            断るのでは遅い (パス 453 / 455 で削除・保存について下したのと同じ判断)。
            **「削除」は実行形態で隠さない** —— 条件は「値が在るか」だけである。
            既にデスクトップ版で保存した人から消す口まで消すと、
            法則 `escape-hatch-stays-open` を破る。
          */}
          {unused === null && (
            <button type="button" onClick={() => setEditing(true)} style={btn(cfg ? undefined : 'accent')}>
              {cfg ? '変更' : '設定する'}
            </button>
          )}
          {cfg && (
            <button type="button" onClick={disconnect} style={{ ...btn(), color: 'var(--danger)' }}>
              削除
            </button>
          )}
        </div>
      )}

      {unused !== null && (
        <div
          role="alert"
          data-proxy-unused
          style={{ fontSize: 11, color: 'var(--warning)', marginTop: 6, lineHeight: 1.6 }}
        >
          ⚠ {unused}
        </div>
      )}

      {unreadable !== null && (
        <div
          role="alert"
          data-proxy-unreadable-reason
          style={{ fontSize: 11, color: 'var(--warning)', marginTop: 6, lineHeight: 1.6 }}
        >
          ⚠ {unreadable}
        </div>
      )}
      {rejected !== null && (
        <div
          data-proxy-rejected
          style={{ fontSize: 11, color: 'var(--warning)', marginTop: 6, lineHeight: 1.6, border: '1px solid var(--warning)', borderRadius: 6, padding: '6px 8px' }}
        >
          保存されているプロキシ設定は、今の規則では使えないので<strong>無効にしています</strong>。
          {' '}{describeProxyEndpointFailure(rejected)} 設定し直してください。
        </div>
      )}
      {unverified !== null && (
        <div
          role="alert"
          data-proxy-unverified
          style={{ fontSize: 11, color: 'var(--danger)', marginTop: 6, lineHeight: 1.6, border: '1px solid var(--danger)', borderRadius: 6, padding: '6px 8px' }}
        >
          ⚠ {PROXY_UNVERIFIED_MESSAGE}
          {' '}
          {unverified === 'tampered'
            ? '(保存された設定が書き換えられている可能性があります —— 心当たりが無ければ、送り先が自分の Worker か確認してください。)'
            : '(この設定はまだ署名されていません —— この更新より前に保存した設定です。)'}
        </div>
      )}
      {msg && <div style={{ fontSize: 11, color: 'var(--success)', marginTop: 6 }}>{msg}</div>}
      {err && <div style={{ fontSize: 11, color: 'var(--danger)', marginTop: 6 }}>{err}</div>}
    </div>
  );
}

// --- Phase D2: File System Access -------------------------------------

/** 検査のために公開 (同上)。 */
export function FsaSection() {
  const supported = isFsaSupported();
  const [hasHandle, setHasHandle] = useState<boolean | null>(null);
  const [permission, setPermission] = useState<string>('unknown');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /**
   * **「フォルダ未設定」と「確認できない」を分ける。** handle の保管先が開けない
   * だけで「未設定」の札を出すと、**設定した本人に選び直させる**ことになる
   * (しかも選び直しても同じ所で失敗する)。書き出し側 (`fs/folderMirror.ts`) は
   * この区別を持っていたのに、1 つ下の層が `null` に丸めていた。
   */
  const [unreadable, setUnreadable] = useState<string | null>(null);

  async function refresh() {
    if (!supported) return;
    let loaded: Awaited<ReturnType<typeof loadFolderHandle>>;
    try {
      loaded = await loadFolderHandle();
    } catch (e) {
      setUnreadable(deviceStoreFailureMessage('settings', 'read', e));
      return;
    }
    setUnreadable(null);
    setHasHandle(loaded !== null);
    setPermission(loaded?.permission ?? 'unknown');
  }
  useEffect(() => {
    refresh();
  }, []);

  async function pick() {
    setErr(null);
    setMsg(null);
    try {
      const handle = await pickFolder();
      if (handle) {
        setMsg('フォルダを設定しました');
        await refresh();
      } else {
        setMsg('キャンセルされました');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function regrant() {
    setErr(null);
    setMsg(null);
    let loaded: Awaited<ReturnType<typeof loadFolderHandle>>;
    try {
      loaded = await loadFolderHandle();
    } catch (e) {
      setErr(deviceStoreFailureMessage('settings', 'read', e));
      return;
    }
    if (!loaded) return;
    const r = await ensurePermission(loaded.handle);
    if (r === 'granted') setMsg('権限を再取得しました');
    else setErr('権限が拒否されました');
    await refresh();
  }

  async function disconnect() {
    if (!confirm('フォルダ連携を解除しますか?')) return;
    setErr(null);
    setMsg(null);
    try {
      await clearFolderHandle();
    } catch (e) {
      // 解除できていないので「解除しました」とは言わない (連携はそのまま)。
      setErr(deviceStoreFailureMessage('settings', 'delete', e));
      return;
    }
    setMsg('連携を解除しました');
    await refresh();
  }

  return (
    <div style={{ background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 8, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
        <div style={{ fontSize: 28 }}>📁</div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>PC のフォルダに同期</div>
            {!supported && (
              <span style={{ fontSize: 10, padding: '2px 6px', background: 'var(--bg)', color: 'var(--text-mute)', border: '1px solid var(--border)', borderRadius: 4 }}>非対応ブラウザ</span>
            )}
            {supported && unreadable === null && hasHandle && permission === 'granted' && (
              <span style={{ fontSize: 10, padding: '2px 6px', background: 'var(--success)', color: 'var(--on-status)', borderRadius: 4 }}>有効</span>
            )}
            {supported && unreadable === null && hasHandle && permission !== 'granted' && (
              <span style={{ fontSize: 10, padding: '2px 6px', background: 'var(--warning-bg)', color: '#000', borderRadius: 4 }}>権限再要求</span>
            )}
            {supported && unreadable === null && !hasHandle && (
              <span style={{ fontSize: 10, padding: '2px 6px', background: 'var(--bg)', color: 'var(--text-mute)', border: '1px solid var(--border)', borderRadius: 4 }}>未設定</span>
            )}
            {supported && unreadable !== null && (
              <span data-fsa-unreadable style={{ fontSize: 10, padding: '2px 6px', background: 'var(--warning-bg)', color: '#000', borderRadius: 4 }}>確認できません</span>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.5 }}>
            設定すると、「ライブラリ」に加えて PC の指定フォルダにも自動保存します。
            Chrome / Edge / Opera のみ対応。Safari / Firefox は非対応のため Library のみ。
            <strong>フォルダの許可はブラウザを再起動すると切れることがあります</strong>
            （そのときは上の「権限を再取得」で取り直してください）。書き込めなかった場合は、
            書き出した画面に理由が出ます。
          </div>
        </div>
      </div>

      {supported ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {hasHandle && permission !== 'granted' && (
            <button type="button" onClick={regrant} style={btn('accent')}>権限を再取得</button>
          )}
          <button type="button" onClick={pick} style={btn(!hasHandle ? 'accent' : undefined)}>
            {hasHandle ? 'フォルダを変更' : 'フォルダを設定する'}
          </button>
          {hasHandle && (
            <button type="button" onClick={disconnect} style={{ ...btn(), color: 'var(--danger)' }}>
              連携解除
            </button>
          )}
        </div>
      ) : (
        <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
          このブラウザはフォルダ書き込みに対応していません。Library から都度ダウンロードしてご利用ください。
        </div>
      )}

      {unreadable !== null && (
        <div role="alert" data-fsa-unreadable-reason style={{ fontSize: 11, color: 'var(--warning)', marginTop: 6, lineHeight: 1.6 }}>
          ⚠ {unreadable}
        </div>
      )}
      {msg && <div style={{ fontSize: 11, color: 'var(--success)', marginTop: 6 }}>{msg}</div>}
      {err && <div style={{ fontSize: 11, color: 'var(--danger)', marginTop: 6 }}>{err}</div>}
    </div>
  );
}

// --- Phase C: PKCE OAuth (Google) -------------------------------------

/**
 * **検査のために公開している** (`ProxySection` / `FsaSection` と同じ理由・パス 157)。
 * 2026-09-12 の計測でこの節は行カバレッジ 0% —— `start` も `complete` も
 * 一度も走ったことがなく、画面の指示どおりに操作すると必ず失敗する状態だった。
 */
export function GoogleOAuthSection() {
  const [clientId, setClientId] = useState('');
  /*
   * **既定は http(s) のループバック。** 以前は `urn:ietf:wg:oauth:2.0:oob` で、
   * それでは `state` が持ち帰れず `complete()` が必ず断っていた
   * (理由と文面は `oauth/callbackPaste.ts`・パス 157)。
   */
  const [redirectUri, setRedirectUri] = useState(LOOPBACK_REDIRECT_URI);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 消し切れなかった一時秘密の鍵名。空なら全部消えた。 */
  const [leftover, setLeftover] = useState<readonly string[]>([]);

  /*
   * **この端末は、ここが書く保管庫を読むのか** (2026-09-25 · パス 454)。
   *
   * 判定は `runtimeMode.ts` の 1 つ (`App` と `VaultControls` が読むのと同じ) を
   * `useBuildKind` 経由で。**分かるまで (`null`) は断らない** —— 既定を
   * `'desktop'` に倒すと、橋の `getVersion` が一瞬遅れただけでブラウザ版の
   * *唯一の* Google 認証の道が死ぬ。間違って断るほうが、1 フレーム遅れて
   * 断るより害が大きい (同じ判断が `useBuildKind` の docblock に在る)。
   */
  const buildKind = useBuildKind();
  const vaultUnread = buildKind === null ? null : pasteOAuthUnreadNote(buildKind);

  /** 後片付けの結果を画面へ (残ったら「タブを閉じて」まで言う)。 */
  function sweep(): void {
    setLeftover(clearPkceSession());
  }

  async function start() {
    setErr(null);
    setMsg(null);
    // **働かない道へ送らない。** 認可ページを開く前に断る (開いてから断ると、
    // 利用者は単回使用の code を使い切ってから「読まない」と知る)。
    if (vaultUnread !== null) {
      setErr(vaultUnread);
      return;
    }
    if (clientId.length === 0) {
      setErr('Google OAuth Client ID を入力してください');
      return;
    }
    /*
     * **天井を超えていたら、開く前に断る** (2026-09-13 · パス 197)。
     *
     * 2026-09-13 まで、この 2 欄の天井は入力欄の `maxLength` だけが持っていた ——
     * それは**関門ではない** (実機 chromium: `el.value` への代入は素通りし
     * `validity.tooLong` も false)。超えた貼り付けを黙って切るだけなので、
     * 切られた client ID で認可を始めると Google は `invalid_client` を返し、
     * 切られたリダイレクト URI は Console の登録と一致せず
     * `redirect_uri_mismatch` になる —— どちらも原因を指していない断りである。
     * 判定と文面は `oauth/callbackPaste.ts` が 1 つ持つ。
     */
    for (const [field, value] of [['clientId', clientId], ['redirectUri', redirectUri]] as const) {
      if (oauthFieldTooLong(field, value)) {
        setErr(refusedCeilingNote(OAUTH_FIELD_LABEL[field], value, OAUTH_FIELD_CHARS[field]));
        return;
      }
    }
    // **完了できない形なら、開く前に断る。** Google まで往復してから
    // 「その形式では完了できません」と言うのでは、利用者は認可を 1 度
    // 済ませた後に行き止まりに着く (パス 157)。
    const blocked = redirectBlockedReason(redirectUri);
    if (blocked !== null) {
      setErr(blocked);
      return;
    }
    /*
     * **鍵を作れなかったら、ここで止めて理由を出す。** `onClick={start}` は `async` なので、
     * 投げたまま抜けると拒否が宙に浮き**画面には何も出ない** —— 押しても文が 1 つも
     * 増えず、認可 URL も出ず、ボタンが死んでいるように見える。2026-09-12 実測
     * (パス 169): 1 段目の文のまま・`openExternal` 0 回・`readPkceSession()` は null。
     *
     * **2 行下の `savePkceSession` には パス 157 でこの守りを付けてあった** ——
     * 隣の `await` が素のまま残っていた。`crypto.subtle` は安全なコンテキストに
     * しか無いので、平文の http:// で配ると必ずここを通る (文面は `security/webCrypto.ts`)。
     */
    let secrets: PkceSecrets;
    try {
      secrets = await generatePkce();
    } catch (e) {
      setErr(describeCryptoFailure(e));
      return;
    }
    // 必須: token exchange まで verifier を保持。置き場所と消し方は
    // `oauth/pkceSession.ts` に 1 つだけ持つ (2026-08-23)。
    //
    // **保存に失敗したら、ここで止めて理由を出す。** `onClick={start}` は
    // async なので、投げたまま抜けると拒否が宙に浮き**画面には何も出ない**
    // (押しても認可 URL が現れないだけ)。2026-09-06 実測。
    try {
      savePkceSession({
        verifier: secrets.verifier,
        state: secrets.state,
        clientId,
        redirectUri,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      return;
    }
    const url = buildGoogleAuthUrl(
      { clientId, scopes: [...GOOGLE_SCOPES.drive, ...GOOGLE_SCOPES.calendar, ...GOOGLE_SCOPES.gmail], redirectUri },
      secrets,
    );
    setAuthUrl(url);
    /*
     * **開けたかどうかは分からない。** `app:openExternal` の約束は
     * `Promise<void>` で、OS が開けなかった場合 main は記録だけ残して
     * 解決する (`main.ts` の該当箇所にその理由が書いてある)。だから
     * 「開いた」と信じて次の段へ進めるのではなく、**URL を画面に出す** ——
     * 以前は `authUrl` を段の切り替えにしか使っておらず、ブラウザが
     * 開かない端末では認可ページへ行く手が 1 つも残らなかった (パス 157)。
     */
    void window.serviceHub.openExternal(url);
  }

  async function complete() {
    setErr(null);
    setMsg(null);
    // **書く直前にもう 1 度断る。** `start()` の門だけだと、セッションが
    // 残った状態 (前に別の実行形態で始めた / 手で置いた) から書き込みへ届く。
    // 断るのは交換より前 —— 交換してから捨てると、Google へ code を
    // 送って使い切ったうえで何も残らない。
    if (vaultUnread !== null) {
      setErr(vaultUnread);
      return;
    }
    if (code.length === 0) {
      setErr('ブラウザのアドレスバーに出た URL 全体 (code= と state= を含む) を貼り付けてください');
      return;
    }
    /*
     * **貼った URL の天井も、ここが持つ** (2026-09-13 · パス 197)。
     * パス 167 は数を 2048 → 4096 に広げたが、黙って切る仕掛け (`maxLength`) は
     * 残していた —— 4096 を超えると末尾から `state` と `scope` が落ち、
     * 下の `describeCallbackPasteFailure` が「state がありません。URL 全体を
     * 貼り付けてください」と言う。利用者は既に全体を貼っているので直せない。
     */
    if (oauthFieldTooLong('callbackPaste', code)) {
      setErr(refusedCeilingNote(OAUTH_FIELD_LABEL.callbackPaste, code, OAUTH_FIELD_CHARS.callbackPaste));
      return;
    }
    const session = readPkceSession();
    if (!session) {
      setErr('セッションが切れました。「認可ページを開く」からやり直してください');
      return;
    }
    const { verifier, clientId: cid, redirectUri: ruri, state: expectedState } = session;
    // Accept either the raw code (legacy, requires manual state below) or
    // a full callback URL like `https://localhost:.../?code=...&state=...`.
    // Parsing the full URL is preferred since it carries both fields and
    // prevents users from silently dropping the state check.
    const parsed = parseGoogleCallback(code);
    if (!parsed) {
      // 何が欠けていたかを言う (文面は `oauth/callbackPaste.ts`・パス 157)。
      setErr(describeCallbackPasteFailure(code) ?? 'コールバック URL の形式が不正です');
      return;
    }
    setBusy(true);
    try {
      const tok = await exchangeGoogleCode({
        code: parsed.code,
        verifier,
        expectedState,
        receivedState: parsed.state,
        clientId: cid,
        redirectUri: ruri,
      });
      // 同じ access_token を 3 つの Google サービス id 全てに配布。
      // これで DrivePage / CalendarPage / GmailPage の `listConfigured()`
      // チェックが ✓ になり、PKCE 経由の認証が UI に反映される。
      const v = getVault();
      await v.setToken('drive', tok.accessToken);
      await v.setToken('calendar', tok.accessToken);
      await v.setToken('gmail', tok.accessToken);
      await v.setToken('google-access', tok.accessToken); // 後方互換 / 単独参照用
      setCode('');
      setAuthUrl(null);
      setMsg('Google 連携を有効化しました (Drive / Calendar / Gmail)');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      // **成否によらず一時秘密を捨てる。** 以前は try の中の成功経路にしか
      // 掃除が無く、`state` 不一致 (= CSRF の疑い) や通信断で落ちたときに
      // **いちばん消したい verifier が残った**。verifier は単回使用なので、
      // ここで消しても正常系は失われない (やり直しは認可からになる)。
      //
      // **後片付けは投げない。** 投げていた頃 (2026-09-06 に直す前) は保存領域を
      // 断られた端末で `finally` から例外が出て、上の catch が立てた本当の理由を
      // 投げ替え、この 1 行下の `setBusy(false)` も飛ばしてボタンが
      // 「交換中…」で固まった。消し残りは `sweep()` が画面へ回す。
      sweep();
      setBusy(false);
    }
  }

  return (
    <div style={{ background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 8, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
        <div style={{ fontSize: 28 }}>🔐</div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>Google OAuth (Drive / Calendar / Gmail)</div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.5 }}>
            {/*
              **画面が求める物を、受け取る物と一致させる。** 2026-09-12 (パス 157) まで
              ここは「認可後に表示される code をこの画面に貼り付けて完了」と書いていたが、
              `parseGoogleCallback` は code と state の両方を要求するので、
              code だけを貼ると必ず失敗した。文面は `oauth/callbackPaste.ts` に 1 組だけ置く。
            */}
            PKCE フローで Google の access token を取得します。Cloud Console で OAuth Client ID
            (Desktop アプリ) を発行し、ID をペーストしてください。認可後にブラウザのアドレスバーへ
            出る URL 全体 (code と state を含む) を、この画面に貼り付けて完了します。
          </div>
        </div>
      </div>

      {/*
        **押す前に言う。** `start()` / `complete()` が断るだけだと、利用者は
        Client ID を発行し Cloud Console を往復したあとに「読まない」と知る。
        働く操作子 (`GoogleConnectCard` の「グーグル (Google) でサインイン」) もこの文が名指しする。
      */}
      {vaultUnread !== null && (
        <div
          role="alert"
          data-vault-unread
          style={{ fontSize: 12, color: 'var(--warning)', marginBottom: 8, lineHeight: 1.7 }}
        >
          ⚠ {vaultUnread}
        </div>
      )}

      {!authUrl && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {/*
            **`maxLength` は持たない** (パス 197)。ブラウザは超えた貼り付けを
            黙って切るので、切られた値で認可が始まる。天井は `start()` が
            断り、超過は下の `CeilingNotice` が述べる。
          */}
          <input
            type="text"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="xxx.apps.googleusercontent.com"
            style={pwInput}
          />
          <CeilingNotice label={OAUTH_FIELD_LABEL.clientId} value={clientId} max={OAUTH_FIELD_CHARS.clientId} />
          <input
            type="text"
            value={redirectUri}
            onChange={(e) => setRedirectUri(e.target.value)}
            placeholder={LOOPBACK_REDIRECT_URI}
            style={pwInput}
          />
          <CeilingNotice label={OAUTH_FIELD_LABEL.redirectUri} value={redirectUri} max={OAUTH_FIELD_CHARS.redirectUri} />
          {/* 完了できない形なら、押す前に理由を出す (パス 157)。 */}
          {redirectBlockedReason(redirectUri) !== null && (
            <div data-redirect-unusable style={{ fontSize: 11, color: 'var(--warning)', lineHeight: 1.6 }}>
              ⚠ {redirectBlockedReason(redirectUri)}
            </div>
          )}
          <button type="button" onClick={start} style={btn('accent')}>
            認可ページを開く
          </button>
        </div>
      )}

      {authUrl && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {/*
            **認可 URL を画面に出す。** ブラウザが開かない端末 (既定ブラウザ未設定・
            xdg-open が無い等) では、`openExternal` の失敗はレンダラーへ届かないので、
            ここに URL が無いと認可ページへ行く手が 1 つも残らない (パス 157)。
          */}
          <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
            ブラウザが開かなかった場合は、この URL を開いてください:
          </div>
          <code
            data-google-auth-url
            style={{
              fontSize: 10,
              color: 'var(--text)',
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              padding: '6px 8px',
              wordBreak: 'break-all',
              userSelect: 'all',
            }}
          >
            {authUrl}
          </code>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
            {CALLBACK_PASTE_HINT}
          </div>
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={CALLBACK_PASTE_PLACEHOLDER}
            style={pwInput}
          />
          <CeilingNotice
            label={OAUTH_FIELD_LABEL.callbackPaste}
            value={code}
            max={OAUTH_FIELD_CHARS.callbackPaste}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={complete} disabled={busy} style={btn('accent', busy)}>
              {busy ? '交換中…' : 'トークンを取得して保存'}
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthUrl(null);
                setCode('');
                // 4 つまとめて消す。以前は verifier だけ消して 3 つ残していた。
                sweep();
              }}
              style={btn()}
            >
              キャンセル
            </button>
          </div>
        </div>
      )}

      {/*
        消し残しは**必ず出す**。`code_verifier` は RFC 7636 の秘密で、消せていない
        なら「消えたつもり」でいてはいけない。`sessionStorage` はタブ単位なので、
        利用者の打ち手は「このタブを閉じる」で確実に効く。
      */}
      {leftover.length > 0 && (
        <div
          role="alert"
          data-pkce-leftover
          style={{ fontSize: 11, color: 'var(--warning)', marginTop: 6, lineHeight: 1.6 }}
        >
          ⚠ 認可に使った一時情報をこのブラウザから消せませんでした ({leftover.join(' / ')})。
          このタブを閉じると消えます。閉じるまでは開いたままにしないでください。
        </div>
      )}

      {msg && <div style={{ fontSize: 11, color: 'var(--success)', marginTop: 6 }}>{msg}</div>}
      {err && <div style={{ fontSize: 11, color: 'var(--danger)', marginTop: 6 }}>{err}</div>}
    </div>
  );
}

function btn(kind?: 'accent', disabled?: boolean): React.CSSProperties {
  return {
    padding: '6px 14px',
    background: disabled ? 'var(--bg-elev)' : kind === 'accent' ? 'var(--accent)' : 'var(--bg-elev)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    // 塗り (--accent) の上には --on-accent (--text は 4 配色のどれでも対比が足りない)。
    color: !disabled && kind === 'accent' ? 'var(--on-accent)' : 'var(--text)',
    cursor: disabled ? 'wait' : 'pointer',
    fontSize: 12,
  };
}

const pwInput: React.CSSProperties = {
  padding: '6px 10px',
  background: 'var(--bg)',
  border: '1px solid var(--control-border)',
  borderRadius: 4,
  color: 'var(--text)',
  fontSize: 13,
};
