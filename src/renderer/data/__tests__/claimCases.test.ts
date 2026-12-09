import { describe, expect, it } from 'vitest';
import {
  CLAIM_RETENTION_DAYS,
  CLAIM_STATUSES,
  CLAIM_STATUS_LABEL,
  claimCaseCounts,
  claimCaseFromTriage,
  claimStatusPatch,
  effectiveClaimLevel,
  harassmentOn,
  isClaimStatus,
  priorClaimCases,
  staleClosedClaimCaseIds,
  viewClaimCase,
} from '../claimCases';
import { MASK_MARK, triageClaim } from '../../../shared/claimShield';

const triage = (body: string) => triageClaim({ channel: 'mail', body });

describe('記録にする (claimCaseFromTriage)', () => {
  it('★ 原文は持たず、伏せた文面と整理した事実と伏せた数だけを持つ', () => {
    const row = claimCaseFromTriage(triage('注文番号 A-1 が届かない。返金して。バカ。死ね'), '2026-12-08');
    expect(row).toEqual({
      receivedAt: '2026-12-08',
      channel: 'mail',
      level: 'harassment',
      problems: ['delivery'],
      demands: ['refund'],
      escalate: true,
      summary: `注文番号 A-1 が届かない。返金して。${MASK_MARK}。${MASK_MARK}`,
      harshWords: 2,
      status: 'escalated',
      refs: ['A-1'],
    });
    expect(JSON.stringify(row)).not.toContain('バカ');
    expect(JSON.stringify(row)).not.toContain('死ね');
  });

  it('引き継がない件は「対応中」で始まる', () => {
    expect(claimCaseFromTriage(triage('配送が遅れた。説明して'), '2026-12-01').status).toBe('open');
  });

  it('受け付けた日が暦に無ければ断る', () => {
    expect(() => claimCaseFromTriage(triage('a'), '2026-02-31')).toThrow(new Error('受け付けた日は YYYY-MM-DD 形式で入力してください'));
    expect(() => claimCaseFromTriage(triage('a'), undefined)).toThrow(new Error('受け付けた日は YYYY-MM-DD 形式で入力してください'));
  });
});

describe('画面に出す形で読む (viewClaimCase)', () => {
  it('読める記録はラベルで出す', () => {
    const v = viewClaimCase(claimCaseFromTriage(triage('商品が壊れた。交換と説明を求めます'), '2026-12-08'));
    expect(v).toEqual({
      receivedAt: '2026-12-08',
      channel: 'メール',
      level: '通常',
      reviewed: false,
      machineLevel: '通常',
      harassment: false,
      problems: '商品の状態',
      demands: '交換・説明',
      summary: '商品が壊れた。交換と説明を求めます',
      status: 'escalated',
    });
  });

  it('★ 読めない欄は落とさず「読めません」と述べる (一覧から消えると × で消せない)', () => {
    expect(viewClaimCase({})).toEqual({
      receivedAt: '(読めません)',
      channel: '(読めません)',
      level: '(読めません)',
      reviewed: false,
      machineLevel: '(読めません)',
      harassment: false,
      problems: '(読めません)',
      demands: '(読めません)',
      summary: '(読めません)',
      status: null,
    });
    const odd = viewClaimCase({ receivedAt: '2026-12-08', channel: 'fax', level: 'harassment', problems: ['x'], demands: [], summary: '\u202Eabc', status: 'done' });
    expect(odd.harassment).toBe(true);
    expect(odd.level).toBe('カスハラの疑い');
    expect(odd.channel).toBe('(読めません)');
    expect(odd.problems).toBe('—');
    expect(odd.demands).toBe('—');
    expect(odd.summary).toBe('\\u202eabc');
    expect(odd.status).toBeNull();
  });
});

describe('状態と数', () => {
  it('状態の表と述語', () => {
    expect(CLAIM_STATUSES.map((s) => CLAIM_STATUS_LABEL[s])).toEqual(['対応中', '責任者へ引き継ぎ済み', '終了']);
    for (const s of CLAIM_STATUSES) expect(isClaimStatus(s)).toBe(true);
    expect(isClaimStatus('done')).toBe(false);
  });

  it('カスハラの疑いと未終了の件数を数える (読めない状態は未終了に数える)', () => {
    expect(claimCaseCounts([
      { level: 'harassment', status: 'closed' },
      { level: 'harassment', status: 'escalated' },
      { level: 'normal', status: 'open' },
      { level: 'caution' },
      // 疑いでない行を疑いの行より多くする (数え方を逆にしても同じ数になる標本にしない)。
      { level: 'normal', status: 'closed' },
    ])).toEqual({ harassment: 2, open: 3 });
    expect(claimCaseCounts([])).toEqual({ harassment: 0, open: 0 });
  });
});

/**
 * ★ 討論会 (お客さま側と運営側) の合意を記録に載せる (2026-12-09)。
 */
describe('討論会の合意', () => {
  const rows = (...data: Record<string, unknown>[]) => data.map((d, i) => ({ id: `r${i}`, data: d }));

  it('判定は人が直せる —— 直した判定を使い、機械の判定は残す', () => {
    const row = { ...claimCaseFromTriage(triage('死ね'), '2026-12-08'), reviewedLevel: 'normal' };
    expect(row.level).toBe('harassment');
    expect(effectiveClaimLevel(row)).toBe('normal');
    const v = viewClaimCase(row);
    expect(v.level).toBe('通常');
    expect(v.reviewed).toBe(true);
    expect(v.machineLevel).toBe('カスハラの疑い');
    expect(v.harassment).toBe(false);
    expect(claimCaseCounts([row]).harassment).toBe(0);
    // 読めない直しは無視して機械の判定を使う。
    expect(effectiveClaimLevel({ level: 'caution', reviewedLevel: 'x' })).toBe('caution');
    expect(effectiveClaimLevel({ level: 'x' })).toBeNull();
  });

  it('状態の差分 —— 終了にした日を残し、終了から戻したら消す', () => {
    expect(claimStatusPatch('closed', '2026-12-09')).toEqual({ status: 'closed', closedAt: '2026-12-09' });
    expect(claimStatusPatch('open', '2026-12-09')).toEqual({ status: 'open', closedAt: undefined });
    expect(claimStatusPatch('escalated', '2026-12-09')).toEqual({ status: 'escalated', closedAt: undefined });
  });

  it('同じ番号の前の記録を、受け付けた日の古い順に見つける (番号の無い記録どうしはつながない)', () => {
    const found = priorClaimCases(['A-1', 'B-2'], rows(
      { receivedAt: '2026-12-05', refs: ['B-2', 'Z-9'] },
      { receivedAt: '2026-12-01', refs: ['A-1'] },
      { receivedAt: '2026-12-03', refs: ['C-3'] },
      { receivedAt: '2026-12-04' },
      { receivedAt: 'bad', refs: ['A-1', 7] },
    ));
    expect(found).toEqual([
      { id: 'r4', receivedAt: '(読めません)', refs: ['A-1'] },
      { id: 'r1', receivedAt: '2026-12-01', refs: ['A-1'] },
      { id: 'r0', receivedAt: '2026-12-05', refs: ['B-2'] },
    ]);
    expect(priorClaimCases([], rows({ receivedAt: '2026-12-01', refs: [] }, { receivedAt: '2026-12-02', refs: ['A-1'] }))).toEqual([]);
    expect(priorClaimCases(['A-1'], rows({ receivedAt: '2026-12-01', refs: [''] }))).toEqual([]);
  });

  it('その日のカスハラの疑いを、人が直した判定で数える', () => {
    const data = [
      { receivedAt: '2026-12-09', level: 'harassment' },
      { receivedAt: '2026-12-09', level: 'harassment', reviewedLevel: 'caution' },
      { receivedAt: '2026-12-09', level: 'normal', reviewedLevel: 'harassment' },
      { receivedAt: '2026-12-08', level: 'harassment' },
    ];
    expect(harassmentOn('2026-12-09', data)).toBe(2);
    expect(harassmentOn('2026-12-08', data)).toBe(1);
  });

  it('終了から決めた日数たった記録だけを選ぶ (終了でない・終了日の無い物は選ばない)', () => {
    const data = rows(
      { status: 'closed', closedAt: '2026-06-01' },
      { status: 'closed', closedAt: '2026-06-12' },
      { status: 'closed', closedAt: '2026-06-13' },
      { status: 'closed' },
      { status: 'open', closedAt: '2026-01-01' },
      { status: 'closed', closedAt: 'bad' },
    );
    // 2026-06-12 → 2026-12-09 はちょうど 180 日。
    expect(staleClosedClaimCaseIds(data, '2026-12-09', 180)).toEqual(['r0', 'r1']);
    expect(staleClosedClaimCaseIds(data, '2026-12-09', 365)).toEqual([]);
    expect(CLAIM_RETENTION_DAYS).toEqual([90, 180, 365]);
  });
});
