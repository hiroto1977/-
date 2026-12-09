/** @vitest-environment jsdom */
/**
 * **クレーム一次対応の画面** (2026-12-08) —— 実物の画面を実物の保管層 (fake-indexeddb) の上で描いて押す。
 * 見るのは:
 * - 貼り付けた文が整理され、強い言葉は画面に出ず伏せた印だけが出る
 * - カスハラの疑いのときは一次回答の代わりに警告と打ち切りの文が出て、脅しには警察への相談の文が出る
 * - ★ この画面は端末の外へ出す口を 1 度も呼ばない (橋の `invoke` / `openExternal` / `fetchSnapshot`)
 * - 送る前の確認が約束の言葉を名指しする
 * - 記録は原文を持たずに保管層へ入り、状態を変えられ、× で消せる
 *
 * 待ちは回数ではなく条件で取る (法則 `wait-for-condition-not-ticks`)。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ClaimsPage } from '../ClaimsPage';
import { getRecordStore } from '../../data/store';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { CLAIM_CASES_COLLECTION, type ClaimCase } from '../../data/claimCases';
import { CLAIM_ACK_DRAFT, CLAIM_BREAK_THRESHOLD, CLAIM_EMPTY_NOTE, CLAIM_HANDOFF_DECIDER_LINE, CLAIM_HANDOFF_DUE_LINE, CLAIM_OWNER_NOTE, CLAIM_POLICE_NOTE, CLAIM_PRIVACY_NOTE, CLAIM_TIPS, MASK_MARK } from '../../../shared/claimShield';
import { localIsoDate } from '../../../shared/localDate';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntilAsync, waitForElement, waitForText } from '../../__tests__/jsdomWait';

let container: HTMLDivElement;
let root: Root | null = null;

const bridge = {
  getVersion: vi.fn(() => Promise.resolve('0.1.0-web')),
  listConfigured: vi.fn(() => Promise.resolve([])),
  fetchSnapshot: vi.fn(() => Promise.resolve({ ok: true, data: {} })),
  invoke: vi.fn(() => Promise.resolve({ ok: false, code: 'x', message: 'x' })),
  openExternal: vi.fn(() => Promise.resolve()),
  oauthSupported: vi.fn(() => Promise.resolve(false)),
  setToken: vi.fn(() => Promise.resolve()),
  clearToken: vi.fn(() => Promise.resolve()),
};
const clipboard = { writeText: vi.fn<(text: string) => Promise<void>>(() => Promise.resolve()) };

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = bridge;
  Object.defineProperty(window.navigator, 'clipboard', { value: clipboard, configurable: true });
});

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  for (const fn of Object.values(bridge)) fn.mockClear();
  clipboard.writeText.mockReset();
  clipboard.writeText.mockImplementation(() => Promise.resolve());
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container.remove();
});

const text = (): string => (container.textContent ?? '').replace(/\s+/g, ' ');
const q = <T extends Element>(sel: string): T | null => container.querySelector<T>(sel);
const all = <T extends Element>(sel: string): T[] => Array.from(container.querySelectorAll<T>(sel));

function control<T extends HTMLElement>(tag: string, label: string): T {
  const el = q<T>(`${tag}[aria-label="${label}"]`);
  if (!el) throw new Error(`${tag}「${label}」が無い`);
  return el;
}

async function mount(): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(ClaimsPage));
  });
  await waitForElement(() => q('textarea[aria-label="クレームの文"]'), 'クレームの文の欄');
}

function setValue(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof window.HTMLSelectElement
      ? window.HTMLSelectElement.prototype
      : el instanceof window.HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (!setter) throw new Error('value setter not found');
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof window.HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

async function press(label: string): Promise<void> {
  const button = await waitForElement(
    () => all<HTMLButtonElement>('button').find((b) => b.textContent?.trim() === label) ?? null,
    `ボタン「${label}」`,
  );
  await act(async () => {
    button.click();
  });
}

async function pressNamed(ariaLabel: string): Promise<void> {
  const button = await waitForElement(() => q<HTMLButtonElement>(`button[aria-label="${ariaLabel}"]`), `ボタン「${ariaLabel}」`);
  await act(async () => {
    button.click();
  });
}

/** 窓口を選んで文を貼り、「この文を整理する」を押す。 */
async function paste(channel: string, body: string): Promise<void> {
  await act(async () => {
    setValue(control<HTMLSelectElement>('select', '受け付けた窓口'), channel);
    setValue(control<HTMLTextAreaElement>('textarea', 'クレームの文'), body);
  });
  await press('この文を整理する');
}

const storedCases = async () => getRecordStore().list<ClaimCase>(CLAIM_CASES_COLLECTION);

describe('クレーム一次対応の画面', () => {
  it('送信も約束もしないことと、原文を保存しないことを先に述べる', async () => {
    await mount();
    expect(text()).toContain(CLAIM_OWNER_NOTE);
    expect(text()).toContain(CLAIM_PRIVACY_NOTE);
    expect(text()).toContain(CLAIM_EMPTY_NOTE);
  });

  it('★ 強い言葉は画面に出ず、事実と一次回答の下書きが出る', async () => {
    await mount();
    await paste('mail', '12月3日に頼んだ商品（注文番号 A-1234）がまだ届かない。ふざけるな。説明しろ');
    await waitForElement(() => q('[data-claim-triage]'), '整理した結果');
    expect(q('[data-claim-level]')?.textContent).toBe('要注意');
    // 整理できたら欄の原文は消える (強い言葉を画面に残さない)。
    expect(control<HTMLTextAreaElement>('textarea', 'クレームの文').value).toBe('');
    expect(text()).not.toContain('ふざけるな');
    expect(q('[data-claim-masked]')?.textContent).toContain(MASK_MARK);
    const facts = q('[data-claim-facts]')?.textContent ?? '';
    expect(facts).toContain('12月3日');
    expect(facts).toContain('配送');
    expect(facts).toContain('説明');
    expect(facts).toContain('A-1234');
    expect(q('[data-claim-draft="reply"]')?.textContent).toContain('番号「A-1234」の件として承りました');
    expect(q('[data-claim-draft="warning"]')).toBeNull();
    expect(q('[data-claim-police]')).toBeNull();
  });

  it('★ カスハラの疑いでは一次回答を出さず、警告・打ち切りの文と警察への相談の文を出す', async () => {
    await mount();
    await paste('phone', '殺すぞ。土下座しろ。');
    await waitForElement(() => q('[data-claim-triage="harassment"]'), 'カスハラの判定');
    expect(text()).toContain(CLAIM_POLICE_NOTE);
    expect(q('[data-claim-draft="reply"]')).toBeNull();
    expect(q('[data-claim-draft="warning"]')).not.toBeNull();
    expect(q('[data-claim-draft="end"]')).not.toBeNull();
    expect(q('[data-claim-escalate]')?.textContent).toContain('カスハラの疑い');
    expect(text()).not.toContain('殺すぞ');
  });

  it('★ 従業員個人への攻撃でも警察への相談の文を出し、対応のコツを危ない物から並べる', async () => {
    await mount();
    await paste('chat', '担当の名前と顔写真をネットに上げてやる。弁護士にも相談した。');
    await waitForElement(() => q('[data-claim-triage="harassment"]'), 'カスハラの判定');
    expect(text()).toContain(CLAIM_POLICE_NOTE);
    const tips = all('[data-claim-tips] li').map((li) => li.textContent);
    expect(tips).toEqual([CLAIM_TIPS.staff, CLAIM_TIPS.exposure, CLAIM_TIPS.outside]);
  });

  it('対応のコツは当てはまる兆しが無ければ出さない', async () => {
    await mount();
    await paste('mail', '商品がまだ届かない。');
    await waitForElement(() => q('[data-claim-triage]'), '整理した結果');
    expect(q('[data-claim-tips]')).toBeNull();
    expect(q('[data-claim-police]')).toBeNull();
  });

  it('引き継ぎの文をコピーできる (コピーできなければ手で写すよう言う)', async () => {
    await mount();
    await paste('mail', '商品が壊れていた。返金して');
    const block = await waitForElement(() => q('[data-claim-draft="handoff"]'), '引き継ぎの文');
    await act(async () => {
      block.querySelector<HTMLButtonElement>('button')?.click();
    });
    await waitForText(() => block.textContent ?? '', 'コピーしました');
    expect(clipboard.writeText.mock.calls[0]?.[0]).toContain('【クレーム引き継ぎ】');
    clipboard.writeText.mockImplementation(() => Promise.reject(new Error('denied')));
    await act(async () => {
      block.querySelector<HTMLButtonElement>('button')?.click();
    });
    await waitForText(() => block.textContent ?? '', 'コピーできませんでした');
  });

  it('入力が足りなければ断りの文を出す', async () => {
    await mount();
    await paste('mail', '   ');
    await waitForText(() => q('[data-claim-error]')?.textContent ?? '', 'クレームの文を貼り付けてください。');
    expect(q('[data-claim-triage]')).toBeNull();
  });

  it('★ 送る前の確認は約束の言葉を名指しする', async () => {
    await mount();
    const box = control<HTMLTextAreaElement>('textarea', '送る前の返信');
    await act(async () => setValue(box, '全額返金いたします。'));
    await waitForText(() => q('[data-claim-promise-check]')?.textContent ?? '', '「返金いたします」');
    expect(q('[data-claim-promise-check]')?.getAttribute('role')).toBe('alert');
    await act(async () => setValue(box, '確認のうえご連絡いたします。'));
    await waitForText(() => q('[data-claim-promise-check]')?.textContent ?? '', '約束になる言葉は見つかりませんでした');
    expect(q('[data-claim-promise-check]')?.getAttribute('role')).toBe('status');
  });

  it('★ 記録は原文を持たずに保管層へ入り、状態を変えられ、× で消せる', async () => {
    await mount();
    await paste('chat', '担当者の態度が失礼だった。バカにしてる。返金しろ');
    await waitForElement(() => q('[data-claim-triage]'), '整理した結果');
    await press('この件を記録する');
    await waitForElement(() => q('[data-claim-case]'), '記録の行');
    const rows = await storedCases();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.data.status).toBe('escalated');
    expect(JSON.stringify(rows[0]?.data)).not.toContain('バカ');
    expect(q('[data-claim-saved]')?.textContent).toContain('原文は保存していません');
    await act(async () => setValue(control<HTMLSelectElement>('select', '記録の状態'), 'closed'));
    await settleUntilAsync(async () => (await storedCases())[0]?.data.status === 'closed', '状態が終了になる');
    await pressNamed('この記録を消す');
    await settleUntilAsync(async () => (await storedCases()).length === 0, '記録が消える');
    await waitForElement(() => q('[data-claim-cases-empty]'), '空の一覧');
  });

  it('★ 端末の外へ出す口を 1 度も呼ばない', async () => {
    await mount();
    await paste('mail', '商品が届かない。返金して');
    await waitForElement(() => q('[data-claim-triage]'), '整理した結果');
    expect(bridge.invoke).not.toHaveBeenCalled();
    expect(bridge.openExternal).not.toHaveBeenCalled();
    expect(bridge.fetchSnapshot).not.toHaveBeenCalled();
  });
});

/** ★ 討論会 (お客さま側と運営側) の合意を画面に載せる (2026-12-09)。 */
describe('討論会の合意 (画面)', () => {
  const seed = async (data: Partial<ClaimCase>[]) => {
    const base = { channel: 'mail', problems: [], demands: [], escalate: false, summary: 's', harshWords: 0, status: 'open', level: 'normal', receivedAt: '2026-12-01' };
    for (const d of data) await getRecordStore().insert(CLAIM_CASES_COLLECTION, { ...base, ...d });
  };

  it('受け付けたことをすぐ伝える文を出す (カスハラの疑いでは出さない)', async () => {
    await mount();
    await paste('mail', '配送が遅れた。説明して');
    const ack = await waitForElement(() => q('[data-claim-draft="ack"]'), '受付の文');
    expect(ack.textContent).toContain(CLAIM_ACK_DRAFT.split('\n')[0]);
    await paste('mail', '殺すぞ');
    await waitForElement(() => q('[data-claim-triage="harassment"]'), 'カスハラの疑い');
    expect(q('[data-claim-draft="ack"]')).toBeNull();
  });

  it('引き継ぎの文に「決める人」と「返事の期限」の欄が在る', async () => {
    await mount();
    await paste('mail', '交換してください');
    const h = await waitForElement(() => q('[data-claim-draft="handoff"]'), '引き継ぎの文');
    expect(h.textContent).toContain(CLAIM_HANDOFF_DECIDER_LINE);
    expect(h.textContent).toContain(CLAIM_HANDOFF_DUE_LINE);
  });

  it('★ 同じ注文番号の前の記録があれば知らせる', async () => {
    await seed([{ receivedAt: '2026-12-01', refs: ['AB-1234'] }, { receivedAt: '2026-12-02', refs: ['ZZ-9'] }]);
    await mount();
    await waitForElement(() => (all('[data-claim-case]').length === 2 ? container : null), '記録 2 件');
    await paste('mail', '注文番号: AB-1234 の商品がまだ届かない');
    const note = await waitForElement(() => q('[data-claim-prior]'), '前の記録の知らせ');
    expect(note.getAttribute('data-claim-prior')).toBe('1');
    expect(note.textContent).toContain('2026-12-01・AB-1234');
    await paste('mail', '注文番号: CD-5 の商品がまだ届かない');
    await waitForElement(() => q('[data-claim-triage]'), '整理した結果');
    expect(q('[data-claim-prior]')).toBeNull();
  });

  it('★ 判定を人が直せ、機械の判定は記録に残る', async () => {
    await seed([{ level: 'harassment' }]);
    await mount();
    const sel = await waitForElement(() => q<HTMLSelectElement>('select[aria-label="記録の判定 (人が直せます)"]'), '判定の欄');
    expect(sel.value).toBe('harassment');
    await act(async () => setValue(sel, 'caution'));
    await settleUntilAsync(async () => (await storedCases())[0]?.data.reviewedLevel === 'caution', '直した判定が保存される');
    expect((await storedCases())[0]?.data.level).toBe('harassment');
    await waitForElement(() => q('[data-claim-reviewed]'), '人が直した印');
    expect(q('[data-claim-reviewed]')?.textContent).toContain('カスハラの疑い');
  });

  it('★ 終了から決めた日数たった記録だけを、確かめてからまとめて消す', async () => {
    await seed([
      { status: 'closed', closedAt: '2020-01-01' },
      { status: 'closed', closedAt: localIsoDate() },
      { status: 'open' },
    ]);
    await mount();
    const button = await waitForElement(
      () => all<HTMLButtonElement>('button').find((b) => b.textContent?.includes('たった記録をまとめて消す (1 件)')) ?? null,
      '消すボタン (1 件)',
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    await act(async () => button.click());
    // 消す前に保管層を読み直すので、確認は読み終えてから出る。
    await settleUntilAsync(async () => confirm.mock.calls.length === 1, '1 度目の確認が出る');
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('1 件を消します'));
    expect(await storedCases()).toHaveLength(3);
    confirm.mockReturnValueOnce(true);
    await act(async () => button.click());
    await settleUntilAsync(async () => (await storedCases()).length === 2, '1 件だけ消える');
    expect((await storedCases()).every((r) => r.data.closedAt !== '2020-01-01')).toBe(true);
    await waitForText(() => q('[data-claim-purged]')?.textContent ?? '', '1 件の記録を消しました');
    confirm.mockRestore();
  });

  it('★ 終了にすると終了日が残る', async () => {
    await seed([{ status: 'open' }]);
    await mount();
    const sel = await waitForElement(() => q<HTMLSelectElement>('select[aria-label="記録の状態"]'), '状態の欄');
    await act(async () => setValue(sel, 'closed'));
    await settleUntilAsync(async () => (await storedCases())[0]?.data.closedAt === localIsoDate(), '終了日が残る');
  });

  it('★ 今日のカスハラの疑いが続いたら休憩をすすめる (しきい値を超えたときだけ)', async () => {
    const today = localIsoDate();
    await seed(Array.from({ length: CLAIM_BREAK_THRESHOLD }, () => ({ receivedAt: today, level: 'harassment' as const })));
    await mount();
    await waitForElement(() => (all('[data-claim-case]').length === CLAIM_BREAK_THRESHOLD ? container : null), '記録');
    expect(q('[data-claim-break]')).toBeNull();
    await seed([{ receivedAt: today, level: 'harassment' }]);
    const note = await waitForElement(() => q('[data-claim-break]'), '休憩の案内');
    expect(note.textContent).toContain(`${CLAIM_BREAK_THRESHOLD + 1} 件`);
  });
});

