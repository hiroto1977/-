/**
 * 制度知識の画面の絞り込み (2026-12-12 · 利用者の依頼「UI や UX がスッキリするように」)。
 *
 * 前は確証済みの事実 (約 400 件) を 3 分野とも開いたまま並べ、スマホでは約 200 枚あった。
 * 画面は分野ごとに畳み、探すときは名前・中身・根拠の法令で絞り込む。
 * 比べる形は全角・半角と大文字・小文字をそろえ、空白と句読点を落とす (コンシェルジュの検索と同じ 1 つ)。
 */
import { normalizeForSearch } from './appKnowledge';
import type { ComplianceFact } from './complianceKnowledge';

/** 打った語がこの事実に当たるか。空の語 (空白だけを含む) はどれにも当たる。 */
export function matchesComplianceQuery(fact: Pick<ComplianceFact, 'title' | 'statement' | 'authority'>, query: string): boolean {
  // 空の語は `includes('')` がどの欄にも当たるので、別の門を置かない (置くと同じ答えを 2 度書くことになる)。
  const q = normalizeForSearch(query);
  return [fact.title, fact.statement, fact.authority].some((field) => normalizeForSearch(field).includes(q));
}

/**
 * 絞り込んだ結果を言う 1 文 (語が空なら null)。件数は当たった事実の id の集合から数える
 * (集合の大きさは必ず 0 以上の整数 —— 数を渡すと、読めない数を 0 件と言う道が開く)。
 */
export function complianceSearchNote(query: string, hits: ReadonlySet<string>): string | null {
  if (normalizeForSearch(query) === '') return null;
  return hits.size === 0 ? '当たる事実はありません。' : `当たった事実は ${hits.size} 件です。`;
}
