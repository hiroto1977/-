/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localIsoDate } from '../../../shared/localDate';
import { PastEmotions } from '../PastEmotions';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Number(localIsoDate().slice(0, 4));
let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const mood = (date: string, score = 3, note = '') => ({ date, score, note });
const analysis = (id: string, y: number) => ({ id, timestamp: new Date(y, 5, 15, 12).getTime(), excerpt: `抜粋${id}`, dominant: 'joy' });
const show = (moods: ReturnType<typeof mood>[], analyses: ReturnType<typeof analysis>[]) =>
  act(() => root.render(createElement(PastEmotions, { moods, analyses, nameOf: (d: string) => (d === 'joy' ? '喜び' : d) })));
const select = () => box.querySelector('select') as HTMLSelectElement;
const pick = (v: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select(), v);
    select().dispatchEvent(new Event('change', { bubbles: true }));
  });
const texts = (sel: string) => [...box.querySelectorAll(sel)].map((e) => e.textContent ?? '');

describe('過去の気分ログと分析 (2026-12-31)', () => {
  it('★ 年を選ぶと 10 年前の記録が出て、その年だけになる', () => {
    show([mood(`${NOW - 10}-01-05`, 2, '昔のメモ'), mood(`${NOW - 10}-01-06`, 4), mood(`${NOW}-01-01`, 5)], [analysis('new', NOW), analysis('old', NOW - 10)]);
    expect(select().getAttribute('aria-label')).toBe('気分ログと分析を見る年');
    expect(select().options).toHaveLength(12);
    expect(select().options[0]!.textContent).toBe('全部の年 (5 件)');
    expect(texts('[data-past-mood]')).toHaveLength(3);
    expect(box.querySelector('[data-past-mood-months]')).toBeNull();
    pick(String(NOW - 10));
    // 新しい順。メモが空なら区切りも出さない。
    expect(texts('[data-past-mood]')).toEqual([`${NOW - 10}-01-06 · 4/5`, `${NOW - 10}-01-05 · 2/5 · 昔のメモ`]);
    expect(texts('[data-past-mood-months] li')).toEqual(['1月: 平均 3.0/5 (2 日)']);
    expect(texts('[data-past-analysis]')).toEqual([expect.stringMatching(new RegExp(`^${NOW - 10}-06-15 · 主感情: 喜び · 「抜粋old」$`))]);
  });

  it('記録の無い年を選ぶと、無いと言う。全部の年へ戻せる', () => {
    show([mood(`${NOW}-01-01`)], []);
    pick(String(NOW - 3));
    expect(box.querySelector('[data-past-emotions-empty]')?.textContent).toBe('この年の記録はありません。');
    expect(texts('[data-past-mood]')).toEqual([]);
    pick('');
    expect(texts('[data-past-mood]')).toHaveLength(1);
    expect(box.querySelector('[data-past-emotions-empty]')).toBeNull();
  });

  it('記録が 1 件も無ければ、何も出さない', () => {
    show([], []);
    expect(box.innerHTML).toBe('');
  });
});
