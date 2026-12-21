import { useMemo, useState } from 'react';
import { Section } from './StatusBar';
import { Stat } from './Stat';
import { VettedLink } from './VettedLink';
import { tableStyle, thStyle, tdStyle } from './tableStyles';
import { parseAmountInput } from './serviceActionUtils';
import { jpyWhole } from '../../shared/formatters';
import { externalUrlOrNull } from '../../shared/externalUrlGate';
import {
  designWelfareScheme,
  MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN,
  MEAL_SUBSIDY_SELF_PAY_RATIO,
  type WelfareSchemeInput,
} from '../../shared/welfareScheme';
import {
  employerBenefits,
  type BenefitMechanism,
} from '../../shared/employerBenefits';
import { dependentsFromCounts, type DependentKind } from '../../shared/taxDeductions';
import { dependentCountSpec, guardAll, type NumSpec } from '../data/inputGuards';
import { GuardSummary } from './GuardedNumber';
import { useParameters } from '../data/parameterOverrides';
import { employerOnlyRates, socialInsuranceRates } from '../../shared/parameters';
import {
  employeeExplanationMarkdown,
  consentFormMarkdown,
  welfareRegulationMarkdown,
} from '../../shared/welfareDocs';

/** Markdown をファイルとしてダウンロードする (blob + anchor)。 */
function downloadMarkdown(content: string, name: string) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * 給与デザイン / 福利厚生スキーム試算カード。
 *
 * 手元残り (生活費支払後の自由なお金) を同額に保ったまま、通常給与 vs
 * 社宅・食事・育児・EC カフェテリアポイントを詰めた合法スキームを比較する。
 * 計算は純モジュール `shared/welfareScheme.ts` (概算・税務助言ではない)。
 */
function num(raw: string, fallback: number): number {
  const p = parseAmountInput(raw);
  return p.ok && p.value !== undefined && p.value >= 0 ? p.value : fallback;
}

const inputStyle: React.CSSProperties = {
  width: 120,
  padding: '4px 6px',
  background: 'var(--bg-elev)',
  border: '1px solid var(--control-border)',
  borderRadius: 10,
  color: 'var(--text)',
  fontSize: 13,
  textAlign: 'right',
};
const fieldRow: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 8,
  fontSize: 13,
};

export function WelfareSchemeCard() {
  // 社会保険の料率は設定の数値パラメータを読む (2026-12-20 —— それまでこの試算だけが既定の率で計算していた)。
  const { values: params } = useParameters();
  const [targetStr, setTargetStr] = useState('265000');
  const [rentStr, setRentStr] = useState('80000');
  const [rentCoStr, setRentCoStr] = useState('70000');
  const [mealStr, setMealStr] = useState('15000');
  const [mealCoStr, setMealCoStr] = useState('7500');
  const [childcareStr, setChildcareStr] = useState('50000');
  const [ecStr, setEcStr] = useState('30000');
  const [withCare, setWithCare] = useState(false);
  // 扶養親族の人数 (区分別) と青色申告特別控除額。
  const [generalStr, setGeneralStr] = useState('0');
  const [specificStr, setSpecificStr] = useState('0');
  const [elderlyStr, setElderlyStr] = useState('0');
  const [blueStr, setBlueStr] = useState('0');
  // 配偶者。**「配偶者なし」と「所得 0 の配偶者あり」を取り違えない**ため、
  // 有無のチェックと金額を別に持つ (金額 0 を「なし」の意味に使わない)。
  const [hasSpouse, setHasSpouse] = useState(false);
  const [spouseIncomeStr, setSpouseIncomeStr] = useState('0');
  const [spouseElderly, setSpouseElderly] = useState(false);

  // **人数分の並びは共有の 1 つで作る** (パス 493k)。ここは天井なしで `Array(人数)` を作っていた ——
  // 1 億と打つと 1 回の描画が 28 秒・4 GB、50 億で `RangeError` (税金ページごと落ちる)。天井 20 は
  // 同じ問いを持つ税金ページの節と同じ数 (`MAX_DEPENDENTS_PER_KIND`)。
  const dependents = useMemo<DependentKind[]>(
    () => dependentsFromCounts({ general: num(generalStr, 0), specific: num(specificStr, 0), elderly: num(elderlyStr, 0) }),
    [generalStr, specificStr, elderlyStr],
  );


  const result = useMemo(() => {
    const input: WelfareSchemeInput = {
      targetFreeCash: num(targetStr, 0),
      rentTotal: num(rentStr, 0),
      rentCompanyShare: num(rentCoStr, 0),
      mealTotal: num(mealStr, 0),
      mealCompanyShare: num(mealCoStr, 0),
      childcare: num(childcareStr, 0),
      ecPoints: num(ecStr, 0),
      withCare,
      dependents,
      blueDeduction: num(blueStr, 0),
      // 未指定 (undefined) が「配偶者なし」。0 は「所得 0 の配偶者あり」。
      spouseIncome: hasSpouse ? num(spouseIncomeStr, 0) : undefined,
      spouseElderly,
      rates: { social: socialInsuranceRates(params), employer: employerOnlyRates(params) },
    };
    return designWelfareScheme(input);
  }, [
    params,
    targetStr,
    rentStr,
    rentCoStr,
    mealStr,
    mealCoStr,
    childcareStr,
    ecStr,
    withCare,
    dependents,
    blueStr,
    hasSpouse,
    spouseIncomeStr,
    spouseElderly,
  ]);

  const { normal, scheme, diff, deductions, mealSubsidy } = result;
  const yen = jpyWhole;
  const hasExtraDeduction = deductions.total.incomeTax > 0 || deductions.total.residentTax > 0;
  // 目標手元残りに両筋書きが届いたか。届いていなければ**この表は「同じ手元残りでの
  // 比較」ではない** —— 額面の逆算が探索上限に張り付いた結果を並べているだけになる
  // (パス 103)。差額を制度の効果として読ませないために、表より前に出す。
  const reachedTarget = normal.reachedTarget && scheme.reachedTarget;

  const rows: { label: string; a: number; b: number; hi?: boolean }[] = [
    { label: '額面基本給', a: normal.gross, b: scheme.gross },
    { label: '社会保険料 (本人負担)', a: normal.employeeSocialInsurance, b: scheme.employeeSocialInsurance },
    { label: '所得税 + 住民税 (概算)', a: normal.tax, b: scheme.tax },
    { label: '本人負担天引き (社宅・食事)', a: normal.payrollDeduction, b: scheme.payrollDeduction },
    { label: '口座振込額', a: normal.netPaid, b: scheme.netPaid },
    { label: '自由に使えるお金 (手元残り)', a: normal.freeCash, b: scheme.freeCash },
    { label: '現物支給の福利厚生価値 (非課税)', a: normal.inKindValue, b: scheme.inKindValue },
    // **課税される現物給与の行** (パス 228)。0 のときも出す —— 「0 円」は
    // 「要件を満たしている」という情報で、行が消えると読み手は区別できない。
    { label: '給与課税される現物給与', a: normal.taxableInKind, b: scheme.taxableInKind },
    { label: '従業員の実質手元残り', a: normal.employeeRealValue, b: scheme.employeeRealValue, hi: true },
    { label: '会社の総コスト (給与+社保+福利厚生)', a: normal.companyTotalCost, b: scheme.companyTotalCost, hi: true },
  ];

  const fields: { label: string; v: string; set: (s: string) => void; required?: boolean }[] = [
    { label: '目標の手元残り', v: targetStr, set: setTargetStr, required: true },
    { label: '家賃 総額', v: rentStr, set: setRentStr },
    { label: '┗ 会社負担(社宅)', v: rentCoStr, set: setRentCoStr },
    { label: '食事 総額', v: mealStr, set: setMealStr },
    { label: '┗ 会社負担(食事補助)', v: mealCoStr, set: setMealCoStr },
    { label: '育児補助(会社手配)', v: childcareStr, set: setChildcareStr },
    { label: 'EC ポイント(カフェテリア)', v: ecStr, set: setEcStr },
  ];

  // **読めない入力を黙って 0 にしない** (パス 493k)。上の表は `num()` が読めない値・負の値を 0 として
  // 組むのに、この節はそれを 1 文も言わなかった (同じ画面の税金の節は 2026-08 から ⛔ / ⚠ で言う)。
  // 欄の名前は画面の欄と同じ字 (字下げの「┗ 」だけ外す)。目標の手元残りだけは空欄を「0 円として
  // 計算」と知らせる —— 他の欄の空欄は「その制度を使わない」の意味で正当である。
  const issues = guardAll([
    ...fields.map(
      (f) => [f.v, { label: f.label.replace(/^┗ /, ''), kind: 'money', allowEmpty: f.required !== true, allowZero: true }] as const,
    ),
    [generalStr, dependentCountSpec('一般扶養親族の人数')] as const,
    [specificStr, dependentCountSpec('特定扶養親族の人数')] as const,
    [elderlyStr, dependentCountSpec('老人扶養親族の人数')] as const,
    ...(hasSpouse
      ? [[spouseIncomeStr, { label: '配偶者の合計所得', kind: 'money', allowEmpty: true, allowZero: true }] as const]
      : []),
  ] satisfies readonly (readonly [string, NumSpec])[]);

  return (
    <Section title="給与デザイン / 福利厚生スキーム試算">
      <p style={{ fontSize: 12, color: 'var(--text-mute)', margin: '0 0 12px', lineHeight: 1.6 }}>
        「生活費を払った後の手元残り」を同額に保ったまま、社宅・食事補助・育児補助・自社 EC
        カフェテリアポイント（<strong>非課税の要件を満たす限りにおいて</strong>非課税の現物/役務
        支給）を詰めて基本給を下げる設計。本人・会社双方の社会保険料と税が下がり、従業員は同じ
        手元残り + 現物価値、会社は総コスト減になります。
      </p>

      {!reachedTarget && (
        <p
          role="alert"
          style={{
            fontSize: 12,
            lineHeight: 1.6,
            margin: '0 0 12px',
            padding: '8px 10px',
            borderRadius: 6,
            border: '1px solid var(--warn)',
            color: 'var(--warn)',
          }}
        >
          ⚠ 目標の手元残りが本試算モデルの範囲を超えています（額面の上限に張り付きました）。
          {normal.reachedTarget ? '' : `① これまで の手元残りは ${yen(normal.freeCash)} 止まりです。`}
          {scheme.reachedTarget ? '' : `② 新制度 の手元残りは ${yen(scheme.freeCash)} 止まりです。`}
          下表は「同じ手元残りでの比較」になっていないため、差額を制度の効果として読まないでください。
          目標額を下げてお試しください。
        </p>
      )}

      {/*
        **食事補助の非課税要件は機械で判定できる** (パス 219)。定数は 2026-08-21 に
        出典つきで置かれたが、読んでいたのは規程ひな形と下の免責文 (散文) だけで、
        計算は会社負担の全額を非課税として扱っていた。要件を外れていれば、下表の
        「税と社保が下がる」は成り立たない前提で組まれている。
      */}
      {!mealSubsidy.taxFree && (
        <p
          role="alert"
          data-meal-subsidy-alert
          style={{
            fontSize: 12,
            lineHeight: 1.6,
            margin: '0 0 12px',
            padding: '8px 10px',
            borderRadius: 6,
            border: '1px solid var(--danger)',
            color: 'var(--danger)',
          }}
        >
          ⛔ 食事補助が<strong>非課税の要件を満たしていません</strong>。
          {mealSubsidy.reasons.map((r) => `${r}。`).join('')}
          {/* **断りと数字を一致させる** (パス 228)。パス 219 まではここで
              「下表は会社負担の全額を非課税として計算している」と述べていた ——
              断りは正しいが、それは「下表の数字が間違っている」と認めるだけだった。 */}
          会社負担 <strong data-meal-taxable-yen={scheme.taxableInKind}>{yen(scheme.taxableInKind)}</strong> は
          <strong>給与課税として下表の計算に入れています</strong>
          （社会保険料・所得税・住民税が上がり、「現物支給の福利厚生価値 (非課税)」からは外しています）。
          会社負担を月 {yen(MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN)} 以下にし、本人負担を食事の価額の
          {Math.round(MEAL_SUBSIDY_SELF_PAY_RATIO * 100)}% 以上にすると非課税になります。
        </p>
      )}

      {/* 入力 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '6px 16px',
          marginBottom: 14,
        }}
      >
        {fields.map((f) => (
          <label key={f.label} style={fieldRow}>
            <span>{f.label}</span>
            <input
              type="text"
              inputMode="numeric"
              value={f.v}
              onChange={(e) => f.set(e.target.value)}
              style={inputStyle}
              aria-label={f.label}
            />
          </label>
        ))}
        <label style={{ ...fieldRow, minHeight: 24, justifyContent: 'flex-start' }}>
          <input
            type="checkbox"
            checked={withCare}
            onChange={(e) => setWithCare(e.target.checked)}
            aria-label="40歳以上 (介護保険料)"
          />
          <span>40歳以上65歳未満 (介護保険料)</span>
        </label>
        <label style={fieldRow}>
          <span>一般扶養親族 (人)</span>
          <input
            type="text"
            inputMode="numeric"
            value={generalStr}
            onChange={(e) => setGeneralStr(e.target.value)}
            style={inputStyle}
            aria-label="一般扶養親族の人数"
          />
        </label>
        <label style={fieldRow}>
          <span>特定扶養親族 19-22歳 (人)</span>
          <input
            type="text"
            inputMode="numeric"
            value={specificStr}
            onChange={(e) => setSpecificStr(e.target.value)}
            style={inputStyle}
            aria-label="特定扶養親族の人数"
          />
        </label>
        <label style={fieldRow}>
          <span>老人扶養親族 70歳- (人)</span>
          <input
            type="text"
            inputMode="numeric"
            value={elderlyStr}
            onChange={(e) => setElderlyStr(e.target.value)}
            style={inputStyle}
            aria-label="老人扶養親族の人数"
          />
        </label>
        <label style={fieldRow}>
          <span>青色申告特別控除</span>
          <select
            value={blueStr}
            onChange={(e) => setBlueStr(e.target.value)}
            style={{ ...inputStyle, textAlign: 'left' }}
            aria-label="青色申告特別控除額"
          >
            <option value="0">なし (給与のみ)</option>
            <option value="100000">10万円</option>
            <option value="550000">55万円</option>
            <option value="650000">65万円 (e-Tax)</option>
          </select>
        </label>
        <label style={{ ...fieldRow, minHeight: 24 }}>
          <span>配偶者</span>
          <input
            type="checkbox"
            checked={hasSpouse}
            onChange={(e) => setHasSpouse(e.target.checked)}
            aria-label="配偶者の有無"
          />
        </label>
        {hasSpouse && (
          <>
            <label style={fieldRow}>
              <span>┗ 配偶者の合計所得 (年)</span>
              {/* type="number" だと「100万」を打ったとき欄が空のまま黙る (パス 374) —— 他の欄と同じ形にし、
                  読めない字は上の入力の確認が ⛔ で言う (パス 493k)。 */}
              <input
                type="text"
                inputMode="numeric"
                value={spouseIncomeStr}
                onChange={(e) => setSpouseIncomeStr(e.target.value)}
                style={inputStyle}
                aria-label="配偶者の合計所得金額"
              />
            </label>
            <label style={{ ...fieldRow, minHeight: 24 }}>
              <span>┗ 配偶者が70歳以上</span>
              <input
                type="checkbox"
                checked={spouseElderly}
                onChange={(e) => setSpouseElderly(e.target.checked)}
                aria-label="配偶者が70歳以上か"
              />
            </label>
          </>
        )}
      </div>

      <GuardSummary issues={issues} title="給与デザインの入力の確認" />

      {hasExtraDeduction && (
        <p style={{ fontSize: 12, color: 'var(--text-mute)', margin: '0 0 12px', lineHeight: 1.6 }}>
          適用した追加所得控除（両シナリオ共通・年額）: 扶養控除 所得税{' '}
          <strong>{yen(deductions.dependent.incomeTax)}</strong> / 住民税{' '}
          <strong>{yen(deductions.dependent.residentTax)}</strong>
          {deductions.blue > 0 && (
            <>
              {' '}＋ 青色申告特別控除 <strong>{yen(deductions.blue)}</strong>
            </>
          )}
          {deductions.spouse.incomeTax > 0 && (
            <>
              {' '}＋ 配偶者控除等 所得税 <strong>{yen(deductions.spouse.incomeTax)}</strong> / 住民税{' '}
              <strong>{yen(deductions.spouse.residentTax)}</strong>
            </>
          )}
          。額面が下がってもこれらの分だけ課税所得が圧縮され、税額がさらに減ります。
        </p>
      )}
      {deductions.blue > 0 && (
        <p style={{ fontSize: 11, color: 'var(--warning)', margin: '0 0 12px', lineHeight: 1.6 }}>
          ⚠ 青色申告特別控除は本来「事業所得・不動産所得」に対する控除で、給与所得には適用できません。
          給与のほかに青色申告する事業所得（副業・個人事業）があり、その所得から控除できる場合の概算として
          課税所得から差し引いています。給与のみの方は「なし」を選んでください。
        </p>
      )}

      {/* 結果ハイライト */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          gap: 8,
          marginBottom: 14,
        }}
      >
        <Stat label="従業員の実質手元残り 増" value={`+${yen(diff.employeeRealValue)}`} positive />
        <Stat label="会社の総コスト 削減" value={yen(diff.companyTotalCost)} positive={diff.companyTotalCost < 0} />
        <Stat label="本人 社保 削減" value={yen(diff.employeeSocialInsurance)} positive={diff.employeeSocialInsurance < 0} />
        <Stat label="本人 税 削減" value={yen(diff.tax)} positive={diff.tax < 0} />
      </div>

      {/* 比較表 */}
      <div style={{ overflowX: 'auto' }}>
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>項目</th>
              <th style={{ ...thStyle, textAlign: 'right' }}>① 通常給与</th>
              <th style={{ ...thStyle, textAlign: 'right' }}>② 福利厚生スキーム</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} style={r.hi ? { background: 'rgba(74,222,128,0.06)' } : undefined}>
                <td style={tdStyle}>{r.hi ? <strong>{r.label}</strong> : r.label}</td>
                <td style={{ ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{yen(r.a)}</td>
                <td style={{ ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: r.hi ? 'var(--success)' : undefined, fontWeight: r.hi ? 700 : undefined }}>{yen(r.b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 実務ドキュメント生成 (試算値と連動) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <button
          type="button"
          onClick={() => downloadMarkdown(employeeExplanationMarkdown(result), 'employee-explanation.md')}
        >
          📄 従業員向け説明資料 (Markdown)
        </button>
        <button
          type="button"
          onClick={() => downloadMarkdown(consentFormMarkdown(result), 'salary-change-consent.md')}
        >
          ✍ 給与変更 同意書 (Markdown)
        </button>
        <button
          type="button"
          onClick={() =>
            downloadMarkdown(
              welfareRegulationMarkdown({
                targetFreeCash: num(targetStr, 0),
                rentTotal: num(rentStr, 0),
                rentCompanyShare: num(rentCoStr, 0),
                mealTotal: num(mealStr, 0),
                mealCompanyShare: num(mealCoStr, 0),
                childcare: num(childcareStr, 0),
                ecPoints: num(ecStr, 0),
                withCare,
                dependents,
                blueDeduction: num(blueStr, 0),
              }),
              'welfare-regulation.md',
            )
          }
        >
          📐 福利厚生規程ひな形 (Markdown)
        </button>
      </div>

      <BenefitCatalogue />

      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.6 }}>
        ※ 概算であり税務助言ではありません。標準報酬月額の等級・自治体料率・各非課税要件
        （食事補助は本人が半額以上負担かつ会社負担が月
        {MEAL_SUBSIDY_TAX_FREE_LIMIT_YEN.toLocaleString('ja-JP')}円以下〈2026年4月1日施行〉、
        社宅は賃料相当額の徴収、
        EC ポイントは全社員一律のカフェテリア枠 等）の充足は税理士・社労士にご確認ください。
        基礎控除・社会保険料控除に加え、扶養控除・青色申告特別控除（事業所得がある場合）・
        配偶者控除／配偶者特別控除を反映できますが、生命保険料控除・地震保険料控除・
        医療費控除等は未反映の簡略モデルです。配偶者控除は本人の合計所得で段階的に減るため、
        通常シナリオの額面を基準に一度だけ判定し両シナリオへ同額を適用しています
        （スキーム側は額面が下がるので、実際の控除はこれ以上に不利にはなりません）。
      </p>
    </Section>
  );
}


/** 効き方の見出しと、なぜ分けるのかの一言。 */
const MECHANISM_VIEW: Record<BenefitMechanism, { title: string; note: string }> = {
  'employer-pension': {
    title: '会社が上乗せする（額面は下がらない）',
    note: '給与を減らさずに積み増す。従業員に課税されず、社会保険料の算定基礎にも含まれない。',
  },
  'salary-conversion': {
    title: '給与から振り替える（標準報酬月額が下がる）',
    note: '本人・会社とも社保と税が下がるが、将来の公的給付も同じだけ下がる。導入前に必ず説明すること。',
  },
  'in-kind': {
    title: '現物・手当として渡す（いま受け取る）',
    note: '要件を満たす範囲で非課税。超えた部分は給与として課税される。',
  },
};

const MECHANISM_ORDER: readonly BenefitMechanism[] = [
  'employer-pension',
  'salary-conversion',
  'in-kind',
];

/**
 * 会社負担で還元できる給付の一覧。
 *
 * **効き方ごとに分けて出す。** 同じ「会社負担」でも社会保険・所得税・
 * 受け取る時点が違い、特に給与振替には将来の給付が下がるという代償がある。
 * 並べて一括りにすると、その違いが読み手から消える。
 */
function BenefitCatalogue(): React.JSX.Element {
  const all = employerBenefits();
  return (
    <details style={{ marginTop: 14 }}>
      <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
        会社負担で従業員に還元できる給付（{all.length} 件・要件と出典つき）
      </summary>
      <div style={{ marginTop: 10 }}>
        {MECHANISM_ORDER.map((mechanism) => {
          const items = all.filter((b) => b.mechanism === mechanism);
          if (items.length === 0) return null;
          const view = MECHANISM_VIEW[mechanism];
          return (
            <div key={mechanism} style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 12, fontWeight: 600 }}>{view.title}</div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                {view.note}
              </div>
              {items.map((b) => (
                <div
                  key={b.id}
                  style={{
                    border: '1px solid var(--border, #333)',
                    borderRadius: 6,
                    padding: '8px 10px',
                    marginBottom: 8,
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 600 }}>{b.label}</div>
                  <div style={{ fontSize: 11, marginTop: 2 }}>{b.summary}</div>
                  <ul style={{ fontSize: 11, margin: '6px 0 0', paddingLeft: 18 }}>
                    {b.conditions.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                  {b.caveat !== null && (
                    <div
                      style={{
                        fontSize: 11,
                        color: 'var(--warning)',
                        marginTop: 6,
                        lineHeight: 1.6,
                      }}
                    >
                      ⚠ {b.caveat}
                    </div>
                  )}
                  <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 6 }}>
                    出典:{' '}
                    {b.sources.map((src, i) => {
                      /*
                       * **属性に入れるのは関門を通した文字列だけ** (パス 298)。
                       * 理由は `EligibilityChecker.tsx` の `safeSourceUrl` に
                       * 1 つだけ書いてある —— `onClick` の `preventDefault()` は
                       * `click` しか止めないので、中クリック / 「新しいタブで
                       * 開く」 / 「リンクをコピー」は素の属性を使う。
                       */
                      const safeUrl = externalUrlOrNull(src.url);
                      return (
                        <span key={src.url}>
                          {i > 0 && ' / '}
                          {safeUrl === null ? (
                            <span style={{ color: 'var(--warning)' }}>
                              ⚠ {src.label}（URL が http(s) ではないため開けません）
                            </span>
                          ) : (
                            <VettedLink href={safeUrl} style={{ color: 'inherit' }}>
                              {src.label}
                            </VettedLink>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </details>
  );
}
