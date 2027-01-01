import { useState, type CSSProperties, type ReactElement } from 'react';
import { printDocument } from '../data/printDocument';
import { manText, planMonthLabel, type FundPlan, type FundPlanAdvice, type FundPlanMonth, type FundPlanResult, type FundPlanYear } from '../data/fundPlan';
import { CYCLE_ACTUAL_LABEL, CYCLE_ITEMS, CYCLE_ITEM_LABELS, CYCLE_PLAN_LABEL, FUND_CYCLE_COLLECTION, cycleMonths, cycleSheet, fundCycleForm, type CycleSheet, type FundCycle } from '../data/fundCycle';
import { goalRows } from '../data/fundGoal';
import { latestRecord } from '../data/latestRecord';
import { useCollection } from '../data/useCollection';
import { FUND_PLAN_NOTES } from '../../shared/fundPlanGuide';

/** 3 年の資金計画の表・グラフ・紙 (2026-12-30)。計算は `data/fundPlan.ts` で、ここは見せるだけ。 */

const TABLE: CSSProperties = { borderCollapse: 'collapse', fontSize: 13, width: '100%', maxWidth: 640 };
const HEAD: CSSProperties = { padding: '4px 4px', textAlign: 'right', fontSize: 11, color: 'var(--text-mute)', borderBottom: '1px solid var(--border-strong)', fontWeight: 600 };
const CELL: CSSProperties = { padding: '4px 4px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderBottom: '1px solid var(--border)' };
const NAME: CSSProperties = { ...CELL, textAlign: 'left', overflowWrap: 'anywhere' };

/** 万円の額。残高と利益のマイナスは赤にする。出ていくお金 (`flow`) は △ だけで、赤くしない (赤は困ることの印に取っておく)。 */
export function Man({ v, strong = false, flow = false }: { v: number; strong?: boolean; flow?: boolean }): ReactElement {
  return <span style={{ color: !flow && Math.round(v) < 0 ? 'var(--danger)' : undefined, fontWeight: strong ? 600 : undefined }}>{manText(v)}</span>;
}

/** 36 か月の月末の現金の棒。足りない月は赤で、0 の線の下に出る。 */
export function CashBars({ plan, result }: { plan: FundPlan; result: FundPlanResult }): ReactElement {
  const values = result.months.map((m) => m.balance);
  const top = Math.max(1, ...values);
  const bottom = Math.min(0, ...values);
  const H = 120;
  const y = (v: number): number => ((top - v) / (top - bottom)) * H;
  const last = result.months.length;
  return (
    <figure data-fund-chart style={{ margin: '10px 0 0', maxWidth: 640 }}>
      <figcaption style={{ fontSize: 12, color: 'var(--text-mute)' }}>
        月末の現金 (いちばん多い月 {manText(Math.max(...values))}万円・いちばん少ない月 {manText(Math.min(...values))}万円)
      </figcaption>
      <svg viewBox={`0 0 360 ${H}`} width="100%" role="img" aria-label={`36 か月の月末の現金。いちばん少ないのは${planMonthLabel(plan.start, result.lowest.t, true)}の ${manText(result.lowest.balance)}万円`} style={{ display: 'block' }}>
        {values.map((v, i) => (
          <rect key={i} data-fund-bar={v < 0 ? 'short' : 'ok'} x={i * 10 + 1} width={8} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))} fill={v < 0 ? 'var(--danger)' : 'var(--accent-strong)'} />
        ))}
        <line x1={0} x2={360} y1={y(0)} y2={y(0)} stroke="var(--text-muted)" strokeWidth={1} />
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-mute)' }}>
        <span>{planMonthLabel(plan.start, 1)}</span>
        <span>{planMonthLabel(plan.start, last)}</span>
      </div>
    </figure>
  );
}

/** 1 年分の月の表。スマホの幅に収まるよう、出ていく物は 2 つにまとめる (細かい内訳は紙に出る)。 */
export function MonthTable({ plan, months }: { plan: FundPlan; months: readonly FundPlanMonth[] }): ReactElement {
  return (
    <table data-fund-months style={TABLE}>
      <thead>
        <tr>
          <th style={{ ...HEAD, textAlign: 'left' }}>月</th>
          <th style={HEAD}>入金</th>
          <th style={HEAD}>支払い</th>
          <th style={HEAD}>返済・税金</th>
          <th style={HEAD}>月末</th>
        </tr>
      </thead>
      <tbody>
        {months.map((m) => (
          <tr key={m.t} data-fund-month={m.t}>
            <td style={{ ...NAME, whiteSpace: 'nowrap' }}>{planMonthLabel(plan.start, m.t)}</td>
            <td style={CELL}><Man v={m.receipts} /></td>
            <td style={CELL}><Man flow v={-(m.cost + m.labor + m.other)} /></td>
            <td style={CELL}><Man flow v={m.vat + m.corp - m.repay - m.interest} /></td>
            <td style={CELL}><Man v={m.balance} strong /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const YEAR_ROWS: readonly { readonly key: string; readonly label: string; readonly of: (y: FundPlanYear) => number; readonly strong?: boolean }[] = [
  { key: 'sales', label: '売上 (税込み)', of: (y) => y.sales },
  { key: 'cost', label: '仕入れ (税込み)', of: (y) => -y.cost },
  { key: 'labor', label: '人件費', of: (y) => -y.labor },
  { key: 'other', label: 'その他の経費 (税込み)', of: (y) => -y.other },
  { key: 'depreciation', label: '減価償却', of: (y) => -y.depreciation },
  { key: 'operating', label: '営業利益', of: (y) => y.operating, strong: true },
  { key: 'interest', label: '借入の利息', of: (y) => -y.interest },
  { key: 'beforeTax', label: '税金を引く前の利益', of: (y) => y.beforeTax, strong: true },
  { key: 'corp', label: '法人の税金', of: (y) => -y.corp },
  { key: 'afterTax', label: '税金を引いた後の利益', of: (y) => y.afterTax, strong: true },
  { key: 'vat', label: '消費税 (その年の分・△ は納める)', of: (y) => -y.vat },
  { key: 'repay', label: '元金の返済', of: (y) => -y.repay },
  { key: 'cash', label: '年末の現金', of: (y) => y.cash, strong: true },
];

export function YearTable({ years }: { years: readonly FundPlanYear[] }): ReactElement {
  return (
    <table data-fund-years style={TABLE}>
      <thead>
        <tr>
          <th style={{ ...HEAD, textAlign: 'left' }}>万円</th>
          {years.map((_, k) => <th key={k} style={HEAD}>{k + 1}年目</th>)}
        </tr>
      </thead>
      <tbody>
        {YEAR_ROWS.map((r) => (
          <tr key={r.key} data-fund-year-row={r.key}>
            <td style={{ ...NAME, fontWeight: r.strong ? 600 : undefined }}>{r.label}</td>
            {years.map((y, k) => <td key={k} style={CELL}><Man v={r.of(y)} strong={r.strong} flow={!r.strong} /></td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const PAPER: CSSProperties = { fontSize: '8pt', padding: '1px 3px', lineHeight: 1.35 };
const PAPER_NUM: CSSProperties = { ...PAPER, textAlign: 'right', whiteSpace: 'nowrap' };

const MONTH_COLUMNS: readonly { readonly label: string; readonly of: (m: FundPlanMonth) => number }[] = [
  { label: '売上', of: (m) => m.sales },
  { label: '入金', of: (m) => m.receipts },
  { label: '仕入れ', of: (m) => -m.cost },
  { label: '人件費', of: (m) => -m.labor },
  { label: '経費', of: (m) => -m.other },
  { label: '利息', of: (m) => -m.interest },
  { label: '返済', of: (m) => -m.repay },
  { label: '消費税', of: (m) => m.vat },
  { label: '税金', of: (m) => m.corp },
  { label: '増減', of: (m) => m.change },
  { label: '月末', of: (m) => m.balance },
];

/** 紙の 3 枚目から: 計画と実績 (月ごとの表と、差の理由・次にやる事)。 */
function CycleSheetPart({ sheet }: { sheet: CycleSheet }): ReactElement {
  const said = sheet.rows.filter((r) => r.cause !== '' || r.action !== '');
  return (
    <div data-fund-sheet-cycle style={{ breakBefore: 'page' }}>
      <h2>計画と実績 (単位: 万円)</h2>
      <table className="bank-table">
        <thead>
          <tr>
            <th style={PAPER} rowSpan={2}>月</th>
            {CYCLE_ITEMS.map((k) => <th key={k} style={PAPER} colSpan={2}>{CYCLE_ITEM_LABELS[k]}</th>)}
          </tr>
          <tr>
            {CYCLE_ITEMS.flatMap((k) => [CYCLE_PLAN_LABEL, CYCLE_ACTUAL_LABEL].map((h) => <th key={`${k}${h}`} style={PAPER}>{h}</th>))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((r) => (
            <tr key={r.t} data-fund-sheet-cycle-row={r.t}>
              <td style={{ ...PAPER, whiteSpace: 'nowrap' }}>{r.name}</td>
              {r.gaps.flatMap((g) => [
                <td key={`${g.item}p`} style={PAPER_NUM}>{manText(g.plan)}</td>,
                <td key={`${g.item}a`} style={PAPER_NUM}>{g.actual === null ? '―' : manText(g.actual)}</td>,
              ])}
            </tr>
          ))}
          {sheet.totals.length > 0 && (
            <tr data-fund-sheet-cycle-total>
              <td style={{ ...PAPER, whiteSpace: 'nowrap' }}>入れた月の計</td>
              {CYCLE_ITEMS.flatMap((k) => {
                const sum = sheet.totals.find((x) => x.item === k);
                return [
                  <td key={`${k}p`} style={PAPER_NUM}>{sum === undefined ? '―' : manText(sum.plan)}</td>,
                  <td key={`${k}a`} style={PAPER_NUM}>{sum === undefined ? '―' : manText(sum.actual)}</td>,
                ];
              })}
            </tr>
          )}
        </tbody>
      </table>
      <p className="bank-caption">
        計画は「計画どおり」の数字です。「―」は、実績を入れていない所です。合計は、項目ごとに、実績を入れた月だけを足しています (月末の現金は足しません)。
      </p>
      {said.length > 0 && (
        <div className="bank-notes">
          <h2>差の理由と、次にやる事</h2>
          <ol style={{ listStyle: 'none', paddingLeft: 0 }}>
            {said.map((r) => (
              <li key={r.t} style={{ overflowWrap: 'anywhere' }}>
                {r.name}: {r.cause !== '' && `理由「${r.cause}」`}
                {r.cause !== '' && r.action !== '' && '・'}
                {r.action !== '' && `やる事「${r.action}」(${r.done ? 'やった' : 'まだ'})`}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** 紙に刷る資金計画 (1 枚目に目標・年の表・気をつける所、2 枚目に 36 か月と前提。前提を 1 枚目に置くと、目標の表の分で 3 枚に割れる)。 */
export function FundPlanSheet({ plan, result, planned, advice, scenario, today, onClose }: { plan: FundPlan; result: FundPlanResult; /** 計画どおりの計算 (実績と比べる相手)。 */ planned: FundPlanResult; advice: readonly FundPlanAdvice[]; scenario: string; today: string; onClose: () => void }): ReactElement {
  const goals = goalRows(plan, result);
  // 実績は、端末に保存した記録から読む (見せるだけ)。載せるかは、刷る人が選ぶ (差の理由まで人に渡ることがあるので、初めは載せない)。
  const cycles = useCollection<FundCycle>(FUND_CYCLE_COLLECTION);
  const cycle = cycleSheet(planned, cycleMonths(fundCycleForm(latestRecord(cycles.records)?.data ?? null)), plan.start);
  const [withCycle, setWithCycle] = useState(false);
  return (
    <div data-fund-sheet>
      <div className="bank-toolbar">
        <div className="bank-toolbar-row">
          <button type="button" data-fund-sheet-close onClick={onClose}>
            ← 計画へ戻る
          </button>
          <button type="button" className="primary" onClick={() => printDocument()}>
            印刷 / 文書ファイル (PDF) に保存
          </button>
        </div>
        {cycle.rows.length > 0 && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 24 }}>
            <input type="checkbox" data-fund-sheet-cycle-pick checked={withCycle} onChange={(e) => setWithCycle(e.target.checked)} />
            保存した計画と実績も載せる ({cycle.rows.length} か月分。差の理由と、次にやる事も載ります)
          </label>
        )}
      </div>
      <div className="bank-sheet">
        <h1>3年の資金計画</h1>
        <p className="bank-sheet-sub">{today} 作成 ・ {scenario}</p>
        <p className="bank-unit">単位: 万円 (△ はマイナス・出ていくお金)</p>
        <table className="bank-meta">
          <tbody>
            <tr>
              <th>自己資金</th>
              <td>{manText(plan.own)}</td>
              <th>借入</th>
              <td>{manText(plan.loan)}</td>
            </tr>
            <tr>
              <th>投資</th>
              <td>{manText(plan.investUntaxed + plan.investTaxed)}</td>
              <th>開業の現金</th>
              <td>{manText(result.opening)}</td>
            </tr>
          </tbody>
        </table>
        {goals.length > 0 && (
          <>
            <h2>目標</h2>
            <table className="bank-table" data-fund-sheet-goals>
              <thead>
                <tr>
                  <th>目標にする数字</th>
                  <th>目標</th>
                  <th>この計画</th>
                  <th>届くか</th>
                </tr>
              </thead>
              <tbody>
                {goals.map((g) => (
                  <tr key={g.key}>
                    <td>{g.label}</td>
                    <td className="bank-num" style={{ width: '18%' }}>{manText(g.goal)}</td>
                    <td className="bank-num" style={{ width: '18%' }}>{manText(g.reached)}</td>
                    <td className="bank-num" style={{ width: '24%' }}>{g.said}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <h2>年ごとの利益と現金</h2>
        <table className="bank-table">
          <thead>
            <tr>
              <th>項目</th>
              {result.years.map((_, k) => <th key={k}>{k + 1}年目</th>)}
            </tr>
          </thead>
          <tbody>
            {YEAR_ROWS.map((r) => (
              <tr key={r.key}>
                <td>{r.label}</td>
                {result.years.map((y, k) => <td key={k} className="bank-num" style={{ width: '18%' }}>{manText(r.of(y))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {advice.length > 0 && (
          <div className="bank-notes">
            <h2>気をつける所</h2>
            <ol>{advice.map((a) => <li key={a.key}>{a.text}</li>)}</ol>
          </div>
        )}
        <h2 style={{ breakBefore: 'page' }}>月ごとの現金 (単位: 万円)</h2>
        <table className="bank-table" data-fund-sheet-months>
          <thead>
            <tr>
              <th style={PAPER}>月</th>
              {MONTH_COLUMNS.map((c) => <th key={c.label} style={PAPER}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {result.months.map((m) => (
              <tr key={m.t}>
                <td style={{ ...PAPER, whiteSpace: 'nowrap' }}>{planMonthLabel(plan.start, m.t)}</td>
                {MONTH_COLUMNS.map((c) => <td key={c.label} style={PAPER_NUM}>{manText(c.of(m))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="bank-caption">端数は四捨五入して見せているので、足し算が 1 ずれることがあります。</p>
        <div className="bank-notes">
          <h2>計算の前提</h2>
          <ol>{FUND_PLAN_NOTES.map((t) => <li key={t}>{t}</li>)}</ol>
        </div>
        {withCycle && cycle.rows.length > 0 && <CycleSheetPart sheet={cycle} />}
      </div>
    </div>
  );
}
