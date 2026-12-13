import { CeilingNotice } from '../components/CeilingNotice';
import { GuardedNumber } from '../components/GuardedNumber';
import { refusedFields, refusalLabels, saveRefusalNote } from '../data/inputGuards';
import { charsOverCeiling } from '../../shared/inputCeiling';
import { useMemo, useState } from 'react';
import { Section, StatusBar } from '../components/StatusBar';
import { Stat } from '../components/Stat';
import { tableStyle, thStyle, tdStyle } from '../components/tableStyles';
import { useServiceData } from '../hooks/useServiceData';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useCollection } from '../data/useCollection';
import { useLatestForm } from '../data/useLatestForm';
import { BeekeepingPanel } from '../components/BeekeepingPanel';
import { AquaculturePanel } from '../components/AquaculturePanel';
import { CraftChocolatePanel } from '../components/CraftChocolatePanel';
import { FARM_VIEWS } from '../data/screenViews';
import { takeNavigationIntent } from '../navigate';
import { ChangedLatestNote } from '../components/ChangedLatestNote';
import { CropListEditor } from '../components/CropListEditor';
import { useCropList } from '../data/useCropList';
import { SNAPSHOT } from '../data/snapshot';
import { localIsoDate } from '../../shared/localDate';
import {
  HYDROPONICS_COLLECTION,
  HYDROPONICS_DEFAULTS,
  type HydroponicsSetup,
} from '../data/hydroponicsSetup';
import { latestRecord } from '../data/latestRecord';
import {
  batchesFromRecords,
  controlFormFrom,
  dosingFrom,
  HYDROPONICS_BATCHES_COLLECTION,
  HYDROPONICS_CONTROL_COLLECTION,
  HYDROPONICS_CONTROL_SPECS,
  HYDROPONICS_READINGS_COLLECTION,
  MAX_BATCH_ID_CHARS,
  MAX_HYDROPONICS_NOTE_CHARS,
  parseBatch,
  parseControlRecord,
  parseReading,
  readControlRecord,
  readingsFromRecords,
  settingsFrom,
  targetsFrom,
  type CultivationBatchRecord,
  type HydroponicReadingRecord,
  type HydroponicsControlRecord,
} from '../data/hydroponicsLog';
import { batchIdText, cropIdText, outOfRangeControlNote, type ControlFieldKey } from '../../shared/hydroponicsControl';
import {
  assessReading,
  batchSchedule,
  BATCH_STATE_LABELS,
  dailyTasks,
  latestReading,
  lowPotassiumSwitchDate,
  nextSolutionChange,
  READING_FIELDS,
  READING_FIELD_SPECS,
  summarize,
  TARGET_BASIS,
  type BatchState,
  type ControlInput,
  type DoseAdvice,
  type FieldStatus,
  type ReadingField,
  type TaskSeverity,
} from '../../shared/hydroponicsControl';
import { findCrop, removedCropLotsNote } from '../../shared/hydroponicCrops';

/**
 * 水耕栽培 — **運転管理**の画面 (2026-09-13 · パス 194)。
 *
 * 経営サマリーの「水耕栽培の試算」は**事業として成り立つか**を見る。ここは
 * **動いている栽培室を毎日回す**ための画面である:
 *
 *   今日やること ← 測定の判定 + 工程の日程 + 養液交換の周期
 *   測定を記録   → EC / pH / 温度 / 湿度 / CO₂ / 溶存酸素 / 液位
 *   栽培ロット   → 播種 → 定植 → 収穫 の予定と実績
 *   運転の設定   → 目標域・タンク容量・原液の EC 上昇率・アルカリ度
 *
 * **画面が守ること** (判定の側は `shared/hydroponicsControl.ts` が持つ):
 * - 空欄は「未測定」として保存し、0 にしない。判定も「未測定」を緑にしない
 * - 読めない値は保存する前に断る (文を出す)
 * - 量を出せないときは**足りない物の名前**を出す (推定値を出さない)
 * - 根拠が目安の値には印を付ける (`TARGET_BASIS`)
 */

const SEVERITY_COLOR: Readonly<Record<TaskSeverity, string>> = {
  alert: 'var(--danger)',
  warn: 'var(--warning)',
  info: 'var(--info)',
};
const SEVERITY_LABEL: Readonly<Record<TaskSeverity, string>> = {
  alert: '要対応',
  warn: '今日',
  info: '確認',
};

const STATUS_LABEL: Readonly<Record<FieldStatus, string>> = {
  ok: '適正',
  low: '低い',
  high: '高い',
  unmeasured: '未測定',
  unreadable: '読めません',
};
const STATUS_COLOR: Readonly<Record<FieldStatus, string | undefined>> = {
  ok: 'var(--success)',
  low: 'var(--warning)',
  high: 'var(--warning)',
  // **未測定は緑でも赤でもない。** 色を付けないことで「判定していない」を示す。
  unmeasured: undefined,
  unreadable: 'var(--danger)',
};

/** 目標域の表示。片側しか効かない項目は「N 以上」。 */
function rangeText(low: number | null, high: number | null, unit: string): string {
  if (low !== null && high !== null) return `${low}〜${high}${unit}`;
  if (low !== null) return `${low}${unit} 以上`;
  if (high !== null) return `${high}${unit} 以下`;
  return '—';
}

/** 調製の答えを 1 文にする。**量を出せないときは足りない物を並べる。** */
function doseText(d: DoseAdvice): string {
  switch (d.kind) {
    case 'none':
      return d.why;
    case 'add-stock':
      return `原液を約 ${Math.round(d.ml).toLocaleString('en-US')} mL 足す — ${d.why}`;
    case 'dilute':
      return `水を約 ${Math.round(d.liters).toLocaleString('en-US')} L 足して薄める — ${d.why}`;
    case 'add-acid':
      return `酸を約 ${Math.round(d.ml).toLocaleString('en-US')} mL — ${d.why}`;
    case 'top-up':
      return `水を約 ${Math.round(d.liters).toLocaleString('en-US')} L 補水 — ${d.why}`;
    case 'cannot':
      return `量は出せません (足りない: ${d.missing.join(' / ')})。${d.how}`;
    // Stryker disable next-line all: 網羅性チェック用の到達不能 default
    default: {
      const _exhaustive: never = d;
      return _exhaustive;
    }
  }
}

type ReadingForm = Record<ReadingField, string>;
const EMPTY_READING: ReadingForm = READING_FIELDS.reduce<ReadingForm>(
  (acc, f) => ({ ...acc, [f]: '' }),
  {} as ReadingForm,
);

interface BatchForm {
  id: string;
  cropId: string;
  sowDate: string;
  panels: string;
  state: BatchState;
  transplantedDate: string;
  harvestedDate: string;
  solutionChangedDate: string;
  note: string;
}

/** 画面の 4 つの面の鍵 (名前と探すときの語は `data/screenViews.ts` の 1 か所)。 */
type FarmView = 'hydroponics' | 'beekeeping' | 'aquaculture' | 'chocolate';
const FARM_VIEW_KEYS = new Set<string>(FARM_VIEWS.map((v) => v.key));

/** 移動の指示で預かった面 (コンシェルジュが「カカオはどこ？」に答えて開くとき)。読めない鍵は水耕栽培。 */
function initialFarmView(): FarmView {
  const v = takeNavigationIntent('hydroponics')?.view;
  return v !== undefined && FARM_VIEW_KEYS.has(v) ? (v as FarmView) : 'hydroponics';
}

/**
 * 水耕栽培・養蜂・養殖の画面。上のボタンで 3 つの面を切り替える (2026-11-18)。
 *
 * 開いたときは水耕栽培 (これまでの画面そのまま)。養蜂と養殖は、種類の一覧 (増やす・減らす) と
 * 収支の概算を持つ。選んだ面は保存しない —— 開くたびに水耕栽培から始まる (コンシェルジュが面を指して開いたときだけ、その面から)。
 */
export function HydroponicsPage() {
  const [view, setView] = useState<FarmView>(initialFarmView);
  return (
    <div data-farm-page={view}>
      <div role="group" aria-label="表示する事業" data-farm-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {FARM_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={view === v.key}
            data-farm-view={v.key}
            className={view === v.key ? 'primary' : undefined}
            onClick={() => setView(v.key as FarmView)}
          >
            {v.label}
          </button>
        ))}
      </div>
      {view === 'hydroponics' && <HydroponicsOperations />}
      {view === 'beekeeping' && <BeekeepingPanel />}
      {view === 'aquaculture' && <AquaculturePanel />}
      {view === 'chocolate' && <CraftChocolatePanel />}
    </div>
  );
}

function HydroponicsOperations() {
  const { data, source, status, errorMessage, errorKind, refresh } = useServiceData('hydroponics', SNAPSHOT.hydroponics);

  const readingCol = useCollection<HydroponicReadingRecord>(HYDROPONICS_READINGS_COLLECTION);
  const batchCol = useCollection<CultivationBatchRecord>(HYDROPONICS_BATCHES_COLLECTION);
  /*
   * 運転の設定は「最新の 1 件を採用する」記録 (パス 500)。欄の状態は `useLatestForm` が持ち、
   * 表示 (今の設定の表と、調製の指示) も同じ購読の最新を読む。直す前は「設定を変更」が
   * **購読の写し**から欄を開いていたので、保管層が答える前に押すと既定値の欄が開き、保存すると
   * 保存していた設定を既定値で覆った。開いた後に別の画面が保存した設定も、黙って覆った。
   */
  const controlForm = useLatestForm<HydroponicsControlRecord, Record<string, string>>(
    HYDROPONICS_CONTROL_COLLECTION,
    controlFormFrom,
  );
  const setupCol = useCollection<HydroponicsSetup>(HYDROPONICS_COLLECTION);
  // 品目の一覧。この画面でも増やす・減らすができる (ロットを足す所 —— 経営サマリーの欄と同じ部品)。
  const cropList = useCropList();
  const { crops } = cropList;
  const setup = useMemo(
    () => latestRecord(setupCol.records)?.data ?? HYDROPONICS_DEFAULTS,
    [setupCol.records],
  );
  const controlRead = useMemo(
    () => readControlRecord(controlForm.latest === null ? [] : [controlForm.latest]),
    [controlForm.latest],
  );
  const control = controlRead.record;
  /** 幅の外だったので既定へ倒した欄 —— **黙って倒さない** (パス 373)。 */
  const controlOutOfRangeNote = outOfRangeControlNote(controlRead.outOfRange);
  const readings = useMemo(() => readingsFromRecords(readingCol.records), [readingCol.records]);
  const batches = useMemo(() => batchesFromRecords(batchCol.records), [batchCol.records]);

  const today = localIsoDate();
  const input: ControlInput = useMemo(
    () => ({
      today,
      crops,
      batches: batches.items,
      readings: readings.items,
      targets: targetsFrom(control),
      dosing: dosingFrom(control),
      settings: settingsFrom(
        control,
        setup.lowPotassium === true,
        // 形の判定は `Number.isFinite` を必ず見る (パス 98) —— `typeof` だけだと
        // 保存された NaN を日数として通し、切替日が読めない日付になる。
        Number.isFinite(setup.switchDaysBeforeHarvest)
          ? (setup.switchDaysBeforeHarvest as number)
          : null,
      ),
    }),
    [today, crops, batches.items, readings.items, control, setup],
  );

  /** 今の設定の表 (畳みの中に描く・件数は畳みの見出しが名乗る)。 */
  const settingRows: readonly (readonly [string, string])[] = [
    ['養液温度の目標域', rangeText(control.waterTempLowC, control.waterTempHighC, '℃')],
    ['室温の目標域', rangeText(control.airTempLowC, control.airTempHighC, '℃')],
    ['相対湿度の目標域', rangeText(control.humidityLowPct, control.humidityHighPct, '%')],
    ['CO₂ の目標域', rangeText(control.co2LowPpm, control.co2HighPpm, 'ppm')],
    ['溶存酸素の下限', rangeText(control.dissolvedOxygenLowMgL, null, 'mg/L')],
    ['液位の下限', rangeText(control.waterLevelLowPct, null, '%')],
    ['養液タンクの容量', control.tankLiters === null ? '未入力' : `${control.tankLiters} L`],
    [
      '原液の EC 上昇率',
      control.stockEcRisePerMlPerL === null
        ? '未入力'
        : `${control.stockEcRisePerMlPerL} mS/cm (mL/L あたり)`,
    ],
    [
      '原水のアルカリ度',
      control.alkalinityMgCaCO3PerL === null
        ? '未入力'
        : `${control.alkalinityMgCaCO3PerL} mg-CaCO₃/L`,
    ],
    ['酸の規定度', control.acidNormality === null ? '未入力' : `${control.acidNormality} N`],
    ['残すアルカリ度', `${control.residualAlkalinityMgCaCO3PerL} mg-CaCO₃/L`],
    ['養液交換の周期', `${control.solutionChangeIntervalDays} 日`],
    ['記録の途絶と見なす日数', `${control.readingStaleDays} 日`],
    ['収穫の予告日数', `${control.harvestNoticeDays} 日`],
  ];

  const tasks = useMemo(() => dailyTasks(input), [input]);
  const summary = useMemo(() => summarize(input), [input]);
  const latest = useMemo(() => latestReading(readings.items), [readings.items]);
  const assessment = useMemo(() => {
    if (latest === null) return null;
    const batch = latest.batchId === null ? undefined : batches.items.find((b) => b.id === latest.batchId);
    const crop = (batch === undefined ? undefined : findCrop(crops, batch.cropId)) ?? crops[0]!;
    return assessReading(latest, crop, input.targets);
  }, [latest, batches.items, crops, input.targets]);

  // --- 測定を記録 --------------------------------------------------------
  const [readingForm, setReadingForm] = useState<ReadingForm>(EMPTY_READING);
  const [readingAt, setReadingAt] = useState(today);
  const [readingBatch, setReadingBatch] = useState('');
  const [readingNote, setReadingNote] = useState('');
  const [readingError, setReadingError] = useState<string | null>(null);
  const [readingOk, setReadingOk] = useState<string | null>(null);
  const readingGuard = useSubmitGuard();

  async function saveReading(): Promise<void> {
    setReadingError(null);
    setReadingOk(null);
    let record: HydroponicReadingRecord;
    try {
      record = parseReading({
        at: readingAt,
        values: readingForm,
        batchId: readingBatch,
        note: readingNote,
      });
    } catch (err) {
      setReadingError(err instanceof Error ? err.message : String(err));
      return;
    }
    try {
      await readingCol.add(record);
    } catch {
      // 保存の失敗は端末の報せ (`useCollection` が経路へ流す) に加えて、押した場所にも出す。
      setReadingError('保存できませんでした (端末の保存領域を確認してください)');
      return;
    }
    setReadingForm(EMPTY_READING);
    setReadingNote('');
    setReadingOk(`${record.at} の測定を記録しました`);
  }

  // --- ロット ------------------------------------------------------------
  const [batchForm, setBatchForm] = useState<BatchForm>({
    id: '',
    // **選んでいない** (''). 品目は下の `batchCropId` が今の一覧から解く (パス 500)。
    cropId: '',
    sowDate: today,
    panels: '',
    state: 'nursery',
    transplantedDate: '',
    harvestedDate: '',
    solutionChangedDate: '',
    note: '',
  });
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchOk, setBatchOk] = useState<string | null>(null);
  const batchGuard = useSubmitGuard();
  /**
   * ロットの品目 —— **選んだ品目が今の一覧に在ればそれ、無ければ一覧の先頭** (パス 500)。
   * select に見せる値と保存する値を必ず同じにする。
   *
   * 直す前は、最初の描画の一覧 (保管層が答える前の参考値の 5 品目) の先頭を `useState` の初期値に
   * 焼き付けていた。自分の一覧から先頭の参考値 (リーフレタス) を消している利用者では、select は
   * 一覧の先頭 (フリルレタス) を選んで見せるのに、保存されるのは焼き付けた `leaf-lettuce` で、
   * 一覧に無い品目のロットができた (実測: 表は「(leaf-lettuce — 見つかりません)」)。
   */
  const batchCropId = crops.some((c) => c.id === batchForm.cropId) ? batchForm.cropId : (crops[0]?.id ?? '');

  async function saveBatch(): Promise<void> {
    setBatchError(null);
    setBatchOk(null);
    let record: CultivationBatchRecord;
    try {
      record = parseBatch({ ...batchForm, cropId: batchCropId });
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : String(err));
      return;
    }
    if (batches.items.some((b) => b.id === record.id)) {
      setBatchError(`ロット名 "${record.id}" は既に在ります (別の名前にしてください)`);
      return;
    }
    try {
      await batchCol.add(record);
    } catch {
      setBatchError('保存できませんでした (端末の保存領域を確認してください)');
      return;
    }
    setBatchForm((f) => ({ ...f, id: '', panels: '', note: '' }));
    setBatchOk(`ロット "${record.id}" を追加しました`);
  }

  const removeGuard = useSubmitGuard();

  /**
   * ロットを消す。**拒否を捨てない** —— `void col.remove(...)` にすると
   * 端末が断ったときに画面が何も言わない (`deviceStoreWritePolicy` の規則)。
   */
  async function removeBatch(batchId: string): Promise<void> {
    setBatchError(null);
    setBatchOk(null);
    // **文に入れる名前だけ天井** (パス 570)。保管した id は復元・手編集で 200,000 字になりうる
    // (表は `batchIdText` で天井済み)。探す・消すのは全文の id のまま (同一性の鍵・パス 420)。
    const shown = batchIdText(batchId);
    const rec = batchCol.records.find((r) => (r.data as { id?: unknown }).id === batchId);
    if (rec === undefined) {
      // 別のタブで消された / 控えが読めない。**黙って何もしないのではなく言う。**
      setBatchError(`ロット "${shown}" の控えが見つかりません (他のタブで消された可能性)。更新してください`);
      return;
    }
    try {
      await batchCol.remove(rec.id);
    } catch {
      setBatchError(`ロット "${shown}" を削除できませんでした (端末の保存領域を確認してください)`);
      return;
    }
    setBatchOk(`ロット "${shown}" を削除しました`);
  }

  // --- 運転の設定 --------------------------------------------------------
  const [controlOpen, setControlOpen] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const [controlOk, setControlOk] = useState<string | null>(null);
  const controlGuard = useSubmitGuard();

  /**
   * 入力欄を**保存されている今の設定**で開く。保管層が答えるまでは開けない (ボタンが押せない) ——
   * 答える前に開くと既定値の欄になり、保存すると保存していた設定を既定値で覆う (パス 500)。
   */
  function openControlForm(): void {
    controlForm.loadSaved();
    setControlOpen(true);
    setControlError(null);
    setControlOk(null);
  }

  /** 閉じる。打った値は捨て、次に開くときは保存されている設定から始める。 */
  function closeControlForm(): void {
    controlForm.loadSaved();
    setControlOpen(false);
  }

  async function saveControl(): Promise<void> {
    if (!controlOpen) return;
    setControlError(null);
    setControlOk(null);
    // **⛔ の欄が在れば保存しない** (パス 214 と同じ形) —— 判定は出し直せるが、
    // 保存した値は残り、以後すべての調製の指示がそれを読む。
    const refused = refusedFields(HYDROPONICS_CONTROL_SPECS, controlForm.form as Record<ControlFieldKey, string>);
    const note = saveRefusalNote(
      refusalLabels(HYDROPONICS_CONTROL_SPECS, refused, Object.keys(HYDROPONICS_CONTROL_SPECS) as readonly ControlFieldKey[]),
    );
    if (note !== null) {
      setControlError(note);
      return;
    }
    let record: HydroponicsControlRecord;
    try {
      record = parseControlRecord(controlForm.form);
    } catch (err) {
      setControlError(err instanceof Error ? err.message : String(err));
      return;
    }
    let saved: boolean;
    try {
      // **欄の元がまだ最新のときだけ書く** (パス 500)。断られたら欄は開いたまま、入力を残して
      // 断りを出す (`ChangedLatestNote`)。
      saved = await controlForm.save(record);
    } catch {
      setControlError('保存できませんでした (端末の保存領域を確認してください)');
      return;
    }
    if (!saved) return;
    setControlOpen(false);
    setControlOk('運転の設定を保存しました');
  }

  const label = (f: ReadingField): string => READING_FIELD_SPECS[f].label;
  const num = (n: number, digits: number): string =>
    n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

  return (
    <>
      <StatusBar
        who="水耕栽培 (運転管理)"
        serviceId="hydroponics"
        source={source}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        onRefresh={refresh}
      />

      <p style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.7, color: 'var(--text-muted)' }}>
        毎日の測定を記録すると、<strong>判定と「今日やること」を自動で作ります</strong>。
        播種日と品目から定植・収穫・養液交換の日程も出します。
        測定値・ロット・設定は<strong>この端末の中だけ</strong>に保存され、外へは送りません。
      </p>
      <p
        data-hydroponics-basis
        style={{ margin: '0 0 16px', fontSize: 12, lineHeight: 1.7, color: 'var(--warning)' }}
      >
        ⚠ 目標域の初期値は<strong>実務で広く使われる幅を置いた目安</strong>で、出典で検証した値では
        ありません。品目・季節・光量で適正域は動きます —— <strong>自分の実測に置き換えて</strong>
        使ってください (下の「運転の設定」で変えられます)。
      </p>

      {/* --- 今日やること --------------------------------------------- */}
      <Section title={`今日やること (${today})`} count={tasks.length}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
          <Stat label="要対応" value={`${summary.alerts} 件`} positive={summary.alerts === 0 ? true : false} />
          <Stat label="今日" value={`${summary.warns} 件`} />
          <Stat label="確認" value={`${summary.infos} 件`} />
          <Stat
            label="直近の測定"
            value={latest === null ? '—' : latest.at}
            positive={summary.allOk ? true : undefined}
          />
        </div>
        {summary.noReadings && (
          <p data-hydroponics-no-readings style={{ fontSize: 13, color: 'var(--warning)', margin: '0 0 12px' }}>
            測定の記録がまだ 1 件もありません。<strong>「全部正常」ではなく「まだ分からない」</strong>状態です。
          </p>
        )}
        {tasks.length === 0 && !summary.noReadings && (
          <p style={{ fontSize: 13, color: 'var(--success)', margin: 0 }}>
            今日やることはありません (直近の測定は全項目が適正域の中です)。
          </p>
        )}
        {tasks.length > 0 && (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>重さ</th>
                <th style={thStyle}>作業</th>
                <th style={thStyle}>理由</th>
                <th style={thStyle}>期限</th>
                <th style={thStyle}>調製</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => (
                <tr key={t.id} data-hydroponics-task={t.id}>
                  <td style={{ ...tdStyle, color: SEVERITY_COLOR[t.severity], whiteSpace: 'nowrap' }}>
                    {SEVERITY_LABEL[t.severity]}
                  </td>
                  <td style={tdStyle}>{t.label}</td>
                  <td style={{ ...tdStyle, fontSize: 12, color: 'var(--text-muted)' }}>{t.why}</td>
                  <td style={{ ...tdStyle, whiteSpace: 'nowrap' }}>
                    {t.dueDate ?? '—'}
                    {t.overdueDays !== null && t.overdueDays > 0 ? ` (${t.overdueDays} 日遅れ)` : ''}
                  </td>
                  <td style={{ ...tdStyle, fontSize: 12 }}>{t.dose === null ? '—' : doseText(t.dose)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {/* --- 直近の測定の判定 ----------------------------------------- */}
      <Section title="直近の測定の判定" count={assessment?.fields.length}>
        {assessment === null ? (
          <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>測定を記録すると判定が出ます。</p>
        ) : (
          <>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 8px' }}>
              {assessment.at} の測定 — 測れた {assessment.measured} 項目 / 未測定 {assessment.unmeasured} /
              読めない {assessment.unreadable} / 範囲外 {assessment.outOfRange}
            </p>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>項目</th>
                  <th style={thStyle}>測定値</th>
                  <th style={thStyle}>目標域</th>
                  <th style={thStyle}>判定</th>
                  <th style={thStyle}>根拠</th>
                </tr>
              </thead>
              <tbody>
                {assessment.fields.map((f) => {
                  const spec = READING_FIELD_SPECS[f.field];
                  return (
                    <tr key={f.field} data-hydroponics-field={f.field}>
                      <td style={tdStyle}>{spec.label}</td>
                      <td style={tdStyle}>
                        {f.value === null ? '—' : `${num(f.value, spec.digits)}${spec.unit}`}
                      </td>
                      <td style={tdStyle}>{rangeText(f.targetLow, f.targetHigh, spec.unit)}</td>
                      <td style={{ ...tdStyle, color: STATUS_COLOR[f.status] }}>
                        {STATUS_LABEL[f.status]}
                      </td>
                      <td style={{ ...tdStyle, fontSize: 12, color: 'var(--text-muted)' }}>
                        {TARGET_BASIS[f.field] === 'sourced' ? '出典あり' : '目安'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
        {readings.unreadable > 0 && (
          <p data-hydroponics-unreadable style={{ fontSize: 12, color: 'var(--danger)', marginTop: 8 }}>
            ⚠ 保存されている測定のうち {readings.unreadable} 件は読めませんでした (日付が壊れている控え)。
            件数だけ数えて集計から外しています。
          </p>
        )}
      </Section>

      {/* --- 測定を記録 ----------------------------------------------- */}
      <Section title="測定を記録">
        <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 8px' }}>
          <strong>測っていない項目は空欄のままにしてください</strong> —— 0 を入れると「0 を測った」
          という記録になります。
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <label style={{ fontSize: 12 }}>
            測定日
            <input
              type="date"
              value={readingAt}
              onChange={(e) => setReadingAt(e.target.value)}
              data-hydroponics-input="at"
              style={{ marginLeft: 6 }}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            ロット (任意)
            <select
              value={readingBatch}
              onChange={(e) => setReadingBatch(e.target.value)}
              data-hydroponics-input="batchId"
              style={{ marginLeft: 6 }}
            >
              <option value="">指定しない</option>
              {batches.items.map((b) => (
                <option key={b.id} value={b.id}>
                  {batchIdText(b.id)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8 }}>
          {READING_FIELDS.map((f) => {
            const spec = READING_FIELD_SPECS[f];
            return (
              <label key={f} style={{ fontSize: 12, display: 'block' }}>
                {spec.label}
                {spec.unit === '' ? '' : ` (${spec.unit})`}
                <input
                  type="text"
                  inputMode="decimal"
                  value={readingForm[f]}
                  onChange={(e) => setReadingForm((v) => ({ ...v, [f]: e.target.value }))}
                  placeholder={`${spec.plausibleMin}〜${spec.plausibleMax}`}
                  data-hydroponics-input={f}
                  style={{ width: '100%', marginTop: 2 }}
                />
              </label>
            );
          })}
        </div>
        <label style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
          メモ (任意)
          <input
            type="text"
            value={readingNote}
            onChange={(e) => setReadingNote(e.target.value)}
            data-hydroponics-input="note"
            style={{ width: '100%', marginTop: 2 }}
          />
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {MAX_HYDROPONICS_NOTE_CHARS.toLocaleString('en-US')} 字まで (超えると保存しません)
          </span>
        </label>
        <button
          type="button"
          data-hydroponics-save="reading"
          disabled={readingGuard.busy}
          onClick={() => void readingGuard.run(saveReading)}
          style={{ marginTop: 10 }}
        >
          {readingGuard.busy ? '保存中…' : '測定を記録'}
        </button>
        {readingError !== null && (
          <p data-hydroponics-error="reading" style={{ color: 'var(--danger)', fontSize: 13 }}>
            ⚠ {readingError}
          </p>
        )}
        {readingOk !== null && (
          <p data-hydroponics-ok="reading" style={{ color: 'var(--success)', fontSize: 13 }}>
            ✅ {readingOk}
          </p>
        )}
      </Section>

      {/* --- 栽培ロット ----------------------------------------------- */}
      <Section title="栽培ロット" count={batches.items.length}>
        {batches.items.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 12px' }}>
            ロットがまだありません。播種日と品目を入れると、定植・収穫・養液交換の予定が出ます。
          </p>
        ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>ロット</th>
                <th style={thStyle}>品目</th>
                <th style={thStyle}>状態</th>
                <th style={thStyle}>播種</th>
                <th style={thStyle}>定植予定</th>
                <th style={thStyle}>収穫予定</th>
                <th style={thStyle}>養液交換</th>
                <th style={thStyle}>K 抜き切替</th>
                <th style={thStyle} />
              </tr>
            </thead>
            <tbody>
              {batches.items.map((b) => {
                const crop = findCrop(crops, b.cropId);
                const sched = crop === undefined ? null : batchSchedule(b, crop);
                const kSwitch =
                  sched === null || input.settings.lowPotassiumSwitchDays === null
                    ? null
                    : lowPotassiumSwitchDate(sched, input.settings.lowPotassiumSwitchDays);
                return (
                  <tr key={b.id} data-hydroponics-batch={b.id}>
                    <td style={tdStyle}>{batchIdText(b.id)}</td>
                    <td style={tdStyle}>{crop?.label ?? `(${cropIdText(b.cropId)} — 見つかりません)`}</td>
                    <td style={tdStyle}>{BATCH_STATE_LABELS[b.state]}</td>
                    <td style={tdStyle}>{b.sowDate}</td>
                    <td style={tdStyle}>{sched?.transplantDue ?? '—'}</td>
                    <td style={tdStyle}>
                      {sched?.harvestDue ?? '—'}
                      {sched?.harvestCountedFrom === 'actual-transplant' ? ' (実績起算)' : ''}
                    </td>
                    <td style={tdStyle}>
                      {nextSolutionChange(b, input.settings.solutionChangeIntervalDays) ?? '—'}
                    </td>
                    <td style={tdStyle}>{input.settings.lowPotassium ? (kSwitch ?? '—') : '—'}</td>
                    <td style={tdStyle}>
                      <button
                        type="button"
                        data-hydroponics-remove-batch={b.id}
                        disabled={removeGuard.busy}
                        onClick={() => void removeGuard.run(() => removeBatch(b.id))}
                        style={{ color: 'var(--danger)' }}
                      >
                        {removeGuard.busy ? '削除中…' : '削除'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {batches.unreadable > 0 && (
          <p data-hydroponics-unreadable-batches style={{ fontSize: 12, color: 'var(--danger)', marginTop: 8 }}>
            ⚠ 保存されているロットのうち {batches.unreadable} 件は読めませんでした。
          </p>
        )}

        {/*
          **品目はここで増やす・減らす** (2026-11-19)。それまでこの欄は経営サマリーの試算の中に
          だけ在り、ロットを足そうとして品目が無い人は画面を移って探すことになっていた。
          一覧が保管層から届くまでは出さない —— 届く前の一覧は参考値の品目である。
        */}
        {!cropList.loading && crops.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <CropListEditor
              crops={crops}
              changeCrops={cropList.changeCrops}
              seed={findCrop(crops, batchCropId) ?? crops[0]!}
              onAdded={(added) => {
                // 足した品目をロットの品目に選ぶ (足した直後に使うのが普通なので)。
                setBatchForm((f) => ({ ...f, cropId: added.id }));
                return `「${added.label}」を足して、下のロットの品目に選びました。`;
              }}
              removedNote={(id) => removedCropLotsNote(batches.items.filter((b) => b.cropId === id).length)}
            />
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <label style={{ fontSize: 12 }}>
            ロット名
            <input
              type="text"
              value={batchForm.id}
              onChange={(e) => setBatchForm((f) => ({ ...f, id: e.target.value }))}
              data-hydroponics-input="batch-id"
              style={{ marginLeft: 6 }}
            />
            {/*
              **`maxLength` は持たない** (2026-09-13 · パス 197)。ブラウザは超えた
              貼り付けを黙って切るので、切られたロット名がそのまま保存される。
              天井は `hydroponicsLog.ts` の `parseBatch` が断り、超過は
              `CeilingNotice` が述べる。
            */}
            <CeilingNotice label="ロット名" value={batchForm.id} max={MAX_BATCH_ID_CHARS} />
          </label>
          <label style={{ fontSize: 12 }}>
            品目
            <select
              value={batchCropId}
              onChange={(e) => setBatchForm((f) => ({ ...f, cropId: e.target.value }))}
              data-hydroponics-input="batch-crop"
              style={{ marginLeft: 6 }}
            >
              {crops.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: 12 }}>
            播種日
            <input
              type="date"
              value={batchForm.sowDate}
              onChange={(e) => setBatchForm((f) => ({ ...f, sowDate: e.target.value }))}
              data-hydroponics-input="batch-sow"
              style={{ marginLeft: 6 }}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            パネル枚数
            <input
              type="text"
              inputMode="numeric"
              value={batchForm.panels}
              onChange={(e) => setBatchForm((f) => ({ ...f, panels: e.target.value }))}
              data-hydroponics-input="batch-panels"
              style={{ marginLeft: 6, width: 80 }}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            状態
            <select
              value={batchForm.state}
              onChange={(e) => setBatchForm((f) => ({ ...f, state: e.target.value as BatchState }))}
              data-hydroponics-input="batch-state"
              style={{ marginLeft: 6 }}
            >
              {(Object.keys(BATCH_STATE_LABELS) as BatchState[]).map((s) => (
                <option key={s} value={s}>
                  {BATCH_STATE_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: 12 }}>
            定植日 (済みなら)
            <input
              type="date"
              value={batchForm.transplantedDate}
              onChange={(e) => setBatchForm((f) => ({ ...f, transplantedDate: e.target.value }))}
              data-hydroponics-input="batch-transplanted"
              style={{ marginLeft: 6 }}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            養液交換日 (最後)
            <input
              type="date"
              value={batchForm.solutionChangedDate}
              onChange={(e) => setBatchForm((f) => ({ ...f, solutionChangedDate: e.target.value }))}
              data-hydroponics-input="batch-changed"
              style={{ marginLeft: 6 }}
            />
          </label>
        </div>
        <button
          type="button"
          data-hydroponics-save="batch"
          // 品目の一覧が届くまで足さない —— 届く前の一覧 (参考値) の品目でロットを作ると、
          // 自分の一覧に無い品目のロットになりうる (パス 500)。
          disabled={batchGuard.busy || cropList.loading || charsOverCeiling(batchForm.id, MAX_BATCH_ID_CHARS) > 0}
          onClick={() => void batchGuard.run(saveBatch)}
          style={{ marginTop: 10 }}
        >
          {batchGuard.busy ? '保存中…' : 'ロットを追加'}
        </button>
        {batchError !== null && (
          <p data-hydroponics-error="batch" style={{ color: 'var(--danger)', fontSize: 13 }}>
            ⚠ {batchError}
          </p>
        )}
        {batchOk !== null && (
          <p data-hydroponics-ok="batch" style={{ color: 'var(--success)', fontSize: 13 }}>
            ✅ {batchOk}
          </p>
        )}
      </Section>

      {/* --- 運転の設定 ----------------------------------------------- */}
      <Section title="運転の設定">
        <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 8px' }}>
          <strong>タンク容量・原液の EC 上昇率・アルカリ度を入れると、調製の量が出ます。</strong>
          入れていない間は「量は出せません」と足りない物の名前を出します —— 推定値では養液を壊すので
          出しません。
        </p>
        <details data-hydroponics-settings-table>
          <summary>今の設定を見る（{settingRows.length} 項目）</summary>
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>項目</th>
              <th style={thStyle}>今の値</th>
            </tr>
          </thead>
          <tbody>
            {settingRows.map(([k, v]) => (
              <tr key={k}>
                <td style={tdStyle}>{k}</td>
                <td style={tdStyle} data-hydroponics-setting={k}>
                  {v}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </details>
        {!controlOpen ? (
          <button
            type="button"
            data-hydroponics-edit-control
            disabled={!controlForm.ready}
            onClick={openControlForm}
            style={{ marginTop: 10 }}
          >
            設定を変更
          </button>
        ) : (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                gap: 8,
                marginTop: 10,
              }}
            >
              {(Object.keys(HYDROPONICS_CONTROL_SPECS) as readonly ControlFieldKey[]).map((k) => (
                <div key={k} data-hydroponics-control-field={k}>
                  <GuardedNumber
                    spec={HYDROPONICS_CONTROL_SPECS[k]}
                    value={controlForm.form[k] ?? ''}
                    onChange={(v) => controlForm.update((prev) => ({ ...prev, [k]: v }))}
                  />
                </div>
              ))}
            </div>
            <button
              type="button"
              data-hydroponics-save="control"
              disabled={controlGuard.busy}
              onClick={() => void controlGuard.run(saveControl)}
              style={{ marginTop: 10 }}
            >
              {controlGuard.busy ? '保存中…' : '設定を保存'}
            </button>
            <button type="button" onClick={closeControlForm} style={{ marginLeft: 8 }}>
              取消
            </button>
            <ChangedLatestNote
              changed={controlForm.changed}
              what="運転の設定"
              then="もう一度「設定を保存」を押すと、この欄の内容で上書きします。"
              onLoadSaved={() => controlForm.loadSaved()}
            />
          </>
        )}
        {controlOutOfRangeNote !== null && (
          <p
            data-hydroponics-control-out-of-range
            role="alert"
            style={{ color: 'var(--warning)', fontSize: 13 }}
          >
            ⚠ {controlOutOfRangeNote}
          </p>
        )}
        {controlError !== null && (
          <p data-hydroponics-error="control" style={{ color: 'var(--danger)', fontSize: 13 }}>
            ⚠ {controlError}
          </p>
        )}
        {controlOk !== null && (
          <p data-hydroponics-ok="control" style={{ color: 'var(--success)', fontSize: 13 }}>
            ✅ {controlOk}
          </p>
        )}
      </Section>

      {/* --- 測定項目の台帳 ------------------------------------------- */}
      <Section title="測定項目の台帳" count={data.fields.length}>
        <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 8px' }}>
          「妥当範囲」は<strong>桁誤りと測定器の異常を止める幅</strong>で、栽培上の適正域では
          ありません (適正域は品目と上の設定で決まります)。
        </p>
        {data.fields.length > 0 && (
        <details data-hydroponics-ledger-table>
          <summary>台帳を見る（{data.fields.length} 項目）</summary>
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>項目</th>
              <th style={thStyle}>単位</th>
              <th style={thStyle}>妥当範囲</th>
              <th style={thStyle}>目標域の出所</th>
              <th style={thStyle}>根拠</th>
            </tr>
          </thead>
          <tbody>
            {data.fields.map((f) => (
              <tr key={f.field} data-hydroponics-ledger={f.field}>
                <td style={tdStyle}>{f.label}</td>
                <td style={tdStyle}>{f.unit === '' ? '—' : f.unit}</td>
                <td style={tdStyle}>
                  {f.plausibleMin}〜{f.plausibleMax}
                </td>
                <td style={tdStyle}>{f.targetFrom === 'crop' ? '品目ごと' : '栽培室ごと'}</td>
                <td style={tdStyle}>{f.basis === 'sourced' ? '出典あり' : '目安'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </details>
        )}
        {data.fields.length === 0 && (
          <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            台帳を取得できていません ({label('ec')} などの一覧は「更新」で読み直せます)。
          </p>
        )}
      </Section>
    </>
  );
}
