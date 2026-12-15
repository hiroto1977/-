/**
 * 経理の帳簿 7 つ (2026-12-15 · 利用者の依頼「推奨案で進めて」「終わったらマージして進めて」)。
 *
 * 現金出納帳・預金出納帳・売上帳・売掛金元帳・固定資産台帳を書類スタジオに足し、続けて買掛帳・経費帳を足して
 * 国税庁が示す青色申告の簡易帳簿の標準 (現金出納帳・売掛帳・買掛帳・経費帳・固定資産台帳) をそろえた。
 * 個人で事業等を行う人 (白色申告を含む) と法人には記帳と帳簿の保存の義務がある
 * (所得税法148条・232条、法人税法126条・150条の2) が、**どの名前の帳簿を作るかは決まっていない**。
 * 国税庁が青色申告の簡易帳簿の標準として示す物は「条件付き」、
 * それ以外は「任意」と仕分ける。保存期間は国税庁 No.2080 (個人) と No.5930 (法人) の値。
 * 勘定科目・償却方法の判断はアプリでは行わない。
 */
import { describe, expect, it } from 'vitest';
import { GENERAL_LEDGER_SIDES, STUDIO_TEMPLATES } from '../docStudioData';
import { legalStatusOf } from '../docLegalStatus';
import { checkDoc } from '../docStudioChecks';

const LEDGERS = ['genkin-suitou', 'yokin-suitou', 'uriage-chou', 'urikake-motochou', 'kaikake-motochou', 'keihi-chou', 'kotei-shisan-daichou'] as const;
const doc = (id: string) => STUDIO_TEMPLATES.find((d) => d.id === id)!;

describe('経理の帳簿 —— 7 つの書式', () => {
  it('7 つとも経理に在り、事業者名と対象の期間を必須で持つ', () => {
    for (const id of LEDGERS) {
      const d = doc(id);
      expect(d, id).toBeDefined();
      expect(d.cat, id).toBe('経理');
      expect(d.fields.find((f) => f.k === 'company')?.req, id).toBe(true);
      expect(d.fields.find((f) => f.k === 'periodLine')?.req, id).toBe(true);
    }
  });

  it('★ 法的な位置づけ —— 国税庁の簡易帳簿の標準は「条件付き」、それ以外は「任意」。どれも保存期間を名乗る', () => {
    expect(LEDGERS.map((id) => [id, legalStatusOf(id).status])).toEqual([
      ['genkin-suitou', 'conditional'],
      ['yokin-suitou', 'optional'],
      ['uriage-chou', 'optional'],
      ['urikake-motochou', 'conditional'],
      ['kaikake-motochou', 'conditional'],
      ['keihi-chou', 'conditional'],
      ['kotei-shisan-daichou', 'conditional'],
    ]);
    for (const id of LEDGERS) {
      const r = legalStatusOf(id).retention ?? '';
      expect(r, id).toContain('7年');
      expect(r, id).toContain('10年');
    }
  });

  it('★ 書面の注記は、記帳の義務・保存期間・判断をアプリがしないことを述べる', () => {
    for (const id of LEDGERS) {
      const note = doc(id).note.join('\n');
      expect(note, id).toContain('所得税法232条');
      expect(note, id).toContain('法人税法126条');
      expect(note, id).toContain('欠損金が生じた事業年度は10年');
      expect(note, id).toContain('アプリでは行いません');
    }
  });
});

describe('経理の帳簿 —— 次月繰越がマイナスなら知らせる', () => {
  it('★ 現金出納帳: 出金が前月繰越と入金を超えると警告し、超えなければ黙る', () => {
    const d = doc('genkin-suitou');
    const base = { company: '山田商店', periodLine: '2026年4月分' };
    const neg = checkDoc(d, { ...base, carry: '1000', in1: '500', out1: '2000' }).filter((i) => i.message.includes('次月繰越が'));
    expect(neg).toHaveLength(1);
    expect(neg[0]!.message).toContain('-500 円');
    const ok = checkDoc(d, { ...base, carry: '1000', in1: '500', out1: '1500' }).filter((i) => i.message.includes('次月繰越が'));
    expect(ok).toEqual([]);
  });

  it('売上帳・経費帳・固定資産台帳は差引の行を持たないので、この検算は出ない', () => {
    for (const id of ['uriage-chou', 'keihi-chou', 'kotei-shisan-daichou']) {
      const out = checkDoc(doc(id), { company: 'x', periodLine: 'y', a1: '-5' }).filter((i) => i.message.includes('次月繰越が'));
      expect(out, id).toEqual([]);
      expect(doc(id).body.some((b) => b.table?.sum?.minus !== undefined), id).toBe(false);
    }
  });
});

describe('経理の帳簿 —— 国税庁が示す簡易帳簿の標準 5 つがそろう', () => {
  it('★ 現金出納帳・売掛帳・買掛帳・経費帳・固定資産台帳の 5 つが在り、どれも「条件付き」', () => {
    const standard = ['genkin-suitou', 'urikake-motochou', 'kaikake-motochou', 'keihi-chou', 'kotei-shisan-daichou'];
    for (const id of standard) {
      expect(doc(id), id).toBeDefined();
      expect(legalStatusOf(id).status, id).toBe('conditional');
    }
  });

  it('買掛金元帳: 支払が前月繰越と仕入を超えると警告する', () => {
    const out = checkDoc(doc('kaikake-motochou'), { company: 'x', periodLine: 'y', supplier: 'z', carry: '0', in1: '1000', out1: '3000' })
      .filter((i) => i.message.includes('次月繰越が'));
    expect(out).toHaveLength(1);
    expect(out[0]!.message).toContain('-2,000 円');
  });
});

describe('仕訳帳 —— 借方と貸方の合計が合わなければ知らせる (2026-12-15)', () => {
  const base = { company: '山田商店', periodLine: '2026年4月分' };
  it('★ 合わなければ差の額を添えて警告し、合えば黙る', () => {
    const d = doc('shiwake-chou');
    const off = checkDoc(d, { ...base, dra1: '330000', cra1: '300000' }).filter((i) => i.message.includes('借方の合計'));
    expect(off).toHaveLength(1);
    expect(off[0]!.message).toContain('30,000 円');
    // 複合仕訳 (1 行の借方を 2 行の貸方で受ける) も、合計が合えば黙る。
    const ok = checkDoc(d, { ...base, dra1: '330000', cra1: '300000', cra2: '30000' }).filter((i) => i.message.includes('借方の合計'));
    expect(ok).toEqual([]);
    // 何も書いていなければ黙る (0 円と 0 円)。
    expect(checkDoc(d, base).filter((i) => i.message.includes('借方の合計'))).toEqual([]);
  });

  it('法的な位置づけは「条件付き」(正規の簿記の主要簿)、保存期間を名乗る', () => {
    const info = legalStatusOf('shiwake-chou');
    expect(info.status).toBe('conditional');
    expect(info.when ?? '').toContain('正規の簿記');
    expect(info.retention ?? '').toContain('7年');
  });
});

/**
 * 変異検査が教えた標本 (2026-12-15)。文面と段階は値ごと留める (部分一致だと「差 630,000 円」の中の
 * 「30,000 円」で通ってしまう)。読めない金額は黙る (NaN の差を刷らない)。書面が合計行を持たないときも投げずに黙る。
 */
describe('帳簿の検算 —— 文面・読めない金額・合計行の無い書面', () => {
  const base = { company: '山田商店', periodLine: '2026年4月分' };
  const balanceOf = (d: ReturnType<typeof doc>, v: Record<string, string>) =>
    checkDoc(d, { ...base, ...v }).filter((i) => i.message.includes('次月繰越が') || i.message.includes('借方の合計'));

  it('★ 仕訳帳の警告は段階 warn・差の額は借方 − 貸方・文面は丸ごと', () => {
    const out = balanceOf(doc('shiwake-chou'), { dra1: '330000', cra1: '300000' });
    expect(out).toEqual([{
      level: 'warn',
      field: 'dra1',
      message: '借方の合計（330,000 円）と貸方の合計（300,000 円）が合いません（差 30,000 円）。'
        + '複式簿記では必ず同じ額になります —— 記入漏れか金額の誤りを確かめてください。',
    }]);
  });

  it('★ 現金出納帳の警告は段階 warn・文面は丸ごと', () => {
    const out = balanceOf(doc('genkin-suitou'), { carry: '1000', out1: '3000' });
    expect(out).toHaveLength(1);
    expect(out[0]!.level).toBe('warn');
    expect(out[0]!.message).toBe('減った額の合計（3,000 円）が、前月繰越と増えた額の合計（1,000 円）を超えています。'
      + '次月繰越が -2,000 円 になります。残高はマイナスになりません —— 記入漏れか誤りを確かめてください。');
  });

  it('★ 片方の金額が読めないときは黙る (NaN の差を刷らない)', () => {
    expect(balanceOf(doc('shiwake-chou'), { dra1: 'abc', cra1: '100' })).toEqual([]);
    expect(balanceOf(doc('shiwake-chou'), { dra1: '100', cra1: 'abc' })).toEqual([]);
    expect(balanceOf(doc('genkin-suitou'), { carry: 'abc', out1: '3000' })).toEqual([]);
    expect(balanceOf(doc('genkin-suitou'), { carry: '1000', out1: 'abc' })).toEqual([]);
  });

  it('★ 合計行の無い書面では投げずに黙る / 借方・貸方のどちらかが欠けても黙る', () => {
    const j = doc('shiwake-chou');
    const g = doc('genkin-suitou');
    expect(balanceOf({ ...g, body: [] }, { carry: '1000', out1: '3000' })).toEqual([]);
    expect(balanceOf({ ...j, body: [] }, { dra1: '330000', cra1: '300000' })).toEqual([]);
    const sumTables = j.body.filter((b) => b.table?.sum !== undefined);
    const credit = sumTables.find((b) => b.table!.sum!.label === '貸方の合計')!;
    const debit = sumTables.find((b) => b.table!.sum!.label === '借方の合計')!;
    expect(balanceOf({ ...j, body: [debit] }, { dra1: '330000', cra1: '300000' })).toEqual([]);
    expect(balanceOf({ ...j, body: [credit] }, { dra1: '330000', cra1: '300000' })).toEqual([]);
    // 合計行の並びが逆でも、借方と貸方は名前で引く (先頭の合計行を借方と見なさない)。
    expect(balanceOf({ ...j, body: [credit, debit] }, { dra1: '330000', cra1: '300000' })).toHaveLength(1);
  });
});

/**
 * 総勘定元帳 (2026-12-15)。残高が残る側で次月繰越の向きが変わる —— 借方に残る科目は「前月繰越 + 借方 − 貸方」、
 * 貸方に残る科目は「前月繰越 + 貸方 − 借方」。同じ数字でも、側を変えれば警告の有無が入れ替わることを見る。
 */
describe('総勘定元帳 —— 残高が残る側で次月繰越を計算し、マイナスなら知らせる', () => {
  const base = { company: '山田商店', periodLine: '2026年4月分', account: '普通預金' };
  const [DEBIT_SIDE, CREDIT_SIDE] = GENERAL_LEDGER_SIDES;
  const issues = (v: Record<string, string>, d = doc('soukanjou-motochou')) =>
    checkDoc(d, { ...base, ...v }).filter((i) => i.message.includes('残高が '));

  it('★ 借方に残る科目: 前月繰越 + 借方 − 貸方 がマイナスなら警告 (段階・欄・文面を丸ごと)', () => {
    expect(issues({ side: DEBIT_SIDE, carry: '1000', dr1: '500', cr1: '2000' })).toEqual([{
      level: 'warn',
      field: 'carry',
      message: '借方に残る科目（資産・費用）として計算すると、残高が -500 円 になります。'
        + '残高が残る側の選び方か、記入漏れ・金額の誤りを確かめてください。',
    }]);
    expect(issues({ side: DEBIT_SIDE, carry: '1000', dr1: '500', cr1: '1500' })).toEqual([]);
  });

  it('★ 貸方に残る科目: 同じ数字でも向きが逆になる (前月繰越 + 貸方 − 借方)', () => {
    // 借方に残る科目なら -500 だった数字が、貸方に残る科目では 1000 + 2000 − 500 = 2,500 で黙る。
    expect(issues({ side: CREDIT_SIDE, carry: '1000', dr1: '500', cr1: '2000' })).toEqual([]);
    const out = issues({ side: CREDIT_SIDE, carry: '1000', dr1: '3000', cr1: '500' });
    expect(out).toHaveLength(1);
    expect(out[0]!.message).toBe('貸方に残る科目（負債・純資産・収益）として計算すると、残高が -1,500 円 になります。'
      + '残高が残る側の選び方か、記入漏れ・金額の誤りを確かめてください。');
  });

  it('★ 残高がちょうど 0 なら黙る / 側が選択肢のどれでもなければ黙る / 金額が読めなければ黙る', () => {
    expect(issues({ side: DEBIT_SIDE, carry: '1000', cr1: '1000' })).toEqual([]);
    expect(issues({ side: '', carry: '1000', cr1: '5000' })).toEqual([]);
    expect(issues({ side: '資産', carry: '1000', cr1: '5000' })).toEqual([]);
    // どちらの向きで計算してもマイナスになる数字でも、側が分からなければ黙る。
    expect(issues({ side: '資産', carry: '1000', dr1: '5000', cr1: '5000', dr2: '0' })).toEqual([]);
    expect(issues({ side: '資産', carry: '-1000' })).toEqual([]);
    expect(issues({ side: DEBIT_SIDE, carry: 'abc', cr1: '5000' })).toEqual([]);
    expect(issues({ side: DEBIT_SIDE, carry: '0', dr1: 'abc', cr1: '5000' })).toEqual([]);
    expect(issues({ side: DEBIT_SIDE, carry: '0', cr1: 'abc', dr1: '-5000' })).toEqual([]);
  });

  it('★ 合計行の無い書面・借方か貸方の合計行が欠ける書面では黙る。合計行は名前で引く', () => {
    const d = doc('soukanjou-motochou');
    const sumTables = d.body.filter((b) => b.table?.sum !== undefined);
    const debit = sumTables.find((b) => b.table!.sum!.label === '借方の合計')!;
    const credit = sumTables.find((b) => b.table!.sum!.label === '貸方の合計')!;
    const v = { side: DEBIT_SIDE, carry: '0', dr1: '100', cr1: '5000' };
    expect(issues(v, { ...d, body: [] })).toEqual([]);
    expect(issues(v, { ...d, body: [debit] })).toEqual([]);
    expect(issues(v, { ...d, body: [credit] })).toEqual([]);
    expect(issues(v, { ...d, body: [credit, debit] })).toHaveLength(1);
  });

  it('法的な位置づけは「条件付き」(正規の簿記の主要簿)。残高が残る側の既定は借方で、選択肢は 2 つ', () => {
    const info = legalStatusOf('soukanjou-motochou');
    expect(info.status).toBe('conditional');
    expect(info.when ?? '').toContain('正規の簿記');
    expect(info.retention ?? '').toContain('7年');
    const side = doc('soukanjou-motochou').fields.find((f) => f.k === 'side')!;
    expect(side.options).toEqual(GENERAL_LEDGER_SIDES);
    expect(side.def).toBe(DEBIT_SIDE);
    // 合計行は差引 (minus) を持たない —— 向きが科目で変わるので、書面の上では差引の行を刷らない。
    expect(doc('soukanjou-motochou').body.some((b) => b.table?.sum?.minus !== undefined)).toBe(false);
  });
});
