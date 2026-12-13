import { navigateTo } from '../navigate';
import { START_GOALS } from '../data/startGuide';

/** いつも見せる用事の数。残りは「ほかの用事を見る」に畳む (2026-12-13 · スマホでホームを短く)。 */
export const START_GOALS_SHOWN = 3;

type Goal = (typeof START_GOALS)[number];

function GoalCard({ g }: { g: Goal }) {
  return (
    <article className="home-start-card" data-start-goal={g.id}>
      <h4>{g.title}</h4>
      <p className="home-start-when">{g.when}</p>
      {/*
        * 用意するもの・手順は畳む (2026-12-13 · 利用者の依頼「推奨案で進めて」)。前は 9 枚のカードが
        * 手順まで並べ、スマホで約 3 枚分あった (ホームの長さの半分)。見出し・使う場面・開くボタンはいつも見える。
        */}
      <details className="home-start-more" data-start-more>
        <summary>用意するもの・手順を見る</summary>
        <p className="home-start-prepare">
          <strong>用意するもの:</strong> {g.prepare}
        </p>
        <ol className="home-start-steps">
          {g.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </details>
      <button type="button" className="primary" onClick={() => navigateTo(g.target)}>
        「{g.targetLabel}」を開く
      </button>
    </article>
  );
}

/**
 * ホームの先頭に置く「やりたいことから始める」。
 * 用事の言葉で選び、開く画面を 1 つだけ示す (サイドバーの 74 項目を読まなくてよい)。
 */
export function StartGuide() {
  const shown = START_GOALS.slice(0, START_GOALS_SHOWN);
  const rest = START_GOALS.slice(START_GOALS_SHOWN);
  return (
    <section className="home-start" aria-label="やりたいことから始める" data-start-guide>
      <h3 className="home-start-title">やりたいことから始める</h3>
      <p className="home-start-lead">どの画面を使えばいいか分からないときは、用事に近いものを選んでください。</p>
      <div className="home-start-grid">
        {shown.map((g) => (
          <GoalCard key={g.id} g={g} />
        ))}
      </div>
      {rest.length > 0 && (
        <details className="home-start-others" data-start-others>
          <summary>ほかの用事を見る（{rest.length} 件）</summary>
          <div className="home-start-grid">
            {rest.map((g) => (
              <GoalCard key={g.id} g={g} />
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
