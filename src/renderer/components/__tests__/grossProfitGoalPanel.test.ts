/** @vitest-environment jsdom */
/**
 * 粗利の目標の枠 (2026-12-09) —— 実物の部品を、今日を引数で渡して描く (日付に依る枝を固定して見る)。
 *
 * 計算と文は `shared/grossProfitGoal.ts` の検査が持つ。ここで見るのは**枠がそれを落とさず並べること**と、
 * 「次にやること」の入口が名乗った画面へ実際に移ること。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { GrossProfitGoalPanel } from '../GrossProfitGoalPanel';
import { DEFAULT_GROSS_PROFIT_GOAL_PARAMS, GOAL_DISCLAIMER, type GoalActualRow } from '../../../shared/grossProfitGoal';
import { onNavigate } from '../../navigate';
import { GOAL_PLAN_KEY } from '../../data/goalPlanStore';
import { HYDROPONICS_IMPORT_NOTE, type HydroponicsPlanSource } from '../../data/goalPlan';
import { SERVICES } from '../../services';

const ROWS: readonly GoalActualRow[] = [
  { period: '2027-01', revenue: 20_000_000, cogs: 12_000_000 },
  { period: '2027-02', revenue: 15_000_000, cogs: 8_000_000 },
];

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function render(props: {
  rows?: readonly GoalActualRow[];
  aov?: number | null;
  today: string;
  hydroponics?: HydroponicsPlanSource | null;
}): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(
      createElement(GrossProfitGoalPanel, {
        rows: props.rows ?? ROWS,
        aov: props.aov === undefined ? 50_000 : props.aov,
        params: DEFAULT_GROSS_PROFIT_GOAL_PARAMS,
        today: props.today,
        hydroponics: props.hydroponics ?? null,
      }),
    );
  });
}

const q = (sel: string): string | null => container.querySelector(sel)?.textContent ?? null;
const figure = (label: string): { value: string; sub: string | null } => {
  const el = Array.from(container.querySelectorAll('[data-goal-panel] div')).find((d) => d.firstElementChild?.textContent === label);
  if (el === undefined) throw new Error(`枠「${label}」が無い`);
  return { value: el.children[1]?.textContent ?? '', sub: el.children[2]?.textContent ?? null };
};

describe('★ 期間内 (3 月の半ば・実績 2 か月)', () => {
  it('状態・目安との差・5 つの数・月の表を並べる', async () => {
    await render({ today: '2027-03-15' });
    expect(container.querySelector('[data-goal-panel]')?.getAttribute('data-goal-panel')).toBe('running');
    expect(q('[data-goal-status]')).toBe('残り ¥35,000,000 を、残り 4 か月で —— 月あたり ¥8,750,000 の粗利が要ります。');
    expect(q('[data-goal-pace]')).toBe('先月までの目安 ¥16,666,667 に対して、¥1,666,667 不足しています。');
    expect(figure('粗利の累計')).toEqual({ value: '¥15,000,000', sub: '目標の 30.0%' });
    expect(figure('残り')).toEqual({ value: '¥35,000,000', sub: '残り 4 か月' });
    expect(figure('月あたりに要る粗利')).toEqual({ value: '¥8,750,000', sub: null });
    expect(figure('月あたりに要る売上高')).toEqual({ value: '¥20,416,667', sub: '実績の粗利率 42.9%' });
    expect(figure('月あたりに要る受注件数')).toEqual({ value: '409 件', sub: '平均受注単価 ¥50,000' });
    const rows = Array.from(container.querySelectorAll('[data-goal-month]')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent),
    );
    expect(rows).toEqual([
      ['2027-01', '¥8,000,000', '¥8,000,000'],
      ['2027-02', '¥7,000,000', '¥15,000,000'],
      ['2027-03', '未入力', '¥15,000,000'],
      ['2027-04', '未入力', '¥15,000,000'],
      ['2027-05', '未入力', '¥15,000,000'],
      ['2027-06', '未入力', '¥15,000,000'],
    ]);
    expect(q('[data-goal-missing]')).toBeNull();
    expect(q('[data-goal-blank]')).toBeNull();
    expect(container.textContent).toContain(GOAL_DISCLAIMER);
  });

  it('先月までに未入力の月が在れば、警告として名指しする', async () => {
    await render({ today: '2027-04-10' });
    const alert = container.querySelector('[data-goal-missing]');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toContain('実績が未入力の月が 1 か月あります (2027-03)');
  });

  it('売上の記録が無ければ、件数は「—」で理由を 1 つ言う', async () => {
    await render({ today: '2027-03-15', aov: null });
    expect(figure('月あたりに要る受注件数')).toEqual({ value: '—', sub: null });
    expect(q('[data-goal-blank="orders"]')).toBe('必要な受注件数は、売上集計に記録が入るか、見込みの単価を入れると算定します (単価で割ります)。');
    expect(q('[data-goal-blank="revenue"]')).toBeNull();
  });
});

describe('開始前・今日が読めない', () => {
  it('開始前 (実績なし): 月あたりは均等割り・売上高は「—」で理由を言い、目安との差は出さない', async () => {
    await render({ today: '2026-12-09', rows: [], aov: null });
    expect(container.querySelector('[data-goal-panel]')?.getAttribute('data-goal-panel')).toBe('before');
    // 状態の文と枠は同じ額を言う (どちらも切り上げ —— 足りない側へ丸めない)
    expect(q('[data-goal-status]')).toBe(
      '開始前です (2027-01 〜 2027-06)。残り ¥50,000,000 を、残り 6 か月で —— 月あたり ¥8,333,334 の粗利が要ります。',
    );
    expect(figure('月あたりに要る粗利').value).toBe('¥8,333,334');
    expect(figure('月あたりに要る売上高')).toEqual({ value: '—', sub: null });
    expect(q('[data-goal-blank="revenue"]')).toBe('必要な売上高は、期間内に粗利の実績が入るか、見込みの粗利率を入れると算定します (粗利率で割ります)。');
    expect(q('[data-goal-blank="orders"]')).toBeNull();
    expect(q('[data-goal-pace]')).toBeNull();
  });

  it('今日が暦に無い日付なら、枠ごと出さない (でっち上げた進み具合を刷らない)', async () => {
    await render({ today: 'bad' });
    expect(container.querySelector('[data-goal-panel]')).toBeNull();
    expect(container.textContent).toBe('');
  });
});

describe('★ 次にやること —— 入口は名乗った画面へ移る', () => {
  it('5 つの入口が、画面の名前 (SERVICES の名前そのもの) で並ぶ', async () => {
    await render({ today: '2027-03-15' });
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-goal-lever]'));
    const ids = buttons.map((b) => b.getAttribute('data-goal-lever'));
    expect(ids).toEqual(['sales', 'kpi', 'funding', 'claims', 'settings']);
    for (const b of buttons) {
      const def = SERVICES.find((s) => s.id === b.getAttribute('data-goal-lever'));
      expect(def, b.getAttribute('data-goal-lever') ?? '').toBeDefined();
      expect(b.textContent).toBe(def!.label);
    }
  });

  it('押すと、その画面へ移る指示が出る', async () => {
    const seen: string[] = [];
    const off = onNavigate((t) => seen.push(t));
    try {
      await render({ today: '2027-03-15' });
      for (const b of Array.from(container.querySelectorAll<HTMLButtonElement>('[data-goal-lever]'))) {
        await act(async () => b.click());
      }
      expect(seen).toEqual(['sales', 'kpi', 'funding', 'claims', 'settings']);
    } finally {
      off();
    }
  });
});

describe('★ 開業前の見込み (後から入れられる)', () => {
  const input = (sel: string): HTMLInputElement => {
    const el = container.querySelector<HTMLInputElement>(sel);
    if (el === null) throw new Error(`欄 ${sel} が無い`);
    return el;
  };
  const byLabel = (label: string): HTMLInputElement => input(`[data-goal-plan] input[aria-label="${label}"]`);
  async function type(el: HTMLInputElement, value: string): Promise<void> {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  const button = (sel: string): HTMLButtonElement => {
    const el = container.querySelector<HTMLButtonElement>(sel);
    if (el === null) throw new Error(`ボタン ${sel} が無い`);
    return el;
  };
  const stored = (): unknown => JSON.parse(localStorage.getItem(GOAL_PLAN_KEY) ?? 'null');

  it('入れていない間は「まだ入れていません」と言い、逆算は空のまま・消すは押せない・試算が無ければ取り込みも出さない', async () => {
    await render({ rows: [], aov: null, today: '2026-12-11' });
    expect(q('[data-goal-plan]')).toContain('開業前の見込み (後から入れられます) —— まだ入れていません');
    expect(figure('月あたりに要る売上高').value).toBe('—');
    expect(button('[data-goal-plan-clear]').disabled).toBe(true);
    expect(container.querySelector('[data-goal-plan-hydroponics]')).toBeNull();
    expect(container.querySelector('[data-goal-plan-reach]')).toBeNull();
    expect(q('[data-goal-plan]')).toContain('期間 (開始の年・月と、何か月か) と目標額は、設定の数値パラメータで変えられます。');
  });

  it('入れて保存すると、端末に残り、見込みで逆算して「見込み」と名乗る。届くかも言う', async () => {
    await render({ rows: [], aov: null, today: '2026-12-11' });
    await type(byLabel('業種 (メモ)'), '水耕栽培');
    await type(byLabel('見込みの粗利率 (%)'), '40');
    await type(byLabel('見込みの単価 (円・1 件あたりの売上)'), '5,000');
    await type(byLabel('見込みの月の粗利 (円)'), '8000000');
    await act(async () => button('[data-goal-plan-save]').click());
    expect(q('[data-goal-plan-message]')).toBe('見込みを保存しました。');
    expect(stored()).toEqual({ industry: '水耕栽培', marginPct: 40, unitPrice: 5_000, monthlyGross: 8_000_000 });
    expect(q('[data-goal-industry]')).toBe(' (業種: 水耕栽培)');
    expect(figure('月あたりに要る売上高')).toEqual({ value: '¥20,833,334', sub: '見込みの粗利率 40.0% (実績が入ると実績を使います)' });
    expect(figure('月あたりに要る受注件数')).toEqual({ value: '4,167 件', sub: '見込みの単価 ¥5,000 (売上集計に記録が入ると実績を使います)' });
    expect(q('[data-goal-plan-reach]')).toBe('見込みの月の粗利 ¥8,000,000 では、月あたりに要る ¥8,333,334 に ¥333,334 足りません。');
    expect(container.querySelector('[data-goal-blank]')).toBeNull();
  });

  it('保存した見込みは、描き直しても読み戻す (欄にも入っている)', async () => {
    localStorage.setItem(GOAL_PLAN_KEY, JSON.stringify({ industry: '小売', marginPct: 30, unitPrice: null, monthlyGross: null }));
    await render({ rows: [], aov: null, today: '2026-12-11' });
    expect(byLabel('業種 (メモ)').value).toBe('小売');
    expect(byLabel('見込みの粗利率 (%)').value).toBe('30');
    expect(byLabel('見込みの単価 (円・1 件あたりの売上)').value).toBe('');
    expect(figure('月あたりに要る売上高').sub).toBe('見込みの粗利率 30.0% (実績が入ると実績を使います)');
    // 単価は入れていないので、件数は空で理由を言う。
    expect(q('[data-goal-blank="orders"]')).toBe('必要な受注件数は、売上集計に記録が入るか、見込みの単価を入れると算定します (単価で割ります)。');
  });

  it('⛔ の欄が在れば保存できない (押せず、理由を並べ、端末には書かない)', async () => {
    await render({ rows: [], aov: null, today: '2026-12-11' });
    await type(byLabel('見込みの粗利率 (%)'), '120');
    expect(button('[data-goal-plan-save]').disabled).toBe(true);
    expect(q('[data-goal-plan-refusals]')).toContain('見込みの粗利率 (%): 100 % 以下で入力してください（現在 120）。直すまで保存できません。');
    await act(async () => button('[data-goal-plan-save]').click());
    expect(localStorage.getItem(GOAL_PLAN_KEY)).toBeNull();
  });

  it('見込みを消すと、端末の値も欄も空になり、逆算も空へ戻る', async () => {
    localStorage.setItem(GOAL_PLAN_KEY, JSON.stringify({ industry: '小売', marginPct: 30, unitPrice: 2_000, monthlyGross: 1_000 }));
    await render({ rows: [], aov: null, today: '2026-12-11' });
    await act(async () => button('[data-goal-plan-clear]').click());
    expect(q('[data-goal-plan-message]')).toBe('見込みを消しました。');
    expect(stored()).toEqual({ industry: null, marginPct: null, unitPrice: null, monthlyGross: null });
    expect(byLabel('業種 (メモ)').value).toBe('');
    expect(figure('月あたりに要る売上高').value).toBe('—');
    expect(container.querySelector('[data-goal-industry]')).toBeNull();
  });

  const HYDRO = { unitPriceYen: 150, shippedPlantsPerMonth: 88_478, revenue: 13_271_713, cogs: 1_500_000, operatingProfit: 7_867_586 };

  it('★ 水耕栽培の試算から入れる: 売上原価の数え方を 2 つ並べ、押した側だけが欄に入る (保存を押すまで使わない)', async () => {
    await render({ rows: [], aov: null, today: '2026-12-11', hydroponics: HYDRO });
    expect(q('[data-goal-plan]')).toContain(HYDROPONICS_IMPORT_NOTE);
    expect(button('[data-goal-plan-hydroponics="all-costs"]').textContent).toBe(
      '水耕栽培の試算から入れる: 費用を全部、売上原価に (月の粗利 ¥7,867,586)',
    );
    expect(button('[data-goal-plan-hydroponics="materials-only"]').textContent).toBe(
      '水耕栽培の試算から入れる: 売上原価は種・培養液・包装だけ (月の粗利 ¥11,771,713)',
    );
    await act(async () => button('[data-goal-plan-hydroponics="all-costs"]').click());
    expect(byLabel('業種 (メモ)').value).toBe('水耕栽培 (植物工場)');
    expect(byLabel('見込みの粗利率 (%)').value).toBe('59.3');
    expect(byLabel('見込みの単価 (円・1 件あたりの売上)').value).toBe('150');
    expect(byLabel('見込みの月の粗利 (円)').value).toBe('7867586');
    expect(q('[data-goal-plan-message]')).toBe('水耕栽培の試算の数字を欄に入れました (費用を全部、売上原価に)。保存を押すと使います。');
    expect(localStorage.getItem(GOAL_PLAN_KEY)).toBeNull();
    expect(container.querySelector('[data-goal-plan-reach]')).toBeNull();
    await act(async () => button('[data-goal-plan-save]').click());
    expect(q('[data-goal-plan-reach]')).toBe('見込みの月の粗利 ¥7,867,586 では、月あたりに要る ¥8,333,334 に ¥465,748 足りません。');
    // 単価が試算の 1 株の値段なので、件数は出荷株数として読み、試算の出荷能力と比べる。
    expect(figure('月あたりに要る出荷株数').value).toBe('93,686 株');
    expect(q('[data-goal-capacity]')).toBe(
      '試算の出荷は月 88,478 株 —— 要る 93,686 株に 5,208 株足りません (設備を増やすか、単価か粗利率を上げる必要があります)。',
    );
  });

  it('★ 種・培養液・包装だけを売上原価にすると、同じ試算で目標に届く', async () => {
    await render({ rows: [], aov: null, today: '2026-12-11', hydroponics: HYDRO });
    await act(async () => button('[data-goal-plan-hydroponics="materials-only"]').click());
    expect(byLabel('見込みの粗利率 (%)').value).toBe('88.7');
    expect(byLabel('見込みの月の粗利 (円)').value).toBe('11771713');
    expect(q('[data-goal-plan-message]')).toBe('水耕栽培の試算の数字を欄に入れました (売上原価は種・培養液・包装だけ)。保存を押すと使います。');
    await act(async () => button('[data-goal-plan-save]').click());
    expect(q('[data-goal-plan-reach]')).toBe('見込みの月の粗利 ¥11,771,713 なら、月あたりに要る ¥8,333,334 に届きます (月 ¥3,438,379 の余裕)。');
    // 8,333,333.3… ÷ 88.7% ÷ 150 円 = 62,633.1… → 62,634 株 (切り上げ) —— 試算の出荷で足りる。
    expect(figure('月あたりに要る出荷株数').value).toBe('62,634 株');
    expect(q('[data-goal-capacity]')).toBe('試算の出荷は月 88,478 株 —— 要る 62,634 株に届きます (月 25,844 株の余裕)。');
  });

  it('対照: 単価を試算と違う値へ直すと、件数は「件」のまま・出荷能力と比べない', async () => {
    await render({ rows: [], aov: null, today: '2026-12-11', hydroponics: HYDRO });
    await act(async () => button('[data-goal-plan-hydroponics="all-costs"]').click());
    await type(byLabel('見込みの単価 (円・1 件あたりの売上)'), '200');
    await act(async () => button('[data-goal-plan-save]').click());
    expect(figure('月あたりに要る受注件数').value).not.toBe('—');
    expect(figure('月あたりに要る受注件数').value).toMatch(/ 件$/);
    expect(container.querySelector('[data-goal-capacity]')).toBeNull();
  });

  it('実績が入れば、見込みを入れていても実績を使う (枠の小さな字が「実績」を名乗る)', async () => {
    localStorage.setItem(GOAL_PLAN_KEY, JSON.stringify({ industry: null, marginPct: 90, unitPrice: 1_000, monthlyGross: null }));
    await render({ today: '2027-03-15' });
    expect(figure('月あたりに要る売上高').sub).toMatch(/^実績の粗利率 /);
    expect(figure('月あたりに要る受注件数').sub).toBe('平均受注単価 ¥50,000');
  });

  it('保存領域が読めないときは、その理由を言う (見込みは入れていない扱い)', async () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function () {
      throw new DOMException('denied', 'SecurityError');
    };
    try {
      await render({ rows: [], aov: null, today: '2026-12-11' });
    } finally {
      Storage.prototype.getItem = original;
    }
    expect(container.querySelector('[data-goal-plan-unreadable]')).not.toBeNull();
    expect(q('[data-goal-plan]')).toContain('まだ入れていません');
  });
});

describe('★ 畳んだ節 (月ごとの表・開業前の見込み)', () => {
  it('月ごとの表は畳んで出し、見出しの件数は表の行の数と同じ', async () => {
    await render({ today: '2027-03-15' });
    const d = container.querySelector<HTMLDetailsElement>('details[data-goal-months]');
    expect(d).not.toBeNull();
    expect(d!.open).toBe(false);
    const n = d!.querySelectorAll('[data-goal-month]').length;
    expect(n).toBeGreaterThan(1);
    expect(d!.querySelector('summary')?.textContent).toBe(`月ごとの粗利を見る（${n} か月）`);
  });

  it('見込みは何も無ければ畳み、入れていないことを見出しが言う', async () => {
    await render({ today: '2027-03-15' });
    const d = container.querySelector<HTMLDetailsElement>('details[data-goal-plan-fold]');
    expect(d!.open).toBe(false);
    expect(d!.querySelector('summary')?.textContent).toBe('開業前の見込みを入れる（まだ入れていません）');
    expect(d!.querySelector('[data-goal-plan-save]')).not.toBeNull();
  });

  it('見込みが入っていれば見出しは「見る・直す」', async () => {
    localStorage.setItem(GOAL_PLAN_KEY, JSON.stringify({ industry: null, marginPct: 40, unitPrice: 5_000, monthlyGross: null }));
    await render({ today: '2027-03-15' });
    expect(container.querySelector('details[data-goal-plan-fold] summary')?.textContent).toBe('開業前の見込みを見る・直す');
  });

  it('保存領域が読めないときは、畳まずに開いて理由を見せる', async () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function () {
      throw new DOMException('denied', 'SecurityError');
    };
    try {
      await render({ rows: [], aov: null, today: '2026-12-11' });
    } finally {
      Storage.prototype.getItem = original;
    }
    expect(container.querySelector<HTMLDetailsElement>('details[data-goal-plan-fold]')!.open).toBe(true);
  });
});

describe('★ 見込みの畳みは、断りが消えても閉じない (閉じるのは利用者だけ)', () => {
  it('誤った値で開いた畳みは、直した後も開いたまま', async () => {
    await render({ today: '2027-03-15' });
    const fold = (): HTMLDetailsElement => container.querySelector<HTMLDetailsElement>('details[data-goal-plan-fold]')!;
    expect(fold().open).toBe(false);
    const input = (): HTMLInputElement => {
      const el = Array.from(container.querySelectorAll<HTMLInputElement>('[data-goal-plan] input')).find(
        (i) => i.getAttribute('aria-label')?.startsWith('見込みの粗利率') === true,
      );
      if (el === undefined) throw new Error('見込みの粗利率の欄が無い');
      return el;
    };
    const setNative = (el: HTMLInputElement, v: string): void => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => setNative(input(), '-5'));
    expect(container.querySelector('[data-goal-plan-refusals]')).not.toBeNull();
    expect(fold().open).toBe(true);
    await act(async () => setNative(input(), '40'));
    expect(container.querySelector('[data-goal-plan-refusals]')).toBeNull();
    expect(fold().open).toBe(true);
  });
});
