/**
 * 輪の「売上の実績」へ、売上集計の月の合計を入れる口 (2027-01-01)。
 *
 * 手で打ち直さなくて済むようにするだけ。勝手には入れない —— 売上集計が税込みか税抜きかは、記録からは分からないので、
 * 利用者が合計を見て、押したときだけ欄に入る (保存はしない)。合計の出し方は `data/fundCycle.ts` の `cycleSales`。
 */
import { useMemo, type CSSProperties, type ReactElement } from 'react';
import { cycleSales } from '../data/fundCycle';
import { SALES_COLLECTION, readableSalesRows, unreadableSalesRowsNote, type SalesEntry } from '../data/sales';
import { useCollection } from '../data/useCollection';

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 4px' };

export function CycleSalesFill({
  start,
  t,
  name,
  value,
  onFill,
}: {
  /** 1 か月目の年月。 */
  start: string;
  /** 見ている輪 (何か月目か)。 */
  t: number;
  /** その月の呼び方。 */
  name: string;
  /** いま欄に在る字。 */
  value: string;
  /** 欄へ入れる (保存はしない)。 */
  onFill: (man: string) => void;
}): ReactElement | null {
  const { records } = useCollection<SalesEntry>(SALES_COLLECTION);
  const entries = useMemo(() => records.map((r) => r.data), [records]);
  const sold = useMemo(() => cycleSales(entries, start, t), [entries, start, t]);
  const dropped = useMemo(() => unreadableSalesRowsNote(readableSalesRows(entries)), [entries]);
  if (sold === null) return null;
  return (
    <div data-cycle-sales style={{ fontSize: 13, margin: '8px 0' }}>
      <p style={{ margin: '0 0 4px' }}>
        「売上集計」に入れた{name}の売上の合計は {sold.man} 万円です ({sold.count} 件)。
      </p>
      <p style={NOTE}>輪の金額は税込みです。売上集計に税抜きで入れているときは、欄に入れた後で税込みに直してください。</p>
      {dropped !== null && <p style={NOTE}>{dropped}</p>}
      {value === sold.man ? (
        <p role="status" data-cycle-sales-same style={NOTE}>売上の実績の欄は、この合計と同じです。</p>
      ) : (
        <button type="button" className="ghost" data-cycle-sales-fill onClick={() => onFill(sold.man)}>
          この合計を、売上の実績の欄に入れる
        </button>
      )}
    </div>
  );
}
