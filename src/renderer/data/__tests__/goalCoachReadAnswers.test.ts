/**
 * ゴールコーチが**答えた内容と違う物を受け取らない**ことの検査 (2026-12-24 · 利用者の答え「進めて」——
 * 「次は、残っている軽い読み違い（日付・時間の読み方など）を直しますか？」)。
 *
 * 決まりは 1 つ: 形で 1 つに決まる物だけを読み、決まらなければ聞き返す (近い値を黙って受け取らない)。
 * どの束にも、直す前と同じに読むべき言い方 (対照) を置く。
 */
import { describe, expect, it } from 'vitest';
import { MAX_DUE_DAYS, coachTurn, detectPersona, parseDailyMinutes, parseDue, type CoachState, type CoachTurn } from '../goalCoach';

const TODAY = '2026-12-23';

function say(state: CoachState | null, line: string): CoachTurn {
  const t = coachTurn(state, line, TODAY);
  if (t === null) throw new Error(`コーチが応えない: ${line}`);
  return t;
}
function through(lines: readonly string[]): CoachState {
  let s: CoachState | null = null;
  for (const l of lines) s = say(s, l).state;
  if (s === null) throw new Error('状態が無い');
  return s;
}
const START = ['目標を決めたい', '1', '売上を月100万円にする', '家族との時間を増やす'];
const askDue = (): CoachState => through(START);
const askHours = (): CoachState => through([...START, '3か月後']);
const askBlocker = (): CoachState => through([...START, '3か月後', '1時間', '月次の売上']);

const due = (rows: readonly (readonly [string, string | null])[]): void => {
  for (const [text, want] of rows) expect(parseDue(text, TODAY), text).toBe(want);
};
const hours = (rows: readonly (readonly [string, number | null])[]): void => {
  for (const [text, want] of rows) expect(parseDailyMinutes(text), text).toBe(want);
};

describe('立場の番号', () => {
  it('★ 数える語が付いた先頭の数は、一覧の番号として読まない (言葉から決める)', () => {
    for (const [text, want] of [
      ['3年目の会社員です', 'employee'],
      ['2.5年目の会社員', 'employee'],
      ['3か月前に就職', 'employee'],
      ['3カ月前に就職', 'employee'],
      ['3ヵ月前に就職', 'employee'],
      ['3ケ月前に就職', 'employee'],
      ['3ヶ月前に就職', 'employee'],
      ['2社で会社員', 'employee'],
      ['1歳の子育て中', 'household'],
      ['1才の子育て中', 'household'],
      ['1児の子育て中', 'household'],
      ['2人の子育て中', 'household'],
      ['3名の家族', 'household'],
      ['3代目の社長', 'owner'],
      ['3店舗を経営', 'owner'],
      ['3つの店', 'owner'],
      ['4校で経営', 'owner'],
      ['3軒の店', 'owner'],
      ['2棟の不動産', 'investor'],
      ['2件の不動産', 'investor'],
      ['1,000万円の投資', 'investor'],
      ['1千万円の投資', 'investor'],
      ['5万円の投資', 'investor'],
      ['1億円の投資', 'investor'],
      ['3個の資格', 'student'],
      ['3個目の資格', 'student'],
      ['2級の資格', 'student'],
      ['3回目の受験', 'student'],
      ['4月から大学生', 'student'],
      ['1日中勉強', 'student'],
      ['3週で試験', 'student'],
      ['5台で個人事業', 'freelancer'],
      ['3期目の社長です', 'owner'],
      ['2度目の転職活動中', 'employee'],
      ['2次試験を控えた受験生', 'student'],
      ['1浪中の受験生', 'student'],
      ['3科目の受験', 'student'],
      ['3教科の試験', 'student'],
      ['3か所の店舗を経営', 'owner'],
      ['3箇所の店舗を経営', 'owner'],
      ['3交代勤務の会社員', 'employee'],
      ['2号店を出したばかりの店長', 'owner'],
      ['2世帯の家族', 'household'],
      ['1部上場の会社員', 'employee'],
    ] as const) {
      expect(detectPersona(text), text).toBe(want);
    }
    // 言葉が無ければ、番号に倒さずに聞き返す
    for (const text of ['3年', '5年生です', '3歳']) expect(detectPersona(text), text).toBeNull();
  });

  it('対照: 番号の答えは今までどおり読む (数える語で始まる別の語が続いても番号)', () => {
    for (const [text, want] of [
      ['1', 'owner'],
      ['1です', 'owner'],
      ['1. 経営者', 'owner'],
      ['1、経営者', 'owner'],
      ['3番', 'professional'],
      ['3 番です', 'professional'],
      ['3つ目', 'professional'],
      ['3つめです', 'professional'],
      ['4部長', 'employee'],
      ['4部下が多い', 'employee'],
      ['5浪人生', 'student'],
      ['7世帯主', 'household'],
      ['2号', 'freelancer'],
      ['4がいい', 'employee'],
      ['3社労士', 'professional'],
      ['4社員', 'employee'],
      ['1社長', 'owner'],
      ['1会社', 'owner'],
      ['1代表', 'owner'],
      ['1店長', 'owner'],
      ['1店主', 'owner'],
      ['4店員です', 'employee'],
      ['1個目', 'owner'],
      ['3個目です', 'professional'],
      ['2個人事業主', 'freelancer'],
      ['4人事の仕事', 'employee'],
      ['4人材の仕事', 'employee'],
      ['2日本で副業', 'freelancer'],
      ['3 年上の税理士', 'professional'],
    ] as const) {
      expect(detectPersona(text), text).toBe(want);
    }
    for (const text of ['3a', '3_', '31']) expect(detectPersona(text), text).toBeNull();
  });
});

describe('期限: 年を言った日付', () => {
  it('★ 言った年の日付として読む (年を捨てて、次に来るその日にしない)', () => {
    due([
      ['2028年3月5日', '2028-03-05'],
      ['2028 年 3 月 5 日', '2028-03-05'],
      ['２０２８年３月５日', '2028-03-05'],
      ['2028年の3月5日まで', '2028-03-05'],
      ['2028年、3月5日', '2028-03-05'],
      ['2028年3/5', '2028-03-05'],
      ['2028/3/5', '2028-03-05'],
      ['2028 / 3 / 5', '2028-03-05'],
      ['2028.3.5', '2028-03-05'],
      ['2028-3-5', '2028-03-05'],
      ['2027-03-31まで', '2027-03-31'],
      ['令和10年3月5日', '2028-03-05'],
      ['令和元年3月5日', '2019-03-05'],
      ['来年12月25日', '2027-12-25'],
      ['明年12月25日', '2027-12-25'],
      ['再来年の3月5日', '2028-03-05'],
      ['さ来年の3月5日', '2028-03-05'],
      ['今年の3月5日', '2026-03-05'],
      ['本年3月5日', '2026-03-05'],
      ['来年末', '2027-12-31'],
      ['来年の年末', '2027-12-31'],
      ['再来年末', '2028-12-31'],
      ['2028年末', '2028-12-31'],
      ['2028年の年末', '2028-12-31'],
      ['令和10年末', '2028-12-31'],
      ['今年の年末', '2026-12-31'],
    ]);
    expect(parseDue('来年3月5日', '2027-01-10')).toBe('2028-03-05'); // 年の初めに言う「来年」は、次に来る 3 月 5 日ではない
  });

  it('★ 年や日付が 1 つに決まらなければ読まない', () => {
    due([
      ['2028年2月30日', null],
      ['2028/13/5', null],
      ['28年3月5日', null],
      ['28年末', null],
      ['平成40年3月5日', null],
      ['昭和99年末', null],
      ['来年度の3月5日', null],
      ['再来年度の3月5日', null],
      ['明年度の3月5日', null],
      ['2027年度の3月5日', null],
      ['12/31/2028', null],
      ['12/3/5', null],
      ['10/123', null],
      ['2027-03-01〜2027-03-31', null],
      ['2028/3-5', null],
      ['2028年に向けて、2月25日', null], // 離れた年と、次に来るその日の年が違う
      ['28年3/5', null],
      ['28年の3月5日', null],
      ['28年の年末', null],
      ['R10年の3月5日', null],
      ['8年3月5日', null],
      ['2028年までに。年末', null],
    ]);
  });

  it('対照: 年を言わない日付・期限の年ではない年は、今までどおり次に来るその日', () => {
    due([
      ['12月25日', '2026-12-25'],
      ['3/1', '2027-03-01'],
      ['年末', '2026-12-31'],
      ['今年度の3月5日', '2027-03-05'],
      ['来年は受験で、2月25日', '2027-02-25'],
      ['2027年に向けて、2月25日', '2027-02-25'],
      ['今年は忙しいので3月5日', '2027-03-05'],
      ['2025年から続けている、3月31日', '2027-03-31'], // 過ぎた年・今の年は経緯
      ['2024年に始めて、年末まで', '2026-12-31'],
      ['2026年は忙しいので3月31日', '2027-03-31'],
      ['本年は忙しいので3月5日', '2027-03-05'],
      ['3年目の12月25日', '2026-12-25'],
      ['高校3年の12月25日', '2026-12-25'],
      ['5年計画で年末', '2026-12-31'],
      ['2月30日', null],
      ['2028年3月', null],
      ['来年', null],
      ['来年3月ごろ', null],
    ]);
  });
});

describe('期限: 1 つの発話に日付が 2 つ', () => {
  it('★ 違う日を 2 つ言っていれば、先に読めた方を受け取らずに聞き返す', () => {
    due([
      ['2026年12月23日から2027年3月31日まで', null],
      ['1月10日〜3月31日', null],
      ['1/10から3/31まで', null],
      ['3/31ではなく6/30', null],
      ['2027/1/10から3/31まで', null],
      ['2027-01-10から3/31まで', null],
      ['2027/1/10〜2027/3/31', null],
      ['今年末は無理なので3月31日まで', null],
      ['半年後、遅くとも1年後', null],
      ['3か月後じゃなくて半年後', null],
      ['1か月後か半年', null],
      ['2028年3月5日、遅くとも年末', null],
    ]);
  });
  it('対照: 同じ日の言い直しは、その日として読む', () => {
    due([
      ['2027年3月31日（3/31）', '2027-03-31'],
      ['2027/3/31、3月31日', '2027-03-31'],
      ['3月31日、3/31まで', '2027-03-31'],
      ['1年後の12月23日', '2027-12-23'],
      ['ちょうど1年後（12/23）', '2027-12-23'],
      ['3か月後、つまり90日後', '2027-03-23'],
      ['今年の年末12月28日', '2026-12-28'],
      ['来年末の12月20日', '2027-12-20'],
      ['来年末(12/28)', '2027-12-28'],
      ['年末の12月28日', '2026-12-28'],
    ]);
  });
  it('★ 起点や、日付から戻す言い方の途中だけを期限にしない', () => {
    due([
      ['4月から3か月後', null],
      ['来月から3か月後', null],
      ['来週から3か月後', null],
      ['来年から半年', null],
      ['4月から半年', null],
      ['2年後の3月まで', null],
      ['2年後の3月末', null],
      ['2年後の2028年3月', null],
      ['1年後の12月', '2027-12-23'], // 言った月と合っている
      ['3月31日の1週間前まで', null],
      ['12月31日の3日前', null],
      ['年末の1週間前', null],
      ['今から3か月後', '2027-03-23'],
    ]);
  });
});

describe('期限: 「N か月後」', () => {
  it('★ 小数・漢数字・重ねた単位を、一部だけで読まない', () => {
    due([
      ['1.5か月後', '2027-02-06'], // 45 日 (「5か月後」ではない)
      ['0.5年後', '2027-06-24'], // 182.5 日 → 183 日
      ['十日後', '2027-01-02'],
      ['十二か月後', '2027-12-18'], // 360 日 (「二か月後」ではない)
      ['二十日後', '2027-01-12'],
      ['二十一日後', '2027-01-13'],
      ['1年3か月後', '2028-03-22'], // 455 日
      ['1年と3か月後', '2028-03-22'],
      ['2か月と3日後', '2027-02-24'], // 63 日
      ['2週間と3日後', '2027-01-09'], // 17 日
      ['1か月1週後', '2027-01-29'], // 37 日
      ['1年半後', '2028-06-22'], // 365 + 182
      ['1年と半年後', '2028-06-22'],
      ['1か月半後', '2027-02-06'], // 45 日
      ['3ヵ月後', '2027-03-23'],
      ['3箇月後', '2027-03-23'],
      ['3カ月後', '2027-03-23'],
      ['3ケ月後', '2027-03-23'],
      ['3ヶ月後', '2027-03-23'],
    ]);
  });

  it('★ 数が 1 つに決まらない・別の日も言っている発話は読まない', () => {
    due([
      ['百日後', null],
      ['二百十日後', null],
      ['十百日後', null],
      ['1年百日後', null],
      ['百日後の12月25日', null],
      ['二三日後', null],
      ['1か月後ろ倒し', null], // いまの期限から延ばす頼みで、今日からの日数ではない
      ['1か月後ろにずらす', null],
      ['3月後ろ倒し', null],
      ['半年後ろ倒し', null],
      ['1年半後ろ倒し', null],
      ['1,500日後', null],
      ['3651日後', null],
      ['1年3651日後', null],
      ['0か月後', null],
      ['12月後半', null],
      ['3年後半', null],
      ['3日後半', null],
      ['2年後の3月5日', null],
      ['12月25日の3日後', null],
      ['半年後の6月30日', null],
    ]);
  });

  it('対照: 今までの言い方は同じ日に読む', () => {
    due([
      ['3日後', '2026-12-26'],
      ['2週後', '2027-01-06'],
      ['2週間後', '2027-01-06'],
      ['3月後', '2027-03-23'],
      ['1年後', '2027-12-23'],
      ['九日後', '2027-01-01'],
      ['半年', '2027-06-23'],
      ['半年後', '2027-06-23'],
      ['半年以内', '2027-06-23'],
      ['午後、3日後', '2026-12-26'],
      ['うーん…3か月後', '2027-03-23'],
      ['うーん…1年3か月後', '2028-03-22'],
      ['はい，3か月後です', '2027-03-23'],
      ['OK.3か月後', '2027-03-23'],
      ['1年と半年', null], // 「後」が無く、1 年の側が足りない読みになる
      ['2年半年', null],
      ['12月3日後', '2026-12-26'],
      ['3か月後（2027年3月23日）', '2027-03-23'], // 同じ日を言い直しているだけ
      ['3650日後', '2036-12-20'],
    ]);
  });
});

describe('期限: 遠すぎる日', () => {
  it('★ 聞き取りでも、「期限を変える」と同じ規則・同じ文で断る (答えとして受け取らない)', () => {
    const s = askDue();
    const active = through([...START, '3か月後', '1時間', '月次の売上', '時間がない', '進めて']);
    for (const text of ['100年後', '9999-12-31', '2036-12-21']) {
      const t = say(s, text);
      expect(t.state, text).toEqual(s);
      expect(t.text, text).toContain(`${MAX_DUE_DAYS} 日 (約 10 年) より先です`);
      // 進行中の返事は、同じ文の後ろに言い方を添える (進行中は日付だけの答えを読まない)
      expect(say(active, `期限を変える: ${text}`).text, text).toBe(`${t.text}\n「期限を変える: 半年後」のように話してください。`);
      expect(t.suggestions, text).toEqual(['3か月後', '半年後', '1年後', '年末']);
    }
    expect(say(s, '2036-12-20').state?.answers.due).toBe('2036-12-20'); // ちょうど上限は受ける
    expect(say(s, '今年の3月5日').text).toBe('2026-03-05 はすでに過ぎています。これから先の日付で教えてください。');
  });
});

describe('1 日に使える時間', () => {
  it('★ 「1時間半」は 90 分。離れた 2 つの値は足さない', () => {
    hours([
      ['1時間半', 90],
      ['1時間 半', 90],
      ['2時間半くらい', 150],
      ['1日1時間半', 90],
      ['1時間30分', 90],
      ['1時間と30分', 90],
      ['1時間、30分', 90],
      ['1時間,30分', 90],
      ['1時間(60分)', 60], // 言い直しは足さない
      ['30分〜1時間', null],
      ['30分から1時間', null],
      ['1時間〜1時間30分', null],
      ['平日1時間、休日30分', null],
      ['1時間+30分', 90],
      ['1時間プラス30分', 90],
      ['朝30分と夜30分', null],
      ['朝30分、夜30分', null],
      ['朝1時間半と夜1時間', null],
      ['朝1時間と夜1時間', null],
      ['昼休み15分と夜30分', null],
      ['行き30分帰り30分', null],
      ['朝30分・夜30分', null],
      ['朝30分くらい、夜30分くらい', null],
      ['朝の30分と夜の30分', null],
      ['朝1時間ぐらいと夜1時間ぐらい', null],
      ['朝30分か夜30分', 30],
      ['昼休みの30分', 30],
    ]);
  });

  it('★ 週・月・年の合計は、1 日の時間として読まない', () => {
    hours([
      ['週に2時間', null],
      ['週2時間', null],
      ['毎週2時間', null],
      ['週で2時間', null],
      ['週あたり2時間', null],
      ['1週間に2時間半', null],
      ['週に合計90分', null],
      ['週に約2時間', null],
      ['月に10時間', null],
      ['1か月に10時間', null],
      ['年に100時間', null],
      ['2時間/週', null],
      ['1.5時間 / 月', null],
      ['1日1時間、週5時間', 60], // 1 日の値も言っていれば、それを読む
      ['週5時間、1日30分', 30],
      ['週5時間〜10時間', null],
      ['週3時間から4時間', null],
      ['週に2〜3時間', null],
      ['週に2、3時間', null],
      ['月10～20時間', null],
      ['2〜3時間/週', null],
      ['週当たり5時間', null],
      ['週に計5時間', null],
      ['週合計で5時間', null],
      ['週トータル5時間', null],
      ['週に平均5時間', null],
      ['週に最大5時間', null],
      ['週にだいたい5時間', null],
      ['週に大体5時間', null],
      ['週に合計2、3時間', null],
      ['週に1時間30分', null],
      ['週に5から6時間', null],
      ['1日1から2時間', null], // 幅からは決めない
      ['1日1時間/週5日', 60], // 週 5 日
      ['30分/週3回', 30],
      ['1日1時間/週5時間', 60],
      ['週5、1時間', 60], // 週 5 日・1 日 1 時間
    ]);
  });

  it('★ 時刻の「分」は使える時間ではない・休日を先に言っても平日の時間を読む', () => {
    hours([
      ['6時30分から7時30分', null],
      ['朝6時30分から1時間', 60],
      ['18時30分まで仕事で、1時間', 60],
      ['土日は3時間、平日は1時間', 60],
      ['休日3時間、平日1時間半', 90],
      ['週末5時間、平日1時間', 60],
      ['休みの日は60分、平日は30分', 30],
      ['休日は1時間、平日は無理', 60],
      ['土日は3時間、平日は1日1時間', 60],
      ['休日は5時間、平日は1〜2時間', null], // 平日の側が幅
      ['土曜は3時間、平日は1時間', 60],
      ['日曜は3時間、平日は1時間', 60],
      ['祝日は3時間、平日は1時間', 60],
    ]);
  });

  it('対照: 今までの言い方は同じに読む', () => {
    hours([
      ['1時間', 60],
      ['30分', 30],
      ['1.5時間', 90],
      ['2', 120],
      ['45', 45],
      ['週5で1日2時間', 120],
      ['週末に2時間', 120],
      ['週2で3時間', 180],
      ['12月は1時間', 60],
      ['平日1時間、休日3時間', 60],
      ['1時間半分', 60],
      ['半日', null],
      ['0時間', null],
      ['週2', null],
    ]);
  });

  it('★ 値が 1 つに決まらない答えには、1 日の時間を 1 つだけ聞き直す (「読めませんでした」とは別の文)', () => {
    const s = askHours();
    for (const text of ['週に2時間', '30分〜1時間']) {
      const t = say(s, text);
      expect(t.state, text).toEqual(s);
      expect(t.text, text).toBe(
        '平日 1 日に使える時間を 1 つだけ教えてください。「1時間」「30分」「1時間半」のように答えてください。(週や月の合計・「30分〜1時間」のような幅からは決めません)',
      );
      expect(t.suggestions, text).toEqual(['30分', '1時間', '2時間']);
    }
    for (const text of ['たくさん', '0時間']) {
      const t = say(s, text);
      expect(t.state, text).toEqual(s);
      expect(t.text, text).toBe('時間として読めませんでした。「1時間」「30分」「1.5時間」のように教えてください。');
    }
    expect(say(s, '1時間半').state?.answers.hours).toBe('90分');
  });
});

describe('障害が無いという答え', () => {
  const titlesAfter = (answer: string): string[] => (say(askBlocker(), answer).state?.nodes ?? []).map((n) => n.title);
  it('★ 「ないです」「特にない」などで、「「ないです」への対処を 1 つ決める」というタスクを作らない', () => {
    for (const answer of [
      'なし', 'ない', '特になし', '無し', 'ありません', 'ナシ', '無い',
      'ないです', 'なし。', '特にない', '特にないです', '特にありません', '特にありません。', 'とくになし', '別にない', 'べつにない',
      '今はない', 'いまはない',  '今のところないです', '今の所ないです', '今の所特になし', 'いまのところ、ありません', 'まだない', '今、特にないです', 'いま ないです', '今ない',
      '何もない', 'なにもありません', '特に何もないです', 'ないですね', 'ないよ', 'ないかな', 'ないと思います', '「なし」', '『なし』です', 'なし!',
      '障害はありません', '障害はない', '障害は特にない', '特に問題ありません', '問題ない', '困りごとはないです', 'いえ、特にないです', 'いいえ、ありません', 'ないと思う',
      '現時点ではなし', '特段なし', 'なしで', 'なしでお願いします', 'ないです🙂',
    ]) {
      const t = say(askBlocker(), answer);
      expect(titlesAfter(answer).filter((x) => x.includes('への対処')), answer).toEqual([]);
      expect(t.text, answer).not.toContain('思い込みですか');
      expect(t.state?.phase, answer).toBe('review');
    }
  });
  it('★ 前の版で「ないです」への対処タスクが在る計画は、目標を変えても続くタスクの番号がずれない', () => {
    // 前の版が作った計画を、障害の答えと対処タスクの題だけ置き換えて作る
    const real = through([...START, '3か月後', '1時間', '月次の売上', '人手不足', '進めて']);
    const old = (title: string): CoachState => ({
      ...real,
      answers: { ...real.answers, blocker: 'ないです' },
      nodes: real.nodes.map((n) => (n.title.startsWith('「人手不足」') ? { ...n, title } : n)),
    });
    const ids = (s: CoachState | null): string[] => (s?.nodes ?? []).filter((n) => n.kind === 'task').map((n) => `#${n.id} ${n.title}`);
    const before = old('「ないです」への対処を 1 つ決める');
    expect(ids(say(before, '目標を変える: 売上を月120万円にする').state)).toEqual(ids(before));
    // 割った部品として在っても同じ
    const split = old('「ないです」への対処を 1 つ決める（1/2）');
    expect(ids(say(split, '目標を変える: 売上を月120万円にする').state)).toEqual(ids(split));
    // 対処タスクの無い計画 (今の版の「ないです」) には、作り直しで足さない
    const now = through([...START, '3か月後', '1時間', '月次の売上', 'ないです', '進めて']);
    expect(ids(say(now, '目標を変える: 売上を月120万円にする').state)).toEqual(ids(now));
  });

  it('対照: 何が無いか・何が在るかを言う答えは、障害として受け取る', () => {
    for (const answer of ['時間がない', '自信がないです', 'お金がありません', '特に時間がない', 'なしくずしになる', 'ない袖は振れない', '何もないところから始める', '今は人手不足', 'いえない', '言えない', '障害物がない', '問題ないか不安', '問題解決力がない', '時間がないと思う']) {
      expect(titlesAfter(answer), answer).toContain(`「${answer}」への対処を 1 つ決める`);
      expect(say(askBlocker(), answer).text, answer).toContain('思い込みですか');
    }
  });
});

describe('題に「取り消し」が在るタスクの完了の報告', () => {
  const withTask = (title: string): { state: CoachState; id: number } => {
    const base = through([...START, '3か月後', '1時間', '月次の売上', '時間がない', '進めて']);
    const state = say(base, `追加: ${title}`).state as CoachState;
    return { state, id: base.nextId };
  };
  const isDone = (t: CoachTurn, id: number): boolean | undefined => t.state?.nodes.find((n) => n.id === id)?.done;

  it('★ 空白が無くても完了として読む (「完了になっていません」と答えない)', () => {
    const { state, id } = withTask('取り消しの連絡');
    for (const line of [`#${id} 取り消しの連絡完了`, `#${id} 取り消しの連絡を完了`, `#${id}取り消しの連絡が終わった`, `#${id} 取り消しの連絡 完了`]) {
      expect(isDone(say(state, line), id), line).toBe(true);
    }
    const upper = withTask('ABC の取り消し連絡');
    expect(isDone(say(upper.state, `#${upper.id} ABC の取り消し連絡完了`), upper.id)).toBe(true); // 大文字の題も同じ
    // 「できなかった」も、その報告として読む
    expect(say(state, `#${id} 取り消しの連絡ができなかった`).state?.splitFor).toBe(id);
  });

  it('対照: 題の中の「済み」は完了の報告ではない・完了したタスクの取り消しは今までどおり効く', () => {
    const { state, id } = withTask('取り消し済みの予約の確認');
    const t = say(state, `#${id} 取り消し済みの予約の確認 取り消し`);
    expect(t.state).toEqual(state);
    expect(t.text).toContain('完了になっていません');
    const a = withTask('取り消しの連絡');
    const done = say(a.state, `#${a.id} 完了`).state as CoachState;
    expect(isDone(say(done, `#${a.id} 取り消し`), a.id)).toBe(false);
    expect(isDone(say(done, `#${a.id} 取り消しの連絡の完了を取り消して`), a.id)).toBe(false);
  });

  it('★ 題の中の「習慣化」「できなかった」「優先度を上げ」「済み」は頼みではない (題の後ろの頼みを読む)', () => {
    for (const title of ['習慣化アプリを調べる', '毎日やることリストを作る', '優先度を上げる基準を決める', '優先度を下げる物を選ぶ', 'できなかった項目の整理', '習慣をやめる方法を調べる', '支払済みの取消処理', '完了の取り消し方法を調べる']) {
      const { state, id } = withTask(title);
      for (const line of [`#${id} ${title} 完了`, `#${id}「${title}」完了`, `#${id} ${title}完了`]) {
        const next = say(state, line).state as CoachState;
        expect(next.nodes.find((n) => n.id === id), line).toMatchObject({ done: true, doneOn: TODAY });
        expect(next.nodes.find((n) => n.id === id)?.repeat, line).toBeUndefined();
        expect(next.splitFor, line).toBeUndefined();
      }
    }
    // 題の後ろの頼みは、完了でなくても読む
    const paid = withTask('支払い済みの請求の取り消し');
    const node = (line: string) => say(paid.state, line).state?.nodes.find((n) => n.id === paid.id);
    expect(node(`#${paid.id} 支払い済みの請求の取り消し 優先度を上げて`)).toMatchObject({ priority: 1, done: false });
    expect(node(`#${paid.id} 支払い済みの請求の取り消し 優先度を下げて`)).toMatchObject({ priority: -1, done: false });
    expect(node(`#${paid.id} 支払い済みの請求の取り消しを毎日やる`)).toMatchObject({ repeat: 'daily', done: false });
    const left = withTask('できなかった項目の整理');
    expect(say(left.state, `#${left.id} できなかった項目の整理 できなかった`).state?.splitFor).toBe(left.id);
  });

  it('★ 題の中の「毎週」を周期と、「大きい」「時間を」「キャンセル」を原因や取りやめと読まない', () => {
    const s = through([...START, '3か月後', '1時間', '月次の売上', '時間がない', '進めて']);
    const task = (part: string) => {
      const n = s.nodes.find((x) => x.kind === 'task' && x.title.includes(part));
      if (n === undefined) throw new Error(`題が無い: ${part}`);
      return n;
    };
    const weekly = task('毎週の測定日');
    expect(say(s, `#${weekly.id} ${weekly.title} 毎日やる`).state?.nodes.find((n) => n.id === weekly.id)?.repeat).toBe('daily');
    expect(say(s, `#${weekly.id} ${weekly.title} 毎週やる`).state?.nodes.find((n) => n.id === weekly.id)?.repeat).toBe('weekly');
    const big = task('一番大きい費用');
    const asked = say(s, `#${big.id} ${big.title} できなかった`);
    expect(asked.state).toEqual(say(s, `#${big.id} できなかった`).state);
    expect(asked.state?.splitFor).toBe(big.id);
    // 原因を聞いている途中に、題を書いて完了と言えば完了 (題の「大きい」で割らない)
    expect(isDone(say(asked.state, `#${big.id} ${big.title} 完了`), big.id)).toBe(true);
    expect(say(asked.state, `#${big.id} 時間が取れなかった`).state?.nodes.length).toBeGreaterThan(s.nodes.length);
    const cancel = withTask('キャンセル料の確認');
    const pending = say(cancel.state, `#${cancel.id} できなかった`).state;
    expect(isDone(say(pending, `#${cancel.id} キャンセル料の確認 完了`), cancel.id)).toBe(true);
    expect(say(pending, 'キャンセル').state?.splitFor).toBeUndefined();
  });

  it('★ 完了済みのタスク・前の日に済ませた習慣に、題を書いて完了と言っても、完了を消さない', () => {
    const { state, id } = withTask('予約の取り消し');
    const done = say(state, `#${id} 完了`).state as CoachState;
    const again = say(done, `#${id} 予約の取り消し 完了`);
    expect(again.state).toEqual(done);
    expect(again.text).toContain('すでに完了しています');
    expect(isDone(say(done, `#${id} 予約の取り消しを取り消し`), id)).toBe(false);
    const habit = say(say(state, `#${id} 毎日やる`).state, `#${id} 完了`).state;
    const next = coachTurn(habit, `#${id} 予約の取り消し 完了`, '2026-12-24');
    expect(next?.state?.nodes.find((n) => n.id === id)?.doneOn).toBe('2026-12-24');
  });

  it('対照: 題が頼みの語そのもの・題の続きでない語は、今までどおり頼みとして読む', () => {
    const { state, id } = withTask('取り消し');
    const done = say(state, `#${id} 完了`).state as CoachState;
    expect(isDone(say(done, `#${id} 完了を取り消して`), id)).toBe(false);
    expect(isDone(say(done, `#${id} 取り消し`), id)).toBe(false);
    // 題を先に言って、番号を後ろに付けても同じ
    const app = withTask('習慣化アプリを調べる');
    for (const line of [`習慣化アプリを調べる #${app.id} 完了`, `今日は #${app.id} 習慣化アプリを調べる 完了`, `# ${app.id} の「習慣化アプリを調べる」完了`]) {
      expect(isDone(say(app.state, line), app.id), line).toBe(true);
    }
    const other = withTask('5');
    expect(isDone(say(other.state, `#${other.id} 5 完了`), other.id)).toBe(true);
    // 別の番号のタスクの題は除かない
    const a = withTask('習慣化アプリを調べる');
    const wrong = say(a.state, '#5 習慣化アプリを調べる');
    expect(wrong.state).toEqual(a.state);
    expect(wrong.text).toContain('習慣にするなら「#5 毎日やる」');
  });
});
