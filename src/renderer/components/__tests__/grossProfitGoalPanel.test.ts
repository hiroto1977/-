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
import { SERVICES } from '../../services';

const ROWS: readonly GoalActualRow[] = [
  { period: '2027-01', revenue: 20_000_000, cogs: 12_000_000 },
  { period: '2027-02', revenue: 15_000_000, cogs: 8_000_000 },
];

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function render(props: { rows?: readonly GoalActualRow[]; aov?: number | null; today: string }): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(
      createElement(GrossProfitGoalPanel, {
        rows: props.rows ?? ROWS,
        aov: props.aov === undefined ? 50_000 : props.aov,
        params: DEFAULT_GROSS_PROFIT_GOAL_PARAMS,
        today: props.today,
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
    expect(q('[data-goal-blank="orders"]')).toBe('必要な受注件数は、売上集計に記録が入ると算定します (平均受注単価で割ります)。');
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
    expect(q('[data-goal-blank="revenue"]')).toBe('必要な売上高は、期間内に粗利の実績が入ると算定します (実績の粗利率で割ります)。');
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
