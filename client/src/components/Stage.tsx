import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { RoomSnapshot } from '../../../shared/protocol.js';
import type { ClientGameView, PeekRecord, StickerId, StickerPop } from '../../../shared/types.js';
import { MODIFIERS, STICKERS } from '../../../shared/items.js';
import type { NetState } from '../net/client.js';
import { Burst, Gear, Icon, Portrait, Prop, Sprite } from './Art.js';
import { CardView } from './Card.js';
import { CylinderMini, ShieldIcon } from './Icons.js';

export function StickerArt({ id }: { id: StickerId }) {
  if (id === 'PULL') return <Prop name="gun" />;
  if (id === 'SWEAT') return <Portrait seat={1} shocked />;
  if (id === 'ACTING' || id === 'GHOST_FAKE') return <Sprite sheet="faces" cell={3} />;
  if (id === 'FISHING') return <Portrait seat={5} />;
  if (id === 'SOLID') return <Sprite sheet="faces" cell={4} />;
  return <Prop name="ghost" />;
}

function Peek({ peek }: { peek: PeekRecord }) {
  const { card, invalidated } = peek;
  return (
    <span className="peek-badge">
      {invalidated ? (
        '已换牌 · 失效'
      ) : (
        <>
          <Gear item="UV_LENS" />
          {card.kind === 'REAL'
            ? `真 $${card.value}`
            : card.kind === 'FAKE'
              ? '假钞'
              : card.kind === 'WILD'
                ? '王牌'
                : '暗雷'}
        </>
      )}
    </span>
  );
}

export function Opponents({
  room,
  target,
  stickers,
  onSelect,
  effects,
}: {
  room: RoomSnapshot;
  target: number | null;
  stickers: StickerPop[];
  onSelect: (seat: number, alive: boolean) => void;
  effects: NetState['effects'];
}) {
  const { self, players, phase } = room.game!;
  const rivals = players.filter((p) => p.seat !== self.seat);
  const deciding = phase === 'DECIDE';
  const atPlay = phase === 'COMMIT' || deciding;
  return (
    <section className="opponents-row" aria-label="同桌对手" data-count={rivals.length}>
      {rivals.map((opp, i) => {
        const member = room.members.find((m) => m.seat === opp.seat);
        const badged = member?.managed ? '托管中' : !member?.online ? '回座中' : member.isBot ? 'AI' : '';
        const sticker = stickers.find((s) => s.targetSeat === opp.seat);
        const fx = effects.findLast((e) => e.seat === opp.seat);
        const peek =
          self.peeks.findLast((pk) => pk.targetSeat === opp.seat) ??
          (self.ghostPeek?.targetSeat === opp.seat ? self.ghostPeek : undefined);
        const selected = target === opp.seat;
        const threaten = selected && deciding && self.alive && !self.hasDecided;
        const arc = Math.abs((2 * i) / (rivals.length - 1) - 1);
        const done = deciding
          ? opp.hasDecided
          : phase === 'SHOP'
            ? opp.shopDone
            : phase === 'GHOST_VOTE'
              ? opp.ghostVoted
              : opp.hasCommitted;
        return (
          <button
            type="button"
            key={opp.seat}
            data-seat={opp.seat}
            disabled={!opp.alive}
            aria-pressed={selected}
            className={`opp-card${selected ? ' targeted' : ''}${!opp.alive ? ' dead' : ''}`}
            onClick={() => onSelect(opp.seat, opp.alive)}
            style={{ '--arc': arc * arc, '--order': i } as CSSProperties}
          >
            <span className="actor">
              <Portrait seat={opp.seat} shocked={threaten || (!!sticker && opp.alive)} />
              {!opp.alive && <Prop name="ghost" />}
              {selected && (
                <span className="crosshair">
                  <Icon name="aim" size={66} />
                </span>
              )}
              {badged && <span className="player-type">{badged}</span>}
              {opp.itemCount > 0 && opp.alive && (
                <span className="item-pips" title={`持有 ${opp.itemCount} 件道具`}>
                  {Array.from({ length: opp.itemCount }, (_, j) => (
                    <i key={j} />
                  ))}
                </span>
              )}
            </span>
            <span className="nameplate">
              <span className="opp-name" title={opp.name}>
                {room.hostSeat === opp.seat && <span title="桌主">♛ </span>}
                {opp.name}
              </span>
              <span className="opponent-health">
                {opp.alive ? (
                  <>
                    <CylinderMini bullets={opp.bullets} size={23} />
                    <span>{opp.bullets}/6</span>
                  </>
                ) : (
                  '幽灵'
                )}
                {opp.vest && <ShieldIcon size={15} />}
                <strong className="opp-chips">${opp.chips}</strong>
              </span>
            </span>
            {opp.alive && atPlay && opp.hasCommitted && (
              <span className="pledge locked" key={phase}>
                <span className="back-fan" aria-hidden="true">
                  {Array.from({ length: opp.committedCount }, (_, j) => (
                    <CardView key={j} faceDown mini />
                  ))}
                </span>
                <b className="claim-chip">
                  {deciding ? (
                    <>
                      <small>{opp.committedCount}张</small>${opp.claimedAmount}
                    </>
                  ) : (
                    `${opp.committedCount}张`
                  )}
                </b>
              </span>
            )}
            {done && (phase !== 'COMMIT' || !opp.alive) && (
              <span className="lock-check" aria-label="已表态">
                <Icon name="tick" size={15} />
              </span>
            )}
            {deciding && peek && <Peek peek={peek} />}
            {sticker && (
              <span key={sticker.id} className="sticker-pop" data-tone={STICKERS[sticker.sticker].tone}>
                <StickerArt id={sticker.sticker} />
                <span>
                  <small>{sticker.fromName}</small>
                  {STICKERS[sticker.sticker].text.replace('暗庄报信：', '')}
                </span>
              </span>
            )}
            {fx && !sticker && (
              <span className="fx-pop" key={fx.id}>
                {fx.item ? <Gear item={fx.item} /> : <Prop name="fist" />}
                <Burst count={8} />
              </span>
            )}
          </button>
        );
      })}
    </section>
  );
}

// Track the actual responsive positions, including the second row on a phone.
// A round-trip snapshot or a ticking clock must never move the aiming line.
export function AimLine({ stage, seat }: { stage: RefObject<HTMLElement | null>; seat: number }) {
  const svg = useRef<SVGSVGElement>(null);
  const [path, setPath] = useState('');
  useLayoutEffect(() => {
    const to = stage.current?.querySelector(`.opp-card[data-seat="${seat}"] .crosshair`);
    const from = stage.current?.querySelector('.aim-source');
    const gun = from?.parentElement;
    if (!to || !from || !gun || !svg.current) return;
    const edge = () => {
      const plane = svg.current?.getBoundingClientRect();
      if (!plane) return;
      const b = to.getBoundingClientRect();
      const x1 = b.left + b.width / 2 - plane.left,
        y1 = b.top + b.height / 2 - plane.top;
      const grip = gun.getBoundingClientRect();
      const dx = x1 - (grip.left + grip.width / 2 - plane.left);
      const dy = y1 - (grip.top + grip.height / 2 - plane.top);
      // The barrel in the prop atlas rises 23° toward the muzzle. Flip the
      // grip to the near side when switching across the centre of the gun.
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI - (dx < 0 ? -157 : -23);
      gun.style.transform = `rotate(${angle}deg) scaleX(${dx < 0 ? -1 : 1})`;
      const a = from.getBoundingClientRect();
      const x = a.left - plane.left,
        y = a.top - plane.top;
      setPath(`M${x} ${y} L${x1} ${y1}`);
    };
    const observer = new ResizeObserver(edge);
    [to, gun, svg.current].forEach((el) => observer.observe(el));
    edge();
    return () => {
      observer.disconnect();
      gun.style.removeProperty('transform');
    };
  }, [stage, seat]);
  return (
    <svg ref={svg} className="aim-line" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export function Pot({ game, cue, coach }: { game: ClientGameView; cue: string; coach: string }) {
  const mod = MODIFIERS[game.modifier];
  return (
    <section className="center-arena">
      <div className="pot-display">
        <span className="shoe">
          <Prop name="deck" />
        </span>
        <span className="jackpot">
          <span className="chip-glint" aria-hidden="true" />
          <Prop name="chips" />
          <span className="pot-display-value">
            <small>底 池</small>
            <strong key={game.pot} className="pot-amount">
              ${game.pot}
            </strong>
          </span>
        </span>
        <span className="table-gun">
          <Prop name="gun" />
          <i className="aim-source" />
        </span>
      </div>
      <div className="round-call">
        {game.modifier !== 'STANDARD' && (
          <span className="modifier" title={mod.desc}>
            {mod.name}
          </span>
        )}
        {game.redLight && <span className="red-light">红灯 · 怯场扣枪</span>}
        <b className="phase-cue" key={game.phase}>
          {cue}
        </b>
      </div>
      {coach && <p className="coach-strip">{coach}</p>}
    </section>
  );
}

// The only packets used here are public server effects. No card face is sent
// along the path of the UV lens, even on its owner's display.
export function ItemFlight({
  stage,
  effect,
}: {
  stage: RefObject<HTMLElement | null>;
  effect: NetState['effects'][number];
}) {
  const item = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = stage.current;
    const node = item.current;
    if (
      !root ||
      !node ||
      !node.animate ||
      !effect.targetSeat ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const seatRect = (n: number) =>
      root
        .querySelector(
          n === Number(root.dataset.seat) ? '.my-portrait' : `.opp-card[data-seat="${n}"] .actor`,
        )
        ?.getBoundingClientRect();
    const start = seatRect(effect.seat),
      end = seatRect(effect.targetSeat);
    if (!start || !end) return;
    const plane = root.getBoundingClientRect();
    const fx = node.animate(
      Array.from({ length: 15 }, (_, i) => {
        const t = i / 14;
        const x = start.left + start.width / 2,
          y = start.top + start.height / 2;
        const dx = x + t * (end.left + end.width / 2 - x) - plane.left;
        const dy = y + t * (end.top + end.height / 2 - y) - plane.top - 130 * t * (1 - t);
        return {
          opacity: Math.min(1, 10 * t, 9 * (1 - t)),
          transform: `translate(${dx}px,${dy}px) rotate(${(t - 1) * 118}deg)`,
        };
      }),
      { duration: 640, easing: 'cubic-bezier(.25,.4,.21,.96)' },
    );
    return () => fx.cancel();
  }, [effect, stage]);
  return (
    <span className="item-flight" aria-hidden="true" ref={item}>
      {effect.item && <Gear item={effect.item} />}
    </span>
  );
}
