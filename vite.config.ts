import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig, parseAst, transformWithEsbuild, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import renderer from 'vite-plugin-electron-renderer';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const electronOutDir = path.resolve(projectRoot, 'dist-electron');

// Sourcemaps embed full TypeScript source. Useful in dev (stack traces
// point at .ts lines), but in a packaged build they ship the entire
// privileged main-process source to every end user — which lowers the
// bar for finding bugs in token storage, OAuth, IPC handlers. Gate on
// production mode.
const isDev = process.env.NODE_ENV !== 'production' && process.env.VITE_DEV !== '0';

// Build-time startup optimization for the academic-knowledge dataset.
//
// `data/academicKnowledge.ts` holds ~4,100 verified concepts (~8.7 MB) as a
// plain TS array literal — the single largest module in the renderer bundle.
// Shipping it as a JS literal forces V8 to fully parse + construct the array
// eagerly at load: ~600 ms of main-thread time (measured), which is what the
// browser standalone spends on the loading screen before first paint. V8
// parses an equivalent JSON string ~50x faster (~11 ms), and it is smaller.
//
// This plugin rewrites *only the bundled output* of that module to
// `JSON.parse('…')`. The source .ts is never touched, so the append pipeline,
// the vitest suite (which imports the source) and the docs keep operating on it
// unchanged. It is best-effort: any hiccup falls back to the normal literal so
// the build can never be broken by the optimization. Build-only (dev keeps the
// literal for fast HMR).
function academicJsonParse(): Plugin {
  const { assertPureDataModule } = createRequire(import.meta.url)('./scripts/lib/pure-data-module.cjs') as {
    assertPureDataModule: (code: string, opts: { exportName: string; label?: string }) => void;
  };
  const TARGET = /[/\\]academicKnowledge\.ts$/;
  // 経済史のコーパス。読むのは AI アシスタントの文脈 (`assistantContext.ts`) だけで、画面には出ない。
  const ECON_TARGET = /[/\\]economicHistoryKnowledge\.ts$/;
  // U+2028 / U+2029 are illegal un-escaped in JS string literals on older
  // engines; built from an ASCII string to avoid embedding the raw chars here.
  const LINE_SEPARATORS = new RegExp('[\\u2028\\u2029]', 'g');
  return {
    name: 'academic-json-parse',
    enforce: 'pre',
    apply: 'build',
    async transform(code, id) {
      // LITE ビルドは経済史のコーパス (約 22 万バイト) も空にする (2026-12-10)。
      // 軽量版の上限 (4,000,000 B) まで残り約 3 万バイトになり、次の機能を載せられなくなったため。
      // 空にするのは `ECONOMIC_HISTORY` だけ —— 他の export を読む物が増えたら、LITE のビルドが
      // 「export が無い」で落ちる (黙って空の値を渡さない)。フル版は実ソースのまま。
      if (ECON_TARGET.test(id)) {
        if (process.env.SERVICE_HUB_LITE !== '1') return null;
        this.warn('LITE build: economic-history corpus stripped (ECONOMIC_HISTORY = [])');
        return { code: 'export const ECONOMIC_HISTORY = [];\n', map: null };
      }
      if (!TARGET.test(id)) return null;
      // LITE ビルド (SERVICE_HUB_LITE=1): 学術コーパス (~8.2MB) を空にして
      // モバイル回線・WebView でも開けるサイズ (~2MB) の standalone を作る。
      // 型は tsc が実ソースで検査済みなので、ランタイム export のみ空にする。
      // コンプラ/補助金/相談窓口の各ナレッジはそのまま搭載される (経済史は上の分岐で空にする)。
      if (process.env.SERVICE_HUB_LITE === '1') {
        this.warn('LITE build: academic corpus stripped (VERIFIED_CONCEPTS = [])');
        return { code: 'export const VERIFIED_CONCEPTS = [];\n', map: null };
      }
      // threat: T-088 —— 次の `vm` は隔離ではない (ホスト側の `exports` の constructor.constructor で
      // `process` に届く・実測) ので、**実行する前に**「型宣言 + リテラルだけの 1 文」であることを構文木で確かめる。
      // `try` の外に置く: 通らなければビルドを落とす (黙って実行せず、黙って通常のリテラルへも倒さない)。
      try {
        assertPureDataModule(code, { exportName: 'VERIFIED_CONCEPTS', label: 'academicKnowledge.ts' });
      } catch (err) {
        this.error((err as Error).message);
      }
      try {
        const { code: cjs } = await transformWithEsbuild(code, id, {
          loader: 'ts',
          format: 'cjs',
        });
        const mod = { exports: {} as Record<string, unknown> };
        vm.runInNewContext(cjs, { module: mod, exports: mod.exports }, { timeout: 60000 });
        const concepts = mod.exports.VERIFIED_CONCEPTS;
        if (!Array.isArray(concepts) || concepts.length === 0) return null;
        const json = JSON.stringify(concepts);
        // Embed the JSON inside a SINGLE-quoted JS string literal: JSON uses
        // double quotes everywhere, so single-quoting leaves all of them
        // un-escaped — only backslashes, single quotes and the two line
        // separators need escaping. (Wrapping with JSON.stringify(json) would
        // escape ~100k structural quotes and bloat the bundle instead.)
        const esc = json
          .replace(/\\/g, '\\\\')
          .replace(/'/g, "\\'")
          .replace(LINE_SEPARATORS, (c) => '\\u' + c.charCodeAt(0).toString(16));
        this.warn(
          `inlined ${concepts.length} concepts as JSON.parse (${(json.length / 1e6).toFixed(2)} MB)`,
        );
        // lazyJsonArray でラップして、**最初に触られるまで parse しない**。
        // 直接 JSON.parse を書くとモジュール評価時 (= アプリ起動時) に走ってしまい、
        // 学術データを使わない利用者まで 8MB のパースと数万オブジェクト生成を負担する。
        // 実測 (chromium・スマホ幅・中央値): JS ヒープ 41.5MB → 33.6MB、
        // DOMContentLoaded 637ms → 345ms。振る舞いは
        // src/renderer/data/__tests__/lazyJsonArray.test.ts で固定し、
        // 回帰は `npm run perf` (起動時の巨大 JSON.parse を検出) で防ぐ。
        return {
          code:
            `import { lazyJsonArray } from './lazyJsonArray';\n` +
            `export const VERIFIED_CONCEPTS = /*#__PURE__*/ lazyJsonArray('${esc}');\n`,
          map: null,
        };
      } catch (err) {
        this.warn(`skipped (${(err as Error).message}); falling back to literal`);
        return null;
      }
    },
  };
}

// 部品を組む呼び出しを短くする (2026-12-16 · 軽量版が上限 4,000,000 B まで残り約 59 KB になったので測った)。
//
// `react/jsx-runtime` は CommonJS の配布物なので、束ねた後の呼び出しは名前空間のメンバを引く形になり、
// 1 か所あたり 8〜9 バイト余計に掛かる (軽量版に 8,257 か所)。束ねるときだけ、画面のコードからの
// `react/jsx-runtime` を `src/renderer/jsxRuntimeDirect.ts` (同じ 3 つを名前つきの束縛で出し直す) へ向ける。
// 向け直すのは綴りがちょうど `react/jsx-runtime` の取り込みだけで、出し直すファイル自身からの取り込みは本物へ通す。
function directJsxRuntime(): Plugin {
  const direct = path.resolve(projectRoot, 'src/renderer/jsxRuntimeDirect.ts');
  return {
    name: 'direct-jsx-runtime',
    apply: 'build',
    enforce: 'pre',
    resolveId(source: string, importer: string | undefined) {
      if (source !== 'react/jsx-runtime' || importer === undefined) return null;
      if (path.resolve(importer.split('?')[0] ?? importer) === direct) return null;
      return direct;
    },
  };
}

// 同じ見た目の指定 (`style={{ … }}`) が軽量版に 57 KB 分くり返されていたので、束ねた後に 1 つへまとめる (2026-12-25)。
// 値がすべて決まっている物だけを、構文木で選ぶ (中身と限界は `scripts/lib/hoist-styles.cjs`)。
function hoistFixedStyles(): Plugin {
  const { hoistStyles } = createRequire(import.meta.url)('./scripts/lib/hoist-styles.cjs') as {
    hoistStyles: (code: string, parse: (code: string) => unknown) => { code: string; styles: number; uses: number };
  };
  return {
    name: 'hoist-fixed-styles',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        const before = chunk.code.length;
        const done = hoistStyles(chunk.code, (code) => parseAst(code));
        chunk.code = done.code;
        this.warn(`${chunk.fileName}: 同じ style ${done.uses} か所を ${done.styles} 個にまとめました (${before - done.code.length} 字減)`);
      }
    },
  };
}

// Vite HMR は 5173 へ WebSocket を張るので、開発時だけ CSP にその origin が要る。
// index.html には**書かない** — Electron 版はあの meta をそのまま同梱するので、
// 書いておくと製品版のレンダラが 5173 を握るローカルプロセスへ通信できてしまう
// (画面遷移側は main.ts の allowNavigation が既に isDev で閉じている)。
// 「製品で消す」ではなく「開発で足す」向きにしてあるのは、処理が壊れたときに
// 壊れるのが製品の防御ではなく開発時の HMR になるようにするため。
function devCspOrigins(): Plugin {
  const req = createRequire(import.meta.url);
  const { addDevOriginsToCsp } = req('./scripts/dev-csp.cjs') as {
    addDevOriginsToCsp: (html: string) => string;
  };
  return {
    name: 'dev-csp-origins',
    apply: 'serve',
    transformIndexHtml(html: string) {
      return addDevOriginsToCsp(html);
    },
  };
}

export default defineConfig({
  root: 'src/renderer',
  plugins: [
    academicJsonParse(),
    directJsxRuntime(),
    hoistFixedStyles(),
    devCspOrigins(),
    react(),
    electron([
      {
        entry: path.resolve(projectRoot, 'src/main/main.ts'),
        vite: {
          build: {
            outDir: electronOutDir,
            sourcemap: isDev,
            emptyOutDir: false,
          },
          // threat: T-072 —— main / preload の束ねは**別の vite 設定**で走るので、ここにも同じ固定が要る
          // (下の renderer 側だけに置いた 1 度目は、電子側の束ねが postcss.config.cjs を読んで印を刷った · 実測)。
          css: { postcss: {} },
        },
      },
      {
        entry: path.resolve(projectRoot, 'src/preload/preload.ts'),
        onstart(options) {
          options.reload();
        },
        vite: {
          build: {
            outDir: electronOutDir,
            sourcemap: isDev ? 'inline' : false,
            emptyOutDir: false,
          },
          css: { postcss: {} }, // threat: T-072 (上と同じ)
        },
      },
    ]),
    renderer(),
  ],
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
  },
  // threat: T-072 —— PostCSS の設定は**ここで空に固定**する (2026-10-15 · パス 523)。
  // オブジェクトを渡すと vite は `postcss.config.{js,cjs,mjs,ts}` / `.postcssrc*` /
  // `package.json#postcss` を**探さない** (postcss-load-config の探索が走らない)。探す形のままだと、
  // 直下に `postcss.config.cjs` を 1 本置くだけで `vite build` (= release.yml の署名鍵を持つ
  // Build ステップ・pages.yml・ci.yml) がそれを require して走らせる (実測: 印が 1 度刷られ exit 0)。
  // `vite.config.ts` は鎖と CODEOWNERS の保護対象だが、PostCSS の設定ファイルはどの門も見ていなかった。
  // 設定ファイルが 1 本も無いことは gateScriptsPinned.test.ts が留める。
  css: { postcss: {} },
  server: {
    port: 5173,
  },
});
