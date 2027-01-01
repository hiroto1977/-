/**
 * 可視化 — 折れ線 / 円 / レーダーの 3 種を仮想データで動かして確かめるページ。
 * 最初の面「連携」は、1 つの表から折れ線・棒・円・レーダーの 4 つを同時に描く (`components/LinkedCharts`)。
 *
 * 「描画された」ことと「正しく描画された」ことは別なので、図の下に
 * **自己検査の結果**を出す。テストと同じ関数 (`runSelfCheck`) を呼ぶので、
 * 画面が緑なのにテストが赤（またはその逆）にはならない。
 */

import { useMemo, useState, type ReactElement } from 'react';
import { LineChartView, PieChartView, RadarChartView } from '../components/Charts';
import { LinkedCharts } from '../components/LinkedCharts';
import { Section } from '../components/StatusBar';
import { CHART_DATASETS, findDataset, fromTable, type ChartDataset } from '../data/chartFixtures';
import { useCollection } from '../data/useCollection';
import { SALES_COLLECTION, type SalesEntry } from '../data/sales';
import { KPI_ACTUALS_COLLECTION, type KpiActual } from '../data/kpiActuals';
import { PROJECTS_COLLECTION, PROJECT_COSTS_COLLECTION } from '../data/projects';
import { FUND_CYCLE_COLLECTION } from '../data/fundCycle';
import { FUND_PLAN_COLLECTION } from '../data/fundPlan';
import { latestRecord } from '../data/latestRecord';
import { LINKED_PERIODS, LINKED_PERIOD_WORDS, ownLinkedSources, type LinkedPeriod } from '../data/linkedSources';
import { loadLinkedPeriod, sanitizeLinkedPeriod, saveLinkedPeriod } from '../data/linkedPeriodStore';
import { checkDataset, runSelfCheck } from '../data/chartSelfCheck';
import { useOpenOnAttention } from '../components/useOpenOnAttention';
import { takeNavigationIntent } from '../navigate';
import { CHARTS_VIEWS, type ChartsViewKey } from '../data/screenViews';

const CARD: React.CSSProperties = {
  border: '1px solid var(--border, #333)',
  borderRadius: 8,
  padding: 12,
  background: 'var(--panel, #171923)',
};

export interface ChartsPageProps {
  /**
   * 描く見本データ。既定は同梱の `CHART_DATASETS`。
   *
   * **差し替え口を開けているのは、0 件の枝を画面ごと刷って留めるため**である
   * (2026-09-12 · パス 150)。`vi.mock` で `CHART_DATASETS` を空にする手だと
   * この画面の他の節も同時に空になり、「床が鳴った」のか「画面が壊れた」のか
   * 読めない検査になる —— それがパス 68 の穴が 4 日残った理由だった
   * (`docs/REMAINING_WORK.md` の「持ち越し: パス 68 に同じ穴が残っている」)。
   * 引数にすると、**この画面だけを 0 件にして刷れる**。
   */
  readonly datasets?: readonly ChartDataset[];
}

/** 移動の指示で預かった面 (コンシェルジュが名指す)。読めない鍵は、最初の面 (連携)。 */
export function initialChartsView(view: unknown): ChartsViewKey {
  const hit = CHARTS_VIEWS.find((v) => v.key === view);
  return hit ? hit.key : 'linked';
}

export function ChartsPage({ datasets = CHART_DATASETS }: ChartsPageProps): ReactElement {
  // **`CHART_DATASETS[0]!` をモジュールの定数にしていた頃、見本が 0 件だと
  // この行が `undefined.id` で投げていた** (実測 2026-09-12:
  // `TypeError: Cannot read properties of undefined (reading 'id')`)。
  // つまり下の自己検査が持つ「0 件は緑でも赤でもない」の枝は**到達不能**で、
  // 見本が空になった瞬間に画面は注記ではなく例外を出していた。
  // 自分の記録 (売上集計・KPI 実績・プロジェクトの使ったお金・保存した資金計画) から作れる表は、見本より先に並べる。選ぶ前は、並びの最初の題材を描く ——
  // 記録が届いたら、自分の記録が最初に出る (届く前の見本を選んだことにしない)。
  // 自分の記録の時点のまとめ方 (月・四半期・年)。題材の印 (id) はまとめ方で変わらないので、替えても同じ題材のまま描き直す。
  // 選んだまとめ方は端末に残す (2026-12-30 · `linkedPeriodStore.ts`) —— 開き直しても、前に選んだまとめ方で描く。
  const [loadedPeriod] = useState(loadLinkedPeriod);
  const [period, setPeriod] = useState<LinkedPeriod>(loadedPeriod.period);
  // 読めなかった理由・書けなかった理由 (どちらも無ければ `null`)。選択そのものは画面に残る。
  const [periodNote, setPeriodNote] = useState<string | null>(loadedPeriod.note);
  // 自分の記録を、いくつ前の範囲まで戻して描くか (0 = いちばん新しい範囲 · 2026-12-31)。題材かまとめ方を替えたら、新しい範囲へ戻る。
  const [back, setBack] = useState(0);
  const choosePeriod = (raw: string): void => {
    const next = sanitizeLinkedPeriod(raw);
    setPeriod(next);
    setBack(0);
    const saved = saveLinkedPeriod(next);
    setPeriodNote(saved.ok ? null : saved.message);
  };
  const { records: salesRecords } = useCollection<SalesEntry>(SALES_COLLECTION);
  const { records: kpiRecords } = useCollection<KpiActual>(KPI_ACTUALS_COLLECTION);
  const { records: projectRecords } = useCollection<Record<string, unknown>>(PROJECTS_COLLECTION);
  const { records: projectCostRecords } = useCollection<Record<string, unknown>>(PROJECT_COSTS_COLLECTION);
  const { records: fundPlanRecords } = useCollection<Record<string, unknown>>(FUND_PLAN_COLLECTION);
  const { records: fundCycleRecords } = useCollection<Record<string, unknown>>(FUND_CYCLE_COLLECTION);
  const own = useMemo(
    () =>
      ownLinkedSources({
        sales: salesRecords.map((r) => r.data),
        actuals: kpiRecords.map((r) => r.data),
        projects: projectRecords.map((r) => r.data),
        projectCosts: projectCostRecords.map((r) => r.data),
        // 資金計画は、いちばん新しい保存を採る (資金計画の画面と同じ 1 件)。
        fundPlan: latestRecord(fundPlanRecords)?.data ?? null,
        fundCycle: latestRecord(fundCycleRecords)?.data ?? null,
      }, period, back),
    [salesRecords, kpiRecords, projectRecords, projectCostRecords, fundPlanRecords, fundCycleRecords, period, back],
  );
  const choices = useMemo(() => [...own.map((s) => fromTable(s, s.table)), ...datasets], [own, datasets]);
  const [picked, setPicked] = useState<string | null>(null);
  const [donut, setDonut] = useState(false);
  const [zeroBased, setZeroBased] = useState(false);
  // 3 つの図を面に分けて切り替える (2026-12-14 · スマホで約 2.0 枚あった)。どれも描いたまま (`hidden`)。
  const [intent] = useState(() => takeNavigationIntent('charts'));
  const [chartsView, setChartsView] = useState(() => initialChartsView(intent?.view));
  const panel = (key: ChartsViewKey) => ({ 'data-charts-panel': key, hidden: chartsView !== key });

  // 見本が 0 件なら「選ばれているデータセット」は存在しない (null にする)。
  const dataset = (picked === null ? null : findDataset(picked, choices)) ?? choices[0] ?? null;
  const ownSource = own.find((s) => s.id === dataset?.id) ?? null;
  const check = useMemo(() => (dataset === null ? null : checkDataset(dataset)), [dataset]);
  const overall = useMemo(() => runSelfCheck(datasets), [datasets]);
  // 個別の検査結果は畳んで出す (2026-12-14)。1 つでも落ちていれば開いて出す —— 失敗を畳みに隠さない。
  const checksFold = useOpenOnAttention(check !== null && check.results.some((r) => !r.ok));

  return (
    <div className="page">
      <h1>可視化</h1>
      <p style={{ color: 'var(--text-mute, #888)', fontSize: 13 }}>
        システムの数値を折れ線・棒・円・レーダーで表示します。ここでは仮想データを流して
        図と座標が正しいかを確かめられます（外部ライブラリなし・SVG を自前で描画）。
      </p>

      {dataset === null ? (
        <Section title="データセット">
          {/*
            見本が 0 件。**この注記を出せるようになったのがパス 150 の本題**で、
            直す前はこの画面はここに来る前に投げていた (上の useState の注記)。
          */}
          <p style={{ fontSize: 13 }}>
            ⚠️ 見本データが 1 件もありません（図は描けません）。下の自己検査も 0 件です。
          </p>
        </Section>
      ) : (
        <>
        <Section title="データセット">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            {/* 題材の名前は長い (自分の記録の題材)。欄が画面の右へはみ出さないよう、行の幅までに収める。 */}
            <label style={{ display: 'flex', alignItems: 'center', minWidth: 0, maxWidth: '100%' }}>
              <span style={{ marginRight: 6, fontSize: 12, flex: 'none' }}>題材</span>
              <select
                style={{ minWidth: 0, maxWidth: '100%', flex: '1 1 auto' }}
                value={dataset.id}
                onChange={(e) => {
                  setPicked(e.target.value);
                  setBack(0);
                }}
                aria-label="データセット選択"
              >
                {choices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
            {ownSource !== null && ownSource.by !== null && (
              <label>
                <span style={{ marginRight: 6, fontSize: 12 }}>まとめ方</span>
                <select value={period} onChange={(e) => choosePeriod(e.target.value)} aria-label="時点のまとめ方">
                  {LINKED_PERIODS.map((p) => (
                    <option key={p} value={p}>
                      {LINKED_PERIOD_WORDS[p].choice}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label style={{ fontSize: 12 }}>
              <input type="checkbox" checked={donut} onChange={(e) => setDonut(e.target.checked)} />{' '}
              ドーナツ表示
            </label>
            <label style={{ fontSize: 12 }}>
              <input
                type="checkbox"
                checked={zeroBased}
                onChange={(e) => setZeroBased(e.target.checked)}
              />{' '}
              縦軸を 0 起点にする
            </label>
          </div>
          {ownSource !== null && ownSource.older + ownSource.newer > 0 && (
            <div role="group" aria-label="描く期間" data-linked-move style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 }}>
              <button type="button" data-linked-older disabled={ownSource.older === 0} onClick={() => setBack(ownSource.back + 1)}>
                ← 前の期間
              </button>
              <span role="status" style={{ fontSize: 12 }}>{ownSource.range}</span>
              <button type="button" data-linked-newer disabled={ownSource.newer === 0} onClick={() => setBack(ownSource.back - 1)}>
                次の期間 →
              </button>
            </div>
          )}
          {periodNote !== null && (
            <p role="status" data-linked-period-note style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>
              まとめ方の選択を、この端末に残せていません。{periodNote}
            </p>
          )}
          <p style={{ fontSize: 12, color: 'var(--text-mute, #888)', marginTop: 8 }}>
            {dataset.description}
          </p>
        </Section>

        <div role="group" aria-label="可視化の面" data-charts-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
          {CHARTS_VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              aria-pressed={chartsView === v.key}
              data-charts-view={v.key}
              className={chartsView === v.key ? 'primary' : undefined}
              onClick={() => setChartsView(v.key)}
            >
              {v.label}
            </button>
          ))}
        </div>

        <div {...panel('linked')}>
          <Section title="連携する 4 つの図">
            {dataset.table === undefined ? (
              <p data-linked-none style={{ fontSize: 13 }}>
                この題材には、連携して描く表がありません。上の「題材」で「{choices.find((d) => d.table !== undefined)?.label ?? '表を持つ題材'}」を選んでください。
              </p>
            ) : (
              <>
                <p style={{ color: 'var(--text-muted)', fontSize: 12, margin: '0 0 8px' }}>
                  時点と項目を選ぶと、4 つの図が同時に変わります。
                </p>
                <LinkedCharts key={`${dataset.id}-${period}-${ownSource?.back ?? 0}`} table={dataset.table} unit={dataset.unit} label={dataset.label} />
                {ownSource !== null && (ownSource.note !== '' || ownSource.dropped > 0) && (
                  <p data-linked-own-note style={{ color: 'var(--text-muted)', fontSize: 12, margin: '8px 0 0' }}>
                    {ownSource.note}
                    {ownSource.dropped > 0 ? `読めない記録 ${ownSource.dropped} 件は入れていません。` : ''}
                  </p>
                )}
                {own.length === 0 && (
                  <p data-linked-own-hint style={{ color: 'var(--text-muted)', fontSize: 12, margin: '8px 0 0' }}>
                    いま描いているのは見本の数字です。「売上集計」「経営指標・損益分岐点」「プロジェクト管理」に記録を入れるか、「3年の資金計画」を保存すると、題材に自分の数字が出て、自分の数字で同じ図を描けます。
                  </p>
                )}
              </>
            )}
          </Section>
        </div>

        <div {...panel('line')}>
        <Section title="折れ線グラフ">
          <div style={CARD}>
            <LineChartView
              series={dataset.line}
              unit={dataset.unit}
              title={`${dataset.label}の推移`}
              options={{
                width: 560,
                height: 220,
                xLabels: dataset.xLabels,
                zeroBased,
              }}
            />
          </div>
        </Section>
        </div>

        <div {...panel('pie')}>
          <Section title="円グラフ">
            <div style={CARD}>
              <PieChartView
                slices={dataset.pie}
                title={`${dataset.label}の内訳`}
                options={{ size: 220, innerRadius: donut ? 60 : 0 }}
              />
            </div>
          </Section>
        </div>

        <div {...panel('radar')}>
          <Section title="レーダーチャート">
            <div style={CARD}>
              <RadarChartView
                axes={dataset.radarAxes}
                series={dataset.radar}
                title={`${dataset.label}の評価`}
                options={{ size: 240 }}
              />
            </div>
          </Section>
        </div>
        </>
      )}

      <Section title="自己検査">
        <p style={{ fontSize: 12, color: 'var(--text-mute, #888)' }}>
          座標が満たすべき条件を機械的に確かめます。グラフは壊れていても
          「それらしい図」が出るため、目視だけでは不十分です。
        </p>

        <div
          style={{
            ...CARD,
            // 0 件は緑にしない (「通過」を主張しない)。
            borderColor: overall.allPassed
              ? 'var(--success)'
              : overall.checkedDatasets === 0
                ? 'var(--border)'
                : 'var(--danger)',
            marginBottom: 12,
          }}
        >
          <strong style={{ fontSize: 13 }}>
            {/* 検査を 1 件も走らせていないときは「合格」でも「失敗」でもない。
                緑の「すべて通過」も赤の「N 項目が失敗」も、どちらも嘘になる。 */}
            {overall.checkedDatasets === 0
              ? '⚠️ 検査対象のデータセットがありません（検査は 1 件も走っていません）'
              : overall.allPassed
                ? `✅ 全 ${overall.checkedDatasets} データセット × 3 種すべて通過（${overall.passed} 項目）`
                : `❌ ${overall.failed} 項目が失敗（${overall.passed} 項目は通過）`}
          </strong>
        </div>

        {check === null ? (
          // 選ばれているデータセットが無いので「何の検査結果か」が言えない。
          // 空の表を出すと「検査したが 0 項目だった」と読めてしまう。
          <p style={{ fontSize: 12, color: 'var(--text-mute, #888)' }}>
            データセットが無いため、個別の検査結果はありません。
          </p>
        ) : (
          <details data-charts-checks open={checksFold.open} onToggle={checksFold.onToggle}>
          <summary style={{ fontSize: 12, cursor: 'pointer' }}>「{check.label}」の検査結果を見る（{check.results.length} 項目）</summary>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <caption style={{ textAlign: 'left', paddingBottom: 4, color: 'var(--text-mute, #888)' }}>
              「{check.label}」の検査結果
            </caption>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: '4px 8px' }}>結果</th>
                <th style={{ textAlign: 'left', padding: '4px 8px' }}>検査</th>
                <th style={{ textAlign: 'left', padding: '4px 8px' }}>詳細</th>
              </tr>
            </thead>
            <tbody>
              {check.results.map((r) => (
                <tr key={r.name} style={{ borderTop: '1px solid var(--border, #333)' }}>
                  <td style={{ padding: '4px 8px', color: r.ok ? 'var(--success)' : 'var(--danger)' }}>
                    {r.ok ? 'OK' : 'NG'}
                  </td>
                  <td style={{ padding: '4px 8px' }}>{r.name}</td>
                  <td style={{ padding: '4px 8px', color: 'var(--text-mute, #888)' }}>
                    {r.detail ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </details>
        )}
      </Section>
    </div>
  );
}

export default ChartsPage;
