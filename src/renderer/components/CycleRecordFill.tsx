/**
 * 輪の「売上の実績」「仕入れの実績」へ、ほかの画面に入れた記録の月の合計を入れる口 (2027-01-01)。
 *
 * 手で打ち直さなくて済むようにするだけ。勝手には入れない —— 記録が税込みか税抜きかは、記録からは分からないので、
 * 利用者が合計を見て、押したときだけ欄に入る (保存はしない)。合計の出し方は `data/fundCycle.ts`。
 */
import { useMemo, type CSSProperties, type ReactElement } from 'react';
import { cyclePurchases, cycleSales, type CycleRecordTotal } from '../data/fundCycle';
import { FOOD_PURCHASES_COLLECTION, purchaseMonthTotals } from '../data/foodBusiness';
import { SALES_COLLECTION, readableSalesRows, unreadableSalesRowsNote, type SalesEntry } from '../data/sales';
import { useCollection } from '../data/useCollection';

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 4px' };

interface FillProps {
  /** 1 か月目の年月。 */
  readonly start: string;
  /** 見ている輪 (何か月目か)。 */
  readonly t: number;
  /** その月の呼び方。 */
  readonly name: string;
  /** いま欄に在る字。 */
  readonly value: string;
  /** 欄へ入れる (保存はしない)。 */
  readonly onFill: (man: string) => void;
}

interface OfferProps extends Pick<FillProps, 'name' | 'value' | 'onFill'> {
  readonly item: 'sales' | 'cost';
  /** 何の合計か (`売上` / `仕入れ`)。 */
  readonly what: string;
  /** 記録を入れる画面の呼び方。 */
  readonly from: string;
  readonly total: CycleRecordTotal;
  /** 読めずに除いた記録についての断り。 */
  readonly dropped: string | null;
}

function Offer({ item, what, from, name, value, onFill, total, dropped }: OfferProps): ReactElement {
  return (
    <div data-cycle-record={item} style={{ fontSize: 13, margin: '8px 0' }}>
      <p style={{ margin: '0 0 4px' }}>
        「{from}」に入れた{name}の{what}の合計は {total.man} 万円です ({total.count} 件)。
      </p>
      <p style={NOTE}>輪の金額は税込みです。税抜きで入れた記録のときは、欄に入れた後で税込みに直してください。</p>
      {dropped !== null && <p style={NOTE}>{dropped}</p>}
      {value === total.man ? (
        <p role="status" data-cycle-record-same style={NOTE}>{what}の実績の欄は、この合計と同じです。</p>
      ) : (
        <button type="button" className="ghost" data-cycle-record-fill={item} onClick={() => onFill(total.man)}>
          この合計を、{what}の実績の欄に入れる
        </button>
      )}
    </div>
  );
}

/** 売上集計の月の合計 → 売上の実績。 */
export function CycleSalesFill({ start, t, ...rest }: FillProps): ReactElement | null {
  const { records } = useCollection<SalesEntry>(SALES_COLLECTION);
  const entries = useMemo(() => records.map((r) => r.data), [records]);
  const total = useMemo(() => cycleSales(entries, start, t), [entries, start, t]);
  const dropped = useMemo(() => unreadableSalesRowsNote(readableSalesRows(entries)), [entries]);
  return total === null ? null : <Offer item="sales" what="売上" from="売上集計" total={total} dropped={dropped} {...rest} />;
}

/** 仕入れの記録の月の合計 → 仕入れの実績。 */
export function CyclePurchaseFill({ start, t, ...rest }: FillProps): ReactElement | null {
  const { records } = useCollection<Record<string, unknown>>(FOOD_PURCHASES_COLLECTION);
  const rows = useMemo(() => records.map((r) => r.data), [records]);
  const total = useMemo(() => cyclePurchases(rows, start, t), [rows, start, t]);
  const unreadable = useMemo(() => purchaseMonthTotals(rows).unreadable, [rows]);
  if (total === null) return null;
  return <Offer item="cost" what="仕入れ" from="品の原価と仕入れ" total={total} dropped={unreadable > 0 ? `日付か金額が読めない仕入れの記録 ${unreadable} 件は、入れていません。` : null} {...rest} />;
}
