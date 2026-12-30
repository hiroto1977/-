/**
 * Backup / restore — serialize the entire local record store to a single
 * JSON file the user can download (端末移行・災害復旧), and parse it back.
 *
 * バックアップに **SHA-256 チェックサム**を埋め込み、復元時に再計算して照合する。
 * チェックサムは records を正規化した JSON (`JSON.stringify(records)`) に対して
 * 計算するため、再フォーマット (整形/空白) には強く、内容の変化には反応する。
 *
 * ## これが検知するのは「破損」であって「改ざん」ではない
 *
 * 2026-08-22 まで、ここにも画面にも `docs/DATA_PROTECTION.md` にも
 * 「**改ざん検知**」と書いてあった。**鍵の無いハッシュを同じファイルの中に
 * 置いても、改ざんは検知できない** —— 中身を書き換える人は、続けて
 * checksum を計算し直すだけでよい。実測した (`backup.test.ts` の
 * 「平文バックアップの SHA-256 が守るもの・守らないもの」):
 *
 *     records を書き換え → checksum を計算し直す → **復元は通る**
 *     records を書き換え → checksum はそのまま     → 落ちる (破損検知は効く)
 *
 * 守れるのは、転送中の切り詰め・ディスクのビット反転・編集ミスといった
 * **意図しない壊れ方**である。これは価値のある保証なので checksum は残すし、
 * 省略も許さない (下記) —— が、「改ざんされていないことを確かめた」と
 * 利用者に思わせてはいけない。
 *
 * **改ざんに耐えるのは暗号化バックアップのほう。** AES-GCM の認証タグは
 * パスフレーズを知らない改変を復号の時点で落とす。改ざんを心配する用途では
 * パスワードを設定して書き出すのが正しい答えで、平文側に鍵の無い MAC を
 * 足しても意味は増えない (鍵の置き場が無い)。
 *
 * IndexedDB の読み書きは `store.exportAll()` / `store.importAll()`。
 */
import { dedupeById, importableRecordGate, type StoredRecord } from './store';
import { parseTimestamp } from '../../shared/isoDate';
import { encryptString, decryptString, isEncryptedBundle, type EncryptedBundle } from '../security/dataCrypto';
import { MIN_PASSWORD_LENGTH, meetsPasswordPolicy } from '../security/vault';
import { COLLECTION_SHAPES, personalDataCollections } from './collectionShapes';

export const BACKUP_VERSION = 1;

/**
 * このバックアップが **含まないもの**。画面の説明文はここを描く。
 *
 * ## なぜ定数にするか (2026-08-23 実測)
 *
 * 画面には「この端末に保存された業務データ**全体**」と書いてあったが、
 * `exportAll()` が読むのは記録ストア (`business-hub-data`) **だけ**である。
 * 実測した保存先は 3 つに分かれており、2 つは書き出されない:
 *
 * ```
 *   business-hub-data      記録ストア         ← 書き出される
 *   business-hub-library   書き出した書類の実体 ← **別 DB。一括の口が無い**
 *   localStorage           会話履歴・下書き 等  ← **触れていない**
 * ```
 *
 * 説明文が想定している用途が **端末移行**なので、ここの食い違いは
 * 「移行して旧端末を消したら下書きと書類が消えていた」という
 * **取り返しの付かない形**で出る。範囲を書かない「全体」は、
 * 安全側に読ませておいて実際は守っていない。
 *
 * 文言を画面の中に置くと、保存先が増えたときに置き去りになる。
 * 定数にして検査から見えるようにする。
 */
export const BACKUP_EXCLUSIONS: readonly string[] = [
  'API キー (Vault 管理のため)',
  'ライブラリの書き出し済みファイル (別データベース)',
  // **「ブラウザ内の設定」に埋めない。** ここには**プロキシの共有秘密**と
  // **保存先フォルダの許可**が入っており (`business-hub-preferences`)、
  // 下の行の例 (会話履歴・下書き・気分・ウォッチリスト) からは読み取れない。
  // 端末を移した人が「プロキシが動かない理由」を画面から知れるようにする。
  'プロキシの設定 (Worker の URL と共有秘密) と、保存先フォルダの許可',
  '会話履歴・DocStudio の下書き・気分の記録・ウォッチリストなどブラウザ内の設定',
];

export interface BackupFile {
  readonly app: 'service-hub';
  readonly version: number;
  readonly exportedAt: string;
  /**
   * SHA-256 hex of `JSON.stringify(records)`。**必須**。
   *
   * かつては省略可にしてあり、無ければ照合を飛ばしていた。それは
   * 「checksum の行を消すだけで照合を無効化できる」という意味で、
   * `alg: none` と同じ形をしていた。
   *
   * ただし**必須にしても得られるのは破損検知だけ**である (モジュール冒頭)。
   * 鍵が無いので、書き換えた側が計算し直せば通る。
   * 省略を許した理由は「旧バックアップ互換」だったが、git を辿ると
   * このファイルの最初のコミットから常に checksum を書いており、
   * **checksum の無いバックアップをこのアプリが作ったことは一度も無い**。
   * 守る対象が存在しない互換のために検知を捨てていた。
   */
  readonly checksum: string;
  readonly records: readonly StoredRecord[];
}

/** Encrypted backup envelope: the plaintext BackupFile JSON sealed with a
 *  passphrase (AES-GCM). `payload` is the dataCrypto bundle. */
export interface EncryptedBackupFile {
  readonly app: 'service-hub';
  readonly encrypted: true;
  readonly payload: EncryptedBundle;
}

/** SHA-256 hex digest of a string via WebCrypto (renderer/Node 18+ で利用可)。 */
export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function serializeBackup(
  records: readonly StoredRecord[],
  now: Date = new Date(),
): Promise<string> {
  const checksum = await sha256Hex(JSON.stringify(records));
  const file: BackupFile = {
    app: 'service-hub',
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    checksum,
    records,
  };
  return JSON.stringify(file, null, 2);
}

/**
 * 暗号化バックアップのパスフレーズが短すぎるときの文 (無ければ null)。
 *
 * **下限は保管庫のマスターパスワードと同じ 1 つ** (`vault.ts` の `MIN_PASSWORD_LENGTH` = 12)。
 * それまで保管庫は 12 文字以上を強制していたのに、同じデータを**外へ持ち出す**暗号化バックアップは
 * 1 文字でも「暗号化済み」を名乗っていた (2026-09-09 実測 —— パス 128)。PBKDF2 は 1 回の試行を
 * 遅くするだけで、1〜3 文字の合言葉の総当たりは秒で終わる。バックアップファイルは最も持ち出され
 * やすい流出経路 (docs/DATA_PROTECTION.md 5) なので、書き出しの側で断る。**復元は断らない** ——
 * 古いファイルの短い合言葉も開ける (開けなくなる方が事故)。
 */
export function backupPassphraseTooShort(password: string): string | null {
  // **下限の規則そのものを写さない** (2026-09-14 · パス 252)。2026-09-09 (パス 128) は
  // 定数だけを共有し、`>=` の式はここに書き直していた —— その式が
  // `password.length` (コード単位) だったので、`'😀'.repeat(6)` (実文字数 6) が
  // 「12 文字以上」の合言葉として通っていた。式ごと `meetsPasswordPolicy` を読む。
  if (meetsPasswordPolicy(password)) return null;
  return `暗号化バックアップのパスワードは ${MIN_PASSWORD_LENGTH} 文字以上で設定してください（保管庫のパスワードと同じ下限です。短い合言葉は総当たりで開きます）`;
}

/** Encrypt a backup with a passphrase (AES-GCM). The plaintext is a normal
 *  BackupFile (with its SHA-256 integrity intact) so decryption yields a file
 *  that still verifies. 短い合言葉は断る (`backupPassphraseTooShort`)。 */
export async function serializeEncryptedBackup(
  records: readonly StoredRecord[],
  password: string,
  now: Date = new Date(),
): Promise<string> {
  const tooShort = backupPassphraseTooShort(password);
  if (tooShort !== null) throw new Error(tooShort);
  const inner = await serializeBackup(records, now);
  const payload = await encryptString(inner, password);
  const envelope: EncryptedBackupFile = { app: 'service-hub', encrypted: true, payload };
  return JSON.stringify(envelope, null, 2);
}

/** Whether a backup file is encrypted (needs a passphrase to restore). */
export function isEncryptedBackup(text: string): boolean {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    // parsed が null (JSON.parse('null')) のとき `?.` を外すと parsed.encrypted で
    // 例外になるが、その場合も下の catch で false を返すため、`?.`↔`.` は equivalent。
    // Stryker disable next-line OptionalChaining
    return parsed?.encrypted === true && isEncryptedBundle(parsed.payload);
  } catch {
    return false;
  }
}

/**
 * Parse + validate a backup file. Throws a user-facing message if the envelope
 * is wrong or the integrity checksum fails. Returns the records array and the
 * export time (`exportedAt`; null when unreadable — パス 129) (record-level validation is done by `store.importAll`, which drops malformed
 * entries). checksum が無いファイルは**拒否する** (理由は BackupFile.checksum)。
 *
 * Encrypted backups require `password`; it is ignored for plaintext files.
 */
export async function parseBackupFile(text: string, password?: string): Promise<ParsedBackup> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('バックアップファイルが JSON として読めません');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('バックアップ形式が不正です');
  }

  // Encrypted envelope → decrypt to the inner plaintext, then re-parse.
  const maybeEnc = parsed as Partial<EncryptedBackupFile>;
  if (maybeEnc.encrypted === true) {
    if (!password) throw new Error('暗号化バックアップの復元にはパスワードが必要です');
    if (!isEncryptedBundle(maybeEnc.payload)) throw new Error('暗号化バックアップの形式が不正です');
    const inner = await decryptString(maybeEnc.payload, password);
    return parseBackupFile(inner);
  }

  const file = parsed as Partial<BackupFile>;
  if (file.app !== 'service-hub') throw new Error('このアプリのバックアップファイルではありません');
  if (typeof file.version !== 'number' || file.version > BACKUP_VERSION) {
    throw new Error('対応していないバックアップ版数です');
  }
  if (!Array.isArray(file.records)) throw new Error('records 配列がありません');

  // 破損検知: records と照合する。**改ざん検知ではない** (モジュール冒頭)。
  // **checksum が無いファイルは受け付けない。** 省略を許すと、
  // checksum の行を消すだけで照合ごと飛ばせる。
  if (typeof file.checksum !== 'string') {
    throw new Error('完全性チェックサムがありません (このアプリが作ったバックアップではありません)');
  }
  const actual = await sha256Hex(JSON.stringify(file.records));
  if (actual !== file.checksum) {
    throw new Error('バックアップファイルが破損しています (チェックサム不一致)');
  }

  return { exportedAt: backupExportedAt(file.exportedAt), records: file.records as StoredRecord[] };
}

/** レコードだけ要る呼び出し (検査・互換)。 */
export async function parseBackup(text: string, password?: string): Promise<readonly StoredRecord[]> {
  return (await parseBackupFile(text, password)).records;
}

/**
 * 復元の入口が読むもの —— レコードと、**書き出した時刻**。(2026-09-09 · パス 129)
 *
 * `parseBackup` はレコードだけを返していたので、画面は「どのバックアップか」を利用者に
 * 言えず、置換の確認は「既存の業務データを全て削除してから復元します」の一文だけだった。
 * `exportedAt` は最初の版から書いてある (`serializeBackup`)。読めない形 (手で直した JSON) は
 * null —— 復元は断らない (時刻は表示にしか使わない)。
 */
export interface ParsedBackup {
  readonly exportedAt: string | null;
  readonly records: readonly StoredRecord[];
}

/** ISO 文字列として読める時刻だけ通す。 */
export function backupExportedAt(v: unknown): string | null {
  // 読めるかの判定は `shared/isoDate.ts` の 1 つを通す (パス 185)。
  // ここが「読めない時刻を断る」唯一の場所だった —— 規準はここに在り、
  // 刷る側の 6 か所が知らなかった。
  return typeof v === 'string' && parseTimestamp(v) !== null ? v : null;
}

/** 復元の計画に要る封筒。中身は見ない —— 封緘済みでも id と時刻は平文 (`exportAll` で読める)。 */
export interface RestoreEnvelope {
  readonly id: string;
  readonly updatedAt: number;
  /**
   * この端末の行の collection (2026-10-15 · パス 522 · threat: T-048)。控えの同じ id が
   * **別の collection** を名乗るなら、マージでは書かず (`importAll` も同じ規則)、置換では
   * この端末の行が消えて別物が入る —— どちらも「更新」ではない。`exportAll()` の封筒は
   * 必ずこれを持つ (任意にすると「無ければ照合を飛ばす」枝が生え、その枝は実物では
   * 到達しないので変異検査に等価変異体として残る —— パス 522)。
   */
  readonly collection: string;
}

export type RestoreMode = 'merge' | 'replace';

/**
 * 復元で何が足され・上書きされ・残り・消えるか —— **書く前に**数える。
 *
 * 2026-09-09 まで、復元は `importAll` に全件を渡していた (`put` = id ごとの upsert)。
 * 2 つの形で利用者の記録が黙って戻っていた:
 *
 *   マージ: バックアップを取った**後に**直した記録 (同じ id・この端末の updatedAt の方が新しい)
 *           が、バックアップの古い中身で上書きされる —— 「マージ」は足すだけに読める。
 *   置換:   確認は一文だけで、消える件数 (バックアップに無い記録・この端末の方が新しい記録) を
 *           言わない。3 か月前のファイルを選んだ人は、3 か月分を失うと知らずに「OK」を押す。
 *
 * マージは id ごとに**新しい方を残す** (この端末の方が新しい id は書かない)。置換は全部書くが、
 * 確認が消える件数を言う (`replaceRestoreConfirmMessage`)。
 *
 * 数えるのは id と updatedAt だけ —— 中身は封緘済みで見られないことがあるし、時刻で足りる。
 * 削除の墓標は無いので、この端末で消した記録はマージで戻る (REMAINING_WORK パス 129「残る物」)。
 */
export interface RestorePlan {
  readonly mode: RestoreMode;
  readonly exportedAt: string | null;
  /** バックアップの件数 (ファイルに在った全件) / この端末の件数。 */
  readonly incoming: number;
  readonly existing: number;
  /**
   * バックアップに在るが**取り込めない**件数 (形式不正)。判定は `importAll` と同じ
   * `isImportableRecord`。下の数はすべて**この分を除いた**後の数である (パス 432)。
   */
  readonly dropped: number;
  /** バックアップにあってこの端末に無い id —— 足される。 */
  readonly added: number;
  /** 両方にあり、バックアップの方が新しいか同時刻 —— バックアップの中身になる。 */
  readonly overwritten: number;
  /** 両方にあり、この端末の方が新しい —— マージでは残し、置換では消える。 */
  readonly newerLocal: number;
  /** この端末にだけある id (バックアップに 1 件も無い) —— マージでは残り、置換では消える。 */
  readonly localOnly: number;
  /**
   * バックアップに同じ id が在るのに、その記録が**取り込めない**件数 ——
   * 置換では消える (消してから、入れる物が無い)。マージでは残る。
   *
   * 2026-09-23 まで、この件数は `overwritten` (= バックアップの中身になる) に数えられていた。
   * 実測: 確認文が「**消える記録はありません**」と述べ、押すとその記録が消えた (パス 432)。
   */
  readonly unusableLocal: number;
  /**
   * 控えの同じ id が**別の collection** を名乗る件数 (2026-10-15 · パス 522 · threat: T-048)。
   * マージでは書かない (この端末の行が残る)・置換ではこの端末の行が消えて控えの行が入る
   * (`lost` に数える)。「更新」には数えない —— 更新は同じ記録の新しい中身であって、別の
   * collection の行で置き換えることではない。
   */
  readonly collectionClash: number;
  /** 控えの中で同じ id が 2 度以上現れた分 (後の行が勝つ = `put` と同じ)。`incoming` には数え、入る数には数えない。 */
  readonly duplicateIds: number;
  /** 置換で失う (元に戻せない) 件数 = localOnly + newerLocal + unusableLocal + collectionClash。マージでは 0。 */
  readonly lost: number;
  /**
   * 実際に書く物のうち、数値パラメータ (法定税率・しきい値など、計算に使う数字) の上書きの件数
   * (threat: T-186)。これは**画面の計算と書類の検査の入力**で、売上の行とは意味が違う ——
   * 細工した控えをマージ復元させると、確認なしに標準税率などを書き換えられた (実測は偽の保管層)。
   */
  readonly parameterOverrides: number;
  /**
   * 既に記録の在る財務の collection に、このマージ/置換で**書かれる**記録の件数 (threat: T-227)。
   * collection ごと・0 件の物は挙げない・`FINANCIAL_COLLECTION_NAMES` の順。
   * **店が非空のときだけ**数える —— 空の端末への初回の復元 (自分の控えを戻す正当な流れ) は
   * 数字の水増しではないので確認で煩わさない。これが 0 件でない財務データへ記録が加わるときに
   * マージの確認を鳴らす (数値パラメータの注意と並べて出す)。
   */
  readonly financialWrites: readonly { readonly collection: string; readonly count: number }[];
  /** 実際に書く物 —— マージでは newerLocal を除き、置換では全部。 */
  readonly toImport: readonly StoredRecord[];
}

/** 数値パラメータの上書きの collection 名 (`parameterOverrides.ts` の `PARAMETER_OVERRIDES_COLLECTION` と同じ。検査が結ぶ)。 */
export const PARAMETER_OVERRIDES_COLLECTION_NAME = 'parameter-overrides';

/**
 * 金融機関提出用の書類・売上集計の数字へ流れる財務の collection (2026-10-30 · パス 566 · threat: T-227)。
 *
 * ★ **マージ復元は確認を出さない操作だった** —— `mergeRestoreConfirmMessage` は数値パラメータ
 *   (T-186) が入るときだけ鳴り、形式の合う**売上・KPI の記録**がマージで**黙って足されて**いた。
 *   既に数字の在る端末で、第三者が配った「テンプレート」バックアップをマージ復元すると、
 *   売上の行が水増しされ、その合計が金融機関提出用の書面 §2 へ **手入力の印なし**で流れる
 *   (`manualOverrideNote` は手入力の上書きだけを印す —— 復元した記録は印さない)。実測 3/3。
 *
 *   各名は定義元の定数と同じ (下の `financialCollectionLabel` の鍵も同じ集合)。
 *   `backup.test.ts` が定義元の定数と**両方向**に結ぶ —— 新しい財務の collection が増えたのに
 *   ここへ足し忘れれば、その collection の黙ったマージ復元が戻る。
 */
export const FINANCIAL_COLLECTION_NAMES = [
  'sales-entries',
  'kpi-actuals',
  'kpi-budgets',
  'balance-sheet',
  'realestate-properties',
  'mutualfund-holdings',
] as const;

/** 財務の collection の、利用者に見せる名前。確認文と結果の文が読む。 */
const FINANCIAL_COLLECTION_LABELS: Record<string, string> = {
  'sales-entries': '売上',
  'kpi-actuals': 'KPI 実績',
  'kpi-budgets': 'KPI 予算',
  'balance-sheet': '貸借対照表',
  'realestate-properties': '不動産',
  'mutualfund-holdings': '投資信託',
};

export function planRestore(
  existing: readonly RestoreEnvelope[],
  incoming: readonly StoredRecord[],
  mode: RestoreMode,
  exportedAt: string | null,
  /** 封緘済みを受けてよいか —— `importAll` と同じ答え (`RecordStore.acceptsSealedRecords()`)。パス 511。 */
  acceptSealed: boolean,
): RestorePlan {
  const local = new Map<string, RestoreEnvelope>();
  for (const r of existing) local.set(r.id, r);
  // **入るのはこれだけ。** 関門は `importAll` と同じ 1 つ (`isImportableRecord`) ——
  // 2 つ書くと、数える側と実行する側が割れる (パス 432)。同じ id は後の行が勝つので
  // 1 件へ畳んでから数える (`dedupeById` —— `importAll` と同じ · T-048)。
  // threat: T-067 —— **順序も `importAll` と同じ: 関門 → 畳む** (2026-10-15 · パス 523)。
  // 2026-10-15 までここは畳んでから関門を通していた (`importAll` は関門を通してから畳む) ので、
  // 同じ id が「正しい行 → 後ろに壊れた写し」と並ぶ控えでは、計画は後の壊れた写しだけを残して
  // 「形式不正 1 件」と数え **正しい行を捨て** (`toImport` が空)、`importAll` へ直に渡せば入っていた。
  // パネルは `plan.toImport` を渡すので、利用者には正しい行が消えて見えた (実測)。
  const valid = incoming.filter(importableRecordGate(acceptSealed));
  const usable = dedupeById(valid);
  const fileIds = new Set<string>();
  for (const rec of incoming) fileIds.add(rec.id);
  const usableIds = new Set<string>();
  let added = 0;
  let overwritten = 0;
  let newerLocal = 0;
  let collectionClash = 0;
  const toImport: StoredRecord[] = [];
  for (const rec of usable) {
    usableIds.add(rec.id);
    const mine = local.get(rec.id);
    if (mine === undefined) {
      added += 1;
      toImport.push(rec);
    } else if (mine.collection !== rec.collection) {
      // 別の collection の行が同じ id を名乗る —— マージでは書かない (importAll も書かない)。
      // 置換では消してから入れるので入るが、この端末の行は**失われる** (下で lost に数える)。
      collectionClash += 1;
      if (mode === 'replace') toImport.push(rec);
    } else if (mine.updatedAt > rec.updatedAt) {
      newerLocal += 1;
      if (mode === 'replace') toImport.push(rec);
    } else {
      overwritten += 1;
      toImport.push(rec);
    }
  }
  let localOnly = 0;
  let unusableLocal = 0;
  for (const id of local.keys()) {
    if (usableIds.has(id)) continue;
    // バックアップに同じ id が在るのに取り込めない物と、そもそも無い物は**別に数える** ——
    // 確認文がどちらの理由で消えるのかを言い分けるため。
    if (fileIds.has(id)) unusableLocal += 1;
    else localOnly += 1;
  }
  let lost = 0;
  if (mode === 'replace') lost = localOnly + newerLocal + unusableLocal + collectionClash;
  // 財務の collection へ書かれる記録 (threat: T-227)。**マージのときだけ・既にその collection に
  // 記録が在るときだけ**数える —— 置換は既に「全部消してから復元する」と声高に確認するし
  // (`replaceRestoreConfirmMessage`)、空の端末への初回の復元は数字の水増しではない。
  // R1 が指した穴は**黙ったマージ**だけなので、ここもマージに限る。順序は `FINANCIAL_COLLECTION_NAMES`。
  // 問うのは「その collection に既に 1 件でも在るか」だけなので、件数ではなく集合で持つ
  // (件数で持つと、数え方を変えても答えが変わらない等価の変異体が残った —— 2026-12-09 実測)。
  const existingCollections = new Set<string>(existing.map((r) => r.collection));
  const financialWrites: { collection: string; count: number }[] = [];
  if (mode === 'merge') {
    for (const collection of FINANCIAL_COLLECTION_NAMES) {
      if (!existingCollections.has(collection)) continue;
      const count = toImport.filter((r) => r.collection === collection).length;
      if (count > 0) financialWrites.push({ collection, count });
    }
  }
  return {
    mode, exportedAt,
    incoming: incoming.length, existing: existing.length, dropped: incoming.length - valid.length,
    duplicateIds: valid.length - usable.length,
    added, overwritten, newerLocal, localOnly, unusableLocal, collectionClash, lost,
    parameterOverrides: toImport.filter((r) => r.collection === PARAMETER_OVERRIDES_COLLECTION_NAME).length,
    financialWrites,
    toImport,
  };
}

/** 書き出し時刻の表示 (端末のロケール)。null は「書き出し時刻不明」。 */
export function exportedAtLabel(exportedAt: string | null): string {
  const at = parseTimestamp(exportedAt);
  return at === null ? '書き出し時刻不明' : `${at.toLocaleString('ja-JP')} 書き出し`;
}

/**
 * 置換の確認文 —— **何件消えるか**を言う。一文だけの確認は、何も言っていないのと同じ。
 * 消える物が無いときはそう言う (「消える記録はありません」) —— 空欄ではなく明示。
 *
 * ★ **数えるのは「入る物」でなければならない** (2026-09-23 · パス 432)。
 *   2026-09-23 まで `planRestore` はファイルの全件で id を突き合わせており、
 *   `importAll` が形で落とす記録も「バックアップの中身になる」に数えていた。
 *   実測 (直す前・同じ id の控えが形式不正・置換):
 *
 *     確認文  「この端末: 1 件 —— **消える記録はありません** (…バックアップの方が新しいか同時刻です)。」
 *     押した後 ストア **0 件**・結果の文も「消えた **0 件**」
 *
 *   **利用者が頼った当の 1 文が偽**で、記録は元に戻せない。だから確認は
 *   「取り込めない件数」と「その id が消えること」を別々に述べる。
 *   取り込めない物が 0 件なら文面は 1 字も変わらない。
 */
/**
 * 数値パラメータの上書きが入るときの注意 (threat: T-186)。入らなければ null。
 * マージは確認を出さない操作だったので、これが入るときだけ確認を出す。置換の確認にも同じ文を足す。
 */
export function parameterOverrideNotice(plan: RestorePlan): string | null {
  if (!(plan.parameterOverrides > 0)) return null;
  return `数値パラメータ（税率・しきい値など、計算に使う数字）の上書きが ${plan.parameterOverrides} 件入ります。入ると、画面の計算と書類の検査に使う値がバックアップの値に変わります。心当たりが無ければ取り消してください。`;
}

/**
 * 既に数字の在る財務の collection に記録が加わるときの注意 (threat: T-227)。加わらなければ null。
 * マージは確認を出さない操作だったので、これが入るときだけ確認を出す (数値パラメータの注意と並べる)。
 * collection と件数を名乗る —— 「追加 N 件」だけでは、どの数字が動くのか読む側に分からない。
 */
export function financialMergeNotice(plan: RestorePlan): string | null {
  if (plan.financialWrites.length === 0) return null;
  const parts = plan.financialWrites.map((w) => `${FINANCIAL_COLLECTION_LABELS[w.collection] ?? w.collection} ${w.count} 件`);
  return (
    `既にある財務データに、バックアップの記録が加わります（${parts.join('・')}）。`
    + 'これらは売上集計や金融機関提出用の書類の数字に反映されます。心当たりが無ければ取り消してください。'
  );
}

/** マージ復元の確認文。数値パラメータも財務データへの追加も無ければ null (今までどおり確認しない)。 */
export function mergeRestoreConfirmMessage(plan: RestorePlan): string | null {
  if (plan.mode !== 'merge') return null;
  const notices = [parameterOverrideNotice(plan), financialMergeNotice(plan)].filter(
    (x): x is string => x !== null,
  );
  if (notices.length === 0) return null;
  return [...notices, `バックアップ: ${exportedAtLabel(plan.exportedAt)}・${plan.incoming} 件`, 'よろしいですか？'].join('\n');
}

export function replaceRestoreConfirmMessage(plan: RestorePlan): string {
  const reasons = [
    `バックアップに無い ${plan.localOnly} 件`,
    `この端末の方が新しい ${plan.newerLocal} 件`,
    // 形式不正の控えは「上書き」ではなく**消えるだけ** —— 消してから入れる物が無い。
    ...(plan.unusableLocal > 0 ? [`バックアップ側が形式不正で入れ替えられない ${plan.unusableLocal} 件`] : []),
    // 別の collection の行が同じ id を名乗る —— 消えて別物が入る (「更新」ではない · T-048)。
    ...(plan.collectionClash > 0 ? [`バックアップ側が別の種類の記録で同じ id を名乗る ${plan.collectionClash} 件`] : []),
  ];
  const loss =
    plan.lost === 0
      ? '消える記録はありません (この端末の記録は全てバックアップにあり、バックアップの方が新しいか同時刻です)。'
      : `${reasons.join('と、')} (計 ${plan.lost} 件) が消え、元に戻せません。`;
  const unusable = plan.dropped > 0 ? `（うち ${plan.dropped} 件は形式が不正で取り込めません）` : '';
  return [
    '既存の業務データを全て削除してから復元します。',
    `バックアップ: ${exportedAtLabel(plan.exportedAt)}・${plan.incoming} 件${unusable}`,
    `この端末: ${plan.existing} 件 —— ${loss}`,
    ...(parameterOverrideNotice(plan) === null ? [] : [parameterOverrideNotice(plan) as string]),
    'よろしいですか？',
  ].join('\n');
}

/**
 * **取り込める記録が 1 件も無い控えでの置換は、訊く前に断る** (2026-09-23 · パス 432)。
 *
 * 置換は「既存を全部消してから復元する」操作で、**消す方は必ず成功し、入れる方は
 * 形の検査を通った物だけが入る**。全件が形式不正なら結果は「全部消えて、何も入らない」 ——
 * それは復元ではない。しかもアプリは**訊く前にそれを知っている** (判定は純関数で、
 * 記録は手元に在る)。だから確認を出さずに断る。
 *
 * 消したいだけの利用者には**別の操作子が在る**ので、その名前を言う
 * (法則 `escape-hatch-stays-open`)。マージは何も消さないので対象外 ——
 * そちらは今までどおり「0 件復元しました…N 件は形式が不正」と結果で述べる。
 *
 * 断る理由が無ければ null。
 */
export function unusableBackupRefusal(plan: RestorePlan): string | null {
  if (plan.mode !== 'replace') return null;
  if (plan.dropped === 0 || plan.dropped !== plan.incoming) return null;
  return (
    `このバックアップは ${plan.incoming} 件すべてが形式不正で、取り込める記録が 1 件もありません。`
    + `置換すると、この端末の ${plan.existing} 件を消して何も入らないため復元しませんでした。`
    + '別のバックアップファイルを選んでください。業務データを消したいだけなら、'
    + '設定の「すべてのデータを削除」をお使いください。'
  );
}

/**
 * 復元の結果の文。`${imported} 件のレコードを復元しました` で始まる
 * (`importSizeGuard.test.ts` がこの形を留めている)。`dropped` は importAll が形で捨てた件数。
 */
export function restoreResultMessage(plan: RestorePlan, imported: number, dropped: number): string {
  // **件数が読めなければ数字を出さない。** 実測では `imported` が非有限のとき
  // 「**NaN 件**のレコードを復元しました」という報告になっていた (走査は関門に
  // 出てくる `dropped` しか挙げず、文に埋まる `imported` は挙げなかった側)。
  const importedLabel = Number.isFinite(imported) ? `${imported} 件` : '不明な件数';
  const droppedNote = Number.isFinite(dropped) && dropped > 0 ? `${dropped} 件は形式が不正なため取り込みませんでした。` : '';
  // 消えた理由は**確認文と同じ 3 つ**を同じ順序で並べる (形式不正が 0 件なら文面は変わらない)。
  const unusable = plan.unusableLocal > 0 ? ` + バックアップ側が形式不正だった ${plan.unusableLocal} 件` : '';
  // 確認文と同じ 4 つ目 (T-048) —— 別の種類の記録が同じ id を名乗った分。
  const clash = plan.collectionClash > 0 ? ` + バックアップ側が別の種類の記録で同じ id を名乗った ${plan.collectionClash} 件` : '';
  const detail =
    plan.mode === 'replace'
      ? `既存データは置換。消えた ${plan.lost} 件 = バックアップに無い ${plan.localOnly} 件 + この端末の方が新しかった ${plan.newerLocal} 件${unusable}${clash}`
      : `マージ: 追加 ${plan.added}・更新 ${plan.overwritten}・この端末の方が新しい ${plan.newerLocal} 件はそのまま`;
  const overrides = plan.parameterOverrides > 0 ? `数値パラメータの上書き ${plan.parameterOverrides} 件を含みます。` : '';
  // 既にある財務データに加わった記録を名指しで述べる (threat: T-227)。0 件なら文面は変わらない。
  const financial =
    plan.financialWrites.length > 0
      ? `既存の財務データに加わった記録: ${plan.financialWrites
          .map((w) => `${FINANCIAL_COLLECTION_LABELS[w.collection] ?? w.collection} ${w.count} 件`)
          .join('・')}。`
      : '';
  return `${importedLabel}のレコードを復元しました（${detail}）。${droppedNote}${overrides}${financial}再読み込みで反映されます。`;
}

/**
 * 平文バックアップが**さらす物**を、書く前に数える (2026-09-09 · パス 130)。
 *
 * 合言葉が空なら書き出しは平文で、`docs/DATA_PROTECTION.md` が「バックアップファイルは最も
 * 持ち出されやすい流出経路」と言うファイルに、チームメンバーのメールアドレス・士業の連絡先の
 * 電話番号・提出者情報の住所が**そのまま**入る。2026-09-09 まで画面は「（任意）」の欄を
 * 空のまま押せば黙って平文を書いた —— 何が入るかは言わなかった。
 *
 * どの collection が個人情報を持つかは `collectionShapes.personalDataCollections()` が
 * 欄の名前から導く。ここは件数を数え、確認の文を組む。個人情報の記録が 0 件なら確認は要らない
 * (null) —— 売上だけの控えに合言葉を強いる理由は無い。
 */
export interface PlaintextExposure {
  readonly total: number;
  readonly parts: readonly { readonly collection: string; readonly label: string; readonly count: number }[];
}

/** 持ち出すと困る記録を持つ collection の表示名。走査か台帳が新しい collection を見つけたら、ここにも名前が要る (検査が留める)。 */
export const PERSONAL_DATA_LABELS: Readonly<Record<string, string>> = {
  'team-members': 'チームメンバー (メールアドレス)',
  'shigyo-contacts': '士業の連絡先 (電話番号・メールアドレス)',
  'bank-submission-settings': '提出者情報 (代表者名・住所)',
  'shigyo-consultations': '士業の相談記録 (相談日・相談テーマ)',
  'shigyo-documents': '士業の書類記録 (書類名・日付)',
  'mentor-sessions': '専属カウンセラーの記録 (聞き取り・チェックイン・同僚との関係)',
  'work-assignments': '業務の割当 (メンバーごとの業務名と週の時間)',
  'agent-memory': 'パーソナルエージェントの記憶 (「覚えて」と話しかけた内容)',
  'claim-cases': 'クレーム一次対応の記録 (伏せた文面・受け付けた日・内容と求め)',
  projects: 'プロジェクト (名前・目的・責任者)',
  'project-tasks': 'プロジェクトのタスク (担当・期限・メモ)',
  'project-issues': 'プロジェクトの困りごと',
  resumes: '履歴書 (氏名・生年月日・住所・電話番号・学歴・職歴)',
};

export function plaintextExposure(records: readonly { readonly collection: string }[]): PlaintextExposure {
  const parts: { collection: string; label: string; count: number }[] = [];
  for (const { collection } of personalDataCollections()) {
    const count = records.filter((r) => r.collection === collection).length;
    if (count > 0) parts.push({ collection, label: PERSONAL_DATA_LABELS[collection] ?? collection, count });
  }
  // **台帳に無い collection の記録は、中身が何かを知らない** (T-050)。知らない物を「個人情報ではない」と
  // 数えると、復元で入った未知の記録が黙って平文へ乗る。知らない側は「持ち出すと困るかもしれない」へ倒す。
  const unknownCounts = new Map<string, number>();
  for (const r of records) {
    if (!Object.hasOwn(COLLECTION_SHAPES, r.collection)) unknownCounts.set(r.collection, (unknownCounts.get(r.collection) ?? 0) + 1);
  }
  for (const [collection, count] of unknownCounts) {
    parts.push({ collection, label: `台帳に無い種類の記録 (${collection})`, count });
  }
  return { total: parts.reduce((sum, p) => sum + p.count, 0), parts };
}

/** 平文で書き出す前の確認文。持ち出すと困る記録が無ければ null (確認しない)。 */
export function plaintextBackupConfirmMessage(exposure: PlaintextExposure): string | null {
  if (exposure.total === 0) return null;
  const parts = exposure.parts.map((p) => `${p.label} ${p.count} 件`).join('・');
  return [
    '合言葉が空なので、平文 (暗号化なし) で書き出します。',
    `個人情報・機微な記録が ${exposure.total} 件入ります: ${parts}。`,
    `このファイルを持ち出す・共有するなら、上の欄に合言葉 (${MIN_PASSWORD_LENGTH} 文字以上) を入れて暗号化してください。`,
    'このまま平文で書き出しますか？',
  ].join('\n');
}
