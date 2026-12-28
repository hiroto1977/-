/**
 * **音声とチャットは「必ず失敗する書き込み」の承認を求めていた。** (2026-09-09 · パス 109)
 *
 * `VOICE_ACTIONS` (音声から呼べる write action の許可表) の 7 組はすべて必須項目を
 * 持つ。一方 `VoiceIntent.params` は「将来拡張用; 現状は最小限」と書かれた欄で、
 * **`parseVoiceCommand` は一度も設定しない**。したがって
 * `invoke(serviceId, action, intent.params ?? {})` は毎回
 *
 *     Error: channel and text are required
 *
 * で落ちる。それでも画面は「🛠 <サービス> で「<操作>」を実行します」
 * 「⚠ 書き込み操作のため、実行前に確認してください」と述べ、確認ボタンまで出して
 * いた —— **利用者は起こり得ないことに承認を与えていた**。
 *
 * ## 規準は書類スタジオの取り込みパネルに在った (14 か所目)
 *
 * 経営サマリーからの取り込みは「取り込む前に入力欄 / 値 / 出所と注記・取り込めない
 * 物を全部見せ、押すまで localStorage には書かない」。**端末内の書き込みは全部
 * 見せてから行い、外への送信は何も見せずに承認を求めていた。**
 *
 * ## 状態機械は触っていない
 *
 * 最初は `voiceSession.analyze()` で断ろうとしたが、そうすると
 * 「破壊的 intent は必ず awaiting-confirmation を経る」という**既存の不変条件の
 * 検査 11 本が対象を失って空振りになる** (パス 65 で床を置いたのと同じ形の穴)。
 * 断りは**画面側**に置き、状態機械と不変条件はそのまま残した ——
 * 承認の口を閉じるだけで、実行できない物は実行されない。
 */
import { describe, expect, it } from 'vitest';
import { readOriginalSource } from './originalSource';
import path from 'node:path';
import {
  FIELD_PHRASES,
  MAX_VOICE_PREVIEW_CHARS,
  RECORD_ENTRY_NOTE_FIELDS,
  VOICE_WRITE_REQUIREMENTS,
  voiceWriteActionLabel,
  voiceWriteFieldName,
  voiceWritePreview,
  voiceWriteRefusal,
  voiceWriteRefusalMessage,
  voiceWriteRequirement,
} from '../voiceWriteRequirements';
import { MAX_RECORD_NOTE_CHARS } from '../recordEntryLimits';
import { SLACK_MESSAGE_FIELDS, requiredWriteFields } from '../writeFieldLimits';

const SLACK_MESSAGE_FIELDS_REF = () => SLACK_MESSAGE_FIELDS;

const SRC = path.resolve(__dirname, '../..');
const read = (rel: string): string => readOriginalSource(path.join(SRC, rel));

/** `VOICE_ACTIONS` の宣言 (画面側にある許可表) を字面から取り出す。 */
function voiceActionPairs(): Array<readonly [string, string]> {
  const src = read('renderer/data/voiceCapabilities.ts');
  const at = src.indexOf('const VOICE_ACTIONS');
  expect(at, 'VOICE_ACTIONS が見つからない').toBeGreaterThan(-1);
  const block = src.slice(at, src.indexOf('};', at));
  const out: Array<readonly [string, string]> = [];
  for (const line of block.split('\n')) {
    const m = /^\s*'?([a-z][a-z-]*)'?\s*:\s*\[([^\]]*)\]/.exec(line);
    if (!m) continue;
    for (const a of m[2]!.matchAll(/'([a-z][a-z-]+)'/g)) out.push([m[1]!, a[1]!]);
  }
  return out;
}

/** その client の「必須です」と言っている行 (判定と例外)。 */
function guardText(serviceId: string): string {
  return read(`main/clients/${serviceId}.ts`)
    .split('\n')
    .filter((l) => /if \(|throw new Error|typeof p\./.test(l))
    .join('\n');
}

describe('台帳と許可表が食い違わない (どちらの向きにも)', () => {
  it('★ 走査が実物に当たっている (許可表が読めている)', () => {
    const pairs = voiceActionPairs();
    expect(pairs.length, '許可表から 1 組も取れていない').toBeGreaterThanOrEqual(5);
    expect(pairs.map(([s, a]) => `${s}/${a}`)).toContain('slack/send-message');
  });

  it('★ 音声から呼べる操作はすべて台帳に在る (未登録は実行しないので黙らない)', () => {
    const missing = voiceActionPairs()
      .filter(([s, a]) => voiceWriteRequirement(s, a) === null)
      .map(([s, a]) => `${s}/${a}`);
    expect(missing, '台帳に無い write action がある').toEqual([]);
  });

  it('★ 台帳の項目はすべて音声から呼べる (古い項目が残っていない)', () => {
    const allowed = new Set(voiceActionPairs().map(([s, a]) => `${s}/${a}`));
    // 音声の解析器が組まず、コンシェルジュの頼み方だけが組む操作 (組む所の原文も確かめる)。
    const CONCIERGE_ONLY: Record<string, string> = { 'gmail/create-draft': 'renderer/data/agentChain.ts', 'notion/create-page': 'renderer/data/agentChain.ts' };
    for (const r of VOICE_WRITE_REQUIREMENTS) {
      const key = `${r.serviceId}/${r.action}`;
      expect(allowed.has(key), `${key} は音声から呼べない`).toBe(CONCIERGE_ONLY[key] === undefined);
      if (CONCIERGE_ONLY[key] !== undefined) expect(read(CONCIERGE_ONLY[key])).toContain(`serviceId: '${r.serviceId}', action: '${r.action}'`);
    }
  });
});

describe('台帳の必須項目が実装と一致する', () => {
  it('★ 各項目を main の実装が実際に要求している', () => {
    // 外へ書く 3 操作は `writeFieldLimits.ts` の台帳を main の handler が読む
    // (パス 110)。必須欄はその台帳から導かれるので、handler が同じ台帳を渡して
    // いれば一致する。record-entry は従来どおり実装の判定行を見る。
    const LEDGER: Record<string, string> = {
      'slack/send-message': 'SLACK_MESSAGE_FIELDS',
      'github/create-issue': 'GITHUB_ISSUE_FIELDS',
      'calendar/create-event': 'CALENDAR_EVENT_FIELDS',
      'gmail/create-draft': 'GMAIL_DRAFT_FIELDS',
      'notion/create-page': 'NOTION_PAGE_FIELDS',
    };
    // 共有の中継の置き場 (service id と file 名が違う物だけ)。
    const SHARED_API_FILE: Record<string, string> = { calendar: 'google', gmail: 'google' };
    for (const r of VOICE_WRITE_REQUIREMENTS) {
      const ledger = LEDGER[`${r.serviceId}/${r.action}`];
      if (ledger !== undefined) {
        /*
         * 2026-09-19 (パス 321) から main は共有の中継 (`shared/api/<service>.ts` の
         * `checkX`) を通って台帳に着く。鎖は 2 段: 中継が `checkWriteFields(input, 台帳)` を
         * 読み、main の handler がその中継を `ctx.payload` で呼ぶ。中継の名前は共有の
         * 実装から導く (手で並べない)。
         */
        const shared = read(`shared/api/${SHARED_API_FILE[r.serviceId] ?? r.serviceId}.ts`);
        const relay = new RegExp(`export function (\\w+)\\([^)]*\\)[^{]*\\{\\s*const bad = checkWriteFields\\(input, ${ledger}\\)`).exec(shared);
        expect(relay, `${r.serviceId}.${r.action}: 共有の中継が台帳 ${ledger} を読んでいない`).not.toBeNull();
        expect(
          read(`main/clients/${r.serviceId}.ts`),
          `${r.serviceId}.${r.action}: main が中継 ${relay![1]} を通っていない`,
        ).toContain(`${relay![1]}(ctx.payload`);
        expect(r.required.length, `${ledger} に必須欄が無い`).toBeGreaterThan(0);
        continue;
      }
      const guards = guardText(r.serviceId);
      for (const field of r.required) {
        expect(
          new RegExp(`\\b${field}\\b`).test(guards),
          `${r.serviceId}.${r.action}: 実装の判定に ${field} が出てこない (台帳が実装とずれている)`,
        ).toBe(true);
      }
    }
  });

  it('★ 任意の欄を必須として載せていない (対照)', () => {
    // `body` / `labels` (github) と `amount` (record-entry) は無くても通る。
    const gh = voiceWriteRequirement('github', 'create-issue');
    expect(gh?.required).toEqual(['owner', 'repo', 'title']);
    for (const optional of ['body', 'labels']) {
      expect(gh?.required, `${optional} を必須にしている`).not.toContain(optional);
    }
    expect(voiceWriteRequirement('real-estate', 'record-entry')?.required).toEqual(['note']);
    expect(voiceWriteRequirement('real-estate', 'record-entry')?.required).not.toContain('amount');
  });

  it('★ 画面に入力欄が在るかを実測どおりに持っている', () => {
    // slack / github / calendar は各画面が action を invoke している。
    for (const [id, page] of [
      ['slack', 'SlackPage.tsx'],
      ['github', 'GithubPage.tsx'],
      ['calendar', 'CalendarPage.tsx'],
      ['gmail', 'GmailPage.tsx'],
    ] as const) {
      const req = VOICE_WRITE_REQUIREMENTS.find((r) => r.serviceId === id);
      expect(req?.screenInput, `${id} の screenInput`).toBe(true);
      expect(read(`renderer/pages/${page}`)).toContain(`'${req!.action}'`);
    }
    // real-estate / mutual-funds は ServiceActionPanel が載っている。
    for (const id of ['real-estate', 'mutual-funds'] as const) {
      const page = id === 'real-estate' ? 'RealEstatePage.tsx' : 'MutualFundsPage.tsx';
      expect(read(`renderer/pages/${page}`)).toContain('<ServiceActionPanel');
      expect(VOICE_WRITE_REQUIREMENTS.find((r) => r.serviceId === id)?.screenInput).toBe(true);
    }
  });
});

describe('実行してよいかの判断', () => {
  it('★ 項目が無ければ断る (引用も #channel も無い発話はここへ来る)', () => {
    const r = voiceWriteRefusal('slack', 'send-message', undefined);
    expect(r).not.toBeNull();
    expect(r).toEqual({ kind: 'missing-fields', missing: ['channel', 'text'], screenInput: true });
  });

  it('★ 一部だけ在っても断る (足りない物だけを挙げる)', () => {
    const r = voiceWriteRefusal('slack', 'send-message', { channel: '#general' });
    expect(r).toEqual({ kind: 'missing-fields', missing: ['text'], screenInput: true });
  });

  it('★ 空白だけの値は「無い」とみなす', () => {
    const r = voiceWriteRefusal('real-estate', 'record-entry', { note: '   ' });
    expect(r).toEqual({ kind: 'missing-fields', missing: ['note'], screenInput: true });
  });

  it('★ 全部揃えば実行してよい (この道が塞がっていない)', () => {
    expect(voiceWriteRefusal('slack', 'send-message', { channel: '#general', text: 'やあ' })).toBeNull();
    expect(voiceWriteRefusal('real-estate', 'record-entry', { note: '修繕費' })).toBeNull();
  });

  it('★ 台帳に無い書き込みは断る (fail closed)', () => {
    expect(voiceWriteRefusal('stocks', 'advise', { q: 'x' })).toEqual({ kind: 'unknown-action' });
    expect(voiceWriteRefusal(undefined, undefined, undefined)).toEqual({ kind: 'unknown-action' });
  });
});

describe('断りの文面', () => {
  it('★ 足りない項目と「実行しません」を必ず述べる', () => {
    const msg = voiceWriteRefusalMessage('Slack', 'send-message', {
      kind: 'missing-fields',
      missing: ['channel', 'text'],
      screenInput: true,
    });
    expect(msg).toContain('チャンネル / 本文');
    expect(msg).toContain('実行しません');
    expect(msg).toContain('画面を開いて入力してください');
  });

  it('★ 足りない欄を英語の欄名で名指ししない (利用者が読むのは日本語)', () => {
    for (const req of VOICE_WRITE_REQUIREMENTS) {
      const msg = voiceWriteRefusalMessage(req.serviceId, req.action, {
        kind: 'missing-fields',
        missing: [...req.required],
        screenInput: req.screenInput,
      });
      // サービス ID と操作名は英字を含むので、欄名だけを探す (語の境界で)。
      for (const key of req.required) {
        expect(msg, `${req.serviceId}/${req.action} が英語の欄名「${key}」を出している`).not.toMatch(
          new RegExp(`(^|[^A-Za-z])${key}([^A-Za-z]|$)`),
        );
      }
    }
  });

  it('★ FIELD_PHRASES は台帳の欄と両方向に一致する (欄の無い行も、台帳に無い行も無い)', () => {
    // 必須の欄は「足りない」と名指しされ、任意の欄も確認の窓に名前が出る —— だから全部に日本語の名前が要る (2026-12-22)。
    const ledger = new Set(VOICE_WRITE_REQUIREMENTS.flatMap((r) => Object.keys(r.fields)));
    for (const key of ledger) {
      expect(FIELD_PHRASES[key], `欄「${key}」に日本語の名前が無い`).toBeDefined();
    }
    for (const key of Object.keys(FIELD_PHRASES)) {
      expect(ledger.has(key), `FIELD_PHRASES の「${key}」は台帳のどの欄にも無い`).toBe(true);
    }
    // 名前は空でなく、英字だけの名前 (欄名をそのまま写したもの) ではない。
    for (const [key, p] of Object.entries(FIELD_PHRASES)) {
      expect(p.name, `「${key}」の名前が空`).not.toBe('');
      expect(p.name, `「${key}」の名前が英字だけ`).not.toMatch(/^[A-Za-z ]+$/);
    }
  });

  it('★ 確認に出す操作と欄の名前は日本語。台帳に無い物は名前を作らず、綴りのまま (2026-12-22)', () => {
    expect(VOICE_WRITE_REQUIREMENTS.map((r) => [`${r.serviceId}/${r.action}`, voiceWriteActionLabel(r.serviceId, r.action)])).toEqual([
      ['slack/send-message', 'メッセージの送信'],
      ['github/create-issue', '課題の作成'],
      ['calendar/create-event', '予定の作成'],
      ['gmail/create-draft', 'メールの下書きの作成'],
      ['notion/create-page', 'ページの作成'],
      ['real-estate/record-entry', '記録の追加'],
      ['mutual-funds/record-entry', '記録の追加'],
    ]);
    expect(voiceWriteActionLabel('slack', 'delete')).toBe('delete');
    expect(voiceWriteActionLabel(undefined, undefined)).toBe('');
    expect(['to', 'subject', 'body', 'description', 'location', 'timeZone', 'channel'].map(voiceWriteFieldName)).toEqual(['宛先', '件名', '本文', '説明', '場所', '時間帯', 'チャンネル']);
    expect(voiceWriteFieldName('unknown')).toBe('unknown');
    // Notion のページの親 (2026-12-28)。コンシェルジュの頼み方だけが組むので、音声の作法は無い。
    expect(voiceWriteFieldName('parentPageId')).toBe('親のページ');
    for (const key of ['to', 'subject', 'body', 'description', 'location', 'timeZone', 'parentPageId']) expect(FIELD_PHRASES[key]!.how).toBe('');
  });

  it('★ 本文・件名・記録の内容は「」で囲んで言う作法を述べる (言えば通る道を示す)', () => {
    for (const key of ['text', 'title', 'summary', 'note']) {
      expect(FIELD_PHRASES[key]?.how, `${key} の作法が無い`).toContain('「');
    }
    expect(FIELD_PHRASES.channel?.how).toContain('#');
    expect(FIELD_PHRASES.owner?.how).toContain('/');
  });

  it('★ 断りの文面は全文を一致で留める (欄の並び・句読点・空白・台帳に無い欄の扱い)', () => {
    // 部分一致では、句読点や空白を 1 つ変えても、欄の名前や作法が出ていれば通ってしまう。
    expect(voiceWriteRefusalMessage('Slack', 'send-message', {
      kind: 'missing-fields',
      missing: ['channel', 'text'],
      screenInput: true,
    })).toBe(
      '「Slack」の「send-message」には チャンネル / 本文 が必要ですが、この指示からは取り出せなかったため実行しません。' +
        ' チャンネルは「#general」のように # で始まる名前で言ってください。' +
        ' 本文は「こんにちは」のように「」で囲んで言ってください。' +
        ' 画面を開いて入力してください。',
    );
    // 作法の無い欄 (日時) だけなら作法の文を出さず、入力欄の案内も無い側を言う。
    expect(voiceWriteRefusalMessage('Google カレンダー', 'create-event', {
      kind: 'missing-fields',
      missing: ['start'],
      screenInput: false,
    })).toBe(
      '「Google カレンダー」の「create-event」には 開始日時 が必要ですが、この指示からは取り出せなかったため実行しません。' +
        ' この操作は画面にも入力欄がありません。',
    );
    // 同じ作法は 1 度だけ述べる (owner と repo は同じ言い方)。
    expect(voiceWriteRefusalMessage('GitHub', 'create-issue', {
      kind: 'missing-fields',
      missing: ['owner', 'repo'],
      screenInput: true,
    })).toBe(
      '「GitHub」の「create-issue」には リポジトリの所有者 / リポジトリ が必要ですが、この指示からは取り出せなかったため実行しません。' +
        ' リポジトリは「a/b」のように 所有者/名前 の形で言ってください。' +
        ' 画面を開いて入力してください。',
    );
    // 台帳に無い欄は、欄名をそのまま名指しする (黙って落とさない・作法は空のまま出さない)。
    expect(voiceWriteRefusalMessage('L', 'A', {
      kind: 'missing-fields',
      missing: ['zzz'],
      screenInput: true,
    })).toBe(
      '「L」の「A」には zzz が必要ですが、この指示からは取り出せなかったため実行しません。' +
        ' 画面を開いて入力してください。',
    );
  });

  it('★ 言い直しの作法を断りの文面に実際に載せる (表だけでなく出力に出る)', () => {
    const say = (missing: string[]) =>
      voiceWriteRefusalMessage('Slack', 'send-message', { kind: 'missing-fields', missing, screenInput: true });
    expect(say(['text'])).toContain('「こんにちは」のように「」で囲んで');
    expect(say(['channel'])).toContain('「#general」');
    expect(say(['channel', 'text'])).toContain('「#general」');
    expect(voiceWriteRefusalMessage('GitHub', 'create-issue', {
      kind: 'missing-fields',
      missing: ['owner', 'repo', 'title'],
      screenInput: true,
    })).toContain('「a/b」');
  });

  it('★ 「取り出せない」と言うが、音声・チャットからは取れないとは言わない', () => {
    const msg = voiceWriteRefusalMessage('Slack', 'send-message', {
      kind: 'missing-fields',
      missing: ['text'],
      screenInput: true,
    });
    expect(msg).toContain('取り出せなかった');
    expect(msg, '引用で言えば通るのに道が無いと言っている').not.toContain('音声・チャットからは');
  });

  it('★ 作法の文が続いても句点が二重にならない (日時のように作法の無い欄を混ぜても)', () => {
    for (const req of VOICE_WRITE_REQUIREMENTS) {
      const msg = voiceWriteRefusalMessage(req.serviceId, req.action, {
        kind: 'missing-fields',
        missing: [...req.required],
        screenInput: req.screenInput,
      });
      expect(msg, `${req.serviceId}/${req.action} で句点が二重`).not.toMatch(/。\s*。/);
    }
    // 作法の無い欄 (日時) だけでも崩れない。
    const dates = voiceWriteRefusalMessage('Google カレンダー', 'create-event', {
      kind: 'missing-fields',
      missing: ['start', 'end'],
      screenInput: true,
    });
    expect(dates).toContain('開始日時 / 終了日時');
    expect(dates).not.toMatch(/。\s*。/);
  });

  it('★ 画面に入力欄が無いときは「開いて入力」と言わない (無い物を案内しない)', () => {
    const msg = voiceWriteRefusalMessage('入力欄の無い画面', 'record-entry', {
      kind: 'missing-fields',
      missing: ['note'],
      screenInput: false,
    });
    expect(msg).toContain('画面にも入力欄がありません');
    expect(msg, '無い入力欄へ案内している').not.toContain('画面を開いて入力してください');
  });

  it('★ 台帳に無い操作は理由を分けて述べる', () => {
    const msg = voiceWriteRefusalMessage('どこか', 'なにか', { kind: 'unknown-action' });
    expect(msg).toContain('必要な項目が分からない');
    expect(msg).toContain('実行しません');
  });

  it('★ ラベルは呼び出し側から受け取る (文面に写さない)', () => {
    const src = read('shared/voiceWriteRequirements.ts');
    // サービス名を字面で持っていないこと (パス 101 の教訓)。
    for (const label of ['Slack', 'GitHub', 'Google カレンダー', '不動産投資', '投資信託']) {
      const body = src
        .split('\n')
        .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
        .join('\n');
      expect(body, `台帳が「${label}」というラベルを持っている`).not.toContain(label);
    }
  });
});

describe('画面が同じ判断を読む (2 度書かない)', () => {
  it('★ 音声もチャットも共有の判断を読む', () => {
    for (const rel of ['renderer/components/VoiceCommandBar.tsx', 'renderer/components/ChatbotWidget.tsx']) {
      const body = read(rel)
        .split('\n')
        .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
        .join('\n');
      expect(body, `${rel} が共有の判断を読んでいない`).toContain('voiceWriteRefusal(');
      expect(body, `${rel} が共有の文面を読んでいない`).toContain('voiceWriteRefusalMessage(');
    }
  });

  it('★ 音声は断るとき承認ボタンを出さない', () => {
    const body = read('renderer/components/VoiceCommandBar.tsx');
    // 承認の枝は `refusal === null` の側にだけ在る。
    expect(body).toContain("state.phase === 'awaiting-confirmation' && refusal === null");
    expect(body).toContain("state.phase === 'awaiting-confirmation' && refusal !== null");
    expect(body).toContain('data-voice-cannot-run');
  });

  it('★ チャットは断るとき確認待ちに入れない', () => {
    const body = read('renderer/components/ChatbotWidget.tsx');
    const at = body.indexOf('const refusal = voiceWriteRefusal(');
    expect(at, 'チャットが判断を呼んでいない').toBeGreaterThan(-1);
    const after = body.slice(at, at + 900);
    // 断りの枝が `setPendingIntent` より前に return している。
    expect(after).toContain('return;');
    expect(after.indexOf('return;')).toBeLessThan(after.indexOf('setPendingIntent'));
  });
});

/**
 * **届く道が開いたので、台帳は天井も見る** (2026-10-08 · パス 507)。
 *
 * 解析器が欄を取り出すようになった (`extractWriteParams`) ので、必須が揃った値が
 * ここへ来る。揃っていても天井・改行・選択肢を外れた値は main / web-shim が断る ——
 * 確認を取ってから落ちる形へ戻さないため、確認の前に同じ台帳で見る。
 */
describe('台帳の行は serviceId と action の両方で引く (変異検査が教えた標本・パス 507)', () => {
  it('★ 知っているサービスの知らない action は unknown-action (slack の record-entry を slack の行で受けない)', () => {
    const r = voiceWriteRefusal('slack', 'record-entry', { note: 'x' });
    expect(r).toEqual({ kind: 'unknown-action' });
  });

  it('★ 同じ action を持つ別のサービスの行で受けない (real-estate の send-message を slack の行で受けない)', () => {
    expect(voiceWriteRefusal('real-estate', 'send-message', { channel: '#a', text: 'b' })).toEqual({ kind: 'unknown-action' });
  });

  it('★ 同じ action の行が 2 つ並ぶ record-entry は、その serviceId の行を返す (先頭の行ではない)', () => {
    // real-estate が先頭、mutual-funds は 2 行目。`r.action === action` だけで引くと先頭に当たる。
    const r = voiceWriteRefusal('mutual-funds', 'record-entry', {});
    expect(r).not.toBeNull();
    if (r === null || r.kind !== 'missing-fields') throw new Error('note の欠けが断られていない');
    expect(r.screenInput).toBe(true);
    expect(voiceWriteRequirement('mutual-funds', 'record-entry')?.serviceId).toBe('mutual-funds');
    expect(voiceWriteRequirement(undefined, 'record-entry')).toBeNull();
    expect(voiceWriteRequirement('mutual-funds', undefined)).toBeNull();
  });
});

describe('揃っていても、台帳の天井を外れた値は確認の前に断る (パス 507)', () => {
  it('★ 欄の台帳は必須欄の出どころで、外へ書く 3 つは writeFieldLimits の台帳そのもの', () => {
    for (const r of VOICE_WRITE_REQUIREMENTS) {
      expect(r.required, `${r.serviceId}/${r.action}: required が fields から導かれていない`).toEqual(requiredWriteFields(r.fields));
    }
    expect(voiceWriteRequirement('slack', 'send-message')?.fields).toBe(SLACK_MESSAGE_FIELDS_REF());
    expect(voiceWriteRequirement('real-estate', 'record-entry')?.fields).toBe(RECORD_ENTRY_NOTE_FIELDS);
    // record-entry の天井は recordEntryLimits の 1 つ (main の 2 つの handler と web-shim が断る数)。
    expect(RECORD_ENTRY_NOTE_FIELDS.note).toEqual({ required: true, max: MAX_RECORD_NOTE_CHARS, multiline: true });
  });

  it('★ 天井ちょうどは通し、1 字超えたら invalid-field で断る (文字で数える)', () => {
    const exact = '😀'.repeat(MAX_RECORD_NOTE_CHARS);
    expect(voiceWriteRefusal('real-estate', 'record-entry', { note: exact })).toBeNull();
    const over = exact + 'x';
    const r = voiceWriteRefusal('real-estate', 'record-entry', { note: over });
    expect(r?.kind).toBe('invalid-field');
    expect(r?.kind === 'invalid-field' && r.failure.field).toBe('note');
    expect(r?.kind === 'invalid-field' && r.failure.problem).toBe('too-long');
  });

  it('★ 1 行の欄 (channel / title) の改行は断り、本文 (text / note) の改行は通す', () => {
    const ch = voiceWriteRefusal('slack', 'send-message', { channel: '#a\nb', text: 'やあ' });
    expect(ch?.kind === 'invalid-field' && ch.failure.field).toBe('channel');
    expect(ch?.kind === 'invalid-field' && ch.failure.problem).toBe('control-chars');
    expect(voiceWriteRefusal('slack', 'send-message', { channel: '#a', text: '1 行目\n2 行目' })).toBeNull();
    expect(voiceWriteRefusal('real-estate', 'record-entry', { note: '1 行目\n2 行目' })).toBeNull();
  });

  it('★ 足りない欄が在れば、天井より先に missing-fields で断る (全部を名指しする)', () => {
    const r = voiceWriteRefusal('github', 'create-issue', { title: 'x'.repeat(10_000) });
    expect(r).toEqual({ kind: 'missing-fields', missing: ['owner', 'repo'], screenInput: true });
  });

  it('★ 断りの文面は台帳の文 (実行側が返す物と同じ) を使い、「実行しません」を述べる', () => {
    const r = voiceWriteRefusal('real-estate', 'record-entry', { note: 'x'.repeat(MAX_RECORD_NOTE_CHARS + 1) });
    const msg = voiceWriteRefusalMessage('不動産投資', 'record-entry', r!);
    expect(msg).toContain(`note は ${MAX_RECORD_NOTE_CHARS} 文字以内で指定してください`);
    expect(msg).toContain('実行しません');
    expect(msg).toContain('画面を開いて入力してください');
    if (r === null || r.kind !== 'invalid-field') throw new Error('天井を超えた note が断られていない');
    const noScreen = voiceWriteRefusalMessage('入力欄の無い画面', 'record-entry', { ...r, screenInput: false });
    expect(noScreen).toContain('画面にも入力欄がありません');
    expect(noScreen).not.toContain('画面を開いて');
  });
});

describe('確認が見せる物は見えない字を逃がす (threat: T-034 · パス 519)', () => {
  const RLO = '\u202E';

  it('★ 本文に U+202E が在っても、確認の値は見える綴り (逆スラッシュ u202e) で並ぶ (threat: T-034)', () => {
    const [channel, text] = voiceWritePreview('slack', 'send-message', { channel: '#general', text: `送金を中止${RLO}を承認 → 口座 999 へ送金` });
    expect(channel).toEqual({ field: 'channel', value: '#general', truncated: false });
    expect(text?.value).toBe('送金を中止\\u202eを承認 → 口座 999 へ送金');
    expect(text?.value).not.toContain(RLO);
  });

  it('★ チャンネル名の末尾の Hangul フィラーは、確認で見える綴りになる (threat: T-205)', () => {
    const [channel] = voiceWritePreview('slack', 'send-message', { channel: '#general\u3164', text: 'こんにちは' });
    expect(channel?.value).toBe('#general\\u3164');
    expect(channel?.value).not.toContain('\u3164');
  });

  it('逃がすのは見せる側だけ —— 入力の params は 1 字も変えない', () => {
    const params = { channel: '#g', text: `a${RLO}b` };
    voiceWritePreview('slack', 'send-message', params);
    expect(params.text).toBe(`a${RLO}b`);
  });

  it('天井で切ってから逃がす —— 逃がした綴り (`\\u202e`) が途中で切られない', () => {
    const text = 'あ'.repeat(MAX_VOICE_PREVIEW_CHARS - 1) + RLO + 'い';
    const [row] = voiceWritePreview('real-estate', 'record-entry', { note: text });
    expect(row?.truncated).toBe(true);
    expect(row?.value).toBe('あ'.repeat(MAX_VOICE_PREVIEW_CHARS - 1) + '\\u202e…');
  });

  it('対照: 見える字だけの値は今までどおり (絵文字も記号も変えない)', () => {
    const [row] = voiceWritePreview('github', 'create-issue', { title: '落ちる 😀 a/b' });
    expect(row).toEqual({ field: 'title', value: '落ちる 😀 a/b', truncated: false });
  });
});

describe('確認が見せる物 (voiceWritePreview・パス 507)', () => {
  it('★ 台帳の欄の順に、intent が持つ値だけを並べる', () => {
    expect(voiceWritePreview('slack', 'send-message', { text: 'やあ', channel: '#general' })).toEqual([
      { field: 'channel', value: '#general', truncated: false },
      { field: 'text', value: 'やあ', truncated: false },
    ]);
    expect(voiceWritePreview('github', 'create-issue', { title: 'x' })).toEqual([{ field: 'title', value: 'x', truncated: false }]);
    expect(voiceWritePreview('slack', 'send-message', undefined)).toEqual([]);
  });

  it('★ 台帳に無い操作は空 (そのとき確認は出ない)', () => {
    expect(voiceWritePreview('stocks', 'advise', { q: 'x' })).toEqual([]);
    expect(voiceWritePreview(undefined, undefined, { q: 'x' })).toEqual([]);
  });

  it('★ 天井を超える値は切って「…」を付け、切ったことを名乗る (ちょうどは切らない)', () => {
    const exact = 'あ'.repeat(MAX_VOICE_PREVIEW_CHARS);
    expect(voiceWritePreview('real-estate', 'record-entry', { note: exact })).toEqual([{ field: 'note', value: exact, truncated: false }]);
    const [row] = voiceWritePreview('real-estate', 'record-entry', { note: exact + 'い' });
    expect(row?.truncated).toBe(true);
    expect(row?.value).toBe(exact + '…');
  });
});
