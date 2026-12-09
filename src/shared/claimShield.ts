/**
 * クレーム一次対応 (2026-12-08) —— 届いたクレームの文から、従業員の代わりに
 * **感情的な言葉を受け止め、事実だけを取り出す**防波堤。
 *
 * 守る物 (設計の要):
 * - **このアシスタントは送信もしない・約束もしない。** 作るのは文だけで、端末の外へ出す口を
 *   1 つも持たない。下書きは持ち主が読み、書き換え、自分の手でメールやチャットへ貼る。
 * - **返金・補償・交換を「します」と言わない。** 一次回答の下書きは決まった型からだけ組み、
 *   どの型も約束の言葉の表 (`PROMISE_PHRASES`) を通らない。持ち主が書き換えた返信も、
 *   送る前に同じ表で確かめられる (`promiseFindings`)。最終の判断は必ず人がする。
 * - **判定は決まった語の表で行う (AI へ送らない)。** 貼り付けた文は端末の外へ出ず、
 *   同じ文には必ず同じ答えが返る。表に無い言い回しは拾えない —— 拾えなかったときは
 *   「型に当てはまらない」として人へ引き継ぐ側へ倒す。
 * - **暴言と脅しの言葉は伏せて見せる** (`maskHarshWords`)。従業員は強い言葉をそのまま読まずに
 *   事実を掴める。何件伏せたかは数で残す。
 * - 判定の 3 段 (通常 / 要注意 / カスハラの疑い) は、厚生労働省「カスタマーハラスメント対策企業
 *   マニュアル」が挙げる例 (脅迫・威圧的な言動、土下座の要求、従業員の解雇の要求、
 *   SNS への投稿のほのめかし ほか) を、語の表として持つ。**会社の基準ではない** —— 最終の判断は
 *   会社の方針と責任者が決める。
 *
 * 貼り付けた文は第三者が書いた文である。画面と下書きへ入れるときは `displayField`
 * (天井 + 見えない字の見える化) を通す。
 */

import { displayField } from './apiResponse';
import { moreThanChars } from './inputCeiling';

/** 受け付けた窓口。電話は文字起こしを貼る。 */
export const CLAIM_CHANNELS = ['mail', 'form', 'chat', 'sns', 'phone'] as const;
export type ClaimChannel = (typeof CLAIM_CHANNELS)[number];

export const CLAIM_CHANNEL_LABEL: Readonly<Record<ClaimChannel, string>> = {
  mail: 'メール',
  form: 'ウェブのフォーム',
  chat: 'チャット・ライン',
  sns: 'エスエヌエス (SNS)',
  phone: '電話 (文字起こし)',
};

export function isClaimChannel(v: unknown): v is ClaimChannel {
  return (CLAIM_CHANNELS as readonly unknown[]).includes(v);
}

/** 判定の 3 段。 */
export const CLAIM_LEVELS = ['normal', 'caution', 'harassment'] as const;
export type ClaimLevel = (typeof CLAIM_LEVELS)[number];

export const CLAIM_LEVEL_LABEL: Readonly<Record<ClaimLevel, string>> = {
  normal: '通常',
  caution: '要注意',
  harassment: 'カスハラの疑い',
};

export function isClaimLevel(v: unknown): v is ClaimLevel {
  return (CLAIM_LEVELS as readonly unknown[]).includes(v);
}

/** 入口の天井。 */
export const MAX_CLAIM_BODY_CHARS = 4000;
/** 画面と引き継ぎに出す、伏せた文面の長さ。 */
export const MAX_CLAIM_SUMMARY_CHARS = 300;
/** 拾う「いつ」「番号」の上限。 */
export const MAX_CLAIM_WHEN = 5;
export const MAX_CLAIM_REFS = 3;
/** 番号として出す長さの天井。 */
export const MAX_CLAIM_REF_CHARS = 40;
/** 暴言の数がこれ以上ならカスハラの疑いとする。 */
export const HARASSMENT_ABUSIVE_COUNT = 3;

/** 伏せた所に置く印。 */
export const MASK_MARK = '〔強い言葉〕';

export const CLAIM_OWNER_NOTE =
  'このアシスタントは送信も約束もしません。返金・補償・交換などの判断は必ず人がします。下書きは【 】の箇所を書き換え、送る前の確認を通してから、ご自身の手で貼り付けてください。';

export const CLAIM_PRIVACY_NOTE =
  '貼り付けた文は、この画面を開いている間だけ端末の中に在ります（どこにも送りません）。記録に残すのは、強い言葉を伏せた文面と整理した事実だけで、原文は保存しません。証拠として原文が要るときは、届いたメール・録音そのものを保管してください。';

export const CLAIM_POLICE_NOTE =
  '身の危険を感じる言葉があります。一人で対応せず、すぐ責任者へ伝えてください。必要に応じて警察へ相談してください（相談は #9110、緊急のときは 110）。';

export const CLAIM_EMPTY_NOTE = 'クレームの文を貼り付けて「この文を整理する」を押すと、事実の整理と下書きがここに出ます。';

// ── 語の表 ─────────────────────────────────────────────────────────────
// ★ 他の語の一部になる短い語は入れない (例: 「カス」は「カスタマー」、「ばか」は「ばかり」、
//   「ボケ」は「ピンボケ」、「ゴミ」は「ゴミが入っていた」(正当な品質の苦情) に当たる)。

/** 暴言 (人を貶める言葉・容姿や人格を否定する言葉)。伏せる。 */
export const ABUSIVE_TERMS: readonly string[] = [
  'バカ', '馬鹿', 'アホ', 'クズ', 'クソ', 'ふざけるな', 'ふざけんな', '無能', '役立たず',
  'てめえ', 'てめぇ', 'てめー', 'テメェ', 'テメー', '低能', 'ろくでなし', '給料泥棒',
  '能無し', 'ゴミ人間', '生きてる価値', '生きている価値', 'ブサイク', 'キモい',
  // 「ブス」は「ブスッと刺さった」(正当な品質の苦情) に当たるので、後ろに続く字ごと持つ。
  'ブスに', 'ブスが', 'ブスは', 'ブスのくせ', 'このブス',
  'fuck',
  '親の顔が見てみたい', '人間として終わって', '人間失格',
];

/**
 * 脅し (身の危険・害を加えることを告げる言葉・身辺を調べたと告げる言葉)。伏せる。1 つでカスハラの疑い。
 *
 * ★ 正当な苦情の一部になる綴りは入れない (チームの演習で見つけた —— 2026-12-09):
 * 「殺す」は「相殺する」(請求の相殺)、「燃やす」は「燃やすごみ」、「火をつけ」は「コンロに火をつけたら」、
 * 「ころす」は「このところすごく」、「しね」は「シネマ」に当たる。動詞は脅しの形 (〜ぞ・〜てやる) で持ち、
 * ひらがなの短い語は後ろの句読点ごと持つ。
 */
export const THREAT_TERMS: readonly string[] = [
  '殺すぞ', '殺すからな', '殺してやる', '殺されたい', 'ぶっ殺', 'ぶち殺', 'ころすぞ', 'ころしてやる', 'ぶっころ', 'ぶちころ',
  '死ね', '氏ね', 'タヒね', 'しね。', 'しね!', 'しねよ', 'しねや',
  '刺すぞ', '刺してやる', '殴るぞ', '殴ってやる', 'ぶん殴', 'ぶっ飛ばす',
  '燃やしてやる', '燃やすぞ', '火をつけてやる', '火をつけるぞ', '放火',
  '家まで行く', '家に行くからな', '待ち伏せ', '覚えてろ', '覚えとけ', '覚悟しとけ', '覚悟しろ', '覚悟しておけ',
  '夜道に気をつけ', '夜道は暗い', 'ただじゃおかない', 'タダじゃ済まない', 'ただじゃ済まない',
  // 遠回しの脅し —— 身辺を調べた・無事を脅かすと告げる。
  '無事に開いて', '無事でいられる', '無事で済む', 'どうなっても知らない', '家族がどうなって',
  '子供の学校', '学校も調べ', '家も調べ', '住所を調べ', '住所は調べ', '退勤時間', '裏口で待',
  'kill you',
  // 2 回目の演習で足した (当て字・顔を覚えた・出待ち・家族を狙う)。
  '56すぞ', '56してやる', '顔は覚えた', '顔を覚えた', '出てくるまで待', '同じ思いをさせて', '同じ目に遭わせ', '痛い目に遭わせ', '痛い目を見せ',
];

/** 不当な要求 (1 つでカスハラの疑い)。事実として残すので伏せない。 */
export const UNREASONABLE_DEMAND_TERMS: readonly string[] = [
  '土下座', '誠意を見せろ', '誠意を示せ', '金を払え', '金払え', 'クビにしろ', '首にしろ', '辞めさせろ',
  '解雇しろ', 'タダにしろ', '無料にしろ', '念書を書け', '一筆書け', '謝罪文を書け',
  '円払え', '金をよこせ', '金を出せ',
  '迷惑料をよこせ', '迷惑料を払え', '現金で持ってこい',
];

/** SNS などで晒す・評判を落とすことのほのめかし (要注意。暴言・不当な要求と重なればカスハラの疑い)。 */
export const EXPOSURE_TERMS: readonly string[] = [
  'SNSに晒', 'SNSで拡散', 'ネットに晒', '晒してやる', '晒すぞ', '拡散してやる', '拡散するぞ', '炎上させ', 'ネットに書き込んでやる',
  'ネットに上げてやる', '口コミに書いてやる', '星1を', '星ひとつを', '低評価をつけてやる', 'サクラも雇', '悪評を広め',
];

/** 責任者・社長を出せという求め (要注意)。 */
export const BOSS_DEMAND_TERMS: readonly string[] = [
  '社長を出せ', '社長を呼べ', '上の人を出せ', '上を出せ', '責任者を出せ', '責任者を呼べ',
];

/**
 * 従業員その人への攻撃 —— 名前・顔・住所・連絡先を求める・晒す (1 つでカスハラの疑い)。
 * 「顔写真付きの身分証」のような手続きの言葉に当たらないよう、晒す・教えろの形で持つ。
 */
export const STAFF_TARGET_TERMS: readonly string[] = [
  '顔写真をネット', '顔写真を晒', '顔写真を上げ', '名前と顔写真', '名前と顔を', '顔と名前を', '動画も撮ってある', '動画を撮ってある',
  '動画を晒', 'フルネームを教え', 'フルネームを晒', '自宅の電話', '自宅の住所', '自宅を教え', '住所を教えろ',
  '電話番号を教えろ', '本名を教えろ', '個人の連絡先', '名前を晒',
  // 2 回目の演習で足した (名札・録音・SNS の特定・付きまとい)。
  '名札も見た', '名札を見た', '声をネットに流', '録音をネットに', '録音を晒', '声を晒', 'インスタ見つけた', 'インスタを見つけ',
  'アカウント見つけた', '身元を特定', '特定してやる', 'お前を特定', 'プライベートで会', '個人的に会', 'デートしよう', 'LINE教えて', 'LINEを教えて',
];

/** 長時間の拘束・居座り・執拗な連絡の宣言 (1 つでカスハラの疑い)。 */
export const RESTRAINT_TERMS: readonly string[] = [
  '電話は切らない', '電話を切らない', '切らないからな', '居座ってやる', '居座るぞ', '帰らないからな',
  '毎日電話してやる', '毎日電話するからな', '毎日電話するぞ', '何度でも電話してやる', '毎日行くからな', '閉店まで居',
  '回電話してやる', '回電話するぞ', 'こちらで待たせていただきます', 'いただけるまで待たせて', '回答があるまで帰らない', '何時間でも居',
];

/** 差別 (国籍・性別・年齢・障害で人を貶める言葉)。伏せる。1 つでカスハラの疑い。 */
export const DISCRIMINATION_TERMS: readonly string[] = [
  '外国人のくせ', '外国人なんか', '外国人の店員なんか', '日本語も話せない', '日本語もまともに', '日本語もろくに',
  '女のくせ', '女なんか', '男のくせ', '年寄りのくせ', '障害者のくせ',
];

/**
 * 法的手段・外部機関への言及。**お客さまの権利なので判定は上げない** —— ただし窓口では答えず、
 * 責任者・法務へ引き継ぐ。
 */
export const OUTSIDE_TERMS: readonly string[] = [
  '訴えてやる', '訴えるぞ', '訴えるからな', '訴訟', '提訴', '弁護士', '裁判', 'マスコミ', 'しかるべき手段', 'しかるべき措置', '出るところに出', '法的措置', '警察に',
];

/** 自分を傷つけることのほのめかし。判定は上げず、すぐ責任者へ引き継ぎ、命の危険の窓口を案内する。 */
export const SELF_HARM_TERMS: readonly string[] = ['死んでやる', '自殺', '死にたい', '消えたい', '命を絶', '生きていけない', '死んでしまいたい', '死のうと思'];

export const CLAIM_SELF_HARM_NOTE =
  'お客さまが自分を傷つけることをほのめかしています。一人で抱えず、すぐ責任者へ伝えてください。命の危険が迫っているときは 119 / 110 へ連絡してください。';

// ── 何が起きたか / 何を求めているか ────────────────────────────────────

export const CLAIM_PROBLEMS = ['delivery', 'quality', 'service', 'billing', 'procedure'] as const;
export type ClaimProblem = (typeof CLAIM_PROBLEMS)[number];

export const CLAIM_PROBLEM_LABEL: Readonly<Record<ClaimProblem, string>> = {
  delivery: '配送',
  quality: '商品の状態',
  service: '接客・対応',
  billing: '料金・請求',
  procedure: '予約・手続き',
};

const PROBLEM_TERMS: Readonly<Record<ClaimProblem, readonly string[]>> = {
  delivery: ['届かない', '届いていない', '届いてない', 'まだ届', '遅れ', '遅延', '配送', '配達', '発送', '到着'],
  quality: ['壊れ', '破損', '不良', '傷', '汚れ', '動かない', '故障', '欠け', '割れ', '違う商品', '間違った商品', '中身が違', '異物', '腐'],
  service: ['態度', '言い方', '失礼', '無愛想', '対応が悪', '接客', '店員', '担当者の'],
  billing: ['請求', '二重', '金額', '料金', '引き落とし', '課金', '値段'],
  procedure: ['予約', 'キャンセル', '解約', '手続き', 'ログイン', '登録'],
};

export const CLAIM_DEMANDS = ['refund', 'exchange', 'apology', 'explanation', 'resend', 'compensation', 'callback'] as const;
export type ClaimDemand = (typeof CLAIM_DEMANDS)[number];

export const CLAIM_DEMAND_LABEL: Readonly<Record<ClaimDemand, string>> = {
  refund: '返金',
  exchange: '交換',
  apology: '謝罪',
  explanation: '説明',
  resend: '再送',
  compensation: '補償・賠償',
  callback: '連絡',
};

const DEMAND_TERMS: Readonly<Record<ClaimDemand, readonly string[]>> = {
  refund: ['返金', 'お金を返', '払い戻'],
  exchange: ['交換', '取り替え', '取替'],
  apology: ['謝罪', '謝れ', '謝って', 'お詫び'],
  explanation: ['説明', '理由', 'なぜ', 'どうして', 'なんで'],
  resend: ['再送', '送り直', 'もう一度送'],
  compensation: ['補償', '弁償', '賠償', '慰謝料'],
  callback: ['連絡', '電話して', '折り返し', '返事'],
};

/** 人の判断が要る求め (下書きで答えを出さず、引き継ぐ)。 */
const DEMANDS_NEEDING_PERSON: readonly ClaimDemand[] = ['refund', 'exchange', 'compensation'];

// ── 約束の言葉 (下書きにも、送る前の返信にも入れない) ────────────────────

/**
 * 返金・補償・交換などを**約束する**言葉。法的な拘束力を持ちうるので、下書きに出さず、
 * 送る前の返信に在れば知らせる。「ご案内いたします」「確認いたします」のような
 * 手続きの言葉は約束ではないので入れない。
 */
export const PROMISE_PHRASES: readonly string[] = [
  '全額返金', '返金します', '返金いたします', '返金させていただきます', '返金致します',
  '交換します', '交換いたします', '交換させていただきます', '交換致します',
  '補償します', '補償いたします', '補償させていただきます', '補償致します',
  '弁償します', '弁償いたします', '弁償させていただきます', '賠償します', '賠償いたします',
  '無料にします', '無料にいたします', '無償で', 'お約束します', '約束します', '保証します', '保証いたします',
  '必ず', '絶対に', '責任を持って',
];

/** 文の中に在る約束の言葉 (長い語を先に取り、出た順に並べる)。 */
export function promiseFindings(text: string): string[] {
  const { found } = consume(text, PROMISE_PHRASES);
  return found.sort((a, b) => text.indexOf(a) - text.indexOf(b));
}

/** 送る前の確認の答え (1 文)。 */
export function promiseCheckNote(text: string): string {
  if (text.trim() === '') return '確認したい返信の文を貼り付けてください。';
  const found = promiseFindings(text);
  if (found.length === 0) return '約束になる言葉は見つかりませんでした。内容と【 】の書き換えを、ご自身でもう一度確かめてから送ってください。';
  return `約束になる言葉が ${found.length} 件あります: 「${found.join('」「')}」。返金・補償・交換などは、責任者が決めてから書いてください。`;
}

// ── 読み取り ───────────────────────────────────────────────────────────

const longestFirst = (terms: readonly string[]): string[] => [...terms].sort((a, b) => b.length - a.length);

/**
 * 字と字の間に挟んで綴りを崩す飾り (空白・中黒・斜線・下線・縦線・ハイフン・見えない字)。
 * 「殺 す ぞ」「k i l l」を 1 語として読む。読点「、」は入れない —— 「わたし、ね。」のような
 * ふつうの文を「しね。」と読み違える (チームの演習で見つけた —— 2026-12-09)。
 */
const SEPARATOR = '[\\s・/_|\\-\\u200B-\\u200D\\u2060\\uFEFF]*';
/**
 * 3 字以上の語では読点・カンマ・記号 (絵文字を含む) も飾りとして読む (「殺、す、ぞ」「殺💢す💢ぞ」)。句読点で終わる短い語 (「しね。」) では読まない ——
 * 読むと「わたし、ね。」を脅しと読み違える。
 */
const WIDE_SEPARATOR = '[\\s\\p{S}・/_|\\-、,\\u200B-\\u200D\\u2060\\uFEFF]*';

/**
 * 伏せ字に使われる字。3 字以上の語では、先頭の字のほかを伏せ字に置き換えても当てる
 * (「殺○ぞ」「し○。」)。2 字の語は伏せ字にすると何の語か決まらないので当てない。
 */
const MASK_CHARS = '○●◯〇×✕*';

/** 正規表現の中で意味を持つ字を逃がす。 */
const escapeRe = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** ひらがな ↔ カタカナの片割れ (同じ音の 2 字を 1 つの字の集まりとして読む)。かなでなければ空。 */
export function kanaPair(c: string): string {
  const code = c.charCodeAt(0);
  if (code >= 0x3041 && code <= 0x3096) return String.fromCharCode(code + 0x60);
  if (code >= 0x30a1 && code <= 0x30f6) return String.fromCharCode(code - 0x60);
  return '';
}

/**
 * 語を、崩した綴りにも当たる正規表現にする —— 英字の大小を問わず、字の間の飾りを読み飛ばし、
 * 3 字以上の語はひらがなとカタカナを同じに読み、先頭以外の伏せ字も読む。
 */
function termPattern(term: string): RegExp {
  const chars = [...term];
  const masked = chars.length >= 3;
  const parts = chars.map((c, i) => {
    if (c === ' ') return '';
    // ひらがな ↔ カタカナ・伏せ字の読み替えは 3 字以上の語だけ —— 2 字の語を読み替えると、
    // 「バカ」が「ばかり」に、「クズ」が「くずれる」に当たる (チームの演習で見つけた)。
    const alts = escapeRe(c) + (masked ? escapeRe(kanaPair(c)) : '') + (masked && i > 0 ? escapeRe(MASK_CHARS) : '');
    return `[${alts}]`;
  });
  // 句点・感嘆符で終わる語 (「しね。」「しね!」) は飾りを広げない。終わりの字だけを見る。
  const last = chars[chars.length - 1];
  const wide = masked && last !== '。' && last !== '!';
  // 空白の字が返す '' は飾りと飾りの間に入るだけで、並びの意味を変えないので落とさない。
  return new RegExp(parts.join(wide ? WIDE_SEPARATOR : SEPARATOR), 'giu');
}

/**
 * 当たった所を消した跡。空白や記号にすると、飾りとして読み飛ばされて両側がつながり、
 * 「し殺すぞね」の残りが「しね」と読める (消したことで新しい語を作る)。飾りの字の集まりに
 * 入らない制御文字を置く。
 */
const CONSUMED_MARK = '\u0001';

/**
 * 語の表を長い語から順に当て、当たった数と語を数え、当たった所を消した残りを返す。
 * 「殺すぞ」を「殺す」より先に取るので、同じ所を 2 度数えない。
 */
function consume(text: string, terms: readonly string[]): { count: number; found: string[]; rest: string } {
  let rest = text;
  let count = 0;
  const found: string[] = [];
  for (const t of longestFirst(terms)) {
    const hits = rest.match(termPattern(t));
    if (hits !== null) {
      count += hits.length;
      found.push(t);
      rest = rest.replace(termPattern(t), CONSUMED_MARK);
    }
  }
  return { count, found, rest };
}

/** 伏せる語 (長い語から順に —— 「殺すぞ」を「殺す」より先に)。 */
const MASKED_TERMS: readonly string[] = longestFirst([...ABUSIVE_TERMS, ...THREAT_TERMS, ...DISCRIMINATION_TERMS]);

/** 暴言・脅し・差別の言葉を印へ置き換える (崩した綴りも)。 */
export function maskHarshWords(text: string): string {
  let out = text;
  for (const t of MASKED_TERMS) out = out.replace(termPattern(t), MASK_MARK);
  return out;
}

/** 文の中の兆しの数。 */
export interface ClaimSignals {
  readonly abusive: number;
  readonly threat: number;
  readonly demand: number;
  readonly exposure: number;
  readonly boss: number;
  /** 従業員その人への攻撃 (名前・顔・住所を求める・晒す)。 */
  readonly staff: number;
  /** 長時間の拘束・居座り・執拗な連絡。 */
  readonly restraint: number;
  readonly discrimination: number;
  /** 法的手段・外部機関への言及 (判定は上げない)。 */
  readonly outside: number;
  /** 自分を傷つけることのほのめかし (判定は上げない)。 */
  readonly selfHarm: number;
}

export function readClaimSignals(text: string): ClaimSignals {
  // 脅しは暴言より強いので先に取り、脅しを消した残りで暴言を数える (同じ語を 2 度数えない)。
  const threat = consume(text, THREAT_TERMS);
  return {
    abusive: consume(threat.rest, ABUSIVE_TERMS).count,
    threat: threat.count,
    demand: consume(text, UNREASONABLE_DEMAND_TERMS).count,
    exposure: consume(text, EXPOSURE_TERMS).count,
    boss: consume(text, BOSS_DEMAND_TERMS).count,
    staff: consume(text, STAFF_TARGET_TERMS).count,
    restraint: consume(text, RESTRAINT_TERMS).count,
    discrimination: consume(text, DISCRIMINATION_TERMS).count,
    outside: consume(text, OUTSIDE_TERMS).count,
    selfHarm: consume(text, SELF_HARM_TERMS).count,
  };
}

/** 兆しから判定する。 */
export function claimLevel(s: ClaimSignals): ClaimLevel {
  if (s.threat > 0 || s.demand > 0 || s.staff > 0 || s.restraint > 0 || s.discrimination > 0) return 'harassment';
  if (s.abusive >= HARASSMENT_ABUSIVE_COUNT) return 'harassment';
  if (s.exposure > 0 && s.abusive > 0) return 'harassment';
  if (s.abusive > 0 || s.exposure > 0 || s.boss > 0) return 'caution';
  return 'normal';
}

/** 判定の理由 (画面と引き継ぎに出す)。 */
export function claimLevelReasons(s: ClaimSignals): string[] {
  const out: string[] = [];
  if (s.threat > 0) out.push(`脅しの言葉 ${s.threat} 件`);
  if (s.staff > 0) out.push(`従業員個人への攻撃 ${s.staff} 件`);
  if (s.restraint > 0) out.push(`長時間の拘束・居座り ${s.restraint} 件`);
  if (s.discrimination > 0) out.push(`差別の言葉 ${s.discrimination} 件`);
  if (s.demand > 0) out.push(`不当な要求 ${s.demand} 件`);
  if (s.abusive > 0) out.push(`暴言 ${s.abusive} 件`);
  if (s.exposure > 0) out.push(`SNS などで晒すことのほのめかし ${s.exposure} 件`);
  if (s.boss > 0) out.push(`責任者・社長の対応の求め ${s.boss} 件`);
  return out;
}

/**
 * 兆しごとの対応のコツ (チームの知恵)。判定とは別に、当てはまる物だけを出す。
 * 順序は危ない物から。
 */
export const CLAIM_TIPS: Readonly<Record<'threat' | 'staff' | 'restraint' | 'discrimination' | 'demand' | 'exposure' | 'outside' | 'selfHarm', string>> = {
  threat: '身の危険を告げられたら、その場で一人で対応を続けない。日時と言葉をそのまま記録し、責任者へ伝える。来店や待ち伏せを告げられたら、出入りは複数人で。',
  staff: '担当者の名前・顔・住所・連絡先は答えない。「個人の情報はお答えできません」と伝え、窓口の名前で対応する。撮影や公開を告げられたら記録して責任者へ。',
  restraint: '終わりの見えない電話や居座りには、時間の区切りを決めて伝え、「これ以上はお答えできません」と告げて終える。続くときは責任者が引き取る。',
  discrimination: '差別の言葉を受けた担当者は対応から外し、責任者が引き取る。担当者を責めない。',
  demand: '土下座・金銭・解雇などの求めには応じない。応じられないことを短く伝え、判断は責任者がする。',
  exposure: '晒す・低評価を書くと言われても、それを理由に約束をしない。書き込みが実際にあれば記録して責任者へ。',
  outside: '法的手段や外部機関の話が出たら、窓口で見解を述べない。「担当の者から改めてご連絡します」と伝え、責任者・法務へ引き継ぐ。',
  selfHarm: CLAIM_SELF_HARM_NOTE,
};

/** 兆しに当てはまる対応のコツを、危ない物から順に。 */
export function claimTips(s: ClaimSignals): string[] {
  const order = ['selfHarm', 'threat', 'staff', 'restraint', 'discrimination', 'demand', 'exposure', 'outside'] as const;
  return order.filter((k) => s[k] > 0).map((k) => CLAIM_TIPS[k]);
}

const pick = <K extends string>(text: string, keys: readonly K[], table: Readonly<Record<K, readonly string[]>>): K[] =>
  keys.filter((k) => table[k].some((t) => text.includes(t)));

const WHEN_PATTERNS: readonly RegExp[] = [
  /\d{4}[年/-]\d{1,2}[月/-]\d{1,2}日?/g,
  /\d{1,2}月\d{1,2}日/g,
  /(?:一昨日|おととい|昨日|きのう|今日|きょう|今朝|本日|先日|先週|先月|さっき)/g,
  /\d{1,2}時(?:\d{1,2}分)?/g,
];

/**
 * 「いつ」らしき表記 (出た順・重複なし・上限つき)。先に始まる長い表記の中に在る短い表記
 * (「2026年12月3日」の中の「12月3日」) は数えない。
 */
export function claimWhen(text: string): string[] {
  const hits: { at: number; end: number; v: string }[] = [];
  for (const re of WHEN_PATTERNS) for (const m of text.matchAll(re)) hits.push({ at: m.index, end: m.index + m[0].length, v: m[0] });
  // 同じ位置から 2 つの表記は始まらない (年つきは 4 桁の後に区切り・月日は 1〜2 桁の後に「月」・
  // 時刻は 1〜2 桁の後に「時」で、どの組も同じ位置の字が食い違う) ので、始まりの位置だけで並べる。
  // 長さで並べ直す第 2 の基準は届かない枝だった (変異検査で未到達 —— 2026-12-09)。
  hits.sort((a, b) => a.at - b.at);
  const out: string[] = [];
  let covered = 0;
  for (const h of hits) {
    if (h.at < covered) continue;
    covered = h.end;
    if (!out.includes(h.v) && out.length < MAX_CLAIM_WHEN) out.push(h.v);
  }
  return out;
}

// 番号の長さの天井は表示の天井と同じ数を読む (正規表現の中に数を写さない)。
const REF_PATTERN = new RegExp(
  `(?:注文番号|注文No\\.?|オーダー番号|受付番号|伝票番号|お問い合わせ番号)[\\s:：#]*([A-Za-z0-9-]{3,${MAX_CLAIM_REF_CHARS}})|#(\\d{3,20})`,
  'g',
);

/** 注文番号などの番号 (出た順・重複なし・上限つき)。 */
export function claimRefs(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(REF_PATTERN)) {
    const v = displayField(m[1] ?? m[2], MAX_CLAIM_REF_CHARS);
    if (!out.includes(v) && out.length < MAX_CLAIM_REFS) out.push(v);
  }
  return out;
}

/** 整理した 1 件。 */
export interface ClaimTriage {
  readonly channel: ClaimChannel;
  readonly level: ClaimLevel;
  readonly reasons: readonly string[];
  readonly signals: ClaimSignals;
  readonly problems: readonly ClaimProblem[];
  readonly demands: readonly ClaimDemand[];
  readonly when: readonly string[];
  readonly refs: readonly string[];
  /** 強い言葉を伏せ、天井で切った文面。 */
  readonly masked: string;
  /** 人へ引き継ぐか。 */
  readonly escalate: boolean;
  readonly escalateReasons: readonly string[];
  /** 当てはまる対応のコツ (チームの知恵・危ない物から)。 */
  readonly tips: readonly string[];
}

/** 画面の入力を整理する。直せる文を添えて断る。 */
export function triageClaim(input: { channel?: unknown; body?: unknown }): ClaimTriage {
  if (!isClaimChannel(input.channel)) throw new Error('窓口を選んでください。');
  // 全角の英数字・半角のカナは NFKC でそろえてから読む (「ＳＮＳに晒す」も「SNSに晒す」と同じに読む)。
  const body = typeof input.body === 'string' ? input.body.normalize('NFKC').trim() : '';
  if (body === '') throw new Error('クレームの文を貼り付けてください。');
  if (moreThanChars(body, MAX_CLAIM_BODY_CHARS)) throw new Error(`文は ${MAX_CLAIM_BODY_CHARS} 文字までです。長いときは分けて貼り付けてください。`);

  const signals = readClaimSignals(body);
  const level = claimLevel(signals);
  const problems = pick(body, CLAIM_PROBLEMS, PROBLEM_TERMS);
  const demands = pick(body, CLAIM_DEMANDS, DEMAND_TERMS);

  const escalateReasons: string[] = [];
  if (signals.selfHarm > 0) escalateReasons.push('自分を傷つけることのほのめかし (すぐ責任者へ)');
  if (level === 'harassment') escalateReasons.push('カスハラの疑い (一人で対応しない)');
  for (const d of DEMANDS_NEEDING_PERSON) {
    if (demands.includes(d)) escalateReasons.push(`${CLAIM_DEMAND_LABEL[d]}の求め (判断は人がする)`);
  }
  if (signals.boss > 0) escalateReasons.push('責任者の対応の求め');
  if (signals.outside > 0) escalateReasons.push('法的手段・外部への言及 (責任者・法務へ)');
  if (problems.length === 0) escalateReasons.push('内容が決まった型に当てはまらない');

  return {
    channel: input.channel,
    level,
    reasons: claimLevelReasons(signals),
    signals,
    problems,
    demands,
    when: claimWhen(body),
    refs: claimRefs(body),
    masked: displayField(maskHarshWords(body).replace(/\s+/g, ' '), MAX_CLAIM_SUMMARY_CHARS),
    escalate: escalateReasons.length > 0,
    escalateReasons,
    tips: claimTips(signals),
  };
}

const listText = (xs: readonly string[]): string => (xs.length === 0 ? '(読み取れませんでした)' : xs.join(' / '));

// ── 下書き ─────────────────────────────────────────────────────────────

const PROBLEM_LINE: Readonly<Record<ClaimProblem, string>> = {
  delivery: 'ご注文の商品の配送状況を確認いたします。',
  quality: '商品の状態を確認させていただくため、お手数ですが【商品の写真】をお送りいただけますでしょうか。今後のお手続きは、確認のうえご案内いたします。',
  service: '従業員の対応につきまして、事実を確認いたします。',
  billing: 'ご請求の内容を確認いたします。',
  procedure: 'お手続きの状況を確認いたします。',
};

/** 一次回答の下書き (カスハラの疑いのときは作らない —— 警告と打ち切りの文を使う)。 */
export function draftClaimReply(t: ClaimTriage): string | null {
  if (t.level === 'harassment') return null;
  const lines: string[] = [
    '【お客さまのお名前】様',
    '',
    'この度は、ご不便とご不快な思いをおかけし、誠に申し訳ございません。',
    'いただいた内容を拝見し、重く受け止めております。',
  ];
  if (t.refs.length > 0) lines.push(`確認のため、番号「${t.refs[0]}」の件として承りました。`);
  if (t.problems.length === 0) lines.push('いただいた内容を確認いたします。');
  for (const p of t.problems) lines.push(PROBLEM_LINE[p]);
  if (t.demands.some((d) => DEMANDS_NEEDING_PERSON.includes(d))) {
    lines.push('ご要望へのお答えは、担当者が確認のうえ、改めてご連絡いたします。');
  } else {
    lines.push('確認のうえ、【〇日以内】に【担当者】よりご連絡いたします。');
  }
  lines.push('', '【会社名・担当窓口】');
  return lines.join('\n');
}

/** カスハラの疑いのときの警告の文 (続く場合は対応を控えると伝える)。 */
export const CLAIM_WARNING_DRAFT = [
  'ご意見は承りました。',
  'しかしながら、【威圧的な言葉・不当なご要求】が続く場合、これ以上のご対応を控えさせていただきます。',
  'ご要望の内容につきましては、事実を確認のうえ、担当窓口より改めてご連絡いたします。',
  '',
  '【会社名・担当窓口】',
].join('\n');

/** カスハラの疑いのときの打ち切りの文。 */
export const CLAIM_END_DRAFT = [
  '本件につきましては、これ以上のご対応を控えさせていただきます。',
  'これまでのやり取りの内容は記録しております。',
  '',
  '【会社名・担当窓口】',
].join('\n');

/**
 * 受け付けたことだけを、すぐに伝える短い文 (討論会の合意 —— 2026-12-09)。お客さまは「受け取った」の 1 言を
 * 待っており、運営は確かめ切れないまま中身を答えたくない。だから中身にも期限にも触れず、約束の言葉を入れない。
 * 中身の返事は、確かめてから人が書く。
 */
export const CLAIM_ACK_DRAFT = [
  'お問い合わせを受け付けました。',
  'いただいた内容を確認しております。確認ができ次第、担当窓口よりご連絡いたします。',
  '',
  '【会社名・担当窓口】',
].join('\n');

/**
 * 引き継ぎで「誰が・いつまでに決めるか」を書く欄 (討論会の合意)。待っている人が一番つらいのは、いつまで待てばよいか
 * 分からないこと。窓口は約束しない代わりに、決める人と返事の期限を引き継ぐ。値は人が【 】を書き換える。
 */
export const CLAIM_HANDOFF_DECIDER_LINE = '決める人: 【責任者の名前】';
export const CLAIM_HANDOFF_DUE_LINE = 'お客さまへの返事の期限: 【YYYY-MM-DD】';

/**
 * その日のカスハラの疑いがこの件数を超えたら、休憩と交代を勧める (討論会の合意)。疲れ切った人が次を受けると、
 * 本人も、次のお客さまも損をする。
 */
export const CLAIM_BREAK_THRESHOLD = 3;

/** 休憩を勧める文 (件数は数えた物を渡す)。超えていなければ null。 */
export function claimBreakNote(harassmentToday: number): string | null {
  if (harassmentToday <= CLAIM_BREAK_THRESHOLD) return null;
  return `今日のカスハラの疑いは ${harassmentToday} 件です。一人で受け続けず、休憩をとって、対応を交代してください。`;
}

/** 責任者への引き継ぎの文 (スラック・ライン・メールへ貼る)。 */
export function claimHandoff(t: ClaimTriage): string {
  return [
    '【クレーム引き継ぎ】',
    `判定: ${CLAIM_LEVEL_LABEL[t.level]}${t.reasons.length > 0 ? ` (${t.reasons.join('・')})` : ''}`,
    `窓口: ${CLAIM_CHANNEL_LABEL[t.channel]}`,
    `いつ: ${listText(t.when)}`,
    `何が: ${listText(t.problems.map((p) => CLAIM_PROBLEM_LABEL[p]))}`,
    `求め: ${listText(t.demands.map((d) => CLAIM_DEMAND_LABEL[d]))}`,
    `番号: ${listText(t.refs)}`,
    `引き継ぐ理由: ${t.escalateReasons.length > 0 ? t.escalateReasons.join(' / ') : 'なし (定型の一次回答で足りる見込み)'}`,
    CLAIM_HANDOFF_DECIDER_LINE,
    CLAIM_HANDOFF_DUE_LINE,
    '文面 (強い言葉は伏せてあります):',
    t.masked,
  ].join('\n');
}

// ── 画面の土台 ─────────────────────────────────────────────────────────

export interface ClaimSnapshot {
  readonly channels: readonly { readonly id: ClaimChannel; readonly label: string }[];
  readonly levels: readonly { readonly id: ClaimLevel; readonly label: string }[];
  readonly ownerNote: string;
}

export function buildClaimSnapshot(): ClaimSnapshot {
  return {
    channels: CLAIM_CHANNELS.map((id) => ({ id, label: CLAIM_CHANNEL_LABEL[id] })),
    levels: CLAIM_LEVELS.map((id) => ({ id, label: CLAIM_LEVEL_LABEL[id] })),
    ownerNote: CLAIM_OWNER_NOTE,
  };
}
