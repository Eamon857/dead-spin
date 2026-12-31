import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { ClientGameView } from '../../../shared/types.js';

type Point = { x: number; y: number };
function center(el: Element): Point {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// Play a short arc in table coordinates. Keeping the travelling pieces separate
// leaves tap targets and authoritative phase changes independent of animation.
function toss(root: HTMLElement, kind: 'chip' | 'back', a: Point, b: Point, delay: number) {
  const piece = document.createElement('span');
  piece.className = 'traveller ' + kind;
  piece.setAttribute('aria-hidden', 'true');
  const plane = root.getBoundingClientRect();
  piece.style.left = b.x - plane.left + 'px';
  piece.style.top = b.y - plane.top + 'px';
  root.appendChild(piece);
  const dx = a.x - b.x,
    dy = a.y - b.y;
  const from = kind === 'chip' ? 'scale(.85)' : 'scale(1.45)';
  const frames = Array.from({ length: 15 }, (_, i) => {
    const t = i / 14;
    const lift = 4 * Math.min(64, Math.hypot(dx, dy) / 4) * t * (1 - t);
    const spin = kind === 'chip' ? `rotateX(${360 * t}deg)` : `rotateY(${180 * t}deg)`;
    return {
      transform: `translate(${dx * (1 - t)}px, ${dy * (1 - t) - lift}px) rotate(${(1 - t) * 65}deg) ${spin} ${from}`,
      opacity: Math.min(1, 6 * t, 8 * (1 - t)),
    };
  });
  const anim = piece.animate(frames, {
    duration: 440,
    delay,
    fill: 'backwards',
    easing: 'cubic-bezier(.23,.48,.51,1)',
  });
  anim.onfinish = anim.oncancel = () => piece.remove();
}

export function useDealMotion(stage: RefObject<HTMLElement | null>, game: ClientGameView) {
  const { phase, round, self, players } = game;
  const lastHand = useRef(new Map<string, Point>());
  const lastPhase = useRef('');
  useLayoutEffect(() => {
    const root = stage.current;
    if (!root || !root.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const hand = root.querySelectorAll<HTMLElement>('.fan-slot');
    const deck = root.querySelector('.shoe');
    const pot = root.querySelector('.jackpot');
    const key = round + phase;
    const open = key !== lastPhase.current;
    lastPhase.current = key;
    if (phase === 'COMMIT' && !self.hasCommitted && self.alive && deck) {
      const origin = center(deck);
      if (open) lastHand.current.clear();
      hand.forEach((slot, i) => {
        const card = self.hand[i];
        if (!card || lastHand.current.has(card.id)) return;
        const end = center(slot);
        lastHand.current.set(card.id, end);
        // Only the ink and paper travel. A touch aimed at the last slot
        // during its stagger delay must still land on the stable button.
        const child = slot.querySelector('.card-stock');
        child?.animate(
          [
            {
              transform: `translate(${origin.x - end.x}px, ${origin.y - end.y}px) rotate(-45deg) scale(.4)`,
              opacity: 0,
            },
            { offset: 0.2, opacity: 1 },
            { transform: 'translateY(0) rotate(0) scale(1)', opacity: 1 },
          ],
          { delay: 54 * i, duration: 345, easing: 'cubic-bezier(.18,.7,.22,1)', fill: 'backwards' },
        );
      });
    }
    if (open && phase === 'COMMIT' && pot) {
      const dest = center(pot);
      for (const p of players.filter((p) => p.alive)) {
        const el = root.querySelector(
          p.seat === self.seat ? '.my-stats' : `.opp-card[data-seat="${p.seat}"]`,
        );
        if (el) toss(root, 'chip', center(el), dest, 80 + p.seat * 48);
      }
    }
    if ((phase === 'COMMIT' || phase === 'DECIDE') && self.hasCommitted && lastHand.current.size && pot) {
      const dest = center(pot);
      self.committed.forEach((card, i) => {
        const a = lastHand.current.get(card.id);
        if (a) toss(root, 'back', a, { x: dest.x + (i - 1) * 20, y: dest.y + 39 }, 35 * i);
      });
      lastHand.current.clear();
    }
    if (phase !== 'COMMIT') lastHand.current.clear();
  }, [stage, phase, round, self, players]);
}
