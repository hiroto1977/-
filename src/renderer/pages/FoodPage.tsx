/**
 * 食品の製造販売・飲食店 (2026-12-13 · 利用者の依頼「これらの事業をアプリに入れ、その事業に必要と思われる機能を
 * 作って」—— 弁当・惣菜・パン・菓子の製造販売と、飲食店・喫茶店の経営)。
 *
 * 6 つの面をボタンで切り替える (面の名前は `data/screenViews.ts` の `FOOD_VIEWS`。どの面も描いたまま `hidden`):
 * - レシピ原価 —— 材料の仕入れ値と使う量から、1 個 (1 食) あたりの原価・原価率・粗利
 * - 食材の仕入れ —— 仕入れた日・食材・量・金額の記録と月の合計。レシピの材料へ写せる (2026-12-15)
 * - 食品表示 —— 使っている原材料から、アレルギー表示が義務の物・推奨の物を分ける。栄養成分表示の義務の項目
 *   (どちらも確証済みの事実を引く —— 2026-12-15)
 * - 衛生管理の記録 —— 日ごとの冷蔵庫・冷凍庫の温度と、手洗い・体調の確認 (HACCP に沿った衛生管理の記録)
 * - 許可・届出 —— 営業許可・届出・資格と、その期限
 * - 定款の事業目的 —— 業態ごとの書き方の例 (コピーして使う)
 *
 * 計算と読み取りは `data/foodBusiness.ts` の純関数で、ここは入力と描画だけ。記録は端末の record store に在り、
 * 送信しない。**法令の数値をこの画面で決めない** —— 温度の目安は利用者が自分の店の手引書から入れる。
 */
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Section } from '../components/StatusBar';
import { RowWindowMore } from '../components/RowWindowMore';
import { YearPick } from '../components/YearPick';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { useRowWindow } from '../data/useRowWindow';
import { yearOf } from '../../shared/recordYears';
import { useYearWindow } from '../data/useYearWindow';
import { fireReported } from '../data/deviceStoreFailure';
import { navigateTo, takeNavigationIntent } from '../navigate';
import { FOOD_VIEWS } from '../data/screenViews';
import { VERIFIED_COMPLIANCE } from '../data/complianceKnowledge';
import { displayField, finiteNumberOf } from '../../shared/apiResponse';
import { DASH, jpy } from '../../shared/formatters';
import { localIsoDate } from '../../shared/localDate';
import { printDocument } from '../data/printDocument';
import {
  ALLERGENS_RECOMMENDED,
  ALLERGENS_REQUIRED,
  classifyAllergens,
  storedAllergens,
  FOOD_HYGIENE_COLLECTION,
  FOOD_PURCHASES_COLLECTION,
  latestPurchaseOf,
  MAX_FOOD_UNIT_CHARS,
  parseFoodPurchase,
  purchaseMonthTotals,
  type FoodPurchase,
  FOOD_PERMITS_COLLECTION,
  FOOD_PERMIT_SUGGESTIONS,
  FOOD_PURPOSE_EXAMPLES,
  FOOD_RECIPES_COLLECTION,
  MAX_FOOD_NAME_CHARS,
  MAX_FOOD_NOTE_CHARS,
  MAX_RECIPE_INGREDIENTS,
  PERMIT_SOON_DAYS,
  hasHygieneLogOn,
  HYGIENE_CHECKS,
  HYGIENE_HANDBOOK,
  hygieneFindings,
  hygieneMonthReview,
  hygieneSheet,
  type HygieneCheckKey,
  lastHygieneTargets,
  parseFoodPermit,
  parseFoodRecipe,
  parseHygieneLog,
  permitDaysText,
  permitState,
  recipeCost,
  type FoodPermit,
  type FoodRecipe,
  type HygieneLog,
} from '../data/foodBusiness';

/** 一覧を絞る年を読む日付 (`useYearWindow` へ渡す)。 */
const dateOfRow = (r: { readonly data: { readonly date?: unknown } }): unknown => r.data.date;

const INPUT: CSSProperties = {
  background: 'var(--bg)',
  border: '1px solid var(--control-border)',
  borderRadius: 10,
  color: 'var(--text)',
  padding: '6px 8px',
  fontSize: 13,
  minWidth: 0,
};
const LABEL: CSSProperties = { fontSize: 11, color: 'var(--text-mute)', display: 'flex', flexDirection: 'column', gap: 2 };
const ROW: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  alignItems: 'center',
  padding: '8px 0',
  borderTop: '1px solid var(--border)',
  fontSize: 13,
};
const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
/** 新しい記録の確認欄 (どれも未チェックから始める —— 確かめていないことを確かめたことにしない)。 */
const NO_CHECKS = Object.fromEntries(HYGIENE_CHECKS.map((c) => [c.key, false])) as Record<HygieneCheckKey, boolean>;

/** 食品衛生法の確証済みの事実 (出典つき)。無ければ何も言わない (確かめていない文を足さない)。 */
const SANITATION_FACT = VERIFIED_COMPLIANCE.find((f) => f.value.id === 'legal-food-sanitation') ?? null;
/** 食品表示の確証済みの事実 (出典つき)。無ければ何も言わない。 */
const ALLERGEN_FACT = VERIFIED_COMPLIANCE.find((f) => f.value.id === 'legal-food-allergen-labeling') ?? null;
const NUTRITION_FACT = VERIFIED_COMPLIANCE.find((f) => f.value.id === 'legal-food-nutrition-labeling') ?? null;

function pctText(ratio: number | null): string {
  return ratio === null ? DASH : `${(ratio * 100).toFixed(1)}%`;
}

// ── レシピ原価 ─────────────────────────────────────────────────

const EMPTY_INGREDIENT = { name: '', cost: '', purchased: '', used: '' };

/**
 * 原価と仕入れの面を包む枠 (2026-12-16)。この 2 つの面は「品の原価と仕入れ」の画面 (`ProductCostPage`) も描くので、
 * 節の題名は面の中に書かず、描く画面が渡す —— 題名はその画面のファイルに字面で在る (節の台帳がそこから拾う)。
 */
export interface CostViewFrame {
  /** 一覧の節 (中身と件数を受け取って包む)。 */
  readonly list: (body: ReactNode, count: number) => ReactNode;
  /** 記録する欄の節。 */
  readonly form: (body: ReactNode) => ReactNode;
}

const RECIPE_FRAME: CostViewFrame = {
  list: (body, count) => (
    <Section title="レシピ原価 (1 個あたりの原価・原価率)" count={count}>
      {body}
    </Section>
  ),
  form: (body) => <Section title="品を記録する">{body}</Section>,
};
const PURCHASE_FRAME: CostViewFrame = {
  list: (body, count) => (
    <Section title="食材の仕入れ" count={count}>
      {body}
    </Section>
  ),
  form: (body) => <Section title="仕入れを記録する">{body}</Section>,
};

/** 記録した品の、使っているアレルギーの原材料。欄の無い (この欄を足す前の) 記録は何も言わない —— 「無い」と混ぜない。 */
function RecipeAllergenLine({ row }: { row: Readonly<Record<string, unknown>> }) {
  const a = storedAllergens(row);
  if (a === null) return null;
  return (
    <span data-food-recipe-allergen-line style={{ flexBasis: '100%', fontSize: 12, color: 'var(--text-mute)' }}>
      {a.required.length + a.recommended.length === 0
        ? 'アレルギーの原材料: 印なし'
        : `アレルギー表示 —— 義務: ${a.required.length === 0 ? 'なし' : a.required.join('・')} / 推奨: ${a.recommended.length === 0 ? 'なし' : a.recommended.join('・')}`}
    </span>
  );
}

/**
 * 品の原価の面。`generic` は「品の原価と仕入れ」の画面から描くとき —— 食品に固有の物 (アレルギーの原材料) を出さず、
 * 記録にもその欄を持たせない (欄が無い = 記録していない。「印なし」と混ぜない)。
 */
export function RecipeView({ generic = false, frame = RECIPE_FRAME }: { generic?: boolean; frame?: CostViewFrame }) {
  const col = useCollection<FoodRecipe>(FOOD_RECIPES_COLLECTION);
  const purchases = useCollection<FoodPurchase>(FOOD_PURCHASES_COLLECTION);
  /** 材料ごとの「仕入れから写す」の結果の一言 (写せなかったときの理由)。 */
  const [copyNote, setCopyNote] = useState<Record<number, string>>({});
  const win = useRowWindow(col.records);
  const [form, setForm] = useState({ name: '', price: '', yields: '1' });
  const [ings, setIngs] = useState([{ ...EMPTY_INGREDIENT }]);
  /** 使っているアレルギーの原材料 (印の付いた品目名)。 */
  const [allergens, setAllergens] = useState<readonly string[]>([]);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const submit = useSubmitGuard();
  const toggleAllergen = (n: string) => setAllergens((cur) => (cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n]));

  async function onAdd() {
    let parsed: FoodRecipe;
    try {
      parsed = parseFoodRecipe(generic ? { ...form, ingredients: ings } : { ...form, ingredients: ings, allergens });
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
      setSaved(undefined);
      return;
    }
    setError(undefined);
    await col.add(parsed);
    setSaved(`「${parsed.name}」を記録しました。`);
    setForm({ name: '', price: '', yields: '1' });
    setIngs([{ ...EMPTY_INGREDIENT }]);
    setAllergens([]);
    setCopyNote({});
  }

  const setIng = (i: number, key: keyof typeof EMPTY_INGREDIENT, v: string) =>
    setIngs((rows) => rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)));
  /** その材料の名前で、いちばん新しい仕入れの金額と量を写す (画面に出ている仕入れの一覧から —— 保管層へは書かない)。 */
  const copyFromPurchase = (i: number) => {
    const name = ings[i]?.name ?? '';
    const hit = latestPurchaseOf(name, purchases.records.map((r) => r.data));
    if (hit === null) {
      setCopyNote((n) => ({ ...n, [i]: name.trim() === '' ? '先に材料の名前を書いてください。' : `「${displayField(name.trim(), MAX_FOOD_NAME_CHARS)}」の仕入れの記録がありません (名前は書いたとおりに比べます)。` }));
      return;
    }
    setIngs((rows) => rows.map((r, j) => (j === i ? { ...r, cost: String(hit.cost), purchased: String(hit.qty) } : r)));
    setCopyNote((n) => ({ ...n, [i]: `${hit.date} の仕入れを写しました${hit.unit === undefined ? '' : ` (単位: ${displayField(hit.unit, MAX_FOOD_UNIT_CHARS)})`}。` }));
  };

  return (
    <>
      {frame.list(
        <>
        <p style={NOTE}>
          材料ごとに「仕入れ値」と「その値段で仕入れた量」、1 回作るのに「使う量」を入れます (量の単位は材料ごとにそろえる —— g なら両方 g)。
          1 回で何個{generic ? '' : ' (何食)'} できるかで割って、1 個あたりの原価を出します。光熱費・包材・人件費は入っていません。
          {generic && ' 仕入れた物をそのまま売るときは、材料を 1 つだけ入れ、仕入れた量と使う量を同じ数にします。'}
        </p>
        {win.visible.length === 0 ? (
          <p data-food-recipe-empty style={NOTE}>
            まだ記録がありません。下の欄から品を 1 つ入れると、原価率がここに出ます。
          </p>
        ) : (
          <div data-food-recipes>
            {win.visible.map((r) => {
              const c = recipeCost(r.data);
              const name = typeof r.data.name === 'string' ? displayField(r.data.name, MAX_FOOD_NAME_CHARS) : '(名前が読めません)';
              return (
                <div key={r.id} data-food-recipe-row style={ROW}>
                  <strong style={{ flex: '1 1 140px' }}>{name}</strong>
                  {c === null ? (
                    <span data-food-recipe-unreadable style={{ color: 'var(--warning)' }}>
                      この記録の数字が読めません (× で消して入れ直してください)
                    </span>
                  ) : (
                    <span data-food-recipe-cost>
                      原価 {jpy(Math.round(c.unitCost))} / 原価率 {pctText(c.costRatio)}
                      {c.costRatio === null ? ' (売値が 0 のため算定していません)' : ` / 粗利 ${jpy(Math.round(c.unitProfit))}`}
                      {c.byIngredient.length > 0 && (
                        <span style={{ display: 'block', fontSize: 11, color: 'var(--text-mute)' }}>
                          いちばん大きい材料: {displayField(c.byIngredient[0]!.name, MAX_FOOD_NAME_CHARS)} ({jpy(Math.round(c.byIngredient[0]!.amount))} / 1 回)
                        </span>
                      )}
                    </span>
                  )}
                  {!generic && <RecipeAllergenLine row={r.data} />}
                  <button type="button" className="ghost" aria-label={`「${name}」の記録を消す`} onClick={() => fireReported(col.remove(r.id))}>
                    ×
                  </button>
                </div>
              );
            })}
            <RowWindowMore hidden={win.hidden} total={win.total} showMore={win.showMore} />
          </div>
        )}
        </>,
        col.records.length,
      )}
      {frame.form(
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <label style={LABEL}>
            品名
            <input style={INPUT} aria-label="品名" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label style={LABEL}>
            売値 (円・1 個)
            <input style={INPUT} aria-label="売値" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
          </label>
          <label style={LABEL}>
            1 回でできる数
            <input style={INPUT} aria-label="1 回でできる数" inputMode="decimal" value={form.yields} onChange={(e) => setForm({ ...form, yields: e.target.value })} />
          </label>
        </div>
        {ings.map((ing, i) => (
          <div key={i} data-food-ingredient style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
            <label style={LABEL}>
              材料 {i + 1}
              <input style={INPUT} aria-label={`材料 ${i + 1} の名前`} value={ing.name} onChange={(e) => setIng(i, 'name', e.target.value)} />
            </label>
            <label style={LABEL}>
              仕入れ値 (円)
              <input style={INPUT} aria-label={`材料 ${i + 1} の仕入れ値`} inputMode="decimal" value={ing.cost} onChange={(e) => setIng(i, 'cost', e.target.value)} />
            </label>
            <label style={LABEL}>
              仕入れた量
              <input style={INPUT} aria-label={`材料 ${i + 1} の仕入れた量`} inputMode="decimal" value={ing.purchased} onChange={(e) => setIng(i, 'purchased', e.target.value)} />
            </label>
            <label style={LABEL}>
              使う量 (1 回)
              <input style={INPUT} aria-label={`材料 ${i + 1} の使う量`} inputMode="decimal" value={ing.used} onChange={(e) => setIng(i, 'used', e.target.value)} />
            </label>
            <button type="button" className="ghost" data-food-copy-purchase={i} aria-label={`材料 ${i + 1} に仕入れから写す`} onClick={() => copyFromPurchase(i)}>
              仕入れから写す
            </button>
            {copyNote[i] !== undefined && (
              <span data-food-copy-note={i} style={{ fontSize: 11, color: 'var(--text-mute)', flexBasis: '100%' }}>
                {copyNote[i]}
              </span>
            )}
          </div>
        ))}
        {!generic && (
        <details data-food-recipe-allergens style={{ margin: '4px 0 8px', fontSize: 13 }}>
          <summary style={{ minHeight: 24 }}>使っているアレルギーの原材料 ({allergens.length} 個に印)</summary>
          <p style={NOTE}>印を付けた物は、記録した品の行と「食品表示」の面で、表示が義務か推奨かに分けて出ます。</p>
          <div style={{ fontWeight: 600, margin: '4px 0' }}>表示が義務</div>
          <div>
            {ALLERGENS_REQUIRED.map((n) => <AllergenBox key={n} scope="recipe" name={n} picked={allergens.includes(n)} onToggle={toggleAllergen} />)}
          </div>
          <div style={{ fontWeight: 600, margin: '8px 0 4px' }}>表示が推奨</div>
          <div>
            {ALLERGENS_RECOMMENDED.map((n) => <AllergenBox key={n} scope="recipe" name={n} picked={allergens.includes(n)} onToggle={toggleAllergen} />)}
          </div>
        </details>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="soft"
            data-food-add-ingredient
            disabled={ings.length >= MAX_RECIPE_INGREDIENTS}
            onClick={() => setIngs((rows) => [...rows, { ...EMPTY_INGREDIENT }])}
          >
            ＋ 材料を足す
          </button>
          <button type="button" className="primary" data-food-add-recipe disabled={submit.busy} onClick={() => fireReported(submit.run(onAdd))}>
            記録する
          </button>
        </div>
        {error !== undefined && (
          <p role="alert" data-food-recipe-error style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>
            {error}
          </p>
        )}
        {saved !== undefined && (
          <p role="status" data-food-recipe-saved style={{ color: 'var(--success)', fontSize: 12, marginTop: 8 }}>
            {saved}
          </p>
        )}
        </>,
      )}
    </>
  );
}

// ── 食材の仕入れ ───────────────────────────────────────────────

/** 仕入れの面。`generic` は「品の原価と仕入れ」の画面から描くとき (食材と言わず、材料・商品と言う)。 */
export function PurchaseView({ today, generic = false, frame = PURCHASE_FRAME }: { today: string; generic?: boolean; frame?: CostViewFrame }) {
  const col = useCollection<FoodPurchase>(FOOD_PURCHASES_COLLECTION);
  const win = useYearWindow(col.records, dateOfRow);
  const empty = { date: today, item: '', qty: '', unit: '', cost: '', supplier: '', note: '' };
  const [form, setForm] = useState(empty);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const submit = useSubmitGuard();
  const totals = purchaseMonthTotals(col.records.map((r) => r.data));

  async function onAdd() {
    let parsed: FoodPurchase;
    try {
      parsed = parseFoodPurchase(form, generic ? '品の名前' : '食材の名前');
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
      setSaved(undefined);
      return;
    }
    setError(undefined);
    await col.add(parsed);
    setSaved(`「${parsed.item}」の仕入れを記録しました。`);
    setForm({ ...empty, date: form.date, supplier: form.supplier });
  }

  return (
    <>
      {frame.list(
        <>
        {generic ? (
          <p style={NOTE}>
            仕入れた日・品 (材料・部品・商品)・量・金額を記録します。品の名前を「品の原価」の材料と同じ綴りにしておくと、材料の欄で
            「仕入れから写す」を押したときに、いちばん新しい仕入れの金額と量が入ります (単位は換算しません —— 使う量と同じ単位で)。
          </p>
        ) : (
        <p style={NOTE}>
          仕入れた日・食材・量・金額を記録します。食材の名前をレシピの材料と同じ綴りにしておくと、レシピ原価の材料の欄で
          「仕入れから写す」を押したときに、いちばん新しい仕入れの金額と量が入ります (単位は換算しません —— レシピの使う量と同じ単位で)。
        </p>
        )}
        {totals.months.length > 0 && (
          <div data-food-purchase-months style={{ fontSize: 13, margin: '0 0 8px' }}>
            {(win.picker.year === null ? totals.months.slice(0, 3) : totals.months.filter((m) => yearOf(m.month) === win.picker.year)).map((m) => (
              <div key={m.month} data-food-purchase-month={m.month}>
                {m.month} の仕入れ: {jpy(Math.round(m.total))} ({m.count} 件)
              </div>
            ))}
          </div>
        )}
        {totals.unreadable > 0 && (
          <p data-food-purchase-unreadable style={{ ...NOTE, color: 'var(--warning)' }}>
            日付か金額が読めない記録が {totals.unreadable} 件あり、月の合計に入れていません (× で消して入れ直してください)。
          </p>
        )}
        {col.records.length > 0 && <YearPick label="仕入れ" {...win.picker} />}
        {col.records.length === 0 ? (
          <p data-food-purchase-empty style={NOTE}>まだ記録がありません。</p>
        ) : (
          <div data-food-purchases>
            {win.visible.map((r) => {
              const item = typeof r.data.item === 'string' ? displayField(r.data.item, MAX_FOOD_NAME_CHARS) : '(名前が読めません)';
              const cost = finiteNumberOf(r.data.cost);
              const qty = finiteNumberOf(r.data.qty);
              const unit = typeof r.data.unit === 'string' ? displayField(r.data.unit, MAX_FOOD_UNIT_CHARS) : '';
              return (
                <div key={r.id} data-food-purchase-row style={ROW}>
                  <span>{typeof r.data.date === 'string' ? displayField(r.data.date, 10) : DASH}</span>
                  <strong style={{ flex: '1 1 120px' }}>{item}</strong>
                  <span>{qty === null ? DASH : `${qty.toLocaleString('ja-JP')}${unit}`}</span>
                  <span>{cost === null ? DASH : jpy(Math.round(cost))}</span>
                  {typeof r.data.supplier === 'string' && <span style={{ color: 'var(--text-mute)' }}>{displayField(r.data.supplier, MAX_FOOD_NAME_CHARS)}</span>}
                  <button type="button" className="ghost" aria-label={`${item} の仕入れの記録を消す`} onClick={() => fireReported(col.remove(r.id))}>
                    ×
                  </button>
                </div>
              );
            })}
            <RowWindowMore hidden={win.hidden} total={win.total} showMore={win.showMore} />
          </div>
        )}
        </>,
        col.records.length,
      )}
      {frame.form(
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <label style={LABEL}>
            仕入れた日
            <input style={INPUT} type="date" aria-label="仕入れた日" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </label>
          <label style={LABEL}>
            {generic ? '品 (材料・商品)' : '食材'}
            <input style={INPUT} aria-label={generic ? '仕入れた品' : '仕入れた食材'} value={form.item} onChange={(e) => setForm({ ...form, item: e.target.value })} />
          </label>
          <label style={LABEL}>
            量
            <input style={INPUT} aria-label="仕入れた量" inputMode="decimal" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
          </label>
          <label style={LABEL}>
            単位 (任意)
            <input style={INPUT} aria-label="量の単位" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
          </label>
          <label style={LABEL}>
            金額 (円)
            <input style={INPUT} aria-label="仕入れの金額" inputMode="decimal" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
          </label>
          <label style={LABEL}>
            仕入れ先 (任意)
            <input style={INPUT} aria-label="仕入れ先" value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} />
          </label>
        </div>
        <button type="button" className="primary" data-food-add-purchase disabled={submit.busy} onClick={() => fireReported(submit.run(onAdd))}>
          記録する
        </button>
        {error !== undefined && (
          <p role="alert" data-food-purchase-error style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>
            {error}
          </p>
        )}
        {saved !== undefined && (
          <p role="status" data-food-purchase-saved style={{ color: 'var(--success)', fontSize: 12, marginTop: 8 }}>
            {saved}
          </p>
        )}
        </>,
      )}
    </>
  );
}

// ── 衛生管理の記録 ─────────────────────────────────────────────

function HygieneView({ today, onOpenSheet }: { today: string; onOpenSheet: (month: string) => void }) {
  const col = useCollection<HygieneLog>(FOOD_HYGIENE_COLLECTION);
  const sorted = useMemo(
    () => [...col.records].sort((a, b) => String(b.data.date).localeCompare(String(a.data.date))),
    [col.records],
  );
  const win = useYearWindow(sorted, dateOfRow);
  const targets = useMemo(() => lastHygieneTargets(col.records.map((r) => r.data)), [col.records]);
  const [form, setForm] = useState({ date: today, fridgeC: '', freezerC: '', fridgeMaxC: '', freezerMaxC: '', note: '' });
  const [checks, setChecks] = useState<Record<HygieneCheckKey, boolean>>(NO_CHECKS);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const submit = useSubmitGuard();
  const recordedToday = hasHygieneLogOn(today, col.records.map((r) => r.data));
  const review = useMemo(() => hygieneMonthReview(col.records.map((r) => r.data)), [col.records]);

  // 目安の欄が空なら、前回入れた目安を下書きに使う (入れ直さずに済むように —— 値を作らず、前回の値を写すだけ)。
  const fridgeMax = form.fridgeMaxC !== '' ? form.fridgeMaxC : targets.fridgeMaxC === undefined ? '' : String(targets.fridgeMaxC);
  const freezerMax = form.freezerMaxC !== '' ? form.freezerMaxC : targets.freezerMaxC === undefined ? '' : String(targets.freezerMaxC);

  async function onAdd() {
    let parsed: HygieneLog;
    try {
      parsed = parseHygieneLog({ ...form, fridgeMaxC: fridgeMax, freezerMaxC: freezerMax, ...checks });
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
      setSaved(undefined);
      return;
    }
    setError(undefined);
    await col.add(parsed);
    setSaved(`${parsed.date} の記録を残しました。`);
    setForm({ date: today, fridgeC: '', freezerC: '', fridgeMaxC: '', freezerMaxC: '', note: '' });
    setChecks(NO_CHECKS);
  }

  return (
    <>
      <Section title="衛生管理の記録 (日ごと)" count={col.records.length}>
        {SANITATION_FACT !== null && (
          <p data-food-sanitation-fact style={NOTE}>
            {SANITATION_FACT.value.statement} ({SANITATION_FACT.value.authority})
          </p>
        )}
        <p style={NOTE}>
          温度の目安は、自分の店の衛生管理の手引書 (業界団体の手引書など) に書かれた値を入れてください。このアプリは目安の値を決めません。
          目安を入れた日は、超えた温度に ⚠ を付けます。
        </p>
        <p data-food-hygiene-today style={{ ...NOTE, color: recordedToday ? 'var(--success)' : 'var(--warning)' }}>
          {recordedToday ? `今日 (${today}) の記録はあります。` : `今日 (${today}) の記録はまだです。`}
        </p>
        {col.records.length > 0 && <YearPick label="衛生管理の記録" {...win.picker} />}
        {col.records.length === 0 ? (
          <p data-food-hygiene-empty style={NOTE}>まだ記録がありません。</p>
        ) : (
          <div data-food-hygiene-logs>
            {win.visible.map((r) => {
              const f = hygieneFindings(r.data);
              const temp = (v: unknown, over: boolean, label: string) =>
                typeof v === 'number' && Number.isFinite(v) ? (
                  <span style={{ color: over ? 'var(--danger)' : undefined }}>
                    {label} {v}℃{over ? ' ⚠ 目安を超えています' : ''}
                  </span>
                ) : (
                  <span style={{ color: 'var(--text-mute)' }}>{label} 未記録</span>
                );
              const date = typeof r.data.date === 'string' ? displayField(r.data.date, 10) : '(日付が読めません)';
              return (
                <div key={r.id} data-food-hygiene-row style={ROW}>
                  <strong>{date}</strong>
                  {temp(r.data.fridgeC, f.fridgeOver, '冷蔵')}
                  {temp(r.data.freezerC, f.freezerOver, '冷凍')}
                  {f.missedChecks.length > 0 ? (
                    <span style={{ color: 'var(--warning)' }}>未確認: {f.missedChecks.join('・')}</span>
                  ) : (
                    <span style={{ color: 'var(--success)' }}>確かめた項目に漏れなし</span>
                  )}
                  {typeof r.data.note === 'string' && <span style={{ color: 'var(--text-mute)' }}>{displayField(r.data.note, MAX_FOOD_NOTE_CHARS)}</span>}
                  <button type="button" className="ghost" aria-label={`${date} の記録を消す`} onClick={() => fireReported(col.remove(r.id))}>
                    ×
                  </button>
                </div>
              );
            })}
            <RowWindowMore hidden={win.hidden} total={win.total} showMore={win.showMore} />
          </div>
        )}
      </Section>
      <Section title="今日の記録を残す">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <label style={LABEL}>
            日付
            <input style={INPUT} type="date" aria-label="記録した日" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </label>
          <label style={LABEL}>
            冷蔵庫 (℃)
            <input style={INPUT} aria-label="冷蔵庫の温度" inputMode="decimal" value={form.fridgeC} onChange={(e) => setForm({ ...form, fridgeC: e.target.value })} />
          </label>
          <label style={LABEL}>
            冷凍庫 (℃)
            <input style={INPUT} aria-label="冷凍庫の温度" inputMode="decimal" value={form.freezerC} onChange={(e) => setForm({ ...form, freezerC: e.target.value })} />
          </label>
          <label style={LABEL}>
            冷蔵庫の目安 (℃以下)
            <input style={INPUT} aria-label="冷蔵庫の目安" inputMode="decimal" value={fridgeMax} onChange={(e) => setForm({ ...form, fridgeMaxC: e.target.value })} />
          </label>
          <label style={LABEL}>
            冷凍庫の目安 (℃以下)
            <input style={INPUT} aria-label="冷凍庫の目安" inputMode="decimal" value={freezerMax} onChange={(e) => setForm({ ...form, freezerMaxC: e.target.value })} />
          </label>
        </div>
        <div data-food-hygiene-checks style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8, fontSize: 13 }}>
          {HYGIENE_CHECKS.map((c) => (
            <label key={c.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 24 }}>
              <input
                type="checkbox"
                data-food-hygiene-check={c.key}
                checked={checks[c.key]}
                onChange={(e) => setChecks({ ...checks, [c.key]: e.target.checked })}
              />
              {c.box}
            </label>
          ))}
        </div>
        <label style={{ ...LABEL, marginBottom: 8 }}>
          気づいたこと (任意)
          <input style={INPUT} aria-label="気づいたこと" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </label>
        <button type="button" className="primary" data-food-add-hygiene disabled={submit.busy} onClick={() => fireReported(submit.run(onAdd))}>
          記録する
        </button>
        {error !== undefined && (
          <p role="alert" data-food-hygiene-error style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>
            {error}
          </p>
        )}
        {saved !== undefined && (
          <p role="status" data-food-hygiene-saved style={{ color: 'var(--success)', fontSize: 12, marginTop: 8 }}>
            {saved}
          </p>
        )}
      </Section>
      <Section title="毎月の振り返り">
        <p style={NOTE}>
          月ごとに記録を見返して、同じ問題が続いていないか確かめてください。確かめる項目は、厚生労働省が公開している小規模な飲食店向けの手引書
          (日本食品衛生協会・令和6年1月改訂) の一般的衛生管理に合わせています。{' '}
          <button type="button" className="ghost" data-food-hygiene-handbook onClick={() => void window.serviceHub.openExternal(HYGIENE_HANDBOOK.url)}>
            手引書を開く
          </button>
        </p>
        {review.unreadable > 0 && (
          <p role="alert" data-food-hygiene-unreadable style={{ ...NOTE, color: 'var(--warning)' }}>
            日付が読めない記録が {review.unreadable} 件あり、振り返りに入っていません。上の一覧の × で消せます。
          </p>
        )}
        {review.months.length === 0 ? (
          <p data-food-hygiene-review-empty style={NOTE}>まだ記録がありません。</p>
        ) : (
          <div data-food-hygiene-review>
            {review.months.map((m) => (
              <div key={m.month} data-food-hygiene-month={m.month} style={ROW}>
                <strong>{m.month}</strong>
                <span>記録 {m.days} 日</span>
                <span style={{ color: m.tempOverDays > 0 ? 'var(--danger)' : undefined }}>温度が目安を超えた日 {m.tempOverDays} 日</span>
                {m.missed.length === 0 ? (
                  <span style={{ color: 'var(--success)' }}>確かめなかった項目なし</span>
                ) : (
                  <span style={{ color: 'var(--warning)' }}>
                    確かめなかった日: {m.missed.map((x) => `${x.label} ${x.days} 日`).join('・')}
                  </span>
                )}
                <button type="button" className="ghost" data-food-hygiene-open-sheet={m.month} onClick={() => onOpenSheet(m.month)}>
                  記録用紙を開く
                </button>
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}

// ── 許可・届出 ─────────────────────────────────────────────────

const PERMIT_STATE_TEXT = {
  // 日数の文は「今やること」と同じ 1 つから (期限の日は「今日まで」と言う · `permitDaysText`)。
  expired: { color: 'var(--danger)', text: (d: number | null) => (d === null ? '' : permitDaysText(d)) },
  soon: { color: 'var(--warning)', text: (d: number | null) => (d === null ? '' : permitDaysText(d)) },
  ok: { color: 'var(--success)', text: (d: number | null) => (d === null ? '' : permitDaysText(d)) },
  'no-expiry': { color: 'var(--text-mute)', text: () => '期限なし' },
  unreadable: { color: 'var(--warning)', text: () => '期限の日付が読めません (× で消して入れ直してください)' },
} as const;

function PermitView({ today }: { today: string }) {
  const col = useCollection<FoodPermit>(FOOD_PERMITS_COLLECTION);
  const win = useRowWindow(col.records);
  const [form, setForm] = useState({ name: '', expiresOn: '', note: '' });
  const [error, setError] = useState<string>();
  const submit = useSubmitGuard();

  async function onAdd() {
    let parsed: FoodPermit;
    try {
      parsed = parseFoodPermit(form);
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力エラー');
      return;
    }
    setError(undefined);
    await col.add(parsed);
    setForm({ name: '', expiresOn: '', note: '' });
  }

  return (
    <>
      <Section title="営業許可・届出・資格と期限" count={col.records.length}>
        <p style={NOTE}>
          どの許可・届出が要るかは、業態 (作って売るか・店で食べてもらうか) と、営業する自治体で変わります。保健所で確かめてから記録してください。
          期限が {PERMIT_SOON_DAYS} 日以内に近づくと、ホームの「今やること」に出ます。
        </p>
        {win.visible.length === 0 ? (
          <p data-food-permit-empty style={NOTE}>まだ記録がありません。</p>
        ) : (
          <div data-food-permits>
            {win.visible.map((r) => {
              const st = permitState(r.data, today);
              const look = PERMIT_STATE_TEXT[st.state];
              const name = typeof r.data.name === 'string' ? displayField(r.data.name, MAX_FOOD_NAME_CHARS) : '(名前が読めません)';
              return (
                <div key={r.id} data-food-permit-row data-food-permit-state={st.state} style={ROW}>
                  <strong style={{ flex: '1 1 140px' }}>{name}</strong>
                  {typeof r.data.expiresOn === 'string' && <span>{displayField(r.data.expiresOn, 10)}</span>}
                  <span style={{ color: look.color }}>{look.text(st.daysLeft)}</span>
                  {typeof r.data.note === 'string' && <span style={{ color: 'var(--text-mute)' }}>{displayField(r.data.note, MAX_FOOD_NOTE_CHARS)}</span>}
                  <button type="button" className="ghost" aria-label={`「${name}」の記録を消す`} onClick={() => fireReported(col.remove(r.id))}>
                    ×
                  </button>
                </div>
              );
            })}
            <RowWindowMore hidden={win.hidden} total={win.total} showMore={win.showMore} />
          </div>
        )}
      </Section>
      <Section title="許可・届出を記録する">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <label style={LABEL}>
            名前
            <input style={INPUT} aria-label="許可・届出の名前" list="food-permit-suggestions" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <datalist id="food-permit-suggestions">
              {FOOD_PERMIT_SUGGESTIONS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label style={LABEL}>
            有効期限 (無ければ空欄)
            <input style={INPUT} type="date" aria-label="有効期限" value={form.expiresOn} onChange={(e) => setForm({ ...form, expiresOn: e.target.value })} />
          </label>
          <label style={LABEL}>
            メモ (任意)
            <input style={INPUT} aria-label="許可のメモ" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </label>
        </div>
        <button type="button" className="primary" data-food-add-permit disabled={submit.busy} onClick={() => fireReported(submit.run(onAdd))}>
          記録する
        </button>
        {error !== undefined && (
          <p role="alert" data-food-permit-error style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8 }}>
            {error}
          </p>
        )}
      </Section>
    </>
  );
}

// ── 定款の事業目的 ─────────────────────────────────────────────

function PurposeLine({ text }: { text: string }) {
  const [copied, setCopied] = useState<boolean>();
  const submit = useSubmitGuard();
  async function onCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <li style={{ marginBottom: 6 }}>
      {text}{' '}
      <button type="button" className="ghost" aria-label={`「${text}」をコピー`} disabled={submit.busy} onClick={() => fireReported(submit.run(onCopy))}>
        {copied === true ? 'コピーしました' : copied === false ? 'コピーできませんでした' : 'コピー'}
      </button>
    </li>
  );
}

// ── 食品表示 ───────────────────────────────────────────────────

function FactSources({ fact, mark }: { fact: (typeof VERIFIED_COMPLIANCE)[number]; mark: string }) {
  return (
    <p data-food-fact={mark} style={NOTE}>
      {fact.value.statement} ({fact.value.authority}・{fact.value.asOf} 時点)
      <span style={{ display: 'block' }}>
        出典:{' '}
        {fact.sources.map((src, i) => (
          <span key={src.url}>
            {i > 0 && ' / '}
            <button type="button" className="ghost" onClick={() => void window.serviceHub.openExternal(src.url)}>
              {src.label}
            </button>
          </span>
        ))}
      </span>
    </p>
  );
}

function AllergenBox({ name, picked, onToggle, scope = 'check' }: { name: string; picked: boolean; onToggle: (n: string) => void; scope?: 'check' | 'recipe' }) {
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 24, fontSize: 13, marginRight: 10 }}>
      <input
        type="checkbox"
        {...(scope === 'recipe' ? { 'data-food-recipe-allergen': name } : { 'data-food-allergen': name })}
        checked={picked}
        onChange={() => onToggle(name)}
      />
      {name}
    </label>
  );
}

function LabelingView() {
  const recipes = useCollection<FoodRecipe>(FOOD_RECIPES_COLLECTION);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const toggle = (n: string) => setPicked((cur) => (cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n]));
  const check = classifyAllergens(picked);
  /** 印を記録した品だけを選べる (欄の無い記録は「記録していない」ので並べない)。 */
  const withAllergens = recipes.records.flatMap((r) => {
    const a = storedAllergens(r.data);
    if (a === null) return [];
    const name = typeof r.data.name === 'string' ? displayField(r.data.name, MAX_FOOD_NAME_CHARS) : '(名前が読めません)';
    return [{ id: r.id, name, picked: [...a.required, ...a.recommended] }];
  });
  return (
    <>
      <Section title="アレルギー表示の確認" count={check.required.length + check.recommended.length}>
        <p style={NOTE}>
          その品に使っている原材料に印を付けると、表示が義務の物と推奨の物に分けて並べます。どの商品に表示が要るか
          (容器包装の有無・店頭での対面販売か) と表示の書き方は、管轄の保健所に確かめてください。
        </p>
        {ALLERGEN_FACT !== null && <FactSources fact={ALLERGEN_FACT} mark="allergen" />}
        {withAllergens.length > 0 && (
          <label style={{ ...LABEL, marginBottom: 8 }}>
            記録した品から印を写す
            <select
              data-food-labeling-recipe
              style={INPUT}
              aria-label="記録した品から印を写す"
              defaultValue=""
              onChange={(e) => {
                const hit = withAllergens.find((x) => x.id === e.target.value);
                if (hit !== undefined) setPicked(hit.picked);
              }}
            >
              <option value="">選ぶ</option>
              {withAllergens.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div style={{ fontWeight: 600, fontSize: 13, margin: '4px 0' }}>表示が義務 (特定原材料 {ALLERGENS_REQUIRED.length} 品目)</div>
        <div data-food-allergens="required">
          {ALLERGENS_REQUIRED.map((n) => <AllergenBox key={n} name={n} picked={picked.includes(n)} onToggle={toggle} />)}
        </div>
        <div style={{ fontWeight: 600, fontSize: 13, margin: '8px 0 4px' }}>表示が推奨 (特定原材料に準ずるもの {ALLERGENS_RECOMMENDED.length} 品目)</div>
        <div data-food-allergens="recommended">
          {ALLERGENS_RECOMMENDED.map((n) => <AllergenBox key={n} name={n} picked={picked.includes(n)} onToggle={toggle} />)}
        </div>
        <div data-food-allergen-result role="status" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.7 }}>
          {picked.length === 0 ? (
            <span style={{ color: 'var(--text-mute)' }}>まだ印がありません。</span>
          ) : (
            <>
              <div data-food-allergen-required>
                表示が義務: {check.required.length === 0 ? 'ありません' : check.required.join('・')}
              </div>
              <div data-food-allergen-recommended>
                表示が推奨: {check.recommended.length === 0 ? 'ありません' : check.recommended.join('・')}
              </div>
              {check.required.includes('カシューナッツ') && (
                <div data-food-allergen-cashew style={{ color: 'var(--warning)' }}>
                  カシューナッツは令和8年4月1日から義務になりました。表示の切り替えは令和10年3月31日までです。
                </div>
              )}
            </>
          )}
        </div>
      </Section>
      <Section title="栄養成分表示" count={5}>
        <p style={NOTE}>
          容器包装に入れて売る品は、熱量・たんぱく質・脂質・炭水化物・食塩相当量の 5 つを表示します。値は分析か、
          公的な成分表からの計算で出します (このアプリは値を計算しません)。
        </p>
        {NUTRITION_FACT !== null && <FactSources fact={NUTRITION_FACT} mark="nutrition" />}
      </Section>
    </>
  );
}

function PurposeView() {
  return (
    <Section title="定款の事業目的の書き方の例" count={FOOD_PURPOSE_EXAMPLES.length}>
      <p style={NOTE}>
        業態ごとの書き方の例です。中心にしたい事業を上の方に書きます。最終の文言は、司法書士・行政書士か、定款を認証する公証役場で確かめてください
        (このアプリは登記や認証が通ることを保証しません)。
      </p>
      {FOOD_PURPOSE_EXAMPLES.map((ex) => (
        <div key={ex.title} data-food-purpose={ex.title} style={{ marginBottom: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{ex.title}</div>
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.7 }}>
            {ex.lines.map((line) => (
              <PurposeLine key={line} text={line} />
            ))}
          </ol>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="soft" data-food-open-docstudio onClick={() => navigateTo('docstudio')}>
          書類スタジオで定款を作る
        </button>
        <button type="button" className="soft" data-food-open-business onClick={() => navigateTo('business')}>
          自販機・無人販売の記録 (事業ダッシュボード)
        </button>
      </div>
    </Section>
  );
}

/**
 * 1 か月分の衛生管理の記録用紙 (印刷して手元に残す)。記録の無い日も行を残す —— 手で書き足せるように。
 * 店名・確認者は保存せず、紙の上で書く欄にする。
 */
function HygieneSheetPanel({ month, onClose }: { month: string; onClose: () => void }) {
  const col = useCollection<HygieneLog>(FOOD_HYGIENE_COLLECTION);
  const data = useMemo(() => col.records.map((r) => r.data), [col.records]);
  const rows = useMemo(() => hygieneSheet(month, data), [month, data]);
  const review = useMemo(() => hygieneMonthReview(data).months.find((m) => m.month === month) ?? null, [month, data]);
  return (
    <div data-food-hygiene-sheet={month}>
      <div className="bank-toolbar">
        <div className="bank-toolbar-row">
          <button type="button" data-food-hygiene-sheet-close onClick={onClose}>
            ← 衛生管理の記録へ戻る
          </button>
          <button type="button" className="primary" data-food-hygiene-print onClick={() => printDocument()}>
            印刷 / 文書ファイル (PDF) に保存
          </button>
        </div>
        <span className="bank-hint">記録の無い日も行を残しています (手で書き足せます)。店名と確認者は保存せず、紙に書く欄です。</span>
      </div>
      {rows === null ? (
        <p role="alert" style={NOTE}>
          月が読めないため、記録用紙を作れません。
        </p>
      ) : (
        <div className="bank-sheet food-sheet">
          <h1>衛生管理の記録</h1>
          <p className="bank-sheet-sub">
            {Number(month.slice(0, 4))}年{Number(month.slice(5, 7))}月
          </p>
          <table className="bank-meta">
            <tbody>
              <tr>
                <th>店名</th>
                <td />
                <th>確認者</th>
                <td />
              </tr>
            </tbody>
          </table>
          <table className="bank-table food-sheet-table">
            <thead>
              <tr>
                <th>日</th>
                <th className="food-sheet-temp">冷蔵 (℃)</th>
                <th className="food-sheet-temp">冷凍 (℃)</th>
                {/* 見出しの列には最小の幅を持たせる (styles.css) —— 無いと「気づいたこと」の列が幅を取り、
                    見出しが 1 字ずつ縦に折れる (2026-12-17 · 実機で刷って測った: 列 18px)。 */}
                {HYGIENE_CHECKS.map((c) => (
                  <th key={c.key} className="food-sheet-check" data-food-hygiene-sheet-check={c.key}>
                    {c.label}
                  </th>
                ))}
                <th>気づいたこと</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.date}-${i}`} data-food-hygiene-sheet-row={r.date} data-recorded={r.recorded ? 'yes' : 'no'}>
                  <td>{Number(r.date.slice(8))}</td>
                  <td>{r.fridge}</td>
                  <td>{r.freezer}</td>
                  {r.marks.map((mk, j) => (
                    <td key={j}>{mk}</td>
                  ))}
                  <td className="food-sheet-note">{displayField(r.note, MAX_FOOD_NOTE_CHARS)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="bank-caption">
            ○ = 確かめた・× = 確かめなかった・空欄 = 記録が無い (2026年12月より前の記録には、後から足した 4 項目の欄がありません)。※ = 自分の店の目安を超えた温度。
          </p>
          <h2>毎月の振り返り</h2>
          <p className="bank-caption" data-food-hygiene-sheet-review>
            {review === null
              ? 'この月の記録はありません。'
              : `記録 ${review.days} 日・温度が目安を超えた日 ${review.tempOverDays} 日・` +
                (review.missed.length === 0 ? '確かめなかった項目なし' : `確かめなかった日: ${review.missed.map((x) => `${x.label} ${x.days} 日`).join('・')}`)}
          </p>
          <table className="bank-meta food-sheet-review">
            <tbody>
              <tr>
                <th>続いている問題と、その原因</th>
                <td />
              </tr>
              <tr>
                <th>直したこと・来月気をつけること</th>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function FoodPage() {
  const [intent] = useState(() => takeNavigationIntent('food'));
  const [view, setView] = useState<string>(() => (FOOD_VIEWS.some((v) => v.key === intent?.view) ? intent!.view! : 'recipe'));
  const today = localIsoDate();
  const [sheetMonth, setSheetMonth] = useState<string | null>(null);
  return (
    <div>
      {sheetMonth !== null && <HygieneSheetPanel month={sheetMonth} onClose={() => setSheetMonth(null)} />}
      {/* 記録用紙を開いている間も画面は描いたまま隠す (打ちかけの入力を失わない・印刷にも出ない)。 */}
      <div hidden={sheetMonth !== null}>
        <p style={{ ...NOTE, fontSize: 13 }}>
          弁当・惣菜・パン・菓子を作って売る、飲食店・喫茶店を営むための画面です。記録はこの端末の中にだけ残し、送信しません。
        </p>
        <div role="group" aria-label="食品の製造販売・飲食店の面" data-food-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
          {FOOD_VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              aria-pressed={view === v.key}
              data-food-view={v.key}
              className={view === v.key ? 'primary' : undefined}
              onClick={() => setView(v.key)}
            >
              {v.label}
            </button>
          ))}
        </div>
        <div data-food-panel="recipe" hidden={view !== 'recipe'}>
          <RecipeView />
        </div>
        <div data-food-panel="purchases" hidden={view !== 'purchases'}>
          <PurchaseView today={today} />
        </div>
        <div data-food-panel="labeling" hidden={view !== 'labeling'}>
          <LabelingView />
        </div>
        <div data-food-panel="hygiene" hidden={view !== 'hygiene'}>
          <HygieneView today={today} onOpenSheet={setSheetMonth} />
        </div>
        <div data-food-panel="permits" hidden={view !== 'permits'}>
          <PermitView today={today} />
        </div>
        <div data-food-panel="purpose" hidden={view !== 'purpose'}>
          <PurposeView />
        </div>
      </div>
    </div>
  );
}
