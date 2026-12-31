/**
 * 今やること (`data/nextActions.ts`) —— 規則 1 つずつ・順位・上限・文。
 *
 * 文は値ごと留める (断片の `toContain` では、繋ぎ目を変える変異体が通る)。
 * 今日の日付は引数で渡す (壁時計に依らない)。
 */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readOriginalSource } from '../../../shared/__tests__/originalSource';
import { rereadModule } from '../../../shared/__tests__/rereadModule';
import type { SecurityCheck } from '../../../shared/dbSecurityPosture';
import {
  goalMissingNote,
  goalPaceLine,
  goalPlanReachLine,
  goalStatusLine,
  grossProfitGoalProgress,
  NO_GOAL_PLAN,
  type GoalPlanRatios,
  type GoalActualRow,
  type GrossProfitGoalProgress,
} from '../../../shared/grossProfitGoal';
import {
  MAX_NEXT_ACTIONS,
  NEXT_ACTION_KIND_LABEL,
  NEXT_ACTION_RULE_COUNT,
  nextActionKind,
  nextActionKindBadge,
  nextActionMeasure,
  nextActions,
  nextActionsHiddenNote,
  nextActionsKindNote,
  nextActionsSummary,
  type NextActionInputs,
} from '../nextActions';
import type { Deadline, DeadlineAlert } from '../deadlineCalendar';
import { hydroponicsCapacityLine } from '../goalPlan';
import { assignmentImbalanceNote, assignmentLoad, overStatutoryNote } from '../../../shared/workAssignment';
import { monthClose, type MonthClose } from '../monthClose';
import type { DeclineStreak, TrendAlerts } from '../trendAlerts';

const flat: DeclineStreak = { streak: 0, hasSeries: true, latest: 100, peak: 100, dropFromPeakPct: null };
const trendOf = (revenue: DeclineStreak): TrendAlerts => ({ revenue, operatingProfit: flat });

const check = (id: string, severity: SecurityCheck['severity'], label: string): SecurityCheck => ({
  id,
  label,
  severity,
  weight: 10,
  ok: false,
  recommendation: 'x',
  availability: 'available',
});

const row = (period: string, revenue: number, cogs: number): GoalActualRow => ({ period, revenue, cogs });
const goalAt = (today: string, rows: readonly GoalActualRow[], plan: GoalPlanRatios = NO_GOAL_PLAN): GrossProfitGoalProgress => {
  const g = grossProfitGoalProgress(rows, today, null, undefined, plan);
  if (g === null) throw new Error('進み具合が null');
  return g;
};

const QUIET: NextActionInputs = {
  claimRows: [],
  securityChecks: [],
  goal: null,
  trend: trendOf(flat),
  declineWarnStreak: 2,
  monthClose: null,
  consultations: { count: 0, target: null, oldest: null },
  improvement: null,
  deadline: null,
  weeklyNumbers: null,
  assignments: assignmentLoad([], [], 40),
  salesGap: null,
  hydroponics: null,
  foodPermit: null,
  dailyCheck: null,
  projectDue: null,
  projectIssues: null,
  projectBudget: null,
  fundCycle: null,
};

const ROSTER = [
  { key: 'a@example.com', name: 'A' },
  { key: 'b@example.com', name: 'B' },
];
const assign = (member: string, hoursPerWeek: number) => ({ member, title: '業務', hoursPerWeek, note: '' });

const deadlineOf = (patch: Partial<Deadline>): Deadline => ({
  id: 'corp-tax',
  date: '2027-05-31',
  weekend: null,
  holiday: null,
  title: '法人税の確定申告と納付',
  note: null,
  basis: 'tax-corp-tax-return-deadline',
  daysLeft: 20,
  level: 'soon',
  done: false,
  ...patch,
});
const alertOf = (patch: Partial<Deadline>, others = 0): DeadlineAlert => ({ deadline: deadlineOf(patch), others });
/** 2027-02 の締め —— 売上の記録だけが在る (残りは KPI 実績・貸借対照表・控え)。 */
const closeOf = (patch: { sales?: boolean; kpi?: boolean; all?: boolean }): MonthClose => {
  const c = monthClose({
    month: '2027-02',
    sales: patch.sales || patch.all ? [{ date: '2027-02-03', channel: 'shopify', amount: 1000, orders: 1 }] : [],
    kpi: patch.kpi || patch.all ? [{ period: '2027-02', unit: '全社', revenue: 1000, cogs: 400, advertising: 0, sga: 0, depreciation: 0 }] : [],
    balanceSheets: patch.all ? [{ asOf: '2027-02-28' }] : [],
    claimRows: [],
    lastCopyDate: patch.all ? '2027-03-02' : null,
  });
  if (c === null) throw new Error('締めが null');
  return c;
};
const run = (patch: Partial<NextActionInputs>) => nextActions({ ...QUIET, ...patch });
const ids = (patch: Partial<NextActionInputs>): string[] => run(patch).actions.map((a) => a.id);

describe('何も無ければ、何も出さない', () => {
  it('静かな入力は 0 件・切った件数も 0', () => {
    expect(run({})).toEqual({ actions: [], hidden: 0, counts: { now: 0, soon: 0 } });
    expect(nextActionsHiddenNote(run({}))).toBeNull();
    expect(nextActionsSummary(run({}))).toBeNull();
  });
});

describe('食品の営業許可・届出の期限', () => {
  it('過ぎた許可は「急ぎ」で出し、許可・届出の面を開く', () => {
    expect(run({ foodPermit: { level: 'now', name: '飲食店営業許可', daysLeft: -3, others: 0 } }).actions).toEqual([
      {
        id: 'food-permit-now',
        level: 'now',
        title: '営業許可・届出の期限を 3 日過ぎています: 飲食店営業許可',
        why: '期限が切れたまま営業すると、許可の無い営業になりえます。更新の手続きを保健所で確かめます。',
        target: 'food',
        view: 'permits',
      },
    ]);
  });

  it('近い許可は「早めに」で出し、ほかの件数を添える', () => {
    const a = run({ foodPermit: { level: 'soon', name: '菓子製造業許可', daysLeft: 20, others: 2 } }).actions[0];
    expect(a?.id).toBe('food-permit-soon');
    expect(a?.title).toBe('営業許可・届出の期限まで あと 20 日です: 菓子製造業許可');
    expect(a?.why).toContain('ほかに 2 件の期限が近づいています。');
  });

  it('★ 期限の日は「今日まで」と言い、「早めに」で出す (変異検査が見ていなかった境目 · run 49178144051)', () => {
    const a = run({ foodPermit: { level: 'soon', name: '飲食店営業許可', daysLeft: 0, others: 0 } }).actions[0];
    expect(a?.level).toBe('soon');
    expect(a?.title).toBe('営業許可・届出の期限は今日までです: 飲食店営業許可');
  });

  it('知らせる物が無ければ出さない', () => {
    expect(ids({ foodPermit: null })).toEqual([]);
  });
});

describe('毎日の点検 —— 今日の記録がまだ', () => {
  it('昨日まで記録していれば「早めに」で出し、毎日の点検の画面を開く', () => {
    expect(run({ dailyCheck: { items: 3, lastDate: '2026-12-16', days: 1 } }).actions).toEqual([
      {
        id: 'daily-check',
        level: 'soon',
        title: '今日の点検がまだです (3 項目)',
        why: '最後の記録は昨日 (2026-12-16) です。確かめた項目に印を付けて記録すると、毎月の振り返りと記録用紙に残ります。',
        target: 'daily-checks',
      },
    ]);
  });

  it('2 日以上あいていれば、日数を言う', () => {
    const a = run({ dailyCheck: { items: 1, lastDate: '2026-12-14', days: 3 } }).actions[0];
    expect(a?.title).toBe('今日の点検がまだです (1 項目)');
    expect(a?.why).toBe('最後の記録は 3 日前 (2026-12-14) です。確かめた項目に印を付けて記録すると、毎月の振り返りと記録用紙に残ります。');
  });

  it('知らせる物が無ければ出さない', () => {
    expect(ids({ dailyCheck: null })).toEqual([]);
  });

  it('順位: 許可の期限 (早めに) の後・士業への相談の前', () => {
    expect(
      ids({
        foodPermit: { level: 'soon', name: '飲食店営業許可', daysLeft: 20, others: 0 },
        dailyCheck: { items: 3, lastDate: '2026-12-16', days: 1 },
        consultations: { count: 1, target: 'lawyer', oldest: null },
      }),
    ).toEqual(['food-permit-soon', 'daily-check', 'consultations-open']);
  });
});

describe('プロジェクト —— 期限を過ぎた・今日が期限のタスク', () => {
  it('「急ぎ」で出し、件数・いちばん早い物・止め方を言う', () => {
    expect(run({ projectDue: { over: 2, today: 1, task: '会場を予約する', project: '春の催し' } }).actions).toEqual([
      {
        id: 'projects-due',
        level: 'now',
        title: 'プロジェクトに、期限を過ぎたタスク 2 件・今日が期限のタスク 1 件があります',
        why: 'いちばん早い物は「会場を予約する」（春の催し）です。終わっていれば状態を「完了」に、延ばすなら期限を直します。続けないプロジェクトは、状態を「止めている」にするとここに出ません。',
        target: 'projects',
      },
    ]);
  });

  it('0 件の側は言わない・読めない名前と長すぎる名前も出せる', () => {
    const title = (over: number, today: number) => run({ projectDue: { over, today, task: '', project: 'あ'.repeat(61) } }).actions[0];
    expect(title(1, 0)?.title).toBe('プロジェクトに、期限を過ぎたタスク 1 件があります');
    expect(title(0, 1)?.title).toBe('プロジェクトに、今日が期限のタスク 1 件があります');
    expect(title(0, 1)?.why).toContain(`「(名前が読めません)」（${'あ'.repeat(60)}…）です。`);
  });

  it('順位: 許可の期限 (急ぎ) の後・点検の前。無ければ出さない', () => {
    expect(ids({ projectDue: null })).toEqual([]);
    expect(
      ids({
        dailyCheck: { items: 3, lastDate: '2026-12-16', days: 1 },
        foodPermit: { level: 'now', name: '飲食店営業許可', daysLeft: -3, others: 0 },
        projectDue: { over: 1, today: 0, task: 'a', project: 'b' },
      }),
    ).toEqual(['food-permit-now', 'projects-due', 'daily-check']);
  });
});

describe('期限のカレンダー', () => {
  const LAST = '済ませたら、経営サマリーの「期限のカレンダー」で済んだ印を付けると、ここから消えます。';

  it('近い期限を「早めに」で出す (条件の断りが無く、ほかの期限も無い)', () => {
    expect(run({ deadline: alertOf({}) }).actions).toEqual([
      {
        id: 'deadline-soon',
        level: 'soon',
        title: '期限が近づいています: 法人税の確定申告と納付 — 2027-05-31 (あと 20 日)',
        why: LAST,
        target: 'overview',
        view: 'deadlines',
      },
    ]);
  });

  it('日が無い期限は「急ぎ」で出す (条件の断りと、ほかの期限の数を添える)', () => {
    const note = '消費税を納める事業者 (課税事業者) だけです。';
    expect(run({ deadline: alertOf({ level: 'now', daysLeft: 0, note }, 2) }).actions).toEqual([
      {
        id: 'deadline-now',
        level: 'now',
        title: '期限が近づいています: 法人税の確定申告と納付 — 2027-05-31 (今日が期限です)',
        why: `${note}ほかに 2 件の期限が近づいています。${LAST}`,
        target: 'overview',
        view: 'deadlines',
      },
    ]);
  });

  it('過ぎた期限は「近づいています」と言わない (過ぎた日数を言う)', () => {
    const overdue = run({ deadline: alertOf({ level: 'now', daysLeft: -3, date: '2026-11-10', title: '雇用保険の資格取得届 (10 月 20 日に雇った人の分)' }) }).actions[0];
    expect(overdue?.title).toBe('期限を過ぎています: 雇用保険の資格取得届 (10 月 20 日に雇った人の分) — 2026-11-10 (3 日過ぎています)');
    // 境目: 当日はまだ「近づいています」。
    expect(run({ deadline: alertOf({ level: 'now', daysLeft: 0 }) }).actions[0]?.title).toContain('期限が近づいています: ');
  });

  it('知らせる段階に入っていない期限は出さない', () => {
    expect(ids({ deadline: alertOf({ level: null, daysLeft: 200 }) })).toEqual([]);
  });

  it('「急ぎ」は守りの最重要の後・粗利の目標の前、「早めに」は月の締めの後・士業への相談の前に並ぶ', () => {
    expect(
      ids({
        securityChecks: [check('encryption', 'critical', '暗号化')],
        deadline: alertOf({ level: 'now', daysLeft: 3 }),
        goal: goalAt('2026-12-09', []),
      }),
    ).toEqual(['security-critical', 'deadline-now', 'goal-before']);
    expect(
      ids({
        monthClose: closeOf({ sales: true }),
        deadline: alertOf({}),
        consultations: { count: 1, target: 'lawyer', oldest: null },
      }),
    ).toEqual(['month-close', 'deadline-soon', 'consultations-open']);
  });
});

describe('苦情の記録', () => {
  it('カスハラの疑いで終了していない件を「急ぎ」で数える (人が直した判定を優先する)', () => {
    const r = run({
      claimRows: [
        { status: 'open', level: 'harassment' },
        { status: 'escalated', level: 'normal', reviewedLevel: 'harassment' },
        { status: 'closed', level: 'harassment' },
        { status: 'open', level: 'harassment', reviewedLevel: 'normal' },
      ],
    });
    expect(r.actions).toEqual([
      {
        id: 'claims-harassment',
        level: 'now',
        title: 'カスハラの疑いがある苦情が 2 件、終了になっていません',
        why: '担当者 1 人に抱えさせず、責任者へ引き継ぐか・対応を打ち切るかを決めます。',
        target: 'claims',
      },
      {
        id: 'claims-open',
        level: 'soon',
        title: '終了になっていない苦情が 1 件あります',
        why: '返金や解約で粗利を失わないよう、早く片付けます。',
        target: 'claims',
      },
    ]);
  });

  it('終了した件だけなら出さない', () => {
    expect(ids({ claimRows: [{ status: 'closed', level: 'harassment' }, { status: 'closed', level: 'normal' }] })).toEqual([]);
  });

  it('判定が読めない行は、ふつうの苦情として数える (落とさない)', () => {
    expect(ids({ claimRows: [{ status: 'open', level: 42 }] })).toEqual(['claims-open']);
  });
});

describe('セキュリティ診断', () => {
  it('最重要の未達は「急ぎ」—— 設定に欄が在れば、その欄まで送る', () => {
    expect(run({ securityChecks: [check('auto-lock', 'medium', '自動ロック'), check('encryption', 'critical', '暗号化')] }).actions).toEqual([
      {
        id: 'security-critical',
        level: 'now',
        title: '守りの最重要の項目が未達です: 暗号化',
        why: '端末を失くしたり覗かれたりしたときに、売上や顧客の記録を読まれないようにします。',
        target: 'settings',
        view: 'record-encryption',
      },
    ]);
  });

  it('設定に欄が無い最重要の項目は、診断の画面の「この端末の守り」の面へ送る', () => {
    expect(run({ securityChecks: [check('no-such-panel', 'critical', '名前')] }).actions).toEqual([
      {
        id: 'security-critical',
        level: 'now',
        title: '守りの最重要の項目が未達です: 名前',
        why: '端末を失くしたり覗かれたりしたときに、売上や顧客の記録を読まれないようにします。',
        target: 'security',
        view: 'device',
      },
    ]);
  });

  it('控えの未達は「早めに」—— 控えの欄へ送る', () => {
    expect(run({ securityChecks: [check('master-password', 'high', 'x'), check('backup-fresh', 'medium', '控えの新しさ')] }).actions).toEqual([
      {
        id: 'backup',
        level: 'soon',
        title: '記録の控えが足りていません: 控えの新しさ',
        why: '端末が壊れても、売上や苦情の記録を戻せるようにします。',
        target: 'settings',
        view: 'encrypted-copy',
      },
    ]);
  });

  it('最重要でも控えでもない項目だけなら出さない', () => {
    expect(ids({ securityChecks: [check('auto-lock', 'medium', 'x'), check('integrity', 'high', 'y')] })).toEqual([]);
  });
});

describe('粗利の目標', () => {
  it('開始前は、始まる月を知らせる', () => {
    expect(run({ goal: goalAt('2026-12-09', []) }).actions).toEqual([
      {
        id: 'goal-before',
        level: 'soon',
        title: '粗利の目標は 2027-01 に始まります',
        why: '始まる前に売上の記録を 1 件入れてみると、受注単価が出て、月あたりに要る件数まで逆算できます。',
        target: 'sales',
      },
    ]);
  });

  it('期間の中で未入力の月が在れば「急ぎ」—— 文は目標の枠と同じ物', () => {
    const g = goalAt('2027-03-10', [row('2027-01', 20_000_000, 10_000_000)]);
    const r = run({ goal: g });
    expect(r.actions.map((a) => a.id)).toEqual(['goal-missing', 'goal-behind']);
    expect(r.actions[0]).toEqual({
      id: 'goal-missing',
      level: 'now',
      title: '粗利の目標の期間に、実績が未入力の月があります',
      why: goalMissingNote(g),
      target: 'kpi',
    });
    expect(r.actions[0]?.why).toContain('2027-02');
  });

  it('ペースに届いていなければ「早めに」—— 不足と、残りの月に要る額を続けて言う', () => {
    const g = goalAt('2027-03-10', [row('2027-01', 3_000_000, 1_000_000), row('2027-02', 3_000_000, 1_000_000)]);
    expect(run({ goal: g }).actions).toEqual([
      {
        id: 'goal-behind',
        level: 'soon',
        title: '粗利が目標のペースに届いていません',
        why: `${goalPaceLine(g)}${goalStatusLine(g)}`,
        target: 'overview',
        view: 'goal',
      },
    ]);
    expect(goalPaceLine(g)).not.toBeNull();
  });

  it('★ 開業前の見込みの月の粗利が、月あたりに要る額に届かなければ「早めに」—— 文は目標の枠と同じ物', () => {
    // 目標 5,000 万円 / 6 か月 → 月あたり 8,333,334 円。見込みの月の粗利 786 万円では 47 万円ほど足りない。
    const g = goalAt('2026-12-09', [], { marginRatio: 0.593, unitPrice: 150, monthlyGross: 7_867_586 });
    const reach = goalPlanReachLine(g);
    expect(reach).toContain('足りません');
    expect(run({ goal: g }).actions).toEqual([
      {
        id: 'goal-plan-short',
        level: 'soon',
        title: '見込みの月の粗利では、粗利の目標に届きません',
        why: `${reach}見込みは経営サマリーの「粗利の目標」の枠で直せます。`,
        target: 'overview',
        view: 'goal',
      },
      {
        id: 'goal-before',
        level: 'soon',
        title: '粗利の目標は 2027-01 に始まります',
        why: '始まる前に売上の記録を 1 件入れてみると、見込みではなく実績の受注単価で、月あたりに要る件数を逆算し直します。',
        target: 'sales',
      },
    ]);
  });

  it('対照: 見込みの月の粗利が届くなら出さない (境目ちょうども届く)', () => {
    const exact = goalAt('2026-12-09', [], { marginRatio: null, unitPrice: null, monthlyGross: 8_333_334 });
    expect(goalPlanReachLine(exact)).toContain('届きます');
    expect(ids({ goal: exact })).toEqual(['goal-before']);
    const short = goalAt('2026-12-09', [], { marginRatio: null, unitPrice: null, monthlyGross: 8_333_333 });
    expect(ids({ goal: short })).toEqual(['goal-plan-short', 'goal-before']);
  });

  it('対照: 見込みが無ければ出さない・単価の見込みが無ければ開始前の文は今までのまま', () => {
    const g = goalAt('2026-12-09', []);
    expect(ids({ goal: g })).toEqual(['goal-before']);
    expect(run({ goal: g }).actions[0]?.why).toBe('始まる前に売上の記録を 1 件入れてみると、受注単価が出て、月あたりに要る件数まで逆算できます。');
  });

  /** 見込みの単価が試算の販売単価 (150 円) と同じ —— 件数を株として読める。月の粗利の見込みは入れない。 */
  const plantGoal = (): GrossProfitGoalProgress => goalAt('2026-12-09', [], { marginRatio: 0.593, unitPrice: 150, monthlyGross: null });

  it('★ 水耕栽培の試算の出荷株数が、要る株数に届かなければ「早めに」—— 文は経営サマリーの枠と同じ物', () => {
    const g = plantGoal();
    const need = g.requiredOrdersPerMonth!;
    const h = { unitPriceYen: 150, shippedPlantsPerMonth: need - 1 };
    const line = hydroponicsCapacityLine(g, h);
    expect(line).toContain('1 株足りません');
    expect(run({ goal: g, hydroponics: h }).actions[0]).toEqual({
      id: 'goal-capacity-short',
      level: 'soon',
      title: '水耕栽培の試算の出荷では、粗利の目標に要る株数に届きません',
      why: `${line}試算は経営サマリーの「水耕栽培の試算」の枠で直せます。`,
      target: 'overview',
      view: 'goal',
    });
    expect(ids({ goal: g, hydroponics: h })).toEqual(['goal-capacity-short', 'goal-before']);
  });

  it('対照: 出荷株数が要る株数に届けば出さない (境目ちょうども届く)', () => {
    const g = plantGoal();
    const need = g.requiredOrdersPerMonth!;
    expect(ids({ goal: g, hydroponics: { unitPriceYen: 150, shippedPlantsPerMonth: need } })).toEqual(['goal-before']);
  });

  it('対照: 単価が試算と違う・試算が無い・目標が無いなら出さない (件数を株として読めない)', () => {
    const g = plantGoal();
    const need = g.requiredOrdersPerMonth!;
    expect(ids({ goal: g, hydroponics: { unitPriceYen: 200, shippedPlantsPerMonth: need - 1 } })).toEqual(['goal-before']);
    expect(ids({ goal: g, hydroponics: null })).toEqual(['goal-before']);
    expect(ids({ goal: null, hydroponics: { unitPriceYen: 150, shippedPlantsPerMonth: 0 } })).toEqual([]);
  });

  it('対照: 期間が終われば、見込みが足りなくても出さない (月あたりに要る額が無い)', () => {
    const g = goalAt('2027-08-01', [], { marginRatio: null, unitPrice: null, monthlyGross: 1 });
    expect(g.requiredPerMonth).toBeNull();
    expect(ids({ goal: g })).not.toContain('goal-plan-short');
  });

  it('ペースより先なら出さない', () => {
    const g = goalAt('2027-03-10', [row('2027-01', 30_000_000, 10_000_000), row('2027-02', 30_000_000, 10_000_000)]);
    expect(g.paceGap).toBeGreaterThan(0);
    expect(ids({ goal: g })).toEqual([]);
  });

  it('ちょうどペースどおり (差が 0) なら出さない', () => {
    const g = goalAt('2027-03-10', [row('2027-01', 3_000_000, 1_000_000), row('2027-02', 3_000_000, 1_000_000)]);
    expect(ids({ goal: { ...g, paceGap: 0 } })).toEqual([]);
  });

  it('期間が終わった後は、ペースの知らせを出さない (届かなかったことは目標の枠が言う)', () => {
    const months = ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06'];
    const g = goalAt('2027-08-01', months.map((m) => row(m, 3_000_000, 1_000_000)));
    expect(g.phase).toBe('ended');
    expect(g.paceGap).toBeLessThan(0);
    expect(ids({ goal: g })).toEqual([]);
  });

  it('目安がまだ 0 の月 (ペースの文が無い) は、不足と言わない', () => {
    const g = goalAt('2027-03-10', [row('2027-01', 3_000_000, 1_000_000), row('2027-02', 3_000_000, 1_000_000)]);
    const firstMonth = { ...g, expectedByNow: 0, paceGap: -1 };
    expect(goalPaceLine(firstMonth)).toBeNull();
    expect(ids({ goal: firstMonth })).toEqual([]);
  });
});

describe('売上の連続下落', () => {
  const falling = (streak: number, dropFromPeakPct: number | null): DeclineStreak => ({
    streak,
    hasSeries: true,
    latest: 80,
    peak: 100,
    dropFromPeakPct,
  });

  it('しきい値に届いたら知らせる (下落率が在れば添える)', () => {
    expect(run({ trend: trendOf(falling(2, 20)) }).actions).toEqual([
      {
        id: 'trend-revenue',
        level: 'soon',
        title: '売上が 2 期つづけて前の期を下回っています',
        why: '下がり始める前から 20% 減っています。どの月から・何が減ったかを確かめます。',
        target: 'kpi',
      },
    ]);
  });

  it('下落率が出せないときは、率を言わない', () => {
    expect(run({ trend: trendOf(falling(3, null)) }).actions[0]?.why).toBe('どの月から・何が減ったかを確かめます。');
  });

  it('しきい値の手前では知らせない・しきい値を上げれば消える', () => {
    expect(ids({ trend: trendOf(falling(1, 5)) })).toEqual([]);
    expect(ids({ trend: trendOf(falling(2, 20)), declineWarnStreak: 3 })).toEqual([]);
    expect(ids({ trend: trendOf(falling(3, 20)), declineWarnStreak: 3 })).toEqual(['trend-revenue']);
  });

  it('下落していない (0 期) は、しきい値が 0 でも知らせない', () => {
    expect(ids({ trend: trendOf(flat), declineWarnStreak: 0 })).toEqual([]);
    expect(ids({ trend: trendOf(falling(1, 5)), declineWarnStreak: 0 })).toEqual(['trend-revenue']);
  });

  it('しきい値が数として読めないときは知らせない', () => {
    expect(ids({ trend: trendOf(falling(9, 50)), declineWarnStreak: Number.NaN })).toEqual([]);
    expect(ids({ trend: trendOf(falling(9, 50)), declineWarnStreak: undefined as unknown as number })).toEqual([]);
  });

  it('営業利益の下落だけでは知らせない (見るのは売上)', () => {
    expect(ids({ trend: { revenue: flat, operatingProfit: falling(5, 40) } })).toEqual([]);
  });
});

describe('月の締め', () => {
  it('締め始めた月に残りが在れば知らせる —— 残りの項目の名前を言う', () => {
    expect(run({ monthClose: closeOf({ sales: true }) }).actions).toEqual([
      {
        id: 'month-close',
        level: 'soon',
        title: '2027-02 の締めが、あと 3 項目残っています',
        why: '残り: KPI 実績 (売上高と売上原価)・貸借対照表・暗号化した控え',
        target: 'overview',
        view: 'month-close',
      },
    ]);
  });

  it('売上の記録も KPI 実績も無い月は知らせない (まだ締める物が無い)', () => {
    const c = closeOf({});
    expect(c.started).toBe(false);
    expect(c.done).toBeLessThan(c.steps.length);
    expect(ids({ monthClose: c })).toEqual([]);
  });

  it('全部揃った月は知らせない', () => {
    const c = closeOf({ all: true });
    expect(c.done).toBe(c.steps.length);
    expect(ids({ monthClose: c })).toEqual([]);
  });
});

describe('士業への相談', () => {
  it('完了になっていない相談を数え、いちばん古い相談の士業の画面へ送る', () => {
    expect(
      run({ consultations: { count: 2, target: 'lawyer', oldest: { date: '2027-01-15', topic: '契約書の確認' } } }).actions,
    ).toEqual([
      {
        id: 'consultations-open',
        level: 'soon',
        title: '士業への相談が 2 件、完了になっていません',
        why: 'いちばん古いのは 2027-01-15 の「契約書の確認」です。済んだ相談を「完了」に変えると、ここから消えます。',
        target: 'lawyer',
      },
    ]);
  });

  it('日付が読める相談が無ければ、いちばん古い相談は言わない', () => {
    expect(run({ consultations: { count: 1, target: 'cpa', oldest: null } }).actions).toEqual([
      {
        id: 'consultations-open',
        level: 'soon',
        title: '士業への相談が 1 件、完了になっていません',
        why: '済んだ相談を「完了」に変えると、ここから消えます。',
        target: 'cpa',
      },
    ]);
  });

  it('0 件なら出さない・開く画面が決まらなければ出さない', () => {
    expect(ids({ consultations: { count: 0, target: 'cpa', oldest: null } })).toEqual([]);
    expect(ids({ consultations: { count: 1, target: null, oldest: null } })).toEqual([]);
  });
});

describe('KPI 改善サイクル', () => {
  it('止まっていれば、止まった理由をそのまま言う', () => {
    expect(run({ improvement: { kind: 'stopped', reason: '見直してください。' } }).actions).toEqual([
      { id: 'improvement-stopped', level: 'soon', title: 'KPI の改善サイクルが止まっています', why: '見直してください。', target: 'kpi', view: 'improve' },
    ]);
  });

  it('結果待ちなら、要る月を言う', () => {
    expect(run({ improvement: { kind: 'await', period: '2027-02' } }).actions).toEqual([
      {
        id: 'improvement-await',
        level: 'soon',
        title: '選んだ打ち手の結果を見るには、2027-02 の KPI 実績が要ります',
        why: '実績を入れると、打ち手が見込みどおり効いたかを判定します。',
        target: 'kpi',
      },
    ]);
  });

  it('途中でなければ出さない', () => {
    expect(ids({ improvement: null })).toEqual([]);
  });
});

describe('週ごとの数字 (見張りアシスタント)', () => {
  it('先週ぶんが抜けていれば知らせる (1 週だけなら、抜けた週の数は言わない)', () => {
    expect(run({ weeklyNumbers: { week: '2027-03-01', lastRecorded: '2027-02-22', missed: 1 } }).actions).toEqual([
      {
        id: 'weekly-numbers',
        level: 'soon',
        title: '先週 (2027-03-01 の週) の数字が、まだ記録されていません',
        why: '最後の記録は 2027-02-22 の週です。エックス・広告・アナリティクスの数字を写すと、前の週と比べた週次レポートが出ます。4 週より長くあくと、この知らせは出なくなります。',
        target: 'watch',
      },
    ]);
  });

  it('2 週以上抜けていれば、抜けた週の数を言う', () => {
    expect(run({ weeklyNumbers: { week: '2027-03-01', lastRecorded: '2027-02-08', missed: 3 } }).actions[0]?.why).toBe(
      '最後の記録は 2027-02-08 の週です。記録が 3 週ぶん抜けています。エックス・広告・アナリティクスの数字を写すと、前の週と比べた週次レポートが出ます。4 週より長くあくと、この知らせは出なくなります。',
    );
  });

  it('抜けていなければ出さない', () => {
    expect(ids({ weeklyNumbers: null })).toEqual([]);
  });

  it('売上の下落の後・粗利の目標 (開始前) の前に並ぶ', () => {
    expect(
      ids({
        trend: trendOf({ streak: 2, hasSeries: true, latest: 1, peak: 2, dropFromPeakPct: 50 }),
        weeklyNumbers: { week: '2027-03-01', lastRecorded: '2027-02-22', missed: 1 },
        goal: goalAt('2026-12-09', []),
      }),
    ).toEqual(['trend-revenue', 'weekly-numbers', 'goal-before']);
  });
});

describe('業務の割当', () => {
  const over = assignmentLoad([assign('a@example.com', 45), assign('b@example.com', 40)], ROSTER, 40);
  const overAndSkew = assignmentLoad([assign('a@example.com', 50), assign('b@example.com', 5)], ROSTER, 40);
  const skew = assignmentLoad([assign('a@example.com', 30), assign('b@example.com', 5)], ROSTER, 40);
  const even = assignmentLoad([assign('a@example.com', 20), assign('b@example.com', 20)], ROSTER, 40);

  it('標本: 4 つの場面は、チームの画面の文で見分けが付く', () => {
    expect([overStatutoryNote(over) !== null, assignmentImbalanceNote(over) !== null]).toEqual([true, false]);
    expect([overStatutoryNote(overAndSkew) !== null, assignmentImbalanceNote(overAndSkew) !== null]).toEqual([true, true]);
    expect([overStatutoryNote(skew) !== null, assignmentImbalanceNote(skew) !== null]).toEqual([false, true]);
    expect([overStatutoryNote(even) !== null, assignmentImbalanceNote(even) !== null]).toEqual([false, false]);
  });

  it('法定労働時間を超える人が居れば知らせる —— 文はチームの画面と同じ物', () => {
    expect(run({ assignments: over }).actions).toEqual([
      {
        id: 'assignments-over',
        level: 'soon',
        title: '業務の割当どおりに働くと、週の法定労働時間を超える人がいます',
        why: overStatutoryNote(over),
        target: 'team',
      },
    ]);
    expect(overStatutoryNote(over)).toContain('A さん（週 45 時間）');
  });

  it('超える人が居て偏りも在れば、偏りの文を続ける (知らせは 1 件)', () => {
    const r = run({ assignments: overAndSkew }).actions;
    expect(r.map((a) => a.id)).toEqual(['assignments-over']);
    expect(r[0]?.why).toBe(`${overStatutoryNote(overAndSkew)}${assignmentImbalanceNote(overAndSkew)}`);
  });

  it('超える人が居なくても、偏っていれば知らせる', () => {
    expect(run({ assignments: skew }).actions).toEqual([
      {
        id: 'assignments-skew',
        level: 'soon',
        title: '業務の割当の時間が、1 人に偏っています',
        why: assignmentImbalanceNote(skew),
        target: 'team',
      },
    ]);
    expect(assignmentImbalanceNote(skew)).toContain('A さんに割当の時間が偏っています');
  });

  it('超えも偏りも無ければ出さない・割当が 1 件も無ければ出さない', () => {
    expect(ids({ assignments: even })).toEqual([]);
    expect(ids({ assignments: assignmentLoad([], ROSTER, 40) })).toEqual([]);
  });

  it('改善サイクルの後・売上の下落の前に並ぶ', () => {
    expect(
      ids({
        improvement: { kind: 'await', period: '2027-02' },
        assignments: skew,
        trend: trendOf({ streak: 2, hasSeries: true, latest: 1, peak: 2, dropFromPeakPct: 50 }),
      }),
    ).toEqual(['improvement-await', 'assignments-skew', 'trend-revenue']);
  });
});

describe('売上の記録の止まり', () => {
  it('止まっていれば、日数と最後の記録の日を言う', () => {
    expect(run({ salesGap: { lastDate: '2027-02-20', days: 18 } }).actions).toEqual([
      {
        id: 'sales-gap',
        level: 'soon',
        title: '売上の記録が 18 日、止まっています',
        why: '最後の売上の記録は 2027-02-20 です。入れ忘れが在れば、まとめて入れると月の締めと粗利の目標に届きます。売上が無かっただけなら、そのままで構いません (45 日を過ぎると、この知らせは出なくなります)。',
        target: 'sales',
      },
    ]);
  });

  it('止まっていなければ出さない', () => {
    expect(ids({ salesGap: null })).toEqual([]);
  });

  it('売上の下落の後・週ごとの数字の前に並ぶ', () => {
    expect(
      ids({
        trend: trendOf({ streak: 2, hasSeries: true, latest: 1, peak: 2, dropFromPeakPct: 50 }),
        salesGap: { lastDate: '2027-02-20', days: 18 },
        weeklyNumbers: { week: '2027-03-01', lastRecorded: '2027-02-22', missed: 1 },
      }),
    ).toEqual(['trend-revenue', 'sales-gap', 'weekly-numbers']);
  });
});

describe('まとめの 1 文', () => {
  const urgent: Partial<NextActionInputs> = { claimRows: [{ status: 'open', level: 'harassment' }] };
  const later: Partial<NextActionInputs> = { salesGap: { lastDate: '2027-02-20', days: 18 } };

  it('急ぎだけ: 急ぎの件数だけを言う (最初の 1 件の名前は一覧の先頭が言うので繰り返さない)', () => {
    const r = run(urgent);
    expect(r.counts).toEqual({ now: 1, soon: 0 });
    expect(nextActionsSummary(r)).toBe('急ぎの用事が 1 件あります。');
  });

  it('早めにだけ: 急ぎは無いと言う', () => {
    const r = run(later);
    expect(r.counts).toEqual({ now: 0, soon: 1 });
    expect(nextActionsSummary(r)).toBe('急ぎの用事は無く、早めに片付けたい用事が 1 件あります。');
  });

  it('両方: 急ぎ → 早めに の順に 1 文で数える', () => {
    const r = run({ ...urgent, ...later, weeklyNumbers: { week: '2027-03-01', lastRecorded: '2027-02-22', missed: 1 } });
    expect(r.counts).toEqual({ now: 1, soon: 2 });
    expect(nextActionsSummary(r)).toBe('急ぎの用事が 1 件、早めに片付けたい用事が 2 件あります。');
    // 1 文 —— 句点は末尾の 1 つだけ。
    expect(nextActionsSummary(r)!.split('。')).toEqual(['急ぎの用事が 1 件、早めに片付けたい用事が 2 件あります', '']);
  });
});

describe('順位と上限', () => {
  const behind = goalAt('2027-03-10', [row('2027-01', 2_000_000, 1_000_000)]);
  const everything: Partial<NextActionInputs> = {
    claimRows: [{ status: 'open', level: 'harassment' }, { status: 'open', level: 'normal' }],
    securityChecks: [check('backup-configured', 'medium', '控え'), check('encryption', 'critical', '暗号化')],
    goal: behind,
    trend: trendOf({ streak: 2, hasSeries: true, latest: 1, peak: 2, dropFromPeakPct: 50 }),
  };

  it('7 つ当たれば上から 5 件を出し、残り 2 件を数える', () => {
    const r = run(everything);
    expect(r.actions.map((a) => a.id)).toEqual(['claims-harassment', 'security-critical', 'goal-missing', 'goal-behind', 'claims-open']);
    expect(r.actions).toHaveLength(MAX_NEXT_ACTIONS);
    expect(r.hidden).toBe(2);
    // 件数は、上限で切った分も数える (急ぎ 3 件 + 早めに 4 件 = 当たった 7 件)。
    expect(r.counts).toEqual({ now: 3, soon: 4 });
    expect(nextActionsSummary(r)).toBe('急ぎの用事が 3 件、早めに片付けたい用事が 4 件あります。');
    expect(nextActionsHiddenNote(r)).toBe('ほかに 2 件あります (上の用事が片付くと、ここに出ます)。');
  });

  it('6 つなら 1 件を数え、5 つちょうどなら 0 件', () => {
    const six = run({ ...everything, claimRows: [{ status: 'open', level: 'normal' }] });
    expect(six.actions.map((a) => a.id)).toEqual(['security-critical', 'goal-missing', 'goal-behind', 'claims-open', 'backup']);
    expect(six.hidden).toBe(1);
    const five = run({ ...everything, claimRows: [] });
    expect(five.actions.map((a) => a.id)).toEqual(['security-critical', 'goal-missing', 'goal-behind', 'backup', 'trend-revenue']);
    expect(five.hidden).toBe(0);
    expect(nextActionsHiddenNote(five)).toBeNull();
  });

  it('月の締めは、控えの後・売上の下落の前に並ぶ', () => {
    expect(
      ids({
        securityChecks: [check('backup-fresh', 'medium', '控え')],
        monthClose: closeOf({ sales: true }),
        trend: trendOf({ streak: 2, hasSeries: true, latest: 1, peak: 2, dropFromPeakPct: 50 }),
      }),
    ).toEqual(['backup', 'month-close', 'trend-revenue']);
  });

  it('やりかけ (士業への相談 → 改善サイクル) は、月の締めの後・売上の下落の前に並ぶ', () => {
    expect(
      ids({
        monthClose: closeOf({ sales: true }),
        consultations: { count: 1, target: 'lawyer', oldest: null },
        improvement: { kind: 'await', period: '2027-02' },
        trend: trendOf({ streak: 2, hasSeries: true, latest: 1, peak: 2, dropFromPeakPct: 50 }),
      }),
    ).toEqual(['month-close', 'consultations-open', 'improvement-await', 'trend-revenue']);
  });

  it('「急ぎ」は必ず「早めに」より上に並ぶ', () => {
    const levels = run(everything).actions.map((a) => a.level);
    expect(levels).toEqual(['now', 'now', 'now', 'soon', 'soon']);
  });

  it('この検査は規則を全部通している (規則を足したら、ここに場面を足す)', () => {
    const seen = new Set([
      ...ids(everything),
      ...ids({ ...everything, claimRows: [] }),
      ...ids({
        goal: goalAt('2026-12-09', []),
        monthClose: closeOf({ kpi: true }),
        consultations: { count: 1, target: 'lawyer', oldest: null },
        improvement: { kind: 'await', period: '2027-02' },
      }),
      ...ids({ goal: goalAt('2026-12-09', [], { marginRatio: null, unitPrice: null, monthlyGross: 1 }) }),
      ...ids({ goal: goalAt('2026-12-09', [], { marginRatio: 0.5, unitPrice: 150, monthlyGross: null }), hydroponics: { unitPriceYen: 150, shippedPlantsPerMonth: 0 } }),
      ...ids({ deadline: alertOf({ level: 'now', daysLeft: 1 }) }),
      ...ids({ deadline: alertOf({}) }),
      ...ids({ weeklyNumbers: { week: '2027-03-01', lastRecorded: '2027-02-22', missed: 1 } }),
      ...ids({ assignments: assignmentLoad([assign('a@example.com', 45), assign('b@example.com', 40)], ROSTER, 40) }),
      ...ids({ salesGap: { lastDate: '2027-02-20', days: 18 } }),
      ...ids({ foodPermit: { level: 'now', name: '飲食店営業許可', daysLeft: -3, others: 0 } }),
      ...ids({ foodPermit: { level: 'soon', name: '飲食店営業許可', daysLeft: 20, others: 1 } }),
      ...ids({ dailyCheck: { items: 3, lastDate: '2026-12-16', days: 1 } }),
      ...ids({ projectDue: { over: 1, today: 0, task: 'a', project: 'b' } }),
      ...ids({ projectIssues: { over: 1, today: 0, issue: 'a', project: 'b' } }),
      ...ids({ projectBudget: { projects: 1, project: 'b', over: 1 } }),
      ...ids({ fundCycle: { t: 2, label: '2027年5月', next: 'a' } }),
    ]);
    expect([...seen].sort()).toEqual([
      'assignments-over',
      'backup',
      'claims-harassment',
      'claims-open',
      'consultations-open',
      'daily-check',
      'deadline-now',
      'deadline-soon',
      'food-permit-now',
      'food-permit-soon',
      'fund-cycle-stalled',
      'goal-before',
      'goal-behind',
      'goal-capacity-short',
      'goal-missing',
      'goal-plan-short',
      'improvement-await',
      'month-close',
      'projects-due',
      'projects-issues-due',
      'projects-over-budget',
      'sales-gap',
      'security-critical',
      'trend-revenue',
      'weekly-numbers',
    ]);
    // 改善サイクルと業務の割当の規則が 1 度に出す名前は片方だけ (もう片方は上の describe が通す)。
    expect(seen.size).toBe(NEXT_ACTION_RULE_COUNT);
  });
});

describe('プロジェクト —— 困りごとの対応の期限と、予算の超過', () => {
  it('困りごと: 「急ぎ」で出し、件数・いちばん早い物・直し方を言う', () => {
    expect(run({ projectIssues: { over: 2, today: 1, issue: '会場が取れない', project: '春の催し' } }).actions).toEqual([
      {
        id: 'projects-issues-due',
        level: 'now',
        title: 'プロジェクトに、対応の期限を過ぎた困りごと 2 件・今日が対応の期限の困りごと 1 件があります',
        why: 'いちばん早い物は「会場が取れない」（春の催し）です。解決していれば状態を「解決」に、まだなら「いつまでに」を直します。',
        target: 'projects',
      },
    ]);
  });

  it('困りごと: 0 件の側は言わない・読めない名前と長すぎる名前も出せる', () => {
    const a = (over: number, today: number) => run({ projectIssues: { over, today, issue: 'あ'.repeat(61), project: '' } }).actions[0];
    expect(a(1, 0)?.title).toBe('プロジェクトに、対応の期限を過ぎた困りごと 1 件があります');
    expect(a(0, 1)?.title).toBe('プロジェクトに、今日が対応の期限の困りごと 1 件があります');
    expect(a(0, 1)?.why).toContain(`「${'あ'.repeat(60)}…」（(名前が読めません)）です。`);
  });

  it('予算: 「早めに」で出し、件数・いちばん大きく超えた物と額を言う', () => {
    expect(run({ projectBudget: { projects: 1, project: '春の催し', over: 1_234_567.4 } }).actions).toEqual([
      {
        id: 'projects-over-budget',
        level: 'soon',
        title: '使ったお金が予算を超えたプロジェクトが 1 件あります',
        why: 'いちばん大きく超えているのは「春の催し」で、1,234,567 円の超過です。残りの使い道を見直すか、予算を直します。',
        target: 'projects',
      },
    ]);
    const many = run({ projectBudget: { projects: 3, project: '', over: 500 } }).actions[0];
    expect(many?.title).toBe('使ったお金が予算を超えたプロジェクトが 3 件あります');
    expect(many?.why).toBe('いちばん大きく超えているのは「(名前が読めません)」で、500 円の超過です。ほかに 2 件あります。残りの使い道を見直すか、予算を直します。');
  });

  it('順位: 困りごとはタスクの期限のすぐ後 (急ぎ)。予算は苦情の後・バックアップの前 (早めに)。無ければ出さない', () => {
    expect(ids({ projectIssues: null, projectBudget: null })).toEqual([]);
    expect(
      ids({
        dailyCheck: { items: 3, lastDate: '2026-12-16', days: 1 },
        projectBudget: { projects: 1, project: 'b', over: 1 },
        projectIssues: { over: 1, today: 0, issue: 'a', project: 'b' },
        projectDue: { over: 1, today: 0, task: 'a', project: 'b' },
      }),
    ).toEqual(['projects-due', 'projects-issues-due', 'projects-over-budget', 'daily-check']);
  });
});

describe('資金計画の輪の止まり', () => {
  it('「早めに」で出し、止まっている月・次に入れる物・やめ方を言う。押すと資金計画へ移る', () => {
    expect(run({ fundCycle: { t: 2, label: '2027年5月', next: '計画との差の理由を書く' } }).actions).toEqual([
      {
        id: 'fund-cycle-stalled',
        level: 'soon',
        title: '資金計画の 2027年5月 の輪が止まっています',
        why: '次は「計画との差の理由を書く」です。回し終えると、次の月の輪へ進みます。輪を回さないなら、資金計画の「1 か月目 (開業の月)」を空にすると、ここに出ません。',
        target: 'fund-plan',
      },
    ]);
  });

  it('順位: 月の締めのすぐ後。止まっていなければ出さない', () => {
    expect(ids({ fundCycle: null })).toEqual([]);
    expect(
      ids({
        dailyCheck: { items: 3, lastDate: '2026-12-16', days: 1 },
        fundCycle: { t: 2, label: '2か月目', next: 'a' },
        projectBudget: { projects: 1, project: 'b', over: 1 },
      }),
    ).toEqual(['projects-over-budget', 'fund-cycle-stalled', 'daily-check']);
  });
});

describe('定型・定量・判断の仕分け', () => {
  const falling = (streak: number, dropFromPeakPct: number | null): DeclineStreak => ({ streak, hasSeries: true, latest: 80, peak: 100, dropFromPeakPct });

  /** 規則が出しうる id の全部 × 種類 × (定量なら) 見る数字。規則を足したら、ここにも足す。 */
  const KINDS: Readonly<Record<string, readonly ['measure' | 'judge' | 'routine', string | null]>> = {
    'claims-harassment': ['judge', null],
    'security-critical': ['routine', null],
    'projects-due': ['routine', null],
    'projects-issues-due': ['routine', null],
    'projects-over-budget': ['measure', '予算と使ったお金の差'],
    'fund-cycle-stalled': ['routine', null],
    'deadline-now': ['routine', null],
    'deadline-soon': ['routine', null],
    'food-permit-now': ['routine', null],
    'food-permit-soon': ['routine', null],
    'daily-check': ['routine', null],
    'goal-missing': ['routine', null],
    'goal-behind': ['measure', '粗利のペース'],
    'goal-plan-short': ['measure', '見込みの月の粗利'],
    'goal-capacity-short': ['measure', '試算の出荷株数'],
    'claims-open': ['judge', null],
    backup: ['routine', null],
    'month-close': ['routine', null],
    'consultations-open': ['routine', null],
    'improvement-stopped': ['measure', 'KPI 実績の利益率'],
    'improvement-await': ['routine', null],
    'assignments-over': ['measure', '週あたりの割当時間'],
    'assignments-skew': ['measure', '週あたりの割当時間'],
    'trend-revenue': ['measure', '売上の推移'],
    'sales-gap': ['routine', null],
    'weekly-numbers': ['routine', null],
    'goal-before': ['routine', null],
  };

  it('id ごとの種類と見る数字は一覧のとおり', () => {
    for (const [id, [kind, measure]] of Object.entries(KINDS)) {
      expect([id, nextActionKind(id), nextActionMeasure(id)]).toEqual([id, kind, measure]);
    }
    const count = (k: string): number => Object.values(KINDS).filter(([kind]) => kind === k).length;
    expect([count('measure'), count('judge'), count('routine')]).toEqual([8, 2, 17]);
  });

  it('★ 定量は必ず見る数字を名乗り、定量でなければ名乗らない (両方向)', () => {
    for (const id of Object.keys(KINDS)) {
      expect([id, nextActionMeasure(id) !== null]).toEqual([id, nextActionKind(id) === 'measure']);
    }
  });

  it('★ 製品のコードが名乗る id は、どれも一覧に在る (規則を足して一覧を忘れたら落ちる)', () => {
    const src = readOriginalSource(path.join(__dirname, '../nextActions.ts'));
    const literal = [...src.matchAll(/\bid: '([a-z-]+)'/g)].map((m) => m[1]);
    const found = new Set([...literal, 'deadline-now', 'deadline-soon', 'food-permit-now', 'food-permit-soon']);
    // 針が生きていること: 素の字面の id は 19 個 (deadline と食品の許可はテンプレートで組む)。
    expect(literal).toHaveLength(23);
    expect(src).toContain('id: `deadline-${level}`');
    expect(src).toContain('id: `food-permit-${level}`');
    expect([...found].sort()).toEqual(Object.keys(KINDS).sort());
  });

  it('知らない id は定型に倒す (見る数字は名乗らない)', () => {
    for (const id of ['', 'unknown', 'claims', 'claims-openx']) {
      expect([id, nextActionKind(id), nextActionMeasure(id)]).toEqual([id, 'routine', null]);
    }
  });

  it('札の字: 定量は見る数字を添える', () => {
    expect(NEXT_ACTION_KIND_LABEL).toEqual({ measure: '定量', judge: '判断', routine: '定型' });
    expect(nextActionKindBadge('trend-revenue')).toBe('定量 · 売上の推移');
    expect(nextActionKindBadge('goal-behind')).toBe('定量 · 粗利のペース');
    expect(nextActionKindBadge('assignments-over')).toBe('定量 · 週あたりの割当時間');
    expect(nextActionKindBadge('improvement-stopped')).toBe('定量 · KPI 実績の利益率');
    expect(nextActionKindBadge('claims-harassment')).toBe('判断');
    expect(nextActionKindBadge('claims-open')).toBe('判断');
    expect(nextActionKindBadge('backup')).toBe('定型');
  });

  it('1 文: 画面に出ている分の内訳を、定型 → 定量 → 判断 の順に言う', () => {
    const mixed = run({
      claimRows: [{ status: 'open', level: 'normal' }],
      trend: trendOf(falling(3, 20)),
      declineWarnStreak: 3,
      salesGap: { lastDate: '2027-02-20', days: 18 },
      weeklyNumbers: { week: '2027-03-01', lastRecorded: '2027-02-22', missed: 1 },
    });
    expect(mixed.actions.map((a) => [a.id, nextActionKind(a.id)])).toEqual([
      ['claims-open', 'judge'],
      ['trend-revenue', 'measure'],
      ['sales-gap', 'routine'],
      ['weekly-numbers', 'routine'],
    ]);
    expect(nextActionsKindNote(mixed)).toBe(
      'この一覧の内訳: 定型 2 件・定量 1 件・判断 1 件。定型は手順どおりに続けて片付けます。定量は数字を見てから決めます。判断は相手や責任者と話してから決めます。',
    );
  });

  it('1 文: 0 件の種類は名乗らず、進め方も在る種類の分だけ・1 件も無ければ null', () => {
    expect(nextActionsKindNote(run({ salesGap: { lastDate: '2027-02-20', days: 18 } }))).toBe(
      'この一覧の内訳: 定型 1 件。定型は手順どおりに続けて片付けます。',
    );
    expect(nextActionsKindNote(run({ trend: trendOf(falling(3, 20)), declineWarnStreak: 3 }))).toBe(
      'この一覧の内訳: 定量 1 件。定量は数字を見てから決めます。',
    );
    expect(nextActionsKindNote(run({ claimRows: [{ status: 'open', level: 'harassment' }] }))).toBe(
      'この一覧の内訳: 判断 1 件。判断は相手や責任者と話してから決めます。',
    );
    expect(nextActionsKindNote(run({}))).toBeNull();
  });
});

describe('★ 読み直しても同じ答え (直下の値をすべて主張する)', () => {
  it('札・上限・文は記録した値のまま', async () => {
    const m = await rereadModule<typeof import('../nextActions')>(import.meta.url, '../nextActions');
    const values = Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v !== 'function'));
    expect(values).toEqual({
      NEXT_ACTION_LEVEL_LABEL: { now: '急ぎ', soon: '早めに' },
      NEXT_ACTION_KIND_LABEL: { measure: '定量', judge: '判断', routine: '定型' },
      MAX_NEXT_ACTIONS: 5,
      NEXT_ACTIONS_EMPTY_NOTE: '今すぐやることは見つかりませんでした。',
      NEXT_ACTIONS_SCOPE_NOTE:
        'この一覧は、端末の中の記録 (苦情の記録・セキュリティ診断・粗利の目標と見込み・水耕栽培の試算・月の締め・士業への相談・KPI 実績と改善サイクル・期限のカレンダー・見張りアシスタントの週ごとの数字・業務の割当・売上の記録・食品の営業許可と届出の期限・毎日の点検の記録・プロジェクトのタスクの期限) だけを見て並べています。ここに出ない用事までは分かりません。',
      NEXT_ACTION_RULE_COUNT: 25,
    });
    expect(Object.isFrozen(m.NEXT_ACTION_LEVEL_LABEL)).toBe(true);
    expect(Object.isFrozen(m.NEXT_ACTION_KIND_LABEL)).toBe(true);
    // 読み直した規則の並びも、元と同じ順位を出す。
    expect(
      m.nextActions({
        ...QUIET,
        claimRows: [{ status: 'open', level: 'harassment' }, { status: 'open', level: 'normal' }],
        goal: goalAt('2026-12-09', []),
      }).actions.map((a) => a.id),
    ).toEqual(['claims-harassment', 'claims-open', 'goal-before']);
  });
});
