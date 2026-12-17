import { isHexColor } from '../../shared/escape';
import { CeilingNotice } from '../components/CeilingNotice';
import { VettedImg } from '../components/VettedImg';
import { safeImageSrc } from '../../shared/imageUrlGate';
import type { VettedImageSrc } from '../../shared/vetted';
import { countChars, charsOverCeiling } from '../../shared/inputCeiling';
import {
  TEMPLATE_FIELD_LABEL,
  TEMPLATE_FIELD_LIMITS,
  normalizeTemplateParams,
  renderTemplateSvg,
  type TemplateSvgParams,
} from '../../shared/templateSvg';
import { useEffect, useMemo, useState } from 'react';
import { SNAPSHOT } from '../data/snapshot';
import { Section, StatusBar } from '../components/StatusBar';
import { ExportActions } from '../components/ExportActions';
import { useServiceData } from '../hooks/useServiceData';
import { exportSavedNote, exportWarning } from '../data/exportOutcome';
import type { ActionData } from '../../shared/actionData';
import { DESKTOP_PATHS, exportDestinationNote } from '../../shared/buildDestinations';
import { useBuildKind } from '../hooks/useBuildKind';
import { externalTextOnOneLine } from '../data/assistantMarkdown';
import { useCollection } from '../data/useCollection';
import { RESUMES_COLLECTION, resumeFromStored, resumeListName, type Resume } from '../data/resume';
import {
  RESUME_HEADER_TEMPLATE_ID,
  TEMPLATE_AFTER_SAVE,
  TEMPLATE_STEPS,
  resumeHeaderFields,
  resumeHeaderFilledNote,
  templateUse,
} from '../data/templateGuide';

/** 欄の形は共有の 1 つを使う (画面で写すと、欄が増えたとき画面だけ古くなる)。 */
type TemplateParams = TemplateSvgParams;

interface TemplateDef {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly width: number;
  readonly height: number;
  readonly defaults: TemplateParams;
}

interface TemplatesSnapshot {
  readonly templates: readonly TemplateDef[];
  readonly fetchedAt: string;
  readonly isMock: boolean;
}

function svgDataUrl(svg: string): VettedImageSrc | undefined {
  // Encode as data URL for <img src=...> preview (handles UTF-8 cleanly via encodeURIComponent).
  // `<img>` の口は印つきの値しか受けない (パス 560 · T-221) —— 自分で組んだ data: URL も同じ関門を通す。
  return safeImageSrc('data:image/svg+xml;utf8,' + encodeURIComponent(svg));
}

export function TemplatesPage() {
  /** どの実行形態か (パス 161)。分かるまでは null —— 実行形態に依る文を出さない。 */
  const buildKind = useBuildKind();
  const { data, source, status, errorMessage, errorKind, refresh } = useServiceData<TemplatesSnapshot>(
    'templates',
    SNAPSHOT.templates,
  );

  const [selectedId, setSelectedId] = useState<string>(data.templates[0]?.id ?? 'presentation-cover');
  const selected = useMemo(
    () => data.templates.find((t) => t.id === selectedId) ?? data.templates[0]!,
    [data.templates, selectedId],
  );

  const [params, setParams] = useState<TemplateParams>(() => ({ ...selected.defaults }));
  /** どれか 1 欄でも天井を超えているか (書き出しの関門・パス 197)。 */
  const fieldsOver = (['title', 'subtitle', 'body', 'brandText'] as const)
    .some((k) => charsOverCeiling(params[k], TEMPLATE_FIELD_LIMITS[k]) > 0);
  useEffect(() => {
    setParams({ ...selected.defaults });
    setResumeNote(null);
  }, [selected]);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  /** 保存した履歴書 (履歴書ヘッダーへ氏名などを入れる元)。読むだけで、書かない。 */
  const resumes = useCollection<Resume>(RESUMES_COLLECTION);
  const [resumeId, setResumeId] = useState('');
  const [resumeNote, setResumeNote] = useState<string | null>(null);
  const chosenResume = resumes.records.find((r) => r.id === resumeId) ?? resumes.records[0];

  /** 選んだ履歴書の氏名・ふりがな・連絡先を、書いてある欄だけ入れる (色とブランド名は触らない)。 */
  function fillFromResume() {
    if (chosenResume === undefined) return;
    const fields = resumeHeaderFields(resumeFromStored(chosenResume.data));
    setParams((prev) => ({ ...prev, ...fields }));
    setResumeNote(resumeHeaderFilledNote(resumeListName(chosenResume.data), fields));
    setMsg(null);
  }
  const [lastExport, setLastExport] = useState<{ path: string; bytes: number; saved?: string; warning?: string } | null>(null);

  /*
   * **プレビューは書き出す物そのもの** (2026-09-12 · パス 184)。
   *
   * ここには「Mirror of the backend renderers」と名乗る 3 つ目の写経が在り、
   * 実測すると**デスクトップ版の書き出しともブラウザ版の書き出しとも別物**
   * だった (代替テキストも書体も無い)。名刺・証明書・履歴書の見出しは
   * デスクトップ版だけ明朝で組まれるので、**プレビューで詰めた字面が
   * 書き出すと別の書体になる**。共有の 1 実装に畳んで、
   * `shared/__tests__/templateSvgAgreement.test.ts` が「画面 ＝ 書き出し」を
   * 実画面から留めている。
   *
   * 色は `normalizeTemplateParams` を通す —— 入力途中の読めない色で
   * プレビューが壊れる (属性が崩れて真っ白になる) のを避けるため、
   * ブラウザ版の書き出しと同じ落とし方をする。契約 (`#RRGGBB` ちょうど) の
   * 判定は書き出しの直前に別に在る。
   */
  const svgPreview = useMemo(
    () => renderTemplateSvg(selected.id, normalizeTemplateParams(params, selected.defaults), selected),
    [selected, params],
  );
  const previewSrc = svgDataUrl(svgPreview);

  function applyPreset(preset: 'default' | 'cool' | 'light' | 'mono') {
    if (preset === 'default') {
      setParams({ ...selected.defaults });
    } else if (preset === 'cool') {
      setParams({ ...selected.defaults, accentColor: '#5b8def', secondaryColor: '#0f1117' });
    } else if (preset === 'light') {
      setParams({ ...selected.defaults, accentColor: '#ec9a3d', secondaryColor: '#fdfbf7' });
    } else {
      setParams({ ...selected.defaults, accentColor: '#1f2937', secondaryColor: '#f8f8f8' });
    }
    setMsg(null);
  }

  function update<K extends keyof TemplateParams>(k: K, v: TemplateParams[K]) {
    setParams((prev) => ({ ...prev, [k]: v }));
  }

  function resetDefaults() {
    setParams({ ...selected.defaults });
    setMsg('既定値に戻しました');
  }

  async function exportSvg() {
    setBusy(true);
    setMsg(null);
    setLastExport(null);
    try {
      // Lightweight client-side validation mirrors backend bounds.
      if (!isHexColor(params.accentColor) || !isHexColor(params.secondaryColor)) {
        setMsg('カラーは #RRGGBB 形式で指定してください');
        return;
      }
      const r = await window.serviceHub.invoke<ActionData<'templates/export-template'>>(
        'templates',
        'export-template',
        { templateId: selected.id, params },
      );
      if (r.ok) {
        setLastExport({ path: r.data.path, bytes: r.data.bytes, saved: exportSavedNote(r.data), warning: exportWarning(r.data) });
      } else {
        setMsg('エクスポート失敗: ' + externalTextOnOneLine(r.message));
      }
    } catch (e) {
      setMsg('エクスポート失敗: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
      <StatusBar
        who={'飾りの画像のテンプレート · ' + data.templates.length + ' 種類'}
        serviceId="templates"
        source={source}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        isConfigured
        onRefresh={refresh}
      />

      {/*
        **何を作る画面で、作った物をどこで使うかを先に言う** (2026-12-17 · 利用者の声「使い道が分からない」)。
        以前はここに「Canva 連動: パラメータを編集 → … ベクター画像を出力」と道具の言葉だけが在った。
      */}
      <div
        data-template-guide
        style={{
          border: '1px solid var(--border)',
          background: 'var(--bg-elev)',
          color: 'var(--text)',
          padding: '12px 14px',
          borderRadius: 12,
          fontSize: 13,
          lineHeight: 1.7,
        }}
      >
        <strong>この画面でできること:</strong> 資料・名刺・SNS・書類の上に置く<strong>飾りの画像</strong>を作ります。
        <ol style={{ margin: '6px 0', paddingLeft: 22 }}>
          {TEMPLATE_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        {TEMPLATE_AFTER_SAVE}
        {/* 実行形態で書き出し先が違う (パス 161)。文面は shared/buildDestinations.ts。 */}
        {buildKind !== null && (
          <span data-export-destination>
            {' '}{exportDestinationNote(buildKind, DESKTOP_PATHS.templateSvg)}
          </span>
        )}
      </div>

      <Section title="① 形を選ぶ" count={data.templates.length}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(200px, 100%), 1fr))',
            gap: 8,
          }}
        >
          {data.templates.map((t) => {
            const sel = t.id === selected.id;
            return (
              <button
                key={t.id}
                onClick={() => setSelectedId(t.id)}
                style={{
                  textAlign: 'left',
                  padding: 10,
                  background: sel ? 'var(--accent)' : 'var(--bg-elev)',
                  border: '1px solid var(--border)',
                  borderRadius: 14,
                  color: sel ? 'var(--on-accent)' : 'var(--text)',
                  cursor: 'pointer',
                  fontSize: 12,
                }}
              >
                <div style={{ fontWeight: 700 }}>{t.label}</div>
                <div style={{ fontSize: 10, color: sel ? 'var(--on-accent)' : 'var(--text-mute)', marginTop: 2 }}>
                  {t.width}×{t.height}
                </div>
                <div style={{ fontSize: 10, color: sel ? 'var(--on-accent)' : 'var(--text-mute)', marginTop: 4 }}>
                  {t.description}
                </div>
              </button>
            );
          })}
        </div>
      </Section>

      <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Section title="できあがりの見本" count={1}>
          <div
            style={{
              background: 'var(--bg-elev)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              padding: 16,
              minWidth: 'min(360px, 100%)',
            }}
          >
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
              {selected.label} · {selected.width}×{selected.height} px
            </div>
            {previewSrc ? (
              <VettedImg
                src={previewSrc}
                alt={selected.label}
                style={{ width: '100%', maxWidth: 560, height: 'auto', borderRadius: 4, display: 'block' }}
              />
            ) : null}
            {/* この形の使い道 (台帳に無い形では出さない)。 */}
            {templateUse(selected.id) !== null && (
              <p data-template-use style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--text)', lineHeight: 1.6, maxWidth: 560 }}>
                <strong>使い道:</strong> {templateUse(selected.id)}
              </p>
            )}
          </div>
        </Section>

        <Section title="② 文字と色を入れる" count={6}>
          {/*
            幅の下限は「枠の幅まで」(2026-12-17)。素の 320px だと、幅 392px より狭いスマホでは枠を越えて
            入力欄の右が切れて見えた (利用者の実機の画面で見つかった —— 実測 360px で +32px)。
          */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 'min(320px, 100%)' }}>
            {/*
              履歴書ヘッダーだけ: 「履歴書」の画面で保存した控えから、氏名・ふりがな・連絡先を入れる (2026-12-17)。
              それまで 2 つの画面はつながっておらず、見本の名前が出るだけだった。
            */}
            {selected.id === RESUME_HEADER_TEMPLATE_ID && (
              <div
                data-resume-fill
                style={{ padding: '10px 12px', border: '1px solid var(--border)', borderRadius: 12, fontSize: 12, lineHeight: 1.6, color: 'var(--text)' }}
              >
                {chosenResume === undefined ? (
                  <span data-resume-fill-empty>
                    「履歴書」の画面で履歴書を保存すると、その氏名・ふりがな・連絡先をここへ入れられます。
                  </span>
                ) : (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <select
                      aria-label="氏名などを入れる履歴書"
                      value={chosenResume.id}
                      onChange={(e) => setResumeId(e.target.value)}
                      style={{
                        flex: '1 1 160px',
                        minWidth: 0,
                        minHeight: 30,
                        padding: '4px 8px',
                        background: 'var(--bg-elev)',
                        border: '1px solid var(--control-border)',
                        borderRadius: 10,
                        color: 'var(--text)',
                        fontSize: 13,
                      }}
                    >
                      {resumes.records.map((r) => (
                        <option key={r.id} value={r.id}>
                          {resumeListName(r.data)}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="soft" data-resume-fill-apply onClick={fillFromResume}>
                      この履歴書から入れる
                    </button>
                  </div>
                )}
                {resumeNote !== null && (
                  <div data-resume-fill-note role="status" style={{ marginTop: 6 }}>
                    {resumeNote}
                  </div>
                )}
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: 'var(--text-mute)' }}>テーマプリセット:</span>
              {(
                [
                  ['default', '既定', '#5b8def'],
                  ['cool', 'クール', '#5b8def'],
                  ['light', '明るい', '#ec9a3d'],
                  ['mono', 'モノクロ', '#1f2937'],
                ] as const
              ).map(([id, label, color]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => applyPreset(id)}
                  style={{
                    padding: '4px 10px',
                    background: 'var(--bg-elev)',
                    border: '1px solid var(--border)',
                    borderRadius: 999,
                    color: 'var(--text)',
                    cursor: 'pointer',
                    fontSize: 11,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <span style={{ width: 10, height: 10, background: color, borderRadius: 2, display: 'inline-block' }} />
                  {label}
                </button>
              ))}
            </div>
            {/*
              上限は共有台帳 (`TEMPLATE_FIELD_LIMITS`) から読む。ここに数字を
              書き写すと、`validateParams` が throw する境界と画面の案内が
              黙ってずれる (パス 167 の形)。
            */}
            {([
              ['title', 'タイトル', 'text'],
              ['subtitle', '副題 / リード', 'text'],
              ['brandText', 'ブランド名', 'text'],
              ['body', '本文 / 補足 (改行可)', 'textarea'],
            ] as const).map(([key, label, kind]) => {
              const max = TEMPLATE_FIELD_LIMITS[key];
              return (
              <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-mute)' }}>
                {/*
                  **数えるのは「字」・`maxLength` は持たない** (2026-09-13 · パス 197)。
                  ここは `params[key].length` (UTF-16 コード単位) を字数として刷り、
                  同じ数を `maxLength` に渡していた。絵文字なら「80/80」と出た時点で
                  実際は 40 字しか入っていない。そして `maxLength` は関門ではなく
                  (実機 chromium で実測)、超えた貼り付けを黙って切るだけなので、
                  ブラウザ版には天井が無かった。天井は書き出し時に断り
                  (`tooLongTemplateFields`)、超過は下の `CeilingNotice` が述べる。
                */}
                {label} <span style={{ fontSize: 10 }}>({countChars(params[key])}/{max})</span>
                {kind === 'textarea' ? (
                  <textarea
                    value={params[key]}
                    onChange={(e) => update(key, e.target.value)}
                    rows={4}
                    style={{
                      padding: '6px 10px',
                      background: 'var(--bg-elev)',
                      border: '1px solid var(--control-border)',
                      borderRadius: 10,
                      color: 'var(--text)',
                      fontSize: 13,
                      resize: 'vertical',
                      fontFamily: 'inherit',
                    }}
                  />
                ) : (
                  <input
                    type="text"
                    value={params[key]}
                    onChange={(e) => update(key, e.target.value)}
                    style={{
                      padding: '6px 10px',
                      background: 'var(--bg-elev)',
                      border: '1px solid var(--control-border)',
                      borderRadius: 10,
                      color: 'var(--text)',
                      fontSize: 13,
                    }}
                  />
                )}
                <CeilingNotice label={TEMPLATE_FIELD_LABEL[key]} value={params[key]} max={max} />
              </label>
              );
            })}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(['accentColor', 'secondaryColor'] as const).map((key) => (
                <label key={key} style={{ flex: '1 1 140px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-mute)' }}>
                  {key === 'accentColor' ? 'メインカラー' : 'サブカラー'}
                  <div style={{ display: 'flex', gap: 4 }}>
                    <input
                      type="color"
                      value={params[key]}
                      onChange={(e) => update(key, e.target.value)}
                      style={{ width: 36, height: 30, padding: 0, border: '1px solid var(--control-border)', borderRadius: 10 }}
                    />
                    <input
                      type="text"
                      value={params[key]}
                      maxLength={7}
                      aria-label={`${key === 'accentColor' ? 'メインカラー' : 'サブカラー'}の色コード (#rrggbb)`}
                      onChange={(e) => update(key, e.target.value)}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        padding: '4px 8px',
                        background: 'var(--bg-elev)',
                        border: '1px solid var(--control-border)',
                        borderRadius: 10,
                        color: 'var(--text)',
                        fontSize: 12,
                        fontFamily: 'monospace',
                      }}
                    />
                  </div>
                </label>
              ))}
            </div>
          </div>
        </Section>
      </div>

      <Section title="③ 画像を保存する" count={0}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {/*
            **天井を超えていたら押せない** (パス 197)。以前は `maxLength` が
            打ち止めていたので、ここに関門は無かった —— ブラウザ版では
            超過した値がそのまま SVG に入っていた。
          */}
          <button
            onClick={exportSvg}
            disabled={busy || fieldsOver}
            style={{
              padding: '6px 14px',
              background: busy || fieldsOver ? 'var(--bg-elev)' : 'var(--accent)',
              border: '1px solid var(--border)',
              borderRadius: 999,
              color: busy || fieldsOver ? 'var(--text)' : 'var(--on-accent)',
              cursor: busy ? 'wait' : fieldsOver ? 'not-allowed' : 'pointer',
              fontSize: 12,
            }}
          >
            {busy ? '出力中…' : 'キャンバ (Canva) 用の画像 (SVG) を保存'}
          </button>
          <button
            onClick={resetDefaults}
            style={{
              padding: '6px 14px',
              background: 'var(--bg-elev)',
              border: '1px solid var(--border)',
              borderRadius: 999,
              color: 'var(--text)',
              cursor: 'pointer',
              fontSize: 12,
            }}
          >
            既定値に戻す
          </button>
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
        {msg && (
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
            {msg}
          </div>
        )}
      </Section>
    </div>
  );
}
