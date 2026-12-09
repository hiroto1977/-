import { describe, expect, it } from 'vitest';
import {
  CLAIM_STATUSES,
  CLAIM_STATUS_LABEL,
  claimCaseCounts,
  claimCaseFromTriage,
  isClaimStatus,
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
