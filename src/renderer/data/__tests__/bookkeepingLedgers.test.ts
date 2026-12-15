/**
 * 経理の帳簿 5 つ (2026-12-15 · 利用者の依頼「推奨案で進めて」)。
 *
 * 現金出納帳・預金出納帳・売上帳・売掛金元帳・固定資産台帳を書類スタジオに足した。
 * 個人で事業等を行う人 (白色申告を含む) と法人には記帳と帳簿の保存の義務がある
 * (所得税法148条・232条、法人税法126条・150条の2) が、**どの名前の帳簿を作るかは決まっていない**。
 * 国税庁が青色申告の簡易帳簿の標準として示す物 (現金出納帳・売掛帳・固定資産台帳) は「条件付き」、
 * それ以外は「任意」と仕分ける。保存期間は国税庁 No.2080 (個人) と No.5930 (法人) の値。
 * 勘定科目・償却方法の判断はアプリでは行わない。
 */
import { describe, expect, it } from 'vitest';
import { STUDIO_TEMPLATES } from '../docStudioData';
import { legalStatusOf } from '../docLegalStatus';
import { checkDoc } from '../docStudioChecks';

const LEDGERS = ['genkin-suitou', 'yokin-suitou', 'uriage-chou', 'urikake-motochou', 'kotei-shisan-daichou'] as const;
const doc = (id: string) => STUDIO_TEMPLATES.find((d) => d.id === id)!;

describe('経理の帳簿 —— 5 つの書式', () => {
  it('5 つとも経理に在り、事業者名と対象の期間を必須で持つ', () => {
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

  it('売上帳と固定資産台帳は差引の行を持たないので、この検算は出ない', () => {
    for (const id of ['uriage-chou', 'kotei-shisan-daichou']) {
      const out = checkDoc(doc(id), { company: 'x', periodLine: 'y', a1: '-5' }).filter((i) => i.message.includes('次月繰越が'));
      expect(out, id).toEqual([]);
      expect(doc(id).body.some((b) => b.table?.sum?.minus !== undefined), id).toBe(false);
    }
  });
});
