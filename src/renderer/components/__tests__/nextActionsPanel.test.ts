/** @vitest-environment jsdom */
/**
 * ホームの「今やること」(2026-12-09) —— 実物の保管層へ入れて、実物の部品を描いて押す。
 *
 * 今日の日付は引数で渡す (壁時計に依らない)。保管層へ入れた記録が一覧に届くのを条件で待つ。
 */
import 'fake-indexeddb/auto';
import { parseProject, parseProjectTask, PROJECT_TASKS_COLLECTION, PROJECTS_COLLECTION, PROJECT_COSTS_COLLECTION, PROJECT_ISSUES_COLLECTION, parseProjectCost, parseProjectIssue } from '../../data/projects';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextActionsPanel } from '../NextActionsPanel';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil, waitForElement } from '../../__tests__/jsdomWait';
import { readNextActionsNow } from '../../data/nextActionSources';
import { onNavigate, takeNavigationIntent } from '../../navigate';
import { CLAIM_CASES_COLLECTION } from '../../data/claimCases';
import { KPI_ACTUALS_COLLECTION } from '../../data/kpiActuals';
import { SALES_COLLECTION } from '../../data/sales';
import { SHIGYO_CONSULTATIONS_COLLECTION } from '../../data/shigyoDirectory';
import { KPI_IMPROVEMENT_COLLECTION } from '../../data/kpiImprovementStore';
import { HIGHLIGHT_SETTINGS_COLLECTION } from '../../data/highlightSettings';
import { DEFAULT_HIGHLIGHT_THRESHOLDS } from '../../data/managementHighlights';
import { PARAMETER_OVERRIDES_COLLECTION } from '../../data/parameterOverrides';
import { NEXT_ACTIONS_SCOPE_NOTE } from '../../data/nextActions';
import { saveDeadlineSettings } from '../../data/deadlineStore';
import { saveGoalPlan } from '../../data/goalPlanStore';
import { saveDailyCheckRest } from '../../data/dailyCheckRestStore';
import { economicsFromSetup, HYDROPONICS_COLLECTION, HYDROPONICS_DEFAULTS } from '../../data/hydroponicsSetup';
import { WATCH_WEEKLY_COLLECTION } from '../../data/watchWeekly';
import { DAILY_CHECK_ITEMS_COLLECTION, DAILY_CHECK_LOGS_COLLECTION } from '../../data/dailyChecks';
import { MEMBERS_COLLECTION } from '../../data/members';
import { WORK_ASSIGNMENTS_COLLECTION } from '../../../shared/workAssignment';
import { SERVICES } from '../../services';
import { FUND_CYCLE_COLLECTION } from '../../data/fundCycle';
import { FUND_PLAN_COLLECTION, fundPlanForm, fundPlanOf } from '../../data/fundPlan';

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0'),
    listConfigured: () => Promise.resolve([]),
  };
});

let container: HTMLDivElement;
let root: Root | null = null;
let mountedOn: string | null = null;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
});

/**
 * ★ どの場面でも、AI コンシェルジュの「おはよう」(`readNextActionsNow`) が**画面と同じ一覧**を読むこと (2026-12-22)。
 * 画面は購読・あちらは保管層の読み直しなので、集める記録が 1 つでも食い違うとここが場面ごとに鳴る。
 */
afterEach(async () => {
  if (mountedOn !== null) {
    const read = await readNextActionsNow(mountedOn);
    const wanted = JSON.stringify(read?.actions.map((a) => [a.id, a.level, a.title, a.why]));
    await settleUntil(
      () =>
        JSON.stringify(
          [...container.querySelectorAll('[data-next-action]')].map((e) => [
            e.getAttribute('data-next-action'),
            e.getAttribute('data-next-level'),
            e.querySelector('strong')?.textContent,
            e.querySelector('.home-next-body p')?.textContent,
          ]),
        ) === wanted,
      `画面と「おはよう」が同じ一覧 (${wanted})`,
    );
  }
  mountedOn = null;
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function mount(today: string): Promise<void> {
  mountedOn = today;
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(NextActionsPanel, { today }));
  });
  await waitForElement(() => container.querySelector('[data-next-actions]'), '「今やること」が出る');
}

const shown = (): string[] => [...container.querySelectorAll('[data-next-action]')].map((e) => e.getAttribute('data-next-action') ?? '');
const item = (id: string): HTMLElement => {
  const el = container.querySelector<HTMLElement>(`[data-next-action="${id}"]`);
  if (el === null) throw new Error(`一覧に ${id} が無い (出ているのは ${shown().join(', ')})`);
  return el;
};
const kpi = (period: string, revenue: number, cogs: number) => ({ period, unit: '全社', revenue, cogs, advertising: 0, sga: 0, depreciation: 0 });
const labelOf = (id: string): string => SERVICES.find((s) => s.id === id)?.label ?? '';

describe('★ 何も記録が無い端末 (起業前)', () => {
  it('守りの未達と、目標の開始月を並べる —— 見ている範囲も述べる', async () => {
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
    expect(item('goal-before').textContent).toContain('粗利の目標は 2027-01 に始まります');
    expect(item('security-critical').getAttribute('data-next-level')).toBe('now');
    expect(item('goal-before').getAttribute('data-next-level')).toBe('soon');
    expect(item('security-critical').textContent).toContain('急ぎ');
    expect(item('goal-before').textContent).toContain('早めに');
    expect(container.textContent).toContain(NEXT_ACTIONS_SCOPE_NOTE);
    expect(container.querySelector('[data-next-hidden]')).toBeNull();
    expect(container.querySelector('[data-next-empty]')).toBeNull();
  });

  it('ボタンは行き先の画面の名前を名乗り、押すとその画面へ移る (設定は欄まで送る)', async () => {
    await mount('2026-12-09');
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    const sales = item('goal-before').querySelector<HTMLButtonElement>('button')!;
    expect(sales.textContent).toBe(labelOf('sales'));
    await act(async () => sales.click());
    expect(seen).toEqual(['sales']);
    expect(takeNavigationIntent('sales')).toBeNull();

    const settings = item('security-critical').querySelector<HTMLButtonElement>('button')!;
    expect(settings.textContent).toBe(labelOf('settings'));
    await act(async () => settings.click());
    expect(seen).toEqual(['sales', 'settings']);
    expect(takeNavigationIntent('settings')).toEqual({ view: 'record-encryption' });

    await act(async () => item('backup').querySelector<HTMLButtonElement>('button')!.click());
    expect(takeNavigationIntent('settings')).toEqual({ view: 'encrypted-copy' });
    off();
  });
});

describe('★ 別々の画面の記録が 1 つの一覧に届く', () => {
  it('カスハラの疑いの苦情が先頭に来る', async () => {
    await getRecordStore().insert(CLAIM_CASES_COLLECTION, { status: 'open', level: 'harassment', receivedAt: '2026-12-01' });
    await mount('2026-12-09');
    expect(shown()).toEqual(['claims-harassment', 'security-critical', 'backup', 'goal-before']);
    expect(item('claims-harassment').textContent).toContain('1 件');
  });

  it('目標の期間に未入力の月が在り、苦情も在ると上限で切り、切った件数を言う', async () => {
    const store = getRecordStore();
    await store.insert(CLAIM_CASES_COLLECTION, { status: 'open', level: 'harassment', receivedAt: '2027-03-01' });
    await store.insert(CLAIM_CASES_COLLECTION, { status: 'open', level: 'normal', receivedAt: '2027-03-02' });
    await store.insert(KPI_ACTUALS_COLLECTION, kpi('2027-01', 2_000_000, 1_000_000));
    await mount('2027-03-10');
    expect(shown()).toEqual(['claims-harassment', 'security-critical', 'goal-missing', 'goal-behind', 'claims-open']);
    expect(item('goal-missing').textContent).toContain('2027-02');
    expect(container.querySelector('[data-next-hidden]')?.textContent).toBe('ほかに 1 件あります (上の用事が片付くと、ここに出ます)。');
    expect(container.querySelector('[data-next-actions]')?.getAttribute('data-next-actions')).toBe('5');
  });

  it('金額が数として読めない実績は目標に数えない (読める行だけを渡す)', async () => {
    // 1 月の行は在るが、売上高が文字列 —— 選別せずに渡すと 9 億円の粗利として数え、目標は達成済みになる。
    await getRecordStore().insert(KPI_ACTUALS_COLLECTION, { ...kpi('2027-01', 0, 0), revenue: '900000000' });
    await mount('2027-02-10');
    expect(shown()).toEqual(['security-critical', 'goal-missing', 'goal-behind', 'backup']);
    expect(item('goal-missing').textContent).toContain('2027-01');
  });
});

describe('★ 月の締めが残っていれば、経営サマリーへ送る', () => {
  it('先月の売上の記録だけ在る —— 残りの項目の名前を並べる', async () => {
    await getRecordStore().insert(SALES_COLLECTION, { date: '2027-02-03', channel: 'shopify', amount: 1500, orders: 1 });
    await mount('2027-03-10');
    await waitForElement(() => container.querySelector('[data-next-action="month-close"]'), '月の締めが届く');
    expect(shown()).toEqual(['security-critical', 'goal-missing', 'goal-behind', 'backup', 'month-close']);
    expect(item('month-close').textContent).toContain('2027-02 の締めが、あと 3 項目残っています');
    expect(item('month-close').textContent).toContain('残り: KPI 実績 (売上高と売上原価)・貸借対照表・暗号化した控え');
    expect(item('month-close').getAttribute('data-next-level')).toBe('soon');
    const button = item('month-close').querySelector<HTMLButtonElement>('button')!;
    expect(button.textContent).toBe(labelOf('overview'));
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    await act(async () => button.click());
    expect(seen).toEqual(['overview']);
    // 経営サマリーの「今月の見通し」の月の締めの面から開く (2026-12-12)。
    expect(takeNavigationIntent('overview')).toEqual({ view: 'month-close' });
    off();
  });

  it('先月の記録が何も無ければ、締めの用事は出さない', async () => {
    await getRecordStore().insert(SALES_COLLECTION, { date: '2027-03-03', channel: 'shopify', amount: 1500, orders: 1 });
    await mount('2027-03-10');
    expect(shown()).not.toContain('month-close');
    expect(shown()).toContain('backup');
  });
});

describe('★ やりかけの用事 (士業への相談・KPI 改善サイクル) が届く', () => {
  it('完了になっていない相談は、その士業の画面へ送る', async () => {
    const store = getRecordStore();
    await store.insert(SHIGYO_CONSULTATIONS_COLLECTION, { serviceId: 'lawyer', date: '2026-12-01', topic: '契約書の確認', status: '相談中' });
    await store.insert(SHIGYO_CONSULTATIONS_COLLECTION, { serviceId: 'lawyer', date: '2026-11-01', topic: '済んだ相談', status: '完了' });
    await mount('2026-12-09');
    await waitForElement(() => container.querySelector('[data-next-action="consultations-open"]'), '相談が届く');
    expect(shown()).toEqual(['security-critical', 'backup', 'consultations-open', 'goal-before']);
    expect(item('consultations-open').textContent).toContain('士業への相談が 1 件、完了になっていません');
    expect(item('consultations-open').textContent).toContain('2026-12-01 の「契約書の確認」');
    const button = item('consultations-open').querySelector<HTMLButtonElement>('button')!;
    expect(button.textContent).toBe(labelOf('lawyer'));
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    await act(async () => button.click());
    expect(seen).toEqual(['lawyer']);
    off();
  });

  it('打ち手の結果待ちの月が過ぎていれば、KPI の画面へ送る', async () => {
    const store = getRecordStore();
    await store.insert(KPI_ACTUALS_COLLECTION, kpi('2026-10', 1000, 900));
    await store.insert(KPI_IMPROVEMENT_COLLECTION, { kind: 'goal', targetMarginPct: 30 });
    await store.insert(KPI_IMPROVEMENT_COLLECTION, { kind: 'cycle', leverId: 'cogs', expectedGainPt: 5, beforePeriod: '2026-10', afterPeriod: '2026-11' });
    await mount('2026-12-09');
    await waitForElement(() => container.querySelector('[data-next-action="improvement-await"]'), '改善サイクルが届く');
    expect(shown()).toEqual(['security-critical', 'backup', 'improvement-await', 'goal-before']);
    expect(item('improvement-await').textContent).toContain('2026-11 の KPI 実績が要ります');
    expect(item('improvement-await').querySelector('button')?.textContent).toBe(labelOf('kpi'));
  });

  it('結果待ちの月が今月なら、まだ知らせない', async () => {
    const store = getRecordStore();
    await store.insert(KPI_ACTUALS_COLLECTION, kpi('2026-11', 1000, 900));
    await store.insert(KPI_IMPROVEMENT_COLLECTION, { kind: 'goal', targetMarginPct: 30 });
    await store.insert(KPI_IMPROVEMENT_COLLECTION, { kind: 'cycle', leverId: 'cogs', expectedGainPt: 5, beforePeriod: '2026-11', afterPeriod: '2026-12' });
    await mount('2026-12-09');
    // 先月 (2026-11) の KPI 実績が在るので、月の締めは届く —— それが出たあとでも改善サイクルは出ない。
    await waitForElement(() => container.querySelector('[data-next-action="month-close"]'), '月の締めが届く');
    expect(shown()).toEqual(['security-critical', 'backup', 'month-close', 'goal-before']);
  });
});

describe('★ しきい値と数値パラメータは、経営サマリーと同じ物を読む', () => {
  const falling = async () => {
    const store = getRecordStore();
    await store.insert(KPI_ACTUALS_COLLECTION, kpi('2027-07', 3_000_000, 1_000_000));
    await store.insert(KPI_ACTUALS_COLLECTION, kpi('2027-08', 2_000_000, 1_000_000));
    await store.insert(KPI_ACTUALS_COLLECTION, kpi('2027-09', 1_000_000, 1_000_000));
  };

  it('売上が 2 期つづけて下がると、既定のしきい値 (2 期) で知らせる', async () => {
    await falling();
    await mount('2028-01-10');
    expect(shown()).toEqual(['security-critical', 'goal-missing', 'backup', 'trend-revenue']);
    expect(item('trend-revenue').textContent).toContain('売上が 2 期つづけて');
  });

  it('保存したしきい値が 3 期なら、同じ記録でも知らせない', async () => {
    await falling();
    await getRecordStore().insert(HIGHLIGHT_SETTINGS_COLLECTION, { ...DEFAULT_HIGHLIGHT_THRESHOLDS, declineWarnStreak: 3, declineCriticalStreak: 4 });
    await mount('2028-01-10');
    expect(shown()).toEqual(['security-critical', 'goal-missing', 'backup']);
  });

  it('目標の開始年を上書きすると、知らせる開始月が動く', async () => {
    await getRecordStore().insert(PARAMETER_OVERRIDES_COLLECTION, { values: { 'goal.startYear': 2030 } });
    await mount('2026-12-09');
    await waitForElement(
      () => (item('goal-before').textContent?.includes('2030-01') ? item('goal-before') : null),
      '上書きした開始年が届く',
    );
    expect(item('goal-before').textContent).not.toContain('2027-01');
  });
});

describe('★ 開業前の見込み —— 粗利の目標の枠で保存した見込みを読む', () => {
  it('見込みの月の粗利が月あたりに要る額に届かなければ「早めに」で出し、押すと経営サマリーへ移る', async () => {
    expect(saveGoalPlan({ industry: '水耕栽培 (植物工場)', marginPct: 59.3, unitPrice: 150, monthlyGross: 7_867_586 }).ok).toBe(true);
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'goal-plan-short', 'backup', 'goal-before']);
    const el = item('goal-plan-short');
    expect(el.textContent).toContain('見込みの月の粗利 ¥7,867,586 では、月あたりに要る ¥8,333,334 に ¥465,748 足りません。');
    expect(el.getAttribute('data-next-level')).toBe('soon');
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    await act(async () => el.querySelector<HTMLButtonElement>('button')!.click());
    off();
    expect(seen).toEqual(['overview']);
  });

  it('対照: 見込みが届くなら出さず、開始前の文は「実績の単価で逆算し直す」と言う', async () => {
    expect(saveGoalPlan({ industry: '', marginPct: 50, unitPrice: 10_000, monthlyGross: 9_000_000 }).ok).toBe(true);
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
    expect(item('goal-before').textContent).toContain('見込みではなく実績の受注単価で');
  });
});

describe('★ 水耕栽培の試算 —— 経営サマリーに保存した試算の出荷株数と、目標に要る株数を比べる', () => {
  // 見込みの単価は試算の販売単価 (150 円) と同じ —— 件数を株として読める。
  const plan = (unitPrice: number) => saveGoalPlan({ industry: '水耕栽培 (植物工場)', marginPct: 10, unitPrice, monthlyGross: null });
  const cap = economicsFromSetup(HYDROPONICS_DEFAULTS)!.shippedPlantsPerMonth;

  it('試算の出荷株数が要る株数に届かなければ「早めに」で出し、押すと経営サマリーへ移る', async () => {
    expect(plan(150).ok).toBe(true);
    await getRecordStore().insert(HYDROPONICS_COLLECTION, { ...HYDROPONICS_DEFAULTS });
    await mount('2026-12-09');
    expect(shown()).toContain('goal-capacity-short');
    const el = item('goal-capacity-short');
    expect(el.textContent).toContain(`試算の出荷は月 ${cap.toLocaleString('ja-JP')} 株`);
    expect(el.textContent).toContain('株足りません');
    expect(el.getAttribute('data-next-level')).toBe('soon');
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    await act(async () => el.querySelector<HTMLButtonElement>('button')!.click());
    off();
    expect(seen).toEqual(['overview']);
  });

  it('対照: 試算を保存していなければ出さない', async () => {
    expect(plan(150).ok).toBe(true);
    await mount('2026-12-09');
    expect(shown()).not.toContain('goal-capacity-short');
  });

  it('対照: 見込みの単価が試算の販売単価と違えば出さない (件数を株として読めない)', async () => {
    expect(plan(200).ok).toBe(true);
    await getRecordStore().insert(HYDROPONICS_COLLECTION, { ...HYDROPONICS_DEFAULTS });
    await mount('2026-12-09');
    expect(shown()).not.toContain('goal-capacity-short');
  });
});

describe('★ 期限のカレンダー —— 端末に残した設定から、近い期限を出す', () => {
  it('何も選んでいなければ、期限は出さない', async () => {
    await mount('2027-05-28');
    expect(shown()).not.toContain('deadline-now');
    expect(shown()).not.toContain('deadline-soon');
  });

  it('日が無い期限は「急ぎ」で守りの最重要のすぐ後に出し、押すと経営サマリーへ移る', async () => {
    saveDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2027-05-28');
    expect(shown().slice(0, 2)).toEqual(['security-critical', 'deadline-now']);
    expect(item('deadline-now').getAttribute('data-next-level')).toBe('now');
    expect(item('deadline-now').textContent).toContain('期限が近づいています: 法人税の確定申告と納付 — 2027-05-31 (あと 3 日)');
    expect(item('deadline-now').textContent).toContain('ほかに 1 件の期限が近づいています。');

    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    const open = item('deadline-now').querySelector<HTMLButtonElement>('button')!;
    expect(open.textContent).toBe(labelOf('overview'));
    await act(async () => open.click());
    off();
    expect(seen).toEqual(['overview']);
  });

  it('近い期限は「早めに」で出す。済んだ印を付けた期限は出さない', async () => {
    saveDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2027-05-10');
    expect(shown()).toContain('deadline-soon');
    expect(item('deadline-soon').getAttribute('data-next-level')).toBe('soon');
    expect(item('deadline-soon').textContent).toContain('あと 21 日');

    await act(async () => root?.unmount());
    saveDeadlineSettings({
      entity: 'corporation',
      fiscalEndMonth: 3,
      withholding: 'none',
      laborInsurance: 'no',
      socialInsurance: 'no', corpInterim: 'no', residentTax: 'no',
      hiredOn: null, hiredOn2: null, hiredOn3: null,
      done: { 'corp-tax': '2027-05-31', 'corp-consumption': '2027-05-31' },
    });
    await mount('2027-05-10');
    expect(shown()).not.toContain('deadline-soon');
    // 標本: 印が無ければ出る (上で確かめた)。まだ先の期限 (償却資産 2028-01-31) は知らせない。
    expect(shown()).not.toContain('deadline-now');
  });
});

describe('★ 週ごとの数字 —— 見張りアシスタントの記録から、先週ぶんの書き忘れを出す', () => {
  // 2027-03-10 は水曜日。先週の月曜日は 03-01。
  it('記録が 1 件も無ければ出さない', async () => {
    await mount('2027-03-10');
    expect(shown()).not.toContain('weekly-numbers');
  });

  it('先週ぶんが抜けていれば「早めに」で出し、押すと見張りアシスタントへ移る', async () => {
    await getRecordStore().insert(WATCH_WEEKLY_COLLECTION, { week: '2027-02-22', xPosts: 3 });
    await mount('2027-03-10');
    expect(shown()).toContain('weekly-numbers');
    expect(item('weekly-numbers').getAttribute('data-next-level')).toBe('soon');
    expect(item('weekly-numbers').textContent).toContain('先週 (2027-03-01 の週) の数字が、まだ記録されていません');
    expect(item('weekly-numbers').textContent).toContain('最後の記録は 2027-02-22 の週です。');

    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    const open = item('weekly-numbers').querySelector<HTMLButtonElement>('button')!;
    expect(open.textContent).toBe(labelOf('watch'));
    await act(async () => open.click());
    off();
    expect(seen).toEqual(['watch']);
  });

  it('先週ぶんを記録すると、一覧から消える (開いたままの一覧に届く)', async () => {
    await getRecordStore().insert(WATCH_WEEKLY_COLLECTION, { week: '2027-02-22', xPosts: 3 });
    await mount('2027-03-10');
    expect(shown()).toContain('weekly-numbers');
    await act(async () => {
      await getRecordStore().insert(WATCH_WEEKLY_COLLECTION, { week: '2027-03-01', xPosts: 5 });
    });
    await waitForElement(
      () => (container.querySelector('[data-next-action="weekly-numbers"]') === null ? container.querySelector('[data-next-actions]') : null),
      '先週ぶんを入れたら、書き忘れの知らせが消える',
    );
    expect(shown()).not.toContain('weekly-numbers');
  });
});

describe('★ 業務の割当 —— チームの画面と同じ集計から、法定労働時間の超えと偏りを出す', () => {
  const seedTeam = async (hoursA: number, hoursB: number): Promise<void> => {
    await getRecordStore().insert(MEMBERS_COLLECTION, { name: '甲', email: 'a@example.com', role: 'owner' });
    await getRecordStore().insert(MEMBERS_COLLECTION, { name: '乙', email: 'b@example.com', role: 'member' });
    await getRecordStore().insert(WORK_ASSIGNMENTS_COLLECTION, { member: 'a@example.com', title: '受注対応', hoursPerWeek: hoursA });
    await getRecordStore().insert(WORK_ASSIGNMENTS_COLLECTION, { member: 'b@example.com', title: '経理', hoursPerWeek: hoursB });
  };

  it('割当が 1 件も無ければ出さない', async () => {
    await mount('2027-03-10');
    expect(shown()).not.toContain('assignments-over');
    expect(shown()).not.toContain('assignments-skew');
  });

  it('法定労働時間を超える割当は「早めに」で出し、押すとチーム管理へ移る', async () => {
    await seedTeam(45, 40);
    await mount('2027-03-10');
    expect(shown()).toContain('assignments-over');
    expect(item('assignments-over').getAttribute('data-next-level')).toBe('soon');
    expect(item('assignments-over').textContent).toContain('甲 さん（週 45 時間）は、この割当どおりに働くと週の法定労働時間（40 時間）を超えます。');

    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    const open = item('assignments-over').querySelector<HTMLButtonElement>('button')!;
    expect(open.textContent).toBe(labelOf('team'));
    await act(async () => open.click());
    off();
    expect(seen).toEqual(['team']);
  });

  it('法定労働時間の設定を上書きすると、同じ割当でも超えと言わない (チームの画面と同じ値を読む)', async () => {
    await seedTeam(45, 40);
    await getRecordStore().insert(PARAMETER_OVERRIDES_COLLECTION, { values: { 'team.weeklyStatutoryHours': 48 } });
    await mount('2027-03-10');
    expect(shown()).not.toContain('assignments-over');
  });

  it('超える人が居なくても、1 人に偏っていれば出す', async () => {
    await seedTeam(30, 5);
    await mount('2027-03-10');
    expect(shown()).toContain('assignments-skew');
    expect(item('assignments-skew').textContent).toContain('甲 さんに割当の時間が偏っています');
  });

  it('名簿に居ない人への割当だけなら出さない (集計から外れる)', async () => {
    await getRecordStore().insert(WORK_ASSIGNMENTS_COLLECTION, { member: 'gone@example.com', title: '受注対応', hoursPerWeek: 60 });
    await mount('2027-03-10');
    expect(shown()).not.toContain('assignments-over');
    expect(shown()).not.toContain('assignments-skew');
  });
});

describe('★ 売上の記録の止まり —— 売上集計の記録から、しばらく入っていないことを出す', () => {
  const sale = (date: string) => ({ date, channel: 'direct', amount: 1000, orders: 1 });

  // 2026-12-09 は粗利の目標の開始前 —— 一覧が上限 (5 件) に収まり、止まりの知らせまで見える。
  it('最後の記録から 14 日たつと「早めに」で出し、押すと売上集計へ移る', async () => {
    await getRecordStore().insert(SALES_COLLECTION, sale('2026-11-20'));
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'month-close', 'sales-gap', 'goal-before']);
    expect(item('sales-gap').getAttribute('data-next-level')).toBe('soon');
    expect(item('sales-gap').textContent).toContain('売上の記録が 19 日、止まっています');
    expect(item('sales-gap').textContent).toContain('最後の売上の記録は 2026-11-20 です。');

    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    const open = item('sales-gap').querySelector<HTMLButtonElement>('button')!;
    expect(open.textContent).toBe(labelOf('sales'));
    await act(async () => open.click());
    off();
    expect(seen).toEqual(['sales']);
  });

  it('新しい記録が在れば出さない', async () => {
    await getRecordStore().insert(SALES_COLLECTION, sale('2026-11-20'));
    await getRecordStore().insert(SALES_COLLECTION, sale('2026-12-05'));
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'month-close', 'goal-before']);
  });
});

describe('★ プロジェクト —— 期限の来たタスクを出す', () => {
  const project = (over: object) => parseProject({ key: 'p', name: '春の催し', status: 'active', ...over }, []);
  const task = parseProjectTask({ key: 't', project: 'p', title: '会場を予約する', status: 'todo', level: 'normal', due: '2026-12-08' }, []);

  it('動いているプロジェクトの過ぎたタスクを「急ぎ」で出し、押すとプロジェクト管理へ移る', async () => {
    await getRecordStore().insert(PROJECTS_COLLECTION, project({}));
    await getRecordStore().insert(PROJECT_TASKS_COLLECTION, task);
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'projects-due', 'backup', 'goal-before']);
    expect(item('projects-due').textContent).toContain('期限を過ぎたタスク 1 件');
    expect(item('projects-due').textContent).toContain('「会場を予約する」（春の催し）');
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    await act(async () => item('projects-due').querySelector<HTMLButtonElement>('button')!.click());
    off();
    expect(seen).toEqual(['projects']);
  });

  it('止めているプロジェクトなら出さない', async () => {
    await getRecordStore().insert(PROJECTS_COLLECTION, project({ status: 'paused' }));
    await getRecordStore().insert(PROJECT_TASKS_COLLECTION, task);
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
  });

  it('開いたままタスクを足すと出て、プロジェクトを止めると消える', async () => {
    const row = await getRecordStore().insert(PROJECTS_COLLECTION, project({}));
    await mount('2026-12-09');
    expect(shown()).not.toContain('projects-due');
    await act(async () => void (await getRecordStore().insert(PROJECT_TASKS_COLLECTION, task)));
    await settleUntil(() => shown().includes('projects-due'), '足したタスクの用事');
    await act(async () => void (await getRecordStore().update(row.id, { status: 'paused' })));
    await settleUntil(() => !shown().includes('projects-due'), '止めた後は用事が無い');
  });
});

describe('★ 毎日の点検 —— 項目と記録から、今日の記録がまだのことを出す', () => {
  const log = (date: string) => ({ date, checks: [{ label: '火の元', ok: true }] });

  it('項目を決めただけ (記録が 1 件も無い) なら出さない', async () => {
    await getRecordStore().insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '火の元' });
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
  });

  it('昨日まで記録していて今日がまだなら「早めに」で出し、押すと毎日の点検へ移る', async () => {
    await getRecordStore().insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '火の元' });
    await getRecordStore().insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '戸締まり' });
    await getRecordStore().insert(DAILY_CHECK_LOGS_COLLECTION, log('2026-12-08'));
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'daily-check', 'goal-before']);
    expect(item('daily-check').getAttribute('data-next-level')).toBe('soon');
    expect(item('daily-check').textContent).toContain('今日の点検がまだです (2 項目)');
    expect(item('daily-check').textContent).toContain('最後の記録は昨日 (2026-12-08) です。');

    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    const open = item('daily-check').querySelector<HTMLButtonElement>('button')!;
    expect(open.textContent).toBe(labelOf('daily-checks'));
    await act(async () => open.click());
    off();
    expect(seen).toEqual(['daily-checks']);
  });

  it('★ 今日が定休日なら出さない (2026-12-09 は水曜)。休みが他の曜日なら出す', async () => {
    await getRecordStore().insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '火の元' });
    await getRecordStore().insert(DAILY_CHECK_LOGS_COLLECTION, log('2026-12-08'));
    saveDailyCheckRest({ closedWeekdays: [3] });
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
    await act(async () => root!.unmount());
    root = null;
    saveDailyCheckRest({ closedWeekdays: [0] });
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'daily-check', 'goal-before']);
  });

  it('今日ぶんを記録すると、一覧から消える (開いたままの一覧に届く)', async () => {
    await getRecordStore().insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '火の元' });
    await getRecordStore().insert(DAILY_CHECK_LOGS_COLLECTION, log('2026-12-08'));
    await mount('2026-12-09');
    expect(shown()).toContain('daily-check');
    await act(async () => {
      await getRecordStore().insert(DAILY_CHECK_LOGS_COLLECTION, log('2026-12-09'));
    });
    await waitForElement(
      () => (container.querySelector('[data-next-action="daily-check"]') === null ? container.querySelector('[data-next-actions]') : null),
      '今日ぶんを入れたら、点検の知らせが消える',
    );
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
  });

  it('8 日より前で止まった記録は出さない (使うのをやめたと見る)', async () => {
    await getRecordStore().insert(DAILY_CHECK_ITEMS_COLLECTION, { label: '火の元' });
    await getRecordStore().insert(DAILY_CHECK_LOGS_COLLECTION, log('2026-12-01'));
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
  });
});

describe('★ まとめの 1 文 —— 一覧の先頭に、段階ごとの件数を 1 文で出す', () => {
  const summary = (): string => container.querySelector('[data-next-summary]')?.textContent ?? '';

  it('何も記録が無い端末: 急ぎ 1 件 (守り)・早めに 2 件 (控え・目標の開始)', async () => {
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
    expect(summary()).toBe('急ぎの用事が 1 件、早めに片付けたい用事が 2 件あります。');
  });

  it('まとめは一覧より前に出る (読む順)', async () => {
    await mount('2026-12-09');
    const s = container.querySelector('[data-next-summary]')!;
    const list = container.querySelector('.home-next-list')!;
    expect(s.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });
});

describe('★ 定型・定量・判断の仕分け —— 用事ごとの札と、内訳の 1 文', () => {
  const kindOf = (id: string): string | null =>
    container.querySelector(`[data-next-action="${id}"] [data-next-kind]`)?.getAttribute('data-next-kind') ?? null;
  const badgeOf = (id: string): string =>
    container.querySelector(`[data-next-action="${id}"] [data-next-kind]`)?.textContent ?? '';

  it('何も記録が無い端末: 3 件とも定型', async () => {
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
    expect(shown().map(kindOf)).toEqual(['routine', 'routine', 'routine']);
    expect(badgeOf('backup')).toBe('定型');
    expect(container.querySelector('[data-next-kinds]')?.textContent).toBe('この一覧の内訳: 定型 3 件。定型は手順どおりに続けて片付けます。');
  });

  it('割当が偏っているとき: その用事だけが定量', async () => {
    await getRecordStore().insert(MEMBERS_COLLECTION, { name: 'A', email: 'a@example.com', role: 'member' });
    await getRecordStore().insert(MEMBERS_COLLECTION, { name: 'B', email: 'b@example.com', role: 'member' });
    await getRecordStore().insert(WORK_ASSIGNMENTS_COLLECTION, { member: 'a@example.com', title: '受注', hoursPerWeek: 30, note: '' });
    await getRecordStore().insert(WORK_ASSIGNMENTS_COLLECTION, { member: 'b@example.com', title: '発送', hoursPerWeek: 5, note: '' });
    await mount('2026-12-09');
    expect(shown()).toContain('assignments-skew');
    expect(kindOf('assignments-skew')).toBe('measure');
    expect(badgeOf('assignments-skew')).toBe('定量 · 週あたりの割当時間');
    expect(kindOf('backup')).toBe('routine');
    expect(container.querySelector('[data-next-kinds]')?.textContent).toContain('定量 1 件。');
    expect(container.querySelector('[data-next-kinds]')?.textContent).toContain('定量は数字を見てから決めます。');
  });

  it('苦情が在るとき: その用事は「判断」', async () => {
    await getRecordStore().insert(CLAIM_CASES_COLLECTION, { status: 'open', level: 'normal', receivedAt: '2026-12-01' });
    await mount('2026-12-09');
    expect(shown()).toContain('claims-open');
    expect(kindOf('claims-open')).toBe('judge');
    expect(badgeOf('claims-open')).toBe('判断');
    expect(container.querySelector('[data-next-kinds]')?.textContent).toContain('判断 1 件。');
    expect(container.querySelector('[data-next-kinds]')?.textContent).toContain('判断は相手や責任者と話してから決めます。');
  });

  it('内訳の 1 文は一覧の後に出る —— 一覧の前に置くのはまとめの 1 文だけ (2026-12-12 · ホームの上部を短く)', async () => {
    await mount('2026-12-09');
    const section = container.querySelector('[data-next-actions]')!;
    const s = container.querySelector('[data-next-summary]')!;
    const k = container.querySelector('[data-next-kinds]')!;
    const list = container.querySelector('.home-next-list')!;
    expect(list.compareDocumentPosition(k) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // 見出しと一覧の間に在る段落は、まとめの 1 文ただ 1 つ。
    const before = [...section.querySelectorAll(':scope > p')].filter(
      (p) => (p.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    );
    expect(before).toEqual([s]);
  });
});

describe('★ プロジェクト —— 困りごとの対応の期限と、予算の超過を出す', () => {
  const project = (over: object) => parseProject({ key: 'p', name: '春の催し', status: 'active', ...over }, []);
  const issue = parseProjectIssue({ project: 'p', title: '会場が取れない', level: 'high', status: 'open', due: '2026-12-08', action: '' });
  const cost = (amount: number) => parseProjectCost({ project: 'p', date: '2026-12-01', item: '会場費', amount });

  it('期限を過ぎた困りごとを「急ぎ」で出し、押すとプロジェクト管理へ移る。解決にすると消える', async () => {
    await getRecordStore().insert(PROJECTS_COLLECTION, project({}));
    const row = await getRecordStore().insert(PROJECT_ISSUES_COLLECTION, issue);
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'projects-issues-due', 'backup', 'goal-before']);
    expect(item('projects-issues-due').textContent).toContain('対応の期限を過ぎた困りごと 1 件');
    expect(item('projects-issues-due').textContent).toContain('「会場が取れない」（春の催し）');
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    await act(async () => item('projects-issues-due').querySelector<HTMLButtonElement>('button')!.click());
    off();
    expect(seen).toEqual(['projects']);
    await act(async () => void (await getRecordStore().update(row.id, { status: 'closed' })));
    await settleUntil(() => !shown().includes('projects-issues-due'), '解決にした後は用事が無い');
  });

  it('使ったお金が予算を超えると「早めに」で出す。開いたまま足した分も数える。予算の中なら出さない', async () => {
    await getRecordStore().insert(PROJECTS_COLLECTION, project({ budget: 100_000 }));
    await getRecordStore().insert(PROJECT_COSTS_COLLECTION, cost(100_000));
    await mount('2026-12-09');
    expect(shown()).not.toContain('projects-over-budget');
    await act(async () => void (await getRecordStore().insert(PROJECT_COSTS_COLLECTION, cost(23_456))));
    await settleUntil(() => shown().includes('projects-over-budget'), '予算を超えた用事');
    expect(item('projects-over-budget').textContent).toContain('使ったお金が予算を超えたプロジェクトが 1 件あります');
    expect(item('projects-over-budget').textContent).toContain('「春の催し」で、23,456 円の超過です。');
  });

  it('止めているプロジェクトなら、どちらも出さない', async () => {
    await getRecordStore().insert(PROJECTS_COLLECTION, project({ status: 'paused', budget: 1 }));
    await getRecordStore().insert(PROJECT_ISSUES_COLLECTION, issue);
    await getRecordStore().insert(PROJECT_COSTS_COLLECTION, cost(500));
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
  });
});

describe('★ 資金計画の輪 —— 終わった月の輪の止まりを出す', () => {
  const plan = (start: string) => fundPlanOf({ ...fundPlanForm(null), start });
  const cycle = (done: boolean) => ({ months: [{ t: 1, sales: 90, cost: null, labor: null, other: null, balance: null, cause: '客数が少なかった', action: 'チラシを配る', done }] });

  it('先月の輪が途中なら「早めに」で出し、押すと資金計画へ移る。やった印を付けると消える', async () => {
    await getRecordStore().insert(FUND_PLAN_COLLECTION, plan('2026-11'));
    const row = await getRecordStore().insert(FUND_CYCLE_COLLECTION, cycle(false));
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'fund-cycle-stalled', 'goal-before']);
    expect(item('fund-cycle-stalled').textContent).toContain('資金計画の 2026年11月 の輪が止まっています');
    expect(item('fund-cycle-stalled').textContent).toContain('次は「決めた事をやったら、やった印を付ける」です。');
    const seen: string[] = [];
    const off = onNavigate((id) => seen.push(id));
    await act(async () => item('fund-cycle-stalled').querySelector<HTMLButtonElement>('button')!.click());
    off();
    expect(seen).toEqual(['fund-plan']);
    await act(async () => void (await getRecordStore().update(row.id, cycle(true))));
    await settleUntil(() => !shown().includes('fund-cycle-stalled'), '回し終えた後は用事が無い');
  });

  it('1 か月目の年月を決めていない計画・輪を回し始めていない計画では出さない', async () => {
    await getRecordStore().insert(FUND_PLAN_COLLECTION, plan(''));
    await getRecordStore().insert(FUND_CYCLE_COLLECTION, cycle(false));
    await mount('2026-12-09');
    expect(shown()).toEqual(['security-critical', 'backup', 'goal-before']);
  });
});
