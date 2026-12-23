/**
 * 断りの文を並べる (`AiEgressNotice` と `VoiceEgressNotice` が共有する · 2026-12-23)。
 *
 * 1 行目 (何を・どこへ送るか) は**いつも見える**。`foldable` なら残りを「くわしく」で開く形にする ——
 * スマホの浮いた窓では、断りが全部開いたままだと会話の本文と入力欄の場所が残らない。
 * 文は 1 字も変えず、隠れた行も「くわしく」を押せば読める。
 */
export function EgressLines({ lines, foldable, open = false }: { readonly lines: readonly string[]; readonly foldable: boolean; readonly open?: boolean }) {
  const [head, ...rest] = lines;
  const strong = <strong style={{ color: 'var(--text)' }}>{head}</strong>;
  const body = rest.map((line) => <div key={line}>{line}</div>);
  if (!foldable) {
    return (
      <>
        <div>{strong}</div>
        {body}
      </>
    );
  }
  return (
    <details open={open} data-egress-fold>
      <summary style={{ cursor: 'pointer', minHeight: 24 }}>
        {strong} <span>(くわしく)</span>
      </summary>
      {body}
    </details>
  );
}
