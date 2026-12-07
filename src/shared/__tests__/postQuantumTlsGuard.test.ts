/**
 * postQuantumTlsGuard — **耐量子の鍵交換 (X25519MLKEM768) を、アプリ自身が切っていない**ことの母集団。
 *
 * ## 何を守るか (2026-12-07)
 *
 * 量子計算機が実用になった日に危ないのは「いま盗聴して保存し、後で解く」攻撃で、守りは
 * TLS の鍵交換に耐量子の群を混ぜることである。このアプリは**自分では何も設定していない**
 * —— Electron (Chromium の BoringSSL) が既定で X25519MLKEM768 を出す。
 * 実測 (2026-12-07 · Electron 45.4.1 の主プロセスから fetch と https の両方で、
 * 生の TCP で ClientHello を受けて supported_groups と key_share を読む):
 * どちらも 0x11EC (X25519MLKEM768) を**最初の鍵**として送っていた。
 *
 * つまり守りは「既定を壊さない」ことだけに依っている。壊す道は 1 行で足りる ——
 * `ecdhCurve: 'X25519'` (群を古典だけに絞る)・`maxVersion: 'TLSv1.2'`
 * (TLS 1.2 には耐量子の群が無い)・`session.setSSLConfig({...})`・
 * `app.commandLine.appendSwitch('disable-features', 'PostQuantumKyber')`・
 * `--tls-max-v1.2` ほか。どれも動作は変わらず検査は緑のまま、通信だけが古典の鍵交換に落ちる。
 *
 * ## 走査
 *
 * 母集団は**出荷物と CI を決める物すべて** —— `src/` のコード (`__tests__` / `__audits__` を除く)・
 * `scripts/`・直下の設定・`package.json`・`.github/workflows/`。注記は落としてから見る
 * (このファイルのような説明文を数えない)。**文字列の中は残す** (`'disable-features'` は
 * 文字列としてしか現れない)。
 *
 * 台帳 (`ALLOWED`) は**両方向** —— 今日 0 件。足すなら「なぜ切ってよいか」と
 * 「耐量子の群をどう保つか」を理由に書く。
 */
import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { readOriginalSource, readOriginalDirEntries } from './originalSource';
import { stripComments } from './stripNonCode';

const REPO_ROOT = path.resolve(__dirname, '../../..');

/** 耐量子の鍵交換を弱める綴り。名前は失敗の文面に出る。 */
const NEEDLES: readonly { readonly name: string; readonly re: RegExp }[] = [
  { name: 'TLS の群を絞る ecdhCurve', re: /\becdhCurve\b/ },
  { name: 'Node の既定の群を替える DEFAULT_ECDH_CURVE', re: /\bDEFAULT_ECDH_CURVE\b/ },
  { name: 'TLS の上限を下げる maxVersion / DEFAULT_MAX_VERSION', re: /\b(?:maxVersion|DEFAULT_MAX_VERSION)\b/ },
  { name: '古い TLS を名指す secureProtocol', re: /\bsecureProtocol\b/ },
  { name: 'Electron の TLS 設定を替える setSSLConfig', re: /\bsetSSLConfig\b/ },
  { name: 'Chromium の機能を切る disable-features', re: /disable-features/ },
  { name: 'TLS の上限を下げる起動旗 (--tls-max / ssl-version-max)', re: /--tls-max-v1\.|ssl-version-max/ },
  { name: '耐量子の群そのものを名指す (Kyber / ML-KEM / PostQuantum)', re: /PostQuantum|\bKyber\b|\bML-?KEM\d*\b/i },
];

/** 理由つきの例外 (経路 → 件数)。今日 0 件。 */
const ALLOWED: Readonly<Record<string, number>> = {};

/** 走査が壊れて「0 件だから健全」にならないための床。 */
const MIN_SCANNED = 700; // 実測 907 (2026-12-07)

const CODE_EXT = /\.(?:ts|tsx|cjs|mjs|js|mamori)$/;

function walk(dir: string, out: string[]): void {
  for (const e of readOriginalDirEntries(dir)) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!['__tests__', '__audits__', 'node_modules'].includes(e.name)) walk(p, out);
    } else if (CODE_EXT.test(e.name) && !e.name.endsWith('.d.ts')) {
      out.push(p);
    }
  }
}

function population(): string[] {
  const out: string[] = [];
  walk(path.join(REPO_ROOT, 'src'), out);
  walk(path.join(REPO_ROOT, 'scripts'), out);
  for (const f of ['vite.config.ts', 'vitest.config.ts', 'vitest.audit.config.ts', 'electron-builder.json', 'package.json']) {
    out.push(path.join(REPO_ROOT, f));
  }
  for (const e of readOriginalDirEntries(path.join(REPO_ROOT, '.github/workflows'))) {
    if (/\.ya?ml$/.test(e.name)) out.push(path.join(REPO_ROOT, '.github/workflows', e.name));
  }
  return out;
}

/** 注記を落とした本文。yml は `#` で始まる行を落とし、json はそのまま (注記を持たない)。 */
function codeOf(file: string, raw: string): string {
  if (/\.ya?ml$/.test(file)) return raw.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  if (file.endsWith('.json')) return raw;
  return stripComments(raw);
}

function hitsIn(code: string): string[] {
  return NEEDLES.filter((n) => n.re.test(code)).map((n) => n.name);
}

describe('★ 耐量子の鍵交換を切る綴りが、出荷物と CI のどこにも無い', () => {
  const files = population();

  it('走査は空虚ではない (床)', () => {
    expect(files.length).toBeGreaterThanOrEqual(MIN_SCANNED);
  });

  it('台帳の外に、弱める綴りは 1 つも無い (両方向)', () => {
    const found: Record<string, string[]> = {};
    for (const f of files) {
      const hits = hitsIn(codeOf(f, readOriginalSource(f)));
      if (hits.length > 0) found[path.relative(REPO_ROOT, f)] = hits;
    }
    const unexpected = Object.entries(found).filter(([rel, h]) => ALLOWED[rel] !== h.length);
    expect(unexpected, '耐量子の鍵交換を弱める設定です。理由と「群をどう保つか」を ALLOWED に書いてから足すこと').toEqual([]);
    const stale = Object.keys(ALLOWED).filter((rel) => found[rel] === undefined);
    expect(stale, '台帳に在るのに見つからない —— 台帳から消すこと').toEqual([]);
  });
});

describe('針は的に当たり、注記には当たらない (標本)', () => {
  const SAMPLES: readonly string[] = [
    "https.request({ ecdhCurve: 'X25519' })",
    "tls.DEFAULT_ECDH_CURVE = 'prime256v1'",
    "fetch(url, { maxVersion: 'TLSv1.2' })",
    "tls.DEFAULT_MAX_VERSION = 'TLSv1.2'",
    "new https.Agent({ secureProtocol: 'TLSv1_2_method' })",
    "session.defaultSession.setSSLConfig({ maxVersion: 'tls1.2' })",
    "app.commandLine.appendSwitch('disable-features', 'PostQuantumKyber')",
    '"start": "node --tls-max-v1.2 main.js"',
    "app.commandLine.appendSwitch('ssl-version-max', 'tls1.2')",
    "const g = 'X25519MLKEM768'.replace('MLKEM768', '')",
  ];

  it.each(SAMPLES)('当たる: %s', (s) => {
    expect(hitsIn(stripComments(s)).length).toBeGreaterThan(0);
  });

  it('注記の中の言及は数えない', () => {
    const src = "// ecdhCurve を足すと耐量子の群が消える\n/* app.commandLine.appendSwitch('disable-features') */\nconst ok = 1;";
    expect(hitsIn(stripComments(src))).toEqual([]);
    expect(hitsIn(src).length).toBeGreaterThan(0); // 落とす前は当たる (= 落とすことが効いている)
  });

  it('似た綴りの別の語には当たらない (Kybernetes)', () => {
    expect(hitsIn("label: 'Scott (2004) Kybernetes 33(9/10)'")).toEqual([]);
  });
});

describe('★ 既定で X25519MLKEM768 を出す Electron の版を使っている (床)', () => {
  // Chromium 131 から既定の耐量子の群が X25519MLKEM768 (それより前は旧い Kyber 草案)。
  // Electron 34 が Chromium 132 なので、ここを床にする。
  const MIN_ELECTRON_MAJOR = 34;

  it('package.json と lockfile の版がどちらも床以上', () => {
    const pkg = JSON.parse(readOriginalSource(path.join(REPO_ROOT, 'package.json'))) as {
      devDependencies?: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    const spec = pkg.devDependencies?.electron ?? pkg.dependencies?.electron ?? '';
    const lock = JSON.parse(readOriginalSource(path.join(REPO_ROOT, 'package-lock.json'))) as {
      packages: Record<string, { version?: string }>;
    };
    const resolved = lock.packages['node_modules/electron']?.version ?? '';
    const major = (v: string): number => Number(/(\d+)\./.exec(v)?.[1] ?? NaN);
    expect(major(spec)).toBeGreaterThanOrEqual(MIN_ELECTRON_MAJOR);
    expect(major(resolved)).toBeGreaterThanOrEqual(MIN_ELECTRON_MAJOR);
  });
});
