/**
 * 自分の事業の道具箱 (2026-12-16 · 利用者の依頼「アプリ内部の機能を組み合わせて、どんな事業にも連携出来る
 * 汎用性の高いアプリを構築して」)。
 *
 * このアプリは業種ごとの画面 (飲食店・水耕栽培・自動販売機ほか) を 1 つずつ足してきた。足した業種の人には
 * 道具が揃うが、それ以外の事業の人は 81 の画面から自分に要る物を探すことになる。ここでは**新しい機能を作らず、
 * 既に在る画面と面を「事業でやること」の言葉で束ねる**:
 *
 *  - 道具 1 つ = 用事の言葉 + 開く画面 (+ その画面の面・書類)。開くのは `navigateTo` の 1 つの入口。
 *  - どの事業にも要る道具 (売上・帳簿・月の締め・期限・税金ほか) は最初から入る。
 *  - 事業の型と条件 (飲食・小売・ものづくり・人を雇っている・法人ほか) を選ぶと、その型の道具が足される。
 *    型は**いくつでも**選べる (店をやりながらネットでも売る、のような組み合わせが普通なので)。
 *  - 一覧に無い事業は、型を選ばずに道具を 1 つずつ足す・外す —— 型の一覧を決め打ちにすると必ず足りない
 *    (`businessUnits.ts` が事業の登録について書いているのと同じ理由)。
 *
 * **数字・法律の事実はここに書かない** —— 書くのは「どの画面を開くか」だけで、中身は開いた先の画面が持つ。
 * 道具が指す画面・面・書類が実在することは `businessKit.test.ts` が見る (無い物を在ると案内しない)。
 */
import type { ServiceId } from '../../shared/serviceId';

/** 事業の流れの段。並びは画面に出す順。 */
export const KIT_STAGES = [
  { key: 'start', label: '始める' },
  { key: 'make', label: '仕入れる・作る' },
  { key: 'sell', label: '売る' },
  { key: 'books', label: '帳簿をつける' },
  { key: 'review', label: '振り返る' },
  { key: 'protect', label: '守る' },
  { key: 'tax', label: '税金' },
  { key: 'people', label: '人' },
  { key: 'money', label: 'お金を集める' },
] as const;

export type KitStageKey = (typeof KIT_STAGES)[number]['key'];

/** 事業の型と条件。`kind: 'trait'` は業種ではなく条件 (どの業種にも重なる)。 */
export const KIT_TYPES = [
  { key: 'food', label: '飲食店・食品の製造販売', icon: '🍽', kind: 'type' },
  { key: 'retail', label: '小売・ネット販売', icon: '🛍', kind: 'type' },
  { key: 'making', label: 'ものづくり・製造', icon: '🔨', kind: 'type' },
  { key: 'service', label: 'サービス・受託', icon: '🤝', kind: 'type' },
  { key: 'farm', label: '農業・養殖', icon: '🌱', kind: 'type' },
  { key: 'unmanned', label: '自動販売機・無人販売', icon: '🏪', kind: 'type' },
  { key: 'realestate', label: '不動産の賃貸', icon: '🏠', kind: 'type' },
  { key: 'media', label: '発信・広告収入', icon: '📣', kind: 'type' },
  { key: 'employer', label: '人を雇っている', icon: '👥', kind: 'trait' },
  { key: 'company', label: '法人 (株式会社・合同会社)', icon: '🏢', kind: 'trait' },
] as const;

export type KitTypeKey = (typeof KIT_TYPES)[number]['key'];

/** 道具 1 つ。 */
export interface KitTool {
  readonly key: string;
  readonly stage: KitStageKey;
  /** 用事の言葉 (利用者が自分で言う言い方)。 */
  readonly label: string;
  /** 開く画面。 */
  readonly screen: ServiceId;
  /** その画面の面 (`screenViews.ts` の鍵)。 */
  readonly view?: string;
  /** 書類スタジオで開く書類。 */
  readonly doc?: string;
  /** `'all'` = どの事業にも入る。配列 = その型・条件を選んだときに入る。 */
  readonly for: 'all' | readonly KitTypeKey[];
}

export const KIT_TOOLS: readonly KitTool[] = [
  // ── 始める ──
  { key: 'plan', stage: 'start', label: '事業計画書を作る', screen: 'docstudio', doc: 'jigyo-keikaku', for: 'all' },
  { key: 'projects', stage: 'start', label: 'プロジェクトの日程と担当を管理する', screen: 'projects', for: 'all' },
  { key: 'fund-plan', stage: 'start', label: '3 年分の月ごとの現金を見る', screen: 'fund-plan', for: 'all' },
  { key: 'food-permits', stage: 'start', label: '営業許可・届出の期限を残す', screen: 'food', view: 'permits', for: ['food'] },
  { key: 'food-purpose', stage: 'start', label: '定款の事業目的の文例を見る', screen: 'food', view: 'purpose', for: ['food'] },
  { key: 'gyomu', stage: 'start', label: '業務委託契約書を作る', screen: 'docstudio', doc: 'gyomu', for: ['service'] },
  { key: 'nda', stage: 'start', label: '秘密保持契約書を作る', screen: 'docstudio', doc: 'nda', for: ['service', 'making'] },
  { key: 'chintai', stage: 'start', label: '賃貸借契約書を作る', screen: 'docstudio', doc: 'chintai', for: ['realestate'] },
  { key: 'plantfactory-plan', stage: 'start', label: '植物工場の事業計画書を作る', screen: 'docstudio', doc: 'plantfactory-plan', for: ['farm'] },
  { key: 'teikan', stage: 'start', label: '定款を作る', screen: 'docstudio', doc: 'teikan-kk', for: ['company'] },
  { key: 'kabunushi-meibo', stage: 'start', label: '株主名簿を作る', screen: 'docstudio', doc: 'kabunushi-meibo', for: ['company'] },
  // ── 仕入れる・作る ──
  { key: 'food-recipe', stage: 'make', label: 'レシピの原価と原価率を出す', screen: 'food', view: 'recipe', for: ['food'] },
  { key: 'food-purchases', stage: 'make', label: '食材の仕入れを記録する', screen: 'food', view: 'purchases', for: ['food'] },
  { key: 'product-cost', stage: 'make', label: '品の原価と原価率を出す', screen: 'product-cost', view: 'cost', for: ['making', 'retail', 'unmanned', 'farm'] },
  { key: 'product-purchases', stage: 'make', label: '材料・商品の仕入れを記録する', screen: 'product-cost', view: 'purchases', for: ['making', 'retail', 'unmanned', 'farm'] },
  { key: 'hacchu', stage: 'make', label: '発注書を作る', screen: 'docstudio', doc: 'hacchu', for: ['food', 'retail', 'making', 'unmanned'] },
  { key: 'farm-hydro', stage: 'make', label: '水耕栽培の運転を記録する', screen: 'hydroponics', view: 'hydroponics', for: ['farm'] },
  { key: 'farm-bee', stage: 'make', label: '養蜂を記録する', screen: 'hydroponics', view: 'beekeeping', for: ['farm'] },
  { key: 'farm-aqua', stage: 'make', label: '養殖を記録する', screen: 'hydroponics', view: 'aquaculture', for: ['farm'] },
  // ── 売る ──
  { key: 'sales', stage: 'sell', label: '売上を記録する', screen: 'sales', for: 'all' },
  { key: 'invoice', stage: 'sell', label: '請求書を作る', screen: 'docstudio', doc: 'invoice', for: 'all' },
  { key: 'receipt', stage: 'sell', label: '領収書を作る', screen: 'docstudio', doc: 'ryoshu', for: 'all' },
  { key: 'mitsumori', stage: 'sell', label: '見積書を作る', screen: 'docstudio', doc: 'mitsumori', for: ['service', 'making'] },
  { key: 'nouhin', stage: 'sell', label: '納品書を作る', screen: 'docstudio', doc: 'nouhin', for: ['retail', 'making'] },
  { key: 'kenshu', stage: 'sell', label: '検収書を作る', screen: 'docstudio', doc: 'kenshu', for: ['service'] },
  { key: 'shopify', stage: 'sell', label: 'ネットショップの注文を記録する', screen: 'shopify', for: ['retail'] },
  { key: 'vending', stage: 'sell', label: '自動販売機・無人店舗の売上と補充を見る', screen: 'business', view: 'vending', for: ['unmanned'] },
  { key: 'a8net', stage: 'sell', label: '成果報酬を記録する', screen: 'a8net', for: ['media'] },
  { key: 'watch-daily', stage: 'sell', label: '発信の下書きを作る', screen: 'watch', view: 'daily', for: ['media'] },
  { key: 'claims', stage: 'sell', label: 'クレームに一次対応する', screen: 'claims', for: ['food', 'retail', 'service'] },
  // ── 帳簿をつける ──
  { key: 'journal', stage: 'books', label: '仕訳帳をつける', screen: 'docstudio', doc: 'shiwake-chou', for: 'all' },
  { key: 'ledger', stage: 'books', label: '総勘定元帳へ写す', screen: 'docstudio', doc: 'soukanjou-motochou', for: 'all' },
  { key: 'expense', stage: 'books', label: '経費帳をつける', screen: 'docstudio', doc: 'keihi-chou', for: 'all' },
  { key: 'urikake', stage: 'books', label: '売掛帳をつける', screen: 'docstudio', doc: 'urikake-motochou', for: ['retail', 'making', 'service'] },
  { key: 'kaikake', stage: 'books', label: '買掛帳をつける', screen: 'docstudio', doc: 'kaikake-motochou', for: ['food', 'retail', 'making'] },
  { key: 'fixed-assets', stage: 'books', label: '固定資産台帳をつける', screen: 'docstudio', doc: 'kotei-shisan-daichou', for: ['making', 'farm', 'unmanned', 'realestate'] },
  // ── 振り返る ──
  { key: 'kpi', stage: 'review', label: '月の実績を入れる', screen: 'kpi', view: 'input', for: 'all' },
  { key: 'overview-goal', stage: 'review', label: '今月の見通しを見る', screen: 'overview', view: 'goal', for: 'all' },
  { key: 'month-close', stage: 'review', label: '月を締める', screen: 'overview', view: 'month-close', for: 'all' },
  { key: 're-portfolio', stage: 'review', label: '物件と家賃を記録する', screen: 'real-estate', view: 'portfolio', for: ['realestate'] },
  { key: 're-analysis', stage: 'review', label: '不動産の投資を試算する', screen: 'real-estate', view: 'analysis', for: ['realestate'] },
  { key: 'watch-weekly', stage: 'review', label: '発信の週の数字を残す', screen: 'watch', view: 'weekly', for: ['media'] },
  { key: 'kessan', stage: 'review', label: '計算書類を作る', screen: 'docstudio', doc: 'kessan', for: ['company'] },
  // ── 守る ──
  { key: 'deadlines', stage: 'protect', label: '申告・納付の期限を見る', screen: 'overview', view: 'deadlines', for: 'all' },
  { key: 'compliance', stage: 'protect', label: '法令の決まりを調べる', screen: 'compliance', for: 'all' },
  { key: 'backup', stage: 'protect', label: '記録の控えを取る', screen: 'settings', view: 'data', for: 'all' },
  { key: 'daily-check', stage: 'protect', label: '毎日の点検を記録する', screen: 'daily-checks', for: 'all' },
  { key: 'food-labeling', stage: 'protect', label: 'アレルギー・栄養成分の表示を確かめる', screen: 'food', view: 'labeling', for: ['food'] },
  { key: 'food-hygiene', stage: 'protect', label: '衛生管理を毎日記録する', screen: 'food', view: 'hygiene', for: ['food'] },
  { key: 'sokai', stage: 'protect', label: '株主総会の議事録を作る', screen: 'docstudio', doc: 'sokai', for: ['company'] },
  // ── 税金 ──
  { key: 'tax-income', stage: 'tax', label: '所得税・住民税を試算する', screen: 'tax', view: 'income', for: 'all' },
  { key: 'tax-consumption', stage: 'tax', label: '消費税を試算する', screen: 'tax', view: 'consumption', for: 'all' },
  { key: 'tax-assets', stage: 'tax', label: '固定資産税ほかを試算する', screen: 'tax', view: 'assets', for: ['realestate'] },
  { key: 'tax-welfare', stage: 'tax', label: '給与と福利厚生を試算する', screen: 'tax', view: 'welfare', for: ['employer'] },
  { key: 'tax-accountant', stage: 'tax', label: '税理士とのやり取りを残す', screen: 'tax-accountant', for: 'all' },
  // ── 人 ──
  { key: 'roudou', stage: 'people', label: '雇用契約書を作る', screen: 'docstudio', doc: 'roudou', for: ['employer'] },
  { key: 'kyuyo-meisai', stage: 'people', label: '給与明細を作る', screen: 'docstudio', doc: 'kyuyo-meisai', for: ['employer'] },
  { key: 'chingin-daichou', stage: 'people', label: '賃金台帳をつける', screen: 'docstudio', doc: 'chingin-daichou', for: ['employer'] },
  { key: 'shukkinbo', stage: 'people', label: '出勤簿をつける', screen: 'docstudio', doc: 'shukkinbo', for: ['employer'] },
  { key: 'team', stage: 'people', label: 'メンバーの名簿を持つ', screen: 'team', for: ['employer'] },
  { key: 'talent', stage: 'people', label: '人材育成の計画を見る', screen: 'talent', for: ['employer'] },
  { key: 'labor-consultant', stage: 'people', label: '社労士とのやり取りを残す', screen: 'labor-consultant', for: ['employer'] },
  // ── お金を集める ──
  { key: 'funding', stage: 'money', label: '使える補助金・助成金を調べる', screen: 'funding', view: 'eligibility', for: 'all' },
  { key: 'funding-draft', stage: 'money', label: '申請書類の下書きを作る', screen: 'funding', view: 'draft', for: 'all' },
  { key: 'shikin-guri', stage: 'money', label: '資金繰り表を作る', screen: 'docstudio', doc: 'shikin-guri', for: 'all' },
];

/** 端末に残す選択。 */
export interface KitSettings {
  /** 選んだ型・条件。 */
  readonly types: readonly KitTypeKey[];
  /** 型に依らず足した道具。 */
  readonly added: readonly string[];
  /** 型に依らず外した道具。 */
  readonly removed: readonly string[];
}

export const EMPTY_KIT_SETTINGS: KitSettings = Object.freeze({ types: [], added: [], removed: [] });

const TYPE_KEYS: readonly string[] = KIT_TYPES.map((t) => t.key);
const TOOL_KEYS: readonly string[] = KIT_TOOLS.map((t) => t.key);

/**
 * 保存値の配列から、台帳に在る鍵だけを保存値の並びで拾う (重複は 1 度だけ)。
 * 台帳の鍵と `===` で比べるので、文字列でない値はどの鍵にも当たらない (型を別に見ない)。
 */
function knownKeys(raw: unknown, known: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    const key = known.find((k) => k === v);
    if (key !== undefined && !out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * 保存値を読む。知らない鍵・重複・形の違う欄は落とす (読めない欄は「選んでいない」へ倒れる)。
 * 足した・外したの両方に在る道具は「外した」を採る (最後に押した向きを 1 つにする —— `toggleKitTool` が両方へ入れない)。
 */
export function sanitizeKitSettings(raw: unknown): KitSettings {
  // `Object(raw)` は null・undefined を空の物に、文字列・数を欄の無い包みにする —— どれも下の 3 欄が
  // 「配列でない」で空になるので、形を先に断る枝を持たない (持つと、どの入力でも答えの変わらない枝になる)。
  const r = Object(raw) as Record<string, unknown>;
  const removed = knownKeys(r.removed, TOOL_KEYS);
  return {
    types: knownKeys(r.types, TYPE_KEYS) as KitTypeKey[],
    added: knownKeys(r.added, TOOL_KEYS).filter((k) => !removed.includes(k)),
    removed,
  };
}

/** 型・条件から入る道具か (足す・外すを見ない)。 */
function byTypes(tool: KitTool, types: readonly KitTypeKey[]): boolean {
  return tool.for === 'all' || tool.for.some((t) => types.includes(t));
}

/** いま道具箱に入っている道具 (`KIT_TOOLS` の並び)。 */
export function kitTools(settings: KitSettings): readonly KitTool[] {
  return KIT_TOOLS.filter((t) => !settings.removed.includes(t.key) && (byTypes(t, settings.types) || settings.added.includes(t.key)));
}

/** 段ごとに分ける (道具の無い段は載せない)。 */
export function kitByStage(settings: KitSettings): readonly { readonly stage: (typeof KIT_STAGES)[number]; readonly tools: readonly KitTool[] }[] {
  const mine = kitTools(settings);
  return KIT_STAGES.flatMap((stage) => {
    const tools = mine.filter((t) => t.stage === stage.key);
    return tools.length === 0 ? [] : [{ stage, tools }];
  });
}

/** 型・条件を選ぶ・外す。 */
export function toggleKitType(settings: KitSettings, key: KitTypeKey): KitSettings {
  const types = settings.types.includes(key) ? settings.types.filter((t) => t !== key) : [...settings.types, key];
  return { ...settings, types };
}

/**
 * 道具を 1 つ足す・外す。型から入る道具を外せば `removed` に、型から入らない道具を足せば `added` に入る。
 * 元へ戻す (型どおりにする) ときはどちらからも消す —— 型を後で替えたときに、古い足す・外すが残らないように。
 */
export function toggleKitTool(settings: KitSettings, key: string): KitSettings {
  const tool = KIT_TOOLS.find((t) => t.key === key);
  if (tool === undefined) return settings;
  const inKit = kitTools(settings).some((t) => t.key === key);
  const added = settings.added.filter((k) => k !== key);
  const removed = settings.removed.filter((k) => k !== key);
  const fromTypes = byTypes(tool, settings.types);
  if (inKit) return { ...settings, added, removed: fromTypes ? [...removed, key] : removed };
  return { ...settings, added: fromTypes ? added : [...added, key], removed };
}
