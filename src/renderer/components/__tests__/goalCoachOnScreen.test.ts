/**
 * @vitest-environment jsdom
 *
 * 実物の AI コンシェルジュを描いて、**ゴールコーチ**と話す。
 *
 * 見るのは 3 つ: 会話だけで目標 → 木 → 今日の予定まで行けること・預かった目標が
 * 端末に残り「🗑 履歴」で消えること・**つらい言葉はコーチに渡らず寄り添いへ回る**こと。
 * 純ロジックは `goalCoach.test.ts` が持つ。ここは配線 (描いて打つ) だけを留める。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ChatbotWidget } from '../ChatbotWidget';
import { COACH_STATE_KEY } from '../../data/coachStore';
import { waitForElement, waitForText } from '../../__tests__/jsdomWait';
import { addIsoDays } from '../../../shared/isoDate';
import { localIsoDate } from '../../../shared/localDate';

if (!('scrollTo' in Element.prototype)) {
  (Element.prototype as unknown as Record<string, unknown>).scrollTo = () => {};
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  container?.remove();
  root = null;
  container = null;
  localStorage.clear();
});

async function open(): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  const el = container;
  await act(async () => {
    root = createRoot(el);
    root.render(createElement(ChatbotWidget));
  });
  const fab = await waitForElement(() => el.querySelector('button'), 'AI コンシェルジュのボタン');
  await act(async () => { fab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await waitForElement<HTMLInputElement>(() => el.querySelector('input'), 'チャットの入力欄');
  return el;
}

async function say(el: HTMLElement, text: string): Promise<void> {
  const input = el.querySelector('input') as HTMLInputElement;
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
}

const INTERVIEW = ['目標を決めたい', '1', '月の売上を 100 万円にする', '家族を安心させたいから', '2027-12-31', '1時間', '月次売上が 100 万円を超えること', '営業の時間が取れない'];

describe('ゴールコーチ — コンシェルジュの中で', () => {
  it('★ 会話だけで目標 → 逆算の木 → 今日の予定まで進み、目標が端末に残る', async () => {
    const el = await open();
    for (const line of INTERVIEW) await say(el, line);
    await waitForText(() => el.textContent ?? '', '月の売上を 100 万円にする');
    expect(el.textContent ?? '').toContain('ゴールコーチ');
    await say(el, 'これで進める');
    await say(el, '今日の予定');
    await waitForText(() => el.textContent ?? '', '今日');
    const saved = localStorage.getItem(COACH_STATE_KEY);
    expect(saved).not.toBeNull();
    // 目標を端末に残している (画面を閉じても翌日続けられる)
    expect(saved).toContain('月の売上を 100 万円にする');
  });

  const press = async (el: HTMLElement, label: string): Promise<void> => {
    const chip = await waitForElement(
      () => Array.from(el.querySelectorAll<HTMLButtonElement>('.concierge-chips button')).find((b) => b.textContent === label) ?? null,
      `候補のボタン「${label}」`,
    );
    await act(async () => { chip.click(); });
  };
  const savedAnswers = (): Record<string, string> => (JSON.parse(localStorage.getItem(COACH_STATE_KEY) ?? 'null') as { answers: Record<string, string> }).answers;

  it('★ 立場から障害まで、出たボタンを押すだけで計画まで進む。途中で開き直しても続きのボタンが出る (2026-12-23)', async () => {
    let el = await open();
    await say(el, '目標を決めたい');
    for (const label of ['会社員', '評価を上げる', '自信を持って働けるようになる']) await press(el, label);
    await waitForText(() => el.textContent ?? '', '(3/6)');
    // 開き直す (端末に残した続きから)
    await act(async () => { root!.unmount(); });
    container!.remove();
    el = await open();
    for (const label of ['半年後', '1時間', '1 週間に学んだ時間', '周りに相談できる人がいない']) await press(el, label);
    await waitForText(() => el.textContent ?? '', '期限から逆算して計画を作りました');
    expect(savedAnswers()).toMatchObject({ goal: '評価を上げる', hours: '60分', measure: '1 週間に学んだ時間', blocker: '周りに相談できる人がいない' });
    await press(el, '進めて');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"phase":"active"');
    // 計画ができた後に開き直すと、予定のボタンといつもの提案の両方が在る
    await act(async () => { root!.unmount(); });
    container!.remove();
    el = await open();
    const chips = Array.from(el.querySelectorAll('.concierge-chips button')).map((b) => b.textContent);
    expect(chips).toEqual(['今日の予定', '全体を見せて', '何ができる？', '額面40万の手取りは？', '組織の体制を教えて']);
  });

  it('★ 目標に数字を書けば、測り方の先頭にその数字が出る (2026-12-22)', async () => {
    const el = await open();
    for (const line of ['目標を決めたい', '1', '月の売上を 100 万円にする', '家族を安心させたいから', '半年後', '1時間']) await say(el, line);
    await press(el, '目標の「100 万円」に届いたか');
    await waitForText(() => el.textContent ?? '', '(6/6)');
    expect(savedAnswers().measure).toBe('目標の「100 万円」に届いたか');
  });

  it('★ 予定の「できた」を押すと完了が端末に残り、「取り消し」で戻る (2026-12-23)', async () => {
    const el = await open();
    for (const line of INTERVIEW) await say(el, line);
    await say(el, 'これで進める');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"phase":"active"');
    const before = localStorage.getItem(COACH_STATE_KEY)!;
    const chip = await waitForElement(
      () => Array.from(el.querySelectorAll<HTMLButtonElement>('.concierge-chips button')).find((b) => /^✅ #\d+ できた$/u.test(b.textContent ?? '')) ?? null,
      '「できた」のボタン',
    );
    const id = /#(\d+)/.exec(chip.textContent ?? '')![1]!;
    await act(async () => { chip.click(); });
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"done":true');
    await press(el, `↩ #${id} 取り消し`);
    await waitForText(() => el.textContent ?? '', 'の完了を取り消しました');
    expect(JSON.parse(localStorage.getItem(COACH_STATE_KEY)!)).toEqual(JSON.parse(before));
  });

  it('★ 「コーチをやめる」で預かった目標を端末から消す', async () => {
    const el = await open();
    await say(el, '目標を決めたい');
    await waitForText(() => el.textContent ?? '', '経営者・事業主');
    expect(localStorage.getItem(COACH_STATE_KEY)).not.toBeNull();
    await say(el, 'コーチをやめる');
    await waitForText(() => el.textContent ?? '', '消');
    expect(localStorage.getItem(COACH_STATE_KEY)).toBeNull();
  });

  const state = (): unknown => JSON.parse(localStorage.getItem(COACH_STATE_KEY) ?? 'null');
  const chipsOf = (el: HTMLElement): (string | null)[] => Array.from(el.querySelectorAll('.concierge-chips button')).map((b) => b.textContent);
  /** 進行中の計画まで進めた画面と、端末に残った計画。 */
  async function withPlan(upTo: 'review' | 'active' = 'active'): Promise<{ el: HTMLElement; plan: unknown }> {
    const el = await open();
    for (const line of INTERVIEW) await say(el, line);
    if (upTo === 'active') await say(el, 'これで進める');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', `"phase":"${upTo}"`);
    return { el, plan: state() };
  }

  it('★ 終了・やり直しで消した計画は、「元に戻す」で端末へ戻る。ほかの話や、もう 1 度の「やり直し」をはさんでも戻せる', async () => {
    const { el, plan } = await withPlan();
    // 終了 → ボタンで戻す
    await say(el, 'コーチを終了');
    await waitForText(() => el.textContent ?? '', 'コーチを終了し、保存していた目標と計画を消しました。');
    expect(localStorage.getItem(COACH_STATE_KEY)).toBeNull();
    await press(el, '元に戻す');
    await waitForText(() => el.textContent ?? '', '元に戻しました。目標と計画は、そのままです。');
    expect(state()).toEqual(plan);
    expect(chipsOf(el)).toEqual(['今日の予定', '全体を見せて']);

    // やり直し → もう 1 度やり直し → 言葉で戻す
    await say(el, 'やり直し');
    await waitForText(() => el.textContent ?? '', '最初からやり直します。');
    expect(state()).toMatchObject({ phase: 'persona', nodes: [] });
    await say(el, 'やり直し');
    await waitForText(() => el.textContent ?? '', 'まだ戻せます。');
    await say(el, '間違えた、元に戻して');
    await waitForText(() => JSON.stringify(state()), JSON.stringify(plan));

    // 終了 → ほかの話 → ボタンが残っていて、押せば戻る
    await say(el, 'コーチを終了');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '(消えた)', '(消えた)');
    await say(el, '額面40万の手取りは？');
    await waitForText(() => el.textContent ?? '', '手取り');
    expect(chipsOf(el)).toContain('元に戻す');
    await press(el, '元に戻す');
    await waitForText(() => JSON.stringify(state()), JSON.stringify(plan));
  });

  it('★ 次の聞き取りを始めたら、前の計画は戻せない。効かないボタンを残さず、そう言う', async () => {
    const { el } = await withPlan();
    await say(el, 'コーチを終了');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '(消えた)', '(消えた)');
    await say(el, '目標を決めたい');
    await waitForText(() => String(chipsOf(el)), '元に戻す');
    await press(el, '会社員');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"phase":"interview"');
    expect(chipsOf(el)).not.toContain('元に戻す');
    const now = state();
    await say(el, '元に戻す');
    await waitForText(() => el.textContent ?? '', '消した目標と計画は、もう戻せません (戻せるのは、消した直後だけです)。');
    expect(state()).toEqual(now);
  });

  it('★ ボタンの 2 度押しの 2 度目は、入れ替わったボタンに当たっても受けない (「元に戻す」の後の「進めて」・「目標を決めたい」の後の立場)', async () => {
    const clock = vi.spyOn(Date, 'now');
    /** 指やマウスで押す (`detail` は、ブラウザが数えた続けて押した回数)。 */
    const tap = async (el: HTMLElement, label: string, detail = 1): Promise<void> => {
      const chip = await waitForElement(() => Array.from(el.querySelectorAll<HTMLButtonElement>('.concierge-chips button')).find((b) => b.textContent === label) ?? null, `候補のボタン「${label}」`);
      await act(async () => { chip.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })); });
    };
    try {
      const { el, plan } = await withPlan('review');
      let at = 1_800_000_000_000;
      clock.mockImplementation(() => at);
      await say(el, 'コーチをやめるとどうなる？');
      await tap(el, 'コーチを終了');
      await waitForText(() => el.textContent ?? '', 'コーチを終了し、保存していた目標と計画を消しました。');
      at += 300;
      await tap(el, '目標を決めたい');
      expect(state()).toBeNull();
      expect(chipsOf(el)).toContain('元に戻す');
      at += 200;
      await tap(el, '元に戻す');
      await waitForText(() => JSON.stringify(state()), JSON.stringify(plan));
      at += 300;
      await tap(el, '進めて');
      expect(state()).toEqual(plan);
      // ゆっくりした 2 度押しも、ブラウザが 2 回目と数えたら受けない
      at += 450;
      await tap(el, '進めて', 2);
      expect(state()).toEqual(plan);
      // 対照: 間を置けば、ふつうに押せる。キーボード (`detail` が 0) は、いつでも押せる
      await tap(el, '進めて');
      await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"phase":"active"');
      await press(el, '全体を見せて');
      await waitForText(() => el.textContent ?? '', '🌱');
    } finally {
      clock.mockRestore();
    }
  });

  it('★ 消した後に別の画面で新しい計画ができていたら、「元に戻す」で上書きせず、その計画を続ける', async () => {
    const { el, plan } = await withPlan();
    const other = { ...(plan as Record<string, unknown>), answers: { goal: '別の画面の目標' } };
    for (const [line, saved] of [['コーチを終了', '(消えた)'], ['やり直し', '"phase":"persona"']] as const) {
      await say(el, line);
      await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '(消えた)', saved);
      localStorage.setItem(COACH_STATE_KEY, JSON.stringify(other));
      await say(el, '元に戻す');
      await waitForText(() => ((el.textContent ?? '').split('別の画面で新しい計画が始まっているので、戻していません。その計画を続けます。').length > (line === 'やり直し' ? 2 : 1) ? '言った' : ''), '言った');
      expect(state(), line).toEqual(other);
      // 残ったボタンで、その計画を上書きしない
      expect(chipsOf(el), line).toEqual(['今日の予定', '全体を見せて']);
    }
  });

  const eraser = (el: HTMLElement): Promise<HTMLButtonElement> => waitForElement(() => el.querySelector<HTMLButtonElement>('button[aria-label="会話履歴を消去"]'), '「🗑 履歴」のボタン');

  it('★ 計画の無い画面の返事では、別の画面で作った計画を消さない (「え？」「元に戻す」に答えるだけで、保存に触らない)', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { el, plan } = await withPlan();
    const other = JSON.stringify({ ...(plan as Record<string, unknown>), answers: { goal: '別の画面の目標' } });
    await say(el, 'コーチを終了');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '(消えた)', '(消えた)');
    localStorage.setItem(COACH_STATE_KEY, other);
    await say(el, 'え？');
    await waitForText(() => el.textContent ?? '', 'まだ戻せます。「元に戻す」と話すと、消す前の続きに戻ります。');
    expect(localStorage.getItem(COACH_STATE_KEY)).toBe(other);
    // 控えも無い画面 (🗑 履歴の後) でも同じ
    await act(async () => { (await eraser(el)).click(); });
    localStorage.setItem(COACH_STATE_KEY, other);
    await say(el, '元に戻す');
    await waitForText(() => el.textContent ?? '', '消した目標と計画は、もう戻せません');
    expect(localStorage.getItem(COACH_STATE_KEY)).toBe(other);
    confirm.mockRestore();
  });

  it('★ 気持ちの話で終わらせない・確定しない。コーチの続け方を添え、その後の「はい」でも計画は確定しない', async () => {
    const { el, plan } = await withPlan('review');
    await say(el, '不安でつらいので、コーチをやめたい');
    await waitForText(() => el.textContent ?? '', '(コーチは続いています。終了するなら「コーチを終了」とだけ話してください)');
    await say(el, 'はい');
    await waitForText(() => el.textContent ?? '', '計画はまだ確認中です。この計画で進めてよければ「進めて」とだけ答えてください。');
    expect(state()).toEqual(plan);
    await say(el, '進めて');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"phase":"active"');
  });

  it('★ 「🗑 履歴」は会話と一緒に預かった目標も消す。答えや計画が在れば、消す前に聞く (直す前は、聞かずに計画ごと消した)', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { el, plan } = await withPlan();
    await act(async () => { (await eraser(el)).click(); });
    expect(confirm.mock.calls).toEqual([['会話の履歴と一緒に、ゴールコーチの目標と計画も消します。元に戻せません。消しますか？']]);
    expect(state()).toEqual(plan);
    expect(el.textContent ?? '').toContain('月の売上を 100 万円にする');
    confirm.mockReturnValue(true);
    await act(async () => { (await eraser(el)).click(); });
    expect(state()).toBeNull();
    // 消した計画は「元に戻す」でも戻らない (押せるボタンも出さない)
    expect(chipsOf(el)).not.toContain('元に戻す');
    await say(el, '元に戻す');
    await waitForText(() => el.textContent ?? '', '消した目標と計画は、もう戻せません');
    expect(state()).toBeNull();
    confirm.mockRestore();
  });

  it('★ 終了した後に「🗑 履歴」を押したら、画面が持っている控えも消える (「元に戻す」で戻らない)', async () => {
    const { el } = await withPlan();
    await say(el, 'コーチを終了');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '(消えた)', '(消えた)');
    expect(chipsOf(el)).toContain('元に戻す');
    await act(async () => { (await eraser(el)).click(); });
    expect(chipsOf(el)).not.toContain('元に戻す');
    await say(el, '元に戻す');
    await waitForText(() => el.textContent ?? '', '消した目標と計画は、もう戻せません');
    expect(state()).toBeNull();
  });

  it('★ 「🗑 履歴」は、別の画面で作った計画も、消す前に聞く (直す前は、この画面で始めていなければ聞かずに消した)', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { el, plan } = await withPlan();
    for (const [line, saved] of [['コーチを終了', '(消えた)'], ['目標を決めたい', '"phase":"persona"']] as const) {
      await say(el, line);
      await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '(消えた)', saved);
      localStorage.setItem(COACH_STATE_KEY, JSON.stringify(plan));
      confirm.mockClear();
      await act(async () => { (await eraser(el)).click(); });
      expect(confirm.mock.calls, line).toEqual([['会話の履歴と一緒に、ゴールコーチの目標と計画も消します。元に戻せません。消しますか？']]);
      expect(state(), line).toEqual(plan);
    }
    confirm.mockRestore();
  });

  it('「🗑 履歴」は、まだ何も答えていなければ聞かずに消し、聞き取りの途中なら、消える物を言って聞く', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const el = await open();
    await say(el, '目標を決めたい');
    await waitForText(() => el.textContent ?? '', '経営者・事業主');
    expect(state()).not.toBeNull();
    await act(async () => { (await eraser(el)).click(); });
    expect(state()).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
    for (const line of ['目標を決めたい', '1', '月の売上を 100 万円にする']) await say(el, line);
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '100 万円');
    await act(async () => { (await eraser(el)).click(); });
    expect(confirm.mock.calls).toEqual([['会話の履歴と一緒に、ゴールコーチのいままでの答えも消します。元に戻せません。消しますか？']]);
    expect(state()).toMatchObject({ phase: 'interview' });
    confirm.mockRestore();
  });

  it('★ つらい言葉はコーチに渡さない (目標の質問へ進まず、保存もしない)', async () => {
    const el = await open();
    // 入口の言葉 (目標を決め) と危機の言葉が同居する発話 —— 安全の門が無ければコーチが始まってしまう。
    await say(el, '目標を決めたいけど死にたい');
    await waitForText(() => el.textContent ?? '', '死にたい');
    // コーチは始まっていない
    expect(localStorage.getItem(COACH_STATE_KEY)).toBeNull();
    expect(el.textContent ?? '').not.toContain('経営者・事業主');
  });

  // --- 会話文法の拡張 (期限を変える / できなかった / 習慣 / 今週の振り返り) ---
  interface SavedNode { id: number; kind: string; title: string; due: string | null; done: boolean; repeat?: string; minutes: number }
  interface Saved { answers: { goal?: string; due?: string }; nodes: SavedNode[]; splitFor?: number; phase: string }
  const saved = (): Saved => JSON.parse(localStorage.getItem(COACH_STATE_KEY) ?? 'null') as Saved;
  async function reachActive(el: HTMLElement): Promise<void> {
    for (const line of INTERVIEW) await say(el, line);
    await waitForText(() => el.textContent ?? '', '月の売上を 100 万円にする');
    await say(el, 'これで進める');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"phase":"active"');
  }

  it('★ 「期限を変える」で木を作り直し、新しい期限が端末へ残る (完了した物は引き継ぐ)', async () => {
    const el = await open();
    await reachActive(el);
    const first = saved().nodes.find((n) => n.kind === 'task') as SavedNode;
    await say(el, `#${first.id} 完了`);
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"done":true');
    const before = saved().answers.due;
    // 日付で言う (「1年後」だと、今日が 12 月 31 日の年は、聞き取りの期限 2027-12-31 と同じ日になって変わらない)。
    await say(el, '期限を変える: 2029-06-30');
    await waitForText(() => el.textContent ?? '', '逆算し直しました');
    const after = saved();
    expect(after.answers.due).not.toBe(before);
    expect(after.nodes.find((n) => n.kind === 'goal')?.due).toBe(after.answers.due);
    expect(after.nodes.find((n) => n.title === first.title)?.done).toBe(true);
    expect(after.phase).toBe('active');
  });

  it('★ タスク 1 つの期日だけを動かして端末へ残す。「もう1週間延ばして」と、元の日へ戻すボタンも効く', async () => {
    const el = await open();
    await reachActive(el);
    const before = saved();
    const first = before.nodes.find((n) => n.kind === 'task') as SavedNode;
    const dueOf = (days: number): string => addIsoDays(String(first.due), days) as string;
    const moved = async (days: number): Promise<void> => {
      await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', `"due":"${dueOf(days)}"`);
      const after = saved();
      expect(after.nodes.map((n) => (n.id === first.id ? { ...n, due: first.due } : n)).map(({ id, due, done }) => [id, due, done])).toEqual(before.nodes.map(({ id, due, done }) => [id, due, done]));
      expect([after.nodes.find((n) => n.id === first.id)?.due, after.answers.due]).toEqual([dueOf(days), before.answers.due]);
    };
    await say(el, `#${first.id} を1週間延ばして`);
    await moved(7);
    await say(el, 'もう1週間延ばして');
    await moved(14);
    await press(el, `#${first.id} の期日を変える: ${dueOf(7)}`);
    await moved(7);
  });

  it('★ 期日を確かめる問いには、すぐの「はい」だけが効く。別の話をはさんだ後の「はい」では動かさない', async () => {
    const el = await open();
    await reachActive(el);
    const before = saved();
    const first = before.nodes.find((n) => n.kind === 'task') as SavedNode;
    const tomorrow = addIsoDays(localIsoDate(new Date()), 1) as string;
    const ask = async (): Promise<void> => {
      await say(el, `#${first.id} を明日にしてもいい？`);
      await waitForText(() => el.textContent ?? '', `${tomorrow} にするなら`);
    };
    // コーチの話でない言葉には、ふだんのチャットが応える
    for (const other of ['最近ずっと疲れたなと感じる', '電卓']) {
      await ask();
      await say(el, other);
      await say(el, 'はい');
      await say(el, '今日の予定');
      await waitForText(() => el.textContent ?? '', '📅');
      expect(saved().nodes, other).toEqual(before.nodes);
    }
    await ask();
    await say(el, 'はい');
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', `"due":"${tomorrow}"`);
    expect(saved().nodes.filter((n) => n.due === tomorrow).map((n) => n.id)).toEqual([first.id]);
  });

  it('★ 「できなかった」→ 原因を答えるとタスクが割れて保存され、保留は残らない', async () => {
    const el = await open();
    await reachActive(el);
    const target = saved().nodes.find((n) => n.kind === 'task' && n.minutes >= 20) as SavedNode;
    const count = saved().nodes.length;
    await say(el, `#${target.id} できなかった`);
    await waitForText(() => el.textContent ?? '', '1. 大きすぎた');
    expect(saved().splitFor).toBe(target.id);
    await say(el, '1');
    await waitForText(() => el.textContent ?? '', 'に割りました');
    expect(saved().splitFor).toBeUndefined();
    expect(saved().nodes.length).toBeGreaterThan(count);
    expect(saved().nodes.find((n) => n.id === target.id)?.done).toBe(false);
  });

  it('★ 「習慣にする」と「今週の振り返り」が会話で通り、振り返りは数字と問いを 1 つ返す', async () => {
    const el = await open();
    await reachActive(el);
    const first = saved().nodes.find((n) => n.kind === 'task') as SavedNode;
    await say(el, `#${first.id} 習慣にする`);
    await waitForText(() => localStorage.getItem(COACH_STATE_KEY) ?? '', '"repeat":"daily"');
    await say(el, '今週の振り返り');
    await waitForText(() => el.textContent ?? '', '今週の振り返り (');
    const text = el.textContent ?? '';
    expect(text).toContain('作業量 (分) では');
    expect(text).toContain('習慣: 1 件');
    expect(text.split('❓')).toHaveLength(2);
  });

  it('★ 新しいコマンドも安全の門の後ろ: つらい言葉が同居する「目標を変える」は計画を書き換えず、寄り添いへ回る', async () => {
    const el = await open();
    await reachActive(el);
    const before = localStorage.getItem(COACH_STATE_KEY);
    await say(el, '目標を変える: もう死にたいほどつらい毎日を変えたい');
    await waitForText(() => el.textContent ?? '', '死にたい');
    expect(localStorage.getItem(COACH_STATE_KEY)).toBe(before);
    expect(el.textContent ?? '').not.toContain('逆算し直しました');
    await say(el, '#5 できなかった つらい');
    expect(localStorage.getItem(COACH_STATE_KEY)).toBe(before);
  });

  it('★ 読めない保存値は捨てて始めから (投げない)', async () => {
    localStorage.setItem(COACH_STATE_KEY, JSON.stringify({ v: 1, phase: 'active', nodes: 'x' }));
    const el = await open();
    await say(el, '今日の予定');
    // 状態が無いので、コーチは「今日の予定」を自分の言葉とは受けない
    expect(el.textContent ?? '').not.toContain('ゴールコーチ ·');
  });
});
