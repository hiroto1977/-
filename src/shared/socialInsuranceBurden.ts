/**
 * 社会保険料を「誰が払うか」で 3 つに分けて並べる (純粋関数のみ · 2026-12-19 ·
 * 利用者の依頼「会社負担分、個人負担分、個人事業者負担分を個別に整理して動く様にして」)。
 *
 * - 会社負担: 会社員・役員を雇う会社が払う分 (厚生年金・健康保険・子ども・子育て支援金の半分と、
 *   雇用保険の事業主分・労災保険・子ども・子育て拠出金・一般拠出金)。
 * - 個人負担 (会社員・役員): 給与から天引きされる本人の分。
 * - 個人事業者負担: 自営業・フリーランスが自分で全額払う国民健康保険料と国民年金保険料。
 *
 * 計算はしない —— 税務ページの ⑬ 国保・⑭ 国民年金・⑮ 社会保険料の結果を受け取って並べるだけ
 * (同じ数を 2 か所で計算すると食い違うので、計算は 1 か所に置く)。入力が読めずに計算できなかった
 * 結果は `null` で受け取り、その立場のまとめは理由つきで「出せない」と言う。
 */
import type { SocialInsuranceSplit } from './payroll';
import type { NationalHealthInsuranceBreakdown } from './taxNationalHealthInsurance';
import type { NationalPensionPremiumBreakdown } from './taxNationalPension';

/** 誰が払うか。 */
export type BurdenKey = 'company' | 'employee' | 'selfEmployed';

/** 1 行 (項目と年額)。 */
export interface BurdenRow {
  readonly label: string;
  readonly amount: number;
}

/** 1 つの立場のまとめ。 */
export type BurdenView =
  | {
      readonly key: BurdenKey;
      readonly title: string;
      readonly ok: true;
      readonly rows: readonly BurdenRow[];
      /** 年額の合計。 */
      readonly total: number;
      /** 月あたり (年額 ÷ 12・円未満四捨五入)。 */
      readonly monthly: number;
      /** どの欄から来た数か・何が入っていないか。 */
      readonly note: string;
    }
  | {
      readonly key: BurdenKey;
      readonly title: string;
      readonly ok: false;
      /** 出せない理由。 */
      readonly reason: string;
    };

/** 3 つの立場の名前 (画面の切り替えの札)。 */
export const BURDEN_TITLES: Readonly<Record<BurdenKey, string>> = {
  company: '会社負担',
  employee: '個人負担 (会社員・役員)',
  selfEmployed: '個人事業者負担',
};

function view(key: BurdenKey, rows: readonly BurdenRow[], note: string): BurdenView {
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  return { key, title: BURDEN_TITLES[key], ok: true, rows, total, monthly: Math.round(total / 12), note };
}

function refused(key: BurdenKey, reason: string): BurdenView {
  return { key, title: BURDEN_TITLES[key], ok: false, reason };
}

/**
 * 3 つの立場のまとめを組む。
 *
 * @param split ⑮ の結果 (読めなかったら null)
 * @param nhi ⑬ の結果 (読めなかったら null)
 * @param pension ⑭ の結果 (読めなかったら null)
 */
export function burdenViews(
  split: SocialInsuranceSplit | null,
  nhi: NationalHealthInsuranceBreakdown | null,
  pension: NationalPensionPremiumBreakdown | null,
): readonly BurdenView[] {
  const company: BurdenView = split
    ? view(
        'company',
        [
          { label: '厚生年金保険料 (半分)', amount: split.employer.pension },
          { label: '健康保険料 (半分)', amount: split.employer.health },
          { label: '子ども・子育て支援金 (半分)', amount: split.employer.childSupport },
          { label: '雇用保険料 (事業主分)', amount: split.employer.employment },
          { label: '労災保険料 (全額)', amount: split.employer.workersAccident },
          { label: '子ども・子育て拠出金 (全額)', amount: split.employer.childCare },
          { label: '一般拠出金 (全額)', amount: split.employer.asbestosLevy },
        ],
        '⑮ の月給・賞与・業種で計算した、1 人を雇うと会社が払う額です。給与とは別にかかる費用 (法定福利費) です。',
      )
    : refused('company', '⑮ の入力が読めないため、計算していません。');
  const employee: BurdenView = split
    ? view(
        'employee',
        [
          { label: '厚生年金保険料 (半分)', amount: split.employee.pension },
          { label: '健康保険料 (半分)', amount: split.employee.health },
          { label: '子ども・子育て支援金 (半分)', amount: split.employee.childSupport },
          { label: '雇用保険料 (本人分)', amount: split.employee.employment },
        ],
        '⑮ の月給・賞与で計算した、給与から天引きされる本人の額です。労災保険料と拠出金は本人は払いません。',
      )
    : refused('employee', '⑮ の入力が読めないため、計算していません。');
  const selfEmployed: BurdenView =
    nhi && pension
      ? view(
          'selfEmployed',
          [
            { label: '国民健康保険料 (医療分)', amount: nhi.medical },
            { label: '国民健康保険料 (後期高齢者支援金分)', amount: nhi.support },
            { label: '国民健康保険料 (介護分)', amount: nhi.care },
            { label: '国民健康保険料 (子ども・子育て支援金分)', amount: nhi.childSupport },
            { label: '国民年金保険料 (定額)', amount: pension.basePremium },
            { label: '付加保険料', amount: pension.additionalPremium },
          ],
          '⑬ 国民健康保険と ⑭ 国民年金で計算した、自営業・フリーランスが自分で全額払う額です。会社負担のような半分の負担はありません。国民年金は 1 人分 (家族の分は人数分かかります)。雇用保険・労災保険には原則入れません。',
        )
      : refused(
          'selfEmployed',
          !nhi && !pension
            ? '⑬ と ⑭ の入力が読めないため、計算していません。'
            : !nhi
              ? '⑬ の入力が読めないため、計算していません。'
              : '⑭ の入力が読めないため、計算していません。',
        );
  return [company, employee, selfEmployed];
}
