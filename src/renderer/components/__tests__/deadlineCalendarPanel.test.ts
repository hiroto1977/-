/** @vitest-environment jsdom */
/**
 * 期限のカレンダー (経営サマリーの枠 · 2026-12-10) —— 実物の部品を描いて、選んで、押す。
 *
 * 今日の日付は引数で渡す (壁時計に依らない)。保存先は実物の localStorage (jsdom)。
 * 選ぶ → 一覧が変わる → 端末に残る → 描き直すと戻る、を通しで見る。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DeadlineCalendarPanel } from '../DeadlineCalendarPanel';
import {
  DEADLINE_FISCAL_MONTH_NOTE,
  DEADLINE_SCOPE_NOTE,
  DEADLINE_UNSET_NOTE,
  DEADLINE_WEEKEND_NOTE,
} from '../../data/deadlineCalendar';
import { ICS_SCOPE_NOTE } from '../../data/deadlineIcs';
import { DEADLINE_SETTINGS_KEY, loadDeadlineSettings, saveDeadlineSettings } from '../../data/deadlineStore';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function mount(today = '2026-12-10'): Promise<void> {
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(DeadlineCalendarPanel, { today }));
  });
}

async function remount(today = '2026-12-10'): Promise<void> {
  await act(async () => root?.unmount());
  await mount(today);
}

const field = (name: string): HTMLSelectElement => {
  const el = container.querySelector<HTMLSelectElement>(`select[data-deadline-field="${name}"]`);
  if (el === null) throw new Error(`選ぶ欄 ${name} が無い`);
  return el;
};

async function choose(name: string, value: string): Promise<void> {
  const el = field(name);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const rows = (): string[] =>
  [...container.querySelectorAll('[data-deadline]')].map((e) => `${e.getAttribute('data-deadline')} ${e.getAttribute('data-deadline-date')}`);
const row = (id: string): HTMLElement => {
  const el = container.querySelector<HTMLElement>(`[data-deadline="${id}"]`);
  if (el === null) throw new Error(`一覧に ${id} が無い (出ているのは ${rows().join(', ')})`);
  return el;
};
const stored = (): unknown => JSON.parse(localStorage.getItem(DEADLINE_SETTINGS_KEY) ?? 'null');

describe('★ 何も選んでいない端末', () => {
  it('選ぶよう促し、一覧は出さない。出す範囲の断りは最初から出す', async () => {
    await mount();
    expect(container.querySelector('[data-deadline-unset]')?.textContent).toBe(DEADLINE_UNSET_NOTE);
    expect(rows()).toEqual([]);
    expect(container.textContent).toContain(DEADLINE_SCOPE_NOTE);
    expect(container.textContent).not.toContain(DEADLINE_WEEKEND_NOTE);
    expect(field('entity').value).toBe('');
    expect(field('withholding').value).toBe('none');
    // 決算月の欄は、法人を選ぶまで出さない。
    expect(container.querySelector('select[data-deadline-field="fiscalEndMonth"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    // 描いただけでは、端末に何も書かない。
    expect(localStorage.getItem(DEADLINE_SETTINGS_KEY)).toBeNull();
  });

  it('選ぶ欄は名前を持つ', async () => {
    await mount();
    expect(field('entity').getAttribute('aria-label')).toBe('事業の形');
    expect(field('withholding').getAttribute('aria-label')).toBe('源泉所得税の納め方');
    expect(field('residentTax').getAttribute('aria-label')).toBe('従業員の住民税');
    // 法人税の中間申告の欄は、法人を選んだときだけ出る。
    expect(container.querySelector('select[data-deadline-field="corpInterim"]')).toBeNull();
    await choose('entity', 'corporation');
    expect(field('fiscalEndMonth').getAttribute('aria-label')).toBe('決算月');
    expect(field('corpInterim').getAttribute('aria-label')).toBe('法人税の中間申告');
    await choose('entity', 'sole-proprietor');
    expect(container.querySelector('select[data-deadline-field="corpInterim"]')).toBeNull();
  });
});

describe('★ 選ぶと、一覧が出て、端末に残る', () => {
  it('法人 → 決算月 → 源泉所得税の順に選ぶ', async () => {
    await mount();
    await choose('entity', 'corporation');
    expect(container.querySelector('[data-deadline-unset]')).toBeNull();
    expect(container.querySelector('[data-deadline-month-unset]')?.textContent).toBe(DEADLINE_FISCAL_MONTH_NOTE);
    expect(rows()).toEqual(['depreciable-asset 2027-01-31']);
    expect(container.textContent).toContain(DEADLINE_WEEKEND_NOTE);

    await choose('fiscalEndMonth', '3');
    expect(container.querySelector('[data-deadline-month-unset]')).toBeNull();
    expect(rows()).toEqual(['depreciable-asset 2027-01-31', 'corp-tax 2027-05-31', 'corp-consumption 2027-05-31']);
    expect(row('corp-consumption').textContent).toContain('消費税を納める事業者 (課税事業者) だけです。');

    await choose('withholding', 'monthly');
    expect(rows()[0]).toBe('withholding-monthly 2026-12-10');
    expect(row('withholding-monthly').textContent).toContain('今日が期限です');
    expect(row('withholding-monthly').querySelector('.badge.warn')).not.toBeNull();
    // まだ先の期限には、残りの日数の札を付けない。
    expect(row('corp-tax').querySelector('.badge')).toBeNull();

    expect(stored()).toEqual({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'monthly', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('描き直すと、選んだ内容が戻る', async () => {
    await mount();
    await choose('entity', 'sole-proprietor');
    await choose('withholding', 'semiannual');
    await remount();
    expect(field('entity').value).toBe('sole-proprietor');
    expect(field('withholding').value).toBe('semiannual');
    expect(rows()).toEqual([
      'withholding-second-half 2027-01-20',
      'withholding-slip 2027-01-31',
      'statutory-reports 2027-01-31',
      'depreciable-asset 2027-01-31',
      'income-tax 2027-03-15',
      'sole-consumption 2027-03-31',
      'withholding-first-half 2027-07-10',
    ]);
  });

  it('労働保険・社会保険の欄は「入っていない」で始まり、選ぶと 7 月 10 日の期限が並んで保存される', async () => {
    await mount();
    await choose('entity', 'sole-proprietor');
    expect(field('laborInsurance').value).toBe('no');
    expect(field('socialInsurance').value).toBe('no');
    expect(field('laborInsurance').getAttribute('aria-label')).toBe('労働保険 (労災保険・雇用保険)');
    expect(field('socialInsurance').getAttribute('aria-label')).toBe('社会保険');
    expect(rows().some((r) => r.startsWith('labor-insurance-renewal') || r.startsWith('social-insurance-santei'))).toBe(false);

    await choose('laborInsurance', 'yes');
    expect(rows()).toContain('labor-insurance-renewal 2027-07-10');
    expect(rows().some((r) => r.startsWith('social-insurance-santei'))).toBe(false);
    expect(row('labor-insurance-renewal').textContent).toContain('労働保険の年度更新');
    expect(row('labor-insurance-renewal').textContent).toContain('受付は 6 月 1 日からです。');

    await choose('socialInsurance', 'yes');
    expect(rows()).toContain('social-insurance-santei 2027-07-10');
    expect(row('social-insurance-santei').textContent).toContain('社会保険の算定基礎届');
    expect(stored()).toEqual({
      entity: 'sole-proprietor',
      fiscalEndMonth: null,
      withholding: 'none',
      laborInsurance: 'yes',
      socialInsurance: 'yes', corpInterim: 'no', residentTax: 'no',
      hiredOn: null, hiredOn2: null, hiredOn3: null,
      done: {},
    });

    await remount();
    expect(field('laborInsurance').value).toBe('yes');
    expect(field('socialInsurance').value).toBe('yes');

    await choose('laborInsurance', 'no');
    expect(rows().some((r) => r.startsWith('labor-insurance-renewal'))).toBe(false);
    expect(rows()).toContain('social-insurance-santei 2027-07-10');
  });

  it('土曜・日曜に当たる期限の行にだけ、曜日の 1 文を出す', async () => {
    saveDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'none', laborInsurance: 'yes', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2027-01-05');
    // 2027-07-10 は土曜・2027-01-31 は日曜・2027-05-31 は月曜。
    const mark = (id: string): Element | null => row(id).querySelector('[data-deadline-weekend]');
    expect(mark('labor-insurance-renewal')?.getAttribute('data-deadline-weekend')).toBe('sat');
    expect(mark('labor-insurance-renewal')?.textContent).toBe('この日は土曜日です。延びた後の期限は、提出先に確かめてください。');
    expect(mark('depreciable-asset')?.getAttribute('data-deadline-weekend')).toBe('sun');
    expect(mark('depreciable-asset')?.hasAttribute('data-deadline-holiday')).toBe(false);
    expect(mark('depreciable-asset')?.textContent).toBe('この日は日曜日です。延びた後の期限は、提出先に確かめてください。');
    expect(mark('corp-tax')).toBeNull();
    expect(row('labor-insurance-renewal').getAttribute('data-deadline-date')).toBe('2027-07-10');
  });

  it('祝日・年末年始の休みに当たる期限の行に、その名前の 1 文を出す', async () => {
    saveDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 10, withholding: 'monthly', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2028-01-05');
    // 2028-01-10 は成人の日 (月曜)・2028-12-31 は日曜で年末年始の休み・2028-01-31 は月曜の平日。
    const mark = (id: string): Element | null => row(id).querySelector('[data-deadline-closed]');
    expect(mark('withholding-monthly')?.getAttribute('data-deadline-holiday')).toBe('祝日「成人の日」');
    expect(mark('withholding-monthly')?.hasAttribute('data-deadline-weekend')).toBe(false);
    expect(mark('withholding-monthly')?.textContent).toBe('この日は祝日「成人の日」です。延びた後の期限は、提出先に確かめてください。');
    expect(mark('corp-tax')?.getAttribute('data-deadline-weekend')).toBe('sun');
    expect(mark('corp-tax')?.getAttribute('data-deadline-holiday')).toBe('年末年始 (12 月 29 日〜1 月 3 日) の休み');
    expect(mark('corp-tax')?.textContent).toBe(
      'この日は日曜日で、年末年始 (12 月 29 日〜1 月 3 日) の休みでもあります。延びた後の期限は、提出先に確かめてください。',
    );
    expect(mark('depreciable-asset')).toBeNull();
    expect(row('withholding-monthly').getAttribute('data-deadline-date')).toBe('2028-01-10');
  });

  it('雇った日の欄は、労働保険に入っているときだけ出る。入れると翌月 10 日の期限が並び、端末に残る', async () => {
    saveDeadlineSettings({ entity: 'sole-proprietor', fiscalEndMonth: null, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2026-12-10');
    const hiredField = (): HTMLInputElement | null => container.querySelector<HTMLInputElement>('input[data-deadline-field="hiredOn"]');
    const typeDate = async (value: string): Promise<void> => {
      const el = hiredField();
      if (el === null) throw new Error('雇った日の欄が無い');
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set?.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    expect(hiredField()).toBeNull();

    await choose('laborInsurance', 'yes');
    expect(hiredField()?.getAttribute('aria-label')).toBe('人を雇った日 (1 人目)');
    expect(hiredField()?.type).toBe('date');
    expect(hiredField()?.value).toBe('');
    expect(rows().some((r) => r.startsWith('employment-insurance-enroll'))).toBe(false);

    await typeDate('2026-10-20');
    // 期限 (2026-11-10) は過ぎている —— いちばん上に、過ぎた日数の札で出る。
    expect(rows()[0]).toBe('employment-insurance-enroll 2026-11-10');
    expect(row('employment-insurance-enroll').querySelector('.badge')?.textContent).toBe('30 日過ぎています');
    expect(row('employment-insurance-enroll').querySelector('.badge')?.className).toBe('badge warn');
    expect(row('employment-insurance-enroll').textContent).toContain('雇用保険の資格取得届 (10 月 20 日に雇った人の分)');
    expect(stored()).toMatchObject({ laborInsurance: 'yes', hiredOn: '2026-10-20' });

    await remount('2026-12-10');
    expect(hiredField()?.value).toBe('2026-10-20');

    // 済んだ → 雇った日を入れ直すと、済んだ印は外れる。
    await act(async () => row('employment-insurance-enroll').querySelector<HTMLButtonElement>('[data-deadline-toggle]')?.click());
    expect(row('employment-insurance-enroll').getAttribute('data-deadline-done')).toBe('true');
    await typeDate('2026-12-01');
    expect(row('employment-insurance-enroll').getAttribute('data-deadline-date')).toBe('2027-01-10');
    expect(row('employment-insurance-enroll').getAttribute('data-deadline-done')).toBe('false');

    // 日付を消すと、行も消える。
    await typeDate('');
    expect(rows().some((r) => r.startsWith('employment-insurance-enroll'))).toBe(false);
    expect(stored()).toMatchObject({ hiredOn: null });
  });

  it('雇った日は 3 人分まで: 前の欄に入れると次の欄が出て、欄ごとに 1 行ずつ並ぶ', async () => {
    saveDeadlineSettings({ entity: 'sole-proprietor', fiscalEndMonth: null, withholding: 'none', laborInsurance: 'yes', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2026-12-10');
    const dateFields = (): string[] =>
      [...container.querySelectorAll<HTMLInputElement>('input[type="date"][data-deadline-field]')].map(
        (el) => `${el.getAttribute('data-deadline-field')}|${el.getAttribute('aria-label')}|${el.value}`,
      );
    const typeDate = async (name: string, value: string): Promise<void> => {
      const el = container.querySelector<HTMLInputElement>(`input[data-deadline-field="${name}"]`);
      if (el === null) throw new Error(`日付の欄 ${name} が無い`);
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set?.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const enrollRows = (): string[] => rows().filter((r) => r.startsWith('employment-insurance-enroll'));
    expect(dateFields()).toEqual(['hiredOn|人を雇った日 (1 人目)|']);

    await typeDate('hiredOn', '2026-12-01');
    expect(dateFields()).toEqual(['hiredOn|人を雇った日 (1 人目)|2026-12-01', 'hiredOn2|人を雇った日 (2 人目)|']);

    await typeDate('hiredOn2', '2026-12-15');
    expect(dateFields()).toEqual([
      'hiredOn|人を雇った日 (1 人目)|2026-12-01',
      'hiredOn2|人を雇った日 (2 人目)|2026-12-15',
      'hiredOn3|人を雇った日 (3 人目)|',
    ]);
    await typeDate('hiredOn3', '2027-01-05');
    expect(enrollRows()).toEqual([
      'employment-insurance-enroll 2027-01-10',
      'employment-insurance-enroll-2 2027-01-10',
      'employment-insurance-enroll-3 2027-02-10',
    ]);
    expect(row('employment-insurance-enroll-2').textContent).toContain('雇用保険の資格取得届 (12 月 15 日に雇った人の分)');
    expect(stored()).toMatchObject({ hiredOn: '2026-12-01', hiredOn2: '2026-12-15', hiredOn3: '2027-01-05' });

    // 1 人目だけ済んだ → 同じ日付の 2 人目は済んでいない。
    await act(async () => row('employment-insurance-enroll').querySelector<HTMLButtonElement>('[data-deadline-toggle]')?.click());
    expect(row('employment-insurance-enroll').getAttribute('data-deadline-done')).toBe('true');
    expect(row('employment-insurance-enroll-2').getAttribute('data-deadline-done')).toBe('false');

    // 2 人目を消すと、その行だけ消える (3 人目の欄と行は残る)。
    await typeDate('hiredOn2', '');
    expect(enrollRows()).toEqual(['employment-insurance-enroll 2027-01-10', 'employment-insurance-enroll-3 2027-02-10']);
    expect(dateFields().map((f) => f.split('|')[0])).toEqual(['hiredOn', 'hiredOn2', 'hiredOn3']);

    await remount('2026-12-10');
    expect(dateFields()).toEqual([
      'hiredOn|人を雇った日 (1 人目)|2026-12-01',
      'hiredOn2|人を雇った日 (2 人目)|',
      'hiredOn3|人を雇った日 (3 人目)|2027-01-05',
    ]);

    // 労働保険を「入っていない」へ戻すと、欄も行も出ない。
    await choose('laborInsurance', 'no');
    expect(dateFields()).toEqual([]);
    expect(enrollRows()).toEqual([]);
  });

  it('従業員の住民税: 「天引きしていない」で始まり、選ぶと毎月 10 日の納入が並んで保存される', async () => {
    saveDeadlineSettings({ entity: 'sole-proprietor', fiscalEndMonth: null, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2026-12-05');
    expect(field('residentTax').value).toBe('no');
    expect([...field('residentTax').options].map((o) => `${o.value}=${o.textContent}`)).toEqual([
      'no=給与から天引きしていない',
      'yes=給与から天引きして、毎月納めている',
    ]);
    expect(rows().some((r) => r.startsWith('resident-tax-monthly'))).toBe(false);

    await choose('residentTax', 'yes');
    expect(rows()[0]).toBe('resident-tax-monthly 2026-12-10');
    expect(row('resident-tax-monthly').textContent).toContain('住民税の納入 (11 月に給与から差し引いた分)');
    expect(row('resident-tax-monthly').textContent).toContain('従業員が住む市区町村へ納めます。毎月納めていない場合は、この日付ではありません。');
    expect(stored()).toMatchObject({ residentTax: 'yes' });

    await remount('2026-12-05');
    expect(field('residentTax').value).toBe('yes');
    await choose('residentTax', 'no');
    expect(rows().some((r) => r.startsWith('resident-tax-monthly'))).toBe(false);
    expect(stored()).toMatchObject({ residentTax: 'no' });
  });

  it('法人税の中間申告: 「無い」で始まり、「在る」を選ぶと決算月の 8 か月後の末日が並んで保存される', async () => {
    saveDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2026-12-10');
    expect(field('corpInterim').value).toBe('no');
    expect([...field('corpInterim').options].map((o) => `${o.value}=${o.textContent}`)).toEqual([
      'no=無い (前の事業年度の法人税が 20 万円以下・設立 1 年目 など)',
      'yes=在る',
    ]);
    expect(rows().some((r) => r.startsWith('corp-interim'))).toBe(false);

    await choose('corpInterim', 'yes');
    expect(rows()).toEqual(['depreciable-asset 2027-01-31', 'corp-tax 2027-05-31', 'corp-consumption 2027-05-31', 'corp-interim 2027-11-30']);
    expect(row('corp-interim').textContent).toContain('法人税の中間申告と納付');
    expect(row('corp-interim').textContent).toContain('事業年度が 6 か月以下の場合は要りません。');
    expect(stored()).toMatchObject({ corpInterim: 'yes' });

    await remount('2026-12-10');
    expect(field('corpInterim').value).toBe('yes');
    await choose('corpInterim', 'no');
    expect(rows().some((r) => r.startsWith('corp-interim'))).toBe(false);
  });

  it('給与や報酬を払っていると、法定調書の提出 (1 月 31 日) が源泉徴収票の次に並ぶ', async () => {
    saveDeadlineSettings({ entity: 'sole-proprietor', fiscalEndMonth: null, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2026-12-11');
    expect(rows().some((r) => r.startsWith('statutory-reports'))).toBe(false);
    await choose('withholding', 'monthly');
    expect(rows().slice(0, 4)).toEqual([
      'withholding-monthly 2027-01-10',
      'withholding-slip 2027-01-31',
      'statutory-reports 2027-01-31',
      'depreciable-asset 2027-01-31',
    ]);
    expect(row('statutory-reports').textContent).toContain('法定調書の提出 (税務署へ)');
    expect(row('statutory-reports').textContent).toContain('前の年に払った給与や報酬についての、主な法定調書の期限です。');
  });

  it('近い期限 (早めに) は、急ぎと違う札で残りの日数を出す', async () => {
    saveDeadlineSettings({ entity: 'sole-proprietor', fiscalEndMonth: null, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount('2027-01-05');
    const badge = row('depreciable-asset').querySelector('.badge');
    expect(badge?.textContent).toBe('あと 26 日');
    expect(badge?.classList.contains('warn')).toBe(false);
  });
});

describe('★ カレンダーアプリ用のファイルを保存する', () => {
  interface Saved {
    readonly name: string;
    readonly type: string;
    readonly body: string;
  }
  let saved: Saved[];
  let revoked: string[];
  let urlBefore: { create: unknown; revoke: unknown };

  beforeEach(() => {
    saved = [];
    revoked = [];
    let last: { type: string; body: string } = { type: '', body: '' };
    // `URL` そのものは差し替えない。jsdom が持たない 2 つの口だけを、この検査の間だけ置く。
    const urlStatics = URL as unknown as { createObjectURL?: unknown; revokeObjectURL?: unknown };
    urlBefore = { create: urlStatics.createObjectURL, revoke: urlStatics.revokeObjectURL };
    urlStatics.createObjectURL = (blob: Blob): string => {
      last = { type: blob.type, body: (blob as unknown as { parts: string[] }).parts.join('') };
      return 'blob:deadline-ics';
    };
    urlStatics.revokeObjectURL = (url: string): void => {
      revoked.push(url);
    };
    const RealBlob = globalThis.Blob;
    class RecordingBlob extends RealBlob {
      readonly parts: string[];
      constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
        super(parts, options);
        this.parts = parts.map((part) => String(part));
      }
    }
    vi.stubGlobal('Blob', RecordingBlob);
    vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, type: last.type, body: last.body });
    });
  });

  afterEach(() => {
    const urlStatics = URL as unknown as Record<string, unknown>;
    urlStatics.createObjectURL = urlBefore.create;
    urlStatics.revokeObjectURL = urlBefore.revoke;
    vi.unstubAllGlobals();
  });

  const icsButton = (): HTMLButtonElement | null => container.querySelector<HTMLButtonElement>('button[data-deadline-ics]');

  it('何も選んでいない間は、ボタンを出さない', async () => {
    await mount('2026-12-11');
    expect(icsButton()).toBeNull();
    expect(container.querySelector('[data-deadline-ics-note]')).toBeNull();
  });

  it('押すと、済んでいない期限だけを入れたファイルを、今日の日付の名前で保存する', async () => {
    saveDeadlineSettings({ entity: 'sole-proprietor', fiscalEndMonth: null, withholding: 'monthly', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: { 'withholding-slip': '2027-01-31' } });
    await mount('2026-12-11');
    expect(icsButton()?.textContent).toBe('カレンダーアプリ用に保存');
    expect(icsButton()?.disabled).toBe(false);
    expect(container.querySelector('[data-deadline-ics-note]')?.textContent).toBe(ICS_SCOPE_NOTE);

    await act(async () => icsButton()?.click());
    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toBe('service-hub-deadlines-2026-12-11.ics');
    expect(saved[0]?.type).toBe('text/calendar;charset=utf-8');
    const lines = (saved[0]?.body ?? '').replace(/\r\n /g, '').split('\r\n');
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    // 一覧の順。済んだ「源泉徴収票」は入らない。
    expect(lines.filter((l) => l.startsWith('UID:'))).toEqual([
      'UID:withholding-monthly-20270110@service-hub.invalid',
      'UID:statutory-reports-20270131@service-hub.invalid',
      'UID:depreciable-asset-20270131@service-hub.invalid',
      'UID:income-tax-20270315@service-hub.invalid',
      'UID:sole-consumption-20270331@service-hub.invalid',
    ]);
    expect(lines).toContain('SUMMARY:源泉所得税の納付 (12 月に差し引いた分)');
    // 保存の口へ渡した後、作った URL は捨てる。
    expect(revoked).toEqual(['blob:deadline-ics']);
    // 端末の設定は書き換えない。
    expect(stored()).toMatchObject({ done: { 'withholding-slip': '2027-01-31' } });
  });

  it('入れる期限が無い (全部済んだ) ときは、押せない', async () => {
    saveDeadlineSettings({ entity: 'sole-proprietor', fiscalEndMonth: null, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: { 'depreciable-asset': '2027-01-31', 'income-tax': '2027-03-15', 'sole-consumption': '2027-03-31' } });
    await mount('2026-12-11');
    expect(rows()).toHaveLength(3);
    expect(icsButton()?.disabled).toBe(true);
    await act(async () => icsButton()?.click());
    expect(saved).toEqual([]);
    // 1 件戻すと、押せるようになる。
    await act(async () => row('income-tax').querySelector<HTMLButtonElement>('[data-deadline-toggle]')?.click());
    expect(icsButton()?.disabled).toBe(false);
  });
});

describe('★ 済んだ印', () => {
  it('押すと「済み」になり端末に残る。「戻す」で元に戻る', async () => {
    saveDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'monthly', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    await mount();
    const toggle = (): HTMLButtonElement => row('withholding-monthly').querySelector<HTMLButtonElement>('button')!;
    expect(toggle().textContent).toBe('済んだ');
    await act(async () => toggle().click());
    expect(row('withholding-monthly').getAttribute('data-deadline-done')).toBe('true');
    expect(row('withholding-monthly').querySelector('.badge.ok')?.textContent).toBe('済み');
    expect(row('withholding-monthly').textContent).not.toContain('今日が期限です');
    expect(toggle().textContent).toBe('戻す');
    expect(loadDeadlineSettings().settings.done).toEqual({ 'withholding-monthly': '2026-12-10' });
    // ほかの行は変わらない。
    expect(row('corp-tax').getAttribute('data-deadline-done')).toBe('false');

    await act(async () => toggle().click());
    expect(row('withholding-monthly').getAttribute('data-deadline-done')).toBe('false');
    expect(row('withholding-monthly').textContent).toContain('今日が期限です');
    expect(loadDeadlineSettings().settings.done).toEqual({});
  });

  it('次の回の日付になると、印は効かない (また出る)', async () => {
    saveDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'monthly', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: { 'withholding-monthly': '2026-12-10' } });
    await mount('2026-12-11');
    expect(row('withholding-monthly').getAttribute('data-deadline-date')).toBe('2027-01-10');
    expect(row('withholding-monthly').getAttribute('data-deadline-done')).toBe('false');
  });
});

describe('★ 端末の保存先が使えないとき', () => {
  it('保存できなければそう言い、選んだ内容は画面に残す', async () => {
    await mount();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
    });
    await choose('entity', 'sole-proprietor');
    const alert = container.querySelector('[data-deadline-save-error]');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect((alert?.textContent ?? '').length).toBeGreaterThan(10);
    expect(field('entity').value).toBe('sole-proprietor');
    expect(rows()).toContain('income-tax 2027-03-15');

    // 保存できるようになったら、断りは消える。
    vi.restoreAllMocks();
    await choose('withholding', 'monthly');
    expect(container.querySelector('[data-deadline-save-error]')).toBeNull();
    expect(stored()).toEqual({ entity: 'sole-proprietor', fiscalEndMonth: null, withholding: 'monthly', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
  });

  it('読めなければそう言い、何も選んでいない状態で始める', async () => {
    saveDeadlineSettings({ entity: 'corporation', fiscalEndMonth: 3, withholding: 'none', laborInsurance: 'no', socialInsurance: 'no', corpInterim: 'no', residentTax: 'no', hiredOn: null, hiredOn2: null, hiredOn3: null, done: {} });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw Object.assign(new Error('blocked'), { name: 'SecurityError' });
    });
    await mount();
    const note = container.querySelector('[data-deadline-read-note]');
    expect(note?.getAttribute('role')).toBe('alert');
    expect(note?.textContent).toContain('端末の保存領域を読めません');
    expect(field('entity').value).toBe('');
    expect(rows()).toEqual([]);
  });

  it('壊れた保存値は「選んでいない」として読む (投げない・断りも出さない)', async () => {
    localStorage.setItem(DEADLINE_SETTINGS_KEY, '{"entity":');
    await mount();
    expect(field('entity').value).toBe('');
    expect(container.querySelector('[role="alert"]')).toBeNull();

    localStorage.setItem(DEADLINE_SETTINGS_KEY, JSON.stringify({ entity: 'corporation', fiscalEndMonth: 99, withholding: 7, done: 'x' }));
    await remount();
    expect(field('entity').value).toBe('corporation');
    expect(field('fiscalEndMonth').value).toBe('');
    expect(field('withholding').value).toBe('none');
  });
});
