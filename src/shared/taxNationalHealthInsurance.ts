/**
 * 国民健康保険料 (国保) の概算算定 (純粋関数のみ、IO なし)。
 *
 * **重要 — これは概算であり税務助言ではありません。** 国民健康保険料の料率・
 * 均等割額・賦課限度額・軽減 (7/5/2割) は市区町村ごとに異なり毎年改定されます。
 * 正確な額は市区町村に確認してください。
 *
 * 自営業者・無職・退職者など、被用者保険 (厚生年金/健保) に加入しない人が対象。
 * 被用者保険の概算は別モジュール `taxSocialInsurance.ts` を参照 (国保とは別物)。
 *
 * 国保は次の 4 区分構成で、各区分に賦課限度額がある (令和8年度):
 * - 医療分 (基礎賦課額): 所得割 + 均等割 (+ 平等割)、限度額 67 万円。
 * - 後期高齢者支援金分: 所得割 + 均等割 (+ 平等割)、限度額 26 万円。
 * - 介護分 (40〜64 歳のみ): 所得割 + 均等割 (+ 平等割)、限度額 17 万円。
 * - 子ども・子育て支援金分 (令和8年度から): 所得割 + 均等割 (+ 平等割)、限度額 3 万円。
 *   18 歳到達年度の末日 (3 月 31 日) までの加入者は、この区分の均等割が全額軽減
 *   (0 円) になる (国の制度で一律)。その分は 18 歳以上の均等割に上乗せされる。
 *
 * 賦課基準額 = 総所得金額等 − 基礎控除 43 万円 (負なら 0) で、所得割は
 * この賦課基準額に各区分の所得割率を乗じて求める。
 *
 * 低所得世帯の軽減 (7/5/2 割) は `nhiReductionRatio` で判定し、均等割と平等割に
 * 当てる (所得割は軽減しない)。判定所得は総所得金額等から、65 歳以上の人の公的年金等に係る
 * 所得を 1 人あたり最大 15 万円引いた額 (`over65PensionIncomes` で渡す · 2026-12-21 に広島市・
 * 世田谷区・大阪市の公表資料で確かめた)。国保に入っていない世帯主の所得を含めるなど、
 * 市区町村がもう少し細かく扱う部分は扱わない。
 *
 * 未就学児の均等割の軽減 (2022 年度から・国の制度で一律): 未就学児にかかる医療分と後期高齢者支援金分の
 * 均等割を 5 割軽減する。7/5/2 割軽減の世帯は、軽減後の均等割をさらに 5 割軽減する
 * (2026-12-21 に大阪市・横浜市・世田谷区の公表資料で確かめた —— 横浜市: 7 割軽減の世帯で 8.5 割、
 * 5 割で 7.5 割、2 割で 6 割の減額)。`preschoolChildren` で渡す。
 *
 * 平等割の軽減 (特定世帯 · 2026-12-22 に足した): 家族が国保から後期高齢者医療へ移り、国保に残るのが 1 人だけに
 * なった世帯は、平等割が 5 年間は半額 (特定世帯)、その次の 3 年間は 4 分の 1 引き (特定継続世帯) になる。
 * 対象は介護分を除く 3 区分で、減らした後の平等割に 7/5/2 割軽減を当てる。北名古屋市・岩出市 (区分と年数) と
 * 小松島市 (重なるときの順) の公表資料の内容を検索の要約で確かめた (ページの本文はこの環境から開けていない)。
 *
 * **本モジュールでは扱わない**: 旧被扶養者減免・
 * 産前産後減免・非自発的失業者軽減などの各種減免措置。これらを適用すると
 * 実額はここでの概算より低くなる。
 */

import { yen } from './num';

/** 円未満を四捨五入。 */

// --- 賦課限度額・基礎控除の固定値 (令和8年度) --------------------------------
//
// 限度額は国民健康保険法施行令の上限 (令和8年度: 医療分 67 万・支援金分 26 万・
// 介護分 17 万・子ども・子育て支援金分 3 万)。2026-12-19 に特別区長会・文京区・
// 世田谷区の令和8年度の資料で確かめた (前年度は医療分 66 万)。
// リテラル自体を書き換える変異は「別の制度値を表す別関数」であり、本モジュール
// が表現する令和8年度の制度とは等価でない (テストは min(cap) の発動境界・基礎
// 控除後の賦課基準額を実値で pin しており、定数を経由した計算結果は撃墜される)。

/** 医療分 (基礎賦課額) の賦課限度額 (円/年)。 */
export const MEDICAL_CAP = 670_000;
/** 後期高齢者支援金分の賦課限度額 (円/年)。 */
export const SUPPORT_CAP = 260_000;
/** 介護分の賦課限度額 (円/年。40〜64 歳のみ)。 */
export const CARE_CAP = 170_000;
/** 子ども・子育て支援金分の賦課限度額 (円/年。令和8年度から)。 */
export const CHILD_SUPPORT_CAP = 30_000;
/** 国民健康保険料の基礎控除額 (賦課基準額の算定に用いる、円)。 */
export const NHI_BASIC_DEDUCTION = 430_000;

// --- 低所得世帯の軽減 (7/5/2 割) の判定基準 (令和8年度) ----------------------
//
// 国民健康保険法施行令第29条の7第5項の基準。令和8年度は 5 割軽減の 1 人あたり
// 31 万円・2 割軽減の 1 人あたり 57 万円 (令和7年度は 30.5 万円・56 万円)。
// 2026-12-19 に世田谷区・広島市の令和8年度の公表資料で確かめた。

/** 軽減判定の基礎額 (円)。7 割軽減はこの額以下 (+ 給与所得者等の加算)。 */
export const NHI_REDUCTION_BASE = 430_000;
/** 給与所得者等が 2 人以上のとき、1 人増えるごとに足す額 (円)。 */
export const NHI_REDUCTION_EARNER_ADD = 100_000;
/** 5 割軽減の、被保険者 1 人あたりに足す額 (円・令和8年度)。 */
export const NHI_REDUCTION_FIVE_PER_MEMBER = 310_000;
/** 2 割軽減の、被保険者 1 人あたりに足す額 (円・令和8年度)。 */
export const NHI_REDUCTION_TWO_PER_MEMBER = 570_000;

/**
 * 軽減判定で 65 歳以上の人の公的年金等に係る所得から引く額 (1 人あたりの上限・円)。
 * 設定画面の数値パラメータ (`nhi.pensionSpecialDeduction`) から上書きできる。
 */
export const NHI_PENSION_SPECIAL_DEDUCTION = 150_000;

/**
 * 軽減判定に使う所得 = 総所得金額等 − Σ min(65 歳以上の人ごとの公的年金所得, 引く額の上限)。
 * 年金所得は総所得金額等の一部なので、合計が総所得金額等を超えたら throw (読み違いを黙って 0 にしない)。
 */
export function nhiJudgmentIncome(
  totalIncome: number,
  over65PensionIncomes: readonly number[],
  specialDeduction: number = NHI_PENSION_SPECIAL_DEDUCTION,
): number {
  if (!Number.isFinite(totalIncome) || totalIncome < 0) {
    throw new Error(`nhiJudgmentIncome: totalIncome must be a finite number >= 0, got ${totalIncome}`);
  }
  if (!Number.isFinite(specialDeduction) || specialDeduction < 0) {
    throw new Error(`nhiJudgmentIncome: specialDeduction must be a finite number >= 0, got ${specialDeduction}`);
  }
  let pensionSum = 0;
  let deducted = 0;
  for (const p of over65PensionIncomes) {
    if (!Number.isFinite(p) || p < 0) {
      throw new Error(`nhiJudgmentIncome: over65PensionIncomes must be finite numbers >= 0, got ${p}`);
    }
    pensionSum += p;
    deducted += Math.min(p, specialDeduction);
  }
  if (pensionSum > totalIncome) {
    throw new Error(
      `nhiJudgmentIncome: over65PensionIncomes (${pensionSum}) must not exceed totalIncome (${totalIncome})`,
    );
  }
  return totalIncome - deducted;
}

/** 軽減判定の基準額。設定画面の数値パラメータから上書きできる。 */
export interface NhiReductionThresholds {
  readonly base: number;
  readonly earnerAdd: number;
  readonly fivePerMember: number;
  readonly twoPerMember: number;
}

/** 令和8年度の軽減判定の基準 (上の 4 定数をそのまま読む)。 */
export const DEFAULT_NHI_REDUCTION: NhiReductionThresholds = {
  base: NHI_REDUCTION_BASE,
  earnerAdd: NHI_REDUCTION_EARNER_ADD,
  fivePerMember: NHI_REDUCTION_FIVE_PER_MEMBER,
  twoPerMember: NHI_REDUCTION_TWO_PER_MEMBER,
};

/** 軽減の割合 (割)。0 は軽減なし。 */
export type NhiReduction = 0 | 2 | 5 | 7;

/** `nhiReductionRatio` の入力。 */
export interface NhiReductionInput {
  /** 世帯の総所得金額等 (円)。負・非有限は throw。 */
  readonly judgmentIncome: number;
  /** 国保の被保険者数 (1 以上の整数)。 */
  readonly members: number;
  /** 後期高齢者医療へ移った同じ世帯の人数 (特定同一世帯所属者。0 以上の整数)。省略時 0。 */
  readonly formerMembers?: number;
  /** 給与所得者等の数 (0 以上の整数)。2 人目から 1 人ごとに加算する。省略時 0。 */
  readonly earners?: number;
  /** 判定の基準額。省略時 `DEFAULT_NHI_REDUCTION`。 */
  readonly thresholds?: NhiReductionThresholds;
}

/**
 * 低所得世帯の軽減の割合を判定する (7 / 5 / 2 割、該当なしは 0)。
 *
 * - 7 割: 判定所得 ≦ 基礎額 + 加算
 * - 5 割: 判定所得 ≦ 基礎額 + 5 割の 1 人あたり × (被保険者数 + 特定同一世帯所属者数) + 加算
 * - 2 割: 判定所得 ≦ 基礎額 + 2 割の 1 人あたり × (被保険者数 + 特定同一世帯所属者数) + 加算
 * - 加算 = 給与所得者等の加算額 × max(給与所得者等の数 − 1, 0)
 *
 * 7 → 5 → 2 の順に当てて最初に満たした割合を返す (基準が逆に置かれても、
 * 軽い側へは倒れない)。
 *
 * **概算であり税務助言ではありません。** 判定は市区町村が前年の所得の申告に基づいて
 * 行い、所得を申告していないと軽減されません。
 */
export function nhiReductionRatio(input: NhiReductionInput): NhiReduction {
  const {
    judgmentIncome,
    members,
    formerMembers = 0,
    earners = 0,
    thresholds = DEFAULT_NHI_REDUCTION,
  } = input;
  if (!Number.isFinite(judgmentIncome) || judgmentIncome < 0) {
    throw new Error(`nhiReductionRatio: judgmentIncome must be a finite number >= 0, got ${judgmentIncome}`);
  }
  if (!Number.isInteger(members) || members < 1) {
    throw new Error(`nhiReductionRatio: members must be an integer >= 1, got ${members}`);
  }
  if (!Number.isInteger(formerMembers) || formerMembers < 0) {
    throw new Error(`nhiReductionRatio: formerMembers must be an integer >= 0, got ${formerMembers}`);
  }
  if (!Number.isInteger(earners) || earners < 0) {
    throw new Error(`nhiReductionRatio: earners must be an integer >= 0, got ${earners}`);
  }
  for (const [k, v] of Object.entries(thresholds)) {
    if (!Number.isFinite(v) || v < 0) {
      throw new Error(`nhiReductionRatio: thresholds.${k} must be a finite number >= 0, got ${v}`);
    }
  }
  const add = thresholds.earnerAdd * Math.max(earners - 1, 0);
  const heads = members + formerMembers;
  if (judgmentIncome <= thresholds.base + add) return 7;
  if (judgmentIncome <= thresholds.base + thresholds.fivePerMember * heads + add) return 5;
  if (judgmentIncome <= thresholds.base + thresholds.twoPerMember * heads + add) return 2;
  return 0;
}

/** 後期高齢者医療へ移ってからの期間 (平等割の軽減は最初の 5 年と、次の 3 年だけ)。 */
export type NhiTransferPhase = 'first5' | 'next3' | 'over8';

/** 平等割の軽減: なし / 半額 (特定世帯) / 4 分の 1 引き (特定継続世帯)。 */
export type NhiHouseholdRelief = 'none' | 'half' | 'quarter';

const RELIEF_BY_PHASE: Readonly<Record<NhiTransferPhase, NhiHouseholdRelief>> = { first5: 'half', next3: 'quarter', over8: 'none' };

/** 平等割を 4 分のいくつ残すか。 */
const HOUSEHOLD_QUARTERS: Readonly<Record<NhiHouseholdRelief, number>> = { none: 4, half: 2, quarter: 3 };

/** 平等割の軽減の判定。国保に残るのが 1 人だけで、後期高齢者医療へ移った家族がいる世帯が対象。 */
export function nhiHouseholdRelief(members: number, formerMembers: number, phase: NhiTransferPhase): NhiHouseholdRelief {
  return members === 1 && formerMembers > 0 ? RELIEF_BY_PHASE[phase] : 'none';
}

/** 軽減の割合に応じて、均等割と平等割だけを減らした料率を返す (所得割はそのまま)。 */
function reducedRate(rate: NhiComponentRate, reduction: NhiReduction, relief: NhiHouseholdRelief): NhiComponentRate {
  // 10 分の 1 単位の整数で掛ける (0.3 などの小数を経由すると 14,279.99… になる)。
  // 軽減なし (keep = 10) も同じ式を通す (分岐を置くと答えの変わらない変異が残る)。
  const keep = 10 - reduction;
  return {
    incomeRate: rate.incomeRate,
    perCapita: (rate.perCapita * keep) / 10,
    perHousehold: ((rate.perHousehold ?? 0) * HOUSEHOLD_QUARTERS[relief] * keep) / 40,
  };
}

/** 4 区分の賦課限度額 (円/年)。設定画面の数値パラメータから上書きできる。 */
export interface NhiCaps {
  readonly medical: number;
  readonly support: number;
  readonly care: number;
  readonly childSupport: number;
}

/** 令和8年度の賦課限度額 (上の 4 定数をそのまま読む)。 */
export const DEFAULT_NHI_CAPS: NhiCaps = {
  medical: MEDICAL_CAP,
  support: SUPPORT_CAP,
  care: CARE_CAP,
  childSupport: CHILD_SUPPORT_CAP,
};


/**
 * 1 区分 (医療分 / 支援金分 / 介護分 / 子ども・子育て支援金分) の料率設定。
 *
 * 所得割率は賦課基準額に乗じ、均等割額は加入者 1 人あたり、平等割額は 1 世帯
 * あたりに課される。平等割を採用しない自治体は `perHousehold` を省略 (= 0) する。
 */
export interface NhiComponentRate {
  /** 所得割率 (賦課基準額に乗じる。例: 0.0726 = 7.26%)。 */
  readonly incomeRate: number;
  /** 均等割額 (加入者 1 人あたり、円/年)。 */
  readonly perCapita: number;
  /** 平等割額 (1 世帯あたり、円/年)。省略時は 0 (平等割なしの自治体)。 */
  readonly perHousehold?: number;
}

/** 4 区分すべての料率設定。 */
export interface NhiRates {
  /** 医療分 (基礎賦課額)。 */
  readonly medical: NhiComponentRate;
  /** 後期高齢者支援金分。 */
  readonly support: NhiComponentRate;
  /** 介護分 (40〜64 歳のみ賦課)。 */
  readonly care: NhiComponentRate;
  /**
   * 子ども・子育て支援金分 (令和8年度から)。`perCapita` は **18 歳以上の加入者
   * 1 人あたり**の均等割 (18 歳未満の全額軽減分の上乗せを含む額)。
   */
  readonly childSupport: NhiComponentRate;
}

/**
 * 既定の料率テーブル = **令和8年度 特別区 (東京 23 区) の基準保険料率**。
 *
 * **重要 — これは概算であり税務助言ではありません。** 料率・均等割額・平等割額・
 * 賦課限度額・軽減 (7/5/2割) は市区町村ごとに異なり毎年改定されます。特別区でも
 * 区ごとの実際の率は基準と異なることがあります。正確な額は市区町村に確認して
 * ください。実際の自治体の値は `nationalHealthInsurance` の `rates` 引数で渡せます。
 *
 * 出典 (2026-12-19 に確認): 特別区長会「特別区の国民健康保険制度」・文京区
 * 「令和８年度特別区国民健康保険基準保険料率等の設定について」。
 * - 医療分 (基礎分): 所得割 7.51%・均等割 47,600 円
 * - 後期高齢者支援金分: 所得割 2.80%・均等割 17,600 円
 * - 介護分: 所得割 2.43%・均等割 17,800 円
 * - 子ども・子育て支援金分: 所得割 0.27%・均等割 1,800 円 + 18 歳以上の均等割
 *   73 円 = 18 歳以上 1 人 1,873 円 (18 歳未満は全額軽減で 0 円)
 * 特別区は平等割を採らないので `perHousehold` は持たない。
 */
// 変異は「別の自治体/年度の料率を表す別テーブル」であり制度的に等価でない。
// 所得割計算・min(cap)・加算・切捨ロジックは独自 rates を渡すテストで撃墜する。
export const DEFAULT_NHI_RATES: NhiRates = {
  medical: { incomeRate: 0.0751, perCapita: 47_600 },
  support: { incomeRate: 0.028, perCapita: 17_600 },
  care: { incomeRate: 0.0243, perCapita: 17_800 },
  childSupport: { incomeRate: 0.0027, perCapita: 1_873 },
};

/**
 * 賦課基準額を計算する = max(総所得金額等 − 基礎控除 43 万, 0)。
 *
 * **概算であり税務助言ではありません。** 賦課基準額の算定方法・基礎控除額は
 * 市区町村ごとに異なり毎年改定されます。正確な額は市区町村に確認してください。
 * 軽減・減免措置は本モジュールでは扱いません。
 *
 * @param totalIncome 総所得金額等 (円)。負・非有限は throw。
 * @param basicDeduction 基礎控除額 (円)。省略時 `NHI_BASIC_DEDUCTION`。負・非有限は throw。
 */
export function assessmentBase(totalIncome: number, basicDeduction: number = NHI_BASIC_DEDUCTION): number {
  if (!Number.isFinite(totalIncome) || totalIncome < 0) {
    throw new Error(`assessmentBase: totalIncome must be a finite number >= 0, got ${totalIncome}`);
  }
  if (!Number.isFinite(basicDeduction) || basicDeduction < 0) {
    throw new Error(`assessmentBase: basicDeduction must be a finite number >= 0, got ${basicDeduction}`);
  }
  return Math.max(0, totalIncome - basicDeduction);
}

/** `componentPremium` の入力。 */
export interface ComponentPremiumInput {
  /** 賦課基準額 (円)。`assessmentBase` の結果。 */
  readonly base: number;
  /** 均等割を課す人数 (0 以上の整数)。 */
  readonly members: number;
  /**
   * そのうち均等割を半分にする人数 (未就学児の均等割の 5 割軽減・0 以上 `members` 以下の整数)。省略時 0。
   */
  readonly halfMembers?: number;
  /** この区分の料率設定。 */
  readonly rate: NhiComponentRate;
  /** この区分の賦課限度額 (円)。 */
  readonly cap: number;
}

/**
 * 1 区分の保険料 = min(所得割 + 均等割 + 平等割, 賦課限度額) を計算する。
 *
 * - 所得割 = 賦課基準額 × 所得割率
 * - 均等割 = 均等割額 × 加入者数
 * - 平等割 = 平等割額 × 1 世帯 (`perHousehold` 省略時は 0)
 * - 合算後、賦課限度額で頭打ちし、最後に **100 円未満を切り捨てる**
 *   (多くの自治体の調定額の端数処理に倣う)。
 *
 * **概算であり税務助言ではありません。** 料率・均等割額・平等割額・賦課限度額・
 * 軽減措置は市区町村ごとに異なり毎年改定されます。正確な額は市区町村に確認すること。
 *
 * @param input 賦課基準額・加入者数・料率・限度額。
 */
export function componentPremium(input: ComponentPremiumInput): number {
  const { base, members, halfMembers = 0, rate, cap } = input;
  if (!Number.isFinite(base) || base < 0) {
    throw new Error(`componentPremium: base must be a finite number >= 0, got ${base}`);
  }
  if (!Number.isInteger(members) || members < 0) {
    throw new Error(`componentPremium: members must be an integer >= 0, got ${members}`);
  }
  if (!Number.isInteger(halfMembers) || halfMembers < 0 || halfMembers > members) {
    throw new Error(`componentPremium: halfMembers must be an integer in [0, members], got ${halfMembers}`);
  }
  if (!Number.isFinite(rate.incomeRate) || rate.incomeRate < 0) {
    throw new Error(`componentPremium: incomeRate must be a finite number >= 0, got ${rate.incomeRate}`);
  }
  if (!Number.isFinite(rate.perCapita) || rate.perCapita < 0) {
    throw new Error(`componentPremium: perCapita must be a finite number >= 0, got ${rate.perCapita}`);
  }
  const perHousehold = rate.perHousehold ?? 0;
  if (!Number.isFinite(perHousehold) || perHousehold < 0) {
    throw new Error(`componentPremium: perHousehold must be a finite number >= 0, got ${perHousehold}`);
  }
  if (!Number.isFinite(cap) || cap < 0) {
    throw new Error(`componentPremium: cap must be a finite number >= 0, got ${cap}`);
  }
  const incomeLevy = base * rate.incomeRate;
  const perCapitaLevy = rate.perCapita * (members - halfMembers / 2);
  const total = incomeLevy + perCapitaLevy + perHousehold;
  const capped = Math.min(total, cap);
  // 100 円未満を切り捨てる (自治体の調定額の端数処理に倣う)。
  return Math.floor(capped / 100) * 100;
}

/** `nationalHealthInsurance` の入力。 */
export interface NationalHealthInsuranceInput {
  /** 総所得金額等 (世帯の国保加入者合計、円)。負・非有限は throw。 */
  readonly totalIncome: number;
  /** 国保加入者数 (均等割の人数。1 以上の整数)。 */
  readonly members: number;
  /** 40〜64 歳 (介護分を賦課する) か。省略時 false (介護分 0)。 */
  readonly age40to64?: boolean;
  /**
   * 加入者のうち 18 歳到達年度の末日までの人数 (0 以上 `members` 以下の整数)。
   * 子ども・子育て支援金分の均等割だけが全額軽減される。省略時 0。
   */
  readonly childrenUnder18?: number;
  /**
   * そのうち小学校に入る前の人数 (0 以上 `childrenUnder18` 以下の整数)。医療分と後期高齢者支援金分の
   * 均等割を 5 割軽減する (7/5/2 割軽減の後に)。省略時 0。
   */
  readonly preschoolChildren?: number;
  /** 料率設定。省略時 `DEFAULT_NHI_RATES`。 */
  readonly rates?: NhiRates;
  /** 賦課限度額。省略時 `DEFAULT_NHI_CAPS`。 */
  readonly caps?: NhiCaps;
  /** 基礎控除額 (円)。省略時 `NHI_BASIC_DEDUCTION`。 */
  readonly basicDeduction?: number;
  /** 低所得世帯の軽減 (7/5/2 割) を当てるか。省略時 true。 */
  readonly lowIncomeReduction?: boolean;
  /** 給与所得者等の数 (軽減判定に使う。0 以上の整数)。省略時 0。 */
  readonly earners?: number;
  /** 後期高齢者医療へ移った同じ世帯の人数 (軽減判定と、平等割の軽減に使う)。省略時 0。 */
  readonly formerMembers?: number;
  /** 移ってからの期間 (平等割の軽減にだけ使う)。省略時は最初の 5 年。 */
  readonly transferPhase?: NhiTransferPhase;
  /** 軽減判定の基準額。省略時 `DEFAULT_NHI_REDUCTION`。 */
  readonly reductionThresholds?: NhiReductionThresholds;
  /** 65 歳以上の人ごとの公的年金等に係る所得 (軽減判定でだけ引く)。省略時なし。 */
  readonly over65PensionIncomes?: readonly number[];
  /** 軽減判定で年金所得から引く 1 人あたりの上限。省略時 `NHI_PENSION_SPECIAL_DEDUCTION`。 */
  readonly pensionSpecialDeduction?: number;
}

/** 国民健康保険料の内訳 (円/年)。 */
export interface NationalHealthInsuranceBreakdown {
  /** 医療分 (基礎賦課額)。 */
  readonly medical: number;
  /** 後期高齢者支援金分。 */
  readonly support: number;
  /** 介護分 (age40to64=false のときは 0)。 */
  readonly care: number;
  /** 子ども・子育て支援金分 (令和8年度から)。 */
  readonly childSupport: number;
  /** 4 区分の合計 (年額)。 */
  readonly total: number;
  /** 当てた低所得世帯の軽減の割合 (割。0 は軽減なし)。 */
  readonly reduction: NhiReduction;
  /** 当てた平等割の軽減 (特定世帯・特定継続世帯)。 */
  readonly householdRelief: NhiHouseholdRelief;
}

/**
 * 国民健康保険料 (年額) を 4 区分で概算し、内訳と合計を返す。
 *
 * 医療分・後期高齢者支援金分・子ども・子育て支援金分は常に賦課し、介護分は `age40to64=true` のときのみ
 * 賦課する (40 歳未満・65 歳以上は介護分 0)。各区分は賦課基準額に所得割率を
 * 乗じた所得割 + 均等割 + 平等割を賦課限度額で頭打ちして算定する。
 *
 * **重要 — これは概算であり税務助言ではありません。** 料率・均等割額・平等割額・
 * 賦課限度額・軽減 (7/5/2割) は市区町村ごとに異なり毎年改定されます。正確な額は
 * 市区町村に確認してください。低所得世帯の軽減 (7/5/2 割) は `lowIncomeReduction`
 * (既定 true) で均等割と平等割に当てる。旧被扶養者減免・産前産後減免等は扱いません。
 *
 * @param input 総所得金額等・加入者数・年齢区分・料率。
 */
export function nationalHealthInsurance(
  input: NationalHealthInsuranceInput,
): NationalHealthInsuranceBreakdown {
  const {
    totalIncome,
    members,
    age40to64 = false,
    childrenUnder18 = 0,
    preschoolChildren = 0,
    rates = DEFAULT_NHI_RATES,
    caps = DEFAULT_NHI_CAPS,
    basicDeduction = NHI_BASIC_DEDUCTION,
    lowIncomeReduction = true,
    earners = 0,
    formerMembers = 0,
    transferPhase = 'first5',
    reductionThresholds = DEFAULT_NHI_REDUCTION,
    over65PensionIncomes = [],
    pensionSpecialDeduction = NHI_PENSION_SPECIAL_DEDUCTION,
  } = input;
  // assessmentBase が totalIncome・basicDeduction の負/非有限を throw する。
  const base = assessmentBase(totalIncome, basicDeduction);
  // 判定は常に行い (入力の検査を省かない)、当てるかどうかだけを切り替える。
  // 加入者数 (1 以上の整数) は判定の側が検める —— 同じ検査を 2 度書かない。
  const judged = nhiReductionRatio({
    judgmentIncome: nhiJudgmentIncome(totalIncome, over65PensionIncomes, pensionSpecialDeduction),
    members,
    formerMembers,
    earners,
    thresholds: reductionThresholds,
  });
  if (!Number.isInteger(childrenUnder18) || childrenUnder18 < 0 || childrenUnder18 > members) {
    throw new Error(
      `nationalHealthInsurance: childrenUnder18 must be an integer in [0, members], got ${childrenUnder18}`,
    );
  }
  if (!Number.isInteger(preschoolChildren) || preschoolChildren < 0 || preschoolChildren > childrenUnder18) {
    throw new Error(
      `nationalHealthInsurance: preschoolChildren must be an integer in [0, childrenUnder18], got ${preschoolChildren}`,
    );
  }
  const reduction: NhiReduction = lowIncomeReduction ? judged : 0;
  const halfMembers = preschoolChildren;
  const householdRelief = nhiHouseholdRelief(members, formerMembers, transferPhase);
  const medical = componentPremium({ base, members, halfMembers, rate: reducedRate(rates.medical, reduction, householdRelief), cap: caps.medical });
  const support = componentPremium({ base, members, halfMembers, rate: reducedRate(rates.support, reduction, householdRelief), cap: caps.support });
  const care = age40to64
    ? componentPremium({ base, members, rate: reducedRate(rates.care, reduction, 'none'), cap: caps.care })
    : 0;
  const childSupport = componentPremium({
    base,
    members: members - childrenUnder18,
    rate: reducedRate(rates.childSupport, reduction, householdRelief),
    cap: caps.childSupport,
  });
  return {
    medical,
    support,
    care,
    childSupport,
    total: yen(medical + support + care + childSupport),
    reduction,
    householdRelief,
  };
}
