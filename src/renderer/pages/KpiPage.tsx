import { nonNeg, finiteOr0 } from '../../shared/num';
import { useMemo, useState } from 'react';
import { parseTimestamp } from '../../shared/isoDate';
import { SNAPSHOT } from '../data/snapshot';
import { Section, StatusBar } from '../components/StatusBar';
import { useServiceData } from '../hooks/useServiceData';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { MAX_CSV_IMPORT_BYTES, importSaveFailedNote, readImportText, skippedRowsDetail } from '../data/importFile';
import { fireReported } from '../data/deviceStoreFailure';
import { readCollectionNow, unreadableForJudgementNote } from '../data/readCollectionNow';
import { localIsoDate } from '../../shared/localDate';
import {
  KPI_ACTUALS_COLLECTION,
  parseKpiActual,
  summarizeFundamentals,
  computeKpiMetrics,
  bepDisplay,
  finiteBep,
  noBreakEvenNote,
  duplicateActualMessage,
  duplicateActualsNote,
  kpiNumbersReadable,
  kpiUnitText,
  readableKpiRows,
  unreadableKpiRowsNote,
  findDuplicateActuals,
  hasSamePeriodUnit,
  MAX_KPI_UNIT_CHARS,
  type KpiActual,
} from '../data/kpiActuals';
import { displayField, finiteNumberOf } from '../../shared/apiResponse';
import { DASH } from '../../shared/formatters';
import { SALES_COLLECTION, readableSalesRows, unreadableSalesRowsNote, type SalesEntry } from '../data/sales';
import { salesMonths, revenueForMonth } from '../data/salesKpiBridge';
import { kpiActualsToCsv, kpiActualsFromCsv } from '../data/kpiActualsCsv';
import { CSV_BOM } from '../data/csv';
import { useYearWindow } from '../data/useYearWindow';
import { KpiImprovementPanel } from '../components/KpiImprovementPanel';
import { takeNavigationIntent } from '../navigate';
import { RecordIndicators } from '../components/RecordIndicators';
import { KPI_VIEWS, type KpiViewKey } from '../data/screenViews';
import { RowWindowMore } from '../components/RowWindowMore';
import { YearPick } from '../components/YearPick';
import { LabeledField } from '../components/LabeledField';
import { UndoBar } from '../components/UndoBar';
import { budgetComparedRangeLabel, budgetUnmatchedNote, KPI_BUDGETS_COLLECTION, computeBudgetVariance } from '../data/budgetVariance';
import {
  MANUAL_OVERRIDES_COLLECTION,
  applyManualOverrides,
  type ManualOverrideEntry,
} from '../data/manualData';
import {
  BALANCE_SHEET_COLLECTION,
  normalizeBalanceSheet,
  parseBalanceSheet,
  computeBalanceSheetInsights,
  netDebtUnavailableNote,
  unreadableBalanceSheetNote,
  computeBalanceSheetMetrics,
  balanceSheetAsOfKey,
  balanceSheetChoiceNote,
  compareBalanceSheetRecords,
  currentBalanceSheet,
  type BalanceSheet,
} from '../data/balanceSheet';

/** 一覧を絞る年を読む日付 (`useYearWindow` へ渡す)。 */
const periodOfRow = (r: { readonly data: { readonly period?: unknown } }): unknown => r.data.period;
const asOfOfRow = (r: { readonly data: { readonly asOf?: unknown } }): unknown => r.data.asOf;

/**
 * **payload の形は写さずに導出する。**
 *
 * `SNAPSHOT.kpi.units` は `[] as {...}[]` と注釈されており、その要素型が
 * **live 取得の payload が満たすべき形**である (`main/clients/kpi.ts` の
 * `Unit` / `Kpi` と同じもの)。手で写すと 3 か所 (main・snapshot・この画面) に
 * なり、**写しがずれても `as` キャストが通るので `tsc` は黙る** ——
 * 実測では 限界利益率 の型だけを `number` に戻すと、値が `null` のまま
 * `pct()` に入り **「∞」**(= 無限に高い限界利益率) を刷った (2026-09-08)。
 *
 * 規準は同じ層に在った —— `FundingPage.tsx` と `FreeePage.tsx` は最初から
 * `type X = typeof SNAPSHOT.x` で導出している。
 */
export type Unit = (typeof SNAPSHOT.kpi.units)[number];
export type Kpi = Unit['kpi'];
export type Fund = Unit['fundamentals'];

const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });
/**
 * **非有限は `—`。** 2026-09-21 (パス 386) まで、この 2 つは `'∞'` へ倒していた ——
 * `∞` は「無限に安全」と読めるが、非有限になるのは**限界利益が 0 以下で損益分岐点が
 * 存在しないとき**、つまり最も危ない側である。実測では BEP のタイルが
 * `∞` / 「比率 ∞」を**理由なしで**刷り、同じ状態を経営サマリーは
 * 「—」+ 理由で答えていた (`data/kpiActuals.ts` の `bepDisplay` に経緯)。
 *
 * **床は `shared/formatters.ts` の `pct` / `jpy` に最初から在った** (パス 198 / 229) ——
 * ここが局所の双子を持っていたので、その床が掛からなかった。金額の綴りだけは
 * 画面ごとに違う (`Intl` の `￥` と `jpy` の `¥`) ので `yen` は残す。
 *
 * ★ **この 2 行を `'∞'` へ戻す対照は鳴らない (実測)。** BEP のタイルは
 * `bepDisplay` を通るようになったので、**今日この 2 つに非有限が届く呼び手は 1 つも無い**
 * (実測: `safeYen` の 10 か所のうち残り 8 つは売上・純資産・運転資本などの有限な和、
 * `pct` の残る呼び手は `pctOrDash` 経由で `null` を先に落とす)。
 * つまりこの床は**罠を外した**もので、生きた欠陥を直した物ではない ——
 * それでも残すのは、金融の画面に「非有限なら ∞ と刷る」既定を置いたままにすると、
 * 次に非有限が届く呼び手が 1 つ増えた日に黙って `∞` が出るからである
 * (法則 `no-weakness-as-spec`)。**鳴らない対照は合格ではなく報せである。**
 */
const pct = (n: number) => (Number.isFinite(n) ? n.toFixed(1) + '%' : DASH);
const safeYen = (n: number) => (Number.isFinite(n) ? yen.format(n) : DASH);
/**
 * **保管した金額を画面に出す** —— 型から始める (2026-09-24 · パス 443)。
 *
 * `Intl.NumberFormat#format` は**何を渡しても投げない**ので、生で渡すと
 * `{z:1}` が `￥NaN`・`null` が `￥0`・`true` と `[1]` が `￥1` になる。
 * `￥0` は「その期の売上は 0 だった」という**事実の主張**で、`￥NaN` は
 * 壊れて見えるが理由を述べない (法則 `blank-states-its-reason`)。
 *
 * 一覧は素の購読を描く (期や金額が読めない行もここに出るから × で消せる)
 * ので、**読む側で**型を見る。落とした理由は上の `unreadableNote` が述べる。
 */
const kpiAmountText = (v: unknown): string => {
  const n = finiteNumberOf(v);
  return n === null ? DASH : yen.format(n);
};
/** 算定不能 (`null`) は「—」。非有限も `pct` が同じ `—` へ倒す。 */
const pctOrDash = (n: number | null) => (n === null ? DASH : pct(n));

const COLORS = {
  revenue: 'var(--success)',
  bep: 'var(--danger)',
  op: 'var(--info)',
  variable: 'var(--warning)',
  fixed: '#a78bfa',
  axis: 'var(--text-muted)',
};

// --- KPI tile ---------------------------------------------------------

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div style={{
      background: 'var(--bg-elev)',
      border: '1px solid var(--border)',
      borderRadius: 8,
      padding: '12px 16px',
      flex: 1,
      minWidth: 160,
    }}>
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 600, color: 'var(--text)' }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

// --- Chart 1: time-series line (revenue vs BEP vs OP) -----------------

function TimeSeriesChart({ unit }: { unit: Unit }) {
  const W = 720, H = 220, P = 36;
  // history is newest-first; reverse to oldest→newest for left-to-right plotting
  const periods = [...unit.history].reverse();
  if (periods.length === 0) return null;

  // **式は 1 か所** —— この描画は `computeKpiMetrics` の結果を読むだけにする
  // (以前はここに BEP の式を書き写していて、しかも「無い」を 0 に倒していた)。
  const rows = periods.map((f) => {
    const m = computeKpiMetrics(f);
    return { revenue: f.revenue, bep: finiteBep(m.bep), op: m.operatingProfit };
  });
  const missingBep = rows.filter((r) => r.bep === null).length;
  // **算定できた BEP だけで縮尺を決める。** 0 を混ぜると軸の最大値まで動く。
  // **`|| 1` は NaN も吸い込む** (NaN は falsy)。縮尺が黙って 1 に化けると
  // 棒の高さが全部おかしくなるので、縮尺に入る値を先に落とす (パス 205)。
  // 売上は非負・営業利益は負を取りうるので消毒の種類が違う。
  const maxV = Math.max(
    ...rows.flatMap((r) => [nonNeg(r.revenue), ...(r.bep === null ? [] : [nonNeg(r.bep)]), Math.max(0, finiteOr0(r.op))]),
  );
  const minOp = Math.min(0, ...rows.map((r) => finiteOr0(r.op)));
  const range = maxV - minOp || 1;
  const x = (i: number) => P + (i * (W - P * 2)) / Math.max(1, rows.length - 1);
  const y = (v: number) => H - P - ((v - minOp) / range) * (H - P * 2);

  const path = (key: 'revenue' | 'op') =>
    rows.map((r, i) => `${i === 0 ? 'M' : 'L'} ${x(i)} ${y(r[key])}`).join(' ');
  /**
   * BEP 線は**算定できない期で途切れる**。null の次の点は新しい部分パス (`M`) で
   * 始めるので、線が軸の底を通らない。
   */
  const bepPath = (): string => {
    const parts: string[] = [];
    let open = false;
    for (let i = 0; i < rows.length; i += 1) {
      const v = rows[i]!.bep;
      if (v === null) { open = false; continue; }
      parts.push(`${open ? 'L' : 'M'} ${x(i)} ${y(v)}`);
      open = true;
    }
    return parts.join(' ');
  };

  return (
    <>
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
      <line x1={P} y1={y(0)} x2={W - P} y2={y(0)} stroke={COLORS.axis} strokeDasharray="2,3" />
      <text x={P - 4} y={y(0) + 4} fontSize="10" fill={COLORS.axis} textAnchor="end">0</text>
      <path d={path('revenue')} stroke={COLORS.revenue} fill="none" strokeWidth="2" />
      <path d={bepPath()} stroke={COLORS.bep} fill="none" strokeWidth="2" strokeDasharray="4,3" />
      <path d={path('op')} stroke={COLORS.op} fill="none" strokeWidth="2" />
      <g fontSize="11">
        <rect x={W - 130} y={8} width="124" height="56" fill="var(--bg)" stroke={COLORS.axis} />
        <circle cx={W - 118} cy={20} r={4} fill={COLORS.revenue} />
        <text x={W - 110} y={24} fill="var(--text)">売上</text>
        <line x1={W - 122} y1={36} x2={W - 114} y2={36} stroke={COLORS.bep} strokeWidth="2" strokeDasharray="3,2" />
        <text x={W - 110} y={40} fill="var(--text)">BEP</text>
        <circle cx={W - 118} cy={52} r={4} fill={COLORS.op} />
        <text x={W - 110} y={56} fill="var(--text)">営業利益</text>
      </g>
    </svg>
    {noBreakEvenNote(missingBep, rows.length) !== null && (
      <div
        data-no-breakeven
        role="alert"
        style={{ marginTop: 6, fontSize: 11, color: 'var(--danger)', lineHeight: 1.7 }}
      >
        ⚠ {noBreakEvenNote(missingBep, rows.length)}
      </div>
    )}
    </>
  );
}

// --- Chart 2: BEP intersection diagram --------------------------------

function BepDiagram({ unit }: { unit: Unit }) {
  const W = 480, H = 220, P = 36;
  const f = unit.fundamentals;
  const variable = f.cogs + f.advertising;
  const fixed = f.sga + f.depreciation;
  const vRatio = f.revenue > 0 ? variable / f.revenue : 0;
  // Volume axis: 0 → 200% of current revenue。売上 0 の事業で 0 除算 → NaN
  // 座標になるのを防ぐため下限 1 を設ける (退化したチャートになるが描画は崩れない)。
  const xMax = Math.max(1, f.revenue * 2);
  const yMax = Math.max(1, Math.max(f.revenue, fixed + variable * 2) * 1.05);
  const X = (v: number) => P + (v / xMax) * (W - P * 2);
  const Y = (v: number) => H - P - (v / yMax) * (H - P * 2);
  // Revenue line: y = x
  // Total cost line: y = fixed + vRatio * x
  // BEP intersection: where x = fixed + vRatio*x  →  x = fixed / (1 - vRatio)
  const bepX = vRatio < 1 ? fixed / (1 - vRatio) : Infinity;

  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`}>
      {/* axes */}
      <line x1={P} y1={H - P} x2={W - P} y2={H - P} stroke={COLORS.axis} />
      <line x1={P} y1={P / 2} x2={P} y2={H - P} stroke={COLORS.axis} />
      <text x={W - P} y={H - P + 12} fontSize="10" fill={COLORS.axis} textAnchor="end">売上高 →</text>
      <text x={P} y={P / 2 - 4} fontSize="10" fill={COLORS.axis}>↑金額</text>
      {/* total cost line */}
      <line x1={X(0)} y1={Y(fixed)} x2={X(xMax)} y2={Y(fixed + vRatio * xMax)}
            stroke={COLORS.variable} strokeWidth="2" />
      {/* revenue (y=x) */}
      <line x1={X(0)} y1={Y(0)} x2={X(xMax)} y2={Y(xMax)} stroke={COLORS.revenue} strokeWidth="2" />
      {/* fixed cost baseline */}
      <line x1={X(0)} y1={Y(fixed)} x2={X(xMax)} y2={Y(fixed)}
            stroke={COLORS.fixed} strokeWidth="1" strokeDasharray="3,3" />
      {/* BEP marker */}
      {Number.isFinite(bepX) && bepX > 0 && bepX < xMax && (
        <>
          <line x1={X(bepX)} y1={Y(0)} x2={X(bepX)} y2={Y(bepX)} stroke={COLORS.bep} strokeWidth="1" strokeDasharray="2,2" />
          <circle cx={X(bepX)} cy={Y(bepX)} r="5" fill={COLORS.bep} />
          <text x={X(bepX) + 8} y={Y(bepX) - 6} fontSize="10" fill={COLORS.bep}>
            BEP: {yen.format(bepX)}
          </text>
        </>
      )}
      {/* current-revenue marker */}
      <line x1={X(f.revenue)} y1={Y(0)} x2={X(f.revenue)} y2={Y(f.revenue)}
            stroke={COLORS.op} strokeWidth="1" strokeDasharray="2,2" />
      <text x={X(f.revenue) + 4} y={Y(f.revenue) - 6} fontSize="10" fill={COLORS.op}>
        現在: {yen.format(f.revenue)}
      </text>
      {/* legend */}
      <g fontSize="11" transform={`translate(${P + 8}, ${P / 2 + 8})`}>
        <line x1={0} y1={4} x2={12} y2={4} stroke={COLORS.revenue} strokeWidth="2" />
        <text x={16} y={8} fill="var(--text)">売上</text>
        <line x1={50} y1={4} x2={62} y2={4} stroke={COLORS.variable} strokeWidth="2" />
        <text x={66} y={8} fill="var(--text)">総費用</text>
        <line x1={120} y1={4} x2={132} y2={4} stroke={COLORS.fixed} strokeDasharray="2,2" />
        <text x={136} y={8} fill="var(--text)">固定費</text>
      </g>
    </svg>
  );
}

// --- Chart 3: donut (variable / fixed / OP composition) ---------------

function DonutChart({ unit }: { unit: Unit }) {
  const W = 240, H = 220;
  const cx = W / 2, cy = H / 2, r = 70, rInner = 40;
  const v = unit.kpi.variableCost;
  const fx = unit.kpi.fixedCost;
  const op = Math.max(0, unit.kpi.operatingProfit);
  const total = v + fx + op || 1;
  const slices = [
    { v, color: COLORS.variable, label: '変動費' },
    { v: fx, color: COLORS.fixed, label: '固定費' },
    { v: op, color: COLORS.op, label: '営業利益' },
  ];
  let cursor = -Math.PI / 2;
  const arcs = slices.map((s) => {
    const angle = (s.v / total) * Math.PI * 2;
    const x0 = cx + Math.cos(cursor) * r;
    const y0 = cy + Math.sin(cursor) * r;
    const x1 = cx + Math.cos(cursor + angle) * r;
    const y1 = cy + Math.sin(cursor + angle) * r;
    const x0i = cx + Math.cos(cursor + angle) * rInner;
    const y0i = cy + Math.sin(cursor + angle) * rInner;
    const x1i = cx + Math.cos(cursor) * rInner;
    const y1i = cy + Math.sin(cursor) * rInner;
    const large = angle > Math.PI ? 1 : 0;
    cursor += angle;
    return { d: `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1} L ${x0i} ${y0i} A ${rInner} ${rInner} 0 ${large} 0 ${x1i} ${y1i} Z`, color: s.color, label: s.label, pct: (s.v / total) * 100 };
  });

  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`}>
      {arcs.map((a, i) => <path key={i} d={a.d} fill={a.color} />)}
      <text x={cx} y={cy} fontSize="11" fill="var(--text-mute)" textAnchor="middle" dy="0.35em">構成比</text>
      <g fontSize="11" transform={`translate(10, ${H - 50})`}>
        {arcs.map((a, i) => (
          <g key={i} transform={`translate(0, ${i * 14})`}>
            <rect width={10} height={10} fill={a.color} />
            <text x={14} y={9} fill="var(--text)">{a.label}: {a.pct.toFixed(1)}%</text>
          </g>
        ))}
      </g>
    </svg>
  );
}

// --- Chart 4: per-unit bar comparison ---------------------------------

function UnitBars({ units }: { units: Unit[] }) {
  const W = 720, H = 220, P = 40;
  if (units.length === 0) return null;
  // **算定できた BEP だけで縮尺を決める** (0 を混ぜると軸の最大値が動く)。
  const maxV = Math.max(
    ...units.flatMap((u) => {
      const bep = finiteBep(u.kpi.bep);
      return [u.fundamentals.revenue, ...(bep === null ? [] : [bep]), Math.max(0, u.kpi.operatingProfit)];
    }),
  );
  const noBep = units.filter((u) => finiteBep(u.kpi.bep) === null);
  const groupW = (W - P * 2) / units.length;
  const barW = (groupW - 8) / 3;
  const Y = (v: number) => H - P - (v / (maxV || 1)) * (H - P * 2);

  return (
    <>
    <svg width="100%" viewBox={`0 0 ${W} ${H}`}>
      <line x1={P} y1={H - P} x2={W - P} y2={H - P} stroke={COLORS.axis} />
      {units.map((u, i) => {
        const gx = P + i * groupW + 4;
        // **`Number.isFinite` で「無い」と分かったうえで 0 の棒を描いていた** ——
        // 高さ 0 の棒は「損益分岐点 0 円」と読める。棒を**描かない**。
        const bep = finiteBep(u.kpi.bep);
        return (
          <g key={u.id}>
            <rect x={gx} y={Y(u.fundamentals.revenue)} width={barW} height={H - P - Y(u.fundamentals.revenue)} fill={COLORS.revenue} />
            {bep !== null && (
              <rect x={gx + barW} y={Y(bep)} width={barW} height={H - P - Y(bep)} fill={COLORS.bep} />
            )}
            {bep === null && (
              <text x={gx + barW * 1.5} y={H - P - 4} fontSize="10" fill={COLORS.bep} textAnchor="middle">—</text>
            )}
            <rect x={gx + barW * 2} y={Y(Math.max(0, u.kpi.operatingProfit))} width={barW} height={H - P - Y(Math.max(0, u.kpi.operatingProfit))} fill={COLORS.op} />
            <text x={gx + groupW / 2 - 4} y={H - P + 14} fontSize="10" fill="var(--text-mute)" textAnchor="middle">{u.label}</text>
          </g>
        );
      })}
      <g fontSize="11">
        <rect x={W - 110} y={8} width="100" height="50" fill="var(--bg)" stroke={COLORS.axis} />
        <rect x={W - 102} y={14} width="10" height="10" fill={COLORS.revenue} />
        <text x={W - 88} y={23} fill="var(--text)">売上</text>
        <rect x={W - 102} y={28} width="10" height="10" fill={COLORS.bep} />
        <text x={W - 88} y={37} fill="var(--text)">BEP</text>
        <rect x={W - 102} y={42} width="10" height="10" fill={COLORS.op} />
        <text x={W - 88} y={51} fill="var(--text)">営業利益</text>
      </g>
    </svg>
    {noBep.length > 0 && (
      <div
        data-no-breakeven-units
        role="alert"
        style={{ marginTop: 6, fontSize: 11, color: 'var(--danger)', lineHeight: 1.7 }}
      >
        ⚠ {noBep.map((u) => u.label).join('・')}は限界利益が 0 以下のため損益分岐点が存在せず（どれだけ売っても固定費を回収できない状態）、BEP の棒を描いていません。
      </div>
    )}
    </>
  );
}

// --- Real-data actuals panel ------------------------------------------

/**
 * 入力欄の見た目 (3 つの欄で同じ)。幅だけ呼ぶ側が足す。
 * 関数にしない —— 枠の色を見る検査 (`controlsCensus`) は字面の物を読む (関数の戻りは読めない)。
 */
const INPUT_STYLE = {
  background: 'var(--bg)',
  border: '1px solid var(--control-border)',
  borderRadius: 10,
  color: 'var(--text)',
  padding: '6px 8px',
  fontSize: 13,
} as const;

/**
 * 実績・予算の 1 件を知らせの文へ入れる 1 行 (記録した・消した・元に戻した)。
 *
 * 一覧の行と同じ読み方をする —— 保管した値は型から読み、天井を通す (消した行は
 * 選別していない素の行なので、期や事業名が文字列でないことも、極端に長いことも在る)。
 */
function kpiRowLine(e: KpiActual): string {
  const period = displayField(e.period);
  const unit = displayField(kpiUnitText(e), MAX_KPI_UNIT_CHARS);
  return `${period === '' ? '期間不明' : period} · ${unit === '' ? '事業名なし' : unit} · 売上高 ${kpiAmountText(e.revenue)}`;
}

const EMPTY_FORM = { period: '', unit: '', revenue: '', cogs: '', advertising: '', sga: '', depreciation: '', laborCost: '' };

function ActualsPanel() {
  const { records, add, addMany, remove } = useCollection<KpiActual>(KPI_ACTUALS_COLLECTION);
  const { records: salesRecords } = useCollection<SalesEntry>(SALES_COLLECTION);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string>();
  /** うまく行った知らせ (記録した・元に戻した)。断りの文 (`error`) とは別に持つ。 */
  const [notice, setNotice] = useState<string>();
  /** 「×」で消した直前の 1 件 (「元に戻す」の控え)。保存はしない。 */
  const [undo, setUndo] = useState<KpiActual | null>(null);
  const [importMonth, setImportMonth] = useState('');
  const submit = useSubmitGuard();
  /*
   * **期が読める行だけで集計する** (パス 225)。復元の入口は期が文字列であることだけを
   * 見るので `period: '全社'` の控えが入りうる —— 混ざると合計だけが膨らみ、期間・
   * 成長率とは別の母数になる (`kpiActuals.ts` の `readableKpiRows` に実測表)。
   * **金額の欄も見る** (パス 443) —— `revenue` が 10 進の文字列だと `+` が連結になり、
   * 合計だけが桁違いに膨らんだまま書面へ流れていた。
   */
  const readable = useMemo(() => readableKpiRows(records.map((r) => r.data)), [records]);
  // 実績の一覧の窓 (パス 538 · R-3): CSV で入る行数に天井が無いので、全行を描くと画面が止まる。
  const actualsWindow = useYearWindow(records, periodOfRow);
  // 既に在る重複 (同じ期・事業が 2 件以上)。一覧の上で「合算されている」と言う (パス 124)。
  const duplicateNote = useMemo(() => duplicateActualsNote('実績', findDuplicateActuals(readable.rows)), [readable]);
  // 期・金額が読めず除いた件数を**原因ごとに**言う (黙って落とすと、合計が説明できない数字になる)。
  const unreadableNote = useMemo(() => unreadableKpiRowsNote('実績', readable), [readable]);

  // 実績の素の合計。**画面で数え直さない** —— 以前は「実績合計 売上高」の札だけが
  // 別の `reduce` を持っており、同じ量に 2 つの出所が在った (2026-09-07)。
  const fundamentals = useMemo(() => summarizeFundamentals(readable.rows), [readable]);
  const computedSummary = useMemo(() => computeKpiMetrics(fundamentals), [fundamentals]);

  // 手入力の上書きを重ねる。入力欄は App が全画面共通で描くので、ここは
  // 読んで適用するだけ。上書きが無ければ計算値がそのまま出る。
  const overridesCol = useCollection<ManualOverrideEntry>(MANUAL_OVERRIDES_COLLECTION);
  const overrideRecords = overridesCol.records;
  const summary = useMemo(
    () => applyManualOverrides('kpi', computedSummary, overrideRecords.map((r) => r.data)).overview,
    [computedSummary, overrideRecords],
  );

  // Months available from the sales feature, for the "売上集計から取り込む" link.
  const salesEntries = useMemo(() => salesRecords.map((r) => r.data), [salesRecords]);
  const monthOptions = useMemo(() => salesMonths(salesEntries), [salesEntries]);
  // 取り込み元の売上に日付の読めない行が在れば言う (パス 360)。KPI 行の側は
  // `unreadableNote` が既に述べるが、**橋で渡ってくる側**は何も言っていなかった。
  const unreadableSalesNote = useMemo(
    () => unreadableSalesRowsNote(readableSalesRows(salesEntries)),
    [salesEntries],
  );

  function importFromSales(month: string) {
    if (!month) return;
    const revenue = revenueForMonth(salesEntries, month);
    // Prefill period + revenue from sales; costs stay blank for the user to fill.
    setForm((f) => ({ ...f, period: month, unit: f.unit || '全社', revenue: String(revenue) }));
    setError(undefined);
  }

  function onExportCsv() {
    const blob = new Blob([CSV_BOM + kpiActualsToCsv(records.map((r) => r.data))], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kpi-actuals-${localIsoDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function onImportCsv(file: File) {
    setNotice(undefined);
    setUndo(null);
    // 読む前に大きさで断る (`data/importFile.ts`)。読んでからでは落ちるのが先。
    let text: string;
    try {
      text = await readImportText(file, MAX_CSV_IMPORT_BYTES, 'CSV ファイル');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    // 既に在る (期間, 事業) とファイル内の重複行はスキップ (パス 124)。
    // **判定の相手は保管層から読み直す** (パス 384) —— 画面の `records` は購読の写しで、
    // 一覧が届く前は空。空と比べると重複が 1 件も見つからず、同じ期・事業の 2 件目が
    // 入って**合算される** (このファイルの `onAdd` が「2 件目を入れると合算される」と書いている当のこと)。
    const stored = await readCollectionNow<KpiActual>(KPI_ACTUALS_COLLECTION);
    if (stored === null) {
      setError(unreadableForJudgementNote('KPI 実績の一覧'));
      return;
    }
    const { entries, errors, duplicates } = kpiActualsFromCsv(text, stored);
    // Atomic: all valid rows commit together or none (no partial import).
    if (entries.length > 0) {
      try {
        await addMany(entries);
      } catch {
        // 保存が断られた (理由と打ち手は画面上端の知らせ)。受け止めないと拒否が宙に浮き、
        // 取り込みの欄は何も言わなかった (パス 493o)。ファイルの欄は onChange が空にしている。
        setError(importSaveFailedNote(entries.length));
        return;
      }
    }
    setError(
      errors.length > 0
        ? `${entries.length} 件取り込み / ${errors.length} 件スキップ (${skippedRowsDetail(errors)})${duplicates > 0 ? `。うち ${duplicates} 件は同じ期・事業が既に在る重複行` : ''}`
        : undefined,
    );
  }

  async function onAdd() {
    setNotice(undefined);
    // 月は選ぶ欄なので、空のときは形式の話をしない (選べば必ず YYYY-MM になる)。
    if (form.period === '') {
      setError('期間 (月) を選んでください。');
      return;
    }
    try {
      const parsed = parseKpiActual(form);
      // 同じ (期間, 事業) は 1 件 —— 2 件目を入れると合算される (パス 124)。訂正は × で消してから。
      // 判定の相手は保管層から読み直す (パス 384 —— 写しは一覧が届く前は空)。
      const stored = await readCollectionNow<KpiActual>(KPI_ACTUALS_COLLECTION);
      if (stored === null) {
        setError(unreadableForJudgementNote('KPI 実績の一覧'));
        return;
      }
      if (hasSamePeriodUnit(stored, parsed)) {
        setError(duplicateActualMessage('実績', parsed));
        return;
      }
      setError(undefined);
      setUndo(null);
      await add(parsed);
      setNotice(`記録しました: ${kpiRowLine(parsed)}`);
      setForm(EMPTY_FORM);
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
    }
  }

  /** 行の「×」。消した行は「元に戻す」のために取っておく (直前の 1 件だけ)。 */
  async function onRemove(id: string, stored: KpiActual) {
    setError(undefined);
    setNotice(undefined);
    await remove(id);
    setUndo(stored);
  }

  /**
   * 「元に戻す」。追加と同じ判定を通す —— 消した後に同じ期・事業の行が入っていたら、
   * 戻すと 2 件になって合算される (パス 124)。そのときは戻さずに言う。
   */
  async function onUndo() {
    if (undo === null) return;
    const stored = await readCollectionNow<KpiActual>(KPI_ACTUALS_COLLECTION);
    if (stored === null) {
      setError(unreadableForJudgementNote('KPI 実績の一覧'));
      return;
    }
    if (hasSamePeriodUnit(stored, undo)) {
      setError(duplicateActualMessage('実績', undo));
      setUndo(null);
      return;
    }
    await add(undo);
    setNotice(`元に戻しました: ${kpiRowLine(undo)}`);
    setUndo(null);
  }

  const set = (key: keyof typeof EMPTY_FORM) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  /** 金額の欄 (数字のキーボードを出す)。欄の中の薄い字は例で、名前は欄の上に出す。 */
  const amountField = (key: keyof typeof EMPTY_FORM, placeholder: string) => (
    <input value={form[key]} placeholder={placeholder} inputMode="numeric" onChange={set(key)} style={{ ...INPUT_STYLE, width: 110 }} />
  );

  return (
    <div>
      {monthOptions.length > 0 && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>売上集計から取り込む:</span>
          <select
            value={importMonth}
            aria-label="売上集計から取り込む月"
            onChange={(e) => setImportMonth(e.target.value)}
            style={{ background: 'var(--bg)', border: '1px solid var(--control-border)', borderRadius: 10, color: 'var(--text)', padding: '6px 8px', fontSize: 13 }}
          >
            <option value="">月を選択</option>
            {monthOptions.map((m) => (
              <option key={m} value={m}>{m}（{yen.format(revenueForMonth(salesEntries, m))}）</option>
            ))}
          </select>
          <button type="button" onClick={() => importFromSales(importMonth)} disabled={!importMonth}>
            売上を取り込む
          </button>
        </div>
      )}
      <div data-kpi-form="actuals" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <LabeledField label="期間 (月)">
          <input type="month" value={form.period} placeholder="YYYY-MM" onChange={set('period')} style={{ ...INPUT_STYLE, width: 150 }} />
        </LabeledField>
        <LabeledField label="事業名">
          <input value={form.unit} placeholder="事業名" onChange={set('unit')} style={{ ...INPUT_STYLE, width: 120 }} />
        </LabeledField>
        <LabeledField label="売上高 (円)">{amountField('revenue', '売上高')}</LabeledField>
        <LabeledField label="売上原価 (円)">{amountField('cogs', '売上原価')}</LabeledField>
        <LabeledField label="広告費 (円)">{amountField('advertising', '広告費')}</LabeledField>
        <LabeledField label="販管費 (円)">{amountField('sga', '販管費')}</LabeledField>
        <LabeledField label="減価償却費 (円)">{amountField('depreciation', '減価償却費')}</LabeledField>
        <LabeledField label="人件費 (円・任意)">{amountField('laborCost', '人件費(任意)')}</LabeledField>
        <button type="button" onClick={() => void submit.run(onAdd)} disabled={submit.busy}>追加</button>
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8 }}>
        <button type="button" onClick={onExportCsv} disabled={records.length === 0}>表のファイル (CSV) に書き出す</button>
        <label style={{ fontSize: 13, cursor: 'pointer', color: 'var(--accent-strong)' }}>
          表のファイル (CSV) を取り込む
          <input
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportCsv(file);
              e.target.value = '';
            }}
          />
        </label>
        <span style={{ fontSize: 11, color: 'var(--text-mute)' }}>
          列: period, unit, revenue, cogs, advertising, sga, depreciation
        </span>
      </div>
      {error && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 6 }}>{error}</div>}
      {notice && <div role="status" data-kpi-notice="actuals" style={{ color: 'var(--success)', fontSize: 12, marginTop: 6 }}>{notice}</div>}

      {duplicateNote !== null && (
        <p role="alert" style={{ color: 'var(--warning)', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          {duplicateNote}
        </p>
      )}
      {unreadableNote !== null && (
        <p role="alert" data-unreadable-periods={readable.dropped} style={{ color: 'var(--warning)', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          {unreadableNote}
        </p>
      )}
      {unreadableSalesNote !== null && (
        <p role="alert" data-unreadable-sales-dates style={{ color: 'var(--warning)', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          {unreadableSalesNote}
        </p>
      )}
      {undo !== null && (
        <UndoBar mark="actuals" line={kpiRowLine(undo)} busy={submit.busy} onUndo={() => fireReported(submit.run(onUndo))} />
      )}
      {records.length > 0 ? (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
            <Tile label="実績合計 売上高" value={safeYen(fundamentals.revenue)} />
            <Tile label="損益分岐点 (BEP)" {...bepDisplay(summary, (n) => yen.format(n), `比率 ${pct(summary.bepRatio)}`)} />
            <Tile label="安全余裕率" value={pctOrDash(summary.safetyMargin)} sub="高いほど安全" />
            <Tile label="限界利益率" value={pctOrDash(summary.contributionRatio)} />
            <Tile label="営業利益" value={safeYen(summary.operatingProfit)} />
          </div>
          <YearPick label="実績" {...actualsWindow.picker} />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--text-mute)' }}>
                <th style={{ padding: '4px 8px' }}>期間</th>
                <th style={{ padding: '4px 8px' }}>事業</th>
                <th style={{ padding: '4px 8px', textAlign: 'right' }}>売上高</th>
                <th style={{ padding: '4px 8px', textAlign: 'right' }}>営業利益</th>
                <th style={{ padding: '4px 8px' }} />
              </tr>
            </thead>
            <tbody>
              {actualsWindow.visible.map((r) => {
                /*
                 * **漏斗が落とした行は、その行の導出値も出さない** (2026-09-24 · パス 443)。
                 * 売上高を「—」と言いながら営業利益に確信のある数字を並べると、
                 * 同じ行が同じ問いに 2 通り答えることになる —— 実測で `revenue: '1000'`
                 * の行は 売上高 `—` の隣に **-￥559,000** を出していた
                 * (`0 + '1000'` は連結だが `'01000' - 費用` は数に戻るため)。
                 */
                const m = kpiNumbersReadable(r.data) ? computeKpiMetrics(summarizeFundamentals([r.data])) : null;
                return (
                  <tr key={r.id} style={{ borderTop: '1px solid var(--border)' }}>
                    {/*
                      **一覧は素の購読を描く (選別しない)** —— 期が読めない行もここに出るから
                      × で消せる (法則 `escape-hatch-stays-open`)。だから値は**画面の側で**
                      型から読む: 物・配列を素で置くと React が
                      「Objects are not valid as a React child」で落とし、その画面ごと開けなくなる。
                      天井は事業名だけ入口の数 (`MAX_KPI_UNIT_CHARS`) を読む —— 期の入口は
                      `YYYY-MM` の 7 文字ちょうどなので、共有の既定でも正当な値は 1 字も変わらない
                      (**新しい数を作らない**)。
                    */}
                    <td style={{ padding: '4px 8px' }}>{displayField(r.data.period)}</td>
                    <td style={{ padding: '4px 8px' }}>{displayField(r.data.unit, MAX_KPI_UNIT_CHARS)}</td>
                    <td style={{ padding: '4px 8px', textAlign: 'right' }}>{kpiAmountText(r.data.revenue)}</td>
                    <td style={{ padding: '4px 8px', textAlign: 'right' }}>{m === null ? DASH : safeYen(m.operatingProfit)}</td>
                    <td style={{ padding: '4px 8px' }}>
                      <button type="button" onClick={() => fireReported(submit.run(() => onRemove(r.id, r.data)))} aria-label="削除">×</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <RowWindowMore hidden={actualsWindow.hidden} total={actualsWindow.total} showMore={actualsWindow.showMore} />
        </>
      ) : (
        <p style={{ color: 'var(--text-mute)', fontSize: 13, marginTop: 12 }}>
          実績を入れると、この端末だけに保存され、ここの数字が自分の実績で計算されます。
        </p>
      )}
    </div>
  );
}

// --- Budget (予算) panel — drives 予算実績差異 (BVA) ----------------------

function BudgetPanel() {
  const { records: budgets, add, remove, reload } = useCollection<KpiActual>(KPI_BUDGETS_COLLECTION);
  const { records: actuals } = useCollection<KpiActual>(KPI_ACTUALS_COLLECTION);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  /** 「×」で消した直前の 1 件 (「元に戻す」の控え)。保存はしない。 */
  const [undo, setUndo] = useState<KpiActual | null>(null);

  const variance = useMemo(
    () => computeBudgetVariance(budgets.map((r) => r.data), actuals.map((r) => r.data)),
    [budgets, actuals],
  );
  // 「突合できなかった期」の断り書きは **1 回だけ**呼ぶ (関門と表示で同じ値を見る)。
  const unmatchedNote = variance === null ? null : budgetUnmatchedNote(variance.alignment);
  const submit = useSubmitGuard();
  const budgetsWindow = useYearWindow(budgets, periodOfRow);
  const readable = useMemo(() => readableKpiRows(budgets.map((r) => r.data)), [budgets]);
  const duplicateNote = useMemo(() => duplicateActualsNote('予算', findDuplicateActuals(readable.rows)), [readable]);
  // 期・金額が読めず除いた件数 (実績と同じ規則・パス 225 / 443)。
  const unreadableNote = useMemo(() => unreadableKpiRowsNote('予算', readable), [readable]);

  async function onAdd() {
    setNotice(undefined);
    if (form.period === '') {
      setError('期間 (月) を選んでください。');
      return;
    }
    try {
      const parsed = parseKpiActual(form);
      // 同じ (期間, 事業) は 1 件 —— 2 件目を入れると合算される (パス 124)。訂正は × で消してから。
      // **判定の相手は保管層から読み直す** (パス 497) —— 実績の側 (上の `onAdd`) はパス 384 で
      // 読み直しへ寄せたのに、予算の側だけ写し (`budgets`) に尋ねていた。写しは一覧が届く前は空で、
      // 別のタブが入れた予算も知らないので、同じ期・事業の 2 件目が入り予算が**合算**された。
      const stored = await readCollectionNow<KpiActual>(KPI_BUDGETS_COLLECTION);
      if (stored === null) {
        setError(unreadableForJudgementNote('KPI 予算の一覧'));
        return;
      }
      if (hasSamePeriodUnit(stored, parsed)) {
        setError(duplicateActualMessage('予算', parsed));
        // 断った理由の行を画面にも出す (写しが古いと、断られた行が一覧に見えない)。
        await reload();
        return;
      }
      setError(undefined);
      setUndo(null);
      await add(parsed);
      setNotice(`予算を記録しました: ${kpiRowLine(parsed)}`);
      setForm(EMPTY_FORM);
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
    }
  }

  /** 行の「×」。消した行は「元に戻す」のために取っておく (直前の 1 件だけ)。 */
  async function onRemove(id: string, stored: KpiActual) {
    setError(undefined);
    setNotice(undefined);
    await remove(id);
    setUndo(stored);
  }

  /** 「元に戻す」。追加と同じ判定を通す (同じ期・事業の予算が入っていたら戻さずに言う)。 */
  async function onUndo() {
    if (undo === null) return;
    const stored = await readCollectionNow<KpiActual>(KPI_BUDGETS_COLLECTION);
    if (stored === null) {
      setError(unreadableForJudgementNote('KPI 予算の一覧'));
      return;
    }
    if (hasSamePeriodUnit(stored, undo)) {
      setError(duplicateActualMessage('予算', undo));
      setUndo(null);
      await reload();
      return;
    }
    await add(undo);
    setNotice(`元に戻しました: ${kpiRowLine(undo)}`);
    setUndo(null);
  }

  const set = (key: keyof typeof EMPTY_FORM) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  const amountField = (key: keyof typeof EMPTY_FORM, placeholder: string) => (
    <input value={form[key]} placeholder={placeholder} inputMode="numeric" onChange={set(key)} style={{ ...INPUT_STYLE, width: 110 }} />
  );

  return (
    <div>
      <p style={{ color: 'var(--text-mute)', fontSize: 12, marginBottom: 8, lineHeight: 1.6 }}>
        予算 (計画) を実績と<strong>同じ期 (YYYY-MM)</strong> で入力すると、経営サマリーに予算実績差異 (BVA)・達成率が
        表示されます。達成率は<strong>予算と実績の両方が在る期だけ</strong>で算定します（片側しか無い月は対象外）。
      </p>
      <div data-kpi-form="budgets" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <LabeledField label="期間 (月)">
          <input type="month" value={form.period} placeholder="YYYY-MM" onChange={set('period')} style={{ ...INPUT_STYLE, width: 150 }} />
        </LabeledField>
        <LabeledField label="事業名">
          <input value={form.unit} placeholder="事業名" onChange={set('unit')} style={{ ...INPUT_STYLE, width: 120 }} />
        </LabeledField>
        <LabeledField label="売上高の予算 (円)">{amountField('revenue', '売上高(予算)')}</LabeledField>
        <LabeledField label="売上原価 (円)">{amountField('cogs', '売上原価')}</LabeledField>
        <LabeledField label="広告費 (円)">{amountField('advertising', '広告費')}</LabeledField>
        <LabeledField label="販管費 (円)">{amountField('sga', '販管費')}</LabeledField>
        <LabeledField label="減価償却費 (円)">{amountField('depreciation', '減価償却費')}</LabeledField>
        <button type="button" onClick={() => void submit.run(onAdd)} disabled={submit.busy}>予算を追加</button>
      </div>
      {error && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 6 }}>{error}</div>}
      {notice && <div role="status" data-kpi-notice="budgets" style={{ color: 'var(--success)', fontSize: 12, marginTop: 6 }}>{notice}</div>}

      {variance === null && budgets.length > 0 && actuals.length > 0 && (
        <p role="alert" style={{ color: 'var(--warning)', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          予算と実績で期 (YYYY-MM) が 1 つも重なっていないため、達成率を算定できません。実績と同じ月の予算を入力してください。
        </p>
      )}

      {variance && (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
            <Tile label="売上 達成率" value={variance.revenue.achievementPct === null ? '—' : `${variance.revenue.achievementPct}%`} sub={`予算 ${safeYen(variance.revenue.budget)} / 実績 ${safeYen(variance.revenue.actual)}`} />
            <Tile label="営業利益 達成率" value={variance.operatingProfit.achievementPct === null ? '—' : `${variance.operatingProfit.achievementPct}%`} sub={`差異 ${variance.operatingProfit.variance >= 0 ? '+' : ''}${safeYen(variance.operatingProfit.variance)}`} />
          </div>
          <p style={{ color: 'var(--text-mute)', fontSize: 11, lineHeight: 1.6 }}>
            {`対象: ${budgetComparedRangeLabel(variance.alignment)}（予算と実績の両方が在る期）`}
            {/* **1 回だけ呼んで束ねる。** 関門と補間で 2 度呼ぶと、`tsc` は跨いで絞れないので
                補間側の型は `string | null` のまま —— 裸の `${}` なら文字列 "null" を刷る形である
                (純粋関数なので今は同じ値が返るが、型で守られてはいない)。 */}
            {unmatchedNote !== null && (
              <span style={{ color: 'var(--warning)' }}>{`。${unmatchedNote}です`}</span>
            )}
          </p>
        </>
      )}

      {duplicateNote !== null && (
        <p role="alert" style={{ color: 'var(--warning)', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          {duplicateNote}
        </p>
      )}
      {unreadableNote !== null && (
        <p role="alert" data-unreadable-periods={readable.dropped} style={{ color: 'var(--warning)', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          {unreadableNote}
        </p>
      )}
      {undo !== null && (
        <UndoBar mark="budgets" line={kpiRowLine(undo)} busy={submit.busy} onUndo={() => fireReported(submit.run(onUndo))} />
      )}
      {budgets.length > 0 ? (
        <>
        <YearPick label="予算" {...budgetsWindow.picker} />
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--text-mute)' }}>
              <th style={{ padding: '4px 8px' }}>期間</th>
              <th style={{ padding: '4px 8px' }}>事業</th>
              <th style={{ padding: '4px 8px', textAlign: 'right' }}>売上高(予算)</th>
              <th style={{ padding: '4px 8px' }} />
            </tr>
          </thead>
          <tbody>
            {budgetsWindow.visible.map((r) => (
              <tr key={r.id} style={{ borderTop: '1px solid var(--border)' }}>
                {/* 実績の一覧と同じ理由 (素の購読を描くので、値は画面の側で型から読む)。 */}
                <td style={{ padding: '4px 8px' }}>{displayField(r.data.period)}</td>
                <td style={{ padding: '4px 8px' }}>{displayField(r.data.unit, MAX_KPI_UNIT_CHARS)}</td>
                <td style={{ padding: '4px 8px', textAlign: 'right' }}>{kpiAmountText(r.data.revenue)}</td>
                <td style={{ padding: '4px 8px' }}>
                  <button type="button" onClick={() => fireReported(submit.run(() => onRemove(r.id, r.data)))} aria-label="削除">×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <RowWindowMore hidden={budgetsWindow.hidden} total={budgetsWindow.total} showMore={budgetsWindow.showMore} />
        </>
      ) : (
        <p style={{ color: 'var(--text-mute)', fontSize: 13, marginTop: 12 }}>
          予算を入力すると、実績との差異 (BVA) が算出されます。
        </p>
      )}
    </div>
  );
}

// --- Balance sheet (財政状態) panel — drives BS指標 ----------------------

const EMPTY_BS = { asOf: '', currentAssets: '', cash: '', inventory: '', accountsReceivable: '', fixedAssets: '', currentLiabilities: '', accountsPayable: '', fixedLiabilities: '', interestBearingDebt: '', ordinaryProfit: '', netIncome: '' };

function BalanceSheetPanel() {
  const { records, add, remove } = useCollection<BalanceSheet>(BALANCE_SHEET_COLLECTION);
  const [form, setForm] = useState(EMPTY_BS);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  /** 「×」で消した直前の 1 件 (「元に戻す」の控え)。保存はしない。 */
  const [undo, setUndo] = useState<BalanceSheet | null>(null);

  // 「現在」の 1 件は**基準日**で選ぶ (入力した順ではない —— パス 127。それまでは最後に入力した
  // 控えを使い、古い基準日を後から入れると経営サマリー・書面 §4・計算書類が古い方を「現在」とした)。
  const latest = currentBalanceSheet(records) ?? undefined;
  const bsRows = useMemo(() => [...records].sort(compareBalanceSheetRecords), [records]);
  // 履歴の表の窓 (T-201): 復元で入る大量の行を全部描くと画面が止まる (20,000 行で 211 秒)。
  const bsWindow = useYearWindow(bsRows, asOfOfRow);
  const choiceNote = useMemo(() => balanceSheetChoiceNote(records, latest ?? null), [records, latest]);
  const submit = useSubmitGuard();
  /*
   * **整えるのは 1 度** (2026-09-24 · パス 445) —— それまで `normalizeBalanceSheet` を
   * 2 度呼んでおり、どちらの結果も `unreadableFields` (パス 444 の名簿) を捨てていた。
   * 1 つにすると名簿が画面へ届き、下の 2 つの断りが**同じ控え**について述べる。
   */
  const read = useMemo(() => (latest ? normalizeBalanceSheet(latest.data) : undefined), [latest]);
  // 欄の無い控えも 0 と読んでから集計する (NaN のタイルを出さない)。
  const metrics = useMemo(() => (read ? computeBalanceSheetMetrics(read) : undefined), [read]);
  /** 倒した欄を述べる 1 文 (パス 444 の 4 つの面に続く**5 つ目**)。無ければ `null`。 */
  const unreadableNote = read === undefined ? null : unreadableBalanceSheetNote(read.unreadableFields);
  // **2026-09-10 に配線した。** それまでこの 101 行は検査からしか呼ばれていなかった
  // (`balanceSheet.ts` の冒頭に経緯)。算定できない欄は「—」で、**なぜ算定できないかを
  // 隣で言う** —— 「借入なし」と「入力していない」を同じ顔で出さないため。
  const insights = useMemo(() => (read ? computeBalanceSheetInsights(read) : undefined), [read]);

  /**
   * 知らせの文に入れる 1 行。基準日は型から読み、天井を通す (消した控えは選別していない
   * 素の行で、復元で入った基準日は文字列でないことも極端に長いことも在る)。
   */
  const bsLine = (e: BalanceSheet): string => {
    const asOf = displayField(balanceSheetAsOfKey(e.asOf));
    return asOf === '' ? '基準日なし' : `基準日 ${asOf}`;
  };

  async function onAdd() {
    setNotice(undefined);
    // 基準日は選ぶ欄なので、空のときは形式の話をしない。
    if (form.asOf === '') {
      setError('基準日を選んでください。');
      return;
    }
    try {
      const parsed = parseBalanceSheet(form);
      setError(undefined);
      setUndo(null);
      await add(parsed);
      setNotice(`保存しました: ${bsLine(parsed)}`);
      setForm(EMPTY_BS);
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
    }
  }

  /** 行の「×」。消した控えは「元に戻す」のために取っておく (直前の 1 件だけ)。 */
  async function onRemove(id: string, stored: BalanceSheet) {
    setError(undefined);
    setNotice(undefined);
    await remove(id);
    setUndo(stored);
  }

  async function onUndo() {
    if (undo === null) return;
    await add(undo);
    setNotice(`元に戻しました: ${bsLine(undo)}`);
    setUndo(null);
  }

  const set = (key: keyof typeof EMPTY_BS) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  /** 金額の欄 (数字のキーボードを出す)。 */
  const amountField = (key: keyof typeof EMPTY_BS, placeholder: string) => (
    <input value={form[key]} placeholder={placeholder} inputMode="numeric" onChange={set(key)} style={{ ...INPUT_STYLE, width: 120 }} />
  );

  return (
    <div>
      <p style={{ color: 'var(--text-mute)', fontSize: 12, marginBottom: 4, lineHeight: 1.6 }}>
        貸借対照表 (最新時点) を入力すると、自己資本比率・流動比率などが経営サマリーに表示されます。
        <strong>空欄は 0 円ではなく「未入力」として扱います —— 本当に 0 円 (借入が無い・売上債権が無い等) なら 0 と入力してください。</strong>
      </p>
      <details data-kpi-bs-howto style={{ marginBottom: 8 }}>
        <summary style={{ color: 'var(--text-mute)', fontSize: 12, cursor: 'pointer' }}>空欄と 0 の違い・内数の欄を詳しく見る</summary>
        <p style={{ color: 'var(--text-mute)', fontSize: 12, margin: '6px 0 0', lineHeight: 1.6 }}>
          総資産利益率・自己資本利益率も経営サマリーに表示され、スコアカードの安全性に自己資本比率が加点されます。
          <br />
          現預金・棚卸資産・売上債権・仕入債務は内数で、<strong>空欄にすると 0 円ではなく「未入力」として扱い、
          当座比率・現金化日数・運転資本は算定しません</strong>。
          本当に 0 円のとき (現金商売で売上債権が無い等) は 0 と入力してください。
          <br />
          有利子負債 (借入金・社債など利息の付く負債) は固定負債・流動負債の内数です。
          <strong>空欄のままだとネットデット・有利子負債比率・実質債務超過の判定は算定しません</strong> ——
          空欄を「借入なし」と読むと、どの利用者にも「実質無借金」という都合の良い答えが出てしまうためです。
          <strong>借入が無いなら 0 と入力してください。</strong>
          <br />
          経常利益は、決算書の損益計算書に在る 1 年分の額です。入れると、下の「決算ごとの財務指標」に経常利益率が出ます。
        </p>
      </details>
      <div data-kpi-form="bs" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <LabeledField label="基準日">
          <input type="date" value={form.asOf} placeholder="基準日" onChange={set('asOf')} style={{ ...INPUT_STYLE, width: 150 }} />
        </LabeledField>
        <LabeledField label="流動資産 (円)">{amountField('currentAssets', '流動資産')}</LabeledField>
        <LabeledField label="うち現預金 (円)">{amountField('cash', '現預金')}</LabeledField>
        <LabeledField label="うち棚卸資産 (円)">{amountField('inventory', '棚卸資産')}</LabeledField>
        <LabeledField label="うち売上債権 (円)">{amountField('accountsReceivable', '売上債権')}</LabeledField>
        <LabeledField label="固定資産 (円)">{amountField('fixedAssets', '固定資産')}</LabeledField>
        <LabeledField label="流動負債 (円)">{amountField('currentLiabilities', '流動負債')}</LabeledField>
        <LabeledField label="うち仕入債務 (円)">{amountField('accountsPayable', '仕入債務')}</LabeledField>
        <LabeledField label="固定負債 (円)">{amountField('fixedLiabilities', '固定負債')}</LabeledField>
        <LabeledField label="うち有利子負債 (円)">{amountField('interestBearingDebt', '有利子負債')}</LabeledField>
        {/* 経常利益と当期純利益は赤字 (マイナス) も入る。数字だけのキーボードには「−」が無い端末が在るので、ふつうのキーボードのままにする。 */}
        <LabeledField label="経常利益 (円・赤字は −・無くてもよい)">
          <input value={form.ordinaryProfit} placeholder="経常利益" onChange={set('ordinaryProfit')} style={{ ...INPUT_STYLE, width: 120 }} />
        </LabeledField>
        <LabeledField label="当期純利益 (円・赤字は −)">
          <input value={form.netIncome} placeholder="当期純利益" onChange={set('netIncome')} style={{ ...INPUT_STYLE, width: 120 }} />
        </LabeledField>
        <button type="button" onClick={() => void submit.run(onAdd)} disabled={submit.busy}>貸借対照表 (BS) を保存</button>
      </div>
      {error && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 6 }}>{error}</div>}
      {notice && <div role="status" data-kpi-notice="bs" style={{ color: 'var(--success)', fontSize: 12, marginTop: 6 }}>{notice}</div>}

      {/*
        * **倒した欄をこの画面でも述べる** (2026-09-24 · パス 445)。
        *
        * パス 444 は名簿を 4 つの面 (書面 §4 の caption・書面 §5・経営ハイライト・
        * 経営サマリーの画面) へ配線したが、**貸借対照表を打ち込む当の画面**が抜けていた。
        * 実測 (直す前): 流動資産に真偽値が入った控えで、この画面は
        * 「自己資本比率 -100% / 純資産 -￥4,000,000 / 流動比率 0%」を理由 1 文も無しで出していた。
        * ここは入力欄の真下なので、**直す手にいちばん近い面**である。
        */}
      {unreadableNote !== null && (
        <p role="alert" data-bs-unreadable style={{ color: 'var(--warning)', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          ⚠ {unreadableNote}
        </p>
      )}
      {metrics && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
          <Tile label="自己資本比率" value={metrics.equityRatioPct === null ? '—' : `${metrics.equityRatioPct}%`} sub={`純資産 ${safeYen(metrics.netAssets)}`} />
          <Tile label="流動比率" value={metrics.currentRatioPct === null ? '—' : `${metrics.currentRatioPct}%`} />
          <Tile label="総資産利益率" value={metrics.roaPct === null ? '—' : `${metrics.roaPct}%`} />
          <Tile label="自己資本利益率" value={metrics.roePct === null ? '—' : `${metrics.roePct}%`} />
        </div>
      )}
      {insights && (
        <div style={{ margin: '12px 0' }} data-bs-insights>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Tile label="運転資本" value={safeYen(insights.workingCapital)} sub="流動資産 − 流動負債" />
            <Tile
              label="ネットデット"
              value={insights.netDebt === null ? '—' : safeYen(insights.netDebt)}
              sub={insights.netDebt === null ? '有利子負債と現預金の両方が要ります' : insights.netCashPositive === true ? '実質無借金 (現預金が上回る)' : '有利子負債 − 現預金'}
            />
            <Tile
              label="有利子負債比率"
              value={insights.interestBearingDebtRatioPct === null ? '—' : `${insights.interestBearingDebtRatioPct}%`}
              sub="有利子負債 ÷ 総資産"
            />
            <Tile
              label="固定長期適合率"
              value={insights.fixedLongTermFitPct === null ? '—' : `${insights.fixedLongTermFitPct}%`}
              sub="100% 以下が目安"
            />
            <Tile
              label="D/E レシオ"
              value={insights.debtToEquityPct === null ? '—' : `${insights.debtToEquityPct}%`}
              sub="総負債 ÷ 純資産"
            />
          </div>
          {/* 原因ごとの言い分けは `netDebtUnavailableNote` が 1 つ持つ (パス 445 ・ 画面は刷るだけ)。 */}
          {netDebtUnavailableNote(insights, read?.unreadableFields) !== null && (
            <p style={{ color: 'var(--text-mute)', fontSize: 12, marginTop: 6, lineHeight: 1.6 }} data-netdebt-cause>
              {netDebtUnavailableNote(insights, read?.unreadableFields)}
            </p>
          )}
        </div>
      )}
      {metrics?.insolvent && (
        <div style={{ color: 'var(--danger)', fontSize: 12 }}>⚠ 純資産がマイナス（債務超過）です。</div>
      )}
      {insights?.substantiveInsolvencyRisk === true && (
        <div role="alert" style={{ color: 'var(--warning)', fontSize: 12, marginTop: 6, lineHeight: 1.6 }}>
          ⚠ 純資産は正ですが、ネットデット（有利子負債 − 現預金）が純資産を上回っています（実質債務超過の懸念）。
          借入の返済計画と資金繰りを確認してください。
        </div>
      )}
      {choiceNote !== null && (
        <p role="alert" style={{ color: 'var(--warning)', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          {choiceNote}
        </p>
      )}
      {undo !== null && (
        <UndoBar mark="bs" line={bsLine(undo)} busy={submit.busy} onUndo={() => fireReported(submit.run(onUndo))} />
      )}
      {bsRows.length > 0 && <YearPick label="貸借対照表" {...bsWindow.picker} />}
      {bsRows.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, marginTop: 8 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--text-mute)' }}>
              <th style={{ padding: '4px 8px' }}>基準日</th>
              <th style={{ padding: '4px 8px' }}>入力</th>
              <th style={{ padding: '4px 8px', textAlign: 'right' }}>純資産</th>
              <th style={{ padding: '4px 8px' }}>使用</th>
              <th style={{ padding: '4px 8px' }} />
            </tr>
          </thead>
          <tbody>
            {bsWindow.visible.map((r) => (
              <tr key={r.id} data-bs-row={r.id === latest?.id ? 'current' : 'other'} style={{ borderTop: '1px solid var(--border)' }}>
                {/* 天井を通す —— 復元で入った基準日は長さを見ていない (保管した自由文の天井・パス 419 の家系)。 */}
                <td style={{ padding: '4px 8px' }}>{displayField(balanceSheetAsOfKey(r.data.asOf)) || '基準日なし'}</td>
                <td style={{ padding: '4px 8px', color: 'var(--text-mute)' }}>{parseTimestamp(r.createdAt)?.toLocaleString('ja-JP') ?? '時刻不明'}</td>
                <td style={{ padding: '4px 8px', textAlign: 'right' }}>{safeYen(computeBalanceSheetMetrics(normalizeBalanceSheet(r.data)).netAssets)}</td>
                <td style={{ padding: '4px 8px' }}>{r.id === latest?.id ? '使用中' : ''}</td>
                <td style={{ padding: '4px 8px' }}>
                  <button type="button" onClick={() => fireReported(submit.run(() => onRemove(r.id, r.data)))} aria-label="削除">×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {bsRows.length > 0 && <RowWindowMore hidden={bsWindow.hidden} total={bsWindow.total} showMore={bsWindow.showMore} />}
    </div>
  );
}

// --- Page -------------------------------------------------------------

/** 移動の指示で預かった面 (「今やること」・コンシェルジュが名指す)。読めない鍵は入力。 */
export function initialKpiView(view: unknown): KpiViewKey {
  const hit = KPI_VIEWS.find((v) => v.key === view);
  return hit ? hit.key : 'input';
}

export function KpiPage() {
  const { data, source, status, errorMessage, errorKind, refresh, isConfigured } = useServiceData(
    'kpi',
    SNAPSHOT.kpi,
  );
  const { units, aggregate, isMock } = data;
  const [selectedId, setSelectedId] = useState<string>('all');
  // 区画を 3 つの面に分けて切り替える (2026-12-13 · スマホで約 3.5 枚あった)。どの面も描いたまま (`hidden`)。
  const [intent] = useState(() => takeNavigationIntent('kpi'));
  const [kpiView, setKpiView] = useState(() => initialKpiView(intent?.view));
  const panel = (key: KpiViewKey) => ({ 'data-kpi-panel': key, hidden: kpiView !== key });

  const selected = useMemo<Unit>(() => {
    if (selectedId === 'all') return aggregate as Unit;
    return (units.find((u) => u.id === selectedId) ?? aggregate) as Unit;
  }, [selectedId, units, aggregate]);

  return (
    <div>
      <StatusBar
        who="経営指標・損益分岐点"
        serviceId="kpi"
        source={source}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        onRefresh={refresh}
        isConfigured={isConfigured}
      />

      {isMock && (
        <div style={{
          background: 'rgba(251, 191, 36, 0.12)',
          border: '1px solid var(--warning)',
          color: 'var(--warning)',
          padding: '8px 12px',
          borderRadius: 6,
          fontSize: 12,
          margin: '12px 0',
        }}>
          ⚠ 模擬データ表示中 — 実数値を反映するには Phase 6 で <code>KpiDataSource</code> アダプタを実装し、
          会計 API (freee / Xero / Google Sheets) に接続してください。
        </div>
      )}

      <div role="group" aria-label="KPI の面" data-kpi-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {KPI_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={kpiView === v.key}
            data-kpi-view={v.key}
            className={kpiView === v.key ? 'primary' : undefined}
            onClick={() => setKpiView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div {...panel('input')}>
      <Section title="実績入力 — この端末に保存 (実データで重要指標を再計算)">
        <ActualsPanel />
      </Section>

      <Section title="予算入力 — 予算実績差異 (BVA)">
        <BudgetPanel />
      </Section>

      <Section title="財政状態入力 — 貸借対照表 (総資産利益率/自己資本利益率/自己資本比率/流動比率)">
        <BalanceSheetPanel />
      </Section>

      <Section title="決算ごとの財務指標 (15 種類)">
        <RecordIndicators />
      </Section>
      </div>

      <div {...panel('improve')}>
      <Section title="月次改善の輪 — 目標・打ち手・翌月の検証">
        <KpiImprovementPanel />
      </Section>
      </div>

      <div {...panel('analysis')}>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '12px 0' }}>
        <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>事業 (模擬データ):</span>
        <select
          value={selectedId}
          aria-label="表示する事業 (模擬データ)"
          onChange={(e) => setSelectedId(e.target.value)}
          style={{
            background: 'var(--bg)',
            border: '1px solid var(--control-border)',
            borderRadius: 10,
            color: 'var(--text)',
            padding: '6px 10px',
            fontSize: 13,
          }}
        >
          <option value="all">全社合算</option>
          {units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
        </select>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
        <Tile label="売上高" value={yen.format(selected.fundamentals.revenue)} />
        <Tile label="損益分岐点 (BEP)" {...bepDisplay(selected.kpi, (n) => yen.format(n), `比率 ${pct(selected.kpi.bepRatio)}`)} />
        <Tile label="安全余裕率" value={pctOrDash(selected.kpi.safetyMargin)} sub="高いほど安全" />
        {/* **上の実績タイル群と同じ答え方にする。** 2026-09-08 まで、こちらは
            `pct` で「0.0%」・上は `pctOrDash` で「—」を刷っており、**同じラベルの
            タイルが 1 ページに 2 つ在って答えが違った** (値の双子のうち
            main 側だけが 0 に倒れていた)。 */}
        <Tile label="限界利益率" value={pctOrDash(selected.kpi.contributionRatio)} />
        <Tile label="営業利益" value={yen.format(selected.kpi.operatingProfit)} sub={`営業レバレッジ ${selected.kpi.operatingLeverage.toFixed(2)}x`} />
      </div>

      <Section title="時系列推移 — 売上・損益分岐点・営業利益 (直近 30 期)">
        <TimeSeriesChart unit={selected} />
      </Section>

      <div style={{ display: 'flex', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 2, minWidth: 'min(320px, 100%)' }}>
          <Section title="損益分岐点グラフ">
            <BepDiagram unit={selected} />
          </Section>
        </div>
        <div style={{ flex: 1, minWidth: 'min(240px, 100%)' }}>
          <Section title="費用構成">
            <DonutChart unit={selected} />
          </Section>
        </div>
      </div>

      <Section title="事業別比較">
        <UnitBars units={units as Unit[]} />
      </Section>
      </div>
    </div>
  );
}
