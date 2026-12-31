/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_ANALYSES, MAX_EMOTIONS_STORE_UNITS, MAX_MOODS } from '../../../shared/emotionsLimits';
import {
  EMOTIONS_STORE_KEY,
  EMOTION_KEYS,
  ANALYZE_SYSTEM,
  loadStore,
  assertStoreWritable,
  logMood,
  clearHistory,
  extractJson,
  normalizeAnalysis,
  recordAnalysis,
  buildEmotionsSnapshot,
} from '../emotionsWeb';
import { calendarDateMessage } from '../../../shared/isoDate';
import { rereadModule } from '../../../shared/__tests__/rereadModule';

beforeEach(() => localStorage.clear());

const NOW = Date.UTC(2026, 0, 31, 9, 0, 0);

describe('constants', () => {
  it('uses the stable localStorage key', () => {
    expect(EMOTIONS_STORE_KEY).toBe('emotions.store');
  });
  it('the analyze system prompt asks for valid JSON', () => {
    // プロンプト全体を空文字にする StringLiteral mutant を、契約上の語で kill。
    expect(ANALYZE_SYSTEM).toContain('valid JSON');
  });
});

describe('loadStore', () => {
  it('falls back to empty arrays when stored fields are not arrays', () => {
    // moods/analyses が配列でないとき `[]` フォールバックを使う。`[]` を
    // ["Stryker was here"] にする ArrayDeclaration mutant を kill。
    localStorage.setItem(EMOTIONS_STORE_KEY, JSON.stringify({ moods: 'nope', analyses: 42 }));
    expect(loadStore()).toEqual({ moods: [], analyses: [] });
  });
});

describe('logMood', () => {
  it('records a mood and persists it', () => {
    const r = logMood({ score: 4, note: 'good', date: '2026-01-31' });
    expect(r).toEqual({ date: '2026-01-31', score: 4 });
    expect(loadStore().moods).toEqual([{ date: '2026-01-31', score: 4, note: 'good' }]);
  });
  it('replaces the same-day entry', () => {
    logMood({ score: 2, date: '2026-01-31' });
    logMood({ score: 5, date: '2026-01-31' });
    const moods = loadStore().moods;
    expect(moods).toHaveLength(1);
    expect(moods[0]!.score).toBe(5);
  });
  it('rounds and validates the score range', () => {
    expect(logMood({ score: 3.4, date: '2026-01-31' }).score).toBe(3);
    expect(() => logMood({ score: 0 })).toThrow(/between 1 and 5/);
    expect(() => logMood({ score: 6 })).toThrow(/between 1 and 5/);
    expect(() => logMood({ score: 'x' })).toThrow(/between 1 and 5/);
  });
  it('accepts the lower boundary score 1 (< strict, not <=)', () => {
    // finalScore<1 を <=1 にする mutant は score===1 を弾くため、許容で kill。
    expect(logMood({ score: 1, date: '2026-01-31' }).score).toBe(1);
  });
  it('defaults an omitted note to an empty string', () => {
    // String(note ?? '') の '' を別文字列にする mutant を、note 既定 '' の確認で kill。
    logMood({ score: 3, date: '2026-01-31' });
    expect(loadStore().moods[0]!.note).toBe('');
  });
  it('defaults the date to today when omitted (null も同じ)', () => {
    expect(logMood({ score: 3 }, NOW).date).toBe('2026-01-31');
    expect(logMood({ score: 3, date: null }, NOW).date).toBe('2026-01-31');
  });
  it('zero-pads a single-digit month/day in today\'s date', () => {
    // padStart(2,'0') の '0' を '' にする mutant は 1 桁日を詰めず '2026-01-5' になるため、
    // 1 桁の日を持つ now で kill。
    expect(logMood({ score: 3 }, Date.UTC(2026, 0, 5, 9, 0, 0)).date).toBe('2026-01-05');
  });
  it('★ 暦に無い・形の違う日付は断る —— 今日に倒さない (パス 115。それまでは黙って今日の記録に化けていた)', () => {
    // 配列 ['2026-01-31'] は String() で日付の綴りになる —— 型を見る行が効いていること。
    for (const bad of [
      'zzzz-zz-zz', '2026-1-1', 'not-a-date', 12345, ['2026-01-31'], 'x2026-01-31', '2026-01-31x',
      '2026-02-30', '2026-13-01',
    ]) {
      expect(() => logMood({ score: 3, date: bad }, NOW), JSON.stringify(bad)).toThrow(calendarDateMessage('date'));
    }
    expect(loadStore().moods).toEqual([]);
  });
  it('keeps a well-formed explicit date verbatim', () => {
    expect(logMood({ score: 3, date: '2025-12-25' }, NOW).date).toBe('2025-12-25');
  });
  it('keeps moods sorted by date', () => {
    logMood({ score: 3, date: '2026-02-02' });
    logMood({ score: 3, date: '2026-01-01' });
    expect(loadStore().moods.map((m) => m.date)).toEqual(['2026-01-01', '2026-02-02']);
  });
  it('caps stored moods at the maximum, dropping the oldest', () => {
    // 10 年分 (上限ちょうど) を置いてから 1 件足す → いちばん古い 1 件だけが落ちる。
    const day = (i: number) => new Date(Date.UTC(2016, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
    const old = Array.from({ length: MAX_MOODS }, (_, i) => ({ date: day(i), score: 3, note: '' }));
    localStorage.setItem(EMOTIONS_STORE_KEY, JSON.stringify({ moods: old, analyses: [] }));
    logMood({ score: 3, date: day(MAX_MOODS) });
    const moods = loadStore().moods;
    expect(moods).toHaveLength(MAX_MOODS);
    expect(moods[0]!.date).toBe('2016-01-02');
    expect(moods[moods.length - 1]!.date).toBe(day(MAX_MOODS));
  });
  it('★ 1 年を超えても、古い気分ログは消えない', () => {
    const day = (i: number) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
    const old = Array.from({ length: 400 }, (_, i) => ({ date: day(i), score: 3, note: '' }));
    localStorage.setItem(EMOTIONS_STORE_KEY, JSON.stringify({ moods: old, analyses: [] }));
    logMood({ score: 4, date: day(400) });
    expect(loadStore().moods).toHaveLength(401);
    expect(loadStore().moods[0]!.date).toBe('2024-01-01');
  });
  it('★ 端末に残せる大きさに達していたら、記録を断り、古い記録を消さない', () => {
    const day = (i: number) => new Date(Date.UTC(2016, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
    const old = Array.from({ length: 1300 }, (_, i) => ({ date: day(i), score: 3, note: 'あ'.repeat(2000) }));
    const raw = JSON.stringify({ moods: old, analyses: [] });
    expect(raw.length).toBeGreaterThan(MAX_EMOTIONS_STORE_UNITS);
    localStorage.setItem(EMOTIONS_STORE_KEY, raw);
    expect(() => logMood({ score: 3, date: '2026-01-01' })).toThrow('これまでの記録は消していません');
    expect(() => assertStoreWritable()).toThrow('残せる大きさに達している');
    expect(localStorage.getItem(EMOTIONS_STORE_KEY)).toBe(raw);
    // 読み出しは今までどおり。
    expect(buildEmotionsSnapshot(false).past.moods).toHaveLength(1300);
  });
});

describe('clearHistory', () => {
  it('clears moods by default and reports prior counts', () => {
    logMood({ score: 3, date: '2026-01-31' });
    recordAnalysis('hi', undefined, normalizeAnalysis({}), NOW);
    const before = clearHistory(undefined);
    expect(before.moods).toBe(1);
    expect(loadStore().moods).toEqual([]);
    // default kind clears moods only, analyses remain
    expect(loadStore().analyses).toHaveLength(1);
  });
  it('clears all when kind=all', () => {
    logMood({ score: 3, date: '2026-01-31' });
    recordAnalysis('hi', undefined, normalizeAnalysis({}), NOW);
    clearHistory('all');
    const s = loadStore();
    expect(s.moods).toEqual([]);
    expect(s.analyses).toEqual([]);
  });
  it('clears only moods when kind=moods (analyses kept)', () => {
    logMood({ score: 3, date: '2026-01-31' });
    recordAnalysis('hi', undefined, normalizeAnalysis({}), NOW);
    clearHistory('moods');
    const s = loadStore();
    expect(s.moods).toEqual([]);
    expect(s.analyses).toHaveLength(1);
  });
  it('clears only analyses when kind=analyses (moods kept)', () => {
    logMood({ score: 3, date: '2026-01-31' });
    recordAnalysis('hi', undefined, normalizeAnalysis({}), NOW);
    clearHistory('analyses');
    const s = loadStore();
    expect(s.moods).toHaveLength(1);
    expect(s.analyses).toEqual([]);
  });
});

describe('extractJson', () => {
  it('strips json code fences', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(extractJson('{"a":1}')).toBe('{"a":1}');
  });
  it('strips a fence with no language tag (json is optional)', () => {
    // `(?:json)?` の `?` を外す mutant は json 無しフェンスを認識できず未加工で返すため kill。
    expect(extractJson('```\n{"a":1}\n```')).toBe('{"a":1}');
  });
  it('tolerates whitespace between the fence tag and the newline', () => {
    // `\s*` を `\S*` にする mutant は tag 後の空白に一致できず未加工で返すため kill。
    expect(extractJson('```json   \n{"a":1}\n```')).toBe('{"a":1}');
  });
  it('captures multi-line content inside the fence', () => {
    // `[\s\S]` を `[\S\S]` にする mutant は内部の改行を跨げず未加工で返すため kill。
    expect(extractJson('```json\n{\n"a":1\n}\n```')).toBe('{\n"a":1\n}');
  });
  it('trims whitespace around the captured fence body', () => {
    // 取り出した本文の .trim() を外す mutant を、前後空白付き本文で kill。
    expect(extractJson('```json\n   {"a":1}   \n```')).toBe('{"a":1}');
  });
  it('trims a non-fenced string too', () => {
    // フェンス無し経路の text.trim() を外す mutant を、前後空白付き入力で kill。
    expect(extractJson('   {"a":1}   ')).toBe('{"a":1}');
  });
  it('returns plain text unchanged when there is no fence (guard load-bearing)', () => {
    // `if (fence && fence[1] != null)` を true 固定する mutant は fence=null で
    // null[1] を参照して例外になるため、非フェンス入力で kill。
    expect(extractJson('hello world')).toBe('hello world');
  });
});

describe('normalizeAnalysis', () => {
  it('clamps scores to [0,1] and fills missing keys with 0', () => {
    const n = normalizeAnalysis({ scores: { joy: 2, sadness: -1 }, sentiment: 'positive', dominant: 'joy' });
    expect(n.scores.joy).toBe(1);
    expect(n.scores.sadness).toBe(0);
    for (const k of EMOTION_KEYS) expect(typeof n.scores[k]).toBe('number');
    expect(n.sentiment).toBe('positive');
    expect(n.dominant).toBe('joy');
  });
  it('defaults sentiment to neutral and derives dominant when absent', () => {
    const n = normalizeAnalysis({ scores: { anger: 0.9 } });
    expect(n.sentiment).toBe('neutral');
    expect(n.dominant).toBe('anger');
  });
  it('returns dominant=mixed when all scores are zero', () => {
    expect(normalizeAnalysis({}).dominant).toBe('mixed');
  });
  it('keeps an explicit negative sentiment', () => {
    expect(normalizeAnalysis({ sentiment: 'negative' }).sentiment).toBe('negative');
  });
  it('coerces an unknown sentiment to neutral', () => {
    expect(normalizeAnalysis({ sentiment: 'angry' }).sentiment).toBe('neutral');
  });
  it('honors an explicit valid dominant (incl. mixed) over derivation', () => {
    // scores だけなら joy が選ばれるが、明示の有効値が優先される。
    expect(normalizeAnalysis({ scores: { joy: 0.9 }, dominant: 'sadness' }).dominant).toBe('sadness');
    expect(normalizeAnalysis({ scores: { joy: 0.9 }, dominant: 'mixed' }).dominant).toBe('mixed');
  });
  it('ignores an invalid dominant and derives from scores', () => {
    expect(normalizeAnalysis({ scores: { fear: 0.7 }, dominant: 'love' }).dominant).toBe('fear');
  });
  it('derives dominant from scores when dominant is absent (condition load-bearing)', () => {
    // dominant 三項の条件を true 固定する mutant は欠落時に undefined を採用するため、
    // scores 由来の導出を確認して kill。
    expect(normalizeAnalysis({ scores: { fear: 0.7 } }).dominant).toBe('fear');
  });
  it('breaks dominant ties by emotion order (strict >)', () => {
    expect(normalizeAnalysis({ scores: { joy: 0.5, sadness: 0.5 } }).dominant).toBe('joy');
  });
});

describe('recordAnalysis + buildEmotionsSnapshot', () => {
  it('prepends the newest analysis and reflects in the snapshot', () => {
    recordAnalysis('first text', 'Slack', normalizeAnalysis({ scores: { joy: 0.8 }, sentiment: 'positive' }), NOW);
    const snap = buildEmotionsSnapshot(true);
    expect(snap.keyConfigured).toBe(true);
    expect(snap.analyses).toHaveLength(1);
    expect(snap.analyses[0]!.excerpt).toContain('[Slack]');
    expect(snap.analyses[0]!.sentiment).toBe('positive');
  });
  it('empty snapshot when nothing stored', () => {
    const snap = buildEmotionsSnapshot(false);
    expect(snap.moods).toEqual([]);
    expect(snap.analyses).toEqual([]);
    expect(snap.keyConfigured).toBe(false);
  });
  it('ignores corrupt storage', () => {
    localStorage.setItem(EMOTIONS_STORE_KEY, '{bad');
    expect(loadStore()).toEqual({ moods: [], analyses: [] });
  });
  it('caps stored analyses at the maximum, keeping the newest', () => {
    const first = recordAnalysis('t', undefined, normalizeAnalysis({}), NOW);
    const old = Array.from({ length: MAX_ANALYSES }, (_, i) => ({ ...first, id: `old${i}` }));
    localStorage.setItem(EMOTIONS_STORE_KEY, JSON.stringify({ moods: [], analyses: old }));
    recordAnalysis('newest', undefined, normalizeAnalysis({}), NOW + 1);
    const analyses = loadStore().analyses;
    expect(analyses).toHaveLength(MAX_ANALYSES);
    expect(analyses[0]!.excerpt).toBe('newest'); // 最新が先頭
    expect(analyses[analyses.length - 1]!.id).toBe(`old${MAX_ANALYSES - 2}`);
  });
  it('truncates a long excerpt to 80 characters (+ optional source prefix)', () => {
    // text.slice(0,80) を外す mutant は全文を保持するため、長文で切り詰めを kill。
    const entry = recordAnalysis('x'.repeat(100), undefined, normalizeAnalysis({}), NOW);
    expect(entry.excerpt).toBe('x'.repeat(80));
  });
  it('snapshot keeps only the last 30 moods and first 10 analyses', () => {
    // buildEmotionsSnapshot の slice(-30) / slice(0,10) を外す・符号反転する mutant を、
    // 上限超えの件数で kill。
    for (let i = 0; i < 35; i++) {
      const d = new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
      logMood({ score: 3, date: d });
    }
    for (let i = 0; i < 12; i++) recordAnalysis(`a${i}`, undefined, normalizeAnalysis({}), NOW + i);
    const snap = buildEmotionsSnapshot(true);
    expect(snap.moods).toHaveLength(30);
    expect(snap.analyses).toHaveLength(10);
    expect([snap.past.moods.length, snap.past.analyses.length]).toEqual([35, 12]);
    // last-30: 最古5日 (01-01..01-05) が落ち 01-06 始まり。
    expect(snap.moods[0]!.date).toBe('2025-01-06');
  });
});

/**
 * **静的な定数は、読み直さないと測れない。**
 *
 * `EMOTIONS_STORE_KEY` / `ANALYZE_SYSTEM` / 上書き警告の文言はどれも
 * モジュール本体で一度だけ評価される。ファイル先頭の静的 import では、
 * 変異が有効になる前に評価が済んでしまうので、上の検査群が正しい主張を
 * していても変異を観測できない (実測 2026-08-31: 3 件が生存)。
 *
 * 保管の鍵が空文字になれば**保存先が変わる** (別の鍵の下に書き、既存の記録は
 * 読めなくなる)。警告文は「上書きすると失われる」を伝える唯一の口である。
 * どちらも黙って消えてよいものではない。
 */
describe('静的な定数 —— 読み直して問う', () => {
  const fresh = async (): Promise<typeof import('../emotionsWeb')> => {
    return rereadModule<typeof import('../emotionsWeb')>(import.meta.url, '../emotionsWeb');
  };

  it('★ 保管の鍵は "emotions.store"', async () => {
    const m = await fresh();
    expect(m.EMOTIONS_STORE_KEY).toBe('emotions.store');
    // 実際にその鍵の下へ書いていること (定数だけ合っていても意味が無い)。
    localStorage.clear();
    m.logMood({ score: 3 });
    expect(localStorage.getItem('emotions.store')).not.toBeNull();
  });

  it('★ 解析の指示文は空でない', async () => {
    const m = await fresh();
    expect(m.ANALYZE_SYSTEM.length).toBeGreaterThan(50);
    expect(m.ANALYZE_SYSTEM).toContain('valid JSON');
  });

  /*
   * 警告文は 2 片の連結。**片ごとに固有の言い回しを取る** —— 片方だけを
   * 空にする変異は、もう片方に当たる検査では捕まらない。
   */
  it('★ 壊れた記録の上書きを断るとき、何が起きるかと、どうすればよいかを言う', async () => {
    const m = await fresh();
    localStorage.setItem(m.EMOTIONS_STORE_KEY, '{壊れた');
    expect(() => m.logMood({ score: 3 })).toThrow(/上書きすると失われる/);
    expect(() => m.logMood({ score: 3 })).toThrow(/記録を中止しました/);
    expect(() => m.logMood({ score: 3 })).toThrow(/「履歴を消去」で作り直せます/);
  });
});

describe('recordAnalysis の出所 (source) は長さを見る —— main と同じ 1 つの口 (threat: T-037)', () => {
  it('★ 10 MB の出所は 80 字で切られ、localStorage の履歴を膨らませない (threat: T-037)', () => {
    const entry = recordAnalysis('hi', 'x'.repeat(10 * 1024 * 1024), normalizeAnalysis({}), NOW);
    expect(entry.excerpt).toBe('[' + 'x'.repeat(80) + '] hi');
  });

  it('対照: 正当な札はそのまま', () => {
    expect(recordAnalysis('hi', 'Slack #general', normalizeAnalysis({}), NOW).excerpt).toBe('[Slack #general] hi');
  });
});
