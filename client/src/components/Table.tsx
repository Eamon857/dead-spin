import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { honestRange, minCardsForModifier } from '../../../shared/engine.js';
import { ITEMS, STICKERS } from '../../../shared/items.js';
import type { RoomSnapshot } from '../../../shared/protocol.js';
import type { ItemId, StickerId, StickerPop } from '../../../shared/types.js';
import { client, type NetState } from '../net/client.js';
import { sound } from '../audio/sound.js';
import { CardView } from './Card.js';
import { ChipIcon, CylinderMini, ShieldIcon } from './Icons.js';
import { Showdown, GameOver } from './Settlement.js';
import { Dust, Gear, Icon, Portrait, Prop } from './Art.js';
import { Opponents, Pot, AimLine, StickerArt, ItemFlight } from './Stage.js';
import { useDealMotion } from './Motion.js';
import { Market, Vote } from './Market.js';
import { RevolverModal } from './RevolverModal.js';

function useCountdown(endsAt: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!endsAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, [endsAt]);
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

const PHASE = {
  LOBBY: '组桌',
  GHOST_VOTE: '暗庄投票',
  COMMIT: '扣牌报价',
  DECIDE: '掀桌抓鬼',
  SHOWDOWN: '紫外验钞',
  SHOP: '黑市',
  GAME_OVER: '终局',
};

function coachCopy(phase: string, round: number) {
  if (phase === 'COMMIT')
    return round === 1
      ? '试试 $3 ＋ ★，报 $4–7 都是真。报 $9 就是吹牛。'
      : '没被抓包且活下来，报价最高的拿底池。';
  if (phase === 'DECIDE')
    return round === 1 ? '单张最高 $4。抓那个只扣一张、却敢报 $9 的！' : '抓中他扣枪，抓错你赔钱、你扣枪。';
  return '';
}

export function Table({
  room,
  stickers,
  effects,
  onOpenRules,
  sfxOn,
  bgmOn,
}: {
  room: RoomSnapshot;
  stickers: StickerPop[];
  effects: NetState['effects'];
  onOpenRules: () => void;
  sfxOn: boolean;
  bgmOn: boolean;
}) {
  const g = room.game!;
  const me = g.self;
  const isReport = g.phase === 'SHOWDOWN' || g.phase === 'GAME_OVER';
  const mySticker = stickers.find((s) => s.targetSeat === me.seat);

  // Local interactive selection states
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [claim, setClaim] = useState<number>(3);
  const [targetSeat, setTargetSeat] = useState<number | null>(null);
  const [useDouble, setUseDouble] = useState(false);
  const [activeItemMode, setActiveItemMode] = useState<'UV_LENS' | 'LOAD_FOE' | 'SWAP' | null>(null);
  const [swapCommitId, setSwapCommitId] = useState<string | null>(null);
  const [revolverRoundDone, setRevolverRoundDone] = useState<number>(0);

  const secondsLeft = useCountdown(g.phaseEndsAt);
  const [timerTotal, setTimerTotal] = useState(0);
  useEffect(() => {
    setTimerTotal(g.phaseEndsAt ? Math.max(1, Math.ceil((g.phaseEndsAt - Date.now()) / 1000)) : 0);
  }, [g.phaseEndsAt]);

  // Reset local selections on phase/round transitions
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    setSelectedIds([]);
    setClaim(3);
    setTargetSeat(null);
    setUseDouble(false);
    setActiveItemMode(null);
    setSwapCommitId(null);
    if (g.phase === 'GAME_OVER') {
      sound.play('win');
    }
  }, [g.round, g.phase]);

  const selectedCards = me.hand.filter((c) => selectedIds.includes(c.id));
  const honest = honestRange(selectedCards);
  const minCards = minCardsForModifier(g.modifier);
  const opponents = g.players.filter((p) => p.seat !== me.seat);

  const showRevolverModal =
    g.phase === 'SHOWDOWN' && (g.showdown?.pulls.length ?? 0) > 0 && revolverRoundDone !== g.round;

  const toggleCard = (id: string) => {
    if (g.phase === 'COMMIT' && !me.hasCommitted && me.alive) {
      sound.play('card');
      const next = selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id];
      if (next.length > 3) {
        client.notify('最多扣 3 张 · 再点选中的牌可取消');
        return;
      }
      setSelectedIds(next);
      // Only a local selection change may suggest a price. STATE never overwrites a bluff.
      const range = honestRange(me.hand.filter((c) => next.includes(c.id)));
      setClaim(range?.[1] ?? Math.min(9, (next.length || 1) * 3));
      return;
    }
    // Swap mode: pick replacement card from hand
    if (g.phase === 'DECIDE' && activeItemMode === 'SWAP' && swapCommitId) {
      sound.play('item');
      client.send({
        type: 'ACTION',
        action: {
          type: 'USE_ITEM',
          item: 'SWAP',
          commitCardId: swapCommitId,
          handCardId: id,
        },
      });
      setActiveItemMode(null);
      setSwapCommitId(null);
    }
  };

  const submitCommit = () => {
    if (selectedIds.length < minCards) return;
    sound.play('chip');
    client.send({
      type: 'ACTION',
      action: { type: 'COMMIT', cardIds: selectedIds, claimedAmount: claim },
    });
  };

  const triggerItem = (item: ItemId) => {
    if (g.phase !== 'DECIDE' || me.hasDecided || (me.usedItemThisRound && item !== 'DOUBLE_BARREL')) return;
    if (item === 'DOUBLE_BARREL') {
      sound.play('item');
      setUseDouble((v) => !v);
      return;
    }
    if (item === 'UNLOAD' || item === 'VEST') {
      setActiveItemMode(null);
      sound.play('item');
      client.send({ type: 'ACTION', action: { type: 'USE_ITEM', item } });
      return;
    }
    if (item === 'UV_LENS' || item === 'LOAD_FOE') {
      if (activeItemMode === item) {
        setActiveItemMode(null);
      } else {
        sound.play('card');
        setActiveItemMode(item);
      }
      return;
    }
    if (item === 'SWAP') {
      if (me.hand.length === 0) {
        client.notify('手牌已空，无法换牌', true);
        return;
      }
      sound.play('card');
      setActiveItemMode(activeItemMode === 'SWAP' ? null : 'SWAP');
      setSwapCommitId(activeItemMode === 'SWAP' ? null : (me.committed[0]?.id ?? null));
    }
  };

  const clickOpponent = (seat: number, alive: boolean) => {
    if (!alive) return;
    // Item targeting is resolved before choosing a player for an accusation.
    if (g.phase === 'DECIDE' && !me.hasDecided && me.alive) {
      if (activeItemMode === 'UV_LENS' || activeItemMode === 'LOAD_FOE') {
        if (activeItemMode === 'LOAD_FOE' && opponents.find((p) => p.seat === seat)?.bullets === 6) {
          client.notify('对手弹巢已满，请另选一人', true);
          return;
        }
        sound.play(activeItemMode === 'UV_LENS' ? 'uv' : 'item');
        client.send({
          type: 'ACTION',
          action: { type: 'USE_ITEM', item: activeItemMode, targetSeat: seat },
        });
        setActiveItemMode(null);
        return;
      }
    }
    sound.play('card');
    setTargetSeat((prev) => (prev === seat ? null : seat));
  };

  const submitDecision = (kind: 'HOLD' | 'ACCUSE') => {
    if (kind === 'ACCUSE' && !targetSeat) {
      client.notify('请先点击上方一位对手作为掀桌目标！', true);
      return;
    }
    sound.play(kind === 'ACCUSE' ? 'knock' : 'chip');
    client.send({
      type: 'ACTION',
      action:
        kind === 'ACCUSE'
          ? { type: 'DECIDE', kind: 'ACCUSE', targetSeat: targetSeat!, doubleBarrel: useDouble }
          : { type: 'DECIDE', kind: 'HOLD' },
    });
  };

  const sendSticker = (sticker: StickerId) => {
    const dest = targetSeat ?? opponents.find((o) => o.alive)?.seat ?? me.seat;
    sound.play('sticker');
    client.send({ type: 'STICKER', targetSeat: dest, sticker });
  };

  const copyInvite = async () => {
    sound.play('chip');
    try {
      await navigator.clipboard.writeText(`${location.origin}/?room=${room.code}`);
      client.notify('已复制房间链接！');
    } catch {
      client.notify(`房间号：${room.code}`);
    }
  };

  const stage = useRef<HTMLElement>(null);
  useDealMotion(stage, g);
  const deciding = g.phase === 'DECIDE';
  const playing = deciding || g.phase === 'COMMIT';
  const picking = g.phase === 'COMMIT' && me.alive && !me.hasCommitted;
  const swapping = deciding && activeItemMode === 'SWAP';
  const target = opponents.find((p) => p.seat === targetSeat);
  const aiming =
    deciding &&
    me.alive &&
    !!target &&
    !activeItemMode &&
    (!me.hasDecided || (me.decision?.kind === 'ACCUSE' && me.decision.targetSeat === target.seat));
  const honestClaim = honest && claim >= honest[0] && claim <= honest[1];
  const quote = me.claimedAmount;
  const cue = !me.alive
    ? deciding
      ? '偷看线索仅你可见 · 点对手贴纸报信'
      : '幽灵观战 · 等待扣牌'
    : picking
      ? selectedCards.length
        ? `已选 ${selectedCards.length} 张 · 点筹码报价`
        : `选 ${minCards}–3 张牌 · 最高报价赢底池`
      : !deciding
        ? `已扣 ${me.committed.length} 张 · 报 $${quote}，等对手扣牌`
        : me.hasDecided
          ? me.decision?.kind === 'ACCUSE'
            ? `已抓 ${opponents.find((p) => p.seat === me.decision?.targetSeat)?.name} · 等待开牌`
            : '稳一手 · 等待开牌'
          : activeItemMode === 'UV_LENS'
            ? '点对手 · 偷看 1 张暗牌'
            : activeItemMode === 'LOAD_FOE'
              ? '点对手 · 塞入 1 发实弹'
              : swapping
                ? '先点要换的暗牌，再点手牌'
                : target
                  ? `瞄准 ${target.name} · ${target.committedCount} 张报 $${target.claimedAmount}`
                  : '点对手抓鬼，或稳一手';
  const coach =
    room.tutorial && me.alive && (picking || (deciding && !me.hasDecided)) ? coachCopy(g.phase, g.round) : '';
  const stickersAvailable: StickerId[] = me.alive
    ? ['SWEAT', 'ACTING', 'FISHING', 'SOLID', 'PULL']
    : ['GHOST_FAKE', 'GHOST_REAL', 'ACTING', 'PULL'];
  const seatCount = g.players.length;
  const bgm = bgmOn ? '配乐开' : '配乐关';
  const sfx = sfxOn ? '音效开' : '音效关';
  return (
    <main
      className="table-layout"
      ref={stage}
      data-phase={g.phase}
      data-round={g.round}
      data-match={room.matchId}
      data-seat={room.selfSeat}
      data-players={seatCount}
      data-interlude={!playing && !isReport}
      data-recap={isReport}
    >
      <div className="club-hall" aria-hidden="true">
        <Dust />
      </div>
      <div className="felt" aria-hidden="true">
        <div className="felt-inlay" />
      </div>
      <header className="topbar" inert={showRevolverModal}>
        <div className="table-id">
          <button type="button" onClick={() => void copyInvite()} title="点击复制房间链接">
            <span>{room.tutorial ? '教学' : room.selfSeat === room.hostSeat ? '桌主' : '房号'}</span>
            <b className="mono">{room.code}</b>
          </button>
          <span className="round-index">
            第 <b>{g.round}</b> / {g.maxRounds} 轮
          </span>
        </div>
        <div className="stage-name">
          <b key={g.phase}>{PHASE[g.phase]}</b>
          {secondsLeft !== null && (
            <span
              className="phase-clock"
              data-urgent={secondsLeft <= 4}
              style={
                { '--time': `${Math.min(100, (secondsLeft * 100) / (timerTotal || 1))}%` } as CSSProperties
              }
            >
              <span>{secondsLeft}</span>
            </span>
          )}
        </div>
        <div className="table-tools">
          <button
            type="button"
            aria-label={bgm}
            title={bgm}
            aria-pressed={bgmOn}
            onClick={() => sound.toggleBgm()}
          >
            <Icon name="music" muted={!bgmOn} />
          </button>
          <button
            type="button"
            aria-label={sfx}
            title={sfx}
            aria-pressed={sfxOn}
            onClick={() => sound.toggleSfx()}
          >
            <Icon name="sound" muted={!sfxOn} />
          </button>
          <button type="button" aria-label="规则" title="规则" onClick={onOpenRules}>
            <Icon name="book" />
          </button>
          <button type="button" aria-label="离桌" title="离桌" onClick={() => client.send({ type: 'LEAVE' })}>
            <Icon name="leave" />
          </button>
        </div>
      </header>

      {isReport ? (
        <div className="settlement" inert={showRevolverModal}>
          {g.phase === 'GAME_OVER' ? (
            <GameOver room={room} />
          ) : (
            g.showdown && !showRevolverModal && <Showdown game={g} />
          )}
        </div>
      ) : (
        <>
          <Opponents
            room={room}
            target={targetSeat}
            stickers={stickers}
            onSelect={clickOpponent}
            effects={effects}
          />
          {playing && <Pot game={g} cue={cue} coach={coach} />}
          {aiming && <AimLine stage={stage} seat={target!.seat} />}
          {g.phase === 'GHOST_VOTE' && <Vote game={g} />}
          {g.phase === 'SHOP' && <Market game={g} />}

          <section className="player-console" aria-label="你的牌桌操作台">
            <div className="console-status">
              <div className="my-stats" data-ghost={!me.alive}>
                <span className="my-portrait">
                  {me.alive ? <Portrait seat={me.seat} /> : <Prop name="ghost" />}
                </span>
                <b title={me.name}>
                  {me.name}
                  {!me.alive && ' · 幽灵'}
                </b>
                <span className="my-money">
                  <ChipIcon size={18} />${me.chips}
                </span>
                <span className="my-bullets" data-danger={me.bullets >= 4}>
                  <CylinderMini bullets={me.bullets} size={32} />
                  {me.bullets}/6 弹{me.vest && <ShieldIcon size={18} />}
                </span>
              </div>
              <div className="items-bar" aria-label="我的道具">
                {me.items.map((id, idx) => (
                  <button
                    type="button"
                    className="item-btn"
                    key={id + idx}
                    data-item={id}
                    aria-label={ITEMS[id].name}
                    title={ITEMS[id].shortDesc}
                    disabled={
                      !me.alive ||
                      !deciding ||
                      me.hasDecided ||
                      (id === 'UNLOAD' && me.bullets <= 1) ||
                      (id === 'VEST' && me.vest) ||
                      (id === 'SWAP' && (!me.hand.length || !me.committed.length)) ||
                      (id === 'LOAD_FOE' && !opponents.some((o) => o.alive && o.bullets < 6)) ||
                      (id !== 'DOUBLE_BARREL' && me.usedItemThisRound)
                    }
                    aria-pressed={(id === 'DOUBLE_BARREL' && useDouble) || activeItemMode === id}
                    onClick={() => triggerItem(id)}
                  >
                    <Gear item={id} />
                    <span>{ITEMS[id].name}</span>
                  </button>
                ))}
                {Array.from({ length: Math.max(0, 2 - me.items.length) }, (_, i) => (
                  <span className="empty-slot" key={i} title="黑市道具位">
                    ◆
                  </span>
                ))}
              </div>
            </div>

            {playing && me.alive && !picking && (
              <div className="own-pledge" data-swap={swapping}>
                <span className="own-quote">
                  我报 <b>${quote}</b>
                </span>
                <div className="showdown-cards-list">
                  {me.committed.map((c) => (
                    <CardView
                      key={c.id}
                      card={c}
                      mini
                      interactive={swapping}
                      selected={swapping && swapCommitId === c.id}
                      onClick={() => setSwapCommitId(c.id)}
                    />
                  ))}
                </div>
              </div>
            )}

            {(picking || swapping) && (
              <div className="hand-row" aria-label="你的手牌">
                {me.hand.map((card, i) => {
                  const spot = i - (me.hand.length - 1) / 2;
                  return (
                    <div
                      className="fan-slot"
                      key={card.id}
                      style={{ '--spot': spot, '--bend': spot * spot * 1.7 } as CSSProperties}
                    >
                      <CardView
                        card={card}
                        interactive
                        selected={selectedIds.includes(card.id)}
                        onClick={() => toggleCard(card.id)}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {picking && (
              <div className="betting">
                <div
                  className="claim-hint"
                  aria-live="polite"
                  data-bluff={selectedCards.length > 0 && !honestClaim}
                >
                  {!selectedCards.length
                    ? '选牌后 · 点筹码改报价'
                    : honest
                      ? `合法报价 $${honest[0]}${honest[0] === honest[1] ? '' : '–$' + honest[1]}${honestClaim ? '' : ' · 正在吹牛'}`
                      : '含假钞或雷 · 报多少都是吹牛'}
                </div>
                <div className="claim-picker" role="group" aria-label="选择公开宣称金额">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((val) => (
                    <button
                      key={val}
                      type="button"
                      className="claim-num"
                      data-zone={
                        !selectedCards.length
                          ? ''
                          : honest && val >= honest[0] && val <= honest[1]
                            ? 'honest'
                            : 'bluff'
                      }
                      aria-pressed={claim === val}
                      onClick={() => {
                        sound.play('chip');
                        setClaim(val);
                      }}
                    >
                      <span className="chip-face">${val}</span>
                    </button>
                  ))}
                </div>
                <div className="action-dock">
                  <button
                    type="button"
                    className="btn-gold"
                    disabled={selectedIds.length < minCards}
                    onClick={submitCommit}
                  >
                    <Icon name="cards" />
                    {selectedIds.length < minCards
                      ? `先选 ${minCards}–3 张牌`
                      : `${honestClaim ? '真报' : '吹牛'} $${claim} · 扣 ${selectedIds.length} 张`}
                  </button>
                </div>
              </div>
            )}

            {deciding && me.alive && !me.hasDecided && (
              <div className="action-dock decision">
                <button type="button" className="btn-emerald" onClick={() => submitDecision('HOLD')}>
                  稳一手
                </button>
                <button
                  type="button"
                  className="btn-crimson"
                  disabled={!targetSeat}
                  onClick={() => submitDecision('ACCUSE')}
                >
                  <Icon name="aim" />
                  {targetSeat ? (useDouble ? '双倍抓鬼' : '掀桌抓鬼') : '先选对手'}
                </button>
              </div>
            )}
            {playing && !me.alive && (
              <div className="ghost-hand">
                <Prop name="ghost" />
                {deciding && me.ghostPeek && (
                  <div>
                    <b>{opponents.find((p) => p.seat === me.ghostPeek?.targetSeat)?.name}</b>
                    {me.ghostPeek.invalidated ? (
                      <span>已换牌 · 失效</span>
                    ) : (
                      <CardView card={me.ghostPeek.card} mini uvReveal />
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="sticker-bar" aria-label="贴纸与拍桌">
              {stickersAvailable.map((sid) => (
                <button
                  key={sid}
                  type="button"
                  className="sticker-btn"
                  aria-label={STICKERS[sid].text}
                  onClick={() => sendSticker(sid)}
                >
                  <StickerArt id={sid} />
                  <span>{STICKERS[sid].text.replace('暗庄报信：', '')}</span>
                </button>
              ))}
              <button
                type="button"
                className="sticker-btn"
                onClick={() => {
                  sound.play('knock');
                  client.send({ type: 'KNOCK' });
                }}
              >
                <Prop name="fist" />
                <span>拍桌施压</span>
              </button>
            </div>
          </section>
          {effects
            .filter((fx) => fx.item && fx.targetSeat)
            .map((fx) => (
              <ItemFlight key={fx.id} stage={stage} effect={fx} />
            ))}
          {(mySticker || effects.length > 0) && (
            <div className="net-effects" aria-live="polite">
              {mySticker && (
                <span className="my-sticker" role="status">
                  <StickerArt id={mySticker.sticker} />
                  {mySticker.fromName} → 你 · {STICKERS[mySticker.sticker].text}
                </span>
              )}
              {[...effects].reverse().map((fx) => (
                <span key={fx.id}>
                  {fx.item ? <Gear item={fx.item} /> : <Prop name="fist" />}
                  {fx.text}
                </span>
              ))}
            </div>
          )}
        </>
      )}
      {showRevolverModal && g.showdown && (
        <RevolverModal
          key={room.matchId + '-' + g.round}
          pulls={g.showdown.pulls}
          endsAt={g.phaseEndsAt}
          accusations={g.showdown.accusations}
          onDone={() => setRevolverRoundDone(g.round)}
        />
      )}
    </main>
  );
}
