/**
 * ゴールコーチの問いに出す**答えの候補** (2026-12-22 · 利用者の答え「進めて」——「次は、ゴールコーチに『なぜ』『測り方』『障害』の
 * 候補を出す機能を足しますか？」への。2026-12-23 に「目標」「期限」「使える時間」も足し、最後までボタンだけで答えられる)。
 *
 * ボタンを押すと、その文がそのまま答えになる。**選ばなくてもよい** —— 自分の言葉で答える道は今までどおり。
 *
 * - 候補は立場ごとの決まった文 (期限と使える時間はどの立場も同じ)。AI は使わず、網へも出ない。
 * - 測り方は、目標に数字が書いてあれば**その数字に届いたか**を先頭に出す。書いていない数字は作らない
 *   (数えるものだけを挙げ、数字は利用者が足す —— 足りなければコーチの見直しが指摘する)。
 * - つらい気持ちの言葉は候補に入れない (その言葉はコーチではなく寄り添いが受ける)。
 */
import type { CoachState, PersonaId, QuestionKey } from './goalCoach';

type OptionKey = 'goal' | 'why' | 'measure' | 'blocker';

/** 期限の候補 (`parseDue` が読める形)。 */
export const DUE_OPTIONS: readonly string[] = ['3か月後', '半年後', '1年後', '年末'];
/** 1 日に使える時間の候補 (`parseDailyMinutes` が読める形)。 */
export const HOURS_OPTIONS: readonly string[] = ['30分', '1時間', '2時間'];

/** 候補の出る問いに添える 1 文。 */
export const OPTIONS_NOTE = '下のボタンから選ぶか、自分の言葉で答えてください。';
/** 測り方の問いに添える 1 文 (目標に数字が無いとき)。 */
export const MEASURE_NUMBER_NOTE = '「月に 5 件」のように数字を足して答えると、達成したかどうかがはっきりします。';
/** 障害が無いときの答え (コーチが「障害なし」と読む語)。 */
export const NO_BLOCKER = 'なし';

export const COACH_OPTIONS: Readonly<Record<PersonaId, Readonly<Record<OptionKey, readonly string[]>>>> = {
  owner: {
    goal: ['月の売上を増やす', '毎月の費用を減らす', '新しい人を採用する'],
    why: ['資金繰りに余裕ができ、先の投資を決められる', '従業員の給料や働き方を良くできる', '家族と過ごす時間を増やせる'],
    measure: ['月の売上の額', '月の利益の額', '新しいお客さんの数'],
    blocker: ['日々の仕事に追われて時間が取れない', '数字がまとまっておらず現状が分からない', '任せられる人がいない'],
  },
  freelancer: {
    goal: ['月の収入を増やす', '続けて依頼をくれるお客さんを増やす', '働く時間を減らす'],
    why: ['収入の波が小さくなり、生活の計画が立つ', '受ける仕事を自分で選べるようになる', '休みを取っても収入が続く形にできる'],
    measure: ['月の手取りの額', '1 時間あたりの収入の額', '続けて依頼してくれるお客さんの数'],
    blocker: ['目の前の納品で営業の時間が取れない', '値上げの話を切り出せない', '新しいお客さんの見つけ方が分からない'],
  },
  professional: {
    goal: ['顧問先を増やす', '書類の作業時間を減らす', '期限の遅れをなくす'],
    why: ['期限の心配を減らし、お客さんの信頼を守れる', '書類の作業を減らし、相談に時間を使える', '今の人数のまま受けられる仕事を増やせる'],
    measure: ['期限に遅れた件数', '1 件あたりにかかる時間', '顧問先の数'],
    blocker: ['繁忙期に仕事が集中する', 'お客さんからの資料がそろうのが遅い', 'やり方が人によって違う'],
  },
  employee: {
    goal: ['仕事に使える資格を取る', '評価を上げる', '転職の準備を整える'],
    why: ['任される仕事が広がり、評価や給料につながる', '自信を持って働けるようになる', '将来の働き方を自分で選べるようになる'],
    measure: ['身につけた作業を実務で使った回数', '評価の面談で認められた点の数', '1 週間に学んだ時間'],
    blocker: ['残業が多く学ぶ時間が取れない', '何から始めればよいか分からない', '周りに相談できる人がいない'],
  },
  student: {
    goal: ['志望校に合格する', '資格の試験に合格する', '卒業論文を書き上げる'],
    why: ['行きたい進路を選べるようになる', '取った資格を仕事に生かせる', '最後までやり切った経験が自信になる'],
    measure: ['試験の合格', '過去問の点数', '1 週間に勉強した時間'],
    blocker: ['勉強の時間が決まっていない', '苦手な分野を後回しにしている', 'スマホを見てしまい集中が続かない'],
  },
  investor: {
    goal: ['毎月の積み立てを続ける', '生活費の予備を貯める', '資産の配分を決めて守る'],
    why: ['老後や教育のお金の見通しが立つ', '急な出費があっても生活を守れる', '値動きに振り回されず判断できる'],
    measure: ['毎月積み立てた額', '生活費の何か月分を現金で持っているか', '決めた配分とのずれ'],
    blocker: ['今の資産の全体が分かっていない', '商品が多くて選べない', '値下がりしたときの決まりが無い'],
  },
  household: {
    goal: ['毎月の貯金を増やす', '毎月の固定費を減らす', '引っ越しの準備を整える'],
    why: ['家族が安心して暮らせるお金の余裕ができる', '子どもの学費や住まいの準備ができる', '家族で過ごす時間を増やせる'],
    measure: ['毎月の貯金の額', '毎月の固定費の額', '家族で話し合った回数'],
    blocker: ['何にいくら使っているか分からない', '家族と話す時間が取れない', '急な出費が続いている'],
  },
};

/** 目標に書いてある「数 + 単位」(「100 万円」「5 件」)。 */
const GOAL_NUMBER = /[0-9][0-9,.]*\s*(?:[百千万億]\s*)*(?:円|件|人|社|回|個|点|%|kg|冊|時間|店舗|位|級)/iu;

/** 目標に書いてある数を、測り方の答えにする (無ければ `null`)。 */
function goalNumberMeasure(goal: string | undefined): string | null {
  const m = goal?.normalize('NFKC').match(GOAL_NUMBER) ?? null;
  return m === null ? null : `目標の「${m[0]}」に届いたか`;
}

/** 次の問いに出す候補と、問いの後ろに添える文。立場の欠けた保存値では、立場で変わる候補だけを空にする。 */
export function coachOptions(state: Pick<CoachState, 'persona' | 'answers'>, key: QuestionKey): { readonly note: string; readonly chips: readonly string[] } {
  if (key === 'due') return { note: OPTIONS_NOTE, chips: DUE_OPTIONS };
  if (key === 'hours') return { note: OPTIONS_NOTE, chips: HOURS_OPTIONS };
  if (state.persona === null) return { note: '', chips: [] };
  const base = COACH_OPTIONS[state.persona][key];
  if (key === 'blocker') return { note: OPTIONS_NOTE, chips: [...base, NO_BLOCKER] };
  if (key !== 'measure') return { note: OPTIONS_NOTE, chips: base };
  const number = goalNumberMeasure(state.answers.goal);
  return number === null ? { note: `${OPTIONS_NOTE}\n${MEASURE_NUMBER_NOTE}`, chips: base } : { note: OPTIONS_NOTE, chips: [number, ...base] };
}
