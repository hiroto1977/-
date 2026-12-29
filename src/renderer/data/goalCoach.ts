/**
 * ゴールコーチ — 聞き取り → 逆算のゴール分解 → 批判的な見直し → 毎日のタスク管理。
 * 純ロジック・IO なし (保存と描画は呼び出し側 = ChatbotWidget の責務)。
 *
 * 利用者に見えるのは**会話だけ**で、機能 (ペルソナ別の問い・逆算・見直し・日割り) は
 * この中に隠れている。AI (LLM) は使わない —— 同じ入力には同じ答えを返し、
 * 外へは何も送らない (聞き取った目標・障害・時間は端末の外へ出ない)。
 *
 * 考え方 (利用者の依頼どおり、逆算・俯瞰・客観・論理・合理・批判):
 *   1. **上位の目的 ← ゴール ← マイルストーン ← タスク** の木を作る。目的は利用者が答えた
 *      「それが叶うと何が変わるか」、ゴールは「達成したいこと」。
 *   2. **逆算**: 期限から遡って段階ごとの期日を置く (最終段階が期限、手前の段階ほど早い)。
 *      各マイルストーンは「そのゴールの手前のゴール」で、さらに手前のタスクに分かれる。
 *      タスクは 1 つ 45 分以内 (今日の一手になる大きさ) まで割る。
 *   3. **批判**: 木を作ったら、数字で測れるか・期限は未来か・時間は足りるか・目的は具体的か・
 *      前提が検証されていないかを**自分で疑う** (`critique`)。疑いは利用者へ見せて確かめる。
 *   4. **日々**: 使える時間の範囲で、期日の早い未完了タスクから今日の分を選ぶ (`dailyPlan`)。
 *
 * 保存値は型が守らない (手で直した JSON・古い版) —— `sanitizeCoachState` が欄ごとに読み、
 * 読めない欄は捨てて**黙って別の値にしない** (読めなければ null = 始めからやり直す)。
 */

import type { ServiceId } from '../../shared/serviceId';
import { addIsoDays, isCalendarDate, isoDaysBetween } from '../../shared/isoDate';
import { moreThanChars } from '../../shared/inputCeiling';
import { isFiniteNumber } from '../../shared/num';
import { DUE_OPTIONS, HOURS_OPTIONS, coachOptions } from './goalCoachOptions';
import { detectCrisis, detectHarmToOthers, detectDestructiveUrge } from './counseling';
import { WEEKDAY_LABELS, isoWeekday } from './dailyChecks';

// --- 型 ------------------------------------------------------------------

export type PersonaId = 'owner' | 'freelancer' | 'professional' | 'employee' | 'student' | 'investor' | 'household';

export type CoachPhase = 'persona' | 'interview' | 'review' | 'active';

export type NodeKind = 'purpose' | 'goal' | 'milestone' | 'task';

export type HabitCycle = 'daily' | 'weekly';

/** 「できなかった」の原因 (タスクの割り方が変わる)。 */
export type SplitCause = 'large' | 'time' | 'start';

/** 聞き取りの問い 1 つ (順番どおりに聞く)。 */
export type QuestionKey = 'goal' | 'why' | 'due' | 'hours' | 'measure' | 'blocker';

export interface GoalNode {
  readonly id: number;
  readonly parent: number | null;
  readonly kind: NodeKind;
  readonly title: string;
  /** 期日 (ISO 日付)。目的は null。 */
  readonly due: string | null;
  /** 見込みの所要分 (タスクだけが持つ。それ以外は 0)。 */
  readonly minutes: number;
  readonly done: boolean;
  /** 優先度 (-MAX_PRIORITY〜MAX_PRIORITY・無ければ 0)。高いほど今日の予定の先頭へ寄る。 */
  readonly priority?: number;
  /** 習慣 (繰り返しタスク)。完了にしても `done` は立たず、周期が来るとまた予定へ戻る。 */
  readonly repeat?: HabitCycle;
  /** 最後に完了にした日 (習慣は「今日の分が済んだか」、ほかは 1 週間の振り返りに使う)。 */
  readonly doneOn?: string;
  /** 期日を自分で動かした印 (計画を作り直しても、合う日なら残す)。 */
  readonly ownDue?: true;
}

/** 期日を聞いた印 (次の 1 手だけ使う。保存値からは読まない)。 */
export interface DueAsked {
  /** 聞いたタスク (期日の話をしたが、答えを待つタスクが決まらないなら空)。 */
  readonly ids: readonly number[];
  /** 「はい」と答えたときに打ったことにする言い方 (1 つに決まらなければ null)。 */
  readonly yes: string | null;
  /** 延ばす頼みへの問いか (「1週間後」が、いまの期日からとも読める)。 */
  readonly later: boolean;
  /** いくつかから選んでもらった言い方 (「1」「今日から」「目標の期限です」と答えてもよい)。 */
  readonly picks?: readonly string[];
  /** どの日から延ばすかを聞いた長さ (「元の期日から」と答えてもよい)。 */
  readonly by?: string;
  /** 何月かを聞いた日 (「20日」。答えは「2月」でもよい)。 */
  readonly nth?: number;
  /** 目標の期限を先に延ばした後で、このタスクにしたい期日。 */
  readonly then?: { readonly id: number; readonly due: string };
  /** 「できなかった」の原因を聞いた印 (「1週間延ばして」なら、そのタスクの話)。 */
  readonly cause?: true;
  /** 終了・やり直しの合言葉を案内した印。続く「はい」「終了して」には、もう一度案内する。null は、計画の確認中に読み取れない話をした印 (続く「はい」だけでは確定しない)。 */
  readonly farewell?: Farewell | null;
  /** 案内を返した言葉。すぐ次に同じ言葉をもう一度言われたら、問いの答えとして読む (答えたい人が、同じ案内から出られなくなるため)。 */
  readonly heard?: string;
  /** 計画から外すかを聞いた言い方 (「はい」と答えたら、これを話したことにする)。 */
  readonly drop?: string;
  /** 計画から外したばかりのタスクと、元の並びの位置 (すぐ次の「元に戻す」で戻す)。 */
  readonly gone?: readonly { readonly at: number; readonly node: GoalNode }[];
}
/** 動かしたばかりの期日 (動かす前の日つき)。 */
export interface DueMoved {
  readonly id: number;
  readonly from: string | null;
  /** 続けて動かしたときの、もっと前の日 (古い順)。ひとつ前の日へ戻した後は、いまの日も入る。 */
  readonly before?: readonly (string | null)[];
}

export interface CoachState {
  readonly v: 1;
  readonly phase: CoachPhase;
  readonly persona: PersonaId | null;
  readonly answers: Readonly<Partial<Record<QuestionKey, string>>>;
  /** 聞き取りを始めた日 (逆算の起点)。 */
  readonly startedOn: string;
  readonly nodes: readonly GoalNode[];
  readonly nextId: number;
  /** 「できなかった」の原因を聞いている途中のタスク (答えが来たら割って消す)。 */
  readonly splitFor?: number;
  /** 期日をいつにするか聞いたばかりのタスク (次の「1週間後」のような答えを、そのタスクの話として読む)。 */
  readonly dueFor?: DueAsked;
  /** 期日を動かしたばかりのタスク (次の「もう1週間延ばして」「元に戻して」を、そのタスクの話として読む)。 */
  readonly dueMoved?: readonly DueMoved[];
  /** 計画から外したタスクの題 (目標や期限を変えて計画を作り直しても、戻さない)。 */
  readonly dropped?: readonly string[];
  /** 今日の予定からだけ外したタスク (`day` の日だけ効く。期日も計画も変えない)。 */
  readonly rest?: { readonly day: string; readonly ids: readonly number[] };
  /** 今日だけの使える時間 (`day` の日だけ効く。毎日の時間・期日・計画は変えない)。 */
  readonly spare?: { readonly day: string; readonly minutes: number };
  /** 今日の予定から外したばかりのタスク (すぐ次の「元に戻して」で、今日の予定に戻す。次の 1 手だけ使う。保存値からは読まない)。 */
  readonly restJust?: readonly number[];
}

export interface CoachTurn {
  readonly state: CoachState | null;
  readonly text: string;
  readonly suggestions: readonly string[];
  /** 関連する既存の画面 (会話の中で提案する。利用者が自分で探す必要はない)。 */
  readonly relatedServices: readonly ServiceId[];
  /** 終了・やり直しで消した状態。直後の「元に戻す」で戻せる (`undoneTurn`)。 */
  readonly before?: CoachState;
}

export interface Critique {
  readonly severity: 'warn' | 'info';
  readonly message: string;
}

// --- 上限 (保存値と入力の天井) ---------------------------------------------

export const MAX_ANSWER_CHARS = 120;
export const MAX_NODES = 200;
const MAX_TITLE_CHARS = 160;
/** 優先度の幅 (±)。これ以上は上げ下げしない。 */
export const MAX_PRIORITY = 3;
/** 習慣にできるタスクの数 (毎日の時間を習慣が食い尽くさないための上限)。 */
export const MAX_HABITS = 5;
/** 割ったタスクの最小の分 (これより小さくは割らない)。 */
export const MIN_SPLIT_MINUTES = 5;
/** 1 つのタスクを割る数の上限。 */
export const MAX_SPLIT_PARTS = 3;
/** 期限として受け取る先の上限 (日)。これより先は日付の打ち間違いとして断る。 */
export const MAX_DUE_DAYS = 3650;
/** 振り返りが数える直近の日数。 */
export const REVIEW_WINDOW_DAYS = 7;
/** 時間の経過率が完了率をこれ (ポイント) より上回ったら「遅れ」と言う。 */
export const LATE_GAP_PCT = 20;
/** 1 つのタスクの上限分 (これを超える見込みは割る)。 */
export const MAX_TASK_MINUTES = 45;
const DEFAULT_DAILY_MINUTES = 60;
const MIN_DAILY_MINUTES = 15;
const MAX_DAILY_MINUTES = 720;
/** 期限までの最短日数 (これより近い期限は延ばして逆算する)。 */
const MIN_HORIZON_DAYS = 7;
/** 逆算の段階数 (マイルストーンの数)。 */
const STAGE_COUNT = 4;

// --- ペルソナ ---------------------------------------------------------------

interface Step {
  readonly title: string;
  readonly minutes: number;
}

interface Stage {
  readonly title: string;
  readonly steps: readonly Step[];
}

interface PersonaDef {
  readonly id: PersonaId;
  readonly label: string;
  readonly blurb: string;
  readonly markers: readonly string[];
  /** 順方向の 4 段階 (最後が期限)。逆算では最後から日付を置く。 */
  readonly stages: readonly [Stage, Stage, Stage, Stage];
  /** 事前検死 (pre-mortem): 失敗するとしたらこの形。 */
  readonly risk: string;
  readonly services: readonly ServiceId[];
}

const s = (title: string, minutes: number): Step => ({ title, minutes });

export const PERSONAS: readonly PersonaDef[] = [
  {
    id: 'owner',
    label: '経営者・事業主',
    blurb: '売上・利益・資金繰り・採用など、事業の数字を動かしたい',
    markers: ['経営', '社長', '事業主', '会社', '店', '売上', '代表'],
    stages: [
      { title: '現状の数字をつかむ', steps: [s('直近 3 か月の売上と費用を一覧にする', 40), s('一番大きい費用を 3 つ書き出す', 20), s('数字が合わない所を洗い出す', 30)] },
      { title: '効く施策を 1 つに絞る', steps: [s('打ち手の候補を 5 つ書く', 30), s('効果と手間で並べて 1 つ選ぶ', 30), s('やらないことを決める', 15)] },
      { title: '実行して測る', steps: [s('施策の最初の一手を実行する', 45), s('毎週の測定日を決めて記録を始める', 20), s('1 回目の数字を記録する', 20)] },
      { title: '振り返って次の一手を決める', steps: [s('目標との差を数字で出す', 30), s('差の原因を 3 つ挙げて検証する', 40), s('次の期の打ち手を決める', 30)] },
    ],
    risk: '忙しさで測定が止まり、効いたかどうかが分からないまま終わる',
    services: ['kpi', 'business', 'funding', 'tax-accountant'],
  },
  {
    id: 'freelancer',
    label: 'フリーランス・個人事業',
    blurb: '案件・収入・税金・時間の使い方を整えたい',
    markers: ['フリーランス', '個人事業', '副業', '自営', 'ライター', 'デザイナー', 'エンジニア'],
    stages: [
      { title: '収入と時間の実態をつかむ', steps: [s('直近の収入と案件ごとの稼働時間を書く', 40), s('時給換算で低い案件を見つける', 20), s('固定費と税金の見込みを出す', 30)] },
      { title: '伸ばす収入源を決める', steps: [s('継続してくれる客を 3 件挙げる', 20), s('単価か件数のどちらを上げるか決める', 25), s('提案先の候補を 10 件書く', 30)] },
      { title: '営業と納品の型をつくる', steps: [s('提案文のひな形を作る', 45), s('3 件に提案を送る', 45), s('納品の流れをチェックリストにする', 30)] },
      { title: '成果を確かめて整える', steps: [s('目標収入との差を出す', 20), s('受注できた理由と落とした理由を書く', 30), s('次の 3 か月の計画を決める', 40)] },
    ],
    risk: '目先の案件に追われて、営業の時間が確保されないまま収入が先細る',
    services: ['sales', 'tax-accountant', 'templates'],
  },
  {
    id: 'professional',
    label: '士業・専門職',
    blurb: '顧客対応・書類・期限の管理を整えたい',
    markers: ['税理士', '社労士', '弁護士', '司法書士', '行政書士', '会計士', '士業', '診断士', '弁理士'],
    stages: [
      { title: '案件と期限を棚卸しする', steps: [s('進行中の案件と期限を一覧にする', 40), s('期限が近い順に並べて危ない案件を選ぶ', 20), s('顧客ごとの未回答事項を集める', 30)] },
      { title: '型にできる作業を決める', steps: [s('毎回やる作業を 5 つ書き出す', 25), s('ひな形にできる書類を 1 つ選ぶ', 20), s('そのひな形を作る', 45)] },
      { title: '運用に乗せる', steps: [s('ひな形を実案件で 1 回使う', 45), s('期限の確認日を毎週の予定に入れる', 15), s('顧客への連絡の頻度を決める', 20)] },
      { title: '効果を確かめて広げる', steps: [s('所要時間の変化を記録する', 25), s('抜け・ミスが出た所を直す', 40), s('次に型にする作業を決める', 25)] },
    ],
    risk: '繁忙期に期限管理が後回しになり、1 件の漏れが信用に響く',
    services: ['tax-accountant', 'team', 'docstudio'],
  },
  {
    id: 'employee',
    label: '会社員',
    blurb: '仕事の成果・スキル・評価・転職準備を進めたい',
    markers: ['会社員', '社員', '就職', '転職', '昇進', '上司', '同僚', '部署'],
    stages: [
      { title: '現状と期待をそろえる', steps: [s('今期の自分の役割と評価の基準を書く', 30), s('上司に期待値を確認する場を決める', 15), s('現状の強みと足りない点を 3 つずつ書く', 30)] },
      { title: '伸ばす点を 1 つ決める', steps: [s('伸ばす点の候補を挙げて 1 つ選ぶ', 25), s('学ぶ方法と教材を決める', 25), s('毎週の練習時間を予定に入れる', 15)] },
      { title: '実務で試す', steps: [s('小さな仕事で 1 回試す', 45), s('結果を上司か同僚に見てもらう', 30), s('指摘を次の手順に反映する', 30)] },
      { title: '成果を示す', steps: [s('before / after を数字か事実でまとめる', 40), s('評価の場で話す要点を 3 行にする', 20), s('次の目標を決める', 25)] },
    ],
    risk: '日々の業務に押されて、学ぶ時間が毎週削られ続ける',
    services: ['skills', 'calendar', 'emotions'],
  },
  {
    id: 'student',
    label: '学生・受験・資格',
    blurb: '試験・資格・研究・進路の計画を立てたい',
    markers: ['学生', '受験', '試験', '資格', '大学', '高校', '勉強', '卒論', '合格'],
    stages: [
      { title: '範囲と配点をつかむ', steps: [s('試験範囲と配点を一覧にする', 30), s('過去問を 1 回分解いて現在地を知る', 45), s('苦手な分野を 3 つ決める', 20)] },
      { title: '勉強の型を決める', steps: [s('1 日の勉強時間と時間帯を決める', 15), s('分野ごとの教材を 1 冊に絞る', 20), s('週ごとの範囲を割り振る', 30)] },
      { title: '回して定着させる', steps: [s('最初の範囲を 1 周する', 45), s('間違えた問題を集めて解き直す', 40), s('週末に確認テストを解く', 45)] },
      { title: '本番に合わせる', steps: [s('過去問を時間を計って解く', 45), s('点が落ちた原因を分類する', 30), s('直前の 1 週間の計画を決める', 25)] },
    ],
    risk: '序盤に詰め込み、中盤で息切れして復習が止まる',
    services: ['skills', 'calendar', 'emotions'],
  },
  {
    id: 'investor',
    label: '投資・資産形成',
    blurb: '資産の目標・配分・リスクを整えたい',
    markers: ['投資', '資産', '株', '不動産', '投信', 'nisa', 'ニーサ', '運用', 'ideco'],
    stages: [
      { title: '資産と目的を整理する', steps: [s('現在の資産と負債を一覧にする', 40), s('使う時期ごとにお金を分ける', 25), s('許せる値下がり幅を数字で決める', 20)] },
      { title: '方針を文章にする', steps: [s('配分の目安を決める', 30), s('買う・売る・やらない条件を書く', 30), s('毎月の積立額を決める', 15)] },
      { title: '仕組みにして続ける', steps: [s('積立を自動にする', 20), s('見直す日を月 1 回の予定に入れる', 15), s('記録表を作る', 30)] },
      { title: '結果を点検する', steps: [s('配分のずれを確認する', 25), s('手数料と税を確認する', 30), s('方針を見直すか決める', 25)] },
    ],
    risk: '値動きに動揺して方針を破り、安く売って高く買う',
    services: ['stocks', 'real-estate', 'mutual-funds'],
  },
  {
    id: 'household',
    label: '家計・暮らし・家族',
    blurb: '家計・子育て・介護・住まいの段取りを整えたい',
    markers: ['家計', '家族', '子育て', '介護', '引越', '住宅', '結婚', '暮らし', '貯金'],
    stages: [
      { title: '収支と予定をつかむ', steps: [s('直近 3 か月の収入と支出を書く', 40), s('毎月かかる固定費を一覧にする', 25), s('今後 1 年の大きな出費を書く', 25)] },
      { title: '優先順位を決める', steps: [s('家族で大事にしたいことを話し合う', 30), s('削る支出と守る支出を分ける', 25), s('月の貯蓄額の目標を決める', 15)] },
      { title: '仕組みにする', steps: [s('先取りで貯める設定をする', 20), s('契約の見直し先を 1 つ決める', 30), s('月 1 回の家計の確認日を決める', 15)] },
      { title: '続けて直す', steps: [s('目標との差を確認する', 20), s('続かなかった理由を書く', 20), s('次の 3 か月の計画を決める', 25)] },
    ],
    risk: '家族と目標を共有しないまま始め、途中で足並みがそろわなくなる',
    services: ['tax', 'calendar', 'emotions'],
  },
];

const PERSONA_BY_ID = new Map<PersonaId, PersonaDef>(PERSONAS.map((p) => [p.id, p]));

export function personaOf(id: PersonaId): PersonaDef {
  // 型が PersonaId なので必ず在る (表が全員を持つことは検査が見る)。
  return PERSONA_BY_ID.get(id) as PersonaDef;
}

// --- 聞き取りの問い -----------------------------------------------------------

export const QUESTIONS: readonly { readonly key: QuestionKey; readonly ask: string }[] = [
  { key: 'goal', ask: 'いま達成したいことを、ひと言で教えてください。(例: 月の売上を 100 万円にする)' },
  { key: 'why', ask: 'それが叶うと、あなたの何が変わりますか？ なぜそれが大事ですか？' },
  { key: 'due', ask: 'いつまでに達成したいですか？ (例: 3月31日 / 3か月後 / 半年後 / 年末)' },
  { key: 'hours', ask: '平日 1 日に、そのために使える時間はどれくらいですか？ (例: 1時間 / 30分)' },
  { key: 'measure', ask: '達成したかどうかは、何の数字や事実で判断しますか？ (例: 月次売上 / 受注 5 件)' },
  { key: 'blocker', ask: 'いま、いちばん進めにくくしているものは何ですか？ (なければ「なし」)' },
];

const QUESTION_KEYS: readonly QuestionKey[] = QUESTIONS.map((q) => q.key);

// --- 入口 (どの言葉でコーチを始めるか) --------------------------------------

export const COACH_ENTRY_MARKERS: readonly string[] = [
  'ゴール設定',
  '目標設定',
  '目標を決め',
  '目標を立て',
  'ゴールを決め',
  'コーチ',
  '今日のタスク',
  '今日の予定',
  'タスク管理',
  '逆算',
];

// 合図は**コーチ固有の言い回し**に絞る —— 「リセット」「一覧」「予定」のような一般語を拾うと、
// 別の依頼 (パスワードのリセット・サービス一覧) をコーチが飲み込む。
const TODAY_MARKERS: readonly string[] = ['今日の予定', '今日のタスク', '今日やる', 'きょうの予定', '予定を教え'];
/**
 * ほかの人・ほかの用事・ほかの日の予定を聞く話 (「田中さんの予定を教えて」「明日の会議の予定を教えて」「再来週の予定を教えて」)。
 * コーチが持つのは、この計画の今日の予定だけなので、今日の予定としては読まない (2026-12-28。直す前は、どれにも今日の予定を見せていた)。
 */
const OTHERS_PLAN = /(?<!本日|私|わたし|自分|計画|コーチ|今後|これから|この先|タスク)の予定を教え/u;
/** 次にやる物を聞く話 (「次のタスクは？」「次は何をやる？」「次を教えて」)。話のぜんぶがこの問いのときだけ読む。答えは、今日の予定。 */
const NEXT_ASK = /^(?:次|つぎ)(?:の(?:タスク|やつ|予定|やる(?:こと|事)))?(?:[はを]|って)?\s*(?:(?:何|なに|どれ)(?:を?(?:やる|する|やれば(?:いい|よい)|すれば(?:いい|よい)))?|教えて|見せて)(?:の|か|です|ですか|ください)?[?？。.!！\s]*$|^(?:次|つぎ)(?:の(?:タスク|やつ|予定|やる(?:こと|事)))?は[?？]$/u;
/**
 * 何をやるかを尋ねる話 (「今日は何をする？」「何から始めればいい？」「まず何をすればいい？」「何をすればいいか分からない」) (2026-12-29)。話のぜんぶがこの問いのときだけ読む。答えは、今日の予定。
 * 「何をする？」だけの話は、今日と言ったときだけ読む (計画の話とは限らない)。直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 */
const DO_ASK = new RegExp(
  '^(?:(?:今日|きょう|本日|今|いま|まず|最初|これから|この[後あ]と?|次|つぎ)(?:は|に)?[、,\\s]*){0,3}(?:(?:何|なに|どれ)(?:を|から)?\\s*(?:先に)?\\s*(?:(?:やれ|すれ|始めれ|はじめれ|進めれ)ば|(?:やっ|し|始め|はじめ)たら)(?:いい|よい|良い)|(?:何|なに|どれ)(?:を|から)?\\s*(?:先に)?\\s*(?:やる|する|す)べき|(?<=(?:今日|きょう|本日)(?:は|に)?[、,\\s]*(?:まず[、,\\s]*)?)(?:何|なに)を?\\s*(?:やる|する|やろう|しよう|やります|します))' +
    '(?:の|ん)?(?:です|でしょう|だろう|だっけ)?(?:か(?:な|\\s*(?:分から|わから)(?:ない|ん|なくて)(?:です)?|を?\\s*(?:教えて|知りたい)(?:です|ください|下さい)?)?)?[?？。.!！\\s]*$',
  'u',
);
/** 今日の予定を聞く話か。 */
const asksToday = (t: string): boolean => NEXT_ASK.test(t) || DO_ASK.test(plainAsk(t)) || (containsAny(t, TODAY_MARKERS) && (!OTHERS_PLAN.test(t) || containsAny(t, TODAY_MARKERS.slice(0, 4))));
const TREE_MARKERS: readonly string[] = ['全体', 'ツリー', '目標を見', 'ゴールを見', '計画を見', '目標一覧'];
const REVIEW_MARKERS: readonly string[] = ['見直して', '見直し', '計画を疑', 'レビューして'];
const DONE_MARKERS: readonly string[] = ['完了', '済み', '済', 'できた', '終わった', '終わり'];
/** 計画を確定する言葉 (「はい」「OK」は、ほかの問いへの返事でもありうる)。「進めないで」「進める前に」「進め方」「開始日」「確定申告」は違う。 */
const GO_AHEAD = /進め(?!な|ず|る前|方|ませ|られ)|(?:開始|確定)(?!日|時|前|申告|する前|しな|せず|しませ|を)|始め(?!な|ず|る前|方|ませ|られ)/u;
/** 期日を聞いた後の「はい」の言葉 (言葉の途中は読まない ——「内容はいい」「期限はいつ」「ええと」)。計画の確定は `agreesWith` が決める。 */
const OK_SAID = /ok|(?<![^\s、,。.!「『])はい(?!え|つ|ら|け)|いいよ|了解|(?<![^\s、,。.!「『])ええ(?!と|っと|ー)/u;
const saysOk = (t: string): boolean => OK_SAID.test(t) || /進め|開始/u.test(t.replace(/進め(?=な|ず|る前|方|ませ|られ)|開始(?=日|時|前|する前|しな|せず|しませ|を)/gu, ''));
/** 「進めて」の前の、わけ (「#4 は明日から始めるので、進めて」)。「#5 から進めて」「あしたから進めます」は違う。 */
const WHY_FROM = '(?<=[いだたるすう])(?<!あした|あす|きょう|きのう|しゅう|ほう|とう)から';
/** いまの日のままでよいと言う言葉 (「#4 の期限はそのままで進めて」)。 */
const KEEPS_DUE = /(?:この|その|今の|いまの)まま|(?:変え|延ばさ|伸ばさ|のばさ|ずらさ|動かさ)(?:ず|なくて|ないで)|(?:それ|これ|今|いま)で(?:いい|良い|ok|大丈夫|問題|\s*$)|[はも]\s*(?:ok|オッケー)|問題(?:な(?:い|し|く)|あり)|大丈夫/u;
/** 期日を変えないでほしいと言い終わる言葉 (「#4 の期日は変えないで」)。 */
const KEEPS_ONLY = /(?:変え|延ばさ|伸ばさ|のばさ|ずらさ|動かさ)(?:ないで|なくて(?:も)?(?:いい|大丈夫|結構))(?:です|ください|下さい|ほしい|欲しい|ね|よ|[。.!！\s])*$/u;
/** いつから始めるかの話 (「#4 は明日から始めるね」)。 */
const STARTS_WORK = /から\s*(?:始め|やる|やり|取り?掛か|着手|開始|スタート)/u;
const HELP_MARKERS: readonly string[] = ['コーチの使い方', 'コーチ 使い方', 'コーチって', 'コーチのヘルプ'];
// 以下の合図もコーチ固有の言い回しに絞る (「振り返り」「習慣」だけの一般語は拾わない)。
const WEEKLY_MARKERS: readonly string[] = ['今週の振り返り', '今週のふりかえり', '週次の振り返り', '週の振り返り', '週次レビュー', '週間レビュー', '1週間の振り返り'];
/** 進み具合を聞く話 (「進み具合を教えて」「進捗は？」「あと何件？」「どこまで進んだ？」)。話のぜんぶがこの問いのときだけ読む (「進捗を報告するメールを書いて」は、ほかの係へ)。 */
const PROGRESS_ASK =
  /^(?:(?:(?:いま|今|全体|計画|目標)の)?(?:進み具合|進捗(?:状況)?|進行状況|達成率|完了率)(?:[はを]|って)?\s*(?:どう|どのくらい|どれくらい|教えて|見せて|知りたい)?|(?:あと|残り[はが]?)\s*(?:何件|いくつ|何個|どのくらい|どれくらい)(?:残って(?:い)?る|ある)?|(?:いま|今)?(?:は)?\s*(?:どんな|どういう)\s*(?:状況|状態)|(?:いま|今|計画)の(?:状況|状態)(?:[はを]|って)?\s*(?:どう|教えて|見せて|知りたい)?|(?:どこまで|どのくらい|どれくらい|どれだけ)\s*(?:進んだ|進んで(?:い)?る|できた)|順調(?:に\s*進んで(?:い)?る)?(?=[^。.!！]*[?？か]))(?:の|か|です|ですか|ください|なってる|なっていますか)?[?？。.!！\s]*$/u;
/** 今日でない日の予定を聞く話 (「明日の予定」「明日は何をやる？」「来週の予定を教えて」)。話のぜんぶがこの問いのときだけ読む。組は、日の言葉。 */
const DAY_PLAN_ASK =
  /^(明日|あした|あす|明後日|あさって|しあさって|今週|来週|再来週|今月|来月|再来月|今年|来年|週末|月末|年末|[月火水木金土日]曜日?)(?:の|は|って)?\s*(?:予定|タスク|やる(?:こと|事)|(?:何|なに)を?\s*(?:やる|する|(?:やれ|すれ)ば(?:いい|よい|良い)|(?:やっ|し)たら(?:いい|よい|良い)|(?:やる|する|す)べき))(?:[はを]|って)?\s*(?:何|なに|どう|教えて|見せて|知りたい|出して)?(?:の|か|です|ですか|ください)?[?？。.!！\s]*$/u;
const FAIL_MARKERS: readonly string[] = ['できなかった', '出来なかった', '終わらなかった', 'やれなかった', '間に合わなかった', '進まなかった'];
// 毎週と読む言い方 (今までどおり「毎週」と「週1」)。語の中の「週1」(「来週12日」「週10分」) は読まない。
const WEEKLY_CYCLE = /毎週|(?<![来今先翌])週(?:1(?![0-9])|いち)/u;
const CANCEL_MARKERS: readonly string[] = ['キャンセル', 'やめておく', '今はいい'];
const SPLIT_CAUSE_MARKERS: Readonly<Record<SplitCause, readonly string[]>> = {
  large: ['大きすぎ', '大きい', '重すぎ', '多すぎ'],
  time: ['時間が', '時間を', '忙し', '取れな'],
  start: ['何から', '始め方', '始められ', '手が付け', '手をつけ', '分からな', 'わからな'],
};
// 「目標を変える: ○○」「期限を変える: ○○」(コロンの後ろが新しい値。コロンが無ければ使い方を案内する)。
const CHANGE_GOAL_HEAD = /(?:目標|ゴール)を(?:変え|かえ|書き換え)/;
const CHANGE_DUE_HEAD = /期限を(?:変え|かえ|延ば|伸ば|のば|ずら|更新)/;
const CHANGE_GOAL_VALUE = /(?:目標|ゴール)を(?:変え|かえ|書き換え)[^:：\n]{0,6}[:：]\s*(.+)$/;
const CHANGE_DUE_VALUE =
  /(?:期限を(?:変え|かえ|延ば|伸ば|のば|ずら|更新)[^:：\n]{0,6}|^(?:期限|締め?切り?|〆切り?)を(?:(?:延ばす|延ばして|延ばしたい|変える|変えて|変えたい)|(?:延長|延期|後ろ倒し|先送り|先延ばし)に?(?:する|して|したい)?|遅らせ(?:る|て|たい)|後ろにずら(?:す|して|したい))\s*)[:：]\s*(.+)$/;

const containsAny = (haystack: string, needles: readonly string[]): boolean => needles.some((n) => haystack.includes(n));

/** 空白の並びを 1 つにする (長い空白で読み取りの式が遅くならないように)。 */
const oneSpace = (t: string): string => t.replace(/\s+/gu, ' ');
/** 全角英数を半角にし、小文字にする (IME が「♯」と変換する番号の印も「#」にする)。 */
const fold = (t: string): string => t.normalize('NFKC').toLowerCase().replace(/♯/gu, '#');

/**
 * コーチに渡してよい発話か。**危機・他害・破壊衝動・感情の吐露は渡さない**
 * (呼び出し側はコンシェルジュの寄り添い = カウンセリングへ回す。コーチの質問に
 * 「つらい」と答えた人を、次の質問へ進めてはいけない)。
 */
export function isSafeForCoach(text: string, emotionMarkers: readonly string[]): boolean {
  if (detectCrisis(text) || detectHarmToOthers(text) || detectDestructiveUrge(text)) return false;
  const folded = fold(text);
  return !containsAny(folded, emotionMarkers);
}

/** コーチを始める発話か (状態が無いときだけ使う)。 */
export function isCoachEntry(text: string): boolean {
  return containsAny(fold(text), COACH_ENTRY_MARKERS);
}

// --- 解析 -----------------------------------------------------------------

/**
 * 一覧の番号 (発話の先頭の 1 桁)。すぐ後ろに**数える語**が付く数 (「3年目の会社員」「2人の子育て中」「3店舗を経営」) と、
 * 大きい数・小数の頭 (「1,000万円」「2.5年」) は、一覧の番号ではないので読まない。数える語で始まる別の語
 * (「3社労士」「1代表」「1店長」「2個人事業」) は番号のまま読む。
 */
const PERSONA_NUMBER =
  /^([0-9])(?![0-9a-z_])(?![.,][0-9])(?!年|歳|才|児|人(?!事|材)|名|代(?!表)|[かカヵケヶ]月|月|日(?!本)|週|社(?!労|員|長|会)|店(?!長|主|員)|校|軒|棟|級|つ(?!目|め)|期|度|次|浪(?!人)|科目|教科|[かカヵケヶ箇]所|交代|号店|世帯(?!主)|部(?!長|下)|個(?!人|目(?:です)?$)|件|台|回|千|万|億)/u;

const LIVING = '(?:[0-9一二三四五六七八九]+\\s*人|ひとり|ふたり|独り|実家|親元|寮|下宿)\\s*(?:暮らし|ぐらし)';
/**
 * 本人の住まい方を添えた「暮らし」(「1人暮らしの大学生」「大学生で一人暮らし」)。立場の話ではないので、ほかの語で決める。
 * 「一人暮らしを始めたい」のように暮らしそのものが話題なら読まない。
 */
const LIVING_NOTE = new RegExp(`${LIVING}\\s*の|(?<=[でな]\\s*|[、,]\\s*)${LIVING}(?=\\s*(?:中|です|をしています|をしている|しています)?[\\s。.!！]*$)`, 'u');
/** 本人ではなく家族の話 (「一人暮らしの大学生の息子に仕送り」)。 */
const OF_FAMILY = /の\s*(?:子|息子|娘|弟|妹|兄|姉|母|父|親|祖)|(?:息子|娘|子ども|子供|弟|妹|兄|姉|母|父)(?:さん)?\s*[がは]/u;
/** 勤め先・場所の会社と店 (「会社勤めで一人暮らし」「お店の近くで一人暮らし」)。経営の話ではないので、今までどおり「暮らし」で決める。 */
const WORKPLACE = /会社(?!員|役員|を?(?:やって|持|運営))|店(?![長主]|オーナー|を?(?:やって|持|運営))/gu;

/** ペルソナを番号か語から決める。分からなければ null。 */
export function detectPersona(text: string): PersonaId | null {
  const t = oneSpace(fold(text)).trim();
  const num = PERSONA_NUMBER.exec(t);
  if (num !== null) {
    const p = PERSONAS[Number(num[1]) - 1];
    if (p !== undefined) return p.id;
  }
  const note = OF_FAMILY.test(t) ? t : t.replace(LIVING_NOTE, ' ');
  return (note === t ? null : personaByWord(note.replace(WORKPLACE, ' '))) ?? personaByWord(t);
}

function personaByWord(t: string): PersonaId | null {
  // いちばん長く合った語で決める (同じ長さなら表の順)。先に合った物を取ると「会社員」が「会社」で経営者になる (2026-12-22)。
  let best: { readonly id: PersonaId; readonly length: number } | null = null;
  for (const p of PERSONAS) {
    for (const m of p.markers) {
      if (t.includes(fold(m)) && (best === null || m.length > best.length)) best = { id: p.id, length: m.length };
    }
  }
  return best?.id ?? null;
}

const KANJI_DIGITS: Readonly<Record<string, number>> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 「3」「1.5」「三」「十二」「二十」を数にする (99 までの漢数字。読めなければ null)。 */
function numberOf(raw: string): number | null {
  if (/^[0-9]/.test(raw)) return Number(raw);
  const k = /^([一二三四五六七八九])?(十)?([一二三四五六七八九])?$/u.exec(raw);
  if (k === null) return null;
  if (k[2] === undefined) return KANJI_DIGITS[raw] ?? null; // 「二三」は 23 とも 2〜3 とも読める
  return (KANJI_DIGITS[k[1] ?? '一'] as number) * 10 + (k[3] === undefined ? 0 : (KANJI_DIGITS[k[3]] as number));
}

/** 暦に在る `YYYY-MM-DD` か (型の絞り込みを残さない包み —— 呼び先は別の形も読むので)。 */
function isDay(v: string): boolean {
  return isCalendarDate(v);
}

/** 年・月・日を ISO 日付にする。暦に無ければ null。 */
function isoOf(year: number, month: string, day: string): string | null {
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return isDay(iso) ? iso : null;
}

// 数は、大きい数・小数の途中から掴まない (「1.5か月後」の 5・「1,500日後」の 500・「十二か月後」の二)。
const COUNT = '(?:(?<![0-9])(?<![0-9][.,])[0-9]+(?:\\.[0-9]+)?|(?<![一二三四五六七八九十百千万〇])[一二三四五六七八九十百千万〇]+)';
/** 「N年Nか月N週間N日後」(大きい単位から順に。途中の「と」と、年・月の後ろの「半」も)。「3年後半」「12月後半」「1か月後ろ倒し」の「後」は読まない。 */
const AFTER = new RegExp(
  `(?=[0-9一二三四五六七八九十百千万〇半])(?:(${COUNT})\\s*年(半)?\\s*と?\\s*)?(?:(?:(${COUNT})\\s*(?:[かカヵケヶ箇]月)(半)?|(半年))\\s*と?\\s*)?(?:(${COUNT})\\s*週間?\\s*と?\\s*)?(?:(${COUNT})\\s*日\\s*)?後(?![半ろ])`,
  'u',
);
/** 「3月後」(「か」の無い書き方)。 */
const MONTHS_AFTER = new RegExp(`(${COUNT})\\s*月後(?![半ろ])`, 'u');
/** 「N日後」などの N の上限 (打ち間違い)。 */
const MAX_AFTER_COUNT = 3650;
const HALF_YEAR_DAYS = 182;

/** 今日ではない起点 (「4月から3か月後」「来月から半年」「月曜から半年」)。 */
const FROM_OTHER_DAY = /(?:[0-9]\s*月|来月|来週|来年|年明け|年始|[春夏秋冬]|[月火水木金土日]曜日?)\s*から\s*$/u;
/** 「1年と半年」の前半。 */
const YEARS_AND = new RegExp(`${COUNT}\\s*年\\s*と?\\s*$`, 'u');
/** 相対のすぐ後ろの月 (「2年後の3月」「2年後の2028年3月」)。 */
const IN_MONTH = /^\s*の\s*(?:[0-9]{4}\s*年\s*の?\s*)?([0-9]{1,2})\s*月(?!\s*[0-9])/u;

/** 2 つの値をつなぐ言い方 (「2〜3」「2か3」「2から3」「2とか3」)。 */
const JOIN = '(?:[〜~‐-―−ー-]|から|以上|[、,]?\\s*(?:または|もしくは|あるいは|ないし|とか|or|か|や)\\s*[、,]?)\\s*';
const ABOUT = '(?:くらい|ぐらい|ほど|程度|弱|強|ちょっと|前後)?\\s*';
const AT_MOST = '(?:長くて|遅くて|遅くとも|多くて|最大|最長|約|だいたい)\\s*';
const BETWEEN = `${ABOUT}${JOIN}(?:${AT_MOST})?`;
const SPAN_UNIT = '(?:年|[かカヵケヶ箇]月|月|週間?|日)';
// 「4月1日から1年間留学するので、それまでに」は、始まる日のほうを期限に言っている。
const SPAN_AMOUNT = `(?:${COUNT}\\s*${SPAN_UNIT}(?![生目]|でも|\\s*[0-9])|半年)(?!.*(?:ので|ため|から|んで)\\s*[、,]?\\s*(?:それまで|その前))`;
/** 幅の前半 (「2か月〜」3か月後・「半年から」1年後・「3か月、長くて」半年後)。 */
const SPAN_HEAD = new RegExp(`(?:${COUNT}\\s*${SPAN_UNIT}\\s*(?:半|間|後)?|半年(?:後|間)?)\\s*(?:${BETWEEN}|[、,]\\s*${AT_MOST})$`, 'u');
/** 単位の無い前半 (「2〜」3か月後)。手前の数のほうが大きければ別の話 (「月収30万から1年後」「偏差値50から3か月後」)。 */
const BARE_HEAD = new RegExp(`(${COUNT})\\s*${BETWEEN}$`, 'u');
/** 読点で並べた数 (「2、3か月後」「1、2時間」)。後ろのほうが大きいときだけ幅と読む。「週5、30分」「高1、2年後」の数は、日数・学年。 */
const LISTED = new RegExp(`(?<!(?:週|月|高|中|小|[小中大]学|[今在]大|朝|昼|夜|晩)\\s*(?:[0-9]+\\s*(?:[〜~、,・-]|から|か)\\s*)?)(${COUNT})\\s*[、,・/]\\s*$`, 'u');
/** 幅の後半 (半年「〜1年」) と、後から始める期間 (1か月後「から始めて1年間」)。 */
const SPAN_TAIL = new RegExp(`^(?:後|間)?\\s*(?:${BETWEEN}|(?:から|スタートで|開始で)\\s*(?:始めて|スタートして|開始して)?\\s*[、,]?\\s*)${SPAN_AMOUNT}`, 'u');

/** `re` が `head` の終わりで掴んだ数が、すぐ後ろの数 `next` より小さいか。0 と読めない数は幅の前半ではない (「0から1年後」)。 */
function smaller(re: RegExp, head: string, next: string): boolean {
  const raw = re.exec(head)?.[1];
  const a = raw === undefined ? null : numberOf(raw);
  const b = numberOf(next);
  return a !== null && b !== null && a > 0 && a < b;
}
/** `head` のすぐ後ろの量が、幅の後半か (幅からは 1 つの日に決めない)。 */
const endsSpan = (head: string, next: string | undefined): boolean =>
  SPAN_HEAD.test(head) || (next !== undefined && (smaller(BARE_HEAD, head, next) || smaller(LISTED, head, next)));

/** 「N日後」の形が在れば、その場所と日付 (数が読めない・0・大きすぎる・幅で言っているなら `date` は null)。 */
function readAfter(t: string, today: string): { readonly rest: string; readonly date: string | null } | null {
  const m = AFTER.exec(t);
  const hit = m ?? MONTHS_AFTER.exec(t);
  if (hit === null) {
    const half = t.search(/半年(?!後ろ)/u);
    if (half < 0) return null;
    const head = t.slice(0, half);
    return { rest: t, date: FROM_OTHER_DAY.test(head) || YEARS_AND.test(head) || endsSpan(head, undefined) || SPAN_TAIL.test(t.slice(half + 2)) ? null : addIsoDays(today, HALF_YEAR_DAYS) };
  }
  const head = t.slice(0, hit.index);
  const rest = `${t.slice(0, hit.index)} ${t.slice(hit.index + hit[0].length)}`;
  const parts: readonly (readonly [string | undefined, number])[] =
    m === null ? [[hit[1], 30]] : [[m[1], 365], [m[3], 30], [m[6], 7], [m[7], 1]];
  if (endsSpan(head, parts.find(([raw]) => raw !== undefined)?.[0]) || SPAN_TAIL.test(t.slice(hit.index + hit[0].length))) return { rest, date: null };
  let days = m === null ? 0 : (m[2] === undefined ? 0 : HALF_YEAR_DAYS) + (m[4] === undefined ? 0 : 15) + (m[5] === undefined ? 0 : HALF_YEAR_DAYS);
  for (const [raw, unit] of parts) {
    if (raw === undefined) continue;
    const n = numberOf(raw);
    if (n === null || n > MAX_AFTER_COUNT) return { rest, date: null };
    days += n * unit;
  }
  const whole = Math.round(days);
  const date = whole <= 0 || FROM_OTHER_DAY.test(head) ? null : addIsoDays(today, whole);
  const month = IN_MONTH.exec(t.slice(hit.index + hit[0].length));
  return { rest, date: month !== null && Number(month[1]) !== Number(date?.slice(5, 7)) ? null : date };
}

/** 年を言う語 (「2028年」「令和10年」「来年」「再来年」「今年」)。年度は別の期間なので読まない。 */
const YEAR = '(?:(?<![0-9])([0-9]{4})\\s*年|令和\\s*([0-9]{1,2}|元)\\s*年|(再来年|さ来年|来年|明年|今年|本年))(?!度)';
const MONTH_DAY = '([0-9]{1,2})\\s*(?:月|\\/)\\s*([0-9]{1,2})(?![0-9])(?!\\s*\\/)';
const YEAR_MONTH_DAY = new RegExp(`${YEAR}\\s*[の、,]?\\s*(?:年?末\\s*[の、,(]?\\s*(?=12\\s*[月/]))?${MONTH_DAY}`, 'gu');
const YEAR_END = new RegExp(`${YEAR}\\s*[の、,]?\\s*(?:年末|末)`, 'gu');
const YEARS = new RegExp(YEAR, 'gu');
/** 区切りつきの日付 (「2028/3/5」「2028.3.5」「2028-3-5」)。 */
const FULL_DATE = /(?<![0-9])([0-9]{4})\s*([/.-])\s*([0-9]{1,2})\s*\2\s*([0-9]{1,2})(?![0-9])/gu;
/** 読めない年の言い方 (「来年度」「2027年度」「平成」・2 桁の年) が日付に付いている。 */
const UNREAD_YEAR = /(?:来|明|[0-9])年度|平成|昭和|(?<![0-9]|令和\s*)(?:[0-9]{2}\s*年\s*の?\s*(?:年?末|[0-9]{1,2}\s*[月/])|[0-9]\s*年\s*(?:末|[0-9]{1,2}\s*月))/u;
/** 日付から戻す言い方 (「3月31日の1週間前」)。 */
const BEFORE_DATE = new RegExp(`(?:[0-9]\\s*日?|末)\\s*の\\s*${COUNT}\\s*(?:日|週間?|[かカヵケヶ箇]月)\\s*前(?!後)`, 'u');
const BARE_MONTH_DAY = new RegExp(`(?<![0-9/])${MONTH_DAY}`, 'gu');

const DAY_TAIL = '(?:\\s*\\([^)]{1,4}\\)|\\s*[月火水木金土日]曜日?)?\\s*(?:ごろ|ころ|頃|くらい|ぐらい)?\\s*';
/**
 * 日付のすぐ後ろが、そこから始まる期間か (「4月1日から1年間」「4月1日より3か月間」「4月1日スタートで1年」「4月1日から」で言い終わる)。
 * 「4月1日から新生活なので、それまでに」「3月31日から逆算して」のように別の話が続くなら、今までどおりその日を読む。
 */
const STARTS =
  `(?:(?:から|[〜~])\\s*(?:$|[。.!！]|(?:始め|スタートし|開始し)て|(?:始める|(?:スタート|開始)(?:する)?)(?:$|(?:ので|から|予定|つもり)(?!.{0,4}(?:それまで|その前)))|の?\\s*${SPAN_AMOUNT})` +
  `|(?:より|以降|を(?:起点|始点|スタート)に|に(?:始め|スタートし|開始し)て|(?:スタート|開始|始まり)(?:で|から)?)\\s*[、,]?\\s*${SPAN_AMOUNT})`;
/** 起点として言った日。終わりの日ではないので、期限にしない。 */
const START_DAY = new RegExp(`(?:${MONTH_DAY}\\s*日?|(?<![0-9])[0-9]{4}([-.])[0-9]{1,2}\\3[0-9]{1,2})${DAY_TAIL}${STARTS}`, 'u');
const START_YEAR_END = new RegExp(`年末\\s*${STARTS}`, 'u');
/** 日の幅の候補 (「3月30〜31日」「3月30日か31日」「3/30-31」「3月30日、31日」)。 */
const DAY_SPAN = new RegExp(
  `(?<![0-9])[0-9]{1,2}\\s*[月/]\\s*([0-9]{1,2})(?![0-9])\\s*日?${DAY_TAIL}(?:${JOIN}|[と、,・]\\s*)([0-9]{1,2})(?:\\s*日(?!間|前|でも|ごと|おき|に\\s*[0-9])|(?=\\s*(?:$|まで)))`,
  'gu',
);
/** 後ろの日のほうが先のときだけ、日の幅と読む (「3月30日、1日30分」「3月31日か1日でも早く」は幅ではない)。 */
const hasDaySpan = (t: string): boolean => [...t.matchAll(DAY_SPAN)].some((m) => Number(m[1]) < Number(m[2]) && Number(m[2]) <= 31);

/** 年を言う語 (`YEAR` の 3 つの組) を西暦にする。 */
function yearOf(four: string | undefined, reiwa: string | undefined, word: string | undefined, today: string): number {
  if (four !== undefined) return Number(four);
  if (reiwa !== undefined) return 2018 + (reiwa === '元' ? 1 : Number(reiwa));
  const now = Number(today.slice(0, 4));
  return word === '再来年' || word === 'さ来年' ? now + 2 : word === '来年' || word === '明年' ? now + 1 : now;
}

/**
 * 日付そのもの (「2028年3月5日」「来年3月5日」「3月5日」「年末」) を読む。`after` は同じ発話の「N日後」の日付。
 * 違う日を 2 つ言っていれば、どちらが期限か決めない (null)。年を言わない日は、月と日だけを比べる。
 */
function readDate(t: string, today: string, after: string | null): string | null {
  if (BEFORE_DATE.test(t) || START_DAY.test(t) || hasDaySpan(t)) return null;
  const dated: (string | null)[] = [];
  let rest = t;
  const take = (re: RegExp, read: (m: readonly (string | undefined)[]) => string | null): void => {
    for (const m of rest.matchAll(re)) dated.push(read(m));
    rest = rest.replace(re, ' ');
  };
  take(FULL_DATE, (m) => isoOf(Number(m[1]), String(m[3]), String(m[4])));
  take(YEAR_MONTH_DAY, (m) => isoOf(yearOf(m[1], m[2], m[3], today), String(m[4]), String(m[5])));
  take(YEAR_END, (m) => isoOf(yearOf(m[1], m[2], m[3], today), '12', '31'));
  const days = [...rest.matchAll(BARE_MONTH_DAY)].map((m) => `${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`);
  if (days.length === 0 && rest.includes('年末')) {
    if (START_YEAR_END.test(rest)) return null;
    days.push('12-31');
  }
  if (after !== null) dated.push(after);
  const one = dated[0];
  if (one !== undefined) return one !== null && dated.every((d) => d === one) && days.every((d) => one.endsWith(d)) ? one : null;
  const day = days[0];
  if (day === undefined || days.some((d) => d !== day) || UNREAD_YEAR.test(t)) return null;
  // 年を言わない「3月5日」「年末」は、次に来るその日。
  const now = Number(today.slice(0, 4));
  const next = [now, now + 1].map((y) => `${y}-${day}`).find((iso) => isDay(iso) && iso >= today) ?? null;
  if (next === null) return null;
  // 離れた所で先の年を言っている (「来年は受験で、2月25日」) なら、その年と合うときだけ読む (今年・過ぎた年は経緯で、期限の年ではない)。
  const named = [...t.matchAll(YEARS)].map((m) => yearOf(m[1], m[2], m[3], today)).filter((y) => y > now);
  return named.length === 0 || named.includes(Number(next.slice(0, 4))) ? next : null;
}

// 答え全体がこの形のときだけ読む言い方。前後に別の話が在れば、今までどおり聞き返す。
const WHOLE_HEAD = '^[「『\\s]*(?:約|だいたい|大体|遅くとも|遅くても|できれば)?\\s*';
const WHOLE_TAIL = '\\s*(?:くらい|ぐらい|ごろ|ころ|頃)?\\s*(?:まで)?\\s*(?:に\\s*は?|で)?\\s*(?:達成したい|終わらせたい|お願いします)?[」』]?(?:です)?[」』\\s。．.!！]*$';
/** 月の終わり (「3月末」「来年3月末」「来月末」「3月中」「3月いっぱい」「月末」) と、年の終わり (「年内」「来年中」)。 */
const MONTH_END = new RegExp(`${WHOLE_HEAD}(?:(?:${YEAR}\\s*の?\\s*)?([0-9]{1,2})\\s*月|(今月|来月|再来月|(?=月末)))\\s*の?\\s*(?:月?末日?|終わり|(?<!の\\s?)中(?!\\s*[頃ごこくぐ])|いっぱい)${WHOLE_TAIL}`, 'u');
const YEAR_WHOLE = new RegExp(`${WHOLE_HEAD}(?:年内(?:\\s*いっぱい)?|${YEAR}\\s*(?:中(?!\\s*[頃ごこくぐ])|いっぱい))${WHOLE_TAIL}`, 'u');
/** これからの長さ (「3か月以内」「3か月で」「1年」「あと2週間」)。「30日」は日付とも読めるので「30日間」「30日以内」だけ。「8年」は年号とも、「3年までに」は学年とも読めるので読まない。 */
const LENGTH = new RegExp(
  `${WHOLE_HEAD}(?:あと|残り|今から|今日から|これから)?\\s*((?:[1-5]|[一二三四五])\\s*年(?:\\s*半)?(?!\\s*(?:くらい|ぐらい)?\\s*(?:まで|ごろ|ころ|頃|に))|(?:10|[6-9]|[六七八九十])\\s*年(?:\\s*半|(?=\\s*(?:間|以内)))|(?:半年|${COUNT}\\s*(?:[かカヵケヶ箇]月)(?:\\s*半)?|${COUNT}\\s*週間|${COUNT}\\s*日(?=\\s*(?:間|以内))|(?<=(?:あと|残り)\\s*)${COUNT}\\s*日|[0-9]{3}\\s*日))\\s*間?\\s*(?:くらい|ぐらい|ほど|程度)?\\s*(?:以内|で)?${WHOLE_TAIL}`,
  'u',
);

/** その月の最後の日。 */
function monthEnd(year: number, month: number): string | null {
  const first = month === 12 ? isoOf(year + 1, '1', '1') : isoOf(year, String(month + 1), '1');
  return first === null ? null : addIsoDays(first, -1);
}

/** 答え全体が、月や年の終わり・これからの長さだけを言っているか。 */
function readWhole(t: string, today: string): string | null {
  const now = Number(today.slice(0, 4));
  const m = MONTH_END.exec(t);
  if (m !== null) {
    if (m[4] === undefined) {
      const ahead = Number(today.slice(5, 7)) + (m[5] === '来月' ? 1 : m[5] === '再来月' ? 2 : 0);
      return ahead > 12 ? monthEnd(now + 1, ahead - 12) : monthEnd(now, ahead);
    }
    const month = Number(m[4]);
    if (month < 1) return null; // 13 月より先は、次の月が暦に無いので null になる
    if (m[1] !== undefined || m[2] !== undefined || m[3] !== undefined) return monthEnd(yearOf(m[1], m[2], m[3], today), month);
    // 年を言わない「3月末」は、次に来るその月の終わり。
    return monthEnd(month < Number(today.slice(5, 7)) ? now + 1 : now, month);
  }
  const y = YEAR_WHOLE.exec(t);
  if (y !== null) return isoOf(yearOf(y[1], y[2], y[3], today), '12', '31');
  const length = LENGTH.exec(t)?.[1];
  return length === undefined ? null : (readAfter(`${length}後`, today)?.date ?? null);
}

/** 長さ 1 つ (「3か月」「1年半」「半年」「2週間」「10日」)。 */
const ONE_LENGTH = `(?:半年|${COUNT}\\s*(?:年(?:\\s*半)?|[かカヵケヶ箇]月(?:\\s*半)?|週間?|日))`;
const LENGTH_PARTS = new RegExp(`^(?:(半年)|(${COUNT})\\s*(?:(年)|([かカヵケヶ箇]月)|(週間?)|日)\\s*(半)?)$`, 'u');
// 期限を延ばす頼みの文は、文全体がその頼みのときだけ読む (「期限を延長する連絡を追加」「納品の期限を3か月延長して」はほかの用件)。
/** 目標の期限の呼び方 (「期限」「計画の期限」「目標の締め切り」)。ただの「締め切り」「期日」は、タスクの日。 */
const GOAL_NAME = '(?:(?:(?:目標|計画|全体|ゴール)の)?期限|(?:目標|計画|全体|ゴール)の(?:期日|日付|締め?切り?|〆切り?|納期))';
const DUE_WORD = '(?:目標の|計画の)?(?:期限|期日|締め?切り?|〆切り?)\\s*(?:だけ|のみ)?\\s*[をのはも]?\\s*';
const EXTEND_STEM = '(?:(?:延ば|伸ば|のば)(?:す|して|したい|します|そう)|遅らせ(?:る|て|たい|ます|よう)|(?:延長|延期|後ろ倒し|先送り|先延ばし)(?:で(?=\\s*(?:お願い|[。．.!！]|$))|を(?=\\s*お願い)|に?(?:する|して|したい|します|しよう)?)|後ろ(?:に|へ)(?:ずら(?:す|して|したい|します|そう)|(?=\\s*(?:お願い|[。．.!！]|$)))|(?<=[年月週日間半分]\\s*)足(?:す|して|したい|します))';
const PLEASE = '(?:です(?:ね|よ)?|よ?ね|よ|くれ|ちょうだい|(?:いただける|頂ける|もらえる)と(?:助かり|うれしい|嬉しい|幸い|ありがた)(?:ます|です|い|いです)?|(?:いただければ|もらえれば)(?:幸い|助かり|うれしい|嬉しい)?(?:です|ます)?|(?:もらいたい|いただきたい)(?:です)?|(?:ください|下さい)(?:ね|ませ)?|(?:ほしい|欲しい)(?:です)?|(?:(?:よろしく|宜しく)\\s*)?お願い(?:します|致します|いたします|です|ね)?|(?:くれる|もらえる|いただける|くれます|もらえます|いただけます)(?:でしょう)?か?\\s*[?？]?|(?:くれ|もらえ|いただけ|ください)(?:ません|ない)(?:(?:でしょう)?か(?:な|ね)?|\\s*[?？])\\s*[?？]?|もらっても?いい(?:です)?か?\\s*[?？]?)?';
/** 延ばす頼みの言い終わり (「延ばして」「延長したいです」「延ばしてもらえますか？」)。打ち消し (「延ばしてくれません」)・「延ばす？」には当たらない。 */
const EXTEND_END = `${EXTEND_STEM}\\s*${PLEASE}[\\s。．.!！]*$`;
const HOW_LONG = `(?:あと|さらに|もう)?\\s*(?:約|だいたい|およそ)?\\s*(${ONE_LENGTH})\\s*間?\\s*分?\\s*(?:くらい|ぐらい|ほど|程度|だけ)?\\s*`;
/** 「期限を3か月延ばして」。「期限を」が無い「3か月延ばして」は、ほかの物を延ばす話でもありうるので確かめる。 */
const EXTEND_BY = new RegExp(`^(${DUE_WORD})?${HOW_LONG}${EXTEND_END}`, 'u');
/** 頼みか確かめる問いか決まらない「期限を3か月延ばす？」「期限を3か月延ばしてもいい？」の長さ。変えずに、何日になるかを言う。 */
const EXTEND_BY_ASK = new RegExp(`^${DUE_WORD}${HOW_LONG}${EXTEND_STEM}`, 'u');
/** 「期限を9月30日まで延ばして」。 */
const EXTEND_TO = new RegExp(`^${DUE_WORD}(.{2,20}?)\\s*(?:まで|に)\\s*${EXTEND_END}`, 'u');
/** 「今の期限から1年後」「契約から1年後」「もう1年後」の 1 年後は、今日からではない。 */
const OTHER_START = /期限|期日|締|さらに|(?:もう|あと).*後|(?<!今日|今|いま|本日|これ)から.*後/u;
/** 延ばす頼みとして言い切ったコロンの前 (「期限を延ばす:」)。「期限を延ばす理由:」「期限を延ばしていい？:」では変えない。 */
const EXTEND_COLON = new RegExp(`${EXTEND_STEM}\\s*${PLEASE}\\s*[:：]\\s*$`, 'u');
/** ほかの物の期限 (「#4 の期限を」「納品の期限を」「追加: 期限を」)。目標の期限ではない。 */
const OTHER_OWNER = /(?:#[0-9]+\s*(?:の(?:件|タスク|方|ほう)?|だけ|のみ|について|に関して|は|を|、|,|\s)*(?:(?:今|いま|現在|元)の|提出|完了|終了|納品|作業|対応|最終|入稿|申込|申請|支払い?|返答|回答|報告|新しい|その)*|追加.*|(?<!目標|計画|ゴール|全体|達成|最終|コーチ|今|いま|現在|今回|私|自分|こ|そ)の)\s*$/u;
/** 「期限を1か月ずらして」。 */
const SHIFT_BY = new RegExp(`^${DUE_WORD}${HOW_LONG}ずら(?:す|して|したい|します|そう)\\s*${PLEASE}[\\s。．.!！]*$`, 'u');
/** 「計画を1か月延ばして」「スケジュールを1週間後ろ倒しして」の長さ。目標の期限のことかを確かめる。 */
const PLAN_LATER = new RegExp(`^(?:目標|(?:計画|スケジュール)(?:全体)?|全体)(?:の(?:日程|スケジュール))?\\s*[をは]\\s*${HOW_LONG}${EXTEND_END}`, 'u');
/** 文のどこかで言った、延ばす長さ。 */
const LATER_BY = new RegExp(`${HOW_LONG}${EXTEND_STEM}`, 'u');
/** 長さを 1 つに決めずに延ばす頼み (「期限を延ばしたい」「期限をもう少し延ばして」「期限を2〜3か月延ばしてもいい？」)。 */
const EXTEND_ASK = new RegExp(
  `^${DUE_WORD}(?:(?:もう|あと)?(?:少し|ちょっと|ちょい)|もっと|さらに|しばらく|数\\s*(?:日|週間?|[かカヵケヶ箇]月)間?|[0-9一二三四五六七八九十〜~、,・かカヵケヶ箇月年週日間半らとあもう\\s-]{1,14})?(?:だけ|ほど|くらい|ぐらい)?\\s*${EXTEND_STEM}\\s*(?:も?(?:いい|よい|良い|よろしい|大丈夫|ok|構わない))?${PLEASE}(?:です|の?ですが|んですが|んです|んだけど|けど|(?<=たい)な|と思う|と思います|と思って(?:い)?(?:る|ます)|かな|よ?ね|か)*[\\s。．.!！?？:：]*$`,
  'u',
);

/** 目標の期限の頼みの始まり (コーチの言い方で、タスクの日は「期日」)。 */
const GOAL_SOFT = '^(?:(?:やっぱり?|やはり|できれば|できたら|可能(?:なら|であれば)|なるべく|でも|あと|それと|次に|次は)[、,\\s]*)*';
const GOAL_HEAD = new RegExp(`${GOAL_SOFT}(?:目標|計画|ゴール|全体|期限)`, 'u');
/** 日を動かす名詞 (「延長して」「変更できますか」)。 */
const MOVE_NOUN = '延長|延期|変更|移動|後ろ倒し|先送り|先延ばし';
/** できるかを聞く言い方と、決まった事を言う言い方 (「延ばせますか」「延長できますか」「延ばすことになりました」)。「…してもいいですか」と同じに、変えずに確かめる。 */
const PERMIT = new RegExp(
  `(?:(延ば|伸ば|のば|ずら)(?:(?:せ|すこと(?:は|が)?\\s*(?:でき|出来))(?:る|ます|ません|ない)(?:です|でしょう)?(?:か(?:な|ね)?\\s*[?？]?|[?？])|すことに(?:し|な)(?:た|った|ました|りました))|(${MOVE_NOUN}|に)(?:(?:する(?:の|こと))?(?:は|が)?\\s*(?:(?:でき|出来)(?:る|ます|ません|ない)(?:です|でしょう)?(?:か(?:な|ね)?\\s*[?？]?|[?？])|可能(?:です|でしょう)?か\\s*[?？]?)|(?:する)?ことに(?:し|な)(?:た|った|ました|りました)))$`,
  'u',
);
/** 頼みの文の飾りを外す (「延ばしておいて」「延ばしといて」→「延ばして」・全体を囲む「」・終わりの絵文字と「ー」「〜」「笑」)。 */
const plainAsk = (t: string): string =>
  oneSpace(fold(t))
    .replace(/\s*(?:\((?:笑|汗|泣)\)|笑)(?=[。.!！\s]*$)/u, '')
    .replace(/^[「『\s]+|(?<![」』\s。．.!！ー〜~♪\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D])[」』\s。．.!！ー〜~♪\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]+$/gu, '')
    .replace(/(?:ておい|とい)て/gu, 'て')
    .replace(/頂(?=[いかきくけこ])/gu, 'いただ')
    .replace(/ひと月/gu, '1か月')
    .replace(/しめ(?:切り?|きり)|〆(?!切)/gu, '締め切り')
    .replace(/(?<=延ば|伸ば|のば|ずら)させて(?=ください|下さい|もら|いただ|ほしい|欲しい|$)/u, 'して')
    .replace(new RegExp(`(?<=${MOVE_NOUN})させて(?=ください|下さい|もら|いただ|ほしい|欲しい|$)`, 'u'), 'して')
    .replace(/しましょう(?:か)?$/u, (m) => (m.endsWith('か') ? 'してもいいですか' : 'します'))
    .replace(/(?<=延ば|伸ば|のば|ずら)すことに(?:する|します)$/u, 'します')
    .replace(new RegExp(`(?<=${MOVE_NOUN}|に)(?:する)?ことに(?:する|します)$`, 'u'), 'します')
    .replace(PERMIT, '$1$2してもいいですか')
    .replace(/(?:変え|かえ)(?:られ|ること(?:は|が)?\s*(?:でき|出来))(?:る|ます|ません|ない)(?:です|でしょう)?(?:か(?:な|ね)?\s*[?？]?|[?？])$/u, '変えてもいいですか');

// タスクの期日を動かす頼み (「#4 を1週間延ばして」)。番号と題を除いた後ろを「期限を…」の形にそろえ、長さの言い方は上と同じ式で読む。
const TASK_DUE_WORD =
  /^(?:(?:(?:完了|終了|提出)予定|予定|期限)日|(?:完了|終了|提出|達成)(?:予定|目標|見込み|時期)(?=\s*[をは:])|終わり(?=\s*を)|(?:完了|終了|提出)日(?=\s*[をは:])|日程|予定(?=\s*[をは])|完了(?=\s*(?:を(?!\s*(?:戻|取|未))|は\s*[0-9明来再年月]))|(?:(?:提出|完了|終了|納品|作業|対応|最終|入稿|申込|申請|支払い?|返答|回答|報告)の?|(?:今|いま|現在|元)の|新しい|その|この)?(?:期限|期日|締め?切り?日?|〆切り?)|納期|日付)\s*(?:だけ|のみ)?\s*[をはもがの]?[、,\s]*/u;
/** 前にも後ろにも動かす言葉 (「1週間後にずらして」は、いまの期日からとも今日からとも読める)。 */
const SHIFT = '(?:ずら(?:す|して|したい|します|そう)|(?:回|移)(?:す|して|したい|します)|(?:持ち?越|繰り?越)(?:す|し(?:て|たい|ます|で)?)|移動(?:する|して|したい|します|で)?)';
const CHANGE = '(?:(?:変え|かえ)(?:る|て|たい|ます)|(?:変更|設定)(?:を(?=\\s*お願い)|する|して|したい|します|で)?|戻(?:す|して|したい|します))';
/** 「9月30日まで延ばして」「明日に変えて」「3日後にして」。「明日にしてもいい」「明日にしますか」「明日にしたいんだけど」は、変えずに確かめる。 */
const TASK_TO = new RegExp(
  `^期限を([^。]{2,20}?)\\s*(?:まで|に|へ|で)\\s*(?:(${EXTEND_STEM})|(${SHIFT})|${CHANGE}|する|して|したい|します|しよう|しましょう)\\s*((?:も?(?:いい|よい|良い|よろしい|大丈夫))?(?:です)?か|も?(?:いい|よい|良い|よろしい|大丈夫)|んだけど|んですが|の?ですが|けど|と思う|と思います|かな)?${PLEASE}$`,
  'u',
);
/** 動詞の無い「明日に」「9月30日まで」「9月30日でお願いします」「9月30日がいいです」と、「期日は9月30日」。「期日は9月30日ですか」は確かめる。 */
const TASK_IS = new RegExp(`^期限を([^。]{2,20}?)\\s*(まで|に|で(?!す)|[がで](?:いい|良い|よい|大丈夫|ok|問題(?:ない|なし|ありません))|で頼(?:む|みます)|で進めて)?\\s*(?:${PLEASE}|((?:です)?か(?:な|ね)?))$`, 'u');
/** 「期日を変える: 9月30日」「延ばす: 1週間」「期日: 9月30日」と、コロンを落とした「期日を変える 9月30日」。 */
const TASK_COLON = new RegExp(`^期限を(?:(${EXTEND_STEM}|${SHIFT}|${CHANGE})(?:\\s*[:：]|\\s(?=[0-9一二三四五六七八九十半来再今明月年]))|\\s*[:：])\\s*(.+)$`, 'u');
/** 日ではない時を言う値 (「確定申告が終わった後」「完了してから」)。 */
const AFTER_THAT = /(?:(?<![最今前午])後|あと|[てで]から)$/u;
/** 長さだけ要ると言う「もう1週間ほしいです」「あと1週間ください」。延ばしてよいかを確かめる。 */
const NEED_LONG = new RegExp(`^期限を${HOW_LONG}(?:ほしい|欲しい|必要|ください|下さい|いただきたい|もらいたい)(?:です)?(?:が|けど)?$`, 'u');
/** いつにするかを言わない「期日を変えたい」。 */
const TASK_ASK = new RegExp(`^期限を(?:${SHIFT}|${CHANGE})\\s*(?:も?(?:いい|よろしい)(?:ですか)?)?${PLEASE}[\\s?？:：]*$`, 'u');
/** いまの期日や、延ばせる日を聞く「期日はいつ？」「いつまで延ばせる？」。いまの日を言って、いつにするかを聞く。 */
const TASK_WHEN = /^期限を(?:いつ|何日|どこ)(?:まで|頃|ごろ|が|に|なら|\s)*(?:延ばせ(?:る|ます)|伸ばせ(?:る|ます)|いい|良い|よい|でき(?:る|ます)|する|します)?(?:です|でした|でしたっけ|だっけ|なの)?か?(?:な|ね)?[\s?？]*$/u;
/** 終える日の予定 (「4月10日に完了予定」「明日までに終わらせる」「明日やる」)。済んだ報告ではないので、その日でよいかを確かめる。 */
const TASK_PLAN =
  /^期限を([^。]{2,20}?)\s*(?:(?:まで)?(?:には?)?\s*(?:(?:完了|達成|提出|実施|対応)(?:する|します|したい|させる|させたい|させます)?の?(?:予定|つもり|見込み|目標)|(?:(?:完了|達成|提出|実施|対応)(?:する|します|したい|させる|させたい|させます)|(?:終わらせ|終え|仕上げ|片付け|進め)(?:る|ます|たい)|や(?:る|ります|りたい))(?:予定|つもり)?|(?:(?:完了|達成|提出|実施|対応)?(?:でき|出来)(?:る|ます|そう)|(?:完了|達成)し(?:そう|ます)|終わ(?:る|ります|りそう|れ(?:る|ます|そう))|終えられ(?:る|ます|そう)|間に合(?:う|います|いそう)))|までに\s*(?:完了|達成|提出))(?:です|だ)?$/u;
/** 長さの後ろに「後」が付いた値 (「1週間後」)。 */
const LENGTH_AFTER = new RegExp(`^(?:約|だいたい)?\\s*(${ONE_LENGTH})後\\s*(?:くらい|ぐらい)?$`, 'u');
/** いまの期日から数える日 (「期日の1週間後にして」「いまの期日から1週間延ばして」)。 */
const FROM_DUE = new RegExp(`^(?:(?:いま|今|現在)の\\s*)?(?:期限|期日|納期|締め?切り?日?|〆切り?|(?:完了)?予定日)\\s*(?:の\\s*(?=.*後)|から\\s*)(${ONE_LENGTH})\\s*間?\\s*(?:後\\s*(?:に|へ|まで)?)?\\s*(?:${EXTEND_STEM}|${SHIFT}|${CHANGE}|する|して|したい|します)?\\s*${PLEASE}$`, 'u');
/** 日だけの値 (「20日」)。何月かも、長さかも決まらない。 */
const NTH_DAY = /^([0-9]{1,2})\s*日$/u;
/** 済んだ話の中で言う、延ばした事 (「1週間延期、昨日完了しました」)。 */
const PUT_OFF_NOUN = new RegExp(`(?:${MOVE_NOUN}|越し)$`, 'u');
/** 長さ 1 つだけの値 (「3日」「2週」)。 */
const BARE_LENGTH = new RegExp(`^(${ONE_LENGTH})$`, 'u');
/** 日付の言葉だけでできた値 (「9月30日の会議の前」「1日30分」「今日で終わり」「週3」は違う)。 */
const DATE_ONLY =
  /^(?!.*(?:週\s*[0-9一二三四五六七](?!\s*[日間])|半日))(?=.*(?:[年月日週曜末旬後先春夏秋冬盆/.-]|連休|あした|あす|あさって))(?:[0-9一二三四五六七八九十]|年(?:度|明け|始め?|内)?|[かカヵケヶ箇]|[月火水木金土日]|曜|週|間|半|後|(?<=[年月日週間])先|末|[上中下]旬|中(?!旬)|頭|初め|始め|(?<=[月年週の])終わり|いっぱい|再?来|翌|今|本|明|令和|元|次|春|夏|秋|冬|連休|正月|お?盆|あした|あす|あさって|から|これ|遅くとも|できれば|約|だいたい|頃|ごろ|ころ|くらい|ぐらい|ほど|以内|まで|に|の|で(?!す)|です|[()、,/.〜~\s-])+$/u;
/** 日付に添えても、日を変えない言葉。 */
const DAY_EXTRA = /^(?:約|だいたい|大体|遅くとも|遅くても|できれば|あと|今日から|今から|これから|頃|ごろ|ころ|くらい|ぐらい|ほど|以内|まで|に|の|で|です|中|いっぱい|日|[()、,.\s])*$/u;
/** 日付の後ろに付いて、その日の近くを言う言葉 (「4月10日の会議の前」)。「12/20に終わっていたので完了」「年末まで毎日やること」は、日の話ではない。 */
const NEAR_DAY = /^日?\s*(?:\([^)]*\)|[月火水木金土日]曜日?)?\s*(?:$|の(?!.*(?:完了|終わり|取り?消|優先|習慣|毎日|毎週|半分)$)|前|後|か(?!ら)|または|朝|昼|夕|夜|午[前後])/u;
/** 読めた日の、前か後ろの日を言う言葉 (「4月10日の翌日」)。読めた日を勧めずに、日を聞き直す。 */
const OTHER_DAY = /前日|翌|明くる|次の(?:日|週|月)/u;
/** わけを言う「から」(「忙しいから」「雨だから」) の前の字。「会議から3日後」の「から」は、数え始めを言う。 */
const BEFORE_REASON = '[いだたうくぐすつぬぶむるん]';
/** ほかの物から数える日 (「会議の3日後」「納品から1週間後」)。今日から数えた日を勧めずに、日を聞き直す。 */
const FROM_OTHER = new RegExp(`(?<!^|今日|今|いま|本日|これ|\\s)(?:(?<!${BEFORE_REASON}(?<!あした|あす))から|の)\\s*(?:約|だいたい)?\\s*${ONE_LENGTH}\\s*後`, 'u');
/** いまの期日からさらに動かす言い方 (「もう1週間後にして」「もう1週間」)。「あと」は、今日からとも読める。 */
const MORE_LENGTH = new RegExp(`^(さらに|もう|あと)\\s*(${ONE_LENGTH})\\s*(?:後|だけ|ほど|くらい|ぐらい)?$`, 'u');
/** 今日から数える長さだと言う言葉。 */
const FROM_TODAY = /以内|今から|今日から|本日から|これから|残り/u;

/** 番号のすぐ後ろの、頼みを変えない言葉 (「を」「だけ」「のタスク」「の残りを」「に」「を両方」「の件ですが」「やっぱり」)。 */
const TASK_OPENING = /^[」』】\s:：、,]*(?:まで(?=\s*(?:の(?:タスク|分)|[をはも、])))?(?:の(?:タスク|件|方|ほう))?(?:の?(?:残り|続き|仕上げ)(?:の(?:分|作業|部分))?)?(?:だけ|のみ)?(?:について|に関して)?\s*(?:の?を|[はが]|も(?!う)|の(?!ば)|に(?=\s*(?:あと|さらに|もう)?\s*[0-9一二三四五六七八九十半]))?[、,\s]*(?:(?:両方(?:とも)?|どちらも|全部|すべて|全て|それぞれ|一緒に)(?:[をは]|も(?!う))?[、,\s]*)?(?:(?:やっぱり?|やはり|とりあえず|いったん|一旦|どうか|できたら|できれば|可能なら|なるべく|今回(?:だけ|は)?|ひとまず|なん(?:だ|です)(?:けど|が)|ですが|ですけど|だけど)[、,\s]*)*/u;
/** 「…ので、残りを1週間延ばして」の「残りを」。 */
const REST_OF = /^(?:残り|続き|仕上げ)(?:の(?:分|作業|部分))?\s*[をはも]?\s*/u;
/** 前置き (「じゃあ」「えっと」「はい、」)。聞いた日への答えの前で読み飛ばす。 */
const FILLER = '(?:(?:じゃあ?|それでは|それなら|では|はい|うん|いいよ|ok|了解|(?:わか|分か)りました|とりあえず|いったん|一旦|えっと|ええと|えーと|あの|うーん|んー|そうですね|いや|いえ|違(?:う|います)|あっ?(?=[、,。\\s])|ああ)(?:です|しました)?[、,。．.!！…\\s]*)';
const ANSWER_LEAD = new RegExp(`^[「『\\s]*${FILLER}{0,3}`, 'u');
/** 頼みの前に言う、頼みを変えない言葉 (「やっぱり」「すみませんが、」「お疲れさまです。」)。 */
const LEAD_WORD = `(?:${FILLER}|(?:追加で|加えて|すみません|申し訳(?:ありません|ないです|ない|ございません)|ごめん(?:なさい)?|お疲れ(?:さま|様)?|おはよう(?:ございます)?|こんにちは|こんばんは|お手数です|急です|やっぱり?|やはり|あと|それと|それから|それで(?=[、,\\s])|次に|次は|まず(?:は)?|今日は|今回は|どうか|できたら|できれば|できましたら|可能(?:なら|であれば)|なるべく|でも)(?:です|でした)?(?:が|けど)?[、,。．.!！\\s]*)`;
/** 番号の前の言葉が、頼みを変えない物だけか。 */
const TASK_LEAD = new RegExp(`^[「『【\\s・*-]*(?:[0-9]{1,2}[.)]\\s*)?${LEAD_WORD}{0,4}(?:タスクの?\\s*)?$`, 'u');
/** 頼みの後ろに添える、頼みを変えない言葉 (「よろしく」「お願いします」)。 */
const COURTESY = /^(?:(?:あと|他|ほか|残り|それ以外|その他|それで|これで)は?\s*(?:その(?:まま)?|この(?:まま)?|今のまま|これ|それ)?(?:で)?\s*(?:いい|良い|大丈夫|ok|オッケー|問題(?:な(?:い|し)|ありません))(?:です)?(?:よ|ね)?|(?:よろしく|宜しく)(?:お願い(?:し|致し|いたし)ます|です|ね)?|お願い(?:し|致し|いたし)ます|お願いね?|頼みます|頼む|助かる|助かります|ありがとう(?:ございます)?|すみません|ごめん(?:なさい)?ね?)?[、,。．.!！\s]*$/u;
/** 頼みを打ち消す・取り下げる・条件にする・人の言葉だと言う語と、ほかの頼み。これが在れば、そのまま動かさずに確かめる。 */
const NOT_PLAIN =
  /もし|なら(?!べ)|たら|れば|場合|とき(?!どき)|やめ|止め|中止|取り?消|キャンセル|なし|嘘|冗談|じゃな|ではな|かも|どう(?!しても|か)|だめ|ダメ|駄目|やっぱ|いい(?:です|や)|結構|大丈夫|そのまま|し(?:ない|なくて)(?:で|いい|ください)|(?:延ばさ|伸ばさ|ずらさ|変え)な|間違|違[うい]|待っ|待て|保留|不要|いらな|いりま|必要(?!な(?:ので|んで|ため|のだ))|なくな|忘れて|(?:と|って)(?:言|い[うっわ]|思|聞|頼|伝)|[?？]|追加(?=\s*(?:し|する|を|お願い|[:：]|$))|足し|やり直|見直|今日の予定|教え|見せ|(?:目標|計画|期限|全体)を/u;
/** 前の頼みに続く言い方 (「…延ばして、と言われた」「…延ばして、は無理」)。 */
const CONTINUES = /^(?:と(?!て|り|に)|って|なんて|のは?|は|が|も(?!う)|なら|か)/u;
/** 文が言い終わる「が」(「忙しいですが」「行ったが」)。「会議が」の「が」は違う。 */
const ENDING_GA = '(?<=です|ます|[ただ]|[しなたよ]い)(?<!あした)が';
/** わけの終わりになる言葉。1 つ目の組 (「ので」「から」「ため」「都合で」) の前には、日付が在ってもよい。 */
const REASON_END = new RegExp(
  `((?:ので|(?<=${BEFORE_REASON})(?<!あした|あす)(?:から|んで)|ため(?:に)?|(?:都合|関係|事情|影響)で|(?:だった|でした|です)(?:けど|が))[、,。\\s]*)|(?:(?<!すべ|全)て|で|(?<=[いだるたんす])し(?!あさって)|けど|${ENDING_GA}|ない|ません|です|ます|(?<!ま)た)[、,。\\s]*`,
  'gu',
);
/** わけや、添えた話の終わり方 (「忙しいので」「体調が悪い」「急用ができた」)。名詞で言い終わる物 (「の会議」) は、何の話か決まらない。 */
const ASIDE_END = new RegExp(`(?:ので|から|ため(?:に)?|(?<!すべ|全)て|で|し|けど|終わり|無理|限界|手一杯|${ENDING_GA}|[ただるうくすんい]|(?:です|ます)(?:よ|ね)?)[、,。\\s]*$`, 'u');
/** 目標の期限の頼みの前置き (「やっぱり期限を3か月延ばして」「はい、」「忙しいので」「今月は忙しいです。」)。 */
const GOAL_WHY = `(?:${LEAD_WORD}|[^#:：。!！「」]{1,60}?(?:(?:ので|(?<=${BEFORE_REASON})(?<!あした|あす)(?:から|んで)|ため(?:に)?|くて|けど|ずに|前に|${ENDING_GA})[、,\\s]*|(?:です|ます|[ただるいん])[。!！]\\s*)){1,3}`;
/** `GOAL_WHY` の後ろに、目標の期限の頼みが続くか。 */
const GOAL_LEAD = new RegExp(`^${GOAL_WHY}(?=(?:(?:目標|計画)の)?(?:期限|期日|締|〆)|(?:(?:目標|計画|スケジュール|全体)[^、。]{0,6}[をは]\\s*)?${HOW_LONG}${EXTEND_STEM})`, 'u');
/** 目標の期限を動かす話 (読み切れなくても、「はい」「了解」を拾って計画を確定しない)。 */
const GOAL_MOVE = /(?:期限|期日|締め?切り?|〆切り?|納期)[^。、]{0,20}?(?:(?:延ば|伸ば|のば|ずら)(?!さ)|遅ら|延長|延期|変え(?![なず])|変更|早め|(?:に|まで)して)/u;
/** 頼みの後ろの、計画の確定 (「期限を1か月延ばして。進めて」)。 */
const THEN_GO = /(?<=て|です|ます|ください|お願い)[、,。.!！\s]*(?:(?:それ|これ)で\s*)?(?:(?:この計画で\s*)?進めて|(?:計画を\s*)?確定して)(?:ください|下さい|お願いします)?[。.!！\s]*$/u;
/** 読み切れなかった、延ばす頼みの言葉 (「…延ばして」「…延長で」)。済んだ事 (「延ばしてもらった」「延ばしている」) は違う。 */
const UNREAD_ASK = new RegExp(
  `(?:(?:(?:延ば|伸ば|のば|ずら)し|遅らせ|(?:${MOVE_NOUN})に?し)て(?!い(?:る|た(?!だ)|ない|ます|て)|しま|から(?!\\s*(?:進め|確定|始め|開始))|は|も(?!い|ok|大丈夫)|以来|ばかり|おいた|もら(?:った|って)|くれ(?:た(?!ら)|て)|ある|き(?:た|て)|よか|頑張|いただいた)|(?:延長|延期)(?:で|を)\\s*お願い)`,
  'u',
);
/** 日を決める頼みか問いの言葉 (「明日にして」「明日でいい？」)。「明日やります」「来週提出します」は、これからの話。 */
const ASKS_DAY = new RegExp(`[にへでを]\\s*(?:して|したい|します|する|変え|変更|お願い|いい|良い|頼)|まで\\s*(?:$|お願い)|延ば|伸ば|のば|ずら|遅ら|${MOVE_NOUN}|[?？]`, 'u');
/** 日と一緒に言えば、期日を動かす話になる言葉 (「2月15日に回すので」「締切が2月15日に延びたので」「もう1週間ほしいので」)。 */
const MOVES_DAY = /回(?:す|し|る)|移(?:す|し|る|り|動)|持ち?越|繰り?越|(?:延|伸|の)び|ずれ|期日|期限|締め?切|〆切|納期|ほしい|欲しい|(?:もう|あと|さらに).*必要/u;
/** 期日をその日にしたいという話か (「明日やる」「明日から始める」は違う)。 */
const wantsDay = (v: string): boolean => ASKS_DAY.test(v) || (SOME_DAY.test(v) && MOVES_DAY.test(v));
/** 済んだと、過去の形で言う言葉 (「終わりました」「できたので」)。「終わったら」「できた後に」は違う。 */
const DONE_PAST = /(?:(?:完了|対応)し(?:まし)?|終わ(?:っ|りまし)|でき(?:まし)?|出来(?:まし)?|済(?:ん|みまし|ませ(?:まし)?)|終え(?:まし)?)[ただ](?!ら|り|後|あと|時|とき)/u;
/** ほかの物を延ばす話 (「売上を伸ばしていきたい」「#4 の会議を1週間延ばして」)。 */
const OTHER_OBJECT = new RegExp(`(?<!^\\s*|期日|期限|納期|切|切り|切日|日付|予定日?|日程|完了|開始日?|着手日?|残り|続き|これ|それ|タスク|[0-9]\\s?)を[^、。]{0,14}(?:延ば|伸ば|のば|ずら|遅らせ|${MOVE_NOUN})`, 'u');
/** わけの終わりではなく、言葉の途中 (「終わらない」+「から」・「見直して」+「から」・「忙しくて」+「いるので」・「翻訳して」+「: こんにちは」)。 */
const REASON_GOES_ON = /^(?:[:：]|から|ので|ため|ん(?:だ|で)|けど|が|の(?!ば)|で|と(?!り)|い)/u;
/** 「はい」「それでお願いします」だけの返事。 */
const YES_ONLY =
  /^(?:(?:あっ?|えっと|すみません)[、,。\s]*)*(?:(?:はー*い|うん|ええ|そう(?:です|して(?:ください)?|しましょう)|いい(?:よ|ですよ|ですね)|(?:それ|その日)(?:で(?:いい(?:です)?よ?|大丈夫(?:です)?|ok(?:です)?)?|に(?:して(?:ください)?|します))|(?<=(?:はい|うん|ok|了解|です|ました)[、,。\s]*)(?:大丈夫|いい|ありがとう)(?:です|ございます)?|ok(?:です)?|(?:オッケー?|オーケー?|おっ?けー?)(?:です)?|(?:了解|りょうかい|承知)(?:です|(?:いた)?しました)?|(?:わか|分か)(?:りました|った)|(?:変え|延ばし|伸ばし|のばし|ずらし|動かし|やっ)て(?:ください)?|(?:よろしく)?お願い(?:(?:し|致し|いたし)まー*す)?|よろしく(?:です)?|頼みます)[、,。!！\s]*){1,3}$/u;
/** 取り下げる返事 (「いいえ」「やっぱりいいです」「そのままで」「やめておく」)。 */
const NO_ONLY =
  /^(?=.)(?!(?:(?:はい|あっ?|すみません|もう|今[はも]|今回は|今日は)[、,。\s]*)+$)(?:(?:いいえ|いえ|いや|ううん|違(?:う|います)|やっぱり?|もう|今[はも]|今回は|今日は|はい|あ|すみません)[、,。\s]*)*(?:(?:いい|結構|大丈夫)(?:です)?[よわ]?|(?:その|今の|いまの)まま(?:で(?:いい|お願いします)?)?|(?:変え|動かさ|延ばさ)な(?:くて(?:も)?(?:いい|大丈夫)?|いで)|やめ(?:る|ます|て|た|ました|とく|よう|ておく|ておきます|ときます)|キャンセル(?:で|して|します)?|なし(?:で|にして)?|なかったことにして|待って|保留(?:で|にして)?|不要|いら(?:ない|ん)|いりません)?(?:です|ください|よ|ね)?[、,。!！\s]*$/u;
/** まとめて言った番号から除く言葉 (「#4〜#6 を1週間延ばして。#5 は除いて」)。 */
const LEFT_OUT = /^\s*[はを]?\s*(?:(?:除(?:い|外し)|外し|抜い)て(?:ください|下さい|ほしい|欲しい|おいて|です|ね|よ)*|(?:除外|対象外|別)(?:で(?:お願いします)?|です)?)[、,。.!！\s]*$/u;
/** 番号の代わりに言う「両方」「どちらも」。 */
const BOTH = '(?:(?:両方(?:とも)?|どちらも|どっちも|全部|すべて|全て|それぞれ|2つとも)\\s*(?:[をは]|も(?!う))?[、,\\s]*)';
const TWO_OF_THEM = /両方|どちらも|どっちも|2つとも/u;
/** 動かした期日を戻す頼み (「元に戻して」「間違えた。戻して」「延期を取り消して」「両方元に戻して」)。 */
const MOVE_BACK = new RegExp(
  `^(?:(?:やっぱり?|すみません|ごめん(?:なさい)?|(?:間違|まちが)え(?:た|ました)|違(?:う|います)|いや|あっ?)[、,。\\s]*)*${BOTH}?(?:(?:さっき|今|いま)の(?:を|は)?)?(?:(?:期日|日付|延期|延長|変更)(?:の変更)?[をは]?\\s*)?(?:(?:(?:元|もと|前|最初|当初)(?:の(?:日付?|期日|予定))?に\\s*)?(?:戻|もど)(?:す|して|したい|します)|取り?消(?:し|して|す|します))\\s*${PLEASE}$`,
  'u',
);
/** 戻す頼みの中の、期日の話の言葉 (「期日を元に戻して」「延期を取り消して」は、期日の係が読む)。 */
const BACK_DUE_TALK = /期日|日付|延期|延長|変更/u;
/** 動かしたばかりの期日を取り下げる返事 (「やっぱりやめて」「キャンセル」)。「大丈夫です」は、そのままでよいということ。 */
const TAKE_BACK = /^(?:(?:やっぱり?|すみません|いや)[、,。\s]*)*(?:やめ(?:て(?!お)|る|ます|とく|ておく)|なし(?:で|にして)?|キャンセル(?:で|して|します)?|なかったことにして)(?:ください|下さい|です)?$/u;
/** 言い直し (「やっぱり3日延ばして」)。 */
const REDO = /^[「『\s]*(?:やっぱ|やはり|いや|いえ|違|間違)|^#\s*[0-9]+\s*[をは]?\s*(?:やっぱ|やはり)/u;
/** 動かしたばかりの期日を決め直す頼み (「2月20日にして」)。日だけの言葉 (「2月20日」) は、何の日か決まらない。 */
const NEW_DAY = new RegExp(`(?:[0-9日末週月]|あした|(?<![まゃさあやなわ])あす|あさって)\\s*(?:に|へ|まで)\\s*(?:して|します|したい|変えて|変更して|ずらして|延ばして|伸ばして)${PLEASE}$`, 'u');
/** 今日完了したとも、期日を今日にするとも読める「完了日は今日です」。 */
const COMPLETED_ON = /^の?\s*(?:完了|終了)日?\s*[は:]\s*(.+?)(?:です|でした|だよ?)?$/u;
/** わけの後ろ・言い終わった文の後ろ (「8時に仕事が終わった。」)。前には日付が在ってもよい。 */
const DATED_REASON = new RegExp(`(?:ので|(?<=${BEFORE_REASON})(?<!あした|あす)(?:から|んで)|ため(?:に)?|(?:(?<!あし)[ただるい]|です|ます)(?:よ|ね)?(?=[。!！\\s]))[、,。!！\\s]*$`, 'u');
/** ほかの頼みの見出し (「翻訳して: 納期を…」)。期日の言葉の見出し (「期日を変える: …」) は違う。 */
const OTHER_PROMPT = /^(?![^:：]*(?:延ば|伸ば|のば|ずら|変え|かえ|延長|延期|変更|期日|締め?切|〆切|納期)[^:：]{0,6}[:：])[^:：。]{1,30}[:：]/u;
/** 「5日あれば」「あと5日で」。 */
const ABOUT_LENGTH = new RegExp(`^(?:あと|たぶん|多分|おそらく|約|だいたい)?\\s*(${ONE_LENGTH})\\s*間?\\s*(?:後|も?あれば|くらい|ぐらい|ほど|程度|だけ|で|は|欲しい|ほしい)`, 'u');
/** わけだけを言う言葉 (「#4 がまだ終わらないので、#5 を…」の #4 の側)。 */
const REASON_ONLY = /(?:ので|から|ため(?:に)?|くて|し|けど)[、,。\s]*$/u;
/** 期日の語と長さの間の、頼みを変えない言葉 (「の期日をとりあえず1週間延ばして」「それぞれ1週間」)。 */
const SOFT_WORDS = /^(?:(?:今回(?:だけ|は)?|とりあえず|いったん|一旦|ひとまず|それぞれ|どちらも|両方(?:とも)?|全部)[、,\s]*)+/u;
/** 頼みの後ろで、それを取り下げたり迷ったりする言葉 (「ごめん、なかったことにして」「取り下げます」「確認してから」)。 */
const TAKES_BACK = /なかったこと|^(?:(?:今|さっき|いま)の|それ|これ)?[はを]?\s*(?:無し|なし)(?:で|に|ね|です|$)|無視して|取り?下げ|撤回|^(?:やっぱり?)?\s*(?:元に)?\s*戻(?:す|し)|迷(?:っ|い|う)|気が変わ|てから$|^(?:(?:もう|あと)?(?:少し|ちょっと)|まだ|また|一度|いったん|一旦|後で|あとで|やっぱり?|もう一度|\s)*(?:考え(?:て(?:み|お)?|させて|ます|る|たい|直)|(?:決め|決まっ)て(?:い)?(?:な|ませ))(?!.*(?:ので|から|んで|ため(?:に)?)$)/u;
/** 頼みの後ろに続けた、別の頼み (「小さく分けて」「カレンダーにも入れて」)。わけ (「会議が入って」「忙しくて」) は違う。 */
const OTHER_ASK = /(?:分け|割っ|分割し|足し|追加し|登録し|削除し|除い|外し|減らし|増やし|早め|(?:短|長|小さ|細か)くし|(?:後回し|先|別)にし|優先し|任せ|お願いし|確認し|調べ|直し|整理し|共有し|保存し|印刷し|入れ|通知し|知らせ|リマインドし|メモし|残し|書い|送っ|伝え|連絡し|教え|見せ|作っ|まとめ|消し|変え|延ばし|伸ばし|のばし|ずらし)て(?:ください|下さい|ほしい|欲しい|おいて|ね|よ|です)*$/u;
/** 動かす前の期日から数える日 (「元の期日から3日延ばして」「元の期日の3日後にして」)。 */
const FROM_OLD = new RegExp(`^(?:元々?|もともと|もと|前|最初|当初)の(?:期日|期限|日付?|予定日?|締め?切り?日?)\\s*(?:から|より|の)\\s*(${ONE_LENGTH})\\s*間?\\s*(?:(?:後|先)\\s*(?:に|へ|まで)?)?\\s*(?:${EXTEND_STEM}|${SHIFT}|${CHANGE}|する|して|したい|します)?\\s*${PLEASE}$`, 'u');
/** いまのままでよいと言い終わる言葉 (「そのままでいいよ」「変えないで」「変更なしで」「ok です」)。 */
const KEEPS =
  '(?:(?:その|この|今の|いまの)まま(?:で|に(?:して)?)?|(?:(?:その|この|今の|いまの|現在の)(?:期日|期限|日付?|日程|予定|締め?切り?|〆切り?|納期)|(?:期日|期限|日程|予定|計画)(?:の?(?:とおり|通り)|どおり))(?:のまま)?(?:で|に)?|(?:変え|変更し|延ばさ|伸ばさ|のばさ|ずらさ|動かさ)(?:ず(?:に)?|ないで|なくて)|変更\\s*(?:なし|無し)(?:で)?|(?:(?:これ|それ|今|いま)で)?(?=いい|良い|ok|オッケー|大丈夫|結構|問題))\\s*(?:も?(?:いい|良い|ok|オッケー|大丈夫|結構)|問題(?:な(?:い|し)|ありません))?(?:です|お願い(?:します)?|ください|下さい|ね|よ|[、,。.!\\s])*(?:な?(?:ので|から|んで)[、,\\s]*)?$';
/** 目標の期限や計画・ほかのタスクは変えないと言う言葉 (「期限はそのままでいいよ」「計画は変えずに」「ほかはそのままで」)。タスクの期日の頼みを変えない。 */
const KEEPS_GOAL = new RegExp(`^(?:${GOAL_NAME}|(?:目標|計画|全体)(?:全体)?|(?:ほか|他|残り|それ以外|その他)(?:の(?:タスク|期日|日|分|物|もの))?(?:の期日)?)\\s*[はをも]?\\s*${KEEPS}`, 'u');
/** 動かしたばかりの期日への「延ばさないで」「変えなくていいです」。 */
const NOT_MOVED = new RegExp(`^(?:の?\\s*(?:期日|期限|日付|予定)\\s*[はをも]?\\s*)?(?:${LEAD_WORD}){0,2}${BOTH}?(?:変え|変更し|延ばさ|伸ばさ|のばさ|ずらさ|動かさ)(?:ないで|なくて(?:も)?(?:いい|良い|大丈夫|結構))${PLEASE}$`, 'u');
/** いまの期日のままでよいと言う、番号の後ろの言葉 (「の期日はそのままで」「は変えないで」)。 */
const KEEPS_TASK = new RegExp(`^\\s*(?:の?\\s*(?:期日|期限|日付|日程|締め?切り?|〆切り?|納期))?\\s*[はをも]?\\s*${KEEPS}`, 'u');
/** 言い終わりの「進めて」(「…なので進めて」「…、この計画で進めてください」「…で、あとはこのままで進めて」)。「#4 は明日進めて」は、そのタスクの話。 */
const GO_LAST = new RegExp(
  `(?:(?:[、,。.!！\\s]+|(?<=まま|ので|んで|(?<!ま)で|ずに|(?:延ば|伸ば|のば|ずら|移|回|に|${MOVE_NOUN})して|遅らせて|(?:変え|かえ)て|${WHY_FROM}))(?:(?:あと|ほか|他|残り|それ以外|その他|計画|目標|期限|全体)は\\s*)?(?:(?:この|その|今の|いまの)(?:計画|まま)|計画(?:どおり|通り)?|これ|それ)?|(?:この|今の|いまの)計画|計画(?:どおり|通り|を))(?:で|に|を)?\\s*(?:進め(?:て|ます|ましょう|よう)|確定(?:して|します|で)?)(?:ください|下さい|ほしい|欲しい|お願い(?:します)?|(?:もらえ|いただけ|くれ)(?:る|ます|ない|ません)(?:(?:でしょう)?か)?[?？]?|いい|ok|大丈夫|です|ね|よ|[。.!！\\s])*$`,
  'u',
);
/** 言い終わりの「進めて」の、手前の話 (「2月15日で大丈夫なので進めて」の「2月15日で大丈夫」)。言っていなければ null。 */
function beforeGo(t: string): string | null {
  const m = GO_LAST.exec(t);
  return m === null ? null : t.slice(0, m.index).replace(/(?<=いい|良い|ok|オッケー|大丈夫|結構|問題ない|問題ありません)(?:です)?な?(?:ので|から|んで)$/u, '');
}
/** 前の番号と同じ頼み (「#4 を1週間延ばして、#5 も」)。 */
const SAME_TOO = /^\s*も\s*(?:(?:同じ(?:で|く|よう(?:に)?|に(?:して)?)?|同様に?|一緒に)\s*)?(?:です|お願い(?:します)?|よろしく(?:お願いします)?|ください)?[、,。.!\s]*$/u;
/** 長さを言わずに続ける「#5 も延ばして」「#5 も同じだけ延ばして」。 */
const LATER_TOO = new RegExp(`^\\s*も\\s*(?:同じ(?:だけ|分だけ|期間だけ|日数だけ|長さだけ)(?:です|お願い(?:します)?)?[、,。.!\\s]*$|(?:(?:同じ(?:だけ|く|よう(?:に)?|分(?:だけ)?|期間(?:だけ)?|日数(?:だけ)?|長さ(?:だけ)?)?|同様に?|一緒に)\\s*)?${EXTEND_END})`, 'u');
/** 番号の話の後ろに続く、目標の期限の話 (「…延ばして。目標の期限も1か月延ばして」) と、目標の言葉を変える頼み (「…完了。目標を変える: …」)。 */
const GOAL_AFTER = new RegExp(
  `[、,。.!！\\s]{1,5}((?:(?:それと|それから|そして|また|あと|あわせて|合わせて|ついでに)[、,\\s]{0,3})?(?:${GOAL_NAME}[^:：]{0,40}(?:[:：].{1,40})?|(?:目標|計画|スケジュール|全体)(?:全体)?\\s*(?:も|[をはも][^:：]{0,30}(?:延ば|伸ば|のば|遅ら|後ろ|延長|延期|まま|変え|ok|大丈夫)[^:：]{0,20})|(?:目標|ゴール)を(?:変え|かえ|書き換え)[^:：]{0,6}[:：].{1,200}))$`,
  'u',
);
/** 頼みを言い終わった後の、あいさつの文 (「…延ばして。よろしくお願いします」)。 */
const LAST_COURTESY = /(?<=[。!！]|(?:て|ください|下さい|です|ます)\s)\s*(?:(?:よろしく|宜しく)(?:お願い(?:し|致し|いたし)ます|です|ね)?|お願い(?:し|致し|いたし)ます|ありがとう(?:ございます)?|すみません|ごめん(?:なさい)?)[。.!！\s]*$/u;
/** 番号と目標の期限を並べた頼み (「#4 と期限を1週間延ばして」「#4 も期限も1か月延ばして」)。「#4 も期限を…」は #4 の期日の話。 */
const NUMBER_AND_GOAL = new RegExp(`^(.*#\\s*[0-9]+)\\s*(?:と\\s*(?:${GOAL_NAME}|計画(?:全体)?)\\s*(?:の両方|両方)?\\s*[をもは]|も(?:${GOAL_NAME}|計画(?:全体)?)\\s*も)\\s*(.+)$`, 'u');
/** 目標の期限を、番号の話と並べて言う言葉 (「期限と」「目標の期限も」)。頼みは番号の話と同じ。 */
const GOAL_TOO = new RegExp(`^(?:${GOAL_NAME}|(?:目標|計画|全体|スケジュール)(?:全体)?)\\s*(?:と|も(?:\\s*(?:(?:同じ(?:だけ|く|よう(?:に)?|で|に(?:して)?)?|同様に?|一緒に)(?:です|お願い(?:します)?)?|(?:同じ(?:だけ|く|よう(?:に)?)|同様に?|一緒に)\\s*${EXTEND_END}))?)$`, 'u');
/** 番号を並べるつなぎだけ (「#4 と #5 を…」の「と」)。 */
const TASK_LIST = /^[\sとやも、,・&+/]*(?:および|及び|から|それと|それから|あと|[〜~-])?[\sとやも、,・]*$/u;
/** 「#4 と5を」「#4、5番は」のように、# を付けずに続けた番号の並び。 */
const LOOSE_LIST = /#\s*[0-9]+(?:\s*番目?)?(?:\s*(?:と|や|[、,・&+〜~-]|から)\s*[0-9]{1,4}(?:\s*番目?)?(?=\s*(?:と|や|[、,・&+〜~]|を|は|も|の|が|だけ|まで|完了|済|終|おわ|でき|出来|片付|全|ぜん|両|ど[っち]|まと|や[っり]|クリア)))+/gu;
const asHashed = (list: string): string => list.replace(/(?<![#0-9]\s*)[0-9]+/gu, (n) => `#${n}`);
/** 頼みの形 (「延ばして」「ずらして」「にして」) の後ろに、まだ言葉が続く所。 */
const ASK_INSIDE = new RegExp(
  `^(.*?(?:(?:延ば|伸ば|のば|ずら|移|回|越)して|遅らせて|(?:${MOVE_NOUN})に?して|(?:変え|かえ)て|(?:に|へ)して))(?!い(?:る|た|ない|ます)|しま|から(?!\\s*(?:進め|確定|始め|開始))|は|も|以来|ばかり|おいた|もらった|もらえ(?:ない|ません)|くれ(?:た(?!ら)|ない|ません))(.+)$`,
  'u',
);
/** 言い方の違いをそろえる (「出来た」「おわった」「終わったー！」「上げといて」「終わらせておきました」「官僚」「✅」)。 */
const evened = (v: string): string =>
  v
    .replace(/[✅☑✔]/gu, '。完了。')
    .replace(/\([?。!]+\)/gu, '?')
    .replace(/m?\([^ぁ-んァ-ヶ一-龠0-9#()]{1,12}\)m?|\([0-9][^()]{0,10}\)|\(?笑\)?|(?<=[ぁ-ん])w+(?![a-z])/gu, '。')
    .replace(/[「」]/gu, '')
    .replace(/(?:すみません|すいません|申し訳(?:ありません|ございません|ない(?:です)?)|ごめん(?:なさい|ね)?|お手数です)(?:でした)?(?:が|けど)?[、,。\s]*/gu, '')
    // 「終わってねー」「できねー」は打ち消し (「終わったねー」は違う)。
    .replace(/(?<=て|で|く|き|せ|(?<!か)ら)ね[ーえぇ~〜]+/gu, 'ない')
    .replace(/[^\p{L}\p{N}\s#?、。,.!:/%「」()~〜・ー-]+|\.{2,}/gu, '。')
    .replace(/(?<=[ぁ-ん一-龠])[~〜]+(?=[一-龠ァ-ヶa-z])/gu, '。')
    .replace(/(?<=[ぁ-ん一-龠])[ー~〜]+(?![0-9#])|(?<=た)[ぁあ]+(?![ぁ-ん])/gu, '')
    .replace(/官僚|かんりょう/gu, '完了')
    .replace(/出来(?!事)/gu, 'でき')
    .replace(/おわ(?=[っりらるれんせ])|終(?=[っりられ])/gu, '終わ')
    .replace(/終わら(?:せる|す)ことができ/gu, '終わらせ')
    .replace(/(?:かた|片)づ/gu, '片付')
    .replace(/とりけ|取り?消/gu, '取り消')
    .replace(/取り消(?![しすさせそ])/gu, '取り消し')
    .replace(/繰り?返/gu, 'くり返')
    .replace(/デイリー(?:タスク)?/gu, '毎日')
    .replace(/(?<![0-9一-龠]\s*)週間(?=に(?:し|す)|を?やめ)/gu, '習慣')
    .replace(/(?<=やる)\s+(?=[や止]め)/gu, '')
    .replace(/とい(?=[てた])|てお(?:い(?=[てた])|き(?=まし))/gu, '');
/** 頼みの言い終わり (「…上げてください」「…上げてもらえますか？」)。後ろに話が続けば (「上げてもいい？」「毎日やるのは無理」)、頼みとは決まらない。 */
const SAID_END =
  '(?:(?<=て)(?:ちょうだい|や|いい(?=よ|です))|です|だ|よ|ね|わ|ぞ|んです|んだ|けど|を?お願い(?:(?:し|致し|いたし)ます)?|頼(?:む|みます)|よろしく|ください|下さい|ほしい|欲しい|おいて|[、,。．.!！\\s])*$';
const DO_SO = '(?:して|する|します|したい)';
const RANK = '優先(?:度|順位)?\\s*[をもは、]?\\s*(?:(?:もう(?:一|1)段|いちばん|一番|最も|両方|どちらも|どっちも)\\s*)?';
/** 先にやる頼み (「優先度を上げて」「最優先で」「優先して」) と、後に回す頼み (「優先度を下げて」「後回しで」)。 */
const RANK_UP = new RegExp(`(?:${RANK}(?:[上挙あ]げ(?:て|る|ます|たい)|(?:高(?:く|め[にで]?)|アップ[にで]?|(?:トップ|上)に)(?:${DO_SO}|持ってきて)?)|(?:最|いちばん|一番)優先[にで]?(?:変更)?${DO_SO}?|優先(?:で|して|する|します|したい))${SAID_END}`, 'u');
const RANK_DOWN = new RegExp(`(?:${RANK}(?:[下さ]げ(?:て|る|ます|たい)|落とし(?:て|たい)|(?:低(?:く|め[にで]?|で(?:いい)?)|ダウン[にで]?|下に)${DO_SO}?)|(?:後回し|後まわし|あとまわし)(?:に|で(?:いい)?)?${DO_SO}?|後でも?いい)${SAID_END}`, 'u');
/** くり返す間隔 (「毎日」「毎週」「週1」)。 */
const CYCLE = '(?:毎[日週朝晩]|(?<![来今先翌])週(?:1(?![0-9])|いち)回?)';
const HABIT_ON = new RegExp(
  `(?:(?:習慣|日課|ルーティン|リピート|くり返し)(?:[にで化]|設定|オン)+を?(?:追加|登録)?${DO_SO}?|${CYCLE}(?:[^。、]{0,12}(?:や(?:る|り(?=た|ま))|くり返[すし])(?:たい|ます)?(?:(?:こと|よう|やつ|感じ|設定|タスク)に|[にで])?|[にで])(?:変えて|し(?:まし)?た|${DO_SO})?)${SAID_END}`,
  'u',
);
/** 持てない間隔 (「毎月」「週3回」「隔週」)。 */
const OTHER_CYCLE = /毎月|月(?:に\s*)?[1一]回?の|隔[日週月]|[0-9]\s*日(?:に|おき|ごと)|週(?:に)?\s*[2-7二三四五六]\s*(?:回|日|で|の)/u;
const HABIT_OFF = new RegExp(
  `(?:習慣|日課|くり返[しす]|${CYCLE})[^。]{0,12}?(?:[や止辞]め(?:て(?:おく)?|る|ます|たい|よう|と[くこ]う?|に(?:して|します))?|外(?:して|す|します|したい)|抜いて|解除${DO_SO}?|(?:オフ|なし|無し|キャンセル)[にで]?${DO_SO}?|(?:取り)?消し(?:て|たい|ます)?|終わりに${DO_SO}|(?:やら|し)ない)${SAID_END}`,
  'u',
);
/** 完了の取り消しだけを言う言葉 (「取り消し」「を取り消して」「完了はなしで」「未完了に戻して」)。 */
const UNDO_SAID = new RegExp(
  `^(?:だけ|[をはのもが、\\s])*(?:(?:やっぱり?|さっきの|[今先]の|両方|どちらも|どっちも|全部|まだ)\\s*)*(?:(?:完了|できた|済み?|チェック)(?:マーク|報告|記録|扱い)?\\s*(?:だけ)?(?:[、をはのも]|から)?\\s*(?:やっぱり?\\s*)?(?:取り消(?:し(?:て|たい|ます|で|済み?|に(?:して)?)?|す)?|(?:戻|もど)(?:し(?:て|たい|ます)|す)|(?:なし|無し|キャンセル)[にで]?${DO_SO}?|外(?:して|す|します))|(?:元に|未完了に)?\\s*(?:戻|もど)(?:し(?:て|たい|ます)|す)|取り消(?:し(?:て|たい|ます|で|済み?|に(?:して)?)?|す)?|未完了[にで](?:変更)?${DO_SO}?)(?:\\s+完了)?${SAID_END}`,
  'u',
);
/** 期日の話で使う言葉 (読み切れなくても、計画の確定や完了とは取らない)。 */
const DUE_TALK = new RegExp(`期日|期限|締め?切|〆切|納期|日程|延ば|伸ば|のば|ずら|遅ら|${MOVE_NOUN}|いつ(?!も)`, 'u');
/** 期日のほかの頼みで使う言葉。 */
const UNREAD_SAID = /完了|済|終わ|でき(?:た|ました|なかった)|取り?消|優先|習慣|毎[日週]やる/u;
/** 日か長さを言う言葉。 */
const SOME_DAY = /[0-9]\s*(?:[月/]\s*[0-9]|日|週|[かカヵケヶ箇]月)|明日|あした|(?<![まゃさあやなわ])あす|明後日|あさって|来週|来月|今週|今月|月末|年末/u;
/** できなかったと言い切る言葉 (「できませんでした」「間に合わなかった」「無理だった」「終わらずじまい」「途中で挫折した」)。 */
const FAIL_WORD =
  '(?:(?:でき|終わ(?:[らりん]|らせ(?:られ)?)|間に[合会][わい]|進[まみ]|や(?:ら|れ|り)|済ませ(?:られ)?|手が回[らり]|手[がもを]?つけられ|持って[い行]け|歯が立た|片付[けかき](?:られ)?|書き出[せし])(?:なか[っつ]た|な[っか]かた|ません?でした|んかった|ひんかった|んやった)|(?:でき|終わら|間に合わ|手がつか)ず(?:じまい|に(?:[^。、]{0,6}終わ(?:っ(?:ちゃっ)?た|りました))?)?|(?:無理|むり|だめ|ダメ|駄目)(?:だった|でした)|(?:失敗|断念|挫折)(?:し(?:まし)?た|でした)|手(?:付|つ)かず(?:でした|で終わ(?:っ(?:ちゃっ)?た|りました))|未達(?:でした)?|全滅)';
/** できなかったと、それだけを言う言葉 (「できなかった」「忙しくてできませんでした」「大きすぎてできなかった」)。「準備ができなかった」は、何ができなかったのか決まらない。 */
const FAIL_SAID = new RegExp(`^[はがもを]?\\s*(?:.{1,40}?(?:[てで]|から|ので|ため(?:に)?|[、,\\s]))?\\s*(?:(?:今日|昨日)(?:の分|中に)?[はも]?|何も|なんも|全然|ぜんぜん|まったく|全く|どうしても|結局|やっぱり|[、,\\s])*${FAIL_WORD}(?:です|よ|ね|わ|んだ|んです|けど|[、,\\s])*$`, 'u');
/** 番号を言った話の、できなかったと言い終わる言葉 (何ができなかったかは、そのタスクのこと)。 */
const FAIL_END = new RegExp(`${FAIL_WORD}(?:です|よ|ね|わ|んだ|んです|ので|から|けど|が|し|[、,。\\s])*$`, 'u');
/** 番号を言わない「できなかったので明日に延ばして」。 */
const FAIL_THEN_MOVE = new RegExp(`${FAIL_WORD}(?:ので|から|[、,。\\s]).{0,20}(?:延ば|伸ば|ずら)`, 'u');
/** わけの中に在っても、済んでいない話 (「途中まで作って終わった」)。 */
const PARTLY = /半分|途中(?!で|だけど)|途中で(?:終|$)|どうやって|どこまで|中途|まだ|つもり|手(?:付|つ)かず|(?:(?<!確認)だけ|時間切れ)で/u;
/** 途中・予定・打ち消し・推し量り (「半分はできた」「終わりそうにない」「終わったはず」)。済んだ報告ではない。 */
const NOT_DONE =
  /(?:急?用事?|予定|都合|仕事)が\s*(?:急に\s*)?でき[たま]|するな(?!ら)|部分的|よ[ねな]|でしょ|っけ|どこ|いつ(?!も|の間|か)|誰(?!も)|どう(?:やって|した)|(?:どの|どれ)(?:くらい|ぐらい)|どんな|なんで|なぜ|何(?:時|分|日|割|で|が|を|人)|(?:くれ|もらえ|いただけ)ます|んやった|(?<![0-9])[123]\/[234](?![0-9]|\s*(?:に|日))|すこ?し|少し|ちょっと|一部|ほとんど|ほぼ|だいたい|だいぶ|大分|[こそ]こまで|このへん|ある程度|おおむね|概ね|おおよそ|おおかた|大方|大半|大部分|あらかた|かなり|けっこう|結構|そこそこ|わりと|割と|そろそろ|もうすぐ|あと(?![、,で])|そう|たぶん|多分|おそらく|きっと|予定(?!どおり|通り|より)|見込み|目標|ない|ません|失敗|坊主|ずに|[0-9一二三四五六七八九]\s*割|(?<!100)%|[?？]|までに\s*(?:完了|終わり)(?:です)?$|(?:今日|本日|今[週月年]|年内|来[週月])の?(?:うち|中)に(?!.*[ただ])|[てで]から|(?:着手|開始)(?:済|完了)|(?:(?:明日|あした|(?<![まゃさあやなわ])あす|明後日|あさって|来週|来月|来年)[^、。]{0,60}(?:完了|終わり)|(?:[0-9]\s*日|[月年]末)[^、。]{0,60}完了)(?:に(?:する|し(?:ます|て|たい|よう)|変え|変更|なり|なる)|で(?:お願い|頼))|(?:明日|あした|(?<![まゃさあやなわ])あす|明後日|あさって|来週|来月|来年)[^、。]{0,60}(?:完了|終わり)(?:します|する)?$|(?:今日|本日|今週)は\s*(?:もう|これで)?\s*終わり(?!ま)/u;
/** 済んだと言い切る言葉 (「終わりました」「できてます」「片付いた」「済み」) と、済みにする頼み (「完了にして」「チェックを入れて」)。 */
const DONE_SAID = new RegExp(
  '(?<![未仮])(?:(?:完了|終了|達成|完成|対応|クリア|コンプリート|提出)(?:いた)?(?:し|させ)(?:まし)?た' +
    '|(?:(?:完了|終了|達成|完成|クリア)し|終わ(?:っ|らせ)|でき|片付い|仕上がっ|終え|済ませ)て(?:い?(?:る|ます|た|ました)|おり(?:ます|ました)|あ(?:る|ります|った|りました)|(?<!らせて)(?!\\s*(?:ちょうだい|や|いい|欲しい|ほしい|下さい|ください|お?願|頼|よろしく)))|済んで(?:い?(?:る|ます|た|ました)|おります)?|やってあ(?:る|ります)' +
    '|(?:終わ(?:(?:っ|らせ)(?:ちゃっ)?|り|ら(?:せる|す)ことができ)|でき(?:上が[っり]|ちゃっ)?|済(?:み|ませ)|片付[いきけ]|仕上(?:が[っり]|げ)|終え|や(?:[っり]|り?[切き][っり]|り(?:終え|遂げ|とげ)|っつけ)|こなし|(?:書き|洗い)出[しせ])(?:まし)?た|済んだ' +
    '|(?:(?:完了|済み?|終わった(?:こと|もの)|終わり)(?:扱い|マーク)?[にでと]|(?:チェック|マーク)[をに]?(?:つけ|付け|入れ)?|(?:終わった|済んだ|完了)って(?:記録)?)(?:変え|変更|記録)?(?:して|する|します|て)' +
    '|(?:完了|終了|達成|完成|クリア|コンプリート|済み?|終わり|done)(?:扱い)?(?:で(?:いい|ok|大丈夫))?|完了日\\s*[はが:]?\\s*(?:昨日|きのう|一昨日|おととい|(?:[0-9]{1,2}\\s*[/月]\\s*)?[0-9]{1,2}\\s*日?))' +
    `(?:で(?:した)?|な|っす|ばい|ところ|から|ので|のに|けれども?|けど|んだ|が|し|こと)*${SAID_END}`,
  'u',
);
/** タスクの一部や、別の物・別の段の名前 (「下書き」「先方への連絡」「午前中」)。これが済んだ話は、そのタスクの完了ではない。 */
const PART_NAME =
  /(?:下書き|準備|用意|連絡|素?案|たたき台|骨子|構成|目次|会議|打ち?合わ?せ|ミーティング|発注|注文|見積もり?|予約|印刷|申請|相談|質問|材料|設定|了解|承認|許可|前半|後半|表紙|[0-9一二三]+(?:章|枚目|ページ|問|月分)|一部|最初|出だし|急用|用事|仕事|(?:掃除|洗濯|買い?物))中?$/u;
/** そのタスク自体を指す言葉 (「今日は」「残りも」「3か月分」「全部」)。 */
const OWN_NAME = /(?:今日|本日|昨日|一昨日|先日|[今先]週|今月|今[朝回]|残り|続き|全[部て]|両方|作業|タスク|何|誰|問題|一応|[0-9]\s*(?:つ|件|個|か?月|日|週間?|年|日目)分?)$/u;
/** 日付 `from` から、暦どおりに `length` だけ先の日 (6 月 30 日の 3 か月先は 9 月 30 日・1 月 31 日の 1 か月先は 2 月の末日)。読めなければ null。 */
function extendedDay(from: string, length: string, sign: 1 | -1 = 1): string | null {
  const m = LENGTH_PARTS.exec(length);
  const n = m === null ? null : m[1] === undefined ? numberOf(String(m[2])) : 6;
  if (m === null || n === null || !Number.isInteger(n) || n <= 0) return null;
  if (m[1] === undefined && m[3] === undefined && m[4] === undefined) return addIsoDays(from, sign * (m[5] === undefined ? n : n * 7));
  const months = m[3] === undefined ? n : n * 12 + (m[6] === undefined ? 0 : 6);
  const at = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7)) - 1 + sign * months;
  const year = Math.floor(at / 12);
  const month = (at % 12) + 1;
  const day = isoOf(year, String(month), from.slice(8)) ?? monthEnd(year, month);
  return m[4] !== undefined && m[6] !== undefined ? addIsoDays(day, sign * 15) : day;
}

/** 日の言い方の後ろ (「来週の月曜にして」「3月上旬まで延ばして」)。「月曜に会議がある」は、期日の話ではない。 */
const DAY_ASKED = '(?=(?:まで|くらい|ぐらい|頃|ごろ)*(?:に|へ|で|を)?\\s*(?:し(?!か)|変|かえ|延|伸|のば|ずら|移|や[るりっ]|お?願|頼|終わ|完了|済|です|が?いい|[。、,!?]|$))';
/** 週の中の日 (「来週の月曜」「2週間後の月曜」「今週末」「金曜」)。 */
const WEEK_DAY = new RegExp(`(?<![毎隔かの]\\s?|[0-9一-龠])(?:(今週|来週|再来週|次|今度|([0-9]{1,2})\\s*週間?後)\\s*の?\\s*)?(?:([月火水木金土日])曜日?|(?<=週)(末|中)|(?<!週\\s?)(週末))${DAY_ASKED}`, 'gu');
/** 月の中の 10 日ずつ (「3月上旬」「来月中旬」) と年度の終わり。 */
const MONTH_THIRD = new RegExp(`(?<![0-9一-龠])(?:(?:([0-9]{4})\\s*年\\s*|(来年)\\s*の?\\s*)?([0-9]{1,2})\\s*月|(今月|来月|再来月))\\s*の?\\s*([上中下])旬${DAY_ASKED}`, 'gu');
const FISCAL_END = new RegExp(`(?<![0-9一-龠])(今|来)?年度(?:の?末|末日|の?終わり|内|中)${DAY_ASKED}`, 'gu');
const inKanji = (iso: string): string => `${Number(iso.slice(0, 4))}年${Number(iso.slice(5, 7))}月${Number(iso.slice(8))}日`;
/** 月の終わりの日。 */
const lastOfMonth = (year: number, month: number): string => String(addIsoDays(`${month === 12 ? year + 1 : year}-${String((month % 12) + 1).padStart(2, '0')}-01`, -1));
/**
 * 日の言い方を、日付に替える (「来週の月曜」→「2027年1月4日」)。週は月曜に始まる。
 * 今日と同じ曜日 (金曜に言う「金曜」) は、今日か来週か決まらないので、そのまま返す。
 * `spans` なら、1 日に決まらない「週末」「週中」(その週の日曜)・「上旬」(10 日)・「中旬」(20 日)・「下旬」(末日)・「2週間後の月曜」(その週の月曜)・「年度末」(3 月 31 日。会社ごとに違う) も、その終わりの日に替える (決めずに確かめるため)。
 */
function datedText(text: string, today: string, spans = false): string {
  const t = text.normalize('NFKC');
  if (t.length > 300) return text;
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const sunday = isoWeekday(today);
  if (sunday === null) return text;
  const weekday = (sunday + 6) % 7;
  const day = (n: number): string => inKanji(String(addIsoDays(today, n)));
  const out = t
    .replace(WEEK_DAY, (whole: string, week?: string, count?: string, name?: string, end?: string, weekend?: string) => {
      const at = name === undefined ? 6 : '月火水木金土日'.indexOf(name);
      const weeks = count !== undefined ? Number(count) : week === '来週' ? 1 : week === '再来週' ? 2 : 0;
      if ((name === undefined || (count !== undefined && at !== weekday)) && !spans) return whole;
      if (end !== undefined || weekend !== undefined || week === '今週' || weeks > 0) return day(weeks * 7 + at - weekday);
      return at === weekday ? whole : day((at - weekday + 7) % 7);
    })
    .replace(MONTH_THIRD, (whole: string, y?: string, next?: string, m?: string, rel?: string, part?: string) => {
      if (!spans) return whole;
      const ahead = month + (rel === '来月' ? 1 : rel === '再来月' ? 2 : 0);
      const mm = m === undefined ? ((ahead - 1) % 12) + 1 : Number(m);
      if (mm < 1 || mm > 12) return whole;
      const inYear = (yy: number): string => (part === '下' ? lastOfMonth(yy, mm) : `${yy}-${String(mm).padStart(2, '0')}-${part === '上' ? '10' : '20'}`);
      const first = y !== undefined ? Number(y) : next !== undefined || (m === undefined && ahead > 12) ? year + 1 : year;
      const iso = m !== undefined && y === undefined && next === undefined && inYear(first) < today ? inYear(first + 1) : inYear(first);
      return iso < today ? whole : inKanji(iso);
    })
    .replace(FISCAL_END, (whole: string, which?: string) => (!spans ? whole : inKanji(`${year + (today.slice(5) > '03-31' ? 1 : 0) + (which === '来' ? 1 : 0)}-03-31`)));
  return out === t ? text : out;
}
/** 日の言い方を日付に替えずに読む話 (足すタスクの題・くり返しの曜日)。 */
const KEEPS_WORDS = /追加|足し|加え|登録|毎[日週月]|隔週|習慣/u;
/**
 * 日を言わずに、週や月だけで言った期日 (「来週にして」「来月まで延ばして」「3月にして」)。「来週やります」は、これからの話。
 * 始めのほうと言う形 (「来週の頭」「3月の頭」「来月頭」「3月初旬」「週明け」) も、日は決めずに、同じに読む (2026-12-28。直す前は、読めないとだけ答えていた)。
 * 組は、週・月の言葉・月の数・始めのほうと言う言葉・「週明け」。
 */
const WHOLE_SPAN = /(?<![0-9一-龠かの])(?:(?:(来週|再来週)|(来月|再来月)|([0-9]{1,2})\s*月)(\s*(?:の\s*)?(?:初頭|初旬|初め|始め|はじめ|あたま|頭))?|(週明け))(?=(?:中|くらい|ぐらい|頃|ごろ)?(?:まで)?(?:に|へ|で|を)?\s*(?:し(?!か|ます)|変|かえ|延|伸|のば|ずら|早め|はやめ|前倒|お?願|頼|[。、,!?]|$))/u;
/** 週や月だけで言った期日の、選べる日 (週は月・水・金曜、月は 1 日・15 日・末日。始めのほうと言ったら、週は月・火・水曜、月は 1 日・5 日・10 日)。先に選ぶ名前と日付。 */
function daysOfSpan(span: RegExpExecArray, today: string): readonly (readonly [string, string])[] {
  const early = span[4] !== undefined || span[5] !== undefined;
  const week = span[5] === undefined ? span[1] : '来週';
  if (week !== undefined) return (early ? ['月曜', '火曜', '水曜'] : ['月曜', '水曜', '金曜']).map((v) => [`${week}の${v}`, datedText(`${week}の${v}`, today)]);
  const month = Number(today.slice(5, 7));
  const ahead = span[3] === undefined ? month + (span[2] === '来月' ? 1 : 2) : Number(span[3]) < month ? Number(span[3]) + 12 : Number(span[3]);
  const [year, mm] = [Number(today.slice(0, 4)) + (ahead > 12 ? 1 : 0), ((ahead - 1) % 12) + 1];
  if (Number(span[3] ?? 1) < 1 || Number(span[3] ?? 1) > 12) return [];
  const head = `${year}-${String(mm).padStart(2, '0')}`;
  return (early ? [['1日', `${head}-01`], ['5日', `${head}-05`], ['10日', `${head}-10`]] : [['1日', `${head}-01`], ['15日', `${head}-15`], ['末日', lastOfMonth(year, mm)]]).map(([name, iso]) => [`${mm}月${String(name)}`, inKanji(String(iso))]);
}
/** 日を読めなかった返事 (延ばす・早める・変える) と、日を聞き返す返事 (「#4 を週明けに延ばして」は、日の言葉が無いものとして、いつにするかを聞き返していた)。 */
const SPAN_UNREAD = /日付として読めませんでした|いまより前の日として読めませんでした|の期日 \(いまは [^)\n]*\) をいつにしますか？/u;
/** 週や月だけで言った期日を読めなかった返事 (`unread`) の代わりに、選べる日を押せる形で出す。計画が変わる返事や、使える日が無いときは、その返事のまま。 */
function withDays(unread: CoachTurn, before: CoachState, text: string, today: string): CoachTurn {
  const t = text.normalize('NFKC');
  const state = unread.state;
  const span = state === null || t.length > 300 || !SPAN_UNREAD.test(unread.text) ? null : WHOLE_SPAN.exec(t);
  const moves = (v: CoachTurn | null): boolean => state !== null && v?.state != null && (changesPlan(state, v.state) || v.state.answers.due !== state.answers.due);
  if (state === null || span === null || changesPlan(before, state)) return unread;
  const open = daysOfSpan(span, today).flatMap(([name, day]) => {
    const say = `${t.slice(0, span.index)}${day}${t.slice(span.index + span[0].length)}`;
    return moves(stepTurn(state, say, today)) ? [{ line: `・${name}: 「${say}」`, say }] : [];
  });
  if (open.length === 0) return unread;
  const early = state.nodes.find((n) => n.id === Number(/^#([0-9]+) の期日 \(いまは /u.exec(unread.text)?.[1]));
  const task = /^#[0-9]+ 「.+?」(?=の(?:新しい)?期日)/u.exec(unread.text)?.[0] ?? (early === undefined ? undefined : `#${early.id} 「${early.title}」`);
  return { ...unread, text: `まだ何も変えていません。${task === undefined ? '' : `${task}を、`}${span[0]}のどの日にしますか？\n${open.map((v) => v.line).join('\n')}\nほかの日なら、「3月5日」のように日付で話してください。`, suggestions: [...open.map((v) => v.say), '今日の予定'] };
}
/**
 * どの読みにも当たらなかった話のうち、始めのほうと言う日の言葉 (「#4 を週明けにして」「#4 を来月のあたまにして」) は、
 * 週・月だけの言葉に替えて読み直す (選べる日は、後で `withDays` が、言ったままの言葉から出す)。週・月だけの言葉は、日に決まらないので、この読み直しで期日が変わることは無い。
 */
function headSpanTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const t = rawText.normalize('NFKC');
  const span = WHOLE_SPAN.exec(t);
  if (span === null) return null;
  const base = span[5] === undefined ? span[0].slice(0, span[0].length - (span[4] ?? '').length) : '来週';
  return stepTurn(state, `${t.slice(0, span.index)}${base}${t.slice(span.index + span[0].length)}`, today);
}
/** 日の言い方を日付に替えて行う。1 日に決まらない言い方 (「3月上旬」) は、計画を変えずに、その日でよいかを聞く。替える言葉が無ければ null。 */
function datedTurn(state: CoachState, text: string, today: string): CoachTurn | null {
  // タスクの名前を変える頼みは、日の言葉を替えずに読む (新しい名前の中の「来週の月曜」を、日付に書き換えない)。
  if ((state.phase !== 'active' && state.phase !== 'review') || KEEPS_WORDS.test(text.normalize('NFKC')) || reviseAsk(text) !== null) return null;
  const [sure, span] = [datedText(text, today), datedText(text, today, true)];
  if (span === sure) return sure === text ? null : stepTurn(state, sure, today);
  const t = stepTurn(state, span, today);
  if (t === null || t.state === null || !(changesPlan(state, t.state) || t.state.answers.due !== state.answers.due)) return t;
  return turn(withoutAsked(state), `まだ何も変えていません。日が 1 つに決まらないので、確かめさせてください。\nこれでよければ「${span}」と話してください。ほかの日なら、「3月5日」のように日付で話してください。`, [span, '今日の予定'], servicesOf(state));
}

/**
 * 期限を ISO 日付にする。読めるのは日付 (「2028-03-05」「2028/3/5」「2028年3月5日」「令和10年3月5日」「来年3月5日」)・
 * 年を言わない「M月D日」「M/D」(次に来るその日)・「N日後 / N週間後 / Nか月後 / N年後 / 1年半後 / 1年3か月後」・「半年後 / 年末 / 来年末」と、
 * 答え全体がその形の「3月末」「来月末」「3月中」「年内」「3か月以内」「1年」。
 * 読めなければ null (**推測で日付を作らない** —— 違う日を期限にした逆算は、利用者を静かに誤らせる)。
 * 1 つの発話が 2 つの違う日を言っているとき (「2年後の3月5日」)・幅 (「2〜3か月後」)・起点 (「4月1日から1年間」) も null。
 */
export function parseDue(text: string, today: string): string | null {
  const t = oneSpace(fold(datedText(text, today)));
  return readDue(t, today) ?? readWhole(t, today);
}

function readDue(t: string, today: string): string | null {
  const after = readAfter(t, today);
  if (after === null) return readDate(t, today, null);
  const again = readAfter(after.rest, today);
  if (after.date === null || (again !== null && again.date !== after.date)) return null;
  return readDate(after.rest, today, after.date);
}

/** 時間の量 1 つと、その幅 (「2〜3時間」「5時間〜10時間」)。 */
const TIME_AMOUNT = '[0-9]+(?:\\.[0-9]+)?\\s*(?:時間(?:\\s*半|\\s*[0-9]+\\s*分)?|分)';
const TIME_RANGE = `(?:[0-9]+(?:\\.[0-9]+)?\\s*(?:[〜~-]|から)\\s*)?${TIME_AMOUNT}(?:\\s*(?:[〜~-]|から)\\s*${TIME_AMOUNT})?`;
/**
 * 週・月・年の合計としての時間 (「週に2時間」「月10〜20時間」「週に平均5時間」「2時間/週」)。問いは平日 1 日あたりなので、1 日の時間として読まない。
 * 読点の幅 (「2、3時間」) は「に」や「合計」の後ろだけ (「週5、1時間」の 5 は日数)。
 */
const LONGER_TOTAL = new RegExp(
  `(?:週|月|年)(?:間)?\\s*(?:(?:に|で|あたり|当たり)\\s*(?:[0-9]+\\s*[、,]\\s*(?=[0-9]))?)?(?:(?:合計|計|トータル|平均|最大|約|だいたい|大体)(?:で)?\\s*(?:[0-9]+\\s*[、,]\\s*(?=[0-9]))?)?${TIME_RANGE}|${TIME_RANGE}\\s*\\/\\s*(?:週|月|年)(?!\\s*[0-9])`,
  'gu',
);
/** 時刻 (「6時30分から」「21:00から」)。使える時間の 30 分ではない。 */
const CLOCK_TIME = /[0-9]+\s*時\s*[0-9]+\s*分|[0-9]{1,2}\s*時\s*[0-5][0-9](?=\s*から)|(?<![0-9:])[0-9]{1,2}:[0-9]{2}(?![0-9:])/gu;
/** 休日を先に言う答え (「土日は3時間、平日は1時間」) の、平日から後ろ。 */
const HOLIDAY_FIRST = /(?:休日|休み|土日|週末|土曜|日曜|祝日)[^平]*(平日.*?[0-9]\s*(?:時間|分).*)$/su;
/** 1 日の 2 つの時間帯を並べた答え (「朝30分と夜30分」)。足すのか片方なのかを決めずに聞き返す。 */
const TWO_PARTS =
  /(?:時間(?:\s*半)?|分)\s*(?:くらい|ぐらい|ほど|程度)?\s*(?:と|、|,|・|\/|\+)?\s*(?:朝|昼休み|昼|夕方|夜|晩|午前|午後|帰り|寝る前)(?:に|は|も|の)?\s*[0-9]+(?:\.[0-9]+)?\s*(?:時間|分)/u;
/** 「1時間」「1時間30分」「1時間半」「1時間と30分」。 */
const HOURS_AMOUNT = /([0-9]+(?:\.[0-9]+)?)\s*時間(?:\s*(半)(?!分)|\s*(?:[と、,+]|プラス)?\s*([0-9]+)\s*分)?/u;

/** 幅のもう片方の時間 (漢数字と「h」も —— 読み取りはしないが、幅であることは分かる)。 */
const OTHER_TIME = `(?:${TIME_AMOUNT}|[0-9]+(?:\\.[0-9]+)?\\s*h|[一二三四五六七八九十]+\\s*(?:時間|分))`;
/** 時間の幅の前半 (「1〜」2時間・「1時間か」2時間)。「1/5から」30分 の 5 は日付。 */
const HOURS_SPAN_HEAD = new RegExp(`(?:(?<!\\/\\s*[0-9]?)[0-9]|[0-9一二三四五六七八九十]\\s*(?:時間(?:\\s*半)?|分))\\s*${BETWEEN}$`, 'u');
/** 2 つめの量が、使える時間のもう片方ではないと分かる言葉 (「2時間以上は無理」「7時間寝たいので」「10分休憩」)。 */
const NOT_A_SPAN = '(?:ずつ|(?:以上|まで|とか|くらい|ぐらい)?は?\\s*(?:無理|きつ|厳し|難し|しんど|でき(?:ない|ません))|の?\\s*(?:休憩|睡眠|寝|勤務|労働))';
/** 時間の幅の後半 (1時間「〜2時間」「から最大2時間」「以上2時間以内」「、2時間」)。「1時間、十分です」「1日60分、30分ずつ」は幅ではない。 */
const HOURS_SPAN_TAIL = new RegExp(`^\\s*(?!か?\\s*[、,]\\s*(?:十分|${OTHER_TIME}\\s*(?:だと|も|でも|${NOT_A_SPAN})))(?:${BETWEEN}|[、,・/]\\s*(?:${AT_MOST})?)(${OTHER_TIME})(?!\\s*は)`, 'u');
/** 一致した量が、幅の片方か。 */
const inHoursSpan = (t: string, m: RegExpExecArray): boolean => {
  const head = t.slice(0, m.index);
  const other = HOURS_SPAN_TAIL.exec(t.slice(m.index + m[0].length))?.[1];
  return HOURS_SPAN_HEAD.test(head) || smaller(LISTED, head, String(m[1])) || (other !== undefined && other !== m[0]);
};

/**
 * 答え全体が漢数字や英字の時間だけ (「一時間」「三十分」「一時間三十分」「1h」「30min」) なら、読める書き方に直す。
 * 「十分」は「じゅうぶん」とも読むので、「約」「くらい」が付くときだけ。
 */
const HOURS_WHOLE =
  /^(\s*(?:毎日|平日は?|1日に?|一日に?|約|だいたい)?\s*)(?:([一二三四五六七八九十]+)\s*(時間|分)|([0-9]+(?:\.[0-9]+)?)\s*(h|hour|hours|m|min))(\s*半|(?<=時間)\s*([一二三四五六七八九十]+)\s*分)?(\s*(?:くらい|ぐらい|ほど|程度)?(?:です)?[\s。．.!！]*)$/u;
function plainHours(t: string): string {
  const m = HOURS_WHOLE.exec(t);
  if (m === null || (/(?:^|[^二三四五六七八九])十\s*分/u.test(t) && !/約|くらい|ぐらい|ほど|程度/u.test(t))) return t;
  const unit = m[3] ?? (String(m[5]).startsWith('h') ? '時間' : '分');
  const first = m[2] === undefined ? m[4] : numberOf(m[2]);
  const more = m[7] === undefined ? '' : numberOf(m[7]);
  // 読めない漢数字 (「二三時間」「一時間二三分」) が 1 つでも在れば直さない。
  if (first === null || more === null) return t;
  return `${first}${unit}${m[7] === undefined ? (m[6] ?? '') : `${more}分`}`;
}

/** 1 日に使える分。時間は言っているが 1 日の 1 つの値に決まらなければ `'unclear'`、時間が無ければ null。 */
function readDailyMinutes(text: string): number | 'unclear' | null {
  const all = oneSpace(plainHours(oneSpace(fold(text))).replace(CLOCK_TIME, (c) => (c.includes(':') ? '。' : ' ')));
  const daily = oneSpace(all.replace(LONGER_TOTAL, ' '));
  const t = HOLIDAY_FIRST.exec(daily)?.[1] ?? daily;
  if (TWO_PARTS.test(t)) return 'unclear';
  const hm = HOURS_AMOUNT.exec(t);
  const mm = /([0-9]+)\s*分/u.exec(hm === null ? t : `${t.slice(0, hm.index)} ${t.slice(hm.index + hm[0].length)}`);
  let minutes: number;
  if (hm !== null) {
    if (inHoursSpan(t, hm)) return 'unclear';
    minutes = Math.round(Number(hm[1]) * 60) + (hm[2] === undefined ? 0 : 30) + Number(hm[3] ?? '0');
    // 離れた所に別の分が在る (「30分〜1時間」「平日1時間、休日30分」) なら、足さずに聞き返す。
    if (mm !== null && Number(mm[1]) !== minutes) return 'unclear';
  } else if (mm !== null) {
    if (inHoursSpan(t, mm)) return 'unclear';
    minutes = Number(mm[1]);
  } else {
    if (t !== all) return 'unclear'; // 週や月の合計しか言っていない
    const bare = /^([0-9]+(?:\.[0-9]+)?)$/.exec(t.trim());
    if (bare === null) return null;
    const v = Number(bare[1]);
    minutes = v <= 12 ? Math.round(v * 60) : v;
  }
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return Math.min(MAX_DAILY_MINUTES, Math.max(MIN_DAILY_MINUTES, minutes));
}

/**
 * 1 日に使える分を読む。「1時間」「30分」「1.5時間」「1時間半」「2」(12 以下の数だけなら時間)。読めなければ null
 * (週や月の合計・「30分〜1時間」のような 2 つの値からは決めない)。
 */
export function parseDailyMinutes(text: string): number | null {
  const m = readDailyMinutes(text);
  return m === 'unclear' ? null : m;
}

/** 障害が無いという答えか (「なし」「特にない」「ないです。」「今はありません」)。「時間がない」のように何が無いかを言う答えは障害。 */
const NO_BLOCKER_ANSWER =
  /^[「『\s]*(?:(?:いえ|いや|いいえ)[、,。\s]+)?(?:(?:今のところ|今の所|いまのところ|現時点では|今は|いまは|今|いま|特に|とくに|特段|別に|べつに|まだ)[、,\s]*)*(?:(?:何も|なにも)[、,\s]*|(?:障害|問題|困りごと)(?:は|が|も)?[、,\s]*(?:(?:特に|とくに|何も)[、,\s]*)?)?(?:なし|無し|ナシ|ない|無い|ありません)[」』]?(?:です|かな|と思います|と思う|でお願いします|で)?(?:ね|よ)?[」』\s。．.!\p{Extended_Pictographic}\uFE0F]*$/u;
const isNoBlocker = (answer: string): boolean => answer.trim() === '' || NO_BLOCKER_ANSWER.test(fold(answer));
const blockerTaskTitle = (blocker: string): string => `「${blocker}」への対処を 1 つ決める`;

const clampText = (v: string, max: number): string => {
  const t = v.replace(/\s+/g, ' ').trim();
  return Array.from(t).length <= max ? t : `${Array.from(t).slice(0, max - 1).join('')}…`;
};

// --- 木の組み立て (逆算) --------------------------------------------------------

function dailyMinutesOf(state: Pick<CoachState, 'answers'>): number {
  return parseDailyMinutes(state.answers.hours ?? '') ?? DEFAULT_DAILY_MINUTES;
}

/**
 * 聞き取りの答えから木を作る (逆算)。
 * 期限 D と今日 T の間 (最短 7 日) を 4 段階に割り、**最後の段階が D・手前の段階ほど早い**。
 * 障害が書かれていれば、最初の段階の先頭に「障害を小さくする」タスクを置く。`keepBlocker` は、作り直す前の計画に
 * そのタスクが在ったとき (障害なしと読む言い方を広げる前に作った計画で、続くタスクの番号をずらさない)。
 */
export function buildTree(state: CoachState, today: string, keepBlocker = false): CoachState {
  const persona = state.persona === null ? PERSONAS[0] : personaOf(state.persona);
  const p = persona as PersonaDef;
  const goal = clampText(state.answers.goal ?? '', MAX_TITLE_CHARS);
  const why = clampText(state.answers.why ?? '', MAX_TITLE_CHARS);
  const dueRaw = parseDue(state.answers.due ?? '', today) ?? addIsoDays(today, 90) ?? today;
  const span = isoDaysBetween(today, dueRaw) ?? 90;
  const horizon = Math.max(MIN_HORIZON_DAYS, span);
  const due = addIsoDays(today, horizon) ?? dueRaw;

  const nodes: GoalNode[] = [];
  let next = 1;
  const add = (n: Omit<GoalNode, 'id'>): number => {
    const id = next++;
    nodes.push({ id, ...n });
    return id;
  };

  const purposeId = add({ parent: null, kind: 'purpose', title: why === '' ? '(目的が未記入)' : why, due: null, minutes: 0, done: false });
  const goalId = add({ parent: purposeId, kind: 'goal', title: goal === '' ? '(ゴールが未記入)' : goal, due, minutes: 0, done: false });

  p.stages.forEach((stage, i) => {
    // 最後の段階 (i = 3) が期限。手前ほど horizon の 1/4 ずつ早い。
    const offset = Math.floor((horizon * (STAGE_COUNT - 1 - i)) / STAGE_COUNT);
    const stageDue = addIsoDays(due, -offset) ?? due;
    const milestoneId = add({ parent: goalId, kind: 'milestone', title: stage.title, due: stageDue, minutes: 0, done: false });
    if (i === 0) {
      const blocker = clampText(state.answers.blocker ?? '', MAX_TITLE_CHARS);
      if (keepBlocker || !isNoBlocker(blocker)) {
        add({ parent: milestoneId, kind: 'task', title: blockerTaskTitle(blocker), due: stageDue, minutes: MAX_TASK_MINUTES, done: false });
      }
    }
    for (const step of stage.steps) {
      add({ parent: milestoneId, kind: 'task', title: step.title, due: stageDue, minutes: Math.min(MAX_TASK_MINUTES, step.minutes), done: false });
    }
  });

  return { ...state, nodes, nextId: next };
}

// --- 批判的な見直し ----------------------------------------------------------

const isHabit = (n: GoalNode): boolean => n.repeat !== undefined;

/** 優先度 (欄が無ければ中立 = 0。「割れない値を 0 に倒す」ではなく、任意の欄の既定)。 */
const priorityOf = (n: GoalNode): number => n.priority ?? 0;

/** 目標の達成に数える未完了タスク (習慣は終わらないので数えない)。 */
const openTasks = (nodes: readonly GoalNode[]): GoalNode[] => nodes.filter((n) => n.kind === 'task' && !n.done && !isHabit(n));

/** 習慣の今日の分が残っているか (周期が過ぎていれば残っている)。 */
function habitDue(n: GoalNode, today: string): boolean {
  if (n.repeat === undefined) return false;
  if (n.doneOn === undefined) return true;
  const d = isoDaysBetween(n.doneOn, today);
  return d === null || d >= (n.repeat === 'weekly' ? 7 : 1);
}

/**
 * 達成を測る数字が書いてあるか。測る単位の 1 は目標の数字ではないので数えない: 「1 件あたり…」と、
 * 「1 週間に学んだ時間」のように期間で始まって量の名前で終わる答え。それ以外の「1 時間に短縮する」「1月に開業する」の 1 は目標の数字。
 */
const hasTargetNumber = (text: string): boolean =>
  /[0-9]/.test(
    fold(text)
      .trim()
      .replace(/^1\s*(?:週間|日|[かカヵケヶ]月|年|時間)\s*に(?=.*(?:時間|数|額|量)$)/u, '')
      .replace(/(?<![0-9.,月]\s*)1\s*(?!月)[^\s0-9]{1,3}\s*(?:あたり|当たり|ごと(?!に))/gu, ''),
  );

/** 期限を変え直す言い方 (進行中は日付だけの答えを読まないので全文)。いまの期限と同じ日になる物は、押しても変わらないので除く。 */
function changeDueChips(state: CoachState, today: string): readonly string[] {
  return ['3か月後', '半年後', '年末'].filter((d) => parseDue(d, today) !== state.answers.due).map((d) => `期限を変える: ${d}`);
}
/** 文の中で例に挙げる、期限を変える言い方 (半年後。いまの期限がちょうどその日なら別の物)。 */
const changeDueChip = (state: CoachState, today: string): string => {
  const chips = changeDueChips(state, today);
  return chips.find((c) => c.endsWith('半年後')) ?? chips[0] ?? '期限を変える: 1年後';
};
const changeDueExample = (state: CoachState, today: string): string => `「${changeDueChip(state, today)}」`;

/** 作業の分の言い方 (0.1 時間に丸める)。 */
const hoursText = (minutes: number): string => `約 ${Math.round((minutes / 60) * 10) / 10} 時間`;

/**
 * 木を疑う。**良い所は褒めず、疑う所だけ挙げる** (客観・批判)。
 * 見つからなければ空 = 今の情報の範囲では大きな穴は見当たらない、という意味で、
 * 「完璧」という意味ではない。
 */
export function critique(state: CoachState, today: string): readonly Critique[] {
  const out: Critique[] = [];
  const goalNode = state.nodes.find((n) => n.kind === 'goal');
  const measure = state.answers.measure ?? '';
  const why = state.answers.why ?? '';

  if (!hasTargetNumber(measure) && !hasTargetNumber(goalNode?.title ?? '')) {
    out.push({ severity: 'warn', message: '達成の判断に数字がありません。「いつ・いくつ」で測れないと、達成したのかどうかを後から議論することになります。数字か回数に直してください。' });
  }
  if (Array.from(why.trim()).length < 8) {
    out.push({ severity: 'warn', message: '目的が短く、何のためか読み取れません。目的が曖昧だと、忙しくなった週に最初に切り捨てられます。誰の何が変わるのかを具体的に書き直してください。' });
  }
  const dueRaw = parseDue(state.answers.due ?? '', state.startedOn);
  const past = dueRaw !== null && dueRaw < today;
  if (dueRaw === null) {
    out.push({ severity: 'warn', message: `期限を日付として読めなかったので、仮に 90 日後で逆算しています。${changeDueExample(state, today)}のように、実際の期限を話してください (「3月31日」のような日付でも読めます)。` });
  } else if (past) {
    out.push({ severity: 'warn', message: `期限 ${dueRaw} はすでに過ぎています。逆算は無効なので、新しい期限を決め直してください。` });
  } else if (goalNode !== undefined && goalNode.due !== null && goalNode.due > dueRaw) {
    // 延ばしたかどうかは、組んだ木の期日で決める (始めた日から数えると、途中で近い期限へ変えたときに言い落とす)。
    out.push({ severity: 'info', message: `期限まで ${MIN_HORIZON_DAYS} 日未満だったので、逆算は ${MIN_HORIZON_DAYS} 日に延ばして置いています。本当にその期限が動かせないなら、範囲を削るほうが先です。` });
  }

  // 日付は検証済みの物だけが状態に入る (sanitize / parseDue)。読めなければ「残り日数なし」(-1 → 0) と同じ扱い。
  // 逆算を延ばして置いたときも、使える時間は答えた期限までで数える (木の期日まで数えると多く言う)。
  const daysLeft = Math.max(0, isoDaysBetween(today, dueRaw ?? goalNode?.due ?? today) ?? -1);
  const workdays = Math.max(1, Math.floor((daysLeft * 5) / 7));
  const needMin = openTasks(state.nodes).reduce((a, n) => a + n.minutes, 0);
  const haveMin = dailyMinutesOf(state) * workdays;
  // 期限を過ぎていれば「過ぎています」だけを言う (「期限までに使えるのは」と続けない)。
  if (!past && needMin > haveMin) {
    const [need, have] = hoursText(needMin) === hoursText(haveMin) ? [`${needMin} 分`, `${haveMin} 分`] : [hoursText(needMin), hoursText(haveMin)];
    out.push({
      severity: 'warn',
      message: `必要な作業は${need}、期限までに使えるのは${have}で、足りません。時間を増やすか、範囲を削るか、期限を延ばすかのどれかを選ぶ必要があります。`,
    });
  }

  // 期日を過ぎた物が在るのに「大きな穴は見当たりません」と言わない (期限そのものが過ぎていれば、上の 1 文が言っている)。
  const late = openTasks(state.nodes).filter((n) => n.due !== null && n.due < today);
  if (!past && late[0] !== undefined) {
    out.push({ severity: 'warn', message: `期日を過ぎた未完了が ${late.length} 件あります。${state.phase === 'active' ? `着手できなかった物は「#${late[0].id} できなかった」のように教えてください。` : ''}今日から逆算し直すときは${changeDueExample(state, today)}のように話してください。` });
  }

  const blocker = state.answers.blocker ?? '';
  if (!isNoBlocker(blocker)) {
    out.push({ severity: 'info', message: `「${clampText(blocker, 40)}」は事実ですか、それとも思い込みですか？ 先に小さく試して確かめれば、計画全体を変えずに済むかもしれません。` });
  }
  const p = state.persona === null ? null : personaOf(state.persona);
  if (p !== null) out.push({ severity: 'info', message: `失敗するとしたら: ${p.risk}。この形を避ける仕組み (測定日を予定に入れる・先に時間を確保する) を 1 つ置いてください。` });
  return out;
}

// --- 日々のタスク -------------------------------------------------------------

export interface DailyPlan {
  readonly items: readonly GoalNode[];
  readonly overdue: readonly GoalNode[];
  readonly minutes: number;
  readonly budget: number;
}

/** 予定の並び順: 優先度の高い順・同じなら期日の早い順。習慣は「今日が期日」として並べる (遅れた物の後ろ・期日が先の物の前)。 */
const planOrder = (today: string) => (a: GoalNode, b: GoalNode): number => {
  const dueKey = (n: GoalNode): string => (isHabit(n) ? today : (n.due ?? '9999-12-31'));
  return priorityOf(b) - priorityOf(a) || dueKey(a).localeCompare(dueKey(b)) || a.id - b.id;
};

/** 今日だけの使える時間 (分)。今日の分が無ければ null。 */
const spareToday = (state: CoachState, today: string): number | null => (state.spare?.day === today ? state.spare.minutes : null);
/** 今日やる分: 期日の早い未完了タスクから、使える時間に収まる範囲 (最低 1 件)。 */
export function dailyPlan(state: CoachState, today: string): DailyPlan {
  const budget = spareToday(state, today) ?? dailyMinutesOf(state);
  const habits = state.nodes.filter((n) => n.kind === 'task' && habitDue(n, today));
  const tasks = [...openTasks(state.nodes), ...habits].sort(planOrder(today));
  // 今日の予定からだけ外した物は、並べない (期日を過ぎた物の数には入れる)。
  const off = state.rest?.day === today ? state.rest.ids : [];
  const items: GoalNode[] = [];
  let used = 0;
  for (const t of tasks) {
    if (off.includes(t.id)) continue;
    if (items.length > 0 && used + t.minutes > budget) break;
    items.push(t);
    used += t.minutes;
  }
  const overdue = tasks.filter((t) => !isHabit(t) && t.due !== null && t.due < today);
  return { items, overdue, minutes: used, budget };
}

// --- 表示 -------------------------------------------------------------------

/** 優先度の印 (上げた ⬆・下げた ⬇)。 */
const priorityMark = (n: GoalNode): string => (priorityOf(n) > 0 ? ' ⬆' : priorityOf(n) < 0 ? ' ⬇' : '');
const habitLabel = (c: HabitCycle): string => (c === 'weekly' ? ' 🔁毎週' : ' 🔁毎日');

const ICON: Readonly<Record<NodeKind, string>> = { purpose: '🌱', goal: '🎯', milestone: '🏁', task: '☐' };

export function renderTree(state: CoachState): string {
  const lines: string[] = [];
  const children = (id: number): GoalNode[] => state.nodes.filter((n) => n.parent === id);
  const walk = (n: GoalNode, depth: number): void => {
    const mark = n.kind === 'task' ? (n.done ? '☑' : '☐') : ICON[n.kind];
    const due = n.due === null ? '' : ` (〜${n.due})`;
    const min = n.kind === 'task' ? ` ${n.minutes}分` : '';
    const tags = n.kind === 'task' ? `${n.repeat === undefined ? '' : habitLabel(n.repeat)}${priorityMark(n)}` : '';
    lines.push(`${'  '.repeat(depth)}${mark} ${n.kind === 'task' ? `#${n.id} ` : ''}${n.title}${due}${min}${tags}`);
    for (const c of children(n.id)) walk(c, depth + 1);
  };
  for (const root of state.nodes.filter((n) => n.parent === null)) walk(root, 0);
  return lines.join('\n');
}

/** 次の目標の始め方 (計画が残っている間、「目標を決めたい」では始まらない)。 */
const NEXT_GOAL_HINT = '次の目標を始めるときは「やり直し」と話しかけてください (今の計画は消えます)。';
/** 計画の上限で断るときの、次の手。 */
const RESTART_HINT = '要らないタスクを「#番号 を計画から外す」で外すか、「やり直し」で最初から作り直してください (今の計画は消えます)。';

/** 今日やる物が無いときの文 (タスクが無い・習慣だけが残る・すべて完了を言い分ける)。 */
function nothingToday(state: CoachState): string {
  const tasks = state.nodes.filter((n) => n.kind === 'task');
  if (tasks.length === 0) return '計画にタスクがありません。「追加: ○○」で足してください。';
  if (tasks.some(isHabit)) return `今日やる分は済んでいます。習慣は、次の周期が来ると予定に戻ります。\n${NEXT_GOAL_HINT}`;
  return `未完了のタスクはありません。${NEXT_GOAL_HINT}`;
}

/** 今日の予定からだけ外してある、済んでいないタスクの番号。 */
function restedToday(state: CoachState, today: string): readonly number[] {
  const ids = state.rest?.day === today ? state.rest.ids : [];
  return ids.filter((id) => state.nodes.some((n) => n.id === id && n.kind === 'task' && (isHabit(n) ? habitDue(n, today) : !n.done)));
}
/** 番号の並び。多いときは、頭の分だけを言う (「#4・#5 … ほか 3 件」)。 */
const MAX_NAMED = 8;
const someNumbers = (ids: readonly number[]): string => (ids.length > MAX_NAMED ? `${numbers(ids.slice(0, MAX_NAMED), '・')} ほか ${ids.length - MAX_NAMED} 件` : numbers(ids, '・'));
/** 今日の予定に戻す言い方 (これだけを話したときに行う)。 */
const restBackSay = (ids: readonly number[]): string => `${ids.map((id) => `#${id}`).join(' と ')} を今日の予定に戻す`;

/** 予定の 1 行。 */
const planLine = (t: GoalNode): string => `☐ #${t.id} ${t.title} (${t.minutes}分・${t.repeat === undefined ? `〜${t.due ?? '期日なし'}` : habitLabel(t.repeat).trim()})${priorityMark(t)}`;
function renderPlan(state: CoachState, today: string): string {
  const plan = dailyPlan(state, today);
  const off = restedToday(state, today);
  const rested = off[0] === undefined ? '' : `(今日だけ外してある物: ${someNumbers(off)}。戻すなら「${restBackSay([off[0]])}」)`;
  if (plan.items.length === 0) return off.length === 0 ? nothingToday(state) : `今日 (${today}) の予定は空です。${rested}`;
  const head = `📅 ${today} の予定 (${spareToday(state, today) === null ? '使える時間' : '今日だけの時間'} ${plan.budget} 分のうち ${plan.minutes} 分)`;
  const body = plan.items.map(planLine).join('\n');
  const firstLate = plan.overdue[0];
  const late = firstLate === undefined ? '' : `\n\n⚠ 期日を過ぎた未完了が ${plan.overdue.length} 件あります。着手できなかった物は「#${firstLate.id} できなかった」のように教えてください (割れるときは、原因を聞いて小さく割ります)。${taskDueHint(taskDueAgain(state, firstLate, today))}目標の期限を延ばすときは「期限を変える: ○○」です。`;
  return `${head}\n${body}${rested === '' ? '' : `\n${rested}`}${late}\n\n終わったら下の「できた」を押してください (見えないときは「今日の予定」と話すと出ます。「#番号 完了」と話しても記録できます)。`;
}

/**
 * 今日でない日の予定を聞かれたときの答え (2026-12-28)。何も変えない。
 * 明日は、今日の予定が済んだ場合の見込みを、そう断って見せる (予定は、その日の期日と済み具合で決まるので、言い切らない)。
 * もっと先の日は、決まっていないと言う。直す前は、「明日の予定を教えて」「来週の予定を教えて」に、今日の予定を見せていた。
 */
function dayPlanText(state: CoachState, today: string, day: string): string {
  if (!/^(?:明日|あした|あす)/u.test(day)) return `${day}の予定は、まだ決まっていません (予定は、その日に、期日の早い順で決めます)。\n明日の見込みは「明日の予定」、全体の期日は「全体を見せて」で見られます。`;
  const now = dailyPlan(state, today).items;
  // 今日の予定が済んだ場合の、明日の並び (習慣は、今日の分を済ませた日が付くので、毎日の物は明日も並び、毎週の物は並ばない)。
  const after: CoachState = { ...state, nodes: state.nodes.map((n) => (now.some((t) => t.id === n.id) ? { ...n, done: true, doneOn: today } : n)) };
  const next = String(addIsoDays(today, 1));
  const items = dailyPlan(after, next).items;
  const premise = now.length === 0 ? '' : ` (今日の予定 ${someNumbers(now.map((t) => t.id))} が済んだ場合。残れば、その分が先に並びます)`;
  return `📅 明日 (${next}) の予定の見込み${premise}\n${items.length === 0 ? '明日やる物は、ありません。' : items.map(planLine).join('\n')}\n\n明日になったら「今日の予定」と話してください (その日の済み具合で決まります)。`;
}

function renderCritique(items: readonly Critique[]): string {
  if (items.length === 0) return '今の情報の範囲では、大きな穴は見当たりません。';
  return items.map((c) => `${c.severity === 'warn' ? '⚠' : '💭'} ${c.message}`).join('\n');
}

/** 予定のボタンに出すタスクの数 (完了にすると次のタスクが繰り上がる)。 */
export const MAX_PLAN_BUTTONS = 3;

/** 押し間違えた「できた」を戻すボタン。 */
const undoChip = (id: number): string => `↩ #${id} 取り消し`;

/**
 * 予定に添えるボタン (2026-12-23)。タスクごとに「できた」「できなかった」を出し、番号を打たずに記録できるようにする。
 * 習慣は割らないので「できた」だけ。`undoId` は今完了にしたタスク (押し間違えたら戻せる)。どの文も、話しかけても同じに読める。
 */
function planChips(state: CoachState, today: string, undoId?: number): readonly string[] {
  const chips = dailyPlan(state, today)
    .items.slice(0, MAX_PLAN_BUTTONS)
    .flatMap((n) => (isHabit(n) ? [`✅ #${n.id} できた`] : [`✅ #${n.id} できた`, `💦 #${n.id} できなかった`]));
  return [...chips, ...(undoId === undefined ? [] : [undoChip(undoId)]), '全体を見せて'];
}

/** 立場を選ぶボタン (名前をそのまま答えにする —— `detectPersona` がどの名前も自分の立場として読む)。 */
const PERSONA_CHIPS: readonly string[] = PERSONAS.map((p) => p.label);

const personaMenu = (): string => PERSONAS.map((p, i) => `${i + 1}. ${p.label} — ${p.blurb}`).join('\n');
const personaAsk = (): string => `番号 (1〜${PERSONAS.length}) か、あてはまる言葉で答えてください。\n${personaMenu()}`;

// --- 会話の 1 手 -----------------------------------------------------------------

const turn = (state: CoachState | null, text: string, suggestions: readonly string[], relatedServices: readonly ServiceId[] = []): CoachTurn => ({
  state,
  text,
  suggestions,
  relatedServices,
});

export function newCoachState(today: string): CoachState {
  return { v: 1, phase: 'persona', persona: null, answers: {}, startedOn: today, nodes: [], nextId: 1 };
}

function nextQuestion(state: CoachState): (typeof QUESTIONS)[number] | null {
  for (const q of QUESTIONS) {
    if (state.answers[q.key] === undefined) return q;
  }
  return null;
}


// --- 元に戻せない頼み (終了・やり直し) と計画の確定は、それだけを言ったとき (2026-12-24) ---------------------
// 直す前は、語が在るだけで行っていた。「コーチをやめないで」「コーチを終了するとどうなる？」で目標と計画が消え、聞き取りの答え
// 「少年野球のコーチをやめるまでに県大会へ」で答えが消え、「進めてもいい？」「はい、でも…」で計画が確定した。
// 「頼んだと読める言い方」を増やすと「今日は時間がないのでコーチはやめておきます」「進めないでください。お願いします」まで通るので、
// 知らない言葉が 1 つでも付いたら行わず、そのまま打てる言い方を返す (手間は 1 言増えるだけ。消した計画を戻せるのは、消した直後だけ)。

/** 頼みの前に付いてもよい言葉。「違う、やり直し」「いや、コーチをやめる」「わかりました、やり直し」は、直前の事への返事かもしれないので入れない。 */
const BEFORE_ONLY =
  '[「『\\s]*(?:(?:すみません|ごめん(?:なさい|ね)?|申し訳(?:ありません|ないです|ございません)|はい|うん|ok|了解(?:しました|です)?|では|じゃあ?|それでは|やっぱり?|やはり)(?:が|けど)?[、,。.!！\\s]*)*';
/** 文の区切りと、頼みに付ける絵文字。泣く・驚く・断る絵文字と「…」は、迷っているのかもしれないので入れない。 */
const TRIM = '(?:(?<![.。・])[.。]|[!！〜~ー\\s」』♡♥❤🙏🙇😊☺😀😃😄😁😆🙂😌👍👌💪✨🎉👋🌸🎄♀♂\\p{Emoji_Modifier}\\uFE0F\\u200D])';
/** 頼みの後ろに付いてもよい、ていねいな頼み方。 */
const POLITE_ONLY = `(?:ください|下さい|ほしい(?:です)?|欲しい(?:です)?|(?:もらえ|いただけ|頂け)(?:る|ます|ません)(?:でしょう)?か[?？]?)?(?:(?:${TRIM}|[、,])*(?:お願い(?:(?:致|いた)?します)?|よろしく(?:です)?))*`;
/** 終了の頼みは、お礼・おわびが付いてもよい (文を分けて言ったとき。「目標を消して、ごめん」は、もう消した話のおわび)。 */
const THANKS_ONLY = `(?:${TRIM}+(?:(?:今まで|これまで|短い間でしたが|本当に|どうも)[、\\s]*)*(?:ありがとう(?:ございま(?:した|す))?|お(?:世話に|疲れ(?:さま|様)(?:で|に)?)(?:なりました|した)?|すみません|ごめん(?:なさい)?|さようなら))*`;
/** 案内するだけの話 (消さない) の、終わりに在ってよい物。 */
const LOOSE_END = '[?？、,。.!！〜~ー…」』♡♥\\s\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\uFE0F\\u200D]*$';
const only = (body: string, after = ''): RegExp => new RegExp(`^${BEFORE_ONLY}(?:${body})${POLITE_ONLY}${after}${TRIM}*$`, 'u');
/** コーチの終了だけを言う言葉 (「コーチを終了」「コーチをやめます。ありがとうございました」「目標を消して」)。「やめたい」は弱音とも、「コーチを辞めます」は仕事の話とも読めるので聞き返す。 */
const EXIT_ONLY = only('(?:もう[、\\s]*)?(?:この|ゴール)?コーチ(?:を?\\s*終了(?:です|で(?=お願い)|(?:する|します|して)?ね?)|を\\s*やめ(?:る|ます|て))|(?:この)?目標を\\s*消(?:す|します|して|去(?:する|します|して)?)', THANKS_ONLY);
/** 前に別の語が付いた物 (「サッカーコーチ」「売上目標」「事業計画」「野球のコーチ」「来期の計画」) は、このコーチの話ではない。「ゴールコーチ」「今日コーチを…」「私の目標」は違う。 */
const MINE =
  '(?<![ァ-ヶー一-龠](?<!ゴール|[今旦度日回中後前月週朝時際局切]))(?<!(?<!(?<![ねたみ])[こそあ]|私|自分|あなた|アプリ|目標|設定|ゴール|コーチ|ai|今|いま|まで|前|さっき|今日|本日|今週|今回)の\\s*)';
const COACH_OFF = `${MINE}コーチ(?:ング|モード)?[をはの、,\\s]*(?:(?:もう|一旦|いったん|途中で)\\s*)?(?:やめ(?!てしま(?!いた))|辞め|止め|終了|中止|停止|(?<=を\\s*)終(?:わ[るりら]|え)|終わり(?=に|方|たい|[。.!！?？\\s]|$)|閉じ|リセット|消(?![えゴ])|削除|いらな|要らな|不要|もういい)(?![^。]{0,30}(?:メール|手紙|挨拶|文面|文章|line|言われたら|伝え|失業|保険|退職|転職))`;
const GOAL_ITSELF = `${MINE}目標(?![ァ-ヶ一-龠](?<![全消削]))`;
/** 「この計画を消して」「計画を全部削除したい」「今までの答えを消して」。「古い計画を破棄する」「計画を消費税込みで」は違う。 */
const PLAN_OFF = `${MINE}(?<![いなる])(?:計画|答え|プラン|(?:予定|スケジュール|ゴール|やること|タスク)(?=[をはも]?\\s*(?:全部|全て|すべて)))[をはも]?\\s*(?:全部|全て|すべて)?\\s*(?:消(?:[すそせ]|し(?!ゴム)|去)|削除|破棄)`;
/** 終了の語が在る話 (頼みとは限らない)。「目標を消化」「目標が消えた」「目標の変更を取り消して」「目標を達成して借金を消したい」は違う。 */
const EXIT_WORD = new RegExp(`${COACH_OFF}|${PLAN_OFF}|${GOAL_ITSELF}、?(?![^。、消削]{0,10}(?:の|を[^。、消削]{1,12}を))[^。、消削#]{0,8}?(?<!取り?)(?:消(?:[すさせそ]|し(?!ゴム)|去)|削除)`, 'u');
/** コーチが動いていないときの、終了・お礼の話。 */
const IDLE_TALK = new RegExp(`${COACH_OFF}|コーチ[^。]{0,6}(?:ありがと|お疲れ|さようなら|終わ)`, 'u');
/** やめたい言葉だけの話 (「やめたい」「終了でお願いします」「やめてもいいですか」)。計画が動き出した後は、ほかの頼みへの返事かもしれないので読まない。 */
const QUIT_BARE = new RegExp(
  `^${BEFORE_ONLY}(?:(?:もう|一旦|いったん|どう(?:やって|すれば|したら)|途中(?:です|だ)?(?:が|けど|で(?!(?:やめ|終わ)る|終わりに?する|中断する))|(?:時間がない|忙しい|面倒(?:くさい)?|疲れた|質問が多い)な?(?:ので|から)|(?:コーチさん|(?:この)?(?:聞き取り|質問)|この(?:会話|話|アプリ)|(?:目標|ゴール)設定|(?:目標|計画|ゴール)を(?:決め|立て|作)るの)[をはも]?|やめたいので)[、\\s]*){0,3}(?:(?:やめ|辞め)(?:る(?:には(?=$|.*(?:ど[うこのれ]|何|[?？]))|方法|ボタン)[^。]{0,14}|る|ます|られ(?:る(?!か[?？]?$)|ます)|たい|て(?:も(?:いい|大丈夫))?|とく|とき(?:ます|たい)|ておく|ておきます|よう|させて|方(?:は|を(?:教えて)?)?)|終了(?:(?:する)?(?:方法|ボタン|の仕方)[^。]{0,6})?|終わ(?:る(?!か[?？]?$)|り|らせて)|キャンセル|中止|中断)` +
    `(?:で|に)?(?:する|します|して|したい|しよう)?(?:と思います|(?:ん|の)?(?:です|だ)?(?:が|けど)?|です)?か?${POLITE_ONLY}${LOOSE_END}`,
  'u',
);
const FROM_START = '(?:最初|はじめ|初め|一|1|ゼロ|0)っ?から';
const REDO_HEAD = `(?:(?:もう(?:一|1)(?:度|回)|全部|(?:この)?(?:計画|目標|聞き取り|全体|コーチ)(?:を|の|は)?|${FROM_START})[、,\\s]*)*`;
/** このコーチをやめる・やり直すと言い始めた話 (`COACH_TALK` の言葉だけの話・「終了」「不要」「と思う」のとき、このコーチへの話とする。「コーチをやめようと思う」「すみません、コーチを終了したいです」)。「コーチを辞めた」「コーチをやめないこと」「コーチをやめたいと言えない」は、仕事のコーチの話かもしれない。 */
const QUIT_COACH =
  /^(?:もう|やっぱり?|すみません|ごめん(?:なさい)?|[、\s])*(?:この|ゴール|ai(?:の)?)?コーチ(?:機能|と?の(?:会話|話|質問|聞き取り|機能|利用|途中(?:で(?:すが)?)?))?[をは、]?(?:もう|一旦|いったん|今日[はで]?|今すぐ|いますぐ|早く|一[度回]|途中で|ここで|完全に|[、\s])*(?:やめ|終(?:わ|了)|キャンセル|リセット|中[止断]|やり直|いいで|結構|不要|いらな)(?!(?:られ|し)?た(?![いくら])|な|ず|られな|.*と(?:言|考えら))/u;
/** 聞き取り中の「もういいです」。答えではなく、やめたい話 (確認中は、計画でよいという話かもしれないので読まない)。 */
const ENOUGH = /^(?:もう|じゃあ?)\s*(?:いい|結構|十分)(?:です)?[よや]?[。.!！\s]*$/u;
/** やり直しだけを言う言葉 (「やり直し」「最初からやり直して」「コーチをやり直します」)。「もう一度やり直します」は、タスクの話とも読めるので聞き返す。 */
const REDO_ONLY = only(`やり直し(?:で|に(?:する|します|して)|を(?=\\s*(?:お願い|よろしく))|を?(?:する|します|して))?|${FROM_START}\\s*やり(?:直|なお)し(?:で|て|ます)?|コーチを\\s*やり(?:直|なお)(?:し(?:て|ます)?|す)`);
/** 聞き取り中に、このコーチをやめる・止めると言っているか (`COACH_TALK` の言葉だけでできた話で見る。「コーチを今日はやめたい」「コーチの質問はもういい」)。 */
const COACH_STOP = /コーチ(?!ング|が|[、,\s]+[^。、]{1,12}(?<!聞き取り|質問|話|設定|これ|それ|全部|計画|目標)を\s*やめ)[^。]{0,14}(?:(?:やめ|終わ)(?!てしま(?!いた)|った|り(?:ませ|が)|らな|られ[まな][せい])|終了|止め|中止|休[みん止憩]|切[っり]|抜け|閉じ|離れ|オフ|ストップ|キャンセル|中断|解除|結構|いら[なん]|いりま|要ら|要り|不要|必要[なあ]|(?<!で|でも)いいで|いいや|もういい)[ぁ-ん]{0,10}(?<!から)[。.!！?？\s]*$/u;
/** 計画の確認中は、「直すなら「やり直し」」と案内しているので、「やり直したい」「計画をやり直して」も受ける。 */
const REDO_IN_REVIEW = only(`${REDO_HEAD}(?:やり直し(?:で|に(?:する|します|して|しよう)|を(?=\\s*(?:お願い|よろしく))|を?(?:する|します|して))?|やり(?:直|なお)し(?:て|ます|たい(?:です)?|ましょう|といて))`);
/** やり直しの話だけをする発話 (「もう一度やり直します」「全部やり直したいんだけど」)。何をやり直すかは言っていない。「やり直しが多い」「やり直しを頼むメール」は、ほかの話。 */
const REDO_BARE =
  `^[「『\\s]*(?:(?:[ぁ-んー]{1,8}|ok|了解|違(?:う|います)(?:けど)?|申し訳[ぁ-ん]{1,8})[、,。.!！\\s]+){0,4}(?:やっぱり?|やはり|では|じゃあ?|すみません(?:が)?|ごめん(?:なさい|だけど|けど)?|はい|いや|違う|本当に|だから|早く|もう)?${REDO_HEAD}やり(?:直|なお)(?:す|そう|し` +
  `(?:で|に|を)?(?:する|します|して|したい|しよう|ます|て|たい|ましょう|といて)?(?:(?:ん|の)?(?:です|だ)?(?:が|けど|けれど)|(?:も|でも)?いい(?:です)?[かよ]?|と思(?:います|う)|です)?)${POLITE_ONLY}${LOOSE_END}`;
/** やり直しの語が在る話 (「コーチをやり直すと？」「計画を最初から作り直したい」)。「見積書を最初から作り直したい」「目標設定シートを作り直す」「計画を作り直したので #4 完了」は、ほかの話。 */
const REDO_WORD = new RegExp(`(?:${MINE}コーチを\\s*やり|${MINE}(?:計画|目標|聞き取り)(?:を|から|は|も|全|\\s)[^。]{0,10}(?:やり|作り))(?:直|なお)(?!し(?:た(?![いくほ方ら])|ました))|${REDO_BARE}`, 'u');
/** 聞き取り中の「やり直せる？」。進行中は、AI が書いた文のやり直しかもしれないので読まない。 */
const REDO_ASK = `^${REDO_HEAD}やり(?:直|なお)(?:(?!し(?:[がに]|の(?!方法|手順|仕方|やり方|ボタン)|(?!方|可|出来)[ァ-ヶ一-龠]))[^。、]{0,10}[?？]|し(?:は|も|って)?(?:でき|可能)[^。、]{0,6}か。?)\\s*$`;
const REDO_WORD_IN_TALK = new RegExp(`${REDO_ASK}|${REDO_WORD.source}`, 'u');
const REDO_ALONE = new RegExp(`${REDO_ASK}|${REDO_BARE}`, 'u');
/** 計画の確認中の、やり直しの話。「やり直しはいらない」は、いまの計画でよいという話。 */
const REDO_WORD_IN_REVIEW = new RegExp(`(?:やり|(?:^|[\\s、。]|全部|から|度|回)作り)(?:直|なお)(?![^。]{0,12}(?:いらな|いりま|要らな|不要|必要(?:は|も)?な|しない|しませ|[な無]し|なくて))|${REDO_WORD.source}`, 'u');
/** 終了・やり直しを、それだけ言ったか (`said`)・語は在るが決まらないか (`unsure`)・話していないか (null)。 */
const saidOnly = (t: string, word: RegExp, said: RegExp): 'said' | 'unsure' | null => (said.test(t) ? 'said' : word.test(t) ? 'unsure' : null);
/**
 * 聞き取りの答えではなく、このコーチの話か (「コーチをやめたいのですが」「コーチをやめるとどうなる？」「コーチを終了して普通に話したい」)。「コーチを
 * 辞めて独立する」「コーチを辞めずに続けられたか」「今日のタスクを全部消せたか」「やり直しをなくす」は答え。
 */
const ABOUT_COACH = new RegExp(
  `(?:(?!コーチング)${COACH_OFF}(?!ず|な[くか]|ないで(?=続|い[られ]|や|す)|[時方]が(?:わか|分か)|[^、。]{0,6}と(?:言[わうっい]|思(?:わ|う(?!(?:ん?(?:です|だ)?(?:が|けど|けれど)?)?[。.!！\\s]*$))|相談|頼))|(?:この|今の|いまの|今までの|いままでの|これまでの|さっきの|ここまでの)\\s*${PLAN_OFF}|^(?:(?:ゴール)?コーチの|前の)?(?:計画|答え)を?(?:全部|全て|すべて)?(?:消|削除)し(?=て(?:ください|下さい|ほしい)?[。.!！\\s]*$|たい)|${MINE}コーチを\\s*やり(?:直|なお)|${GOAL_ITSELF}[をは]?\\s*(?:消(?!さ(?!ないで))|削除))(?!さ(?:れ|せられ|せてもら))(?:[ぁ-ん目標計画答データ記録内容消残戻方法時場合良下欲願全部今後教迷続手順思考悩何言新書始確認打直押終了前聞相談普通別他会話履歴途中再開明日可能問題保存料金面機質操作入力]|大丈夫|ボタン|チャット|メニュー|ホーム){0,24}?(?:(?<!ため|まで|に|から|ので|のに|こと|ばかり)(?![ぁ-んァ-ヶー一-龠a-z0-9、,])|(?<=が|けど|けれど|の|と|は|です|ます|たい)(?=[、,]))|${REDO_ASK}|${REDO_BARE}`,
  'u',
);
/** 終了・やり直しで消した目標と計画を、直後に戻す言い方。 */
export const COACH_UNDO = '元に戻す';
const GO_ASK = 'この計画で進めてよければ「進めて」と';
const REVIEW_ASK = `計画はまだ確認中です。${GO_ASK}だけ答えてください。`;
const WAITING = '計画の確認中です。「進めて」で確定、「見直して」で疑う点の再確認、「やり直し」で最初からになります。';
const REVISE = '目標や期限だけを直すなら「目標を変えたい」「期限を変えたい」と話してください。';
/** 終了・やり直しの合言葉。 */
type Farewell = 'コーチを終了' | 'やり直し';
/** 終了・やり直しをまだしていないことと、すると何が消えるか・どう話せばよいか。 */
function farewellNote(say: Farewell, phase: CoachPhase): string {
  const [not, doing, wish] = say === 'やり直し' ? ['まだやり直していません', '最初からやり直す', 'やり直す'] : ['コーチは終了していません', '終了する', '終了する'];
  const lost = phase === 'persona' ? '' : `${doing}と、いままでの答え${phase === 'interview' ? '' : 'と計画'}を消します (直後なら「${COACH_UNDO}」で戻せます)。`;
  return `${not}。${lost}${wish}なら「${say}」とだけ話してください。${say === 'やり直し' && (phase === 'review' || phase === 'active') ? REVISE : ''}`;
}
/** 案内した後の、どちらとも決まらない返事 (「はい」「終了して」「お願いします」「はい、進めてください」)。ボタンの「進めて」は違う。 */
const AFTER_NOTE = new RegExp(
  `^(?!.*(?:やっぱり?|もう|じゃあ?)\\s*いい)${BEFORE_ONLY}(?:本当に|早く|だから)?(?:はー*い|うん|ええ|ok|お願い(?:(?:し|致し|いたし)ます)?|(?:終了|リセット|実行|削除)(?:で|する|します|して|したい)?|(?:やめ|辞め)(?:る|ます|て|たい)|終わ(?:る|ります|って|り(?:に(?:する|します|して|したい))?)|消(?:す|します|[しえ]て(?:も?いい)?)|やり直(?:す|します|して|したい)|(?:それで\\s*)?(?:進めて|(?:も\\s*)?(?:いい|大丈夫)))(?:です)?よ?${POLITE_ONLY}${LOOSE_END}`,
  'u',
);
/** 案内した後の短い返事に在れば、その案内への返事と読む言葉。聞き取りの答えや、画面の案内にしない。 */
const OF_NOTE = /続け|やめ|辞め|終|消|残|戻|やり直|作り直|最初から|変え|考え|間違|なんで|なぜ|どうして|キャンセル|嫌|^いや|(?:もう|じゃあ?)\s*いい/u;
/** 案内した後・消した直後の話が、このコーチのことだけか。漢字とカタカナは、下の物だけ (「残業を減らす」「タバコをやめる」「予約を取り消して」は、ほかの話)。 */
const COACH_TALK =
  /^(?!.*[ぁ-ん]{2}(?<!それ|これ|ぜんぶ|もの|こと|[るたい]の)を)(?:[ぁ-んー、,。.!！?？…〜~\s「」『』♡♥🙏😢😭😱元戻取消続間違待辞止終了直押早今前全部会話聞状態復助願本当残申訳可能出来計画目標答最初変考嫌期限少気持構迷悩後何無理結分途中質問普通設定決立面倒時保存回入力場番号日明使合白紙始多別一旦要失敗困教見言私完体新追加足作置件削除機能利用度切抜離必閉断解憩#0-9]|大丈夫|方法|下さい|欲しい|コーチ(?!ング)|ゴール|プラン|データ|キャンセル|リセット|ボタン|メニュー|アプリ|ホーム|チャット|モード|オフ|ストップ)+$/u;
/** コーチの終了・やり直しから言い始めた話 (「コーチを終了して仕事に戻ります」「コーチをやめるのは無料ですか」)。 */
const COACH_FIRST = /^[ぁ-んー、,\s少]{0,12}コーチを?\s*(?:一旦|もう)?\s*(?:終了|やめ|リセット|やり直)(?:し?(?:て|た[いら]|ます)|(?:する|す|る)[とのな])/u;
/** そのうち、続けるほうの返事。 */
const STAYS = /続け|(?:やめ|辞め)(?:な|ませ|るの(?:は|を)?\s*やめ)|戻|間違|考え|(?<!コーチ[をは]?\s*)キャンセル|嫌|^いや|(?:もう|じゃあ?)\s*いい|(?:消|直)さな|しない/u;
/** 案内した後の、続ける・わかったという返事 (「続けます」「わかりました」)。聞き取りの答えにはしない。 */
const KEEPS_ON =
  /^(?:(?:はい|うん|ok|オッケー?|オーケー?|いえ|いいえ|やっぱり?|なるほど|(?:わか|分か)(?:った|りました)|承知(?:しました)?|了解(?:しました)?|続け(?:る|ます|たい|ていきます)|やめ(?:ない|ません)|このまま(?:で)?|大丈夫|なんでもない|(?:もう|(?<=やっぱり?\s*))いい|戻(?:る|って|ります)|ありがとう(?:ございます)?)(?:です)?[ねよ]?[、,。.!！〜~ー\s]*)+$/u;

/** 計画の確定は、「この計画でよい」と言う言葉だけでできている話のとき。知らない言葉 (「でも」「見直して」「？」) が 1 つでも在れば、確定しない。 */
const PLAN_PART = '(?:スケジュール|日程|期限|期日|日付|ペース|順番|量|優先度|タスク|段階|目標)';
const WHICH = '(?:(?:この|その|今の|いまの|上の|こちらの|提案の|こんな|さっきの|先ほどの)\\s*)?';
const PLAN_ALL = '(?:計画|案|内容|プラン|感じ|流れ|形|方向|方針)';
const AS_IS = '(?:の?(?:通り|とおり|どおり|まま))';
/** この計画を指す言葉 (「この計画で」「これで」「このまま」「計画はOK」)。一部だけの話 (「この期限で」「目標はこれで」) は違う。 */
const THIS_PLAN = new RegExp(
  `^(?:(?:${WHICH}${PLAN_ALL}|これ(?![かまらだくほ])|それ(?![かまらだほ以])|こちら(?!で\\s*[やし決頑が対考調])|全部|すべて|全て)(?:${AS_IS}?(?:で(?![もき])|に)|${AS_IS}(?=\\s*や))|${WHICH}(?:計画|プラン|内容)[はも]?\\s*(?=ok|オッケー|問題な)|(?:この|その|今の|いまの)\\s*(?:まま|通り|とおり)(?:で(?!も)|に)?|(?:予定|計画|提案)(?:通り|どおり)(?:に|で)?|確認しました)`,
  'u',
);
/** それだけでは同意にならない言葉 (計画の一部の話「期限は」・あいさつ・気がかり)。この後ろに「進めて」か「これでいいです」が要る。 */
const ASIDE_WORD = new RegExp(
  `^(?:${PLAN_PART}[はも]\\s*(?:[こそ]れで|[こそ]のまま(?:で)?)|${WHICH}(?:${PLAN_ALL}|${PLAN_PART}|続き|作業)${AS_IS}?(?:で(?![もき])|に|[はもをのが])?|コーチ(?=[、,\\s])|こんにちは|こんばんは|おはよう(?:ございます)?|お疲れ(?:さま|様)|忙し(?:い|く)|(?:きつ|厳し|難し|多|長|短|近)(?:い|そう)|大変(?:そう)?|不安|心配|緊張|(?:自信|時間)[はが]?(?:ない|ありません)|(?:わか|分か)らない|でき(?:そう|るかな))`,
  'u',
);
/** 「進めて」と言う言葉。「始めてです」(初めて)・「確定できたら」は違う。 */
const GO_WORD =
  /^(?:(?:進め|始め(?!て\s*(?:[でなのだ]|[見み]ました)))(?:ちゃ(?:って|います|いましょう|おう)|と(?:いて|きます|きましょう)|て(?:い(?:く|きます|きましょう|こう|きたい)|み(?:る|て(?=\s*[下く])|ます|ましょう|よう|たい)|お(?:いて|きます|きましょう))?|ます|ましょう|よう|たい|る(?:ぞ|よ|ね|こと(?:に(?:します|する|しました))?)?(?=[です、,。.!！\s」』]*$))|(?:スタート|開始|確定|決定|実行)(?:し(?:て|ます|ましょう|よう|たい)|する|を(?=\s*お願い)|(?=で(?!き)|お願い|[、,。.!！〜~ー\s」』]|$))|やってみて|次に進(?:んで|みます|もう))/u;
/** 「はい」と同じ返事。 */
const YES_WORD =
  /^(?:はいっ?|うん|ええ(?![えー〜~っ!！…])|そう(?:しましょう|して)|yes|ok(?:ay)?|おk|お(?:っ)?け|オッケー?|オーケー?|了解|りょうかい|りょ(?!う)|承(?:知|認)|かしこまりました|(?:わか|分か)(?:りました|った)|賛成|(?:異議|問題)(?:な(?:い|し)|ありません)|go|いい(?:です)?よ(?!ね)|(?:いい|良い|よい)と思(?:う|います)|(?:よろしく|宜しく)?お(?:願|ねが)い(?!だ)(?:(?:し|致し|いたし)ます)?|よろしく|宜しく|(?:頼|たの)(?:む|みます)|決まり|[👍👌🙆⭕✅🆗]+)/u;
/** 前向きな言葉 (それだけでは、断りや感想とも読める物)。「これで」「この計画で」に続けば、同意。 */
const FINE_WORD =
  /^(?:(?:いい|良い|よい)(?:感じ|計画|ね|や)?|気に入(?:った|りました)|大丈夫(?:そう)?|結構|完璧|ばっちり|最高|(?:よ|良)さそう|納得(?:しました)?|します|決め(?:ます|ました|た)|(?:い|行)(?:く|きます|きましょう|こう|きたい)|や(?:る|ります|ろう|りましょう|って(?:み(?:る|ます|たい|よう)|い(?:く|きます|きましょう|こう|きたい)))|(?:頑張|がんば)(?:る|ります|ろう|りましょう|ってみます)|そうします|(?:毎日)?続けます|100点|お?任せ(?:します|ます)|もちろん|ぜひ|構(?:いません|わない)|(?:直す|変える)(?:ところ|所)は?(?:ない|なし|ありません))/u;
/** それだけでは同意にならず、同意を変えもしない言葉。 */
const PLAIN_WORD =
  /^(?:では|でした|です(?:が|けど)?(?!よね|か)|でき(?:れば|たら)|(?:よろし|よ|良)ければ|よし|だけど|だ?と思(?:う|います)|早く|すぐに?|どんどん|少しずつ|一緒に|是非|なるほど|まあ|で(?!も)|だ(?!け|よね|が|っ)|しました|(?:致し|いたし)ました|くださ?い|下さい|ちょうだい|どうぞ|全然|あ(?=[、,\s])|ほしい|欲しい|ね|よ(?!ね)|わ(?!か)|な?ので|から|けど|けれど|し(?=[、,\s])|な?ん(?=です|だ)|っす|全部|すべて|全て|とりあえず|いったん|一旦|まず(?:は)?|ひとまず|もう(?:迷(?:わない|いません)|(?!\s*(?:少|すこ|ちょ|一|1)))|早速|さっそく|特に(?:な(?:い|し))?|とても|すごく|えっ?と|ちょっと|少し|そう(?:です|だ)|すごい|(?:わか|分か)りやすい|見やすい|楽しみ(?:に(?:してい|して)ます)?|(?:読|見)(?:みました|ました|んだ)|合って(?:る|い(?:る|ます))|無理[のが]ない|(?:続け|頑張り|がんばり|守り|叶え|達成し|間に合わせ)たい|(?:後|あと)で\s*(?:見直|直|確認)(?:す|し(?:ます)?)|合わな(?:ければ|かったら)\s*(?:やり直|見直|直)(?:す|し(?:ます)?)|やっぱり?|じゃあ?|予定(?:通り|どおり)に?|(?:納得|理解)(?:でき(?:ました|た)|し(?:ました|た))|確認でき(?:ました|た)|(?:素晴|すば)らしい|変えず(?:に)?|お手数(?:です|をおかけします)が|恐れ入りますが|無理(?:せず|なく)(?:に)?|はやく|それ(?:では|なら)|可能(?:であれば|なら)|問題が?(?:なければ|ないなら)|大丈夫なら|今日から|(?:明日|あした|あす|来週|年明け|来年)から(?=\s*(?:頑張|がんば|や[りる]))|待ってました|お?待たせ(?:しました|て)|(?:やり直し|見直し|変更|修正|質問|追加)は?(?:ない|[な無]し(?:で)?|ありません|いらない|いりません|不要|(?:もう)?いい(?=ので|から))|ありがとう(?:ございます)?|すみません|ごめん(?:なさい)?|(?:もら|いただ|頂)(?:って|いて)(?:も?\s*(?:いい|良い|よい|大丈夫)(?:です|でしょう)?か?[?？]?|も(?=\s*(?:いい|良い|ok|大丈夫|構)))?|も(?=\s*(?:いい|良い|よい|ok|大丈夫|構)(?!.*[かな?？]))|(?:もらい|いただき|頂き)たい|(?:もら|いただ|頂)(?:え|け)(?:る|ます|ません|ない)(?:でしょう)?(?:と(?:助かります|助かる|うれしい|嬉しい)|か?[?？]?)|(?:もらえ|いただけ|頂け)れば(?:と思います)?|くれ(?:る|ます|ません|ない)?か?[?？]?|笑|m(?=\(|$)|[\s、,。.!！〜~ー…・「」『』♪♡w]|\((?:笑|[^()ぁ-んァ-ヶ一-龠a-z0-9]{1,12})\)|(?![❓❔⁉❌✖🙅👎🚫🆖🤔😢😭😩😫😓😥])(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}♀♂]|\uFE0F|\u200D))/u;
/** 言葉はそろっていても、同意と決まらない話 (「もういいよ」「それなら結構です」「はい、えっと」「はい…」「無理のない計画でお願いします」「わかりました。後で確認します」)。 */
const NOT_YES = /(?:少し|ちょっと)\s*(?:早|はや)く|(?:[なす良よつし長短多近]い|いい|(?<!こん)な)\s*(?:計画|目標|案|内容|プラン|スケジュール|日程|ペース|順番|量|期限|期日|形|流れ|感じ)で(?!す)|(?:後|あと)で|(?:もう|じゃあ?|なら|やっぱり?|特に|とりあえず|いったん|ひとまず)[、,\s]*(?:いい|ええ|良い|よい|結構|大丈夫)|(?<!で\s*)(?:結構|(?:いい|良い|よい)や)|ちょっと\s*(?:ごめん|すみません)|(?<![にで]\s*)決めます|(?:えっ?と|まず(?:は)?|とりあえず|いったん|一旦|ひとまず|もう|やっぱり?|じゃあ?|では|それなら|けど|けれど|が|(?<!な)し|ちょっと|少し|から(?!ね)|[.・。、,…]{2}|…)(?:[\s、,。.!！〜~ー笑wね]|\uFE0F|\p{Extended_Pictographic})*$|(?:[、,。.!！\s]あ|[。.!！]\s*そうだ)(?:[\s、,。.!！]|すみません|ごめん(?:なさい)?|そうだ)*$/u;
/** 気がかり・あいさつ。後ろに、よいと言う言葉が無ければ、よいと言う話ではない (「期限がきついです」「こんにちは」)。 */
const WORRY = /忙し|きつ|厳し|難し|[多長短近](?:い|そう)|大変|不安|心配|緊張|(?:自信|時間)[はが]?(?:ない|ありません)|(?:わか|分か)らない|できるかな|こんにちは|こんばんは|おはよう|お疲れ/u;
/** 計画を直したい話 (目標・期限を変える言い方を添える)。 */
const WANTS_CHANGE = /(?<!やり|見)直|修正|変更|変え|減ら|増や|に(?:したい|するので)|別の|違う|違い|下げ|上げ|きつ|厳し|難し|大変|忙し|時間[がも]な|[多長短]い|(?:多|早|長|短)(?:すぎ|そう)|間に合わ|軽く|簡単|休み/u;
/** 「始めたいけど時間がない」「進めたいんですけど」: 「進めて」と言い切っていない。「進めてもいいけど、これでお願いします」は、後ろで言い切っている。 */
const GO_BUT = /(?:進め|始め|開始|確定|スタート)[^。、]{0,10}(?:けど|けれど|(?:です|ます)が)(?![\s\S]*(?:進め|始め|確定|(?:これ|それ|計画|まま)で|お願い))/u;
/** 計画の一部だけを決めたい話 (「期限を決定したい」) と、違う計画で始めたい話 (「短いタスクから始めたい」)。 */
const PART_GO = new RegExp(`${PLAN_PART}[をはも]?\\s*(?:確定|決定)|(?:い|(?<!こん)な)\\s*(?:${PLAN_PART}|${PLAN_ALL})(?:で|から)\\s*(?:始め|スタート|開始|確定)|[短長]い\\s*(?:${PLAN_PART}|${PLAN_ALL})で\\s*進め`, 'u');
/** 「進めて」と言った後ろに、気がかりや、やめる話が在るか (「始めたい。だけど時間がない」「進めてください。やっぱりいいです」)。 */
const goTakenBack = (t: string): boolean => {
  const after = String(t.split(/進め|始め|開始|確定|スタート/u).pop());
  return (WORRY.test(after) && !/頑張|がんば|や(?:り|って)|お願い|よろし/u.test(after)) || /(?:やっぱり?|ごめん(?:なさい)?|すみません)[\s、,。]*(?:いい|良い|よい|結構|大丈夫)/u.test(after);
};
/** 「進めて」の前に言う、番号の話の文 (「#4 は明日から始めるね。」「#4 は完了です。」)。 */
const NUMBER_LEAD = new RegExp(
  `^[^?？]{1,80}?(?:(?:です|ます|[ただるうくすつぬぶむぐいな])(?:ので|んで|けど|けれど)|(?:です|ます|[ただるうくすつぬぶむぐい])(?:が|し)|${WHY_FROM}|(?:です|ます|ました|でした|んだ|大丈夫|[るうくすつぬぶむぐ](?:ね|よ))(?:ね|よ)?(?=[。!！、,\\s]))[、,。!！\\s]*`,
  'u',
);
/** 頼み・条件・待ってほしい話 (「#8 を減らしてほしいですけど、」)。番号の話の文に在れば、後ろの「進めて」だけでは確定しない。 */
const NOT_SETTLED = /ください|下さい|ほしい|欲しい|(?<!守り|頑張り|がんばり|続け|やり)たい|待[っち]|やめ|たら|れば|なら|以外/u;
/** 「4番」「タスク4」も「#4」と同じに読む。「4番目」「1番いい」は違う。 */
/** 漢数字の「二番」〜「九十九番」を数にする (「一番」は「いちばん」かもしれないので読まない)。 */
const withDigits = (t: string): string => t.replace(/(?<![一-龠])(?:([二三四五六七八九])?(十)([一二三四五六七八九])?|([二三四五六七八九]))(?=番(?![一-龠]*(?:煎|手|打)|バッター))/gu, (_m, tens?: string, ten?: string, ones?: string, one?: string) => String(ten === undefined ? KANJI.indexOf(String(one)) : 10 * (tens === undefined ? 1 : KANJI.indexOf(tens)) + (ones === undefined ? 0 : KANJI.indexOf(ones))));
const KANJI = '〇一二三四五六七八九';
const hashed = (t: string): string => withDigits(t).replace(/(?<![一-龠])#?\s{0,3}番号\s{0,3}(?:は|:)?\s{0,3}(?=[0-9]{1,4}(?![0-9]))/gu, '#').replace(/(?<![0-9]|#\s*)([0-9]{1,4})\s*(?:番|ばん(?!め))(?!目|線|組|地|館|席|台|号|出口|窓口|テーブル|バッター|ホーム|レジ|ゲート|勘定|いい|よい|良|大(?!変)|最|(?:忘|消|削)[ぁ-ん除]{1,12}(?:のは|こと|もの|のが))|(?:タスク|シャープ|no\.?)\s*([0-9]{1,4})(?![0-9]|\s*[つ個件])/gu, (m: string, a?: string, b?: string, at = 0, all = '') => `#${a ?? String(b)}${/[0-9]/u.test(all.charAt(at + m.length)) ? ' ' : ''}`);
/** 話の全部が、上の言葉だけでできているか。できていれば、出てきた組 (`ASIDE_WORD` より前の「はい」「これで」は、その話への返事かもしれないので数えない)。 */
function agreeWords(text: string): ReadonlySet<RegExp> | null {
  const seen = new Set<RegExp>();
  for (let rest = text; rest !== ''; ) {
    const [word, set] = [THIS_PLAN, GO_WORD, YES_WORD, FINE_WORD, PLAIN_WORD, ASIDE_WORD].map((re): [string, RegExp] => [re.exec(rest)?.[0] ?? '', re]).reduce((best, v) => (v[0].length > best[0].length ? v : best));
    if (word === '') return null;
    if (set === ASIDE_WORD) for (const re of [THIS_PLAN, YES_WORD, FINE_WORD]) seen.delete(re);
    seen.add(set);
    rest = rest.slice(word.length);
  }
  return seen;
}
/** いまのままでよいと言う、番号の話 (「#4 と #5 はこのままで、」「#4 の期日は変えずに」)。計画の確定には関わらない。 */
const KEEP_NUMBERS = new RegExp(`#\\s*[0-9]+(?:\\s*(?:と|や|も|、|,)\\s*(?:#\\s*[0-9]+|期限|期日))*\\s*(?:の\\s*(?:期日|期限|日付?|予定))?\\s*(?:[はも]|に関しては)?\\s*(?:${KEEPS_DUE.source}|(?=これで\\s*進め))(?:です|に|で|ので|から|けど|いい|よ|ね|[、,。.!！\\s])*`, 'gu');
/** 計画どおりでよい・いつ始めるか・気がかりだけの、番号の話 (「#4 は明日から始めるね」「#4 の期日は近いけど」)。これのほかは、「まだ何もしていません」と言う。 */
const AS_PLANNED = new RegExp(`${KEEPS_DUE.source}|(?:から|に)\\s*(?:始め|や[るりっ])|来週やる|近い|不安|心配|難し|忙し|守り|頑張|がんば|楽しみ|確認|でき(?:る|ます|そう)`, 'u');
/** 計画どおりの話ではない、番号の話の番号 (「#4 は完了です。進めて」の #4)。文ごとに見る。 */
const openNumbers = (text: string): number[] => [...new Set(hashed(text).split(/(?<=[。.!！\n]|ので|けど)/u).filter((v) => !AS_PLANNED.test(v)).flatMap((v) => taskIdsIn(v)))];
/** 見せてほしいとだけ言った話 (「もう一度全体を見せて」「今日の予定は？」)。続く「はい」で確定する。「全体的に違います」「今日の予定があるのでまた明日」は違う。 */
const SHOW_ONLY =
  /^(?:ツリー|一覧|全体[像図]?|計画|プラン|目標|ゴール|予定|タスク|内容|流れ|今日|きょう|本日|やること|もう(?:一|1)[度回]|先に|まず|この|今の|いまの|全部|[のをはもが、,\s])+(?:(?:見せて|教えて|出して)(?:ください|下さい|ほしい(?:です)?|ね|(?:もらえ|くれ|いただけ)(?:る|ます|ない|ません)?か?)?|見たい(?:です)?|何(?:です)?か?|です)?[?？。.!！〜~ー\s]*$/u;
/** 話の終わりに付けた、今日することの問い。 */
const TODAY_ASK =
  /(?:(?:今日|きょう)(?:の(?:予定|タスク)|の?やること|(?:から|は)*\s*(?:何|なに)(?!も|か(?!ら)|だか)[^。?？]{0,12}(?<=か|い|ば|の|て|から)(?<!たい|ない)(?=\s*[?？。!！]*$))|(?:次は|まず(?:は)?)?\s*(?:何|なに)(?:から|を)\s*(?:始め|はじめ|や|す)(?![^。、?？]{0,4}[にて]も)[^。、?？]{0,8}(?<=か|い|ば|の)(?<!たい|ない)|次は)[はをも]?(?:教えて|見せて)?(?:ください|下さい)?[?？。!！\s]*$/u;
/**
 * 計画の確認中の話が、「この計画でよい」とだけ言っているか (`yes`)。`go` は、「進めて」と言ったか (別の事を聞いた直後の「はい」は、計画の確定では
 * ない)。`fine` は、決まらないが、よいと言う言葉だけの話 (「いいですね」「ありがとうございます」)。
 */
function agreesWith(text: string): { readonly yes: boolean; readonly go: boolean; readonly fine: boolean } {
  const no = { yes: false, go: false, fine: false };
  if (text.length > 300) return no;
  // 「はーい」「お願いしまーす」は「はい」「お願いします」。「うーん」は違う。
  let t = hashed(text).replace(/(?<=^|[、,。\s])も[ー〜~]+/gu, 'もう').replace(/(?<=[ぁ-ん])(?<!う)[ー〜~]+(?=[ぁ-ん])/gu, '').replace(/すすめ(?=て|ま|よ|ち|る)|勧め(?=て(?:ください|下さい|$))/gu, '進め').replace(/はじめ(?=ま|よ|ち)/gu, '始め');
  // 「はい、今日の予定を見せて」「進めて。何から始めればいい？」: 確定すると、今日の予定も出る。
  t = t.replace(TODAY_ASK, '');
  const numbered = t.includes('#');
  if (numbered) t = t.replace(KEEP_NUMBERS, '');
  // 「#4 は完了です。進めて」: 番号の話の文は外して読む (していないことは、確定した返事で名指しする)。
  for (let i = 0; i < 4; i += 1) {
    const words = agreeWords(t);
    // 番号の話の文を外した後の「それでお願いします」は、その番号の話への返事 (計画のことなら「この計画で」か「進めて」)。
    if (words !== null && i > 0 && !words.has(GO_WORD) && !/(?<!その)(?:計画|プラン|内容)で(?!す)/u.test(t) && openNumbers(text).length > 0) return no;
    if (words !== null) {
      const [go, plan, yes] = [words.has(GO_WORD), words.has(THIS_PLAN), words.has(YES_WORD)];
      const fine = words.size > 0 && !NOT_YES.test(t) && !GO_BUT.test(t) && (plan || words.has(FINE_WORD) || (yes && !/(?:はい|うん)[^ぁ-ん]*$/u.test(t)) || !WORRY.test(t));
      return { yes: go ? !GO_BUT.test(t) && !goTakenBack(t) && !PART_GO.test(t) : fine && ((plan && (yes || words.has(FINE_WORD))) || (yes && !numbered && !words.has(ASIDE_WORD))), go, fine };
    }
    const lead = NUMBER_LEAD.exec(t)?.[0] ?? '';
    // 「進めて。#4 は終わってる」「#4 いらない。進めて」: 1 文まるごとの番号の話も外す (頼み・問いの文は残す)。
    const rest = lead.includes('#') && !NOT_SETTLED.test(lead) ? t.slice(lead.length) : t.split(/(?<=[。!！\n])/u).filter((v) => !v.includes('#') || NOT_SETTLED.test(v) || /[?？]|[てで][。!！\s]*$/u.test(v)).join('');
    if (rest === t) break;
    t = rest;
  }
  return no;
}

// --- 会話の拡張: 目標・期限の変更 / 優先度 / 習慣 / 振り返り / できなかった --------------------
// どれも状態を純関数で書き換えるだけ (AI・網・保存は使わない)。不変条件 (MAX_NODES・
// MAX_TASK_MINUTES・MAX_ANSWER_CHARS) は呼ぶ側に頼らず、ここで守る。

// 番号は**数の並びを丸ごと**読む (2026-12-23)。直す前は先頭 3 桁で切っていて、「#1234 完了」が #123 を完了にしていた。
// 桁数では切らない —— 長すぎる番号は、どのタスクにも当たらない番号として「見当たりません」と答える
// (読めない番号として捨てると、「#1234567890 できなかった」が今日の予定の先頭のタスクを割る)。
/** # の付いた番号を、言った順にすべて。 */
const taskIdsIn = (t: string): number[] => [...t.matchAll(/#\s*([0-9]+)/g)].map((m) => Number(m[1]));

/** # の付いた番号 (最初の 1 つ)。 */
const taskIdIn = (t: string): number | null => taskIdsIn(t)[0] ?? null;

/** 保留 (`splitFor`) を外した状態 (任意の欄を残さず組み直す)。 */
const withoutPending = (state: CoachState): CoachState => ({
  v: 1,
  phase: state.phase,
  persona: state.persona,
  answers: state.answers,
  startedOn: state.startedOn,
  nodes: state.nodes,
  nextId: state.nextId,
  ...(state.dropped === undefined ? {} : { dropped: state.dropped }),
  ...(state.rest === undefined ? {} : { rest: state.rest }),
  ...(state.spare === undefined ? {} : { spare: state.spare }),
});

/** 期限として受けてよいか。断る理由 (利用者へ言う文) を返し、受けてよければ null。 */
function dueRefusal(due: string, today: string): string | null {
  if (due < today) return `${due} はすでに過ぎています。これから先の日付で教えてください。`;
  const span = isoDaysBetween(today, due);
  if (span === null || span > MAX_DUE_DAYS) return `${due} は ${MAX_DUE_DAYS} 日 (約 10 年) より先です。日付の打ち間違いかもしれないので、もう一度教えてください。`;
  return null;
}

/** 期日を自分で動かした印を外したノード。 */
function withoutOwnDue(node: GoalNode): GoalNode {
  const { ownDue: _ownDue, ...rest } = node;
  return rest;
}
/** 期日を聞いた印・動かした印・今日の予定から外したばかりの印 (`dueFor`・`dueMoved`・`restJust`) を外した状態。コーチが応えなかった発話の後もこれにする (後の「はい」で期日を動かさない)。 */
export function withoutAsked(state: CoachState): CoachState {
  if (state.dueFor === undefined && state.dueMoved === undefined && state.restJust === undefined) return state;
  const { dueFor: _dueFor, dueMoved: _dueMoved, restJust: _restJust, ...rest } = state;
  return rest;
}

/**
 * 答えを変えて木を作り直す。**完了した物・優先度・習慣・自分で足した物は引き継ぐ**
 * (作り直しで進捗を失わせない)。割ったタスクは、部品がすべて完了なら元の 1 件 (完了) へ戻し、途中なら割ったまま引き継ぐ。
 * 引き継ぐタスクの番号は変えない (番号は使い回さない —— 次の番号も作り直す前の続き)。
 * 作り直した木が上限 (`MAX_NODES`) を超えるなら null (切らずに断る)。
 */
function rebuildKeeping(state: CoachState, today: string): { state: CoachState; keptDone: number; keptExtra: number; keptDue: number; lostDue: number } | null {
  const oldTasks = state.nodes.filter((n) => n.kind === 'task');
  const blockerTitle = blockerTaskTitle(clampText(state.answers.blocker ?? '', MAX_TITLE_CHARS));
  // 計画から外した題は、作り直しても戻さない (割った部品を全部外した題も)。番号は、外す前と同じに数える。
  const gone = state.dropped ?? [];
  const hadBlocker = [...oldTasks.map((n) => n.title), ...gone].some((title) => title === blockerTitle || title.startsWith(`${blockerTitle}（`));
  const fresh = buildTree({ ...withoutPending(state), nodes: [], nextId: 1 }, today, hadBlocker);
  const used = new Set<number>();
  // 引き継ぐタスクは**元の番号のまま**にする (作り直した木の番号と重なるときだけ新しい番号を取る)。
  // 番号を詰め直すと、自分で足した #19 が別のタスクを指すようになり、続く「#19 完了」が別の物を完了にする。
  let next = Math.max(fresh.nextId, state.nextId);
  const keepId = (old: number): number => (old >= fresh.nextId ? old : next++);
  let keptParts = 0;
  // 自分で動かした期日は、新しい期限までの先の日なら残す。合わなくなった物は、新しい段階の期日にする。
  let keptDue = 0;
  let lostDue = 0;
  const dueOf = (o: GoalNode | undefined, stageDue: string | null): Pick<GoalNode, 'due' | 'ownDue'> => {
    if (o?.ownDue !== true || o.due === null) return { due: stageDue };
    const fits = taskDueFits(fresh, o.due, today);
    // 済んだ物と習慣は期日を使わないので、数えない。
    if (!o.done && !isHabit(o)) {
      if (fits) keptDue += 1;
      else lostDue += 1;
    }
    return fits ? { due: o.due, ownDue: true } : { due: stageDue };
  };
  const merged: GoalNode[] = fresh.nodes.flatMap((n): GoalNode[] => {
    if (n.kind !== 'task') return [n];
    // 外した後に同じ題で足し直した物は、足した番号のまま引き継ぐ (下の「自分で足した物」)。
    if (gone.includes(n.title) || (gone.some((title) => title.startsWith(`${n.title}（`)) && !oldTasks.some((o) => o.title.startsWith(`${n.title}（`)))) return [];
    const same = oldTasks.find((o) => !used.has(o.id) && o.title === n.title);
    if (same !== undefined) {
      used.add(same.id);
      return [
        {
          ...n,
          ...dueOf(same, n.due),
          done: same.done,
          ...(same.priority === undefined ? {} : { priority: same.priority }),
          ...(same.repeat === undefined ? {} : { repeat: same.repeat }),
          ...(same.doneOn === undefined ? {} : { doneOn: same.doneOn }),
        },
      ];
    }
    const parts = oldTasks.filter((o) => !used.has(o.id) && o.title.startsWith(`${n.title}（`));
    if (parts.length === 0) return [n];
    for (const o of parts) used.add(o.id);
    // 割ったタスクの部品が全部完了なら、元のタスクも完了として引き継ぐ。
    if (parts.every((o) => o.done)) {
      const last = parts.map((o) => o.doneOn).filter((d): d is string => d !== undefined).sort().pop();
      return [{ ...n, ...dueOf(parts[0], n.due), done: true, ...(last === undefined ? {} : { doneOn: last }) }];
    }
    // 途中まで済ませた部品は、**割ったまま**引き継ぐ (2026-12-23)。直す前は元の 1 件 (未完了) へ戻していて、
    // 済ませた部品と、部品に付けた優先度・習慣を黙って失っていた。先頭の部品が元のタスクの番号を継ぎ、残りは自分の番号のまま。
    keptParts += parts.length;
    return parts.map((o, i) => ({ ...withoutOwnDue(o), id: i === 0 ? n.id : keepId(o.id), parent: n.parent, ...dueOf(o, n.due) }));
  });
  const extras = oldTasks.filter((o) => !used.has(o.id));
  const anchor = merged.find((n) => n.kind === 'milestone');
  if (anchor === undefined || merged.length + extras.length > MAX_NODES) return null;
  for (const o of extras) merged.push({ ...withoutOwnDue(o), id: keepId(o.id), parent: anchor.id, ...dueOf(o, anchor.due) });
  // 「完了済み」は、引き継いだ後の計画に在る完了を数える (自分で足して済ませた物・済ませた部品も入る)。
  const keptDone = merged.filter((n) => n.done).length;
  return { state: { ...withoutPending(fresh), nodes: merged, nextId: next }, keptDone, keptExtra: extras.length + keptParts, keptDue, lostDue };
}

/** 確認中の計画に出すボタン。 */
const REVIEW_CHIPS: readonly string[] = ['進めて', '見直して', 'やり直し'];

function changedPlanTurn(before: CoachState, answers: CoachState['answers'], today: string, head: string, related: readonly ServiceId[]): CoachTurn {
  const state: CoachState = { ...before, answers };
  const r = rebuildKeeping(state, today);
  if (r === null) {
    return turn(before, `計画を作り直すと大きくなりすぎるので、変えていません (上限 ${MAX_NODES})。${RESTART_HINT}`, ['全体を見せて', 'やり直し'], related);
  }
  const carried = `完了済みの ${r.keptDone} 件はそのまま、自分で足した・割ったタスク ${r.keptExtra} 件も引き継ぎました。${r.keptDue > 0 ? `自分で動かした期日 ${r.keptDue} 件も残しました。` : ''}${r.lostDue > 0 ? `自分で動かした期日 ${r.lostDue} 件は、新しい計画に合わないので段階の期日に戻しました。` : ''}`;
  const tail = r.state.phase === 'review' ? `\n\n${GO_ASK}答えてください。` : '';
  return turn(
    r.state,
    `${head}\n${carried}\n\n${renderTree(r.state)}\n\n--- 自分で疑ってみた点 ---\n${renderCritique(critique(r.state, today))}${tail}`,
    r.state.phase === 'review' ? REVIEW_CHIPS : ['今日の予定', '全体を見せて', '見直して'],
    related,
  );
}

/** 延ばす言い方のボタン。延ばしても過ぎている・遠すぎるなら、代わりに今日から決め直すボタン (押しても断られる物は出さない)。 */
function extendChips(state: CoachState, current: string | null, today: string): readonly string[] {
  const usable = ['1か月', '3か月'].filter((l) => {
    const due = current === null ? null : extendedDay(current, l);
    return due !== null && dueRefusal(due, today) === null;
  });
  return usable.length === 0 ? changeDueChips(state, today) : usable.map((l) => `期限を延ばす: ${l}`);
}
/** 「期限を延ばす:」の後ろに書いて通じる長さ (「10日」「6年」「3週」は、それだけでは長さと読まないので「間」を付ける)。 */
const spokenLength = (length: string): string => (/[日年週]$/u.test(length) ? `${length}間` : length);

/** いまの期限 `current` から `length` だけ延ばす。`sure` でなければ、変えずに言い方を案内する。 */
function extendTurn(state: CoachState, current: string | null, length: string, today: string, related: readonly ServiceId[], sure = true): CoachTurn {
  const chips = [...extendChips(state, current, today), '全体を見せて'];
  if (current === null) return turn(state, `いまの期限を日付として読めないので、${length}延ばした日を出せません。${changeDueExample(state, today)}のように、新しい期限を話してください。`, chips, related);
  const due = extendedDay(current, length);
  if (due === null) return turn(state, `「${length}」を延ばす長さとして読めませんでした。「${String(chips[0])}」のように教えてください。`, chips, related);
  const refusal = dueRefusal(due, today);
  if (refusal !== null) return turn(state, `いまの期限 ${current} から ${length}延ばすと ${due} です。${refusal}`, chips, related);
  if (!sure) {
    const say = `期限を延ばす: ${spokenLength(length)}`;
    return turn(askedState(state, { yes: say }), `期限を ${length}延ばすなら、「${say}」と話してください (${current} から ${due} になります)。期限はまだ変えていません。`, [say, '全体を見せて'], related);
  }
  return changedPlanTurn(state, { ...state.answers, due }, today, `📆 期限を ${current} から ${length}延ばして ${due} にし、逆算し直しました。`, related);
}

/** 「1か月ずらす」「あと1か月に変える」は、いまの期限からとも今日からとも読めるので、選んでもらう。 */
function whichStartTurn(state: CoachState, current: string | null, length: string, today: string, related: readonly ServiceId[]): CoachTurn {
  const due = current === null ? null : extendedDay(current, length);
  const chips = [`期限を延ばす: ${spokenLength(length)}`, `期限を変える: ${length}後`];
  if (due === null || dueRefusal(due, today) !== null) {
    // 延ばせないわけを言い、今日から数えれば決められるなら、その言い方だけを出す。
    const why = extendTurn(state, current, length, today, related);
    const fromToday = parseDue(`${length}後`, today);
    if (fromToday === null || dueRefusal(fromToday, today) !== null) return why;
    return turn(askedState(state, { yes: String(chips[1]) }), `${why.text}\n今日から数えるなら「${chips[1]}」と話してください (${fromToday} になります)。`, [String(chips[1]), '全体を見せて'], related);
  }
  return turn(
    askedState(state, { picks: chips }),
    `「${length}」は、いまの期限から延ばす長さとも、今日からの長さとも読めるので、期限は変えていません。どちらかを選んでください。\n・いまの期限 (${String(current)}) から延ばして ${due} にする: 「${chips[0]}」\n・今日から数える: 「${chips[1]}」`,
    [...chips, '全体を見せて'],
    related,
  );
}

/** 番号の無い「期日を1週間延ばして」。コーチの言い方では、期日はタスクの日・期限は目標の日なので、どちらかを聞く (通る言い方が無ければ null)。 */
function whoseDueTurn(state: CoachState, ask: TaskDueAsk, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const says = [...openTasks(state.nodes).slice(0, 1).flatMap((n) => taskDueSays([n.id], ask)), ...taskDueSays([], ask)].filter((say) => works(state, say, today));
  return says.length === 0 ? null : turn(askedState(state, says.length === 1 ? { yes: String(says[0]) } : { picks: says }), `どの日を変えるのか決まらないので、まだ何も変えていません。タスクの期日なら番号を付けて、目標の期限なら「期限」と付けて、${says.map((v) => `「${v}」`).join('')}のように話してください。`, [...says, '全体を見せて'], related);
}
/** 期限を延ばす頼みの文 (コロンの無い言い方) への返事。延ばす頼みでなければ null。 */
function extendSentenceTurn(state: CoachState, t: string, current: string | null, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const by = EXTEND_BY.exec(t);
  if (by?.[1]?.startsWith('期日') === true) return whoseDueTurn(state, { kind: 'by', length: String(by[2]) }, today, related) ?? extendTurn(state, current, String(by[2]), today, related, false);
  if (by !== null && (by[1] !== undefined || state.phase === 'active')) return extendTurn(state, current, String(by[2]), today, related, by[1] !== undefined);
  const whole = PLAN_LATER.exec(t)?.[1];
  if (whole !== undefined) return extendTurn(state, current, whole, today, related, false);
  const shift = SHIFT_BY.exec(t);
  if (shift !== null) return whichStartTurn(state, current, String(shift[1]), today, related);
  if (!EXTEND_ASK.test(t)) return null;
  const asked = EXTEND_BY_ASK.exec(t)?.[1];
  if (asked !== undefined) return extendTurn(state, current, asked, today, related, false);
  const chips = extendChips(state, current, today);
  const later = current === null ? null : extendedDay(current, '3か月');
  const byDay = later === null || dueRefusal(later, today) !== null ? '' : `\n延ばした先の日が決まっていれば、「期限を延ばす: ${later}」のような日付でも読めます。`;
  return turn(askedState(state), `どれだけ延ばしますか？ いまの期限は ${current ?? '未定'} です。「${chips[0] ?? '期限を変える: 1年後'}」のように教えてください。${byDay}`, [...chips, '全体を見せて'], related);
}

/** 「目標を変える: ○○」「期限を変える: ○○」「期限を延ばす: ○○」(review / active)。コロンが無ければ使い方を案内する。 */
function changeTurn(state: CoachState, text: string, today: string, related: readonly ServiceId[]): CoachTurn | null {
  // 確認中は「今日の予定」がまだ働かないので、確認のボタンを出す。
  const unchanged = state.phase === 'review' ? REVIEW_CHIPS : ['今日の予定', '全体を見せて'];
  if (/(?:変え|かえ)(?:ない|ません|た(?!い))[^:：\n]{0,6}[:：]|[「『][^「」:：]{0,40}[変延][^「」:：]{0,20}[:：][^」』]*[」』]\s*(?:って|と)\s*(?:打|言|話|入力|送|書)/u.test(text)) return null;
  const goalV = CHANGE_GOAL_VALUE.exec(text);
  if (goalV !== null && goalV[1] !== undefined) {
    const value = clampText(goalV[1], MAX_ANSWER_CHARS);
    if (value === (state.answers.goal ?? '')) return turn(state, 'いまの目標と同じです。変えていません。', unchanged, related);
    // 期限を過ぎていれば、期限からではなく今日から仮に組んでいる (そう言わないと、下の「逆算は無効」と食い違う)。
    const due = parseDue(state.answers.due ?? '', state.startedOn);
    const how = due !== null && due < today ? `ました。期限は過ぎているので、日付は今日から ${MIN_HORIZON_DAYS} 日で仮に置いています。` : 'て、期限から逆算し直しました。';
    return changedPlanTurn(state, { ...state.answers, goal: value }, today, `🎯 目標を「${value}」に変え${how}`, related);
  }
  const current = parseDue(state.answers.due ?? '', state.startedOn);
  const spoken = plainAsk(text).replace(GOAL_LEAD, '');
  const said = EXTEND_TO.exec(spoken)?.[1];
  const to = said !== undefined && !OTHER_START.test(said) && parseDue(said, today) !== null ? said : undefined;
  if (to !== undefined && spoken.startsWith('期日')) {
    const asked = whoseDueTurn(state, { kind: 'to', day: parseDue(to, today), later: true, sure: true }, today, related);
    if (asked !== null) return asked;
  }
  const dueV = CHANGE_DUE_VALUE.exec(to === undefined ? text : `期限を延ばす: ${to}`);
  if (dueV !== null && dueV[1] !== undefined) {
    const verb = dueV[0].slice(0, -dueV[1].length);
    const value = oneSpace(fold(dueV[1]));
    const length = LENGTH.exec(value)?.[1];
    const extending = /延|伸|のば|遅ら|後ろ|先送/u.test(verb);
    if (OTHER_OWNER.test(fold(text.slice(0, dueV.index)))) {
      const task = taskDueSample(state, today);
      return turn(
        state,
        `${task === null ? '変えられるのは目標の期限だけです。' : `変えられるのは、目標の期限と、番号から話すタスクの期日 (「${task}」) です。`}期限は変えていません。目標の期限のことなら「${clampText(dueV[0], 60)}」とだけ話してください。`,
        unchanged,
        related,
      );
    }
    if (extending && /(?:ない|ないで|ません|な)\s*[:：]\s*$/u.test(verb)) return turn(state, '期限は変えていません。', unchanged, related);
    if (length !== undefined) {
      const fromToday = to !== undefined || FROM_TODAY.test(value); // 「1年に延ばして」も、今日から 1 年とも読める
      if (extending && !fromToday) return extendTurn(state, current, length, today, related, EXTEND_COLON.test(fold(verb)));
      if (extending || /ずら|更新/u.test(verb) || value.includes('あと')) return whichStartTurn(state, current, length, today, related);
    }
    const due = parseDue(dueV[1], today);
    if (due === null) {
      return turn(state, `期限を日付として読めませんでした。「3月31日」・「3か月後」・「半年後」・「年末」のどれかを、${changeDueExample(state, today)}のように話してください。\n(日付は推測しません。「2〜3か月後」のような幅や「4月1日から1年間」のような期間なら、終わりの日で教えてください)`, changeDueChips(state, today), related);
    }
    const refusal = dueRefusal(due, today);
    if (refusal !== null) return turn(state, `${refusal}\n${changeDueExample(state, today)}のように話してください。`, changeDueChips(state, today), related);
    if (due === state.answers.due) return turn(state, 'いまの期限と同じです。変えていません。', unchanged, related);
    if (extending && current !== null && due < current) {
      return turn(state, `「延ばす」と言われましたが、${due} はいまの期限 ${current} より早い日なので、変えていません。早めるなら「期限を変える: ${due}」と話してください。`, [`期限を変える: ${due}`, ...extendChips(state, current, today)], related);
    }
    return changedPlanTurn(state, { ...state.answers, due }, today, `📆 期限を ${due} に変えて、逆算し直しました。`, related);
  }
  const t = fold(text);
  const extended = extendSentenceTurn(state, spoken, current, today, related);
  if (extended !== null) return extended;
  // 「期限を7月24日にして」: 計画全体の日付が変わるので、変える前に確かめる。
  const ask = /^(?:(?:目標|計画)の(?:期限|期日|締|〆)|期限|締|〆)/u.test(spoken) ? readAsk(spoken.replace(/^(?:目標|計画)の/u, ''), today) : null;
  if (ask?.kind === 'to' && ask.day !== null && ask.day !== current && dueRefusal(ask.day, today) === null) {
    const say = `期限を変える: ${ask.day}`;
    return turn(askedState(state, { yes: say }), `目標の期限は、まだ変えていません (いまは ${current ?? '決まっていません'})。${ask.day} にするなら「${say}」と話してください (計画全体の日付が変わります)。`, [say, ...unchanged], related);
  }
  if (CHANGE_GOAL_HEAD.test(t) || CHANGE_DUE_HEAD.test(t)) {
    return turn(state.phase === 'review' ? askedState(state) : state, `変える内容をコロンの後ろに書いてください。\n例: 「目標を変える: 月の売上を 120 万円にする」${changeDueExample(state, today)}(「3月31日」のような日付も読めます)`, [changeDueChip(state, today), '全体を見せて'], related);
  }
  return null;
}

/**
 * タスクの期日を `due` にできるか (過ぎた日・遠すぎる日・目標の期限より先はできない)。`node` を渡せば、そのいまの期日と段階の期日までは
 * できる (期限まで 7 日未満の計画は 7 日に延ばして置くので、目標の期限より先の期日が在る)。
 */
function taskDueFits(state: CoachState, due: string, today: string, node?: GoalNode): boolean {
  const goalDue = periodEnd(state);
  const stage = state.nodes.find((n) => n.id === node?.parent);
  return dueRefusal(due, today) === null && (goalDue === null || [goalDue, node?.due ?? '', stage?.due ?? ''].some((last) => due <= last));
}
interface TaskDueWay {
  readonly say: string;
  readonly due: string;
  readonly fromToday: boolean;
}
/** タスクの期日を `length` だけ動かす言い方のうち、いま打って通る物 (いまの期日から・今日から)。 */
function taskDueWays(state: CoachState, node: GoalNode, length: string, today: string): readonly TaskDueWay[] {
  const ways = [
    { say: `#${node.id} の期日を延ばす: ${spokenLength(length)}`, due: node.due === null ? null : extendedDay(node.due, length), fromToday: false },
    { say: `#${node.id} の期日を変える: ${length}後`, due: parseDue(`${length}後`, today), fromToday: true },
  ];
  return ways.flatMap((w) => (w.due === null || w.due === node.due || !taskDueFits(state, w.due, today, node) ? [] : [{ ...w, due: w.due }]));
}
const DUE_LENGTHS: readonly string[] = ['1週間', '3日', '1日'];
/** いまの期日より**後**の日へ動かす言い方 (期日を過ぎた物と期日の無い物は今日から、ほかはいまの期日から数える)。 */
function laterWays(state: CoachState, node: GoalNode, today: string, lengths: readonly string[] = DUE_LENGTHS): readonly TaskDueWay[] {
  const restart = node.due === null || node.due < today;
  return lengths.flatMap((l) => taskDueWays(state, node, l, today)).filter((w) => w.fromToday === restart);
}
/** 期日を後の日へ決め直す言い方 (通る物が無ければ null)。 */
const taskDueAgain = (state: CoachState, node: GoalNode, today: string): string | null => laterWays(state, node, today)[0]?.say ?? null;
const taskDueHint = (say: string | null): string => (say === null ? '' : `日を決め直すなら「${say}」と話してください。`);
/** 使い方で挙げる、期日を動かす言い方の例 (通るタスクが無ければ null)。 */
function taskDueSample(state: CoachState, today: string): string | null {
  for (const n of openTasks(state.nodes)) {
    const say = taskDueAgain(state, n, today);
    if (say !== null) return say;
  }
  return null;
}

/** 期日の頼みの読み。`by` はいまの期日から延ばす・`to` は日を決める (`after` は「1週間後」の長さ)・`maybe` は延ばしてよいかの問い・`which` は数え始めが決まらない・`nth` は「20日」とだけ言われた (`orLength` なら長さとも読める)・`ask` はいつにするかを言わない (`change` は「変えたい」・無ければ「延ばしたい」)。 */
type TaskDueAsk =
  | { readonly kind: 'by' | 'maybe' | 'which'; readonly length: string }
  | { readonly kind: 'to'; readonly day: string | null; readonly later: boolean; readonly sure: boolean; readonly after?: string }
  | { readonly kind: 'nth'; readonly nth: number; readonly orLength: boolean; readonly later: boolean }
  | { readonly kind: 'ask'; readonly change?: true };
interface TaskAsk {
  readonly id: number;
  readonly ask: TaskDueAsk;
}
/** 確かめずに受け取れる読みか (日付にほかの言葉が混ざる物は違う)。 */
const isFirm = (ask: TaskDueAsk | null): ask is TaskDueAsk => ask !== null && (ask.kind !== 'to' || ask.sure);
/** 期日を動かせるほど決まっているか。 */
const isDecided = (ask: TaskDueAsk): boolean => ask.kind === 'by' || (ask.kind === 'to' && ask.sure && ask.day !== null);
/** 後の日へ動かす頼みか (「早い日でもよい」と言っていない)。 */
const isLater = (ask: TaskDueAsk): boolean => (ask.kind === 'to' || ask.kind === 'nth' ? ask.later : ask.kind !== 'ask' || ask.change !== true);
/** 動かさずに確かめる読みにする。 */
const unsure = (ask: TaskDueAsk): TaskDueAsk => (ask.kind === 'by' ? { kind: 'maybe', length: ask.length } : ask.kind === 'to' ? { ...ask, sure: false } : ask);
const UNREAD_DAY = { kind: 'to', day: null, later: false, sure: true } as const;

/** 値が、読んだ日 1 つだけを言っているか (「2週間後の月曜」「1月10日の翌日」「3月末か4月10日」は、ほかの日も言っている)。曜日は、合っていれば言ってよい。 */
function saysOnlyDay(v: string, day: string, today: string): boolean {
  const t = oneSpace(fold(v));
  if (readDue(t, today) === null) return true; // 「来月末」「明日」は、全体がその形のときだけ読めている
  const week = WEEKDAY_LABELS[isoWeekday(day) ?? 0];
  const marks = [FULL_DATE, YEAR_MONTH_DAY, YEAR_END, BARE_MONTH_DAY, /年末|半年後?/gu, new RegExp(`${week}曜日?|\\(${week}\\)`, 'gu')];
  return DAY_EXTRA.test(marks.reduce((rest, re) => rest.replace(re, ' '), readAfter(t, today)?.rest ?? t));
}
/** 日を言う値の読み。読めた日にほかの言葉が混ざるなら、その日の近くを言う形のときだけ (確かめる)。日の話でなければ null。 */
function readTaskDay(value: string, later: boolean, today: string): TaskDueAsk | null {
  if (value.length > 60 || value.includes('を')) return null; // 日付ではない長い文と、ほかの物の話 (「今日の議事録を箇条書き」)
  const v = value.replace(/(?<=[0-9]\s*月)\s*の\s*(?=[0-9]{1,2}\s*日)/u, '').replace(/^[「『\s]+|(?:まで|に|です|(?<=日)の終わり|(?<=[日末]|あした|あす|あさって)の?(?:(?:完了|終了|提出)予定|締め?切り?|〆切り?|期限|期日)|[」』\s])+$/gu, '');
  // 「2月8日から明日」「4月10日ではなく明日」は、後ろの日の話。取り違えないように確かめる。
  const move = v.length > 40 ? null : /^(.+?)(?:から|では?なく(?:て)?|じゃなく(?:て)?)\s*(.*[^後])$/u.exec(v);
  if (move !== null && readTaskDay(String(move[1]), later, today)?.kind === 'to') {
    const to = readTaskDay(String(move[2]), later, today);
    if (to !== null) return unsure(to);
  }
  const nth = NTH_DAY.exec(v);
  if (nth !== null) return { kind: 'nth', nth: Number(nth[1]), orLength: later && v === value.trim(), later };
  const near = /^(?:(今日|本日)|(明日|あした|あす)|(明後日|あさって)|(しあさって|明々後日|明明後日))中?(?!から)([^0-9後]*|の\s*(?:朝|昼|夕方|夜|午前|午後)?\s*[0-9]{1,2}\s*(?:時|:).*)$/u.exec(v);
  const inMonth = /^(今月|来月|再来月)\s*の?\s*([0-9]{1,2})\s*日$/u.exec(v);
  const month = Number(today.slice(5, 7)) + (inMonth?.[1] === '来月' ? 1 : inMonth?.[1] === '再来月' ? 2 : 0);
  const day =
    near !== null
      ? addIsoDays(today, [1, 2, 3, 4].findIndex((i) => near[i] !== undefined))
      : inMonth !== null
        ? isoOf(Number(today.slice(0, 4)) + (month > 12 ? 1 : 0), String(month > 12 ? month - 12 : month), String(inMonth[2]))
        : parseDue(v, today);
  // 「明日の朝」「明日の会議の前」は、明日でよいかを確かめる。
  if (near !== null && near[5] !== '') return OTHER_DAY.test(v) ? { ...UNREAD_DAY, later } : NEAR_DAY.test(String(near[5])) ? { kind: 'to', day, later, sure: false } : null;
  if (day === null) return DATE_ONLY.test(v) ? { ...UNREAD_DAY, later } : null;
  const after = LENGTH_AFTER.exec(v)?.[1];
  if (saysOnlyDay(v, day, today)) return { kind: 'to', day, later, sure: true, ...(after === undefined ? {} : { after }) };
  if (OTHER_DAY.test(v) || FROM_OTHER.test(v)) return { ...UNREAD_DAY, later };
  // 日付の後ろに、その日の近くを言う言葉が続くか、日付で言い終わるときだけ。「12/20に終わっていたので完了」の日付は、新しい期日ではない。
  const at = [...v.matchAll(/[0-9]{1,2}\s*[月/.-]\s*[0-9]{1,2}|年末|半年後?|月末|末|後/gu)].pop();
  return at !== undefined && NEAR_DAY.test(v.slice(at.index + at[0].length)) ? { kind: 'to', day, later, sure: false } : null;
}

/** 番号と題を除いた後ろの全体を、期日を動かす頼みとして読む。`bare` なら動詞の無い形 (「明日に」) も。期日の話でなければ null。 */
function readTaskDue(rest: string, today: string, bare: boolean): TaskDueAsk | null {
  const after = FROM_DUE.exec(rest)?.[1];
  if (after !== undefined) return { kind: 'by', length: after };
  const word = TASK_DUE_WORD.exec(rest)?.[0];
  // 「いまの期日から1週間延ばして」の「から」は、期日の語と一緒に読む。
  const t = `期限を${rest.slice(word?.length ?? 0).replace(word === undefined ? /^(?!)/u : /^から\s*(?=[^後]*$)/u, '').replace(SOFT_WORDS, '')}`;
  if (TASK_WHEN.test(t)) return { kind: 'ask', ...(/延ば|伸ば/u.test(t) ? {} : { change: true }) };
  // 「今日から1週間延ばして」は、いまの期日からとも読める。
  const since = t.replace(/^期限を(?:今日|本日|今|明日|あした|あす)から\s*/u, '期限を');
  const by = EXTEND_BY.exec(since)?.[2];
  if (by !== undefined) return { kind: since === t ? 'by' : 'which', length: by };
  const shift = SHIFT_BY.exec(since)?.[1];
  if (shift !== undefined) return { kind: 'which', length: shift };
  const need = NEED_LONG.exec(t)?.[1];
  if (need !== undefined) return { kind: 'maybe', length: need };
  const colon = TASK_COLON.exec(t);
  if (colon !== null) {
    const verb = colon[1] ?? '';
    const value = String(colon[2]);
    const later = /延|伸|のば|遅ら|後ろ|先送/u.test(verb);
    const either = later || /^(?:ずら|回|移|持|繰)/u.test(verb);
    // 「延ばす: 2週」は長さ。「延ばす: 10日」は、10 日間とも 10 日の日とも読める。
    const length = LENGTH.exec(value)?.[1] ?? LENGTH_AFTER.exec(value)?.[1] ?? (NTH_DAY.test(value) ? undefined : BARE_LENGTH.exec(value)?.[1]);
    if (length !== undefined && later && !FROM_TODAY.test(value) && !LENGTH_AFTER.test(value)) return { kind: 'by', length };
    if (length !== undefined && (either || value.includes('あと'))) return { kind: 'which', length };
    const day = readTaskDay(value, later, today) ?? (later || word !== undefined ? { ...UNREAD_DAY, later } : null);
    // 「#4 の件: 4月10日」は、期日にするとは言っていない。
    return day !== null && verb === '' && word === undefined ? unsure(day) : day;
  }
  const to = TASK_TO.exec(t);
  const is = to === null && bare ? TASK_IS.exec(t) : null;
  // 「2月15日完了に変えて」「2月15日までに完了でお願いします」は、その日に終える頼み (「今日完了にして」は、済んだ報告)。
  const value = to === null && is?.[2] === undefined ? is?.[1] : String(to?.[1] ?? is?.[1]).replace(/(?<=(?<!今|本)日|あした|あす|[年月]末|来週|来月)\s*(?:まで)?に?\s*(?:完了|終了|提出)$/u, '');
  // 「#4 は明日」「#4 4月10日」は、期日にするとは言っていない (日なら確かめる)。
  const bald = to === null && word === undefined && is?.[2] === undefined;
  if (value !== undefined) {
    const later = to?.[2] !== undefined;
    const more = MORE_LENGTH.exec(value);
    if (more !== null && !bald && !/です/u.test(t)) return { kind: more[1] === 'あと' ? 'which' : 'by', length: String(more[2]) };
    const either = later || to?.[3] !== undefined ? LENGTH_AFTER.exec(value)?.[1] : undefined;
    if (either !== undefined) return { kind: 'which', length: either };
    // 「#4 1週間」「#4 は3日」: 延ばす長さか、今日から数えるのかを聞く。
    if (bald && BARE_LENGTH.test(value) && !NTH_DAY.test(value)) return { kind: 'which', length: value };
    const lone = is !== null && word !== undefined;
    if ((lone || bald) && is?.[2] === undefined && NTH_DAY.test(value)) return { kind: 'nth', nth: Number(NTH_DAY.exec(value)?.[1]), orLength: true, later: false };
    const length = LENGTH.exec(value)?.[1] ?? (lone && !NTH_DAY.test(value) ? BARE_LENGTH.exec(value)?.[1] : undefined);
    if (length !== undefined && !value.includes('以内')) return word !== undefined || later ? { kind: 'which', length } : null;
    const day = readTaskDay(value, later, today);
    if (day !== null && (to !== null || isFirm(day))) return to?.[4] === undefined && is?.[3] === undefined && !bald ? day : unsure(day);
    if (to !== null && AFTER_THAT.test(value)) return { ...UNREAD_DAY, later };
  }
  if (EXTEND_ASK.test(t)) {
    const maybe = EXTEND_BY_ASK.exec(t)?.[1];
    return maybe === undefined ? { kind: 'ask' } : { kind: 'maybe', length: maybe };
  }
  if (word !== undefined && TASK_ASK.test(t)) return { kind: 'ask', change: true };
  const plan = TASK_PLAN.exec(t)?.[1];
  // 「明日からやります」は、始める日。「後でやります」は、日を決めていない。
  const day = plan === undefined || /から$|^(?:後|あと)(?:で|ほど|日)?$/u.test(plan) ? null : readTaskDay(plan, false, today);
  return day === null ? null : unsure(day);
}

/** 言い直した後ろ (「昨日はできなかったけど、今日終わった」の「今日終わった」)。言い方の違いもそろえる。長すぎる話は、頼みとも報告とも決めない。 */
const mainOf = (v: string): string =>
  evened(v.length > 300 ? '' : v.trim())
    .replace(LINE_END, '')
    .replace(/(?<=て)(?:(?:もらえ|くれ|いただけ)(?:る|ます|ません|ない|へん)(?:でしょう)?|もらっても?いい(?:です)?)か?[?]?$/u, '')
    .replace(/^.*(?:(?:けれども?|けど|のに|(?:じゃ|では)なくて|(?:です|ます|[しだっ]た(?<!あした))が)[、,\s]*|[だいる]が[、,\s]+|[。!]\s*)(?=.)/u, '');
/** わけの後ろの、言い終わりの句 (「手伝ってもらって終わりました」の「終わりました」)。 */
const lastOf = (v: string): string =>
  v.replace(/^.*(?:(?:ので(?!き)|から|ながら|つつ)[、,\s]*|(?<!なく|あさっ|すべ|はじめ)(?<=[ぁ-ん一-龠])て(?!い|る|ま|お|あ[るり]|く[だれ]|下さ|もら|いただ|ほし|欲し|ちょ|ね|よ|や|た|な|ん|き|記録)[、,\s]*|(?:[たるういすくねよわでにの]|です|ます|延期|延長|変更)[、,\s]+|(?:よう(?:に)?|ために|範囲で|ないで)[、,\s]*(?=を?\s*(?:毎|週1|習慣|優先)))(?=.)/u, '');
/** 報告の頭の、このタスクを指す言葉 (「は」「の作業は」「これは」「全部」)。 */
const OWN_WORDS = /^[、,。:\s]*(?:(?:の?\s*(?:作業|タスク|件|分|やつ|方|ほう)|の\s*(?:仕事|しごと))\s*)?(?:だけ|のみ)?\s*[はがをもの]?\s*(?:(?:これ|それ|作業|タスク|全部|全て|すべて)\s*(?:の\s*(?:作業|タスク))?\s*[はがをも]?\s*)?/u;
/** 頼みの後ろに添えたわけ (「今日にして、仕事が早く終わったから」)。 */
const BY_REASON = /[にへ](?:し(?:て|たい|ます)|変え(?:て|たい|ます))[、,。\s]+.+(?:から|ので)$/u;
/** 済んだ報告なら、済んだと言う言葉の前の言葉 (「先方には連絡済み」の「先方には連絡」)。報告でなければ null (ほかの物が済んだ話も)。 */
function doneThing(v: string): string | null {
  const main = mainOf(v);
  const last = lastOf(main);
  const m = PARTLY.test(main) || /途中(?:だ|です)けど/u.test(v) || BY_REASON.test(main) || NOT_DONE.test(last) ? null : DONE_SAID.exec(last);
  return m === null ? null : last.slice(0, m.index).replace(OWN_WORDS, '').trim();
}
/** 済んだ報告か (ほかの物が済んだ話は違う)。 */
const isDoneReport = (v: string): boolean => doneThing(v) !== null;
/** 済んだと言った物が、題の物か (題「一番大きい費用を 3 つ書き出す」の「書き出し」、題「完了報告書を書く」の「報告書」)。題の一部だけ (「売上と費用」の「費用」) は違う。 */
function inTitle(thing: string, title: string): boolean {
  const whole = evened(title);
  const wo = whole.lastIndexOf('を');
  const at = wo < 0 ? whole.search(/[にで][^にで]*$/u) : wo;
  const named = at < 0 ? whole : whole.slice(0, at);
  const doing = /[一-龠ァ-ヶー]+(?:[きしちりいえけせ][一-龠]+)?/u.exec(whole.slice(at + 1))?.[0] ?? '';
  return (doing !== '' && thing.includes(doing)) || (thing.length >= 3 && named.endsWith(thing) && !/[とや・、]\s*$/u.test(named.slice(0, -thing.length)));
}
/** 済んだと言った物が、そのタスクか (「昨日の夜」「大変だったけど」は、いつ・どのようにの話)。別の物の名前か、「○○が」「○○まで」と言えば違う。 */
function isOwnThing(said: string, title: string): boolean {
  const thing = said.replace(DAY_PART, '').replace(/^[はがもの\s]+/u, '');
  const bare = thing.replace(/(?:[はがもを、\s]|で$)+$/u, '');
  if (bare === '' || inTitle(bare, title)) return true;
  if (/(?<!最後|限界|さ)まで(?:は|を)?$|だけ(?:は)?$|しか$/u.test(thing) || (!/(?:会議|合わ?せ|ミーティング|連絡|相談)で$/u.test(thing) && PART_NAME.test(bare))) return false;
  return /も.*も$/u.test(thing) || [...thing.matchAll(/([^はがも、,。\s]*[一-龠ァ-ヶa-z0-9ー々][いきしちにみりえけせてねめれげ]?)\s*[はがも]/gu)].every((m) => OWN_NAME.test(String(m[1])));
}
/** ほかの物が済んだ報告か (「先方には連絡済み」「下書きは完了」「準備完了」)。何が済んだのか決まらないので、このタスクの完了にしない。 */
const isOtherDone = (v: string): boolean => {
  const thing = doneThing(v);
  return thing !== null && (DAY_PART.test(thing) || /(?<![0-9])分|[0-9]\s*件/u.test(thing) || !isOwnThing(thing, ''));
};
/** 「今日の分完了」。続きの日を言わなければ、そのタスクの報告。 */
const DAY_PART = /^\s*[はの]?\s*(?:今日|きょう|本日|昨日|きのう|今週|今回)の?\s*分/u;
/** このタスクが済んだ報告か。 */
const isOwnDone = (v: string): boolean => isDoneReport(v) && !isOtherDone(v);
/** 先の事・もしもの話。 */
const IF_SAID = /もし|たら|れば|なら(?!べ)|場合|とき(?!どき)|かも|つもり|予定/u;
/** 済んだ・優先度・習慣の、はっきりした頼みを、番号を付ければそのまま打てる形で返す。違えば null。 */
function clearCommand(v: string): string | null {
  const main = mainOf(v);
  const last = lastOf(main).replace(/^[をはのもが、\s]*(?:やっぱり?|やはり)[、,\s]*/u, '');
  if (HABIT_OFF.test(last) && !IF_SAID.test(main)) return '習慣をやめる';
  if (UNDO_SAID.test(last)) return '取り消し';
  if (isDoneReport(v)) return '完了';
  if (FAIL_SAID.test(main)) return 'できなかった';
  const plain = (re: RegExp): boolean => {
    const m = re.exec(last);
    return m !== null && last.length <= 60 && !NOT_PLAIN.test(last.slice(0, m.index));
  };
  // 「優先度を上げすぎたので、下げて」
  const plainRank = (re: RegExp): boolean => /優先/u.test(v) && /^[上下]げ/u.test(last) && re.test(`優先度を${last}`);
  if (OTHER_CYCLE.test(main)) return null;
  if (plain(RANK_UP) || plainRank(RANK_UP)) return '優先度を上げて';
  if (plain(RANK_DOWN) || plainRank(RANK_DOWN)) return '優先度を下げて';
  return !plain(HABIT_ON) ? null : WEEKLY_CYCLE.test(/毎[日朝晩]/u.test(main) ? main : v) ? '毎週やる' : '毎日やる';
}
/** 日も番号も言わず、打ち消し・取り下げ・ほかの頼みでもない、短い言葉か。 */
const isMild = (v: string): boolean => v.length <= 60 && !/[0-9#]|明日|あした|(?<![まゃさあやなわ])あす|明後日|あさって|来週|来月|今週|月末|年末|^の(?!で|に)/u.test(v) && !NOT_PLAIN.test(v);
/** 日と番号を言わない、わけや添えた話か (「忙しいので」「体調が悪い」)。名詞だけの言葉 (「の会議」) は違う。 */
const isAside = (v: string): boolean => ASIDE_END.test(v) && isMild(v) && clearCommand(v) === null;

/** 目標の期限の話の始まり (番号の話の途中で言えば、そこからは別の話)。 */
const GOAL_DUE = new RegExp(`^${GOAL_NAME}`, 'u');
/** 番号の後ろの言葉から頼みを読む。わけを先に言っていれば、その後ろを読む (「忙しいので1週間延ばして」)。「？」で終わる頼みは確かめる。 */
function readAsk(said: string, today: string, bare = true): TaskDueAsk | null {
  const t = plainAsk(said).replace(TASK_OPENING, '').replace(/(?<=[日間週月年])\s*ずつ(?=\s*(?:延ば|伸ば|のば|ずら|遅ら|後ろ|先送|延長|延期))/u, '');
  const read = (v: string, verbless: boolean): TaskDueAsk | null => {
    const plain = readTaskDue(v, today, verbless);
    if (!/[?？]$/u.test(v) || (plain !== null && !(plain.kind === 'to' && plain.day === null))) return plain;
    const asked = readTaskDue(v.replace(/[?？\s]+$/u, ''), today, verbless);
    return asked === null ? null : unsure(asked);
  };
  const whole = read(t, bare);
  if (isFirm(whole)) return whole;
  const word = TASK_DUE_WORD.exec(t)?.[0] ?? '';
  let open: TaskDueAsk | null = null;
  for (const m of t.slice(0, 60).matchAll(REASON_END)) {
    const head = t.slice(word.length, m.index + m[0].length);
    const rest = t.slice(m.index + m[0].length).replace(REST_OF, '');
    // 「#4 が遅れているので期限を…」の期限は、目標の期限かもしれない (`eitherDue` が聞く)。
    if (REASON_GOES_ON.test(rest) || GOAL_DUE.test(rest)) continue;
    // 「…ので」「…ため」の前は、打ち消しや「やり直し」が在ってもわけ。「準備が完了したので」も、このタスクが済んだ報告ではない。
    if (m[1] === undefined ? !isAside(head) && !isOtherNews(head) : clearCommand(head) !== null && !isOtherDone(head)) continue;
    const ask = read(word + rest, bare && m[1] !== undefined);
    if (isFirm(ask) && ask.kind !== 'ask') return ask;
    open ??= ask;
  }
  if (whole !== null || open !== null) return whole ?? open;
  // 「#4 は明日やるので、#5 は…」: わけとして言った予定。
  const because = /^(.+?)な?(?:ので|から|ため(?:に)?|し|けど)[、,。\s]*$/u.exec(t)?.[1];
  const planned = because === undefined ? null : read(because, bare);
  return planned === null ? null : unsure(planned);
}
/** はっきりした頼みの後ろに、期日の頼みが続く言葉 (「優先度を下げて4月10日まで延ばして」)。 */
function askAfterCommand(run: string, today: string): { readonly other: string; readonly ask: TaskDueAsk } | null {
  for (const m of run.slice(0, 60).matchAll(REASON_END)) {
    const next = run.slice(m.index + m[0].length);
    const said = run.slice(0, m.index + m[0].length).replace(/[、,。\s]+$/u, '');
    const other = GOAL_HEAD.test(next) || isOtherDone(said) ? null : clearCommand(said);
    const ask = other === null ? null : readAsk(next, today);
    if (other !== null && isFirm(ask)) return { other, ask };
  }
  return null;
}

const isCourtesy = (v: string): boolean => COURTESY.test(v) || KEEPS_GOAL.test(v);
/** 頼みの後ろに文を分けて添えた、頼みを変えない話 (「先方には連絡済みです」)。 */
const isOtherNews = (v: string): boolean => isOtherDone(v) && isMild(v);
/** 前の番号と同じ頼みだけを言うか (「も」「もお願いします。忙しいので」)。 */
function saysToo(words: string): boolean {
  const [head, ...more] = tokensOf(words);
  return SAME_TOO.test(words) || (head !== undefined && SAME_TOO.test(head.text) && more.every(({ text }) => isCourtesy(text) || (REASON_ONLY.test(text) && isAside(text)) || isOtherNews(text)));
}
/** 期日の頼みに添えた、優先度か習慣の頼み (「優先度も上げて」)。 */
const isSide = (v: string): boolean => /優先|やる|やめる/u.test(clearCommand(v) ?? '');
/** その番号の期日はいまのままでよいとだけ言うか (「はそのままで。ほかは問題ないです」)。 */
function saysKeep(words: string): boolean {
  const [head, ...more] = tokensOf(words);
  return KEEPS_TASK.test(words) || (head !== undefined && KEEPS_TASK.test(head.text) && more.every(({ text }) => isCourtesy(text)));
}
/** 番号 1 つの言葉の読み。 */
interface SaidRead {
  readonly asks: readonly TaskDueAsk[];
  /** 期日のほかの、はっきりした頼み (番号を付ければそのまま打てる形)。 */
  readonly others: readonly string[];
  /** 期日の頼みが 1 つで、残りは頼みを変えない言葉だけか。 */
  readonly plain: boolean;
  /** 済んだ話をしたが、このタスクが済んだのかは決まらないか。 */
  readonly maybeDone: boolean;
  /** 頼みの後ろに続けた、行わない別の頼み (言われたままの言葉)。 */
  readonly undone: readonly string[];
}
const NOTHING_SAID: SaidRead = { asks: [], others: [], plain: false, maybeDone: false, undone: [] };
const MAX_TOKENS = 12;
interface Token {
  readonly text: string;
  /** 文の終わりで切れたか。 */
  readonly stop: boolean;
}
/** 読点・句点・かっこ・空白で区切った言葉 (「2、3日」の読点と「(土)」のかっこでは切らない・「？」は前の言葉に残す)。 */
const tokensOf = (t: string): readonly Token[] =>
  t.split(/(?<=[?？])|([。!！]|[．.](?![0-9]))|(?<![0-9一二三四五六七八九十])[、,]|[、,](?!\s*[0-9一二三四五六七八九十])|\((?!.\))|(?<!\(.)\)|\s+/u).reduce<Token[]>((out, v) => {
    if (v === undefined || v.trim() === '') return out;
    const last = out[out.length - 1];
    if (!/^[。.．!！]$/u.test(v)) out.push({ text: v, stop: /[?？]$/u.test(v) });
    else if (last !== undefined) out[out.length - 1] = { ...last, stop: true };
    return out;
  }, []);
/** 区切った言葉をつなぐ。文の終わりは「。」のまま残す (日付の値が、文をまたいで読まれないように)。 */
const joined = (tokens: readonly Token[]): string => tokens.map((x, i) => (i === tokens.length - 1 ? x.text : `${x.text}${x.stop ? '。' : ' '}`)).join('');
function readSaid(words: string, today: string, title = ''): SaidRead {
  const all = tokensOf(plainAsk(words));
  const tokens = all.slice(0, MAX_TOKENS);
  const asks: TaskDueAsk[] = [];
  const said: string[] = [];
  const rest: { readonly text: string; readonly after: boolean }[] = [];
  let loose: TaskDueAsk | null = null;
  let looseText = '';
  /** 期日の頼みの言葉と、文の終わりで切れたか。 */
  let request: Token = { text: '', stop: false };
  for (let i = 0; i < tokens.length; ) {
    // 「完了。残りは明日に回します」の後ろは、添えた話 (期日の頼みではない)。
    if (REST_OF.test(String(tokens[i]?.text)) && rest.some((r) => isOwnDone(r.text))) break;
    let end = 0;
    let unread: { readonly ask: TaskDueAsk; readonly run: string; readonly end: number } | null = null;
    // 「期日を変えたい。4月10日で」の 2 つ目は、1 つ目の答え。
    const answers = asks.length === 1 && asks[0]?.kind === 'ask';
    // 「期限を…」と言い直した後ろは、目標の期限のこと。
    for (let j = i > 0 && GOAL_DUE.test(String(tokens[i]?.text)) ? i : tokens.length; j > i && end === 0; j -= 1) {
      const run = joined(tokens.slice(i, j));
      // 動詞の無い形 (「明日に」「期日は4月10日です」) は、残りが添える言葉だけのとき。期日と言っていれば、残りが何でも確かめる。
      const ended = all.length <= MAX_TOKENS && tokens[j - 1]?.stop === true;
      const alone = (i === 0 || answers) && all.slice(j).every((v) => isCourtesy(v.text) || isSide(v.text) || ((ended || REASON_ONLY.test(v.text)) && isAside(v.text)) || (ended && isOtherNews(v.text)));
      const read = readAsk(answers ? `期日は${run}` : run, today, alone);
      const due = read === null && i === 0 && !alone && TASK_DUE_WORD.test(run.replace(TASK_OPENING, '')) ? readAsk(run, today) : null;
      const both = isFirm(read) || due !== null ? null : askAfterCommand(run, today);
      const ask = both?.ask ?? (due === null ? read : unsure(due));
      if (both !== null) said.push(both.other);
      // 日の読めない全体より、日の読めた一部を採る (「の期日を変える: 4月10日 優先度を下げて」)。「の期日を変える:」だけを読むより、日の読めた全体のほうを採る。
      if (ask?.kind === 'to' && ask.day === null) unread ??= { ask, run, end: j };
      else if (isFirm(ask) && !(ask.kind === 'ask' && (loose !== null || unread !== null))) {
        if (answers) asks.pop();
        asks.push(ask);
        request = { text: run, stop: tokens[j - 1]?.stop === true };
        end = j;
      } else if (ask !== null && loose === null) {
        loose = ask;
        looseText = run;
      }
    }
    if (end === 0 && unread !== null) {
      asks.push(unread.ask);
      request = { text: unread.run, stop: false };
      end = unread.end;
    }
    if (end === 0) rest.push({ text: String(tokens[i]?.text), after: asks.length > 0 });
    i = Math.max(end, i + 1);
  }
  for (const { text } of all.slice(MAX_TOKENS)) rest.push({ text, after: true });
  const open = loose as TaskDueAsk | null;
  const elsewhere = (v: string): boolean => isOtherDone(v) && (asks.length > 0 || open !== null || !DAY_PART.test(v));
  // 「先方には連絡済み」「下書きは完了」は、このタスクが済んだ報告とは決まらない。
  // 頼みの後ろの「やっぱり取り消して」は、その頼みの取り下げ (完了の取り消しではない)。
  const others = [...new Set([...said, ...rest.flatMap((r) => (elsewhere(r.text) ? [] : (clearCommand(r.text) ?? []))).filter((c, i, list) => !(asks.length > 0 && c === '取り消し' && list.length === i + 1 && rest[rest.length - 1]?.after === true))])];
  // 「完了しました。来週提出します」「大きすぎてできなかった。明日やる」の後ろは、期日の頼みではなく、これからの話。
  const told = others.includes('完了') || (others.includes('できなかった') && parseSplitCause(words) !== null);
  // 「集計が終わりました。明日提出します」: このタスクが済んだのかは決まらない。
  const asked = asks.length > 0 ? request.text : looseText;
  const besideDone = rest.some((r) => elsewhere(r.text));
  const maybeDone = !others.includes('完了') && ((DONE_PAST.test(words) && !ASKS_DAY.test(asked)) || (besideDone && (REST_OF.test(asked) || !DUE_TALK.test(asked))));
  const undone = rest.filter((r) => r.after && (OTHER_ASK.test(r.text) || (GOAL_DUE.test(r.text) && !KEEPS_GOAL.test(r.text))) && clearCommand(r.text) === null).map((r) => r.text);
  if (asks.length > 0) {
    if (told && asks.length === 1 && asks[0]?.kind === 'to' && !asks[0].sure && !ASKS_DAY.test(request.text)) return { ...NOTHING_SAID, others };
    // 「1週間延期、昨日完了しました」「3日遅らせて、なんとか終わりました」は、延ばした後に済ませた報告。
    if (rest.some((r) => r.after && isOwnDone(r.text) && (PUT_OFF_NOUN.test(request.text) || (!request.stop && /て$/u.test(request.text))))) return { ...NOTHING_SAID, others: ['完了'] };
    const named = (v: string): boolean => v.length > 1 && title.includes(v.replace(/^の\s*|[「」『』]/gu, ''));
    // 期日の頼みの前の「できなかった」は、そのわけ。
    const more = others.filter((o) => o !== 'できなかった');
    const beside = (v: string): boolean => isAside(v) || isOtherNews(v);
    // 「下書き完了。残りは明日にして」の残りは、このタスクの残りか、ほかのタスクか決まらない。
    const whole = !(besideDone && REST_OF.test(request.text));
    const plain =
      asks.length === 1 && more.length === 0 && whole && rest.every((r) => isCourtesy(r.text) || (r.after ? beside(r.text) && !CONTINUES.test(r.text) && !TAKES_BACK.test(r.text) : beside(r.text) || named(r.text) || FAIL_SAID.test(r.text)));
    return { asks, others: more, plain, maybeDone, undone };
  }
  if (open !== null && !rest.some((r) => isOwnDone(r.text)) && !(told && !ASKS_DAY.test(looseText))) return { asks: [open], others, plain: others.length === 0, maybeDone, undone: [] };
  for (const [i, { text }] of tokens.entries()) {
    const inside = i > 0 && GOAL_DUE.test(text) ? null : ASK_INSIDE.exec(text);
    const ask = inside === null ? null : readAsk(String(inside[1]), today, false);
    if (ask === null) continue;
    // 「1週間延ばして完了しました」は、済んだ報告。
    const tail = String(inside?.[2]);
    if (isOwnDone(tail) && /(?:しました|した|ました)$/u.test(text)) return { ...NOTHING_SAID, others: ['完了'] };
    const next = isOtherDone(tail) ? null : clearCommand(tail);
    return { asks: [next === null ? unsure(ask) : ask], others: [...new Set([...others, ...(next === null ? [] : [next])])], plain: false, maybeDone: false, undone: [] };
  }
  // 「#4 は2月15日でお願いします。無理なら言って」「#4 は2月15日。やっぱり2月20日」: 日のほかに話が続くので、確かめる。
  const day = String(tokens[0]?.text).replace(TASK_OPENING, '');
  const bare = tokens.length < 2 || others.some((o) => /完了|できなかった|取り消し/u.test(o)) ? null : readAsk(day, today);
  if (bare !== null && bare.kind !== 'ask' && !(bare.kind === 'to' && bare.day === null) && (isFirm(bare) || DATE_ONLY.test(day))) {
    return { asks: [tokens.slice(1).some((v) => SOME_DAY.test(v.text)) ? { kind: 'ask' } : unsure(bare)], others, plain: false, maybeDone, undone: [] };
  }
  // 「下書きは完了」だけなら、済んだとは記録せずに、ほかの番号の頼みを行う。
  const news = besideDone && others.length === 0;
  return { ...NOTHING_SAID, others, plain: news && rest.every(({ text }) => isOtherNews(text) || isAside(text) || isCourtesy(text)), maybeDone: news };
}

/** 番号 1 つと、その後ろの言葉 (次の番号の手前まで)。 */
interface Said {
  readonly id: number;
  readonly words: string;
}
const titleOf = (state: CoachState, id: number): string => oneSpace(fold(state.nodes.find((n) => n.id === id && n.kind === 'task')?.title ?? ''));
/** 頭に在る題を除いた後ろ (字の間の空白は、在っても無くてもよい)。題で始まっていなければ null。 */
function afterTitle(words: string, title: string): string | null {
  let at = 0;
  for (const c of title.replace(/\s/gu, '')) {
    while (words[at] === ' ') at += 1;
    if (!words.startsWith(c, at)) return null;
    at += c.length;
  }
  return words.slice(at);
}
/** 次の番号のすぐ前に言った日 (「#4 を延ばして。明日までに #5 をやります」の「明日までに」) を除く。頼みを言い終わった後の日は、次の番号の話。 */
function withoutNextDay(words: string): string {
  const m = /^(.*[^\s:：、,])([。.!、,\s])\s*([^。.!、,\s]{2,20})\s*$/u.exec(words);
  if (m === null) return words;
  const day = String(m[3]).replace(/は$/u, '');
  const head = String(m[1]);
  const over = /[。.!]/u.test(String(m[2])) || /(?:て|ください|下さい|です|ます|た|たい|完了|お願い|ので|から)$/u.test(head);
  return over && DATE_ONLY.test(day) && !BARE_LENGTH.test(day) ? head : words;
}
/** 発話を番号ごとに分ける。番号のすぐ後ろの題 (一部でもよい) は除く (「#4 「下書き」 を1週間延ばして」「#4 下書きを明日にして」)。 */
function saidByNumber(state: CoachState, t: string): readonly Said[] {
  return [...t.matchAll(/#\s*([0-9]+)(?:\s*番目?)?((?:(?!#\s*[0-9]).)*)/gu)].map((m, i, list) => {
    const id = Number(m[1]);
    const title = titleOf(state, id);
    const words = (i === list.length - 1 ? String(m[2]) : withoutNextDay(String(m[2]))).trim();
    const named = words.replace(/^(?:の\s*)?[「『\s]*/u, '');
    const after = title === '' ? null : afterTitle(named, title);
    if (after !== null) return { id, words: after };
    // 題に「期限」「予定」が在っても、「の期限を…」は期日の話。
    const part = TASK_DUE_WORD.test(named) ? null : /^([^、,。]{2,40}?)[」』]?\s*(?:の?を|は|も|の(?=期日|期限|締|〆|納期))/u.exec(named);
    const rest = part !== null && title.includes(String(part[1])) ? named.slice(part[0].length) : null;
    // 「費用は完了」は、題の一部だけが済んだ話かもしれない。
    return { id, words: rest !== null && !isDoneReport(rest) ? rest : words };
  });
}
/** 言葉の終わりの句読点と空白 (前にも続いている所からは始めない —— 長い並びでも待たせない)。 */
const LINE_END = /(?<![、,。．.!\s])[、,。．.!\s]+$/u;
/** 番号だけを並べた物 (「#4 と #5 を1週間延ばして」「#4〜#6 を…」) に、後ろの頼みを分け合わせる。範囲の間の番号は、未完了のタスクだけを入れる。 */
function shareWords(state: CoachState, said: readonly Said[]): readonly Said[] {
  const out: Said[] = [];
  let words = '';
  for (const [i, v] of [...said.entries()].reverse()) {
    const next = out[out.length - 1];
    // 「#4 を1週間延ばして、#5 も」「…、#5 も、#6 は完了」の「も」は、前の番号と同じ頼み。
    const too = saysToo(v.words) && i > 0 && !TASK_LIST.test(String(said[i - 1]?.words)) && (next === undefined || /^\s*は/u.test(next.words));
    if (too) words = 'も';
    else if (v.words.length > 40 || !TASK_LIST.test(v.words)) words = v.words.replace(LINE_END, '').replace(/(?:そして|それから|それと|あと|次に|でも|ただし?)$/u, '').replace(LINE_END, '');
    else if (/[〜~-]|から/u.test(v.words) && next !== undefined) {
      const between = (/取り?消|戻/u.test(words) ? state.nodes.filter((n) => n.kind === 'task') : openTasks(state.nodes)).map((n) => n.id).filter((id) => v.id < id && id < next.id).sort((x, y) => y - x);
      out.push(...between.map((id) => ({ id, words })));
    }
    out.push({ id: v.id, words });
  }
  return out.reverse();
}

/**
 * 期日の話の扱い。`now` はこの返事を返す。`guard` は、ほかの読み (完了・やり直し…) が応えるときだけ、その代わりに返す (期日の頼みが入った文で、
 * 言っていない完了ややり直しをしない)。
 */
interface DueTalk {
  readonly turn: CoachTurn;
  readonly mode: 'now' | 'guard';
}
interface Read extends Said, SaidRead {
  /** いまの期日のままでよいと言ったか (「はそのままで」)。 */
  readonly keeps?: true;
  /** 後ろの番号のわけと、動詞を分け合う予定か。 */
  readonly planned?: true;
}
/** 1 つの発話で読む番号の数。 */
const MAX_SAID = 20;
/** 続けて動かした期日を覚える数。 */
const MAX_MOVED = 10;
/** 1 つの発話で続けて行う、期日のほかの頼みの数。 */
const MAX_DOES = 5;
/** 足す頼みではない「追加」(「追加の仕事が入ったので」「追加で、」)。 */
const MORE_WORK = /^[「『\s]*(?:(?:追加で|加えて)|追加(?!\s*[:：]).*(?:ので|から|ため(?:に)?|た|です|ます))[、,。\s]*$/u;
/** 覚え書きや、ほかへ伝える頼み (「メモ: #4 を…」)。コーチへの頼みではない。 */
const OTHER_USE = /メモ|覚え|書いて|送って|送信|伝えて|返信|翻訳/u;
/** 番号を言わない「仕事が終わった」「今日はできなかった」。どのタスクの報告とも決まらないので、わけとして読む。 */
const isUnnamed = (lead: string): boolean => containsAny(lead, [...DONE_MARKERS, ...FAIL_MARKERS]) && !/[0-9]\s*番/u.test(lead);
/** わけの中の、言い切らない言い方 (「間に合わないかもしれないので」「無理だと思うので」)。 */
const HEDGED = /(?:かもしれ(?:ない|ません)|と(?:思う|思います|思った))(?:ん?です)?(?=(?:ので|から|んで)[、,\s]*$)/u;
/** 番号の前の言葉が、頼みを変えないか (わけなら、日付が在ってもよい)。 */
const isPlainLead = (words: string): boolean => {
  const lead = words.replace(HEDGED, '');
  return (
    TASK_LEAD.test(lead) ||
    KEEPS_GOAL.test(lead) ||
    (/(?:ので|から|ため(?:に)?|くて|[、,。．.!！])\s*$/u.test(lead) && isAside(lead)) ||
    (lead.length <= 60 && DATED_REASON.test(lead) && !NOT_PLAIN.test(lead) && (isUnnamed(lead) || clearCommand(lead) === null) && !OTHER_USE.test(lead))
  );
};
const dueOfTask = (state: CoachState | null, id: number): string | null | undefined => state?.nodes.find((n) => n.id === id && n.kind === 'task')?.due;
/** 「`say`」とだけ打つと、番号 `ids` の期日がどれも変わるか (`later` なら、どれも後の日へ)。 */
function movesAll(state: CoachState, say: string, ids: readonly number[], today: string, later = false): boolean {
  const next = stepTurn(state, say, today)?.state ?? null;
  return next !== null && ids.every((id) => dueOfTask(next, id) !== dueOfTask(state, id) && (!later || String(dueOfTask(next, id)) > (dueOfTask(state, id) ?? '')));
}
/** 番号 `ids` をまとめて動かす言い方のうち、1 つずつならどれも通る物 (`later` なら、どれも後の日になる物)。 */
const groupSays = (state: CoachState, ids: readonly number[], ask: TaskDueAsk, today: string, later = false): readonly string[] =>
  taskDueSays(ids, ask).filter((_say, i) => ids.every((id) => movesAll(state, String(taskDueSays([id], ask)[i]), [id], today, later)));
/** 「`say`」とだけ打つと、計画か目標の期限が変わるか。 */
function works(state: CoachState, say: string, today: string): boolean {
  const next = stepTurn(state, say, today)?.state ?? null;
  return next !== null && (next.answers.due !== state.answers.due || changesPlan(state, next));
}

/** 番号 1 つの読み。動かしたばかりの期日を戻す頼みと、日を聞いたばかりの番号への答え (「#4 は2月15日」「#4 は1週間」) も読む。 */
function readNumbered(state: CoachState, v: Said, today: string, drops: boolean): Read {
  const back = backOf(state, v, drops);
  if (back !== null) return { ...v, ...NOTHING_SAID, asks: [back.ask], plain: true };
  const read = readSaid(v.words, today, titleOf(state, v.id));
  const asked = state.dueFor;
  if (asked === undefined || asked.cause === true || !asked.ids.includes(v.id) || read.others.length > 0 || read.asks.some(isDecided)) return { ...v, ...read };
  const told = readSaid(`期日は${plainAsk(v.words).replace(TASK_OPENING, '')}`, today);
  return { ...v, ...(told.plain ? told : read) };
}

/** 「#4 を1週間延ばして」「#4 の期日を変える: 9月30日」のような、番号から言う期日の話。期日の話でなければ null。 */
function taskDueTalk(state: CoachState, text: string, today: string, related: readonly ServiceId[]): DueTalk | null {
  const t = oneSpace(fold(text))
    .trim()
    .replace(LAST_COURTESY, '')
    .replace(LOOSE_LIST, asHashed);
  const at = t.search(/#\s*[0-9]/u);
  const lead = t.slice(0, Math.max(at, 0));
  const add = readAddRequest(asHabitWish(text));
  // 聞いた日の答えを待っていても、「明日までに請求書を送るを追加して」は足す頼み。
  if ((add.named && !MORE_WORK.test(lead)) || (at < 0 && add.request !== null)) return null;
  const picked = state.dueFor?.picks === undefined ? undefined : pickOf(state.dueFor.picks, plainAsk(t).replace(ANSWER_LEAD, ''));
  const chosen = picked === undefined ? null : stepTurn({ ...withoutAsked(state), ...(state.dueMoved === undefined ? {} : { dueMoved: state.dueMoved }) }, picked, today);
  if (chosen !== null) return { turn: chosen, mode: 'now' };
  if (at < 0) return askedDueTalk(state, t, today, related) ?? looseDue(state, text, t, today, related);
  const both = at === 0 ? null : answerFirst(state, lead, t.slice(at), today, related);
  if (both !== null) return both;
  // 「#4 は2月15日で大丈夫なので進めて」: 「進めて」の前の話を先に読む (日を捨てて計画を確定しない)。
  const before = beforeGo(t);
  const go = state.phase === 'review' && (before !== null || agreesWith(t).go);
  const said = before ?? t;
  // 「期限はそのままで」は、番号の話だけを言ったのと同じ。
  const halves = halvesOf(said, at);
  const two = halves === null ? null : { ...halves, goal: spokenGoal(text, halves.goal) };
  if (two !== null && KEEPS_GOAL.test(two.goal)) {
    const from = two.tasks.search(/#\s*[0-9]/u);
    const talk = numberedTalk(state, two.tasks, from, two.tasks.slice(0, from), go, today, related);
    if (talk !== null || go) return talk;
  }
  if (two?.first === true && GOAL_WORDS.test(lead)) return besideWords(state, t, two, today, related);
  return (two === null ? null : goalIf(state, two, today, related) ?? goalBeside(state, t, two, today, related)) ?? numberedTalk(state, said, at, lead, go, today, related);
}
/** 番号の前で言い始めた、目標の言葉を変える頼み。 */
const GOAL_WORDS = /(?:目標|ゴール)を(?:変え|かえ|書き換え)[^:：\n]{0,6}[:：]/u;
/**
 * 「目標を変える: …」に番号の話が続く文。番号の頼みだと形で決まるときだけ、2 つの頼みとして読む。決まらなければ null ——
 * 「目標を変える: SNS で #5 位以内に入る」は、全部が目標の言葉。
 */
function besideWords(state: CoachState, t: string, two: Halves, today: string, related: readonly ServiceId[]): DueTalk | null {
  const said = saidByNumber(state, two.tasks.slice(two.tasks.search(/#\s*[0-9]/u)));
  const reads = readsOf(state, shareWords(state, said).slice(0, MAX_SAID), today, false, false);
  const head = reads[0];
  if (!CHANGE_GOAL_VALUE.test(two.goal) || head === undefined || !(head.keeps === true || saysToo(String(said[0]?.words)) || head.others.length > 0 || head.asks.some(isDecided) || (head.asks.length > 0 && (DUE_TALK.test(head.words) || /[にへ](?:し(?:て|たい|ます)|する|変え)/u.test(head.words))))) return null;
  const talk = goalBeside(state, t, two, today, related);
  if (talk !== null) return talk;
  const says = reads.flatMap((r) => [...r.asks.flatMap((ask) => taskDueSays([r.id], ask).filter((say) => movesAll(state, say, [r.id], today))), ...r.others.map((o) => sayOf(r, o)).filter((say) => works(state, say, today))]);
  return { turn: oneByOne(state, '頼みは 1 つずつ話してください。まだ何も変えていません。', [...new Set([two.goal, ...says])], related), mode: 'now' };
}
/** 番号も「期限」も言わない延ばす頼み (「今日は忙しくてできなかったので明日に延ばして」)。ほかの読みで、完了にしたり割ったり計画を確定したりせずに、言い方を案内する。 */
function looseDue(state: CoachState, text: string, t: string, today: string, related: readonly ServiceId[]): DueTalk | null {
  if (!UNREAD_ASK.test(t) || OTHER_OBJECT.test(t) || OTHER_USE.test(t) || OTHER_PROMPT.test(t)) return null;
  const other = otherTurn(withoutAsked(state), text, today);
  if (other === null || other.state === null || JSON.stringify(other.state.answers) !== JSON.stringify(state.answers)) return null;
  if (state.phase === 'active' && !changesPlan(state, other.state)) return null;
  const plan = dailyPlan(state, today);
  const id = (plan.overdue[0] ?? plan.items.find((n) => !isHabit(n)) ?? openTasks(state.nodes)[0])?.id;
  const length = LATER_BY.exec(t)?.[1];
  const ask = length === undefined ? readAsk(t, today) : ({ kind: 'by', length } as const);
  const goal = GOAL_MOVE.test(t);
  const says = ask === null ? [] : [...(id === undefined || goal ? [] : taskDueSays([id], ask)), ...taskDueSays([], ask)].filter((say) => works(state, say, today));
  const sample = goal ? null : taskDueSample(state, today);
  const shown = says.length > 0 ? says : [...(sample === null ? [] : [sample]), ...extendChips(state, periodEnd(state), today).slice(0, 1)];
  const why = goal ? 'ほかの頼みが混ざっているので' : 'どの日を延ばすのか決まらないので';
  return { turn: turn(withoutAsked(state), `${why}、まだ何も変えていません。${goal ? '' : 'タスクの期日なら番号を付けて、目標の期限なら「期限」と付けて、'}${shown.map((v) => `「${v}」`).join('')}のように話してください。`, [...shown, '全体を見せて'], related), mode: 'now' };
}
/** 後ろの動詞を待たずに言い切った日 (「を明日に。」「は2月15日で、」)。「は今日、」は、後ろの「やるので」と一緒に読む。 */
const SAID_OUT = /[。.!！]\s*$|^\s*を|で[、,\s]*$/u;
/** わけとして言った予定だけか (「は来週やるので」)。 */
const isPlanned = (r: Read): boolean => r.asks.length > 0 && !r.asks.some(isDecided) && r.others.length === 0 && REASON_ONLY.test(r.words) && !wantsDay(r.words);
/** 番号ごとの読み。後ろの動詞を分け合う・「も」で前の頼みを継ぐ・わけとして言った予定を除く、までを済ませる。`drops` は、それだけを言ったか (先頭の番号は、「やっぱり」で始めた文でも)。`verb` は、番号の後ろで言った目標の期限の頼み。 */
function readsOf(state: CoachState, said: readonly Said[], today: string, drops: boolean, redo: boolean, verb?: TaskDueAsk): readonly Read[] {
  const reads: Read[] = said.map((v, i) => readNumbered(state, v, today, drops || (redo && i === 0)));
  // 「#4 を1週間、#5 を3日延ばして」: 後ろの動詞を分け合う。
  for (let i = reads.length - 1; i >= 0; i -= 1) {
    const [here, next] = [reads[i], i === reads.length - 1 ? verb : reads[i + 1]?.asks[0]];
    if (here === undefined || next === undefined || here.asks.some(isDecided) || here.others.length > 0) continue;
    const own = here.words.replace(LINE_END, '');
    const again = readSaid(`${own}${next.kind === 'by' ? '延ばして' : /[にへ]\s*$/u.test(own) ? 'して' : 'にして'}`, today);
    if (again.plain && again.asks[0]?.kind === next.kind) reads[i] = { ...here, ...again };
  }
  // 「#4 は今日、#5 は明日やるので、#6 は…」: 後ろのわけと、同じ動詞の予定。
  for (let i = reads.length - 2; i >= 0; i -= 1) {
    const [here, next] = [reads[i], reads[i + 1]];
    if (here !== undefined && next !== undefined && (isPlanned(next) || next.planned === true) && here.others.length === 0 && here.asks.length > 0 && !wantsDay(here.words) && !SAID_OUT.test(here.words)) reads[i] = { ...here, asks: [], plain: true, planned: true };
  }
  // 「#4 はできなかったけど、#6 は完了」「#4 はやっぱり優先度を下げて。#6 は完了」。
  for (const [i, r] of reads.length > 1 ? reads.entries() : []) {
    const said = r.words.replace(/^\s*[はを]?\s*(?:やっぱり?|やはり)[、,\s]*/u, '').replace(LINE_END, '');
    const wish = said.replace(/(?:の|ん)?(?:です|だ)?(?:けれども?|けど|が)$/u, '');
    const own = r.asks.length + r.others.length > 0 || isOtherDone(wish) ? null : clearCommand(wish);
    // 「毎日やるけど」は、頼みではなくわけ。「習慣にしてほしいけど」は頼み。
    if (own !== null && (own === clearCommand(said) || /完了|できなかった|取り消し/u.test(own) || /(?:ほしい|欲しい|たい|ください|下さい)$/u.test(wish))) reads[i] = { ...r, others: [own] };
  }
  // 「#4 を1週間延ばして、#5 も」: 前の番号と同じ頼み。
  for (let i = 1; i < reads.length; i += 1) {
    const [prev, here] = [reads[i - 1], reads[i]];
    if (prev === undefined || here === undefined || !(saysToo(here.words) || (prev.asks[0]?.kind === 'by' && LATER_TOO.test(here.words))) || prev.asks.length + prev.others.length !== 1 || !prev.asks.every(isDecided) || prev.others.includes('できなかった')) continue;
    reads[i] = { ...prev, id: here.id };
  }
  // 「#4 を今日やるので、#5 は明日にして」: #4 の予定は、#5 の頼みのわけ。「#4 はそのままで、#5 を1週間延ばして」の #4 は、動かさないだけ。
  const decided = reads.some((r) => r.asks.some(isDecided));
  const all = reads.map((r): Read => {
    if (r.others.length === 0 && r.asks.length === 0) return saysKeep(r.words) ? { ...r, plain: true, keeps: true } : r;
    return decided && isPlanned(r) ? { ...r, asks: [], plain: true } : r;
  });
  // 「#4〜#6 を1週間延ばして。#5 は変えないで」: 後から除いた番号は動かさない。残る頼みが無ければ、どちらなのかを確かめる。
  const stays = (r: Read): boolean => r.keeps === true || (r.asks.length + r.others.length === 0 && LEFT_OUT.test(r.words) && all.some((x) => x.id === r.id && x.asks.length > 0));
  const kept = all.filter(stays).map((r) => r.id);
  const rest = all.filter((r) => stays(r) || r.asks.length === 0 || r.others.length > 0 || !kept.includes(r.id));
  if (rest.length === all.length) return rest;
  if (rest.some((r) => r.asks.length > 0)) return rest.map((r) => (stays(r) ? { ...r, plain: true, keeps: true } : r));
  return all.map((r) => (r.asks.length === 0 ? r : { ...r, asks: r.asks.map(unsure), plain: false }));
}
/** その番号の期日を戻すか、いまのままにすることだけを言うか (「は延ばさないで」「を元に戻して」)。 */
const isStill = ({ words }: Said): boolean => {
  const v = plainAsk(words).replace(TASK_OPENING, '');
  return NOT_MOVED.test(v) || KEEPS_TASK.test(v) || MOVE_BACK.test(v);
};
/** 動かしたばかりの番号を、ほかの頼みと一緒に「変えないで」と言われたときに添える、いまの日と、戻す言い方。 */
function staysNote(state: CoachState, reads: readonly Read[], after: CoachState, today: string): string {
  return reads
    .flatMap((r) => {
      const m = r.keeps !== true ? undefined : (state.dueMoved ?? []).find((x) => x.id === r.id);
      const ask = m === undefined ? undefined : dropMove(state, m, '').ask;
      const now = dueOfTask(after, r.id);
      if (ask?.kind !== 'to' || ask.day === null || now == null || now !== dueOfTask(state, r.id)) return [];
      const say = `#${r.id} の期日を変える: ${ask.day}`;
      return movesAll(after, say, [r.id], today) ? [`\n(#${r.id} の期日は ${now} のままです。${ask.day} に戻すなら「${say}」と話してください)`] : [];
    })
    .join('');
}
/** 番号から言う発話の読み (`go` は、計画の確認中に「進めて」と言い終わったか)。 */
function numberedTalk(state: CoachState, t: string, at: number, lead: string, go: boolean, today: string, related: readonly ServiceId[]): DueTalk | null {
  const said = shareWords(state, saidByNumber(state, t.slice(at))).slice(0, MAX_SAID);
  const only = said.length === 1 ? said[0] : undefined;
  const plainLead = isPlainLead(lead);
  const own = only !== undefined && plainLead ? completedOn(state, only, today, related) : null;
  if (own !== null) return { turn: own, mode: 'now' };
  // 「いつにしますか？」に「違う、#5」。
  if (state.dueFor !== undefined && said.every((v) => /^(?:の(?:方|ほう))?(?:です|だよ|で)?$/u.test(v.words.replace(LINE_END, '')))) return { turn: dueTurn(state, said.map(({ id }) => ({ id, ask: { kind: 'ask' } })), today, related), mode: 'now' };
  // 「#4 は来週やるので、この計画で進めて」の予定は、確定するわけ。
  const told = readsOf(state, said, today, !go && said.every(isStill), REDO.test(t)).map((r) => (go && isPlanned(r) ? { ...r, asks: [], plain: true } : r));
  // 「#4 は2月8日で大丈夫なので進めて」: いまと同じ日なら、そのままでよいということ。
  const same = (r: Read): boolean => r.asks.length > 0 && r.others.length === 0 && r.asks.every((a) => a.kind === 'to' && a.day === dueOfTask(state, r.id));
  const reads = go ? told.map((r): Read => (same(r) ? { ...r, asks: [], plain: true, keeps: true } : r)) : told;
  if (go && plainLead && told.some(same) && reads.every((r) => r.asks.length + r.others.length === 0 && r.plain)) {
    const active = otherTurn(withoutAsked(state), '進めて', today);
    if (active !== null) return { turn: active, mode: 'now' };
  }
  const head = reads[0];
  const last = reads[reads.length - 1];
  // 「#4 は #5 が終わらないので1週間延ばして」「#5 は #4 の3日後にして」: 先頭の番号の話で、後ろの番号はわけか基準。
  if (head !== undefined && last !== undefined && reads.length > 1 && /^\s*[はを]\s*$/u.test(head.words)) {
    const ask = last.asks[0];
    if (ask === undefined) return null;
    // 「#5 の3日後」は #5 から数える日で、読めない。「#5 の後なので1週間」は、わけの後ろの頼み。
    const counted = /^\s*の(?!.*(?:ので|から|ため))/u.test(last.words);
    return { turn: moveTaskDue(state, head.id, counted ? UNREAD_DAY : unsure(ask), today, related), mode: 'now' };
  }
  const answered = readsTalk(state, t, lead, reads, go, today, related);
  const undone = [...new Set(reads.flatMap((r) => r.undone))].slice(0, 3);
  const notes = answered === null || answered.turn.state === null ? '' : `${undone.length === 0 ? '' : `\n(${undone.map((v) => `「${v}」`).join('')}は、していません)`}${staysNote(state, reads, answered.turn.state, today)}`;
  const talk = answered === null || notes === '' ? answered : { ...answered, turn: { ...answered.turn, text: `${answered.turn.text}${notes}` } };
  // 何も変えずに聞き返すとき、済んだ話も言っていれば、完了はまだ記録していないと添える (「#4 は下書きは完了。#5 を1週間延ばして」の #4 は、いつも)。
  const after = talk?.turn.state ?? null;
  const maybe = after === null ? [] : unsaidDone(after, changesPlan(state, after) ? reads.filter((r) => r.asks.length === 0) : reads, today);
  if (talk === null || maybe.length === 0) return talk;
  const chips = talk.turn.suggestions.filter((v) => !maybe.includes(v));
  return { ...talk, turn: { ...talk.turn, text: `${talk.turn.text}\n(${unsaidNote(maybe)})`, suggestions: [...chips.slice(0, 1), ...maybe, ...chips.slice(1)] } };
}
/** 済んだとは決まらない話をした番号の、「#4 完了」の言い方 (そのまま打って通じる物だけ)。 */
const unsaidDone = (state: CoachState, reads: readonly Read[], today: string): readonly string[] => reads.filter((r) => r.maybeDone && works(state, `#${r.id} 完了`, today)).map((r) => `#${r.id} 完了`);
const unsaidNote = (says: readonly string[]): string => `完了は、まだ記録していません。済んだなら${says.map((v) => `「${v}」`).join('')}と話してください`;
/** 番号ごとの読みから、返事を決める。 */
function readsTalk(state: CoachState, t: string, lead: string, reads: readonly Read[], go: boolean, today: string, related: readonly ServiceId[]): DueTalk | null {
  const plainLead = isPlainLead(lead);
  const asks = reads.flatMap((r) => r.asks.map((ask) => ({ id: r.id, ask })));
  const first = asks[0];
  const rest = restDue(state, reads, today, related);
  if (rest !== null) return rest;
  if (first === undefined) return eitherDue(state, reads, today, related) ?? lastEither(state, reads, lead, today, related) ?? unreadDue(state, t, reads, lead, go, today, related);
  const mode = OTHER_USE.test(lead) ? 'guard' : 'now';
  // 同じタスクの「できなかった」は、期日の頼みのわけ。
  const others = reads.flatMap((r) => r.others.filter((o) => o !== 'できなかった' || !asks.some((a) => a.id === r.id)).map((o) => ({ id: r.id, say: sayOf(r, o) })));
  const once = new Set(asks.map((a) => a.id)).size === asks.length;
  const settled = plainLead && reads.every((r) => r.plain || (r.asks.length === 0 && isAside(r.words) && REASON_ONLY.test(r.words)));
  // 前置きの頼み (「この計画で進めて。」) は、それだけを打ったときと同じにする。期日の頼みのわけ (「忙しいので」) は、できなかった原因の答えではない。
  const why = REASON_ONLY.test(lead) || isUnnamed(lead) || MORE_WORK.test(lead) || asks.some((a) => a.id === state.splitFor);
  const before = mode === 'guard' || why || TASK_LEAD.test(lead) ? null : otherTurn(withoutAsked(state), lead, today);
  const does = before?.state != null && before.state.phase === 'active' && (state.phase === 'review' ? GO_AHEAD.test(lead) : changesPlan(state, before.state)) ? [{ id: 0, say: lead }] : [];
  const more = [...does, ...others.filter((o, i) => others.findIndex((x) => x.say === o.say) === i)];
  if (settled && once && more.length === 0) return { turn: (REDO.test(t) ? redoTurn(state, asks, today, related) : null) ?? dueTurn(state, asks, today, related), mode: 'now' };
  // 「#4 完了。#5 は明日やります」: ほかの頼みをして、期日の話を続ける。
  const apart = more.every((o) => !asks.some((a) => a.id === o.id) || /取り消し|優先度|習慣をやめる/u.test(o.say)) && more.filter((o) => containsAny(o.say, FAIL_MARKERS)).length <= 1;
  const clear = (plainLead || does.length > 0) && reads.every((r) => (r.asks.length > 0 ? r.plain || r.others.length > 0 : r.others.length > 0 || isAside(r.words)));
  // 計画の確認中は、期日のほかの頼みを受けていない (確定した後に話してもらう)。
  if (more.length > 0 && state.phase === 'review' && does.length === 0 && once && clear) {
    const due = dueTurn(state, asks, today, related);
    return { turn: { ...due, text: `${notYet(more.map((o) => o.say))}\n\n${due.text}` }, mode: 'now' };
  }
  if (more.length > 0 && apart && once && clear) {
    const done = runSays(state, more.map((o) => o.say), today);
    if (done !== null) return { turn: afterSays(done, dueTurn(done.state, asks, today, related)), mode: 'now' };
  }
  // はっきりしない言葉が混ざるときは、何も変えずに、番号ごとの言い方をボタンにする。
  const left = reads.filter((r) => r.asks.length === 0 && r.others.length === 0 && (!isAside(r.words) || isUnread(r)) && r.id !== first.id).map((r) => `#${r.id}`);
  const note = unreadNote(left);
  if (more.length === 0 && once) {
    const asked = dueTurn(state, asks.map((a) => ({ id: a.id, ask: unsure(a.ask) })), today, related);
    return { turn: { ...asked, text: `${asked.text}${note}` }, mode };
  }
  const buttons = [...new Set([...asks.flatMap(({ id, ask }) => taskDueSays([id], ask).filter((say) => movesAll(state, say, [id], today))), ...more.map((o) => o.say.trim()).filter((say) => works(state, say, today))])];
  if (buttons.length === 0) return { turn: moveTaskDue(state, first.id, unsure(first.ask), today, related), mode };
  return { turn: oneByOne(state, `頼みは 1 つずつ話してください。まだ何も変えていません。${note}\n(残りは、その後でもう一度話してください)`, buttons, related), mode };
}
/** 読み切れなかった話が在る番号か (わけと、添えた話は違う)。 */
const isUnread = (r: Read): boolean => r.asks.length === 0 && r.others.length === 0 && (isAside(r.words) ? !REASON_ONLY.test(r.words) && UNREAD_SAID.test(r.words) : DUE_TALK.test(r.words) || UNREAD_SAID.test(r.words));
/** 読んだ頼みを、そのまま打てる形にする (「できなかった」は、わけも一緒に言っていれば、言われたまま)。 */
const sayOf = (r: Read, o: string): string => `#${r.id} ${o === 'できなかった' && containsAny(r.words, FAIL_MARKERS) ? r.words : o}`;
const unreadNote = (left: readonly string[]): string => (left.length === 0 ? '' : `\n(${[...new Set(left)].join('・')} の話は読み取れなかったので、何も変えていません)`);

/** 続けて動かす前の、元の期日。 */
const firstDay = (m: DueMoved): string | null => (m.before === undefined || m.before.length === 0 ? m.from : (m.before[0] ?? null));
/** 「元の期日」「最初の期日」が指す日。「元に戻して」「前の期日」は、ひとつ前の日。 */
const oldDay = (m: DueMoved, v: string): string | null => (/最初|当初|もともと|元々|(?:元|もと)の(?:期日|期限|日|予定|締)/u.test(v) ? firstDay(m) : m.from);
/** 期日を動かした印。続けて動かしたら、それまでの日も覚える (いくつか動かした後に戻したら、次の「元に戻して」は、もうひとつ前へ)。 */
function movedMark(state: CoachState, id: number, from: string | null, to: string | null): DueMoved {
  const last = (state.dueMoved ?? []).find((m) => m.id === id);
  if (last === undefined) return { id, from };
  const before = last.before ?? [];
  if (last.from === to && before.length > 0) return { id, from: before[before.length - 1] ?? null, before: before.slice(0, -1) };
  // 元の日 (1 つ目) は、いくつ動かしても忘れない。
  const [first, ...more] = [...before, last.from];
  return { id, from, before: [first ?? null, ...more.slice(1 - MAX_MOVED)] };
}
/** 動かしたばかりの期日への「延ばさないで」「変えないで」。前の日 (それがいまより後の日なら、元の日) へ戻す。元の日に居るなら、いまのまま。 */
function dropMove(state: CoachState, m: DueMoved, v: string): TaskAsk {
  const now = dueOfTask(state, m.id) ?? null;
  const first = firstDay(m);
  if (m.from === null || first === null || now === null) return moveBack(m, v);
  // 早い日へ動かした後の「変えないで」は、後の日へ戻す。「延ばさないで」では、後の日にしない。
  const day = first === now ? now : ([m.from, first].find((d) => d < now) ?? (/ばさ|ずらさ/u.test(v) ? now : m.from));
  return { id: m.id, ask: { kind: 'to', day, later: false, sure: true } };
}
/** 動かす前の期日から `length` だけ先の日にする頼み。動かしていなければ、どの日からか決まらないので、日を聞く。 */
function fromOld(id: number, moved: DueMoved | undefined, v: string, length: string): TaskAsk {
  const old = moved === undefined ? null : oldDay(moved, v);
  const day = old === null ? null : extendedDay(old, length);
  return { id, ask: day === null ? { kind: 'ask' } : { kind: 'to', day, later: false, sure: true } };
}
/** 動かしたばかりの期日を戻す頼み (「#4 を元に戻して」)。動かしていない物は、期日の話と分かるときだけ、日を聞く。`drops` は、「変えないで」が、動かしたことの取り下げと読めるか。当たらなければ null。 */
function backOf(state: CoachState, { id, words }: Said, drops: boolean): TaskAsk | null {
  const v = plainAsk(words).replace(TASK_OPENING, '');
  const moved = (state.dueMoved ?? []).find((m) => m.id === id);
  const length = FROM_OLD.exec(v)?.[1];
  if (length !== undefined) return fromOld(id, moved, v, length);
  // 動かしたばかりの番号への「#5 は延ばさないで」は、動かしたことの取り下げ。「#5 はそのままで」は、いまの日のままとも読める。
  // ほかの頼みと一緒に言う「#5 は変えないで」は、いまの日のままということ。
  if (moved !== undefined && (drops || /やっぱ|やはり/u.test(words))) {
    const { ask } = dropMove(state, moved, v);
    if (NOT_MOVED.test(v)) return { id, ask };
    if (/まま/u.test(v) && KEEPS_TASK.test(v) && isDecided(ask)) return { id, ask: unsure(ask) };
  }
  if (!MOVE_BACK.test(v)) return null;
  return moved !== undefined ? moveBack(moved, v) : /期日|日付|延期|延長|変更/u.test(v) ? { id, ask: { kind: 'ask' } } : null;
}
/** 「#4 の完了日は12月20日です」。済んだ報告か、期日の話かを決める。当たらなければ null。 */
function completedOn(state: CoachState, { id, words }: Said, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const on = COMPLETED_ON.exec(plainAsk(words))?.[1];
  const day = on === undefined ? null : readTaskDay(on, false, today);
  if (on === undefined || day?.kind !== 'to' || day.day === null) return null;
  // 「完了日は12月20日です」と 24 日に言うのは、済んだ報告 (年を言わない過ぎた日は、来年の日として読めている)。
  const far = day.day > String(addIsoDays(today, 300)) && !on.includes('年');
  // 目標の期限が 1 年近く先なら、これからの予定の日とも読める。
  const fits = taskDueFits(state, day.day, today, state.nodes.find((n) => n.id === id));
  if (day.day < today || (far && (!fits || /でした|だった/u.test(words)))) return otherTurn(withoutAsked(state), `#${id} 完了`, today);
  if (day.day !== today && !far) return null;
  const when = far ? `もう完了したということですか？ それとも、期日を ${day.day} にすることですか？` : '今日完了したということですか？ それとも、期日を今日にすることですか？';
  return oneByOne(state, `#${id} は、${when} まだ何も変えていません。`, [`#${id} 完了`, `#${id} の期日を変える: ${day.day}`].filter((say) => works(state, say, today)), related, [id]);
}

interface Done {
  readonly state: CoachState;
  readonly texts: readonly string[];
  readonly chips: readonly string[];
}
/** 計画の確認中は、完了・優先度・習慣を記録できない。 */
const notYet = (says: readonly string[]): string => `${says.map((v) => `「${v}」`).join('')}は、計画を確定した後に話してください (まだ何も記録していません)。`;
/** はっきりした頼みを、それだけを打ったときと同じに順に行う (応えない物が在れば、何もせずに null)。 */
function runSays(state: CoachState, says: readonly string[], today: string, max = MAX_DOES): Done | null {
  if (says.length > max) return null;
  let done: Done = { state: withoutAsked(state), texts: [], chips: [] };
  for (const say of says) {
    // 「期限を1か月早めて」は、`otherTurn` の外で先に読む (`soonerTurn` —— 確認中の `otherTurn` は、読めない話にも返事を返す)。
    const next = soonerTurn(withoutAsked(done.state), say, today) ?? otherTurn(withoutAsked(done.state), say, today);
    if (next === null || next.state === null) return null;
    // 続けて完了にした物は、どれも取り消せるようにする。
    done = { state: next.state, texts: [...done.texts, next.text], chips: [...new Set([...done.chips.filter((c) => c.endsWith('取り消し') || (next.state?.splitFor !== undefined && CAUSE_CHIPS.includes(c))), ...next.suggestions])] };
  }
  return done;
}
/** 続けて行った頼みの返事を、期日の返事の前に付ける (今日の予定は、期日を動かす前の物なので出さない)。 */
function afterSays(done: Done, due: CoachTurn): CoachTurn {
  const useful = done.chips.filter((c) => (done.state.splitFor === undefined ? c.endsWith('取り消し') : CAUSE_CHIPS.includes(c)));
  return { ...due, text: [...done.texts.map((v) => String(v.split('\n\n')[0])), notThis(due.text)].join('\n\n'), suggestions: [...new Set([...due.suggestions, ...useful])] };
}
/** 前の話で変えた物が在るときの、続く話の返事 (「まだ何も変えていません」は、その話だけのこと)。 */
const notThis = (text: string): string => text.replace(/、?まだ何も変えていません/gu, (m) => (m.startsWith('、') ? '、こちらはまだ変えていません' : 'こちらは、まだ変えていません'));
const JOINT = '(?:それと|それから|そして|また|あと|次に|あわせて|合わせて|ついでに)';
/** 頼みと頼みの間の、つなぐ言葉を除く (「期限を延ばして。あと、」)。 */
const withoutJoint = (v: string): string => v.replace(new RegExp(`^${JOINT}[、,\\s]*`, 'u'), '').replace(LINE_END, '').replace(new RegExp(`${JOINT}$`, 'u'), '').replace(LINE_END, '');
/** 1 つの文で言った、目標の期限の話と番号の話。 */
interface Halves {
  readonly goal: string;
  readonly tasks: string;
  /** 目標の期限の話だと、言い方で決まるか (「#4 が遅れています。期限を…」の期限は、#4 の期日かもしれない)。 */
  readonly clear: boolean;
  /** 目標の期限の話を先に言ったか。 */
  readonly first: boolean;
}
/** 「目標を変える: …」の、読点の後の、番号の話のわけか前置き (「…にする、忙しいので #4 を…」「…にする、できれば #4 を…」)。 */
const LAST_LEAD = new RegExp(`^(.+)[、,]\\s*((?:${LEAD_WORD})+|[^、,]+(?:ので|から))$`, 'u');
/** 目標の頼みの前のわけ (「忙しいので期限を…」)。 */
const LEADING_WHY = new RegExp(`^${GOAL_WHY}(?=目標|計画|ゴール|全体|期限)`, 'u');
/** 番号の話の文が終わった後の、わけの付いた目標の頼み (「#4 は完了。忙しいので期限を1か月延ばして」)。 */
const WHY_GOAL_AFTER = new RegExp(`(?<=[。!！]\\s*)${GOAL_WHY}((?:目標|計画|ゴール|全体|期限).{1,200})$`, 'u');
/** 目標の期限の話と番号の話に分ける (どちらが先でもよい)。分けられなければ null。 */
function halvesOf(t: string, at: number): Halves | null {
  const pair = NUMBER_AND_GOAL.exec(t);
  if (pair !== null) return { goal: `期限を${String(pair[2])}`, tasks: `${String(pair[1])} を${String(pair[2])}`, clear: true, first: false };
  const spoken = withoutJoint(t.slice(0, at));
  // 「忙しいので期限を1か月延ばして。#4 は…」: 前のわけは、期限の話のもの。
  const lead = GOAL_HEAD.test(spoken) ? spoken : spoken.replace(LEADING_WHY, '');
  if (!GOAL_HEAD.test(lead)) {
    const last = t.slice(t.lastIndexOf('#'));
    const tail = GOAL_AFTER.exec(last)?.[1];
    if (tail !== undefined) {
      const goal = withoutJoint(tail);
      return { goal, tasks: withoutJoint(t.slice(0, t.length - tail.length)), clear: !goal.startsWith('期限') || !tail.startsWith('期限'), first: false };
    }
    const why = WHY_GOAL_AFTER.exec(last);
    return why === null ? null : { goal: String(why[1]), tasks: withoutJoint(t.slice(0, t.length - last.length + why.index)), clear: !String(why[1]).startsWith('期限'), first: false };
  }
  // 「目標を変える: 月の売上を 120 万円にする。忙しいので #4 を…」: 目標の言葉は、空白や句点で切らずに全部。言いかけの言葉は、番号の話のもの。
  if (CHANGE_GOAL_VALUE.test(lead)) {
    const rest = /[。!！]\s*$/u.test(t.slice(0, at)) ? null : (/^(.+[。!！])\s*([^。!！]+)$/u.exec(lead) ?? LAST_LEAD.exec(lead));
    return { goal: withoutJoint(String(rest?.[1] ?? lead)), tasks: `${rest === null ? '' : `${withoutJoint(String(rest[2]))}、`}${t.slice(at)}`, clear: true, first: true };
  }
  // 「期限を1か月延ばして。忙しいので #4 を…」: 後ろのわけは、番号の話のもの。
  const two = /^(.+?(?:[。!！]|(?:[:：]\s*[^\s、。]+|て|で|に|ください|下さい|です|ます|たい|よ)(?=[、,\s])))[、,。!！\s]*(.+)$/u.exec(lead);
  const why = two === null ? '' : `${withoutJoint(String(two[2]))}、`;
  return two !== null && isPlainLead(why) && !GOAL_HEAD.test(why) ? { goal: withoutJoint(String(two[1])), tasks: `${why}${t.slice(at)}`, clear: true, first: true } : { goal: lead, tasks: t.slice(at), clear: true, first: true };
}
/** 目標の言葉を変える頼みを、打たれたとおりの字に戻す (`fold` は大文字と全角を崩すので「Webサイト」が「webサイト」になる)。 */
function spokenGoal(text: string, goal: string): string {
  const value = CHANGE_GOAL_VALUE.exec(goal)?.[1]?.trim();
  const head = value === undefined ? null : /(?:目標|ゴール)を(?:変え|かえ|書き換え)[^:：\n]{0,6}[:：]\s*/u.exec(text);
  if (value === undefined || head === null) return goal;
  const raw = text.slice(head.index + head[0].length, head.index + head[0].length + 4 * MAX_ANSWER_CHARS);
  const end = [...raw].map((_, i, list) => list.slice(0, i + 1).join('')).find((v) => oneSpace(fold(v)).trim() === value);
  return end === undefined ? goal : `目標を変える: ${end.trim()}`;
}
/** 目標の期限の頼みを「期限…」の形で返す。`length` は番号の話で言った長さ (「期限と #4 を1週間」の動詞と長さを分け合う)。ほかの話が混ざるなら null。 */
function goalSaid(v: string, length: string | undefined): string | null {
  const asked = v.replace(new RegExp(GOAL_SOFT, 'u'), '');
  // 「目標を変える: 月の売上を120万円にする。#5 は完了」: 目標の言葉を変える頼み。
  if (CHANGE_GOAL_VALUE.test(asked)) return asked.replace(/^[「『]/u.test(asked) ? /[」』、,。.\s]+$/u : /[、,。.\s]+$/u, '');
  const said = asked.replace(LINE_END, '');
  if (/[。!！]/u.test(said) || REASON_ONLY.test(said)) return null;
  if (GOAL_TOO.test(said)) return length === undefined ? null : `期限を${length}延ばして`;
  const goal = asGoalDue(said);
  if (!GOAL_DUE.test(said) && !GOAL_MOVE.test(goal)) return null;
  return length !== undefined && new RegExp(`^期限を\\s*${ONE_LENGTH}\\s*間?$`, 'u').test(goal) ? `${goal}延ばして` : goal;
}
/** 返事の、最初の段落 (続く予定や計画の一覧を除く)。 */
const firstPart = (text: string): string => String(text.split('\n\n')[0]);
interface Move {
  readonly id: number;
  readonly from: string | null;
  readonly to: string;
}
/** 期日を動かした物を、1 行ずつ言う。 */
function movesText(state: CoachState, moves: readonly Move[]): string {
  const name = (m: Move): string => `#${m.id} 「${state.nodes.find((n) => n.id === m.id)?.title ?? ''}」`;
  const moved = moves.filter((m) => m.from !== m.to);
  const kept = moves.filter((m) => m.from === m.to);
  const [one, ...more] = moved;
  const lines = one === undefined ? [] : more.length === 0 ? [`📆 ${name(one)}の期日を ${one.from ?? '期日なし'} から ${one.to} に変えました。`] : [`📆 ${moved.length} 件の期日を変えました。`, ...moved.map((m) => `・${name(m)} ${m.from ?? '期日なし'} → ${m.to}`)];
  return [...lines, ...kept.map((m) => `#${m.id} の期日は ${m.to} のままです。`)].join('\n');
}
/** 条件の終わり (「#4 が終わったら」「延ばしてくれれば」)。 */
const IF_ONLY = /(?:たら|れば|なら(?:ば)?|場合(?:は|に)?|とき(?:は|に)?)[、,\s]*$/u;
/** 条件つきの、目標の期限を延ばす頼み (「#4 が終わったら、目標の期限を1か月延ばして」)。先の事は覚えておけないので、変えずに言い方を案内する。 */
function goalIf(state: CoachState, { goal, tasks }: Halves, today: string, related: readonly ServiceId[]): DueTalk | null {
  const length = IF_ONLY.test(tasks) || IF_ONLY.test(goal) ? LATER_BY.exec(`${goal}`.replace(/延ばして.*$/u, '延ばして'))?.[1] : undefined;
  return length === undefined ? null : { turn: extendTurn(state, periodEnd(state), length, today, related, false), mode: 'now' };
}
/** 目標の期限のすぐ後ろの「#4 も」「#4 も #5 も」「#4 も同じだけ延ばして」を、同じ頼み `say` に書き換える。自分の頼みを持つ番号の後ろの「#5 も」は、その番号と同じ (`shareWords`)。 */
function sameAsGoal(state: CoachState, tasks: string, say: string, ask: TaskDueAsk): string {
  const at = tasks.search(/#\s*[0-9]/u);
  const said = at < 0 ? [] : saidByNumber(state, tasks.slice(at));
  const isToo = (v: Said): boolean => saysToo(v.words) || (ask.kind === 'by' && LATER_TOO.test(v.words));
  // 「#4 と #5 も」の #4 は、#5 の言葉に続く。
  const own = said.findIndex((_, i) => {
    const next = said.slice(i).find((v) => isToo(v) || !TASK_LIST.test(v.words));
    return next === undefined || !isToo(next);
  });
  const too = own < 0 ? said.length : own;
  return too === 0 ? tasks : `${tasks.slice(0, at)}${said.map((v, i) => (i < too && isToo(v) ? `#${v.id} の期日を${say}。` : `#${v.id} ${v.words}${TASK_LIST.test(v.words) ? '' : '。'}`)).join('')}`;
}
/** 目標の期限の頼みへの返事 (読み取れない頼みなら、そう言う)。期限の頼みでなければ null。 */
function goalAsk(state: CoachState, goal: string, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const t = changeTurn(state, goal, today, related) ?? soonerTurn(state, goal, today) ?? null;
  if (t !== null || !GOAL_MOVE.test(goal)) return t;
  return turn(state, '目標の期限の話は、読み取れませんでした。期限は変えていません。', extendChips(state, periodEnd(state), today), related);
}
/**
 * 番号の話と目標の期限の話を、続けて言う文 (「#4 を1週間延ばして。目標の期限も1か月延ばして」「期限を1か月延ばして。#5 は完了」)。
 * **どちらも、そう言ったと形で決まる物だけ**を行う (「#4 は終わりそうにない。期限を…」の前の半分だけを読むと、完了にする)。当たらなければ null。
 */
function goalBeside(state: CoachState, t: string, two: Halves, today: string, related: readonly ServiceId[]): DueTalk | null {
  // 目標の期限の頼みを、タスクの期日の頼みとしても読む (「期限を1か月延ばして。#4 も」「#4 を1週間、期限を1か月延ばして」)。
  const say = String(goalSaid(two.goal, undefined) ?? '').replace(/^期限\s*[をはも]?\s*/u, '').replace(LINE_END, '');
  const same = say === '' ? null : readAsk(`の期日を${say}`, today);
  const verb = same !== null && isDecided(same) ? same : undefined;
  const tasks = two.first && verb !== undefined ? sameAsGoal(state, two.tasks, say, verb) : two.tasks;
  const from = tasks.search(/#\s*[0-9]/u);
  if (from < 0) return null;
  const lead = tasks.slice(0, from);
  if (!isPlainLead(lead)) return null;
  const reads = readsOf(state, shareWords(state, saidByNumber(state, tasks.slice(from))).slice(0, MAX_SAID), today, false, REDO.test(t), two.first ? undefined : verb);
  if (reads.length > 1 && /^\s*[はを]\s*$/u.test(String(reads[0]?.words))) return null;
  if (reads.every((r) => r.words.trim() === '')) {
    // 「#4 目標の期限を3か月延ばして」: 番号だけでは、何の話か決まらない。「期限を延ばしたい。#4 も」: 目標の期限を先に聞く。
    const q = two.first ? goalAsk(withoutAsked(state), String(goalSaid(two.goal, undefined)), today, related) : null;
    return q === null ? null : { turn: { ...q, text: `${q.text}\n\n(${numbers(reads.map((r) => r.id), '・')} の話は、読み取れませんでした)` }, mode: 'now' };
  }
  const dues = reads.flatMap((r): readonly TaskAsk[] =>
    r.asks.length + r.others.length === 0 && r.keeps !== true && UNREAD_ASK.test(r.words) ? [{ id: r.id, ask: { kind: 'ask' } }] : r.asks.map((ask) => ({ id: r.id, ask: r.plain || r.others.length > 0 ? ask : unsure(ask) })),
  );
  const own = reads.flatMap((r) => r.others.map((o) => ({ id: r.id, failed: o === 'できなかった', say: sayOf(r, o) })));
  const keeps = reads.filter((r) => r.keeps === true).map((r) => r.id);
  const sure = dues.filter((a) => isDecided(a.ask));
  const open = dues.filter((a) => !isDecided(a.ask));
  const failed = own.filter((o) => o.failed);
  const unread = reads.filter((r) => r.asks.length + r.others.length === 0 && r.keeps !== true && !(r.plain && r.maybeDone) && !dues.some((a) => a.id === r.id) && (!isAside(r.words) || isUnread(r) || OTHER_ASK.test(r.words.replace(LINE_END, ''))));
  // 1 つの番号に 2 つの日・日と完了のように、一緒には行えない頼みは、1 つずつ選んでもらう。
  if (new Set(dues.map((a) => a.id)).size !== dues.length || failed.length > 1 || own.some((o) => dues.some((a) => a.id === o.id) && !/取り消し|優先度|習慣をやめる/u.test(o.say))) return null;
  // 読み切れない言葉やわけの後の「期限を…」は、どちらのことかを聞く (`eitherDue`)。
  if (!two.clear && (unread.length > 0 || failed.length > 0 || dues.length + own.length + keeps.length === 0)) return null;
  const lengths = [...new Set(sure.map(({ ask }) => (ask.kind === 'by' ? ask.length : '')))];
  const goal = goalSaid(two.goal, lengths.length === 1 && lengths[0] !== '' ? lengths[0] : undefined);
  if (goal === null) return null;

  const review = state.phase === 'review';
  const says = own.filter((o) => !o.failed).map((o) => o.say);
  const done = review || says.length === 0 ? null : runSays(state, says, today);
  if (!review && says.length > 0 && done === null) return null;
  const base = done?.state ?? withoutAsked(state);
  const waits = review && own.length > 0 ? [notYet(own.map((o) => o.say))] : [];
  const maybe = unsaidDone(state, reads.filter((r) => r.asks.length === 0), today);
  const missed = [
    ...(maybe.length === 0 ? [] : [`(${unsaidNote(maybe)})`]),
    ...(unread.length === 0 ? [] : [`(${[...new Set(unread.map((r) => `#${r.id}`))].join('・')} の話は、読み取れませんでした)`]),
    ...[...new Set(reads.flatMap((r) => r.undone))].slice(0, 3).map((v) => `(「${v}」は、していません)`),
  ];
  const undo = (done?.chips ?? []).filter((c) => c.endsWith('取り消し'));
  const reply = (last: CoachTurn, texts: readonly string[], chips: readonly string[] = []): DueTalk => ({
    turn: { ...last, text: [...waits, ...(done?.texts ?? []).map(firstPart), ...texts, ...missed].filter((v) => v !== '').join('\n\n'), suggestions: [...new Set([...last.suggestions, ...undo, ...chips])] },
    mode: 'now',
  });

  // 目標の期限を変えた後の計画に、いま見えている期日から数えた日を入れる (先に作り直すと、数え始めの期日も動く)。
  const moves = [...sure, ...keeps.map((id) => ({ id, ask: null }))].flatMap(({ id, ask }): Move[] => {
    const node = base.nodes.find((n) => n.id === id && n.kind === 'task');
    if (node === undefined || node.done || isHabit(node)) return [];
    const to = ask === null ? node.due : ask.kind === 'to' ? ask.day : ask.kind === 'by' && node.due !== null ? extendedDay(node.due, ask.length) : null;
    return to === null ? [] : [{ id, from: node.due, to }];
  });
  const withMoves = (list: readonly Move[]): CoachTurn | null => {
    const nodes = base.nodes.map((n): GoalNode => {
      const m = list.find((x) => x.id === n.id);
      return m === undefined ? n : { ...n, due: m.to, ownDue: true };
    });
    return changeTurn({ ...base, nodes }, goal, today, related);
  };
  const all = withMoves(moves);
  if (all?.state != null && (all.state.answers.due !== state.answers.due || all.state.answers.goal !== state.answers.goal)) {
    const fits = moves.filter((m) => dueOfTask(all.state, m.id) === m.to);
    const next = fits.length === moves.length ? all : withMoves(fits);
    if (next === null || next.state === null) return null;
    const after = next.state;
    const moved = fits.filter((m) => m.from !== m.to);
    const old = [...new Set(moved.map((m) => m.from))];
    const ids = moved.map((m) => m.id);
    const back = old.length !== 1 || old[0] == null ? [] : [`${numbers(ids)} の期日を変える: ${old[0]}`].filter((v) => movesAll(after, v, ids, today));
    const told = [movesText(base, fits), firstPart(next.text)];
    // 動かせない物は、新しい計画でのわけを言う。決まらない物は、期限を変えてから聞く。
    const stuck = sure.filter((a) => !fits.some((m) => m.id === a.id)).map((a): TaskAsk => ({ id: a.id, ask: { kind: 'to', day: moves.find((m) => m.id === a.id)?.to ?? null, later: false, sure: true } }));
    if (stuck.length + open.length > 0) {
      const q = dueTurn(withoutAsked(after), [...stuck, ...open], today, related);
      return reply(q, [...told, notThis(q.text)], back);
    }
    const why = failed[0] === undefined || review ? null : runSays(after, [failed[0].say], today);
    return why === null ? reply(next, [movesText(base, fits), next.text], back) : reply({ ...next, state: why.state, suggestions: why.chips }, [...told, ...why.texts], back);
  }
  // 目標の期限は、聞くことになる (「期限も延ばして」「期限を7月末にして」)。決まっている番号の話を先に行う。
  if (goalAsk(state, goal, today, related) === null) return null;
  const moved = sure.length === 0 ? null : dueTurn(base, sure, today, related);
  if (moved !== null && (moved.state === null || !changesPlan(base, moved.state))) return null;
  const rest = withoutAsked(moved?.state ?? base);
  const told = moved === null ? [] : [firstPart(moved.text)];
  const back = moved?.suggestions.filter((v) => /^#.+期日を変える/u.test(v)) ?? [];
  // 番号の話も聞くことになるなら、そちらを先に聞く。
  const why = failed[0] === undefined || review ? null : runSays(rest, [failed[0].say], today);
  const ask = open.length > 0 ? dueTurn(rest, open, today, related) : why === null ? null : turn(why.state, why.texts.join('\n\n'), why.chips, related);
  if (ask !== null) return reply(ask, [...told, notThis(ask.text), '(目標の期限の話は、その後でもう一度話してください。期限は変えていません)'], back);
  if (moved === null && done === null && waits.length + keeps.length + unread.length === 0) return null;
  const q = goalAsk(rest, goal, today, related);
  return q === null ? null : reply(q, [...told, notThis(q.text)], back);
}

/** わけの後ろの「期限を…」「計画を1週間延ばして」。 */
const EITHER_DUE = new RegExp(`^(.*?(?:ので|から|ため(?:に)?|けど|が|て|[、,。．.!！\\s])[、,。．.!！\\s]*)((?:${GOAL_NAME}|目標(?=\\s*[をは]\\s*${HOW_LONG}${EXTEND_STEM})|(?:計画|全体|スケジュール)(?:全体)?(?=\\s*[をは][^、。]*(?:延ば|伸ば|のば|遅ら|後ろ|延長|延期)))[をは]?.+)$`, 'u');
/** 目標の期限の頼みを、「期限…」で始まる形にそろえる (「計画を」「目標の期限も」)。 */
const asGoalDue = (v: string): string => v.replace(new RegExp(`^(?:${GOAL_NAME}|目標|(?:計画|全体|スケジュール)(?:全体)?)(も)?`, 'u'), (_m, too?: string) => (too === undefined ? '期限' : '期限を'));
/** わけの中で番号を言い、「期限を…」と続ける文 (「#4 が終わりそうにないので期限を1週間延ばして」)。#4 の期日か目標の期限かを聞く。 */
function eitherDue(state: CoachState, reads: readonly Read[], today: string, related: readonly ServiceId[]): DueTalk | null {
  const r = reads[0];
  const m = r === undefined || reads.length !== 1 ? null : EITHER_DUE.exec(r.words);
  if (r === undefined || m === null) return null;
  const goal = asGoalDue(String(m[2]));
  // 「#4 が終わったので期限を1か月延ばして」: 済んだ報告と、目標の期限の頼み。
  const first = isOtherDone(String(m[1])) ? null : clearCommand(String(m[1]));
  if (first !== null) {
    const review = state.phase === 'review';
    const say = `#${r.id} ${first}`;
    const waits = `「${say}」は、${review ? '計画を確定した' : '期限を決めた'}後に話してください (まだ何も記録していません)。`;
    if (!works(state, goal, today)) {
      // 目標の期限は、聞くことになる。済んだ報告は先に記録し、「できなかった」は後で話してもらう。
      const done = review || first === 'できなかった' ? null : runSays(state, [say], today);
      const q = goalAsk(done?.state ?? withoutAsked(state), goal, today, related);
      if (q === null || (done === null && !review && first !== 'できなかった')) return null;
      return { turn: { ...q, text: [...(done === null ? [waits] : done.texts.map(firstPart)), notThis(q.text)].join('\n\n'), suggestions: [...new Set([...q.suggestions, ...(done?.chips ?? []).filter((c) => c.endsWith('取り消し'))])] }, mode: 'now' };
    }
    // 計画を作り直すと、原因を聞いた印が外れるので、「できなかった」は後に行う。
    const done = runSays(state, review ? [goal] : first === 'できなかった' ? [goal, say] : [say, goal], today);
    return done === null ? null : { turn: turn(done.state, [...(review ? [waits] : []), ...done.texts.map((v, i) => (i < done.texts.length - 1 ? firstPart(v) : v))].join('\n\n'), done.chips, related), mode: 'now' };
  }
  // 「目標の期限を…」と言っていれば、目標の期限だけの頼み。
  if (/^(?:目標|計画|全体|ゴール)の/u.test(String(m[2]))) {
    const t = otherTurn(withoutAsked(state), goal, today);
    return t === null ? null : { turn: t, mode: 'now' };
  }
  const ask = readAsk(goal, today);
  if (ask === null) return null;
  const says = [...taskDueSays([r.id], ask), ...taskDueSays([], ask)].filter((say) => works(state, say, today));
  if (says.length === 0) return { turn: moveTaskDue(state, r.id, unsure(ask), today, related), mode: ask.kind === 'ask' ? 'guard' : 'now' };
  const which = String(m[2]).startsWith('期限') ? `「期限」は、#${r.id} の期日のことですか？ 目標の期限のことですか？` : `延ばすのは、#${r.id} の期日ですか？ 目標の期限ですか？`;
  return { turn: oneByOne(state, `${which} まだ何も変えていません。`, says, related, [r.id]), mode: 'now' };
}
/** 先の番号の頼みを行ってから、終わりの番号の「期限を…」のことを聞く (「#4 は終わったけど、#5 が終わらないので期限を1か月延ばして」)。 */
function lastEither(state: CoachState, reads: readonly Read[], lead: string, today: string, related: readonly ServiceId[]): DueTalk | null {
  const last = reads[reads.length - 1];
  const before = reads.slice(0, -1);
  if (last === undefined || last.others.length > 0 || before.length === 0 || !isPlainLead(lead) || !before.every((r) => r.others.length === 1 && r.others[0] !== 'できなかった')) return null;
  const says = before.map((r) => sayOf(r, String(r.others[0])));
  const done = eitherDue(state, [last], today, related) === null ? null : state.phase === 'review' ? { state, texts: [notYet(says)], chips: [] } : runSays(state, says, today);
  const talk = done === null ? null : eitherDue(done.state, [last], today, related);
  return done === null || talk === null ? null : { turn: afterSays(done, talk.turn), mode: 'now' };
}
/** 済んだ報告の後ろの、ほかのタスクを延ばす頼み。 */
const OTHERS_LATER = new RegExp(`(?:残り|ほか|他|それ以外)(?:の(?:タスク|分|物|もの|作業))?(?:全部|すべて|全て)?(?:の(?:期日|予定|日程))?\\s*[をはも][^。]*(?:延ば|伸ば|のば|ずら|遅ら|${MOVE_NOUN})`, 'u');
/** 「#4 完了。残りのタスクを1週間延ばして」。完了を記録し、残りは番号で言ってもらう。 */
function restDue(state: CoachState, reads: readonly Read[], today: string, related: readonly ServiceId[]): DueTalk | null {
  const r = reads[0];
  if (r === undefined || reads.length !== 1 || r.others[0] !== '完了' || !OTHERS_LATER.test(r.words)) return null;
  const done = runSays(state, [`#${r.id} 完了`], today);
  const say = done === null ? null : taskDueSample(done.state, today);
  if (done === null || say === null) return null;
  return { turn: turn(done.state, `${String(done.texts[0]?.split('\n\n')[0])}\n\nほかのタスクの期日は、まだ変えていません。「${say}」のように、番号を付けて話してください。計画全体を延ばすなら「期限を延ばす: 1週間」です。`, [...done.chips, say], related), mode: 'now' };
}
/** いまの期日のままで進めてよいと読める、期日の話 (「期日を確認しました」「期日までに終わらせます」「期日が近いので」)。 */
const DUE_SETTLED = /確認|了解|承知|[分わ]か[っり]|決まって(?:い)?(?:る|ます)|決ま(?:った|りました)|決め(?:まし)?た|守[らるり]|間に合|どおり|通り|まで|大丈夫|問題な|ok|いい|良い|まま|近[いく]|迫|先(?:な|だ|です)/iu;
/** 「進めて」と言っていても、日を決め直したいと読める話 (「期日を見直したい」「期日が不安です」)。 */
const reopensDue = (v: string): boolean => /期日|期限|締め?切|〆切|納期|日付|日程/u.test(v) && (!DUE_SETTLED.test(v) || /直し|(?<!守り|わせ)たい/u.test(v));
/** 日や、ほかの事の後の話の中の「完了」「終わ」(「2月10日には終わりそうです」「入金が完了したらやる」)。そのタスクが済んだ報告ではない。 */
const isDoneLater = (v: string): boolean =>
  containsAny(v, DONE_MARKERS) && !containsAny(v, FAIL_MARKERS) && (SOME_DAY.test(v) || /後|あと|[てで]から|たら|次第|まで/u.test(v)) && ![...v.matchAll(REASON_END)].some((m) => isDoneReport(v.slice(0, m.index + m[0].length).replace(/[、,。\s]+$/u, '')));
/** 延ばす頼みの言葉が在るのに読み切れない文。ほかの読み (「終わり」「毎日やる」…) で計画を変えずに、日を聞く。計画の確認中は、期日の言葉が在れば聞く (「はい」を拾って確定しない)。 */
function unreadDue(state: CoachState, text: string, reads: readonly Read[], lead: string, go: boolean, today: string, related: readonly ServiceId[]): DueTalk | null {
  if (reads.some((r) => r.others.length > 0)) return null;
  // いまの日のままでよい話 (「#4 は延ばさないで」) と、「進めて」の前の予定 (「#4 は明日から始めるね。進めて」) に、日を聞かない。
  // 「進めて」と言っていれば、日を動かしたい・決め直したい話だけを聞く (「期日を確認しました。進めて」「期日までに終わらせます。進めて」では聞かない)。
  const settled = (r: Read): boolean => state.phase === 'review' && (r.keeps === true || KEEPS_ONLY.test(r.words) || (go && (STARTS_WORK.test(r.words) || (REASON_ONLY.test(r.words) && !wantsDay(r.words) && !reopensDue(r.words)))));
  const asksDue = (v: string): boolean => (state.phase !== 'review' ? UNREAD_ASK.test(v) || isDoneLater(v) : go ? UNREAD_ASK.test(v) || wantsDay(v) || reopensDue(v) || SOME_DAY.test(v) || /早め|短く/u.test(v) : DUE_TALK.test(v) || SOME_DAY.test(v));
  const unread = reads.find((r) => !settled(r) && asksDue(r.words) && !isDoneReport(r.words) && !OTHER_OBJECT.test(r.words) && !/目標|計画|全体/u.test(r.words));
  if (unread === undefined) return null;
  const other = UNREAD_ASK.test(unread.words) ? null : otherTurn(withoutAsked(state), text, today);
  if (state.phase === 'active' && other?.state != null && !changesPlan(state, other.state) && !(SOME_DAY.test(unread.words) && isDoneLater(unread.words))) return null;
  return { turn: moveTaskDue(state, unread.id, { kind: 'ask' }, today, related), mode: UNREAD_ASK.test(unread.words) && !OTHER_USE.test(lead) ? 'now' : 'guard' };
}

/** 期日の話をした印を付ける (`ids` は聞いたタスク。1 つに決まらないときは空)。 */
const askedState = (state: CoachState, mark: Partial<DueAsked> = {}): CoachState => ({ ...withoutAsked(state), dueFor: { ids: [], yes: null, later: false, ...mark } });
/** 何も変えずに、1 つずつ選べるボタンにする。 */
const oneByOne = (state: CoachState, why: string, buttons: readonly string[], related: readonly ServiceId[], ids: readonly number[] = []): CoachTurn =>
  turn(askedState(state, { ids, picks: buttons.slice(0, 6) }), `${why}\n下のボタンから 1 つ選べます。`, [...buttons.slice(0, 6), '全体を見せて'], related);
/** 読んだ頼みを、そのまま打てる言い方にする (`ids` が空なら目標の期限)。読めない日と、長さを言わない頼みは無し。 */
function taskDueSays(ids: readonly number[], ask: TaskDueAsk): readonly string[] {
  const who = ids.length === 0 ? '期限を' : `${numbers(ids)} の期日を`;
  if (ask.kind === 'to') return ask.day === null ? [] : [`${who}変える: ${ask.day}`];
  if (ask.kind === 'ask' || ask.kind === 'nth') return [];
  const by = `${who}延ばす: ${spokenLength(ask.length)}`;
  return ask.kind === 'which' ? [by, `${who}変える: ${ask.length}後`] : [by];
}
const numbers = (ids: readonly number[], joint = ' と '): string => ids.map((id) => `#${id}`).join(joint);

/** 選んでもらう言い方の指し方 (「1」「上」「今日から」「#4 の期日です」「目標の期限のほう」) と、それが指す言い方。 */
const PICK_NAMES: readonly (readonly [string, (say: string, i: number, last: number) => boolean])[] = [
  ['(?:1(?:番目?|つ目)?|上|最初|前者)', (_say, i) => i === 0],
  ['2(?:番目?|つ目)?', (_say, i) => i === 1],
  ['3(?:番目?|つ目)?', (_say, i) => i === 2],
  ['真ん中', (_say, i, last) => i === 1 && last === 2],
  ['(?:下|最後|後者)', (_say, i, last) => i === last],
  ['(?:いま|今|現在)の(?:期日|期限|日付?)', (say) => say.includes('延ばす')],
  ['(?:今日|本日)から', (say) => say.endsWith('後')],
  ['(?:目標|計画|全体|ゴール)(?:の(?:期限|期日))?', (say) => say.startsWith('期限')],
  ['タスク', (say) => say.startsWith('#')],
  ['(?:期日|日付)', (say) => say.includes(' の期日を')],
  ['完了', (say) => say.endsWith('完了')],
];
const PICK_END = '(?:(?:のほう|の方|のこと|から|で(?:いい)?|を|に|が(?:いい|良い))?\\s*(?:です|だよ|お願いします|(?:延ば|数え)(?:す|る|して|て)(?:ください)?|して(?:ください)?)?[、,。\\s]*)$';
/** 「どこから延ばしますか？」への「元の期日から」「前の期日です」。 */
const FROM_WHICH = new RegExp(`^(?:元|もと|最初|当初|(?:ひとつ|1つ)?前)の(?:期日|期限|日付?)${PICK_END}`, 'u');
/** 選んでもらう問いへの答えが指す言い方 (1 つに決まらなければ undefined)。「#4」「#4 の期日です」は、その番号の言い方。 */
function pickOf(picks: readonly string[], v: string): string | undefined {
  const id = new RegExp(`^#\\s*([0-9]+)(?:\\s*の?(?:期日|期限|タスク))?${PICK_END}`, 'u').exec(v)?.[1];
  const hits = picks.filter((say, i) => (id === undefined ? PICK_NAMES.some(([name, is]) => is(say, i, picks.length - 1) && new RegExp(`^${name}${PICK_END}`, 'u').test(v)) : say.startsWith(`#${id} `)));
  return hits.length === 1 ? hits[0] : undefined;
}
/**
 * 番号の前の日の言葉が、文を切らずに番号の話へ続く形 (「できたら今日中に#5やりたい」「明日 #5 完了」「明日までに、#5 を終わらせたい」) (2026-12-28)。
 * 日の言葉は、後ろの番号の話に掛かる —— 聞いたままのタスクへの答えではない。直す前は、聞いていたタスク (#4) の期日を、その日に変えていた。
 * 読点で切った形 (「明日、#5 は完了」「明日に、#5 は完了」)・文を切った形 (「明日。#5 は完了」)・述べ終えた形 (「明日にして #5 は完了」「明日です #5 は完了」)・
 * 返事の言葉 (「それで #5 も延ばして」) は、今までどおり答えとして読む。「…までに、」だけは、読点が在っても後ろに掛かる (締め切りの言い方)。
 */
const HANGING_LEAD = /まで(?:に)?[、,]\s*$|(?:[0-9日週月年後間末頭中内曜旬朝昼夜頃]|に|で|から|の|ごろ|くらい|ぐらい|あした|あす|あさって)\s*$/u;
/** 聞いたことへの答えの後ろに、別の番号の頼みが続く文 (「はい。#5 も1週間延ばして」「元に戻して、#5 は完了」)。どちらも行う。当たらなければ null。 */
function answerFirst(state: CoachState, lead: string, rest: string, today: string, related: readonly ServiceId[]): DueTalk | null {
  const about = state.dueFor?.ids ?? (state.dueMoved ?? []).map((m) => m.id);
  const others = taskIdsIn(rest);
  if (others.some((id) => about.includes(id)) || (TASK_LEAD.test(lead) && state.dueFor?.yes == null)) return null;
  const said = lead.replace(/[、,。\s]+$/u, '');
  if (HANGING_LEAD.test(lead) && !YES_ONLY.test(plainAsk(said)) && !NO_ONLY.test(plainAsk(said))) return null;
  const own = askedDueTalk(state, said, today, related)?.turn;
  if (own === undefined || own.state === null) return null;
  const moves = changesPlan(state, own.state);
  const next = stepTurn(withoutAsked(moves ? own.state : state), rest, today);
  if (next === null) return { turn: { ...own, text: `${own.text}${unreadNote(others.map((id) => `#${id}`))}` }, mode: 'now' };
  if (next.state === null) return null;
  // 日を聞き直すなら、続く頼みを先にして、問いを最後に置く。
  const last = moves ? next : askedDueTalk({ ...withoutAsked(next.state), ...(state.dueFor === undefined ? {} : { dueFor: state.dueFor }), ...(state.dueMoved === undefined ? {} : { dueMoved: state.dueMoved }) }, said, today, related)?.turn;
  if (last === undefined) return null;
  return { turn: { ...last, text: `${String((moves ? own : next).text.split('\n\n')[0])}\n\n${last.text}` }, mode: 'now' };
}

/** 番号を言わない発話を、期日を聞いたばかりのタスク (「#4 の期日をいつにしますか？」)・動かしたばかりのタスク・できなかった原因を聞いたばかりのタスクへの返事として読む。 */
function askedDueTalk(state: CoachState, t: string, today: string, related: readonly ServiceId[]): DueTalk | null {
  const moved = state.dueMoved ?? [];
  // できなかった原因を聞いたままなら、「忙しいので1週間延ばして」は、割る頼みではなくそのタスクの日の話。
  const pending = state.dueFor === undefined && moved.length === 0 && state.splitFor !== undefined && parseSplitCause(t) !== null ? { ids: [state.splitFor], yes: null, later: true, cause: true as const } : undefined;
  const asked: DueAsked | undefined = state.dueFor ?? pending;
  if (asked === undefined && moved.length === 0) return null;
  const spoken = plainAsk(t);
  const v = spoken.replace(ANSWER_LEAD, '').replace(new RegExp(`^${BOTH}`, 'u'), '');
  if (t.length > 80 || GOAL_HEAD.test(v) || OTHER_PROMPT.test(v)) return null;
  const now = (reply: CoachTurn): DueTalk => ({ turn: reply, mode: 'now' });
  const all = (ids: readonly number[], ask: TaskDueAsk): CoachTurn => dueTurn(state, ids.map((id) => ({ id, ask })), today, related);
  const cause = asked?.cause === true;
  if (!cause && (YES_ONLY.test(spoken) || (v !== spoken && YES_ONLY.test(v)))) {
    // 「…にするなら「#4 の期日を変える: …」と話してください」への「はい」。言い方が 1 つでなければ、日を聞く。
    if (asked?.yes != null) return now(stepTurn(withoutAsked(state), asked.yes, today) ?? all(asked.ids, { kind: 'ask' }));
    if (asked !== undefined && asked.ids.length > 0) return now(all(asked.ids, { kind: 'ask' }));
    // いくつかから選ぶ問いへの「はい」は、どれのことかが決まらない (直す前は、コーチが応えなかった)。
    if (state.phase === 'active' && asked?.picks !== undefined && asked.picks.length > 1) return now(turn(state, 'どれにするかが決まらないので、まだ何も変えていません。下のボタンから 1 つ選んでください。', [...asked.picks, ...afterMove(state)], related));
    // 期日の話への「はい」「了解」を、計画の確定と取らない (「延ばしてください」は、「はい」ではなく頼み)。
    return state.phase === 'review' && !/変え|[ばらか]して/u.test(spoken) ? now(turn(withoutAsked(state), REVIEW_ASK, REVIEW_CHIPS, related)) : null;
  }
  if (!cause && asked !== undefined && asked.ids.length > 0 && NO_ONLY.test(spoken)) {
    const again = asked.yes === null ? '' : `変えるときは「${asked.yes}」と話してください。`;
    const split = state.splitFor === undefined ? '' : `#${state.splitFor} を割るのもやめました。`;
    return now(turn(state.splitFor === undefined ? withoutAsked(state) : withoutPending(state), `${numbers(asked.ids)} の期日は変えていません。${split}${again}`, [...(asked.yes === null ? [] : [asked.yes]), ...afterMove(state)], related));
  }
  // 番号を聞いていない問い (「はい」で行う言い方・選ぶ言い方・目標の期限) への「いいえ」(2026-12-26。直す前は、コーチが応えなかった)。
  // 原因の問い (「やめておく」は、割るのをやめる返事)・外した直後・計画の確認中は、今までどおり。
  if (!cause && state.phase === 'active' && asked !== undefined && asked.gone === undefined && NO_ONLY.test(spoken)) {
    return now(turn(withoutAsked(state), `そのままにします。何も変えていません。${asked.yes === null ? '' : `変えるときは「${asked.yes}」と話してください。`}`, [...(asked.yes === null ? [] : [asked.yes]), ...afterMove(state)], related));
  }
  if (asked?.picks !== undefined && asked.picks.length > 1 && v === '' && !cause) return now({ ...turn(state, '両方を 1 度には変えられません。どちらか 1 つを選んでください。まだ何も変えていません。', [...asked.picks, '全体を見せて'], related) });
  if (moved.length > 0 && asked === undefined && NOT_MOVED.test(v)) {
    // 「両方延ばさないで」と言われて、動かしたばかりの物が 1 つなら、もう 1 つがどれか決まらない。
    const sample = moved.length > 1 || !TWO_OF_THEM.test(spoken) ? null : taskDueSample(state, today);
    if (sample !== null) return now(turn(state, `どのタスクのことか決まらないので、まだ何も変えていません。「${sample}」のように、番号を付けて話してください。`, [sample, '全体を見せて'], related));
    return now(dueTurn(state, moved.map((m) => dropMove(state, m, v)), today, related));
  }
  if (moved.length > 0 && (MOVE_BACK.test(spoken) || (asked === undefined && state.splitFor === undefined && TAKE_BACK.test(spoken)))) return now(dueTurn(state, moved.map((m) => moveBack(m, spoken)), today, related));
  const redo = moved.length > 0 && REDO.test(spoken);
  const corrected = moved.length > 0 && asked === undefined && NEW_DAY.test(v) ? readSaid(`期日は${v.replace(/^でも[、,\s]*/u, '')}`, today) : NOTHING_SAID;
  const more = redo || (moved.length > 0 && /^(?:もう|さらに|あと|もっと|(?:期日|締め?切り?|〆切り?|納期))/u.test(v)) || (corrected.plain && (corrected.asks[0]?.kind === 'to' || corrected.asks[0]?.kind === 'nth'));
  const old = moved.length === 0 ? undefined : (FROM_OLD.exec(v)?.[1] ?? (FROM_WHICH.test(v) ? asked?.by : undefined));
  const ids = asked !== undefined && asked.ids.length > 0 ? asked.ids : more || old !== undefined ? moved.map((m) => m.id) : [];
  if (ids.length === 0) return null;
  if (old !== undefined) return now(dueTurn(state, ids.map((id) => fromOld(id, moved.find((m) => m.id === id), v, old)), today, related));
  // 「何月の 20 日にしますか？」に「2月」。
  const month = asked?.nth === undefined ? null : /^(?:([0-9]{1,2})月?|(今月|来月|再来月))(?:の|で|に|です|がいい|[、,。\s])*$/u.exec(v);
  if (month !== null) return now(all(ids, readTaskDay(`${month[2] ?? `${String(month[1])}月`}${String(asked?.nth)}日`, asked?.later === true, today) ?? { kind: 'ask' }));
  const read = readSaid(cause || TASK_DUE_WORD.test(v) ? v : `期日は${v.replace(/^(?:やっぱり?|でも)[、,\s]*/u, '')}`, today);
  const said = read.asks.length === 1 && read.others.length === 0 ? read.asks[0] : undefined;
  const one = said?.kind === 'nth' ? { ...said, later: asked?.later === true } : said;
  // できなかった原因の答えに、予定が続くだけなら (「時間が取れなかった。明日やる」)、原因を先に読む。
  const chip = CAUSE_CHIPS.includes(tokensOf(t)[0]?.text ?? '') && !DUE_TALK.test(t);
  if (cause && (one === undefined || (parseSplitCause(t) !== null && (chip || !isFirm(one))))) return null;
  if (one === undefined) return asked === undefined || cause ? null : unreadAnswer(state, asked, spoken, v, today, all);
  const again = redo ? redoTurn(state, ids.map((id) => ({ id, ask: one })), today, related) : null;
  if (again !== null) return now(again);
  // 確かめた日を、そのまま言い直した返事 (「はい、明日にして」)。
  if (asked?.yes != null && isDecided(one) && taskDueSays(ids, one)[0] === asked.yes) return now(stepTurn(withoutAsked(state), asked.yes, today) ?? all(ids, one));
  return now(all(ids, answerOf(state, ids, asked?.later === true && !cause, one, read.plain)));
}
/** 聞いた日への答えを、行う形にする。「延ばしたい」と言った後の、いまの期日より早い日は確かめる (「1週間後」なら、いまの期日からとも読めるので選んでもらう)。 */
function answerOf(state: CoachState, ids: readonly number[], later: boolean, ask: TaskDueAsk, plain: boolean): TaskDueAsk {
  const sooner = later && ask.kind === 'to' && ask.day !== null && ids.some((id) => String(ask.day) < (dueOfTask(state, id) ?? ''));
  if (sooner && ask.after !== undefined) return { kind: 'which', length: ask.after };
  return plain && !sooner ? ask : unsure(ask);
}
/** 「いつにしますか？」への、日として読み切れない返事 (「5日あれば終わりそう」「忙しくて終わらなかったので」)。ほかのタスクを完了にしたり割ったりせずに、日を確かめる。 */
function unreadAnswer(state: CoachState, asked: DueAsked, spoken: string, v: string, today: string, all: (ids: readonly number[], ask: TaskDueAsk) => CoachTurn): DueTalk | null {
  // 「3月15日で進めてください」は、その日にする頼み。「このままで進めて」は、計画の確定。
  const go = /^(.{2,20}?)\s*(?:に|で(?:\s*(?:いい|良い|ok|大丈夫)(?:です)?(?:ので|から|んで)?)?)[、,。\s]*進めて(?:ください|下さい|もらえますか)?$/u.exec(v)?.[1];
  const ahead = go === undefined ? undefined : readSaid(`期日は${go}`, today).asks[0];
  if (ahead !== undefined) return { turn: all(asked.ids, answerOf(state, asked.ids, asked.later, ahead, true)), mode: 'now' };
  // 「5完了」は、ほかの番号の報告。
  if (/[0-9]\s*番|やり直|^[0-9]{1,3}\s*[はもを]?\s*(?:完了|終わ(?!ら|り(?:ま|そ))|でき(?!な|ま)|済)/u.test(v) || GO_AHEAD.test(v)) return null;
  const about = ABOUT_LENGTH.exec(v)?.[1];
  if (about !== undefined) return { turn: all(asked.ids, { kind: 'which', length: about }), mode: 'now' };
  const by = /^(.{2,12}?)(?:なら|には|までに(?:は)?|だったら|頃|ごろ|の?(?:朝|昼|夕方|夜|午前|午後)(?:に|で|です)?$)/u.exec(v)?.[1];
  const day = by === undefined ? null : readTaskDay(by, asked.later, today);
  if (day !== null) return { turn: all(asked.ids, unsure(day)), mode: 'now' };
  return containsAny(spoken, [...DONE_MARKERS, ...FAIL_MARKERS]) || (state.phase === 'review' && saysOk(spoken)) ? { turn: all(asked.ids, { kind: 'ask' }), mode: 'now' } : null;
}
/** 動かした期日を、元の日へ戻す頼み (期日が無かった物は、日を聞く)。 */
function moveBack(m: DueMoved, v: string): TaskAsk {
  const day = oldDay(m, v);
  return { id: m.id, ask: day === null ? { kind: 'ask' } : { kind: 'to', day, later: false, sure: true } };
}

/** 期日の頼みを行う。いくつも在れば、どれも決まっているときだけまとめて動かし、同じ問いならまとめて聞く。 */
function dueTurn(state: CoachState, asks: readonly TaskAsk[], today: string, related: readonly ServiceId[]): CoachTurn {
  const first = asks[0] as TaskAsk;
  if (asks.length === 1) return moveTaskDue(state, first.id, first.ask, today, related);
  if (asks.every(({ ask }) => isDecided(ask))) return moveTogether(state, asks, today, related);
  const ids = asks.map((a) => a.id);
  const { ask } = first;
  const same = asks.every((a) => JSON.stringify(a.ask) === JSON.stringify(ask));
  const open = ask.kind === 'ask' || ask.kind === 'nth' || (ask.kind === 'to' && ask.day === null);
  const ways = !same ? [] : open ? DUE_LENGTHS.flatMap((length) => groupSays(state, ids, { kind: 'which', length }, today, isLater(ask))) : groupSays(state, ids, ask, today);
  // 「ずらして」のうち、いまの期日より早くなる言い方しか残らないなら、1 つずつのわけを言う。
  const says = ways.length === 1 && isLater(ask) ? ways.filter((v) => movesAll(state, v, ids, today, true)) : ways;
  if (says.length === 0) {
    const one = asks.find((a) => !isDecided(a.ask)) ?? first;
    const rest = asks.filter((a) => a.id !== one.id);
    return withRest(moveTaskDue(state, one.id, one.ask, today, related), rest.map((a) => a.id), rest.flatMap((a) => (isDecided(a.ask) ? taskDueSays([a.id], a.ask).filter((say) => movesAll(state, say, [a.id], today)) : [])));
  }
  const who = numbers(ids);
  const shown = open ? laterFirst(says) : says;
  const mark = { ids, later: isLater(ask), yes: !open && says.length === 1 ? String(says[0]) : null, ...(says.length > 1 && !open ? { picks: says } : {}) };
  const text = open
    ? `${ask.kind === 'ask' ? '' : '新しい期日を日付として読めませんでした。'}${who} の期日をいつにしますか？ 「${String(shown[0])}」のように教えてください。まだ何も変えていません。`
    : `${who} の期日は、まだ変えていません。こう話すと変わります。\n${says.map((v) => `・${says.length > 1 ? (v.includes('延ばす') ? 'いまの期日から延ばす: ' : '今日から数える: ') : ''}「${v}」${!isLater(ask) || movesAll(state, v, ids, today, true) ? '' : ' (いまの期日より早い日になる物が在ります)'}`).join('\n')}`;
  return turn(askedState(state, mark), text, [...shown.slice(0, 3), '全体を見せて'], related);
}
/** 延ばす言い方が在れば、それだけ (今日から数える言い方は、延ばせないときだけ)。 */
const laterFirst = (says: readonly string[]): readonly string[] => {
  const by = says.filter((v) => v.includes('延ばす'));
  return by.length > 0 ? by : says;
};
const withRest = (t: CoachTurn, rest: readonly number[], says: readonly string[] = []): CoachTurn => ({
  ...t,
  text: `${t.text}\n(${numbers(rest, '・')} も、まだ変えていません)`,
  suggestions: [...new Set([...t.suggestions.filter((v) => says.length === 0 || v !== '全体を見せて'), ...says, ...(says.length === 0 ? [] : ['全体を見せて'])])],
});
/** 期日を動かす頼みを、まとめて行う。1 つでも動かせない物が在れば、何も変えずにそのわけを言う。 */
function moveTogether(state: CoachState, asks: readonly TaskAsk[], today: string, related: readonly ServiceId[]): CoachTurn {
  let next = state;
  for (const { id, ask } of asks) {
    if (ask.kind === 'to' && dueOfTask(next, id) === ask.day) continue; // もうその日
    const t = moveTaskDue(next, id, ask, today, related);
    if (t.state === null || dueOfTask(t.state, id) === dueOfTask(next, id)) {
      const can = asks.flatMap((a) => taskDueSays([a.id], a.ask).filter((say) => movesAll(state, say, [a.id], today)));
      if (can.length > 0) return oneByOne(state, `まとめては動かせないので、まだ何も変えていません。\n${t.text}`, can, related);
      const ids = asks.map((a) => a.id);
      const [length, ...lengths] = [...new Set(asks.map((a) => (a.ask.kind === 'by' ? a.ask.length : '')))];
      const again = lengths.length > 0 || length === undefined || length === '' ? undefined : groupSays(state, ids, { kind: 'which', length }, today, true)[0];
      const rest = withRest(t, ids.filter((v) => v !== id));
      if (again === undefined) return rest;
      return turn(askedState(state, { ids, later: true, yes: again }), `${String(t.text.split('\n')[0])}\n${numbers(ids)} は、まだどれも変えていません。まとめて動かすなら「${again}」と話してください。`, [again, '全体を見せて'], related);
    }
    next = t.state;
  }
  const at = (s: CoachState, id: number): GoalNode | undefined => s.nodes.find((n) => n.id === id);
  const moved = asks.flatMap(({ id }): DueMoved[] => (dueOfTask(next, id) === dueOfTask(state, id) ? [] : [movedMark(state, id, at(state, id)?.due ?? null, at(next, id)?.due ?? null)]));
  if (moved.length === 0) return turn(askedState(state), `${numbers(asks.map((a) => a.id))} の期日は、どれもいまと同じです。変えていません。`, afterMove(state), related);
  const rows = asks.map(({ id }) => `・#${id} 「${at(state, id)?.title ?? ''}」 ${at(state, id)?.due ?? '期日なし'}${dueOfTask(next, id) === dueOfTask(state, id) ? ' (いまと同じ)' : ` → ${at(next, id)?.due ?? '期日なし'}`}`);
  const old = at(state, moved[0]?.id ?? 0)?.due ?? null;
  const same = old !== null && moved.length <= 5 && moved.every(({ id }) => taskDueFits(state, old, today, at(next, id)) && dueOfTask(state, id) === old);
  return turn(
    { ...withoutAsked(next), dueMoved: moved },
    `📆 ${moved.length} 件の期日を変えました (ほかのタスクの期日は変えていません)。\n${rows.join('\n')}${stillReview(state)}`,
    [...afterMove(state), ...(same ? [`${numbers(moved.map(({ id }) => id))} の期日を変える: ${old}`] : [])],
    related,
  );
}
const afterMove = (state: CoachState): readonly string[] => (state.phase === 'review' ? REVIEW_CHIPS : ['今日の予定', '全体を見せて']);
/** 動かしたばかりの期日への言い直し (「やっぱり3日延ばして」)。元の期日からとも、いまの期日からとも読めるので、選んでもらう (できる物が 1 つなら、それを確かめる)。言い直しでなければ null。 */
function redoTurn(state: CoachState, asks: readonly TaskAsk[], today: string, related: readonly ServiceId[]): CoachTurn | null {
  const ids = asks.map((a) => a.id);
  const [length, ...lengths] = [...new Set(asks.map(({ ask }) => (ask.kind === 'by' ? ask.length : ask.kind === 'to' ? ask.after : undefined)))];
  const olds = ids.map((id) => (state.dueMoved ?? []).find((m) => m.id === id));
  const [from, ...froms] = [...new Set(olds.map((m) => m?.from ?? null))];
  if (length === undefined || lengths.length > 0 || from === undefined || from === null || froms.includes(null)) return null;
  const origins = olds.map((m) => (m === undefined ? null : firstDay(m)));
  // 元の期日へ戻した後の言い直しは、いまの期日 (元の期日) から。
  if (ids.every((id, i) => origins[i] === dueOfTask(state, id))) return null;
  const [first, ...firsts] = [...new Set(origins)];
  const now = [...new Set(ids.map((id) => dueOfTask(state, id)))].join('・');
  const from2 = first == null || firsts.length > 0 || first === from ? [] : [{ day: first, name: '元の期日' }];
  const ways = [
    // 元の期日がそろっていない物は、1 つの日では言えない。
    ...[...from2, ...(froms.length > 0 ? [] : [{ day: from, name: first === from && firsts.length === 0 ? '元の期日' : 'ひとつ前の期日' }])].map(({ day, name }) => ({ how: `${name} (${day}) から`, say: `${numbers(ids)} の期日を変える: ${String(extendedDay(day, length))}` })),
    { how: `いまの期日 (${now}) から`, say: `${numbers(ids)} の期日を延ばす: ${spokenLength(length)}` },
  ].filter((w) => movesAll(state, w.say, ids, today));
  if (ways.length === 0) return null;
  const says = ways.map((w) => w.say);
  return turn(
    // 「元の期日から5日延ばして」「元に戻して」と答えても読めるように、動かした印も残す。
    { ...askedState(state, { ids, picks: says, by: length, yes: says.length === 1 ? String(says[0]) : null }), ...(state.dueMoved === undefined ? {} : { dueMoved: state.dueMoved }) },
    `${numbers(ids)} の期日は、${[from, ...froms].join('・')} から ${now} に動かしたばかりです。${says.length > 1 ? `${says.length > 2 ? 'どこ' : 'どちら'}から ${length}延ばしますか？ まだ変えていません。` : 'まだ変えていません。こう話すと変わります。'}\n${ways.map((w) => `・${w.how}: 「${w.say}」`).join('\n')}`,
    [...says, '全体を見せて'],
    related,
  );
}
/** これから来る `nth` 日を、近い順に。 */
const nextDays = (nth: number, from: string): readonly string[] =>
  [0, 1, 2, 3].flatMap((i) => {
    const month = Number(from.slice(5, 7)) - 1 + i;
    const day = isoOf(Number(from.slice(0, 4)) + Math.floor(month / 12), String((month % 12) + 1), String(nth));
    return day === null || day <= from ? [] : [day];
  });

/** タスク `id` の期日を、読んだ頼みのとおりに動かす。決まらない・できないなら、変えずにわけと通る言い方を返す。 */
function moveTaskDue(state: CoachState, id: number, ask: TaskDueAsk, today: string, related: readonly ServiceId[]): CoachTurn {
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return turn(askedState(state), `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  if (node.done) return turn(askedState(state), `#${id} はすでに完了しているので、期日は変えません。もう一度やるなら、先に「#${id} 取り消し」と話してください。`, [`#${id} 取り消し`, ...afterMove(state)], related);
  if (isHabit(node)) return turn(askedState(state), `#${id} は習慣なので、期日は使いません (${cycleLabel(node.repeat as HabitCycle)}の予定に出ます)。日を決めて 1 度だけやるなら、先に「#${id} 習慣をやめる」と話してください。`, ['全体を見せて', `#${id} 習慣をやめる`], related);
  const name = `#${id} 「${node.title}」`;
  const now = `いまは ${node.due ?? '期日なし'}`;
  const goalDue = periodEnd(state);
  // 聞き返した後の、番号を言わない答え (「1週間後」) は、このタスクの話として読む。
  const back = (reply: string, chips: readonly string[], mark: Partial<DueAsked> = {}): CoachTurn =>
    turn(askedState(state.splitFor === id ? withoutPending(state) : state, { ids: [id], later: isLater(ask), ...mark }), reply, [...new Set([...chips, '全体を見せて'])], related);
  const kept = `${name}の期日は変えていません (${now})。`;
  /** 目標の期限が手前に在って、これより後の日が残っていない。 */
  const noRoom = (): CoachTurn =>
    back(`${kept}目標の期限 ${String(goalDue)} ${goalDue !== null && goalDue < today ? 'を過ぎているので、先に目標の期限を決め直してください' : 'より後の日にはできません。延ばすなら、先に目標の期限を延ばしてください'} (計画全体の日付が変わります)。`, extendChips(state, goalDue, today));
  const later = laterWays(state, node, today);
  if (ask.kind === 'ask') {
    const ways = laterWays(state, node, today, ['3日', '1週間', '1か月']);
    const says = (ways.length > 0 ? ways : later).map((w) => w.say);
    return says.length === 0 ? noRoom() : back(`${name}の期日 (${now}) をいつにしますか？ 「${String(says[0])}」のように教えてください。`, says);
  }
  if (ask.kind === 'nth') {
    // 延ばす頼みなら、いまの期日より後の日だけ。
    const open = (from: string): readonly string[] => nextDays(ask.nth, from).filter((d) => d !== node.due && taskDueFits(state, d, today, node));
    const after = node.due !== null && node.due > today ? open(node.due) : [];
    const days = [...new Set(ask.later && after.length > 0 ? after.slice(0, 3) : [...open(today).slice(0, 2), ...after.slice(0, 1)])].sort();
    const by = ask.orLength ? taskDueWays(state, node, `${ask.nth}日`, today).find((w) => !w.fromToday) : undefined;
    const says = [...(by === undefined ? [] : [by.say]), ...days.map((d) => `#${id} の期日を変える: ${d}`)];
    const long = by === undefined ? '' : `${ask.nth} 日間延ばすなら「${by.say}」です (${by.due} になります)。`;
    if (says.length > 0) return back(`${name}の期日は、まだ変えていません (${now})。${days.length === 0 ? '' : `何月の ${ask.nth} 日にしますか？ 「${String(says[says.length - days.length])}」のように教えてください。`}${long}`, says, { nth: ask.nth });
  }
  if (ask.kind === 'which' || ask.kind === 'maybe') {
    const ways = taskDueWays(state, node, ask.length, today).filter((w) => ask.kind === 'which' || !w.fromToday);
    if (ways.length > 0) {
      const lines = ways.map((w) => `・${w.fromToday ? '今日から数える' : 'いまの期日から延ばす'}: 「${w.say}」 → ${w.due}${node.due !== null && w.due < node.due ? ' (いまの期日より早い日)' : ''}`).join('\n');
      // いまの期日から延ばすと目標の期限を越えるなら、そのわけと、先に話す言い方も出す。
      const far = node.due === null || !ways.every((w) => w.fromToday) ? null : extendedDay(node.due, ask.length);
      const over = far !== null && goalDue !== null && far > goalDue && dueRefusal(far, today) === null ? far : null;
      const why = over === null ? '' : `\n(いまの期日から${ask.length}延ばすと ${over} で、目標の期限 ${String(goalDue)} より先です。${goalFirst(id, over)})`;
      return back(`${name}の期日は、まだ変えていません (${now})。こう話すと変わります。\n${lines}${why}`, [...(over === null ? [] : [`期限を変える: ${over}`]), ...ways.map((w) => w.say)], {
        yes: ways.length === 1 && over === null ? String(ways[0]?.say) : null,
        ...(ways.length > 1 ? { picks: ways.map((w) => w.say) } : {}),
        ...(over === null ? {} : { then: { id, due: over } }),
      });
    }
  }
  let due: string | null;
  let how = '';
  if (ask.kind === 'to' || ask.kind === 'nth') {
    due = ask.kind === 'to' ? ask.day : null;
    if (due === null) {
      const ways = (ask.kind === 'to' && ask.later) || later.length > 0 ? later : DUE_LENGTHS.flatMap((l) => taskDueWays(state, node, l, today));
      const way = ways[0];
      if (way === undefined) return noRoom();
      return back(`${name}の新しい期日を日付として読めませんでした。「#${id} の期日を変える: ${way.due}」のような日付か、「${way.say}」のような長さで話してください。期日は変えていません (${now})。`, ways.slice(0, 2).map((w) => w.say));
    }
  } else {
    const example = later[0] === undefined ? '' : `「${later[0].say}」のように教えてください。`;
    if (node.due === null) return back(`${name}には期日が無いので、延ばした日を出せません。${example}`, later.slice(0, 2).map((w) => w.say));
    due = extendedDay(node.due, ask.length);
    if (due === null) return back(`「${ask.length}」を延ばす長さとして読めませんでした。${example}期日は変えていません (${now})。`, later.slice(0, 2).map((w) => w.say));
    how = `いまの期日 ${node.due} から ${ask.length}延ばすと ${due} です。`;
  }
  if (!taskDueFits(state, due, today, node)) {
    if (goalDue !== null && goalDue < today) return noRoom();
    const refusal = dueRefusal(due, today);
    if (refusal === null) {
      const near = later.filter((w) => w.due < String(due)).slice(0, 2).map((w) => w.say);
      return back(`${kept}${how}${due} は目標の期限 ${String(goalDue)} より先です。${goalFirst(id, due)}`, [`期限を変える: ${due}`, ...near], { then: { id, due } });
    }
    // 期日をだいぶ過ぎた物は、延ばしてもまだ過ぎている。今日から数えて通るなら、その言い方を出す。
    const again = ask.kind === 'to' || ask.kind === 'nth' || due >= today ? undefined : taskDueWays(state, node, ask.length, today).find((w) => w.fromToday);
    return again === undefined
      ? back(`${kept}${how}${refusal}`, later.slice(0, 2).map((w) => w.say))
      : back(`${kept}${how}${refusal}\n今日から数えるなら「${again.say}」と話してください (${again.due} になります)。`, [again.say], { yes: again.say });
  }
  if (due === node.due) return turn(askedState(state), `${name}の期日は、いまと同じ ${due} です。変えていません。`, afterMove(state), related);
  const exact = `#${id} の期日を変える: ${due}`;
  if (ask.kind === 'to' && ask.later && node.due !== null && due < node.due) return back(`「延ばす」と言われましたが、${due} はいまの期日 ${node.due} より早い日なので、変えていません。早めるなら「${exact}」と話してください。`, [exact, ...later.slice(0, 2).map((w) => w.say)]);
  if (!isDecided(ask)) return back(`${name}の期日は、まだ変えていません (${now})。${due} にするなら「${exact}」と話してください。`, [exact], { yes: exact });
  return movedTask(state, node, due, today, related);
}
/** 目標の期限より先の日にするときの、話す順番。 */
const goalFirst = (id: number, due: string): string => `${due} にするなら、先に「期限を変える: ${due}」と話し (計画全体の日付が変わります)、その後で「#${id} の期日を変える: ${due}」と話してください。`;

/** 計画の確認中なら、確定がまだだと添える。 */
const stillReview = (state: CoachState): string => (state.phase === 'review' ? `\n\n${GO_ASK}答えてください。` : '');

/** 期日を動かした後の返事 (元の日へ戻すボタンつき)。動かした印は、段階の期日と同じ日へ戻せば外す。 */
function movedTask(state: CoachState, node: GoalNode, due: string, today: string, related: readonly ServiceId[]): CoachTurn {
  const stage = state.nodes.find((n) => n.id === node.parent);
  const note = stage !== undefined && stage.due !== null && due > stage.due ? `\n(段階「${stage.title}」の期日 ${stage.due} より後になります。ほかのタスクの期日は変えていません)` : '';
  const back = node.due === null || !taskDueFits(state, node.due, today, { ...node, due }) ? [] : [`#${node.id} の期日を変える: ${node.due}`];
  const base: CoachState = { ...(state.splitFor === node.id ? withoutPending(state) : withoutAsked(state)), dueMoved: [movedMark(state, node.id, node.due, due)] };
  const moved: GoalNode = stage?.due === due ? { ...withoutOwnDue(node), due } : { ...node, due, ownDue: true };
  return turn(
    { ...base, nodes: state.nodes.map((n) => (n.id === node.id ? moved : n)) },
    `📆 #${node.id} 「${node.title}」の期日を ${node.due ?? '期日なし'} から ${due} に変えました。${note}${stillReview(state)}`,
    [...afterMove(state), ...back],
    related,
  );
}

/** 優先度をまだその向きへ動かせるタスク (未完了のふつうのタスクを先に、無ければ習慣)。言い方の例は、そのまま打って通じる物だけにする。 */
const movable = (state: CoachState, delta: 1 | -1): GoalNode | undefined =>
  [...openTasks(state.nodes), ...state.nodes.filter((n) => n.kind === 'task' && isHabit(n))].find((n) => Math.abs(priorityOf(n) + delta) <= MAX_PRIORITY);
/** 習慣にできるタスクが無いときの文。 */
const noOpenTask = (state: CoachState): string => (state.nodes.some(isHabit) ? '習慣のほかに、未完了のタスクはありません。' : '未完了のタスクがありません。');
const NO_HABIT = '習慣にしたタスクはありません。';
const HABIT_LIMIT = `習慣は ${MAX_HABITS} 件までです (毎日の時間を習慣が占めないため)。不要な習慣を「#番号 習慣をやめる」で外してください。`;
const habitsFull = (state: CoachState): boolean => state.nodes.filter((n) => n.repeat !== undefined).length >= MAX_HABITS;

/** 優先度の上げ下げ (`#番号` 必須)。幅は ±MAX_PRIORITY。 */
function priorityTurn(state: CoachState, id: number | null, delta: 1 | -1, related: readonly ServiceId[]): CoachTurn {
  if (id === null) {
    const e = movable(state, delta);
    return turn(state, e === undefined ? '優先度を変えられる未完了のタスクがありません。' : `番号を付けて教えてください。例: 「#${e.id} 優先度を${delta > 0 ? '上げ' : '下げ'}て」(番号は「全体を見せて」で分かります)`, ['全体を見せて'], related);
  }
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return turn(state, `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  if (node.done) return turn(state, `#${id} はすでに完了しているので、優先度は変えません。`, ['今日の予定'], related);
  const next = priorityOf(node) + delta;
  if (Math.abs(next) > MAX_PRIORITY) return turn(state, `#${id} はすでに${delta > 0 ? '最上位' : '最下位'}です (幅は ±${MAX_PRIORITY})。`, ['今日の予定'], related);
  const nodes = state.nodes.map((n) => {
    if (n.id !== id) return n;
    const { priority: _drop, ...rest } = n;
    return next === 0 ? rest : { ...rest, priority: next };
  });
  return turn({ ...state, nodes }, `#${id} 「${node.title}」の優先度を${delta > 0 ? '上げ' : '下げ'}ました (${next > 0 ? '+' : ''}${next})。今日の予定では、優先度の高い物が期日より先に並びます。`, ['今日の予定', '全体を見せて'], related);
}

const cycleLabel = (c: HabitCycle): string => (c === 'weekly' ? '毎週' : '毎日');

/** 習慣にする / やめる (`#番号` 必須)。習慣は終わらず、周期が来るとまた予定へ戻る。 */
function habitTurn(state: CoachState, id: number | null, say: string | null, related: readonly ServiceId[]): CoachTurn {
  const on = say !== '習慣をやめる';
  if (id === null) {
    if (!on) {
      const h = state.nodes.find((n) => n.kind === 'task' && isHabit(n));
      return turn(state, h === undefined ? NO_HABIT : `番号を付けて教えてください。例: 「#${h.id} 習慣をやめる」(番号は「全体を見せて」で分かります)`, ['全体を見せて'], related);
    }
    if (habitsFull(state)) return turn(state, HABIT_LIMIT, ['全体を見せて'], related);
    const e = openTasks(state.nodes)[0];
    return turn(state, e === undefined ? noOpenTask(state) : `番号を付けて教えてください。例: 「#${e.id} 習慣にする」「#${e.id} 毎週やる」(番号は「全体を見せて」で分かります)`, ['全体を見せて'], related);
  }
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return turn(state, `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  if (!on) {
    if (node.repeat === undefined) return turn(state, `#${id} は習慣ではありません。`, ['全体を見せて'], related);
    const nodes = state.nodes.map((n) => {
      if (n.id !== id) return n;
      const { repeat: _r, doneOn: _d, ...rest } = n;
      return rest;
    });
    return turn({ ...state, nodes }, `🔁 #${id} 「${node.title}」を習慣から外し、ふつうのタスク (未完了) に戻しました。`, ['今日の予定', '全体を見せて'], related);
  }
  if (node.repeat !== undefined) {
    // 今の周期と、変え方を言う (直す前は「すでに習慣です」とだけ答え、周期を変えたい頼みが通らなかったことが分からなかった)。
    // 周期は発話から読んで変えない —— 「毎日は無理」「毎日曜」のような言い方で、在る習慣を黙って変えないため。
    return turn(state, `#${id} はすでに${cycleLabel(node.repeat)}の習慣です。周期を変えるときは、「#${id} 習慣をやめる」で外してから「#${id} 毎日やる」か「#${id} 毎週やる」と言ってください。`, ['今日の予定'], related);
  }
  if (node.done) return turn(state, `#${id} はすでに完了しています。習慣にするのは未完了のタスクだけです。`, ['全体を見せて'], related);
  if (habitsFull(state)) return turn(state, HABIT_LIMIT, ['全体を見せて'], related);
  const cycle: HabitCycle = say === '毎週やる' ? 'weekly' : 'daily';
  const nodes = state.nodes.map((n) => (n.id === id ? { ...n, repeat: cycle } : n));
  return turn(
    { ...state, nodes },
    `🔁 #${id} 「${node.title}」を${cycleLabel(cycle)}の習慣にしました。完了にしても、${cycle === 'weekly' ? '7 日後' : '翌日'}にまた今日の予定へ戻ります。習慣は目標の達成件数には数えません。外すときは「#${id} 習慣をやめる」。`,
    ['今日の予定', '全体を見せて'],
    related,
  );
}

export interface WeeklyReview {
  /** 習慣を除くタスクの総数と完了数。 */
  readonly total: number;
  readonly done: number;
  readonly donePct: number | null;
  /** 作業量 (分) で見た完了率。 */
  readonly minutesPct: number | null;
  /** 直近 REVIEW_WINDOW_DAYS 日に完了した数と、完了日が記録されていない完了の数。 */
  readonly doneThisWeek: number;
  readonly doneUndated: number;
  readonly overdue: readonly GoalNode[];
  /** 開始日から期限までのうち、今日までに経過した割合 (読めなければ null)。 */
  readonly elapsedPct: number | null;
  readonly habits: number;
  readonly habitsDoneToday: number;
  /** 利用者へ返す批判的な問い (1 つだけ)。 */
  readonly question: string;
}

/** 割合 (%)。分母が 0 のときは割れないので null (0% と言わない)。 */
const pct = (a: number, b: number): number | null => (b <= 0 ? null : Math.round((a * 100) / b));
const pctText = (v: number | null): string => (v === null ? '—' : `${v}%`);

/** 期間の終わり: 答えた期限 (逆算を延ばして置いた木の期日ではない)。答えが無ければ木のゴールの期日。 */
const periodEnd = (state: CoachState): string | null => parseDue(state.answers.due ?? '', state.startedOn) ?? state.nodes.find((n) => n.kind === 'goal')?.due ?? null;

/** 今週の振り返り: 完了率・遅れ・時間の経過を数字で言い、疑う問いを**1 つだけ**返す (客観・批判)。 */
export function weeklyReview(state: CoachState, today: string): WeeklyReview {
  const tasks = state.nodes.filter((n) => n.kind === 'task' && !isHabit(n));
  const done = tasks.filter((n) => n.done);
  const sum = (xs: readonly GoalNode[]): number => xs.reduce((a, n) => a + n.minutes, 0);
  const recent = done.filter((n) => {
    const d = n.doneOn === undefined ? null : isoDaysBetween(n.doneOn, today);
    return d !== null && d >= 0 && d < REVIEW_WINDOW_DAYS;
  });
  const overdue = openTasks(state.nodes)
    .filter((n) => n.due !== null && n.due < today)
    .sort((a, b) => (a.due ?? '').localeCompare(b.due ?? '') || a.id - b.id);
  const goalDue = periodEnd(state);
  const spanDays = goalDue === null ? null : isoDaysBetween(state.startedOn, goalDue);
  const gone = isoDaysBetween(state.startedOn, today);
  const elapsedPct = spanDays === null || gone === null || spanDays <= 0 ? null : Math.min(100, Math.max(0, Math.round((gone * 100) / spanDays)));
  const habits = state.nodes.filter((n) => n.kind === 'task' && isHabit(n));
  const donePct = pct(done.length, tasks.length);
  const open = tasks.length - done.length;

  let question: string;
  const first = overdue[0];
  if (first !== undefined) {
    question = `期日を過ぎた「${clampText(first.title, 40)}」(〜${first.due ?? ''}) は、やらないと決めたのですか、それとも着手できなかったのですか？ 着手できなかったなら「#${first.id} できなかった」と教えてください。割れるときは、原因を 1 つ聞いて小さく割ります。${taskDueHint(taskDueAgain(state, first, today))}`;
  } else if (tasks.length === 0) {
    question = '計画にタスクがありません。このままでは今日やることが決まりません。何から始めるか、「追加: ○○」で 1 つ足してください。';
  } else if (open > 0 && goalDue !== null && goalDue < today) {
    question = `期限 ${goalDue} を過ぎて、未完了が ${open} 件残っています。このまま終わらせますか、範囲を削りますか、それとも新しい期限を決めますか？ 期限は${changeDueExample(state, today)}のように話すと変わります。`;
  } else if (open > 0 && recent.length === 0 && gone !== null && gone >= REVIEW_WINDOW_DAYS) {
    question = `直近 ${REVIEW_WINDOW_DAYS} 日に完了した記録のあるタスクは 0 件です。最初の一手を止めているのは、タスクの大きさ・時間・始め方のどれですか？ 「#番号 できなかった」と答えると、割れるときは小さく割ります。`;
  } else if (elapsedPct !== null && donePct !== null && elapsedPct - donePct > LATE_GAP_PCT) {
    question = `期間の ${elapsedPct}% が過ぎたのに、完了は ${donePct}% です。このペースで期限に間に合うと言える根拠は何ですか？ 根拠が言えないなら、範囲を削るか期限を延ばす (「期限を延ばす: 1か月」) 判断が先です。`;
  } else if (elapsedPct === null && open > 0) {
    question = '期間の経過を出せないので、遅れているかどうかは言えません。達成の判断に使う数字 (聞き取りの「何で判断するか」) は、始めた時からどれだけ動きましたか？';
  } else if (done.length === 0) {
    question = `${habits.length > 0 ? '習慣のほかに、' : ''}完了したタスクはまだありません。最初の 1 件に手を付ける日と時間は決まっていますか？ 今日やる物は「今日の予定」で分かります。`;
  } else if (elapsedPct !== null && donePct !== null && donePct < elapsedPct) {
    question = `完了率は期間の経過より ${elapsedPct - donePct} ポイント低いです。この差は、次の 1 週間で取り戻せますか？ 取り戻すなら、何の時間を減らして充てますか？`;
  } else {
    question = '進みは今のところ遅れていません。ただ、順調な理由は来週も再現できる物ですか、それとも今週だけの事情ですか？ 達成の判断に使う数字 (聞き取りの「何で判断するか」) で実際に確かめましたか？';
  }
  return {
    total: tasks.length,
    done: done.length,
    donePct,
    minutesPct: pct(sum(done), sum(tasks)),
    doneThisWeek: recent.length,
    doneUndated: done.filter((n) => n.doneOn === undefined).length,
    overdue,
    elapsedPct,
    habits: habits.length,
    habitsDoneToday: habits.filter((n) => n.doneOn === today).length,
    question,
  };
}

/** 期間の経過を出せない理由。 */
function noElapsedReason(state: CoachState): string {
  const due = periodEnd(state);
  if (due === null) return '期限が無いので';
  const span = isoDaysBetween(state.startedOn, due);
  return span !== null && span <= 0 ? '期限が始めた日より後になっていないので' : '日付を読めないので';
}

function weeklyTurn(state: CoachState, today: string, related: readonly ServiceId[]): CoachTurn {
  const r = weeklyReview(state, today);
  const overdueIds = r.overdue.slice(0, 3).map((n) => `#${n.id}`).join('・');
  const lines = [
    `📊 今週の振り返り (${today} 時点・数字だけで言います)`,
    `・完了 ${r.done} / ${r.total} 件 (${pctText(r.donePct)})・作業量 (分) では ${pctText(r.minutesPct)}`,
    `・直近 ${REVIEW_WINDOW_DAYS} 日の完了: ${r.doneThisWeek} 件${r.doneUndated > 0 ? ` (完了日が記録されていない完了が ${r.doneUndated} 件あります)` : ''}`,
    `・期日を過ぎた未完了: ${r.overdue.length} 件${r.overdue.length > 0 ? ` (${overdueIds}${r.overdue.length > 3 ? ' ほか' : ''})` : ''}`,
    r.elapsedPct === null ? `・期間の経過: ${noElapsedReason(state)}算出していません` : `・期間の経過: ${r.elapsedPct}%${r.donePct === null ? '' : ` (完了率との差 ${r.elapsedPct - r.donePct} ポイント)`}`,
  ];
  if (r.habits > 0) lines.push(`・習慣: ${r.habits} 件 (今日済ませた物 ${r.habitsDoneToday} 件)`);
  lines.push('', `❓ ${r.question}`);
  const firstLate = r.overdue[0];
  if (firstLate === undefined) return turn(state, lines.join('\n'), ['今日の予定', '見直して'], related);
  const restart = taskDueAgain(state, firstLate, today);
  return turn(state, lines.join('\n'), [`#${firstLate.id} できなかった`, ...(restart === null ? [] : [restart]), '今日の予定'], related);
}

/** 割る数 (最小 MIN_SPLIT_MINUTES 分・最大 MAX_SPLIT_PARTS)。割れなければ null。 */
export function splitParts(minutes: number): number | null {
  const n = Math.min(MAX_SPLIT_PARTS, Math.floor(minutes / MIN_SPLIT_MINUTES));
  return n >= 2 ? n : null;
}

/** 割ったあとの各部の分。合計は元の分と一致し、どれも MIN_SPLIT_MINUTES 以上。 */
export function splitMinutes(minutes: number, parts: number, cause: SplitCause): number[] {
  const head = cause === 'start' ? MIN_SPLIT_MINUTES : 0;
  const rest = minutes - head;
  const count = cause === 'start' ? parts - 1 : parts;
  const base = Math.floor(rest / count);
  // 割り切れない分は最初の部へ寄せる (合計を元の分に保つ)。
  const out = [base + (rest - base * count), ...Array.from({ length: count - 1 }, () => base)];
  return cause === 'start' ? [head, ...out] : out;
}

// --- タスクの追加 (言い方を読む) ---------------------------------------------------
// 直す前は「追加 / 足して / 加えて」が文のどこかに在れば、その後ろを題にしていた (2026-12-23 まで):
// 「見積書のひな形を追加して」は「して」という題のタスクを作り、「追加:」だけでも「:」という題のタスクができた。

// 追加の語。「不足して」の中の「足して」は読まない。
const ADD_WORD = '(追加|(?<!不)足して|加えて)';
/** 「追加: ○○」(区切りの在る形。文のどこに在ってもよい) の題。 */
const ADD_WITH_COLON = new RegExp(`${ADD_WORD}\\s*[:：]\\s*([\\s\\S]*)$`, 'u');
/** 追加の語の後ろに言葉が続く形 (「追加 ○○」「もう 1 つ追加 ○○」)。追加の語は発話の最初の物。 */
const ADD_THEN_TITLE = new RegExp(`^([\\s\\S]*?)${ADD_WORD}(\\s*)([\\s\\S]*)$`, 'u');
/** 追加の語で言い終わる形 (「○○を追加して」「追加してください」)。前 = 題の候補。追加の語は発話の最後の物。 */
const ADD_AT_END = new RegExp(`^([\\s\\S]*)${ADD_WORD}([\\s\\S]*)$`, 'u');
/** 追加の語の後ろが、題ではなく言い終わりの言葉だけ (「して」「してください」「をお願いします」。空も含む)。 */
const ADD_ONLY_ENDING = /^\s*(?:を|の)?(?:して|する|します|したい|お願いします|お願い)?(?:ください|下さい|ほしい|欲しい)?[\s。．.！!]*$/u;
/** 追加の語にすぐ続く言い終わりの言葉 (その先に文が続くなら、追加の頼みではない —— 「追加しすぎたので…」「追加したタスクを見せて」)。 */
const ADD_STARTS_ENDING = /^(?:して|する|します|した|しす|しな|(?:の)?(?:方法|やり方|仕方|しかた)(?:を|は|って|が)?\s*(?:教えて|知りたい|(?:わか|分か)らない|[？?。\s]*$))/u;
/** 追加の語の前が、題ではなく足す物の呼び名だけ (「タスクを」「今日のタスクを」「次のタスクを」「今日やることを」。空も含む)。 */
const ADD_NO_NAME_BEFORE = /^\s*(?:\S{0,6}(?:タスク|やること))?\s*(?:を|に|へ|の)?\s*$/u;
/** 後ろに言う形の題にしない物: 前に別の頼みが在りうる (空白・句読点・# の番号)、指示語や数だけ。 */
const ADD_NOT_ONE_PHRASE = /[\s。、,！!？?#]/u;
const ADD_NOT_A_NAME = /^(?:それ|これ|あれ|[0-9.]+)$/u;
/** 題として残らない字 (区切り・空白・見えない字) だけでできている。 */
const BLANK_TITLE = /^[\s:：、。．.\u200b-\u200d\u2060\ufeff]*$/u;

/** 追加の頼みの読み: 題が読めた / 追加の頼みだが題が無い (`'blank'`) / 追加の頼みではない (`null`)。 */
export type AddRequest = { readonly title: string } | 'blank' | null;

/** 「見積書を送るタスク」「見積書を送るというタスク」の、タスクの呼び名 (前が、する事の言い方か「という」・4 字以上の物の名前・かぎかっこのときだけ)。 */
const TASK_CALLED = /^(.*(?:[るうくすつぬぶむぐ]の?|[一-龠ァ-ヶー]{4,}の?|[」』]の?))\s*(?:新しい\s*)?タスク$/u;
/** タスクの名前ではなく、どのタスクかを言う言葉 (「今日やるタスク」「次にするタスク」)。 */
const NOT_CALLED = /^(?:\S{0,4}(?:次|先|後|あと|すぐ|早く)(?:に|は|で)?)?\s*(?:やる|する|できる|進める|終わる|始める|終わらせる|増やす|減らす)(?:べき)?の?$|^(?:[今明来毎次新][日週月年回規]|未|残|完了|優先|コーチ)/u;
const notCalled = (called: string | undefined): boolean => called === undefined || (!/(?:という|っていう)$/u.test(called) && NOT_CALLED.test(called));
/** 名前を囲むかぎかっこを除く (「「見積書を送る」」「タスク「見積書を送る」」)。 */
const unquoted = (name: string): string => /^(?:タスク\s*)?[「『]([^「『」』]+)[」』]$/u.exec(name)?.[1]?.trim() ?? name;
/** 足すタスクの名前を整える: 頭の区切りと「追加で」の「で」・「…というタスク」を除く。除いて空になるなら、そのまま。 */
function addedName(raw: string): string {
  const head = raw.trim().replace(/^[、,。・\s]+/u, '').replace(/^新しく[、,\s]*(?=\S)/u, '').replace(/^で[、,\s]*(?=[一-龠ァ-ヶ「『#0-9A-Za-z])/u, '');
  const called = TASK_CALLED.exec(head)?.[1];
  const name = called === undefined || notCalled(called) ? head : called.replace(/(?:という|っていう|の)$/u, '');
  return name || raw;
}
/** 足すタスクを置く段階 (未完了のタスクが残る、いちばん早い段階)。 */
const addParent = (state: CoachState): GoalNode | undefined =>
  state.nodes.find((n) => n.kind === 'milestone' && state.nodes.some((c) => c.parent === n.id && c.kind === 'task' && !c.done)) ?? state.nodes.find((n) => n.kind === 'goal') ?? state.nodes[0];
const ADD_TIME = '([0-9]{1,3})\\s*(分|時間)';
const ADD_TIME_HEAD = new RegExp(`^${ADD_TIME}(?:間)?で\\s*(\\S.*)$`, 'u');
const ADD_TIME_TAIL = new RegExp(`^(.*[^\\s(（、,])(?:\\s*[(（、,]\\s*|\\s+)${ADD_TIME}\\s*[)）]?$`, 'u');
/**
 * 足すタスクの名前に付けた、時間と期日 (「15分で見積書を送る」「見積書を送る (15分)」「明日までに見積書を送る」)。
 * 期日にできない日・幅の外の時間は名前に残して、`out` で知らせる。
 */
function addedParts(state: CoachState, raw: string, today: string): { readonly title: string; readonly minutes: number | null; readonly due: string | null; readonly out: boolean } {
  let [title, minutes, due, out]: [string, number | null, string | null, boolean] = [raw, null, null, false];
  for (let i = 0; i < 2; i++) {
    const [head, tail] = [ADD_TIME_HEAD.exec(title), ADD_TIME_TAIL.exec(title)];
    const [n, unit, rest] = head !== null ? [head[1], head[2], head[3]] : [tail?.[2], tail?.[3], tail?.[1]];
    const m = Number(n) * (unit === '分' ? 1 : 60);
    if (m >= MIN_SPLIT_MINUTES && m <= MAX_TASK_MINUTES && minutes === null) [title, minutes] = [String(rest), m];
    else if (n !== undefined) out = true;
    const [first, last] = [/^(?!あと)(\S{1,16}?)までに[、,\s]*(\S.*)$/u.exec(title), /^(.*[^\s(（、,])(?:\s*[(（、,]\s*|\s+)([^\s(（、,]{1,16}?)まで(?:に)?\s*[)）]?$/u.exec(title)];
    const ahead = first === null ? null : untilDay(String(first[1]), today);
    const read = ahead ?? (last === null ? null : untilDay(String(last[2]), today));
    const name = ahead === null ? last?.[1] : first?.[2];
    if (read !== null && due === null && taskDueFits(state, read, today)) [title, due] = [String(name), read];
    else if (read !== null) out = true;
  }
  return { title: unquoted(title), minutes, due, out };
}

/**
 * タスクを足す頼みを読む。`named` は、**足す頼みだと名乗った形** (区切りつき、または発話の頭が追加の語・足す物の呼び名) か
 * (足す頼みでなければ false) ——
 * 名乗った形だけを、終了・やり直しより先に読む (「追加: やり直しの手順を書く」で計画を捨てない)。読む形は 4 つ:
 * 1. 「追加: ○○」—— 区切りの後ろが題 (文のどこに在ってもよい)。
 * 2. 「追加 ○○」「もう 1 つ追加 ○○」—— 追加の語の後ろに空白を挟んで題が続く。
 * 3. 「○○を追加して」—— 「追加」で言い終わる。前の「○○」が題。**1 つの句だけ** (空白・句読点・# が在れば、前に別の頼みが在りうるので読まない:
 *    「#5 完了。次に請求書送付を追加」は #5 の完了の報告)。「足して」「加えて」は計算の頼み (「1000に80を足して」) と見分けられないので、この形では読まない。
 * 4. 「追加○○」—— 発話の頭に在れば、空白が無くても後ろが題。
 */
function readAddRequest(text: string): { readonly request: AddRequest; readonly named: boolean } {
  const titled = (raw: string): AddRequest => {
    const title = clampText(addedName(raw), MAX_TITLE_CHARS);
    return BLANK_TITLE.test(title) ? 'blank' : { title };
  };
  const colon = ADD_WITH_COLON.exec(text);
  if (colon !== null) return { request: titled(String(colon[2])), named: true };
  const then = ADD_THEN_TITLE.exec(text);
  if (then === null) return { request: null, named: false };
  const atHead = ADD_NO_NAME_BEFORE.test(String(then[1]));
  const rest = String(then[4]);
  if (then[3] !== '' && !ADD_ONLY_ENDING.test(rest)) return { request: titled(rest), named: atHead };
  const end = ADD_AT_END.exec(text) as RegExpExecArray;
  if (ADD_ONLY_ENDING.test(String(end[3]))) {
    const before = String(end[1]);
    const called = TASK_CALLED.exec(before.trim().replace(/\s*を$/u, ''))?.[1];
    if (ADD_NO_NAME_BEFORE.test(before) && notCalled(called)) return { request: 'blank', named: true };
    const object = before.trimEnd();
    if (end[2] !== '追加' || !object.endsWith('を')) return { request: null, named: false };
    const name = object.slice(0, -1).trim();
    return { request: ADD_NOT_ONE_PHRASE.test(name) || ADD_NOT_A_NAME.test(name) ? null : titled(name), named: false };
  }
  if (!atHead || ADD_STARTS_ENDING.test(rest)) return { request: null, named: false };
  return { request: titled(rest), named: true };
}

export const parseAddRequest = (text: string): AddRequest => readAddRequest(text).request;

const ADD_NAME_ASK = '足すタスクの名前が読めませんでした。「追加: 見積書を送る」のように、追加: の後ろに名前を書いてください。';

/** 発話の最後の「追加」のすぐ後ろが、頼む言い終わり (して…・します・したい…・する。・お願い) か。 */
const ADD_REQUEST_TAIL = /^\s*(?:を|の|で)?(?:して|しと|します(?!か)|したい|する(?=[\s。．.！!]*$)|お願い)/u;
/**
 * 題を読めなかったが、足す頼みの形で言い終わっている発話か (「#5の後に決済の確認を追加して」「できなかった分を追加しておいて」)。
 * こういう発話を、後ろの読み (完了・できなかった・習慣・優先度) へ落とさない —— 題の中の数や「済」「できなかった」で、言っていないタスクが変わる。
 */
function endsAsAddRequest(text: string): boolean {
  const end = ADD_AT_END.exec(text);
  return end !== null && end[2] === '追加' && ADD_REQUEST_TAIL.test(String(end[3]));
}

/** 足す言葉のすぐ後ろが、足す頼みでない続き (追加した・追加しました・追加しまして・追加しすぎ・追加しない・追加するか・追加しますか・追加された) か。 */
const ADD_WORD_NOT_A_REQUEST = /^(?:した(?!い)|しま(?:した|して)|しす|しな|するか|しますか|され)/u;
/**
 * 発話のどれかの足す言葉 (追加・足して・加えて) の後ろに字が続き、それが足す頼みでない続きで始まらないか。
 * 足す頼みでない続きの足す言葉 (「さっき追加したタスクとは別に…」) は飛ばして、その後ろの足す言葉を同じ規則で見る。
 */
function hasUnreadAddWord(text: string): boolean {
  const then = ADD_THEN_TITLE.exec(text);
  if (then === null) return false;
  const rest = String(then[4]);
  if (rest.trim() === '') return false;
  return !ADD_WORD_NOT_A_REQUEST.test(rest) || hasUnreadAddWord(rest);
}
/** 「習慣に追加して」は、タスクを足す頼みではない。 */
const asHabitWish = (text: string): string =>
  text
    .replace(/(習慣|日課|ルーティン)[にへ]\s*(?:追加|登録)/gu, '$1に')
    // 「新しいタスク」「やることが増えた」だけの発話と「追加して: 見積書を送る」も、足す頼み。
    .replace(/^\s*(?:新しい\s*(?:タスク|やること)|(?:新しい\s*)?(?:タスク|やること)が(?:増えた|増えました|できた|できました)|新しく\s*タスクを\s*(?:追加して|追加したい|作って|作りたい|増やして)(?:ください)?)[\s。．.！!]*$/u, 'タスクを追加して')
    .replace(/^\s*(?:タスクを)?追加して\s*[:：]\s*(?=\S)/u, '追加: ')
    // 「見積書を送るというタスクを作って」「見積書を送るをタスクに入れて」も、足す頼み。
    .replace(/(?:(タスクを)\s*(?:作って|作成して|足して|入れて|登録して)|を\s*タスクに\s*(?:入れて|足して|登録して|して|追加して))(?=(?:ください|下さい|ほしい|欲しい)?[\s。．.！!]*$)/u, (_m, task?: string) => `${task ?? 'を'}追加して`);
/** 返事が計画 (タスクの並び・原因を聞いている途中のタスク) を書き換えるか。 */
function changesPlan(before: CoachState, after: CoachState): boolean {
  return after.splitFor !== before.splitFor || JSON.stringify(after.nodes) !== JSON.stringify(before.nodes);
}

const SPLIT_CAUSES: readonly SplitCause[] = ['large', 'time', 'start'];

/** 発話から原因を読む (「1」〜「3」または言い回し)。読めなければ null。 */
/** 番号だけの答え (「1」「2番」「3番目」「2つ目」) が指す原因。番号の答えでなければ null。 */
function parseSplitCauseNumber(t: string): SplitCause | null {
  const num = /^([1-3])\s*(?:番目?|つ目|\.|、|。)?$/.exec(t);
  return num === null ? null : (SPLIT_CAUSES[Number(num[1]) - 1] as SplitCause);
}

export function parseSplitCause(text: string): SplitCause | null {
  const t = fold(text).trim();
  const byNumber = parseSplitCauseNumber(t);
  if (byNumber !== null) return byNumber;
  for (const c of SPLIT_CAUSES) {
    if (containsAny(t, SPLIT_CAUSE_MARKERS[c])) return c;
  }
  return null;
}

const CAUSE_ASK = '原因はどれに近いですか？ 番号か言葉で教えてください。(やめるときは「キャンセル」)\n1. 大きすぎた\n2. 時間が取れなかった\n3. 何から始めるか分からなかった';

const CAUSE_LABEL: Readonly<Record<SplitCause, string>> = { large: '大きすぎた', time: '時間が取れなかった', start: '何から始めるか分からなかった' };

/** 原因を選ぶボタン (名前をそのまま答えにする)。 */
const CAUSE_CHIPS: readonly string[] = [...SPLIT_CAUSES.map((c) => CAUSE_LABEL[c]), 'キャンセル'];

/** 完了の取り消し: 完了の印と日付を外して予定へ戻す (2026-12-23 —— ボタンの押し間違いを直せるように)。 */
function undoTurn(state: CoachState, id: number, today: string, related: readonly ServiceId[]): CoachTurn {
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return turn(state, `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  if (!node.done && node.doneOn === undefined) return turn(state, `#${id} 「${node.title}」は完了になっていません。`, ['今日の予定', '全体を見せて'], related);
  const { doneOn: _doneOn, ...rest } = node;
  const next: CoachState = { ...state, nodes: state.nodes.map((n) => (n.id === id ? { ...rest, done: false } : n)) };
  return turn(next, `↩ #${id} 「${node.title}」の完了を取り消しました。\n\n${renderPlan(next, today)}`, planChips(next, today), related);
}

/** 割ると計画の上限を超えるときの断り。 */
const splitLimitTurn = (state: CoachState, related: readonly ServiceId[]): CoachTurn =>
  turn(withoutPending(state), `計画が大きくなりすぎていて割れません (上限 ${MAX_NODES})。${RESTART_HINT}`, ['全体を見せて'], related);

/** 割れない物の断り (完了した物・習慣・短い物・計画の上限)。割れるなら null。 */
function cannotSplit(state: CoachState, node: GoalNode, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const id = node.id;
  if (node.done) return turn(withoutPending(state), `#${id} はすでに完了しています。`, ['今日の予定'], related);
  if (isHabit(node)) return turn(withoutPending(state), `#${id} は習慣なので割りません。続かないなら、「#${id} 習慣をやめる」で外してください。`, ['全体を見せて'], related);
  const parts = splitParts(node.minutes);
  if (parts === null) {
    const restart = taskDueAgain(state, node, today);
    return turn(withoutPending(state), `#${id} 「${node.title}」は ${node.minutes} 分で、これ以上は割れません (最小 ${MIN_SPLIT_MINUTES} 分)。${priorityOf(node) < MAX_PRIORITY ? `「#${id} 優先度を上げて」で予定の前のほうへ動かすか、` : ''}「見直して」で期限と時間に無理が無いかを確かめてください。${taskDueHint(restart)}`, [...(restart === null ? [] : [restart]), '今日の予定', '見直して'], related);
  }
  // 割ると上限を超えるなら、原因を聞く前に断る (どの原因を選んでも割れない)。
  if (state.nodes.length + parts - 1 > MAX_NODES) return splitLimitTurn(state, related);
  return null;
}

/** 「できなかった」: 対象を決め、原因を 1 つ聞く (原因が同じ発話にあればすぐ割る)。`going` は、途中で進まないという話 (割らない道も添える)。 */
function failTurn(state: CoachState, said: number | null, text: string, today: string, related: readonly ServiceId[], going = false): CoachTurn {
  const plan = dailyPlan(state, today);
  const id = said ?? plan.overdue[0]?.id ?? plan.items.find((n) => !isHabit(n))?.id ?? null;
  if (id === null) {
    // 割れるのは未完了のふつうのタスクだけ。1 つも無ければ、番号を言わせても行き止まりになる。
    const ask = openTasks(state.nodes).length > 0 ? 'どのタスクか分かりませんでした。「#番号 できなかった」と教えてください。(番号は「全体を見せて」で分かります)' : '小さく割れる未完了のタスクはありません (完了した物と習慣は割りません)。';
    return turn(state, ask, ['全体を見せて'], related);
  }
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return turn(state, `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  const refused = cannotSplit(state, node, today, related);
  if (refused !== null) return refused;
  const cause = parseSplitCause(text);
  if (cause !== null) return splitTurn(state, id, cause, related);
  const asked: CoachState = { ...withoutPending(state), splitFor: id, dueFor: { ids: [id], yes: null, later: true, cause: true } };
  const ways = going ? [['日を延ばす', `#${id} の期日を延ばす: 1週間`], ['計画から外す', `#${id} を計画から外す`]].filter(([, say]) => works(asked, String(say), today)) : [];
  return turn(asked, `#${id} 「${node.title}」(${node.minutes}分) がうまく${going ? '進んでいない' : '進まなかった'}のですね。\n${CAUSE_ASK}${ways.length === 0 ? '' : `\n割らないなら、${ways.map(([name, say]) => `${String(name)}「${String(say)}」`).join('・')}とも話せます。`}`, CAUSE_CHIPS, related);
}

/** 割る。`asked` は、割る頼みで言った数 (原因を聞いていないので、原因は言わない)。 */
function splitTurn(state: CoachState, id: number, cause: SplitCause, related: readonly ServiceId[], asked?: number): CoachTurn {
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  const parts = node === undefined ? null : (asked ?? splitParts(node.minutes));
  if (node === undefined || parts === null || node.done || isHabit(node)) return turn(withoutPending(state), `#${id} は割れません。「全体を見せて」で確かめてください。`, ['全体を見せて'], related);
  if (state.nodes.length + parts - 1 > MAX_NODES) return splitLimitTurn(state, related);
  const mins = splitMinutes(node.minutes, parts, cause);
  const base = clampText(node.title, MAX_TITLE_CHARS - 24);
  const titles = mins.map((_m, i) => {
    if (cause === 'start') return i === 0 ? `${base}（最初の一歩: 何をやるかを 1 行で書く）` : `${base}（${i}/${parts - 1}）`;
    return cause === 'time' ? `${base}（短く ${i + 1}/${parts}）` : `${base}（${i + 1}/${parts}）`;
  });
  let next = state.nextId;
  const made: GoalNode[] = mins.map((m, i) => {
    const part: GoalNode = { id: i === 0 ? node.id : next++, parent: node.parent, kind: 'task', title: clampText(titles[i] ?? base, MAX_TITLE_CHARS), due: node.due, minutes: m, done: false, ...(node.ownDue === undefined ? {} : { ownDue: node.ownDue }) };
    return node.priority === undefined ? part : { ...part, priority: node.priority };
  });
  const nodes = state.nodes.flatMap((n) => (n.id === node.id ? made : [n]));
  const advice =
    cause === 'time'
      ? '使える時間が実態に合っていない可能性があります。「見直して」で、期限と時間に無理が無いかを確かめてください。'
      : cause === 'start'
        ? '最初の一歩だけで構いません。それが終われば、次は迷わず進められます。'
        : '1 つが小さくなったので、今日は最初の 1 つだけやってみてください。';
  const lines = made.map((n) => `☐ #${n.id} ${n.title} (${n.minutes}分)`).join('\n');
  return turn(
    { ...withoutPending(state), nodes, nextId: next },
    `${asked === undefined ? `原因は「${CAUSE_LABEL[cause]}」ですね。` : ''}#${node.id} 「${node.title}」(${node.minutes}分) を ${parts} つに割りました (合計 ${node.minutes}分は変わりません)。\n${lines}\n\n${advice}`,
    ['今日の予定', '全体を見せて'],
    related,
  );
}

/**
 * いまの段階で押せる答え。アプリを開き直したとき、**途中だった聞き取り・計画の確認の続き**を同じボタンで出す
 * (2026-12-23 —— 直す前は、開き直すと問いだけが残ってボタンが消えていた)。
 */
export function coachSuggestions(state: CoachState): readonly string[] {
  if (state.phase === 'persona') return PERSONA_CHIPS;
  if (state.phase === 'interview') {
    const q = nextQuestion(state);
    return q === null ? ['進めて'] : coachOptions(state, q.key).chips;
  }
  if (state.phase === 'review') return REVIEW_CHIPS;
  return state.splitFor === undefined ? ['今日の予定', '全体を見せて'] : CAUSE_CHIPS;
}

/**
 * 会話の 1 手。
 * - 状態が無く、入口の言葉でもなければ `null` (コーチの出番ではない)。
 * - 状態が有れば、**利用者の言葉をまず終了・やり直しとして読み**、次にいまの段階として読む。
 */
/**
 * 戻す物が無いときの「元に戻して」「取り消して」(2026-12-28)。何も変えずに、戻せる変更が無いことと、直す言い方の聞き方を答える。
 * 戻せる印 (いま完了にした物・ひとつ前の計画) が在るときは、読まない (その印に合わない頼み —— 完了のすぐ後の「期日を元に戻して」—— に、「戻せる変更が無い」と偽を言わない)。
 * 進行中で、ほかの読みがどれも当たらなかったときだけ読む (期日を動かした直後・完了や変更のすぐ後は、前からの係が戻す)。直す前は、コーチが応えなかった。
 */
function backNoneTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const rested = restedToday(state, today);
  if (!MOVE_BACK.test(plainAsk(rawText)) || (DONE_JUST.get(state) ?? []).length > 0 || EDIT_BEFORE.has(state) || (state.restJust ?? []).some((id) => rested.includes(id))) return null;
  const done = state.nodes.find((n) => n.done === true);
  const undo = done === undefined || !takes(state, `#${done.id} 取り消し`, today) ? '' : `完了を取り消すなら「#${done.id} 取り消し」と話してください。`;
  const rest = rested.length === 0 ? '' : `今日だけ外した物を戻すなら「${restBackSay(rested)}」と話してください。`;
  return turn(state, `戻せる変更が、いまはありません (「元に戻して」が効くのは、変えたすぐ後だけです)。${undo}${rest}期日・時間・名前を直す言い方は、「期日を変えるには？」のように聞くと答えます。`, afterMove(state), servicesOf(state));
}

export function coachTurn(state: CoachState | null, rawText: string, today: string): CoachTurn | null {
  // 「来週の月曜」は、日付に替えて読む (聞き取りの答えは `parseDue` が替える)。
  const undone = state === null ? null : (doneBackTurn(state, rawText, today) ?? editBackTurn(state, rawText, today));
  const read = undone ?? (state === null ? null : datedTurn(state, rawText, today)) ?? stepTurn(state, rawText, today);
  // どの読みにも当たらなかった話のうち、順番で言ったタスクの話 (「4番目を完了」) には、変えずに聞き返す。
  const t = read ?? (state === null ? null : (headSpanTurn(state, rawText, today) ?? ordinalTurn(state, rawText, today) ?? bareTitleTurn(state, rawText, today) ?? easeTurn(state, rawText, today) ?? backNoneTurn(state, rawText, today)));
  if (t === null || t.state === null) return t;
  const next = settlePending(t.state);
  const done = state === null ? [] : doneNow(state, next);
  if (done.length > 0) DONE_JUST.set(next, done);
  // 戻した手には、印を付けない (「元に戻して」を重ねても、行ったり来たりしない)。
  else if (undone === null && state !== null && isPlainEdit(state, next)) EDIT_BEFORE.set(next, state);
  return { ...(state === null ? t : withDays(t, state, rawText, today)), state: next };
}

/**
 * 順番で言うタスクの呼び方 (「4番目」「2つ目のタスク」「最初」「一番上」「次のタスク」「最後のタスク」) で始まる話。
 * 組は、数 (`num`)・「次」(`next`)・「最後」(`last`) と、後ろの助詞 (`p`)。ほかの物の順番 (「2番目の子ども」「次の会議」「次回」「最後に」) は違う。
 */
const ORDINAL_HEAD =
  /^(?:(?:今日の)?(?:予定|リスト|一覧|計画)の|今日の|上から|全体の)?\s*(?:(?<num>[0-9]{1,3})\s*(?:番目|つ目|個目|件目)|最初|先頭|(?:一番|いちばん)(?:上|最初|目)|(?:(?<next>次|つぎ)|(?<last>最後|末尾|(?:一番|いちばん)(?:下|最後)))(?=(?:の(?:タスク|やつ|物|もの)?)?\s*(?:[をはがも]|\s|$|の(?:期日|期限|締め?切|名前|時間|優先))))(?:の(?:タスク|やつ|物|もの)|(?<bare>の)(?=\s*[をはがも]))?(?!の(?!期日|期限|締め?切|名前|時間|優先))\s*(?<p>[をはがも]?)\s*/u;
/** コーチがタスクに行う事の言葉 (これが無い話は、タスクの話として読まない)。 */
const TASK_ACT = /完了|済|終わ|おわ|でき|出来|やった|やりました|延ば|伸ば|のば|早め|前倒|ずら|外|消|削除|やらない|やりません|休|優先|習慣|毎[日週]|期日|期限|締め?切|名前|時間|分に|取り?消|戻/u;
/** タスクを、「全体を見せて」に並ぶ順で。 */
function treeTasks(state: CoachState): readonly GoalNode[] {
  const walk = (n: GoalNode): GoalNode[] => [...(n.kind === 'task' ? [n] : []), ...state.nodes.filter((c) => c.parent === n.id).flatMap(walk)];
  return state.nodes.filter((n) => n.parent === null).flatMap(walk);
}
/** 今日の予定が多い・減らしたいという話 (「今日のタスクが多すぎる」「今日の予定を減らして」)。話のぜんぶがこの話のときだけ読む。 */
const EASE_LOAD = new RegExp(`^(?:今日|本日)(?:の|は|、)?\\s*(?:予定|タスク|やること|作業|分)\\s*(?:が|は|を)?\\s*(?:多すぎ(?:る|ます|て(?:無理|むり|できない|終わらない))?|多い(?:です)?|減らし(?:て|たい|ます)|減らす|軽くし(?:て|たい)|少なくし(?:て|たい)|終わらない|終わりそうにない|こなせない|やりきれない)\\s*${PLEASE}[\\s。．.!！]*$`, 'u');
/** 今日は気が進まない・余裕が無いという話 (「今日はやる気が出ない」「今日は疲れた」)。話のぜんぶがこの話のときだけ読む。 */
const EASE_MOOD = /^(?:(?:今日|本日)(?:は|、)?\s*(?:もう|ちょっと|少し)?\s*(?:やる気が(?:出ない|でない|ない|起きない|わかない|湧かない)|疲れ(?:た|ました|ている|てる)|しんどい|無理|むり|忙しい|きつい|つらい|だるい|気が乗らない|調子が(?:悪い|出ない))|やる気が(?:出ない|でない|起きない|わかない|湧かない))(?:です|な|なあ|よ)?[\s。．.!！…]*$/u;
/**
 * 今日を軽くしたいという話 (「今日のタスクが多すぎる」「今日は疲れた」) (2026-12-28)。
 * 何も変えずに、今日だけ軽くする言い方を並べる (時間を短くする・1 つ外す・ぜんぶ休む)。どれにするかは、決めない。出す言い方は、そのまま話すと効く。
 * 今日の予定が在り、ほかの読みがどれも当たらなかったときだけ読む (できなかった原因を聞いているときの「今日は忙しい」は、原因として先に読まれる。
 * 聞き取りの途中と計画の確認中は、ほかの読みが必ず答えるので、ここへは来ない)。
 * 直す前は、今日の予定をそのまま見せるか、コーチが応えなかった。
 */
function easeTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const t = plainAsk(rawText);
  if (!EASE_LOAD.test(t) && !EASE_MOOD.test(t)) return null;
  const { items } = dailyPlan(state, today);
  const last = items.at(-1);
  if (last === undefined) return null;
  const minutesOf = (s: CoachState): number => dailyPlan(s, today).items.reduce((a, n) => a + n.minutes, 0);
  const sum = minutesOf(state);
  // 時間を短くする言い方・1 つ外す言い方は、話すと今日の予定の時間が減るときだけ出す (今日の予定は、時間が足りなくても 1 件は残り、外した分に次の物が入ることもある)。
  const shorter = [30, 15, 10, 5].find((m) => minutesOf({ ...state, spare: { day: today, minutes: m } }) < sum);
  const skipped = minutesOf({ ...state, rest: { day: today, ids: [...(state.rest?.day === today ? state.rest.ids : []), last.id] } }) < sum;
  const ways: readonly (readonly [string, string])[] = [
    ...(shorter === undefined ? [] : ([['時間を短くする', `今日は${shorter}分だけ`]] as const)),
    ...(skipped ? ([['1 つ外す', `今日は #${last.id} をやらない`]] as const) : []),
    ['ぜんぶ休む', '今日は何もしない'],
  ];
  return turn(state, `今日の予定は、いま ${items.length} 件・${sum} 分です。今日だけ、軽くできます (期日も計画も変わりません)。\n${ways.map(([name, say]) => `・${name}: 「${say}」`).join('\n')}\nまだ何も変えていません。`, [...ways.map(([, say]) => say), '今日の予定'], servicesOf(state));
}
/**
 * 順番で言ったタスクの話 (「4番目を完了」「2つ目を1週間延ばして」「最初のタスクができた」) (2026-12-28)。
 * 「4番目」は、番号 #4 のことか、今日の予定の 4 番目か、全体の 4 番目かが決まらないので、何も変えずに、当たるタスクと、番号を付けた言い方を並べて聞く。
 * 話の頭が順番の言い方で、タスクに行う事の言葉が在り、ほかの読みがどれも当たらなかったときだけ読む
 * (聞き取りの途中と計画の確認中は、ほかの読みが必ず答えるので、ここへは来ない)。直す前は、コーチが応えなかった。
 */
function ordinalTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const t = hashed(plainAsk(rawText));
  const m = ORDINAL_HEAD.exec(t);
  const rest = m === null ? '' : t.slice(m[0].length);
  if (m === null || !TASK_ACT.test(rest)) return null;
  const { num, next, last, bare, p } = m.groups ?? {};
  const n = num === undefined ? 1 : Number(num);
  const todays = dailyPlan(state, today).items;
  // 「次」は、今日の予定のいちばん上 (次にやる物)。「最後」は、今日の予定の最後か、全体の最後。
  const picks: readonly (readonly [string, GoalNode | undefined])[] =
    next !== undefined
      ? [['今日の予定の 1 番目 (次にやる物)', todays[0]]]
      : last !== undefined
        ? [
            ['今日の予定の最後', todays.at(-1)],
            ['全体で最後のタスク', treeTasks(state).at(-1)],
          ]
        : [
            [`番号が ${n} のタスク`, state.nodes.find((x) => x.id === n && x.kind === 'task')],
            [`今日の予定の ${n} 番目`, todays[n - 1]],
            [`全体で ${n} 番目のタスク`, treeTasks(state)[n - 1]],
          ];
  // 同じタスクは、1 度だけ並べる。
  const found = picks.flatMap(([label, node], i) => (node === undefined || picks.slice(0, i).some(([, earlier]) => earlier?.id === node.id) ? [] : [{ label, node }]));
  const from = withoutAsked(state);
  const related = servicesOf(state);
  // 言った呼び方 (後ろの助詞と、「4番目のを」の「の」は外す)。
  const said = t.slice(0, m[0].length).replace(/\s*[をはがも]?\s*$/u, '').replace(bare === undefined ? /$^/u : /の$/u, '');
  if (found.length === 0) return turn(from, `「${said}」に当たるタスクは、ありません。何も変えていません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  const says = found.map(({ node }) => `#${node.id} ${String(p)}${rest}`);
  const lines = found.map(({ label, node }) => `・${label}: #${node.id} 「${node.title}」`).join('\n');
  return turn(from, `まだ何も変えていません。「${said}」が、どのタスクのことか決められませんでした。\n${lines}\n番号を付けて、「${String(says[0])}」のように話してください。`, [...says, '全体を見せて'], related);
}

/**
 * 完了にしたばかりのタスク (その 1 手で完了にした番号)。状態の値には入れない —— 完了の返事の状態は、今までどおりの形のまま。
 * 印は、返した状態そのものに付く。計画が変わる (新しい状態になる)・保存して読み直す・コーチが応えなかった話の後 (`besideTalk`) には、効かなくなる。
 */
const DONE_JUST = new WeakMap<CoachState, readonly number[]>();

/**
 * 計画を変えたばかりの状態と、変える前の状態 (追加・優先度・習慣・割る・完了の取り消しと、目標・期限を変えて計画を作り直した手)。
 * `DONE_JUST` と同じく、状態の値には入れない。期日を動かす・今日の予定から外す・計画から外す手は、入れない (それぞれの戻し方が在る)。
 */
const EDIT_BEFORE = new WeakMap<CoachState, CoachState>();

/** 目標・期限を変えて、計画を作り直した 1 手か (聞き取りの途中の答えは、入れない)。 */
const isRebuilt = (before: CoachState, after: CoachState): boolean =>
  before.phase === after.phase && (after.phase === 'active' || after.phase === 'review') && JSON.stringify(after.answers) !== JSON.stringify(before.answers);
/**
 * 「元に戻して」で戻せる 1 手か。目標・期限を変えて計画を作り直した手 (確認中でも・同じ話でタスクの期日を聞いていても) と、
 * 進行中の計画のタスクだけを変えた手 (期日を聞いた印・動かした印は付かない)。確認中にタスクだけを変えた手は、入れない。
 */
function isPlainEdit(before: CoachState, after: CoachState): boolean {
  if (isRebuilt(before, after)) return true;
  if (after.phase !== 'active' || after.dueFor !== undefined || after.dueMoved !== undefined) return false;
  return JSON.stringify(after.answers) === JSON.stringify(before.answers) && JSON.stringify([after.nodes, after.spare]) !== JSON.stringify([before.nodes, before.spare]);
}

/**
 * 計画のタスクを変えた後、計画が変わらないうちの「元に戻して」「取り消して」(2026-12-27)。ひとつ前の状態に戻し、何を戻したかを言う
 * (足した物は消え、変えた物は変える前に戻る)。番号は使い回さない (次の番号は、戻す前のまま)。期日の話 (「期日を元に戻して」) は読まない。
 * 直す前は、コーチが応えなかった。
 */
function editBackTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const before = EDIT_BEFORE.get(state);
  const spoken = plainAsk(rawText);
  if (before === undefined) return null;
  const back: CoachState = { ...withoutPending(before), nextId: Math.max(before.nextId, state.nextId) };
  if (before.answers.hours !== state.answers.hours) {
    // 使える時間だけを変えた手 (計画は作り直していない)。
    const said = spoken.replace(/^(?:1日に)?使える時間[をは]\s*/u, '');
    return MOVE_BACK.test(said) && !BACK_DUE_TALK.test(said) ? hoursReply(back, `↩ 1 日に使える時間を ${dailyMinutesOf(back)} 分に戻しました。`, today, []) : null;
  }
  const fixed = (['why', 'measure'] as const).find((k) => before.answers[k] !== state.answers[k]);
  if (fixed !== undefined) {
    // 理由・指標だけを変えた手 (計画は作り直していない)。
    const label = ANSWER_LABEL[fixed];
    const said = spoken.startsWith(label) ? spoken.slice(label.length).replace(/^[をは]\s*/u, '') : spoken;
    if (!MOVE_BACK.test(said) || BACK_DUE_TALK.test(said)) return null;
    const review = back.phase === 'review';
    return turn(back, `↩ ${label}を「${before.answers[fixed] ?? ''}」に戻しました。${review ? `\n\n${GO_ASK}答えてください。` : ''}`, review ? REVIEW_CHIPS : ['今日の予定', '全体を見せて'], servicesOf(state));
  }
  if (isRebuilt(before, state)) {
    // 作り直した後は、「期限を元に戻して」「延長を取り消して」も、いま変えた目標・期限の話 (動かしたばかりのタスクの期日は、無い)。
    const [label, old] = before.answers.goal === state.answers.goal ? ['期限', ` ${parseDue(before.answers.due ?? '', before.startedOn) ?? `「${before.answers.due ?? ''}」`} `] : ['目標', `「${before.answers.goal ?? ''}」`];
    const said = spoken.startsWith(label) ? spoken.slice(label.length).replace(/^[をは]\s*/u, '') : spoken;
    // タスクの期日の話・目標を変えた後の「延長を取り消して」は、読まない。
    if (!MOVE_BACK.test(said) || (label === '期限' ? /期日|日付/u : BACK_DUE_TALK).test(said)) return null;
    const review = back.phase === 'review';
    return turn(back, `↩ ${label}を${old}に戻し、計画も作り直す前に戻しました。\n\n${renderTree(back)}${review ? `\n\n${GO_ASK}答えてください。` : ''}`, review ? REVIEW_CHIPS : ['今日の予定', '全体を見せて'], servicesOf(state));
  }
  if (!MOVE_BACK.test(spoken) || BACK_DUE_TALK.test(spoken)) return null;
  const name = (n: GoalNode): string => `#${n.id} 「${n.title}」`;
  const added = state.nodes.filter((n) => !before.nodes.some((o) => o.id === n.id));
  const changed = before.nodes.filter((o) => JSON.stringify(state.nodes.find((n) => n.id === o.id)) !== JSON.stringify(o));
  const spared = JSON.stringify(before.spare) === JSON.stringify(state.spare) ? '' : '今日の使える時間を戻し';
  const what = [added.length === 0 ? '' : `${added.map(name).join('・')}を計画から消し`, changed.length === 0 ? '' : `${changed.map(name).join('・')}を変える前に戻し`, spared].filter((v) => v !== '');
  return turn(back, `↩ ひとつ前の状態に戻しました (${what.join('、')}ました)。\n\n${renderPlan(back, today)}`, planChips(back, today), servicesOf(state));
}

/** この 1 手で完了にしたタスクの番号 (完了にした日が、新しく付いた・替わった物。習慣は、今日の分を済ませた物)。 */
function doneNow(before: CoachState, after: CoachState): readonly number[] {
  return after.nodes.flatMap((n) => {
    const old = before.nodes.find((o) => o.id === n.id);
    return old !== undefined && n.doneOn !== undefined && n.doneOn !== old.doneOn ? [n.id] : [];
  });
}

/**
 * 完了にした後、計画が変わらないうちの「元に戻して」「取り消して」(2026-12-27)。いま完了にしたタスクの完了を取り消す (「#4 取り消し」と話したのと同じに行う)。
 * 同じ話で期日を動かした・期日を聞いたときは、そちらの係が読む。期日の話 (「期日を元に戻して」) も読まない。
 * 直す前は、コーチが応えなかった (番号を付けて「#4 取り消し」と言い直す必要が在った)。
 */
function doneBackTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const ids = DONE_JUST.get(state) ?? [];
  if (ids.length === 0 || state.dueMoved !== undefined || state.dueFor !== undefined) return null;
  const spoken = plainAsk(rawText);
  return MOVE_BACK.test(spoken) && !BACK_DUE_TALK.test(spoken) ? stepTurn(state, `${numbers(ids)} 取り消し`, today) : null;
}

/**
 * 「できなかった」の保留 (`splitFor`) が、割れなくなったタスク (完了した・習慣にした・消えた) を指していたら外す
 * (2026-12-23)。外さないと、保存した状態を次に読めず (`sanitizeCoachState` が断る)、計画ごと失う ——
 * 原因を聞かれている最中に、同じタスクの「できた」を押すとそうなっていた。
 */
function settlePending(state: CoachState): CoachState {
  if (state.splitFor === undefined) return state;
  const target = state.nodes.find((n) => n.id === state.splitFor);
  if (target !== undefined && target.kind === 'task' && !target.done && target.repeat === undefined) return state;
  const { splitFor: _splitFor, ...rest } = state;
  return rest;
}

/** 聞き取りの答えから計画を作り、確認を求める (聞き取りの最後の答えの後・答えが全部済んだ控えの両方が通る)。 */
function builtPlanTurn(answered: CoachState, today: string, related: readonly ServiceId[]): CoachTurn {
  const built = buildTree({ ...answered, phase: 'review' }, today);
  return turn(
    built,
    `聞き取りを元に、期限から逆算して計画を作りました。\n\n${renderTree(built)}\n\n--- 自分で疑ってみた点 ---\n${renderCritique(critique(built, today))}\n\n` +
      `${GO_ASK}答えてください。直すなら「やり直し」、疑いを見直すなら「見直して」と答えてください。`,
    REVIEW_CHIPS,
    related,
  );
}

/** 番号の話と一緒に言った、目標の期限を動かす頼み。「#4 の期限を…」「#4 期限を…」「期限までに」は違う。 */
const GOAL_WISH = new RegExp(
  `(?:^|[、,。.!！\\s]|ので|から|けど|なら|れば|くて)(?<![#のはがをも]\\s*)(?:${GOAL_NAME}|(?:目標|計画|スケジュール|全体)(?:全体)?)[^。、#]{0,20}?(?:(?:延ば|伸ば|のば|ずら)(?!さ)|遅ら|延長|延期|後ろ倒し|先送り|変え(?![なず])|変更|早め|(?:に|まで)して)`,
  'u',
);
/** 番号の話と目標の頼みを一緒に言われて、どちらかに触れない返事なら、読み取れなかった方を名指しする (黙って落とさない)。 */
function nameUnread(state: CoachState, rawText: string, said: CoachTurn): CoachTurn {
  const after = said.state;
  if (after?.phase !== 'review' && after?.phase !== 'active') return said;
  const all = oneSpace(fold(rawText)).trim();
  // 新しい目標の言葉の中の番号と「期限」は、頼みではない。
  const t = after.answers.goal === state.answers.goal ? all : all.replace(oneSpace(fold(String(after.answers.goal))).trim(), '');
  const at = t.search(/#\s*[0-9]/u);
  const [names, moves] = [GOAL_WORDS.test(t), GOAL_WISH.test(t.split(GOAL_WORDS).join('').replace(/#\s*[0-9]+/gu, '#'))];
  if (at < 0 || !(names || moves)) return said;
  // 計画の木・今日の予定・疑ってみた点・直し方の案内に並ぶ番号と「期限」は、触れたことにならない。
  const lines = said.text.replace(REVISE, '').replace(/--- 自分で疑ってみた点 ---.*?(?=\n\n|$)/su, '').split('\n');
  const told = [...lines.filter((line) => !/^\s*☐|^\s+[☑🏁🎯]/u.test(line)), ...said.suggestions].join('\n');
  const asked = saidByNumber(state, t.slice(at)).filter((v) => {
    const words = String(v.words.split(GOAL_WORDS)[0]).trim();
    return words !== '' && !REASON_ONLY.test(words) && (!isAside(words) || DUE_TALK.test(words)) && dueOfTask(state, v.id) !== undefined && !told.includes(`#${v.id}`);
  });
  const notes = [
    ...(names && after.answers.goal === state.answers.goal && !/目標を|いまの目標/u.test(told) ? ['(目標の言葉の話は、読み取れませんでした。目標は変えていません)'] : []),
    ...(moves && after.answers.due === state.answers.due && !/期限(?!から逆算)|目標の/u.test(told) ? ['(目標の期限の話は、読み取れませんでした。期限は変えていません)'] : []),
    ...(asked.length === 0 ? [] : [`(${numbers([...new Set(asked.map((v) => v.id))], '・')} の話は、読み取れませんでした)`]),
  ];
  return notes.length === 0 ? said : { ...said, text: `${said.text}\n\n${notes.join('\n')}` };
}
/** ほかの頼みと一緒に言った終了の話 (「#4 を2月15日にして。コーチは終了したい」)。 */
const EXIT_TOO = new RegExp(`[。.!！\\n、,]\\s*(?:もう\\s*)?${COACH_OFF}(?!な|ませ)[ぁ-んー]{0,14}${LOOSE_END}`, 'u');
/** 終了の話に触れない返事なら、まだしていないことを言う (黙って落とさない)。 */
const nameExit = (rawText: string, said: CoachTurn): CoachTurn =>
  said.state === null || said.state.dueFor?.farewell || !EXIT_TOO.test(oneSpace(fold(rawText)).trim())
    ? said
    : { ...said, text: `${said.text}\n\n(コーチの終了の話は、まだ何もしていません。終了するなら「コーチを終了」とだけ話してください)`, suggestions: [...new Set([...said.suggestions, 'コーチを終了'])] };
/** 終了・やり直しの案内の後に「続けます」と言われたら、いまの問いか、計画がそのまま在ることを言う。 */
/** 聞き取りの途中の、ひとつ前の質問へ戻る頼み (「戻って」「前の質問に戻って」「さっきの答えを直したい」)。話のぜんぶがこの頼みのときだけ読む。 */
const STEP_BACK = new RegExp(
  `^(?:(?:(?:(?:ひと|一|1)つ)?(?:前|まえ)|さっき|直前)?(?:の(?:質問|問い|設問|答え|回答))?(?:に|へ|まで)?\\s*(?:(?:元|もと)に)?(?:戻|もど)(?:る|って|して|りたい|したい|ります)|(?:(?:(?:(?:ひと|一|1)つ)?(?:前|まえ)|さっき|直前|いま|今)の)?(?:答え|回答)?を\\s*(?:(?:直|なお)(?:す|して|したい)|変え(?:る|て|たい)|訂正(?:する|して|したい)|(?:間違|まちが)え(?:た|ました)))\\s*${PLEASE}[\\s。．.!！]*$`,
  'u',
);
/** 聞き取りの質問を、名前で指して答え直す頼み (「目標を間違えた」「期限を答え直したい」「目標の質問に戻って」)。話のぜんぶがこの頼みのときだけ読む。 */
const STEP_NAMED = new RegExp(
  `^(目標|目的|ゴール|理由|期限|締め?切り?|使える時間|時間|指標|測り方|障害)(?:の(?:質問|問い|答え|回答|ところ|所))?(?:(?:に|へ|まで)\\s*(?:戻|もど)(?:る|って|して|りたい|したい|ります)|を\\s*(?:(?:答え|言い)?(?:直|なお)(?:す|して|したい)|変え(?:る|て|たい)|訂正(?:する|して|したい)|(?:間違|まちが)え(?:た|ました)))\\s*${PLEASE}[\\s。．.!！]*$`,
  'u',
);
/** 質問の名前の頭の字と、その質問。 */
const STEP_KEYS: Readonly<Record<string, QuestionKey>> = { 目: 'goal', ゴ: 'goal', 理: 'why', 期: 'due', 締: 'due', 使: 'hours', 時: 'hours', 指: 'measure', 測: 'measure', 障: 'blocker' };
/** 質問の名前から、その質問。「目的」は、理由の質問 (計画のいちばん上に出る「何のため」) のこと —— 頭の字が「目標」と同じなので、先に見る。 */
const stepKey = (name: string): QuestionKey | undefined => (name.startsWith('目的') ? 'why' : STEP_KEYS[name.charAt(0)]);
function keptOnTurn(state: CoachState, head = 'コーチを続けます。'): CoachTurn {
  const q = state.phase === 'interview' ? nextQuestion(state) : null;
  const ask = state.phase === 'persona' ? personaAsk() : state.phase === 'review' || (state.phase === 'interview' && q === null) ? REVIEW_ASK : q === null ? '目標と計画は、そのままです。' : `${q.ask}\n${coachOptions(state, q.key).note}`.trimEnd();
  return turn(state, `${head}${ask}`, coachSuggestions(state));
}
/** 消した直後の、戻す頼み。戻すほうは何も消さないので、広く受ける。 */
const UNDO_ASK = /(?:元|もと)[にへの]?\s*(?:戻|もど|通り)|(?:戻|もど)(?:す|し(?:て|たい|ます)|せ|りたい)|復元|取り?消(?:し(?!て(?:ない|いません))|す)|(?:やっぱり?|コーチを)[^。]{0,6}続け/u;
/** 戻すと決まらない話 (問い・打ち消し・番号のタスクの話)。 */
const UNDO_NOT = /[?？]|戻せな|さず|しないで|後で|あとで|何が|続ける時間|ません|[0-9]\s*番|どうなる|方法|とは|(?:戻す|続ける|消し)(?:の?は|つもり|気|より|と[、,])/u;
/** 戻さなくてよいという話 (「戻さなくていい」「続けない」「取り消しは要らない」) と、ほかの物を戻す話 (「ホームに戻して」「画面を元に戻して」)。 */
const UNDO_NO = /(?:た|ほし)くな|戻さな|必要[はもな]|続け(?:な|ませ|られ(?:な|ませ))|[要い]らな|(?:なくて|ても)\s*も?\s*(?:いい|大丈夫)|(?:ホーム|メニュー|アプリ|画面|設定|(?<!会)話|普通の(?:会話|チャット))[をにへ]\s*(?:元[にへ]\s*)?戻/u;
/**
 * 終了・やり直しで消した後 (`before` が在る) の 1 言。戻す頼みなら、消す前の続きへ戻る。迷っている話・合言葉のくり返しなら、まだ戻せることを
 * 言う (`before` を持ったままの返事)。ほかの話 (「予約を取り消して」「早起きを続けるコツは？」) なら null。`now` は、いまの状態 (終了の後は null・
 * やり直しの後は立場の問い)。`fresh` は、消したすぐ次の 1 言か —— 間にほかの話をはさんだら、「元に戻す」とはっきり言ったときだけ戻す。
 */
export function undoneTurn(before: CoachState | null, rawText: string, now: CoachState | null = null, fresh = true): CoachTurn | null {
  if (before === null) return null;
  const t = oneSpace(fold(rawText)).trim();
  if ([...t].length > 100 || t.includes('#')) return null;
  const still = (): CoachTurn => ({ ...turn(now === null ? null : askedState(now, { farewell: null, heard: t }), `まだ戻せます。「${COACH_UNDO}」と話すと、消す前の続きに戻ります。${now === null ? '' : `\n${personaAsk()}`}`, [COACH_UNDO, ...(now === null ? ['目標を決めたい'] : PERSONA_CHIPS)]), before });
  if (now !== null && EXIT_ONLY.test(t)) return { ...turn(null, `コーチを終了しました。「${COACH_UNDO}」と話すと、消す前の続きに戻ります。`, [COACH_UNDO, '目標を決めたい']), before };
  if (EXIT_ONLY.test(t) || REDO_ONLY.test(t)) return still();
  // 「売上の計画を復元して」の「売上の」・「勉強計画に戻したい」の「勉強」は、消した計画の名前。
  if (COACH_TALK.test(t.replace(/(?:[^。、,\s]{1,12}の|[^ぁ-ん。、,\s]{1,8})(?=(?:計画|目標|答え|プラン)(?!を?\s*取り?消))/gu, '')) && !UNDO_NO.test(t)) {
    const back = /(?:元|もと)[にへ]\s*戻/u.test(t);
    if (fresh ? UNDO_ASK.test(t) && !UNDO_NOT.test(t.replace(/(?:もらえ|いただけ|くれ)[^?？]{0,6}[?？]/gu, '')) : back && !UNDO_NOT.test(t) && /^[「『\s]*元に戻す|コーチ|計画|目標/u.test(t)) return keptOnTurn(before, '元に戻しました。');
    // 間にほかの話をはさんだ後の「元に戻して」には、まだ戻せることを言う (その話のことかもしれないので、戻しはしない)。
    if (back || (fresh && (UNDO_ASK.test(t) || /間違|待って|違う|え[っ、?？]|消え|消さな|消し(?:ちゃ|てしま)|消すつもり|やめな|残って|続け|キャンセル|今のなし|戻り/u.test(t)))) return still();
  }
  // 立場の問いの間の、問い・ほかの頼み・消えて困る話・計画の話は、立場の答えではない (立場が決まると、もう戻せない)。「子育て」「資格を取りたくて」は答え。
  return now !== null && now.dueFor?.heard !== t && detectPersona(rawText.trim()) !== null && /[?？]|(?<!にし|[とで]し|育|立|く|てい?)て(?:ください|下さい|ほしい)?[。.!！\s]*$|のに[。.!！…\s]*$|番.?\s*(?:終|完)|計画|目標|期限|プラン|なくな/u.test(t) ? still() : null;
}
/** 立場に関連する画面 (立場が決まる前は無い)。 */
const servicesOf = ({ persona }: CoachState): readonly ServiceId[] => (persona === null ? [] : personaOf(persona).services);
/** 終了・やり直しの案内の直後の 1 言。案内への返事なら、もう一度案内するか、続けると言う。ほかの話なら null。 */
function noteAnswer(state: CoachState, said: Farewell, rawText: string, v: string, today: string): CoachTurn | null {
  // 案内の後だけは、「わかりました、コーチを終了」「本当にやり直し」も、合言葉だけを言ったのと同じ。
  const word = v.replace(/^(?:(?:(?:わか|分か)(?:りました|った)|承知(?:しました)?|了解(?:しました|です)?|本当に|早く)[、,。.!！\s]*)+/u, '');
  if ([EXIT_ONLY, REDO_ONLY, ...(state.phase === 'review' ? [REDO_IN_REVIEW] : [])].some((re) => re.test(word))) return word === v ? null : otherTurn(state, word, today);
  if (/^進めて[。.!！]*$/u.test(v)) return null;
  // 「コーチを終了」の案内の後の「やり直して」には、やり直しの案内を返す (逆も)。
  const again = (): CoachTurn | null => otherTurn(state, `${/やり直|最初から/u.test(v) ? 'やり直し' : /終|やめ|辞め|消/u.test(v) ? 'コーチを終了' : said}？`, today);
  if (AFTER_NOTE.test(v)) return state.phase === 'review' && /進めて/u.test(v) ? turn(state, REVIEW_ASK, REVIEW_CHIPS) : again();
  if (KEEPS_ON.test(v)) return keptOnTurn(state);
  if ([...v].length > 24 || !OF_NOTE.test(v) || !COACH_TALK.test(v)) return null;
  // 決まった形でない短い返事 (「じゃあ続けます」「本当にやめたい」)。同じ話を 2 度続けたら、ふつうに読む (聞き取りの答えかもしれない)。
  const other = state.phase === 'review' || state.phase === 'active' ? otherTurn(state, rawText, today) : null;
  if (other !== null && !/^(?:計画の確認中|計画はまだ確認中|コーチは終了して|まだやり直して)/u.test(other.text)) return null;
  const t = STAYS.test(v) ? keptOnTurn(state) : again();
  return t === null || t.state === null ? t : heldTurn(state, { ...t, state: withoutAsked(t.state) });
}
/** 計画の確認中に、計画を変えず、進めてよいかとも聞かない返事をしたら、続く「はい」だけでは確定しない印を付ける。 */
const heldTurn = (state: CoachState, t: CoachTurn): CoachTurn =>
  state.phase !== 'review' || t.state?.phase !== 'review' || t.state.dueFor !== undefined || t.text.includes(GO_ASK) || changesPlan(state, t.state) ? t : { ...t, state: askedState(t.state, { farewell: null }) };
/** 計画の確認中に、ほかの係が答えた後の状態 (その係への「はい」では、計画を確定しない)。 */
export const besideTalk = (state: CoachState): CoachState => {
  // 完了にしたばかり・計画を変えたばかりの印も外す (ほかの係が答えた後の「元に戻して」で、完了を取り消さない・計画を戻さない)。
  DONE_JUST.delete(state);
  EDIT_BEFORE.delete(state);
  return state.phase === 'review' ? askedState(state, { farewell: null }) : withoutAsked(state);
};
/** 気持ちの言葉が入った話 (寄り添いが答える) に添える、コーチの話の続け方。無ければ空。危機の言葉には添えない。 */
export function coachAside(state: CoachState | null, rawText: string, emotionMarkers: readonly string[]): string {
  const t = oneSpace(fold(rawText));
  if (state === null || !containsAny(t, emotionMarkers) || !isSafeForCoach(rawText, [])) return '';
  if (EXIT_WORD.test(t)) return '\n\n(コーチは続いています。終了するなら「コーチを終了」とだけ話してください)';
  return state.phase === 'review' && /進め|始め/u.test(t) ? `\n\n(${REVIEW_ASK})` : '';
}
/** 変える頼みの動詞 (「変える」「変更して」「直したい」)。 */
const REVISE_VERB = '(?:変える|変えて|変えたい|変えます|変更(?:する|して|したい|します)?|直す|直して|直したい|直します)';
/** 変える頼みの言い終わり (「…に」「…にして」「…に変更お願いします」)。問い (「…にしてもいい？」) と打ち消しには当たらない。 */
const REVISE_END = `(?:に|へ)\\s*(?:する|して|したい|します|${REVISE_VERB})?\\s*${PLEASE}`;
/** タスクの時間の呼び方 (「#4 の時間を」「#4 の所要時間は」)。 */
const TASK_TIME_NAME = '(?:所要|作業)?時間';
/** タスクの名前の呼び方。 */
const TASK_TITLE_NAME = '(?:名前|名称|題名?|タイトル|件名)';
/** 時間の長さ (「30分」「1時間」「1時間半」「1時間10分」)。組は、時間・半・分 (時間の後ろ)・分だけ。 */
const TASK_SPAN = '(?:([0-9]{1,2})\\s*時間\\s*(半)?\\s*(?:([0-9]{1,3})\\s*分)?|([0-9]{1,3})\\s*分)間?';
/** 「#4 を30分にして」「#4 の時間を20分に変更して」「#4 は15分に」。 */
const TASK_MINUTES_SET = new RegExp(`^#\\s*([0-9]+)\\s*(?:の\\s*${TASK_TIME_NAME})?\\s*[をは]\\s*${TASK_SPAN}\\s*${REVISE_END}$`, 'u');
/** 「#4 を10分短くして」「#4 の時間を5分長くする」。 */
const TASK_MINUTES_MOVE = new RegExp(`^#\\s*([0-9]+)\\s*(?:の\\s*${TASK_TIME_NAME})?\\s*[をは]\\s*${TASK_SPAN}\\s*(短|長)く\\s*(?:する|して|したい|します)\\s*${PLEASE}$`, 'u');
/** 増やす・減らす頼みの動詞。 */
const MORE_LESS = '(?:増や|減ら)(?:す|して|したい|します)';
/** 新しい時間を言わない頼み (「#4 の時間を変えたい」「#4 の時間を増やして」「#4 の時間を短くしたい」)。 */
const TASK_MINUTES_ASK = new RegExp(`^#\\s*([0-9]+)\\s*の\\s*${TASK_TIME_NAME}\\s*[をは]\\s*(?:もっと|もう少し|少し)?\\s*(?:${REVISE_VERB}|${MORE_LESS}|(?:長|短)く\\s*(?:する|して|したい|します))\\s*${PLEASE}$`, 'u');
/** 名前を変える頼みの、: より前 (「#4 の名前を変える」「#4 の名前」)。 */
const TASK_TITLE_HEAD = new RegExp(`^#\\s*([0-9]+)\\s*の\\s*${TASK_TITLE_NAME}\\s*(?:[をは]\\s*(?:${REVISE_VERB}|書き換え(?:る|て|たい|ます))?)?\\s*${PLEASE}$`, 'u');
/** 新しい名前を言わない頼み (「#4 の名前を変えたい」)。 */
const TASK_TITLE_ASK = new RegExp(`^#\\s*([0-9]+)\\s*の\\s*${TASK_TITLE_NAME}\\s*[をは]\\s*(?:${REVISE_VERB}|書き換え(?:る|て|たい|ます))\\s*${PLEASE}$`, 'u');
/** 「#4 の名前を「新しい名前」に変えて」の、「 より前。 */
const TASK_TITLE_LEAD = new RegExp(`^#\\s*([0-9]+)\\s*の\\s*${TASK_TITLE_NAME}\\s*[をは]$`, 'u');
/** 同じく、」より後ろ。 */
const TASK_TITLE_TAIL = new RegExp(`^(?:(?:に|へ)\\s*書き換え(?:る|て|たい|ます)\\s*${PLEASE}|${REVISE_END})$`, 'u');

/** 「#4 を「新しい名前」に変えて」の、「 より前 (名前と言わない形)。 */
const BARE_TITLE_LEAD = /^#\s*([0-9]+)\s*[をは]$/u;
/**
 * 名前と言わずに、「」で言った頼み (「#4 を「請求書を送る」に変えて」) (2026-12-28)。
 * 名前の話か、期日や時間の話かが決まらないので、何も変えずに、名前を変える言い方を出して聞く (「」の中が、そのタスクに付けられる時間の長さなら、時間を変える言い方も出す)。
 * 話のぜんぶがこの頼みで、ほかの読みがどれも当たらなかったときだけ読む (「」の中が日として読める話は、先に期日の話として読まれる。
 * 聞き取りの途中と計画の確認中は、ほかの読みが必ず答えるので、ここへは来ない)。
 * 変えられない頼み (計画に無い番号・タスクでない番号・空の名前・同じ名前) には、名前を変える頼みと同じ答えを返す。直す前は、コーチが応えなかった。
 */
function bareTitleTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const quoted = /^([^「『]{1,40})[「『]([^「『」』]*)[」』]([^「『」』]{0,40})$/u.exec(rawText);
  const lead = quoted === null ? null : BARE_TITLE_LEAD.exec(hashed(plainAsk(String(quoted[1]))));
  if (quoted === null || lead === null || !TASK_TITLE_TAIL.test(plainAsk(String(quoted[3])))) return null;
  const id = Number(lead[1]);
  const done = reviseTurn(state, `#${id} の名前を変える: ${String(quoted[2])}`, today);
  const before = state.nodes.find((n) => n.id === id);
  const after = done?.state?.nodes.find((n) => n.id === id);
  if (done === null || before === undefined || after === undefined || after.title === before.title) return done;
  const said = `#${id} の名前を変える: ${after.title}`;
  // 時間を変える言い方は、話すと、そのタスクの時間が変わるときだけ出す (幅の外の長さ・いまと同じ長さ・完了した物には出さない)。
  const span = `#${id} を${plainAsk(after.title)}にする`;
  const moved = reviseTurn(state, span, today)?.state?.nodes.find((n) => n.id === id);
  const timed = moved !== undefined && moved.minutes !== before.minutes ? [span] : [];
  const other = timed.length === 0 ? `期日や時間を変えるなら、「#${id} の期日を 3月5日にして」「#${id} を 30分にして」のように話してください。` : `時間を変えるなら「${String(timed[0])}」と話してください。`;
  return turn(withoutAsked(state), `まだ何も変えていません。#${id} 「${before.title}」の名前を「${after.title}」に変えますか？ 変えるなら「${said}」と話してください。\n${other}`, [said, ...timed, '今日の予定'], servicesOf(state));
}
/** `TASK_SPAN` の組 (`at` から 4 つ) を、分にする。 */
const spanAt = (m: RegExpExecArray, at: number): number => (m[at + 3] === undefined ? Number(m[at]) * 60 + (m[at + 1] === undefined ? 0 : 30) + Number(m[at + 2] ?? '0') : Number(m[at + 3]));
/** タスクの時間・名前を変える頼みの読み。新しい値を言っていなければ null (`minutes` は、いまの分から新しい分を出す)。 */
type ReviseAsk = { readonly id: number; readonly title: string | null } | { readonly id: number; readonly minutes: ((now: number) => number) | null };
/**
 * タスクの時間・名前を変える頼みか。話のぜんぶがその頼みのときだけ読む (番号は「#4」「4番」「タスク4」)。
 * 新しい名前は、言ったままの字で受ける (: の後ろか、「」の中)。番号だけで言う「#4 を「…」に変えて」は読まない (期日の話かもしれない)。
 */
function reviseAsk(rawText: string): ReviseAsk | null {
  const raw = rawText.trim();
  const head = (v: string): string => hashed(plainAsk(v));
  const colon = /^([^:：]{1,60})[:：]([\s\S]*)$/u.exec(raw);
  const named = colon === null ? null : TASK_TITLE_HEAD.exec(head(String(colon[1])));
  if (colon !== null && named !== null) return { id: Number(named[1]), title: String(colon[2]) };
  const quoted = /^([^「『]{1,40})[「『]([\s\S]*)[」』]([^「『」』]{0,40})$/u.exec(raw);
  const lead = quoted === null ? null : TASK_TITLE_LEAD.exec(head(String(quoted[1])));
  if (quoted !== null && lead !== null && TASK_TITLE_TAIL.test(plainAsk(String(quoted[3])))) return { id: Number(lead[1]), title: String(quoted[2]) };
  const t = head(raw);
  const bare = TASK_TITLE_ASK.exec(t);
  if (bare !== null) return { id: Number(bare[1]), title: null };
  const set = TASK_MINUTES_SET.exec(t);
  if (set !== null) return { id: Number(set[1]), minutes: () => spanAt(set, 2) };
  const move = TASK_MINUTES_MOVE.exec(t);
  if (move !== null) return { id: Number(move[1]), minutes: (now) => now + spanAt(move, 2) * (move[6] === '短' ? -1 : 1) };
  const ask = TASK_MINUTES_ASK.exec(t);
  return ask === null ? null : { id: Number(ask[1]), minutes: null };
}
/**
 * タスクの時間・名前を変える 1 手 (2026-12-28)。期日も、ほかのタスクも変えない。時間は ${MIN_SPLIT_MINUTES}〜${MAX_TASK_MINUTES} 分 (保存値が読める幅)。
 * 新しい値を言わない頼み・幅の外・完了した物・タスクでない番号には、何も変えずに答える。変えた後は、戻す言い方を返事に書く
 * (すぐ次の「元に戻して」でも戻る —— `isPlainEdit`)。ほかの話なら null。直す前は、コーチが応えなかった。
 */
function reviseTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const ask = reviseAsk(rawText);
  if (ask === null) return null;
  const { id } = ask;
  const from = withoutAsked(state);
  const related = servicesOf(state);
  const still = (text: string, chips: readonly string[] = afterMove(state)): CoachTurn => turn(from, `${text}何も変えていません。`, chips, related);
  if (state.phase !== 'active') return still('タスクの名前と時間は、計画を確定した後に変えられます。');
  const node = state.nodes.find((n) => n.id === id);
  if (node === undefined) return still(`${id} 番のタスクは、計画にありません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて']);
  if (node.kind !== 'task') return still(`#${id} は、タスクではありません (名前と時間を変えられるのは、タスクだけです)。`, ['全体を見せて']);
  const name = `#${id} 「${node.title}」`;
  const put = (changed: GoalNode): CoachState => ({ ...from, nodes: from.nodes.map((n) => (n.id === id ? changed : n)) });
  if ('title' in ask) {
    const title = clampText(ask.title ?? '', MAX_TITLE_CHARS);
    if (BLANK_TITLE.test(title)) return still(`${name}の新しい名前を、「#${id} の名前を変える: 新しい名前」のように、: の後ろに書いてください。`);
    if (title === node.title) return still(`#${id} は、もうその名前です。`);
    return turn(put({ ...node, title }), `#${id} の名前を「${node.title}」から「${title}」に変えました。期日も時間も変えていません。\n戻すなら「#${id} の名前を変える: ${node.title}」と話してください。`, ['今日の予定', '全体を見せて'], related);
  }
  if (node.done) return still(`#${id} は、すでに完了しているので、時間は変えません。`);
  const say = (m: number): string => `#${id} を ${m}分にする`;
  if (ask.minutes === null) {
    const picks = [15, 30, 45].filter((m) => m !== node.minutes).slice(0, 2).map(say);
    return still(`${name}は、いま ${node.minutes}分 です。何分にしますか？ 「${String(picks[0])}」のように話してください (${MIN_SPLIT_MINUTES}〜${MAX_TASK_MINUTES} 分)。`, [...picks, '今日の予定']);
  }
  const minutes = ask.minutes(node.minutes);
  if (minutes === node.minutes) return still(`#${id} は、もう ${minutes}分 です。`);
  if (minutes < MIN_SPLIT_MINUTES || minutes > MAX_TASK_MINUTES) {
    return still(`タスクの時間は、${MIN_SPLIT_MINUTES}〜${MAX_TASK_MINUTES} 分で言ってください (${name}は、いま ${node.minutes}分)。${minutes > MAX_TASK_MINUTES ? 'もっと掛かる作業は、「追加: ○○」でタスクを分けて足せます。' : ''}`);
  }
  const next = put({ ...node, minutes });
  return turn(next, `${name}の時間を ${node.minutes}分 から ${minutes}分 に変えました。期日は変えていません。\n戻すなら「${say(node.minutes)}」と話してください。\n\n${renderPlan(next, today)}`, [say(node.minutes), ...planChips(next, today)], related);
}
/** 毎日の使える時間の呼び方 (「使える時間」「1日に使える時間」「毎日の作業時間」「1日の時間」)。 */
const DAILY_TIME = '(?:(?:1日|毎日|平日|日々)(?:に|の|あたりの?|当たりの?)?\\s*(?:使える|かけられる|取れる|作業)?時間|(?:使える|かけられる|取れる)時間)';
/** 「使える時間を2時間に変えて」「1日の時間を30分にする」「1日30分にして」「毎日2時間に増やしたい」。 */
const DAILY_SET = new RegExp(`^(?:${DAILY_TIME}\\s*[をは]|(?:1日|毎日|平日)\\s*(?:に|は)?)\\s*${TASK_SPAN}\\s*(?:に|へ)\\s*(?:する|して|したい|します|${REVISE_VERB}|${MORE_LESS})?\\s*${PLEASE}$`, 'u');
/** 新しい時間を言わない頼み (「使える時間を変えたい」「1日の時間を増やしたい」)。 */
const DAILY_ASK = new RegExp(`^${DAILY_TIME}\\s*[をは]\\s*(?:${REVISE_VERB}|${MORE_LESS})\\s*${PLEASE}$`, 'u');
/** 何の時間かを言わずに、増やす・減らすと言った頼み (「時間を増やして」「時間を減らしたい」)。毎日の使える時間の話として、何分にするかを聞く (タスクの時間の言い方も添える)。 */
const BARE_TIME_ASK = new RegExp(`^(?:もっと|もう少し|少し)?\\s*時間\\s*[をは]\\s*(?:もっと|もう少し|少し)?\\s*${MORE_LESS}\\s*${PLEASE}$`, 'u');
/** 今日だけの時間を言う、言い終わり (「…しかない」「…だけ」「…使える」「…にして」)。 */
const TODAY_TAIL = '(?:しか\\s*(?:ない|無い|ありません|(?:でき|出来|取れ|使え|やれ)(?:ない|ません))(?:です)?|だけ(?:です|にする|にして|やる|やります|できる|できます|使える|使えます)?|(?:使え|でき|出来|取れ|やれ)(?:る|ます)|に\\s*(?:する|して|したい|します))';
/** 「今日は30分しかない」「今日は30分だけ」「今日は2時間使える」「今日だけ45分にして」。 */
const TODAY_SET = new RegExp(`^(?:今日|本日)(?:は|だけは?)?[、,\\s]*(?:(?:使える|取れる|作業)?時間(?:は|が)\\s*)?${TASK_SPAN}\\s*${TODAY_TAIL}\\s*${PLEASE}$`, 'u');
/** 時間を言わない「今日は時間がない」。 */
const TODAY_FEW = new RegExp(`^(?:今日|本日)は?[、,\\s]*(?:あまり|あんまり|ほとんど|全然)?\\s*時間が\\s*(?:ない|無い|ありません|(?:取れ|足り)(?:ない|ません)|少ない)(?:です)?\\s*${PLEASE}$`, 'u');
/** 今日だけの時間を、ふだんの時間に戻す言い方。 */
const TODAY_BACK_SAY = '今日の時間を元に戻す';
const TODAY_BACK = new RegExp(`^(?:今日|本日)の(?:使える)?時間\\s*[をは]\\s*(?:元|もと)に\\s*(?:戻す|戻して|戻したい|戻します)\\s*${PLEASE}$`, 'u');

/** 毎日の使える時間を変える言い方。 */
const dailySay = (minutes: number): string => `使える時間を ${minutes}分に変える`;
/** 使える時間を変える頼みの読み。`minutes` が null なら、新しい時間を言っていない。`bare` は、何の時間かを言っていない (「時間を増やして」)。 */
type HoursAsk = { readonly scope: 'daily' | 'today'; readonly minutes: number | null; readonly bare?: true } | { readonly scope: 'back' };
/** 使える時間を変える頼みか。話のぜんぶがその頼みのときだけ読む。 */
function hoursAsk(rawText: string): HoursAsk | null {
  const t = plainAsk(rawText);
  const daily = DAILY_SET.exec(t);
  if (daily !== null) return { scope: 'daily', minutes: spanAt(daily, 1) };
  if (DAILY_ASK.test(t)) return { scope: 'daily', minutes: null };
  if (BARE_TIME_ASK.test(t)) return { scope: 'daily', minutes: null, bare: true };
  const day = TODAY_SET.exec(t);
  if (day !== null) return { scope: 'today', minutes: spanAt(day, 1) };
  if (TODAY_FEW.test(t)) return { scope: 'today', minutes: null };
  return TODAY_BACK.test(t) ? { scope: 'back' } : null;
}
/** 使える時間を変えた後の返事 (進行中は今日の予定を付け、確認中は進めてよいかを聞く)。 */
function hoursReply(state: CoachState, head: string, today: string, chips: readonly string[]): CoachTurn {
  const related = servicesOf(state);
  if (state.phase === 'review') return turn(state, `${head}\n\n${GO_ASK}答えてください。`, REVIEW_CHIPS, related);
  return turn(state, `${head}\n\n${renderPlan(state, today)}`, [...chips, ...planChips(state, today)], related);
}
/** 期限までの時間が足りないという、疑ってみた点 (無ければ undefined)。 */
const timeShort = (state: CoachState, today: string): string | undefined => critique(state, today).find((c) => c.message.startsWith('必要な作業は'))?.message;
/**
 * 使える時間を変える 1 手 (2026-12-28)。タスクも期日も変えない。
 * - 毎日の時間 (「使える時間を2時間に変えて」): 聞き取りの答えを、聞き取りと同じ書き方 (「30分」) で書き換える。幅は ${MIN_DAILY_MINUTES} 分〜12 時間。計画の確認中でも変えられる。
 * - 今日だけの時間 (「今日は30分しかない」): 今日の予定だけを、その時間で組み直す (`spare`)。明日からは、ふだんの時間。
 * 新しい時間を言わない頼み・幅の外・同じ時間には、何も変えずに答える。ほかの話なら null。直す前は、コーチが応えなかった。
 */
function hoursTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const ask = hoursAsk(rawText);
  if (ask === null) return null;
  const from = withoutAsked(state);
  const related = servicesOf(state);
  const still = (text: string, chips: readonly string[] = afterMove(state)): CoachTurn => turn(from, `${text}何も変えていません。`, chips, related);
  const usual = dailyMinutesOf(state);
  const width = `${MIN_DAILY_MINUTES} 分〜${MAX_DAILY_MINUTES / 60} 時間`;
  if (ask.scope === 'daily') {
    const { minutes } = ask;
    if (minutes === null) {
      const picks = [30, 60, 120].filter((m) => m !== usual).slice(0, 2).map(dailySay);
      // 何の時間かを言わない頼みには、タスクの時間の言い方も添える (進行中で、済んでいないタスクが在るとき)。
      const task = ask.bare === true && state.phase === 'active' ? state.nodes.find((n) => n.kind === 'task' && !n.done) : undefined;
      const hint = task === undefined ? '' : `タスクの時間を変えるなら、「#${task.id} を ${String([15, 30].find((m) => m !== task.minutes))}分にする」のように、番号を付けて話してください。`;
      return still(`1 日に使える時間は、いま ${usual} 分です。何分にしますか？ 「${String(picks[0])}」のように話してください (${width})。${hint}`, [...picks, ...afterMove(state)]);
    }
    if (minutes < MIN_DAILY_MINUTES || minutes > MAX_DAILY_MINUTES) return still(`1 日に使える時間は、${width}で言ってください (いまは ${usual} 分)。`);
    if (minutes === usual) return still(`1 日に使える時間は、もう ${usual} 分です。`);
    const next: CoachState = { ...from, answers: { ...from.answers, hours: `${minutes}分` } };
    const [was, now] = [timeShort(from, today), timeShort(next, today)];
    const note = now !== undefined ? `\n⚠ ${now}` : was !== undefined ? '\n必要な作業は、期限までに使える時間に収まります。' : '';
    return hoursReply(next, `1 日に使える時間を ${usual} 分から ${minutes} 分に変えました。タスクも期日も変えていません。${note}\n戻すなら「${dailySay(usual)}」と話してください。`, today, [dailySay(usual)]);
  }
  if (state.phase !== 'active') return still('今日の予定は、計画を確定した後に使えます。');
  const spare = spareToday(state, today);
  const back = (): CoachTurn => {
    const { spare: _spare, ...next } = from;
    return turn(next, `今日の使える時間を、ふだんの ${usual} 分に戻しました。\n\n${renderPlan(next, today)}`, planChips(next, today), related);
  };
  if (ask.scope === 'back') return spare === null ? still(`今日の使える時間は、ふだんの ${usual} 分のままです。`) : back();
  const { minutes } = ask;
  if (minutes === null) {
    const picks = [30, 15, 45, 60].filter((m) => m !== (spare ?? usual)).slice(0, 2).map((m) => `今日は${m}分だけ`);
    return still(`今日は何分使えますか？ 「${String(picks[0])}」のように話すと、今日の予定をその時間で組み直します (ふだんは ${usual} 分)。今日は休むなら「今日は何もしない」と話してください。`, [...picks, '今日は何もしない', '今日の予定']);
  }
  if (minutes < MIN_SPLIT_MINUTES || minutes > MAX_DAILY_MINUTES) {
    return still(`今日の使える時間は、${MIN_SPLIT_MINUTES} 分〜${MAX_DAILY_MINUTES / 60} 時間で言ってください。${minutes < MIN_SPLIT_MINUTES ? '今日は休むなら「今日は何もしない」と話してください。' : ''}`);
  }
  if (minutes === (spare ?? usual)) return still(spare === null ? `今日の使える時間は、ふだんと同じ ${usual} 分です。` : `今日の使える時間は、もう ${spare} 分です。`);
  if (minutes === usual) return back();
  const next: CoachState = { ...from, spare: { day: today, minutes } };
  return turn(next, `今日 (${today}) だけ、使える時間を ${minutes} 分にしました (ふだんは ${usual} 分)。明日からは、ふだんの時間に戻ります。期日も計画も変えていません。\n戻すなら「${TODAY_BACK_SAY}」と話してください。\n\n${renderPlan(next, today)}`, [TODAY_BACK_SAY, ...planChips(next, today)], related);
}
/**
 * 計画を作った後に、聞き取りの答えを直したいと言う、名前の無い頼み (「前の質問に戻って」「質問に戻りたい」「答えを直したい」「聞き取りの答えを変えたい」)。
 * 話のぜんぶがこの頼みのときだけ読む (「元に戻して」「戻って」は、ひとつ前の手を戻す頼み)。
 */
const ANSWERS_BACK = new RegExp(
  `^(?:(?:(?:(?:ひと|一|1)つ)?(?:前|まえ)|さっき|直前|最初|聞き取り|質問)の)?(?:質問|問い|設問|答え|回答|聞き取り)(?:(?:に|へ|まで)\\s*(?:戻|もど)(?:る|って|して|りたい|したい|ります)|を\\s*(?:(?:答え|言い)?(?:直|なお)(?:す|して|したい)|変え(?:る|て|たい)|訂正(?:する|して|したい)|(?:間違|まちが)え(?:た|ました)))\\s*${PLEASE}[\\s。．.!！]*$`,
  'u',
);
/** 理由・指標を、コロンの後ろに書いて変える頼みの頭 (「理由を変える」「目的を変える」「指標を直して」)。組は、質問の名前。 */
const ANSWER_SET_HEAD = new RegExp(`^(理由|目的|指標|測り方)を\\s*(?:変え(?:る|て)|かえ(?:る|て)|書き換え(?:る|て)|直(?:す|して)|なお(?:す|して)|変更(?:する|して)?)\\s*${PLEASE}$`, 'u');
/** いまの答えを尋ねる言い終わり (「…は何？」「…はいつですか」「…は？」「…を教えて」)。問いの言葉が無いときは、？ が要る。 */
const SHOW_TAIL = `(?:(?:は|って)\\s*(?:(?:何|なに|なん|いつ|何分|何時間|どれ(?:くらい|ぐらい))(?:まで)?(?:ですか|でしたっけ|だっけ|でしたか|だった|でした)?[\\s。．.?？]*|[?？]+)|を\\s*(?:教えて|見せて|確認して|確認したい|知りたい|思い出したい)\\s*${PLEASE}[\\s。．.!！]*)$`;
/** 聞き取りの答えを、名前で指して尋ねる話 (「目標は何？」「期限はいつ？」「理由を教えて」)。話のぜんぶがこの問いのときだけ読む。組は、質問の名前。 */
const ANSWER_SHOW = new RegExp(`^(?:(?:私|わたし|自分|いま|今|現在)の)?(目標|目的|ゴール|理由|期限|締め?切り?|${DAILY_TIME}|指標|測り方|障害)(?:の答え)?${SHOW_TAIL}`, 'u');
/** 聞き取りの答えをまとめて尋ねる話 (「聞き取りの答えを教えて」「私の答えを見せて」)。だれの答えかを言わない「答えを教えて」は、読まない (ほかの物の答えかもしれない)。 */
const ANSWERS_SHOW = new RegExp(`^(?:(?:聞き取り|最初|私|わたし|自分)の(?:答え|回答)|聞き取りの内容)${SHOW_TAIL}`, 'u');
/** 聞き取りの答えの、返事での呼び方。 */
const ANSWER_LABEL: Readonly<Record<QuestionKey, string>> = { goal: '目標', why: '理由', due: '期限', hours: ' 1 日に使える時間', measure: '指標', blocker: '障害' };
/** 聞き取りの答えを直す頼みの読み。`key` が null なら、どの答えかを言っていない。`value` が null なら、新しい答えを言っていない。 */
interface AnswerAsk {
  readonly key: QuestionKey | null;
  readonly value: string | null;
  /** 直す頼みではなく、いまの答えを尋ねている。 */
  readonly show?: true;
}
/**
 * 計画を作った後の、聞き取りの答えを直す頼みか。話のぜんぶがその頼みのときだけ読む。
 * 「目標を変えたい」「期限を変えて」は、前からの係 (`changeTurn`) が読む。新しい答えは、打ったままの字から取る。
 */
function answerAsk(rawText: string): AnswerAsk | null {
  const raw = rawText.trim();
  const colon = /^([^:：]{1,30})[:：]([\s\S]*)$/u.exec(raw);
  const set = colon === null ? null : ANSWER_SET_HEAD.exec(plainAsk(String(colon[1])));
  if (colon !== null && set !== null) return { key: stepKey(String(set[1])) ?? null, value: String(colon[2]) };
  const t = plainAsk(raw);
  const name = STEP_NAMED.exec(t)?.[1];
  if (name !== undefined) return CHANGE_GOAL_HEAD.test(t) || CHANGE_DUE_HEAD.test(t) ? null : { key: stepKey(name) ?? null, value: null };
  if (ANSWERS_BACK.test(t)) return { key: null, value: null };
  // いまの答えを尋ねる話 (2026-12-28)。毎日の時間の呼び方 (「1日の時間」) は、頭の字からは引けないので、使える時間の質問にする。
  const shown = ANSWER_SHOW.exec(t)?.[1];
  if (shown !== undefined) return { key: stepKey(shown) ?? 'hours', value: null, show: true };
  return ANSWERS_SHOW.test(t) ? { key: null, value: null, show: true } : null;
}
/**
 * 計画を作った後 (確認中・進行中) に、聞き取りの答えを直す 1 手 (2026-12-28)。
 * - 理由・指標は、コロンの後ろに書くと変える (「理由を変える: …」)。計画は作り直さない (期日もタスクも、そのまま)。すぐ次の「元に戻して」で戻る。
 * - 名前だけの頼み (「目標を間違えた」「指標を直したい」) には、いまの答えと、直す言い方を答える。障害は、ここでは直せないと言う。
 * - 名前の無い頼み (「前の質問に戻って」「答えを直したい」) には、答えを全部並べて、それぞれの直す言い方を答える。
 * ほかの話なら null。直す前は、確認中は確認の案内だけを返し、進行中はコーチが応えなかった。
 */
function answersTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const ask = answerAsk(rawText);
  if (ask === null) return null;
  const from = withoutAsked(state);
  const related = servicesOf(state);
  const review = state.phase === 'review';
  const chips = review ? REVIEW_CHIPS : ['今日の予定', '全体を見せて'];
  // 尋ねただけの話には、「まだ何も変えていません」を付けない (変える頼みではない)。
  const still = (text: string, first: readonly string[] = []): CoachTurn => turn(from, `${ask.show === true ? '' : 'まだ何も変えていません。'}${text}`, [...first, ...chips], related);
  const said = (key: QuestionKey): string => `「${state.answers[key] ?? ''}」`;
  const daily = dailyMinutesOf(state);
  const hoursSay = dailySay(daily === 60 ? 90 : 60);
  const now: Readonly<Record<QuestionKey, string>> = {
    goal: said('goal'),
    why: said('why'),
    due: parseDue(state.answers.due ?? '', state.startedOn) ?? said('due'),
    hours: `${daily} 分`,
    measure: said('measure'),
    blocker: said('blocker'),
  };
  const fix: Readonly<Record<QuestionKey, string>> = {
    goal: '「目標を変える: 」に続けて、新しい目標を話してください',
    why: '「理由を変える: 」に続けて、新しい理由を話してください',
    due: `${changeDueExample(state, today)}のように話してください`,
    hours: `「${hoursSay}」のように話してください`,
    measure: '「指標を変える: 」に続けて、新しい指標を話してください',
    blocker: '計画を作った後は直せません (最初から答え直すなら「やり直し」とだけ話してください)',
  };
  const first: Readonly<Partial<Record<QuestionKey, readonly string[]>>> = { due: changeDueChips(state, today).slice(0, 2), hours: [hoursSay] };
  if (ask.key === null) {
    const lines = QUESTION_KEYS.map((key) => `・${ANSWER_LABEL[key].trim()}: ${now[key]} → ${fix[key]}`);
    return still(`聞き取りの答えは、次のとおりです${ask.show === true ? ' (→ の後ろは、直すときの言い方)' : '。直す物を話してください'}。\n${lines.join('\n')}`);
  }
  const label = ANSWER_LABEL[ask.key];
  if (ask.value === null) {
    if (ask.show === true && ask.key === 'blocker') return still(`いまの障害の答えは、${now.blocker}です。${fix.blocker}。`);
    return still(ask.key === 'blocker' ? `障害の答え (いまは${now.blocker}) は、${fix.blocker}。` : `${ask.key === 'hours' ? 'いま' : 'いまの'}${label}は、${now[ask.key]}${ask.key === 'due' ? ' ' : ''}です。直すなら、${fix[ask.key]}。`, first[ask.key]);
  }
  const value = clampText(ask.value, MAX_ANSWER_CHARS);
  const old = state.answers[ask.key] ?? '';
  if (value === '') return still(`新しい${label}を、コロンの後ろに書いてください (いまは「${old}」)。`);
  if (value === old) return still(`いまの${label}と同じです。`);
  const nodes = ask.key === 'why' ? state.nodes.map((n) => (n.kind === 'purpose' ? { ...n, title: value } : n)) : state.nodes;
  const next: CoachState = { ...from, answers: { ...state.answers, [ask.key]: value }, nodes };
  const head = `${ask.key === 'why' ? '🌱' : '📏'} ${label}を「${value}」に変えました (前は「${old}」)。目標・期限・タスクは、そのままです。戻すなら、すぐ次に「元に戻して」と話してください。`;
  return turn(next, `${head}${review ? `\n\n${GO_ASK}答えてください。` : ''}`, review ? REVIEW_CHIPS : ['元に戻して', ...chips], related);
}
/** 目標の期限を、週や月だけの言葉で、コロンを付けずに言った頼み (「期限を来月にして」「締め切りを3月の頭に変えて」)。話のぜんぶがこの頼みのときだけ読む。組は、日の言葉と、延ばす言葉 (「期限を7月まで延ばして」)。 */
const DUE_SPAN_ASK = new RegExp(`^(?:(?:目標|計画)の)?(?:期限|締め?切り?)[をは]\\s*(.+?)\\s*(?:(?:まで)?(?:に|へ)\\s*(?:して|する|したい|変えて|変える|変えたい|変更して)|(?:までに?|に|へ)\\s*(延ばして|伸ばして|のばして|延長して|延ばしたい|延長したい))\\s*${PLEASE}[\\s。．.!！]*$`, 'u');
/**
 * 「期限を来月にして」(2026-12-28)。「期限を変える: 来月」と話したのと同じに、何も変えずに、選べる日を出す (日は決めない)。
 * 日の言葉が、週や月だけの言葉 (`WHOLE_SPAN`) のときだけ読む。選べる日が無ければ null。
 * 直す前は、計画の確認中は確認の案内だけを返し、進行中はコーチが応えなかった。
 */
function dueSpanTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const m = DUE_SPAN_ASK.exec(plainAsk(rawText));
  const day = m?.[1];
  if (m === null || day === undefined) return null;
  // 「延ばして」と言ったら、延ばす頼みとして読む (いまの期限より早い日は、出さない)。
  const said = `期限を${m[2] === undefined ? '変える' : '延ばす'}: ${day}`;
  if (WHOLE_SPAN.exec(said)?.[0] !== day) return null;
  const unread = stepTurn(state, said, today);
  if (unread === null || unread.state === null) return null;
  const asked = withDays(unread, state, said, today);
  return asked === unread ? null : asked;
}
/** 聞き取りの質問ごとの説明 (何を聞いているか・答えをどう使うか)。質問そのものへの問いに返す。 */
const STEP_HELP: Readonly<Record<QuestionKey, string>> = {
  goal: 'ここで聞いているのは、あなたが達成したいこと (目標) です。計画は、この目標から作ります。',
  why: 'ここで聞いているのは、その目標を目指す理由 (目的) です。計画のいちばん上に置きます。',
  due: 'ここで聞いているのは、目標を達成したい日 (期限) です。この日から逆算して、計画を作ります (日付は推測しません)。',
  hours: 'ここで聞いているのは、平日 1 日に、この目標のために使える時間です。今日やることを選ぶときの目安にします。',
  measure: 'ここで聞いているのは、達成したかどうかを確かめる数字や事実 (指標) です。',
  blocker: 'ここで聞いているのは、いま進めにくくしているもの (障害) です。答えると、その対処を決めるタスクを計画に 1 つ入れます (なければ「なし」)。',
};
/** 聞き取りの答えを直すときの、質問の呼び方 (「…を間違えた」と話すと、その質問へ戻る)。 */
const STEP_FIX_NAME: Readonly<Record<QuestionKey, string>> = { goal: '目標', why: '理由', due: '期限', hours: '使える時間', measure: '指標', blocker: '障害' };
/** 質問の名前 (問いの頭に付けてよい)。 */
const STEP_WORD = `(?:目標|目的|ゴール|理由|期限|締め?切り?|${DAILY_TIME}|時間|指標|測り方|障害)`;
/** 質問の意味・答え方・例を尋ねる話 (答えではない)。話のぜんぶがこの問いのときだけ読む。 */
const STEP_META: readonly RegExp[] = [
  // 「どういう意味？」「これはどういうこと？」「理由ってどういう意味ですか」
  new RegExp(`^(?:(?:この|その|いまの|今の)?(?:質問|問い|それ|これ|${STEP_WORD})(?:は|って|とは)?\\s*)?(?:どういう|どんな)(?:意味|こと)(?:ですか|でしょうか|なの|なんですか)?[\\s。.?？]*$`, 'u'),
  // 「意味がわからない」「質問の意味が分かりません」
  new RegExp(`^(?:(?:この|その|いまの|今の)?(?:質問|問い|${STEP_WORD})の)?意味(?:が|は)?\\s*(?:(?:分|わ)か(?:らない|りません|んない)|不明)(?:です)?[\\s。.!！…]*$`, 'u'),
  // 「何を書けばいい？」「理由って何を答えればいいですか」「どう答えたらいい？」
  new RegExp(`^(?:(?:ここ|これ|${STEP_WORD})(?:は|って|には|では)?\\s*)?(?:何|なに|なん|どう|どんなこと|どんな(?:ふう|風)に)(?:を|て|と)?\\s*(?:書けば|書いたら|答えれば|答えたら|言えば|言ったら|入れれば|入れたら|話せば|話したら|入力すれば|入力したら)\\s*(?:いい|よい|良い)(?:ですか|でしょうか|の|んですか|のですか|んだろう|かな)?[\\s。.?？]*$`, 'u'),
  // 「例を教えて」「例は？」「ヒントをください」「目標の例はありますか」
  new RegExp(`^(?:(?:答え|回答|${STEP_WORD})の)?(?:具体)?(?:例|ヒント|サンプル|見本)(?:を|は|が)?\\s*(?:教えて|見せて|出して|挙げて|あげて|ある|あります|ない|ありません)?か?\\s*${PLEASE}[\\s。.!！?？]*$`, 'u'),
  // 「例えば？」「たとえばどんなの？」
  /^(?:例えば|たとえば)(?:どんな(?:の|もの|こと|感じ|答え))?[\s。.?？]*$/u,
  // 「もう一度質問を言って」「質問をもう一度」「いまの質問は何？」
  new RegExp(`^(?:(?:もう(?:一|1)(?:度|回)|もっかい)\\s*(?:質問を?)?\\s*(?:言って|聞いて|教えて|見せて)?|質問を?\\s*(?:もう(?:一|1)(?:度|回)|もっかい)(?:\\s*(?:言って|聞いて|教えて|見せて))?|(?:いまの|今の)?質問(?:は|って)\\s*(?:何|なに|なん)(?:ですか|でしたっけ|だっけ)?)\\s*${PLEASE}[\\s。.!！?？]*$`, 'u'),
];
/** 聞き取りの途中の「時間は？」「時間はどれくらい？」。 */
const STEP_TIME_SHOW = new RegExp(`^時間${SHOW_TAIL}`, 'u');
/** 答えが決まっていないと言う話 (「わからない」「思いつかない」「まだ決めていない」)。答えかもしれないので、もう一度言えば受け取る。 */
const STEP_UNSURE = /^(?:まだ|よく|ちょっと|正直|うーん|んー)?[、,\s]*(?:(?:分|わ)か(?:らない|りません|んない)|思い(?:つ|付)(?:かない|きません)|(?:決ま|きま)ってい?(?:ない|ません)|(?:決め|きめ)てい?(?:ない|ません)|浮かば(?:ない|ず)|浮かびません|考え中|未定)(?:です|な|なあ|かな|かも|ね)?[\s。.!！…]*$/u;
/**
 * 聞き取りの途中の、質問そのものへの問い (2026-12-28)。答えとして受け取らず、質問の説明を返して、聞き直す。
 * 直す前は、「理由は？」「例を教えて」「どういう意味？」が、そのまま答えとして保存されていた
 * (「障害って？」は、「「障害って？」への対処を 1 つ決める」というタスクになっていた)。
 *
 * - 質問の意味・答え方・例を尋ねる話と、質問の名前で尋ねる話 (「目標は何？」) は、何度言われても説明する。
 * - 「わからない」と、問いの形の話 (終わりが「？」「ですか」) は、答えかもしれないので、もう一度そのまま言えば受け取る (`sure`)。
 *   期限と時間は、読めた日・時間だけを受け取るので、問いの形では止めない (「3月31日でいいですか？」は、答え)。
 */
function stepAskTurn(state: CoachState, q: (typeof QUESTIONS)[number], rawText: string, plain: string, sure: boolean, asks: boolean, related: readonly ServiceId[]): CoachTurn | null {
  const options = coachOptions(state, q.key);
  const again = `(${QUESTION_KEYS.indexOf(q.key) + 1}/${QUESTIONS.length}) ${q.ask}\n${options.note}`.trimEnd();
  const reply = (head: string, heard = ''): CoachTurn =>
    turn(heard === '' ? state : askedState(state, { farewell: null, heard }), `${head}\n\n${again}${heard === '' ? '' : '\n(いまの言葉が答えなら、もう一度そのまま話してください)'}`, options.chips, related);
  const help = `${STEP_HELP[q.key]}いまの言葉は、答えとして受け取っていません。`;
  // 「時間はどれくらい？」は、使える時間の質問のこと (計画を作った後は、タスクの時間の話かもしれないので、ここでだけ読む)。
  const shown = STEP_TIME_SHOW.test(plain) ? ({ key: 'hours', value: null, show: true } as const) : answerAsk(rawText);
  if (shown?.show === true) {
    const done = QUESTION_KEYS.filter((key) => state.answers[key] !== undefined);
    if (shown.key === null) {
      const lines = done.map((key) => `・${ANSWER_LABEL[key].trim()}: 「${state.answers[key] ?? ''}」`);
      return reply(done.length === 0 ? 'まだ、答えを 1 つも受け取っていません。' : `ここまでの答えは、次のとおりです (直すなら「${STEP_FIX_NAME[done[0] ?? 'goal']}を間違えた」のように、質問の名前で話してください)。\n${lines.join('\n')}`);
    }
    if (shown.key === q.key) return reply(help);
    const label = ANSWER_LABEL[shown.key].trim();
    const answer = state.answers[shown.key];
    return reply(answer === undefined ? `「${label}」は、この後で聞く質問です。何も変えていません。` : `${label}の答えは、「${answer}」です (直すなら「${STEP_FIX_NAME[shown.key]}を間違えた」と話してください)。何も変えていません。`);
  }
  if (STEP_META.some((re) => re.test(plain))) return reply(help);
  // 期限と時間は、読めた日・時間だけを受け取る (読めなければ、読める形を案内する) ので、ここでは止めない。
  if (sure || q.key === 'due' || q.key === 'hours') return null;
  if (STEP_UNSURE.test(plain)) return reply(help, plain);
  if (asks) return reply(`いまの言葉は質問のように読めるので、まだ答えとして受け取っていません。${STEP_HELP[q.key]}`, plain);
  return null;
}
/** タスクの中身を、番号で指して尋ねる話 (「#4 は何？」「#4 の期日は？」「#4 は何分？」「#4 を見せて」)。話のぜんぶがこの問いのときだけ読む。組は、番号。 */
const TASK_SHOW = new RegExp(`^#\\s*([0-9]{1,4})\\s*(?:の\\s*(?:期日|期限|締め?切り?|時間|所要時間|名前|題名?|タイトル|内容|中身|詳細|情報|状態|優先度))?\\s*${SHOW_TAIL}`, 'u');
/**
 * タスクの中身を尋ねる話 (2026-12-28)。名前・状態・期日・時間・段階と、変える言い方を答える。何も変えない。
 * 直す前は、進行中はコーチが応えず (計画を知らない係へ回っていた)、計画の確認中は確認の案内だけを返した。
 * やり方を尋ねる話 (「#4 は何をすればいい？」) は、読まない (コーチは、タスクの進め方までは知らない)。
 * 前からの読みが答える話 (「#4 はいつまで？」= 期日の聞き返し・「#4 の優先度は？」= 様子と言い方・確認中の「#4 の期日は？」) は、そのまま。
 */
function taskShowTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const m = TASK_SHOW.exec(hashed(plainAsk(rawText)));
  if (m === null) return null;
  const from = withoutAsked(state);
  const related = servicesOf(state);
  const id = Number(m[1]);
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return turn(from, `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  const habit = isHabit(node);
  const done = node.done || (habit && !habitDue(node, today));
  const stage = state.nodes.find((n) => n.id === node.parent && n.kind === 'milestone');
  const lines = [
    `#${id} 「${node.title}」`,
    `・状態: ${habit ? `${cycleLabel(node.repeat as HabitCycle)}の習慣 (${node.repeat === 'weekly' ? '今週' : '今日'}の分は${done ? '完了' : '未完了'})` : done ? '完了' : '未完了'}`,
    ...(habit ? [] : [`・期日: ${node.due ?? 'なし'}${!done && node.due !== null && node.due < today ? ' (過ぎています)' : ''}`]),
    `・時間: ${node.minutes} 分`,
    ...(priorityOf(node) === 0 ? [] : [`・優先度: ${priorityOf(node)}`]),
    ...(stage === undefined ? [] : [`・段階: 「${stage.title}」`]),
    ...(state.phase === 'active' && !done ? [`・今日の予定: ${dailyPlan(state, today).items.some((n) => n.id === id) ? '入っています' : '入っていません'}`] : []),
  ];
  // 出す言い方は、そのまま話すと効く物だけ。
  const says = (done ? [] : [`#${id} 完了`, `#${id} の期日を延ばす: 3日間`, `#${id} を ${String([15, 30].find((min) => min !== node.minutes))}分にする`]).filter((say) => works(from, say, today));
  const how = says.length === 0 ? '' : `\n変えるときは、${says.map((say) => `「${say}」`).join('')}のように話してください。`;
  return turn(from, `${lines.join('\n')}${how}`, [...says, state.phase === 'review' ? '進めて' : '今日の予定'], related);
}
/** 一覧に並べる数の上限 (これより多いときは、残りの数を言って「全体を見せて」を案内する)。 */
const LIST_MAX = 12;
/** 一覧を尋ねる話の、物の呼び方。 */
const LIST_NOUN = '(?:タスク|やること|作業|もの|物|分|の|一覧|リスト)';
/** 一覧を尋ねる言い終わり (「…は？」「…を見せて」「…はある？」「…ある？」「…は何件ありますか」)。在るかを尋ねる形は、？ か「か」が要る。 */
const LIST_TAIL = `(?:${SHOW_TAIL}|(?:は|って|が)?\\s*(?:(?:ある|あります|いくつある|いくつあります|何件ある|何件あります)(?:か|の|かな)?[\\s。.]*[?？]+|(?:あります|いくつあります|何件あります)か[\\s。.]*)$)`;
/** 残っているタスクを尋ねる話 (「何が残ってる？」「残りのタスクを見せて」「未完了は？」「終わっていないタスクはある？」)。話のぜんぶがこの問いのときだけ読む。 */
const LIST_LEFT = new RegExp(
  `^(?:(?:まだ)?(?:何|なに|どれ)が\\s*(?:まだ)?\\s*(?:残って|のこって)い?(?:る|ます|るの|ますか)[\\s。.?？]*$|(?:(?:残り|のこり|未完了)(?:の\\s*${LIST_NOUN})?|(?:(?:残って|のこって)い?る|(?:終わって|おわって|やって|済んで|完了して)い?ない)\\s*${LIST_NOUN})\\s*${LIST_TAIL})`,
  'u',
);
/** 済んだタスクを尋ねる話 (「終わったタスクは？」「完了したタスクを見せて」「完了済みは？」)。 */
const LIST_DONE = new RegExp(`^(?:(?:完了済み|済み)(?:の\\s*${LIST_NOUN})?|(?:終わった|おわった|完了した|済んだ|(?:終わって|完了して|済んで)い?る)\\s*${LIST_NOUN})\\s*${LIST_TAIL}`, 'u');
/** 期日を過ぎたタスクを尋ねる話 (「期日を過ぎたタスクは？」「遅れているタスクはある？」「期限切れは？」)。 */
const LIST_LATE = new RegExp(
  `^(?:(?:期限切れ|期日切れ)(?:の\\s*${LIST_NOUN})?|(?:(?:期日|期限|締め?切り?)(?:を|が)?\\s*(?:過ぎた|過ぎてい?る|すぎた|切れた|切れてい?る)|遅れてい?る|遅れた)\\s*${LIST_NOUN})\\s*${LIST_TAIL}|^(?:(?:今|いま|計画|予定)(?:は|が)?\\s*)?遅れ(?:て(?:い)?(?:る|ます)|は\\s*(?:ある|あります|出て(?:い)?(?:る|ます)))(?:(?:の|ん)?(?:です)?か[\\s。.]*[?？]*|の?[\\s。.]*[?？]+)$`,
  'u',
);
/** ぜんぶ済んだかを尋ねる話 (「全部終わった？」「もうすべて完了しましたか」)。？ の無い「全部終わった」は、報告なので読まない。 */
const LIST_ALL_DONE = /^(?:もう)?(?:全部|ぜんぶ|すべて|全て)\s*(?:(?:終わった|おわった|完了した|済んだ)(?:の|かな)?[\s。.]*[?？]+|(?:終わりました|おわりました|完了しました|済みました)か[\s。.?？]*)$/u;
/**
 * タスクの一覧を尋ねる話 (2026-12-28)。残り・済んだ物・期日を過ぎた物を並べる。何も変えない。
 * 直す前は、進行中はコーチが応えず (計画を知らない係へ回っていた)、計画の確認中は確認の案内だけを返した。
 * 数だけを尋ねる話 (「あと何件？」) は、前からの読み (振り返り) が答える。
 */
function listTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const t = plainAsk(rawText);
  const kind = LIST_LEFT.test(t) ? 'left' : LIST_DONE.test(t) ? 'done' : LIST_LATE.test(t) ? 'late' : LIST_ALL_DONE.test(t) ? 'all' : null;
  if (kind === null) return null;
  const from = withoutAsked(state);
  const tasks = treeTasks(state);
  const open = [...openTasks(state.nodes)].sort((a, b) => (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31') || a.id - b.id);
  const done = tasks.filter((n) => n.done && !isHabit(n));
  const habits = tasks.filter(isHabit).length;
  const late = open.filter((n) => n.due !== null && n.due < today);
  const listed = (nodes: readonly GoalNode[], line: (n: GoalNode) => string): string =>
    [...nodes.slice(0, LIST_MAX).map(line), ...(nodes.length > LIST_MAX ? [`…ほか ${nodes.length - LIST_MAX} 件 (「全体を見せて」で、ぜんぶ見られます)`] : [])].map((v) => `\n${v}`).join('');
  const habitNote = habits === 0 ? '' : `ほかに、習慣が ${habits} 件あります。`;
  const text =
    kind === 'done'
      ? done.length === 0
        ? '完了したタスクは、まだありません。'
        : `完了したタスクは ${done.length} 件です。${listed(done, (n) => `☑ #${n.id} ${n.title}${n.doneOn === undefined ? '' : ` (${n.doneOn})`}`)}`
      : kind === 'late'
        ? late.length === 0
          ? '期日を過ぎた未完了は、ありません。'
          : `期日を過ぎた未完了は ${late.length} 件です (今日は ${today})。${listed(late, planLine)}`
        : open.length === 0
          ? `${kind === 'all' ? 'はい。' : ''}残りのタスクはありません (${done.length} 件すべて完了)。${habitNote}`
          : `${kind === 'all' ? `まだです。${open.length + done.length} 件のうち ${done.length} 件が完了で、` : ''}残りは ${open.length} 件です (期日の早い順)。${habitNote}${listed(open, planLine)}`;
  // 出す言い方は、そのまま話すと効く物だけ。
  const first = kind === 'done' ? undefined : (kind === 'late' ? late : open)[0];
  const says = (first === undefined ? [] : [kind === 'late' ? `#${first.id} できなかった` : `#${first.id} 完了`]).filter((say) => works(from, say, today));
  return turn(from, text, [...says, state.phase === 'review' ? '進めて' : '今日の予定', '全体を見せて'], servicesOf(state));
}
/** 期日の時期を言う言葉 (「今週」「来月」「2月」)。 */
const WHEN_WORD = '(今日|本日|明日|あした|あす|明後日|あさって|今週|来週|再来週|今月|来月|再来月|今年|年内|来年|[0-9]{1,2}\\s*月)';
const WHEN_DUE = '(?:期日|期限|締め?切り?|〆切り?)';
const WHEN_DO = '(?:やる|終わらせる|終える|片付ける|済ませる)';
/** その時期に期日が来るタスクを尋ねる話 (「今週が期日のタスクは？」「期日が来月のタスクを見せて」「今週中のタスクは？」)。 */
const WHEN_IN = new RegExp(
  `^(?:${WHEN_WORD}(?:が|の|に)?\\s*${WHEN_DUE}(?:の|が来る|になる)?\\s*${LIST_NOUN}?|${WHEN_DUE}が?\\s*${WHEN_WORD}中?の\\s*${LIST_NOUN}|${WHEN_WORD}中(?:に)?(?:の|${WHEN_DO})\\s*${LIST_NOUN})\\s*${LIST_TAIL}`,
  'u',
);
/** その日までに期日が来るタスクを尋ねる話 (「今週までのタスクは？」「3月10日までに終わらせるタスクは？」「期日が月末までのタスクは？」)。組は、日か時期。 */
const WHEN_UNTIL = new RegExp(`^(?:${WHEN_DUE}が?\\s*)?([^#、。]{1,12}?)\\s*まで(?:に)?(?:の|${WHEN_DO})\\s*${LIST_NOUN}\\s*${LIST_TAIL}`, 'u');
/** 今日から数えた長さの内に期日が来るタスクを尋ねる話 (「3日以内が期日のタスクは？」「1週間以内のタスクは？」)。組は、長さ。 */
const WHEN_WITHIN = new RegExp(`^(?:${WHEN_DUE}が?\\s*)?(?:あと)?\\s*(${ONE_LENGTH})\\s*以内(?:に|が|の)?\\s*(?:${WHEN_DUE}(?:の|が来る|になる)?)?\\s*${LIST_NOUN}\\s*${LIST_TAIL}`, 'u');
/** 期日が近いタスクを尋ねる話 (「期日が近いタスクは？」「もうすぐ締め切りのタスクは？」)。近いは、今日から `WHEN_NEAR_DAYS` 日以内 (返事で、その範囲を言う)。 */
const WHEN_NEAR = new RegExp(`^(?:${WHEN_DUE}が?\\s*(?:近い|迫ってい?る|もうすぐの?)|もうすぐ\\s*${WHEN_DUE}(?:の|が来る|になる)?)\\s*${LIST_NOUN}\\s*${LIST_TAIL}`, 'u');
const WHEN_NEAR_DAYS = 7;
/** 時期を言う言葉の、暦の範囲 (週は月曜〜日曜・月は 1 日〜末日・月の名前は、次に来るその月)。読めなければ null。 */
function whenRange(word: string, today: string): readonly [string, string] | null {
  const w = word.replace(/\s/gu, '');
  const near = [/^(?:今日|本日)$/u, /^(?:明日|あした|あす)$/u, /^(?:明後日|あさって)$/u].findIndex((re) => re.test(w));
  const day = near < 0 ? null : addIsoDays(today, near);
  if (day !== null) return [day, day];
  const sunday = isoWeekday(today);
  const week = ['今週', '来週', '再来週'].indexOf(w);
  const monday = week < 0 || sunday === null ? null : addIsoDays(today, week * 7 - ((sunday + 6) % 7));
  const weekEnd = monday === null ? null : addIsoDays(monday, 6);
  if (monday !== null && weekEnd !== null) return [monday, weekEnd];
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const rel = ['今月', '来月', '再来月'].indexOf(w);
  const named = /^([0-9]{1,2})月$/u.exec(w);
  if (rel >= 0 || named !== null) {
    const m = named === null ? month + rel : Number(named[1]);
    if (m < 1 || (named !== null && m > 12)) return null;
    const y = named === null ? year + (m > 12 ? 1 : 0) : m < month ? year + 1 : year;
    const mm = ((m - 1) % 12) + 1;
    return [`${y}-${String(mm).padStart(2, '0')}-01`, lastOfMonth(y, mm)];
  }
  if (w === '今年' || w === '年内') return [`${year}-01-01`, `${year}-12-31`];
  if (w === '来年') return [`${year + 1}-01-01`, `${year + 1}-12-31`];
  return null;
}
/** 日か時期の言葉の頭。人や物の名前が前に付く話 (「田中さんの3月10日」) の中の日付を、拾わない。 */
const UNTIL_HEAD = /^(?:[0-9]|今(?:日|週|月|年|度)|本日|再?来(?:週|月|年)|明(?:日|後日)|あ(?:した|す|さって|と)|年(?:内|末|度|明)|月末|週(?:末|明)|[月火水木金土日]曜|半|[一二三四五六七八九十]|令和)/u;
/** 「〜まで」の日 (時期の言葉は、その終わり)。読めなければ null。 */
const untilDay = (word: string, today: string): string | null => (UNTIL_HEAD.test(word) ? (whenRange(word, today)?.[1] ?? parseDue(word, today)) : null);
/**
 * 期日の時期でタスクを尋ねる話 (「今週が期日のタスクは？」「来週までのタスクは？」「期日が近いタスクは？」) (2026-12-29)。
 * その範囲に期日が来る未完了のタスクを、期日の早い順に並べる。何も変えない。**返事で、範囲の日付を言う** (「今週」「近い」の読み方を、利用者が確かめられる)。
 * 範囲を読めない話 (「会議までのタスクは？」) は、読まない。直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 */
function whenTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const t = plainAsk(rawText);
  const [within, until, inside] = [WHEN_WITHIN.exec(t), WHEN_UNTIL.exec(t), WHEN_IN.exec(t)];
  const nearEnd = WHEN_NEAR.test(t) ? addIsoDays(today, WHEN_NEAR_DAYS) : null;
  const withinEnd = within === null ? null : extendedDay(today, String(within[1]));
  const untilEnd = until === null ? null : untilDay(String(until[1]), today);
  const span = inside === null ? null : whenRange(String(inside[1] ?? inside[2] ?? inside[3]), today);
  // 範囲: [始まり (無ければ、その日までのぜんぶ), 終わり, 呼び名]
  const range: readonly [string | null, string, string] | null =
    nearEnd !== null
      ? [today, nearEnd, `期日が今日から ${nearEnd} まで (${WHEN_NEAR_DAYS} 日以内) の未完了`]
      : withinEnd !== null
        ? [today, withinEnd, `期日が今日から ${withinEnd} までの未完了`]
        : untilEnd !== null
          ? [null, untilEnd, `期日が ${untilEnd} までの未完了`]
          : span !== null
            ? [span[0], span[1], `期日が ${span[0] === span[1] ? span[0] : `${span[0]}〜${span[1]}`} の未完了`]
            : null;
  if (range === null) return null;
  const [start, end, label] = range;
  const from = withoutAsked(state);
  const open = [...openTasks(state.nodes)].filter((n) => n.due !== null).sort((a, b) => String(a.due).localeCompare(String(b.due)) || a.id - b.id);
  const hit = open.filter((n) => String(n.due) <= end && (start === null || String(n.due) >= start));
  const late = hit.filter((n) => String(n.due) < today).length;
  const lateOut = open.filter((n) => String(n.due) < today && !hit.includes(n)).length;
  const next = open.find((n) => String(n.due) > end);
  const lines = [...hit.slice(0, LIST_MAX).map(planLine), ...(hit.length > LIST_MAX ? [`…ほか ${hit.length - LIST_MAX} 件 (「全体を見せて」で、ぜんぶ見られます)`] : [])].map((v) => `\n${v}`).join('');
  const head =
    hit.length === 0
      ? `${label}は、ありません (今日は ${today})。${next === undefined ? '' : `その後でいちばん近い期日は、#${next.id} 「${next.title}」の ${String(next.due)} です。`}`
      : `${label}は ${hit.length} 件です (今日は ${today})。${late === 0 ? '' : `うち ${late} 件は、期日を過ぎています。`}${lines}`;
  const text = `${head}${lateOut === 0 ? '' : `\nほかに、期日を過ぎた未完了が ${lateOut} 件あります (「期日を過ぎたタスクは？」で見られます)。`}`;
  const says = (hit[0] === undefined ? [] : [`#${hit[0].id} 完了`]).filter((say) => works(from, say, today));
  return turn(from, text, [...says, state.phase === 'review' ? '進めて' : '今日の予定', '全体を見せて'], servicesOf(state));
}
/** 問いの終わり (「？」「ですか」「を教えて」)。 */
const LEFT_TAIL = `(?:(?:です|でしょう)?(?:か|の|かな)?[\\s。.]*[?？]*|か?(?:を)?\\s*(?:教えて|知りたい)\\s*${PLEASE}[\\s。.!！]*)$`;
/** 目標の日の呼び名 (コーチの言い方では「期限」)。 */
const LEFT_GOAL = '(?:期限|目標|ゴール|最後|期日|締め?切り?|〆切り?)(?:の日)?';
/** 残りの日数を尋ねる話 (「期限まであと何日？」「あと何日ある？」「残り日数は？」)。 */
const LEFT_DAYS = new RegExp(
  `^(?:(?:${LEFT_GOAL}まで(?:は|に|で|の)?[、\\s]*)?(?:あと|残り|のこり)\\s*(?:は)?\\s*(?:何日(?:間)?(?:\\s*(?:ある|あります|残って(?:い)?(?:る|ます)|くらい|ぐらい))?|(?:の)?日数(?:は|って)?)|${LEFT_GOAL}まで(?:は|に|で)?[、\\s]*何日(?:間)?(?:\\s*(?:ある|あります|くらい|ぐらい))?)${LEFT_TAIL}`,
  'u',
);
/** 残りの作業の時間を尋ねる話 (「残り何時間？」「合計で何時間かかる？」「残りの作業時間は？」)。 */
const LEFT_WORK = new RegExp(
  `^(?:(?:残り|のこり|あと|全部で|ぜんぶで|合計で?|トータルで?)\\s*(?:は)?\\s*(?:何時間|何分|どれ(?:くらい|ぐらい)|どのくらい)(?:\\s*(?:かかる|かかります|かかりそう|必要|ある|あります|残って(?:い)?(?:る|ます)))?|(?:残り|のこり|全部|ぜんぶ|合計|全体)(?:の)?\\s*(?:作業|タスク)?(?:の)?\\s*(?:時間|作業時間|作業量|所要時間)(?:は|って)?)${LEFT_TAIL}`,
  'u',
);
/** 間に合うかを尋ねる話 (「間に合う？」「このペースで終わる？」「期限に間に合いますか」)。問いの印 (「？」「か」) が要る。 */
const LEFT_FIT = new RegExp(
  `^(?:${LEFT_GOAL}(?:に|まで(?:に)?)(?:は)?[、\\s]*)?(?:これで|この(?:まま|ペース|調子)(?:で)?(?:なら|だと)?[、\\s]*)?(?:間に合(?:う|います|いそう|いそうです)|終わ(?:る|ります|りそう|りそうです)|達成でき(?:る|ます|そう|そうです))(?:(?:か|かな|の|でしょうか|ですか)[\\s。.]*[?？]*|[\\s。.]*[?？]+)$`,
  'u',
);
/** 分の言い方 (60 分からは、時間も添える)。 */
const leftMinutes = (m: number): string => (m < 60 ? `${m} 分` : `${m} 分 (${Math.floor(m / 60)} 時間${m % 60 === 0 ? '' : ` ${m % 60} 分`})`);
/** その日までの日数の言い方 (今日を過ぎていれば、過ぎた日数)。読めなければ null。 */
function leftDays(day: string, today: string): string | null {
  const d = isoDaysBetween(today, day);
  return d === null ? null : d > 0 ? `あと ${d} 日` : d === 0 ? '今日' : `${-d} 日過ぎています`;
}
/**
 * 番号を 1 つ言って、期日までの日数を尋ねる話 (「#4 の期日まであと何日？」「#4 まで何日？」) (2026-12-29)。そのタスクの期日で答える。何も変えない。
 * 直す前は、期日を変えたい話として「いつにしますか？」と聞き返すか、コーチが応えなかった。期日の話 (`taskDueTalk`) より先に読む。
 */
function leftTaskTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const h = numbered(plainAsk(rawText));
  const id = taskIdsIn(h)[0];
  const own = state.nodes.find((x) => x.id === id && x.kind === 'task' && !isHabit(x));
  if (own === undefined || own.due === null) return null;
  const rest = h.replace(/#\s*[0-9]+/u, '').replace(titleOf(state, own.id), '').replace(/^\s*(?:の(?:タスク|件|やつ)?)?\s*(?:は|って)?\s*/u, '').replace(/^まで/u, '期日まで');
  const left = leftDays(own.due, today);
  if (left === null || !LEFT_DAYS.test(rest)) return null;
  const from = withoutAsked(state);
  const text = own.done
    ? `#${own.id} 「${own.title}」は、完了しています (期日は ${own.due})。`
    : `#${own.id} 「${own.title}」の期日 (${own.due}) ${left === '今日' ? 'は、今日です' : left.startsWith('あと') ? `まで、${left}です` : `を、${left}`} (今日は ${today})。`;
  const says = [`#${own.id} 完了`].filter((say) => works(from, say, today));
  return turn(from, text, [...says, state.phase === 'review' ? '進めて' : '今日の予定', '全体を見せて'], servicesOf(state));
}
/**
 * 残りの数字を尋ねる話 (「期限まであと何日？」「残りの作業時間は？」「間に合う？」) (2026-12-29)。
 * 計画から数えた数字だけを答える (未完了の件数と見込みの合計・1 日に使える時間で割った日数・期限までの日数・いちばん近い期日)。何も変えない。
 * **間に合うかどうかは、決めない** (数字だけを言う)。直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 */
function leftTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const plain = plainAsk(rawText);
  const kind = LEFT_DAYS.test(plain) ? 'days' : LEFT_WORK.test(plain) ? 'work' : LEFT_FIT.test(plain) ? 'fit' : null;
  if (kind === null) return null;
  const from = withoutAsked(state);
  const open = openTasks(state.nodes);
  const total = open.reduce((sum, n) => sum + n.minutes, 0);
  const daily = dailyMinutesOf(state);
  const end = periodEnd(state);
  const endLeft = end === null ? null : leftDays(end, today);
  const dated = open.flatMap((n) => (n.due === null ? [] : [{ id: n.id, title: n.title, due: n.due }])).sort((a, b) => a.due.localeCompare(b.due) || a.id - b.id);
  const near = dated[0];
  const nearLeft = near === undefined ? null : leftDays(near.due, today);
  const late = dated.filter((n) => n.due < today).length;
  const habits = state.nodes.filter((n) => n.kind === 'task' && isHabit(n)).length;
  const workLine = open.length === 0 ? '未完了のタスクは、ありません' : `未完了 ${open.length} 件の見込みの合計は、${leftMinutes(total)} です`;
  const endLine = end === null || endLeft === null ? '期限 (目標の日) は、決まっていません' : `期限 (目標の日) の ${end} ${endLeft === '今日' ? 'は、今日です' : endLeft.startsWith('あと') ? `まで、${endLeft}です` : `を、${endLeft}`}`;
  const lines = [
    ...(kind === 'work' ? [] : [`${workLine}。`]),
    ...(open.length === 0 ? [] : [`1 日に使える時間 (${daily} 分) で割ると、${Math.ceil(total / daily)} 日分です。`]),
    ...(kind === 'days' ? [] : [`${endLine}。`]),
    ...(near === undefined || nearLeft === null ? [] : [`いちばん近い期日は、#${near.id} 「${near.title}」の ${near.due} です (${nearLeft})。`]),
    ...(late === 0 ? [] : [`期日を過ぎた未完了が ${late} 件あります (「期日を過ぎたタスクは？」で見られます)。`]),
    ...(habits === 0 ? [] : [`習慣 ${habits} 件は、数に入れていません。`]),
  ];
  const head = kind === 'days' ? `${endLine} (今日は ${today})。` : kind === 'work' ? `${workLine} (今日は ${today})。` : `間に合うかどうかは、コーチは決めません。数字だけ言います (今日は ${today})。`;
  return turn(from, `${head}${lines.map((v) => `\n・${v}`).join('')}`, [state.phase === 'review' ? '進めて' : '今日の予定', '全体を見せて'], servicesOf(state));
}
/** 選び出す問いの言い終わり (「…のタスクは？」「…のはどれ？」「…順に並べて」)。 */
const SORT_TAIL = `(?:${LIST_TAIL}|(?:は|って)?\\s*(?:どれ|何|なに)(?:です|だっけ)?(?:か(?:な)?)?[\\s。.]*[?？]*$)`;
const SORT_ORDER = `順(?:番)?(?:に|で)\\s*(?:並べて|見せて|教えて)\\s*${PLEASE}[\\s。.!！]*$`;
const SORT_MOST = '(?:一番|いちばん|最も|もっとも)';
/** 期日の近い物を尋ねる話 (「一番近い期日は？」「締め切りが近いのはどれ？」「期日が近い順に見せて」)。 */
const SORT_DUE = new RegExp(
  `^(?:${SORT_MOST}\\s*${WHEN_DUE}が?\\s*近い\\s*${LIST_NOUN}\\s*${SORT_TAIL}|${WHEN_DUE}が?\\s*(?:${SORT_MOST}\\s*)?近い\\s*(?:${LIST_NOUN}\\s*${SORT_TAIL}|${SORT_ORDER})|(?:${SORT_MOST}\\s*近い|直近の)\\s*${WHEN_DUE}(?:の\\s*${LIST_NOUN})?\\s*${SORT_TAIL}|${WHEN_DUE}の?(?:早い)?\\s*${SORT_ORDER})`,
  'u',
);
/** 見込みの短い物を尋ねる話 (「すぐ終わるタスクは？」「一番短いタスクは？」「時間が短い順に見せて」)。 */
const SORT_SHORT = new RegExp(
  `^(?:${SORT_MOST}\\s*)?(?:時間が\\s*)?(?:${SORT_MOST}\\s*)?(?:(?:すぐ(?:に)?|早く|はやく)\\s*(?:終わる|おわる|終わりそうな|できる|片付く)|短い|かからない|短時間で(?:できる|終わる))\\s*(?:${LIST_NOUN}\\s*${SORT_TAIL}|${SORT_ORDER})`,
  'u',
);
/** 見込みの長い物を尋ねる話 (「時間がかかるタスクは？」「一番長いタスクはどれ？」)。 */
const SORT_LONG = new RegExp(`^(?:${SORT_MOST}\\s*)?(?:時間(?:が|の)\\s*)?(?:${SORT_MOST}\\s*)?(?:かかる|長い|長くかかる)\\s*(?:${LIST_NOUN}\\s*${SORT_TAIL}|${SORT_ORDER})`, 'u');
/** 見込みがその分に収まる物を尋ねる話 (「30分以内で終わるタスクは？」「15分でできるタスクは？」)。組は、数と単位。 */
const SORT_WITHIN = new RegExp(`^([0-9]{1,3})\\s*(分|時間)\\s*(?:以内|以下)?\\s*(?:で|に|の)?\\s*(?:終わる|おわる|できる|片付く|済む)\\s*${LIST_NOUN}\\s*${SORT_TAIL}`, 'u');
/** 優先度の高い物を尋ねる話 (「優先度が高いタスクは？」「優先度順に見せて」「一番大事なタスクは？」)。組は、大事さで尋ねた印。 */
const SORT_HIGH = new RegExp(`^(?:${SORT_MOST}\\s*)?(?:優先度(?:が|の)\\s*(?:${SORT_MOST}\\s*)?高い|優先度を上げ(?:た|てある|てい?る)|優先(?:する|の)|(大事な|大切な|重要な|優先すべき))\\s*(?:${LIST_NOUN}\\s*${SORT_TAIL}|${SORT_ORDER})|^優先度?の?(?:高い)?\\s*${SORT_ORDER}`, 'u');
/** 優先度の低い物を尋ねる話 (「優先度が低いタスクは？」「優先度を下げたタスクは？」「後回しにできるタスクは？」)。組は、後回しにできるかで尋ねた印。 */
const SORT_LOW = new RegExp(`^(?:${SORT_MOST}\\s*)?(?:優先度(?:が|の)\\s*(?:${SORT_MOST}\\s*)?低い|優先度を下げ(?:た|てある|てい?る)|((?:後回し|あとまわし)(?:に(?:できる|していい|してもいい)|でいい|でもいい)|急がない|急ぎ(?:では|じゃ|で)ない))\\s*(?:${LIST_NOUN}\\s*${SORT_TAIL}|${SORT_ORDER})`, 'u');
const SORT_MAX = 5;
/**
 * タスクを選び出す話 (「一番近い期日は？」「すぐ終わるタスクは？」「優先度が高いタスクは？」) (2026-12-29)。
 * 計画に在る数字 (期日・見込みの分・優先度の印) の順に並べる (`SORT_MAX` 件まで)。何も変えない。**大事かどうかは、決めない** (優先度を上げてある物を言う)。
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 */
function sortTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const t = plainAsk(rawText);
  const [within, high, low] = [SORT_WITHIN.exec(t), SORT_HIGH.exec(t), SORT_LOW.exec(t)];
  const cap = within === null ? null : Number(within[1]) * (within[2] === '時間' ? 60 : 1);
  const kind = SORT_DUE.test(t) ? 'due' : SORT_SHORT.test(t) ? 'short' : SORT_LONG.test(t) ? 'long' : high !== null ? 'high' : low !== null ? 'low' : null;
  if (cap === null && kind === null) return null;
  const from = withoutAsked(state);
  const byDue = (a: GoalNode, b: GoalNode): number => (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31') || a.id - b.id;
  const open = [...openTasks(state.nodes)].sort(byDue);
  const hit =
    cap !== null
      ? open.filter((n) => n.minutes <= cap)
      : kind === 'short'
        ? [...open].sort((a, b) => a.minutes - b.minutes || byDue(a, b))
        : kind === 'long'
          ? [...open].sort((a, b) => b.minutes - a.minutes || byDue(a, b))
          : kind === 'high'
            ? open.filter((n) => priorityOf(n) > 0).sort((a, b) => priorityOf(b) - priorityOf(a) || byDue(a, b))
            : kind === 'low'
              ? open.filter((n) => priorityOf(n) < 0).sort((a, b) => priorityOf(a) - priorityOf(b) || byDue(a, b))
              : open;
  const lines = [...hit.slice(0, SORT_MAX).map(planLine), ...(hit.length > SORT_MAX ? [`…ほか ${hit.length - SORT_MAX} 件 (「全体を見せて」で、ぜんぶ見られます)`] : [])].map((v) => `\n${v}`).join('');
  const label = cap !== null ? `見込みが ${cap} 分までの未完了` : kind === 'high' ? '優先度を上げてある未完了' : kind === 'low' ? '優先度を下げてある未完了' : '未完了';
  const order = kind === 'short' ? '見込みの短い順' : kind === 'long' ? '見込みの長い順' : kind === 'high' ? '優先度の高い順' : kind === 'low' ? '優先度の低い順' : '期日の早い順';
  const note = high?.[1] !== undefined ? 'どれが大事かは、コーチは決めません。' : low?.[1] !== undefined ? 'どれを後回しにできるかは、コーチは決めません。' : '';
  const says = (hit[0] === undefined ? [] : [`#${hit[0].id} 完了`]).filter((say) => works(from, say, today));
  // 上げる・下げる言い方は、例なので文で言うだけ (押すと行うボタンにはしない)。
  const way = kind === 'high' ? '上げ' : '下げ';
  const change = open.map((n) => `#${n.id} の優先度を${way}て`).find((say) => works(from, say, today));
  const none = `${label}は、ありません (今日は ${today})。${(kind === 'high' || kind === 'low') && change !== undefined ? `${way}るなら、「${change}」のように話してください (番号は例です)。` : ''}`;
  const text = `${note}${hit.length === 0 ? none : `${label}は ${hit.length} 件です (${order}・今日は ${today})。${lines}`}`;
  return turn(from, text, [...says, state.phase === 'review' ? '進めて' : '今日の予定', '全体を見せて'], servicesOf(state));
}
/** 段階 (マイルストーン) を尋ねる話 (「マイルストーンは？」「段階を見せて」「次のマイルストーンはいつ？」「今どの段階？」)。組は、いまの段階だけを尋ねた印。 */
const STAGE_NAME = '(?:マイルストーン|(?:計画の)?段階|フェーズ|中間目標)';
const STAGE_ASK = new RegExp(
  `^(?:(?:(次の|つぎの|今の|いまの|現在の|直近の)\\s*)?${STAGE_NAME}(?:の\\s*(?:一覧|リスト|期日|締め?切り?|日付))?\\s*(?:${LIST_TAIL}|(?:は|って)?\\s*(?:どれ|どこ|いくつ|何個)(?:です)?(?:か(?:な)?)?[\\s。.]*[?？]*$)|((?:今|いま|現在)(?:は)?\\s*どの)\\s*${STAGE_NAME}(?:です)?(?:か(?:な)?)?[\\s。.]*[?？]*$)`,
  'u',
);
/**
 * 段階の中のタスクを尋ねる話 (「今の段階のタスクは？」「最初の段階のタスクを見せて」「2番目の段階で何が残ってる？」)。組は、順番の数・段階の言い方。
 */
const STAGE_TASKS = new RegExp(
  `^((?:最初の|最後の|次の|つぎの|今の|いまの|現在の|第\\s*(?:[0-9]{1,2}|[一二三四五六七八九])\\s*の?|(?:[0-9]{1,2}|[一二三四五六七八九])\\s*(?:番目|つ目|個目)の)\\s*${STAGE_NAME})(?:(?:の|で)\\s*(?:やる|残りの|残って(?:い)?る)?\\s*${LIST_NOUN}\\s*${LIST_TAIL}|(?:で|に)(?:は)?\\s*(?:何|なに)(?:を\\s*(?:やる|する)|が\\s*(?:残って(?:い)?(?:る|ます)|ある|あります))(?:の)?(?:です)?(?:か(?:な)?)?[\\s。.]*[?？]*$)`,
  'u',
);
/** いまの段階の、次の段階を言う話 (「次の段階」「次のフェーズ」)。「次のマイルストーン」は、これから着く、いまの段階の目印のこと。 */
const STAGE_AFTER = /^(?:次|つぎ)の\s*(?:計画の)?(?:段階|フェーズ)/u;
/** 段階の中のタスク (習慣も) を、計画の順に並べる。段階を決められなければ、段階の数を言う。何も変えない。 */
function stageTasksTurn(state: CoachState, word: string, today: string): CoachTurn {
  const from = withoutAsked(state);
  const tail = [state.phase === 'review' ? '進めて' : '今日の予定', '全体を見せて'];
  const inside = (n: GoalNode): readonly GoalNode[] => state.nodes.filter((x) => x.parent === n.id && x.kind === 'task');
  const stages = state.nodes.filter((n) => n.kind === 'milestone');
  const now = stages.findIndex((n) => inside(n).some((x) => !isHabit(x) && !x.done));
  const kanji = '一二三四五六七八九'.split('').findIndex((c) => word.includes(c));
  const digit = /[0-9]+/u.exec(word);
  const at = word.startsWith('最初の') ? 0 : word.startsWith('最後の') ? stages.length - 1 : digit !== null ? Number(digit[0]) - 1 : kanji >= 0 ? kanji : now < 0 ? -1 : STAGE_AFTER.test(word) ? now + 1 : now;
  const stage = stages[at];
  if (stage === undefined) {
    const why = digit === null && kanji < 0 && now >= 0 ? `いまの段階「${stages[now]?.title ?? ''}」が、最後の段階です` : digit === null && kanji < 0 ? '未完了のタスクが残る段階は、ありません' : 'その段階は、ありません';
    return turn(from, `${why} (段階は ${stages.length} つ・今日は ${today})。`, tail, servicesOf(state));
  }
  const all = inside(stage);
  const own = all.filter((x) => !isHabit(x));
  const done = own.filter((x) => x.done).length;
  const habits = all.length - own.length;
  const lines = [...all.slice(0, LIST_MAX).map((x) => (x.done && !isHabit(x) ? planLine(x).replace('☐', '☑') : planLine(x))), ...(all.length > LIST_MAX ? [`…ほか ${all.length - LIST_MAX} 件 (「全体を見せて」で、ぜんぶ見られます)`] : [])].map((v) => `\n${v}`).join('');
  return turn(from, `${at + 1} 番目の段階「${stage.title}」(〜${stage.due ?? '期日なし'})${at === now ? ' は、いまの段階です。' : ' です。'}未完了 ${own.length - done} 件・完了 ${done} 件${habits === 0 ? '' : `・習慣 ${habits} 件`} (今日は ${today})。${lines}`, tail, servicesOf(state));
}
/** 習慣を尋ねる話 (「習慣は？」「毎日やるタスクは？」「繰り返しのタスクを見せて」)。 */
const HABIT_ASK = new RegExp(`^(?:(?:今日の\\s*)?習慣(?:の\\s*${LIST_NOUN})?|(?:毎日|毎週)\\s*(?:やる|の)\\s*${LIST_NOUN}|(?:繰り返し|くり返し|繰り返す)(?:の)?\\s*${LIST_NOUN})\\s*${LIST_TAIL}`, 'u');
/**
 * 段階と習慣を尋ねる話 (「マイルストーンは？」「次のマイルストーンはいつ？」「習慣は？」) (2026-12-29)。計画に在る物を並べる。何も変えない。
 * いまの段階は、未完了のタスク (習慣は入れない) が残る、いちばん早い段階。「次の段階」は、その次 (`STAGE_AFTER`)。直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 */
function stageTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const t = plainAsk(rawText);
  const inStage = STAGE_TASKS.exec(t)?.[1];
  if (inStage !== undefined) return stageTasksTurn(state, inStage, today);
  const [stage, habit] = [STAGE_ASK.exec(t), HABIT_ASK.test(t)];
  if (stage === null && !habit) return null;
  const from = withoutAsked(state);
  const tail = [state.phase === 'review' ? '進めて' : '今日の予定', '全体を見せて'];
  const related = servicesOf(state);
  if (stage === null) {
    const all = state.nodes.filter((n) => n.kind === 'task' && isHabit(n));
    if (all.length === 0) {
      const make = openTasks(state.nodes).map((n) => `#${n.id} 毎日やる`).find((say) => works(from, say, today));
      return turn(from, `習慣は、ありません。${make === undefined ? '' : `作るなら、「${make}」のように話してください (番号は例です)。`}`, tail, related);
    }
    const lines = all.map((n) => `\n${planLine(n)}${habitDue(n, today) ? '' : ' — 今回の分は済み'}`);
    return turn(from, `習慣は ${all.length} 件です (今日は ${today})。${lines.join('')}`, tail, related);
  }
  const stages = state.nodes
    .filter((n) => n.kind === 'milestone')
    .map((n) => {
      const tasks = state.nodes.filter((x) => x.parent === n.id && x.kind === 'task' && !isHabit(x));
      return { node: n, all: tasks.length, done: tasks.filter((x) => x.done).length };
    });
  const line = (v: (typeof stages)[number]): string => `🏁 ${v.node.title} (〜${v.node.due ?? '期日なし'}・タスク ${v.all} 件のうち ${v.done} 件が完了)`;
  const at = stages.findIndex((v) => v.done < v.all);
  const after = STAGE_AFTER.test(t) && at >= 0;
  const now = stages[after ? at + 1 : at];
  const left = now === undefined || now.node.due === null ? null : leftDays(now.node.due, today);
  const text =
    (stage[1] ?? stage[2]) !== undefined
      ? now === undefined
        ? `${after ? `いまの段階「${stages[at]?.node.title ?? ''}」が、最後の段階です` : '未完了のタスクが残る段階は、ありません'} (今日は ${today})。`
        : `いまの段階${after ? 'の次' : ''}は、「${now.node.title}」です。期日は ${now.node.due ?? '決まっていません'}${left === null ? '' : ` (${left})`}、タスク ${now.all} 件のうち ${now.done} 件が完了しています (今日は ${today})。`
      : `段階は ${stages.length} つです (今日は ${today})。${stages.map((v) => `\n${line(v)}`).join('')}`;
  return turn(from, text, tail, related);
}
/** 「終わる？」「間に合いそう？」の言い方。問いの印 (「？」「か」) が要る。 */
const SPAN_ENDS = '(?:全部|ぜんぶ|すべて|全て)?\\s*(?:終わ(?:る|ります|りそう|りそうです)|間に合(?:う|います|いそう|いそうです)|片付(?:く|きます|きそう|きそうです))(?:(?:か|かな|の|でしょうか|ですか)[\\s。.]*[?？]*|[\\s。.]*[?？]+)$';
/** 期間を言って、終わるかを尋ねる話 (「今日中に終わる？」「今週中に全部終わりそう？」)。 */
const SPAN_FIT = new RegExp(`^${WHEN_WORD}(?:中)?(?:に|で)?(?:は)?[、\\s]*${SPAN_ENDS}`, 'u');
/** 日か時期を言って、それまでに終わるかを尋ねる話 (「来週までに終わる？」「3月10日までに間に合う？」)。日を読めない話 (「会議までに終わる？」) は、読まない。 */
const SPAN_UNTIL = new RegExp(`^([^#、。]{1,12}?)\\s*まで(?:に|で)(?:は)?[、\\s]*${SPAN_ENDS}`, 'u');
/** 期間を言って、やるタスクを尋ねる話 (「今週やるタスクは？」「来週やることを教えて」「今月やるべきタスクは？」)。 */
const SPAN_DO = new RegExp(`^${WHEN_WORD}(?:中)?(?:は|に|の|の間に)?[、\\s]*(?:やる(?:べき|予定の)?|やらないといけない|やらなきゃいけない|する(?:べき)?|すべき)\\s*${LIST_NOUN}\\s*${LIST_TAIL}`, 'u');
/**
 * 期間を言って尋ねる話 (「今週中に終わる？」「今週やるタスクは？」) (2026-12-29)。その期間の終わりまでに期日が来る未完了を、計画から数えて答える。何も変えない。
 * **終わるかどうかは決めず、いつやるかも決めない** (予定は、その日に決まる)。直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 */
function spanTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const t = plainAsk(rawText);
  const [fit, until, todo] = [SPAN_FIT.exec(t), SPAN_UNTIL.exec(t), SPAN_DO.exec(t)];
  const word = (fit ?? until ?? todo)?.[1];
  const end = word === undefined ? null : untilDay(word, today);
  const days = end === null ? null : isoDaysBetween(today, end);
  if (end === null || days === null || days < 0) return null;
  const from = withoutAsked(state);
  const open = openTasks(state.nodes)
    .flatMap((n) => (n.due === null ? [] : [{ node: n, due: n.due }]))
    .sort((a, b) => a.due.localeCompare(b.due) || a.node.id - b.node.id);
  const hit = open.filter((v) => v.due <= end);
  const late = hit.filter((v) => v.due < today).length;
  // 当てはまる物が無いときは、先頭が、その後でいちばん近い物
  const next = open[0];
  const none = `期日が ${end} までの未完了は、ありません。${next === undefined ? '' : `その後でいちばん近い期日は、#${next.node.id} 「${next.node.title}」の ${next.due} です。`}`;
  const lateNote = late === 0 ? '' : `うち ${late} 件は、期日を過ぎています。`;
  const tail = [state.phase === 'review' ? '進めて' : '今日の予定', '全体を見せて'];
  if (todo === null) {
    const plan = dailyPlan(state, today);
    const habits = state.nodes.filter((n) => n.kind === 'task' && isHabit(n)).length;
    const lines = [
      hit.length === 0 ? none : `期日が ${end} までの未完了は ${hit.length} 件、見込みの合計は ${leftMinutes(hit.reduce((sum, v) => sum + v.node.minutes, 0))} です。${lateNote}`,
      days === 0 ? `今日使える時間は ${leftMinutes(plan.budget)} です。` : `今日から ${end} までの ${days + 1} 日で使える時間の合計は ${leftMinutes(plan.budget + days * dailyMinutesOf(state))} です。`,
      ...(days > 0 || state.phase === 'review' ? [] : [`今日の予定は ${plan.items.length} 件、${leftMinutes(plan.minutes)} です。`]),
      ...(habits === 0 ? [] : [`習慣 ${habits} 件は、未完了の数に入れていません。`]),
    ];
    return turn(from, `終わるかどうかは、コーチは決めません。数字だけ言います (今日は ${today})。${lines.map((v) => `\n・${v}`).join('')}`, tail, servicesOf(state));
  }
  const lines = [...hit.slice(0, LIST_MAX).map((v) => planLine(v.node)), ...(hit.length > LIST_MAX ? [`…ほか ${hit.length - LIST_MAX} 件 (「全体を見せて」で、ぜんぶ見られます)`] : [])].map((v) => `\n${v}`).join('');
  const list = hit.length === 0 ? none : `期日が ${end} までの未完了は ${hit.length} 件です。${lateNote}${lines}`;
  return turn(from, `いつやるかは、まだ決めていません (予定は、その日に、期日の早い順で決めます。今日は ${today})。${list}`, tail, servicesOf(state));
}
/** 済んだ日の時期を言う言葉。 */
const DID_WORD = '(今日|きょう|本日|昨日|きのう|一昨日|おととい|今週|先週|今月|先月|最近)';
const DID_VERB = '(?:やった|した|できた|終わった|おわった|終えた|終わらせた|片付けた|片付いた|完了した|済んだ|済ませた)';
/** その時期に済んだタスクを尋ねる話 (「今日やったことは？」「今週終わったタスクは？」「昨日は何をやった？」)。組は、時期。 */
const DID_ASK = new RegExp(
  `^${DID_WORD}(?:中)?(?:は|に|の)?[、\\s]*(?:${DID_VERB}\\s*(?:こと|事|${LIST_NOUN})\\s*${LIST_TAIL}|(?:何|なに|どれ)(?:を|が)?\\s*(?:${DID_VERB}|やりました|しました|できました|終わりました|完了しました)(?:の|ん)?(?:です|だっけ|っけ)?(?:か(?:な)?)?[\\s。.]*[?？]*$)`,
  'u',
);
/** 済んだ日の時期の範囲 (週は月曜から・今週と今月は今日まで・最近は今日までの `WHEN_NEAR_DAYS` 日)。 */
function didRange(word: string, today: string): readonly [string | null, string | null] {
  const back = [/^(?:今日|きょう|本日)$/u, /^(?:昨日|きのう)$/u, /^(?:一昨日|おととい)$/u].findIndex((re) => re.test(word));
  if (back >= 0) return [addIsoDays(today, -back), addIsoDays(today, -back)];
  if (word === '最近') return [addIsoDays(today, 1 - WHEN_NEAR_DAYS), today];
  const start = whenRange(word.replace('先', '今'), today)?.[0] ?? today;
  if (!word.startsWith('先')) return [start, today];
  const end = addIsoDays(start, -1);
  return [word === '先週' ? addIsoDays(start, -7) : end === null ? null : `${end.slice(0, 8)}01`, end];
}
/**
 * その時期に済んだタスクを尋ねる話 (「今日やったことは？」「先週終わったタスクは？」) (2026-12-29)。完了を記録した日で選んで、日の順に並べる。何も変えない。
 * 返事で、範囲の日付を言う。習慣は、最後に済ませた日だけが残っているので、分けて言う。直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 */
function didTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const word = DID_ASK.exec(plainAsk(rawText))?.[1];
  const [start, end] = word === undefined ? [null, null] : didRange(word, today);
  if (start === null || end === null) return null;
  const from = withoutAsked(state);
  const dated = treeTasks(state)
    .flatMap((n) => (n.doneOn === undefined ? [] : [{ node: n, on: n.doneOn }]))
    .sort((a, b) => a.on.localeCompare(b.on) || a.node.id - b.node.id);
  const inside = dated.filter((v) => v.on >= start && v.on <= end);
  const [hit, habits] = [inside.filter((v) => !isHabit(v.node)), inside.filter((v) => isHabit(v.node))];
  const newest = dated.filter((v) => !isHabit(v.node)).at(-1);
  const undated = treeTasks(state).filter((n) => n.done && !isHabit(n) && n.doneOn === undefined).length;
  const line = (v: (typeof dated)[number]): string => `\n☑ #${v.node.id} ${v.node.title} (${v.on})`;
  const label = `完了した日が ${start === end ? start : `${start}〜${end}`} のタスク`;
  const head =
    hit.length === 0
      ? `${label}は、ありません (今日は ${today})。${newest === undefined ? '' : `いちばん新しい完了は、#${newest.node.id} 「${newest.node.title}」の ${newest.on} です。`}`
      : `${label}は ${hit.length} 件です (今日は ${today})。${hit.slice(0, LIST_MAX).map(line).join('')}${hit.length > LIST_MAX ? `\n…ほか ${hit.length - LIST_MAX} 件` : ''}`;
  const more = [
    ...(habits.length === 0 ? [] : [`最後に済ませた日が、その間の習慣は ${habits.length} 件です。${habits.map(line).join('')}`]),
    ...(undated === 0 ? [] : [`ほかに、完了した日が記録されていない完了が ${undated} 件あります。`]),
  ].map((v) => `\n${v}`);
  return turn(from, `${head}${more.join('')}`, [state.phase === 'review' ? '進めて' : '今日の予定', '全体を見せて'], servicesOf(state));
}
/** 1 手。計画の確認中・進行中は、タスクの期日の話を先に読む (読みの扱いは `DueTalk`)。`guess` は、題の言葉から番号を当てた話か (外す頼みは、行わずに確かめる)。`plain` は、「#5 以外」を読まない読み (`exceptTurn` が、ほかの読みを確かめるのに使う)。 */
function stepTurn(state: CoachState | null, rawText: string, today: string, guess = false, plain = false): CoachTurn | null {
  if (state === null) return otherTurn(state, rawText, today);
  const [said, v] = [state.dueFor?.farewell, oneSpace(fold(rawText)).trim()];
  const sure = state.dueFor?.heard === v;
  // 計画が在る間の、タスクの時間・名前、使える時間を変える頼みは、終了の案内の後でも、その頼みとして読む。
  const asksChange = (state.phase === 'review' || state.phase === 'active') && (reviseAsk(rawText) !== null || hoursAsk(rawText) !== null || answerAsk(rawText) !== null);
  const answer = said && !sure && !asksChange ? noteAnswer(withoutAsked(state), said, rawText, v, today) : null;
  if (answer !== null) return answer;
  if (state.phase !== 'review' && state.phase !== 'active') return otherTurn(withoutAsked(state), rawText, today, sure);
  // 計画の確認中に、計画を変えずに返した後の「はい」では、確定しない (`heldTurn`)。
  const revised = reviseTurn(state, rawText, today);
  if (revised !== null) return heldTurn(state, revised);
  const timed = hoursTurn(state, rawText, today);
  if (timed !== null) return heldTurn(state, timed);
  const answered = answersTurn(state, rawText, today);
  if (answered !== null) return heldTurn(state, answered);
  const another = newGoalTurn(state, rawText);
  if (another !== null) return another;
  const spanned = dueSpanTurn(state, rawText, today);
  // 中で読み直した返事は、確認中の扱い (`heldTurn`) を済ませている。
  if (spanned !== null) return spanned;
  const rested = restTurn(state, rawText, today) ?? namedRestTurn(state, rawText, today);
  if (rested !== undefined) return heldTurn(state, rested);
  const dropped = dropTurn(state, rawText, guess);
  if (dropped !== null) return heldTurn(state, dropped);
  const except = plain ? undefined : exceptTurn(state, rawText, today);
  const others = plain || except !== undefined ? except : allTurn(state, rawText, today);
  if (others !== undefined) return others === null ? null : heldTurn(state, others);
  const sooner = soonerTurn(state, rawText, today);
  if (sooner !== undefined) return heldTurn(state, sooner);
  const leftTask = leftTaskTurn(state, rawText, today);
  if (leftTask !== null) return heldTurn(state, leftTask);
  const habit = habitTalkTurn(state, rawText, today);
  if (habit !== null) return heldTurn(state, habit);
  const soft = softTurn(state, rawText, today);
  if (soft !== null) return heldTurn(state, soft);
  const talk = taskDueTalk(state, rawText, today, servicesOf(state));
  if (talk?.mode === 'now') return heldTurn(state, nameUnread(state, rawText, nameExit(rawText, talk.turn)));
  const other = otherTurn(withoutAsked(state), rawText, today);
  const named = other === null || (other.state !== null && !changesPlan(state, other.state)) || SEVERAL.test(v) ? titledTurn(state, rawText, today) : null;
  if (named !== null) return named;
  // タスクの中身を尋ねる話 (「#4 の期日は？」) と、一覧を尋ねる話 (「何が残ってる？」) は、前からの読みが当たらなかったときだけ答える (コーチが応えなかった話と、確認中の決まった案内)。
  if (other === null || (talk === null && other.text === WAITING)) {
    const shown = taskShowTurn(state, rawText, today) ?? listTurn(state, rawText, today) ?? whenTurn(state, rawText, today) ?? leftTurn(state, rawText, today) ?? sortTurn(state, rawText, today) ?? stageTurn(state, rawText, today) ?? spanTurn(state, rawText, today) ?? didTurn(state, rawText, today) ?? pickTurn(state, rawText, today);
    if (shown !== null) return heldTurn(state, shown);
  }
  // 使い方を尋ねる話 (「期日を変えるには？」) も同じ。確認中は、変えたい話への決まった案内 (目標・期限の直し方を添えた物) だったときも答える。
  if (other === null || (talk === null && (other.text === WAITING || other.text === `${WAITING}${REVISE}`))) {
    const how = howTurn(state, rawText, today);
    if (how !== null) return heldTurn(state, how);
  }
  if (other === null || other.state === null) return other;
  // 別の事を聞いた直後の「はい」「このままでいい」は、計画の確定ではない (「期限を1か月延ばして進めて」は、変えてから確定する)。
  if (state.phase === 'review' && state.dueFor !== undefined && other.state.phase === 'active' && !changesPlan(state, other.state) && !/この(?:計画|プラン|内容)で/u.test(v) && (!agreesWith(v).go || (said !== null && /^(?:はい|うん|ええ|ok|オッケー|了解|承知|わか|分か|お願い|よろしく|大丈夫|いいです|どうぞ|そう|じゃあ?|では|あ[、,\s])|それで/u.test(v)))) return turn(withoutAsked(state), REVIEW_ASK, REVIEW_CHIPS);
  return heldTurn(state, nameUnread(state, rawText, nameExit(rawText, talk === null ? afterAsked(state, { ...other, state: other.state }, rawText, today) : talk.turn)));
}
/** 期日を聞いた後に、期日の答えではない頼みをした返事へ、期日の話の続きを足す。 */
function afterAsked(state: CoachState, other: CoachTurn & { readonly state: CoachState }, rawText: string, today: string): CoachTurn {
  const asked = state.dueFor;
  if (asked === undefined || asked.cause === true) return other;
  // 問いに付けた「全体を見せて」の後は、続けて日を答えられる (「はい」は、もう受けない)。
  if (asked.ids.length > 0 && other.state.phase === state.phase && containsAny(fold(rawText), TREE_MARKERS) && !changesPlan(state, other.state)) {
    return { ...other, state: { ...other.state, dueFor: { ids: asked.ids, yes: null, later: asked.later } } };
  }
  // 言われたとおり目標の期限を先に延ばしたら、続けて話す、タスクの期日の言い方を出す。
  const { then } = asked;
  if (then === undefined || other.state.answers.due === state.answers.due) return other;
  const say = `#${then.id} の期日を変える: ${then.due}`;
  if (dueOfTask(other.state, then.id) === then.due) return { ...other, text: `${other.text}\n\n#${then.id} の期日も ${then.due} になりました。` };
  if (!movesAll(other.state, say, [then.id], today)) return other;
  return { ...other, state: { ...other.state, dueFor: { ids: [then.id], yes: say, later: true } }, text: `${other.text}\n\n続けて「${say}」と話すと、#${then.id} をその日にできます。`, suggestions: [say, ...other.suggestions] };
}

/** 期日のほかの 1 手。 */
function otherTurn(state: CoachState | null, rawText: string, today: string, sure = false): CoachTurn | null {
  const text = rawText.trim();
  if (state?.phase !== 'review' && state?.phase !== 'active' && /^[「『\s]*元に戻す[」』。.!！\s]*$/u.test(text)) {
    const late = '消した目標と計画は、もう戻せません (戻せるのは、消した直後だけです)。';
    return state === null ? turn(null, `${late}始めるときは「目標を決めたい」と話しかけてください。`, ['目標を決めたい', '何ができる？']) : keptOnTurn(state, late);
  }
  if (state === null) {
    if (!isCoachEntry(text)) return null;
    // 終了した後の「コーチを終了」「コーチありがとう」で、また始めない。
    if (IDLE_TALK.test(oneSpace(fold(text)))) return turn(null, 'コーチは、いま動いていません。始めるときは「目標を決めたい」と話しかけてください。', ['目標を決めたい', '何ができる？']);
    return turn(
      newCoachState(today),
      `🎯 ゴールコーチです。あなたの目標を聞き取り、期限から逆算して、今日やることまで落とし込みます。\n` +
        `まず、いちばん近いものを選んでください。\n${personaMenu()}\n\n番号か、あてはまる言葉で答えてください。`,
      PERSONA_CHIPS,
    );
  }

  const t = fold(text);
  // 目標・期限を変える言い回しは**終了・やり直しより先**に読む (新しい目標の文に「やり直し」が
  // 含まれても、預かった計画を消さない —— 取り違えの害は消す側のほうが重い)。
  if (state.phase === 'review' || state.phase === 'active') {
    const go = state.phase === 'review' ? THEN_GO.exec(text) : null;
    const changed = changeTurn(state, go === null ? text : text.slice(0, go.index), today, servicesOf(state));
    if (changed !== null && go !== null && changed.state !== null && changesPlan(state, changed.state)) {
      const active = otherTurn(changed.state, '進めて', today);
      if (active !== null) return { ...active, text: `${String(changed.text.split('\n\n')[0])}\n\n${active.text}` };
    }
    if (changed !== null) return changed;
  }
  // 足す頼みだと名乗った発話 (「追加: ○○」「追加 ○○」) は**終了・やり直しより先**に読む (2026-12-23)。直す前は
  // 「追加: やり直しの手順を書く」がタスクを足さずに計画ごと捨てていた (題に終了・やり直しの言葉が在るだけで)。
  // 足すのは計画が動いている間だけ。聞き取り中・確認中も、名乗った発話では終了・やり直しをしない (その段階の答えとして読む)。
  // 後ろに言う形 (「○○を追加して」) は名乗った形ではないので、終了・やり直しを先に読む (「目標を消して新しい目標を追加」には、終了の言い方を案内する)。
  const add = readAddRequest(asHabitWish(text));
  const adding = add.request;
  const plain = oneSpace(withoutNamedTitle(state, t));
  // 「やめたい」「もういいです」だけの話 (計画が動き出した後は、ほかの頼みへの返事かもしれないので読まない)。
  const bare = state.phase !== 'active' && (QUIT_BARE.test(plain) || (state.phase === 'interview' && (ENOUGH.test(plain) || (COACH_FIRST.test(plain) && !/やり直/u.test(plain)) || (COACH_STOP.test(plain) && COACH_TALK.test(plain)))));
  // 進行中は、このコーチの話のときだけ (「部下に計画をやり直してもらうメールを書いて」「PDFから答えを消す方法は？」は、ほかの係へ)。
  const other = state.phase === 'active' && ![ABOUT_COACH, EXIT_TOO, COACH_FIRST].some((re) => re.test(plain)) && !plain.split(/(?<=[。.!！?？])/u).some((v) => (EXIT_WORD.test(v) || REDO_WORD.test(v)) && COACH_TALK.test(v.replace(/^[^。]{1,40}(?:ので|[いただるうすく]から)[、\s]*/u, '')));
  const quit = add.named ? null : bare && !EXIT_ONLY.test(plain) ? 'unsure' : other && !EXIT_ONLY.test(plain) ? null : saidOnly(plain, EXIT_WORD, EXIT_ONLY);
  const redo = add.named || (other && !REDO_ONLY.test(plain)) || (state.splitFor !== undefined && !REDO_ONLY.test(plain) && !new RegExp(REDO_BARE, 'u').test(plain) && !/コーチ/u.test(plain)) ? null : state.phase === 'review' ? saidOnly(plain, REDO_WORD_IN_REVIEW, REDO_ONLY.test(plain) ? REDO_ONLY : REDO_IN_REVIEW) : saidOnly(plain, state.phase === 'active' ? REDO_WORD : REDO_WORD_IN_TALK, REDO_ONLY);
  // 「#4 できなかった」のわけを聞いた直後の「最初からやり直します」は、そのタスクの話かもしれない。
  const retry = state.splitFor !== undefined && !/^やり直し[。.!！]*$/u.test(plain);
  // 消した物は、直後なら「元に戻す」で戻せる (立場を選ぶ前は、消える物が無い)。
  const undo = state.phase === 'persona' ? {} : { before: withoutAsked(state) };
  const undoNote = state.phase === 'persona' ? '' : `間違えたときは、すぐ次に「${COACH_UNDO}」と話すと戻せます。`;
  const undoChip = state.phase === 'persona' ? [] : [COACH_UNDO];
  if (quit === 'said') {
    return { ...turn(null, `コーチを終了し、保存していた目標と計画を消しました。${undoNote}また始めるときは「目標を決めたい」と話しかけてください。`, [...undoChip, '目標を決めたい', '何ができる？']), ...undo };
  }
  if (redo === 'said' && !retry) {
    return { ...turn(newCoachState(today), `最初からやり直します。${undoNote}\n${personaMenu()}\n\n番号か、あてはまる言葉で答えてください。`, [...PERSONA_CHIPS, ...undoChip]), ...undo };
  }
  // 「期限をやり直したい」「日程が近すぎるのでやり直したい」: 日の話かもしれないので、両方の言い方を返す。
  if (!add.named && state.phase === 'review' && /やり直[^。]{0,12}$/u.test(t) && taskIdIn(t) === null && /期限|期日|締め?切|〆切|納期|日程|日付|スケジュール/u.test(t)) {
    const say = changeDueChip(state, today);
    return turn(askedState(state), `期限を変えるなら「${say}」のように、最初から作り直すなら「やり直し」とだけ話してください (「やり直し」は、いまの計画と答えを消します)。まだ何も変えていません。`, [say, 'やり直し', '進めて'], servicesOf(state));
  }

  const related = servicesOf(state);
  // 終了・やり直しの語は在るが、そう頼んだとは決まらない話 (「コーチをやめるとどうなる？」「まだやめないで」) は、何が起きるかを言う。
  const farewell: Farewell | null = quit === 'unsure' ? 'コーチを終了' : redo !== null ? 'やり直し' : null;
  // 合言葉のボタンは最後に置く (押すと元に戻せない)。
  const chipsWith = (chips: readonly string[]): string[] => [...new Set([...chips, ...(farewell === null ? [] : [farewell])])];
  const noted = (reply: CoachTurn): CoachTurn =>
    farewell === null || reply.state === null ? reply : { ...reply, state: askedState(reply.state, { ...reply.state.dueFor, farewell }), text: `${reply.text}\n\n${farewellNote(farewell, state.phase)}`, suggestions: chipsWith(reply.suggestions) };
  const noteTurn = (say: Farewell, more: string, chips: readonly string[], heard = ''): CoachTurn => turn(askedState(state, { farewell: say, heard }), `${farewellNote(say, state.phase)}${more}`, chipsWith(chips), related);

  if (state.phase === 'persona') {
    // 「会社が忙しいのでコーチをやめたい」の「会社」は、立場の答えではない (「コーチを辞めて会社を作りたい」は答え)。
    const id = farewell !== null && ABOUT_COACH.test(plain) ? null : detectPersona(text);
    if (id === null) {
      const ask = personaAsk();
      return farewell === null ? turn(state, `読み取れませんでした。${ask}\n(やめるなら「コーチを終了」とだけ話してください)`, [...PERSONA_CHIPS, 'コーチを終了']) : noteTurn(farewell, `\n\n${ask}`, PERSONA_CHIPS);
    }
    const next: CoachState = { ...state, phase: 'interview', persona: id };
    const q = QUESTIONS[0] as (typeof QUESTIONS)[number];
    const options = coachOptions(next, q.key);
    return turn(next, `「${personaOf(id).label}」で進めます。いくつか質問します (やめるときは「コーチを終了」とだけ話してください)。(1/${QUESTIONS.length})\n${q.ask}\n${options.note}`, options.chips, personaOf(id).services);
  }

  if (state.phase === 'interview') {
    const q = nextQuestion(state);
    // 聞き取りが全部済んでいる控え (保存値・古い版から来うる) は、ここで計画を作る (2026-12-23)。直す前は
    // 「「進めて」と答えると計画を作ります」と言いながら、何と答えても同じ文を返し続けていた。
    if (q === null) return builtPlanTurn(state, today, related);
    // ひとつ前の質問へ戻る頼みは、答えとして受け取らない (2026-12-28)。直す前は、「前の質問に戻って」が、そのまま目標などの答えになっていた。
    // 戻ると、前の答えを 1 つだけ消して聞き直す (消した答えは、返事とボタンに出す)。
    // 質問の名前で指した話 (「目標を間違えた」) は、その質問の答えだけを消して聞き直す (ほかの答えは、そのまま)。まだ答えていない質問なら、何も変えない。
    const name = STEP_NAMED.exec(plain)?.[1];
    if (name !== undefined || STEP_BACK.test(plain)) {
      const now = QUESTION_KEYS.indexOf(q.key);
      const at = name === undefined ? now : QUESTION_KEYS.indexOf(stepKey(name) ?? q.key) + 1;
      if (at > now) return turn(state, `「${String(name)}」は、${at === now + 1 ? 'いま聞いている' : 'この後で聞く'}質問です。何も変えていません。\n\n${q.ask}`, coachOptions(state, q.key).chips, related);
      const prev = QUESTIONS[at - 1];
      if (prev === undefined) return turn(state, `これが最初の質問なので、戻る先がありません。立場から選び直すなら「やり直し」とだけ話してください。\n\n${q.ask}`, coachOptions(state, q.key).chips, related);
      const old = state.answers[prev.key] ?? '';
      const back: CoachState = { ...state, answers: Object.fromEntries(Object.entries(state.answers).filter(([k]) => k !== prev.key)) };
      const options = coachOptions(back, prev.key);
      return turn(back, `${name === undefined ? 'ひとつ前' : `「${name}」`}の質問に戻りました (前の答え「${old}」は消しました。同じでよければ、もう一度答えてください${at === now ? '' : '。ほかの答えは、そのままです'})。\n(${at}/${QUESTIONS.length}) ${prev.ask}\n${options.note}`.trimEnd(), [...new Set([old, ...options.chips])], related);
    }
    // コーチのことを聞いた話は、答えとして受け取らない (「教室のコーチを終了して独立したい」は答え)。仕事のコーチの話かもしれないので、もう一度言えば受け取る。
    // コーチへの頼みだけの話 (「もうやめたい」「最初からやり直したい」「4番を消して」) と問い (「コーチを終了したらデータはどうなる？」) は、何度言われても案内する。
    const asks = /(?:(?<!たか)[?？]|(?:です|ます|ません)か。?)\s*$/u.test(plain);
    const toCoach = asks || (QUIT_COACH.test(plain) && (COACH_TALK.test(plain) || /^ai|終了|不要|と思/u.test(plain))) || [QUIT_BARE, ENOUGH, REDO_ALONE, /[0-9].{0,9}(?:消|削除|忘れ)[ぁ-ん]*[。.!！\s]*$/u].some((re) => re.test(plain));
    const heard = toCoach && !/方法が|られる$/u.test(plain) ? '' : plain;
    const again = `${q.ask}${heard === '' ? '' : '\n(いまの言葉が答えなら、もう一度そのまま話してください)'}`;
    if (farewell !== null && !sure && (ABOUT_COACH.test(plain) || bare)) return noteTurn(farewell, `\n\n続けるなら、質問に答えてください。${again}`, coachOptions(state, q.key).chips, heard);
    const drop = sure ? null : dropNote(state, plain);
    if (drop !== null) return turn(askedState(state, { farewell: null, heard }), `${drop.text}\n\n${again}`, coachOptions(state, q.key).chips, related);
    // 質問そのものへの問い (「理由は？」「例を教えて」) と、決まっていないと言う話は、答えとして受け取らない (`stepAskTurn`)。
    const helped = stepAskTurn(state, q, text, plain, sure, asks, related);
    if (helped !== null) return helped;
    // あいづち・お礼・コーチの始め方だけの話は、答えにしない (「なし」「大丈夫」は答え)。
    if (/^(?:はい|うん|ok|了解|(?:わか|分か)(?:りました|った)|ありがとう(?:ございま(?:す|した))?|目標を決めたい|(?:ゴール)?コーチの使い方)[。.!！〜~ー\s]*$/u.test(plain)) return keptOnTurn(state, '');
    let value: string | null = clampText(text, MAX_ANSWER_CHARS);
    if (q.key === 'due') {
      const due = parseDue(text, today);
      if (due === null) return turn(state, `期限を日付として読めませんでした。「3月31日」・「3か月後」・「半年後」・「年末」のどれかで教えてください。\n(日付は推測しません。「2〜3か月後」のような幅や「4月1日から1年間」のような期間なら、終わりの日で教えてください)`, DUE_OPTIONS, related);
      // 遠すぎる期限も、「期限を変える」と同じ規則で断る (同じ期限を、片方で受けて片方で断らない)。
      const refusal = dueRefusal(due, today);
      if (refusal !== null) return turn(state, refusal, DUE_OPTIONS, related);
      value = due;
    } else if (q.key === 'hours') {
      const m = readDailyMinutes(text);
      if (m === 'unclear') {
        return turn(state, '平日 1 日に使える時間を 1 つだけ教えてください。「1時間」「30分」「1時間半」のように答えてください。(週や月の合計・「30分〜1時間」のような幅からは決めません)', HOURS_OPTIONS, related);
      }
      if (m === null) return turn(state, '時間として読めませんでした。「1時間」「30分」「1.5時間」のように教えてください。', HOURS_OPTIONS, related);
      value = `${m}分`;
    } else if (value === '') {
      return turn(state, `空の答えは受け取れません。${q.ask}`, coachOptions(state, q.key).chips, related);
    }
    const answers = { ...state.answers, [q.key]: value };
    const after: CoachState = { ...state, answers };
    const nq = nextQuestion(after);
    if (nq !== null) {
      const idx = QUESTION_KEYS.indexOf(nq.key) + 1;
      const options = coachOptions(after, nq.key);
      return turn(after, `(${idx}/${QUESTIONS.length}) ${nq.ask}\n${options.note}`.trimEnd(), options.chips, related);
    }
    return builtPlanTurn(after, today, related);
  }

  if (state.phase === 'review') {
    // タスクの番号を言った話の「いいよ」「OK」は、そのタスクのこと (「#4 はこれでいいよ」)。計画の確定は、「進めて」と言われたときだけ。
    const { yes, fine } = agreesWith(plain);
    if (yes) {
      const active: CoachState = { ...state, phase: 'active' };
      // 「#4 は完了です。進めて」: 番号の話を、黙って落とさない。
      const left = openNumbers(plain).filter((id) => dueOfTask(state, id) !== undefined);
      const more = left.length === 0 ? '' : `\n\n(${numbers(left, '・')} の話は、まだ何もしていません。終わっているなら「#${left[0]} 完了」と話してください)`;
      return turn(active, `計画を確定しました。毎日、「今日の予定」と話しかけてください。\n\n${renderPlan(active, today)}${more}`, planChips(active, today), related);
    }
    if (containsAny(t, REVIEW_MARKERS)) {
      return noted(turn(askedState(state, { farewell: null }), `--- 自分で疑ってみた点 ---\n${renderCritique(critique(state, today))}`, ['進めて', 'やり直し'], related));
    }
    const shown = SHOW_ONLY.test(plain) ? state : askedState(state, { farewell: null });
    if (containsAny(t, TREE_MARKERS)) return noted(turn(shown, `${renderTree(state)}\n\n${GO_ASK}答えてください。`, ['進めて', 'やり直し'], related));
    if (farewell !== null) return noteTurn(farewell, '', REVIEW_CHIPS);
    if (asksToday(t)) return turn(shown, `今日の予定は、計画を確定した後に出せます。${GO_ASK}答えてください。`, REVIEW_CHIPS, related);
    const drop = dropNote(state, plain);
    const [goes, wants] = [/進め|始め|はじめ|確定/u.test(plain), !fine && WANTS_CHANGE.test(plain)];
    // よいと言う言葉だけの話 (「いいですね」)・「進めてもいい？」には、進めてよいかを聞く (続く「はい」で確定する)。ほかの話の後の「はい」では確定しない。
    const open = fine || (goes && !wants && !/ない|ません|待[っち]|まだ|やめ|[な無]し|無理|だめ|ダメ|駄目|違|嫌|困|中止|却下|見送|断|反対|(?:後|あと)で/u.test(plain));
    const ask = `${open || goes ? REVIEW_ASK : WAITING}${wants ? REVISE : ''}`;
    if (drop?.say != null) return turn(askedState(state, { farewell: null, drop: drop.say }), drop.text, [drop.say, ...REVIEW_CHIPS], related);
    return turn(open ? state : askedState(state, { farewell: null }), drop === null ? ask : `${drop.text}\n${ask}`, REVIEW_CHIPS, related);
  }

  // active
  if (adding === 'blank') {
    return noted(turn(state, ADD_NAME_ASK, ['今日の予定', '全体を見せて'], related));
  }
  // 「目標を消して新しい目標を追加」は、その題のタスクを足す頼みではない (「コーチをやめる日を追加して」は、足す頼み)。
  if (adding !== null && (farewell === null || !/[しめ]て/u.test(adding.title))) {
    if (state.nodes.length >= MAX_NODES) return turn(state, `計画が大きくなりすぎているので、足していません (上限 ${MAX_NODES})。${RESTART_HINT}`, ['全体を見せて'], related);
    const parent = addParent(state);
    if (parent === undefined) return turn(state, '計画が空です。「やり直し」で作り直してください。', ['やり直し'], related);
    const parts = addedParts(state, adding.title, today);
    const node: GoalNode = { id: state.nextId, parent: parent.id, kind: 'task', title: parts.title, due: parts.due ?? parent.due, minutes: parts.minutes ?? 30, done: false, ...(parts.due === null || parts.due === parent.due ? {} : { ownDue: true as const }) };
    const next: CoachState = { ...state, nodes: [...state.nodes, node], nextId: state.nextId + 1 };
    return turn(next, `#${node.id} 「${node.title}」を追加しました (${node.minutes}分・〜${node.due ?? '期日なし'})。${parts.out ? `\n名前の中の期日か時間は、付けられない値なので名前に残しました (時間は ${MIN_SPLIT_MINUTES}〜${MAX_TASK_MINUTES}分、期日は今日から目標の期限まで)。` : ''}${/^毎[日週朝晩]/u.test(node.title) ? `\nくり返すなら「#${node.id} ${node.title.startsWith('毎週') ? '毎週' : '毎日'}やる」と話すと、習慣になります。` : ''}`, ['今日の予定'], related);
  }
  // 題は読めなかったが足す頼みの形で言い終わる発話は、後ろの読みへ落とさずに題を聞き返す (言っていないタスクを変えない)。
  if (endsAsAddRequest(asHabitWish(text))) return noted(turn(state, ADD_NAME_ASK, ['今日の予定', '全体を見せて'], related));
  const told = toldIn(state, t);
  const later = laterActiveTurn(state, t, told, today, related);
  // 足す言葉の後ろに字が続くのに題を読めなかった発話 (「…を追加で」「…を足してください」) は、後ろの読みが計画を書き換えるなら、
  // 書き換えずに題を聞き返す (題の中の数や「済」「できなかった」で、言っていないタスクを変えない)。書き換えない返事はそのまま返す。
  const inTitle = taskIdIn(t) === null && /[0-9]/u.test(t) && containsAny(t, DONE_MARKERS);
  if (hasUnreadAddWord(asHabitWish(text)) && (inTitle || told.length > 0 || new RegExp(FAIL_WORD, 'u').test(t) || (later?.state != null && changesPlan(state, later.state)))) {
    return noted(turn(state, ADD_NAME_ASK, ['今日の予定', '全体を見せて'], related));
  }
  if (farewell !== null) {
    const said = hashed(t);
    const ids = [...new Set(taskIdsIn(said))];
    // 「#4 完了。もうコーチやめようかな」: 文を分けて言った番号の話は、それだけを言ったときと同じに行う。
    const apart = said.split(/(?<=[。.!！\n、,])/u).filter((v) => !EXIT_WORD.test(v) && !REDO_WORD.test(v) && !/(?:たら|れば|なら|とき|時|まで|次第|後)(?:に|は|で|も)?[、,\s]*$/u.test(v)).join('');
    const done = ids.length === 0 || apart === said || taskIdsIn(apart).length < ids.length ? null : otherTurn(state, apart, today);
    if (done !== null && done.state !== null && changesPlan(state, done.state)) return noted(done);
    // 表示の頼みを一緒に言われたら、それにも応える (「コーチをやめる前に全体を見せて」)。計画を変える物は、頼まれたとは決まらないので行わない。
    if (later !== null && later.state !== null && !changesPlan(state, later.state) && !/[?？]/u.test(t)) return noted(later);
    return noteTurn(farewell, ids.length === 0 ? '' : `\n(${numbers(ids, '・')} の話は、まだ何もしていません)`, ['今日の予定', '全体を見せて']);
  }
  const drop = later === null ? dropNote(state, t) : null;
  if (drop === null) return later ?? unclearTurn(state, told, today, related);
  return drop.say === null ? turn(state, drop.text, ['今日の予定', '全体を見せて'], related) : turn(askedState(state, { drop: drop.say }), drop.text, [drop.say, '今日の予定', '全体を見せて'], related);
}
/** 「#4 を消して」「4番はいらない」「#4 と #5 はなしで」には、何も変えずに、計画から外すかを聞く (`say` は、外す言い方。外せないなら null)。そうでなければ null。 */
function dropNote(state: CoachState, t: string): { readonly text: string; readonly say: string | null } | null {
  const m =
    /^[^0-9#]{0,8}(#\s*[0-9]+(?:\s*(?:と|や|、|,)\s*#\s*[0-9]+)*)\s*(?:を|は|も|って)?\s*(?:もう|やっぱり?|特に)?\s*((?:計画から\s*)?(?:消(?:し|す|去)|削除|外(?=[しすせ]))|忘れ(?=て(?:くだ|ほし|ね|[。.!！\s]|$))|いらな|いりま|要らな|不要(?!な)|必要(?:は|も)?な(?=い|し)|やらな(?=い(?!と)|くて)|やめ(?=たい|る|ます|て)|スキップ|[な無]し(?=で|に))[ぁ-ん]{0,14}(?![ぁ-んァ-ヶ一-龠a-z0-9])/u.exec(oneSpace(hashed(t)));
  if (m === null) return null;
  const ids = [...new Set(taskIdsIn(String(m[1])))];
  const nodes = ids.map((id) => state.nodes.find((n) => n.id === id && (n.kind === 'task' || n.kind === 'milestone')));
  const [node, lost] = [nodes[0], ids.filter((_, i) => nodes[i] === undefined)];
  const memo = /#/u.test(t) || !/消|削|忘/u.test(String(m[2])) ? '' : `覚えたことを消すなら「${String(ids[0])} 番を忘れて」と話してください。`;
  if (node === undefined || lost.length > 0) return memo === '' && !/#/u.test(t) ? null : { text: `${lost.join('・')} 番のタスクは、計画にありません。${memo}`, say: null };
  const kept = nodes.length === 1 ? `#${node.id} 「${node.title}」` : nodes.map((n) => `#${String(n?.id)}`).join('・');
  if (nodes.some((n) => n?.kind !== 'task')) return { text: `計画の段階は外せません。${kept}は、そのままです。${memo}`, say: null };
  const say = dropSay(ids);
  const other = state.phase !== 'active' || nodes.length > 1 || node.done ? '' : isHabit(node) ? `\n続けないだけなら「#${node.id} 習慣をやめる」と話してください。` : `\n終わった物は「#${node.id} 完了」、大きすぎる物は「#${node.id} できなかった」と話してください。`;
  return { text: `まだ何も変えていません。${kept}を計画から外しますか？\n外すなら「${say}」と話すか、「はい」と答えてください。${other}${memo}`, say };
}
/** タスクを計画から外す言い方・戻す言い方 (これだけを話したときに行う)。 */
const dropSay = (ids: readonly number[]): string => `${numbers(ids)} を計画から外す`;
const backSay = (ids: readonly number[]): string => `${numbers(ids)} を計画に戻す`;
const [DROP_SAY, BACK_SAY] = [/^(#\s*[0-9]+(?:\s*と\s*#\s*[0-9]+){0,9})\s*を\s*計画から外す$/u, /^#\s*[0-9]+(?:\s*と\s*#\s*[0-9]+){0,9}\s*を\s*計画に戻す$/u];
/** 「外しますか？」への、外してよいという返事 (「わかりました」「大丈夫です」は、外す返事と決まらない)。 */
const DROP_YES = /^(?:はー*い|うん|ええ|ok|お願い(?:します)?)(?:[、,。\s]*(?:外して(?:ください)?|お願いします))?$|^外(?:す|して(?:ください)?|します)$/u;
/** 外した題の控えを替えた状態 (空なら欄ごと外す)。 */
function withDropped(state: CoachState, titles: readonly string[]): CoachState {
  const { dropped: _dropped, ...rest } = state;
  return titles.length === 0 ? rest : { ...rest, dropped: titles };
}
/**
 * タスクを計画から外す 1 手 (2026-12-25)。外すのは、外す言い方だけを話したときと、外すかを聞かれて「はい」と答えたとき。
 * 外したタスクは、すぐ次の「元に戻す」で元の位置に戻せる。番号は使い回さない。ほかの話なら null。
 * 題の言葉から番号を当てた話 (`guess`。「売上の一覧を計画から外す」) では、外さずに確かめる。
 */
function dropTurn(state: CoachState, rawText: string, guess: boolean): CoachTurn | null {
  const asked = state.dueFor;
  const spoken = plainAsk(rawText);
  const v = oneSpace(hashed(spoken)).trim();
  const related = servicesOf(state);
  const chips = afterMove(state);
  const tail = state.phase === 'review' ? `\n\n${GO_ASK}答えてください。` : '';
  const gone = asked?.gone;
  if (gone !== undefined && (MOVE_BACK.test(spoken) || v.replace(/\s/gu, '') === backSay(gone.map((g) => g.node.id)).replace(/\s/gu, ''))) {
    const nodes = [...state.nodes];
    const back: GoalNode[] = [];
    for (const { at, node } of gone) {
      // 同じ番号が在る・親の段階が無い・上限 (タスクの数・習慣の数) を超えるなら、戻さない (読めない保存値を作らない)。
      const full = nodes.length >= MAX_NODES || (node.repeat !== undefined && nodes.filter((n) => n.repeat !== undefined).length >= MAX_HABITS);
      if (full || nodes.some((n) => n.id === node.id) || !nodes.some((n) => n.id === node.parent)) continue;
      nodes.splice(Math.min(at, nodes.length), 0, node);
      back.push(node);
    }
    if (back.length === 0) return turn(withoutAsked(state), '戻せるタスクがありません。何も変えていません。', chips, related);
    const titles = back.map((n) => n.title);
    const next = withDropped({ ...withoutAsked(state), nodes }, (state.dropped ?? []).filter((title) => !titles.includes(title)));
    return turn(next, `${back.map((n) => `#${n.id} 「${n.title}」`).join('・')}を計画に戻しました。${tail}`, chips, related);
  }
  if (BACK_SAY.test(v)) return turn(withoutAsked(state), '戻せるのは、外したすぐ後だけです。何も変えていません。同じ題で足すなら「追加: ○○」と話してください。', chips, related);
  if (asked?.drop !== undefined && NO_ONLY.test(spoken)) return turn(withoutAsked(state), `${String(DROP_SAY.exec(asked.drop)?.[1])} は、そのままです。何も変えていません。`, chips, related);
  const m = DROP_SAY.exec(asked?.drop !== undefined && DROP_YES.test(spoken) ? asked.drop : v);
  if (m === null) return null;
  const ids = [...new Set(taskIdsIn(String(m[1])))];
  const lost = ids.filter((id) => !state.nodes.some((n) => n.id === id));
  if (lost.length > 0) return turn(withoutAsked(state), `${lost.join('・')} 番のタスクは、計画にありません。何も変えていません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  const out = state.nodes.flatMap((node, at) => (ids.includes(node.id) ? [{ at, node }] : []));
  const fixed = out.filter(({ node }) => node.kind !== 'task' || state.nodes.some((n) => n.parent === node.id));
  if (fixed.length > 0) return turn(withoutAsked(state), `${fixed.map(({ node }) => `#${node.id} 「${node.title}」`).join('・')}は、タスクではないので外せません。何も変えていません。`, chips, related);
  const name = out.length === 1 ? `#${String(out[0]?.node.id)} 「${String(out[0]?.node.title)}」` : numbers(ids, '・');
  const say = dropSay(ids);
  if (guess) return turn(askedState(state, { drop: say, ...(state.phase === 'review' ? { farewell: null } : {}) }), `まだ何も変えていません。${name}を計画から外しますか？\n外すなら「${say}」と話すか、「はい」と答えてください。`, [say, ...chips], related);
  const titles = [...new Set([...(state.dropped ?? []), ...out.map(({ node }) => node.title)])].slice(-MAX_NODES);
  const next = withDropped({ ...withoutAsked(state), nodes: state.nodes.filter((n) => !ids.includes(n.id)) }, titles);
  const back = backSay(ids);
  return turn({ ...next, dueFor: { ids: [], yes: null, later: false, gone: out } }, `${name}を計画から外しました。\n間違えたときは、すぐ次に「${back}」と話すと戻せます。${tail}`, [back, ...chips], related);
}

const REST_IDS = '#\\s*[0-9]+(?:\\s*(?:と|、|,|・)\\s*#\\s*[0-9]+){0,9}';
const REST_VERB = '(?:やらない|やりません|しない|しません|(?:やら|し)なくていい|やめ(?:ておく|ておきます|とく)|休(?:む|みます|みたい)|お休み(?:する|します|にする|にします)?|パス(?:する|します|にする)?|見送(?:る|ります))';
const OFF_TODAY = '(?:外す|外して|外したい|外します|除く|除いて|抜く|抜いて)';
const TODAY_LIST = '(?:今日|本日)の(?:予定|分|リスト|やること)';
/** 今日の予定からだけ外す頼み (「今日は #4 をやらない」「#4 は今日は休む」「#4 を今日の予定から外して」)。 */
const REST_ASK = new RegExp(
  `^(?:(?:今日|本日)は?[、,\\s]*(${REST_IDS})\\s*[をは]?\\s*${REST_VERB}|(${REST_IDS})\\s*[をは]?\\s*(?:今日|本日)は?[、,\\s]*${REST_VERB}|(${REST_IDS})\\s*[をは]?\\s*${TODAY_LIST}から\\s*${OFF_TODAY}|${TODAY_LIST}から[、,\\s]*(${REST_IDS})\\s*[をは]?\\s*${OFF_TODAY})\\s*${PLEASE}$`,
  'u',
);
/** 今日の予定に戻す頼み (「#4 を今日の予定に戻す」「#4 はやっぱり今日やる」)。 */
const REST_BACK = new RegExp(
  `^(?:(${REST_IDS})\\s*[をは]?\\s*${TODAY_LIST}に\\s*(?:戻す|戻して|戻したい|戻します|入れる|入れて|入れ直して)|(${REST_IDS})\\s*[をは]?\\s*(?:やっぱり|やはり)?[、,\\s]*(?:今日|本日)[、,\\s]*(?:やる|やります|する|します))\\s*${PLEASE}$`,
  'u',
);
/** 番号を言わない、今日を休む頼み (「今日は何もしない」「今日は休む」)。「今日はやめておく」「今日はパス」は、会話を終える話・断りの返事にも取れるので、読まない。 */
const REST_ALL = new RegExp(
  `^(?:今日|本日)は?(?:もう)?[、,\\s]*(?:(?:何|なに|なん)に?も\\s*(?:しない|しません|やらない|やりません|できない|できません|出来ない|出来ません)|休(?:む|みます|みたい)|お?休み(?:する|します|にする|にします)?)\\s*${PLEASE}$`,
  'u',
);
/** 今日だけ外した物を、まとめて戻す言い方 (これだけを話したときに行う)。 */
const REST_BACK_ALL_SAY = '全部を今日の予定に戻す';
const REST_BACK_ALL = new RegExp(
  `^(?:(?:全部|ぜんぶ|すべて|全て|外した(?:物|もの|分|タスク|やつ))\\s*[をは]?\\s*${TODAY_LIST}に\\s*(?:戻す|戻して|戻したい|戻します)|${TODAY_LIST}\\s*[をは]?\\s*(?:元|もと)に\\s*(?:戻す|戻して|戻したい|戻します)|(?:やっぱり|やはり)[、,\\s]*(?:今日|本日)は?[、,\\s]*(?:やる|やります))\\s*${PLEASE}$`,
  'u',
);
/**
 * 今日の予定に入れたい・今日やりたいと言われたタスクの、いまの様子と、入れる言い方 (2026-12-28)。
 * 今日の予定は、優先度の高い順・期日の早い順に、使える時間に収まる分だけ並ぶ。入っていない物を今日やる道は、優先度を上げること。
 * 出す言い方は、そのまま話すと、そのタスクが今日の予定に入る物だけ (入らないときは、言い方を出さない)。
 */
function todayNote(state: CoachState, ids: readonly number[], today: string): { readonly text: string; readonly chips: readonly string[] } {
  const listed = dailyPlan(state, today).items.map((n) => n.id);
  const node = (id: number): GoalNode | undefined => state.nodes.find((n) => n.id === id && n.kind === 'task');
  const inList = ids.filter((id) => listed.includes(id));
  const done = ids.filter((id) => !inList.includes(id) && (node(id)?.done === true || (node(id) !== undefined && isHabit(node(id) as GoalNode) && !habitDue(node(id) as GoalNode, today))));
  const out = ids.filter((id) => !inList.includes(id) && !done.includes(id));
  // 優先度を上げると今日の予定に入る物だけ、その言い方を出す。
  const says = out.map((id) => `#${id} の優先度を上げて`).filter((say, i) => {
    const next = stepTurn(state, say, today)?.state ?? null;
    return next !== null && dailyPlan(next, today).items.some((n) => n.id === out[i]);
  });
  const text = [
    inList.length === 0 ? '' : `${numbers(inList, '・')} は、いまも今日の予定に入っています。`,
    done.length === 0 ? '' : `${numbers(done, '・')} は、すでに済んでいます。`,
    out.length === 0 ? '' : `${numbers(out, '・')} は、使える時間に収まらないので、今日の予定に並んでいません (優先度の高い順・期日の早い順に並びます)。`,
    says.length === 0 ? '' : `今日やるなら、${says.map((say) => `「${say}」`).join('')}と話してください (優先度を上げた物は、済むまで先に並びます)。`,
  ].join('');
  return { text, chips: says };
}
/** 今日やりたい・先にやりたいタスクを言う話 (「今日は #6 をやりたい」「#8 から始める」「先に #8 をやります」「#8 を先に」)。話のぜんぶがこの話のときだけ読む。組は、番号の並び。 */
const PICK_ASK = new RegExp(
  `^(?:(?:今日|本日)(?:は|、)?\\s*|(?:まず|先に|最初に|とりあえず)(?:は)?、?\\s*)?(${REST_IDS})\\s*(?:を|から|は|に)?\\s*(?:(?:(?:今日|本日|先に|最初に|まず|いま|今から|今)\\s*)?(?:やりたい|やる|やります|やろう|やっておきたい|やっておく|始めたい|始める|始めます|はじめたい|はじめる|進めたい|進める|進めます|手を付けたい|手をつけたい|取りかかりたい|取り掛かりたい|取りかかる|着手したい|着手する|着手します)(?:です|と思う|と思います|な|かな|ね)?|(?:先|最初)(?:に|で)?(?:して|する|します|したい)?\\s*${PLEASE})[。.!！\\s]*$`,
  'u',
);
/**
 * 今日やりたいタスクを言う話 (2026-12-28)。何も変えずに、今日の予定に入っているか・入っていないわけ・入れる言い方を答える。
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。優先度は、頼まれたときだけ上げる (上げると、済むまで先に並ぶので)。
 */
function pickTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const m = PICK_ASK.exec(numbered(plainAsk(rawText)));
  if (m === null) return null;
  const from = withoutAsked(state);
  const related = servicesOf(state);
  // 「何も変えていません」は付けない: ほかの頼みの後ろに続けて読まれることがあり (「#4 は 1 週間延ばして、#5 は今日やりたい」)、前の頼みで変えた後では偽になる。
  const still = (text: string, chips: readonly string[] = []): CoachTurn => turn(from, text, [...chips, ...afterMove(state)], related);
  if (state.phase !== 'active') return still('今日の予定は、計画を確定した後に使えます。');
  const ids = [...new Set(taskIdsIn(String(m[1])))];
  const lost = ids.filter((id) => !state.nodes.some((n) => n.id === id && n.kind === 'task'));
  if (lost.length > 0) return turn(from, `${numbers(lost, '・')} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  const rested = ids.filter((id) => restedToday(state, today).includes(id));
  if (rested.length > 0) return still(`${numbers(rested, '・')} は、今日の予定から外してあります。今日やるなら、「${restBackSay(rested)}」と話してください。`, [restBackSay(rested)]);
  const note = todayNote(from, ids, today);
  return still(note.text, note.chips);
}
/**
 * 今日の予定からだけ外す・戻す 1 手 (2026-12-26)。期日も計画も変えない。印は、その日の間だけ効く。
 * 話の全部がこの頼みのときだけ読む (「やらない？」のような問いは、頼みの形に合わないので読まない)。ほかの話なら undefined。
 * 直す前は、「今日は #4 をやらない」に「計画から外しますか？」と聞き、「#4 を今日の予定から外して」には、#4 が並んだままの予定を返していた。
 * 番号を言わない「今日は何もしない」「今日は休む」(2026-12-27) は、今日の予定の候補 (済んでいないタスクと、今日の分が残る習慣) を
 * 全部、今日だけ外す (予定に並んだ分だけを外すと、次の候補が繰り上がる)。「全部を今日の予定に戻す」で戻す。直す前は、コーチが応えなかった。
 * 外したすぐ次の「元に戻して」(2026-12-27) は、いま外した物だけを今日の予定に戻す。直す前は、コーチが応えなかった。
 */
function restTurn(state: CoachState, rawText: string, today: string): CoachTurn | undefined {
  const t = numbered(plainAsk(rawText));
  if (t.length > 100) return undefined;
  const [off, back] = [REST_ASK.exec(t), REST_BACK.exec(t)];
  const now = restedToday(state, today);
  const wholeOff = off === null && back === null && REST_ALL.test(t);
  // 外してある物が無ければ、番号が 1 つも無いので、戻す頼みとしては読まない (今までどおり、今日の予定を見せる)。
  const wholeBack = off === null && back === null && REST_BACK_ALL.test(t);
  const open = wholeOff ? [...openTasks(state.nodes), ...state.nodes.filter((n) => n.kind === 'task' && habitDue(n, today))].map((n) => n.id).filter((id) => !now.includes(id)) : [];
  // 外したすぐ次の「元に戻して」「取り消して」は、いま外した物を今日の予定に戻す (期日の話は、期日の係へ)。
  const just = (state.restJust ?? []).filter((id) => now.includes(id));
  const spoken = plainAsk(rawText);
  const undo = MOVE_BACK.test(spoken) && !BACK_DUE_TALK.test(spoken);
  const ids = wholeOff ? open : wholeBack ? [...now] : undo ? just : [...new Set(taskIdsIn(String((off ?? back)?.slice(1).find((v) => v !== undefined) ?? '')))];
  // 「#4 は今日やる」は、外してある物のときだけ、戻す頼みとして読む (ほかは、期日の話)。
  if (!wholeOff && (ids.length === 0 || (off === null && back?.[2] !== undefined && !ids.every((id) => now.includes(id))))) return undefined;
  const from = withoutAsked(state);
  const related = servicesOf(state);
  const still = (text: string): CoachTurn => turn(from, `${text}何も変えていません。`, afterMove(state), related);
  if (state.phase !== 'active') return still('今日の予定は、計画を確定した後に使えます。');
  if (ids.length === 0) return still(now.length > 0 ? `今日の予定は、もう空です (今日だけ外してある物: ${someNumbers(now)})。` : '今日の予定に、外す物がありません。');
  const lost = ids.filter((id) => !state.nodes.some((n) => n.id === id));
  if (lost.length > 0) return turn(from, `${lost.join('・')} 番のタスクは、計画にありません。何も変えていません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  const stages = ids.filter((id) => !state.nodes.some((n) => n.id === id && n.kind === 'task'));
  if (stages.length > 0) return still(`${numbers(stages, '・')} は、タスクではないので、今日の予定には並びません。`);
  const name = ids.length === 1 ? `#${String(ids[0])} 「${String(state.nodes.find((n) => n.id === ids[0])?.title)}」` : someNumbers(ids);
  const kept = (rest: readonly number[]): CoachState => {
    const { rest: _rest, ...other } = from;
    return rest.length === 0 ? other : { ...other, rest: { day: today, ids: rest } };
  };
  if (off === null && !wholeOff) {
    const out = ids.filter((id) => !now.includes(id));
    // 外していない物を「今日の予定に入れて」と言われたら、いまの様子と、入れる言い方も答える (直す前は、「外していません」だけだった)。
    if (out.length > 0) {
      const note = todayNote(from, out, today);
      return turn(from, `${numbers(out, '・')} は、今日の予定から外していません。${note.text}何も変えていません。`, [...note.chips, ...afterMove(state)], related);
    }
    const next = kept(now.filter((id) => !ids.includes(id)));
    const listed = dailyPlan(next, today).items;
    const where = ids.every((id) => listed.some((n) => n.id === id)) ? '今日の予定に戻しました。' : '今日の予定の候補に戻しました (使える時間に収まらない分は、今日の予定には並びません)。';
    return turn(next, `${name}を、${where}\n\n${renderPlan(next, today)}`, planChips(next, today), related);
  }
  const done = ids.filter((id) => state.nodes.some((n) => n.id === id && n.done && !isHabit(n)));
  if (done.length > 0) return still(`${numbers(done, '・')} は、すでに完了しています。`);
  const already = ids.filter((id) => now.includes(id));
  if (already.length > 0) return still(`${numbers(already, '・')} は、もう今日の予定から外してあります。`);
  const listed = dailyPlan(state, today).items.map((n) => n.id);
  // 番号を言わない頼みは、予定に並ばなかった候補も外す。
  const absent = wholeOff ? [] : ids.filter((id) => !listed.includes(id));
  if (absent.length > 0) return still(`${numbers(absent, '・')} は、今日の予定に入っていません${listed.length === 0 ? '' : ` (今日の予定: ${numbers(listed, '・')})`}。`);
  const next: CoachState = { ...kept([...now, ...ids]), restJust: ids };
  if (wholeOff) {
    const due = ids.filter((id) => (dueOfTask(state, id) ?? '9999-12-31') <= today);
    const warn = due.length === 0 ? '' : `\n⚠ ${someNumbers(due)} の期日は、今日か、もう過ぎています。`;
    return turn(next, `今日 (${today}) の予定を空にしました (${name}を、今日だけ外しました)。期日も計画も変えていません。明日からは、また予定の候補に戻ります。${warn}\n間違えたときは「${REST_BACK_ALL_SAY}」と話すと、今日だけ外した物がすべて戻ります。`, [REST_BACK_ALL_SAY, ...planChips(next, today)], related);
  }
  const say = restBackSay(ids);
  const late = ids.flatMap((id) => {
    const due = dueOfTask(state, id) ?? null;
    return due === null || due > today ? [] : [`\n⚠ #${id} の期日 (${due}) は、${due < today ? 'もう過ぎています' : '今日です'}。`];
  });
  return turn(next, `${name}を、今日 (${today}) の予定から外しました。期日も計画も変えていません。明日からは、また予定の候補に戻ります。${late.join('')}\n間違えたときは「${say}」と話すと戻せます。\n\n${renderPlan(next, today)}`, [say, ...planChips(next, today)], related);
}

/** 番号の代わりに、題の言葉でタスクを指す所 (どのタスクかは、`namedBy` が決める)。 */
const REST_NAME = '(.{2,40}?)';
/** 題の言葉で言う、今日の予定からだけ外す・戻す頼み (「費用の書き出しは今日はやらない」「売上の一覧を今日の予定に戻す」)。組は、`REST_ASK` の 4 つと `REST_BACK` の 2 つの順。 */
const REST_NAMED = new RegExp(
  `^(?:(?:今日|本日)は?[、,\\s]*${REST_NAME}\\s*[をは]?\\s*${REST_VERB}|${REST_NAME}\\s*[をは]?\\s*(?:今日|本日)は?[、,\\s]*${REST_VERB}|${REST_NAME}\\s*[をは]?\\s*${TODAY_LIST}から\\s*${OFF_TODAY}|${TODAY_LIST}から[、,\\s]*${REST_NAME}\\s*[をは]?\\s*${OFF_TODAY}|${REST_NAME}\\s*[をは]?\\s*${TODAY_LIST}に\\s*(?:戻す|戻して|戻したい|戻します|入れる|入れて|入れ直して)|${REST_NAME}\\s*[をは]?\\s*(?:やっぱり|やはり)?[、,\\s]*(?:今日|本日)[、,\\s]*(?:やる|やります|する|します))\\s*${PLEASE}$`,
  'u',
);
/**
 * 題の言葉で言う「今日はやらない」(2026-12-28)。題から 1 つに決まるタスク (「A と B」なら、それぞれ) を、番号で言ったのと同じに読む (`restTurn`)。
 * 2 つ以上のタスクを指す言葉なら、何も変えずに、番号の付いた言い方を並べて聞く。どのタスクも指さない・番号の付いた話なら undefined。
 * 直す前は、「費用の書き出しは今日はやらない」に「計画から外しますか？」と聞いていた (番号で言う形は、2026-12-26 に直した)。
 */
function namedRestTurn(state: CoachState, rawText: string, today: string): CoachTurn | undefined {
  const t = plainAsk(rawText);
  const m = /#|[0-9]\s*番/u.test(t) ? null : REST_NAMED.exec(t);
  const at = m === null ? -1 : m.findIndex((v, i) => i > 0 && v !== undefined);
  const ref = at < 0 ? '' : String(m?.[at]);
  // 言い方は、番号で言う形に組み直す (「外してあれば戻す」の読みは、そのまま)。
  const say = (ids: readonly number[]): string => (at <= 4 ? `今日は ${numbers(ids)} をやらない` : at === 5 ? `${numbers(ids)} を今日の予定に戻す` : `${numbers(ids)} は今日やる`);
  const each = [[ref], ref.split(/と|、/u)].map((list) => list.map((v) => namedBy(state, v))).find((list) => list.every((nodes) => nodes.length === 1));
  if (each !== undefined) return restTurn(state, say(each.flatMap((nodes) => nodes.map((n) => n.id))), today);
  const nodes = namedBy(state, ref);
  const says = nodes.map((n) => [n, say([n.id])] as const).filter(([, v]) => JSON.stringify(restTurn(state, v, today)?.state?.rest) !== JSON.stringify(state.rest)).slice(0, 3);
  // どれを指しても変わらないなら、まとめて番号で言ったのと同じに答える (「#19・#20 は、今日の予定に入っていません」)。1 つも指さなければ、番号の無い言い方になるので、`restTurn` は読まない。
  if (says.length === 0) return restTurn(state, say(nodes.map((n) => n.id)), today);
  return turn(withoutAsked(state), `まだ何も変えていません。\n${says.map(([n, v]) => `「${n.title}」のことなら「${v}」`).join('、')}と話してください。`, [...says.map(([, v]) => v), ...afterMove(state)], servicesOf(state));
}

/** 話の頭の「#5 以外」「#5 を除いて」(その番号は、頼みの相手ではない)。前には、頼みを先に言った文 (「全部1週間延ばして。」) が在ってもよい。 */
const EXCEPT = /^([^#:：]{0,24}?)(#\s*[0-9]+(?:\s*(?:と|や|、|,|・)\s*#\s*[0-9]+){0,9})\s*(?:以外|[をは]?\s*(?:除(?:い[てた]|く|外して)|抜(?:い|かし)て|のぞいて))(?:の(?:タスク|もの|やつ|分))?/u;
/** 「以外」の後ろ・頼みの頭の、相手を広げるだけの言葉 (「を全部」「は、ほかは」)。助詞は残す。 */
const ALL_OTHERS = /^[、,\s]*([をはも]?)[、,\s]*(?:(?:全部|ぜんぶ|すべて|全て|みんな|残り|ほか|他)(?:の(?:タスク|もの|やつ|分))?[、,\s]*([をはも]?))?[、,\s]*/u;
/**
 * 「#5 以外を1週間延ばして」「#5 を除いて全部完了」(2026-12-26)。言われた番号は変えない。
 * ほかのタスクが、今日の予定の残りか、済んでいない物ぜんぶかは決まらないので、何も変えずに、番号の付いた言い方を返す
 * (そのまま話して通る言い方だけ)。問いは、ほかの係へ (null)。「以外」の話でなければ undefined。
 * 直す前は、「#5 を除いて1週間延ばして」が #5 だけを延ばしていた。
 */
function exceptTurn(state: CoachState, rawText: string, today: string): CoachTurn | null | undefined {
  const t = numbered(plainAsk(rawText));
  const m = t.length > 100 ? null : EXCEPT.exec(t);
  if (m === null) return undefined;
  const [lead, after] = [String(m[1]), t.slice(m[0].length)];
  const tail = after.replace(ALL_OTHERS, '$1$2');
  // 頼みを先に言った形 (「全部1週間延ばして。#5 は除いて」) は、前の文が頼み。
  const ask = /^[をはも]?[。.!\s]*$/u.test(tail) ? lead.replace(ALL_OTHERS, '$1$2').replace(/[。.!、,\s]+$/u, '') : tail;
  if (ask === '' || /#\s*[0-9]/u.test(after)) return undefined;
  // 問い (「#5 を除いて延ばせる？」) は、ほかの係へ (飾りを外す前の言葉で見る)。
  if (/[?]\s*$/u.test(oneSpace(fold(rawText)).trim()) || ASKS_HELP.test(t)) return null;
  const out = [...new Set(taskIdsIn(String(m[2])))];
  const lost = out.filter((id) => !state.nodes.some((n) => n.id === id && n.kind === 'task'));
  if (lost.length > 0) return turn(withoutAsked(state), `${lost.join('・')} 番のタスクは、計画にありません。何も変えていません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], servicesOf(state));
  return someTurn(state, rawText, today, out, ask);
}

/** 「全部」「残り」で始まる頼みの頭 (「全部1週間延ばして」「残りを全部完了にして」「今日は全部やらない」)。 */
const ALL_TASKS = /^((?:今日|本日)は?[、,\s]*)?(?:(?:残り|のこり)(?:の(?:タスク|もの|やつ|分))?[をはも]?[、,\s]*(?:全部|ぜんぶ|すべて|全て)?|(?:全部|ぜんぶ|すべて|全て|全タスク)(?:の(?:タスク|もの|やつ|分))?|(?:タスク|期日)[をはも]?[、,\s]*(?:全部|ぜんぶ|すべて|全て))(?:の(?:期日|期限|締め?切り?))?[、,\s]*([をはもが]?)[、,\s]*/u;
/**
 * 「全部1週間延ばして」「残りを全部完了にして」(2026-12-26)。「全部」が、今日の予定の残りか、済んでいない物ぜんぶか、
 * 目標の期限ごとかは決まらないので、何も変えずに、そのまま話して通る言い方を返す。今までの読みが計画を変える話・番号の付いた話・
 * 通る言い方が 1 つも無い話 (問いも、こちら) は、今までどおり (undefined)。直す前は、コーチが応えなかった。
 */
function allTurn(state: CoachState, rawText: string, today: string): CoachTurn | undefined {
  const t = numbered(plainAsk(rawText));
  // 計画の確認中は、今までどおり (どの日を延ばすのかを聞く)。
  const m = state.phase !== 'active' || t.length > 100 || /#\s*[0-9]/u.test(t) ? null : ALL_TASKS.exec(t);
  const ask = m === null ? '' : `${m[1] ?? ''}${String(m[2])}${t.slice(m[0].length)}`.trim();
  return ask === '' ? undefined : someTurn(state, rawText, today, [], ask);
}

/** `out` のほかのタスク (`out` が空なら、全部) への頼み `ask` を、変えずに確かめる。 */
function someTurn(state: CoachState, rawText: string, today: string, out: readonly number[], ask: string): CoachTurn | undefined {
  const related = servicesOf(state);
  const chips = afterMove(state);
  const all = out.length === 0;
  const name = numbers(out, '・');
  const open = openTasks(state.nodes).map((n) => n.id).filter((id) => !out.includes(id));
  if (open.length === 0) return all ? undefined : turn(withoutAsked(state), `${name} のほかに、済んでいないタスクはありません。何も変えていません。`, chips, related);
  const todays = state.phase !== 'active' ? [] : dailyPlan(state, today).items.map((n) => n.id).filter((id) => !out.includes(id));
  const from = withoutAsked(state);
  /** 計画 (期限を変えると、計画も変わる)・今日だけ外す印のどちらかが変わったか。 */
  const moves = (next: CoachState | null): boolean => next !== null && (changesPlan(from, next) || JSON.stringify(next.rest) !== JSON.stringify(from.rest));
  const base = stepTurn(from, rawText, today, false, true)?.state ?? null;
  // 「全部…」は、今までの読みが変える話なら、任せる。
  if (all && moves(base)) return undefined;
  // そのまま話して通る言い方だけを出す。
  const sayFor = (ids: readonly number[]): string | undefined =>
    ids.length === 0 || ids.length > MAX_SAID
      ? undefined
      : (/^[をはものが]|^(?:完了|済|でき|出来|終わ|おわ|やった)/u.test(ask) ? [`${numbers(ids)} ${ask}`] : [`${numbers(ids)} を${ask}`, `${numbers(ids)} ${ask}`]).find((say) => {
          return moves(stepTurn(from, say, today)?.state ?? null);
        });
  const same = todays.length === open.length;
  const ways = [
    ...(same ? [] : [{ label: `今日の予定の残り (${numbers(todays, '・')})`, say: sayFor(todays) }]),
    { label: `済んでいないタスクぜんぶ (${open.length} 件)`, say: sayFor(open) },
    ...(all ? [{ label: '目標の期限ごと (計画を逆算し直す)', say: [`期限${/^[をはも]/u.test(ask) ? '' : 'を'}${ask}`].find((say) => moves(stepTurn(from, say, today)?.state ?? null)) }] : []),
  ].flatMap(({ label, say }) => (say === undefined ? [] : [{ label, say }]));
  if (ways.length === 0) {
    // ほかの読みが、計画を変えず、タスクのことも聞かないなら、任せる (「#4 以外は問題ないので、進めて」)。言われた番号を変える・聞く読みには、任せない。
    const asked = base?.dueFor;
    if (all || base === null || !(changesPlan(from, base) || base.answers.due !== from.answers.due || (asked !== undefined && (asked.ids.length > 0 || asked.yes !== null || asked.picks !== undefined || asked.drop !== undefined)))) return undefined;
    return turn(from, `まだ何も変えていません (${name} も変えていません)。${name} のほかのタスクを、まとめては変えられませんでした。\n変えるタスクを、番号で話してください。済んでいないタスクは ${numbers(open.slice(0, MAX_SAID), '・')}${open.length > MAX_SAID ? ' ほか' : ''} です。`, chips, related);
  }
  const says = ways.map((w) => w.say);
  const how = says.length === 1 ? `これでよければ「はい」と答えるか、下のボタンを押してください。` : '下のボタンから 1 つ選べます。';
  return turn(
    // 外す言い方は、「わかりました」では行わない (`drop` の印は「はい」だけを受ける)。
    askedState(state, { ...(says.length > 1 ? { picks: says } : DROP_SAY.test(String(says[0])) ? { drop: String(says[0]) } : { yes: String(says[0]) }), ...(state.phase === 'review' ? { farewell: null } : {}) }),
    `まだ何も変えていません${all ? '。' : ` (${name} は変えません)。${name} のほかの、`}どのタスクのことかを確かめさせてください。\n${ways.map((w) => `・${w.label}: 「${w.say}」`).join('\n')}\n${all && !/^(?:今日|本日)/u.test(ask) && !ways.some((w) => w.label.startsWith('済んで')) ? `(済んでいないタスク ${open.length} 件を、まとめては変えられませんでした。変えるなら、番号で分けて話してください)\n` : ''}${how}`,
    [...says, ...chips],
    related,
  );
}

/** 早める頼みの言い終わり (「早めて」「前倒しして」「繰り上げて」)。 */
const SOONER = '(?:早め(?:て|る|たい|ます)|早く(?:して|する|したい|します)|前倒し(?:に)?(?:して|する|したい|します|で)?|繰り?上げ(?:て|る|たい|ます))';
/** 「#4 を1週間早めて」「#4 と #5 の期日を3日前倒しして」「期限を1か月早めて」「#4 を2月1日に早めて」。話の全部がこの頼みのときだけ読む。 */
const SOONER_ASK = new RegExp(
  `^(?:(#\\s*[0-9]+(?:\\s*(?:と|、|,|・)\\s*#\\s*[0-9]+){0,9})\\s*(?:の(?:期日|期限|締め?切り?|〆切り?|納期|日付?))?|(${GOAL_NAME}))\\s*[をはも]?\\s*(?:(?:あと|さらに|もう)?\\s*(${ONE_LENGTH})\\s*間?\\s*分?\\s*(?:だけ|ほど|くらい|ぐらい)?|([^。、#]{2,16}?)\\s*(?:に|へ|まで))?\\s*${SOONER}\\s*${PLEASE}$`,
  'u',
);
/** 番号も「期限」も言わない、続けて早める頼み (「もう1週間早めて」「さらに3日前倒しして」「もう少し早めて」)。 */
const SOONER_MORE = new RegExp(`^(?:(もう|さらに|あと|もっと)\\s*)?(?:(${ONE_LENGTH})\\s*間?\\s*分?\\s*(?:だけ|ほど|くらい|ぐらい)?|(少し|ちょっと))?\\s*${SOONER}\\s*${PLEASE}$`, 'u');
/** 早める長さの候補 (どれだけ早めるかを聞くとき)。 */
const SOONER_LENGTHS: readonly string[] = ['1日', '3日', '1週間', '1か月'];
/**
 * 期日・期限を早める頼み (2026-12-26)。いまの日から数えて前の日にする (「#4 の期日を変える: 日付」「期限を変える: 日付」と話したのと同じに行う)。
 * 長さを言わなければ、何も変えずに、どれだけ早めるかを聞く。今日より前になる・いまより前にならないなら、変えずにわけを言う。
 * 直す前は、コーチが応えなかった。早める頼みでなければ undefined。
 */
function soonerTurn(state: CoachState, rawText: string, today: string): CoachTurn | undefined {
  const t = numbered(plainAsk(rawText));
  const plain = t.length <= 100 && !/[?]\s*$/u.test(oneSpace(fold(rawText)).trim());
  const m = plain ? SOONER_ASK.exec(t) : null;
  const more = plain && m === null ? SOONER_MORE.exec(t) : null;
  if (more !== null && (more[1] ?? more[2] ?? more[3]) !== undefined) {
    // 番号を言わない「もう1週間早めて」は、動かしたばかりのタスクの話 (印は、動かしたすぐ次の話の間だけ在る)。
    const ids = (state.dueMoved ?? []).map((v) => v.id);
    if (ids.length > 0) return soonerTurn(state, `${numbers(ids)} を${more[2] ?? ''}早めて`, today);
    // 動かしたばかりのタスクが無ければ、目標の期限のことかを確かめる (長さを言ったときだけ)。
    const say = more[2] === undefined ? undefined : `期限を${more[2]}早めて`;
    const to = say === undefined ? null : periodEnd(soonerTurn(withoutAsked(state), say, today)?.state ?? state);
    const now = periodEnd(state);
    if (say === undefined || to === null || now === null || to >= now) return undefined;
    return turn(askedState(state, { yes: say }), `目標の期限を ${String(more[2])}早めるなら、「${say}」と話してください (${now} から ${to} になります)。期限はまだ変えていません。`, [say, '全体を見せて'], servicesOf(state));
  }
  if (m === null) return undefined;
  const from = withoutAsked(state);
  const related = servicesOf(state);
  const chips = afterMove(state);
  const ids = m[1] === undefined ? [] : [...new Set(taskIdsIn(m[1]))];
  const [length, day] = [m[3], m[4]];
  const who = ids.length === 0 ? '期限を' : `${numbers(ids)} の期日を`;
  const name = ids.length === 0 ? '目標の期限' : `${numbers(ids, '・')} の期日`;
  // いまの日 (タスクは、済んでいない・習慣でないタスクの期日)。読めない物が在れば、ふつうの期日の話として返す (見当たらない・完了している・習慣)。
  const nodes = ids.map((id) => state.nodes.find((n) => n.id === id && n.kind === 'task'));
  const odd = ids.find((_, i) => nodes[i] === undefined || nodes[i]?.done === true || nodes[i]?.repeat !== undefined || nodes[i]?.due == null);
  if (odd !== undefined) return moveTaskDue(from, odd, { kind: 'ask' }, today, related);
  const dues = ids.length === 0 ? [periodEnd(state)] : nodes.map((n) => n?.due ?? null);
  const now = dues[0] ?? null;
  if (now === null) return turn(from, `いまの期限を日付として読めないので、早めた日を出せません。${changeDueExample(state, today)}のように、新しい期限を話してください。`, chips, related);
  /** 「期日を変える: 日付」と話して、どれも前の日になるか。 */
  const earlier = (say: string): CoachTurn | null => {
    const next = stepTurn(from, say, today);
    const after = next?.state ?? null;
    const moved = after === null ? [] : ids.length === 0 ? [periodEnd(after)] : ids.map((id) => dueOfTask(after, id) ?? null);
    return next !== null && moved.every((d, i) => d !== null && d < String(dues[i])) ? next : null;
  };
  const sayFor = (l: string): string | null => {
    const days = dues.map((d) => (d === null ? null : extendedDay(d, l, -1)));
    return days[0] == null || days.some((d) => d !== days[0]) ? null : `${who}変える: ${days[0]}`;
  };
  if (day !== undefined) {
    const say = `${who}変える: ${day}`;
    const done = earlier(say);
    if (done !== null) return done;
    return turn(from, `${name} (いまは ${[...new Set(dues)].join('・')}) は、変えていません。「${day}」が、いまより前の日として読めませんでした。「${who}変える: 」に続けて、日付を話してください。`, chips, related);
  }
  if (length === undefined) {
    const ways = SOONER_LENGTHS.flatMap((l) => {
      const say = sayFor(l);
      return say !== null && earlier(say) !== null ? [{ l, say }] : [];
    });
    if (ways.length === 0) return turn(from, `${name} (いまは ${[...new Set(dues)].join('・')}) は、変えていません。これより前にできる日が見つかりませんでした。「${who}変える: 」に続けて、日付を話してください。`, chips, related);
    return turn(
      askedState(state, { picks: ways.map((w) => w.say), ...(state.phase === 'review' ? { farewell: null } : {}) }),
      `まだ何も変えていません。${name} (いまは ${[...new Set(dues)].join('・')}) を、どれだけ早めますか？\n${ways.map((w) => `・${w.l}早める: 「${w.say}」`).join('\n')}\n下のボタンから 1 つ選べます。`,
      [...ways.map((w) => w.say), ...chips],
      related,
    );
  }
  const say = sayFor(length);
  if (say === null) {
    // いまの期日が違うタスクは、早めた日も違う。1 つずつの言い方を返す。
    const each = ids.map((id) => `#${id} を${length}早めて`).filter((v) => works(from, v, today));
    return each.length === 0 ? turn(from, `${name}は、変えていません。${length}早めた日にできませんでした。`, chips, related) : oneByOne(state, `いまの期日がそろっていないので、まとめては早められません。まだ何も変えていません。`, each, related);
  }
  const done = earlier(say);
  if (done !== null) return done;
  const to = say.slice(say.lastIndexOf(' ') + 1);
  const why = to < today ? `今日 (${today}) より前になります` : 'その日にはできませんでした';
  return turn(from, `${name}は、変えていません (いまは ${now})。${length}早めると ${to} で、${why}。ほかの日にするなら、「${who}変える: 」に続けて、日付を話してください。`, chips, related);
}

/** # で名指したタスクの題を除いた発話 (題の中の「取り消し」「習慣化」「できなかった」を頼みと読まない)。除くと頼みの語が残らなければ、発話のまま。 */
function withoutNamedTitle(state: CoachState, t: string): string {
  const id = taskIdIn(t);
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return t;
  const title = fold(node.title);
  const at = t.indexOf(title);
  // 題として言っているのは、発話の頭か番号のすぐ後ろに在るときだけ (題が「取り消し」のタスクの「#7 完了を取り消して」を崩さない)。
  if (at < 0 || !/^(?:[^0-9a-z]*#\s*[0-9]+)?[\s「『の]*$/u.test(t.slice(0, at))) return t;
  const rest = `${t.slice(0, at)} ${t.slice(at + title.length)}`;
  return TASK_TALK.test(rest) && taskIdIn(rest) === id ? rest : t;
}

/** 番号の印を付けずに言った番号 (「4おわった」「4と5は完了」「4は終わったけど、5はまだ」)。数える語の付いた数 (「4時に」「5件」) と、ほかの物の番号 (「第5章」「Q4」) は違う。 */
const LOOSE_START =
  /(?<=^|[、。,.!?\s]|けど|ので|から|のに|[てで]|[0-9]\s*[もとや])[0-9]+(?!\s*(?:つ|個|件|人|回))(?=(?:\s*(?:と|、|,|・|〜|~)\s*[0-9]{1,4}){0,20}[、\s]*(?:は|が|も|を(?!\s*取り?消)|って|まで|だけ|の\s*(?:完了|済|チェック|やつ|分|方|ほう|件|タスク)|全部|ぜんぶ|両方|ど[っち]|まとめ|もう|まだ|やっと|昨日|今日|さっき|無事|完了|済|終|おわ|でき|出来|片付|無理|クリア|や[っり]|取り?消))/gu;
/** 文の途中の、印の無い番号 (「#4 は完了、5を優先して」の 5)。 */
const LOOSE_NEXT = /(?<=[、。,.!?\s]|けど|ので|から|のに)[0-9]{1,3}(?=(?:\s*[とや、,・]\s*[0-9]{1,3}){0,9}\s*(?:はもう|は(?![0-9])|も|を(?!\s*取り?消)|まだ|完了|済|途中|でき))/gu;
/** 番号の印をそろえた発話 (「4番」「タスク4」「4と5は」「#4と5」「4〜6番」を「#4」「#5」と読む)。 */
const numbered = (t: string): string => {
  const h = hashed(t).replace(/(?<![0-9#/月:.]\s*)([0-9]{1,4})(?=\s*(?:と|、|,|・|〜|~)\s*#)/gu, '#$1');
  return (h.includes('#') ? h.replace(LOOSE_NEXT, '#$&') : h.replace(LOOSE_START, '#$&').replace(/(?<=^|[、。\s])([0-9]{1,3})(?=を\s*取り?消.*#)/gu, '#$1')).replace(LOOSE_LIST, asHashed);
};
/** 頼みと報告を取り下げたり、打ち消したりする、後ろの話 (「完了。あ、でも11月ぶんがまだ」)。 */
const TAKEN_BACK = /^(?:と(?!りあえず)|って|なんて|とは|か(?![一-龠])|[や止]め(?!な|ず|ま)|中止)|やっぱ|しないで|待って|間違(?!いが)|まちが|じゃな|訂正|嘘|冗談|取り?消/u;
/** 済んだ報告の後ろで、済んでいないと分かる話。 */
const NOT_YET = /まだ(?!時間|元気|余裕|早い|いける)|本当|(?<!全部)かな|^かも|違う|戻し|やり直|抜けて|漏れ|つもり|はず(?![らすし])|未完|途中|半分|わけ|反映|残(?:って|り(?!は[^。]{0,12}(?:回|ます)))|足り|差し戻|全部じゃ|だけ$|消え|[られ]れな|(?:終わ[っら]|でき|やっ|済ん)(?:[てで]は?い?)?(?:な|ません)|しなくて(?!大丈夫)|たぶん|多分|気がする/u;
/** 取り消しを、やめる話 (「取り消し、いややめとく」)。 */
const KEEPS_DONE = /やめと|そのまま|しなくて|やっぱ/u;
/** 番号の話の全部 (番号と題を除いた言葉) から、言い切った頼みか報告を言った順に読む (「完了。次は？」「終わったんだけど、次どれ？」)。決まらなければ空。 */
function saidOut(lead: string, words: string, title: string): readonly string[] {
  const before = evened(lead);
  const t = `${before}${evened(words)}`;
  if (t.length > 200) return [];
  const cuts = [...t.matchAll(/[。.!?、,\s]+|(?:けど|のに|ので(?!き)|から)(?=[^。.!?、,\s])|て(?=全体|今日の|次[をのへ])|$/gu)].map((m) => m.index + m[0].length).filter((at) => at > before.length || words === '').reverse();
  for (const at of cuts) {
    const said = t.slice(0, at);
    const own = clearCommand(said) ?? (FAIL_END.test(said) && !IF_SAID.test(mainOf(said)) ? 'できなかった' : null);
    const say = own === '完了' && !isOwnThing(doneThing(said) ?? '', title) ? null : own;
    const rest = t.slice(at);
    if (say === '毎日やる' && !/毎[日朝晩]/u.test(said) && WEEKLY_CYCLE.test(t)) return ['毎週やる'];
    if (say !== null && !(say === '取り消し' ? KEEPS_DONE : TAKEN_BACK).test(rest) && !(say === '完了' && NOT_YET.test(rest))) {
      // 「毎日の習慣にして優先度を上げて」は 2 つの頼み。
      const at = said.lastIndexOf(lastOf(mainOf(said)));
      const first = at <= before.length ? [] : saidOut('', said.slice(0, at), title).filter((v) => v !== say && v !== 'できなかった' && !(v === '完了' && say === '取り消し') && ![v, say].every((c) => /習慣|毎/u.test(c)));
      return [...first, say];
    }
  }
  return [];
}
/** 番号の後ろに話が無いか (「完了 #4」「終わったのは4番です」「洗い出し(#6)」)。 */
const NO_WORDS = /^[、,。)」』\s]*(?:の(?:方|ほう|やつ|件|タスク|分))?\s*(?:だけ|のみ)?\s*(?:[をはがもにね]|です|だ|よ|お願い(?:します)?|[。、,.!\s])*$/u;
/** 番号の前の、頼みを変えない言葉 (「ごめん、」「そういえば、」「報告:」「あと」「さっき完了にした」)。 */
const BY_THE_WAY = /(?:[、,:。!\s]|ですが|ますが|まずは?|あと|それと|それから|ついでに|できれば|(?:さっき|昨日|間違えて|間違って)?完了に?した|[いるただすん](?<!あした|あす)(?:が|けれども?|けど|ので|から))$/u;
/** どれのことか決めていない話 (「#4 か #5」「どっちか」)・そのタスクを外す話 (「#5 を除いて」)・言い直し (「あ、#5 の間違い」)。 */
const [EITHER, NOT_THIS, WRONG_ONE] = [/ど(?:ちら|っち|れ)か|#\s*[0-9]+\s*か\s*#/u, /^\s*(?:を除|以外)/u, /^\s*の\s*(?:間違|まちが)/u];
/** ほかの日の話 (「昨日はやった」)。毎日の習慣の、今日の分ではない。 */
const PAST_DAY = /昨日|きのう|一昨日|おととい|先週|前に/u;
/** 番号 1 つの話。`say` は、言い切った頼みか報告 (決まらなければ null)。 */
interface Told extends Said {
  readonly say: string | null;
}
/** 番号ごとの話 (1 つの番号に頼みが 2 つ在れば 2 つ)。番号の後ろに話が無ければ、番号の前で言ったことを読む。 */
function toldIn(state: CoachState, t: string): readonly Told[] {
  const h = numbered(t);
  const at = h.search(/#\s*[0-9]/u);
  const said = at < 0 ? [] : shareWords(state, saidByNumber(state, h.slice(at))).slice(0, MAX_SAID);
  const lead = h.slice(0, Math.max(0, at)).replace(titleOf(state, said[0]?.id ?? 0), '').replace(/^[「『\s]+|(?<![(「『\s])[(「『\s]+$/gu, '').replace(/^(?:(?:コーチ|えー?っ?と|あの|はい|すみません|では|じゃあ?)[、,!。\s]+)+/u, '');
  const bare = said.every(({ words }) => NO_WORDS.test(words));
  const unsure = EITHER.test(h) || said.some(({ words }) => WRONG_ONE.test(words));
  const out: Told[] = [];
  let waits = unsure;
  for (const [i, { id, words }] of said.entries()) {
    const title = titleOf(state, id);
    // 「#16から#18まで全部」の「まで」と「#4 と #5 の2つとも」は、並び全体の話。「#4 完了 と #5 完了」の「と」は、並べる言葉。
    const all = said.length > 1 ? words.replace(/^\s*(?:まで|[、,の\s]*(?:両方|[0-9]\s*[つ件個])(?:とも)?\s*[がはも]?)/u, '').replace(/[、,\s]*と[、,\s]*$/u, '') : words;
    const own = all.replace(/^[」』)\s]+/u, '');
    const head = i === 0 ? lead : '';
    const [before, after] = bare ? [lead.replace(/(?:の|やつ|もの|番号)?[はが]?[→:。、\s]*$/u, ''), ''] : [head, head !== '' && !/^[、,。]/u.test(own) ? own.replace(OWN_WORDS, '') : own];
    const daily = state.nodes.some((n) => n.id === id && n.repeat === 'daily') && PAST_DAY.test(own);
    let says: readonly (string | null)[] = [];
    if (saysToo(words) && i > 0) says = out.filter((v) => v.id === said[i - 1]?.id).map((v) => v.say);
    else if (!waits && !NOT_THIS.test(words) && !(NO_WORDS.test(after) && !bare)) {
      says = saidOut(before, after, title);
      if (says.length === 0 && !bare && head !== '' && BY_THE_WAY.test(head) && ![NOT_DONE, IF_SAID].some((re) => re.test(evened(head).replace(/そういえば|できれば|あと/gu, '')))) says = saidOut('', own, title);
    }
    // 題が頼みの語そのものなら (「#20 取り消し」)、題ではなく頼み。
    if (says.length === 0 && words === '' && !h.includes('」')) says = saidOut('', title, '');
    const does = says.filter((v) => !(daily && v === '完了'));
    for (const say of does.length === 0 ? [null] : does) out.push({ id, words: `${before}${after}`, say });
    // 「#4 が終わったら #5 を優先して」は、先の話。
    waits = unsure || /(?:たら|れば|なら|次第|たあと|た後)(?:に|で)?[、,\s]*$/u.test(words);
  }
  return out;
}
/** 番号の話が、コーチへの報告ではなく相談か (「#4 を早く終わらせるコツを教えて」)。AI が答える。 */
const ASKS_HELP = /教えて|コツ|方法|どう(?:すれば|したら|やったら|しよう)|一緒に|作って|手伝って|なぜ|なんで|理由|相談|例[をは]|やり方|進め方|考えて|って何|とは[?]?$/u;
/** 番号の話の語 (決まらない話に、いまの様子と言い方を返すか)。 */
const TASK_TALK = /完了|終[わえ了]|おわ|でき|出来|(?<![一-龠])済|片付|間に合|無理|だめ|ダメ|取り?消|戻[しす]|優先|後回し|習慣|くり返|繰り?返|毎[日週朝晩]|週1|まだ|クリア|達成|完成|仕上|済ま/u;
/** 番号と一緒に言い切った頼みと報告 (完了・できなかった・取り消し・習慣・優先度) を行う。1 つも無ければ null。 */
function toldTurn(state: CoachState, told: readonly Told[], today: string, related: readonly ServiceId[]): CoachTurn | null {
  const fails = told.filter((v) => v.say === 'できなかった');
  const own = [...told.filter((v) => v.say !== null && v.say !== 'できなかった'), ...fails.slice(0, 1)];
  const [first] = own;
  if (first === undefined) return null;
  const left = told.filter((v) => v.say === null && (TASK_TALK.test(v.words) || DUE_TALK.test(v.words) || /計画から\s*外/u.test(v.words)) && !/まだ|ない|ません|途中/u.test(v.words)).map((v) => `#${v.id}`);
  const later = [...new Set(fails.slice(1).map((v) => `#${v.id}`))];
  const note = `${unreadNote(left)}${later.length === 0 ? '' : `\n(${later.join('・')} の「できなかった」は、この後でもう一度話してください)`}`;
  const says = [...new Set(own.map((v) => `#${v.id} ${v.say === 'できなかった' ? v.words : v.say}`))];
  if (says.length === 1) {
    const one = sayTurn(state, first, today, related);
    return note === '' ? one : { ...one, text: `${one.text}${note}` };
  }
  const done = runSays(state, says, today, MAX_SAID);
  return done === null ? null : turn(done.state, `${done.texts.map((v, i) => (i === done.texts.length - 1 ? v : firstPart(v))).join('\n\n')}${note}`, done.chips, related);
}
/** 番号 1 つの、言い切った頼みか報告を行う。 */
function sayTurn(state: CoachState, { id, words, say }: Told, today: string, related: readonly ServiceId[]): CoachTurn {
  if (say === '取り消し') return undoTurn(state, id, today, related);
  if (say === 'できなかった') return failTurn(state, id, words, today, related);
  if (say === '完了') return doneTurn(state, id, today, related);
  return String(say).startsWith('優先') ? priorityTurn(state, id, String(say).includes('上げ') ? 1 : -1, related) : habitTurn(state, id, say, related);
}
/** 題と照らさない言葉 (いつ・どのように・「やつ」・済んだと言う言葉)。 */
const NOT_THING =
  /今[日朝晩回週月]?|本日|昨[日夜晩]|一昨日|先[週月程日]|朝|昼|夜|夕方?|午[前後]|全[部て]|一[応旦気人通]|無[事理]|最後|結局|自分|何|作業|仕事|タスク|件|分|方|用|事|時|中|間|後|前|早|頑張|頼|大変|疲|作|書|数|終|完[了成]|済|片付|出来|達成|仕上|駄目|ダメ|失敗|断念|挫折|合|手|回|進|クリア|コンプリート|ok/gu;
/** 話の中の、物や動きを指す字 (漢字・カタカナ・英字の並び)。 */
const thingWords = (v: string): readonly string[] => v.match(/[一-龠々]+|[ァ-ヶー]{2,}|[a-z]{2,}/gu) ?? [];
/** 題の終わりの動き (「一覧にする」の「一覧にする」、「候補を 5 つ書く」の「書く」)。 */
const actionOf = (title: string): string => /(?:[一-龠々ァ-ヶーa-z]+にする|[一-龠々ァ-ヶーa-z](?![をがでへはものに])(?:[ぁ-ん一-龠々ァ-ヶーa-z0-9](?<![をがでへはものに]))*)$/u.exec(title)?.[0] ?? '';
/** 動きを済ませたと言う形 (「一覧にした」「書きました」)。動きが名前 (「請求書の整理」の「整理」) なら「整理した」。 */
function pastOf(action: string): RegExp {
  const stem = action.slice(0, -1);
  const pasts: Readonly<Record<string, string>> = { う: '(?:った|いました)', つ: '(?:った|ちました)', る: '(?:っ|り?まし)?た', く: '(?:い|っ|きまし)た', ぐ: '(?:いだ|ぎました)', す: 'し(?:まし)?た', む: '(?:んだ|みました)', ぶ: '(?:んだ|びました)', ぬ: '(?:んだ|にました)' };
  const past = pasts[action.slice(-1)];
  if (/する$/u.test(action)) return new RegExp(`${action.slice(0, -2)}[をも]?し(?:まし)?た`, 'gu');
  return new RegExp(past === undefined ? `${action}[をも]?し(?:まし)?た` : `${stem}${past}`, 'gu');
}
/** 番号の無い報告 (「売上の一覧できたよ」「見積書送った」) が、どのタスクの話か。 */
interface Guess {
  readonly node: GoalNode;
  readonly say: '完了' | 'できなかった';
  /** 話の言葉が、どれも題に在るか。 */
  readonly all: boolean;
  /** 題の言葉が 2 つ以上と、終わりの動きが合うか (題の言葉をぜんぶ言ったときも)。 */
  readonly sure: boolean;
  /** 報告の後ろの話。 */
  readonly rest: string;
}
/** 題の言葉 (長い順)。「合わない」「やらない」も 1 つの言葉。 */
const titleWords = (title: string): readonly string[] => [...new Set([...(title.match(/[一-龠々]?[ぁ-ん]{1,2}ない/gu) ?? []), ...thingWords(title)])].sort((a, b) => b.length - a.length);
/** 話の中の題の言葉を印に替える (動きは ヰ・2 字以上は ヱ・1 字は ヮ)。題の中の「合わない」「目標」を、打ち消しや予定と読まない。 */
const marked = (t: string, words: readonly string[], doing: string): string => words.reduce((v, w) => v.replaceAll(w, w === doing ? 'ヰ' : w.length > 1 ? 'ヱ' : 'ヮ'), t);
/** 印の数。 */
const marksIn = (t: string, mark: string): number => t.split(mark).length - 1;
/** 題に無い言葉。 */
const otherWords = (t: string): readonly string[] => [...thingWords(t.replace(/[ヰヱヮ]/gu, ' ').replace(NOT_THING, ' ')), ...(t.match(/[一-龠々]?[ぁ-ん]{1,2}ない/gu) ?? [])];
/** 話の切れ目。 */
const CLAUSE_END = /[。.!、,\s]+|(?:けど|のに|ので(?!き)|から)(?=.)|$/gu;
/** 番号の無い話を、タスク 1 つの報告として読む。題と合わない・済んだと言い切らないなら null。 */
function guessNode(node: GoalNode, spoken: string): Guess | null {
  // 「行ってきた」は「行った」。
  const t = spoken.replace(/(?<=[っいし])てき(?=た|ました)/gu, '');
  const title = evened(fold(node.title));
  const action = actionOf(title);
  const doing = thingWords(action)[0] ?? '';
  if (doing === '') return null;
  // 「見積書送ったよ」は、「見積書」の話と、題の動きが済んだ話。
  const past = pastOf(action);
  const did = past.test(t);
  const words = titleWords(title);
  const said = marked(did ? t.replace(past, (m) => (/ました$/u.test(m) ? '終わりました' : '終わった')) : t, words, doing);
  const ends = [...t.matchAll(CLAUSE_END)];
  for (const [i, m] of [...said.matchAll(CLAUSE_END)].entries()) {
    const cut = said.slice(0, m.index + m[0].length);
    const own = clearCommand(cut) ?? (FAIL_END.test(cut) && !IF_SAID.test(mainOf(cut)) ? 'できなかった' : null);
    const rest = said.slice(cut.length);
    if (own === null) continue;
    if ((own !== '完了' && own !== 'できなかった') || TAKEN_BACK.test(rest) || NOT_YET.test(rest)) return null;
    const doings = marksIn(cut, 'ヰ') + (did ? 1 : 0);
    const known = doings + marksIn(cut, 'ヱ') + (did ? marksIn(cut, 'ヮ') / 2 : 0);
    const others = otherWords(cut);
    if ((known < 2 && doings === 0) || others.length > (known >= 2 ? 2 : 0)) return null;
    const all = others.length === 0;
    const whole = words.every((w) => (w === doing && did) || t.includes(w));
    const end = ends[i];
    return { node, say: own, all, sure: all && (whole || (doings > 0 && known >= 2)), rest: end === undefined ? '' : t.slice(end.index + end[0].length) };
  }
  return null;
}
/** 番号の無い話が、どのタスクの報告か (言葉がどれも題に在るタスクが在れば、それだけ)。 */
function guessesIn(state: CoachState, t: string): readonly Guess[] {
  if (t.length > 100 || t.includes('#') || ASKS_HELP.test(t)) return [];
  const found = state.nodes.flatMap((n) => (n.kind === 'task' ? (guessNode(n, t) ?? []) : []));
  return found.some((v) => v.all) ? found.filter((v) => v.all) : found;
}
/** 番号の無い話が、1 つのタスクの報告と決まるか。 */
const isSureGuess = (same: readonly Guess[]): boolean => same.length === 1 && same[0]?.sure === true;
/** 番号の無い報告の返事。1 つに決まれば行い (続けて話した報告も)、決まらなければ、番号の付いた言い方を返す。どの題とも合わなければ null。 */
function guessTurn(state: CoachState, t: string, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const same = guessesIn(state, t);
  const [first] = same;
  if (first === undefined) return null;
  if (isSureGuess(same)) {
    const one = sayTurn(state, { id: first.node.id, words: t, say: first.say }, today, related);
    const next = one.state === null || one.state.splitFor !== undefined ? null : guessTurn(one.state, first.rest, today, related);
    return next === null ? one : { ...next, text: `${firstPart(one.text)}\n\n${next.text}` };
  }
  const says = same.map((v) => [v.node, `#${v.node.id} ${v.say}`] as const).filter(([, say]) => works(state, say, today) || say.endsWith('できなかった')).slice(0, 3);
  if (says.length === 0) return null;
  return turn(state, `まだ何も変えていません。\n${says.map(([n, say]) => `「${n.title}」のことなら「${say}」`).join('、')}と話してください。`, [...says.map(([, say]) => say), '今日の予定'], related);
}
/** 番号の無い話が 2 つ以上続くか (「売上の一覧できた。費用の書き出しは明日にして」)。 */
const SEVERAL = /[。、,!\n]\s*[^\s。、,!]/u;
/** 頼みの頭の、タスクを指す言葉の後ろ。 */
const AFTER_NAME = /(?:やつ|件|分|タスク)?(?:の(?=(?:期日|期限|締め?切|〆切|納期|優先|習慣|完了|チェック|やつ|件|分|タスク))|[をはも]|だけ|[、,\s]+)/gu;
/** 言葉が指すタスク。題の言葉が 2 つ以上 (か、題のぜんぶ) で、題に無い言葉が無い物。 */
function namedBy(state: CoachState, ref: string): readonly GoalNode[] {
  const v = evened(ref).trim().replace(/の$/u, '');
  if (v.length < 2 || v.length > 40) return [];
  const tasks = state.nodes.filter((n) => n.kind === 'task');
  const same = tasks.filter((n) => evened(fold(n.title)).replace(/\s/gu, '') === v.replace(/\s/gu, ''));
  if (same.length > 0) return same;
  return tasks.filter((n) => {
    const title = evened(fold(n.title));
    const said = marked(v, titleWords(title), thingWords(actionOf(title))[0] ?? '#');
    return marksIn(said, 'ヰ') + marksIn(said, 'ヱ') + marksIn(said, 'ヮ') / 2 >= 2 && otherWords(said).length === 0;
  });
}
/** 話の頭でタスクを指した言葉を、番号に替える (「売上の一覧を明日にして」→「#4 を明日にして」)。1 つに決まらなければ null。 */
function numberedClause(state: CoachState, clause: string): string | null {
  const report = guessesIn(state, clause.replace(/[。、,!\s]+$/u, ''));
  if (report.length > 0) return isSureGuess(report) ? `#${String(report[0]?.node.id)} ${String(report[0]?.say)}。` : null;
  for (const m of [...clause.matchAll(AFTER_NAME)].reverse()) {
    const ref = clause.slice(0, m.index);
    const refs = [[ref], ref.split(/と|、/u)].find((list) => list.every((v) => namedBy(state, v).length === 1));
    if (refs !== undefined) return `${refs.map((v) => `#${String(namedBy(state, v)[0]?.id)}`).join('と')} ${clause.slice(m.index).replace(/^(?:やつ|件|分|タスク)/u, '')}`;
  }
  return null;
}
/** 2 つか 3 つのタスクを指す頼み (題「売上の集計」と「売上の集計を送る」が在るときの「売上の集計を明日にして」)。番号の付いた言い方を並べて聞く。 */
function whichTurn(state: CoachState, t: string, today: string): CoachTurn | null {
  for (const m of [...t.matchAll(AFTER_NAME)].reverse()) {
    const nodes = namedBy(state, t.slice(0, m.index));
    if (nodes.length === 0) continue;
    const says = nodes.map((n) => [n, `#${n.id} ${t.slice(m.index)}`] as const).filter(([, say]) => works(state, say, today));
    return nodes.length > 3 || says.length === 0 ? null : turn(state, `まだ何も変えていません。\n${says.map(([n, say]) => `「${n.title}」のことなら「${say}」`).join('、')}と話してください。`, says.map(([, say]) => say), servicesOf(state));
  }
  return null;
}
/** 番号の無い頼み (「売上の一覧を1週間延ばして」「費用の書き出しの優先度を上げて」) を、番号の付いた頼みとして行う。計画が変わらず、日も聞かないなら null。 */
function titledTurn(state: CoachState, text: string, today: string): CoachTurn | null {
  const t = oneSpace(fold(text)).trim();
  if (t.length > 100 || /#|[0-9]\s*番/u.test(t) || ASKS_HELP.test(t)) return null;
  const clauses = t.split(/(?<=[。!\n])|(?<=(?:て|た|よ|です|ます|けど|から|ので|で)[、,])/u);
  const numbers = clauses.map((v) => numberedClause(state, v));
  // 後ろの、どのタスクとも決まらない話は、番号で言ったときと同じに読む。
  if (numbers[0] == null) return clauses.length === 1 ? whichTurn(state, t, today) : null;
  const next = stepTurn(state, clauses.map((v, i) => numbers[i] ?? v).join(''), today, true);
  return next === null || next.state === null || next.state.phase !== state.phase || !(changesPlan(state, next.state) || (next.state.dueFor !== undefined && next.state.dueFor !== state.dueFor)) ? null : next;
}
/** 番号の話が、頼みとも報告とも決まらないとき (「#4 が終わりません」「#4 は半分できた」「#4 終わった？」) の返事。何も変えずに、いまの様子と、通じる言い方を返す。 */
function unclearTurn(state: CoachState, told: readonly Told[], today: string, related: readonly ServiceId[]): CoachTurn | null {
  const about = told.filter((v) => TASK_TALK.test(v.words));
  const nodes = [...new Set(about.map((v) => v.id))].flatMap((id) => state.nodes.filter((n) => n.id === id && n.kind === 'task')).slice(0, 3);
  const words = about.map((v) => v.words).join(' ');
  if (nodes.length === 0 || ASKS_HELP.test(words)) return null;
  const [rank, habit] = [/優先|後回し/u.test(words), /習慣|くり返|繰り?返|毎[日週朝晩]|週1/u.test(words)];
  const tells = nodes.map((n) => {
    const done = n.done || (isHabit(n) && !habitDue(n, today));
    const how: readonly (readonly [string, string])[] = rank
      ? [['先にやるなら', '優先度を上げて'], ['後に回すなら', '優先度を下げて']]
      : habit
        ? isHabit(n) ? [['習慣をやめるなら', '習慣をやめる']] : [['習慣にするなら', '毎日やる'], ['週に 1 回なら', '毎週やる']]
        : done ? [['まだ終わっていないなら', '取り消し']] : [['終わったら', '完了'], ['進まないときは', 'できなかった']];
    const says = how.map(([when, say]) => [when, `#${n.id} ${say}`] as const).filter(([, say]) => works(state, say, today));
    const now = [done ? '完了' : '未完了', ...(isHabit(n) ? [`${cycleLabel(n.repeat as HabitCycle)}の習慣`] : []), ...(rank || priorityOf(n) !== 0 ? [`優先度 ${priorityOf(n)}`] : [])].join('・');
    return { text: `#${n.id} 「${n.title}」は、いま${now}です。${says.length === 0 ? '' : `${says.map(([when, say]) => `${when}「${say}」`).join('、')}と話してください。`}`, chips: says.map(([, say]) => say) };
  });
  return turn(state, `まだ何も変えていません。\n${tells.map((v) => v.text).join('\n')}`, [...tells.flatMap((v) => v.chips).slice(0, 4), '今日の予定'], related);
}
/** 完了の報告。習慣は、その回の分だけを済みにする。 */
function doneTurn(state: CoachState, id: number, today: string, related: readonly ServiceId[]): CoachTurn {
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return turn(state, `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  if (node.repeat !== undefined) {
    if (!habitDue(node, today)) return turn(state, `#${id} 「${node.title}」は${node.repeat === 'weekly' ? '今週' : '今日'}の分がすでに完了しています。`, ['今日の予定'], related);
    const nextHabit: CoachState = { ...state, nodes: state.nodes.map((n) => (n.id === id ? { ...n, doneOn: today } : n)) };
    return turn(nextHabit, `🔁 #${id} 「${node.title}」の${node.repeat === 'weekly' ? '今週' : '今日'}の分を完了にしました。習慣なので、${node.repeat === 'weekly' ? '7 日後' : '翌日'}にまた予定へ戻ります。\n\n${renderPlan(nextHabit, today)}`, planChips(nextHabit, today, id), related);
  }
  if (node.done) return turn(state, `#${id} はすでに完了しています。`, ['今日の予定'], related);
  const next: CoachState = { ...state, nodes: state.nodes.map((n) => (n.id === id ? { ...n, done: true, doneOn: today } : n)) };
  const left = openTasks(next.nodes).length;
  if (left > 0) return turn(next, `☑ #${id} 「${node.title}」を完了にしました。残り ${left} 件。\n\n${renderPlan(next, today)}`, planChips(next, today, id), related);
  const head = `☑ #${id} 「${node.title}」を完了にしました。残り 0 件。\n\n🎉 `;
  if (next.nodes.some(isHabit)) {
    return turn(next, `${head}習慣のほかのタスクは、すべて完了しました。目標を振り返りましょう。\n\n${renderPlan(next, today)}`, [...planChips(next, today, id), 'やり直し'], related);
  }
  return turn(next, `${head}すべてのタスクが完了しました。目標を振り返り、次の目標を決めましょう。${NEXT_GOAL_HINT}`, [undoChip(id), 'やり直し'], related);
}
/** 割らなくてよいという言い終わり (「割らなくていい」「時間が取れなかったので、分けないで」)。 */
const NO_SPLIT = /(?:割ら|分け)(?:なくて(?:も)?(?:いい|大丈夫|結構)(?:です)?|ないで(?:ください)?)$/u;
/** 進行中の、足す読みより後ろの読み (原因の答え・番号の話・表示)。コーチの言い回しでなければ null。 */
function laterActiveTurn(state: CoachState, t: string, told: readonly Told[], today: string, related: readonly ServiceId[]): CoachTurn | null {
  // 頼みの合図・原因・周期は、名指したタスクの題を除いた発話で見る (番号は元の発話から読む)。
  const said = withoutNamedTitle(state, t);
  // 「できなかった」の原因を聞いている途中: 原因が読めれば割る・「キャンセル」なら保留をやめる。
  // 読めない発話は飲み込まず、ふつうのコーチの言い回しとして続けて読む。
  // ★ 原因として読むのは、**ほかの頼みでない発話だけ** (2026-12-23)。直す前はどの発話も先に原因として読み、
  //   「#7 は時間がかかったけど完了」が #7 を完了にせず、保留中のタスクを割っていた。
  if (state.splitFor !== undefined) {
    // 「大きすぎた。あと #5 は完了」: 前半は原因の答え、後ろは別のタスクの話。
    const h = numbered(t);
    const head = h.slice(0, Math.max(0, h.search(/#\s*[0-9]/u)));
    const first = told.some((v) => v.id === state.splitFor) || !/(?:た|ので|から|[1-3]番?)\s*(?:あと|と)?[、,。\s]*(?:あと)?\s*$/u.test(head) ? null : parseSplitCause(head.replace(/(?:[、,。\s]*(?:あと|と))?[、,。\s]*$/u, ''));
    if (first !== null) {
      const cut = splitTurn(state, state.splitFor, first, related);
      const next = cut.state === null ? null : toldTurn(cut.state, told, today, related);
      return next === null ? cut : { ...next, text: `${firstPart(cut.text)}\n\n${next.text}` };
    }
    // 「いいえ」「そのままで」「大丈夫です」だけの返事も、割るのをやめる返事 (2026-12-27。直す前は、コーチが応えなかった)。
    if (containsAny(said, CANCEL_MARKERS) || NO_ONLY.test(plainAsk(t)) || NO_SPLIT.test(plainAsk(t))) return turn(withoutPending(state), '割るのをやめました。タスクはそのままです。', ['今日の予定', '全体を見せて'], related);
    // 「はい」だけでは、どの原因かが決まらない (もう一度、選んでもらう)。
    if (YES_ONLY.test(plainAsk(t))) return turn(state, 'どの原因かが決まらないので、まだ何も変えていません。番号 (1〜3) か言葉で教えてください (やめるときは「キャンセル」)。', CAUSE_CHIPS, related);
    const cause = told.some((v) => v.say !== null && v.say !== 'できなかった') || (told.length === 0 && isSureGuess(guessesIn(state, t))) ? null : parseSplitCause(said);
    // 「2番」「6 完了まで遠い。大きすぎた」の数は、タスクの番号ではない。
    const named = told.filter((v) => v.say !== null || t.includes('#') || (t.includes('番') && !NO_WORDS.test(v.words)));
    if (cause !== null) {
      // 番号の名指しが在れば、保留中のタスクの番号を含むときだけ原因の答え (別のタスクだけを名指しした発話は、下でその頼みとして読む)。
      if (named.some((v) => v.id === state.splitFor)) return splitTurn(state, state.splitFor, cause, related);
      if (named.length === 0) {
        // コーチの使い方を聞く発話 (「コーチの使い方が分からない」) は、「分からない」を原因と読まずに使い方を答える。
        return containsAny(t, HELP_MARKERS) ? helpTurn(state, today, related) : splitTurn(state, state.splitFor, cause, related);
      }
    }
  }
  const own = toldTurn(state, told, today, related);
  if (own !== null) return own;
  const guessed = told.length > 0 ? null : guessTurn(state, t, today, related);
  if (guessed !== null) return guessed;
  // 「終わった」「今日の分終わった」だけなら、どのタスクかを聞く。「洗濯完了」「12時に終わった」「終了して」「コーチ終わりました」は、タスクの報告とは決まらない。
  const plain = told.length > 0 ? null : clearCommand(said);
  const say = plain === '完了' && (!/^(?:[ぁ-んー\s]*|.*(?:今日|本日|昨日|全[部て]|タスク)(?:の分)?)[はがも]?$/u.test(doneThing(said) ?? '') || /[0-9]|コーチ|#\s*番号|終了(?!し(?:まし)?た)|終わらせ(?!た|まし)|終わりに/u.test(t)) ? null : plain;
  // 番号の無い「完了を取り消して」。ただの「取り消して」は、別の依頼 (「予約を取り消して」の続き) かもしれないので読まない。
  if (say === '取り消し' && /完了|済/u.test(said)) {
    if (!state.nodes.some((n) => n.kind === 'task' && (n.done || n.doneOn !== undefined))) return turn(state, '取り消せる完了はありません (完了にしたタスクがまだありません)。', ['全体を見せて'], related);
    return turn(state, 'どのタスクの完了を取り消すか分かりませんでした。「#番号 取り消し」と教えてください。(番号は「全体を見せて」で分かります)', ['全体を見せて'], related);
  }
  if ((say === 'できなかった' && !/無理|むり|だめ|ダメ|駄目|失敗|断念|挫折|未達|全滅/u.test(said)) || (told.length === 0 && FAIL_THEN_MOVE.test(said))) return failTurn(state, null, said, today, related);
  if (say === '完了') {
    const chips = dailyPlan(state, today).items.slice(0, 3).map((n) => `#${n.id} 完了`);
    return turn(state, chips.length === 0 ? noOpenTask(state) : `どのタスクのことか、番号を付けて話してください。例: 「${String(chips[0])}」(番号は「全体を見せて」で分かります)`, [...chips, '全体を見せて'], related);
  }
  // 優先度で選び出す話 (「優先度を下げたタスクは？」) は、上げ下げの頼みではない (`sortTurn` が答える)。
  if (told.length === 0 && /優先(?:度|順位)/u.test(said) && (say?.startsWith('優先') === true || /[上下]げ|変え/u.test(said)) && !ASKS_HELP.test(said) && !SORT_HIGH.test(plainAsk(said)) && !SORT_LOW.test(plainAsk(said))) return priorityTurn(state, null, say === '優先度を下げて' ? -1 : 1, related);
  // 習慣を尋ねる話 (「習慣を見せて」) は、習慣にする頼みではない (`stageTurn` が答える)。
  if (told.length === 0 && !HABIT_ASK.test(plainAsk(said)) && (/習慣|毎[日週]やる/u.test(say ?? '') || /習慣[にを化]|毎[日週]やる/u.test(said))) {
    // 「読書を習慣にしたい」は、いまのタスクの名前でなければ、新しい習慣。
    const name = habitName(HABIT_TAIL.exec(plainAsk(said)));
    return name === undefined || namedBy(state, name).length > 0 ? habitTurn(state, null, say, related) : newHabitTurn(withoutAsked(state), name, related);
  }
  if (containsAny(t, WEEKLY_MARKERS) || PROGRESS_ASK.test(t)) return weeklyTurn(state, today, related);
  if (containsAny(t, REVIEW_MARKERS)) {
    return turn(state, `--- 自分で疑ってみた点 ---\n${renderCritique(critique(state, today))}`, ['今日の予定', '全体を見せて'], related);
  }
  if (containsAny(t, TREE_MARKERS)) return turn(state, renderTree(state), ['今日の予定', '見直して'], related);
  const day = DAY_PLAN_ASK.exec(t)?.[1];
  if (day !== undefined) return turn(state, dayPlanText(state, today, day), ['今日の予定', '全体を見せて'], related);
  if (asksToday(t)) return easeTurn(state, t, today) ?? turn(state, renderPlan(state, today), [...planChips(state, today), '見直して'], related);
  if (containsAny(t, HELP_MARKERS)) return helpTurn(state, today, related);
  // 案内の「#番号 完了」をそのまま打った発話 (ほかの読みに当たらなかったときだけ)。何に替えるかを答える。
  if (/^「?#\s*番号/u.test(t)) return turn(state, '「#番号」の所は、タスクの番号に替えてください。番号は「全体を見せて」で分かります。', ['全体を見せて'], related);
  const split = splitAskTurn(state, t, today, related);
  if (split !== null) return split;
  const pair = pairTurn(state, t, today, related);
  if (pair !== null) return pair;
  const stuck = stuckTurn(state, t, today, related);
  if (stuck !== null) return stuck;
  const pause = pauseTurn(state, t, today, related);
  if (pause !== null) return pause;
  // コーチの言い回しでなければ**飲み込まない** (呼び出し側が他の依頼として扱う)。
  return null;
}

const SPLIT_VERB = '(?:(?:小分け|分割|こま切れ)(?:に)?|分け|わけ|割|細かく|こまかく)';
const SPLIT_END = `(?:て|って|し|する|して|しで|る|たい|りたい|したい)?\\s*${PLEASE}[\\s。.!！]*$`;
/** 番号を 1 つ言って、割る頼み (「#4 を分けて」「#4 を2つに分けて」「#4 をもっと細かくして」)。組は、いくつに割るか。話のぜんぶがこの頼みのときだけ読む。 */
const SPLIT_ONE = new RegExp(
  `^#\\s*[0-9]+\\s*(?:の\\s*(?:タスク|やつ|件))?\\s*(?:を|は)?\\s*(?:(?:もっと|もう少し|さらに|小さく|細かく)\\s*)*(?:(?:([0-9]{1,2}|[一二三四五六七八九十])\\s*(?:つ|個)?に\\s*)?(?:(?:もっと|小さく|細かく)\\s*)?${SPLIT_VERB}|([0-9]{1,2}|[一二三四五六七八九十])\\s*(?:分割|等分)(?:に)?)${SPLIT_END}`,
  'u',
);
/** 番号を 1 つ言って、小さくする頼み (「#4 を小さくして」)。割るのか、時間を短くするのかが決まらないので、聞き返す。 */
const SPLIT_SMALL = new RegExp(`^#\\s*[0-9]+\\s*(?:の\\s*(?:タスク|やつ|件))?\\s*(?:を|は)?\\s*(?:もっと|もう少し|さらに)?\\s*(?:小さく|ちいさく)${SPLIT_END}`, 'u');
/** 番号を言わずに、割る頼み (「タスクを分けて」「もっと細かくして」「タスクを細かくしたい」)。 */
const SPLIT_ANY = new RegExp(`^(?:タスクを?\\s*(?:(?:もっと|もう少し|さらに|小さく)\\s*)*|もっと|もう少し|さらに|小さく)\\s*${SPLIT_VERB}${SPLIT_END}`, 'u');
/**
 * 割る頼み (「#4 を分けて」「#4 を2つに分けて」「もっと細かくして」) (2026-12-29)。番号を言った物は、その場で割る (「元に戻して」で戻せる)。番号が無ければ、変えずに番号を聞く。
 * 直す前は、「#4 できなかった」から原因を答える道しか無く、頼みにはコーチが応えなかった (計画を知らない係へ回っていた)。
 */
function splitAskTurn(state: CoachState, rawText: string, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const t = numbered(plainAsk(rawText));
  const [one, small] = [SPLIT_ONE.exec(t), SPLIT_SMALL.test(t)];
  if (one === null && !small) {
    if (!SPLIT_ANY.test(t)) return null;
    return splitWhich(state, today, related, 'どのタスクを割りますか？ 番号を付けて話してください。', 'を分けて');
  }
  const id = taskIdsIn(t)[0];
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (id === undefined || node === undefined) return turn(state, `#${String(id)} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  const refused = cannotSplit(state, node, today, related);
  if (refused !== null) return refused;
  if (one === null) {
    const ways = [['割る', `#${id} を分けて`], ...(node.minutes > 15 ? [['時間を短くする', `#${id} を 15分にする`]] : [])] as const;
    return turn(state, `まだ何も変えていません。#${id} 「${node.title}」(${node.minutes}分) を、どう小さくしますか？${ways.map(([name, say]) => `\n・${name}: 「${String(say)}」`).join('')}`, [`#${id} を分けて`, '全体を見せて'], related);
  }
  const most = splitParts(node.minutes) ?? 0;
  const count = one[1] ?? one[2];
  const said = count === undefined ? most : /[0-9]/u.test(count) ? Number(count) : '一二三四五六七八九十'.indexOf(count) + 1;
  if (said < 2 || said > most) return turn(state, `まだ何も変えていません。#${id} 「${node.title}」(${node.minutes}分) は、2 つ${most > 2 ? `から ${most} つまで` : 'だけ'}に割れます (1 つは ${MIN_SPLIT_MINUTES} 分以上・${MAX_SPLIT_PARTS} つまで)。`, [`#${id} を${most}つに分けて`, '全体を見せて'], related);
  return splitTurn(state, id, 'large', related, said);
}
/** 番号を 1 つ言う頭 (「#4 が」「4番のタスクは」)。 */
const ONE_NUMBER = '^#\\s*[0-9]+\\s*(?:の\\s*(?:タスク|やつ|件))?\\s*(?:が|は|を|で|に|も|の)?\\s*';
const STUCK_END = '(?:です|なんです|なんだ|んです|んだ|な|よ|ね|かも|けど|んだけど|んですが)*[\\s。.!！…]*$';
/** 進まないと言う言葉 (番号が無くても、タスクの事と分かる物)。 */
const NOT_GOING = `(?:進(?:まない|みません|められない|められません|んでない|んでいない|ん(?:で|でい)ません)|手[がに](?:付|つ|着)か(?:ない|ず)|手[がに](?:付|つ|着)きません|手を(?:付|つ|着)けられ(?:ない|ません)|手が止まっ(?:た|て(?:い)?(?:る|ます))|(?:行き)?(?:詰ま|づま|つま)(?:った|りました|って(?:い)?(?:る|ます)))`;
const STUCK_VERY = '(?:(?:なかなか|全然|ぜんぜん|まったく|全く|あまり|あんまり|ちっとも|ずっと|まだ|ちょっと|少し|とても|すごく|難しくて|大変で|分からなくて|途中で)\\s*)*';
/** 番号を 1 つ言って、進まない・難しいと言う話 (「#4 が進まない」「#4 で詰まってる」「#4 は難しい」「#4 のやり方が分からない」)。話のぜんぶがこの形のときだけ読む。 */
const STUCK_ONE = new RegExp(
  `${ONE_NUMBER}${STUCK_VERY}(?:${NOT_GOING}|困っ(?:た|て(?:い)?(?:る|ます))|(?:難し|むずかし)(?:い|すぎる|すぎます|そう)|大変(?:そう)?|重(?:い|たい|すぎる)|きつい|しんどい|大き(?:すぎる|すぎます|い)|時間がかか(?:る|ります|りすぎる|りそう)|(?:(?:やり方|進め方|仕方|何を(?:すれば|したら|やれば)(?:いい|よい)か|どう(?:すれば|したら|やれば)(?:いい|よい)か|何から(?:やれば|始めれば|すれば)(?:いい|よい)か)\\s*(?:が|も)?\\s*)?(?:よく)?(?:分か|わか|分)ら(?:ない|ん|なくなった)|(?:やる気|気力)が(?:出|起き)(?:ない|ません)|やりたくない|(?:面倒|めんどう)(?:くさい|臭い)?|めんどくさい)${STUCK_END}`,
  'u',
);
/** 番号を言わずに、進まないと言う話 (「進まない」「タスクが進まない」「何も手が付かない」)。 */
const STUCK_ANY = new RegExp(`^(?:(?:タスク|作業|計画|何)(?:が|も|は|に)?\\s*)?${STUCK_VERY}${NOT_GOING}${STUCK_END}`, 'u');
/** 番号を 1 つ言って、始めた・途中と言う話 (「#4 やってる」「#4 を始めた」「#4 は途中」)。 */
const STARTED_ONE = new RegExp(
  `${ONE_NUMBER}(?:(?:いま|今|もう|ちょうど|さっき|少し|ちょっと|順調に)\\s*)*(?:やって(?:い)?(?:る|ます)(?:ところ|最中)?|やり始め(?:た|ました|てる|ています)|(?:始|はじ)め(?:た|ました|て(?:い)?(?:る|ます))|取り?(?:掛|か)か(?:った|りました|って(?:い)?(?:る|ます))|(?:着手|開始)(?:した|しました|済み?|完了|中|して(?:い)?(?:る|ます))?|(?:これから|いまから|今から)やる|(?:作業|進行)中|途中(?:まで\\s*(?:やった|やりました|進んだ|進みました|進めた))?|進(?:んだ|みました|めた|めました|んで(?:い)?(?:る|ます)|めて(?:い)?(?:る|ます))|あと少し|もう少し|もうすぐ)${STUCK_END}`,
  'u',
);
/**
 * 進まない・途中だという話 (「#4 が進まない」「#4 で詰まってる」「#4 やってる」「進まない」) (2026-12-29)。
 * 進まない物は、「できなかった」と同じ原因を聞く (答えるまで、計画は変えない)。途中の物は、いまの様子と、終わったときの言い方を答える。番号が無ければ、番号を聞く。
 */
function stuckTurn(state: CoachState, rawText: string, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const t = numbered(plainAsk(rawText));
  if (STUCK_ANY.test(t)) return splitWhich(state, today, related, 'どのタスクが進んでいませんか？ 番号を付けて話すと、原因を聞いて、小さく割ります。', 'が進まない');
  const id = taskIdsIn(t)[0];
  if (id === undefined || !(STUCK_ONE.test(t) || STARTED_ONE.test(t))) return null;
  if (STUCK_ONE.test(t)) return failTurn(state, id, '', today, related, true);
  return unclearTurn(state, [{ id, words: '終わった', say: null }], today, related) ?? failTurn(state, id, '', today, related);
}
/** 割れる物を、今日の予定から 3 つまで挙げて、番号を聞く。 */
function splitWhich(state: CoachState, today: string, related: readonly ServiceId[], ask: string, verb: string): CoachTurn {
  const plan = dailyPlan(state, today).items;
  const can = [...plan, ...openTasks(state.nodes).filter((n) => !plan.includes(n))].filter((n) => !isHabit(n) && splitParts(n.minutes) !== null).slice(0, 3);
  if (can.length === 0) return turn(state, `小さく割れる未完了のタスクはありません (割れるのは ${MIN_SPLIT_MINUTES * 2} 分以上の物で、完了した物と習慣は割りません)。`, ['全体を見せて'], related);
  return turn(state, `まだ何も変えていません。${ask}${can.map((n) => `\n・「#${n.id} ${verb}」: ${n.title} (${n.minutes}分)`).join('')}`, [...can.map((n) => `#${n.id} ${verb}`), '全体を見せて'], related);
}
const TALK_END = '(?:です|でした|だ|だった|な[ぁあ]?|よ|ね|かも|かな|けど|んだけど|んですが)*[\\s。.!！…]*$';
/** 今日はここで終えるという話 (「今日はここまで」「今日は終わり」「ちょっと休憩」)。「今日の分は終わった」は、済んだ報告 (先に読まれる)。 */
const DAY_END = new RegExp(`^(?:(?:今日|本日)(?:は|の作業は)?\\s*(?:もう|これで|この辺で|このへんで)?\\s*(?:終わり(?:に(?:する|します|したい))?|おわり|お(?:しまい|終い)|ここまで(?:に(?:する|します|したい))?|休憩(?:する|します|したい)?|休んだ|休みました)|(?:ちょっと|少し)?\\s*休憩(?:する|します|したい|中)?)${TALK_END}`, 'u');
/** 先の日に休む・時間が無いという話 (「明日は休む」「来週は忙しい」「週末は休みたい」)。 */
const REST_LATER = new RegExp(`^(?:明日|あした|あす|明後日|あさって|来週|再来週|来月|今週|週末|今週末|来週末|土日|連休|(?:お盆|年末年始|正月)|(?:毎週\\s*)?[月火水木金土日]曜日?)(?:は|も|、)?\\s*(?:ずっと)?\\s*(?:休み(?:たい|ます|に(?:する|します|したい))?|休む|お休み|忙しい|何も(?:しない|できない|できません)|やらない|できない|無理|時間が(?:ない|取れない|とれない|ありません)|[0-9]+\\s*(?:時間半?|分)しか(?:ない|取れない|とれない))${TALK_END}`, 'u');
/** 1 日の時間が多すぎるという話 (「毎日1時間は無理」「1時間も取れない」)。 */
const HOURS_MUCH = new RegExp(`^(?:毎日|1日(?:に)?)?\\s*[0-9]+\\s*(?:時間半?|分)(?:は|も)?\\s*(?:無理|むり|多い|多すぎる|きつい|厳しい|(?:取れ|とれ|でき)(?:ない|ません))${TALK_END}`, 'u');
/** 目標や計画をやめたいという話 (「目標をやめたい」「もう目標を諦めたい」)。「もうやめたい」だけでは、何の話か (つらいという話か) が決まらないので、読まない。 */
const QUIT_WISH = new RegExp(`^(?:もう)?\\s*(?:目標|計画|ゴール)(?:を|は)?\\s*(?:もう)?\\s*(?:やめたい|止めたい|辞めたい|(?:諦め|あきらめ)(?:たい|る|ます)|投げ出したい)${TALK_END}`, 'u');
/** 間が空いた・また始めるという話 (「3日サボった」「久しぶり」「再開したい」「続きから」)。 */
const COME_BACK = new RegExp(`^(?:(?:昨日|きのう|(?:[0-9]+|数)\\s*(?:日|週)間?|1か月|しばらく|ずっと|最近)(?:は|も|ほど|くらい|ぐらい)?\\s*(?:サボっ(?:た|て(?:い)?た|ちゃった|てしまった)|さぼっ(?:た|て(?:い)?た|ちゃった|てしまった)|休ん(?:だ|で(?:い)?た|でしまった)|(?:空い|あい)(?:た|てしまった|ちゃった)|できて(?:い)?な(?:い|かった))|(?:お)?久しぶり|(?:また)?\\s*再開(?:する|します|したい|して)?|(?:また|もう一度|もう1度)\\s*(?:始め|はじめ|頑張り|がんばり)(?:たい|る|ます)|続き(?:から|を(?:やる|やりたい|する|したい|お願い))?)${TALK_END}`, 'u');
const HABIT_END = '(?:です|よ|ね)*$';
const WISH = '(?:して|する|します|したい|しよう)(?:です|ください|下さい|ほしい|欲しい|と思う|と思っている)?';
/** 「習慣を追加: 毎日10分読書」「新しい習慣: 毎週掃除」。 */
const HABIT_HEAD = /^(?:新しい\s*)?習慣(?:を|に)?\s*(?:追加|登録|作成)?(?:して|する)?\s*[:：]\s*(\S.*)$/u;
/** 「読書を習慣にしたい」「毎日10分の読書を習慣に追加して」「散歩を習慣化したい」。 */
const HABIT_TAIL = new RegExp(`^(\\S.*?)\\s*(?:する(?:こと|の))?[をも]\\s*(?:(?:新しい|毎日の|毎週の)\\s*)?習慣(?:(?:に|へ)\\s*(?:追加|登録)(?:${WISH})?|(?:に|化)\\s*${WISH})${HABIT_END}`, 'u');
/** 「習慣に読書を追加して」。 */
const HABIT_MID = new RegExp(`^習慣(?:に|として)\\s*(?!#)(\\S.*?)\\s*を\\s*(?:追加|登録|加え|入れ|足し)(?:${WISH}|て(?:ください|下さい|ほしい)?|たい)?${HABIT_END}`, 'u');
/** 名前の無い頼み (「習慣を追加したい」「新しい習慣を始めたい」)。 */
const HABIT_BLANK = /^(?:新しい\s*|何か\s*)?習慣を\s*(?:もっと\s*)?(?:追加(?:して|したい|する)?|作(?:って|りたい|る)|増や(?:して|したい|す)|始め(?:たい|る|よう)|(?:身に)?(?:つけ|付け)たい|登録(?:して|したい))(?:です|ください|下さい|には)?[?？]?$/u;
const HABIT_DID = `(?:でき(?:た|ました)|やった|やりました|終わ(?:った|りました|らせた)|完了(?:した|しました)?|済んだ|済ませ(?:た|ました)|こなした|片付いた)${HABIT_END}`;
/** 「習慣できた」「今日の習慣は終わった」。 */
const HABIT_DONE = new RegExp(`^(?:今日の(?:分の)?)?習慣(?:は|が|を|も)?\\s*(?:全部|ぜんぶ)?\\s*${HABIT_DID}`, 'u');
/** 「習慣は何日続いてる？」「習慣の記録を見せて」。 */
const HABIT_RUN = /^(?:今の\s*)?習慣(?:は|が|って|の)?\s*(?:(?:どのくらい|どれくらい|何日(?:間)?|ちゃんと|いつから)?\s*続(?:い|け|けられ)てい?(?:る|ます)|(?:記録|(?:継続|連続|続いた)日数)(?:は|を)?(?:見せて|教えて|見たい)?)か?[\s?？]*$/u;
/** 「今日の分は全部終わった」「今日のタスク完了」。 */
const TODAY_DONE = new RegExp(`^(?:今日|本日)の\\s*(?:分|予定|タスク|やること|やる事|目標)(?:は|を|が)?\\s*(?:全部|ぜんぶ|すべて|全て|もう)?\\s*${HABIT_DID}`, 'u');
const HABIT_SAY = '「習慣を追加: 毎日10分読書」のように話してください';
/** 習慣の名前ではない言葉 (番号・指す言葉・「タスク」)。 */
const NOT_HABIT = /[#?？]|^(?:[0-9]+\s*番?|これ|それ|あれ|この|その|どれ|何か?|全部|ぜんぶ|すべて|残り|タスク|今日の\S*|最初の\S*|次の\S*|最後の\S*|上の\S*)$|[。、]|(?:けど|ので|から|たら)|^\S{1,8}(?:さん|くん|君|ちゃん)[がもは]/u;

/** 頼みの中の、習慣の名前。名前でなければ undefined。 */
const habitName = (m: RegExpExecArray | null): string | undefined => (m === null || NOT_HABIT.test(String(m[1])) ? undefined : String(m[1]));
/**
 * 習慣の話 (「習慣を追加: 毎日10分読書」「読書を習慣にしたい」「習慣できた」「習慣は何日続いてる？」) と「今日の分は全部終わった」(2026-12-29)。
 * 足すのは、習慣だと言って名前も言った頼みだけ。済ませた話は、どれのことかを決めずに、番号の付いた言い方を返す。
 */
function habitTalkTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  if (state.phase !== 'active') return null;
  const t = plainAsk(rawText);
  const [related, from] = [servicesOf(state), withoutAsked(state)];
  const said = HABIT_HEAD.exec(t)?.[1] ?? HABIT_MID.exec(t)?.[1];
  if (said !== undefined) return newHabitTurn(from, said, related);
  if (HABIT_BLANK.test(t)) {
    const own = openTasks(state.nodes)[0];
    return turn(from, habitsFull(state) ? HABIT_LIMIT : `どんな習慣ですか？ ${HABIT_SAY} (「毎週」も選べます)。${own === undefined ? '' : `いまのタスクを習慣にするなら「#${own.id} 毎日やる」です (番号は例です)。`}`, ['全体を見せて'], related);
  }
  const all = state.nodes.filter((n) => n.kind === 'task' && isHabit(n));
  if (HABIT_RUN.test(t)) {
    if (all.length === 0) return turn(from, `${NO_HABIT}足すときは、${HABIT_SAY}。`, ['全体を見せて'], related);
    return turn(from, `続いた日数は、記録していません。分かるのは、最後に済ませた日です (今日は ${today})。${all.map((n) => `\n・#${n.id} ${n.title} (${cycleLabel(n.repeat as HabitCycle)}): ${n.doneOn ?? 'まだ済ませていません'}`).join('')}`, ['今日の予定'], related);
  }
  const habit = HABIT_DONE.test(t);
  if (!habit && !TODAY_DONE.test(t)) return null;
  if (habit && all.length === 0) return turn(from, `${NO_HABIT}足すときは、${HABIT_SAY}。`, ['全体を見せて'], related);
  const left = habit ? all.filter((n) => habitDue(n, today)) : dailyPlan(state, today).items;
  if (left.length === 0) return turn(from, habit ? '今回の分は、どの習慣ももう済んでいます。' : '今日の予定に、残っているタスクはありません。', ['全体を見せて'], related);
  const ways = [...(left.length > 1 && left.length <= MAX_SAID ? [`${numbers(left.map((n) => n.id))} できた`] : []), ...left.slice(0, 3).map((n) => `#${n.id} 完了`)].filter((say) => takes(from, say, today));
  return turn(from, `まだ何も変えていません。${habit ? '習慣の、今回の分' : '今日の予定の残り'}は ${left.length} 件です。済んだ物を、番号で話してください。${left.slice(0, LIST_MAX).map((n) => `\n${planLine(n)}`).join('')}`, [...ways, '今日の予定'], related);
}

/** 習慣を 1 つ足す。いまのタスクの名前と重なるなら、足さずに、どちらかを聞く。 */
function newHabitTurn(state: CoachState, said: string, related: readonly ServiceId[]): CoachTurn {
  const cycle: HabitCycle = /^(?:毎週|週(?:に)?\s*1\s*回)/u.test(said) ? 'weekly' : 'daily';
  const named = unquoted(said.replace(/^(?:毎日|毎週|週(?:に)?\s*1\s*回|1\s*日\s*1\s*回)(?:の|、|に)?\s*/u, '')).replace(/^[「『](?=[^」』]+$)/u, '');
  const [head, tail] = [/^([0-9]{1,3})\s*分(?:間)?(?:だけ)?(?:の|で|、)?\s*(\S.*)$/u.exec(named), ADD_TIME_TAIL.exec(named)];
  const [time, rest] = head !== null ? [Number(head[1]), head[2]] : tail?.[3] === '分' ? [Number(tail[2]), tail[1]] : [null, undefined];
  const fits = time !== null && time >= MIN_SPLIT_MINUTES && time <= MAX_TASK_MINUTES;
  const [title, minutes] = [clampText(fits ? String(rest) : named, MAX_TITLE_CHARS), fits ? time : 30];
  if (/^[0-9\s分]*$|[#。]|^[0-9]+\s*番$|^[こそあ]れ$/u.test(title)) return turn(state, `習慣の名前が読めませんでした。${HABIT_SAY}。`, ['全体を見せて'], related);
  const same = state.nodes.find((n) => n.kind === 'task' && !n.done && n.title === title);
  if (same !== undefined) {
    const way = `#${same.id} ${cycle === 'weekly' ? '毎週' : '毎日'}やる`;
    return turn(state, isHabit(same) ? `#${same.id} 「${title}」は、もう${cycleLabel(same.repeat as HabitCycle)}の習慣です。` : `同じ名前のタスク #${same.id} が在ります。それを習慣にするなら「${way}」と話してください。足していません。`, isHabit(same) ? ['今日の予定'] : [way], related);
  }
  if (habitsFull(state)) return turn(state, HABIT_LIMIT, ['全体を見せて'], related);
  if (state.nodes.length >= MAX_NODES) return turn(state, `計画が大きくなりすぎているので、足していません (上限 ${MAX_NODES})。${RESTART_HINT}`, ['全体を見せて'], related);
  const parent = addParent(state);
  if (parent === undefined) return turn(state, '計画が空です。「やり直し」で作り直してください。', ['やり直し'], related);
  const id = state.nextId;
  const node: GoalNode = { id, parent: parent.id, kind: 'task', title, due: parent.due, minutes, done: false, repeat: cycle };
  return turn(
    { ...state, nodes: [...state.nodes, node], nextId: id + 1 },
    `🔁 #${id} 「${title}」を${cycleLabel(cycle)}の習慣として追加しました (${minutes}分)。完了にしても、${cycle === 'weekly' ? '7 日後' : '翌日'}にまた今日の予定へ戻ります。外すときは「#${id} 習慣をやめる」。${time === null || fits ? '' : `\n時間は 1 回 ${MIN_SPLIT_MINUTES}〜${MAX_TASK_MINUTES}分なので、${time}分は名前に残しました。`}`,
    ['今日の予定', '全体を見せて'],
    related,
  );
}

/**
 * 今日を終える・先の日に休む・時間が多すぎる・やめたい・戻ってきたという話 (2026-12-29)。どれも、計画を変えずに答える。
 * やめたいという話でも、消さない (終了は「コーチを終了」とだけ話したとき。文で言うだけで、ボタンにしない)。
 */
function pauseTurn(state: CoachState, rawText: string, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const t = plainAsk(rawText);
  if (HOURS_MUCH.test(t)) return stepTurn(state, '使える時間を減らしたい', today);
  const { items } = dailyPlan(state, today);
  const rest = items.length === 0 ? [] : ['今日は何もしない'];
  if (DAY_END.test(t)) {
    if (items.length === 0) return turn(state, '今日の予定に、残っているタスクはありません。', ['明日の予定', '全体を見せて'], related);
    return turn(state, `まだ何も変えていません。今日の予定には、${items.map((n) => `#${n.id}`).join('・')} が残っています。\n済んだ物が在れば、「#${String(items[0]?.id)} 完了」のように話してください。残した物は、そのまま計画に残ります (期日も変わりません)。\n今日の予定を空にするなら「今日は何もしない」と話してください。`, [...rest, '明日の予定', '今日の予定'], related);
  }
  if (REST_LATER.test(t)) {
    const due = taskDueSample(state, today);
    return turn(state, `先の日の休みは、覚えておけません (何も変えていません)。その日になったら「今日は何もしない」「今日は30分だけ」と話すと、その日の予定だけを軽くできます。${due === null ? '' : `\nいまのうちに期日を延ばすなら「${due}」と話してください。`}`, ['明日の予定', '全体を見せて'], related);
  }
  if (QUIT_WISH.test(t)) {
    const due = taskDueSample(state, today);
    const ways = [...(rest.length === 0 ? [] : [['今日だけ休む', '今日は何もしない']]), ...(due === null ? [] : [['期日を延ばす', due]]), ['目標・理由・期限を変える (続けて、変える物を聞きます)', '目標を変えたい'], ['コーチを終える (いままでの答えと計画を消します)', 'コーチを終了']];
    return turn(state, `まだ何も変えていません。計画は、そのまま残っています。\n${ways.map(([name, say]) => `・${String(name)}: 「${String(say)}」`).join('\n')}`, [...rest, '目標を変えたい', '全体を見せて'], related);
  }
  if (!COME_BACK.test(t)) return null;
  return turn(state, `計画は、そのまま残っています。今日は、ここから始められます。\n\n${renderPlan(state, today)}`, planChips(state, today), related);
}
const SOFT_END = `(?:です|か|の|よ|ね|かな|かも|けど|んだけど)*[\\s。.!！…?？]*$`;
/** 番号を 1 つ言って、週や月へ回す話 (「#4 来週でいい」「#4 は来月やる」「#4 は明日でもいい？」)。組は、番号・時期。 */
const TO_SPAN = new RegExp(`^#([0-9]+)\\s*(?:は|を)?\\s*(明日|来週|再来週|来月)\\s*(?:(?:に|へ)?\\s*(?:やる|やります|やりたい|する|します|したい|回す|回したい|まわす|延ばす|しよう(?:かな)?)|(?:で|に(?:して)?)(?:も)?\\s*(?:いい|よい|良い|大丈夫|ok))${SOFT_END}`, 'iu');
/** 番号を 1 つ言って、急がない・後でと言う話 (「#4 は後で」「#4 はまた今度」「#4 は急がない」)。 */
const NOT_NOW = new RegExp(`${ONE_NUMBER}(?:(?:後|あと|今度|こんど|またの機会)(?:で|に)?\\s*(?:やる|やります|やりたい|する|します)?|また今度|今度でいい|そのうち(?:やる)?|いつでもいい|急(?:が|ぎでは|ぎじゃ)ない|急ぎません|(?:大事|重要)(?:じゃ|では)ない)${SOFT_END}`, 'u');
/** 番号を 1 つ言って、急ぐ・大事と言う話 (「#4 は急ぎ」「#4 が一番大事」)。 */
const FIRST_OF = new RegExp(`${ONE_NUMBER}(?:一番|いちばん|とても|すごく|かなり)?\\s*(?:急ぎ(?:たい|ます)?|急いで(?:い)?(?:る|ます)|急ぐ|大事|重要|大切)(?:なタスク|なの)?${SOFT_END}`, 'u');
/** 番号を 1 つ言って、要るかを尋ねる・もういいと言う話 (「#4 って必要？」「#4 はもういい」)。 */
const NEEDED = new RegExp(`${ONE_NUMBER}(?:って\\s*)?(?:(?:本当に|ほんとに)?\\s*(?:必要|要る|いる)(?:ある|なの)?(?:です)?か?\\s*[?？]+|もう(?:いい|よい|良い|十分|結構))${SOFT_END}`, 'u');
/** 2 つの番号のどちらが先かを尋ねる話 (「#4 と #5 はどっちが先？」)。 */
const WHICH_FIRST = new RegExp(`^#([0-9]+)\\s*(?:と|、|,)\\s*#([0-9]+)\\s*(?:は|の|なら|だと|では)?\\s*(?:どっち|どちら)(?:が|を|から)?\\s*(?:先|優先|大事)?(?:に)?\\s*(?:やる|やれば|やった(?:ほう|方)が|する|すれば|すべき|やるべき)?\\s*(?:いい|べき)?${SOFT_END}`, 'u');
/** 「#5 の後に #4」「#5 が終わったら #4 をやる」。組は、先の番号・後の番号。 */
const AFTER_ONE = new RegExp(`^#([0-9]+)\\s*(?:の(?:後|あと|次)(?:に|で)?|が?(?:終わっ|済ん)[ただ]ら)\\s*[、,]?\\s*#([0-9]+)\\s*(?:を)?\\s*(?:やる|やります|やりたい|する|します|したい|して)?${SOFT_END}`, 'u');
/** 「#4 は半分できた」「#4 は50%」。 */
const HALF_DONE = new RegExp(`^#\\s*([0-9]+)\\s*(?:は|が|を|も)?\\s*(?:(?:だいたい|大体|約)?\\s*(?:半分|([0-9]{1,2}\\s*(?:%|パーセント|割)))\\s*(?:くらい|ぐらい|ほど)?(?:まで)?)\\s*(?:でき(?:た|ました)|終わ(?:った|りました|らせた)|進(?:んだ|みました|めた)|や(?:った|りました))?${SOFT_END}`, 'u');
/** 「#4 は田中さんに頼む」「#4 を外注に任せた」。 */
const HANDED = new RegExp(`^#\\s*[0-9]+\\s*(?!\\S*(?:ので|から|けど))[^\\s#。、]{1,20}(?<!まで|次|先|後|日|時|月|週)に\\s*(?:頼(?:む|みたい|んだ|みました)|お願い(?:する|したい|した|しました)|任せ(?:る|たい|た|ました)|依頼(?:する|したい|した|しました|済み)|振(?:る|りたい|った))${SOFT_END}`, 'u');
/** 「目標を達成した」「目標達成！」。 */
const GOAL_DONE = /^(?:目標|ゴール)(?:を|は|が)?\s*(?:ついに|無事に?|やっと)?\s*(?:達成|クリア)(?:した|しました|でき(?:た|ました))?(?:よ|ぞ|です)*$/u;
/** 同じ答えになる、別の言い方。 */
const SAME_AS: readonly (readonly [RegExp, string])[] = [
  [/^(?:目標|ゴール)(?:を|は|が)?\s*(?:達成|クリア)(?:でき(?:そう|る|ます)|しそう)(?:です)?か?[?？]?$/u, '間に合う？'],
  [/^次の\s*(?:おすすめ|オススメ|お勧め)(?:の\s*タスク)?(?:は|を教えて)?[?？]?$/u, '次は何をやる？'],
];
/** 済んだ割合から、残りの時間 (5 分刻み)。割合の数を言わない「半分」は 50%。 */
function restMinutes(minutes: number, said: string | undefined): number {
  const n = said === undefined ? 50 : Number(/^[0-9]+/u.exec(said)?.[0]) * (said.endsWith('割') ? 10 : 1);
  return Math.max(MIN_SPLIT_MINUTES, Math.round((minutes * Math.max(0, 100 - n)) / 500) * 5);
}
/** 「目標を達成した」には、何も変えずに、残りのタスクの数と、次の言い方を返す (計画を消す言い方は、文だけで出す)。 */
function goalDoneTurn(state: CoachState): CoachTurn {
  const open = openTasks(state.nodes).length;
  const left = open === 0 ? '計画のタスクは、ぜんぶ済んでいます。' : `計画には、未完了のタスクが ${open} 件残っています。\n・それも済んだなら: 「残りを全部完了にして」`;
  return turn(state, `目標の達成、おめでとうございます。まだ何も変えていません。${left}\n・済んだ物を見る: 「終わったタスクは？」\n・次の目標を作る: 「やり直し」 (いまの計画は消えます)`, open === 0 ? ['終わったタスクは？'] : ['残りを全部完了にして', '終わったタスクは？'], servicesOf(state));
}

/**
 * 急がない・急ぐ・要るか・どちらが先かという話 (「#4 は後で」「#4 来週でいい」「#4 って必要？」「#4 と #5 どっちが先？」) (2026-12-29)。何も変えずに、言い方を答える。
 * 直す前は、コーチが応えないか、「新しい期日を日付として読めませんでした」と、日の話として断っていた。大事かどうか・要るかどうかは、コーチは決めない。
 */
function softTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  if (state.phase !== 'active') return null;
  const t = numbered(plainAsk(rawText)).replace(/あした|あす/gu, '明日');
  const alias = SAME_AS.find(([re]) => re.test(t))?.[1];
  if (alias !== undefined) return stepTurn(state, alias, today);
  if (GOAL_DONE.test(t)) return goalDoneTurn(withoutAsked(state));
  const [span, after, which] = [TO_SPAN.exec(t), AFTER_ONE.exec(t), WHICH_FIRST.exec(t)];
  // 「明日やる」は、日の話の読みが答える。「明日でもいい？」だけを、その話に替える。
  if (span !== null && (span[2] !== '明日' || t.includes('でも'))) {
    const said = `#${String(span[1])} は${span[2] === '明日' ? '明日やる' : `${String(span[2])}に`}`;
    const next = stepTurn(state, said, today);
    return next === null ? null : withDays(next, state, said, today);
  }
  const from = withoutAsked(state);
  const related = servicesOf(state);
  if (after !== null) return pairTurn(from, `#${String(after[1])} を #${String(after[2])} の前に`, today, related);
  if (which !== null) return pairTurn(from, rawText, today, related, [String(which[1]), String(which[2])]);
  const half = HALF_DONE.exec(t);
  const asked = half !== null ? 'half' : HANDED.test(t) ? 'hand' : NOT_NOW.test(t) ? 'later' : FIRST_OF.test(t) ? 'first' : NEEDED.test(t) ? 'need' : null;
  if (asked === null) return null;
  const id = taskIdsIn(t)[0];
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return turn(from, `#${String(id)} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  const all: readonly (readonly [string, string])[] =
    asked === 'half'
      ? [['残りの時間だけにする', `#${node.id} を${restMinutes(node.minutes ?? 30, half?.[2])}分にして`], ['小さく割る', `#${node.id} を分けて`], ['終わったなら', `#${node.id} 完了`]]
      : asked === 'hand'
      ? [['返事を待つ名前にする', `#${node.id} の名前を変える: 返事を待つ: ${node.title}`], ['期日を延ばす', `#${node.id} の期日を延ばす: 1週間`], ['自分ではやらないなら', `#${node.id} を計画から外す`]]
      : asked === 'later'
      ? [['後ろに並べる', `#${node.id} 優先度を下げて`], ['今日だけ外す', `今日は #${node.id} をやらない`], ['期日を延ばす', `#${node.id} の期日を延ばす: 1週間`]]
      : asked === 'first'
        ? [['先に並べる', `#${node.id} 優先度を上げて`], ['期日を早める', `#${node.id} を1週間早めて`]]
        : [['終わったなら', `#${node.id} 完了`], ['やらないなら', `#${node.id} を計画から外す`], ['今日だけ外すなら', `今日は #${node.id} をやらない`]];
  const ways = node.done ? [] : all.filter(([, say]) => takes(from, say, today));
  if (ways.length === 0) return turn(from, `まだ何も変えていません。#${node.id} 「${node.title}」は、もう済んでいます。`, ['今日の予定', '全体を見せて'], related);
  const stage = state.nodes.find((n) => n.id === node.parent);
  const head = asked === 'half' ? 'の途中までの進み具合は、記録していません。' : asked === 'hand' ? 'をだれがやるかは、記録していません。' : asked === 'need' ? `が要るかどうかは、コーチは決められません${stage?.kind === 'milestone' ? ` (段階「${stage.title}」のタスクです)` : ''}。` : 'は、こう話すと、できます。';
  return turn(from, `まだ何も変えていません。#${node.id} 「${node.title}」${head}\n${ways.map(([name, say]) => `・${name}: 「${say}」`).join('\n')}`, ['今日の予定', '全体を見せて'], related);
}
/** 使い方を尋ねる形の印 (「…には？」「…する方法を教えて」「どうやって…するの？」「…はどうすればいい？」)。 */
const HOW_MARK = /には[？?。\s]*$|には[、,\s]*(?:どう|何て|なんて)|方法|仕方|(?:やり|言い|変え|消し|戻し|足し|直し|外し|延ばし)方|どうやって|どうやったら|どうすれば|どうしたら|どう(?:する|やる)(?:の|んですか)?[？?。\s]*$/u;
/** したい事だけを言う話 (「計画を変えたい」「タスクを増やしたい」「休みたい」)。話のぜんぶがこの形のときだけ、使い方の問いとして読む (進行中だけ)。 */
const WISH_ASK = new RegExp(`^(?:計画を\\s*(?:変え|変更し|直し|修正し)(?:たい|て)|タスクを?\\s*(?:もっと|もう少し)?\\s*(?:増や|足|減ら)したい|休みたい)(?:な[ぁあ]?|です|の(?:です|だ)が|んですが|んだけど|けど)?\\s*${PLEASE}[\\s。.!！]*$`, 'u');
/** 話のぜんぶが、言い方を尋ねる問い (「何て言えばいい？」「コーチにはどう話せばいいですか」)。 */
const HOW_TO_SAY = /^(?:コーチ(?:に|へ)は?\s*)?(?:何て|なんて|何と|どう)(?:言|話)(?:え|せ)ば(?:いい|よい|良い)(?:の|ですか|でしょうか|んですか)?[？?。.!！\s]*$/u;
/** 使い方の問いに出てよい、コーチの事の言葉。これを除いて漢字・カタカナ・英字が残れば、ほかの物の話 (「Googleカレンダーから予定を消す方法は？」「上司に…」)。 */
const HOW_OWN = /タスク|コーチ|ゴール|タイトル|チェック|[期日限締切納完了終済追加足増作消削除外減時間何分名前題目標的理由変直書換延伸早動決休軽少短長元戻取間違進具合捗残全体見確認知方法仕言話打入力教使番号今部計画予定付一度前後次修正更]/gu;
/** 言い方の例: 呼び名・言い方・`true` なら、いまの計画で試さずに出す (読むだけの言い方・前の変更が要る言い方)。 */
type HowWay = readonly [name: string, say: string, fixed?: true];
/** 使い方の話題。`re` は、行う事の言葉まで言ったときだけ当たる (「目標を達成するには？」「締め切りを守るには？」は、コーチの使い方ではない)。 */
const HOW_TOPICS: readonly { readonly re: RegExp; readonly own?: RegExp; readonly ways: (state: CoachState, n: GoalNode | undefined, today: string, own: boolean) => readonly HowWay[] }[] = [
  { re: /完了(?:に|と|の(?:仕方|方法|やり方|言い方))|(?:終わ|おわ|済|でき)(?:った|んだ|た)(?:こと|の|ら|とき|時)|チェックを?(?:付|つ|入)/u, ways: (_s, n) => (n === undefined ? [] : [['終わったとき', `#${n.id} 完了`], ['進まなかったとき', `#${n.id} できなかった`]]) },
  {
    re: /(?:期日|締め?切り?|〆切り?|納期)[^。]{0,8}(?:変え|延ば|伸ば|のば|ずら|早め|動か|直|決め)/u,
    ways: (s, n, today, own) => [['いまの期日から延ばす', own && n !== undefined ? `#${n.id} を1週間延ばして` : (taskDueSample(s, today) ?? '')], ['日を決める', n === undefined ? '' : `#${n.id} の期日を変える: ${String(addIsoDays(today, 7))}`]],
  },
  {
    re: /計画[^。]{0,4}(?:変え|変更|直|修正|書き換え)/u,
    ways: (s, n, today) => [['タスクを足す', '追加: 見積書を送る'], ['タスクを計画から外す', n === undefined ? '' : `#${n.id} を計画から外す`], ['期日を延ばす', taskDueSample(s, today) ?? ''], ['目標・理由・期限を変える (続けて、変える物を聞きます)', '目標を変えたい', true], ['最初から作り直す (いままでの答えと計画を消します)', 'やり直し', true]],
  },
  { re: /タスク[^。]{0,8}(?:追加|足|増や|作)|^追加/u, ways: () => [['タスクを足す', '追加: 見積書を送る']] },
  { re: /タスク[^。]{0,8}(?:消|削除|外|減ら|なく|やめ)/u, own: /^タスク\s*(?:を|は|って|も)?\s*(?:計画から|今日(?:だけ|の予定から|は)?)?\s*(?:消|削除|外|なく|やめ)/u, ways: (_s, n) => (n === undefined ? [] : [['計画から外す', `#${n.id} を計画から外す`], ['今日だけ外す', `今日は #${n.id} をやらない`]]) },
  {
    re: /時間[^。]{0,6}(?:変え|直|短く|長く|増や|減ら)|何分/u,
    ways: (_s, n) => [['タスクの時間を変える', n === undefined ? '' : `#${n.id} を ${n.minutes === 15 ? 30 : 15}分にする`], ['1 日に使える時間を変える', '使える時間を2時間に変えて'], ['1 日に使える時間を変える', '使える時間を1時間に変えて'], ['今日だけ短くする', '今日は30分だけ']],
  },
  { re: /(?:名前|題名|タイトル)[^。]{0,6}(?:変え|直)/u, ways: (_s, n) => (n === undefined ? [] : [['名前を変える', `#${n.id} の名前を変える: 見積書を送る`]]) },
  { re: /(?:目標|ゴール|目的|理由|期限)[^。]{0,6}(?:変え|直|書き換え)/u, ways: () => [['目標・理由・期限を変える (続けて、変える物を聞きます)', '目標を変えたい', true]] },
  { re: /今日[^。]{0,8}(?:休|外|やらな|減ら|軽く|少なく)|休(?:む|み|める)/u, ways: (_s, n) => [['1 つ外す', n === undefined ? '' : `今日は #${n.id} をやらない`], ['ぜんぶ休む', '今日は何もしない'], ['時間を短くする', '今日は30分だけ']] },
  {
    re: /元に戻|取り消|(?:間違|まちが)(?:え|い)|やり直/u,
    ways: (s) => {
      const done = s.nodes.find((x) => x.kind === 'task' && x.done);
      return [['すぐ前の変更を戻す (変えたすぐ次に話します)', '元に戻して', true], ['完了を取り消す', done === undefined ? '' : `#${done.id} 取り消し`], ['最初から作り直す (いままでの答えと計画を消します)', 'やり直し', true]];
    },
  },
  {
    re: /(?:計画|全体|予定|進み具合|進捗|残り|タスク)[^。]{0,6}(?:見|確か|確認|知)/u,
    ways: (s) => [['計画の全体', '全体を見せて', true], ...(s.phase === 'active' ? ([['今日やること', '今日の予定', true], ['進み具合', '進み具合を教えて', true], ['残りのタスク', '何が残ってる？', true]] as const) : [])],
  },
];
const WISH_END = `(?:な[ぁあ]?|です|の(?:です|だ)が|んですが|んだけど|けど)?\\s*${PLEASE}[\\s。.!！]*$`;
const DO_WISH = '(?:て|たい)';
/** 期日や時間に間に合わないという話 (「間に合わない」「期限に間に合いそうにない」「時間が足りない」「遅れてる」)。間に合うかどうかは、コーチは決めない。 */
const LATE_WISH = /^(?:(?:もう|このまま(?:だと|では|じゃ)|たぶん|多分|全然|どうしても)[、,\s]*)*(?:(?:目標の\s*)?(?:期限|期日|締め?切り?|〆切り?|納期)(?:に|まで(?:に)?)は?\s*)?(?:間に合(?:わない|いません|わなそう|わなさそう|いそうに(?:も)?(?:ない|ありません))|時間が(?:足りない|足りません|足りなさそう|足りなそう|ない|ありません)|遅れて(?:い)?(?:る|ます))(?:です|な[ぁあ]?|よ|ね|かも|んだけど|んですが|けど)*[\s。.!！…]*$/u;
/** 計画や予定を組み直したいという話 (「リスケしたい」「予定を立て直して」「スケジュールを組み直したい」「遅れを取り戻したい」)。 */
const REPLAN_WISH = new RegExp(`^(?:(?:タスク|計画|予定|スケジュール|日程)を?\\s*)?(?:(?:リスケ|リスケジュール)(?:し)?|立て直し|たて直し|組み直し|組み替え|遅れを\\s*(?:取り戻し|とりもどし))${DO_WISH}${WISH_END}`, 'u');
/** 早く終わらせたいという話 (「もっと早く終わらせたい」「予定を前倒ししたい」)。 */
const SOON_WISH = new RegExp(`^(?:(?:タスク|計画|予定|スケジュール|目標)を?\\s*)?(?:もっと|もう少し|少し|なるべく|できるだけ)?\\s*(?:(?:前倒し(?:に)?し|(?:早く|はやく)\\s*(?:終わらせ|終え|達成し))${DO_WISH}|(?:早く|はやく)\\s*進めたい)${WISH_END}`, 'u');
/** 並び順を変えたいという話 (「タスクの順番を変えたい」「順番を入れ替えて」「並び替えたい」)。 */
const ORDER_WISH = new RegExp(`^(?:タスクの?\\s*)?(?:(?:順番|順序|並び(?:順)?)を?\\s*(?:変え|入れ替え|入れかえ|変更し|直し)|並び[替か]え|並べ[替か]え)${DO_WISH}${WISH_END}`, 'u');
/** したい事を言う話の話題 (進行中だけ)。話のぜんぶがその形のときだけ当たる。番号を 1 つ言った話 (「#5 をリスケしたい」「#5 の順番を変えたい」) は、番号を「タスク」に替えて引く。 */
const WISH_TOPICS: readonly { readonly re: RegExp; readonly ways: (state: CoachState, n: GoalNode | undefined, today: string, own: boolean) => readonly HowWay[] }[] = [
  {
    re: LATE_WISH,
    ways: (s, n, today) => [['残りの時間と使える時間を見る', '間に合う？', true], ...replanWays(s, n, today, false), ['今日だけ短くする', '今日は30分だけ']],
  },
  { re: REPLAN_WISH, ways: (s, n, today, own) => replanWays(s, n, today, own) },
  {
    re: SOON_WISH,
    ways: (s, n) => [['タスクの期日を早める', n === undefined ? '' : `#${n.id} を1週間早めて`], ['目標の期限を早めて、計画を作り直す', '期限を1か月早めて'], moreTime(s), ['タスクを計画から外す', n === undefined ? '' : `#${n.id} を計画から外す`]],
  },
  {
    re: ORDER_WISH,
    ways: (s, n, _today, own) => {
      const [up, down] = own ? [n, n] : [movable(s, 1), movable(s, -1)];
      return [['先に並べる', up === undefined ? '' : `#${up.id} 優先度を上げて`], ['後ろに並べる', down === undefined ? '' : `#${down.id} 優先度を下げて`]];
    },
  },
];
/** 1 日に使える時間を 1 時間増やす言い方。 */
const moreTime = (state: CoachState): HowWay => ['1 日に使える時間を増やす', dailySay(dailyMinutesOf(state) + 60)];
/** 組み直すときの言い方。 */
const replanWays = (state: CoachState, n: GoalNode | undefined, today: string, own: boolean): readonly HowWay[] => [
  ['タスクの期日を延ばす', own && n !== undefined ? `#${n.id} の期日を延ばす: 1週間` : (taskDueSample(state, today) ?? '')],
  ['目標の期限を延ばして、計画を作り直す', '期限を1か月延ばして'],
  moreTime(state),
  ['タスクを計画から外す', n === undefined ? '' : `#${n.id} を計画から外す`],
];
const PAIR_DO = `(?:に)?\\s*(?:(?:して|したい|やりたい|やる|やって|やらせて|終わらせたい|片付けたい|進めたい|並べて|並べたい)${WISH_END}|${PLEASE}[\\s。.!！]*$)`;
/** 2 つの番号の順の話。組は、後の番号・先の番号 (「#4 より #5 を先に」「#4 の前に #5 をやりたい」)。 */
const PAIR_THAN = new RegExp(`^#([0-9]+)\\s*(?:より(?:も)?|の前に)\\s*(先に|前に)?\\s*[、,]?\\s*#([0-9]+)\\s*(?:を|が)?\\s*(先|前|優先)?${PAIR_DO}`, 'u');
/** 「#5 を #4 の前に」「#5 を #4 より先にやりたい」。組は、先の番号・後の番号。 */
const PAIR_BEFORE = new RegExp(`^#([0-9]+)\\s*を?\\s*#([0-9]+)\\s*(?:の前|より(?:も)?\\s*(?:先|前))${PAIR_DO}`, 'u');
/** 「#4 と #5 を入れ替えて」「#4 と #5 の順番を逆にして」。 */
const PAIR_SWAP = new RegExp(`^#([0-9]+)\\s*(?:と|、|,)\\s*#([0-9]+)\\s*(?:の\\s*(?:順番|順序|並び(?:順)?|順))?\\s*を?\\s*(?:入れ替え|入れかえ|逆にし|交換し)${DO_WISH}${WISH_END}`, 'u');
/** 2 つの番号の順の話に、並べ方を答える (`which` は、どちらが先かだけを尋ねた 2 つの番号。並べ替えない。並び順は優先度・期日で決まるので、優先度の言い方を出す)。 */
function pairTurn(state: CoachState, rawText: string, today: string, related: readonly ServiceId[], which?: readonly [string, string]): CoachTurn | null {
  const t = numbered(plainAsk(rawText));
  const [than, before, swap] = [PAIR_THAN.exec(t), PAIR_BEFORE.exec(t), PAIR_SWAP.exec(t)];
  // 「#4 より #5 を」だけでは、順の話か決まらない。
  if (than !== null && t.includes('より') && than[2] === undefined && than[4] === undefined) return null;
  const [x, y] = which ?? (than !== null ? [than[3], than[1]] : before !== null ? [before[1], before[2]] : swap !== null ? [swap[1], swap[2]] : []);
  if (x === undefined || y === undefined || x === y) return null;
  const nodes = [Number(x), Number(y)].map((id) => state.nodes.find((n) => n.id === id && n.kind === 'task'));
  const [a, b] = nodes;
  if (a === undefined || b === undefined) return turn(state, `#${a === undefined ? x : y} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  const closed = [a, b].find((n) => n.done || (isHabit(n) && !habitDue(n, today)));
  if (closed !== undefined) return turn(state, `まだ何も変えていません。#${closed.id} 「${closed.title}」は、もう済んでいるので、今日の予定には並びません。`, ['今日の予定', '全体を見せて'], related);
  const ahead = planOrder(today)(a, b) < 0;
  if (which !== undefined) {
    const [first, later] = ahead ? [a, b] : [b, a];
    return turn(state, `いまの並びでは、#${first.id} 「${first.title}」が先です (優先度の高い順・同じなら期日の早い順)。何も変えていません。\n#${later.id} 「${later.title}」を先にするなら「#${first.id} より #${later.id} を先に」と話すと、言い方を出します。`, [`#${first.id} より #${later.id} を先に`, '今日の予定', '全体を見せて'], related);
  }
  const [first, later] = swap !== null && ahead ? [b, a] : [a, b];
  if (swap === null && ahead) return turn(state, `#${first.id} 「${first.title}」は、いまも #${later.id} 「${later.title}」より先に並びます (優先度の高い順・同じなら期日の早い順)。何も変えていません。`, ['今日の予定', '全体を見せて'], related);
  const one = (n: GoalNode, by: 1 | -1): boolean => Math.abs(priorityOf(n) + by) <= MAX_PRIORITY && planOrder(today)(by > 0 ? { ...n, priority: priorityOf(n) + 1 } : first, by > 0 ? later : { ...n, priority: priorityOf(n) - 1 }) < 0;
  const says = [...(one(first, 1) ? [`#${first.id} 優先度を上げて`] : []), ...(one(later, -1) ? [`#${later.id} 優先度を下げて`] : [])];
  const how = says.length > 0 ? `${says.map((v) => `「${v}」`).join('か')}と話してください。` : `優先度の差が大きいので、「#${later.id} 優先度を下げて」と何回か話してください。`;
  return turn(state, `まだ何も変えていません。並びは、優先度の高い順・同じなら期日の早い順です。\n#${first.id} 「${first.title}」を #${later.id} 「${later.title}」より先に並べるなら、${how}`, [...(says.length > 0 ? says : [`#${later.id} 優先度を下げて`]), '今日の予定'], related);
}
/** もう 1 つの目標・新しい目標の話 (「目標をもう1つ追加したい」「新しい目標を立てたい」「目標を追加して」「目標は2つ持てる？」)。題を付けた「目標を追加: …」は、読まない。 */
const NEW_GOAL = new RegExp(
  `^(?:(?:目標|ゴール)(?:を|は|も)?\\s*(?:もう\\s*(?:1つ|一つ|ひとつ|1個)|新しく|(?:2つ|二つ|3つ|複数|いくつも?))?\\s*(?:追加(?:し)?|増やし?|足し?|持て|立てられ|作れ|(?:2つ|二つ|3つ|複数)に(?:し)?)|(?:新しい|新たな|次の|別の|べつの|ほかの|他の|もう\\s*(?:1つ|一つ|ひとつ)(?:の)?|(?:2つ|二つ)目の)\\s*(?:目標|ゴール)(?:を|も)?\\s*(?:追加(?:し)?|立て(?:られ)?|作(?:り|れ|っ)?|決め|始め|持(?:ち|て|っ)?|設定し?)?)(?:て(?:も(?:いい|よい|良い))?|たい|る|ます|ない)?(?:の|んですか|ですか|か)?(?:な[ぁあ]?|んだけど|んですが|けど)?\\s*(?:${PLEASE})?[\\s。.!！?？]*$`,
  'u',
);
/** 持てる目標は 1 つだけという答え。直す前は、「目標を追加して」で「目標」という名前のタスクを足していた。 */
function newGoalTurn(state: CoachState, rawText: string): CoachTurn | null {
  if (state.phase !== 'active' || !NEW_GOAL.test(plainAsk(rawText))) return null;
  const goal = state.nodes.find((n) => n.kind === 'goal')?.title ?? '';
  return turn(
    withoutAsked(state),
    `まだ何も変えていません。コーチが持てる目標は、1 つだけです (いまの目標は「${clampText(goal, 40)}」)。\n・いまの目標を書き換える (続けて、変える物を聞きます): 「目標を変えたい」\n・新しい目標で、最初から作る (いままでの答えと計画を消します): 「やり直し」\n・いまの計画に、する事を足す: 「追加: 見積書を送る」`,
    ['目標を変えたい', '全体を見せて'],
    servicesOf(state),
  );
}
/** 「`say`」とだけ話すと、計画・答え・今日の予定・聞いたままの事のどれかが変わるか。 */
function takes(state: CoachState, say: string, today: string): boolean {
  const next = say === '' ? null : (stepTurn(state, say, today)?.state ?? null);
  const kept = (s: CoachState): string => JSON.stringify([s.answers, s.rest ?? null, s.spare ?? null, s.splitFor ?? null]);
  return next !== null && (changesPlan(state, next) || kept(next) !== kept(state));
}
/**
 * 使い方を尋ねる話 (「完了にするには？」「期日を変える方法を教えて」「どうやってタスクを追加するの？」「何て言えばいい？」) (2026-12-28)。
 * 何も変えずに、その事の言い方を答える。言い方は、**いまの計画でそのまま話すと効く物だけ**を出す (読むだけの言い方と「元に戻して」は、そのまま出す)。
 * 行う事の言葉が無い問い (「目標を達成するには？」)・ほかの物の名前が在る話 (「Googleカレンダーから予定を消す方法は？」) は、読まない。ほかの読みがどれも当たらなかったときだけ読む。
 * 直す前は、コーチが応えなかった (計画を知らない係へ回っていた)。
 *
 * 番号を 1 つ言った問い (「#4 の時間を変えるには？」「#4 の期日の変え方を教えて」) には、**その番号の言い方だけ**を答える (2026-12-28。直す前は、コーチが応えなかった)。
 * 番号が 2 つ以上・計画に無い番号・タスクでない番号は、読まない。
 */
function howTurn(state: CoachState, rawText: string, today: string): CoachTurn | null {
  const plain = plainAsk(rawText);
  const h = numbered(plain);
  const ids = [...new Set(taskIdsIn(h))];
  const own = ids.length === 1 ? state.nodes.find((x) => x.id === ids[0] && x.kind === 'task') : undefined;
  if (ids.length > 0 && own === undefined) return null;
  // 番号を言った問いは、番号と題を除いて、「タスクの…」の問いとして話題を引く (「#4 を外すには？」→「タスクを外すには？」)。
  const t = own === undefined ? plain : `タスク${h.replace(/#\s*[0-9]+/u, '').replace(titleOf(state, own.id), '').replace(/^\s*(?:の(?:タスク|件|やつ))?/u, '')}`;
  const from = withoutAsked(state);
  const related = servicesOf(state);
  if (HOW_TO_SAY.test(t)) return helpTurn(from, today, related);
  const wish = state.phase === 'active' ? WISH_TOPICS.filter((x) => x.re.test(t)) : [];
  const topics = wish.length > 0 ? wish : (HOW_MARK.test(t) || (state.phase === 'active' && WISH_ASK.test(t))) && !/[A-Za-z一-龠ァ-ヶ]/u.test(t.replace(HOW_OWN, '')) ? HOW_TOPICS.filter((x) => (own === undefined ? x.re : (x.own ?? x.re)).test(t)) : [];
  if (topics.length === 0) return null;
  const n = own ?? (state.phase === 'active' ? dailyPlan(state, today).items[0] : undefined) ?? openTasks(state.nodes)[0];
  const ways: HowWay[] = [];
  for (const way of topics.flatMap((x) => x.ways(state, n, today, own !== undefined))) {
    // 番号を言った問いには、その番号を言う言い方だけ (「使える時間を2時間に変えて」「元に戻して」は、その番号の話ではない)。
    if (own !== undefined && !taskIdsIn(way[1]).includes(own.id)) continue;
    // 「今日だけ」と言った問いに、計画から外す言い方を並べない。
    if (own !== undefined && t.includes('今日') && !way[1].includes('今日')) continue;
    if (!ways.some(([name, say]) => name === way[0] || (own !== undefined && say === way[1])) && (way[2] === true || takes(from, way[1], today))) ways.push(way);
  }
  // 計画の確認中は、タスクの完了・追加・時間・今日の予定を、まだ使えない。
  if (ways.length === 0) return state.phase === 'review' ? turn(from, 'その事は、計画を確定した後にできます (「進めて」で確定します)。', REVIEW_CHIPS, related) : null;
  // 例の値 (日付・分・名前) を含む言い方が在れば、例だと断る。
  const sample = ways.some(([, say]) => /: |分に/u.test(say)) ? ' (日付・時間・名前は例です。変えたい値に替えて話してください)' : '';
  const head = own === undefined ? 'こう話すと、できます (例の番号は、いまの計画の物です。番号は「全体を見せて」で分かります)。' : `#${own.id} 「${own.title}」は、こう話すと、できます${sample}。まだ何も変えていません。`;
  return turn(from, `${head}\n${ways.map(([name, say]) => `・${name}: 「${say}」`).join('\n')}`, [...new Set(['全体を見せて', ...afterMove(state)])], related);
}
/** コーチの使い方の返事。種類ごとに 1 行。かぎかっこの中は、いまの計画でそのまま話すとコーチが答える言い方だけ (○○ と #番号 は、置き換える所)。 */
function helpTurn(state: CoachState, today: string, related: readonly ServiceId[]): CoachTurn {
  // タスクの言い方は、そのまま打って通じる物だけを例に挙げる (通じるタスクが無い言い方は挙げない)。
  const open = openTasks(state.nodes);
  const habit = state.nodes.find((n) => n.kind === 'task' && isHabit(n));
  const due = taskDueSample(state, today);
  const example = (n: GoalNode | undefined, how: string): string => (n === undefined ? '' : `「#${n.id} ${how}」`);
  const byNumber = [
    example(open[0] ?? state.nodes.find((n) => n.kind === 'task' && habitDue(n, today)), '完了'),
    example(movable(state, 1), '優先度を上げて'),
    example(habitsFull(state) ? undefined : open[0], '習慣にする'),
    example(habit, '習慣をやめる'),
    example(open.find((n) => splitParts(n.minutes) !== null), 'できなかった'),
    example(open.find((n) => splitParts(n.minutes) !== null), 'を分けて'),
    due === null ? '' : `「${due}」`,
  ].join('');
  return turn(
    state,
    [
      '使える言い方: かぎかっこの中を、そのまま話せます。',
      '📅 見る: 「今日の予定」「明日の予定」「全体を見せて」「今週の振り返り」',
      '❓ 尋ねる: 「何が残ってる？」「今週が期日のタスクは？」「すぐ終わるタスクは？」「期限まであと何日？」「今の段階は？」「習慣は？」',
      `✅ 記録する・変える: ${byNumber}「追加: ○○」`,
      '🎯 目標を直す: 「目標を変える: ○○」「期限を変える: ○○」「見直して」「やり直し」「コーチをやめる」',
      'ほかの変え方は、「期日を変えるには？」のように尋ねてください。完了にした物は、「#番号 取り消し」で元に戻せます (番号は「全体を見せて」で分かります)。',
    ].join('\n'),
    ['今日の予定', '全体を見せて', '見直して'],
    related,
  );
}

// --- 保存値の読み (型が守らない) ------------------------------------------------

const PHASES: readonly CoachPhase[] = ['persona', 'interview', 'review', 'active'];
const KINDS: readonly NodeKind[] = ['purpose', 'goal', 'milestone', 'task'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

function sanitizeNode(raw: unknown): GoalNode | null {
  if (!isObj(raw)) return null;
  const id = own(raw, 'id');
  const parent = own(raw, 'parent');
  const kind = own(raw, 'kind');
  const title = own(raw, 'title');
  const due = own(raw, 'due');
  const minutes = own(raw, 'minutes');
  const done = own(raw, 'done');
  const priority = own(raw, 'priority');
  const repeat = own(raw, 'repeat');
  const doneOn = own(raw, 'doneOn');
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) return null;
  if (parent !== null && (typeof parent !== 'number' || !Number.isInteger(parent))) return null;
  if (typeof kind !== 'string' || !KINDS.includes(kind as NodeKind)) return null;
  if (typeof title !== 'string') return null;
  if (due !== null && !isCalendarDate(due)) return null;
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0 || minutes > MAX_TASK_MINUTES) return null;
  if (typeof done !== 'boolean') return null;
  // 後から足した欄 (無くてよい)。あれば読めること・矛盾しないことを要求する (読めなければ捨てて始めから)。
  if (priority !== undefined && (typeof priority !== 'number' || !Number.isInteger(priority) || Math.abs(priority) > MAX_PRIORITY)) return null;
  if (repeat !== undefined && repeat !== 'daily' && repeat !== 'weekly') return null;
  if (doneOn !== undefined && !isCalendarDate(doneOn)) return null;
  if (repeat !== undefined && (kind !== 'task' || done)) return null;
  if ((priority !== undefined || doneOn !== undefined) && kind !== 'task') return null;
  return {
    id,
    parent: parent as number | null,
    kind: kind as NodeKind,
    title: clampText(title, MAX_TITLE_CHARS),
    due: due as string | null,
    minutes,
    done,
    ...(priority === undefined ? {} : { priority: priority as number }),
    ...(repeat === undefined ? {} : { repeat }),
    ...(doneOn === undefined ? {} : { doneOn: doneOn as string }),
    ...(own(raw, 'ownDue') === true && kind === 'task' && due !== null ? { ownDue: true } : {}),
  };
}

/** ノードが木の集まりになっているか (番号が重ならない・親が実在する・親を辿って自分へ戻らない)。 */
function isForest(nodes: readonly GoalNode[]): boolean {
  const parentOf = new Map<number, number | null>();
  for (const n of nodes) {
    if (parentOf.has(n.id)) return false;
    parentOf.set(n.id, n.parent);
  }
  for (const n of nodes) {
    // 親を辿って、同じノードを 2 度通ったら輪になっている。
    const seen = new Set<number>();
    for (let at = n.parent; at !== null; at = parentOf.get(at) as number | null) {
      if (seen.has(at) || !parentOf.has(at)) return false;
      seen.add(at);
    }
  }
  return true;
}

/**
 * 保存値 → 状態。**読めない欄があれば null** (黙って別の値にしない)。
 * 呼び出し側は null のとき始めからやり直す。ノードは上限で断る (切らない)。
 */
export function sanitizeCoachState(raw: unknown): CoachState | null {
  if (!isObj(raw) || own(raw, 'v') !== 1) return null;
  const phase = own(raw, 'phase');
  const persona = own(raw, 'persona');
  const startedOn = own(raw, 'startedOn');
  const nextId = own(raw, 'nextId');
  const answersRaw = own(raw, 'answers');
  const nodesRaw = own(raw, 'nodes');
  if (typeof phase !== 'string' || !PHASES.includes(phase as CoachPhase)) return null;
  if (persona !== null && (typeof persona !== 'string' || !PERSONA_BY_ID.has(persona as PersonaId))) return null;
  if (!isCalendarDate(startedOn)) return null;
  if (typeof nextId !== 'number' || !Number.isInteger(nextId) || nextId < 1) return null;
  if (!isObj(answersRaw) || !Array.isArray(nodesRaw) || nodesRaw.length > MAX_NODES) return null;
  const answers: Partial<Record<QuestionKey, string>> = {};
  for (const k of QUESTION_KEYS) {
    const v = own(answersRaw, k);
    if (v === undefined) continue;
    if (typeof v !== 'string') return null;
    answers[k] = clampText(v, MAX_ANSWER_CHARS);
  }
  const nodes: GoalNode[] = [];
  for (const n of nodesRaw) {
    const node = sanitizeNode(n);
    if (node === null) return null;
    nodes.push(node);
  }
  if (nodes.some((n) => n.id >= nextId)) return null;
  // 番号は 1 つのノードだけを指し、親は実在して、親を辿れば根に着く (2026-12-23)。直す前は同じ番号が 2 つ在る保存値を
  // 受け取り、木の表示が止まらない再帰で落ちた。親が実在しないタスクは、木に出ないのに今日の予定には出ていた。
  if (!isForest(nodes)) return null;
  if (nodes.filter((n) => n.repeat !== undefined).length > MAX_HABITS) return null;
  const splitFor = own(raw, 'splitFor');
  if (splitFor !== undefined) {
    // 保留は「いま割れる未完了のタスク」を指すときだけ有効 (指す先が無い保留は読めない保存値)。
    const target = isFiniteNumber(splitFor) ? nodes.find((n) => n.id === splitFor) : undefined;
    if (target === undefined || target.kind !== 'task' || target.done || target.repeat !== undefined) return null;
  }
  // 外した題の控えは、読める物だけを残す (読めない控えのために、計画を捨てない)。
  const droppedRaw = own(raw, 'dropped');
  const dropped = Array.isArray(droppedRaw) ? droppedRaw.filter((title): title is string => typeof title === 'string' && title !== '' && !moreThanChars(title, MAX_TITLE_CHARS)).slice(-MAX_NODES) : [];
  // 今日だけ外した印も、読める物だけを残す (日付と、計画に在るタスクの番号)。
  const restRaw = own(raw, 'rest');
  const [restDay, restIdsRaw] = isObj(restRaw) ? [own(restRaw, 'day'), own(restRaw, 'ids')] : [undefined, undefined];
  const restIds = Array.isArray(restIdsRaw) ? [...new Set(restIdsRaw.filter((id): id is number => nodes.some((n) => n.id === id && n.kind === 'task')))] : [];
  // 今日だけの使える時間も、読める物だけを残す (日付と、幅の中の分)。
  const spareRaw = own(raw, 'spare');
  const [spareDay, spareMin] = isObj(spareRaw) ? [own(spareRaw, 'day'), own(spareRaw, 'minutes')] : [undefined, undefined];
  const spareOk = typeof spareDay === 'string' && isCalendarDate(spareDay) && typeof spareMin === 'number' && Number.isInteger(spareMin) && spareMin >= MIN_SPLIT_MINUTES && spareMin <= MAX_DAILY_MINUTES;
  return {
    v: 1,
    phase: phase as CoachPhase,
    persona: persona as PersonaId | null,
    answers,
    startedOn,
    nodes,
    nextId,
    ...(splitFor === undefined ? {} : { splitFor: splitFor as number }),
    ...(dropped.length === 0 ? {} : { dropped }),
    ...(typeof restDay === 'string' && isCalendarDate(restDay) && restIds.length > 0 ? { rest: { day: restDay, ids: restIds } } : {}),
    ...(spareOk ? { spare: { day: spareDay, minutes: spareMin } } : {}),
  };
}
