import { type CSSProperties } from 'react';
import type { ItemId } from '../../../shared/types.js';

// Each original sheet is a 3 × 2 grid. Only the seat index or a public
// event changes the pose. No animation depends on opponents' hidden cards.
type Sheet = 'players' | 'alarm' | 'gear' | 'props' | 'faces';

export function Sprite({ sheet, cell }: { sheet: Sheet; cell: number }) {
  return (
    <span className={`sprite sprite-${sheet}`} aria-hidden="true">
      <img
        src={`/art/${sheet}.webp`}
        alt=""
        draggable={false}
        style={{ left: `${-100 * (cell % 3)}%`, top: `${-100 * Math.floor(cell / 3)}%` }}
      />
    </span>
  );
}

export function Portrait({ seat, shocked = false }: { seat: number; shocked?: boolean }) {
  return <Sprite sheet={shocked ? 'alarm' : 'players'} cell={seat - 1} />;
}

const equipment: Record<ItemId, number> = {
  UV_LENS: 0,
  UNLOAD: 1,
  DOUBLE_BARREL: 2,
  VEST: 3,
  SWAP: 4,
  LOAD_FOE: 5,
};

export function Gear({ item }: { item: ItemId }) {
  return <Sprite sheet="gear" cell={equipment[item]} />;
}

const props = { gun: 0, chips: 1, deck: 2, ghost: 3, crown: 4, fist: 5 };

export function Prop({ name }: { name: keyof typeof props }) {
  return <Sprite sheet="props" cell={props[name]} />;
}

export function Dust({ count = 21 }: { count?: number }) {
  return (
    <div className="lamp-dust" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <i
          key={i}
          style={{
            left: `${(29 * i + 9) % 97}%`,
            top: `${(47 * i + 7) % 96}%`,
            animationDuration: `${(i % 6) + 5}s`,
            animationDelay: `-${((i * 61) % 79) / 10}s`,
          }}
        />
      ))}
    </div>
  );
}

export function Burst({ count = 14 }: { count?: number }) {
  return (
    <span className="burst" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <i
          key={i}
          style={
            {
              '--angle': `${(360 * i) / count}deg`,
              '--reach': `${42 + ((i * 47) % 58)}px`,
              animationDelay: `${(i * 31) % 110}ms`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}

const icons = {
  plus: 'M12 5v14M5 12h14',
  join: 'M3 12h12m-5-5 5 5-5 5M15 3h6v18h-6',
  leave: 'M9 3H3v18h6m0-9h12m-5-5 5 5-5 5',
  music: 'M9 17V6l11-3v11M9 17a3 3 0 1 0-6 0 3 3 0 1 0 6 0m11-3a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  sound: 'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14',
  book: 'M12 6q-4-4-10-2v15q5-2 10 2 5-4 10-2V4q-6-2-10 2v15',
  pen: 'M4 16 16 4q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4',
  copy: 'M8 8h12v13H8zM4 15V3h10',
  bolt: 'M14 2 4 14h7l-1 8 10-13h-7z',
  aim: 'M12 4a8 8 0 1 0 .01 0M12 1v6m0 10v6M1 12h6m10 0h6M12 12h.1',
  play: 'M6 4v16l13-8z',
  tick: 'M4 12l5 5L20 6',
  cards: 'M8 3h12v16H8zM5 7 2 8l4 14 10-1m-2-13-2 3 2 3 2-3z',
  time: 'M12 2a10 10 0 1 0 .01 0M12 6v6l4 2',
  back: 'M20 12H4m7-7-7 7 7 7',
};
export function Icon({
  name,
  size = 20,
  muted = false,
}: {
  name: keyof typeof icons;
  size?: number;
  muted?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
      {muted && <path d="M3 3l18 18" stroke="#ff755b" strokeWidth="3" />}
    </svg>
  );
}
