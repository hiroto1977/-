import { voiceEgressNoticeLines, type VoiceEgressSubject } from '../../shared/voiceEgressNotice';
import { EgressLines } from './EgressLines';

/**
 * **マイクの声についての断り (画面側)。**
 *
 * 文面は `shared/voiceEgressNotice.ts` が 1 か所で持つ。ここは並べるだけ ——
 * マイクの入口は 3 つ (全画面の `VoiceCommandBar`・`VillagePage`・コンシェルジュの 🎤) なので、
 * CLAUDE.md の「視覚的な部品が 2 つ以上の画面で要るなら `components/` へ」に従う
 * (2026-09-09 · パス 108)。
 *
 * `data-voice-egress` を付けるのは、**マイクを開く入口すべてに断りが在ること**を
 * 検査が走査するための印。3 つ目の入口が黙って増えたら、その走査が鳴る。
 *
 * `compact` は見出し行の帯 (`VoiceCommandBar` は画面上端の細い列に居るので、
 * 文字を小さくして詰める)。文面は変えない —— 場所で言うことを変えない。
 * `foldable` は 1 行目だけを見せ、残りを「くわしく」で開く (幅の狭い会話の窓)。
 */
export function VoiceEgressNotice({
  subject,
  compact = false,
  foldable = false,
}: {
  readonly subject: VoiceEgressSubject;
  readonly compact?: boolean;
  readonly foldable?: boolean;
}) {
  return (
    <div
      data-voice-egress
      style={{
        fontSize: compact ? 11 : 12,
        lineHeight: 1.6,
        padding: compact ? '4px 6px' : '8px 10px',
        marginBottom: compact ? 0 : 12,
        border: '1px solid var(--border)',
        borderRadius: 6,
        color: 'var(--text-mute)',
        maxWidth: compact ? 520 : undefined,
      }}
    >
      <EgressLines lines={voiceEgressNoticeLines(subject)} foldable={foldable} />
    </div>
  );
}
