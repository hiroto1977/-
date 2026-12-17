/**
 * 履歴書 (2026-12-17 · 利用者の依頼「履歴書作成アプリを作って」「全ての欄を任意で増減出来る仕様にして」)。
 *
 * 自分の履歴書を書いて、紙 (A4) に刷る画面。初めに並ぶ欄は厚生労働省の履歴書様式例 (2021 年 4 月) に合わせる ——
 * 性別は任意、通勤時間・扶養家族の数・配偶者の欄は初めは置かない。写真は刷らず、はる位置だけを紙に出す。
 * **どの欄も外せて、名前を付けた欄を足せる**。学歴・職歴・免許・資格は行を増やせる。応募先ごとに控えを分けて保存できる。
 *
 * 読み取りと紙の組み立ては `data/resume.ts` の純関数で、ここは入力と描画だけ。
 * 履歴書は端末の record store に在り、送信しない。
 */
import { Fragment, useMemo, useState, type CSSProperties } from 'react';
import { Section } from '../components/StatusBar';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { fireReported } from '../data/deviceStoreFailure';
import { changedRecordNote, readRecordsNow, vanishedRecordNote } from '../data/readCollectionNow';
import { displayField } from '../../shared/apiResponse';
import { localIsoDate } from '../../shared/localDate';
import { ERA_LABEL, ERA_STYLES, type EraStyle } from '../../shared/bankFormat';
import { RESUME_FORM_NOTES, RESUME_GENDER_NOTE, RESUME_PHOTO_LINES } from '../../shared/resumeGuide';
import { printDocument } from '../data/printDocument';
import {
  MAX_RESUME_EXTRAS,
  MAX_RESUME_EXTRA_LABEL_CHARS,
  MAX_RESUME_EXTRA_TEXT_CHARS,
  MAX_RESUME_LINE_CHARS,
  RESUMES_COLLECTION,
  RESUME_LISTS,
  RESUME_SECTIONS,
  RESUME_TEXT_FIELDS,
  ageOn,
  emptyResumeForm,
  findSavedResume,
  parseResume,
  resumeBlanks,
  resumeFromStored,
  resumeListName,
  resumePaper,
  sameResume,
  type Resume,
  type ResumeExtra,
  type ResumeForm,
  type ResumeLine,
  type ResumeListField,
  type ResumePaperRow,
  type ResumeSectionKey,
  type ResumeTextKey,
} from '../data/resume';

const INPUT: CSSProperties = {
  padding: '6px 8px',
  border: '1px solid var(--control-border)',
  borderRadius: 6,
  background: 'var(--panel)',
  color: 'var(--text)',
  fontSize: 13,
  minHeight: 24,
  minWidth: 0,
};
const LABEL: CSSProperties = { fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 };
const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 8, marginBottom: 8 };
const ROW: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  alignItems: 'center',
  padding: '6px 0',
  borderBottom: '1px solid var(--border)',
  fontSize: 13,
};
const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
const GROUP: CSSProperties = { fontSize: 13, fontWeight: 600, margin: '12px 0 6px' };
const CHECK: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 24, fontSize: 13 };

/** 欄の呼び名と長さの天井。 */
const FIELD = Object.fromEntries(RESUME_TEXT_FIELDS.map((f) => [f.key, f])) as Readonly<Record<ResumeTextKey, (typeof RESUME_TEXT_FIELDS)[number]>>;

/** 行の例 (欄に薄く出す)。 */
const LINE_EXAMPLE: Readonly<Record<ResumeListField['key'], string>> = {
  education: '例: ○○高等学校 卒業',
  work: '例: 株式会社○○ 入社',
  licenses: '例: 普通自動車第一種運転免許 取得',
};

/** 紙の表 (年・月・内容)。 */
function PaperTable({ title, rows, mark }: { title: string; rows: readonly ResumePaperRow[]; mark: 'history' | 'licenses' }) {
  return (
    <table className="bank-table resume-history" data-resume-table={mark}>
      <colgroup>
        <col className="resume-col-year" />
        <col className="resume-col-month" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th>年</th>
          <th>月</th>
          <th>{title}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} data-kind={r.kind}>
            <td className="resume-ym">{r.year}</td>
            <td className="resume-ym">{r.month}</td>
            <td className="resume-text">{displayField(r.text, MAX_RESUME_LINE_CHARS)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * 履歴書の紙 (印刷する)。氏名・住所・学歴・職歴の表 → 免許・資格と字を書く箱の順。学歴・職歴の表は 26 行で、
 * 1 枚目から 2 枚目へ続く (改ページは決め打ちにせず、紙の流れに任せる)。外した欄は出さない。
 */
function ResumeSheet({ form, saved, onClose }: { form: ResumeForm; saved: boolean; onClose: () => void }) {
  const paper = useMemo(() => resumePaper(form), [form]);
  const blanks = useMemo(() => resumeBlanks(form), [form]);
  const both = paper.birth !== null && paper.gender !== null;
  const wide = both ? 3 : 1;
  const top = paper.kana !== null || paper.name !== null || paper.birth !== null || paper.gender !== null;
  /** 住所の表に、右の列 (電話) が在るか。 */
  const side = paper.tel !== null || paper.contact !== null;
  const tel =
    paper.tel === null
      ? null
      : paper.tel.lines.map((line, i) => (
          <Fragment key={i}>
            {i > 0 && <br />}
            {line}
          </Fragment>
        ));
  return (
    <div data-resume-sheet>
      <div className="bank-toolbar">
        <div className="bank-toolbar-row">
          <button type="button" data-resume-sheet-close onClick={onClose}>
            ← 履歴書の入力へ戻る
          </button>
          <button type="button" className="primary" data-resume-print onClick={() => printDocument()}>
            印刷 / 文書ファイル (PDF) に保存
          </button>
        </div>
        <span className="bank-hint">
          A4 の紙に刷ります。写真は刷りません —— 刷った紙の「写真をはる位置」に、自分ではってください。
          {!saved && ' いま開いている内容は、まだ保存していません。'}
        </span>
        {blanks.length > 0 && (
          <span className="bank-hint" data-resume-blanks>
            空いている欄: {blanks.join(' / ')} (空けたまま刷って、手で書くこともできます)
          </span>
        )}
      </div>
      <div className="bank-sheet resume-sheet">
        <div className="resume-page" data-resume-page="1">
          <h1>履歴書</h1>
          {paper.asOf !== null && (
            <p className="resume-asof" data-resume-asof>
              {paper.asOf}
            </p>
          )}
          {(top || paper.photo) && (
            <div className="resume-top">
              {top && (
                <table className="bank-table" data-resume-table="top">
                  <colgroup>
                    <col className="resume-col-label" />
                    <col />
                    {both && <col className="resume-col-side-label" />}
                    {both && <col className="resume-col-side" />}
                  </colgroup>
                  <tbody>
                    {paper.kana !== null && (
                      <tr>
                        <th>ふりがな</th>
                        <td className="resume-kana" colSpan={wide} data-resume-kana>
                          {paper.kana}
                        </td>
                      </tr>
                    )}
                    {paper.name !== null && (
                      <tr>
                        <th>氏名</th>
                        <td className="resume-name" colSpan={wide} data-resume-name>
                          {paper.name}
                        </td>
                      </tr>
                    )}
                    {(paper.birth !== null || paper.gender !== null) && (
                      <tr>
                        {paper.birth !== null && <th>生年月日</th>}
                        {paper.birth !== null && <td data-resume-birth>{paper.birth}</td>}
                        {paper.gender !== null && <th>※性別</th>}
                        {paper.gender !== null && (
                          <td className="resume-gender" data-resume-gender>
                            {paper.gender}
                          </td>
                        )}
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
              {paper.photo && (
                <div className="resume-photo" data-resume-photo>
                  <span>写真をはる位置</span>
                  {RESUME_PHOTO_LINES.map((line) => (
                    <span key={line}>{line}</span>
                  ))}
                </div>
              )}
            </div>
          )}
          {(paper.address !== null || side) && (
            <table className="bank-table" data-resume-table="address">
              <colgroup>
                <col className="resume-col-label" />
                <col />
                {side && <col className="resume-col-side-label" />}
                {side && <col className="resume-col-side" />}
              </colgroup>
              <tbody>
                {paper.address !== null && (
                  <tr>
                    <th>ふりがな</th>
                    <td className="resume-kana" colSpan={tel === null && side ? 3 : 1}>
                      {paper.address.kana}
                    </td>
                    {paper.tel !== null && <th rowSpan={2}>{paper.tel.label}</th>}
                    {paper.tel !== null && (
                      <td className="resume-side" rowSpan={2} data-resume-tel>
                        {tel}
                      </td>
                    )}
                  </tr>
                )}
                {paper.address !== null && (
                  <tr>
                    <th>現住所</th>
                    <td className="resume-addr" colSpan={tel === null && side ? 3 : 1} data-resume-address>
                      {paper.address.zip}
                      <br />
                      {paper.address.text}
                    </td>
                  </tr>
                )}
                {paper.address === null && paper.tel !== null && (
                  <tr>
                    <th>{paper.tel.label}</th>
                    <td colSpan={3} data-resume-tel>
                      {tel}
                    </td>
                  </tr>
                )}
                {paper.contact !== null && (
                  <tr>
                    <th>ふりがな</th>
                    <td className="resume-kana">{paper.contact.kana}</td>
                    <th rowSpan={2}>電話</th>
                    <td className="resume-side" rowSpan={2}>
                      {paper.contact.phone}
                    </td>
                  </tr>
                )}
                {paper.contact !== null && (
                  <tr>
                    <th>連絡先</th>
                    <td className="resume-addr" data-resume-contact>
                      {paper.contact.zip} <small>(現住所以外に連絡を希望する場合のみ記入)</small>
                      <br />
                      {paper.contact.text}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
          {paper.history !== null && <PaperTable title={paper.history.title} rows={paper.history.rows} mark="history" />}
        </div>
        {paper.second && (
          <div className="resume-page" data-resume-page="2">
            {paper.licenses !== null && <PaperTable title="免許・資格" rows={paper.licenses} mark="licenses" />}
            {paper.boxes.map((box, i) => (
              <table key={i} className="bank-table resume-box" data-size={box.size} data-resume-box={i + 1}>
                <thead>
                  <tr>
                    <th>{displayField(box.title, 80)}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{displayField(box.text, MAX_RESUME_EXTRA_TEXT_CHARS)}</td>
                  </tr>
                </tbody>
              </table>
            ))}
          </div>
        )}
        {paper.gender !== null && (
          <p className="bank-caption" data-resume-gender-note>
            {RESUME_GENDER_NOTE}
          </p>
        )}
      </div>
    </div>
  );
}

export function ResumePage() {
  const today = localIsoDate();
  const col = useCollection<Resume>(RESUMES_COLLECTION);
  const [form, setForm] = useState<ResumeForm>(() => emptyResumeForm(today));
  /** 直している控え (一覧から開いた・保存したばかりの 1 通)。null なら、保存は新しい控えになる。 */
  const [editing, setEditing] = useState<{ readonly id: string; readonly base: Resume } | null>(null);
  const [paper, setPaper] = useState<{ readonly form: ResumeForm; readonly saved: boolean } | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [undo, setUndo] = useState<Resume | null>(null);
  const submit = useSubmitGuard();
  const rows = useMemo(() => [...col.records].sort((a, b) => b.updatedAt - a.updatedAt), [col.records]);
  const age = ageOn(form.birth, form.asOf);
  /** その欄を入れているか (外していないか)。 */
  const on = (key: ResumeSectionKey): boolean => !form.hidden.includes(key);

  const set = (patch: Partial<ResumeForm>): void => setForm((f) => ({ ...f, ...patch }));
  const setLine = (list: ResumeListField, i: number, patch: Partial<ResumeLine>): void =>
    set({ [list.key]: form[list.key].map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const setExtra = (i: number, patch: Partial<ResumeExtra>): void => set({ extras: form.extras.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const toggle = (key: ResumeSectionKey): void => set({ hidden: on(key) ? [...form.hidden, key] : form.hidden.filter((k) => k !== key) });

  /** 入力を検めて返す。読めなければ理由を出して null。 */
  function parsed(): Resume | null {
    try {
      const r = parseResume(form);
      setError(undefined);
      return r;
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
      setNotice(undefined);
      return null;
    }
  }

  /** 保存する。一覧から開いた控えは上書きし (`asNew` なら別の控えにする)、そうでなければ新しい控えにする。 */
  async function onSave(asNew: boolean) {
    const r = parsed();
    if (r === null) return;
    setUndo(null);
    const name = resumeListName(r);
    if (editing !== null && !asNew) {
      const result = await col.editIfUnchanged(editing.id, editing.base, r);
      if (result.status === 'changed') {
        // 開いた後に別の画面で書き換えられていた —— 書かずに言い、入力を残す。比べる基準を今の行へ移す。
        setEditing({ id: editing.id, base: result.current.data });
        setNotice(undefined);
        setError(changedRecordNote('直していた履歴書', '入力は残してあります。このまま上書きするなら、もう一度「保存する」を押してください。'));
        return;
      }
      if (result.status === 'vanished') {
        // 直す相手が消えていた —— 入力は残し、消された控えを黙って作り直さない。
        setEditing(null);
        setNotice(undefined);
        setError(vanishedRecordNote('直していた履歴書', '入力は残してあります。新しい控えとして入れるなら、もう一度「保存する」を押してください。'));
        return;
      }
      setEditing({ id: editing.id, base: r });
      setNotice(`「${name}」を保存し直しました。`);
      return;
    }
    await col.add(r);
    // 続けて直したときに同じ控えを上書きできるよう、いま入れた行を保管層から探す。
    const now = await readRecordsNow<Resume>(RESUMES_COLLECTION);
    const id = now === null ? null : findSavedResume(now, r);
    setEditing(id === null ? null : { id, base: r });
    setNotice(`「${name}」を保存しました。`);
  }

  function onOpenPaper() {
    const r = parsed();
    if (r === null) return;
    setNotice(undefined);
    setPaper({ form: r, saved: editing !== null && sameResume(editing.base, r) });
  }

  /** 一覧の「開く」: その控えを入力欄へ読み込む。 */
  function onOpen(id: string, stored: Resume) {
    setForm(resumeFromStored(stored));
    setEditing({ id, base: stored });
    setError(undefined);
    setUndo(null);
    setNotice(`「${resumeListName(stored)}」を開きました。`);
  }

  function onNew() {
    setForm(emptyResumeForm(today));
    setEditing(null);
    setError(undefined);
    setNotice(undefined);
    setUndo(null);
  }

  async function onRemove(id: string, stored: Resume) {
    await col.remove(id);
    if (editing !== null && editing.id === id) setEditing(null);
    setError(undefined);
    setUndo(stored);
    setNotice(`「${resumeListName(stored)}」を消しました。`);
  }

  async function onUndo(stored: Resume) {
    await col.add(stored);
    setUndo(null);
    setNotice(`「${resumeListName(stored)}」を元に戻しました。`);
  }

  const field = (key: ResumeTextKey, placeholder?: string) => (
    <label style={LABEL}>
      {FIELD[key].label}
      <input style={INPUT} aria-label={FIELD[key].label} placeholder={placeholder} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  const area = (key: ResumeTextKey, rowsCount: number) => (
    <label style={{ ...LABEL, marginBottom: 8 }}>
      {FIELD[key].label} ({FIELD[key].max} 文字まで)
      <textarea
        style={{ ...INPUT, resize: 'vertical', fontFamily: 'inherit' }}
        aria-label={FIELD[key].label}
        rows={rowsCount}
        value={form[key]}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </label>
  );

  return (
    <div>
      {paper !== null && <ResumeSheet form={paper.form} saved={paper.saved} onClose={() => setPaper(null)} />}
      {/* 紙を開いている間も画面は描いたまま隠す (打ちかけの入力を失わない・印刷にも出ない)。 */}
      <div hidden={paper !== null}>
        <p style={{ ...NOTE, fontSize: 13 }}>
          自分の履歴書を書いて、A4 の紙に刷る画面です。欄は外したり足したりできます。書いた内容はこの端末の中にだけ残し、送信しません。
        </p>
        <Section title="履歴書を書く">
          <details data-resume-notes style={{ marginBottom: 8 }}>
            <summary style={{ fontSize: 12, color: 'var(--text-mute)', minHeight: 24 }}>この履歴書の様式について</summary>
            <ul style={{ ...NOTE, paddingLeft: 18 }}>
              {RESUME_FORM_NOTES.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </details>
          <p data-resume-editing style={NOTE}>
            {editing === null ? '新しい履歴書を書いています。' : `保存した控え「${resumeListName(editing.base)}」を直しています。`}
          </p>
          <div style={GRID}>
            {field('title', '例: A社 営業職')}
            <label style={LABEL}>
              年の書き方
              <select style={INPUT} aria-label="年の書き方" value={form.era} onChange={(e) => set({ era: e.target.value as EraStyle })}>
                {ERA_STYLES.map((e) => (
                  <option key={e} value={e}>
                    {ERA_LABEL[e]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p style={NOTE}>控えの名前は、保存した一覧で見分けるための名前です (紙には刷りません)。</p>

          <div style={GROUP} data-resume-section-count>
            入れる欄を選ぶ ({RESUME_SECTIONS.length - form.hidden.length} / {RESUME_SECTIONS.length})
          </div>
          <p style={NOTE}>印を外した欄は、入力欄と紙から外れます。外したまま保存すると、その欄に書いた内容も消えます。</p>
          <div data-resume-sections style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', marginBottom: 8 }}>
            {RESUME_SECTIONS.map((s) => (
              <label key={s.key} style={CHECK}>
                <input type="checkbox" data-resume-section={s.key} aria-label={`「${s.label}」の欄を入れる`} checked={on(s.key)} onChange={() => toggle(s.key)} />
                {s.label}
              </label>
            ))}
          </div>

          {(on('asOf') || on('name') || on('kana') || on('birth') || on('gender')) && <div style={GROUP}>氏名・生年月日</div>}
          <div style={GRID}>
            {on('asOf') && (
              <label style={LABEL}>
                記入日
                <input style={INPUT} type="date" aria-label="記入日" value={form.asOf} onChange={(e) => set({ asOf: e.target.value })} />
              </label>
            )}
            {on('name') && field('name')}
            {on('kana') && field('kana')}
            {on('birth') && (
              <label style={LABEL}>
                生年月日
                <input style={INPUT} type="date" aria-label="生年月日" value={form.birth} onChange={(e) => set({ birth: e.target.value })} />
              </label>
            )}
            {on('gender') && field('gender', '任意 (書かなくても構いません)')}
          </div>
          {on('birth') && (
            <p data-resume-age style={NOTE}>
              {age === null || !on('asOf') ? '生年月日と記入日を入れると、満年齢を出します。' : `満 ${age} 歳 (記入日の時点)`}
            </p>
          )}
          {(on('address') || on('phone') || on('email')) && <div style={GROUP}>現住所・電話</div>}
          <div style={GRID}>
            {on('address') && field('zip', '例: 100-0001')}
            {on('address') && field('address')}
            {on('address') && field('addressKana')}
            {on('phone') && field('phone')}
            {on('email') && field('email', '様式例に無い欄 (書いたときだけ刷ります)')}
          </div>
          {on('contact') && <div style={GROUP}>連絡先 (現住所以外に連絡を希望する場合のみ)</div>}
          {on('contact') && (
            <div style={GRID}>
              {field('contactZip')}
              {field('contactAddress')}
              {field('contactAddressKana')}
              {field('contactPhone')}
            </div>
          )}
          {RESUME_LISTS.filter((list) => on(list.key)).map((list) => (
            <div key={list.key} data-resume-list={list.key}>
              <div style={GROUP}>
                {list.label} ({form[list.key].length} 行)
              </div>
              {list.key === 'work' && <p style={NOTE}>職歴が無いときは、年月を空けて「なし」と書いた行を足してください。</p>}
              {form[list.key].map((line, i) => (
                <div key={i} data-resume-line style={{ ...ROW, borderBottom: 'none', padding: '2px 0' }}>
                  <input
                    style={{ ...INPUT, width: 150 }}
                    type="month"
                    aria-label={`${list.label} ${i + 1} 行目の年月`}
                    value={line.ym}
                    onChange={(e) => setLine(list, i, { ym: e.target.value })}
                  />
                  <input
                    style={{ ...INPUT, flex: '1 1 180px' }}
                    aria-label={`${list.label} ${i + 1} 行目の内容`}
                    placeholder={LINE_EXAMPLE[list.key]}
                    value={line.text}
                    onChange={(e) => setLine(list, i, { text: e.target.value })}
                  />
                  <button
                    type="button"
                    className="ghost"
                    aria-label={`${list.label} ${i + 1} 行目を消す`}
                    onClick={() => set({ [list.key]: form[list.key].filter((_, j) => j !== i) })}
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="ghost"
                data-resume-add-line={list.key}
                disabled={form[list.key].length >= list.max}
                onClick={() => set({ [list.key]: [...form[list.key], { ym: '', text: '' }] })}
              >
                ＋ {list.label}の行を足す
              </button>
            </div>
          ))}
          {(on('motivation') || on('wishes')) && <div style={GROUP}>志望の動機・本人の希望</div>}
          {on('motivation') && area('motivation', 5)}
          {on('wishes') && area('wishes', 3)}

          <div data-resume-extras>
            <div style={GROUP}>足した欄 ({form.extras.length} 個)</div>
            <p style={NOTE}>
              初めに並んでいない欄を、名前を付けて足せます (例: 趣味・特技、自己紹介、賞罰)。{MAX_RESUME_EXTRAS} 個まで。紙では、本人希望記入欄の後ろに並びます。
              名前だけ書いて中身を空けると、手で書く欄になります。
            </p>
            {form.extras.map((x, i) => (
              <div key={i} data-resume-extra style={{ ...ROW, borderBottom: 'none', alignItems: 'flex-start', padding: '2px 0' }}>
                <input
                  style={{ ...INPUT, width: 170 }}
                  aria-label={`足した欄 ${i + 1} の名前`}
                  placeholder={`欄の名前 (${MAX_RESUME_EXTRA_LABEL_CHARS} 文字まで)`}
                  value={x.label}
                  onChange={(e) => setExtra(i, { label: e.target.value })}
                />
                <textarea
                  style={{ ...INPUT, flex: '1 1 180px', resize: 'vertical', fontFamily: 'inherit' }}
                  aria-label={`足した欄 ${i + 1} の内容`}
                  rows={2}
                  value={x.text}
                  onChange={(e) => setExtra(i, { text: e.target.value })}
                />
                <button
                  type="button"
                  className="ghost"
                  aria-label={`足した欄 ${i + 1} を消す`}
                  onClick={() => set({ extras: form.extras.filter((_, j) => j !== i) })}
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              className="ghost"
              data-resume-add-extra
              disabled={form.extras.length >= MAX_RESUME_EXTRAS}
              onClick={() => set({ extras: [...form.extras, { label: '', text: '' }] })}
            >
              ＋ 欄を足す
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
            <button type="button" className="primary" data-resume-save disabled={submit.busy} onClick={() => fireReported(submit.run(() => onSave(false)))}>
              保存する
            </button>
            {editing !== null && (
              <button type="button" data-resume-save-as-new disabled={submit.busy} onClick={() => fireReported(submit.run(() => onSave(true)))}>
                別の控えとして保存する
              </button>
            )}
            <button type="button" data-resume-open-sheet onClick={onOpenPaper}>
              紙を開く (印刷)
            </button>
            <button type="button" className="ghost" data-resume-new onClick={onNew}>
              新しく書く
            </button>
          </div>
          {error !== undefined && (
            <p role="alert" data-resume-error style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>
              {error}
            </p>
          )}
          {notice !== undefined && (
            <p role="status" data-resume-notice style={{ color: 'var(--success)', fontSize: 12, marginTop: 8 }}>
              {notice}{' '}
              {undo !== null && (
                <button type="button" className="ghost" data-resume-undo disabled={submit.busy} onClick={() => fireReported(submit.run(() => onUndo(undo)))}>
                  元に戻す
                </button>
              )}
            </p>
          )}
        </Section>
        <Section title="保存した履歴書" count={rows.length}>
          {rows.length === 0 ? (
            <p data-resume-empty style={NOTE}>
              まだ保存した履歴書がありません。
            </p>
          ) : (
            <div data-resume-saved>
              {rows.map((r) => {
                const name = resumeListName(r.data);
                const asOf = resumeFromStored(r.data).asOf;
                return (
                  <div key={r.id} data-resume-row style={ROW}>
                    <strong>{name}</strong>
                    <span style={{ color: 'var(--text-mute)' }}>{asOf === '' ? '記入日なし' : `記入日 ${asOf}`}</span>
                    <button type="button" data-resume-open onClick={() => onOpen(r.id, r.data)}>
                      開く
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      aria-label={`履歴書「${name}」を消す`}
                      disabled={submit.busy}
                      onClick={() => fireReported(submit.run(() => onRemove(r.id, r.data)))}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
