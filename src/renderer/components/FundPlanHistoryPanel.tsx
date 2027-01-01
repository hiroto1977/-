/**
 * 前に保存した資金計画との差を並べる面 (2026-12-31)。
 *
 * `FundPlanHistoryPanel` が比べるのは、端末に保存してある計画どうし (保存のたびに 1 件ずつ残る)。変えた欄と、結果の数字の差を並べ、
 * 前の計画の数字を欄へ戻す口と、前の保存を 1 件消す口を出す。何を並べるかは `data/fundPlanHistory.ts` の純関数が決める。
 * どちらの計画が良いかは言わない。欄へ戻しても、保存するまで計画は変わらない。
 * 消せるのは前の保存だけ (いま保存されている計画は、選ぶ欄に出ない)。消す前の確かめと、消した後の文は、画面が持つ。
 */
import { useMemo, useState, type CSSProperties, type ReactElement } from 'react';
import { computeFundPlan, type FundPlan, type FundPlanRates } from '../data/fundPlan';
import {
  MAX_EARLIER_PLANS,
  chosenEarlier,
  countUpTo,
  earlierPlans,
  outcomeRows,
  planChanges,
  savedAtText,
  savedDay,
  type PlanFieldKey,
  type SavedPlan,
} from '../data/fundPlanHistory';
import { YearPick } from './YearPick';

const NOTE: CSSProperties = { fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.6, margin: '0 0 8px' };
const TABLE: CSSProperties = { borderCollapse: 'collapse', fontSize: 13, width: '100%', maxWidth: 640, margin: '0 0 10px' };
const CELL: CSSProperties = { padding: '4px 4px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderBottom: '1px solid var(--border)', overflowWrap: 'anywhere' };
const HEAD: CSSProperties = { ...CELL, fontSize: 11 };
const NAME: CSSProperties = { ...CELL, textAlign: 'left' };

interface DiffProps {
  readonly before: FundPlan;
  readonly after: FundPlan;
  /** 表の見出し (前の側・後の側)。 */
  readonly heads: readonly [string, string];
  /** どちらの面の表か (要素の印に入れる)。 */
  readonly mark: 'history' | 'unsaved';
  readonly rates: FundPlanRates;
  readonly labels: Readonly<Record<PlanFieldKey, string>>;
}

function Diff({ before, after, heads, mark, rates, labels }: DiffProps): ReactElement {
  const changes = useMemo(() => planChanges(before, after, labels), [before, after, labels]);
  const outcomes = useMemo(() => outcomeRows(computeFundPlan(before, rates), computeFundPlan(after, rates)), [before, after, rates]);
  const tag = (name: string, value = ''): Record<string, string> => ({ [`data-fund-${mark}-${name}`]: value });
  return (
    <>
      <h4 style={{ fontSize: 13, margin: '10px 0 4px' }}>変えた欄</h4>
      {changes.length === 0 ? (
        <p {...tag('same')} style={NOTE}>欄の数字と選び方は、どれも同じです。</p>
      ) : (
        <table {...tag('changes')} style={TABLE}>
          <thead>
            <tr>
              <th style={{ ...HEAD, textAlign: 'left' }}>欄</th>
              {heads.map((h) => <th key={h} style={HEAD}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {changes.map((c) => (
              <tr key={c.key} {...tag('change', c.key)}>
                <td style={NAME}>{c.label}</td>
                <td style={CELL}>{c.before}</td>
                <td style={CELL}>{c.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h4 style={{ fontSize: 13, margin: '10px 0 4px' }}>結果の数字</h4>
      <table {...tag('outcomes')} style={TABLE}>
        <thead>
          <tr>
            <th style={{ ...HEAD, textAlign: 'left' }}>結果</th>
            {heads.map((h) => <th key={h} style={HEAD}>{h}</th>)}
            <th style={HEAD}>差</th>
          </tr>
        </thead>
        <tbody>
          {outcomes.map((o) => (
            <tr key={o.key} {...tag('outcome', o.key)}>
              <td style={NAME}>{o.label} ({o.unit})</td>
              <td style={CELL}>{o.before}</td>
              <td style={CELL}>{o.after}</td>
              <td style={CELL}>{o.diff}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * 保存する前に、いまの欄が、保存してある計画からどう変わったかを見る面 (2027-01-01)。
 * 欄を直した後・逆算した道を欄に入れた後に、保存してよいかを確かめるため。欄が保存した計画と同じ間は、何も出さない。
 */
export function FundPlanUnsaved({ saved, current, rates, labels }: { saved: FundPlan; current: FundPlan; rates: FundPlanRates; labels: Readonly<Record<PlanFieldKey, string>> }): ReactElement | null {
  const count = useMemo(() => planChanges(saved, current, labels).length, [saved, current, labels]);
  if (count === 0) return null;
  return (
    <details data-fund-unsaved style={{ margin: '8px 0' }}>
      <summary style={{ fontSize: 13, minHeight: 24 }}>まだ保存していない変更が {count} か所あります (押すと、保存してある計画との差を見る)</summary>
      <Diff before={saved} after={current} heads={['保存した計画', 'いまの欄']} mark="unsaved" rates={rates} labels={labels} />
    </details>
  );
}

export function FundPlanHistoryPanel({
  saved,
  rates,
  labels,
  restoredNote,
  onRestore,
  removedNote,
  busy,
  onRemove,
  onRemoveAll,
  onRemoveUpTo,
}: {
  /** 保存した計画 (新しい順)。 */
  saved: readonly SavedPlan[];
  rates: FundPlanRates;
  /** 欄の呼び名 (画面の欄と同じ名前)。 */
  labels: Readonly<Record<PlanFieldKey, string>>;
  /** 欄へ戻した後に言う文 (保存の操作子を名指しするので、その操作子を描く画面が渡す)。 */
  restoredNote: string;
  /** 前の計画の数字を、欄へ戻す (保存はしない)。 */
  onRestore: (plan: FundPlan) => void;
  /** 前の保存を消そうとした後に言う文 (無ければ null)。前の保存が無くなった後も出す。 */
  removedNote: string | null;
  /** 書き込みの途中か (消す口を押せなくする)。 */
  busy: boolean;
  /** 前の保存を 1 件消す (確かめるのは画面)。 */
  onRemove: (saved: SavedPlan) => void;
  /** 前の保存を全部消す (件数を数えて確かめるのは画面)。 */
  onRemoveAll: () => void;
  /** その時刻までに保存した前の保存を、まとめて消す (同じく、確かめるのは画面)。 */
  onRemoveUpTo: (at: number) => void;
}): ReactElement {
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [restoredId, setRestoredId] = useState<string | null>(null);
  // 前の保存が、年を選ばずに選べる数より多いときだけ、「見る年」を出す (2026-12-31)。
  const [pickedYear, setPickedYear] = useState<number | null>(null);
  const many = saved.length - 1 > MAX_EARLIER_PLANS;
  const year = many ? pickedYear : null;
  const latest = saved[0];
  const { plans: earlier, hidden, max } = earlierPlans(saved, year);
  const chosen = chosenEarlier(earlier, chosenId);
  // 古い側だけを消す口は、2 件以上で、全部ではないときだけ出す (1 件なら上の口・全部なら「全部消す」と同じになる)。
  const older = chosen === null ? 0 : countUpTo(saved, chosen.at);
  const removed = removedNote !== null && (
    <p role="status" data-fund-history-removed style={{ ...NOTE, margin: '6px 0 0' }}>
      {removedNote}
    </p>
  );
  if (latest === undefined || saved.length < 2) {
    return (
      <>
        <p data-fund-history-empty style={NOTE}>
          計画を 2 回保存すると、前に保存した計画との差がここに出ます (いま保存してあるのは {saved.length} 回分です)。
        </p>
        {removed}
      </>
    );
  }
  return (
    <div data-fund-history>
      <p style={NOTE}>
        いま保存されている計画 ({savedAtText(latest.at)} に保存) を、前に保存した計画と比べます。どちらも、いまの税の前提で計算し直した、計画どおりの数字です。
        欄に打っただけで保存していない数字は、ここには入りません。
      </p>
      {many && <YearPick label="前に保存した計画" dates={saved.slice(1).map(savedDay)} year={year} onPick={setPickedYear} />}
      {chosen === null ? (
        <p role="status" data-fund-history-no-year style={NOTE}>この年に保存した前の計画はありません。</p>
      ) : (
      <>
      <label style={{ display: 'block', fontSize: 12, margin: '0 0 6px' }}>
        比べる相手{' '}
        <select
          data-fund-history-pick
          aria-label="比べる相手 (前に保存した計画)"
          value={chosen.id}
          onChange={(e) => setChosenId(e.target.value)}
          style={{ border: '1px solid var(--control-border)', maxWidth: '100%' }}
        >
          {earlier.map((s) => (
            <option key={s.id} value={s.id}>
              {savedAtText(s.at)} に保存{s.id === saved[1]?.id ? ' (1 つ前)' : ''}
            </option>
          ))}
        </select>
      </label>
      {hidden > 0 && (
        <p data-fund-history-hidden style={NOTE}>
          {year === null
            ? `これより古い保存が ${hidden} 件あります。「見る年」で年を選ぶと、その年の保存から選べます (選ばないときは、新しい方から ${max} 件までです)。`
            : `この年の、これより古い保存 ${hidden} 件は、ここでは選べません (選べるのは、新しい方から ${max} 件までです)。`}
        </p>
      )}
      <Diff before={chosen.plan} after={latest.plan} heads={['前', 'いま']} mark="history" rates={rates} labels={labels} />
      <button
        type="button"
        data-fund-history-restore
        aria-label={`${savedAtText(chosen.at)} に保存した計画の数字を、欄に戻す`}
        onClick={() => {
          onRestore(chosen.plan);
          setRestoredId(chosen.id);
        }}
      >
        この前の計画の数字を、欄に戻す
      </button>
      {restoredId === chosen.id && (
        <p role="status" data-fund-history-restored style={{ ...NOTE, margin: '6px 0 0' }}>
          {restoredNote}
        </p>
      )}
      <p style={{ ...NOTE, margin: '12px 0 6px' }}>
        比べる相手に選んだ前の保存は、1 件ずつ消せます (消すと元に戻せません)。前の保存が 2 件以上あるときは、選んだ保存より古い物だけをまとめて消すことも、全部まとめて消すこともできます。いま保存されている計画は、ここからは消せません。
      </p>
      <button
        type="button"
        className="ghost"
        data-fund-history-remove
        aria-label={`${savedAtText(chosen.at)} に保存した計画を消す`}
        disabled={busy}
        onClick={() => onRemove(chosen)}
      >
        この前の保存を消す
      </button>
      {older > 1 && older < saved.length - 1 && (
        <>
          {' '}
          <button type="button" className="ghost" data-fund-history-remove-older aria-label={`${savedAtText(chosen.at)} までに保存した前の計画を消す`} disabled={busy} onClick={() => onRemoveUpTo(chosen.at)}>
            この保存と、これより古い保存を消す ({older} 件)
          </button>
        </>
      )}
      </>
      )}
      {saved.length > 2 && (
        <>
          {' '}
          <button type="button" className="ghost" data-fund-history-remove-all aria-label="前に保存した計画を全部消す" disabled={busy} onClick={onRemoveAll}>
            前の保存を全部消す ({saved.length - 1} 件)
          </button>
        </>
      )}
      {removed}
    </div>
  );
}
