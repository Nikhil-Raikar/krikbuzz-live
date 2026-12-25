// Meeting-style reactions: they float up over the whole screen, with the sender's name.
import { useCallback, useRef, useState } from 'react';

export const REACTIONS = { clap: '👏', fire: '🔥', party: '🎉', bat: '🏏', shock: '😱', sad: '😭' } as const;
export type ReactionKind = keyof typeof REACTIONS;
interface Floating { id: number; emoji: string; name: string; x: number; drift: number }

export function useFloating() {
  const [items, setItems] = useState<Floating[]>([]);
  const next = useRef(0);
  const launch = useCallback((kind: string, name: string) => {
    const emoji = REACTIONS[kind as ReactionKind];
    if (!emoji) return;
    const id = next.current++;
    setItems(list => [...list.slice(-30), { id, emoji, name, x: 6 + Math.random() * 78, drift: Math.random() * 90 - 45 }]);
    setTimeout(() => setItems(list => list.filter(i => i.id !== id)), 3600);
  }, []);
  return { items, launch };
}

export const FloatingLayer = ({ items }: { items: Floating[] }) => (
  <div className="floaters" aria-hidden="true">
    {items.map(i => (
      <span key={i.id} style={{ left: `${i.x}%`, ['--drift' as string]: `${i.drift}px` }}>
        <b>{i.emoji}</b><small>{i.name}</small>
      </span>
    ))}
  </div>
);
