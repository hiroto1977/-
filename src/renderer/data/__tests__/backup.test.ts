import { describe, expect, it } from 'vitest';
import { PARAMETER_OVERRIDES_COLLECTION } from '../parameterOverrides';
import { SALES_COLLECTION } from '../sales';
import { KPI_ACTUALS_COLLECTION } from '../kpiActuals';
import { KPI_BUDGETS_COLLECTION } from '../budgetVariance';
import { BALANCE_SHEET_COLLECTION } from '../balanceSheet';
import { PROPERTIES_COLLECTION, HOLDINGS_COLLECTION } from '../investments';
import { readFileSync } from 'node:fs';
import {
  BACKUP_EXCLUSIONS,
  PARAMETER_OVERRIDES_COLLECTION_NAME,
  FINANCIAL_COLLECTION_NAMES,
  mergeRestoreConfirmMessage,
  serializeBackup,
  parseBackup,
  sha256Hex,
  BACKUP_VERSION,
  serializeEncryptedBackup,
  isEncryptedBackup,
  backupPassphraseTooShort,
  parseBackupFile,
  backupExportedAt,
  exportedAtLabel,
  planRestore,
  replaceRestoreConfirmMessage,
  restoreResultMessage,
  plaintextExposure,
  plaintextBackupConfirmMessage,
  PERSONAL_DATA_LABELS,
} from '../backup';
import { personalDataCollections } from '../collectionShapes';
import type { StoredRecord } from '../store';
import { encryptString } from '../../security/dataCrypto';
import { MIN_PASSWORD_LENGTH } from '../../security/vault';

const RECORDS: StoredRecord[] = [
  { id: 'a', collection: 'sales', createdAt: 2, updatedAt: 2, data: { amount: 100 } },
  { id: 'b', collection: 'kpi-actuals', createdAt: 1, updatedAt: 1, data: { revenue: 50 } },
];

describe('sha256Hex', () => {
  it('produces a stable 64-char hex digest', async () => {
    const h = await sha256Hex('abc');
    expect(h).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('serializeBackup', () => {
  it('wraps records in a versioned envelope with a timestamp + checksum', async () => {
    const json = await serializeBackup(RECORDS, new Date('2026-05-29T00:00:00Z'));
    const obj = JSON.parse(json);
    expect(obj.app).toBe('service-hub');
    expect(obj.version).toBe(BACKUP_VERSION);
    expect(obj.exportedAt).toBe('2026-05-29T00:00:00.000Z');
    expect(obj.records).toHaveLength(2);
    expect(obj.checksum).toBe(await sha256Hex(JSON.stringify(RECORDS)));
  });
});

describe('parseBackup', () => {
  it('round-trips serialize → parse', async () => {
    expect(await parseBackup(await serializeBackup(RECORDS))).toEqual(RECORDS);
  });

  it('rejects non-JSON', async () => {
    await expect(parseBackup('not json')).rejects.toThrow(/JSON/);
  });

  it('rejects a non-object top-level value (number / null)', async () => {
    // `typeof parsed !== 'object' || parsed === null` ガードを外す / && にする mutant は
    // 後続の app チェックや null 参照で別経路に逸れるため、'形式が不正' 文言で kill。
    await expect(parseBackup('123')).rejects.toThrow(/形式が不正/);
    await expect(parseBackup('null')).rejects.toThrow(/形式が不正/);
  });

  // 文言まで見る。checksum を必須にしてから、どの拒否も「何かで落ちる」点は
  // 同じになった。何を理由に断ったかが利用者に伝わることがここでの中身なので、
  // 理由ごとに固定する。
  it('rejects a foreign app envelope', async () => {
    await expect(
      parseBackup(JSON.stringify({ app: 'other', version: 1, records: [] })),
    ).rejects.toThrow(/このアプリのバックアップファイルではありません/);
  });

  it('rejects a newer version', async () => {
    await expect(
      parseBackup(JSON.stringify({ app: 'service-hub', version: BACKUP_VERSION + 1, records: [] })),
    ).rejects.toThrow(/版数/);
  });

  it('rejects a non-numeric version', async () => {
    // `typeof file.version !== 'number' || file.version > BACKUP_VERSION` を false 固定
    // する mutant は版数チェックを丸ごと飛ばすため、文字列版数で /版数/ を確認して kill。
    await expect(
      parseBackup(JSON.stringify({ app: 'service-hub', version: 'one', records: RECORDS })),
    ).rejects.toThrow(/版数/);
  });

  it('rejects a missing records array', async () => {
    await expect(parseBackup(JSON.stringify({ app: 'service-hub', version: 1 }))).rejects.toThrow(/records/);
  });

  it('detects tampering when records are altered but checksum is stale', async () => {
    const json = await serializeBackup(RECORDS);
    const obj = JSON.parse(json);
    // tamper: change an amount, keep the old checksum
    obj.records[0].data.amount = 999999;
    await expect(parseBackup(JSON.stringify(obj))).rejects.toThrow(/チェックサム不一致/);
  });

  it('is robust to reformatting (whitespace-only changes still verify)', async () => {
    const json = await serializeBackup(RECORDS);
    const reformatted = JSON.stringify(JSON.parse(json)); // collapse pretty-print
    expect(await parseBackup(reformatted)).toEqual(RECORDS);
  });

  // かつては checksum 無しを「旧バックアップ互換」として通していた。
  // git を辿るとこのファイルの最初のコミットから常に checksum を書いており、
  // 通す対象が存在しなかった。実際に効いていたのは「改ざんする側が
  // checksum の行を消せば検知を回避できる」という抜け道だけだった。
  it('checksum の無いファイルを拒否する (省略による検知回避を塞ぐ)', async () => {
    const stripped = JSON.stringify({ app: 'service-hub', version: 1, records: RECORDS });
    await expect(parseBackup(stripped)).rejects.toThrow(/完全性チェックサムがありません/);
  });

  // 「無い」と「合わない」を別の文言で断る。同じ文言にすると、無い方の
  // 判定を外しても不一致の側で落ちるので、判定が消えたことに気付けない。
  it('正規のバックアップから checksum だけ消しても復元できない', async () => {
    const obj = JSON.parse(await serializeBackup(RECORDS));
    delete obj.checksum;
    await expect(parseBackup(JSON.stringify(obj))).rejects.toThrow(/完全性チェックサムがありません/);
  });
});

describe('encrypted backup', () => {
  it('round-trips serialize(encrypted) → parse with the passphrase', async () => {
    const enc = await serializeEncryptedBackup(RECORDS, 'pw-123456789');
    expect(isEncryptedBackup(enc)).toBe(true);
    // 暗号化エンベロープも app で識別できる ('service-hub' を '' にする mutant を kill)。
    expect(JSON.parse(enc).app).toBe('service-hub');
    // ciphertext must not leak plaintext record content
    expect(enc).not.toContain('sales');
    expect(await parseBackup(enc, 'pw-123456789')).toEqual(RECORDS);
  });

  it('isEncryptedBackup distinguishes the encrypted flag from a valid payload', async () => {
    const enc = await serializeEncryptedBackup(RECORDS, 'pw-123456789');
    const payload = JSON.parse(enc).payload;
    // 有効な payload でも encrypted!==true なら false (左辺を true 固定する mutant を kill)。
    expect(isEncryptedBackup(JSON.stringify({ encrypted: false, payload }))).toBe(false);
    // encrypted===true でも payload が封緘形でなければ false (&& を || にする mutant を kill)。
    expect(isEncryptedBackup(JSON.stringify({ encrypted: true, payload: 'garbage' }))).toBe(false);
  });

  /*
   * 壊れたバックアップの復元は**日本語の理由**で断る。
   *
   * `parseBackup` は他のすべての失敗 (JSON でない / app が違う / 版数 /
   * checksum 不一致) に理由を付けているのに、`salt` と `iv` が base64 として
   * 読めない場合だけ **`atob` の DOMException("Invalid character") がそのまま
   * 画面へ出ていた** (2026-08-22 に実測)。`ct` は try の中なので正しい文言が
   * 出る —— 同じ関数の中で 3 つのうち 2 つだけ外に出ていた形。
   *
   * バックアップは利用者が選んだファイルで、他人から受け取ったものでもありうる。
   * 「パスワードが違う」のか「ファイルが壊れている」のかで次の行動が変わる。
   */
  it.each([
    ['salt', { salt: '###', iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAAAA' }],
    ['iv', { salt: 'AAAA', iv: '@@@', ct: 'AAAAAAAAAAAAAAAAAAAAAAAA' }],
  ])('%s が base64 として読めなければ、どの欄かまで言って断る', async (field, over) => {
    const bundle = { v: 1, kdf: 'PBKDF2-SHA256', iterations: 600_000, ...over };
    const text = JSON.stringify({ encrypted: true, payload: bundle });
    // **どの欄が壊れているか**まで見る。欄名が空になっても「暗号化データが
    // 壊れています（ が base64 として…）」で通ってしまうので、文言の型だけでは
    // 留まらない (実測で欄名の変異体が生き残った)。
    await expect(parseBackup(text, 'pw-123456789')).rejects.toThrow(
      new RegExp(`暗号化データが壊れています（${field} が base64`),
    );
    // プラットフォームの生の例外を出さない。
    await expect(parseBackup(text, 'pw-123456789')).rejects.not.toThrow(/Invalid character/);
  });

  it('中身 (ct) が壊れている場合は従来どおり「復号に失敗」', async () => {
    const bundle = {
      v: 1, kdf: 'PBKDF2-SHA256', iterations: 600_000,
      // salt は**正規の長さ** (16B)。短いと 2026-08-27 に足した下限検査が先に鳴り、
      // 「ct だけが壊れている」という当の場面を測れなくなる。
      salt: 'AAAAAAAAAAAAAAAAAAAAAA==', iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAAAA',
    };
    await expect(
      parseBackup(JSON.stringify({ encrypted: true, payload: bundle }), 'pw-123456789'),
    ).rejects.toThrow(/復号に失敗しました/);
  });

  it('isEncryptedBackup returns false for non-JSON (catch path)', () => {
    // catch ブロックを空にする / true を返す mutant を、明示的に false 期待で kill。
    expect(isEncryptedBackup('not json{')).toBe(false);
  });

  it('rejects an encrypted envelope whose payload is malformed', async () => {
    // password はあるが payload が封緘形でない → isEncryptedBundle ガードで弾く。
    // decryptString も同種ガードを持つが文言が「データ」なので、parseBackup 固有の
    // 「バックアップの形式が不正」で照合し、`if(!isEncryptedBundle)` を外す mutant を kill。
    await expect(
      parseBackup(JSON.stringify({ encrypted: true, payload: 'garbage' }), 'pw'),
    ).rejects.toThrow(/バックアップの形式が不正/);
  });

  it('requires a password to restore an encrypted backup', async () => {
    const enc = await serializeEncryptedBackup(RECORDS, 'pw-123456789');
    await expect(parseBackup(enc)).rejects.toThrow(/パスワードが必要/);
  });

  it('rejects a wrong passphrase', async () => {
    const enc = await serializeEncryptedBackup(RECORDS, 'pw-123456789');
    await expect(parseBackup(enc, 'nope')).rejects.toThrow(/復号に失敗/);
  });

  it('isEncryptedBackup is false for a plaintext backup', async () => {
    expect(isEncryptedBackup(await serializeBackup(RECORDS))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 手入力したデータがバックアップで往復すること
// ---------------------------------------------------------------------------

/**
 * 事業・任意の数値・置き換えは利用者が手で入れた**帳簿**なので、
 * バックアップから抜けると気付かないまま失われる。
 *
 * `exportAll` は collection を問わず全件を出すので原理的には入るが、
 * 復元側は `isSafeCollection` (`^[a-z][a-z0-9-]{0,63}$`) を通す。
 * **collection 名がその形から外れると、黙って捨てられる**。
 * 名前を変えたときにここで落ちるようにしておく。
 */
describe('手入力データのバックアップ往復', () => {
  const MANUAL_RECORDS: readonly StoredRecord[] = [
    {
      id: 'bu-1',
      collection: 'business-units',
      createdAt: 3,
      updatedAt: 3,
      data: { name: '物販事業', category: '小売', startedOn: '2024-04' },
    },
    {
      id: 'mm-1',
      collection: 'manual-metrics',
      createdAt: 2,
      updatedAt: 2,
      data: { scope: 'github', label: '想定客単価', value: 4800, unit: 'yen', businessId: 'bu-1' },
    },
    {
      id: 'mo-1',
      collection: 'manual-overrides',
      createdAt: 1,
      updatedAt: 1,
      data: { scope: 'overview', path: 'kpi.revenue', value: 12345678 },
    },
  ];

  it('3 つの collection が中身ごと往復する', async () => {
    const restored = await parseBackup(await serializeBackup(MANUAL_RECORDS));
    expect(restored).toEqual(MANUAL_RECORDS);
  });

  it('collection 名が復元側の規則を満たす（満たさないと黙って捨てられる）', () => {
    const safe = /^[a-z][a-z0-9-]{0,63}$/;
    for (const r of MANUAL_RECORDS) {
      expect(safe.test(r.collection), r.collection).toBe(true);
    }
  });

  it('事業と数値の結び付き (businessId) が保たれる', async () => {
    const restored = await parseBackup(await serializeBackup(MANUAL_RECORDS));
    const metric = restored.find((r) => r.collection === 'manual-metrics');
    const unit = restored.find((r) => r.collection === 'business-units');
    expect(metric?.data['businessId']).toBe(unit?.id);
  });

  it('置き換えの scope とパスが保たれる', async () => {
    const restored = await parseBackup(await serializeBackup(MANUAL_RECORDS));
    const ov = restored.find((r) => r.collection === 'manual-overrides');
    expect(ov?.data).toEqual({ scope: 'overview', path: 'kpi.revenue', value: 12345678 });
  });

  it('他のデータと混ざっていても失われない', async () => {
    const mixed = [...RECORDS, ...MANUAL_RECORDS];
    const restored = await parseBackup(await serializeBackup(mixed));
    expect(restored).toHaveLength(mixed.length);
    for (const c of ['business-units', 'manual-metrics', 'manual-overrides']) {
      expect(restored.some((r) => r.collection === c), c).toBe(true);
    }
  });
});

/*
 * **平文バックアップの SHA-256 が守るもの・守らないもの。**
 *
 * 2026-08-22 まで、モジュールの説明にも画面の文言にも
 * `docs/DATA_PROTECTION.md` にも「SHA-256 で**改ざん検知**」と書いてあった。
 * **鍵の無いハッシュを同じファイルの中に置いても、改ざんは検知できない** ——
 * 中身を書き換える人は、続けて checksum を計算し直すだけでよい。
 *
 * ここはその限界を**実行できる事実**として置いてある。文言だけ直すと、
 * 次に読んだ人が「せっかく checksum があるのだから改ざん検知と書こう」と
 * 戻しうる。この検査は**攻撃が成功することを期待している**ので、
 * 消さずに読むこと —— 直すべきは「守れる」という記述のほうではなく、
 * 改ざんが心配なら暗号化バックアップを使う、という運用のほうである。
 */
describe('平文バックアップの SHA-256 が守るもの・守らないもの', () => {
  it('【守らない】書き換えて checksum を計算し直すと、復元は通る', async () => {
    const original = await serializeBackup(RECORDS);
    const parsed = JSON.parse(original) as { checksum: string; records: StoredRecord[] };

    // 攻撃者の操作は 2 手だけ —— 中身を書き換え、checksum を計算し直す。
    parsed.records = [
      { id: 'a', collection: 'sales', createdAt: 2, updatedAt: 2, data: { amount: 999_999 } },
    ];
    parsed.checksum = await sha256Hex(JSON.stringify(parsed.records));

    const restored = await parseBackup(JSON.stringify(parsed));
    expect(restored).toHaveLength(1);
    expect(restored[0]!.data).toEqual({ amount: 999_999 });
  });

  /**
   * 記録の金額だけを書き換える (checksum は直さない)。
   *
   * 2026-12-28 まで、ここは `original.replace('100', '999999')` だった —— 最初に現れる「100」を替えるので、
   * 書き出した時刻 (`exportedAt`・記録より前に在り、checksum の外) のミリ秒が 100 のときは、**時刻のほうを書き換えて**
   * 記録は元のままになり、復元が通って検査が落ちた (全件の実行で 1 度出た・1 回の書き出しにつき 1/1000)。
   * 金額の欄を名指しして替え、替わったのが記録であることを確かめる。
   */
  const tamperAmount = (original: string): string => {
    const tampered = original.replace('"amount": 100', '"amount": 999999');
    expect(tampered).not.toBe(original);
    expect((JSON.parse(tampered) as { records: StoredRecord[] }).records[0]?.data).toEqual({ amount: 999_999 });
    return tampered;
  };

  it('【守る】checksum を直さずに書き換えれば落ちる (破損検知)', async () => {
    const original = await serializeBackup(RECORDS);
    await expect(parseBackup(tamperAmount(original))).rejects.toThrow(
      /チェックサム不一致/,
    );
  });

  it('★ 書き出した時刻のミリ秒が 100 でも、書き換えるのは記録の金額 (直す前の書き換え方は、時刻に当たって復元が通った)', async () => {
    const original = await serializeBackup(RECORDS, new Date('2026-12-28T10:10:10.100Z'));
    // 直す前の書き換え方: 最初の「100」は時刻のミリ秒で、記録は元のまま —— 復元が通る。
    const before = original.replace('100', '999999');
    expect((JSON.parse(before) as { records: StoredRecord[] }).records[0]?.data).toEqual({ amount: 100 });
    await expect(parseBackup(before)).resolves.toHaveLength(2);
    // 金額を名指しした書き換えは、落ちる。
    await expect(parseBackup(tamperAmount(original))).rejects.toThrow(/チェックサム不一致/);
  });

  it('【守る】失敗の文言が「改ざん」を主張していない', async () => {
    const original = await serializeBackup(RECORDS);
    await expect(parseBackup(tamperAmount(original))).rejects.toThrow(
      /破損/,
    );
    await expect(parseBackup(tamperAmount(original))).rejects.not.toThrow(
      /改ざん/,
    );
  });

  /*
   * **改ざんに耐えるのは暗号化バックアップのほう。** AES-GCM の認証タグは、
   * パスフレーズを知らない改変を復号の時点で落とす —— 上と違い、
   * 「計算し直す」手が無い。
   */
  it('暗号化バックアップは 1 バイト変えるだけで復号に失敗する', async () => {
    const enc = await serializeEncryptedBackup(RECORDS, 'correct horse battery staple');
    const env = JSON.parse(enc) as { payload: { ct: string } };
    const ct = env.payload.ct;
    // base64 の 1 文字を別の文字へ倒す (元と同じにならない選び方)。
    env.payload.ct = (ct[0] === 'A' ? 'B' : 'A') + ct.slice(1);

    await expect(
      parseBackup(JSON.stringify(env), 'correct horse battery staple'),
    ).rejects.toThrow();
  });

  it('暗号化バックアップは正しいパスフレーズなら往復する (誤検知しない)', async () => {
    const enc = await serializeEncryptedBackup(RECORDS, 'correct horse battery staple');
    const out = await parseBackup(enc, 'correct horse battery staple');
    expect(out).toEqual(RECORDS);
  });
});

/*
 * **画面の文言も留める。**
 *
 * 誤った主張が最後に残るのは利用者の目に触れる文字列である。ここが
 * 「SHA-256 で改ざん検知」に戻っても、`backup.ts` の検査は緑のままになる ——
 * 実装は正しいのに説明だけが嘘、という一番たちの悪い形になる。
 *
 * 語そのものは禁じられない (正しい文面でも「改ざんに備えるには」と出てくる)。
 * 代わりに**打ち消しの一文が在ること**を要求する。主張を戻す人は、
 * この一文を消さないと書けない。
 */
describe('バックアップ画面の文言 (誤った保証を書き戻せないように)', () => {
  const PANEL = readFileSync(
    new URL('../../components/BackupPanel.tsx', import.meta.url),
    'utf8',
  );

  it('SHA-256 は破損検知だと書いてある', () => {
    expect(PANEL).toContain('SHA-256 で破損検知');
  });

  it('改ざん検知ではないと明示的に打ち消している', () => {
    expect(PANEL).toContain('改ざん検知ではありません');
  });

  it('改ざんに備える道 (暗号化) を案内している', () => {
    expect(PANEL).toMatch(/AES-GCM/);
    expect(PANEL).toMatch(/パスワードを指定/);
  });

  /*
   * **不在の主張には、実行される標本を添える** (2026-09-15 · パス 293)。
   *
   * 否定の先読み `(?!ではありません)` が在るので、この規則は
   * 「当たりすぎ」と「当たらなさすぎ」の両方に外れうる —— 今の文面
   * (`SHA-256 で破損検知（改ざん検知ではありません）`) に当たってはならず、
   * 戻ってきた偽の主張 (`SHA-256 で改ざん検知`) には当たらねばならない。
   * どちらも `it` で主張する (注記は落ちない)。
   */
  const FALSE_TAMPER_CLAIM = /SHA-?256\s*(で|による)?\s*改ざん検知(?!ではありません)/;

  it('★ この規則が空でない (偽の主張に当たり、今の文面には当たらない)', () => {
    expect('SHA-256 で改ざん検知します', '偽の主張を捕まえられない').toMatch(FALSE_TAMPER_CLAIM);
    expect('SHA256による改ざん検知', 'ハイフン無し・助詞違いも捕まえる').toMatch(FALSE_TAMPER_CLAIM);
    expect('SHA-256 で破損検知（改ざん検知ではありません）', '今の文面に当たってしまう').not.toMatch(
      FALSE_TAMPER_CLAIM,
    );
  });

  it('「SHA-256 で改ざん検知」と書いていない', () => {
    expect(PANEL).not.toMatch(FALSE_TAMPER_CLAIM);
  });
});

/*
 * **範囲の主張を留める。**
 *
 * 画面は「この端末に保存された業務データ**全体**」と書いていたが、
 * `exportAll()` が読むのは記録ストア (`business-hub-data`) だけで、
 * ライブラリ (`business-hub-library`) と localStorage は触れていない。
 * 説明文の想定用途が **端末移行**なので、この食い違いは「移行して旧端末を
 * 消したら下書きと書類が消えていた」という取り返しの付かない形で出る。
 *
 * 中身ではなく主張を留める検査なので字面を見るしかない。見るのは
 * 「書き出されない保存先が挙がっているか」だけにして、言い回しは縛らない。
 */
describe('BACKUP_EXCLUSIONS (書き出されない保存先)', () => {
  it('別 DB のライブラリを挙げている', () => {
    expect(BACKUP_EXCLUSIONS.some((x) => x.includes('ライブラリ'))).toBe(true);
  });

  it('ブラウザ内に残る設定 (localStorage 側) を挙げている', () => {
    expect(BACKUP_EXCLUSIONS.some((x) => x.includes('会話履歴') || x.includes('下書き'))).toBe(true);
  });

  it('Vault 管理の API キーを挙げている', () => {
    expect(BACKUP_EXCLUSIONS.some((x) => x.includes('API'))).toBe(true);
  });

  it('空にできない (範囲を語らない状態へ戻さない)', () => {
    expect(BACKUP_EXCLUSIONS.length).toBeGreaterThanOrEqual(3);
  });
});

describe('暗号化バックアップの合言葉の下限 (パス 128)', () => {
  it('下限は保管庫のマスターパスワードと同じ 1 つ (12 文字)', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(12);
    expect(backupPassphraseTooShort('a'.repeat(MIN_PASSWORD_LENGTH))).toBeNull();
    expect(backupPassphraseTooShort('a'.repeat(MIN_PASSWORD_LENGTH - 1))).toContain('12 文字以上で設定してください');
    expect(backupPassphraseTooShort('')).toContain('保管庫のパスワードと同じ下限');
  });

  it('★ 短い合言葉では暗号化バックアップを作らない (11 文字は断り、12 文字は作る)', async () => {
    await expect(serializeEncryptedBackup(RECORDS, 'abc')).rejects.toThrow(/12 文字以上で設定してください/);
    await expect(serializeEncryptedBackup(RECORDS, 'a'.repeat(11))).rejects.toThrow(/12 文字以上/);
    const enc = await serializeEncryptedBackup(RECORDS, 'a'.repeat(12));
    expect(isEncryptedBackup(enc)).toBe(true);
    expect(await parseBackup(enc, 'a'.repeat(12))).toEqual(RECORDS);
  });

  it('対照: 復元は断らない —— 短い合言葉で作られた古いファイルは、その合言葉で開く', async () => {
    const inner = await serializeBackup(RECORDS);
    const legacy = JSON.stringify({ app: 'service-hub', encrypted: true, payload: await encryptString(inner, 'abc') });
    expect(isEncryptedBackup(legacy)).toBe(true);
    expect(await parseBackup(legacy, 'abc')).toEqual(RECORDS);
  });
});

describe('docs/DATA_PROTECTION.md の暗号化バックアップの節は実物の数字を書いている (パス 128)', () => {
  const DOC = readFileSync(new URL('../../../../docs/DATA_PROTECTION.md', import.meta.url), 'utf8');
  const section = DOC.slice(DOC.indexOf('**暗号化バックアップ (AES-GCM-256)**'), DOC.indexOf('**復元時の中身の形の検査**'));

  it('節が見つかり、反復回数は cryptoParams の実物 (60 万回) を言う', () => {
    expect(section.length).toBeGreaterThan(100);
    expect(section).toContain('60 万回');
    // 標本: 古い写し (21万回) はもう無い —— 上の肯定形が同じ節に当たっている
    expect(section).not.toContain('21万回');
    expect(DOC).not.toContain('21万回');
  });

  it('合言葉の下限 (保管庫と同じ 12 文字) と、復元は断らないことを書いている', () => {
    expect(section).toContain(`${MIN_PASSWORD_LENGTH} 文字`);
    expect(section).toContain('復元は古いファイルの短い合言葉も開く');
  });
});

describe('復元の計画 — 何が足され・残り・消えるか (パス 129)', () => {
  /**
   * **中身は形の検査 (`collectionShapes.ts`) を通る物にする** —— `planRestore` は
   * 2026-09-23 (パス 432) から `importAll` と同じ関門を先に通すので、欄の欠けた
   * スタブを渡すと「取り込めない」に数えられ、ここで測りたい id の突き合わせに届かない。
   * (通らない中身を渡したときの数え方は `restorePlanMatchesImport.test.ts` が見る。)
   */
  const env = (id: string, updatedAt: number): StoredRecord => ({
    id, collection: 'sales-entries', createdAt: updatedAt, updatedAt,
    data: { date: '2026-04-01', channel: 'amazon', amount: updatedAt, orders: 1 },
  });
  const EXISTING = [env('same-newer-here', 200), env('same-older-here', 100), env('only-here', 50)];
  const INCOMING = [env('same-newer-here', 100), env('same-older-here', 150), env('only-in-backup', 10)];

  it('parseBackupFile は書き出し時刻も返し、parseBackup は従来どおりレコードだけ', async () => {
    const json = await serializeBackup(RECORDS, new Date('2026-06-01T12:00:00Z'));
    const parsed = await parseBackupFile(json);
    expect(parsed.exportedAt).toBe('2026-06-01T12:00:00.000Z');
    expect(parsed.records).toEqual(RECORDS);
    expect(await parseBackup(json)).toEqual(RECORDS);
  });

  it('読めない exportedAt は null で、復元は断らない (時刻は表示にしか使わない)', async () => {
    const obj = JSON.parse(await serializeBackup(RECORDS)) as Record<string, unknown>;
    delete obj.exportedAt;
    const parsed = await parseBackupFile(JSON.stringify(obj));
    expect(parsed.exportedAt).toBeNull();
    expect(parsed.records).toEqual(RECORDS);
    expect(backupExportedAt('not a date')).toBeNull();
    expect(backupExportedAt(12345)).toBeNull();
    expect(backupExportedAt('2026-06-01T12:00:00Z')).toBe('2026-06-01T12:00:00Z');
    expect(exportedAtLabel(null)).toBe('書き出し時刻不明');
    expect(exportedAtLabel('2026-06-01T12:00:00Z')).toMatch(/^2026\/6\/1 .* 書き出し$/);
  });

  it('★ マージは、この端末の方が新しい id を書かない (toImport の外・件数は newerLocal)', () => {
    const plan = planRestore(EXISTING, INCOMING, 'merge', '2026-06-01T12:00:00Z', false);
    expect(plan.toImport.map((r) => r.id)).toEqual(['same-older-here', 'only-in-backup']);
    expect(plan).toMatchObject({ mode: 'merge', exportedAt: '2026-06-01T12:00:00Z', incoming: 3, existing: 3, added: 1, overwritten: 1, newerLocal: 1, localOnly: 1, lost: 0 });
  });

  it('対照: 同時刻は上書き (同じ中身のはず)・この端末にだけある id はマージでは残る (lost 0)', () => {
    const plan = planRestore([env('a', 100), env('only-here', 1)], [env('a', 100)], 'merge', null, false);
    expect(plan.toImport.map((r) => r.id)).toEqual(['a']);
    expect(plan).toMatchObject({ added: 0, overwritten: 1, newerLocal: 0, localOnly: 1, lost: 0 });
  });

  it('置換は全部書き、消える件数 = バックアップに無い + この端末の方が新しい', () => {
    const plan = planRestore(EXISTING, INCOMING, 'replace', null, false);
    expect(plan.toImport.map((r) => r.id)).toEqual(['same-newer-here', 'same-older-here', 'only-in-backup']);
    expect(plan).toMatchObject({ mode: 'replace', added: 1, overwritten: 1, newerLocal: 1, localOnly: 1, lost: 2 });
  });

  it('★ 置換の確認文は書き出し時刻・件数・消える件数を言い、元に戻せないと言う (消える物が無ければそう言う)', () => {
    const msg = replaceRestoreConfirmMessage(planRestore(EXISTING, INCOMING, 'replace', '2026-06-01T12:00:00Z', false));
    expect(msg).toContain('既存の業務データを全て削除してから復元します。');
    expect(msg).toMatch(/バックアップ: 2026\/6\/1 .* 書き出し・3 件/);
    expect(msg).toContain('この端末: 3 件 —— バックアップに無い 1 件と、この端末の方が新しい 1 件 (計 2 件) が消え、元に戻せません。');
    expect(msg).toContain('よろしいですか？');
    const safe = replaceRestoreConfirmMessage(planRestore([env('a', 100)], [env('a', 100)], 'replace', null, false));
    expect(safe).toContain('バックアップ: 書き出し時刻不明・1 件');
    expect(safe).toContain('この端末: 1 件 —— 消える記録はありません');
    expect(safe).not.toContain('元に戻せません');
  });

  it('結果の文は「N 件のレコードを復元しました」で始まる (importSizeGuard の pin) —— マージと置換で内訳が違う', () => {
    const merge = restoreResultMessage(planRestore(EXISTING, INCOMING, 'merge', null, false), 2, 0);
    // EXISTING は売上の記録を持つので、マージで加わった売上 2 件を結果が名指しする (threat: T-227)。
    expect(merge).toBe('2 件のレコードを復元しました（マージ: 追加 1・更新 1・この端末の方が新しい 1 件はそのまま）。既存の財務データに加わった記録: 売上 2 件。再読み込みで反映されます。');
    const replace = restoreResultMessage(planRestore(EXISTING, INCOMING, 'replace', null, false), 2, 1);
    expect(replace).toBe('2 件のレコードを復元しました（既存データは置換。消えた 2 件 = バックアップに無い 1 件 + この端末の方が新しかった 1 件）。1 件は形式が不正なため取り込みませんでした。再読み込みで反映されます。');
  });
});

describe('平文バックアップは、個人情報の件数を言ってから書く (パス 130)', () => {
  const rec = (collection: string, i: number): StoredRecord => ({ id: `${collection}-${i}`, collection, createdAt: i, updatedAt: i, data: {} });

  it('★ 個人情報を持つ collection の件数を数え、確認の文が件数・内訳・暗号化の道を言う', () => {
    const records = [rec('team-members', 1), rec('team-members', 2), rec('shigyo-contacts', 1), rec('sales-entries', 1), rec('bank-submission-settings', 1)];
    const x = plaintextExposure(records);
    expect(x.total).toBe(4);
    expect(x.parts.map((p) => `${p.collection}:${p.count}`)).toEqual(['team-members:2', 'shigyo-contacts:1', 'bank-submission-settings:1']);
    const msg = plaintextBackupConfirmMessage(x);
    expect(msg).toContain('平文 (暗号化なし) で書き出します');
    expect(msg).toContain('個人情報・機微な記録が 4 件入ります: チームメンバー (メールアドレス) 2 件・士業の連絡先 (電話番号・メールアドレス) 1 件・提出者情報 (代表者名・住所) 1 件。');
    expect(msg).toContain(`合言葉 (${MIN_PASSWORD_LENGTH} 文字以上) を入れて暗号化してください`);
    expect(msg).toContain('このまま平文で書き出しますか？');
  });

  it('対照: 個人情報の記録が無ければ確認しない (null) —— 売上だけの控えに合言葉を強いない', () => {
    const x = plaintextExposure([rec('sales-entries', 1), rec('kpi-actuals', 1)]);
    expect(x.total).toBe(0);
    expect(x.parts).toEqual([]);
    expect(plaintextBackupConfirmMessage(x)).toBeNull();
  });

  it('走査が出す collection には全部、表示名がある (欄を足した日に名前も要る) —— 逆も (古い表示名を残さない)', () => {
    const scanned = personalDataCollections().map((p) => p.collection);
    for (const c of scanned) expect(PERSONAL_DATA_LABELS[c], `${c} の表示名が無い`).toBeDefined();
    for (const c of Object.keys(PERSONAL_DATA_LABELS)) expect(scanned, `${c} は走査に出ない (古い表示名)`).toContain(c);
  });
});

describe('数値パラメータの上書きの復元 (threat: T-186)', () => {
  it('backup.ts が数える collection 名は parameterOverrides.ts の物と同じ', () => {
    expect(PARAMETER_OVERRIDES_COLLECTION_NAME).toBe(PARAMETER_OVERRIDES_COLLECTION);
  });
});

/**
 * **マージ復元が財務の記録を黙って足す** (2026-10-30 · パス 566 · threat: T-227 · 赤対青の演習 R1)。
 *
 * マージ復元は確認を出さない操作で、数値パラメータ (T-186) が入るときだけ鳴っていた。形式の合う
 * 売上・KPI の記録は、既に数字の在る端末でも**黙って足され**、その合計が金融機関提出用の書面 §2 へ
 * 手入力の印なしで流れた (第三者が配った「テンプレート」バックアップをマージ復元する筋)。
 * 直し: 既に記録の在る財務の collection にマージで記録が加わるとき、確認を鳴らし collection と件数を名乗る。
 */
describe('財務データへの黙ったマージ復元 (threat: T-227)', () => {
  const sale = (id: string, amount: number): StoredRecord => ({
    id, collection: 'sales-entries', createdAt: 1, updatedAt: 1,
    data: { date: '2026-04-01', channel: 'amazon', amount, orders: 1 },
  });

  it('backup.ts が数える財務の collection 名は、定義元の定数と同じ集合 (両方向)', () => {
    // 1 方向: 台帳の各名は、定義元の定数のどれか。逆: 定義元の定数は、どれも台帳に在る。
    const canonical = [
      SALES_COLLECTION, KPI_ACTUALS_COLLECTION, KPI_BUDGETS_COLLECTION,
      BALANCE_SHEET_COLLECTION, PROPERTIES_COLLECTION, HOLDINGS_COLLECTION,
    ];
    expect([...FINANCIAL_COLLECTION_NAMES].sort()).toEqual([...canonical].sort());
  });

  it('★ 既に売上の在る端末へ売上をマージ復元すると、確認が鳴り collection と件数を名乗る', () => {
    const existing = [sale('old-1', 1000)];
    const incoming = [sale('new-1', 9_999_999), sale('new-2', 8_888_888)];
    const plan = planRestore(existing, incoming, 'merge', null, false);
    expect(plan.financialWrites).toEqual([{ collection: 'sales-entries', count: 2 }]);
    const confirm = mergeRestoreConfirmMessage(plan);
    expect(confirm).not.toBeNull();
    expect(confirm).toContain('既にある財務データに、バックアップの記録が加わります（売上 2 件）');
    expect(confirm).toContain('金融機関提出用の書類の数字に反映されます');
    expect(restoreResultMessage(plan, 2, 0)).toContain('既存の財務データに加わった記録: 売上 2 件。');
  });

  it('★ 財務の件数は、その collection の記録だけを数える (同じ控えの財務でない記録や別の財務の記録を混ぜない)', () => {
    const member = (id: string): StoredRecord => ({ id, collection: 'team-members', createdAt: 1, updatedAt: 1, data: { name: '山田', email: `${id}@example.com`, role: 'member' } });
    const existing = [sale('old-1', 1000)];
    const incoming = [sale('new-1', 9_999_999), member('m-1'), member('m-2'), member('m-3')];
    const plan = planRestore(existing, incoming, 'merge', null, false);
    // 前提: 財務でない 3 件も取り込まれる (落ちていれば、混ぜたことにならない)。
    expect(plan.toImport).toHaveLength(4);
    expect(plan.financialWrites).toEqual([{ collection: 'sales-entries', count: 1 }]);
  });

  it('★ 対照 (直す前の黙り): 財務でない collection のマージは、既存が非空でも確認を鳴らさない', () => {
    const existing: StoredRecord[] = [{ id: 'm-1', collection: 'team-members', createdAt: 1, updatedAt: 1, data: { email: 'a@b.co' } }];
    const incoming: StoredRecord[] = [{ id: 'm-2', collection: 'team-members', createdAt: 1, updatedAt: 1, data: { email: 'c@d.co' } }];
    const plan = planRestore(existing, incoming, 'merge', null, false);
    expect(plan.financialWrites).toEqual([]);
    expect(mergeRestoreConfirmMessage(plan)).toBeNull();
  });

  it('★ 対照 (初回の復元): 空の端末への財務のマージは、水増しではないので鳴らさない', () => {
    const plan = planRestore([], [sale('new-1', 9_999_999)], 'merge', null, false);
    expect(plan.financialWrites).toEqual([]);
    expect(mergeRestoreConfirmMessage(plan)).toBeNull();
  });

  it('★ 置換は財務の追加を数えない (既に声高に確認し、全部を入れ替えるので「加わった」ではない)', () => {
    const plan = planRestore([sale('old-1', 1000)], [sale('new-1', 9_999_999)], 'replace', null, false);
    expect(plan.financialWrites).toEqual([]);
    expect(restoreResultMessage(plan, 1, 0)).not.toContain('既存の財務データに加わった記録');
  });
});
