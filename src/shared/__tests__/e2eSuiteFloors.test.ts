/**
 * e2eSuiteFloors — 実機 E2E (`scripts/e2e/core.cjs`) の **suite ごとの床**の形を留める。
 *
 * ## なぜ (2026-09-17 · パス 303)
 *
 * e2e の床は「合計 0 件なら落とす」だけだった。suite の中の `ok()` は `for` の中や
 * `if (frame) { … }` の中に在るので、対象の一覧が空になる・分岐が閉じるだけで
 * **その suite の検査が黙って減り、合計は緑のまま**になる。2026-09-05 の
 * 「知らない suite 名で 0 件走って PASSED」の 1 段下の同じ穴。
 *
 * 床そのものは実機でしか効かない (ブラウザが要る)。ここで留めるのは**表の形**:
 * 36 suite が全部載っている・床は 1 以上で実測以下 (実測より大きい床は
 * 「必ず落ちる検査」になり、誰かが床を消す)・名前の一覧は表から導く・
 * 合計の床は suite の床の和を下回らない側に置かない (合計だけが緩い形にしない)。
 */
import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { readOriginalSource } from './originalSource';
import { stripComments } from './stripNonCode';

const REPO_ROOT = path.resolve(__dirname, '../../..');
/** 原文 (表の `// 実測 N` はコメントなので、表の読み取りだけはこちら)。 */
const src = readOriginalSource(path.join(REPO_ROOT, 'scripts/e2e/core.cjs'));
/**
 * 構造の主張 (一覧を表から導く・ループ・合計の床) はコメントを落とした原文に当てる ——
 * `// const SUITES = SUITE_TABLE.map(…)` という**言及**で満たされないように
 * (パス 297 / 298 / 302 の家系。最初の版は原文のままだった)。
 *
 * ★ **2026-09-25 (パス 463) まで、これは `scripts/shared-judgement-census.cjs` の
 * 手書きの字句解析器を `createRequire` で借りていた** —— つまり**3 つ目の実装**で、
 * `stripNonCodeParity` の台帳 (走査の針は `function stripNonCode(`) にも
 * `commentStripperCensus` の針 (正規表現の綴り) にも映らなかった。
 * 共有の 1 つへ寄せた。
 */
const code = stripComments(src);

/**
 * 表の 1 行: `['name', fn, 実測]` (2026-09-20 · パス 346 から **3 列**)。
 *
 * それまでは `['name', fn, 床], // 実測 N` の **4 つの数を 2 か所に手書き**で
 * 持っていた。全 suite を回して突き合わせたら 3 つの文がずれていた:
 *
 * ```
 *   suite            表の注記  実物  床   床/実物
 *   paperAccount           10    13    8    62%   ← 5 件減っても鳴らない
 *   theme                  14    14   10    71%   ← 規則どおりなら 11
 *   (他 30 suite は注記も床も正確だった)
 *
 *   MIN_TOTAL_CHECKS 384  = 注記合計 452 の 85.0%   ← 数そのものは正しい
 *   core.cjs「実測 (合計 395 件) の 85%」            ← 根拠の数が二重に偽
 *   CLAUDE.md「床 377 … → 381 = 実測 449 の 85%」    ← 両方とも古い
 * ```
 *
 * **数は保たれていたのに、その数が何の 85% なのかを述べた文だけが古びていた。**
 * この検査は `sumMeasured` を 452 に留めていたが、**それは表の注記の合計**であって
 * 実物ではない —— ブラウザを起こさないと実物は数えられないので、ここでは分からない。
 * だから実物とのずれは runner 自身が走り終えたあとに印字する。
 */
const ROW = /^\s*\['(\w+)', (\w+), (\d+)\],$/gm;
/** 床 = 実測の 85% (切り捨て・最低 1)。**規則は core.cjs の `floorOf` と同じ 1 つ。** */
const floorOf = (measured: number): number => Math.max(1, Math.floor(measured * 0.85));
const rows = [...src.matchAll(ROW)].map((m) => ({
  name: m[1]!,
  fn: m[2]!,
  measured: Number(m[3]),
  floor: floorOf(Number(m[3])),
}));

describe('e2e の suite ごとの床 (パス 303 · 346)', () => {
  it('針の標本 — 表の行に当たり、呼び出し行には当たらない', () => {
    expect("    ['tablet', tabletSuite, 2],").toMatch(new RegExp(ROW.source, 'm'));
    expect("  if (run('tablet')) await tabletSuite(browser);").not.toMatch(new RegExp(ROW.source, 'm'));
    // 旧い 4 列の形はもう当たらない (列を戻したら rows が空になり、下の床が鳴る)。
    expect("    ['tablet', tabletSuite, 1], // 実測 2").not.toMatch(new RegExp(ROW.source, 'm'));
  });

  it('★ 床は手書きではなく導出 (数を 2 か所に書かない)', () => {
    expect(code).toContain('const floorOf = (measured) => Math.max(1, Math.floor(measured * 0.85));');
    expect(code).toContain('const floor = floorOf(measured);');
    // 4 列の表・`// 実測 N` の注記・直書きの合計の床は、どれも戻っていない。
    const fourColumns = /\['\w+', \w+, \d+, \d+\]/;
    const noteColumn = /\], \/\/ 実測 \d+/;
    const literalTotal = /const MIN_TOTAL_CHECKS = \d+;/;
    expect(fourColumns.test("['desktop', desktopSuite, 51, 60]")).toBe(true); // 針の標本
    expect(noteColumn.test("    ['desktop', desktopSuite, 51], // 実測 60")).toBe(true);
    expect(literalTotal.test('  const MIN_TOTAL_CHECKS = 384;')).toBe(true);
    expect(code).not.toMatch(fourColumns);
    expect(src).not.toMatch(noteColumn);
    expect(code).not.toMatch(literalTotal);
  });

  it('★ 2026-09-20 に緩んでいた 2 つが、導出で規則どおりに戻る', () => {
    const by = new Map(rows.map((r) => [r.name, r]));
    // paperAccount は注記 10 / 実物 13 で、旧い床 8 は実物の 62% だった。
    expect(by.get('paperAccount')?.measured).toBe(13);
    expect(by.get('paperAccount')?.floor).toBe(11);
    expect(8 / 13).toBeLessThan(0.85); // 旧い床が規則を割っていたことの標本
    // theme は注記 14 に対し床 10 (71%) だった。
    expect(by.get('theme')?.measured).toBe(14);
    expect(by.get('theme')?.floor).toBe(11);
  });

  it('★ 表の実測値が実物とずれたら runner が言う (落とさずに印字する)', () => {
    expect(code).toContain('if (ran !== measured) stale.push(');
    expect(src).toContain('SUITE_TABLE の実測値が古い suite が');
    // 落とす側ではないことを同じ検査で留める (失敗に積んでいない)。
    const staleFails = /stale\.length > 0[\s\S]{0,160}?failures\.push/;
    expect(staleFails.test('if (stale.length > 0) { failures.push("x"); }')).toBe(true); // 針の標本
    expect(code).not.toMatch(staleFails);
  });

  it('★ 42 suite が全部載っている (名前は一意)', () => {
    expect(rows.length).toBe(42);
    expect(new Set(rows.map((r) => r.name)).size).toBe(42);
    for (const r of rows) expect(r.fn, r.name).toMatch(/Suite$/);
  });

  it('★ 床は 1 以上で実測以下 (実測より大きい床は「必ず落ちる検査」になる)', () => {
    for (const r of rows) {
      expect(r.floor, r.name).toBeGreaterThanOrEqual(1);
      expect(r.floor, r.name).toBeLessThanOrEqual(r.measured);
    }
  });

  it('★ 名前の一覧は表から導く (表に無い suite は呼べない) —— コメントの言及では満たされない', () => {
    expect(code).toMatch(/const SUITES = SUITE_TABLE\.map\(\(\[name\]\) => name\);/);
    expect(code).toMatch(/for \(const \[name, suite, measured\] of SUITE_TABLE\)/);
    // 針の標本: 言及だけの形は落ちる
    expect(stripComments('// const SUITES = SUITE_TABLE.map(([name]) => name);\nconst SUITES = [\'desktop\'];')).not.toMatch(
      /const SUITES = SUITE_TABLE\.map/,
    );
  });

  it('★ 合計の床は suite の床の和より緩くない (導出値で確かめる)', () => {
    expect(code).toMatch(/const MIN_TOTAL_CHECKS = floorOf\(SUITE_TABLE\.reduce\(/);
    const total = floorOf(rows.reduce((a, r) => a + r.measured, 0));
    const sumFloors = rows.reduce((a, r) => a + r.floor, 0);
    const sumMeasured = rows.reduce((a, r) => a + r.measured, 0);
    expect(total).toBeGreaterThanOrEqual(sumFloors);
    expect(total).toBeLessThanOrEqual(sumMeasured);
    // 実測の合計は 2026-09-17 の 395 (FULL / LITE とも) + 2026-09-18 (パス 317) の theme suite 12 + パス 318 の 2
    // + 2026-09-19 (パス 322) の shell suite 27 = 436 + パス 323 の kessanTax +7 (1 点 1 枚・cascade・PDF のページ数と縮めた対照) = 443
    // + パス 328 の kessanTax +1 (まとめてに決算公告の要旨が入らない) = 444
    // + パス 329 の kessanTax +5 (参考の別紙・法定は 4 枚のまま・出所・突き合わせ) = 449
    // + 2026-09-20 (パス 335) の teamRadar +3 (見本が端末の編集内容を上書きしない・
    //   注記が「残した物を残した」と言う・下書きが在るのに「見本を表示しています」と言わない) = 452
    // + 2026-09-20 (パス 346) に paperAccount の注記 10 が**実物 13 と 3 件ずれていた**のを
    //   実測で直した = 455 (今日の `e2e` / `e2e:lite` の実測とも一致する)
    // + 2026-09-26 (パス 482) の best3 suite 9 (選ぶ → 回数を名乗る → 送る → 鍵が無いときの
    //   断り・見出しが 1 度だけで質問を名乗る・進み具合と上部バーの印が消える) = 464
    // + 2026-09-26 の design suite 32 (既定は「すっきり」・1280px で サイドバー | チャット | 画面 が
    //   座標で横に並ぶ・列から送る・畳む/戻す・窓の幅に追随・「かわいい」へ切り替えると地と形と
    //   theme-color が変わり列が 🤖 に戻る・解錠の前から効く・4 枚の表の特異性と順序・スマホのシート) = 496
    // + 2026-09-27 (パス 493q) の desktop +2 (制度判定の年齢に「66歳」を打つと判定を断り
    //   「年齢が未入力」と言わない・直すと判定が戻る) = 498
    // + 2026-09-27 (パス 499) の crossTabData suite 11 (2 枚のタブ —— A が足した銘柄・直した評価額・
    //   記録した売上が、開いたままの B に届く・B の古い欄の保存は書かずに断り入力を残す・もう一度押せば上書き・
    //   B が同じ行の錠を持つ間は A の保存がその錠を待ち、放すと届く) = 509
    // + 2026-09-28 (パス 500) の latestForm suite 14 (最新の 1 件を採用する欄 —— 開き直すたびに保存値で開く
    //   (欄が現れた瞬間に読む)・1 欄の保存で他の 4 欄を戻さない・しきい値も保存値で開く・触っていない欄は別のタブの
    //   保存に付いていく・触った後に別のタブが保存していたら書かずに断り入力を残す・もう一度押せば上書きが届く) = 523
    // + 2026-10-02 (パス 503) の contrast suite 17 (4 配色 × サイドバーの全 74 画面 + 初回の設定画面 + ロック画面で、描画済みの
    //   文字色と地の色の対比が WCAG 2.x AA を割らない・配色が実際に切り替わっている・測定器の対照 4 (灰の字は割る・黒い字は割らない・
    //   グラデーションの地は最悪の停止点・SVG の字は下の図形の塗りで測る)・4 配色の地の色が別) = 540
    // + 2026-10-03 (パス 504) の controls suite 57 (4 配色 × サイドバーの全 74 画面 + 初回 + ロック画面 + スマホ幅 2 配色で、
    //   描画済みの入力欄の輪郭 3:1・スライダーのつまみ 3:1・キーボードの焦点の輪 (2px 以上・3:1・焦点で見える)・
    //   押せる大きさ 24×24px (間隔の例外つき)・ポインタでしか押せない操作子・ブラウザの AX 木の名前が空の操作子が 0 件・
    //   配色が実際に切り替わっている・4 配色の地の色が別・測定器の対照 14 —— 薄い枠 / 濃い枠 / 塗りの差 / 枠も塗りも無い欄 /
    //   囲む箱の枠 / 輪 3px / 輪を消した・1px・薄い輪 / ホバーでだけ現れる物 / 焦点でも現れる物 / 隣り合う 10px / 孤立した 10px /
    //   24px / ポインタだけの div と tabindex の無い role / 名前の空のボタン) + ポインタを載せたサイドバーの検索の枠 3:1 (4 配色) = 601
    // + 2026-10-07 (パス 506) の opened suite 131 (4 配色 × details / 手入力パネルを開いた全画面の字・欄・焦点・目標・ポインタだけの
    //   操作子 (6 × 4) + 配色の確認 (4) + 浮いた窓のキーボードの道 (開いたら入力欄・🤖 の後ろ・Shift+Tab は窓の中・提案チップ 24px・
    //   1 往復した画面の字と操作子・alertdialog の焦点は「残す」・Esc で 📥 へ戻る・Esc で閉じて 🤖 へ戻る: 9 × 4) + 4 配色の地が別 (1)
    //   + スマホ 412×915 × 4 配色 (閉じたドロワーは inert・☰ から Shift+Tab で入らない・開いたら ✕ へ焦点と本文の inert・Tab は本文へ
    //   出ない・Esc で ☰ へ戻る: 5 + シートの 9 + 全画面の字 2 = 16 × 4) + 測定器の対照 2 (inert の下は無い・外の 10px は割る) = 732
    // + 2026-10-07 (パス 506 の直後) の controls +2 (スマホ 2 配色で「開いたドロワー (inert が外れた 74 項目) も測った」——
    //   閉じたドロワーを inert にした日に desktop を写した床 (焦点 800 / 名前 10,000) が正しく鳴り、床を下げずに測る物を
    //   戻してから、スマホの床を実測から別に置いた) = 734
    // + 2026-10-08 (パス 507) の opened +24 (浮いた窓の書き込みの確認 3 × (デスクトップ 4 配色 + スマホのシート 4 配色) —— 引用と #channel を持つ発話は実物の経路で
    //   実行確認 (alertdialog) に届き焦点は「やめる」へ・送る欄と値 (channel / text) を操作子より前に並べる・Esc は取り消しで
    //   焦点は入力欄へ戻る。パス 506 までこの確認は解析器が params を設定しないため届かない死んだ UI だった) = 758
    // + 2026-10-29 (パス 555 の実機) の proxyEnvelope +2 (プロキシの保存は書かずに持ち主の確認 (保管庫のパスワード) を先に出し、
    //   通ると窓が消える —— パス 554 · T-219。パス 554 は実機を回しておらず、旧い suite は 1 押しで書かれる前提で 7 件落ちた)
    //   + vaultOpacity +1 (保管庫の行は iv / ciphertext / v に `storedAt` (預けた時刻 · T-213 の 8 時間 TTL) が加わり、それが数値であること) = 761
    // + 2026-10-30 (パス 566-C) の desktop +1 (財務データへのマージ復元は黙って上書きせず確認を出す —— T-227。
    //   パス 566-A は実機を回しておらず、旧い backup 節は確認を受けないまま 15 秒で止まった) = 762
    // + 2026-11-04 (村リビルド P4) の village +15 (新しい suite。既定の入口 = 村の殻をサイドバー無しで開き、役場の窓・会話からの「開いて」・
    //   スマホ幅・コンソールエラー 0 を見る。他の suite は ?ui=legacy の旧画面を開くので、既定の姿を見るのはここだけ) = 777
    // - 2026-11-05 (旧UI廃止 S3): shell suite −27 (サイドバー・ドロワー・検索・お気に入りの画面を廃止)・design 32 → 20 (3 列・FAB・シートの判定を廃止)・
    //   controls 63 → 61 (ドロワーを開いた段を廃止)・opened 155 → 135 (ドロワーと浮いた窓の検査を、会話と役場の窓のキーボードの道に置き換えた) = 716
    // - 2026-11-06 (会話の場面): village suite +5 (掛け合い 2・「💬 場面」・受付の札・スマホ幅の枠) = 721
    // - 2026-11-07 (入力欄の固定): village suite +1 (入力欄と「伝える」が画面の中に在る) = 722
    // + 2026-11-11 (自分が書いた hash の反響): village suite +1 (窓を閉じた直後の「開いて」が消えない —— 連鎖の中で
    //   1 度だけ時間切れになった箇所を、頁の中で競合を作って決定的に見る) = 723
    // + 2026-11-18 (養蜂・養殖): hydroponics suite +8 (切り替え・産物を足す / 消す・保存して概算・
    //   海水魚を足す・足した魚種で概算) = 731
    // + 2026-11-18 (スマホ幅で右が切れる画面): opened suite +6 (村の殻の窓 1・既定の殻 4・測定器の対照 1) = 737
    // + 同じ日 (横へ動かさないと見えない物): opened suite +2 (既定の殻 1・測定器の対照 1) = 739
    // + 同じ日 (資金調達レーダーの申請書類の下書き): desktop suite +4 = 743
    // + 2026-11-19 (水耕栽培の画面で品目を増やす・減らす): hydroponics suite +2 = 745
    // + 2026-11-19 (士業の画面が端末内の記録になった後の検査の引き直し): dataOrigin suite +2 = 747
    // + 同じ日 (不動産・投資信託も端末内の記録になった後の引き直し): demoMix 10 → 9・serviceAdvice 15 → 17
    //   (登録が 0 件のとき「改善提案」を押す前に言う) = 748
    // 2026-11-19 (同日): A8.net の画面が端末内の成果の記録になったので demoMix suite +2 = 750
    // 2026-11-19 (同日): 同梱の内容を返す 7 画面の「更新」で dataOrigin suite +7 = 757
    // 2026-11-19 (同日): ブラウザ版で実データを読めない連携先の案内で dataOrigin suite +2 = 759
    // 2026-11-19 (同日): 資格情報が無い連携先の画面の案内で dataOrigin suite +1 = 760
    // 2026-11-20: 売上集計の入力欄 (日付の選ぶ欄・記録した知らせ・今月の売上・行を直す・消した行を元に戻す) で desktop suite +6 = 766
    // 2026-11-21: 見張りアシスタントの画面 (要約・下書き・週次レポート・同じ週の 2 件目を断る) で demoMix suite +4 = 778
    // 2026-12-12: 設定の数値パラメータを分類ごとに畳み、最初は隠れている・見出しを押すと出るを見て parameters suite +2 = 780
    // 2026-12-17: 印刷の形で紙の外に見える部品が 0 件 (手入力の欄を刷らない) と、その対照で kessanTax suite +2 = 782
    // 2026-12-17 (続き): 記録用紙 (食品の衛生管理) を両方の殻で印刷の形にして測る —— 見出しの列の幅・書く欄の幅・
    // 紙の外に見える部品 0 件 (既定の殻の「先頭へ戻る」ボタン) と対照で kessanTax suite +8 = 790
    // 2026-12-17 (続き 2): 決算書・税金・社会保険料と財務指標のつながりの図 (押して印が付く・字の対比・スマホ幅) で
    // businessComparison suite +6 = 796
    // 2026-12-17: 履歴書の紙を印刷の形で測る・欄を外す / 足すで kessanTax suite +7 = 803
    // 2026-12-17: ロック画面を form にして、形と Enter での解除を押して vaultPassword suite +2 = 805
    // 2026-12-17 (続き): 幅 360px のスマホで、右が切れて見えない要素・横へ動かさないと見えない物を全画面で数えて opened suite +2 = 807
    // 2026-12-17 (続き 2): テンプレートの画面の使い道の説明と、履歴書から履歴書ヘッダーへ入れるを押して kessanTax suite +2 = 809
    // 2026-12-18: 経営サマリーの消費税の概算で本則課税をくわしく計算する欄を開いて打ち、幅 360px に収まることを見て businessComparison +3。
    // 2026-12-30: プロジェクト管理をスマホ幅で通す projects suite +6 = 818
    // 同じ日: 3 年の資金計画をスマホ幅で通す fundPlan suite +6 = 824
    // 同じ日: くり返すタスクを終えて次の回へ進むのを見る・その行と知らせがスマホ幅に収まるのを見る projects suite +2 = 826
    // 同じ日: 可視化の連携の面を、自分の記録を入れてスマホ幅で通す charts suite +6 = 832
    // 同じ日: ホームの「今やること」に出るプロジェクトの知らせ (期限・困りごと・予算) をスマホ幅で見る projects suite +5 = 837
    // 同じ日: 資金計画の「計画と実績の輪 (PDCA / OODA)」をスマホ幅で通して fundPlan suite +5。
    // 2026-12-31: 資金計画の「3年後の目標から逆算する」をスマホ幅で通して fundPlan suite +3。
    // 同じ日: 資金計画の「いまの調子から逆算した道を欄に入れる」をスマホ幅で通して fundPlan suite +3 = 854
    // 同じ日: 逆算の道に「売上を増やし、費用も減らす」を足して fundPlan suite +1 = 855
    // 同じ日: 輪の呼び方を端末に残し、開き直しても同じ呼び方なのを見て fundPlan suite +1 = 856
    // 同じ日: 混ぜる道で費用を減らす割合を決めるのを見て fundPlan suite +1 = 857
    // 同じ日: 前に保存した計画との差 (変えた欄・結果の数字・スマホ幅) を見て fundPlan suite +2 = 859
    // 同じ日: 混ぜる道で売上を増やす割合を決めるのを見て fundPlan suite +1 = 860
    // 同じ日: 目標にする年を選ぶのを見て fundPlan suite +1 = 861
    // 同じ日: 前の保存を 1 件消すのを見て fundPlan suite +1 = 862
    // 同じ日: 逆算の混ぜる道の割合を自分で打つのを見て fundPlan suite +1 = 863
    // 同じ日: 混ぜる道の割合の決め方が、開き直しても残るのを見て fundPlan suite +1 = 864
    // 同じ日: 前の保存を全部消すのを見て fundPlan suite +1 = 865
    // 同じ日: 可視化の「前の期間」と、販売記録の「見る年」をスマホ幅で見て charts suite +2 = 867
    // 同じ日: 逆算の年ごとの動かし方をスマホ幅で見て fundPlan suite +1 = 868
    // 2027-01-01: 逆算の年ごとの強さを自分で決めるのをスマホ幅で見て fundPlan suite +1 = 869
    // 2027-01-01: 利益と現金の目標を同時に決めるのをスマホ幅で見て fundPlan suite +1 = 870
    // 2027-01-01: 保存する前に保存してある計画との差を見るのをスマホ幅で見て fundPlan suite +1 = 871
    // 2027-01-01: 資金計画の紙が、目標を 2 つ決めても 2 枚に収まるのを見て fundPlan suite +1 = 872
    // 2027-01-01: 資金計画の紙に、保存した計画と実績を載せて 3 枚になるのを見て fundPlan suite +1 = 873
    expect(sumMeasured).toBe(873);
  });
});

/*
 * ## `ok(true, …)` は検査ではなく記録である —— 直前の wait が投げることで成り立つ (パス 303)
 *
 * 実測 32 か所。どれも `await page.waitForFunction(…)` / `waitForSelector(…)` の直後で、
 * wait が締切で投げれば FATAL → exit 1 になるので、`ok(true)` は「待てた」という記録に
 * すぎない。ただしそれは**慣習**で、誰かが wait を消す・`try` で包むと `ok(true)` は
 * 緑のまま残る。慣習を規則にする: `ok(true,` の**直前の文**が投げる wait であること。
 *
 * ★ 最初の版は「直前 12 行以内に wait が在ればよい」だった。対照 (wait を消す) が
 * **鳴らなかった** —— 12 行前の別の wait (前の段の `waitForSelector`) で満たされていた。
 * 窓ではなく**直前の文**を見る。
 */
describe('e2e の ok(true, …) は投げる wait の直後にしか置けない (パス 303)', () => {
  const THROWING_WAIT = /waitForFunction\(|waitForSelector\(|\.waitFor\(|waitForURL\(|waitForEvent\(/;
  // 注記は共有の字句解析器で落とす (行番号は保たれる)。行頭が `//` かで見ると
  // `await w(); // ok(true, …)` のような**行末の注記**が呼び出しとして数えられ、
  // 逆に直前の文を遡る所では注記行を飛ばせなかった (パス 463)。
  const lines = stripComments(src).split('\n');
  const sites = lines.map((l, i) => (l.includes('ok(true,') ? i : -1)).filter((i) => i >= 0);

  /**
   * `ok(true,` の直前の `await` 文 (空行・コメントは飛ばし、複数行の呼び出しは
   * `await` の行まで戻る)。`try { … } catch` で包まれていれば投げないので空を返す。
   * 2 度目の版 —— 最初は「文の頭」を `{` / `}` でも切っていて、引数の
   * `{ timeout: 15000 },` の行で止まり、原文の 13 件を誤って挙げた。
   */
  function precedingStatement(i: number): string {
    let end = i - 1;
    while (end >= 0 && /^\s*$/.test(lines[end]!)) end -= 1;
    let start = end;
    while (start >= 0 && !/^\s*await /.test(lines[start]!)) start -= 1;
    if (start < 0) return '';
    const block = lines.slice(start, end + 1).join('\n');
    return /\bcatch\b/.test(block) ? '' : block;
  }

  it('針の標本 — 投げる wait には当たり、押すだけ・待つだけ (タイマー) には当たらない', () => {
    expect("  await page.waitForFunction(() => document.body.textContent.includes('393,000'));").toMatch(THROWING_WAIT);
    expect("  await page.waitForSelector('text=E2E物件', { timeout: 15000 });").toMatch(THROWING_WAIT);
    expect("  await page.getByRole('button', { name: '保存' }).click();").not.toMatch(THROWING_WAIT);
    expect('  await page.waitForTimeout(3000);').not.toMatch(THROWING_WAIT);
  });

  it('★ 走査が生きている (実測 32 か所・床 20)', () => {
    expect(sites.length).toBeGreaterThanOrEqual(20);
  });

  it('★ どの ok(true, …) も、直前の文が投げる wait である', () => {
    const orphans = sites.filter((i) => !THROWING_WAIT.test(precedingStatement(i)));
    expect(
      orphans.map((i) => `${i + 1}: ${lines[i]!.trim().slice(0, 80)}`),
      'ok(true) の直前の文が投げる wait ではない —— 条件を ok() に入れるか、wait を戻す',
    ).toEqual([]);
  });
});
