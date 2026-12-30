/**
 * 可視化の動作確認用データセット (仮想データ)。
 *
 * ## なぜ仮想データを本体に置くのか
 *
 * チャートは「それらしい図」が出てしまうため、実データだけで検証すると
 * **壊れていても気づけない**。値が既知のデータを流し込んで、出てくる図が
 * 想定どおりかを目でも数値でも確かめられるようにしておく。
 *
 * ## 決定論であること
 *
 * `Math.random()` は使わない。このリポジトリは生成物のバイト一致を検証して
 * いる（`verify:graph`）ので、実行のたびに変わる値をモジュール初期化時に
 * 作ると再現性が壊れる。代わりに**線形合同法の擬似乱数**を固定シードで回す。
 * 同じシードなら何度実行しても同じ系列になる。
 */

import type { LineSeries, PieSlice, RadarSeries } from './charts';
import { linkedViews, type LinkedTable } from './linkedCharts';

/**
 * 線形合同法 (Numerical Recipes のパラメータ)。
 * 暗号用途ではない — 再現可能な「それらしいばらつき」を作るためだけのもの。
 */
export function seededRandom(seed: number): () => number {
  let state = Math.abs(Math.trunc(seed)) % 2147483647;
  if (state === 0) state = 1;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/**
 * 基準値のまわりを揺らした系列を作る。
 *
 * @param seed   固定シード (同じ値なら同じ系列)
 * @param length 長さ
 * @param base   中心値
 * @param swing  振れ幅 (base に対する比率, 0..1)
 * @param trend  1 期あたりの増加率 (0.02 なら +2%/期)
 */
export function syntheticSeries(
  seed: number,
  length: number,
  base: number,
  swing: number,
  trend = 0,
): number[] {
  const rand = seededRandom(seed);
  const out: number[] = [];
  for (let i = 0; i < length; i += 1) {
    const drift = base * trend * i;
    const noise = base * swing * (rand() * 2 - 1);
    out.push(Math.round((base + drift + noise) * 10) / 10);
  }
  return out;
}

export const MONTH_LABELS: readonly string[] = [
  '4月', '5月', '6月', '7月', '8月', '9月',
  '10月', '11月', '12月', '1月', '2月', '3月',
];

/**
 * 1 つの題材につき折れ線・円・レーダーの 3 形を揃えたデータセット。
 * 3 種すべてを同じ画面で試せるようにするための構造。
 */
export interface ChartDataset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** 折れ線用の系列。 */
  readonly line: readonly LineSeries[];
  /** 折れ線の横軸ラベル。 */
  readonly xLabels: readonly string[];
  /** 円グラフ用の内訳。 */
  readonly pie: readonly PieSlice[];
  /** レーダーの軸名。 */
  readonly radarAxes: readonly string[];
  /** レーダー用の系列 (値は radarAxes と同じ順・同じ長さ)。 */
  readonly radar: readonly RadarSeries[];
  /** 値の単位 (軸ラベルの補助表示用)。 */
  readonly unit: string;
  /**
   * 連携する図の表 (項目 × 時点)。持つ題材では、折れ線・円・レーダーもこの表から導く (`fromTable`)。
   * 持たない題材は、3 つの図が別々の見本を持つ (連携の面では「表がありません」と言う)。
   */
  readonly table?: LinkedTable;
}

/**
 * 表を 1 つ持つ題材を作る。折れ線・円・レーダーは、表のいちばん新しい時点から導く ——
 * 連携の面と 1 つずつの面が、同じ数を描く。
 */
export function fromTable(head: Pick<ChartDataset, 'id' | 'label' | 'description' | 'unit'>, table: LinkedTable): ChartDataset {
  const v = linkedViews(table);
  return { ...head, table, xLabels: table.cols, line: v.line, pie: v.pie, radarAxes: v.radarAxes, radar: v.radar };
}

/**
 * 動作確認用データセット。
 *
 * 題材はこのシステムが実際に扱う数値の型を代表させてある
 * (金額 / 件数 / 比率 / スコア)。**桁も符号も意図的にばらしてある** —
 * 大きい数と小さい数、正と負が混じったときに軸や 0 線が壊れないかを
 * 目で確かめられるようにするため。
 */
export const CHART_DATASETS: readonly ChartDataset[] = [
  fromTable(
    {
      id: 'channels',
      label: '売り先ごとの売上 (月次)',
      description: '5 つの売り先の月ごとの売上。1 つの表から、折れ線・棒・円・レーダーを同時に描く (連携の面)。',
      unit: '万円',
    },
    {
      rows: ['店頭', '通販', '卸売', '催事', '定期便'],
      cols: MONTH_LABELS,
      values: [
        syntheticSeries(711, 12, 420, 0.1, 0.01),
        syntheticSeries(712, 12, 260, 0.15, 0.04),
        syntheticSeries(713, 12, 180, 0.12, 0),
        syntheticSeries(714, 12, 60, 0.6, 0),
        syntheticSeries(715, 12, 90, 0.05, 0.03),
      ],
    },
  ),
  fromTable(
    {
      id: 'costs',
      label: '費用の内訳 (月次)',
      description: '5 つの費用の月ごとの額。どの費用が大きいか・いつ増えたかを、4 つの図で見比べる (連携の面)。',
      unit: '万円',
    },
    {
      rows: ['仕入', '人件費', '家賃', '広告', 'その他'],
      cols: MONTH_LABELS,
      values: [
        syntheticSeries(721, 12, 520, 0.1, 0.01),
        syntheticSeries(722, 12, 260, 0.04, 0.005),
        syntheticSeries(723, 12, 80, 0, 0),
        syntheticSeries(724, 12, 40, 0.7, 0),
        syntheticSeries(725, 12, 55, 0.3, 0),
      ],
    },
  ),
  {
    id: 'finance',
    label: '財務 (月次)',
    description: '売上・粗利・営業利益の月次推移。営業利益は赤字月を含むので 0 線の描画を確認できる。',
    unit: '万円',
    xLabels: MONTH_LABELS,
    line: [
      { label: '売上', values: syntheticSeries(101, 12, 1200, 0.12, 0.02) },
      { label: '粗利', values: syntheticSeries(202, 12, 480, 0.15, 0.02) },
      { label: '営業利益', values: syntheticSeries(303, 12, 60, 1.6, 0.03) },
    ],
    pie: [
      { label: '原価', value: 720 },
      { label: '人件費', value: 260 },
      { label: '販管費', value: 140 },
      { label: '営業利益', value: 80 },
    ],
    radarAxes: ['収益性', '安全性', '成長性', '効率性', '生産性'],
    radar: [
      { label: '自社', values: [62, 78, 55, 47, 68] },
      { label: '業界平均', values: [55, 60, 50, 58, 52] },
    ],
  },
  {
    id: 'knowledge',
    label: '知識コーパス',
    description: '検証済み知識の分野別件数と出典の充足度。件数は 4 桁で、金額と桁が違っても軸が潰れないかを見る。',
    unit: '件',
    xLabels: ['第1週', '第2週', '第3週', '第4週', '第5週', '第6週', '第7週', '第8週'],
    line: [
      { label: '学術', values: syntheticSeries(404, 8, 3500, 0.02, 0.005) },
      { label: 'コンプラ', values: syntheticSeries(505, 8, 390, 0.04, 0.01) },
      { label: '補助金', values: syntheticSeries(606, 8, 140, 0.06, 0.008) },
    ],
    pie: [
      { label: '学術', value: 3519 },
      { label: 'コンプライアンス', value: 393 },
      { label: '補助金', value: 140 },
      { label: '経済史', value: 86 },
      { label: '相談窓口', value: 3 },
    ],
    radarAxes: ['出典数', '権威出典', '鮮度', '一意性', 'リンク健全性'],
    radar: [
      { label: '現在', values: [88, 92, 75, 96, 70] },
      { label: '目標', values: [90, 95, 90, 98, 95] },
    ],
  },
  {
    id: 'quality',
    label: '品質ゲート',
    description: 'テスト数とゲート通過の推移。1 系列だけの円グラフ (100%) も含み、SVG の 360°円弧の扱いを確認できる。',
    unit: '件',
    xLabels: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'],
    line: [
      { label: 'テスト', values: [6473, 6575, 6633, 6748, 6791, 6791] },
      { label: '未解決の矛盾', values: [134, 100, 74, 47, 18, 18] },
    ],
    pie: [{ label: '通過したゲート', value: 16 }],
    radarAxes: ['型検査', '単体テスト', '変異テスト', '静的検査', '出典検証', 'E2E'],
    radar: [{ label: '達成度', values: [100, 100, 100, 100, 86, 92] }],
  },
  {
    id: 'edge',
    label: '境界値 (検証用)',
    description:
      '単一点・全値同一・負値のみの系列と、無視される 0 / 負の内訳。'
      + '図が壊れないことを確かめる（「データなし」そのものは次の『データなし (退化)』が出す）。',
    unit: '—',
    xLabels: ['a', 'b', 'c', 'd'],
    line: [
      { label: '全値同一', values: [50, 50, 50, 50] },
      { label: '単一点', values: [20] },
      { label: '負値のみ', values: [-10, -30, -20, -40] },
    ],
    pie: [
      { label: '正の値', value: 10 },
      { label: 'ゼロ (無視される)', value: 0 },
      { label: '負の値 (無視される)', value: -5 },
    ],
    radarAxes: ['軸1', '軸2', '軸3'],
    radar: [
      { label: '全ゼロ', values: [0, 0, 0] },
      { label: '値が足りない', values: [80] },
    ],
  },
  /*
   * **「データなし」を画面で出せる唯一のデータセット。** (2026-09-12 · パス 150)
   *
   * `components/Charts.tsx` の 3 つの `EmptyChart` (空の図を出さずに理由を書く枝) は
   * 2026-09-12 まで **1 度も描かれたことがなかった** —— 上の 4 つはどれも
   * 描ける値を持っており、この画面からその枝へ行く道が無かった。
   * `edge` の説明は「「データなし」を出せるかを確かめる」と書いていたが、
   * **実際には出していなかった** (実測。だから説明も直した)。
   *
   * 3 種それぞれの入口を 1 つずつ持たせてある:
   *   折れ線 → 描ける値が 1 つも無い系列 / 円 → 正の値が 1 つも無い内訳 /
   *   レーダー → 軸が 3 本に足りない
   */
  {
    id: 'nodata',
    label: 'データなし (退化)',
    description:
      '3 種すべてが「データなし」を出す入力。値の無い系列・正の値が 1 つも無い内訳・'
      + '軸が 2 本しかないレーダー。空の図ではなく理由が出ることを確かめられる。',
    unit: '—',
    xLabels: [],
    line: [{ label: '値の無い系列', values: [] }],
    pie: [
      { label: 'ゼロ', value: 0 },
      { label: '負の値', value: -5 },
    ],
    radarAxes: ['軸1', '軸2'],
    radar: [{ label: '軸が足りない', values: [1, 2] }],
  },
];

/**
 * id からデータセットを引く。未知の id なら null。
 *
 * `datasets` は既定で同梱の見本。画面が 0 件の枝を刷れるよう引数で受ける
 * (パス 150 —— `ChartsPage` の `datasets` prop から渡ってくる)。
 */
export function findDataset(
  id: string,
  datasets: readonly ChartDataset[] = CHART_DATASETS,
): ChartDataset | null {
  return datasets.find((d) => d.id === id) ?? null;
}

/**
 * 系列の色。**データセットの内容ではなく index で決める**ので、
 * 同じ位置の系列は常に同じ色になる (凡例と図の対応がぶれない)。
 */
export const SERIES_COLORS: readonly string[] = [
  '#4f9cf9',
  '#f2994a',
  '#27ae60',
  '#eb5757',
  '#9b51e0',
  '#00b8d9',
];

export function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length] ?? SERIES_COLORS[0]!;
}
