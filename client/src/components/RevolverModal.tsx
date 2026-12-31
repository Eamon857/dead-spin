import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { showdownTiming } from '../../../shared/timing.js';
import type { AccusationResolution, RevolverPullOutcome } from '../../../shared/types.js';
import { sound } from '../audio/sound.js';
import { Burst, Gear, Portrait, Prop } from './Art.js';
import { CardView } from './Card.js';

const REASON_TEXT: Record<RevolverPullOutcome['reason'], string> = {
  CAUGHT_LIE: '吹牛被抓',
  CAUGHT_BOMB: '藏雷被抓 · 先加一弹',
  FALSE_ACCUSE: '抓错了 · 钓鱼反杀',
  COWARD: '怯场受罚 · 强制扣枪',
};

// The clock belongs to the room. A suspended or reconnecting viewer goes
// straight to the current frame, never through a queue of overdue shots.
export function revolverFrame(count: number, shotMs: number, verdictMs: number, elapsedMs: number) {
  if (!count || elapsedMs >= count * shotMs) return null;
  const elapsed = Math.max(0, elapsedMs);
  const index = Math.floor(elapsed / shotMs);
  const offset = elapsed - index * shotMs;
  const verdict = offset >= verdictMs;
  return {
    index,
    verdict,
    offset,
    nextMs: index * shotMs + (verdict ? shotMs : verdictMs) - elapsedMs,
  };
}

export function RevolverModal({
  pulls,
  onDone,
  endsAt,
  accusations,
}: {
  pulls: RevolverPullOutcome[];
  onDone: () => void;
  endsAt: number | null;
  accusations: AccusationResolution[];
}) {
  const count = pulls.length;
  const { shotMs, verdictMs, durationMs } = showdownTiming(count, accusations.length);
  const [mountedAt] = useState(Date.now);
  const start = endsAt === null ? mountedAt : endsAt - durationMs;
  const [frame, setFrame] = useState(() => revolverFrame(count, shotMs, verdictMs, Date.now() - start));
  const latest = useRef({ pulls, onDone });
  const played = useRef(-1);
  const finished = useRef(false);
  const cancelCue = useRef<(() => void) | undefined>(undefined);

  // A new snapshot or a countdown render must not restart the timeline.
  useLayoutEffect(() => {
    latest.current = { pulls, onDone };
  }, [pulls, onDone]);

  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    cancelCue.current?.();
    latest.current.onDone();
  }, []);

  useEffect(() => {
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      if (finished.current || document.hidden) return;
      const now = Date.now() - start;
      if (now < 0) {
        timer = window.setTimeout(sync, -now);
        return;
      }
      const next = revolverFrame(count, shotMs, verdictMs, now);
      if (!next) return finish();

      const cue = 2 * next.index + Number(next.verdict);
      if (cue > played.current) {
        played.current = cue;
        setFrame(next);
        cancelCue.current?.();
        const shot = latest.current.pulls[next.index]!;
        if (!next.verdict) {
          cancelCue.current = sound.play('spin', { durationMs: verdictMs, offsetMs: next.offset });
        } else if (next.offset - verdictMs < 120) {
          // Don't fire a stale gunshot after restoring a hidden page.
          cancelCue.current = sound.play(shot.vestBlocked ? 'vest' : shot.fired ? 'bang' : 'click');
        }
      }
      timer = window.setTimeout(sync, next.nextMs);
    };

    timer = window.setTimeout(sync, 0);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [start, count, shotMs, verdictMs, finish]);

  useEffect(() => () => cancelCue.current?.(), []);

  if (!frame) return null;
  const { index, verdict } = frame;
  const current = pulls[index];
  if (!current) return null;
  const outcome = !verdict ? '' : current.vestBlocked ? 'VEST' : current.fired ? 'BANG' : 'CLICK';

  const holes = Array.from({ length: 6 }, (_, i) => {
    const rad = (i * 60 - 90) * (Math.PI / 180);
    return {
      cx: 100 + Math.cos(rad) * 52,
      cy: 100 + Math.sin(rad) * 52,
      loaded: i < current.bulletsBefore,
    };
  });

  // Reveal only the adjudicated pile associated with this pull, never the
  // hand of an accuser (a player may both accuse and be accused in one round).
  const pile =
    current.reason === 'COWARD'
      ? null
      : accusations.find((a) =>
          current.reason === 'FALSE_ACCUSE'
            ? !a.isLie && a.accuserSeats.includes(current.seat)
            : a.isLie && a.targetSeat === current.seat,
        );
  return (
    <div
      className="revolver-overlay"
      data-result={outcome}
      data-shot={index + 1}
      role="dialog"
      aria-label="左轮处决"
    >
      <div className="revolver-stage">
        <header className="revolver-kicker">
          <span>DEAD SPIN</span>
          <span className="shot-progress" aria-hidden="true">
            {pulls.map((_, i) => (
              <i key={i} data-state={i === index ? 'now' : i < index ? 'past' : ''} />
            ))}
          </span>
          第 {index + 1} / {pulls.length} 枪
        </header>
        <div className="comic-frame" key={index}>
          <div className="shot-actor">
            <div className="impact-lines" />
            <Portrait seat={current.seat} shocked={outcome !== 'CLICK' && outcome !== 'VEST'} />
            {outcome === 'BANG' && <Prop name="ghost" />}
            {outcome === 'VEST' && <Gear item="VEST" />}
          </div>
          <div className="spin-panel">
            <div className="cylinder-wrap">
              <span className="firing-pin" />
              <svg
                key={index}
                className="cylinder-rotor"
                viewBox="0 0 200 200"
                style={{
                  transform: `rotate(${1080 - current.chamberIndex * 60}deg)`,
                  animationDuration: `${verdictMs}ms`,
                  animationDelay: `-${frame.offset}ms`,
                }}
              >
                <defs>
                  <radialGradient id="steelBody" cx="42%" cy="35%" r="65%">
                    <stop offset="0%" stopColor="#485358" />
                    <stop offset="55%" stopColor="#202729" />
                    <stop offset="100%" stopColor="#0d1112" />
                  </radialGradient>
                  <radialGradient id="brassCase" cx="35%" cy="35%" r="65%">
                    <stop offset="0%" stopColor="#fff0b8" />
                    <stop offset="55%" stopColor="#d99a32" />
                    <stop offset="100%" stopColor="#7b4a10" />
                  </radialGradient>
                </defs>
                <circle cx="100" cy="100" r="88" fill="url(#steelBody)" stroke="#c99848" strokeWidth="4" />
                <circle cx="100" cy="100" r="83" fill="none" stroke="#ffe7aa" strokeWidth="1.4" />
                <circle
                  cx="100"
                  cy="100"
                  r="79"
                  fill="none"
                  stroke="#ab8c60"
                  strokeWidth="2"
                  strokeDasharray="2 8"
                />
                <path
                  d="M100 68l8 19 20-3-12 16 12 16-20-3-8 19-8-19-20 3 12-16-12-16 20 3z"
                  fill="#614e3a"
                  stroke="#e1ac5a"
                  strokeWidth="1.5"
                />
                <circle cx="100" cy="100" r="18" fill="#111617" stroke="#859296" strokeWidth="2.5" />
                <circle cx="100" cy="100" r="7" fill="#c99848" />
                {holes.map((h, i) => (
                  <g key={i}>
                    <circle
                      cx={h.cx}
                      cy={h.cy}
                      r="20"
                      fill="#060808"
                      stroke={verdict && i === current.chamberIndex ? '#fff3bd' : '#758487'}
                      strokeWidth="2.4"
                    />
                    {h.loaded && (
                      <>
                        <circle
                          cx={h.cx}
                          cy={h.cy}
                          r="15.5"
                          fill="url(#brassCase)"
                          stroke="#ff355e"
                          strokeWidth="2"
                        />
                        <circle cx={h.cx} cy={h.cy} r="5.5" fill="#ff355e" />
                      </>
                    )}
                  </g>
                ))}
              </svg>
              {verdict && <Burst count={outcome === 'CLICK' ? 10 : 24} />}
            </div>
            <div className="verdict-stamp" data-outcome={outcome} aria-live="polite">
              {!verdict && (
                <small>
                  {current.totalPulls > 1
                    ? `双倍枪管 ${current.pullNumber}/${current.totalPulls}`
                    : '扣动扳机…'}
                </small>
              )}
              {outcome === 'CLICK' && (
                <>
                  <b>CLICK!</b>
                  <small>{current.vestSaved ? '空膛 · 马甲已消耗' : '空膛生还'}</small>
                </>
              )}
              {outcome === 'VEST' && (
                <>
                  <b>CLANG!</b>
                  <small>马甲挡弹</small>
                </>
              )}
              {outcome === 'BANG' && (
                <>
                  <b>BANG!</b>
                  <small>淘汰出局</small>
                </>
              )}
            </div>
          </div>
          <div className="shot-caption">
            <h3 className="revolver-victim">{current.name}</h3>
            <span className="revolver-reason">{REASON_TEXT[current.reason]}</span>
          </div>
        </div>
        <div className="evidence" key={'evidence' + index}>
          {pile ? (
            <>
              <div className="evidence-label">
                <b>
                  {pile.targetName} 报 ${pile.claimedAmount}
                </b>
                <strong data-lie={pile.isLie}>{pile.isLie ? '虚报' : '属实'}</strong>
              </div>
              <div className="showdown-cards-list">
                {pile.cards.map((card, i) => (
                  <CardView key={card.id} card={card} mini uvReveal delayMs={i * 70} />
                ))}
              </div>
            </>
          ) : (
            <>
              <Prop name="gun" />
              <strong>怯场罚枪</strong>
            </>
          )}
        </div>
        <div className="revolver-meta">
          <span>
            实弹 <b>{current.bulletsBefore}/6</b>
            {verdict && !current.fired && <b> → {current.bulletsAfter}/6</b>}
          </span>
          <button type="button" className="btn-ghost" onClick={finish}>
            跳过动画
          </button>
        </div>
      </div>
    </div>
  );
}
