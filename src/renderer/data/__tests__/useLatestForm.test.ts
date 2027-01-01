/** @vitest-environment jsdom */
/**
 * `useLatestForm` —— 最新の 1 件を採用する設定の欄 (2026-09-28 · パス 500)。
 *
 * 約束は 4 つ (実測と理由は `data/useLatestForm.ts` の docblock):
 *  1. 保管層が答えるまで欄を出さない (`ready`)。答えたら保存値から開く。
 *  2. 触っていない欄は最新に付いていく / 触った欄は付いていかない。
 *  3. 保存は欄の元がまだ最新のときだけ。違えば書かずに断り、入力を残し、元を今の最新へ移す。
 *  4. 保存されている内容から始め直せる (`loadSaved`)。
 *
 * 「別のタブ」は保管層へ直接書いて作る (知らせは同じタブに届くので、付いていく側はそれで測れる)。
 * 付いていかない側 (触った欄) と断る側は、知らせが届いても欄を開き直さないことを見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { getRecordStore } from '../store';
import { _resetCollectionSubscribersForTests } from '../useCollection';
import { useLatestForm, type LatestForm } from '../useLatestForm';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil } from '../../__tests__/jsdomWait';
import { latestRecord } from '../latestRecord';

const C = 'highlight-settings';
type Saved = { declineWarnStreak: number; laborShareWarnPct: number };
type Form = { warn: string; labor: string };
const toForm = (s: Saved | null): Form => ({ warn: String(s?.declineWarnStreak ?? 2), labor: String(s?.laborShareWarnPct ?? 60) });

let container: HTMLDivElement;
let root: Root | null = null;
const ref: { current: LatestForm<Saved, Form> } = { current: null as unknown as LatestForm<Saved, Form> };
const releases: (() => void)[] = [];

function Harness() {
  ref.current = useLatestForm<Saved, Form>(C, toForm);
  return null;
}

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  for (const r of releases.splice(0)) r();
  vi.restoreAllMocks();
  if (root) {
    const r = root;
    root = null;
    await act(async () => {
      r.unmount();
    });
  }
  container.remove();
});

/** 最初の `list` だけを門の後ろで待たせる (一覧が届く前の窓を、時刻ではなく門で作る)。 */
function holdFirstList(): void {
  const store = getRecordStore();
  const original = store.list.bind(store);
  let held = false;
  let open: () => void = () => {};
  const gate = new Promise<void>((r) => {
    open = r;
  });
  releases.push(() => open());
  vi.spyOn(store, 'list').mockImplementation((async (c: string) => {
    if (c === C && !held) {
      held = true;
      await gate;
    }
    return original(c);
  }) as typeof store.list);
}

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(Harness));
  });
}

async function latestNow(): Promise<Saved | undefined> {
  return latestRecord(await getRecordStore().list<Saved>(C))?.data;
}

describe('useLatestForm —— 保管層が答えるまで欄を出さない', () => {
  it('★ 答える前は ready でなく、答えたら保存値から開く (既定値では開かない)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    holdFirstList();
    await mount();
    expect(ref.current.ready, '保管層が答える前に欄を出している').toBe(false);
    for (const r of releases.splice(0)) r();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    expect(ref.current.form).toEqual({ warn: '5', labor: '70' });
    expect(ref.current.dirty).toBe(false);
    expect(ref.current.changed).toBe(false);
    expect(ref.current.base?.data).toEqual({ declineWarnStreak: 5, laborShareWarnPct: 70 });
  });

  /*
   * 答える前の器は何も主張しない —— `dirty` と `changed` は画面が断り (「開いた後に保存し直されて
   * いました」) を出すかを決めるのに読む値で、答える前に `changed` が立っていれば、何も保存していない
   * 利用者に断りを見せる。答えた時の合わせが両方を倒すので**答えた後**の検査では見えない (変異検査の
   * 生存 2 件 —— 初期値を反転しても 15 件すべて緑だった · パス 500)。
   */
  it('★ 答える前の器は、触った印も断った印も立っていない (答える前に断りを出させない)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    holdFirstList();
    await mount();
    expect(ref.current.ready).toBe(false);
    expect(ref.current.dirty, '答える前から「触った」ことになっている').toBe(false);
    expect(ref.current.changed, '答える前から「保存し直されていた」と断ることになっている').toBe(false);
    expect(ref.current.base).toBeNull();
    expect(ref.current.latest).toBeNull();
  });

  it('何も保存されていなければ、答えた時点で既定値から開き、元は null', async () => {
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    expect(ref.current.form).toEqual({ warn: '2', labor: '60' });
    expect(ref.current.base).toBeNull();
  });
});

describe('useLatestForm —— 触っていない欄は最新に付いていく', () => {
  it('★ 別の画面の保存が届くと、触っていない欄は開き直す', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    await act(async () => {
      await getRecordStore().insert(C, { declineWarnStreak: 6, laborShareWarnPct: 71 });
    });
    await settleUntil(() => ref.current.form.warn === '6', '触っていない欄が最新に付いていく');
    expect(ref.current.form).toEqual({ warn: '6', labor: '71' });
  });

  it('★ 触った欄は、別の画面の保存が届いても開き直さない (打ち込んだ値を捨てない)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    await act(async () => {
      ref.current.update((f) => ({ ...f, labor: '75' }));
    });
    await act(async () => {
      await getRecordStore().insert(C, { declineWarnStreak: 6, laborShareWarnPct: 71 });
    });
    await settleUntil(() => ref.current.latest?.data.declineWarnStreak === 6, '別の画面の保存が届く');
    expect(ref.current.form, '触った欄を開き直した').toEqual({ warn: '5', labor: '75' });
    expect(ref.current.dirty).toBe(true);
  });
});

describe('useLatestForm —— 付いていく先は「最新の行の版」', () => {
  it('★ 何も保存されていないまま開いた欄は、別の画面の最初の保存に付いていく', async () => {
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    expect(ref.current.base).toBeNull();
    await act(async () => {
      await getRecordStore().insert(C, { declineWarnStreak: 4, laborShareWarnPct: 64 });
    });
    await settleUntil(() => ref.current.form.warn === '4', '最初の保存に付いていく');
    expect(ref.current.base?.data).toEqual({ declineWarnStreak: 4, laborShareWarnPct: 64 });
  });

  it('★ 同じ行が書き換えられた (id は同じ・updatedAt が違う) ときも付いていく', async () => {
    const rec = await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    await act(async () => {
      await getRecordStore().update(rec.id, { laborShareWarnPct: 88 });
    });
    await settleUntil(() => ref.current.form.labor === '88', '書き換えに付いていく');
    expect(ref.current.base?.id).toBe(rec.id);
  });
});

describe('useLatestForm —— 保存した行のすべて (records)', () => {
  it('答える前は空で、答えたら保存した行を全部持ち、保存のたびに 1 件ずつ増える', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await getRecordStore().insert(C, { declineWarnStreak: 6, laborShareWarnPct: 71 });
    holdFirstList();
    await mount();
    expect(ref.current.records).toEqual([]);
    for (const r of releases.splice(0)) r();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    expect(ref.current.records.map((r) => r.data.declineWarnStreak).sort()).toEqual([5, 6]);
    await act(async () => {
      await ref.current.save({ declineWarnStreak: 7, laborShareWarnPct: 72 });
    });
    await settleUntil(() => ref.current.records.length === 3, '保存した行が届く');
    expect(ref.current.records.map((r) => r.data.declineWarnStreak).sort()).toEqual([5, 6, 7]);
    expect(latestRecord(ref.current.records)?.data).toEqual({ declineWarnStreak: 7, laborShareWarnPct: 72 });
  });
});

describe('useLatestForm —— 保存は欄の元がまだ最新のときだけ', () => {
  it('★ 元のままなら書き、書いた行が新しい元になる (触った印は落ちる)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    await act(async () => {
      ref.current.update((f) => ({ ...f, labor: '75' }));
    });
    let ok = false;
    await act(async () => {
      ok = await ref.current.save({ declineWarnStreak: 5, laborShareWarnPct: 75 });
    });
    expect(ok).toBe(true);
    expect(await latestNow()).toEqual({ declineWarnStreak: 5, laborShareWarnPct: 75 });
    expect(ref.current.dirty).toBe(false);
    expect(ref.current.base?.data).toEqual({ declineWarnStreak: 5, laborShareWarnPct: 75 });
  });

  it('★ 欄を開いた後に別の画面が保存していたら、書かずに断り、入力を残し、元を今の最新へ移す', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    await act(async () => {
      ref.current.update((f) => ({ ...f, labor: '75' }));
    });
    await act(async () => {
      await getRecordStore().insert(C, { declineWarnStreak: 9, laborShareWarnPct: 71 }); // 別のタブ
    });
    let ok = true;
    await act(async () => {
      ok = await ref.current.save({ declineWarnStreak: 5, laborShareWarnPct: 75 });
    });
    expect(ok).toBe(false);
    expect(await latestNow(), '別の画面の保存を古い欄で覆った').toEqual({ declineWarnStreak: 9, laborShareWarnPct: 71 });
    expect(ref.current.changed).toBe(true);
    expect(ref.current.form, '断ったのに入力を捨てた').toEqual({ warn: '5', labor: '75' });
    expect(ref.current.base?.data).toEqual({ declineWarnStreak: 9, laborShareWarnPct: 71 });
    // もう一度押す —— 知ったうえで上書きする。
    await act(async () => {
      ok = await ref.current.save({ declineWarnStreak: 5, laborShareWarnPct: 75 });
    });
    expect(ok).toBe(true);
    expect(await latestNow()).toEqual({ declineWarnStreak: 5, laborShareWarnPct: 75 });
    expect(ref.current.changed).toBe(false);
  });

  it('★ 断った後は、触っていなかった欄でも開き直さない (押した人は見ている値を保存すると決めている)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    // 購読を外して「知らせが届いていない別のタブ」を作る。
    _resetCollectionSubscribersForTests();
    await getRecordStore().insert(C, { declineWarnStreak: 9, laborShareWarnPct: 71 });
    let ok = true;
    await act(async () => {
      ok = await ref.current.save({ declineWarnStreak: 5, laborShareWarnPct: 70 });
    });
    expect(ok).toBe(false);
    expect(ref.current.dirty).toBe(true);
    expect(ref.current.form).toEqual({ warn: '5', labor: '70' });
  });

  /*
   * 押した時点で欄は見ている値に決まる (`useLatestForm.ts` の docblock の 3)。対照を回すまで、この約束を
   * 留める検査は無かった —— 押した時の `dirty: true` を外しても 28 件すべて緑だった (パス 500)。上の検査は
   * 知らせが届かない形で作るので、保存の**間に**知らせが届く形を別に置く。保存は門で止め、`act` の外で
   * 走らせる (`act` の中で待つと、届いた最新の描画が保存の答えの後ろへ回り、開き直しが起きる窓が消える)。
   */
  it('★ 保存を押した後は、触っていない欄でも、保存の間に届いた最新へ開き直さない (断っても入力が入れ替わらない)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    const store = getRecordStore();
    const original = store.insertIfLatest.bind(store);
    let open: () => void = () => {};
    const gate = new Promise<void>((r) => {
      open = r;
    });
    releases.push(() => open());
    vi.spyOn(store, 'insertIfLatest').mockImplementation((async (...args: Parameters<typeof store.insertIfLatest>) => {
      await gate;
      return original(...args);
    }) as typeof store.insertIfLatest);
    let pending: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      pending = ref.current.save({ declineWarnStreak: 5, laborShareWarnPct: 70 });
    });
    // 保存の間に別の画面が保存し、知らせが届く。
    await act(async () => {
      await store.insert(C, { declineWarnStreak: 9, laborShareWarnPct: 71 });
    });
    await settleUntil(() => ref.current.latest?.data.declineWarnStreak === 9, '別の画面の保存が届く');
    expect(ref.current.form, '保存を押した後に、届いた最新へ欄を開き直した').toEqual({ warn: '5', labor: '70' });
    open();
    let ok = true;
    await act(async () => {
      ok = await pending;
    });
    expect(ok).toBe(false);
    expect(ref.current.changed).toBe(true);
    expect(ref.current.form, '「保存していません」と言いながら入力が別の値へ入れ替わった').toEqual({ warn: '5', labor: '70' });
    expect(await latestNow(), '別の画面の保存を覆った').toEqual({ declineWarnStreak: 9, laborShareWarnPct: 71 });
  });

  it('★ 保存を待つ間に打ち込まれた値は、触ったままにする (付いていく開き直しで消さない)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    const store = getRecordStore();
    const original = store.insertIfLatest.bind(store);
    vi.spyOn(store, 'insertIfLatest').mockImplementation((async (...args: Parameters<typeof store.insertIfLatest>) => {
      await act(async () => {
        ref.current.update((f) => ({ ...f, warn: '8' }));
      });
      return original(...args);
    }) as typeof store.insertIfLatest);
    await act(async () => {
      await ref.current.save({ declineWarnStreak: 5, laborShareWarnPct: 70 });
    });
    expect(ref.current.dirty, '保存の後に打った値が「触っていない」扱いになった').toBe(true);
    expect(ref.current.form.warn).toBe('8');
  });
});

describe('useLatestForm —— 保存されている内容から始め直す', () => {
  it('★ loadSaved は入力を捨て、今の最新から開き直す (断りも消える)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    await act(async () => {
      ref.current.update((f) => ({ ...f, labor: '75' }));
    });
    await act(async () => {
      await getRecordStore().insert(C, { declineWarnStreak: 9, laborShareWarnPct: 71 });
    });
    await act(async () => {
      await ref.current.save({ declineWarnStreak: 5, laborShareWarnPct: 75 });
    });
    expect(ref.current.changed).toBe(true);
    await act(async () => {
      ref.current.loadSaved();
    });
    expect(ref.current.form).toEqual({ warn: '9', labor: '71' });
    expect(ref.current.changed).toBe(false);
    expect(ref.current.dirty).toBe(false);
  });
});

describe('useLatestForm —— 欄とは別の書き込み (applyToLatest)', () => {
  it('change が null を返したら何も書かず declined (元も欄も動かない)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    const before = ref.current.base;
    let status = '';
    await act(async () => {
      status = (await ref.current.applyToLatest(() => null)).status;
    });
    expect(status).toBe('declined');
    expect(await getRecordStore().count(C)).toBe(1);
    expect(ref.current.base).toBe(before);
  });

  it('★ 欄の元に当てて足したら、元を足した行へ進める (同じ画面の自分の書き込みで次の保存を断らない)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    await act(async () => {
      ref.current.update((f) => ({ ...f, labor: '75' }));
    });
    await act(async () => {
      await ref.current.applyToLatest((cur) => ({ ...(cur?.data as Saved), declineWarnStreak: 3 }));
    });
    let ok = false;
    await act(async () => {
      ok = await ref.current.save({ declineWarnStreak: 3, laborShareWarnPct: 75 });
    });
    expect(ok, '同じ画面の書き込みを別の画面の保存として断った').toBe(true);
  });

  it('★ 欄の元が既に古ければ、元は進めない (別の画面の保存を知らないまま上書きしない)', async () => {
    await getRecordStore().insert(C, { declineWarnStreak: 5, laborShareWarnPct: 70 });
    await mount();
    await settleUntil(() => ref.current.ready, '保管層が答える');
    await act(async () => {
      ref.current.update((f) => ({ ...f, labor: '75' }));
    });
    await act(async () => {
      await getRecordStore().insert(C, { declineWarnStreak: 9, laborShareWarnPct: 71 }); // 別のタブ
    });
    await act(async () => {
      await ref.current.applyToLatest((cur) => ({ ...(cur?.data as Saved), declineWarnStreak: 3 }));
    });
    let ok = true;
    await act(async () => {
      ok = await ref.current.save({ declineWarnStreak: 3, laborShareWarnPct: 75 });
    });
    expect(ok, '別の画面の保存 (人件費 71) を古い欄で覆った').toBe(false);
  });
});

describe('useLatestForm —— 最新より前の保存を 1 件消す (removeEarlier · 2026-12-31)', () => {
  /** 3 回保存した状態で開く (古い順に 5・6・7)。返すのは、古い順の id。 */
  async function threeSaves(): Promise<readonly string[]> {
    const store = getRecordStore();
    const ids: string[] = [];
    for (const n of [5, 6, 7]) ids.push((await store.insert(C, { declineWarnStreak: n, laborShareWarnPct: 70 })).id);
    await mount();
    await settleUntil(() => ref.current.ready && ref.current.records.length === 3, '保管層が答える');
    return ids;
  }
  const streaks = async (): Promise<number[]> => (await getRecordStore().list<Saved>(C)).map((r) => r.data.declineWarnStreak).sort();
  async function remove(id: string, ask: () => boolean): Promise<string> {
    let answer = '';
    await act(async () => {
      answer = await ref.current.removeEarlier(id, ask);
    });
    return answer;
  }

  it('★ 前の保存を消す: その行だけが消え、最新・欄・欄の元は変わらない', async () => {
    const [oldest, middle] = await threeSaves();
    const [base, form] = [ref.current.base, ref.current.form];
    const ask = vi.fn(() => true);
    expect(await remove(middle!, ask)).toBe('removed');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(await streaks()).toEqual([5, 7]);
    await settleUntil(() => ref.current.records.length === 2, '消した行が写しから消える');
    expect(ref.current.latest?.data.declineWarnStreak).toBe(7);
    expect(ref.current.base).toBe(base);
    expect(ref.current.form).toBe(form);
    expect([ref.current.dirty, ref.current.changed]).toEqual([false, false]);
    // いちばん古い行も消せる。
    expect(await remove(oldest!, () => true)).toBe('removed');
    expect(await streaks()).toEqual([7]);
  });

  it('★ 最新の行は消さない (訊きもしない)', async () => {
    const ids = await threeSaves();
    const ask = vi.fn(() => true);
    expect(await remove(ids[2]!, ask)).toBe('latest');
    expect(ask).not.toHaveBeenCalled();
    expect(await streaks()).toEqual([5, 6, 7]);
  });

  it('★ 「最新か」は、写しではなく保管層の今で決める (別の画面で新しい行が消えて、選んだ行が最新になっていた)', async () => {
    const ids = await threeSaves();
    // 写しを止めてから、別の画面が最新 (7) を消す: 写しの上では、6 はまだ「前の保存」。
    const store = getRecordStore();
    const original = store.list.bind(store);
    const stale = await original<Saved>(C);
    vi.spyOn(store, 'list').mockImplementationOnce((async () => stale) as typeof store.list);
    await act(async () => {
      await store.remove(ids[2]!);
    });
    expect(ref.current.records).toHaveLength(3);
    const ask = vi.fn(() => true);
    expect(await remove(ids[1]!, ask)).toBe('latest');
    expect(ask).not.toHaveBeenCalled();
    expect(await streaks()).toEqual([5, 6]);
    // 断ったら、写しを読み直す (選ぶ欄が、保管層の今に合う)。
    await settleUntil(() => ref.current.records.length === 2, '写しが今に合う');
    expect(ref.current.latest?.data.declineWarnStreak).toBe(6);
  });

  it('★ もう無い行で断ったときも、写しを読み直す (写しが古いままでも、消えた行が残らない)', async () => {
    const ids = await threeSaves();
    const store = getRecordStore();
    const stale = await store.list<Saved>(C);
    vi.spyOn(store, 'list').mockImplementationOnce((async () => stale) as typeof store.list);
    await act(async () => {
      await store.remove(ids[0]!);
    });
    expect(ref.current.records).toHaveLength(3);
    expect(await remove(ids[0]!, () => true)).toBe('gone');
    await settleUntil(() => ref.current.records.length === 2, '写しが今に合う');
    expect(ref.current.records.map((r) => r.id)).not.toContain(ids[0]);
  });

  it('★ 訊いている間に、選んだ行が最新になっていたら、消さない (確かめの窓を開いている間に、別の画面で新しい保存が消えた)', async () => {
    const ids = await threeSaves();
    const store = getRecordStore();
    // 訊かれている間に、別の画面が、選んだ行 (6) より新しい行 (7) を消す。「はい」と答えても、6 は最新になっているので消さない。
    let elsewhere: Promise<void> = Promise.resolve();
    const ask = vi.fn(() => {
      elsewhere = store.remove(ids[2]!);
      return true;
    });
    expect(await remove(ids[1]!, ask)).toBe('latest');
    await act(async () => {
      await elsewhere;
    });
    expect(ask).toHaveBeenCalledTimes(1);
    // 6 が残る (素の remove で消していれば、ここは [5] になり、採用される計画が黙って 5 へ戻る)。
    expect(await streaks()).toEqual([5, 6]);
    await settleUntil(() => ref.current.records.length === 2, '写しが今に合う');
    expect(ref.current.latest?.data.declineWarnStreak).toBe(6);
  });

  it('★ 訊いている間に、選んだ行が別の画面で消されていたら、もう無いと答える', async () => {
    const ids = await threeSaves();
    const store = getRecordStore();
    let elsewhere: Promise<void> = Promise.resolve();
    const ask = vi.fn(() => {
      elsewhere = store.remove(ids[0]!);
      return true;
    });
    expect(await remove(ids[0]!, ask)).toBe('gone');
    await act(async () => {
      await elsewhere;
    });
    expect(await streaks()).toEqual([6, 7]);
    await settleUntil(() => ref.current.records.length === 2, '写しが今に合う');
  });

  it('訊かれて、やめたら消さない', async () => {
    const ids = await threeSaves();
    const ask = vi.fn(() => false);
    expect(await remove(ids[0]!, ask)).toBe('declined');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(await streaks()).toEqual([5, 6, 7]);
  });

  it('もう無い行 (別の画面で消された・知らない id) は gone で、訊かない。空の保管層でも gone', async () => {
    const ids = await threeSaves();
    await act(async () => {
      await getRecordStore().remove(ids[0]!);
    });
    const ask = vi.fn(() => true);
    expect(await remove(ids[0]!, ask)).toBe('gone');
    expect(await remove('no-such-id', ask)).toBe('gone');
    expect(ask).not.toHaveBeenCalled();
    expect(await streaks()).toEqual([6, 7]);
    await act(async () => {
      await getRecordStore().remove(ids[1]!);
      await getRecordStore().remove(ids[2]!);
    });
    expect(await remove(ids[1]!, ask)).toBe('gone');
  });

  it('★ 保管層を読めなければ、消さない (どれが最新か確かめられない)', async () => {
    const ids = await threeSaves();
    const store = getRecordStore();
    const removeSpy = vi.spyOn(store, 'remove');
    vi.spyOn(store, 'list').mockRejectedValueOnce(new Error('読めない'));
    const ask = vi.fn(() => true);
    expect(await remove(ids[0]!, ask)).toBe('unreadable');
    expect(ask).not.toHaveBeenCalled();
    expect(removeSpy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(await streaks()).toEqual([5, 6, 7]);
  });
});


describe('useLatestForm —— 最新より前の保存を全部消す (removeAllEarlier · 2026-12-31)', () => {
  async function saves(ns: readonly number[]): Promise<readonly string[]> {
    const store = getRecordStore();
    const ids: string[] = [];
    for (const n of ns) ids.push((await store.insert(C, { declineWarnStreak: n, laborShareWarnPct: 70 })).id);
    await mount();
    await settleUntil(() => ref.current.ready && ref.current.records.length === ns.length, '保管層が答える');
    return ids;
  }
  const streaks = async (): Promise<number[]> => (await getRecordStore().list<Saved>(C)).map((r) => r.data.declineWarnStreak).sort();
  async function sweep(ask: (count: number) => boolean, upTo?: number): Promise<unknown> {
    let answer: unknown = null;
    await act(async () => {
      answer = await ref.current.removeAllEarlier(ask, upTo);
    });
    return answer;
  }

  it('★ 前の保存を全部消す: 件数を言って訊き、最新だけが残る。欄・欄の元は変わらない', async () => {
    await saves([5, 6, 7, 8]);
    const [base, form] = [ref.current.base, ref.current.form];
    const ask = vi.fn((_count: number) => true);
    expect(await sweep(ask)).toEqual({ status: 'removed', removed: 3, asked: 3 });
    expect(ask.mock.calls).toEqual([[3]]);
    expect(await streaks()).toEqual([8]);
    await settleUntil(() => ref.current.records.length === 1, '消した行が写しから消える');
    expect(ref.current.latest?.data.declineWarnStreak).toBe(8);
    expect(ref.current.base).toBe(base);
    expect(ref.current.form).toBe(form);
    expect([ref.current.dirty, ref.current.changed]).toEqual([false, false]);
  });

  it('★ 時刻を渡すと、その時刻までに保存した物だけを数えて消す (ちょうどの時刻は入る)。最新は、時刻の内でも消さない', async () => {
    const ids = await saves([5, 6, 7, 8]);
    const at = (id: string): number => ref.current.records.find((r) => r.id === id)!.createdAt;
    const ask = vi.fn((_count: number) => true);
    expect(await sweep(ask, at(ids[0]!) - 1)).toEqual({ status: 'none' });
    expect(ask).not.toHaveBeenCalled();
    expect(await sweep(ask, at(ids[1]!))).toEqual({ status: 'removed', removed: 2, asked: 2 });
    expect(ask.mock.calls).toEqual([[2]]);
    expect(await streaks()).toEqual([7, 8]);
    await settleUntil(() => ref.current.records.length === 2, '消した行が写しから消える');
    expect(await sweep(ask, at(ids[3]!))).toEqual({ status: 'removed', removed: 1, asked: 1 });
    expect(await streaks()).toEqual([8]);
  });

  it('訊かれて、やめたら 1 件も消さない', async () => {
    await saves([5, 6, 7]);
    const ask = vi.fn((_count: number) => false);
    expect(await sweep(ask)).toEqual({ status: 'declined' });
    expect(ask.mock.calls).toEqual([[2]]);
    expect(await streaks()).toEqual([5, 6, 7]);
  });

  it('★ 件数は、写しではなく保管層の今で数える。前の保存がもう無ければ、訊かずにそう答えて、写しを読み直す', async () => {
    const ids = await saves([5, 6, 7]);
    const store = getRecordStore();
    const stale = await store.list<Saved>(C);
    // 写しを止めてから、別の画面が前の保存を 1 件消す: 写しの上では 2 件だが、訊く件数は 1。
    vi.spyOn(store, 'list').mockImplementationOnce((async () => stale) as typeof store.list);
    await act(async () => {
      await store.remove(ids[0]!);
    });
    expect(ref.current.records).toHaveLength(3);
    const ask = vi.fn((_count: number) => true);
    expect(await sweep(ask)).toEqual({ status: 'removed', removed: 1, asked: 1 });
    expect(ask.mock.calls).toEqual([[1]]);
    expect(await streaks()).toEqual([7]);
    // 前の保存が無くなった後: 写しが古いままでも、訊かずに「無い」と答えて、写しを今に合わせる。
    const old = await store.insert(C, { declineWarnStreak: 1, laborShareWarnPct: 70 });
    await settleUntil(() => ref.current.records.length === 2, '足した行が届く');
    const stale2 = await store.list<Saved>(C);
    vi.spyOn(store, 'list').mockImplementationOnce((async () => stale2) as typeof store.list);
    await act(async () => {
      await store.remove(ref.current.records.find((r) => r.id !== old.id)!.id);
    });
    expect(ref.current.records).toHaveLength(2);
    const ask2 = vi.fn((_count: number) => true);
    expect(await sweep(ask2)).toEqual({ status: 'none' });
    expect(ask2).not.toHaveBeenCalled();
    expect(await streaks()).toEqual([1]);
    await settleUntil(() => ref.current.records.length === 1, '写しが今に合う');
  });

  it('★ 訊いている間に、別の画面が最新を消したら、その時の最新は消さない (消した件数と、消さなかった件数を答える)', async () => {
    const ids = await saves([5, 6, 7]);
    const store = getRecordStore();
    let elsewhere: Promise<void> = Promise.resolve();
    const ask = vi.fn((_count: number) => {
      elsewhere = store.remove(ids[2]!);
      return true;
    });
    // 訊いた 2 件 (5・6) のうち、5 は消える。6 は、7 が消えて最新になったので消さない。
    expect(await sweep(ask)).toEqual({ status: 'removed', removed: 1, asked: 2 });
    await act(async () => {
      await elsewhere;
    });
    expect(await streaks()).toEqual([6]);
    await settleUntil(() => ref.current.records.length === 1, '写しが今に合う');
    expect(ref.current.latest?.data.declineWarnStreak).toBe(6);
  });

  it('保管層を読めなければ、訊かずに断って、1 件も消さない', async () => {
    await saves([5, 6]);
    const store = getRecordStore();
    vi.spyOn(store, 'list').mockRejectedValueOnce(new Error('読めない'));
    const ask = vi.fn((_count: number) => true);
    expect(await sweep(ask)).toEqual({ status: 'unreadable' });
    expect(ask).not.toHaveBeenCalled();
    expect(await streaks()).toEqual([5, 6]);
  });

  it('保存が 1 件も無ければ、訊かずに「無い」と答える (最新が無くても投げない)', async () => {
    await saves([]);
    const ask = vi.fn((_count: number) => true);
    expect(await sweep(ask)).toEqual({ status: 'none' });
    expect(ask).not.toHaveBeenCalled();
    expect(await streaks()).toEqual([]);
  });

  it('保存が 1 件だけなら、訊かずに「無い」と答える', async () => {
    await saves([5]);
    const ask = vi.fn((_count: number) => true);
    expect(await sweep(ask)).toEqual({ status: 'none' });
    expect(ask).not.toHaveBeenCalled();
    expect(await streaks()).toEqual([5]);
  });
});
