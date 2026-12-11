/**
 * 期限のカレンダー (経営サマリーの枠 · 2026-12-10)。
 *
 * 選ぶ欄 7 つ (法人か個人事業か・決算月・法人税の中間申告・源泉所得税の納め方・従業員の住民税・労働保険・社会保険)・
 * 日付の欄 (雇った日・3 人分まで) と、期限の一覧。
 * 期限の計算と文は `data/deadlineCalendar.ts`、保存は `data/deadlineStore.ts` が持つ
 * (この部品は並べるだけ —— `.tsx` は変異検査の外なので、判定をここに書かない)。
 * 売上や顧客の記録は読まない・書かない。書くのは、ここで選んだ設定と「済んだ」の印だけ。
 */
import { useState } from 'react';
import {
  DEADLINE_ENTITIES,
  DEADLINE_ENTITY_LABEL,
  DEADLINE_FISCAL_MONTH_NOTE,
  DEADLINE_SCOPE_NOTE,
  DEADLINE_UNSET_NOTE,
  DEADLINE_WEEKEND_NOTE,
  FISCAL_MONTHS,
  INSURANCE_CHOICES,
  CORP_INTERIM_LABEL,
  LABOR_INSURANCE_LABEL,
  RESIDENT_TAX_LABEL,
  SOCIAL_INSURANCE_LABEL,
  WITHHOLDING_MODES,
  WITHHOLDING_MODE_LABEL,
  deadlineClosedText,
  deadlineDaysText,
  upcomingDeadlines,
  visibleHireSlots,
  withDeadlineChoice,
  withDeadlineDone,
  type DeadlineSettings,
} from '../data/deadlineCalendar';
import { ICS_MIME, ICS_SCOPE_NOTE, deadlineIcsFilename, deadlinesToIcs } from '../data/deadlineIcs';
import { loadDeadlineSettings, saveDeadlineSettings } from '../data/deadlineStore';

const MUTED = { fontSize: 12, color: 'var(--text-muted)', margin: 0 } as const;
const ROW = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--border)' } as const;
const FIELD = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--text-muted)' } as const;

export function DeadlineCalendarPanel({ today }: { today: string }) {
  const [loaded] = useState(loadDeadlineSettings);
  const [settings, setSettings] = useState<DeadlineSettings>(loaded.settings);
  const [saveError, setSaveError] = useState<string | null>(null);

  // 保存できなくても、選んだ内容は画面に残す (保存できなかったことを言う)。
  const apply = (next: DeadlineSettings): void => {
    const saved = saveDeadlineSettings(next);
    setSaveError(saved.ok ? null : saved.message);
    setSettings(next);
  };

  const deadlines = upcomingDeadlines(settings, today);
  const ics = deadlinesToIcs(deadlines, today);

  // カレンダーアプリ用のファイルを保存する (端末の外へは送らない —— ブラウザの保存の口へ渡すだけ)。
  function saveIcs(): void {
    if (ics === null) return;
    const blob = new Blob([ics], { type: ICS_MIME });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = deadlineIcsFilename(today);
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div data-deadline-calendar={deadlines.length} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <label style={FIELD}>
          事業の形
          <select
            aria-label="事業の形"
            data-deadline-field="entity"
            value={settings.entity ?? ''}
            onChange={(e) => apply(withDeadlineChoice(settings, 'entity', e.target.value))}
          >
            <option value="">選んでください</option>
            {DEADLINE_ENTITIES.map((e) => (
              <option key={e} value={e}>
                {DEADLINE_ENTITY_LABEL[e]}
              </option>
            ))}
          </select>
        </label>
        {settings.entity === 'corporation' && (
          <label style={FIELD}>
            決算月
            <select
              aria-label="決算月"
              data-deadline-field="fiscalEndMonth"
              value={settings.fiscalEndMonth ?? ''}
              onChange={(e) => apply(withDeadlineChoice(settings, 'fiscalEndMonth', e.target.value))}
            >
              <option value="">選んでください</option>
              {FISCAL_MONTHS.map((m) => (
                <option key={m} value={m}>
                  {m} 月
                </option>
              ))}
            </select>
          </label>
        )}
        {settings.entity === 'corporation' && (
          <label style={FIELD}>
            法人税の中間申告
            <select
              aria-label="法人税の中間申告"
              data-deadline-field="corpInterim"
              value={settings.corpInterim}
              onChange={(e) => apply(withDeadlineChoice(settings, 'corpInterim', e.target.value))}
            >
              {INSURANCE_CHOICES.map((c) => (
                <option key={c} value={c}>
                  {CORP_INTERIM_LABEL[c]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label style={FIELD}>
          源泉所得税の納め方
          <select
            aria-label="源泉所得税の納め方"
            data-deadline-field="withholding"
            value={settings.withholding}
            onChange={(e) => apply(withDeadlineChoice(settings, 'withholding', e.target.value))}
          >
            {WITHHOLDING_MODES.map((m) => (
              <option key={m} value={m}>
                {WITHHOLDING_MODE_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
        <label style={FIELD}>
          従業員の住民税
          <select
            aria-label="従業員の住民税"
            data-deadline-field="residentTax"
            value={settings.residentTax}
            onChange={(e) => apply(withDeadlineChoice(settings, 'residentTax', e.target.value))}
          >
            {INSURANCE_CHOICES.map((c) => (
              <option key={c} value={c}>
                {RESIDENT_TAX_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label style={FIELD}>
          労働保険 (労災保険・雇用保険)
          <select
            aria-label="労働保険 (労災保険・雇用保険)"
            data-deadline-field="laborInsurance"
            value={settings.laborInsurance}
            onChange={(e) => apply(withDeadlineChoice(settings, 'laborInsurance', e.target.value))}
          >
            {INSURANCE_CHOICES.map((c) => (
              <option key={c} value={c}>
                {LABOR_INSURANCE_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        {visibleHireSlots(settings).map((slot) => (
          <label key={slot.field} style={FIELD}>
            {slot.label}
            <input
              type="date"
              aria-label={slot.label}
              data-deadline-field={slot.field}
              value={slot.value}
              onChange={(e) => apply(withDeadlineChoice(settings, slot.field, e.target.value))}
            />
          </label>
        ))}
        <label style={FIELD}>
          社会保険
          <select
            aria-label="社会保険"
            data-deadline-field="socialInsurance"
            value={settings.socialInsurance}
            onChange={(e) => apply(withDeadlineChoice(settings, 'socialInsurance', e.target.value))}
          >
            {INSURANCE_CHOICES.map((c) => (
              <option key={c} value={c}>
                {SOCIAL_INSURANCE_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loaded.note !== null && (
        <p role="alert" style={MUTED} data-deadline-read-note>
          {loaded.note}
        </p>
      )}
      {saveError !== null && (
        <p role="alert" style={MUTED} data-deadline-save-error>
          {saveError}
        </p>
      )}

      {settings.entity === null ? (
        <p style={MUTED} data-deadline-unset>
          {DEADLINE_UNSET_NOTE}
        </p>
      ) : (
        <>
          {settings.entity === 'corporation' && settings.fiscalEndMonth === null && (
            <p style={MUTED} data-deadline-month-unset>
              {DEADLINE_FISCAL_MONTH_NOTE}
            </p>
          )}
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {deadlines.map((d) => (
              <li key={d.id} style={ROW} data-deadline={d.id} data-deadline-date={d.date} data-deadline-done={d.done ? 'true' : 'false'}>
                {d.done ? (
                  <span className="badge ok">済み</span>
                ) : (
                  d.level !== null && <span className={d.level === 'now' ? 'badge warn' : 'badge'}>{deadlineDaysText(d.daysLeft)}</span>
                )}
                <div style={{ flex: '1 1 240px', fontSize: 13, color: 'var(--text)' }}>
                  <strong>
                    {d.date} {d.title}
                  </strong>
                  {d.note !== null && <div style={MUTED}>{d.note}</div>}
                  {(d.weekend !== null || d.holiday !== null) && (
                    <div style={MUTED} data-deadline-closed data-deadline-weekend={d.weekend ?? undefined} data-deadline-holiday={d.holiday ?? undefined}>
                      {deadlineClosedText(d.weekend, d.holiday)}
                    </div>
                  )}
                </div>
                <button type="button" data-deadline-toggle={d.id} onClick={() => apply(withDeadlineDone(settings, d, !d.done))} style={{ fontSize: 12 }}>
                  {d.done ? '戻す' : '済んだ'}
                </button>
              </li>
            ))}
          </ul>
          <p style={MUTED}>{DEADLINE_WEEKEND_NOTE}</p>
          <div style={{ marginTop: 8 }}>
            <button type="button" className="soft" data-deadline-ics disabled={ics === null} onClick={saveIcs}>
              カレンダーアプリ用に保存
            </button>
            <p style={MUTED} data-deadline-ics-note>
              {ICS_SCOPE_NOTE}
            </p>
          </div>
        </>
      )}
      <p style={MUTED}>{DEADLINE_SCOPE_NOTE}</p>
    </div>
  );
}
