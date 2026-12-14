/**
 * 畳んだ節 (`<details>`) を、見るべき物が出たときに開く —— **閉じるのは利用者だけ**。
 *
 * ★ `open={attention || undefined}` と書くと、断りが消えた瞬間に React が `open` を外し、
 * 利用者が入力している最中の節が閉じる (2026-12-14 実測: 欄を開いて誤った値を打ち、直した途端に畳まれた)。
 * ここでは開閉を state で持ち、`attention` が立ったときだけ開く。閉じる向きには動かさない。
 */
import { useEffect, useState, type SyntheticEvent } from 'react';

export function useOpenOnAttention(attention: boolean): {
  open: boolean;
  onToggle: (e: SyntheticEvent<HTMLDetailsElement>) => void;
} {
  const [open, setOpen] = useState(attention);
  useEffect(() => {
    if (attention) setOpen(true);
  }, [attention]);
  return { open, onToggle: (e) => setOpen(e.currentTarget.open) };
}
