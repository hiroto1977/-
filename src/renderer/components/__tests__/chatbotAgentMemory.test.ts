/**
 * @vitest-environment jsdom
 *
 * パーソナルエージェントの記憶 (2026-12-20)。実物の AI コンシェルジュに「覚えて」「何を覚えてる？」「N 番を忘れて」と打ち、
 * **この端末の保管層だけ**で覚え・答え・忘れること (橋の invoke = 網への道を 1 回も通らない) と、
 * 記憶の言い回しでない文は今までの経路へ渡ること (出来る事を崩さない) を見る。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PERSONAS, coachTurn, dailyPlan, newCoachState, type CoachState } from '../../data/goalCoach';
import { COACH_STATE_KEY } from '../../data/coachStore';
import { ChatbotWidget, guidedChips } from '../ChatbotWidget';
import { getRecordStore } from '../../data/store';
import { AGENT_MEMORY_COLLECTION, AGENT_MEMORY_LABEL, agentMemoryRecord } from '../../data/agentMemory';
import { AGENT_BRIEFING_LABEL } from '../../data/agentBriefing';
import { AGENT_GUIDE_LABEL } from '../../data/agentGuide';
import { CLAIM_CASES_COLLECTION } from '../../data/claimCases';
import { readNextActionsNow } from '../../data/nextActionSources';
import { SERVICES } from '../../services';
import { localIsoDate } from '../../../shared/localDate';
import { DEADLINE_SETTINGS_KEY } from '../../data/deadlineStore';
import { resetRecordStore } from '../../__tests__/recordStoreHarness';
import { waitForElement, waitForText } from '../../__tests__/jsdomWait';

if (!('scrollTo' in Element.prototype)) {
  (Element.prototype as unknown as Record<string, unknown>).scrollTo = () => {};
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let invoked: string[] = [];
let sentPrompts: string[] = [];

beforeEach(async () => {
  await resetRecordStore();
  invoked = [];
  sentPrompts = [];
  (window as unknown as Record<string, unknown>).serviceHub = {
    fetchSnapshot: async () => ({ ok: true, data: {} }),
    invoke: async (service: string, action: string, payload?: { messages?: { content: string }[] }) => {
      if (service === 'assistant' && action === 'providers') return { ok: true, data: { providers: [] } };
      invoked.push(`${service}/${action}`);
      for (const m of payload?.messages ?? []) sentPrompts.push(m.content);
      return { ok: true, data: { text: 'LLM の答え' } };
    },
  };
});

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  container?.remove();
  root = null;
  container = null;
  delete (window as unknown as Record<string, unknown>).serviceHub;
  localStorage.clear();
});

async function ask(text: string): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  const el = container;
  await act(async () => {
    root = createRoot(el);
    root.render(createElement(ChatbotWidget));
  });
  const fab = await waitForElement(() => el.querySelector('button'), 'AI コンシェルジュのボタン');
  await act(async () => { fab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const input = await waitForElement<HTMLInputElement>(() => el.querySelector('input'), 'チャットの入力欄');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = await waitForElement(
    () => Array.from(el.querySelectorAll('button')).find((b) => b.textContent === '送信') ?? null,
    '送信ボタン',
  );
  await act(async () => { send.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  return el;
}


async function say(el: HTMLElement, text: string): Promise<void> {
  const input = el.querySelector('input')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = Array.from(el.querySelectorAll('button')).find((b) => b.textContent === '送信')!;
  await act(async () => { send.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

async function memories(): Promise<string[]> {
  const rows = await getRecordStore().list<Record<string, unknown>>(AGENT_MEMORY_COLLECTION);
  return rows.map((r) => String(r.data.text)).sort();
}

describe('AI コンシェルジュ — パーソナルエージェントの記憶', () => {
  it('★ 覚えて → 一覧 → 1 件忘れる。どれも保管層だけで済み、網へ出ない', async () => {
    const el = await ask('「朝は 9 時から作業する」と覚えて');
    await waitForText(() => el.textContent ?? '', '覚えました:「朝は 9 時から作業する」');
    expect(el.textContent ?? '').toContain(AGENT_MEMORY_LABEL);
    expect(await memories()).toEqual(['朝は 9 時から作業する']);

    await say(el, '覚えて: 取引先 A社の締めは 20 日');
    await waitForText(() => el.textContent ?? '', '覚えました:「取引先 A社の締めは 20 日」');

    await say(el, '何を覚えてる？');
    await waitForText(() => el.textContent ?? '', '覚えていること (2 件 · この端末の中だけ)');
    const t = el.textContent ?? '';
    expect(t).toContain('1. 朝は 9 時から作業する');
    expect(t).toContain('2. 取引先 A社の締めは 20 日');

    await say(el, '1 番を忘れて');
    await waitForText(() => el.textContent ?? '', '1 番「朝は 9 時から作業する');
    expect(await memories()).toEqual(['取引先 A社の締めは 20 日']);
    expect(invoked).toEqual([]);
  });

  it('★ 秘密は覚えない (保管層に 1 件も入らない)', async () => {
    const el = await ask('パスワードは abc123 だと覚えて');
    await waitForText(() => el.textContent ?? '', '秘密は覚えません');
    expect(await memories()).toEqual([]);
    expect(invoked).toEqual([]);
  });

  it('★ 全部忘れるは確認を挟む —— 1 度目は消さず、「はい、全部忘れて」で消す。ほかの言葉で取りやめる', async () => {
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: 'A', savedAt: '2026-12-01' });
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: 'B', savedAt: '2026-12-02' });
    const el = await ask('全部忘れて');
    await waitForText(() => el.textContent ?? '', '2 件をすべて忘れます。元に戻せません');
    expect(await memories()).toEqual(['A', 'B']);
    // ほかの言葉で取りやめ —— 続けて「全部忘れて」と言っても、もう一度確認から始める
    await say(el, '何を覚えてる？');
    await waitForText(() => el.textContent ?? '', '覚えていること (2 件');
    await say(el, 'はい、全部忘れて');
    await waitForText(() => (el.textContent ?? '').split('すべて忘れます').length > 2 ? 'twice' : '', 'twice');
    expect(await memories()).toEqual(['A', 'B']);
    // 聞き返し・打ち消しでは消さず、もう一度確かめる (直す前は「全部消して」が入っていれば消した)
    for (const [i, line] of ['全部消していいの？', 'いや、全部消してほしくない'].entries()) {
      await say(el, line);
      await waitForText(() => ((el.textContent ?? '').split('すべて忘れます').length > 3 + i ? '聞いた' : ''), '聞いた');
      expect(await memories(), line).toEqual(['A', 'B']);
    }
    await say(el, 'はい、全部忘れて');
    await waitForText(() => el.textContent ?? '', '覚えていたこと 2 件をすべて忘れました');
    expect(await memories()).toEqual([]);
  });

  it('★ 「#4 を消して」に「はい」と答えると、計画から #4 だけを外す (覚えたことは消さない)。すぐ次の「元に戻す」で戻る', async () => {
    const plan = ['目標を決めたい', '会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', '1時間', '1 週間に学んだ時間', 'なし', '進めて'].reduce<CoachState | null>((s, l) => coachTurn(s, l, localIsoDate())!.state, null);
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(plan));
    for (const n of [1, 2, 3, 4, 5]) await getRecordStore().insert(AGENT_MEMORY_COLLECTION, agentMemoryRecord(`記憶${n}`, `2026-12-0${n}`));
    const saved = (): readonly number[] => (JSON.parse(localStorage.getItem(COACH_STATE_KEY)!) as CoachState).nodes.map((n) => n.id);
    const all = plan!.nodes.map((n) => n.id);
    const el = await ask('#4 を消して');
    await waitForText(() => el.textContent ?? '', 'を計画から外しますか？');
    // 外す言い方のボタンが出る
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent === '#4 を計画から外す')).toBe(true);
    expect(saved()).toEqual(all);
    await say(el, 'はい');
    await waitForText(() => el.textContent ?? '', 'を計画から外しました。');
    expect(saved()).toEqual(all.filter((id) => id !== 4));
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent === '#4 を計画に戻す')).toBe(true);
    await say(el, '元に戻す');
    await waitForText(() => el.textContent ?? '', 'を計画に戻しました。');
    expect(saved()).toEqual(all);
    await say(el, '#5 を計画から外す');
    await waitForText(() => el.textContent ?? '', '#5 「');
    expect(saved()).toEqual(all.filter((id) => id !== 5));
    expect((await memories()).length).toBe(5);
  });

  it('★ 計画が在る間の「#4 を消して」「4番を消して」では、覚えたことを消さない (直す前は 4 番目を確認なしで消していた)。「4 番を忘れて」なら消す', async () => {
    const plan = ['目標を決めたい', '会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', '1時間', '1 週間に学んだ時間', 'なし', '進めて'].reduce<CoachState | null>((s, l) => coachTurn(s, l, localIsoDate())!.state, null);
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(plan));
    for (const n of [1, 2, 3, 4, 5]) await getRecordStore().insert(AGENT_MEMORY_COLLECTION, agentMemoryRecord(`記憶${n}`, `2026-12-0${n}`));
    const el = await ask('#4 を消して');
    await waitForText(() => el.textContent ?? '', 'まだ何も変えていません。#4 「');
    await say(el, '4番を消して');
    await waitForText(() => el.textContent ?? '', '覚えたことを消すなら「4 番を忘れて」と話してください。');
    expect((await memories()).length).toBe(5);
    // 計画は変えていない (外すかを聞いた印だけが付く)
    const { dueFor: _asked, ...kept } = JSON.parse(localStorage.getItem(COACH_STATE_KEY)!) as Record<string, unknown>;
    expect(kept).toEqual(JSON.parse(JSON.stringify(plan)));
    await say(el, '4 番を忘れて');
    await waitForText(() => el.textContent ?? '', '🧠 4 番「');
    expect((await memories()).length).toBe(4);
    // 番号が詰まるので、新しい番号の一覧を見せる (直す前は、前の一覧の「5 番」のつもりで言うと、別の物が消えるか断られた)
    await waitForText(() => el.textContent ?? '', '番号が変わりました。\n🧠 覚えていること (4 件');
    // 一覧を見せた直後の「2番を消して」は、一覧の番号
    await say(el, '2番を消して');
    await waitForText(() => el.textContent ?? '', '番号が変わりました。\n🧠 覚えていること (3 件');
    expect((await memories()).length).toBe(3);
    // 計画の話だと言えば、一覧の直後でも計画の番号
    await say(el, '計画の2番を消して');
    await waitForText(() => el.textContent ?? '', '2 番のタスクは、計画にありません。覚えたことを消すなら「2 番を忘れて」と話してください。');
    expect((await memories()).length).toBe(3);
    // 一覧の後に 1 言はさんだら、もう一覧の番号ではない
    const lists = (): string => `一覧 ${String((el.textContent ?? '').split('🧠 覚えていること (3 件').length - 1)} 回`;
    expect(lists()).toBe('一覧 1 回');
    await say(el, '何を覚えてる？');
    await waitForText(lists, '一覧 2 回');
    await say(el, '今日の予定');
    await waitForText(() => el.textContent ?? '', '📅');
    await say(el, '3番を消して');
    await waitForText(() => el.textContent ?? '', '覚えたことを消すなら「3 番を忘れて」と話してください。');
    expect((await memories()).length).toBe(3);
    expect(invoked).toEqual([]);
  });

  it('★ 一覧が出なかった返事の直後の「1番を消して」は、計画の番号。最後の番号を忘れたときは、番号が変わらないので一覧を足さない', async () => {
    const plan = ['目標を決めたい', '会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', '1時間', '1 週間に学んだ時間', 'なし', '進めて'].reduce<CoachState | null>((s, l) => coachTurn(s, l, localIsoDate())!.state, null);
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(plan));
    for (const n of [1, 2]) await getRecordStore().insert(AGENT_MEMORY_COLLECTION, agentMemoryRecord(`記憶${n}`, `2026-12-0${n}`));
    const el = await ask('歯医者について覚えてる？');
    await waitForText(() => el.textContent ?? '', '「歯医者」について覚えていることはありません。');
    await say(el, '1番を消して');
    await waitForText(() => el.textContent ?? '', '覚えたことを消すなら「1 番を忘れて」と話してください。');
    expect((await memories()).length).toBe(2);
    await say(el, '2 番を忘れて');
    await waitForText(() => el.textContent ?? '', '🧠 2 番「');
    expect((await memories()).length).toBe(1);
    expect(el.textContent ?? '').not.toContain('番号が変わりました');
  });

  it('★ コーチの聞き取り中は、発話の全体が記憶の頼みのときだけ記憶の話と読む (直す前は「嫌なことを全部忘れて…」が、何度言っても答えに残らなかった)', async () => {
    const goal = ['目標を決めたい', '会社員'].reduce<CoachState | null>((s, l) => coachTurn(s, l, localIsoDate())!.state, null);
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(goal));
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, agentMemoryRecord('記憶1', '2026-12-01'));
    const el = await ask('全部忘れて');
    await waitForText(() => el.textContent ?? '', '1 件をすべて忘れます。元に戻せません');
    await say(el, '何を覚えてる？');
    await waitForText(() => el.textContent ?? '', '覚えていること (1 件');
    await say(el, 'お客さんの顔と名前を覚えていること');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', 'お客さんの顔と名前を覚えていること');
    await say(el, '嫌なことを全部忘れて笑って過ごしたいから');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '嫌なことを全部忘れて笑って過ごしたいから');
    expect((await memories()).length).toBe(1);
  });

  it('★ 範囲外の番号は断り、何も消さない', async () => {
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: 'A', savedAt: '2026-12-01' });
    const el = await ask('5 番を忘れて');
    await waitForText(() => el.textContent ?? '', '5 番の記憶はありません (いま覚えているのは 1〜1 番)');
    expect(await memories()).toEqual(['A']);
  });

  it('★ 危機の言葉は記憶より先に寄り添いへ (覚えない)', async () => {
    const el = await ask('死にたいと覚えて');
    await waitForText(() => el.textContent ?? '', '相談');
    expect(await memories()).toEqual([]);
  });

  it('★ 「〜について覚えてる？」は覚えたことから探し、一覧と同じ番号で答える。網へ出ない', async () => {
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: '朝は 9 時から作業する', savedAt: '2026-12-01' });
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: '取引先 A社の締めは 20 日', savedAt: '2026-12-02' });
    const el = await ask('A社について覚えてる？');
    await waitForText(() => el.textContent ?? '', '「A社」について覚えていること (1 件');
    const t = el.textContent ?? '';
    expect(t).toContain('2. 取引先 A社の締めは 20 日');
    expect(t).not.toContain('朝は 9 時から作業する');
    await say(el, 'C社について覚えてる？');
    await waitForText(() => el.textContent ?? '', '「C社」について覚えていることはありません');
    expect(invoked).toEqual([]);
  });

  it('対照: 記憶の言い回しでない文は今までどおり (自由質問は LLM へ回る)', async () => {
    const el = await ask('量子力学について教えて');
    await waitForText(() => el.textContent ?? '', 'LLM の答え');
    expect(invoked.length).toBeGreaterThan(0);
    expect(await memories()).toEqual([]);
  });
});

describe('AI コンシェルジュ — パーソナルエージェントの今日の用事 (段 2)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('★ 「おはよう」で近い期限と覚えている件数を言う。網へ出ない', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 0, 7, 9, 0, 0));
    localStorage.setItem(DEADLINE_SETTINGS_KEY, JSON.stringify({ entity: 'sole-proprietor', withholding: 'monthly' }));
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: 'A', savedAt: '2026-12-01' });
    const el = await ask('おはよう');
    await waitForText(() => el.textContent ?? '', '今日の用事です。');
    const t = el.textContent ?? '';
    expect(t).toContain('源泉所得税の納付 (12 月に差し引いた分) —— 2027-01-10 (あと 3 日)');
    expect(t).toContain('覚えていることが 1 件あります');
    expect(t).toContain(AGENT_BRIEFING_LABEL);
    expect(invoked).toEqual([]);
  });

  it('★ 期限のカレンダーを使っていなければ、選ぶ場所を言う', async () => {
    const el = await ask('今日の用事を教えて');
    await waitForText(() => el.textContent ?? '', '期限はまだ数えていません');
    expect(el.textContent ?? '').not.toContain('覚えていることが');
    expect(invoked).toEqual([]);
  });

  it('対照: ゴールコーチの「今日の予定」は今日の用事にしない', async () => {
    const el = await ask('今日の予定');
    await waitForText(() => el.textContent ?? '', 'ゴールコーチ');
    expect(el.textContent ?? '').not.toContain(AGENT_BRIEFING_LABEL);
  });
});

describe('AI コンシェルジュ — 覚えたことを AI へ渡す (段 3 · 送る前に選ぶ)', () => {
  async function clickChip(el: HTMLElement, label: string): Promise<void> {
    const chip = await waitForElement(
      () => Array.from(el.querySelectorAll('.concierge-chips button')).find((b) => b.textContent === label) ?? null,
      `「${label}」のボタン`,
    );
    await act(async () => { chip.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  }

  beforeEach(async () => {
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: '朝は 9 時から作業する', savedAt: '2026-12-01' });
    await getRecordStore().insert(AGENT_MEMORY_COLLECTION, { text: '取引先 A社の締めは 20 日', savedAt: '2026-12-02' });
  });

  it('★ 関係しそうな記憶が在れば、送る前に中身を見せて尋ね、選ぶまで送らない', async () => {
    const el = await ask('A社とはどう付き合えばいい？');
    await waitForText(() => el.textContent ?? '', 'この質問に関係しそうな覚えたことが 1 件あります');
    const t = el.textContent ?? '';
    expect(t).toContain('・取引先 A社の締めは 20 日');
    expect(t).not.toContain('・朝は 9 時から作業する');
    expect(invoked).toEqual([]);
  });

  it('★ 「覚えたことも送る」を押すと、見せた記憶だけを質問に足して送る', async () => {
    const el = await ask('A社とはどう付き合えばいい？');
    await waitForText(() => el.textContent ?? '', '関係しそうな覚えたこと');
    await clickChip(el, '覚えたことも送る');
    await waitForText(() => el.textContent ?? '', 'LLM の答え');
    expect(invoked).toEqual(['assistant/chat']);
    expect(sentPrompts).toHaveLength(1);
    expect(sentPrompts[0]).toContain('A社とはどう付き合えばいい？');
    expect(sentPrompts[0]).toContain('- 取引先 A社の締めは 20 日');
    expect(sentPrompts[0]).not.toContain('朝は 9 時から作業する');
  });

  it('★ 「質問だけ送る」を押すと、記憶を送らない', async () => {
    const el = await ask('A社とはどう付き合えばいい？');
    await waitForText(() => el.textContent ?? '', '関係しそうな覚えたこと');
    await clickChip(el, '質問だけ送る');
    await waitForText(() => el.textContent ?? '', 'LLM の答え');
    expect(sentPrompts).toHaveLength(1);
    expect(sentPrompts[0]).not.toContain('A社の締めは 20 日');
  });

  it('★ ほかの言葉を話しかけると、尋ねていた質問は送らない', async () => {
    const el = await ask('A社とはどう付き合えばいい？');
    await waitForText(() => el.textContent ?? '', '関係しそうな覚えたこと');
    await say(el, '何を覚えてる？');
    await waitForText(() => el.textContent ?? '', '覚えていること (2 件');
    expect(invoked).toEqual([]);
    // 尋ねていた答えの言葉を後から言っても、もう送らない (自由質問として扱う —— 記憶は渡らない)
    await say(el, '覚えたことも送る');
    await waitForText(() => (invoked.length > 0 ? 'sent' : ''), 'sent');
    expect(sentPrompts.join('\n')).not.toContain('A社の締めは 20 日');
  });

  it('対照: 関係しそうな記憶が無い質問は、今までどおり尋ねずに送る', async () => {
    const el = await ask('量子力学について教えて');
    await waitForText(() => el.textContent ?? '', 'LLM の答え');
    expect(sentPrompts[0]).not.toContain('参考 —— 利用者が覚えておくよう頼んだこと');
    expect(el.textContent ?? '').not.toContain('関係しそうな覚えたこと');
  });
});

describe('AI コンシェルジュ — 覚えたことからの案内 (2026-12-21)', () => {
  it('★ 「おすすめは？」で近い日付と画面を並べ、ボタンでその画面を開く。網へ出ない', async () => {
    const today = localIsoDate();
    const [, m, d] = today.split('-').map(Number);
    const el = await ask(`覚えて: 消費税の書類を ${m}月${d}日に出す`);
    await waitForText(() => el.textContent ?? '', '覚えました');
    await say(el, 'おすすめは？');
    await waitForText(() => el.textContent ?? '', '覚えていることからの案内です');
    const t = el.textContent ?? '';
    expect(t).toContain(`—— ${today} (今日)`);
    expect(t).toContain(AGENT_GUIDE_LABEL);

    const opened: unknown[] = [];
    const listen = (e: Event): void => { opened.push((e as CustomEvent).detail); };
    window.addEventListener('servicehub:navigate', listen);
    const chip = await waitForElement(() => Array.from(el.querySelectorAll('button')).find((b) => b.textContent === '税務試算を開いて') ?? null, '勧めた画面のボタン');
    await act(async () => { chip.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await waitForText(() => el.textContent ?? '', 'を開きます。');
    window.removeEventListener('servicehub:navigate', listen);
    expect(JSON.stringify(opened)).toContain('"tax"');
    // 次に話しかけたら、勧めたボタンは下げる。
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent === '税務試算を開いて')).toBe(false);
    expect(invoked).toEqual([]);
  });

  it('★ 「おはよう」にも、覚えたことの近い日付を添える', async () => {
    const [, m, d] = localIsoDate().split('-').map(Number);
    const el = await ask(`覚えて: 棚卸は ${m}月${d}日`);
    await waitForText(() => el.textContent ?? '', '覚えました');
    await say(el, 'おはよう');
    await waitForText(() => el.textContent ?? '', '覚えていることの近い日付:');
    expect(el.textContent ?? '').toContain('(今日)');
    expect(invoked).toEqual([]);
  });

  it('記憶を読めなければ「何も覚えていない」とは言わない', async () => {
    const spy = vi.spyOn(getRecordStore(), 'list').mockRejectedValue(new Error('locked'));
    const el = await ask('おすすめは？');
    await waitForText(() => el.textContent ?? '', 'この端末の記憶を読めませんでした');
    expect(el.textContent ?? '').not.toContain('まだ何も覚えていない');
    spy.mockRestore();
  });
});

describe('AI コンシェルジュ — 覚えたことをゴールコーチに寄せる (2026-12-22)', () => {
  it('★ 立場の候補を出し、ボタンを押すとその立場で進む。網へ出ない', async () => {
    const el = await ask('覚えて: 私は会社員');
    await waitForText(() => el.textContent ?? '', '覚えました');
    await say(el, '目標を決めたい');
    await waitForText(() => el.textContent ?? '', '「私は会社員」 → 会社員');
    // 覚えたことの候補は、コーチの今までのボタンより前に並ぶ。
    const chip = await waitForElement(() => Array.from(el.querySelectorAll('button')).find((b) => b.textContent === '会社員') ?? null, '候補のボタン');
    expect(Array.from(el.querySelectorAll('button')).map((b) => b.textContent ?? '').filter((t) => PERSONAS.some((p) => p.label === t))).toEqual(['会社員', ...PERSONAS.map((p) => p.label).filter((l) => l !== '会社員')]);
    await act(async () => { chip.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await waitForText(() => el.textContent ?? '', '「会社員」で進めます');
    expect(invoked).toEqual([]);
  });

  it('記憶を読めなくても、コーチは今までどおり進む', async () => {
    const spy = vi.spyOn(getRecordStore(), 'list').mockRejectedValue(new Error('locked'));
    const el = await ask('目標を決めたい');
    await waitForText(() => el.textContent ?? '', '経営者・事業主');
    expect(el.textContent ?? '').not.toContain('覚えていることからの候補');
    spy.mockRestore();
  });
});

describe('AI コンシェルジュ — 「おはよう」に今やることを並べる (2026-12-22)', () => {
  it('★ ホームと同じ用事を画面の名前つきで並べ、ボタンでその画面を開く。網へ出ない', async () => {
    await getRecordStore().insert(CLAIM_CASES_COLLECTION, { status: 'open', level: 'harassment', receivedAt: '2026-12-01' });
    const el = await ask('おはよう');
    await waitForText(() => el.textContent ?? '', '今やること (下のボタンで画面を開けます):');
    const want = await readNextActionsNow(localIsoDate());
    const label = (id: string): string => SERVICES.find((s) => s.id === id)!.label;
    expect(want!.actions[0]!.id).toBe('claims-harassment');
    for (const a of want!.actions.filter((x) => !x.id.startsWith('deadline-'))) expect(el.textContent ?? '').toContain(`${a.title} → ${label(a.target)}`);

    const opened: unknown[] = [];
    const listen = (e: Event): void => { opened.push((e as CustomEvent).detail); };
    window.addEventListener('servicehub:navigate', listen);
    const target = want!.actions[0]!.target;
    const chip = await waitForElement(() => Array.from(el.querySelectorAll('button')).find((b) => b.textContent === `${label(target)}を開いて`) ?? null, '用事の画面のボタン');
    await act(async () => { chip.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await waitForText(() => el.textContent ?? '', 'を開きます。');
    window.removeEventListener('servicehub:navigate', listen);
    expect(opened).toEqual([target]);
    expect(invoked).toEqual([]);
  });

  it('記録を読めなければ「やることは無い」と言わない', async () => {
    const spy = vi.spyOn(getRecordStore(), 'list').mockRejectedValue(new Error('locked'));
    const el = await ask('おはよう');
    await waitForText(() => el.textContent ?? '', '記録を読めなかったので並べられませんでした');
    expect(el.textContent ?? '').not.toContain('今すぐやることは見つかりませんでした');
    spy.mockRestore();
  });
});

describe('AI コンシェルジュ — 「おはよう」にゴールコーチの今日のタスクを並べる (2026-12-23)', () => {
  const chips = (el: HTMLElement): string[] => Array.from(el.querySelectorAll('.concierge-chips button')).map((b) => b.textContent ?? '');
  const HEAD = 'ゴールコーチの今日のタスク';
  const LINES = ['会社員', '評価を上げる', '自信を持って働けるようになる', '半年後', '1時間', '1 週間に学んだ時間', 'なし', '進めて'];
  /** 会話で計画を確定した状態 (実物のコーチで作る)。`upTo` で途中 (聞き取り中・確認中) も、`on` で始めた日も選べる。 */
  function coachState(upTo = LINES.length, on = localIsoDate()): CoachState {
    let state: CoachState = newCoachState(on);
    for (const line of LINES.slice(0, upTo)) state = coachTurn(state, line, on)!.state!;
    return state;
  }
  const saved = (): CoachState => JSON.parse(localStorage.getItem(COACH_STATE_KEY)!) as CoachState;
  const claim = (): Promise<unknown> => getRecordStore().insert(CLAIM_CASES_COLLECTION, { status: 'open', level: 'harassment', receivedAt: '2026-12-01' });
  async function pressChip(el: HTMLElement, label: string): Promise<void> {
    const chip = await waitForElement(() => Array.from(el.querySelectorAll<HTMLButtonElement>('.concierge-chips button')).find((b) => b.textContent === label) ?? null, `「${label}」のボタン`);
    await act(async () => { chip.click(); });
  }
  /** いちばん新しい「今日の用事」の返事 (n 回目が出るのを待って、その先を返す)。 */
  async function briefing(el: HTMLElement, n: number): Promise<string> {
    await waitForText(() => String((el.textContent ?? '').split('今日の用事です。').length - 1), String(n));
    const t = el.textContent ?? '';
    return t.slice(t.lastIndexOf('今日の用事です。'));
  }

  it('★ 計画が動いていれば今日のタスクを並べ、画面のボタンの後ろに「今日の予定」を出す。押すと「できた」のボタンが出る', async () => {
    const state = coachState();
    expect(state.phase).toBe('active');
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(state));
    await claim();
    const el = await ask('おはよう');
    const first = await briefing(el, 1);
    const plan = dailyPlan(state, localIsoDate());
    expect(plan.items.length).toBeGreaterThan(1);
    for (const t of plan.items) expect(first).toContain(`・#${t.id} ${t.title} (${t.minutes}分)`);
    expect(first).not.toContain('期日を過ぎたタスク'); // 今日始めた計画に、遅れは無い
    await waitForText(() => chips(el).join('|'), 'を開いて');
    const row = chips(el);
    expect(row[row.length - 1]).toBe('今日の予定');
    expect(row.some((c) => c.endsWith('を開いて'))).toBe(true); // 画面を開くボタンは今までどおり先に並ぶ
    expect(localStorage.getItem(COACH_STATE_KEY)).toBe(JSON.stringify(state)); // 読むだけ (預かった目標は書き換えない)

    await pressChip(el, '今日の予定');
    await waitForText(() => chips(el).join('|'), `✅ #${plan.items[0]!.id} できた`);
    expect(el.textContent ?? '').toContain('の予定 (使える時間');

    // ★ 会話の中で進んだ計画を読む (開いた時の写しではない): 済ませたタスクは、次の「おはよう」に並ばない
    const done = plan.items[0]!;
    await pressChip(el, `✅ #${done.id} できた`);
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"done":true');
    await say(el, 'おはよう');
    const second = await briefing(el, 2);
    const now = dailyPlan(saved(), localIsoDate());
    expect(now.items.map((t) => t.id)).not.toContain(done.id);
    expect(second).not.toContain(`・#${done.id} `);
    expect(first).toContain(`・#${done.id} `); // 針が的に当たる標本
    for (const t of now.items) expect(second).toContain(`・#${t.id} ${t.title} (${t.minutes}分)`);
    expect(invoked).toEqual([]);
  });

  it('★ 期日を過ぎたタスクの数は、今日の日付で数える', async () => {
    const past = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
    const state = coachState(LINES.length, past);
    const plan = dailyPlan(state, localIsoDate());
    expect(plan.overdue.length).toBeGreaterThan(0);
    expect(dailyPlan(state, past).overdue).toEqual([]); // 始めた日で数えると 0 件 (日付を取り違えると、この文が出ない)
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(state));
    await claim();
    const el = await ask('おはよう');
    expect(await briefing(el, 1)).toContain(`⚠ 期日を過ぎたタスクが ${plan.overdue.length} 件あります。`);
  });

  it('★ コーチを使っていないときは、タスクもボタンも足さない', async () => {
    await claim();
    const el = await ask('おはよう');
    expect(await briefing(el, 1)).not.toContain('ゴールコーチ');
    await waitForText(() => chips(el).join('|'), 'を開いて');
    expect(chips(el)).not.toContain('今日の予定');
  });

  it.each([
    ['聞き取りの途中 (計画がまだ無い)', 3, 'interview'],
    ['計画の確認中 (木は出来ているが、まだ進めると決めていない)', 7, 'review'],
  ] as const)('★ %s も、タスクもボタンも足さない。コーチの段階は進まない', async (_name, upTo, phase) => {
    const half = coachState(upTo);
    expect(half.phase).toBe(phase);
    if (phase === 'review') expect(dailyPlan(half, localIsoDate()).items.length).toBeGreaterThan(0); // 並べられる物は在る (段階で止めている)
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(half));
    await claim();
    const el = await ask('おはよう');
    expect(await briefing(el, 1)).not.toContain('ゴールコーチ');
    await waitForText(() => chips(el).join('|'), 'を開いて');
    expect(chips(el)).not.toContain('今日の予定');
    expect(localStorage.getItem(COACH_STATE_KEY)).toBe(JSON.stringify(half));
  });

  it('★ 画面を開くボタンが無いとき (記録を読めない) も「今日の予定」を出す。原因を聞いている途中でも隠れない', async () => {
    const active = coachState();
    const target = dailyPlan(active, localIsoDate()).items[0]!;
    const asking = coachTurn(active, `💦 #${target.id} できなかった`, localIsoDate())!.state!;
    expect(asking.splitFor).toBe(target.id);
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(asking));
    const spy = vi.spyOn(getRecordStore(), 'list').mockRejectedValue(new Error('locked'));
    const el = await ask('おはよう');
    const reply = await briefing(el, 1);
    expect(reply).toContain('記録を読めなかったので並べられませんでした');
    expect(reply).toContain(HEAD);
    await waitForText(() => chips(el)[0] ?? '', '今日の予定');
    expect(chips(el).some((c) => c.endsWith('を開いて'))).toBe(false);
    expect(chips(el)).toContain('キャンセル'); // 原因を答えるボタンも、そのまま押せる
    spy.mockRestore();
  });

  it('★ 次に話しかけたら「今日の予定」のボタンは下げる (ほかの案内のボタンに混ざらない)', async () => {
    const today = localIsoDate();
    const [, m, d] = today.split('-').map(Number);
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(coachState()));
    await claim();
    const el = await ask(`覚えて: 消費税の書類を ${m}月${d}日に出す`);
    await waitForText(() => el.textContent ?? '', '覚えました');
    await say(el, 'おはよう');
    // 「今日の予定」はコーチのボタンにも在るので、用事の返事が出たことは画面を開くボタンで待つ
    await waitForText(() => chips(el).join('|'), 'を開いて');
    expect(chips(el)[chips(el).length - 1]).toBe('今日の予定');
    await say(el, 'おすすめは？');
    await waitForText(() => el.textContent ?? '', '覚えていることからの案内です');
    await waitForText(() => chips(el).join('|'), '税務試算を開いて');
    expect(chips(el)).not.toContain('今日の予定');
    expect(invoked).toEqual([]);
  });

  it('★ 「🗑 履歴」で計画ごと消したら、返事に付いていたボタンも下げる (消した計画を、残ったボタンが作り直さない)', async () => {
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(coachState()));
    await claim();
    const el = await ask('おはよう');
    await briefing(el, 1);
    await waitForText(() => chips(el).join('|'), 'を開いて');
    expect(chips(el)).toContain('今日の予定'); // 針が的に当たる標本
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const erase = await waitForElement(() => el.querySelector<HTMLButtonElement>('button[aria-label="会話履歴を消去"]'), '「🗑 履歴」のボタン');
    await act(async () => { erase.click(); });
    await waitForText(() => String(localStorage.getItem(COACH_STATE_KEY)), 'null');
    expect(chips(el)).not.toContain('今日の予定');
    expect(chips(el).some((c) => c.endsWith('を開いて'))).toBe(false);
  });

  it('★ 記録を読んでいる間に「🗑 履歴」で計画を消したら、遅れて出る返事に消したタスクを並べない', async () => {
    const state = coachState();
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify(state));
    await claim();
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const store = getRecordStore();
    const real = store.list.bind(store);
    const spy = vi.spyOn(store, 'list').mockImplementation((async (...a: Parameters<typeof real>) => {
      await gate;
      return real(...a);
    }) as typeof store.list);
    const el = await ask('おはよう');
    const erase = await waitForElement(() => {
      const b = el.querySelector<HTMLButtonElement>('button[aria-label="会話履歴を消去"]');
      return b !== null && !b.disabled ? b : null;
    }, '押せる「🗑 履歴」');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => { erase.click(); });
    expect(localStorage.getItem(COACH_STATE_KEY)).toBeNull();
    await act(async () => { open(); });
    const reply = await briefing(el, 1);
    expect(reply).not.toContain('ゴールコーチ');
    expect(reply).not.toContain(dailyPlan(state, localIsoDate()).items[0]!.title);
    await waitForText(() => chips(el).join('|'), 'を開いて');
    expect(chips(el)).not.toContain('今日の予定');
    spy.mockRestore();
  });

  it('ボタンの並び: 画面 → 言葉。画面が無いときだけコーチのボタンを続け、同じ文は 1 つにする', () => {
    expect(guidedChips(['売上集計を開いて'], ['今日の予定'], ['✅ #4 できた'])).toEqual(['売上集計を開いて', '今日の予定']);
    expect(guidedChips([], ['今日の予定'], ['✅ #4 できた', '今日の予定', '全体を見せて'])).toEqual(['今日の予定', '✅ #4 できた', '全体を見せて']);
    expect(guidedChips(['売上集計を開いて'], [], ['全体を見せて'])).toEqual(['売上集計を開いて']);
  });
});
