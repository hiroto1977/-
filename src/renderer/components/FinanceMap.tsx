/**
 * **決算書・税金・社会保険料と財務指標のつながり** を 1 枚で見る図 (2026-12-17)。
 *
 * 損益計算書・貸借対照表・お金の出入りを決算書の並びのまま木にし、税金と社会保険料の項目に印を付け、
 * 財務指標 (レーダーの 15 軸と投下資本利益率) を並べる。線で結ぶ代わりに**押して結ぶ** —— スマホの幅では
 * 線を引いた図は読めないので、項目を押すとその項目が動いたときに動く指標に印が付き、指標を押すと計算に入る
 * 項目に印が付く。何がどれにつながるかは台帳 (`data/financeMap.ts`) が決め、ここは描くだけ。
 */
import { useState } from 'react';
import {
  FINANCE_MAP,
  FINANCE_MAP_INDICATORS,
  FINANCE_MAP_INDICATOR_KEYS,
  FINANCE_MAP_MARK_LABEL,
  ROIC_LABEL,
  ROIC_UNIT,
  financeMapAmounts,
  financeMapNodes,
  indicatorsTouchedBy,
  nodesOfIndicator,
  type FinanceMapIndicatorKey,
  type FinanceMapNode,
} from '../data/financeMap';
import type { FinancialInputs, FinancialRatios, RadarAxis } from '../data/financialRatios';
import type { CategoryScore } from '../data/financialDiagnosis';
import { lookup } from '../../shared/lookup';

const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });

type Selection = { readonly kind: 'node'; readonly id: string } | { readonly kind: 'indicator'; readonly id: FinanceMapIndicatorKey } | null;

/** 分類に入らない指標 (投下資本利益率) の見出し。 */
const OTHER_GROUP = 'そのほか';

export function FinanceMap({
  fin,
  ratios,
  axes,
  categories,
}: {
  /** この画面の概算の決算書 (指標の計算に入れた入力)。 */
  fin: FinancialInputs;
  ratios: FinancialRatios;
  /** レーダーの軸 (名前・単位・値)。 */
  axes: readonly RadarAxis[];
  /** 指標の分類 (安全性・収益性・効率性) —— 診断と同じ物。 */
  categories: readonly CategoryScore[];
}) {
  const [sel, setSel] = useState<Selection>(null);
  const amounts = financeMapAmounts(fin);
  const nodeLabel = (id: string): string => financeMapNodes().find((n) => n.id === id)?.label ?? id;
  const indicatorLabel = (key: FinanceMapIndicatorKey): string => (key === 'roic' ? ROIC_LABEL : (axes.find((a) => a.key === key)?.label ?? key));
  const indicatorValue = (key: FinanceMapIndicatorKey): string => {
    const raw = key === 'roic' ? ratios.roicPct : (axes.find((a) => a.key === key)?.raw ?? null);
    const unit = key === 'roic' ? ROIC_UNIT : (axes.find((a) => a.key === key)?.unit ?? '');
    return raw === null ? '—' : `${raw.toLocaleString('ja-JP')}${unit}`;
  };

  const touched = sel?.kind === 'node' ? indicatorsTouchedBy(sel.id) : null;
  const usedNodes = sel?.kind === 'indicator' ? nodesOfIndicator(sel.id) : [];
  const toggle = (next: NonNullable<Selection>): void => setSel(sel !== null && sel.kind === next.kind && sel.id === next.id ? null : next);

  const groups = [
    ...categories.map((c) => ({ title: c.category, keys: FINANCE_MAP_INDICATOR_KEYS.filter((k) => c.axisKeys.includes(k)) })),
    { title: OTHER_GROUP, keys: FINANCE_MAP_INDICATOR_KEYS.filter((k) => !categories.some((c) => c.axisKeys.includes(k))) },
  ].filter((g) => g.keys.length > 0);

  const names = (keys: readonly FinanceMapIndicatorKey[]): string => keys.map(indicatorLabel).join('・');

  const renderNode = (n: FinanceMapNode) => {
    const selected = sel?.kind === 'node' && sel.id === n.id;
    const hit = usedNodes.includes(n.id);
    const amount = lookup(amounts, n.id);
    const t = selected ? touched : null;
    return (
      <li key={n.id}>
        <button
          type="button"
          className="fin-map-node"
          data-finance-map-node={n.id}
          data-hit={hit ? 'yes' : undefined}
          aria-pressed={selected}
          onClick={() => toggle({ kind: 'node', id: n.id })}
        >
          {n.op !== undefined && (
            <span className="fin-map-op" aria-hidden="true">
              {n.op}
            </span>
          )}
          <span className="fin-map-label">
            {hit && <span className="fin-map-hit">● </span>}
            {n.label}
          </span>
          {n.mark !== undefined && (
            <span className="fin-map-mark" data-mark={n.mark} title={FINANCE_MAP_MARK_LABEL[n.mark].long}>
              {FINANCE_MAP_MARK_LABEL[n.mark].short}
            </span>
          )}
          {amount !== undefined && <span className="fin-map-amount">{yen.format(amount)}</span>}
        </button>
        {t !== null && t !== undefined && (
          <div className="fin-map-detail" role="status" data-finance-map-detail={n.id}>
            {n.note !== undefined && <p>{n.note}</p>}
            {t.direct.length > 0 && <p>そのまま計算に入る指標 (●): {names(t.direct)}</p>}
            {t.through.length > 0 && <p>この項目が動くと、流れの先で動く指標 (○): {names(t.through)}</p>}
            {t.direct.length === 0 && t.through.length === 0 && <p>この項目から動く指標は、この図にはありません。</p>}
          </div>
        )}
        {n.children !== undefined && <ul>{n.children.map(renderNode)}</ul>}
      </li>
    );
  };

  const selectedIndicator = sel?.kind === 'indicator' ? FINANCE_MAP_INDICATORS.find((i) => i.key === sel.id) : undefined;

  return (
    <div className="fin-map" data-finance-map>
      <div className="fin-map-title">🧭 決算書・税金・社会保険料と財務指標のつながり（{FINANCE_MAP_INDICATOR_KEYS.length} 指標）</div>
      <p className="fin-map-hint">
        項目を押すと、その項目が動いたときに動く指標に印が付きます。指標を押すと、計算に入る項目に印が付きます。
        <span className="fin-map-mark" data-mark="tax">
          {FINANCE_MAP_MARK_LABEL.tax.short}
        </span>{' '}
        は{FINANCE_MAP_MARK_LABEL.tax.long}、
        <span className="fin-map-mark" data-mark="social">
          {FINANCE_MAP_MARK_LABEL.social.short}
        </span>{' '}
        は{FINANCE_MAP_MARK_LABEL.social.long}の項目です。
      </p>
      <div className="fin-map-grid">
        {FINANCE_MAP.map((branch) => (
          <section key={branch.id} className="fin-map-branch" data-finance-map-branch={branch.id} aria-label={branch.title}>
            <div className="fin-map-branch-title">{branch.title}</div>
            <ul className="fin-map-tree">{branch.nodes.map(renderNode)}</ul>
          </section>
        ))}
        <section className="fin-map-branch" data-finance-map-branch="indicators" aria-label="財務指標">
          <div className="fin-map-branch-title">財務指標</div>
          {groups.map((g) => (
            <div key={g.title} className="fin-map-group" data-finance-map-group={g.title}>
              <div className="fin-map-group-title">{g.title}</div>
              <div className="fin-map-chips">
                {g.keys.map((key) => {
                  const selected = sel?.kind === 'indicator' && sel.id === key;
                  const hit = touched === null ? undefined : touched.direct.includes(key) ? 'direct' : touched.through.includes(key) ? 'through' : undefined;
                  return (
                    <button
                      key={key}
                      type="button"
                      className="fin-map-chip"
                      data-finance-map-indicator={key}
                      data-hit={hit}
                      aria-pressed={selected}
                      onClick={() => toggle({ kind: 'indicator', id: key })}
                    >
                      <span className="fin-map-label">
                        {hit !== undefined && <span className="fin-map-hit">{hit === 'direct' ? '● ' : '○ '}</span>}
                        {indicatorLabel(key)}
                      </span>
                      <span className="fin-map-amount">{indicatorValue(key)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {selectedIndicator !== undefined && (
            <div className="fin-map-detail" role="status" data-finance-map-formula={selectedIndicator.key}>
              <p>
                {indicatorLabel(selectedIndicator.key)} = {selectedIndicator.formula}
              </p>
              <p>計算に入る項目 (●): {nodesOfIndicator(selectedIndicator.key).map(nodeLabel).join('・')}</p>
            </div>
          )}
        </section>
      </div>
      <p className="fin-map-foot">
        決算書の一般的な並びを図にしたものです。科目の分け方は、自社の会計処理に従ってください。金額はこの画面の概算の決算書と同じ値で、
        分けて持っていない項目 (税金・社会保険料の内訳など) には金額を出していません。
      </p>
    </div>
  );
}
