/**
 * 貸借対照表 (BS) ベースの財政状態指標 — 経営管理 (FP&A) の財務分析。
 *
 * 流動/固定の資産・負債と当期純利益から、自己資本比率・流動比率・当座比率・
 * ROA・ROE・固定比率を算出する純粋ロジック。BS は時点情報なので 1 レコード
 * (最新のみ) を `balance-sheet` コレクションに保存する。本モジュールは IO を
 * 持たない (呼び出し側が record store から渡す)。
 *
 * **重要 — これは概算の財務分析であり、財務助言ではありません。** しきい値は
 * 中小企業の一般的な目安で、業種・規模で適正値は異なります。
 */

import { isCalendarDateOrMonth } from '../../shared/isoDate';
import { latestRecord } from './latestRecord';
import { relationIssue } from './recordRelations';
import { readEntryNumber, type EntryNumber } from '../../shared/readNumeric';
import { isFiniteNumber } from '../../shared/num';

export const BALANCE_SHEET_COLLECTION = 'balance-sheet';

/**
 * 貸借対照表の入力 (円)。純資産は資産−負債で導出するため入力しない。
 *
 * ## 内数 5 欄は任意で、未入力は `undefined` —— 0 に倒さない (2026-09-07)
 *
 * 現預金・棚卸資産・売上債権・仕入債務・有利子負債は流動資産/流動負債の**内数**で、
 * 入力欄を空にしたまま保存できる。**`0` と `undefined` は別の意味である** ——
 * `0` は「現金商売なので売上債権は無い」という実測、`undefined` は「まだ入れて
 * いない」。以前はこの 2 つを入力の境界 (`parseBalanceSheet`) で 0 に潰していて、
 * 空欄のまま保存した控えが**最良の運転資金**を報告していた (実測 2026-09-07・
 * KPI 月商 400 万 × 3 か月):
 *
 * | 控えの状態 | 売上債権 | DSO | DIO | DPO | CCC |
 * | --- | --- | --- | --- | --- | --- |
 * | 4 欄を空欄で保存 (画面の既定) | 0 | 0 日 | 0 日 | 0 日 | **0 日** |
 * | 欄そのものが無い (古い版の控え) | 0 | 0 日 | 0 日 | 0 日 | **0 日** |
 * | 本当に 0 (現金商売) | 0 | 0 日 | 0 日 | 0 日 | **0 日** |
 * | 埋めてある | 200 万 | 60.8 日 | 60.8 日 | 68.4 日 | 53.2 日 |
 *
 * CCC 0 日は「即日回収・即日支払」で、`managementHighlights` は
 * 「仕入の支払より先に回収できています」と**良い所見**を出し、スコアカードの
 * 効率性にも満点近くで加点され、金融機関等へ出す書面の §5 にも印刷されていた。
 * 当座比率も同じ形で緩む (棚卸資産 0 → 当座比率 = 流動比率)。
 *
 * いまは未入力を `undefined` のまま通し、**読む側がそれぞれ「算定不能」を選ぶ**。
 * 0 を算定不能にしてはいけない —— 現金商売の DSO 0 日は正しく有用な数字である。
 */
/**
 * **保管値が数として読めなかった欄を、倒した先ごとに分ける** (2026-09-24 · パス 444)。
 *
 * 2 つに分かれているのは、**倒した先が違えば直す手も断りの文も違う**からである
 * (法則 `blank-states-its-reason`・原因を取り違えた断りは直す手ごと誤らせる · パス 388):
 *
 * - `zeroed` —— 必須の欄。**0 円として計算に入った**。自己資本比率・流動比率などは
 *   その前提の値で、実測では健全な会社が「自己資本比率 △100.0%」を名乗る。
 * - `missing` —— 任意の欄。**未入力として扱われた**。既存の 3 つの面
 *   (書面 §5 / 経営ハイライト / 経営サマリーの画面) はこれを「未入力のため」と述べており、
 *   **打ち込んだ利用者にとって偽**である。
 */
export interface UnreadableBalanceSheetFields {
  /** 必須の欄で読めなかった物の日本語ラベル —— **0 円として計算に入っている**。 */
  readonly zeroed: readonly string[];
  /** 任意の欄で読めなかった物の日本語ラベル —— **未入力として扱われている**。 */
  readonly missing: readonly string[];
}

/** 読めない欄が 1 つも無いときの値 (器を毎回作らない)。 */
export const NO_UNREADABLE_BS_FIELDS: UnreadableBalanceSheetFields = { zeroed: [], missing: [] };

export interface BalanceSheet extends Record<string, unknown> {
  /** 基準日ラベル (任意, 例 "2026-03-31")。 */
  readonly asOf: string;
  readonly currentAssets: number;
  /** 現預金 (流動資産の内数。資金ランウェイに使う)。任意 — 未入力は undefined。 */
  readonly cash?: number;
  /** 棚卸資産 (流動資産の内数。当座比率・CCC に使う)。任意 — 未入力は undefined。 */
  readonly inventory?: number;
  /** 売上債権 (流動資産の内数。CCC の DSO に使う)。任意 — 未入力は undefined。 */
  readonly accountsReceivable?: number;
  readonly fixedAssets: number;
  readonly currentLiabilities: number;
  /** 仕入債務 (流動負債の内数。CCC の DPO に使う)。任意 — 未入力は undefined。 */
  readonly accountsPayable?: number;
  readonly fixedLiabilities: number;
  /**
   * 有利子負債 (借入金・社債等。流動・固定負債の内数)。任意 — 未入力は undefined。
   * 有利子負債比率・ネットデットに使う。
   */
  readonly interestBearingDebt?: number;
  /** その年の経常利益 (損失はマイナス可)。決算ごとの経常利益率に使う。任意 — 未入力は undefined。 */
  readonly ordinaryProfit?: number;
  /** 当期純利益 (損失はマイナス可)。ROA・ROE に使う。 */
  readonly netIncome: number;
  /**
   * **保管値が数として読めず、倒した欄** (2026-09-24 · パス 444)。
   *
   * `normalizeBalanceSheet` **だけ**が立てる。手で組んだ控え (検査・見本) は保管値では
   * ないので持たない —— だから任意にしてある。
   */
  readonly unreadableFields?: UnreadableBalanceSheetFields;
}

/** BS から導出した財政状態指標。比率は算定不能なら null。 */
export interface BalanceSheetMetrics {
  readonly totalAssets: number;
  readonly totalLiabilities: number;
  /** 純資産 (自己資本) = 総資産 − 総負債。マイナスは債務超過。 */
  readonly netAssets: number;
  /** 自己資本比率 (%) = 純資産 ÷ 総資産。 */
  readonly equityRatioPct: number | null;
  /** 流動比率 (%) = 流動資産 ÷ 流動負債。200% 以上が目安。 */
  readonly currentRatioPct: number | null;
  /**
   * 当座比率 (%) = (流動資産 − 棚卸資産) ÷ 流動負債。100% 以上が目安。
   * **棚卸資産が未入力なら null** (0 と読むと流動比率と同じ値になってしまう)。
   */
  readonly quickRatioPct: number | null;
  /** 総資産利益率 ROA (%) = 当期純利益 ÷ 総資産。 */
  readonly roaPct: number | null;
  /** 自己資本利益率 ROE (%) = 当期純利益 ÷ 純資産 (純資産が正のときのみ)。 */
  readonly roePct: number | null;
  /** 固定比率 (%) = 固定資産 ÷ 純資産 (純資産が正のときのみ)。100% 以下が目安。 */
  readonly fixedRatioPct: number | null;
  /** 債務超過 (純資産がマイナス) か。 */
  readonly insolvent: boolean;
}

/** 検証 + coerce。資産・負債は 0 以上、当期純利益は損失も許容 (マイナス可)。 */
export function parseBalanceSheet(input: {
  asOf?: unknown;
  currentAssets?: unknown;
  cash?: unknown;
  inventory?: unknown;
  accountsReceivable?: unknown;
  fixedAssets?: unknown;
  currentLiabilities?: unknown;
  accountsPayable?: unknown;
  fixedLiabilities?: unknown;
  interestBearingDebt?: unknown;
  ordinaryProfit?: unknown;
  netIncome?: unknown;
}): BalanceSheet {
  /*
   * **読みは画面と同じ 1 つ** (`readEntryNumber` —— 2026-09-27 · パス 496)。それまでは
   * `Number()` で、`'1,000,000'` や全角の数字を「0 以上の数値で入力してください」と
   * **偽の理由で**断り、`'1e3'` / `'0x10'` を黙って別の数として保存し、**必須の欄の空欄を
   * 0 円**として記録していた —— 流動資産を空けた控えは純資産がその額だけ小さく出て、
   * 負債より資産が多い会社でも書面 §4 が「自己資本比率 △…（債務超過）」を刷りうる
   * (パス 444 と同じ出口へ、壊れた保存値ではなく**空欄から**届く道)。
   * 必須の欄の空欄は断る (0 なら 0 と打つ)。内数の任意欄の空欄は
   * 今までどおり「未入力」(`undefined`) として持つ。
   */
  const nonNegativeOf = (read: EntryNumber, label: string): number => {
    if (read.kind === 'blank') throw new Error(`${label}が未入力です（無いなら 0 と入力してください）`);
    if (read.kind === 'unreadable' || read.value < 0) throw new Error(`${label}は 0 以上の数値で入力してください`);
    return read.value;
  };
  const requireNonNegative = (v: unknown, label: string): number => nonNegativeOf(readEntryNumber(v), label);
  /**
   * 当期純利益 (損失はマイナスで打つ)。**空欄は断る** —— 2026-09-27 (パス 496) までは
   * `Number('') === 0` に任せて 0 とし、打っていない欄が「当期純利益 0」として
   * ROA / ROE の 0% になっていた (0 と「未入力」は別の事実)。
   */
  const finite = (v: unknown, label: string): number => {
    const read = readEntryNumber(v);
    if (read.kind === 'blank') throw new Error(`${label}が未入力です（損益が無いなら 0、損失ならマイナスで入力してください）`);
    if (read.kind === 'unreadable') throw new Error(`${label}は数値で入力してください`);
    return read.value;
  };
  /** 損失も打てる任意の欄。空欄は「未入力」のまま返す (理由は下の `optNonNeg` と同じ)。 */
  const optFinite = (v: unknown, label: string): number | undefined => (readEntryNumber(v).kind === 'blank' ? undefined : finite(v, label));
  const asOf = typeof input.asOf === 'string' ? input.asOf.trim() : '';
  // 基準日: 未入力 ('') は許す。書くなら暦に在る `YYYY-MM-DD` か `YYYY-MM` (パス 115 —— それまでは
  // 何も見ずに保存し、`2026/3/31` と書けば鮮度の判定 (`balanceSheetFreshness`) が黙って null になった)。
  if (asOf !== '' && !isCalendarDateOrMonth(asOf)) {
    throw new Error('基準日は暦に在る日付 (YYYY-MM-DD または YYYY-MM) で入力してください');
  }
  /**
   * 内数の任意欄。**空欄は `undefined` のまま返す** (0 に倒さない。理由は型の説明)。
   * 空欄 (空文字・空白だけ・欄が無い) の判定は `readEntryNumber` が持つ。
   */
  const optNonNeg = (v: unknown, label: string): number | undefined => {
    const read = readEntryNumber(v);
    return read.kind === 'blank' ? undefined : nonNegativeOf(read, label);
  };
  const currentAssets = requireNonNegative(input.currentAssets, '流動資産');
  const cash = optNonNeg(input.cash, '現預金');
  const inventory = optNonNeg(input.inventory, '棚卸資産');
  const accountsReceivable = optNonNeg(input.accountsReceivable, '売上債権');
  const currentLiabilities = requireNonNegative(input.currentLiabilities, '流動負債');
  const accountsPayable = optNonNeg(input.accountsPayable, '仕入債務');
  const fixedLiabilities = requireNonNegative(input.fixedLiabilities, '固定負債');
  const interestBearingDebt = optNonNeg(input.interestBearingDebt, '有利子負債');
  /*
   * 内数 ≦ 親項目は **台帳 1 つ** (`recordRelations.ts`) で持つ —— 復元の入口
   * (`COLLECTION_SHAPES`) が同じ関係を見る (パス 224)。
   * 2026-09-07 から 2026-09-14 まで、この 5 件はここだけに在り、復元は 0/5 しか
   * 見ていなかった: 当座比率 −800% と 債務償還年数 75 年 が銀行提出書面まで届く。
   *
   * `fixedAssets` / `netIncome` は**どの関係にも入らない**ので、関門を通った後に読む
   * (読む順序を変えると、両方が不正なときにどちらの文を出すかが変わる)。
   */
  const issue = relationIssue(BALANCE_SHEET_COLLECTION, {
    currentAssets, cash, inventory, accountsReceivable,
    currentLiabilities, accountsPayable, fixedLiabilities, interestBearingDebt,
  });
  if (issue !== null) throw new Error(issue);
  return {
    asOf,
    currentAssets,
    cash,
    inventory,
    accountsReceivable,
    fixedAssets: requireNonNegative(input.fixedAssets, '固定資産'),
    currentLiabilities,
    accountsPayable,
    fixedLiabilities,
    interestBearingDebt,
    ordinaryProfit: optFinite(input.ordinaryProfit, '経常利益'),
    netIncome: finite(input.netIncome, '当期純利益'),
  };
}

const pct = (numer: number, denom: number): number | null =>
  denom > 0 ? Math.round((numer / denom) * 1000) / 10 : null;

/**
 * **数の欄の表** —— `normalizeBalanceSheet` も「倒した欄」の報告も、ここ 1 つから導く。
 *
 * 2 つに分けて書くと、6 つ目の欄が足された日に**倒すのに報告しない欄**ができる
 * (その欄はどの面にも痕跡を残さない)。ラベルは画面・書面が使う日本語で、
 * 形の表 (`COLLECTION_SHAPES['balance-sheet']`) との過不足は census が両方向に留める。
 */
export const BS_NUMERIC_FIELDS: readonly { readonly key: string; readonly label: string; readonly required: boolean }[] = [
  { key: 'currentAssets', label: '流動資産', required: true },
  { key: 'cash', label: '現預金', required: false },
  { key: 'inventory', label: '棚卸資産', required: false },
  { key: 'accountsReceivable', label: '売上債権', required: false },
  { key: 'fixedAssets', label: '固定資産', required: true },
  { key: 'currentLiabilities', label: '流動負債', required: true },
  { key: 'accountsPayable', label: '仕入債務', required: false },
  { key: 'fixedLiabilities', label: '固定負債', required: true },
  { key: 'interestBearingDebt', label: '有利子負債', required: false },
  { key: 'ordinaryProfit', label: '経常利益', required: false },
  { key: 'netIncome', label: '当期純利益', required: true },
];

/** BS から財政状態指標を計算する。 */
/**
 * 保存された 1 件を `BalanceSheet` の形に整える (**読み取りの境界**)。
 *
 * なぜ要るか (2026-09-06): 復元の形の検査 (`data/collectionShapes.ts`) は
 * `balance-sheet` の `inventory` / `accountsReceivable` / `accountsPayable` /
 * `cash` / `interestBearingDebt` を**任意**にしている (前方互換)。型はこのうち
 * 前 3 つを**必須**と言っていたので、欄の無い控え (古い版・手で直した JSON・別の
 * 道具が書いた控え) が復元を通ると型が嘘になり、`computeBalanceSheetMetrics` の
 * 足し算が **NaN** になった。行き先は経営サマリーのタイルと**金融機関等へ出す書面**で、
 * 「¥NaN」や NaN の純資産が印刷される。
 *
 * 2026-09-07 に型を復元の形へ合わせ (内数 5 欄はすべて任意)、**未入力は `undefined`
 * のまま返す**ようにした。0 に倒すのは入力側と揃った約束だったが、その約束自体が
 * 「空欄」と「実測した 0」を潰していた (経緯は `BalanceSheet` の説明)。NaN は
 * 各指標が `undefined` を**算定不能**として扱うことで防ぐ —— 合計に混ぜない。
 *
 * **null は null のまま返す** (`balanceSheetOrNull`) —— 「まだ 1 件も入れていない」を
 * ゼロの貸借対照表に化けさせると、画面が「―」ではなく 0 円を断言してしまう。
 */
export function normalizeBalanceSheet(raw: unknown): BalanceSheet {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  // 有限の数か。**判定を 1 か所に置く** (必須の欄は 0 へ、任意の欄は「無い」へ倒す) ——
  // 述語は `shared/num.ts` の `isFiniteNumber` (型の絞り込みを伴う。`typeof` の写しは要らない)。
  const num = (v: unknown): number => (isFiniteNumber(v) ? v : 0);
  const opt = (v: unknown): number | undefined => (isFiniteNumber(v) ? v : undefined);
  return {
    asOf: typeof r.asOf === 'string' ? r.asOf : '',
    currentAssets: num(r.currentAssets),
    cash: opt(r.cash),
    inventory: opt(r.inventory),
    accountsReceivable: opt(r.accountsReceivable),
    fixedAssets: num(r.fixedAssets),
    currentLiabilities: num(r.currentLiabilities),
    accountsPayable: opt(r.accountsPayable),
    fixedLiabilities: num(r.fixedLiabilities),
    interestBearingDebt: opt(r.interestBearingDebt),
    ordinaryProfit: opt(r.ordinaryProfit),
    netIncome: num(r.netIncome),
    /*
     * **倒したことを名簿にする** (2026-09-24 · パス 444)。
     *
     * ここは型から読むので投げも連結もしないが、**倒した先を誰にも言わない**。
     * 実測 (直す前・健全な控え = 自己資本比率 33.3% / 流動比率 160.0% · 書面 §4):
     *
     * | 壊した欄 | 総資産 | 純資産 | 自己資本比率 | 流動比率 | 紙の但し書き |
     * | --- | ---: | ---: | ---: | ---: | --- |
     * | `currentAssets` (必須) | 4,000 | **△4,000** | **△100.0%** | **0.0%** | **無し** |
     * | `fixedAssets` (必須) | 8,000 | **0** | **0.0%** | 160.0% | **無し** |
     *
     * `'9000000'` / `{z:1}` / `[1]` / `true` / `null` の 5 形すべてで同じで、
     * **健全な会社の紙が「実質債務超過」を名乗る**。パス 443 と同じ家系で**向きが逆**
     * (あちらは 10 兆円の利益で過大に、こちらは債務超過で過小に見せる)。
     * どちらも「上記のとおり相違ありません。」と代表者名つきで金融機関へ出す紙である。
     *
     * 任意の欄は `undefined` へ倒れるので、既存の 3 つの面は**原因を取り違えて**
     * 「未入力のため」と述べる (実測: `inventory: '500'` → 書面 §5 と経営ハイライトと
     * 画面がそろって「貸借対照表の棚卸資産が未入力のため」)。打ち込んだ利用者にとって
     * 偽であり、しかも経営ハイライトは「KPI ページの貸借対照表に入力してください」と
     * **直す手まで名指しする** (パス 388 の形)。
     *
     * **行ごとは落とさない** —— 貸借対照表は 1 件しか無いので、落とすと紙全体が
     * 「未入力」になる。倒したうえで**倒した欄と倒した先を名乗る**のが
     * パス 227 (`defaultBandNote`) と同じ形である。
     */
    unreadableFields: unreadableOf(r, isFiniteNumber),
  };
}

/** 読めなかった欄を、倒した先ごとに分ける (`normalizeBalanceSheet` の私有の助け)。 */
function unreadableOf(
  r: Record<string, unknown>,
  isFiniteNumber: (v: unknown) => boolean,
): UnreadableBalanceSheetFields {
  const zeroed: string[] = [];
  const missing: string[] = [];
  for (const f of BS_NUMERIC_FIELDS) {
    // **未入力は読めなかったのではない。** 欄そのものが無い控え (前方互換) は
    // ここに数えない —— 数えると「入力してください」しか言えない利用者に
    // 「読めません」と言うことになる。
    if (r[f.key] === undefined || isFiniteNumber(r[f.key])) continue;
    (f.required ? zeroed : missing).push(f.label);
  }
  return { zeroed, missing };
}

/** 読めない欄が 1 つでも在るか。 */
export function hasUnreadableBalanceSheetFields(
  u: UnreadableBalanceSheetFields | undefined,
): u is UnreadableBalanceSheetFields {
  return u !== undefined && (u.zeroed.length > 0 || u.missing.length > 0);
}

/**
 * 倒した欄を述べる 1 文 (**画面向け** —— 逃げ口を名指しする)。倒していなければ `null`。
 *
 * 逃げ口は設定の点検パネル —— 数でない値は形の表 (`balance-sheet` の `num`) が拒むので
 * そこが見つける (パス 443 の金額の断りと同じ判断。**一覧の × ではない** ——
 * 貸借対照表を行ごと消す口は画面に無く、消せるのは点検パネルだけである)。
 */
export function unreadableBalanceSheetNote(u: UnreadableBalanceSheetFields | undefined): string | null {
  const body = unreadableBalanceSheetBody(u);
  return body === null
    ? null
    : `${body}古い版で入った控えの可能性があります（設定の「形式の合わないレコード」から消せます）。`;
}

/** 同じことを、相手に渡る書面・レポート向けの 1 文で (逃げ口はこの紙の読み手の話ではない)。 */
export function unreadableBalanceSheetSheetNote(u: UnreadableBalanceSheetFields | undefined): string | null {
  return unreadableBalanceSheetBody(u);
}

/**
 * **倒した先ごとに言い分ける** —— 0 円として計算に入った欄と、未入力として扱われた欄。
 *
 * 1 文に畳むと「0 円として計算しています」が任意の欄にも掛かって読め、
 * 利用者は「当座比率が変なのは 0 を入れたからだ」と読む (実際は算定していない)。
 */
function unreadableBalanceSheetBody(u: UnreadableBalanceSheetFields | undefined): string | null {
  if (!hasUnreadableBalanceSheetFields(u)) return null;
  const said: string[] = [];
  if (u.zeroed.length > 0) {
    said.push(
      `貸借対照表の${u.zeroed.join('・')}が数として読めないため 0 円として計算しています。自己資本比率・流動比率などはその前提の値です。`,
    );
  }
  if (u.missing.length > 0) {
    said.push(
      `貸借対照表の${u.missing.join('・')}が数として読めないため未入力として扱っています（0 円としては扱っていません）。`,
    );
  }
  return said.join('');
}

/**
 * 運転資本の「溜まりが無い」理由を、**未入力**と**読めない**に分ける。
 *
 * 書面 §5・経営ハイライト・経営サマリーの画面はどれも `missingStocks` を
 * 「未入力のため」と述べていた。打ち込んだ値が読めないだけの利用者にとっては偽で、
 * しかも直す手が違う (入力 / 点検パネルで消す)。**名簿は 1 つ、文は面ごと**なので、
 * ここが返すのは分けた名前だけである。
 */
export function splitMissingStocks(
  stocks: readonly string[],
  u: UnreadableBalanceSheetFields | undefined,
): { readonly blank: readonly string[]; readonly unreadable: readonly string[] } {
  const bad = (u ?? NO_UNREADABLE_BS_FIELDS).missing;
  return {
    blank: stocks.filter((x) => !bad.includes(x)),
    unreadable: stocks.filter((x) => bad.includes(x)),
  };
}

/**
 * **その欄 1 つが「読めなかった」側か** (鍵で問う · 2026-09-24 · パス 445)。
 *
 * `splitMissingStocks` は上流 (`computeCashConversionCycle`) が**ラベルの一覧**で
 * 返すので一覧を分ける。一方 KPI ページの貸借対照表パネルは**欄そのもの**
 * (有利子負債 / 現預金) を名指しするので、鍵で問える方が良い —— 画面が
 * 「有利子負債」という綴りを持たずに済み、ラベルを表で直した日に追随する。
 *
 * **判定は 1 つ** —— どちらも `BS_NUMERIC_FIELDS` の同じ行と `u.missing` を見る
 * (検査が 2 つの口の答えが揃うことを全欄で留める)。必須の欄は `missing` に
 * 入らない (0 円として計算に入る) ので、鍵で問うても false になる —— それが正しい:
 * 必須の欄は「算定していない」のではなく「0 として算定した」である。
 */
export function unreadableBalanceSheetField(
  key: string,
  u: UnreadableBalanceSheetFields | undefined,
): boolean {
  if (u === undefined) return false;
  const field = BS_NUMERIC_FIELDS.find((f) => f.key === key);
  return field !== undefined && u.missing.includes(field.label);
}

/**
 * **ネットデットが算定できない理由を、原因ごとに述べる** (2026-09-24 · パス 445)。
 *
 * KPI ページの貸借対照表パネルはそれまで `interestBearingDebtUnentered` /
 * `cashUnentered` をそのまま「未入力のため」と読み、末尾で
 * **「借入が無いなら 0 と入力してください」と直す手まで名指し**していた。
 * ところが 2 つの旗は `=== undefined` なので、**打ち込んだ値が数として読めなかった控え**
 * でも真になる (パス 444 の `missing` に入る側)。実測 (直す前): 有利子負債に
 * 10 進の文字列を入れた控えと、欄そのものが無い控えで**この文は 1 字も違わなかった**。
 *
 * 打ち込んだ利用者にとって偽であるうえ、その直す手は**事態を悪くする** ——
 * 「0 と入力してください」に従うと 5,000,000 が 0 に置き換わり、ネットデットが
 * 「—」から**確信のある誤った数**に変わる (パス 388 の家系)。しかも同じ文が
 * 「0 と「未入力」は別の事実として扱います」と**自分で名乗っていた**:
 * 2 つを分けると称しながら、3 つ目をその片方へ畳んでいた。
 *
 * ★ **何が算定できないかは欠けた欄で決まり、原因では決まらない** ——
 *   有利子負債が無ければ有利子負債比率も落ちる。だから止まる物の名前は
 *   2 つの文で共有し、分けるのは**原因と直す手**だけにする。
 * ★ **文はここに置く** —— 画面 (`.tsx`) は変異検査の母集団の外なので、
 *   そこで組むと「どちらの文が出るか」を誰も測らない (パス 386 と同じ判断)。
 */
export function netDebtUnavailableNote(
  insights: Pick<BalanceSheetInsights, 'interestBearingDebtUnentered' | 'cashUnentered'>,
  u: UnreadableBalanceSheetFields | undefined,
): string | null {
  const blank: string[] = [];
  const unreadable: string[] = [];
  for (const [key, label] of NET_DEBT_INPUTS) {
    if (!(key === 'cash' ? insights.cashUnentered : insights.interestBearingDebtUnentered)) continue;
    (unreadableBalanceSheetField(key, u) ? unreadable : blank).push(label);
  }
  if (blank.length === 0 && unreadable.length === 0) return null;
  const stopped = insights.interestBearingDebtUnentered
    ? 'ネットデット・有利子負債比率・実質債務超過の判定'
    : 'ネットデットと実質債務超過の判定';
  const said: string[] = [];
  if (blank.length > 0) {
    said.push(
      `${blank.join('と')}が未入力のため、${stopped}は算定していません。借入が無いなら 0 と入力してください（0 と「未入力」は別の事実として扱います）。`,
    );
  }
  if (unreadable.length > 0) {
    said.push(
      `${unreadable.join('と')}が数として読めないため、${stopped}は算定していません。打ち込んだ値は残っていますが数として読めないので、設定の「形式の合わないレコード」から消して入れ直してください。`,
    );
  }
  return said.join('');
}

/**
 * ネットデットの材料 2 欄 (鍵とラベル)。**ラベルは表から引く** ——
 * ここで綴りを書くと `BS_NUMERIC_FIELDS` のラベルを直した日に食い違う。
 */
const NET_DEBT_INPUTS: readonly (readonly [key: 'interestBearingDebt' | 'cash', label: string])[] = (
  ['interestBearingDebt', 'cash'] as const
).map((key) => [key, BS_NUMERIC_FIELDS.find((f) => f.key === key)?.label ?? key] as const);

/** 控えが無ければ null、在れば整えて返す (未入力とゼロを混ぜない)。 */
export function balanceSheetOrNull(raw: unknown): BalanceSheet | null {
  return raw === null || raw === undefined ? null : normalizeBalanceSheet(raw);
}

export function computeBalanceSheetMetrics(bs: BalanceSheet): BalanceSheetMetrics {
  const totalAssets = bs.currentAssets + bs.fixedAssets;
  const totalLiabilities = bs.currentLiabilities + bs.fixedLiabilities;
  const netAssets = totalAssets - totalLiabilities;
  return {
    totalAssets,
    totalLiabilities,
    netAssets,
    equityRatioPct: pct(netAssets, totalAssets),
    currentRatioPct: pct(bs.currentAssets, bs.currentLiabilities),
    // 棚卸資産が未入力なら**算定不能**。0 に倒すと当座比率が流動比率と同じ値を
    // 名乗る —— より厳しいはずの指標が緩い側の数字になる (空欄で保存した控えでは必ず)。
    // 棚卸資産が流動資産を**超える**記録も算定不能 —— 2 つの門 (画面・復元) より前に
    // 保存された控えは残りうるので、ここでも受ける (パス 224)。倒さず null にするのは
    // 「当座比率 −800%」という**在り得ない数字が銀行提出書面に刷られていた**ため。
    quickRatioPct:
      bs.inventory === undefined || bs.inventory > bs.currentAssets
        ? null
        : pct(bs.currentAssets - bs.inventory, bs.currentLiabilities),
    roaPct: pct(bs.netIncome, totalAssets),
    // pct は denom>0 のときだけ値を返し、それ以外は null。netAssets<=0 は pct 側で
    // null になるため外側の `netAssets > 0 ?` ガードは冗長 (削除して equivalent mutant を排除)。
    roePct: pct(bs.netIncome, netAssets),
    fixedRatioPct: pct(bs.fixedAssets, netAssets),
    insolvent: netAssets < 0,
  };
}

// ===========================================================================
// round 74: 貸借対照表の精緻化 (加算的) — 既存式・既存テスト期待値は不変。
// 運転資本 / 自己資本健全度 / 負債構成 / 流動性段階 / 純資産の質 を追加。
// すべて純粋関数。分母 0・負・非有限は null / 専用ラベルでガードする。
// **重要 — 概算の財務分析であり財務助言ではありません。** しきい値は中小企業の
// 一般的な目安で、業種・規模により適正値は異なります。
// ===========================================================================

/** 自己資本健全度の区分。 */
export type EquityHealthGrade =
  | 'excellent' // 自己資本比率 50% 以上
  | 'good' // 30% 以上 50% 未満
  | 'adequate' // 10% 以上 30% 未満
  | 'thin' // 0% 超 10% 未満
  | 'insolvent'; // 0% 以下 (債務超過)

/** 流動性 3 指標の総合段階。 */
export type LiquidityStage =
  | 'strong' // 当座比率 100% 以上 (即時の支払余力が十分)
  | 'sound' // 流動比率 100% 以上 (当座比率 100% 未満、または棚卸資産が未入力で当座比率が算定不能)
  | 'tight' // 流動比率 100% 未満
  | 'unknown'; // 流動負債 0 などで算定不能

/** 純資産の質。 */
export type NetAssetQuality =
  | 'sound' // 純資産が正
  | 'breakeven' // 純資産がちょうど 0
  | 'insolvent'; // 純資産が負 (債務超過)

/** round 74 で追加する精緻化指標 (BS の深掘り)。比率は %、金額は円。 */
export interface BalanceSheetInsights {
  /** 運転資本 = 流動資産 − 流動負債 (円。常に算定可。負は資金繰り注意)。 */
  readonly workingCapital: number;
  /** 運転資本比率 (%) = 運転資本 ÷ 流動資産 (流動資産 0 なら null)。 */
  readonly workingCapitalRatioPct: number | null;
  /** 自己資本健全度の区分 (自己資本比率ベース)。 */
  readonly equityHealth: EquityHealthGrade;
  /** 固定長期適合率 (%) = 固定資産 ÷ (純資産 + 固定負債)。100% 以下が目安。分母 0/負なら null。 */
  readonly fixedLongTermFitPct: number | null;
  /**
   * 有利子負債比率 (%) = 有利子負債 ÷ 総資産。
   * **有利子負債が未入力なら null** (「借入依存ゼロ」と言わない)。総資産 0 でも null。
   */
  readonly interestBearingDebtRatioPct: number | null;
  /** 負債比率 / D/E レシオ (%) = 総負債 ÷ 純資産 (純資産が正のときのみ)。 */
  readonly debtToEquityPct: number | null;
  /**
   * ネットデット = 有利子負債 − 現預金 (円。負は実質無借金=ネットキャッシュ)。
   * **有利子負債と現預金の両方が入っているときだけ算定する** —— 片方でも欠けると
   * 差は決まらない (0 に倒すと「実質無借金」という都合の良い答えが必ず出る)。
   */
  readonly netDebt: number | null;
  /** ネットキャッシュ (ネットデットが 0 以下) か。算定不能なら null。 */
  readonly netCashPositive: boolean | null;
  /** 流動性段階の総合判定。 */
  readonly liquidityStage: LiquidityStage;
  /** 純資産の質。 */
  readonly netAssetQuality: NetAssetQuality;
  /**
   * 実質債務超過 (純資産は正だが、有利子負債が現預金 + 換金性の高い資産を上回り
   * 純資産を食い潰している懸念) フラグ。ここでは「純資産が正かつネットデットが
   * 純資産を超える」を簡易シグナルとする (概算)。
   * **ネットデットが算定できなければ null** —— 「懸念なし」と言わない。
   */
  readonly substantiveInsolvencyRisk: boolean | null;
  /** 有利子負債が未入力か (上の 3 欄が null になっている理由を画面が言うため)。 */
  readonly interestBearingDebtUnentered: boolean;
  /** 現預金が未入力か (ネットデットが null になるもう 1 つの理由)。 */
  readonly cashUnentered: boolean;
}

/**
 * 自己資本健全度を純資産・総資産から判定する。
 * 純資産 0 以下 (債務超過) は insolvent。純資産が正のとき総資産は必ず正なので
 * (純資産 = 総資産 − 総負債、総負債 ≥ 0)、自己資本比率の除算は安全。
 * それ以外は自己資本比率 = 純資産 ÷ 総資産 (%) の区分で判定する。
 */
function classifyEquityHealth(netAssets: number, totalAssets: number): EquityHealthGrade {
  if (netAssets <= 0) return 'insolvent';
  const ratio = (netAssets / totalAssets) * 100;
  if (ratio >= 50) return 'excellent';
  if (ratio >= 30) return 'good';
  if (ratio >= 10) return 'adequate';
  return 'thin';
}

/**
 * 流動性段階を判定する。流動負債 0 は unknown。当座資産 (流動資産 − 棚卸資産) が
 * 流動負債以上なら strong、流動資産が流動負債以上なら sound、それ未満は tight。
 * (当座比率 100% 以上 → strong / 流動比率 100% 以上 → sound と等価。)
 *
 * **棚卸資産が未入力なら `strong` は主張しない。** 0 に倒すと当座資産 = 流動資産
 * になり、流動比率 100% 以上のすべての会社が最良の段階を名乗る。一方 `tight`
 * (流動比率 100% 未満) は棚卸資産に依らず判る —— 都合の悪い側の判定は落とさない。
 */
function classifyLiquidityStage(
  currentAssets: number,
  inventory: number | undefined,
  currentLiabilities: number,
): LiquidityStage {
  if (currentLiabilities <= 0) return 'unknown';
  // `inventory !== undefined` は**実行時には冗長** —— `currentAssets - undefined` は
  // NaN で、`NaN >= n` は常に false なので外しても振る舞いは変わらない (等価変異)。
  // 型検査が `number - undefined` を許さないので残している。意図は下の説明のとおり。
  // Stryker disable next-line ConditionalExpression: NaN >= n は常に false なので実行時は等価 (型検査のために残す)
  if (inventory !== undefined && currentAssets - inventory >= currentLiabilities) return 'strong';
  if (currentAssets >= currentLiabilities) return 'sound';
  return 'tight';
}

/** 純資産額から質を判定する。 */
function classifyNetAssetQuality(netAssets: number): NetAssetQuality {
  if (netAssets > 0) return 'sound';
  if (netAssets < 0) return 'insolvent';
  return 'breakeven';
}

/**
 * BS から round 74 の精緻化指標を計算する。既存の computeBalanceSheetMetrics は
 * 変更せず、本関数で追加の深掘り分析を返す (加算的)。
 */
/**
 * **⚠ 2026-09-07 時点で production の呼び出しは 0 件。配線する前に下を読むこと。**
 *
 * この関数と `BalanceSheetInsights` の 10 欄は、**検査からしか呼ばれていない**
 * (実測: production 0 件 / `__tests__/balanceSheet.test.ts` から 39 か所)。
 * `balanceSheet.ts` は `stryker.config.json` の `mutate` に載っているので、
 * ## 配線した (2026-09-10) —— 申し送りの 2 つを先に済ませてから
 *
 * それまでこの 101 行は**検査からしか呼ばれていなかった** (production の呼び出し 0 件)。
 * `mutate` 台帳に載っているので変異体は 100% のスコアに算入され、**利用者が届かない
 * 範囲を測って「守られている」ように見せている**状態だった (無言の pragma と同じ形)。
 *
 * 配線の前に、当時の注記が挙げていた「今のまま出すと嘘になる欄」を両方とも直した:
 *
 * 1. **入力欄を足した。** `interestBearingDebt` は `BalanceSheet` の任意欄なのに
 *    **入力欄がどの画面にも無かった** (`kessanImport` が読む口だけが在った)。
 *    KPI の貸借対照表フォームに「有利子負債」を足した。
 * 2. **未入力を 0 に倒すのをやめた。** `?? 0` は「未入力」を「借入なし」に畳むので、
 *    そのまま表示すると**どの利用者にも同じ、都合の良い答え**が出ていた:
 *
 * | 欄 | 入力が無いと必ずこうなっていた | 読まれ方 | 今 |
 * | --- | --- | --- | --- |
 * | `netDebt` | `0 − 現預金` = 負 | 実質無借金 | `null` |
 * | `netCashPositive` | 常に `true` | 「借入より現預金が多い」 | `null` |
 * | `substantiveInsolvencyRisk` | 常に `false` | 「実質債務超過の懸念なし」 | `null` |
 * | `interestBearingDebtRatioPct` | 常に 0% | 「借入依存ゼロ」 | `null` |
 *
 * 同じ規則の実例は `src/shared/balanceSheetFreshness.ts`「測れないときに『新しい』と
 * 言わない」と `kpiActuals.ts` の安全余裕率。**本当に借入が無い事業者は 0 と入力する** ——
 * 「0 と入力した」と「入力していない」は別の事実である (現預金・棚卸資産と同じ約束)。
 */
export function computeBalanceSheetInsights(bs: BalanceSheet): BalanceSheetInsights {
  const base = computeBalanceSheetMetrics(bs);
  const debt = bs.interestBearingDebt;
  const cash = bs.cash;

  const workingCapital = bs.currentAssets - bs.currentLiabilities;
  const longTermCapital = base.netAssets + bs.fixedLiabilities;
  // **片方でも欠けたら差は決まらない。** 0 に倒すと「実質無借金」が必ず出る。
  const netDebt = debt === undefined || cash === undefined ? null : debt - cash;

  return {
    workingCapital,
    workingCapitalRatioPct: pct(workingCapital, bs.currentAssets),
    equityHealth: classifyEquityHealth(base.netAssets, base.totalAssets),
    fixedLongTermFitPct: pct(bs.fixedAssets, longTermCapital),
    interestBearingDebtRatioPct: debt === undefined ? null : pct(debt, base.totalAssets),
    debtToEquityPct: pct(base.totalLiabilities, base.netAssets),
    netDebt,
    netCashPositive: netDebt === null ? null : netDebt <= 0,
    liquidityStage: classifyLiquidityStage(bs.currentAssets, bs.inventory, bs.currentLiabilities),
    netAssetQuality: classifyNetAssetQuality(base.netAssets),
    // 純資産が正 (sound) かつ ネットデットが純資産を上回る → 実質的な財務リスクシグナル。
    // ネットデットが算定できなければ「懸念なし」ではなく「分からない」。
    substantiveInsolvencyRisk: netDebt === null ? null : base.netAssets > 0 && netDebt > base.netAssets,
    interestBearingDebtUnentered: debt === undefined,
    cashUnentered: cash === undefined,
  };
}

/**
 * 基準日の新しさ (`balanceSheetFreshness`) は `src/shared/balanceSheetFreshness.ts`
 * に置いてある —— `src/shared/parameters.ts` の台帳が既定値を**写さずに参照**する
 * ために shared 側でなければならない (`shared` は `shared` しか import できない)。
 * 純粋な日付の算術なので両ビルドで同じ物を読む。
 */
export {
  BALANCE_SHEET_STALE_AFTER_MONTHS,
  balanceSheetFreshness,
  type BalanceSheetFreshness,
} from '../../shared/balanceSheetFreshness';

// --- どの貸借対照表を「現在」と呼ぶか (パス 127) -----------------------------------------

/**
 * **貸借対照表は基準日で並ぶ。入力した順ではない。** 以前は `latestRecord` (createdAt = 最後に
 * 入力した 1 件) を「最新の BS」としていたので、新しい基準日の控えを先に入れ、比較のために古い
 * 基準日の控えを後から入れると、経営サマリー (`financialPosition`)・金融機関等提出用の書面 §4
 * 「財政状態（貸借対照表 基準日現在）」・計算書類と資金繰り表の取り込みが**古い方**を「現在」と
 * して使った。画面はどの控えを使っているかを言わず、消せるのは最後に入力した 1 件だけだった。
 *
 * 順序: 基準日 (`YYYY-MM-DD` / `YYYY-MM` の文字列比較 —— 同じ月の日付と月は接頭辞で並び、差が
 * 付かなければ入力順) の新しい方 → 同じなら後に入力した方。基準日の無い控えは最下位。
 * `latestRecord` は「入力した順に意味がある」設定の類 (しきい値・提出者情報) に残す。
 */
export interface BalanceSheetRecordLike {
  readonly id: string;
  readonly createdAt: number;
  readonly data: { readonly asOf?: unknown };
}

/** 基準日の順序鍵 (前後の空白を落とす。文字列でなければ空 = 基準日なし)。 */
export function balanceSheetAsOfKey(asOf: unknown): string {
  return typeof asOf === 'string' ? asOf.trim() : '';
}

/**
 * 「現在」として使う順に並べる比較 (先頭が現在)。基準日の新しい方 → 同じなら後に入力した方。
 * `Array.prototype.sort` にそのまま渡せる (負なら a が先)。
 *
 * 基準日の鍵は `YYYY-MM-DD` / `YYYY-MM` / 空 (基準日なし) で、文字列の大小がそのまま
 * 時系列である。**空はどの文字列より小さい**ので「基準日なしは最下位」も同じ比較で
 * 出る —— 2026-09-30 (パス 501) までは空と同値を別に見る `newerAsOf` を挟んでいたが、
 * その 3 つの判定はどれも `a > b` と同じ答えしか出さず (変異検査で 8 件の等価変異)、消した。
 */
export function compareBalanceSheetRecords(a: BalanceSheetRecordLike, b: BalanceSheetRecordLike): number {
  const ka = balanceSheetAsOfKey(a.data.asOf);
  const kb = balanceSheetAsOfKey(b.data.asOf);
  if (ka > kb) return -1;
  if (kb > ka) return 1;
  return b.createdAt - a.createdAt;
}

/** 「現在」として使う控え (無ければ null)。 */
export function currentBalanceSheet<R extends BalanceSheetRecordLike>(records: readonly R[]): R | null {
  let best: R | null = null;
  for (const r of records) {
    if (best === null || compareBalanceSheetRecords(r, best) < 0) best = r;
  }
  return best;
}

const asOfLabel = (r: BalanceSheetRecordLike): string => {
  const k = balanceSheetAsOfKey(r.data.asOf);
  return k === '' ? '基準日なし' : `基準日 ${k}`;
};

/**
 * 使っている控えが最後に入力した控えと違うときの注記 (どれを使っているかを画面が言う)。
 * 同じ控えか、控えが無ければ null。
 */
export function balanceSheetChoiceNote<R extends BalanceSheetRecordLike>(records: readonly R[], chosen: R | null): string | null {
  if (chosen === null) return null;
  const lastEntered = latestRecord(records);
  if (lastEntered === null || lastEntered.id === chosen.id) return null;
  return `最後に入力した貸借対照表（${asOfLabel(lastEntered)}）より新しい基準日の控え（${asOfLabel(chosen)}）があるので、そちらを「現在」として経営サマリー・書面・計算書類に使っています。古い方を消すか、基準日を直してください。`;
}
