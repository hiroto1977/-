/**
 * ブラウザのパスワード管理へ「保存しますか」と訊かせる口 (2026-12-17)。
 *
 * 押さえること:
 *   - 口が無いブラウザ・ファイルを直接開いた頁では、何もしない (投げない)
 *   - 口が在れば、決めた利用者名と表示名で資格情報を作って渡す
 *   - ブラウザが断っても投げても、呼び手へは投げない (解錠は済んでいる)
 */
import { describe, expect, it, vi } from 'vitest';
import {
  BROWSER_SAVE_ACCOUNT,
  BROWSER_SAVE_LABEL,
  BROWSER_SAVE_NOTES,
  browserCanSavePassword,
  offerBrowserPasswordSave,
  type BrowserSaveHost,
} from '../browserPasswordSave';

const PW = 'correct horse battery staple';

interface Made {
  readonly id: string;
  readonly password: string;
  readonly name: string;
}

function hostWith(over: Partial<BrowserSaveHost> = {}, store?: (c: unknown) => Promise<unknown>) {
  const made: Made[] = [];
  const stored: unknown[] = [];
  class FakeCredential {
    readonly init: Made;
    constructor(init: Made) {
      this.init = init;
      made.push(init);
    }
  }
  const credentials = {
    marker: 'credentials',
    store(this: { marker?: string }, c: unknown): Promise<unknown> {
      // `this` を失った呼び方 (素の関数として取り出して呼ぶ) は、実物のブラウザでは Illegal invocation で投げる。
      if (this?.marker !== 'credentials') return Promise.reject(new TypeError('Illegal invocation'));
      stored.push(c);
      return store ? store(c) : Promise.resolve(undefined);
    },
  };
  const host: BrowserSaveHost = {
    PasswordCredential: FakeCredential as unknown as BrowserSaveHost['PasswordCredential'],
    navigator: { credentials: credentials as unknown as NonNullable<BrowserSaveHost['navigator']>['credentials'] },
    location: { protocol: 'https:' },
    ...over,
  };
  return { host, made, stored };
}

describe('browserCanSavePassword', () => {
  it('口が揃っていて https / http の頁なら使える', () => {
    expect(browserCanSavePassword(hostWith().host)).toBe(true);
    expect(browserCanSavePassword(hostWith({ location: { protocol: 'http:' } }).host)).toBe(true);
  });

  it('資格情報の型が無いブラウザでは使えない', () => {
    expect(browserCanSavePassword(hostWith({ PasswordCredential: undefined }).host)).toBe(false);
  });

  it('保存の口が無ければ使えない (navigator / credentials / store のどれが欠けても)', () => {
    expect(browserCanSavePassword(hostWith({ navigator: undefined }).host)).toBe(false);
    expect(browserCanSavePassword(hostWith({ navigator: {} }).host)).toBe(false);
    expect(browserCanSavePassword(hostWith({ navigator: { credentials: {} } }).host)).toBe(false);
  });

  it('ファイルを直接開いた頁・場所が分からない頁では使えない', () => {
    expect(browserCanSavePassword(hostWith({ location: { protocol: 'file:' } }).host)).toBe(false);
    expect(browserCanSavePassword(hostWith({ location: {} }).host)).toBe(false);
    expect(browserCanSavePassword(hostWith({ location: undefined }).host)).toBe(false);
    expect(browserCanSavePassword(hostWith({ location: { protocol: '' } }).host)).toBe(false);
  });

  it('引数を省くと今の環境を見る (検査の環境には口が無い)', () => {
    expect(browserCanSavePassword()).toBe(false);
  });
});

describe('offerBrowserPasswordSave', () => {
  it('決めた利用者名・表示名と、渡されたパスワードで資格情報を作って渡す', async () => {
    const { host, made, stored } = hostWith();
    expect(await offerBrowserPasswordSave(PW, host)).toBe('offered');
    expect(made).toEqual([{ id: BROWSER_SAVE_ACCOUNT, password: PW, name: BROWSER_SAVE_LABEL }]);
    expect(stored).toHaveLength(1);
    expect((stored[0] as { init: Made }).init).toEqual(made[0]);
  });

  it('利用者名と表示名は決まった値 (ブラウザの一覧に出る名前)', () => {
    expect(BROWSER_SAVE_ACCOUNT).toBe('service-hub');
    expect(BROWSER_SAVE_LABEL).toBe('サービスハブ');
  });

  it('口が無ければ何も作らず unsupported', async () => {
    const { host, made, stored } = hostWith({ location: { protocol: 'file:' } });
    expect(await offerBrowserPasswordSave(PW, host)).toBe('unsupported');
    expect(made).toEqual([]);
    expect(stored).toEqual([]);
  });

  it('引数を省くと今の環境を見る (検査の環境では unsupported)', async () => {
    expect(await offerBrowserPasswordSave(PW)).toBe('unsupported');
  });

  it('ブラウザが断っても投げない (failed)', async () => {
    const store = vi.fn(async () => {
      throw new Error('NotSupportedError');
    });
    const { host } = hostWith({}, store);
    expect(await offerBrowserPasswordSave(PW, host)).toBe('failed');
    expect(store).toHaveBeenCalledTimes(1);
  });

  it('資格情報を作る所で投げても投げない (failed)', async () => {
    class Throws {
      constructor() {
        throw new TypeError('bad init');
      }
    }
    const { host, stored } = hostWith({ PasswordCredential: Throws as unknown as BrowserSaveHost['PasswordCredential'] });
    expect(await offerBrowserPasswordSave(PW, host)).toBe('failed');
    expect(stored).toEqual([]);
  });

  it('ブラウザの答えを待ってから結果を返す', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { host } = hostWith({}, () => gate);
    let settled = false;
    const p = offerBrowserPasswordSave(PW, host).then((o) => {
      settled = true;
      return o;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    release();
    expect(await p).toBe('offered');
  });
});

describe('選ぶ前に述べる文', () => {
  it('3 つの文が、他人が開けること・同期・消し方を述べる', () => {
    expect(BROWSER_SAVE_NOTES).toHaveLength(3);
    expect(BROWSER_SAVE_NOTES[0]).toBe(
      '覚えさせると、次からブラウザが自動で入力します。ブラウザが保存するか訊いてきたら、保存を選んでください。',
    );
    expect(BROWSER_SAVE_NOTES[1]).toBe(
      '自分だけが使う端末で使ってください。この端末のブラウザを使える人は、パスワードを知らなくても開けられるようになります。',
    );
    expect(BROWSER_SAVE_NOTES[2]).toBe(
      'ブラウザの同期を使っていると、同じアカウントの他の端末にも保存されます。消すときは、ブラウザの設定から消します。',
    );
  });
});
