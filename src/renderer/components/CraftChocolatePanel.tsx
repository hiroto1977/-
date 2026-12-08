import { useMemo, useState, type ReactElement } from 'react';
import { Section } from './StatusBar';
import { GuardedNumber } from './GuardedNumber';
import { RefusedFieldsNote } from './RefusedFieldsNote';
import { ChangedLatestNote, LatestFormLoading } from './ChangedLatestNote';
import { FarmListEditor, type FarmChangeOutcome } from './FarmListEditor';
import { useCollection } from '../data/useCollection';
import { useLatestForm } from '../data/useLatestForm';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { fireReported } from '../data/deviceStoreFailure';
import { readNumberOr0, refusalLabels, refusedFields, refusingSpecs, type NumSpec } from '../data/inputGuards';
import {
  CHOCO_INVESTMENTS_COLLECTION,
  CHOCO_PLAN_COLLECTION,
  CHOCO_SIDES_COLLECTION,
  chocoInvestmentsFromRecords,
  chocoPlanForm,
  chocoSidesFromRecords,
  type ChocoInvestmentListRecord,
  type ChocoPlanForm,
  type ChocoSideListRecord,
  type CraftChocolatePlanRecord,
} from '../data/farmSetup';
import {
  CRAFT_CHOCOLATE_PERMITS,
  CRAFT_CHOCOLATE_PLAN_KEYS,
  INVESTMENT_SPEC,
  SIDE_PRODUCT_SPEC,
  adviseSchedule,
  craftChocolateWarnings,
  estimateCraftChocolate,
  expansionSteps,
  scheduleAdviceNote,
  workDayPlan,
  type CraftChocolatePlanKey,
  type InvestmentItem,
  type MonthlyEconomics,
  type SideProduct,
} from '../../shared/craftChocolate';
import type { FarmListChange } from '../../shared/farmProductList';
import { jpy } from '../../shared/formatters';

/**
 * カカオ・クラフトチョコ —— 週に数日だけ人が入る小さな工房を、3 段階で小さく始めるための画面 (2026-12-08)。
 *
 * - **第 1 段階**: 月ごとの生産・売上・利益と、初期投資の回収の試算。置き値は置き値で、保存するまで数字を出さない。
 *   試算が成り立たない理由 (自家の豆が足りない・作業が収まらない・利益率が高すぎる) をそのまま言う。
 * - **第 2 段階**: 人が入る日の段取りと、予約で受けてよい上限。機械の自動制御はしない —— 温度・養液の測定と判定は
 *   「水耕栽培」の面が持ち、制御盤は現地の機械が持つ (下の「自動化の範囲」)。
 * - **第 3 段階**: 無人化へ近づける投資に進む目安。判断はしない —— どの数が揃えばよいかを並べる。
 * - 入力も一覧も**端末の中だけ**に保存する。外へは何も送らない。
 */

/** 入力欄の表。⛔ の欄が在れば保存を断る。 */
const CHOCO_PLAN_SPECS = refusingSpecs('save', {
  cacaoTrees: { label: 'カカオの木 (本)', kind: 'trees', allowZero: true, max: 100000 },
  dryBeanKgPerTreeYear: { label: '1 本あたりの年間の乾燥豆 (kg)', kind: 'kg', max: 50, sane: 6 },
  monthsToFirstHarvest: { label: '収穫が始まるまで (か月)', kind: 'months', max: 240 },
  boughtBeanYenPerKg: { label: '足りない豆を買う単価 (円/kg · 買わないなら 0)', kind: 'money', sane: 100000 },
  cacaoPct: { label: '粒に占めるカカオ由来の割合 (%)', kind: 'percent', min: 1, max: 100 },
  nibYieldPct: { label: '豆からニブへの歩留まり (%)', kind: 'percent', min: 1, max: 100 },
  batchKg: { label: '1 回の仕込みの仕上がり (kg)', kind: 'kg', allowZero: false, sane: 500 },
  batchesPerMonth: { label: '1 か月の仕込み回数 (回)', kind: 'times', max: 100 },
  pieceGrams: { label: '1 粒の重さ (g)', kind: 'grams', allowZero: false, max: 5000 },
  piecePriceYen: { label: '1 粒の単価 (円)', kind: 'money', sane: 100000 },
  sellThroughPct: { label: '作った粒のうち売れる割合 (%)', kind: 'percent', max: 100 },
  packagingYenPerPiece: { label: '1 粒あたりの包材 (円)', kind: 'money', sane: 100000 },
  otherIngredientYenPerKg: { label: '仕上がり 1 kg あたりの副原料 (円)', kind: 'money', sane: 1000000 },
  salesFeePct: { label: '決済・通販・委託の手数料 (%)', kind: 'percent', max: 100 },
  electricityYenPerMonth: { label: '電気代 (円/月)', kind: 'money', sane: 10_000_000 },
  suppliesYenPerMonth: { label: '水道・肥料・消耗品 (円/月)', kind: 'money', sane: 10_000_000 },
  workDaysPerWeek: { label: '人が入る日数 (日/週)', kind: 'days', max: 7 },
  hoursPerWorkDay: { label: '1 日の作業時間 (h)', kind: 'hours', max: 24 },
  hourlyWageYen: { label: '時給 (円/h)', kind: 'money', sane: 100000 },
  hoursPerBatch: { label: '1 回の仕込みの時間 (h)', kind: 'hours', max: 200 },
  farmHoursPerWeek: { label: '栽培の手入れ・収穫・出荷 (h/週)', kind: 'hours', max: 168 },
  fixedYenPerMonth: { label: 'その他の固定費 (円/月 · 家賃・通信・保険ほか)', kind: 'money', sane: 100_000_000 },
} as const satisfies Record<CraftChocolatePlanKey, NumSpec>);

/** 入力欄の組 (画面の見出しごと)。全部の鍵を 1 度ずつ覆う —— 一致は検査が見る。 */
export const CHOCO_FIELD_GROUPS: readonly { readonly title: string; readonly keys: readonly CraftChocolatePlanKey[] }[] = [
  { title: 'カカオの木と豆', keys: ['cacaoTrees', 'dryBeanKgPerTreeYear', 'monthsToFirstHarvest', 'boughtBeanYenPerKg', 'cacaoPct', 'nibYieldPct'] },
  { title: '仕込みと販売', keys: ['batchKg', 'batchesPerMonth', 'pieceGrams', 'piecePriceYen', 'sellThroughPct', 'packagingYenPerPiece', 'otherIngredientYenPerKg', 'salesFeePct'] },
  { title: '月の費用と人の時間', keys: ['electricityYenPerMonth', 'suppliesYenPerMonth', 'workDaysPerWeek', 'hoursPerWorkDay', 'hourlyWageYen', 'hoursPerBatch', 'farmHoursPerWeek', 'fixedYenPerMonth'] },
];

const note = { fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6, margin: '0 0 8px' } as const;

function describeSide(p: SideProduct): string {
  return `月 ${p.unitsPerMonth} 個・単価 ${jpy(p.pricePerUnitYen)}・原価 ${jpy(p.costPerUnitYen)}`;
}

function describeInvestment(i: InvestmentItem): string {
  return `${jpy(i.amountYen)}・${i.usefulYears} 年で償却`;
}

export function CraftChocolatePanel(): ReactElement {
  const sideCol = useCollection<ChocoSideListRecord>(CHOCO_SIDES_COLLECTION);
  const investCol = useCollection<ChocoInvestmentListRecord>(CHOCO_INVESTMENTS_COLLECTION);
  const plan = useLatestForm<CraftChocolatePlanRecord, ChocoPlanForm>(CHOCO_PLAN_COLLECTION, chocoPlanForm);
  const sides = useMemo(() => chocoSidesFromRecords(sideCol.records), [sideCol.records]);
  const investments = useMemo(() => chocoInvestmentsFromRecords(investCol.records), [investCol.records]);
  const [saved, setSaved] = useState(false);
  const submit = useSubmitGuard();

  /*
   * 一覧の変更は**保管層の今の最新**に当てる (養蜂の産物と同じ —— 画面の写しに当てて丸ごと書くと、
   * 別のタブで足した物を知らないまま上書きして消す)。当て直すと `change` は 2 度呼ばれうる。
   */
  const changeSides = async (
    change: (current: readonly SideProduct[]) => FarmListChange<SideProduct>,
  ): Promise<FarmChangeOutcome<SideProduct> | 'busy' | null> => {
    const last: { outcome?: FarmChangeOutcome<SideProduct> } = {};
    const r = await sideCol.applyToLatest((latest) => {
      const before = chocoSidesFromRecords(latest === null ? [] : [latest]);
      const res = change(before);
      last.outcome = { ...res, before };
      return res.ok ? { sides: res.items } : null;
    });
    if (r.status === 'unreadable') return null;
    if (r.status === 'busy') return 'busy';
    return last.outcome!;
  };
  const changeInvestments = async (
    change: (current: readonly InvestmentItem[]) => FarmListChange<InvestmentItem>,
  ): Promise<FarmChangeOutcome<InvestmentItem> | 'busy' | null> => {
    const last: { outcome?: FarmChangeOutcome<InvestmentItem> } = {};
    const r = await investCol.applyToLatest((latest) => {
      const before = chocoInvestmentsFromRecords(latest === null ? [] : [latest]);
      const res = change(before);
      last.outcome = { ...res, before };
      return res.ok ? { investments: res.items } : null;
    });
    if (r.status === 'unreadable') return null;
    if (r.status === 'busy') return 'busy';
    return last.outcome!;
  };

  const current = plan.latest?.data ?? null;
  const estimate = useMemo(
    () => (current === null ? null : estimateCraftChocolate(current, sides, investments)),
    [current, sides, investments],
  );
  const warnings = current !== null && estimate !== null ? craftChocolateWarnings(current, estimate) : [];

  return (
    <div data-craft-chocolate-panel>
      <p data-choco-notice role="note" style={note}>
        週に数日だけ人が入る小さな工房を、<strong>① 採算の試算 → ② 稼働日の段取りと監視 → ③ 無人化に近づける投資</strong> の順に進めるための画面です。
        初期の数字はすべて<strong>置き値</strong>で、相場や実績ではありません。見積もりと実測に書き換えて使ってください。
        国内の室内でのカカオの実収量と、熱帯の温度を通年保つ電気代は、公的な統計が見つかっていません —— 最初の数か月の実測が計画の前提です。
      </p>

      <Section title="① 月ごとの生産・売上・利益と回収の試算">
        {!plan.ready ? (
          <LatestFormLoading collection={CHOCO_PLAN_COLLECTION} what="クラフトチョコの試算の入力" />
        ) : (
          <ChocoPlanFields
            form={plan.form}
            onChange={(key, v) => {
              plan.update((f) => ({ ...f, [key]: v }));
              setSaved(false);
            }}
            busy={submit.busy}
            onSave={(record) => fireReported(submit.run(async () => setSaved(await plan.save(record))))}
          />
        )}
        <ChangedLatestNote
          changed={plan.changed}
          what="クラフトチョコの試算の入力"
          then="もう一度「保存して試算する」を押すと、この欄の内容で上書きします。"
          onLoadSaved={() => {
            plan.loadSaved();
            setSaved(false);
          }}
        />
        {saved && <div data-choco-saved style={{ color: 'var(--success)', fontSize: 12, marginTop: 6 }}>保存しました。下の試算に反映されています。</div>}

        {estimate === null || current === null ? (
          <p data-choco-no-estimate style={{ ...note, marginTop: 10 }}>
            試算はまだ出していません。上の欄を自分の数字にして「保存して試算する」を押すと出ます。
          </p>
        ) : (
          <div data-choco-estimate style={{ marginTop: 12 }}>
            {warnings.length > 0 && (
              <div data-choco-warnings role="alert" style={{ border: '1px solid var(--warning)', borderRadius: 8, padding: '8px 12px', margin: '0 0 12px' }}>
                <strong style={{ fontSize: 13 }}>前提の点検</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>
                  {warnings.map((w) => (
                    <li key={w} data-choco-warning>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            <EconomicsTable title="収穫が始まってからの 1 か月" econ={estimate.steady} marker="steady" />
            {estimate.preHarvest !== null && (
              <EconomicsTable title={`収穫が始まるまでの 1 か月 (最初の ${current.monthsToFirstHarvest} か月)`} econ={estimate.preHarvest} marker="pre" />
            )}
            <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.9 }}>
              <li data-choco-investment>初期投資の合計: {jpy(estimate.investmentYen)}</li>
              <li data-choco-payback>
                回収: {estimate.paybackMonths === null
                  ? <strong style={{ color: 'var(--danger)' }}>10 年 (120 か月) のうちには回収できない計算です</strong>
                  : <strong>{estimate.paybackMonths} か月目 (約 {Math.round((estimate.paybackMonths / 12) * 10) / 10} 年)</strong>}
              </li>
              <li data-choco-labor>
                作業時間: 月 {estimate.labor.neededHours} h 要る / 人が入るのは月 {estimate.labor.availableHours} h
              </li>
            </ul>
            <h4 style={{ fontSize: 13, margin: '14px 0 4px' }}>前提を 1 つずつ悪い側へ動かしたとき (収穫後の 1 か月の営業利益)</h4>
            <table data-choco-sensitivity style={{ borderCollapse: 'collapse', fontSize: 13 }}>
              <tbody>
                {estimate.sensitivity.map((r) => (
                  <tr key={r.key} data-choco-sensitivity-row={r.key}>
                    <td style={td}>{r.label}</td>
                    <td style={{ ...tdNum, color: r.operatingProfitYen < 0 ? 'var(--danger)' : 'var(--text)' }}>{jpy(r.operatingProfitYen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ ...note, fontSize: 11, marginTop: 8 }}>
              ※ 税・借入の返済・売れ残りの持ち越しは入れていません。減価償却は「取得額 ÷ 使う年数」の目安で、税務上の耐用年数の判定ではありません。
              事業計画や投資判断の保証ではありません。
            </p>
          </div>
        )}
      </Section>

      <Section title="生鮮・副産物 (チョコと一緒に売る物)" count={sides.length}>
        <p style={note}>初期の数・単価・原価は<strong>置き値</strong>です。売らない物は消し、売る物を足してください。</p>
        {sideCol.loading ? (
          <LatestFormLoading collection={CHOCO_SIDES_COLLECTION} what="生鮮・副産物の一覧" />
        ) : (
          <>
            <ul data-choco-sides style={{ margin: '0 0 8px', paddingLeft: 18, fontSize: 13, lineHeight: 1.9 }}>
              {sides.map((p) => (
                <li key={p.id}>
                  {p.label}
                  <span style={{ color: 'var(--text-muted)', fontSize: 12 }}> —— {describeSide(p)}</span>
                </li>
              ))}
            </ul>
            <FarmListEditor spec={SIDE_PRODUCT_SPEC} items={sides} describe={describeSide} changeList={changeSides} />
          </>
        )}
      </Section>

      <Section title="初期投資" count={investments.length}>
        <p style={note}>初期の額は<strong>置き値</strong>です。見積もりを取って書き換えてください。使う年数は減価償却の目安です。</p>
        {investCol.loading ? (
          <LatestFormLoading collection={CHOCO_INVESTMENTS_COLLECTION} what="初期投資の一覧" />
        ) : (
          <>
            <ul data-choco-investments style={{ margin: '0 0 8px', paddingLeft: 18, fontSize: 13, lineHeight: 1.9 }}>
              {investments.map((i) => (
                <li key={i.id}>
                  {i.label}
                  <span style={{ color: 'var(--text-muted)', fontSize: 12 }}> —— {describeInvestment(i)}</span>
                </li>
              ))}
            </ul>
            <FarmListEditor spec={INVESTMENT_SPEC} items={investments} describe={describeInvestment} changeList={changeInvestments} />
          </>
        )}
      </Section>

      <Section title="② 人が入る日の段取りと、自動化の範囲">
        {estimate === null || current === null ? (
          <p data-choco-no-workday style={note}>①の試算を保存すると、人が入る日の段取りと、予約で受けてよい上限が出ます。</p>
        ) : (
          <>
            <p data-choco-reservable style={{ fontSize: 13, margin: '0 0 8px' }}>
              来月の予約で受けてよい上限: <strong>{estimate.reservableNextMonth.toLocaleString('ja-JP')} 粒</strong>
              <span style={{ color: 'var(--text-muted)', fontSize: 12 }}> (作れる数そのもの。これを超えて予約を受けない)</span>
            </p>
            <ol data-choco-workday style={{ margin: '0 0 8px', paddingLeft: 20, fontSize: 13, lineHeight: 1.8 }}>
              {workDayPlan(current, (estimate.preHarvest ?? estimate.steady).production).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
            <p data-choco-schedule style={{ fontSize: 13, margin: '0 0 8px' }}>
              <strong>稼働の最適化:</strong> {scheduleAdviceNote(adviseSchedule(current, sides, investments))}
            </p>
          </>
        )}
        <ul data-choco-automation style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12, lineHeight: 1.8, color: 'var(--text-muted)' }}>
          <li>温度・湿度・養液 (電気伝導度・pH)・水位の記録と判定、今日やることの一覧は、上の「水耕栽培」の面が持ちます。</li>
          <li>ポンプ・空調・照明の自動制御は、現地の制御盤 (PLC など) が持ち、ネットが切れても止まらない作りにします。このアプリは機械を直接動かしません。</li>
          <li>制御盤には、温度が上下限を外れたら加温・換気を止める・水位が下がったらポンプを止める等の安全側の止め方 (インターロック) を必ず入れ、電気工事士の施工で設置します。</li>
          <li>予約・決済・発送の自動化は、外部の販売サービスの機能を使います。このアプリは上限の数を出すだけで、代金を受け取ったりお客様へ連絡したりはしません。</li>
        </ul>
      </Section>

      <Section title="③ 無人化に近づける投資に進む目安">
        {estimate === null ? (
          <p data-choco-no-steps style={note}>①の試算を保存すると、今の数で各段階のどこに居るかが出ます。</p>
        ) : (
          <ol data-choco-steps style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.8 }}>
            {expansionSteps(estimate).map((s) => (
              <li key={s.key} data-choco-step={s.key} style={{ marginBottom: 6 }}>
                <strong>{s.title}</strong> —— {s.when}
                <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{s.status}</div>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="始める前に窓口で確かめること" count={CRAFT_CHOCOLATE_PERMITS.length}>
        <p style={note}>アプリは許可・届出の要否を判定しません。どこで確かめるかの案内です (2026 年 12 月に公表資料で確かめた範囲)。</p>
        <ul data-choco-permits style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>
          {CRAFT_CHOCOLATE_PERMITS.map((p) => (
            <li key={p.key} data-choco-permit={p.key} style={{ marginBottom: 4 }}>
              {p.what}
              <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>確かめる先: {p.where}</div>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

function EconomicsTable({ title, econ, marker }: { title: string; econ: MonthlyEconomics; marker: string }): ReactElement {
  const p = econ.production;
  return (
    <div data-choco-econ={marker} style={{ marginBottom: 12 }}>
      <h4 style={{ fontSize: 13, margin: '0 0 4px' }}>{title}</h4>
      <p style={{ fontSize: 12, margin: '0 0 4px', color: 'var(--text-muted)' }}>
        乾燥豆: 自家 {p.ownBeanKg} kg / 要る {Number.isFinite(p.neededBeanKg) ? p.neededBeanKg : '—'} kg / 買う {p.boughtBeanKg} kg ・
        仕込み {p.batches} 回 ・ 作る {p.pieces.toLocaleString('ja-JP')} 粒 ・ 売れる {p.piecesSold.toLocaleString('ja-JP')} 粒
      </p>
      <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
        <tbody>
          <tr><td style={td}>チョコの売上</td><td style={tdNum}>{jpy(econ.chocolateRevenueYen)}</td></tr>
          <tr><td style={td}>生鮮・副産物の売上</td><td style={tdNum}>{jpy(econ.sideRevenueYen)}</td></tr>
          <tr><td style={{ ...td, fontWeight: 600 }}>売上の合計</td><td style={{ ...tdNum, fontWeight: 600 }}>{jpy(econ.revenueYen)}</td></tr>
          {econ.costs.map((c) => (
            <tr key={c.key} data-choco-cost={c.key}><td style={td}>− {c.label}</td><td style={tdNum}>{jpy(c.yen)}</td></tr>
          ))}
          <tr><td style={td}>− 減価償却</td><td style={tdNum}>{jpy(econ.depreciationYen)}</td></tr>
          <tr data-choco-operating>
            <td style={{ ...td, fontWeight: 600 }}>営業利益</td>
            <td style={{ ...tdNum, fontWeight: 600, color: econ.operatingProfitYen < 0 ? 'var(--danger)' : 'var(--text)' }}>
              {jpy(econ.operatingProfitYen)}
              {econ.operatingMarginPct !== null ? ` (${econ.operatingMarginPct}%)` : ''}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const td = { padding: '3px 16px 3px 0' } as const;
const tdNum = { padding: '3px 0 3px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } as const;

/** 入力欄と保存のボタン。⛔ の欄が在れば保存しない (理由は欄と、ボタンの隣に出る)。 */
function ChocoPlanFields({
  form,
  onChange,
  busy,
  onSave,
}: {
  form: ChocoPlanForm;
  onChange: (key: CraftChocolatePlanKey, v: string) => void;
  busy: boolean;
  onSave: (record: CraftChocolatePlanRecord) => void;
}): ReactElement {
  const refused = refusedFields(CHOCO_PLAN_SPECS, form);
  const labels = refusalLabels(CHOCO_PLAN_SPECS, refused, CRAFT_CHOCOLATE_PLAN_KEYS);
  const save = (): void => {
    if (refused.length > 0) return;
    const record = {} as Record<CraftChocolatePlanKey, number>;
    for (const k of CRAFT_CHOCOLATE_PLAN_KEYS) record[k] = readNumberOr0(form[k]);
    onSave(record);
  };
  return (
    <div>
      {CHOCO_FIELD_GROUPS.map((g) => (
        <fieldset key={g.title} data-choco-group={g.title} style={{ border: 'none', padding: 0, margin: '0 0 10px' }}>
          <legend style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>{g.title}</legend>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {g.keys.map((k) => (
              <GuardedNumber key={k} spec={CHOCO_PLAN_SPECS[k]} value={form[k]} width={150} onChange={(v) => onChange(k, v)} />
            ))}
          </div>
        </fieldset>
      ))}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" onClick={save} disabled={busy}>
          保存して試算する
        </button>
        <RefusedFieldsNote labels={labels} kind="save" />
      </div>
    </div>
  );
}
