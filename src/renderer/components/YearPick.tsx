import type { ReactElement } from 'react';
import { localIsoDate } from '../../shared/localDate';
import { yearChoices } from '../../shared/recordYears';

/** 一覧を年で絞る欄 (`shared/recordYears.ts`)。空なら全部の年。年ごとの件数も言う。 */
export function YearPick({
  label,
  dates,
  year,
  onPick,
}: {
  /** 何の記録か (欄の名前に入る。例: 「販売記録」)。 */
  label: string;
  dates: readonly unknown[];
  year: number | null;
  onPick: (year: number | null) => void;
}): ReactElement {
  return (
    <label data-year-pick style={{ display: 'inline-block', fontSize: 13, margin: '0 0 8px' }}>
      見る年{' '}
      <select
        aria-label={`${label}を見る年`}
        value={year ?? ''}
        onChange={(e) => onPick(e.target.value === '' ? null : Number(e.target.value))}
        style={{ border: '1px solid var(--control-border)', maxWidth: '100%', minHeight: 28 }}
      >
        <option value="">全部の年 ({dates.length.toLocaleString('ja-JP')} 件)</option>
        {yearChoices(dates, localIsoDate()).map((c) => (
          <option key={c.year} value={c.year}>
            {c.year}年 ({c.count.toLocaleString('ja-JP')} 件)
          </option>
        ))}
      </select>
    </label>
  );
}
