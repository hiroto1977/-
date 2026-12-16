/**
 * 品の原価と仕入れ (2026-12-16 · 利用者の依頼「どんな事業にも連携出来る汎用性の高いアプリ」の続き)。
 *
 * 品の原価・原価率・粗利の計算と、仕入れの記録を、業種に依らない言葉で出す画面。ものづくり・小売・無人販売など、
 * 食品でない事業のための入口である。
 *
 * **中身は「食品の製造販売・飲食店」の 2 つの面と同じ物** (`FoodPage.tsx` の `RecipeView` / `PurchaseView`) で、
 * 記録も同じ collection (`food-recipes` / `food-purchases`) に在る —— 計算と記録を 2 つ作らない。ここで入れた品は
 * 食品の画面にも出る (同じ記録の、言葉が違う 2 つの見せ方)。食品に固有の欄 (アレルギーの原材料) はここでは出さない。
 */
import { useState } from 'react';
import { Section } from '../components/StatusBar';
import { takeNavigationIntent } from '../navigate';
import { PRODUCT_COST_VIEWS } from '../data/screenViews';
import { localIsoDate } from '../../shared/localDate';
import { PurchaseView, RecipeView, type CostViewFrame } from './FoodPage';

const COST_FRAME: CostViewFrame = {
  list: (body, count) => (
    <Section title="品の原価 (1 個あたりの原価・原価率)" count={count}>
      {body}
    </Section>
  ),
  form: (body) => <Section title="品の原価を記録する">{body}</Section>,
};
const PURCHASE_FRAME: CostViewFrame = {
  list: (body, count) => (
    <Section title="仕入れの記録 (材料・部品・商品)" count={count}>
      {body}
    </Section>
  ),
  form: (body) => <Section title="仕入れを足す">{body}</Section>,
};

export function ProductCostPage() {
  const [intent] = useState(() => takeNavigationIntent('product-cost'));
  const [view, setView] = useState<string>(() => (PRODUCT_COST_VIEWS.some((v) => v.key === intent?.view) ? intent!.view! : 'cost'));
  const today = localIsoDate();
  return (
    <div>
      <p style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' }}>
        作って売る品・仕入れて売る品の原価と粗利を出し、仕入れを記録する画面です。記録はこの端末の中にだけ残し、送信しません
        (「食品の製造販売・飲食店」の画面の原価・仕入れと同じ記録です)。
      </p>
      <div role="group" aria-label="品の原価と仕入れの面" data-cost-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {PRODUCT_COST_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={view === v.key}
            data-cost-view={v.key}
            className={view === v.key ? 'primary' : undefined}
            onClick={() => setView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>
      <div data-cost-panel="cost" hidden={view !== 'cost'}>
        <RecipeView generic frame={COST_FRAME} />
      </div>
      <div data-cost-panel="purchases" hidden={view !== 'purchases'}>
        <PurchaseView today={today} generic frame={PURCHASE_FRAME} />
      </div>
    </div>
  );
}
