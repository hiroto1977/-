import { useMemo, useState } from 'react';
import { takeNavigationIntent } from '../navigate';
import { CONNECTORS_VIEWS, type ConnectorsViewKey } from '../data/screenViews';
import { SNAPSHOT } from '../data/snapshot';
import { Section, StatusBar } from '../components/StatusBar';
import { Stat } from '../components/Stat';
import { tableStyle, thStyle, tdStyle } from '../components/tableStyles';
import { useServiceData } from '../hooks/useServiceData';
import {
  FREE_CONNECTORS,
  FREE_CONNECTOR_REGISTRY,
} from '../../shared/connectors/freeConnectors';
import { planConnectorRun, CONNECTOR_CATALOG } from '../../shared/connectors/connectorCatalog';
import { PLUGIN_CATALOG } from '../../shared/connectors/pluginCatalog';
import {
  planPermittedSteps,
  resolveHookPlan,
  requiredPermissionFor,
  UNKNOWN_CAPABILITY_PERMISSION,
  type HookDispatchStep,
} from '../../shared/connectors/pluginRuntime';
import {
  CONNECTOR_OUTPUT_COLLECTION,
  connectorOutputRows,
  executeFreeConnector,
  type ExecutionResult,
} from '../data/connectorExecution';
import { useCollection } from '../data/useCollection';
import { fireReported } from '../data/deviceStoreFailure';
import { displayField } from '../../shared/apiResponse';
import { realConnectorSinks } from '../data/connectorSinks';
import {
  MCP_CONNECTORS_FREE,
  MCP_CONNECTORS_AUTH,
  MCP_AGENT_BRIDGES,
  mcpConnectorCounts,
} from '../../shared/connectors/mcpConnectors';
import { externalTextOnOneLine } from '../data/assistantMarkdown';
import { useRowWindow } from '../data/useRowWindow';
import { RowWindowMore } from '../components/RowWindowMore';

/**
 * コネクター / 自動化ページ。
 *
 * 認証不要 (無料) のローカル連携カタログ (`shared/connectors/freeConnectors`) と、
 * それを束ねた即使えるプラグイン (`shared/connectors/pluginCatalog`) を一覧表示し、
 * 純ロジックの `planConnectorRun` でサンプル入力から送信ペイロードを **ドライラン**
 * (実送信せず試算) する。実際の送信はアダプタ層の役割で、本画面は宣言と計画の可視化。
 */

/** 各コネクターのドライラン用サンプル入力 (source レコード)。 */
const SAMPLES: Record<string, Record<string, unknown>> = {
  'stocks-to-storage-export': { symbol: '7203', price: 2800, name: 'トヨタ' },
  'emotions-to-library-export': { date: '2026-06-10', score: 72, note: '集中できた' },
  'security-to-storage-export': { check: 'tls-cert', status: 'ok', severity: 'low' },
  'sales-to-storage-export': { month: '2026-05', revenue: 1_500_000, channel: 'shopify' },
  'business-to-library-export': { kpiName: 'NRR', score: 118, period: '2026Q2' },
  'teamradar-to-storage-export': { member: 'alice', load: 0.8, status: 'busy' },
  'overview-to-storage-export': { metric: 'cash', value: 8_200_000, unit: 'JPY' },
  'kpi-to-library-record': { metric: 'MRR', value: 120_000, period: 'monthly' },
  'quality-to-library-record': { suite: 'unit', passRate: 100, note: '5112 件 green' },
  'tax-to-library-record': { taxType: '所得税', amount: 320_000, year: '2026' },
};

const CAPABILITY_LABEL: Record<string, string> = {
  export: '書き出し (export)',
  record: '記録 (record)',
  notify: '通知 (notify)',
  sync: '同期 (sync)',
};

const codeBox: React.CSSProperties = {
  background: 'var(--bg)',
  border: '1px solid var(--border)',
  borderRadius: 6,
  padding: '10px 12px',
  fontSize: 12,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  whiteSpace: 'pre-wrap',
  overflowX: 'auto',
  margin: 0,
};

/** 移動の指示の `view` から最初に出す面を決める (読めない物は無料コネクター)。 */
export function initialConnectorsView(view: unknown): ConnectorsViewKey {
  const hit = CONNECTORS_VIEWS.find((v) => v.key === view);
  return hit ? hit.key : 'free';
}

/** 無料コネクターの一覧で、畳まずに並べる件数。残りは「ほかのコネクターを見る」に畳む。 */
export const FREE_CONNECTORS_SHOWN = 4;

export function ConnectorsPage() {
  const { source, status, errorMessage, errorKind, refresh, isConfigured } = useServiceData(
    'connectors',
    SNAPSHOT.connectors,
  );
  // 6 つの区画を 4 つの面に分けて切り替える (2026-12-13 · スマホで約 8.1 枚あった)。どの面も描いたまま (`hidden`)。
  // 概要は面の外 (上)。コンシェルジュ・「今やること」が面を名指して開ける。
  const [intent] = useState(() => takeNavigationIntent('connectors'));
  const [connView, setConnView] = useState(() => initialConnectorsView(intent?.view));
  const panel = (key: ConnectorsViewKey) => ({ 'data-connectors-panel': key, hidden: connView !== key });

  const [selectedId, setSelectedId] = useState(FREE_CONNECTORS[0]?.id ?? '');
  // 実実行: 連携ごとの実行中フラグと直近結果。
  const [runningId, setRunningId] = useState<string | null>(null);
  const [runResults, setRunResults] = useState<Record<string, ExecutionResult>>({});
  /*
   * **storage へ書いた行を、押した所で見せて消せるようにする** (2026-09-24 · パス 448)。
   * それまでこの collection を購読する画面は 1 つも無く、実行できる 10 件のうち
   * **storage へ行く 5 件**だけが「記録しました」と言われたきり見ることも消すことも
   * できなかった (library へ行く 5 件はライブラリ画面に出て「削除」も在る)。
   */
  const stored = useCollection<Record<string, unknown>>(CONNECTOR_OUTPUT_COLLECTION);
  const storedRows = connectorOutputRows(stored.records);
  // 行の窓 (T-201): 復元で入る大量の行を全部描くと表のレイアウトで画面が止まる (5,000 行で 12 秒)。
  const storedWindow = useRowWindow(storedRows);

  const runConnector = async (id: string) => {
    setRunningId(id);
    try {
      const result = await executeFreeConnector(
        FREE_CONNECTOR_REGISTRY,
        id,
        SAMPLES[id] ?? {},
        realConnectorSinks,
      );
      setRunResults((prev) => ({ ...prev, [id]: result }));
    } catch (err) {
      setRunResults((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          connectorId: id,
          target: '',
          message: err instanceof Error ? err.message : '実行に失敗しました。',
        },
      }));
    } finally {
      setRunningId(null);
    }
  };

  const plan = useMemo(() => {
    const sample = SAMPLES[selectedId] ?? {};
    return planConnectorRun(FREE_CONNECTOR_REGISTRY, selectedId, sample);
  }, [selectedId]);

  const sampleInput = SAMPLES[selectedId] ?? {};

  // プラグインごとの hook ディスパッチ計画 (各プラグインの全 hook を展開)。
  const pluginPlans = useMemo(
    () =>
      PLUGIN_CATALOG.map((p) => ({
        plugin: p,
        steps: p.hooks.flatMap((h) => resolveHookPlan({ byId: new Map(), all: [p] }, h)),
      })),
    [],
  );

  const totalSteps = pluginPlans.reduce((n, pp) => n + pp.steps.length, 0);
  // **数えるのも `planPermittedSteps` を通す** (2026-09-20 · パス 358)。
  // `pluginRuntime.ts` の docblock は「defense in depth は実行直前の
  // `planPermittedSteps` で担保する」と述べているのに、この行は同じ判定
  // (`s.permitted` の filter) を**手で書き写して**いた —— つまりその関数は
  // 出荷コードから 1 度も呼ばれておらず、名指しされた関門が配線されていなかった。
  // 画面が数えるだけの今は実害が無いが、**実行を書く人はこの行を真似る**。
  const permittedSteps = pluginPlans.reduce((n, pp) => n + planPermittedSteps(pp.steps).length, 0);

  /** 無料コネクターの一覧の 1 行 (並べた分と畳んだ分の 2 つの表が同じ物を描く)。 */
  const connectorRow = (c: (typeof FREE_CONNECTORS)[number]) => {
    const res = runResults[c.id];
    return (
      <tr key={c.id}>
        <td style={{ ...tdStyle, fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{c.id}</td>
        <td style={tdStyle}>{c.sourceService} → {c.targetService}</td>
        <td style={tdStyle}>{CAPABILITY_LABEL[c.capability] ?? c.capability}</td>
        <td style={{ ...tdStyle, fontSize: 12, color: 'var(--text-mute)' }}>{c.description}</td>
        <td style={{ ...tdStyle, textAlign: 'center', whiteSpace: 'nowrap' }}>
          <button
            type="button"
            onClick={() => void runConnector(c.id)}
            disabled={runningId === c.id}
            aria-label={`${c.id} を実行`}
          >
            {runningId === c.id ? '実行中…' : '▶ 実行'}
          </button>
          {res ? (
            <div style={{ fontSize: 10, marginTop: 4, color: res.ok ? 'var(--success)' : 'var(--danger)' }}>
              {res.ok ? '✅' : '⛔'} {externalTextOnOneLine(res.message)}
            </div>
          ) : null}
        </td>
      </tr>
    );
  };

  return (
    <div>
      <StatusBar
        serviceId="connectors"
        source={source}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        isConfigured={isConfigured}
        onRefresh={refresh}
        who={
          <>
            コネクター / 自動化 · 無料コネクター {FREE_CONNECTORS.length} 種 · プラグイン{' '}
            {PLUGIN_CATALOG.length} 種
          </>
        }
      />

      <Section title="概要" count={3}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 4 }}>
          <Stat label="無料コネクター" value={`${FREE_CONNECTORS.length} 種`} />
          <Stat label="即使えるプラグイン" value={`${PLUGIN_CATALOG.length} 種`} />
          <Stat label="実行可能な手順 (permitted)" value={`${permittedSteps} / ${totalSteps}`} positive={permittedSteps === totalSteps} />
        </div>
        <p style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.6 }}>
          いずれも <strong>認証不要 (無料)</strong> のローカル連携です。ストレージ/ライブラリへの
          書き出し・記録のみを行い、外部サービスへの送信やトークンは必要としません。下の
          ドライランは純ロジックの計画器で <strong>実送信せず</strong> 送信ペイロードを試算します。
        </p>
      </Section>

      <div role="group" aria-label="コネクターの面" data-connectors-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {CONNECTORS_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={connView === v.key}
            data-connectors-view={v.key}
            className={connView === v.key ? 'primary' : undefined}
            onClick={() => setConnView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div {...panel('free')}>
      {/* ドライラン */}
      <Section title="ドライラン (送信ペイロードの試算)">
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 12 }}>
          <span>コネクター</span>
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            aria-label="ドライラン対象のコネクター"
            style={{ background: 'var(--bg-elev)', border: '1px solid var(--control-border)', borderRadius: 10, color: 'var(--text)', padding: '4px 6px', fontSize: 13 }}
          >
            {FREE_CONNECTORS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id}
              </option>
            ))}
          </select>
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 6 }}>
              入力 (source: {plan.sourceService})
            </div>
            <pre style={codeBox}>{JSON.stringify(sampleInput, null, 2)}</pre>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 6 }}>
              計画ペイロード (target: {plan.targetService} · {CAPABILITY_LABEL[plan.capability] ?? plan.capability})
            </div>
            <pre style={codeBox}>{JSON.stringify(plan.payload, null, 2)}</pre>
          </div>
        </div>
      </Section>

      {/* コネクター・カタログ */}
      <Section title="無料コネクター一覧 (実実行できます)" count={FREE_CONNECTORS.length}>
        <p style={{ fontSize: 12, color: 'var(--text-mute)', margin: '0 0 10px', lineHeight: 1.6 }}>
          各行の <strong>▶ 実行</strong> で、サンプル入力を実際にローカルへ書き込みます
          （storage → レコードストア / library → ライブラリ。Electron・ブラウザ版とも動作）。
        </p>
        <div style={{ overflowX: 'auto' }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>ID</th>
                <th style={thStyle}>連携</th>
                <th style={thStyle}>能力</th>
                <th style={thStyle}>説明</th>
                <th style={{ ...thStyle, textAlign: 'center' }}>実行</th>
              </tr>
            </thead>
            <tbody>{FREE_CONNECTORS.slice(0, FREE_CONNECTORS_SHOWN).map(connectorRow)}</tbody>
          </table>
        </div>
        {/* 先頭の {FREE_CONNECTORS_SHOWN} 件だけを並べ、残りは畳む (2026-12-14 · スマホで一覧だけで約 2.5 枚あった)。どの行も描いたまま。 */}
        {FREE_CONNECTORS.length > FREE_CONNECTORS_SHOWN && (
          <details data-connectors-more style={{ marginTop: 8 }}>
            <summary>ほかのコネクターを見る（{FREE_CONNECTORS.length - FREE_CONNECTORS_SHOWN} 件）</summary>
            <div style={{ overflowX: 'auto' }}>
              <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>ID</th>
                <th style={thStyle}>連携</th>
                <th style={thStyle}>能力</th>
                <th style={thStyle}>説明</th>
                <th style={{ ...thStyle, textAlign: 'center' }}>実行</th>
              </tr>
            </thead>
                <tbody>{FREE_CONNECTORS.slice(FREE_CONNECTORS_SHOWN).map(connectorRow)}</tbody>
              </table>
            </div>
          </details>
        )}
      </Section>

      {/*
        **storage へ書いた物の面** —— 押した所に置く (パス 447 と同じ判断: 逃げ口は
        保存できた所に在る)。`library` 側はライブラリ画面が同じ役目を既に果たす。
      */}
      <Section title="ストレージに記録した実行結果" count={storedRows.length}>
        <p style={{ fontSize: 12, color: 'var(--text-mute)', margin: '0 0 10px', lineHeight: 1.6 }}>
          上の <strong>▶ 実行</strong> で <code>storage</code> へ書いた行です。押すたびに 1 件増えます。
          要らなくなったら各行の <strong>削除</strong> で消せます
          （<code>library</code> へ書いた分は「ライブラリ」の画面に出ます）。
        </p>
        {storedRows.length === 0 ? (
          <p data-connector-output-empty style={{ fontSize: 12, color: 'var(--text-mute)', margin: 0 }}>
            まだ 1 件も記録していません。
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>コネクタ</th>
                  <th style={thStyle}>キー</th>
                  <th style={{ ...thStyle, textAlign: 'center' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {storedWindow.visible.map((r) => (
                  <tr key={r.id} data-connector-output-row={r.id}>
                    <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: 12 }}>
                      {displayField(r.connectorId)}
                    </td>
                    <td style={tdStyle}>{displayField(r.key)}</td>
                    <td style={{ ...tdStyle, textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        onClick={() => fireReported(stored.remove(r.id))}
                        aria-label={`${displayField(r.connectorId)} の記録を削除`}
                        style={{ fontSize: 12 }}
                      >
                        削除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <RowWindowMore hidden={storedWindow.hidden} total={storedWindow.total} showMore={storedWindow.showMore} />
          </div>
        )}
      </Section>

      {/* 要認証コネクター (外部サービス連携・Microsoft 365 等) */}
      </div>

      <div {...panel('auth')}>
      <Section title="要認証コネクター (外部サービス連携)" count={CONNECTOR_CATALOG.length}>
        <div style={{ overflowX: 'auto' }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>ID</th>
                <th style={thStyle}>連携</th>
                <th style={thStyle}>能力</th>
                <th style={thStyle}>認証</th>
                <th style={thStyle}>説明</th>
              </tr>
            </thead>
            <tbody>
              {CONNECTOR_CATALOG.map((c) => (
                <tr key={c.id}>
                  <td style={{ ...tdStyle, fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{c.id}</td>
                  <td style={tdStyle}>{c.sourceService} → {c.targetService}</td>
                  <td style={tdStyle}>{CAPABILITY_LABEL[c.capability] ?? c.capability}</td>
                  <td style={{ ...tdStyle, color: c.requiresAuth ? 'var(--text-mute)' : 'var(--success)' }}>
                    {c.requiresAuth ? '要' : '不要'}
                  </td>
                  <td style={{ ...tdStyle, fontSize: 12, color: 'var(--text-mute)' }}>{c.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.6 }}>
          ※ これらは各サービスのトークン/OAuth 連携が前提です（例: Microsoft 365 は
          <code>docs/MICROSOFT365_SETUP.md</code> 参照）。実送信はアダプタ層が担います。
        </p>
      </Section>

      {/* プラグイン・カタログ */}
      </div>

      <div {...panel('plugins')}>
      <Section title="即使えるプラグイン" count={PLUGIN_CATALOG.length}>
        {pluginPlans.map(({ plugin, steps }) => (
          <div
            key={plugin.id}
            style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontFamily: 'ui-monospace, monospace' }}>{plugin.id}</strong>
              <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>v{plugin.version}</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', margin: '6px 0', lineHeight: 1.6 }}>
              hooks: {plugin.hooks.join(', ')} ／ 権限: {plugin.permissions.join(', ')}
            </div>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>コネクター</th>
                  <th style={thStyle}>必要権限</th>
                  <th style={thStyle}>実行可否</th>
                </tr>
              </thead>
              <tbody>
                {steps.map((s: HookDispatchStep) => (
                  <tr key={s.connectorId}>
                    <td style={{ ...tdStyle, fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{s.connectorId}</td>
                    <td style={{ ...tdStyle, fontSize: 12 }}>{requiredPermissionFor(s.capability) ?? UNKNOWN_CAPABILITY_PERMISSION}</td>
                    <td style={{ ...tdStyle, color: s.permitted ? 'var(--success)' : 'var(--danger)' }}>
                      {s.permitted ? '✅ 実行可' : '⛔ 権限不足'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.6 }}>
          ※ これらは宣言と計画の可視化です。実際の書き出し・記録はアダプタ層が担います
          (本画面は純ロジック `shared/connectors/*` をそのまま描画)。
        </p>
      </Section>

      </div>

      <div {...panel('mcp')}>
      {/* MCP コネクタ — AI エージェント (Claude / ChatGPT 等) との連携 */}
      <Section
        title="外部ツールの接続口 (MCP) — AI エージェント連携"
        count={mcpConnectorCounts().total}
      >
        <p style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.7, marginTop: 0 }}>
          本リポジトリには <strong>{mcpConnectorCounts().total} 個の MCP サーバー</strong>
          (即使える {mcpConnectorCounts().free} + 要 API キー {mcpConnectorCounts().auth}) が
          同梱されており、Claude Code / Claude Desktop だけでなく <strong>ChatGPT (mcp-remote
          ブリッジ経由) や LiteLLM</strong> などあらゆる MCP 対応 AI エージェントから
          利用できます。設定手順・キー取得先は <code>docs/MCP_SETUP.md</code>、検証は{' '}
          <code>npm run mcp:check</code>。
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginBottom: 12 }}>
          {MCP_AGENT_BRIDGES.map((b) => (
            <div key={b.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px' }}>
              <strong style={{ fontSize: 13 }}>{b.label}</strong>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.6 }}>
                {b.description}
              </div>
            </div>
          ))}
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>ID</th>
                <th style={thStyle}>サーバー</th>
                <th style={thStyle}>説明</th>
                <th style={thStyle}>認証</th>
                <th style={thStyle}>必要な環境変数 (.env.mcp)</th>
              </tr>
            </thead>
            <tbody>
              {[...MCP_CONNECTORS_FREE, ...MCP_CONNECTORS_AUTH].map((c) => (
                <tr key={c.id}>
                  <td style={{ ...tdStyle, fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{c.id}</td>
                  <td style={tdStyle}>{c.label}</td>
                  <td style={{ ...tdStyle, fontSize: 12, color: 'var(--text-mute)' }}>{c.description}</td>
                  <td style={{ ...tdStyle, color: c.auth === 'none' ? 'var(--success)' : 'var(--text-mute)' }}>
                    {c.auth === 'none' ? '不要' : c.auth === 'oauth' ? 'OAuth' : 'API キー'}
                  </td>
                  <td style={{ ...tdStyle, fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>
                    {c.envKeys.length > 0 ? c.envKeys.join(', ') : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.6 }}>
          ※ AI チャット (会話) 側のエージェント切替は「AI アシスタント」ページの ⚙ エージェント設定から。
          Claude / ChatGPT / Gemini / Ollama / OpenAI 互換 API を選択できます。
        </p>
      </Section>
      </div>
    </div>
  );
}
