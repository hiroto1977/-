import { aiEgressNoticeLines, type AiEgressSubject } from '../../shared/aiEgressNotice';
import { EgressLines } from './EgressLines';

/**
 * **AI へ何を送るかの断り (画面側)。**
 *
 * 文面は `shared/aiEgressNotice.ts` が 1 か所で持つ。ここは並べるだけ ——
 * 5 つの画面が同じ物を刷るので、CLAUDE.md の
 * 「視覚的な部品が 2 つ以上の画面で要るなら `components/` へ」に従う
 * (2026-09-09 · パス 106)。
 *
 * `data-ai-egress` を付けるのは、**送る画面すべてに断りが在ること**を検査が
 * 走査するための印。新しい AI の画面が黙って増えたら、その走査が鳴る。
 *
 * `foldable` は幅の狭い会話の窓のための形 (1 行目はいつも見え、残りは「くわしく」で開く)。
 * 送り先を確認できないときとプロキシを通るときは、大事な文が 2 行目以降に在るので開いたまま出す。
 */
export function AiEgressNotice({ subject, foldable = false }: { readonly subject: AiEgressSubject; readonly foldable?: boolean }) {
  const { unknown = false, viaProxy = [] } = subject.recipients;
  return (
    <div
      data-ai-egress
      style={{
        fontSize: 12,
        lineHeight: 1.7,
        padding: '8px 10px',
        marginBottom: 12,
        border: '1px solid var(--border)',
        borderRadius: 6,
        color: 'var(--text-mute)',
      }}
    >
      <EgressLines lines={aiEgressNoticeLines(subject)} foldable={foldable} open={unknown || viaProxy.length > 0} />
    </div>
  );
}
