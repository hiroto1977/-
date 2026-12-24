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
import { isFiniteNumber } from '../../shared/num';
import { DUE_OPTIONS, HOURS_OPTIONS, coachOptions } from './goalCoachOptions';
import { detectCrisis, detectHarmToOthers, detectDestructiveUrge } from './counseling';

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
}

export interface CoachTurn {
  readonly state: CoachState | null;
  readonly text: string;
  readonly suggestions: readonly string[];
  /** 関連する既存の画面 (会話の中で提案する。利用者が自分で探す必要はない)。 */
  readonly relatedServices: readonly ServiceId[];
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
const EXIT_MARKERS: readonly string[] = ['コーチをやめ', 'コーチ終了', 'コーチを終了', 'コーチをリセット'];
// 「目標を消す」は消す言い方を読む。「消化」「消費」「消耗」「消極」は別の語なので読まない (2026-12-23)。
const EXIT_GOAL = /目標を消(?![化費耗極])/u;
// やり直しは**それを頼んだ発話**だけを読む (2026-12-23)。直す前は文のどこかに「やり直し」が在るだけで計画を捨てていた ——
// 「#3 はやり直しになったので できなかった」で計画ごと消え、聞き取りの答え「人生をやり直したい」で聞き取りが最初へ戻った。
// 合図は今までどおり「やり直し」の字 (どちらの形もこの字を要る。「やり直す」「やり直そう」は、直す前も読んでいない —— 新しく読んで計画を消さない)。そのうえで:
// - どの段階でも: 発話の全体が「前置き (重ねてよい) + やり直し + 語尾」の形 (`RESTART_PHRASE`)、またはコーチを名指しした言い方。
// - 計画の確認中だけ: 「やり直し + 語尾」で**言い終わる**発話 (`RESTART_AT_END`)。確認中は「直すなら「やり直し」」と案内した直後で、
//   預かっているのは確定前の計画だけ。
const RESTART_TAIL =
  'やり直し[」』、。,\\s]*(?:で|に|を)?(?:する|します|して|したい|しよう|ます|て|たい|ましょう|といて)?(?:ください|下さい|ほしい|欲しい|お願いします|お願い)?(?:です)?[」』\\s。．.！!]*$';
const RESTART_PHRASE = new RegExp(
  `^[「『\\s]*(?:(?:やっぱり|やはり|ごめん|すみません|違う|いや|はい|うん|ええ|ok|了解|もう一回|もう一度|もう1回|もう1度|コーチを|この計画は|この計画を|この計画|計画を|計画の|目標を|聞き取りを|全体を|全部|ゼロから|一から|1から|最初から|はじめから|初めから)[、,\\s]*)*${RESTART_TAIL}`,
  'u',
);
const RESTART_AT_END = new RegExp(RESTART_TAIL, 'u');
const RESTART_MARKERS: readonly string[] = ['コーチをやり直'];
const TODAY_MARKERS: readonly string[] = ['今日の予定', '今日のタスク', '今日やる', 'きょうの予定', '予定を教え'];
const TREE_MARKERS: readonly string[] = ['全体', 'ツリー', '目標を見', 'ゴールを見', '計画を見', '目標一覧'];
const REVIEW_MARKERS: readonly string[] = ['見直して', '見直し', '計画を疑', 'レビューして'];
const DONE_MARKERS: readonly string[] = ['完了', '済み', '済', 'できた', '終わった', '終わり'];
const OK_MARKERS: readonly string[] = ['ok', 'ｏｋ', 'はい', '進め', '開始', 'いいよ', '了解', 'ええ'];
const HELP_MARKERS: readonly string[] = ['コーチの使い方', 'コーチ 使い方', 'コーチって', 'コーチのヘルプ'];
// 以下の合図もコーチ固有の言い回しに絞る (「振り返り」「習慣」だけの一般語は拾わない)。
const WEEKLY_MARKERS: readonly string[] = ['今週の振り返り', '今週のふりかえり', '週次の振り返り', '週の振り返り', '週次レビュー', '週間レビュー', '1週間の振り返り'];
const FAIL_MARKERS: readonly string[] = ['できなかった', '出来なかった', '終わらなかった', 'やれなかった', '間に合わなかった', '進まなかった'];
const PRIORITY_UP_MARKERS: readonly string[] = ['優先度を上げ', '優先を上げ', '優先度アップ'];
const PRIORITY_DOWN_MARKERS: readonly string[] = ['優先度を下げ', '優先を下げ', '優先度ダウン'];
// 完了の取り消し。番号 (#) が付いた「取り消し」と、完了を戻すとはっきり言う言い回しだけを読む。
const UNDO_MARKERS: readonly string[] = ['取り消', '取消'];
const UNDO_PHRASE = /(?:完了|済み?)(?:を|の|は)?(?:取り?消|戻)|未完了に戻/u;
/** タスクの題と取り消しの言い回しを除いた残り (同じ発話に、別の完了・できなかったの報告が在るかを見るため)。題の中の「取り消し」「済み」は報告ではない。 */
const withoutUndoWords = (t: string, title: string): string => t.replace(fold(title), '').replace(/取り?消\S*/gu, '');
const HABIT_ON_MARKERS: readonly string[] = ['習慣にする', '習慣にして', '習慣化', '毎日やる', '毎週やる'];
const HABIT_OFF_MARKERS: readonly string[] = ['習慣をやめ', '習慣を外', '習慣にしない', '習慣解除'];
// 「毎週やるのをやめる」のように、習慣にする言い方の**すぐ後ろ**に「やめる」の語を言って、そこで**言い終わる**発話は、外す頼み (2026-12-23)。
// 文のほかの場所に在る語 (「先延ばししないよう毎日やる」)・打ち消し (「やめない」「やめたくない」「解除しないで」)・
// 先へ続く文 (「毎日やるのはやめて毎週やる」「習慣にしないと続かない」) は読まない。
const HABIT_STOP_AT_END =
  /(?:習慣にする|習慣にして|習慣化|毎日やる|毎週やる)(?:の|こと)?(?:を|は|も)?\s*(?:(?:やめ|止め|辞め)(?:る|ます|たい|て|よう|とく|ておく)?|やらない|しない|外す|外して|外します|外したい|解除(?:する|して|します|したい)?)(?:です|ください|下さい|ほしい|欲しい|お願いします|お願い)?[\s。．.！!]*$/u;
// 毎週と読む言い方 (今までどおり「毎週」と「週1」)。語の中の「週1」(「来週12日」「週10分」) は読まない。
const WEEKLY_CYCLE = /毎週|(?<![来今先翌])週1(?![0-9])/u;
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
  /(?:期限を(?:変え|かえ|延ば|伸ば|のば|ずら|更新)[^:：\n]{0,6}|^期限を(?:(?:延長|延期)(?:する|して|したい)?|遅らせ(?:る|て|たい))\s*)[:：]\s*(.+)$/;

const containsAny = (haystack: string, needles: readonly string[]): boolean => needles.some((n) => haystack.includes(n));

/** 空白の並びを 1 つにする (長い空白で読み取りの式が遅くならないように)。 */
const oneSpace = (t: string): string => t.replace(/\s+/gu, ' ');
/** 全角英数を半角にし、小文字にする。 */
const fold = (t: string): string => t.normalize('NFKC').toLowerCase();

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
  const t = fold(text).trim();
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
const DUE_WORD = '(?:目標の|計画の)?(?:期限|期日|締め?切り?)\\s*[をの]?\\s*';
const EXTEND_STEM = '(?:(?:延ば|伸ば|のば)(?:す|して|したい|します|そう)|遅らせ(?:る|て|たい|ます|よう)|(?:延長|延期)(?:する|して|したい|します|しよう)?)';
const PLEASE = '(?:です|ね|ください|下さい|ほしい|欲しい|お願いします|お願い|(?:くれる|もらえる|くれます|もらえます|いただけます)か?\\s*[?？]?|(?:くれません|もらえません|いただけません|くださいません)(?:か|\\s*[?？])\\s*[?？]?)?';
/** 延ばす頼みの言い終わり (「延ばして」「延長したいです」「延ばしてもらえますか？」)。打ち消し (「延ばしてくれません」)・「延ばす？」には当たらない。 */
const EXTEND_END = `${EXTEND_STEM}\\s*${PLEASE}[\\s。．.!！]*$`;
const HOW_LONG = `(?:あと|さらに|もう)?\\s*(${ONE_LENGTH})\\s*間?\\s*(?:くらい|ぐらい|ほど|だけ)?\\s*`;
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
const OTHER_OWNER = /(?:#[0-9]+\s*の?|追加.*|(?<!目標|計画|ゴール|全体|達成|最終|コーチ|今|いま|現在|今回|私|自分|こ|そ)の)\s*$/u;
/** 「期限を1か月ずらして」。 */
const SHIFT_BY = new RegExp(`^${DUE_WORD}${HOW_LONG}ずら(?:す|して|したい|します|そう)\\s*${PLEASE}[\\s。．.!！]*$`, 'u');
/** 長さを 1 つに決めずに延ばす頼み (「期限を延ばしたい」「期限をもう少し延ばして」「期限を2〜3か月延ばしてもいい？」)。 */
const EXTEND_ASK = new RegExp(
  `^${DUE_WORD}(?:(?:もう)?(?:少し|ちょっと)|[0-9一二三四五六七八九十〜~、,・かカヵケヶ箇月年週日間半らとあもう\\s-]{1,14})?(?:だけ|ほど|くらい|ぐらい)?\\s*${EXTEND_STEM}\\s*(?:もらいたい|もいい|も大丈夫)?${PLEASE}(?:です|の?ですが|んですが|んです|んだけど|けど|(?<=たい)な|と思う|と思います|かな|か)*[\\s。．.!！?？:：]*$`,
  'u',
);

/** 日付 `from` から、暦どおりに `length` だけ先の日 (6 月 30 日の 3 か月先は 9 月 30 日・1 月 31 日の 1 か月先は 2 月の末日)。読めなければ null。 */
function extendedDay(from: string, length: string): string | null {
  const m = LENGTH_PARTS.exec(length);
  const n = m === null ? null : m[1] === undefined ? numberOf(String(m[2])) : 6;
  if (m === null || n === null || !Number.isInteger(n) || n <= 0) return null;
  if (m[1] === undefined && m[3] === undefined && m[4] === undefined) return addIsoDays(from, m[5] === undefined ? n : n * 7);
  const months = m[3] === undefined ? n : n * 12 + (m[6] === undefined ? 0 : 6);
  const at = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7)) - 1 + months;
  const year = Math.floor(at / 12);
  const month = (at % 12) + 1;
  const day = isoOf(year, String(month), from.slice(8)) ?? monthEnd(year, month);
  return m[4] !== undefined && m[6] !== undefined ? addIsoDays(day, 15) : day;
}

/**
 * 期限を ISO 日付にする。読めるのは日付 (「2028-03-05」「2028/3/5」「2028年3月5日」「令和10年3月5日」「来年3月5日」)・
 * 年を言わない「M月D日」「M/D」(次に来るその日)・「N日後 / N週間後 / Nか月後 / N年後 / 1年半後 / 1年3か月後」・「半年後 / 年末 / 来年末」と、
 * 答え全体がその形の「3月末」「来月末」「3月中」「年内」「3か月以内」「1年」。
 * 読めなければ null (**推測で日付を作らない** —— 違う日を期限にした逆算は、利用者を静かに誤らせる)。
 * 1 つの発話が 2 つの違う日を言っているとき (「2年後の3月5日」)・幅 (「2〜3か月後」)・起点 (「4月1日から1年間」) も null。
 */
export function parseDue(text: string, today: string): string | null {
  const t = oneSpace(fold(text));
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

/** 今日やる分: 期日の早い未完了タスクから、使える時間に収まる範囲 (最低 1 件)。 */
export function dailyPlan(state: CoachState, today: string): DailyPlan {
  const budget = dailyMinutesOf(state);
  // 習慣は「今日が期日」として並べる (遅れた物の後ろ・期日が先の物の前)。優先度が高い物はさらに先頭へ寄る。
  const dueKey = (n: GoalNode): string => (isHabit(n) ? today : (n.due ?? '9999-12-31'));
  const habits = state.nodes.filter((n) => n.kind === 'task' && habitDue(n, today));
  const tasks = [...openTasks(state.nodes), ...habits].sort((a, b) => {
    const pr = priorityOf(b) - priorityOf(a);
    if (pr !== 0) return pr;
    const d = dueKey(a).localeCompare(dueKey(b));
    return d !== 0 ? d : a.id - b.id;
  });
  const items: GoalNode[] = [];
  let used = 0;
  for (const t of tasks) {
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
/** 計画の上限で断るときの、次の手 (タスクを消す言い方はコーチに無い)。 */
const RESTART_HINT = 'いまの計画のまま進めるか、「やり直し」で最初から作り直してください (今の計画は消えます)。';

/** 今日やる物が無いときの文 (タスクが無い・習慣だけが残る・すべて完了を言い分ける)。 */
function nothingToday(state: CoachState): string {
  const tasks = state.nodes.filter((n) => n.kind === 'task');
  if (tasks.length === 0) return '計画にタスクがありません。「追加: ○○」で足してください。';
  if (tasks.some(isHabit)) return `今日やる分は済んでいます。習慣は、次の周期が来ると予定に戻ります。\n${NEXT_GOAL_HINT}`;
  return `未完了のタスクはありません。${NEXT_GOAL_HINT}`;
}

function renderPlan(state: CoachState, today: string): string {
  const plan = dailyPlan(state, today);
  if (plan.items.length === 0) return nothingToday(state);
  const head = `📅 ${today} の予定 (使える時間 ${plan.budget} 分のうち ${plan.minutes} 分)`;
  const body = plan.items
    .map((t) => `☐ #${t.id} ${t.title} (${t.minutes}分・${t.repeat === undefined ? `〜${t.due ?? '期日なし'}` : habitLabel(t.repeat).trim()})${priorityMark(t)}`)
    .join('\n');
  const late = plan.overdue.length > 0 ? `\n\n⚠ 期日を過ぎた未完了が ${plan.overdue.length} 件あります。着手できなかった物は「#${plan.overdue[0]?.id ?? '番号'} できなかった」のように教えてください (割れるときは、原因を聞いて小さく割ります)。期限を延ばすときは「期限を変える: ○○」です。` : '';
  return `${head}\n${body}${late}\n\n終わったら下の「できた」を押してください (見えないときは「今日の予定」と話すと出ます。「#番号 完了」と話しても記録できます)。`;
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


// --- 会話の拡張: 目標・期限の変更 / 優先度 / 習慣 / 振り返り / できなかった --------------------
// どれも状態を純関数で書き換えるだけ (AI・網・保存は使わない)。不変条件 (MAX_NODES・
// MAX_TASK_MINUTES・MAX_ANSWER_CHARS) は呼ぶ側に頼らず、ここで守る。

// 番号は**数の並びを丸ごと**読む (2026-12-23)。直す前は先頭 3 桁で切っていて、「#1234 完了」が #123 を完了にしていた。
// 桁数では切らない —— 長すぎる番号は、どのタスクにも当たらない番号として「見当たりません」と答える
// (読めない番号として捨てると、「#1234567890 できなかった」が今日の予定の先頭のタスクを割る)。
/** # の無い番号 (文の最初の数の並び)。# の付いた番号が無いときだけ使う。 */
const looseTaskId = (t: string): number | null => {
  const m = /[0-9]+/.exec(t);
  return m === null ? null : Number(m[0]);
};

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
});

/** 期限として受けてよいか。断る理由 (利用者へ言う文) を返し、受けてよければ null。 */
function dueRefusal(due: string, today: string): string | null {
  if (due < today) return `${due} はすでに過ぎています。これから先の日付で教えてください。`;
  const span = isoDaysBetween(today, due);
  if (span === null || span > MAX_DUE_DAYS) return `${due} は ${MAX_DUE_DAYS} 日 (約 10 年) より先です。日付の打ち間違いかもしれないので、もう一度教えてください。`;
  return null;
}

/**
 * 答えを変えて木を作り直す。**完了した物・優先度・習慣・自分で足した物は引き継ぐ**
 * (作り直しで進捗を失わせない)。割ったタスクは、部品がすべて完了なら元の 1 件 (完了) へ戻し、途中なら割ったまま引き継ぐ。
 * 引き継ぐタスクの番号は変えない (番号は使い回さない —— 次の番号も作り直す前の続き)。
 * 作り直した木が上限 (`MAX_NODES`) を超えるなら null (切らずに断る)。
 */
function rebuildKeeping(state: CoachState, today: string): { state: CoachState; keptDone: number; keptExtra: number } | null {
  const oldTasks = state.nodes.filter((n) => n.kind === 'task');
  const blockerTitle = blockerTaskTitle(clampText(state.answers.blocker ?? '', MAX_TITLE_CHARS));
  const hadBlocker = oldTasks.some((n) => n.title === blockerTitle || n.title.startsWith(`${blockerTitle}（`));
  const fresh = buildTree({ ...withoutPending(state), nodes: [], nextId: 1 }, today, hadBlocker);
  const used = new Set<number>();
  // 引き継ぐタスクは**元の番号のまま**にする (作り直した木の番号と重なるときだけ新しい番号を取る)。
  // 番号を詰め直すと、自分で足した #19 が別のタスクを指すようになり、続く「#19 完了」が別の物を完了にする。
  let next = Math.max(fresh.nextId, state.nextId);
  const keepId = (old: number): number => (old >= fresh.nextId ? old : next++);
  let keptParts = 0;
  const merged: GoalNode[] = fresh.nodes.flatMap((n): GoalNode[] => {
    if (n.kind !== 'task') return [n];
    const same = oldTasks.find((o) => !used.has(o.id) && o.title === n.title);
    if (same !== undefined) {
      used.add(same.id);
      return [
        {
          ...n,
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
      return [{ ...n, done: true, ...(last === undefined ? {} : { doneOn: last }) }];
    }
    // 途中まで済ませた部品は、**割ったまま**引き継ぐ (2026-12-23)。直す前は元の 1 件 (未完了) へ戻していて、
    // 済ませた部品と、部品に付けた優先度・習慣を黙って失っていた。先頭の部品が元のタスクの番号を継ぎ、残りは自分の番号のまま。
    keptParts += parts.length;
    return parts.map((o, i) => ({ ...o, id: i === 0 ? n.id : keepId(o.id), parent: n.parent, due: n.due }));
  });
  const extras = oldTasks.filter((o) => !used.has(o.id));
  const anchor = merged.find((n) => n.kind === 'milestone');
  if (anchor === undefined || merged.length + extras.length > MAX_NODES) return null;
  for (const o of extras) merged.push({ ...o, id: keepId(o.id), parent: anchor.id, due: anchor.due });
  // 「完了済み」は、引き継いだ後の計画に在る完了を数える (自分で足して済ませた物・済ませた部品も入る)。
  const keptDone = merged.filter((n) => n.done).length;
  return { state: { ...withoutPending(fresh), nodes: merged, nextId: next }, keptDone, keptExtra: extras.length + keptParts };
}

/** 確認中の計画に出すボタン。 */
const REVIEW_CHIPS: readonly string[] = ['進めて', '見直して', 'やり直し'];

function changedPlanTurn(before: CoachState, answers: CoachState['answers'], today: string, head: string, related: readonly ServiceId[]): CoachTurn {
  const state: CoachState = { ...before, answers };
  const r = rebuildKeeping(state, today);
  if (r === null) {
    return turn(before, `計画を作り直すと大きくなりすぎるので、変えていません (上限 ${MAX_NODES})。${RESTART_HINT}`, ['全体を見せて', 'やり直し'], related);
  }
  const carried = `完了済みの ${r.keptDone} 件はそのまま、自分で足した・割ったタスク ${r.keptExtra} 件も引き継ぎました。`;
  const tail = r.state.phase === 'review' ? '\n\nこの計画で進めてよければ「進めて」と答えてください。' : '';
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
  if (!sure) return turn(state, `期限を ${length}延ばすなら、「期限を延ばす: ${spokenLength(length)}」と話してください (${current} から ${due} になります)。期限はまだ変えていません。`, [`期限を延ばす: ${spokenLength(length)}`, '全体を見せて'], related);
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
    return turn(state, `${why.text}\n今日から数えるなら「${chips[1]}」と話してください (${fromToday} になります)。`, [String(chips[1]), '全体を見せて'], related);
  }
  return turn(
    state,
    `「${length}」は、いまの期限から延ばす長さとも、今日からの長さとも読めるので、期限は変えていません。どちらかを選んでください。\n・いまの期限 (${String(current)}) から延ばして ${due} にする: 「${chips[0]}」\n・今日から数える: 「${chips[1]}」`,
    [...chips, '全体を見せて'],
    related,
  );
}

/** 期限を延ばす頼みの文 (コロンの無い言い方) への返事。延ばす頼みでなければ null。 */
function extendSentenceTurn(state: CoachState, t: string, current: string | null, today: string, related: readonly ServiceId[]): CoachTurn | null {
  const by = EXTEND_BY.exec(t);
  if (by !== null && (by[1] !== undefined || state.phase === 'active')) return extendTurn(state, current, String(by[2]), today, related, by[1] !== undefined);
  const shift = SHIFT_BY.exec(t);
  if (shift !== null) return whichStartTurn(state, current, String(shift[1]), today, related);
  if (!EXTEND_ASK.test(t)) return null;
  const asked = EXTEND_BY_ASK.exec(t)?.[1];
  if (asked !== undefined) return extendTurn(state, current, asked, today, related, false);
  const chips = extendChips(state, current, today);
  const later = current === null ? null : extendedDay(current, '3か月');
  const byDay = later === null || dueRefusal(later, today) !== null ? '' : `\n延ばした先の日が決まっていれば、「期限を延ばす: ${later}」のような日付でも読めます。`;
  return turn(state, `どれだけ延ばしますか？ いまの期限は ${current ?? '未定'} です。「${chips[0] ?? '期限を変える: 1年後'}」のように教えてください。${byDay}`, [...chips, '全体を見せて'], related);
}

/** 「目標を変える: ○○」「期限を変える: ○○」「期限を延ばす: ○○」(review / active)。コロンが無ければ使い方を案内する。 */
function changeTurn(state: CoachState, text: string, today: string, related: readonly ServiceId[]): CoachTurn | null {
  // 確認中は「今日の予定」がまだ働かないので、確認のボタンを出す。
  const unchanged = state.phase === 'review' ? REVIEW_CHIPS : ['今日の予定', '全体を見せて'];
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
  const spoken = oneSpace(fold(text)).trim();
  const said = EXTEND_TO.exec(spoken)?.[1];
  const to = said !== undefined && !OTHER_START.test(said) && parseDue(said, today) !== null ? said : undefined;
  const dueV = CHANGE_DUE_VALUE.exec(to === undefined ? text : `期限を延ばす: ${to}`);
  if (dueV !== null && dueV[1] !== undefined) {
    const verb = dueV[0].slice(0, -dueV[1].length);
    const value = oneSpace(fold(dueV[1]));
    const length = LENGTH.exec(value)?.[1];
    const extending = /延|伸|のば|遅ら/u.test(verb);
    if (OTHER_OWNER.test(fold(text.slice(0, dueV.index)))) {
      return turn(state, `変えられるのは目標の期限だけです。期限は変えていません。目標の期限のことなら「${clampText(dueV[0], 60)}」とだけ話してください。`, unchanged, related);
    }
    if (extending && /(?:ない|ないで|ません|な)\s*[:：]\s*$/u.test(verb)) return turn(state, '期限は変えていません。', unchanged, related);
    if (length !== undefined) {
      const fromToday = to !== undefined || /以内|今から|今日から|これから|残り/u.test(value); // 「1年に延ばして」も、今日から 1 年とも読める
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
  if (CHANGE_GOAL_HEAD.test(t) || CHANGE_DUE_HEAD.test(t)) {
    return turn(state, `変える内容をコロンの後ろに書いてください。\n例: 「目標を変える: 月の売上を 120 万円にする」${changeDueExample(state, today)}(「3月31日」のような日付も読めます)`, [changeDueChip(state, today), '全体を見せて'], related);
  }
  return null;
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
function priorityTurn(state: CoachState, t: string, delta: 1 | -1, related: readonly ServiceId[]): CoachTurn {
  const id = taskIdIn(t);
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

/** 習慣を外す頼みか (外す言い方、または習慣にする言い方のすぐ後ろに「やめる」の語を言って言い終わる形)。 */
const isHabitOff = (t: string): boolean => containsAny(t, HABIT_OFF_MARKERS) || HABIT_STOP_AT_END.test(t);

/** 習慣にする / やめる (`#番号` 必須)。習慣は終わらず、周期が来るとまた予定へ戻る。 */
function habitTurn(state: CoachState, t: string, on: boolean, related: readonly ServiceId[]): CoachTurn {
  const id = taskIdIn(t);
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
  const cycle: HabitCycle = WEEKLY_CYCLE.test(t) ? 'weekly' : 'daily';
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
    question = `期日を過ぎた「${clampText(first.title, 40)}」(〜${first.due ?? ''}) は、やらないと決めたのですか、それとも着手できなかったのですか？ 着手できなかったなら「#${first.id} できなかった」と教えてください。割れるときは、原因を 1 つ聞いて小さく割ります。`;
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
  return turn(state, lines.join('\n'), firstLate !== undefined ? [`#${firstLate.id} できなかった`, '今日の予定'] : ['今日の予定', '見直して'], related);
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
const ADD_STARTS_ENDING = /^(?:して|する|します|した|しす|しな)/u;
/** 追加の語の前が、題ではなく足す物の呼び名だけ (「タスクを」「今日のタスクを」「次のタスクを」「今日やることを」。空も含む)。 */
const ADD_NO_NAME_BEFORE = /^\s*(?:\S{0,6}(?:タスク|やること))?\s*(?:を|に|へ|の)?\s*$/u;
/** 後ろに言う形の題にしない物: 前に別の頼みが在りうる (空白・句読点・# の番号)、指示語や数だけ。 */
const ADD_NOT_ONE_PHRASE = /[\s。、,！!？?#]/u;
const ADD_NOT_A_NAME = /^(?:それ|これ|あれ|[0-9.]+)$/u;
/** 題として残らない字 (区切り・空白・見えない字) だけでできている。 */
const BLANK_TITLE = /^[\s:：、。．.\u200b-\u200d\u2060\ufeff]*$/u;

/** 追加の頼みの読み: 題が読めた / 追加の頼みだが題が無い (`'blank'`) / 追加の頼みではない (`null`)。 */
export type AddRequest = { readonly title: string } | 'blank' | null;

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
    const title = clampText(raw, MAX_TITLE_CHARS);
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
    if (ADD_NO_NAME_BEFORE.test(before)) return { request: 'blank', named: true };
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

/** 「できなかった」: 対象を決め、原因を 1 つ聞く (原因が同じ発話にあればすぐ割る)。 */
function failTurn(state: CoachState, text: string, today: string, related: readonly ServiceId[]): CoachTurn {
  const plan = dailyPlan(state, today);
  // 番号は畳んだ文から読む (全角の「＃５」も #5 —— 完了・取り消しと同じ読み方 · 2026-12-23)。
  const id = taskIdIn(fold(text)) ?? plan.overdue[0]?.id ?? plan.items.find((n) => !isHabit(n))?.id ?? null;
  if (id === null) {
    // 割れるのは未完了のふつうのタスクだけ。1 つも無ければ、番号を言わせても行き止まりになる。
    const ask = openTasks(state.nodes).length > 0 ? 'どのタスクか分かりませんでした。「#番号 できなかった」と教えてください。(番号は「全体を見せて」で分かります)' : '小さく割れる未完了のタスクはありません (完了した物と習慣は割りません)。';
    return turn(state, ask, ['全体を見せて'], related);
  }
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  if (node === undefined) return turn(state, `#${id} というタスクは見当たりません。「全体を見せて」で番号を確かめてください。`, ['全体を見せて'], related);
  if (node.done) return turn(withoutPending(state), `#${id} はすでに完了しています。`, ['今日の予定'], related);
  if (isHabit(node)) return turn(withoutPending(state), `#${id} は習慣なので割りません。続かないなら、「#${id} 習慣をやめる」で外してください。`, ['全体を見せて'], related);
  const parts = splitParts(node.minutes);
  if (parts === null) {
    return turn(withoutPending(state), `#${id} 「${node.title}」は ${node.minutes} 分で、これ以上は割れません (最小 ${MIN_SPLIT_MINUTES} 分)。${priorityOf(node) < MAX_PRIORITY ? `「#${id} 優先度を上げて」で予定の前のほうへ動かすか、` : ''}「見直して」で期限と時間に無理が無いかを確かめてください。`, ['今日の予定', '見直して'], related);
  }
  // 割ると上限を超えるなら、原因を聞く前に断る (どの原因を選んでも割れない)。
  if (state.nodes.length + parts - 1 > MAX_NODES) return splitLimitTurn(state, related);
  const cause = parseSplitCause(text);
  if (cause !== null) return splitTurn(state, id, cause, related);
  return turn({ ...withoutPending(state), splitFor: id }, `#${id} 「${node.title}」(${node.minutes}分) がうまく進まなかったのですね。\n${CAUSE_ASK}`, CAUSE_CHIPS, related);
}

function splitTurn(state: CoachState, id: number, cause: SplitCause, related: readonly ServiceId[]): CoachTurn {
  const node = state.nodes.find((n) => n.id === id && n.kind === 'task');
  const parts = node === undefined ? null : splitParts(node.minutes);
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
    const part: GoalNode = { id: i === 0 ? node.id : next++, parent: node.parent, kind: 'task', title: clampText(titles[i] ?? base, MAX_TITLE_CHARS), due: node.due, minutes: m, done: false };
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
    `原因は「${CAUSE_LABEL[cause]}」ですね。#${node.id} 「${node.title}」(${node.minutes}分) を ${parts} つに割りました (合計 ${node.minutes}分は変わりません)。\n${lines}\n\n${advice}`,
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
  if (state.phase === 'review') return ['進めて', '見直して', 'やり直し'];
  return state.splitFor === undefined ? ['今日の予定', '全体を見せて'] : CAUSE_CHIPS;
}

/**
 * 会話の 1 手。
 * - 状態が無く、入口の言葉でもなければ `null` (コーチの出番ではない)。
 * - 状態が有れば、**利用者の言葉をまず終了・やり直しとして読み**、次にいまの段階として読む。
 */
export function coachTurn(state: CoachState | null, rawText: string, today: string): CoachTurn | null {
  const t = stepTurn(state, rawText, today);
  return t === null || t.state === null ? t : { ...t, state: settlePending(t.state) };
}

/**
 * 「できなかった」の保留 (`splitFor`) が、割れなくなったタスク (完了した・習慣にした・消えた) を指していたら外す
 * (2026-12-23)。外さないと、保存した状態を次に読めず (`sanitizeCoachState` が断る)、計画ごと失う ——
 * 原因を聞かれている最中に、同じタスクの「できた」を押すとそうなっていた。
 */
function settlePending(state: CoachState): CoachState {
  if (state.splitFor === undefined) return state;
  const target = state.nodes.find((n) => n.id === state.splitFor);
  return target !== undefined && target.kind === 'task' && !target.done && target.repeat === undefined ? state : withoutPending(state);
}

/** 聞き取りの答えから計画を作り、確認を求める (聞き取りの最後の答えの後・答えが全部済んだ控えの両方が通る)。 */
function builtPlanTurn(answered: CoachState, today: string, related: readonly ServiceId[]): CoachTurn {
  const built = buildTree({ ...answered, phase: 'review' }, today);
  return turn(
    built,
    `聞き取りを元に、期限から逆算して計画を作りました。\n\n${renderTree(built)}\n\n--- 自分で疑ってみた点 ---\n${renderCritique(critique(built, today))}\n\n` +
      `この計画で進めてよければ「進めて」と答えてください。直すなら「やり直し」、疑いを見直すなら「見直して」と答えてください。`,
    ['進めて', '見直して', 'やり直し'],
    related,
  );
}

function stepTurn(state: CoachState | null, rawText: string, today: string): CoachTurn | null {
  const text = rawText.trim();
  if (state === null) {
    if (!isCoachEntry(text)) return null;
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
    const changed = changeTurn(state, text, today, state.persona === null ? [] : personaOf(state.persona).services);
    if (changed !== null) return changed;
  }
  // 足す頼みだと名乗った発話 (「追加: ○○」「追加 ○○」) は**終了・やり直しより先**に読む (2026-12-23)。直す前は
  // 「追加: やり直しの手順を書く」がタスクを足さずに計画ごと捨てていた (題に終了・やり直しの言葉が在るだけで)。
  // 足すのは計画が動いている間だけ。聞き取り中・確認中も、名乗った発話では終了・やり直しをしない (その段階の答えとして読む)。
  // 後ろに言う形 (「○○を追加して」) は名乗った形ではないので、終了・やり直しを先に読む (「目標を消して新しい目標を追加」は終了)。
  const add = readAddRequest(text);
  const adding = add.request;
  if (!add.named && (containsAny(t, EXIT_MARKERS) || EXIT_GOAL.test(t))) {
    return turn(null, 'コーチを終了し、保存していた目標と計画を消しました。また始めるときは「目標を決めたい」と話しかけてください。', ['目標を決めたい', '何ができる？']);
  }
  const asksRestart = RESTART_PHRASE.test(t) || (state.phase === 'review' && RESTART_AT_END.test(t));
  if (!add.named && (asksRestart || containsAny(t, RESTART_MARKERS))) {
    const fresh = newCoachState(today);
    return turn(fresh, `最初からやり直します。\n${personaMenu()}\n\n番号か、あてはまる言葉で答えてください。`, PERSONA_CHIPS);
  }

  const related = state.persona === null ? [] : personaOf(state.persona).services;

  if (state.phase === 'persona') {
    const id = detectPersona(text);
    if (id === null) {
      return turn(state, `読み取れませんでした。番号 (1〜${PERSONAS.length}) か、あてはまる言葉で答えてください。\n${personaMenu()}`, PERSONA_CHIPS);
    }
    const next: CoachState = { ...state, phase: 'interview', persona: id };
    const q = QUESTIONS[0] as (typeof QUESTIONS)[number];
    const options = coachOptions(next, q.key);
    return turn(next, `「${personaOf(id).label}」で進めます。いくつか質問します。(1/${QUESTIONS.length})\n${q.ask}\n${options.note}`, options.chips, personaOf(id).services);
  }

  if (state.phase === 'interview') {
    const q = nextQuestion(state);
    // 聞き取りが全部済んでいる控え (保存値・古い版から来うる) は、ここで計画を作る (2026-12-23)。直す前は
    // 「「進めて」と答えると計画を作ります」と言いながら、何と答えても同じ文を返し続けていた。
    if (q === null) return builtPlanTurn(state, today, related);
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
    // やり直し・終了の言葉を含む発話は、確定の返事として読まない (「はい、やり直しましょう」「追加はいらない。コーチを終了して」の
    // 「はい」で計画を確定しない —— 頼みと逆のことをしない)。やり直し・終了と読めた発話は、上で受けている。
    const mentionsEnding = t.includes('やり直') || containsAny(t, EXIT_MARKERS) || EXIT_GOAL.test(t);
    if (!mentionsEnding && containsAny(t, OK_MARKERS)) {
      const active: CoachState = { ...state, phase: 'active' };
      return turn(active, `計画を確定しました。毎日、「今日の予定」と話しかけてください。\n\n${renderPlan(active, today)}`, planChips(active, today), related);
    }
    if (containsAny(t, REVIEW_MARKERS)) {
      return turn(state, `--- 自分で疑ってみた点 ---\n${renderCritique(critique(state, today))}`, ['進めて', 'やり直し'], related);
    }
    if (containsAny(t, TREE_MARKERS)) return turn(state, renderTree(state), ['進めて', 'やり直し'], related);
    return turn(state, '計画の確認中です。「進めて」で確定、「見直して」で疑う点の再確認、「やり直し」で最初からになります。', ['進めて', '見直して', 'やり直し'], related);
  }

  // active
  if (adding === 'blank') {
    return turn(state, ADD_NAME_ASK, ['今日の予定', '全体を見せて'], related);
  }
  if (adding !== null) {
    if (state.nodes.length >= MAX_NODES) return turn(state, `計画が大きくなりすぎているので、足していません (上限 ${MAX_NODES})。${RESTART_HINT}`, ['全体を見せて'], related);
    const target = state.nodes.find((n) => n.kind === 'milestone' && state.nodes.some((c) => c.parent === n.id && c.kind === 'task' && !c.done));
    const parent = target ?? state.nodes.find((n) => n.kind === 'goal') ?? state.nodes[0];
    if (parent === undefined) return turn(state, '計画が空です。「やり直し」で作り直してください。', ['やり直し'], related);
    const node: GoalNode = { id: state.nextId, parent: parent.id, kind: 'task', title: adding.title, due: parent.due, minutes: 30, done: false };
    const next: CoachState = { ...state, nodes: [...state.nodes, node], nextId: state.nextId + 1 };
    return turn(next, `#${node.id} 「${node.title}」を追加しました (30分・〜${node.due ?? '期日なし'})。`, ['今日の予定'], related);
  }
  // 題は読めなかったが足す頼みの形で言い終わる発話は、後ろの読みへ落とさずに題を聞き返す (言っていないタスクを変えない)。
  if (endsAsAddRequest(text)) return turn(state, ADD_NAME_ASK, ['今日の予定', '全体を見せて'], related);
  const later = laterActiveTurn(state, t, today, related);
  // 足す言葉の後ろに字が続くのに題を読めなかった発話 (「…を追加で」「…を足してください」) は、後ろの読みが計画を書き換えるなら、
  // 書き換えずに題を聞き返す (題の中の数や「済」「できなかった」で、言っていないタスクを変えない)。書き換えない返事はそのまま返す。
  if (later !== null && later.state !== null && hasUnreadAddWord(text) && changesPlan(state, later.state)) {
    return turn(state, ADD_NAME_ASK, ['今日の予定', '全体を見せて'], related);
  }
  return later;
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
  const asks = [UNDO_MARKERS, DONE_MARKERS, FAIL_MARKERS, HABIT_ON_MARKERS, HABIT_OFF_MARKERS, PRIORITY_UP_MARKERS, PRIORITY_DOWN_MARKERS].some((m) => containsAny(rest, m));
  return asks && taskIdIn(rest) === id ? rest : t;
}

/** 進行中の、足す読みより後ろの読み (原因の答え・取り消し・できなかった・習慣・優先度・完了・表示)。コーチの言い回しでなければ null。 */
function laterActiveTurn(state: CoachState, t: string, today: string, related: readonly ServiceId[]): CoachTurn | null {
  // 頼みの合図・原因・周期は、名指したタスクの題を除いた発話で見る (番号は元の発話から読む)。
  const said = withoutNamedTitle(state, t);
  // 「できなかった」の原因を聞いている途中: 原因が読めれば割る・「キャンセル」なら保留をやめる。
  // 読めない発話は飲み込まず、ふつうのコーチの言い回しとして続けて読む。
  // ★ 原因として読むのは、**ほかの頼みでない発話だけ** (2026-12-23)。直す前はどの発話も先に原因として読み、
  //   「#7 は時間がかかったけど完了」が #7 を完了にせず、保留中のタスクを割っていた。
  if (state.splitFor !== undefined) {
    if (containsAny(said, CANCEL_MARKERS)) return turn(withoutPending(state), '割るのをやめました。タスクはそのままです。', ['今日の予定', '全体を見せて'], related);
    const cause = parseSplitCause(said);
    if (cause !== null) {
      // # で名指しが在れば、保留中のタスクの番号を含むときだけ原因の答え (別のタスクだけを名指しした発話は、下でその頼みとして読む)。
      const named = taskIdsIn(t);
      if (named.includes(state.splitFor)) return splitTurn(state, state.splitFor, cause, related);
      if (named.length === 0) {
        // コーチの使い方を聞く発話 (「コーチの使い方が分からない」) は、「分からない」を原因と読まずに使い方を答える。
        return containsAny(t, HELP_MARKERS) ? helpTurn(state, today, related) : splitTurn(state, state.splitFor, cause, related);
      }
    }
  }
  // 完了の取り消し。「完了を取り消して」「未完了に戻して」は番号だけでも読み (完了の報告と読み違えると逆になる)、
  // ただの「取り消し」は # の付いた番号が在るときだけ読む (「予約を取り消して」のような別の依頼を飲み込まない)。
  const undoPhrase = UNDO_PHRASE.test(said);
  const undoId = undoPhrase ? (taskIdIn(t) ?? looseTaskId(t)) : containsAny(said, UNDO_MARKERS) ? taskIdIn(t) : null;
  if (undoPhrase && undoId === null) {
    if (!state.nodes.some((n) => n.kind === 'task' && (n.done || n.doneOn !== undefined))) return turn(state, '取り消せる完了はありません (完了にしたタスクがまだありません)。', ['全体を見せて'], related);
    return turn(state, 'どのタスクの完了を取り消すか分かりませんでした。「#番号 取り消し」と教えてください。(番号は「全体を見せて」で分かります)', ['全体を見せて'], related);
  }
  if (undoId !== null) {
    // 未完了のタスクで、同じ発話に別の報告が在るなら、取り消しではなくその報告として読む
    // (題に「取り消し」を含むタスクの「#7 取り消しの連絡 完了」を、完了として記録する)。
    const target = state.nodes.find((n) => n.id === undoId && n.kind === 'task');
    const completed = target !== undefined && (target.done || target.doneOn !== undefined);
    const rest = withoutUndoWords(said, target?.title ?? '');
    if (undoPhrase || completed || !(containsAny(rest, DONE_MARKERS) || containsAny(rest, FAIL_MARKERS))) return undoTurn(state, undoId, today, related);
  }
  if (containsAny(said, FAIL_MARKERS)) return failTurn(state, said, today, related);
  if (isHabitOff(said)) {
    // 番号を 2 つ以上言って「…のをやめる」で言い終わる発話は、どのタスクの話か形で決まらない (「#5 完了。#6 は毎日やるのをやめる」)。どれも変えずに聞き返す。
    if (!containsAny(said, HABIT_OFF_MARKERS) && new Set(taskIdsIn(t)).size > 1) {
      const h = state.nodes.find((n) => n.kind === 'task' && isHabit(n));
      if (h === undefined) return turn(state, NO_HABIT, ['全体を見せて'], related);
      return turn(state, `習慣をやめるタスクの番号を 1 つだけ言ってください。例: 「#${h.id} 習慣をやめる」`, ['全体を見せて'], related);
    }
    return habitTurn(state, t, false, related);
  }
  if (containsAny(said, HABIT_ON_MARKERS)) return habitTurn(state, said, true, related);
  if (containsAny(said, PRIORITY_UP_MARKERS)) return priorityTurn(state, t, 1, related);
  if (containsAny(said, PRIORITY_DOWN_MARKERS)) return priorityTurn(state, t, -1, related);
  if (containsAny(t, WEEKLY_MARKERS)) return weeklyTurn(state, today, related);
  // 番号は # の付いた物を先に読む (「12/23 の #4 完了」で 12 を掴まない · 2026-12-23)。# が無ければ最初の数。
  const doneId = containsAny(said, DONE_MARKERS) ? (taskIdIn(t) ?? looseTaskId(t)) : null;
  if (doneId !== null) {
    const id = doneId;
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
  if (containsAny(t, REVIEW_MARKERS)) {
    return turn(state, `--- 自分で疑ってみた点 ---\n${renderCritique(critique(state, today))}`, ['今日の予定', '全体を見せて'], related);
  }
  if (containsAny(t, TREE_MARKERS)) return turn(state, renderTree(state), ['今日の予定', '見直して'], related);
  if (containsAny(t, TODAY_MARKERS)) return turn(state, renderPlan(state, today), [...planChips(state, today), '見直して'], related);
  if (containsAny(t, HELP_MARKERS)) return helpTurn(state, today, related);
  // 案内の「#番号 完了」をそのまま打った発話 (ほかの読みに当たらなかったときだけ)。何に替えるかを答える。
  if (/^「?#\s*番号/u.test(t)) return turn(state, '「#番号」の所は、タスクの番号に替えてください。番号は「全体を見せて」で分かります。', ['全体を見せて'], related);
  // コーチの言い回しでなければ**飲み込まない** (呼び出し側が他の依頼として扱う)。
  return null;
}

/** コーチの使い方の返事。 */
function helpTurn(state: CoachState, today: string, related: readonly ServiceId[]): CoachTurn {
  // タスクの言い方は、そのまま打って通じる物だけを例に挙げる (通じるタスクが無い言い方は挙げない)。
  const open = openTasks(state.nodes);
  const habit = state.nodes.find((n) => n.kind === 'task' && isHabit(n));
  const example = (n: GoalNode | undefined, how: string): string => (n === undefined ? '' : `「#${n.id} ${how}」`);
  const byNumber = [
    example(open[0] ?? state.nodes.find((n) => n.kind === 'task' && habitDue(n, today)), '完了'),
    example(movable(state, 1), '優先度を上げて'),
    example(habitsFull(state) ? undefined : open[0], '習慣にする'),
    example(habit, '習慣をやめる'),
    example(open.find((n) => splitParts(n.minutes) !== null), 'できなかった'),
  ].join('');
  return turn(
    state,
    `使える言い方: 「今日の予定」「全体を見せて」「見直して」「今週の振り返り」「追加: ○○」${byNumber}「目標を変える: ○○」「期限を変える: ○○」「やり直し」「コーチをやめる」\n完了にした物は、「#番号 取り消し」で元に戻せます (番号は「全体を見せて」で分かります)。`,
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
  return {
    v: 1,
    phase: phase as CoachPhase,
    persona: persona as PersonaId | null,
    answers,
    startedOn,
    nodes,
    nextId,
    ...(splitFor === undefined ? {} : { splitFor: splitFor as number }),
  };
}
