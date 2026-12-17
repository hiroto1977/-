/**
 * 解錠・初回設定に成功したマスターパスワードを、ブラウザのパスワード管理へ
 * 「保存しますか」と訊かせる (2026-12-17 · 利用者の依頼「PC でも簡単にログインできるように」)。
 *
 * **呼ぶのは、利用者がロック画面で「このブラウザに覚えさせる」を選んだときだけ。**
 * 覚えさせたパスワードはこのアプリの外 (ブラウザの資格情報の置き場) に在り、
 *   - この端末のブラウザを使える人は、パスワードを知らなくても開けられる
 *   - ブラウザの同期を使っていれば、同じアカウントの他の端末にも保存される
 *   - 「すべてのデータを削除」では消えない (ブラウザの設定から消す)
 * ので、選ぶ前に画面がそれを述べる (文は `BROWSER_SAVE_NOTES`)。
 *
 * 使う口は Credential Management API の `PasswordCredential` (Chromium 系のブラウザだけが持つ)。
 * 持たないブラウザでは何もしない —— ロック画面は利用者名の欄つきの form なので、
 * ブラウザ自身のパスワード管理が今までどおり働く。
 *
 * **解錠を待たせない・失敗を解錠の失敗にしない。** 保存を訊く窓は解錠とは別の用事で、
 * 断られても投げられても、解錠そのものは済んでいる。
 */

/** ブラウザのパスワード管理に出る利用者名 (アカウントの欄)。秘密ではない。 */
export const BROWSER_SAVE_ACCOUNT = 'service-hub';

/** ブラウザのパスワード管理に出る表示名。 */
export const BROWSER_SAVE_LABEL = 'サービスハブ';

/** 選ぶ前に画面が述べること (ロック画面と説明書が同じ文を読む)。 */
export const BROWSER_SAVE_NOTES: readonly string[] = [
  '覚えさせると、次からブラウザが自動で入力します。ブラウザが保存するか訊いてきたら、保存を選んでください。',
  '自分だけが使う端末で使ってください。この端末のブラウザを使える人は、パスワードを知らなくても開けられるようになります。',
  'ブラウザの同期を使っていると、同じアカウントの他の端末にも保存されます。消すときは、ブラウザの設定から消します。',
];

interface PasswordCredentialInit {
  readonly id: string;
  readonly password: string;
  readonly name: string;
}

/** ブラウザの資格情報の置き場 (この関数が使うのは保存の口だけ)。 */
interface CredentialDoor {
  store?(credential: unknown): Promise<unknown>;
}

/** この関数が触るブラウザの面 (検査が差し替えられるよう、引数で受ける)。 */
export interface BrowserSaveHost {
  readonly PasswordCredential?: new (init: PasswordCredentialInit) => unknown;
  readonly navigator?: { readonly credentials?: CredentialDoor };
  readonly location?: { readonly protocol?: string };
}

/** パスワードをサイトごとに覚えられる頁の種類。ファイルを直接開いた頁 (file:) では出さない。 */
const SAVABLE_PROTOCOLS: readonly string[] = ['https:', 'http:'];

/** 保存を訊かせる口。この頁で使えなければ null。 */
function saveDoor(host: BrowserSaveHost): ((init: PasswordCredentialInit) => Promise<unknown>) | null {
  const Ctor = host.PasswordCredential;
  const door = host.navigator?.credentials;
  const store = door?.store;
  if (typeof Ctor !== 'function') return null;
  if (typeof store !== 'function') return null;
  const protocol = host.location?.protocol;
  if (!SAVABLE_PROTOCOLS.some((p) => p === protocol)) return null;
  // 置き場を this にして呼ぶ (取り出した関数を素で呼ぶと、実物のブラウザは Illegal invocation で断る)。
  return (init) => store.call(door, new Ctor(init));
}

/** このブラウザ・この頁で、保存を訊かせる口が使えるか。 */
export function browserCanSavePassword(host: BrowserSaveHost = globalThis as BrowserSaveHost): boolean {
  return saveDoor(host) !== null;
}

/** `offered` = ブラウザへ渡した (保存したかは利用者がブラウザの窓で決める)。 */
export type BrowserSaveOutcome = 'offered' | 'unsupported' | 'failed';

/**
 * ブラウザへ「このパスワードを保存しますか」と訊かせる。投げない。
 */
export async function offerBrowserPasswordSave(
  password: string,
  host: BrowserSaveHost = globalThis as BrowserSaveHost,
): Promise<BrowserSaveOutcome> {
  const save = saveDoor(host);
  if (save === null) return 'unsupported';
  try {
    await save({ id: BROWSER_SAVE_ACCOUNT, password, name: BROWSER_SAVE_LABEL });
    return 'offered';
  } catch {
    return 'failed';
  }
}
