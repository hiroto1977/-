/**
 * テンプレートの画面の使い道・使い方と、履歴書から履歴書ヘッダーへ入れる計算 (2026-12-17)。
 */
import { describe, expect, it } from 'vitest';
import { SNAPSHOT } from '../snapshot';
import { SERVICES } from '../../services';
import { emptyResumeForm, type ResumeForm } from '../resume';
import {
  RESUME_HEADER_TEMPLATE_ID,
  TEMPLATE_AFTER_SAVE,
  TEMPLATE_STEPS,
  TEMPLATE_USES,
  resumeHeaderFields,
  resumeHeaderFilledNote,
  templateUse,
} from '../templateGuide';

const form = (over: Partial<ResumeForm>): ResumeForm => ({ ...emptyResumeForm('2026-12-17'), ...over });

describe('使い道の台帳', () => {
  it('★ 画面に並ぶ形と、使い道の台帳は両方向に一致する (形を足したら使い道も書く)', () => {
    const ids = SNAPSHOT.templates.templates.map((t) => t.id).sort();
    expect(ids.length).toBeGreaterThanOrEqual(8);
    expect(Object.keys(TEMPLATE_USES).sort()).toEqual(ids);
  });

  it('どの使い道も「画像です」と言い切る 1 文以上で、空でない', () => {
    for (const [id, use] of Object.entries(TEMPLATE_USES)) {
      expect(use, id).toContain('画像です');
      expect(use.length, id).toBeGreaterThanOrEqual(12);
    }
  });

  it('templateUse: 台帳の形は文を返し、知らない形・prototype の名前は null', () => {
    expect(templateUse('invoice-header')).toBe('請求書や見積書の、いちばん上に置く帯の画像です。');
    expect(templateUse('nope')).toBeNull();
    expect(templateUse('constructor')).toBeNull();
    expect(templateUse('toString')).toBeNull();
  });

  it('履歴書ヘッダーの使い道は、様式の紙を作る画面を名指しする (その画面は実在する)', () => {
    expect(RESUME_HEADER_TEMPLATE_ID).toBe('resume-header');
    const use = templateUse(RESUME_HEADER_TEMPLATE_ID);
    expect(use).toBe(
      '履歴書や職務経歴書の、いちばん上に置く帯の画像です (氏名と連絡先を大きく見せる飾り)。様式どおりの履歴書の紙は「履歴書」の画面で作ります。',
    );
    expect(SERVICES.map((s) => s.label)).toContain('履歴書');
  });
});

describe('使い方', () => {
  it('3 手を、選ぶ → 入れる → 保存する の順で言う', () => {
    expect(TEMPLATE_STEPS).toEqual([
      '下の一覧から、作りたい形を選ぶ',
      '文字と色を入れる (見本がすぐ変わります)',
      '保存のボタンを押す (画像のファイルができます)',
    ]);
  });

  it('保存した後の開き方と使い道を言う (名指しする画面は実在する)', () => {
    expect(TEMPLATE_AFTER_SAVE).toBe(
      '保存した画像は「ライブラリ」の画面から開けます。キャンバ (Canva) や、文書・スライドを作るアプリに貼って使います。拡大してもぼやけない形式 (SVG) の画像です。',
    );
    expect(SERVICES.map((s) => s.label)).toContain('ライブラリ');
  });
});

describe('resumeHeaderFields —— 履歴書から 3 欄へ', () => {
  it('氏名 → タイトル・ふりがな → 副題・現住所と電話とメールアドレス → 本文 (「 · 」でつなぐ)', () => {
    expect(
      resumeHeaderFields(
        form({ name: '見本 太郎', kana: 'みほん たろう', address: '東京都見本区 1-2-3', phone: '03-0000-0000', email: 'mihon@example.com' }),
      ),
    ).toEqual({ title: '見本 太郎', subtitle: 'みほん たろう', body: '東京都見本区 1-2-3 · 03-0000-0000 · mihon@example.com' });
  });

  it('★ 空の欄は返さない (呼び手が、書いていない欄で見本を消さない)', () => {
    expect(resumeHeaderFields(form({}))).toEqual({});
    expect(resumeHeaderFields(form({ name: '見本 太郎' }))).toEqual({ title: '見本 太郎' });
    expect(resumeHeaderFields(form({ kana: 'みほん' }))).toEqual({ subtitle: 'みほん' });
    expect(resumeHeaderFields(form({ phone: '03-0000-0000' }))).toEqual({ body: '03-0000-0000' });
    expect(resumeHeaderFields(form({ address: '東京都見本区' }))).toEqual({ body: '東京都見本区' });
    expect(resumeHeaderFields(form({ email: 'mihon@example.com' }))).toEqual({ body: 'mihon@example.com' });
  });

  it('★ 外した欄は入れない (紙と同じ読み方)', () => {
    const full = { name: '見本 太郎', kana: 'みほん たろう', address: '東京都見本区', phone: '03-0000-0000', email: 'mihon@example.com' };
    expect(resumeHeaderFields(form({ ...full, hidden: ['name'] }))).toEqual({ subtitle: 'みほん たろう', body: '東京都見本区 · 03-0000-0000 · mihon@example.com' });
    expect(resumeHeaderFields(form({ ...full, hidden: ['kana'] })).subtitle).toBeUndefined();
    expect(resumeHeaderFields(form({ ...full, hidden: ['address'] })).body).toBe('03-0000-0000 · mihon@example.com');
    expect(resumeHeaderFields(form({ ...full, hidden: ['phone'] })).body).toBe('東京都見本区 · mihon@example.com');
    expect(resumeHeaderFields(form({ ...full, hidden: ['email'] })).body).toBe('東京都見本区 · 03-0000-0000');
    expect(resumeHeaderFields(form({ ...full, hidden: ['address', 'phone', 'email'] }))).toEqual({ title: '見本 太郎', subtitle: 'みほん たろう' });
  });

  it('連絡先以外 (生年月日・性別・学歴・志望の動機) は入れない', () => {
    const f = resumeHeaderFields(
      form({ name: '見本 太郎', birth: '1990-04-01', gender: '書いた性別', motivation: '書いた動機', education: [{ ym: '2010-04', text: '見本大学 入学' }] }),
    );
    expect(f).toEqual({ title: '見本 太郎' });
  });
});

describe('resumeHeaderFilledNote —— 入れた結果の知らせ', () => {
  it('入れた欄を、氏名・ふりがな・連絡先の順で言う', () => {
    expect(resumeHeaderFilledNote('A社 営業職', { title: 'x', subtitle: 'y', body: 'z' })).toBe(
      '「A社 営業職」の氏名・ふりがな・連絡先を入れました。下の欄で直せます。',
    );
    expect(resumeHeaderFilledNote('見本', { body: 'z', title: 'x' })).toBe('「見本」の氏名・連絡先を入れました。下の欄で直せます。');
    expect(resumeHeaderFilledNote('見本', { subtitle: 'y' })).toBe('「見本」のふりがなを入れました。下の欄で直せます。');
  });

  it('★ 1 欄も入らなければ、入れていないことと理由を言う', () => {
    expect(resumeHeaderFilledNote('見本', {})).toBe(
      '「見本」には、氏名・ふりがな・現住所・電話・メールアドレスのどれも書かれていないので、何も入れていません。',
    );
  });
});
