/**
 * 資金繰り表・事業計画書への取り込み — 会計連携の 12 か月と KPI 実績が、書式の入力欄のキーへ
 * 正しく写ること (キーは `planKey` と書式の欄名に一致する)。出所の無い欄は触らない。
 */
import { describe, expect, it } from 'vitest';
import { buildBusinessPlanImport, buildCashPlanImport, buildGeneralLedgerImport, LEDGER_ROWS } from '../docImports';
import { PLAN_MONTHS, buildCashPlan, planKey } from '../cashPlan';
import { STUDIO_TEMPLATES } from '../docStudioData';
import { EMPTY_PROFILE, type SubmissionProfile } from '../bankSubmission';
import type { KpiActual } from '../kpiActuals';
import type { BalanceSheet } from '../balanceSheet';

const PROFILE: SubmissionProfile = { companyName: '株式会社テスト', representative: '山田 太郎', address: '', fiscalYearEnd: '2026-03' };
const BS: BalanceSheet = {
  asOf: '2026-03-31', currentAssets: 8_000_000, cash: 3_000_000, inventory: 1_000_000, accountsReceivable: 2_000_000,
  fixedAssets: 4_000_000, currentLiabilities: 5_000_000, accountsPayable: 1_500_000, fixedLiabilities: 3_000_000, netIncome: 600_000,
};
const month = (m: string, income: number, expense: number) => ({ month: m, income, expense, net: income - expense });
const ACC = [
  month('2025-06', 1_000_000, 700_000),
  month('2025-04', 1_200_000, 900_000),
  month('2025-05', 1_100_000, 800_000),
];
const fieldKeys = (id: string) => STUDIO_TEMPLATES.find((d) => d.id === id)!.fields.map((f) => f.k);

describe('buildCashPlanImport — 資金繰り表', () => {
  it('会計連携の月を古い順に 1 か月目から並べ、収入は売上入金・支出はその他経費へ', () => {
    const r = buildCashPlanImport({ accounting: ACC, balanceSheet: BS, profile: PROFILE, existing: {} });
    expect(r.rows.find((x) => x.k === 'company')).toEqual({ k: 'company', label: '会社名・屋号', value: '株式会社テスト', source: '提出者情報' });
    expect(r.rows.find((x) => x.k === 'periodFrom')).toEqual({ k: 'periodFrom', label: '対象期間（自）', value: '2025年4月', source: '会計連携 (2025年4月〜2025年6月)' });
    expect(r.values[planKey(1, 'sales')]).toBe('1200000');
    expect(r.values[planKey(1, 'expense')]).toBe('900000');
    expect(r.values[planKey(2, 'sales')]).toBe('1100000');
    expect(r.values[planKey(3, 'sales')]).toBe('1000000');
    expect(r.values[planKey(3, 'expense')]).toBe('700000');
    expect(r.values[planKey(4, 'sales')]).toBeUndefined();
    expect(r.rows.find((x) => x.k === planKey(2, 'expense'))).toEqual({ k: 'm2expense', label: 'その他経費 2月目', value: '800000', source: '2025年5月 の支出' });
    expect(r.rows.find((x) => x.k === planKey(1, 'sales'))).toEqual({ k: 'm1sales', label: '売上入金 1月目', value: '1200000', source: '2025年4月 の収入' });
    expect(r.rows.find((x) => x.k === 'openingBalance')).toEqual({ k: 'openingBalance', label: '期首の現預金残高（円）', value: '3000000', source: '貸借対照表 (2026-03-31 時点) の現預金' });
    expect(r.notes).toEqual([
      '会計連携の月次は収入・支出の合計しか無いので、収入は売上入金、支出はその他経費に置いた。仕入・外注費・人件費・借入の行へ分け直すこと。',
      '会計連携は 3 か月分。4 か月目以降は空欄のままなので、見込みを入れること。',
      '期首の現預金残高は貸借対照表の現預金。基準日が対象期間の期首と合っているか確かめること。',
    ]);
    expect(r.skipped).toEqual([]);
    // 書式の欄と表のキーに実在するキーだけを書く
    const known = new Set([...fieldKeys('shikin-guri'), ...Array.from({ length: PLAN_MONTHS }, (_, i) => [planKey(i + 1, 'sales'), planKey(i + 1, 'expense')]).flat()]);
    for (const row of r.rows) expect(known.has(row.k), row.k).toBe(true);
    // 取り込んだ値で資金繰り表を組むと、1 か月目の経常収支は 300,000
    const plan = buildCashPlan(r.values, Number(r.values.openingBalance));
    expect(plan.months[0]!.operatingNet).toBe(300_000);
    expect(plan.months[0]!.closing).toBe(3_300_000);
  });
  it('13 か月以上あれば直近 12 か月だけ。12 か月揃えば「残りは空欄」の注記は出ない', () => {
    const many = Array.from({ length: 14 }, (_, i) => month(`2025-${String(i + 1).padStart(2, '0')}`.replace('2025-13', '2026-01').replace('2025-14', '2026-02'), 100 * (i + 1), 10));
    const r = buildCashPlanImport({ accounting: many, balanceSheet: null, profile: EMPTY_PROFILE, existing: {} });
    expect(r.rows.find((x) => x.k === 'periodFrom')?.value).toBe('2025年3月');
    expect(r.values[planKey(1, 'sales')]).toBe('300');
    expect(r.values[planKey(12, 'sales')]).toBe('1400');
    expect(r.values[planKey(13, 'sales')]).toBeUndefined();
    expect(r.notes.some((n) => n.includes('か月分'))).toBe(false);
    expect(r.skipped).toEqual(['会社名・屋号: 提出者情報の商号が未設定', '期首の現預金残高: 貸借対照表の現預金が未入力']);
  });
  it('会計連携が無ければ入出金は取り込まず、既存の値は残る。読めない月は無視', () => {
    const r = buildCashPlanImport({ accounting: [month('bad', 1, 1)], balanceSheet: BS, profile: PROFILE, existing: { m1borrow: '500000' } });
    expect(r.rows.map((x) => x.k)).toEqual(['company', 'openingBalance']);
    expect(r.skipped).toEqual(['月ごとの入出金: 会計連携 (freee) の月次キャッシュフローが無い']);
    expect(r.values.m1borrow).toBe('500000');
  });
  it('現預金の欄が無い貸借対照表なら期首残高は取り込まない', () => {
    const { cash: _omit, ...noCash } = BS;
    const r = buildCashPlanImport({ accounting: ACC, balanceSheet: noCash as BalanceSheet, profile: PROFILE, existing: {} });
    expect(r.rows.find((x) => x.k === 'openingBalance')).toBeUndefined();
    expect(r.skipped).toEqual(['期首の現預金残高: 貸借対照表の現預金が未入力']);
    expect(r.notes.some((n) => n.includes('期首の現預金残高'))).toBe(false);
  });
});

describe('buildBusinessPlanImport — 事業計画書', () => {
  const kpi = (period: string, revenue: number): KpiActual => ({ period, unit: '全社', revenue, cogs: revenue * 0.4, advertising: 10_000, sga: 100_000, depreciation: 5_000 });
  it('作成日が日まで無い綴り (YYYY-MM) や暦に無い日はそのまま (分解は isoDate の判定を読む —— パス 115)', () => {
    for (const today of ['2026-09', '2026-02-30', 'x']) {
      const r = buildBusinessPlanImport({ kpiActuals: [kpi('2026-03', 1_000)], profile: PROFILE, today, existing: {} });
      expect(r.values.date, today).toBe(today);
    }
  });
  it('会社名・代表者・作成日と、決算期に入る実績を 1 年目に置く (この見本は端の 2 か月)', () => {
    const r = buildBusinessPlanImport({ kpiActuals: [kpi('2025-03', 9_999_999), kpi('2025-04', 1_000_000), kpi('2026-03', 2_000_000), kpi('2026-04', 5_555_555)], profile: PROFILE, today: '2026-09-04', existing: { y2sales: '30000000' } });
    expect(r.rows.map((x) => x.k)).toEqual(['company', 'rep', 'date', 'y1sales', 'y1profit']);
    expect(r.rows.slice(0, 3)).toEqual([
      { k: 'company', label: '会社名・屋号', value: '株式会社テスト', source: '提出者情報' },
      { k: 'rep', label: '代表者名', value: '山田 太郎', source: '提出者情報' },
      { k: 'date', label: '作成日', value: '2026年9月4日', source: '今日' },
    ]);
    expect(r.rows[4]).toEqual({ k: 'y1profit', label: '1年目 経常利益（円）', value: '1570000', source: 'KPI 実績 (2025年4月〜2026年3月)' });
    expect(r.values.company).toBe('株式会社テスト');
    expect(r.values.rep).toBe('山田 太郎');
    expect(r.values.date).toBe('2026年9月4日');
    expect(r.values.y1sales).toBe('3000000');
    // 3,000,000 − 1,200,000 − 20,000 − 200,000 − 10,000
    expect(r.values.y1profit).toBe('1570000');
    expect(r.rows.find((x) => x.k === 'y1sales')?.source).toBe('KPI 実績 (2025年4月〜2026年3月)');
    expect(r.values.y2sales).toBe('30000000');
    // ★ この見本は事業年度の**端の 2 か月** (2025-04 と 2026-03) しか入っていない。
    // 最初と最後の月だけ見ると「2025年4月〜2026年3月」でちょうど 1 年に読めるので、
    // 月数を数えた注記が出る (`periodScopeNote` が書き留めた罠と同じ形)。
    expect(r.notes).toEqual([
      '合算したのは 2 か月分 (2025年4月〜2026年3月) で、12 か月の 1 年分ではない。1 年目の欄には通年の見込みを入れること。',
      '1 年目の売上高・経常利益は KPI 実績の実績値 (営業外損益は含まない)。計画の出発点として置いたので、計画値へ直すこと。2・3 年目は数字を作らない。',
    ]);
    expect(r.skipped).toEqual([]);
    for (const row of r.rows) expect(fieldKeys('jigyo-keikaku')).toContain(row.k);
  });

  /**
   * **「1年目 売上高」の欄に通年でない合計を置いていながら、月数に一言も触れていなかった。**
   * 同じファイルの資金繰り表の取り込みは「会計連携は N か月分」と数え、金融機関へ渡す
   * 書面 (`bankSubmission.ts` の `periodScopeNote`) も数える —— ここだけ数えていなかった。
   */
  it('★ 事業年度の 12 か月がそろっていれば、月数の注記は出ない', () => {
    const months = ['2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09',
      '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03'];
    const r = buildBusinessPlanImport({
      kpiActuals: months.map((m) => kpi(m, 1_000_000)), profile: PROFILE, today: '2026-09-04', existing: {},
    });
    expect(r.values.y1sales).toBe('12000000');
    expect(r.notes.some((n) => n.includes('1 年分ではない'))).toBe(false);
    expect(r.notes).toHaveLength(1);
  });

  it('★ 事業年度のうち 3 か月しか無ければ、月数と「1 年分ではない」を述べる', () => {
    const r = buildBusinessPlanImport({
      kpiActuals: ['2025-04', '2025-05', '2025-06'].map((m) => kpi(m, 4_000_000)),
      profile: PROFILE, today: '2026-09-04', existing: {},
    });
    // 通年なら 4,800 万円になる会社が、注記なしなら 1,200 万円の「1 年目」を出していた。
    expect(r.values.y1sales).toBe('12000000');
    const note = r.notes.find((n) => n.includes('1 年分ではない'));
    expect(note).toContain('3 か月分');
    expect(note).toContain('2025年4月〜2025年6月');
    expect(note).toContain('12 か月');
  });

  it('★ 期ごとに事業が複数あっても、月数は期の異なり数で数える (行数ではない)', () => {
    // 3 か月 × 2 事業 = 6 行。行数で数えると「6 か月分」と誤って述べる。
    const rows = ['2025-04', '2025-05', '2025-06'].flatMap((m) => [
      { ...kpi(m, 1_000_000), unit: 'A' },
      { ...kpi(m, 1_000_000), unit: 'B' },
    ]);
    const r = buildBusinessPlanImport({ kpiActuals: rows, profile: PROFILE, today: '2026-09-04', existing: {} });
    expect(r.notes.find((n) => n.includes('1 年分ではない'))).toContain('3 か月分');
    // 金額のほうは全行の合算 (事業をまたいで足す) —— 数え方を取り違えていない対照。
    expect(r.values.y1sales).toBe('6000000');
  });

  it('★ 決算期の外へ落ちたときも月数を述べる (2 つの注記が並ぶ)', () => {
    const r = buildBusinessPlanImport({
      kpiActuals: ['2024-01', '2024-02'].map((m) => kpi(m, 1_000_000)),
      profile: PROFILE, today: '2026-09-04', existing: {},
    });
    expect(r.notes[0]).toContain('決算期の 12 か月に KPI 実績が無い');
    expect(r.notes[1]).toContain('2 か月分');
    expect(r.notes[1]).toContain('1 年分ではない');
  });
  it('決算期に実績が無ければ全期間を合算して注記。決算期が無くても同じ', () => {
    const r = buildBusinessPlanImport({ kpiActuals: [kpi('2024-01', 100), kpi('2024-02', 200)], profile: PROFILE, today: '2026-09-04', existing: {} });
    expect(r.values.y1sales).toBe('300');
    expect(r.notes[0]).toBe('決算期の 12 か月に KPI 実績が無い (または決算期が未設定) ため、入力済みの全期間 (2024年1月〜2024年2月) を合算した。');
    const noFy = buildBusinessPlanImport({ kpiActuals: [kpi('2024-02', 200), kpi('2024-01', 100)], profile: { ...PROFILE, fiscalYearEnd: '' }, today: '2026-09-04', existing: {} });
    expect(noFy.values.y1sales).toBe('300');
    expect(noFy.rows.find((x) => x.k === 'y1sales')?.source).toBe('KPI 実績 (2024年1月〜2024年2月)');
  });
  it('KPI が無ければ 1 年目は取り込まない。提出者情報が空なら会社名・代表者も取り込まない。読めない日付はそのまま', () => {
    const r = buildBusinessPlanImport({ kpiActuals: [kpi('bad', 1)], profile: EMPTY_PROFILE, today: 'x', existing: {} });
    expect(r.rows).toEqual([{ k: 'date', label: '作成日', value: 'x', source: '今日' }]);
    expect(buildBusinessPlanImport({ kpiActuals: [], profile: EMPTY_PROFILE, today: 'x2026-09-04', existing: {} }).values.date).toBe('x2026-09-04');
    expect(buildBusinessPlanImport({ kpiActuals: [], profile: EMPTY_PROFILE, today: '2026-09-04x', existing: {} }).values.date).toBe('2026-09-04x');
    expect(r.skipped).toEqual(['会社名・屋号: 提出者情報の商号が未設定', '代表者名: 提出者情報の代表者が未設定', '1 年目の売上高・経常利益: KPI 実績が未入力']);
    expect(r.notes).toEqual([]);
  });
});

/**
 * 仕訳帳 → 総勘定元帳 (2026-12-15)。勘定科目が同じ行を、借方なら借方へ・貸方なら貸方へ写し、相手科目は反対側の科目。
 */
describe('総勘定元帳 —— 仕訳帳から書き写す', () => {
  const JOURNAL: Record<string, string> = {
    company: '山田商店', periodLine: '2026年4月分',
    d1: '4月10日', dr1: '普通預金', dra1: '330,000', cr1: '売掛金', cra1: '330,000', m1: '取引先 入金',
    d2: '4月12日', dr2: '消耗品費', dra2: '1200', cr2: '現金', cra2: '1200', m2: '文具',
    d3: '4月20日', dr3: '支払手数料', dra3: '440', cr3: '普通預金', cra3: '440', m3: '振込手数料',
  };
  const values = (r: ReturnType<typeof buildGeneralLedgerImport>) => r.values;

  it('★ 借方に在る行は借方へ、貸方に在る行は貸方へ。相手科目は反対側の科目・反対側の金額は空', () => {
    const r = buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: '普通預金' } });
    const v = values(r);
    expect([v.d1, v.a1, v.m1, v.dr1, v.cr1]).toEqual(['4月10日', '売掛金', '取引先 入金', '330000', '']);
    expect([v.d2, v.a2, v.m2, v.dr2, v.cr2]).toEqual(['4月20日', '支払手数料', '振込手数料', '', '440']);
    expect(v.d3).toBeUndefined();
    expect(r.rows.map((x) => x.source)).toContain('仕訳帳の 3 行目');
    expect(r.rows.find((x) => x.k === 'dr1')!.label).toBe('借方 1（円）');
    expect(r.skipped).toEqual([]);
    expect(r.notes).toEqual(['前月繰越と残高が残る側は仕訳帳に無いので、今の値のまま残します。']);
  });

  it('★ 事業者名と対象の月は元帳が空のときだけ写す', () => {
    const empty = buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: '現金' } });
    expect(empty.rows.filter((x) => x.k === 'company' || x.k === 'periodLine').map((x) => [x.k, x.value, x.label, x.source])).toEqual([
      ['company', '山田商店', '事業者名', '仕訳帳の事業者名'],
      ['periodLine', '2026年4月分', '対象の月', '仕訳帳の対象の月'],
    ]);
    const filled = buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: '現金', company: '別の名前', periodLine: '5月' } });
    expect(filled.rows.some((x) => x.k === 'company' || x.k === 'periodLine')).toBe(false);
    expect(filled.values.company).toBe('別の名前');
    // 仕訳帳の側も空なら写さない。
    expect(buildGeneralLedgerImport({ journal: { dr1: '現金', dra1: '1' }, existing: { account: '現金' } }).rows.some((x) => x.k === 'company')).toBe(false);
  });

  it('★ 勘定科目が未入力なら何も写さず、先に書くよう言う', () => {
    const r = buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: '  ' } });
    expect(r.rows).toEqual([]);
    expect(r.skipped).toEqual(['勘定科目が未入力です —— 先に総勘定元帳の「勘定科目」を書くと、仕訳帳からその科目の行を写せます。']);
    expect(r.notes).toEqual([]);
  });

  it('★ 科目名は書いたとおりに比べる (前後の空白だけ落とす)。無ければ理由を言う', () => {
    expect(buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: ' 普通預金 ' } }).rows.length).toBeGreaterThan(0);
    const r = buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: '預金' } });
    expect(r.rows).toEqual([]);
    expect(r.skipped).toEqual(['仕訳帳に勘定科目「預金」の行がありません (科目名は書いたとおりに比べます)。']);
    expect(r.notes).toEqual([]);
  });

  it('★ 借方と貸方が同じ科目の行・金額が空か読めない行は写さず、理由を挙げる', () => {
    const j = { d1: 'a', dr1: '現金', cr1: '現金', dra1: '5', cra1: '5', dr2: '現金', dra2: '', cr2: '売上', cr3: '現金', cra3: 'abc', dr3: '仕入', dr4: '現金', dra4: '700', cr4: '売上' };
    const r = buildGeneralLedgerImport({ journal: j, existing: { account: '現金' } });
    expect(r.skipped).toEqual([
      '仕訳帳の 1 行目は借方と貸方が同じ科目「現金」なので写しません。',
      '仕訳帳の 2 行目は借方の金額が空か読めないので写しません。',
      '仕訳帳の 3 行目は貸方の金額が空か読めないので写しません。',
    ]);
    // 写すのは 4 行目だけで、元帳の 1 行目に置く。
    expect([r.values.a1, r.values.dr1, r.values.cr1]).toEqual(['売上', '700', '']);
    expect(r.rows.every((x) => x.source === '仕訳帳の 4 行目')).toBe(true);
  });

  it('★ 写した行の後ろに前の記入が残っていれば注記で知らせ、触らない', () => {
    const r = buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: '現金', company: 'x', periodLine: 'y', m3: '古い', cr5: '9' } });
    expect(r.notes[0]).toBe('総勘定元帳の 3・5 行目には前の記入が残っています (写した行の後ろなので触っていません)。要らなければ消してください。');
    expect(r.values.m3).toBe('古い');
    expect(r.rows.some((x) => x.k === 'm3' || x.k === 'cr5')).toBe(false);
    // 写した行 (ここでは 1 行目) に前の記入が在っても、それは上書きするので注記には数えない。
    const over = buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: '現金', company: 'x', periodLine: 'y', d1: '前', cr1: '5' } });
    expect(over.notes).toEqual(['前月繰越と残高が残る側は仕訳帳に無いので、今の値のまま残します。']);
    expect(over.values.d1).toBe('4月12日');
    // 6 行目まで全部を数える。
    const six = buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: '現金', company: 'x', periodLine: 'y', d6: '古い' } });
    expect(six.notes[0]).toContain('6 行目');
    for (const p of ['d', 'a', 'm', 'dr']) {
      expect(buildGeneralLedgerImport({ journal: JOURNAL, existing: { account: '現金', company: 'x', periodLine: 'y', [`${p}2`]: 'z' } }).notes[0], p).toContain('2 行目');
    }
  });

  it('★ 仕訳帳の 6 行目まで読む / 鍵は自前の物だけを読む', () => {
    const r = buildGeneralLedgerImport({ journal: { dr6: '現金', dra6: '6', cr6: '売上' }, existing: { account: '現金' } });
    expect(r.values.dr1).toBe('6');
    const proto = buildGeneralLedgerImport({ journal: {}, existing: { account: 'constructor' } });
    expect(proto.rows).toEqual([]);
    expect(LEDGER_ROWS).toBe(6);
  });

  it('★ 写す欄の鍵とラベルは総勘定元帳の書式の欄と同じ (ラベルを写し間違えない)', () => {
    const ledger = STUDIO_TEMPLATES.find((d) => d.id === 'soukanjou-motochou')!;
    const journal = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [[`dr${i + 1}`, '現金'], [`dra${i + 1}`, '1'], [`cr${i + 1}`, '売上']]).flat());
    const r = buildGeneralLedgerImport({ journal: { ...journal, company: 'x', periodLine: 'y' }, existing: { account: '現金' } });
    expect(r.rows).toHaveLength(2 + 6 * 5);
    for (const row of r.rows) expect(ledger.fields.find((f) => f.k === row.k)?.label, row.k).toBe(row.label);
    // 仕訳帳の書式も、読む鍵を持っている。
    const shiwake = STUDIO_TEMPLATES.find((d) => d.id === 'shiwake-chou')!;
    for (const k of ['company', 'periodLine', 'd1', 'dr1', 'dra1', 'cr1', 'cra1', 'm1', 'dr6', 'cra6']) expect(shiwake.fields.some((f) => f.k === k), k).toBe(true);
  });
});
