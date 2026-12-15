import { useMemo, useState } from 'react';
import { SNAPSHOT } from '../data/snapshot';
import { DataList } from '../components/DataList';
import { dateText } from '../../shared/isoDate';
import { Section, StatusBar } from '../components/StatusBar';
import { useServiceData } from '../hooks/useServiceData';
import {
  OLLAMA_ENDPOINT_KEY,
  REQUEST_TIMEOUT_MS as WEB_REQUEST_TIMEOUT_MS,
  desktopSetupCommands,
  loadEndpointSetting,
  originsSetupSteps,
  setupCommands,
  shellSafeOrigin,
} from '../network/ollamaWeb';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  MAX_OLLAMA_RESPONSE_BYTES,
  OLLAMA_CHAT_TIMEOUT_MS,
} from '../../shared/httpLimits';
import {
  DEFAULT_OLLAMA_PORT,
  MAX_OLLAMA_PROMPT_CHARS,
  MAX_OLLAMA_SYSTEM_CHARS,
  isLoopbackHostname,
  unsafeVersionCause,
  unsafeVersionTexts,
  parseOllamaEndpoint,
} from '../../shared/ollama';
import type { ActionData } from '../../shared/actionData';
import { CeilingNotice } from '../components/CeilingNotice';
import { AiEgressNotice } from '../components/AiEgressNotice';
import { AI_EGRESS_RECIPIENT_ANTHROPIC } from '../../shared/aiEgressNotice';
import { StepUpPassword } from '../components/StepUpPassword';
import { useBuildKind } from '../hooks/useBuildKind';
import { STEP_UP_CANCELLED, ollamaEndpointNeedsStepUp, stepUpReason } from '../security/egressStepUp';
import { charsOverCeiling } from '../../shared/inputCeiling';
import { externalTextOnOneLine } from '../data/assistantMarkdown';

const inputStyle: React.CSSProperties = {
  background: 'var(--bg)',
  border: '1px solid var(--control-border)',
  borderRadius: 10,
  color: 'var(--text)',
  padding: '8px 10px',
  fontSize: 13,
  flex: 1,
};

export function OllamaPage() {
  const { data, source, status, errorMessage, errorKind, refresh, isConfigured } = useServiceData(
    'ollama',
    SNAPSHOT.ollama,
    // 認証不要のローカルサービスなので、開いた時点で接続を試す
    // (「つながっているのか」がこのページの主目的)。
    { autoFetch: true },
  );
  const { running, version, models, warnings } = data;
  /**
   * `versionSafe` が false である原因を **1 度だけ**導く (パス 402)。
   * 面ごとに `version === '' ? … : …` と書き分けていた頃は、原因が 1 つ増えた日に
   * **片方の面だけが古い分け方のまま**になる形だった (下の 2 か所がその写しだった)。
   */
  const versionCause = unsafeVersionCause(version);
  const versionTexts = versionCause === null ? null : unsafeVersionTexts(versionCause);

  const modelOptions = useMemo(() => models.map((m) => m.name), [models]);

  const [showChat, setShowChat] = useState(false);
  const [model, setModel] = useState('');
  const [prompt, setPrompt] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<{ text: string; durationMs: number } | null>(null);
  const [errMsg, setErrMsg] = useState<string>();
  /*
   * 貼り付けを黙って切らない (パス 175)。端末内のモデルでも同じ ——
   * パス 114 が handler を「切らずに断る」に直したのに、画面の `maxLength` が
   * その断りを 1 度も通していなかった (32,768 / 8,192 字は貼り付けでしか届かない)。
   */
  const promptOver = charsOverCeiling(prompt, MAX_OLLAMA_PROMPT_CHARS);
  const systemOver = charsOverCeiling(systemPrompt, MAX_OLLAMA_SYSTEM_CHARS);

  const sendChat = async () => {
    if (!window.serviceHub) return;
    setBusy(true);
    setErrMsg(undefined);
    setReply(null);
    // 戻り値の型は台帳 (`ollama/chat` = 共有の `OllamaChatResult`) を読む (パス 114 / 117 ——
    // チャットボットをパス 113 で直したのと同じ形。手で写した型は実物とずれても `tsc` が黙る)。
    const started = Date.now();
    const system = systemPrompt.trim();
    const res = await window.serviceHub.invoke<ActionData<'assistant/chat'>>('assistant', 'chat', {
      purpose: 'assistant',
      messages: [{ role: 'user', content: prompt.trim() }],
      ...(system ? { system } : {}),
    });
    setBusy(false);
    if (res.ok) {
      setReply({ text: res.data.text, durationMs: Date.now() - started });
    } else {
      setErrMsg(externalTextOnOneLine(res.message));
    }
  };

  return (
    <div>
      <StatusBar
        serviceId="ollama"
        source={source}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        isConfigured={isConfigured}
        onRefresh={refresh}
        who={
          <>
            {running ? (
              <>
                <span style={{ color: 'var(--success)' }}>● Running</span> v{version || '?'}
                {/*
                  * **版が読めなかったことを「古い」と言わない** (パス 264)。
                  * `isVersionSafe('')` は false を返す —— 安全の判定なので
                  * 読めないときは危険側へ倒すのが正しい。**倒すこと自体は残す**
                  * (バッジは出る) が、理由は事実に合わせる: 既知 CVE が在ると
                  * 分かったのではなく、**版が分からない**のである。
                  */}
                {versionTexts !== null ? (
                  <span
                    className="badge warn"
                    style={{ marginLeft: 8 }}
                    title={versionTexts.note}
                    data-version-badge
                    data-version-cause={versionCause}
                  >
                    {versionTexts.badge}
                  </span>
                ) : (
                  <span className="badge ok" style={{ marginLeft: 8 }} data-version-badge>
                    Up to date
                  </span>
                )}
                <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>
                  · {models.length} 個のモデル
                </span>
              </>
            ) : (
              <>
                <span style={{ color: 'var(--danger)' }}>● Not running</span>
                <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>
                  127.0.0.1:11434 で Ollama を起動してください
                </span>
              </>
            )}
          </>
        }
      />

      <Section title="接続設定">
        <ConnectionSetup running={running} errorMessage={errorMessage} onReconnect={refresh} />
      </Section>

      {warnings.length > 0 ? (
        <Section title="セキュリティ警告">
          <div className="card" style={{ gap: 6, borderColor: 'var(--warning)' }}>
            {warnings.map((w, i) => (
              <div key={i} style={{ fontSize: 13, color: 'var(--warning)' }}>
                ⚠ {w}
              </div>
            ))}
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              対処方法は{' '}
              <code>docs/OLLAMA_SECURITY.md</code> の「アップグレード手順」を参照。
            </div>
          </div>
        </Section>
      ) : null}

      <Section title="インストール済みモデル" count={models.length}>
        {models.length === 0 && running ? (
          <div className="empty">
            Ollama は起動しているがモデル未インストール。 CLI で
            <code style={{ marginLeft: 6, marginRight: 6 }}>ollama pull llama3.2</code>
            等を実行してください（このアプリ内からはモデル取得しません — 攻撃面を抑えるため）。
          </div>
        ) : !running ? (
          <div className="empty">Ollama が起動していません。</div>
        ) : (
          <DataList
            items={models.map((m) => ({
              key: m.name,
              title: m.name,
              /*
               * **空欄は理由を言う** (パス 408・法則 `blank-states-its-reason`) ——
               * `modifiedAt` は読めない / 欠けているとき `null` で、パス 407 まで
               * ここは空文字を素で挿していたので `更新 ` とだけ刷っていた。
               * 「まだ取れていない」と「相手が読めない値を返した」が同じ見え方になる。
               */
              meta: `${m.family || '?'} · ${m.parameterSize || '?'} · ${m.quantization || '?'} · ${m.sizeMb} MB · 更新 ${dateText(m.modifiedAt)}`,
            }))}
          />
        )}
      </Section>

      <Section
        title="チャット"
        action={
          <button onClick={() => setShowChat((v) => !v)} disabled={!running || models.length === 0}>
            {showChat ? '閉じる' : '送信'}
          </button>
        }
      >
        {showChat && running ? (
          <div className="card" style={{ gap: 10 }}>
            <AiEgressNotice
              subject={{
                what: 'この画面のチャットに打ったプロンプトと任意のシステムプロンプト',
                recipients: { remote: [AI_EGRESS_RECIPIENT_ANTHROPIC], local: ['LiteLLM (この端末)'] },
              }}
            />
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              style={inputStyle}
            >
              <option value="">モデルを選択…</option>
              {modelOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <input
              placeholder="System prompt (任意)"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              style={inputStyle}
            />
            <textarea
              placeholder="プロンプト"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={4}
              style={{ ...inputStyle, fontFamily: 'inherit', resize: 'vertical' }}
            />
            <CeilingNotice label="システムプロンプト" value={systemPrompt} max={MAX_OLLAMA_SYSTEM_CHARS} />
            <CeilingNotice label="プロンプト" value={prompt} max={MAX_OLLAMA_PROMPT_CHARS} />
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="primary"
                onClick={sendChat}
                disabled={busy || !model || !prompt.trim() || promptOver > 0 || systemOver > 0}
              >
                {busy ? '生成中…' : '送信'}
              </button>
              {errMsg ? (
                <span style={{ color: 'var(--danger)', fontSize: 13, alignSelf: 'center' }}>
                  {errMsg}
                </span>
              ) : null}
              {versionTexts !== null ? (
                <span
                  style={{ color: 'var(--warning)', fontSize: 12, alignSelf: 'center' }}
                  title={versionTexts.note}
                >
                  {versionTexts.short}
                </span>
              ) : null}
            </div>
            {reply ? (
              <>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  応答 ({reply.durationMs}ms):
                </div>
                <pre
                  style={{
                    background: 'var(--bg)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: 12,
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontSize: 13,
                    maxHeight: 360,
                    overflow: 'auto',
                  }}
                >
                  {reply.text || '(空応答)'}
                </pre>
              </>
            ) : null}
          </div>
        ) : null}
      </Section>

      <Section title="セキュリティポリシー">
        <div className="card" style={{ gap: 6, fontSize: 12, color: 'var(--text-muted)' }}>
          {/*
            * ここは長らく「ハードコード (他ホストへの送信不可)」とだけ書いていたが、
            * それは**デスクトップ版の経路の話**である。同じページの「接続設定」は
            * 接続先の入力欄を出していて、ブラウザ版では実際に効く ——
            * **同じ画面が矛盾したことを言っていた** (2026-08-23)。
            * 上の「指定できるのは次の 3 通りだけです」と同じ事実を書く。
            */}
          <div>
            🔒 デスクトップ版の接続先は <code>http://127.0.0.1:11434</code> に{' '}
            <strong>ハードコード</strong> (他ホストへの送信不可)。ブラウザ版は上の「接続設定」で
            変更できるが、<strong>①同じ端末 ②このページと同じホスト ③https</strong> の
            3 通りだけを受け付ける (平文 http で別ホストへは接続しない)
          </div>
          <div>
            🔒 危険な書き込みエンドポイント (<code>/api/pull</code>, <code>/api/create</code>,{' '}
            <code>/api/push</code>) は呼び出さない (CVE-2024-37032 等回避)
          </div>
          <div>
            🔒 モデル名は正規表現 <code>^[a-z0-9][a-z0-9._:/-]{'{0,127}'}$</code> (大文字小文字は
            区別しない) でサニタイズ
          </div>
          {/*
            * 数字はビルドで違う。1 行で「30 秒 / 10 MB」とだけ書いていた頃は
            * デスクトップ版の値で、ブラウザ版 (chat 120 秒 / 上限 2 MB) と
            * ずれていた (2026-08-23)。値は実物の定数から出す。
            *
            * **レスポンスの上限は 2026-09-20 (パス 336) から両ビルドで 1 つ** ——
            * それまで「デスクトップ版 10 MB」だけが**画面に直書き**されており、
            * 定数から出していたのはブラウザ版の数字だけだった。
            *
            * ★ **締切も 2026-09-23 (パス 424) に同じ所まで来た。** それまで
            * 「デスクトップ版はリクエスト 30 秒」だけが**直書き**で、しかも
            * その 30 秒は疎通確認の予算が生成にも掛かっていた実物の姿だった。
            * 直書きが残っていた理由は構造的で、renderer は `src/main/` から
            * import できない (`lint:imports`) —— だから先に `shared` へ
            * 置いた (応答の上限がパス 336 で辿ったのと同じ道)。
            * **今はこの欄に秒・MB の裸の数が 1 つも無い** (検査が両方向で見る)。
            */}
          <div>
            🔒 疎通確認はデスクトップ版 {DEFAULT_HTTP_TIMEOUT_MS / 1000} 秒 /{' '}
            ブラウザ版 {WEB_REQUEST_TIMEOUT_MS / 1000} 秒、生成 (チャット) は
            どちらも {OLLAMA_CHAT_TIMEOUT_MS / 1000} 秒。レスポンスはどちらも{' '}
            {MAX_OLLAMA_RESPONSE_BYTES / (1024 * 1024)} MB で切り詰め
          </div>
          <div>🔒 Streaming レスポンス未対応 (有限長応答のみ受理)</div>
          <div>
            詳細は <code>docs/OLLAMA_SECURITY.md</code>
          </div>
        </div>
      </Section>
    </div>
  );
}

/**
 * 接続設定と診断。
 *
 * ブラウザ版の要点: Ollama は既定で CORS ヘッダを返さないため、ページから
 * `http://127.0.0.1:11434` を読もうとすると **サーバは動いているのにブラウザが
 * 結果を捨てる**。利用者には「未起動」と区別がつかないので、
 * `network/ollamaWeb.ts` の probe が理由を切り分け、ここでは
 * 「CORS で拒否された」場合にだけ OLLAMA_ORIGINS の設定手順を出す。
 *
 * Electron 版では main プロセスが直接叩くため CORS は関係なく、この案内も出ない。
 */
/** 検査のために公開している (`ProxySection` と同じ理由 · パス 554)。 */
/**
 * 手順の既定の OS (2026-12-15)。この端末の OS に合う物 —— 合わなければ先頭。
 * Android / iPhone は手順を実行する端末ではないので先頭のまま (どの OS でも同じ扱い)。
 */
export function defaultSetupOs(oses: readonly string[], userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): string {
  const mobile = /Android|iPhone|iPad/i.test(userAgent);
  const want = mobile ? null : /Windows/i.test(userAgent) ? 'Windows' : /Mac OS X|Macintosh/i.test(userAgent) ? 'macOS' : /Linux/i.test(userAgent) ? 'Linux' : null;
  return (want === null ? undefined : oses.find((o) => o.startsWith(want))) ?? oses[0] ?? '';
}

export function ConnectionSetup({
  running,
  errorMessage,
  onReconnect,
}: {
  running: boolean;
  errorMessage?: string;
  onReconnect: () => void;
}) {
  const [endpoint, setEndpoint] = useState(
    () => loadEndpointSetting() || String(DEFAULT_OLLAMA_PORT),
  );
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<string>();
  const [cancelled, setCancelled] = useState(false);
  /**
   * **同じ端末の外へ向く接続先は、持ち主の確認を通ってから書く** (2026-10-29 · パス 554 · threat: T-219)。
   * ブラウザ版だけ —— デスクトップ版の接続先は main が loopback に固定しており、この欄は効かない
   * (下の「セキュリティポリシー」がそう述べる)。分からないあいだ (`null`) は掛けない (パス 454 / 456 と同じ判断:
   * 橋の `getVersion` が一瞬遅れただけで保管庫の無いデスクトップ版が「未初期化」で断る形を作らない)。
   */
  const buildKind = useBuildKind();
  const [pendingEndpoint, setPendingEndpoint] = useState<string | null>(null);

  // ビルド種別を推測するのはやめる (どちらのブリッジも同じメソッドを持つため脆い)。
  // 代わりに **診断結果** で出し分ける: OLLAMA_ORIGINS の案内が要るのは
  // 「起動しているのに CORS で拒否された」時だけで、これは network/ollamaWeb.ts の
  // probe が返すメッセージから判定できる (Electron 版は main 経由なので CORS は起きない)。
  const corsBlocked = /CORS/.test(errorMessage ?? '');
  // 配信元の CSP がローカル接続を禁じている場合、Ollama 側を何度直しても解決しない。
  // ここを「未起動」と同じ案内にすると、絶対に終わらない作業へ送り込むことになる。
  const cspBlocked = /CSP/.test(errorMessage ?? '');
  // デスクトップ (Electron) 版の判定も **診断結果** から行う (ビルド種別の推測はしない)。
  // ブラウザ版の probe は失敗時に必ず理由メッセージを返すが、Electron 版は main の
  // フェッチャが「running:false のスナップショット」を正常応答として返すため、
  // 未起動でも errorMessage が無い。この差だけで確実に見分けられる。
  const desktopMode = !running && (errorMessage === undefined || errorMessage === '');
  const origin = typeof location !== 'undefined' ? location.origin : '';
  // 案内コマンドへ埋める origin は**シェルに安全な形だけ**（配信元の host 名は呼び出し元が決める・T-103）。
  const safeOrigin = shellSafeOrigin(origin);
  const pageHostname = typeof location !== 'undefined' ? location.hostname : '';
  // 別端末から使うには、アプリ自身をその端末から見えるホストで配信する必要がある。
  // ループバックで開いている限り、スマホからは到達できない (127.0.0.1 は各端末の自分自身)。
  const servedFromLoopback = pageHostname === '' || isLoopbackHostname(pageHostname);
  const resolved = parseOllamaEndpoint(endpoint, pageHostname);
  // 「起動しているが CORS 拒否」なら許可の設定だけ、そうでなければ導入から全部を出す。
  // 診断で分かっている段階を飛ばして長い手順を読ませると、そこで諦められてしまう。
  const steps = originsSetupSteps(origin);
  const fullSetup = setupCommands(origin);
  const desktopSetup = desktopSetupCommands();
  const setupList = corsBlocked ? steps : desktopMode ? desktopSetup : fullSetup;
  // 手順は OS ごとに 1 つだけ見せる (2026-12-15 · 3〜4 つを縦に並べるとスマホで約 0.8 画面あった)。
  // 既定はこの端末の OS (分からなければ先頭)。他の OS はボタンで切り替える —— どれも描いたまま (`hidden`)。
  const [pickedOs, setPickedOs] = useState<string | null>(null);
  const shownOs = setupList.some((s) => s.os === pickedOs) ? pickedOs! : defaultSetupOs(setupList.map((s) => s.os));

  function applyEndpoint() {
    const next = endpoint.trim();
    setCancelled(false);
    if (buildKind === 'browser' && ollamaEndpointNeedsStepUp(next, pageHostname)) {
      setPendingEndpoint(next);
      return;
    }
    writeEndpoint(next);
  }

  /** 持ち主の確認を通った後 (または確認の要らない同じ端末への接続先) にだけ書く。 */
  function writeEndpoint(next: string) {
    setPendingEndpoint(null);
    try {
      localStorage.setItem(OLLAMA_ENDPOINT_KEY, next);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      /* localStorage 不可の環境では既定のまま */
    }
    onReconnect();
  }

  async function copy(text: string, os: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(os);
      setTimeout(() => setCopied(undefined), 2000);
    } catch {
      /* クリップボード不可 — 手動選択してもらう */
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="field-grid">
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          <span style={{ color: 'var(--text-muted)' }}>接続先 (既定 11434 = 同じ端末)</span>
          <input
            style={inputStyle}
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="11434 / 192.168.1.10:11434 / https://xxx.trycloudflare.com"
            aria-label="Ollama の接続先"
          />
        </label>
        <button onClick={applyEndpoint} disabled={pendingEndpoint !== null}>接続テスト</button>
      </div>
      {pendingEndpoint !== null && (
        <StepUpPassword
          reason={stepUpReason('ollama', parseOllamaEndpoint(pendingEndpoint, pageHostname) ?? '')}
          onApproved={() => writeEndpoint(pendingEndpoint)}
          onCancel={() => { setPendingEndpoint(null); setCancelled(true); }}
        />
      )}
      {cancelled && (
        <p data-step-up-cancelled style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>{STEP_UP_CANCELLED}</p>
      )}
      <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.7 }}>
        指定できるのは次の 3 通りだけです —{' '}
        <strong>①同じ端末</strong> (ポート番号のみ)、
        <strong>②このページと同じホスト</strong> (
        {pageHostname ? <code>{pageHostname}</code> : '配信元'} への http)、
        <strong>③https のトンネル URL</strong>。
        平文 http で「別のホスト」を指定できる作りにすると、このページが内部ネットワークを
        覗く踏み台になりうるため許可していません（ブラウザ側でも mixed content として
        遮断されます）。呼び出すのは <code>/api/version</code> ・<code>/api/tags</code> ・
        <code>/api/chat</code> の 3 つだけで、モデルを取得・削除する API は呼びません。
      </p>
      {saved && (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--success)' }}>
          ポートを保存して再接続しました。
        </p>
      )}

      {/* 入力が許可外なら、保存前にその場で分かるようにする。 */}
      {resolved === null && (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--warning)' }}>
          この接続先は指定できません（上の 3 通りのいずれかにしてください）。
        </p>
      )}

      {/* スマホ等の別端末から使う手順。ここが「つながらない」の最大の原因になる:
          127.0.0.1 は各端末にとって自分自身なので、スマホのブラウザから PC の
          Ollama には絶対に届かない。経路を 2 つ提示する。 */}
      <details style={{ fontSize: 12 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
          スマホなど別の端末から使う
        </summary>
        <div
          style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8, lineHeight: 1.7 }}
        >
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            Ollama は PC の中で動いています。<code>127.0.0.1</code> は
            <strong>その端末自身</strong>を指すため、スマホのブラウザから開いた場合は
            スマホ自身を見に行ってしまい、絶対に届きません。
            {servedFromLoopback && (
              <>
                <br />
                いまこのページは <code>{pageHostname || 'ローカル'}</code> から開かれているので、
                下の A か B のどちらかが必要です。
              </>
            )}
          </p>

          <div>
            <strong>いちばん確実: ターミナルから使う（ブラウザ不要）</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              CORS も mixed content も「間にブラウザがいる」ことが原因なので、Node から
              直接叩けば一つも起きません。リポジトリを持っている端末で:
            </p>
            <pre
              style={{
                margin: '4px 0 0',
                padding: '8px 10px',
                background: 'var(--bg)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                fontSize: 11.5,
                overflowX: 'auto',
                whiteSpace: 'pre-wrap',
              }}
            >
              {'npm run ollama                              # 状態とモデル一覧\nnpm run ollama -- chat llama3.2 "こんにちは"   # チャット'}
            </pre>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              制約は画面版と同一（ループバック限定・読み取り3エンドポイントのみ）。
              Ollama と同じマシンで実行してください。
            </p>
          </div>

          <div>
            <strong>A. 同じ Wi-Fi で使う（自宅など信頼できる網だけ）</strong>
            {/*
              **Ollama には認証が無い。** LAN へ出すと、同じ網の誰でもこの PC の GPU でモデルを動かし、
              モデルを取得・作成・削除する書き込み系の口まで叩ける。古い版には任意コード実行
              (CVE-2024-37032) もあった。`OLLAMA_ORIGINS` は**ブラウザの CORS を絞るだけ**で、curl など
              ブラウザ以外の接続は止めない —— 以前の案内は「許可するのはこのページのオリジンだけ」と書き、
              誰が繋げるかを絞ったように読めた (パス 541 · threat: T-129)。
            */}
            <p
              role="note"
              data-ollama-exposure-warning
              style={{ margin: '4px 0 0', padding: '6px 8px', border: '1px solid var(--warning)', borderRadius: 6, color: 'var(--text)' }}
            >
              ⚠ Ollama には<strong>認証がありません</strong>。LAN へ公開すると、同じ網の誰でもあなたの PC でモデルを
              動かし、モデルを取得・削除できます (古い版には任意コード実行の脆弱性もありました)。
              <code>OLLAMA_ORIGINS</code> は「どのサイトのブラウザから読めるか」を絞るだけで、
              <strong>curl などブラウザ以外の接続は止めません</strong>。公共の Wi-Fi・ルーターのポート開放 / UPnP が有効な
              環境では使わないでください。
            </p>
            <ol style={{ margin: '4px 0 0', paddingLeft: '1.4em', color: 'var(--text-muted)' }}>
              <li>
                PC の <strong>LAN 側の IP だけ</strong>で Ollama を起動 (<code>0.0.0.0</code> にしない —— 全部の網に出る):{' '}
                <code>OLLAMA_HOST=&lt;PCのIP&gt;:11434 OLLAMA_ORIGINS=&quot;{safeOrigin === '*' ? 'http://<PCのIP>:8080' : safeOrigin}&quot; ollama serve</code>
                。PC のファイアウォールでスマホの IP だけに絞るのが確実です
              </li>
              <li>
                <code>standalone.html</code> <strong>だけを入れた空のフォルダ</strong>から配信:{' '}
                <code>python3 -m http.server 8080 --bind &lt;PCのIP&gt;</code>
                （リポジトリや書類のあるフォルダで実行すると、中身が LAN に一覧で見えます）
              </li>
              <li>
                スマホで <code>http://&lt;PCのIP&gt;:8080/standalone.html</code> を開く
                （IP は PC の設定で確認。例 192.168.1.10）
              </li>
              <li>
                このページの「接続先」に <code>&lt;PCのIP&gt;:11434</code> を入れて「接続テスト」。
                使い終わったら Ollama を <code>127.0.0.1</code> の既定に戻して再起動
              </li>
            </ol>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              ※ アプリ自身も PC から配信するのが要点です。https のページから平文 http の
              LAN 機器へは、ブラウザが mixed content として遮断するため繋がりません。
            </p>
          </div>

          <div>
            <strong>B. 自分の端末だけに繋ぐ私設のトンネルで使う（外出先でも可）</strong>
            <ol style={{ margin: '4px 0 0', paddingLeft: '1.4em', color: 'var(--text-muted)' }}>
              <li>
                PC で Tailscale の <code>tailscale serve</code> を実行（<strong>自分の tailnet の端末だけ</strong>に出ます。
                <code>tailscale funnel</code> は<strong>公開インターネット</strong>へ出すので使わない）
              </li>
              <li>
                表示された <code>https://…</code> の URL を「接続先」に貼り付け
              </li>
              <li>
                Ollama 側にこのページのオリジンを許可:{' '}
                <code>OLLAMA_ORIGINS=&quot;{safeOrigin}&quot;</code> を設定して再起動
              </li>
            </ol>
            <p
              role="note"
              data-ollama-tunnel-warning
              style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}
            >
              ⚠ <code>cloudflared tunnel --url …</code> の<strong>クイックトンネルは使わないでください</strong>:
              認証の無い<strong>公開 URL</strong>になり、URL を知る人 (履歴・画面共有・ログから漏れます) は
              誰でもあなたの Ollama を叩けます。どうしても使うなら Cloudflare Access で認証を掛け、
              使い終わったらトンネルを止めてください。
            </p>
          </div>
        </div>
      </details>

      {/* 配信元の CSP で塞がれている場合は、Ollama 側の手順を一切出さない。
          原因がこちら側の配布形態にあるので、出せば必ず徒労になる。 */}
      {cspBlocked && (
        <div
          style={{
            border: '1px solid var(--warning)',
            borderRadius: 8,
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <strong style={{ fontSize: 13, color: 'var(--warning)' }}>
            この配布形態では接続できません
          </strong>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.7 }}>
            いまこのページを配信している場所が、<strong>ローカルへの接続そのものを禁止</strong>
            しています（<code>connect-src</code>）。ブラウザがリクエストを送る前に落とすため、
            <strong>Ollama をどう設定しても解決しません</strong>。
            claude.ai のアーティファクトとして開いた場合がこれに当たります。
            <br />
            他の機能はそのまま使えます。Ollama だけは下のどれかで開いてください。
          </p>
          <ol
            style={{
              margin: 0,
              paddingLeft: '1.4em',
              fontSize: 12,
              color: 'var(--text-muted)',
              lineHeight: 1.8,
            }}
          >
            <li>
              <strong>ターミナルから使う（設定ゼロ・いちばん確実）</strong>
              <br />
              <code>npm run ollama:setup</code> → <code>npm run ollama -- chat</code>。
              ブラウザを通らないので CORS も CSP も発生しません。
            </li>
            <li>
              <strong>アプリを localhost から開く（許可設定も不要）</strong>
              <br />
              <code>standalone.html</code> を置いたフォルダで{' '}
              <code>python3 -m http.server 8080</code> を実行し、
              <code>http://localhost:8080/standalone.html</code> を開きます。Ollama は
              <strong>既定で localhost からの読み取りを許可している</strong>ため、
              <code>OLLAMA_ORIGINS</code> の設定すら要りません。
            </li>
            <li>
              <strong>デスクトップ版を使う</strong>
              <br />
              Electron 版は main プロセスから直接叩くため、ブラウザ由来の制約が
              いっさい発生しません。
            </li>
          </ol>
        </div>
      )}

      {!running && !cspBlocked && (
        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <strong style={{ fontSize: 13 }}>
            {corsBlocked
              ? 'あと 1 つだけ設定が要ります'
              : desktopMode
                ? 'はじめて使う — 2 つ実行するだけ (許可設定は不要)'
                : 'はじめて使う — これを 1 回貼るだけ'}
          </strong>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.7 }}>
            {corsBlocked ? (
              <>
                <strong>Ollama の起動は検出できています。</strong>
                残っているのは「このページからの読み取りを許可する」設定だけです。Ollama は既定で
                他オリジンからの読み取りを拒否します（ブラウザ版のみ該当）。
                お使いの OS のコマンドを実行し、設定後に「接続テスト」を押してください。
              </>
            ) : desktopMode ? (
              <>
                <strong>Ollama がまだ動いていません。</strong>
                デスクトップ版はアプリ内部から直接接続するため、ブラウザ版で必要な
                読み取り許可 (<code>OLLAMA_ORIGINS</code>) は<strong>不要</strong>です。
                下の 2 行を実行してから、上の「更新」を押してください。
              </>
            ) : (
              <>
                <strong>Ollama がまだ動いていません。</strong>
                下のブロックには <strong>導入 → モデル取得 → 読み取り許可 → 再起動 → 確認</strong>{' '}
                が全部入っています。お使いの OS のものを丸ごとコピーしてターミナルに貼り、
                最後に <code>{'{"version":"…"}'}</code> が出れば成功です。そのあと
                「接続テスト」を押してください。
              </>
            )}
          </p>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
            Ollama 本体の入手先: <code>https://ollama.com/download</code>
          </p>
          <div role="group" aria-label="OS を選ぶ" data-ollama-os-picker style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {setupList.map((s) => (
              <button
                key={s.os}
                type="button"
                data-ollama-os={s.os}
                aria-pressed={s.os === shownOs}
                className={s.os === shownOs ? 'primary' : ''}
                onClick={() => setPickedOs(s.os)}
                style={{ fontSize: 11, padding: '4px 10px', minHeight: 28 }}
              >
                {s.os}
              </button>
            ))}
          </div>
          {setupList.map((s) => (
            <div key={s.os} data-ollama-os-steps={s.os} hidden={s.os !== shownOs} style={{ display: s.os === shownOs ? 'flex' : 'none', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>{s.os}</span>
                <button
                  style={{ fontSize: 11, padding: '2px 8px', minHeight: 24 }}
                  onClick={() => copy(s.command, s.os)}
                >
                  {copied === s.os ? 'コピーしました' : 'コピー'}
                </button>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: '8px 10px',
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  fontSize: 11.5,
                  overflowX: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                }}
              >
                {s.command}
              </pre>
            </div>
          ))}
          {safeOrigin === '*' ? (
            /*
             * 配信元が file:// などで特定できないと、上のコマンドは `*` (どのウェブページからでも) を許可する。
             * 以前の脚注は「上のコマンドはこのページのオリジンだけを許可します」と先に言い切り、`*` の
             * 利用者にとっては偽だった (2026-10-20 · パス 543 · threat: T-132)。恒久設定にしないことを勧める。
             */
            <p role="note" data-ollama-wildcard-origin-warning style={{ margin: 0, fontSize: 11.5, color: 'var(--warning)' }}>
              ⚠ このページの配信元を特定できないため、上のコマンドは <code>OLLAMA_ORIGINS=&quot;*&quot;</code>
              （どのウェブページからでも）を許可します。ブラウザで開いた他のサイトが、この PC の Ollama を
              読み書きできる状態になります。<strong>恒久設定にはせず</strong>、使うときだけターミナルで起動するか、
              CORS の要らない <code>npm run ollama</code> やデスクトップ版を使ってください。
            </p>
          ) : (
            <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-muted)' }}>
              ※ <code>OLLAMA_ORIGINS</code> は「どのページからの読み取りを許可するか」の設定です。
              上のコマンドはこのページのオリジンだけを許可します。
            </p>
          )}
        </div>
      )}
    </div>
  );
}
