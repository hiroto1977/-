/**
 * 月の締め (経営サマリーの枠 · 2026-12-09)。
 *
 * 先月ぶんの記録が揃ったかを並べる。判定と文は `data/monthClose.ts`、記録を集めるのは
 * `data/useMonthClose.ts` (この部品は並べるだけ —— `.tsx` は変異検査の外なので、判定をここに書かない)。
 * 読むだけで、どの記録も書き換えない。
 */
import type { ServiceId } from '../../shared/serviceId';
import { MONTH_CLOSE_SCOPE_NOTE, monthCloseNotStartedNote, monthCloseStatusLine } from '../data/monthClose';
import { useMonthClose } from '../data/useMonthClose';
import { navigateTo } from '../navigate';
import { SERVICES } from '../services';

const nameOf = (id: ServiceId): string => SERVICES.find((s) => s.id === id)?.label ?? id;

const MUTED = { fontSize: 12, color: 'var(--text-muted)', margin: 0 } as const;
const ROW = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--border)' } as const;

export function MonthClosePanel({ today }: { today: string }) {
  const { close, loading } = useMonthClose(today);
  if (loading || close === null) return null;

  if (!close.started) {
    return (
      <p style={MUTED} data-month-close="not-started">
        {monthCloseNotStartedNote(close)}
      </p>
    );
  }

  return (
    <div data-month-close={close.month} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }} data-month-close-status>
        {monthCloseStatusLine(close)}
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {close.steps.map((s) => (
          <li key={s.id} style={ROW} data-close-step={s.id} data-close-done={s.done ? 'true' : 'false'}>
            <span className={s.done ? 'badge ok' : 'badge warn'}>{s.done ? '揃った' : 'まだ'}</span>
            <div style={{ flex: '1 1 240px', fontSize: 13, color: 'var(--text)' }}>
              <strong>{s.label}</strong>
              <div style={MUTED}>{s.detail}</div>
            </div>
            <button
              type="button"
              data-close-open={s.target}
              onClick={() => navigateTo(s.target, s.view === undefined ? undefined : { view: s.view })}
              style={{ fontSize: 12 }}
            >
              {nameOf(s.target)}
            </button>
          </li>
        ))}
      </ul>
      <p style={MUTED}>{MONTH_CLOSE_SCOPE_NOTE}</p>
    </div>
  );
}
