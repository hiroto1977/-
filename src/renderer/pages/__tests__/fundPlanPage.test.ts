/** @vitest-environment jsdom */
/**
 * 3 年の資金計画の画面 (2026-12-30)。実物の画面を描き、実際に打って押して、保管層と画面の両方を見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FundPlanPage } from '../FundPlanPage';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { FUND_PLAN_COLLECTION, FUND_PLAN_EXAMPLE, FUND_PLAN_NUMBER_KEYS, type FundPlan } from '../../data/fundPlan';
import { GOAL_MIX_KEY, GOAL_SPREAD_KEY } from '../../data/fundGoalMixStore';
import { PARAMETER_OVERRIDES_COLLECTION } from '../../data/parameterOverrides';
import { FUND_PLAN_NOTES, FUND_PLAN_SCENARIOS } from '../../../shared/fundPlanGuide';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const all = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(sel));
const text = (sel: string): string => q(sel)?.textContent ?? '';

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(FundPlanPage)));
  await settleUntil(() => q('[data-fund-save]') !== null, '欄が開く');
}

async function click(sel: string): Promise<void> {
  const el = q(sel);
  if (el === null) throw new Error(`${sel} が無い`);
  await act(async () => el.click());
}

async function set(label: string, value: string): Promise<void> {
  const el = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`);
  if (el === null) throw new Error(`欄「${label}」が無い`);
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

const stored = async (): Promise<readonly FundPlan[]> => (await getRecordStore().list<FundPlan>(FUND_PLAN_COLLECTION)).map((r) => r.data);
const seedPlan = (over: Partial<FundPlan> = {}) => getRecordStore().insert(FUND_PLAN_COLLECTION, { ...FUND_PLAN_EXAMPLE, ...over });
const save = () => q('[data-fund-save]') as HTMLButtonElement;

describe('入れて、見る', () => {
  it('空なら数字を出さず、保存もできない。例を入れると、その場で現金が出る (保存はしない)', async () => {
    await mount();
    expect(q('[data-fund-waiting]')).not.toBeNull();
    expect(q('[data-fund-summary]')).toBeNull();
    expect(save().disabled).toBe(true);
    await click('[data-fund-example]');
    expect(q('[data-fund-example]')).toBeNull();
    expect(all('[data-fund-year-end]').map((e) => e.textContent)).toEqual(['384万円', '477万円', '553万円']);
    expect(text('[data-fund-lowest]')).toBe('351万円');
    expect(q('[data-fund-ok]')).not.toBeNull();
    expect(all('[data-fund-bar="ok"]')).toHaveLength(36);
    expect(await stored()).toHaveLength(0);
  });

  it('欄は全部の鍵を 1 つずつ持ち、打つと数字が変わる', async () => {
    await seedPlan();
    await mount();
    // 輪の面の実績の欄 (5 つ) は、計画の欄に数えない。
    // 目標の額の欄 (1 つ) も、計画の欄に数えない。
    expect(all('[data-guard]').filter((e) => e.closest('[data-fund-cycle], [data-fund-goal-input]') === null)).toHaveLength(FUND_PLAN_NUMBER_KEYS.length);
    await set('自己資金 (万円)', '1,500');
    expect(text('[data-fund-lowest]')).toBe('1,351万円');
    await set('1 か月目 (開業の月)', '2027-04');
    expect(text('[data-fund-month="1"]')).toContain('2027/4');
    expect(text('[data-fund-summary]')).toContain('いちばん少ないとき (2027/10)');
  });

  it('保存すると端末に残り、開き直しても同じ欄が開く', async () => {
    await mount();
    await click('[data-fund-example]');
    await set('人件費 2年目', '610');
    await set('2年目の消費税', 'exempt');
    await click('[data-fund-save]');
    await settleUntil(() => q('[data-fund-saved]') !== null, '保存の知らせ');
    expect(await stored()).toEqual([{ ...FUND_PLAN_EXAMPLE, labor2: 610, tax2: 'exempt' }]);
    await act(async () => root!.unmount());
    await mount();
    expect(q('[aria-label="人件費 2年目"]')).toHaveProperty('value', '610');
    expect(q('[aria-label="2年目の消費税"]')).toHaveProperty('value', 'exempt');
    // 打ち直すと「保存しました」は消える
    await set('人件費 2年目', '620');
    await click('[data-fund-save]');
    await settleUntil(() => q('[data-fund-saved]') !== null, '保存の知らせ');
    await set('人件費 2年目', '630');
    expect(q('[data-fund-saved]')).toBeNull();
  });

  it('読めない数・マイナスは、保存も計算も止めて、欄の名前を言う', async () => {
    await seedPlan();
    await mount();
    await set('人件費 1年目', '-5');
    expect(save().disabled).toBe(true);
    expect(text('[data-refused-fields]')).toContain('人件費 1年目');
    expect(q('[data-fund-summary]')).toBeNull();
    await set('人件費 1年目', '480万');
    expect(save().disabled).toBe(true);
    await set('人件費 1年目', '480');
    expect(save().disabled).toBe(false);
    expect(q('[data-fund-summary]')).not.toBeNull();
  });

  it('別の画面が先に保存していたら上書きせず、保存した内容を読み込める', async () => {
    await seedPlan();
    await mount();
    await set('借入 (万円)', '900');
    await act(async () => void (await seedPlan({ loan: 111 })));
    await click('[data-fund-save]');
    await settleUntil(() => container.textContent!.includes('資金計画の入力'), '断りの文');
    expect(q('[data-fund-saved]')).toBeNull();
    expect((await stored()).map((p) => p.loan).sort()).toEqual([111, 700]);
    const load = all('button').find((b) => b.textContent!.includes('読み込む'))!;
    await act(async () => load.click());
    expect(q('[aria-label="借入 (万円)"]')).toHaveProperty('value', '111');
  });

  it('簡易課税を選んだ年が在るときだけ、業種を選べる', async () => {
    await seedPlan();
    await mount();
    expect(q('[aria-label="簡易課税の業種"]')).toBeNull();
    await set('3年目の消費税', 'simplified');
    const before = text('[data-fund-year-row="vat"]');
    await set('簡易課税の業種', '90');
    expect(text('[data-fund-year-row="vat"]')).not.toBe(before);
  });
});

describe('もし、こうなったら', () => {
  it('選ぶと上の数字が変わり、計画の欄と比べる表は変わらない', async () => {
    await seedPlan();
    await mount();
    const compare = text('[data-fund-compare]');
    expect(all('[data-fund-compare-row]')).toHaveLength(FUND_PLAN_SCENARIOS.length);
    expect(text('[data-fund-compare-row="plan"]')).toBe('計画どおり3517か月目553');
    await set('売上は計画の何パーセントか', '80');
    await set('売上の代金が入る月', '1');
    await set('開業の遅れ', '3');
    expect(text('[data-fund-lowest]')).toBe('△448万円');
    expect(text('[data-fund-compare-row="mixed"]')).toContain('△44836か月目△448');
    expect(all('[data-fund-bar="short"]')).toHaveLength(27);
    expect(q('[data-fund-ok]')).toBeNull();
    expect(text('[data-fund-advice-row="short"]')).toContain('10か月目に現金が足りなくなります');
    // 困ることだけを赤くする (気をつける所の、悪い話でない行は赤くしない)
    expect(q('[data-fund-advice-row="short"]')!.style.color).toBe('var(--danger)');
    expect(q('[data-fund-lowest] span')!.style.color).toBe('var(--danger)');
    // 売上の割合だけを戻しても、ほかの 2 つは選んだまま
    await set('売上は計画の何パーセントか', '100');
    expect(q('[aria-label="売上の代金が入る月"]')).toHaveProperty('value', '1');
    expect(q('[aria-label="開業の遅れ"]')).toHaveProperty('value', '3');
    expect(text('[data-fund-compare]')).toBe(compare);
    expect(q('[aria-label="自己資金 (万円)"]')).toHaveProperty('value', '500');
  });

  it('月の表は 12 行ずつで、年を選んで切り替える', async () => {
    await seedPlan();
    await mount();
    expect(all('[data-fund-month]').map((e) => e.dataset.fundMonth)).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 1)));
    const third = all('[aria-label="見る年"] button')[2]!;
    await act(async () => third.click());
    expect(third.getAttribute('aria-pressed')).toBe('true');
    expect(all('[data-fund-month]').map((e) => e.dataset.fundMonth)[0]).toBe('25');
    // 32 か月目: 入るお金・出ていく物・返済と利息と途中の消費税・月末
    expect(all('[data-fund-month="32"] td').map((e) => e.textContent)).toEqual(['32か月目', '179', '△153', '△42', '466']);
    // 出ていくお金は △ だけで、赤くしない (赤は困ることの印)
    expect(all('[data-fund-month="32"] td span').map((e) => e.style.color)).toEqual(['', '', '', '']);
  });
});

describe('紙と前提', () => {
  it('紙には 36 か月の内訳と前提が載り、「もし」を選んでいればそれも書く。戻ると元の画面', async () => {
    await seedPlan();
    await mount();
    await set('売上は計画の何パーセントか', '90');
    await click('[data-fund-sheet-open]');
    expect(all('[data-fund-sheet-months] tbody tr')).toHaveLength(36);
    expect(text('.bank-sheet-sub')).toContain('売上 90%・入金 0 か月遅れ・開業 0 か月遅れ');
    for (const n of FUND_PLAN_NOTES) expect(text('.bank-sheet')).toContain(n);
    // 紙を見ている間、計画の欄は隠れる (紙と 2 枚重ねて刷らない)
    expect(q('[data-fund-save]')!.closest('[hidden]')).not.toBeNull();
    const first = all('[data-fund-sheet-months] tbody tr')[0]!;
    expect([...first.querySelectorAll('td')].map((e) => e.textContent)).toHaveLength(12);
    await click('[data-fund-sheet-close]');
    expect(q('[data-fund-sheet]')).toBeNull();
  });

  it('紙に、決めた目標と、届くかが載る (決めていなければ、節ごと無い)', async () => {
    await seedPlan();
    await mount();
    await click('[data-fund-sheet-open]');
    expect(q('[data-fund-sheet-goals]')).toBeNull();
    await click('[data-fund-sheet-close]');
    await set('目標の額 (万円)', '500');
    await set('もう 1 つの目標の額 (万円)', '300');
    await click('[data-fund-sheet-open]');
    expect(all('[data-fund-sheet-goals] tbody tr').map((tr) => [...tr.querySelectorAll('td')].map((e) => e.textContent))).toEqual([
      ['3年目の終わりの現金', '500', '553', '届く'],
      ['3年目の利益 (税金を引いた後)', '300', '89', '211 万円足りない'],
    ]);
  });

  it('★ 保存した計画と実績は、選んだときだけ紙に載る (記録が無ければ、選ぶ欄も無い)', async () => {
    await seedPlan();
    await mount();
    await click('[data-fund-sheet-open]');
    expect(q('[data-fund-sheet-cycle-pick]')).toBeNull();
    await click('[data-fund-sheet-close]');
    await getRecordStore().insert('fund-plan-cycle', {
      months: [
        { t: 1, sales: 64, cost: null, labor: null, other: null, balance: 300, cause: '雨が多かった', action: '持ち帰りを試す', done: true },
        { t: 2, sales: 90, cost: null, labor: null, other: null, balance: null, cause: '', action: '', done: false },
      ],
    });
    // 「もし」を選んでいても、実績と比べるのは計画どおりの数字。
    await set('売上は計画の何パーセントか', '80');
    await click('[data-fund-sheet-open]');
    await settleUntil(() => q('[data-fund-sheet-cycle-pick]') !== null, '実績を載せる欄');
    expect(q('[data-fund-sheet-cycle]')).toBeNull();
    await click('[data-fund-sheet-cycle-pick]');
    const cells = (sel: string): (string | null)[] => [...q(sel)!.querySelectorAll('td')].map((e) => e.textContent);
    expect(cells('[data-fund-sheet-cycle-row="1"]')).toEqual(['1か月目', '81', '64', '28', '―', '40', '―', '25', '―', '386', '300']);
    expect(all('[data-fund-sheet-cycle-row]')).toHaveLength(2);
    expect(cells('[data-fund-sheet-cycle-total]')).toEqual(['入れた月の計', '165', '154', '―', '―', '―', '―', '―', '―', '―', '―']);
    expect(all('[data-fund-sheet-cycle] li').map((e) => e.textContent)).toEqual(['1か月目: 理由「雨が多かった」・やる事「持ち帰りを試す」(やった)']);
    await click('[data-fund-sheet-cycle-pick]');
    expect(q('[data-fund-sheet-cycle]')).toBeNull();
  });

  it('紙の各行は、入る・出るを足すと増減になる', async () => {
    await seedPlan({ growth: 'flat' });
    await mount();
    await click('[data-fund-sheet-open]');
    for (const tr of all('[data-fund-sheet-months] tbody tr')) {
      const v = [...tr.querySelectorAll('td')].slice(1).map((e) => Number(e.textContent!.replace('△', '-').replace(/,/g, '')));
      const change = v.slice(1, 9).reduce((a, b) => a + b, 0);
      expect(Math.abs(change - v[9]!)).toBeLessThanOrEqual(5); // 四捨五入のずれ
    }
  });

  it('紙の「投資」は消費税の掛かる物と掛からない物の合計で、利息と消費税は出ていく向きで載る', async () => {
    await seedPlan({ investUntaxed: 123, investTaxed: 400 });
    await mount();
    expect(all('[data-fund-year-row="vat"] td').map((e) => e.textContent).slice(1)).toEqual(['△4', '△65', '△85']);
    await click('[data-fund-sheet-open]');
    expect(all('.bank-meta td').map((e) => e.textContent)[2]).toBe('523');
    const head = all('[data-fund-sheet-months] th').map((e) => e.textContent);
    const row = [...all('[data-fund-sheet-months] tbody tr')[0]!.querySelectorAll('td')].map((e) => e.textContent!);
    expect(row[head.indexOf('利息')]).toMatch(/^△[1-9]/);
  });

  it('棒の高さは 0 の線からの長さで、いちばん多い月がいちばん長い', async () => {
    await seedPlan();
    await mount();
    await set('売上は計画の何パーセントか', '70');
    const bars = all('[data-fund-bar]').map((e) => ({ y: Number(e.getAttribute('y')), h: Number(e.getAttribute('height')), short: e.dataset.fundBar === 'short' }));
    const line = Number(container.querySelector('[data-fund-chart] line')!.getAttribute('y1'));
    expect(bars.some((b) => b.short) && bars.some((b) => !b.short)).toBe(true);
    for (const b of bars.filter((x) => x.h > 1)) expect(b.short ? b.y : b.y + b.h).toBeCloseTo(line, 6);
  });

  it('前提の文が画面にも出る', async () => {
    await mount();
    expect(all('[data-fund-notes] li').map((e) => e.textContent)).toEqual(FUND_PLAN_NOTES);
  });

  it('★ 法人税の途中の納付の境目は、設定の数値パラメータで動く', async () => {
    await seedPlan({ salesReduced1: 3000 });
    await mount();
    const at20 = async () => {
      await act(async () => all('[aria-label="見る年"] button')[1]!.click());
      return text('[data-fund-month="20"]');
    };
    const before = await at20();
    await act(async () => void (await getRecordStore().insert(PARAMETER_OVERRIDES_COLLECTION, { values: { 'fundPlan.corporateInterimLine': 100_000_000 } })));
    await settleUntil(() => text('[data-fund-month="20"]') !== before, '20 か月目の税金が変わる');
  });
});

describe('計画と実績の輪 (PDCA / OODA)', () => {
  const planCell = (item: string): string => q(`[data-cycle-gap="${item}"]`)!.querySelectorAll('td')[1]!.textContent ?? '';

  it('計画が空の間は出さず、数字を入れると出る', async () => {
    await mount();
    expect(q('[data-fund-cycle]')).toBeNull();
    await click('[data-fund-example]');
    await settleUntil(() => q('[data-cycle-save]') !== null, '輪の欄が開く');
    expect(all('[data-cycle-chart]')).toHaveLength(4);
    expect(text('[data-cycle-summary]')).toContain('1か月目の輪は、PDCA の「実行」の段です。');
  });

  it('★ 比べる相手は計画どおりの数字 (「もし」を選んでも変わらない)・計画を直すと変わる', async () => {
    await seedPlan();
    await mount();
    await settleUntil(() => q('[data-cycle-save]') !== null, '輪の欄が開く');
    const before = planCell('sales');
    expect(Number(before)).toBeGreaterThan(0);
    await set('売上は計画の何パーセントか', '50');
    expect(planCell('sales')).toBe(before);
    await set('軽減の売上 1年目', '1200');
    expect(planCell('sales')).not.toBe(before);
  });

  it('1 か月目の年月を入れると、輪の月も年月で呼ぶ', async () => {
    await seedPlan({ start: '2027-04' });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 7, 10));
    try {
      await mount();
      await settleUntil(() => q('[data-cycle-save]') !== null, '輪の欄が開く');
      expect(text('[data-cycle-summary]')).toContain('2027年7月の輪は、');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('3年後の目標から逆算する', () => {
  const field = (label: string): HTMLInputElement => container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;

  it('目標を入れていなければ、逆算の節は出ない。入れると、いまの計画との差と 5 つの道が出る', async () => {
    await seedPlan();
    await mount();
    expect(q('[data-fund-goal]')).toBeNull();
    await set('目標の額 (万円)', '1000');
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の終わりの現金は 553 万円です。目標の 1,000 万円まで、あと 447 万円です。');
    expect(all('[data-goal-route]').map((e) => `${e.dataset.goalRoute}:${e.dataset.goalReachable}`)).toEqual(['sales:yes', 'costs:yes', 'rate:yes', 'both:yes', 'funds:yes']);
    expect(text('[data-goal-route="funds"]')).toContain('自己資金を 447 万円足します');
  });

  it('★ 道を選んで欄に入れると、計画の欄と下の数字が変わり、目標に届く (保存はまだ)', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '1000');
    await click('[data-goal-apply="funds"]');
    expect(field('自己資金 (万円)').value).toBe('947');
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の終わりの現金は 1,000 万円です。目標の 1,000 万円に届いています。');
    expect(q('[data-goal-route]')).toBeNull();
    expect(all('[data-fund-year-end]')[2]!.textContent).toBe('1,000万円');
    expect((await stored())[0]!.own).toBe(500);
    await click('[data-fund-save]');
    await settleUntil(() => q('[data-fund-saved]') !== null, '保存の知らせ');
    expect((await stored())[0]).toMatchObject({ own: 947, goal: 1000, goalKind: 'cash' });
  });

  it('売上の道を入れると、売上の 6 つの欄だけが変わる', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '1000');
    await click('[data-goal-apply="sales"]');
    expect([field('軽減の売上 1年目').value, field('標準の売上 3年目').value, field('人件費 1年目').value]).toEqual(['697', '1162', '480']);
  });

  it('★ 輪の「いまの調子」から逆算した道を欄に入れると、計画の欄が変わり、計画は目標に届く (保存はまだ)', async () => {
    await seedPlan({ goalKind: 'profit', goal: 300 });
    await mount();
    await settleUntil(() => q('[data-cycle-save]') !== null, '輪の欄が開く');
    // 1 か月目の計画は 売上 80.9・仕入れ 28.3・人件費 40・経費 25。売上 8 割・仕入れ 9.2 割・人件費 1.1 倍・経費 0.95 倍の実績を入れる。
    await set('売上の実績 (万円)', '64.72');
    await set('仕入れの実績 (万円)', '26.05');
    await set('人件費の実績 (万円)', '44');
    await set('経費の実績 (万円)', '23.75');
    expect(q('[data-goal-track-applied]')).toBeNull();
    await click('[data-goal-track-apply-route="sales"]');
    expect(['軽減の売上 1年目', '標準の売上 3年目', '人件費 2年目', '経費 2年目', '原価率 (仕入れ ÷ 売上・%)'].map((l) => field(l).value)).toEqual(['846', '1410', '660', '314', '40.25']);
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の利益は 300 万円です。目標の 300 万円に届いています。');
    expect(text('[data-goal-track-applied]')).toContain('上の計画の欄に入れました。');
    // 保存するまで、端末の計画は変わらない。
    expect((await stored())[0]).toMatchObject({ salesReduced1: 600, costPct: 35 });
    // 欄の数字をその後に変えたら、入れたとは言わない。
    await set('自己資金 (万円)', '501');
    expect(q('[data-goal-track-applied]')).toBeNull();
  });

  it('混ぜる道を入れると、売上の欄が増え、人件費と経費の欄が減る', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '1000');
    expect(text('[data-goal-route="both"] h4')).toBe('売上を増やし、費用も減らす');
    await click('[data-goal-apply="both"]');
    expect([field('軽減の売上 1年目').value, field('標準の売上 3年目').value, field('人件費 1年目').value, field('経費 3年目').value]).toEqual(['652', '1086', '439', '329']);
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の終わりの現金は 1,000 万円です。目標の 1,000 万円に届いています。');
  });

  it('★ 年ごとの動かし方を「2年目から」にすると、1年目の数字を変えずに届く数字に変わり、欄へ入れられる', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '1000');
    const spread = (): HTMLSelectElement => q('[data-goal-spread]') as HTMLSelectElement;
    expect(spread().value).toBe('even');
    const before = [field('標準の売上 1年目').value, field('標準の売上 3年目').value];
    await act(async () => {
      spread().value = 'later';
      spread().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(text('[data-goal-route="sales"]')).toContain('1年目 変えない');
    await click('[data-goal-apply="sales"]');
    expect(field('標準の売上 1年目').value).toBe(before[0]);
    expect(Number(field('標準の売上 3年目').value)).toBeGreaterThan(Number(before[1]));
    expect(text('[data-goal-headline]')).toContain('届いています');
  });

  it('★ 年ごとの強さを自分で決めると、その年だけ動かさない数字に変わり、端末に残る。どの年も変えないと、そう言う', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '1000');
    expect(q('[data-goal-weights]')).toBeNull();
    await set('年ごとの動かし方', 'own');
    expect(q('[data-goal-still]')).toBeNull();
    const weight = (y: number): string => (q(`[data-goal-weight="${y}"]`) as HTMLSelectElement).value;
    expect([weight(1), weight(2), weight(3)]).toEqual(['4', '4', '4']);
    await set('1年目の動かす強さ', '0');
    await set('2年目の動かす強さ', '2');
    expect([weight(1), weight(2), weight(3)]).toEqual(['0', '2', '4']);
    expect(localStorage.getItem(GOAL_SPREAD_KEY)).toBe('own:0-2-4');
    expect(text('[data-goal-route="sales"]')).toContain('1年目 変えない');
    await set('2年目の動かす強さ', '0');
    await set('3年目の動かす強さ', '0');
    expect(text('[data-goal-still]')).toContain('どの年も「変えない」なので、');
    expect(q('[data-goal-route="sales"]')).toBeNull();
    expect(q('[data-goal-route="funds"]')).not.toBeNull();
  });

  it('選んだ年ごとの動かし方は端末に残り、開き直しても同じ。残せないときは欄の下がそう言う', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '1000');
    expect(q('[data-goal-spread-note]')).toBeNull();
    await set('年ごとの動かし方', 'ramp');
    expect(localStorage.getItem(GOAL_SPREAD_KEY)).toBe('ramp');
    await act(async () => root!.unmount());
    await mount();
    await set('目標の額 (万円)', '1000');
    expect((q('[data-goal-spread]') as HTMLSelectElement).value).toBe('ramp');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await set('年ごとの動かし方', 'later');
    expect(text('[data-goal-spread-note]')).toContain('年ごとの動かし方を、この端末に残せていません。');
    expect((q('[data-goal-spread]') as HTMLSelectElement).value).toBe('later');
  });

  it('★ 混ぜる道で、人件費と経費を減らす割合を決めると、その分を減らしたうえで売上を増やす数字に変わり、欄へ入れられる', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '1000');
    const cut = (): HTMLSelectElement => q('[data-goal-mix]') as HTMLSelectElement;
    // 欄は混ぜる道のカードにだけ在る。初めは「売上と費用を同じ割合で動かす」。
    expect(all('[data-goal-mix]')).toHaveLength(1);
    expect(q('[data-goal-route="both"] [data-goal-mix]')).not.toBeNull();
    expect(cut().value).toBe('');
    expect(Array.from(cut().options).map((o) => `${o.value}:${o.textContent}`)).toEqual([
      ':売上と費用を同じ割合で動かす',
      '5:費用を 5% 減らすと決める', '10:費用を 10% 減らすと決める', '15:費用を 15% 減らすと決める', '20:費用を 20% 減らすと決める',
      '30:費用を 30% 減らすと決める', '40:費用を 40% 減らすと決める', '50:費用を 50% 減らすと決める',
      'up5:売上を 5% 増やすと決める', 'up10:売上を 10% 増やすと決める', 'up20:売上を 20% 増やすと決める',
      'up30:売上を 30% 増やすと決める', 'up50:売上を 50% 増やすと決める', 'up100:売上を 100% 増やすと決める',
      'cut::費用を減らす割合を、自分で打つ', 'up::売上を増やす割合を、自分で打つ',
    ]);
    // 選択肢から選んでいる間は、打つ欄は出ない。
    expect(q('[data-goal-mix-typed]')).toBeNull();
    expect(text('[data-goal-route="both"]')).toContain('売上を 9% 増やします。');
    const others = (): string[] => ['sales', 'costs', 'funds'].map((k) => text(`[data-goal-route="${k}"]`));
    const before = others();

    await set('混ぜる道の割合の決め方', '5');
    expect(cut().value).toBe('5');
    expect(text('[data-goal-route="both"]')).toContain('売上を 12% 増やします。');
    expect(text('[data-goal-route="both"]')).toContain('人件費と経費を、5% 減らすと決めて、年ごとに 780・930・1,080 万円から 741・883・1,026 万円へ減らします。');
    expect(others()).toEqual(before);

    // 減らすだけで届く割合なら、売上は変えないと言う。
    await set('混ぜる道の割合の決め方', '20');
    expect(text('[data-goal-route="both"]')).toContain('人件費と経費を決めた割合で減らすだけで届くので、売上は変えません。');

    // 「同じ」へ戻せる。
    await set('混ぜる道の割合の決め方', '');
    expect(text('[data-goal-route="both"]')).toContain('売上を 9% 増やします。');

    // 決めた割合の数字を、欄へ入れる。
    await set('混ぜる道の割合の決め方', '5');
    await click('[data-goal-apply="both"]');
    expect([field('軽減の売上 1年目').value, field('標準の売上 3年目').value, field('人件費 1年目').value, field('経費 3年目').value]).toEqual(['671', '1118', '456', '342']);
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の終わりの現金は 1,001 万円です。目標の 1,000 万円に届いています。');
  });

  it('★ 混ぜる道で、売上を増やす割合を決めると、その分を増やしたうえで費用を減らす数字に変わり、欄へ入れられる', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '1000');
    const mix = (): HTMLSelectElement => q('[data-goal-mix]') as HTMLSelectElement;
    const others = (): string[] => ['sales', 'costs', 'funds'].map((k) => text(`[data-goal-route="${k}"]`));
    const before = others();

    await set('混ぜる道の割合の決め方', 'up5');
    expect(mix().value).toBe('up5');
    expect(text('[data-goal-route="both"]')).toContain('売上を、5% 増やすと決めて、年ごとに 1,260・1,785・2,205 万円 (月の平均 105・149・184 万円) にします。');
    expect(text('[data-goal-route="both"]')).toContain('人件費と経費を 13% 減らします。年ごとに 780・930・1,080 万円から 681・812・942 万円へ減らします。');
    expect(others()).toEqual(before);

    // 増やすだけで届く割合なら、費用は変えないと言う。
    await set('混ぜる道の割合の決め方', 'up20');
    expect(text('[data-goal-route="both"]')).toContain('売上を決めた割合で増やすだけで届くので、人件費と経費は変えません。');

    // 費用の割合を決めるほうへ切り替えられる (2 つの決め方は、同時に立たない)。
    await set('混ぜる道の割合の決め方', '5');
    expect(mix().value).toBe('5');
    expect(text('[data-goal-route="both"]')).toContain('人件費と経費を、5% 減らすと決めて、');
    expect(text('[data-goal-route="both"]')).not.toContain('増やすと決めて');

    // 決めた割合の数字を、欄へ入れる。
    await set('混ぜる道の割合の決め方', 'up5');
    await click('[data-goal-apply="both"]');
    expect([field('軽減の売上 1年目').value, field('標準の売上 3年目').value, field('人件費 1年目').value, field('経費 3年目').value]).toEqual(['630', '1050', '419', '314']);
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の終わりの現金は 1,000 万円です。目標の 1,000 万円に届いています。');
  });

  it('★ 混ぜる道の割合を、自分で打てる。決まるまでは数字も入れる口も出さず、決まるとその割合で数えて、欄へ入れられる', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '1000');
    const mix = (): HTMLSelectElement => q('[data-goal-mix]') as HTMLSelectElement;
    const both = (): string => text('[data-goal-route="both"]');
    const others = (): string[] => ['sales', 'costs', 'funds'].map((k) => text(`[data-goal-route="${k}"]`));
    const before = others();
    const typedInput = (): HTMLInputElement => q('[data-goal-mix-typed] input') as HTMLInputElement;

    // 「自分で打つ」を選ぶと、打つ欄が混ぜる道のカードに 1 つ出る。空の間は、数字も、入れる口も出さない (ほかの道はそのまま)。
    await set('混ぜる道の割合の決め方', 'cut:');
    expect(mix().value).toBe('cut:');
    expect(all('[data-goal-mix-typed]')).toHaveLength(1);
    expect(q('[data-goal-route="both"] [data-goal-mix-typed="cut"]')).not.toBeNull();
    expect([typedInput().value, typedInput().getAttribute('aria-label'), typedInput().getAttribute('data-guard')]).toEqual(['', '人件費と経費を減らす割合 (%)', 'warn']);
    expect(text('[data-goal-mix-held]')).toBe('割合を決めるまで、この道の数字は出しません。');
    // 届くかの印も、止めている間は「止めている」と言う (裏で数えた別の道の答えを名乗らない)。
    const reach = (): string | null => q('[data-goal-route="both"]')!.getAttribute('data-goal-reachable');
    expect(reach()).toBe('held');
    expect(both()).toContain('未入力です。入力するまで、この欄を使う判定は出していません。');
    expect(both()).not.toContain('増やします');
    expect(both()).not.toContain('になります');
    expect(q('[data-goal-apply="both"]')).toBeNull();
    expect(['sales', 'costs', 'funds'].map((k) => q(`[data-goal-apply="${k}"]`) !== null)).toEqual([true, true, true]);
    expect(others()).toEqual(before);

    // 選択肢に無い割合 (小数) を打つと、その割合で数える。
    await set('人件費と経費を減らす割合 (%)', '12.5');
    expect([mix().value, typedInput().value, typedInput().getAttribute('data-guard')]).toEqual(['cut:', '12.5', 'ok']);
    expect(q('[data-goal-mix-held]')).toBeNull();
    expect(reach()).toBe('yes');
    expect(both()).toContain('売上を 5% 増やします。');
    expect(both()).toContain('人件費と経費を、12.5% 減らすと決めて、年ごとに 780・930・1,080 万円から 682・813・945 万円へ減らします。');
    expect(others()).toEqual(before);

    // 範囲の外・読めない字は、理由を言って、数字を出さない (打った字は欄に残る)。
    for (const [typed, said] of [['100', '99 % 以下で入力してください（現在 100）。'], ['abc', '「abc」を数値として読み取れません。']] as const) {
      await set('人件費と経費を減らす割合 (%)', typed);
      expect([typedInput().value, typedInput().getAttribute('data-guard')]).toEqual([typed, 'fatal']);
      expect(both()).toContain(said);
      expect(q('[data-goal-mix-held]')).not.toBeNull();
      expect(q('[data-goal-apply="both"]')).toBeNull();
    }

    // 小数が 3 桁以上のときは、欄の関門は何も言わないので、カードが理由を言って止める。
    await set('人件費と経費を減らす割合 (%)', '12.345');
    expect([typedInput().value, typedInput().getAttribute('data-guard'), reach()]).toEqual(['12.345', 'ok', 'held']);
    expect(text('[data-goal-mix-held]')).toBe('小数は 2 桁までで打ってください。直すまで、この道の数字は出しません。');
    expect(q('[data-goal-apply="both"]')).toBeNull();
    expect(both()).not.toContain('減らすと決めて');

    // 売上の側へ切り替えると、欄は空から始まる (前の側で打った字は持ち越さない)。100% を超える割合も打てる。
    await set('混ぜる道の割合の決め方', 'up:');
    expect([mix().value, q('[data-goal-mix-typed]')?.getAttribute('data-goal-mix-typed'), typedInput().value]).toEqual(['up:', 'up', '']);
    expect(q('[data-goal-mix-held]')).not.toBeNull();
    await set('売上を増やす割合 (%)', '7.5');
    expect(both()).toContain('売上を、7.5% 増やすと決めて、年ごとに 1,290・1,828・2,258 万円 (月の平均 108・152・188 万円) にします。');
    expect(both()).toContain('人件費と経費を 10% 減らします。');
    await set('売上を増やす割合 (%)', '150');
    expect(typedInput().getAttribute('data-guard')).toBe('ok');
    expect(both()).toContain('売上を、150% 増やすと決めて、');

    // 選択肢へ戻すと、打つ欄は消える。
    await set('混ぜる道の割合の決め方', '5');
    expect(q('[data-goal-mix-typed]')).toBeNull();
    expect(both()).toContain('人件費と経費を、5% 減らすと決めて、');

    // 打った割合の数字を、欄へ入れる。
    await set('混ぜる道の割合の決め方', 'cut:');
    await set('人件費と経費を減らす割合 (%)', '12.5');
    await click('[data-goal-apply="both"]');
    expect([field('軽減の売上 1年目').value, field('標準の売上 3年目').value, field('人件費 1年目').value, field('経費 3年目').value]).toEqual(['631', '1052', '420', '315']);
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の終わりの現金は 1,000 万円です。目標の 1,000 万円に届いています。');
  });

  it('★ 混ぜる道の割合の決め方は端末に残り、開き直しても同じ決め方で逆算を見る (打ちかけは、側だけが残る)', async () => {
    await seedPlan({ goal: 1000 });
    await mount();
    const mix = (): HTMLSelectElement => q('[data-goal-mix]') as HTMLSelectElement;
    const both = (): string => text('[data-goal-route="both"]');
    const typedInput = (): HTMLInputElement => q('[data-goal-mix-typed] input') as HTMLInputElement;
    const reopen = async (): Promise<void> => {
      await act(async () => root!.unmount());
      await mount();
    };
    // 何も決めていなければ、鍵は無く、「同じ割合」で開く。
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBeNull();
    expect(mix().value).toBe('');
    const same = both();

    // 選択肢から選ぶ → 端末に残り、開き直しても同じ数字。
    await set('混ぜる道の割合の決め方', 'up20');
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('up20');
    const up20 = both();
    expect(up20).not.toBe(same);
    await reopen();
    expect(mix().value).toBe('up20');
    expect(both()).toBe(up20);

    // 自分で打った割合 → 数の綴りで残り、開き直すと、打つ欄にその数が入って開く。
    await set('混ぜる道の割合の決め方', 'cut:');
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('cut:');
    await set('人件費と経費を減らす割合 (%)', '12.50');
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('cut:12.5');
    const typed = both();
    await reopen();
    expect([mix().value, typedInput().value]).toEqual(['cut:', '12.5']);
    expect(both()).toBe(typed);
    expect(q('[data-goal-mix-held]')).toBeNull();

    // 打ちかけ (読めない字) → 側だけが残り、開き直すと、打つ欄が空で出る (数字は出さない)。
    await set('人件費と経費を減らす割合 (%)', 'abc');
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('cut:');
    await reopen();
    expect([mix().value, typedInput().value]).toEqual(['cut:', '']);
    expect(q('[data-goal-mix-held]')).not.toBeNull();

    // 「同じ割合」へ戻す → それも残る。残せている間は、断りを出さない。
    await set('混ぜる道の割合の決め方', '');
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('');
    expect(q('[data-goal-mix-note]')).toBeNull();
    await reopen();
    expect(mix().value).toBe('');
    expect(both()).toBe(same);
  });

  it('割合の決め方を端末に残せない・読めないときは、そう言う (決め方は面に残る)。残せるようになったら、断りを消す', async () => {
    await seedPlan({ goal: 1000 });
    localStorage.setItem(GOAL_MIX_KEY, 'up20');
    // 読めない端末: 「同じ割合」で開き、理由を混ぜる道のカードで言う。
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    await mount();
    const mix = (): HTMLSelectElement => q('[data-goal-mix]') as HTMLSelectElement;
    expect(mix().value).toBe('');
    expect(all('[data-goal-mix-note]')).toHaveLength(1);
    expect(q('[data-goal-route="both"] [data-goal-mix-note]')).not.toBeNull();
    expect(text('[data-goal-mix-note]')).toMatch(/^割合の決め方を、この端末に残せていません。.+/);
    get.mockRestore();

    // 書けない端末: 選んだ決め方は面に残り、残せていないと言う。
    const put = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const same = text('[data-goal-route="both"]');
    await set('混ぜる道の割合の決め方', '10');
    expect(mix().value).toBe('10');
    expect(text('[data-goal-route="both"]')).not.toBe(same);
    expect(text('[data-goal-mix-note]')).toMatch(/^割合の決め方を、この端末に残せていません。.+/);
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('up20');
    put.mockRestore();

    // 書けるようになったら、断りは消える。
    await set('混ぜる道の割合の決め方', '5');
    expect(localStorage.getItem(GOAL_MIX_KEY)).toBe('5');
    expect(q('[data-goal-mix-note]')).toBeNull();
  });

  it('利益の目標を選ぶと、資金の道は出ない。届かない道には、入れるボタンが無い', async () => {
    await seedPlan();
    await mount();
    await set('目標の額 (万円)', '300');
    await set('目標にする数字', 'profit');
    expect(text('[data-goal-headline]')).toContain('3年目の利益は 89 万円です。');
    expect(all('[data-goal-route]').map((e) => e.dataset.goalRoute)).toEqual(['sales', 'costs', 'rate', 'both']);
    await set('目標にする数字', 'cash');
    await set('目標の額 (万円)', '90000');
    expect(q('[data-goal-route="sales"]')!.dataset.goalReachable).toBe('no');
    expect(q('[data-goal-apply="sales"]')).toBeNull();
    expect([q('[data-goal-route="both"]')!.dataset.goalReachable, q('[data-goal-apply="both"]')]).toEqual(['no', null]);
    expect(q('[data-goal-apply="funds"]')).not.toBeNull();
  });

  it('★ 目標にする年を選ぶと、その年の数字から逆算し、保存して開き直しても残る', async () => {
    await seedPlan();
    await mount();
    const year = (): HTMLSelectElement => container.querySelector('[aria-label="目標にする年"]') as HTMLSelectElement;
    // 既定は 3 年目。欄は、目標の種類の欄の前に在る。
    expect(year().value).toBe('3');
    expect(Array.from(year().options).map((o) => `${o.value}:${o.textContent}`)).toEqual(['1:1年目', '2:2年目', '3:3年目']);
    expect(all('[data-fund-goal-input] select').map((e) => e.getAttribute('aria-label'))).toEqual(['目標にする年', '目標にする数字']);
    expect(Array.from((container.querySelector('[aria-label="目標にする数字"]') as HTMLSelectElement).options).map((o) => o.textContent)).toEqual(['その年の終わりの現金', 'その年の利益 (税金を引いた後)']);

    await set('目標の額 (万円)', '700');
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の終わりの現金は 553 万円です。目標の 700 万円まで、あと 147 万円です。');
    await set('目標にする年', '1');
    expect(text('[data-goal-headline]')).toBe('いまの計画では、1年目の終わりの現金は 384 万円です。目標の 700 万円まで、あと 316 万円です。');
    expect(text('[data-goal-route="funds"]')).toContain('自己資金を 317 万円足します');
    expect(text('[data-goal-route="funds"]')).toContain('1年目の終わりの現金は 701 万円になります (目標 700 万円)。');
    await set('目標にする年', '2');
    expect(text('[data-goal-headline]')).toContain('2年目の終わりの現金は 477 万円です。');
    await set('目標にする数字', 'profit');
    expect(text('[data-goal-headline]')).toBe('いまの計画では、2年目の利益は △4 万円です。目標の 700 万円まで、あと 704 万円です。');

    // 1 年目の現金の目標に戻して、資金の道を欄へ入れ、保存する。
    await set('目標にする数字', 'cash');
    await set('目標にする年', '1');
    await click('[data-goal-apply="funds"]');
    expect(field('自己資金 (万円)').value).toBe('817');
    expect(text('[data-goal-headline]')).toBe('いまの計画では、1年目の終わりの現金は 701 万円です。目標の 700 万円に届いています。');
    await click('[data-fund-save]');
    await settleUntil(() => q('[data-fund-saved]') !== null, '保存の知らせ');
    expect((await stored())[0]).toMatchObject({ own: 817, goal: 700, goalKind: 'cash', goalYear: '1' });
    await settleUntil(() => q('[data-fund-history-change="goalYear"]') !== null, '前の計画との差');
    // 前に保存した計画との差には、欄と同じ呼び名で出る。
    expect(all('[data-fund-history-change="goalYear"] td').map((td) => td.textContent)).toEqual(['目標にする年', '3年目', '1年目']);
  });

  it('保存した目標の年は、開き直しても残る (前の版の記録は 3 年目)', async () => {
    await seedPlan({ goal: 800, goalKind: 'cash', goalYear: '2' });
    await mount();
    expect((container.querySelector('[aria-label="目標にする年"]') as HTMLSelectElement).value).toBe('2');
    expect(text('[data-goal-headline]')).toContain('2年目の終わりの現金は 477 万円です。');
    // 年の終わりの現金に入っている未納の税金を、見出しの下で言う (年を変えると、その年の分に変わる。戻る方が多い 1 年目は言わない)。
    expect(text('[data-goal-tax-note]')).toBe('いまの計画の、2年目の終わりの現金には、まだ納めていない税金 65 万円が入っています。引いた後は 412 万円です。');
    await set('目標にする年', '3');
    expect(text('[data-goal-tax-note]')).toBe('いまの計画の、3年目の終わりの現金には、まだ納めていない税金 53 万円が入っています。引いた後は 501 万円です (それぞれの数を万円に丸めているので、引き算とは 1 万円ずれます)。');
    await set('目標にする年', '1');
    expect(q('[data-goal-tax-note]')).toBeNull();
    await set('目標にする年', '2');
    await set('目標にする数字', 'profit');
    expect(q('[data-goal-tax-note]')).toBeNull();
  });

  it('★ もう 1 つの目標も入れると、両方に届く数字を求め、保存して開き直しても残る', async () => {
    await seedPlan();
    await mount();
    expect(text('[data-goal-other-hint]')).toContain('いまの選び方ではその年の利益 (税金を引いた後)の目標です。');
    await set('もう 1 つの目標の額 (万円)', '300');
    // 先の目標が空の間は、逆算せず、入れるよう言う。
    expect(q('[data-fund-goal]')).toBeNull();
    expect(text('[data-goal-other-hint]')).toContain('先に「目標の額」を入れてください。');
    await set('目標の額 (万円)', '900');
    expect(text('[data-goal-other-hint]')).not.toContain('先に「目標の額」を入れてください。');
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の終わりの現金は 553 万円です。目標の 900 万円まで、あと 347 万円です。3年目の利益は 89 万円です。目標の 300 万円まで、あと 211 万円です。');
    expect(all('[data-goal-route]').map((e) => e.dataset.goalRoute)).toEqual(['sales', 'costs', 'rate', 'both']);
    expect(text('[data-goal-funds-note]')).toContain('資金を足しても利益は変わらない');
    await click('[data-goal-apply="sales"]');
    expect(text('[data-goal-headline]')).toBe('いまの計画では、3年目の終わりの現金は 1,215 万円です。目標の 900 万円に届いています。3年目の利益は 300 万円です。目標の 300 万円に届いています。');
    await click('[data-fund-save]');
    await settleUntil(() => q('[data-fund-saved]') !== null, '保存の知らせ');
    expect((await stored())[0]).toMatchObject({ goal: 900, goalOther: 300, goalKind: 'cash' });
    await settleUntil(() => q('[data-fund-history-change="goalOther"]') !== null, '前の計画との差');
    expect(all('[data-fund-history-change="goalOther"] td').map((td) => td.textContent)).toEqual(['もう 1 つの目標の額 (万円)', '決めていない', '300']);
  });

  it('利益を先に選ぶと、もう 1 つの欄は現金の目標。読めない額の間は保存できない', async () => {
    await seedPlan({ goal: 50, goalOther: 900, goalKind: 'profit' });
    await mount();
    expect(field('もう 1 つの目標の額 (万円)').value).toBe('900');
    expect(text('[data-goal-other-hint]')).toContain('いまの選び方ではその年の終わりの現金の目標です。');
    expect(q('[data-goal-route="funds"]')).not.toBeNull();
    expect(q('[data-goal-funds-note]')).toBeNull();
    await set('もう 1 つの目標の額 (万円)', 'abc');
    expect(save().disabled).toBe(true);
    expect(text('[data-refused-fields]')).toContain('もう 1 つの目標の額 (万円)');
  });

  it('前の版の記録 (目標にする年が無い) は、3 年目として開く', async () => {
    const { goalYear: _year, ...old } = { ...FUND_PLAN_EXAMPLE, goal: 800 };
    await getRecordStore().insert(FUND_PLAN_COLLECTION, old);
    await mount();
    expect((container.querySelector('[aria-label="目標にする年"]') as HTMLSelectElement).value).toBe('3');
    expect(text('[data-goal-headline]')).toContain('3年目の終わりの現金は 553 万円です。');
  });

  it('保存した目標は、開き直しても残る。読めない額の間は保存できない', async () => {
    await seedPlan({ goal: 800, goalKind: 'profit' });
    await mount();
    expect(field('目標の額 (万円)').value).toBe('800');
    expect((container.querySelector('[aria-label="目標にする数字"]') as HTMLSelectElement).value).toBe('profit');
    await set('目標の額 (万円)', 'abc');
    expect(save().disabled).toBe(true);
    expect(text('[data-refused-fields]')).toContain('目標の額 (万円)');
  });
});

describe('保存する前に、保存してある計画との差を見る', () => {
  const cells = (sel: string): string[][] => all(sel).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent ?? ''));

  it('★ 欄を変えると、変えた所の数と差が出る。元に戻すか、保存すると消える', async () => {
    await seedPlan({ goal: 1000 });
    await mount();
    expect(q('[data-fund-unsaved]')).toBeNull();
    await click('[data-goal-apply="funds"]');
    expect(text('[data-fund-unsaved] summary')).toBe('まだ保存していない変更が 1 か所あります (押すと、保存してある計画との差を見る)');
    expect(cells('[data-fund-unsaved-change]')).toEqual([['自己資金 (万円)', '500', '947']]);
    expect(all('[data-fund-unsaved-changes] th').map((e) => e.textContent)).toEqual(['欄', '保存した計画', 'いまの欄']);
    expect(all('[data-fund-unsaved-outcomes] th').map((e) => e.textContent)).toEqual(['結果', '保存した計画', 'いまの欄', '差']);
    expect(cells('[data-fund-unsaved-outcome]')[2]).toEqual(['3年目の終わりの現金 (万円)', '553', '1,000', '+447']);
    await set('2年目の消費税', 'exempt');
    expect(text('[data-fund-unsaved] summary')).toContain('2 か所');
    await set('2年目の消費税', 'standard');
    await set('自己資金 (万円)', '500');
    expect(q('[data-fund-unsaved]')).toBeNull();
    await set('自己資金 (万円)', '600');
    expect(q('[data-fund-unsaved]')).not.toBeNull();
    await click('[data-fund-save]');
    await settleUntil(() => q('[data-fund-saved]') !== null && q('[data-fund-unsaved]') === null, '保存すると、差が消える');
  });

  it('まだ 1 度も保存していない間と、読めない欄が在る間は出さない', async () => {
    await mount();
    await click('[data-fund-example]');
    expect(q('[data-fund-unsaved]')).toBeNull();
    await click('[data-fund-save]');
    await settleUntil(() => q('[data-fund-saved]') !== null, '保存の知らせ');
    await set('自己資金 (万円)', 'abc');
    expect(q('[data-fund-unsaved]')).toBeNull();
    await set('自己資金 (万円)', '501');
    expect(q('[data-fund-unsaved]')).not.toBeNull();
  });
});

describe('前に保存した計画との差', () => {
  const rowTexts = (sel: string): string[][] => all(sel).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent ?? ''));

  it('保存が 2 回に満たない間は、差を出さず、保存した回数を言う', async () => {
    await mount();
    expect(text('[data-fund-history-empty]')).toContain('いま保存してあるのは 0 回分です');
    expect(q('[data-fund-history]')).toBeNull();
    await click('[data-fund-example]');
    await click('[data-fund-save]');
    await settleUntil(() => text('[data-fund-history-empty]').includes('1 回分'), '保存が 1 回分になる');
    expect(q('[data-fund-history]')).toBeNull();
  });

  it('★ いま保存されている計画と 1 つ前の保存を比べ、変えた欄 (画面の欄と同じ名前) と結果の数字の差を並べる', async () => {
    await seedPlan();
    await seedPlan({ labor2: 660, tax2: 'exempt' });
    await seedPlan({ own: 300 });
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    const options = all('[data-fund-history-pick] option').map((o) => o.textContent ?? '');
    expect(options).toHaveLength(2);
    expect(options[0]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} に保存 \(1 つ前\)$/);
    expect(options[1]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} に保存$/);
    expect(q('[data-fund-history-hidden]')).toBeNull();
    expect(rowTexts('[data-fund-history-change]')).toEqual([
      ['自己資金 (万円)', '500', '300'],
      ['人件費 2年目', '660', '600'],
      ['2年目の消費税', '免税 (納めない)', '本則課税'],
    ]);
    // 欄の呼び名は、上の欄と同じ字
    for (const [label] of rowTexts('[data-fund-history-change]')) expect(q(`[aria-label="${label}"]`), label).not.toBeNull();
    expect(rowTexts('[data-fund-history-outcome]')).toEqual([
      ['1年目の終わりの現金 (万円)', '384', '184', '△200'],
      ['2年目の終わりの現金 (万円)', '417', '277', '△140'],
      ['3年目の終わりの現金 (万円)', '591', '353', '△238'],
      ['いちばん少ないときの現金 (万円)', '351', '151', '△200'],
      ['3年目の利益 (税金を引いた後) (万円)', '89', '89', '変わらず'],
      ['現金が足りない月の数 (か月)', '0', '0', '変わらず'],
    ]);
    // 欄に打っただけの数字は、差に入らない
    await set('自己資金 (万円)', '9,999');
    expect(rowTexts('[data-fund-history-change]')[0]).toEqual(['自己資金 (万円)', '500', '300']);
  });

  it('★ 比べる相手を選び直せて、その計画の数字を欄に戻せる (保存するまで、保存されている計画は変わらない)', async () => {
    const first = await seedPlan();
    await seedPlan({ labor2: 660, tax2: 'exempt' });
    await seedPlan({ own: 300 });
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    await set('比べる相手 (前に保存した計画)', first.id);
    expect(rowTexts('[data-fund-history-change]')).toEqual([['自己資金 (万円)', '500', '300']]);
    expect(rowTexts('[data-fund-history-outcome]').map((r) => r[3])).toEqual(['△200', '△200', '△200', '△200', '変わらず', '変わらず']);
    expect(q('[data-fund-history-restored]')).toBeNull();
    expect(q('[aria-label="自己資金 (万円)"]')).toHaveProperty('value', '300');
    await click('[data-fund-history-restore]');
    expect(q('[aria-label="自己資金 (万円)"]')).toHaveProperty('value', '500');
    expect(text('[data-fund-history-restored]')).toContain('保存されている計画は変わりません');
    expect(await stored()).toHaveLength(3);
    expect(q('[data-fund-saved]')).toBeNull();
    // 差の表は、保存してある計画どうしのまま
    expect(rowTexts('[data-fund-history-change]')).toEqual([['自己資金 (万円)', '500', '300']]);
    // 別の相手を選ぶと、戻した知らせは消える
    const others = all('[data-fund-history-pick] option').map((o) => (o as HTMLOptionElement).value).filter((v) => v !== first.id);
    await set('比べる相手 (前に保存した計画)', others[0]!);
    expect(q('[data-fund-history-restored]')).toBeNull();
    await set('比べる相手 (前に保存した計画)', first.id);
    // 保存すると 4 回分になり、選んだ相手 (同じ数字の計画) との差は無くなる
    await click('[data-fund-save]');
    await settleUntil(() => q('[data-fund-history-same]') !== null, '差が無くなる');
    expect(await stored()).toHaveLength(4);
    expect(all('[data-fund-history-pick] option')).toHaveLength(3);
    expect(rowTexts('[data-fund-history-outcome]').map((r) => r[3])).toEqual(Array.from({ length: 6 }, () => '変わらず'));
  });

  it('★ 前の保存を 1 件消せる: 確かめてから消し、いま保存されている計画と欄の数字は変わらない。やめれば消えない', async () => {
    const first = await seedPlan();
    const second = await seedPlan({ labor2: 660 });
    await seedPlan({ own: 300 });
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    expect(q('[data-fund-history-removed]')).toBeNull();
    const remove = q('[data-fund-history-remove]') as HTMLButtonElement;
    expect(remove.textContent).toBe('この前の保存を消す');
    expect(remove.getAttribute('aria-label')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} に保存した計画を消す$/);
    const own = container.querySelector<HTMLInputElement>('[aria-label="自己資金 (万円)"]')!.value;
    // やめる: 消えず、何も言わない。確かめる文は、いつの保存か・元に戻せないことを言う。
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await click('[data-fund-history-remove]');
    await settleUntil(() => confirm.mock.calls.length === 1, '確かめの窓が出る');
    expect(confirm.mock.calls[0]![0]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} に保存した計画を消します。元に戻せません。いま保存されている計画と、欄の数字は変わりません。よろしいですか？$/);
    await settleUntil(() => !(q('[data-fund-history-remove]') as HTMLButtonElement).disabled, '書き込みが終わる');
    expect(await stored()).toHaveLength(3);
    expect(q('[data-fund-history-removed]')).toBeNull();
    // 消す (1 つ前 = 2 回目の保存)。
    confirm.mockReturnValue(true);
    await click('[data-fund-history-remove]');
    await settleUntil(() => q('[data-fund-history-removed]') !== null, '消した後の文が出る');
    expect(text('[data-fund-history-removed]')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} に保存した計画を消しました。いま保存されている計画は変わっていません。$/);
    const left = await getRecordStore().list<FundPlan>(FUND_PLAN_COLLECTION);
    expect(left.map((r) => r.id)).not.toContain(second.id);
    expect(left.map((r) => r.id)).toContain(first.id);
    expect(left).toHaveLength(2);
    // 選ぶ欄は 1 件に減り、比べる相手は、残った前の保存 (1 回目) になる。欄の数字は変わらない。
    await settleUntil(() => all('[data-fund-history-pick] option').length === 1, '選ぶ欄が減る');
    expect((q('[data-fund-history-pick]') as HTMLSelectElement).value).toBe(first.id);
    expect(rowTexts('[data-fund-history-change]')).toEqual([['自己資金 (万円)', '500', '300']]);
    expect(container.querySelector<HTMLInputElement>('[aria-label="自己資金 (万円)"]')!.value).toBe(own);
    // 残りの前の保存も消すと、差の面は閉じるが、消した後の文は残る。いま保存されている計画は残る。
    await click('[data-fund-history-remove]');
    await settleUntil(() => q('[data-fund-history-empty]') !== null, '前の保存が無くなる');
    expect(text('[data-fund-history-empty]')).toContain('いま保存してあるのは 1 回分です');
    expect(text('[data-fund-history-removed]')).toContain('に保存した計画を消しました。');
    expect((await stored()).map((p) => p.own)).toEqual([300]);
  });

  it('★ 前の保存を全部消せる: 件数を言って確かめてから消し、いま保存されている計画と欄の数字は変わらない。やめれば消えない', async () => {
    await seedPlan();
    await seedPlan({ labor2: 660 });
    await seedPlan({ labor2: 670 });
    await seedPlan({ own: 300 });
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    const sweepAll = (): HTMLButtonElement => q('[data-fund-history-remove-all]') as HTMLButtonElement;
    expect(sweepAll().textContent).toBe('前の保存を全部消す (3 件)');
    expect(sweepAll().getAttribute('aria-label')).toBe('前に保存した計画を全部消す');
    const own = container.querySelector<HTMLInputElement>('[aria-label="自己資金 (万円)"]')!.value;
    // やめる: 消えず、何も言わない。確かめる文は、件数と、元に戻せないことを言う。
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await click('[data-fund-history-remove-all]');
    await settleUntil(() => confirm.mock.calls.length === 1, '確かめの窓が出る');
    expect(confirm.mock.calls[0]![0]).toBe('前に保存した計画を、3 件すべて消します。元に戻せません。いま保存されている計画と、欄の数字は変わりません。よろしいですか？');
    await settleUntil(() => !sweepAll().disabled, '書き込みが終わる');
    expect(await stored()).toHaveLength(4);
    expect(q('[data-fund-history-removed]')).toBeNull();
    // 消す: 差の面は閉じ、消した件数を言う。いま保存されている計画だけが残り、欄の数字は変わらない。
    confirm.mockReturnValue(true);
    await click('[data-fund-history-remove-all]');
    await settleUntil(() => q('[data-fund-history-empty]') !== null, '前の保存が無くなる');
    expect(text('[data-fund-history-empty]')).toContain('いま保存してあるのは 1 回分です');
    expect(text('[data-fund-history-removed]')).toBe('前に保存した計画を 3 件消しました。いま保存されている計画は変わっていません。');
    expect((await stored()).map((p) => p.own)).toEqual([300]);
    expect(container.querySelector<HTMLInputElement>('[aria-label="自己資金 (万円)"]')!.value).toBe(own);
  });

  it('★ 選んだ保存と、それより古い保存だけを消せる: 新しい保存といまの計画は残る。1 件か全部になるときは、その口を出さない', async () => {
    const saved: { readonly id: string }[] = [];
    for (let i = 0; i < 5; i += 1) saved.push(await seedPlan({ own: 500 + i }));
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    const pick = async (i: number): Promise<void> => {
      await act(async () => {
        const el = q('[data-fund-history-pick]') as HTMLSelectElement;
        el.value = saved[i]!.id;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };
    const older = (): HTMLButtonElement | null => q('[data-fund-history-remove-older]') as HTMLButtonElement | null;
    // いちばん新しい前の保存 = 全部と同じ・いちばん古い保存 = 1 件だけ: どちらも出さない。
    expect(older()).toBeNull();
    await pick(0);
    expect(older()).toBeNull();
    await pick(1);
    expect(older()!.textContent).toBe('この保存と、これより古い保存を消す (2 件)');
    expect(older()!.getAttribute('aria-label')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} までに保存した前の計画を消す$/);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await click('[data-fund-history-remove-older]');
    await settleUntil(() => q('[data-fund-history-removed]') !== null, '消した後の文が出る');
    expect(confirm.mock.calls.map((c) => c[0])).toEqual([expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} までに保存した前の計画を、2 件すべて消します。元に戻せません。/)]);
    expect(text('[data-fund-history-removed]')).toMatch(/ までに保存した前の計画を 2 件消しました。いま保存されている計画は変わっていません。$/);
    expect((await stored()).map((p) => p.own).sort()).toEqual([502, 503, 504]);
    await settleUntil(() => all('[data-fund-history-pick] option').length === 2, '選ぶ欄が減る');
  });

  it('全部消す口は、前の保存が 2 件以上のときだけ出る。1 件を消した後の文は、全部消すのを押すと消える', async () => {
    await seedPlan();
    await seedPlan({ own: 300 });
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    // 前の保存が 1 件: 1 件ずつ消す口だけ。
    expect(q('[data-fund-history-remove]')).not.toBeNull();
    expect(q('[data-fund-history-remove-all]')).toBeNull();
    await act(async () => {
      await seedPlan({ own: 310 });
      await seedPlan({ own: 320 });
    });
    await settleUntil(() => q('[data-fund-history-remove-all]') !== null, '全部消す口が出る');
    expect(text('[data-fund-history-remove-all]')).toBe('前の保存を全部消す (3 件)');
    // 1 件消した後の文は、全部消すのを押した時に消える (やめても、前の「消しました」を残さない)。
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await click('[data-fund-history-remove]');
    await settleUntil(() => text('[data-fund-history-removed]').includes('に保存した計画を消しました'), '1 件消した文が出る');
    await settleUntil(() => text('[data-fund-history-remove-all]') === '前の保存を全部消す (2 件)', '件数が減る');
    confirm.mockReturnValue(false);
    await click('[data-fund-history-remove-all]');
    await settleUntil(() => q('[data-fund-history-removed]') === null, '前の文が消える');
    expect(await stored()).toHaveLength(3);
  });

  it('前の保存を消そうとしたとき、別の画面で既に消されていたら、そう言う (保管層を読めなければ、消さずに断る)', async () => {
    const first = await seedPlan();
    await seedPlan({ own: 300 });
    await seedPlan({ own: 400 });
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    await set('比べる相手 (前に保存した計画)', first.id);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const store = getRecordStore();
    // 保管層を読めない: 消さずに断る (訊かない)。
    vi.spyOn(store, 'list').mockRejectedValueOnce(new Error('読めない'));
    await click('[data-fund-history-remove]');
    await settleUntil(() => q('[data-fund-history-removed]') !== null, '断りが出る');
    expect(text('[data-fund-history-removed]')).toBe(
      '保存した計画を読めなかったため、処理を中止しました（どれが、いま保存されている計画かを確かめられません）。画面を開き直してから、もう一度お試しください。',
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(await stored()).toHaveLength(3);
    // 別の画面が先に消した (写しは古いまま): 「既に消されていました」。
    const stale = await store.list<FundPlan>(FUND_PLAN_COLLECTION);
    vi.spyOn(store, 'list').mockImplementationOnce((async () => stale) as typeof store.list);
    await act(async () => {
      await store.remove(first.id);
    });
    await click('[data-fund-history-remove]');
    await settleUntil(() => text('[data-fund-history-removed]').includes('既に消されていました'), '既に消されていた、と言う');
    expect(text('[data-fund-history-removed]')).toMatch(/^消していません。\d{4}-\d{2}-\d{2} \d{2}:\d{2} に保存した計画は、別の画面で既に消されていました。$/);
    expect(confirm).not.toHaveBeenCalled();
    expect(await stored()).toHaveLength(2);
    // 断った後は、選ぶ欄が今に合う (消えた保存は、もう選べない)。
    await settleUntil(() => all('[data-fund-history-pick] option').length === 1, '選ぶ欄が今に合う');
    expect((q('[data-fund-history-pick]') as HTMLSelectElement).value).not.toBe(first.id);
  });

  it('★ 打ちかけの欄は、前の保存を消しても残る。消した後の文は、保存し直すと消える。消せなかったときは、前の文を残さない', async () => {
    await seedPlan();
    await seedPlan({ own: 300 });
    await seedPlan({ own: 400 });
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    await set('自己資金 (万円)', '777');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await click('[data-fund-history-remove]');
    await settleUntil(() => q('[data-fund-history-removed]') !== null, '消した後の文が出る');
    expect(container.querySelector<HTMLInputElement>('[aria-label="自己資金 (万円)"]')!.value).toBe('777');
    expect(await stored()).toHaveLength(2);
    // 保管層が消すのを断る: 前の「消しました」は残さない。押せる状態に戻る。
    const store = getRecordStore();
    vi.spyOn(store, 'removeUnlessLatest').mockRejectedValueOnce(new Error('消せない'));
    await click('[data-fund-history-remove]');
    await settleUntil(() => q('[data-fund-history-removed]') === null, '前の文が消える');
    await settleUntil(() => !(q('[data-fund-history-remove]') as HTMLButtonElement).disabled, '押せる状態に戻る');
    expect(await stored()).toHaveLength(2);
    // もう一度消して文を出し、保存し直すと、その文は消える (「いま保存されている計画は変わっていません」を残さない)。
    await click('[data-fund-history-remove]');
    await settleUntil(() => q('[data-fund-history-removed]') !== null, '消した後の文が出る');
    await click('[data-fund-save]');
    await settleUntil(() => q('[data-fund-history-removed]') === null, '保存し直すと文が消える');
    expect((await stored()).map((p) => p.own).sort()).toEqual([400, 777]);
  });

  it('選べるのは新しい方から 10 件までで、それより古い保存の数を言う', async () => {
    for (let i = 0; i < 13; i += 1) await seedPlan({ own: 500 + i });
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    expect(all('[data-fund-history-pick] option')).toHaveLength(10);
    expect(text('[data-fund-history-hidden]')).toContain('これより古い保存が 2 件あります。「見る年」で年を選ぶと、その年の保存から選べます');
    expect(text('[data-fund-history-hidden]')).toContain('新しい方から 10 件まで');
    expect(rowTexts('[data-fund-history-change]')).toEqual([['自己資金 (万円)', '511', '512']]);
  });

  it('★ 10 年前に保存した計画も、「見る年」で年を選べば比べられる', async () => {
    const thisYear = new Date().getFullYear();
    await getRecordStore().importAll(
      Array.from({ length: 13 }, (_, i) => {
        const at = new Date(i === 0 ? thisYear - 10 : thisYear, 0, 1, 12, i).getTime();
        return { id: `plan-${i}`, collection: FUND_PLAN_COLLECTION, createdAt: at, updatedAt: at, data: { ...FUND_PLAN_EXAMPLE, own: 500 + i } };
      }),
    );
    await mount();
    await settleUntil(() => q('[data-fund-history]') !== null, '差の面が出る');
    await set('前に保存した計画を見る年', String(thisYear - 10));
    expect(all('[data-fund-history-pick] option').map((o) => o.textContent)).toEqual([`${thisYear - 10}-01-01 12:00 に保存`]);
    expect(q('[data-fund-history-hidden]')).toBeNull();
    expect(rowTexts('[data-fund-history-change]')).toEqual([['自己資金 (万円)', '500', '512']]);
    // 保存の無い年は、そう言う (「2 回保存すると」とは言わない)。全部まとめて消す口は残る。
    await set('前に保存した計画を見る年', String(thisYear - 9));
    expect(text('[data-fund-history-no-year]')).toBe('この年に保存した前の計画はありません。');
    expect(q('[data-fund-history-pick]')).toBeNull();
    expect(q('[data-fund-history-empty]')).toBeNull();
    expect(q('[data-fund-history-remove-all]')).not.toBeNull();
    await set('前に保存した計画を見る年', '');
    expect(all('[data-fund-history-pick] option')).toHaveLength(10);
    expect(all('[data-fund-history-pick] option')[0]!.textContent).toContain('(1 つ前)');
  });
});

describe('計画の財務指標', () => {
  it('15 種類を 3 年分並べ、「もし」を選ぶと変わる', async () => {
    await mount();
    expect(q('[data-fund-indicators]')).toBeNull();
    await click('[data-fund-example]');
    expect(all('[data-fund-indicator]')).toHaveLength(15);
    expect(all('[data-fund-indicator="debtToMonthlySales"] td').map((c) => c.textContent)).toEqual([
      '借入金月商倍率小さいほど良い', expect.stringMatching(/^[\d.]+ヶ月\d+点$/), expect.stringMatching(/^[\d.]+ヶ月\d+点$/), expect.stringMatching(/^[\d.]+ヶ月\d+点$/),
    ]);
    expect(all('[data-fund-indicator="inventoryTurnover"] td').map((c) => c.textContent)).toEqual(['棚卸資産回転率大きいほど良い', '—', '—', '—']);
    expect(all('[data-fund-indicator-average] td')[1]!.textContent).toMatch(/^\d+点12 種類$/);
    expect(all('[data-fund-indicator-notes] li')).toHaveLength(3);
    // 図: 1 年目と 3 年目のレーダーと、3 年分の折れ線。
    expect(text('[data-indicator-chart="radar"] figcaption')).toBe('1年目と3年目の点数 (外側ほど良い)');
    expect(text('[data-indicator-changes]')).toMatch(/^良くなった: 自己資本利益率 \(\+\d+点\)/);
    expect(all('[data-indicator-chart="line"] circle')).toHaveLength(3);
    const before = text('[data-fund-indicator="operatingMargin"]');
    await set('売上は計画の何パーセントか', '80');
    expect(text('[data-fund-indicator="operatingMargin"]')).not.toBe(before);
  });

  it('★ 設定の「数値パラメータ」で水準を変えると、点数が変わる', async () => {
    await seedPlan();
    await mount();
    await settleUntil(() => q('[data-fund-indicators]') !== null, '指標が出る');
    const cell = () => all('[data-fund-indicator="equityRatio"] td')[1]!.textContent;
    const before = cell();
    await act(async () => {
      await getRecordStore().insert(PARAMETER_OVERRIDES_COLLECTION, { values: { 'financeHealth.equityRatioGood': 99 } });
    });
    await settleUntil(() => cell() !== before, '点数が変わる');
    expect(cell()).toMatch(/^[\d.]+%\d+点$/);
  });
});
