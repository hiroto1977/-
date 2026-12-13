import { navigateTo, takeNavigationIntent } from '../navigate';
import { SHIGYO_VIEWS, type ShigyoViewKey } from '../data/screenViews';
import { useMemo, useState, type ReactNode } from 'react';
import { Section, StatusBar } from './StatusBar';
import { Stat } from './Stat';
import { tableStyle, thStyle, thNum, tdStyle, tdNum } from './tableStyles';
import { useServiceData } from '../hooks/useServiceData';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { changedRecordNote, vanishedRecordNote } from '../data/readCollectionNow';
import { fireReported } from '../data/deviceStoreFailure';
import type { ServiceId } from '../../shared/serviceId';
import type { ShigyoSnapshot, ShigyoConsultationStatus, ShigyoDocument } from '../../shared/shigyoTypes';
import { jpy } from '../../shared/formatters';
import { clampToCeiling, countChars } from '../../shared/inputCeiling';
import { PROFESSIONAL_IDS, PROFESSIONAL_MAP, otherProfessionals, isProfessionalId } from '../data/professionalMap';
import { docEntriesForProfessional } from '../data/professionalDocMap';
import { displayField } from '../../shared/apiResponse';
import { MAX_CONSULTATION_TOPIC_CHARS, MAX_CONTACT_NAME_CHARS, MAX_CONTACT_FIRM_CHARS, MAX_CONTACT_PHONE_CHARS, MAX_CONTACT_EMAIL_LEN, MAX_DOCUMENT_TITLE_CHARS } from '../data/shigyoDirectory';
import {
  SHIGYO_CONTACTS_COLLECTION,
  SHIGYO_CONSULTATIONS_COLLECTION,
  SHIGYO_DOCUMENTS_COLLECTION,
  CONSULTATION_STATUSES,
  DOCUMENT_DIRECTIONS,
  parseShigyoContact,
  parseShigyoConsultation,
  parseShigyoDocument,
  contactToForm,
  type ShigyoContactEntry,
  type ShigyoConsultationEntry,
  type ShigyoDocumentEntry,
  shigyoDemoMixNote,
} from '../data/shigyoDirectory';

/** 独占業務の説明を吹き出しの幅に収める文字数 (表示だけ。切った印を付ける)。 */
const EXCLUSIVE_SUMMARY_CHARS = 26;

/**
 * **切るのは文字の境界で** (2026-09-14 · パス 252)。
 *
 * ここは `profile.exclusive.length > 26 ? profile.exclusive.slice(0, 26) : …` と
 * **コード単位**で数え・切っていた。実測では台帳 8 件に BMP の外の文字は 0 件なので
 * 今日の出力は変わらないが、士業の説明は `𠮟責` のような JIS2004 漢字を含みうる
 * 語域で、混ざった日に末尾が `\ufffd` へ化ける。`PageErrorBoundary` が
 * パス 196 で同じ形を直したのと同じ規準に寄せる。
 */
function exclusiveSummary(text: string): string {
  return countChars(text) > EXCLUSIVE_SUMMARY_CHARS
    ? `${clampToCeiling(text, EXCLUSIVE_SUMMARY_CHARS)}…`
    : text;
}

const EMPTY_CONTACT_FORM = { name: '', firm: '', phone: '', email: '', monthlyFee: '', outstandingInvoice: '' };
const EMPTY_CONSULTATION_FORM = { date: '', topic: '', status: '相談予約' as ShigyoConsultationStatus };
const EMPTY_DOCUMENT_FORM: { date: string; title: string; direction: ShigyoDocument['direction'] } = { date: '', title: '', direction: 'received' };

const inputStyle: React.CSSProperties = {
  background: 'var(--bg)',
  border: '1px solid var(--control-border)',
  borderRadius: 10,
  color: 'var(--text)',
  padding: '6px 8px',
  fontSize: 13,
  width: 150,
};

const STATUS_COLOR: Record<ShigyoConsultationStatus, string> = {
  相談予約: 'var(--text-muted)',
  相談中: 'var(--warning)',
  対応中: 'var(--info)',
  完了: 'var(--success)',
};

/** ステータスの意味を補足するツールチップ (NIT: 相談中 / 対応中 の区別)。 */
const STATUS_HINT: Record<ShigyoConsultationStatus, string> = {
  相談予約: 'これから相談予定 (日程確定済み・未着手)',
  相談中: '相談・ヒアリングを実施中 (方針検討段階)',
  対応中: '方針が決まり実務 (書類作成・手続) を進行中',
  完了: '対応が完了済み',
};

export interface ShigyoConsoleProps {
  /** ルーティング用の ServiceId。 */
  readonly serviceId: ServiceId;
  /** `SNAPSHOT[...]` の士業 snapshot。 */
  readonly snapshot: ShigyoSnapshot;
  /** ヘッダーに出す士業名 (例: 「税理士」)。 */
  readonly label: string;
  /**
   * 法的助言に当たり得る士業 (弁護士 / 弁理士) 向けの注意書き。
   * 指定すると最上部に警告バナーを表示する。
   */
  readonly disclaimer?: ReactNode;
}

/**
 * 士業 (専門家) 連携の共通コンソール。
 *
 * 8 士業 (税理士 / 公認会計士 / 社労士 / 弁護士 / 司法書士 / 行政書士 /
 * 中小企業診断士 / 弁理士) は同一の軽量 CRM UI — 担当領域 (事業仕分け) /
 * 連絡先 / 月次サマリ / 相談履歴 / 書類 — を共有するため、各 Page はこの
 * コンポーネントに `serviceId` / `snapshot` / `label` (+ 任意の
 * `disclaimer`) を渡すだけにする。担当領域は `data/professionalMap.ts` の
 * 事業仕分けマップから serviceId で引く。
 */
/** 最初に開く面。面の鍵を名指されたらその面・それ以外はやり取り。 */
export function initialShigyoView(view: unknown): ShigyoViewKey {
  const hit = SHIGYO_VIEWS.find((v) => v.key === view);
  return hit ? hit.key : 'records';
}

export function ShigyoConsole({ serviceId, snapshot, label, disclaimer }: ShigyoConsoleProps) {
  // やり取り / 担当と書類 の 2 つの面 (2026-12-13)。どの面も描いたまま (`hidden`)。士業を切り替えても面はそのまま。
  const [intent] = useState(() => takeNavigationIntent(serviceId));
  const [shigyoView, setShigyoView] = useState<ShigyoViewKey>(() => initialShigyoView(intent?.view));
  const panel = (key: ShigyoViewKey) => ({ 'data-shigyo-panel': key, hidden: shigyoView !== key });
  const { data, source, status, errorMessage, errorKind, refresh, isConfigured } = useServiceData(
    serviceId,
    snapshot,
  );
  const profile = isProfessionalId(serviceId) ? PROFESSIONAL_MAP[serviceId] : null;
  const others = isProfessionalId(serviceId) ? otherProfessionals(serviceId) : [];
  // 書類スタジオで作れる、この士業が担当する書式 (事業仕分けの逆引きに担当仕分けを重ねたもの)。
  const docs = useMemo(() => (isProfessionalId(serviceId) ? docEntriesForProfessional(serviceId) : []), [serviceId]);

  // ユーザー登録の連絡先・相談履歴・書類 (record store 永続化・端末内)。8 士業で
  // コレクションを共有し、serviceId で自分のページの分だけを表示する。
  const contactsCol = useCollection<ShigyoContactEntry>(SHIGYO_CONTACTS_COLLECTION);
  const consultationsCol = useCollection<ShigyoConsultationEntry>(SHIGYO_CONSULTATIONS_COLLECTION);
  const documentsCol = useCollection<ShigyoDocumentEntry>(SHIGYO_DOCUMENTS_COLLECTION);

  /**
   * 月次サマリの金額は**自分の連携先の合算** (2026-11-18)。
   *
   * 土台 (snapshot / fetcher) は金額を持たない (どちらも `buildShigyoSnapshot`) ので、
   * 土台の値はそのまま足しておく —— 合計の出所は自分の記録だけになる。
   * 古い記録は金額の欄が無いので 0 として扱い、非有限・負の値は合計へ入れない
   * (壊れた保存値で見出しに NaN を刷らない)。
   */
  const yenOf = (v: number | undefined): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const myContacts = contactsCol.records.filter((r) => r.data.serviceId === serviceId);
  const monthlyFee = data.monthlyFee + myContacts.reduce((s, r) => s + yenOf(r.data.monthlyFee), 0);
  const outstandingInvoice = data.outstandingInvoice + myContacts.reduce((s, r) => s + yenOf(r.data.outstandingInvoice), 0);
  const [contactForm, setContactForm] = useState(EMPTY_CONTACT_FORM);
  const [contactError, setContactError] = useState<string>();
  /**
   * 編集中の連絡先 (null = 新規追加モード)。`base` は**欄を開いた時の保管層の中身**で、
   * 欄に入れた値と同じ描画から取る —— 保存はそれと今の中身が同じときだけ書く (パス 499)。
   */
  const [editingContact, setEditingContact] = useState<{ readonly id: string; readonly base: ShigyoContactEntry } | null>(null);
  const editingContactId = editingContact === null ? null : editingContact.id;
  const [consultForm, setConsultForm] = useState(EMPTY_CONSULTATION_FORM);
  const [consultError, setConsultError] = useState<string>();
  const [docForm, setDocForm] = useState(EMPTY_DOCUMENT_FORM);
  const [docError, setDocError] = useState<string>();
  const submit = useSubmitGuard();

  /** デモ (snapshot) 行 + ユーザー行の結合。 */
  const contacts = useMemo(
    () => [
      ...data.contacts.map((c) => ({ ...c, rowId: c.id, user: false as const })),
      ...contactsCol.records
        .filter((r) => r.data.serviceId === serviceId)
        // `stored` は保管層の中身そのもの —— 「編集」が比較の基準にする (パス 499)。
        .map((r) => ({ ...r.data, rowId: r.id, user: true as const, stored: r.data })),
    ],
    [data.contacts, contactsCol.records, serviceId],
  );
  /**
   * 見出しの「連携 N 名」に見本が混ざっていることの断り (パス 187)。
   * 文面は `data/shigyoDirectory.ts` が 1 か所で持つ。顧問料は自分の合算に
   * なったので、断りは数の内訳だけを述べる (2026-11-18)。
   */
  const mixNote = useMemo(
    () => shigyoDemoMixNote(data.contacts.length, contacts.length - data.contacts.length),
    [data.contacts.length, contacts.length],
  );

  const recentConsultations = useMemo(() => {
    const combined = [
      ...data.recentConsultations.map((c) => ({ ...c, rowId: c.id, user: false as const })),
      ...consultationsCol.records
        .filter((r) => r.data.serviceId === serviceId)
        .map((r) => ({ ...r.data, rowId: r.id, user: true as const })),
    ];
    // 新しい相談が上に来るよう日付降順 (同日は元の順を保つ安定ソート)。
    return combined.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [data.recentConsultations, consultationsCol.records, serviceId]);

  /** 書類も土台 + 自分の記録の結合 (土台は空)。新しい物が上に来るよう日付降順。 */
  const pendingDocuments = useMemo(
    () =>
      [
        ...data.pendingDocuments.map((d) => ({ ...d, rowId: d.id, user: false as const })),
        ...documentsCol.records
          .filter((r) => r.data.serviceId === serviceId)
          .map((r) => ({ ...r.data, rowId: r.id, user: true as const })),
      ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    [data.pendingDocuments, documentsCol.records, serviceId],
  );

  async function onSaveContact() {
    try {
      const parsed = parseShigyoContact({ serviceId, ...contactForm });
      setContactError(undefined);
      if (editingContact !== null) {
        const result = await contactsCol.editIfUnchanged(editingContact.id, editingContact.base, parsed);
        if (result.status === 'changed') {
          // 欄を開いた後に別の画面で書き換えられていた —— 書かずに言い、入力を残す。次の比較の
          // 基準を今の行へ移す: もう一度押せば、知ったうえで上書きできる (パス 499)。
          setEditingContact({ id: editingContact.id, base: result.current.data });
          setContactError(changedRecordNote('編集していた連絡先', '入力は残してあります。このまま上書きするなら、もう一度「保存」を押してください。書き換えられた内容から始め直すなら、一覧の「編集」を押してください。'));
          return;
        }
        setEditingContact(null);
        if (result.status === 'vanished') {
          // 編集の相手が消えていた (別のタブで削除) —— 入力は残し、消された行を黙って作り直さない (パス 498)。
          setContactError(vanishedRecordNote('編集していた連絡先', `入力は残してあります。新しい連絡先として保存するなら「＋ ${label}を追加」を押してください。`));
          return;
        }
      } else {
        await contactsCol.add(parsed);
      }
      setContactForm(EMPTY_CONTACT_FORM);
    } catch (e) {
      setContactError(e instanceof Error ? e.message : '入力エラー');
    }
  }

  /**
   * 相談の状態を書き換える。相手が消えていれば (別のタブで削除) 黙らずに言う (パス 498) ——
   * `edit` は一覧を読み直すので、その行は選んだ瞬間に一覧から消える。理由が無いと、
   * 選んだ状態ごと行が消えたようにしか見えない。
   */
  async function onChangeConsultationStatus(rowId: string, status: ShigyoConsultationStatus) {
    const saved = await consultationsCol.edit(rowId, { status });
    if (!saved) setConsultError(vanishedRecordNote('この相談', '一覧を読み直しました。'));
  }

  function onStartEditContact(rowId: string, c: ShigyoContactEntry, stored: ShigyoContactEntry) {
    setContactForm(contactToForm(c));
    setEditingContact({ id: rowId, base: stored });
    setContactError(undefined);
  }

  async function onAddConsultation() {
    try {
      const parsed = parseShigyoConsultation({ serviceId, ...consultForm });
      setConsultError(undefined);
      await consultationsCol.add(parsed);
      setConsultForm(EMPTY_CONSULTATION_FORM);
    } catch (e) {
      setConsultError(e instanceof Error ? e.message : '入力エラー');
    }
  }

  async function onAddDocument() {
    try {
      const parsed = parseShigyoDocument({ serviceId, ...docForm });
      setDocError(undefined);
      await documentsCol.add(parsed);
      setDocForm(EMPTY_DOCUMENT_FORM);
    } catch (e) {
      setDocError(e instanceof Error ? e.message : '入力エラー');
    }
  }

  return (
    <div>
      <StatusBar
        serviceId={serviceId}
        source={source}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        isConfigured={isConfigured}
        onRefresh={refresh}
        who={<>{label} · 連携 {contacts.length} 名 · 顧問料 {jpy(monthlyFee)}/月</>}
      />

      {/* 8 士業は 1 つの画面にまとめた (2026-12-13) —— 画面の一覧には 1 枚の札だけを出し、ここで行き来する。 */}
      <div role="group" aria-label="士業の切り替え" data-shigyo-switch style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {PROFESSIONAL_IDS.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === serviceId}
            data-shigyo-tab={id}
            className={id === serviceId ? 'primary' : undefined}
            onClick={() => {
              if (id !== serviceId) navigateTo(id, { view: shigyoView });
            }}
          >
            {PROFESSIONAL_MAP[id].label}
          </button>
        ))}
      </div>

      {/* **見出しの数と金額の出所**を最初に言う (一覧の行だけが「デモ」と印を持っていた · パス 187)。 */}
      {mixNote !== null && (
        <div
          data-shigyo-demo-mix
          role="alert"
          style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.7 }}
        >
          ⚠ {mixNote}
        </div>
      )}

      {disclaimer != null && (
        <div
          role="note"
          style={{
            margin: '0 0 12px',
            padding: 10,
            background: 'rgba(251, 191, 36, 0.08)',
            border: '1px solid var(--warning)',
            borderRadius: 6,
            fontSize: 11,
            color: 'var(--warning)',
            lineHeight: 1.5,
          }}
        >
          ⚖️ {disclaimer}
        </div>
      )}

      <div role="group" aria-label="士業の画面の面" data-shigyo-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {SHIGYO_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            data-shigyo-view={v.key}
            aria-pressed={shigyoView === v.key}
            className={shigyoView === v.key ? 'primary' : undefined}
            onClick={() => setShigyoView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div {...panel('records')}>
      <Section title="連携先一覧" count={contacts.length}>
        <div className="field-grid" style={{ marginBottom: 10 }}>
          {([
            ['氏名', 'name', '例: 山田 太郎'],
            ['事務所 (任意)', 'firm', '例: 山田会計事務所'],
            ['電話 (任意)', 'phone', '03-xxxx-xxxx'],
            ['メール (任意)', 'email', 'you@example.com'],
            ['月次顧問料 (円・任意)', 'monthlyFee', '例: 33000'],
            ['未払い請求額 (円・任意)', 'outstandingInvoice', '例: 0'],
          ] as const).map(([label, key, ph]) => (
            <label key={key} style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              {label}
              <input
                type="text"
                value={contactForm[key]}
                placeholder={ph}
                onChange={(e) => setContactForm((f) => ({ ...f, [key]: e.target.value }))}
                style={inputStyle}
              />
            </label>
          ))}
          <button type="button" onClick={() => void submit.run(onSaveContact)} disabled={submit.busy}>
            {editingContactId !== null ? '保存' : `＋ ${label}を追加`}
          </button>
          {editingContactId !== null && (
            <button
              type="button"
              onClick={() => {
                setEditingContact(null);
                setContactForm(EMPTY_CONTACT_FORM);
                setContactError(undefined);
              }}
              style={{ color: 'var(--text-mute)' }}
            >
              キャンセル
            </button>
          )}
        </div>
        {contactError && <div style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 8 }}>{contactError}</div>}
        {contacts.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
            連携先が未登録です — 上のフォームから実際の{label}を登録できます (端末内にのみ保存)
          </div>
        ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>氏名</th>
                <th style={thStyle}>事務所</th>
                <th style={thStyle}>連絡先</th>
                <th style={thStyle}>顧問料/月</th>
                <th style={thStyle} />
              </tr>
            </thead>
            <tbody>
              {contacts.map((c) => (
                <tr key={c.rowId}>
                  <td style={tdStyle}>
                    {displayField(c.name, MAX_CONTACT_NAME_CHARS)}
                    {!c.user && (
                      <span style={{ marginLeft: 6, padding: '1px 6px', background: 'var(--bg-elev)', color: 'var(--text-mute)', borderRadius: 3, fontSize: 10 }}>
                        デモ
                      </span>
                    )}
                  </td>
                  <td style={tdStyle}>{displayField(c.firm, MAX_CONTACT_FIRM_CHARS)}</td>
                  <td style={{ ...tdStyle, fontSize: 11, color: 'var(--text-mute)' }}>
                    {displayField(c.email, MAX_CONTACT_EMAIL_LEN)}{c.phone ? ` · ${displayField(c.phone, MAX_CONTACT_PHONE_CHARS)}` : ''}
                  </td>
                  <td style={{ ...tdStyle, fontSize: 11, color: 'var(--text-mute)' }}>
                    {c.user && yenOf(c.monthlyFee) > 0 ? jpy(c.monthlyFee) : '—'}
                    {c.user && yenOf(c.outstandingInvoice) > 0 && (
                      <div style={{ color: 'var(--warning)' }}>未払い {jpy(c.outstandingInvoice)}</div>
                    )}
                  </td>
                  <td style={tdStyle}>
                    {c.user && (
                      <span style={{ display: 'inline-flex', gap: 6 }}>
                        <button type="button" onClick={() => onStartEditContact(c.rowId, c, c.stored)} style={{ fontSize: 11 }}>
                          編集
                        </button>
                        <button type="button" onClick={() => fireReported(contactsCol.remove(c.rowId))} style={{ fontSize: 11, color: 'var(--danger)' }}>
                          削除
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="月次サマリ" count={2}>
        <div className="stat-grid">
          <Stat label="月次顧問料" value={jpy(monthlyFee)} />
          <Stat label="未払い請求額" value={jpy(outstandingInvoice)} positive={outstandingInvoice === 0} />
        </div>
      </Section>

      <Section title="直近の相談" count={recentConsultations.length}>
        <div className="field-grid" style={{ marginBottom: 10 }}>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            相談日
            <input
              type="date"
              value={consultForm.date}
              onChange={(e) => setConsultForm((f) => ({ ...f, date: e.target.value }))}
              style={inputStyle}
            />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            相談テーマ
            <input
              type="text"
              value={consultForm.topic}
              placeholder="例: 決算前の節税相談"
              onChange={(e) => setConsultForm((f) => ({ ...f, topic: e.target.value }))}
              style={{ ...inputStyle, width: 220 }}
            />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            ステータス
            <select
              value={consultForm.status}
              onChange={(e) => setConsultForm((f) => ({ ...f, status: e.target.value as ShigyoConsultationStatus }))}
              style={{ ...inputStyle, width: 120 }}
            >
              {CONSULTATION_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => void submit.run(onAddConsultation)} disabled={submit.busy}>＋ 相談を記録</button>
        </div>
        {consultError && <div style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 8 }}>{consultError}</div>}
        {recentConsultations.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>相談履歴はまだありません — 上のフォームから記録できます</div>
        ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>日付</th>
                <th style={thStyle}>テーマ</th>
                <th style={thStyle}>ステータス</th>
                <th style={thStyle} />
              </tr>
            </thead>
            <tbody>
              {recentConsultations.map((c) => (
                <tr key={c.rowId}>
                  {/*
                    一覧は保管層の行も描く (× で消せるように) ので、日付も**型から読む** ——
                    物を素で置くと React が「Objects are not valid as a React child」で
                    落とし、士業の画面ごと開けなくなる (パス 442 で実測)。
                  */}
                  <td style={tdStyle}>{displayField(c.date)}</td>
                  <td style={tdStyle}>{displayField(c.topic, MAX_CONSULTATION_TOPIC_CHARS)}</td>
                  <td style={tdStyle}>
                    {c.user ? (
                      <select
                        value={c.status}
                        aria-label="相談ステータスを変更"
                        onChange={(e) => fireReported(onChangeConsultationStatus(c.rowId, e.target.value as ShigyoConsultationStatus))}
                        style={{ ...inputStyle, width: 110, color: STATUS_COLOR[c.status] ?? 'var(--text)', fontWeight: 600 }}
                      >
                        {CONSULTATION_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : (
                      <span
                        title={STATUS_HINT[c.status]}
                        style={{ color: STATUS_COLOR[c.status] ?? 'var(--text)', fontWeight: 600, cursor: 'help' }}
                      >
                        ● {c.status}
                      </span>
                    )}
                  </td>
                  <td style={tdStyle}>
                    {c.user && (
                      <button type="button" onClick={() => fireReported(consultationsCol.remove(c.rowId))} style={{ fontSize: 11, color: 'var(--danger)' }}>
                        削除
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="やり取り中の書類" count={pendingDocuments.length}>
        <div className="field-grid" style={{ marginBottom: 10 }}>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            日付
            <input
              type="date"
              value={docForm.date}
              onChange={(e) => setDocForm((f) => ({ ...f, date: e.target.value }))}
              style={inputStyle}
            />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            書類名
            <input
              type="text"
              value={docForm.title}
              placeholder="例: 4 月度 試算表"
              onChange={(e) => setDocForm((f) => ({ ...f, title: e.target.value }))}
              style={{ ...inputStyle, width: 220 }}
            />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            方向
            <select
              value={docForm.direction}
              onChange={(e) => setDocForm((f) => ({ ...f, direction: e.target.value as ShigyoDocument['direction'] }))}
              style={{ ...inputStyle, width: 110 }}
            >
              {DOCUMENT_DIRECTIONS.map((d) => (
                <option key={d} value={d}>{d === 'sent' ? '送付' : '受領'}</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => void submit.run(onAddDocument)} disabled={submit.busy}>＋ 書類を記録</button>
        </div>
        {docError && <div style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 8 }}>{docError}</div>}
        {pendingDocuments.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>未処理の書類はありません — 上のフォームから記録できます</div>
        ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>方向</th>
                <th style={thStyle}>タイトル</th>
                <th style={thNum}>日付</th>
                <th style={thStyle} />
              </tr>
            </thead>
            <tbody>
              {pendingDocuments.map((d) => (
                <tr key={d.rowId}>
                  <td style={tdStyle}>{d.direction === 'sent' ? '📤 送付' : '📥 受領'}</td>
                  <td style={tdStyle}>{displayField(d.title, MAX_DOCUMENT_TITLE_CHARS)}</td>
                  <td style={tdNum}>{displayField(d.date)}</td>
                  <td style={tdStyle}>
                    <span style={{ display: 'inline-flex', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => navigateTo('docstudio', { query: d.title })}
                        title="書類スタジオの書式検索にこの題名を入れて開きます"
                        style={{ fontSize: 11 }}
                      >
                        書類スタジオで探す →
                      </button>
                      {d.user && (
                        <button type="button" onClick={() => fireReported(documentsCol.remove(d.rowId))} style={{ fontSize: 11, color: 'var(--danger)' }}>
                          削除
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      </div>

      <div {...panel('scope')}>
      {profile != null && (
        <Section title="担当領域 (事業仕分け)" count={profile.duties.length}>
          <div style={{ fontSize: 12, color: 'var(--text)', marginBottom: 6, lineHeight: 1.6 }}>
            {profile.summary}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            <span
              style={{
                fontSize: 11,
                border: '1px solid var(--border)',
                borderRadius: 999,
                padding: '2px 10px',
                color: 'var(--text-mute)',
              }}
            >
              根拠法: {profile.law}
            </span>
            <span
              title={profile.exclusive}
              style={{
                fontSize: 11,
                border: '1px solid var(--info)',
                borderRadius: 999,
                padding: '2px 10px',
                color: 'var(--info)',
                cursor: 'help',
              }}
            >
              独占業務: {exclusiveSummary(profile.exclusive)}
            </span>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
              gap: 10,
            }}
          >
            {profile.duties.map((duty) => (
              <div
                key={duty.title}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, justifyContent: 'space-between' }}>
                  <div style={{ fontSize: 12, fontWeight: 600 }}>{duty.title}</div>
                  <span
                    title={
                      duty.scope === 'exclusive'
                        ? 'この士業の独占業務 — 無資格者が業として行うことは士業法で制限されます'
                        : '独占業務ではありませんが、この士業の専門性で頼るのが定石の領域です'
                    }
                    style={{
                      flex: 'none',
                      fontSize: 10,
                      border: `1px solid ${duty.scope === 'exclusive' ? 'var(--danger)' : 'var(--border)'}`,
                      borderRadius: 999,
                      padding: '1px 8px',
                      color: duty.scope === 'exclusive' ? 'var(--danger)' : 'var(--text-mute)',
                      cursor: 'help',
                    }}
                  >
                    {duty.scope === 'exclusive' ? '独占業務' : '専門相談'}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.55, flex: 1 }}>
                  {duty.desc}
                </div>
                {duty.link != null && (
                  <div>
                    <button
                      type="button"
                      onClick={() => navigateTo(duty.link!.serviceId)}
                      style={{ fontSize: 11 }}
                    >
                      {duty.link.label} を開く →
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}

      {profile != null && docs.length > 0 && (
        <Section title="書類スタジオで作る書類" count={docs.length}>
          <div style={{ fontSize: 12, color: 'var(--text)', marginBottom: 8, lineHeight: 1.6 }}>
            書類スタジオで作れる書類のうち、この士業が担当する書式です。「主担当」はこの士業が主に担う書類、
            「副担当」は主担当を支える形で関わる書類で、担当の根拠も併せて出しています。
            自社の分は書類スタジオで作れます (開くと書式ごとの事業仕分けと注意点が出ます)。
            計算書類は経営サマリーの数値から組めます。
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {docs.some((d) => d.doc === 'kessan') && (
              <button
                type="button"
                className="primary"
                onClick={() => navigateTo('docstudio', { doc: 'kessan', action: 'import-overview' })}
                style={{ fontSize: 12 }}
              >
                経営サマリーの数値から計算書類を作る →
              </button>
            )}
            <button type="button" onClick={() => navigateTo('overview')} style={{ fontSize: 12 }}>
              経営サマリーを開く →
            </button>
            <button type="button" onClick={() => navigateTo('overview', { action: 'bank-sheet' })} style={{ fontSize: 12 }}>
              金融機関等提出用の書面を開く →
            </button>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle} data-shigyo-docs>
              <thead>
                <tr>
                  <th style={thStyle}>書類</th>
                  <th style={thStyle}>この士業との関わり</th>
                  <th style={thStyle}>自社分</th>
                  <th style={thStyle}>担当</th>
                  <th style={thStyle}></th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.doc}>
                    <td style={tdStyle}>{d.label}</td>
                    <td style={tdStyle}>{d.relation === 'exclusive' ? '他人のために業として行うと独占業務' : '相談先'}</td>
                    <td style={tdStyle}>{d.ownUse === 'ok' ? '自社で作れる' : '自社で作れる (手順に注意)'}</td>
                    <td style={tdStyle}>
                      <span
                        title={d.role === 'primary' ? 'この士業が主に担う書類' : '主担当の士業を支える形で関わる書類'}
                        style={{
                          fontSize: 10,
                          border: `1px solid ${d.role === 'primary' ? 'var(--info)' : 'var(--border)'}`,
                          borderRadius: 999,
                          padding: '1px 8px',
                          color: d.role === 'primary' ? 'var(--info)' : 'var(--text-mute)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {d.role === 'primary' ? '主担当' : '副担当'}
                      </span>
                      <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.55, marginTop: 4 }}>
                        {d.cat !== '' && <span>{d.cat} — </span>}
                        {d.basis}
                      </div>
                    </td>
                    <td style={tdStyle}>
                      <button type="button" onClick={() => navigateTo('docstudio', { doc: d.doc })} style={{ fontSize: 11 }}>
                        書類スタジオで開く →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {others.length > 0 && (
        <Section title="他の士業に相談" count={others.length}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {others.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => navigateTo(p.id)}
                title={p.summary}
                style={{ fontSize: 12 }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </Section>
      )}
      </div>
    </div>
  );
}
