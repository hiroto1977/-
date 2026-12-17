/** @vitest-environment jsdom */
/**
 * 履歴書の画面 (2026-12-17)。実物の画面を描き、実際に打って押して、保管層へ入ること・紙に出ることを見る。
 * 氏名などは架空の人 (見本) で、実在の人ではない。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ResumePage } from '../ResumePage';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { getRecordStore } from '../../data/store';
import { MAX_RESUME_EXTRAS, RESUMES_COLLECTION, RESUME_LISTS, RESUME_SECTIONS, parseResume, type Resume } from '../../data/resume';
import { RESUME_FORM_NOTES, RESUME_GENDER_NOTE } from '../../../shared/resumeGuide';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { settleUntil, settleUntilAsync, waitForElement } from '../../__tests__/jsdomWait';
import { localIsoDate } from '../../../shared/localDate';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  await resetRecordStore();
  _resetCollectionSubscribersForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  container.remove();
  document.body.classList.remove('ds-printing');
  vi.restoreAllMocks();
});

const q = (sel: string): HTMLElement | null => container.querySelector<HTMLElement>(sel);
const all = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(sel));
const stored = () => getRecordStore().list<Resume>(RESUMES_COLLECTION);

/** 画面を描く。`rows` を渡したら、その数の控えが一覧に出るまで待つ。 */
async function mount(rows = 0): Promise<void> {
  root = createRoot(container);
  await act(async () => root!.render(createElement(ResumePage)));
  await waitForElement(() => q('[data-resume-editing]'), '履歴書の入力欄');
  await settleUntil(() => all('[data-resume-row]').length === rows && (rows > 0 || q('[data-resume-empty]') !== null), `保存した控え ${rows} 件`);
}

async function click(el: HTMLElement | null, label: string): Promise<void> {
  if (el === null) throw new Error(`${label} が無い`);
  await act(async () => el.click());
}

/** React の制御された欄へ打つ (値の tracker を通すため prototype の setter → input)。 */
async function type(label: string, value: string): Promise<void> {
  const el = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`);
  if (el === null) throw new Error(`欄「${label}」が無い`);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const valueOf = (label: string): string => container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!.value;
const notice = (): string => q('[data-resume-notice]')?.textContent ?? '';
const error = (): string => q('[data-resume-error]')?.textContent ?? '';
const save = () => click(q('[data-resume-save]'), '保存するボタン');
const NEED_NAME = '氏名か控えの名前のどちらかを入力してください';

/** 「入れる欄を選ぶ」の印を押す (外す / 戻す)。 */
const toggle = (key: string) => click(q(`[data-resume-section="${key}"]`), `欄「${key}」の印`);
/** 紙の表の行 (種類・年・月・内容)。 */
const tableRows = (mark: string) =>
  all(`[data-resume-table="${mark}"] tbody tr`).map((tr) => [tr.getAttribute('data-kind'), ...Array.from(tr.children).map((td) => td.textContent)]);
/** 紙の箱 (見出し・中身・高さ)。 */
const boxes = () =>
  all('[data-resume-box]').map((b) => [b.querySelector('th')!.textContent, b.querySelector('td')!.textContent, b.getAttribute('data-size')]);

/** ひととおり書いた 1 通 (架空の人)。 */
const SAMPLE = parseResume({
  title: 'A社 営業職',
  asOf: '2026-12-17',
  birth: '1990-04-01',
  name: '見本 太郎',
  kana: 'みほん たろう',
  address: '東京都千代田区千代田1-1',
  phone: '03-0000-0000',
  motivation: '見本の志望動機',
  education: [{ ym: '2009-03', text: '見本高等学校 卒業' }],
  work: [{ ym: '2013-04', text: '見本株式会社 入社' }],
  licenses: [{ ym: '2010-08', text: '普通自動車第一種運転免許 取得' }],
});

describe('履歴書 —— 書いて保存する', () => {
  it('開いたときは新しい履歴書で、記入日は今日・保存した控えは無い・様式の断り書きが在る', async () => {
    await mount();
    expect(q('[data-resume-editing]')!.textContent).toBe('新しい履歴書を書いています。');
    expect(valueOf('記入日')).toBe(localIsoDate());
    expect(valueOf('氏名')).toBe('');
    expect(valueOf('年の書き方')).toBe('seireki');
    expect(q('[data-resume-empty]')).not.toBeNull();
    expect(all('[data-resume-notes] li').map((li) => li.textContent)).toEqual([...RESUME_FORM_NOTES]);
    expect(q('[data-resume-save-as-new]')).toBeNull();
    expect(q('[data-resume-age]')!.textContent).toBe('生年月日と記入日を入れると、満年齢を出します。');
    expect(container.textContent).toContain('この端末の中にだけ残し、送信しません');
  });

  it('★ 氏名も控えの名前も空のままでは保存せず、理由を言う (紙も開かない)', async () => {
    await mount();
    await save();
    await settleUntil(() => error() === NEED_NAME, '氏名の断り');
    expect(await stored()).toHaveLength(0);
    await click(q('[data-resume-open-sheet]'), '紙を開くボタン');
    expect(q('[data-resume-sheet]')).toBeNull();
    expect(error()).toBe(NEED_NAME);
  });

  it('打って保存すると保管層に入り、一覧に出る。続けて直して保存すると、同じ控えを上書きする', async () => {
    await mount();
    await type('氏名', '見本 太郎');
    await type('控えの名前', 'A社 営業職');
    await type('生年月日', '1990-04-01');
    await type('記入日', '2026-12-17');
    expect(q('[data-resume-age]')!.textContent).toBe('満 36 歳 (記入日の時点)');
    await save();
    await settleUntil(() => notice().startsWith('「A社 営業職」を保存しました。'), '保存の知らせ');
    await settleUntil(() => all('[data-resume-row]').length === 1, '一覧の 1 行');
    expect(all('[data-resume-row] strong').map((s) => s.textContent)).toEqual(['A社 営業職']);
    expect(q('[data-resume-row]')!.textContent).toContain('記入日 2026-12-17');
    expect((await stored()).map((r) => [r.data.name, r.data.birth, r.data.asOf])).toEqual([['見本 太郎', '1990-04-01', '2026-12-17']]);
    await settleUntil(() => q('[data-resume-editing]')!.textContent === '保存した控え「A社 営業職」を直しています。', '直している控えの名前');
    // 入力は残る (保存した後に紙を開ける)。
    expect(valueOf('氏名')).toBe('見本 太郎');

    await type('電話', '03-0000-0000');
    await save();
    await settleUntil(() => notice().startsWith('「A社 営業職」を保存し直しました。'), '保存し直した知らせ');
    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data.phone).toBe('03-0000-0000');
  });

  it('「別の控えとして保存する」は、開いている控えを残して 2 通目を足す', async () => {
    await getRecordStore().insert(RESUMES_COLLECTION, SAMPLE);
    await mount(1);
    await click(q('[data-resume-open]'), '開くボタン');
    expect(valueOf('氏名')).toBe('見本 太郎');
    await type('控えの名前', 'B社 企画職');
    await click(q('[data-resume-save-as-new]'), '別の控えとして保存するボタン');
    await settleUntil(() => all('[data-resume-row]').length === 2, '一覧の 2 行');
    expect((await stored()).map((r) => r.data.title).sort()).toEqual(['A社 営業職', 'B社 企画職']);
    await settleUntil(() => q('[data-resume-editing]')!.textContent === '保存した控え「B社 企画職」を直しています。', '直している控えが 2 通目に移る');
  });

  it('学歴・職歴・免許の行を足して打って消せる。行の数の天井で足すボタンが止まる', async () => {
    await mount();
    const addLine = (key: string) => click(q(`[data-resume-add-line="${key}"]`), `${key} の行を足すボタン`);
    await addLine('education');
    await addLine('education');
    await type('学歴 1 行目の年月', '2009-03');
    await type('学歴 1 行目の内容', '見本高等学校 卒業');
    await type('学歴 2 行目の内容', '消す行');
    expect(q('[data-resume-list="education"]')!.textContent).toContain('学歴 (2 行)');
    await click(q('[aria-label="学歴 2 行目を消す"]'), '2 行目を消すボタン');
    expect(all('[data-resume-list="education"] [data-resume-line]')).toHaveLength(1);
    expect(valueOf('学歴 1 行目の内容')).toBe('見本高等学校 卒業');
    await type('氏名', '見本 太郎');
    await save();
    await settleUntilAsync(async () => (await stored()).length === 1, '保管層の 1 件');
    expect((await stored())[0]!.data.education).toEqual([{ ym: '2009-03', text: '見本高等学校 卒業' }]);

    const licenses = RESUME_LISTS.find((l) => l.key === 'licenses')!;
    for (let i = 0; i < licenses.max; i += 1) await addLine('licenses');
    expect(all('[data-resume-list="licenses"] [data-resume-line]')).toHaveLength(licenses.max);
    expect((q('[data-resume-add-line="licenses"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-resume-add-line="work"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('★ 行の内容が空のままなら、欄と何行目かを言って保存しない', async () => {
    await mount();
    await type('氏名', '見本 太郎');
    await click(q('[data-resume-add-line="work"]'), '職歴の行を足すボタン');
    await type('職歴 1 行目の年月', '2013-04');
    await save();
    await settleUntil(() => error() === '職歴の 1 行目の内容が未入力です', '行の断り');
    expect(await stored()).toHaveLength(0);
  });

  it('「新しく書く」は入力を空に戻し、次の保存は新しい控えになる', async () => {
    await getRecordStore().insert(RESUMES_COLLECTION, SAMPLE);
    await mount(1);
    await click(q('[data-resume-open]'), '開くボタン');
    expect(notice()).toContain('「A社 営業職」を開きました。');
    await click(q('[data-resume-new]'), '新しく書くボタン');
    expect(valueOf('氏名')).toBe('');
    expect(valueOf('記入日')).toBe(localIsoDate());
    expect(q('[data-resume-editing]')!.textContent).toBe('新しい履歴書を書いています。');
    expect(q('[data-resume-notice]')).toBeNull();
    await type('氏名', '見本 花子');
    await save();
    await settleUntil(() => all('[data-resume-row]').length === 2, '一覧の 2 行');
  });
});

describe('履歴書 —— 保存した控え', () => {
  it('「開く」で入力欄へ読み込み、× で消して「元に戻す」で戻せる', async () => {
    await getRecordStore().insert(RESUMES_COLLECTION, SAMPLE);
    await mount(1);
    await click(q('[data-resume-open]'), '開くボタン');
    expect(valueOf('氏名')).toBe('見本 太郎');
    expect(valueOf('学歴 1 行目の年月')).toBe('2009-03');
    expect(valueOf('職歴 1 行目の内容')).toBe('見本株式会社 入社');
    expect(valueOf('志望の動機、特技、好きな学科、アピールポイントなど')).toBe('見本の志望動機');

    await click(q('[aria-label="履歴書「A社 営業職」を消す"]'), '消すボタン');
    await settleUntil(() => q('[data-resume-empty]') !== null, '一覧が空');
    expect(notice()).toContain('「A社 営業職」を消しました。');
    expect(await stored()).toHaveLength(0);
    // 開いていた控えを消したので、入力は残したまま「新しい履歴書」に戻る。
    expect(q('[data-resume-editing]')!.textContent).toBe('新しい履歴書を書いています。');
    expect(valueOf('氏名')).toBe('見本 太郎');

    await click(q('[data-resume-undo]'), '元に戻すボタン');
    await settleUntil(() => all('[data-resume-row]').length === 1, '戻った 1 行');
    expect(notice()).toBe('「A社 営業職」を元に戻しました。 ');
    expect(q('[data-resume-undo]')).toBeNull();
    expect((await stored())[0]!.data).toEqual(SAMPLE);
  });

  it('★ 開いた後に別の所で書き換えられていたら保存せず、もう一度押すと上書きする', async () => {
    const row = await getRecordStore().insert(RESUMES_COLLECTION, SAMPLE);
    await mount(1);
    await click(q('[data-resume-open]'), '開くボタン');
    await type('電話', '090-0000-0000');
    // 画面の購読を外してから保管層を書き換える = 別のタブが直した形。
    _resetCollectionSubscribersForTests();
    await getRecordStore().update<Resume>(row.id, { kana: 'べつのたぶ' });
    await save();
    await settleUntil(() => error().includes('別の画面で書き換えられています'), '書き換えの断り');
    expect(error()).toContain('もう一度「保存する」を押してください');
    expect(q('[data-resume-notice]')).toBeNull();
    expect((await stored())[0]!.data.phone).toBe('03-0000-0000');
    expect(valueOf('電話')).toBe('090-0000-0000');
    await save();
    await settleUntil(() => notice().startsWith('「A社 営業職」を保存し直しました。'), '上書きの知らせ');
    expect(error()).toBe('');
    const now = (await stored())[0]!.data;
    expect([now.phone, now.kana]).toEqual(['090-0000-0000', 'みほん たろう']);
  });

  it('★ 開いた後に別の所で消されていたら作り直さずに言い、もう一度押すと新しい控えになる', async () => {
    const row = await getRecordStore().insert(RESUMES_COLLECTION, SAMPLE);
    await mount(1);
    await click(q('[data-resume-open]'), '開くボタン');
    _resetCollectionSubscribersForTests();
    await getRecordStore().remove(row.id);
    await save();
    await settleUntil(() => error().includes('既に一覧にありません'), '消されていた断り');
    expect(await stored()).toHaveLength(0);
    expect(valueOf('氏名')).toBe('見本 太郎');
    await save();
    await settleUntilAsync(async () => (await stored()).length === 1, '新しい控え');
    expect((await stored())[0]!.id).not.toBe(row.id);
  });

  it('★ 読めない欄・長すぎる文字の控えが在っても一覧を描け、開いて消せる', async () => {
    const long = 'あ'.repeat(200_000);
    await getRecordStore().insert(RESUMES_COLLECTION, { name: long, title: long, asOf: 'bad', education: 'x', work: [], licenses: [] });
    await getRecordStore().insert(RESUMES_COLLECTION, { name: 42, education: [], work: [], licenses: [] });
    await mount(2);
    expect((container.textContent ?? '').length).toBeLessThan(5_000);
    const names = all('[data-resume-row] strong').map((s) => s.textContent ?? '');
    expect(names.map((n) => [...n].length).sort((a, b) => a - b)).toEqual([10, 40]);
    expect(names).toContain('(名前が読めません)');
    expect(all('[data-resume-row]').every((r) => (r.textContent ?? '').includes('記入日なし'))).toBe(true);
    const longRow = all('[data-resume-row]').find((r) => (r.textContent ?? '').startsWith('あ'))!;
    await click(longRow.querySelector<HTMLElement>('[data-resume-open]'), '開くボタン');
    expect([...valueOf('氏名')].length).toBe(40);
    expect(valueOf('記入日')).toBe('');
  });
});

describe('履歴書 —— 紙', () => {
  async function openSheet(): Promise<HTMLElement> {
    await click(q('[data-resume-open-sheet]'), '紙を開くボタン');
    return waitForElement(() => q('[data-resume-sheet]'), '履歴書の紙');
  }

  it('紙を開くと入力は隠れ、様式の欄に書いた内容が出る (学歴 → 職歴 → 以上・満年齢・写真をはる位置)', async () => {
    await getRecordStore().insert(RESUMES_COLLECTION, SAMPLE);
    await mount(1);
    await click(q('[data-resume-open]'), '開くボタン');
    const sheet = await openSheet();
    expect((q('[data-resume-editing]')!.closest('[hidden]') as HTMLElement | null)?.hidden).toBe(true);
    expect(sheet.querySelector('h1')!.textContent).toBe('履歴書');
    expect(q('[data-resume-asof]')!.textContent).toBe('2026年12月17日現在');
    expect(q('[data-resume-name]')!.textContent).toBe('見本 太郎');
    expect(q('[data-resume-birth]')!.textContent).toBe('1990年4月1日生 (満 36 歳)');
    expect(q('[data-resume-tel]')!.textContent).toBe('03-0000-0000');
    expect(q('[data-resume-photo]')!.textContent).toBe('写真をはる位置縦 36〜40mm横 24〜30mm');
    expect(tableRows('history').slice(0, 5)).toEqual([
      ['head', '', '', '学歴'],
      ['line', '2009', '3', '見本高等学校 卒業'],
      ['head', '', '', '職歴'],
      ['line', '2013', '4', '見本株式会社 入社'],
      ['end', '', '', '以上'],
    ]);
    expect(tableRows('history')).toHaveLength(26);
    expect(q('[data-resume-table="history"] thead')!.textContent).toBe('年月学歴・職歴 (各別にまとめて書く)');
    expect(tableRows('licenses')[0]).toEqual(['line', '2010', '8', '普通自動車第一種運転免許 取得']);
    expect(tableRows('licenses')).toHaveLength(6);
    expect(boxes()).toEqual([
      ['志望の動機、特技、好きな学科、アピールポイントなど', '見本の志望動機', 'tall'],
      ['本人希望記入欄 (特に給料・職種・勤務時間・勤務地・その他についての希望などがあれば記入)', '', 'short'],
    ]);
    expect(all('[data-resume-page]').map((p) => p.getAttribute('data-resume-page'))).toEqual(['1', '2']);
    const text = sheet.textContent ?? '';
    expect(text).toContain(RESUME_GENDER_NOTE);
    expect(text).toContain('現住所以外に連絡を希望する場合のみ記入');
    // 針が当たる標本: 様式例に在る欄の名前は紙の字として拾える。
    expect(text).toContain('現住所');
    for (const absent of ['通勤', '扶養', '配偶者']) expect(text).not.toContain(absent);
    // 保存した控えをそのまま開いたので「まだ保存していません」は出ない。空いている欄も無い。
    expect(text).not.toContain('まだ保存していません');
    expect(q('[data-resume-blanks]')).toBeNull();

    await click(q('[data-resume-sheet-close]'), '戻るボタン');
    expect(q('[data-resume-sheet]')).toBeNull();
    expect(valueOf('氏名')).toBe('見本 太郎');
  });

  it('★ 保存していない内容の紙は、そう言う。空いている欄も言う (和暦を選ぶと元号で出る)', async () => {
    await mount();
    await type('氏名', '見本 花子');
    await type('記入日', '2026-12-17');
    const era = container.querySelector<HTMLSelectElement>('[aria-label="年の書き方"]')!;
    await act(async () => {
      era.value = 'wareki';
      era.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const sheet = await openSheet();
    expect(sheet.textContent).toContain('いま開いている内容は、まだ保存していません。');
    expect(q('[data-resume-blanks]')!.textContent).toBe(
      '空いている欄: 氏名のふりがな / 生年月日 / 現住所 / 電話 / 学歴 / 志望の動機、特技、好きな学科、アピールポイントなど (空けたまま刷って、手で書くこともできます)',
    );
    expect(q('[data-resume-asof]')!.textContent).toBe('令和8年12月17日現在');
    expect(q('[data-resume-birth]')!.textContent).toBe('　　　　年　　月　　日生 (満　　歳)');
    // 何も書いていない表は、見出しだけで「以上」を置かない。
    expect(tableRows('history').filter((r) => r[0] === 'end')).toHaveLength(0);
    expect(tableRows('history').filter((r) => r[0] === 'head')).toHaveLength(2);
  });

  it('メールアドレスは書いたときだけ電話の下に出し、郵便番号は〒を付ける', async () => {
    await mount();
    await type('氏名', '見本 花子');
    await type('電話', '03-0000-0000');
    await type('郵便番号', '100-0001');
    await openSheet();
    expect(q('[data-resume-tel]')!.querySelector('br')).toBeNull();
    expect(q('[data-resume-address]')!.textContent).toBe('〒100-0001');
    await click(q('[data-resume-sheet-close]'), '戻るボタン');
    await type('メールアドレス', 'hanako@example.com');
    await openSheet();
    expect(q('[data-resume-tel]')!.textContent).toBe('03-0000-0000hanako@example.com');
    expect(q('[data-resume-tel]')!.querySelector('br')).not.toBeNull();
  });

  it('「印刷」は紙だけを刷る形にして、端末の印刷を呼ぶ', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    await mount();
    await type('氏名', '見本 花子');
    await openSheet();
    await click(q('[data-resume-print]'), '印刷ボタン');
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains('ds-printing')).toBe(true);
    await act(async () => window.dispatchEvent(new Event('afterprint')));
    expect(document.body.classList.contains('ds-printing')).toBe(false);
  });
});

describe('履歴書 —— 欄を外す・足す', () => {
  async function openSheet(): Promise<HTMLElement> {
    await click(q('[data-resume-open-sheet]'), '紙を開くボタン');
    return waitForElement(() => q('[data-resume-sheet]'), '履歴書の紙');
  }
  const closeSheet = () => click(q('[data-resume-sheet-close]'), '戻るボタン');
  const has = (label: string): boolean => container.querySelector(`[aria-label="${label}"]`) !== null;

  it('初めは 15 の欄すべてに印が付き、様式例の欄が入力欄に並ぶ', async () => {
    await mount();
    const checks = all('[data-resume-section]') as HTMLInputElement[];
    expect(checks.map((c) => c.getAttribute('data-resume-section'))).toEqual(RESUME_SECTIONS.map((s) => s.key));
    expect(checks.every((c) => c.checked)).toBe(true);
    expect(q('[data-resume-section-count]')!.textContent).toBe('入れる欄を選ぶ (15 / 15)');
    expect(all('[data-resume-sections] label').map((l) => l.textContent)).toEqual(RESUME_SECTIONS.map((s) => s.label));
    for (const label of ['記入日', '氏名', '氏名のふりがな', '生年月日', '性別', '郵便番号', '現住所', '電話', 'メールアドレス', '連絡先', '志望の動機、特技、好きな学科、アピールポイントなど', '本人希望記入欄']) {
      expect(has(label), label).toBe(true);
    }
    expect(all('[data-resume-list]').map((l) => l.getAttribute('data-resume-list'))).toEqual(['education', 'work', 'licenses']);
    expect(q('[data-resume-extras]')!.textContent).toContain('足した欄 (0 個)');
  });

  it('★ 印を外した欄は入力欄と紙から消え、印を戻すと戻る (性別・写真・連絡先)', async () => {
    await mount();
    await type('氏名', '見本 花子');
    await type('性別', '書いた内容');
    await toggle('gender');
    await toggle('photo');
    await toggle('contact');
    expect(has('性別')).toBe(false);
    expect(has('連絡先')).toBe(false);
    expect(has('連絡先の電話')).toBe(false);
    expect(q('[data-resume-section-count]')!.textContent).toBe('入れる欄を選ぶ (12 / 15)');
    const sheet = await openSheet();
    // 紙 (`.resume-sheet`) の字だけを読む —— 上の案内の文は紙ではない。針が当たる標本: 外していない欄の字は紙に在る。
    const paperText = sheet.querySelector('.resume-sheet')!.textContent ?? '';
    expect(paperText).toContain('生年月日');
    for (const absent of ['※性別', '写真をはる位置', '連絡先', '書いた内容']) expect(paperText).not.toContain(absent);
    expect(q('[data-resume-gender]')).toBeNull();
    expect(q('[data-resume-gender-note]')).toBeNull();
    expect(q('[data-resume-photo]')).toBeNull();
    expect(q('[data-resume-contact]')).toBeNull();
    await closeSheet();

    await toggle('gender');
    // 保存する前なら、印を戻すと書いた内容も戻る。
    expect(valueOf('性別')).toBe('書いた内容');
    await openSheet();
    expect(q('[data-resume-gender]')!.textContent).toBe('書いた内容');
    expect(q('[data-resume-gender-note]')).not.toBeNull();
  });

  it('★ 外したまま保存すると、その欄の中身は保管層から消え、開き直しても外したまま', async () => {
    await getRecordStore().insert(RESUMES_COLLECTION, SAMPLE);
    await mount(1);
    await click(q('[data-resume-open]'), '開くボタン');
    await toggle('address');
    await toggle('work');
    await save();
    await settleUntil(() => notice().startsWith('「A社 営業職」を保存し直しました。'), '保存し直した知らせ');
    const now = (await stored())[0]!.data;
    expect(now.hidden).toEqual(['address', 'work']);
    expect([now.address, now.work]).toEqual(['', []]);
    expect(now.phone).toBe('03-0000-0000');

    await click(q('[data-resume-new]'), '新しく書くボタン');
    expect((q('[data-resume-section="address"]') as HTMLInputElement).checked).toBe(true);
    await click(q('[data-resume-open]'), '開くボタン');
    expect((q('[data-resume-section="address"]') as HTMLInputElement).checked).toBe(false);
    expect((q('[data-resume-section="work"]') as HTMLInputElement).checked).toBe(false);
    expect(has('現住所')).toBe(false);
    expect(q('[data-resume-list="work"]')).toBeNull();
    await openSheet();
    expect(q('[data-resume-table="history"] thead')!.textContent).toBe('年月学歴');
    expect(tableRows('history').filter((r) => r[0] !== 'blank')).toEqual([
      ['line', '2009', '3', '見本高等学校 卒業'],
      ['end', '', '', '以上'],
    ]);
    expect(q('[data-resume-address]')).toBeNull();
    expect(q('[data-resume-tel]')!.textContent).toBe('03-0000-0000');
  });

  it('★ 外した欄の中身は検めない (読めない入力が残っていても保存できる)', async () => {
    await mount();
    await type('氏名', '見本 花子');
    await click(q('[data-resume-add-line="work"]'), '職歴の行を足すボタン');
    await type('職歴 1 行目の年月', '2013-04');
    await save();
    await settleUntil(() => error() === '職歴の 1 行目の内容が未入力です', '行の断り');
    await toggle('work');
    await save();
    await settleUntilAsync(async () => (await stored()).length === 1, '保管層の 1 件');
    expect((await stored())[0]!.data.work).toEqual([]);
    expect(error()).toBe('');
  });

  it('1 枚目の欄をすべて外すと表が消え、2 枚目の欄をすべて外すと 2 枚目が無くなる', async () => {
    await mount();
    await type('控えの名前', '手で書く用');
    for (const key of ['asOf', 'name', 'kana', 'birth', 'gender', 'photo', 'address', 'phone', 'email', 'contact', 'education', 'work']) await toggle(key);
    let sheet = await openSheet();
    expect(all('[data-resume-table]').map((t) => t.getAttribute('data-resume-table'))).toEqual(['licenses']);
    expect(q('[data-resume-asof]')).toBeNull();
    expect(sheet.querySelector('.resume-top')).toBeNull();
    expect(all('[data-resume-page]')).toHaveLength(2);
    // 外した欄は「空いている欄」に数えない (残っている志望の動機だけを言う)。
    expect(q('[data-resume-blanks]')!.textContent).toBe('空いている欄: 志望の動機、特技、好きな学科、アピールポイントなど (空けたまま刷って、手で書くこともできます)');
    await closeSheet();
    for (const key of ['licenses', 'motivation', 'wishes']) await toggle(key);
    expect(q('[data-resume-section-count]')!.textContent).toBe('入れる欄を選ぶ (0 / 15)');
    sheet = await openSheet();
    expect(q('[data-resume-blanks]')).toBeNull();
    expect(all('[data-resume-page]')).toHaveLength(1);
    expect(all('[data-resume-table]')).toHaveLength(0);
    expect(boxes()).toEqual([]);
    expect(sheet.querySelector('h1')!.textContent).toBe('履歴書');
  });

  it('★ 欄を足すと、名前を付けた箱が紙の本人希望の後ろに並ぶ。名前だけの欄は手で書く箱になる', async () => {
    await mount();
    await type('氏名', '見本 花子');
    await click(q('[data-resume-add-extra]'), '欄を足すボタン');
    await click(q('[data-resume-add-extra]'), '欄を足すボタン');
    await click(q('[data-resume-add-extra]'), '欄を足すボタン');
    expect(q('[data-resume-extras]')!.textContent).toContain('足した欄 (3 個)');
    await type('足した欄 1 の名前', '趣味・特技');
    await type('足した欄 1 の内容', '見本の趣味');
    await type('足した欄 2 の名前', '消す欄');
    await type('足した欄 3 の名前', '手で書く欄');
    await click(q('[aria-label="足した欄 2 を消す"]'), '足した欄を消すボタン');
    expect(all('[data-resume-extra]')).toHaveLength(2);
    expect(valueOf('足した欄 2 の名前')).toBe('手で書く欄');
    await openSheet();
    expect(boxes().slice(2)).toEqual([
      ['趣味・特技', '見本の趣味', 'small'],
      ['手で書く欄', '', 'small'],
    ]);
    await closeSheet();
    await save();
    await settleUntilAsync(async () => (await stored()).length === 1, '保管層の 1 件');
    expect((await stored())[0]!.data.extras).toEqual([
      { label: '趣味・特技', text: '見本の趣味' },
      { label: '手で書く欄', text: '' },
    ]);
  });

  it('★ 足した欄の名前が空のまま中身を書くと、何個目かを言って保存しない。足せる数の天井で足すボタンが止まる', async () => {
    await mount();
    await type('氏名', '見本 花子');
    await click(q('[data-resume-add-extra]'), '欄を足すボタン');
    await type('足した欄 1 の内容', '名前の無い中身');
    await save();
    await settleUntil(() => error() === '足した欄の 1 つ目の名前が未入力です', '足した欄の断り');
    expect(await stored()).toHaveLength(0);
    for (let i = 1; i < MAX_RESUME_EXTRAS; i += 1) await click(q('[data-resume-add-extra]'), '欄を足すボタン');
    expect(all('[data-resume-extra]')).toHaveLength(MAX_RESUME_EXTRAS);
    expect((q('[data-resume-add-extra]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('記入日を外すと、満年齢は出さずに入れ方を言う', async () => {
    await mount();
    await type('生年月日', '1990-04-01');
    await type('記入日', '2026-12-17');
    expect(q('[data-resume-age]')!.textContent).toBe('満 36 歳 (記入日の時点)');
    await toggle('asOf');
    expect(q('[data-resume-age]')!.textContent).toBe('生年月日と記入日を入れると、満年齢を出します。');
    await toggle('birth');
    expect(q('[data-resume-age]')).toBeNull();
  });
});
