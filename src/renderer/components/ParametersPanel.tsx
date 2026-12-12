/**
 * 数値パラメータの設定画面 —— 台帳 (`shared/parameters.ts`) の各値を、機能ごとに
 * 並べて上書き / 既定に戻す。
 *
 * - 入力は文字列で持ち、`readNumber` で読む (全角・桁区切りを受け、読めない値は
 *   黙って 0 にしない)。範囲は `parameterIssue` が内部値で見る。
 * - **隣の欄との関係は `parameterConsistencyIssueFor` が見る** (`parameterIssue` は
 *   1 欄ずつしか見えないので、「良好の下限 40 / 注意の下限 60」(順序) や
 *   「0 点の水準 = 100 点の水準」(相違) のような組は素通りしていた。後者は
 *   `axisBand` が既定へ黙って倒すので、**上書きが 1 度も効かない**)。
 *   すでに保存されている矛盾は、検索で絞っても消えない画面上部の断りで言う。
 * - 「保存」は値が変わっていて通るときだけ押せる。既定と同じ値を保存すると
 *   **上書きとして残る** (既定が改正で動いても、置いた値は動かない)。
 * - 行は `key` に有効値を含める — 既定へ戻したときに入力欄も既定の表示へ戻る
 *   (state を effect で同期する代わりに、行を組み直す)。
 * - **分類ごとに畳む** (2026-12-12 · 利用者の依頼「UI や UX がスッキリするように」)。全部を開いて並べると
 *   スマホで約 65 画面ぶんあった (実測)。見出しは件数と上書きの件数を名乗り、押すと開く。
 *   検索している間は当たった分類を全部開き、保存されている値が矛盾している欄の分類は閉じさせない
 *   (直す欄が畳まれた中に隠れると、上の断りを読んでも辿り着けない)。行は閉じても描いたままにする
 *   (`hidden`) —— 打ちかけの値を、閉じただけで失わない。
 */
import { useMemo, useState } from 'react';
import {
  PARAMETERS,
  PARAMETER_KIND_LABEL,
  fromDisplayValue,
  overriddenCount,
  parameterFeatures,
  parameterIssue,
  toDisplayValue,
  type ParameterDef,
  type ParameterId,
  type ParameterValues,
} from '../../shared/parameters';
import {
  parameterConsistencyIds,
  parameterConsistencyIssueFor,
  parameterConsistencyIssues,
} from '../../shared/parameterConsistency';
import { ParameterBusyError, PARAMETER_BUSY_MESSAGE, useParameters } from '../data/parameterOverrides';
import { readNumber } from '../data/inputGuards';
import { fireReported } from '../data/deviceStoreFailure';

const inputStyle = {
  background: 'var(--bg)',
  border: '1px solid var(--control-border)',
  borderRadius: 10,
  color: 'var(--text)',
  padding: '5px 8px',
  fontSize: 13,
  width: 120,
} as const;

const buttonStyle = {
  background: 'transparent',
  border: '1px solid var(--border)',
  borderRadius: 6,
  color: 'var(--text)',
  padding: '5px 10px',
  fontSize: 12,
  cursor: 'pointer',
} as const;

/** 検索語が id / 名前 / 機能 / 出典のどれかに当たるか (空なら全件)。 */
export function matchesParameterQuery(def: ParameterDef, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === '') return true;
  return [def.id, def.label, def.feature, def.source ?? '', def.note ?? ''].some((s) =>
    s.toLowerCase().includes(q),
  );
}

function ParameterRow({
  def,
  value,
  values,
  overridden,
  onSave,
  onReset,
}: {
  def: ParameterDef;
  value: number;
  /** 全欄の有効値 — 隣の欄との関係 (順序・相違) を見るのに要る。 */
  values: ParameterValues;
  overridden: boolean;
  onSave: (internal: number) => Promise<void>;
  onReset: () => Promise<void>;
}) {
  const [text, setText] = useState(String(toDisplayValue(def, value)));
  const [busy, setBusy] = useState(false);
  /** 別の画面の保存と重なり続けて書かなかった、の断り (パス 500)。次に押すまで出す。 */
  const [writeNote, setWriteNote] = useState<string | null>(null);
  const shown = readNumber(text);
  const candidate = shown === null ? Number.NaN : fromDisplayValue(def, shown);
  const rangeIssue = parameterIssue(def, candidate);
  // 範囲を通っても、隣の欄と矛盾する値は保存させない (1 欄ずつの検査では見えない)。
  const orderIssue =
    rangeIssue === null ? parameterConsistencyIssueFor(def.id as ParameterId, candidate, values) : null;
  const issue = rangeIssue ?? orderIssue;
  const unchanged = issue === null && candidate === value;
  const defaultShown = `${toDisplayValue(def, def.defaultValue)}${def.unit}`;

  /**
   * 押している間は押せなくする。**失敗はここで受け止めない** —— 受け止めるのは押した所の
   * `fireReported` (パス 493o)。
   *
   * パス 493k はここで何でも落としていたが、それは報せていない失敗まで黙らせる形だった:
   * 保存の前に保管層を直に読む `mutate` の読みは報せの経路を通っておらず、読めなかった保存は
   * **画面に 1 文も出ずに**消えた (上書きの印が付かないだけで、利用者には押せていないのと
   * 見分けが付かない)。今は読みも報せ、落とすのは `fireReported` が「報せた失敗」だけにする。
   */
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setWriteNote(null);
    try {
      await fn();
    } catch (e) {
      // 重なり続けて書かなかった (パス 500) —— 端末の保存の失敗ではないので、ここで言う
      // (報せの経路へ流すと「この端末に保存できませんでした」と再読込を勧めてしまう)。
      if (e instanceof ParameterBusyError) {
        // 文はアプリ自身の定数 (例外の文面を画面へ流さない —— 例外の型だけを見る)。
        setWriteNote(PARAMETER_BUSY_MESSAGE);
        return;
      }
      throw e;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-parameter={def.id}
      data-overridden={overridden ? 'true' : 'false'}
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) auto',
        gap: 8,
        alignItems: 'center',
        padding: '8px 0',
        borderBottom: '1px solid var(--border)',
      }}
    >
      <div>
        <div style={{ fontSize: 13, color: 'var(--text)' }}>
          {def.label}{' '}
          <span
            style={{
              fontSize: 10,
              padding: '1px 6px',
              borderRadius: 999,
              border: '1px solid var(--border)',
              color: 'var(--text-mute)',
              marginLeft: 4,
            }}
          >
            {PARAMETER_KIND_LABEL[def.kind]}
          </span>
          {overridden && (
            <span style={{ fontSize: 10, color: 'var(--warning)', marginLeft: 6 }}>上書き中</span>
          )}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.6 }}>
          既定 {defaultShown}
          {def.source ? ` · 出典: ${def.source}` : ''}
          {def.note ? ` · ${def.note}` : ''}
        </div>
        {issue !== null && (
          <div role="alert" style={{ fontSize: 11, color: 'var(--danger)' }}>
            {issue}
          </div>
        )}
        {writeNote !== null && (
          <div role="alert" data-parameter-busy={def.id} style={{ fontSize: 11, color: 'var(--danger)' }}>
            {writeNote}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          aria-label={def.label}
          aria-invalid={issue !== null}
          inputMode="decimal"
          value={text}
          onChange={(e) => setText(e.target.value)}
          style={inputStyle}
        />
        <span style={{ fontSize: 12, color: 'var(--text-mute)', minWidth: 24 }}>{def.unit}</span>
        <button
          type="button"
          aria-label={`${def.label} を保存`}
          disabled={busy || unchanged || issue !== null}
          onClick={() => fireReported(run(() => onSave(candidate)))}
          style={buttonStyle}
        >
          保存
        </button>
        <button
          type="button"
          aria-label={`${def.label} を既定に戻す`}
          disabled={busy || !overridden}
          onClick={() => fireReported(run(onReset))}
          style={buttonStyle}
        >
          既定に戻す
        </button>
      </div>
    </div>
  );
}

export function ParametersPanel() {
  const params = useParameters();
  const [query, setQuery] = useState('');
  /** 「すべて既定に戻す」が重なり続けて書かなかった、の断り (パス 500)。 */
  const [resetNote, setResetNote] = useState<string | null>(null);
  const overridden = overriddenCount(params.overrides);
  const visible = useMemo(() => PARAMETERS.filter((p) => matchesParameterQuery(p, query)), [query]);
  // 古い版で置いた上書き・復元したバックアップは保存の関門を通っていないので、
  // 現在の有効値に対しても同じ検査を出す (検索で絞っても消さない — 直す欄が
  // 画面外に在るときこそ要る)。
  const pairIssues = useMemo(() => parameterConsistencyIssues(params.values), [params.values]);
  const features = parameterFeatures().filter((f) => visible.some((p) => p.feature === f));
  const searching = query.trim() !== '';
  /** 利用者が開いた分類。 */
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  // 保存されている値が矛盾している欄の分類 —— 閉じさせない。
  const brokenFeatures = useMemo(() => {
    const ids = parameterConsistencyIds(params.values);
    return new Set<string>(PARAMETERS.filter((p) => ids.has(p.id as ParameterId)).map((p) => p.feature));
  }, [params.values]);
  const toggle = (feature: string) =>
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(feature)) next.add(feature);
      return next;
    });

  async function resetAll() {
    // 上書きを全部捨てる — 元に戻す手段が無いので確認を挟む。
    if (!window.confirm(`上書きした ${overridden} 件をすべて既定に戻します。よろしいですか？`)) return;
    setResetNote(null);
    try {
      await params.resetAll();
    } catch (e) {
      // 重なり続けて書かなかった (パス 500) —— 行と同じく、押した所のそばで言う。
      if (e instanceof ParameterBusyError) {
        setResetNote(PARAMETER_BUSY_MESSAGE);
        return;
      }
      throw e;
    }
  }

  return (
    <div data-parameters="">
      <p style={{ color: 'var(--text-mute)', fontSize: 12, lineHeight: 1.7, margin: '0 0 10px' }}>
        各機能が計算に使う法定値・参考値・しきい値・前提です。法改正や医師の指示、自分の実測に
        合わせて上書きできます。<strong>範囲は桁誤りを止める幅で、値が正しいかは見ません</strong>
        — 出典を確かめてから変えてください。ただし<strong>互いに矛盾する組み合わせは保存しません</strong>
        (下限と上限が入れ替わると届かない段ができ、0 点と 100 点の水準が同じだと
        点数が決まらず既定で採点されます)。通信や保存の
        安全上限はここには出しません。
      </p>
      {pairIssues.length > 0 && (
        <div
          role="alert"
          data-parameter-order-issues={pairIssues.length}
          style={{
            border: '1px solid var(--danger)',
            borderRadius: 6,
            padding: '8px 10px',
            marginBottom: 10,
            fontSize: 12,
            lineHeight: 1.7,
            color: 'var(--danger)',
          }}
        >
          <strong>⛔ 保存されている値が矛盾しています</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {pairIssues.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <input
          aria-label="パラメータを検索"
          placeholder="名前・機能・出典で絞り込む"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ ...inputStyle, width: 240 }}
        />
        <span style={{ fontSize: 12, color: 'var(--text-mute)' }} data-overridden-count={overridden}>
          {params.loading ? '読み込み中…' : `上書き ${overridden} / ${PARAMETERS.length} 件`}
        </span>
        <button
          type="button"
          disabled={params.loading || overridden === 0}
          onClick={() => fireReported(resetAll())}
          style={buttonStyle}
        >
          すべて既定に戻す
        </button>
      </div>
      {resetNote !== null && (
        <div role="alert" data-parameter-busy="all" style={{ fontSize: 12, color: 'var(--danger)', marginBottom: 8 }}>
          {resetNote}
        </div>
      )}
      {features.length === 0 && (
        <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>該当するパラメータはありません</div>
      )}
      {features.map((feature, i) => {
        const rows = visible.filter((p) => p.feature === feature);
        const changed = rows.filter((p) => params.overrides[p.id as ParameterId] !== undefined).length;
        const forced = searching || brokenFeatures.has(feature);
        const open = forced || opened.has(feature);
        const bodyId = `parameter-group-${i}`;
        return (
          <div key={feature} data-parameter-group={feature} data-open={open ? 'true' : 'false'} style={{ borderBottom: '1px solid var(--border)' }}>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              disabled={forced}
              onClick={() => toggle(feature)}
              style={{
                display: 'flex',
                width: '100%',
                gap: 8,
                alignItems: 'center',
                background: 'transparent',
                border: 'none',
                color: 'var(--text)',
                padding: '10px 2px',
                fontSize: 13,
                fontWeight: 700,
                textAlign: 'left',
                cursor: forced ? 'default' : 'pointer',
              }}
            >
              <span aria-hidden="true" style={{ width: 12, color: 'var(--text-mute)' }}>
                {open ? '▾' : '▸'}
              </span>
              <span style={{ flex: 1 }}>{feature}</span>
              <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-mute)' }}>{rows.length} 件</span>
              {changed > 0 && (
                <span data-parameter-group-changed={changed} style={{ fontSize: 11, fontWeight: 400, color: 'var(--warning)' }}>
                  上書き {changed}
                </span>
              )}
            </button>
            <div id={bodyId} hidden={!open} style={{ paddingBottom: 8 }}>
              {rows.map((def) => {
                const id = def.id as ParameterId;
                const value = params.values[id];
                return (
                  <ParameterRow
                    key={`${id}:${value}`}
                    def={def}
                    value={value}
                    values={params.values}
                    overridden={params.overrides[id] !== undefined}
                    onSave={(v) => params.set(id, v)}
                    onReset={() => params.reset(id)}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
