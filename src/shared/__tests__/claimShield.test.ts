import { describe, expect, it } from 'vitest';
import { rereadModule } from './rereadModule';
import {
  ABUSIVE_TERMS,
  BOSS_DEMAND_TERMS,
  CLAIM_ACK_DRAFT,
  CLAIM_BREAK_THRESHOLD,
  CLAIM_CHANNELS,
  CLAIM_CHANNEL_LABEL,
  CLAIM_DEMANDS,
  CLAIM_END_DRAFT,
  CLAIM_HANDOFF_DECIDER_LINE,
  CLAIM_HANDOFF_DUE_LINE,
  CLAIM_LEVELS,
  CLAIM_LEVEL_LABEL,
  CLAIM_OWNER_NOTE,
  CLAIM_PROBLEMS,
  CLAIM_WARNING_DRAFT,
  EXPOSURE_TERMS,
  HARASSMENT_ABUSIVE_COUNT,
  MASK_MARK,
  MAX_CLAIM_BODY_CHARS,
  MAX_CLAIM_REFS,
  MAX_CLAIM_REF_CHARS,
  MAX_CLAIM_SUMMARY_CHARS,
  MAX_CLAIM_WHEN,
  PROMISE_PHRASES,
  THREAT_TERMS,
  UNREASONABLE_DEMAND_TERMS,
  buildClaimSnapshot,
  claimBreakNote,
  claimHandoff,
  claimLevel,
  claimLevelReasons,
  claimRefs,
  claimWhen,
  draftClaimReply,
  isClaimChannel,
  isClaimLevel,
  maskHarshWords,
  promiseCheckNote,
  promiseFindings,
  readClaimSignals,
  triageClaim,
  type ClaimSignals,
  type ClaimTriage,
} from '../claimShield';

const ZERO: ClaimSignals = {
  abusive: 0, threat: 0, demand: 0, exposure: 0, boss: 0, staff: 0, restraint: 0, discrimination: 0, outside: 0, selfHarm: 0,
};
const t = (body: string): ClaimTriage => triageClaim({ channel: 'mail', body });

describe('入口 (triageClaim)', () => {
  it('窓口が表に無い・文が空・長すぎるときは、直す手を添えて断る', () => {
    expect(() => triageClaim({ channel: 'fax', body: 'x' })).toThrow(new Error('窓口を選んでください。'));
    expect(() => triageClaim({ channel: 'mail', body: '   ' })).toThrow(new Error('クレームの文を貼り付けてください。'));
    expect(() => triageClaim({ channel: 'mail', body: 42 })).toThrow(new Error('クレームの文を貼り付けてください。'));
    expect(() => triageClaim({ channel: 'mail', body: 'あ'.repeat(MAX_CLAIM_BODY_CHARS + 1) })).toThrow(
      new Error(`文は ${MAX_CLAIM_BODY_CHARS} 文字までです。長いときは分けて貼り付けてください。`),
    );
  });

  it('天井ちょうどは通る (絵文字は 1 字と数える)', () => {
    expect(t('あ'.repeat(MAX_CLAIM_BODY_CHARS)).level).toBe('normal');
    expect(t('😀'.repeat(MAX_CLAIM_BODY_CHARS)).level).toBe('normal');
  });

  it('窓口と判定の表と述語', () => {
    expect(CLAIM_CHANNELS.map((c) => CLAIM_CHANNEL_LABEL[c])).toEqual([
      'メール', 'ウェブのフォーム', 'チャット・ライン', 'エスエヌエス (SNS)', '電話 (文字起こし)',
    ]);
    expect(CLAIM_LEVELS.map((l) => CLAIM_LEVEL_LABEL[l])).toEqual(['通常', '要注意', 'カスハラの疑い']);
    for (const c of CLAIM_CHANNELS) expect(isClaimChannel(c)).toBe(true);
    for (const l of CLAIM_LEVELS) expect(isClaimLevel(l)).toBe(true);
    expect(isClaimChannel('fax')).toBe(false);
    expect(isClaimLevel('high')).toBe(false);
    expect(t('a').channel).toBe('mail');
    expect(triageClaim({ channel: 'phone', body: 'a' }).channel).toBe('phone');
  });

  it('全角の英数字は NFKC でそろえて読む', () => {
    const r = t('ＳＮＳに晒してやる');
    expect(r.signals.exposure).toBe(1);
    expect(r.level).toBe('caution');
    expect(r.masked).toBe('SNSに晒してやる');
  });
});

describe('兆しと判定', () => {
  it('脅しは 1 つでカスハラの疑い・身の危険の兆しを数える', () => {
    const r = t('殺すぞ。覚えてろ。');
    expect(r.signals).toEqual({ ...ZERO, threat: 2 });
    expect(r.level).toBe('harassment');
    expect(r.reasons).toEqual(['脅しの言葉 2 件']);
  });

  it('同じ所を 2 度数えない (「殺すぞ」を「殺す」と重ねない・暴言は脅しを消した残りで数える)', () => {
    expect(readClaimSignals('殺すぞ')).toEqual({ ...ZERO, threat: 1 });
    expect(readClaimSignals('殺すぞ殺すぞ')).toEqual({ ...ZERO, threat: 2 });
    // 「ぶっ殺してやる」は「殺してやる」(長い語) を先に取るので、「ぶっ殺」と重ねて 2 件にしない。
    expect(readClaimSignals('ぶっ殺してやる')).toEqual({ ...ZERO, threat: 1 });
    expect(readClaimSignals('ふざけんなバカ')).toEqual({ ...ZERO, abusive: 2 });
  });

  it('不当な要求は 1 つでカスハラの疑い', () => {
    const r = t('土下座しろ');
    expect(r.signals).toEqual({ ...ZERO, demand: 1 });
    expect(r.level).toBe('harassment');
    expect(r.reasons).toEqual(['不当な要求 1 件']);
  });

  it('暴言は境目の数でカスハラの疑いへ上がる', () => {
    expect(HARASSMENT_ABUSIVE_COUNT).toBe(3);
    expect(claimLevel({ ...ZERO, abusive: HARASSMENT_ABUSIVE_COUNT - 1 })).toBe('caution');
    expect(claimLevel({ ...ZERO, abusive: HARASSMENT_ABUSIVE_COUNT })).toBe('harassment');
    expect(t('バカ。アホ。クズ。').level).toBe('harassment');
    expect(t('バカ。アホ。').level).toBe('caution');
  });

  it('晒すほのめかしと責任者の求めは要注意・暴言と重なればカスハラの疑い', () => {
    expect(claimLevel({ ...ZERO, exposure: 1 })).toBe('caution');
    expect(claimLevel({ ...ZERO, boss: 1 })).toBe('caution');
    expect(claimLevel({ ...ZERO, abusive: 1 })).toBe('caution');
    expect(claimLevel({ ...ZERO, exposure: 1, abusive: 1 })).toBe('harassment');
    expect(claimLevel({ ...ZERO, boss: 1, abusive: 1 })).toBe('caution');
    expect(claimLevel(ZERO)).toBe('normal');
    expect(claimLevel({ ...ZERO, threat: 1 })).toBe('harassment');
    expect(claimLevel({ ...ZERO, demand: 1 })).toBe('harassment');
  });

  it('理由は兆しの順に件数つきで述べる', () => {
    expect(claimLevelReasons({
      abusive: 2, threat: 1, demand: 3, exposure: 4, boss: 5, staff: 6, restraint: 7, discrimination: 8, outside: 9, selfHarm: 10,
    })).toEqual([
      '脅しの言葉 1 件',
      '従業員個人への攻撃 6 件',
      '長時間の拘束・居座り 7 件',
      '差別の言葉 8 件',
      '不当な要求 3 件',
      '暴言 2 件',
      'SNS などで晒すことのほのめかし 4 件',
      '責任者・社長の対応の求め 5 件',
    ]);
    expect(claimLevelReasons(ZERO)).toEqual([]);
  });

  it('★ 正当な苦情の言葉は兆しにならない (他の語の一部になる短い語を表に入れていない)', () => {
    // 標本は「短い語なら当たってしまう」綴りを持つ: カスタマー (カス)・ばかり (ばか)・ピンボケ (ボケ)・ゴミ (ゴミ)。
    const legit = 'カスタマーセンターに電話したばかりです。写真がピンボケでした。商品にゴミが入っていました。';
    const r = t(legit);
    expect(r.signals).toEqual(ZERO);
    expect(r.level).toBe('normal');
    expect(r.masked).toBe(legit);
    // 針は生きている: 表の語そのものなら当たる。
    expect(t('バカ').signals.abusive).toBe(1);
  });

  it('表の語はどれも単独で兆しになり、伏せる表の語は伏せられる', () => {
    for (const w of ABUSIVE_TERMS) {
      expect(readClaimSignals(w).abusive + readClaimSignals(w).threat, w).toBeGreaterThan(0);
      expect(maskHarshWords(w), w).toBe(MASK_MARK);
    }
    for (const w of THREAT_TERMS) {
      expect(readClaimSignals(w).threat, w).toBeGreaterThan(0);
      expect(maskHarshWords(w), w).toBe(MASK_MARK);
    }
    for (const w of UNREASONABLE_DEMAND_TERMS) expect(readClaimSignals(w).demand, w).toBeGreaterThan(0);
    for (const w of EXPOSURE_TERMS) expect(readClaimSignals(w).exposure, w).toBeGreaterThan(0);
    for (const w of BOSS_DEMAND_TERMS) expect(readClaimSignals(w).boss, w).toBeGreaterThan(0);
  });

  it('不当な要求・晒す・責任者の求めは事実として伏せずに残す', () => {
    expect(maskHarshWords('土下座しろ。SNSに晒すぞ。社長を出せ。')).toBe('土下座しろ。SNSに晒すぞ。社長を出せ。');
    expect(maskHarshWords('殺すぞバカ')).toBe(`${MASK_MARK}${MASK_MARK}`);
  });
});

describe('事実の取り出し', () => {
  it('いつ: 出た順・重複なし・上限つき', () => {
    expect(claimWhen('昨日の15時30分、2026年12月3日と12月4日と2026/12/5、今日も昨日も')).toEqual([
      '昨日', '15時30分', '2026年12月3日', '12月4日', '2026/12/5',
    ]);
    expect(MAX_CLAIM_WHEN).toBe(5);
    expect(claimWhen('今朝 本日 先週 先月 さっき おととい')).toHaveLength(MAX_CLAIM_WHEN);
    expect(claimWhen('9時')).toEqual(['9時']);
    expect(claimWhen('2026-12-08')).toEqual(['2026-12-08']);
    expect(claimWhen('特になし')).toEqual([]);
  });

  it('番号: 決まった前置きか # の後ろ・重複なし・上限つき', () => {
    expect(claimRefs('注文番号: A-123 と 受付番号 B456、#98765、注文番号 A-123')).toEqual(['A-123', 'B456', '98765']);
    expect(MAX_CLAIM_REFS).toBe(3);
    expect(claimRefs('#1111 #2222 #3333 #4444')).toEqual(['1111', '2222', '3333']);
    expect(claimRefs('オーダー番号：X99 伝票番号#Z00 お問い合わせ番号 Q-1 注文No.N5')).toEqual(['X99', 'Z00', 'Q-1']);
    expect(claimRefs('番号は 12 です #12')).toEqual([]);
    // 天井より長い番号は天井の長さで切って拾う (それ以上は番号として読まない)。
    expect(claimRefs(`注文番号 ${'A'.repeat(MAX_CLAIM_REF_CHARS + 5)}`)).toEqual(['A'.repeat(MAX_CLAIM_REF_CHARS)]);
  });

  it('何が・何を求めているかを語の表で拾う', () => {
    const r = t('商品が壊れて届かない。請求も二重。予約もできない。店員の態度も悪い。返金・交換・謝罪・説明・再送・補償・連絡を求めます');
    expect(r.problems).toEqual([...CLAIM_PROBLEMS]);
    expect(r.demands).toEqual([...CLAIM_DEMANDS]);
  });

  it('伏せた文面は空白を 1 つにそろえ、天井で切ったことを … で述べる', () => {
    expect(t('a\n\n  b').masked).toBe('a b');
    const long = t('あ'.repeat(MAX_CLAIM_SUMMARY_CHARS + 10)).masked;
    expect(long).toBe(`${'あ'.repeat(MAX_CLAIM_SUMMARY_CHARS)}…`);
  });
});

describe('引き継ぎの判断', () => {
  it('返金・交換・補償の求めは人へ引き継ぐ', () => {
    expect(t('配送が遅れた。返金して').escalateReasons).toEqual(['返金の求め (判断は人がする)']);
    expect(t('配送が遅れた。交換して').escalateReasons).toEqual(['交換の求め (判断は人がする)']);
    expect(t('配送が遅れた。弁償して').escalateReasons).toEqual(['補償・賠償の求め (判断は人がする)']);
  });

  it('カスハラの疑い・責任者の求め・型に当てはまらない内容も引き継ぐ', () => {
    expect(t('配送が遅れた。土下座しろ').escalateReasons).toEqual(['カスハラの疑い (一人で対応しない)']);
    expect(t('配送が遅れた。責任者を出せ').escalateReasons).toEqual(['責任者の対応の求め']);
    expect(t('こんにちは').escalateReasons).toEqual(['内容が決まった型に当てはまらない']);
  });

  it('定型の範囲 (型に当てはまり、人の判断が要る求めが無い) なら引き継がない', () => {
    const r = t('配送が遅れています。説明してください');
    expect(r.escalate).toBe(false);
    expect(r.escalateReasons).toEqual([]);
  });
});

describe('下書き', () => {
  it('★ カスハラの疑いのときは一次回答を作らない (警告と打ち切りの文を使う)', () => {
    expect(draftClaimReply(t('殺すぞ'))).toBeNull();
    expect(CLAIM_WARNING_DRAFT).toContain('これ以上のご対応を控えさせていただきます');
    expect(CLAIM_END_DRAFT).toContain('やり取りの内容は記録しております');
  });

  it('★ どの組み合わせの下書きにも約束の言葉が入らない', () => {
    // 母集団: 何が (5 種) の全部分集合 × 求めの有無 × 番号の有無。
    const problemWords = ['届かない', '壊れ', '態度', '請求', '予約'];
    let checked = 0;
    for (let mask = 0; mask < 1 << problemWords.length; mask++) {
      const parts = problemWords.filter((_, i) => mask & (1 << i));
      for (const tail of ['', '返金して', '説明して']) {
        for (const ref of ['', '注文番号 A-1 ']) {
          const reply = draftClaimReply(t(`${ref}${parts.join('。')}。${tail}`));
          expect(reply).not.toBeNull();
          expect(promiseFindings(reply ?? ''), reply ?? '').toEqual([]);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(32 * 6);
    // 警告と打ち切りの文も同じ表を通らない。
    expect(promiseFindings(CLAIM_WARNING_DRAFT)).toEqual([]);
    expect(promiseFindings(CLAIM_END_DRAFT)).toEqual([]);
    // 針は生きている: 約束の言葉を足せば当たる。
    expect(promiseFindings(`${draftClaimReply(t('配送が遅れた')) ?? ''}全額返金です`)).toEqual(['全額返金']);
  });

  it('一次回答の下書きは、拾った番号・何が・求めに合わせて組む', () => {
    expect(draftClaimReply(t('注文番号 A-1 の商品が届かない。返金して'))).toBe([
      '【お客さまのお名前】様',
      '',
      'この度は、ご不便とご不快な思いをおかけし、誠に申し訳ございません。',
      'いただいた内容を拝見し、重く受け止めております。',
      '確認のため、番号「A-1」の件として承りました。',
      'ご注文の商品の配送状況を確認いたします。',
      'ご要望へのお答えは、担当者が確認のうえ、改めてご連絡いたします。',
      '',
      '【会社名・担当窓口】',
    ].join('\n'));
    expect(draftClaimReply(t('ごあいさつ'))).toBe([
      '【お客さまのお名前】様',
      '',
      'この度は、ご不便とご不快な思いをおかけし、誠に申し訳ございません。',
      'いただいた内容を拝見し、重く受け止めております。',
      'いただいた内容を確認いたします。',
      '確認のうえ、【〇日以内】に【担当者】よりご連絡いたします。',
      '',
      '【会社名・担当窓口】',
    ].join('\n'));
    const many = draftClaimReply(t('壊れた。態度も悪い。請求も変。予約も取れない。')) ?? '';
    expect(many).toContain('【商品の写真】');
    expect(many).toContain('従業員の対応につきまして、事実を確認いたします。');
    expect(many).toContain('ご請求の内容を確認いたします。');
    expect(many).toContain('お手続きの状況を確認いたします。');
  });

  it('引き継ぎの文は判定・事実・理由・伏せた文面を並べる', () => {
    expect(claimHandoff(t('昨日届いた商品が壊れていた。注文番号 Z-9。交換して。バカ'))).toBe([
      '【クレーム引き継ぎ】',
      '判定: 要注意 (暴言 1 件)',
      '窓口: メール',
      'いつ: 昨日',
      '何が: 商品の状態',
      '求め: 交換',
      '番号: Z-9',
      '引き継ぐ理由: 交換の求め (判断は人がする)',
      '決める人: 【責任者の名前】',
      'お客さまへの返事の期限: 【YYYY-MM-DD】',
      '文面 (強い言葉は伏せてあります):',
      `昨日届いた商品が壊れていた。注文番号 Z-9。交換して。${MASK_MARK}`,
    ].join('\n'));
    const plain = claimHandoff(t('説明して'));
    expect(plain).toContain('判定: 通常\n');
    expect(plain).toContain('いつ: (読み取れませんでした)');
    expect(plain).toContain('引き継ぐ理由: 内容が決まった型に当てはまらない');
    expect(claimHandoff(t('配送が遅れた。説明して'))).toContain('引き継ぐ理由: なし (定型の一次回答で足りる見込み)');
  });
});

describe('送る前の確認', () => {
  it('約束の言葉を出た順に、重ならない長い語で挙げる', () => {
    expect(promiseFindings('必ず交換いたします。全額返金させていただきます。')).toEqual(['必ず', '交換いたします', '返金させていただきます']);
    expect(promiseFindings('確認いたします。ご案内いたします。')).toEqual([]);
    // 「返金いたします」は「全額返金」と重なっても、それぞれ別の約束として挙げる。
    expect(promiseFindings('全額返金。返金いたします')).toEqual(['全額返金', '返金いたします']);
  });

  it('表のどの語も単独で当たる', () => {
    for (const p of PROMISE_PHRASES) expect(promiseFindings(p).length, p).toBeGreaterThan(0);
  });

  it('答えの文は空・約束なし・約束ありで言い分ける', () => {
    expect(promiseCheckNote('  ')).toBe('確認したい返信の文を貼り付けてください。');
    expect(promiseCheckNote('確認いたします')).toBe(
      '約束になる言葉は見つかりませんでした。内容と【 】の書き換えを、ご自身でもう一度確かめてから送ってください。',
    );
    expect(promiseCheckNote('補償いたします。必ず')).toBe(
      '約束になる言葉が 2 件あります: 「補償いたします」「必ず」。返金・補償・交換などは、責任者が決めてから書いてください。',
    );
  });
});

describe('画面の土台', () => {
  it('窓口と判定の段の見出しだけを持つ (人の文を持たない)', () => {
    const s = buildClaimSnapshot();
    expect(Object.keys(s)).toEqual(['channels', 'levels', 'ownerNote']);
    expect(s.channels).toEqual(CLAIM_CHANNELS.map((id) => ({ id, label: CLAIM_CHANNEL_LABEL[id] })));
    expect(s.levels).toEqual(CLAIM_LEVELS.map((id) => ({ id, label: CLAIM_LEVEL_LABEL[id] })));
    expect(s.ownerNote).toBe(CLAIM_OWNER_NOTE);
    expect(CLAIM_OWNER_NOTE).toContain('返金・補償・交換などの判断は必ず人がします');
  });
});

/**
 * ★ モジュールの直下の値 (語の表・ラベル・注記・下書き・正規表現・下書きの行) を、読み直して全部主張する。
 *
 * 変異検査は変異体を検査ファイルの `beforeAll` でしか有効にしないので、読み込みの時点で評価した直下の値には
 * 届かない (パス 502)。2026-12-09 の初回の測定で、この判定の生存 269 件のほとんどがその形だった。
 * `rereadModule` で読み直した物を使い、`it` の中で値と振る舞いを主張する (パス 495 の規則 —— 読み直すなら、
 * 直下の値を全部主張する)。値は写しを書かず snapshot で留める (変えたなら差分を目で確かめて更新する)。
 */
describe('★ 読み直しても同じ答え (直下の値をすべて主張する)', () => {
  const reread = () => rereadModule<typeof import('../claimShield')>(import.meta.url, '../claimShield');

  it('関数でない export (表・ラベル・注記・下書き・天井) は記録した値のまま', async () => {
    const m = await reread();
    const values = Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v !== 'function'));
    expect(values).toMatchSnapshot();
  });

  /** 型ごと・求めごと・強い言葉・番号・日時の形を 1 つずつ含む標本 (下書きと引き継ぎの全ての枝を通す)。 */
  const SAMPLES: readonly { channel: string; body: string }[] = [
    { channel: 'mail', body: '注文番号: AB-1234 の商品がまだ届かない。2026年12月15日に注文した。いつ届くのか説明してほしい。' },
    { channel: 'form', body: '届いた商品が破損していました。交換してください。受付番号 98765、12月3日 14時30分に受け取りました。' },
    { channel: 'chat', body: '店員の態度が失礼だった。謝罪してほしい。昨日の9時ごろです。' },
    { channel: 'sns', body: '料金が二重に請求されている。返金しろ。#55501 と #55502 と #55503 と #55504 です。2026/1/5 の分。' },
    { channel: 'phone', body: '予約をキャンセルしたのに手続きが終わっていない。折り返し連絡がほしい。補償も考えてほしい。' },
    { channel: 'mail', body: 'バカ、無能、役立たず。お前の会社はクズだ。' },
    { channel: 'mail', body: '殺すぞ。家まで行く。土下座しろ。誠意を見せろ。' },
    { channel: 'mail', body: '対応が悪い。SNSに晒してやる。ふざけるな。' },
    { channel: 'mail', body: '社長を出せ。上の人を出せ。' },
    { channel: 'mail', body: 'こんにちは。少し聞きたいことがあります。' },
    { channel: 'mail', body: 'バ死ねカと言われた (脅しの語を消した残りで暴言を数え直さない)。再送してください。' },
    { channel: 'mail', body: '2026年12月15日、2026-12-16、12月17日、12月18日、10時5分、23時、今日 の件。注文No.ZZ-0001。' },
  ];

  it('標本ごとの整理・下書き・引き継ぎ・約束の確認は記録した値のまま', async () => {
    const m = await reread();
    const out = SAMPLES.map(({ channel, body }) => {
      const t = m.triageClaim({ channel, body });
      const draft = m.draftClaimReply(t);
      return { t, draft, handoff: m.claimHandoff(t), check: m.promiseCheckNote(draft ?? '') };
    });
    expect(out).toMatchSnapshot();
  });

  it('伏せ字・約束の言葉・日時・番号の読み取りは記録した値のまま', async () => {
    const m = await reread();
    expect({
      masked: m.maskHarshWords('殺すぞ、殺してやる、てめえ、テメェ、ぶっ殺す、夜道に気をつけろ'),
      promises: m.promiseFindings('全額返金いたします。必ず交換します。責任を持って補償いたします。'),
      when: m.claimWhen('2026年1月2日 2026/03/04 5月6日 7時 8時9分 10時11分 12月13日 昨日'),
      refs: m.claimRefs('注文番号AB12 オーダー番号: CD-34 伝票番号 #EF56 お問い合わせ番号 GH78'),
      snapshot: m.buildClaimSnapshot(),
    }).toMatchSnapshot();
  });
});

describe('討論会の合意 (受付の文・引き継ぎの欄・休憩)', () => {
  it('受け付けたことを伝える文は、約束の言葉を 1 つも含まない', () => {
    expect(promiseFindings(CLAIM_ACK_DRAFT)).toEqual([]);
    expect(CLAIM_ACK_DRAFT).toContain('【会社名・担当窓口】');
  });

  it('休憩の案内は、しきい値を超えたときだけ件数を言う', () => {
    expect(claimBreakNote(0)).toBeNull();
    expect(claimBreakNote(CLAIM_BREAK_THRESHOLD)).toBeNull();
    expect(claimBreakNote(CLAIM_BREAK_THRESHOLD + 1)).toBe(
      `今日のカスハラの疑いは ${CLAIM_BREAK_THRESHOLD + 1} 件です。一人で受け続けず、休憩をとって、対応を交代してください。`,
    );
  });

  it('引き継ぎの文は、決める人と返事の期限を【 】で空けておく (窓口は約束しない)', () => {
    const h = claimHandoff(t('交換してください'));
    expect(h).toContain(`\n${CLAIM_HANDOFF_DECIDER_LINE}\n${CLAIM_HANDOFF_DUE_LINE}\n`);
    expect(promiseFindings(h)).toEqual([]);
  });
});
