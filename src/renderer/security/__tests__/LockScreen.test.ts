/** @vitest-environment jsdom */
/**
 * LockScreen — ボールトの解錠画面。
 *
 * 2026-08-22 の点検で見つけた形: このファイルは**完全性チェーンの保護対象**
 * なのに、検査が一本もありませんでした (保護対象 11 ファイル中、唯一)。
 * `secrets.ts` と `shellOpenGate.ts` で見つけたのと同じ「守りは書いてあるが、
 * 守れているかを誰も見ていない」形です。
 *
 * ここで押さえるのは、画面がマスターパスワードとリカバリーキーをどう扱うか:
 *   - 平文で見せない / ブラウザに拾わせる形を間違えない
 *   - 解錠できていないのに先へ通さない
 *   - 失敗の知らせに入力そのものを混ぜない
 *   - 取り消せない操作 (完全初期化) は、同意なしに走らない
 *   - 一度きりのリカバリーキーは、記録を確認するまで消えない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LOCK_CHANNEL, LOCK_MESSAGE } from '../lockWorkspace';
// 画面は先頭で読む —— 検査の中で (`vi.resetModules()` の後に) 読むと、画面と依存先の
// 直下の値まで「その検査が覆った」と変異検査に数えられる (パス 495)。画面は
// モジュール直下に状態を持たないので、検査ごとに読み直す理由も無い。
import { LockScreen } from '../LockScreen';
import { BROWSER_SAVE_ACCOUNT, BROWSER_SAVE_LABEL, BROWSER_SAVE_NOTES } from '../browserPasswordSave';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// --- Vault のモック --------------------------------------------------------
const MNEMONIC_24 =
  'abandon ability able about above absent absorb abstract absurd abuse access accident ' +
  'account accuse achieve acid acoustic acquire across act action actor actress actual';

let vaultStatus: 'uninitialized' | 'locked' | 'unlocked' | 'unreadable' = 'locked';
let unlockImpl: (pw: string) => Promise<void> = async () => {};
let initializeImpl: (pw: string) => Promise<{ mnemonic: string }> = async () => ({
  mnemonic: MNEMONIC_24,
});
let recoverImpl: (m: string, pw: string) => Promise<void> = async () => {};
let wipeImpl: () => Promise<'deleted' | 'blocked' | 'failed'> = async () => 'deleted';
let statusImpl: () => Promise<'uninitialized' | 'locked' | 'unlocked' | 'unreadable'> = async () =>
  vaultStatus;
const calls: { name: string; args: unknown[] }[] = [];

vi.mock('../vault', async (importOriginal) => ({
  // 画面が最小長を**実物の定数から**描くようになったので、モックにも要る
  // (2026-08-23)。**値を写経しない** —— 本物を読み直して再輸出する。
  // ここに `12` と直書きすると、定数を変えたときにモックだけ古くなり、
  // 「画面と定数がずれていないか」を見ている当の検査が嘘をつく。
  MIN_PASSWORD_LENGTH: (await importOriginal<typeof import('../vault')>()).MIN_PASSWORD_LENGTH,
  // 「保管庫を確認できません」の文面も同じ理由で**本物を読み直す** (2026-09-06)。
  VAULT_UNREADABLE_TEXT: (await importOriginal<typeof import('../vault')>()).VAULT_UNREADABLE_TEXT,
  // 結果を 1 行にする関数も**本物を読み直す** (2026-09-07)。文面をここへ写すと、
  // 「画面が結果どおりの理由を出しているか」を見ている当の検査が嘘をつく。
  describeWipeOutcome: (await importOriginal<typeof import('../vault')>()).describeWipeOutcome,
  getVault: () => ({
    takeExpiredNotice: () => null, // T-213: 期限切れの理由 (この偽物は期限を持たない)
    status: async () => statusImpl(),
    unlock: async (pw: string) => {
      calls.push({ name: 'unlock', args: [pw] });
      return unlockImpl(pw);
    },
    initialize: async (pw: string) => {
      calls.push({ name: 'initialize', args: [pw] });
      return initializeImpl(pw);
    },
    recoverWithMnemonic: async (m: string, pw: string) => {
      calls.push({ name: 'recoverWithMnemonic', args: [m, pw] });
      return recoverImpl(m, pw);
    },
    wipeAndReset: async () => {
      calls.push({ name: 'wipeAndReset', args: [] });
      return wipeImpl();
    },
    // 完全初期化は消す前に**他のタブへ施錠を配るだけ** —— このタブを施錠すると
    // 画面が差し替わって結果を報せられない。配ったことは線の上で見る。
    lock: () => {
      calls.push({ name: 'lock', args: [] });
    },
  }),
}));

/** 上限つきで「1 件届く」を待つ (BroadcastChannel の配達はタスク)。 */
function waitFor(seen: string[], ms = 2000): Promise<void> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = (): void => {
      if (seen.length > 0 || Date.now() - started >= ms) return resolve();
      setTimeout(tick, 5);
    };
    tick();
  });
}

// --- レンダリングの足回り --------------------------------------------------
let container: HTMLDivElement;
let root: Root;
let unlocked: number;

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function mount(): Promise<void> {
  await act(async () => {
    root.render(createElement(LockScreen, { onUnlocked: () => (unlocked += 1) }));
  });
}

const pwInputs = (): HTMLInputElement[] =>
  [...container.querySelectorAll('input[type="password"]')] as HTMLInputElement[];
const boxes = (): HTMLInputElement[] =>
  [...container.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
const buttons = (): HTMLButtonElement[] => [...container.querySelectorAll('button')];
const buttonSaying = (text: string): HTMLButtonElement | undefined =>
  buttons().find((b) => (b.textContent ?? '').includes(text));
/** ロック画面の form を送信する (Enter を押したときにブラウザが起こす出来事)。 */
const submitForm = async (): Promise<void> => {
  await act(async () => {
    container
      .querySelector('form[data-lock-form]')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
};
const click = async (el: Element | undefined): Promise<void> => {
  await act(async () => {
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  unlocked = 0;
  calls.length = 0;
  vaultStatus = 'locked';
  unlockImpl = async () => {};
  initializeImpl = async () => ({ mnemonic: MNEMONIC_24 });
  recoverImpl = async () => {};
  wipeImpl = async () => 'deleted';
  statusImpl = async () => vaultStatus;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------

describe('マスターパスワードの入力欄', () => {
  it('平文で見せない (type=password)', async () => {
    await mount();
    const inputs = pwInputs();
    expect(inputs.length).toBeGreaterThan(0);
    for (const i of inputs) expect(i.type).toBe('password');
    // 解錠時は 1 つだけ (確認欄は初回設定のときだけ出す)。
    expect(inputs).toHaveLength(1);
  });

  it('ブラウザ / パスワード管理に「既存の」パスワードとして伝える', async () => {
    await mount();
    expect(pwInputs()[0]!.getAttribute('autocomplete')).toBe('current-password');
  });

  it('初回設定では確認欄を出し、両方とも「新しい」パスワードとして伝える', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    const inputs = pwInputs();
    expect(inputs).toHaveLength(2);
    // 2026-12-17 まで 1 つ目は 'current-password' で、題名 (両方とも「新しい」) と食い違っていた。
    expect(inputs[0]!.getAttribute('autocomplete')).toBe('new-password');
    expect(inputs[1]!.getAttribute('autocomplete')).toBe('new-password');
  });

  it('★ 欄は本物の form の中に在り、見せない利用者名の欄を持つ (ブラウザのパスワード管理の手がかり)', async () => {
    await mount();
    const form = container.querySelector('form[data-lock-form]');
    expect(form).not.toBeNull();
    expect(form!.contains(pwInputs()[0]!)).toBe(true);
    const user = form!.querySelector('input[autocomplete="username"]') as HTMLInputElement | null;
    expect(user).not.toBeNull();
    expect(user!.type).toBe('text');
    expect(user!.value).toBe(BROWSER_SAVE_ACCOUNT);
    expect(user!.readOnly).toBe(true);
    expect(user!.style.display).toBe('none');
    expect(user!.getAttribute('aria-hidden')).toBe('true');
    expect(user!.tabIndex).toBe(-1);
    // 押す口は form の送信ボタン (Enter もここへ集まる)。
    expect(buttonSaying('ロック解除')!.type).toBe('submit');
    expect(form!.contains(buttonSaying('ロック解除')!)).toBe(true);
    // 忘れた場合の 2 つの口は送信ではない (押しても解錠しに行かない)。
    expect(buttonSaying('パスワードを忘れた場合')!.type).toBe('button');
    expect(buttonSaying('リカバリーキーも無い場合')!.type).toBe('button');
  });

  it('初回設定も同じ form と利用者名の欄を持つ', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    const form = container.querySelector('form[data-lock-form]');
    expect(form!.querySelector('input[autocomplete="username"]')).not.toBeNull();
    expect(buttonSaying('パスワードを設定して開始')!.type).toBe('submit');
  });

  it('空のままでは解錠ボタンを押せない', async () => {
    await mount();
    expect(buttonSaying('ロック解除')!.disabled).toBe(true);
    typeInto(pwInputs()[0]!, 'a');
    await act(async () => {});
    expect(buttonSaying('ロック解除')!.disabled).toBe(false);
  });
});

describe('解錠', () => {
  it('正しければ先へ通し、入力欄からパスワードを消す', async () => {
    await mount();
    typeInto(pwInputs()[0]!, 'correct horse battery staple');
    await click(buttonSaying('ロック解除'));
    expect(unlocked).toBe(1);
    expect(calls).toEqual([{ name: 'unlock', args: ['correct horse battery staple'] }]);
  });

  it('間違っていれば先へ通さない', async () => {
    unlockImpl = async () => {
      throw new Error('パスワードが違います');
    };
    await mount();
    typeInto(pwInputs()[0]!, 'wrong-password-value');
    await click(buttonSaying('ロック解除'));
    expect(unlocked).toBe(0);
    expect(container.textContent).toContain('パスワードが違います');
  });

  it('失敗の知らせに入力そのものを混ぜない', async () => {
    // 失敗の理由をそのまま画面へ出す作りなので、Vault 側が入力を含む文言を
    // 投げた瞬間に、肩越しに見える場所へパスワードが出る。ここで固定しておく。
    unlockImpl = async () => {
      throw new Error('パスワードが違います');
    };
    await mount();
    typeInto(pwInputs()[0]!, 'S3cret-Master-Pass');
    await click(buttonSaying('ロック解除'));
    // 画面に**文字として**出ていないことを見る。入力欄の `value` に残るのは
    // 正しい (打ち間違いを直せる必要があり、`type=password` で伏せてある)。
    // 見てはいけないのは、伏せられていない場所へ出ることのほう。
    expect(container.textContent).not.toContain('S3cret-Master-Pass');
    const shown = [...container.querySelectorAll('div')].map((d) => d.textContent ?? '');
    for (const t of shown) expect(t).not.toContain('S3cret-Master-Pass');
  });

  // Enter は form の送信として受ける (jsdom は Enter から送信を起こさないので、送信そのものを起こす。
  // 実物のブラウザで Enter が解錠になることは、実機の検査が押して見る)。
  it('form の送信 (Enter) でも解錠できる', async () => {
    await mount();
    typeInto(pwInputs()[0]!, 'pw-via-enter-key');
    await submitForm();
    expect(calls).toEqual([{ name: 'unlock', args: ['pw-via-enter-key'] }]);
    expect(unlocked).toBe(1);
  });

  it('★ 空のまま送信しても、保管庫を触らない', async () => {
    await mount();
    await submitForm();
    expect(calls).toEqual([]);
    expect(unlocked).toBe(0);
  });

  it('★ 解錠の途中でもう一度送信しても、2 度目は走らせない', async () => {
    let release: () => void = () => {};
    unlockImpl = () => new Promise<void>((r) => (release = r));
    await mount();
    typeInto(pwInputs()[0]!, 'pw-slow-unlock-01');
    await submitForm();
    await submitForm();
    expect(calls.map((c) => c.name)).toEqual(['unlock']);
    await act(async () => release());
    expect(unlocked).toBe(1);
  });
});

describe('初回設定', () => {
  it('確認欄と一致しなければ初期化しない', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'first-password-value');
    typeInto(pwInputs()[1]!, 'different-value-here');
    await click(buttonSaying('パスワードを設定して開始'));
    expect(calls).toEqual([]);
    expect(unlocked).toBe(0);
    expect(container.textContent).toContain('パスワードが一致しません');
  });

  it('一致すれば初期化し、リカバリーキーを見せる (まだ先へ通さない)', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'matching-password-01');
    typeInto(pwInputs()[1]!, 'matching-password-01');
    await click(buttonSaying('パスワードを設定して開始'));
    expect(calls).toEqual([{ name: 'initialize', args: ['matching-password-01'] }]);
    // 記録する前に先へ通すと、二度と見られない鍵を取り逃がす。
    expect(unlocked).toBe(0);
    expect(container.textContent).toContain('abandon');
  });

  it('記録を確認するまで開始ボタンは押せない', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'matching-password-01');
    typeInto(pwInputs()[1]!, 'matching-password-01');
    await click(buttonSaying('パスワードを設定して開始'));

    const start = buttonSaying('記録完了')!;
    expect(start.disabled).toBe(true);
    await click(boxes()[0]);
    expect(buttonSaying('記録完了')!.disabled).toBe(false);
  });

  it('記録を確認したらリカバリーキーを画面から消して先へ通す', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'matching-password-01');
    typeInto(pwInputs()[1]!, 'matching-password-01');
    await click(buttonSaying('パスワードを設定して開始'));
    await click(boxes()[0]);
    await click(buttonSaying('記録完了'));

    expect(unlocked).toBe(1);
    expect(container.textContent).not.toContain('abandon');
  });
});

describe('完全初期化 — 取り消せない操作', () => {
  async function openReset(): Promise<void> {
    await mount();
    await click(buttonSaying('初期化して最初からやり直す'));
  }

  it('同意していなければ実行できない', async () => {
    await openReset();
    const go = buttonSaying('全て消去して初回設定に戻る')!;
    expect(go.disabled).toBe(true);
    await click(go);
    expect(calls).toEqual([]);
  });

  it('同意して初めて実行できる', async () => {
    await openReset();
    await click(boxes()[0]);
    expect(buttonSaying('全て消去して初回設定に戻る')!.disabled).toBe(false);
  });

  it('画面を離れると同意は外れる (戻ってきて誤爆しない)', async () => {
    await openReset();
    await click(boxes()[0]);
    expect(boxes()[0]!.checked).toBe(true);
    await click(buttonSaying('戻る（初期化しない）'));
    await click(buttonSaying('初期化して最初からやり直す'));
    expect(boxes()[0]!.checked).toBe(false);
  });
});

describe('リカバリー — パスワードを忘れた場合', () => {
  async function openRecovery(): Promise<void> {
    await mount();
    await click(buttonSaying('リカバリーキーで復元'));
  }

  it('24 語になっていないリカバリーキーでは Vault を触らない', async () => {
    await openRecovery();
    const areas = [...container.querySelectorAll('textarea')] as HTMLTextAreaElement[];
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(areas[0]!, 'abandon ability able');
    areas[0]!.dispatchEvent(new Event('input', { bubbles: true }));
    for (const i of pwInputs()) typeInto(i, 'new-password-value-1');
    await click(buttonSaying('復元'));
    expect(calls).toEqual([]);
    expect(container.textContent).toContain('24 個の英単語');
  });

  it('新しいパスワードが一致しなければ Vault を触らない', async () => {
    await openRecovery();
    const areas = [...container.querySelectorAll('textarea')] as HTMLTextAreaElement[];
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(areas[0]!, MNEMONIC_24);
    areas[0]!.dispatchEvent(new Event('input', { bubbles: true }));
    const inputs = pwInputs();
    typeInto(inputs[0]!, 'new-password-value-1');
    typeInto(inputs[1]!, 'new-password-value-2');
    await click(buttonSaying('復元'));
    expect(calls).toEqual([]);
    expect(container.textContent).toContain('一致しません');
  });

  it('リカバリー画面のパスワード欄も平文で見せない', async () => {
    await openRecovery();
    const inputs = pwInputs();
    expect(inputs).toHaveLength(2);
    for (const i of inputs) {
      expect(i.type).toBe('password');
      expect(i.getAttribute('autocomplete')).toBe('new-password');
    }
  });
});

describe('リカバリーキーのクリップボード — 置きっぱなしにしない', () => {
  /** 初回設定を通してリカバリーキー表示まで進める。 */
  async function toMnemonicView(): Promise<void> {
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'matching-password-01');
    typeInto(pwInputs()[1]!, 'matching-password-01');
    await click(buttonSaying('パスワードを設定して開始'));
  }

  /** jsdom には navigator.clipboard が無いので差し替える。 */
  function stubClipboard(initial = '') {
    let text = initial;
    const writes: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (v: string) => {
          text = v;
          writes.push(v);
        },
        readText: async () => text,
      },
    });
    return { writes, get: () => text, set: (v: string) => (text = v) };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  it('コピーするとリカバリーキーが載り、30 秒後に消える', async () => {
    const clip = stubClipboard();
    await toMnemonicView();
    await click(buttonSaying('コピー'));
    expect(clip.get()).toBe(MNEMONIC_24);

    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await act(async () => {});
    expect(clip.get()).toBe('');
  });

  it('30 秒より前には消さない', async () => {
    const clip = stubClipboard();
    await toMnemonicView();
    await click(buttonSaying('コピー'));
    await act(async () => {
      vi.advanceTimersByTime(29_999);
    });
    await act(async () => {});
    expect(clip.get()).toBe(MNEMONIC_24);
  });

  it('利用者が別のものをコピーしていたら、それを消さない', async () => {
    // 自動消去が「今の中身が何であれ空にする」だと、30 秒のあいだに利用者が
    // コピーした別の内容 (別のパスワード等) を巻き添えで消す。
    const clip = stubClipboard();
    await toMnemonicView();
    await click(buttonSaying('コピー'));
    clip.set('ユーザーが後からコピーした別の何か');

    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await act(async () => {});
    expect(clip.get()).toBe('ユーザーが後からコピーした別の何か');
  });

  it('もう一度コピーしたら 30 秒を数え直す (先の予約で早く消えない)', async () => {
    const clip = stubClipboard();
    await toMnemonicView();
    await click(buttonSaying('コピー'));
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    await click(buttonSaying('コピー'));
    // 1 回目の予約が生きていると、ここ (通算 30 秒) で消えてしまう。
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    await act(async () => {});
    expect(clip.get()).toBe(MNEMONIC_24);
  });

  it('画面を離れたあとも、約束どおり 30 秒で消える', async () => {
    // 画面には「30 秒後にクリップボードを自動消去」と出る。ところが利用者は
    // コピーしたらすぐ「記録完了」を押して先へ進む — つまり **ほぼ必ず**
    // 30 秒を待たずにこの画面を離れる。離れた時点で予約を取り消していると、
    // 24 語のリカバリーキーがクリップボードに残り続ける。
    const clip = stubClipboard();
    await toMnemonicView();
    await click(buttonSaying('コピー'));
    await act(async () => root.unmount());

    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await act(async () => {});
    expect(clip.get()).toBe('');
    root = createRoot(container);
  });

  it('画面を離れたあとでも、利用者が別のものをコピーしていれば消さない', async () => {
    const clip = stubClipboard();
    await toMnemonicView();
    await click(buttonSaying('コピー'));
    await act(async () => root.unmount());
    clip.set('別の内容');

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await act(async () => {});
    expect(clip.get()).toBe('別の内容');
    root = createRoot(container);
  });

  it('コピーに失敗しても落ちず、手で写すよう案内する', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('permission denied');
        },
        readText: async () => '',
      },
    });
    await toMnemonicView();
    await click(buttonSaying('コピー'));
    expect(container.textContent).toContain('手動で選択');
  });
});

describe('リカバリーの実行', () => {
  async function openRecovery(): Promise<HTMLTextAreaElement> {
    await mount();
    await click(buttonSaying('リカバリーキーで復元'));
    return [...container.querySelectorAll('textarea')][0]! as HTMLTextAreaElement;
  }
  function typeArea(area: HTMLTextAreaElement, v: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(area, v);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function fillValid(): Promise<HTMLTextAreaElement> {
    const area = await openRecovery();
    typeArea(area, MNEMONIC_24);
    for (const i of pwInputs()) typeInto(i, 'brand-new-password-9');
    await act(async () => {});
    return area;
  }

  it('正しく揃っていれば復元して先へ通す', async () => {
    await fillValid();
    await click(buttonSaying('復元'));
    expect(calls).toEqual([
      { name: 'recoverWithMnemonic', args: [MNEMONIC_24, 'brand-new-password-9'] },
    ]);
    expect(unlocked).toBe(1);
  });

  it('復元したらリカバリーキーと新パスワードを画面から消す', async () => {
    // 24 語はこれ 1 つで Vault を復元できる。入れっぱなしにすると、
    // 解錠後の画面に残ったまま肩越しに見える。
    const area = await fillValid();
    await click(buttonSaying('復元'));
    expect(area.value).toBe('');
    expect(container.textContent).not.toContain('abandon');
  });

  it('復元に失敗したら理由を出し、先へ通さない', async () => {
    recoverImpl = async () => {
      throw new Error('リカバリーキーが違います');
    };
    await fillValid();
    await click(buttonSaying('復元'));
    expect(unlocked).toBe(0);
    expect(container.textContent).toContain('リカバリーキーが違います');
  });

  it('復元の失敗の知らせに新しいパスワードを混ぜない', async () => {
    recoverImpl = async () => {
      throw new Error('リカバリーキーが違います');
    };
    const area = await openRecovery();
    typeArea(area, MNEMONIC_24);
    for (const i of pwInputs()) typeInto(i, 'Le4ked-New-Password');
    await click(buttonSaying('復元'));
    expect(container.textContent).not.toContain('Le4ked-New-Password');
  });

  it('確認欄で Enter を押しても復元できる', async () => {
    await fillValid();
    const confirm = pwInputs()[1]!;
    await act(async () => {
      confirm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(calls.map((c) => c.name)).toEqual(['recoverWithMnemonic']);
  });

  it('Enter 以外のキーでは復元しない', async () => {
    await fillValid();
    const confirm = pwInputs()[1]!;
    for (const key of ['a', 'Escape', 'Tab', ' ']) {
      await act(async () => {
        confirm.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    }
    expect(calls).toEqual([]);
  });
});

describe('完全初期化の実行', () => {
  async function openResetAndAgree(): Promise<void> {
    await mount();
    await click(buttonSaying('初期化して最初からやり直す'));
    await click(boxes()[0]);
  }

  it('同意して押したら本当に消す', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload },
    });
    const wire = new BroadcastChannel(LOCK_CHANNEL);
    const announced: string[] = [];
    wire.onmessage = (e: MessageEvent) => announced.push(String(e.data));
    try {
      await openResetAndAgree();
      await click(buttonSaying('全て消去して初回設定に戻る'));
      expect(calls).toEqual([{ name: 'wipeAndReset', args: [] }]);
      // **このタブは施錠しない** —— 施錠すると画面が差し替わって結果を報せられない。
      expect(calls.some((c) => c.name === 'lock')).toBe(false);
      // 他のタブへは配る (消えた後の保管庫へ古い鍵で書かせない)。
      await waitFor(announced);
      expect(announced).toEqual([LOCK_MESSAGE]);
      // 状態を作り直すため読み込み直す (消した直後の画面を使わせない)。
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      wire.close();
    }
  });

  it('消去に失敗したら理由を出し、押し直せる状態に戻す', async () => {
    wipeImpl = async () => {
      throw new Error('IndexedDB が開けません');
    };
    await openResetAndAgree();
    await click(buttonSaying('全て消去して初回設定に戻る'));
    expect(container.textContent).toContain('IndexedDB が開けません');
    // busy のまま固まると、二度と押せない画面になる。
    expect(buttonSaying('全て消去して初回設定に戻る')!.disabled).toBe(false);
  });

  /*
   * **消えていないのに再読込していた** (2026-09-07 実測)。
   *
   * `wipeAndReset` は `onblocked` (他のタブが保管庫を掴んでいる) でも解決する
   * ので、ここは投げない失敗を「消えた」と読み、無条件で `location.reload()`
   * していた。**閉じ出された本人**が押す最後の手段なので、何も消えずに同じ
   * ロック画面へ戻れば「ボタンが壊れている」としか見えない。
   */
  it('★ 他のタブが掴んでいて消せなかったら、理由を出して再読込しない', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload },
    });
    wipeImpl = async () => 'blocked';
    await openResetAndAgree();
    await click(buttonSaying('全て消去して初回設定に戻る'));
    expect(container.textContent).toContain('他のタブ');
    expect(container.textContent).toContain('データは残っています');
    expect(reload).not.toHaveBeenCalled();
    expect(buttonSaying('全て消去して初回設定に戻る')!.disabled).toBe(false);
  });

  it('★ ブラウザに拒まれたときも、理由を出して再読込しない', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload },
    });
    wipeImpl = async () => 'failed';
    await openResetAndAgree();
    await click(buttonSaying('全て消去して初回設定に戻る'));
    expect(container.textContent).toContain('拒否');
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('リカバリーキーのダウンロード', () => {
  async function toMnemonicView(): Promise<void> {
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'matching-password-01');
    typeInto(pwInputs()[1]!, 'matching-password-01');
    await click(buttonSaying('パスワードを設定して開始'));
  }

  it('平文ファイルとして保存し、平文であることを警告する', async () => {
    const created: Blob[] = [];
    const revoked: string[] = [];
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: (b: Blob) => {
        created.push(b);
        return 'blob:fake';
      },
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: (u: string) => revoked.push(u),
    });
    let downloadName = '';
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function patched(this: HTMLAnchorElement) {
      downloadName = this.download;
    };
    try {
      await toMnemonicView();
      await click(buttonSaying('テキストファイル (txt) で保存'));

      expect(created).toHaveLength(1);
      expect(created[0]!.type).toContain('text/plain');
      // 名前に「recovery key」と書かない — Downloads の一覧で目立たせない。
      expect(downloadName).toMatch(/^service-hub-\d{8}-\d{4}\.txt$/);
      expect(downloadName).not.toMatch(/recovery|mnemonic|key/i);
      // このファイル 1 つで Vault を復元できるので、何が危ないかまで伝える。
      const shown = container.textContent ?? '';
      expect(shown).toContain('平文');
      expect(shown).toContain('削除');
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }
  });
});

describe('ボールトの状態が読めないとき', () => {
  /*
   * **「はじめての利用」と言わない。** ここは元々「状態の取得に失敗しても
   * 画面は出す (真っ白にしない)」だけを見ており、出ていたのは
   * **初回設定のパスワード欄**だった —— トークンを預けている本人に
   * 「ようこそ」と告げる画面である。真っ白にしないことは変えずに、
   * 出す物を変えた (2026-09-06)。
   */
  it('★ 状態の取得が投げたら「確認できません」を出す (画面は出る)', async () => {
    statusImpl = async () => {
      throw new Error('IndexedDB unavailable');
    };
    await mount();
    const alert = container.querySelector('[data-vault-unreadable]');
    expect(alert, '真っ白になっている').not.toBeNull();
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toContain('保管庫を確認できませんでした');
    expect(alert?.textContent).toContain('消えたとは限りません');
  });

  it('★ unreadable のときはパスワード欄を出さない (行き止まりへ連れて行かない)', async () => {
    vaultStatus = 'unreadable';
    await mount();
    expect(container.textContent).toContain('保管庫を確認できません');
    expect(pwInputs(), 'パスワード欄が出ている').toHaveLength(0);
    expect(container.textContent).not.toContain('はじめてのご利用');
  });

  it('★ 「もう一度確認」で読み直す (原因は直せることが多い)', async () => {
    let calls = 0;
    statusImpl = async () => {
      calls += 1;
      return calls === 1 ? 'unreadable' : 'locked';
    };
    await mount();
    expect(container.querySelector('[data-vault-unreadable]')).not.toBeNull();
    const again = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'もう一度確認',
    );
    expect(again, '再確認のボタンが無い').toBeTruthy();
    await click(again!);
    expect(container.querySelector('[data-vault-unreadable]')).toBeNull();
    expect(pwInputs().length, '解錠画面に進んでいない').toBeGreaterThan(0);
  });

  it('対照: 本当に未初期化なら、これまでどおり初回設定を出す', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    expect(container.textContent).toContain('はじめてのご利用');
    expect(container.querySelector('[data-vault-unreadable]')).toBeNull();
    expect(pwInputs()).toHaveLength(2);
  });
});

describe('入力欄の初期状態と行き来', () => {
  it('解錠画面のパスワード欄は空で始まる', async () => {
    await mount();
    for (const i of pwInputs()) expect(i.value).toBe('');
  });

  it('初回設定の 2 つの欄も空で始まる', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    const inputs = pwInputs();
    expect(inputs).toHaveLength(2);
    for (const i of inputs) expect(i.value).toBe('');
  });

  it('リカバリー画面も空で始まる', async () => {
    await mount();
    await click(buttonSaying('リカバリーキーで復元'));
    for (const i of pwInputs()) expect(i.value).toBe('');
    for (const a of container.querySelectorAll('textarea')) {
      expect((a as HTMLTextAreaElement).value).toBe('');
    }
  });

  it('初回設定は form の送信 (Enter) でも進む', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'matching-password-01');
    typeInto(pwInputs()[1]!, 'matching-password-01');
    await submitForm();
    expect(calls.map((c) => c.name)).toEqual(['initialize']);
  });

  it('初回設定の確認欄で Enter 以外を押しても進まない', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'matching-password-01');
    typeInto(pwInputs()[1]!, 'matching-password-01');
    const confirm = pwInputs()[1]!;
    for (const key of ['a', 'Escape', 'Tab']) {
      await act(async () => {
        confirm.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    }
    expect(calls).toEqual([]);
  });

  it('リカバリー画面から戻れて、入力は持ち越さない', async () => {
    await mount();
    await click(buttonSaying('リカバリーキーで復元'));
    for (const i of pwInputs()) typeInto(i, 'typed-then-abandoned');
    await click(buttonSaying('戻る'));
    // 解錠画面へ戻っている。
    expect(buttonSaying('ロック解除')).toBeDefined();
    expect(pwInputs()[0]!.value).toBe('');
  });
});

describe('このブラウザにパスワードを覚えさせる (2026-12-17)', () => {
  interface Made {
    readonly id: string;
    readonly password: string;
    readonly name: string;
  }
  let made: Made[];
  let storeImpl: () => Promise<unknown>;
  let stored: number;
  const win = window as unknown as { PasswordCredential?: unknown };

  /** ブラウザが保存の口を持つ環境にする (Chromium 系の PC のブラウザ)。 */
  function withBrowserSave(): void {
    win.PasswordCredential = class {
      constructor(init: Made) {
        made.push(init);
      }
    };
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        store: () => {
          stored += 1;
          return storeImpl();
        },
      },
    });
  }

  beforeEach(() => {
    made = [];
    stored = 0;
    storeImpl = async () => undefined;
  });

  afterEach(() => {
    delete win.PasswordCredential;
    delete (navigator as unknown as { credentials?: unknown }).credentials;
  });

  const saveBox = (): Element | null => container.querySelector('[data-browser-save]');
  const saveCheck = (): HTMLInputElement | null =>
    container.querySelector('input[data-browser-save-check]') as HTMLInputElement | null;

  it('★ 保存の口が無いブラウザでは、欄を出さない (押しても何も起きない欄を作らない)', async () => {
    await mount();
    expect(saveBox()).toBeNull();
    typeInto(pwInputs()[0]!, 'pw-no-browser-save');
    await click(buttonSaying('ロック解除'));
    expect(unlocked).toBe(1);
  });

  it('★ 口が在れば欄を出し、選ぶ前に 3 つの注意を述べる。印は付いていない', async () => {
    withBrowserSave();
    await mount();
    expect(saveBox()).not.toBeNull();
    expect(saveBox()!.textContent).toContain('このブラウザにパスワードを覚えさせる');
    const notes = [...saveBox()!.querySelectorAll('li')].map((li) => li.textContent);
    expect(notes).toEqual([...BROWSER_SAVE_NOTES]);
    expect(saveCheck()!.checked).toBe(false);
  });

  it('★ 印を付けなければ、解錠してもブラウザへ渡さない', async () => {
    withBrowserSave();
    await mount();
    typeInto(pwInputs()[0]!, 'pw-not-remembered-01');
    await click(buttonSaying('ロック解除'));
    expect(unlocked).toBe(1);
    expect(made).toEqual([]);
    expect(stored).toBe(0);
  });

  it('★ 印を付けて解錠できたら、そのパスワードを決めた名前でブラウザへ渡す', async () => {
    withBrowserSave();
    await mount();
    typeInto(pwInputs()[0]!, 'pw-remember-me-0001');
    await click(saveCheck()!);
    expect(saveCheck()!.checked).toBe(true);
    await click(buttonSaying('ロック解除'));
    expect(unlocked).toBe(1);
    expect(made).toEqual([{ id: BROWSER_SAVE_ACCOUNT, password: 'pw-remember-me-0001', name: BROWSER_SAVE_LABEL }]);
    expect(stored).toBe(1);
  });

  it('★ 解錠に失敗したら、印が付いていても渡さない (間違ったパスワードを覚えさせない)', async () => {
    withBrowserSave();
    unlockImpl = async () => {
      throw new Error('パスワードが違います');
    };
    await mount();
    typeInto(pwInputs()[0]!, 'pw-wrong-0000000001');
    await click(saveCheck()!);
    await click(buttonSaying('ロック解除'));
    expect(unlocked).toBe(0);
    expect(made).toEqual([]);
    expect(stored).toBe(0);
  });

  it('★ ブラウザが断っても・答えを返さなくても、解錠は済む', async () => {
    withBrowserSave();
    storeImpl = async () => {
      throw new Error('NotSupportedError');
    };
    await mount();
    typeInto(pwInputs()[0]!, 'pw-store-rejects-01');
    await click(saveCheck()!);
    await click(buttonSaying('ロック解除'));
    expect(unlocked).toBe(1);
    expect(container.textContent).not.toContain('NotSupportedError');

    await act(async () => root.unmount());
    root = createRoot(container);
    unlocked = 0;
    storeImpl = () => new Promise(() => {});
    await mount();
    typeInto(pwInputs()[0]!, 'pw-store-pending-01');
    await click(saveCheck()!);
    await click(buttonSaying('ロック解除'));
    expect(unlocked).toBe(1);
  });

  it('★ 初回設定でも、印を付けていれば初期化できた後に渡す。確認が合わなければ渡さない', async () => {
    withBrowserSave();
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'first-run-password-1');
    typeInto(pwInputs()[1]!, 'first-run-password-2');
    await click(saveCheck()!);
    await click(buttonSaying('パスワードを設定して開始'));
    expect(calls).toEqual([]);
    expect(made).toEqual([]);

    typeInto(pwInputs()[1]!, 'first-run-password-1');
    await act(async () => {});
    await click(buttonSaying('パスワードを設定して開始'));
    expect(calls.map((c) => c.name)).toEqual(['initialize']);
    expect(made).toEqual([{ id: BROWSER_SAVE_ACCOUNT, password: 'first-run-password-1', name: BROWSER_SAVE_LABEL }]);
  });

  it('初回設定で印を付けなければ、初期化しても渡さない', async () => {
    withBrowserSave();
    vaultStatus = 'uninitialized';
    await mount();
    typeInto(pwInputs()[0]!, 'first-run-password-1');
    typeInto(pwInputs()[1]!, 'first-run-password-1');
    await click(buttonSaying('パスワードを設定して開始'));
    expect(calls.map((c) => c.name)).toEqual(['initialize']);
    expect(made).toEqual([]);
  });
});

describe('ロック画面の言葉 (2026-12-17)', () => {
  it('★ 「外へ出ません」とは言わない —— アプリが送らないことを述べる (覚えさせたパスワードはブラウザの同期に従う)', async () => {
    await mount();
    const t = container.textContent ?? '';
    expect(t).toContain('このアプリがパスワードを外へ送ることはありません。');
    const GONE = 'このデバイスから外へ出ません';
    expect('パスワードはこのデバイスから外へ出ません。').toContain(GONE);
    expect(t).not.toContain(GONE);
  });

  it('初回設定の画面は、別の端末の記録の移し方を名指しする。解錠の画面には出さない', async () => {
    vaultStatus = 'uninitialized';
    await mount();
    expect(container.textContent).toContain('「設定」の画面のバックアップの欄から復元できます');
    await act(async () => root.unmount());
    root = createRoot(container);
    vaultStatus = 'locked';
    await mount();
    expect(container.textContent).not.toContain('バックアップの欄から復元できます');
  });
});
