/**
 * 画面の中の「面」(上のボタンで切り替える表示) の台帳 (2026-12-08)。
 *
 * コンシェルジュが「カカオはどこ？」に答えるには、サイドバーの画面の名前だけでは足りない ——
 * カカオ・クラフトチョコは「水耕栽培・養蜂・養殖」の画面の中の 4 つ目の面で、サイドバーには出ない。
 * 面の名前と、利用者がその面を探すときに使いそうな語をここに 1 か所で持ち、画面 (ボタンの文字) と
 * コンシェルジュ (`appKnowledge.ts`) の両方がこれを読む —— 書き写すと片方だけが古びる。
 */

import type { ServiceId } from '../../shared/serviceId';
import { DOCSTUDIO_VIEWS } from './docstudioViews';

/** 画面の中の面 1 つ。 */
export interface ScreenView {
  /** 面の鍵 (画面の state と移動の指示 `NavigationIntent.view` が使う)。 */
  readonly key: string;
  /** ボタンに出る名前。 */
  readonly label: string;
  /** 利用者がこの面を探すときに使いそうな語 (名前に無い物)。 */
  readonly keywords: readonly string[];
}

/** 水耕栽培・養蜂・養殖の画面の 4 つの面 (カカオ・クラフトチョコは 2026-12-08)。 */
export const FARM_VIEWS: readonly ScreenView[] = Object.freeze([
  { key: 'hydroponics', label: '水耕栽培', keywords: ['水耕', '養液', '電気伝導度', 'レタス', '葉物', '野菜'] },
  { key: 'beekeeping', label: '養蜂', keywords: ['はちみつ', '蜂蜜', 'ミツバチ', '蜜蜂', '巣箱'] },
  { key: 'aquaculture', label: '養殖 (海水魚・淡水魚)', keywords: ['養殖', '海水魚', '淡水魚', '魚', 'えび', '水槽'] },
  {
    key: 'chocolate',
    label: 'カカオ・クラフトチョコ',
    keywords: ['カカオ', 'チョコ', 'ボンボン', 'バニラ', 'ハリナシバチ', '海塩', 'エディブルフラワー', '食べられる花', 'いちご', '苺'],
  },
]);

/**
 * 経営サマリーの「今月の見通し」の 3 つの面 (2026-12-12 · 利用者の依頼「UI や UX がスッキリするように」)。
 * 前は 3 つの枠を縦に並べ、スマホでは「経営サマリー」の本体が 2.7 枚目まで下がっていた。
 */
/** 今月の見通しの面の鍵 (「今やること」が経営サマリーを開くときに名指す)。 */
export type OverviewViewKey = 'goal' | 'month-close' | 'deadlines';

export const OVERVIEW_VIEWS: readonly (ScreenView & { readonly key: OverviewViewKey })[] = Object.freeze([
  { key: 'goal', label: '粗利の目標', keywords: ['目標', '粗利', '見込み', 'ペース'] },
  { key: 'month-close', label: '月の締め', keywords: ['締め', '月次', '締める'] },
  { key: 'deadlines', label: '期限のカレンダー', keywords: ['期限', '申告', '納付', '届出', 'カレンダー'] },
]);

/**
 * 税金・社会保険の画面の 4 つの面 (2026-12-12 · 利用者の依頼「UI や UX がスッキリするように」)。
 * 前は 19 の試算と案内を縦に並べ、スマホで約 23 枚あった。秒単位の帯と入力の確認は面の外 (上) に置く。
 */
export type TaxViewKey = 'income' | 'other-income' | 'consumption' | 'consumption-refund' | 'assets' | 'trade' | 'saving' | 'welfare';

export const TAX_VIEWS: readonly (ScreenView & { readonly key: TaxViewKey })[] = Object.freeze([
  { key: 'income', label: '所得税・住民税', keywords: ['手取り', '年収', '住宅ローン控除', '医療費', '扶養'] },
  { key: 'other-income', label: '退職金・譲渡・年金ほか', keywords: ['退職金', '一時所得', '譲渡', 'ふるさと納税', '配当', '年金', '国民健康保険', '国保', '国民年金', '社会保険料', '厚生年金', '健康保険', '労災保険', '傷病手当金', '会社負担', '個人事業者'] },
  { key: 'consumption', label: '消費税', keywords: ['インボイス', '簡易課税', '2割特例', '仕入控除'] },
  // 納付・還付の金額と時期は 2026-12-15 に消費税の面から分けた (面がスマホで約 3.7 画面分あり、
  // その 4 割 (約 1.5 画面) がこの欄だった)。
  { key: 'consumption-refund', label: '消費税の納付・還付', keywords: ['還付', '中間申告', '納付期限'] },
  { key: 'assets', label: '不動産・資産', keywords: ['固定資産税', '不動産取得税', '登録免許税', '印紙'] },
  // 貿易は 2026-12-14 に不動産の面から分けた (1 つの面がスマホで約 4.9 画面分あった —— 不動産 2.4 + 貿易 2.5)。
  { key: 'trade', label: '貿易', keywords: ['関税', '輸入', '輸出', '付加価値税'] },
  { key: 'saving', label: '節税・申告', keywords: ['節税', 'チェックリスト', 'e-Tax', '国税庁'] },
  // 給与デザイン / 福利厚生の試算は 2026-12-15 に節税・申告の面から分けた (面がスマホで約 4.0 画面分あり、
  // その 4 割強 (約 1.7 画面) がこの試算だった)。
  { key: 'welfare', label: '給与・福利厚生', keywords: ['福利厚生', '食事補助', '社宅', '給与デザイン'] },
]);

/**
 * 食品の製造販売・飲食店の画面の 4 つの面 (2026-12-13 · 利用者の依頼「これらの事業をアプリに入れ、その事業に必要と
 * 思われる機能を作って」)。
 */
export type FoodViewKey = 'recipe' | 'purchases' | 'labeling' | 'hygiene' | 'permits' | 'purpose';

export const FOOD_VIEWS: readonly (ScreenView & { readonly key: FoodViewKey })[] = Object.freeze([
  { key: 'recipe', label: 'レシピ原価', keywords: ['原価', '原価率', '材料', '仕入れ', '弁当', '惣菜', 'パン', 'ケーキ', '菓子'] },
  // 食材の仕入れは 2026-12-15 に足した (仕入れの記録と月の合計・レシピの材料へ写す)。
  { key: 'purchases', label: '食材の仕入れ', keywords: ['仕入れ', '仕入れ先', '食材', '仕入れ値'] },
  // 食品表示は 2026-12-15 に足した (アレルギー表示と栄養成分表示 —— 確証済みの事実 2 件を引く)。
  { key: 'labeling', label: '食品表示', keywords: ['アレルギー', 'アレルゲン', '特定原材料', '栄養成分', '食塩相当量', 'カシューナッツ'] },
  { key: 'hygiene', label: '衛生管理の記録', keywords: ['衛生', 'HACCP', '温度', '冷蔵庫', '冷凍庫', '手洗い'] },
  { key: 'permits', label: '許可・届出', keywords: ['営業許可', '保健所', '食品衛生責任者', '期限', '更新'] },
  { key: 'purpose', label: '定款の事業目的', keywords: ['定款', '事業目的', '飲食店の経営', '喫茶店'] },
]);

/**
 * 品の原価と仕入れの画面の 2 つの面 (2026-12-16 · 食品の画面の「レシピ原価」「食材の仕入れ」と同じ記録を、
 * 業種に依らない言葉で出す)。
 */
export type ProductCostViewKey = 'cost' | 'purchases';

export const PRODUCT_COST_VIEWS: readonly (ScreenView & { readonly key: ProductCostViewKey })[] = Object.freeze([
  { key: 'cost', label: '品の原価', keywords: ['原価', '原価率', '粗利', '材料', '部品', '売値'] },
  { key: 'purchases', label: '仕入れの記録', keywords: ['仕入れ', '仕入れ先', '商品', '部品'] },
]);

/**
 * 設定の画面の 5 つの面 (2026-12-13 · 利用者の依頼「機能の統合及びスリム化」)。
 * 前は 17 の欄を縦に並べていた。セキュリティの断りは面の外 (上) に置く。
 */
export type SettingsViewKey = 'look' | 'data' | 'parameters' | 'keys' | 'vault';

export const SETTINGS_VIEWS: readonly (ScreenView & { readonly key: SettingsViewKey })[] = Object.freeze([
  { key: 'look', label: '見た目・接続状況', keywords: ['デザイン', '配色', 'ダーク', 'ライセンス', '招待コード'] },
  { key: 'data', label: 'データの守り', keywords: ['バックアップ', '復元', '暗号化', '控え', 'クラウド'] },
  { key: 'parameters', label: '数値パラメータ', keywords: ['法定値', 'しきい値', '税率', '前提'] },
  { key: 'keys', label: '接続の鍵・ネットワーク', keywords: ['API キー', 'トークン', 'プロキシ', 'グーグル', '更新の確認'] },
  { key: 'vault', label: '保管庫', keywords: ['マスターパスワード', 'パスワードの変更', 'ロック', 'すべてのデータを削除'] },
]);

/**
 * 不動産投資の画面の 4 つの面 (2026-12-13 · 利用者の依頼「機能の統合及びスリム化」)。
 * 前は 10 の欄を縦に並べ、スマホで約 12 枚あった。
 */
export type RealEstateViewKey = 'portfolio' | 'analysis' | 'site' | 'water';

export const REAL_ESTATE_VIEWS: readonly (ScreenView & { readonly key: RealEstateViewKey })[] = Object.freeze([
  { key: 'portfolio', label: '保有物件', keywords: ['物件', '家賃', '入居率', 'キャッシュフロー', '表面利回り'] },
  { key: 'analysis', label: '投資の試算', keywords: ['レバレッジ', 'イールドギャップ', '返済余力', '正味現在価値', '内部収益率', '減価償却'] },
  { key: 'site', label: '敷地プランナー', keywords: ['建ぺい率', '容積率', '用途地域', '前面道路', '作業場'] },
  { key: 'water', label: '水循環・省エネ', keywords: ['水収支', '逆浸透', '排水', '硝化', '省エネ'] },
]);

/**
 * 資金調達レーダーの画面の 4 つの面 (2026-12-13 · 利用者の依頼「オススメで」—— 全画面をスマホの幅で測り直すと、
 * いちばん長いのはこの画面で約 8.7 枚あった。サマリー・制度の判定・申請書類の下書き・グラフ 7 つ・案件一覧を縦に並べていた)。
 */
export type FundingViewKey = 'summary' | 'eligibility' | 'draft' | 'charts';

export const FUNDING_VIEWS: readonly (ScreenView & { readonly key: FundingViewKey })[] = Object.freeze([
  { key: 'summary', label: 'サマリー', keywords: ['確定額', '手残り', '案件一覧', '特定収入'] },
  { key: 'eligibility', label: '使える制度', keywords: ['制度の判定', '年齢', '事業形態'] },
  { key: 'draft', label: '申請書類の下書き', keywords: ['申請書類', '下書き', '補助金', '助成金'] },
  { key: 'charts', label: 'グラフ・見通し', keywords: ['レーダーチャート', '折れ線グラフ', '円グラフ', 'ランウェイ', 'シナリオ'] },
]);

/**
 * コネクターの画面の 4 つの面 (2026-12-13 · 利用者の依頼「マージして進めて」—— 測り直すと資金調達レーダーの次に長く、
 * 約 8.1 枚あった。ドライラン・無料コネクター一覧・実行結果・要認証コネクター・プラグイン・接続口 (MCP) を縦に並べていた)。
 * 概要 (3 つの数) は面の外 (上) に置く。
 */
export type ConnectorsViewKey = 'free' | 'auth' | 'plugins' | 'mcp';

export const CONNECTORS_VIEWS: readonly (ScreenView & { readonly key: ConnectorsViewKey })[] = Object.freeze([
  { key: 'free', label: '無料コネクター', keywords: ['ドライラン', '実行', '実行結果', 'ストレージ', 'ライブラリ'] },
  { key: 'auth', label: '要認証コネクター', keywords: ['外部サービス連携', '認証'] },
  { key: 'plugins', label: 'プラグイン', keywords: ['プラグイン', '手順'] },
  { key: 'mcp', label: 'AI エージェント連携', keywords: ['MCP', '接続口', 'エージェント'] },
]);

/**
 * 事業ダッシュボードの画面の 3 つの面 (2026-12-13 · 利用者の依頼「終わったらマージして進めて」—— スマホの幅で約 5.3 枚あった。
 * 全社合算・自動販売機・事業別カード 10 枚・書き出し・AI 経営アドバイザー・横断の重要指標を縦に並べていた)。
 * 左の絞り込みの列は面の外 (どの面でも使える —— 事業を選ぶと事業の一覧の面へ移る)。
 */
export type BusinessViewKey = 'units' | 'vending' | 'advisor';

export const BUSINESS_VIEWS: readonly (ScreenView & { readonly key: BusinessViewKey })[] = Object.freeze([
  { key: 'units', label: '事業の一覧', keywords: ['全社合算', '事業別カード', '並び順', '詳細ビュー'] },
  { key: 'vending', label: '自動販売機・無人販売', keywords: ['自販機', '自動販売機', '無人販売', '無人店舗'] },
  { key: 'advisor', label: 'AI 助言・書き出し', keywords: ['AI 経営アドバイザー', 'エクスポート', '書き出し', '横断の重要指標'] },
]);

/**
 * KPI / 損益分岐点の画面の 3 つの面 (2026-12-13 · 利用者の依頼「終わったらマージして進めて」—— スマホの幅で約 3.5 枚あった)。
 * 入力 (実績・予算・貸借対照表) / 改善 (月次改善の輪) / 分析 (模擬データの指標とグラフ)。既定は入力。
 */
export type KpiViewKey = 'input' | 'improve' | 'analysis';

export const KPI_VIEWS: readonly (ScreenView & { readonly key: KpiViewKey })[] = Object.freeze([
  { key: 'input', label: '入力', keywords: ['実績入力', '予算入力', '貸借対照表', '財政状態', '予算実績差異'] },
  { key: 'improve', label: '改善の輪', keywords: ['月次改善', '打ち手', '目標の営業利益率', '翌月の検証'] },
  { key: 'analysis', label: '分析 (模擬データ)', keywords: ['損益分岐点グラフ', '費用構成', '事業別比較', '時系列推移', '安全余裕率'] },
]);

/**
 * セキュリティの画面の 3 つの面 (2026-12-13 · 利用者の依頼「終わったらマージして進めて」—— スマホの幅で約 5.2 枚あった)。
 * 調べる (メール漏洩・リンク先・受信の検疫・パスワードの強さ) / この端末の守り (ノートン・起動の守り・記録の保管庫の診断) /
 * 演習 (レッドチーム×ブルーチーム)。既定は調べる (毎日使う側)。
 */
export type SecurityViewKey = 'check' | 'device' | 'drill';

export const SECURITY_VIEWS: readonly (ScreenView & { readonly key: SecurityViewKey })[] = Object.freeze([
  { key: 'check', label: '調べる', keywords: ['メール漏洩', 'リンク先', 'URL', '受信の検疫', 'パスワード強度'] },
  { key: 'device', label: 'この端末の守り', keywords: ['ノートン', '起動の守り', 'データベース診断', 'セキュリティ・グレード'] },
  { key: 'drill', label: '演習', keywords: ['レッドチーム', 'ブルーチーム', '検知率'] },
]);

/**
 * 株式の画面の 3 つの面 (2026-12-14 · 利用者の依頼「終わったらマージして進めて」—— スマホの幅で約 3 枚あった)。
 * 口座 (ペーパー口座・取引履歴) / 銘柄 (登録・解除・ウォッチリスト) / 分析 (AI アドバイザー・戦略比較・書き出し・搭載ストラテジー)。
 * 既定は口座 (画面の先頭に在った区画)。
 */
export type StocksViewKey = 'account' | 'watch' | 'analysis';

export const STOCKS_VIEWS: readonly (ScreenView & { readonly key: StocksViewKey })[] = Object.freeze([
  { key: 'account', label: '口座', keywords: ['ペーパー口座', '現在資産', '取引履歴', '損益'] },
  { key: 'watch', label: '銘柄', keywords: ['銘柄登録', 'ウォッチリスト', 'シグナル', '買い', '売り'] },
  { key: 'analysis', label: '分析', keywords: ['AI アドバイザー', '戦略比較', 'ダッシュボード書き出し', '搭載ストラテジー', 'バックテスト'] },
]);

/**
 * ドッカーの画面の 2 つの面 (2026-12-14 · スマホの幅で約 2.2 枚あった)。
 * 稼働 (エンジンの概要・コンテナ・イメージと脆弱性) / 点検 (ギットハブ連携のセキュリティ・業務効率化)。既定は稼働。
 */
export type DockerViewKey = 'run' | 'review';

export const DOCKER_VIEWS: readonly (ScreenView & { readonly key: DockerViewKey })[] = Object.freeze([
  { key: 'run', label: '稼働', keywords: ['エンジン', 'コンテナ', 'イメージ', '脆弱性スキャン', 'rootless'] },
  { key: 'review', label: '点検', keywords: ['セキュリティ', 'ギットハブ連携', '業務効率化', 'ワークフロー', '自動化'] },
]);

/**
 * 見張りアシスタントの画面の 2 つの面 (2026-12-14 · スマホの幅で約 2.0 枚あった)。
 * 平日の文 (メール・スラック・予定を渡して要約と返信の下書き) / 週の数字 (エックス・広告・アナリティクスの週次レポート)。
 * 既定は平日の文。答えの一覧は面の外に置く (どちらの面の操作の答えも同じ所に並ぶ)。
 */
export type WatchViewKey = 'daily' | 'weekly';

export const WATCH_VIEWS: readonly (ScreenView & { readonly key: WatchViewKey })[] = Object.freeze([
  { key: 'daily', label: '平日の文', keywords: ['メール', 'スラック', '予定', '要約', '返信の下書き', '至急'] },
  { key: 'weekly', label: '週の数字', keywords: ['エックス', '広告', 'アナリティクス', '週次レポート', '投稿数'] },
]);

/**
 * 可視化の画面の 3 つの面 (2026-12-14 · スマホの幅で約 2.0 枚あった)。
 * 折れ線 / 円 / レーダー。既定は折れ線。題材の選び方と自己検査は面の外に置く (どの図にも効く)。
 */
export type ChartsViewKey = 'linked' | 'line' | 'pie' | 'radar';

export const CHARTS_VIEWS: readonly (ScreenView & { readonly key: ChartsViewKey })[] = Object.freeze([
  { key: 'linked', label: '連携', keywords: ['棒グラフ', '4 つの図', '時点', '項目'] },
  { key: 'line', label: '折れ線', keywords: ['推移', '縦軸', '0 起点'] },
  { key: 'pie', label: '円', keywords: ['内訳', 'ドーナツ'] },
  { key: 'radar', label: 'レーダー', keywords: ['評価', '軸'] },
]);

/**
 * VRIO 分析の画面の 2 つの面 (2026-12-14 · スマホの幅で約 2.3 枚あった)。
 * 従業員の評価 / 商品企画の判定。既定は従業員。
 */
export type VrioViewKey = 'employee' | 'product';

export const VRIO_VIEWS: readonly (ScreenView & { readonly key: VrioViewKey })[] = Object.freeze([
  { key: 'employee', label: '従業員', keywords: ['従業員の評価', '階層', '職種', '昇格', '育成'] },
  { key: 'product', label: '商品企画', keywords: ['商品企画', 'GO', 'NO-GO', '判定'] },
]);

/**
 * 投資信託の画面の 4 つの面 (2026-12-13 · 利用者の依頼「推奨案で進めて」—— スマホの幅で約 5.0 枚あった)。
 * 保有銘柄 (ポートフォリオ・銘柄の追加・一覧・改善提案・分配金) / リターン・コスト / 積立・貯蓄計画 / 外貨・為替。
 * 既定は保有銘柄 (毎日使う側)。
 */
export type MutualFundsViewKey = 'holdings' | 'analysis' | 'plan' | 'fx';

export const MUTUAL_FUNDS_VIEWS: readonly (ScreenView & { readonly key: MutualFundsViewKey })[] = Object.freeze([
  { key: 'holdings', label: '保有銘柄', keywords: ['ポートフォリオ', '評価額', '銘柄を追加', '分配金', '改善提案'] },
  { key: 'analysis', label: 'リターン・コスト', keywords: ['トータルリターン', 'リスク', '信託報酬', '実質コスト'] },
  { key: 'plan', label: '積立・貯蓄計画', keywords: ['ドルコスト平均法', '積立', '複利', '貯蓄計画', '緊急予備資金'] },
  { key: 'fx', label: '外貨・為替', keywords: ['外貨', '為替', 'TTS', 'TTB'] },
]);

/**
 * チームレーダーの画面の 3 つの面 (2026-12-13 · 利用者の依頼「推奨案で進めて」—— スマホの幅で約 4.6 枚あった)。
 * スキル (レーダーチャートとメンバー編集) / 気分 (感情ウェルビーイング) / 個別面談。名前の変更と保存・書き出しは面の外。
 */
export type TeamRadarViewKey = 'skill' | 'wellbeing' | 'care';

export const TEAM_RADAR_VIEWS: readonly (ScreenView & { readonly key: TeamRadarViewKey })[] = Object.freeze([
  { key: 'skill', label: 'スキル', keywords: ['レーダーチャート', 'メンバー編集', '評点', '強み'] },
  { key: 'wellbeing', label: '気分', keywords: ['感情ウェルビーイング', '今日の気分', '声かけ'] },
  { key: 'care', label: '個別面談', keywords: ['メンバーケア', '評価支援', '面談', 'one-on-one'] },
]);

// 書類スタジオの面は社外向けのポータルにも載るので、別のモジュールに置く (このファイルは社内の画面の検索語を持つ)。
export { DOCSTUDIO_VIEWS, type DocstudioViewKey } from './docstudioViews';

/**
 * 士業の画面の面 (2026-12-13 · 利用者の依頼「推奨案で進めて」)。8 士業が同じ画面 (`ShigyoConsole`) を共有し、
 * スマホの幅で 5〜6.3 枚あった。やり取り (連携先・月次サマリ・相談・書類) と、担当と書類 (担当領域・
 * 書類スタジオで作る書類・他の士業) の 2 つ。既定はやり取り (毎日使う側)。
 */
export type ShigyoViewKey = 'records' | 'scope';

export const SHIGYO_VIEWS: readonly (ScreenView & { readonly key: ShigyoViewKey })[] = Object.freeze([
  { key: 'records', label: 'やり取り', keywords: ['連携先', '顧問料', '相談', '書類', '未払い'] },
  { key: 'scope', label: '担当と書類', keywords: ['担当領域', '事業仕分け', '書類スタジオ', '他の士業'] },
]);

/** 面を持つ画面の台帳。面を足した画面はここへ載せる。 */
export const SCREEN_VIEWS: Readonly<Partial<Record<ServiceId, readonly ScreenView[]>>> = Object.freeze({
  hydroponics: FARM_VIEWS,
  overview: OVERVIEW_VIEWS,
  tax: TAX_VIEWS,
  food: FOOD_VIEWS,
  'product-cost': PRODUCT_COST_VIEWS,
  settings: SETTINGS_VIEWS,
  'real-estate': REAL_ESTATE_VIEWS,
  funding: FUNDING_VIEWS,
  connectors: CONNECTORS_VIEWS,
  docstudio: DOCSTUDIO_VIEWS,
  business: BUSINESS_VIEWS,
  kpi: KPI_VIEWS,
  security: SECURITY_VIEWS,
  'mutual-funds': MUTUAL_FUNDS_VIEWS,
  stocks: STOCKS_VIEWS,
  vrio: VRIO_VIEWS,
  docker: DOCKER_VIEWS,
  watch: WATCH_VIEWS,
  charts: CHARTS_VIEWS,
  teamradar: TEAM_RADAR_VIEWS,
  'tax-accountant': SHIGYO_VIEWS,
  'cpa': SHIGYO_VIEWS,
  'labor-consultant': SHIGYO_VIEWS,
  'lawyer': SHIGYO_VIEWS,
  'judicial-scrivener': SHIGYO_VIEWS,
  'admin-scrivener': SHIGYO_VIEWS,
  'sme-consultant': SHIGYO_VIEWS,
  'patent-attorney': SHIGYO_VIEWS,
});

/**
 * 画面の中に在る物の名前 (面のように切り替えはしない —— 節・欄の名前)。利用者が画面の名前ではなく
 * 中身の名前で探すとき (「バックアップはどこ？」) に使う。**どの語も、その画面のファイルに実際に在る**
 * ことを `screenViews.test.ts` が見る (無い物を在ると案内しない)。
 */
export const SCREEN_KEYWORDS: Readonly<Partial<Record<ServiceId, readonly string[]>>> = Object.freeze({
  tax: ['手取り', '所得税', '住民税', '消費税', 'ふるさと納税', '社会保険料', 'iDeCo', 'インボイス', '年末調整'],
  claims: ['クレーム', 'カスハラ', 'カスタマーハラスメント', '苦情', '暴言', '一次回答', '引き継ぎ'],
  settings: ['バックアップ', '復元', '復旧', '保管庫', 'パスワード', '配色', 'ダーク', '数値パラメータ', 'すべてのデータを削除', 'プロキシ', '招待コード'],
});
