/**
 * 毎日の点検 (2026-12-16 · 利用者の依頼「どんな事業にも連携出来る汎用性の高いアプリ」の続き)。
 *
 * 点検の項目を自分で決め、日ごとに「確かめた / 確かめなかった」を残す画面。開店前・閉店後・作業の前後など、
 * どの事業でも使える。**項目はアプリが決めない** (例は押すと足せるだけ)。
 *
 * 計算と読み取りは `data/dailyChecks.ts` の純関数で、ここは入力と描画だけ。記録は端末の record store に在り、送信しない。
 */
import { useMemo, useState, type CSSProperties } from 'react';
import { Section } from '../components/StatusBar';
import { RowWindowMore } from '../components/RowWindowMore';
import { YearPick } from '../components/YearPick';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { useYearWindow } from '../data/useYearWindow';
import { fireReported } from '../data/deviceStoreFailure';
import { readRecordsNow, unreadableForJudgementNote } from '../data/readCollectionNow';
import { displayField } from '../../shared/apiResponse';
import { localIsoDate } from '../../shared/localDate';
import { DAILY_CHECK_EXAMPLES } from '../../shared/dailyChecksGuide';
import { printDocument } from '../data/printDocument';
import {
  DAILY_CHECK_ITEMS_COLLECTION,
  DAILY_CHECK_LOGS_COLLECTION,
  MAX_CHECK_ITEMS,
  MAX_CHECK_ITEM_CHARS,
  MAX_CHECK_NOTE_CHARS,
  checkItemLabels,
  checkMonthReview,
  checkSheet,
  sheetColumnGroups,
  hasCheckLogOn,
  missedChecks,
  parseCheckItem,
  parseCheckLog,
  storedChecks,
  WEEKDAY_LABELS,
  type CheckItem,
  type CheckLog,
} from '../data/dailyChecks';
import { loadDailyCheckRest, saveDailyCheckRest, toggleClosedWeekday } from '../data/dailyCheckRestStore';

/** 一覧を絞る年を読む日付 (`useYearWindow` へ渡す)。 */
const dateOfRow = (r: { readonly data: { readonly date?: unknown } }): unknown => r.data.date;

const INPUT: CSSProperties = {
  padding: '6px 8px',
  border: '1px solid var(--control-border)',
  borderRadius: 6,
  background: 'var(--panel)',
  color: 'var(--text)',
  fontSize: 13,
  minHeight: 24,
};
const LABEL: CSSProperties = { fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 };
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

/**
 * 1 か月の記録用紙 (印刷する)。項目の名前は番号を付けて上に並べ、表の列は番号だけにする (項目が多くても A4 に収まるように)。
 * 自分で保管層を購読する (開いている間に別の所で足された記録も出る)。事業所の名前と確認者は保存せず、紙に書く欄。
 */
function CheckSheetPanel({ month, onClose }: { month: string; onClose: () => void }) {
  const itemsCol = useCollection<CheckItem>(DAILY_CHECK_ITEMS_COLLECTION);
  const logsCol = useCollection<CheckLog>(DAILY_CHECK_LOGS_COLLECTION);
  const labels = useMemo(
    () => checkItemLabels([...itemsCol.records].sort((a, b) => a.createdAt - b.createdAt).map((r) => r.data)),
    [itemsCol.records],
  );
  const data = useMemo(() => logsCol.records.map((r) => r.data), [logsCol.records]);
  const sheet = useMemo(() => checkSheet(month, data, labels), [month, data, labels]);
  const review = useMemo(() => checkMonthReview(data).months.find((m) => m.month === month) ?? null, [month, data]);
  const groups = sheetColumnGroups(sheet === null ? 0 : sheet.columns.length);
  return (
    <div data-daily-check-sheet={month}>
      <div className="bank-toolbar">
        <div className="bank-toolbar-row">
          <button type="button" data-daily-check-sheet-close onClick={onClose}>
            ← 毎日の点検へ戻る
          </button>
          <button type="button" className="primary" data-daily-check-print onClick={() => printDocument()}>
            印刷 / 文書ファイル (PDF) に保存
          </button>
        </div>
        <span className="bank-hint">記録の無い日も行を残しています (手で書き足せます)。事業所の名前と確認者は保存せず、紙に書く欄です。</span>
      </div>
      {sheet === null ? (
        <p role="alert" style={NOTE}>
          月が読めないため、記録用紙を作れません。
        </p>
      ) : (
        <div className="bank-sheet food-sheet">
          <h1>毎日の点検の記録</h1>
          <p className="bank-sheet-sub">
            {Number(month.slice(0, 4))}年{Number(month.slice(5, 7))}月
          </p>
          <table className="bank-meta">
            <tbody>
              <tr>
                <th>事業所</th>
                <td />
                <th>確認者</th>
                <td />
              </tr>
            </tbody>
          </table>
          <p className="bank-caption" data-daily-check-sheet-legend>
            {sheet.columns.length === 0
              ? '点検の項目がありません。'
              : `点検の項目: ${sheet.columns.map((label, i) => `${i + 1} ${displayField(label, MAX_CHECK_ITEM_CHARS)}`).join(' / ')}`}
          </p>
          {/* 列が多い月 (月の途中で項目を入れ替えた月) は、表を分ける —— 1 つの表に並べると紙の幅を超える。
              「気づいたこと」は最初の表にだけ置く。 */}
          {groups.map((g, gi) => (
            <div key={g.start} data-daily-check-sheet-table={gi + 1}>
              {groups.length > 1 && (
                <p className="bank-caption" data-daily-check-sheet-part>
                  項目 {g.start + 1}〜{g.start + g.count} (表 {gi + 1} / {groups.length})
                </p>
              )}
              <table className="bank-table food-sheet-table">
                <thead>
                  <tr>
                    <th>日</th>
                    {sheet.columns.slice(g.start, g.start + g.count).map((label, i) => (
                      <th key={label}>{g.start + i + 1}</th>
                    ))}
                    {gi === 0 && <th>気づいたこと</th>}
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.map((r, i) => (
                    <tr key={`${r.date}-${i}`} data-daily-check-sheet-row={r.date} data-recorded={r.recorded ? 'yes' : 'no'}>
                      <td>{Number(r.date.slice(8))}</td>
                      {r.marks.slice(g.start, g.start + g.count).map((mk, j) => (
                        <td key={j}>{mk}</td>
                      ))}
                      {gi === 0 && <td className="food-sheet-note">{displayField(r.note, MAX_CHECK_NOTE_CHARS)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          <p className="bank-caption">○ = 確かめた・× = 確かめなかった・空欄 = その日の記録にその項目が無い (記録の無い日は手で書く欄)。</p>
          <h2>毎月の振り返り</h2>
          <p className="bank-caption" data-daily-check-sheet-review>
            {review === null
              ? 'この月の記録はありません。'
              : `記録 ${review.days} 日・` +
                (review.missed.length === 0 ? '確かめなかった項目なし' : `確かめなかった日: ${review.missed.map((x) => `${x.label} ${x.days} 日`).join('・')}`)}
          </p>
          <table className="bank-meta food-sheet-review">
            <tbody>
              <tr>
                <th>続いている問題と、その原因</th>
                <td />
              </tr>
              <tr>
                <th>直したこと・来月気をつけること</th>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function DailyChecksPage() {
  const today = localIsoDate();
  const [sheetMonth, setSheetMonth] = useState<string | null>(null);
  const itemsCol = useCollection<CheckItem>(DAILY_CHECK_ITEMS_COLLECTION);
  const logsCol = useCollection<CheckLog>(DAILY_CHECK_LOGS_COLLECTION);
  // 項目は足した順 (保管層の一覧は新しい順なので並べ直す)。
  const itemRows = useMemo(() => [...itemsCol.records].sort((a, b) => a.createdAt - b.createdAt), [itemsCol.records]);
  const labels = useMemo(() => checkItemLabels(itemRows.map((r) => r.data)), [itemRows]);
  const sortedLogs = useMemo(
    () => [...logsCol.records].sort((a, b) => String(b.data.date).localeCompare(String(a.data.date))),
    [logsCol.records],
  );
  const win = useYearWindow(sortedLogs, dateOfRow);
  const review = useMemo(() => checkMonthReview(logsCol.records.map((r) => r.data)), [logsCol.records]);
  const recordedToday = hasCheckLogOn(today, logsCol.records.map((r) => r.data));

  const [newItem, setNewItem] = useState('');
  const [itemError, setItemError] = useState<string>();
  const [date, setDate] = useState(today);
  const [done, setDone] = useState<readonly string[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const itemSubmit = useSubmitGuard();
  const logSubmit = useSubmitGuard();
  // 定休日 (端末の小さな設定)。その曜日はホームの「今日の点検がまだ」を出さない。
  const [restLoaded] = useState(() => loadDailyCheckRest());
  const [rest, setRest] = useState(restLoaded.rest);
  const [restNote, setRestNote] = useState<string | null>(restLoaded.note);
  function toggleRest(weekday: number): void {
    const next = toggleClosedWeekday(rest, weekday);
    setRest(next);
    const r = saveDailyCheckRest(next);
    setRestNote(r.ok ? null : r.message);
  }

  /** 項目を足す。重複と数の天井は、購読の写しではなく保管層の今で決める (別のタブで足した項目を見落とさない)。 */
  async function addItem(label: string) {
    const now = await readRecordsNow<CheckItem>(DAILY_CHECK_ITEMS_COLLECTION);
    if (now === null) {
      setItemError(unreadableForJudgementNote('項目', '同じ項目が既に在るか'));
      return;
    }
    let parsed: CheckItem;
    try {
      parsed = parseCheckItem({ label }, checkItemLabels(now.map((r) => r.data)));
    } catch (e) {
      setItemError(e instanceof Error ? e.message : '入力エラー');
      return;
    }
    setItemError(undefined);
    await itemsCol.add(parsed);
    setNewItem('');
  }

  async function onRecord() {
    let parsed: CheckLog;
    try {
      parsed = parseCheckLog({ date, checks: labels.map((label) => ({ label, ok: done.includes(label) })), note });
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
      setSaved(undefined);
      return;
    }
    setError(undefined);
    await logsCol.add(parsed);
    setSaved(`${parsed.date} の点検を記録しました。`);
    setDate(today);
    setDone([]);
    setNote('');
  }

  const thisMonth = today.slice(0, 7);
  return (
    <div>
      {sheetMonth !== null && <CheckSheetPanel month={sheetMonth} onClose={() => setSheetMonth(null)} />}
      {/* 記録用紙を開いている間も画面は描いたまま隠す (打ちかけの入力を失わない・印刷にも出ない)。 */}
      <div hidden={sheetMonth !== null}>
      <p style={{ ...NOTE, fontSize: 13 }}>
        開ける前・閉めた後・作業の前後など、毎日確かめることを自分で決めて記録する画面です。記録はこの端末の中にだけ残し、送信しません。
      </p>
      <Section title="今日の点検を記録する">
        <p data-daily-check-today style={{ ...NOTE, color: recordedToday ? 'var(--success)' : 'var(--warning)' }}>
          {recordedToday ? `今日 (${today}) の記録はあります。` : `今日 (${today}) の記録はまだです。`}
        </p>
        {labels.length === 0 ? (
          <p data-daily-check-no-items style={NOTE}>
            まだ項目がありません。下の「点検の項目を決める」で、確かめることを足してください。
          </p>
        ) : (
          <>
            <label style={{ ...LABEL, marginBottom: 8, maxWidth: 200 }}>
              日付
              <input style={INPUT} type="date" aria-label="記録した日" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <div data-daily-check-boxes style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8, fontSize: 13 }}>
              {labels.map((label) => (
                <label key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 24 }}>
                  <input
                    type="checkbox"
                    data-daily-check-box={label}
                    checked={done.includes(label)}
                    onChange={(e) => setDone(e.target.checked ? [...done, label] : done.filter((x) => x !== label))}
                  />
                  {label}
                </label>
              ))}
            </div>
            <label style={{ ...LABEL, marginBottom: 8 }}>
              気づいたこと (任意)
              <input style={INPUT} aria-label="気づいたこと" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <button type="button" className="primary" data-daily-check-record disabled={logSubmit.busy} onClick={() => fireReported(logSubmit.run(onRecord))}>
              記録する
            </button>
            <p style={{ ...NOTE, marginTop: 8 }}>印を付けなかった項目は「確かめなかった」として残ります。</p>
          </>
        )}
        {error !== undefined && (
          <p role="alert" data-daily-check-error style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>
            {error}
          </p>
        )}
        {saved !== undefined && (
          <p role="status" data-daily-check-saved style={{ color: 'var(--success)', fontSize: 12, marginTop: 8 }}>
            {saved}
          </p>
        )}
      </Section>
      <Section title="点検の項目を決める" count={labels.length}>
        <p style={NOTE}>
          項目は {MAX_CHECK_ITEMS} 個まで足せます。このアプリは項目を決めません —— 業界や法令で決まった点検がある事業は、その決まりの項目を入れてください。
          項目を外しても、過去の記録はそのまま残ります。
        </p>
        {itemRows.length > 0 && (
          <div data-daily-check-items>
            {itemRows.map((r) => {
              const label = typeof r.data.label === 'string' ? displayField(r.data.label, MAX_CHECK_ITEM_CHARS) : '(名前が読めません)';
              return (
                <div key={r.id} data-daily-check-item style={ROW}>
                  <span>{label}</span>
                  <button type="button" className="ghost" aria-label={`項目「${label}」を外す`} onClick={() => fireReported(itemsCol.remove(r.id))}>
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end', margin: '8px 0' }}>
          <label style={LABEL}>
            足す項目
            <input style={INPUT} aria-label="足す項目" placeholder="例: 火の元を確かめた" value={newItem} onChange={(e) => setNewItem(e.target.value)} />
          </label>
          <button type="button" data-daily-check-add-item disabled={itemSubmit.busy} onClick={() => fireReported(itemSubmit.run(() => addItem(newItem)))}>
            項目を足す
          </button>
        </div>
        {itemError !== undefined && (
          <p role="alert" data-daily-check-item-error style={{ color: 'var(--danger)', fontSize: 12, margin: '0 0 8px' }}>
            {itemError}
          </p>
        )}
        <div data-daily-check-rest style={{ margin: '8px 0' }}>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 4 }}>
            定休日（選んだ曜日は、ホームの「今日の点検がまだです」を出しません）
          </div>
          <div role="group" aria-label="定休日" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {WEEKDAY_LABELS.map((label, weekday) => {
              const closed = rest.closedWeekdays.includes(weekday);
              return (
                <button
                  key={label}
                  type="button"
                  className={closed ? 'soft' : 'ghost'}
                  data-daily-check-rest-day={weekday}
                  aria-pressed={closed}
                  aria-label={`${label}曜日を定休日にする`}
                  onClick={() => toggleRest(weekday)}
                  style={{ minWidth: 40, minHeight: 32 }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {restNote !== null && (
            <p role="alert" data-daily-check-rest-note style={{ color: 'var(--danger)', fontSize: 12, margin: '4px 0 0' }}>
              ⚠️ {restNote}
            </p>
          )}
        </div>
        <details data-daily-check-examples>
          <summary style={{ fontSize: 12, color: 'var(--text-mute)', minHeight: 24 }}>項目の例から足す</summary>
          {DAILY_CHECK_EXAMPLES.map((g) => (
            <div key={g.title} style={{ ...ROW, borderBottom: 'none' }}>
              <strong style={{ fontSize: 12 }}>{g.title}</strong>
              {g.items.map((item) => (
                <button
                  key={item}
                  type="button"
                  className="ghost"
                  data-daily-check-example={item}
                  disabled={itemSubmit.busy || labels.includes(item)}
                  onClick={() => fireReported(itemSubmit.run(() => addItem(item)))}
                >
                  ＋ {item}
                </button>
              ))}
            </div>
          ))}
        </details>
      </Section>
      <Section title="点検の記録 (日ごと)" count={logsCol.records.length}>
        {logsCol.records.length > 0 && <YearPick label="点検の記録" {...win.picker} />}
        {logsCol.records.length === 0 ? (
          <p data-daily-check-empty style={NOTE}>まだ記録がありません。</p>
        ) : (
          <div data-daily-check-logs>
            {win.visible.map((r) => {
              const checks = storedChecks(r.data);
              const missed = missedChecks(r.data);
              const day = typeof r.data.date === 'string' ? displayField(r.data.date, 10) : '(日付が読めません)';
              return (
                <div key={r.id} data-daily-check-row style={ROW}>
                  <strong>{day}</strong>
                  {checks.length === 0 ? (
                    <span style={{ color: 'var(--text-mute)' }}>項目が読めません</span>
                  ) : missed.length > 0 ? (
                    <span style={{ color: 'var(--warning)' }}>確かめなかった: {missed.join('・')}</span>
                  ) : (
                    <span style={{ color: 'var(--success)' }}>{checks.length} 項目すべて確かめた</span>
                  )}
                  {typeof r.data.note === 'string' && <span style={{ color: 'var(--text-mute)' }}>{displayField(r.data.note, MAX_CHECK_NOTE_CHARS)}</span>}
                  <button type="button" className="ghost" aria-label={`${day} の記録を消す`} onClick={() => fireReported(logsCol.remove(r.id))}>
                    ×
                  </button>
                </div>
              );
            })}
            <RowWindowMore hidden={win.hidden} total={win.total} showMore={win.showMore} />
          </div>
        )}
      </Section>
      <Section title="毎月の点検の振り返り">
        <p style={NOTE}>
          月ごとに記録を見返して、同じ項目が続けて抜けていないか確かめてください。記録用紙は 1 か月分を紙に刷れます (記録の無い日は手で書く欄)。
        </p>
        {labels.length > 0 && !review.months.some((m) => m.month === thisMonth) && (
          <button type="button" className="ghost" data-daily-check-open-sheet={thisMonth} onClick={() => setSheetMonth(thisMonth)}>
            今月 ({thisMonth}) の記録用紙を開く
          </button>
        )}
        {review.unreadable > 0 && (
          <p role="alert" data-daily-check-unreadable style={{ ...NOTE, color: 'var(--warning)' }}>
            日付が読めない記録が {review.unreadable} 件あり、振り返りに入っていません。上の一覧の × で消せます。
          </p>
        )}
        {review.months.length === 0 ? (
          <p data-daily-check-review-empty style={NOTE}>まだ記録がありません。</p>
        ) : (
          <div data-daily-check-review>
            {review.months.map((m) => (
              <div key={m.month} data-daily-check-month={m.month} style={ROW}>
                <strong>{m.month}</strong>
                <span>記録 {m.days} 日</span>
                {m.missed.length === 0 ? (
                  <span style={{ color: 'var(--success)' }}>確かめなかった項目なし</span>
                ) : (
                  <span style={{ color: 'var(--warning)' }}>確かめなかった日: {m.missed.map((x) => `${x.label} ${x.days} 日`).join('・')}</span>
                )}
                <button type="button" className="ghost" data-daily-check-open-sheet={m.month} onClick={() => setSheetMonth(m.month)}>
                  記録用紙を開く
                </button>
              </div>
            ))}
          </div>
        )}
      </Section>
      </div>
    </div>
  );
}
