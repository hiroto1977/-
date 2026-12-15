/**
 * 経営サマリー → 書類スタジオの書式への取り込み (計算書類以外)。
 *
 * - 資金繰り表 (`shikin-guri`): 会計連携 (freee) の月次キャッシュフローを 12 か月の
 *   入出金の表へ。月次は収入・支出の合計しか無いので、収入は「売上入金」、支出は
 *   「その他経費」に置いて注記する。借入の入金・返済は出所が無いので触らない。
 * - 事業計画書 (`jigyo-keikaku`): 会社名・代表者・作成日と、1 年目の売上高・経常利益に
 *   直近の事業年度の実績を置く (計画の出発点。2・3 年目は数字を作らない)。
 *
 * 計算書類 (`kessanImport.ts`) と同じ約束: 出所の無い欄は触らず、置いた理由を注記に残し、
 * 押すまで書かない (このモジュールは値を組むだけ)。
 */
import type { AccountingMonthly } from './accounting';
import type { BalanceSheet } from './balanceSheet';
import type { KpiActual } from './kpiActuals';
import type { SubmissionProfile } from './bankSubmission';
import { PLAN_ITEMS, PLAN_MONTHS, planKey } from './cashPlan';
import { fiscalYearMonths, fiscalYearWindow, monthLabel } from './kessanImport';
import { isValidPeriod, readableKpiRows } from './kpiActuals';
import { parseIsoDate } from '../../shared/isoDate';
import { readNumberOrNull } from './inputGuards';
import { NO_DEAL_INTAKE, dealIntakeImportNote, type FreeeDealIntake } from '../../shared/freeeIntake';

export interface ImportRow {
  /** 書式の入力欄のキー。 */
  readonly k: string;
  readonly label: string;
  readonly value: string;
  readonly source: string;
}

/** 取り込みの下書き。計算書類の `KessanImportResult` と同じ形 (パネルを共有する)。 */
export interface ImportPreview {
  readonly rows: readonly ImportRow[];
  readonly notes: readonly string[];
  readonly skipped: readonly string[];
  /** 取り込み後の値 (既存 + 取り込む行)。 */
  readonly values: Record<string, string>;
}

const itemLabel = (id: string): string => PLAN_ITEMS.find((it) => it.id === id)!.label;

function finish(rows: readonly ImportRow[], notes: readonly string[], skipped: readonly string[], existing: Readonly<Record<string, string>>): ImportPreview {
  const values: Record<string, string> = { ...existing };
  for (const r of rows) values[r.k] = r.value;
  return { rows, notes, skipped, values };
}

export interface CashPlanImportInput {
  /** 会計連携の月次 (順不同でよい。`YYYY-MM` の月)。 */
  readonly accounting: readonly AccountingMonthly[];
  /**
   * その月次の素性 —— 取り込みで落ちた取引の件数 (パス 153)。
   * 渡されなければ「1 件も読んでいない」として扱う。
   */
  readonly accountingIntake?: FreeeDealIntake;
  readonly balanceSheet: BalanceSheet | null;
  readonly profile: SubmissionProfile;
  readonly existing: Readonly<Record<string, string>>;
}

/** 会計連携の月次キャッシュフロー (直近 12 か月) を資金繰り表へ。 */
export function buildCashPlanImport(input: CashPlanImportInput): ImportPreview {
  const rows: ImportRow[] = [];
  const notes: string[] = [];
  const skipped: string[] = [];

  if (input.profile.companyName !== '') {
    rows.push({ k: 'company', label: '会社名・屋号', value: input.profile.companyName, source: '提出者情報' });
  } else {
    skipped.push('会社名・屋号: 提出者情報の商号が未設定');
  }

  const months = input.accounting
    .filter((m) => isValidPeriod(m.month))
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-PLAN_MONTHS);
  if (months.length === 0) {
    skipped.push('月ごとの入出金: 会計連携 (freee) の月次キャッシュフローが無い');
  } else {
    const first = months[0]!;
    const last = months[months.length - 1]!;
    const source = `会計連携 (${monthLabel(first.month)}〜${monthLabel(last.month)})`;
    rows.push({ k: 'periodFrom', label: '対象期間（自）', value: monthLabel(first.month), source });
    months.forEach((m, i) => {
      const n = i + 1;
      rows.push({ k: planKey(n, 'sales'), label: `${itemLabel('sales')} ${n}月目`, value: String(Math.round(m.income)), source: `${monthLabel(m.month)} の収入` });
      rows.push({ k: planKey(n, 'expense'), label: `${itemLabel('expense')} ${n}月目`, value: String(Math.round(m.expense)), source: `${monthLabel(m.month)} の支出` });
    });
    notes.push('会計連携の月次は収入・支出の合計しか無いので、収入は売上入金、支出はその他経費に置いた。仕入・外注費・人件費・借入の行へ分け直すこと。');
    // 取り込みで落ちた取引が在れば言う。この表は税理士・金融機関に渡る (パス 153)。
    const intakeNote = dealIntakeImportNote(input.accountingIntake ?? NO_DEAL_INTAKE);
    if (intakeNote !== null) notes.push(intakeNote);
    if (months.length < PLAN_MONTHS) {
      notes.push(`会計連携は ${months.length} か月分。${months.length + 1} か月目以降は空欄のままなので、見込みを入れること。`);
    }
  }

  const bs = input.balanceSheet;
  if (bs !== null && bs.cash !== undefined) {
    rows.push({ k: 'openingBalance', label: '期首の現預金残高（円）', value: String(Math.round(bs.cash)), source: `貸借対照表 (${bs.asOf} 時点) の現預金` });
    notes.push('期首の現預金残高は貸借対照表の現預金。基準日が対象期間の期首と合っているか確かめること。');
  } else {
    skipped.push('期首の現預金残高: 貸借対照表の現預金が未入力');
  }
  return finish(rows, notes, skipped, input.existing);
}

export interface BusinessPlanImportInput {
  readonly kpiActuals: readonly KpiActual[];
  readonly profile: SubmissionProfile;
  /** 作成日 (現地の `YYYY-MM-DD`)。 */
  readonly today: string;
  readonly existing: Readonly<Record<string, string>>;
}

/** `YYYY-MM-DD` → 「2026年9月4日」。読めなければそのまま。 */
function dateLabel(iso: string): string {
  const d = parseIsoDate(iso);
  return d !== null && d.day !== null ? `${d.year}年${d.month}月${d.day}日` : iso;
}

/** KPI 実績と提出者情報を事業計画書へ (1 年目の欄に実績を置く)。 */
export function buildBusinessPlanImport(input: BusinessPlanImportInput): ImportPreview {
  const rows: ImportRow[] = [];
  const notes: string[] = [];
  const skipped: string[] = [];
  const p = input.profile;

  if (p.companyName !== '') rows.push({ k: 'company', label: '会社名・屋号', value: p.companyName, source: '提出者情報' });
  else skipped.push('会社名・屋号: 提出者情報の商号が未設定');
  if (p.representative !== '') rows.push({ k: 'rep', label: '代表者名', value: p.representative, source: '提出者情報' });
  else skipped.push('代表者名: 提出者情報の代表者が未設定');
  rows.push({ k: 'date', label: '作成日', value: dateLabel(input.today), source: '今日' });

  /*
   * **判定は共有の 1 つを通す** (2026-09-22 · パス 393)。ここは 2026-09-22 まで
   * `PERIOD_RE.test` で選別しており、**選別そのものは正しかった** (兄弟の
   * `kessanImport` が事業年度の枝で落としていたのがパス 393 の欠陥) が、
   * 受理集合が `readableKpiRows` と同じであることを誰も比べていなかった。
   * 正規表現は**組 (年・月) を取る**ために残し (`monthLabel` ほか)、
   * 「読めるか」の判定は共有の漏斗へ寄せる (法則 `center-then-count-callers`)。
   */
  const valid = readableKpiRows(input.kpiActuals).rows;
  if (valid.length === 0) {
    skipped.push('1 年目の売上高・経常利益: KPI 実績が未入力');
    return finish(rows, notes, skipped, input.existing);
  }
  const fy = fiscalYearWindow(p.fiscalYearEnd);
  const inFy = fy === null ? [] : valid.filter((r) => r.period >= fy.from && r.period <= fy.to);
  const selected = inFy.length > 0 ? inFy : valid;
  const periods = selected.map((r) => r.period).sort();
  const range = `${monthLabel(periods[0]!)}〜${monthLabel(periods[periods.length - 1]!)}`;
  if (inFy.length === 0) {
    notes.push(`決算期の ${fiscalYearMonths()} か月に KPI 実績が無い (または決算期が未設定) ため、入力済みの全期間 (${range}) を合算した。`);
  }
  // **月数を数える。** 「1年目 売上高」の欄に**通年でない合計**を置いていながら、
  // 2026-09-07 まで注記は月数に一言も触れていなかった —— 事業年度のうち 3 か月しか
  // 入力していない控えでは、1 年分 4,800 万円の会社が「1年目 売上高 1,200 万円」の
  // 事業計画書を出す (75% 過少)。同じファイルの資金繰り表の取り込みは既に
  // 「会計連携は N か月分」と数えており、金融機関へ渡す書面 (`bankSubmission.ts` の
  // `periodScopeNote`) も月数を数える —— **数えていなかったのはここだけ**。
  // 期ごとに事業が複数あるので、行数ではなく**期の異なり数**で数える。
  const monthCount = new Set(selected.map((r) => r.period)).size;
  if (monthCount !== fiscalYearMonths()) {
    notes.push(`合算したのは ${monthCount} か月分 (${range}) で、${fiscalYearMonths()} か月の 1 年分ではない。1 年目の欄には通年の見込みを入れること。`);
  }
  const sum = (pick: (r: KpiActual) => number): number => selected.reduce((acc, r) => acc + pick(r), 0);
  const revenue = sum((r) => r.revenue);
  const profit = revenue - sum((r) => r.cogs) - sum((r) => r.advertising) - sum((r) => r.sga) - sum((r) => r.depreciation);
  const source = `KPI 実績 (${range})`;
  rows.push({ k: 'y1sales', label: '1年目 売上高（円）', value: String(Math.round(revenue)), source });
  rows.push({ k: 'y1profit', label: '1年目 経常利益（円）', value: String(Math.round(profit)), source });
  notes.push('1 年目の売上高・経常利益は KPI 実績の実績値 (営業外損益は含まない)。計画の出発点として置いたので、計画値へ直すこと。2・3 年目は数字を作らない。');
  return finish(rows, notes, skipped, input.existing);
}

export interface GeneralLedgerImportInput {
  /** 仕訳帳 (`shiwake-chou`) に書いた値。 */
  readonly journal: Readonly<Record<string, string>>;
  /** 総勘定元帳 (`soukanjou-motochou`) に今書いてある値。 */
  readonly existing: Readonly<Record<string, string>>;
}

/** 仕訳帳と総勘定元帳の行の数 (どちらも 6 行の記入用紙)。 */
export const LEDGER_ROWS = 6;

/**
 * 仕訳帳 → 総勘定元帳の書き写し (2026-12-15 · 利用者の依頼「推奨案で進めて」)。
 *
 * 総勘定元帳に書いた勘定科目と同じ科目が、仕訳帳の借方か貸方に在る行を順に写す。借方に在れば元帳の借方へ、
 * 貸方に在れば貸方へ置き、相手科目は仕訳の反対側の科目にする。**科目名は書いたとおりに比べる** (前後の空白だけ落とす) ——
 * 「普通預金」と「預金」を同じ科目と見なす判断はアプリではしない。
 *
 * - 写した行は日付・相手科目・摘要・借方・貸方の 5 欄を全部書く (反対側の金額は空にする —— 前の記入が残ると合計が狂う)。
 * - 写す行より後ろの行は触らない。そこに記入が残っていれば注記で知らせる。
 * - 前月繰越と残高が残る側は仕訳帳に無いので触らない。事業者名と対象の月は元帳が空のときだけ写す。
 * - 借方と貸方の両方が同じ科目の行・金額が読めない行は写さず、理由を挙げる。
 */
export function buildGeneralLedgerImport(input: GeneralLedgerImportInput): ImportPreview {
  const { journal, existing } = input;
  const read = (v: Readonly<Record<string, string>>, k: string): string => (Object.hasOwn(v, k) ? String(v[k]) : '').trim();
  const rows: ImportRow[] = [];
  const notes: string[] = [];
  const skipped: string[] = [];
  const account = read(existing, 'account');
  if (account === '') {
    skipped.push('勘定科目が未入力です —— 先に総勘定元帳の「勘定科目」を書くと、仕訳帳からその科目の行を写せます。');
    return finish(rows, notes, skipped, existing);
  }
  let n = 0;
  for (let i = 1; i <= LEDGER_ROWS; i++) {
    const dr = read(journal, `dr${i}`);
    const cr = read(journal, `cr${i}`);
    const onDebit = dr === account;
    const onCredit = cr === account;
    if (!onDebit && !onCredit) continue;
    if (onDebit && onCredit) {
      skipped.push(`仕訳帳の ${i} 行目は借方と貸方が同じ科目「${account}」なので写しません。`);
      continue;
    }
    const amount = read(journal, onDebit ? `dra${i}` : `cra${i}`);
    const parsed = readNumberOrNull(amount);
    if (parsed === null) {
      skipped.push(`仕訳帳の ${i} 行目は${onDebit ? '借方' : '貸方'}の金額が空か読めないので写しません。`);
      continue;
    }
    n += 1;
    const source = `仕訳帳の ${i} 行目`;
    rows.push(
      { k: `d${n}`, label: `日付 ${n}`, value: read(journal, `d${i}`), source },
      { k: `a${n}`, label: `相手科目 ${n}`, value: onDebit ? cr : dr, source },
      { k: `m${n}`, label: `摘要 ${n}`, value: read(journal, `m${i}`), source },
      { k: `dr${n}`, label: `借方 ${n}（円）`, value: onDebit ? String(parsed) : '', source },
      { k: `cr${n}`, label: `貸方 ${n}（円）`, value: onDebit ? '' : String(parsed), source },
    );
  }
  if (n === 0) {
    skipped.push(`仕訳帳に勘定科目「${account}」の行がありません (科目名は書いたとおりに比べます)。`);
    return finish(rows, notes, skipped, existing);
  }
  // 写す行が在るときだけ、元帳が空の見出しの欄も仕訳帳から埋める (行が無いのに見出しだけ写すと「取り込める」に見える)。
  const head: ImportRow[] = [];
  for (const k of ['company', 'periodLine'] as const) {
    const label = k === 'company' ? '事業者名' : '対象の月';
    if (read(existing, k) === '' && read(journal, k) !== '') head.push({ k, label, value: read(journal, k), source: `仕訳帳の${label}` });
  }
  rows.unshift(...head);
  const leftover: number[] = [];
  for (let j = n + 1; j <= LEDGER_ROWS; j++) {
    if (['d', 'a', 'm', 'dr', 'cr'].some((p) => read(existing, `${p}${j}`) !== '')) leftover.push(j);
  }
  if (leftover.length > 0) notes.push(`総勘定元帳の ${leftover.join('・')} 行目には前の記入が残っています (写した行の後ろなので触っていません)。要らなければ消してください。`);
  notes.push('前月繰越と残高が残る側は仕訳帳に無いので、今の値のまま残します。');
  return finish(rows, notes, skipped, existing);
}
