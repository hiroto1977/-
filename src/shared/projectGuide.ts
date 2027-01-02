/**
 * プロジェクト管理の画面の土台 (2026-12-30)。主プロセスの fetcher と画面の両方が読むので shared に置く。
 *
 * ここに在るのは**ひな形 (タスクの例) だけ**で、どの仕事に何が要るかは決めない。日数は「始める日から何日目に始めて、
 * 何日かけるか」の例で、足した後に 1 つずつ直せる。許可・届出・契約の中身はここに書かない (要るかを調べるタスクだけを置く)。
 * 利用者のプロジェクトは renderer の record store に在り、ここには持たない。
 */

/** くり返し ('' はくり返さない)。ひな形と画面の両方が読む。 */
export const TASK_REPEATS = ['', 'daily', 'monfri', 'workdays', 'weekly', 'biweekly', 'monthly', 'quarterly', 'halfyear', 'yearly'] as const;
export type TaskRepeat = (typeof TASK_REPEATS)[number];

/** ひな形のタスク 1 つ。 */
export interface ProjectTemplateTask {
  readonly title: string;
  /** 始める日から何日目に始めるか (0 = 始める日)。 */
  readonly from: number;
  /** 何日かけるか (1 = その日のうち)。 */
  readonly days: number;
  /** 節目 (大事な日) か。 */
  readonly milestone?: boolean;
  /** 前のタスクが終わってから始めるか。 */
  readonly chained?: boolean;
  /** くり返すか。日付からくり返すので、始める日の無いプロジェクトでは今日から数える。 */
  readonly repeat?: TaskRepeat;
}

export interface ProjectTemplate {
  readonly key: string;
  readonly label: string;
  readonly tasks: readonly ProjectTemplateTask[];
}

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = Object.freeze([
  {
    key: 'open-shop',
    label: '店・教室を開く',
    tasks: [
      { title: '何を売るか・誰に売るかを決める', from: 0, days: 7 },
      { title: '要る許可・届出を調べる', from: 0, days: 7 },
      { title: '場所を探して決める', from: 7, days: 21, chained: true },
      { title: '内装・道具をそろえる', from: 28, days: 21, chained: true },
      { title: '仕入れ先を決める', from: 28, days: 14 },
      { title: '開く前の知らせを出す', from: 42, days: 10 },
      { title: '開く日', from: 56, days: 1, milestone: true },
    ],
  },
  {
    key: 'new-product',
    label: '新しい商品・サービスを出す',
    tasks: [
      { title: 'お客様の困りごとを聞く', from: 0, days: 7 },
      { title: '試しに作る', from: 7, days: 14, chained: true },
      { title: '試した人の声を聞いて直す', from: 21, days: 10, chained: true },
      { title: '値段と原価を決める', from: 21, days: 5 },
      { title: '売り場・案内を用意する', from: 31, days: 7, chained: true },
      { title: '売り出す日', from: 38, days: 1, milestone: true },
    ],
  },
  {
    key: 'event',
    label: 'イベント・展示会を開く',
    tasks: [
      { title: '目的・日時・場所を決める', from: 0, days: 5 },
      { title: '予算を決める', from: 0, days: 5 },
      { title: '会場と出る人を押さえる', from: 5, days: 10, chained: true },
      { title: '知らせを出して申し込みを受ける', from: 15, days: 20, chained: true },
      { title: '持ち物と当日の役割を決める', from: 30, days: 5 },
      { title: '開く日', from: 40, days: 1, milestone: true },
      { title: 'お礼と振り返り', from: 41, days: 5, chained: true },
    ],
  },
  {
    key: 'website',
    label: 'ホームページを作る',
    tasks: [
      { title: '載せることを決める', from: 0, days: 5 },
      { title: '文章と写真を用意する', from: 5, days: 10, chained: true },
      { title: 'ページを作る', from: 15, days: 14, chained: true },
      { title: '見て直す', from: 29, days: 5, chained: true },
      { title: '公開する日', from: 34, days: 1, milestone: true },
    ],
  },
  {
    key: 'order-work',
    label: '受けた仕事を納める',
    tasks: [
      { title: '頼まれたことと納める日を確かめる', from: 0, days: 2 },
      { title: '見積もりを出して決める', from: 2, days: 3, chained: true },
      { title: '作業する', from: 5, days: 14, chained: true },
      { title: '自分で確かめて直す', from: 19, days: 3, chained: true },
      { title: '納める日', from: 22, days: 1, milestone: true },
      { title: '請求する', from: 23, days: 2, chained: true },
    ],
  },
  {
    key: 'routine',
    label: '毎週・毎月の決まった仕事を回す',
    tasks: [
      { title: '1 週間の予定を決める', from: 0, days: 1, repeat: 'weekly' },
      { title: '売上と使ったお金を記録する', from: 4, days: 1, repeat: 'weekly' },
      { title: '在庫を数えて、足りない物を頼む', from: 5, days: 1, repeat: 'weekly' },
      { title: '請求書を出す', from: 24, days: 3, repeat: 'monthly' },
      { title: '入金と支払いを確かめる', from: 29, days: 1, repeat: 'monthly' },
      { title: '1 か月の数字を振り返る', from: 32, days: 3, repeat: 'monthly' },
    ],
  },
]);

export interface ProjectsSnapshot {
  readonly templates: readonly ProjectTemplate[];
}

export function buildProjectsSnapshot(): ProjectsSnapshot {
  return { templates: PROJECT_TEMPLATES };
}
