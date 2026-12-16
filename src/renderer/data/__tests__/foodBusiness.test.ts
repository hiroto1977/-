/**
 * 食品の製造販売・飲食店の記録 (2026-12-13) —— レシピ原価・衛生管理の記録・許可と届出の期限。
 */
import { describe, expect, it } from 'vitest';
import { VERIFIED_COMPLIANCE } from '../complianceKnowledge';
import {
  ALLERGENS_RECOMMENDED,
  ALLERGENS_REQUIRED,
  classifyAllergens,
  storedAllergens,
  latestPurchaseOf,
  MAX_FOOD_UNIT_CHARS,
  parseFoodPurchase,
  purchaseMonthTotals,
  FOOD_PERMIT_SUGGESTIONS,
  FOOD_PURPOSE_EXAMPLES,
  MAX_FOOD_AMOUNT,
  MAX_FOOD_NAME_CHARS,
  MAX_FOOD_NOTE_CHARS,
  MAX_FOOD_YEN,
  MAX_RECIPE_INGREDIENTS,
  PERMIT_SOON_DAYS,
  foodPermitAlert,
  hasHygieneLogOn,
  hygieneFindings,
  lastHygieneTargets,
  parseFoodPermit,
  parseFoodRecipe,
  parseHygieneLog,
  permitDaysText,
  permitState,
  recipeCost,
  HYGIENE_CHECKS,
  HYGIENE_HANDBOOK,
  hygieneMonthReview,
  hygieneSheet,
} from '../foodBusiness';

const ONIGIRI = {
  name: '鮭おにぎり',
  price: '200',
  yields: '10',
  ingredients: [
    { name: '米', cost: '1,000', purchased: '2000', used: '1000' },
    { name: '鮭', cost: '600', purchased: '300', used: '150' },
  ],
};

describe('レシピ原価', () => {
  it('材料の金額は 仕入れ値 × 使う量 ÷ 仕入れた量。1 個あたりの原価・原価率・粗利を出す', () => {
    const r = parseFoodRecipe(ONIGIRI);
    expect(r).toEqual({
      name: '鮭おにぎり',
      price: 200,
      yields: 10,
      ingredients: [
        { name: '米', cost: 1000, purchased: 2000, used: 1000 },
        { name: '鮭', cost: 600, purchased: 300, used: 150 },
      ],
    });
    const c = recipeCost(r)!;
    // 米 500 円 + 鮭 300 円 = 800 円 / 10 個 = 80 円。
    expect(c.batchCost).toBe(800);
    expect(c.unitCost).toBe(80);
    expect(c.costRatio).toBe(0.4);
    expect(c.unitProfit).toBe(120);
    expect(c.byIngredient.map((x) => x.name)).toEqual(['米', '鮭']);
  });

  it('★ 売値が 0 なら原価率は null (0% と言わない)', () => {
    const c = recipeCost(parseFoodRecipe({ ...ONIGIRI, price: '0' }))!;
    expect(c.costRatio).toBeNull();
    expect(c.unitProfit).toBe(-80);
  });

  it('空の材料行は無視し、材料が 1 つも無ければ断る', () => {
    expect(parseFoodRecipe({ ...ONIGIRI, ingredients: [...ONIGIRI.ingredients, { name: '', cost: '', purchased: '', used: '' }] }).ingredients).toHaveLength(2);
    expect(() => parseFoodRecipe({ ...ONIGIRI, ingredients: [] })).toThrow(new Error('材料を 1 つ以上入力してください'));
  });

  it('断るときは何行目のどの欄かを名指す', () => {
    expect(() => parseFoodRecipe({ ...ONIGIRI, ingredients: [ONIGIRI.ingredients[0]!, { name: '鮭', cost: '600', purchased: '0', used: '150' }] })).toThrow(
      new Error('材料 2 行目の仕入れた量は 0 より大きく 1,000,000 以下で入力してください'),
    );
    expect(() => parseFoodRecipe({ ...ONIGIRI, price: '' })).toThrow(new Error('売値が未入力です（0 なら 0 と入力してください）'));
    expect(() => parseFoodRecipe({ ...ONIGIRI, name: ' ' })).toThrow(new Error('品名が未入力です'));
    expect(() => parseFoodRecipe({ ...ONIGIRI, yields: '1e3' })).toThrow(new Error('できる数を数として読めません（数字だけで入力してください）'));
  });

  it('材料の行数には上限がある', () => {
    const many = Array.from({ length: MAX_RECIPE_INGREDIENTS + 1 }, (_, i) => ({ name: `材料${i}`, cost: '1', purchased: '1', used: '1' }));
    expect(() => parseFoodRecipe({ ...ONIGIRI, ingredients: many })).toThrow(new Error(`材料は ${MAX_RECIPE_INGREDIENTS} 行までです`));
  });

  it('★ 保管した行が読めなければ null (計算した顔をしない)', () => {
    const good = parseFoodRecipe(ONIGIRI);
    expect(recipeCost({ ...good, yields: 0 })).toBeNull();
    expect(recipeCost({ ...good, price: 'abc' })).toBeNull();
    expect(recipeCost({ ...good, ingredients: 'x' })).toBeNull();
    expect(recipeCost({ ...good, ingredients: [null] })).toBeNull();
    expect(recipeCost({ ...good, ingredients: [{ name: '米', cost: 1, purchased: 0, used: 1 }] })).toBeNull();
    expect(recipeCost({ ...good, ingredients: [{ name: 1, cost: 1, purchased: 1, used: 1 }] })).toBeNull();
  });
});

describe('衛生管理の記録', () => {
  it('温度は任意 (空欄は「測っていない」で、0℃ と混ぜない)。マイナスも読む', () => {
    expect(parseHygieneLog({ date: '2026-12-13', fridgeC: '', freezerC: '-18', handwash: true, healthCheck: false })).toEqual({
      date: '2026-12-13',
      freezerC: -18,
      handwash: true,
      healthCheck: false,
    });
  });

  it('日付・確認・温度の幅を断る', () => {
    expect(() => parseHygieneLog({ date: '2026-13-01', handwash: true, healthCheck: true })).toThrow(new Error('記録した日は YYYY-MM-DD 形式で入力してください'));
    expect(() => parseHygieneLog({ date: '2026-12-13', handwash: 'yes', healthCheck: true })).toThrow(new Error('手洗いと体調の確認を選んでください'));
    expect(() => parseHygieneLog({ date: '2026-12-13', fridgeC: '100', handwash: true, healthCheck: true })).toThrow(
      new Error('冷蔵庫の温度は -60℃ から 60℃ の間で入力してください'),
    );
  });

  it('★ 目安を入れた日だけ、超えた温度を指す (目安が無ければ判定しない —— 値を作らない)', () => {
    expect(hygieneFindings({ fridgeC: 12, fridgeMaxC: 10, handwash: true, healthCheck: true })).toEqual({ fridgeOver: true, freezerOver: false, missedChecks: [] });
    expect(hygieneFindings({ fridgeC: 12, handwash: true, healthCheck: true }).fridgeOver).toBe(false);
    expect(hygieneFindings({ fridgeC: 10, fridgeMaxC: 10, handwash: true, healthCheck: true }).fridgeOver).toBe(false);
    expect(hygieneFindings({ freezerC: -10, freezerMaxC: -15, handwash: false, healthCheck: false })).toEqual({
      fridgeOver: false,
      freezerOver: true,
      missedChecks: ['手洗い・消毒', '従事者の体調'],
    });
  });

  it('★ 後から足した 4 項目: 選べば書き、無ければ書かない (古い記録を「確かめなかった」にしない)', () => {
    const full = parseHygieneLog({ date: '2026-12-14', handwash: true, healthCheck: true, receiving: true, crossContamination: false, utensils: true, toilet: false });
    expect(full).toEqual({ date: '2026-12-14', handwash: true, healthCheck: true, receiving: true, crossContamination: false, utensils: true, toilet: false });
    expect(Object.keys(parseHygieneLog({ date: '2026-12-14', handwash: true, healthCheck: true }))).toEqual(['date', 'handwash', 'healthCheck']);
    expect(() => parseHygieneLog({ date: '2026-12-14', handwash: true, healthCheck: true, utensils: 'yes' })).toThrow(
      new Error('「器具の洗浄・消毒」を確かめたかを選んでください'),
    );
    // 確かめなかった (false) は数え、欄が無い (古い記録) は数えない。手洗い・体調は欄が無くても数える。
    expect(hygieneFindings(full).missedChecks).toEqual(['交差汚染・二次汚染の防止', 'トイレの洗浄・消毒']);
    expect(hygieneFindings({ handwash: true, healthCheck: true }).missedChecks).toEqual([]);
    expect(hygieneFindings({}).missedChecks).toEqual(['手洗い・消毒', '従事者の体調']);
    expect(hygieneFindings({ handwash: true, healthCheck: true, receiving: 'x' }).missedChecks).toEqual([]);
  });

  it('★ 項目の並びと名前 (手引書の一般的衛生管理に合わせる・手洗いと体調だけが必ず選ぶ欄)', () => {
    expect(HYGIENE_CHECKS.map((c) => c.label)).toEqual([
      '手洗い・消毒',
      '従事者の体調',
      '原材料の受入',
      '交差汚染・二次汚染の防止',
      '器具の洗浄・消毒',
      'トイレの洗浄・消毒',
    ]);
    expect(HYGIENE_CHECKS.filter((c) => c.required).map((c) => c.key)).toEqual(['handwash', 'healthCheck']);
    expect(HYGIENE_HANDBOOK.url).toBe('https://www.mhlw.go.jp/content/11130500/001190337.pdf');
  });

  it('★ 毎月の振り返り: 月ごとに、記録した日・温度が超えた日・確かめなかった日を数える (同じ日の 2 件は 1 日)', () => {
    const rows = [
      { date: '2026-12-01', fridgeC: 12, fridgeMaxC: 10, handwash: true, healthCheck: true, utensils: false },
      { date: '2026-12-01', handwash: false, healthCheck: true },
      { date: '2026-12-02', freezerC: -10, freezerMaxC: -15, handwash: false, healthCheck: true, utensils: false },
      { date: '2026-12-03', handwash: true, healthCheck: true },
      { date: '2026-11-30', handwash: true, healthCheck: false },
      { date: '2026-02-31', handwash: true, healthCheck: true },
      { handwash: true, healthCheck: true },
    ];
    const r = hygieneMonthReview(rows);
    expect(r.unreadable).toBe(2);
    expect(r.months).toEqual([
      {
        month: '2026-12',
        days: 3,
        tempOverDays: 2,
        missed: [
          { label: '手洗い・消毒', days: 2 },
          { label: '器具の洗浄・消毒', days: 2 },
        ],
      },
      { month: '2026-11', days: 1, tempOverDays: 0, missed: [{ label: '従事者の体調', days: 1 }] },
    ]);
    expect(hygieneMonthReview([])).toEqual({ months: [], unreadable: 0 });
  });

  it('★ 記録用紙: 月の全日に行を作り、記録の無い日は空の行・同じ日の 2 件は 2 行 (値を作らない)', () => {
    const rows = [
      { date: '2026-02-03', fridgeC: 12, fridgeMaxC: 10, freezerC: -18, handwash: true, healthCheck: false, utensils: true, note: '扉が開いていた' },
      { date: '2026-02-03', handwash: true, healthCheck: true },
      { date: '2026-03-01', handwash: true, healthCheck: true },
    ];
    const sheet = hygieneSheet('2026-02', rows)!;
    // 2026 年 2 月は 28 日 + 同じ日の 2 件目で 29 行。
    expect(sheet).toHaveLength(29);
    expect(sheet[0]).toEqual({ date: '2026-02-01', fridge: '', freezer: '', marks: ['', '', '', '', '', ''], note: '', recorded: false });
    expect(sheet[2]).toEqual({ date: '2026-02-03', fridge: '12 ※', freezer: '-18', marks: ['○', '×', '', '', '○', ''], note: '扉が開いていた', recorded: true });
    expect(sheet[3]).toMatchObject({ date: '2026-02-03', fridge: '', marks: ['○', '○', '', '', '', ''], recorded: true });
    expect(sheet[28]!.date).toBe('2026-02-28');
    expect(hygieneSheet('2024-02', [])).toHaveLength(29);
    expect(hygieneSheet('2026-04', [])!.at(-1)!.date).toBe('2026-04-30');
    expect(hygieneSheet('2026-13', rows)).toBeNull();
    expect(hygieneSheet('2026-02-03', rows)).toBeNull();
    expect(hygieneSheet(202602, rows)).toBeNull();
  });

  it('前回入れた目安を、新しい順に探して下書きにする', () => {
    const rows = [
      { date: '2026-12-01', fridgeMaxC: 8, freezerMaxC: -20 },
      { date: '2026-12-10', fridgeMaxC: 10 },
      { date: 'bad', fridgeMaxC: 99 },
    ];
    expect(lastHygieneTargets(rows)).toEqual({ fridgeMaxC: 10, freezerMaxC: -20 });
    expect(lastHygieneTargets([])).toEqual({});
  });

  it('その日の記録が在るか', () => {
    expect(hasHygieneLogOn('2026-12-13', [{ date: '2026-12-13' }])).toBe(true);
    expect(hasHygieneLogOn('2026-12-13', [{ date: '2026-12-12' }])).toBe(false);
  });
});

describe('許可・届出の期限', () => {
  it('期限の無い許可も記録できる。期限は暦の日付だけ受ける', () => {
    expect(parseFoodPermit({ name: '食品衛生責任者', expiresOn: '' })).toEqual({ name: '食品衛生責任者' });
    expect(parseFoodPermit({ name: '飲食店営業許可', expiresOn: '2031-03-31', note: '保健所で更新' })).toEqual({
      name: '飲食店営業許可',
      expiresOn: '2031-03-31',
      note: '保健所で更新',
    });
    expect(() => parseFoodPermit({ name: '飲食店営業許可', expiresOn: '2031-02-30' })).toThrow(
      new Error('有効期限は YYYY-MM-DD 形式で入力してください (期限が無ければ空欄)'),
    );
  });

  it('状態は 過ぎた / 近い / 余裕 / 期限なし / 読めない', () => {
    const today = '2026-12-13';
    expect(permitState({ expiresOn: '2026-12-10' }, today)).toEqual({ state: 'expired', daysLeft: -3 });
    expect(permitState({ expiresOn: '2026-12-13' }, today)).toEqual({ state: 'soon', daysLeft: 0 });
    expect(permitState({ expiresOn: '2027-02-11' }, today)).toEqual({ state: 'soon', daysLeft: PERMIT_SOON_DAYS });
    expect(permitState({ expiresOn: '2027-02-12' }, today)).toEqual({ state: 'ok', daysLeft: PERMIT_SOON_DAYS + 1 });
    expect(permitState({}, today)).toEqual({ state: 'no-expiry', daysLeft: null });
    expect(permitState({ expiresOn: 'bad' }, today)).toEqual({ state: 'unreadable', daysLeft: null });
  });

  it('★ 知らせはいちばん急ぐ 1 件と、ほかの件数 (期限の無い・読めない行は数えない)', () => {
    const today = '2026-12-13';
    const rows = [
      { name: '菓子製造業許可', expiresOn: '2027-01-10' },
      { name: '飲食店営業許可', expiresOn: '2026-12-01' },
      { name: '食品衛生責任者' },
      { name: '読めない', expiresOn: 'x' },
      { name: '余裕', expiresOn: '2030-01-01' },
    ];
    expect(foodPermitAlert(rows, today)).toEqual({ level: 'now', name: '飲食店営業許可', daysLeft: -12, others: 1 });
    expect(foodPermitAlert([rows[0]!], today)).toEqual({ level: 'soon', name: '菓子製造業許可', daysLeft: 28, others: 0 });
    expect(foodPermitAlert([rows[2]!, rows[4]!], today)).toBeNull();
  });
});

describe('期限の日数の文 (一覧と「今やること」が読む 1 つ)', () => {
  it('★ 期限の日は「あと 0 日」ではなく「今日まで」と言う (期限の日はまだ有効な最後の日)', () => {
    expect(permitDaysText(0)).toBe('期限は今日までです');
    expect(permitDaysText(0)).not.toContain('あと 0 日');
    expect(permitDaysText(0)).not.toContain('過ぎ');
  });

  it('過ぎた日数と、残りの日数 (境目の 1 日ずつ)', () => {
    expect(permitDaysText(-1)).toBe('期限を 1 日過ぎています');
    expect(permitDaysText(-12)).toBe('期限を 12 日過ぎています');
    expect(permitDaysText(1)).toBe('期限まで あと 1 日です');
    expect(permitDaysText(PERMIT_SOON_DAYS)).toBe(`期限まで あと ${PERMIT_SOON_DAYS} 日です`);
  });

  it('日数が読めなければ NaN を刷らずにそう言う', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1.5]) {
      expect(permitDaysText(bad)).toBe('期限までの日数が読めません');
    }
  });
});

describe('定款の事業目的の例と許可の候補', () => {
  it('例文は空でなく、どの行も文字列', () => {
    expect(FOOD_PURPOSE_EXAMPLES.length).toBeGreaterThanOrEqual(3);
    for (const ex of FOOD_PURPOSE_EXAMPLES) {
      expect(ex.lines.length).toBeGreaterThan(0);
      for (const line of ex.lines) expect(line.trim()).not.toBe('');
    }
    expect(FOOD_PERMIT_SUGGESTIONS).toContain('飲食店営業許可');
  });
});

describe('入力の天井 (文字で数え、境目ちょうどは通す)', () => {
  const ing = { name: '米', cost: '1', purchased: '1', used: '1' };
  it('品名は MAX_FOOD_NAME_CHARS 文字まで (絵文字も 1 文字)', () => {
    expect(parseFoodRecipe({ name: '😀'.repeat(MAX_FOOD_NAME_CHARS), price: '1', yields: '1', ingredients: [ing] }).name).toHaveLength(MAX_FOOD_NAME_CHARS * 2);
    expect(() => parseFoodRecipe({ name: 'あ'.repeat(MAX_FOOD_NAME_CHARS + 1), price: '1', yields: '1', ingredients: [ing] })).toThrow(Error);
  });
  it('売値は MAX_FOOD_YEN 円まで・量は MAX_FOOD_AMOUNT まで', () => {
    expect(parseFoodRecipe({ name: 'a', price: String(MAX_FOOD_YEN), yields: String(MAX_FOOD_AMOUNT), ingredients: [ing] }).price).toBe(MAX_FOOD_YEN);
    expect(() => parseFoodRecipe({ name: 'a', price: String(MAX_FOOD_YEN + 1), yields: '1', ingredients: [ing] })).toThrow(Error);
    expect(() => parseFoodRecipe({ name: 'a', price: '1', yields: String(MAX_FOOD_AMOUNT + 1), ingredients: [ing] })).toThrow(Error);
  });
  it('メモは MAX_FOOD_NOTE_CHARS 文字まで', () => {
    expect(parseFoodPermit({ name: '許可', note: 'あ'.repeat(MAX_FOOD_NOTE_CHARS) }).note).toHaveLength(MAX_FOOD_NOTE_CHARS);
    expect(() => parseFoodPermit({ name: '許可', note: 'あ'.repeat(MAX_FOOD_NOTE_CHARS + 1) })).toThrow(Error);
  });
});

describe('アレルギー表示の品目 (2026-12-15)', () => {
  const fact = VERIFIED_COMPLIANCE.find((f) => f.value.id === 'legal-food-allergen-labeling')!;

  it('★ 品目の表は確証済みの事実の文と同じ (義務 9・推奨 20・重なりなし)', () => {
    expect(ALLERGENS_REQUIRED).toHaveLength(9);
    expect(ALLERGENS_RECOMMENDED).toHaveLength(20);
    expect(ALLERGENS_REQUIRED.filter((a) => ALLERGENS_RECOMMENDED.includes(a))).toEqual([]);
    const st = fact.value.statement;
    const req = st.slice(st.indexOf('「特定原材料」は'), st.indexOf('の 9 品目'));
    const rec = st.slice(st.indexOf('「特定原材料に準ずるもの」は'), st.indexOf('の 20 品目'));
    expect(req.length).toBeGreaterThan(0);
    expect(rec.length).toBeGreaterThan(0);
    for (const a of ALLERGENS_REQUIRED) expect(req, a).toContain(a);
    for (const a of ALLERGENS_RECOMMENDED) expect(rec, a).toContain(a);
    // 逆向き: 事実の文が挙げる品目の数と表の数が同じ (文だけに在る品目を作らない)。
    expect(req.split('、')).toHaveLength(ALLERGENS_REQUIRED.length);
    expect(rec.split('、')).toHaveLength(ALLERGENS_RECOMMENDED.length);
  });

  it('★ 分け方: 表の順・重ねても 1 回・表に無い名前は黙って捨てずに返す', () => {
    expect(classifyAllergens(['アーモンド', '乳', '小麦', '乳', 'ナツメグ'])).toEqual({
      required: ['小麦', '乳'],
      recommended: ['アーモンド'],
      unknown: ['ナツメグ'],
    });
    expect(classifyAllergens([])).toEqual({ required: [], recommended: [], unknown: [] });
  });

  it('栄養成分表示の事実は義務の 5 項目と食塩相当量の換算を名乗る', () => {
    const n = VERIFIED_COMPLIANCE.find((f) => f.value.id === 'legal-food-nutrition-labeling')!.value.statement;
    for (const k of ['熱量', 'たんぱく質', '脂質', '炭水化物', '食塩相当量', '2.54']) expect(n, k).toContain(k);
  });
});

describe('レシピのアレルギーの原材料 (2026-12-15)', () => {
  it('★ 渡せば表の順で保管し (義務が先)、渡さなければ欄を作らない', () => {
    expect(parseFoodRecipe({ ...ONIGIRI, allergens: ['さけ', '小麦', '小麦'] }).allergens).toEqual(['小麦', 'さけ']);
    expect(parseFoodRecipe({ ...ONIGIRI, allergens: [] }).allergens).toEqual([]);
    expect(Object.hasOwn(parseFoodRecipe(ONIGIRI), 'allergens')).toBe(false);
  });

  it('★ 一覧に無い名前は断る (表示の判断に使わない)', () => {
    expect(() => parseFoodRecipe({ ...ONIGIRI, allergens: ['小麦', 'ナツメグ'] })).toThrow(new Error('アレルギーの原材料の一覧に無い名前です: ナツメグ'));
  });

  it('★ 保管値の読み: 欄が無い・配列でない → null (記録していない) / 配列 → 一覧の名前だけ', () => {
    expect(storedAllergens({ name: 'x' })).toBeNull();
    expect(storedAllergens({ allergens: '小麦' })).toBeNull();
    expect(storedAllergens({ allergens: [] })).toEqual({ required: [], recommended: [], unknown: [] });
    expect(storedAllergens({ allergens: ['さけ', 42, '小麦', 'ナツメグ'] })).toEqual({ required: ['小麦'], recommended: ['さけ'], unknown: ['ナツメグ'] });
    expect(storedAllergens(Object.create({ allergens: ['小麦'] }) as Record<string, unknown>)).toBeNull();
  });
});

describe('食材の仕入れ記録 (2026-12-15)', () => {
  const BASE = { date: '2026-12-15', item: '米', qty: '5,000', cost: '2,500' };

  it('★ 書き手: 日付・食材・量・金額は必須、単位・仕入れ先・メモは書いたときだけ持つ', () => {
    expect(parseFoodPurchase({ ...BASE, unit: ' g ', supplier: '米穀店', note: '新米' })).toEqual({
      date: '2026-12-15', item: '米', qty: 5000, cost: 2500, unit: 'g', supplier: '米穀店', note: '新米',
    });
    expect(parseFoodPurchase(BASE)).toEqual({ date: '2026-12-15', item: '米', qty: 5000, cost: 2500 });
    expect(parseFoodPurchase({ ...BASE, cost: '0' }).cost).toBe(0);
  });

  it('★ 断る: 暦に無い日・空の食材・量 0・空の金額・長すぎる単位', () => {
    expect(() => parseFoodPurchase({ ...BASE, date: '2026-02-30' })).toThrow(new Error('仕入れた日は YYYY-MM-DD 形式で入力してください'));
    expect(() => parseFoodPurchase({ ...BASE, item: ' ' })).toThrow(new Error('食材の名前が未入力です'));
    // 「品の原価と仕入れ」の画面からは、食材と言わずに断る (欄の呼び名を渡す)。
    expect(() => parseFoodPurchase({ ...BASE, item: ' ' }, '品の名前')).toThrow(new Error('品の名前が未入力です'));
    expect(parseFoodPurchase(BASE, '品の名前')).toEqual(parseFoodPurchase(BASE));
    expect(() => parseFoodPurchase({ ...BASE, qty: '0' })).toThrow();
    expect(() => parseFoodPurchase({ ...BASE, cost: '' })).toThrow(new Error('金額が未入力です（0 なら 0 と入力してください）'));
    expect(parseFoodPurchase({ ...BASE, unit: 'x'.repeat(MAX_FOOD_UNIT_CHARS) }).unit).toHaveLength(MAX_FOOD_UNIT_CHARS);
    expect(() => parseFoodPurchase({ ...BASE, unit: 'x'.repeat(MAX_FOOD_UNIT_CHARS + 1) })).toThrow(new Error(`単位は ${MAX_FOOD_UNIT_CHARS} 文字以内で入力してください`));
  });

  it('★ いちばん新しい仕入れを、書いたとおりの名前で探す (読めない行は飛ばす・同じ日なら後の記録)', () => {
    const rows = [
      { date: '2026-12-01', item: '米', qty: 5000, cost: 2400, unit: 'g' },
      { date: '2026-12-10', item: '米', qty: 10000, cost: 5200 },
      { date: '2026-12-10', item: '米', qty: 2000, cost: 1100, unit: 'g' },
      { date: '2026-12-20', item: '米', qty: 0, cost: 9 },
      { date: 'bad', item: '米', qty: 1, cost: 1 },
      { date: '2026-12-30', item: '玄米', qty: 1, cost: 1 },
    ];
    expect(latestPurchaseOf(' 米 ', rows)).toEqual({ cost: 1100, qty: 2000, date: '2026-12-10', unit: 'g' });
    expect(latestPurchaseOf('こめ', rows)).toBeNull();
    expect(latestPurchaseOf('', rows)).toBeNull();
    expect(latestPurchaseOf('米', [{ date: '2026-12-01', item: '米', qty: 5, cost: -1 }])).toBeNull();
    expect(latestPurchaseOf('米', [{ date: '2026-12-01', item: '米', qty: 5, cost: 0 }])).toEqual({ cost: 0, qty: 5, date: '2026-12-01' });
  });

  it('★ 月ごとの合計は新しい月から。読めない行は数えず件数を返す', () => {
    const r = purchaseMonthTotals([
      { date: '2026-11-30', cost: 100 },
      { date: '2026-12-01', cost: 200 },
      { date: '2026-12-15', cost: 300.5 },
      { date: '2026-12-15', cost: 'x' },
      { date: '2026-13-01', cost: 1 },
      { date: '2026-12-02', cost: -1 },
    ]);
    expect(r.months).toEqual([
      { month: '2026-12', total: 500.5, count: 2 },
      { month: '2026-11', total: 100, count: 1 },
    ]);
    expect(r.unreadable).toBe(3);
  });
});
