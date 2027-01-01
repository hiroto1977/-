/**
 * **判定と書き込みの相手は購読の写しではなく保管層** (2026-09-21 · パス 384 / 2026-09-27 · パス 497)。
 *
 * 画面は `useCollection(c)` の `records` を持つが、これは**購読の写し**で
 * 「今そこに在る物」ではない —— ① 一覧が IndexedDB から届く前は空 ② 読みが失敗しても
 * `loading` は落ちて `records` は空のまま残る (画面からは「空」と「読めなかった」が区別できない)
 * ③ **別のタブが書いた物は、知らせが届いて読み直すまで知らない** (パス 499 までは書き込みの知らせ
 * `collectionChange.ts` が同じタブの中にしか届かず、再読込まで知らなかった。`BroadcastChannel` で
 * 届くようになった今も、届くのは書いた**後**で読み直しはさらに後である —— その間に押した判定は
 * 古い一覧に答える)。
 *
 * **表示にはそれで構わない。壊れるのは判定と書き込みのほう**で、「この行は既に在るか」を
 * 古い写しに尋ねると答えは「無い」になり、「今の一覧に足して丸ごと保存する」と別のタブで
 * 足した物を消す。
 *
 * ## 実測した害
 *
 * - パス 384: 売上集計の CSV 取り込みが写しを渡し、一覧が届く前に選ぶと**総売上が倍**になった。
 * - パス 497: パス 384 のこの census は handler を `function on…` の綴りで、写しを `records` /
 *   `entries` の綴りで探していたので、**別名** (`const { records: budgets }`)・**導いた値**
 *   (`const members = useMemo(…)`)・**矢印の handler** (`const onAddCrop = async () => …`)・
 *   **JSX に直書きの handler** (`onSave={async (path, value) => …}`) が 1 つも映らなかった。
 *   数え直すと (直す前の木で 17 か所) 判定・書き込みが写しを読む handler が **4 画面に 8 本**
 *   (+ 写しの値を判定へ渡していた JSX の handler 3 本) 在り、実物で押すとどれも壊れた
 *   (予算とメンバーの 2 件目・席数の上限の超過・最後のオーナーの降格と削除・別のタブで足した
 *   品目の消失・同じ欄への 2 件目の置き換えで**保存した直後の札が古い値**を出す ——
 *   `pages/__tests__/judgementReadsStoreNow.test.ts`)。残る 6 か所は台帳のとおり判定ではない。
 *
 * ## 綴りではなく束縛で数える
 *
 * 最初に書き直した版も**名前をファイル全体で**数えており、実測で 37 件を拾った —— 大半は
 * 別の変数が同じ綴りを持つだけ (`r` / `c` / `k` のような 1 文字の名前・親の collection の `units`
 * と子の prop の `units`・`<input value={…}>` の属性名 `value`)。**名前は束縛の代わりにならない。**
 * ここでは TypeScript の binder (`createProgram` の型検査器が返すシンボル) で、1 つ 1 つの出現が
 * **どの宣言を指すか**を決める。依存を解かず標準の宣言も読まない (`noResolve` / `noLib`) ので
 * 1 ファイル数十 ms で、ファイルの中の束縛はそれで正しく分かれる (実測)。
 *
 * ## ここで留めること
 *
 * ① 母集団 (handler の本体が写しを読む所) を**構文木とシンボルで導く** —— 写しは `useCollection`
 *    の束縛から始め、導いた値・`map` などの行の引数・同じファイルの部品へ渡した prop へ
 *    **収束まで**広げる。
 * ② `kind` の台帳と**両方向**に突き合わせる。
 * ③ **`judgement` は 0 件** —— 判定と書き込みは `readCollectionNow` / `readRecordsNow` を通す。
 * ④ 判定を持つ画面は読み直しの口を import し、読めなかったときの断りを出す。
 * ⑤ 行の `id` / `rowId` は写しから取ってよい (同一性であって判定ではない —— 画面が見せた行を指す)。
 *
 * ## 針の死角 (知っていること)
 *
 * - **handler が呼ぶ別の関数の中**は見ない (handler の本体だけを見る)。
 * - **別のファイルへ props で渡った写し**は追わない (部品が別ファイルに在ると映らない)。
 *   今の母集団で該当 0 件かは測っていない —— 写しを別ファイルの部品へ渡す所を数える機械は無い。
 * - handler は `on` で始まる名前で見分ける (`submit.run(save)` のように別の名前の関数を
 *   直に渡す形は、その関数が `on…` でなければ映らない)。
 * - **状態の初期値** (`useState` / `useReducer` / `useRef`) は写しを運ばないものとして扱う
 *   (`STATE_HOOKS` の注記)。写しを丸ごと状態へ写して判定に使う形 (`useState(records)`) は
 *   ここには映らない —— **そちらは `latestAdoptionCensus.test.ts` が数える** (パス 500。最初の
 *   描画の写しは空なので、初期値は保存値を 1 度も見ない —— 経営サマリーの水耕栽培の欄が実際に
 *   既定値のまま開いた)。
 *
 * 写しの束縛を追う算法は `snapshotModel.ts` に在り、その census と共有する (パス 500 で切り出した ——
 * 同じ算法を 2 本の検査に 1 つずつ書くと片方だけが直る)。`useLatestForm` の `latest` も写しとして追う。
 */
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import ts from 'typescript';
import { readOriginalDirEntries, readOriginalSource } from '../../shared/__tests__/originalSource';
import { bindOne, firstSnapshotRead, isFn, callName, snapshotModelOf } from './snapshotModel';

const REPO = join(__dirname, '..', '..', '..');
const DIRS = ['src/renderer/pages', 'src/renderer/components'] as const;

/** 画面のファイル (`.tsx`) のうち `useCollection` を使う物。 */
function screensWithCollections(): string[] {
  const out: string[] = [];
  for (const dir of DIRS) {
    for (const e of readOriginalDirEntries(join(REPO, dir))) {
      if (!e.isFile() || !e.name.endsWith('.tsx')) continue;
      const rel = `${dir}/${e.name}`;
      if (readOriginalSource(join(REPO, rel)).includes('useCollection')) out.push(rel);
    }
  }
  return out.sort();
}

export interface HandlerHit {
  /** `onAdd` (名前つきの handler) / `<onClick>→remove` (JSX に直書き —— 本体が最初に呼ぶ関数の名前つき)。 */
  readonly handler: string;
  /** 写しを最初に読む所の綴り。 */
  readonly read: string;
}

/** handler (名前が `on[A-Z]…` の関数・JSX の `on…={…}` に直書きの関数) の本体。 */
function handlersOf(sf: ts.SourceFile): { name: string; body: ts.Node }[] {
  const out: { name: string; body: ts.Node }[] = [];
  const firstCall = (body: ts.Node): string => {
    let name = '';
    (function walk(x: ts.Node): void {
      if (name !== '') return;
      if (ts.isCallExpression(x)) {
        name = x.expression.getText().replace(/^(void|await)\s+/, '');
        return;
      }
      ts.forEachChild(x, walk);
    })(body);
    return name;
  };
  (function walk(n: ts.Node): void {
    if (ts.isFunctionDeclaration(n) && n.name && /^on[A-Z]/.test(n.name.text) && n.body) {
      out.push({ name: n.name.text, body: n.body });
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && /^on[A-Z]/.test(n.name.text) && n.initializer) {
      const init = n.initializer;
      if (isFn(init)) out.push({ name: n.name.text, body: init.body });
      else if (ts.isCallExpression(init) && callName(init.expression) === 'useCallback' && isFn(init.arguments[0])) {
        out.push({ name: n.name.text, body: init.arguments[0].body });
      }
    }
    if (ts.isJsxAttribute(n) && /^on[A-Z]/.test(n.name.getText()) && n.initializer && ts.isJsxExpression(n.initializer)) {
      const e = n.initializer.expression;
      if (isFn(e)) out.push({ name: `<${n.name.getText()}>→${firstCall(e.body)}`, body: e.body });
    }
    ts.forEachChild(n, walk);
  })(sf);
  return out;
}

/** handler の本体が写しを読む所 (報せの引数と行の同一性は数えない)。 */
export function snapshotReadsInHandlers(src: string, file = 'x.tsx'): HandlerHit[] {
  const { sf, checker } = bindOne(file, src);
  const model = snapshotModelOf(sf, checker);
  const hits: HandlerHit[] = [];
  for (const h of handlersOf(sf)) {
    const read = firstSnapshotRead(h.body, checker, model);
    if (read !== null) hits.push({ handler: h.name, read: read.getText() });
  }
  return hits;
}

/**
 * 母集団の台帳 (ファイル × handler)。
 *
 * - `export` —— 一覧を**そのまま外へ出す** (CSV 書き出し)。判定ではないので写しでよい
 *   (届く前に押せば空のファイルが落ちるが、**利用者はその場でそれを見る**)。
 * - `apply-shown` —— **画面に出している表をそのまま当てる**。当てる物は利用者がその場で見ている
 *   物と同じで、保管層について何かを決めるのではない。
 * - `show` —— 行を**見せる** (編集の欄へ写す・別の画面へ移る)。保管層へは書かない。
 * - `judgement` —— 「既に在るか」「今の一覧に足して保存する」を決める。**写しでは決めてはいけない**
 *   ので 0 件 (パス 497 で 4 画面 8 本を保管層の読み直しへ寄せた —— 予算の追加・チームの招待 /
 *   役割の変更 / 削除・品目の追加 / 削除 / 参考値を戻す・手入力の置き換えの保存)。
 */
const LEDGER: readonly { file: string; handler: string; kind: 'export' | 'apply-shown' | 'show' | 'judgement'; why: string }[] = [
  {
    file: 'src/renderer/components/CycleRecordFill.tsx',
    handler: '<onClick>→onFill',
    kind: 'show',
    why: '画面に出している売上集計の月の合計を、輪の入力欄へ写すだけ。保管層へは書かず、「在るか無いか」の判定にも使わない (保存は、利用者が欄を見てから輪の保存を押す · 2027-01-01)。',
  },
  {
    file: 'src/renderer/components/KpiImprovementPanel.tsx',
    handler: '<onClick>→submit.run',
    kind: 'apply-shown',
    why: '利用者が一覧で見て選んだ打ち手 1 つを、見えていた最新月の前後で 1 周として記録する。重複 (同じ打ち手・同じ月) は読む側が 1 件に畳む (改善の輪の保管の読み手)。写しを「無い」の証拠に使う判定ではない。',
  },
  {
    file: 'src/renderer/components/KpiImprovementPanel.tsx',
    handler: '<onClick>→fireReported',
    kind: 'apply-shown',
    why: '利用者が「読めない記録がある」と読んだ画面の、読めない行の id を消す。消す対象は画面が見せた一覧そのもので、足りない行を数える判定ではない。',
  },
  {
    file: 'src/renderer/pages/KpiPage.tsx',
    handler: 'onExportCsv',
    kind: 'export',
    why: '画面に出している KPI 実績の一覧をそのまま CSV にする。書き出すのは利用者が今見ている表で、保管層へは書かない。',
  },
  {
    file: 'src/renderer/pages/KpiPage.tsx',
    handler: '<onClick>→fireReported',
    kind: 'apply-shown',
    why: '実績・予算・貸借対照表の「×」は行の id で消す (写しで判定しない)。行の中身は「元に戻す」のための控えに取るだけで、戻すのは利用者が消す直前に見ていた中身そのものである。実績と予算は、戻すときに保管層を読み直して同じ期・事業が在れば戻さない (追加と同じ判定)。',
  },
  {
    file: 'src/renderer/components/ProjectDetail.tsx',
    handler: '<onChange>→fireReported',
    kind: 'apply-shown',
    why: 'タスクの状態の選ぶ欄は、利用者が見ている行の id へ、選んだ状態だけを書く (写しから「在るか無いか」を判定しない)。相手が消えていれば書けなかったと断る。くり返すタスクを完了にするときは、見えていた期限から次の期限を数え、`editIfUnchanged` が開いた時の中身のままかを比べてから書く (違えば書かずに断る)。件数の天井と前のタスクの輪は `onSave` が保管層を読み直して決める (2026-12-30)。',
  },
  {
    file: 'src/renderer/components/ProjectDetail.tsx',
    handler: '<onClick>→fireReported',
    kind: 'apply-shown',
    why: 'タスク・使った額・困りごとの「×」と「解決にする」は、見ている行の id に効く。行の中身は「元に戻す」の控えに取るだけで、判定には使わない (2026-12-30)。',
  },
  {
    file: 'src/renderer/pages/ProjectsPage.tsx',
    handler: '<onClick>→fireReported',
    kind: 'apply-shown',
    why: 'プロジェクトの「×」は見ている行を渡すだけで、一緒に消えるタスクほかの件数と中身は `onRemove` が保管層を読み直して決める (2026-12-30)。',
  },
  {
    file: 'src/renderer/pages/ProjectsPage.tsx',
    handler: '<onClick>→openProject',
    kind: 'show',
    why: '押した行のプロジェクトの印を渡して、下に中身を開くだけ。保管層へは書かない (2026-12-30)。',
  },
  {
    file: 'src/renderer/pages/DailyChecksPage.tsx',
    handler: 'onRecord',
    kind: 'apply-shown',
    why: '毎日の点検の記録は、利用者が画面で見て印を付けた項目 (写しから導いた `labels`) をそのまま残す。押したときに保存するのは見ている項目そのもので、写しから「在るか無いか」を判定しない (項目を足すときの重複と数の天井は `addItem` が保管層を読み直して決める · 2026-12-16)。',
  },
  {
    file: 'src/renderer/pages/FoodPage.tsx',
    handler: '<onChange>→withAllergens.find',
    kind: 'show',
    why: '「食品表示」の面で、利用者が一覧から選んだ品のアレルギーの印を確認の欄へ写す。画面の中の印を替えるだけで保管層へは書かず、「在るか無いか」の判定にも使わない (2026-12-15)。',
  },
  {
    file: 'src/renderer/pages/FoodPage.tsx',
    handler: '<onClick>→onOpenSheet',
    kind: 'show',
    why: '「毎月の振り返り」の行から、その行の月 (振り返りの写しの `month`) を渡して記録用紙を開くだけ。用紙は自分で保管層を読み直して刷り、ここでは書き込みも「在るか無いか」の判定もしない (2026-12-16)。',
  },
  {
    file: 'src/renderer/pages/FoodPage.tsx',
    handler: 'onAdd',
    kind: 'apply-shown',
    why: '衛生の記録の目安の欄は、空なら前回入れた目安を下書きとして欄に出す。押したときに保存するのは、利用者がその欄で見ている値そのもの (写しから値を作らない・「在るか無いか」の判定にも使わない)。',
  },
  {
    file: 'src/renderer/pages/WatchPage.tsx',
    handler: 'onReport',
    kind: 'show',
    why: '画面に出している週ごとの数字から週次レポートの文を組んで見せるだけで、保管層へは書かない。同じ週が既に在るかの判定 (`onSaveWeek`) は `readCollectionNow` で保管層を読み直す。',
  },
  {
    file: 'src/renderer/pages/ResumePage.tsx',
    handler: '<onClick>→onOpen',
    kind: 'show',
    why: '保存した履歴書の行を入力の欄へ写すだけで、保管層へは書かない。保存は `editIfUnchanged` —— 写した時の中身と保管層の今の中身を比べてから書くので、写しが古ければ書かずに断る。',
  },
  {
    file: 'src/renderer/pages/ResumePage.tsx',
    handler: '<onClick>→fireReported',
    kind: 'apply-shown',
    why: '「×」は行の id で消す (写しで判定しない)。行の中身は「元に戻す」のための控えに取るだけで、戻すのは利用者が消す直前に見ていた中身そのものである。',
  },
  {
    file: 'src/renderer/pages/SalesPage.tsx',
    handler: 'onExport',
    kind: 'export',
    why: '画面に出している販売記録の一覧をそのまま CSV にする。書き出すのは利用者が今見ている表で、保管層へは書かない。',
  },
  {
    file: 'src/renderer/pages/SalesPage.tsx',
    handler: '<onClick>→onStartEdit',
    kind: 'show',
    why: '販売記録の行を入力の欄へ写すだけで、保管層へは書かない。保存は `editIfUnchanged` —— 写した時の中身と保管層の今の中身を比べてから書くので、写しが古ければ書かずに断る。',
  },
  {
    file: 'src/renderer/pages/SalesPage.tsx',
    handler: '<onClick>→fireReported',
    kind: 'apply-shown',
    why: '「×」は行の id で消す (写しで判定しない)。行の中身は「元に戻す」のための控えに取るだけで、戻すのは利用者が消す直前に見ていた中身そのものである。保管層に何が在るかを写しで決めてはいない。',
  },
  {
    file: 'src/renderer/pages/DocstudioPage.tsx',
    handler: '<onApply>→applyImport',
    kind: 'apply-shown',
    why: '取り込む前の表 (入力欄・取り込む値・出所) に出している行を、そのまま差込フォームの下書きへ当てる (計算書類 / 資金繰り表 / 事業計画書の 3 枚)。当てる値は利用者が押す前に見ている表と同じで、保管層の記録について何かを決めるのではない。',
  },
  {
    file: 'src/renderer/components/ShigyoConsole.tsx',
    handler: '<onClick>→onStartEditContact',
    kind: 'show',
    why: '連絡先の行を編集の欄へ写すだけで、保管層へは書かない。保存は編集の欄の値 (利用者が見て直した値) を行ごと書く —— 利用者が確かめた値で、保管層の記録について何かを決めるのではない。',
  },
  {
    file: 'src/renderer/components/NextActionsPanel.tsx',
    handler: '<onClick>→navigateTo',
    kind: 'show',
    why: 'ホームの「今やること」の行のボタン —— その行が指す画面へ移るだけ。渡すのは一覧に出ている行の行き先と設定の欄の鍵で、保管層へは書かず、記録について何かを決めるのでもない (この部品は読むだけ)。',
  },
  {
    file: 'src/renderer/components/ShigyoConsole.tsx',
    handler: '<onClick>→navigateTo',
    kind: 'show',
    why: '書類の行の「書類スタジオで開く」—— 書類名を検索の種として書類スタジオの画面へ移るだけ。渡すのは画面の表に出ている書類名そのもので、保管層へは書かず、記録について何かを決めるのでもない。',
  },
  {
    file: 'src/renderer/pages/MentorPage.tsx',
    handler: 'onAnswer',
    kind: 'apply-shown',
    why: '画面に出している問いへの答えを、本人の行 (開いた時の中身) に重ねて書く。書く側は `editIfUnchanged(id, 開いた時の中身, next)` で**開いた時の行と比べてから書き**、行が無ければ `readRecordsNow` で保管層を読み直してから足す (パス 499 / 500 の形)。写しは「何を見せたか」を決めるだけで、保管層の記録についての判定は書く口が持つ。',
  },
  {
    file: 'src/renderer/pages/MentorPage.tsx',
    handler: 'onRelation',
    kind: 'apply-shown',
    why: '同上 —— 相手との関係 (信頼度・メモ) を本人の行に重ねる。書く口は `onAnswer` と同じ `persist` (比べてから書く)。',
  },
  {
    file: 'src/renderer/pages/MentorPage.tsx',
    handler: 'onConsent',
    kind: 'apply-shown',
    why: '同上 —— 「チームで使ってよい」の同意を本人の行に重ねる。書く口は `onAnswer` と同じ `persist` (比べてから書く)。',
  },
  {
    file: 'src/renderer/pages/MentorPage.tsx',
    handler: 'onAskAi',
    kind: 'export',
    why: '画面に出している本人の記録 (聞き取り・直近 3 回のチェックイン) と相談文を AI へ送る。送るのは利用者が今見ている物で、保管層へは書かない。',
  },
  {
    file: 'src/renderer/pages/MutualFundsPage.tsx',
    handler: '<onClick>→onStartEditHolding',
    kind: 'show',
    why: '銘柄の行を編集の欄へ写すだけで、保管層へは書かない。保存は編集の欄の値 (利用者が見て直した値) を行ごと書く —— 利用者が確かめた値で、保管層の記録について何かを決めるのではない。',
  },
  {
    file: 'src/renderer/pages/RealEstatePage.tsx',
    handler: '<onClick>→onStartEditProperty',
    kind: 'show',
    why: '物件の行を編集の欄へ写すだけで、保管層へは書かない。保存は編集の欄の値 (利用者が見て直した値) を行ごと書く —— 利用者が確かめた値で、保管層の記録について何かを決めるのではない。',
  },
];

/** 判定を保管層から読み直す画面 (パス 384 の 3 枚 + パス 497 の 4 枚)。 */
const READS_STORE_FOR_JUDGEMENT = [
  'src/renderer/pages/SalesPage.tsx',
  'src/renderer/pages/KpiPage.tsx',
  'src/renderer/pages/ShopifyPage.tsx',
  'src/renderer/pages/TeamPage.tsx',
  // 品目の一覧の変更 (パス 497)。2026-11-19 に経営サマリーの画面から部品へ出た ——
  // 同じ欄を水耕栽培の運転管理の画面にも置くため。断りを出すのは部品の側である。
  'src/renderer/components/CropListEditor.tsx',
  'src/renderer/components/ManualDataSection.tsx',
  // 見張りアシスタントの週ごとの数字: 同じ週の 2 件目を断る (2026-11-21)。
  'src/renderer/pages/WatchPage.tsx',
] as const;

describe('判定と書き込みの相手は購読の写しではなく保管層 (パス 384 / 497)', () => {
  const found: { file: string; handler: string; read: string }[] = [];
  for (const rel of screensWithCollections()) {
    for (const h of snapshotReadsInHandlers(readOriginalSource(join(REPO, rel)), rel)) {
      found.push({ ...h, file: rel });
    }
  }

  it('★ 針が実物の形に当たる (標本 — 別名・導いた値・矢印・JSX 直書き・行・同じファイルの部品の prop)', () => {
    const sample = [
      "import { useCollection } from './c';",
      "const col = useCollection('c');",
      'function Panel({ rows }: { rows: number[] }) {',
      '  const onPick = async () => { pick(rows); };',
      '  return <b onClick={onPick} />;',
      '}',
      'function Loose(props: { list: number[] }) {',
      '  return <b onClick={() => judge(props.list)} />;',
      '}',
      'export function Page() {',
      "  const { records: budgets } = useCollection('b');",
      '  const members = useMemo(() => budgets.map((r) => r.data), [budgets]);',
      '  async function onAdd() { if (hasSame(members, x)) setError(members.length > 0 ? "a" : "b"); }',
      '  const onClear = async () => { await drop(col.records); };',
      '  return (<div>',
      '    <Panel rows={members} />',
      '    <Loose list={members} />',
      '    <i onSave={async (v) => { const hit = budgets.find((r) => r.data.k === v); await edit(hit.id); }} />',
      '    {budgets.map((r) => <u key={r.id} onClick={() => remove(r.id)} />)}',
      '    {budgets.map((r) => <u key={r.id} onClick={() => judge(r.data.role)} />)}',
      '  </div>);',
      '}',
    ].join('\n');
    const hits = snapshotReadsInHandlers(sample);
    const by = new Map(hits.map((h) => [h.handler, h.read]));
    expect(by.get('onAdd'), '導いた値 (members) が映らない').toBe('members');
    expect(by.get('onClear'), 'col.records が映らない').toBe('col.records');
    expect(by.get('onPick'), '同じファイルの部品へ渡した写し (rows) が映らない').toBe('rows');
    expect(by.get('<onClick>→judge'), 'props で受けた写し (props.list) か行の欄 (r.data) が映らない').toBeDefined();
    expect(by.get('<onSave>→budgets.find'), 'JSX 直書きの handler と別名 (budgets) が映らない').toBe('budgets');
    // 行の同一性 (`r.id`) だけの handler は数えない。
    expect(by.has('<onClick>→remove'), 'id だけの handler を数えている').toBe(false);
  });

  it('★ 束縛で数える —— 同じ綴りの別の変数は写しではない (標本)', () => {
    const sample = [
      "import { useCollection } from './c';",
      "const units = useCollection('u');",
      'function Child({ units }: { units: number[] }) { return <b onClick={() => use(units)} />; }',
      'export function P() {',
      "  const { records } = useCollection('a');",
      '  const r = 1;',
      '  const onA = () => units.add(r);',
      '  const onB = () => records.find((r) => r.k);',
      '  return <Child units={[1, 2]} />;',
      '}',
    ].join('\n');
    const hits = snapshotReadsInHandlers(sample);
    // `units.add` は collection の操作で写しの読みではない / 子の `units` は写しを渡されていない /
    // `r` は写しの行ではない別の変数。数えるのは records を読む onB だけ。
    expect(hits).toEqual([{ handler: 'onB', read: 'records' }]);
  });

  it('★ 状態の初期値 (利用者が編集する下書き) は写しを運ばない (標本)', () => {
    const sample = [
      "import { useCollection } from './c';",
      'export function P() {',
      "  const { records } = useCollection('a');",
      '  const first = records[0];',
      '  const [draft] = useState(() => draftFrom(first));',
      '  const onSave = () => save(draft);',
      '  const onJudge = () => judge(first);',
      '  return null;',
      '}',
    ].join('\n');
    // 導いた値 (first) を読む onJudge は映り、下書き (draft) だけを読む onSave は映らない。
    expect(snapshotReadsInHandlers(sample)).toEqual([{ handler: 'onJudge', read: 'first' }]);
  });

  it('★ 報せ (set…) の引数だけで写しを読む handler は数えない', () => {
    const sample = [
      "import { useCollection } from './c';",
      'export function P() {',
      "  const { records } = useCollection('a');",
      '  function onShow() { setNote(records.length > 0 ? "x" : "y"); console.log(records); }',
      '  return null;',
      '}',
    ].join('\n');
    expect(snapshotReadsInHandlers(sample)).toEqual([]);
  });

  it('★ 母集団は台帳と一致する (両方向)', () => {
    const key = (h: { file: string; handler: string }): string => `${h.file}::${h.handler}`;
    const real = [...new Set(found.map(key))].sort();
    const listed = [...new Set(LEDGER.map(key))].sort();
    expect(real, `写しを読む handler が増えた / 消えた —— 台帳を直すこと\n${JSON.stringify(found, null, 1)}`).toEqual(listed);
  });

  it('★ 判定の行は 0 件 (判定と書き込みは保管層を読み直す)', () => {
    expect(LEDGER.filter((r) => r.kind === 'judgement')).toEqual([]);
  });

  it('★ 判定を持つ画面は保管層を読み直す口を import し、読めなかったときの断りを出す', () => {
    for (const rel of READS_STORE_FOR_JUDGEMENT) {
      const src = readOriginalSource(join(REPO, rel));
      expect(src, `${rel} が保管層を読み直す口を読んでいない`).toMatch(/from '\.\.\/data\/readCollectionNow'/);
      // 読めなかったときの断りも出す (「読めなかった」を「無い」と混ぜない)。
      expect(src, `${rel} が読めなかったときの断りを出していない`).toContain('unreadableForJudgementNote');
    }
  });

  it('★ 台帳の理由は空でない', () => {
    for (const r of LEDGER) expect(r.why.length, `${r.file}::${r.handler}`).toBeGreaterThanOrEqual(15);
  });

  it('★ 床: 走査は空虚でない (写しを使う画面を 10 枚以上読んだ)', () => {
    expect(screensWithCollections().length).toBeGreaterThanOrEqual(10);
  });
});
