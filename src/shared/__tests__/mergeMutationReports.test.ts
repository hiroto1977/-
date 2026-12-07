/**
 * **週次の全掃引を塊に分けて測り、塊の報告を 1 つへ併合する仕組みが、噛み合っていること。**
 * (2026-09-30 · パス 501e)
 *
 * ## 何が起きていたか
 *
 * 週次の全掃引は全件を 1 つの job で測る形で、**6 時間で cancel された**
 * (2026-09-27 の #172・対象は 304 本・45,547 変異体)。push 側は 501d で対象を行数で塊に
 * 分けて別々の job で測るようにしたので、週次・手動も同じ塊 (`scripts/mutate-changed.cjs
 * --all --chunks`) で測り、塊ごとの報告を `scripts/merge-mutation-reports.cjs` が 1 つの
 * `mutation.json` へ併合する。下流の 4 つの道具 (quality-report / triage / suggest-next-kill /
 * verify-survivors) は 1 つのファイルを前提にするため。
 *
 * ## この検査が留めるもの
 *
 * 1. 併合 script の自己検査が全件通る (23 件・実物の chunker との対照を含む)
 * 2. **併合した報告は quality-report から見て全掃引になり、1 塊欠ければ部分になる**
 *    (併合と生成側が別々に直って食い違う日を作らない)
 * 3. workflow の配線 (`mutate-full` の塊が artifact になり、`merge-full` が同じ接頭辞で集める)
 * 4. `scope` は全件を必ず塊にして出す (空を skip と読んで緑にしない)
 * 5. `run:` に `${{` を置かない (lint:workflow-security と二重に —— 新しい job も)
 * 6. `package.json` の `mutate:merge` は本体が末尾で、workflow が併合 script の自己検査を走らせる
 * 7. **手で選んだ対象だけを測り直す口** (`workflow_dispatch` の `files` → `--files … --chunks`) が、
 *    `push` の差分・全件と混ざらず、値を環境変数で受けて `run:` へ展開しない
 *
 * 不在の主張 (「actions/cache を持たない」「`${{` を置かない」) には、その針が実際に
 * 当たる標本を同じ `it` の中で添える (規約)。
 */
import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { createRequire } from 'node:module';
import { readOriginalSource } from './originalSource';
import { scriptSegments, segmentRunsTheTool } from '../ontology/laws';

const REPO = path.resolve(__dirname, '../../..');
const req = createRequire(__filename);

interface Chunk {
  label: string;
  report: Record<string, unknown>;
}
interface Merged {
  report: (Record<string, unknown> & { config: { mutate: string[] }; files: Record<string, unknown> }) | null;
  fatal: string[];
  partial: string[];
  warnings: string[];
  stats: { files: number; chunks: number };
}

const merge = req(path.join(REPO, 'scripts/merge-mutation-reports.cjs')) as {
  REPORT_KEYS: string[];
  mergeReports: (chunks: Chunk[], opts?: Record<string, unknown>) => Merged;
  selfTest: () => number;
};
const quality = req(path.join(REPO, 'scripts/quality-report.cjs')) as {
  isLiteralPath: (p: unknown) => boolean;
  runMutateOf: (r: unknown) => string[] | null;
  judgeScope: (a: { rows: string[]; runNamed: string[] | null; named: string[] }) => { partial: boolean; notInRun: string[] };
  summarizeReport: (r: unknown, root: string) => { rows: { file: string }[] };
  reportMeasuredMs: (r: unknown, mtime: number) => number;
};
const changed = req(path.join(REPO, 'scripts/mutate-changed.cjs')) as {
  allTargets: () => string[];
  chunksOutput: (t: string[]) => { parts: string[]; json: string };
  filesTargets: (csv: string, mutate?: string[]) => string[];
  MAX_MATRIX_JOBS: number;
};

const YAML = readOriginalSource(path.join(REPO, '.github/workflows/mutation.yml'));
const PKG = JSON.parse(readOriginalSource(path.join(REPO, 'package.json'))) as { scripts: Record<string, string> };

/** 注記の行を落とす (説明文の中の綴りを配線として数えない)。 */
function withoutComments(text: string): string {
  return text
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
}

/** `jobs:` 直下の job (2 字下げの `name:`) ごとの本文。 */
function jobBlocks(text: string): Record<string, string> {
  const body = withoutComments(text);
  const jobs = body.slice(body.indexOf('\njobs:') + 1);
  const out: Record<string, string> = {};
  let cur: string | null = null;
  for (const line of jobs.split('\n').slice(1)) {
    const m = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (m !== null) {
      cur = m[1]!;
      out[cur] = '';
    } else if (cur !== null) {
      out[cur] += `${line}\n`;
    }
  }
  return out;
}

/** すべての `run:` の本文 (1 行の形とブロックの形)。 */
function runBodies(text: string): string[] {
  const lines = withoutComments(text).split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i]!);
    if (m === null) continue;
    const indent = m[1]!.length;
    if (m[2]!.startsWith('|') || m[2]!.startsWith('>')) {
      const block: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const l = lines[j]!;
        if (l.trim() !== '' && l.length - l.trimStart().length <= indent) break;
        block.push(l);
      }
      out.push(block.join('\n'));
    } else {
      out.push(m[2]!);
    }
  }
  return out;
}

const has = (block: string | undefined, needle: string): boolean => (block ?? '').includes(needle);

/** 合成の 1 塊 (1 ファイルに 1 変異体)。 */
function chunk(label: string, files: string[]): Chunk {
  const fs: Record<string, unknown> = {};
  for (const f of files) {
    fs[f] = {
      language: 'typescript',
      source: '',
      mutants: [{ id: '0', mutatorName: 'BlockStatement', replacement: '{}', status: 'Killed', location: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } } }],
    };
  }
  return {
    label,
    report: {
      files: fs,
      schemaVersion: '1.0',
      thresholds: { high: 100, low: 99.9, break: 99.8 },
      testFiles: {},
      projectRoot: '/work',
      config: { mutate: files, timeoutMS: 30000 },
      framework: { name: 'StrykerJS', version: '9.6.1' },
    },
  };
}

/** job の本文を step (6 字下げの `- name:`) ごとに割る。 */
function stepBlocks(jobBody: string): string[] {
  const out: string[] = [];
  let cur: string[] | null = null;
  for (const line of jobBody.split('\n')) {
    if (/^ {6}- /.test(line)) {
      if (cur !== null) out.push(cur.join('\n'));
      cur = [line];
    } else if (cur !== null) {
      cur.push(line);
    }
  }
  if (cur !== null) out.push(cur.join('\n'));
  return out;
}

describe('併合 script (パス 501e)', () => {
  it('★ 併合 script の self-test が全件通る (実物の chunker との対照を含む)', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const out = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(merge.selfTest()).toBe(0);
    } finally {
      log.mockRestore();
      err.mockRestore();
      out.mockRestore();
    }
    expect(merge.REPORT_KEYS).toEqual(['files', 'schemaVersion', 'thresholds', 'testFiles', 'projectRoot', 'config', 'framework']);
  });

  it('★ 併合した報告は quality-report から見て全掃引になり、1 塊欠ければ部分になる', () => {
    const named = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts', 'src/f.ts'];
    const chunks = [chunk('c-0', ['src/a.ts', 'src/b.ts']), chunk('c-1', ['src/c.ts', 'src/d.ts']), chunk('c-2', ['src/e.ts', 'src/f.ts'])];
    const whole = merge.mergeReports(chunks, { expectMutate: named, expectChunks: 3 });
    expect(whole.fatal).toEqual([]);
    expect(whole.partial).toEqual([]);
    const report = whole.report!;
    // 生成側は併合報告の mutate を「比べられる形」と読み、全件を名指ししていたと判定する。
    expect(quality.runMutateOf(report)).toEqual(named);
    const rows = quality.summarizeReport(report, '/repo').rows.map((r) => r.file);
    expect(rows).toEqual(named);
    expect(quality.judgeScope({ rows, runNamed: quality.runMutateOf(report), named }).partial).toBe(false);
    // 1 塊を落とした併合 (手元の試し) は、落とした塊の全ファイルを名指しする部分になる。
    const lost = merge.mergeReports(chunks.slice(1), { expectMutate: named, expectChunks: 3, allowPartial: true }).report!;
    const lostRows = quality.summarizeReport(lost, '/repo').rows.map((r) => r.file);
    const j = quality.judgeScope({ rows: lostRows, runNamed: quality.runMutateOf(lost), named });
    expect(j.partial).toBe(true);
    expect(j.notInRun).toEqual(['src/a.ts', 'src/b.ts']);
    // 併合報告の mutate の判定は quality-report と同じ規則 (写しのパリティ)。
    // 併合が「ファイルのパスの配列ではありません」と断る物と、quality-report が「比べられない形」と
    // 読む物は、同じ標本で必ず一致する。
    const samples = ['src/a.ts', 'src/a.tsx', 'src/**/*.ts', 'src/a.ts:12', '', 'src/{a,b}.ts', 'src/a?.ts', 'src/[a].ts', 'src/!a.ts'];
    const refused: boolean[] = [];
    for (const p of samples) {
      const r = merge.mergeReports([chunk('y', [p])]);
      const byMerge = r.fatal.some((f) => f.includes('ファイルのパスの配列ではありません'));
      expect(byMerge, JSON.stringify(p)).toBe(!quality.isLiteralPath(p));
      refused.push(byMerge);
    }
    // 針が生きている: 断る標本も通す標本も在る。
    expect(refused.filter(Boolean).length).toBeGreaterThanOrEqual(6);
    expect(refused.filter((x) => !x).length).toBeGreaterThanOrEqual(2);
    // 併合報告は自分の時刻を持ち、mtime に頼らない。
    const at = report['mergedAt'];
    expect(typeof at).toBe('string');
    expect(quality.reportMeasuredMs(report, 0)).toBe(Date.parse(at as string));
  });
});

describe('workflow の配線 (パス 501e)', () => {
  const jobs = jobBlocks(YAML);

  it('★ mutate-full と merge-full が同じ接頭辞の artifact でつながる', () => {
    expect(Object.keys(jobs)).toEqual(['scope', 'mutate-full', 'merge-full', 'mutate-some']);
    const full = jobs['mutate-full']!;
    const mergeJob = jobs['merge-full']!;
    expect(has(full, 'chunk: ${{ fromJson(needs.scope.outputs.chunks) }}')).toBe(true);
    for (const needle of ['fail-fast: false', 'max-parallel:', 'rm -f .stryker-incremental.json', '--mutate "$TARGETS"', '--dryRunTimeoutMinutes']) {
      expect(has(full, needle), needle).toBe(true);
    }
    // 不在の主張には標本を添える: 針は実際にその綴りへ当たる (cache を使う job を作ればこの検査が鳴る)。
    expect(has('      - uses: actions/cache@v4\n', 'actions/cache')).toBe(true);
    expect(has(full, 'actions/cache')).toBe(false);
    const prefix = 'mutation-report-full-chunk-';
    expect(has(full, `name: ${prefix}\${{ strategy.job-index }}`)).toBe(true);
    expect(has(mergeJob, `pattern: ${prefix}*`)).toBe(true);
    // Re-run failed jobs で同名の artifact があっても落ちない。
    expect(has(full, 'overwrite: true')).toBe(true);
    expect(has(mergeJob, 'overwrite: true')).toBe(true);
    // merge-full は塊が全部終わってから (失敗した塊があっても) 走り、環境変数で結果と数を受ける。
    expect(has(mergeJob, 'needs: [scope, mutate-full]')).toBe(true);
    expect(has(mergeJob, '!cancelled()')).toBe(true);
    expect(has(mergeJob, 'CHUNKS_RESULT: ${{ needs.mutate-full.result }}')).toBe(true);
    expect(has(mergeJob, 'EXPECTED_CHUNKS: ${{ needs.scope.outputs.count }}')).toBe(true);
    // 併合後の upload 名は下流 (quality-report の文書・手順) が読む `mutation-report`。
    expect(has(mergeJob, '          name: mutation-report\n')).toBe(true);
    expect(has(mergeJob, '--self-test')).toBe(true);
    expect(has(mergeJob, '--out reports/mutation/mutation.json')).toBe(true);
    expect(has(mergeJob, '--expect-chunks')).toBe(true);
    // 併合は Node の組み込みしか読まないので npm ci は要らない (無駄に依存を入れない)。
    expect(has('        run: npm ci\n', 'npm ci')).toBe(true);
    expect(has(mergeJob, 'npm ci')).toBe(false);
    // push 側は 501d のまま (塊の artifact は別の名前・週次の塊と混ざらない)。
    expect(has(jobs['mutate-some'], 'name: mutation-report-chunk-${{ strategy.job-index }}')).toBe(true);
  });

  it('★ scope は全件を必ず塊にして出す (空を skip と読んで緑にしない)', () => {
    const scope = jobs['scope']!;
    const runs = runBodies(YAML).filter((b) => b.includes('EVENT_NAME'));
    expect(runs.length).toBe(1);
    const body = runs[0]!;
    expect(body.split('--all --chunks').length - 1).toBe(1);
    expect(body).toContain('mode=skip');
    // skip の枝にだけ ["none"] を置く (測る mode に読めない値を残さない)。
    const skip = body.slice(body.indexOf('elif [ -z "$CHUNKS" ]'), body.indexOf('exit 0'));
    expect(skip).toContain('mode=skip');
    expect(skip).toContain('chunks=["none"]');
    expect(body.split('chunks=["none"]').length - 1).toBe(1);
    expect(body.split('mode=skip').length - 1).toBe(1);
    expect(body).toContain('count=');
    expect(has(scope, 'count: ${{ steps.scope.outputs.count }}')).toBe(true);
    expect(has(scope, 'node scripts/mutate-changed.cjs --self-test')).toBe(true);
  });

  it('★ 手で選んだ対象 (workflow_dispatch の files) は push・全件と混ざらず、環境変数で受ける', () => {
    const on = withoutComments(YAML).slice(0, withoutComments(YAML).indexOf('\npermissions:'));
    // 入力は文字列で、既定は空 (空なら全件へ倒れる)。
    const dispatch = on.slice(on.indexOf('workflow_dispatch:'), on.indexOf('  push:'));
    expect(dispatch).toContain('inputs:');
    expect(dispatch).toContain('files:');
    expect(dispatch).toContain('required: false');
    expect(dispatch).toContain("default: ''");
    expect(dispatch).toContain('type: string');

    const runs = runBodies(YAML).filter((b) => b.includes('EVENT_NAME'));
    expect(runs.length).toBe(1);
    const body = runs[0]!;
    // 値は環境変数で受け (`${{` を run へ展開しない)、`--files` は 1 か所だけ・引用符つき。
    expect(has(jobs['scope'], 'INPUT_FILES: ${{ inputs.files }}')).toBe(true);
    expect(body.split('--files "$INPUT_FILES" --chunks').length - 1).toBe(1);
    expect(body.split('--files').length - 1).toBe(1);
    // 手選びの枝は dispatch のときだけ・入力が空でないときだけ (空は全件へ)。
    expect(body).toContain('elif [ "$EVENT_NAME" = "workflow_dispatch" ] && [ -n "$INPUT_FILES" ]; then');
    // 枝の順序: push → 手選び → それ以外 (全件)。手選びが全件の後ろへ回ると効かない。
    const iPush = body.indexOf('if [ "$EVENT_NAME" = "push" ]');
    const iPick = body.indexOf('--files "$INPUT_FILES"');
    const iAll = body.indexOf('CHUNKS="ALL"');
    expect(iPush).toBeGreaterThanOrEqual(0);
    expect(iPick).toBeGreaterThan(iPush);
    expect(iAll).toBeGreaterThan(iPick);
    // 手選びは全件ではないので mode は some のまま (MODE=all へ触るのは全件の枝だけ)。
    expect(body.split('MODE=all').length - 1).toBe(1);
    expect(body.indexOf('MODE=all')).toBeGreaterThan(iAll);
    // 測るのは push と同じ mutate-some で、塊の artifact 名は週次と別 (混ざらない)。
    expect(has(jobs['mutate-some'], "if: needs.scope.outputs.mode == 'some'")).toBe(true);
    expect(has(jobs['mutate-some'], 'name: mutation-report-chunk-${{ strategy.job-index }}')).toBe(true);
    // 針が実際に当たる標本: 手選びの枝を持たない旧い本文では鳴る。
    const legacy = 'if [ "$EVENT_NAME" = "push" ]; then\n  X\nelse\n  CHUNKS="ALL"\nfi\n';
    expect(legacy.includes('--files')).toBe(false);
    expect(body.includes('--files')).toBe(true);
  });

  it('★ mutate-some も塊の上限時間・初回検査の待ち・心拍を持つ (mutate-full と同じ理由)', () => {
    const some = jobs['mutate-some']!;
    // 上限時間は固定値ではなく塊の値 (通常 240 分・重い塊だけ 360 分 ——
    // 2026-12-07、checker.ts の塊が 240 分で cancel され続けた切り分け)。
    // 値そのものは chunker の self-test が留める。
    expect(has(some, 'timeout-minutes: ${{ matrix.chunk.timeout }}')).toBe(true);
    expect(has(jobs['mutate-full']!, 'timeout-minutes: ${{ matrix.chunk.timeout }}')).toBe(true);
    expect(has(some, 'TARGETS: ${{ matrix.chunk.targets }}')).toBe(true);
    expect(has(jobs['mutate-full']!, 'TARGETS: ${{ matrix.chunk.targets }}')).toBe(true);
    expect(has(some, '--dryRunTimeoutMinutes 40')).toBe(true);
    expect(has(some, '--reporters clear-text,json,progress-append-only')).toBe(true);
    // json は報告の artifact と triage が読むので外さない。
    expect(has(some, 'reports/mutation/mutation.json')).toBe(true);
    // incremental は使わない (古い結果が偽の生存を作る)。
    expect(has(some, 'rm -f .stryker-incremental.json')).toBe(true);
    expect(has(some, 'actions/cache')).toBe(false);
  });

  /*
   * `vitest.config.ts` は `retry: process.env.CI ? 2 : 0` で、GitHub は `CI=true` を渡す。
   * 変異検査の step が `CI` を空にしないと、**最初の 1 回で状態を消費する検査は変異体の下でも
   * 2 回目に通り、殺したはずの変異体が生存に見える** (実測 #173: `store.ts` の 2 件)。
   * 手元 (retry 0) と GitHub の答えを揃える。他の step は触らない (対照)。
   */
  it('★ Stryker を走らせる step だけが検査の retry を切る (CI を空にする · パス 501)', () => {
    const cfg = readOriginalSource(path.join(REPO, 'vitest.config.ts'));
    // 前提: retry は `CI` で決まる (この前提が変われば、この検査の理由も変わる)。
    expect(cfg).toMatch(/retry:\s*process\.env\.CI\s*\?\s*2\s*:\s*0/);
    const stryker = (['mutate-full', 'mutate-some'] as const).map((name) => {
      const steps = stepBlocks(jobs[name]!).filter((b) => b.includes('npx stryker run'));
      expect(steps.length, `${name} の Stryker step`).toBe(1);
      return steps[0]!;
    });
    for (const step of stryker) expect(step).toMatch(/^ {10}CI: ''\s*$/m);
    // 対照: それ以外の step は `CI` を触らない (job 全体の環境を変えない)。
    const others = (['scope', 'mutate-full', 'mutate-some', 'merge-full'] as const)
      .flatMap((name) => stepBlocks(jobs[name]!))
      .filter((b) => !b.includes('npx stryker run'));
    expect(others.length).toBeGreaterThanOrEqual(10);
    expect(others.filter((b) => /^\s+CI:/m.test(b))).toEqual([]);
    // 針が実際に当たる標本: 空の CI を持つ step と持たない step。
    const sample = '      - name: a\n        env:\n          CI: \'\'\n      - name: b\n        run: echo\n';
    expect(stepBlocks(sample).filter((b) => /^ {10}CI: ''\s*$/m.test(b))).toHaveLength(1);
    expect(stepBlocks(sample)).toHaveLength(2);
  });

  it('★ 全ジョブの run: に ${{ を置かない (新しい job も lint:workflow-security と二重に)', () => {
    const bodies = runBodies(YAML);
    expect(bodies.length).toBeGreaterThanOrEqual(8);
    // 針が実際に当たる標本: 埋め込みを持つ run と持たない run。
    const sample = 'jobs:\n  a:\n    steps:\n      - run: echo ${{ github.ref }}\n      - run: |\n          echo ok\n          echo ${{ matrix.chunk }}\n      - run: echo plain\n';
    const found = runBodies(sample).filter((b) => b.includes('${{'));
    expect(found.length).toBe(2);
    expect(runBodies(sample).length).toBe(3);
    expect(bodies.filter((b) => b.includes('${{'))).toEqual([]);
  });
});

describe('手で選んだ対象 (--files · パス 501)', () => {
  it('★ mutate の名前だけを受け、並べ替え・重複除去して、塊に過不足なく分ける', () => {
    const all = changed.allTargets();
    const picked = [all[5]!, all[1]!, all[5]!, all[100]!, all[200]!];
    const got = changed.filesTargets(` ${picked.join(' , ')} ,`);
    expect(got).toEqual([...new Set(picked)].sort());
    expect(got.length).toBe(4);
    const parts = changed.chunksOutput(got).parts;
    const seen = parts.flatMap((p) => p.split(','));
    expect([...seen].sort()).toEqual(got);
    expect(new Set(seen).size).toBe(seen.length);
    // 全件を手選びしても、全件の塊と同じ分け方になる (手選びだけ別の分け方にならない)。
    expect(changed.chunksOutput(changed.filesTargets(all.join(','))).parts).toEqual(changed.chunksOutput(all).parts);
  });

  it('★ mutate に無い名前と空の一覧は黙って捨てずに落ちる (打ち間違いを「測ったつもり」にしない)', () => {
    const all = changed.allTargets();
    expect(() => changed.filesTargets('src/not/on/the/list.ts')).toThrow(
      new Error('--files に、stryker.config.json の mutate に無い名前が 1 件あります: "src/not/on/the/list.ts"'),
    );
    // 一部だけ誤っていても、全体を落とす (正しい分だけ測って誤りを飲まない)。
    expect(() => changed.filesTargets(`${all[0]!},src/typo.ts`)).toThrow(
      new Error('--files に、stryker.config.json の mutate に無い名前が 1 件あります: "src/typo.ts"'),
    );
    expect(() => changed.filesTargets(' , ')).toThrow(new Error('--files の一覧が空です — 測る対象を 1 つ以上書いてください'));
    expect(() => changed.filesTargets('')).toThrow(new Error('--files の一覧が空です — 測る対象を 1 つ以上書いてください'));
    // 針が生きている: 名前の照合は完全一致 (接頭辞・大小・前後の飾りでは通らない)。
    const one = all[0]!;
    expect(() => changed.filesTargets(one.toUpperCase())).toThrow();
    expect(() => changed.filesTargets(one.slice(0, -1))).toThrow();
    expect(changed.filesTargets(one)).toEqual([one]);
  });

  it('★ 注入用の合成 mutate でも同じ規則 (引数の mutate を読む・実物の設定に依らない)', () => {
    expect(changed.filesTargets('src/b.ts,src/a.ts', ['src/a.ts', 'src/b.ts'])).toEqual(['src/a.ts', 'src/b.ts']);
    expect(() => changed.filesTargets('src/c.ts', ['src/a.ts', 'src/b.ts'])).toThrow(
      new Error('--files に、stryker.config.json の mutate に無い名前が 1 件あります: "src/c.ts"'),
    );
  });
});

describe('道具の入口 (パス 501e)', () => {
  it('★ mutate:merge は本体が末尾で、workflow が自己検査を走らせ、chunker と併合が過不足なく噛み合う', () => {
    const segs = scriptSegments(PKG.scripts['mutate:merge'] ?? '');
    expect(segs.length).toBe(2);
    // npm は `--` のあとの引数を末尾の命令へ足す —— 自己検査が先・本体が末尾。
    expect(segmentRunsTheTool(segs[0]!)).toBe(false);
    expect(segmentRunsTheTool(segs[1]!)).toBe(true);
    expect(segs[1]).toContain('scripts/merge-mutation-reports.cjs');
    expect(PKG.scripts['mutate']).toBe('stryker run');
    expect(withoutComments(YAML)).toContain('node scripts/merge-mutation-reports.cjs --self-test');
    // 外側の証人: config の mutate を独立に読み直し、chunker の塊が過不足なく覆うこと。
    const cfg = JSON.parse(readOriginalSource(path.join(REPO, 'stryker.config.json'))) as { mutate: string[] };
    const want = [...cfg.mutate].sort();
    expect(changed.allTargets()).toEqual(want);
    const parts = changed.chunksOutput(want).parts;
    const seen = parts.flatMap((p) => p.split(','));
    expect([...seen].sort()).toEqual(want);
    expect(new Set(seen).size).toBe(seen.length);
    expect(parts.length).toBeLessThanOrEqual(changed.MAX_MATRIX_JOBS);
  });
});
