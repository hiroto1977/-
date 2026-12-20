/** @vitest-environment jsdom */
/**
 * チームページの給与計算パネル (通勤手当の非課税限度・賞与の源泉徴収) — 入力欄が
 * 読めない値を黙って 0 にしないことを、実際に描画して確かめる。
 *
 * 以前は `Number(x) || 0` で、全角の「５００，０００」や「50万」を打つと賞与 0 のまま
 * 「源泉徴収税額 ¥0」と自信ありげに出た。税額の欄で黙って 0 になるのは重い。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TeamPage } from '../TeamPage';
import { _resetRecordStoreForTests } from '../../data/store';
import { _resetCollectionSubscribersForTests } from '../../data/useCollection';
import { bonusWithholdingTax, calcEmployerCost, publicTransportCommute, WORKERS_ACCIDENT_INDUSTRIES } from '../../../shared/payroll';
import { jpy } from '../../../shared/formatters';
import { waitForText } from '../../__tests__/jsdomWait';

beforeAll(() => {
  (globalThis as unknown as { serviceHub: unknown }).serviceHub = {
    getVersion: () => Promise.resolve('0.1.0-web'),
    listConfigured: () => Promise.resolve([]),
    fetchSnapshot: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    invoke: () => Promise.resolve({ ok: false, code: 'x', message: 'x' }),
    openExternal: () => Promise.resolve(),
    oauthSupported: () => Promise.resolve(false),
    setToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
  };
});

function changeInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('HTMLInputElement value setter not found');
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

let container: HTMLDivElement;
let root: Root | null = null;

const q = {
  input: (label: string) => {
    const el = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    if (!el) throw new Error(`input "${label}" not found`);
    return el;
  },
  guardText: (label: string) => q.input(label).parentElement?.textContent ?? '',
  stat: (label: string) => {
    const tile = Array.from(container.querySelectorAll('div')).find(
      (d) => d.firstElementChild?.textContent === label && d.children.length === 2,
    );
    if (!tile) throw new Error(`stat "${label}" not found`);
    return tile.children[1]!.textContent ?? '';
  },
};

async function type(label: string, value: string): Promise<void> {
  await act(async () => { changeInput(q.input(label), value); });
}

beforeEach(async () => {
  _resetRecordStoreForTests();
  _resetCollectionSubscribersForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('business-hub-data');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(TeamPage));
  });
  await settle();
});

afterEach(async () => {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  document.body.removeChild(container);
});

describe('チームページ — 給与計算の入力欄は黙って 0 にしない', () => {
  it('初期値の税額が、共有の計算と同じ数字で出る', () => {
    const bw = bonusWithholdingTax({ bonus: 500_000, socialInsurance: 75_000, prevMonthSalaryAfterSI: 300_000 });
    expect(q.stat('源泉徴収税額')).toBe(jpy(bw.tax));
    expect(q.stat('課税対象 (賞与−社保)')).toBe(jpy(bw.taxableBonus));
    expect(q.stat('公共交通: 非課税')).toBe(jpy(publicTransportCommute(160_000).nonTaxable));
  });

  it('読めない値は fatal の文言と aria-invalid で知らせ、税額は算定しない', async () => {
    await type('賞与額 (円)', '百');
    expect(q.input('賞与額 (円)').getAttribute('aria-invalid')).toBe('true');
    // 欄の文は画面の扱いどおりに「判定を出さない」と言う (パス 493l)
    expect(q.guardText('賞与額 (円)')).toContain('「百」を数値として読み取れません。直すまで、この欄を使う判定は出していません。');
    expect(q.guardText('賞与額 (円)')).not.toContain('として計算されています');
    // **パス 213 で `¥0` から「算定していません」へ変えた。** それまでこの検査は
    // 「税額は 0 になる」を留めていた —— つまり**欠陥を仕様として固定していた**。
    // 読めない賞与額から源泉徴収税額 ¥0 を出すのは「源泉徴収しなくてよい」と
    // 読めるので、段ごと断る (`PAYROLL_READS.bonus`)。
    expect(() => q.stat('源泉徴収税額')).toThrow('not found');
    await waitForText(() => container.querySelector('[data-refused-fields]')?.textContent ?? '', '賞与額 (円)');
    // パス 213 が残した「文言の 0 の句はこの欄について既に正しくない」はパス 493l で閉じた ——
    // 表を `refusingSpecs('judgement')` で包み、関門がその宣言に従って結果を選ぶ。
  });

  it('単位語つき (50万) は単位を外すよう促す', async () => {
    await type('賞与額 (円)', '50万');
    expect(q.guardText('賞与額 (円)')).toContain('単位付きのため読み取れません');
  });

  it('全角の数字・桁区切りは読める (以前は Number() が NaN にして 0 だった)', async () => {
    await type('賞与額 (円)', '６００，０００');
    expect(q.input('賞与額 (円)').getAttribute('aria-invalid')).toBeNull();
    const bw = bonusWithholdingTax({ bonus: 600_000, socialInsurance: 75_000, prevMonthSalaryAfterSI: 300_000 });
    expect(q.stat('源泉徴収税額')).toBe(jpy(bw.tax));
    expect(q.stat('課税対象 (賞与−社保)')).toBe(jpy(bw.taxableBonus));
  });

  it('マイカー片道は km の単位で言い、0 km (マイカー通勤なし) は通す', async () => {
    // 単位語は桁の尋ねに出る。読めない値の文は単位ではなく結果 (判定を出さない) を言う (パス 493l)
    await type('マイカー片道 (km)', '1500');
    expect(q.guardText('マイカー片道 (km)')).toContain('1,500 km は想定の範囲を超えています。');
    await type('マイカー片道 (km)', 'abc');
    expect(q.guardText('マイカー片道 (km)')).toContain('「abc」を数値として読み取れません。直すまで、この欄を使う判定は出していません。');
    await type('マイカー片道 (km)', '0');
    expect(q.input('マイカー片道 (km)').getAttribute('data-guard')).toBe('ok');
    expect(q.stat('マイカー: 非課税限度/月')).toBe(jpy(0));
  });

  it('通勤手当が 100 万円を超えると桁の確認を促す (warn・計算は続く)', async () => {
    await type('公共交通機関の月額 (円)', '1600000');
    expect(q.input('公共交通機関の月額 (円)').getAttribute('data-guard')).toBe('warn');
    expect(q.guardText('公共交通機関の月額 (円)')).toContain('桁を間違えていないか確認してください');
    expect(q.stat('公共交通: 課税(超過)')).toBe(jpy(publicTransportCommute(1_600_000).taxable));
  });
});

describe('チームページ — 人件費の会社負担総額', () => {
  it('初期値 (額面 30 万円・1 人) は共有の計算と同じ数字で出る', () => {
    const c = calcEmployerCost(300_000);
    expect(q.stat('会社負担: 厚生年金')).toBe(jpy(c.pension));
    expect(q.stat('会社負担: 健康保険')).toBe(jpy(c.health));
    expect(q.stat('法定福利費 合計 (1 人・月)')).toBe(jpy(c.employerContributions));
    expect(q.stat('人件費総額 (1 人・月)')).toBe(jpy(c.totalCost));
    expect(q.stat('人件費総額 (1 人・年額)')).toBe(jpy(c.totalCost * 12));
  });

  it('人数を掛けた年額が出て、介護保険ありでは健康保険が増える', async () => {
    await type('人数 (人)', '5');
    await type('1 人あたり額面月給 (円)', '４００，０００');
    const c = calcEmployerCost(400_000);
    expect(q.stat('人件費総額 (5 人・年額)')).toBe(jpy(c.totalCost * 5 * 12));
    await act(async () => { q.input('介護保険あり (40歳以上65歳未満)').click(); });
    const care = calcEmployerCost(400_000, { withCare: true });
    expect(care.health).toBeGreaterThan(c.health);
    expect(q.stat('会社負担: 健康保険')).toBe(jpy(care.health));
  });

  it('労災保険の業種を選ぶと、その率で会社負担の労災保険が変わる (2026-12-19)', async () => {
    // 既定は「その他の各種事業」(1000 分の 3)
    expect(q.stat('会社負担: 労災保険')).toBe(jpy(calcEmployerCost(300_000).workersAccident));
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="労災保険の業種"]');
    expect(select).not.toBeNull();
    // 選べる業種は、税務ページ ⑮ と同じ表 + 表に無い業種
    expect(Array.from(select!.options).map((o) => o.value)).toEqual([
      ...WORKERS_ACCIDENT_INDUSTRIES.map((i) => i.key),
      'custom',
    ]);
    await act(async () => {
      select!.value = 'construction';
      select!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const build = calcEmployerCost(300_000, { workersAccidentRate: 0.0095 });
    expect(build.workersAccident).toBe(2_850);
    expect(q.stat('会社負担: 労災保険')).toBe(jpy(2_850));
    expect(q.stat('法定福利費 合計 (1 人・月)')).toBe(jpy(build.employerContributions));
    expect(q.stat('人件費総額 (1 人・月)')).toBe(jpy(build.totalCost));
    expect(container.textContent).toContain('1000 分の 9.5');
    // 表の業種を選んでいる間は、率を入れる欄を出さない
    expect(container.querySelector('input[aria-label="労災保険率 (1000 分の)"]')).toBeNull();
  });

  it('表に無い業種は率を自分で入れ、読めない率は人件費を断る (2026-12-19)', async () => {
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="労災保険の業種"]')!;
    await act(async () => {
      select.value = 'custom';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await type('労災保険率 (1000 分の)', '88');
    expect(q.stat('会社負担: 労災保険')).toBe(jpy(calcEmployerCost(300_000, { workersAccidentRate: 0.088 }).workersAccident));
    await type('労災保険率 (1000 分の)', '-1');
    expect(q.input('労災保険率 (1000 分の)').getAttribute('aria-invalid')).toBe('true');
    expect(() => q.stat('人件費総額 (1 人・月)')).toThrow('not found');
    await type('労災保険率 (1000 分の)', '101');
    expect(q.input('労災保険率 (1000 分の)').getAttribute('aria-invalid')).toBe('true');
    expect(() => q.stat('会社負担: 労災保険')).toThrow('not found');
  });

  it('読めない額面・人数は 0 の人件費を出さず、判定ごと断る', async () => {
    await type('1 人あたり額面月給 (円)', '30万');
    expect(q.input('1 人あたり額面月給 (円)').getAttribute('aria-invalid')).toBe('true');
    expect(() => q.stat('人件費総額 (1 人・月)')).toThrow('not found');
    await type('1 人あたり額面月給 (円)', '300000');
    await type('人数 (人)', '0');
    expect(q.input('人数 (人)').getAttribute('aria-invalid')).toBe('true');
    expect(() => q.stat('法定福利費 合計 (1 人・月)')).toThrow('not found');
  });
});

describe('チームページ — 給与の計算は畳んで出す (2026-12-14)', () => {
  it('計算の欄は畳みの中で、最初は閉じている。開くと欄と税額が出る', async () => {
    const d = container.querySelector<HTMLDetailsElement>('details[data-team-payroll]');
    expect(d).not.toBeNull();
    expect(d!.open).toBe(false);
    expect(d!.querySelector('summary')?.textContent).toBe('通勤手当・賞与の源泉徴収・人件費を計算する');
    // 欄はどれも畳みの中 (外に残った欄は畳んでも画面が短くならない)
    for (const label of ['賞与額 (円)', '人数 (人)']) {
      expect(q.input(label).closest('details')).toBe(d);
    }
    await act(async () => { d!.open = true; });
    expect(q.stat('源泉徴収税額')).not.toBe('');
  });
});
