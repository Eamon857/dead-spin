import type { CSSProperties, MouseEvent } from 'react';
import { useState } from 'react';
import type { Card as CardModel } from '../../../shared/types.js';
import { Sprite } from './Art.js';

interface CardProps {
  card?: CardModel;
  faceDown?: boolean;
  selected?: boolean;
  interactive?: boolean;
  mini?: boolean;
  uvReveal?: boolean;
  delayMs?: number;
  onClick?: () => void;
}

export function CardView({
  card,
  faceDown = false,
  selected = false,
  interactive = false,
  mini = false,
  uvReveal = false,
  delayMs = 0,
  onClick,
}: CardProps) {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 35 });

  const onMove = (e: MouseEvent<HTMLButtonElement | HTMLDivElement>) => {
    if (!interactive || window.matchMedia('(prefers-reduced-motion: reduce), (hover: none)').matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    setTilt({
      rx: (0.5 - y) * 16,
      ry: (x - 0.5) * 18,
      gx: Math.round(x * 100),
      gy: Math.round(y * 100),
    });
  };

  const reset = () => setTilt({ rx: 0, ry: 0, gx: 50, gy: 35 });

  const style = {
    '--rx': `${tilt.rx.toFixed(1)}deg`,
    '--ry': `${tilt.ry.toFixed(1)}deg`,
    '--glare-x': `${tilt.gx}%`,
    '--glare-y': `${tilt.gy}%`,
    animationDelay: delayMs ? `${delayMs}ms` : undefined,
  } as CSSProperties;

  const classes = [
    'ds-card',
    mini ? 'mini' : '',
    interactive ? 'interactive' : '',
    selected ? 'selected' : '',
    uvReveal ? 'uv-reveal' : '',
  ]
    .filter(Boolean)
    .join(' ');

  if (faceDown || !card) {
    return (
      <div className={classes} data-kind="BACK" style={style} aria-label="暗牌">
        <span className="ds-card-frame" />
        <svg viewBox="0 0 60 90" fill="currentColor" aria-hidden="true">
          <path d="M30 3 35 20 30 16 25 20ZM9 16 23 21 22 26ZM51 16 37 21 38 26Z" />
          <path d="M30 22C21 35 11 38 11 47a10 10 0 0 0 17 7l-5 12h14l-5-12a10 10 0 0 0 17-7C49 38 39 35 30 22Z" />
          <path d="M8 63Q24 70 30 88Q36 70 52 63L30 73Z" />
        </svg>
      </div>
    );
  }

  const real = card.kind === 'REAL';
  const cell = real ? card.value - 1 : card.kind === 'FAKE' ? 3 : card.kind === 'WILD' ? 4 : 5;
  const corner = real ? '$' + card.value : card.kind === 'FAKE' ? '假' : card.kind === 'WILD' ? '★' : '雷';
  const label = real ? '真钞' : card.kind === 'FAKE' ? '假钞' : card.kind === 'WILD' ? '$1–4' : '暗雷';
  const content = (
    <span className="card-stock">
      <span className="ds-card-frame" />
      <span className="ds-card-top">{corner}</span>
      <Sprite sheet="faces" cell={cell} />
      <span className="ds-card-tag">{label}</span>
      <span className="ds-card-bot" aria-hidden="true">
        {corner}
      </span>
    </span>
  );

  if (interactive) {
    return (
      <button
        type="button"
        className={classes}
        data-kind={card.kind}
        style={style}
        aria-label={real ? `真钞 $${card.value}` : card.kind === 'WILD' ? '王牌 $1–$4' : label}
        aria-pressed={selected}
        onClick={onClick}
        onMouseMove={onMove}
        onMouseLeave={reset}
      >
        {content}
      </button>
    );
  }

  return (
    <div className={classes} data-kind={card.kind} style={style}>
      {content}
    </div>
  );
}
