/**
 * 事業別 財務分析ビュー (Phase 2) — 各事業の概算財務から 15 指標を算出し、
 * レーダー / 折れ線 / 円 / 棒 の 4 種チャート + 指標テーブルで可視化する。
 *
 * データ源: BusinessPage と同じ事業ユニット (月次 KPI + 履歴)。
 * deriveBusinessFinancials → computeFinancialRatios → radarAxes で連動する。
 *
 * **概算であり財務助言ではありません。**
 */
import { guardNumber, readNumberOr0, readNumberOrNull, type NumSpec } from '../data/inputGuards';
import { nonNeg } from '../../shared/num';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { calcCorporateTax, type CorporateTaxRates } from '../../shared/taxCorporate';
import type { BusinessConsumptionParams } from '../../shared/taxConsumptionBusiness';
import {
  calcStandardTaxDetailed,
  compareBusinessTaxMethodsWithStandard,
  isTaxExempt,
  canUseSimplified,
  EXEMPTION_THRESHOLD,
  SIMPLIFIED_ELIGIBILITY_THRESHOLD,
} from '../../shared/taxConsumptionBusiness';
import {
  CREDIT_METHOD_LABEL,
  defaultInvoiceRateKey,
  invoiceRateOf,
  invoiceRateOptions,
  standardCardInput,
  standardCardIssues,
  standardCreditNote,
  standardPayableLine,
  type CardCreditMethod,
  type StandardCardFields,
} from '../data/standardTaxCard';
import { loadConsumptionInputs, saveConsumptionSection, type CorporateInputs, type SummaryInputs } from '../data/consumptionInputs';
import {
  THIRTY_PERCENT_RATE,
  TWENTY_PERCENT_MEASURE_END,
  TWENTY_PERCENT_RATE,
  thirtyPercentMeasureStatus,
  thirtyPercentMeasureYearsLabel,
  twentyPercentMeasureStatus,
  type SimplifiedBusinessType,
  type ConsumptionTaxMethod,
  type TaxpayerKind,
} from '../../shared/taxConsumption';
import { formatDate } from '../../shared/bankFormat';
import { deriveBusinessFinancials, type MonthlyBusinessKpi } from '../data/businessFinancials';
import { AxonometricCharts } from './AxonometricCharts';
import { computeFinancialRatios, radarAxes, defaultBandAxes, defaultBandNote, type FinancialRatios, type RadarAxis } from '../data/financialRatios';
import { diagnoseFinancials, levelOf, type HealthGrade, type HealthLevel } from '../data/financialDiagnosis';
import type { HealthBands, RadarBands } from '../../shared/financialHealthBands';
import { ratiosToCsv, statementToCsv } from '../data/financialCsv';
import { analyzeMarginTrend, type MarginTrend } from '../data/financialTrend';
import { buildFinancialReportMarkdown } from '../data/financialReport';
import { consolidationScope, consolidationLabel } from '../data/consolidation';
import { buildIncomeStatement, buildBalanceSheet, buildCashflowStatement, buildVariableCostingStatement, buildComprehensiveIncome, buildEquityChangeStatement, buildQuarterlyStatement, buildNotesStatement, buildSupplementarySchedule, buildAccountBreakdown, statementEstimateNotes, sumFinancialInputs, type StatementLine } from '../data/financialStatements';
import { localIsoDate } from '../../shared/localDate';
import { CSV_BOM } from '../data/csv';
import { FinanceMap } from './FinanceMap';

export interface FinancialUnit {
  readonly id: string;
  readonly label: string;
  readonly current: MonthlyBusinessKpi;
  /**
   * 過去の月次実績 (古い順)。
   *
   * `{revenue, profit}` だけに絞っていたが、snapshot は元から月次 KPI を丸ごと
   * 持っている。絞ると 3 軸グラフが過去の指標を出せず、当期の値で埋めるしか
   * なくなる (= 無い数字を描くことになる) ので、そのまま通す。
   */
  readonly history: readonly MonthlyBusinessKpi[];
  /** 同梱の模擬データなら true。連結の合算対象から外すために要る (出所が違うものを足さない)。 */
  readonly sample?: boolean;
}

const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });
const PALETTE = ['#5b8def', '#ec9a3d', '#5cb85c', '#e36b6b', '#a06bd2', '#43c3b8', '#d2b06b', '#888'];

function fmtRatio(v: number | null, unit: string): string {
  if (v == null) return '—';
  return `${v.toLocaleString('ja-JP')}${unit}`;
}

// --- レーダー (15 軸・0-100 スコア) --------------------------------------
function RadarChart({ axes }: { axes: ReturnType<typeof radarAxes> }) {
  const size = 360;
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.34;
  const n = axes.length;
  const point = (i: number, score: number) => {
    const theta = -Math.PI / 2 + (i / n) * 2 * Math.PI;
    const rr = (score / 100) * radius;
    return { x: cx + Math.cos(theta) * rr, y: cy + Math.sin(theta) * rr };
  };
  /**
   * **算定できた軸だけで多角形を描く。**
   *
   * `score` が `null` の軸を 0 として置くと、頂点が**中心に落ちて**
   * 「最悪の水準」として読める幾何になる (パス 59 の「0 が座標に入ると
   * 主張ではなく幾何になる」/ パス 65 の「欠けた頂点を通る多角形を描かない」)。
   * 仕入が無い事業では棚卸資産回転率と CCC が算定不能なので、
   * 2026-09-08 まで**その 2 頂点が必ず中心に落ちていた。**
   */
  const measured = axes.map((a, i) => ({ a, i })).filter((x) => x.a.score !== null);
  const poly = measured
    .map((x) => point(x.i, x.a.score as number))
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const unscoredKeys = new Set(axes.filter((a) => a.score === null).map((a) => a.key));
  // 軸ラベルは半径の 113% 位置に置き、左右上下に十分な余白 (PAD) を取った viewBox に
  // 収めることで、長いラベル (固定長期適合率 / 売上債権回転率 等) が端で見切れないようにする。
  const PAD_X = 96;
  const PAD_Y = 22;
  return (
    <svg viewBox={`${-PAD_X} ${-PAD_Y} ${size + PAD_X * 2} ${size + PAD_Y * 2}`} width="100%" style={{ maxWidth: size + PAD_X * 2, height: 'auto', display: 'block', margin: '0 auto', overflow: 'visible' }} role="img" aria-label="財務指標レーダー">
      {[20, 40, 60, 80, 100].map((lvl) => (
        <polygon key={lvl} points={axes.map((_, i) => point(i, lvl)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} fill="none" stroke="#e8d5e2" strokeDasharray="2,3" />
      ))}
      {axes.map((a, i) => {
        const outer = point(i, 100);
        const lp = point(i, 113);
        const anchor = Math.abs(lp.x - cx) < 8 ? 'middle' : lp.x > cx ? 'start' : 'end';
        return (
          <g key={a.key}>
            <line x1={cx} y1={cy} x2={outer.x} y2={outer.y} stroke="#e8d5e2" />
            {/* 未評価の軸はラベルを暗くし、末尾に印を付ける (頂点が無い理由を図の中で示す)。 */}
            <text x={lp.x} y={lp.y} fontSize={9} fill={unscoredKeys.has(a.key) ? 'var(--text-muted)' : 'var(--text)'} textAnchor={anchor} dominantBaseline="middle">
              {unscoredKeys.has(a.key) ? `${a.label}（未評価）` : a.label}
            </text>
          </g>
        );
      })}
      <polygon points={poly} fill="rgba(91,141,239,0.20)" stroke="#5b8def" strokeWidth={2} />
      {measured.map((x) => { const p = point(x.i, x.a.score as number); return <circle key={x.a.key} cx={p.x} cy={p.y} r={2.5} fill="#5b8def" />; })}
    </svg>
  );
}

// --- 折れ線 (営業利益率の推移) ------------------------------------------
function LineChart({ values }: { values: number[] }) {
  const W = 360, H = 140, P = 28;
  if (values.length < 2) return <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>履歴データが不足しています</div>;
  const min = Math.min(0, ...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const x = (i: number) => P + (i / (values.length - 1)) * (W - P * 2);
  const y = (v: number) => H - P - ((v - min) / range) * (H - P * 2);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxWidth: W, height: 'auto', display: 'block' }} role="img" aria-label="営業利益率の推移">
      <line x1={P} y1={y(0)} x2={W - P} y2={y(0)} stroke="#e8d5e2" strokeDasharray="2,3" />
      <polyline fill="none" stroke="#5cb85c" strokeWidth={2} points={pts} />
      {values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={2.5} fill="#5cb85c" />)}
      <text x={P} y={12} fontSize={9} fill="var(--text-muted)">営業利益率の推移 (%)</text>
    </svg>
  );
}

// --- 円 (売上構成) ------------------------------------------------------
function PieChart({ slices }: { slices: { label: string; value: number; color: string }[] }) {
  const size = 150, cx = size / 2, cy = size / 2, r = size * 0.42;
  // **`|| 1` は 0 除算の守りに見えて、NaN も吸い込む** —— `NaN` は falsy なので
  // 合計が NaN のとき縮尺が黙って 1 に化け、凡例は `(NaN/1*100).toFixed(1)` =
  // **「NaN%」**を刷っていた (実測・パス 205)。金額は負を取らない量なので
  // `nonNeg` で落としてから合計する (こうすると `|| 1` は本来の 0 除算の守りだけになる)。
  const total = slices.reduce((s, x) => s + nonNeg(x.value), 0) || 1;
  let angle = -Math.PI / 2;
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label="売上構成">
        {slices.map((s) => {
          const frac = nonNeg(s.value) / total;
          const a0 = angle;
          const a1 = angle + frac * 2 * Math.PI;
          angle = a1;
          const large = a1 - a0 > Math.PI ? 1 : 0;
          const x0 = cx + Math.cos(a0) * r, y0 = cy + Math.sin(a0) * r;
          const x1 = cx + Math.cos(a1) * r, y1 = cy + Math.sin(a1) * r;
          if (frac <= 0) return null;
          return <path key={s.label} d={`M${cx},${cy} L${x0.toFixed(1)},${y0.toFixed(1)} A${r},${r} 0 ${large} 1 ${x1.toFixed(1)},${y1.toFixed(1)} Z`} fill={s.color} stroke="var(--bg)" strokeWidth={1} />;
        })}
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {slices.map((s) => (
          <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
            <span style={{ width: 10, height: 10, background: s.color, borderRadius: 2, display: 'inline-block' }} />
            {s.label} {((nonNeg(s.value) / total) * 100).toFixed(1)}%
          </div>
        ))}
      </div>
    </div>
  );
}

// --- 棒 (1指標の事業間比較) --------------------------------------------
/**
 * 1 指標の事業間比較 (横棒)。**符号を長さに畳まない。**
 *
 * 2026-09-08 まで `w = Math.abs(v) / max` で棒を引いていたので、
 * **営業利益率 −50% の事業が +12.5% の事業より長い棒を得ていた**
 * (実測: A 社 +12.5% → 25% / **B 社 −50% → 100%**)。比較の図で
 * 「最も悪い事業が最も長い」形である。しかも色は `PALETTE[i]` = **並び順**なので
 * 符号を伝えず、右端の数字だけが本当のことを言っていた
 * (パス 59「0 は座標に入ると主張ではなく幾何になる」の同族・2026-09-08 · パス 93)。
 *
 * ここは **0 を基準線に置き、正は右・負は左**へ伸ばす。負は危険色にして、
 * 図だけを見ても向きが分かるようにする (`Stat` と同じ `#ef4444`)。
 *
 * **算定不能 (null) は棒を描かない。** ただし実測 0% も長さ 0 なので、
 * 図の上でこの 2 つは区別が付かない —— 区別は右端の数字 (`fmtRatio` が「—」) と
 * 行の `title` が持つ。図に無い情報を図が持っているふりはしない。
 */
export function BarChart({ rows, unit }: { rows: { label: string; value: number | null }[]; unit: string }) {
  // 算定できた値だけで尺度を決める (null を 0 として混ぜない)。
  const known = rows.map((r) => r.value).filter((v): v is number => v != null);
  const lo = Math.min(0, ...known);
  const hi = Math.max(0, ...known);
  const span = hi - lo || 1; // 全部 0 のときの 0 除算を避ける
  const zeroPct = ((0 - lo) / span) * 100;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {rows.map((r, i) => {
        const v = r.value;
        // 負は基準線から左へ、正は基準線から右へ。null は描かない。
        const left = v == null ? 0 : ((Math.min(v, 0) - lo) / span) * 100;
        const width = v == null ? 0 : (Math.abs(v) / span) * 100;
        const color = v != null && v < 0 ? 'var(--danger)' : PALETTE[i % PALETTE.length];
        return (
          <div key={r.label} data-bar-row={r.label} style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 1.2fr) 2fr 64px', alignItems: 'center', gap: 8, fontSize: 11 }}>
            <span title={v == null ? `${r.label}（算定不能）` : r.label} style={{ color: 'var(--text-mute)', overflowWrap: 'anywhere', lineHeight: 1.25 }}>{r.label}</span>
            <div style={{ background: 'var(--bg)', borderRadius: 3, height: 14, position: 'relative' }}>
              {/* 0 の基準線。負の値が 1 つも無ければ左端に重なるので出さない。 */}
              {lo < 0 && (
                <div data-bar-zero="" style={{ position: 'absolute', left: `${zeroPct}%`, top: 0, bottom: 0, width: 1, background: 'var(--border)' }} />
              )}
              {v != null && (
                <div data-bar-fill={r.label} style={{ position: 'absolute', left: `${left}%`, width: `${width}%`, height: '100%', background: color, borderRadius: 3 }} />
              )}
            </div>
            <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtRatio(r.value, unit)}</span>
          </div>
        );
      })}
    </div>
  );
}

// --- 指標テーブル -------------------------------------------------------
const RATIO_ROWS: { key: keyof FinancialRatios; label: string; unit: string; money?: boolean }[] = [
  { key: 'equityRatioPct', label: '自己資本比率', unit: '%' },
  { key: 'currentRatioPct', label: '流動比率', unit: '%' },
  { key: 'fixedLongTermFitPct', label: '固定長期適合率', unit: '%' },
  { key: 'debtToMonthlySalesRatio', label: '借入金月商倍率', unit: 'ヶ月' },
  { key: 'debtRepaymentYears', label: '債務償還年数', unit: '年' },
  { key: 'operatingMarginPct', label: '営業利益率', unit: '%' },
  { key: 'ordinaryMarginPct', label: '経常利益率', unit: '%' },
  { key: 'netMarginPct', label: '当期純利益率', unit: '%' },
  { key: 'netProfit', label: '当期純利益', unit: '', money: true },
  { key: 'laborSharePct', label: '労働分配率', unit: '%' },
  { key: 'ebitda', label: '償却前営業利益', unit: '', money: true },
  { key: 'ebitdaMarginPct', label: '償却前営業利益率', unit: '%' },
  { key: 'receivablesTurnover', label: '売上債権回転率', unit: '倍' },
  { key: 'inventoryTurnover', label: '棚卸資産回転率', unit: '倍' },
  { key: 'cccDays', label: '現金化日数', unit: '日' },
  { key: 'roaPct', label: '総資産利益率', unit: '%' },
  { key: 'roePct', label: '自己資本利益率', unit: '%' },
  // NOPAT / ROIC は round 68 から計算していたが表に無かった (計算しているのに出していない)。
  // 実効税率 (台帳 `finance.effectiveTaxRate`) は NOPAT と当期純利益の両方に効く (パス 493 から)。
  { key: 'nopat', label: '税引後営業利益', unit: '', money: true },
  { key: 'roicPct', label: '投下資本利益率', unit: '%' },
];

const BAR_OPTIONS: { key: keyof FinancialRatios; label: string; unit: string }[] = [
  { key: 'operatingMarginPct', label: '営業利益率', unit: '%' },
  { key: 'equityRatioPct', label: '自己資本比率', unit: '%' },
  { key: 'roePct', label: '自己資本利益率', unit: '%' },
  { key: 'roaPct', label: '総資産利益率', unit: '%' },
  { key: 'ebitdaMarginPct', label: '償却前営業利益率', unit: '%' },
  { key: 'cccDays', label: '現金化日数', unit: '日' },
];

const cardStyle: CSSProperties = {
  background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 10, padding: 14, minWidth: 0,
};

// --- 財務三表 (PL/BS/CF) ------------------------------------------------

/** 諸表タブの識別子。 */
type StatementTab = 'pl' | 'bs' | 'cf' | 'var' | 'ci' | 'soce' | 'quarter' | 'notes' | 'suppl' | 'breakdown';

/**
 * 諸表タブの見出し。**画面のボタンと書き出す CSV の「対象」が同じ物を読む** ——
 * 2 か所に書くと、書き出したファイルが画面と違う書類名を名乗る形になる。
 * 関数にしてあるのは module 直下の const が変異検査の届かない静的な値になるため。
 */
function statementTabs(): readonly (readonly [StatementTab, string])[] {
  return [
    ['pl', '損益計算書'], ['bs', '貸借対照表'], ['cf', 'キャッシュフロー計算書'],
    ['var', '変動損益計算書'], ['ci', '包括利益計算書'], ['soce', '株主資本等変動計算書'],
    ['quarter', '四半期財務諸表'], ['notes', '個別注記表'], ['suppl', '附属明細書'],
    ['breakdown', '勘定科目内訳明細書'],
  ];
}

/** タブ 1 つの見出し。`statementTabs()` は全域なので必ず見つかる。 */
function statementTabLabel(tab: StatementTab): string {
  const hit = statementTabs().find(([k]) => k === tab);
  // 見つからない道は型で塞がれているが、`find` の型は undefined を含む。
  // Stryker disable next-line ConditionalExpression: StatementTab は statementTabs() の全域なので実行時は常に真 (型検査のために残す)
  return hit ? hit[1] : tab;
}

function StatementTable({ lines }: { lines: readonly StatementLine[] }) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
      <tbody>
        {lines.map((l, i) => (
          <tr key={`${l.label}-${i}`} style={l.emphasis ? { fontWeight: 700, background: 'rgba(238,111,168,0.06)' } : undefined}>
            <td style={{ padding: '3px 8px', paddingLeft: 8 + (l.indent ?? 0) * 16, borderBottom: '1px solid var(--border)', color: l.indent ? 'var(--text-mute)' : 'var(--text)' }}>{l.label}</td>
            <td style={{ padding: '3px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
              {l.display ?? (l.amount == null ? '' : yen.format(l.amount))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// --- 法人税等 + 消費税 (概算) ブロック ----------------------------------
/** 簡易課税の事業区分ラベル (第1〜6種・みなし仕入率)。 */
const BIZ_TYPE_LABEL: Record<SimplifiedBusinessType, string> = {
  wholesale: '第1種 卸売業 (みなし仕入率90%)',
  retail: '第2種 小売業 (80%)',
  manufacturing: '第3種 製造業・建設業 (70%)',
  other: '第4種 飲食店業等 (60%)',
  service: '第5種 サービス業 (50%)',
  'real-estate': '第6種 不動産業 (40%)',
};

const CT_METHOD_LABEL: Record<ConsumptionTaxMethod, string> = {
  standard: '本則課税',
  simplified: '簡易課税',
  'twenty-percent': '2割特例',
  'thirty-percent': '3割特例',
};

/** 事業形態の選択肢 (2割特例の期限の帯と 3割特例の対象が区分で決まる)。 */
const TAXPAYER_KIND_LABEL: Record<TaxpayerKind, string> = {
  unknown: '未選択',
  'sole-proprietor': '個人事業者',
  corporation: '法人',
};

/**
 * 経常利益 (ordinaryProfit) を課税所得の概算として `calcCorporateTax` を呼び出し、
 * 法人税等・実効税率・税引後利益を表示するカード。
 *
 * round 58: 任意の精度パラメータ入力欄 (資本金・従業者数・繰越欠損金) を追加。
 * 全欄空のとき → profile 未指定 (従来どおり中小・最小均等割・控除なし)。
 * いずれか入力があるとき → 入力値を profile に乗せて再計算し、
 * 実効税率・税引後利益・法人税等内訳がライブ更新される。
 *
 * 消費税ブロック: 課税売上 (既定 = 年商) と課税仕入 (既定 = 費用から給与・
 * 減価償却・支払利息など不課税/対象外を除いた概算) から、本則課税・簡易課税・
 * 2割特例の納付見込みを `compareBusinessTaxMethods` で比較し、最有利方式と
 * 「法人税等 + 消費税」の税負担合計を表示する。免税判定 (基準期間 1,000 万円
 * 以下) と簡易課税の適用可否 (同 5,000 万円以下) も注記する。
 *
 * 注意:
 * - 会計上の利益と税法上の課税所得の差異 (損金不算入等) は概算では無視する。
 * - 各種税額控除・中間納付・外形標準課税等は考慮しない。
 * - 消費税は預かった税と支払った税の差額を納付する仕組みのため、税引後利益の
 *   計算には含めない (税抜経理を前提)。
 * - 本則課税は、軽減税率 8%・非課税売上 (課税売上割合)・免税売上・インボイスの無い仕入れを
 *   入れられる (2026-12-18 · 組み立ては `data/standardTaxCard.ts`)。空欄なら全部 0。
 * - これは概算試算であり、正確な税額計算・税務助言ではありません。
 */
function CorporateTaxCard({
  ordinaryProfit,
  revenue,
  taxablePurchases,
  corporateTaxRates,
  businessConsumption,
}: {
  ordinaryProfit: number;
  /** 法人税等の率 (台帳の値)。省略すると定数。 */
  corporateTaxRates?: CorporateTaxRates;
  /** 事業者の消費税の率と境目 (台帳の値)。省略すると定数。 */
  businessConsumption?: BusinessConsumptionParams;
  /** 年間課税売上高の既定値 (税抜年商の概算)。 */
  revenue: number;
  /** 年間課税仕入高の既定値 (給与・償却・利息を除いた費用概算)。 */
  taxablePurchases: number;
}) {
  // 2026-12-19: 法人税の欄もこの端末に残す (`consumptionInputs.ts` の節 `corporate`)。初めの値は空欄。
  const [corpLoaded] = useState(() => loadConsumptionInputs());
  const corpInit: Required<CorporateInputs> = { capital: '', employees: '', carryforwardLoss: '', ...corpLoaded.inputs.corporate };
  const [capitalStr, setCapitalStr] = useState(corpInit.capital);
  const [employeesStr, setEmployeesStr] = useState(corpInit.employees);
  const [carryforwardLossStr, setCarryforwardLossStr] = useState(corpInit.carryforwardLoss);
  const corpCurrentJson = JSON.stringify({
    capital: capitalStr, employees: employeesStr, carryforwardLoss: carryforwardLossStr,
  } satisfies Required<CorporateInputs>);
  /** 最後に書いた (または読んだ) 中身。同じなら書かない —— 開いただけで保存領域へ書かない。 */
  const corpLastJson = useRef(JSON.stringify(corpInit));
  const [corpSaveNote, setCorpSaveNote] = useState<string | null>(corpLoaded.note);
  useEffect(() => {
    if (corpCurrentJson === corpLastJson.current) return;
    corpLastJson.current = corpCurrentJson;
    const r = saveConsumptionSection('corporate', JSON.parse(corpCurrentJson) as Record<string, string>);
    setCorpSaveNote(r.ok ? null : r.message);
  }, [corpCurrentJson]);
  /** 法人税の欄の「入力を消す」: 保存した節を消し、3 つの欄を空欄へ戻す (消費税の欄は残す)。 */
  function clearCorpInputs(): void {
    const r = saveConsumptionSection('corporate', {});
    setCorpSaveNote(r.ok ? null : r.message);
    corpLastJson.current = JSON.stringify({ capital: '', employees: '', carryforwardLoss: '' });
    setCapitalStr('');
    setEmployeesStr('');
    setCarryforwardLossStr('');
  }

  // 入力値のパース: 空文字/不正値 → undefined (既定に倒す)
  /**
   * **読み取りはアプリで 1 つ** (2026-09-21 · パス 374)。
   *
   * ここは 2026-09-21 まで `parseFloat(x.replace(/,/g, ''))` だった。`parseFloat` は
   * **読めた所まで読んで残りを捨てる** ので、実測:
   *
   * ```
   *   '1億'     → 1          資本金 1 円として法人税を計算する
   *   '1000万'  → 1000       同上
   *   '12abc'   → 12
   *   '12.5.6'  → 12.5
   * ```
   *
   * `shared/readNumeric.ts` は自分の docblock で「入力欄の文字列を数にする口は
   * 4 つあり、**全部ここを通す**」と述べていたが、**この 5 欄はその 4 つに入っていなかった**
   * (法則 `center-then-count-callers` —— 使っている場所ではなく、同じことをしている場所を数える)。
   * 単位語を解釈しないのは方針どおりだが、**黙って別の数にする**のは方針ではない。
   */
  const capitalParsed = readNumberOrNull(capitalStr) ?? undefined;
  const employeesParsed = readNumberOrNull(employeesStr) ?? undefined;
  const carryforwardLossParsed = readNumberOrNull(carryforwardLossStr) ?? undefined;
  /**
   * 読めなかったときに画面へ出す指摘 (空欄は指摘しない)。
   *
   * **読めない値は「無い」として読む** (`absent: 'null'` —— 上の `readNumberOrNull(...) ?? undefined`)。
   * 資本金・従業者数・繰越欠損金は区分の既定へ、課税売上・課税仕入は決算書の売上高・仕入へ倒れる。
   * パス 493l まで関門の文は「0 円 として計算されています」と言っていたが、実測すると 0 では
   * なかった —— 課税売上に `abc` と打つと、消費税は**決算書の売上高**で計算されていた。
   */
  const CTAX_SPECS = {
    capital: { label: '資本金', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    employees: { label: '従業者数', kind: 'people', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    carryforwardLoss: { label: '繰越欠損金', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    ctSales: { label: '課税売上', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    ctPurchases: { label: '課税仕入', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    // 本則課税をくわしく計算する欄 (2026-12-18)。空欄と読めない値は「無い」= 0 円として読む。
    ctReducedSales: { label: '軽減 8% の売上', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    ctReducedPurchases: { label: '軽減 8% の仕入', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    ctExemptSales: { label: '非課税売上', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    ctExportSales: { label: '免税売上', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    ctUninvoiced: { label: 'インボイスの無い仕入', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    ctExemptOnly: { label: '非課税売上にだけ使う仕入', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
    ctCommon: { label: '共通の仕入', kind: 'money', allowEmpty: true, allowZero: true, min: 0, absent: 'null' },
  } as const satisfies Record<string, NumSpec>;

  // 全欄空なら profile 未指定 → 従来の呼び出しと完全同一
  const hasAnyInput = capitalParsed !== undefined || employeesParsed !== undefined || carryforwardLossParsed !== undefined;
  const profile = hasAnyInput
    ? {
        ...(capitalParsed !== undefined && isFinite(capitalParsed) ? { capital: Math.max(0, Math.round(capitalParsed)) } : {}),
        ...(employeesParsed !== undefined && isFinite(employeesParsed) ? { employees: Math.max(0, Math.round(employeesParsed)) } : {}),
        ...(carryforwardLossParsed !== undefined && isFinite(carryforwardLossParsed) ? { carryforwardLoss: Math.max(0, Math.round(carryforwardLossParsed)) } : {}),
      }
    : undefined;

  const breakdown = calcCorporateTax(ordinaryProfit, profile ?? {}, corporateTaxRates);
  const isLoss = ordinaryProfit <= 0;
  const afterTaxColor = breakdown.afterTaxProfit >= 0 ? 'var(--success)' : 'var(--danger)';

  // --- 消費税 (本則 / 簡易 / 2割特例) ---
  // 2026-12-18: 欄はこの端末に残す (`consumptionInputs.ts`)。初めの値は空欄で、保存値があればそれを使う。
  const ctDefaults = useMemo<Required<SummaryInputs>>(
    () => ({
      sales: '', purchases: '', reducedSales: '', reducedPurchases: '', exemptSales: '', exportSales: '',
      uninvoiced: '', exemptOnly: '', common: '', bizType: 'service', kind: 'unknown',
      uninvoicedRate: defaultInvoiceRateKey(), creditMethod: 'proportional',
    }),
    [],
  );
  const [ctLoaded] = useState(() => loadConsumptionInputs());
  const ctInit: Required<SummaryInputs> = { ...ctDefaults, ...ctLoaded.inputs.summary };
  const [ctSalesStr, setCtSalesStr] = useState(ctInit.sales);
  const [ctPurchasesStr, setCtPurchasesStr] = useState(ctInit.purchases);
  const [ctBizType, setCtBizType] = useState<SimplifiedBusinessType>(ctInit.bizType as SimplifiedBusinessType);
  // 事業形態 —— 2割特例の期限の帯 (個人は暦年で言い切れる) と 3割特例の対象 (個人だけ) が決まる。
  // 既定は「未選択」: 分からないまま 3割特例を勧めない (パス 141)。
  const [ctKind, setCtKind] = useState<TaxpayerKind>(ctInit.kind as TaxpayerKind);
  // 本則課税をくわしく計算する欄 (どれも任意・空欄は 0)。
  const [ctReducedSalesStr, setCtReducedSalesStr] = useState(ctInit.reducedSales);
  const [ctReducedPurchasesStr, setCtReducedPurchasesStr] = useState(ctInit.reducedPurchases);
  const [ctExemptSalesStr, setCtExemptSalesStr] = useState(ctInit.exemptSales);
  const [ctExportSalesStr, setCtExportSalesStr] = useState(ctInit.exportSales);
  const [ctUninvoicedStr, setCtUninvoicedStr] = useState(ctInit.uninvoiced);
  const [ctUninvoicedRateKey, setCtUninvoicedRateKey] = useState(ctInit.uninvoicedRate);
  // 既定は一括比例配分方式 —— 用途の内訳を入れなくても計算できる方。個別対応方式は内訳が要る。
  const [ctCreditMethod, setCtCreditMethod] = useState<CardCreditMethod>(ctInit.creditMethod as CardCreditMethod);
  const [ctExemptOnlyStr, setCtExemptOnlyStr] = useState(ctInit.exemptOnly);
  const [ctCommonStr, setCtCommonStr] = useState(ctInit.common);
  const ctCurrentJson = JSON.stringify({
    sales: ctSalesStr, purchases: ctPurchasesStr, reducedSales: ctReducedSalesStr, reducedPurchases: ctReducedPurchasesStr,
    exemptSales: ctExemptSalesStr, exportSales: ctExportSalesStr, uninvoiced: ctUninvoicedStr, exemptOnly: ctExemptOnlyStr,
    common: ctCommonStr, bizType: ctBizType, kind: ctKind, uninvoicedRate: ctUninvoicedRateKey, creditMethod: ctCreditMethod,
  } satisfies Required<SummaryInputs>);
  /** 最後に書いた (または読んだ) 中身。同じなら書かない —— 開いただけで保存領域へ書かない。 */
  const ctLastJson = useRef(JSON.stringify(ctInit));
  const [ctSaveNote, setCtSaveNote] = useState<string | null>(ctLoaded.note);
  useEffect(() => {
    if (ctCurrentJson === ctLastJson.current) return;
    ctLastJson.current = ctCurrentJson;
    const r = saveConsumptionSection('summary', JSON.parse(ctCurrentJson) as Record<string, string>);
    setCtSaveNote(r.ok ? null : r.message);
  }, [ctCurrentJson]);
  /** 「入力を消す」: 保存した節を消し、欄を初めの値 (空欄) へ戻す。 */
  function clearCtInputs(): void {
    const r = saveConsumptionSection('summary', {});
    setCtSaveNote(r.ok ? null : r.message);
    ctLastJson.current = JSON.stringify(ctDefaults);
    setCtSalesStr(ctDefaults.sales);
    setCtPurchasesStr(ctDefaults.purchases);
    setCtBizType(ctDefaults.bizType as SimplifiedBusinessType);
    setCtKind(ctDefaults.kind as TaxpayerKind);
    setCtReducedSalesStr(ctDefaults.reducedSales);
    setCtReducedPurchasesStr(ctDefaults.reducedPurchases);
    setCtExemptSalesStr(ctDefaults.exemptSales);
    setCtExportSalesStr(ctDefaults.exportSales);
    setCtUninvoicedStr(ctDefaults.uninvoiced);
    setCtUninvoicedRateKey(ctDefaults.uninvoicedRate);
    setCtCreditMethod(ctDefaults.creditMethod as CardCreditMethod);
    setCtExemptOnlyStr(ctDefaults.exemptOnly);
    setCtCommonStr(ctDefaults.common);
  }

  const ctSalesParsed = readNumberOrNull(ctSalesStr) ?? undefined;
  const ctPurchasesParsed = readNumberOrNull(ctPurchasesStr) ?? undefined;
  const ctSales = ctSalesParsed !== undefined && isFinite(ctSalesParsed) ? Math.max(0, ctSalesParsed) : Math.max(0, revenue);
  const ctPurchases = ctPurchasesParsed !== undefined && isFinite(ctPurchasesParsed) ? Math.max(0, ctPurchasesParsed) : Math.max(0, taxablePurchases);

  const ctExempt = isTaxExempt(ctSales, businessConsumption?.exemptionThreshold);
  const ctSimplifiedOk = canUseSimplified(ctSales, businessConsumption?.simplifiedEligibilityThreshold);
  /*
   * 2 割特例は「免税だった事業者がインボイス登録で課税になった」場合の経過措置。
   * 登録の有無はアプリから見えないが、**免税の水準を超える売上なら元から免税では
   * ない**ので対象になりえない。免税判定と同じ代理指標 (この画面が入力した課税
   * 売上高) で外す —— 画面の注記も同じ代理で「基準期間（前々事業年度）も同水準なら」
   * と書いている。
   *
   * **期限つきの措置でもある。** `twentyPercentMeasureStatus()` は課税期間の規則で
   * 3 値に落とす。この card は課税期間を入力に持たないので、**言い切れる `ended`
   * でだけ**候補から外し、言い切れない帯は条件を欄に書いて選ばせる (下の caption)。
   */
  const ctMeasure = twentyPercentMeasureStatus(new Date(), TWENTY_PERCENT_MEASURE_END, ctKind);
  const ctTwentyPercentOk = ctExempt && ctMeasure !== 'ended';
  /** 期限の文面は定数から作る (書き写すと 2 か所になる)。「令和8年9月30日」。 */
  const measureEndLabel = formatDate(TWENTY_PERCENT_MEASURE_END, { era: 'wareki' });
  /** 個人事業者の最後の年分 (暦年)。「令和8年分」。 */
  const measureYearLabel = thirtyPercentMeasureYearsLabel(TWENTY_PERCENT_MEASURE_END, TWENTY_PERCENT_MEASURE_END);
  const measureNote =
    ctMeasure === 'ended'
      ? ctKind === 'sole-proprietor'
        ? ` · 個人事業者は${measureYearLabel}で終了（後継は 3割特例）`
        : ` · 適用期限（${measureEndLabel}）が過ぎています`
      : ctKind === 'sole-proprietor'
        ? ` · 個人事業者は${measureYearLabel}まで（暦年）`
        : ` · ${measureEndLabel}を含む課税期間まで`;
  // 3割特例 (2割特例の後継・個人事業者の令和 9 年分/10 年分)。言い切れるときだけ候補に入れる。
  const ctThirty = thirtyPercentMeasureStatus(new Date(), ctKind);
  const ctThirtyPercentOk = ctExempt && ctKind === 'sole-proprietor' && ctThirty === 'active';
  const thirtyYears = thirtyPercentMeasureYearsLabel();
  const thirtyNote =
    ctThirty === 'not-applicable'
      ? ' · 法人は対象外（後継措置なし）'
      : ctKind === 'unknown'
        ? ` · 個人事業者の${thirtyYears}のみ（事業形態を選ぶと候補に入ります）`
        : ctThirty === 'upcoming'
          ? ` · ${thirtyYears}から（まだ対象年分ではありません）`
          : ctThirty === 'active'
            ? ` · ${thirtyYears}の対象年分です`
            : ` · ${thirtyYears}で終了しました`;
  // 選べないと宣言した方式で「最有利」を決めない (それが 2026-09-06 の実測の穴)。
  /** 任意の金額の欄を読む。空欄・読めない値は 0 (読めないことは欄の下の指摘が言う)。 */
  const ctAmount = (raw: string): number => nonNeg(readNumberOr0(raw));
  const ctFields: StandardCardFields = {
    sales: ctSales,
    reducedSales: ctAmount(ctReducedSalesStr),
    purchases: ctPurchases,
    reducedPurchases: ctAmount(ctReducedPurchasesStr),
    exemptSales: ctAmount(ctExemptSalesStr),
    exportSales: ctAmount(ctExportSalesStr),
    uninvoicedPurchases: ctAmount(ctUninvoicedStr),
    uninvoicedCreditRate: invoiceRateOf(ctUninvoicedRateKey),
    method: ctCreditMethod,
    exemptOnlyPurchases: ctAmount(ctExemptOnlyStr),
    commonPurchases: ctAmount(ctCommonStr),
  };
  const ctStandardInput = standardCardInput(ctFields);
  // 本則課税は、非課税売上の按分とインボイスの無い仕入れまで入れた額で比べる。
  const ctStandard = calcStandardTaxDetailed(ctStandardInput, businessConsumption);
  const ctIssues = standardCardIssues(ctFields);
  const ct = compareBusinessTaxMethodsWithStandard(
    [{ type: ctBizType, sales: ctStandardInput.taxableSales }],
    ctStandard.payable,
    businessConsumption,
    { simplified: ctSimplifiedOk, twentyPercent: ctTwentyPercentOk, thirtyPercent: ctThirtyPercentOk },
  );
  const simplifiedLimit = businessConsumption?.simplifiedEligibilityThreshold ?? SIMPLIFIED_ELIGIBILITY_THRESHOLD;
  const exemptionLimit = businessConsumption?.exemptionThreshold ?? EXEMPTION_THRESHOLD;
  const twentyPct = (businessConsumption?.twentyPercentRate ?? TWENTY_PERCENT_RATE) * 100;
  const thirtyPct = (businessConsumption?.thirtyPercentRate ?? THIRTY_PERCENT_RATE) * 100;
  // 本則が還付見込み (負値) のときは合計に 0 として算入し、還付は注記で伝える。
  const ctBestPayable = Math.max(0, ct.bestAmount);
  const totalTaxBurden = breakdown.totalTax + (ctExempt ? 0 : ctBestPayable);

  const inputStyle: CSSProperties = {
    background: 'var(--bg-elev)',
    border: '1px solid var(--control-border)',
    borderRadius: 10,
    color: 'var(--text)',
    padding: '4px 8px',
    fontSize: 12,
    width: '100%',
    boxSizing: 'border-box',
  };
  const labelStyle: CSSProperties = { fontSize: 11, color: 'var(--text-mute)', marginBottom: 2, display: 'block' };

  return (
    <div style={cardStyle}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>🏢 税の概算 — 法人税等の概算（税引後利益）＋ 消費税</div>
      <div data-corp-saved style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
        <span>資本金・従業員数・繰越欠損金はこの端末に残ります（外へは送りません）。</span>
        <button type="button" data-corp-clear onClick={clearCorpInputs}>
          入力を消す
        </button>
      </div>
      {corpSaveNote !== null && (
        <div data-corp-save-note role="alert" style={{ fontSize: 11, color: 'var(--danger)', marginBottom: 8 }}>
          ⚠️ {corpSaveNote}
        </div>
      )}

      {/* 精度パラメータ入力欄 (round 58) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(180px, 100%), 1fr))', gap: 8, marginBottom: 12, padding: '10px 12px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
        <div>
          <label style={labelStyle} htmlFor="ctax-capital">資本金（円、任意）</label>
          <input
            id="ctax-capital"
            type="text"
            inputMode="decimal"
            value={capitalStr}
            onChange={(e) => setCapitalStr(e.target.value)}
            placeholder="例: 10000000"
            aria-label="資本金"
            style={inputStyle}
          />
          <CtaxIssue spec={CTAX_SPECS.capital} raw={capitalStr} />
        </div>
        <div>
          <label style={labelStyle} htmlFor="ctax-employees">従業者数（人、任意）</label>
          <input
            id="ctax-employees"
            type="text"
            inputMode="decimal"
            value={employeesStr}
            onChange={(e) => setEmployeesStr(e.target.value)}
            placeholder="例: 30"
            aria-label="従業者数"
            style={inputStyle}
          />
          <CtaxIssue spec={CTAX_SPECS.employees} raw={employeesStr} />
        </div>
        <div>
          <label style={labelStyle} htmlFor="ctax-carryforward">繰越欠損金（円、任意）</label>
          <input
            id="ctax-carryforward"
            type="text"
            inputMode="decimal"
            value={carryforwardLossStr}
            onChange={(e) => setCarryforwardLossStr(e.target.value)}
            placeholder="例: 5000000"
            aria-label="繰越欠損金"
            style={inputStyle}
          />
          <CtaxIssue spec={CTAX_SPECS.carryforwardLoss} raw={carryforwardLossStr} />
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end' }}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.5 }}>
            空欄 = 既定（中小・均等割最小・控除なし）。<br />
            入力すると税額・実効税率をライブ更新。
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(160px, 100%), 1fr))', gap: 10, marginBottom: 10 }}>
        <div style={{ background: 'var(--bg)', borderRadius: 8, padding: '10px 14px' }}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 4 }}>税引前利益（経常利益概算）</div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>{yen.format(breakdown.taxableIncome)}</div>
        </div>
        <div style={{ background: 'var(--bg)', borderRadius: 8, padding: '10px 14px' }}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 4 }}>法人税等（合計）</div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>{yen.format(breakdown.totalTax)}</div>
        </div>
        <div style={{ background: 'var(--bg)', borderRadius: 8, padding: '10px 14px' }}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 4 }}>実効税率（概算）</div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>
            {/* **関門は値そのもので書く。** `isLoss` は税引前利益を見るが、
                この率が割るのは**控除後の課税所得**なので、繰越欠損で控除しきった期は
                関門が開いたまま 0.0% が出ていた (経緯は `shared/taxCorporate.ts` の
                `effectiveRate`)。 */}
            {breakdown.effectiveRate === null ? '—' : `${(breakdown.effectiveRate * 100).toFixed(1)}%`}
          </div>
        </div>
        <div style={{ background: 'var(--bg)', borderRadius: 8, padding: '10px 14px' }}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 4 }}>税引後利益</div>
          <div style={{ fontSize: 17, fontWeight: 700, color: afterTaxColor }}>{yen.format(breakdown.afterTaxProfit)}</div>
        </div>
      </div>
      {isLoss && (
        <div style={{ fontSize: 12, color: 'var(--danger)', marginBottom: 8 }}>
          欠損（税引前利益が0以下）のため、法人住民税の均等割（{yen.format(breakdown.residentTax)}）のみが課されます。
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 24px', fontSize: 11, color: 'var(--text-mute)', marginBottom: 6 }}>
        <span>法人税: {yen.format(breakdown.corporateIncomeTax)}</span>
        <span>地方法人税: {yen.format(breakdown.localCorporateTax)}</span>
        <span>法人住民税: {yen.format(breakdown.residentTax)}</span>
        <span>法人事業税: {yen.format(breakdown.businessTax)}</span>
        <span>特別法人事業税: {yen.format(breakdown.specialBusinessTax)}</span>
        <span>区分: {breakdown.smallBusiness ? '中小法人' : '大法人'}</span>
        {breakdown.deductedLoss > 0 && <span>繰越欠損金控除: {yen.format(breakdown.deductedLoss)}</span>}
        {breakdown.remainingLoss > 0 && <span>繰越残額: {yen.format(breakdown.remainingLoss)}</span>}
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6, marginBottom: 12 }}>
        ※ 経常利益を課税所得の概算として使用（会計上の利益と税法上の課税所得の差異は無視）。
        各種税額控除・外形標準課税・自治体別超過税率等は非考慮。令和6年度ベース。
      </div>

      {/* --- 消費税の概算 (納付見込み) --- */}
      <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>🧾 消費税の概算（納付見込み・本則 / 簡易 / 2割特例 / 3割特例）</div>
        <div data-ct-saved style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
          <span>この欄の入力はこの端末に残ります（外へは送りません）。</span>
          <button type="button" data-ct-clear onClick={clearCtInputs}>
            入力を消す
          </button>
        </div>
        {ctSaveNote !== null && (
          <div data-ct-save-note role="alert" style={{ fontSize: 11, color: 'var(--danger)', marginBottom: 8 }}>
            ⚠️ {ctSaveNote}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(180px, 100%), 1fr))', gap: 8, marginBottom: 12, padding: '10px 12px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
          <div>
            <label style={labelStyle} htmlFor="ct-sales">課税売上高（年・税抜、任意）</label>
            <input
              id="ct-sales"
              type="text"
              inputMode="decimal"
              value={ctSalesStr}
              onChange={(e) => setCtSalesStr(e.target.value)}
              placeholder={`既定: ${Math.max(0, Math.round(revenue))}`}
              aria-label="課税売上高"
              style={inputStyle}
            />
            <CtaxIssue spec={CTAX_SPECS.ctSales} raw={ctSalesStr} />
          </div>
          <div>
            <label style={labelStyle} htmlFor="ct-purchases">課税仕入高（年・税抜、任意）</label>
            <input
              id="ct-purchases"
              type="text"
              inputMode="decimal"
              value={ctPurchasesStr}
              onChange={(e) => setCtPurchasesStr(e.target.value)}
              placeholder={`既定: ${Math.max(0, Math.round(taxablePurchases))}`}
              aria-label="課税仕入高"
              style={inputStyle}
            />
            <CtaxIssue spec={CTAX_SPECS.ctPurchases} raw={ctPurchasesStr} />
          </div>
          <div>
            <label style={labelStyle} htmlFor="ct-biztype">事業区分（簡易課税）</label>
            <select
              id="ct-biztype"
              value={ctBizType}
              onChange={(e) => setCtBizType(e.target.value as SimplifiedBusinessType)}
              aria-label="簡易課税の事業区分"
              style={{ ...inputStyle, height: 30 }}
            >
              {(Object.keys(BIZ_TYPE_LABEL) as SimplifiedBusinessType[]).map((t) => (
                <option key={t} value={t}>{BIZ_TYPE_LABEL[t]}</option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle} htmlFor="ct-kind">事業形態（2割特例の期限・3割特例の対象）</label>
            <select
              id="ct-kind"
              value={ctKind}
              onChange={(e) => setCtKind(e.target.value as TaxpayerKind)}
              aria-label="事業形態"
              style={{ ...inputStyle, height: 30 }}
            >
              {(Object.keys(TAXPAYER_KIND_LABEL) as TaxpayerKind[]).map((k) => (
                <option key={k} value={k}>{TAXPAYER_KIND_LABEL[k]}</option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.5 }}>
              空欄 = 既定（売上高と、費用から給与・償却・利息を除いた概算仕入）。
            </div>
          </div>
        </div>

        <details data-ct-standard-inputs style={{ marginBottom: 12, padding: '6px 12px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
          <summary style={{ fontSize: 12, fontWeight: 600, cursor: 'pointer', color: 'var(--text)' }}>
            本則課税をくわしく計算する（軽減 8%・非課税売上・インボイスの無い仕入）
          </summary>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.5, margin: '6px 0 8px' }}>
            どれも任意です（空欄は 0 円）。入れた分だけ、下の本則課税の額と内訳に反映します。金額は税抜・年の額です。
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(180px, 100%), 1fr))', gap: 8, marginBottom: 8 }}>
            {([
              ['ct-reduced-sales', '課税売上高のうち、軽減 8% の分', '軽減 8% の売上', ctReducedSalesStr, setCtReducedSalesStr, CTAX_SPECS.ctReducedSales],
              ['ct-reduced-purchases', '課税仕入高のうち、軽減 8% の分', '軽減 8% の仕入', ctReducedPurchasesStr, setCtReducedPurchasesStr, CTAX_SPECS.ctReducedPurchases],
              ['ct-exempt-sales', '非課税売上高（住宅の家賃・利子など）', '非課税売上高', ctExemptSalesStr, setCtExemptSalesStr, CTAX_SPECS.ctExemptSales],
              ['ct-export-sales', '免税売上高（輸出など・課税売上高に含めない）', '免税売上高', ctExportSalesStr, setCtExportSalesStr, CTAX_SPECS.ctExportSales],
              ['ct-uninvoiced', '課税仕入高のうち、インボイスの無い分', 'インボイスの無い仕入', ctUninvoicedStr, setCtUninvoicedStr, CTAX_SPECS.ctUninvoiced],
            ] as const).map(([id, label, name, value, set, spec]) => (
              <div key={id}>
                <label style={labelStyle} htmlFor={id}>{label}</label>
                <input
                  id={id}
                  type="text"
                  inputMode="decimal"
                  value={value}
                  onChange={(e) => set(e.target.value)}
                  placeholder="0"
                  aria-label={name}
                  style={inputStyle}
                />
                <CtaxIssue spec={spec} raw={value} />
              </div>
            ))}
            <div>
              <label style={labelStyle} htmlFor="ct-uninvoiced-rate">インボイスの無い仕入の消費税のうち、引ける割合</label>
              <select
                id="ct-uninvoiced-rate"
                value={ctUninvoicedRateKey}
                onChange={(e) => setCtUninvoicedRateKey(e.target.value)}
                aria-label="インボイスの無い仕入で引ける割合"
                style={{ ...inputStyle, height: 30 }}
              >
                {invoiceRateOptions().map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="ct-credit-method">仕入の消費税を全額引けないときの方式</label>
              <select
                id="ct-credit-method"
                value={ctCreditMethod}
                onChange={(e) => setCtCreditMethod(e.target.value as CardCreditMethod)}
                aria-label="仕入の消費税を全額引けないときの方式"
                style={{ ...inputStyle, height: 30 }}
              >
                <option value="proportional">{CREDIT_METHOD_LABEL.proportional}（内訳は不要）</option>
                <option value="itemized">{CREDIT_METHOD_LABEL.itemized}（仕入の用途の内訳を入れる）</option>
              </select>
            </div>
            {ctCreditMethod === 'itemized' && (
              <>
                <div>
                  <label style={labelStyle} htmlFor="ct-exempt-only">課税仕入高のうち、非課税売上にだけ使う分</label>
                  <input
                    id="ct-exempt-only"
                    type="text"
                    inputMode="decimal"
                    value={ctExemptOnlyStr}
                    onChange={(e) => setCtExemptOnlyStr(e.target.value)}
                    placeholder="0"
                    aria-label="非課税売上にだけ使う仕入"
                    style={inputStyle}
                  />
                  <CtaxIssue spec={CTAX_SPECS.ctExemptOnly} raw={ctExemptOnlyStr} />
                </div>
                <div>
                  <label style={labelStyle} htmlFor="ct-common">課税仕入高のうち、課税売上と非課税売上の両方に使う分</label>
                  <input
                    id="ct-common"
                    type="text"
                    inputMode="decimal"
                    value={ctCommonStr}
                    onChange={(e) => setCtCommonStr(e.target.value)}
                    placeholder="0"
                    aria-label="共通の仕入"
                    style={inputStyle}
                  />
                  <CtaxIssue spec={CTAX_SPECS.ctCommon} raw={ctCommonStr} />
                </div>
              </>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.5 }}>
            インボイスの無い仕入は、免税事業者などから買った分です。引ける割合は仕入れた日で決まります —— 1 年の中で割合が変わるときは、多い方の時期を選んでください（概算）。
            仕入の消費税を全額引けるのは、非課税売上がほとんど無いとき（課税売上割合が高いとき）です。全額引けるかどうかは下の内訳に出ます。
          </div>
        </details>
        {ctIssues.length > 0 && (
          <ul data-ct-standard-issues role="alert" style={{ margin: '0 0 10px', paddingLeft: 18, fontSize: 12, color: 'var(--danger)' }}>
            {ctIssues.map((m) => (
              <li key={m}>⛔ {m}</li>
            ))}
          </ul>
        )}

        <div data-ct-standard-breakdown style={{ fontSize: 12, lineHeight: 1.7, marginBottom: 10, padding: '8px 12px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
          <div style={{ fontWeight: 600, marginBottom: 2 }}>本則課税の内訳</div>
          <div>売上の消費税: {yen.format(ctStandard.salesTax)}</div>
          <div>
            仕入の消費税: {yen.format(ctStandard.inputTaxTotal)} → 引ける額: {yen.format(ctStandard.inputCredit)}（{CREDIT_METHOD_LABEL[ctStandard.method]}）
          </div>
          <div>課税売上割合: {(ctStandard.ratio * 100).toFixed(1)}%</div>
          {ctStandard.uninvoicedLostCredit > 0 && (
            <div data-ct-uninvoiced-lost>インボイスの無い仕入のために引けない額: {yen.format(ctStandard.uninvoicedLostCredit)}</div>
          )}
          <div data-ct-standard-payable style={{ fontWeight: 600 }}>
            {standardPayableLine(ctStandard.payable, (n) => yen.format(n))}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 2 }}>
            {standardCreditNote(ctStandard, ctFields, (n) => yen.format(n), businessConsumption)}
          </div>
        </div>

        {ctExempt && (
          <div style={{ fontSize: 12, color: 'var(--success)', marginBottom: 10 }}>
            課税売上高が {yen.format(exemptionLimit)} 以下 — 基準期間（前々事業年度）も同水準なら<strong>免税事業者（納付不要）の見込み</strong>です。
            インボイス（適格請求書発行事業者）登録済みの場合は課税事業者として納付が必要で、2割特例の対象になりえます。
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(160px, 100%), 1fr))', gap: 10, marginBottom: 10 }}>
          {([
            [
              'standard',
              ct.standard,
              ct.standard < 0
                ? '仕入超過 → 還付見込み'
                : `売上税額 − 引ける仕入税額（${CREDIT_METHOD_LABEL[ctStandard.method]}）`,
            ],
            ['simplified', ct.simplified, `みなし仕入率 ${(ct.appliedDeemedRate * 100).toFixed(0)}%${ctSimplifiedOk ? '' : ` · 基準期間${yen.format(simplifiedLimit)}超は選択不可`}`],
            [
              'twenty-percent',
              ct.twentyPercent,
              `売上税額 × ${Number(twentyPct.toPrecision(12))}%（インボイス登録の小規模事業者）` +
                `${ctExempt ? '' : ` · 課税売上高${yen.format(exemptionLimit)}超は対象外`}${measureNote}`,
            ],
            [
              'thirty-percent',
              ct.thirtyPercent,
              `売上税額 × ${Number(thirtyPct.toPrecision(12))}%（個人事業者・${thirtyYears}）` +
                `${ctExempt ? '' : ` · 課税売上高${yen.format(exemptionLimit)}超は対象外`}${thirtyNote}`,
            ],
          ] as const).map(([method, amount, sub]) => (
            <div
              key={method}
              data-ct-method={method}
              style={{
                background: 'var(--bg)',
                borderRadius: 8,
                padding: '10px 14px',
                border: ct.best === method ? '1px solid var(--success)' : '1px solid transparent',
              }}
            >
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 4 }}>
                {CT_METHOD_LABEL[method]}
                {ct.best === method && <span style={{ color: 'var(--success)', fontWeight: 700 }}> · 最有利</span>}
              </div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{yen.format(amount)}</div>
              <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 2 }}>{sub}</div>
            </div>
          ))}
          <div style={{ background: 'var(--bg)', borderRadius: 8, padding: '10px 14px', border: '1px solid var(--accent, #5b8def)' }}>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 4 }}>税負担 合計（法人税等 ＋ 消費税）</div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{yen.format(totalTaxBurden)}</div>
            <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 2 }}>
              {ctExempt ? '免税見込みのため消費税 0 で合算' : `消費税は最有利方式（${CT_METHOD_LABEL[ct.best]}）で合算`}
            </div>
          </div>
        </div>

        <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
          ※ 消費税は「預かった税 − 支払った税」を納付する仕組みのため、税引後利益の計算には含めていません（税抜経理を前提）。
          簡易課税は基準期間の課税売上高 {yen.format(simplifiedLimit)} 以下＋事前届出で選択可。
          2割特例はインボイス登録で免税から課税になった事業者の経過措置（{measureEndLabel}を含む課税期間まで）。
          その後、個人事業者は{thirtyYears}に限り 3割特例（納付税額 = 売上税額 × {Number(thirtyPct.toPrecision(12))}%・令和8年度税制改正）を選べます。法人に後継の措置はありません。
          <strong>本則課税は「本則課税をくわしく計算する」に入れた額を反映します</strong>（空欄は 0 円 —— 軽減 8%・非課税売上・免税売上・インボイスの無い仕入が無いものとして計算）。
          軽減 8% の仕入とインボイスの無い仕入は、仕入の用途（課税売上用・非課税売上用・共通）に同じ割合で含まれるものとして概算します。
          たな卸資産や高額な固定資産の調整、中間納付、国税と地方税の端数処理は入れていません。
          <strong>税務助言ではありません。申告・納税は税理士・e-Taxで確定してください。</strong>
        </div>
      </div>
    </div>
  );
}

// --- 総合診断 -----------------------------------------------------------
// 色は配色のトークン —— 文字として置く物 (格付けの文字・強み / 要改善の見出し) が 4.5:1 / 3:1 を割らないため
// (パス 503・実機の測定で、直書きの #43c3b8 / #5cb85c / #e36b6b は白地で 2.2〜3.2:1 だった)。
const GRADE_COLOR: Record<HealthGrade, string> = { S: 'var(--success)', A: 'var(--success)', B: 'var(--info)', C: 'var(--warning)', D: 'var(--danger)' };
const LEVEL_COLOR: Record<HealthLevel, string> = { good: 'var(--success)', warn: 'var(--warning)', bad: 'var(--danger)' };

const TREND_META: Record<MarginTrend['direction'], { icon: string; text: string; color: string }> = {
  up: { icon: '▲', text: '改善傾向', color: 'var(--success)' },
  flat: { icon: '▶', text: '横ばい', color: 'var(--text-muted)' },
  down: { icon: '▼', text: '悪化傾向', color: 'var(--danger)' },
};

function TrendBadge({ trend }: { trend: MarginTrend }) {
  const m = TREND_META[trend.direction];
  const delta = trend.deltaPct == null ? '—' : `${trend.deltaPct > 0 ? '+' : ''}${trend.deltaPct}pt`;
  return (
    <span style={{ fontSize: 12, color: m.color, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      {m.icon} 営業利益率 {m.text}
      <span style={{ color: 'var(--text-mute)', fontWeight: 400 }}>（履歴 {delta}）</span>
    </span>
  );
}

function DiagnosisCard({ diagnosis, label, trend, onExportReport, healthBands, defaultBand }: { diagnosis: ReturnType<typeof diagnoseFinancials>; label: string; trend: MarginTrend; onExportReport: () => void; healthBands?: HealthBands; defaultBand: readonly RadarAxis[] }) {
  const { overallScore, grade, categories, strengths, weaknesses, unscored } = diagnosis;
  const bandNote = defaultBandNote(defaultBand);
  return (
    <div style={cardStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 700 }}>🩺 {label} の財務健全度 総合診断</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <TrendBadge trend={trend} />
          <button onClick={onExportReport} style={{ padding: '4px 10px', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 999, color: 'var(--text)', cursor: 'pointer', fontSize: 12 }}>
            ⬇ 診断レポート(Markdown)
          </button>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          {/* **1 軸も算定できなければ格付けしない。** 未入力から D を作らない。 */}
          <span style={{ fontSize: 40, fontWeight: 800, color: grade === null ? 'var(--text-mute)' : GRADE_COLOR[grade], lineHeight: 1 }}>
            {grade ?? '—'}
          </span>
          <span style={{ fontSize: 13, color: 'var(--text-mute)' }}>
            {overallScore === null ? '総合 未評価' : <>総合 {overallScore}<span style={{ fontSize: 11 }}>/100</span></>}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {categories.map((c) => (
            <div key={c.category} style={{ minWidth: 96 }}>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 2 }}>
                {c.category} {c.score === null ? '未評価' : c.score}
              </div>
              <div style={{ background: 'var(--bg)', borderRadius: 3, height: 8 }}>
                {/* 算定できた軸が 0 件のカテゴリは帯を引かない (幅 0% の帯は「最悪」に見える)。 */}
                {c.score !== null && (
                  <div style={{ width: `${c.score}%`, height: '100%', background: LEVEL_COLOR[levelOf(c.score, healthBands)], borderRadius: 3 }} />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 16, marginTop: 12 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4, color: LEVEL_COLOR.good }}>👍 強み</div>
          {strengths.length === 0 ? <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>—</div> : strengths.map((s) => (
            <div key={s.key} style={{ fontSize: 12, padding: '2px 0' }}>{s.label}（{s.score}）</div>
          ))}
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4, color: LEVEL_COLOR.bad }}>⚠️ 要改善（一般情報）</div>
          {weaknesses.length === 0 ? <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>特に大きな弱みはありません。</div> : weaknesses.map((w) => (
            <div key={w.key} style={{ fontSize: 12, padding: '2px 0' }}>
              <span style={{ color: LEVEL_COLOR[w.level], fontWeight: 700 }}>● </span>{w.comment}
            </div>
          ))}
        </div>
      </div>
      {/*
        **算定できなかった軸を、弱みとは別に名前で出す。**

        2026-09-08 まで未評価の軸は 0 点として `weaknesses` に混ざり、
        仕入が無い事業に「棚卸資産回転率が低め。在庫の滞留に注意。」と
        名指ししていた。**算定不能は弱みではない** —— 分けて示し、
        平均から外したことも述べる (数字が変わった理由が読めるように)。
      */}
      {/* **採点した水準が利用者の保存値ではなく既定であることを言う** (パス 227)。
          設定画面は「その組は効きません」と言うが、点数の隣で「この点数は既定の水準で
          付いた」と言う口が無かった —— 別の面には別の文が要る。 */}
      {bandNote !== null && (
        <div
          data-default-band-axes={defaultBand.length}
          role="alert"
          style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.7, border: '1px solid var(--border)', borderRadius: 6, padding: '6px 8px' }}
        >
          ⚠️ <strong>{defaultBand.map((a) => a.label).join('・')} の {defaultBand.length} 軸</strong>は、
          0 点 / 100 点の水準が同じ値で保存されているため<strong>既定の水準で採点しています</strong>
          （設定の「数値パラメータ」で違う値にすると効きます）。
        </div>
      )}
      {unscored.length > 0 && (
        <div
          data-unscored-axes
          role="note"
          style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.7, border: '1px solid var(--border)', borderRadius: 6, padding: '6px 8px' }}
        >
          ◻️ <strong>未評価の {unscored.length} 軸</strong>（{unscored.map((u) => u.label).join('・')}）は
          分母となる科目が 0 のため算定できていません。
          <strong>総合スコア・カテゴリ平均・強み／要改善のいずれからも除いています</strong>
          （0 点として数えると、入力していない軸が格付けを決めてしまいます）。
        </div>
      )}
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
        ※ スコアはレーダー（15指標の健全度0-100）の平均・カテゴリ平均（<strong>算定できた軸のみ</strong>）。コメントは一般情報であり財務助言ではありません。
      </div>
    </div>
  );
}

/**
 * 読めなかった入力の指摘を 1 行出す (パス 374)。
 *
 * **空欄は指摘しない** —— この 5 欄はどれも任意で、空欄は「使わない」を意味する。
 * 指摘の文面は `guardNumber` が持つ (「単位付きのため読み取れません」など) ——
 * 同じことを 2 度書かない。
 */
function CtaxIssue({ spec, raw }: { spec: NumSpec; raw: string }) {
  const issue = guardNumber(raw, spec);
  if (issue === null) return null;
  return (
    <p
      data-ctax-issue={spec.label}
      role="alert"
      style={{ margin: '2px 0 0', fontSize: 11, color: issue.level === 'fatal' ? 'var(--danger)' : 'var(--warning)' }}
    >
      {issue.level === 'fatal' ? '⛔' : '⚠'} {issue.message}
    </p>
  );
}

export function FinancialAnalysis({
  units,
  effectiveTaxRate,
  corporateTaxRates,
  businessConsumption,
  healthBands,
  radarBands,
}: {
  units: readonly FinancialUnit[];
  /** NOPAT / ROIC に使う実効税率 (0-1)。省略時は `financialRatios` の既定。台帳の値を画面が渡す。 */
  effectiveTaxRate?: number;
  /** 法人税等の率 (台帳の値)。省略すると定数。 */
  corporateTaxRates?: CorporateTaxRates;
  /** 事業者の消費税の率と境目 (台帳の値)。省略すると定数。 */
  businessConsumption?: BusinessConsumptionParams;
  /** 軸の評価と総合格付けの下限 (台帳の値)。省略すると既定。 */
  healthBands?: HealthBands;
  /** レーダー 15 軸の 0 点 / 100 点の水準 (台帳の値)。省略すると既定。 */
  radarBands?: RadarBands;
}) {
  const [selectedId, setSelectedId] = useState(units[0]?.id ?? '');
  const [barKey, setBarKey] = useState<keyof FinancialRatios>('operatingMarginPct');
  const [stmtTab, setStmtTab] = useState<StatementTab>('pl');
  const [consolidated, setConsolidated] = useState(false);

  const perUnit = useMemo(
    () => units.map((u) => {
      // 当期純利益も NOPAT と同じ率で出す (パス 493 —— 当期純利益だけが 30% を直書きしていた)
      const finInputs = deriveBusinessFinancials(u.current, effectiveTaxRate);
      const ratioInputs = effectiveTaxRate === undefined ? finInputs : { ...finInputs, effectiveTaxRate };
      return { unit: u, fin: finInputs, ratios: computeFinancialRatios(ratioInputs) };
    }),
    [units, effectiveTaxRate],
  );
  // 実績とサンプルは足さない。混ぜた合計はどちらの会社の数でもない。
  const scope = useMemo(() => consolidationScope(perUnit, (p) => p.unit.sample === true), [perUnit]);
  const consolidatedFin = useMemo(() => sumFinancialInputs(scope.parts.map((p) => p.fin)), [scope]);
  // 連結用の月次履歴: 合算対象の事業を月インデックス (末尾揃え) で合算。
  const consolidatedHistory = useMemo(() => {
    const hists = scope.parts.map((p) => p.unit.history);
    const maxLen = Math.max(0, ...hists.map((h) => h.length));
    const out: { revenue: number; profit: number }[] = [];
    for (let i = 0; i < maxLen; i++) {
      let revenue = 0;
      let profit = 0;
      for (const hist of hists) {
        const h = hist[hist.length - maxLen + i];
        if (h) { revenue += h.revenue; profit += h.profit; }
      }
      out.push({ revenue, profit });
    }
    return out;
  }, [scope]);
  const selected = perUnit.find((p) => p.unit.id === selectedId) ?? perUnit[0];

  if (!selected) return null;
  const fin = selected.fin;
  // 三表ビューは連結トグルで全事業合算に切替。
  const stmtFin = consolidated ? consolidatedFin : fin;
  const stmtHistory = consolidated ? consolidatedHistory : selected.unit.history;
  const scopeLabel = consolidationLabel(scope.parts.length, scope.isSample);
  const stmtLabel = consolidated ? scopeLabel : `${selected.unit.label}・単体`;
  const axes = radarAxes(selected.ratios, radarBands);
  const diagnosis = diagnoseFinancials(axes, healthBands);
  // **この点数が既定の水準で付いた軸を名指しする** (パス 227)。倒し込みは `axisBand` の
  // 防御で正しいが、倒したことを言う口が採点する面に無かった。
  const defaultBand = defaultBandAxes(axes, radarBands);
  const trend = analyzeMarginTrend(selected.unit.history);
  const marginHistory = selected.unit.history.map((h) => (h.revenue > 0 ? Math.round((h.profit / h.revenue) * 1000) / 10 : 0));
  const otherCost = Math.max(0, fin.revenue - fin.cogs - fin.laborCost - fin.operatingProfit);
  const pieSlices = [
    { label: '売上原価', value: fin.cogs, color: PALETTE[1]! },
    { label: '人件費', value: fin.laborCost, color: PALETTE[2]! },
    { label: 'その他費用', value: otherCost, color: PALETTE[4]! },
    { label: '営業利益', value: Math.max(0, fin.operatingProfit), color: PALETTE[0]! },
  ];
  const barOpt = BAR_OPTIONS.find((b) => b.key === barKey)!;
  const barRows = perUnit.map((p) => ({ label: p.unit.label, value: p.ratios[barKey] as number | null }));

  function downloadBlob(content: string, mime: string, name: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }
  const downloadCsv = (csv: string, name: string) => downloadBlob(CSV_BOM + csv, 'text/csv;charset=utf-8', name);
  function onExportCsv() {
    // 出所は**中に**書く。ファイル名は改名や転送で消えるが、行は残る。
    const samples = perUnit.filter((p) => p.unit.sample === true).length;
    downloadCsv(
      ratiosToCsv(perUnit.map((p) => ({ label: p.unit.label, ratios: p.ratios })), {
        scope: `全事業 ${perUnit.length} 件（うちサンプル ${samples} 件）`,
        notes: statementEstimateNotes(),
      }),
      `financial-ratios-${localIsoDate()}.csv`,
    );
  }
  function onExportReport() {
    const md = buildFinancialReportMarkdown({ label: selected!.unit.label, ratios: selected!.ratios, diagnosis, trend, ordinaryProfit: selected!.fin.ordinaryProfit, corporateTaxRates });
    downloadBlob(md, 'text/markdown;charset=utf-8', `financial-report-${selected!.unit.id}-${localIsoDate()}.md`);
  }
  // 現在表示中の諸表タブのライン項目 (BS は資産+負債純資産を連結) を返す。
  function currentStatementLines(): StatementLine[] {
    switch (stmtTab) {
      case 'pl': return buildIncomeStatement(stmtFin);
      case 'bs': { const bs = buildBalanceSheet(stmtFin); return [...bs.assets, ...bs.liabilitiesEquity]; }
      case 'cf': return buildCashflowStatement(stmtFin);
      case 'var': return buildVariableCostingStatement(stmtFin);
      case 'ci': return buildComprehensiveIncome(stmtFin);
      case 'soce': return buildEquityChangeStatement(stmtFin);
      case 'quarter': return buildQuarterlyStatement(stmtHistory);
      case 'notes': return buildNotesStatement(stmtFin);
      case 'suppl': return buildSupplementarySchedule(stmtFin);
      case 'breakdown': return buildAccountBreakdown(stmtFin);
    }
  }
  function onExportStatement() {
    // 中身がサンプルの合算なら、ファイル名にもそう書く。手元に残った CSV は文脈を失う。
    const name = consolidated ? (scope.isSample ? 'consolidated-sample' : 'consolidated-own') : selected!.unit.id;
    downloadCsv(
      statementToCsv(currentStatementLines(), { scope: `${stmtLabel}・${statementTabLabel(stmtTab)}`, notes: statementEstimateNotes() }),
      `statement-${stmtTab}-${name}-${localIsoDate()}.csv`,
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ fontSize: 12, color: 'var(--text-mute)' }}>対象事業:</label>
        <select data-financial-unit-select aria-label="対象事業" value={selectedId} onChange={(e) => setSelectedId(e.target.value)} style={{ background: 'var(--bg-elev)', border: '1px solid var(--control-border)', borderRadius: 10, color: 'var(--text)', padding: '4px 8px', fontSize: 13 }}>
          {units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
        </select>
        <span style={{ fontSize: 11, color: 'var(--text-mute)' }}>年商 {yen.format(fin.revenue)}（概算 BS/CF）</span>
      </div>

      <DiagnosisCard diagnosis={diagnosis} label={selected.unit.label} trend={trend} onExportReport={onExportReport} healthBands={healthBands} defaultBand={defaultBand} />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16 }}>
        <div style={cardStyle}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>📡 財務指標レーダー（15指標・健全度0-100）</div>
          <RadarChart axes={axes} />
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>📈 営業利益率の推移</div>
          <LineChart values={marginHistory} />
          <div style={{ fontSize: 13, fontWeight: 700, margin: '12px 0 6px' }}>🥧 売上構成（年次）</div>
          <PieChart slices={pieSlices} />
        </div>
      </div>

      {/* 指標が決算書のどの項目から出来ていて、税金と社会保険料がどこに入るかを 1 枚で見る (2026-12-17)。 */}
      <FinanceMap fin={fin} ratios={selected.ratios} axes={axes} categories={diagnosis.categories} />

      {/* 全業務を 1 枚で見る 3 軸 + 構成比。事業を選ばずに全部を並べる。 */}
      <AxonometricCharts units={units} effectiveTaxRate={effectiveTaxRate} />

      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>📊 事業間比較（棒グラフ）</div>
          <select aria-label="事業間で比べる指標" value={barKey} onChange={(e) => setBarKey(e.target.value as keyof FinancialRatios)} style={{ background: 'var(--bg)', border: '1px solid var(--control-border)', borderRadius: 10, color: 'var(--text)', padding: '3px 8px', fontSize: 12 }}>
            {BAR_OPTIONS.map((b) => <option key={String(b.key)} value={String(b.key)}>{b.label}</option>)}
          </select>
        </div>
        <BarChart rows={barRows} unit={barOpt.unit} />
      </div>

      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>🧮 {selected.unit.label} の財務指標一覧（15指標）</div>
          <button onClick={onExportCsv} style={{ padding: '4px 10px', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 999, color: 'var(--text)', cursor: 'pointer', fontSize: 12 }}>
            ⬇ 全事業の指標を表のファイル (CSV) で書き出し
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: '4px 16px' }}>
          {RATIO_ROWS.map((row) => {
            const v = selected.ratios[row.key] as number | null;
            return (
              <div key={String(row.key)} style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--border)', padding: '3px 0', fontSize: 12 }}>
                <span style={{ color: 'var(--text-mute)' }}>{row.label}</span>
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>{row.money ? (v == null ? '—' : yen.format(v)) : fmtRatio(v, row.unit)}</span>
              </div>
            );
          })}
        </div>
      </div>

      <CorporateTaxCard
        ordinaryProfit={fin.ordinaryProfit}
        corporateTaxRates={corporateTaxRates}
        businessConsumption={businessConsumption}
        revenue={fin.revenue}
        taxablePurchases={Math.max(0, fin.revenue - fin.ordinaryProfit - fin.laborCost - fin.depreciation - (fin.interestExpense ?? 0))}
      />

      <div style={cardStyle}>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginRight: 6 }}>📑 財務諸表（{stmtLabel}・年次概算）</div>
          {statementTabs().map(([k, label]) => (
            <button
              key={k}
              onClick={() => setStmtTab(k)}
              style={{ padding: '4px 10px', background: stmtTab === k ? 'var(--accent)' : 'var(--bg)', border: '1px solid var(--border)', borderRadius: 999, color: stmtTab === k ? 'var(--on-accent)' : 'var(--text)', cursor: 'pointer', fontSize: 12 }}
            >
              {label}
            </button>
          ))}
          <label style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-mute)', display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input type="checkbox" checked={consolidated} onChange={(e) => setConsolidated(e.target.checked)} />
            {scopeLabel}で表示
          </label>
          <button onClick={onExportStatement} style={{ padding: '4px 10px', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 999, color: 'var(--text)', cursor: 'pointer', fontSize: 12 }}>
            ⬇ この諸表を表のファイル (CSV) で書き出し
          </button>
        </div>
        {stmtTab === 'pl' && <StatementTable lines={buildIncomeStatement(stmtFin)} />}
        {stmtTab === 'bs' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 16 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>資産の部</div>
              <StatementTable lines={buildBalanceSheet(stmtFin).assets} />
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>負債・純資産の部</div>
              <StatementTable lines={buildBalanceSheet(stmtFin).liabilitiesEquity} />
            </div>
          </div>
        )}
        {stmtTab === 'cf' && <StatementTable lines={buildCashflowStatement(stmtFin)} />}
        {stmtTab === 'var' && <StatementTable lines={buildVariableCostingStatement(stmtFin)} />}
        {stmtTab === 'ci' && <StatementTable lines={buildComprehensiveIncome(stmtFin)} />}
        {stmtTab === 'soce' && <StatementTable lines={buildEquityChangeStatement(stmtFin)} />}
        {stmtTab === 'quarter' && <StatementTable lines={buildQuarterlyStatement(stmtHistory)} />}
        {stmtTab === 'notes' && <StatementTable lines={buildNotesStatement(stmtFin)} />}
        {stmtTab === 'suppl' && <StatementTable lines={buildSupplementarySchedule(stmtFin)} />}
        {stmtTab === 'breakdown' && <StatementTable lines={buildAccountBreakdown(stmtFin)} />}
        {/* 断り書きは書き出す CSV と**同じ出所**から刷る (別々に持つと片方が腐る)。 */}
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
          {statementEstimateNotes()[0]}
        </div>
      </div>

      <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
        {statementEstimateNotes()[1]}
      </div>
      {/*
        運転資本の 3 軸は**置き方の性質**であって事業の性質ではない。
        `deriveBusinessFinancials` が売上債権 = 月商 ×1.5・棚卸 = 月次原価 ×1・
        仕入債務 = 月次原価 ×1.2 と置くので、比は約分されて事業に依らず一定になる
        (実測 2026-09-07: 高収益SaaS / 薄利小売 / 赤字製造 / 零細 のどれでも
         売上債権回転率 8 倍・棚卸資産回転率 12 倍・現金化日数 39.5 日)。
        **どの事業でも同じ値が出るのだから、事業を見比べる材料にはならない。**
        黙って並べると「3 軸が揃っている」ことを実測の一致として読まれるので明記する。
      */}
      <div style={{ fontSize: 11, color: 'var(--warning)', marginTop: 4 }}>
        ※ 運転資本の 3 指標（売上債権回転率・棚卸資産回転率・現金化日数）は、概算の置き方
        （売上債権 = 月商 ×1.5／棚卸 = 月次原価 ×1／仕入債務 = 月次原価 ×1.2）から
        <strong>どの事業でも同じ値（8 倍・12 倍・39.5 日）になります</strong>。
        事業間の比較には使えません（総合スコアにはこの 3 軸も含まれています）。
      </div>
    </div>
  );
}
