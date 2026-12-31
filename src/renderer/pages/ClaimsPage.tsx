/**
 * クレーム一次対応 —— 届いたクレームの文を貼り付けると、強い言葉を伏せて事実だけを取り出し、
 * カスハラの疑いを判定し、一次回答の下書きと責任者への引き継ぎの文を作る画面 (2026-12-08)。
 *
 * **従業員の防波堤**として、感情的な文面をそのまま読まずに済むようにする。
 * - **送信も約束もしない。** 作った文は「コピー」で持ち主の手に渡すだけで、端末の外へ出す口を
 *   1 つも持たない。返金・補償・交換の判断は必ず人がする。
 * - 書き換えた返信は「送る前の確認」で、約束になる言葉 (「返金します」ほか) が無いかを確かめられる。
 * - 貼り付けた文は画面の中にだけ在る。記録に残すのは強い言葉を伏せた文面と整理した事実だけ。
 *
 * 判定・伏せ字・下書きは `shared/claimShield.ts`、記録の形は `data/claimCases.ts` に在り、
 * この画面は入力を集めて描くだけである。
 */

import { useMemo, useState, type CSSProperties } from 'react';
import { Section } from '../components/StatusBar';
import { RowWindowMore } from '../components/RowWindowMore';
import { YearPick } from '../components/YearPick';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { useYearWindow } from '../data/useYearWindow';
import { fireReported } from '../data/deviceStoreFailure';
import { readRecordsNow, unreadableForJudgementNote, vanishedRecordNote } from '../data/readCollectionNow';
import { localIsoDate } from '../../shared/localDate';
import {
  CLAIM_ACK_DRAFT,
  CLAIM_CHANNELS,
  CLAIM_CHANNEL_LABEL,
  CLAIM_DEMAND_LABEL,
  CLAIM_EMPTY_NOTE,
  CLAIM_END_DRAFT,
  CLAIM_LEVELS,
  CLAIM_LEVEL_LABEL,
  CLAIM_OWNER_NOTE,
  CLAIM_POLICE_NOTE,
  CLAIM_PRIVACY_NOTE,
  CLAIM_PROBLEM_LABEL,
  CLAIM_WARNING_DRAFT,
  MAX_CLAIM_BODY_CHARS,
  claimBreakNote,
  claimHandoff,
  draftClaimReply,
  isClaimChannel,
  isClaimLevel,
  promiseCheckNote,
  promiseFindings,
  triageClaim,
  type ClaimChannel,
  type ClaimTriage,
} from '../../shared/claimShield';
import {
  CLAIM_CASES_COLLECTION,
  CLAIM_RETENTION_DAYS,
  CLAIM_STATUSES,
  CLAIM_STATUS_LABEL,
  claimCaseCounts,
  claimCaseFromTriage,
  harassmentOn,
  isClaimStatus,
  priorClaimCases,
  staleClosedClaimCaseIds,
  viewClaimCase,
  type ClaimCase,
  type ClaimRetentionDays,
} from '../data/claimCases';

/** 一覧を絞る年を読む日付 (`useYearWindow` へ渡す)。 */
const receivedOfRow = (r: { readonly data: { readonly receivedAt?: unknown } }): unknown => r.data.receivedAt;

const INPUT: CSSProperties = {
  fontSize: 13,
  padding: '6px 8px',
  minHeight: 32,
  background: 'var(--bg)',
  color: 'var(--text)',
  border: '1px solid var(--control-border)',
  borderRadius: 10,
};
const FIELD: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, color: 'var(--text-muted)' };
const MUTED: CSSProperties = { color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.6 };
const ALERT: CSSProperties = { color: 'var(--danger)', fontSize: 12, lineHeight: 1.6, margin: '6px 0' };
const DRAFT: CSSProperties = {
  whiteSpace: 'pre-wrap',
  background: 'var(--panel)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  padding: 10,
  fontSize: 13,
  lineHeight: 1.7,
  margin: '6px 0',
  overflowWrap: 'anywhere',
};

const LEVEL_COLOR: Readonly<Record<ClaimTriage['level'], string>> = {
  normal: 'var(--success)',
  caution: 'var(--warning)',
  harassment: 'var(--danger)',
};

/** 1 つの下書きと、その「コピー」。 */
function DraftBlock({ id, title, text }: { id: string; title: string; text: string }) {
  const [copied, setCopied] = useState<boolean>();
  const submit = useSubmitGuard();
  async function onCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div data-claim-draft={id} style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 600 }}>{title}</div>
      <div style={DRAFT}>{text}</div>
      <button type="button" className="soft" aria-label={`「${title}」をコピー`} onClick={() => fireReported(submit.run(onCopy))}>
        コピー
      </button>
      {copied === true && <span role="status" style={{ ...MUTED, marginLeft: 8 }}>コピーしました。</span>}
      {copied === false && (
        <span role="alert" style={{ ...ALERT, marginLeft: 8 }}>コピーできませんでした。文を選んで手でコピーしてください。</span>
      )}
    </div>
  );
}

export function ClaimsPage() {
  const [channel, setChannel] = useState<ClaimChannel>('mail');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string>();
  const [triage, setTriage] = useState<ClaimTriage>();
  const [receivedAt, setReceivedAt] = useState(() => localIsoDate());
  const [saved, setSaved] = useState<string>();
  const [check, setCheck] = useState('');
  const [retention, setRetention] = useState<ClaimRetentionDays>(180);
  const [purged, setPurged] = useState<string>();
  const submit = useSubmitGuard();

  const { records, add, edit, remove } = useCollection<ClaimCase>(CLAIM_CASES_COLLECTION);
  const rowWindow = useYearWindow(records, receivedOfRow);
  const counts = useMemo(() => claimCaseCounts(records.map((r) => r.data)), [records]);
  const today = localIsoDate();
  const breakNote = claimBreakNote(harassmentOn(today, records.map((r) => r.data)));
  const prior = triage === undefined ? [] : priorClaimCases(triage.refs, records);
  const stale = staleClosedClaimCaseIds(records, today, retention);

  function onTriage() {
    setSaved(undefined);
    try {
      setTriage(triageClaim({ channel, body }));
      // 整理できたら欄の原文は消す —— 強い言葉を画面に残さない (従業員は伏せた文面で読む)。
      setBody('');
      setError(undefined);
    } catch (e) {
      setTriage(undefined);
      setError(e instanceof Error ? e.message : '入力エラー');
    }
  }

  async function onSave() {
    if (triage === undefined) return;
    let row: ClaimCase;
    try {
      row = claimCaseFromTriage(triage, receivedAt);
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
      return;
    }
    setError(undefined);
    await add(row);
    setSaved('記録しました（原文は保存していません）。');
  }

  async function onChangeStatus(rowId: string, next: string) {
    if (!isClaimStatus(next)) return;
    // 終了にした日を残し、終了から戻したら消す (古い記録をまとめて消すときに数える)。
    const ok = await edit(rowId, { status: next, closedAt: next === 'closed' ? localIsoDate() : undefined });
    if (!ok) setError(vanishedRecordNote('この記録', '一覧を読み直しました。'));
  }

  /** 判定を人が直す (機械の判定は記録に残す)。 */
  async function onReviewLevel(rowId: string, next: string) {
    if (!isClaimLevel(next)) return;
    const ok = await edit(rowId, { reviewedLevel: next });
    if (!ok) setError(vanishedRecordNote('この記録', '一覧を読み直しました。'));
  }

  /** 終了から決めた日数たった記録をまとめて消す (消す前に件数を見せて確かめる)。 */
  async function onPurge() {
    // 消す相手は購読の写しではなく保管層の今で決める (別のタブで戻した記録を消さない)。
    const now = await readRecordsNow<ClaimCase>(CLAIM_CASES_COLLECTION);
    if (now === null) {
      setError(unreadableForJudgementNote('記録', 'どの記録が古いか'));
      return;
    }
    const ids = staleClosedClaimCaseIds(now, localIsoDate(), retention);
    if (ids.length === 0) {
      setPurged('消す記録はもうありません。');
      return;
    }
    if (!window.confirm(`終了から ${retention} 日以上たった記録 ${ids.length} 件を消します。元に戻せません。`)) return;
    for (const id of ids) await remove(id);
    setPurged(`${ids.length} 件の記録を消しました。`);
  }

  const reply = triage === undefined ? null : draftClaimReply(triage);
  const checkFindings = promiseFindings(check);

  return (
    <div data-claims-page>
      <p style={{ ...MUTED, marginBottom: 8 }}>
        届いたクレーム（苦情）の文を貼り付けると、暴言や脅しの言葉を伏せて事実だけを取り出し、カスタマーハラスメント（カスハラ）の疑いを判定し、一次回答の下書きと責任者への引き継ぎの文を作ります。
      </p>
      <p role="note" data-claim-owner-note style={{ ...MUTED, color: 'var(--text)', marginBottom: 8 }}>
        {CLAIM_OWNER_NOTE}
      </p>
      {breakNote !== null && (
        <p role="alert" data-claim-break style={ALERT}>{breakNote}</p>
      )}

      <Section title="① 届いた文を貼り付ける">
        <p style={{ ...MUTED, marginBottom: 8 }}>{CLAIM_PRIVACY_NOTE} 整理できたら、欄の文は消えます（強い言葉を画面に残しません）。</p>
        <div className="field-grid" style={{ marginBottom: 8 }}>
          <label style={FIELD}>
            窓口
            <select
              value={channel}
              aria-label="受け付けた窓口"
              onChange={(e) => {
                const next = e.target.value;
                if (isClaimChannel(next)) setChannel(next);
              }}
              style={INPUT}
            >
              {CLAIM_CHANNELS.map((c) => (
                <option key={c} value={c}>{CLAIM_CHANNEL_LABEL[c]}</option>
              ))}
            </select>
          </label>
        </div>
        <label style={{ ...FIELD, marginBottom: 8 }}>
          クレームの文 ({MAX_CLAIM_BODY_CHARS} 文字まで)
          <textarea
            value={body}
            aria-label="クレームの文"
            rows={6}
            placeholder="メール・フォーム・チャットの文、電話の文字起こしを貼り付けます (お客さまの本名は書かなくて構いません)"
            onChange={(e) => setBody(e.target.value)}
            style={{ ...INPUT, width: '100%', resize: 'vertical', fontFamily: 'inherit' }}
          />
        </label>
        <button type="button" className="primary" onClick={onTriage}>
          この文を整理する
        </button>
        {error !== undefined && <p role="alert" data-claim-error style={ALERT}>{error}</p>}
      </Section>

      <Section title="② 整理した結果">
        {triage === undefined ? (
          <p data-claim-empty style={MUTED}>{CLAIM_EMPTY_NOTE}</p>
        ) : (
          <div data-claim-triage={triage.level}>
            <p style={{ fontSize: 14, margin: '4px 0' }}>
              判定:{' '}
              <strong data-claim-level style={{ color: LEVEL_COLOR[triage.level] }}>
                {CLAIM_LEVEL_LABEL[triage.level]}
              </strong>
              {triage.reasons.length > 0 && <span style={MUTED}> ({triage.reasons.join('・')})</span>}
            </p>
            {(triage.signals.threat > 0 || triage.signals.staff > 0) && (
              <p role="alert" data-claim-police style={ALERT}>{CLAIM_POLICE_NOTE}</p>
            )}
            <dl data-claim-facts style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 10px', fontSize: 13, margin: '6px 0' }}>
              <dt style={MUTED}>いつ</dt>
              <dd style={{ margin: 0 }}>{triage.when.length > 0 ? triage.when.join(' / ') : '(読み取れませんでした)'}</dd>
              <dt style={MUTED}>何が</dt>
              <dd style={{ margin: 0 }}>
                {triage.problems.length > 0 ? triage.problems.map((p) => CLAIM_PROBLEM_LABEL[p]).join(' / ') : '(決まった型に当てはまりません)'}
              </dd>
              <dt style={MUTED}>求め</dt>
              <dd style={{ margin: 0 }}>
                {triage.demands.length > 0 ? triage.demands.map((d) => CLAIM_DEMAND_LABEL[d]).join(' / ') : '(読み取れませんでした)'}
              </dd>
              <dt style={MUTED}>番号</dt>
              <dd style={{ margin: 0 }}>{triage.refs.length > 0 ? triage.refs.join(' / ') : '(読み取れませんでした)'}</dd>
            </dl>
            {prior.length > 0 && (
              <p role="note" data-claim-prior={prior.length} style={{ ...MUTED, color: 'var(--text)' }}>
                同じ番号の前の記録が {prior.length} 件あります（{prior.map((p) => `${p.receivedAt}・${p.refs.join('・')}`).join(' / ')}）。お客さまに同じ説明をさせないよう、先に下の記録を確かめてください。
              </p>
            )}
            <div style={{ fontSize: 12, fontWeight: 600 }}>文面 (強い言葉は伏せてあります)</div>
            <div data-claim-masked style={DRAFT}>{triage.masked}</div>
            {triage.escalate ? (
              <p data-claim-escalate style={{ ...ALERT, color: 'var(--warning)' }}>
                責任者へ引き継いでください: {triage.escalateReasons.join(' / ')}
              </p>
            ) : (
              <p style={MUTED}>定型の一次回答で足りる見込みです（送る前に必ずご自身で確かめてください）。</p>
            )}
            {triage.tips.length > 0 && (
              <div data-claim-tips style={{ margin: '6px 0' }}>
                <div style={{ fontSize: 12, fontWeight: 600 }}>対応のコツ (チームの知恵)</div>
                <ul style={{ fontSize: 13, margin: '2px 0', paddingLeft: 18 }}>
                  {triage.tips.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="field-grid" style={{ marginTop: 8 }}>
              <label style={FIELD}>
                受け付けた日
                <input
                  type="date"
                  value={receivedAt}
                  aria-label="受け付けた日"
                  onChange={(e) => setReceivedAt(e.target.value)}
                  style={INPUT}
                />
              </label>
            </div>
            <button type="button" className="soft" style={{ marginTop: 6 }} onClick={() => fireReported(submit.run(onSave))} disabled={submit.busy}>
              この件を記録する
            </button>
            {saved !== undefined && <p role="status" data-claim-saved style={MUTED}>{saved}</p>}
          </div>
        )}
      </Section>

      {triage !== undefined && (
        <Section title="③ 下書き (送る前に必ず書き換えて確かめる)">
          {triage.level !== 'harassment' && (
            <DraftBlock id="ack" title="受け付けたことをすぐ伝える文 (中身の返事は確かめてから)" text={CLAIM_ACK_DRAFT} />
          )}
          {reply !== null ? (
            <DraftBlock id="reply" title="一次回答の下書き" text={reply} />
          ) : (
            <>
              <p style={MUTED}>カスハラの疑いがあるため、一次回答の代わりに次の 2 つを用意しました。使うかどうかは責任者が決めてください。</p>
              <DraftBlock id="warning" title="警告の文 (続くなら対応を控えると伝える)" text={CLAIM_WARNING_DRAFT} />
              <DraftBlock id="end" title="打ち切りの文" text={CLAIM_END_DRAFT} />
            </>
          )}
          <DraftBlock id="handoff" title="責任者への引き継ぎ (スラック・ライン・メールへ貼る)" text={claimHandoff(triage)} />
        </Section>
      )}

      <Section title="④ 送る前の確認 (約束になる言葉が無いか)">
        <p style={{ ...MUTED, marginBottom: 6 }}>書き換えた返信を貼り付けると、「返金します」「補償いたします」のような約束になる言葉が無いかを確かめます。</p>
        <textarea
          value={check}
          aria-label="送る前の返信"
          rows={4}
          placeholder="送る前の返信をここに貼り付けます"
          onChange={(e) => setCheck(e.target.value)}
          style={{ ...INPUT, width: '100%', resize: 'vertical', fontFamily: 'inherit' }}
        />
        <p
          role={checkFindings.length > 0 ? 'alert' : 'status'}
          data-claim-promise-check={checkFindings.length}
          style={checkFindings.length > 0 ? ALERT : MUTED}
        >
          {promiseCheckNote(check)}
        </p>
      </Section>

      <Section title={`記録 (カスハラの疑い ${counts.harassment} 件・未終了 ${counts.open} 件)`} count={records.length}>
        {records.length === 0 ? (
          <p data-claim-cases-empty style={MUTED}>まだ記録はありません。</p>
        ) : (
          <>
            <YearPick label="苦情の記録" {...rowWindow.picker} />
            {rowWindow.visible.map((r) => {
              const v = viewClaimCase(r.data);
              return (
                <div
                  key={r.id}
                  data-claim-case={r.id}
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--border)', fontSize: 13 }}
                >
                  <span style={{ ...MUTED, minWidth: 80 }}>{v.receivedAt}</span>
                  <span className="badge" style={{ fontSize: 11 }}>{v.channel}</span>
                  <select
                    value={((d) => (isClaimLevel(d.reviewedLevel) ? d.reviewedLevel : isClaimLevel(d.level) ? d.level : ''))(r.data)}
                    aria-label="記録の判定 (人が直せます)"
                    title={`機械の判定: ${v.machineLevel}`}
                    onChange={(e) => fireReported(onReviewLevel(r.id, e.target.value))}
                    style={{ ...INPUT, color: v.harassment ? 'var(--danger)' : 'var(--text)' }}
                  >
                    {!isClaimLevel(r.data.level) && !isClaimLevel(r.data.reviewedLevel) && <option value="">(読めません)</option>}
                    {CLAIM_LEVELS.map((l) => (
                      <option key={l} value={l}>{CLAIM_LEVEL_LABEL[l]}</option>
                    ))}
                  </select>
                  {v.reviewed && <span data-claim-reviewed style={{ ...MUTED, fontSize: 11 }}>(人が直した・機械: {v.machineLevel})</span>}
                  <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>
                    {v.problems} / {v.demands} — {v.summary}
                  </span>
                  <select
                    value={v.status ?? ''}
                    aria-label="記録の状態"
                    onChange={(e) => fireReported(onChangeStatus(r.id, e.target.value))}
                    style={INPUT}
                  >
                    {v.status === null && <option value="">(読めません)</option>}
                    {CLAIM_STATUSES.map((s) => (
                      <option key={s} value={s}>{CLAIM_STATUS_LABEL[s]}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="ghost"
                    aria-label="この記録を消す"
                    disabled={submit.busy}
                    onClick={() => fireReported(submit.run(() => remove(r.id)))}
                  >
                    ×
                  </button>
                </div>
              );
            })}
            <RowWindowMore hidden={rowWindow.hidden} total={rowWindow.total} showMore={rowWindow.showMore} />
            <div data-claim-purge style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 10 }}>
              <label style={FIELD}>
                終了から
                <select
                  value={retention}
                  aria-label="消す記録の、終了からの日数"
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    const hit = CLAIM_RETENTION_DAYS.find((d) => d === n);
                    if (hit !== undefined) setRetention(hit);
                  }}
                  style={INPUT}
                >
                  {CLAIM_RETENTION_DAYS.map((d) => (
                    <option key={d} value={d}>{d} 日</option>
                  ))}
                </select>
              </label>
              <button type="button" className="ghost" disabled={submit.busy || stale.length === 0} onClick={() => fireReported(submit.run(onPurge))}>
                たった記録をまとめて消す ({stale.length} 件)
              </button>
              {purged !== undefined && <span role="status" data-claim-purged style={MUTED}>{purged}</span>}
            </div>
          </>
        )}
      </Section>
    </div>
  );
}
