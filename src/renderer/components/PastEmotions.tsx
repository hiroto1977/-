import { useMemo, useState, type ReactElement } from 'react';
import { parseTimestamp } from '../../shared/isoDate';
import { localIsoDate } from '../../shared/localDate';
import { rowsOfYear } from '../../shared/recordYears';
import { monthlyMoods } from '../data/moodHistory';
import { useRowWindow } from '../data/useRowWindow';
import { RowWindowMore } from './RowWindowMore';
import { Section } from './StatusBar';
import { YearPick } from './YearPick';

interface PastMood {
  readonly date: string;
  readonly score: number;
  readonly note: string;
}
interface PastAnalysis {
  readonly id: string;
  readonly timestamp: number;
  readonly excerpt: string;
  readonly dominant: string;
}

const dayOf = (at: number): string => {
  const d = parseTimestamp(at);
  return d === null ? '' : localIsoDate(d);
};

/** 過去の気分ログと分析を、年を選んでさかのぼる (2026-12-31)。上の見立てとトレンドは、今までどおり直近の記録だけを読む。 */
export function PastEmotions({
  moods,
  analyses,
  nameOf,
}: {
  /** 残っている気分ログの全部 (古い順)。 */
  moods: readonly PastMood[];
  /** 残っている分析の全部 (新しい順)。 */
  analyses: readonly PastAnalysis[];
  /** 感情の呼び名。 */
  nameOf: (dominant: string) => string;
}): ReactElement | null {
  const [year, setYear] = useState<number | null>(null);
  const dates = useMemo(() => [...moods.map((m) => m.date), ...analyses.map((a) => dayOf(a.timestamp))], [moods, analyses]);
  const pickedMoods = useMemo(() => [...rowsOfYear(moods, (m) => m.date, year)].reverse(), [moods, year]);
  const pickedAnalyses = useMemo(() => rowsOfYear(analyses, (a) => dayOf(a.timestamp), year), [analyses, year]);
  const months = useMemo(() => monthlyMoods(pickedMoods), [pickedMoods]);
  const moodWindow = useRowWindow(pickedMoods);
  const analysisWindow = useRowWindow(pickedAnalyses);
  if (dates.length === 0) return null;
  return (
    <Section title="過去の気分ログと分析" count={dates.length}>
      <YearPick label="気分ログと分析" dates={dates} year={year} onPick={setYear} />
      {pickedMoods.length + pickedAnalyses.length === 0 && (
        <p role="status" data-past-emotions-empty style={{ fontSize: 13 }}>この年の記録はありません。</p>
      )}
      {year !== null && months.length > 0 && (
        <ul data-past-mood-months style={{ fontSize: 13, margin: '0 0 8px', paddingLeft: 18 }}>
          {months.map((m) => (
            <li key={m.month}>
              {Number(m.month.slice(5))}月: 平均 {m.average.toFixed(1)}/5 ({m.count} 日)
            </li>
          ))}
        </ul>
      )}
      {pickedMoods.length > 0 && (
        <details data-past-moods>
          <summary>気分ログ {pickedMoods.length.toLocaleString('ja-JP')} 件</summary>
          <ul style={{ fontSize: 13, paddingLeft: 18, overflowWrap: 'anywhere' }}>
            {moodWindow.visible.map((m) => (
              <li key={m.date} data-past-mood={m.date}>
                {m.date} · {m.score}/5{m.note === '' ? '' : ` · ${m.note}`}
              </li>
            ))}
          </ul>
          <RowWindowMore hidden={moodWindow.hidden} total={pickedMoods.length} showMore={moodWindow.showMore} />
        </details>
      )}
      {pickedAnalyses.length > 0 && (
        <details data-past-analyses>
          <summary>分析 {pickedAnalyses.length.toLocaleString('ja-JP')} 件</summary>
          <ul style={{ fontSize: 13, paddingLeft: 18, overflowWrap: 'anywhere' }}>
            {analysisWindow.visible.map((a) => (
              <li key={a.id} data-past-analysis={a.id}>
                {dayOf(a.timestamp) || '時刻不明'} · 主感情: {nameOf(a.dominant)} · 「{a.excerpt}」
              </li>
            ))}
          </ul>
          <RowWindowMore hidden={analysisWindow.hidden} total={pickedAnalyses.length} showMore={analysisWindow.showMore} />
        </details>
      )}
    </Section>
  );
}
