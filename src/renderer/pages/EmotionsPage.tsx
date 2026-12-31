import { useMemo, useState } from 'react';
import { localIsoDate } from '../../shared/localDate';
import { parseTimestamp } from '../../shared/isoDate';
import { SNAPSHOT } from '../data/snapshot';
import { Section, StatusBar } from '../components/StatusBar';
import { useServiceData } from '../hooks/useServiceData';
import { analyzeProfile, type EmotionProfile } from '../data/emotionInsights';
import { AiEgressNotice } from '../components/AiEgressNotice';
import { AI_EGRESS_RECIPIENT_ANTHROPIC, remoteOnly } from '../../shared/aiEgressNotice';
import { useParameters } from '../data/parameterOverrides';
import { emotionThresholds } from '../../shared/parameters';
import { counsel, detectCrisis, detectHarmToOthers } from '../data/counseling';
import { SELF_CARE_LIBRARY } from '../data/selfCareLibrary';
import { MAX_ANALYZE_TEXT_CHARS, MAX_MOOD_NOTE_CHARS } from '../../shared/emotionsLimits';
import { charsOverCeiling, clampToCeiling, clampedCeilingNote } from '../../shared/inputCeiling';
import { CeilingNotice } from '../components/CeilingNotice';
import { PastEmotions } from '../components/PastEmotions';
import type { ActionData } from '../../shared/actionData';
import { externalTextOnOneLine } from '../data/assistantMarkdown';

const inputStyle: React.CSSProperties = {
  background: 'var(--bg)',
  border: '1px solid var(--control-border)',
  borderRadius: 10,
  color: 'var(--text)',
  padding: '8px 10px',
  fontSize: 13,
  flex: 1,
};

const EMOTION_LABELS: Record<string, { ja: string; color: string }> = {
  joy: { ja: '喜び', color: '#facc15' },
  sadness: { ja: '悲しみ', color: '#6ea8ff' },
  anger: { ja: '怒り', color: 'var(--danger)' },
  fear: { ja: '不安', color: '#a78bfa' },
  surprise: { ja: '驚き', color: 'var(--success)' },
  disgust: { ja: '嫌悪', color: 'var(--text-muted)' },
  mixed: { ja: '混合', color: 'var(--text-muted)' },
};

interface MoodLog {
  date: string;
  score: number;
  note: string;
}

/** 分析 1 件の形は台帳 (`emotions/analyze-text` = `shared/emotionsShape.ts` の `AnalysisEntryShape`) を読む (パス 117)。 */
type Analysis = ActionData<'emotions/analyze-text'>;

function MoodTrend({ moods }: { moods: MoodLog[] }) {
  // Simple 30-day sparkline. Days with no entry are gaps.
  const W = 600;
  const H = 80;
  const today = new Date();
  const days: { date: string; score: number | null }[] = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    // 保存側 (`logMood`) は利用者の時計で日付を書く。キーも同じ時計で作らないと、
    // 朝 9 時までは今日の記録が図から消える (UTC の日付は前日)。
    const key = localIsoDate(d);
    const found = moods.find((m) => m.date === key);
    days.push({ date: key, score: found ? found.score : null });
  }
  const stepX = W / (days.length - 1);
  const yOf = (s: number) => H - 8 - ((s - 1) / 4) * (H - 16);
  let path = '';
  let started = false;
  for (let i = 0; i < days.length; i++) {
    const s = days[i]!.score;
    if (s === null) {
      started = false;
      continue;
    }
    const x = i * stepX;
    const y = yOf(s);
    path += (started ? ' L ' : 'M ') + x.toFixed(1) + ' ' + y.toFixed(1);
    started = true;
  }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ display: 'block' }}>
      {[1, 2, 3, 4, 5].map((s) => (
        <line
          key={s}
          x1={0}
          y1={yOf(s)}
          x2={W}
          y2={yOf(s)}
          stroke="var(--border)"
          strokeDasharray="2 4"
          strokeWidth={1}
        />
      ))}
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" />
      {days.map((d, i) =>
        d.score !== null ? (
          <circle
            key={d.date}
            cx={i * stepX}
            cy={yOf(d.score)}
            r={3}
            fill="var(--accent)"
          />
        ) : null,
      )}
    </svg>
  );
}

function ScoreBar({ name, score }: { name: string; score: number }) {
  const meta = EMOTION_LABELS[name];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '70px 1fr 50px', gap: 8, alignItems: 'center', fontSize: 13 }}>
      <span>{meta?.ja ?? name}</span>
      <div style={{ height: 8, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 4, overflow: 'hidden' }}>
        <div
          style={{
            height: '100%',
            width: `${Math.round(score * 100)}%`,
            background: meta?.color ?? 'var(--accent)',
            transition: 'width 0.2s',
          }}
        />
      </div>
      <span style={{ color: 'var(--text-muted)', fontFamily: 'monospace', textAlign: 'right' }}>
        {(score * 100).toFixed(0)}%
      </span>
    </div>
  );
}

/** 危機の文面を外部へ送らずに止めたときの 1 文 (逃げ口は同じ画面の「寄り添いカウンセリング」)。 */
const CRISIS_HELD_NOTE =
  'つらい気持ちが書かれているため、外部サービスへは送っていません。下の「寄り添いカウンセリング」に相談窓口を表示しています。';

/** 寄り添いカウンセリング — 縦断プロファイル + 危機検知つきの共感応答。 */
function CounselingCard({ moods, analyses, draftNote, draftScore, profile }: {
  moods: readonly MoodLog[];
  analyses: readonly Analysis[];
  draftNote: string;
  draftScore: number;
  /**
   * 縦断的な見立て。**画面で 1 度だけ作って配る** (平均を 2 か所で別々に出さない)。
   * しきい値は作る側 (`EmotionsPage`) が渡すので、ここでは受け取らない。
   */
  profile: EmotionProfile;
}) {
  // 応答の対象: 入力中のメモがあればそれ、なければ最新の気分メモ。
  const latestMood = moods[moods.length - 1];
  const note = draftNote.trim() || latestMood?.note || '';
  const score = draftNote.trim() ? draftScore : latestMood?.score;
  // 最新のテキスト分析から dominant / sentiment を補助情報として使う。
  const latestAnalysis = analyses.reduce<Analysis | undefined>(
    (acc, a) => (acc === undefined || a.timestamp > acc.timestamp ? a : acc),
    undefined,
  );
  const response = useMemo(
    () =>
      counsel({
        note,
        score,
        dominant: latestAnalysis?.dominant,
        sentiment: latestAnalysis?.sentiment,
        profile,
      }),
    [note, score, latestAnalysis, profile],
  );

  const trendLabel: Record<string, string> = { improving: '上向き ↗', declining: '下向き ↘', stable: '横ばい →' };

  return (
    <Section title="寄り添いカウンセリング (セルフケア支援)">
      <div
        className="card"
        style={{
          gap: 10,
          borderColor: response.isCrisis ? 'var(--danger)' : 'var(--border)',
          background: response.isCrisis ? 'rgba(239,68,68,0.06)' : undefined,
        }}
      >
        <p style={{ fontSize: 14, lineHeight: 1.8, margin: 0, whiteSpace: 'pre-wrap' }}>{response.message}</p>
        <p style={{ fontSize: 13, lineHeight: 1.7, margin: 0, color: 'var(--text-mute)' }}>
          💡 {response.suggestion}
        </p>

        {response.isCrisis ? (
          <div style={{ border: '1px solid var(--danger)', borderRadius: 8, padding: 12 }}>
            <strong style={{ color: 'var(--danger)' }}>相談できる窓口（日本）</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>
              {response.resources.map((r) => (
                <li key={r.label}>
                  <strong>{r.label}</strong>: {r.detail}
                </li>
              ))}
            </ul>
            <button
              type="button"
              style={{ marginTop: 8, fontSize: 12 }}
              onClick={() => window.serviceHub?.openExternal('https://www.mhlw.go.jp/mamorouyokokoro/')}
            >
              厚労省「まもろうよこころ」を開く
            </button>
          </div>
        ) : null}

        {profile.count > 0 ? (
          <div style={{ fontSize: 11, color: 'var(--text-mute)', borderTop: '1px solid var(--border)', paddingTop: 8, lineHeight: 1.7 }}>
            📈 縦断的な見立て（あなた自身の記録 {profile.count} 件より）:
            傾向 {trendLabel[profile.trend]} ／ 平均 {profile.averageScore.toFixed(1)}
            {profile.lowStreak >= 2 ? ` ／ 連続して低調 ${profile.lowStreak} 日` : ''}
            {profile.dominantEmotion ? ` ／ 優勢な感情: ${profile.dominantEmotion}` : ''}
            {profile.topTriggers.length > 0 ? ` ／ よく出る言葉: ${profile.topTriggers.slice(0, 5).join('・')}` : ''}
          </div>
        ) : null}

        <p style={{ fontSize: 11, color: 'var(--text-mute)', margin: 0 }}>{response.disclaimer}</p>
      </div>
    </Section>
  );
}

export function EmotionsPage() {
  const { data, source, status, errorMessage, errorKind, refresh, isConfigured } = useServiceData(
    'emotions',
    SNAPSHOT.emotions,
  );
  const { moods, analyses, past, keyConfigured } = data;
  const { values: params } = useParameters();
  const thresholds = useMemo(() => emotionThresholds(params), [params]);
  // 縦断的な見立て (件数・平均・傾向) は 1 か所で作る。以前は StatusBar の
  // 「平均 x.x/5」だけが画面の中で別に平均を出しており、同じ量に 2 つの出所が
  // 在った (`analyzeProfile` は変異検査の対象、画面の中の算術は対象外)。
  const profile = useMemo(() => analyzeProfile(moods, analyses, thresholds), [moods, analyses, thresholds]);

  // --- mood log
  const [moodScore, setMoodScore] = useState<number>(3);
  const [moodNote, setMoodNote] = useState('');
  /** 直前の入力が天井を超えていた字数 (0 なら超えていない。パス 168)。 */
  const [moodNoteOverflow, setMoodNoteOverflow] = useState(0);
  const [moodBusy, setMoodBusy] = useState(false);
  const [moodMsg, setMoodMsg] = useState<string>();

  const logMood = async () => {
    if (!window.serviceHub) return;
    setMoodBusy(true);
    setMoodMsg(undefined);
    const res = await window.serviceHub.invoke<ActionData<'emotions/log-mood'>>(
      'emotions',
      'log-mood',
      { score: moodScore, note: moodNote.trim() },
    );
    setMoodBusy(false);
    if (res.ok) {
      setMoodMsg(`記録: ${res.data.date} → ${res.data.score}/5`);
      setMoodNote('');
      setMoodNoteOverflow(0);
      refresh();
    } else {
      setMoodMsg(externalTextOnOneLine(res.message));
    }
  };

  // --- analyze
  const [text, setText] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeErr, setAnalyzeErr] = useState<string>();
  /** 天井を何字超えているか (0 なら送れる)。**切らずに断るため**に持つ (パス 168)。 */
  const textOver = charsOverCeiling(text, MAX_ANALYZE_TEXT_CHARS);

  /**
   * 危機の文面として**送らずに止めた**テキスト (threat: T-090 · パス 525)。「分析」は本文を外部の
   * モデル (Anthropic) へ送るので、つらい気持ちを打った人の文が、窓口を出さないまま端末の外へ出ていた
   * (実測: 「今日は本当に死にたい。もう終わりにしたい」が invoke へ渡り、画面に窓口は出なかった)。
   * 村・コンシェルジュ・AI アシスタントと同じく、危機・他害の判定が先で、当たれば送らず窓口を出す。
   */
  const [crisisHeld, setCrisisHeld] = useState<string>();

  const analyze = async () => {
    if (!window.serviceHub) return;
    const body = text.trim();
    if (detectCrisis(body) || detectHarmToOthers(body)) {
      setCrisisHeld(body);
      setAnalyzeErr(CRISIS_HELD_NOTE);
      return;
    }
    setCrisisHeld(undefined);
    setAnalyzing(true);
    setAnalyzeErr(undefined);
    const res = await window.serviceHub.invoke<ActionData<'emotions/analyze-text'>>('emotions', 'analyze-text', {
      text: body,
    });
    setAnalyzing(false);
    if (res.ok) {
      setText('');
      refresh();
    } else {
      setAnalyzeErr(externalTextOnOneLine(res.message));
    }
  };

  return (
    <div>
      <StatusBar
        serviceId="emotions"
        source={source}
        status={status}
        errorMessage={errorMessage}
        errorKind={errorKind}
        isConfigured={isConfigured}
        onRefresh={refresh}
        who={
          <>
            気分ログ {past.moods.length} 件
            {/* 平均は `analyzeProfile` の 1 か所から読む (同じ画面の縦断的な見立てと
                同じ数字)。以前はここだけ画面の中で別に平均を出していた。 */}
            {profile.count > 0 ? ` · 直近 ${profile.count} 件の平均 ${profile.averageScore.toFixed(1)}/5` : ''} ·
            分析履歴 {past.analyses.length} 件
            {!keyConfigured ? (
              <span style={{ color: 'var(--warning)', marginLeft: 8, fontSize: 12 }}>
                テキスト分析には Anthropic API キーが必要
              </span>
            ) : null}
          </>
        }
        tokenSetup={{ label: 'Anthropic API キー', placeholder: 'sk-ant-…' }}
      />

      <Section title="気分ログ (Mood Journal)">
        <div className="card" style={{ gap: 10 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>今日の気分:</span>
            {[1, 2, 3, 4, 5].map((s) => (
              <button
                key={s}
                onClick={() => setMoodScore(s)}
                style={{
                  background: moodScore === s ? 'var(--accent)' : 'transparent',
                  color: moodScore === s ? 'var(--on-accent)' : 'var(--text)',
                  borderColor: moodScore === s ? 'var(--accent)' : 'var(--border)',
                  minWidth: 36,
                }}
              >
                {s}
              </button>
            ))}
            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
              {['最悪', '低調', '普通', '好調', '最高'][moodScore - 1]}
            </span>
          </div>
          <input
            placeholder="メモ (任意) — 何があった？ どう感じた？"
            value={moodNote}
            onChange={(e) => {
              // `maxLength` に任せない —— ブラウザが黙って落とすので、落ちた事実を
              // 画面が知れない (パス 167 で業務メモに入れたのと同じ形)。
              const raw = e.target.value;
              setMoodNoteOverflow(charsOverCeiling(raw, MAX_MOOD_NOTE_CHARS));
              // 文字境界で切る (パス 195 —— `slice` はサロゲート対を割る)。
              setMoodNote(clampToCeiling(raw, MAX_MOOD_NOTE_CHARS));
            }}
            style={inputStyle}
          />
          {moodNoteOverflow > 0 && (
            <div
              data-mood-note-overflow={moodNoteOverflow}
              role="alert"
              style={{ fontSize: 11, color: 'var(--warning)', lineHeight: 1.6 }}
            >
              ⚠ {clampedCeilingNote('気分のメモ', moodNoteOverflow, MAX_MOOD_NOTE_CHARS)}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="primary" onClick={logMood} disabled={moodBusy}>
              {moodBusy ? '保存中…' : '記録'}
            </button>
            {moodMsg ? (
              <span style={{ color: 'var(--success)', fontSize: 13, alignSelf: 'center' }}>
                {moodMsg}
              </span>
            ) : null}
          </div>
        </div>
      </Section>

      <CounselingCard
        moods={moods}
        analyses={analyses}
        draftNote={moodNote.trim() ? moodNote : (crisisHeld ?? '')}
        draftScore={moodScore}
        profile={profile}
      />

      {moods.length > 0 ? (
        <Section title="過去 30 日のトレンド">
          <div className="card">
            <MoodTrend moods={moods} />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
              <span>30 日前</span>
              <span>今日</span>
            </div>
          </div>
        </Section>
      ) : null}

      <Section title="テキスト感情分析 (Anthropic API)">
        {/* **何が外へ出るかを書く。** 下の placeholder は「メール本文、自分の日記、
            誰かのメッセージ」と、**最も秘めた内容と第三者の文面**を明示的に誘って
            いるのに、2026-09-09 (パス 106) までこの画面には端末を出ることを述べる文が
            1 つも無かった。ティッカー記号を断っている画面 (StocksPage) が在り、
            日記を断っていない画面が在った。`mayIncludeOthers` で同意の 1 行を足す。 */}
        <AiEgressNotice
          subject={{
            what: '入力したテキスト本文',
            recipients: remoteOnly(AI_EGRESS_RECIPIENT_ANTHROPIC),
            mayIncludeOthers: true,
          }}
        />
        <div className="card" style={{ gap: 10 }}>
          {/**
            * **切らない。** `maxLength` に任せると、5,000 字を超える貼り付け
            * (メール本文・日記はふつうに超える) は黙って先頭だけが残り、
            * **途中で切れた文に対する分析が、全文に対する分析として返る** ——
            * 結果は正しく見えるので利用者には見分けられない。
            * 天井を超えているあいだは送らず、いくら超えているかを述べる
            * (パス 168。パス 112 が「最新の発話は切らずに断る」と決めた向き)。
            */}
          <textarea
            placeholder="分析したいテキストを貼り付け — メール本文、自分の日記、誰かのメッセージなど"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            style={{ ...inputStyle, fontFamily: 'inherit', resize: 'vertical' }}
          />
          {/* 節は共有の部品が持つ (パス 175 —— ここが手書きだったので、
                「超過を述べているか」を走査で当てられなかった)。 */}
          <CeilingNotice label="分析するテキスト" value={text} max={MAX_ANALYZE_TEXT_CHARS} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="primary"
              onClick={analyze}
              disabled={analyzing || !text.trim() || !keyConfigured || textOver > 0}
            >
              {analyzing ? '分析中…' : '分析'}
            </button>
            {!keyConfigured ? (
              <span style={{ color: 'var(--warning)', fontSize: 12, alignSelf: 'center' }}>
                API キー未設定
              </span>
            ) : null}
            {analyzeErr ? (
              <span style={{ color: 'var(--danger)', fontSize: 13, alignSelf: 'center' }}>
                {analyzeErr}
              </span>
            ) : null}
          </div>
        </div>
      </Section>

      {analyses.length > 0 ? (
        <Section title="直近の分析" count={analyses.length}>
          {analyses.map((a) => (
            <div key={a.id} className="card" style={{ gap: 8, marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  {parseTimestamp(a.timestamp)?.toLocaleString('ja-JP') ?? '時刻不明'} · 主感情:{' '}
                  <strong style={{ color: EMOTION_LABELS[a.dominant]?.color ?? 'var(--text)' }}>
                    {EMOTION_LABELS[a.dominant]?.ja ?? a.dominant}
                  </strong>{' '}
                  · 全体:{' '}
                  <span
                    style={{
                      color:
                        a.sentiment === 'positive'
                          ? 'var(--success)'
                          : a.sentiment === 'negative'
                          ? 'var(--danger)'
                          : 'var(--text-muted)',
                    }}
                  >
                    {a.sentiment}
                  </span>
                </span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                "{a.excerpt}"
              </div>
              <div style={{ display: 'grid', gap: 4 }}>
                {Object.entries(a.scores).map(([k, v]) => (
                  <ScoreBar key={k} name={k} score={v} />
                ))}
              </div>
            </div>
          ))}
        </Section>
      ) : null}

      <PastEmotions moods={past.moods} analyses={past.analyses} nameOf={(d) => EMOTION_LABELS[d]?.ja ?? d} />

      <Section title="セルフケア・ライブラリ (科学的根拠つき)" count={SELF_CARE_LIBRARY.length}>
        <p style={{ fontSize: 12, color: 'var(--text-mute)', margin: '0 0 10px', lineHeight: 1.6 }}>
          厚生労働省・WHO 等の<strong>複数の独立した出典で確証できた技法のみ</strong>を掲載しています
          （独立2出典以上・うち公的1件以上 — 確証できない情報は載せません）。一般的な健康情報であり、
          診断・治療ではありません。
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {SELF_CARE_LIBRARY.map((c) => (
            <details
              key={c.value.id}
              style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px' }}
            >
              <summary style={{ cursor: 'pointer', fontSize: 14 }}>
                <strong>{c.value.title}</strong>
                <span style={{ fontSize: 11, color: 'var(--text-mute)', marginLeft: 8 }}>
                  [{c.value.category}]
                </span>
              </summary>
              <p style={{ fontSize: 13, lineHeight: 1.7, margin: '8px 0 4px' }}>
                🔬 {c.value.evidence}
              </p>
              <p style={{ fontSize: 13, lineHeight: 1.7, margin: '4px 0', color: 'var(--success)' }}>
                ✅ 実践: {c.value.practice}
              </p>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>
                出典:{' '}
                {c.sources.map((s, i) => (
                  <span key={s.url}>
                    {i > 0 ? ' / ' : ''}
                    <a
                      href="#"
                      onClick={(e) => {
                        e.preventDefault();
                        window.serviceHub?.openExternal(s.url);
                      }}
                    >
                      {s.label}
                    </a>
                  </span>
                ))}
              </div>
            </details>
          ))}
        </div>
      </Section>
    </div>
  );
}
