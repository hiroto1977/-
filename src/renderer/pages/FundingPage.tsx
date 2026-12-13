import { useMemo, useState } from 'react';
import { takeNavigationIntent } from '../navigate';
import { FUNDING_VIEWS, type FundingViewKey } from '../data/screenViews';
import { SNAPSHOT } from '../data/snapshot';
import { Section, StatusBar } from '../components/StatusBar';
import { EligibilityChecker } from '../components/EligibilityChecker';
import { FundingApplicationDraft } from '../components/FundingApplicationDraft';
import { useServiceData } from '../hooks/useServiceData';
import { accountingCfSeriesLabel, fundingLinkLabel } from '../../shared/funding';
import { jpyWhole } from '../../shared/formatters';

// 資金調達レーダー — 補助金/助成金/融資/公庫/給付金/クラウドファンディングを
// 会計ソフト・株式投資連携と合わせて 4 種チャート (レーダー/折れ線/円/棒) で
// 可視化する。集計ロジックは src/shared/funding.ts (純粋関数) に集約。

const COLORS = {
  axis: '#e8d5e2',
  grid: '#363b47',
  text: 'var(--text)',
  mute: 'var(--text-mute)',
  funding: '#4f9cf9',
  afterTax: '#9b6cf0',
  cashflow: '#3ec98a',
  portfolio: '#f5a623',
  repayment: '#e0568a',
  net: '#e8eaed',
  secured: '#4f9cf9',
  pipeline: '#7d8597',
};

// 種別ごとの円グラフ・棒グラフ用の色 (6 種)。
const KIND_COLORS = ['#4f9cf9', '#3ec98a', '#f5a623', '#e0568a', '#9b6cf0', '#46c7d8'];

type FundingSnapshot = typeof SNAPSHOT.funding;


/**
 * DSCR (倍) を 2 桁で。**算定不能 (`null`) は「—」。**
 *
 * 返済が無い期の DSCR は「営業CFが返済を賄えない」ではなく**該当なし**である。
 * 経営サマリー側の双子 (`cashflowDebtService`) は既に「—」を刷っていた。
 */
function dscrOrDash(n: number | null): string {
  return n === null ? '—' : n.toFixed(2);
}

// --- Chart 1: レーダーチャート (種別別の確定額・正規化) ----------------

function axisPoint(cx: number, cy: number, r: number, idx: number, count: number, value: number, max: number) {
  const theta = -Math.PI / 2 + (idx / count) * 2 * Math.PI;
  const radius = max > 0 ? (value / max) * r : 0;
  return { x: cx + Math.cos(theta) * radius, y: cy + Math.sin(theta) * radius };
}

function RadarChart({ data }: { data: FundingSnapshot }) {
  const W = 360, H = 320;
  const cx = W / 2, cy = H / 2 + 8, radius = 110;
  const axes = data.byKind;
  const n = axes.length;
  const SCORE_MAX = 5;
  if (n === 0) return null;

  const rings = [1, 2, 3, 4, 5];
  const scorePts = data.radar
    .map((s, i) => {
      const p = axisPoint(cx, cy, radius, i, n, s, SCORE_MAX);
      return `${p.x},${p.y}`;
    })
    .join(' ');

  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block', maxWidth: 420, margin: '0 auto' }}>
      {rings.map((lvl) => {
        const pts = axes.map((_, i) => {
          const p = axisPoint(cx, cy, radius, i, n, lvl, SCORE_MAX);
          return `${p.x},${p.y}`;
        });
        return <polygon key={lvl} points={pts.join(' ')} fill="none" stroke={COLORS.axis} strokeDasharray="3,3" />;
      })}
      {axes.map((a, i) => {
        const outer = axisPoint(cx, cy, radius, i, n, SCORE_MAX, SCORE_MAX);
        const label = axisPoint(cx, cy, radius * 1.18, i, n, SCORE_MAX, SCORE_MAX);
        const anchor = Math.abs(label.x - cx) < 8 ? 'middle' : label.x > cx ? 'start' : 'end';
        return (
          <g key={a.kind}>
            <line x1={cx} y1={cy} x2={outer.x} y2={outer.y} stroke={COLORS.axis} />
            <text x={label.x} y={label.y} fontSize="10" fill={COLORS.mute} textAnchor={anchor}>
              {a.label}
            </text>
          </g>
        );
      })}
      <polygon points={scorePts} fill="rgba(79,156,249,0.25)" stroke={COLORS.funding} strokeWidth={2} />
      {data.radar.map((s, i) => {
        const p = axisPoint(cx, cy, radius, i, n, s, SCORE_MAX);
        return <circle key={i} cx={p.x} cy={p.y} r={3} fill={COLORS.funding} />;
      })}
    </svg>
  );
}

// --- Chart 2: 折れ線グラフ (月次: 資金調達 / 営業CF / 株式評価額) -------

function LineChart({ data }: { data: FundingSnapshot }) {
  const W = 720, H = 240, P = 40;
  const rows = data.monthly;
  if (rows.length === 0) return null;
  // 返済 (キャッシュアウト) と純資金繰りは負値になりうるため、軸は最小値も考慮。
  const allV = rows.flatMap((r) => [r.funding, r.fundingAfterTax, r.repayment, r.netCashflow, r.operatingCashflow, r.portfolioValue]);
  const maxV = Math.max(1, ...allV);
  const minV = Math.min(0, ...allV);
  const range = maxV - minV || 1;
  const x = (i: number) => P + (i * (W - P * 2)) / Math.max(1, rows.length - 1);
  const y = (v: number) => H - P - ((v - minV) / range) * (H - P * 2);
  const path = (key: 'funding' | 'fundingAfterTax' | 'repayment' | 'netCashflow' | 'operatingCashflow' | 'portfolioValue') =>
    rows.map((r, i) => `${i === 0 ? 'M' : 'L'} ${x(i)} ${y(r[key])}`).join(' ');

  const hasRepayment = rows.some((r) => r.repayment > 0);
  /**
   * 営業CF の線は**実績のある月だけ**を繋ぐ (2026-09-12 · パス 182)。
   *
   * `monthlyFlow` は会計連携に無い月の営業CF を 0 で埋めるので、そのまま繋ぐと
   * 返済予定が伸びる先 (実測では 89 か月) が**ゼロの水平線**になり、
   * 「7 年間 営業CF ゼロ」という測っていない主張を描く。未取得の月では線を切り、
   * 実績月には点も打つ (前後が未取得の 1 か月だけの実績は線にならないため)。
   */
  const knownCf = rows.filter((r) => r.operatingCashflowKnown);
  const operatingCashflowPath = rows
    .map((r, i) =>
      r.operatingCashflowKnown
        ? `${i === 0 || rows[i - 1]?.operatingCashflowKnown !== true ? 'M' : 'L'} ${x(i)} ${y(r.operatingCashflow)}`
        : '',
    )
    .filter((seg) => seg !== '')
    .join(' ');

  // 凡例: 資金調達 + 税引後 は常時、返済/純資金繰りは返済がある時、会計/株式は連携時。
  const legend: { color: string; dash?: string; label: string }[] = [
    { color: COLORS.funding, label: '資金調達 (税引前)' },
    { color: COLORS.afterTax, dash: '4,2', label: '税引後手残り' },
    ...(hasRepayment ? [{ color: COLORS.repayment, dash: '5,3', label: '融資返済 (支出)' }] : []),
    ...(hasRepayment ? [{ color: COLORS.net, label: '純資金繰り' }] : []),
    ...(data.accountingLinked
      ? [{ color: COLORS.cashflow, dash: '3,2', label: accountingCfSeriesLabel(data.accountingSource, knownCf.length) }]
      : []),
    ...(data.stocksLinked ? [{ color: COLORS.portfolio, dash: '2,2', label: '株式評価額' }] : []),
  ];

  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
      <line x1={P} y1={y(0)} x2={W - P} y2={y(0)} stroke={COLORS.axis} strokeDasharray="2,3" />
      <line x1={P} y1={P / 2} x2={P} y2={H - P} stroke={COLORS.axis} />
      <path d={path('funding')} stroke={COLORS.funding} fill="none" strokeWidth="2" />
      <path d={path('fundingAfterTax')} stroke={COLORS.afterTax} fill="none" strokeWidth="2" strokeDasharray="4,2" />
      {hasRepayment && (
        <path d={path('repayment')} stroke={COLORS.repayment} fill="none" strokeWidth="2" strokeDasharray="5,3" />
      )}
      {hasRepayment && (
        <path d={path('netCashflow')} stroke={COLORS.net} fill="none" strokeWidth="2" />
      )}
      {data.accountingLinked && (
        <>
          <path d={operatingCashflowPath} stroke={COLORS.cashflow} fill="none" strokeWidth="2" strokeDasharray="5,3" />
          {rows.map((r, i) =>
            r.operatingCashflowKnown ? (
              <circle key={r.month} cx={x(i)} cy={y(r.operatingCashflow)} r={2.5} fill={COLORS.cashflow} />
            ) : null,
          )}
        </>
      )}
      {data.stocksLinked && (
        <path d={path('portfolioValue')} stroke={COLORS.portfolio} fill="none" strokeWidth="2" strokeDasharray="2,2" />
      )}
      {rows.map((r, i) => (
        <text key={r.month} x={x(i)} y={H - 6} fontSize="9" fill={COLORS.mute} textAnchor="middle">
          {r.month.slice(2)}
        </text>
      ))}
      <g fontSize="11">
        <rect x={W - 168} y={6} width="162" height={6 + legend.length * 16} fill="var(--bg)" stroke={COLORS.axis} />
        {legend.map((l, i) => {
          const ly = 18 + i * 16;
          return (
            <g key={l.label}>
              <line x1={W - 160} y1={ly} x2={W - 148} y2={ly} stroke={l.color} strokeWidth="2" strokeDasharray={l.dash} />
              <text x={W - 144} y={ly + 4} fill={COLORS.text}>{l.label}</text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

// --- Chart 3: 円グラフ (種別別の確定額構成比) --------------------------

function PieChart({ data }: { data: FundingSnapshot }) {
  const W = 300, H = 300;
  const cx = W / 2, cy = H / 2, r = 110;
  const slices = data.byKind.filter((b) => b.secured > 0);
  const total = slices.reduce((s, b) => s + b.secured, 0);
  if (total <= 0) {
    return (
      <div style={{ color: COLORS.mute, fontSize: 13, padding: 24, textAlign: 'center' }}>
        確定済みの資金がまだありません。
      </div>
    );
  }
  let angle = -Math.PI / 2;
  const arcs = slices.map((b, i) => {
    const frac = b.secured / total;
    const start = angle;
    const end = angle + frac * 2 * Math.PI;
    angle = end;
    const x1 = cx + Math.cos(start) * r, y1 = cy + Math.sin(start) * r;
    const x2 = cx + Math.cos(end) * r, y2 = cy + Math.sin(end) * r;
    const large = end - start > Math.PI ? 1 : 0;
    const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
    return { d, color: KIND_COLORS[i % KIND_COLORS.length], label: b.label, pct: Math.round(frac * 100) };
  });

  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block', maxWidth: 260 }}>
        {arcs.map((a, i) => (
          <path key={i} d={a.d} fill={a.color} stroke="var(--bg)" strokeWidth="1.5" />
        ))}
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
        {arcs.map((a, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 12, background: a.color, borderRadius: 2, display: 'inline-block' }} />
            <span style={{ color: COLORS.text }}>{a.label}</span>
            <span style={{ color: COLORS.mute }}>{a.pct}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// --- Chart 4: 棒グラフ (種別別: 確定額 vs パイプライン) ----------------

function BarChart({ data }: { data: FundingSnapshot }) {
  const W = 720, H = 260, P = 40;
  const bars = data.bars;
  if (bars.length === 0) return null;
  const maxV = Math.max(1, ...bars.map((b) => b.pipeline));
  const groupW = (W - P * 2) / bars.length;
  const barW = groupW * 0.28;
  const y = (v: number) => H - P - (v / maxV) * (H - P * 2);

  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
      <line x1={P} y1={H - P} x2={W - P} y2={H - P} stroke={COLORS.axis} />
      {bars.map((b, i) => {
        const gx = P + i * groupW + groupW / 2;
        return (
          <g key={b.label}>
            <rect x={gx - barW - 2} y={y(b.pipeline)} width={barW} height={H - P - y(b.pipeline)} fill={COLORS.pipeline} />
            <rect x={gx + 2} y={y(b.secured)} width={barW} height={H - P - y(b.secured)} fill={COLORS.secured} />
            <text x={gx} y={H - P + 14} fontSize="9" fill={COLORS.mute} textAnchor="middle">
              {b.label}
            </text>
          </g>
        );
      })}
      <g fontSize="11">
        <rect x={W - 150} y={6} width="144" height="38" fill="var(--bg)" stroke={COLORS.axis} />
        <rect x={W - 142} y={14} width="10" height="10" fill={COLORS.secured} />
        <text x={W - 128} y={23} fill={COLORS.text}>確定額</text>
        <rect x={W - 142} y={28} width="10" height="10" fill={COLORS.pipeline} />
        <text x={W - 128} y={37} fill={COLORS.text}>パイプライン (申請中込)</text>
      </g>
    </svg>
  );
}

// --- Chart 5: 累計キャッシュ残高 (ランウェイ) --------------------------

function RunwayChart({ data }: { data: FundingSnapshot }) {
  const W = 720, H = 240, P = 44;
  const rows = data.runway.rows;
  if (rows.length === 0) return null;
  const balances = rows.map((r) => r.balance);
  const maxV = Math.max(data.runway.openingBalance, ...balances, 1);
  const minV = Math.min(0, data.runway.openingBalance, ...balances);
  const range = maxV - minV || 1;
  const x = (i: number) => P + (i * (W - P * 2)) / Math.max(1, rows.length - 1);
  const y = (v: number) => H - P - ((v - minV) / range) * (H - P * 2);
  const balancePath = rows.map((r, i) => `${i === 0 ? 'M' : 'L'} ${x(i)} ${y(r.balance)}`).join(' ');

  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
      {/* ゼロ基準線 (資金ショートのしきい) */}
      <line x1={P} y1={y(0)} x2={W - P} y2={y(0)} stroke={COLORS.repayment} strokeDasharray="3,3" />
      <text x={P - 4} y={y(0) + 4} fontSize="9" fill={COLORS.repayment} textAnchor="end">0</text>
      <path d={balancePath} stroke={COLORS.funding} fill="none" strokeWidth="2" />
      {rows.map((r, i) => (
        <g key={r.month}>
          <circle cx={x(i)} cy={y(r.balance)} r={2.5} fill={r.balance < 0 ? COLORS.repayment : COLORS.funding} />
          <text x={x(i)} y={H - 6} fontSize="9" fill={COLORS.mute} textAnchor="middle">
            {r.month.slice(2)}
          </text>
        </g>
      ))}
    </svg>
  );
}

// --- Chart 6: 3シナリオ累計残高レンジ (楽観/期待/悲観) -----------------

function ScenarioRunwayChart({ data }: { data: FundingSnapshot }) {
  const W = 720, H = 240, P = 44;
  const { optimistic, expected, pessimistic } = data.scenarioRunways;
  const rows = expected.rows;
  if (rows.length === 0) return null;
  const allBalances = [
    ...optimistic.rows.map((r) => r.balance),
    ...expected.rows.map((r) => r.balance),
    ...pessimistic.rows.map((r) => r.balance),
  ];
  const maxV = Math.max(1, ...allBalances);
  const minV = Math.min(0, ...allBalances);
  const range = maxV - minV || 1;
  const x = (i: number) => P + (i * (W - P * 2)) / Math.max(1, rows.length - 1);
  const y = (v: number) => H - P - ((v - minV) / range) * (H - P * 2);
  const linePath = (rs: { balance: number }[]) =>
    rs.map((r, i) => `${i === 0 ? 'M' : 'L'} ${x(i)} ${y(r.balance)}`).join(' ');

  const legend = [
    { color: COLORS.cashflow, label: '楽観 (全採択)' },
    { color: COLORS.funding, label: '期待 (確率加重)' },
    { color: COLORS.repayment, label: '悲観 (確率割引)' },
  ];

  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
      <line x1={P} y1={y(0)} x2={W - P} y2={y(0)} stroke={COLORS.repayment} strokeDasharray="3,3" />
      <text x={P - 4} y={y(0) + 4} fontSize="9" fill={COLORS.repayment} textAnchor="end">0</text>
      <path d={linePath(optimistic.rows)} stroke={COLORS.cashflow} fill="none" strokeWidth="2" strokeDasharray="5,3" />
      <path d={linePath(expected.rows)} stroke={COLORS.funding} fill="none" strokeWidth="2" />
      <path d={linePath(pessimistic.rows)} stroke={COLORS.repayment} fill="none" strokeWidth="2" strokeDasharray="2,2" />
      {rows.map((r, i) => (
        <text key={r.month} x={x(i)} y={H - 6} fontSize="9" fill={COLORS.mute} textAnchor="middle">
          {r.month.slice(2)}
        </text>
      ))}
      <g fontSize="11">
        <rect x={W - 150} y={6} width="144" height={6 + legend.length * 16} fill="var(--bg)" stroke={COLORS.axis} />
        {legend.map((l, i) => {
          const ly = 18 + i * 16;
          return (
            <g key={l.label}>
              <line x1={W - 142} y1={ly} x2={W - 130} y2={ly} stroke={l.color} strokeWidth="2" />
              <text x={W - 126} y={ly + 4} fill={COLORS.text}>{l.label}</text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

// --- Page -------------------------------------------------------------

/** 移動の指示の `view` から最初に出す面を決める (読めない物はサマリー)。 */
export function initialFundingView(view: unknown): FundingViewKey {
  const hit = FUNDING_VIEWS.find((v) => v.key === view);
  return hit ? hit.key : 'summary';
}

export function FundingPage() {
  const { data, source, payloadIsMock, status, errorMessage, errorKind, refresh } = useServiceData('funding', SNAPSHOT.funding);
  // 10 の区画を 4 つの面に分けて切り替える (2026-12-13 · スマホで約 8.7 枚あった)。どの面も描いたまま (`hidden`) ——
  // 切り替えても打ち込んだ値 (制度の判定・申請書類の下書き) を失わない。コンシェルジュ・「今やること」が面を名指して開ける。
  const [intent] = useState(() => takeNavigationIntent('funding'));
  const [fundingView, setFundingView] = useState(() => initialFundingView(intent?.view));
  const panel = (key: FundingViewKey) => ({ 'data-funding-panel': key, hidden: fundingView !== key });

  const live = data as FundingSnapshot;
  const hasData = live.items.length > 0;

  const statTiles = useMemo(
    () => [
      { label: '確定総額', value: jpyWhole(live.summary.totalSecured) },
      { label: '返済不要 (補助金等)', value: jpyWhole(live.summary.nonRepayableSecured) },
      { label: '返済必要 (融資/公庫)', value: jpyWhole(live.summary.repayableSecured) },
      { label: 'パイプライン総額', value: jpyWhole(live.summary.totalPipeline) },
      { label: '当年度課税対象 (補助金等)', value: jpyWhole(live.summary.taxableSecured) },
      { label: '課税繰延 (圧縮記帳)', value: jpyWhole(live.summary.deferredSecured) },
      { label: '概算手残り (税引後)', value: jpyWhole(live.summary.afterTaxSecured) },
      // **算定できていなければ「— / 100」でなく「—」。**
      // `${null} / 100` は型検査を素通りして「null / 100」を刷る (テンプレート
      // リテラルは何でも文字列にする) —— 2026-09-09 まで、確定 0 のときの
      // 中立倒し 1.0 が満点になり「100 / 100」を刷っていた。
      {
        label: '資金調達 質スコア',
        value: live.qualityScore.compositeScore === null ? '—' : `${live.qualityScore.compositeScore} / 100`,
      },
      ...(live.diversification
        ? [{
            label: '多様化スコア (種別分散)',
            value: `${live.diversification.score} / 100`,
            sub: `${live.diversification.kindsPresent}種・実効 ${live.diversification.effectiveSources} 元`,
          }]
        : []),
      ...(live.termStructure.totalDebt > 0
        ? [{
            label: '長期借入比率',
            value: `${live.termStructure.longTermRatioPct ?? 0}%`,
            sub: `長期 ${jpyWhole(live.termStructure.longTermSecured)} / 短期 ${jpyWhole(live.termStructure.shortTermSecured)}`,
          }]
        : []),
    ],
    [live],
  );

  const interestTotals = useMemo(
    () => ({
      interest: live.monthly.reduce((s, m) => s + m.interest, 0),
      shield: live.monthly.reduce((s, m) => s + m.interestTaxShield, 0),
    }),
    [live],
  );

  const pessimisticShortfall = live.scenarioRunways.pessimistic.shortfallMonth;

  return (
    <div>
      <StatusBar
        who="資金調達レーダー"
        serviceId="funding"
        source={source}
        payloadIsMock={payloadIsMock}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        onRefresh={refresh}
      />

      <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, marginBottom: 16 }}>
        補助金・助成金・融資・日本政策金融公庫・給付金・クラウドファンディングの実績／予定を集計し、
        会計ソフト連携の営業キャッシュフローと任意の株式投資の評価額を合わせて可視化します。
        <strong>※ 本画面は概算の可視化であり、採択可否・審査結果・財務助言を保証するものではありません。</strong>
        金額・要件・締切は各実施機関の公式情報でご確認ください。
      </div>

      <div role="group" aria-label="資金調達レーダーの面" data-funding-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {FUNDING_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={fundingView === v.key}
            data-funding-view={v.key}
            className={fundingView === v.key ? 'primary' : undefined}
            onClick={() => setFundingView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div {...panel('summary')}>
      <Section title="サマリー">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(180px, 100%), 1fr))', gap: 12 }}>
          {statTiles.map((t) => (
            <div key={t.label} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
              <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>{t.label}</div>
              <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--text)' }}>{t.value}</div>
              {'sub' in t && t.sub && (
                <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 2 }}>{t.sub}</div>
              )}
            </div>
          ))}
        </div>
        {live.qualityScore.unavailableNote !== null && (
          <div
            data-quality-scope
            role="alert"
            style={{
              marginTop: 10,
              fontSize: 11,
              color: 'var(--text-mute)',
              lineHeight: 1.6,
              border: '1px solid var(--border)',
              borderRadius: 6,
              padding: '6px 10px',
            }}
          >
            {live.qualityScore.unavailableNote}
          </div>
        )}
        <div style={{ marginTop: 10, fontSize: 11, color: 'var(--text-mute)' }}>
          {/* **出どころを名乗る** (パス 265)。`accountingLinked` は「会計CF を持つか」
              しか表さず、Phase 6 までデスクトップの fetcher は見本の Map を必ず渡すので
              ここは常に真になっていた —— 何も繋いでいない利用者に「✅ 連携中」を刷っていた。 */}
          会計ソフト連携: {fundingLinkLabel(live.accountingSource)} ／
          株式投資連携: {fundingLinkLabel(live.stocksSource, true)}
        </div>
        <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
          ※ 補助金・助成金・給付金・購入型クラウドファンディングは原則「益金 (事業収入)」として課税対象、
          融資・公庫は借入金で非課税です。国庫補助金等で固定資産を取得し圧縮記帳の特例を適用した分は
          当年度課税が繰り延べられ「課税繰延」として集計します (将来、減価償却を通じて課税)。
          「概算手残り」は当年度課税対象額に実効税率 (既定 約30%) を課した目安です。正確な金額は税理士へご確認ください。
        </div>
        {live.summary.consumptionTaxableSecured > 0 && (
          <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
            💡 消費税: 補助金・助成金・給付金は<strong>不課税</strong> (消費税は課されません) ですが、
            購入型クラウドファンディング {jpyWhole(live.summary.consumptionTaxableSecured)} は対価性のある<strong>課税売上</strong>です
            (消費税相当 約{jpyWhole(live.summary.consumptionTaxEstimate)} の申告納付義務が生じえます)。
          </div>
        )}
        {live.specifiedIncome.specifiedIncome > 0 && (
          <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
            💡 特定収入: 補助金・助成金・給付金 計 {jpyWhole(live.specifiedIncome.specifiedIncome)} は消費税法上の
            <strong>特定収入</strong>です。特定収入割合 {(live.specifiedIncome.specifiedIncomeRatio * 100).toFixed(1)}%
            {live.specifiedIncome.simplified ? (
              <>（簡易課税のため仕入税額控除の調整は不要です）。</>
            ) : live.specifiedIncome.adjustmentRequired ? (
              <>が 5% を超えるため、本則課税では「特定収入に係る仕入税額控除の調整」が必要です
                （控除できない仕入税額の概算 約{jpyWhole(live.specifiedIncome.nonDeductibleInputTax)}）。</>
            ) : (
              <>は 5% 以下のため、本則課税でも仕入税額控除の調整は不要の見込みです。</>
            )}
            ※ 概算であり、使途特定/不特定の区分・課税売上割合等で変わります。正確な金額は税理士へご確認ください。
          </div>
        )}
      </Section>

      </div>

      <div {...panel('eligibility')}>
      <Section title="使える制度の判定 — 年齢・事業形態から絞り込む">
        <EligibilityChecker />
      </Section>

      </div>

      <div {...panel('draft')}>
      {/* 申請書類の下書き (2026-11-18): 業種と計画の中身を入れると、補助金・助成金の申請書類の型に沿った
          下書きを組む。入力は保存せず、端末の外へも送らない (判定と文面は data/fundingApplication.ts)。 */}
      <Section title="申請書類の下書きを作る — 業種と計画から (補助金・助成金)">
        <FundingApplicationDraft />
      </Section>

      </div>

      <div {...panel('charts')}>
      {!hasData && (
        <Section title="データ">
          <div style={{ color: 'var(--text-mute)', fontSize: 13 }}>
            「更新」を押すと資金調達データ (snapshot) を読み込みます。
          </div>
        </Section>
      )}

      {hasData && (
        <>
          <Section title="① レーダーチャート — 種別別の確定額バランス">
            <RadarChart data={live} />
          </Section>

          <Section title="② 折れ線グラフ — 月次の資金フロー (税引前/税引後・会計・株式連携)">
            <LineChart data={live} />
            {interestTotals.interest > 0 && (
              <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
                融資の支払利息 合計 {jpyWhole(interestTotals.interest)}（損金算入）→ 概算の節税効果 約
                {jpyWhole(interestTotals.shield)}。純資金繰りにはこの利息の節税効果を加算しています。
              </div>
            )}
          </Section>

          <Section title="③ 円グラフ — 確定資金の種別構成比">
            <PieChart data={live} />
          </Section>

          <Section title="④ 棒グラフ — 種別別 確定額 対 見込み額">
            <BarChart data={live} />
          </Section>

          <Section title="期待値シナリオ — 採択確率で加重した現実的な調達見込み">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(180px, 100%), 1fr))', gap: 12 }}>
              <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
                <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>確定済み</div>
                <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--text)' }}>{jpyWhole(live.scenario.securedTotal)}</div>
              </div>
              <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
                <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>楽観値 (確定+全採択)</div>
                <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--text)' }}>{jpyWhole(live.scenario.securedTotal + live.scenario.pipelineTotal)}</div>
              </div>
              <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
                <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>期待値 (確率加重)</div>
                <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--text)' }}>{jpyWhole(live.scenario.expectedTotal)}</div>
              </div>
            </div>
            <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
              ※ 申請中・予定の案件を採択確率 (案件の指定値、なければステータス×種別の概算) で加重した期待調達額です。
              楽観値 (全採択前提) と期待値の差が計画の不確実性を表します。採択率は公募回・事業内容で大きく変動します。
            </div>
          </Section>

          <Section title="⑤ 累計キャッシュ残高 (ランウェイ)">
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 8 }}>
              期首残高 {jpyWhole(live.runway.openingBalance)} に各月の純資金繰りを積み上げた月末残高の推移です。
              ゼロを下回る月は資金ショートの目安です。
              {/* 積み上げに使う営業CF は会計連携の実績月のみ。以降を 0 として積むのは
                  「保守側に置く」ための前提であって測定値ではない —— 比率 (DSCR) と違い
                  ここでは 0 が意味を持つが、**前提は述べる** (パス 182)。 */}
              <span data-funding-runway-assumption>
                {' '}会計連携に月次営業CF が無い月は、営業CF を 0 として（保守側に）積み上げます。
              </span>
            </div>
            {live.runway.shortfallMonth ? (
              <div
                style={{
                  border: '1px solid var(--border)',
                  borderLeft: `3px solid ${COLORS.repayment}`,
                  borderRadius: 6,
                  padding: '8px 12px',
                  marginBottom: 10,
                  fontSize: 13,
                  color: 'var(--text)',
                }}
              >
                ⚠️ {live.runway.shortfallMonth} に残高がマイナス ({jpyWhole(live.runway.minBalance)} まで低下) になる見込みです。
                追加調達・支出抑制・返済条件の見直しを早めにご検討ください。
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 10 }}>
                ✅ 期間中は資金ショートしません (最低残高 {jpyWhole(live.runway.minBalance)})。
              </div>
            )}
            <RunwayChart data={live} />
            {live.debtService.totalRepayment > 0 && (
              <div style={{ marginTop: 10, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
                {/* **刷る式と、その式に使った数字を揃える** (パス 182)。分子・分母は
                    どちらも「突合できた月」の合計で、全期間の返済額 (`totalRepayment`) は
                    下の別行で述べる —— 揃えないと「営業CF合計 ÷ 返済額合計 = DSCR」が
                    画面の上で成り立たなくなる (パス 53 / 81 と同じ規準)。 */}
                <strong>返済余力 (DSCR)</strong>：営業CF合計 {jpyWhole(live.debtService.coveredOperatingCashflow)} ÷ 返済額
                {' '}{jpyWhole(live.debtService.coveredRepayment)} = <strong>{dscrOrDash(live.debtService.overallDscr)}</strong>
                （1.0 以上で返済余力あり）。最悪月のカバー率 {dscrOrDash(live.debtService.worstMonthDscr)}、
                カバー率1.0未満の月 {live.debtService.shortfallMonths}／{live.debtService.coveredMonths} か月。
                {/* **警告は値そのもので出す。** 節を出す関門 (`totalRepayment > 0`) は
                    「この節を見せるか」を決めるだけで、DSCR が算定できたかは値が持つ。
                    `?? 0` を当てると `0 < 1` で**算定不能が「返済を下回る」警告**になる。
                    2026-09-12 まではここに `&& live.accountingLinked` が足されていた ——
                    未連携を意識していながら**関門を値ではなく警告に掛けた**ので、
                    数字 (0.53 / 0.00 / 89 か月) は測定値として刷られ続けていた。
                    分子が無い月を外した今、算定不能は `null` が持つ。 */}
                {live.debtService.overallDscr !== null && live.debtService.overallDscr < 1 && (
                  <> ⚠️ 営業CFが返済を下回っています。返済条件の見直しや追加調達をご検討ください。</>
                )}
                <div data-funding-dscr-window style={{ marginTop: 4 }}>
                  {live.debtService.coveredMonths === 0 ? (
                    <>
                      ※ 返済予定 {live.debtService.unmatchedMonths} か月分 (返済額合計
                      {' '}{jpyWhole(live.debtService.totalRepayment)}) は、会計ソフト連携に同じ月の月次営業CF が
                      無いため突合できず、返済余力は算定できません
                      {live.accountingSource === 'linked'
                        ? '（連携済みですが、返済予定月と重なる月の実績CF がありません）。'
                        : live.accountingSource === 'sample'
                          ? '（入っている月次CF は同梱の見本で、連携はされていません）。'
                          : '（会計ソフト連携時に算定されます）。'}
                    </>
                  ) : live.debtService.unmatchedMonths > 0 ? (
                    <>
                      ※ 上の返済余力は<strong>突合できた {live.debtService.coveredMonths} か月</strong>についての
                      数字です。返済予定はほかに {live.debtService.unmatchedMonths} か月分あり (返済額合計
                      {' '}{jpyWhole(live.debtService.totalRepayment)})、会計ソフト連携に実績の月次営業CF が無いため
                      突合できていません。
                    </>
                  ) : (
                    <>
                      ※ 返済予定 {live.debtService.coveredMonths} か月すべてを実績の月次営業CF と突合しています
                      (返済額合計 {jpyWhole(live.debtService.totalRepayment)})。
                    </>
                  )}
                </div>
              </div>
            )}
            {live.costMetrics.totalLoanPrincipal > 0 && (
              <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
                <strong>実効調達コスト</strong>：借入額合計 {jpyWhole(live.costMetrics.totalLoanPrincipal)} に対し総支払利息
                {' '}{jpyWhole(live.costMetrics.totalInterest)}（実効コスト率
                {' '}{(live.costMetrics.weightedCostRate * 100).toFixed(2)}%）。
                自己負担比率（返済必要 ÷ 確定総額）{(live.costMetrics.selfFundingRatio * 100).toFixed(0)}%。
              </div>
            )}
          </Section>

          <Section title="⑥ シナリオ別 累計残高レンジ (楽観/期待/悲観)">
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 8, lineHeight: 1.6 }}>
              申請中・予定の案件を採択確率で加重し、楽観 (全採択)・期待 (確率加重)・悲観 (確率を割引) の
              3 シナリオで累計残高の幅を表示します。悲観線が早くゼロを割る場合は、その時期までに確実な
              資金手当てが必要です。
            </div>
            {pessimisticShortfall && (
              <div
                style={{
                  border: '1px solid var(--border)',
                  borderLeft: `3px solid ${COLORS.repayment}`,
                  borderRadius: 6,
                  padding: '8px 12px',
                  marginBottom: 10,
                  fontSize: 13,
                  color: 'var(--text)',
                }}
              >
                ⚠️ 悲観シナリオでは {pessimisticShortfall} に資金ショートの見込みです。
                採択が想定を下回るケースに備えた資金計画をご検討ください。
              </div>
            )}
            <ScenarioRunwayChart data={live} />
          </Section>

        </>
      )}
      </div>

      {hasData && (
        <div {...panel('summary')}>
          <Section title="案件一覧">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {live.items.map((it) => (
                <div
                  key={it.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '8px 12px',
                    fontSize: 13,
                  }}
                >
                  <span style={{ color: 'var(--text)' }}>{it.name}</span>
                  <span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <span style={{ color: 'var(--text-mute)', fontSize: 11 }}>{it.month}</span>
                    {it.repayment?.graceInterestHandling === 'compound' && (
                      <span style={{ color: 'var(--text-mute)', fontSize: 11 }} title="据置期間中の利息を元本に組み入れる (複利)">
                        据置利息 元本組入
                      </span>
                    )}
                    <span style={{ color: 'var(--text-mute)', fontSize: 11 }}>
                      {it.repayable ? '要返済' : '返済不要'}
                    </span>
                    <span style={{ color: 'var(--text)', fontWeight: 600 }}>{jpyWhole(it.amount)}</span>
                  </span>
                </div>
              ))}
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}
