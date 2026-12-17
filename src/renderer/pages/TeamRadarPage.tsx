import { useEffect, useMemo, useRef, useState } from 'react';
import { takeNavigationIntent } from '../navigate';
import { TEAM_RADAR_VIEWS, type TeamRadarViewKey } from '../data/screenViews';
import { SNAPSHOT } from '../data/snapshot';
import { Section, StatusBar } from '../components/StatusBar';
import { ExportActions } from '../components/ExportActions';
import { useServiceData } from '../hooks/useServiceData';
import { charsOverCeiling, clampToCeiling, clampedCeilingNote } from '../../shared/inputCeiling';
import { CeilingNotice } from '../components/CeilingNotice';
import { buildTeamEmotionRadar, teamEmotionSummary, type MemberEmotion } from '../data/teamEmotionRadar';
import {
  SCORE_MAX as MEMBER_SCORE_MAX,
  SCORE_MIN as MEMBER_SCORE_MIN,
  buildTeamCare,
  isEvaluatedScore,
  unevaluatedAxesNote,
  type CarePriority,
} from '../data/memberCare';
import { newMemberScores, sanitizeRadarDraft, type RadarDraft, type TeamMember } from '../data/teamRadarDraft';
import { readLocalJson, writeLocalJson, type LocalReadResult, type LocalWriteResult } from '../data/localWrite';
import { exportSavedNote, exportWarning } from '../data/exportOutcome';
import type { ActionData } from '../../shared/actionData';
// スナップショットの形は shared が 1 つだけ持つ (パス 120 までは画面が写しを持っていた —— パス 62 / 116 の形)。
import {
  MAX_AXIS_LABEL_CHARS,
  MAX_CHART_TITLE_CHARS,
  MAX_DEPARTMENT_CHARS,
  MAX_EVALUATED_AT_CHARS,
  MAX_MEMBER_NAME_CHARS,
  MAX_MEMBER_NOTE_CHARS,
  type TeamRadarSnapshot,
} from '../../shared/teamRadarState';
import { DESKTOP_PATHS, exportDestinationNote } from '../../shared/buildDestinations';
import { useBuildKind } from '../hooks/useBuildKind';
import { omittedRadarNote, planRadarPlot } from '../../shared/radarPlot';
import { axisPoint, colorFor } from '../../shared/teamRadarSvg';
import { externalTextOnOneLine } from '../data/assistantMarkdown';


const AXES_FALLBACK = ['営業力', '顧客対応力', 'プレゼン力', '交渉力', '顧客管理力'];
const TITLE_FALLBACK = '営業チーム強み・弱みシート';
// 評点の範囲は `shared/teamRadarState.ts` の 1 か所が持つ (`data/memberCare.ts` は再輸出 ——
// パス 493g まで memberCare が別の写しを持ち、入力欄の min / max だけがそちらを読んでいた)。
const SCORE_MAX = MEMBER_SCORE_MAX;

/** 名前編集の下書き (タイトル・軸名・メンバー等) を localStorage に保持する。
 *  ブラウザ standalone では保存アクションが使えない環境もあるため、
 *  リロードしても編集した名前が消えないようにするのが目的。 */
const DRAFT_KEY = 'servicehub.teamradar.draft.v1';

/**
 * 下書きを読む。**「保存領域が読めなかった」を「下書きが無い」に畳まない** (パス 160)。
 *
 * 2026-09-12 まで `catch { return {} }` で、Web Storage を拒む端末では
 * 編集した氏名・軸名が戻らず、**同梱の見本のチームが出て**「リロードしても消えない」
 * という前提だけが残った。下の `saveDraft` の注記が「打ち込ませておいて消えるのが
 * 最悪」と書いている、その 6 行上に在った —— パス 74 は書き込み側だけを直した。
 * 形の検査 (`sanitizeRadarDraft`) はそのまま通す。
 */
function loadDraft(): LocalReadResult<RadarDraft> {
  return readLocalJson(DRAFT_KEY, sanitizeRadarDraft);
}

/**
 * 下書きを保存する。**失敗を黙って捨てない** —— 「リロードしても消えない」前提で
 * 打ち込ませておいて消えるのが最悪なので、書けなかったら画面に出す
 * (2026-09-06。理由の分類は `data/localWrite.ts`)。
 */
function saveDraft(draft: RadarDraft): LocalWriteResult {
  return writeLocalJson(DRAFT_KEY, draft);
}
// 色と頂点の位置は、書き出す SVG (`shared/teamRadarSvg.ts`) と同じ関数を読む (パス 493g)。
// それまで画面は PALETTE と axisPoint の写しを持っており、片方の色や角度を変えると
// 画面で見た図と書き出して人に渡す図が食い違う形だった。

/**
 * レーダーに描けるメンバー。**軸の値は `null` を取りうる** (感情レーダーは
 * 記録が無い軸を `null` で返す)。才能レーダー側は常に数なので、
 * `TeamMember` はそのまま代入できる (`number[]` は `(number | null)[]` に入る)。
 */
interface PlottableMember {
  readonly id: string;
  readonly name: string;
  readonly scores: readonly (number | null)[];
}

function RadarChart({
  axes,
  members,
  size = 520,
}: {
  axes: readonly string[];
  members: readonly PlottableMember[];
  size?: number;
}) {
  const cx = size / 2;
  const cy = size / 2 + 8;
  const radius = size * 0.36;
  const rings: number[] = [1, 2, 3, 4, 5];
  // viewBox + width:100% で「コンテナ幅に合わせて縮む」レスポンシブ SVG にする。
  // 固定 width/height だと狭い画面で見切れるため、最大幅だけ size に制限する。
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="チームレーダーチャート"
      preserveAspectRatio="xMidYMid meet"
      style={{
        background: 'transparent',
        display: 'block',
        width: '100%',
        maxWidth: size,
        height: 'auto',
        margin: '0 auto',
        // 軸の名前は図の端ぎりぎりに置くので、狭い枠では数 px だけ図の箱を越える。箱で切らない (スマホ幅で 2px 切れていた)。
        overflow: 'visible',
      }}
    >
      {rings.map((lvl) => {
        const pts: string[] = [];
        for (let i = 0; i < axes.length; i++) {
          const p = axisPoint(cx, cy, radius, i, axes.length, lvl);
          pts.push(p.x.toFixed(1) + ',' + p.y.toFixed(1));
        }
        const lp = axisPoint(cx, cy, radius, 0, axes.length, lvl);
        return (
          <g key={lvl}>
            <polygon points={pts.join(' ')} fill="none" stroke="#e8d5e2" strokeDasharray="3,3" />
            <text x={lp.x + 8} y={lp.y} fontSize={10} fill="var(--text-muted)" textAnchor="start">
              {lvl}
            </text>
          </g>
        );
      })}
      {axes.map((label, i) => {
        const outer = axisPoint(cx, cy, radius, i, axes.length, SCORE_MAX);
        const lp = axisPoint(cx, cy, radius * 1.12, i, axes.length, SCORE_MAX);
        const anchor =
          Math.abs(lp.x - cx) < 8 ? 'middle' : lp.x > cx ? 'start' : 'end';
        return (
          <g key={i}>
            <line x1={cx} y1={cy} x2={outer.x} y2={outer.y} stroke="#e8d5e2" />
            <text x={lp.x} y={lp.y} fontSize={13} fill="var(--text)" textAnchor={anchor} dominantBaseline="middle">
              {label}
            </text>
          </g>
        );
      })}
      {planRadarPlot(axes, members).drawable.map((m, idx) => {
        const c = colorFor(idx);
        /*
         * **値の無い軸が 1 つでもあれば、その人の多角形は描かない。**
         * `?? 0` を当てると欠けた頂点が中心に落ち、「その軸が最低」という
         * 幾何になる (パス 59: 0 は座標に入ると主張ではなく幾何になる)。
         * 閉じた多角形は全軸に頂点を要求するので、部分的に描くこともできない
         * —— 描かずに、誰の何が欠けているかを図の外で名指しする。
         *
         * **判断は `shared/radarPlot.ts` の 1 つ** (パス 190)。ここで `null` だけを
         * 見ていた間、**未評価の `0` は中心に描かれていた** —— 同じ画面の評点の欄が
         * `isEvaluatedScore` を見て「—」と刷っているその横で。図が呼ぶ側に依らず
         * 守るため、`planRadarPlot` はこの中で呼ぶ (呼ぶ側の渡し方を信じない)。
         */
        const vals = m.scores;
        const pts = vals.map((v, i) => {
          const p = axisPoint(cx, cy, radius, i, axes.length, v);
          return p.x.toFixed(1) + ',' + p.y.toFixed(1);
        });
        return (
          <g key={m.id}>
            <polygon points={pts.join(' ')} fill={c.fill} stroke={c.stroke} strokeWidth={2} />
            {vals.map((v, i) => {
              const p = axisPoint(cx, cy, radius, i, axes.length, v);
              return <circle key={i} cx={p.x} cy={p.y} r={3} fill={c.stroke} />;
            })}
          </g>
        );
      })}
    </svg>
  );
}

function uniqueId(name: string, existing: string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'member';
  let id = base;
  let i = 1;
  while (existing.includes(id)) {
    i++;
    id = base + '-' + i;
  }
  return id;
}

/** 移動の指示の `view` から最初に出す面を決める (読めない物はスキル)。 */
export function initialTeamRadarView(view: unknown): TeamRadarViewKey {
  const hit = TEAM_RADAR_VIEWS.find((v) => v.key === view);
  return hit ? hit.key : 'skill';
}

export function TeamRadarPage() {
  // 4 つの区画を 3 つの面に分けて切り替える (2026-12-13 · スマホで約 4.6 枚あった)。どの面も描いたまま (`hidden`)。
  // 名前の変更と保存・書き出しは面の外 (どの面からでも使う)。
  const [intent] = useState(() => takeNavigationIntent('teamradar'));
  const [trView, setTrView] = useState(() => initialTeamRadarView(intent?.view));
  const panel = (key: TeamRadarViewKey) => ({ 'data-teamradar-panel': key, hidden: trView !== key });
  /** どの実行形態か (パス 161)。分かるまでは null —— 実行形態に依る文を出さない。 */
  const buildKind = useBuildKind();
  const { data, source, payloadIsMock, status, errorMessage, errorKind, refresh } = useServiceData<TeamRadarSnapshot>(
    'teamradar',
    SNAPSHOT.teamradar,
  );

  // 初回マウント時に localStorage の下書きを優先して復元する
  // (チャート名・軸名・メンバー名を「任意で変更して残せる」ようにするため)。
  const restored = useRef(loadDraft());
  const draft = useRef(restored.current.value);
  /** 保存領域を読めなかった理由 (`null` なら読めている)。「消えない」の前提と対にする。 */
  const draftUnreadable = restored.current.message;
  const [title, setTitle] = useState(draft.current.title ?? TITLE_FALLBACK);
  const [department, setDepartment] = useState(draft.current.department ?? data.department);
  const [evaluatedAt, setEvaluatedAt] = useState(draft.current.evaluatedAt ?? data.evaluatedAt);
  const [members, setMembers] = useState<TeamMember[]>(() =>
    draft.current.members && draft.current.members.length > 0
      ? draft.current.members
      : (structuredClone(data.members) as TeamMember[]),
  );
  /**
   * **マウント時、画面の内容がこの端末の下書きから来たか** (2026-09-20 · パス 335)。
   * 読めなかった保存値の注記が「何を表示しているか」を言うために要る。ref なのは
   * 表示のためだけの事実で、再描画の引き金にならないほうが正しいから。
   */
  const startedFromDraft = useRef(
    draft.current.members !== undefined && draft.current.members.length > 0,
  );
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [lastExport, setLastExport] = useState<{ path: string; bytes: number; saved?: string; warning?: string } | null>(null);
  // 感情ウェルビーイング連携: メンバーごとの「今日の気分」(1-5)。
  const [moods, setMoods] = useState<Record<string, number>>({});

  const emotionRadar = useMemo(() => {
    const memberEmotions: MemberEmotion[] = members.map((m) => ({
      id: m.id,
      name: m.name,
      // **記録していない人に中立の 3 を代入しない。** 2026-09-09 まで
      // `moods[m.id] ?? 3` で、気分を入れていないメンバーが「3 と記録した人」と
      // 区別できない形で平均に入っていた —— 中立を測定値として出す形
      // (パス 64 と同型)。記録が無ければ**空で渡す**と、値の層が軸ごとに
      // `null` を返し、図から外して名指しで断る。
      moods: moods[m.id] === undefined ? [] : [{ score: moods[m.id]!, note: '' }],
      // 本文解析はこの画面からは渡していない (前向きの軸は入力が無いので
      // `buildTeamEmotionRadar` が軸ごと落とす)。
      analyses: [],
    }));
    return buildTeamEmotionRadar(memberEmotions);
  }, [members, moods]);
  const emotionRadarMembers = useMemo(
    () => emotionRadar.members.map((m) => ({ id: m.id, name: m.name, scores: [...m.scores] })),
    [emotionRadar],
  );

  // Sync local state when the snapshot refreshes (live fetch).
  // 初回 (マウント直後の snapshot) では localStorage の下書きを潰さないようスキップする。
  const isFirstDataSync = useRef(true);
  useEffect(() => {
    if (isFirstDataSync.current) {
      isFirstDataSync.current = false;
      return;
    }
    /*
     * **見本で、利用者の編集中の内容を置き換えない** (2026-09-20 · パス 335)。
     *
     * この効果は 2026-09 まで `data` が変わるたびに無条件で画面の状態を上書きして
     * いた。その直後に下の保存の効果が走るので、**上書きされた内容がそのまま
     * `servicehub.teamradar.draft.v1` へ書かれる** —— 利用者が何も押していなくても
     * 端末に残っていた編集内容が消える。実測 (jsdom · 下書きに 1 名を入れて「更新」を
     * 1 回押す):
     *
     * ```
     *   stored='saved'      → 下書きは保存した物で置き換わる     (筋が通る)
     *   stored='none'       → 下書きは**同梱の見本 3 人**で置き換わる  ← 消える
     *   stored='unreadable' → 下書きは**同梱の見本 3 人**で置き換わる  ← 消える
     * ```
     *
     * 見本は `buildTeamRadarSnapshot` が `DEFAULT_TEAM_RADAR_STATE` から組む飾りで、
     * 利用者の物ではない。**利用者の物でない値を、利用者の保管場所へ書いてはいけない**
     * —— パス 120 (バッジと注記)・パス 121 (人材育成)・パス 309 (銘柄) と同じ家系で、
     * この画面だけは「言い分ける」ところまでしか直っておらず、**書き戻す側**が残っていた。
     * 同じモジュールの下 (パス 160) が「読めていない下書きを書き戻さない」と言っているのと
     * 対になる規則である: 読めない物は書き戻さない / 見本は書き戻さない。
     *
     * 保存の直後の `refresh()` は `stored: 'saved'` を返すので、「保存した物が戻ってくる」
     * 振る舞いは変わらない (e2e の ★ がそれを押さえている)。
     */
    if (data.stored !== 'saved') return;
    setDepartment(data.department);
    setEvaluatedAt(data.evaluatedAt);
    setMembers(structuredClone(data.members) as TeamMember[]);
  }, [data]);

  // 軸の名前も任意で変更できるようにする (本数は snapshot の定義どおり固定)。
  const baseAxes = useMemo(
    () => (data.axes && data.axes.length > 0 ? [...data.axes] : [...AXES_FALLBACK]),
    [data.axes],
  );
  const [axes, setAxes] = useState<string[]>(() =>
    draft.current.axes && draft.current.axes.length === baseAxes.length ? draft.current.axes : baseAxes,
  );
  /**
   * **天井を超えた欄が 1 つでもあれば保存させない** (2026-09-13 · パス 197)。
   * 以前は `maxLength` が打ち止めていたので、ここに関門は無かった ——
   * そして `maxLength` は関門ではないので (実機 chromium で実測)、
   * 切られた値が保存へ流れていた。
   */
  const fieldsOverCeiling =
    charsOverCeiling(title, MAX_CHART_TITLE_CHARS) > 0
    || charsOverCeiling(department, MAX_DEPARTMENT_CHARS) > 0
    || charsOverCeiling(evaluatedAt, MAX_EVALUATED_AT_CHARS) > 0
    || axes.some((a) => charsOverCeiling(a, MAX_AXIS_LABEL_CHARS) > 0)
    || members.some((m) => charsOverCeiling(m.name, MAX_MEMBER_NAME_CHARS) > 0);

  /** 才能レーダーで描ける人・描けない人 (凡例と注記が読む)。判断は shared の 1 つ。 */
  const skillPlan = useMemo(() => planRadarPlot(axes, members), [axes, members]);
  const skillPlanNote = useMemo(() => omittedRadarNote(skillPlan), [skillPlan]);

  function updateAxis(axisIdx: number, name: string) {
    setAxes((prev) => {
      const next = [...prev];
      next[axisIdx] = name;
      return next;
    });
  }

  // 名前まわりの編集は自動で localStorage に保存 (リロードしても消えない)。
  /** 保存できなかった理由 (undefined なら保存できている)。 */
  const [saveError, setSaveError] = useState<string>();
  useEffect(() => {
    /*
     * **読めていない下書きを書き戻さない** (パス 160)。読めなければ画面は
     * 見本のチームから始まるので、そのまま保存すると**保存済みの下書きを
     * 見本で上書きする**。読みを断った localStorage は書きも断るので、
     * 止めても失う物は無い。
     */
    if (draftUnreadable !== null) return;
    const r = saveDraft({ title, axes, department, evaluatedAt, members });
    setSaveError(r.ok ? undefined : externalTextOnOneLine(r.message));
  }, [title, axes, department, evaluatedAt, members, draftUnreadable]);

  // 評価 × ケア支援: スキルスコア + 気分から 1on1 支援レポートを組み立てる。
  const teamCare = useMemo(
    () =>
      buildTeamCare(
        members.map((m) => ({
          id: m.id,
          name: m.name,
          scores: m.scores,
          // **記録が無い人の気分を発明しない。** パス 65 は感情レーダー側の
          // 同じ `?? 3` を直したが**ここを取りこぼした** —— しかもこちらは
          // 「誰に声をかけるか」を決める面で、より重い。
          moods: moods[m.id] === undefined ? [] : [{ score: moods[m.id]!, note: '' }],
          analyses: [],
        })),
        axes,
      ),
    [members, moods, axes],
  );

  function updateScore(memberIdx: number, axisIdx: number, value: number) {
    setMembers((prev) => {
      const next = [...prev];
      const m = { ...next[memberIdx]! };
      const scores = [...m.scores];
      scores[axisIdx] = value;
      m.scores = scores;
      next[memberIdx] = m;
      return next;
    });
  }

  function updateName(memberIdx: number, name: string) {
    setMembers((prev) => {
      const next = [...prev];
      next[memberIdx] = { ...next[memberIdx]!, name };
      return next;
    });
  }

  /** 直前の付箋コメントで天井を超えて落ちた字数 (どの欄かも覚える)。 */
  const [noteOver, setNoteOver] = useState<{ member: number; axis: number; over: number } | null>(null);

  function updateNote(memberIdx: number, axisIdx: number, text: string) {
    /*
     * **天井は台帳から読み、落とした分は言う** (2026-09-12 · パス 174)。
     *
     * ここは `text.slice(0, 200)` と**数を写して**いた —— 同じファイルが
     * `MAX_MEMBER_NOTE_CHARS` を import して `maxLength` と placeholder に使っている
     * のに。定数を動かすと欄は新しい長さを受け取るのに、state は 200 字へ黙って切る。
     *
     * `maxLength` も外した。付いていると**貼り付けをブラウザが先に切る**ので、
     * 切れたことが React まで届かず「落とした分を言う」ことが原理的にできない
     * (パス 167 が業務メモで決めた形。`ServiceActionPanel` も `maxLength` を持たない)。
     */
    const over = charsOverCeiling(text, MAX_MEMBER_NOTE_CHARS);
    setNoteOver(over === 0 ? null : { member: memberIdx, axis: axisIdx, over });
    setMembers((prev) => {
      const next = [...prev];
      const m = { ...next[memberIdx]! };
      const notes = { ...(m.notes ?? {}) };
      if (text.length === 0) delete notes[axisIdx];
      // 文字境界で切る (パス 195 —— `slice` はサロゲート対を割る)。
      else notes[axisIdx] = clampToCeiling(text, MAX_MEMBER_NOTE_CHARS);
      m.notes = notes;
      next[memberIdx] = m;
      return next;
    });
  }

  function addMember() {
    const name = 'メンバー' + (members.length + 1);
    const id = uniqueId(name, members.map((m) => m.id));
    setMembers((prev) => [...prev, { id, name, scores: newMemberScores(), notes: {} }]);
  }

  function removeMember(idx: number) {
    setMembers((prev) => prev.filter((_, i) => i !== idx));
  }

  async function saveAll() {
    setSaveBusy(true);
    setSaveMsg(null);
    try {
      // **軸名も保存する** (パス 190) —— それまで軸名はブラウザの下書きにしか残らず、
      // デスクトップの保存にも書き出す SVG にも 1 文字も届いていなかった。
      const r = await window.serviceHub.invoke<ActionData<'teamradar/save-state'>>('teamradar', 'save-state', {
        department,
        evaluatedAt,
        members,
        axes,
      });
      if (r.ok) {
        setSaveMsg('保存しました');
        refresh();
      } else {
        setSaveMsg('保存失敗: ' + externalTextOnOneLine(r.message));
      }
    } catch (e) {
      setSaveMsg('保存失敗: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setSaveBusy(false);
    }
  }

  async function exportSvg() {
    setExportBusy(true);
    setExportMsg(null);
    setLastExport(null);
    try {
      /*
       * **画面が見ている図をそのまま送る** (パス 190)。
       *
       * 2026-09-12 まで送っていたのは `title` だけで、デスクトップ版は本体を
       * 保存済み状態から読んでいた —— 1 枚の SVG がタイトル行に編集後の部署・
       * 評価時点を、ヘッダ行に保存済みの部署・評価時点を載せ、まだ保存していなければ
       * 同梱の見本 3 人が書き出された。ブラウザ版は画面の SVG をそのまま出すので
       * 正しく、**デスクトップ版だけが食い違っていた**。
       */
      const r = await window.serviceHub.invoke<ActionData<'teamradar/export-svg'>>(
        'teamradar',
        'export-svg',
        {
          title: `${title}｜${department} (${evaluatedAt})`,
          chart: { department, evaluatedAt, members, axes },
        },
      );
      if (r.ok) {
        setLastExport({ path: r.data.path, bytes: r.data.bytes, saved: exportSavedNote(r.data), warning: exportWarning(r.data) });
      } else {
        setExportMsg('エクスポート失敗: ' + externalTextOnOneLine(r.message));
      }
    } catch (e) {
      setExportMsg('エクスポート失敗: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setExportBusy(false);
    }
  }

  return (
    <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
      <StatusBar
        who={`チームレーダーチャート · ${title}`}
        serviceId="teamradar"
        source={source}
        payloadIsMock={payloadIsMock}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        isConfigured
        onRefresh={refresh}
      />
      {/* 保存先が読めなかったときだけ出る (パス 120)。見本に化けたことを黙らない。 */}
      {data.storedNote !== null && (
        <div role="status" style={{ padding: '8px 12px', background: 'rgba(251, 191, 36, 0.08)', border: '1px solid var(--warning)', borderRadius: 6, fontSize: 12, color: 'var(--warning)', lineHeight: 1.5 }}>
          {/*
            * 注記の本文は「保存先で何が起きたか」だけ (shared)。**何を表示しているかは
            * 画面が言う** (パス 335) —— 下書きが在れば見本では置き換えないので、
            * 「見本を表示しています」は偽になる。
            */}
          ⚠ {data.storedNote}{' '}
          <span data-stored-fallback>
            {startedFromDraft.current
              ? 'この端末に残っていた編集中の内容は、そのままにしています。'
              : '見本を表示しています。'}
          </span>
        </div>
      )}

      <div
        style={{
          border: '1px solid var(--warning)',
          background: 'rgba(251, 191, 36, 0.08)',
          color: 'var(--warning)',
          padding: '10px 14px',
          borderRadius: 8,
          fontSize: 12,
          lineHeight: 1.5,
        }}
      >
        {/* 実行形態で書き出し先が違う (パス 161)。文面は shared/buildDestinations.ts。 */}
        <strong>Canva 連動:</strong> 「キャンバ (Canva) 用の画像 (SVG) を保存」ボタンで書き出します。
        {buildKind !== null && (
          <span data-export-destination>
            {' '}{exportDestinationNote(buildKind, DESKTOP_PATHS.teamRadarSvg)}
          </span>
        )}{' '}
        Canva のキャンバスに直接ドラッグ&ドロップして取り込めるベクター画像です。
      </div>

      <Section
        title={
          draftUnreadable !== null
            ? 'メタ情報 / 名前の変更（⚠ 保存した下書きを読み出せていません）'
            : 'メタ情報 / 名前の変更'
        }
        count={3 + axes.length}
      >
        {/* 読めていないことを先に言う (見本の氏名が出ている理由がこれである・パス 160)。 */}
        {draftUnreadable !== null && (
          <div
            role="alert"
            data-draft-unreadable
            style={{ fontSize: 12, color: 'var(--warning)', border: '1px solid var(--warning)', borderRadius: 4, padding: '6px 8px', marginBottom: 8, lineHeight: 1.6 }}
          >
            ⚠ {draftUnreadable}下に出ているのは同梱の見本で、この画面の編集はこの端末には残りません。
          </div>
        )}
        {saveError && (
          <div
        role="alert"
        data-save-error
        style={{ fontSize: 12, color: 'var(--danger)', border: '1px solid var(--danger)', borderRadius: 4, padding: '6px 8px', marginBottom: 8, lineHeight: 1.6 }}
          >
        ⚠ {saveError}
          </div>
        )}
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-mute)' }}>
            チャート名
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="チャート名"
              placeholder={TITLE_FALLBACK}
              style={{
                padding: '6px 10px',
                background: 'var(--bg-elev)',
                border: '1px solid var(--control-border)',
                borderRadius: 10,
                color: 'var(--text)',
                fontSize: 13,
                width: 260,
              }}
            />
            {/*
              **`maxLength` は持たない** (2026-09-13 · パス 197)。同じファイルの
              メモ欄は パス 174 で既に外してあり (貼り付けをブラウザが先に切るので)、
              残る 5 欄だけが属性のままだった。天井は `teamRadarState.ts` が断り、
              超過は `CeilingNotice` が述べる。
            */}
            <CeilingNotice label="チャート名" value={title} max={MAX_CHART_TITLE_CHARS} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-mute)' }}>
            部署
            <input
              type="text"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              style={{
                padding: '6px 10px',
                background: 'var(--bg-elev)',
                border: '1px solid var(--control-border)',
                borderRadius: 10,
                color: 'var(--text)',
                fontSize: 13,
                width: 200,
              }}
            />
            <CeilingNotice label="部署" value={department} max={MAX_DEPARTMENT_CHARS} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-mute)' }}>
            評価時点
            <input
              type="text"
              value={evaluatedAt}
              onChange={(e) => setEvaluatedAt(e.target.value)}
              placeholder="2035-04-15"
              style={{
                padding: '6px 10px',
                background: 'var(--bg-elev)',
                border: '1px solid var(--control-border)',
                borderRadius: 10,
                color: 'var(--text)',
                fontSize: 13,
                width: 160,
              }}
            />
            <CeilingNotice label="評価時点" value={evaluatedAt} max={MAX_EVALUATED_AT_CHARS} />
          </label>
        </div>
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 6 }}>
            レーダーの軸名（クリックして任意の名前に変更できます — チャートと編集欄に即時反映）
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {axes.map((axis, ai) => (
              <span key={ai} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <input
                type="text"
                value={axis}
                onChange={(e) => updateAxis(ai, e.target.value)}
                aria-label={`軸${ai + 1} の名前`}
                style={{
                  padding: '6px 10px',
                  background: 'var(--bg-elev)',
                  border: '1px solid var(--control-border)',
                  borderRadius: 10,
                  color: 'var(--text)',
                  fontSize: 13,
                  width: 140,
                }}
              />
              <CeilingNotice label={`軸${ai + 1} の名前`} value={axis} max={MAX_AXIS_LABEL_CHARS} />
              </span>
            ))}
            <button
              type="button"
              onClick={() => {
                setTitle(TITLE_FALLBACK);
                setAxes([...baseAxes]);
              }}
              title="チャート名と軸名を初期値に戻す"
              style={{
                padding: '6px 12px',
                background: 'transparent',
                border: '1px solid var(--border)',
                borderRadius: 999,
                color: 'var(--text-mute)',
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              名前を初期値に戻す
            </button>
          </div>
        </div>
      </Section>

      <div role="group" aria-label="チームレーダーの面" data-teamradar-views style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        {TEAM_RADAR_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={trView === v.key}
            data-teamradar-view={v.key}
            className={trView === v.key ? 'primary' : undefined}
            onClick={() => setTrView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div {...panel('skill')}>
      <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* flex:1 1 <basis> + minWidth:0 で、狭い画面では縦積み・広い画面では横並びに。
            minWidth:0 がないと中身(SVG 520px等)が縮まず画面外に見切れる。 */}
        <div style={{ flex: '1 1 340px', minWidth: 0 }}>
        <Section title="レーダーチャート プレビュー" count={members.length}>
          <div style={{ background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 10, padding: 16, maxWidth: '100%' }}>
            <RadarChart axes={axes} members={members} size={520} />
            {/* **図から消えた人を名指しする** (パス 190)。評点の欄は「—」と出すのに、
                図だけが未評価の 0 を中心に描いていた。凡例も描いた人だけにする ——
                色の丸が在るのに多角形が無い、が起きないように。 */}
            {skillPlanNote !== null && (
              <div
                data-skill-radar-omitted
                role="alert"
                style={{ fontSize: 11, color: 'var(--warning)', marginTop: 8, lineHeight: 1.6 }}
              >
                ⚠ {skillPlanNote}
              </div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 8 }}>
              {skillPlan.drawable.map((m, idx) => {
                const c = colorFor(idx);
                return (
                  <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text)' }}>
                    <span style={{ width: 10, height: 10, background: c.stroke, borderRadius: 5, display: 'inline-block' }} />
                    {m.name}
                  </div>
                );
              })}
            </div>
          </div>
        </Section>

        </div>

        <div style={{ flex: '1 1 380px', minWidth: 0 }}>
        <Section title="メンバー編集" count={members.length}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {members.map((m, idx) => {
              const c = colorFor(idx);
              return (
                <div
                  key={m.id}
                  style={{
                    border: '1px solid var(--border)',
                    borderLeft: '4px solid ' + c.stroke,
                    background: 'var(--bg-elev)',
                    borderRadius: 6,
                    padding: 10,
                  }}
                >
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                    <input
                      type="text"
                      value={m.name}
                      aria-label={`メンバー ${idx + 1} の名前`}
                      onChange={(e) => updateName(idx, e.target.value)}
                      style={{
                        flex: 1,
                        // 欄は縮められる (2026-12-17)。下限が無いと、狭いスマホでは隣の「削除」を枠の外へ押し出す (実測 360px で +33px)。
                        minWidth: 0,
                        padding: '4px 8px',
                        background: 'var(--bg)',
                        border: '1px solid var(--control-border)',
                        borderRadius: 10,
                        color: 'var(--text)',
                        fontSize: 13,
                      }}
                    />
                    <CeilingNotice label={`メンバー ${idx + 1} の名前`} value={m.name} max={MAX_MEMBER_NAME_CHARS} />
                    <button
                      onClick={() => removeMember(idx)}
                      style={{
                        padding: '4px 10px',
                        background: 'transparent',
                        border: '1px solid var(--border)',
                        borderRadius: 999,
                        color: 'var(--danger)',
                        cursor: 'pointer',
                        fontSize: 11,
                      }}
                    >
                      削除
                    </button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '90px minmax(0, 1fr) 30px', rowGap: 6, columnGap: 8, fontSize: 11 }}>
                    {axes.map((axis, ai) => (
                      <>
                        <div key={`l-${ai}`} style={{ color: 'var(--text-mute)', alignSelf: 'center' }}>{axis}</div>
                        <input
                          key={`s-${ai}`}
                          type="range"
                          aria-label={`${m.name.trim() === '' ? `メンバー ${idx + 1}` : m.name} · ${axis}の評価`}
                          min={MEMBER_SCORE_MIN}
                          max={SCORE_MAX}
                          step={1}
                          // 未評価は range の中間を掴ませる (input は値を持たないと動かない)。
                          // **表示は下の欄で「—」と出す** —— 同じ欠測を「3」と刷ると
                          // 平均が数える値 (未評価) と画面が見せる値が食い違う。
                          value={isEvaluatedScore(m.scores[ai]) ? m.scores[ai] : 3}
                          onChange={(e) => updateScore(idx, ai, Number.parseInt(e.target.value, 10))}
                          style={{ width: '100%' }}
                        />
                        <div key={`v-${ai}`} style={{ textAlign: 'right', color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
                          {isEvaluatedScore(m.scores[ai]) ? m.scores[ai] : '—'}
                        </div>
                      </>
                    ))}
                  </div>
                  <details style={{ marginTop: 8 }}>
                    <summary style={{ fontSize: 11, color: 'var(--text-mute)', cursor: 'pointer' }}>
                      付箋コメント ({Object.keys(m.notes ?? {}).length} 件)
                    </summary>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                      {axes.map((axis, ai) => (
                        <div key={ai} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <span style={{ width: 80, fontSize: 11, color: 'var(--text-mute)' }}>{axis}</span>
                          <input
                            type="text"
                            value={m.notes?.[ai] ?? ''}
                            aria-label={`${m.name.trim() === '' ? `メンバー ${idx + 1}` : m.name} · ${axis}の付箋コメント`}
                            onChange={(e) => updateNote(idx, ai, e.target.value)}
                            placeholder={`特徴・課題を ${MAX_MEMBER_NOTE_CHARS} 字以内`}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              padding: '5px 6px',
                              background: 'var(--bg)',
                              border: '1px solid var(--control-border)',
                              borderRadius: 3,
                              color: 'var(--text)',
                              fontSize: 11,
                            }}
                          />
                          {noteOver !== null && noteOver.member === idx && noteOver.axis === ai ? (
                            <span data-note-clamped style={{ color: 'var(--danger)', fontSize: 10, lineHeight: 1.4 }}>
                              ⚠ {clampedCeilingNote('付箋コメント', noteOver.over, MAX_MEMBER_NOTE_CHARS)}
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              );
            })}
            <button
              onClick={addMember}
              disabled={members.length >= 50}
              style={{
                padding: '8px 14px',
                background: 'var(--bg-elev)',
                border: '1px dashed var(--border)',
                borderRadius: 999,
                color: 'var(--text)',
                cursor: members.length >= 50 ? 'not-allowed' : 'pointer',
                fontSize: 12,
              }}
            >
              + メンバーを追加
            </button>
          </div>
        </Section>
        </div>
      </div>
      </div>

      <div {...panel('wellbeing')}>
        <Section title="感情ウェルビーイング・レーダー" count={members.length}>
          <div style={{ background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 10, padding: 16, maxWidth: '100%' }}>
            <p style={{ fontSize: 12, color: 'var(--text-mute)', margin: '0 0 12px', lineHeight: 1.6 }}>
              スキルのレーダーに加え、各メンバーの「今日の気分」から<strong>感情ウェルビーイング</strong>
              （活力・前向き・安定・余裕・回復力）を同じレーダーで可視化します。判定は感情解析エンジン
              （<code>emotionInsights</code>）由来で、声かけが必要そうなメンバーを抽出します。
            </p>
            <RadarChart axes={emotionRadar.axes} members={emotionRadarMembers} size={520} />
            {/* **図から消えた人を名指しする。** 描かないだけだと「その人は
                いない」か「調子が悪い」かを読み分けられない。理由の出どころは
                `buildTeamEmotionRadar` の `missingData` 1 本 (画面で再導出しない)。 */}
            {emotionRadar.missingData.length > 0 && (
              <div
                data-emotion-missing
                role="alert"
                style={{
                  fontSize: 11,
                  color: 'var(--text-mute)',
                  lineHeight: 1.6,
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  padding: '6px 10px',
                  marginTop: 8,
                }}
              >
                記録がまだ無いため、次のメンバーはレーダーに描いていません（低い評価ではありません）:{' '}
                {emotionRadar.missingData
                  .map((m) => `${m.name}（${m.axes.join('・')}）`)
                  .join('、')}
                。気分の記録が増えると自動で描かれます。
              </div>
            )}
            <p style={{ fontSize: 13, marginTop: 10 }}>{teamEmotionSummary(emotionRadar)}</p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
              {members.map((m) => (
                <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <span style={{ minWidth: 90 }}>{m.name}</span>
                  <span style={{ fontSize: 11, color: 'var(--text-mute)' }}>気分</span>
                  {[1, 2, 3, 4, 5].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setMoods((prev) => ({ ...prev, [m.id]: s }))}
                      aria-label={`${m.name} の気分 ${s}`}
                      style={{
                        minWidth: 30,
                        // **選んでいない物を選択済みに見せない。** 2026-09-09 まで
                        // `(moods[m.id] ?? 3) === s` で、未選択のときボタン「3」が
                        // 光っていた —— 読み手は「3 が選ばれている」と思って通り過ぎ、
                        // **記録が無いこと自体が画面から消えていた**。
                        background: moods[m.id] === s ? 'var(--accent)' : 'transparent',
                        color: moods[m.id] === s ? 'var(--on-accent)' : 'var(--text)',
                        borderColor: moods[m.id] === s ? 'var(--accent)' : 'var(--border)',
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              ))}
            </div>

            {emotionRadar.needsSupport.length > 0 ? (
              <div style={{ marginTop: 12, border: '1px solid var(--warning)', borderRadius: 8, padding: 10 }}>
                <strong style={{ fontSize: 13 }}>🫂 声かけをおすすめするメンバー</strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12, lineHeight: 1.7 }}>
                  {emotionRadar.needsSupport.map((s) => (
                    <li key={s.id}>
                      <strong>{s.name}</strong>: {s.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10 }}>
              ※ セルフケア・チームケア支援であり、診断や評価ではありません。
            </p>
          </div>
        </Section>

      </div>

      <div {...panel('care')}>
        <Section title="メンバーケア / 評価支援 — 個別面談 (one-on-one)" count={members.length}>
          <div style={{ background: 'var(--bg-elev)', border: '1px solid var(--border)', borderRadius: 10, padding: 16 }}>
            <p style={{ fontSize: 13, margin: '0 0 12px' }}>{teamCare.summary}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {teamCare.reports.map((r) => {
                const badge: Record<CarePriority, { label: string; color: string }> = {
                  high: { label: 'ケア優先', color: 'var(--danger)' },
                  medium: { label: '見守り', color: 'var(--warning)' },
                  // **記録が無い人を緑の「安定」に混ぜない。** 灰色で「記録待ち」。
                  unknown: { label: '記録待ち', color: 'var(--text-muted)' },
                  none: { label: '安定', color: 'var(--success)' },
                };
                const b = badge[r.priority];
                return (
                  <div
                    key={r.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderLeft: `3px solid ${b.color}`,
                      borderRadius: 8,
                      padding: '10px 12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 14 }}>{r.name}</strong>
                      <span style={{ fontSize: 11, color: 'var(--on-status)', background: b.color, borderRadius: 999, padding: '1px 8px' }}>
                        {b.label}
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                        スキル {r.skill.average === null ? '—' : `${r.skill.average}/5 (${r.skill.level})`} · {r.emotionNote}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 4 }}>
                      {r.skill.strength === null || r.skill.growth === null
                        ? '強み・伸びしろ: —（評価が入っていません）'
                        : `強み: ${r.skill.strength.axis} (${r.skill.strength.score}) ／ 伸びしろ: ${r.skill.growth.axis} (${r.skill.growth.score})`}
                    </div>
                    {/* **未評価の軸が在るなら述べる** —— 平均の分母が軸数と違う理由は
                        数字からは読めない (文面は `data/memberCare.ts` が 1 か所で持つ)。 */}
                    {unevaluatedAxesNote(r.skill) !== null && (
                      <div data-unevaluated-axes role="alert" style={{ fontSize: 11, color: 'var(--warning)', marginTop: 4, lineHeight: 1.6 }}>
                        ⚠ {unevaluatedAxesNote(r.skill)}
                      </div>
                    )}
                    <div style={{ fontSize: 13, marginTop: 6 }}>🗣 {r.oneOnOneFocus}</div>
                  </div>
                );
              })}
            </div>
            <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 12, lineHeight: 1.6 }}>
              ※ これは人による 1on1 支援の補助であり、自動的な人事評価・選別ではありません。
              心理的に不調なメンバーは、評価より先に気持ちを聞くことを優先してください。
            </p>
          </div>
        </Section>
      </div>

      <Section title="保存 / エクスポート" count={0}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            onClick={saveAll}
            disabled={saveBusy || fieldsOverCeiling}
            style={{
              padding: '6px 14px',
              background: saveBusy ? 'var(--bg-elev)' : 'var(--accent)',
              border: '1px solid var(--border)',
              borderRadius: 999,
              color: saveBusy ? 'var(--text)' : 'var(--on-accent)',
              cursor: saveBusy ? 'wait' : 'pointer',
              fontSize: 12,
            }}
          >
            {saveBusy ? '保存中…' : 'チーム情報を保存'}
          </button>
          <button
            onClick={exportSvg}
            disabled={exportBusy}
            style={{
              padding: '6px 14px',
              background: 'var(--bg-elev)',
              border: '1px solid var(--border)',
              borderRadius: 999,
              color: 'var(--text)',
              cursor: exportBusy ? 'wait' : 'pointer',
              fontSize: 12,
            }}
          >
            {exportBusy ? '出力中…' : 'キャンバ (Canva) 用の画像 (SVG) を保存'}
          </button>
          {saveMsg && (
            <span style={{ fontSize: 11, color: 'var(--text-mute)' }}>{saveMsg}</span>
          )}
        </div>
        {lastExport && (
          <div
            style={{
              marginTop: 10,
              padding: '10px 12px',
              background: 'var(--bg-elev)',
              border: '1px solid var(--border)',
              borderRadius: 6,
            }}
          >
            <ExportActions
              path={lastExport.path}
              bytes={lastExport.bytes}
              openLabel="Canva を開く"
              openUrl="https://www.canva.com/"
              saved={lastExport.saved}
              warning={lastExport.warning}
            />
          </div>
        )}
        {exportMsg && (
          <div
            style={{
              marginTop: 10,
              padding: '8px 12px',
              background: 'var(--bg-elev)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              fontSize: 12,
              color: 'var(--text)',
            }}
          >
            {exportMsg}
          </div>
        )}
      </Section>
    </div>
  );
}
