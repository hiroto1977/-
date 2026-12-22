/**
 * VoiceCommandBar (round 84) — 音声コマンドの最小 UI。
 *
 * 殻 (VillageShell) のヘッダーに置くマイクボタン (旧画面では App の topbar)。Web Speech API (`../voice/speechAdapter.ts`)
 * で日本語発話を認識し、純粋ステートマシン (`../data/voiceSession.ts`) を介して
 *   認識テキスト → 解釈結果 → (破壊的なら) 確認ダイアログ → 実行
 * を進める。実行は既存の navigation CustomEvent / `window.serviceHub.invoke`
 * 経由で行う。破壊的操作は **必ず確認 UI を経由** する (核の不変条件)。
 *
 * このコンポーネントは I/O (マイク / serviceHub / DOM イベント) の配線だけを
 * 担い、判断ロジックは全て純粋核に委譲する。Web Speech 非対応環境では
 * graceful に「非対応」表示にフォールバックする。
 */
import { navigateTo } from '../navigate';
import { CAPABILITIES } from '../data/voiceCapabilities';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useDialogFocus } from './useDialogFocus';
import {
  INITIAL_VOICE_SESSION,
  reduceVoiceSession,
  type VoiceSessionEvent,
  type VoiceSessionState,
} from '../data/voiceSession';
import { isExecutableIntent, VoiceIntent } from '../data/voiceCommand';
import { classifyActionResult } from '../data/actionOutcome';
import { newConversationWorkRunId, publishConversationWork } from '../data/conversationWork';
import {
  isSpeechRecognitionSupported,
  startSpeechRecognition,
  type SpeechSessionHandle,
} from '../voice/speechAdapter';
import { VoiceEgressNotice } from './VoiceEgressNotice';
import {
  MAX_VOICE_PREVIEW_CHARS,
voiceWriteActionLabel, voiceWriteFieldName, voiceWritePreview,
  voiceWriteRefusal,
  voiceWriteRefusalMessage,
} from '../../shared/voiceWriteRequirements';
import { SERVICES } from '../services';
import { externalTextOnOneLine } from '../data/assistantMarkdown';

/** intent の人間可読サマリ (UI 表示用)。 */
function describeIntent(intent: VoiceIntent): string {
  const svc = intent.serviceId ?? '（サービス未特定）';
  switch (intent.kind) {
    case 'navigate':
      return `${svc} を開く`;
    case 'action':
      return `${svc} で「${voiceWriteActionLabel(intent.serviceId, intent.action)}」を実行`;
    case 'query':
      return `${svc} の情報を確認`;
    default:
      return '解釈できません';
  }
}

/** `performIntent` の結果。空文字は「伝えることは無い」。 */
interface IntentOutcome {
  readonly ok: boolean;
  /** 失敗理由 (ok=false) または但し書き (ok=true)。 */
  readonly message: string;
}

const NOTHING_TO_SAY: IntentOutcome = { ok: true, message: '' };

/**
 * executing 状態の intent を実際に実行する。
 * - navigate / query → 画面遷移
 * - action → serviceHub.invoke
 *
 * **`invoke` は失敗しても reject せず `{ ok: false }` を返す** (`action:invoke` は
 * 未知のサービス・未登録アクション・トークン未設定・アクション内の throw を
 * すべて戻り値で表す)。2026-08 監査までここは戻り値を捨てていたため、
 * 「GitHub に issue を作って」がトークン未設定で何も作らなくても
 * 「実行した」ことになり、対象ページへ遷移していた。**失敗時は遷移しない** —
 * 対象ページが開くこと自体が「やった」という合図になってしまう。
 */
async function performIntent(intent: VoiceIntent): Promise<IntentOutcome> {
  if (intent.serviceId === undefined) return NOTHING_TO_SAY;
  // **確認の門と同じ述語を通す** (`isExecutableIntent`)。3 か所が別々の基準で
  // 判定していると「確認を求めないなら実行もされない」を誰も保証できない。
  if (isExecutableIntent(intent)) {
    // 村の景色に「いま実行中」を知らせる (会話の部品 `ChatbotWidget.runIntent` と同じ口)。
    // 載せるのはサービスと操作名と段階と実行の印だけ —— 話した文も引数も載せない。
    const runId = newConversationWorkRunId();
    publishConversationWork({ stage: 'running', serviceId: intent.serviceId, action: intent.action, runId });
    // 戻り値の仕分け (`classifyActionResult`) は呼びと同じ式に置く —— 失敗の枝がこの呼びに
    // 付いていることを `invokeFailureSurfaced.test.ts` が呼びの塊から読むため (try の外へ離すと映らない)。
    let classified: ReturnType<typeof classifyActionResult>;
    try {
      classified = classifyActionResult(await window.serviceHub.invoke(intent.serviceId, intent.action, intent.params ?? {}));
    } catch (err) {
      // 橋が reject した (通信断など)。景色を「作業中」で止めず失敗として閉じてから、
      // 従来どおり呼び出し側へ投げる (文の表示はそちらが持つ)。
      publishConversationWork({ stage: 'failed', serviceId: intent.serviceId, action: intent.action, runId });
      throw err;
    }
    publishConversationWork({
      stage: classified.verdict === 'failed' ? 'failed' : 'done',
      serviceId: intent.serviceId,
      action: intent.action,
      runId,
    });
    if (classified.verdict === 'failed') {
      return { ok: false, message: `実行できませんでした: ${externalTextOnOneLine(classified.message)}` };
    }
    // 実行後は対象サービスを開いて結果を確認できるようにする。
    navigateTo(intent.serviceId);
    return classified.verdict === 'accepted-not-saved'
      ? { ok: true, message: '⚠ 受け付けましたが、まだ保存されません (Phase 6 で対応)' }
      : NOTHING_TO_SAY;
  }
  navigateTo(intent.serviceId);
  return NOTHING_TO_SAY;
}

export function VoiceCommandBar() {
  const supported = useMemo(() => isSpeechRecognitionSupported(), []);
  const [state, rawDispatch] = useReducer(
    (s: VoiceSessionState, e: VoiceSessionEvent) => reduceVoiceSession(s, e, CAPABILITIES),
    INITIAL_VOICE_SESSION,
  );
  const sessionRef = useRef<SpeechSessionHandle | null>(null);
  const [open, setOpen] = useState(false);
  const micRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLSpanElement | null>(null);

  const dispatch = useCallback((e: VoiceSessionEvent) => rawDispatch(e), []);

  // executing 状態になったら 1 度だけ副作用を実行し、完了で idle へ戻す。
  const executedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (state.phase !== 'executing' || state.intent === undefined) {
      if (state.phase !== 'executing') executedKeyRef.current = null;
      return;
    }
    // 同一 executing 状態で二重実行しないためのガード。
    const key = JSON.stringify(state.intent);
    if (executedKeyRef.current === key) return;
    executedKeyRef.current = key;
    let cancelled = false;
    performIntent(state.intent)
      .then((outcome) => {
        if (cancelled) return;
        if (!outcome.ok) {
          dispatch({ type: 'error', message: outcome.message });
          return;
        }
        dispatch({
          type: 'executed',
          ...(outcome.message === '' ? {} : { notice: outcome.message }),
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          dispatch({
            type: 'error',
            message: err instanceof Error ? externalTextOnOneLine(err.message) : '実行に失敗しました。',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [state.phase, state.intent, dispatch]);

  // 非破壊コマンドは parsed (確認不要) で待機する。確認 UI は不要なので自動承認。
  // 破壊的コマンドは awaiting-confirmation に入り、ユーザーの明示承認を待つ。
  useEffect(() => {
    if (state.phase === 'parsed') {
      dispatch({ type: 'confirm' });
    }
  }, [state.phase, dispatch]);

  function stopSession() {
    sessionRef.current?.abort();
    sessionRef.current = null;
  }

  function handleMicClick() {
    if (!supported) return;
    setOpen(true);
    dispatch({ type: 'start' });
    stopSession();
    sessionRef.current = startSpeechRecognition({
      onTranscript: (text, isFinal) => {
        dispatch({ type: 'transcript', text });
        if (isFinal) dispatch({ type: 'parsed' });
      },
      onError: (message) => dispatch({ type: 'error', message }),
      onEnd: () => {
        sessionRef.current = null;
      },
    });
  }

  function handleCancel() {
    stopSession();
    dispatch({ type: 'cancel' });
    setOpen(false);
  }

  /**
   * **起こり得ないことに承認を求めない。**
   *
   * 書き込み操作の必須項目 (`slack/send-message` なら channel と text) は
   * `VoiceIntent.params` から来るが、`parseVoiceCommand` はそれを一度も設定
   * しない。2026-09-09 (パス 109) まで、確認を取ってから
   * 「channel and text are required」で落ちていた —— 利用者は起こり得ない
   * ことに承認を与えていた。判断は `shared/voiceWriteRequirements.ts` が
   * 1 か所で持つ (チャットも同じ物を読む)。
   *
   * 状態機械 (`voiceSession.ts`) は触らない —— 「破壊的 intent は必ず
   * awaiting-confirmation を経る」という不変条件の検査を空振りにしない
   * (この画面が承認の口を閉じるだけで、実行できない物は実行されない)。
   */
  const refusal =
    state.intent === undefined
      ? null
      : voiceWriteRefusal(state.intent.serviceId, state.intent.action, state.intent.params);

  /** サービス名は `services.ts` から引く (文面へ写さない)。 */
  const serviceLabel = (id: string | undefined): string =>
    SERVICES.find((sv) => sv.id === id)?.label ?? id ?? '（サービス未特定）';

  function handleConfirm() {
    dispatch({ type: 'confirm' });
  }

  // アンマウント時に認識を確実に止める。
  useEffect(() => () => stopSession(), []);

  // 確認 (alertdialog) が出たら「取消」へ焦点を運び、Esc = 取消、消えたら 🎙️ へ戻す (パス 506・`useDialogFocus`)。
  // hook は `if (!supported)` の早期 return より前に呼ぶ (呼ぶ順を変えない)。
  const confirmKeys = useDialogFocus(confirmRef, {
    open: state.phase === 'awaiting-confirmation' && refusal === null,
    onClose: handleCancel,
    returnTo: micRef,
  });

  if (!supported) {
    return (
      <span
        className="voice-unsupported"
        title="このブラウザは音声認識 (Web Speech API) に対応していません"
        aria-label="音声認識は非対応"
        style={{ fontSize: 12, color: 'var(--text-mute)' }}
      >
        🎙️ 音声非対応
      </span>
    );
  }

  return (
    <div className="voice-command-bar" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <button
        type="button"
        className={`voice-mic ${state.phase === 'listening' ? 'listening' : ''}`}
        ref={micRef}
        onClick={handleMicClick}
        aria-label="音声コマンドを開始"
        aria-pressed={state.phase === 'listening'}
        title="話しかけて操作 (日本語)"
        style={{
          border: '1px solid var(--border, #444)',
          borderRadius: 999,
          padding: '4px 10px',
          background: state.phase === 'listening' ? 'rgba(239,68,68,0.15)' : 'transparent',
          cursor: 'pointer',
        }}
      >
        {state.phase === 'listening' ? '🔴 聞き取り中…' : '🎙️ 音声'}
      </button>

      {open && state.phase !== 'idle' && (
        <div
          className="voice-panel"
          role="status"
          style={{
            fontSize: 12,
            display: 'inline-flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: 6,
            padding: '4px 8px',
            borderRadius: 6,
            background: 'var(--panel, rgba(0,0,0,0.05))',
          }}
        >
          {/* **マイクの声について書く。** この入口は殻のヘッダーに載っているので
              **全画面**に在るのに、2026-09-09 (パス 108) まで何も書いていなかった。
              書き起こす前に音声そのものがブラウザの提供元へ出る場合があり、
              しかも経路は選べない。文面は `shared/voiceEgressNotice.ts`。
              **ここは端末内で解釈するだけ** (`VOICE_ACTIONS` に AI の action は
              無い) なので、その分は言い切る。 */}
          <VoiceEgressNotice subject={{ transcriptStaysLocal: true }} compact />

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {state.transcript && (
            <span className="voice-transcript" aria-label="認識テキスト">
              「{state.transcript}」
            </span>
          )}

          {state.intent && (
            <span className="voice-interpretation" aria-label="解釈結果">
              → {describeIntent(state.intent)}
            </span>
          )}

          {state.phase === 'awaiting-confirmation' && refusal !== null && (
            <span className="voice-cannot-run" role="alert" aria-label="実行できません" data-voice-cannot-run>
              <strong style={{ color: 'var(--warn)' }}>実行しません:</strong>{' '}
              {voiceWriteRefusalMessage(
                serviceLabel(state.intent?.serviceId),
                voiceWriteActionLabel(state.intent?.serviceId, state.intent?.action),
                refusal,
              )}
              {state.intent?.serviceId !== undefined && (
                <button
                  type="button"
                  onClick={() => {
                    const id = state.intent?.serviceId;
                    handleCancel();
                    if (id !== undefined) navigateTo(id);
                  }}
                  aria-label="画面を開く"
                  style={{ marginLeft: 6 }}
                >
                  画面を開く
                </button>
              )}
            </span>
          )}

          {state.phase === 'awaiting-confirmation' && refusal === null && (
            <span className="voice-confirm" role="alertdialog" aria-label="実行確認" ref={confirmRef} onKeyDown={confirmKeys.onKeyDown}>
              <strong style={{ color: 'var(--danger)' }}>確認:</strong>{' '}
              「{serviceLabel(state.intent?.serviceId)}」で「{voiceWriteActionLabel(state.intent?.serviceId, state.intent?.action)}」を実行しますか？
              {/*
                何を送るかは操作子より前に見せる (パス 507・法則 egress-notice-before-send)。
                欄の順と値の切り方は shared の 1 つ (`voiceWritePreview`) が決める。
              */}
              <ul className="voice-confirm-preview" aria-label="送る内容" data-write-preview>
                {voiceWritePreview(state.intent?.serviceId, state.intent?.action, state.intent?.params).map((row) => (
                  <li key={row.field}>
                    {voiceWriteFieldName(row.field)}: {row.value}
                    {row.truncated && <span className="voice-confirm-truncated">（先頭 {MAX_VOICE_PREVIEW_CHARS} 字・全文を送ります）</span>}
                  </li>
                ))}
              </ul>
              <button type="button" onClick={handleConfirm} aria-label="実行を承認" style={{ marginLeft: 6 }}>
                実行
              </button>
              <button type="button" onClick={handleCancel} aria-label="実行を取り消し" style={{ marginLeft: 4 }} data-dialog-initial>
                取消
              </button>
            </span>
          )}

          {state.phase === 'executing' && <span aria-label="実行中">実行中…</span>}

          {state.phase === 'notice' && (
            <span className="voice-notice" role="status" style={{ color: 'var(--warn)' }}>
              {state.notice}
            </span>
          )}

          {state.phase === 'error' && (
            <span className="voice-error" role="alert" style={{ color: 'var(--danger)' }}>
              {state.error}
            </span>
          )}

          {state.phase !== 'awaiting-confirmation' && (
            <button type="button" onClick={handleCancel} aria-label="音声パネルを閉じる" style={{ marginLeft: 4 }}>
              ✕
            </button>
          )}
          </div>
        </div>
      )}
    </div>
  );
}
