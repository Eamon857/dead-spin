import { useEffect, useState } from 'react';
import type { RoomSnapshot } from '../../../shared/protocol.js';
import type { AccusationResolution, ClientGameView } from '../../../shared/types.js';
import { ITEMS } from '../../../shared/items.js';
import { sound } from '../audio/sound.js';
import { client } from '../net/client.js';
import { CardView } from './Card.js';
import { CylinderMini } from './Icons.js';
import { Burst, Gear, Portrait, Prop } from './Art.js';

function verdict(acc: AccusationResolution) {
  if (!acc.isLie) return '报价属实 · 钓鱼反杀';
  if (acc.hasBomb) return '藏雷被抓 · 加弹再扣枪';
  if (acc.cards.some((c) => c.kind === 'FAKE')) return '假钞被抓';
  return '真牌虚报 · 金额不符';
}

function delta(value: number) {
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}$${Math.abs(value)}`;
}

export function Showdown({ game }: { game: ClientGameView }) {
  const [voted, setVoted] = useState(false);
  const report = game.showdown!;
  const { self } = game;
  const inspected = report.accusations.length > 0;
  useEffect(() => {
    sound.play(inspected ? 'uv' : 'chip');
  }, [inspected]);
  const { pulls, potWinners, cowardPenalty: fine, chipDeltaBySeat } = report;
  const mine = chipDeltaBySeat[self.seat] ?? 0;
  const name = (seat: number) => game.players.find((p) => p.seat === seat)?.name;
  const result = self.alive
    ? '本轮幸存'
    : self.eliminatedRound === game.round
      ? '出局 · 加入暗庄'
      : '幽灵暗庄';
  const onStage = potWinners.length ? potWinners : [self];

  return (
    <div className="showdown-grid">
      <div className="payout" aria-hidden="true">
        {onStage.map((w) => (
          <Portrait seat={w.seat} key={w.seat} />
        ))}
        <Prop name={potWinners.length ? 'chips' : 'ghost'} />
        <Burst />
      </div>
      <section className="round-receipt">
        <header>
          <b>{result}</b>
          <span>
            我的收支{' '}
            <strong className="mono" data-loss={mine < 0}>
              {delta(mine)}
            </strong>
          </span>
          <span className="mono">{self.bullets}/6 弹</span>
        </header>
        <p>
          {potWinners.length
            ? '底池 · ' + potWinners.map((w) => `${w.name} +$${w.amount}`).join('、')
            : '无人赢得底池'}
        </p>
        {fine && (
          <p className="fine">
            怯场罚 · {fine.name} −${fine.chipsLost}
            {fine.forcedSpin ? ' · 强制扣枪' : game.round >= 3 ? ' · 加一弹（最多 6 发）' : ''}
          </p>
        )}
        {report.bombSteals.map((b) => (
          <p key={b.seat}>
            暗雷得手 · {b.name} 偷走 ${b.stolenTotal}
          </p>
        ))}
      </section>
      <div className="action-dock">
        <button
          type="button"
          className="btn-gold"
          disabled={voted}
          onClick={() => {
            sound.play('chip');
            setVoted(true);
            client.send({ type: 'NEXT_STEP' });
          }}
        >
          {voted ? '等其他玩家看完…' : '继续下一拍'}
        </button>
      </div>
      {pulls.length > 0 && (
        <ol className="shot-strip" aria-label="本轮扣枪结果">
          {pulls.map((shot, i) => (
            <li key={i} data-hit={shot.fired} data-self={shot.seat === self.seat}>
              <span className="shot-index">{i + 1}</span>
              <Portrait seat={shot.seat} shocked={shot.fired} />
              <b>{shot.name}</b>
              <span>
                {shot.fired ? '出局' : shot.vestBlocked ? '挡弹' : shot.vestSaved ? '空膛碎甲' : '空膛'}
              </span>
            </li>
          ))}
        </ol>
      )}
      <details className="round-details" open={game.tutorial || report.accusations.length === 1}>
        <summary>紫外验牌 · {report.accusations.length} 人被查　/　道具与收支</summary>
        <div className="round-history">
          {report.accusations.length === 0 && <strong>本轮无人抓鬼</strong>}
          {report.accusations.map((acc) => (
            <div key={acc.targetSeat} className={`showdown-card ${acc.isLie ? 'lie' : 'truth'}`}>
              <div className="showdown-row">
                <strong>
                  {acc.targetName} 报 ${acc.claimedAmount} · {verdict(acc)}
                </strong>
                {acc.freeItemAwarded && (
                  <span className="gift">
                    <Gear item={acc.freeItemAwarded} /> 赠礼 · {ITEMS[acc.freeItemAwarded].name}
                  </span>
                )}
                <span className="phase-sub">
                  {acc.accuserSeats
                    .map((seat) =>
                      acc.isLie
                        ? `${name(seat)} 奖 +$${acc.bountyPerAccuser}`
                        : `${name(seat)} 实赔 $${acc.paidBySeat[seat]}`,
                    )
                    .join('、')}
                </span>
              </div>
              <div className="showdown-cards-list">
                {acc.cards.map((c, i) => (
                  <CardView key={c.id} card={c} mini uvReveal delayMs={i * 120} />
                ))}
              </div>
            </div>
          ))}
          {report.itemEvents.map((fx, i) => (
            <span className="item-result" key={i}>
              <Gear item={fx.item} />
              {fx.name} · {ITEMS[fx.item].name}
              {fx.targetSeat && ` → ${name(fx.targetSeat)}`}
            </span>
          ))}
          {game.players.map((p) => (
            <div key={p.seat} className="showdown-row">
              <span>{p.name}</span>
              <span className="mono">
                {delta(chipDeltaBySeat[p.seat] ?? 0)}　余额 ${p.chips}
              </span>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

export function GameOver({ room }: { room: RoomSnapshot }) {
  const g = room.game!;
  const won = (seat: number) => g.winnerSeats.includes(seat);
  const winners = g.players.filter((p) => won(p.seat));
  const ranked = [...g.players].sort(
    (a, b) =>
      Number(won(b.seat)) - Number(won(a.seat)) || Number(b.alive) - Number(a.alive) || b.chips - a.chips,
  );
  const host = room.members.find((m) => m.seat === room.hostSeat);
  const isHost = room.hostSeat === room.selfSeat;

  return (
    <div className="gameover-card">
      <div className="podium" aria-hidden="true">
        {winners.map((p) => (
          <Portrait key={p.seat} seat={p.seat} />
        ))}
        <Prop name="crown" />
        <Burst count={28} />
      </div>
      <h2>{winners.length > 1 ? `${winners.length} 人并列夺冠！` : `${winners[0]?.name} 独霸赌桌！`}</h2>
      <p className="phase-sub">{g.winReason}</p>
      <div className="action-dock">
        {isHost ? (
          <button
            type="button"
            className="btn-gold"
            onClick={() => {
              sound.play('chip');
              client.send({ type: 'PLAY_AGAIN', matchId: room.matchId });
            }}
          >
            {room.needsLobby ? '回原房补位' : '再来一局！'}
          </button>
        ) : (
          <span className="phase-sub">
            等待桌主 {host?.name} {room.needsLobby ? '回原房补位' : '续局'}
          </span>
        )}
        <button type="button" className="btn-ghost" onClick={() => client.send({ type: 'LEAVE' })}>
          返回大厅
        </button>
      </div>
      <div className="rank-list">
        {ranked.map((p) => (
          <div key={p.seat} className={`rank-item ${won(p.seat) ? 'winner' : ''}`}>
            <Portrait seat={p.seat} />
            <CylinderMini bullets={p.bullets} size={25} />
            <div className="rank-copy">
              <b>
                {p.name}
                {p.seat === room.selfSeat && '（你）'}
                {won(p.seat) ? ' · 胜者' : !p.alive ? ` · 第${p.eliminatedRound}轮出局` : ''}
              </b>
              <span>
                吹牛 {p.stats.bluffsSucceeded} · 抓鬼 {p.stats.caughtLiars} · 反杀 {p.stats.fishKills} · 空膛{' '}
                {p.stats.clicksSurvived}
                {p.stats.vestBlocks > 0 && ` · 挡弹 ${p.stats.vestBlocks}`}
              </span>
            </div>
            <strong className="mono">${p.chips}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}
