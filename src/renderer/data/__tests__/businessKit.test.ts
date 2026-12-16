/**
 * 自分の事業の道具箱 (2026-12-16) —— 道具の一覧と選び方の規則。
 *
 * 道具は「既に在る画面を開く」だけなので、いちばん壊れやすいのは**指す先**である (画面・面・書類の鍵が
 * 変わると、押しても何も起きない道具になる)。指す先が実在することを、実物の台帳と突き合わせて見る。
 */
import { describe, expect, it } from 'vitest';
import {
  EMPTY_KIT_SETTINGS,
  KIT_STAGES,
  KIT_TOOLS,
  KIT_TYPES,
  kitByStage,
  kitTools,
  sanitizeKitSettings,
  toggleKitTool,
  toggleKitType,
  type KitSettings,
} from '../businessKit';
import { SERVICES } from '../../services';
import { SCREEN_VIEWS } from '../screenViews';
import { STUDIO_TEMPLATES } from '../docStudioData';

const keysOf = (s: KitSettings): string[] => kitTools(s).map((t) => t.key);

describe('道具の一覧 (指す先は実在する)', () => {
  it('★ どの道具も、サイドバーに在る画面・その画面に在る面・書類スタジオに在る書類を指す', () => {
    const screens = new Set<string>(SERVICES.map((s) => s.id));
    const docs = new Set<string>([...STUDIO_TEMPLATES.map((d) => d.id), 'kessan', 'teikan-kk']);
    const bad: string[] = [];
    for (const t of KIT_TOOLS) {
      if (!screens.has(t.screen)) bad.push(`${t.key}: 画面 ${t.screen} が無い`);
      if (t.view !== undefined && !(SCREEN_VIEWS[t.screen] ?? []).some((v) => v.key === t.view)) bad.push(`${t.key}: 面 ${t.screen}/${t.view} が無い`);
      if (t.doc !== undefined && (t.screen !== 'docstudio' || !docs.has(t.doc))) bad.push(`${t.key}: 書類 ${t.doc} が無い`);
    }
    expect(bad).toEqual([]);
    // 走査が空でない床 (面・書類を指す道具が実際に在る)。
    expect(KIT_TOOLS.filter((t) => t.view !== undefined).length).toBeGreaterThanOrEqual(15);
    expect(KIT_TOOLS.filter((t) => t.doc !== undefined).length).toBeGreaterThanOrEqual(20);
  });

  it('対照: 針は、無い面・無い書類・書類スタジオ以外の画面に付けた書類を見分ける', () => {
    expect((SCREEN_VIEWS.food ?? []).some((v) => v.key === 'no-such-view')).toBe(false);
    expect(STUDIO_TEMPLATES.some((d) => d.id === 'no-such-doc')).toBe(false);
    expect((SCREEN_VIEWS.food ?? []).some((v) => v.key === 'hygiene')).toBe(true);
  });

  it('鍵は重ならず、段・型の鍵は台帳に在り、名前は日本語で書く', () => {
    const keys = KIT_TOOLS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    const stages = new Set<string>(KIT_STAGES.map((s) => s.key));
    const types = new Set<string>(KIT_TYPES.map((t) => t.key));
    for (const t of KIT_TOOLS) {
      expect(stages.has(t.stage), t.key).toBe(true);
      if (t.for !== 'all') {
        expect(t.for.length, t.key).toBeGreaterThan(0);
        for (const k of t.for) expect(types.has(k), `${t.key} → ${k}`).toBe(true);
      }
      expect(t.label, t.key).not.toMatch(/[A-Za-z]/);
    }
    // 英字の針が当たる標本。
    expect('KPI を入れる').toMatch(/[A-Za-z]/);
    for (const t of KIT_TYPES) expect(t.label, t.key).not.toMatch(/[A-Za-z]/);
  });

  it('★ どの型・条件にも、選ぶと増える道具が 3 つ以上在る (選んでも何も変わらない型を作らない)', () => {
    const base = keysOf(EMPTY_KIT_SETTINGS).length;
    for (const t of KIT_TYPES) {
      const n = keysOf({ ...EMPTY_KIT_SETTINGS, types: [t.key] }).length - base;
      expect(n, t.label).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('道具箱の中身', () => {
  it('★ 何も選ばなくても、どの事業にも要る道具が入る (売上・帳簿・月の締め・期限・税金・控え)', () => {
    const keys = keysOf(EMPTY_KIT_SETTINGS);
    for (const k of ['sales', 'invoice', 'journal', 'ledger', 'kpi', 'month-close', 'deadlines', 'backup', 'tax-income', 'tax-consumption', 'funding']) {
      expect(keys, k).toContain(k);
    }
    expect(keys).not.toContain('food-hygiene');
    expect(keys).not.toContain('roudou');
    expect(keys).toEqual(KIT_TOOLS.filter((t) => t.for === 'all').map((t) => t.key));
  });

  it('★ 型はいくつでも選べ、選んだ型の道具が足される (同じ道具は 1 度だけ・並びは台帳の順)', () => {
    const food = keysOf({ ...EMPTY_KIT_SETTINGS, types: ['food'] });
    expect(food).toContain('food-hygiene');
    expect(food).toContain('food-recipe');
    expect(food).not.toContain('farm-hydro');
    // 原価と仕入れは、食品には食品の言葉の面を、ほかの型には業種に依らない画面を出す (同じ記録の 2 つの見せ方)。
    expect(food).not.toContain('product-cost');
    const making = keysOf({ ...EMPTY_KIT_SETTINGS, types: ['making'] });
    expect(making).toContain('product-cost');
    expect(making).toContain('product-purchases');
    expect(making).not.toContain('food-recipe');
    const both = keysOf({ ...EMPTY_KIT_SETTINGS, types: ['making', 'retail', 'food', 'employer'] });
    expect(both.filter((k) => k === 'product-cost')).toHaveLength(1);
    expect(both).toContain('food-recipe');
    expect(both).toContain('roudou');
    expect(both).toContain('nda');
    expect(both).toEqual(KIT_TOOLS.map((t) => t.key).filter((k) => both.includes(k)));
  });

  it('段ごとに分け、道具の無い段は載せない', () => {
    const stages = kitByStage(EMPTY_KIT_SETTINGS);
    expect(stages.map((s) => s.stage.key)).toEqual(['start', 'sell', 'books', 'review', 'protect', 'tax', 'money']);
    expect(stages.flatMap((s) => s.tools.map((t) => t.key))).toEqual(keysOf(EMPTY_KIT_SETTINGS));
    expect(kitByStage({ ...EMPTY_KIT_SETTINGS, types: ['employer', 'farm'] }).map((s) => s.stage.key)).toEqual(KIT_STAGES.map((s) => s.key));
  });

  it('型を選ぶ・外す (2 度押すと元へ戻る)', () => {
    const on = toggleKitType(EMPTY_KIT_SETTINGS, 'retail');
    expect(on.types).toEqual(['retail']);
    expect(toggleKitType(toggleKitType(on, 'farm'), 'retail').types).toEqual(['farm']);
    expect(toggleKitType(on, 'retail')).toEqual(EMPTY_KIT_SETTINGS);
  });

  it('★ 道具を 1 つずつ足す・外す (一覧に無い事業でも組める)。元へ戻すと足す・外すの印が残らない', () => {
    // 型から入らない道具を足す → added。もう 1 度押すと元どおり。
    const added = toggleKitTool(EMPTY_KIT_SETTINGS, 'food-hygiene');
    expect(added).toEqual({ types: [], added: ['food-hygiene'], removed: [] });
    expect(keysOf(added)).toContain('food-hygiene');
    expect(toggleKitTool(added, 'food-hygiene')).toEqual(EMPTY_KIT_SETTINGS);
    // 型から入る道具を外す → removed。もう 1 度押すと元どおり。
    const removed = toggleKitTool(EMPTY_KIT_SETTINGS, 'sales');
    expect(removed).toEqual({ types: [], added: [], removed: ['sales'] });
    expect(keysOf(removed)).not.toContain('sales');
    expect(toggleKitTool(removed, 'sales')).toEqual(EMPTY_KIT_SETTINGS);
    // 足した後で、その道具を含む型を選んで外すと removed になり、added には残らない。
    const viaType = toggleKitTool({ types: ['food'], added: ['food-hygiene'], removed: [] }, 'food-hygiene');
    expect(viaType).toEqual({ types: ['food'], added: [], removed: ['food-hygiene'] });
    // 外した道具は、型を足しても入らない (外した意思を型が覆さない)。
    expect(keysOf({ types: ['food'], added: [], removed: ['food-hygiene'] })).not.toContain('food-hygiene');
    // ほかの道具の足す・外すは、1 つ押しても消えない。
    expect(toggleKitTool({ types: [], added: ['food-hygiene'], removed: ['sales'] }, 'kpi')).toEqual({ types: [], added: ['food-hygiene'], removed: ['sales', 'kpi'] });
    expect(toggleKitTool({ types: [], added: ['food-hygiene'], removed: ['sales'] }, 'food-labeling')).toEqual({
      types: [],
      added: ['food-hygiene', 'food-labeling'],
      removed: ['sales'],
    });
    expect(toggleKitTool({ types: [], added: ['food-hygiene', 'roudou'], removed: ['sales', 'kpi'] }, 'sales')).toEqual({
      types: [],
      added: ['food-hygiene', 'roudou'],
      removed: ['kpi'],
    });
    // 知らない鍵は何も変えない。
    expect(toggleKitTool(added, 'no-such-tool')).toBe(added);
  });
});

describe('保存値を読む', () => {
  it('知らない鍵・重複・形の違う欄を落とす (読めない欄は「選んでいない」)', () => {
    expect(sanitizeKitSettings(null)).toEqual(EMPTY_KIT_SETTINGS);
    expect(sanitizeKitSettings('x')).toEqual(EMPTY_KIT_SETTINGS);
    expect(sanitizeKitSettings([])).toEqual(EMPTY_KIT_SETTINGS);
    expect(sanitizeKitSettings(undefined)).toEqual(EMPTY_KIT_SETTINGS);
    expect(sanitizeKitSettings(7)).toEqual(EMPTY_KIT_SETTINGS);
    expect(sanitizeKitSettings(['food'])).toEqual(EMPTY_KIT_SETTINGS);
    expect(sanitizeKitSettings({ types: 'food', added: 3, removed: null })).toEqual(EMPTY_KIT_SETTINGS);
    expect(sanitizeKitSettings({ types: ['food', 'food', 'nope', 7, 'company'], added: ['sales', 'x', 'sales'], removed: ['kpi', {}, 'kpi'] })).toEqual({
      types: ['food', 'company'],
      added: ['sales'],
      removed: ['kpi'],
    });
  });

  it('足した・外したの両方に在る道具は「外した」を採る', () => {
    expect(sanitizeKitSettings({ types: [], added: ['sales', 'food-hygiene'], removed: ['sales'] })).toEqual({ types: [], added: ['food-hygiene'], removed: ['sales'] });
  });
});
