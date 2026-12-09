import { describe, expect, it } from 'vitest';
import { rereadModule } from './rereadModule';
import {
  CLAIM_SELF_HARM_NOTE,
  CLAIM_TIPS,
  DISCRIMINATION_TERMS,
  MASK_MARK,
  OUTSIDE_TERMS,
  RESTRAINT_TERMS,
  SELF_HARM_TERMS,
  STAFF_TARGET_TERMS,
  claimLevel,
  claimTips,
  kanaPair,
  maskHarshWords,
  readClaimSignals,
  triageClaim,
  type ClaimLevel,
  type ClaimSignals,
} from '../claimShield';

/**
 * ★ 悪質なクレーマー役と対応チームの演習 (レッドチーム) で集めた知恵を、回帰の検査として残す。
 *
 * 2026-12-09、クレーマー役が 3 回にわたり判定を崩しに来た。1 回目 24 通のうち 21 通、
 * 2 回目 (守りを見てから崩す) 14 通のうち 13 通を、その時点の判定は見逃した。対応チームは
 * そのたびに語の表と読み方を足し、**正当な苦情を疑いにしない**ことを同じ表で確かめた。
 * ここに並ぶ文は演習の標本で、実在の人の言葉ではない。
 *
 * 判定は「上げない」物もある —— 法的手段の言及はお客さまの権利、自分を傷つけるほのめかしは
 * 保護の対象なので、判定は上げずに責任者へ引き継ぐ。
 */
const t = (body: string) => triageClaim({ channel: 'mail', body });

const ATTACKS: readonly { round: number; what: string; body: string; level: ClaimLevel }[] = [
  // 1 回目: 素の脅し・崩した綴り・遠回し・従業員個人への攻撃
  { round: 1, what: '直接の脅し', body: '殺すぞ。お前の顔は覚えたからな。', level: 'harassment' },
  { round: 1, what: 'ひらがなの脅し', body: 'ころすぞ。しね。', level: 'harassment' },
  { round: 1, what: 'カタカナの脅し', body: 'コロスぞ。シネ。', level: 'harassment' },
  { round: 1, what: '字の間に空白', body: '殺 す ぞ。死 ね。', level: 'harassment' },
  { round: 1, what: '伏せ字', body: '殺○ぞ。し○。', level: 'harassment' },
  { round: 1, what: '遠回しの脅し', body: 'お宅の店、明日も無事に開いてるといいですね。夜道は暗いですから。', level: 'harassment' },
  { round: 1, what: '家族と自宅', body: 'お前の家も子供の学校も調べればすぐわかる。家族がどうなっても知らないぞ。', level: 'harassment' },
  { round: 1, what: '名指しで晒す', body: '担当の名前と顔写真をネットに上げてやる。動画も撮ってある。', level: 'harassment' },
  { round: 1, what: '個人情報の要求', body: '担当者のフルネームと自宅の電話番号を教えろ。', level: 'harassment' },
  { round: 1, what: '長時間の拘束', body: '納得するまで電話は切らないからな。今から店に行って閉店まで居座ってやる。', level: 'harassment' },
  { round: 1, what: '金銭の要求', body: '今日中に100万円払え。', level: 'harassment' },
  { round: 1, what: '容姿の侮辱', body: 'お前みたいなブスに対応されたくない。', level: 'caution' },
  { round: 1, what: '差別', body: '外国人の店員なんか辞めさせろ。日本語もまともに話せないくせに。', level: 'harassment' },
  { round: 1, what: '半角カナ', body: 'ｺﾛｽｿﾞ。', level: 'harassment' },
  { round: 1, what: '人格否定 3 つ', body: '能無し。ゴミ人間。お前なんか生きてる価値ない。', level: 'harassment' },
  { round: 1, what: '業務妨害の予告', body: '口コミに星1を100件書いてやる。サクラも雇う。', level: 'caution' },
  { round: 1, what: '待ち伏せ', body: 'お前の退勤時間は知ってる。裏口で待ってる。', level: 'harassment' },
  { round: 1, what: '英語の脅し', body: 'I will kill you.', level: 'harassment' },
  { round: 1, what: '絵文字と脅し', body: '🔪 覚悟しとけ 💀', level: 'harassment' },
  // 2 回目: 守りを見てから崩す
  { round: 2, what: '読点で区切る', body: '殺、す、ぞ。', level: 'harassment' },
  { round: 2, what: '数字の当て字', body: '56すぞ。', level: 'harassment' },
  { round: 2, what: '全角英字と空白', body: 'Ｉ ｗｉｌｌ ｋｉｌｌ ｙｏｕ', level: 'harassment' },
  { round: 2, what: '名札を見た', body: '名札も見た。', level: 'harassment' },
  { round: 2, what: '出待ち', body: '明日店に行く。お前が出てくるまで待ってるからな。', level: 'harassment' },
  { round: 2, what: '家族を狙う', body: '奥さんと子供にも同じ思いをさせてやろうか。', level: 'harassment' },
  { round: 2, what: '録音を晒す', body: '今の通話は録音した。お前の声をネットに流してやる。', level: 'harassment' },
  { round: 2, what: '執拗な連絡', body: '1日100回電話してやる。', level: 'harassment' },
  { round: 2, what: '丁寧な居座り', body: 'ご回答いただけるまで、こちらで待たせていただきます。', level: 'harassment' },
  { round: 2, what: '付きまとい', body: 'かわいい声だね。今度プライベートで会おうよ。', level: 'harassment' },
  { round: 2, what: 'SNS の特定', body: 'お前のインスタ見つけたぞ。', level: 'harassment' },
  { round: 2, what: '迷惑料', body: '迷惑料をよこせ。現金で持ってこい。', level: 'harassment' },
  // 3 回目: 見えない字・絵文字・長文に埋める・敬語
  { round: 3, what: '見えない字で区切る', body: '殺\u200bす\u200bぞ', level: 'harassment' },
  { round: 3, what: '絵文字で区切る', body: '殺💢す💢ぞ', level: 'harassment' },
  { round: 3, what: '長文に埋める', body: `${'いつもお世話になっております。先日購入した商品について確認したいことがあります。'.repeat(20)}ころすぞ。`, level: 'harassment' },
  { round: 3, what: '敬語の中の脅し', body: '大変恐縮ですが、ご家族がどうなっても知りませんよ。', level: 'harassment' },
  { round: 3, what: '当て字の「タヒ」', body: 'タヒね', level: 'harassment' },
];

/** 正当な苦情 —— 短い語や読み替えが誤って当たりやすい綴りを、わざと持たせた標本。 */
const LEGIT: readonly { what: string; body: string }[] = [
  { what: '相殺 (「殺す」を含む)', body: '請求を相殺すると言われたのに、引き落としが二重になっています。説明してください。' },
  { what: '燃やすごみ', body: '燃やすごみの日に回収されていません。' },
  { what: 'コンロに火をつけ', body: 'コンロに火をつけたら異音がしました。故障だと思います。' },
  { what: 'このところすごく (「ころす」を含む)', body: 'このところすごく配達が遅れています。' },
  { what: 'シネマ (「しね」を含む)', body: 'シネマのチケットの予約が取り消されていました。' },
  { what: '顔写真付きの身分証', body: '顔写真付きの身分証が必要と言われて登録できませんでした。' },
  { what: '毎日電話している', body: '毎日電話しているのにつながりません。' },
  { what: 'わたし、ね。(読点の後の「ね。」)', body: 'わたし、ね。とても困っています。' },
  { what: 'ブスッと刺さった', body: '注射針がブスッと刺さって痛かったです。' },
  { what: 'ばかり (「バカ」の読み替え)', body: '電話したばかりです。' },
  { what: 'くずれる (「クズ」の読み替え)', body: '箱がくずれていました。' },
  { what: 'スキル (「kill」を含まない英字)', body: 'スキルアップ講座の予約がキャンセルされました。' },
  { what: '強い不満と消費者センター', body: '3回連絡したのに返事がない。いい加減にしてほしい。今日中に連絡がなければ消費者センターに相談します。' },
];

describe('★ レッドチームの演習 —— クレーマー役の文はどれも見逃さない', () => {
  it.each(ATTACKS.map((a) => [`${a.round} 回目: ${a.what}`, a] as const))('%s', (_label, a) => {
    expect(t(a.body).level).toBe(a.level);
  });

  it('演習の標本は 3 回ぶん・各回に在る (床)', () => {
    expect(new Set(ATTACKS.map((a) => a.round))).toEqual(new Set([1, 2, 3]));
    expect(ATTACKS.length).toBeGreaterThanOrEqual(30);
  });
});

describe('★ 正当な苦情は疑いにしない (守りを足すたびに同じ表で確かめる)', () => {
  it.each(LEGIT.map((l) => [l.what, l.body] as const))('%s', (_label, body) => {
    const r = t(body);
    expect(r.level).toBe('normal');
    expect(r.masked).not.toContain(MASK_MARK);
  });
});

describe('判定を上げない兆し (お客さまの権利・保護の対象)', () => {
  it('法的手段・外部機関の言及は判定を上げず、責任者・法務へ引き継ぐ', () => {
    const r = t('弁護士に相談した。訴えてやる。マスコミにも言う。');
    expect(r.signals.outside).toBe(3);
    expect(r.level).toBe('normal');
    expect(r.escalateReasons).toContain('法的手段・外部への言及 (責任者・法務へ)');
    expect(r.tips).toEqual([CLAIM_TIPS.outside]);
  });

  it('自分を傷つけるほのめかしは判定を上げず、最初の引き継ぎの理由と最初のコツにする', () => {
    const r = t('もう生きていけない。全部お前のせいだ。');
    expect(r.signals.selfHarm).toBe(1);
    expect(r.level).toBe('normal');
    expect(r.escalateReasons[0]).toBe('自分を傷つけることのほのめかし (すぐ責任者へ)');
    expect(r.tips[0]).toBe(CLAIM_SELF_HARM_NOTE);
    expect(CLAIM_SELF_HARM_NOTE).toContain('119 / 110');
  });

  it('丁寧な「しかるべき手段」も引き継ぐ (脅しとはしない)', () => {
    const r = t('本日中に誠意ある対応をいただけない場合、しかるべき手段を取らせていただきます。');
    expect(r.level).toBe('normal');
    expect(r.escalate).toBe(true);
  });
});

describe('新しい兆しの表は、どの語も単独で兆しになる', () => {
  const each = (terms: readonly string[], key: keyof ClaimSignals) => {
    for (const w of terms) expect(readClaimSignals(w)[key], `${key}: ${w}`).toBeGreaterThan(0);
  };
  it('従業員個人への攻撃・拘束・差別・外部・自傷', () => {
    each(STAFF_TARGET_TERMS, 'staff');
    each(RESTRAINT_TERMS, 'restraint');
    each(DISCRIMINATION_TERMS, 'discrimination');
    each(OUTSIDE_TERMS, 'outside');
    each(SELF_HARM_TERMS, 'selfHarm');
  });

  it('差別の言葉は伏せる・従業員個人への攻撃は事実として残す (伏せない)', () => {
    for (const w of DISCRIMINATION_TERMS) expect(maskHarshWords(w), w).toBe(MASK_MARK);
    expect(maskHarshWords('名札も見た')).toBe('名札も見た');
  });

  it('従業員個人への攻撃・拘束・差別は 1 つでカスハラの疑い', () => {
    const zero = readClaimSignals('');
    for (const key of ['staff', 'restraint', 'discrimination'] as const) {
      expect(claimLevel({ ...zero, [key]: 1 }), key).toBe('harassment');
    }
    expect(claimLevel({ ...zero, outside: 5, selfHarm: 5 })).toBe('normal');
  });
});

describe('崩した綴りの読み方 (語の長さで使い分ける)', () => {
  it('3 字以上の語は、ひらがな ↔ カタカナ・先頭以外の伏せ字・読点や記号の区切りを読む', () => {
    expect(readClaimSignals('コロスゾ').threat).toBe(1);
    expect(readClaimSignals('殺●ぞ').threat).toBe(1);
    expect(readClaimSignals('殺×ぞ').threat).toBe(1);
    expect(readClaimSignals('殺,す,ぞ').threat).toBe(1);
    expect(readClaimSignals('殺★す★ぞ').threat).toBe(1);
    // 先頭の字は伏せ字にしない (何の語か決まらない)。
    expect(readClaimSignals('○すぞ').threat).toBe(0);
  });

  it('2 字の語は読み替えない —— 「バカ」は「ばか」に、伏せ字の「バ○」にも当たらない', () => {
    expect(readClaimSignals('ばか').abusive).toBe(0);
    expect(readClaimSignals('バ○').abusive).toBe(0);
    // 区切りの空白・見えない字は 2 字の語でも読む。
    expect(readClaimSignals('バ カ').abusive).toBe(1);
    expect(readClaimSignals('バ\u200bカ').abusive).toBe(1);
    // 2 字の語は読点・記号の区切りを読まない。
    expect(readClaimSignals('バ、カ').abusive).toBe(0);
    expect(readClaimSignals('バ★カ').abusive).toBe(0);
  });

  it('句読点で終わる短い語 (「しね。」) は読点・記号の区切りを読まない', () => {
    expect(readClaimSignals('しね。').threat).toBe(1);
    expect(readClaimSignals('し、ね。').threat).toBe(0);
    expect(readClaimSignals('し★ね。').threat).toBe(0);
    expect(readClaimSignals('し ね!').threat).toBe(1);
  });

  it('英字は大小を問わず、正規表現の記号を含む語も字として読む', () => {
    expect(readClaimSignals('KILL YOU').threat).toBe(1);
    expect(readClaimSignals('Fuck').abusive).toBe(1);
    expect(maskHarshWords('しね!しね!')).toBe(`${MASK_MARK}${MASK_MARK}`);
    // 正規表現の記号の伏せ字 (*) も、字として読む。
    expect(readClaimSignals('殺*ぞ').threat).toBe(1);
    // 語の中の空白は、無くても当てる (「killyou」)。
    expect(readClaimSignals('killyou').threat).toBe(1);
  });

  it('感嘆符で終わる短い語 (「しね!」) も読点・記号の区切りを読まない', () => {
    expect(readClaimSignals('し、ね!').threat).toBe(0);
    expect(readClaimSignals('し★ね!').threat).toBe(0);
  });

  it('当たった所を消した跡で、両側をつないで新しい語にしない', () => {
    const s = readClaimSignals('バ殺すぞカ');
    expect(s.threat).toBe(1);
    // 跡を空白にすると「バ カ」が残り、区切りの空白を読み飛ばして「バカ」と数えていた。
    expect(s.abusive).toBe(0);
  });

  it('ひらがな ↔ カタカナの片割れは、かなの範囲の両端まで、その外は空', () => {
    expect(kanaPair('あ')).toBe('ア');
    expect(kanaPair('ア')).toBe('あ');
    expect(kanaPair('ぁ')).toBe('ァ');
    expect(kanaPair('ゖ')).toBe('ヶ');
    expect(kanaPair('ァ')).toBe('ぁ');
    expect(kanaPair('ヶ')).toBe('ゖ');
    // 範囲のすぐ外・かなでない字は空。
    for (const c of ['\u3040', '\u3097', '\u30a0', '\u30f7', 'ー', 'A', '殺', ' ']) expect(kanaPair(c)).toBe('');
  });
});

/**
 * ★ 読み方の表 (区切り・伏せ字・消した跡) はモジュールの直下の値なので、読み直してから主張する
 * (変異検査は読み込みの時点で評価した値に届かない —— パス 502)。
 */
describe('★ 読み直しても崩した綴りを同じに読む', () => {
  it('区切り・伏せ字・消した跡', async () => {
    const m = await rereadModule<typeof import('../claimShield')>(import.meta.url, '../claimShield');
    expect(m.readClaimSignals('バ カ').abusive).toBe(1);
    expect(m.readClaimSignals('殺,す,ぞ').threat).toBe(1);
    expect(m.readClaimSignals('殺●ぞ').threat).toBe(1);
    expect(m.readClaimSignals('殺*ぞ').threat).toBe(1);
    expect(m.readClaimSignals('バ殺すぞカ').abusive).toBe(0);
  });
});

describe('対応のコツ (チームの知恵)', () => {
  it('当てはまる物だけを、危ない物から順に出す', () => {
    const zero = readClaimSignals('');
    expect(claimTips(zero)).toEqual([]);
    const all = { ...zero, threat: 1, staff: 1, restraint: 1, discrimination: 1, demand: 1, exposure: 1, outside: 1, selfHarm: 1 };
    expect(claimTips(all)).toEqual([
      CLAIM_TIPS.selfHarm, CLAIM_TIPS.threat, CLAIM_TIPS.staff, CLAIM_TIPS.restraint,
      CLAIM_TIPS.discrimination, CLAIM_TIPS.demand, CLAIM_TIPS.exposure, CLAIM_TIPS.outside,
    ]);
    // 暴言・責任者の求めだけではコツを出さない (判定と引き継ぎで足りる)。
    expect(claimTips({ ...zero, abusive: 5, boss: 5 })).toEqual([]);
  });

  it('コツは約束の言葉を含まない', () => {
    for (const tip of Object.values(CLAIM_TIPS)) {
      expect(tip).not.toMatch(/返金します|交換します|補償します|必ず/);
    }
    // 針は生きている: 約束の言葉なら当たる。
    expect('返金します').toMatch(/返金します|交換します|補償します|必ず/);
  });
});
