/**
 * 履歴書の読み書きと紙の組み立て (2026-12-17)。純関数だけを、値ごとに確かめる。
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_RESUME_LINE_CHARS,
  MIN_RESUME_HISTORY_ROWS,
  MIN_RESUME_LICENSE_ROWS,
  RESUMES_COLLECTION,
  RESUME_DATE_FIELDS,
  RESUME_ERA_DEFAULT,
  MAX_RESUME_EXTRAS,
  MAX_RESUME_EXTRA_LABEL_CHARS,
  MAX_RESUME_EXTRA_TEXT_CHARS,
  RESUME_HISTORY_TITLE,
  RESUME_LISTS,
  RESUME_MOTIVATION_TITLE,
  RESUME_SECTIONS,
  RESUME_TEXT_FIELDS,
  RESUME_WISHES_TITLE,
  ageOn,
  emptyResumeForm,
  findSavedResume,
  parseResume,
  resumeBlanks,
  resumeFromStored,
  resumeListName,
  resumePaper,
  sameResume,
  type ResumeForm,
} from '../resume';
import { hasCollectionShape } from '../collectionShapes';

/** ひととおり書いた入力 (架空の人)。 */
const FULL = {
  era: 'seireki',
  title: 'A社 営業職',
  asOf: '2026-12-17',
  birth: '1990-04-01',
  name: '見本 太郎',
  kana: 'みほん たろう',
  gender: '',
  zip: '100-0001',
  address: '東京都千代田区千代田1-1',
  addressKana: 'とうきょうとちよだくちよだ',
  phone: '03-0000-0000',
  email: 'taro@example.com',
  motivation: '見本の志望動機',
  wishes: '見本の希望',
  education: [
    { ym: '2006-04', text: '見本高等学校 入学' },
    { ym: '2009-03', text: '見本高等学校 卒業' },
  ],
  work: [
    { ym: '2013-04', text: '見本株式会社 入社' },
    { ym: '', text: '現在に至る' },
  ],
  licenses: [{ ym: '2010-08', text: '普通自動車第一種運転免許 取得' }],
} as const;

const form = (patch: Record<string, unknown> = {}): ResumeForm => resumeFromStored(parseResume({ ...FULL, ...patch }));
const reason = (input: Record<string, unknown>): string => {
  try {
    parseResume(input);
  } catch (e) {
    return (e as Error).message;
  }
  return '(断らなかった)';
};

describe('欄の一覧', () => {
  it('文字の欄 15・日付の欄 2・行を増やせる欄 3 で、名前が重ならない', () => {
    expect(RESUME_TEXT_FIELDS.map((f) => f.key)).toEqual([
      'title',
      'name',
      'kana',
      'gender',
      'zip',
      'address',
      'addressKana',
      'phone',
      'email',
      'contactZip',
      'contactAddress',
      'contactAddressKana',
      'contactPhone',
      'motivation',
      'wishes',
    ]);
    expect(RESUME_DATE_FIELDS.map((f) => f.key)).toEqual(['asOf', 'birth']);
    expect(RESUME_LISTS.map((l) => [l.key, l.label, l.max])).toEqual([
      ['education', '学歴', 20],
      ['work', '職歴', 30],
      ['licenses', '免許・資格', 20],
    ]);
    const keys = [...RESUME_TEXT_FIELDS, ...RESUME_DATE_FIELDS, ...RESUME_LISTS].map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(RESUMES_COLLECTION).toBe('resumes');
  });

  it('様式例に無い欄 (通勤時間・扶養家族・配偶者) を持たない', () => {
    const labels = [...RESUME_TEXT_FIELDS, ...RESUME_DATE_FIELDS, ...RESUME_LISTS].map((f) => f.label).join(' / ');
    // 針が当たる標本: 在る欄の名前はこの形で拾える。
    expect(labels).toContain('現住所');
    for (const absent of ['通勤', '扶養', '配偶者']) expect(labels).not.toContain(absent);
  });

  it('何も書いていない入力は、記入日だけが入り、年の書き方は西暦', () => {
    const f = emptyResumeForm('2026-12-17');
    expect(f.era).toBe('seireki');
    expect(RESUME_ERA_DEFAULT).toBe('seireki');
    expect(f.asOf).toBe('2026-12-17');
    expect(f.birth).toBe('');
    expect(f.hidden).toEqual([]);
    expect(f.extras).toEqual([]);
    for (const t of RESUME_TEXT_FIELDS) expect(f[t.key], t.key).toBe('');
    for (const l of RESUME_LISTS) expect(f[l.key], l.key).toEqual([]);
  });
});

describe('parseResume —— 画面の入力を検める', () => {
  it('ひととおり書いた入力は、前後の空白を落として、どの欄も持つ形になる', () => {
    const r = parseResume({ ...FULL, name: '  見本 太郎  ', education: [{ ym: '2009-03', text: '  見本高等学校 卒業 ' }] });
    expect(r.name).toBe('見本 太郎');
    expect(r.education).toEqual([{ ym: '2009-03', text: '見本高等学校 卒業' }]);
    expect(r.work).toEqual(FULL.work);
    expect(r.gender).toBe('');
    expect(r.contactAddress).toBe('');
    expect(r.asOf).toBe('2026-12-17');
    expect(r.birth).toBe('1990-04-01');
    expect(r.era).toBe('seireki');
    expect(r.hidden).toEqual([]);
    expect(r.extras).toEqual([]);
    expect(Object.keys(r).sort()).toEqual(
      ['era', 'hidden', 'extras', ...RESUME_TEXT_FIELDS.map((f) => f.key), ...RESUME_DATE_FIELDS.map((f) => f.key), ...RESUME_LISTS.map((l) => l.key)].sort(),
    );
    expect(hasCollectionShape(RESUMES_COLLECTION, r)).toBe(true);
  });

  it('控えの名前だけでも保存できる (氏名は空のまま)', () => {
    const r = parseResume({ title: '手で書く用' });
    expect(r.title).toBe('手で書く用');
    expect(r.name).toBe('');
  });

  it('氏名だけで保存できる (他の欄は空・表は空)', () => {
    const r = parseResume({ name: '見本 太郎' });
    expect(r.name).toBe('見本 太郎');
    expect(r.asOf).toBe('');
    expect(r.birth).toBe('');
    expect(r.kana).toBe('');
    expect(r.education).toEqual([]);
    expect(r.work).toEqual([]);
    expect(r.licenses).toEqual([]);
    expect(r.era).toBe('seireki');
  });

  it('★ 氏名も控えの名前も空 (空白だけ・文字でない) なら断る', () => {
    const NEED = '氏名か控えの名前のどちらかを入力してください';
    expect(reason({})).toBe(NEED);
    expect(reason({ name: '   ', title: ' ' })).toBe(NEED);
    expect(reason({ name: 42, title: null })).toBe(NEED);
    // 氏名の欄を外して中身が消えたときも、控えの名前が無ければ断る。
    expect(reason({ name: '見本 太郎', hidden: ['name'] })).toBe(NEED);
    expect(parseResume({ name: '見本 太郎', title: '控え', hidden: ['name'] }).name).toBe('');
  });

  it('★ 長さの天井: ちょうどは通し、1 文字超えると欄の名前を言って断る (絵文字も 1 文字と数える)', () => {
    for (const f of RESUME_TEXT_FIELDS) {
      const ok = parseResume({ name: '見本', [f.key]: '😀'.repeat(f.max) });
      expect(ok[f.key], f.key).toBe('😀'.repeat(f.max));
      expect(reason({ name: '見本', [f.key]: '😀'.repeat(f.max + 1) }), f.key).toBe(`${f.label}は ${f.max} 文字以内で入力してください`);
    }
  });

  it('★ 日付: 暦に無い日・形の違う値は欄の名前を言って断り、空は通す', () => {
    expect(reason({ name: '見本', asOf: '2026-02-31' })).toBe('記入日を選び直してください');
    expect(reason({ name: '見本', birth: '1990/04/01' })).toBe('生年月日を選び直してください');
    expect(reason({ name: '見本', birth: 19900401 })).toBe('生年月日を選び直してください');
    expect(parseResume({ name: '見本', asOf: '', birth: '' }).asOf).toBe('');
  });

  it('★ 生年月日が記入日より後なら断る。同じ日・記入日が空なら通す', () => {
    expect(reason({ name: '見本', asOf: '2026-12-17', birth: '2026-12-18' })).toBe('生年月日が記入日より後になっています');
    expect(parseResume({ name: '見本', asOf: '2026-12-17', birth: '2026-12-17' }).birth).toBe('2026-12-17');
    expect(parseResume({ name: '見本', asOf: '', birth: '1990-04-01' }).birth).toBe('1990-04-01');
  });

  it('年の書き方: 和暦と西暦を読み、知らない値は西暦へ', () => {
    expect(parseResume({ name: '見本', era: 'wareki' }).era).toBe('wareki');
    expect(parseResume({ name: '見本', era: 'seireki' }).era).toBe('seireki');
    expect(parseResume({ name: '見本', era: 'heisei' }).era).toBe('seireki');
  });

  it('行: 年月も内容も空の行は落とし、年月の無い行 (「なし」) は残す', () => {
    const r = parseResume({ name: '見本', work: [{ ym: '', text: '' }, { ym: '', text: 'なし' }, { ym: '', text: '   ' }] });
    expect(r.work).toEqual([{ ym: '', text: 'なし' }]);
  });

  it('★ 行: 内容の無い行・読めない年月・長すぎる内容は、欄と何行目かを言って断る', () => {
    expect(reason({ name: '見本', education: [{ ym: '2009-03', text: '卒業' }, { ym: '2010-04', text: ' ' }] })).toBe('学歴の 2 行目の内容が未入力です');
    expect(reason({ name: '見本', work: [{ ym: '2013-13', text: '入社' }] })).toBe('職歴の 1 行目の年月を選び直してください');
    expect(reason({ name: '見本', work: [{ ym: '2013-04-01', text: '入社' }] })).toBe('職歴の 1 行目の年月を選び直してください');
    const long = 'あ'.repeat(MAX_RESUME_LINE_CHARS + 1);
    expect(reason({ name: '見本', licenses: [{ ym: '', text: long }] })).toBe(`免許・資格の 1 行目は ${MAX_RESUME_LINE_CHARS} 文字以内で入力してください`);
    expect(parseResume({ name: '見本', licenses: [{ ym: '', text: 'あ'.repeat(MAX_RESUME_LINE_CHARS) }] }).licenses).toHaveLength(1);
  });

  it('★ 行の数の天井: ちょうどは通し、1 行超えると断る', () => {
    for (const l of RESUME_LISTS) {
      const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ ym: '', text: `行${i + 1}` }));
      expect(parseResume({ name: '見本', [l.key]: rows(l.max) })[l.key], l.key).toHaveLength(l.max);
      expect(reason({ name: '見本', [l.key]: rows(l.max + 1) }), l.key).toBe(`${l.label}は ${l.max} 行までです`);
    }
  });

  it('行が配列でない・行が物でないときは、空の表として読む (文字でない年月と内容は空)', () => {
    expect(parseResume({ name: '見本', education: 'x', work: null }).education).toEqual([]);
    expect(parseResume({ name: '見本', work: [null, 3, { ym: 5, text: 7 }] }).work).toEqual([]);
  });
});

describe('resumeFromStored —— 保管した 1 通を読む', () => {
  it('書き手の出力は、そのまま読める (往復で変わらない)', () => {
    const r = parseResume(FULL);
    expect(resumeFromStored(r)).toEqual(r);
  });

  it('★ 読めない欄は空にし、行ごとは落とさない', () => {
    const f = resumeFromStored({ name: 42, kana: { a: 1 }, asOf: '2026-02-31', birth: 19900401, era: 'x', education: 'bad', work: [null, { text: 5 }, { ym: 'bad', text: ' 入社 ' }] });
    expect(f.name).toBe('');
    expect(f.kana).toBe('');
    expect(f.asOf).toBe('');
    expect(f.birth).toBe('');
    expect(f.era).toBe('seireki');
    expect(f.education).toEqual([]);
    expect(f.work).toEqual([{ ym: '', text: '入社' }]);
    expect(f.licenses).toEqual([]);
  });

  it('★ 長すぎる文字は欄ごとの天井で切り、行は数の天井で切る', () => {
    const long = 'あ'.repeat(200_000);
    const many = Array.from({ length: 100 }, (_, i) => ({ ym: '2020-01', text: `行${i}${long}` }));
    const f = resumeFromStored({ name: long, motivation: long, education: many, work: many, licenses: many });
    for (const t of RESUME_TEXT_FIELDS) expect([...f[t.key]].length, t.key).toBeLessThanOrEqual(t.max);
    expect([...f.name].length).toBe(40);
    expect([...f.motivation].length).toBe(600);
    for (const l of RESUME_LISTS) {
      expect(f[l.key], l.key).toHaveLength(l.max);
      expect([...f[l.key][0]!.text].length, l.key).toBe(MAX_RESUME_LINE_CHARS);
      expect(f[l.key][0]!.ym).toBe('2020-01');
    }
  });

  it('前後の空白を落としてから切る', () => {
    expect(resumeFromStored({ name: '  見本  ' }).name).toBe('見本');
  });
});

describe('一覧の名前と、保存した 1 通の探し方', () => {
  it('控えの名前 → 氏名 → 読めないことを言う', () => {
    expect(resumeListName({ title: 'A社', name: '見本 太郎' })).toBe('A社');
    expect(resumeListName({ title: '  ', name: '見本 太郎' })).toBe('見本 太郎');
    expect(resumeListName({ name: 42 })).toBe('(名前が読めません)');
  });

  it('同じ中身かは、欄の並びに依らずに比べる (1 欄でも違えば別)', () => {
    const a = parseResume(FULL);
    const shuffled = Object.fromEntries(Object.entries(a).reverse());
    expect(Object.keys(shuffled)).not.toEqual(Object.keys(a));
    expect(sameResume(a, shuffled)).toBe(true);
    expect(sameResume(a, { ...a, phone: '090-0000-0000' })).toBe(false);
    expect(sameResume(a, { ...a, work: [] })).toBe(false);
  });

  it('中身が同じ行のうち最初の 1 つの id を返し、無ければ null', () => {
    const a = parseResume(FULL);
    const b = parseResume({ ...FULL, title: 'B社' });
    const rows = [
      { id: 'r3', data: b },
      { id: 'r2', data: a },
      { id: 'r1', data: a },
    ];
    expect(findSavedResume(rows, a)).toBe('r2');
    expect(findSavedResume(rows, b)).toBe('r3');
    expect(findSavedResume(rows, parseResume({ ...FULL, title: 'C社' }))).toBeNull();
    expect(findSavedResume([], a)).toBeNull();
  });
});

describe('ageOn —— 満年齢', () => {
  it('誕生日の前日までは 1 つ若く、誕生日から 1 つ増える', () => {
    expect(ageOn('1990-04-01', '2026-03-31')).toBe(35);
    expect(ageOn('1990-04-01', '2026-04-01')).toBe(36);
    expect(ageOn('1990-04-01', '2026-12-17')).toBe(36);
    expect(ageOn('1990-12-17', '2026-12-16')).toBe(35);
  });

  it('生まれた日は 0 歳。うるう日生まれは、平年は 3 月 1 日に増える', () => {
    expect(ageOn('2026-12-17', '2026-12-17')).toBe(0);
    expect(ageOn('2000-02-29', '2025-02-28')).toBe(24);
    expect(ageOn('2000-02-29', '2025-03-01')).toBe(25);
  });

  it('★ どちらかが読めない・生年月日が記入日より後なら null', () => {
    expect(ageOn('', '2026-12-17')).toBeNull();
    expect(ageOn('1990-04-01', '')).toBeNull();
    expect(ageOn('1990-02-30', '2026-12-17')).toBeNull();
    expect(ageOn('1990-04-01', '2026-13-01')).toBeNull();
    expect(ageOn('2026-12-18', '2026-12-17')).toBeNull();
    expect(ageOn(19900401, '2026-12-17')).toBeNull();
  });
});

describe('外せる欄のまとまり', () => {
  it('15 のまとまりが紙の上の並びで在り、入力の欄はどれか 1 つのまとまりにちょうど 1 度入る (控えの名前は入らない)', () => {
    expect(RESUME_SECTIONS.map((s) => s.key)).toEqual([
      'asOf',
      'name',
      'kana',
      'birth',
      'gender',
      'photo',
      'address',
      'phone',
      'email',
      'contact',
      'education',
      'work',
      'licenses',
      'motivation',
      'wishes',
    ]);
    const owned = RESUME_SECTIONS.flatMap((s) => s.fields);
    const inputs = [...RESUME_DATE_FIELDS, ...RESUME_TEXT_FIELDS, ...RESUME_LISTS].map((f) => f.key as string).filter((k) => k !== 'title');
    expect([...owned].sort()).toEqual([...inputs].sort());
    expect(new Set(owned).size).toBe(owned.length);
    expect(RESUME_SECTIONS.find((s) => s.key === 'photo')!.fields).toEqual([]);
    expect(RESUME_SECTIONS.find((s) => s.key === 'address')!.fields).toEqual(['zip', 'address', 'addressKana']);
    expect(RESUME_SECTIONS.find((s) => s.key === 'contact')!.fields).toEqual(['contactZip', 'contactAddress', 'contactAddressKana', 'contactPhone']);
  });

  it('まとまりの呼び名は、同じ名前の入力の欄の呼び名と同じ', () => {
    const labels = new Map([...RESUME_DATE_FIELDS, ...RESUME_TEXT_FIELDS, ...RESUME_LISTS].map((f) => [f.key as string, f.label]));
    for (const s of RESUME_SECTIONS) {
      if (s.key === 'photo') expect(s.label).toBe('写真をはる位置');
      else if (s.key === 'contact') expect(s.label).toBe('連絡先');
      else expect(s.label, s.key).toBe(labels.get(s.key));
    }
  });

  it('★ 外した欄は、保存するときに中身を消す (見えない所に残さない)。外していない欄は残る', () => {
    const r = parseResume({ ...FULL, contactAddress: '別の住所', contactPhone: '090', hidden: ['gender', 'address', 'contact', 'work', 'motivation', 'asOf'] });
    expect(r.hidden).toEqual(['asOf', 'gender', 'address', 'contact', 'work', 'motivation']);
    expect([r.zip, r.address, r.addressKana]).toEqual(['', '', '']);
    expect([r.contactAddress, r.contactPhone]).toEqual(['', '']);
    expect(r.work).toEqual([]);
    expect(r.motivation).toBe('');
    expect(r.asOf).toBe('');
    expect(r.name).toBe('見本 太郎');
    expect(r.phone).toBe('03-0000-0000');
    expect(r.education).toHaveLength(2);
    expect(r.birth).toBe('1990-04-01');
  });

  it('★ 外した欄の中身は検めない (長すぎる字・読めない日付・内容の無い行が在っても断らない)', () => {
    const r = parseResume({
      name: '見本',
      motivation: 'あ'.repeat(700),
      birth: 'bad',
      work: [{ ym: '2013-04', text: '' }],
      hidden: ['motivation', 'birth', 'work'],
    });
    expect([r.motivation, r.birth, r.work]).toEqual(['', '', []]);
    // 対照: 外していなければ、同じ入力は断る。
    expect(reason({ name: '見本', motivation: 'あ'.repeat(700) })).toContain('600 文字以内');
  });

  it('外した欄の一覧: 知らない名前・重なり・配列でない値は落とし、紙の上の並びにそろえる', () => {
    expect(parseResume({ name: '見本', hidden: ['wishes', 'x', 'gender', 'gender', 7] }).hidden).toEqual(['gender', 'wishes']);
    expect(parseResume({ name: '見本', hidden: 'gender' }).hidden).toEqual([]);
    expect(resumeFromStored({ hidden: ['photo', 'nope'] }).hidden).toEqual(['photo']);
    expect(resumeFromStored({ hidden: { gender: true } }).hidden).toEqual([]);
  });

  it('読むときは外した欄の中身を消さない (入力欄で印を戻すと、保存する前の内容が戻る)', () => {
    expect(resumeFromStored({ gender: '書いた内容', hidden: ['gender'] }).gender).toBe('書いた内容');
  });
});

describe('足した欄', () => {
  it('名前と内容を持ち、前後の空白を落とす。名前だけの欄は残し、両方空の欄は落とす', () => {
    const r = parseResume({
      name: '見本',
      extras: [
        { label: ' 趣味・特技 ', text: ' 見本の趣味 ' },
        { label: '', text: '  ' },
        { label: '手で書く欄', text: '' },
      ],
    });
    expect(r.extras).toEqual([
      { label: '趣味・特技', text: '見本の趣味' },
      { label: '手で書く欄', text: '' },
    ]);
  });

  it('★ 名前の無い欄・長すぎる名前と内容は、何個目かを言って断る', () => {
    expect(reason({ name: '見本', extras: [{ label: 'a', text: '' }, { label: ' ', text: '中身' }] })).toBe('足した欄の 2 つ目の名前が未入力です');
    expect(reason({ name: '見本', extras: [{ label: 'あ'.repeat(MAX_RESUME_EXTRA_LABEL_CHARS + 1), text: '' }] })).toBe(
      `足した欄の 1 つ目の名前は ${MAX_RESUME_EXTRA_LABEL_CHARS} 文字以内で入力してください`,
    );
    expect(reason({ name: '見本', extras: [{ label: '自己紹介', text: 'あ'.repeat(MAX_RESUME_EXTRA_TEXT_CHARS + 1) }] })).toBe(
      `足した欄「自己紹介」は ${MAX_RESUME_EXTRA_TEXT_CHARS} 文字以内で入力してください`,
    );
    const ok = parseResume({ name: '見本', extras: [{ label: '😀'.repeat(MAX_RESUME_EXTRA_LABEL_CHARS), text: '😀'.repeat(MAX_RESUME_EXTRA_TEXT_CHARS) }] });
    expect([...ok.extras[0]!.label].length).toBe(MAX_RESUME_EXTRA_LABEL_CHARS);
    expect([...ok.extras[0]!.text].length).toBe(MAX_RESUME_EXTRA_TEXT_CHARS);
  });

  it('★ 数の天井: ちょうどは通し、1 つ超えると断る', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `欄${i + 1}`, text: '' }));
    expect(parseResume({ name: '見本', extras: many(MAX_RESUME_EXTRAS) }).extras).toHaveLength(MAX_RESUME_EXTRAS);
    expect(reason({ name: '見本', extras: many(MAX_RESUME_EXTRAS + 1) })).toBe(`足す欄は ${MAX_RESUME_EXTRAS} 個までです`);
    expect(MAX_RESUME_EXTRAS).toBe(10);
  });

  it('配列でない・物でない・文字でない値は、欄なしとして読む', () => {
    expect(parseResume({ name: '見本', extras: 'x' }).extras).toEqual([]);
    expect(parseResume({ name: '見本', extras: [null, 3, { label: 5, text: 7 }] }).extras).toEqual([]);
  });

  it('★ 保管した欄を読む: 名前の無い欄は落とし、長すぎる字と数は天井で切る', () => {
    const long = 'あ'.repeat(200_000);
    const f = resumeFromStored({ extras: [{ label: '', text: '中身' }, null, ...Array.from({ length: 30 }, () => ({ label: ` ${long}`, text: long }))] });
    expect(f.extras).toHaveLength(MAX_RESUME_EXTRAS - 2);
    expect([...f.extras[0]!.label].length).toBe(MAX_RESUME_EXTRA_LABEL_CHARS);
    expect([...f.extras[0]!.text].length).toBe(MAX_RESUME_EXTRA_TEXT_CHARS);
    expect(resumeFromStored({ extras: 'x' }).extras).toEqual([]);
    expect(resumeFromStored({ extras: [{ label: ' 名前 ', text: 5 }] }).extras).toEqual([{ label: '名前', text: '' }]);
    // 内容も前後の空白を落とす (名前だけでなく)。
    expect(resumeFromStored({ extras: [{ label: '名前', text: ' 中身 ' }] }).extras).toEqual([{ label: '名前', text: '中身' }]);
  });
});

describe('resumePaper —— 紙に出す形', () => {
  it('西暦: 記入日・生年月日・満年齢と、学歴 → 職歴 → 以上の並び', () => {
    const p = resumePaper(form());
    expect(p.asOf).toBe('2026年12月17日現在');
    expect(p.birth).toBe('1990年4月1日生 (満 36 歳)');
    expect([p.kana, p.name, p.gender, p.photo]).toEqual(['みほん たろう', '見本 太郎', '', true]);
    expect(p.address).toEqual({ kana: 'とうきょうとちよだくちよだ', zip: '〒100-0001', text: '東京都千代田区千代田1-1' });
    expect(p.tel).toEqual({ label: '電話', lines: ['03-0000-0000', 'taro@example.com'] });
    expect(p.contact).toEqual({ kana: '', zip: '〒', text: '', phone: '' });
    expect(p.history!.title).toBe(RESUME_HISTORY_TITLE);
    expect(RESUME_HISTORY_TITLE).toBe('学歴・職歴 (各別にまとめて書く)');
    expect(p.history!.rows.slice(0, 7)).toEqual([
      { kind: 'head', year: '', month: '', text: '学歴' },
      { kind: 'line', year: '2006', month: '4', text: '見本高等学校 入学' },
      { kind: 'line', year: '2009', month: '3', text: '見本高等学校 卒業' },
      { kind: 'head', year: '', month: '', text: '職歴' },
      { kind: 'line', year: '2013', month: '4', text: '見本株式会社 入社' },
      { kind: 'line', year: '', month: '', text: '現在に至る' },
      { kind: 'end', year: '', month: '', text: '以上' },
    ]);
    expect(p.licenses![0]).toEqual({ kind: 'line', year: '2010', month: '8', text: '普通自動車第一種運転免許 取得' });
    expect(p.boxes).toEqual([
      { title: RESUME_MOTIVATION_TITLE, text: '見本の志望動機', size: 'tall' },
      { title: RESUME_WISHES_TITLE, text: '見本の希望', size: 'short' },
    ]);
    expect(RESUME_MOTIVATION_TITLE).toBe('志望の動機、特技、好きな学科、アピールポイントなど');
    expect(RESUME_WISHES_TITLE).toBe('本人希望記入欄 (特に給料・職種・勤務時間・勤務地・その他についての希望などがあれば記入)');
    expect(p.second).toBe(true);
  });

  it('和暦: 年を元号で書き、元年は「元」にする (月で元号が切り替わる)', () => {
    const p = resumePaper(
      form({
        era: 'wareki',
        education: [
          { ym: '2019-04', text: '平成の最後の月' },
          { ym: '2019-05', text: '令和の最初の月' },
          { ym: '2020-04', text: '令和 2 年' },
          { ym: '1989-01', text: '昭和の最後の月' },
        ],
      }),
    );
    expect(p.asOf).toBe('令和8年12月17日現在');
    expect(p.birth).toBe('平成2年4月1日生 (満 36 歳)');
    expect(p.history!.rows.slice(1, 5).map((r) => [r.year, r.month])).toEqual([
      ['平成31', '4'],
      ['令和元', '5'],
      ['令和2', '4'],
      ['昭和64', '1'],
    ]);
  });

  it('和暦でも、昭和より前の年は西暦のまま出す', () => {
    const p = resumePaper(form({ era: 'wareki', education: [{ ym: '1920-04', text: '古い年' }] }));
    expect(p.history!.rows[1]).toEqual({ kind: 'line', year: '1920', month: '4', text: '古い年' });
  });

  it('★ 空の欄は、手で書けるように空けた形で出す (記入日・生年月日・満年齢)', () => {
    const p = resumePaper(form({ asOf: '', birth: '' }));
    expect(p.asOf).toBe('　　　　年　　月　　日現在');
    expect(p.birth).toBe('　　　　年　　月　　日生 (満　　歳)');
    expect(resumePaper(form({ asOf: '' })).birth).toBe('1990年4月1日生 (満　　歳)');
  });

  it('表は決めた行の数まで空けてある行で埋め、超えたらそのままの数で出す', () => {
    const p = resumePaper(form());
    expect(p.history!.rows).toHaveLength(MIN_RESUME_HISTORY_ROWS);
    expect(p.history!.rows.slice(7).every((r) => r.kind === 'blank' && r.year === '' && r.month === '' && r.text === '')).toBe(true);
    expect(p.licenses).toHaveLength(MIN_RESUME_LICENSE_ROWS);
    expect(p.licenses!.slice(1).every((r) => r.kind === 'blank')).toBe(true);
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ ym: '2020-01', text: `行${i + 1}` }));
    const big = resumePaper(form({ education: rows(20), work: rows(30), licenses: rows(20) }));
    expect(big.history!.rows).toHaveLength(20 + 30 + 3);
    expect(big.history!.rows.some((r) => r.kind === 'blank')).toBe(false);
    expect(big.licenses).toHaveLength(20);
    // ちょうど行の数に合う表は、埋めない (見出し 2 + 行 23 + 以上 1 = 26)。1 行少なければ 1 行だけ埋める。
    const under = resumePaper(form({ education: rows(20), work: rows(2) }));
    expect(under.history!.rows.filter((r) => r.kind === 'blank')).toHaveLength(1);
    const exact = resumePaper(form({ education: rows(20), work: rows(3) }));
    expect(exact.history!.rows).toHaveLength(MIN_RESUME_HISTORY_ROWS);
    expect(exact.history!.rows.some((r) => r.kind === 'blank')).toBe(false);
    expect(resumePaper(form({ licenses: rows(MIN_RESUME_LICENSE_ROWS) })).licenses!.some((r) => r.kind === 'blank')).toBe(false);
    expect([MIN_RESUME_HISTORY_ROWS, MIN_RESUME_LICENSE_ROWS]).toEqual([26, 6]);
  });

  it('★ 「以上」は 1 行でも書いてあるときだけ置く (学歴だけ・職歴だけでも置く)', () => {
    const kinds = (patch: Record<string, unknown>) => resumePaper(form(patch)).history!.rows.map((r) => r.kind).filter((k) => k !== 'blank');
    expect(kinds({ education: [], work: [] })).toEqual(['head', 'head']);
    expect(kinds({ education: [{ ym: '', text: '卒業' }], work: [] })).toEqual(['head', 'line', 'head', 'end']);
    expect(kinds({ education: [], work: [{ ym: '', text: 'なし' }] })).toEqual(['head', 'head', 'line', 'end']);
  });

  it('★ 外した欄は紙に出さない (1 つずつ外して、その欄だけが消える)', () => {
    const base = resumePaper(form());
    const without = (key: string) => resumePaper(form({ hidden: [key] }));
    expect(without('asOf').asOf).toBeNull();
    expect(without('asOf').birth).toBe('1990年4月1日生 (満　　歳)');
    expect(without('name').name).toBeNull();
    expect(without('kana').kana).toBeNull();
    expect(without('birth').birth).toBeNull();
    expect(without('gender').gender).toBeNull();
    expect(without('photo').photo).toBe(false);
    expect(without('address').address).toBeNull();
    expect(without('contact').contact).toBeNull();
    expect(without('licenses').licenses).toBeNull();
    expect(without('motivation').boxes.map((b) => b.title)).toEqual([RESUME_WISHES_TITLE]);
    expect(without('wishes').boxes.map((b) => b.title)).toEqual([RESUME_MOTIVATION_TITLE]);
    // 外していない欄は、外す前と同じ。
    const g = without('gender');
    expect({ ...g, gender: '' }).toEqual(base);
  });

  it('電話とメールアドレス: 電話を外すと見出しが「メール」になり、どちらも出さなければ欄ごと消える', () => {
    const tel = (patch: Record<string, unknown>) => resumePaper(form(patch)).tel;
    expect(tel({ hidden: ['phone'] })).toEqual({ label: 'メール', lines: ['taro@example.com'] });
    expect(tel({ hidden: ['email'] })).toEqual({ label: '電話', lines: ['03-0000-0000'] });
    expect(tel({ hidden: ['phone', 'email'] })).toBeNull();
    // メールアドレスは書いたときだけ出す。電話は空でも欄を残す (手で書ける)。
    expect(tel({ email: '' })).toEqual({ label: '電話', lines: ['03-0000-0000'] });
    expect(tel({ email: '', phone: '' })).toEqual({ label: '電話', lines: [''] });
    expect(tel({ email: '', hidden: ['phone'] })).toBeNull();
  });

  it('学歴・職歴: 片方を外すと見出しの行を置かず、表の見出しがその名前になる。両方外すと表ごと消える', () => {
    const edu = resumePaper(form({ hidden: ['work'] })).history!;
    expect(edu.title).toBe('学歴');
    expect(edu.rows.filter((r) => r.kind !== 'blank').map((r) => r.kind)).toEqual(['line', 'line', 'end']);
    expect(edu.rows).toHaveLength(MIN_RESUME_HISTORY_ROWS);
    const work = resumePaper(form({ hidden: ['education'] })).history!;
    expect(work.title).toBe('職歴');
    expect(work.rows.filter((r) => r.kind !== 'blank').map((r) => r.text)).toEqual(['見本株式会社 入社', '現在に至る', '以上']);
    expect(resumePaper(form({ hidden: ['education', 'work'] })).history).toBeNull();
    // 片方だけで、何も書いていなければ「以上」も見出しも無い。
    expect(resumePaper(form({ hidden: ['work'], education: [] })).history!.rows.every((r) => r.kind === 'blank')).toBe(true);
  });

  it('足した欄は、志望の動機 → 本人希望の後ろに、足した順で小さい箱として並ぶ', () => {
    const p = resumePaper(form({ extras: [{ label: '趣味・特技', text: '見本の趣味' }, { label: '手で書く欄', text: '' }] }));
    expect(p.boxes.map((b) => [b.title, b.text, b.size])).toEqual([
      [RESUME_MOTIVATION_TITLE, '見本の志望動機', 'tall'],
      [RESUME_WISHES_TITLE, '見本の希望', 'short'],
      ['趣味・特技', '見本の趣味', 'small'],
      ['手で書く欄', '', 'small'],
    ]);
  });

  it('★ 表の後ろに出す物 (免許・資格・箱) が 1 つでも在れば true、無ければ false', () => {
    const second = (patch: Record<string, unknown>) => resumePaper(form(patch)).second;
    expect(second({})).toBe(true);
    expect(second({ hidden: ['licenses', 'motivation', 'wishes'] })).toBe(false);
    expect(second({ hidden: ['education', 'work', 'licenses', 'motivation', 'wishes'] })).toBe(false);
    // 免許・資格だけ・箱だけ・足した欄だけでも true。
    expect(second({ hidden: ['motivation', 'wishes'] })).toBe(true);
    expect(second({ hidden: ['licenses', 'wishes'] })).toBe(true);
    expect(second({ hidden: ['licenses', 'motivation', 'wishes'], extras: [{ label: '自己紹介', text: '' }] })).toBe(true);
  });

  it('★ 入力欄で外したまま残っている中身 (保存する前) も、紙には出さない', () => {
    const f = { ...form(), hidden: ['asOf', 'address', 'work'] as const };
    const p = resumePaper(f);
    expect(p.asOf).toBeNull();
    expect(p.address).toBeNull();
    expect(p.birth).toBe('1990年4月1日生 (満　　歳)');
    expect(p.history!.title).toBe('学歴');
    expect(p.history!.rows.some((r) => r.text === '見本株式会社 入社')).toBe(false);
  });
});

describe('resumeBlanks —— 空いている欄', () => {
  it('ひととおり書いた入力は 0 件', () => {
    expect(resumeBlanks(form())).toEqual([]);
  });

  it('空いている欄を、紙の並びの呼び名で言う (任意の欄・メールアドレス・職歴・免許は言わない)', () => {
    const f = form({ name: '', asOf: '', kana: '', birth: '', address: '', phone: '', motivation: '', education: [], gender: '', email: '', work: [], licenses: [], wishes: '', zip: '' });
    expect(resumeBlanks(f)).toEqual(['記入日', '氏名', '氏名のふりがな', '生年月日', '現住所', '電話', '学歴', '志望の動機、特技、好きな学科、アピールポイントなど']);
    expect(resumeBlanks(form({ kana: '' }))).toEqual(['氏名のふりがな']);
    expect(resumeBlanks(form({ education: [] }))).toEqual(['学歴']);
  });

  it('★ 外した欄は、空いていても言わない (入力欄に中身が残っていても、外した欄は空として扱わない)', () => {
    expect(resumeBlanks(form({ kana: '', education: [], hidden: ['kana', 'education'] }))).toEqual([]);
    expect(resumeBlanks({ ...form({ kana: '' }), hidden: ['kana'] })).toEqual([]);
    // 外していない別の欄は、今までどおり言う。
    expect(resumeBlanks(form({ kana: '', phone: '', hidden: ['kana'] }))).toEqual(['電話']);
  });
});
